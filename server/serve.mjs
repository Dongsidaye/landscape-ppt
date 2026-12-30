#!/usr/bin/env node
/* ==========================================================================
   landscape-ppt 本地轻量自动落盘服务 (Node HTTP Server)
   - GET/PUT /api/deck               自动落盘读写 deck.json
   - GET     /api/library            动态扫描本地素材库（封面/植物/Logo/专项/经典页收藏夹）
   - POST    /api/upload             上传图片落盘到项目 assets/
   - POST    /api/parse-excel        解析 .xlsx / .csv / TSV 粘贴表格数据
   - POST    /api/ingest/{scan,classify,commit}，GET /api/ingest/thumb 素材配页
   - GET/POST /api/snapshots         轮次版本里程碑快照列表/创建/回滚/删除
   - POST/DELETE /api/saved-slides   跨项目「经典页收藏夹」（自动拷贝本地图片便携复用）
   - POST    /api/import-pptx/inspect & /commit  旧项目 .pptx 逆向抽页解析与导入
   - POST    /api/preflight-media    一键出图体检：服务端校验全部图片存在性与分辨率
   - POST    /api/export-pptx        全原生矢量 OOXML 导出（多母版/曲线/圈注/保真页）
   - GET     /api/export-bundle      打包 deck.json + assets/ 离线工程 zip
   ========================================================================== */

import { deliveryReport, requireDelivery } from './delivery-preflight.mjs';
import { protectAssets } from './asset-leases.mjs';
import { storeAsset } from './asset-store.mjs';
import { randomUUID } from 'node:crypto';
import { acquireWorkspace, guardPolicy, verifyBase } from './workspace.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { DEFAULT_LIBRARY_DIR, scanLibrary, resolveAssetFilePath, getImageDimensions } from './library.mjs';
import { exportNativePptx } from './export-native-pptx.mjs';
import { inspectPptxBuffer, commitPptxImport } from './import-pptx.mjs';
import { createImageHandler } from './slot-image-gen.mjs';
import { createIngestHandler } from './ingest-routes.mjs';
import { createLinksHandler, importUploadedLink } from './link-manager.mjs';
import { createCadHandler } from './cad-importer.mjs';
import { loadAiConfig, saveAiConfig, runAiSlideChat, dispatchToHostSession, transcribeAudioBuffer, translateLandscapeZhToEn, detectHostAgent } from './ai-assistant.mjs';
import { loadPublishConfig, savePublishConfig, buildStaticWebPresentation, deployPresentationToNetlify } from './web-publish.mjs';
import { buildPdfRenderHtml, exportDeckToPdf } from './export-pdf.mjs';
import { generateSpeakerNotes } from './speaker-notes.mjs';
import { parseClientMinutes, parseWebReviewPackage, generateClosureSlides } from './revision-hub.mjs';
import { computeDeckRevision, computeDeckRevisionFromRaw, scanOrphanAssets, cleanOrphanAssets, restoreTrash } from './deck-hygiene.mjs';
import { listHubProjects, resolveHubProjectThumb, createProjectFromWizard, inspectSourceForCherryPick, commitCrossProjectExtract } from './project-hub.mjs';
import { calibratePlanScale, buildServiceRadiusVector, measureT09Vector } from './plan-scale.mjs';
import { parseVariablesFromRows, runConsistencyAudit } from './deck-variables.mjs';
import { deriveLocalizedProject } from './localize-deck.mjs';
import {
  ensureProjectScaffold,
  readDeck,
  writeDeckAtomic,
  syncManifest,
  listVersions,
  createVersion,
  updateVersionMeta,
  deleteVersion,
  restoreVersion,
  diffVersionAgainstCurrent,
  buildPortablePackageBuffer,
  inspectPortablePackage,
  unpackPortablePackage,
  createLocalBackup,
  cloneProjectDirectory,
  getProjectInfo,
} from './project-manager.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_DIR = path.resolve(HERE, '..', 'studio');

const args = process.argv.slice(2);
const getArg = (flag, def) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const PORT = Number(getArg('--port', process.env.LANDSCAPE_PPT_PORT || 5380));
const LIBRARY_DIR = path.resolve(getArg('--library', DEFAULT_LIBRARY_DIR));
const OPEN_PKG_ARG = getArg('--open', '');
const RAW_DECK_ARG = getArg('--deck', 'output/master-showcase');

// Each URL owns a stable project. Opening another never changes earlier tabs.
const workspaces = new Map();
process.once('exit',()=>{for(const w of workspaces.values()){ w.ingest?.dispose(); w.images?.dispose(); w.links?.dispose(); }});
setInterval(()=>{for(const w of workspaces.values()){ w.ingest?.cleanup(); w.images?.cleanup(); }},60000).unref();
const byRoot = new Map();
const pdfSnapshots = new Map();
let initial;

async function resolveInitialDeckDir() {
  const candidate = OPEN_PKG_ARG || RAW_DECK_ARG;
  const resolved = path.resolve(candidate);
  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile() && /\.(lppt|zip)$/i.test(resolved)) {
    const stem = path.basename(resolved).replace(/\.(lppt\.zip|lppt|zip)$/i, '') || 'imported-landscape';
    const outArg = getArg('--out', '');
    const unpackDir = outArg
      ? path.resolve(outArg)
      : path.join(path.dirname(resolved), `${stem}_workspace`);
    const buf = fs.readFileSync(resolved);
    fs.mkdirSync(unpackDir,{recursive:true});
    const release=await acquireWorkspace(fs.realpathSync(unpackDir));
    let res;
    try { res=await unpackPortablePackage(buf,unpackDir,{libraryDir:LIBRARY_DIR,backupExisting:true}); }
    finally { release(); }
    console.log(`  Opened .lppt package: ${resolved}`);
    console.log(`  Unpacked workspace:   ${res.deckDir} (${res.restoredHistory} versions, ${res.remappedLibraryAssets} lib deps remapped)`);
    return res.deckDir;
  }
  return resolved;
}

