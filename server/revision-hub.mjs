/* ==========================================================================
   甲方多轮改稿闭环引擎 (server/revision-hub.mjs)
   1. 纪要智能拆单：将甲方微信/会议纪要/语音文本拆分为编号待办，并自动匹配目标页面
   2. 网页审稿包导入：解析静态网页演示包导出的 .review.json，同步生成改稿待办与精确坐标圈注
   3. 一键生成 T05B / T06 评审闭环对照页：自动从历史版本快照抓取修改前旧图 + 当前新图，
      T05B 超过 6 条自动续页，100% 兼容 renderer.js 与原生 PPTX 导出器
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';

function uid(prefix = 'rev') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function cleanText(s) {
  return String(s || '').replace(/\r\n/g, '\n').trim();
}

export function extractPrimarySlideImage(slide, deck = null) {
  if (!slide) return '';
  const d = slide.data || {};
  const candidates = [
    d.heroImg,
    d.planImg,
    d.bg,
    d.mainImg,
    d.right?.img,
    d.left?.img,
    d.images?.[0]?.src,
    d.items?.[0]?.img,
    d.items?.[0]?.src,
    d.scenes?.[0]?.img,
    d.details?.[0]?.img,
    d.rows?.[0]?.items?.[0]?.img,
    d.cards?.[0]?.after,
    deck?.global?.masterplanImg,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim() && !c.startsWith('data:')) return c.trim();
  }
  return '';
}

function getSlideDisplayTitle(slide, idx) {
  const d = slide?.data || {};
  return d.titleZh || d.titleLine1 || d.heroTitle || slide?.type || `第${idx + 1}页`;
}

function matchSlideForComment(comment, slides = []) {
  if (!slides.length) return { slideId: '', slideIndex: 0, confidence: 'none' };

  // 1) Explicit page reference: P14, p08, 第14页, 14页
  const explicit = comment.match(/(?:^|[^\dA-Za-z])(?:[Pp]\s*0*(\d{1,3})|第\s*0*(\d{1,3})\s*页|0*(\d{1,3})\s*页)/);
  if (explicit) {
    const num = Number(explicit[1] || explicit[2] || explicit[3]);
    if (num >= 1 && num <= slides.length) {
      return { slideId: slides[num - 1].id || '', slideIndex: num - 1, confidence: 'explicit-page' };
    }
  }

  // 2) Exact/partial slide title match
  const lower = comment.toLowerCase();
  let bestIdx = -1;
  let bestScore = 0;

  const KEYWORD_TYPE_HINTS = [
    { re: /封面|案名|标题|首页/, types: ['T01', 'T07A'] },
    { re: /目录|篇章|架构/, types: ['T02', 'T03'] },
    { re: /总平|总图|平面|动线|消防|车行|人行|竖向|标高|绿地|围墙|管井/, types: ['T09'] },
    { re: /区位|基地|规划指标|红线/, types: ['T14'] },
    { re: /客群|定位|生活场景|受众/, types: ['T08'] },
    { re: /策略|价值|卖点/, types: ['T15'] },
    { re: /效果图|门厅|入口|水景|水院|连廊|景墙|会所|下沉|示范区|视角|节点/, types: ['T10', 'T16'] },
    { re: /铺装|石材|灯具|软装|部品|材质|意向/, types: ['T11A'] },
    { re: /苗木|植物|乔木|树种|乌桕|香樟|桂花|松/, types: ['T11B'] },
    { re: /成本|造价|概算|预算|单方|配置表/, types: ['T12'] },
  ];

  slides.forEach((s, idx) => {
    if (s.hidden) return;
    let score = 0;
    const title = getSlideDisplayTitle(s, idx).toLowerCase();
    const sub = String(s.data?.subtitleZh || s.data?.noteTitle || '').toLowerCase();
    if (title.length >= 2 && lower.includes(title)) score += 12;
    else {
      // 2-char CJK bi-gram overlap
      for (let i = 0; i < title.length - 1; i++) {
        const bg = title.slice(i, i + 2);
        if (/[\u4e00-\u9fff]{2}/.test(bg) && lower.includes(bg)) score += 3;
      }
    }
    if (sub.length >= 2 && lower.includes(sub)) score += 5;

    for (const h of KEYWORD_TYPE_HINTS) {
      if (h.re.test(comment) && h.types.includes(s.type)) score += 4;
    }
    // Bonus for T09 mode label matching
    if (s.type === 'T09') {
      const modeMap = {
        plan: /总平|总图/, structure: /结构/, vehicle: /车行/, pedestrian: /人行/,
        fire: /消防/, boundary: /周界|围墙/, green: /绿地/, elevation: /竖向|标高/,
        utility: /管井|设备/, sightline: /视线/, scale: /尺度/, visit: /参观|示范区动线/,
      };
      if (modeMap[s.data?.mode]?.test(comment)) score += 8;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });

  if (bestIdx >= 0 && bestScore >= 4) {
    return { slideId: slides[bestIdx].id || '', slideIndex: bestIdx, confidence: bestScore >= 10 ? 'high' : 'keyword' };
  }
  return { slideId: slides[0]?.id || '', slideIndex: 0, confidence: 'fallback' };
}

export function parseClientMinutes({ text, deck, existingCount = 0, source = 'minutes' }) {
  const raw = cleanText(text);
  if (!raw) throw new Error('请输入甲方会议纪要或修改意见文本');

  // Split by numbered items, bullets, or blank lines
  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(/([。；;])\s*(?=\d{1,2}[.、)）]\s*)/g, '$1\n');

  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);
  const itemsRaw = [];
  let buf = '';
  const itemStartRe = /^(?:(?:\d{1,2}|[一二三四五六七八九十]+)[.、)）:：]|[-*•·▪︎]|【[^】]+】|R\d+\s*[:：]?)\s*/;

  for (const line of lines) {
    if (/^(?:会议纪要|评审意见|修改意见|纪要汇总|日期|时间|参会)[:：]?/.test(line) && line.length < 28) continue;
    if (itemStartRe.test(line)) {
      if (buf) itemsRaw.push(buf);
      buf = line.replace(itemStartRe, '').trim();
    } else if (lines.length <= 12 && line.length >= 6) {
      if (buf) itemsRaw.push(buf);
      buf = line;
    } else {
      buf = buf ? `${buf} ${line}` : line;
    }
  }
  if (buf) itemsRaw.push(buf);

  const slides = deck?.slides || [];
  const now = new Date().toISOString();
  const revisions = itemsRaw
    .filter((t) => t.length >= 2)
    .slice(0, 60)
    .map((comment, idx) => {
      const match = matchSlideForComment(comment, slides);
      const slide = slides[match.slideIndex];
      const title = comment.length > 26 ? `${comment.slice(0, 26)}…` : comment;
      return {
        id: uid('rev'),
        code: `R${String(existingCount + idx + 1).padStart(2, '0')}`,
        slideId: match.slideId,
        slideIndex: match.slideIndex,
        slideTitle: getSlideDisplayTitle(slide, match.slideIndex),
        matchConfidence: match.confidence,
        title,
        comment,
        reply: '',
        status: 'open',
        source,
        beforeImg: extractPrimarySlideImage(slide, deck),
        afterImg: '',
        annotationId: '',
        createdAt: now,
        updatedAt: now,
      };
    });

  return { ok: true, count: revisions.length, revisions };
}

