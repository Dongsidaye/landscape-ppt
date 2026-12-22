import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { syncGlobalMasterplan, archiveOldImage } from '../studio/src/features.js';
import JSZip from 'jszip';
import { buildRecommendations, buildWarnings, slideSlots } from './ingest-slots.mjs';

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const DOCUMENT_EXTS = new Set(['.xlsx', '.csv', '.txt', '.md']);
const SUPPORTED_EXTS = new Set([...IMAGE_EXTS, ...DOCUMENT_EXTS]);
const MAX_FILE_BYTES = 120 * 1024 * 1024;
const MAX_FILES = 500;
const MAX_DEPTH = 8;
const MAX_DIRECTORY_ENTRIES = 20000;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
const MAX_HEADER_BYTES = 256 * 1024;
const MAX_XLSX_ENTRIES = 2048;
const MAX_XLSX_EXPANDED_BYTES = 64 * 1024 * 1024;
const IMAGE_CATEGORIES = ['master_plan', 'aerial', 'rendering', 'mood', 'plant', 'material', 'diagram', 'table_img', 'unknown'];

const CATEGORY_META = {
  master_plan: { label: '总平', slotTypes: ['T09'], mode: 'plan', keywords: ['总平', '总图', '彩平', 'masterplan', 'master_plan', 'siteplan', 'site_plan', '总平面', '平面图'] },
  aerial: { label: '鸟瞰', slotTypes: ['T10'], keywords: ['鸟瞰', '鸟图', 'aerial', 'bird', '鸟视'] },
  rendering: { label: '人视效果图', slotTypes: ['T10'], keywords: ['效果', '人视', '透视', 'render', 'rendering', 'perspective', '实景', '节点'] },
  mood: { label: '氛围意向', slotTypes: ['T07A', 'T07B', 'T10'], keywords: ['意向', '氛围', '概念', 'mood', 'atmosphere', 'inspiration', '材质氛围'] },
  plant: { label: '苗木', slotTypes: ['T11B'], keywords: ['苗木', '植物', '乔木', '灌木', 'plant', 'planting', 'tree', 'flower'] },
  material: { label: '铺装/部品', slotTypes: ['T11A'], keywords: ['铺装', '材料', '材质', '部品', '灯具', '软装', 'material', 'paving', 'finish', 'furniture'] },
  diagram: { label: '分析图', slotTypes: ['T09'], keywords: ['分析', '结构', '车行', '人行', '消防', '周界', '绿地', '竖向', '标高', '视线', '尺度', '参观', 'diagram', 'analysis', 'circulation', 'fire', 'boundary'] },
  table_img: { label: '表格截图', slotTypes: ['T14'], keywords: ['表格', '统计', '指标', 'table', 'chart', 'cost', '成本'] },
  unknown: { label: '待视觉识别', slotTypes: [], keywords: [] },
};

function normalizePath(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('folderPath 必须是非空字符串');
  return path.resolve(input.trim());
}

function assertReadableFolder(folderPath) {
  const resolved = normalizePath(folderPath);
  let stat;
  try { stat = fs.statSync(resolved); } catch (err) { throw new Error(`素材目录不存在或不可访问: ${err.message}`); }
  if (!stat.isDirectory()) throw new Error('folderPath 必须指向目录');
  try { fs.accessSync(resolved, fs.constants.R_OK); } catch (err) { throw new Error(`素材目录不可读: ${err.message}`); }
  return fs.realpathSync(resolved);
}

function isHiddenName(name) {
  return name.startsWith('.') || name === '__MACOSX' || name === 'node_modules' || name === 'Library';
}

function tokenize(value) {
  return String(value || '').toLowerCase().replace(/[\\/._-]+/g, ' ').split(/\s+/).filter(Boolean);
}

