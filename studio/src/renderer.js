/* ==========================================================================
   1:1 纯数据驱动幻灯片渲染引擎 (支持 T01~T16 及导入页 + 字符级均匀分布)
   - SVG idPrefix 隔离：彻底解决缩略图 <marker> 箭头与 T10 <linearGradient> 视角锥丢失
   - T09 闭环矢量渲染：图例项 ↔ 矢量对象样式实时联动 + 选中顶点手柄/中点插点/橡皮筋预览
   ========================================================================== */

import { applyElementOverridesIn, applyTextStyleToNode, PT_TO_PX as pxPerPt } from './element-style.js';

const measureCtx = globalThis.document?.createElement('canvas').getContext('2d');

export function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

import { editorialMode, siteLayout, siteImage } from './editorial.mjs';
import { pictureSpread, additionalFooter } from './photo-layout.mjs';
import { projectSlide } from './deck-model.mjs';
export { resolveDeckTextVariables as resolveDeckVariablesInText } from './deck-model.mjs';

// These measurements also drive native export. Keep the geometry independent of
// the browser, including when the workbench is rendering a scaled thumbnail.
const widthPt = 1920 / pxPerPt / 100;
const heightPt = 1080 / pxPerPt / 100;

function emWidth(c) {
  if (c.codePointAt(0) >= 0x2e80) return 1;
  if (/[iljtI.,:;'!| ]/.test(c)) return 0.32;
  if (/[mwMW@%&]/.test(c)) return 0.92;
  if (/[A-Z]/.test(c)) return 0.71;
  if (/[fr()/-]/.test(c)) return 0.4;
  return 0.58;
}

function textWidth(text, pt, bold = false) {
  return Array.from(String(text ?? '')).reduce((w, c) =>
    w + emWidth(c) * pt * (bold ? 1.045 : 1), 0);
}

export function englishFooter(value) {
  const text = String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
  // Measure the upper-case line first, then allocate the remaining space to
  // tracking. A long project name loses tracking before losing type size.
  const sizePt = Math.min(9.5, 910 / Math.max(1, textWidth(text, 1)));
  const letterSpc = Math.max(0, Math.min(6.4, (890 - textWidth(text, sizePt) * pxPerPt) /
    Math.max(1, Array.from(text).length)));
  return { text, sizePt, letterSpc };
}

function rowsFor(text, width, pt, bold) {
  // Preserve hard breaks, reserve a word boundary for Latin text, and allow
  // CJK text to break between characters. Leave room for font substitution.
  const limit = width * widthPt * 0.94;
  let lines = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    lines++;
    let used = 0;
    for (const word of line.match(/[\x21-\x7e]+|./gu) || []) {
      const w = textWidth(word, pt, bold);
      if (used && used + w > limit) {
        lines++;
        used = 0;
      }
      used += w;
      if (used > limit) {
        const extra = Math.ceil(used / limit) - 1;
        lines += extra;
        used -= extra * limit;
      }
    }
  }
  return lines;
}

export function englishSiteLayout(d) {
  if (d.rightMode === 'table-image' || d.rightMode === 'atlas') return null;
  const points = Array.isArray(d.points) ? d.points : [];
  const index = points.length && points.every(p => Array.isArray(p?.items));
  if (points.some(p => !p || (!index && Array.isArray(p.items)))) return null;
  const metrics = Array.isArray(d.kpis) ? d.kpis.slice(0, 4) : [];
  const boxes = siteLayout({ ...d, points, kpis:metrics });
  const find = key => boxes.find(b => b.bindKey === key);
  const caption = find('mapCaption');
  caption.sizePt = Math.min(11.5, 11.5 * 2 / rowsFor(caption.text, caption.w, 11.5));
  if (rowsFor(caption.text, caption.w, caption.sizePt) > 1) {
    caption.y = 87.85;
    caption.h = 4.65;
  }
  const title = find('sectionTitle');
  const [first, ...rest] = String(title.text || '').split(/\r?\n/);
  title.sizePt = Math.min(21, (title.w * widthPt - 18) / Math.max(1, textWidth(first, 1, true)));
  const secondary = rest.join(' ').trim();
  if (secondary) {
    const sizePt = Math.min(11.5, (title.w * widthPt - secondary.length) / Math.max(1, textWidth(secondary, 1)));
    title.paras = [{ text:first }, { text:secondary, sizePt:Math.max(1, sizePt), bold:false, letterSpc:1 }];
    title.h += 2.7;
  }
  const rule = boxes.find(b => b.rule && b.x > 60);
  rule.y = title.y + title.h + 1.2;
  if (index) {
    // The programme key has its own group spacing. Fit it below both title lines.
    const factor = (92 - rule.y) / (92 - 22.1);
    for (const b of boxes) if (b !== rule && b.x > 60 && b.y > 22.1) {
      b.y = rule.y + (b.y - 22.1) * factor;
      b.h *= factor;
    }
    return boxes;
  }

  const dividers = boxes.filter(b => b.rule && b.h > b.w);
  const firstRow = rule.y + 1.7;
  const rowPitch = secondary ? 8.55 : 9.4;
  for (let i = 0; i < metrics.length; i++) {
    const val = find('kpis.' + i + '.val'), lbl = find('kpis.' + i + '.lbl');
    const y = firstRow + Math.floor(i / 2) * rowPitch;
    dividers[i].y = y + 0.65;
    val.y = y;
    val.sizePt = Math.min(21, 216 / Math.max(1, textWidth(val.text, 1, true)));
    lbl.y = y + 4.6;
    lbl.sizePt = Math.min(11, 224 / Math.max(1, textWidth(lbl.text, 1)));
  }
  const notesY = firstRow + Math.ceil(metrics.length / 2) * rowPitch + 0.75;
  const content = boxes.filter(b => b === rule || b.x < 60 || dividers.includes(b) ||
    b.bindKey === 'siteTag' || b === title || b.bindKey?.startsWith('kpis.'));
  const available = 92 - notesY;
  // Compute the heights together. A wrapped heading pushes its own paragraph
  // down and the next separator moves with it. Never fix the rows by index.
  const notes = points.slice(0, 3);
  const measure = scale => notes.map(p => {
    const size = (pt) => Math.floor(pt * scale * 10) / 10;
    const hd = size(15.5), bd = size(13.5), label = size(11);
    const firstLine = hd * 1.55 / heightPt;
    const h = rowsFor(p.hd, 31.2, hd, true) * firstLine;
    const b = rowsFor(p.bd, 31.2, bd, false) * bd * 1.54 / heightPt;
    const l = p.label ? rowsFor(p.label, 31.2, label, false) * label * 1.52 / heightPt : 0;
    return { hd, bd, label, h, b, l, firstLine, total:h + b + l + (l ? 1.05 : 0.5) };
  });
  let rows, gap;
  for (let scale = 100; scale >= 50; scale -= 2) {
    rows = measure(scale / 100);
    gap = (available - rows.reduce((sum, row) => sum + row.total, 0)) / Math.max(1, rows.length);
    if (gap >= 2) break;
  }
  gap = Math.min(5, Math.max(0, gap));
  let y = notesY;
  rows.forEach((r, i) => {
    const key = 'points.' + i;
    const add = (suffix, sizePt, h, tone, bold = false) => {
      content.push({ ...find(key + suffix), y, h, sizePt, tone, bold });
      y += h;
    };
    content.push({ rule:true, x:63.2, y, w:34.8, h:0.09, alpha:38 });
    y += gap * 0.45;
    content.push({ x:63.2, y, w:3.1, h:r.firstLine,
      text:String(i + 1).padStart(2, '0'), sizePt:r.hd, tone:'primary', letterSpc:1 });
    add('.hd', r.hd, r.h, 'text', true);
    y += 0.5;
    add('.bd', r.bd, r.b, 'textSec');
    if (r.l) {
      y += 0.55;
      add('.label', r.label, r.l, 'textBody');
    }
    y += gap * 0.55;
  });
  return content;
}

export function applyDistChars(el) {
  if (el.closest && el.closest('.lang-en')) {
    el.style.letterSpacing = '';
    el.style.marginRight = '';
    return;
  }
  const raw = (el.textContent || '').trim();
  if (!raw || raw.length < 2) {
    el.style.letterSpacing = '0px';
    el.style.marginRight = '0px';
    return;
  }
  const cs = getComputedStyle(el);
  const boxW = el.clientWidth || parseFloat(cs.width);
  if (!boxW || boxW < 10) return;

  const text = cs.textTransform === 'uppercase' ? raw.toUpperCase() : raw;
  measureCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const natW = measureCtx.measureText(text).width;
  const gaps = Array.from(text).length - 1;
  if (gaps <= 0) return;

  if (natW >= boxW - 1) {
    el.style.letterSpacing = '0px';
    el.style.marginRight = '0px';
  } else {
    const ls = (boxW - natW) / gaps;
    el.style.letterSpacing = `${ls.toFixed(2)}px`;
    el.style.marginRight = `-${ls.toFixed(2)}px`;
  }
}

export function syncDistributedIn(root) {
  if (!root) return;
  root.querySelectorAll('.dist-chars').forEach(applyDistChars);
}

// 兼容旧 deck.json：确保 T09 的 legendLines 和 vectors 都有稳定 id 并完成 legendId 绑定
export function ensureT09ClosedLoop(d) {
  if (!d) return;
  if (!Array.isArray(d.legendLines)) d.legendLines = [];
  if (!Array.isArray(d.vectors)) d.vectors = [];
  d.legendLines.forEach((lg, idx) => {
    if (!lg.id) lg.id = `lg-auto-${idx}-${Math.abs(hashStr(lg.label || String(idx)))}`;
    if (lg.visible === undefined) lg.visible = true;
    if (!lg.kind) lg.kind = 'line';
    if (!lg.color) lg.color = '#F79646';
    if (lg.width == null) lg.width = lg.kind === 'zone' ? 2.5 : 4.5;
    if (!lg.dash) lg.dash = 'solid';
    if (lg.fillAlpha == null) lg.fillAlpha = 34;
  });
  d.vectors.forEach((v, idx) => {
    if (!v.id) v.id = `vec-auto-${idx}-${Math.abs(hashStr(JSON.stringify(v.points || idx)))}`;
    if (!v.legendId && d.legendLines.length) {
      const vc = String(v.color || '').toLowerCase();
      const vk = v.kind || 'line';
      const exact = d.legendLines.find((lg) => lg.kind === vk && String(lg.color || '').toLowerCase() === vc);
      const kindMatch = exact || d.legendLines.find((lg) => lg.kind === vk);
      if (kindMatch) v.legendId = kindMatch.id;
    }
  });
}

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return h;
}

export function resolveT09VectorStyle(v, legendLines) {
  const lg = v.legendId && Array.isArray(legendLines)
    ? legendLines.find((item) => item.id === v.legendId)
    : null;
  if (lg && lg.visible === false) return null;
  return {
    legend: lg,
    kind: lg?.kind || v.kind || 'line',
    color: lg?.color || v.color || '#F79646',
    width: lg?.width ?? v.width ?? 4.5,
    dash: lg?.dash || v.dash || 'solid',
    arrow: lg ? !!lg.arrow : !!v.arrow,
    dotStart: lg ? !!lg.dotStart : !!v.dotStart,
    smooth: lg ? !!lg.smooth : !!v.smooth,
    fillAlpha: lg?.fillAlpha ?? v.fillAlpha ?? 32,
  };
}