export function parseWebReviewPackage({ payload, deck, existingCount = 0 }) {
  const pkg = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!pkg || typeof pkg !== 'object') throw new Error('无效的审稿包 JSON');
  const pins = Array.isArray(pkg.pins) ? pkg.pins : (Array.isArray(pkg.comments) ? pkg.comments : []);
  if (!pins.length) throw new Error('审稿包内未包含任何批注条目');

  const slides = deck?.slides || [];
  const now = new Date().toISOString();
  const revisions = [];
  const annotationsToAdd = [];

  pins.slice(0, 100).forEach((pin, idx) => {
    const comment = cleanText(pin.comment || pin.text || '');
    if (!comment) return;
    let slideIdx = slides.findIndex((s) => pin.slideId && s.id === pin.slideId);
    if (slideIdx < 0 && Number.isInteger(pin.slideIndex) && pin.slideIndex >= 0 && pin.slideIndex < slides.length) {
      slideIdx = pin.slideIndex;
    }
    if (slideIdx < 0) slideIdx = 0;
    const slide = slides[slideIdx];
    const code = `R${String(existingCount + revisions.length + 1).padStart(2, '0')}`;
    const reviewer = cleanText(pin.reviewer || pkg.reviewer || '甲方审稿');
    const annId = uid('ann');
    const x = Math.max(4, Math.min(92, Number(pin.x ?? 50)));
    const y = Math.max(6, Math.min(90, Number(pin.y ?? 50)));

    annotationsToAdd.push({
      slideIndex: slideIdx,
      slideId: slide?.id || '',
      annotation: {
        id: annId,
        kind: 'callout',
        x1: Math.max(4, x - 8),
        y1: Math.max(6, y - 8),
        x2: x,
        y2: y,
        color: '#FF3B30',
        label: `${code} [${reviewer}] ${comment.slice(0, 36)}`,
      },
    });

    revisions.push({
      id: uid('rev'),
      code,
      slideId: slide?.id || '',
      slideIndex: slideIdx,
      slideTitle: getSlideDisplayTitle(slide, slideIdx),
      matchConfidence: 'web-pin',
      title: `[${reviewer}] ${comment.slice(0, 22)}${comment.length > 22 ? '…' : ''}`,
      comment: `[${reviewer}] ${comment}`,
      reply: '',
      status: 'open',
      source: 'web-review',
      beforeImg: extractPrimarySlideImage(slide, deck),
      afterImg: '',
      annotationId: annId,
      createdAt: pin.createdAt || now,
      updatedAt: now,
    });
  });

  return {
    ok: true,
    importedCount: revisions.length,
    reviewer: cleanText(pkg.reviewer || '甲方审稿'),
    revisions,
    annotationsToAdd,
  };
}