function keywordScore(filePath) {
  const parts = filePath.split('/').slice(-3).join(' ');
  const tokens = tokenize(parts);
  const joined = `${parts.toLowerCase()} ${tokens.join(' ')}`;
  const candidates = [];
  for (const category of IMAGE_CATEGORIES) {
    if (category === 'unknown') continue;
    const meta = CATEGORY_META[category];
    const hits = meta.keywords.filter((word) => joined.includes(word.toLowerCase()));
    if (hits.length) {
      const named = hits.some(word => path.basename(filePath).toLowerCase().includes(word));
      candidates.push({ category, hits, score: Math.min(0.94, (named ? 0.72 : 0.6) + hits.length * 0.04) });
    }
  }
  return candidates.sort((a, b) => b.score - a.score || b.hits.length - a.hits.length)[0] || null;
}

function aspectHint(width, height) {
  if (!width || !height) return { aspect: null, shape: 'unknown' };
  const ratio = width / height;
  if (ratio >= 1.65) return { aspect: Number(ratio.toFixed(3)), shape: 'wide' };
  if (ratio <= 0.72) return { aspect: Number(ratio.toFixed(3)), shape: 'portrait' };
  return { aspect: Number(ratio.toFixed(3)), shape: 'landscape' };
}

export function verifiedImageDimensions(buffer, ext) {
  if (ext === '.png') {
    if (buffer.length < 24 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
    const w = buffer.readUInt32BE(16);
    const h = buffer.readUInt32BE(20);
    return w > 0 && h > 0 ? { w, h } : null;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
    let offset = 2;
    while (offset + 3 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue; }
      while (offset < buffer.length && buffer[offset] === 0xff) offset += 1;
      const marker = buffer[offset++];
      if (marker === 0x00 || marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 1 >= buffer.length) return null;
      const segmentLength = buffer.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buffer.length) return null;
      if ((marker >= 0xc0 && marker <= 0xcf) && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (segmentLength < 7) return null;
        const h = buffer.readUInt16BE(offset + 3);
        const w = buffer.readUInt16BE(offset + 5);
        return w > 0 && h > 0 ? { w, h } : null;
      }
      offset += segmentLength;
    }
    return null;
  }
  if (ext === '.webp') {
    if (buffer.length < 30 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return null;
    let offset = 12;
    while (offset + 8 <= buffer.length) {
      const chunk = buffer.toString('ascii', offset, offset + 4);
      const size = buffer.readUInt32LE(offset + 4);
      const data = offset + 8;
      if (data + Math.min(size, 10) > buffer.length) return null;
      if (chunk === 'VP8X' && size >= 10) {
        const w = 1 + buffer.readUIntLE(data + 4, 3);
        const h = 1 + buffer.readUIntLE(data + 7, 3);
        return { w, h };
      }
      if (chunk === 'VP8 ' && size >= 10 && buffer[data + 3] === 0x9d && buffer[data + 4] === 0x01 && buffer[data + 5] === 0x2a) {
        const w = buffer.readUInt16LE(data + 6) & 0x3fff;
        const h = buffer.readUInt16LE(data + 8) & 0x3fff;
        return w > 0 && h > 0 ? { w, h } : null;
      }
      if (chunk === 'VP8L' && size >= 5 && buffer[data] === 0x2f) {
        const b1 = buffer[data + 1];
        const b2 = buffer[data + 2];
        const b3 = buffer[data + 3];
        const b4 = buffer[data + 4];
        return {
          w: 1 + b1 + ((b2 & 0x3f) << 8),
          h: 1 + ((b2 & 0xc0) >> 6) + (b3 << 2) + ((b4 & 0x3f) << 10),
        };
      }
      offset = data + size + (size % 2);
    }
  }
  return null;
}

