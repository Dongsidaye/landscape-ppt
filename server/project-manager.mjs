/* ==========================================================================
   landscape-ppt 本地文件管理、多版本记录与跨设备 .lppt 便携工程包引擎
   (server/project-manager.mjs)

   核心架构能力：
   1. 工程规范与清单 (manifest.json)：
      - 标准化 `format: "landscape-ppt-package"`, `schemaVersion: "1.0"`
      - 任何安装了 landscape-ppt skill 的设备均可自动识别并打开
   2. 多版本管理与版本记录 (history/versions.json + snapshots/)：
      - 兼容旧版 snapshots/*.json 自动纳管
      - 支持手动里程碑版本、定时/大改自动留痕、恢复前安全保护点、本地备份记录
      - 自动计算版本间差异摘要（新增/删除/修改页数、皮肤变更）与逐页 Diff 明细
      - 支持置顶保护、重命名、恢复、按历史版本另存为副本、按历史版本导出 .lppt
   3. 本地文件管理：
      - 立即保存（同步落盘 deck.json + manifest.json）
      - 本地一键备份（落盘到 backups/*.lppt 并支持直接下载）
      - 另存为（深拷贝整套图文+版本历史至新目录并无缝切换当前工作区）
      - 另存为副本（独立存出完整目录或 .lppt 副本，保持当前工作区不变）
      - 最近项目列表与本地项目一键切换
   4. 跨设备便携包 (.lppt / .lppt.zip)：
      - 导出时自动扫描并内嵌 deck.json 引用的所有 `library/...` 资源至 `bundled-library/`
      - 在另一台设备打开/导入时自动校验 manifest.json、解压恢复 assets/ + bundled-library/ + history/，
        对目标设备缺失的 library 素材自动重映射至本地 assets/，确保 0 破图、版本记录 100% 延续！
   ========================================================================== */

import { atomicJson, storeAsset, safeChild, validatePackage } from './asset-store.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import JSZip from 'jszip';
import { DEFAULT_LIBRARY_DIR, resolveAssetFilePath } from './library.mjs';
import { buildDefaultDeck } from './scaffold-deck.mjs';

export const PACKAGE_FORMAT = 'landscape-ppt-package';
export const PACKAGE_SCHEMA_VERSION = '1.0';
export const SKILL_MIN_VERSION = '2.4.0';

const MAX_AUTO_VERSIONS = 20;
const AUTO_VERSION_MIN_INTERVAL_MS = 5 * 60 * 1000; // 5 分钟节流自动留痕

function sha256(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function sanitizeFileSlug(name, fallback = 'landscape-project') {
  const s = String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return !s || s.startsWith('.') ? fallback : s;
}

function nowStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function copyDirRecursive(srcDir, dstDir, { excludeNames = new Set() } = {}) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (excludeNames.has(ent.name)) continue;
    const s = path.join(srcDir, ent.name);
    const d = path.join(dstDir, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d, { excludeNames });
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

function dirStats(dirPath) {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(dirPath)) return { files, bytes };
  const walk = (p) => {
    for (const ent of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        files++;
        try { bytes += fs.statSync(full).size; } catch (_) {}
      }
    }
  };
  walk(dirPath);
  return { files, bytes };
}

function getPaths(deckDir) {
  const root = path.resolve(deckDir);
  return {
    root,
    deckJson: path.join(root, 'deck.json'),
    manifestJson: path.join(root, 'manifest.json'),
    assetsDir: path.join(root, 'assets'),
    linksDir: path.join(root, 'links'),
    exportsDir: path.join(root, 'exports'),
    backupsDir: path.join(root, 'backups'),
    snapshotsDir: path.join(root, 'snapshots'),
    historyDir: path.join(root, 'history'),
    versionsJson: path.join(root, 'history', 'versions.json'),
    importCacheDir: path.join(root, '.import_cache'),
  };
}

export function ensureProjectScaffold(deckDir, libraryDir = DEFAULT_LIBRARY_DIR) {
  const p = getPaths(deckDir);
  fs.mkdirSync(p.assetsDir, { recursive: true });
  fs.mkdirSync(p.linksDir, { recursive: true });
  fs.mkdirSync(p.exportsDir, { recursive: true });
  fs.mkdirSync(p.backupsDir, { recursive: true });
  fs.mkdirSync(p.snapshotsDir, { recursive: true });
  fs.mkdirSync(p.historyDir, { recursive: true });
  fs.mkdirSync(p.importCacheDir, { recursive: true });

  if (!fs.existsSync(p.deckJson)) {
    const initDeck = buildDefaultDeck({ libraryDir });
    fs.writeFileSync(p.deckJson, JSON.stringify(initDeck, null, 2), 'utf-8');
  }
  const deck = readDeck(p.root);
  if(!readManifest(p.root)) syncManifest(p.root, deck);
  syncVersionsIndex(p.root);
  recordRecentProject(p.root, deck, libraryDir);
  return p;
}

export function readDeck(deckDir) {
  const p = getPaths(deckDir);
  return JSON.parse(fs.readFileSync(p.deckJson, 'utf-8'));
}

export function writeDeckAtomic(deckDir, deck) {
  const p = getPaths(deckDir);
  fs.mkdirSync(p.root, { recursive: true });
  if (!Array.isArray(deck?.slides) || deck.slides.some(slide=>!slide?.type || typeof slide.type!=='string'))
    throw Object.assign(new Error('页面数据无效，工程未写入'),{status:422});
  atomicJson(p.deckJson,deck);
  return JSON.stringify(deck,null,2);
}