// Catmull-Rom 转平滑三次贝塞尔 SVG Path（与 export-native-pptx.mjs 数学公式 1:1 完全一致）
function buildSmoothSvgPath(ptsArr, closed = false) {
  const n = ptsArr.length;
  if (n < 2) return '';
  const px = (p) => [p[0] / 100 * 1355, p[1] / 100 * 1080];
  const P = ptsArr.map(px);
  if (n === 2) {
    return `M ${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)} L ${P[1][0].toFixed(1)} ${P[1][1].toFixed(1)}${closed ? ' Z' : ''}`;
  }
  let d = `M ${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)}`;
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const p0 = closed ? P[(i - 1 + n) % n] : P[Math.max(0, i - 1)];
    const p1 = P[i];
    const p2 = P[(i + 1) % n];
    const p3 = closed ? P[(i + 2) % n] : P[Math.min(n - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  if (closed) d += ' Z';
  return d;
}

export function applyFontScalesIn(root, slide) {
  const scales = slide?.data?._fontScale;
  if (!root || !scales) return;
  Object.entries(scales).forEach(([bindKey, factor]) => {
    const f = Number(factor);
    if (!f || Math.abs(f - 1) < 0.01) return;
    const node = root.querySelector(`[data-bind="${CSS.escape(bindKey)}"]`);
    if (!node) return;
    const basePx = Number(node.dataset.baseFs || parseFloat(getComputedStyle(node).fontSize) || 16);
    node.dataset.baseFs = String(basePx);
    node.style.fontSize = `${(basePx * f).toFixed(1)}px`;
  });
}

export function resolveEffectiveBgFocal(d, g) {
  if (d?.useGlobalBgAdjust === false) return d.bgFocal || {};
  return g?.backdropFocal || d?.bgFocal || {};
}

function focalStyle(focal, fit = null) {
  const x = Math.max(0, Math.min(100, Number(focal?.x ?? 50)));
  const y = Math.max(0, Math.min(100, Number(focal?.y ?? 50)));
  const z = Math.max(0.3, Math.min(4.0, Number(focal?.zoom ?? 1)));
  const op = Number(focal?.opacity ?? 100);
  const sat = Number(focal?.saturate ?? 100);
  const br = Number(focal?.brightness ?? 100);
  const ct = Number(focal?.contrast ?? 100);
  const parts = [];
  if (z >= 1) {
    // InDesign / PPT 裁剪外框逻辑：外框不动，图片在画框内层按 (x%, y%) 平移以展示未显示的裁剪外溢区域，绝不露出黑边
    parts.push(`object-position:${x.toFixed(1)}% ${y.toFixed(1)}%`);
    parts.push(`transform-origin:${x.toFixed(1)}% ${y.toFixed(1)}%`);
    if (Math.abs(z - 1) > 0.005) parts.push(`transform:scale(${z.toFixed(3)})`);
  } else {
    parts.push(`object-position:${x.toFixed(1)}% ${y.toFixed(1)}%`);
    parts.push('transform-origin:50% 50%');
    parts.push(`transform:scale(${z.toFixed(3)})`);
  }
  if (fit) parts.push(`object-fit:${fit}`);
  if (op < 99.5) parts.push(`opacity:${(Math.max(0, Math.min(100, op)) / 100).toFixed(2)}`);
  if (Math.abs(sat - 100) > 0.5 || Math.abs(br - 100) > 0.5 || Math.abs(ct - 100) > 0.5) {
    parts.push(`filter:brightness(${br}%) contrast(${ct}%) saturate(${sat}%)`);
  }
  return parts.join(';') + ';';
}

function normalizeTracks(arr, fallback) {
  if (!Array.isArray(arr) || arr.length !== fallback.length) return [...fallback];
  const nums = arr.map((v) => Math.max(10, Number(v) || 0));
  const sum = nums.reduce((a, b) => a + b, 0);
  if (sum <= 0) return [...fallback];
  return nums.map((v) => Number(((v / sum) * 100).toFixed(2)));
}

export function getT11aTrackSpec(count, layout = '', gridCols = null, gridRows = null, colRows = null) {
  const c = Math.max(1, Math.min(8, Number(count) || 1));
  let defCols = [100];
  let defRows = [100];
  let hSpan = [0, 100]; // horizontal divider [leftPct, widthPct]
  let canResizeCols = true;

  if (c === 1) {
    defCols = [100]; defRows = [100]; canResizeCols = false;
  } else if (c === 2) {
    defCols = [50, 50]; defRows = [100];
  } else if (c === 3) {
    defCols = [57, 43]; defRows = [50, 50];
  } else if (c === 4 && layout === '4-hero2') {
    defCols = [36, 28, 36]; defRows = [50, 50];
  } else if (c === 4) {
    defCols = [50, 50]; defRows = [50, 50];
  } else if (c === 5) {
    defCols = [26.4, 36.8, 36.8]; defRows = [42, 58];
  } else if (c === 6) {
    defCols = [33.33, 33.33, 33.34]; defRows = [50, 50];
  } else if (c === 7) {
    defCols = [100]; defRows = [46, 54]; canResizeCols = false;
  } else {
    defCols = [25, 25, 25, 25]; defRows = [50, 50];
  }

  const cols = canResizeCols ? normalizeTracks(gridCols, defCols) : [...defCols];
  const rows = defRows.length > 1 ? normalizeTracks(gridRows, defRows) : [100];
  const isIndependentColGrid = (c === 4 && layout !== '4-hero2');
  const normColRows = isIndependentColGrid
    ? [
        normalizeTracks(Array.isArray(colRows) ? colRows[0] : null, rows),
        normalizeTracks(Array.isArray(colRows) ? colRows[1] : null, rows),
      ]
    : null;

  if (c === 3) hSpan = [cols[0], cols[1]];
  else if (c === 4 && layout === '4-hero2') hSpan = [cols[0] + cols[1], cols[2]];
  else if (c === 5) hSpan = [0, cols[0] + cols[1]];
  else hSpan = [0, 100];

  return { count: c, layout: layout || '', cols, rows, colRows: normColRows, isIndependentColGrid, canResizeCols, canResizeRows: rows.length > 1, hSpan };
}

function cartoucheHtml(pos = 'br', hideScaleBar = false) {
  return `
          <div class="t09-map-cartouche${hideScaleBar ? ' is-north-only' : ''}" data-pos="${escHtml(pos)}">
            <div class="t09-north-unit">
              <svg width="24" height="58" viewBox="0 0 32 84">
                <polygon points="16,2 4,80 16,66" fill="#F2F2F2" stroke="#FFFFFF" stroke-width="1"/>
                <polygon points="16,2 28,80 16,66" fill="#181818" stroke="#D9D9D9" stroke-width="1"/>
              </svg>
              <span class="t09-north-label">N</span>
            </div>
            ${hideScaleBar ? '' : '<div class="t09-scale-unit"><img src="library/logos/scalebar_40m.png" alt="比例尺" /></div>'}
          </div>`;
}

function renderLogoHtml(g) {
  if (!g || g.logoMode === 'none') return '';
  if (g.logoMode === 'topd') {
    return `<div class="logo-topd-text"><span class="cap">T</span><span class="low">errain</span><span class="cap">.O</span><span class="low">rganic</span><span class="cap">.P</span><span class="low">erception</span><span class="cap">.D</span><span class="low">esign</span></div>`;
  }
  if (g.logoMode === 'custom') {
    if (g.customLogo) return `<img src="${escHtml(g.customLogo)}" alt="Custom Logo" />`;
    return `<div class="logo-custom-box">BRAND LOGO SLOT (5.6 : 1)</div>`;
  }
  return `<img src="library/logos/great_landscape_light.png" style="filter:brightness(1.22) contrast(1.08);" alt="Great+Landscape | 大风景集" />`;
}

function headerHtml(titleZh, titleEn, wide = true) {
  return `
    <div class="s-header">
      <div class="s-header-zh ${wide ? 'wide' : ''} dist-chars" data-bind="titleZh">${escHtml(titleZh)}</div>
      <div class="s-header-en dist-chars" data-bind="titleEn">${escHtml(titleEn)}</div>
    </div>`;
}

function footerHtml(deck) {
  const f = deck.meta?.footerEn || '';
  return f ? `<div class="s-footer dist-chars" data-bind-meta="footerEn">${escHtml(f)}</div>` : '';
}

function dashArray(dash) {
  if (dash === 'sysDash') return '16 9';
  if (dash === 'sysDot') return '6 6';
  return '';
}

const toSvgX = (pct) => (pct / 100 * 1355).toFixed(1);
const toSvgY = (pct) => (pct / 100 * 1080).toFixed(1);

function renderT09VectorsSvg(d, {
  idPrefix = 'main-',
  isThumb = false,
  selectedVecId = null,
  activeLegendId = null,
  draftVector = null,
  t09Interact = 'select',
} = {}) {
  const defs = [];
  const elems = [];
  const handles = [];
  const legendLines = d.legendLines || [];
  const vectors = d.vectors || [];

  vectors.forEach((v, idx) => {
    if (v.kind === 'radius' && v.points?.[0]) {
      const cx = toSvgX(v.points[0][0]);
      const cy = toSvgY(v.points[0][1]);
      const rx = ((Number(v.rxPct || 10) / 100) * 1355).toFixed(1);
      const ry = ((Number(v.ryPct || 12) / 100) * 1080).toFixed(1);
      const rClr = v.color || '#0A84FF';
      const rSel = !isThumb && selectedVecId === v.id;
      const rHit = !isThumb && t09Interact === 'select' ? ` data-vec-id="${escHtml(v.id)}" class="t09-vec-hit"` : '';
      if (rSel) {
        elems.push(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#F9D177" stroke-width="8" stroke-opacity="0.55" pointer-events="none"/>`);
      }
      elems.push(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${rClr}" fill-opacity="${Number(v.fillAlpha ?? 0.10).toFixed(2)}" stroke="${rClr}" stroke-width="${(v.width || 3) * 1.2}" stroke-dasharray="14 8"${rHit}/>`);
      elems.push(`<line x1="${(Number(cx) - 10).toFixed(1)}" y1="${cy}" x2="${(Number(cx) + 10).toFixed(1)}" y2="${cy}" stroke="${rClr}" stroke-width="2.5" pointer-events="none"/>`);
      elems.push(`<line x1="${cx}" y1="${(Number(cy) - 10).toFixed(1)}" x2="${cx}" y2="${(Number(cy) + 10).toFixed(1)}" stroke="${rClr}" stroke-width="2.5" pointer-events="none"/>`);
      elems.push(`<circle cx="${cx}" cy="${cy}" r="6" fill="${rClr}" stroke="#FFFFFF" stroke-width="2"${rHit}/>`);
      if (v.label) {
        const rawLy = Number(cy) - Number(ry) - 12;
        const ly = rawLy < 74 ? Math.min(1040, Math.max(76, Number(cy) - Number(ry) + 56)) : rawLy;
        elems.push(`<rect x="${(Number(cx) - 86).toFixed(1)}" y="${(ly - 22).toFixed(1)}" width="172" height="28" rx="14" fill="rgba(14,16,22,0.82)" stroke="${rClr}" stroke-width="1.5" pointer-events="none"/>`);
        elems.push(`<text x="${cx}" y="${(ly - 3).toFixed(1)}" fill="#FFFFFF" font-size="14" font-weight="700" text-anchor="middle" pointer-events="none">${escHtml(v.label)}</text>`);
      }
      return;
    }
    const st = resolveT09VectorStyle(v, legendLines);
    if (!st) return;
    const ptsArr = v.points || [];
    if (!ptsArr.length) return;

    const clr = st.color;
    const sw = (st.width || 4.5) * 1.3;
    const da = dashArray(st.dash);
    const daAttr = da ? ` stroke-dasharray="${da}"` : '';
    const isSel = !isThumb && selectedVecId === v.id;
    const isGroupHl = !isThumb && !selectedVecId && activeLegendId && v.legendId === activeLegendId && t09Interact === 'select';
    const hitAttrs = !isThumb && t09Interact === 'select'
      ? ` data-vec-id="${escHtml(v.id)}" class="t09-vec-hit"`
      : '';

    if (st.kind === 'elevation') {
      const cx = Number(toSvgX(ptsArr[0][0]));
      const cy = Number(toSvgY(ptsArr[0][1]));
      const lbl = String(v.label || '±0.00');
      const boxW = Math.max(58, lbl.length * 9.5 + 16);
      if (isSel || isGroupHl) {
        elems.push(`<circle cx="${cx}" cy="${cy}" r="18" fill="none" stroke="#F9D177" stroke-width="3" stroke-dasharray="5 3" pointer-events="none"/>`);
      }
      elems.push(`<polygon points="${cx},${cy} ${cx - 9},${cy - 13} ${cx + 9},${cy - 13}" fill="${clr}" stroke="#101218" stroke-width="1.4"${hitAttrs}/>`);
      elems.push(`<line x1="${cx - 9}" y1="${cy - 13}" x2="${cx + 12 + boxW}" y2="${cy - 13}" stroke="${clr}" stroke-width="2"${hitAttrs}/>`);
      elems.push(`<rect x="${cx + 11}" y="${cy - 33}" width="${boxW}" height="19" rx="5" fill="rgba(12,14,20,0.86)" stroke="${clr}" stroke-width="1.2"${hitAttrs}/>`);
      elems.push(`<text x="${cx + 11 + boxW / 2}" y="${cy - 19}" fill="#FFFFFF" font-size="12.5" font-weight="700" text-anchor="middle" pointer-events="none">${escHtml(lbl)}</text>`);
      if (!isThumb && t09Interact === 'select') {
        elems.push(`<circle cx="${cx}" cy="${cy - 6}" r="22" fill="transparent"${hitAttrs}/>`);
      }
    } else if (st.kind === 'dot') {
      const sx = toSvgX(ptsArr[0][0]);
      const sy = toSvgY(ptsArr[0][1]);
      if (isSel || isGroupHl) {
        elems.push(`<circle cx="${sx}" cy="${sy}" r="${isSel ? 22 : 19}" fill="none" stroke="#F9D177" stroke-width="${isSel ? 4 : 2.5}" stroke-dasharray="6 4"/>`);
      }
      elems.push(`<circle cx="${sx}" cy="${sy}" r="14" fill="${clr}" fill-opacity="0.92" stroke="#FFFFFF" stroke-width="3"${hitAttrs}/>`);
      if (!isThumb && t09Interact === 'select') {
        elems.push(`<circle cx="${sx}" cy="${sy}" r="24" fill="transparent"${hitAttrs}/>`);
      }
    } else {
      const pts = ptsArr.map((p) => `${toSvgX(p[0])},${toSvgY(p[1])}`).join(' ');
      const useSmooth = !!st.smooth && ptsArr.length >= 3;
      const smoothD = useSmooth ? buildSmoothSvgPath(ptsArr, st.kind === 'zone') : '';
      let markerEnd = '';
      if (st.arrow && st.kind !== 'zone') {
        const mid = `${idPrefix}m-arr-${idx}`;
        defs.push(`<marker id="${mid}" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><polygon points="0,0 8,4 0,8 2,4" fill="${clr}"/></marker>`);
        markerEnd = ` marker-end="url(#${mid})"`;
      }

      if (isSel) {
        if (useSmooth) {
          elems.push(`<path d="${smoothD}" fill="none" stroke="#F9D177" stroke-width="${sw + 8}" stroke-opacity="0.52" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`);
        } else if (st.kind === 'zone') {
          elems.push(`<polygon points="${pts}" fill="none" stroke="#F9D177" stroke-width="${sw + 7}" stroke-opacity="0.55" pointer-events="none"/>`);
        } else {
          elems.push(`<polyline points="${pts}" fill="none" stroke="#F9D177" stroke-width="${sw + 9}" stroke-opacity="0.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`);
        }
      } else if (isGroupHl) {
        if (useSmooth) {
          elems.push(`<path d="${smoothD}" fill="none" stroke="#FFFFFF" stroke-width="${sw + 5}" stroke-opacity="0.32" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`);
        } else if (st.kind === 'zone') {
          elems.push(`<polygon points="${pts}" fill="none" stroke="#FFFFFF" stroke-width="${sw + 4}" stroke-opacity="0.35" pointer-events="none"/>`);
        } else {
          elems.push(`<polyline points="${pts}" fill="none" stroke="#FFFFFF" stroke-width="${sw + 5}" stroke-opacity="0.32" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`);
        }
      }

      if (st.kind === 'zone') {
        const op = ((st.fillAlpha ?? 32) / 100).toFixed(2);
        if (useSmooth) {
          elems.push(`<path d="${smoothD}" fill="${clr}" fill-opacity="${op}" stroke="${clr}" stroke-width="${sw}"${daAttr}${hitAttrs}/>`);
        } else {
          elems.push(`<polygon points="${pts}" fill="${clr}" fill-opacity="${op}" stroke="${clr}" stroke-width="${sw}"${daAttr}${hitAttrs}/>`);
        }
      } else {
        if (!isThumb && t09Interact === 'select') {
          if (useSmooth) {
            elems.push(`<path d="${smoothD}" fill="none" stroke="transparent" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"${hitAttrs}/>`);
          } else {
            elems.push(`<polyline points="${pts}" fill="none" stroke="transparent" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"${hitAttrs}/>`);
          }
        }
        if (useSmooth) {
          elems.push(`<path d="${smoothD}" fill="none" stroke="${clr}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${daAttr}${markerEnd}${hitAttrs}/>`);
        } else {
          elems.push(`<polyline points="${pts}" fill="none" stroke="${clr}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${daAttr}${markerEnd}${hitAttrs}/>`);
        }
        if (st.dotStart && ptsArr[0]) {
          elems.push(`<circle cx="${toSvgX(ptsArr[0][0])}" cy="${toSvgY(ptsArr[0][1])}" r="9" fill="${clr}" pointer-events="none"/>`);
        }
      }

      // 选中时渲染：可拖拽顶点手柄 + 边中点加点手柄
      if (isSel) {
        const segCount = st.kind === 'zone' ? ptsArr.length : ptsArr.length - 1;
        for (let si = 0; si < segCount; si++) {
          const p1 = ptsArr[si];
          const p2 = ptsArr[(si + 1) % ptsArr.length];
          const mx = toSvgX((p1[0] + p2[0]) / 2);
          const my = toSvgY((p1[1] + p2[1]) / 2);
          handles.push(`<circle class="t09-v-mid" data-vec-id="${escHtml(v.id)}" data-seg-idx="${si}" cx="${mx}" cy="${my}" r="7" fill="rgba(18,20,24,0.82)" stroke="#F9D177" stroke-width="2"><title>点击插入新顶点</title></circle>`);
        }
        ptsArr.forEach((p, pi) => {
          handles.push(`<circle class="t09-v-handle" data-vec-id="${escHtml(v.id)}" data-pt-idx="${pi}" cx="${toSvgX(p[0])}" cy="${toSvgY(p[1])}" r="9" fill="#FFFFFF" stroke="#F9D177" stroke-width="3"><title>拖动调整顶点（右键删除顶点）</title></circle>`);
        });
      }
    }

    if (v.label && ptsArr.length) {
      const cx = (ptsArr.reduce((a, p) => a + p[0], 0) / ptsArr.length / 100 * 1355).toFixed(1);
      const cyVal = ptsArr.reduce((a, p) => a + p[1], 0) / ptsArr.length / 100 * 1080 + (st.kind === 'dot' ? -24 : 0);
      elems.push(`<text x="${cx}" y="${cyVal.toFixed(1)}" text-anchor="middle" fill="#FFFF00" stroke="#000000" stroke-width="4" paint-order="stroke" font-size="24" font-weight="700" pointer-events="none">${escHtml(v.label)}</text>`);
    }
  });

  // 绘制中草稿层（含已落顶点 + 实时橡皮筋动态预览容器，mousemove 时直接更新，零卡顿）
  let draftHtml = '';
  if (!isThumb && draftVector && draftVector.points?.length) {
    const clr = draftVector.color || '#F79646';
    const sw = (draftVector.width || 4.5) * 1.3;
    const da = dashArray(draftVector.dash);
    const daAttr = da ? ` stroke-dasharray="${da}"` : '';
    const ptsArr = draftVector.points;
    const pts = ptsArr.map((p) => `${toSvgX(p[0])},${toSvgY(p[1])}`).join(' ');
    let dMarker = '';
    if (draftVector.arrow && draftVector.kind !== 'zone') {
      const mid = `${idPrefix}m-arr-draft`;
      defs.push(`<marker id="${mid}" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><polygon points="0,0 8,4 0,8 2,4" fill="${clr}"/></marker>`);
      dMarker = ` marker-end="url(#${mid})"`;
    }
    const confirmed = ptsArr.length >= 2
      ? (draftVector.kind === 'zone'
        ? `<polygon data-draft-body points="${pts}" fill="${clr}" fill-opacity="${((draftVector.fillAlpha ?? 32) / 100).toFixed(2)}" stroke="${clr}" stroke-width="${sw}"${daAttr}/>`
        : `<polyline data-draft-body points="${pts}" fill="none" stroke="${clr}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${daAttr}${dMarker}/>`)
      : '';
    const closeRing = draftVector.kind === 'zone' && ptsArr.length >= 3
      ? `<circle class="t09-close-ring" data-draft-close cx="${toSvgX(ptsArr[0][0])}" cy="${toSvgY(ptsArr[0][1])}" r="16" fill="rgba(249,209,119,0.22)" stroke="#F9D177" stroke-width="2.5" stroke-dasharray="5 3"/>`
      : '';
    const dots = ptsArr.map((p, i) =>
      `<circle cx="${toSvgX(p[0])}" cy="${toSvgY(p[1])}" r="${i === 0 ? 8 : 6.5}" fill="${i === 0 ? '#F9D177' : '#FFFFFF'}" stroke="${clr}" stroke-width="2.5"/>`
    ).join('');
    draftHtml = `
      <g class="t09-draft-layer" pointer-events="none">
        ${confirmed}
        <line data-rubber-line x1="0" y1="0" x2="0" y2="0" stroke="${clr}" stroke-width="${Math.max(3, sw * 0.85)}" stroke-dasharray="10 7" stroke-opacity="0.88" visibility="hidden"/>
        <line data-rubber-close x1="0" y1="0" x2="0" y2="0" stroke="#F9D177" stroke-width="2.5" stroke-dasharray="6 6" stroke-opacity="0.72" visibility="hidden"/>
        <circle data-rubber-cursor cx="0" cy="0" r="6" fill="#F9D177" stroke="#000" stroke-width="2" visibility="hidden"/>
        ${closeRing}
        ${dots}
      </g>`;
  } else if (!isThumb && t09Interact === 'draw') {
    draftHtml = `
      <g class="t09-draft-layer" pointer-events="none">
        <circle data-rubber-cursor cx="0" cy="0" r="7" fill="#F9D177" stroke="#000" stroke-width="2" visibility="hidden"/>
      </g>`;
  }

  return `<defs>${defs.join('')}</defs>${elems.join('')}${handles.join('')}${draftHtml}`;
}

function renderEngTableHtml(rows, tableKey) {
  if (!rows || !rows.length) return '';
  const head = rows[0];
  const body = rows.slice(1);
  return `
    <table class="eng-table" data-table-key="${tableKey}">
      <thead><tr>${head.map((c, ci) => `<th data-cell="${tableKey}:0:${ci}">${escHtml(c)}</th>`).join('')}</tr></thead>
      <tbody>
        ${body.map((r, ri) => {
          const rIdx = ri + 1;
          const isTotal = rIdx === rows.length - 1 && /合计|总计|小计/.test(String(r[0] || '') + String(r[1] || ''));
          const isSec = !isTotal && /^[一二三四五六七八九十]$/.test(String(r[0] || '').trim());
          const cls = isTotal ? 'total' : (isSec ? 'sec' : '');
          return `<tr class="${cls}">${r.map((c, ci) => {
            const al = ci === 1 ? 'l' : (/^[\d,.-]+$/.test(String(c || '').trim()) ? 'r' : '');
            return `<td class="${al}" data-cell="${tableKey}:${rIdx}:${ci}">${escHtml(c)}</td>`;
          }).join('')}</tr>`;
        }).join('')}
      </tbody>
    </table>`;
}

export function renderSlideElement(slide, deck, opts = {}) {
  const {
    active = false,
    isThumb = false,
    renderMode = 'edit',
    idPrefix = 'main-',
    selectedImgPath = null,
    t09Interact = 'select',
    t09SelectedVecId = null,
    t09ActiveLegendId = null,
    t10Interact = 'pan',
    draftVector = null,
    annTool = 'none',
    selectedAnnId = null,
  } = opts;
  const isEdit = !isThumb && renderMode === 'edit';
  const nonEdit = !isEdit;
  if (slide.type === 'T09' && slide.data) ensureT09ClosedLoop(slide.data);
  const d = projectSlide(slide,deck).data;
  const g = deck.global || {};
  const el = document.createElement('section');
  const isEnPrimary = deck?.meta?.lang === 'en';
  el.className = `slide${active ? ' active' : ''}${slide.hidden ? ' is-hidden-slide' : ''}${isEnPrimary ? ' lang-en' : ''}`;
  const editorial = editorialMode(deck);
  if (editorial) el.classList.add('editorial');
  if (isEnPrimary) {
    const footer = englishFooter(deck.meta.footerEn);
    el.style.setProperty('--footer-tracking', footer.letterSpc + 'px');
    el.style.setProperty('--footer-size', footer.sizePt * pxPerPt + 'px');
  }
  el.dataset.id = slide.id;
  el.dataset.type = slide.type;

  const imgCls = (p) => (!isThumb && selectedImgPath === p ? 'img-selected' : '');
  const withFooter = editorial && deck.meta.footerAll === true && !!deck.meta.footerEn;
  const spread = editorial && pictureSpread(slide.type,d,withFooter);
  if (spread) {
    const pos = b => `position:absolute;left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%`;
    const img = spread.image;
    const focalKey = img.imgKey==='mapImg' ? 'mapFocal' : 'items.0.focal';
    const shade = spread.stops.map(s=>`rgba(6,9,8,${s.alpha/100}) ${s.pos}%`).join(',');
    el.style.background = '#'+spread.background;
    el.classList.add('picture-spread');
    el.innerHTML = `<div class="crop-box" style="${pos(img)}">
      <img src="${escHtml(img.src)}" style="${focalStyle(img.focal,img.fit)}" class="${imgCls(img.imgKey)}" data-img-path="${img.imgKey}" data-focal-path="${focalKey}" data-slot-label="主图" />
      </div>` +
      (shade ? `<div aria-hidden="true" class="photo-shade" style="position:absolute;inset:0;pointer-events:none;background:linear-gradient(to bottom,${shade})"></div>` : '') +
      spread.rules.map(b=>`<div aria-hidden="true" style="${pos(b)};background:#${b.fill};pointer-events:none"></div>`).join('') +
      spread.fields.map(b=>`<div class="site-field" data-bind="${b.bindKey}" style="${pos(b)};font-size:${b.sizePt*1.283}px;letter-spacing:${b.letterSpc}px;font-weight:${b.bold?700:400};color:#${b.color}">${escHtml(b.text)}</div>`).join('');
  } else switch (slide.type) {
    case 'T01': {
      const layout = d.layout || 'classic';
      const bgAdj = resolveEffectiveBgFocal(d, g);
      el.classList.add(`t01-layout-${layout}`);
      el.innerHTML = `
        <div class="t01-bg-wrap">
          <img src="${escHtml(d.bg || g.backdropCover)}" alt="封面底图" style="${focalStyle(bgAdj)}" class="${imgCls('bg')}" data-img-path="bg" data-focal-path="bgFocal" data-slot-label="封面底图" />
        </div>
        <div class="t01-mask-top"></div><div class="t01-mask-bottom"></div>
        <div class="t01-wing l1"></div><div class="t01-wing l2"></div>
        <div class="t01-wing r1"></div><div class="t01-wing r2"></div>
        <div class="t01-v-axis"></div>
        <div class="t01-title-block">
          <div class="t01-title-line ${layout === 'classic' ? 'dist-chars' : ''}" data-bind="titleLine1">${escHtml(d.titleLine1)}</div>
          <div class="t01-title-line ${layout === 'classic' ? 'dist-chars' : ''}" data-bind="titleLine2">${escHtml(d.titleLine2)}</div>
        </div>
        <div class="t01-subtitle-en ${layout === 'classic' ? 'dist-chars' : ''}" data-bind="subtitleEn">${escHtml(d.subtitleEn)}</div>
        <div class="t01-gold-rule"></div>
        <div class="logo-slot t01-logo">${renderLogoHtml(g)}</div>`;
      break;
    }

    case 'T02': {
      const bgAdj = resolveEffectiveBgFocal(d, g);
      el.innerHTML = `
        <div class="t02-bg-wrap">
          <img class="t02-bg-img ${imgCls('bg')}" src="${escHtml(d.bg || g.backdropDivider)}" style="${focalStyle(bgAdj)}" alt="目录底图" data-img-path="bg" data-focal-path="bgFocal" data-slot-label="目录底图" />
        </div>
        <div class="t02-mask"></div><div class="t02-mask-bottom"></div>
        <div class="t02-head">
          <div class="t02-head-zh dist-chars" data-bind="titleZh">${escHtml(d.titleZh || '目录')}</div>
          <div class="t02-head-en dist-chars" data-bind="titleEn">${escHtml(d.titleEn || 'CONTENT')}</div>
        </div>
        <div class="t02-grid">
          ${(d.items || []).map((it, i) => `
            <div class="t02-item">
              <div class="t02-num" data-bind="items.${i}.num">${escHtml(it.num)}</div>
              <div class="t02-name dist-chars" data-bind="items.${i}.name">${escHtml(it.name)}</div>
              <div class="t02-en dist-chars" data-bind="items.${i}.en">${escHtml(it.en)}</div>
            </div>`).join('')}
        </div>
        ${footerHtml(deck)}`;
      break;
    }

    case 'T03': {
      const bgAdj = resolveEffectiveBgFocal(d, g);
      el.innerHTML = `
        <div class="t03-bg-wrap">
          <img class="t03-bg-img ${imgCls('bg')}" src="${escHtml(d.bg || g.backdropDivider)}" style="${focalStyle(bgAdj)}" alt="章节底图" data-img-path="bg" data-focal-path="bgFocal" data-slot-label="章节底图" />
        </div>
        <div class="t03-mask-top"></div><div class="t03-mask-bottom"></div>
        <div class="t03-badge" data-bind="badge">${escHtml(d.badge || '壹')}</div>
        <div class="t03-title dist-chars" data-bind="titleZh">${escHtml(d.titleZh)}</div>
        <div class="t03-line"></div>
        <div class="t03-en dist-chars" data-bind="subtitleEn">${escHtml(d.subtitleEn)}</div>
        ${footerHtml(deck)}`;
      break;
    }

    case 'T04': {
      const bgAdj = resolveEffectiveBgFocal(d, g);
      el.innerHTML = `
        <div class="t04-bg-wrap">
          <img class="t04-bg-img ${imgCls('bg')}" src="${escHtml(d.bg || g.backdropDivider)}" style="${focalStyle(bgAdj)}" alt="分区横幅" data-img-path="bg" data-focal-path="bgFocal" data-slot-label="分区横幅" />
        </div>
        <div class="t04-mask-top"></div><div class="t04-mask-bottom"></div>
        <div class="t04-title dist-chars" data-bind="titleZh">${escHtml(d.titleZh)}</div>
        <div class="t04-line"></div>
        <div class="t04-en dist-chars" data-bind="subtitleEn">${escHtml(d.subtitleEn)}</div>
        ${footerHtml(deck)}`;
      break;
    }

    case 'T05A':
      el.innerHTML = `
        ${headerHtml(d.titleZh || '会议纪要', d.titleEn || 'MEETING MINUTES', true)}
        <div class="t05a-col-left">
          <div class="t05a-session-title" data-bind="leftSession">${escHtml(d.leftSession)}</div>
          ${(d.leftItems || []).map((it, i) => `<div><div class="t05a-item" data-bind="leftItems.${i}.q">${escHtml(it.q)}</div><div class="t05a-reply" data-bind="leftItems.${i}.a">${escHtml(it.a)}</div></div>`).join('')}
        </div>
        <div class="t05a-col-right">
          <div class="t05a-session-title" data-bind="rightSession">${escHtml(d.rightSession)}</div>
          ${(d.rightItems || []).map((it, i) => `<div><div class="t05a-item" data-bind="rightItems.${i}.q">${escHtml(it.q)}</div><div class="t05a-reply" data-bind="rightItems.${i}.a">${escHtml(it.a)}</div></div>`).join('')}
        </div>
        ${footerHtml(deck)}`;
      break;

    case 'T05B':
      el.innerHTML = `
        ${headerHtml(d.titleZh || '会议纪要', d.titleEn || 'REVIEW CLOSURE', true)}
        <div class="t05b-batch" data-bind="batchLabel">${escHtml(d.batchLabel)}</div>
        <div class="t05b-board">
          ${(d.cards || []).slice(0, 6).map((c, i) => `
            <div class="t05b-card">
              <div class="t05b-q" data-bind="cards.${i}.q">${escHtml(c.q)}</div>
              <div class="t05b-a" data-bind="cards.${i}.a">${escHtml(c.a)}</div>
              <div class="t05b-pair">
                <div class="crop-box"><img src="${escHtml(c.before)}" style="${focalStyle(c.beforeFocal)}" alt="修改前" class="${imgCls(`cards.${i}.before`)}" data-img-path="cards.${i}.before" data-focal-path="cards.${i}.beforeFocal" data-slot-label="意见${i + 1}修改前" /></div>
                <div class="crop-box"><img src="${escHtml(c.after)}" style="${focalStyle(c.afterFocal)}" alt="调整后" class="${imgCls(`cards.${i}.after`)}" data-img-path="cards.${i}.after" data-focal-path="cards.${i}.afterFocal" data-slot-label="意见${i + 1}调整后" /></div>
              </div>
              <div class="t05b-pair-cap"><span>修改前</span><span>调整后</span></div>
            </div>`).join('')}
        </div>
        ${footerHtml(deck)}`;
      break;

    case 'T06':
      if (d.orientation === 'vertical') el.classList.add('t06-vertical');
      el.innerHTML = `
        ${headerHtml(d.titleZh || '设计调整对比', d.titleEn || 'DESIGN REVISION COMPARISON', true)}
        <div class="t06-col left">
          <div class="t06-cap" data-bind="left.cap">${escHtml(d.left?.cap)}</div>
          <div class="crop-box t06-img-wrap"><img src="${escHtml(d.left?.img)}" style="${focalStyle(d.left?.focal)}" class="${imgCls('left.img')}" data-img-path="left.img" data-focal-path="left.focal" data-slot-label="修改前方案图" /></div>
          <div class="t06-note" data-bind="left.note">${escHtml(d.left?.note)}</div>
        </div>
        <div class="t06-col right">
          <div class="t06-cap" data-bind="right.cap">${escHtml(d.right?.cap)}</div>
          <div class="crop-box t06-img-wrap"><img src="${escHtml(d.right?.img)}" style="${focalStyle(d.right?.focal)}" class="${imgCls('right.img')}" data-img-path="right.img" data-focal-path="right.focal" data-slot-label="调整后方案图" /></div>
          <div class="t06-note" data-bind="right.note">${escHtml(d.right?.note)}</div>
        </div>
        ${footerHtml(deck)}`;
      break;

    case 'T07A':
      el.innerHTML = `
        ${headerHtml(d.titleZh || '景观理念', d.titleEn || 'PROJECT INTERPRETATION', true)}
        <div class="crop-box t07a-bg-wrap"><img src="${escHtml(d.bg)}" style="${focalStyle(d.bgFocal)}" class="${imgCls('bg')}" data-img-path="bg" data-focal-path="bgFocal" data-slot-label="意境海报底图" /></div>
        <div class="t07a-mask-l"></div><div class="t07a-mask-r"></div><div class="t07a-mask-b"></div>
        <div class="t07a-hero-title dist-chars" data-bind="heroTitle">${escHtml(d.heroTitle)}</div>
        <div class="t07a-hero-sub dist-chars" data-bind="heroSub">${editorial ? escHtml(d.heroSub).replace(/(　　)([\u3400-\u9fff].*)$/, '$1<small>$2</small>') : escHtml(d.heroSub)}</div>
        <div class="t07a-rule-l"></div><div class="t07a-rule-r"></div>
        <div class="t07a-hero-en dist-chars" data-bind="heroEn">${escHtml(d.heroEn)}</div>
        ${footerHtml(deck)}`;
      break;

    case 'T07B':
      el.innerHTML = `
        ${headerHtml(d.titleZh || '元素提炼', d.titleEn || 'PROJECT INTERPRETATION', true)}
        <div class="t07b-grid">
          ${(d.cards || []).slice(0, 4).map((c, i) => `
            <div class="t07b-card">
              <div class="crop-box t07b-img-wrap"><img src="${escHtml(c.img)}" style="${focalStyle(c.focal)}" class="${imgCls(`cards.${i}.img`)}" data-img-path="cards.${i}.img" data-focal-path="cards.${i}.focal" data-slot-label="文化基因${i + 1}" /></div>
              <div class="t07b-kw" data-bind="cards.${i}.kw">${escHtml(c.kw)}</div>
              <div class="t07b-desc dist-chars" data-bind="cards.${i}.desc">${escHtml(c.desc)}</div>
            </div>`).join('')}
        </div>
        ${footerHtml(deck)}`;
      break;

    case 'T08':
      el.innerHTML = `
        ${headerHtml(d.titleZh || '客群分析', d.titleEn || 'PROJECT INTERPRETATION', true)}
        <div class="t08-left">
          ${(d.pillars || []).slice(0, 3).map((p, i) => `
            <div class="t08-pillar">
              <div class="t08-pillar-hd" data-bind="pillars.${i}.hd">${escHtml(p.hd)}</div>
              <div class="t08-pillar-bd" data-bind="pillars.${i}.bd">${escHtml(p.bd)}</div>
            </div>`).join('')}
        </div>
        <div class="t08-gallery">
          ${(d.gallery || []).slice(0, 6).map((gi, i) => `
            <div class="t08-cell crop-box">
              <img src="${escHtml(gi.img)}" style="${focalStyle(gi.focal)}" class="${imgCls(`gallery.${i}.img`)}" data-img-path="gallery.${i}.img" data-focal-path="gallery.${i}.focal" data-slot-label="意向图${i + 1}" />
              <div class="t08-bar" data-bind="gallery.${i}.label">${escHtml(gi.label)}</div>
            </div>`).join('')}
        </div>`;
      break;

    case 'T09': {
      if (d.dim) el.classList.add('t09-dimmed');
      const isPlan = d.mode === 'plan';
      if (isEnPrimary && isPlan && d.pins?.some(p => String(p.label).includes('\n'))) el.classList.add('bilingual-key');
      const pinThemeCls = d.pinTheme === 'light' ? ' is-pin-light' : (d.pinTheme === 'dark' ? ' is-pin-dark' : '');
      const legendHtml = isPlan
        ? (d.pins || []).map((pin, i) => `
            <div class="t09-legend-item">
              <span class="t09-badge${pinThemeCls}">${pin.num ?? i + 1}</span>
              <span data-bind="pins.${i}.label">${escHtml(pin.label)}</span>
            </div>`).join('')
        : (d.legendLines || []).filter((lg) => !nonEdit || lg.visible !== false).map((lg, i) => {
            const realIdx = (d.legendLines || []).indexOf(lg);
            const swatch = lg.kind === 'zone'
              ? `<rect x="4" y="2" width="44" height="12" rx="2" fill="${lg.color}" fill-opacity="${((lg.fillAlpha ?? 45) / 100).toFixed(2)}" stroke="${lg.color}" stroke-width="1.5"/>`
              : (lg.kind === 'elevation'
                ? `<polygon points="14,13 8,4 20,4" fill="${lg.color}"/><line x1="8" y1="4" x2="46" y2="4" stroke="${lg.color}" stroke-width="1.8"/><text x="33" y="13" fill="${lg.color}" font-size="9" font-weight="700" text-anchor="middle">±0.00</text>`
                : (lg.kind === 'dot'
                  ? `<circle cx="26" cy="8" r="6" fill="${lg.color}" stroke="#FFFFFF" stroke-width="1.8"/>`
                  : `<line x1="2" y1="8" x2="${lg.arrow ? 42 : 50}" y2="8" stroke="${lg.color}" stroke-width="${Math.min(6, lg.width || 4)}" ${dashArray(lg.dash) ? `stroke-dasharray="8 4"` : ''}/>${lg.arrow ? `<polygon points="40,3 51,8 40,13" fill="${lg.color}"/>` : ''}`));
            const isAct = isEdit && t09ActiveLegendId === lg.id;
            const hidCls = lg.visible === false ? ' is-hidden-legend' : '';
            return `<div class="t09-legend-item${isEdit ? ' t09-legend-pickable' : ''}${isAct ? ' is-active' : ''}${hidCls}" data-legend-id="${escHtml(lg.id)}"${isEdit ? ' title="点击选为当前绘图图例；双击文字改名"' : ''}><svg class="t09-line-swatch" viewBox="0 0 52 16">${swatch}</svg><span data-bind="legendLines.${realIdx}.label">${escHtml(lg.label)}</span></div>`;
          }).join('');

      const activeLg = (d.legendLines || []).find((l) => l.id === t09ActiveLegendId) || d.legendLines?.[0];
      const wrapCls = isEdit
        ? (t09Interact === 'pin' ? 'interactive-pin' : (t09Interact === 'draw' ? 'interactive-draw' : 'interactive-select'))
        : '';

      const canvasBarHtml = (isEdit && !isPlan) ? `
        <div class="t09-canvas-bar" data-t09-canvas-bar>
          <button type="button" class="t09-cb-btn${t09Interact === 'select' ? ' active' : ''}" data-cb-tool="select" title="点击线条/色块选中、拖动顶点改形 (V)">↖ 选择/改点</button>
          <button type="button" class="t09-cb-btn${t09Interact === 'draw' ? ' active' : ''}" data-cb-tool="draw" title="按当前选中图例在彩平上绘制 (D)">✎ 绘制${activeLg ? `：${escHtml(activeLg.label.slice(0, 8))}` : ''}</button>
          ${draftVector ? `
            <span class="t09-cb-sep"></span>
            <span class="t09-cb-count">已落 ${draftVector.points.length} 点</span>
            <button type="button" class="t09-cb-btn primary" data-cb-act="finish" ${draftVector.points.length < (draftVector.kind === 'zone' ? 3 : 2) ? 'disabled' : ''}>✓ 完成落笔</button>
            <button type="button" class="t09-cb-btn" data-cb-act="pop">↶ 退一点</button>
            <button type="button" class="t09-cb-btn danger" data-cb-act="cancel">✕ 取消</button>
          ` : `
            <span class="t09-cb-tip">${t09Interact === 'draw'
              ? (activeLg?.kind === 'dot' ? '左键点击彩平落点标' : '左键加点 · 右键/Enter 落笔 · Backspace 退一点')
              : '单击矢量选中拖拽顶点 · 点击左侧图例切换画笔'}</span>
          `}
        </div>` : '';

      el.innerHTML = `
        ${headerHtml(d.titleZh || '景观平面', d.titleEn || 'DESIGN PLAN', (d.titleZh || '').length >= 5)}
        <div class="t09-sidebar">
          <div class="t09-legend-hd" data-bind="legendTitle">${escHtml(d.legendTitle || '丨图例说明')}</div>
          <div class="t09-legend-single">${legendHtml}</div>
        </div>
        <div class="t09-plan-wrap crop-box ${wrapCls}" data-t09-plan-wrap>
          <img src="${escHtml((d.useGlobalPlan !== false && g.masterplanImg) ? g.masterplanImg : d.planImg)}" style="${focalStyle(d.planFocal)}" class="${imgCls('planImg')}" data-img-path="planImg" data-focal-path="planFocal" data-slot-label="彩平/分析底图" />
          <div class="t09-plan-dim"></div>
          ${isPlan ? `<div class="t09-pins-layer">${(d.pins || []).map((pin, i) => `<span class="t09-pin${pinThemeCls}" data-pin-idx="${i}" style="left:${pin.x}%;top:${pin.y}%;"${isEdit ? ' title="按住拖拽调整位置"' : ''}>${pin.num ?? i + 1}</span>`).join('')}</div>` : ''}
          ${!isPlan ? `<svg class="t09-vector-layer ${isEdit && t09Interact === 'select' ? 'is-selectable' : ''}" viewBox="0 0 1355 1080" preserveAspectRatio="none">${renderT09VectorsSvg(d, { idPrefix, isThumb: nonEdit, selectedVecId: t09SelectedVecId, activeLegendId: t09ActiveLegendId, draftVector, t09Interact })}</svg>` : ''}
          ${canvasBarHtml}
          ${cartoucheHtml(d.cartouchePos || 'br', !!d.hideScaleBar)}
        </div>`;
      break;
    }

    case 'T10': {
      const gradId = `${idPrefix}cg-${slide.id}`;
      el.innerHTML = `
        <div class="t10-hero-wrap crop-box">
          <img src="${escHtml(d.heroImg)}" style="${focalStyle(d.heroFocal)}" class="${imgCls('heroImg')}" data-img-path="heroImg" data-focal-path="heroFocal" data-slot-label="全屏主效果图" />
        </div>
        <div class="t10-top-vignette"></div><div class="t10-bottom-vignette"></div>
        ${headerHtml(d.titleZh || '示范区 · 效果表达', d.titleEn || 'LANDSCAPE DESIGN', true)}
        ${d.showNote ? `
          <div class="t10-note-card">
            <div class="t10-note-title" data-bind="noteTitle">${escHtml(d.noteTitle)}</div>
            <div class="t10-note-body" data-bind="noteBody">${escHtml(d.noteBody)}</div>
          </div>` : ''}
        <div class="t10-minimap">
          <div class="t10-minimap-inner ${t10Interact === 'cone' ? 'mode-cone' : ''}" data-t10-minimap>
            <img class="t10-minimap-img ${imgCls('minimapImg')}" src="${escHtml((d.useGlobalMinimap !== false && g.masterplanImg) ? g.masterplanImg : d.minimapImg)}" style="transform-origin:${d.panX ?? 50}% ${d.panY ?? 50}%;transform:scale(${d.zoom ?? 1});" data-img-path="minimapImg" data-slot-label="右下角彩平缩略图" />
            <span class="t10-minimap-tag">${(d.zoom ?? 1) <= 1.05 ? '全图视点索引 · 1.0x' : `局部放大 · ${Number(d.zoom).toFixed(1)}x`}</span>
            <div class="t10-viewcone-wrap" style="left:${d.coneX ?? 50}%;top:${d.coneY ?? 50}%;transform:rotate(${d.coneAngle ?? -32}deg);">
              <svg width="84" height="84" viewBox="0 0 100 100">
                <defs>
                  <linearGradient id="${gradId}" x1="50%" y1="0%" x2="50%" y2="100%">
                    <stop offset="0%" style="stop-color:var(--cone-start)" />
                    <stop offset="50%" style="stop-color:var(--cone-mid)" />
                    <stop offset="100%" style="stop-color:var(--cone-end)" />
                  </linearGradient>
                </defs>
                <polygon points="50,6 10,94 90,94" fill="url(#${gradId})" stroke="var(--cone-stroke)" stroke-width="1.8" />
                <circle cx="50" cy="8" r="5" fill="#FFFFFF" stroke="var(--cone-stroke)" stroke-width="2" />
              </svg>
              ${isEdit ? '<div class="t10-rot-handle" data-t10-rot title="按住旋转视角朝向"></div>' : ''}
            </div>
          </div>
        </div>
        <div class="s-disclaimer dist-chars" data-bind="disclaimer">${escHtml(d.disclaimer || '概念设计仅供参考')}</div>
        ${footerHtml(deck)}`;
      break;
    }

    case 'T11A': {
      const count = Math.max(1, Math.min(8, d.count || (d.items || []).length || 5));
      const spec = getT11aTrackSpec(count, d.layout || '', d.gridCols, d.gridRows, d.colRows);
      const tileHtml = (i) => {
        const it = (d.items || [])[i] || { img: '', label: '', focal: { x: 50, y: 50, zoom: 1 } };
        if (!it.img) {
          if (!isEdit) return `<div class="t11a-tile crop-box is-empty" data-tile-idx="${i}"></div>`;
          return `
            <div class="t11a-tile crop-box is-empty" data-tile-idx="${i}" data-empty-slot="items.${i}.img">
              <div class="t11a-empty-box">
                <span class="t11a-empty-plus">+</span>
                <span class="t11a-empty-txt">点击上传或拖入图片 · 槽位 ${i + 1}</span>
              </div>
            </div>`;
        }
        const contain = editorial && it.fit === 'contain';
        const captioned = contain && String(it.label || '').trim();
        return `
          <div class="t11a-tile crop-box${captioned ? ' drawing-caption' : ''}" data-tile-idx="${i}"${contain ? ' style="background:#040404"' : ''}>
            <img src="${escHtml(it.img)}" style="${focalStyle(it.focal, contain ? 'contain' : null)}" class="${imgCls(`items.${i}.img`)}" data-img-path="items.${i}.img" data-focal-path="items.${i}.focal" data-slot-label="拼板图${i + 1}" />
            <div class="t11a-label" data-bind="items.${i}.label">${escHtml(it.label)}</div>
          </div>`;
      };

      let boardInnerHtml = '';
      const inlineGrid = [];
      if (spec.isIndependentColGrid) {
        inlineGrid.push(`grid-template-columns:${spec.cols.map((v) => `${v}fr`).join(' ')}`);
        inlineGrid.push('grid-template-rows:minmax(0,1fr)');
        boardInnerHtml = `
          <div class="t11a-col-stack" data-col-idx="0" style="grid-template-rows:minmax(0,${spec.colRows[0][0]}fr) minmax(0,${spec.colRows[0][1]}fr);">
            ${tileHtml(0)}
            ${tileHtml(2)}
          </div>
          <div class="t11a-col-stack" data-col-idx="1" style="grid-template-rows:minmax(0,${spec.colRows[1][0]}fr) minmax(0,${spec.colRows[1][1]}fr);">
            ${tileHtml(1)}
            ${tileHtml(3)}
          </div>`;
      } else {
        if (spec.canResizeCols && spec.cols.length > 1) {
          inlineGrid.push(`grid-template-columns:${spec.cols.map((v) => `${v}fr`).join(' ')}`);
        }
        if (spec.canResizeRows && spec.rows.length > 1) {
          inlineGrid.push(`grid-template-rows:${spec.rows.map((v) => `minmax(0,${v}fr)`).join(' ')}`);
        }
        boardInnerHtml = Array.from({ length: count }, (_, i) => tileHtml(i)).join('');
      }

      let gutterHtml = '';
      if (isEdit) {
        if (spec.canResizeCols && spec.cols.length > 1) {
          let acc = 0;
          for (let ci = 0; ci < spec.cols.length - 1; ci++) {
            acc += spec.cols[ci];
            gutterHtml += `<div class="t11a-gutter is-v" data-gutter-axis="col" data-gutter-idx="${ci}" style="left:${acc.toFixed(2)}%;" title="左右拖动调整分栏比例"></div>`;
          }
        }
        if (spec.isIndependentColGrid) {
          gutterHtml += `<div class="t11a-gutter is-h" data-gutter-axis="colrow" data-gutter-col="0" data-gutter-idx="0" style="top:${spec.colRows[0][0].toFixed(2)}%;left:0%;width:${spec.cols[0].toFixed(2)}%;" title="独立拖动左侧上下分缝比例"></div>`;
          gutterHtml += `<div class="t11a-gutter is-h" data-gutter-axis="colrow" data-gutter-col="1" data-gutter-idx="0" style="top:${spec.colRows[1][0].toFixed(2)}%;left:${spec.cols[0].toFixed(2)}%;width:${spec.cols[1].toFixed(2)}%;" title="独立拖动右侧上下分缝比例"></div>`;
        } else if (spec.canResizeRows && spec.rows.length > 1) {
          let acc = 0;
          for (let ri = 0; ri < spec.rows.length - 1; ri++) {
            acc += spec.rows[ri];
            gutterHtml += `<div class="t11a-gutter is-h" data-gutter-axis="row" data-gutter-idx="${ri}" style="top:${acc.toFixed(2)}%;left:${spec.hSpan[0].toFixed(2)}%;width:${spec.hSpan[1].toFixed(2)}%;" title="上下拖动调整分栏比例"></div>`;
          }
        }
      }
      el.innerHTML = `
        ${headerHtml(d.titleZh || '专项设计 - 铺装', d.titleEn || 'SPECIALIZED DESIGN', true)}
        <div class="t11a-board-wrap">
          <div class="t11a-board${spec.isIndependentColGrid ? ' is-col-stack' : ''}" data-count="${count}"${d.layout ? ` data-layout="${escHtml(d.layout)}"` : ''}${inlineGrid.length ? ` style="${inlineGrid.join(';')}"` : ''}>
            ${boardInnerHtml}
          </div>
          ${gutterHtml}
        </div>
        ${footerHtml(deck)}`;
      break;
    }

    case 'T11B':
      el.innerHTML = `
        ${headerHtml(d.titleZh || '专项设计 - 苗木', d.titleEn || 'PLANTING SELECTION', true)}
        <div class="t11b-region-pill">${escHtml(d.regionLabel || '')}</div>
        <div class="t11b-matrix">
          ${(d.rows || []).slice(0, 3).map((r, ri) => `
            <div class="t11b-row">
              <div class="t11b-cat" style="background:${escHtml(r.color || '#065E2E')};">
                <div class="t11b-cat-zh" data-bind="rows.${ri}.cat">${escHtml(r.cat)}</div>
                <div class="t11b-cat-en">${escHtml(r.en)}</div>
              </div>
              <div class="t11b-photos" style="grid-template-columns:repeat(${Math.max(1, (r.items || []).length)},minmax(0,1fr));">
                ${(r.items || []).map((p, pi) => `
                  <div class="t11b-photo crop-box">
                    <img src="${escHtml(p.img)}" style="${focalStyle(p.focal)}" class="${imgCls(`rows.${ri}.items.${pi}.img`)}" data-img-path="rows.${ri}.items.${pi}.img" data-focal-path="rows.${ri}.items.${pi}.focal" data-slot-label="${escHtml(r.cat)}·${escHtml(p.name)}" />
                    <div class="t11b-name" data-bind="rows.${ri}.items.${pi}.name">${escHtml(p.name)}</div>
                  </div>`).join('')}
              </div>
            </div>`).join('')}
        </div>
        ${footerHtml(deck)}`;
      break;

    case 'T12': {
      const isDark = d.mode === 'dark';
      el.innerHTML = `
        ${headerHtml(d.titleZh || '成本概算', d.titleEn || 'COST ESTIMATION', false)}
        ${!isDark ? `
          <div class="t12-mode-cost">
            <div class="t12-summary-wrap">
              <div class="t12-sheet-title neutral" data-bind="summaryTitle">${escHtml(d.summaryTitle)}</div>
              ${renderEngTableHtml(d.summaryRows, 'summaryRows')}
            </div>
            <div class="t12-split-tables">
              <div class="t12-sheet">
                <div class="t12-sheet-title" data-bind="leftTitle">${escHtml(d.leftTitle)}</div>
                ${renderEngTableHtml(d.leftRows, 'leftRows')}
              </div>
              <div class="t12-sheet">
                <div class="t12-sheet-title" data-bind="rightTitle">${escHtml(d.rightTitle)}</div>
                ${renderEngTableHtml(d.rightRows, 'rightRows')}
              </div>
            </div>
          </div>` : `
          <div class="t12-mode-dark">
            <div class="t12-dark-card">
              <div class="t12-dark-title" data-bind="darkTitle">${escHtml(d.darkTitle)}</div>
              <table class="dark-table">
                <thead><tr>${(d.darkRows?.[0] || []).map((c, ci) => `<th style="${ci > 0 ? 'text-align:right' : ''}" data-cell="darkRows:0:${ci}">${escHtml(c)}</th>`).join('')}</tr></thead>
                <tbody>
                  ${(d.darkRows || []).slice(1).map((r, ri) => `<tr>${r.map((c, ci) => `<td class="${ci > 0 ? 'num' : ''} ${ci === 2 ? 'eco' : ''}" data-cell="darkRows:${ri + 1}:${ci}">${escHtml(c)}</td>`).join('')}</tr>`).join('')}
                </tbody>
              </table>
            </div>
            <div class="t12-dark-card">
              <div class="t12-dark-title">由外及内 · 单方投入梯度控制策略</div>
              <div class="t12-gradient-bars">
                ${(d.bars || []).map((b, bi) => `
                  <div class="t12-gbar">
                    <div class="t12-gbar-hd"><span data-bind="bars.${bi}.label">${escHtml(b.label)}</span><strong data-bind="bars.${bi}.range">${escHtml(b.range)}</strong></div>
                    <div class="t12-gbar-track"><div class="t12-gbar-fill" style="width:${b.pct || 50}%"></div></div>
                  </div>`).join('')}
              </div>
              <p style="margin-top:22px;font-size:16px;line-height:1.6;color:var(--text-body);" data-bind="strategyNote">${escHtml(d.strategyNote)}</p>
            </div>
          </div>`}
        ${footerHtml(deck)}`;
      break;
    }

    case 'T13': {
      const bgAdj = resolveEffectiveBgFocal(d, g);
      el.innerHTML = `
        <div class="t03-bg-wrap">
          <img class="t03-bg-img ${imgCls('bg')}" src="${escHtml(d.bg || g.backdropEnding)}" style="${focalStyle(bgAdj)}" alt="封底底图" data-img-path="bg" data-focal-path="bgFocal" data-slot-label="封底底图" />
        </div>
        <div class="t03-mask-top"></div><div class="t03-mask-bottom"></div>
        <div class="t13-center">
          <div class="t13-zh dist-chars" data-bind="titleZh">${escHtml(d.titleZh || '感谢聆听')}</div>
          <div class="t13-en dist-chars" data-bind="titleEn">${escHtml(d.titleEn || 'HOPE YOU LIKE IT')}</div>
        </div>
        <div class="logo-slot centered t13-logo">${renderLogoHtml(g)}</div>`;
      break;
    }

    case 'T14': {
      const isTableImg = d.rightMode === 'table-image';
      const fields = isEnPrimary && englishSiteLayout(d);
      if (fields) {
        el.classList.add('site-analysis');
        const pos = b => `position:absolute;left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%`;
        const colors = { primary:'--brand-primary', text:'--text-primary', textSec:'--text-secondary', textBody:'--text-body' };
        el.innerHTML = headerHtml(d.titleZh, d.titleEn, true) +
          `<div class="crop-box t14-map-wrap" style="${pos(siteImage)};border:0">
            <img src="${escHtml(d.mapImg || g.masterplanImg)}" style="${focalStyle(d.mapFocal)}" class="${imgCls('mapImg')}" data-img-path="mapImg" data-focal-path="mapFocal" data-slot-label="场地分析图" />
          </div>` + fields.map(b => {
            if (b.rule) return `<div aria-hidden="true" style="${pos(b)};background:var(--brand-primary);opacity:${b.alpha/100}"></div>`;
            const bind = b.bindKey ? ` data-bind="${escHtml(b.bindKey)}"` : '';
            const copy = b.paras ? b.paras.map(p => p.sizePt
              ? `<span style="font-size:${p.sizePt * pxPerPt}px;font-weight:400;letter-spacing:${p.letterSpc}px">${escHtml(p.text)}</span>`
              : escHtml(p.text)).join('\n') : escHtml(b.text);
            return `<div class="site-field"${bind} style="${pos(b)};color:var(${colors[b.tone]});font-weight:${b.bold?700:400};text-align:${b.align==='r'?'right':'left'};letter-spacing:${b.letterSpc}px;font-size:${b.sizePt*pxPerPt}px"><span>${copy}</span></div>`;
          }).join('') + footerHtml(deck);
        break;
      }
      const tableFit = d.tableFit === 'cover' ? 'cover' : 'contain';
      el.classList.add(isTableImg ? 't14-mode-table' : 't14-mode-editorial');
      el.innerHTML = `
        ${headerHtml(d.titleZh || '区位与基地解读', d.titleEn || 'SITE & CONTEXT ANALYSIS', true)}
        <div class="t14-left">
          <div class="crop-box t14-map-wrap">
            <img src="${escHtml(d.mapImg || g.masterplanImg)}" style="${focalStyle(d.mapFocal)}" class="${imgCls('mapImg')}" data-img-path="mapImg" data-focal-path="mapFocal" data-slot-label="区位/红线大图" />
          </div>
          <div class="t14-map-foot">
            <span class="t14-fig-tag">FIG.01</span>
            <span class="t14-map-cap" data-bind="mapCaption">${escHtml(d.mapCaption || '')}</span>
          </div>
        </div>
        <div class="t14-right">
          <div class="t14-eyebrow-row">
            <span class="t14-eyebrow" data-bind="siteTag">${escHtml(d.siteTag || 'SITE DOSSIER · 01')}</span>
            <span class="t14-sec-title" data-bind="sectionTitle">${escHtml((d.sectionTitle || '场地基因与规划研判').replace(/^丨/, ''))}</span>
          </div>
          ${isTableImg ? `
            <div class="t14-table-stage">
              <div class="crop-box t14-table-wrap ${d.tableImg ? '' : 'is-empty'}">
                ${d.tableImg
                  ? `<img src="${escHtml(d.tableImg)}" style="${focalStyle(d.tableFocal, tableFit)}" class="${imgCls('tableImg')}" data-img-path="tableImg" data-focal-path="tableFocal" data-slot-label="规划表格/规划图纸" />`
                  : (isEdit
                    ? `<div class="t14-table-placeholder" data-img-path="tableImg" data-slot-label="规划表格/规划图纸">
                      <strong>规划经济技术指标表 / 规划图纸槽位</strong>
                      <span>点击右侧「上传规划表格/图纸」或直接从桌面拖入截图</span>
                    </div>`
                    : '')}
              </div>
              <div class="t14-table-cap" data-bind="tableCaption">${escHtml(d.tableCaption || '规划经济技术指标表 / 控制性规划图纸')}</div>
            </div>
            <div class="t14-mono-notes compact">
              ${(d.points || []).slice(0, 2).map((p, i) => `
                <div class="t14-note-row">
                  <div class="t14-note-idx">${String(i + 1).padStart(2, '0')}</div>
                  <div class="t14-note-copy">
                    <div class="t14-pt-hd" data-bind="points.${i}.hd">${escHtml(p.hd)}</div>
                    <div class="t14-pt-bd" data-bind="points.${i}.bd">${escHtml(p.bd)}</div>
                  </div>
                </div>`).join('')}
            </div>` : `
            <div class="t14-metric-ribbon">
              ${(d.kpis || []).slice(0, 4).map((k, i) => `
                <div class="t14-metric-cell">
                  <div class="t14-metric-val" data-bind="kpis.${i}.val">${escHtml(k.val)}</div>
                  <div class="t14-metric-lbl" data-bind="kpis.${i}.lbl">${escHtml(k.lbl)}</div>
                </div>`).join('')}
            </div>
            <div class="t14-mono-notes">
              ${(d.points || []).slice(0, 3).map((p, i) => `
                <div class="t14-note-row">
                  <div class="t14-note-idx">${String(i + 1).padStart(2, '0')}</div>
                  <div class="t14-note-copy">
                    <div class="t14-pt-hd" data-bind="points.${i}.hd">${escHtml(p.hd)}</div>
                    <div class="t14-pt-bd" data-bind="points.${i}.bd">${escHtml(p.bd)}</div>
                  </div>
                </div>`).join('')}
            </div>`}
        </div>
        ${footerHtml(deck)}`;
      break;
    }

    case 'T15': {
      const cnt = Math.max(3, Math.min(5, Number(d.count || (d.pillars || []).length || 4)));
      el.innerHTML = `
        ${headerHtml(d.titleZh || '产品策略体系', d.titleEn || 'PRODUCT UPGRADE STRATEGY', true)}
        <div class="t15-grid c${cnt}">
          ${(d.pillars || []).slice(0, cnt).map((p, i) => `
            <div class="t15-col">
              <div class="t15-col-head">
                <span class="t15-num" data-bind="pillars.${i}.num">${escHtml(p.num || String(i + 1).padStart(2, '0'))}</span>
                <span class="t15-title" data-bind="pillars.${i}.title">${escHtml(p.title)}</span>
              </div>
              <div class="t15-en" data-bind="pillars.${i}.en">${escHtml(p.en || '')}</div>
              <div class="crop-box t15-img-wrap">
                <img src="${escHtml(p.img)}" style="${focalStyle(p.focal)}" class="${imgCls(`pillars.${i}.img`)}" data-img-path="pillars.${i}.img" data-focal-path="pillars.${i}.focal" data-slot-label="策略柱${i + 1}配图" />
              </div>
              <div class="t15-desc" data-bind="pillars.${i}.desc">${escHtml(p.desc)}</div>
            </div>`).join('')}
        </div>
        ${footerHtml(deck)}`;
      break;
    }

    case 'T16':
      el.innerHTML = `
        ${headerHtml(d.titleZh || '核心节点 · 放大平面', d.titleEn || 'NODE ENLARGED MASTERPLAN', true)}
        <div class="t16-left">
          <div class="crop-box t16-plan-wrap">
            <img src="${escHtml(d.planImg || g.masterplanImg)}" style="${focalStyle(d.planFocal)}" class="${imgCls('planImg')}" data-img-path="planImg" data-focal-path="planFocal" data-slot-label="节点放大平面" />
            ${cartoucheHtml(d.cartouchePos || 'br')}
          </div>
          <div class="t16-kpi-strip">
            ${(d.kpis || []).slice(0, 4).map((k, i) => `
              <div class="t16-kpi-item">
                <span class="t16-kpi-lbl" data-bind="kpis.${i}.lbl">${escHtml(k.lbl)}</span>
                <span class="t16-kpi-val" data-bind="kpis.${i}.val">${escHtml(k.val)}</span>
              </div>`).join('')}
          </div>
        </div>
        <div class="t16-right">
          <div class="t16-note-box">
            <div class="t16-note-hd" data-bind="noteTitle">${escHtml(d.noteTitle || '丨节点空间营造策略')}</div>
            <div class="t16-note-bd" data-bind="noteBody">${escHtml(d.noteBody || '')}</div>
          </div>
          <div class="t16-details">
            ${(d.details || []).slice(0, 2).map((dt, i) => `
              <div class="t16-det-card">
                <div class="crop-box t16-det-img">
                  <img src="${escHtml(dt.img)}" style="${focalStyle(dt.focal)}" class="${imgCls(`details.${i}.img`)}" data-img-path="details.${i}.img" data-focal-path="details.${i}.focal" data-slot-label="节点意向图${i + 1}" />
                </div>
                <div class="t16-det-cap" data-bind="details.${i}.cap">${escHtml(dt.cap)}</div>
              </div>`).join('')}
          </div>
        </div>
        ${footerHtml(deck)}`;
      break;

    case 'T_IMPORT':
      el.innerHTML = `
        <div class="t-imp-canvas">
          ${(d.pics || []).map((p, i) => `
            <div class="t-imp-pic crop-box" style="left:${p.x}%;top:${p.y}%;width:${p.w}%;height:${p.h}%;">
              <img src="${escHtml(p.src)}" style="${focalStyle(p.focal)}" class="${imgCls(`pics.${i}.src`)}" data-img-path="pics.${i}.src" data-focal-path="pics.${i}.focal" data-slot-label="导入图 ${i + 1}" />
            </div>`).join('')}
          ${(d.texts || []).map((tb, i) => `
            <div class="t-imp-text" style="left:${tb.x}%;top:${tb.y}%;width:${tb.w}%;height:${tb.h}%;font-size:${Math.max(11, Math.round((tb.sizePt || 14) * 1.33))}px;font-weight:${tb.bold ? 700 : 400};color:${escHtml(tb.color || '#FFFFFF')};text-align:${tb.align === 'ctr' ? 'center' : (tb.align === 'r' ? 'right' : 'left')};" data-bind="texts.${i}.text">${escHtml(tb.text)}</div>`).join('')}
        </div>`;
      break;
  }

  const extra = withFooter && additionalFooter(slide.type,spread);
  if (extra) {
    el.insertAdjacentHTML('beforeend',footerHtml(deck));
    const style = el.lastElementChild.style;
    style.left = extra.x+'%';
    style.width = extra.w+'%';
    if (extra.color) style.color = '#'+extra.color;
  }

  // 叠加自由新增文本框 / 自由图片 / 原生矢量形状图层（支持拖拽、8点缩放、完整样式编辑与 1:1 原生 PPTX 导出）
  const freeItems = Array.isArray(d.freeItems) ? d.freeItems : [];
  freeItems.forEach((fi) => {
    if (!fi || !fi.id || fi.hidden) return;
    if (fi.kind === 'image') {
      const wrap = document.createElement('div');
      wrap.className = 'free-item free-item-img';
      wrap.dataset.freeId = fi.id;
      wrap.dataset.freeKind = 'image';
      wrap.style.left = `${fi.x ?? 35}%`;
      wrap.style.top = `${fi.y ?? 25}%`;
      wrap.style.width = `${fi.w ?? 26}%`;
      wrap.style.height = `${fi.h ?? 34}%`;
      wrap.style.zIndex = String(fi.z ?? 80);
      if (fi.rot) wrap.style.transform = `rotate(${fi.rot}deg)`;
      if (fi.style?.radius) wrap.style.borderRadius = `${fi.style.radius}px`;
      if (fi.style?.border) wrap.style.border = `2px solid ${fi.style.borderColor || 'rgba(249, 209, 119, 0.78)'}`;
      const im = document.createElement('img');
      im.src = fi.src || '';
      im.alt = '自由图片';
      im.setAttribute('style', focalStyle(fi.focal, fi.style?.fit || 'cover'));
      wrap.appendChild(im);
      el.appendChild(wrap);
    } else if (fi.kind === 'shape') {
      const sh = document.createElement('div');
      sh.className = 'free-item free-item-shape';
      sh.dataset.freeId = fi.id;
      sh.dataset.freeKind = 'shape';
      sh.dataset.shapeType = fi.shapeType || 'rect';
      sh.style.left = `${fi.x ?? 36}%`;
      sh.style.top = `${fi.y ?? 34}%`;
      sh.style.width = `${fi.w ?? 18}%`;
      sh.style.height = `${fi.h ?? (['line', 'arrow', 'biArrow'].includes(fi.shapeType) ? 4 : 18)}%`;
      sh.style.zIndex = String(fi.z ?? 82);
      if (fi.rot) sh.style.transform = `rotate(${fi.rot}deg)`;
      if (fi.opacity != null && fi.opacity < 100) sh.style.opacity = String(Math.max(0.05, fi.opacity / 100));

      const st = fi.style || {};
      const fill = st.fill ?? '#A855F7';
      const fillOp = ((st.fillAlpha ?? 22) / 100).toFixed(2);
      const stroke = st.stroke ?? '#F9D177';
      const sw = Math.max(0, Number(st.strokeWidth ?? 3));
      const da = st.dash === 'dash' ? 'stroke-dasharray="10 6"' : (st.dash === 'dot' ? 'stroke-dasharray="3 5"' : '');
      const stype = fi.shapeType || 'rect';
      const midEnd = `${idPrefix}sh-end-${fi.id}`;
      const midStart = `${idPrefix}sh-start-${fi.id}`;
      let svgInner = '';
      if (stype === 'ellipse') {
        svgInner = `<ellipse cx="50" cy="50" rx="47" ry="47" fill="${escHtml(fill)}" fill-opacity="${fillOp}" stroke="${escHtml(stroke)}" stroke-width="${sw}" vector-effect="non-scaling-stroke" ${da}/>`;
      } else if (stype === 'line' || stype === 'arrow' || stype === 'biArrow') {
        const defs = `
          <defs>
            <marker id="${midEnd}" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><polygon points="0,1 10,5 0,9 2.5,5" fill="${escHtml(stroke)}"/></marker>
            <marker id="${midStart}" markerWidth="10" markerHeight="10" refX="2" refY="5" orient="auto"><polygon points="10,1 0,5 10,9 7.5,5" fill="${escHtml(stroke)}"/></marker>
          </defs>`;
        const mEnd = (stype === 'arrow' || stype === 'biArrow') ? ` marker-end="url(#${midEnd})"` : '';
        const mStart = stype === 'biArrow' ? ` marker-start="url(#${midStart})"` : '';
        svgInner = `${defs}<line x1="${stype === 'biArrow' ? 8 : 2}" y1="50" x2="${stype === 'line' ? 98 : 92}" y2="50" stroke="${escHtml(stroke)}" stroke-width="${Math.max(2, sw)}" stroke-linecap="round" vector-effect="non-scaling-stroke" ${da}${mStart}${mEnd}/>`;
      } else {
        const rx = stype === 'roundRect' ? Math.max(4, Number(st.radius ?? 14)) : 0;
        svgInner = `<rect x="2" y="2" width="96" height="96" rx="${rx}" ry="${rx}" fill="${escHtml(fill)}" fill-opacity="${fillOp}" stroke="${escHtml(stroke)}" stroke-width="${sw}" vector-effect="non-scaling-stroke" ${da}/>`;
      }
      const lblHtml = fi.label
        ? `<div class="free-shape-label" style="color:${escHtml(st.labelColor || '#FFFFFF')};font-size:${Number(st.labelSize || 18)}px;font-weight:600;">${escHtml(fi.label)}</div>`
        : '';
      sh.innerHTML = `<svg class="free-shape-svg" viewBox="0 0 100 100" preserveAspectRatio="none">${svgInner}</svg>${lblHtml}`;
      el.appendChild(sh);
    } else {
      const tb = document.createElement('div');
      tb.className = 'free-item free-item-text';
      tb.dataset.freeId = fi.id;
      tb.dataset.freeKind = 'text';
      tb.style.left = `${fi.x ?? 36}%`;
      tb.style.top = `${fi.y ?? 40}%`;
      tb.style.width = `${fi.w ?? 28}%`;
      if (fi.h) tb.style.minHeight = `${fi.h}%`;
      tb.style.zIndex = String(fi.z ?? 80);
      if (fi.rot) tb.style.transform = `rotate(${fi.rot}deg)`;
      tb.textContent = fi.text ?? '双击输入自由文案';
      applyTextStyleToNode(tb, {
        font: 'Source Han Sans CN',
        sizePt: 22,
        bold: true,
        color: '#F9D177',
        align: 'l',
        ...(fi.style || {}),
      });
      el.appendChild(tb);
    }
  });

  // 应用模板级元素位移/缩放/富文本样式覆盖（主画布与左侧缩略图共享）
  applyElementOverridesIn(el, slide);

  // 叠加轻量「修改圈注层」（支持红框 / 圆圈 / 引线箭头标注，缩略图与导出同步可见）
  const anns = slide.annotations || [];
  if (anns.length || (!isThumb && annTool !== 'none')) {
    const annWrap = document.createElement('div');
    annWrap.className = `ann-overlay${!isThumb && annTool !== 'none' ? ' is-active-tool' : ''}${!isThumb && annTool !== 'none' && annTool !== 'select' ? ' is-drawing' : ''}`;
    annWrap.dataset.annOverlay = '1';

    const svgDefs = [];
    const svgShapes = [];
    anns.forEach((a, idx) => {
      const clr = a.color || '#FF3B30';
      const isSel = !isThumb && selectedAnnId === a.id;
      const selAttr = isSel ? ' filter="drop-shadow(0 0 8px #F9D177)"' : '';
      const hitCls = !isThumb ? ` class="ann-hit${isSel ? ' is-selected' : ''}" data-ann-id="${escHtml(a.id)}"` : '';
      if (a.kind === 'rect') {
        const rx = a.x / 100 * 1920, ry = a.y / 100 * 1080, rw = a.w / 100 * 1920, rh = a.h / 100 * 1080;
        svgShapes.push(`<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="6" fill="${clr}" fill-opacity="0.09" stroke="${clr}" stroke-width="${isSel ? 5.5 : 4.2}"${selAttr}${hitCls}/>`);
      } else if (a.kind === 'ellipse') {
        const cx = (a.x + a.w / 2) / 100 * 1920, cy = (a.y + a.h / 2) / 100 * 1080;
        const rx = Math.max(8, a.w / 2 / 100 * 1920), ry = Math.max(8, a.h / 2 / 100 * 1080);
        svgShapes.push(`<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${clr}" fill-opacity="0.09" stroke="${clr}" stroke-width="${isSel ? 5.5 : 4.2}"${selAttr}${hitCls}/>`);
      } else if (a.kind === 'callout') {
        const mid = `${idPrefix}ann-arr-${idx}`;
        svgDefs.push(`<marker id="${mid}" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><polygon points="0,0 9,4.5 0,9 2.2,4.5" fill="${clr}"/></marker>`);
        const x1 = (a.x1 ?? 40) / 100 * 1920, y1 = (a.y1 ?? 30) / 100 * 1080;
        const x2 = (a.x2 ?? 52) / 100 * 1920, y2 = (a.y2 ?? 42) / 100 * 1080;
        svgShapes.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${clr}" stroke-width="4.2" marker-end="url(#${mid})"${selAttr}${hitCls}/>`);
      }
    });

    const tagsHtml = anns.filter((a) => (a.label || a.text) || a.kind === 'callout').map((a) => {
      const clr = a.color || '#FF3B30';
      const isSel = isEdit && selectedAnnId === a.id;
      const leftPct = a.kind === 'callout' ? (a.x1 ?? 40) : a.x;
      const topPct = a.kind === 'callout' ? Math.max(0.8, (a.y1 ?? 30) - 3.4) : Math.max(0.8, a.y - 3.3);
      return `<div class="ann-tag${isSel ? ' is-selected' : ''}" data-ann-id="${escHtml(a.id)}" style="left:${leftPct}%;top:${topPct}%;background:${escHtml(clr)};${a.kind === 'callout' ? 'transform:translateX(-50%);' : ''}">${escHtml(a.label || a.text || '修改标注')}</div>`;
    }).join('');

    annWrap.innerHTML = `
      <svg class="ann-svg" viewBox="0 0 1920 1080" preserveAspectRatio="none">
        <defs>${svgDefs.join('')}</defs>
        ${svgShapes.join('')}
        <g data-ann-preview></g>
      </svg>
      ${tagsHtml}`;
    el.appendChild(annWrap);
  }

  return el;
}
