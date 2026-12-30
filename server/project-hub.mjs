/* ==========================================================================
   多方案工作台大厅、可视化新建向导与跨方案抽页引擎 (server/project-hub.mjs)
   1. 方案大厅 listHubProjects：聚合最近项目 + 同级工作目录，返回封面、皮肤、页数与改稿计数
   2. 可视化新建方案 createProjectFromWizard：按前期策略册 / 概念全套 / 自定义勾选模块生成完整工程
   3. 跨方案抽页 inspectProjectForCherryPick & commitCrossProjectExtract：
      直接浏览另一个本地项目或 .lppt 便携包的全部页面，勾选后自动拷贝图片资产、适配当前皮肤并安全插入
   ========================================================================== */

import { validatePackage, storeAsset } from './asset-store.mjs';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DEFAULT_LIBRARY_DIR, resolveAssetFilePath } from './library.mjs';
import { buildDefaultDeck } from './scaffold-deck.mjs';
import {
  ensureProjectScaffold,
  readDeck,
  writeDeckAtomic,
  syncManifest,
  listRecentProjects,
  recordRecentProject,
  createVersion,
} from './project-manager.mjs';

function sanitizeSlug(name, fallback = 'landscape-deck') {
  const s = String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return !s || s.startsWith('.') ? fallback : s;
}

function uid(prefix = 's') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function collectAssetRefs(obj, out = new Set()) {
  if (typeof obj === 'string') {
    const clean = obj.split('?')[0].split('#')[0].replace(/\\/g, '/');
    if (clean.startsWith('assets/') || clean.startsWith('links/')) out.add(clean);
    return out;
  }
  if (Array.isArray(obj)) { obj.forEach((v) => collectAssetRefs(v, out)); return out; }
  if (obj && typeof obj === 'object') {
    for (const v of Object.values(obj)) collectAssetRefs(v, out);
  }
  return out;
}

function rewriteStrings(obj, fn) {
  if (typeof obj === 'string') return fn(obj);
  if (Array.isArray(obj)) return obj.map((v) => rewriteStrings(v, fn));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = rewriteStrings(v, fn);
    return out;
  }
  return obj;
}

function pickSlidePreviewImg(slide, deck) {
  const d = slide?.data || {};
  const list = [
    d.heroImg, d.planImg, d.bg, d.mainImg,
    d.images?.[0]?.src, d.items?.[0]?.img, d.scenes?.[0]?.img,
    d.left?.img, d.right?.img, d.details?.[0]?.img,
    deck?.global?.backdropCover,
  ];
  return list.find((x) => typeof x === 'string' && x.trim()) || '';
}

function inspectDirCard(dirPath, currentReal, libraryDir) {
  const deckPath = path.join(dirPath, 'deck.json');
  if (!fs.existsSync(deckPath)) return null;
  let realDir = dirPath;
  try { realDir = fs.realpathSync(dirPath); } catch (_) {}
  try {
    const deck = JSON.parse(fs.readFileSync(deckPath, 'utf-8'));
    const st = fs.statSync(deckPath);
    const slides = Array.isArray(deck.slides) ? deck.slides : [];
    const coverSlide = slides.find((s) => s.type === 'T01') || slides[0];
    const coverImg = pickSlidePreviewImg(coverSlide, deck);
    const openRevisions = (Array.isArray(deck.revisions) ? deck.revisions : []).filter((r) => r.status !== 'done').length;
    return {
      dir: realDir,
      folderName: path.basename(realDir),
      title: deck.meta?.title || path.basename(realDir),
      stage: deck.meta?.stage || '景观方案',
      theme: deck.global?.theme || 'black-gold',
      region: deck.meta?.region || 'east',
      slideCount: slides.filter((s) => !s.hidden).length,
      totalSlides: slides.length,
      openRevisions,
      coverImg,
      updatedAt: st.mtime.toISOString(),
      isCurrent: realDir === currentReal,
    };
  } catch (_) {
    return null;
  }
}