function classifyImage(filePath, rootPath) {
  const relPath = path.relative(rootPath, filePath).split(path.sep).join('/');
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  let dimensions = { w: 0, h: 0 };
  let readError = '';
  try {
    const bytesToRead = Math.min(stat.size, MAX_HEADER_BYTES);
    const fd = fs.openSync(filePath, 'r');
    try {
      const header = Buffer.alloc(bytesToRead);
      const bytesRead = fs.readSync(fd, header, 0, bytesToRead, 0);
      const parsed = verifiedImageDimensions(header.subarray(0, bytesRead), ext);
      if (!parsed || parsed.w * parsed.h > 120_000_000) readError = '无法读取有效宽高或超过 1.2 亿像素';
      else dimensions = parsed;
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) { readError = err.message; }
  const { aspect, shape } = aspectHint(dimensions.w, dimensions.h);
  const scored = keywordScore(relPath);
  const lowResolution = dimensions.w > 0 && dimensions.h > 0 && (dimensions.w < 1000 || dimensions.h < 700);
  const suspiciousName = /^(微信图片|img|image|dsc|pxl|screenshot|截屏|截图|photo|untitled)[ _-]?/i.test(path.basename(filePath));
  let category = scored?.category || 'unknown';
  let confidence = scored?.score || 0.18;
  const ratioBonus = category === 'master_plan' && aspect >= 1.15 ? 0.08 : 0;
  if (category === 'unknown' && aspect >= 1.35 && dimensions.w >= 1400) {
    category = 'rendering';
    confidence = 0.42;
  }
  confidence = Math.min(0.98, Number((confidence + ratioBonus - (suspiciousName ? 0.12 : 0)).toFixed(3)));
  if (suspiciousName) confidence = Math.min(0.55, confidence);
  if (readError) { confidence = 0; category = 'unknown'; }
  return {
    id: crypto.randomUUID(),
    kind: 'image',
    name: path.basename(filePath),
    ext: ext.slice(1),
    sourcePath: filePath,
    sourceRelPath: relPath,
    sizeBytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    width: dimensions.w || 0,
    height: dimensions.h || 0,
    aspect,
    shape,
    category,
    confidence,
    classificationSource: readError ? 'unreadable' : confidence >= 0.65 ? 'rules' : 'pending-vision',
    lowResolution,
    readError,
  };
}

function classifyDocument(filePath, rootPath) {
  const stat = fs.statSync(filePath);
  return {
    id: crypto.randomUUID(),
    kind: 'document',
    name: path.basename(filePath),
    ext: path.extname(filePath).slice(1).toLowerCase(),
    sourcePath: filePath,
    sourceRelPath: path.relative(rootPath, filePath).split(path.sep).join('/'),
    sizeBytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    importable: true,
  };
}

function walkFolder(rootPath) {
  const items = [];
  const warnings = [];
  const stack = [{ dir: rootPath, depth: 0 }];
  let visitedEntries = 0;
  let totalBytes = 0;
  while (stack.length) {
    const { dir, depth } = stack.pop();
    let directory;
    try { directory = fs.opendirSync(dir); } catch (err) {
      warnings.push({ code: 'unreadable-directory', path: path.relative(rootPath, dir), message: err.message });
      continue;
    }
    try {
      while (true) {
        const entry = directory.readSync();
        if (!entry) break;
        visitedEntries += 1;
        if (visitedEntries > MAX_DIRECTORY_ENTRIES) {
          warnings.push({ code: 'directory-entry-limit', maxEntries: MAX_DIRECTORY_ENTRIES });
          return { items, warnings };
        }
        if (isHiddenName(entry.name)) continue;
        const fp = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (depth < MAX_DEPTH) stack.push({ dir: fp, depth: depth + 1 });
          else warnings.push({ code: 'max-depth', path: path.relative(rootPath, fp) });
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!SUPPORTED_EXTS.has(ext)) continue;
        let stat;
        try { stat = fs.statSync(fp); } catch (_) { continue; }
        if (stat.size > MAX_FILE_BYTES) {
          warnings.push({ code: 'file-too-large', path: path.relative(rootPath, fp), sizeBytes: stat.size, maxBytes: MAX_FILE_BYTES });
          continue;
        }
        if (totalBytes + stat.size > MAX_TOTAL_BYTES) {
          warnings.push({ code: 'total-size-limit', path: path.relative(rootPath, fp), maxBytes: MAX_TOTAL_BYTES });
          continue;
        }
        if (items.length >= MAX_FILES) {
          warnings.push({ code: 'file-limit', maxFiles: MAX_FILES });
          return { items, warnings };
        }
        totalBytes += stat.size;
        try {
          const item = IMAGE_EXTS.has(ext) ? classifyImage(fp, rootPath) : classifyDocument(fp, rootPath);
          Object.defineProperty(item, 'fileIdentity', { value: fileIdentity(stat) });
          items.push(item);
        } catch { warnings.push({ code: 'unreadable-file', path: path.relative(rootPath, fp) }); }
      }
    } finally { try { directory.closeSync(); } catch (_) {} }
  }
  return { items: items.sort((a, b) => a.sourceRelPath.localeCompare(b.sourceRelPath, 'zh-CN')), warnings };
}

