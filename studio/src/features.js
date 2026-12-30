/* ==========================================================================
   Studio 进阶闭环功能模块：
   - 单一全局总平联动 & 旧图自动留痕
   - 轻量「修改圈注层」画布交互（红框 / 圆圈 / 引线标注，支持缩放态拖拽）
   - 汇报前「一键出图体检」（占位字 / 破图 / 低清图 / 文本溢出 / T09 闭环）
   ========================================================================== */

export function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function archiveOldImage(deck, src, role = 'image', label = '历史旧图') {
  if (!deck || !src || src.startsWith('data:')) return;
  deck.history = deck.history || { images: [] };
  deck.history.images = deck.history.images || [];
  const exists = deck.history.images.findIndex((it) => it.src === src);
  if (exists >= 0) deck.history.images.splice(exists, 1);
  deck.history.images.unshift({
    id: uid('himg'),
    src,
    role,
    label,
    savedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
  });
  if (deck.history.images.length > 40) deck.history.images.length = 40;
}

export function syncGlobalMasterplan(deck, newSrc) {
  if (!deck || !newSrc) return { t09Count: 0, t10Count: 0 };
  deck.global = deck.global || {};
  const prev = deck.global.masterplanImg;
  if (prev && prev !== newSrc) {
    archiveOldImage(deck, prev, 'masterplan', '旧版全局总平面');
  }
  deck.global.masterplanImg = newSrc;
  let t09Count = 0;
  let t10Count = 0;
  (deck.slides || []).forEach((s) => {
    if (s.type === 'T09' && s.data && s.data.useGlobalPlan !== false) {
      s.data.planImg = newSrc;
      t09Count++;
    } else if (s.type === 'T10' && s.data && s.data.useGlobalMinimap !== false) {
      s.data.minimapImg = newSrc;
      t10Count++;
    }
  });
  return { t09Count, t10Count };
}

// 递归收集某页引用的所有图片字段
function collectSlideImages(slide, deck) {
  const d = slide.data || {};
  const g = deck.global || {};
  const out = [];
  const push = (src, role, minW = 500) => { if (src) out.push({ src, role, minW }); };
  switch (slide.type) {
    case 'T01': push(d.bg || g.backdropCover, '封面底图', 1000); break;
    case 'T02': case 'T03': case 'T04': push(d.bg || g.backdropDivider, '背景底图', 900); break;
    case 'T05B':
      (d.cards || []).forEach((c, i) => {
        push(c.before, `意见${i + 1}修改前`, 300);
        push(c.after, `意见${i + 1}调整后`, 300);
      });
      break;
    case 'T06':
      push(d.left?.img, '左方案图', 600);
      push(d.right?.img, '右方案图', 600);
      break;
    case 'T07A': push(d.bg, '意境海报底图', 800); break;
    case 'T07B': (d.cards || []).forEach((c, i) => push(c.img, `文化基因${i + 1}`, 350)); break;
    case 'T08': (d.gallery || []).forEach((gi, i) => push(gi.img, `意向图${i + 1}`, 350)); break;
    case 'T09':
      push((d.useGlobalPlan !== false && g.masterplanImg) ? g.masterplanImg : d.planImg, '总平面/分析底图', 900);
      break;
    case 'T10':
      push(d.heroImg, '全屏主效果图', 1000);
      push((d.useGlobalMinimap !== false && g.masterplanImg) ? g.masterplanImg : d.minimapImg, '右下角小地图', 500);
      break;
    case 'T11A': (d.items || []).slice(0, d.count || 5).forEach((it, i) => push(it.img, `拼板图${i + 1}`, 400)); break;
    case 'T11B':
      (d.rows || []).forEach((r) => (r.items || []).forEach((p) => push(p.img, `苗木图(${p.name})`, 260)));
      break;
    case 'T13': push(d.bg || g.backdropEnding, '封底底图', 900); break;
    case 'T14': push(d.mapImg || g.masterplanImg, '区位/基地大图', 800); break;
    case 'T15': (d.pillars || []).slice(0, d.count || 4).forEach((p, i) => push(p.img, `策略柱${i + 1}配图`, 350)); break;
    case 'T16':
      push(d.planImg || g.masterplanImg, '节点放大平面', 800);
      (d.details || []).slice(0, 2).forEach((dt, i) => push(dt.img, `节点意向图${i + 1}`, 400));
      break;
    case 'T_IMPORT': (d.pics || []).forEach((p, i) => push(p.src, `导入图${i + 1}`, 300)); break;
  }
  return out;
}