export function listHubProjects(currentDeckDir, libraryDir = DEFAULT_LIBRARY_DIR) {
  let currentReal = path.resolve(currentDeckDir);
  try { currentReal = fs.realpathSync(currentReal); } catch (_) {}

  const seen = new Set();
  const projects = [];
  const tryAdd = (dir) => {
    if (!dir || !fs.existsSync(dir)) return;
    let real = path.resolve(dir);
    try { real = fs.realpathSync(real); } catch (_) {}
    if (seen.has(real)) return;
    seen.add(real);
    const card = inspectDirCard(real, currentReal, libraryDir);
    if (card) projects.push(card);
  };

  // 1) Current project first
  tryAdd(currentReal);

  // 2) Recent projects registry
  const recents = listRecentProjects(libraryDir, currentReal);
  for (const r of recents) tryAdd(r.dir);

  // 3) Sibling folders in parent directory of current project
  const parentDir = path.dirname(currentReal);
  if (fs.existsSync(parentDir)) {
    try {
      for (const ent of fs.readdirSync(parentDir, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name === 'backups') continue;
        tryAdd(path.join(parentDir, ent.name));
      }
    } catch (_) {}
  }

  projects.sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });

  return { ok: true, currentDir: currentReal, parentDir, projects };
}

export function resolveHubProjectThumb(projectDir, relSrc, libraryDir = DEFAULT_LIBRARY_DIR) {
  const absDir = path.resolve(String(projectDir || ''));
  if (!fs.existsSync(path.join(absDir, 'deck.json'))) return null;
  const resolved = resolveAssetFilePath(relSrc, absDir, libraryDir);
  if (!resolved || !fs.existsSync(resolved)) return null;
  const realFile = fs.realpathSync(resolved);
  const allowedRoots = [fs.realpathSync(absDir), fs.realpathSync(path.resolve(libraryDir))];
  if (!allowedRoots.some((root) => realFile.startsWith(root + path.sep))) return null;
  return realFile;
}