function fileIdentity(stat) {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

function revision(deck) {
  return crypto.createHash('sha256').update(JSON.stringify(deck)).digest('hex');
}

export function assertDeckCurrent(session, deck) {
  if (revision(deck) !== session.revision) throw Object.assign(new Error('项目已变更，请重新扫描后确认映射'), { status: 409 });
}

export function createIngestSession(folderPath, deck) {
  const rootPath = assertReadableFolder(folderPath);
  const { items, warnings: scanWarnings } = walkFolder(rootPath);
  const recommendations = buildRecommendations(items, deck || { slides: [] });
  const warnings = [...scanWarnings, ...buildWarnings(items, recommendations)];
  const session = {
    token: crypto.randomBytes(24).toString('base64url'),
    rootPath,
    revision: revision(deck),
    scanWarnings,
    createdAt: new Date().toISOString(),
    items,
    recommendations,
    warnings,
  };
  return { session, response: serializeScan(session) };
}

export function serializeScan(session) {
  const assets = session.items.filter(i => i.classificationSource !== 'existing');
  return {
    ok: true,
    token: session.token,
    folderPath: session.displayFolderPath || path.basename(session.rootPath),
    createdAt: session.createdAt,
    existing: session.items.filter(i => i.classificationSource === 'existing').map(item=>({...item, sourcePath: undefined})),
    items: assets.map((item) => ({ ...item, sourcePath: undefined })),
    recommendations: session.recommendations,
    warnings: session.warnings,
    counts: {
      total: assets.length,
      images: assets.filter((item) => item.kind === 'image').length,
      documents: session.items.filter((item) => item.kind === 'document').length,
      needsVision: session.items.filter(item => item.classificationSource === 'pending-vision').length,
    },
  };
}

export function getSessionItem(session, sourceId) {
  const item = session?.items?.find((candidate) => candidate.id === sourceId);
  if (!item) throw new Error('素材不属于当前扫描会话');
  return item;
}

// Project assets are referenced in-place. Their identity and root stay server-side.
export function registerProjectImage(session, root, src, category, provenance = 'existing') {
  const file = path.join(root, src.slice(src.indexOf('/') + 1));
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || fs.realpathSync(file) !== file || !file.startsWith(root + path.sep)) throw new Error('项目图片路径不可信');
  const item = classifyImage(file, root);
  if (item.readError) throw new Error('项目图片不可读');
  Object.assign(item, { projectSrc: src, category, confidence: 1, classificationSource: provenance });
  Object.defineProperties(item, { fileIdentity: { value: fileIdentity(stat) }, projectRoot: { value: root } });
  session.items.push(item);
  return { ...item, sourcePath: undefined };
}

