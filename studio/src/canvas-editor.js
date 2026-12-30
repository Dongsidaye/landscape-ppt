/* ==========================================================================
   Canvas Direct Manipulation + AutoCAD Dual-Mode Marquee + Floating Glass Bar
   (studio/src/canvas-editor.js)
   - 单选 8 控制点拖拽移动/缩放 + Shift 多选 + 方向键 1px/10px 精调 + 智能磁吸线
   - AutoCAD / Rhino 双模式框选：
     · 从左向右拖（左上→右下）：蓝实线「全包含框选」(Window Selection)
     · 从右向左拖（右下→左上）：绿虚线「碰触即选」(Crossing Selection)
   - 跟随选中元素正上方浮动的整块液态玻璃编辑横条（单选文本直出 4 对齐、去下划线/删除线；
     多选自动切为批量对齐/等距分布/联合移动工具栏）
   ========================================================================== */

import { attachLensToElement } from './optical-lens.js';
import { DEFAULT_IMAGE_ADJUST } from './presets.js';

import { FONT_OPTIONS, PT_TO_PX, IMG_WRAP_SELECTOR, fontCssFor, applyElementOverridesIn, applyTextStyleToNode } from './element-style.js';
export { FONT_OPTIONS, fontCssFor, applyElementOverridesIn, applyTextStyleToNode };
const PRESET_SWATCHES = [
  '#F9D177', '#FFFFFF', '#000000', '#8C7355', '#E7E2DB', '#C8A86B',
  '#FFCC66', '#4CD690', '#50B3AC', '#FF453A', '#0A84FF', '#8E8E93',
];

const ALIGN_SVGS = {
  l: '<svg class="ef-align-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 3.5h11M2.5 6.8h7.5M2.5 10.1h10M2.5 13.2h6.5"/></svg>',
  ctr: '<svg class="ef-align-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 3.5h11M4.2 6.8h7.6M3 10.1h10M4.8 13.2h6.4"/></svg>',
  r: '<svg class="ef-align-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 3.5h11M6 6.8h7.5M3.5 10.1h10M7 13.2h6.5"/></svg>',
  dist: '<svg class="ef-align-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 3.5h11M2.5 6.8h11M2.5 10.1h11M2.5 13.2h11"/></svg>',
};


