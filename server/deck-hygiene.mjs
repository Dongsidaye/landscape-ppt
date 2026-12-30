import { activeRefs } from './asset-leases.mjs';
/* ==========================================================================
   工程健康度与资产瘦身模块 (server/deck-hygiene.mjs)
   1. 乐观锁版本指纹 computeDeckRevision：防止浏览器多标签页并发保存静默覆盖
   2. 废弃素材安全扫描 scanOrphanAssets：同时交叉核验当前 deck.json 与全部历史版本快照，
      绝不误删仍在历史里程碑中被引用的图片
   3. 安全瘦身清理 cleanOrphanAssets：默认移入 .trash-assets/<ts>/（可恢复）或彻底删除，
      严格防止路径遍历越权
   ========================================================================== */

import { safeChild } from './asset-store.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function computeDeckRevisionFromRaw(rawText, file = '') {
  const identity = file ? fs.realpathSync(path.dirname(file)) : '';
  return crypto.createHash('sha256').update(identity).update('\0').update(String(rawText || ''), 'utf8').digest('hex').slice(0,32);
}

export function computeDeckRevision(deckJsonPath) {
  if (!fs.existsSync(deckJsonPath)) return '';
  return computeDeckRevisionFromRaw(fs.readFileSync(deckJsonPath, 'utf8'), deckJsonPath);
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

export function scanOrphanAssets(deckDir, protectedRefs=[]) {
  const absDeckDir = path.resolve(deckDir);
  const deckPath = path.join(absDeckDir, 'deck.json');
  const assetsDir = path.join(absDeckDir, 'assets');
  const currentDeck = fs.existsSync(deckPath) ? JSON.parse(fs.readFileSync(deckPath, 'utf8')) : {};

  const currentRefs = collectAssetRefs(currentDeck, new Set());
  collectAssetRefs(protectedRefs,currentRefs);
  collectAssetRefs(activeRefs(absDeckDir),currentRefs);
  const historyRefs = new Set();
  const assetsStat = fs.lstatSync(assetsDir, { throwIfNoEntry: false });
  if (assetsStat?.isSymbolicLink()) throw new Error('素材目录不允许链接');
  // assets/manifest.json is an append-only provenance audit log, NOT a GC root:
  // replaced or undone AI assets must remain eligible for safe trash cleanup
  // unless still referenced by deck.json, snapshots, or active window leases.


  // Protect all assets referenced in history/snapshots/*.json and legacy snapshots/*.json
  for (const snapDir of [path.join(absDeckDir, 'history', 'snapshots'), path.join(absDeckDir, 'snapshots')]) {
    if (!fs.existsSync(snapDir)) continue;
    for (const name of fs.readdirSync(snapDir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const snap = JSON.parse(fs.readFileSync(path.join(snapDir, name), 'utf8'));
        collectAssetRefs(snap, historyRefs);
      } catch { throw new Error("历史快照无法读取，已停止清理"); }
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
      const fingerprint=crypto.createHash('sha256').update(fs.readFileSync(f.absPath)).digest('hex');
      orphans.push({relPath:f.relPath,size:f.size,mtime:f.mtime,fingerprint});
    }
  }

  orphans.sort((a, b) => b.size - a.size);
  const reclaimableBytes = orphans.reduce((acc, o) => acc + o.size, 0);

  return {
    ok: true,
    totalAssets: allFiles.length,
    canRestore: !!latestTrash(absDeckDir),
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

export function cleanOrphanAssets(deckDir, { relPaths = [], protectedRefs = [], permanent = false } = {}) {
  const absDeckDir = fs.realpathSync(path.resolve(deckDir));
  const assetsPath = path.join(absDeckDir, 'assets');
  if (!fs.existsSync(assetsPath)) {
    return { ok: true, cleanedCount: 0, reclaimedBytes: 0, permanent: !!permanent, trashDir: null, cleaned: [], remainingOrphans: 0 };
  }
  const assetsRoot = fs.realpathSync(assetsPath);
  const scan = scanOrphanAssets(absDeckDir,protectedRefs);
  const orphanMap = new Map(scan.orphans.map((o) => [o.relPath, o]));

  const targets = new Set(relPaths.filter(r=>orphanMap.has(r.relPath) &&
    orphanMap.get(r.relPath).fingerprint===r.fingerprint && orphanMap.get(r.relPath).mtime===r.mtime).map(r=>r.relPath));
  const trashRoot=path.join(absDeckDir,'.trash-assets');
  if (fs.lstatSync(trashRoot,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('回收站路径无效');
  const trashDir=path.join(trashRoot,new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID());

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

function latestTrash(dir) {
  const root=path.join(dir,'.trash-assets');
  if (!fs.existsSync(root) || fs.lstatSync(root).isSymbolicLink()) return null;
  const last = fs.readdirSync(root,{withFileTypes:true}).filter(e=>e.isDirectory() && /^\d{4}-/.test(e.name))
    .map(e=>e.name).sort().reverse().find(name=>walkAssetFiles(path.join(root,name)).length);
  return last && path.join(root,last);
}

export function restoreTrash(dir) {
  const from=latestTrash(dir);
  if (!from) throw new Error('回收站为空');
  let count=0;
  for(const f of walkAssetFiles(from)) {
    const dest=safeChild(dir,f.relPath);
    if(fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(f.absPath,dest,fs.constants.COPYFILE_EXCL);
    fs.unlinkSync(f.absPath);
    count++;
  }
  return {ok:true,count};
}
