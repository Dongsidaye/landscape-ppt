import { syncManifest } from './project-manager.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyVisionResults, assertDeckCurrent, commitIngest, createIngestSession, createThumbnail, getSessionItem, registerProjectImage, serializeScan } from './folder-ingest.mjs';
import { classifyImages } from './vision-classifier.mjs';

const TTL = 30 * 60 * 1000;
const BATCH_SIZE = 24;

export function createIngestHandler({ deckDir, libraryDir, port, readBody, sendJson, saveSnapshot, onLinksChanged }) {
  const sessions = new Map();
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const readDeck = () => JSON.parse(fs.readFileSync(path.join(deckDir, 'deck.json'), 'utf8'));
  let classifying = false;

  function discard(session) {
    sessions.delete(session.token);
    try { fs.rmSync(session.cacheDir, { recursive: true, force: true }); }
    catch (err) { console.warn('缩略图缓存清理失败', err.message); }
  }
  function cleanup() {
    for (const s of sessions.values()) if (!s.busy && Date.now() - s.lastUsed >= TTL) discard(s);
  }
  ingest.cleanup=cleanup;
  ingest.dispose=()=>{ for(const s of sessions.values()) discard(s); };

  async function ingest(req, res, url) {
    const { origin, host } = req.headers;
    if (!hosts.includes(host) || (origin && origin !== `http://${host}`) || ![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site']) || req.socket.remoteAddress!=='127.0.0.1') {
      return sendJson(res, 403, { ok: false, error: '仅允许本机工作台访问素材导入接口' });
    }
    const action = url.pathname.slice('/api/ingest/'.length);
    const thumb = action === 'thumb' && req.method === 'GET';
    const progress = action === 'progress' && req.method === 'GET';
    if (!thumb && !progress && (req.method !== 'POST' || !['scan', 'classify', 'commit'].includes(action))) {
      return sendJson(res, 404, { ok: false, error: '未知导入接口' });
    }
    try {
      const body = thumb || progress ? {} : JSON.parse((await readBody(req, 2 * 1024 * 1024)).toString('utf8'));
      cleanup();
      if (action === 'scan') {
        if (sessions.size >= 32) {
          const oldest = [...sessions.values()].filter(s => !s.busy).sort((a, b) => a.lastUsed - b.lastUsed)[0];
          if (!oldest) return sendJson(res, 429, { ok: false, error: '导入会话繁忙，请稍后重试' });
          discard(oldest);
        }
        const currentDeck = readDeck();
        const { session } = createIngestSession(body.folderPath, currentDeck);
        session.displayFolderPath = path.resolve(body.folderPath.trim());
        session.cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'landscape-ingest-'));
        session.lastUsed = Date.now();
        const existing = new Map();
        for (const slot of session.recommendations) {
          const src = slot.currentSrc;
          if (!/^(assets|links|library)\/[^\\]+\.(jpe?g|png|webp)$/i.test(src) || src.split('/').some(p=>p.startsWith('.') || !p)) continue;
          const dir = src.startsWith('library/') ? libraryDir : (src.startsWith('links/') ? path.join(deckDir, 'links') : path.join(deckDir, 'assets'));
          try {
            if (!fs.lstatSync(dir).isDirectory()) continue;
            if (!existing.has(src)) existing.set(src, registerProjectImage(session, fs.realpathSync(dir), src, slot.acceptedCategories[0]));
          } catch { /* leave missing originals out of the pool */ }
        }
        sessions.set(session.token, session);
        const response = serializeScan(session);
        return sendJson(res, 200, { ...response, folderPath: session.displayFolderPath });
      }
      const session = sessions.get(thumb || progress ? url.searchParams.get('token') : body.token);
      if (!session) return sendJson(res, 410, { ok: false, error: '会话不存在或已过期，请重新扫描' });
      session.lastUsed = Date.now();
      if (progress) return sendJson(res, 200, {ok:true, ...session.progress});
      if (thumb) {
        const bytes = fs.readFileSync(createThumbnail(session, url.searchParams.get('sourceId')));
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(bytes);
      }
      if (session.busy || (action === 'classify' && classifying)) {
        return sendJson(res, 409, { ok: false, error: '导入或识图进行中，请稍后重试' });
      }
      const deck = readDeck();
      assertDeckCurrent(session, deck);
      session.busy = true;
      try {
        if (action === 'commit') {
          session.committing = true;
          const result = await commitIngest({ session, deck, deckDir, saveSnapshot, mappings: body.mappings, documents: body.documents });
          syncManifest(deckDir,result.deck);
          try { onLinksChanged?.(); } catch (_) {}
          discard(session);
          return sendJson(res, 200, { ok: true, ...result });
        }
        classifying = true;
        const { sourceIds = [], preferredAgentId = 'agy', timeoutMs = 75000 } = body;
        if (!Array.isArray(sourceIds) || sourceIds.length > 64) throw new Error('sourceIds 应为不超过 64 项的数组');
        if (!['agy', 'codex'].includes(preferredAgentId)) throw new Error('仅支持 agy 或 codex 识图');
        if (!Number.isInteger(timeoutMs) || timeoutMs < 5000 || timeoutMs > 120000) throw new Error('单次超时应为 5000 至 120000 毫秒');
        const ids = sourceIds.length ? [...new Set(sourceIds)] : session.items.filter(i => i.classificationSource === 'pending-vision').map(i => i.id);
        for (const id of ids) if (getSessionItem(session, id).kind !== 'image') throw new Error('只能识别图片');
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        session.progress = { batch: String(body.batch || '').slice(0,64), processed: 0 };
        const result = await classifyImages({
          session, sourceIds: ids.slice(0, BATCH_SIZE), preferredAgentId, timeoutMs, disconnected: () => res.destroyed,
          signal: controller.signal, progress: n => { session.progress.processed = n; },
        });
        if (controller.signal.aborted) return;
        assertDeckCurrent(session, readDeck());
        const updated = applyVisionResults(session, result.results, deck);
        return sendJson(res, 200, { ...updated, classification: { ...result, requested: ids.length, processed: result.results.length, truncated: ids.length > result.results.length } });
      } finally {
        if (action === 'classify') classifying = false;
        session.committing = false;
        session.busy = false;
        session.lastUsed = Date.now();
      }
    } catch (err) {
      sendJson(res, err.status || (thumb ? 404 : 400), { ok: false, error: err.message });
    }
  }
  ingest.session = token => {
    cleanup();
    const session = sessions.get(token);
    if (!session) throw Object.assign(new Error('导入会话失效，请重新扫描'), { status: 410 });
    if (session.committing) throw Object.assign(new Error('正在灌入，无法修改映射'), { status: 409 });
    assertDeckCurrent(session, readDeck());
    session.lastUsed = Date.now();
    return session;
  };
  return ingest;
}
