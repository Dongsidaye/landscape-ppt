#!/usr/bin/env node
/* ==========================================================================
   全原生矢量 OOXML PPTX 导出引擎（零 SVG 拍平 + 完整 PowerPoint 母版/版式继承）
   - 画布严格锁定: 19,007,138 × 10,691,813 EMU (527.98 × 296.99 mm, 16:9)
   - 借鉴 ppt-master Structured Export 规范：
     * slideMaster1.xml 托管全局深色画布背景 (<p:bg>) + 主题色映射 + 全局字号样式 (<p:txStyles>)
     * slideLayout*.xml 托管可复用固定底图与图签层（封面母版 / 目录母版 / 章节封底母版 /
       T09 总平面彩平母版 / T09 总图压暗分析母版），多页 T09 共享同一份彩平母版，
       在 PowerPoint「视图 → 幻灯片母版」中换一次底图即可全局联动！
     * slide*.xml 仅保留本页可编辑业务对象（标题、单列图例、落点编号、原生可编辑矢量动线/色块/点标）
   - 封面/章节渐变遮罩 -> 原生 <a:gradFill>
   - T09 动线折线箭头/色块/点标 -> 原生 <a:custGeom> 可编辑顶点 + <a:tailEnd> + 原生椭圆点标
   - T10 视角扇形锥 -> 原生旋转渐变三角形 <a:prstGeom prst="triangle"/>
   - T09 指北针 -> 原生双三角 <p:grpSp> 组合
   - 字符均匀分布 -> 原生 <a:pPr algn="dist"/>
   - 图片裁剪与局部放大 -> 原生非破坏性 <a:srcRect/>
   - 成本/配置表 -> 原生 <a:tbl>
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';
import { DEFAULT_LIBRARY_DIR, resolveAssetFilePath, getImageDimensions } from './library.mjs';
import { verifyPptx } from './delivery-preflight.mjs';
import { editorialMode, siteImage } from '../studio/src/editorial.mjs';
import { englishFooter, englishSiteLayout } from '../studio/src/renderer.js';
import { pictureSpread, additionalFooter } from '../studio/src/photo-layout.mjs';
import { projectSlide } from '../studio/src/deck-model.mjs';

const SW = 19007138; // 527.98 mm
const SH = 10691813; // 296.99 mm

const THEMES = {
  'black-gold': {
    bg: '000000', surface: '090909', mask: '060606',
    primary: 'F9D177', secondary: '968164', eco: '9BBB59',
    text: 'FFFFFF', textSec: 'D9D9D9', textBody: 'BFBFBF', textMuted: 'A6A6A6', textSubtle: '595959',
    headerZh: 'FFFFFF', headerEn: 'A6A6A6', badgeBg: '953735', badgeSoft: 'C0504D', badgeBd: 'FFFFFF',
    endingZh: '968164', endingEn: '595959', coneStart: 'FF0000', coneStroke: 'FF0000',
  },
  'deep-teal-gold': {
    bg: '0D1D25', surface: '0D1D25', mask: '0D1D25',
    primary: 'C1AA81', secondary: 'BE9D84', eco: 'A6A998',
    text: 'FFFFFF', textSec: 'D9D9D9', textBody: 'BFBFBF', textMuted: 'A6A998', textSubtle: 'A6A998',
    headerZh: 'C1AA81', headerEn: 'A6A998', badgeBg: 'C0504D', badgeSoft: 'C0504D', badgeBd: '0D1D25',
    endingZh: 'FCDD84', endingEn: 'A6A998', coneStart: 'FCDD84', coneStroke: 'FCDD84',
  },
  'obsidian-green': {
    bg: '0D0D0D', surface: '0D0D0D', mask: '0D0D0D',
    primary: '70AD47', secondary: '548235', eco: 'E2F0D9',
    text: 'FFFFFF', textSec: 'F2F2F2', textBody: 'BFBFBF', textMuted: 'A6A6A6', textSubtle: 'A6A6A6',
    headerZh: '70AD47', headerEn: 'BFBFBF', badgeBg: 'C00000', badgeSoft: 'FF0000', badgeBd: 'C00000',
    endingZh: 'FFFFFF', endingEn: '70AD47', coneStart: '70AD47', coneStroke: '70AD47',
  },
  'sandstone-gold': {
    bg: 'E7E2DB', surface: 'F0E9DD', mask: 'E7E2DB',
    primary: '8C7355', secondary: 'A39480', eco: '6E7B68',
    text: '1C1915', textSec: '3E3830', textBody: '534B41', textMuted: '7C7163', textSubtle: '9A8F81',
    headerZh: '1C1915', headerEn: '8C7355', badgeBg: '8C7355', badgeSoft: 'A39480', badgeBd: 'F5F5F3',
    endingZh: '8C7355', endingEn: '7C7163', coneStart: 'C00000', coneStroke: 'C00000',
  },
  'emerald-gold': {
    bg: '0D1D18', surface: '0C2A20', mask: '0D1D18',
    primary: 'F9D177', secondary: 'A6A998', eco: '7CC29A',
    text: 'FFFFFF', textSec: 'E2EAE6', textBody: 'C5D2CC', textMuted: 'A6A998', textSubtle: '6E8279',
    headerZh: 'F9D177', headerEn: 'A6A998', badgeBg: '1B5E43', badgeSoft: '257957', badgeBd: 'F9D177',
    endingZh: 'F9D177', endingEn: 'A6A998', coneStart: 'F9D177', coneStroke: 'F9D177',
  },
  'obsidian-amber': {
    bg: '19171A', surface: '221F24', mask: '19171A',
    primary: 'FFCC66', secondary: 'B89D7A', eco: '9BBB59',
    text: 'FFFFFF', textSec: 'EAE4DC', textBody: 'CFC7BC', textMuted: '9E958A', textSubtle: '6E665E',
    headerZh: 'FFFFFF', headerEn: 'FFCC66', badgeBg: '8C3B2B', badgeSoft: 'A84B39', badgeBd: 'FFCC66',
    endingZh: 'FFCC66', endingEn: '9E958A', coneStart: 'FFCC66', coneStroke: 'FFCC66',
  },
};

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const hexClean = (h, fallback = 'FFFFFF') => {
  if (!h) return fallback;
  const s = String(h).replace('#', '').trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(s) ? s : fallback;
};

const pxX = (pct) => Math.round((pct / 100) * SW);
const pxY = (pct) => Math.round((pct / 100) * SH);

function colorTag(hex, alphaPct = 100) {
  const c = hexClean(hex);
  if (alphaPct < 100) {
    return `<a:srgbClr val="${c}"><a:alpha val="${Math.round(alphaPct * 1000)}"/></a:srgbClr>`;
  }
  return `<a:srgbClr val="${c}"/>`;
}

const COMPOSE_SCRIPT = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'compose_backdrop.py');

function runComposeBackdrop(spec) {
  const pyBin = process.platform === 'win32' ? 'python' : 'python3';
  const res = spawnSync(pyBin, [COMPOSE_SCRIPT], {
    input: JSON.stringify(spec),
    maxBuffer: 40 * 1024 * 1024,
    timeout: 25000,
  });
  if (res.status === 0 && res.stdout && res.stdout.length > 500) {
    return res.stdout;
  }
  return null;
}

function maybeCompressImage(buf, ext, quality) {
  if (quality !== 'compact' || buf.length < 450 * 1024 || ext === 'png') return { buf, ext };
  const pyBin = process.platform === 'win32' ? 'python' : 'python3';
  try {
    const py = spawnSync(pyBin, ['-c',
      'import sys, io; from PIL import Image; raw=sys.stdin.buffer.read(); im=Image.open(io.BytesIO(raw)); '
      + 'im=im.resize((1920, int(im.height*1920/im.width)), Image.LANCZOS) if im.width>1920 else im; '
      + 'im=im.convert("RGB") if im.mode!="RGB" else im; out=io.BytesIO(); im.save(out,"JPEG",quality=84,optimize=True); '
      + 'sys.stdout.buffer.write(out.getvalue())'
    ], { input: buf, maxBuffer: 40 * 1024 * 1024, timeout: 10000 });
    if (py.status === 0 && py.stdout && py.stdout.length > 1000 && py.stdout.length < buf.length) {
      return { buf: py.stdout, ext: 'jpeg' };
    }
  } catch (_) {}
  return { buf, ext };
}

/* ---------- 通用矢量形状构建器（同时用于 Slide 与 SlideLayout） ---------- */
class NativeCanvasBuilder {
  constructor(theme, mediaManager, { isLayout = false, layoutName = 'Blank', layoutIdx = 1 } = {}) {
    this.t = theme;
    this.mm = mediaManager;
    this.isLayout = isLayout;
    this.layoutName = layoutName;
    this.layoutIdx = layoutIdx; // For slide: which slideLayoutN it inherits from
    this.shapes = [];
    this.rels = [];
    this.nextId = 2;
    this.nextRid = 2; // rId1 reserved for slideLayout (on slide) or slideMaster (on layout)
  }

  _id() { return this.nextId++; }

  _addMedia(src) {
    const m = this.mm.register(src);
    if (!m) return null;
    const existing = this.rels.find((r) => r.target === `../media/${m.filename}`);
    if (existing) return { rid: existing.id, ...m };
    const rid = `rId${this.nextRid++}`;
    this.rels.push({
      id: rid,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
      target: `../media/${m.filename}`,
    });
    return { rid, ...m };
  }

  _addCompositedMedia(cacheKey, spec) {
    const m = this.mm.registerComposited(cacheKey, spec);
    if (!m) return null;
    const existing = this.rels.find((r) => r.target === `../media/${m.filename}`);
    if (existing) return { rid: existing.id, ...m };
    const rid = `rId${this.nextRid++}`;
    this.rels.push({
      id: rid,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
      target: `../media/${m.filename}`,
    });
    return { rid, ...m };
  }

  picComposited({ x, y, w, h, src, fit = 'cover', focal = null, cssPosition = false, bgHex = null, maskHex = null, masks = [], name = null }) {
    const fp = this.mm.resolvePath(src);
    if (!fp) {
      this.pic({ x, y, w, h, src, fit, focal, name });
      return;
    }
    const outW = Math.max(320, Math.min(1920, Math.round((w / 100) * 1920)));
    const outH = Math.max(200, Math.min(1080, Math.round((h / 100) * 1080)));
    const spec = {
      srcPath: fp,
      outW,
      outH,
      fit,
      focal: focal || {},
      bgHex: bgHex || this.t.bg,
      maskHex: maskHex || this.t.mask || this.t.bg,
      masks,
    };
    // CSS positions the visible crop within the excess image. The backdrop
    // compositor measures the opposite offset in units of the visible crop.
    if (cssPosition && fit === 'cover' && (focal?.zoom ?? 1) >= 1 &&
        ((focal?.x ?? 50) !== 50 || (focal?.y ?? 50) !== 50)) {
      const dims = getImageDimensions(fs.readFileSync(fp));
      const zoom = Math.min(4, Number(focal.zoom ?? 1));
      const ratio = (dims.w / dims.h) / (outW / outH);
      const offset = (position, scale) =>
        50 - (Math.max(0, Math.min(100, position ?? 50)) - 50) * (scale * zoom - 1);
      spec.focal = { ...focal, x: offset(focal.x, Math.max(1, ratio)),
        y: offset(focal.y, Math.max(1, 1 / ratio)) };
    }
    const cacheKey = `comp:${JSON.stringify(spec)}`;
    const m = this._addCompositedMedia(cacheKey, spec);
    if (!m) {
      this.pic({ x, y, w, h, src, fit, focal, name });
      return;
    }
    const id = this._id();
    this.shapes.push(`
      <p:pic>
        <p:nvPicPr><p:cNvPr id="${id}" name="${esc(name || `Backdrop ${id}`)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
        <p:blipFill>
          <a:blip r:embed="${m.rid}"/>
          <a:stretch><a:fillRect/></a:stretch>
        </p:blipFill>
        <p:spPr>
          <a:xfrm><a:off x="${pxX(x)}" y="${pxY(y)}"/><a:ext cx="${pxX(w)}" cy="${pxY(h)}"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
      </p:pic>`);
  }

  rect({ x, y, w, h, fill, fillAlpha = 100, line, linePt = 1, lineAlpha = 100, radius = false, rot = 0, name = null }) {
    const id = this._id();
    const prst = radius ? 'roundRect' : 'rect';
    const fillXml = fill ? `<a:solidFill>${colorTag(fill, fillAlpha)}</a:solidFill>` : '<a:noFill/>';
    const lnXml = line
      ? `<a:ln w="${Math.round(linePt * 12700)}"><a:solidFill>${colorTag(line, lineAlpha)}</a:solidFill></a:ln>`
      : '<a:ln><a:noFill/></a:ln>';
    const rotAttr = rot ? ` rot="${Math.round(rot * 60000)}"` : '';
    this.shapes.push(`
      <p:sp>
        <p:nvSpPr><p:cNvPr id="${id}" name="${esc(name || `Shape ${id}`)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm${rotAttr}><a:off x="${pxX(x)}" y="${pxY(y)}"/><a:ext cx="${pxX(w)}" cy="${pxY(h)}"/></a:xfrm>
          <a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>
          ${fillXml}${lnXml}
        </p:spPr>
      </p:sp>`);
  }

  gradientMask({ x, y, w, h, angDeg = 90, stops, name = null }) {
    const id = this._id();
    const gsXml = stops.map((st) =>
      `<a:gs pos="${Math.round(st.pos * 1000)}">${colorTag(st.color, st.alpha)}</a:gs>`
    ).join('');
    this.shapes.push(`
      <p:sp>
        <p:nvSpPr><p:cNvPr id="${id}" name="${esc(name || `GradMask ${id}`)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="${pxX(x)}" y="${pxY(y)}"/><a:ext cx="${pxX(w)}" cy="${pxY(h)}"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
          <a:gradFill flip="none" rotWithShape="1">
            <a:gsLst>${gsXml}</a:gsLst>
            <a:lin ang="${Math.round(((angDeg % 360) + 360) % 360 * 60000)}" scaled="1"/>
          </a:gradFill>
          <a:ln><a:noFill/></a:ln>
        </p:spPr>
      </p:sp>`);
  }