function loadBaselineDeck(deckDir, baselineVersionId) {
  if (!baselineVersionId) return null;
  const safeId = path.basename(String(baselineVersionId)).replace(/\.json$/i, '');
  const candidates = [
    path.join(deckDir, 'history', 'snapshots', `${safeId}.json`),
    path.join(deckDir, 'snapshots', `${safeId}.json`),
  ];
  for (const fp of candidates) {
    if (fs.existsSync(fp)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf-8'));
        return parsed?.deck || parsed;
      } catch (_) {}
    }
  }
  return null;
}

export function generateClosureSlides({
  deck,
  deckDir,
  revisionIds = [],
  baselineVersionId = '',
  mode = 'T05B',
  batchLabel = '',
}) {
  const allRevs = Array.isArray(deck?.revisions) ? deck.revisions : [];
  const chosen = revisionIds.length
    ? allRevs.filter((r) => revisionIds.includes(r.id))
    : allRevs.filter((r) => r.status === 'done');
  const effective = chosen.length ? chosen : allRevs;
  if (!effective.length) throw new Error('请先添加或勾选至少一条改稿意见');

  const baselineDeck = loadBaselineDeck(deckDir, baselineVersionId);
  const slides = deck?.slides || [];
  const fallbackOldImg = (deck?.history?.images || [])[0]?.src || deck?.global?.masterplanImg || '';

  const pairs = effective.map((rev, idx) => {
    let curIdx = slides.findIndex((s) => rev.slideId && s.id === rev.slideId);
    if (curIdx < 0 && Number.isInteger(rev.slideIndex) && rev.slideIndex >= 0 && rev.slideIndex < slides.length) {
      curIdx = rev.slideIndex;
    }
    const curSlide = curIdx >= 0 ? slides[curIdx] : null;
    const baseSlide = baselineDeck?.slides?.find((s) => rev.slideId && s.id === rev.slideId)
      || (curIdx >= 0 ? baselineDeck?.slides?.[curIdx] : null);

    const afterImg = rev.afterImg || extractPrimarySlideImage(curSlide, deck) || fallbackOldImg;
    const beforeImg = (baseSlide ? extractPrimarySlideImage(baseSlide, baselineDeck) : '')
      || rev.beforeImg
      || fallbackOldImg
      || afterImg;

    const qText = `${rev.code || `R${idx + 1}`} · ${rev.comment || rev.title || '甲方评审意见'}`;
    const aText = rev.reply?.trim()
      ? `落实调整：${rev.reply.trim()}`
      : `落实调整：已在 P${String((curIdx >= 0 ? curIdx : 0) + 1).padStart(2, '0')} 完成优化调整并更新方案图纸。`;

    return { rev, qText, aText, beforeImg, afterImg };
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  const label = cleanText(batchLabel) || `${dateTag} 评审闭环对照`;
  const generatedSlides = [];

  if (mode === 'T06') {
    pairs.forEach((p, idx) => {
      generatedSlides.push({
        id: uid('s_t06'),
        type: 'T06',
        hidden: false,
        data: {
          titleZh: `设计调整对比 (${p.rev.code || idx + 1})`,
          titleEn: 'DESIGN REVISION COMPARISON',
          orientation: 'horizontal',
          left: {
            cap: `修改前 · ${p.rev.slideTitle || '原版方案'}`,
            img: p.beforeImg,
            focal: { x: 50, y: 50, zoom: 1 },
            note: p.qText,
          },
          right: {
            cap: `调整后 · ${label}`,
            img: p.afterImg,
            focal: { x: 50, y: 50, zoom: 1 },
            note: p.aText,
          },
        },
        speakerNotes: `本页汇报 ${p.rev.code || ''} 调整前后对比：针对「${(p.rev.comment || '').slice(0, 40)}」，左侧为上轮原方案，右侧为调整后最新落位，${p.aText}`,
      });
    });
  } else {
    // T05B: strict max 6 cards per page, auto-paginate!
    const pageCount = Math.ceil(pairs.length / 6);
    for (let pi = 0; pi < pageCount; pi++) {
      const chunk = pairs.slice(pi * 6, (pi + 1) * 6);
      generatedSlides.push({
        id: uid('s_t05b'),
        type: 'T05B',
        hidden: false,
        data: {
          titleZh: '会议纪要 · 评审闭环',
          titleEn: 'REVIEW CLOSURE',
          batchLabel: pageCount > 1 ? `${label} (${pi + 1}/${pageCount})` : label,
          cards: chunk.map((p) => ({
            q: p.qText,
            a: p.aText,
            before: p.beforeImg,
            after: p.afterImg,
            beforeFocal: { x: 50, y: 50, zoom: 1 },
            afterFocal: { x: 50, y: 50, zoom: 1 },
          })),
        },
        speakerNotes: `本页为本轮评审闭环对照${pageCount > 1 ? `第 ${pi + 1}/${pageCount} 页` : ''}，共呈现 ${chunk.length} 项修改前后图文落实结果。`,
      });
    }
  }

  return {
    ok: true,
    mode,
    baselineUsed: !!baselineDeck,
    slideCount: generatedSlides.length,
    itemCount: pairs.length,
    slides: generatedSlides,
  };
}