// ---------- 工程规范清单 manifest.json ----------
export function readManifest(deckDir) {
  const p = getPaths(deckDir);
  if (fs.existsSync(p.manifestJson)) {
    try { return JSON.parse(fs.readFileSync(p.manifestJson, 'utf-8')); } catch (_) {}
  }
  return null;
}

function buildManifest(deckDir, deck = null, extra = {}) {
  const p = getPaths(deckDir);
  const d = deck || (fs.existsSync(p.deckJson) ? readDeck(p.root) : null);
  const prev = readManifest(p.root) || {};
  const now = new Date().toISOString();
  const versions = readVersionsIndexRaw(p.root);
  const latestManual = versions.find((v) => v.kind === 'manual') || versions[0];
  const manifest = {
    format: PACKAGE_FORMAT,
    schemaVersion: PACKAGE_SCHEMA_VERSION,
    skill: 'landscape-ppt',
    skillMinVersion: SKILL_MIN_VERSION,
    projectId: prev.projectId || `lppt_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    title: d?.meta?.title || prev.title || path.basename(p.root),
    subtitle: d?.meta?.subtitle || prev.subtitle || '',
    stage: d?.meta?.stage || prev.stage || '',
    theme: d?.global?.theme || prev.theme || 'black-gold',
    slideCount: Array.isArray(d?.slides) ? d.slides.length : (prev.slideCount || 0),
    currentVersion: latestManual?.versionTag || prev.currentVersion || 'V1',
    versionCount: versions.length,
    createdAt: prev.createdAt || now,
    savedAt: now,
    savedByPlatform: `${process.platform}/${os.arch()}`,
    ...extra,
  };
  return manifest;
}

export function syncManifest(deckDir, deck = null, extra = {}) {
  const manifest=buildManifest(deckDir,deck,extra);
  atomicJson(getPaths(deckDir).manifestJson,manifest);
  return manifest;
}

// ---------- 最近项目记录 (.recent-projects.json) ----------
function getRecentPath(libraryDir = DEFAULT_LIBRARY_DIR) {
  return path.join(path.resolve(libraryDir), '.recent-projects.json');
}

export function recordRecentProject(deckDir, deck = null, libraryDir = DEFAULT_LIBRARY_DIR) {
  try {
    const abs = path.resolve(deckDir);
    const d = deck || (fs.existsSync(path.join(abs, 'deck.json')) ? readDeck(abs) : null);
    const fp = getRecentPath(libraryDir);
    let list = [];
    if (fs.existsSync(fp)) {
      try { list = JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch (_) { list = []; }
    }
    if (!Array.isArray(list)) list = [];
    list = list.filter((x) => x && path.resolve(x.dir || '') !== abs && fs.existsSync(path.join(x.dir || '', 'deck.json')));
    list.unshift({
      dir: abs,
      title: d?.meta?.title || path.basename(abs),
      theme: d?.global?.theme || 'black-gold',
      slideCount: Array.isArray(d?.slides) ? d.slides.length : 0,
      openedAt: new Date().toISOString(),
    });
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    atomicJson(fp,list.slice(0,16));
  } catch (_) {}
}

export function listRecentProjects(libraryDir = DEFAULT_LIBRARY_DIR, currentDeckDir = '') {
  const fp = getRecentPath(libraryDir);
  const curAbs = currentDeckDir ? path.resolve(currentDeckDir) : '';
  let list = [];
  if (fs.existsSync(fp)) {
    try { list = JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch (_) { list = []; }
  }
  if (!Array.isArray(list)) list = [];
  return list
    .filter((x) => x && x.dir && fs.existsSync(path.join(x.dir, 'deck.json')))
    .map((x) => {
      const m = readManifest(x.dir);
      return {
        dir: path.resolve(x.dir),
        title: m?.title || x.title || path.basename(x.dir),
        theme: m?.theme || x.theme || 'black-gold',
        slideCount: m?.slideCount ?? x.slideCount ?? 0,
        currentVersion: m?.currentVersion || 'V1',
        savedAt: m?.savedAt || x.openedAt || '',
        isCurrent: curAbs && path.resolve(x.dir) === curAbs,
      };
    });
}

// ---------- 版本差异对比计算 (Deck Diff) ----------
function slideLabel(s, idx) {
  const t = s?.data?.titleZh || s?.data?.titleLine1 || s?.data?.heroTitle || s?.type || `第${idx + 1}页`;
  return `P${String(idx + 1).padStart(2, '0')} ${s?.type || ''}·${String(t).slice(0, 20)}`;
}

export function computeDeckDiff(oldDeck, newDeck) {
  if (!oldDeck || !newDeck) {
    return { summary: '初始版本', added: [], removed: [], modified: [], themeChanged: false };
  }
  const oldSlides = Array.isArray(oldDeck.slides) ? oldDeck.slides : [];
  const newSlides = Array.isArray(newDeck.slides) ? newDeck.slides : [];
  const oldMap = new Map(oldSlides.map((s, i) => [s.id || `idx_${i}`, { s, i }]));
  const newMap = new Map(newSlides.map((s, i) => [s.id || `idx_${i}`, { s, i }]));

  const added = [];
  const removed = [];
  const modified = [];

  newSlides.forEach((s, i) => {
    const key = s.id || `idx_${i}`;
    if (!oldMap.has(key)) {
      added.push(slideLabel(s, i));
    } else {
      const prev = oldMap.get(key).s;
      if (JSON.stringify(prev) !== JSON.stringify(s)) {
        modified.push(slideLabel(s, i));
      }
    }
  });
  oldSlides.forEach((s, i) => {
    const key = s.id || `idx_${i}`;
    if (!newMap.has(key)) removed.push(slideLabel(s, i));
  });

  const themeChanged = (oldDeck.global?.theme || '') !== (newDeck.global?.theme || '');
  const parts = [];
  if (added.length) parts.push(`+${added.length}页`);
  if (removed.length) parts.push(`-${removed.length}页`);
  if (modified.length) parts.push(`改${modified.length}页`);
  if (themeChanged) parts.push(`换肤:${newDeck.global?.theme}`);
  const summary = parts.length ? parts.join(' · ') : '微调/保持结构';
  return { summary, added, removed, modified, themeChanged };
}

// ---------- 多版本管理与版本记录 ----------
function readVersionsIndexRaw(deckDir) {
  const p = getPaths(deckDir);
  if (!fs.existsSync(p.versionsJson)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(p.versionsJson, 'utf-8'));
    return Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.versions) ? parsed.versions : []);
  } catch (_) {
    return [];
  }
}

function writeVersionsIndexRaw(deckDir, list) {
  const p = getPaths(deckDir);
  fs.mkdirSync(p.historyDir, { recursive: true });
  atomicJson(p.versionsJson, {
    schemaVersion: PACKAGE_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    versions: list,
  });
}

export function syncVersionsIndex(deckDir, {readOnly=false}={}) {
  const p = getPaths(deckDir);
  if (!readOnly) {
    fs.mkdirSync(p.snapshotsDir, { recursive: true });
    fs.mkdirSync(p.historyDir, { recursive: true });
  }
  if (!fs.existsSync(p.snapshotsDir)) return [];
  const existing = readVersionsIndexRaw(p.root);
  const byId = new Map(existing.map((v) => [v.id, v]));
  const diskFiles = fs.readdirSync(p.snapshotsDir).filter((f) => f.endsWith('.json'));
  const diskIds = new Set(diskFiles.map((f) => f.replace(/\.json$/, '')));

  // 移除已被删除的磁盘文件记录
  const synced = existing.filter((v) => diskIds.has(v.id));

  // 纳管旧版 snapshots/*.json
  let nextNum = synced.reduce((mx, v) => Math.max(mx, Number(v.seq || 0)), 0) + 1;
  for (const f of diskFiles) {
    const id = f.replace(/\.json$/, '');
    if (byId.has(id)) continue;
    try {
      const fp = path.join(p.snapshotsDir, f);
      const st = fs.statSync(fp);
      const rec = JSON.parse(fs.readFileSync(fp, 'utf-8'));
      const kind = id.startsWith('auto_') ? 'auto'
        : (id.startsWith('pre_') ? 'pre-restore'
          : (id.startsWith('bak_') ? 'backup' : 'manual'));
      const seq = nextNum++;
      synced.push({
        id: rec.id || id,
        seq: rec.seq || seq,
        versionTag: rec.versionTag || (kind === 'manual' ? `V${seq}` : (kind === 'auto' ? '自动' : (kind === 'backup' ? '备份' : '保护点'))),
        kind: rec.kind || kind,
        name: rec.name || f,
        note: rec.note || '',
        savedAt: rec.savedAt || st.mtime.toISOString(),
        slideCount: rec.deck?.slides?.length || 0,
        theme: rec.deck?.global?.theme || 'black-gold',
        diffSummary: rec.diffSummary || '历史快照',
        pinned: !!rec.pinned,
        sizeBytes: st.size,
        deckHash: rec.deck ? sha256(JSON.stringify(rec.deck)).slice(0, 12) : '',
      });
    } catch (_) {}
  }

  synced.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
  if (!readOnly && JSON.stringify(existing)!==JSON.stringify(synced)) writeVersionsIndexRaw(p.root, synced);
  return synced;
}

export function listVersions(deckDir) {
  return syncVersionsIndex(deckDir);
}

export function loadVersionRecord(deckDir, id) {
  const p = getPaths(deckDir);
  const safeId = path.basename(String(id || ''));
  const fp = path.join(p.snapshotsDir, `${safeId}.json`);
  if (!safeId || !fs.existsSync(fp)) return null;
  try {
    return JSON.parse(fs.readFileSync(fp, 'utf-8'));
  } catch (_) {
    return null;
  }
}

export function createVersion(deckDir, deck, {
  name = '',
  note = '',
  kind = 'manual', // manual | auto | pre-restore | backup | save-as
  pinned = false,
} = {}) {
  const p = getPaths(deckDir);
  fs.mkdirSync(p.snapshotsDir, { recursive: true });
  const list = syncVersionsIndex(p.root);

  const deckJsonStr = JSON.stringify(deck);
  const deckHash = sha256(deckJsonStr).slice(0, 12);

  // 自动留痕去重与节流：若与最近版本哈希完全一致则跳过；若距上次 auto 不足 5 分钟且非结构大改则跳过
  if (kind === 'auto') {
    const latest = list[0];
    if (latest && latest.deckHash === deckHash) return null;
    const latestAuto = list.find((v) => v.kind === 'auto');
    if (latestAuto) {
      const elapsed = Date.now() - Date.parse(latestAuto.savedAt || 0);
      const slideDelta = Math.abs((deck?.slides?.length || 0) - (latestAuto.slideCount || 0));
      if (elapsed < AUTO_VERSION_MIN_INTERVAL_MS && slideDelta < 2) return null;
    }
  }

  // 与上一版本计算 Diff 摘要
  let prevDeck = null;
  if (list[0]) {
    const prevRec = loadVersionRecord(p.root, list[0].id);
    if (prevRec?.deck) prevDeck = prevRec.deck;
  }
  const diff = computeDeckDiff(prevDeck, deck);

  const manualCount = list.filter((v) => v.kind === 'manual').length;
  const seq = list.reduce((mx, v) => Math.max(mx, Number(v.seq || 0)), 0) + 1;
  const prefix = kind === 'auto' ? 'auto'
    : (kind === 'pre-restore' ? 'pre'
      : (kind === 'backup' ? 'bak' : (kind === 'save-as' ? 'fork' : 'ver')));
  const id = `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const versionTag = kind === 'manual' ? `V${manualCount + 1}`
    : (kind === 'auto' ? '自动留痕'
      : (kind === 'backup' ? '备份点'
        : (kind === 'save-as' ? '另存点' : '恢复保护')));
  const finalName = String(name || '').trim() || (
    kind === 'manual' ? `${versionTag} 方案里程碑`
      : (kind === 'auto' ? `自动保存 (${new Date().toLocaleTimeString('zh-CN', { hour12: false })})`
        : (kind === 'backup' ? `本地备份 (${nowStamp()})` : '恢复前自动保护'))
  );

  const savedAt = new Date().toISOString();
  const fullRec = {
    id,
    seq,
    versionTag,
    kind,
    name: finalName,
    note: String(note || '').trim(),
    savedAt,
    diffSummary: diff.summary,
    pinned: !!pinned,
    deckHash,
    deck,
  };
  const snapFile = path.join(p.snapshotsDir, `${id}.json`);
  const raw = JSON.stringify(fullRec, null, 2);
  fs.writeFileSync(snapFile, raw, { flag: 'wx' });

  const meta = {
    id,
    seq,
    versionTag,
    kind,
    name: finalName,
    note: fullRec.note,
    savedAt,
    slideCount: deck?.slides?.length || 0,
    theme: deck?.global?.theme || 'black-gold',
    diffSummary: diff.summary,
    pinned: !!pinned,
    sizeBytes: Buffer.byteLength(raw, 'utf-8'),
    deckHash,
  };

  list.unshift(meta);

  // 自动留痕滚动裁剪（只裁未置顶的 auto 版本，里程碑永不自动删除）
  if (kind === 'auto') {
    const unpinnedAutos = list.filter((v) => v.kind === 'auto' && !v.pinned);
    if (unpinnedAutos.length > MAX_AUTO_VERSIONS) {
      const toDrop = new Set(unpinnedAutos.slice(MAX_AUTO_VERSIONS).map((v) => v.id));
      for (const dropId of toDrop) {
        try { fs.unlinkSync(path.join(p.snapshotsDir, `${dropId}.json`)); } catch (_) {}
      }
      const trimmed = list.filter((v) => !toDrop.has(v.id));
      writeVersionsIndexRaw(p.root, trimmed);
      syncManifest(p.root, deck);
      return meta;
    }
  }

  writeVersionsIndexRaw(p.root, list);
  syncManifest(p.root, deck);
  return meta;
}

export function updateVersionMeta(deckDir, id, patch = {}) {
  const p = getPaths(deckDir);
  const safeId = path.basename(String(id || ''));
  const list = syncVersionsIndex(p.root);
  const item = list.find((v) => v.id === safeId);
  if (!item) return null;
  if (typeof patch.name === 'string' && patch.name.trim()) item.name = patch.name.trim();
  if (typeof patch.note === 'string') item.note = patch.note.trim();
  if (typeof patch.pinned === 'boolean') item.pinned = patch.pinned;
  writeVersionsIndexRaw(p.root, list);
  const fp = path.join(p.snapshotsDir, `${safeId}.json`);
  if (fs.existsSync(fp)) {
    try {
      const rec = JSON.parse(fs.readFileSync(fp, 'utf-8'));
      rec.name = item.name;
      rec.note = item.note;
      rec.pinned = item.pinned;
      atomicJson(fp,rec);
    } catch (_) {}
  }
  return item;
}

export function deleteVersion(deckDir, id) {
  const p = getPaths(deckDir);
  const safeId = path.basename(String(id || ''));
  const list = syncVersionsIndex(p.root);
  const item = list.find((v) => v.id === safeId);
  if (item?.pinned) throw new Error('该版本已置顶保护，请先取消置顶再删除');
  const fp = path.join(p.snapshotsDir, `${safeId}.json`);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  const next = list.filter((v) => v.id !== safeId);
  writeVersionsIndexRaw(p.root, next);
  syncManifest(p.root);
  return next;
}

export function restoreVersion(deckDir, id) {
  const p = getPaths(deckDir);
  const rec = loadVersionRecord(p.root, id);
  if (!rec?.deck) throw new Error('未找到目标版本快照');
  // 恢复前自动存一个保护点
  if (fs.existsSync(p.deckJson)) {
    const curDeck = readDeck(p.root);
    createVersion(p.root, curDeck, {
      name: `恢复「${rec.name}」前自动保护`,
      note: '系统在回滚历史版本前自动创建的安全快照',
      kind: 'pre-restore',
    });
  }
  writeDeckAtomic(p.root, rec.deck);
  syncManifest(p.root, rec.deck);
  return { deck: rec.deck, restoredMeta: { id: rec.id, name: rec.name, versionTag: rec.versionTag } };
}

export function diffVersionAgainstCurrent(deckDir, id) {
  const p = getPaths(deckDir);
  const rec = loadVersionRecord(p.root, id);
  if (!rec?.deck) throw new Error('未找到目标版本');
  const curDeck = readDeck(p.root);
  return {
    version: { id: rec.id, name: rec.name, versionTag: rec.versionTag, savedAt: rec.savedAt },
    diff: computeDeckDiff(rec.deck, curDeck),
  };
}

// ---------- 收集 deck.json 中引用的全部资源路径 ----------
function collectReferencedPaths(obj, out = new Set()) {
  if (typeof obj === 'string') {
    const clean = obj.split('?')[0].split('#')[0];
    if (clean.startsWith('assets/') || clean.startsWith('links/') || clean.startsWith('library/')) out.add(clean);
    return out;
  }
  if (Array.isArray(obj)) { obj.forEach((v) => collectReferencedPaths(v, out)); return out; }
  if (obj && typeof obj === 'object') {
    for (const v of Object.values(obj)) collectReferencedPaths(v, out);
  }
  return out;
}

function rewritePaths(obj, mapFn) {
  if (typeof obj === 'string') return mapFn(obj);
  if (Array.isArray(obj)) return obj.map((v) => rewritePaths(v, mapFn));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = rewritePaths(v, mapFn);
    return out;
  }
  return obj;
}