  text({ x, y, w, h, text = '', paras = null, sizePt = 14, bold = false, italic = false, underline = false, strike = false,
         color = 'FFFFFF', alpha = 100, font = '微软雅黑', align = 'l', valign = 'ctr', lineSpcPct = 125, letterSpc = 0,
         fill = null, fillAlpha = 100, line = null, linePt = 0.75, radius = false, rot = 0, padL = 45720, padT = 22860, name = null, bindKey = null }) {
    if (bindKey && this._slideData) {
      const lay = this._slideData._elLayout?.[`text:${bindKey}`];
      const st = this._slideData._elStyle?.[`text:${bindKey}`];
      const fScale = Number(this._slideData._fontScale?.[bindKey] || 1);
      if (lay?.hidden) return;
      if (lay) {
        if (lay.dx) x += (Number(lay.dx) / 1920) * 100;
        if (lay.dy) y += (Number(lay.dy) / 1080) * 100;
        if (lay.w > 20) w = (Number(lay.w) / 1920) * 100;
        if (lay.h > 14) h = Math.max(h, (Number(lay.h) / 1080) * 100);
        if (lay.rot) rot = Number(lay.rot);
      }
      if (st?.sizePt == null && Number.isFinite(fScale) && fScale > 0 && Math.abs(fScale - 1) >= 0.01) {
        sizePt = Number((sizePt * fScale).toFixed(1));
      }
      if (st) {
        if (st.font) font = st.font;
        if (st.sizePt != null) sizePt = Number(st.sizePt);
        if (st.bold !== undefined) bold = !!st.bold;
        if (st.italic !== undefined) italic = !!st.italic;
        if (st.underline !== undefined) underline = !!st.underline;
        if (st.strike !== undefined) strike = !!st.strike;
        if (st.color) color = st.color;
        if (st.bgColor) { fill = st.bgColor; fillAlpha = 100; }
        if (st.opacity != null) alpha = Number(st.opacity);
        if (st.align) align = st.align;
        if (st.letterSpc != null) letterSpc = Number(st.letterSpc);
        if (st.lineHeight != null) lineSpcPct = Math.round(Number(st.lineHeight) * 100);
        if (st.uppercase && typeof text === 'string') text = text.toUpperCase();
      }
    }
    const id = this._id();
    const prst = radius ? 'roundRect' : 'rect';
    const fillXml = fill ? `<a:solidFill>${colorTag(fill, fillAlpha)}</a:solidFill>` : '<a:noFill/>';
    const lnXml = line
      ? `<a:ln w="${Math.round(linePt * 12700)}"><a:solidFill>${colorTag(line, 100)}</a:solidFill></a:ln>`
      : '<a:ln><a:noFill/></a:ln>';
    const rotAttr = rot ? ` rot="${Math.round(rot * 60000)}"` : '';

    const pList = paras || String(text ?? '').split(/\r?\n/).map((line) => ({
      text: line, sizePt, bold, italic, underline, strike, color, alpha, font, align, lineSpcPct, letterSpc,
    }));
    if (this.editorial && bindKey === 'heroSub' && pList.length === 1) {
      const row = pList[0];
      const pair = row.text?.match(/^(.*　　)([\u3400-\u9fff].*)$/);
      if (pair) row.runs = [{ ...row, text:pair[1] }, { ...row, text:pair[2], sizePt:sizePt * 0.72, bold:false }];
    }
    const parasXml = pList.map((p) => {
      const pAlign = p.align || align;
      const spc = p.lineSpcPct || lineSpcPct;
      const runs = p.runs || [{
        text: p.text ?? '',
        sizePt: p.sizePt ?? sizePt,
        bold: p.bold ?? bold,
        italic: p.italic ?? italic,
        underline: p.underline ?? underline,
        strike: p.strike ?? strike,
        color: p.color ?? color,
        alpha: p.alpha ?? alpha,
        font: p.font ?? font,
        letterSpc: p.letterSpc ?? letterSpc,
      }];
      const boxWidthPt = Math.max(20, (w / 100) * 1496.6 - ((padL * 2) / 12700));
      const estimateRunWidthPt = (str, pt, isBold) => {
        let sum = 0;
        for (const ch of Array.from(String(str || ''))) {
          const cp = ch.codePointAt(0) || 0;
          if (cp >= 0x2E80) sum += 1.0; // CJK 全角
          else if (ch === ' ') sum += 0.30;
          else if (/[IJLT1.,:;'|!·]/.test(ch)) sum += 0.36;
          else if (/[MW@#%&]/.test(ch)) sum += 0.88;
          else if (/[A-Z0-9]/.test(ch)) sum += 0.64;
          else sum += 0.54;
        }
        return sum * pt * (isBold ? 1.06 : 1.0);
      };

      const runsXml = runs.map((r) => {
        const pt = r.sizePt || 14;
        const sz = Math.round(pt * 100);
        const b = r.bold ? ' b="1"' : ' b="0"';
        const it = r.italic ? ' i="1"' : '';
        const u = r.underline ? ' u="sng"' : '';
        const st = r.strike ? ' strike="sngStrike"' : '';
        let spVal = r.letterSpc ? Math.round(Number(r.letterSpc) * (this.enPrimary ? 100 / 1.283 : 75)) : 0;
        // 字符级两端均匀分布（algn="dist"）：同时计算精确安全字距 spc（留 8% 余量永不折行），
        // 确保 PowerPoint 原生激活「分散对齐」的同时，WPS/Keynote/QuickLook 对纯英文也严格铺满整个文本框！
        if (pAlign === 'dist' && runs.length === 1 && !r.letterSpc) {
          const chars = Array.from(String(r.text || '').trim());
          if (chars.length >= 2) {
            const estW = estimateRunWidthPt(chars.join(''), pt, !!r.bold);
            const remPt = boxWidthPt - estW;
            if (remPt > 2) {
              // 除以 chars.length（含末字尾距），保证在 Keynote/QuickLook 永不溢出折行，同时在 PowerPoint 由 algn="dist" 精准撑满两端
              const perGapPt = (remPt * 0.86) / chars.length;
              spVal = Math.max(0, Math.min(3600, Math.round(perGapPt * 100)));
            }
          }
        }
        const sp = spVal ? ` spc="${spVal}"` : '';
        const rawFont = String(r.font || '微软雅黑');
        const isYaHei = /yahei|微软雅黑/i.test(rawFont);
        const latinFn = esc(isYaHei ? 'Microsoft YaHei' : rawFont);
        const eaFn = esc(isYaHei ? '微软雅黑' : rawFont);
        return `<a:r><a:rPr lang="zh-CN" sz="${sz}"${b}${it}${u}${st}${sp} dirty="0"><a:solidFill>${colorTag(r.color || 'FFFFFF', r.alpha ?? 100)}</a:solidFill><a:latin typeface="${latinFn}"/><a:ea typeface="${eaFn}"/></a:rPr><a:t>${esc(r.text || '')}</a:t></a:r>`;
      }).join('');
      return `<a:p><a:pPr algn="${pAlign}"><a:lnSpc><a:spcPct val="${Math.round(spc * 1000)}"/></a:lnSpc></a:pPr>${runsXml}</a:p>`;
    }).join('');

    this.shapes.push(`
      <p:sp>
        <p:nvSpPr><p:cNvPr id="${id}" name="${esc(name || `Text ${id}`)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm${rotAttr}><a:off x="${pxX(x)}" y="${pxY(y)}"/><a:ext cx="${pxX(w)}" cy="${pxY(h)}"/></a:xfrm>
          <a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>
          ${fillXml}${lnXml}
        </p:spPr>
        <p:txBody>
          <a:bodyPr wrap="square" lIns="${padL}" tIns="${padT}" rIns="${padL}" bIns="${padT}" anchor="${valign}"/>
          <a:lstStyle/>
          ${parasXml}
        </p:txBody>
      </p:sp>`);
  }

  pic({ x, y, w, h, src, fit = 'cover', focal = null, focalX = null, focalY = null, zoom = null,
        opacity = null, saturate = null, brightness = null, contrast = null,
        rot = 0, radius = 0, border = false, borderColor = 'F9D177', name = null, imgKey = null }) {
    if (imgKey && this._slideData) {
      const lay = this._slideData._elLayout?.[`img:${imgKey}`];
      const st = this._slideData._elStyle?.[`img:${imgKey}`];
      if (lay?.hidden) return;
      if (lay) {
        if (lay.dx) x += (Number(lay.dx) / 1920) * 100;
        if (lay.dy) y += (Number(lay.dy) / 1080) * 100;
        if (lay.w > 24) w = (Number(lay.w) / 1920) * 100;
        if (lay.h > 24) h = (Number(lay.h) / 1080) * 100;
        if (lay.rot) rot = Number(lay.rot);
      }
      if (st) {
        if (st.fit) fit = st.fit;
        if (st.radius != null) radius = Number(st.radius);
        if (st.border) { border = true; if (st.borderColor) borderColor = st.borderColor; }
      }
    }
    const m = this._addMedia(src);
    if (!m) return;
    const id = this._id();
    const fX = Number(focalX ?? focal?.x ?? 50);
    const fY = Number(focalY ?? focal?.y ?? 50);
    const fZ = Math.max(0.3, Math.min(4.0, Number(zoom ?? focal?.zoom ?? 1)));
    const fOp = Math.max(0, Math.min(100, Number(opacity ?? focal?.opacity ?? 100)));
    const fSat = Math.max(0, Math.min(200, Number(saturate ?? focal?.saturate ?? 100)));
    const fBr = Math.max(30, Math.min(180, Number(brightness ?? focal?.brightness ?? 100)));
    const fCt = Math.max(40, Math.min(180, Number(contrast ?? focal?.contrast ?? 100)));

    let fx = x, fy = y, fw = w, fh = h;
    let srcRectXml = '<a:srcRect/>';

    const boxPxW = (w / 100) * 1920;
    const boxPxH = (h / 100) * 1080;
    const boxRatio = boxPxW / Math.max(1, boxPxH);
    const imgRatio = m.w / Math.max(1, m.h);

    if (fit === 'contain') {
      if (imgRatio > boxRatio) {
        const nh = (boxPxW / imgRatio) / 1080 * 100;
        fy = y + (h - nh) / 2;
        fh = nh;
      } else {
        const nw = (boxPxH * imgRatio) / 1920 * 100;
        fx = x + (w - nw) / 2;
        fw = nw;
      }
      if (Math.abs(fZ - 1) > 0.01 || Math.abs(fX - 50) > 0.5 || Math.abs(fY - 50) > 0.5) {
        const vis = 1 / fZ;
        const dx = (fX - 50) / 100;
        const dy = (fY - 50) / 100;
        const clampCrop = (v) => Math.max(-150000, Math.min(95000, Math.round(v)));
        const l = clampCrop(((1 - vis) / 2 - dx * vis) * 100000);
        const r = clampCrop(((1 - vis) / 2 + dx * vis) * 100000);
        const t = clampCrop(((1 - vis) / 2 - dy * vis) * 100000);
        const b = clampCrop(((1 - vis) / 2 + dy * vis) * 100000);
        srcRectXml = `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
      }
    } else {
      let baseVisW = 1, baseVisH = 1;
      if (imgRatio > boxRatio) {
        baseVisW = boxRatio / imgRatio;
      } else {
        baseVisH = imgRatio / boxRatio;
      }
      const ux = Math.max(0, Math.min(1, fX / 100));
      const uy = Math.max(0, Math.min(1, fY / 100));
      const visW = baseVisW / fZ;
      const visH = baseVisH / fZ;
      const clampCrop = (v) => Math.max(-150000, Math.min(95000, Math.round(v)));
      let l, r, t, b;
      if (fZ >= 1) {
        const remW = Math.max(0, 1 - visW);
        const remH = Math.max(0, 1 - visH);
        l = clampCrop(ux * remW * 100000);
        r = clampCrop((1 - ux) * remW * 100000);
        t = clampCrop(uy * remH * 100000);
        b = clampCrop((1 - uy) * remH * 100000);
      } else {
        l = clampCrop(((1 - visW) / 2) * 100000);
        r = clampCrop(((1 - visW) / 2) * 100000);
        t = clampCrop(((1 - visH) / 2) * 100000);
        b = clampCrop(((1 - visH) / 2) * 100000);
      }
      srcRectXml = `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
    }

    const blipFx = [];
    if (fOp < 99.5) blipFx.push(`<a:alphaModFix amt="${Math.round(fOp * 1000)}"/>`);
    if (Math.abs(fBr - 100) > 1 || Math.abs(fCt - 100) > 1) {
      blipFx.push(`<a:lum bright="${Math.round((fBr - 100) * 1000)}" contrast="${Math.round((fCt - 100) * 1000)}"/>`);
    }
    if (fSat <= 2) {
      blipFx.push('<a:grayscl/>');
    } else if (Math.abs(fSat - 100) > 1) {
      blipFx.push(`<a:hsl sat="${Math.round((fSat - 100) * 1000)}"/>`);
    }
    const blipXml = blipFx.length
      ? `<a:blip r:embed="${m.rid}">${blipFx.join('')}</a:blip>`
      : `<a:blip r:embed="${m.rid}"/>`;
    const rotAttr = rot ? ` rot="${Math.round(rot * 60000)}"` : '';
    const prstGeom = radius > 0
      ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50000, Math.round(radius * 550))}"/></a:avLst></a:prstGeom>`
      : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
    const lnXml = border ? `<a:ln w="19050"><a:solidFill>${colorTag(borderColor, 82)}</a:solidFill></a:ln>` : '';

    this.shapes.push(`
      <p:pic>
        <p:nvPicPr><p:cNvPr id="${id}" name="${esc(name || `Pic ${id}`)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
        <p:blipFill>
          ${blipXml}
          ${srcRectXml}
          <a:stretch><a:fillRect/></a:stretch>
        </p:blipFill>
        <p:spPr>
          <a:xfrm${rotAttr}><a:off x="${pxX(fx)}" y="${pxY(fy)}"/><a:ext cx="${pxX(fw)}" cy="${pxY(fh)}"/></a:xfrm>
          ${prstGeom}${lnXml}
        </p:spPr>
      </p:pic>`);
  }

  // 原生圆形点标（T09 道闸/门禁/消防口等单点标注）
  dotMarker({ x, y, w, h, pt, color = 'FF00FF', radiusPx = 11, name = null }) {
    if (!pt || pt.length < 2) return;
    const id = this._id();
    const cx = x + (pt[0] / 100) * w;
    const cy = y + (pt[1] / 100) * h;
    const dw = (radiusPx * 2 / 1920) * 100;
    const dh = (radiusPx * 2 / 1080) * 100;
    this.shapes.push(`
      <p:sp>
        <p:nvSpPr><p:cNvPr id="${id}" name="${esc(name || `Dot ${id}`)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="${pxX(cx - dw / 2)}" y="${pxY(cy - dh / 2)}"/><a:ext cx="${pxX(dw)}" cy="${pxY(dh)}"/></a:xfrm>
          <a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>
          <a:solidFill>${colorTag(color, 95)}</a:solidFill>
          <a:ln w="25400"><a:solidFill>${colorTag('FFFFFF', 100)}</a:solidFill></a:ln>
        </p:spPr>
      </p:sp>`);
  }

  // 原生可编辑自由多边形/折线箭头/平滑贝塞尔曲线（a:custGeom + a:cubicBezTo，零 SVG 转图！）
  customVector({ x, y, w, h, points, closed = false, smooth = false, fill = null, fillAlpha = 35,
                 line = 'F79646', linePt = 4, dash = 'solid', arrowEnd = false, dotStart = false, name = null }) {
    if (!points || points.length < 2) return;
    const useSmooth = !!smooth && points.length >= 3;
    const bezSegs = [];
    const allCoords = [...points];

    if (useSmooth) {
      const n = points.length;
      const segCount = closed ? n : n - 1;
      for (let i = 0; i < segCount; i++) {
        const p0 = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)];
        const p1 = points[i];
        const p2 = points[(i + 1) % n];
        const p3 = closed ? points[(i + 2) % n] : points[Math.min(n - 1, i + 2)];
        const cp1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
        const cp2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
        bezSegs.push([cp1, cp2, p2]);
        allCoords.push(cp1, cp2);
      }
    }

    const xs = allCoords.map((p) => p[0]);
    const ys = allCoords.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = Math.max(0.5, maxX - minX);
    const spanY = Math.max(0.5, maxY - minY);

    const bx = x + (minX / 100) * w;
    const by = y + (minY / 100) * h;
    const bw = Math.max(0.3, (spanX / 100) * w);
    const bh = Math.max(0.3, (spanY / 100) * h);
    const toL = (p) => [
      Math.round(((p[0] - minX) / spanX) * 10000),
      Math.round(((p[1] - minY) / spanY) * 10000),
    ];

    let pathCmds = '';
    if (useSmooth) {
      const [sx, sy] = toL(points[0]);
      pathCmds = `<a:moveTo><a:pt x="${sx}" y="${sy}"/></a:moveTo>`
        + bezSegs.map(([c1, c2, end]) => {
          const [c1x, c1y] = toL(c1);
          const [c2x, c2y] = toL(c2);
          const [ex, ey] = toL(end);
          return `<a:cubicBezTo><a:pt x="${c1x}" y="${c1y}"/><a:pt x="${c2x}" y="${c2y}"/><a:pt x="${ex}" y="${ey}"/></a:cubicBezTo>`;
        }).join('') + (closed ? '<a:close/>' : '');
    } else {
      pathCmds = points.map((p, idx) => {
        const [lx, ly] = toL(p);
        return idx === 0
          ? `<a:moveTo><a:pt x="${lx}" y="${ly}"/></a:moveTo>`
          : `<a:lnTo><a:pt x="${lx}" y="${ly}"/></a:lnTo>`;
      }).join('') + (closed ? '<a:close/>' : '');
    }

    const id = this._id();
    const fillXml = fill ? `<a:solidFill>${colorTag(fill, fillAlpha)}</a:solidFill>` : '<a:noFill/>';
    const dashXml = dash && dash !== 'solid' ? `<a:prstDash val="${dash}"/>` : '';
    const headXml = dotStart ? '<a:headEnd type="oval" w="med" len="med"/>' : '';
    const tailXml = arrowEnd ? '<a:tailEnd type="stealth" w="med" len="med"/>' : '';

    this.shapes.push(`
      <p:sp>
        <p:nvSpPr><p:cNvPr id="${id}" name="${esc(name || `Vector ${id}`)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="${pxX(bx)}" y="${pxY(by)}"/><a:ext cx="${pxX(bw)}" cy="${pxY(bh)}"/></a:xfrm>
          <a:custGeom>
            <a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="0" b="0"/>
            <a:pathLst><a:path w="10000" h="10000">${pathCmds}</a:path></a:pathLst>
          </a:custGeom>
          ${fillXml}
          <a:ln w="${Math.round(linePt * 12700)}" cap="rnd">
            <a:solidFill>${colorTag(line, 100)}</a:solidFill>
            ${dashXml}${headXml}${tailXml}
          </a:ln>
        </p:spPr>
      </p:sp>`);
  }

  // 原生修改圈注层（红框 / 圆圈 / 引线箭头+文字气泡，全原生 PPT 形状）
  annotationOverlay(ann, idx) {
    if (!ann) return;
    const clr = hexClean(ann.color || 'FF3B30', 'FF3B30');
    if (ann.kind === 'rect' || ann.kind === 'ellipse') {
      const id = this._id();
      const prst = ann.kind === 'ellipse' ? 'ellipse' : 'roundRect';
      this.shapes.push(`
        <p:sp>
          <p:nvSpPr><p:cNvPr id="${id}" name="Annotation_${ann.kind}_${idx + 1}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr>
            <a:xfrm><a:off x="${pxX(ann.x)}" y="${pxY(ann.y)}"/><a:ext cx="${pxX(Math.max(1, ann.w))}" cy="${pxY(Math.max(1, ann.h))}"/></a:xfrm>
            <a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>
            <a:solidFill>${colorTag(clr, 8)}</a:solidFill>
            <a:ln w="${Math.round(2.6 * 12700)}"><a:solidFill>${colorTag(clr, 100)}</a:solidFill></a:ln>
          </p:spPr>
        </p:sp>`);
      const annLbl = ann.label || ann.text || '';
      if (annLbl) {
        this.text({
          x: ann.x, y: Math.max(0.5, ann.y - 3.3), w: Math.max(11, Math.min(28, annLbl.length * 1.15 + 3)), h: 3.0,
          text: annLbl, sizePt: 11.5, bold: true, color: 'FFFFFF', fill: clr, fillAlpha: 94, radius: true, align: 'ctr', padL: 45720, padT: 15000,
          name: `AnnotationLabel_${idx + 1}`,
        });
      }
    } else if (ann.kind === 'callout') {
      const x1 = ann.x1 ?? ann.x ?? 40, y1 = ann.y1 ?? ann.y ?? 30;
      const x2 = ann.x2 ?? (x1 + 10), y2 = ann.y2 ?? (y1 + 10);
      this.customVector({
        x: 0, y: 0, w: 100, h: 100,
        points: [[x1, y1], [x2, y2]],
        line: clr, linePt: 2.6, arrowEnd: true, name: `CalloutArrow_${idx + 1}`,
      });
      const lbl = ann.label || ann.text || '修改说明';
      const bw = Math.max(10, Math.min(28, lbl.length * 1.15 + 3.5));
      this.text({
        x: Math.max(0.5, Math.min(99 - bw, x1 - bw / 2)),
        y: Math.max(0.5, y1 - 3.2),
        w: bw, h: 3.2,
        text: lbl, sizePt: 11.5, bold: true, color: 'FFFFFF', fill: clr, fillAlpha: 95, radius: true, align: 'ctr', padL: 50000, padT: 15000,
        name: `CalloutTag_${idx + 1}`,
      });
    }
  }

  northArrowGroup({ x, y, w, h }) {
    const gid = this._id();
    const idL = this._id(), idR = this._id(), idTxt = this._id();
    const gx = pxX(x), gy = pxY(y), gw = pxX(w), gh = pxY(h);
    const arrowH = Math.round(gh * 0.72);
    const halfW = Math.round(gw / 2);
    this.shapes.push(`
      <p:grpSp>
        <p:nvGrpSpPr><p:cNvPr id="${gid}" name="NorthArrow ${gid}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
        <p:grpSpPr>
          <a:xfrm><a:off x="${gx}" y="${gy}"/><a:ext cx="${gw}" cy="${gh}"/><a:chOff x="0" y="0"/><a:chExt cx="${gw}" cy="${gh}"/></a:xfrm>
        </p:grpSpPr>
        <p:sp>
          <p:nvSpPr><p:cNvPr id="${idL}" name="NorthL"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr>
            <a:xfrm><a:off x="0" y="0"/><a:ext cx="${halfW}" cy="${arrowH}"/></a:xfrm>
            <a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="0" b="0"/>
              <a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="100" y="0"/></a:moveTo><a:lnTo><a:pt x="0" y="100"/></a:lnTo><a:lnTo><a:pt x="100" y="80"/></a:lnTo><a:close/></a:path></a:pathLst>
            </a:custGeom>
            <a:solidFill>${colorTag('F2F2F2')}</a:solidFill>
            <a:ln w="9525"><a:solidFill>${colorTag('FFFFFF')}</a:solidFill></a:ln>
          </p:spPr>
        </p:sp>
        <p:sp>
          <p:nvSpPr><p:cNvPr id="${idR}" name="NorthR"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr>
            <a:xfrm><a:off x="${halfW}" y="0"/><a:ext cx="${halfW}" cy="${arrowH}"/></a:xfrm>
            <a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="0" b="0"/>
              <a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="100" y="100"/></a:lnTo><a:lnTo><a:pt x="0" y="80"/></a:lnTo><a:close/></a:path></a:pathLst>
            </a:custGeom>
            <a:solidFill>${colorTag('181818')}</a:solidFill>
            <a:ln w="9525"><a:solidFill>${colorTag('D9D9D9')}</a:solidFill></a:ln>
          </p:spPr>
        </p:sp>
        <p:sp>
          <p:nvSpPr><p:cNvPr id="${idTxt}" name="NorthTxt"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="0" y="${arrowH}"/><a:ext cx="${gw}" cy="${gh - arrowH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
          <p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/>
            <a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="1200" b="1"><a:solidFill>${colorTag('FFFFFF')}</a:solidFill><a:latin typeface="微软雅黑"/></a:rPr><a:t>N</a:t></a:r></a:p>
          </p:txBody>
        </p:sp>
      </p:grpSp>`);
  }

  viewCone({ cx, cy, sizeW = 4.2, sizeH = 7.4, angleDeg = -32 }) {
    const idTri = this._id();
    const idDot = this._id();
    const rot = Math.round((((angleDeg % 360) + 360) % 360) * 60000);
    const rad = (angleDeg * Math.PI) / 180;
    const dist = sizeH * 0.44;
    const tx = cx - Math.sin(rad) * dist * (1080 / 1920) - sizeW / 2;
    const ty = cy + Math.cos(rad) * dist - sizeH / 2;

    this.shapes.push(`
      <p:sp>
        <p:nvSpPr><p:cNvPr id="${idTri}" name="ViewCone ${idTri}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm rot="${rot}"><a:off x="${pxX(tx)}" y="${pxY(ty)}"/><a:ext cx="${pxX(sizeW)}" cy="${pxY(sizeH)}"/></a:xfrm>
          <a:prstGeom prst="triangle"><a:avLst/></a:prstGeom>
          <a:gradFill flip="none" rotWithShape="1">
            <a:gsLst>
              <a:gs pos="0">${colorTag(this.t.coneStart, 92)}</a:gs>
              <a:gs pos="52000">${colorTag(this.t.coneStart, 45)}</a:gs>
              <a:gs pos="100000">${colorTag('FFFFFF', 10)}</a:gs>
            </a:gsLst>
            <a:lin ang="5400000" scaled="1"/>
          </a:gradFill>
          <a:ln w="12700"><a:solidFill>${colorTag(this.t.coneStroke, 95)}</a:solidFill></a:ln>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="${idDot}" name="CameraDot ${idDot}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="${pxX(cx - 0.35)}" y="${pxY(cy - 0.62)}"/><a:ext cx="${pxX(0.7)}" cy="${pxY(1.24)}"/></a:xfrm>
          <a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>
          <a:solidFill>${colorTag('FFFFFF')}</a:solidFill>
          <a:ln w="19050"><a:solidFill>${colorTag(this.t.coneStroke)}</a:solidFill></a:ln>
        </p:spPr>
      </p:sp>`);
  }

  table({ x, y, w, h, rows, darkMode = false, fontSizePt = 10 }) {
    if (!rows || !rows.length) return;
    const id = this._id();
    const colCount = Math.max(...rows.map((r) => r.length));
    const totalW = pxX(w);
    const totalH = pxY(h);
    const colW = Math.round(totalW / colCount);
    const rowH = Math.round(totalH / rows.length);

    const gridCols = Array.from({ length: colCount }, () => `<a:gridCol w="${colW}"/>`).join('');
    const bdClr = darkMode ? '444444' : 'D0D0D0';
    const trsXml = rows.map((row, ri) => {
      const isHeader = ri === 0;
      const isTotal = ri === rows.length - 1 && /合计|总计|小计/.test(String(row[0] || '') + String(row[1] || ''));
      const isSec = !isHeader && !isTotal && /^[一二三四五六七八九十]$/.test(String(row[0] || '').trim());

      const tcsXml = Array.from({ length: colCount }, (_, ci) => {
        const val = row[ci] ?? '';
        let fillHex = darkMode ? null : 'FFFFFF';
        let txtHex = darkMode ? 'FFFFFF' : '111111';
        let bold = isHeader || isTotal || isSec;
        if (!darkMode) {
          if (isHeader) fillHex = 'DBEEF4';
          else if (isTotal) fillHex = 'FFF2CC';
          else if (isSec) fillHex = 'F7F7F7';
        } else {
          if (isHeader) { fillHex = '1A1D24'; txtHex = this.t.primary; }
          else if (ci === 2) { txtHex = this.t.eco; bold = true; }
        }
        const align = ci === 0 ? 'ctr' : (/^[\d,.-]+$/.test(String(val).trim()) ? 'r' : 'l');
        const fillXml = fillHex ? `<a:solidFill>${colorTag(fillHex)}</a:solidFill>` : '<a:noFill/>';
        const bdXml = ['lnL', 'lnR', 'lnT', 'lnB'].map((t) =>
          `<a:${t} w="6350"><a:solidFill>${colorTag(bdClr)}</a:solidFill></a:${t}>`
        ).join('');
        return `<a:tc>
          <a:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>
            <a:p><a:pPr algn="${align}"/><a:r><a:rPr lang="zh-CN" sz="${Math.round(fontSizePt * 100)}"${bold ? ' b="1"' : ''}><a:solidFill>${colorTag(txtHex)}</a:solidFill><a:latin typeface="微软雅黑"/><a:ea typeface="微软雅黑"/></a:rPr><a:t>${esc(val)}</a:t></a:r></a:p>
          </a:txBody>
          <a:tcPr marL="45720" marR="45720" marT="22860" marB="22860" anchor="ctr">${bdXml}${fillXml}</a:tcPr>
        </a:tc>`;
      }).join('');
      return `<a:tr h="${rowH}">${tcsXml}</a:tr>`;
    }).join('');

    this.shapes.push(`
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="${pxX(x)}" y="${pxY(y)}"/><a:ext cx="${totalW}" cy="${totalH}"/></p:xfrm>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
          <a:tbl><a:tblPr firstRow="1" bandRow="0"/><a:tblGrid>${gridCols}</a:tblGrid>${trsXml}</a:tbl>
        </a:graphicData></a:graphic>
      </p:graphicFrame>`);
  }

  chromeHeader(titleZh, titleEn, wide = true) {
    if (this.editorial) {
      const heading={x:1.9,w:21.3,font:'Microsoft YaHei',align:'l',padL:0,padT:0,lineSpcPct:100};
      this.text({...heading,y:4.05,h:3.8,text:titleZh,sizePt:17.5,bold:true,letterSpc:0.6,color:this.t.headerZh,name:'Title',bindKey:'titleZh'});
      if (titleEn) this.text({...heading,y:8.45,h:2.65,text:titleEn,sizePt:11,letterSpc:1.35,color:this.t.textBody,name:'Subtitle',bindKey:'titleEn'});
      return;
    }
    if (this.enPrimary) {
      this.text({ x: 1.9, y: 4.5, w: 19.2, h: 3.5, text: titleZh, sizePt: 15.5, bold: true, font: 'Microsoft YaHei', color: this.t.headerZh, align: 'l', padL: 0, padT: 0, name: 'HeaderZh', bindKey: 'titleZh' });
      if (titleEn) {
        this.text({ x: 1.9, y: 8.3, w: 19.2, h: 2.2, text: String(titleEn), sizePt: 9.2, bold: false, font: 'Microsoft YaHei', color: this.t.headerEn, align: 'l', padL: 0, padT: 0, name: 'HeaderEn', bindKey: 'titleEn' });
      }
      return;
    }
    const w = wide ? 15.8 : 11.4;
    this.text({ x: 1.9, y: 4.5, w, h: 3.5, text: titleZh, sizePt: 19.5, bold: true, font: 'Microsoft YaHei', color: this.t.headerZh, align: 'dist', padL: 0, padT: 0, name: 'HeaderZh', bindKey: 'titleZh' });
    if (titleEn) {
      this.text({ x: 1.9, y: 8.3, w, h: 2.2, text: String(titleEn).toUpperCase(), sizePt: 9.2, bold: false, font: 'Microsoft YaHei', color: this.t.headerEn, align: 'dist', padL: 0, padT: 0, name: 'HeaderEn', bindKey: 'titleEn' });
    }
  }

  chromeFooter(footerEn, placement = {}) {
    if (!footerEn) return;
    if (this.enPrimary) {
      this.text({
        ...englishFooter(footerEn), x:placement.x ?? 15, y:94.6, w:placement.w ?? 70, h:3,
        font:'Microsoft YaHei', color:placement.color ?? this.t.textBody, align:'ctr',
        lineSpcPct:100, padL:0, padT:0, name:'FooterEn'
      });
      return;
    }
    this.text({ x: 29.2, y: 95.1, w: 41.6, h: 2.3, text: String(footerEn).toUpperCase(), sizePt: 8.6, bold: false, font: 'Microsoft YaHei', color: this.t.textSec, align: 'dist', padL: 0, padT: 0, name: 'FooterEn' });
  }

  chromeLogo(globalCfg, x, y, w, h, align = 'r') {
    if (globalCfg.logoMode === 'none') return;
    if (globalCfg.logoMode === 'topd') {
      const boxW = Math.max(w, 22.0);
      const boxX = align === 'ctr' ? (x + w / 2 - boxW / 2) : (align === 'r' ? (x + w - boxW) : x);
      this.text({
        x: boxX, y, w: boxW, h, align, name: 'BrandLogoTOPD',
        paras: [{
          align,
          runs: [
            { text: 'T', sizePt: 11, bold: true, font: 'Microsoft YaHei', color: this.t.primary },
            { text: 'errain', sizePt: 8.5, font: 'Microsoft YaHei', color: this.t.textBody },
            { text: '.O', sizePt: 11, bold: true, font: 'Microsoft YaHei', color: this.t.primary },
            { text: 'rganic', sizePt: 8.5, font: 'Microsoft YaHei', color: this.t.textBody },
            { text: '.P', sizePt: 11, bold: true, font: 'Microsoft YaHei', color: this.t.primary },
            { text: 'erception', sizePt: 8.5, font: 'Microsoft YaHei', color: this.t.textBody },
            { text: '.D', sizePt: 11, bold: true, font: 'Microsoft YaHei', color: this.t.primary },
            { text: 'esign', sizePt: 8.5, font: 'Microsoft YaHei', color: this.t.textBody },
          ]
        }]
      });
    } else if (globalCfg.logoMode === 'custom' && globalCfg.customLogo) {
      this.pic({ x, y, w, h, src: globalCfg.customLogo, fit: 'contain', name: 'BrandLogoCustom' });
    } else if (globalCfg.logoMode === 'great-landscape') {
      this.pic({ x, y, w, h, src: 'library/logos/great_landscape_light.png', fit: 'contain', name: 'BrandLogoGL' });
    }
  }

  toXml() {
    if (this.isLayout) {
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1" showMasterSp="1">
  <p:cSld name="${esc(this.layoutName)}">
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${this.shapes.join('\n')}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;
    }
    // Slide 省略 <p:bg>，严格继承 slideMaster1.xml 的全局深色画布背景与 slideLayoutN.xml 的固定图层
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" showMasterSp="1">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${this.shapes.join('\n')}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
  }

  toRelsXml() {
    const base = this.isLayout
      ? `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>`
      : `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout${this.layoutIdx}.xml"/>`;
    const extra = this.rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"/>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${base}${extra}</Relationships>`;
  }
}

/* ---------- 结构化母版/版式注册中心 (确保同类页面共享同一份 slideLayout) ---------- */
class LayoutRegistry {
  constructor(theme, mediaManager) {
    this.t = theme;
    this.mm = mediaManager;
    this.layouts = []; // [{ idx: 1..N, key, name, builder }]
    this.byKey = new Map();
    // Layout 1 始终为「空白深色母版」
    this.ensure('blank', '空白深色母版', () => {});
  }

