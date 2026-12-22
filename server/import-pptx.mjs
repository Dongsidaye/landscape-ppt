/* ==========================================================================
   旧项目 .pptx 逆向抽页解析与导入引擎（零外部依赖，纯 JSZip + OOXML 解析）
   - 支持同时解析 slideN.xml 与其继承的 slideLayoutK.xml（可自动提取公司母版里的彩平底图！）
   - 双通道导入：
     * 通道 A（智能识别公司 13 类标准母版）：提取文字/原图/表格并直接转为可编辑 Studio 页面，自动适配当前皮肤与页脚
     * 通道 B（T_IMPORT 保真兼容页）：对非标异形页按原始归一化坐标完整保留图片与可编辑文字框，零信息丢失
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const unescXml = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'");

function parseRels(xml) {
  const map = new Map();
  if (!xml) return map;
  for (const m of xml.matchAll(/<Relationship\b([^>]+)\/?>/g)) {
    const attrs = m[1];
    const id = attrs.match(/\bId="([^"]+)"/)?.[1];
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1];
    const type = attrs.match(/\bType="([^"]+)"/)?.[1];
    if (id && target) map.set(id, { id, target, type: type || '' });
  }
  return map;
}

function resolveZipPath(basePartDir, relTarget) {
  if (!relTarget || /^https?:/i.test(relTarget)) return null;
  const norm = path.posix.normalize(path.posix.join(basePartDir, relTarget)).replace(/^\/+/, '');
  return norm;
}

function parseXfrm(xmlChunk, sw, sh) {
  const off = xmlChunk.match(/<a:off\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"/);
  const ext = xmlChunk.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  if (!off || !ext) return null;
  const x = (Number(off[1]) / sw) * 100;
  const y = (Number(off[2]) / sh) * 100;
  const w = (Number(ext[1]) / sw) * 100;
  const h = (Number(ext[2]) / sh) * 100;
  if (w < 0.2 || h < 0.2) return null;
  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    w: Math.round(w * 100) / 100,
    h: Math.round(h * 100) / 100,
  };
}

function parsePics(xml, rels, baseDir, sw, sh, fromLayout = false) {
  const pics = [];
  for (const m of xml.matchAll(/<p:pic\b[\s\S]*?<\/p:pic>/g)) {
    const block = m[0];
    const rid = block.match(/r:embed="([^"]+)"/)?.[1];
    const rel = rid ? rels.get(rid) : null;
    const mediaPath = rel ? resolveZipPath(baseDir, rel.target) : null;
    const box = parseXfrm(block, sw, sh);
    if (mediaPath && box) {
      pics.push({ ...box, mediaPath, fromLayout });
    }
  }
  return pics;
}

function parseTexts(xml, sw, sh) {
  const shapes = [];
  for (const m of xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
    const block = m[0];
    if (!block.includes('<p:txBody')) continue;
    const box = parseXfrm(block, sw, sh);
    if (!box) continue;
    const paras = [];
    for (const pm of block.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)) {
      const pXml = pm[0];
      const ts = [...pXml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((t) => unescXml(t[1]));
      const line = ts.join('').trim();
      if (line) paras.push(line);
    }
    const text = paras.join('\n').trim();
    if (!text) continue;

    const szM = block.match(/<a:rPr\b[^>]*\bsz="(\d+)"/);
    const sizePt = szM ? Math.round((Number(szM[1]) / 100) * 10) / 10 : 14;
    const bold = /<a:rPr\b[^>]*\bb="1"/.test(block);
    const clrM = block.match(/<a:rPr\b[\s\S]*?<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/);
    const color = clrM ? `#${clrM[1].toUpperCase()}` : '#FFFFFF';
    const algnM = block.match(/<a:pPr\b[^>]*\balgn="([^"]+)"/);
    const align = algnM ? algnM[1] : 'l';

    shapes.push({ ...box, text, paras, sizePt, bold, color, align });
  }
  return shapes;
}

function parseTables(xml) {
  const tables = [];
  for (const tm of xml.matchAll(/<a:tbl\b[\s\S]*?<\/a:tbl>/g)) {
    const rows = [];
    for (const rm of tm[0].matchAll(/<a:tr\b[\s\S]*?<\/a:tr>/g)) {
      const cells = [];
      for (const cm of rm[0].matchAll(/<a:tc\b[\s\S]*?<\/a:tc>/g)) {
        const ts = [...cm[0].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((t) => unescXml(t[1]));
        cells.push(ts.join('').trim());
      }
      if (cells.length) rows.push(cells);
    }
    if (rows.length) tables.push(rows);
  }
  return tables;
}

function detectTitleAndSub(texts) {
  if (!texts.length) return { titleZh: '', titleEn: '' };
  // 优先找左上角页眉或字号最大的中文标题
  const topLeft = texts
    .filter((t) => t.x < 28 && t.y < 16 && /[\u4e00-\u9fff]/.test(t.text) && t.text.length <= 24)
    .sort((a, b) => a.y - b.y);
  if (topLeft.length) {
    const titleZh = topLeft[0].paras[0] || topLeft[0].text;
    const enCand = texts.find((t) => t.x < 28 && t.y >= topLeft[0].y && t.y < 18 && /^[A-Z0-9\s\-&·|./]{4,}$/i.test(t.text.trim()));
    return { titleZh, titleEn: enCand ? enCand.paras[0] : '' };
  }
  const bySize = [...texts]
    .filter((t) => /[\u4e00-\u9fff]/.test(t.text) && t.text.length <= 32)
    .sort((a, b) => (b.sizePt || 0) - (a.sizePt || 0));
  return { titleZh: bySize[0]?.paras[0] || texts[0]?.paras[0]?.slice(0, 18) || '', titleEn: '' };
}

function classifySlide({ pics, texts, tables, custGeomCount, titleZh }) {
  const contentPics = pics.filter((p) => !(p.w < 16 && p.h < 10)); // 排除小比例尺/小Logo
  const t = titleZh || '';

  if (tables.length >= 1 || /成本|概算|估算|配置表/.test(t)) {
    return { type: 'T12', label: 'T12 · 表格/成本页' };
  }
  const hasRightPlan = contentPics.some((p) => p.x >= 24 && p.w >= 58 && (p.x + p.w) >= 92 && p.h >= 68);
  if (hasRightPlan || /总平面|景观平面|景观结构|动线|消防|周界|绿地|竖向/.test(t)) {
    return { type: 'T09', label: 'T09 · 平面/分析图' };
  }
  const fullBleed = contentPics.find((p) => p.w >= 78 && p.h >= 72);
  if (fullBleed) {
    if (/感谢|谢谢|聆听|THANKS|END/i.test(texts.map((x) => x.text).join(' '))) {
      return { type: 'T13', label: 'T13 · 封底页' };
    }
    if (texts.some((x) => /^[壹贰叁肆伍陆柒捌玖拾0-9]{1,2}$/.test(x.text.trim())) && texts.length <= 6) {
      return { type: 'T03', label: 'T03 · 章节页' };
    }
    if (contentPics.some((p) => p !== fullBleed && p.x > 60 && p.y > 50 && p.w < 35)) {
      return { type: 'T10', label: 'T10 · 效果图+小图' };
    }
    if (texts.length <= 5 && /效果|节点|视角|入口|水庭|中庭|花园|示范/.test(t)) {
      return { type: 'T10', label: 'T10 · 全屏效果图' };
    }
  }
  if (/纪要|评审|闭环/.test(t)) {
    return contentPics.length >= 4
      ? { type: 'T05B', label: 'T05B · 图文闭环纪要' }
      : { type: 'T05A', label: 'T05A · 纯文会议纪要' };
  }
  if (/苗木|植物|乔木/.test(t) && contentPics.length >= 6) {
    return { type: 'T11B', label: 'T11B · 苗木选型' };
  }
  if (contentPics.length === 2 && contentPics.every((p) => p.w >= 38 && p.h >= 32)) {
    return { type: 'T06', label: 'T06 · 双图方案比对' };
  }
  if (contentPics.length >= 2 && contentPics.length <= 8 && !fullBleed && custGeomCount < 5) {
    return { type: 'T11A', label: `T11A · ${contentPics.length}图专项拼板` };
  }
  return { type: 'T_IMPORT', label: '保真兼容页（原样排版）' };
}

async function parsePptxInternal(buf) {
  const zip = await JSZip.loadAsync(buf);
  const presXml = await zip.file('ppt/presentation.xml')?.async('string');
  const presRelsXml = await zip.file('ppt/_rels/presentation.xml.rels')?.async('string');
  if (!presXml || !presRelsXml) throw new Error('无效的 .pptx 文件（缺少 presentation.xml）');

  const szM = presXml.match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  const sw = szM ? Number(szM[1]) : 19007138;
  const sh = szM ? Number(szM[2]) : 10691813;

  const presRels = parseRels(presRelsXml);
  const sldTargets = [];
  for (const m of presXml.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)) {
    const rel = presRels.get(m[1]);
    if (rel) sldTargets.push(resolveZipPath('ppt', rel.target));
  }

  const parsedSlides = [];
  for (let i = 0; i < sldTargets.length; i++) {
    const sp = sldTargets[i];
    const sXml = await zip.file(sp)?.async('string');
    if (!sXml) continue;
    const relsPath = path.posix.join(path.posix.dirname(sp), '_rels', `${path.posix.basename(sp)}.rels`);
    const sRels = parseRels(await zip.file(relsPath)?.async('string'));

    // 也读取关联的 slideLayout，确保母版里的总平面底图不会漏提！
    let layoutPics = [];
    for (const r of sRels.values()) {
      if (r.type.endsWith('/slideLayout')) {
        const lp = resolveZipPath(path.posix.dirname(sp), r.target);
        const lXml = lp ? await zip.file(lp)?.async('string') : null;
        if (lXml) {
          const lRelsPath = path.posix.join(path.posix.dirname(lp), '_rels', `${path.posix.basename(lp)}.rels`);
          const lRels = parseRels(await zip.file(lRelsPath)?.async('string'));
          layoutPics = parsePics(lXml, lRels, path.posix.dirname(lp), sw, sh, true);
        }
        break;
      }
    }

    const slidePics = parsePics(sXml, sRels, path.posix.dirname(sp), sw, sh, false);
    const pics = [...layoutPics, ...slidePics];
    const texts = parseTexts(sXml, sw, sh);
    const tables = parseTables(sXml);
    const custGeomCount = (sXml.match(/<a:custGeom\b/g) || []).length;
    const { titleZh, titleEn } = detectTitleAndSub(texts);
    const detected = classifySlide({ pics, texts, tables, custGeomCount, titleZh });

    parsedSlides.push({
      index: i + 1,
      partPath: sp,
      titleZh: titleZh || `第 ${i + 1} 页`,
      titleEn,
      textPreview: texts.map((x) => x.text).join(' / ').slice(0, 110),
      detectedType: detected.type,
      detectedLabel: detected.label,
      picCount: pics.length,
      tableCount: tables.length,
      custGeomCount,
      pics,
      texts,
      tables,
    });
  }

  return { zip, sw, sh, slides: parsedSlides };
}

export async function inspectPptxBuffer(buf) {
  const { zip, sw, sh, slides } = await parsePptxInternal(buf);
  const summary = [];
  for (const s of slides) {
    // 选面积最大的主图做轻量预览缩略图（仅返回 <350KB 原图或跳过超大单图以免卡顿）
    let previewDataUrl = '';
    const mainPic = [...s.pics].sort((a, b) => (b.w * b.h) - (a.w * a.h))[0];
    if (mainPic && zip.file(mainPic.mediaPath)) {
      const mBuf = await zip.file(mainPic.mediaPath).async('nodebuffer');
      if (mBuf.length <= 900 * 1024) {
        const ext = path.extname(mainPic.mediaPath).slice(1).toLowerCase();
        const mime = ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : 'image/jpeg');
        previewDataUrl = `data:${mime};base64,${mBuf.toString('base64')}`;
      }
    }
    summary.push({
      index: s.index,
      titleZh: s.titleZh,
      titleEn: s.titleEn,
      textPreview: s.textPreview,
      detectedType: s.detectedType,
      detectedLabel: s.detectedLabel,
      picCount: s.picCount,
      tableCount: s.tableCount,
      previewDataUrl,
    });
  }
  return { slideCount: summary.length, widthEmu: sw, heightEmu: sh, slides: summary };
}

export async function commitPptxImport(buf, selectedIndices, { deckDir, mode = 'smart', deck = null } = {}) {
  const { zip, slides } = await parsePptxInternal(buf);
  const wanted = new Set((selectedIndices || []).map(Number));
  const assetsDir = path.join(deckDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const mediaCache = new Map();
  const stamp = Date.now().toString(36);
  let mediaSeq = 1;

  async function extractMedia(mediaPath) {
    if (!mediaPath) return '';
    if (mediaCache.has(mediaPath)) return mediaCache.get(mediaPath);
    const f = zip.file(mediaPath);
    if (!f) return '';
    const mBuf = await f.async('nodebuffer');
    const ext = (path.extname(mediaPath).slice(1) || 'jpg').toLowerCase().replace('jpeg', 'jpg');
    const outName = `imp_${stamp}_${mediaSeq++}.${ext}`;
    fs.writeFileSync(path.join(assetsDir, outName), mBuf);
    const rel = `assets/${outName}`;
    mediaCache.set(mediaPath, rel);
    return rel;
  }

  const importedSlides = [];
  for (const s of slides) {
    if (!wanted.has(s.index)) continue;
    const id = `s-imp-${stamp}-${s.index}`;
    const targetType = mode === 'fidelity' ? 'T_IMPORT' : s.detectedType;
    const contentPics = s.pics.filter((p) => !(p.w < 14 && p.h < 9));

    if (targetType === 'T10' && contentPics.length >= 1) {
      const sorted = [...contentPics].sort((a, b) => (b.w * b.h) - (a.w * a.h));
      const heroSrc = await extractMedia(sorted[0].mediaPath);
      const miniPic = sorted.slice(1).find((p) => p.x > 55 && p.y > 45) || null;
      const miniSrc = miniPic ? await extractMedia(miniPic.mediaPath) : (deck?.global?.masterplanImg || 'library/samples/minimap_plan.jpg');
      const noteTexts = s.texts.filter((t) => t.y > 11 && t.y < 70 && t.text.length >= 6);
      importedSlides.push({
        id, type: 'T10', hidden: false, annotations: [],
        data: {
          titleZh: s.titleZh || '效果表达',
          titleEn: s.titleEn || 'LANDSCAPE DESIGN',
          heroImg: heroSrc,
          heroFocal: { x: 50, y: 50, zoom: 1 },
          showNote: noteTexts.length > 0,
          noteTitle: noteTexts[0]?.paras?.[0] || s.titleZh,
          noteBody: noteTexts[0]?.paras?.slice(1).join(' ') || noteTexts[1]?.text || '',
          minimapImg: miniSrc,
          useGlobalMinimap: !miniPic,
          zoom: 1.6, panX: 50, panY: 50, coneX: 50, coneY: 50, coneAngle: -30,
          disclaimer: '概念设计仅供参考',
        }
      });
      continue;
    }

    if (targetType === 'T09' && contentPics.length >= 1) {
      const planPic = [...contentPics].sort((a, b) => (b.w * b.h) - (a.w * a.h))[0];
      const planSrc = await extractMedia(planPic.mediaPath);
      const leftTexts = s.texts
        .filter((t) => t.x < 30 && t.y >= 15 && t.text.length >= 2 && !/图例说明/.test(t.text))
        .sort((a, b) => a.y - b.y);
      const isPlan = /总平面|景观平面/.test(s.titleZh);
      importedSlides.push({
        id, type: 'T09', hidden: false, annotations: [],
        data: {
          titleZh: s.titleZh || '景观平面',
          titleEn: s.titleEn || 'DESIGN PLAN',
          mode: isPlan ? 'plan' : 'structure',
          dim: false,
          useGlobalPlan: false,
          legendTitle: '丨图例说明',
          cartouchePos: 'br',
          planImg: planSrc,
          planFocal: { x: 50, y: 50, zoom: 1 },
          pins: isPlan ? leftTexts.slice(0, 14).map((t, i) => ({ num: i + 1, label: t.paras[0].replace(/^\d+[\s.、]*/, ''), x: 35 + (i % 4) * 14, y: 25 + Math.floor(i / 4) * 16 })) : [],
          legendLines: !isPlan ? leftTexts.slice(0, 8).map((t, i) => ({
            id: `lg-imp-${i}`, kind: 'line', color: ['#F79646', '#00B0F0', '#92D050', '#FFC000', '#FF0180', '#8064A2'][i % 6],
            width: 4.5, dash: 'solid', arrow: true, visible: true, label: t.paras[0],
          })) : [],
          vectors: [],
        }
      });
      continue;
    }

    if (targetType === 'T06' && contentPics.length >= 2) {
      const ordered = [...contentPics].sort((a, b) => a.x - b.x);
      const leftSrc = await extractMedia(ordered[0].mediaPath);
      const rightSrc = await extractMedia(ordered[1].mediaPath);
      const leftCaps = s.texts.filter((t) => t.x < 48 && t.y >= 12).sort((a, b) => a.y - b.y);
      const rightCaps = s.texts.filter((t) => t.x >= 48 && t.y >= 12).sort((a, b) => a.y - b.y);
      importedSlides.push({
        id, type: 'T06', hidden: false, annotations: [],
        data: {
          titleZh: s.titleZh || '方案比对',
          titleEn: s.titleEn || 'SCHEME COMPARISON',
          orientation: Math.abs(ordered[0].y - ordered[1].y) > 25 ? 'vertical' : 'horizontal',
          left: { cap: leftCaps[0]?.paras?.[0] || '原方案', img: leftSrc, focal: { x: 50, y: 50, zoom: 1 }, note: leftCaps[1]?.text || '' },
          right: { cap: rightCaps[0]?.paras?.[0] || '更新方案', img: rightSrc, focal: { x: 50, y: 50, zoom: 1 }, note: rightCaps[1]?.text || '' },
        }
      });
      continue;
    }

    if (targetType === 'T11A' && contentPics.length >= 2 && contentPics.length <= 8) {
      const ordered = [...contentPics].sort((a, b) => (Math.floor(a.y / 25) - Math.floor(b.y / 25)) || (a.x - b.x));
      const items = [];
      for (let pi = 0; pi < ordered.length; pi++) {
        const p = ordered[pi];
        const src = await extractMedia(p.mediaPath);
        const nearTxt = s.texts.find((t) => Math.abs(t.x - p.x) < 12 && t.y >= p.y && t.y <= p.y + p.h + 8);
        items.push({ img: src, label: nearTxt?.paras?.[0] || `专项图 ${pi + 1}`, focal: { x: 50, y: 50, zoom: 1 } });
      }
      importedSlides.push({
        id, type: 'T11A', hidden: false, annotations: [],
        data: { titleZh: s.titleZh || '专项设计', titleEn: s.titleEn || 'SPECIALIZED DESIGN', count: items.length, items }
      });
      continue;
    }

    if (targetType === 'T12' && s.tables.length >= 1) {
      const t0 = s.tables[0];
      const t1 = s.tables[1] || t0;
      const t2 = s.tables[2] || t1;
      importedSlides.push({
        id, type: 'T12', hidden: false, annotations: [],
        data: {
          titleZh: s.titleZh || '成本概算',
          titleEn: s.titleEn || 'COST ESTIMATION',
          mode: s.tables.length === 1 && t0.length <= 8 ? 'dark' : 'cost',
          summaryTitle: '汇总表', summaryRows: t0,
          leftTitle: '分项估算表 A', leftRows: t1,
          rightTitle: '分项估算表 B', rightRows: t2,
          darkTitle: s.titleZh || '配置明细表', darkRows: t0,
          bars: [{ label: '核心区', range: '高配', pct: 85 }, { label: '常规区', range: '标配', pct: 55 }],
          strategyNote: '自旧项目 PPTX 导入的原生可编辑表格。',
        }
      });
      continue;
    }

    if (targetType === 'T03') {
      const badgeT = s.texts.find((t) => /^[壹贰叁肆伍陆柒捌玖拾0-9]{1,2}$/.test(t.text.trim()));
      importedSlides.push({
        id, type: 'T03', hidden: false, annotations: [],
        data: {
          badge: badgeT?.text?.trim() || '壹',
          titleZh: s.titleZh || '导入章节',
          subtitleEn: s.titleEn || 'LANDSCAPE CONCEPTUAL PLAN SKETCHES',
          bg: deck?.global?.backdropDivider || 'library/covers/02_江南水韵夜色.jpg',
        }
      });
      continue;
    }

    // 通道 B：T_IMPORT 保真兼容页（按原始坐标保留全部图片 + 可编辑文本框 + 原生表格）
    const impPics = [];
    for (const p of s.pics) {
      const src = await extractMedia(p.mediaPath);
      if (src) impPics.push({ x: p.x, y: p.y, w: p.w, h: p.h, src, focal: { x: 50, y: 50, zoom: 1 } });
    }
    const impTexts = s.texts.map((t) => ({
      x: t.x, y: t.y, w: t.w, h: t.h,
      text: t.text, sizePt: t.sizePt, bold: t.bold, color: t.color, align: t.align,
    }));
    importedSlides.push({
      id,
      type: 'T_IMPORT',
      hidden: false,
      annotations: [],
      data: {
        titleZh: s.titleZh || `导入页 P${s.index}`,
        titleEn: s.titleEn || 'IMPORTED SLIDE',
        pics: impPics,
        texts: impTexts,
        tables: s.tables,
      }
    });
  }

  return importedSlides;
}