export function createProjectFromWizard({
  currentDeckDir,
  parentDir = '',
  name = '',
  title = '新建住宅景观方案',
  region = 'east',
  theme = 'sandstone-gold',
  stage = '概念方案',
  logo = 'great-landscape',
  preset = 'concept-full', // strategy-minimal | concept-full | custom
  selectedTypes = null,
  t09Modes = null,
  libraryDir = DEFAULT_LIBRARY_DIR,
}) {
  const baseParent = parentDir?.trim()
    ? path.resolve(parentDir.trim())
    : path.dirname(path.resolve(currentDeckDir));
  const slug = sanitizeSlug(name || title, `deck_${Date.now().toString(36)}`);
  let targetDir = path.join(baseParent, slug);
  if (fs.existsSync(path.join(targetDir, 'deck.json'))) {
    targetDir = path.join(baseParent, `${slug}_${Date.now().toString(36).slice(-4)}`);
  }

  const deck = buildDefaultDeck({
    title: String(title || '新建住宅景观方案').trim(),
    region: region || 'east',
    theme: theme || 'sandstone-gold',
    stage: stage || '概念方案',
    libraryDir,
  });

  deck.global = deck.global || {};
  deck.global.logoMode = logo || 'great-landscape';

  if (preset === 'strategy-minimal') {
    // 公司首选「前期意向 + 平面碰撞」极简策略册：T01 + T02 + T09(plan) + T07A + T04 + T11A + T13
    const keepOrder = ['T01', 'T02', 'T09', 'T07A', 'T04', 'T11A', 'T13'];
    const picked = [];
    for (const tp of keepOrder) {
      const found = deck.slides.find((s) => s.type === tp && (tp !== 'T09' || s.data?.mode === 'plan'));
      if (found) picked.push(JSON.parse(JSON.stringify(found)));
    }
    if (picked.length) deck.slides = picked;
    deck.meta.stage = stage || '前期意向与平面碰撞';
    const t02 = deck.slides.find((s) => s.type === 'T02');
    if (t02?.data) {
      t02.data.autoSyncChapters = false;
      t02.data.items = [
        { num: '01', name: '平面总图及索引', en: 'MASTER PLAN & INDEX' },
        { num: '02', name: '设计方向与分区意向', en: 'DIRECTION & MOOD' },
      ];
    }
  } else if (preset === 'custom' && Array.isArray(selectedTypes) && selectedTypes.length) {
    const wantTypes = new Set(selectedTypes);
    const wantT09 = Array.isArray(t09Modes) && t09Modes.length ? new Set(t09Modes) : null;
    const filtered = deck.slides.filter((s) => {
      if (s.type === 'T09') {
        if (!wantTypes.has('T09')) return false;
        return wantT09 ? wantT09.has(s.data?.mode || 'plan') : true;
      }
      return wantTypes.has(s.type);
    });
    if (filtered.length) deck.slides = filtered;
  }

  // Initialize default project KPI variables table
  deck.variables = [
    { key: '总用地面积', value: '32800', unit: '㎡' },
    { key: '景观面积', value: '24600', unit: '㎡' },
    { key: '绿地率', value: '35.2', unit: '%' },
    { key: '示范区面积', value: '3800', unit: '㎡' },
    { key: '单方造价', value: '680', unit: '元/㎡' },
  ];

  fs.mkdirSync(baseParent,{recursive:true});
  try { fs.mkdirSync(targetDir); }
  catch(e) {
    if(e.code!=='EEXIST') throw e;
    targetDir=fs.mkdtempSync(path.join(baseParent,slug+'_'));
  }
  ensureProjectScaffold(targetDir, libraryDir);
  writeDeckAtomic(targetDir, deck);
  syncManifest(targetDir, deck);
  createVersion(targetDir, deck, { kind: 'manual', name: 'V1 向导初始创建', note: `预设：${preset}` });
  recordRecentProject(targetDir, deck, libraryDir);

  return {
    ok: true,
    dir: fs.realpathSync(targetDir),
    slideCount: deck.slides.length,
    deck,
  };
}

export async function inspectSourceForCherryPick({ sourceDir = '', packageBase64 = '', libraryDir = DEFAULT_LIBRARY_DIR }) {
  let deck = null;
  let sourceType = 'dir';
  let resolvedDir = '';

  if (packageBase64) {
    sourceType = 'lppt';
    const rawB64 = String(packageBase64).replace(/^data:[^;]+;base64,/, '');
    const zip = await JSZip.loadAsync(Buffer.from(rawB64, 'base64'));
    const deckEntry = zip.file('deck.json');
    if (!deckEntry) throw new Error('便携工程包内缺少 deck.json');
    deck = (await validatePackage(zip)).deck;
  } else {
    resolvedDir = path.resolve(String(sourceDir || '').trim());
    const deckPath = path.join(resolvedDir, 'deck.json');
    if (!fs.existsSync(deckPath)) throw new Error('所选项目目录缺少 deck.json');
    resolvedDir = fs.realpathSync(resolvedDir);
    deck = JSON.parse(fs.readFileSync(deckPath, 'utf-8'));
  }

  const slides = (deck.slides || []).map((s, idx) => ({
    index: idx,
    id: s.id || `s_${idx}`,
    type: s.type,
    hidden: !!s.hidden,
    title: s.data?.titleZh || s.data?.titleLine1 || s.data?.heroTitle || s.type || `第${idx + 1}页`,
    subtitle: s.data?.subtitleZh || s.data?.titleEn || s.data?.mode || '',
    previewImg: pickSlidePreviewImg(s, deck),
    hasNotes: !!String(s.speakerNotes || '').trim(),
  }));

  return {
    ok: true,
    sourceType,
    sourceDir: resolvedDir,
    title: deck.meta?.title || path.basename(resolvedDir || '工程包'),
    theme: deck.global?.theme || 'black-gold',
    slideCount: slides.length,
    slides,
  };
}

