/* ==========================================================================
   InDesign-Style Live Asset Links & Resource Manager Engine (server/link-manager.mjs)
   - 默认所有导入图片以可读原文件名存入 <project>/links/，同时留存不可变内容快照于 assets/
   - 支持本机任意外部自定义路径直链（文件夹配页 / 原生 Finder 选择器 / 重新链接）
   - 实时目录监听 (fs.watch + 稳定写入防抖 + 轻量 stat 兜底) + SSE 推送前端原位热更新
   - 完整支持：单图重连、整文件夹批量重连、归集到 links/、自动/手动切换、单图锁定、一键回退、有效 PPI 计算
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { atomicJson, digest, safeChild, storeAsset } from './asset-store.mjs';
import { verifiedImageDimensions, getImageDimensions } from './library.mjs';

const execFileAsync = promisify(execFile);

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MAX_IMAGE_BYTES = 120 * 1024 * 1024;
const CANVAS_W_IN = 527.98 / 25.4; // 20.7866 in (16:9 A3-height)
const CANVAS_H_IN = 296.99 / 25.4; // 11.6925 in

const MIME_MAP = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function uid(prefix = 'lnk') {
  return `${prefix}_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
}

function linksDirOf(deckDir) {
  return path.join(path.resolve(deckDir), 'links');
}

function manifestPathOf(deckDir) {
  return path.join(linksDirOf(deckDir), 'manifest.json');
}

export function ensureLinksDir(deckDir) {
  const dir = linksDirOf(deckDir);
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) throw new Error('links 目录不能是符号链接');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function readLinksManifest(deckDir) {
  const fp = manifestPathOf(deckDir);
  if (!fs.existsSync(fp)) {
    return { schemaVersion: 1, autoUpdate: true, updatedAt: '', items: [] };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return {
      schemaVersion: 1,
      autoUpdate: raw?.autoUpdate !== false,
      updatedAt: String(raw?.updatedAt || ''),
      items: Array.isArray(raw?.items) ? raw.items : [],
    };
  } catch {
    return { schemaVersion: 1, autoUpdate: true, updatedAt: '', items: [] };
  }
}

export function writeLinksManifest(deckDir, manifest) {
  ensureLinksDir(deckDir);
  const next = {
    schemaVersion: 1,
    autoUpdate: manifest.autoUpdate !== false,
    updatedAt: new Date().toISOString(),
    items: Array.isArray(manifest.items) ? manifest.items : [],
  };
  atomicJson(manifestPathOf(deckDir), next);
  return next;
}

export function sanitizeLinkFilename(rawName, fallbackExt = '.jpg') {
  const base = path.basename(String(rawName || 'image'));
  let ext = path.extname(base).toLowerCase().replace(/^\.jpeg$/, '.jpg');
  if (!IMAGE_EXTS.has(ext)) ext = IMAGE_EXTS.has(fallbackExt) ? fallbackExt.replace(/^\.jpeg$/, '.jpg') : '.jpg';
  const rawStem = path.basename(base, path.extname(base));
  const stem = rawStem
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 72) || 'image';
  return `${stem}${ext}`;
}

function readAndVerifyImage(filePath) {
  const st = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (!st || !st.isFile()) throw new Error('图片文件不存在或不可读');
  if (st.size < 12 || st.size > MAX_IMAGE_BYTES) throw new Error('图片体积无效或超过 120MB');
  const bytes = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase().replace(/^\.jpeg$/, '.jpg');
  const dims = verifiedImageDimensions(bytes, ext) || getImageDimensions(bytes);
  if (!dims || !dims.w || !dims.h) throw new Error('无法解析有效图片头信息');
  return { bytes, ext: IMAGE_EXTS.has(ext) ? ext : '.png', width: dims.w, height: dims.h, sizeBytes: bytes.length, mtimeMs: st.mtimeMs, sha256: digest(bytes) };
}

function verifyBuffer(bytes, rawExt) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12 || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('图片数据无效或超过 120MB');
  }
  const ext = String(rawExt || '.jpg').toLowerCase().replace(/^\.jpeg$/, '.jpg');
  const safeExt = IMAGE_EXTS.has(ext) ? ext : '.jpg';
  const dims = verifiedImageDimensions(bytes, safeExt) || getImageDimensions(bytes);
  if (!dims || !dims.w || !dims.h) throw new Error('图片格式校验失败');
  return { ext: safeExt, width: dims.w, height: dims.h, sizeBytes: bytes.length, sha256: digest(bytes) };
}

function archiveImmutable(deckDir, bytes, ext) {
  const res = storeAsset(deckDir, bytes, `link_archive${ext}`, { preserveName: false, prefix: 'img' });
  return res.src;
}

function allocateProjectLinkSrc(deckDir, preferredFilename, targetSha) {
  const dir = ensureLinksDir(deckDir);
  const clean = sanitizeLinkFilename(preferredFilename);
  const ext = path.extname(clean);
  const stem = clean.slice(0, -ext.length);

  for (let i = 0; i < 500; i++) {
    const candidate = i === 0 ? clean : `${stem}_${i + 1}${ext}`;
    const rel = `links/${candidate}`;
    const abs = safeChild(deckDir, rel);
    if (!fs.existsSync(abs)) return { projectSrc: rel, absPath: abs, displayName: candidate, reused: false };
    try {
      const existing = fs.readFileSync(abs);
      if (digest(existing) === targetSha) {
        return { projectSrc: rel, absPath: abs, displayName: candidate, reused: true };
      }
    } catch {}
  }
  const fallback = `${stem}_${randomUUID().slice(0, 6)}${ext}`;
  const rel = `links/${fallback}`;
  return { projectSrc: rel, absPath: safeChild(deckDir, rel), displayName: fallback, reused: false };
}

function writeLinkFileAtomic(absPath, bytes) {
  const tmp = `${absPath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx' });
    fs.renameSync(tmp, absPath);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// ---------- 扫描 deck 中全部图片引用及画框物理尺寸（用于引用定位与 Effective PPI） ----------
function estimateSlotFraction(slide, field) {
  const t = slide?.type || '';
  if (field === 'bg' || field === 'heroImg') return [1.0, 1.0];
  if (field === 'planImg') return t === 'T16' ? [0.56, 0.72] : [0.71, 1.0];
  if (field === 'minimapImg') return [0.22, 0.24];
  if (field === 'mapImg') return [0.54, 0.74];
  if (field === 'tableImg') return [0.40, 0.50];
  if (t === 'T11A') {
    const c = Math.max(1, Math.min(8, slide.data?.count || slide.data?.items?.length || 4));
    return c <= 2 ? [0.48, 0.78] : c <= 4 ? [0.46, 0.39] : [0.31, 0.38];
  }
  if (t === 'T11B') return [0.18, 0.24];
  if (t === 'T08') return [0.22, 0.38];
  if (t === 'T06') return [0.45, 0.56];
  if (t === 'T05B') return [0.14, 0.20];
  if (t === 'T15') return [0.22, 0.36];
  if (t === 'T16') return [0.36, 0.32];
  return [0.45, 0.45];
}

function computeEffectivePpi(imgW, imgH, fracW, fracH, zoom = 1) {
  if (!imgW || !imgH || !fracW || !fracH) return 0;
  const z = Math.max(0.5, Number(zoom) || 1);
  const frameWIn = CANVAS_W_IN * fracW;
  const frameHIn = CANVAS_H_IN * fracH;
  // object-fit: cover scales image to fill max(frameW/imgW, frameH/imgH) * zoom
  const coverScale = Math.max(frameWIn / imgW, frameHIn / imgH) * z;
  if (!coverScale || !Number.isFinite(coverScale)) return 0;
  return Math.round(1 / coverScale);
}

export function collectDeckImageUsages(deck) {
  const bySrc = new Map();
  const add = (rawSrc, info) => {
    if (typeof rawSrc !== 'string') return;
    const src = rawSrc.split('?')[0].split('#')[0].replace(/\\/g, '/').replace(/^\/+/, '');
    if (!src.startsWith('links/') && !src.startsWith('assets/')) return;
    if (!bySrc.has(src)) bySrc.set(src, []);
    bySrc.get(src).push(info);
  };

  const g = deck?.global || {};
  const globalSlots = [
    ['masterplanImg', '全局总平面底图', 0.71, 1.0],
    ['backdropCover', '全局封面底图', 1.0, 1.0],
    ['backdropDivider', '全局章节/目录底图', 1.0, 1.0],
    ['backdropEnding', '全局封底底图', 1.0, 1.0],
    ['customLogo', '自定义品牌 Logo', 0.16, 0.05],
  ];
  for (const [k, label, fw, fh] of globalSlots) {
    if (g[k]) add(g[k], { slideIndex: -1, slideId: 'global', slideType: 'GLOBAL', slideTitle: '全局设置', field: k, label, zoom: g.backdropFocal?.zoom || 1, fracW: fw, fracH: fh });
  }

  (deck?.slides || []).forEach((s, slideIndex) => {
    const d = s.data || {};
    const slideTitle = d.titleZh || d.titleLine1 || d.heroTitle || s.type || `第${slideIndex + 1}页`;
    const push = (src, field, label, focal = null, customFrac = null) => {
      if (!src) return;
      const [fw, fh] = customFrac || estimateSlotFraction(s, field);
      add(src, {
        slideIndex, slideId: s.id || `s_${slideIndex}`, slideType: s.type, slideTitle,
        field, label, zoom: Number(focal?.zoom ?? 1), fracW: fw, fracH: fh, hidden: !!s.hidden,
      });
    };

    switch (s.type) {
      case 'T01': case 'T02': case 'T03': case 'T04': case 'T13':
        if (d.bg) push(d.bg, 'bg', '页面背景底图', d.useGlobalBgAdjust === false ? d.bgFocal : g.backdropFocal);
        break;
      case 'T05B':
        (d.cards || []).forEach((c, i) => {
          push(c.before, `cards.${i}.before`, `意见${i + 1}修改前`, c.beforeFocal);
          push(c.after, `cards.${i}.after`, `意见${i + 1}调整后`, c.afterFocal);
        });
        break;
      case 'T06':
        push(d.left?.img, 'left.img', '原方案图', d.left?.focal);
        push(d.right?.img, 'right.img', '调整后方案图', d.right?.focal);
        break;
      case 'T07A': push(d.bg, 'bg', '意境海报底图', d.bgFocal); break;
      case 'T07B': (d.cards || []).forEach((c, i) => push(c.img, `cards.${i}.img`, `文化基因${i + 1}`, c.focal)); break;
      case 'T08': (d.gallery || []).forEach((gi, i) => push(gi.img, `gallery.${i}.img`, `客群意向${i + 1}`, gi.focal)); break;
      case 'T09': {
        const eff = (d.useGlobalPlan !== false && g.masterplanImg) ? g.masterplanImg : d.planImg;
        push(eff, 'planImg', d.mode === 'plan' ? '总平面彩平图' : '分析底图', d.planFocal);
        break;
      }
      case 'T10': {
        push(d.heroImg, 'heroImg', '全屏主效果图', d.heroFocal);
        const mm = (d.useGlobalMinimap !== false && g.masterplanImg) ? g.masterplanImg : d.minimapImg;
        push(mm, 'minimapImg', '右下角小地图', { zoom: d.zoom ?? 1 });
        break;
      }
      case 'T11A': (d.items || []).slice(0, d.count || 8).forEach((it, i) => push(it.img, `items.${i}.img`, `拼板图${i + 1}`, it.focal)); break;
      case 'T11B': (d.rows || []).forEach((r, ri) => (r.items || []).forEach((p, pi) => push(p.img, `rows.${ri}.items.${pi}.img`, `${r.cat || '苗木'}·${p.name || pi + 1}`, p.focal))); break;
      case 'T14':
        push(d.mapImg || g.masterplanImg, 'mapImg', '区位/基地大图', d.mapFocal);
        if (d.tableImg) push(d.tableImg, 'tableImg', '规划表格/图纸', d.tableFocal);
        break;
      case 'T15': (d.pillars || []).slice(0, d.count || 5).forEach((p, i) => push(p.img, `pillars.${i}.img`, `策略柱${i + 1}配图`, p.focal)); break;
      case 'T16':
        push(d.planImg || g.masterplanImg, 'planImg', '节点放大平面', d.planFocal);
        (d.details || []).slice(0, 2).forEach((dt, i) => push(dt.img, `details.${i}.img`, `节点意向图${i + 1}`, dt.focal));
        break;
      case 'T_IMPORT':
        (d.pics || []).forEach((p, i) => push(p.src, `pics.${i}.src`, `导入图${i + 1}`, p.focal, [(p.w || 30) / 100, (p.h || 30) / 100]));
        break;
    }

    (d.freeItems || []).forEach((fi) => {
      if (fi?.kind === 'image' && fi.src) {
        push(fi.src, `free:${fi.id}`, '自由图片图层', fi.focal, [(fi.w || 26) / 100, (fi.h || 34) / 100]);
      }
    });
  });

  return bySrc;
}

// ---------- 核心操作函数 ----------

export function importUploadedLink(deckDir, { filename = 'image.jpg', bytes, suppressFn = null }) {
  const rawExt = path.extname(filename) || '.jpg';
  const info = verifyBuffer(bytes, rawExt);
  const alloc = allocateProjectLinkSrc(deckDir, filename, info.sha256);

  // Write live working link in links/ AND keep immutable archive copy in assets/
  if (!alloc.reused) {
    suppressFn?.(alloc.absPath);
    writeLinkFileAtomic(alloc.absPath, bytes);
  }
  const archiveSrc = archiveImmutable(deckDir, bytes, info.ext);

  const st = fs.statSync(alloc.absPath);
  const manifest = readLinksManifest(deckDir);
  let rec = manifest.items.find((it) => it.projectSrc === alloc.projectSrc);
  const now = new Date().toISOString();
  if (!rec) {
    rec = {
      id: uid('lnk'),
      projectSrc: alloc.projectSrc,
      displayName: alloc.displayName,
      sourceKind: 'project-links',
      externalPath: '',
      sha256: info.sha256,
      sizeBytes: info.sizeBytes,
      mtimeMs: st.mtimeMs,
      width: info.width,
      height: info.height,
      ext: info.ext,
      status: 'ok',
      locked: false,
      pendingInfo: null,
      previousArchiveSrc: '',
      aspectChanged: false,
      createdAt: now,
      updatedAt: now,
    };
    manifest.items.push(rec);
  } else {
    rec.sha256 = info.sha256;
    rec.sizeBytes = info.sizeBytes;
    rec.mtimeMs = st.mtimeMs;
    rec.width = info.width;
    rec.height = info.height;
    rec.status = 'ok';
    rec.updatedAt = now;
  }
  writeLinksManifest(deckDir, manifest);
  return { src: alloc.projectSrc, archiveSrc, name: path.basename(alloc.displayName, info.ext), width: info.width, height: info.height, link: rec };
}

export function importExternalLink(deckDir, { sourcePath, suppressFn = null }) {
  if (typeof sourcePath !== 'string' || !sourcePath.trim()) throw new Error('请提供有效的本地图片路径');
  const absExternal = fs.realpathSync(path.resolve(sourcePath.trim()));
  const info = readAndVerifyImage(absExternal);

  // Check if this exact external path is already linked
  const manifest = readLinksManifest(deckDir);
  const existing = manifest.items.find((it) => it.sourceKind === 'external' && it.externalPath === absExternal);
  const now = new Date().toISOString();

  if (existing) {
    const absLocal = safeChild(deckDir, existing.projectSrc);
    if (existing.sha256 !== info.sha256 || !fs.existsSync(absLocal)) {
      if (existing.sha256 && existing.sha256 !== info.sha256) {
        existing.previousArchiveSrc = `assets/img_${existing.sha256}${existing.ext}`;
      }
      suppressFn?.(absLocal);
      writeLinkFileAtomic(absLocal, info.bytes);
      archiveImmutable(deckDir, info.bytes, info.ext);
    }
    Object.assign(existing, {
      sha256: info.sha256,
      sizeBytes: info.sizeBytes,
      mtimeMs: info.mtimeMs,
      width: info.width,
      height: info.height,
      ext: info.ext,
      status: 'ok',
      pendingInfo: null,
      aspectChanged: false,
      updatedAt: now,
    });
    writeLinksManifest(deckDir, manifest);
    return { src: existing.projectSrc, name: path.basename(existing.displayName, existing.ext), width: info.width, height: info.height, link: existing };
  }

  const baseName = path.basename(absExternal);
  const alloc = allocateProjectLinkSrc(deckDir, baseName, info.sha256);
  if (!alloc.reused) {
    suppressFn?.(alloc.absPath);
    writeLinkFileAtomic(alloc.absPath, info.bytes);
  }
  archiveImmutable(deckDir, info.bytes, info.ext);

  const rec = {
    id: uid('lnk'),
    projectSrc: alloc.projectSrc,
    displayName: alloc.displayName,
    sourceKind: 'external',
    externalPath: absExternal,
    sha256: info.sha256,
    sizeBytes: info.sizeBytes,
    mtimeMs: info.mtimeMs,
    width: info.width,
    height: info.height,
    ext: info.ext,
    status: 'ok',
    locked: false,
    pendingInfo: null,
    previousArchiveSrc: '',
    aspectChanged: false,
    createdAt: now,
    updatedAt: now,
  };
  manifest.items.push(rec);
  writeLinksManifest(deckDir, manifest);
  return { src: rec.projectSrc, name: path.basename(rec.displayName, rec.ext), width: info.width, height: info.height, link: rec };
}

export function registerExternalMirror(deckDir, { projectSrc, externalPath = '', bytes = null, suppressFn = null }) {
  const localAbs = safeChild(deckDir, projectSrc);
  const absExternal = externalPath ? fs.realpathSync(path.resolve(externalPath)) : '';
  const data = bytes || fs.readFileSync(localAbs);
  const rawExt = path.extname(projectSrc) || (absExternal ? path.extname(absExternal) : '') || '.jpg';
  const info = verifyBuffer(data, rawExt);
  const st = fs.statSync(absExternal || localAbs);
  archiveImmutable(deckDir, data, info.ext);
  const sourceKind = absExternal ? 'external' : 'project-links';

  const manifest = readLinksManifest(deckDir);
  const now = new Date().toISOString();
  let rec = manifest.items.find((it) => it.projectSrc === projectSrc);
  if (!rec) {
    rec = {
      id: uid('lnk'),
      projectSrc,
      displayName: path.basename(projectSrc),
      sourceKind,
      externalPath: absExternal,
      sha256: info.sha256,
      sizeBytes: info.sizeBytes,
      mtimeMs: st.mtimeMs,
      width: info.width,
      height: info.height,
      ext: info.ext,
      status: 'ok',
      locked: false,
      pendingInfo: null,
      previousArchiveSrc: '',
      aspectChanged: false,
      createdAt: now,
      updatedAt: now,
    };
    manifest.items.push(rec);
  } else {
    rec.sourceKind = sourceKind;
    rec.externalPath = absExternal;
    rec.sha256 = info.sha256;
    rec.sizeBytes = info.sizeBytes;
    rec.mtimeMs = st.mtimeMs;
    rec.width = info.width;
    rec.height = info.height;
    rec.status = 'ok';
    rec.pendingInfo = null;
    rec.updatedAt = now;
  }
  writeLinksManifest(deckDir, manifest);
  return rec;
}

function getWatchedSourcePath(deckDir, rec) {
  if (rec.sourceKind === 'external' && rec.externalPath) return rec.externalPath;
  return safeChild(deckDir, rec.projectSrc);
}

export function checkAndApplySingleLink(deckDir, rec, manifest, { forceApply = false, suppressFn = null } = {}) {
  const watchedPath = getWatchedSourcePath(deckDir, rec);
  if (!fs.existsSync(watchedPath)) {
    const changed = rec.status !== 'missing';
    rec.status = 'missing';
    rec.pendingInfo = null;
    return { event: changed ? 'link-missing' : null, link: rec };
  }

  let info;
  try {
    info = readAndVerifyImage(watchedPath);
  } catch {
    // Half-written or temporarily unreadable file: skip without breaking state
    return { event: null, link: rec };
  }

  if (info.sha256 === rec.sha256) {
    const recovered = rec.status !== 'ok';
    rec.status = 'ok';
    rec.mtimeMs = info.mtimeMs;
    rec.pendingInfo = null;
    return { event: recovered ? 'link-ok' : null, link: rec };
  }

  // Content changed on disk!
  const shouldApply = forceApply || (manifest.autoUpdate && !rec.locked);
  if (!shouldApply) {
    const prevPending = rec.pendingInfo?.sha256;
    rec.status = 'modified';
    rec.pendingInfo = {
      sha256: info.sha256,
      sizeBytes: info.sizeBytes,
      width: info.width,
      height: info.height,
      mtimeMs: info.mtimeMs,
    };
    return { event: prevPending !== info.sha256 ? 'link-modified' : null, link: rec };
  }

  // Apply update in-place!
  const oldSha = rec.sha256;
  const oldExt = rec.ext || path.extname(rec.projectSrc).toLowerCase() || '.jpg';
  const oldW = rec.width || 0;
  const oldH = rec.height || 0;
  let archivedOldSrc = '';

  // Ensure old version exists in immutable assets/ archive
  const expectedArchiveRel = oldSha ? `assets/img_${oldSha}${oldExt}` : '';
  const localAbs = safeChild(deckDir, rec.projectSrc);
  if (expectedArchiveRel && fs.existsSync(path.join(deckDir, expectedArchiveRel))) {
    archivedOldSrc = expectedArchiveRel;
  } else if (rec.sourceKind === 'external' && fs.existsSync(localAbs)) {
    try {
      const oldBytes = fs.readFileSync(localAbs);
      archivedOldSrc = archiveImmutable(deckDir, oldBytes, oldExt);
    } catch {}
  }

  // Archive new bytes immutably too so future overwrites always have a safe backup
  archiveImmutable(deckDir, info.bytes, info.ext);

  // Sync working mirror in links/ if external
  if (rec.sourceKind === 'external') {
    suppressFn?.(localAbs);
    writeLinkFileAtomic(localAbs, info.bytes);
  }

  const oldAspect = oldW && oldH ? oldW / oldH : 0;
  const newAspect = info.width && info.height ? info.width / info.height : 0;
  const aspectChanged = !!(oldAspect && newAspect && Math.abs(Math.log(newAspect / oldAspect)) > 0.15);

  rec.sha256 = info.sha256;
  rec.sizeBytes = info.sizeBytes;
  rec.mtimeMs = info.mtimeMs;
  rec.width = info.width;
  rec.height = info.height;
  rec.ext = info.ext;
  rec.status = 'ok';
  rec.pendingInfo = null;
  rec.previousArchiveSrc = archivedOldSrc || rec.previousArchiveSrc || '';
  rec.aspectChanged = aspectChanged;
  rec.updatedAt = new Date().toISOString();

  return { event: 'link-updated', link: rec, archivedOldSrc, aspectChanged };
}

export function scanAllLinksStatus(deckDir, { suppressFn = null } = {}) {
  const manifest = readLinksManifest(deckDir);
  let dirty = false;
  const events = [];

  for (const rec of manifest.items) {
    const res = checkAndApplySingleLink(deckDir, rec, manifest, { forceApply: false, suppressFn });
    if (res.event) {
      dirty = true;
      events.push(res);
    }
  }
  if (dirty) writeLinksManifest(deckDir, manifest);
  return { manifest, events };
}

export function listLinksWithUsages(deckDir, deck) {
  const { manifest } = scanAllLinksStatus(deckDir);
  const usagesBySrc = collectDeckImageUsages(deck);
  const byProjectSrc = new Map(manifest.items.map((it) => [it.projectSrc, it]));
  const result = [];

  const enrich = (rec, usages = []) => {
    let minEffPpi = 0;
    const enrichedUsages = usages.map((u) => {
      const ppi = computeEffectivePpi(rec.width, rec.height, u.fracW, u.fracH, u.zoom);
      if (ppi > 0 && (!minEffPpi || ppi < minEffPpi)) minEffPpi = ppi;
      return {
        slideIndex: u.slideIndex,
        slideId: u.slideId,
        slideType: u.slideType,
        slideTitle: u.slideTitle,
        field: u.field,
        label: u.label,
        zoom: u.zoom,
        effectivePpi: ppi,
        hidden: !!u.hidden,
      };
    });
    const absLocal = safeChild(deckDir, rec.projectSrc);
    const localExists = fs.existsSync(absLocal);
    return {
      ...rec,
      version: (rec.sha256 || '').slice(0, 10),
      sourcePathDisplay: rec.sourceKind === 'external' ? rec.externalPath : absLocal,
      localPath: absLocal,
      localExists,
      usageCount: enrichedUsages.length,
      usages: enrichedUsages,
      effectivePpi: minEffPpi,
      lowPpi: minEffPpi > 0 && minEffPpi < 150,
    };
  };

  for (const rec of manifest.items) {
    result.push(enrich(rec, usagesBySrc.get(rec.projectSrc) || []));
  }

  // Also discover legacy embedded assets/ referenced in deck.json so user can inspect or relink them!
  for (const [src, usages] of usagesBySrc.entries()) {
    if (byProjectSrc.has(src)) continue;
    let width = 0, height = 0, sizeBytes = 0, mtimeMs = 0, sha = '', status = 'ok';
    const ext = path.extname(src).toLowerCase() || '.jpg';
    try {
      const abs = safeChild(deckDir, src);
      if (!fs.existsSync(abs)) {
        status = 'missing';
      } else {
        const info = readAndVerifyImage(abs);
        ({ width, height, sizeBytes, mtimeMs, sha256: sha } = info);
      }
    } catch {
      status = 'missing';
    }
    result.push(enrich({
      id: `emb_${digest(Buffer.from(src)).slice(0, 12)}`,
      projectSrc: src,
      displayName: path.basename(src),
      sourceKind: src.startsWith('links/') ? 'project-links' : 'embedded',
      externalPath: '',
      sha256: sha,
      sizeBytes,
      mtimeMs,
      width,
      height,
      ext,
      status,
      locked: false,
      pendingInfo: null,
      previousArchiveSrc: '',
      aspectChanged: false,
      createdAt: mtimeMs ? new Date(mtimeMs).toISOString() : '',
      updatedAt: mtimeMs ? new Date(mtimeMs).toISOString() : '',
    }, usages));
  }

  // Sort: missing first, then modified, then active links by usage count
  const rank = { missing: 0, modified: 1, ok: 2 };
  result.sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || b.usageCount - a.usageCount || a.displayName.localeCompare(b.displayName, 'zh-CN'));

  const counts = {
    total: result.length,
    ok: result.filter((r) => r.status === 'ok').length,
    modified: result.filter((r) => r.status === 'modified').length,
    missing: result.filter((r) => r.status === 'missing').length,
    external: result.filter((r) => r.sourceKind === 'external').length,
    projectLinks: result.filter((r) => r.sourceKind === 'project-links').length,
    embedded: result.filter((r) => r.sourceKind === 'embedded').length,
    locked: result.filter((r) => r.locked).length,
  };

  return {
    ok: true,
    autoUpdate: manifest.autoUpdate,
    linksDir: linksDirOf(deckDir),
    counts,
    items: result,
  };
}

export function relinkSingle(deckDir, { linkId = '', projectSrc = '', newPath, suppressFn = null }) {
  if (typeof newPath !== 'string' || !newPath.trim()) throw new Error('请提供要重新链接的本地文件路径');
  const absNew = fs.realpathSync(path.resolve(newPath.trim()));
  const info = readAndVerifyImage(absNew);
  const manifest = readLinksManifest(deckDir);
  const now = new Date().toISOString();

  // Check whether newPath is inside <deck>/links/ or external
  const realLinksDir = fs.realpathSync(ensureLinksDir(deckDir));
  const isInsideLinks = absNew.startsWith(realLinksDir + path.sep);

  let rec = manifest.items.find((it) => (linkId && it.id === linkId) || (projectSrc && it.projectSrc === projectSrc));
  let rewriteSrc = null;

  if (!rec) {
    // Relinking a legacy embedded assets/... image -> create a links/ entry and tell caller to rewrite src!
    if (!projectSrc) throw new Error('未找到对应的链接记录');
    const oldAbs = safeChild(deckDir, projectSrc);
    let archivedOldSrc = projectSrc;
    if (fs.existsSync(oldAbs)) {
      try {
        archivedOldSrc = archiveImmutable(deckDir, fs.readFileSync(oldAbs), path.extname(projectSrc).toLowerCase() || '.jpg');
      } catch {}
    }
    const alloc = isInsideLinks
      ? { projectSrc: `links/${path.relative(realLinksDir, absNew).split(path.sep).join('/')}`, absPath: absNew, displayName: path.basename(absNew), reused: true }
      : allocateProjectLinkSrc(deckDir, path.basename(absNew), info.sha256);

    if (!alloc.reused) {
      suppressFn?.(alloc.absPath);
      writeLinkFileAtomic(alloc.absPath, info.bytes);
    }
    archiveImmutable(deckDir, info.bytes, info.ext);
    rec = {
      id: uid('lnk'),
      projectSrc: alloc.projectSrc,
      displayName: alloc.displayName,
      sourceKind: isInsideLinks ? 'project-links' : 'external',
      externalPath: isInsideLinks ? '' : absNew,
      sha256: info.sha256,
      sizeBytes: info.sizeBytes,
      mtimeMs: info.mtimeMs,
      width: info.width,
      height: info.height,
      ext: info.ext,
      status: 'ok',
      locked: false,
      pendingInfo: null,
      previousArchiveSrc: archivedOldSrc,
      aspectChanged: false,
      createdAt: now,
      updatedAt: now,
    };
    manifest.items.push(rec);
    rewriteSrc = { from: projectSrc, to: rec.projectSrc };
    writeLinksManifest(deckDir, manifest);
    return { ok: true, link: rec, archivedOldSrc, rewriteSrc, aspectChanged: false };
  }

  // Existing link record: update in-place (preserving projectSrc so all crops/effects/overlays stay 100% untouched!)
  const oldSha = rec.sha256;
  const oldExt = rec.ext || path.extname(rec.projectSrc).toLowerCase() || '.jpg';
  const oldW = rec.width || 0;
  const oldH = rec.height || 0;
  let archivedOldSrc = oldSha ? `assets/img_${oldSha}${oldExt}` : '';
  const localAbs = safeChild(deckDir, rec.projectSrc);
  if ((!archivedOldSrc || !fs.existsSync(path.join(deckDir, archivedOldSrc))) && fs.existsSync(localAbs)) {
    try { archivedOldSrc = archiveImmutable(deckDir, fs.readFileSync(localAbs), oldExt); } catch {}
  }

  archiveImmutable(deckDir, info.bytes, info.ext);

  if (isInsideLinks && absNew !== localAbs) {
    // Switched to another file already inside links/
    const newRel = `links/${path.relative(realLinksDir, absNew).split(path.sep).join('/')}`;
    rewriteSrc = { from: rec.projectSrc, to: newRel };
    rec.projectSrc = newRel;
    rec.displayName = path.basename(absNew);
    rec.sourceKind = 'project-links';
    rec.externalPath = '';
  } else if (isInsideLinks) {
    rec.sourceKind = 'project-links';
    rec.externalPath = '';
  } else {
    // External file: overwrite local working mirror in-place so deck.json path stays identical!
    suppressFn?.(localAbs);
    writeLinkFileAtomic(localAbs, info.bytes);
    rec.sourceKind = 'external';
    rec.externalPath = absNew;
  }

  const oldAspect = oldW && oldH ? oldW / oldH : 0;
  const newAspect = info.width && info.height ? info.width / info.height : 0;
  const aspectChanged = !!(oldAspect && newAspect && Math.abs(Math.log(newAspect / oldAspect)) > 0.15);

  Object.assign(rec, {
    sha256: info.sha256,
    sizeBytes: info.sizeBytes,
    mtimeMs: info.mtimeMs,
    width: info.width,
    height: info.height,
    ext: info.ext,
    status: 'ok',
    pendingInfo: null,
    previousArchiveSrc: archivedOldSrc || rec.previousArchiveSrc || '',
    aspectChanged,
    updatedAt: now,
  });
  writeLinksManifest(deckDir, manifest);
  return { ok: true, link: rec, archivedOldSrc, rewriteSrc, aspectChanged };
}

export function relinkToFolder(deckDir, { folderPath, linkIds = [], ignoreExtension = true, previewOnly = false, deck = null, suppressFn = null }) {
  if (typeof folderPath !== 'string' || !folderPath.trim()) throw new Error('请提供目标文件夹路径');
  const absFolder = fs.realpathSync(path.resolve(folderPath.trim()));
  if (!fs.statSync(absFolder).isDirectory()) throw new Error('目标路径不是目录');

  // Index image files in folder (up to depth 4, max 5000 entries)
  const byExact = new Map();
  const byStem = new Map();
  let scanned = 0;
  const walk = (dir, depth = 0) => {
    if (depth > 4 || scanned > 5000) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
      scanned++;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!IMAGE_EXTS.has(ext)) continue;
        const lower = ent.name.toLowerCase();
        if (!byExact.has(lower)) byExact.set(lower, full);
        const stem = path.basename(ent.name, ext).toLowerCase();
        if (!byStem.has(stem)) byStem.set(stem, full);
      }
    }
  };
  walk(absFolder);

  const list = listLinksWithUsages(deckDir, deck || { slides: [] }).items;
  const targets = linkIds.length
    ? list.filter((it) => linkIds.includes(it.id) || linkIds.includes(it.projectSrc))
    : list.filter((it) => it.status === 'missing' || it.sourceKind === 'external' || it.sourceKind === 'project-links');

  const matches = [];
  for (const it of targets) {
    const origName = it.externalPath ? path.basename(it.externalPath) : it.displayName;
    const lower = origName.toLowerCase();
    const stem = path.basename(origName, path.extname(origName)).toLowerCase();
    const hit = byExact.get(lower) || (ignoreExtension ? byStem.get(stem) : null);
    if (hit) {
      matches.push({ linkId: it.id, projectSrc: it.projectSrc, displayName: it.displayName, matchedPath: hit, matchedName: path.basename(hit) });
    }
  }

  if (previewOnly) {
    return { ok: true, folderPath: absFolder, candidateCount: targets.length, matchCount: matches.length, matches };
  }

  const applied = [];
  const rewrites = [];
  for (const m of matches) {
    const r = relinkSingle(deckDir, { linkId: m.linkId, projectSrc: m.projectSrc, newPath: m.matchedPath, suppressFn });
    applied.push(r.link);
    if (r.rewriteSrc) rewrites.push(r.rewriteSrc);
  }
  return { ok: true, folderPath: absFolder, relinkedCount: applied.length, links: applied, rewrites };
}

export function revertLinkVersion(deckDir, { linkId, suppressFn = null }) {
  const manifest = readLinksManifest(deckDir);
  const rec = manifest.items.find((it) => it.id === linkId);
  if (!rec) throw new Error('未找到指定链接');
  if (!rec.previousArchiveSrc) throw new Error('该链接暂无可还原的上一版本');
  const prevAbs = safeChild(deckDir, rec.previousArchiveSrc);
  if (!fs.existsSync(prevAbs)) throw new Error('历史归档图片已不存在');

  const prevInfo = readAndVerifyImage(prevAbs);
  const currentArchive = rec.sha256 ? `assets/img_${rec.sha256}${rec.ext || '.jpg'}` : '';
  const localAbs = safeChild(deckDir, rec.projectSrc);
  suppressFn?.(localAbs);
  writeLinkFileAtomic(localAbs, prevInfo.bytes);

  // If this is a project-links file, disk IS already updated. If external, lock it so watcher doesn't immediately re-overwrite with newer external file!
  if (rec.sourceKind === 'external') {
    rec.locked = true;
    rec.status = 'modified';
  } else {
    rec.status = 'ok';
  }

  rec.sha256 = prevInfo.sha256;
  rec.sizeBytes = prevInfo.sizeBytes;
  rec.mtimeMs = fs.statSync(localAbs).mtimeMs;
  rec.width = prevInfo.width;
  rec.height = prevInfo.height;
  rec.ext = prevInfo.ext;
  rec.previousArchiveSrc = currentArchive;
  rec.aspectChanged = false;
  rec.updatedAt = new Date().toISOString();

  writeLinksManifest(deckDir, manifest);
  return { ok: true, link: rec };
}

export function collectLinksToProject(deckDir, { linkIds = [], deck = null, suppressFn = null }) {
  const manifest = readLinksManifest(deckDir);
  const now = new Date().toISOString();
  const collected = [];
  const rewrites = [];

  const targetIds = new Set(linkIds);
  for (const rec of manifest.items) {
    if (targetIds.size && !targetIds.has(rec.id)) continue;
    if (rec.sourceKind !== 'external') continue;
    const localAbs = safeChild(deckDir, rec.projectSrc);
    if (!fs.existsSync(localAbs) && rec.externalPath && fs.existsSync(rec.externalPath)) {
      const info = readAndVerifyImage(rec.externalPath);
      suppressFn?.(localAbs);
      writeLinkFileAtomic(localAbs, info.bytes);
      rec.sha256 = info.sha256;
      rec.width = info.width;
      rec.height = info.height;
      rec.sizeBytes = info.sizeBytes;
    }
    rec.sourceKind = 'project-links';
    rec.externalPath = '';
    rec.status = fs.existsSync(localAbs) ? 'ok' : 'missing';
    rec.pendingInfo = null;
    rec.updatedAt = now;
    collected.push(rec);
  }

  // Also convert legacy embedded assets/ into links/ if explicitly requested or collecting all
  if (deck) {
    const usages = collectDeckImageUsages(deck);
    const knownSrcs = new Set(manifest.items.map((it) => it.projectSrc));
    for (const [src] of usages.entries()) {
      if (knownSrcs.has(src) || !src.startsWith('assets/')) continue;
      const embId = `emb_${digest(Buffer.from(src)).slice(0, 12)}`;
      if (targetIds.size && !targetIds.has(embId) && !targetIds.has(src)) continue;
      const abs = safeChild(deckDir, src);
      if (!fs.existsSync(abs)) continue;
      const info = readAndVerifyImage(abs);
      const alloc = allocateProjectLinkSrc(deckDir, path.basename(src), info.sha256);
      if (!alloc.reused) {
        suppressFn?.(alloc.absPath);
        writeLinkFileAtomic(alloc.absPath, info.bytes);
      }
      const rec = {
        id: uid('lnk'),
        projectSrc: alloc.projectSrc,
        displayName: alloc.displayName,
        sourceKind: 'project-links',
        externalPath: '',
        sha256: info.sha256,
        sizeBytes: info.sizeBytes,
        mtimeMs: fs.statSync(alloc.absPath).mtimeMs,
        width: info.width,
        height: info.height,
        ext: info.ext,
        status: 'ok',
        locked: false,
        pendingInfo: null,
        previousArchiveSrc: src,
        aspectChanged: false,
        createdAt: now,
        updatedAt: now,
      };
      manifest.items.push(rec);
      collected.push(rec);
      rewrites.push({ from: src, to: rec.projectSrc });
    }
  }

  writeLinksManifest(deckDir, manifest);
  return { ok: true, collectedCount: collected.length, links: collected, rewrites };
}

// ---------- macOS 原生 Finder 选择器 / 访达定位 / 默认应用打开 ----------
export async function pickNativePath({ folder = false, multiple = false } = {}) {
  if (process.platform !== 'darwin') {
    throw Object.assign(new Error('当前系统不支持原生态选择器，请直接粘贴本地绝对路径'), { status: 501 });
  }
  const script = folder
    ? 'POSIX path of (choose folder with prompt "选择要批量重新链接的本地图片文件夹")'
    : multiple
      ? 'set fList to (choose file with prompt "选择要链接的本地图片（可多选）" of type {"public.jpeg", "public.png", "org.webmproject.webp"} with multiple selections allowed)\nset out to ""\nrepeat with f in fList\nset out to out & (POSIX path of f) & linefeed\nend repeat\nreturn out'
      : 'POSIX path of (choose file with prompt "选择要链接的本地图片" of type {"public.jpeg", "public.png", "org.webmproject.webp"})';
  try {
    const { stdout } = await execFileAsync('/usr/bin/osascript', ['-e', script], { timeout: 120000 });
    const paths = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    return { ok: true, paths, path: paths[0] || '' };
  } catch (err) {
    if (String(err?.stderr || err?.message || '').includes('-128')) {
      return { ok: true, cancelled: true, paths: [], path: '' };
    }
    throw new Error('未能打开系统文件选择器，请手动粘贴本地路径');
  }
}

async function openInOs(absPath, reveal = false) {
  if (!fs.existsSync(absPath)) throw new Error('目标本地文件不存在');
  if (process.platform === 'darwin') {
    await execFileAsync('/usr/bin/open', reveal ? ['-R', absPath] : [absPath], { timeout: 10000 });
    return { ok: true };
  }
  throw Object.assign(new Error('当前平台暂不支持一键唤起文件管理器'), { status: 501 });
}

// ---------- Workspace HTTP + Watcher + SSE Handler ----------
export function createLinksHandler({ deckDir, readBody, sendJson }) {
  const sseClients = new Set();
  const watchers = new Map(); // dirPath -> FSWatcher
  const debounceTimers = new Map(); // linkId -> Timeout
  const suppressUntil = new Map(); // absPath -> expiryMs
  let pollTimer = null;

  const readDeckSafe = () => {
    try { return JSON.parse(fs.readFileSync(path.join(deckDir, 'deck.json'), 'utf8')); }
    catch { return { slides: [] }; }
  };

  function suppress(absPath) {
    try { suppressUntil.set(path.resolve(absPath), Date.now() + 1800); } catch {}
  }

  function isSuppressed(absPath) {
    const exp = suppressUntil.get(path.resolve(absPath));
    if (!exp) return false;
    if (Date.now() > exp) { suppressUntil.delete(path.resolve(absPath)); return false; }
    return true;
  }

  function broadcast(eventName, payload) {
    if (!sseClients.size) return;
    const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of [...sseClients]) {
      try { res.write(msg); } catch { sseClients.delete(res); }
    }
  }

  function handleDebouncedCheck(linkId) {
    const prevTimer = debounceTimers.get(linkId);
    if (prevTimer) clearTimeout(prevTimer);
    debounceTimers.set(linkId, setTimeout(async () => {
      debounceTimers.delete(linkId);
      const manifest = readLinksManifest(deckDir);
      const rec = manifest.items.find((it) => it.id === linkId);
      if (!rec) return;
      const watchedPath = getWatchedSourcePath(deckDir, rec);
      if (isSuppressed(watchedPath)) return;

      // Double-stat write stability check (prevents reading half-saved PS/Lumion exports)
      if (fs.existsSync(watchedPath)) {
        try {
          const s1 = fs.statSync(watchedPath);
          await new Promise((r) => setTimeout(r, 120));
          const s2 = fs.statSync(watchedPath);
          if (s1.size !== s2.size || s1.mtimeMs !== s2.mtimeMs) {
            handleDebouncedCheck(linkId);
            return;
          }
        } catch {
          return;
        }
      }

      const freshManifest = readLinksManifest(deckDir);
      const freshRec = freshManifest.items.find((it) => it.id === linkId);
      if (!freshRec) return;
      const res = checkAndApplySingleLink(deckDir, freshRec, freshManifest, { forceApply: false, suppressFn: suppress });
      if (res.event) {
        writeLinksManifest(deckDir, freshManifest);
        const enriched = listLinksWithUsages(deckDir, readDeckSafe());
        const latestItem = enriched.items.find((it) => it.id === freshRec.id) || freshRec;
        broadcast(res.event, {
          link: latestItem,
          archivedOldSrc: res.archivedOldSrc || '',
          aspectChanged: !!res.aspectChanged,
          counts: enriched.counts,
        });
      }
    }, 320));
  }

  function syncWatchers() {
    const manifest = readLinksManifest(deckDir);
    const wantedDirs = new Set();
    const linksFolder = ensureLinksDir(deckDir);
    wantedDirs.add(linksFolder);
    for (const rec of manifest.items) {
      if (rec.sourceKind === 'external' && rec.externalPath) {
        const parent = path.dirname(rec.externalPath);
        if (fs.existsSync(parent)) wantedDirs.add(parent);
      }
    }

    // Close unneeded watchers
    for (const [dir, w] of watchers.entries()) {
      if (!wantedDirs.has(dir)) {
        try { w.close(); } catch {}
        watchers.delete(dir);
      }
    }

    // Attach new watchers
    for (const dir of wantedDirs) {
      if (watchers.has(dir)) continue;
      try {
        const w = fs.watch(dir, { persistent: false }, (_ev, filename) => {
          if (filename && String(filename).endsWith('.tmp')) return;
          const m = readLinksManifest(deckDir);
          for (const rec of m.items) {
            const wp = getWatchedSourcePath(deckDir, rec);
            if (path.dirname(wp) !== dir) continue;
            if (!filename || path.basename(wp).toLowerCase() === String(filename).toLowerCase()) {
              handleDebouncedCheck(rec.id);
            }
          }
        });
        w.on('error', () => {
          try { w.close(); } catch {}
          watchers.delete(dir);
        });
        watchers.set(dir, w);
      } catch {}
    }
  }

  function ensurePollLoop() {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      if (!sseClients.size) return;
      const { events } = scanAllLinksStatus(deckDir, { suppressFn: suppress });
      if (events.length) {
        const enriched = listLinksWithUsages(deckDir, readDeckSafe());
        for (const ev of events) {
          const item = enriched.items.find((it) => it.id === ev.link.id) || ev.link;
          broadcast(ev.event, {
            link: item,
            archivedOldSrc: ev.archivedOldSrc || '',
            aspectChanged: !!ev.aspectChanged,
            counts: enriched.counts,
          });
        }
      }
    }, 3000);
    pollTimer.unref();
  }

  syncWatchers();

  async function handler(req, res, urlObj) {
    const pathname = urlObj.pathname;
    try {
      // 1. SSE real-time stream
      if (pathname === '/api/links/events' && req.method === 'GET') {
        syncWatchers();
        ensurePollLoop();
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        const hb = setInterval(() => {
          try { res.write(': ping\n\n'); } catch { clearInterval(hb); sseClients.delete(res); }
        }, 25000);
        hb.unref();
        req.on('close', () => {
          clearInterval(hb);
          sseClients.delete(res);
        });
        return;
      }

      // 2. List all links with live status, usages & Effective PPI
      if (pathname === '/api/links' && req.method === 'GET') {
        syncWatchers();
        return sendJson(res, 200, listLinksWithUsages(deckDir, readDeckSafe()));
      }

      if (pathname === '/api/links/scan' && req.method === 'POST') {
        syncWatchers();
        const { events } = scanAllLinksStatus(deckDir, { suppressFn: suppress });
        const enriched = listLinksWithUsages(deckDir, readDeckSafe());
        for (const ev of events) {
          const item = enriched.items.find((it) => it.id === ev.link.id) || ev.link;
          broadcast(ev.event, {
            link: item,
            archivedOldSrc: ev.archivedOldSrc || '',
            aspectChanged: !!ev.aspectChanged,
            counts: enriched.counts,
          });
        }
        return sendJson(res, 200, enriched);
      }

      // 3. Preview pending external / previous archive / current image safely
      if (pathname === '/api/links/preview' && req.method === 'GET') {
        const id = urlObj.searchParams.get('id') || '';
        const which = urlObj.searchParams.get('which') || 'current';
        const manifest = readLinksManifest(deckDir);
        const rec = manifest.items.find((it) => it.id === id);
        if (!rec) return sendJson(res, 404, { ok: false, error: '未找到该链接' });
        let targetFile = '';
        if (which === 'pending' && rec.sourceKind === 'external' && rec.externalPath) targetFile = rec.externalPath;
        else if (which === 'previous' && rec.previousArchiveSrc) targetFile = safeChild(deckDir, rec.previousArchiveSrc);
        else targetFile = safeChild(deckDir, rec.projectSrc);
        if (!targetFile || !fs.existsSync(targetFile)) return sendJson(res, 404, { ok: false, error: '预览文件不存在' });
        const ext = path.extname(targetFile).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(targetFile).pipe(res);
        return;
      }

      // 4. Import external local file(s) by absolute path
      if (pathname === '/api/links/import-external' && req.method === 'POST') {
        const payload = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8') || '{}');
        const paths = Array.isArray(payload.paths) ? payload.paths : (payload.sourcePath ? [payload.sourcePath] : []);
        if (!paths.length) return sendJson(res, 400, { ok: false, error: '请提供本地图片路径' });
        const results = paths.map((p) => importExternalLink(deckDir, { sourcePath: p, suppressFn: suppress }));
        syncWatchers();
        return sendJson(res, 200, { ok: true, items: results, ...results[0] });
      }

      // 5. Manual update single or all modified links
      if (pathname === '/api/links/update' && req.method === 'POST') {
        const { linkId } = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8') || '{}');
        const manifest = readLinksManifest(deckDir);
        const rec = manifest.items.find((it) => it.id === linkId);
        if (!rec) return sendJson(res, 404, { ok: false, error: '未找到指定链接' });
        const r = checkAndApplySingleLink(deckDir, rec, manifest, { forceApply: true, suppressFn: suppress });
        writeLinksManifest(deckDir, manifest);
        const enriched = listLinksWithUsages(deckDir, readDeckSafe());
        const item = enriched.items.find((it) => it.id === rec.id) || rec;
        if (r.event === 'link-updated') {
          broadcast('link-updated', { link: item, archivedOldSrc: r.archivedOldSrc || '', aspectChanged: !!r.aspectChanged, counts: enriched.counts });
        }
        return sendJson(res, 200, { ok: true, updated: r.event === 'link-updated', link: item, archivedOldSrc: r.archivedOldSrc || '', aspectChanged: !!r.aspectChanged, list: enriched });
      }

      if (pathname === '/api/links/update-all' && req.method === 'POST') {
        const manifest = readLinksManifest(deckDir);
        const updated = [];
        for (const rec of manifest.items) {
          if (rec.locked) continue;
          const r = checkAndApplySingleLink(deckDir, rec, manifest, { forceApply: true, suppressFn: suppress });
          if (r.event === 'link-updated') updated.push({ link: rec, archivedOldSrc: r.archivedOldSrc || '', aspectChanged: !!r.aspectChanged });
        }
        writeLinksManifest(deckDir, manifest);
        const enriched = listLinksWithUsages(deckDir, readDeckSafe());
        for (const u of updated) {
          const item = enriched.items.find((it) => it.id === u.link.id) || u.link;
          broadcast('link-updated', { link: item, archivedOldSrc: u.archivedOldSrc, aspectChanged: u.aspectChanged, counts: enriched.counts });
        }
        return sendJson(res, 200, { ok: true, updatedCount: updated.length, updated, list: enriched });
      }

      // 6. Relink single / Relink to Folder
      if (pathname === '/api/links/relink' && req.method === 'POST') {
        const { linkId, projectSrc, newPath } = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8') || '{}');
        const r = relinkSingle(deckDir, { linkId, projectSrc, newPath, suppressFn: suppress });
        syncWatchers();
        const enriched = listLinksWithUsages(deckDir, readDeckSafe());
        const item = enriched.items.find((it) => it.id === r.link.id) || r.link;
        broadcast('link-updated', { link: item, archivedOldSrc: r.archivedOldSrc || '', aspectChanged: !!r.aspectChanged, counts: enriched.counts });
        return sendJson(res, 200, { ...r, link: item, list: enriched });
      }

      if (pathname === '/api/links/relink-folder' && req.method === 'POST') {
        const payload = JSON.parse((await readBody(req, 512 * 1024)).toString('utf8') || '{}');
        const r = relinkToFolder(deckDir, { ...payload, deck: readDeckSafe(), suppressFn: suppress });
        if (!payload.previewOnly) {
          syncWatchers();
          const enriched = listLinksWithUsages(deckDir, readDeckSafe());
          for (const lnk of r.links || []) {
            const item = enriched.items.find((it) => it.id === lnk.id) || lnk;
            broadcast('link-updated', { link: item, counts: enriched.counts });
          }
          return sendJson(res, 200, { ...r, list: enriched });
        }
        return sendJson(res, 200, r);
      }

      // 7. Revert to previous archived version
      if (pathname === '/api/links/revert' && req.method === 'POST') {
        const { linkId } = JSON.parse((await readBody(req, 128 * 1024)).toString('utf8') || '{}');
        const r = revertLinkVersion(deckDir, { linkId, suppressFn: suppress });
        const enriched = listLinksWithUsages(deckDir, readDeckSafe());
        const item = enriched.items.find((it) => it.id === r.link.id) || r.link;
        broadcast('link-updated', { link: item, counts: enriched.counts });
        return sendJson(res, 200, { ok: true, link: item, list: enriched });
      }

      // 8. Collect external/embedded links into project links/
      if (pathname === '/api/links/collect' && req.method === 'POST') {
        const payload = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8') || '{}');
        const r = collectLinksToProject(deckDir, { linkIds: payload.linkIds || [], deck: readDeckSafe(), suppressFn: suppress });
        syncWatchers();
        return sendJson(res, 200, { ...r, list: listLinksWithUsages(deckDir, readDeckSafe()) });
      }

      // 9. Update global autoUpdate or per-link locked flag
      if (pathname === '/api/links/config' && req.method === 'POST') {
        const payload = JSON.parse((await readBody(req, 128 * 1024)).toString('utf8') || '{}');
        const manifest = readLinksManifest(deckDir);
        if (typeof payload.autoUpdate === 'boolean') manifest.autoUpdate = payload.autoUpdate;
        if (payload.linkId && typeof payload.locked === 'boolean') {
          const rec = manifest.items.find((it) => it.id === payload.linkId);
          if (rec) rec.locked = payload.locked;
        }
        writeLinksManifest(deckDir, manifest);
        return sendJson(res, 200, { ok: true, list: listLinksWithUsages(deckDir, readDeckSafe()) });
      }

      // 10. Native Finder picker / Reveal / Edit Original
      if (pathname === '/api/links/pick-native' && req.method === 'POST') {
        const payload = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}');
        const picked = await pickNativePath({ folder: !!payload.folder, multiple: !!payload.multiple });
        return sendJson(res, 200, picked);
      }

      if ((pathname === '/api/links/reveal' || pathname === '/api/links/edit-original') && req.method === 'POST') {
        const { linkId, projectSrc } = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}');
        const manifest = readLinksManifest(deckDir);
        const rec = manifest.items.find((it) => (linkId && it.id === linkId) || (projectSrc && it.projectSrc === projectSrc));
        let abs = '';
        if (rec) abs = getWatchedSourcePath(deckDir, rec);
        else if (projectSrc && (projectSrc.startsWith('links/') || projectSrc.startsWith('assets/'))) abs = safeChild(deckDir, projectSrc);
        if (!abs) return sendJson(res, 404, { ok: false, error: '未找到已登记的本地文件' });
        await openInOs(abs, pathname === '/api/links/reveal');
        return sendJson(res, 200, { ok: true, path: abs });
      }

      return sendJson(res, 404, { ok: false, error: '未知链接接口' });
    } catch (err) {
      return sendJson(res, err.status || 400, { ok: false, error: err.message });
    }
  }

  handler.syncWatchers = syncWatchers;
  handler.suppress = suppress;
  handler.dispose = () => {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    for (const t of debounceTimers.values()) clearTimeout(t);
    debounceTimers.clear();
    for (const w of watchers.values()) { try { w.close(); } catch {} }
    watchers.clear();
    for (const res of sseClients) { try { res.end(); } catch {} }
    sseClients.clear();
  };
  return handler;
}