export function resolveSessionFile(session, sourceId, { imagesOnly = false } = {}) {
  const item = getSessionItem(session, sourceId);
  if (imagesOnly && item.kind !== 'image') throw new Error('缩略图只支持图片素材');
  const rootPath = assertReadableFolder(item.projectRoot || session.rootPath);
  let filePath;
  try { filePath = fs.realpathSync(item.sourcePath); } catch (err) { throw new Error(`素材文件不存在或不可访问: ${err.message}`); }
  if (filePath !== item.sourcePath || (filePath !== rootPath && !filePath.startsWith(`${rootPath}${path.sep}`))) throw new Error('素材路径已失效或越权');
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || fileIdentity(stat) !== item.fileIdentity) throw new Error('素材已变化，请重新扫描');
  if (item.readError) throw new Error('素材图片不可读');
  return { item, filePath };
}

export function createThumbnail(session, sourceId) {
  const { item, filePath } = resolveSessionFile(session, sourceId, { imagesOnly: true });
  const output = path.join(session.cacheDir, `${item.id}.jpg`);
  if (!fs.existsSync(output)) {
    const result = spawnSync('/usr/bin/sips', ['-Z', '900', '-s', 'format', 'jpeg', '-s', 'formatOptions', '75', filePath, '--out', output],
      { timeout: 12000, stdio: 'ignore' });
    if (result.status !== 0) {
      fs.rmSync(output, { force: true });
      throw new Error('无法用 sips 生成缩略图，请检查本机解码支持');
    }
  }
  const stat = fs.lstatSync(output);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('缩略图无效');
  const dims = verifiedImageDimensions(fs.readFileSync(output), '.jpg');
  if (!dims || Math.max(dims.w, dims.h) > 900) throw new Error('缩略图格式或尺寸异常');
  return output;
}

export function getCategoryMeta(category) {
  return CATEGORY_META[category] || CATEGORY_META.unknown;
}

export function getImageCategories() {
  return [...IMAGE_CATEGORIES];
}

export function applyVisionResults(session, results, deck) {
  const byId = new Map((results || []).map((result) => [result.sourceId, result]));
  for (const item of session.items) {
    const result = byId.get(item.id);
    if (!result || result.error || item.kind !== 'image') continue;
    if (!IMAGE_CATEGORIES.includes(result.category)) continue;
    item.category = result.category;
    item.confidence = Math.max(0, Math.min(1, Number(result.confidence) || 0));
    item.description = String(result.description || '').slice(0, 500);
    item.classificationSource = 'vision';
    item.visionAgent = String(result.agentId || result.provider || '').slice(0, 80);
  }
  session.recommendations = buildRecommendations(session.items, deck || { slides: [] });
  session.warnings = [...session.scanWarnings, ...buildWarnings(session.items, session.recommendations)];
  return serializeScan(session);
}

function safeAssetStem(name) {
  const stem = path.basename(String(name || 'asset'), path.extname(String(name || '')))
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return stem || 'asset';
}