export async function commitCrossProjectExtract({
  targetDeckDir,
  sourceDir = '',
  packageBase64 = '',
  slideIndices = [],
  adaptTheme = true,
  insertAt = null,
  libraryDir = DEFAULT_LIBRARY_DIR,
}) {
  if (!Array.isArray(slideIndices) || !slideIndices.length) {
    throw new Error('请至少勾选 1 页再抽取');
  }

  const absTarget = fs.realpathSync(path.resolve(targetDeckDir));
  const targetDeck = readDeck(absTarget);
  let sourceDeck = null;
  let zip = null;
  let absSource = '';

  if (packageBase64) {
    const rawB64 = String(packageBase64).replace(/^data:[^;]+;base64,/, '');
    zip = await JSZip.loadAsync(Buffer.from(rawB64, 'base64'));
    const deckEntry = zip.file('deck.json');
    if (!deckEntry) throw new Error('工程包内缺少 deck.json');
    sourceDeck = (await validatePackage(zip)).deck;
  } else {
    absSource = fs.realpathSync(path.resolve(String(sourceDir || '').trim()));
    sourceDeck = readDeck(absSource);
  }

  const pickedRaw = [];
  for (const idx of slideIndices) {
    const s = sourceDeck.slides?.[idx];
    if (s) pickedRaw.push(JSON.parse(JSON.stringify(s)));
  }
  if (!pickedRaw.length) throw new Error('所选页码在源方案中不存在');

  // Create pre-extract safety checkpoint
  createVersion(absTarget, targetDeck, { kind: 'pre-restore', name: '跨方案抽页前自动保护点' });

  // Copy all referenced assets/* into targetDeckDir/assets/ with unique safe names
  const assetsDir = path.join(absTarget, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const remap = new Map();
  let copiedAssets = 0;

  for (const s of pickedRaw) {
    const refs = collectAssetRefs(s);
    for (const ref of refs) {
      if (remap.has(ref)) continue;
      let buf = null;
      if (zip) {
        const entry = zip.file(ref) || zip.file(ref.replace(/^assets\//, 'bundled-library/'));
        if (entry) buf = await entry.async('nodebuffer');
      } else {
        const srcAbs = resolveAssetFilePath(ref, absSource, libraryDir);
        if (srcAbs && fs.existsSync(srcAbs) && fs.statSync(srcAbs).isFile()) {
          buf = fs.readFileSync(srcAbs);
        }
      }
      if (!buf) throw new Error('抽页缺少素材 '+ref);
      const ext = path.extname(ref) || '.png';
      const stored=storeAsset(absTarget,buf,'picked'+ext,{prefix:'xpick'});
      remap.set(ref,stored.src);
      if (stored.created) copiedAssets++;
    }
  }

  const finalSlides = pickedRaw.map((s) => {
    const cloned = rewriteStrings(s, (val) => (remap.has(val) ? remap.get(val) : val));
    cloned.id = uid('xpick');
    cloned.hidden = false;
    // Adapt backdrop to target theme if requested
    if (adaptTheme && targetDeck.global) {
      if (cloned.type === 'T01' && targetDeck.global.backdropCover) cloned.data.bg = targetDeck.global.backdropCover;
      else if (['T02', 'T03', 'T04'].includes(cloned.type) && targetDeck.global.backdropDivider) cloned.data.bg = targetDeck.global.backdropDivider;
      else if (cloned.type === 'T13' && targetDeck.global.backdropEnding) cloned.data.bg = targetDeck.global.backdropEnding;
    }
    return cloned;
  });

  const pos = Number.isInteger(insertAt) && insertAt >= 0 && insertAt <= targetDeck.slides.length
    ? insertAt
    : targetDeck.slides.length;
  targetDeck.slides.splice(pos, 0, ...finalSlides);
  writeDeckAtomic(absTarget, targetDeck);
  syncManifest(absTarget, targetDeck);

  return {
    ok: true,
    extractedCount: finalSlides.length,
    copiedAssets,
    insertAt: pos,
    deck: targetDeck,
  };
}