function openWorkspace(dir) {
  const root = path.resolve(dir);
  if (fs.existsSync(root) && byRoot.has(fs.realpathSync(root))) return byRoot.get(fs.realpathSync(root));
  for(const child of ['assets','links','snapshots','history','exports','deck.json','manifest.json','.import_cache','backups']) {
    if(fs.lstatSync(path.join(root,child),{throwIfNoEntry:false})?.isSymbolicLink())
      throw new Error('工程核心目录或文件不能是符号链接');
  }
  const paths = ensureProjectScaffold(root, LIBRARY_DIR);
  const deckDir = fs.realpathSync(paths.root);
  const id = randomUUID();
  const saveSnapshot = (deck, name, prefix) => createVersion(deckDir, deck, {
    name, kind: prefix === 'auto' ? 'auto' : prefix === 'pre' ? 'pre-restore' : 'manual',
  });
  const localApi = { deckDir, libraryDir: LIBRARY_DIR, port: PORT, readBody, sendJson, saveSnapshot };
  const workspace = { deckDir, ...paths, id, url: '/w/'+id+'/', localApi };
  workspace.links = createLinksHandler(localApi);
  workspaces.set(id,workspace);
  byRoot.set(deckDir,workspace);
  return workspace;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
  '.lppt': 'application/zip',
};

function readBody(req, limitBytes = 250 * 1024 * 1024) {
  if (req.cachedBody) {
    if (req.cachedBody.length > limitBytes) throw new Error('Body too large');
    return Promise.resolve(req.cachedBody);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > limitBytes) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('aborted', () => reject(new Error('请求已取消')));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  if (res.revisionFile && status === 200 && obj.ok && !res.hasHeader('X-Workspace-Url')) {
    obj.revision = computeDeckRevision(res.revisionFile);
    res.setHeader('X-Deck-Revision',obj.revision);
  }
  const raw = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(raw);
}

function serveFile(res, filePath, noCache = false) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404); res.end('Not Found'); return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': noCache ? 'no-store' : 'public, max-age=120',
  });
  fs.createReadStream(filePath).pipe(res);
}

function resolveContainedStaticFile(rootDir, relativePath) {
  if (relativePath.includes('\0')) return { forbidden: true };
  if (relativePath.split(/[\\/]+/).some((part) => part === '..' || part.startsWith('.'))) return { forbidden: true };

  let realRoot;
  try { realRoot = fs.realpathSync(rootDir); } catch (_) { return { missing: true }; }
  const candidate = path.resolve(realRoot, relativePath);
  const candidateRelative = path.relative(realRoot, candidate);
  if (candidateRelative === '..' || candidateRelative.startsWith(`..${path.sep}`) || path.isAbsolute(candidateRelative)) {
    return { forbidden: true };
  }

  let realFile;
  try { realFile = fs.realpathSync(candidate); } catch (_) { return { missing: true }; }
  const realFileRelative = path.relative(realRoot, realFile);
  if (realFileRelative === '..' || realFileRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realFileRelative)) {
    return { forbidden: true };
  }
  try {
    if (!fs.statSync(realFile).isFile()) return { missing: true };
  } catch (_) {
    return { missing: true };
  }
  return { filePath: realFile };
}

// 递归把收藏页引用的项目本地 assets/... 拷贝到全局 library/saved-slides/assets/ 实现跨项目便携复用
function portableizeSlideAssets(obj, savedAssetsDir, prefix, DECK_DIR) {
  if (typeof obj === 'string') {
    if (obj.startsWith('assets/') || obj.startsWith('links/')) {
      const srcPath = resolveAssetFilePath(obj,DECK_DIR,LIBRARY_DIR);
      if (srcPath && fs.existsSync(srcPath)) {
        fs.mkdirSync(savedAssetsDir, { recursive: true });
        const destName = `${prefix}_${path.basename(obj)}`;
        fs.copyFileSync(srcPath, path.join(savedAssetsDir, destName));
        return `library/saved-slides/assets/${destName}`;
      }
    }
    return obj;
  }
  if (Array.isArray(obj)) return obj.map((v) => portableizeSlideAssets(v, savedAssetsDir, prefix, DECK_DIR));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = portableizeSlideAssets(v, savedAssetsDir, prefix, DECK_DIR);
    return out;
  }
  return obj;
}