// ---------- 跨设备便携工程包 (.lppt) 导出 ----------
export async function buildPortablePackageBuffer(deckDir, {
  libraryDir = DEFAULT_LIBRARY_DIR,
  includeHistory = true,
  bundleLibraryDeps = true,
  deckOverride = null,
  versionId = '',
} = {}) {
  const p = getPaths(deckDir);
  let targetDeck = deckOverride || readDeck(p.root);
  let versionTag = readManifest(p.root)?.currentVersion || 'V1';
  if (versionId) {
    const rec = loadVersionRecord(p.root, versionId);
    if (!rec?.deck) throw new Error('指定的历史版本不存在');
    targetDeck = rec.deck;
    versionTag = rec.versionTag || versionId;
  }

  const zip = new JSZip();
  const checksums = {};
  const deckRaw = JSON.stringify(targetDeck, null, 2);
  zip.file('deck.json', deckRaw);
  checksums['deck.json'] = `sha256:${sha256(deckRaw)}`;

  // 1) 打包项目 assets/ 与 links/ 全部资源（保证当前页、历史旧图、链接图与 links/manifest.json 100% 便携）
  let assetCount = 0;
  let linkCount = 0;
  const packSubDir = (rootDir, prefix, onFile) => {
    if (!fs.existsSync(rootDir)) return;
    const walk = (dir, relBase = '') => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.name.startsWith('.')) continue;
        const full = path.join(dir, ent.name);
        const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
        if (ent.isDirectory()) walk(full, rel);
        else if (ent.isFile()) {
          zip.file(`${prefix}/${rel}`, fs.readFileSync(full));
          onFile();
        }
      }
    };
    walk(rootDir);
  };
  packSubDir(p.assetsDir, 'assets', () => { assetCount++; });
  packSubDir(p.linksDir, 'links', () => { linkCount++; });

  // Validate the same set of references that import will need, including
  // historical slides. Never create/update the source index during a download.
  const versions = includeHistory && !versionId ? syncVersionsIndex(p.root,{readOnly:true}) : [];
  const refs = collectReferencedPaths(targetDeck);
  for (const v of versions) {
    safeChild(p.root,'snapshots/'+v.id+'.json');
    const rec = loadVersionRecord(p.root, v.id);
    if (!rec?.deck) throw Object.assign(new Error('无法读取历史版本 '+v.id),{status:422});
    collectReferencedPaths(rec.deck, refs);
  }
  let bundledLibCount = 0;
  for (const ref of refs) {
    if (ref.startsWith('assets/') || ref.startsWith('links/')) {
      if (zip.file(ref)) continue;
    } else {
      if (!bundleLibraryDeps) continue;
      const abs = resolveAssetFilePath(ref, p.root, libraryDir);
      if (abs) {
        zip.file('bundled-library/'+ref.slice('library/'.length), fs.readFileSync(abs));
        bundledLibCount++;
        continue;
      }
    }
    throw Object.assign(new Error('工程包缺少引用素材 '+ref+'，请补齐或检查历史版本'),{status:422});
  }

  let historyCount = 0;
  if (includeHistory && !versionId) {
    zip.file('history/versions.json', JSON.stringify({
      schemaVersion: PACKAGE_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      versions,
    }, null, 2));
    for (const v of versions) {
      const fp = path.join(p.snapshotsDir, `${v.id}.json`);
      if (fs.existsSync(fp)) {
        zip.file(`history/snapshots/${v.id}.json`, fs.readFileSync(fp));
        historyCount++;
      }
    }
  }

  // 4) 写入跨设备识别清单 manifest.json 与说明文件
  for (const f of Object.values(zip.files)) {
    if (!f.dir) checksums[f.name]='sha256:'+sha256(await f.async('nodebuffer'));
  }
  const baseManifest = buildManifest(p.root, targetDeck);
  const pkgManifest = {
    ...baseManifest,
    format: PACKAGE_FORMAT,
    schemaVersion: PACKAGE_SCHEMA_VERSION,
    skill: 'landscape-ppt',
    skillMinVersion: SKILL_MIN_VERSION,
    exportedAt: new Date().toISOString(),
    exportedVersion: versionTag,
    includesHistory: includeHistory && !versionId,
    historyCount,
    assetCount,
    linkCount,
    bundledLibraryCount: bundledLibCount,
    integrity: 'all-v1', checksums,
  };
  zip.file('manifest.json', JSON.stringify(pkgManifest, null, 2));
  zip.file('README_OPEN_WITH_SKILL.txt', [
    'Landscape PPT Studio Portable Project Package (.lppt)',
    `Format: ${PACKAGE_FORMAT} v${PACKAGE_SCHEMA_VERSION}`,
    `Project: ${pkgManifest.title} (${pkgManifest.slideCount} slides · ${versionTag})`,
    '',
    '如何在另一台设备打开本文件：',
    '1. 在任意安装了 landscape-ppt Skill 的 AI Agent 中直接把本 .lppt 文件发给 Agent 并说「用 landscape-ppt 打开这个方案」；',
    '2. 或在命令行执行：node "<landscape-ppt-skill>/server/serve.mjs" --open "<本文件路径.lppt>" --port 5380',
    '3. 或在已打开的 Studio 工作台点击顶栏「文件与版本 → 跨设备传输 → 打开 .lppt 工程包」直接拖入。',
  ].join('\n'));

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  const slug = sanitizeFileSlug(pkgManifest.title, 'landscape-deck');
  const fileName = `${slug}_${sanitizeFileSlug(versionTag, 'V1')}_${nowStamp()}.lppt`;
  return { buffer, fileName, manifest: pkgManifest };
}