function safeAssetName(sourceName, usedNames) {
  const ext = path.extname(sourceName).toLowerCase() || '.bin';
  const stem = safeAssetStem(sourceName);
  let candidate = `${stem}${ext}`;
  let n = 2;
  while (usedNames.has(candidate.toLowerCase())) candidate = `${stem}_${n++}${ext}`;
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function findSlide(deck, mapping) {
  const slides = Array.isArray(deck.slides) ? deck.slides : [];
  let index = Number.isInteger(mapping.slideIndex) ? mapping.slideIndex : -1;
  if (mapping.slideId) {
    const byId = slides.findIndex((slide) => slide.id === mapping.slideId);
    if (byId < 0) throw new Error(`未找到目标页面: ${mapping.slideId}`);
    if (index >= 0 && index !== byId) throw new Error(`slideIndex 与 slideId 不一致: ${mapping.slideId}`);
    index = byId;
  }
  if (index < 0 || index >= slides.length || slides[index].hidden) throw new Error('目标页面不存在或已隐藏');
  return { slide: slides[index], index };
}

function decodeXmlText(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

async function readXlsxPreview(filePath) {
  const stat = fs.statSync(filePath);
  if (stat.size > 30 * 1024 * 1024) throw new Error('Excel 文件超过 30 MB，无法生成安全预览');
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const entries = Object.values(zip.files);
  if (entries.length > MAX_XLSX_ENTRIES) throw new Error('Excel 压缩包条目过多，无法生成安全预览');
  let expandedBytes = 0;
  for (const entry of entries) {
    const size = Number(entry._data?.uncompressedSize);
    if (!Number.isFinite(size) || size < 0) continue;
    expandedBytes += size;
    if (expandedBytes > MAX_XLSX_EXPANDED_BYTES) throw new Error('Excel 压缩包解压总量超过 64 MB，无法生成安全预览');
  }
  const sharedFile = zip.file('xl/sharedStrings.xml');
  const sheetFile = zip.file('xl/worksheets/sheet1.xml') || zip.file(/^xl\/worksheets\/sheet\d+\.xml$/)[0];
  if (!sheetFile) throw new Error('未找到 Excel 工作表');
  const maxExpandedBytes = 16 * 1024 * 1024;
  for (const entry of [sharedFile, sheetFile].filter(Boolean)) {
    if (entry._data?.uncompressedSize > maxExpandedBytes) throw new Error('Excel 工作表解压后超过 16 MB，无法生成安全预览');
  }
  const shared = [];
  if (sharedFile) {
    const xml = await sharedFile.async('string');
    for (const si of xml.match(/<si\b[\s\S]*?<\/si>/g) || []) {
      shared.push([...si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeXmlText(match[1])).join(''));
    }
  }
  const xml = await sheetFile.async('string');
  const rows = [];
  for (const rowMatch of xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || []) {
    const cells = [];
    for (const cellMatch of rowMatch.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
      const colMatch = cellMatch.match(/\br="([A-Z]+)\d+"/);
      const column = colMatch
        ? colMatch[1].split('').reduce((acc, char) => acc * 26 + char.charCodeAt(0) - 64, 0) - 1
        : cells.length;
      if (column > 255) continue;
      while (cells.length < column) cells.push('');
      const type = cellMatch.match(/\bt="([^"]+)"/)?.[1];
      const value = cellMatch.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      const inline = [...cellMatch.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeXmlText(match[1])).join('');
      cells[column] = type === 's' ? (shared[Number(value)] || '') : (type === 'inlineStr' ? inline : decodeXmlText(value || ''));
    }
    if (cells.some((cell) => cell !== '')) rows.push(cells);
    if (rows.length >= 2000) break;
  }
  return { rows, preview: rows.map(row => row.join('\t')).join('\n').slice(0, 200000) };
}

async function readDocumentPreview(filePath, ext) {
  if (ext === 'txt' || ext === 'md' || ext === 'csv') {
    const maxBytes = 200000;
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(maxBytes);
      const bytesRead = fs.readSync(fd, buffer, 0, maxBytes, 0);
      return { preview: buffer.subarray(0, bytesRead).toString('utf-8').replace(/^\uFEFF/, '') };
    } finally {
      fs.closeSync(fd);
    }
  }
  if (ext === 'xlsx') return readXlsxPreview(filePath);
  throw new Error('不支持的文档格式');
}

function csvRows(text) {
  const sep = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (c === sep || c === '\n' || c === '\r')) {
      row.push(cell.trim());
      cell = '';
      if (c !== sep) {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else cell += c;
  }
  if (quoted) throw new Error('CSV 引号不完整');
  return rows;
}

