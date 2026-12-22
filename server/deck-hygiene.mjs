/* ==========================================================================
   工程健康度与资产瘦身模块 (server/deck-hygiene.mjs)
   1. 乐观锁版本指纹 computeDeckRevision：防止浏览器多标签页并发保存静默覆盖
   2. 废弃素材安全扫描 scanOrphanAssets：同时交叉核验当前 deck.json 与全部历史版本快照，
      绝不误删仍在历史里程碑中被引用的图片
   3. 安全瘦身清理 cleanOrphanAssets：默认移入 .trash-assets/<ts>/（可恢复）或彻底删除，
      严格防止路径遍历越权
   ========================================================================== */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function computeDeckRevisionFromRaw(rawText) {
  return crypto.createHash('sha256').update(String(rawText || ''), 'utf8').digest('hex').slice(0, 16);
}

export function computeDeckRevision(deckJsonPath) {
  if (!fs.existsSync(deckJsonPath)) return '';
  return computeDeckRevisionFromRaw(fs.readFileSync(deckJsonPath, 'utf8'));
}

function collectAssetRefs(obj, out = new Set()) {
  if (typeof obj === 'string') {
    const clean = obj.split('?')[0].split('#')[0].replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean.startsWith('assets/')) out.add(clean);
    return out;
  }
  if (Array.isArray(obj)) {
    for (const v of obj) collectAssetRefs(v, out);
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const v of Object.values(obj)) collectAssetRefs(v, out);
  }
  return out;
}

function walkAssetFiles(assetsDir, prefix = 'assets', out = []) {
  if (!fs.existsSync(assetsDir)) return out;
  const entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.name.startsWith('.') || ent.name === 'manifest.json') continue;
    const abs = path.join(assetsDir, ent.name);
    const rel = `${prefix}/${ent.name}`;
    if (ent.isDirectory()) {
      walkAssetFiles(abs, rel, out);
    } else if (ent.isFile()) {
      const st = fs.statSync(abs);
      out.push({ relPath: rel, absPath: abs, size: st.size, mtime: st.mtime.toISOString() });
    }
  }
  return out;
}

export function scanOrphanAssets(deckDir) {
  const absDeckDir = path.resolve(deckDir);
  const deckPath = path.join(absDeckDir, 'deck.json');
  const assetsDir = path.join(absDeckDir, 'assets');
  const currentDeck = fs.existsSync(deckPath) ? JSON.parse(fs.readFileSync(deckPath, 'utf8')) : {};

  const currentRefs = collectAssetRefs(currentDeck, new Set());
  const historyRefs = new Set();

  // Protect all assets referenced in history/snapshots/*.json and legacy snapshots/*.json
  for (const snapDir of [path.join(absDeckDir, 'history', 'snapshots'), path.join(absDeckDir, 'snapshots')]) {
    if (!fs.existsSync(snapDir)) continue;
    for (const name of fs.readdirSync(snapDir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const snap = JSON.parse(fs.readFileSync(path.join(snapDir, name), 'utf8'));
        collectAssetRefs(snap, historyRefs);
      } catch (_) {}
    }
  }

  const allFiles = walkAssetFiles(assetsDir);
  let totalBytes = 0;
  let usedBytes = 0;
  let historyProtectedCount = 0;
  let historyProtectedBytes = 0;
  const orphans = [];

  for (const f of allFiles) {
    totalBytes += f.size;
    if (currentRefs.has(f.relPath)) {
      usedBytes += f.size;
    } else if (historyRefs.has(f.relPath)) {
      historyProtectedCount++;
      historyProtectedBytes += f.size;
    } else {
      orphans.push({ relPath: f.relPath, size: f.size, mtime: f.mtime });
    }
  }

  orphans.sort((a, b) => b.size - a.size);
  const reclaimableBytes = orphans.reduce((acc, o) => acc + o.size, 0);

  return {
    ok: true,
    totalAssets: allFiles.length,
    totalBytes,
    usedCount: allFiles.length - historyProtectedCount - orphans.length,
    usedBytes,
    historyProtectedCount,
    historyProtectedBytes,
    orphanCount: orphans.length,
    reclaimableBytes,
    orphans,
  };
}

export function cleanOrphanAssets(deckDir, { relPaths = null, permanent = false } = {}) {
  const absDeckDir = fs.realpathSync(path.resolve(deckDir));
  const assetsRoot = fs.realpathSync(path.join(absDeckDir, 'assets'));
  const scan = scanOrphanAssets(absDeckDir);
  const orphanMap = new Map(scan.orphans.map((o) => [o.relPath, o]));

  const targets = Array.isArray(relPaths) && relPaths.length
    ? relPaths.filter((p) => orphanMap.has(p))
    : scan.orphans.map((o) => o.relPath);

  const trashDir = permanent
    ? null
    : path.join(absDeckDir, '.trash-assets', new Date().toISOString().replace(/[:.]/g, '-'));

  let cleanedCount = 0;
  let reclaimedBytes = 0;
  const cleaned = [];

  for (const rel of targets) {
    const abs = path.resolve(absDeckDir, rel);
    if (!abs.startsWith(assetsRoot + path.sep)) continue;
    if (!fs.existsSync(abs)) continue;
    const real = fs.realpathSync(abs);
    if (!real.startsWith(assetsRoot + path.sep)) continue;

    const info = orphanMap.get(rel);
    if (permanent) {
      fs.unlinkSync(real);
    } else {
      const subRel = path.relative(assetsRoot, real);
      const dst = path.join(trashDir, subRel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.renameSync(real, dst);
    }
    cleanedCount++;
    reclaimedBytes += info?.size || 0;
    cleaned.push(rel);
  }

  return {
    ok: true,
    cleanedCount,
    reclaimedBytes,
    permanent: !!permanent,
    trashDir: trashDir && cleanedCount > 0 ? trashDir : null,
    cleaned,
    remainingOrphans: Math.max(0, scan.orphanCount - cleanedCount),
  };
}