  ensure(key, name, populateFn) {
    if (this.byKey.has(key)) return this.byKey.get(key);
    const idx = this.layouts.length + 1;
    const builder = new NativeCanvasBuilder(this.t, this.mm, { isLayout: true, layoutName: name, layoutIdx: idx });
    populateFn(builder);
    const entry = { idx, key, name, builder };
    this.layouts.push(entry);
    this.byKey.set(key, entry);
    return entry;
  }
}

// 辅助：解析 T09 矢量与图例的绑定样式（闭环同步）
function resolveVectorStyle(v, legendLines) {
  const lg = v.legendId && Array.isArray(legendLines)
    ? legendLines.find((item) => item.id === v.legendId)
    : null;
  if (lg && lg.visible === false) return null; // 图例被隐藏则导出时自动跳过
  return {
    kind: lg?.kind || v.kind || 'line',
    color: lg?.color || v.color || 'F79646',
    width: lg?.width ?? v.width ?? 4.5,
    dash: lg?.dash || v.dash || 'solid',
    arrow: lg ? !!lg.arrow : !!v.arrow,
    dotStart: lg ? !!lg.dotStart : !!v.dotStart,
    smooth: lg ? !!lg.smooth : !!v.smooth,
    fillAlpha: lg?.fillAlpha ?? v.fillAlpha ?? 32,
  };
}

function renderSlideModel(sb, slide, deck, layoutRegistry) {
  const d = slide.data || {};
  const g = deck.global || {};
  const footer = deck.meta?.footerEn || '';
  const t = sb.t;
  sb._slideData = d;
  sb.enPrimary = deck?.meta?.lang === 'en';
  sb.editorial = editorialMode(deck);
  const resolveBgFocal = () => (d.useGlobalBgAdjust === false ? (d.bgFocal || {}) : (g.backdropFocal || d.bgFocal || {}));
  const focalSig = (f) => `${f?.x ?? 50},${f?.y ?? 50},${f?.zoom ?? 1},${f?.opacity ?? 100},${f?.saturate ?? 100},${f?.brightness ?? 100},${f?.contrast ?? 100}`;

  const withFooter = sb.editorial && deck.meta.footerAll === true && !!footer;
  const spread = sb.editorial && pictureSpread(slide.type,d,withFooter);
  if (spread) {
    const full = {x:0,y:0,w:100,h:100};
    if (spread.image.fit==='contain') sb.rect({...full,fill:spread.background,name:'Drawing background'});
    sb.pic({...spread.image,name:'Main image'});
    if (spread.stops.length) sb.gradientMask({...full,angDeg:90,stops:spread.stops,name:'Caption shading'});
    for (const rule of spread.rules) sb.rect({...rule,name:'Legend colour'});
    for (const b of spread.fields) sb.text({...b,name:b.bindKey,font:'Microsoft YaHei',padL:0,padT:0});
  } else switch (slide.type) {
    case 'T01': {
      const isPutian = g.theme === 'deep-teal-gold';
      const coverLayout = d.layout || 'classic';
      const bgSrc = d.bg || g.backdropCover;
      const bgF = resolveBgFocal();
      const layKey = `t01:${coverLayout}|${g.theme}|${bgSrc}|${focalSig(bgF)}|${g.logoMode}|${g.customLogo || ''}`;
      const lay = layoutRegistry.ensure(layKey, '封面主视觉母版', (lb) => {
        if (coverLayout === 'editorial-left') {
          lb.picComposited({
            x: 0, y: 0, w: 100, h: 100, src: bgSrc, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'CoverBackdrop',
            masks: [
              { x: 0, y: 0, w: 56, h: 100, angDeg: 0, stops: [{ pos: 0, alpha: 92 }, { pos: 55, alpha: 62 }, { pos: 100, alpha: 0 }] },
              { x: 0, y: 78, w: 100, h: 22, angDeg: 270, stops: [{ pos: 0, alpha: 68 }, { pos: 100, alpha: 0 }] },
            ],
          });
          lb.rect({ x: 5.4, y: 24.0, w: 0.14, h: 42.0, fill: t.primary, name: 'CoverVertAxis' });
          lb.rect({ x: 7.4, y: 60.5, w: 6.3, h: 0.2, fill: t.primary, name: 'CoverShortRule' });
          lb.chromeLogo(g, 7.4, 86.6, 15.5, 4.9, 'l');
        } else if (coverLayout === 'cinema-bottom') {
          lb.picComposited({
            x: 0, y: 0, w: 100, h: 100, src: bgSrc, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'CoverBackdrop',
            masks: [
              { x: 0, y: 0, w: 100, h: 20, angDeg: 90, stops: [{ pos: 0, alpha: 62 }, { pos: 100, alpha: 0 }] },
              { x: 0, y: 56, w: 100, h: 44, angDeg: 270, stops: [{ pos: 0, alpha: 96 }, { pos: 50, alpha: 65 }, { pos: 100, alpha: 0 }] },
            ],
          });
          lb.rect({ x: 4.5, y: 73.5, w: 91.0, h: 0.16, fill: t.primary, name: 'CoverCinemaRule' });
          lb.chromeLogo(g, 81.0, 4.5, 14.5, 4.6, 'r');
        } else {
          if (isPutian) {
            lb.picComposited({
              x: 0, y: 0, w: 34, h: 100, src: bgSrc, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'CoverBackdrop',
              masks: [{ x: 0, y: 0, w: 100, h: 100, angDeg: 0, stops: [{ pos: 0, alpha: 0 }, { pos: 92, alpha: 100 }] }],
            });
          } else {
            lb.picComposited({
              x: 0, y: 0, w: 100, h: 100, src: bgSrc, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'CoverBackdrop',
              masks: [
                { x: 0, y: 0, w: 100, h: 45.3, angDeg: 90, stops: [{ pos: 0, alpha: 100 }, { pos: 100, alpha: 0 }] },
                { x: 0, y: 55.9, w: 100, h: 44.1, angDeg: 270, stops: [{ pos: 0, alpha: 100 }, { pos: 100, alpha: 0 }] },
              ],
            });
          }
          lb.rect({ x: sb.enPrimary ? 53.85 : 54.2, y: sb.enPrimary ? 45.15 : 46.6, w: 1.5, h: 0.32, fill: t.primary, name: 'CoverWingL1' });
          lb.rect({ x: sb.enPrimary ? 51.55 : 51.9, y: sb.enPrimary ? 45.82 : 47.2, w: 3.8, h: 0.32, fill: t.primary, name: 'CoverWingL2' });
          lb.rect({ x: sb.enPrimary ? 90.65 : 90.2, y: sb.enPrimary ? 45.15 : 46.6, w: 1.5, h: 0.32, fill: t.primary, name: 'CoverWingR1' });
          lb.rect({ x: sb.enPrimary ? 90.65 : 90.2, y: sb.enPrimary ? 45.82 : 47.2, w: sb.enPrimary ? 3.8 : 4.2, h: 0.32, fill: t.primary, name: 'CoverWingR2' });
          lb.rect({ x: 4.5, y: 52.9, w: 91.4, h: 0.32, fill: t.primary, name: 'CoverGoldRule' });
          lb.chromeLogo(g, 76.8, 57.8, 15.5, 4.9, 'r');
        }
      });
      sb.layoutIdx = lay.idx;

      if (coverLayout === 'editorial-left') {
        sb.text({ x: 7.4, y: 25.5, w: 40.0, h: 3.0, text: (d.subtitleEn || '').toUpperCase(), sizePt: 10.5, font: 'Microsoft YaHei', color: t.primary, align: 'l', padL: 0, name: 'CoverSubtitleEn', bindKey: 'subtitleEn' });
        sb.text({ x: 7.4, y: 34.0, w: 46.0, h: 7.2, text: d.titleLine1, sizePt: 38, bold: true, font: 'Microsoft YaHei', color: t.primary, align: 'l', padL: 0, name: 'CoverTitleLine1', bindKey: 'titleLine1' });
        sb.text({ x: 7.4, y: 43.2, w: 46.0, h: 5.0, text: d.titleLine2, sizePt: 22, bold: false, font: 'Microsoft YaHei', color: t.text, align: 'l', padL: 0, name: 'CoverTitleLine2', bindKey: 'titleLine2' });
      } else if (coverLayout === 'cinema-bottom') {
        sb.text({ x: 4.5, y: 5.5, w: 52.0, h: 2.8, text: (d.subtitleEn || '').toUpperCase(), sizePt: 9.5, font: 'Microsoft YaHei', color: t.text, align: 'l', padL: 0, name: 'CoverSubtitleEn', bindKey: 'subtitleEn' });
        sb.text({ x: 4.5, y: 76.5, w: 68.0, h: 6.8, text: d.titleLine1, sizePt: 36, bold: true, font: 'Microsoft YaHei', color: t.primary, align: 'l', padL: 0, name: 'CoverTitleLine1', bindKey: 'titleLine1' });
        sb.text({ x: 4.5, y: 84.0, w: 68.0, h: 4.2, text: d.titleLine2, sizePt: 18, bold: false, font: 'Microsoft YaHei', color: t.text, align: 'l', padL: 0, name: 'CoverTitleLine2', bindKey: 'titleLine2' });
      } else if (sb.enPrimary) {
        // The entire title box sits between both wings on the master.
        const entry = { x:56.7, w:32.6, font:'Microsoft YaHei', padL:0, padT:0, lineSpcPct:100, align:'ctr', bold:true };
        sb.text({...entry,y:35.9,h:6.6,text:d.titleLine1,sizePt:35,letterSpc:2.8,color:t.text,name:'CoverTitleLine1',bindKey:'titleLine1'});
        sb.text({...entry,y:43.15,h:4.8,text:d.titleLine2,sizePt:22,letterSpc:5.6,color:t.primary,name:'CoverTitleLine2',bindKey:'titleLine2'});
        sb.text({...entry,y:48.9,h:2.7,text:d.subtitleEn,sizePt:11,letterSpc:2.6,color:t.textSec,bold:false,name:'CoverSubtitleEn',bindKey:'subtitleEn'});
      } else {
        sb.text({ x: 57.6, y: 39.8, w: 30.3, h: 4.8, text: d.titleLine1, sizePt: 26, bold: true, font: 'Microsoft YaHei', color: t.primary, align: 'dist', padL: 0, padT: 0, name: 'CoverTitleLine1', bindKey: 'titleLine1' });
        sb.text({ x: 57.6, y: 44.8, w: 30.3, h: 4.6, text: d.titleLine2, sizePt: 24.5, bold: false, font: 'Microsoft YaHei', color: t.primary, align: 'dist', padL: 0, padT: 0, name: 'CoverTitleLine2', bindKey: 'titleLine2' });
        sb.text({ x: 57.6, y: 50.1, w: 30.3, h: 2.2, text: (d.subtitleEn || '').toUpperCase(), sizePt: 7.8, bold: false, font: 'Microsoft YaHei', color: t.text, align: 'dist', padL: 0, padT: 0, name: 'CoverSubtitleEn', bindKey: 'subtitleEn' });
      }
      break;
    }

    case 'T02': {
      const bgSrc = d.bg || g.backdropDivider;
      const bgF = resolveBgFocal();
      const lay = layoutRegistry.ensure(`t02:${bgSrc}|${focalSig(bgF)}`, '目录底图母版', (lb) => {
        lb.picComposited({
          x: 0, y: 38.2, w: 100, h: 61.8, src: bgSrc, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'TocBackdrop',
          masks: [
            { x: 0, y: 0, w: 100, h: 53.4, angDeg: 90, stops: [{ pos: 0, alpha: 100 }, { pos: 100, alpha: 0 }] },
            { x: 0, y: 64.4, w: 100, h: 35.6, angDeg: 270, stops: [{ pos: 0, alpha: 92 }, { pos: 100, alpha: 0 }] },
          ],
        });
      });
      sb.layoutIdx = lay.idx;

      sb.text({ x: sb.enPrimary ? 25.0 : 45.5, y: sb.editorial ? 28.5 : 32.5, w: sb.enPrimary ? 50.0 : 9.0, h: sb.editorial ? 5.5 : 4.5, text: d.titleZh || '目录', sizePt: 27, bold: true, font: 'Microsoft YaHei', color: t.primary, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: 'titleZh' });
      sb.text({ x: sb.enPrimary ? 25.0 : 45.5, y: sb.editorial ? 34.8 : 37.5, w: sb.enPrimary ? 50.0 : 9.0, h: 2.5, text: sb.enPrimary ? (d.titleEn || '') : (d.titleEn || 'CONTENT').toUpperCase(), sizePt: sb.enPrimary ? 12.0 : 13.5, bold: false, font: 'Microsoft YaHei', color: t.textSec, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: 'titleEn' });
      const items = d.items || [];
      const n = Math.max(1, items.length);
      const areaW = 78, startX = 11, colW = areaW / n;
      items.forEach((it, idx) => {
        const cx = startX + idx * colW;
        const midX = cx + colW / 2;
        const nameW = sb.enPrimary ? Math.min(colW * 0.92, 34.0) : Math.min(colW * 0.65, 14.0);
        const enW = sb.enPrimary ? Math.min(colW * 0.92, 34.0) : Math.min(colW * 0.78, 17.5);
        sb.text({ x: cx, y: 48.0, w: colW, h: 3.7, text: it.num, sizePt: 20, bold: true, font: 'Microsoft YaHei', color: t.primary, align: 'ctr', bindKey: `items.${idx}.num` });
        sb.text({ x: midX - nameW / 2, y: 52.8, w: nameW, h: 3.6, text: it.name, sizePt: sb.enPrimary ? 17 : 16, bold: sb.enPrimary, font: 'Microsoft YaHei', color: t.primary, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: `items.${idx}.name` });
        sb.text({ x: midX - enW / 2, y: 56.8, w: enW, h: 2.6, text: sb.enPrimary ? (it.en || '') : (it.en || '').toUpperCase(), sizePt: sb.enPrimary ? 11.0 : 9.6, bold: false, font: 'Microsoft YaHei', color: t.textSec, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: `items.${idx}.en` });
      });
      sb.chromeFooter(footer);
      break;
    }

    case 'T03': {
      const bgSrc = d.bg || g.backdropDivider;
      const bgF = resolveBgFocal();
      const lay = layoutRegistry.ensure(`divider-full:${bgSrc}|${focalSig(bgF)}`, '章节与封底渐隐母版', (lb) => {
        lb.picComposited({
          x: 0, y: 0, w: 100, h: 100, src: bgSrc, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'DividerBackdrop',
          masks: [
            { x: 0, y: 0, w: 100, h: 60.7, angDeg: 90, stops: [{ pos: 0, alpha: 100 }, { pos: 37, alpha: 49 }, { pos: 100, alpha: 0 }] },
            { x: 0, y: 39.3, w: 100, h: 60.7, angDeg: 270, stops: [{ pos: 0, alpha: 100 }, { pos: 37, alpha: 49 }, { pos: 100, alpha: 0 }] },
          ],
        });
      });
      sb.layoutIdx = lay.idx;

      sb.text({ x: sb.editorial ? 47.3 : 48.1, y: 34.8, w: sb.editorial ? 5.4 : 3.8, h: 4.0, text: d.badge || '壹', sizePt: 20, bold: true, font: 'Microsoft YaHei', color: t.primary, align: 'ctr', fill: t.secondary, fillAlpha: 50, radius: true, bindKey: 'badge' });
      sb.text({ x: sb.enPrimary ? 15.0 : 39.7, y: sb.editorial ? 43.5 : 44.4, w: sb.enPrimary ? 70.0 : 20.6, h: sb.editorial ? 5 : 4.4, text: d.titleZh || '', sizePt: sb.enPrimary ? 22 : 20, bold: true, font: 'Microsoft YaHei', color: t.primary, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: 'titleZh' });
      sb.rect({ x: 29.4, y: 50.0, w: 41.1, h: 0.14, fill: t.secondary });
      sb.text({ x: sb.enPrimary ? 15.0 : 32.0, y: 51.3, w: sb.enPrimary ? 70.0 : 36.0, h: sb.editorial ? 3 : 2.8, text: sb.enPrimary ? (d.subtitleEn || '') : (d.subtitleEn || '').toUpperCase(), sizePt: sb.enPrimary ? 11.5 : 9.8, bold: false, font: 'Microsoft YaHei', color: t.textBody, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: 'subtitleEn' });
      sb.chromeFooter(footer);
      break;
    }

    case 'T04': {
      const bgSrc = d.bg || g.backdropDivider;
      const bgF = resolveBgFocal();
      const lay = layoutRegistry.ensure(`t04-banner:${bgSrc}|${focalSig(bgF)}`, '二级分区横幅母版', (lb) => {
        lb.picComposited({
          x: 0, y: 0, w: 100, h: 61.7, src: bgSrc, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'SubDividerBanner', cssPosition: sb.enPrimary,
          masks: [
            { x: 0, y: 0, w: 100, h: 53.5, angDeg: 90, stops: [{ pos: 0, alpha: 100 }, { pos: 100, alpha: 0 }] },
            { x: 0, y: 46.8, w: 100, h: 53.2, angDeg: 270, stops: [{ pos: 0, alpha: 100 }, { pos: 100, alpha: 0 }] },
          ],
        });
      });
      sb.layoutIdx = lay.idx;

      sb.text({ x: sb.enPrimary ? 12.0 : 39.7, y: sb.editorial ? 68.2 : 69.8, w: sb.enPrimary ? 76.0 : 20.6, h: sb.editorial ? 5.1 : 4.4, text: d.titleZh || '', sizePt: sb.enPrimary ? 22 : 20, bold: true, font: 'Microsoft YaHei', color: t.primary, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: 'titleZh' });
      sb.rect({ x: 29.4, y: sb.editorial ? 74.3 : 75.6, w: 41.1, h: 0.14, fill: t.secondary });
      sb.text({ x: sb.enPrimary ? 15.0 : 32.0, y: sb.editorial ? 75.45 : 76.9, w: sb.enPrimary ? 70.0 : 36.0, h: sb.editorial ? 3 : 2.8, text: sb.enPrimary ? (d.subtitleEn || '') : (d.subtitleEn || '').toUpperCase(), sizePt: sb.enPrimary ? 11.5 : 9.8, bold: false, font: 'Microsoft YaHei', color: t.textBody, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: 'subtitleEn' });
      sb.chromeFooter(footer);
      break;
    }

    case 'T05A': {
      sb.chromeHeader(d.titleZh || '会议纪要', d.titleEn || 'MEETING MINUTES', true);
      const makeColParas = (session, items) => {
        const ps = [{ text: session || '', sizePt: 18, bold: true, color: t.primary, align: 'l', lineSpcPct: 160 }];
        (items || []).forEach((it) => {
          ps.push({ text: it.q || '', sizePt: 15, color: t.text, align: 'l', lineSpcPct: 145 });
          ps.push({ text: it.a || '', sizePt: 15, bold: true, color: t.primary, align: 'l', lineSpcPct: 155 });
        });
        return ps;
      };
      sb.text({ x: 2.0, y: 12.2, w: 44.6, h: 80.5, valign: 't', paras: makeColParas(d.leftSession, d.leftItems) });
      sb.text({ x: 48.1, y: 12.2, w: 50.0, h: 80.5, valign: 't', paras: makeColParas(d.rightSession, d.rightItems) });
      sb.chromeFooter(footer);
      break;
    }

    case 'T05B': {
      sb.chromeHeader(d.titleZh || '会议纪要', d.titleEn || 'REVIEW CLOSURE', true);
      sb.text({ x: 19.6, y: 4.9, w: 36, h: 3.5, text: d.batchLabel || '', sizePt: 18, bold: true, color: t.primary, align: 'l' });
      const cards = d.cards || [];
      cards.slice(0, 6).forEach((c, idx) => {
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        const cx = 1.9 + col * 32.55;
        const cy = 12.6 + row * 40.0;
        sb.text({
          x: cx, y: cy, w: 31.1, h: 11.8, valign: 't',
          paras: [
            { text: c.q || '', sizePt: 13, bold: false, color: t.text, align: 'l', lineSpcPct: 125 },
            { text: c.a || '', sizePt: 12.5, bold: true, color: t.primary, align: 'l', lineSpcPct: 125 },
          ]
        });
        sb.pic({ x: cx, y: cy + 12.4, w: 15.2, h: 22.0, src: c.before, focal: c.beforeFocal });
        sb.pic({ x: cx + 15.9, y: cy + 12.4, w: 15.2, h: 22.0, src: c.after, focal: c.afterFocal });
        sb.text({ x: cx, y: cy + 35.0, w: 15.2, h: 2.6, text: '修改前', sizePt: 12, color: t.textSec, align: 'ctr' });
        sb.text({ x: cx + 15.9, y: cy + 35.0, w: 15.2, h: 2.6, text: '调整后', sizePt: 12, color: t.textSec, align: 'ctr' });
      });
      sb.chromeFooter(footer);
      break;
    }

    case 'T06': {
      sb.chromeHeader(d.titleZh || '设计调整对比', d.titleEn || 'DESIGN REVISION COMPARISON', true);
      if (d.orientation === 'vertical') {
        sb.text({ x: 1.9, y: 12.0, w: 60, h: 3.2, text: d.left?.cap || '', sizePt: 16, bold: true, color: t.primary });
        sb.pic({ x: 0, y: 15.6, w: 100, h: 36.5, src: d.left?.img, focal: d.left?.focal });
        sb.text({ x: 1.9, y: 53.5, w: 60, h: 3.2, text: d.right?.cap || '', sizePt: 16, bold: true, color: t.primary });
        sb.pic({ x: 0, y: 57.1, w: 100, h: 36.5, src: d.right?.img, focal: d.right?.focal });
      } else {
        sb.text({ x: 1.9, y: 18.5, w: 46, h: 3.2, text: d.left?.cap || '', sizePt: 16, bold: true, color: t.primary });
        sb.pic({ x: 0, y: 22.8, w: 49.6, h: 58.8, src: d.left?.img, focal: d.left?.focal });
        sb.text({ x: 1.5, y: 83.0, w: 46.6, h: 8.5, text: d.left?.note || '', sizePt: 12.5, color: t.textBody, valign: 't' });
        sb.text({ x: 52.0, y: 18.5, w: 46, h: 3.2, text: d.right?.cap || '', sizePt: 16, bold: true, color: t.primary });
        sb.pic({ x: 50.4, y: 22.8, w: 49.6, h: 58.8, src: d.right?.img, focal: d.right?.focal });
        sb.text({ x: 51.9, y: 83.0, w: 46.6, h: 8.5, text: d.right?.note || '', sizePt: 12.5, color: t.textBody, valign: 't' });
      }
      sb.chromeFooter(footer);
      break;
    }

    case 'T07A': {
      const bgF = resolveBgFocal();
      sb.picComposited({
        x: 21.8, y: 0, w: 56.5, h: 100, src: d.bg, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'ConceptHeroBg',
        masks: [
          { x: 0, y: 0, w: 42.5, h: 100, angDeg: 0, stops: [{ pos: 0, alpha: 100 }, { pos: 45, alpha: 55 }, { pos: 100, alpha: 0 }] },
          { x: 57.5, y: 0, w: 42.5, h: 100, angDeg: 180, stops: [{ pos: 0, alpha: 100 }, { pos: 45, alpha: 55 }, { pos: 100, alpha: 0 }] },
          { x: 0, y: 45, w: 100, h: 55, angDeg: 270, stops: [{ pos: 0, alpha: 100 }, { pos: 48, alpha: 52 }, { pos: 100, alpha: 0 }] },
        ],
      });
      sb.chromeHeader(d.titleZh || '景观理念', d.titleEn || 'PROJECT INTERPRETATION', true);
      sb.text({ x: sb.enPrimary ? 10.0 : 27.9, y: 53.8, w: sb.enPrimary ? 80.0 : 44.2, h: 8.5, valign: 't', text: d.heroTitle || '', sizePt: sb.enPrimary ? 54 : 80, bold: true, font: 'Microsoft YaHei', color: t.primary, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, padT: 0, name: 'ConceptHeroTitle', bindKey: 'heroTitle' });
      sb.text({ x: sb.enPrimary ? 10.0 : 19.2, y: 68.6, w: sb.enPrimary ? 80.0 : 61.5, h: 4.8, valign: 't', text: d.heroSub || '', sizePt: sb.enPrimary ? 19 : 24, bold: true, font: 'Microsoft YaHei', color: t.text, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, padT: 0, name: 'ConceptHeroSub', bindKey: 'heroSub' });
      sb.rect({ x: 9.9, y: 74.2, w: 35.3, h: 0.14, fill: t.textSec });
      sb.rect({ x: 54.9, y: 74.2, w: 35.3, h: 0.14, fill: t.textSec });
      sb.text({ x: sb.editorial ? 16 : 31.0, y: 77.5, w: sb.editorial ? 68 : 38.0, h: sb.editorial ? 11 : 6.5, valign: 't', text: d.heroEn || '', sizePt: 10, font: 'Microsoft YaHei', color: t.textMuted, align: 'ctr', padL: 0, padT: 0, name: 'ConceptHeroEn', bindKey: 'heroEn' });
      sb.chromeFooter(footer);
      break;
    }

    case 'T07B': {
      sb.chromeHeader(d.titleZh || '元素提炼', d.titleEn || 'PROJECT INTERPRETATION', true);
      const cards = d.cards || [];
      cards.slice(0, 4).forEach((c, idx) => {
        const cx = 0.9 + idx * 24.9;
        sb.pic({ x: cx, y: 25.5, w: 23.4, h: 41.6, src: c.img, focal: c.focal });
        sb.text({ x: cx, y: 69.5, w: 23.4, h: 4.2, text: c.kw || '', sizePt: 22, bold: true, font: '汉仪瑞意宋X 45W', color: t.primary, align: 'ctr' });
        sb.text({ x: cx + 6.4, y: 74.6, w: 10.6, h: 3.0, text: c.desc || '', sizePt: 14, color: t.textSec, align: 'dist', padL: 0 });
      });
      sb.chromeFooter(footer);
      break;
    }

    case 'T08': {
      sb.chromeHeader(d.titleZh || '客群分析', d.titleEn || 'AUDIENCE PROFILE', true);
      (d.pillars || []).slice(0, 3).forEach((p, idx) => {
        const py = 27.5 + idx * 19.5;
        sb.text({ x: 1.9, y: py, w: 26.8, h: 4.4, text: p.hd || '', sizePt: 24, bold: true, color: t.primary, align: 'ctr' });
        sb.text({ x: 1.9, y: py + 5.0, w: 26.8, h: 4.8, text: p.bd || '', sizePt: 18, color: t.text, align: 'ctr' });
      });
      const colXs = [30.7, 53.9, 78.8], colWs = [23.0, 24.7, 21.2];
      (d.gallery || []).slice(0, 6).forEach((gItem, idx) => {
        const col = idx % 3, row = Math.floor(idx / 3);
        const gx = colXs[col], gw = colWs[col];
        const gy = row === 0 ? 0 : 66.4, gh = row === 0 ? 66.0 : 33.6;
        sb.pic({ x: gx, y: gy, w: gw, h: gh, src: gItem.img, focal: gItem.focal });
        sb.text({ x: gx, y: gy + gh - 3.3, w: gw, h: 3.3, text: gItem.label || '', sizePt: 18, color: 'FFFFFF', align: 'ctr', fill: '000000', fillAlpha: 57 });
      });
      break;
    }

    case 'T09': {
      const planX = 29.4, planW = 70.6;
      const pos = d.cartouchePos || 'br';
      const isDim = !!d.dim;
      const effectivePlanImg = (d.useGlobalPlan !== false && g.masterplanImg) ? g.masterplanImg : d.planImg;
      const hideScale = !!d.hideScaleBar;
      const layKey = `t09:${effectivePlanImg || ''}|${focalSig(d.planFocal)}|${isDim ? 'dim' : 'bright'}|${pos}|${hideScale ? 'noscale' : 'scale'}`;
      const layName = isDim ? '总图压暗分析母版' : '总平面彩平母版';

      // 将总平面底图、80%压暗遮罩、合体指北针+比例尺图签全部放进可复用的 PowerPoint SlideLayout 母版中！
      const lay = layoutRegistry.ensure(layKey, layName, (lb) => {
        const planOp = Number(d.planFocal?.opacity ?? 100);
        if (planOp < 99.5) {
          lb.picComposited({ x: planX, y: 0, w: planW, h: 100, src: effectivePlanImg, focal: d.planFocal, bgHex: t.surface, maskHex: t.surface, name: 'MasterplanBaseImage' });
        } else {
          lb.pic({ x: planX, y: 0, w: planW, h: 100, src: effectivePlanImg, focal: d.planFocal, name: 'MasterplanBaseImage' });
        }
        if (isDim) {
          lb.rect({ x: planX, y: 0, w: planW, h: 100, fill: '000000', fillAlpha: 80, name: 'MasterplanDimOverlay' });
        }
        const cartW = hideScale ? 3.8 : 13.0;
        const cartH = 9.2;
        const cartX = pos === 'bl' ? planX + 1.4 : 100 - cartW - 1.4;
        const cartY = pos === 'tr' ? 2.2 : 100 - cartH - 2.2;
        lb.rect({ x: cartX, y: cartY, w: cartW, h: cartH, fill: '000000', fillAlpha: 55, line: 'FFFFFF', linePt: 0.75, lineAlpha: 22, radius: true, name: 'MapCartoucheBg' });
        lb.northArrowGroup({ x: cartX + (hideScale ? 1.1 : 0.9), y: cartY + 1.0, w: 1.6, h: 7.2 });
        if (!hideScale) {
          lb.pic({ x: cartX + 3.4, y: cartY + 4.4, w: 8.6, h: 3.4, src: 'library/logos/scalebar_40m.png', fit: 'contain', name: 'ScaleBar40m' });
        }
      });
      sb.layoutIdx = lay.idx;

      // Slide 本地仅放可编辑业务内容：左上页眉 + 左侧单列图例 + 彩平落点编号 / 原生可编辑分析矢量
      sb.chromeHeader(d.titleZh || '景观平面', d.titleEn || 'DESIGN PLAN', (d.titleZh || '').length >= 5);
      sb.text({ x: 3.0, y: 14.9, w: 24.5, h: 3.0, text: d.legendTitle || '丨图例说明', sizePt: 15.5, bold: true, font: 'Microsoft YaHei', color: t.primary, align: 'l', padL: 0, name: 'LegendHeading', bindKey: 'legendTitle' });

      if (d.mode === 'plan') {
        const hasTwoLine = (d.pins || []).some((p) => String(p.label || '').includes('\n'));
        const rowStep = hasTwoLine ? 6.2 : 3.8;
        const isLightPin = d.pinTheme === 'light';
        const isDarkPin = d.pinTheme === 'dark';
        const lgFill = isLightPin ? 'FFFFFF' : (isDarkPin ? '111316' : t.badgeSoft);
        const lgColor = isLightPin ? '0D1D18' : 'FFFFFF';
        const lgBd = isLightPin ? 'FFFFFF' : (isDarkPin ? 'FFFFFF' : t.badgeBd);
        const pinFill = isLightPin ? 'FFFFFF' : (isDarkPin ? '111316' : t.badgeBg);
        const pinColor = isLightPin ? '0D1D18' : 'FFFFFF';
        const pinBd = isLightPin ? '0D1D18' : (isDarkPin ? 'FFFFFF' : t.badgeBd);
        (d.pins || []).forEach((pin, idx) => {
          const ly = 19.6 + idx * rowStep;
          sb.text({ x: 3.0, y: ly + 0.3, w: 1.55, h: 2.7, text: String(pin.num ?? idx + 1), sizePt: 11.5, bold: true, font: 'Microsoft YaHei', color: lgColor, align: 'ctr', fill: lgFill, fillAlpha: isLightPin ? 100 : 88, line: lgBd, linePt: 0.9, radius: true, padL: 0, padT: 0 });
          if (sb.enPrimary && hasTwoLine) {
            const paras = String(pin.label || '').split(/\r?\n/).map((text, line) => ({
              text, sizePt:line ? 10.5 : 12.5, bold:!line, color:line ? t.textBody : t.text
            }));
            sb.text({ x:5.1, y:ly, w:22.8, h:5.4, paras, valign:'t', font:'Microsoft YaHei',
              align:'l', lineSpcPct:110, padL:0, padT:0, bindKey:`pins.${idx}.label` });
          } else {
            sb.text({ x: 5.1, y: ly, w: 22.8, h: hasTwoLine ? 5.4 : 3.0, valign: hasTwoLine ? 't' : 'ctr', text: pin.label || '', sizePt: hasTwoLine ? 11.5 : 13, font: 'Microsoft YaHei', color: t.textBody, align: 'l', lineSpcPct: 128, padL: 0, padT: 0 });
          }
          const px = planX + (pin.x / 100) * planW - 1.05;
          const py = pin.y - 1.85;
          sb.text({ x: px, y: py, w: 2.1, h: 3.7, text: String(pin.num ?? idx + 1), sizePt: 14.5, bold: true, font: 'Microsoft YaHei', color: pinColor, align: 'ctr', fill: pinFill, line: pinBd, linePt: 1.6, radius: true, padL: 0, padT: 0, name: `PinBadge_${pin.num ?? idx + 1}` });
        });
      } else {
        const visibleLegends = (d.legendLines || []).filter((lg) => lg.visible !== false);
        visibleLegends.forEach((lg, idx) => {
          const ly = 19.8 + idx * 4.2;
          if (lg.kind === 'zone') {
            sb.rect({ x: 3.0, y: ly + 0.3, w: 2.8, h: 1.5, fill: lg.color, fillAlpha: lg.fillAlpha ?? 45, line: lg.color, linePt: 1.2 });
          } else if (lg.kind === 'elevation') {
            sb.customVector({ x: 3.0, y: ly + 0.2, w: 1.2, h: 1.4, points: [[50, 100], [0, 0], [100, 0]], closed: true, fill: lg.color, fillAlpha: 95, line: lg.color, linePt: 1.0 });
            sb.customVector({ x: 3.0, y: ly + 0.2, w: 2.8, h: 0.4, points: [[0, 0], [100, 0]], line: lg.color, linePt: 1.4 });
          } else if (lg.kind === 'dot') {
            sb.dotMarker({ x: 3.0, y: ly + 0.3, w: 2.8, h: 1.5, pt: [50, 50], color: lg.color, radiusPx: 7 });
          } else {
            sb.customVector({ x: 3.0, y: ly + 0.5, w: 2.8, h: 1.0, points: [[0, 50], [100, 50]], line: lg.color, linePt: lg.width || 3.5, dash: lg.dash || 'solid', arrowEnd: !!lg.arrow });
          }
          sb.text({ x: 6.5, y: ly - 0.1, w: 21.5, h: 2.4, text: lg.label || '', sizePt: 13, color: t.textBody, align: 'l', padL: 0 });
        });

        (d.vectors || []).forEach((v, vi) => {
          if (v.kind === 'radius' && v.points?.[0]) {
            const [cx, cy] = v.points[0];
            const rx = Number(v.rxPct || 10);
            const ry = Number(v.ryPct || 12);
            const clr = hexClean(v.color || '#0A84FF');
            const ex = planX + ((cx - rx) / 100) * planW;
            const ey = cy - ry;
            const ew = ((rx * 2) / 100) * planW;
            const eh = ry * 2;
            const id = sb._id();
            sb.shapes.push(`
              <p:sp>
                <p:nvSpPr><p:cNvPr id="${id}" name="ServiceRadius_${vi + 1}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
                <p:spPr>
                  <a:xfrm><a:off x="${pxX(ex)}" y="${pxY(ey)}"/><a:ext cx="${pxX(ew)}" cy="${pxY(eh)}"/></a:xfrm>
                  <a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>
                  <a:solidFill>${colorTag(clr, Math.round((v.fillAlpha ?? 0.1) * 100))}</a:solidFill>
                  <a:ln w="${Math.round((v.width || 3) * 12700)}"><a:solidFill>${colorTag(clr, 92)}</a:solidFill><a:prstDash val="dash"/></a:ln>
                </p:spPr>
              </p:sp>`);
            sb.dotMarker({ x: planX, y: 0, w: planW, h: 100, pt: [cx, cy], color: clr, radiusPx: 7, name: `RadiusCenter_${vi + 1}` });
            if (v.label) {
              sb.text({ x: planX + (cx / 100) * planW - 10, y: Math.max(2, ey - 3.6), w: 20, h: 3.6, text: v.label, sizePt: 13, bold: true, color: clr, align: 'ctr' });
            }
            return;
          }
          const st = resolveVectorStyle(v, d.legendLines);
          if (!st) return;
          if (st.kind === 'elevation' && v.points?.[0]) {
            const [pxPct, pyPct] = v.points[0];
            const ax = planX + (pxPct / 100) * planW;
            const ay = pyPct;
            const triW = 0.95;
            const triH = 1.25;
            sb.customVector({
              x: ax - triW / 2, y: ay - triH, w: triW, h: triH,
              points: [[50, 100], [0, 0], [100, 0]],
              closed: true,
              fill: st.color,
              fillAlpha: 96,
              line: '101218',
              linePt: 0.75,
              name: `ElevationMark_${vi + 1}`,
            });
            sb.customVector({
              x: ax - triW / 2, y: ay - triH, w: 4.8, h: 0.2,
              points: [[0, 0], [100, 0]],
              line: st.color,
              linePt: 1.2,
            });
            sb.text({
              x: ax + 0.55, y: ay - triH - 1.9, w: 4.5, h: 1.85,
              text: String(v.label || '±0.00'),
              sizePt: 9.5,
              bold: true,
              font: 'Microsoft YaHei',
              color: 'FFFFFF',
              align: 'ctr',
              fill: '101218',
              fillAlpha: 84,
              line: st.color,
              linePt: 0.85,
              radius: true,
              padL: 0,
              padT: 0,
              name: `ElevationLabel_${vi + 1}`,
            });
          } else if (st.kind === 'dot' && v.points?.[0]) {
            sb.dotMarker({ x: planX, y: 0, w: planW, h: 100, pt: v.points[0], color: st.color, radiusPx: 11, name: `AnalysisDot_${vi + 1}` });
          } else {
            sb.customVector({
              x: planX, y: 0, w: planW, h: 100,
              points: v.points,
              closed: st.kind === 'zone',
              smooth: st.smooth,
              fill: st.kind === 'zone' ? st.color : null,
              fillAlpha: st.fillAlpha,
              line: st.color,
              linePt: st.width,
              dash: st.dash,
              arrowEnd: st.arrow,
              dotStart: st.dotStart,
              name: `AnalysisVector_${vi + 1}`,
            });
          }
          if (v.label && v.points?.length) {
            const cx = v.points.reduce((a, p) => a + p[0], 0) / v.points.length;
            const cy = v.points.reduce((a, p) => a + p[1], 0) / v.points.length;
            const yOff = st.kind === 'dot' ? -3.4 : -2;
            sb.text({ x: planX + (cx / 100) * planW - 7, y: cy + yOff, w: 14, h: 4, text: v.label, sizePt: 14, bold: true, color: 'FFFF00', align: 'ctr' });
          }
        });
      }
      break;
    }

    case 'T10': {
      sb.pic({ x: 0, y: 0, w: 100, h: 100, src: d.heroImg, focal: d.heroFocal });
      sb.gradientMask({ x: 0, y: 0, w: 100, h: 18, angDeg: 90, stops: [{ pos: 0, color: '000000', alpha: 62 }, { pos: 100, color: '000000', alpha: 0 }] });
      sb.gradientMask({ x: 0, y: 85, w: 100, h: 15, angDeg: 270, stops: [{ pos: 0, color: '000000', alpha: 78 }, { pos: 55, color: '000000', alpha: 35 }, { pos: 100, color: '000000', alpha: 0 }] });
      sb.chromeHeader(d.titleZh || '示范区 · 效果表达', d.titleEn || 'LANDSCAPE DESIGN', true);
      if (d.showNote) {
        sb.text({
          x: 2.0, y: 12.6, w: 29.9, h: 15.2, valign: 't', fill: '0F1012', fillAlpha: 65, line: t.primary, linePt: 0.75, radius: true, padL: 160000, padT: 120000,
          paras: [
            { text: d.noteTitle || '', sizePt: 18, bold: true, color: t.primary, align: 'l', lineSpcPct: 135 },
            { text: d.noteBody || '', sizePt: 13.5, color: 'F2F2F2', align: 'l', lineSpcPct: 145 },
          ]
        });
      }
      const mx = 76.2, my = 68.4, mw = 21.5, mh = 26.8;
      sb.rect({ x: mx, y: my, w: mw, h: mh, fill: '000000', fillAlpha: 80, line: 'FFFFFF', linePt: 0.75, lineAlpha: 35 });
      const ix = mx + 0.55, iy = my + 0.95, iw = mw - 1.1, ih = mh - 1.9;
      const effectiveMiniImg = (d.useGlobalMinimap !== false && g.masterplanImg) ? g.masterplanImg : d.minimapImg;
      sb.pic({ x: ix, y: iy, w: iw, h: ih, src: effectiveMiniImg, focalX: d.panX ?? 50, focalY: d.panY ?? 50, zoom: d.zoom ?? 1 });
      const coneCx = ix + ((d.coneX ?? 50) / 100) * iw;
      const coneCy = iy + ((d.coneY ?? 50) / 100) * ih;
      sb.viewCone({ cx: coneCx, cy: coneCy, angleDeg: d.coneAngle ?? -32 });
      sb.text({ x: ix + 0.4, y: iy + 0.6, w: 6.8, h: 2.3, text: (d.zoom ?? 1) <= 1.05 ? '全图视点索引' : `局部索引 · ${Number(d.zoom).toFixed(1)}x`, sizePt: 9, bold: true, color: t.primary, fill: '000000', fillAlpha: 72, radius: true, align: 'ctr' });
      sb.text({ x: 40.8, y: 92.6, w: 18.3, h: 2.2, text: d.disclaimer || '概念设计仅供参考', sizePt: 9, color: t.textSec, align: 'dist', padL: 0 });
      sb.chromeFooter(footer);
      break;
    }

    case 'T11A': {
      sb.chromeHeader(d.titleZh || '专项设计 - 铺装', d.titleEn || 'SPECIALIZED DESIGN', true);
      const count = Math.max(1, Math.min(8, d.count || (d.items || []).length || 5));
      const boxes = getMosaicBoxes(count, d.layout || '', d.gridCols, d.gridRows, d.colRows);
      (d.items || []).slice(0, count).forEach((it, idx) => {
        const b = boxes[idx];
        if (!b || !it?.img) return;
        const contain = sb.editorial && it.fit === 'contain';
        if (contain) sb.rect({ ...b, fill: '040404', name: 'ImageMat' });
        const captionH = contain && String(it.label || '').trim() ? 36 / 10.8 : 0;
        sb.pic({ ...b, h:b.h - captionH, src: it.img, focal: it.focal, fit: contain ? 'contain' : 'cover' });
        if (captionH) {
          sb.text({ x:b.x + 0.94, y:b.y + b.h - captionH, w:b.w - 1.88, h:captionH,
            text:it.label, sizePt:11, font:'Microsoft YaHei', letterSpc:0.7, color:'E1CFAB',
            padL:0, padT:0, lineSpcPct:100, bindKey:`items.${idx}.label`, name:`DrawingCaption_${idx+1}` });
        } else if (it.label && String(it.label).trim()) {
          sb.text({ x: b.x, y: b.y + b.h - 2.7, w: b.w, h: 2.7, text: it.label, sizePt: 12, bold: true, color: 'FFFFFF', fill: '000000', fillAlpha: 52, align: 'l' });
        }
      });
      sb.chromeFooter(footer);
      break;
    }

    case 'T11B': {
      sb.chromeHeader(d.titleZh || '专项设计 - 苗木', d.titleEn || 'PLANTING SELECTION', true);
      if (d.regionLabel) {
        sb.text({ x: 72.5, y: 5.2, w: 22.0, h: 3.2, text: d.regionLabel, sizePt: 11, color: t.primary, align: 'ctr', fill: 'FFFFFF', fillAlpha: 5, line: t.textMuted, linePt: 0.5, radius: true });
      }
      const rows = d.rows || [];
      const rowH = 24.0, gapY = 1.8;
      rows.slice(0, 3).forEach((r, ri) => {
        const ry = 14.8 + ri * (rowH + gapY);
        sb.text({
          x: 5.5, y: ry, w: 13.5, h: rowH, valign: 'ctr', fill: r.color || '065E2E', padL: 140000,
          paras: [
            { text: r.cat || '', sizePt: 24, bold: true, font: '汉仪瑞意宋X 45W', color: 'FFFFFF', align: 'l' },
            { text: (r.en || '').toUpperCase(), sizePt: 9.5, color: 'E0E0E0', align: 'l' },
          ]
        });
        const items = r.items || [];
        const n = Math.max(1, items.length);
        const areaX = 19.6, areaW = 74.9, gapX = 0.45;
        const cellW = (areaW - gapX * (n - 1)) / n;
        items.forEach((p, pi) => {
          const px = areaX + pi * (cellW + gapX);
          sb.pic({ x: px, y: ry, w: cellW, h: rowH, src: p.img, focal: p.focal });
          sb.text({ x: px, y: ry + rowH - 2.6, w: cellW, h: 2.6, text: p.name || '', sizePt: 12, bold: true, color: 'FFFFFF', fill: '000000', fillAlpha: 58, align: 'l' });
        });
      });
      sb.chromeFooter(footer);
      break;
    }

    case 'T12': {
      sb.chromeHeader(d.titleZh || '成本概算', d.titleEn || 'COST ESTIMATION', false);
      if (d.mode === 'dark') {
        sb.rect({ x: 1.9, y: 15.0, w: 46.5, h: 72.0, fill: 'FFFFFF', fillAlpha: 3, line: t.textMuted, linePt: 0.75 });
        sb.text({ x: 3.5, y: 17.5, w: 43, h: 3.6, text: d.darkTitle || '', sizePt: 17, bold: true, color: t.primary });
        sb.table({ x: 3.5, y: 22.8, w: 43.3, h: 52.0, rows: d.darkRows || [], darkMode: true, fontSizePt: 12 });

        sb.rect({ x: 50.6, y: 15.0, w: 47.5, h: 72.0, fill: 'FFFFFF', fillAlpha: 3, line: t.textMuted, linePt: 0.75 });
        sb.text({ x: 52.5, y: 17.5, w: 43, h: 3.6, text: '由外及内 · 单方投入梯度控制策略', sizePt: 17, bold: true, color: t.primary });
        (d.bars || []).forEach((b, bi) => {
          const by = 24.5 + bi * 11.2;
          sb.text({ x: 52.5, y: by, w: 24, h: 3.0, text: b.label, sizePt: 13, color: t.textSec });
          sb.text({ x: 76.5, y: by, w: 19.5, h: 3.0, text: b.range, sizePt: 13, bold: true, color: t.primary, align: 'r' });
          sb.rect({ x: 52.5, y: by + 3.8, w: 43.5, h: 1.2, fill: 'FFFFFF', fillAlpha: 10 });
          sb.rect({ x: 52.5, y: by + 3.8, w: 43.5 * ((b.pct || 50) / 100), h: 1.2, fill: t.primary });
        });
        sb.text({ x: 52.5, y: 71.0, w: 43.5, h: 13.0, text: d.strategyNote || '', sizePt: 12.5, color: t.textBody, valign: 't' });
      } else {
        sb.text({ x: 28.0, y: 13.5, w: 44.0, h: 3.0, text: d.summaryTitle || '汇总表', sizePt: 12, bold: true, color: '111111', fill: 'F2F2F2', align: 'ctr' });
        sb.table({ x: 28.0, y: 16.5, w: 44.0, h: 14.5, rows: d.summaryRows || [], darkMode: false, fontSizePt: 10 });
        sb.text({ x: 1.9, y: 32.8, w: 45.2, h: 3.0, text: d.leftTitle || '', sizePt: 12, bold: true, color: 'C00000', fill: 'F2F2F2', align: 'ctr' });
        sb.table({ x: 1.9, y: 35.8, w: 45.2, h: 57.5, rows: d.leftRows || [], darkMode: false, fontSizePt: 9 });
        sb.text({ x: 48.2, y: 32.8, w: 49.9, h: 3.0, text: d.rightTitle || '', sizePt: 12, bold: true, color: 'C00000', fill: 'F2F2F2', align: 'ctr' });
        sb.table({ x: 48.2, y: 35.8, w: 49.9, h: 57.5, rows: d.rightRows || [], darkMode: false, fontSizePt: 9 });
      }
      sb.chromeFooter(footer);
      break;
    }

    case 'T13': {
      const bgSrc = d.bg || g.backdropEnding;
      const bgF = resolveBgFocal();
      const lay = layoutRegistry.ensure(`divider-full:${bgSrc}|${focalSig(bgF)}`, '章节与封底渐隐母版', (lb) => {
        lb.picComposited({
          x: 0, y: 0, w: 100, h: 100, src: bgSrc, focal: bgF, bgHex: t.bg, maskHex: t.mask, name: 'DividerBackdrop',
          masks: [
            { x: 0, y: 0, w: 100, h: 60.7, angDeg: 90, stops: [{ pos: 0, alpha: 100 }, { pos: 37, alpha: 49 }, { pos: 100, alpha: 0 }] },
            { x: 0, y: 39.3, w: 100, h: 60.7, angDeg: 270, stops: [{ pos: 0, alpha: 100 }, { pos: 37, alpha: 49 }, { pos: 100, alpha: 0 }] },
          ],
        });
      });
      sb.layoutIdx = lay.idx;

      const enText = sb.enPrimary ? (d.titleEn || '') : (d.titleEn || 'HOPE YOU LIKE IT').toUpperCase();
      const isLongEn = enText.length > 20;
      sb.text({ x: sb.enPrimary ? 20.0 : 39.5, y: sb.editorial ? 43.4 : 44.5, w: sb.enPrimary ? 60.0 : 21.0, h: sb.editorial ? 6.7 : 5.4, text: d.titleZh || '感谢聆听', sizePt: sb.enPrimary ? 34 : 28, bold: true, font: 'Microsoft YaHei', color: t.endingZh, align: sb.enPrimary ? 'ctr' : 'dist', padL: 0, bindKey: 'titleZh' });
      sb.text({
        x: sb.enPrimary ? 20.0 : (isLongEn ? 26.0 : 39.5),
        y: sb.editorial ? 51.1 : 51.0,
        w: sb.enPrimary ? 60.0 : (isLongEn ? 48.0 : 21.0),
        h: 3.0,
        text: enText,
        sizePt: sb.enPrimary ? 13.0 : (isLongEn ? 10.2 : 13.5),
        bold: false,
        font: 'Microsoft YaHei',
        color: t.endingEn,
        align: sb.enPrimary ? 'ctr' : 'dist',
        padL: 0,
        bindKey: 'titleEn',
      });
      sb.chromeLogo(g, 39.0, 56.4, 22.0, 4.0, 'ctr');
      break;
    }

    case 'T14': {
      sb.chromeHeader(d.titleZh || '区位与基地解读', d.titleEn || 'SITE & CONTEXT ANALYSIS', true);
      const fields = sb.enPrimary && englishSiteLayout(d);
      if (fields) {
        sb.pic({...siteImage,src:d.mapImg || g.masterplanImg,focal:d.mapFocal,imgKey:'mapImg'});
        for (const b of fields) {
          if (b.rule) sb.rect({...b,fill:t.primary,fillAlpha:b.alpha});
          else sb.text({...b,name:b.bindKey||'Index',font:'Microsoft YaHei',color:t[b.tone],
            lineSpcPct:b.bindKey?.endsWith('.bd') ? 104 : 100,padL:0,padT:0});
        }
        sb.chromeFooter(footer);
        break;
      }
      sb.pic({ x: 2.0, y: 13.5, w: 58.6, h: 72.5, src: d.mapImg || g.masterplanImg, focal: d.mapFocal });
      sb.rect({ x: 2.0, y: 87.2, w: 58.6, h: 0.1, fill: t.textMuted, fillAlpha: 40 });
      sb.text({ x: 2.0, y: 87.8, w: 5.8, h: 3.4, text: 'FIG.01', sizePt: 10, bold: true, font: '汉仪瑞意宋X 45W', color: t.primary });
      sb.text({ x: 7.8, y: 87.8, w: 52.8, h: 3.8, text: d.mapCaption || '', sizePt: 11, color: t.textSec, valign: 't' });

      sb.text({ x: 63.2, y: 13.5, w: 34.8, h: 2.2, text: (d.siteTag || 'SITE DOSSIER · 01').toUpperCase(), sizePt: 8.5, font: '汉仪瑞意宋X 45W', color: t.textMuted });
      sb.text({ x: 63.2, y: 16.0, w: 34.8, h: 4.2, text: (d.sectionTitle || '场地基因与规划研判').replace(/^丨/, ''), sizePt: 19, bold: true, font: '汉仪瑞意宋X 45W', color: t.text });
      sb.rect({ x: 63.2, y: 21.0, w: 34.8, h: 0.16, fill: t.primary });

      if (d.rightMode === 'table-image') {
        if (d.tableImg) {
          sb.pic({ x: 63.2, y: 23.0, w: 34.8, h: 42.0, src: d.tableImg, fit: d.tableFit === 'cover' ? 'cover' : 'contain', focal: d.tableFocal });
        } else {
          sb.rect({ x: 63.2, y: 23.0, w: 34.8, h: 42.0, fill: t.secondary, fillAlpha: 10, line: t.primary, lineAlpha: 55, linePt: 0.75 });
          sb.text({ x: 65.2, y: 40.5, w: 30.8, h: 6.0, text: '规划经济技术指标表 / 规划图纸槽位', sizePt: 13, bold: true, color: t.primary, align: 'ctr' });
        }
        sb.text({ x: 63.2, y: 65.8, w: 34.8, h: 2.8, text: d.tableCaption || '规划经济技术指标表 / 控制性规划图纸', sizePt: 9.5, color: t.textMuted });
        (d.points || []).slice(0, 2).forEach((p, i) => {
          const py = 70.0 + i * 11.2;
          if (i > 0) sb.rect({ x: 63.2, y: py - 0.8, w: 34.8, h: 0.1, fill: t.textMuted, fillAlpha: 35 });
          sb.text({ x: 63.2, y: py, w: 4.2, h: 4.2, text: String(i + 1).padStart(2, '0'), sizePt: 18, font: '汉仪瑞意宋X 45W', color: t.primary });
          sb.text({ x: 67.8, y: py, w: 30.2, h: 3.2, text: p.hd || '', sizePt: 13, bold: true, color: t.text });
          sb.text({ x: 67.8, y: py + 3.4, w: 30.2, h: 6.6, text: p.bd || '', sizePt: 10.5, color: t.textBody, valign: 't' });
        });
      } else {
        (d.kpis || []).slice(0, 4).forEach((k, i) => {
          const col = i % 2, row = Math.floor(i / 2);
          const kx = 63.2 + col * 17.8, ky = 23.2 + row * 10.4;
          sb.rect({ x: kx, y: ky + 0.6, w: 0.12, h: 8.0, fill: t.textMuted, fillAlpha: 45 });
          sb.text({ x: kx + 1.0, y: ky, w: 16.0, h: 5.2, text: k.val || '', sizePt: 25, font: '汉仪瑞意宋X 45W', color: t.primary });
          sb.text({ x: kx + 1.0, y: ky + 5.6, w: 16.0, h: 3.0, text: k.lbl || '', sizePt: 10, color: t.textMuted });
        });
        sb.rect({ x: 63.2, y: 44.6, w: 34.8, h: 0.1, fill: t.textMuted, fillAlpha: 40 });
        (d.points || []).slice(0, 3).forEach((p, i) => {
          const py = 45.8 + i * 13.8;
          if (i > 0) sb.rect({ x: 63.2, y: py - 1.0, w: 34.8, h: 0.1, fill: t.textMuted, fillAlpha: 35 });
          sb.text({ x: 63.2, y: py, w: 4.5, h: 4.6, text: String(i + 1).padStart(2, '0'), sizePt: 20, font: '汉仪瑞意宋X 45W', color: t.primary });
          sb.text({ x: 68.2, y: py, w: 29.8, h: 3.4, text: p.hd || '', sizePt: 13, bold: true, color: t.text });
          sb.text({ x: 68.2, y: py + 3.5, w: 29.8, h: 9.2, text: p.bd || '', sizePt: 9.8, color: t.textBody, valign: 't' });
        });
      }
      sb.chromeFooter(footer);
      break;
    }

    case 'T15': {
      sb.chromeHeader(d.titleZh || '产品策略体系', d.titleEn || 'PRODUCT UPGRADE STRATEGY', true);
      const cnt = Math.max(3, Math.min(5, Number(d.count || (d.pillars || []).length || 4)));
      const gap = cnt === 3 ? 2.2 : (cnt === 4 ? 1.6 : 1.2);
      const cw = (96.2 - gap * (cnt - 1)) / cnt;
      (d.pillars || []).slice(0, cnt).forEach((p, i) => {
        const cx = 1.9 + i * (cw + gap);
        sb.text({ x: cx, y: 13.8, w: 5.2, h: 4.5, text: p.num || String(i + 1).padStart(2, '0'), sizePt: 24, bold: true, font: '汉仪瑞意宋X 45W', color: t.primary });
        sb.text({ x: cx + 4.8, y: 14.4, w: cw - 4.8, h: 3.8, text: p.title || '', sizePt: 16.5, bold: true, color: t.text });
        sb.rect({ x: cx, y: 18.8, w: cw, h: 0.14, fill: t.secondary });
        sb.text({ x: cx, y: 19.6, w: cw, h: 2.4, text: (p.en || '').toUpperCase(), sizePt: 8.5, color: t.textMuted });
        sb.pic({ x: cx, y: 22.8, w: cw, h: 55.2, src: p.img, focal: p.focal });
        sb.text({ x: cx, y: 79.4, w: cw, h: 11.5, text: p.desc || '', sizePt: 11, color: t.textBody, valign: 't' });
      });
      sb.chromeFooter(footer);
      break;
    }

    case 'T16': {
      sb.chromeHeader(d.titleZh || '核心节点 · 放大平面', d.titleEn || 'NODE ENLARGED MASTERPLAN', true);
      sb.pic({ x: 1.9, y: 13.5, w: 63.2, h: 67.5, src: d.planImg || g.masterplanImg, focal: d.planFocal });
      const pos = d.cartouchePos || 'br';
      const cartX = pos === 'bl' ? 3.2 : 53.6;
      const cartY = pos === 'tr' ? 15.2 : 73.2;
      sb.rect({ x: cartX, y: cartY, w: 10.2, h: 6.2, fill: '000000', fillAlpha: 68, line: 'FFFFFF', lineAlpha: 28, linePt: 0.6 });
      sb.text({ x: cartX + 0.8, y: cartY + 1.0, w: 8.6, h: 4.2, text: 'N ▲  0   10   20m', sizePt: 9.5, bold: true, color: 'FFFFFF', align: 'ctr' });
      (d.kpis || []).slice(0, 4).forEach((k, i) => {
        const kw = 15.1, kx = 1.9 + i * 16.03;
        sb.rect({ x: kx, y: 82.6, w: kw, h: 8.2, fill: t.secondary, fillAlpha: 22, line: t.primary, lineAlpha: 45, linePt: 0.75 });
        sb.text({ x: kx + 0.8, y: 84.4, w: 6.8, h: 4.2, text: k.lbl || '', sizePt: 10, color: t.textSec });
        sb.text({ x: kx + 7.2, y: 83.8, w: 7.2, h: 5.0, text: k.val || '', sizePt: 14.5, bold: true, font: '汉仪瑞意宋X 45W', color: t.primary, align: 'r' });
      });
      sb.text({ x: 67.2, y: 13.5, w: 30.9, h: 3.6, text: d.noteTitle || '丨节点空间营造策略', sizePt: 14.5, bold: true, color: t.primary });
      sb.text({ x: 67.2, y: 17.5, w: 30.9, h: 10.5, text: d.noteBody || '', sizePt: 11, color: t.textBody, valign: 't' });
      (d.details || []).slice(0, 2).forEach((dt, i) => {
        const dy = 29.6 + i * 31.2;
        sb.pic({ x: 67.2, y: dy, w: 30.9, h: 25.8, src: dt.img, focal: dt.focal });
        sb.text({ x: 67.2, y: dy + 26.4, w: 30.9, h: 3.4, text: dt.cap || '', sizePt: 10.5, color: t.textSec });
      });
      sb.chromeFooter(footer);
      break;
    }

    case 'T_IMPORT': {
      // 旧项目 PPTX 逆向导入的保真兼容页：原生图片 + 原生可编辑文本框 + 原生表格
      (d.pics || []).forEach((p, idx) => {
        sb.pic({ x: p.x, y: p.y, w: p.w, h: p.h, src: p.src, focal: p.focal, name: `ImportedPic_${idx + 1}` });
      });
      (d.texts || []).forEach((tb, idx) => {
        const sc = Number(d._fontScale?.[`texts.${idx}.text`] || 1);
        sb.text({
          x: tb.x, y: tb.y, w: tb.w, h: tb.h, text: tb.text || '',
          sizePt: Math.max(8, (tb.sizePt || 14) * sc), bold: !!tb.bold, color: hexClean(tb.color || 'FFFFFF'),
          align: tb.align || 'l', valign: 't', padL: 20000, padT: 15000, name: `ImportedText_${idx + 1}`,
        });
      });
      (d.tables || []).forEach((rows, idx) => {
        sb.table({ x: 4, y: 18 + idx * 38, w: 92, h: 34, rows, darkMode: false, fontSizePt: 10 });
      });
      break;
    }
  }

  const extra = withFooter && additionalFooter(slide.type,spread);
  if (extra) sb.chromeFooter(footer,extra);

  // 叠加自由新增文本框 / 自由图片 / 原生矢量形状图层（100% 原生 PPT 对象导出）
  (d.freeItems || []).forEach((fi, idx) => {
    if (!fi || fi.hidden) return;
    if (fi.kind === 'image' && fi.src) {
      sb.pic({
        x: fi.x ?? 35, y: fi.y ?? 25, w: fi.w ?? 26, h: fi.h ?? 34,
        src: fi.src, fit: fi.style?.fit || 'cover', focal: fi.focal,
        rot: fi.rot || 0, radius: fi.style?.radius || 0,
        border: !!fi.style?.border, borderColor: fi.style?.borderColor || 'F9D177',
        name: `FreeImage_${idx + 1}`,
      });
    } else if (fi.kind === 'shape') {
      const st = fi.style || {};
      const stype = fi.shapeType || 'rect';
      const fillClr = hexClean(st.fill || '#A855F7');
      const fillAlpha = Math.max(0, Math.min(100, Number(st.fillAlpha ?? 22)));
      const strokeClr = hexClean(st.stroke || '#F9D177');
      const strokePt = Math.max(0, Number(st.strokeWidth ?? 2.5));
      let x = fi.x ?? 36, y = fi.y ?? 34, w = fi.w ?? 18, h = fi.h ?? 16;
      // Studio's 100 × 100 SVG draws a rectangle at 2..98 or a circle at 3..97.
      // Match that inset exactly once, including older English plan annotations.
      if ((sb.editorial || (sb.enPrimary && ['T09', 'T14'].includes(slide.type))) &&
          ['rect','ellipse','roundRect'].includes(stype)) {
        const inset = stype === 'ellipse' ? 0.03 : 0.02;
        x += inset*w; y += inset*h; w *= 1-2*inset; h *= 1-2*inset;
      }
      const rot = fi.rot || 0;
      if (stype === 'line' || stype === 'arrow' || stype === 'biArrow') {
        const id = sb._id();
        const rotAttr = rot ? ` rot="${Math.round(rot * 60000)}"` : '';
        const dashTag = st.dash === 'dash' ? '<a:prstDash val="dash"/>' : (st.dash === 'dot' ? '<a:prstDash val="sysDot"/>' : '');
        const headTag = stype === 'biArrow' ? '<a:headEnd type="triangle" w="med" len="med"/>' : '';
        const tailTag = (stype === 'arrow' || stype === 'biArrow') ? '<a:tailEnd type="triangle" w="med" len="med"/>' : '';
        sb.shapes.push(`
          <p:cxnSp>
            <p:nvCxnSpPr><p:cNvPr id="${id}" name="FreeLine_${idx + 1}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>
            <p:spPr>
              <a:xfrm${rotAttr}><a:off x="${pxX(x)}" y="${pxY(y + h / 2)}"/><a:ext cx="${pxX(w)}" cy="0"/></a:xfrm>
              <a:prstGeom prst="line"><a:avLst/></a:prstGeom>
              <a:ln w="${Math.round(Math.max(1.5, strokePt) * 12700)}"><a:solidFill>${colorTag(strokeClr, 100)}</a:solidFill>${dashTag}${headTag}${tailTag}</a:ln>
            </p:spPr>
          </p:cxnSp>`);
      } else {
        const id = sb._id();
        const prst = stype === 'ellipse' ? 'ellipse' : (stype === 'roundRect' ? 'roundRect' : 'rect');
        const rotAttr = rot ? ` rot="${Math.round(rot * 60000)}"` : '';
        const fillXml = fillAlpha > 0 ? `<a:solidFill>${colorTag(fillClr, fillAlpha)}</a:solidFill>` : '<a:noFill/>';
        const dashTag = st.dash === 'dash' ? '<a:prstDash val="dash"/>' : (st.dash === 'dot' ? '<a:prstDash val="sysDot"/>' : '');
        const lnXml = strokePt > 0 ? `<a:ln w="${Math.round(strokePt * 12700)}"><a:solidFill>${colorTag(strokeClr, 100)}</a:solidFill>${dashTag}</a:ln>` : '<a:ln><a:noFill/></a:ln>';
        const lbl = fi.label ? esc(fi.label) : '';
        const lblClr = hexClean(st.labelColor || '#FFFFFF');
        const lblSz = Math.round(Number(st.labelSize || 16) * 100);
        const txXml = lbl
          ? `<p:txBody><a:bodyPr anchor="ctr" wrap="square"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="zh-CN" sz="${lblSz}" b="1"><a:solidFill>${colorTag(lblClr, 100)}</a:solidFill><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>${lbl}</a:t></a:r></a:p></p:txBody>`
          : '';
        sb.shapes.push(`
          <p:sp>
            <p:nvSpPr><p:cNvPr id="${id}" name="FreeShape_${idx + 1}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
            <p:spPr>
              <a:xfrm${rotAttr}><a:off x="${pxX(x)}" y="${pxY(y)}"/><a:ext cx="${pxX(w)}" cy="${pxY(h)}"/></a:xfrm>
              <a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>
              ${fillXml}${lnXml}
            </p:spPr>${txXml}
          </p:sp>`);
      }
    } else if (fi.kind === 'text') {
      const st = fi.style || {};
      sb.text({
        x: fi.x ?? 34, y: fi.y ?? 42, w: fi.w ?? 32, h: sb.editorial ? (fi.h ?? 9) : Math.max(fi.h ?? 9, 4.2),
        text: st.uppercase ? String(fi.text || '').toUpperCase() : (fi.text || ''),
        sizePt: st.sizePt ?? 22,
        bold: st.bold ?? true,
        italic: !!st.italic,
        underline: !!st.underline,
        strike: !!st.strike,
        color: st.color || t.primary,
        alpha: st.opacity ?? 100,
        font: st.font || 'Microsoft YaHei',
        align: st.align || 'l',
        valign: sb.editorial ? 'ctr' : 't',
        lineSpcPct: sb.editorial ? 100 : Math.round((st.lineHeight ?? 1.4) * 100),
        letterSpc: st.letterSpc ?? 0,
        fill: st.bgColor || null,
        rot: fi.rot || 0,
        padL: sb.editorial ? 0 : 90000,
        padT: sb.editorial ? 0 : 42000,
        name: `FreeText_${idx + 1}`,
      });
    }
  });

  // 叠加轻量「修改圈注层」（任意页均支持导出为原生 PPT 形状）
  (slide.annotations || []).forEach((ann, idx) => {
    sb.annotationOverlay(ann, idx);
  });
}

function normTrackRatios(arr, fallback) {
  if (!Array.isArray(arr) || arr.length !== fallback.length) return fallback.map((v) => v / fallback.reduce((a, b) => a + b, 0));
  const nums = arr.map((v) => Math.max(10, Number(v) || 0));
  const sum = nums.reduce((a, b) => a + b, 0) || 1;
  return nums.map((v) => v / sum);
}

function getMosaicBoxes(count, layout = '', gridCols = null, gridRows = null, colRows = null) {
  const L = 1.9, T = 15.2, W = 96.2, H = 76.6, g = 0.6, gy = 1.0;
  if (count === 1) {
    return [{ x: L, y: T, w: W, h: H }];
  }
  if (count === 2) {
    const cr = normTrackRatios(gridCols, [50, 50]);
    const innerW = W - g;
    const w1 = innerW * cr[0], w2 = innerW - w1;
    return [{ x: L, y: T, w: w1, h: H }, { x: L + w1 + g, y: T, w: w2, h: H }];
  }
  if (count === 3) {
    const cr = normTrackRatios(gridCols, [57, 43]);
    const rr = normTrackRatios(gridRows, [50, 50]);
    const innerW = W - g, innerH = H - gy;
    const w1 = innerW * cr[0], w2 = innerW - w1;
    const h1 = innerH * rr[0], h2 = innerH - h1;
    return [
      { x: L, y: T, w: w1, h: H },
      { x: L + w1 + g, y: T, w: w2, h: h1 },
      { x: L + w1 + g, y: T + h1 + gy, w: w2, h: h2 },
    ];
  }
  if (count === 4 && layout === '4-hero2') {
    const cr = normTrackRatios(gridCols, [36, 28, 36]);
    const rr = normTrackRatios(gridRows, [50, 50]);
    const innerW = W - 2 * g, innerH = H - gy;
    const w1 = innerW * cr[0], w2 = innerW * cr[1], w3 = innerW - w1 - w2;
    const h1 = innerH * rr[0], h2 = innerH - h1;
    return [
      { x: L, y: T, w: w1, h: H },
      { x: L + w1 + g, y: T, w: w2, h: H },
      { x: L + w1 + w2 + 2 * g, y: T, w: w3, h: h1 },
      { x: L + w1 + w2 + 2 * g, y: T + h1 + gy, w: w3, h: h2 },
    ];
  }
  if (count === 4) {
    const cr = normTrackRatios(gridCols, [50, 50]);
    const fallbackRr = normTrackRatios(gridRows, [50, 50]);
    const rrL = normTrackRatios(Array.isArray(colRows) ? colRows[0] : null, fallbackRr);
    const rrR = normTrackRatios(Array.isArray(colRows) ? colRows[1] : null, fallbackRr);
    const innerW = W - g, innerH = H - gy;
    const wL = innerW * cr[0], wR = innerW - wL;
    const hLT = innerH * rrL[0], hLB = innerH - hLT;
    const hRT = innerH * rrR[0], hRB = innerH - hRT;
    return [
      { x: L, y: T, w: wL, h: hLT },               // 0: TL
      { x: L + wL + g, y: T, w: wR, h: hRT },      // 1: TR
      { x: L, y: T + hLT + gy, w: wL, h: hLB },    // 2: BL
      { x: L + wL + g, y: T + hRT + gy, w: wR, h: hRB }, // 3: BR
    ];
  }
  if (count === 5) {
    const cr = normTrackRatios(gridCols, [26.4, 36.8, 36.8]);
    const rr = normTrackRatios(gridRows, [42, 58]);
    const innerW = W - 2 * g, innerH = H - gy;
    const w1 = innerW * cr[0], w2 = innerW * cr[1], w3 = innerW - w1 - w2;
    const h1 = innerH * rr[0], h2 = innerH - h1;
    return [
      { x: L, y: T, w: w1, h: h1 },
      { x: L + w1 + g, y: T, w: w2, h: h1 },
      { x: L + w1 + w2 + 2 * g, y: T, w: w3, h: H },
      { x: L, y: T + h1 + gy, w: w1, h: h2 },
      { x: L + w1 + g, y: T + h1 + gy, w: w2, h: h2 },
    ];
  }
  if (count === 6) {
    const cr = normTrackRatios(gridCols, [33.33, 33.33, 33.34]);
    const rr = normTrackRatios(gridRows, [50, 50]);
    const innerW = W - 2 * g, innerH = H - gy;
    const ws = cr.map((r) => innerW * r);
    const hs = rr.map((r) => innerH * r);
    const xs = [L, L + ws[0] + g, L + ws[0] + ws[1] + 2 * g];
    const ys = [T, T + hs[0] + gy];
    return [0, 1, 2, 3, 4, 5].map((i) => ({ x: xs[i % 3], y: ys[Math.floor(i / 3)], w: ws[i % 3], h: hs[Math.floor(i / 3)] }));
  }
  if (count === 7) {
    const rr = normTrackRatios(gridRows, [46, 54]);
    const cw4 = (W - 3 * g) / 4, cw3 = (W - 2 * g) / 3;
    const innerH = H - gy;
    const h1 = innerH * rr[0], h2 = innerH - h1;
    return [
      ...[0, 1, 2, 3].map((i) => ({ x: L + i * (cw4 + g), y: T, w: cw4, h: h1 })),
      ...[0, 1, 2].map((i) => ({ x: L + i * (cw3 + g), y: T + h1 + gy, w: cw3, h: h2 })),
    ];
  }
  const cr = normTrackRatios(gridCols, [25, 25, 25, 25]);
  const rr = normTrackRatios(gridRows, [50, 50]);
  const innerW = W - 3 * g, innerH = H - gy;
  const ws = cr.map((r) => innerW * r);
  const hs = rr.map((r) => innerH * r);
  const xs = [L, L + ws[0] + g, L + ws[0] + ws[1] + 2 * g, L + ws[0] + ws[1] + ws[2] + 3 * g];
  const ys = [T, T + hs[0] + gy];
  return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: xs[i % 4], y: ys[Math.floor(i / 4)], w: ws[i % 4], h: hs[Math.floor(i / 4)] }));
}