// ---------- 跨设备便携工程包 (.lppt / .zip) 识别与解压打开 ----------
export async function inspectPortablePackage(buf) {
  const zip = await JSZip.loadAsync(buf);
  const {deck,manifest,integrity} = await validatePackage(zip);
  const historyFiles = Object.keys(zip.files).filter((k) => k.startsWith('history/snapshots/') && k.endsWith('.json'));
  const assetFiles = Object.keys(zip.files).filter((k) => k.startsWith('assets/') && !zip.files[k].dir);
  const libFiles = Object.keys(zip.files).filter((k) => k.startsWith('bundled-library/') && !zip.files[k].dir);
  return {
    valid: true, integrity,
    format: manifest?.format || 'legacy-zip',
    schemaVersion: manifest?.schemaVersion || '0.9',
    title: manifest?.title || deck?.meta?.title || '导入景观方案',
    theme: manifest?.theme || deck?.global?.theme || 'black-gold',
    slideCount: Array.isArray(deck?.slides) ? deck.slides.length : 0,
    exportedVersion: manifest?.exportedVersion || manifest?.currentVersion || 'V1',
    savedAt: manifest?.exportedAt || manifest?.savedAt || '',
    assetCount: assetFiles.length,
    bundledLibraryCount: libFiles.length,
    historyCount: historyFiles.length,
  };
}

