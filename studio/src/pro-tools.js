/* ==========================================================================
   PowerPoint + InDesign 专业编辑功能矩阵模块 (studio/src/pro-tools.js)
   1. 原生矢量几何形状与箭头插入（6 种形状，1:1 导出原生 PPTX）
   2. 图层与选择窗格（置顶/上下移/锁定/显隐/点选）
   3. 精准数值变换面板（X/Y/W/H/旋转/Z）+ 4 套 InDesign 对象样式预设
   4. 可拖拽 InDesign 自定义青色参考线（跨页共享）
   5. 跨页查找与替换（⌘F / ⌘H，安全保护资源路径与变量）
   6. T12 表格行列增删工具
   ========================================================================== */

import { attachLensToElement } from './optical-lens.js';
import { uid } from './features.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const SHAPE_DEFS = [
  { type: 'rect', label: '矩形', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14"/></svg>' },
  { type: 'roundRect', label: '圆角框', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="4"/></svg>' },
  { type: 'ellipse', label: '圆形', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="12" cy="12" rx="9" ry="7"/></svg>' },
  { type: 'line', label: '直线', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><line x1="3" y1="12" x2="21" y2="12"/></svg>' },
  { type: 'arrow', label: '单箭头', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><line x1="3" y1="12" x2="19" y2="12"/><polyline points="14,7 20,12 14,17"/></svg>' },
  { type: 'biArrow', label: '双箭头', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="9,7 4,12 9,17"/><polyline points="15,7 20,12 15,17"/></svg>' },
];

const OBJECT_STYLE_PRESETS = [
  {
    id: 'gold-card',
    label: '黑金高定',
    text: { color: '#F9D177', bgColor: '#121318', bold: true },
    shape: { fill: '#121318', fillAlpha: 72, stroke: '#F9D177', strokeWidth: 2.5, dash: 'solid' },
    image: { radius: 12, border: true, borderColor: '#F9D177' },
  },
  {
    id: 'alabaster',
    label: '暖白雅致',
    text: { color: '#1D1D1F', bgColor: '#F6F3EC', bold: false },
    shape: { fill: '#F6F3EC', fillAlpha: 86, stroke: '#8C7355', strokeWidth: 2, dash: 'solid' },
    image: { radius: 10, border: true, borderColor: '#E7E2DB' },
  },
  {
    id: 'violet-prism',
    label: '紫蓝焦点',
    text: { color: '#FFFFFF', bgColor: '#2E1065', bold: true },
    shape: { fill: '#A855F7', fillAlpha: 22, stroke: '#A855F7', strokeWidth: 3, dash: 'solid' },
    image: { radius: 14, border: true, borderColor: '#A855F7' },
  },
  {
    id: 'red-callout',
    label: '红框重点',
    text: { color: '#FFFFFF', bgColor: '#7F1D1D', bold: true },
    shape: { fill: '#FF3B30', fillAlpha: 14, stroke: '#FF3B30', strokeWidth: 3, dash: 'dash' },
    image: { radius: 6, border: true, borderColor: '#FF3B30' },
  },
];

const PROTECTED_KEYS = new Set(['id', 'type', 'mode', 'theme', 'region', 'bg', 'heroImg', 'planImg', 'minimapImg', 'src', 'img', 'before', 'after', 'color', 'borderColor', 'bgColor', 'stroke', 'fill', 'legendId', 'groupId', 'sourceCad', 'svgSrc', 'masterplanSrc', 'cadSrc']);

function isProtectedVal(val) {
  if (typeof val !== 'string') return true;
  if (!val.trim()) return true;
  if (/^(assets|links|library)\//.test(val) || /^data:|^https?:\/\/|^#[0-9a-f]{3,8}$/i.test(val)) return true;
  return false;
}

export function searchDeckTextMatches(deck, query, caseSensitive = false) {
  const q = String(query || '');
  if (!q) return [];
  const needle = caseSensitive ? q : q.toLowerCase();
  const hits = [];

  (deck?.slides || []).forEach((slide, slideIdx) => {
    const walk = (node, pathArr) => {
      if (typeof node === 'string') {
        if (isProtectedVal(node)) return;
        const hay = caseSensitive ? node : node.toLowerCase();
        if (hay.includes(needle)) {
          hits.push({
            slideIdx,
            slideId: slide.id,
            slideType: slide.type,
            path: pathArr,
            text: node,
          });
        }
        return;
      }
      if (Array.isArray(node)) {
        node.forEach((item, i) => walk(item, [...pathArr, i]));
        return;
      }
      if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          if (PROTECTED_KEYS.has(k) || k.startsWith('_')) continue;
          walk(v, [...pathArr, k]);
        }
      }
    };
    walk(slide.data, ['data']);
    if (typeof slide.speakerNotes === 'string' && !isProtectedVal(slide.speakerNotes)) {
      const hay = caseSensitive ? slide.speakerNotes : slide.speakerNotes.toLowerCase();
      if (hay.includes(needle)) {
        hits.push({ slideIdx, slideId: slide.id, slideType: slide.type, path: ['speakerNotes'], text: slide.speakerNotes });
      }
    }
  });
  return hits;
}

function getBySegs(root, segs) {
  let cur = root;
  for (const s of segs) { if (cur == null) return undefined; cur = cur[s]; }
  return cur;
}

function setBySegs(root, segs, val) {
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) cur = cur[segs[i]];
  cur[segs[segs.length - 1]] = val;
}

export function replaceAllInDeck(deck, query, replacement, caseSensitive = false) {
  const q = String(query || '');
  if (!q) return 0;
  const hits = searchDeckTextMatches(deck, q, caseSensitive);
  const escRe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escRe, caseSensitive ? 'g' : 'gi');
  let count = 0;
  for (const h of hits) {
    const slide = deck.slides[h.slideIdx];
    const cur = getBySegs(slide, h.path);
    if (typeof cur !== 'string') continue;
    // Preserve {{variable}} tokens intact
    const next = cur.split(/(\{\{[^{}]+\}\})/g)
      .map((part) => (part.startsWith('{{') ? part : part.replace(re, () => { count++; return replacement; })))
      .join('');
    if (next !== cur) setBySegs(slide, h.path, next);
  }
  return count;
}

export function initProTools(hooks) {
  const {
    getDeck,
    getSlide,
    getCanvasEditor,
    commitChange,
    pushUndo,
    scheduleAutoSave,
    renderAll,
    renderActiveAndThumb,
    renderInspector,
    goTo,
    showToast,
  } = hooks;

  // ---------- 1. 顶栏「加形状」微选单 ----------
  let shapePop = null;
  function ensureShapePop() {
    if (shapePop) return shapePop;
    shapePop = document.createElement('div');
    shapePop.id = 'shapePickerPop';
    shapePop.className = 'shape-picker-pop';
    shapePop.innerHTML = `
      <div style="font-size:11.5px;font-weight:700;color:var(--ui-text-1);">插入原生矢量形状（导出可编辑 PPTX）</div>
      <div class="shape-picker-grid">
        ${SHAPE_DEFS.map((s) => `<button type="button" class="shape-pick-btn" data-add-shape="${s.type}">${s.svg}<span>${s.label}</span></button>`).join('')}
      </div>`;
    document.body.appendChild(shapePop);
    attachLensToElement(shapePop);

    shapePop.querySelectorAll('[data-add-shape]').forEach((b) => {
      b.addEventListener('click', () => {
        insertShape(b.dataset.addShape);
        shapePop.classList.remove('open');
      });
    });
    document.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('#shapePickerPop, #btnAddShape')) shapePop.classList.remove('open');
    });
    return shapePop;
  }

  function insertShape(shapeType = 'rect') {
    const slide = getSlide?.();
    if (!slide) return;
    const isLine = ['line', 'arrow', 'biArrow'].includes(shapeType);
    const id = uid('fsh');
    commitChange(() => {
      slide.data.freeItems = Array.isArray(slide.data.freeItems) ? slide.data.freeItems : [];
      slide.data.freeItems.push({
        id,
        kind: 'shape',
        shapeType,
        name: SHAPE_DEFS.find((s) => s.type === shapeType)?.label || '形状',
        x: 38,
        y: isLine ? 46 : 34,
        w: isLine ? 24 : 18,
        h: isLine ? 4 : 18,
        rot: 0,
        z: 84,
        label: '',
        style: {
          fill: '#A855F7',
          fillAlpha: isLine ? 0 : 20,
          stroke: '#F9D177',
          strokeWidth: 3,
          dash: 'solid',
          radius: 14,
          labelColor: '#FFFFFF',
          labelSize: 18,
        },
      });
    });
    const slideEl = document.querySelector('#deck .slide');
    if (slideEl) getCanvasEditor?.()?.selectFreeItem(slideEl, id);
    showToast?.('已插入原生矢量形状（支持 8 点缩放、拖拽、改色与原生 PPTX 导出）', 2200);
  }

  document.getElementById('btnAddShape')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = ensureShapePop();
    const r = e.currentTarget.getBoundingClientRect();
    pop.style.left = `${Math.max(12, Math.min(window.innerWidth - 236, r.left - 80))}px`;
    pop.style.top = `${r.bottom + 8}px`;
    pop.classList.toggle('open');
  });

  // ---------- 2. 跨页查找与替换 (⌘F / ⌘H) ----------
  let findPop = null;
  let findQuery = '';
  let replaceText = '';

  function ensureFindPop() {
    if (findPop) return findPop;
    findPop = document.createElement('div');
    findPop.id = 'findReplacePopover';
    findPop.hidden = true;
    findPop.innerHTML = `
      <div class="fr-head">
        <span>跨页查找与替换（全套方案）</span>
        <button type="button" class="qa-btn icon-pill" id="frBtnClose" style="width:24px;height:24px;font-size:11px;">✕</button>
      </div>
      <div class="fr-row">
        <input id="frFindInp" class="fr-inp" type="text" placeholder="查找关键词（如项目名、面积、错别字）…" />
        <span id="frCount" style="font-size:11px;color:var(--ui-text-2);white-space:nowrap;">0 处</span>
      </div>
      <div class="fr-row">
        <input id="frReplInp" class="fr-inp" type="text" placeholder="替换为…" />
        <button type="button" class="qa-btn primary" id="frBtnReplaceAll" style="height:30px;font-size:11.5px;">全部替换</button>
      </div>
      <div id="frResults" class="fr-results"></div>`;
    document.body.appendChild(findPop);
    attachLensToElement(findPop);

    findPop.querySelector('#frBtnClose').addEventListener('click', () => { findPop.hidden = true; });
    findPop.querySelector('#frFindInp').addEventListener('input', (e) => {
      findQuery = e.target.value;
      renderFindResults();
    });
    findPop.querySelector('#frReplInp').addEventListener('input', (e) => {
      replaceText = e.target.value;
    });
    findPop.querySelector('#frBtnReplaceAll').addEventListener('click', () => {
      if (!findQuery) { showToast?.('请输入要查找的文本', 1800); return; }
      const deck = getDeck?.();
      if (!deck) return;
      pushUndo?.();
      const count = replaceAllInDeck(deck, findQuery, replaceText, false);
      if (count > 0) {
        scheduleAutoSave?.();
        renderAll?.();
        renderFindResults();
        showToast?.(`已完成全套替换，共替换 ${count} 处（Ctrl+Z 可撤销）`, 2600);
      } else {
        showToast?.('未找到可替换内容', 1800);
      }
    });
    return findPop;
  }

  function renderFindResults() {
    if (!findPop) return;
    const deck = getDeck?.();
    const hits = findQuery ? searchDeckTextMatches(deck, findQuery, false) : [];
    findPop.querySelector('#frCount').textContent = `${hits.length} 处`;
    const box = findPop.querySelector('#frResults');
    if (!findQuery) { box.innerHTML = ''; return; }
    if (!hits.length) {
      box.innerHTML = `<div style="font-size:11.5px;color:var(--ui-text-2);padding:8px 4px;">全套方案中未找到「${esc(findQuery)}」</div>`;
      return;
    }
    const escRe = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hiRe = new RegExp(escRe, 'gi');
    box.innerHTML = hits.slice(0, 40).map((h, i) => {
      const snippet = esc(h.text.slice(0, 56)).replace(hiRe, (m) => `<mark>${m}</mark>`);
      return `<div class="fr-hit" data-fr-idx="${i}">
        <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><strong>P${String(h.slideIdx + 1).padStart(2, '0')}</strong> · ${snippet}</span>
        <button type="button" class="qa-btn" data-fr-one="${i}" style="height:20px;font-size:10px;padding:0 6px;">替换</button>
      </div>`;
    }).join('');

    box.querySelectorAll('.fr-hit').forEach((row) => {
      const h = hits[Number(row.dataset.frIdx)];
      row.addEventListener('click', () => goTo?.(h.slideIdx));
      row.querySelector('[data-fr-one]').addEventListener('click', (e) => {
        e.stopPropagation();
        const slide = deck.slides[h.slideIdx];
        const cur = getBySegs(slide, h.path);
        if (typeof cur !== 'string') return;
        pushUndo?.();
        setBySegs(slide, h.path, cur.replace(hiRe, replaceText));
        scheduleAutoSave?.();
        renderAll?.();
        goTo?.(h.slideIdx);
        renderFindResults();
        showToast?.('已替换此处内容', 1600);
      });
    });
  }

  function openFindReplace() {
    const pop = ensureFindPop();
    pop.hidden = false;
    const inp = pop.querySelector('#frFindInp');
    inp.focus();
    inp.select();
    renderFindResults();
  }

  document.getElementById('btnFindReplace')?.addEventListener('click', openFindReplace);
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'h')) {
      if (document.querySelector('.modal-backdrop.open')) return;
      e.preventDefault();
      openFindReplace();
    } else if (e.key === 'Escape' && findPop && !findPop.hidden) {
      findPop.hidden = true;
    }
  });

  // ---------- 3. 右侧属性台：精准数值变换 + 对象样式预设 ----------
  function appendTransformAndStylesSection(inspBody, slide) {
    const ed = getCanvasEditor?.();
    const selList = ed?.getSelection?.() || [];
    if (selList.length !== 1) return;
    const sel = selList[0];
    const isFree = sel.source === 'free';
    const freeItem = isFree ? (slide.data.freeItems || []).find((f) => f.id === sel.freeId) : null;
    const lay = !isFree ? ((slide.data._elLayout ||= {})[sel.key] || {}) : null;

    const xVal = isFree ? Number((freeItem?.x ?? 0).toFixed(1)) : Math.round(lay?.dx ?? 0);
    const yVal = isFree ? Number((freeItem?.y ?? 0).toFixed(1)) : Math.round(lay?.dy ?? 0);
    const wVal = isFree ? Number((freeItem?.w ?? 20).toFixed(1)) : (lay?.w ? Math.round(lay.w) : '');
    const hVal = isFree ? Number((freeItem?.h ?? 16).toFixed(1)) : (lay?.h ? Math.round(lay.h) : '');
    const rotVal = Math.round(isFree ? (freeItem?.rot || 0) : (lay?.rot || 0));
    const zVal = Math.round(isFree ? (freeItem?.z ?? 80) : (lay?.z ?? 25));
    const unit = isFree ? '%' : 'px';

    const sec = document.createElement('div');
    sec.className = 'insp-section';
    sec.innerHTML = `
      <div class="insp-sec-title">
        <span>精准数值变换 · ${sel.kind === 'shape' ? '矢量形状' : (sel.kind === 'image' ? '图框' : '文本框')} (${unit})</span>
        <button type="button" class="qa-btn" id="ptBtnBrush" style="height:22px;font-size:10.5px;">格式刷</button>
      </div>
      <div class="pt-transform-grid">
        <label class="pt-num-cell">${isFree ? 'X (%)' : 'ΔX (px)'}<input type="number" step="0.5" data-pt-f="x" value="${xVal}" /></label>
        <label class="pt-num-cell">${isFree ? 'Y (%)' : 'ΔY (px)'}<input type="number" step="0.5" data-pt-f="y" value="${yVal}" /></label>
        <label class="pt-num-cell">旋转 (°)<input type="number" step="1" data-pt-f="rot" value="${rotVal}" /></label>
        <label class="pt-num-cell">宽 (${unit})<input type="number" step="0.5" data-pt-f="w" value="${wVal}" placeholder="自动" /></label>
        <label class="pt-num-cell">高 (${unit})<input type="number" step="0.5" data-pt-f="h" value="${hVal}" placeholder="自动" /></label>
        <label class="pt-num-cell">层级 Z<input type="number" step="1" data-pt-f="z" value="${zVal}" /></label>
      </div>
      <div class="pt-style-row">
        ${OBJECT_STYLE_PRESETS.map((p) => `<button type="button" class="pt-style-chip" data-pt-preset="${p.id}">样式 · ${p.label}</button>`).join('')}
      </div>`;
    inspBody.appendChild(sec);

    sec.querySelector('#ptBtnBrush')?.addEventListener('click', () => ed?.captureFormatBrush?.());
    sec.querySelectorAll('[data-pt-f]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const f = inp.dataset.ptF;
        const n = Number(inp.value);
        if (!Number.isFinite(n)) return;
        commitChange(() => {
          if (isFree && freeItem) {
            if (f === 'x' || f === 'y' || f === 'w' || f === 'h' || f === 'rot' || f === 'z') freeItem[f] = n;
          } else {
            slide.data._elLayout ||= {};
            const cur = (slide.data._elLayout[sel.key] ||= {});
            if (f === 'x') cur.dx = Math.round(n);
            else if (f === 'y') cur.dy = Math.round(n);
            else if (f === 'w' || f === 'h') cur[f] = Math.max(16, Math.round(n));
            else if (f === 'rot' || f === 'z') cur[f] = Math.round(n);
          }
        });
      });
    });

    sec.querySelectorAll('[data-pt-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        const preset = OBJECT_STYLE_PRESETS.find((p) => p.id === b.dataset.ptPreset);
        if (!preset) return;
        const patch = preset[sel.kind];
        if (!patch) return;
        commitChange(() => {
          if (isFree && freeItem) {
            freeItem.style = { ...(freeItem.style || {}), ...patch };
          } else {
            slide.data._elStyle ||= {};
            slide.data._elStyle[sel.key] = { ...(slide.data._elStyle[sel.key] || {}), ...patch };
          }
        });
        showToast?.(`已套用对象样式「${preset.label}」`, 1600);
      });
    });
  }

  // ---------- 4. 右侧属性台：图层与选择窗格 ----------
  function appendLayersSection(inspBody, slide) {
    const ed = getCanvasEditor?.();
    const selKeys = new Set((ed?.getSelection?.() || []).map((s) => s.key));
    const slideDom = document.querySelector('#deck .slide');
    const items = [];

    // Free items (including hidden ones!)
    (slide.data.freeItems || []).forEach((fi, idx) => {
      if (!fi?.id) return;
      const typeLabel = fi.kind === 'shape' ? '形状' : (fi.kind === 'image' ? '图片' : '文本');
      items.push({
        key: `free:${fi.id}`,
        source: 'free',
        freeItem: fi,
        typeLabel,
        name: fi.name || fi.label || (fi.text ? String(fi.text).slice(0, 14) : `${typeLabel} ${idx + 1}`),
        z: fi.z ?? 80,
        locked: !!fi.locked,
        hidden: !!fi.hidden,
        groupId: fi.groupId || '',
      });
    });

    // Template elements from current DOM + hidden overrides in _elLayout
    const seenTpl = new Set();
    if (slideDom) {
      slideDom.querySelectorAll('[data-bind]').forEach((node) => {
        const key = `text:${node.dataset.bind}`;
        if (seenTpl.has(key)) return;
        seenTpl.add(key);
        const lay = slide.data._elLayout?.[key] || {};
        items.push({
          key,
          source: 'template',
          typeLabel: '母版字',
          name: (node.textContent || node.dataset.bind).trim().slice(0, 16) || node.dataset.bind,
          z: lay.z ?? 25,
          locked: !!lay.locked,
          hidden: !!lay.hidden,
          groupId: lay.groupId || '',
        });
      });
      slideDom.querySelectorAll('img[data-img-path]').forEach((img) => {
        const p = img.dataset.imgPath;
        if (!p || p === 'bg') return;
        const key = `img:${p}`;
        if (seenTpl.has(key)) return;
        seenTpl.add(key);
        const lay = slide.data._elLayout?.[key] || {};
        items.push({
          key,
          source: 'template',
          typeLabel: '母版图',
          name: img.dataset.slotLabel || p,
          z: lay.z ?? 20,
          locked: !!lay.locked,
          hidden: !!lay.hidden,
          groupId: lay.groupId || '',
        });
      });
    }

    items.sort((a, b) => b.z - a.z);

    const sec = document.createElement('div');
    sec.className = 'insp-section';
    sec.innerHTML = `
      <div class="insp-sec-title">
        <span>图层与选择窗格（PPT/InDesign）</span>
        <span style="color:var(--ui-text-2);">${items.length} 层</span>
      </div>
      <div class="pt-layer-list">
        ${items.map((it) => `
          <div class="pt-layer-row${selKeys.has(it.key) ? ' selected' : ''}${it.hidden ? ' is-hidden' : ''}" data-ly-key="${esc(it.key)}">
            <div class="pt-layer-main">
              <span class="pt-layer-tag">${esc(it.typeLabel)}</span>
              <span class="pt-layer-name" title="${esc(it.name)}">${esc(it.name)}</span>
              ${it.groupId ? '<span class="pt-layer-tag" title="已编组">组</span>' : ''}
            </div>
            <div class="pt-layer-acts">
              <button type="button" class="pt-mini-btn" data-ly-act="up" title="上移一层">↑</button>
              <button type="button" class="pt-mini-btn" data-ly-act="down" title="下移一层">↓</button>
              <button type="button" class="pt-mini-btn${it.locked ? ' active' : ''}" data-ly-act="lock" title="${it.locked ? '解锁' : '锁定防误拖'}">${it.locked ? '🔒' : '🔓'}</button>
              <button type="button" class="pt-mini-btn${it.hidden ? ' active' : ''}" data-ly-act="hide" title="${it.hidden ? '显示' : '隐藏'}">${it.hidden ? '🚫' : '👁'}</button>
            </div>
          </div>`).join('')}
      </div>
      <div style="display:flex;align-items:center;gap:5px;margin-top:6px;flex-wrap:wrap;">
        <button type="button" class="qa-btn" id="ptAddGuideH" style="height:23px;font-size:10.5px;">+ 横向参考线</button>
        <button type="button" class="qa-btn" id="ptAddGuideV" style="height:23px;font-size:10.5px;">+ 纵向参考线</button>
        <button type="button" class="qa-btn" id="ptClearGuides" style="height:23px;font-size:10.5px;">清除参考线</button>
      </div>`;
    inspBody.appendChild(sec);

    sec.querySelectorAll('.pt-layer-row').forEach((row) => {
      const key = row.dataset.lyKey;
      const item = items.find((x) => x.key === key);
      if (!item) return;

      row.addEventListener('click', () => {
        const sEl = document.querySelector('#deck .slide');
        if (sEl && !item.hidden) ed?.selectByKey?.(sEl, key);
      });

      const mutateLayer = (fn) => {
        commitChange(() => {
          if (item.source === 'free' && item.freeItem) fn(item.freeItem, true);
          else {
            slide.data._elLayout ||= {};
            const lay = (slide.data._elLayout[key] ||= {});
            fn(lay, false);
          }
        });
      };

      row.querySelector('[data-ly-act="up"]').addEventListener('click', (e) => {
        e.stopPropagation();
        mutateLayer((o, isF) => { o.z = (o.z ?? (isF ? 80 : 25)) + 5; });
      });
      row.querySelector('[data-ly-act="down"]').addEventListener('click', (e) => {
        e.stopPropagation();
        mutateLayer((o, isF) => { o.z = Math.max(2, (o.z ?? (isF ? 80 : 25)) - 5); });
      });
      row.querySelector('[data-ly-act="lock"]').addEventListener('click', (e) => {
        e.stopPropagation();
        mutateLayer((o) => { o.locked = !o.locked; });
      });
      row.querySelector('[data-ly-act="hide"]').addEventListener('click', (e) => {
        e.stopPropagation();
        mutateLayer((o) => { o.hidden = !o.hidden; });
      });
    });

    sec.querySelector('#ptAddGuideH')?.addEventListener('click', () => addGuide('h', 50));
    sec.querySelector('#ptAddGuideV')?.addEventListener('click', () => addGuide('v', 50));
    sec.querySelector('#ptClearGuides')?.addEventListener('click', () => {
      const deck = getDeck?.();
      if (!deck?.global?.guides?.length) return;
      commitChange(() => { deck.global.guides = []; });
      showToast?.('已清除全部自定义参考线', 1600);
    });
  }

  // ---------- 5. 可拖拽自定义 InDesign 参考线 ----------
  function addGuide(axis = 'h', pos = 50) {
    const deck = getDeck?.();
    if (!deck) return;
    commitChange(() => {
      deck.global ||= {};
      deck.global.guides = Array.isArray(deck.global.guides) ? deck.global.guides : [];
      deck.global.guides.push({ id: uid('gd'), axis, pos });
    });
    showToast?.(`已添加${axis === 'h' ? '横向' : '纵向'}参考线（拖拽微调，双击单条删除）`, 2000);
  }

  function renderGuidesIn(slideEl) {
    if (!slideEl) return;
    slideEl.querySelectorAll('.pt-guides-layer').forEach((n) => n.remove());
    const deck = getDeck?.();
    const guides = deck?.global?.guides || [];
    if (!guides.length) return;

    const layer = document.createElement('div');
    layer.className = 'pt-guides-layer';
    guides.forEach((g) => {
      const line = document.createElement('div');
      line.className = `pt-guide-line is-${g.axis === 'v' ? 'v' : 'h'}`;
      if (g.axis === 'v') line.style.left = `${g.pos}%`;
      else line.style.top = `${g.pos}%`;
      const badge = document.createElement('span');
      badge.className = 'pt-guide-badge';
      badge.textContent = `${g.axis === 'v' ? 'X' : 'Y'} ${Number(g.pos).toFixed(1)}%`;
      line.appendChild(badge);

      line.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        commitChange(() => { deck.global.guides = deck.global.guides.filter((x) => x.id !== g.id); });
      });
      line.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        const rect = slideEl.getBoundingClientRect();
        pushUndo?.();
        const onMove = (ev) => {
          const pct = g.axis === 'v'
            ? ((ev.clientX - rect.left) / rect.width) * 100
            : ((ev.clientY - rect.top) / rect.height) * 100;
          g.pos = Number(Math.max(1, Math.min(99, pct)).toFixed(1));
          if (g.axis === 'v') line.style.left = `${g.pos}%`;
          else line.style.top = `${g.pos}%`;
          badge.textContent = `${g.axis === 'v' ? 'X' : 'Y'} ${g.pos}%`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          scheduleAutoSave?.();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
      layer.appendChild(line);
    });
    slideEl.appendChild(layer);
  }

  // ---------- 6. T12 表格行列增删工具 ----------
  function appendT12TableTools(inspBody, slide) {
    if (slide?.type !== 'T12') return;
    const d = slide.data || {};
    const targetKey = d.mode === 'dark' ? 'darkRows' : 'summaryRows';
    const available = d.mode === 'dark'
      ? [['darkRows', '总表']]
      : [['summaryRows', '摘要表'], ['leftRows', '左侧明细表'], ['rightRows', '右侧明细表']].filter(([k]) => Array.isArray(d[k]));
    let activeKey = available[0]?.[0] || targetKey;

    const sec = document.createElement('div');
    sec.className = 'insp-section';
    sec.innerHTML = `
      <div class="insp-sec-title"><span>表格行列精调（PowerPoint Table Tools）</span></div>
      <div class="insp-chip-row" id="ptTblSelRow">
        ${available.map(([k, lbl], i) => `<button type="button" class="insp-chip ${i === 0 ? 'active' : ''}" data-tbl-k="${k}">${lbl}</button>`).join('')}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px;">
        <button type="button" class="qa-btn" id="ptTblAddRow">+ 新增一行</button>
        <button type="button" class="qa-btn" id="ptTblDelRow">- 删除末行</button>
        <button type="button" class="qa-btn" id="ptTblAddCol">+ 新增一列</button>
        <button type="button" class="qa-btn" id="ptTblDelCol">- 删除末列</button>
      </div>`;
    inspBody.appendChild(sec);

    sec.querySelectorAll('[data-tbl-k]').forEach((b) => {
      b.addEventListener('click', () => {
        activeKey = b.dataset.tblK;
        sec.querySelectorAll('[data-tbl-k]').forEach((x) => x.classList.toggle('active', x === b));
      });
    });

    const editTable = (fn) => {
      commitChange(() => {
        const rows = slide.data[activeKey];
        if (!Array.isArray(rows) || !rows.length) return;
        fn(rows);
      });
    };
    sec.querySelector('#ptTblAddRow').addEventListener('click', () => editTable((rows) => {
      const cols = Math.max(1, rows[0].length);
      rows.push(Array.from({ length: cols }, (_, i) => (i === 0 ? '新增项' : '—')));
    }));
    sec.querySelector('#ptTblDelRow').addEventListener('click', () => editTable((rows) => {
      if (rows.length <= 2) { showToast?.('至少保留表头与 1 行数据', 1800); return; }
      rows.pop();
    }));
    sec.querySelector('#ptTblAddCol').addEventListener('click', () => editTable((rows) => {
      if (rows[0].length >= 12) { showToast?.('最多支持 12 列', 1800); return; }
      rows.forEach((r, idx) => r.push(idx === 0 ? '新列' : '—'));
    }));
    sec.querySelector('#ptTblDelCol').addEventListener('click', () => editTable((rows) => {
      if (rows[0].length <= 2) { showToast?.('至少保留 2 列', 1800); return; }
      rows.forEach((r) => r.pop());
    }));
  }

  return {
    insertShape,
    openFindReplace,
    renderGuidesIn,
    appendInspectorSections(inspBody, slide) {
      if (!inspBody || !slide) return;
      appendTransformAndStylesSection(inspBody, slide);
      appendLayersSection(inspBody, slide);
      appendT12TableTools(inspBody, slide);
    },
  };
}