async function parseXlsxBuffer(buf) {
  const zip = await JSZip.loadAsync(buf);
  const ssFile = zip.file('xl/sharedStrings.xml');
  const shared = [];
  if (ssFile) {
    const xml = await ssFile.async('string');
    const siMatches = xml.match(/<si[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const ts = [...si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'));
      shared.push(ts.join(''));
    }
  }
  const sheetFile = zip.file('xl/worksheets/sheet1.xml') || zip.file(/^xl\/worksheets\/sheet\d+\.xml$/)[0];
  if (!sheetFile) throw new Error('未找到 Excel 工作表');
  const sxml = await sheetFile.async('string');
  const rows = [];
  const rowMatches = sxml.match(/<row[\s\S]*?<\/row>/g) || [];
  for (const rm of rowMatches) {
    const cells = [];
    const cMatches = rm.match(/<c\b[^>]*>[\s\S]*?<\/c>/g) || [];
    for (const cm of cMatches) {
      const refM = cm.match(/\br="([A-Z]+)\d+"/);
      let colIdx = cells.length;
      if (refM) {
        colIdx = refM[1].split('').reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
      }
      while (cells.length < colIdx) cells.push('');
      const typeM = cm.match(/\bt="([^"]+)"/);
      const vM = cm.match(/<v>([\s\S]*?)<\/v>/);
      const isM = cm.match(/<t[^>]*>([\s\S]*?)<\/t>/);
      let val = '';
      if (typeM && typeM[1] === 's' && vM) val = shared[Number(vM[1])] ?? '';
      else if (typeM && typeM[1] === 'inlineStr' && isM) val = isM[1];
      else if (vM) val = vM[1];
      cells[colIdx] = String(val).trim();
    }
    if (cells.some((c) => c !== '')) rows.push(cells);
  }
  return rows;
}

function parseDelimitedText(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  const sep = lines[0] && lines[0].includes('\t') ? '\t' : ',';
  return lines.map((line) => line.split(sep).map((c) => c.trim().replace(/^"|"$/g, '')));
}

const server = http.createServer(async (req, res) => {
  let unlock;
  try {
    let urlObj;
    let pathname;
    try {
      urlObj = new URL(req.url, `http://127.0.0.1:${PORT}`);
      pathname = decodeURIComponent(urlObj.pathname);
    } catch (_) {
      sendJson(res, 400, { ok: false, error: '请求路径编码无效' });
      return;
    }

    const {host,origin} = req.headers;
    if (!['127.0.0.1:'+PORT, 'localhost:'+PORT].includes(host) ||
        (origin && origin !== 'http://'+host) ||
        (pathname.includes('/api/') && ![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site']))) {
      return sendJson(res,403,{error:'仅限本机同源访问'});
    }
    const scoped = pathname.match(/^\/w\/([a-f0-9-]+)(\/.*)$/);
    let workspace = scoped ? workspaces.get(scoped[1]) : initial;
    if (!workspace) {
      if (scoped[2] === '/') {
        res.writeHead(410,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
        return res.end('<p>该工程会话已经结束。请从<a href="/">服务首页</a>重新打开工程。</p>');
      }
      return sendJson(res,410,{error:'工程地址已失效，请从服务首页重新打开'});
    }
    res.setHeader('X-Workspace-Id',workspace.id);
    if (scoped) { pathname = scoped[2]; urlObj.pathname = pathname; }
    let { deckDir: DECK_DIR, deckJson: DECK_JSON_PATH, importCacheDir: IMPORT_CACHE_DIR } = workspace;
    function selectProject(dir) {
      workspace = openWorkspace(dir);
      DECK_DIR = workspace.deckDir;
      DECK_JSON_PATH = workspace.deckJson;
      res.setHeader('X-Workspace-Id',workspace.id);
      res.setHeader('X-Workspace-Url',workspace.url);
      res.setHeader('X-Deck-Revision',computeDeckRevision(DECK_JSON_PATH));
    }
    const policy = guardPolicy(req.method,pathname,urlObj.searchParams);
    if (policy.serialize) {
      if (req.method !== 'GET') req.cachedBody = await readBody(req);
      unlock = await acquireWorkspace(DECK_DIR);
      const conflict = verifyBase(req,DECK_JSON_PATH,policy.required);
      if (conflict) return sendJson(res,409,conflict);
      if(policy.required) res.revisionFile = DECK_JSON_PATH;
    }
    if (pathname.startsWith('/api/links')) {
      workspace.links ??= createLinksHandler(workspace.localApi);
      return await workspace.links(req, res, urlObj);
    }
    if (pathname.startsWith('/api/cad/')) {
      workspace.cad ??= createCadHandler(workspace.localApi);
      return await workspace.cad(req, res, urlObj);
    }
    if (pathname.startsWith('/api/ingest/') || pathname.startsWith('/api/ai/image-prompt') || pathname.startsWith('/api/ai/generate-image')) {
      workspace.ingest ??= createIngestHandler({ ...workspace.localApi, onLinksChanged: () => workspace.links?.syncWatchers() });
      workspace.images ??= createImageHandler({...workspace.localApi,getSession:workspace.ingest.session});
    }
    const {ingest,images} = workspace;
    if (/^\/api\/ai\/(image-prompt-preview|generate-image)(?:\/|$)/.test(pathname)) return await images(req, res, pathname);
    if (pathname.startsWith('/api/ingest/')) return await ingest(req, res, urlObj);

    if (pathname.startsWith('/api/pdf-snapshot/')) {
      const entry = pdfSnapshots.get(pathname.split('/').pop());
      if (entry?.workspace !== workspace) return sendJson(res,410,{error:'快照已过期'});
      return sendJson(res,200,entry.deck);
    }
    if (pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    // 0. 内部 PDF 渲染页（仅本机 Headless Chrome 访问）
    if (pathname === '/__pdf-render' && req.method === 'GET') {
      const mode = String(urlObj.searchParams.get('mode') || 'print');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(buildPdfRenderHtml(mode));
      return;
    }

    // 1. API: 读写 deck.json（自动落盘 + 乐观锁并发防覆盖）
    if (pathname === '/api/deck' && req.method === 'GET') {
      const raw = fs.readFileSync(DECK_JSON_PATH, 'utf-8');
      const rev = computeDeckRevisionFromRaw(raw,DECK_JSON_PATH);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Deck-Revision': rev,
        'X-Workspace-Id': workspace.id,
      });
      res.end(raw);
      return;
    }
    if (pathname === '/api/deck' && req.method === 'PUT') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const parsed = JSON.parse(body.toString('utf-8'));
      writeDeckAtomic(DECK_DIR, parsed);
      syncManifest(DECK_DIR, parsed);
      const nextRev = computeDeckRevision(DECK_JSON_PATH);
      const autoVer = createVersion(DECK_DIR, parsed, { kind: 'auto' });
      res.setHeader('X-Deck-Revision', nextRev);
      sendJson(res, 200, { ok: true, revision: nextRev, savedAt: new Date().toISOString(), autoVersion: autoVer || null });
      return;
    }

    // 2. API: 动态扫描本地可扩展素材库（含经典页收藏夹）
    if (pathname === '/api/library' && req.method === 'GET') {
      sendJson(res, 200, scanLibrary(LIBRARY_DIR));
      return;
    }

    // 3. API: 上传单图/多图并落盘到项目 links/（保留可读原文件名 + 不可变 assets/ 版本归档）
    if (pathname === '/api/upload' && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const { filename = 'image.jpg', dataUrl } = JSON.parse(body.toString('utf-8'));
      const m = String(dataUrl || '').match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
      if (!m) { sendJson(res, 400, { error: '无效图片数据' }); return; }
      const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase().replace('+xml', '');
      const baseName = path.basename(String(filename || 'image.' + ext));
      const finalName = path.extname(baseName) ? baseName : `${baseName}.${ext}`;
      const safeStem = path.basename(finalName, path.extname(finalName)).replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, '_').slice(0, 40) || 'img';
      const buf = Buffer.from(m[2], 'base64');
      const imported = importUploadedLink(DECK_DIR, {
        filename: finalName,
        bytes: buf,
        suppressFn: (p) => workspace.links?.suppress(p),
      });
      if (imported.archiveSrc) protectAssets(DECK_DIR, imported.archiveSrc);
      workspace.links?.syncWatchers();
      const dims = getImageDimensions(buf);
      sendJson(res, 200, { ok: true, src: imported.src, name: safeStem, width: dims.w, height: dims.h, link: imported.link });
      return;
    }

    // 4. API: Excel (.xlsx / .csv / TSV) 解析
    if (pathname === '/api/parse-excel' && req.method === 'POST') {
      const body = await readBody(req, 30 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8'));
      let rows = [];
      if (payload.text) rows = parseDelimitedText(payload.text);
      else if (payload.base64) {
        const buf = Buffer.from(payload.base64, 'base64');
        if (String(payload.filename || '').toLowerCase().endsWith('.xlsx')) rows = await parseXlsxBuffer(buf);
        else rows = parseDelimitedText(buf.toString('utf-8'));
      }
      sendJson(res, 200, { ok: true, rows });
      return;
    }

    // 5. API: 多版本管理与版本记录（兼容旧 /api/snapshots 与新版 /api/versions）
    if ((pathname === '/api/snapshots' || pathname === '/api/versions') && req.method === 'GET') {
      const versions = listVersions(DECK_DIR);
      sendJson(res, 200, { ok: true, snapshots: versions, versions });
      return;
    }
    if ((pathname === '/api/snapshots' || pathname === '/api/versions') && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const { name = '', note = '', pinned = false, kind = 'manual', deck } = JSON.parse(body.toString('utf-8') || '{}');
      const curDeck = deck || readDeck(DECK_DIR);
      if (deck) { writeDeckAtomic(DECK_DIR, curDeck); syncManifest(DECK_DIR,curDeck); }
      const version = createVersion(DECK_DIR, curDeck, { name, note, pinned, kind });
      const versions = listVersions(DECK_DIR);
      sendJson(res, 200, { ok: true, snapshot: version, version, snapshots: versions, versions });
      return;
    }
    if ((pathname === '/api/snapshots/restore' || pathname === '/api/versions/restore') && req.method === 'POST') {
      const body = await readBody(req, 5 * 1024 * 1024);
      const { id } = JSON.parse(body.toString('utf-8') || '{}');
      const result = restoreVersion(DECK_DIR, id);
      sendJson(res, 200, { ok: true, ...result, versions: listVersions(DECK_DIR) });
      return;
    }
    if (pathname.startsWith('/api/versions/') && pathname.endsWith('/diff') && req.method === 'GET') {
      const rawId = pathname.slice('/api/versions/'.length, -'/diff'.length);
      const resDiff = diffVersionAgainstCurrent(DECK_DIR, rawId);
      sendJson(res, 200, { ok: true, ...resDiff });
      return;
    }
    if (pathname.startsWith('/api/versions/') && req.method === 'PATCH') {
      const rawId = pathname.slice('/api/versions/'.length);
      const body = await readBody(req, 1024 * 1024);
      const patch = JSON.parse(body.toString('utf-8') || '{}');
      const updated = updateVersionMeta(DECK_DIR, rawId, patch);
      if (!updated) { sendJson(res, 404, { ok: false, error: '未找到指定版本' }); return; }
      sendJson(res, 200, { ok: true, version: updated, versions: listVersions(DECK_DIR) });
      return;
    }
    if ((pathname.startsWith('/api/snapshots/') || pathname.startsWith('/api/versions/')) && req.method === 'DELETE') {
      const prefix = pathname.startsWith('/api/versions/') ? '/api/versions/' : '/api/snapshots/';
      const rawId = pathname.slice(prefix.length);
      const versions = deleteVersion(DECK_DIR, rawId);
      sendJson(res, 200, { ok: true, snapshots: versions, versions });
      return;
    }

    // 5b. API: 文件保存管理（概览 / 立即保存 / 本地备份 / 另存为 / 另存为副本 / 切换项目 / 跨设备 .lppt 打开）
    if (pathname === '/api/project/info' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, info: getProjectInfo(DECK_DIR, LIBRARY_DIR) });
      return;
    }
    if (pathname === '/api/project/save' && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const payload = body.length ? JSON.parse(body.toString('utf-8')) : {};
      const curDeck = payload.deck || readDeck(DECK_DIR);
      writeDeckAtomic(DECK_DIR, curDeck);
      let version = null;
      if (payload.createMilestone) {
        version = createVersion(DECK_DIR, curDeck, {
          name: payload.milestoneName || '',
          note: payload.milestoneNote || '',
          kind: 'manual',
        });
      }
      const manifest = syncManifest(DECK_DIR, curDeck);
      sendJson(res, 200, { ok: true, savedAt: manifest.savedAt, manifest, version, info: getProjectInfo(DECK_DIR, LIBRARY_DIR) });
      return;
    }
    if (pathname === '/api/project/backup' && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const payload = body.length ? JSON.parse(body.toString('utf-8')) : {};
      const result = await createLocalBackup(DECK_DIR, {
        libraryDir: LIBRARY_DIR,
        label: payload.label || '',
        includeHistory: payload.includeHistory !== false,
      });
      sendJson(res, 200, { ok: true, backup: result, info: getProjectInfo(DECK_DIR, LIBRARY_DIR) });
      return;
    }
    if (pathname === '/api/project/backup/download' && req.method === 'GET') {
      const safeName = path.basename(String(urlObj.searchParams.get('file') || ''));
      const fp = path.join(DECK_DIR, 'backups', safeName);
      if (!safeName || !fs.existsSync(fp)) { sendJson(res, 404, { ok: false, error: '未找到指定备份文件' }); return; }
      const buf = fs.readFileSync(fp);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      });
      res.end(buf);
      return;
    }
    if (pathname === '/api/project/save-as' && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const cloned = cloneProjectDirectory(DECK_DIR, {
        newName: payload.newName,
        targetParentDir: payload.targetParentDir,
        deckOverride: payload.deck || null,
        versionId: payload.versionId || '',
        isCopy: false,
        libraryDir: LIBRARY_DIR,
      });
      selectProject(cloned.destDir);
      sendJson(res, 200, {
        ok: true,
        deckDir: cloned.destDir,
        title: cloned.title,
        deck: cloned.deck,
        info: getProjectInfo(DECK_DIR, LIBRARY_DIR),
      });
      return;
    }
    if (pathname === '/api/project/save-copy' && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const cloned = cloneProjectDirectory(DECK_DIR, {
        newName: payload.newName,
        targetParentDir: payload.targetParentDir,
        deckOverride: payload.deck || null,
        versionId: payload.versionId || '',
        isCopy: true,
        libraryDir: LIBRARY_DIR,
      });
      sendJson(res, 200, {
        ok: true,
        destDir: cloned.destDir,
        title: cloned.title,
        info: getProjectInfo(DECK_DIR, LIBRARY_DIR),
      });
      return;
    }
    if (pathname === '/api/project/switch' && req.method === 'POST') {
      const body = await readBody(req, 1024 * 1024);
      const parsed = JSON.parse(body.toString('utf-8') || '{}');
      const targetDir = parsed.deckDir || parsed.dir;
      const abs = path.resolve(String(targetDir || ''));
      if (!abs || !fs.existsSync(path.join(abs, 'deck.json'))) {
        sendJson(res, 404, { ok: false, error: '目标目录不是有效的 landscape-ppt 工程（缺少 deck.json）' });
        return;
      }
      selectProject(abs);
      sendJson(res, 200, { ok: true, deckDir: DECK_DIR, deck: readDeck(DECK_DIR), info: getProjectInfo(DECK_DIR, LIBRARY_DIR) });
      return;
    }
    if (pathname === '/api/project/inspect-package' && req.method === 'POST') {
      const buf = await readBody(req, 250 * 1024 * 1024);
      const report = await inspectPortablePackage(buf);
      sendJson(res, 200, { ok: true, package: report });
      return;
    }
    if (pathname === '/api/project/open-package' && req.method === 'POST') {
      const buf = await readBody(req, 250 * 1024 * 1024);
      const mode = urlObj.searchParams.get('mode') === 'replace' ? 'replace' : 'new';
      const customName = String(urlObj.searchParams.get('name') || '').trim();
      const targetParent = String(urlObj.searchParams.get('parentDir') || '').trim();
      let destDir = DECK_DIR;
      if (mode === 'new') {
        const preview = await inspectPortablePackage(buf);
        const parent = targetParent ? path.resolve(targetParent) : path.dirname(DECK_DIR);
        const slug = (customName || preview.title || 'imported_landscape')
          .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/\s+/g, '_').slice(0, 56) || 'imported_landscape';
        destDir = path.join(parent, fs.existsSync(path.join(parent, slug)) ? `${slug}_${Date.now().toString(36)}` : slug);
      }
      const unpacked = await unpackPortablePackage(buf, destDir, { libraryDir: LIBRARY_DIR, backupExisting: mode === 'replace' });
      selectProject(unpacked.deckDir);
      sendJson(res, 200, {
        ok: true,
        deckDir: DECK_DIR,
        deck: unpacked.deck,
        restoredHistory: unpacked.restoredHistory,
        remappedLibraryAssets: unpacked.remappedLibraryAssets,
        info: getProjectInfo(DECK_DIR, LIBRARY_DIR),
      });
      return;
    }

    // 6. API: 跨项目「经典页收藏夹」（同类母版仅保留 1 份最新收藏，支持一键取消）
    if (pathname === '/api/saved-slides' && req.method === 'POST') {
      const body = await readBody(req, 30 * 1024 * 1024);
      const { name, tag = '', slide } = JSON.parse(body.toString('utf-8'));
      if (!slide) { sendJson(res, 400, { ok: false, error: '缺少 slide 数据' }); return; }
      const savedDir = path.join(LIBRARY_DIR, 'saved-slides');
      const savedAssetsDir = path.join(savedDir, 'assets');
      fs.mkdirSync(savedDir, { recursive: true });

      const sourceSlideId = slide.id || '';
      const cleanName = String(name || slide.data?.titleZh || slide.data?.titleLine1 || slide.type).trim();
      const dedupeKey = slide.type === 'T09' ? `T09:${slide.data?.mode || 'plan'}` : String(slide.type || 'CUSTOM');

      // 同类只保留 1 个：删除旧的同类收藏文件，仅保留当前最新这一份
      for (const f of fs.readdirSync(savedDir).filter((x) => x.endsWith('.json'))) {
        try {
          const old = JSON.parse(fs.readFileSync(path.join(savedDir, f), 'utf-8'));
          const oldKey = old.dedupeKey || (old.type === 'T09' ? `T09:${old.slide?.data?.mode || 'plan'}` : String(old.type || ''));
          if (oldKey === dedupeKey) {
            fs.unlinkSync(path.join(savedDir, f));
          }
        } catch (_) {}
      }

      const id = `fav_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const portableSlide = portableizeSlideAssets(slide, savedAssetsDir, id, DECK_DIR);
      const rec = {
        id,
        dedupeKey,
        sourceSlideId,
        name: cleanName,
        tag: String(tag || slide.type).trim(),
        type: slide.type,
        savedAt: new Date().toISOString(),
        slide: portableSlide,
      };
      fs.writeFileSync(path.join(savedDir, `${id}.json`), JSON.stringify(rec, null, 2), 'utf-8');
      sendJson(res, 200, { ok: true, item: rec, library: scanLibrary(LIBRARY_DIR) });
      return;
    }
    if (pathname.startsWith('/api/saved-slides/') && req.method === 'DELETE') {
      const safeId = path.basename(pathname.slice('/api/saved-slides/'.length));
      const fp = path.join(LIBRARY_DIR, 'saved-slides', `${safeId}.json`);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      sendJson(res, 200, { ok: true, library: scanLibrary(LIBRARY_DIR) });
      return;
    }

    // 7. API: 旧项目 .pptx 逆向抽页解析与导入（支持二进制直传，无 base64 膨胀）
    if (pathname === '/api/import-pptx/inspect' && req.method === 'POST') {
      const body = await readBody(req, 250 * 1024 * 1024);
      let pptxBuf = body;
      const ct = String(req.headers['content-type'] || '');
      if (ct.includes('application/json')) {
        const j = JSON.parse(body.toString('utf-8'));
        if (j.filePath && fs.existsSync(j.filePath)) pptxBuf = fs.readFileSync(j.filePath);
        else if (j.base64) pptxBuf = Buffer.from(j.base64, 'base64');
      }
      const token = `imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      fs.writeFileSync(path.join(IMPORT_CACHE_DIR, `${token}.pptx`), pptxBuf);
      const info = await inspectPptxBuffer(pptxBuf);
      sendJson(res, 200, { ok: true, token, ...info });
      return;
    }
    if (pathname === '/api/import-pptx/commit' && req.method === 'POST') {
      const body = await readBody(req, 10 * 1024 * 1024);
      const { token, selectedIndices = [], mode = 'smart' } = JSON.parse(body.toString('utf-8'));
      const safeToken = path.basename(String(token || ''));
      const cacheFile = path.join(IMPORT_CACHE_DIR, `${safeToken}.pptx`);
      if (!fs.existsSync(cacheFile)) { sendJson(res, 404, { ok: false, error: '导入会话已过期，请重新选择 .pptx 文件' }); return; }
      const pptxBuf = fs.readFileSync(cacheFile);
      const curDeck = JSON.parse(fs.readFileSync(DECK_JSON_PATH, 'utf-8'));
      const slides = await commitPptxImport(pptxBuf, selectedIndices, { deckDir: DECK_DIR, mode, deck: curDeck });
      protectAssets(DECK_DIR,slides);
      try { fs.unlinkSync(cacheFile); } catch (_) {}
      sendJson(res, 200, { ok: true, slides });
      return;
    }

    // 8. API: 一键出图体检服务端图片尺寸与存在性校验
    if (pathname === '/api/preflight-media' && req.method === 'POST') {
      const body = await readBody(req, 10 * 1024 * 1024);
      const { srcs = [] } = JSON.parse(body.toString('utf-8'));
      const report = {};
      for (const src of new Set(srcs.filter(Boolean))) {
        if (src.startsWith('data:')) {
          report[src] = { exists: true, w: 1200, h: 800 };
          continue;
        }
        const fp = resolveAssetFilePath(src, DECK_DIR, LIBRARY_DIR);
        if (!fp) {
          report[src] = { exists: false, w: 0, h: 0 };
        } else {
          const buf = fs.readFileSync(fp);
          const dims = getImageDimensions(buf);
          report[src] = { exists: true, w: dims.w, h: dims.h, bytes: buf.length };
        }
      }
      sendJson(res, 200, { ok: true, media: report });
      return;
    }

    // 8b. API: 大模型悬浮窗配置 / 对话改页 / 本地离线 Whisper 语音识别
    if (pathname === '/api/ai/config' && req.method === 'GET') {
      const cfg = loadAiConfig(LIBRARY_DIR);
      const { _effective, ...publicCfg } = cfg;
      sendJson(res, 200, { ok: true, config: publicCfg });
      return;
    }
    if (pathname === '/api/ai/config' && req.method === 'PUT') {
      const body = await readBody(req, 1024 * 1024);
      const patch = JSON.parse(body.toString('utf-8'));
      const cfg = saveAiConfig(patch, LIBRARY_DIR);
      const { _effective, ...publicCfg } = cfg;
      sendJson(res, 200, { ok: true, config: publicCfg });
      return;
    }
    if (pathname === '/api/ai/chat' && req.method === 'POST') {
      const body = await readBody(req, 15 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8'));
      const result = await runAiSlideChat({ ...payload, deckDir: DECK_DIR, libraryDir: LIBRARY_DIR });
      sendJson(res, 200, result);
      return;
    }
    if (pathname === '/api/ai/dispatch-host' && req.method === 'POST') {
      const body = await readBody(req, 4 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const result = await dispatchToHostSession({ ...payload, deckDir: DECK_DIR });
      sendJson(res, 200, result);
      return;
    }
    if (pathname === '/api/host-inbox' && req.method === 'GET') {
      const inboxFile = path.join(DECK_DIR, '.host-agent-inbox.jsonl');
      const entries = fs.existsSync(inboxFile)
        ? fs.readFileSync(inboxFile, 'utf-8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean)
        : [];
      sendJson(res, 200, { ok: true, hostAgent: detectHostAgent(), entries });
      return;
    }
    if (pathname === '/api/ai/asr' && req.method === 'POST') {
      const body = await readBody(req, 30 * 1024 * 1024);
      const ct = String(req.headers['content-type'] || '');
      const ext = ct.includes('wav') ? 'wav' : (ct.includes('ogg') ? 'ogg' : 'webm');
      const result = await transcribeAudioBuffer(body, ext, IMPORT_CACHE_DIR);
      sendJson(res, 200, result);
      return;
    }

    if (pathname === '/api/ai/translate-en' && req.method === 'POST') {
      const body = await readBody(req, 2 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const result = await translateLandscapeZhToEn({ ...payload, libraryDir: LIBRARY_DIR });
      sendJson(res, 200, result);
      return;
    }

    // 8b. API: 主创汇报讲稿 / 演讲者备注生成
    if (pathname === '/api/ai/generate-notes' && req.method === 'POST') {
      const body = await readBody(req, 20 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const deck = payload.deck || readDeck(DECK_DIR);
      const result = await generateSpeakerNotes({
        deck,
        slideIndex: payload.slideIndex,
        allMissing: !!payload.allMissing,
        useAi: !!payload.useAi,
      });
      sendJson(res, 200, result);
      return;
    }

    // 8c. API: 甲方多轮改稿闭环引擎（纪要拆单 / 网页审稿包回流 / 一键生成 T05B/T06）
    if (pathname === '/api/revisions/parse' && req.method === 'POST') {
      const body = await readBody(req, 10 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const deck = payload.deck || readDeck(DECK_DIR);
      const result = parseClientMinutes({
        text: payload.text || '',
        deck,
        existingCount: Number(payload.existingCount ?? (deck.revisions?.length || 0)),
        source: payload.source || 'minutes',
      });
      sendJson(res, 200, result);
      return;
    }
    if (pathname === '/api/revisions/import-web-review' && req.method === 'POST') {
      const body = await readBody(req, 10 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const deck = payload.deck || readDeck(DECK_DIR);
      const result = parseWebReviewPackage({
        payload: payload.reviewPackage ?? payload,
        deck,
        existingCount: Number(payload.existingCount ?? (deck.revisions?.length || 0)),
      });
      sendJson(res, 200, result);
      return;
    }
    if (pathname === '/api/revisions/generate-closure' && req.method === 'POST') {
      const body = await readBody(req, 20 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const deck = payload.deck || readDeck(DECK_DIR);
      const result = generateClosureSlides({
        deck,
        deckDir: DECK_DIR,
        revisionIds: Array.isArray(payload.revisionIds) ? payload.revisionIds : [],
        baselineVersionId: String(payload.baselineVersionId || ''),
        mode: payload.mode === 'T06' ? 'T06' : 'T05B',
        batchLabel: String(payload.batchLabel || ''),
      });
      sendJson(res, 200, result);
      return;
    }

    if (pathname==='/api/project/protect-assets' && req.method==='POST') {
      const {client,refs}=JSON.parse(await readBody(req,2*1024*1024));
      protectAssets(DECK_DIR,refs,client);
      return sendJson(res,200,{ok:true});
    }

    // 8d. API: 废弃素材安全扫描与一键瘦身清理
    if (pathname === '/api/project/orphan-assets/scan' && req.method === 'POST') {
      const payload = JSON.parse((await readBody(req)).toString() || '{}');
      const result = scanOrphanAssets(DECK_DIR, payload.protectedRefs);
      const ticket=randomUUID();
      workspace.scans ??= new Map();
      if (workspace.scans.size>=12) workspace.scans.delete(workspace.scans.keys().next().value);
      workspace.scans.set(ticket,{items:result.orphans,expires:Date.now()+300000});
      return sendJson(res,200,{...result,ticket});
    }
    if (pathname === '/api/project/orphan-assets/clean' && req.method === 'POST') {
      const payload=JSON.parse((await readBody(req)).toString() || '{}');
      const scan=workspace.scans?.get(payload.ticket);
      if(!scan || scan.expires<Date.now()) return sendJson(res,409,{error:'请重新预览待移入回收站的素材'});
      workspace.scans.delete(payload.ticket);
      const result=cleanOrphanAssets(DECK_DIR,{relPaths:scan.items,protectedRefs:payload.protectedRefs});
      return sendJson(res,200,result);
    }
    if (pathname === '/api/project/orphan-assets/restore' && req.method==='POST')
      return sendJson(res,200,restoreTrash(DECK_DIR));

    // 8e. API: 方案大厅 / 可视化新建向导 / 跨方案抽页
    if (pathname === '/api/hub/projects' && req.method === 'GET') {
      sendJson(res, 200, listHubProjects(DECK_DIR, LIBRARY_DIR));
      return;
    }
    if (pathname === '/api/hub/thumb' && req.method === 'GET') {
      const dirParam = urlObj.searchParams.get('dir') || '';
      const srcParam = urlObj.searchParams.get('src') || '';
      const fp = resolveHubProjectThumb(dirParam, srcParam, LIBRARY_DIR);
      if (!fp) { res.writeHead(404); res.end('Not Found'); return; }
      serveFile(res, fp);
      return;
    }
    if (pathname === '/api/hub/create' && req.method === 'POST') {
      const body = await readBody(req, 2 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const created = createProjectFromWizard({
        ...payload,
        currentDeckDir: DECK_DIR,
        libraryDir: LIBRARY_DIR,
      });
      if (payload.switchTo !== false) selectProject(created.dir);
      const nextRev = computeDeckRevision(DECK_JSON_PATH);
      res.setHeader('X-Deck-Revision', nextRev);
      sendJson(res, 200, { ...created, revision: nextRev, info: getProjectInfo(DECK_DIR, LIBRARY_DIR) });
      return;
    }
    if (pathname === '/api/hub/cherry-pick/inspect' && req.method === 'POST') {
      const body = await readBody(req, 80 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const result = await inspectSourceForCherryPick({
        sourceDir: payload.sourceDir || '',
        packageBase64: payload.packageBase64 || '',
        libraryDir: LIBRARY_DIR,
      });
      sendJson(res, 200, result);
      return;
    }
    if (pathname === '/api/hub/cherry-pick/commit' && req.method === 'POST') {
      const body = await readBody(req, 80 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const result = await commitCrossProjectExtract({
        targetDeckDir: DECK_DIR,
        sourceDir: payload.sourceDir || '',
        packageBase64: payload.packageBase64 || '',
        slideIndices: payload.slideIndices || [],
        adaptTheme: payload.adaptTheme !== false,
        insertAt: Number.isInteger(payload.insertAt) ? payload.insertAt : null,
        libraryDir: LIBRARY_DIR,
      });
      const nextRev = computeDeckRevision(DECK_JSON_PATH);
      res.setHeader('X-Deck-Revision', nextRev);
      sendJson(res, 200, { ...result, revision: nextRev });
      return;
    }

    // 8f. API: T09 真实比例尺标定 & 服务半径圆生成
    if (pathname === '/api/t09/calibrate-scale' && req.method === 'POST') {
      const body = await readBody(req, 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const scale = calibratePlanScale(payload);
      sendJson(res, 200, { ok: true, planScale: scale });
      return;
    }
    if (pathname === '/api/t09/radius-vector' && req.method === 'POST') {
      const body = await readBody(req, 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const vector = buildServiceRadiusVector({
        cx: payload.cx ?? 50,
        cy: payload.cy ?? 50,
        radiusMeters: payload.radiusMeters ?? 100,
        planScale: payload.planScale,
        color: payload.color || '#0A84FF',
        legendId: payload.legendId || '',
      });
      sendJson(res, 200, { ok: true, vector, measure: measureT09Vector(vector, payload.planScale) });
      return;
    }

    // 8g. API: 全册指标变量 Excel 解析 & 数字一致性体检
    if (pathname === '/api/project/consistency-audit' && req.method === 'POST') {
      const body = await readBody(req, 40 * 1024 * 1024);
      const payload = body.length ? JSON.parse(body.toString('utf-8')) : {};
      const deck = payload.deck || readDeck(DECK_DIR);
      sendJson(res, 200, runConsistencyAudit(deck));
      return;
    }
    if (pathname === '/api/project/variables/from-excel' && req.method === 'POST') {
      const body = await readBody(req, 20 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      let rows = [];
      if (payload.dataBase64) {
        const buf = Buffer.from(String(payload.dataBase64).replace(/^data:[^;]+;base64,/, ''), 'base64');
        rows = await parseXlsxBuffer(buf);
      } else if (payload.text) {
        rows = parseDelimitedText(payload.text);
      }
      const variables = parseVariablesFromRows(rows);
      sendJson(res, 200, { ok: true, count: variables.length, variables });
      return;
    }

    // 8h. API: 整套方案一键多语言派生（港台繁体 / 中英双语 / 国际竞赛纯英）
    if (pathname === '/api/project/localize' && req.method === 'POST') {
      const body = await readBody(req, 2 * 1024 * 1024);
      const payload = JSON.parse(body.toString('utf-8') || '{}');
      const derived = deriveLocalizedProject({
        sourceDeckDir: DECK_DIR,
        targetMode: payload.mode || 'zh-TW',
        targetName: payload.targetName || '',
        libraryDir: LIBRARY_DIR,
      });
      if (payload.switchTo) selectProject(derived.dir);
      const nextRev = computeDeckRevision(DECK_JSON_PATH);
      res.setHeader('X-Deck-Revision', nextRev);
      sendJson(res, 200, { ...derived, switched: !!payload.switchTo, revision: nextRev });
      return;
    }

    if (pathname === '/api/preflight-delivery' && req.method === 'POST') {
      const {deck,target} = JSON.parse(await readBody(req,60*1024*1024));
      return sendJson(res,200,deliveryReport(deck,target,DECK_DIR,LIBRARY_DIR));
    }

    // 9a. API: 高清矢量排版 PDF 导出（A3印刷原画 / 微信审图压缩 / 汇报讲义）
    if (pathname === '/api/export-pdf' && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const payload = body.length ? JSON.parse(body.toString('utf-8')) : {};
      const mode = ['print', 'compact', 'handout'].includes(payload.mode) ? payload.mode : 'print';
      const deck = payload.deck || readDeck(DECK_DIR);
      requireDelivery(deck,mode,DECK_DIR,LIBRARY_DIR);
      const snapshot = randomUUID();
      pdfSnapshots.set(snapshot, {deck, workspace});
      let result;
      try { result = await exportDeckToPdf({ port: PORT, deckDir: DECK_DIR, deck, mode, renderBase: workspace.url, snapshot }); }
      finally { pdfSnapshots.delete(snapshot); }
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
        'X-Slide-Count': String(result.slideCount),
        'X-Pdf-Mode': result.mode,
      });
      res.end(result.buffer);
      return;
    }

    // 9. API: 全原生矢量 OOXML PPTX 导出
    if (pathname === '/api/export-pptx' && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const payload = body.length ? JSON.parse(body.toString('utf-8')) : {};
      const quality = payload.quality === 'original' ? 'original' : 'compact';
      const deck = payload.deck || readDeck(DECK_DIR);
      requireDelivery(deck,'pptx',DECK_DIR,LIBRARY_DIR);
      const safeTitle = (deck.meta?.title || '景观方案').replace(/[\\/:*?"<>|]/g, '_');
      const fileName = `${safeTitle}_${quality === 'original' ? '原图定稿' : '汇报高清'}.pptx`;
      const outFile = path.join(DECK_DIR, 'exports', fileName);
      const result = await exportNativePptx(deck, { deckDir: DECK_DIR, libraryDir: LIBRARY_DIR, quality, outFile });
      res.writeHead(200, {
        'Content-Type': MIME['.pptx'],
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'X-Slide-Count': String(result.slideCount),
        'X-Layout-Count': String(result.layoutCount || 1),
        'X-Media-Count': String(result.mediaCount),
      });
      res.end(result.buffer);
      return;
    }

    // 10. API: 打包跨设备便携工程包 (.lppt，兼容旧 /api/export-bundle)
    if ((pathname === '/api/project/export-package' || pathname === '/api/export-bundle') && ['GET','POST'].includes(req.method)) {
      const deckOverride=req.method==='POST' ? JSON.parse(await readBody(req,60*1024*1024)).deck : null;
      const includeHistory = urlObj.searchParams.get('includeHistory') !== '0';
      const bundleLibraryDeps = urlObj.searchParams.get('bundleLibrary') !== '0';
      const versionId = String(urlObj.searchParams.get('versionId') || '');
      const pkg = await buildPortablePackageBuffer(DECK_DIR, {
        libraryDir: LIBRARY_DIR,
        includeHistory,
        bundleLibraryDeps,
        deckOverride,
        versionId,
      });
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(pkg.fileName)}`,
        'X-Package-Format': pkg.manifest.format,
        'X-Package-Version': encodeURIComponent(pkg.manifest.exportedVersion || 'V1'),
      });
      res.end(pkg.buffer);
      return;
    }

    // 10b. API: 静态网页汇报包导出 & 可选 Netlify 一键部署
    if (pathname === '/api/publish/config' && req.method === 'GET') {
      const { _token, ...pub } = loadPublishConfig(LIBRARY_DIR);
      sendJson(res, 200, { ok: true, config: pub });
      return;
    }
    if (pathname === '/api/publish/config' && req.method === 'PUT') {
      const body = await readBody(req, 1024 * 1024);
      const patch = JSON.parse(body.toString('utf-8') || '{}');
      const pub = savePublishConfig(patch, LIBRARY_DIR);
      sendJson(res, 200, { ok: true, config: pub });
      return;
    }
    if (pathname === '/api/publish/web-bundle' && ['GET','POST'].includes(req.method)) {
      const deck = req.method==='POST' ? JSON.parse(await readBody(req)).deck : readDeck(DECK_DIR);
      requireDelivery(deck,'web',DECK_DIR,LIBRARY_DIR);
      const built = await buildStaticWebPresentation(DECK_DIR, { libraryDir: LIBRARY_DIR, deckOverride:deck });
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(built.zipFileName)}`,
        'X-Slide-Count': String(built.slideCount),
        'X-Media-Count': String(built.mediaCount),
      });
      res.end(built.zipBuffer);
      return;
    }
    if (pathname === '/api/publish/netlify' && req.method === 'POST') {
      const body = await readBody(req, 60 * 1024 * 1024);
      const payload = body.length ? JSON.parse(body.toString('utf-8')) : {};
      payload.deck ||= readDeck(DECK_DIR);
      requireDelivery(payload.deck,'netlify',DECK_DIR,LIBRARY_DIR);
      const result = await deployPresentationToNetlify(DECK_DIR, {
        libraryDir: LIBRARY_DIR,
        deckOverride: payload.deck || null,
        netlifyToken: payload.netlifyToken || '',
        siteId: payload.siteId || '',
        siteName: payload.siteName || '',
      });
      sendJson(res, 200, result);
      return;
    }

    // 11. 静态资源路由
    if (pathname.startsWith('/links/')) {
      const rel = pathname.slice('/links/'.length);
      if (rel === 'manifest.json' || rel.endsWith('/manifest.json')) { res.writeHead(404); res.end('Not Found'); return; }
      const resolved = resolveContainedStaticFile(path.join(DECK_DIR, 'links'), rel);
      if (resolved.forbidden) { res.writeHead(403); res.end('Forbidden'); return; }
      if (resolved.missing) { res.writeHead(404); res.end('Not Found'); return; }
      serveFile(res, resolved.filePath, true);
      return;
    }
    if (pathname.startsWith('/assets/')) {
      const resolved = resolveContainedStaticFile(path.join(DECK_DIR, 'assets'), pathname.slice('/assets/'.length));
      if (resolved.forbidden) { res.writeHead(403); res.end('Forbidden'); return; }
      if (resolved.missing) { res.writeHead(404); res.end('Not Found'); return; }
      serveFile(res, resolved.filePath);
      return;
    }
    if (pathname.startsWith('/library/')) {
      const resolved = resolveContainedStaticFile(LIBRARY_DIR, pathname.slice('/library/'.length));
      if (resolved.forbidden) { res.writeHead(403); res.end('Forbidden'); return; }
      if (resolved.missing) { res.writeHead(404); res.end('Not Found'); return; }
      serveFile(res, resolved.filePath);
      return;
    }
    const resolvedStudio = resolveContainedStaticFile(STUDIO_DIR, pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
    if (resolvedStudio.forbidden) { res.writeHead(403); res.end('Forbidden'); return; }
    if (resolvedStudio.missing) { res.writeHead(404); res.end('Not Found'); return; }
    serveFile(res, resolvedStudio.filePath, true);
  } catch (err) {
    if (!err.status || err.status>=500) console.error('[serve.mjs error]', err);
    if (!res.headersSent) sendJson(res, err.status || 500, { ok: false, error: err.message });
  } finally { unlock?.(); }
});

// Let synchronous exit hooks release ingest thumbnails and detached image workers.
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => process.exit(0));
(async () => {
  const initialDir = await resolveInitialDeckDir();
  initial = openWorkspace(initialDir);
  server.listen(PORT, '127.0.0.1', () => {
    const host = detectHostAgent();
    console.log(`LANDSCAPE_PPT_STUDIO_READY http://127.0.0.1:${PORT}/`);
    console.log(`  Deck:    ${initial.deckDir}`);
    console.log(`  Library: ${LIBRARY_DIR}`);
    if (host) console.log(`  Host:    ${host.name}`);
  });
})();