export async function unpackPortablePackage(buf, targetDir, {
  libraryDir = DEFAULT_LIBRARY_DIR,
  backupExisting = true,
} = {}) {
  const zip = await JSZip.loadAsync(buf);
  const {deck,integrity} = await validatePackage(zip);
  const p = getPaths(targetDir);
  const replacing = fs.existsSync(p.deckJson);
  if (replacing && !backupExisting) throw new Error('目标工程已存在');
  if (!backupExisting) {
    fs.mkdirSync(path.dirname(p.root),{recursive:true});
    fs.mkdirSync(p.root);
  } else fs.mkdirSync(p.root,{recursive:true});
  const stage = fs.mkdtempSync(path.join(p.root,'.incoming-'));
  const media = [], linkMedia = [], snapshots = [], written=[];
  let assetManifest, linksManifest, backup, remappedLibraryAssets=0;
  const remap=new Map();
  try {
    // Finish decompression and validation before touching any existing project file.
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const name=entry.name;
      if (/^(history\/)?snapshots\/[^/]+\.json$/.test(name)) {
        const rec=JSON.parse(await entry.async('string'));
        if (!Array.isArray(rec?.deck?.slides)) throw new Error('无效的历史快照');
        snapshots.push({rec,id:path.basename(name,'.json')});
      } else if (name==='assets/manifest.json') {
        const m=JSON.parse(await entry.async('string'));
        assetManifest=Array.isArray(m)?m:m.assets;
        if (!Array.isArray(assetManifest)) throw new Error('无效的图片来源清单');
      } else if (name==='links/manifest.json') {
        const lm=JSON.parse(await entry.async('string'));
        if (!lm || typeof lm !== 'object') throw new Error('无效的链接清单');
        linksManifest=lm;
      } else if (name.startsWith('links/')) {
        safeChild(p.root, name);
        const tmp=path.join(stage,'link_'+String(linkMedia.length));
        fs.writeFileSync(tmp,await entry.async('nodebuffer'),{flag:'wx'});
        linkMedia.push({ref:name,tmp});
      } else if (/^(assets|bundled-library)\//.test(name)) {
        const fromLib=name.startsWith('bundled-library/');
        const ref=fromLib ? name.replace('bundled-library/','library/') : name;
        const preferred=fromLib ? name.replace('bundled-library/','assets/_bundled_lib/') : name;
        safeChild(p.root,preferred);
        const tmp=path.join(stage,String(media.length));
        fs.writeFileSync(tmp,await entry.async('nodebuffer'),{flag:'wx'});
        media.push({fromLib,ref,preferred,tmp});
      }
    }
    const refs=collectReferencedPaths(deck);
    for(const {rec} of snapshots) collectReferencedPaths(rec.deck,refs);
    const included=new Set([...media.map(m=>m.ref), ...linkMedia.map(m=>m.ref)]);
    for (const ref of refs) {
      if ((ref.startsWith('assets/') || ref.startsWith('links/')) && !included.has(ref)) throw new Error('工程包内缺少素材 '+ref);
      if (ref.startsWith('library/') && !included.has(ref) && !resolveAssetFilePath(ref,p.root,libraryDir))
        throw new Error('本机与包内均缺少公共素材 '+ref);
    }
    for (const dir of ['assets','links','exports','backups','snapshots','history']) fs.mkdirSync(safeChild(p.root,dir),{recursive:true});
    if (replacing) {
      const old = readDeck(p.root);
      const full = await buildPortablePackageBuffer(p.root,{libraryDir,includeHistory:true});
      backup=path.join(p.backupsDir,'before-import-'+crypto.randomUUID()+'.lppt');
      fs.writeFileSync(backup,full.buffer,{flag:'wx'});
      createVersion(p.root,old,{name:'导入 .lppt 包前自动保护',kind:'pre-restore',note:path.basename(backup)});
    }
    const rewrite = obj=>rewritePaths(obj,s=>remap.get(s)||s);
    for(const {fromLib,ref,preferred,tmp} of media) {
      const data=fs.readFileSync(tmp);
      if (fromLib) {
        const existing=resolveAssetFilePath(ref,p.root,libraryDir);
        if(existing && sha256(fs.readFileSync(existing))===sha256(data)) continue;
        remappedLibraryAssets++;
      }
      const result=storeAsset(p.root,data,preferred,{preserveName:true});
      if (result.created) written.push(path.join(p.root,result.src));
      remap.set(ref,result.src);
    }
    for (const { ref, tmp } of linkMedia) {
      const data = fs.readFileSync(tmp);
      let destRel = ref;
      let destAbs = safeChild(p.root, destRel);
      if (fs.existsSync(destAbs)) {
        if (sha256(fs.readFileSync(destAbs)) !== sha256(data)) {
          const ext = path.extname(ref);
          const stem = ref.slice(0, -ext.length || undefined);
          let n = 2;
          do {
            destRel = `${stem}_${n++}${ext}`;
            destAbs = safeChild(p.root, destRel);
          } while (fs.existsSync(destAbs));
          fs.mkdirSync(path.dirname(destAbs), { recursive: true });
          fs.writeFileSync(destAbs, data, { flag: 'wx' });
          written.push(destAbs);
        }
      } else {
        fs.mkdirSync(path.dirname(destAbs), { recursive: true });
        fs.writeFileSync(destAbs, data, { flag: 'wx' });
        written.push(destAbs);
      }
      remap.set(ref, destRel);
    }
    if (linksManifest) {
      const lmFile = safeChild(p.root, 'links/manifest.json');
      const existingLm = fs.existsSync(lmFile) ? (() => { try { return JSON.parse(fs.readFileSync(lmFile, 'utf8')); } catch { return null; } })() : null;
      const bySrc = new Map();
      const prevArr = Array.isArray(existingLm?.items) ? existingLm.items : [];
      for (const item of prevArr) if (item?.projectSrc) bySrc.set(item.projectSrc, item);
      const nextArr = Array.isArray(linksManifest.items) ? linksManifest.items : [];
      for (const item of nextArr) {
        if (!item?.projectSrc) continue;
        const nextKey = remap.get(item.projectSrc) || item.projectSrc;
        bySrc.set(nextKey, {
          ...item,
          projectSrc: nextKey,
          previousArchiveSrc: item.previousArchiveSrc ? (remap.get(item.previousArchiveSrc) || item.previousArchiveSrc) : '',
        });
      }
      atomicJson(lmFile, {
        schemaVersion: 1,
        autoUpdate: linksManifest.autoUpdate !== false,
        items: [...bySrc.values()],
      });
    }
    for (const {id,rec} of snapshots) {
      const key=fs.existsSync(safeChild(p.root,'snapshots/'+id+'.json')) ? 'import_'+crypto.randomUUID() : id;
      const file=safeChild(p.root,'snapshots/'+key+'.json');
      const next=rewrite(rec.deck);
      fs.writeFileSync(file,JSON.stringify({...rec,id:key,deck:next,deckHash:sha256(JSON.stringify(next)).slice(0,12)},null,2),{flag:'wx'});
      written.push(file);
    }
    if (assetManifest) {
      const file=safeChild(p.root,'assets/manifest.json');
      const before=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[];
      const records=Array.isArray(before)?before:before.assets;
      records.push(...rewrite(assetManifest));
      atomicJson(file,before);
    }
    const finalDeck=rewrite(deck);
    syncVersionsIndex(p.root);
    writeDeckAtomic(p.root,finalDeck);
    written.length=0;
    const manifest=syncManifest(p.root,finalDeck,{importedFromPackageAt:new Date().toISOString()});
    recordRecentProject(p.root,finalDeck,libraryDir);
    return {deckDir:p.root,deck:finalDeck,manifest,restoredHistory:snapshots.length,remappedLibraryAssets,integrity,backup};
  } catch(err) {
    for (const f of written) fs.rmSync(f,{force:true});
    throw err;
  } finally { fs.rmSync(stage,{recursive:true,force:true}); }
}