function syncDocument(slide, field, item, content) {
  const data = slide.data ||= {};
  if (item.ext !== 'xlsx' && item.sizeBytes > 200000) throw new Error('文档过长，请仅归档或精简后同步');
  if (slide.type === 'T05A' && ['leftItems', 'rightItems'].includes(field) && ['txt', 'md'].includes(item.ext)) {
    const lines = content.preview.split(/\r\n?|\n/).map(s => s.trim()).filter(Boolean);
    if (!lines.length || lines.length > 12 || lines.some(line => line.length > 300)) throw new Error('纪要需为 1 至 12 条短文本，请精简或仅归档');
    data[field] = lines.map(line => {
      const [q, ...answer] = line.split('\t');
      return { q, a: answer.join(' ') };
    });
    return;
  }
  const fields = data.mode === 'dark' ? ['darkRows'] : ['summaryRows', 'leftRows', 'rightRows'];
  if (slide.type === 'T12' && fields.includes(field) && ['xlsx', 'csv'].includes(item.ext)) {
    const rows = content.rows || csvRows(content.preview);
    const width = Math.max(0, ...rows.slice(0, 41).map(row => row.length));
    if (!width || rows.length > 40 || width > 16 || rows.some(row => row.some(cell => cell.length > 300))) {
      throw new Error('表格为空或超过单页同步限制（40 行、16 列、每格 300 字），请精简或仅归档');
    }
    data[field] = rows.map(row => row.concat(Array(width - row.length).fill('')));
    return;
  }
  throw new Error('文档类型与当前页面或目标字段不匹配');
}