// 递归提取页面内所有字符串用于占位字扫描
function collectSlideStrings(obj, out = []) {
  if (typeof obj === 'string') {
    if (!obj.startsWith('library/') && !obj.startsWith('assets/') && !obj.startsWith('links/') && !obj.startsWith('data:') && !/^#[0-9a-f]{6}$/i.test(obj)) {
      out.push(obj);
    }
  } else if (Array.isArray(obj)) {
    obj.forEach((v) => collectSlideStrings(v, out));
  } else if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (['id', 'legendId', 'bg', 'img', 'src', 'planImg', 'heroImg', 'minimapImg', 'before', 'after', 'color', 'dash', 'kind', 'mode', 'cartouchePos', 'region'].includes(k)) continue;
      collectSlideStrings(v, out);
    }
  }
  return out;
}

const PLACEHOLDER_RE = /请填写|新增节点\s*\d+|核心基因\d+|生活场景\s*\d+|意见条目|填写本视角|新增分析项\s*\d+|新章节标题|诗意案名|一句精炼核心空间主张|原方案痛点说明|更新方案优化价值/;

export async function runPreflightAudit(deck) {
  const issues = [];
  const allSrcs = [];
  const slides = deck.slides || [];

  slides.forEach((s, idx) => {
    if (s.hidden) {
      issues.push({
        slideIdx: idx, slideNum: idx + 1, slideType: s.type, sev: 'info',
        title: `第 ${idx + 1} 页已隐藏（导出 PPTX/PDF 时将跳过）`,
        desc: `${s.type} · ${s.data?.titleZh || s.data?.titleLine1 || '未命名'}`,
      });
      return;
    }
    collectSlideImages(s, deck).forEach((im) => allSrcs.push(im.src));
  });

  // 1. 服务端校验所有图片存在性与分辨率
  let mediaMap = {};
  try {
    const r = await fetch('api/preflight-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ srcs: allSrcs }),
    });
    const j = await r.json();
    if (j.ok && j.media) mediaMap = j.media;
  } catch (_) {}

  // 2. 逐页体检
  slides.forEach((s, idx) => {
    if (s.hidden) return;
    const d = s.data || {};
    const titleHint = d.titleZh || d.titleLine1 || s.type;

    // 2a. 图片破图 & 低分辨率预警
    for (const im of collectSlideImages(s, deck)) {
      const m = mediaMap[im.src];
      if (m && !m.exists) {
        issues.push({
          slideIdx: idx, slideNum: idx + 1, slideType: s.type, sev: 'err',
          title: `破图缺失：${im.role}`,
          desc: `第 ${idx + 1} 页 (${titleHint}) 找不到图片资源：${im.src}`,
        });
      } else if (m && m.exists && m.w > 0 && m.w < im.minW) {
        issues.push({
          slideIdx: idx, slideNum: idx + 1, slideType: s.type, sev: 'warn',
          title: `低分辨率大图预警：${im.role} (${m.w}×${m.h}px)`,
          desc: `第 ${idx + 1} 页 (${titleHint}) 建议宽度 ≥ ${im.minW}px，以防大屏汇报模糊`,
        });
      }
    }

    // 2b. 模板占位字扫描
    const strs = collectSlideStrings(d);
    const badHits = strs.filter((t) => PLACEHOLDER_RE.test(t));
    if (badHits.length) {
      issues.push({
        slideIdx: idx, slideNum: idx + 1, slideType: s.type, sev: 'warn',
        title: `残留模板占位文案（${badHits.length} 处）`,
        desc: `第 ${idx + 1} 页 (${titleHint}) 检测到：“${badHits[0].slice(0, 32)}”`,
      });
    }

    // 2c. 文本过长/潜在溢出预警
    if (s.type === 'T05A') {
      const leftLen = (d.leftItems || []).reduce((acc, it) => acc + (it.q?.length || 0) + (it.a?.length || 0), 0);
      const rightLen = (d.rightItems || []).reduce((acc, it) => acc + (it.q?.length || 0) + (it.a?.length || 0), 0);
      if (leftLen > 320 || rightLen > 320) {
        issues.push({
          slideIdx: idx, slideNum: idx + 1, slideType: s.type, sev: 'warn',
          title: `双栏纪要文字偏密（存在底部溢出风险）`,
          desc: `第 ${idx + 1} 页 (${titleHint}) 建议拆分为两页或使用字号微调缩小`,
        });
      }
    }
    if (s.type === 'T05B' && (d.cards || []).some((c) => ((c.q?.length || 0) + (c.a?.length || 0)) > 110)) {
      issues.push({
        slideIdx: idx, slideNum: idx + 1, slideType: s.type, sev: 'warn',
        title: `闭环卡片单条文案偏长`,
        desc: `第 ${idx + 1} 页 (${titleHint}) 部分意见+回复超过 110 字，可能挤压修改前后双图高度`,
      });
    }

    // 2d. T09 闭环逻辑体检
    if (s.type === 'T09' && d.mode !== 'plan') {
      const lgs = (d.legendLines || []).filter((l) => l.visible !== false);
      const vecs = d.vectors || [];
      const emptyLags = lgs.filter((l) => !vecs.some((v) => v.legendId === l.id));
      if (vecs.length > 0 && emptyLags.length > 0) {
        issues.push({
          slideIdx: idx, slideNum: idx + 1, slideType: s.type, sev: 'warn',
          title: `图例与矢量未闭环（${emptyLags.length} 项图例在彩平上无对应线条）`,
          desc: `第 ${idx + 1} 页 (${titleHint}) 缺少对应矢量：${emptyLags.map((x) => x.label).join('、')}`,
        });
      }
      if (d.useGlobalPlan === false) {
        issues.push({
          slideIdx: idx, slideNum: idx + 1, slideType: s.type, sev: 'info',
          title: `本页使用独立底图（已解除全局总平联动）`,
          desc: `第 ${idx + 1} 页 (${titleHint}) 如为 PS/CAD 成品分析图则属正常；若希望随全局总平同步请重新勾选联动`,
        });
      }
    }
  });

  const errCount = issues.filter((i) => i.sev === 'err').length;
  const warnCount = issues.filter((i) => i.sev === 'warn').length;
  const infoCount = issues.filter((i) => i.sev === 'info').length;
  const score = Math.max(0, 100 - errCount * 20 - warnCount * 6);
  return { score, errCount, warnCount, infoCount, issues };
}