export function createCanvasEditorController(hooks) {
  let selectedList = []; // Array of { kind:'text'|'image', source:'template'|'free', key, bindKey?, imgPath?, focalPath?, freeId?, targetEl }
  let floatBar = null;
  let openPopName = null;
  let isEditingText = false;
  let isEditingImageCrop = false;
  let suppressNextStageClick = false;
  let formatBrush = null; // { kind, style, focal? }
  let brushMode = false;
  let lastDupTrack = null; // { freeId, baseX, baseY, stepX, stepY }

  const getPrimary = () => (selectedList.length === 1 ? selectedList[0] : null);

  function isSelLocked(sel) {
    const refs = getDataRefsFor(sel);
    if (!refs) return false;
    return sel.source === 'free' ? Boolean(refs.item?.locked) : Boolean(refs.getLayout?.().locked);
  }

  function getSelGroupId(sel) {
    const refs = getDataRefsFor(sel);
    if (!refs) return '';
    return sel.source === 'free' ? (refs.item?.groupId || '') : (refs.getLayout?.().groupId || '');
  }

  function setSelGroupId(sel, gid) {
    const refs = getDataRefsFor(sel);
    if (!refs) return;
    if (sel.source === 'free') {
      if (gid) refs.item.groupId = gid;
      else delete refs.item.groupId;
    } else {
      refs.setLayout({ groupId: gid || '' });
    }
  }

  function findGroupMembers(slideEl, gid) {
    if (!gid) return [];
    const out = [];
    slideEl.querySelectorAll('.free-item').forEach((node) => {
      const fid = node.dataset.freeId;
      const kind = node.dataset.freeKind === 'shape' ? 'shape' : (node.dataset.freeKind === 'image' ? 'image' : 'text');
      const cand = { kind, source: 'free', key: `free:${fid}`, freeId: fid, targetEl: node };
      if (getSelGroupId(cand) === gid) out.push(cand);
    });
    slideEl.querySelectorAll('[data-bind]').forEach((node) => {
      const bindKey = node.dataset.bind;
      const cand = { kind: 'text', source: 'template', key: `text:${bindKey}`, bindKey, targetEl: node };
      if (getSelGroupId(cand) === gid) out.push(cand);
    });
    slideEl.querySelectorAll('img[data-img-path]').forEach((img) => {
      const imgPath = img.dataset.imgPath;
      if (imgPath === 'bg') return;
      const targetBox = img.closest(IMG_WRAP_SELECTOR) || img;
      const cand = { kind: 'image', source: 'template', key: `img:${imgPath}`, imgPath, focalPath: img.dataset.focalPath || null, targetEl: targetBox };
      if (getSelGroupId(cand) === gid) out.push(cand);
    });
    return out;
  }

  function captureFormatBrush(sel) {
    const refs = getDataRefsFor(sel);
    if (!refs) return false;
    const style = JSON.parse(JSON.stringify(sel.source === 'free' ? (refs.style || {}) : (refs.getStyle() || {})));
    let focal = null;
    if (sel.kind === 'image') {
      const f = sel.source === 'free' ? refs.item?.focal : hooks.getByPath?.(refs.slide.data, sel.focalPath);
      if (f) focal = { brightness: f.brightness, contrast: f.contrast, saturate: f.saturate, opacity: f.opacity };
    }
    formatBrush = { kind: sel.kind, style, focal };
    brushMode = true;
    document.body.classList.add('is-format-brush');
    hooks.showToast?.('已吸取样式：请点击目标元素套用格式（Esc 取消）', 2400);
    return true;
  }

  function applyFormatBrushTo(slideEl, sel) {
    if (!formatBrush) return false;
    if (formatBrush.kind !== sel.kind) {
      hooks.showToast?.(`格式刷类型不匹配（已吸取 ${formatBrush.kind}，目标为 ${sel.kind}）`, 2200);
      return false;
    }
    const refs = getDataRefsFor(sel);
    if (!refs) return false;
    hooks.pushUndo?.();
    if (sel.source === 'free') {
      refs.item.style = { ...(refs.item.style || {}), ...JSON.parse(JSON.stringify(formatBrush.style)) };
      if (formatBrush.focal && sel.kind === 'image') {
        refs.item.focal = { ...DEFAULT_IMAGE_ADJUST, ...(refs.item.focal || {}), ...formatBrush.focal };
      }
    } else {
      refs.setStyle(JSON.parse(JSON.stringify(formatBrush.style)));
      if (formatBrush.focal && sel.kind === 'image' && sel.focalPath) {
        const cur = hooks.getByPath?.(refs.slide.data, sel.focalPath) || DEFAULT_IMAGE_ADJUST;
        hooks.setByPath?.(refs.slide.data, sel.focalPath, { ...DEFAULT_IMAGE_ADJUST, ...cur, ...formatBrush.focal });
      }
    }
    brushMode = false;
    document.body.classList.remove('is-format-brush');
    hooks.onMutateComplete?.(true);
    hooks.showToast?.('格式刷已套用（Ctrl+Z 可撤销）', 1800);
    return true;
  }

  function groupCurrentSelection(slideEl) {
    if (selectedList.length < 2) return;
    hooks.pushUndo?.();
    const gid = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    selectedList.forEach((s) => setSelGroupId(s, gid));
    hooks.onMutateComplete?.(true);
    hooks.showToast?.(`已将 ${selectedList.length} 个对象编组（⇧⌘G 可取消组合）`, 2000);
  }

  function ungroupCurrentSelection(slideEl) {
    const gids = new Set(selectedList.map(getSelGroupId).filter(Boolean));
    if (!gids.size) return;
    hooks.pushUndo?.();
    selectedList.forEach((s) => setSelGroupId(s, ''));
    hooks.onMutateComplete?.(true);
    hooks.showToast?.('已取消组合', 1800);
  }

  function powerDuplicateSelected() {
    if (selectedList.length !== 1 || selectedList[0].source !== 'free') return;
    const refs = getDataRefsFor(selectedList[0]);
    if (!refs?.item) return;
    let dxPct = 2.2;
    let dyPct = 2.2;
    if (lastDupTrack && lastDupTrack.freeId === refs.item.id) {
      const movedX = Number(((refs.item.x || 0) - lastDupTrack.baseX).toFixed(2));
      const movedY = Number(((refs.item.y || 0) - lastDupTrack.baseY).toFixed(2));
      if (Math.hypot(movedX, movedY) > 0.1) {
        dxPct = movedX;
        dyPct = movedY;
      } else {
        dxPct = lastDupTrack.stepX;
        dyPct = lastDupTrack.stepY;
      }
    }
    const created = hooks.onDuplicateFree?.(refs.item, { dxPct, dyPct });
    if (created?.id) {
      lastDupTrack = { freeId: created.id, baseX: created.x, baseY: created.y, stepX: dxPct, stepY: dyPct };
    }
  }

  function ensureFloatBar() {
    if (floatBar) return floatBar;
    const bar = document.createElement('div');
    bar.id = 'elFloatBar';
    bar.className = 'el-float-bar';
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    bar.addEventListener('click', (e) => e.stopPropagation());
    document.body.appendChild(bar);
    floatBar = bar;
    return bar;
  }

  function hideFloatBar() {
    openPopName = null;
    if (floatBar) floatBar.classList.remove('open');
  }

  function clearSelection(silent = false) {
    selectedList = [];
    isEditingText = false;
    isEditingImageCrop = false;
    hideFloatBar();
    document.querySelectorAll('.el-select-overlay').forEach((n) => n.remove());
    if (!silent) hooks.onSelectionChanged?.(null);
  }

  function getSlideScale(slideEl) {
    const rect = slideEl.getBoundingClientRect();
    return rect.width > 10 ? rect.width / 1920 : 1;
  }

  function getElementSlideBox(slideEl, el) {
    const sRect = slideEl.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const scale = sRect.width / 1920 || 1;
    return {
      x: (eRect.left - sRect.left) / scale,
      y: (eRect.top - sRect.top) / scale,
      w: Math.max(24, eRect.width / scale),
      h: Math.max(18, eRect.height / scale),
    };
  }

  function getGroupClientRect(items) {
    let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
    items.forEach((sel) => {
      if (!sel.targetEl?.isConnected) return;
      const r = sel.targetEl.getBoundingClientRect();
      minL = Math.min(minL, r.left);
      minT = Math.min(minT, r.top);
      maxR = Math.max(maxR, r.right);
      maxB = Math.max(maxB, r.bottom);
    });
    if (!Number.isFinite(minL)) return null;
    return { left: minL, top: minT, right: maxR, bottom: maxB, width: maxR - minL, height: maxB - minT };
  }

  function getDataRefsFor(sel) {
    if (!sel) return null;
    const slide = hooks.getSlide();
    if (!slide) return null;
    if (sel.source === 'free') {
      const item = (slide.data.freeItems || []).find((f) => f.id === sel.freeId);
      if (!item) return null;
      item.style = item.style || {};
      if (item.kind === 'image') item.focal = { ...DEFAULT_IMAGE_ADJUST, ...(item.focal || {}) };
      return { slide, item, style: item.style, focal: item.focal };
    }
    slide.data._elLayout = slide.data._elLayout || {};
    slide.data._elStyle = slide.data._elStyle || {};
    const key = sel.key;
    return {
      slide,
      key,
      getLayout: () => slide.data._elLayout[key] || {},
      setLayout: (patch) => { slide.data._elLayout[key] = { ...(slide.data._elLayout[key] || {}), ...patch }; },
      getStyle: () => slide.data._elStyle[key] || {},
      setStyle: (patch) => { slide.data._elStyle[key] = { ...(slide.data._elStyle[key] || {}), ...patch }; },
    };
  }

  function positionFloatBarForSelection() {
    if (!floatBar || !selectedList.length) return;
    const r = getGroupClientRect(selectedList);
    if (!r) return;
    const barW = floatBar.offsetWidth || 500;
    const barH = floatBar.offsetHeight || 40;
    const margin = 12;

    let left = r.left + r.width / 2 - barW / 2;
    left = Math.max(margin, Math.min(window.innerWidth - barW - margin, left));

    let top = r.top - barH - 12;
    let placedBelow = false;
    if (top < 64) {
      top = Math.min(window.innerHeight - barH - 76, r.bottom + 12);
      placedBelow = true;
    }
    floatBar.style.left = `${Math.round(left)}px`;
    floatBar.style.top = `${Math.round(top)}px`;
    floatBar.dataset.place = placedBelow ? 'below' : 'above';
  }

  function collectSelectableCandidates(slideEl) {
    const out = [];
    const seen = new Set();
    slideEl.querySelectorAll('.free-item').forEach((node) => {
      const fid = node.dataset.freeId;
      const key = `free:${fid}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ kind: node.dataset.freeKind === 'image' ? 'image' : 'text', source: 'free', key, freeId: fid, targetEl: node });
    });
    slideEl.querySelectorAll('[data-bind]').forEach((node) => {
      const bindKey = node.dataset.bind;
      const key = `text:${bindKey}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ kind: 'text', source: 'template', key, bindKey, targetEl: node });
    });
    slideEl.querySelectorAll('img[data-img-path]').forEach((img) => {
      const imgPath = img.dataset.imgPath;
      if (imgPath === 'bg') return;
      if (hooks.isBlocked?.(imgPath)) return;
      const key = `img:${imgPath}`;
      if (seen.has(key)) return;
      seen.add(key);
      const targetBox = img.closest(IMG_WRAP_SELECTOR) || img;
      out.push({ kind: 'image', source: 'template', key, imgPath, focalPath: img.dataset.focalPath || null, targetEl: targetBox });
    });
    return out;
  }

  function moveSelectionBy(slideEl, deltaX, deltaY) {
    selectedList.forEach((sel) => {
      if (isSelLocked(sel)) return;
      const refs = getDataRefsFor(sel);
      if (!refs || !sel.targetEl?.isConnected) return;
      if (sel.source === 'free') {
        refs.item.x = Number(((refs.item.x || 0) + deltaX / 19.2).toFixed(2));
        refs.item.y = Number(((refs.item.y || 0) + deltaY / 10.8).toFixed(2));
        sel.targetEl.style.left = `${refs.item.x}%`;
        sel.targetEl.style.top = `${refs.item.y}%`;
      } else {
        const cur = refs.getLayout();
        const nx = Math.round((cur.dx || 0) + deltaX);
        const ny = Math.round((cur.dy || 0) + deltaY);
        const rot = Number(cur.rot || 0);
        refs.setLayout({ dx: nx, dy: ny });
        sel.targetEl.style.transform = `translate(${nx}px, ${ny}px)${rot ? ` rotate(${rot}deg)` : ''}`;
      }
    });
  }

  function renderOverlayBox(slideEl) {
    slideEl.querySelectorAll('.el-select-overlay').forEach((n) => n.remove());
    selectedList = selectedList.filter((s) => s.targetEl?.isConnected);
    if (!selectedList.length) return;

    const boxes = selectedList.map((s) => ({ sel: s, box: getElementSlideBox(slideEl, s.targetEl) }));
    const minX = Math.min(...boxes.map((b) => b.box.x));
    const minY = Math.min(...boxes.map((b) => b.box.y));
    const maxX = Math.max(...boxes.map((b) => b.box.x + b.box.w));
    const maxY = Math.max(...boxes.map((b) => b.box.y + b.box.h));
    const groupBox = { x: minX, y: minY, w: Math.max(24, maxX - minX), h: Math.max(18, maxY - minY) };
    const isMulti = selectedList.length > 1;

    const ov = document.createElement('div');
    ov.className = 'el-select-overlay';
    const snapV = document.createElement('div');
    snapV.className = 'el-snap-line v';
    const snapH = document.createElement('div');
    snapH.className = 'el-snap-line h';

    if (isMulti) {
      boxes.forEach(({ box }) => {
        const sb = document.createElement('div');
        sb.className = 'el-sub-box';
        sb.style.left = `${box.x}px`;
        sb.style.top = `${box.y}px`;
        sb.style.width = `${box.w}px`;
        sb.style.height = `${box.h}px`;
        ov.appendChild(sb);
      });
    }

    const bbox = document.createElement('div');
    bbox.className = `el-bbox${isEditingText ? ' is-editing' : ''}${isEditingImageCrop ? ' is-crop-edit' : ''}${isMulti ? ' is-multi' : ''}`;
    bbox.style.left = `${groupBox.x}px`;
    bbox.style.top = `${groupBox.y}px`;
    bbox.style.width = `${groupBox.w}px`;
    bbox.style.height = `${groupBox.h}px`;

    if (!isMulti && !isEditingImageCrop) {
      ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((h) => {
        const hd = document.createElement('div');
        hd.className = 'el-handle';
        hd.dataset.h = h;
        bbox.appendChild(hd);
      });
    }

    // InDesign 内容抓取圆环 (Content Grabber Donut) & 淡显完整原图边界直操层
    const primImgSel = (!isMulti && selectedList[0]?.kind === 'image') ? selectedList[0] : null;
    const imgNodeForPrim = primImgSel
      ? (primImgSel.targetEl.tagName === 'IMG' ? primImgSel.targetEl : primImgSel.targetEl.querySelector('img'))
      : null;

    const getPrimFocal = () => {
      if (!primImgSel) return { ...DEFAULT_IMAGE_ADJUST };
      const refs = getDataRefsFor(primImgSel);
      if (!refs) return { ...DEFAULT_IMAGE_ADJUST };
      if (primImgSel.source === 'free') return { ...DEFAULT_IMAGE_ADJUST, ...(refs.item.focal || {}) };
      return { ...DEFAULT_IMAGE_ADJUST, ...(hooks.getByPath?.(refs.slide.data, primImgSel.focalPath) || {}) };
    };
    const setPrimFocal = (patch) => {
      if (!primImgSel) return null;
      const refs = getDataRefsFor(primImgSel);
      if (!refs) return null;
      const cur = getPrimFocal();
      const next = { ...cur, ...patch };
      if (primImgSel.source === 'free') refs.item.focal = next;
      else if (primImgSel.focalPath) hooks.setByPath?.(refs.slide.data, primImgSel.focalPath, next);
      if (imgNodeForPrim) {
        const fx = Math.max(0, Math.min(100, Number(next.x ?? 50)));
        const fy = Math.max(0, Math.min(100, Number(next.y ?? 50)));
        const fz = Math.max(0.5, Math.min(4.0, Number(next.zoom ?? 1)));
        imgNodeForPrim.style.objectPosition = `${fx.toFixed(1)}% ${fy.toFixed(1)}%`;
        imgNodeForPrim.style.transformOrigin = fz >= 1 ? `${fx.toFixed(1)}% ${fy.toFixed(1)}%` : '50% 50%';
        imgNodeForPrim.style.transform = Math.abs(fz - 1) > 0.005 ? `scale(${fz.toFixed(3)})` : '';
      }
      return next;
    };
    const computeGhostRect = (focal) => {
      const nw = imgNodeForPrim?.naturalWidth || groupBox.w;
      const nh = imgNodeForPrim?.naturalHeight || groupBox.h;
      const boxRatio = groupBox.w / Math.max(1, groupBox.h);
      const imgRatio = nw / Math.max(1, nh);
      let baseW = groupBox.w, baseH = groupBox.h;
      if (imgRatio > boxRatio) baseW = groupBox.h * imgRatio;
      else baseH = groupBox.w / imgRatio;
      const fz = Math.max(1.0, Math.min(4.0, Number(focal.zoom ?? 1)));
      const fx = Math.max(0, Math.min(100, Number(focal.x ?? 50)));
      const fy = Math.max(0, Math.min(100, Number(focal.y ?? 50)));
      const fullW = baseW * fz;
      const fullH = baseH * fz;
      return {
        x: groupBox.x - (fx / 100) * (fullW - groupBox.w),
        y: groupBox.y - (fy / 100) * (fullH - groupBox.h),
        w: fullW,
        h: fullH,
        baseW, baseH, fx, fy, fz,
      };
    };

    let ghostWrap = null;
    let ghostImg = null;
    let ghostBadge = null;
    const syncGhostVisual = (focal) => {
      if (!ghostWrap) return;
      const gr = computeGhostRect(focal);
      ghostWrap.style.left = `${gr.x.toFixed(1)}px`;
      ghostWrap.style.top = `${gr.y.toFixed(1)}px`;
      ghostWrap.style.width = `${gr.w.toFixed(1)}px`;
      ghostWrap.style.height = `${gr.h.toFixed(1)}px`;
      if (ghostBadge) {
        ghostBadge.textContent = `InDesign 框内编辑 · ${gr.fz.toFixed(2)}x · X ${Math.round(gr.fx)}% Y ${Math.round(gr.fy)}%（双击/Esc退出）`;
      }
    };

    if (primImgSel && imgNodeForPrim) {
      if (isEditingImageCrop) {
        ghostWrap = document.createElement('div');
        ghostWrap.className = 'id-content-box';
        ghostImg = document.createElement('img');
        ghostImg.className = 'id-ghost-img';
        ghostImg.src = imgNodeForPrim.src;
        ghostImg.draggable = false;
        ghostWrap.appendChild(ghostImg);
        ['nw', 'ne', 'se', 'sw'].forEach((ch) => {
          const chEl = document.createElement('div');
          chEl.className = 'id-crop-handle';
          chEl.dataset.ch = ch;
          ghostWrap.appendChild(chEl);
        });
        ghostBadge = document.createElement('div');
        ghostBadge.className = 'id-crop-badge';
        ghostWrap.appendChild(ghostBadge);
        ov.appendChild(ghostWrap);
        syncGhostVisual(getPrimFocal());
      }

      const donut = document.createElement('div');
      donut.className = `id-grabber${isEditingImageCrop ? ' is-active' : ''}`;
      donut.title = isEditingImageCrop
        ? '拖拽平移画框内原图 · 拖四角橙点缩放 · 双击或按 Esc 退出'
        : '点击或直接拖拽进入 InDesign 框内原图编辑（淡显完整原图范围）';
      donut.innerHTML = '<span class="id-grabber-ring"></span>';
      bbox.appendChild(donut);

      const startCropPan = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const scale = getSlideScale(slideEl);
        const startX = e.clientX;
        const startY = e.clientY;
        const initFocal = getPrimFocal();
        const initZoom = Math.max(1.0, Number(initFocal.zoom ?? 1));
        const initGr = computeGhostRect({ ...initFocal, zoom: initZoom });
        let panned = false;

        const onMove = (ev) => {
          const dx = (ev.clientX - startX) / scale;
          const dy = (ev.clientY - startY) / scale;
          if (!panned && Math.hypot(dx, dy) < 3) return;
          if (!panned) {
            panned = true;
            hooks.pushUndo?.();
            if (!isEditingImageCrop) {
              isEditingImageCrop = true;
              renderOverlayBox(slideEl);
              // 重新绑定 ghostWrap 指向新节点
              ghostWrap = slideEl.querySelector('.id-content-box');
              ghostBadge = slideEl.querySelector('.id-crop-badge');
            }
          }
          const spanX = initGr.w - groupBox.w;
          const spanY = initGr.h - groupBox.h;
          const nextX = spanX > 1 ? Math.max(0, Math.min(100, initGr.fx - (dx / spanX) * 100)) : 50;
          const nextY = spanY > 1 ? Math.max(0, Math.min(100, initGr.fy - (dy / spanY) * 100)) : 50;
          const updated = setPrimFocal({ x: Number(nextX.toFixed(1)), y: Number(nextY.toFixed(1)), zoom: initZoom });
          if (updated) syncGhostVisual(updated);
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          if (!panned) {
            // 单击圆环：切换进入/退出 InDesign 淡显原图编辑模式
            isEditingImageCrop = !isEditingImageCrop;
            renderOverlayBox(slideEl);
            if (isEditingImageCrop) hooks.showToast?.('已进入 InDesign 框内编辑：拖拽平移原图，拖橙色四角或滚轮缩放，双击/Esc退出', 2600);
          } else {
            hooks.onMutateComplete?.(false);
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      };

      donut.addEventListener('pointerdown', startCropPan);
      if (isEditingImageCrop && ghostWrap) {
        // 框内编辑模式下，拖动橙色画框任意位置均可平移原图
        ghostWrap.addEventListener('pointerdown', (e) => {
          if (e.target.classList.contains('id-crop-handle')) return;
          startCropPan(e);
        });
        ghostWrap.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          isEditingImageCrop = false;
          renderOverlayBox(slideEl);
        });
        // 滚轮缩放原图（框内）
        ghostWrap.addEventListener('wheel', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const cur = getPrimFocal();
          const delta = e.deltaY < 0 ? 0.08 : -0.08;
          const nz = Math.max(1.0, Math.min(4.0, Number(((cur.zoom || 1) + delta).toFixed(2))));
          const updated = setPrimFocal({ zoom: nz });
          if (updated) syncGhostVisual(updated);
          hooks.onMutateComplete?.(false);
        }, { passive: false });
        // 橙色四角手柄拖拽实时缩放画框内原图
        ghostWrap.querySelectorAll('.id-crop-handle').forEach((chEl) => {
          chEl.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const scale = getSlideScale(slideEl);
            const initFocal = getPrimFocal();
            const initGr = computeGhostRect(initFocal);
            const cx = initGr.x + initGr.w / 2;
            const cy = initGr.y + initGr.h / 2;
            const sRect = slideEl.getBoundingClientRect();
            const startDist = Math.max(20, Math.hypot((e.clientX - sRect.left) / scale - cx, (e.clientY - sRect.top) / scale - cy));
            hooks.pushUndo?.();
            const onMove = (ev) => {
              const curDist = Math.max(10, Math.hypot((ev.clientX - sRect.left) / scale - cx, (ev.clientY - sRect.top) / scale - cy));
              const ratio = curDist / startDist;
              const nz = Math.max(1.0, Math.min(4.0, Number((initGr.fz * ratio).toFixed(2))));
              const updated = setPrimFocal({ zoom: nz });
              if (updated) syncGhostVisual(updated);
            };
            const onUp = () => {
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
              hooks.onMutateComplete?.(false);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
          });
        });
      }
    }

    ov.appendChild(snapV);
    ov.appendChild(snapH);
    ov.appendChild(bbox);
    slideEl.appendChild(ov);

    const showSnap = (sx, sy) => {
      if (sx != null) { snapV.style.left = `${sx}px`; snapV.classList.add('show'); }
      else snapV.classList.remove('show');
      if (sy != null) { snapH.style.top = `${sy}px`; snapH.classList.add('show'); }
      else snapH.classList.remove('show');
    };

    const collectSnapTargets = () => {
      const selSet = new Set(selectedList.map((s) => s.targetEl));
      const xs = [960, 38, 1882];
      const ys = [540, 38, 1042];
      slideEl.querySelectorAll('[data-bind], .free-item, .crop-box').forEach((other) => {
        if (selSet.has(other)) return;
        for (const el of selSet) if (other.contains(el) || el.contains(other)) return;
        const ob = getElementSlideBox(slideEl, other);
        if (ob.w < 10 || ob.h < 10) return;
        xs.push(ob.x, ob.x + ob.w / 2, ob.x + ob.w);
        ys.push(ob.y, ob.y + ob.h / 2, ob.y + ob.h);
      });
      return { xs, ys };
    };

    // 单选文本双击进入编辑（同时支持自由文本框与母版 [data-bind] 文本框）
    bbox.addEventListener('dblclick', (e) => {
      const prim = getPrimary();
      if (!prim || prim.kind !== 'text') return;
      e.stopPropagation();
      enterInlineTextEdit(slideEl, prim, e);
    });

    // 拖拽联合移动（单选与多选统一逻辑！）
    bbox.addEventListener('pointerdown', (e) => {
      if (e.target.classList.contains('el-handle') || e.target.closest('.id-grabber') || isEditingText || isEditingImageCrop) return;
      e.preventDefault();
      e.stopPropagation();
      const scale = getSlideScale(slideEl);
      const startX = e.clientX;
      const startY = e.clientY;
      const snaps = collectSnapTargets();
      const initialItems = boxes.map(({ sel, box }) => {
        const refs = getDataRefsFor(sel);
        return {
          sel, box, refs,
          baseDx: sel.source === 'free' ? (refs?.item?.x || 0) * 19.2 : Number(refs?.getLayout().dx || 0),
          baseDy: sel.source === 'free' ? (refs?.item?.y || 0) * 10.8 : Number(refs?.getLayout().dy || 0),
        };
      });
      const subNodes = Array.from(ov.querySelectorAll('.el-sub-box'));
      let moved = false;

      const onMove = (ev) => {
        const rawDx = (ev.clientX - startX) / scale;
        const rawDy = (ev.clientY - startY) / scale;
        if (!moved && Math.hypot(rawDx, rawDy) < 3) return;
        if (!moved) { moved = true; hooks.pushUndo?.(); }

        let nx = groupBox.x + rawDx;
        let ny = groupBox.y + rawDy;
        let snappedX = null, snappedY = null;
        const THRESH = 9;
        for (const cx of snaps.xs) {
          if (Math.abs((nx + groupBox.w / 2) - cx) < THRESH) { nx = cx - groupBox.w / 2; snappedX = cx; break; }
          if (Math.abs(nx - cx) < THRESH) { nx = cx; snappedX = cx; break; }
          if (Math.abs((nx + groupBox.w) - cx) < THRESH) { nx = cx - groupBox.w; snappedX = cx; break; }
        }
        for (const cy of snaps.ys) {
          if (Math.abs((ny + groupBox.h / 2) - cy) < THRESH) { ny = cy - groupBox.h / 2; snappedY = cy; break; }
          if (Math.abs(ny - cy) < THRESH) { ny = cy; snappedY = cy; break; }
          if (Math.abs((ny + groupBox.h) - cy) < THRESH) { ny = cy - groupBox.h; snappedY = cy; break; }
        }
        showSnap(snappedX, snappedY);

        const finalDx = nx - groupBox.x;
        const finalDy = ny - groupBox.y;
        initialItems.forEach((it, idx) => {
          if (!it.refs) return;
          if (it.sel.source === 'free') {
            it.refs.item.x = Number(((it.baseDx + finalDx) / 1920 * 100).toFixed(2));
            it.refs.item.y = Number(((it.baseDy + finalDy) / 1080 * 100).toFixed(2));
            it.sel.targetEl.style.left = `${it.refs.item.x}%`;
            it.sel.targetEl.style.top = `${it.refs.item.y}%`;
          } else {
            const layDx = it.baseDx + finalDx;
            const layDy = it.baseDy + finalDy;
            const rot = Number(it.refs.getLayout().rot || 0);
            it.refs.setLayout({ dx: Math.round(layDx), dy: Math.round(layDy) });
            it.sel.targetEl.style.transform = `translate(${layDx.toFixed(1)}px, ${layDy.toFixed(1)}px)${rot ? ` rotate(${rot}deg)` : ''}`;
          }
          if (subNodes[idx]) {
            subNodes[idx].style.left = `${it.box.x + finalDx}px`;
            subNodes[idx].style.top = `${it.box.y + finalDy}px`;
          }
        });
        bbox.style.left = `${nx}px`;
        bbox.style.top = `${ny}px`;
        positionFloatBarForSelection();
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        showSnap(null, null);
        if (moved) hooks.onMutateComplete?.();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    // 单选 8 控制点缩放
    if (!isMulti) {
      const prim = selectedList[0];
      const targetEl = prim.targetEl;
      bbox.querySelectorAll('.el-handle').forEach((hd) => {
        hd.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const dir = hd.dataset.h;
          const scale = getSlideScale(slideEl);
          const startX = e.clientX;
          const startY = e.clientY;
          const startBox = getElementSlideBox(slideEl, targetEl);
          const refs = getDataRefsFor(prim);
          if (!refs) return;
          const baseDx = prim.source === 'free' ? refs.item.x * 19.2 : Number(refs.getLayout().dx || 0);
          const baseDy = prim.source === 'free' ? refs.item.y * 10.8 : Number(refs.getLayout().dy || 0);
          let resized = false;

          const onMove = (ev) => {
            const dmx = (ev.clientX - startX) / scale;
            const dmy = (ev.clientY - startY) / scale;
            if (!resized && Math.hypot(dmx, dmy) < 2) return;
            if (!resized) { resized = true; hooks.pushUndo?.(); }
            let nw = startBox.w, nh = startBox.h, shiftX = 0, shiftY = 0;
            if (dir.includes('e')) nw = Math.max(40, startBox.w + dmx);
            if (dir.includes('w')) { nw = Math.max(40, startBox.w - dmx); shiftX = startBox.w - nw; }
            if (dir.includes('s')) nh = Math.max(24, startBox.h + dmy);
            if (dir.includes('n')) { nh = Math.max(24, startBox.h - dmy); shiftY = startBox.h - nh; }

            if (prim.source === 'free') {
              refs.item.x = Number(((baseDx + shiftX) / 1920 * 100).toFixed(2));
              refs.item.y = Number(((baseDy + shiftY) / 1080 * 100).toFixed(2));
              refs.item.w = Number((nw / 1920 * 100).toFixed(2));
              refs.item.h = Number((nh / 1080 * 100).toFixed(2));
              targetEl.style.left = `${refs.item.x}%`;
              targetEl.style.top = `${refs.item.y}%`;
              targetEl.style.width = `${refs.item.w}%`;
              if (refs.item.kind === 'image') targetEl.style.height = `${refs.item.h}%`;
              else targetEl.style.minHeight = `${refs.item.h}%`;
            } else {
              const layDx = baseDx + shiftX, layDy = baseDy + shiftY;
              const rot = Number(refs.getLayout().rot || 0);
              refs.setLayout({ dx: Math.round(layDx), dy: Math.round(layDy), w: Math.round(nw), h: Math.round(nh) });
              targetEl.style.transform = `translate(${layDx.toFixed(1)}px, ${layDy.toFixed(1)}px)${rot ? ` rotate(${rot}deg)` : ''}`;
              targetEl.style.width = `${Math.round(nw)}px`;
              if (prim.kind === 'image') { targetEl.style.height = `${Math.round(nh)}px`; targetEl.style.flex = 'none'; }
              else targetEl.style.minHeight = `${Math.round(nh)}px`;
            }
            if (targetEl.classList.contains('dist-chars')) hooks.applyDistChars?.(targetEl);
            const freshBox = getElementSlideBox(slideEl, targetEl);
            bbox.style.left = `${freshBox.x}px`;
            bbox.style.top = `${freshBox.y}px`;
            bbox.style.width = `${freshBox.w}px`;
            bbox.style.height = `${freshBox.h}px`;
            positionFloatBarForSelection();
          };

          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            if (resized) hooks.onMutateComplete?.();
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        });
      });
    }
  }

  function placeCaretAtPoint(el, clientX, clientY) {
    try {
      let range = null;
      if (document.caretRangeFromPoint) {
        range = document.caretRangeFromPoint(clientX, clientY);
      } else if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(clientX, clientY);
        if (pos) {
          range = document.createRange();
          range.setStart(pos.offsetNode, pos.offset);
          range.collapse(true);
        }
      }
      if (range && el.contains(range.startContainer)) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch (_) {}
  }

  function enterInlineTextEdit(slideEl, sel, dblEvt = null) {
    const targetEl = sel.targetEl;
    if (!targetEl) return;
    isEditingText = true;
    slideEl.classList.add('is-text-editing-mode');
    targetEl.classList.add('is-text-editing');
    const bbox = slideEl.querySelector('.el-bbox');
    if (bbox) bbox.classList.add('is-editing');
    const refsInit = getDataRefsFor(sel);
    const rawTemplate = sel.source === 'free'
      ? refsInit?.item?.text
      : (sel.bindKey ? hooks.getByPath?.(refsInit?.slide?.data, sel.bindKey) : null);
    const hadVars = typeof rawTemplate === 'string' && rawTemplate.includes('{{');
    if (hadVars) targetEl.textContent = rawTemplate;
    const prevVal = targetEl.textContent.trim();
    targetEl.contentEditable = 'true';
    targetEl.focus();
    if (dblEvt && Number.isFinite(dblEvt.clientX)) {
      requestAnimationFrame(() => placeCaretAtPoint(targetEl, dblEvt.clientX, dblEvt.clientY));
    }
    const finish = () => {
      targetEl.removeEventListener('blur', finish);
      targetEl.contentEditable = 'false';
      targetEl.classList.remove('is-text-editing');
      slideEl.classList.remove('is-text-editing-mode');
      isEditingText = false;
      const val = targetEl.textContent.trim();
      const refs = getDataRefsFor(sel);
      if (refs) {
        hooks.pushUndo?.();
        if (sel.source === 'free') {
          refs.item.text = val;
        } else if (sel.bindKey) {
          hooks.setByPath?.(refs.slide.data, sel.bindKey, val);
        }
        if (targetEl.classList.contains('dist-chars')) hooks.applyDistChars?.(targetEl);
        hooks.onTextEdited?.({ bindKey: sel.bindKey || null, newVal: val, prevVal });
        if (hadVars || val.includes('{{')) {
          hooks.onMutateComplete?.(true);
          return;
        }
      }
      renderOverlayBox(slideEl);
      positionFloatBarForSelection();
    };
    targetEl.addEventListener('blur', finish);
  }

  function alignMultiSelection(slideEl, mode) {
    if (selectedList.length < 2) return;
    const entries = selectedList.map((sel) => ({ sel, box: getElementSlideBox(slideEl, sel.targetEl), refs: getDataRefsFor(sel) }));
    const minX = Math.min(...entries.map((e) => e.box.x));
    const maxX = Math.max(...entries.map((e) => e.box.x + e.box.w));
    const midX = (minX + maxX) / 2;
    const minY = Math.min(...entries.map((e) => e.box.y));
    const maxY = Math.max(...entries.map((e) => e.box.y + e.box.h));
    const midY = (minY + maxY) / 2;

    hooks.pushUndo?.();
    const shiftOne = (e, dx, dy) => {
      if (!e.refs) return;
      if (e.sel.source === 'free') {
        e.refs.item.x = Number(((e.refs.item.x || 0) + dx / 19.2).toFixed(2));
        e.refs.item.y = Number(((e.refs.item.y || 0) + dy / 10.8).toFixed(2));
      } else {
        const cur = e.refs.getLayout();
        e.refs.setLayout({ dx: Math.round((cur.dx || 0) + dx), dy: Math.round((cur.dy || 0) + dy) });
      }
    };

    if (mode === 'dist-h' && entries.length >= 3) {
      const sorted = [...entries].sort((a, b) => a.box.x - b.box.x);
      const totalW = sorted.reduce((acc, e) => acc + e.box.w, 0);
      const span = (sorted[sorted.length - 1].box.x + sorted[sorted.length - 1].box.w) - sorted[0].box.x;
      const gap = (span - totalW) / (sorted.length - 1);
      let cursor = sorted[0].box.x;
      sorted.forEach((e) => {
        shiftOne(e, cursor - e.box.x, 0);
        cursor += e.box.w + gap;
      });
    } else if (mode === 'dist-v' && entries.length >= 3) {
      const sorted = [...entries].sort((a, b) => a.box.y - b.box.y);
      const totalH = sorted.reduce((acc, e) => acc + e.box.h, 0);
      const span = (sorted[sorted.length - 1].box.y + sorted[sorted.length - 1].box.h) - sorted[0].box.y;
      const gap = (span - totalH) / (sorted.length - 1);
      let cursor = sorted[0].box.y;
      sorted.forEach((e) => {
        shiftOne(e, 0, cursor - e.box.y);
        cursor += e.box.h + gap;
      });
    } else {
      entries.forEach((e) => {
        let dx = 0, dy = 0;
        if (mode === 'left') dx = minX - e.box.x;
        else if (mode === 'center-h') dx = midX - (e.box.x + e.box.w / 2);
        else if (mode === 'right') dx = maxX - (e.box.x + e.box.w);
        else if (mode === 'top') dy = minY - e.box.y;
        else if (mode === 'center-v') dy = midY - (e.box.y + e.box.h / 2);
        else if (mode === 'bottom') dy = maxY - (e.box.y + e.box.h);
        shiftOne(e, dx, dy);
      });
    }
    hooks.onMutateComplete?.(true);
  }

  function renderFloatBar(slideEl) {
    selectedList = selectedList.filter((s) => s.targetEl?.isConnected);
    if (!selectedList.length) { hideFloatBar(); return; }
    const bar = ensureFloatBar();
    bar.querySelectorAll('.ef-row').forEach((n) => n.remove());
    const row = document.createElement('div');
    row.className = 'ef-row';

    // === 多选专属批量对齐与分布横条 ===
    if (selectedList.length > 1) {
      const hasFree = selectedList.some((s) => s.source === 'free');
      const hasTpl = selectedList.some((s) => s.source === 'template');
      row.innerHTML = `
        <span class="ef-count-pill">已选 ${selectedList.length} 项</span>
        <span class="ef-sep"></span>
        <button type="button" class="ef-btn" data-ma="left" title="左对齐">左对齐</button>
        <button type="button" class="ef-btn" data-ma="center-h" title="水平居中">水平居中</button>
        <button type="button" class="ef-btn" data-ma="right" title="右对齐">右对齐</button>
        <span class="ef-sep"></span>
        <button type="button" class="ef-btn" data-ma="top" title="顶对齐">顶</button>
        <button type="button" class="ef-btn" data-ma="center-v" title="垂直居中">中</button>
        <button type="button" class="ef-btn" data-ma="bottom" title="底对齐">底</button>
        ${selectedList.length >= 3 ? `
          <span class="ef-sep"></span>
          <button type="button" class="ef-btn" data-ma="dist-h" title="水平等距分布">水平均分</button>
          <button type="button" class="ef-btn" data-ma="dist-v" title="垂直等距分布">垂直均分</button>` : ''}
        <span class="ef-sep"></span>
        ${selectedList.some((s) => getSelGroupId(s))
          ? `<button type="button" class="ef-btn" id="efUngroup" title="取消组合 (⇧⌘G)">拆组</button>`
          : `<button type="button" class="ef-btn" id="efGroup" title="组合选中对象 (⌘G)">组合</button>`}
        ${hasTpl ? `<button type="button" class="ef-btn" id="efMultiReset" title="复位全部选中母版元素">全部复位</button>` : ''}
        ${hasFree ? `<button type="button" class="ef-btn danger" id="efMultiDel" title="删除选中的自由元素">删除自由项</button>` : ''}`;

      row.querySelectorAll('[data-ma]').forEach((b) => b.addEventListener('click', () => alignMultiSelection(slideEl, b.dataset.ma)));
      row.querySelector('#efGroup')?.addEventListener('click', () => groupCurrentSelection(slideEl));
      row.querySelector('#efUngroup')?.addEventListener('click', () => ungroupCurrentSelection(slideEl));
      row.querySelector('#efMultiReset')?.addEventListener('click', () => {
        hooks.pushUndo?.();
        selectedList.forEach((sel) => {
          if (sel.source !== 'template') return;
          const refs = getDataRefsFor(sel);
          if (!refs) return;
          delete refs.slide.data._elLayout?.[refs.key];
          delete refs.slide.data._elStyle?.[refs.key];
        });
        hooks.onMutateComplete?.(true);
        hooks.showToast?.('已批量复位选中的母版元素');
      });
      row.querySelector('#efMultiDel')?.addEventListener('click', () => {
        const ids = selectedList.filter((s) => s.source === 'free').map((s) => s.freeId);
        ids.forEach((id) => hooks.onDeleteFree?.(id));
        clearSelection();
      });

      bar.appendChild(row);
      bar.classList.add('open');
      attachLensToElement(bar);
      positionFloatBarForSelection();
      return;
    }

    // === 单选横条（文本 / 图片） ===
    const prim = selectedList[0];
    const refs = getDataRefsFor(prim);
    if (!refs) { hideFloatBar(); return; }
    const targetEl = prim.targetEl;
    const cs = getComputedStyle(targetEl);

    if (prim.kind === 'text') {
      const st = prim.source === 'free' ? refs.style : refs.getStyle();
      const curPt = st.sizePt != null ? Math.round(st.sizePt) : Math.max(8, Math.round(parseFloat(cs.fontSize) / PT_TO_PX));
      const curFont = st.font || (cs.fontFamily.includes('宋') ? '汉仪瑞意宋X 45W' : 'Source Han Sans CN');
      const curBold = st.bold !== undefined ? !!st.bold : (Number(cs.fontWeight) >= 600);
      const curItalic = st.italic !== undefined ? !!st.italic : (cs.fontStyle === 'italic');
      const curColor = st.color || rgbToHex(cs.color) || '#F9D177';
      const curAlign = st.align || (targetEl.classList.contains('dist-chars') ? 'dist' : (cs.textAlign === 'center' ? 'ctr' : (cs.textAlign === 'right' ? 'r' : 'l')));
      const curLsp = st.letterSpc ?? 0;
      const curLh = st.lineHeight ?? 1.4;
      const curOp = st.opacity ?? 100;

      // 精简直出：移除下划线(U)/删除线(S)，把 左/中/右/均匀分布 4 个对齐按钮直接放主横条！
      row.innerHTML = `
        <select class="ef-select" data-native-select="true" id="efFont" title="字体">
          ${FONT_OPTIONS.map((f) => `<option value="${f.val}" ${curFont === f.val ? 'selected' : ''}>${f.label}</option>`).join('')}
        </select>
        <button type="button" class="ef-btn ico" id="efSizeDown" title="减小字号">A-</button>
        <input type="number" class="ef-num" id="efSizeVal" min="8" max="140" value="${curPt}" title="字号 (pt)" />
        <button type="button" class="ef-btn ico" id="efSizeUp" title="增大字号">A+</button>
        <span class="ef-sep"></span>
        <button type="button" class="ef-btn ico ${curBold ? 'active' : ''}" id="efBold" title="加粗"><b>B</b></button>
        <button type="button" class="ef-btn ico ${curItalic ? 'active' : ''}" id="efItalic" title="斜体"><i>I</i></button>
        <span class="ef-sep"></span>
        <button type="button" class="ef-btn ico ${curAlign === 'l' ? 'active' : ''}" data-al="l" title="左对齐">${ALIGN_SVGS.l}</button>
        <button type="button" class="ef-btn ico ${curAlign === 'ctr' ? 'active' : ''}" data-al="ctr" title="水平居中">${ALIGN_SVGS.ctr}</button>
        <button type="button" class="ef-btn ico ${curAlign === 'r' ? 'active' : ''}" data-al="r" title="右对齐">${ALIGN_SVGS.r}</button>
        <button type="button" class="ef-btn ${curAlign === 'dist' ? 'active' : ''}" data-al="dist" title="字符级均匀分布">${ALIGN_SVGS.dist}<span>均分</span></button>
        <span class="ef-sep"></span>
        <div class="ef-pop-wrap">
          <button type="button" class="ef-btn" id="efColorBtn" title="文字颜色与底色"><span class="ef-swatch-dot" style="background:${curColor};"></span>色</button>
          <div class="ef-pop ${openPopName === 'color' ? 'open' : ''}" data-pop="color">
            <div style="font-size:11px;font-weight:600;">文字主题色</div>
            <div class="ef-pop-swatches">
              ${PRESET_SWATCHES.map((c) => `<button type="button" class="ef-pop-sw" data-tc="${c}" style="background:${c};" title="${c}"></button>`).join('')}
            </div>
            <div class="ef-pop-row"><span>自定义字色</span><input type="color" id="efColorPick" value="${curColor}" /></div>
            <div class="ef-pop-row"><span>底色高亮</span><input type="color" id="efBgPick" value="${st.bgColor || '#000000'}" /><button type="button" class="ef-btn" id="efBgClear" style="height:22px;font-size:11px;">清除</button></div>
            <div class="ef-pop-row"><span>不透明 ${curOp}%</span><input type="range" id="efTextOp" min="10" max="100" value="${curOp}" /></div>
          </div>
        </div>
        <div class="ef-pop-wrap">
          <button type="button" class="ef-btn" id="efSpacingBtn" title="字距、行高与大小写">间距</button>
          <div class="ef-pop ${openPopName === 'spacing' ? 'open' : ''}" data-pop="spacing">
            <div class="ef-pop-row"><span>字距 ${curLsp}px</span><input type="range" id="efLsp" min="-2" max="24" step="0.5" value="${curLsp}" /></div>
            <div class="ef-pop-row"><span>行高 ${curLh}</span><input type="range" id="efLh" min="1.0" max="2.4" step="0.05" value="${curLh}" /></div>
            <button type="button" class="ef-btn ${st.uppercase ? 'active' : ''}" id="efUpper" style="width:100%;">英文全部大写 (AA)</button>
          </div>
        </div>
        <span class="ef-sep"></span>
        <button type="button" class="ef-btn ico" id="efZUp" title="图层上移">↑</button>
        <button type="button" class="ef-btn ico" id="efZDown" title="图层下移">↓</button>
        ${prim.source === 'free'
          ? `<button type="button" class="ef-btn ico" id="efDup" title="复制 (Ctrl+D)">⧉</button><button type="button" class="ef-btn ico danger" id="efDel" title="删除">✕</button>`
          : `<button type="button" class="ef-btn" id="efReset" title="恢复母版默认位置与样式">复位</button>`}`;

      const applyPatch = (patch, rerenderBar = true) => {
        hooks.pushUndo?.();
        if (prim.source === 'free') Object.assign(refs.style, patch);
        else refs.setStyle(patch);
        applyTextStyleToNode(targetEl, prim.source === 'free' ? refs.style : refs.getStyle());
        if (targetEl.classList.contains('dist-chars')) hooks.applyDistChars?.(targetEl);
        renderOverlayBox(slideEl);
        hooks.onMutateComplete?.();
        if (rerenderBar) renderFloatBar(slideEl);
      };

      row.querySelector('#efFont').addEventListener('change', (e) => applyPatch({ font: e.target.value }));
      row.querySelector('#efSizeDown').addEventListener('click', () => applyPatch({ sizePt: Math.max(8, curPt - 2) }));
      row.querySelector('#efSizeUp').addEventListener('click', () => applyPatch({ sizePt: Math.min(140, curPt + 2) }));
      row.querySelector('#efSizeVal').addEventListener('change', (e) => {
        applyPatch({ sizePt: Math.max(8, Math.min(140, Number(e.target.value) || curPt)) });
      });
      row.querySelector('#efBold').addEventListener('click', () => applyPatch({ bold: !curBold }));
      row.querySelector('#efItalic').addEventListener('click', () => applyPatch({ italic: !curItalic }));
      row.querySelectorAll('[data-al]').forEach((b) => b.addEventListener('click', () => applyPatch({ align: b.dataset.al })));

      const togglePop = (name) => { openPopName = openPopName === name ? null : name; renderFloatBar(slideEl); };
      row.querySelector('#efColorBtn').addEventListener('click', () => togglePop('color'));
      row.querySelector('#efSpacingBtn').addEventListener('click', () => togglePop('spacing'));
      row.querySelectorAll('[data-tc]').forEach((b) => b.addEventListener('click', () => applyPatch({ color: b.dataset.tc })));
      row.querySelector('#efColorPick').addEventListener('input', (e) => applyPatch({ color: e.target.value }, false));
      row.querySelector('#efBgPick').addEventListener('input', (e) => applyPatch({ bgColor: e.target.value }, false));
      row.querySelector('#efBgClear').addEventListener('click', () => {
        if (prim.source === 'free') delete refs.style.bgColor;
        else { const cur = refs.getStyle(); delete cur.bgColor; }
        targetEl.style.backgroundColor = '';
        hooks.onMutateComplete?.();
        renderFloatBar(slideEl);
      });
      row.querySelector('#efTextOp').addEventListener('input', (e) => applyPatch({ opacity: Number(e.target.value) }, false));
      row.querySelector('#efLsp').addEventListener('input', (e) => applyPatch({ letterSpc: Number(e.target.value) }, false));
      row.querySelector('#efLh').addEventListener('input', (e) => applyPatch({ lineHeight: Number(e.target.value) }, false));
      row.querySelector('#efUpper').addEventListener('click', () => applyPatch({ uppercase: !st.uppercase }));
    } else if (prim.kind === 'shape') {
      const st = refs.style || {};
      const isLine = ['line', 'arrow', 'biArrow'].includes(refs.item.shapeType);
      const curFill = st.fill || '#A855F7';
      const curAlpha = st.fillAlpha ?? 22;
      const curStroke = st.stroke || '#F9D177';
      const curSw = st.strokeWidth ?? 3;
      const curDash = st.dash || 'solid';
      const curRot = refs.item.rot || 0;
      row.innerHTML = `
        ${!isLine ? `<label class="ef-btn" style="gap:4px;">填充<input type="color" id="efShFill" value="${curFill}" style="width:18px;height:18px;border:0;background:none;cursor:pointer;" /></label>
        <input type="range" id="efShAlpha" min="0" max="100" step="2" value="${curAlpha}" title="填充不透明度 (${curAlpha}%)" style="width:54px;" />` : ''}
        <label class="ef-btn" style="gap:4px;">描边<input type="color" id="efShStroke" value="${curStroke}" style="width:18px;height:18px;border:0;background:none;cursor:pointer;" /></label>
        <input type="number" class="ef-num" id="efShSw" min="0" max="16" value="${curSw}" title="描边粗细" style="width:42px;" />
        <button type="button" class="ef-btn ${curDash !== 'solid' ? 'active' : ''}" id="efShDash" title="切换实线/虚线">${curDash === 'dash' ? '虚线' : (curDash === 'dot' ? '点线' : '实线')}</button>
        <input type="number" class="ef-num" id="efShRot" min="-180" max="180" value="${Math.round(curRot)}" title="旋转角度" style="width:48px;" />
        ${!isLine ? `<button type="button" class="ef-btn" id="efShLabel" title="编辑形状内居中标签">标签</button>` : ''}
        <span class="ef-sep"></span>
        <button type="button" class="ef-btn" id="efBrush" title="格式刷 (⌥⌘C)">格式刷</button>
        <button type="button" class="ef-btn" id="efZUp" title="上移一层 (⌘])">↑</button>
        <button type="button" class="ef-btn" id="efZDown" title="下移一层 (⌘[)">↓</button>
        <button type="button" class="ef-btn" id="efDup" title="等距再制 (⌘D)">复制</button>
        <button type="button" class="ef-btn danger" id="efDel" title="删除">删</button>`;

      const patchSh = (p, full = true) => {
        refs.item.style = { ...(refs.item.style || {}), ...p };
        hooks.onMutateComplete?.(full);
      };
      row.querySelector('#efShFill')?.addEventListener('input', (e) => patchSh({ fill: e.target.value }, true));
      row.querySelector('#efShAlpha')?.addEventListener('input', (e) => patchSh({ fillAlpha: Number(e.target.value) }, true));
      row.querySelector('#efShStroke')?.addEventListener('input', (e) => patchSh({ stroke: e.target.value }, true));
      row.querySelector('#efShSw')?.addEventListener('change', (e) => { hooks.pushUndo?.(); patchSh({ strokeWidth: Math.max(0, Math.min(16, Number(e.target.value) || 0)) }, true); });
      row.querySelector('#efShDash')?.addEventListener('click', () => {
        hooks.pushUndo?.();
        const next = curDash === 'solid' ? 'dash' : (curDash === 'dash' ? 'dot' : 'solid');
        patchSh({ dash: next }, true);
      });
      row.querySelector('#efShRot')?.addEventListener('change', (e) => {
        hooks.pushUndo?.();
        refs.item.rot = Number(e.target.value) || 0;
        hooks.onMutateComplete?.(true);
      });
      row.querySelector('#efShLabel')?.addEventListener('click', () => {
        const val = prompt('输入形状居中文字（留空清除）', refs.item.label || '');
        if (val === null) return;
        hooks.pushUndo?.();
        refs.item.label = val.trim();
        hooks.onMutateComplete?.(true);
      });
    } else {
      const st = prim.source === 'free' ? refs.style : refs.getStyle();
      const focal = prim.source === 'free'
        ? refs.focal
        : { ...DEFAULT_IMAGE_ADJUST, ...(hooks.getByPath?.(refs.slide.data, prim.focalPath) || {}) };
      const curFit = st.fit || 'cover';
      const curRadius = st.radius ?? 0;
      const curRot = prim.source === 'free' ? (refs.item.rot || 0) : (refs.getLayout().rot || 0);
      const mT11a = refs.slide?.type === 'T11A' && prim.source === 'template'
        ? String(prim.imgPath || '').match(/^items\.(\d+)\.img$/)
        : null;
      const t11aIdx = mT11a ? Number(mT11a[1]) : -1;

      row.innerHTML = `
        <button type="button" class="ef-btn" id="efImgReplace">换图</button>
        <button type="button" class="ef-btn ef-ai-btn" id="efImgAiGen">✧ AI 配图</button>
        <button type="button" class="ef-btn ${curFit === 'contain' ? 'active' : ''}" id="efImgFit">${curFit === 'contain' ? '完整显示' : '填满裁切'}</button>
        ${t11aIdx >= 0 ? `
          <span class="ef-sep"></span>
          <button type="button" class="ef-btn" id="efImgMoveNext" title="将本图移至下一页拼图，本页自动重排">→ 移到下页</button>
          <button type="button" class="ef-btn danger" id="efImgDelSlot" title="删除本图并自动重排剩余拼图">✕ 删图</button>` : ''}
        <span class="ef-sep"></span>
        <div class="ef-pop-wrap">
          <button type="button" class="ef-btn" id="efImgAdjBtn">框内裁剪/调色</button>
          <div class="ef-pop ${openPopName === 'imgAdj' ? 'open' : ''}" data-pop="imgAdj">
            <div class="ef-pop-row"><span>框内水平 X</span><strong data-if-lbl="x">${Math.round(focal.x ?? 50)}%</strong><input type="range" data-if="x" min="0" max="100" step="1" value="${Math.max(0, Math.min(100, focal.x ?? 50))}" /></div>
            <div class="ef-pop-row"><span>框内垂直 Y</span><strong data-if-lbl="y">${Math.round(focal.y ?? 50)}%</strong><input type="range" data-if="y" min="0" max="100" step="1" value="${Math.max(0, Math.min(100, focal.y ?? 50))}" /></div>
            <div class="ef-pop-row"><span>缩放</span><strong data-if-lbl="zoom">${Number(focal.zoom ?? 1).toFixed(2)}x</strong><input type="range" data-if="zoom" min="0.5" max="4.0" step="0.05" value="${focal.zoom ?? 1}" /></div>
            <div class="ef-pop-row"><span>不透明</span><strong data-if-lbl="opacity">${Math.round(focal.opacity ?? 100)}%</strong><input type="range" data-if="opacity" min="0" max="100" step="1" value="${focal.opacity ?? 100}" /></div>
            <div class="ef-pop-row"><span>饱和度</span><strong data-if-lbl="saturate">${Math.round(focal.saturate ?? 100)}%</strong><input type="range" data-if="saturate" min="0" max="200" step="2" value="${focal.saturate ?? 100}" /></div>
            <div class="ef-pop-row"><span>亮度</span><strong data-if-lbl="brightness">${Math.round(focal.brightness ?? 100)}%</strong><input type="range" data-if="brightness" min="30" max="180" step="2" value="${focal.brightness ?? 100}" /></div>
            <div class="ef-pop-row"><span>对比度</span><strong data-if-lbl="contrast">${Math.round(focal.contrast ?? 100)}%</strong><input type="range" data-if="contrast" min="40" max="180" step="2" value="${focal.contrast ?? 100}" /></div>
          </div>
        </div>
        <div class="ef-pop-wrap">
          <button type="button" class="ef-btn" id="efImgFrameBtn">圆角/旋转</button>
          <div class="ef-pop ${openPopName === 'imgFrame' ? 'open' : ''}" data-pop="imgFrame">
            <div class="ef-pop-row"><span>圆角 ${curRadius}px</span><input type="range" id="efImgRadius" min="0" max="60" step="2" value="${curRadius}" /></div>
            <div class="ef-pop-row"><span>旋转 ${curRot}°</span><input type="range" id="efImgRot" min="-180" max="180" step="1" value="${curRot}" /></div>
            <button type="button" class="ef-btn ${st.border ? 'active' : ''}" id="efImgBorder" style="width:100%;">细金线装帧描边</button>
          </div>
        </div>
        <span class="ef-sep"></span>
        <button type="button" class="ef-btn ico" id="efZUp" title="图层上移">↑</button>
        <button type="button" class="ef-btn ico" id="efZDown" title="图层下移">↓</button>
        ${prim.source === 'free'
          ? `<button type="button" class="ef-btn ico" id="efDup" title="复制">⧉</button><button type="button" class="ef-btn ico danger" id="efDel" title="删除">✕</button>`
          : `<button type="button" class="ef-btn" id="efReset" title="恢复母版默认位置与样式">复位</button>`}`;

      row.querySelector('#efImgAiGen').addEventListener('click', () => hooks.onAiImage?.(prim));
      row.querySelector('#efImgReplace').addEventListener('click', () => hooks.onReplaceImage?.(prim));
      row.querySelector('#efImgMoveNext')?.addEventListener('click', () => {
        if (t11aIdx >= 0) hooks.onMoveT11aSlotNext?.(t11aIdx);
      });
      row.querySelector('#efImgDelSlot')?.addEventListener('click', () => {
        if (t11aIdx >= 0) hooks.onDeleteT11aSlot?.(t11aIdx);
      });
      row.querySelector('#efImgFit').addEventListener('click', () => {
        const nextFit = curFit === 'contain' ? 'cover' : 'contain';
        hooks.pushUndo?.();
        if (prim.source === 'free') refs.style.fit = nextFit;
        else refs.setStyle({ fit: nextFit });
        hooks.onMutateComplete?.(true);
      });
      row.querySelector('#efImgAdjBtn').addEventListener('click', () => { openPopName = openPopName === 'imgAdj' ? null : 'imgAdj'; renderFloatBar(slideEl); });
      row.querySelector('#efImgFrameBtn').addEventListener('click', () => { openPopName = openPopName === 'imgFrame' ? null : 'imgFrame'; renderFloatBar(slideEl); });
      row.querySelectorAll('input[data-if]').forEach((inp) => {
        inp.addEventListener('input', (e) => {
          const k = inp.dataset.if, v = Number(e.target.value);
          let nextFocal;
          if (prim.source === 'free') {
            nextFocal = { ...DEFAULT_IMAGE_ADJUST, ...(refs.item.focal || {}), [k]: v };
            refs.item.focal = nextFocal;
          } else if (prim.focalPath) {
            const cur = hooks.getByPath?.(refs.slide.data, prim.focalPath) || DEFAULT_IMAGE_ADJUST;
            nextFocal = { ...DEFAULT_IMAGE_ADJUST, ...cur, [k]: v };
            hooks.setByPath?.(refs.slide.data, prim.focalPath, nextFocal);
          }
          const lbl = row.querySelector(`[data-if-lbl="${k}"]`);
          if (lbl) lbl.textContent = k === 'zoom' ? `${v.toFixed(2)}x` : `${Math.round(v)}%`;
          // 实时直改 DOM 图片样式（InDesign 框内裁剪，拖动时 60fps 丝滑且不打断弹出窗）
          const imgNode = targetEl.tagName === 'IMG' ? targetEl : targetEl.querySelector('img');
          if (imgNode && nextFocal) {
            const fx = Math.max(0, Math.min(100, Number(nextFocal.x ?? 50)));
            const fy = Math.max(0, Math.min(100, Number(nextFocal.y ?? 50)));
            const fz = Math.max(0.3, Math.min(4.0, Number(nextFocal.zoom ?? 1)));
            imgNode.style.objectPosition = `${fx.toFixed(1)}% ${fy.toFixed(1)}%`;
            imgNode.style.transformOrigin = fz >= 1 ? `${fx.toFixed(1)}% ${fy.toFixed(1)}%` : '50% 50%';
            imgNode.style.transform = Math.abs(fz - 1) > 0.005 ? `scale(${fz.toFixed(3)})` : '';
            imgNode.style.opacity = nextFocal.opacity < 99.5 ? String((Math.max(0, Math.min(100, nextFocal.opacity)) / 100).toFixed(2)) : '';
            const sat = nextFocal.saturate ?? 100, br = nextFocal.brightness ?? 100, ct = nextFocal.contrast ?? 100;
            imgNode.style.filter = (Math.abs(sat - 100) > 0.5 || Math.abs(br - 100) > 0.5 || Math.abs(ct - 100) > 0.5)
              ? `brightness(${br}%) contrast(${ct}%) saturate(${sat}%)` : '';
          }
          hooks.onMutateComplete?.(false);
        });
      });
      row.querySelector('#efImgRadius')?.addEventListener('input', (e) => {
        const v = Number(e.target.value);
        if (prim.source === 'free') refs.style.radius = v;
        else refs.setStyle({ radius: v });
        targetEl.style.borderRadius = `${v}px`;
        hooks.onMutateComplete?.();
      });
      row.querySelector('#efImgRot')?.addEventListener('input', (e) => {
        const v = Number(e.target.value);
        if (prim.source === 'free') { refs.item.rot = v; targetEl.style.transform = v ? `rotate(${v}deg)` : ''; }
        else { const lay = refs.getLayout(); refs.setLayout({ rot: v }); targetEl.style.transform = `translate(${lay.dx || 0}px, ${lay.dy || 0}px) rotate(${v}deg)`; }
        hooks.onMutateComplete?.();
      });
      row.querySelector('#efImgBorder')?.addEventListener('click', () => {
        hooks.pushUndo?.();
        if (prim.source === 'free') refs.style.border = !refs.style.border;
        else refs.setStyle({ border: !st.border });
        hooks.onMutateComplete?.(true);
      });
    }

    if (!row.querySelector('#efBrush')) {
      const zBtn = row.querySelector('#efZUp');
      const brushBtn = document.createElement('button');
      brushBtn.type = 'button';
      brushBtn.className = `ef-btn${brushMode ? ' active' : ''}`;
      brushBtn.id = 'efBrush';
      brushBtn.title = '格式刷 (⌥⌘C 吸取 · 点击目标套用)';
      brushBtn.textContent = '格式刷';
      if (zBtn) zBtn.parentNode.insertBefore(brushBtn, zBtn);
      else row.appendChild(brushBtn);
    }
    row.querySelector('#efBrush')?.addEventListener('click', () => captureFormatBrush(prim));
    row.querySelector('#efZUp')?.addEventListener('click', () => {
      hooks.pushUndo?.();
      if (prim.source === 'free') refs.item.z = (refs.item.z || 80) + 5;
      else refs.setLayout({ z: (refs.getLayout().z || 25) + 5 });
      hooks.onMutateComplete?.(true);
    });
    row.querySelector('#efZDown')?.addEventListener('click', () => {
      hooks.pushUndo?.();
      if (prim.source === 'free') refs.item.z = Math.max(2, (refs.item.z || 80) - 5);
      else refs.setLayout({ z: Math.max(2, (refs.getLayout().z || 25) - 5) });
      hooks.onMutateComplete?.(true);
    });
    row.querySelector('#efDup')?.addEventListener('click', () => powerDuplicateSelected());
    row.querySelector('#efDel')?.addEventListener('click', () => { if (prim.source === 'free') { hooks.onDeleteFree?.(refs.item.id); clearSelection(); } });
    row.querySelector('#efReset')?.addEventListener('click', () => {
      if (prim.source !== 'template') return;
      hooks.pushUndo?.();
      delete refs.slide.data._elLayout?.[refs.key];
      delete refs.slide.data._elStyle?.[refs.key];
      hooks.onMutateComplete?.(true);
      hooks.showToast?.('已恢复该元素母版默认位置与样式');
    });

    bar.appendChild(row);
    bar.classList.add('open');
    attachLensToElement(bar);
    const openPop = bar.querySelector('.ef-pop.open');
    if (openPop) attachLensToElement(openPop);
    positionFloatBarForSelection();
  }

  function applySelection(slideEl, list, notify = true) {
    selectedList = list;
    isEditingText = false;
    isEditingImageCrop = false;
    openPopName = null;
    renderOverlayBox(slideEl);
    renderFloatBar(slideEl);
    if (notify) hooks.onSelectionChanged?.(selectedList.length === 1 ? selectedList[0] : null);
  }

  function toggleOrSelect(slideEl, sel, additive = false) {
    if (brushMode && formatBrush) {
      applyFormatBrushTo(slideEl, sel);
      return;
    }
    if (!additive) {
      const gid = getSelGroupId(sel);
      if (gid) {
        const members = findGroupMembers(slideEl, gid);
        if (members.length > 1) { applySelection(slideEl, members); return; }
      }
      applySelection(slideEl, [sel]);
      return;
    }
    const exists = selectedList.findIndex((x) => x.key === sel.key);
    const next = exists >= 0
      ? selectedList.filter((x) => x.key !== sel.key)
      : [...selectedList, sel];
    applySelection(slideEl, next);
  }

  // AutoCAD / Rhino 双模式画布框选（从左向右=蓝实线全包含；从右向左=绿虚线碰触即选）
  function bindMarqueeSelection(slideEl) {
    slideEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || hooks.isBlocked?.() || isEditingText) return;
      if (e.target.closest('.el-bbox, .el-handle, .t09-pin, .t09-v-handle, .t09-v-mid, .t10-minimap, .t11a-gutter, .ann-hit, .ann-tag')) return;
      // 如果直接点在可编辑文本/非底图图片上，交给单击选中处理（按住 Alt 时允许强行从元素上起手框选）
      const clickedItem = e.target.closest('[data-bind], .free-item');
      const clickedImg = e.target.closest('img[data-img-path]');
      const isNonBgImg = clickedImg && clickedImg.dataset.imgPath !== 'bg';
      if (!e.altKey && (clickedItem || isNonBgImg)) return;

      const sRect = slideEl.getBoundingClientRect();
      const scale = sRect.width / 1920 || 1;
      const sx = (e.clientX - sRect.left) / scale;
      const sy = (e.clientY - sRect.top) / scale;
      let marqueeEl = null;
      let tagEl = null;
      let dragging = false;
      let finalRect = null;
      let isCrossing = false;

      const onMove = (ev) => {
        const cx = (ev.clientX - sRect.left) / scale;
        const cy = (ev.clientY - sRect.top) / scale;
        if (!dragging && Math.hypot(cx - sx, cy - sy) < 6) return;
        if (!dragging) {
          dragging = true;
          marqueeEl = document.createElement('div');
          marqueeEl.className = 'el-marquee window';
          tagEl = document.createElement('span');
          tagEl.className = 'el-marquee-tag';
          marqueeEl.appendChild(tagEl);
          slideEl.appendChild(marqueeEl);
        }
        isCrossing = cx < sx; // 右→左 = 绿虚线碰选；左→右 = 蓝实线全包
        const x1 = Math.min(sx, cx), y1 = Math.min(sy, cy);
        const x2 = Math.max(sx, cx), y2 = Math.max(sy, cy);
        finalRect = { x1, y1, x2, y2 };
        marqueeEl.className = `el-marquee ${isCrossing ? 'crossing' : 'window'}`;
        marqueeEl.style.left = `${x1}px`;
        marqueeEl.style.top = `${y1}px`;
        marqueeEl.style.width = `${x2 - x1}px`;
        marqueeEl.style.height = `${y2 - y1}px`;
        tagEl.textContent = isCrossing ? '碰触框选' : '全包框选';
      };

      const onUp = (ev) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (marqueeEl) marqueeEl.remove();
        if (!dragging || !finalRect) return;
        suppressNextStageClick = true;
        setTimeout(() => { suppressNextStageClick = false; }, 60);

        const candidates = collectSelectableCandidates(slideEl);
        const hits = candidates.filter((cand) => {
          const b = getElementSlideBox(slideEl, cand.targetEl);
          const bx1 = b.x, by1 = b.y, bx2 = b.x + b.w, by2 = b.y + b.h;
          if (isCrossing) {
            // 碰触即选（任意重叠即命中）
            return bx1 <= finalRect.x2 && bx2 >= finalRect.x1 && by1 <= finalRect.y2 && by2 >= finalRect.y1;
          }
          // 全包含框选（左上→右下，元素必须完全落在选框内部）
          return bx1 >= finalRect.x1 && bx2 <= finalRect.x2 && by1 >= finalRect.y1 && by2 <= finalRect.y2;
        });

        if (ev.shiftKey) {
          const merged = [...selectedList];
          hits.forEach((h) => { if (!merged.some((m) => m.key === h.key)) merged.push(h); });
          applySelection(slideEl, merged);
        } else {
          applySelection(slideEl, hits);
        }
        if (hits.length) {
          hooks.showToast?.(`${isCrossing ? '碰触框选' : '全包框选'}已选中 ${hits.length} 个元素`, 1600);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  function bindToSlide(slideEl) {
    bindMarqueeSelection(slideEl);

    // 统一监听画布内任意 [contenteditable="true"] 进入/退出文字编辑，强制切换为 I 形文本光标并禁用外框误拖拽
    slideEl.addEventListener('focusin', (e) => {
      const ed = e.target?.closest?.('[contenteditable="true"]');
      if (!ed) return;
      isEditingText = true;
      slideEl.classList.add('is-text-editing-mode');
      ed.classList.add('is-text-editing');
      const bbox = slideEl.querySelector('.el-bbox');
      if (bbox) bbox.classList.add('is-editing');
    });
    slideEl.addEventListener('focusout', (e) => {
      const ed = e.target?.closest?.('[contenteditable="true"]');
      if (!ed) return;
      ed.classList.remove('is-text-editing');
      slideEl.classList.remove('is-text-editing-mode');
      isEditingText = false;
      const bbox = slideEl.querySelector('.el-bbox');
      if (bbox) bbox.classList.remove('is-editing');
    });

    slideEl.querySelectorAll('.free-item').forEach((node) => {
      const fid = node.dataset.freeId;
      const kind = node.dataset.freeKind === 'shape' ? 'shape' : (node.dataset.freeKind === 'image' ? 'image' : 'text');
      const sel = { kind, source: 'free', key: `free:${fid}`, freeId: fid, targetEl: node };
      node.addEventListener('click', (e) => {
        if (hooks.isBlocked?.() || isEditingText || node.isContentEditable) return;
        e.stopPropagation();
        toggleOrSelect(slideEl, sel, e.shiftKey);
      });
      if (kind === 'text') {
        node.addEventListener('dblclick', (e) => {
          if (hooks.isBlocked?.()) return;
          e.stopPropagation();
          applySelection(slideEl, [sel]);
          enterInlineTextEdit(slideEl, sel, e);
        });
      }
    });

    slideEl.querySelectorAll('[data-bind]').forEach((node) => {
      const bindKey = node.dataset.bind;
      const sel = { kind: 'text', source: 'template', key: `text:${bindKey}`, bindKey, targetEl: node };
      node.addEventListener('click', (e) => {
        if (hooks.isBlocked?.() || isEditingText || node.isContentEditable) return;
        e.stopPropagation();
        toggleOrSelect(slideEl, sel, e.shiftKey);
      });
      node.addEventListener('dblclick', (e) => {
        if (hooks.isBlocked?.()) return;
        e.stopPropagation();
        applySelection(slideEl, [sel]);
        enterInlineTextEdit(slideEl, sel, e);
      });
    });

    slideEl.querySelectorAll('img[data-img-path]').forEach((img) => {
      const imgPath = img.dataset.imgPath;
      if (imgPath === 'bg') return;
      const targetBox = img.closest(IMG_WRAP_SELECTOR) || img;
      const sel = { kind: 'image', source: 'template', key: `img:${imgPath}`, imgPath, focalPath: img.dataset.focalPath || null, targetEl: targetBox };
      img.addEventListener('click', (e) => {
        if (hooks.isBlocked?.(imgPath)) return;
        e.stopPropagation();
        toggleOrSelect(slideEl, sel, e.shiftKey);
      });
    });

    // 重绘后恢复已有选中集合
    if (selectedList.length) {
      const restored = [];
      selectedList.forEach((prev) => {
        let fresh = null;
        if (prev.source === 'free') fresh = slideEl.querySelector(`.free-item[data-free-id="${CSS.escape(prev.freeId)}"]`);
        else if (prev.kind === 'text' && prev.bindKey) fresh = slideEl.querySelector(`[data-bind="${CSS.escape(prev.bindKey)}"]`);
        else if (prev.kind === 'image' && prev.imgPath) {
          const im = slideEl.querySelector(`img[data-img-path="${CSS.escape(prev.imgPath)}"]`);
          fresh = im ? (im.closest(IMG_WRAP_SELECTOR) || im) : null;
        }
        if (fresh) restored.push({ ...prev, targetEl: fresh });
      });
      if (restored.length) {
        selectedList = restored;
        renderOverlayBox(slideEl);
        renderFloatBar(slideEl);
      } else {
        clearSelection(true);
      }
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || document.querySelector('.modal-backdrop.open, #aiImgPopover:not([hidden])')) return;
    if (!selectedList.length || isEditingText) return;
    if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    const step = e.shiftKey ? 10 : 1;
    const slideEl = document.querySelector('#deck .slide');
    if (!slideEl) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const dx = e.key === 'ArrowLeft' ? -step : (e.key === 'ArrowRight' ? step : 0);
      const dy = e.key === 'ArrowUp' ? -step : (e.key === 'ArrowDown' ? step : 0);
      hooks.pushUndo?.();
      moveSelectionBy(slideEl, dx, dy);
      hooks.onMutateComplete?.(true);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      const freeIds = selectedList.filter((s) => s.source === 'free').map((s) => s.freeId);
      if (freeIds.length) {
        e.preventDefault();
        freeIds.forEach((id) => hooks.onDeleteFree?.(id));
        clearSelection();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedList.length === 1 && selectedList[0].source === 'free') {
      e.preventDefault();
      powerDuplicateSelected();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
      e.preventDefault();
      if (e.shiftKey) ungroupCurrentSelection(slideEl);
      else groupCurrentSelection(slideEl);
    } else if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'c' && selectedList.length === 1) {
      e.preventDefault();
      captureFormatBrush(selectedList[0]);
    } else if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'v' && selectedList.length === 1 && formatBrush) {
      e.preventDefault();
      applyFormatBrushTo(slideEl, selectedList[0]);
    } else if ((e.ctrlKey || e.metaKey) && (e.key === ']' || e.key === '[')) {
      e.preventDefault();
      const up = e.key === ']';
      hooks.pushUndo?.();
      selectedList.forEach((sel) => {
        const refs = getDataRefsFor(sel);
        if (!refs) return;
        const delta = e.altKey ? (up ? 40 : -40) : (up ? 5 : -5);
        if (sel.source === 'free') refs.item.z = Math.max(2, (refs.item.z || 80) + delta);
        else refs.setLayout({ z: Math.max(2, (refs.getLayout().z || 25) + delta) });
      });
      hooks.onMutateComplete?.(true);
    } else if (e.key === 'Escape') {
      if (brushMode) {
        brushMode = false;
        document.body.classList.remove('is-format-brush');
        renderFloatBar(slideEl);
      } else if (isEditingImageCrop) {
        isEditingImageCrop = false;
        renderOverlayBox(slideEl);
      } else {
        clearSelection();
      }
    }
  });

  window.addEventListener('resize', () => {
    if (selectedList.length) positionFloatBarForSelection();
  });

  return {
    bindToSlide,
    clearSelection,
    shouldSuppressStageClick: () => suppressNextStageClick,
    selectFreeItem(slideEl, freeId) {
      const node = slideEl.querySelector(`.free-item[data-free-id="${CSS.escape(freeId)}"]`);
      if (!node) return;
      const kind = node.dataset.freeKind === 'shape' ? 'shape' : (node.dataset.freeKind === 'image' ? 'image' : 'text');
      applySelection(slideEl, [{ kind, source: 'free', key: `free:${freeId}`, freeId, targetEl: node }]);
    },
    selectByKey(slideEl, key) {
      if (!slideEl || !key) return;
      if (key.startsWith('free:')) {
        const fid = key.slice(5);
        const node = slideEl.querySelector(`.free-item[data-free-id="${CSS.escape(fid)}"]`);
        if (node) {
          const kind = node.dataset.freeKind === 'shape' ? 'shape' : (node.dataset.freeKind === 'image' ? 'image' : 'text');
          applySelection(slideEl, [{ kind, source: 'free', key, freeId: fid, targetEl: node }]);
        }
      } else if (key.startsWith('text:')) {
        const bindKey = key.slice(5);
        const node = slideEl.querySelector(`[data-bind="${CSS.escape(bindKey)}"]`);
        if (node) applySelection(slideEl, [{ kind: 'text', source: 'template', key, bindKey, targetEl: node }]);
      } else if (key.startsWith('img:')) {
        const imgPath = key.slice(4);
        const im = slideEl.querySelector(`img[data-img-path="${CSS.escape(imgPath)}"]`);
        const targetEl = im ? (im.closest(IMG_WRAP_SELECTOR) || im) : null;
        if (targetEl) applySelection(slideEl, [{ kind: 'image', source: 'template', key, imgPath, focalPath: im.dataset.focalPath || null, targetEl }]);
      }
    },
    captureFormatBrush: () => { if (selectedList.length === 1) return captureFormatBrush(selectedList[0]); return false; },
    getSelection: () => selectedList,
    reposition: () => { if (selectedList.length) positionFloatBarForSelection(); },
  };
}

function rgbToHex(rgb) {
  const m = String(rgb || '').match(/\d+/g);
  if (!m || m.length < 3) return '';
  return '#' + m.slice(0, 3).map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')).join('').toUpperCase();
}