export async function commitIngest({ session, deck, deckDir, mappings = [], documents = [], saveSnapshot }) {
  assertDeckCurrent(session, deck);
  if (!Array.isArray(mappings) || !Array.isArray(documents) || mappings.length > 2000 || documents.length > 64 || !(mappings.length + documents.length)) {
    throw new Error('请提交有效映射或文档，最多 2000 个槽位和 64 份文档');
  }
  const next = structuredClone(deck);
  const assetsDir = path.join(deckDir, 'assets');
  if (!fs.lstatSync(assetsDir).isDirectory()) throw new Error('项目素材目录无效');
  const names = new Set(fs.readdirSync(assetsDir).map(name => name.toLowerCase()));
  const sources = new Map(), targets = new Set(), changes = [];
  function select(sourceId, kind) {
    const { item, filePath } = resolveSessionFile(session, sourceId);
    if (item.kind !== kind) throw new Error('素材类型与目标不匹配');
    if (item.projectSrc) return { item, filePath, original: item.projectSrc, src: item.projectSrc };
    if (!sources.has(sourceId)) {
      const original = `assets/${safeAssetName(item.name, names)}`;
      // Native export recognizes PNG/JPEG headers only. Preserve the original WebP too.
      const src = item.ext === 'webp' ? `assets/${safeAssetName(`${safeAssetStem(item.name)}.png`, names)}` : original;
      sources.set(sourceId, { original, src });
    }
    return { item, filePath, ...sources.get(sourceId) };
  }
  function target(mapping) {
    const { slide, index } = findSlide(next, mapping);
    const id = JSON.stringify([index, mapping.field, mapping.itemIndex ?? null]);
    if (targets.has(id)) throw new Error('同一槽位不能重复提交');
    targets.add(id);
    return { slide, info: { slideId: slide.id || '', slideIndex: index, slideType: slide.type, field: mapping.field } };
  }
  let globalPlan;
  for (const mapping of mappings) {
    const { item, src, original } = select(mapping?.sourceId, 'image');
    const { slide, info } = target(mapping);
    const slot = slideSlots(slide, next.global).find(s => s.field === mapping.field &&
      JSON.stringify(s.itemIndex) === JSON.stringify(mapping.itemIndex ?? null));
    if (!slot) throw new Error('当前模板没有该可见图片槽位，请核对字段和索引');
    if (slot.currentSrc && slot.currentSrc !== src) archiveOldImage(next, slot.currentSrc, slot.field, slot.label);
    if (mapping.syncGlobal) {
      if (globalPlan || slide.type !== 'T09' || (slide.data.mode || 'plan') !== 'plan' || slot.field !== 'planImg') throw new Error('仅允许一个总平槽位联动全局');
      slide.data.useGlobalPlan = true;
      globalPlan = src;
    } else slot.set(src);
    changes.push({ kind: 'image-mapping', sourceId: item.id, sourceRelPath: item.sourceRelPath, ...info, itemIndex: slot.itemIndex, src, original });
  }
  if (globalPlan) syncGlobalMasterplan(next, globalPlan);
  const imported = new Map();
  for (const doc of documents) {
    const sourceId = typeof doc === 'string' ? doc : doc?.sourceId;
    const { item, filePath, src } = select(sourceId, 'document');
    const content = await readDocumentPreview(filePath, item.ext);
    const record = { sourceId, src, name: item.name, ext: item.ext, sizeBytes: item.sizeBytes, sourceRelPath: item.sourceRelPath,
      preview: content.preview.slice(0, 20000), importedAt: new Date().toISOString() };
    imported.set(sourceId, record);
    const change = { kind: 'document-import', sourceId, src, sourceRelPath: item.sourceRelPath };
    if (typeof doc !== 'string' && doc.field !== undefined) {
      if (doc.itemIndex != null) throw new Error('文档目标无需数组索引');
      const { slide, info } = target(doc);
      syncDocument(slide, doc.field, item, content);
      Object.assign(change, info);
    }
    changes.push(change);
  }
  if (imported.size) {
    next.meta ||= {};
    next.meta.ingestedDocuments = [...(next.meta.ingestedDocuments || []), ...imported.values()];
  }

  // No await between the revision check and atomic replacement, including asset copies.
  const deckPath = path.join(deckDir, 'deck.json');
  const tmp = `${deckPath}.${crypto.randomUUID()}.tmp`;
  const serialized = JSON.stringify(next, null, 2);
  assertDeckCurrent(session, JSON.parse(fs.readFileSync(deckPath, 'utf8')));
  if (!fs.lstatSync(assetsDir).isDirectory()) throw new Error('项目素材目录已变化');
  const snapshot = saveSnapshot(deck, '素材智能导入前快照', 'ingest');
  const written = [];
  try {
    for (const [sourceId, { original, src }] of sources) {
      const { filePath } = resolveSessionFile(session, sourceId);
      const dest = path.join(deckDir, original);
      fs.copyFileSync(filePath, dest, fs.constants.COPYFILE_EXCL);
      written.push(dest);
      resolveSessionFile(session, sourceId);
      if (original !== src) {
        const png = path.join(session.cacheDir, `${sourceId}.png`);
        const result = spawnSync('/usr/bin/sips', ['-s', 'format', 'png', dest, '--out', png], { timeout: 20000, stdio: 'ignore' });
        if (result.status !== 0 || fs.statSync(png).size > MAX_FILE_BYTES || !verifiedImageDimensions(fs.readFileSync(png), '.png')) {
          throw new Error('WebP 无法转换为原生 PPTX 兼容图片');
        }
        const compatible = path.join(deckDir, src);
        fs.copyFileSync(png, compatible, fs.constants.COPYFILE_EXCL);
        written.push(compatible);
      }
    }
    fs.writeFileSync(tmp, serialized, { flag: 'wx' });
    assertDeckCurrent(session, JSON.parse(fs.readFileSync(deckPath, 'utf8')));
    fs.renameSync(tmp, deckPath);
  } catch (err) {
    for (const file of [tmp, ...written, path.join(deckDir, 'snapshots', `${snapshot.id}.json`)]) {
      try { fs.rmSync(file, { force: true }); } catch (cleanupError) { console.warn('导入清理失败', cleanupError.message); }
    }
    throw err;
  }
  return { deck: next, snapshot, summary: { mappings: mappings.length, documents: imported.size, assets: written.length, changes } };
}