export function listBackups(deckDir) {
  const p = getPaths(deckDir);
  if (!fs.existsSync(p.backupsDir)) return [];
  return fs.readdirSync(p.backupsDir)
    .filter((f) => /\.(lppt|zip)$/i.test(f))
    .map((f) => {
      const fp = path.join(p.backupsDir, f);
      const st = fs.statSync(fp);
      return {
        fileName: f,
        path: fp,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createLocalBackup(deckDir, {
  libraryDir = DEFAULT_LIBRARY_DIR,
  label = '',
  includeHistory = true,
} = {}) {
  const p = getPaths(deckDir);
  fs.mkdirSync(p.backupsDir, { recursive: true });
  const deck = readDeck(p.root);
  const pkg = await buildPortablePackageBuffer(p.root, { libraryDir, includeHistory, bundleLibraryDeps: true });
  const safeLabel = label ? `_${sanitizeFileSlug(label)}` : '';
  const slug = sanitizeFileSlug(deck?.meta?.title || path.basename(p.root), 'landscape-deck');
  const fileName = `${slug}${safeLabel}_backup_${nowStamp()}_${crypto.randomUUID().slice(0,8)}.lppt`;
  const outPath = path.join(p.backupsDir, fileName);
  // A failed build or disk write must never claim a successful backup.
  fs.writeFileSync(outPath, pkg.buffer, {flag:'wx'});
  const ver = createVersion(p.root, deck, {
    name: label ? `本地备份 · ${label}` : `本地备份 (${nowStamp()})`,
    note: '同步生成了本地 .lppt 离线备份包',
    kind: 'backup',
  });
  return {
    fileName,
    path: outPath,
    sizeBytes: pkg.buffer.length,
    version: ver,
    backups: listBackups(p.root),
  };
}

// ---------- 另存为 (Save As) & 另存为副本 (Save a Copy) ----------
export function cloneProjectDirectory(srcDeckDir, {
  newName = '',
  targetParentDir = '',
  deckOverride = null,
  versionId = '',
  isCopy = false,
  libraryDir = DEFAULT_LIBRARY_DIR,
} = {}) {
  const src = getPaths(srcDeckDir);
  const parent = targetParentDir && String(targetParentDir).trim()
    ? path.resolve(String(targetParentDir).trim())
    : path.dirname(src.root);
  fs.mkdirSync(parent, { recursive: true });

  let baseDeck = deckOverride || readDeck(src.root);
  if (versionId) {
    const rec = loadVersionRecord(src.root, versionId);
    if (!rec?.deck) throw new Error('指定的历史版本不存在');
    baseDeck = rec.deck;
  }

  const defaultTitle = isCopy
    ? `${baseDeck?.meta?.title || path.basename(src.root)}_副本`
    : `${baseDeck?.meta?.title || path.basename(src.root)}_新版本`;
  const finalTitle = String(newName || '').trim() || defaultTitle;
  const folderBase = sanitizeFileSlug(finalTitle, isCopy ? 'project_copy' : 'project_saveas');

  let destDir = path.join(parent, folderBase);
  if (fs.existsSync(destDir)) {
    destDir = path.join(parent, `${folderBase}_${nowStamp()}`);
  }
  fs.mkdirSync(parent,{recursive:true});
  try { fs.mkdirSync(destDir); }
  catch(e) {
    if(e.code!=='EEXIST') throw e;
    destDir=fs.mkdtempSync(path.join(parent,folderBase+'_'));
  }

  // 深拷贝 assets / links / snapshots / history（排除 .import_cache 与旧 exports）
  copyDirRecursive(src.assetsDir, path.join(destDir, 'assets'));
  copyDirRecursive(src.linksDir, path.join(destDir, 'links'));
  copyDirRecursive(src.snapshotsDir, path.join(destDir, 'snapshots'));
  copyDirRecursive(src.historyDir, path.join(destDir, 'history'));
  fs.mkdirSync(path.join(destDir, 'exports'), { recursive: true });
  fs.mkdirSync(path.join(destDir, 'backups'), { recursive: true });
  fs.mkdirSync(path.join(destDir, '.import_cache'), { recursive: true });

  const nextDeck = JSON.parse(JSON.stringify(baseDeck));
  nextDeck.meta = nextDeck.meta || {};
  nextDeck.meta.title = finalTitle;
  writeDeckAtomic(destDir, nextDeck);

  // 为新项目重置独立的 projectId 并留下一条起源记录
  const dstPaths = getPaths(destDir);
  if (fs.existsSync(dstPaths.manifestJson)) {
    try { fs.unlinkSync(dstPaths.manifestJson); } catch (_) {}
  }
  createVersion(destDir, nextDeck, {
    name: isCopy ? `另存副本起点（源自 ${path.basename(src.root)}）` : `另存为起点（源自 ${path.basename(src.root)}）`,
    note: versionId ? `由历史版本 ${versionId} 分支创建` : '由当前方案完整复制创建',
    kind: 'save-as',
  });
  const manifest = syncManifest(destDir, nextDeck, {
    forkedFrom: src.root,
  });
  recordRecentProject(destDir, nextDeck, libraryDir);
  return { destDir, title: finalTitle, manifest, deck: nextDeck };
}

// ---------- 获取完整工程概览信息 ----------
export function getProjectInfo(deckDir, libraryDir = DEFAULT_LIBRARY_DIR) {
  const p = getPaths(deckDir);
  const deck = readDeck(p.root);
  const manifest = readManifest(p.root) || buildManifest(p.root,deck);
  const assets = dirStats(p.assetsDir);
  const versions = syncVersionsIndex(p.root);
  const backups = listBackups(p.root);
  return {
    deckDir: p.root,
    parentDir: path.dirname(p.root),
    manifest,
    stats: {
      slideCount: deck?.slides?.length || 0,
      assetFiles: assets.files,
      assetBytes: assets.bytes,
      versionCount: versions.length,
      manualVersionCount: versions.filter((v) => v.kind === 'manual').length,
      backupCount: backups.length,
    },
    versions,
    backups,
    recentProjects: listRecentProjects(libraryDir, p.root),
  };
}