function buildMasterTxStyles(theme) {
  return `
  <p:txStyles>
    <p:titleStyle>
      <a:lvl1pPr algn="l"><a:defRPr sz="2000" b="1"><a:solidFill>${colorTag(theme.primary)}</a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/></a:defRPr></a:lvl1pPr>
    </p:titleStyle>
    <p:bodyStyle>
      <a:lvl1pPr algn="l"><a:defRPr sz="1400"><a:solidFill>${colorTag(theme.text)}</a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl1pPr>
      <a:lvl2pPr algn="l"><a:defRPr sz="1300"><a:solidFill>${colorTag(theme.textBody)}</a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl2pPr>
    </p:bodyStyle>
    <p:otherStyle>
      <a:lvl1pPr algn="l"><a:defRPr sz="1300"><a:solidFill>${colorTag(theme.text)}</a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl1pPr>
    </p:otherStyle>
  </p:txStyles>`;
}

export async function exportNativePptx(deck, { deckDir, libraryDir = DEFAULT_LIBRARY_DIR, quality = 'compact', outFile = null } = {}) {
  const zip = new JSZip();
  const theme = THEMES[deck.global?.theme] || THEMES['black-gold'];

  // 媒体去重管理器（Master / Layout / Slide 全部共享同一份 media/imageN，零重复存储）
  const mediaList = [];
  const mediaByKey = new Map();
  const mediaManager = {
    resolvePath(src) {
      if (!src || src.startsWith('data:image/')) return null;
      return resolveAssetFilePath(src, deckDir, libraryDir);
    },
    registerComposited(cacheKey, spec) {
      if (mediaByKey.has(cacheKey)) return mediaByKey.get(cacheKey);
      const buf = runComposeBackdrop(spec);
      if (!buf) return null;
      const filename = `image${mediaList.length + 1}.jpg`;
      const entry = { filename, buf, w: spec.outW, h: spec.outH, ext: 'jpg' };
      mediaList.push(entry);
      mediaByKey.set(cacheKey, entry);
      return entry;
    },
    register(src) {
      if (!src) return null;
      if (mediaByKey.has(src)) return mediaByKey.get(src);
      let buf = null, ext = 'jpeg';
      if (src.startsWith('data:image/')) {
        const m = src.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
        if (!m) return null;
        ext = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
        buf = Buffer.from(m[2], 'base64');
      } else {
        const fp = resolveAssetFilePath(src, deckDir, libraryDir);
        if (!fp) return null;
        buf = fs.readFileSync(fp);
        const rawExt = path.extname(fp).slice(1).toLowerCase();
        ext = rawExt === 'jpg' ? 'jpeg' : (rawExt || 'jpeg');
      }
      const dims = getImageDimensions(buf);
      const processed = maybeCompressImage(buf, dims.ext || ext, quality);
      const finalExt = processed.ext === 'jpeg' ? 'jpg' : processed.ext;
      const filename = `image${mediaList.length + 1}.${finalExt}`;
      const entry = { filename, buf: processed.buf, w: dims.w, h: dims.h, ext: finalExt };
      mediaList.push(entry);
      mediaByKey.set(src, entry);
      return entry;
    }
  };

  const resolvedDeck = { ...deck, slides: (deck.slides || []).map(slide => projectSlide(slide,deck)) };
  const layoutRegistry = new LayoutRegistry(theme, mediaManager);
  const visibleSlides = (resolvedDeck.slides || []).filter((s) => !s.hidden);
  if (!visibleSlides.length) throw new Error("没有可交付的可见页");
  const slideResults = visibleSlides.map((slide) => {
    const sb = new NativeCanvasBuilder(theme, mediaManager, { isLayout: false, layoutIdx: 1 });
    renderSlideModel(sb, slide, resolvedDeck, layoutRegistry);
    return sb;
  });

  // 1. 写媒体
  for (const m of mediaList) {
    zip.file(`ppt/media/${m.filename}`, m.buf);
  }

  // 2. 写全部可复用 SlideLayouts
  layoutRegistry.layouts.forEach((lay) => {
    zip.file(`ppt/slideLayouts/slideLayout${lay.idx}.xml`, lay.builder.toXml());
    zip.file(`ppt/slideLayouts/_rels/slideLayout${lay.idx}.xml.rels`, lay.builder.toRelsXml());
  });

  // 3. 写全部幻灯片（每页通过 rId1 精准继承对应 slideLayoutN.xml；有讲稿时写入原生 OOXML notesSlide）
  const notesSlidesMeta = [];
  slideResults.forEach((sb, idx) => {
    const n = idx + 1;
    const rawNotes = String(visibleSlides[idx]?.speakerNotes || '').trim();
    let slideRelsXml = sb.toRelsXml();
    if (rawNotes) {
      const notesRid = `rId${sb.nextRid++}`;
      slideRelsXml = slideRelsXml.replace(
        '</Relationships>',
        `<Relationship Id="${notesRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/></Relationships>`
      );
      const notesParas = rawNotes.replace(/\r\n/g, '\n').split('\n').map((line) => (
        line.trim()
          ? `<a:p><a:r><a:rPr lang="zh-CN" sz="1200" dirty="0"/><a:t>${esc(line)}</a:t></a:r></a:p>`
          : '<a:p><a:endParaRPr lang="zh-CN" sz="1200"/></a:p>'
      )).join('');
      zip.file(`ppt/notesSlides/notesSlide${n}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:bodyPr/><a:lstStyle/>${notesParas}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:notes>`);
      zip.file(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="../notesMasters/notesMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${n}.xml"/>
</Relationships>`);
      notesSlidesMeta.push(n);
    }
    zip.file(`ppt/slides/slide${n}.xml`, sb.toXml());
    zip.file(`ppt/slides/_rels/slide${n}.xml.rels`, slideRelsXml);
  });

  const hasNotesMaster = notesSlidesMeta.length > 0;
  if (hasNotesMaster) {
    zip.file('ppt/notesMasters/notesMaster1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="4457700"/><a:ext cx="5486400" cy="4114800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="zh-CN"/></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
</p:notesMaster>`);
    zip.file('ppt/notesMasters/_rels/notesMaster1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme2.xml"/>
</Relationships>`);
  }

  // 4. 核心 OOXML 包元数据 + 完整母版/版式注册清单
  const layoutOverrides = layoutRegistry.layouts.map((lay) =>
    `<Override PartName="/ppt/slideLayouts/slideLayout${lay.idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`
  ).join('\n  ');
  const slideOverrides = slideResults.map((_, i) =>
    `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
  ).join('\n  ');
  const notesOverrides = [
    hasNotesMaster ? '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>' : '',
    ...notesSlidesMeta.map((n) => `<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`),
  ].filter(Boolean).join('\n  ');

  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${hasNotesMaster ? '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' : ''}
  ${layoutOverrides}
  ${slideOverrides}
  ${notesOverrides}
</Types>`);

  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`);

  const sldIds = slideResults.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('');
  const notesMasterRid = `rId${slideResults.length + 2}`;
  const notesMasterXml = hasNotesMaster ? `\n  <p:notesMasterIdLst><p:notesMasterId r:id="${notesMasterRid}"/></p:notesMasterIdLst>` : '';
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${notesMasterXml}
  <p:sldIdLst>${sldIds}</p:sldIdLst>
  <p:sldSz cx="${SW}" cy="${SH}"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`);

  const presRels = slideResults.map((_, i) =>
    `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
  ).join('');
  const presNotesRel = hasNotesMaster
    ? `<Relationship Id="${notesMasterRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="notesMasters/notesMaster1.xml"/>`
    : '';
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  ${presRels}
  ${presNotesRel}
</Relationships>`);

  const layoutIdList = layoutRegistry.layouts.map((lay, i) =>
    `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`
  ).join('');
  const masterLayoutRels = layoutRegistry.layouts.map((lay, i) =>
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout${lay.idx}.xml"/>`
  ).join('');
  const themeRid = `rId${layoutRegistry.layouts.length + 1}`;

  zip.file('ppt/slideMasters/slideMaster1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld name="公司景观方案母版">
    <p:bg><p:bgPr><a:solidFill>${colorTag(theme.bg)}</a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst>${layoutIdList}</p:sldLayoutIdLst>
  ${buildMasterTxStyles(theme)}
</p:sldMaster>`);

  zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${masterLayoutRels}
  <Relationship Id="${themeRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`);

  const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="CompanyLandscape2026">
  <a:themeElements>
    <a:clrScheme name="Landscape2026">
      <a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="0D1D25"/></a:dk2><a:lt2><a:srgbClr val="D9D9D9"/></a:lt2>
      <a:accent1><a:srgbClr val="${theme.primary}"/></a:accent1><a:accent2><a:srgbClr val="${theme.secondary}"/></a:accent2>
      <a:accent3><a:srgbClr val="${theme.eco}"/></a:accent3><a:accent4><a:srgbClr val="C0504D"/></a:accent4>
      <a:accent5><a:srgbClr val="00B0F0"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6>
      <a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="LandscapeFonts">
      <a:majorFont><a:latin typeface="微软雅黑"/><a:ea typeface="微软雅黑"/><a:cs typeface="微软雅黑"/></a:majorFont>
      <a:minorFont><a:latin typeface="微软雅黑"/><a:ea typeface="微软雅黑"/><a:cs typeface="微软雅黑"/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Standard">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="38100"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`;
  zip.file('ppt/theme/theme1.xml', themeXml);
  // PowerPoint for Mac requires the notes master to own a separate theme part.
  if (hasNotesMaster) zip.file('ppt/theme/theme2.xml', themeXml);

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  await verifyPptx(buffer,visibleSlides.length);
  if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, buffer);
  }
  return {
    buffer,
    slideCount: slideResults.length,
    mediaCount: mediaList.length,
    layoutCount: layoutRegistry.layouts.length,
    layouts: layoutRegistry.layouts.map((l) => ({ idx: l.idx, name: l.name })),
  };
}

// CLI 支持直接导出
const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isDirect) {
  const [deckDirArg, outFileArg, ...rest] = process.argv.slice(2);
  if (!deckDirArg) {
    console.error('Usage: node export-native-pptx.mjs <deck-dir> [out.pptx] [--quality compact|original]');
    process.exit(1);
  }
  const deckDir = path.resolve(deckDirArg);
  const deck = JSON.parse(fs.readFileSync(path.join(deckDir, 'deck.json'), 'utf-8'));
  const qIdx = rest.indexOf('--quality');
  const quality = qIdx >= 0 && rest[qIdx + 1] ? rest[qIdx + 1] : 'compact';
  const outFile = path.resolve(outFileArg || path.join(deckDir, 'exports', `${deck.meta?.title || 'presentation'}.pptx`));
  const res = await exportNativePptx(deck, { deckDir, quality, outFile });
  console.log(`Exported native vector PPTX: ${outFile} (${res.slideCount} slides, ${res.layoutCount} slideLayouts, ${res.mediaCount} media, ${(res.buffer.length / 1024).toFixed(1)} KB)`);
}