// ---------- 轻量「修改圈注层」交互绑定（支持 1920x1080 任意缩放平移） ----------
export function bindAnnotationInteractions(slideEl, slide, ctx) {
  const overlay = slideEl.querySelector('[data-ann-overlay]');
  if (!overlay) return;
  const { annTool, annColor, getSpaceDown, onSelectAnn, onCommit, onPushUndo, onRenderActive, onAutoSave } = ctx;
  if (annTool === 'none') return;

  const clientToSlidePct = (ev, fixedRect = null) => {
    const rect = fixedRect || slideEl.getBoundingClientRect();
    if (!rect || rect.width < 1 || rect.height < 1) return [50, 50];
    const x = Math.max(0.5, Math.min(99.5, ((ev.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0.5, Math.min(99.5, ((ev.clientY - rect.top) / rect.height) * 100));
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  };

  // A. 选中/拖动/双击编辑已有圈注
  overlay.querySelectorAll('.ann-hit, .ann-tag').forEach((node) => {
    node.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const id = node.dataset.annId;
      const ann = (slide.annotations || []).find((a) => a.id === id);
      if (!ann) return;
      const next = window.prompt('输入修改圈注说明文字（留空隐藏标签）：', ann.label || ann.text || '');
      if (next === null) return;
      onCommit(() => { ann.label = next.trim(); delete ann.text; });
    });

    node.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || getSpaceDown()) return;
      if (annTool !== 'select') return;
      e.stopPropagation();
      e.preventDefault();
      const id = node.dataset.annId;
      const ann = (slide.annotations || []).find((a) => a.id === id);
      if (!ann) return;
      onSelectAnn(id);

      const dragRect = slideEl.getBoundingClientRect();
      const [sx, sy] = clientToSlidePct(e, dragRect);
      const orig = JSON.parse(JSON.stringify(ann));
      let moved = false;

      const onMove = (ev) => {
        const [cx, cy] = clientToSlidePct(ev, dragRect);
        const dx = cx - sx, dy = cy - sy;
        if (!moved && Math.hypot(dx, dy) < 0.4) return;
        if (!moved) { onPushUndo?.(); moved = true; }
        if (ann.kind === 'callout') {
          ann.x1 = Math.max(1, Math.min(99, Math.round((orig.x1 + dx) * 10) / 10));
          ann.y1 = Math.max(1, Math.min(99, Math.round((orig.y1 + dy) * 10) / 10));
          ann.x2 = Math.max(1, Math.min(99, Math.round((orig.x2 + dx) * 10) / 10));
          ann.y2 = Math.max(1, Math.min(99, Math.round((orig.y2 + dy) * 10) / 10));
        } else {
          ann.x = Math.max(0.5, Math.min(99 - ann.w, Math.round((orig.x + dx) * 10) / 10));
          ann.y = Math.max(0.5, Math.min(99 - ann.h, Math.round((orig.y + dy) * 10) / 10));
        }
        onRenderActive();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (moved) onAutoSave();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  });

  // B. 拖拽新建红框 / 圆圈 / 引线箭头
  if (annTool !== 'select') {
    overlay.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || getSpaceDown()) return;
      e.stopPropagation();
      e.preventDefault();
      const dragRect = slideEl.getBoundingClientRect();
      const [x0, y0] = clientToSlidePct(e, dragRect);
      const previewG = overlay.querySelector('[data-ann-preview]');
      let curX = x0, curY = y0;

      const onMove = (ev) => {
        [curX, curY] = clientToSlidePct(ev, dragRect);
        if (!previewG) return;
        if (annTool === 'rect') {
          const rx = Math.min(x0, curX) / 100 * 1920, ry = Math.min(y0, curY) / 100 * 1080;
          const rw = Math.abs(curX - x0) / 100 * 1920, rh = Math.abs(curY - y0) / 100 * 1080;
          previewG.innerHTML = `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="6" fill="${annColor}" fill-opacity="0.12" stroke="${annColor}" stroke-width="4" stroke-dasharray="10 6"/>`;
        } else if (annTool === 'ellipse') {
          const cx = (x0 + curX) / 2 / 100 * 1920, cy = (y0 + curY) / 2 / 100 * 1080;
          const rx = Math.abs(curX - x0) / 2 / 100 * 1920, ry = Math.abs(curY - y0) / 2 / 100 * 1080;
          previewG.innerHTML = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${annColor}" fill-opacity="0.12" stroke="${annColor}" stroke-width="4" stroke-dasharray="10 6"/>`;
        } else if (annTool === 'callout') {
          previewG.innerHTML = `<line x1="${x0 / 100 * 1920}" y1="${y0 / 100 * 1080}" x2="${curX / 100 * 1920}" y2="${curY / 100 * 1080}" stroke="${annColor}" stroke-width="4" stroke-dasharray="10 6"/>`;
        }
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (previewG) previewG.innerHTML = '';
        if (Math.hypot(curX - x0, curY - y0) < 1.5) return;

        const newId = uid('ann');
        let item;
        if (annTool === 'callout') {
          item = { id: newId, kind: 'callout', color: annColor, x1: x0, y1: y0, x2: curX, y2: curY, label: '优化调整点' };
        } else {
          item = {
            id: newId, kind: annTool, color: annColor,
            x: Math.round(Math.min(x0, curX) * 10) / 10,
            y: Math.round(Math.min(y0, curY) * 10) / 10,
            w: Math.round(Math.abs(curX - x0) * 10) / 10,
            h: Math.round(Math.abs(curY - y0) * 10) / 10,
            label: '',
          };
        }
        onCommit(() => {
          slide.annotations = slide.annotations || [];
          slide.annotations.push(item);
          onSelectAnn(newId, true);
        });
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }
}
