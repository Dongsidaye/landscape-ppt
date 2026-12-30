import { bindLegacyScale } from './deck-model.mjs';
import { initWorkspaceTools, displayTitle } from './workspace-ui.js';
import { deliverySnapshot, downloadProject, downloadWeb } from './delivery.js';
import { protectedRefs, startDocument, scheduleAutoSave, flushSave, discardAndReload, overwriteConfirmed, keepConflictCopy } from './document-session.js';
import { ARCHETYPE_CATALOG, T09_VECTOR_PRESETS, DRAW_STYLE_TEMPLATES, DEFAULT_IMAGE_ADJUST, T01_COVER_LAYOUTS, T08_AUDIENCE_PRESETS, createSlideTemplate } from './presets.js';
import { renderSlideElement, syncDistributedIn, applyDistChars, applyFontScalesIn, ensureT09ClosedLoop, resolveT09VectorStyle, resolveEffectiveBgFocal, getT11aTrackSpec } from './renderer.js';
import { uid, archiveOldImage, syncGlobalMasterplan, runPreflightAudit, bindAnnotationInteractions } from './features.js';
import { initAiDock } from './ai-dock.js';
import { STUDIO_BRAND_LOGO, iconHtml } from './icons.js';
import { initGlassEffects, syncAllGlassGliders } from './glass-fx.js';
import { initOpticalLensEngine, syncOpticalLenses, setGlassMaterial, getGlassEngineInfo, scheduleAdaptiveToneCheck } from './optical-lens.js';
import { initGlassSelects, closeGlassSelectMenu } from './glass-select.js';
import { initFolderIngest } from './folder-ingest.js';
import { initSlotImageGen, openSlotImage } from './slot-image-gen.js';
import { createCanvasEditorController } from './canvas-editor.js';
import { initFileVersionCenter } from './file-version-ui.js';
import { initPresenterMode } from './presenter.js';
import { initSpeakerNotesAndPdf } from './speaker-notes.js';
import { initRevisionHub } from './revision-hub.js';
import { initDeckHygiene } from './deck-hygiene.js';
import { initProjectHub } from './project-hub.js';
import { initPlanScaleTools } from './plan-scale-ui.js';
import { initVariablesAndConsistency } from './variables-ui.js';
import { initLinksManager } from './links-manager.js';
import { initAssetLibrary } from './asset-library.js';
import { initCadOverlay } from './cad-overlay.js';
import { initMotionPrism } from './motion-prism.js';
import { initProTools } from './pro-tools.js';

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function hydrateStudioIcons(root = document) {
  const logoMount = document.getElementById('studioLogoMount');
  if (logoMount && !logoMount.firstElementChild) {
    logoMount.innerHTML = STUDIO_BRAND_LOGO;
  }
  root.querySelectorAll('[data-ico]').forEach((el) => {
    if (el.querySelector(':scope > svg.lg-ico')) return;
    const svg = iconHtml(el.dataset.ico);
    if (svg) el.insertAdjacentHTML('afterbegin', svg);
  });
}

const deckEl = document.getElementById('deck');
const scaler = document.getElementById('slideScaler');
const stageViewport = document.querySelector('.stage-viewport');
const thumbList = document.getElementById('thumbList');
const inspTitle = document.getElementById('inspTitle');
const inspBody = document.getElementById('inspBody');
const slideCounter = document.getElementById('slideCounter');
const metaCode = document.getElementById('metaCode');
const metaName = document.getElementById('metaName');
const themeSelect = document.getElementById('themeSelect');
const globalBgSelect = document.getElementById('globalBgSelect');
const exportMenu = document.getElementById('exportMenu');
const toastEl = document.getElementById('qaToast');

// Modals & Bars
const addModal = document.getElementById('addModal');
const addModalGrid = document.getElementById('addModalGrid');
const savedSlidesPane = document.getElementById('savedSlidesPane');
const savedSlidesCount = document.getElementById('savedSlidesCount');
const tabStdArchetypes = document.getElementById('tabStdArchetypes');
const tabSavedSlides = document.getElementById('tabSavedSlides');

const pptxImportModal = document.getElementById('pptxImportModal');
const pptxImportList = document.getElementById('pptxImportList');
const impStatusText = document.getElementById('impStatusText');
const impSelCount = document.getElementById('impSelCount');
const btnCommitPptxImport = document.getElementById('btnCommitPptxImport');
const btnImpSelectAll = document.getElementById('btnImpSelectAll');
const importModeSelect = document.getElementById('importModeSelect');

const preflightModal = document.getElementById('preflightModal');
const preflightSummary = document.getElementById('preflightSummary');
const preflightList = document.getElementById('preflightList');

const gridOverviewModal = document.getElementById('gridOverviewModal');
const gridOverviewBody = document.getElementById('gridOverviewBody');

const annBar = document.getElementById('annBar');
const btnAnnotate = document.getElementById('btnAnnotate');

const stageZoomSelect = document.getElementById('stageZoomSelect');
const stageZoomPct = document.getElementById('stageZoomPct');
const btnZoomIn = document.getElementById('btnZoomIn');
const btnZoomOut = document.getElementById('btnZoomOut');
const btnZoomFit = document.getElementById('btnZoomFit');

// Hidden File Inputs
const singleImgUpload = document.getElementById('singleImgUpload');
const freeImgUpload = document.getElementById('freeImgUpload');
const btnAddFreeText = document.getElementById('btnAddFreeText');
const btnAddFreeImg = document.getElementById('btnAddFreeImg');
let pendingFreeImgReplaceId = null;
const multiRenderUpload = document.getElementById('multiRenderUpload');
const t11aBatchUpload = document.getElementById('t11aBatchUpload');
const globalBgUpload = document.getElementById('globalBgUpload');
const masterplanUpload = document.getElementById('masterplanUpload');
const logoUpload = document.getElementById('logoUpload');
const excelUpload = document.getElementById('excelUpload');
const pptxImportUpload = document.getElementById('pptxImportUpload');

let deck = null;
let library = { covers: [], logos: [], plants: {}, specs: {}, savedSlides: [] };
let currentIdx = 0;
let selectedImgPath = null;
let selectedFocalPath = null;
let selectedTextBind = null;

// T09 闭环交互状态
let t09Interact = 'select'; // none | pin | select | draw
let t09ActiveLegendId = null;
let t09SelectedVecId = null;
let draftVector = null;

// 轻量「修改圈注层」状态
let annTool = 'none'; // none | select | rect | ellipse | callout
let annColor = '#FF3B30';
let selectedAnnId = null;

// 章节折叠状态（按 T03 slide.id 记录）
const collapsedChapters = new Set();

// 旧 PPTX 导入会话状态
let impSession = { token: null, slides: [], selected: new Set() };

// T10 & 其他交互状态
let t10Interact = 'pan';
let excelTargetKey = 'summaryRows';
let dragSlideIdx = null;

let toastTimer = null;

// 中央舞台缩放与平移状态
let stageZoomMode = 'fit';
let stageZoom = 1.0;
let stagePanX = 0;
let stagePanY = 0;
let spaceDown = false;
let aiDockCtrl = null;

// Undo / Redo Stack
const undoStack = [];
const redoStack = [];
const MAX_HISTORY = 40;

function showToast(msg, ms = 2500) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function cloneObj(o) { return JSON.parse(JSON.stringify(o)); }

function getByPath(obj, p) {
  return p.split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}

function setByPath(obj, p, val) {
  const parts = p.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] == null) cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = val;
}

function pushUndoSnapshot() {
  if (!deck) return;
  undoStack.push(JSON.stringify(deck));
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
}

function updateUndoButtons() {
  document.getElementById('btnUndo').disabled = undoStack.length === 0;
  document.getElementById('btnRedo').disabled = redoStack.length === 0;
}

let speakerNotesCtrl = null;
let revisionHubCtrl = null;
let deckHygieneCtrl = null;
let planScaleCtrl = null;
let variablesCtrl = null;
let linksManagerCtrl = null;
let assetLibraryCtrl = null;
let cadOverlayCtrl = null;
let proToolsCtrl = null;
let fileVersionCtrl = null;
let lastAnimatedSlideIdx = -1;

function commitChange(fn, { rerenderAll = false, syncToc = false } = {}) {
  pushUndoSnapshot();
  fn();
  if (syncToc) syncTocFromChapters();
  scheduleAutoSave();
  if (rerenderAll) renderAll();
  else renderActiveAndThumb();
}

function syncTocFromChapters() {
  const chapters = deck.slides.filter((s) => s.type === 'T03' && !s.hidden);
  if (!chapters.length) return;
  const tocSlides = deck.slides.filter((s) => s.type === 'T02' && s.data?.autoSyncChapters);
  if (!tocSlides.length) return;
  const cnNums = ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾'];
  tocSlides.forEach((toc) => {
    toc.data.items = chapters.map((ch, idx) => ({
      num: ch.data.badge || cnNums[idx] || String(idx + 1),
      name: ch.data.titleZh || `第${idx + 1}章`,
      en: (ch.data.subtitleEn || 'SECTION').slice(0, 26),
    }));
  });
}

async function uploadImageFile(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const rd = new FileReader();
    rd.onload = () => resolve(rd.result);
    rd.onerror = reject;
    rd.readAsDataURL(file);
  });
  const res = await fetch('api/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, dataUrl }),
  });
  const j = await res.json();
  if (!res.ok || !j.ok) throw new Error(j.error || '上传失败');
  setTimeout(() => linksManagerCtrl?.refresh?.(), 80);
  return j;
}

// ---------- 中央舞台等比缩放 & 平移控制 ----------
function getFitScale() {
  const immersive = document.body.classList.contains('immersive');
  const padX = immersive ? 0 : 28;
  const padY = immersive ? 0 : 120;
  const rect = stageViewport.getBoundingClientRect();
  return Math.min(Math.max(240, rect.width - padX * 2) / 1920, Math.max(160, rect.height - padY) / 1080);
}

function applyStageTransform() {
  stageViewport.scrollLeft = 0;
  stageViewport.scrollTop = 0;
  const fit = getFitScale();
  const eff = stageZoomMode === 'fit' ? fit : stageZoom;
  if (stageZoomMode === 'fit') { stagePanX = 0; stagePanY = 0; }
  scaler.style.transform = `translate(${stagePanX.toFixed(1)}px, ${stagePanY.toFixed(1)}px) scale(${eff.toFixed(5)})`;
  if (typeof canvasEditor !== 'undefined' && canvasEditor) requestAnimationFrame(() => canvasEditor.reposition());

  const pct = Math.round(eff * 100);
  if (stageZoomPct) stageZoomPct.textContent = `${pct}%`;
  if (stageZoomSelect) {
    if (stageZoomMode === 'fit') {
      stageZoomSelect.value = 'fit';
    } else {
      const match = ['0.5', '0.75', '1', '1.25', '1.5', '2'].find((v) => Math.abs(Number(v) - stageZoom) < 0.015);
      stageZoomSelect.value = match || 'fit';
    }
  }
  scheduleAdaptiveToneCheck();
}

function fitSlide() { applyStageTransform(); }

function setStageZoomManual(nextScale, pivotClientX = null, pivotClientY = null) {
  const prevEff = stageZoomMode === 'fit' ? getFitScale() : stageZoom;
  const clamped = Math.max(0.25, Math.min(3.0, Math.round(nextScale * 100) / 100));
  if (pivotClientX !== null && pivotClientY !== null) {
    const rect = stageViewport.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = pivotClientX - cx - stagePanX;
    const dy = pivotClientY - cy - stagePanY;
    const ratio = clamped / Math.max(0.05, prevEff);
    stagePanX += dx * (1 - ratio);
    stagePanY += dy * (1 - ratio);
  }
  stageZoomMode = 'manual';
  stageZoom = clamped;
  applyStageTransform();
}

function resetStageZoom() {
  stageZoomMode = 'fit';
  stagePanX = 0;
  stagePanY = 0;
  applyStageTransform();
}

btnZoomIn?.addEventListener('click', () => {
  const cur = stageZoomMode === 'fit' ? getFitScale() : stageZoom;
  setStageZoomManual(cur * 1.2);
});
btnZoomOut?.addEventListener('click', () => {
  const cur = stageZoomMode === 'fit' ? getFitScale() : stageZoom;
  setStageZoomManual(cur / 1.2);
});
btnZoomFit?.addEventListener('click', resetStageZoom);
stageZoomSelect?.addEventListener('change', (e) => {
  if (e.target.value === 'fit') resetStageZoom();
  else { stagePanX = 0; stagePanY = 0; setStageZoomManual(Number(e.target.value)); }
});

stageViewport.addEventListener('scroll', () => {
  if (stageViewport.scrollLeft !== 0) stageViewport.scrollLeft = 0;
  if (stageViewport.scrollTop !== 0) stageViewport.scrollTop = 0;
});

stageViewport.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  const cur = stageZoomMode === 'fit' ? getFitScale() : stageZoom;
  const factor = e.deltaY < 0 ? 1.12 : (1 / 1.12);
  setStageZoomManual(cur * factor, e.clientX, e.clientY);
}, { passive: false });

stageViewport.addEventListener('mousedown', (e) => {
  const wantPan = (e.button === 1) || (e.button === 0 && spaceDown);
  if (!wantPan) return;
  e.preventDefault(); e.stopPropagation();
  if (stageZoomMode === 'fit') { stageZoom = getFitScale(); stageZoomMode = 'manual'; }
  stageViewport.classList.add('is-panning');
  const startX = e.clientX, startY = e.clientY;
  const origPanX = stagePanX, origPanY = stagePanY;
  const onMove = (ev) => {
    stagePanX = origPanX + (ev.clientX - startX);
    stagePanY = origPanY + (ev.clientY - startY);
    applyStageTransform();
  };
  const onUp = () => {
    stageViewport.classList.remove('is-panning');
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
});

// ---------- T09 辅助 ----------
function syncT09ActiveLegend(slide) {
  if (!slide || slide.type !== 'T09' || slide.data?.mode === 'plan') return null;
  ensureT09ClosedLoop(slide.data);
  const list = slide.data.legendLines || [];
  let cur = list.find((l) => l.id === t09ActiveLegendId);
  if (!cur) {
    cur = list.find((l) => l.visible !== false) || list[0] || null;
    t09ActiveLegendId = cur ? cur.id : null;
  }
  return cur;
}

function getOrCreateActiveLegend(slide) {
  ensureT09ClosedLoop(slide.data);
  let lg = syncT09ActiveLegend(slide);
  if (!lg) {
    const tpl = DRAW_STYLE_TEMPLATES[0];
    lg = { id: uid('lg'), ...tpl, visible: true, label: '新增分析动线' };
    slide.data.legendLines.push(lg);
    t09ActiveLegendId = lg.id;
  }
  if (lg.visible === false) lg.visible = true;
  return lg;
}

// ---------- 文本溢出轻量视觉提示 ----------
function highlightTextOverflowsIn(root) {
  if (!root) return;
  root.querySelectorAll('.t05b-q, .t05b-a, .t06-note, .t10-note-body, .t05a-col-left, .t05a-col-right').forEach((n) => {
    const over = (n.scrollHeight > n.clientHeight + 4 && n.clientHeight > 12);
    n.classList.toggle('text-overflow-warn', over);
  });
}

// ---------- 渲染主舞台 + 单页交互绑定 ----------
function renderActiveSlide() {
  const slide = deck.slides[currentIdx];
  if (!slide) return;
  if (slide.type === 'T09' && slide.data?.mode !== 'plan') {
    syncT09ActiveLegend(slide);
    if (t09Interact === 'none' || t09Interact === 'pin') t09Interact = 'select';
  }
  deckEl.innerHTML = '';
  const el = renderSlideElement(slide, deck, {
    active: true,
    isThumb: false,
    idPrefix: 'main-',
    selectedImgPath,
    t09Interact,
    t09SelectedVecId,
    t09ActiveLegendId,
    t10Interact,
    draftVector,
    annTool,
    selectedAnnId,
  });
  deckEl.appendChild(el);
  if (lastAnimatedSlideIdx !== currentIdx) {
    el.classList.add('mp-enter');
    lastAnimatedSlideIdx = currentIdx;
  }
  applyFontScalesIn(el, slide);
  syncDistributedIn(el);
  linksManagerCtrl?.decorateSlideDom?.(el, { isEdit: false });
  highlightTextOverflowsIn(el);
  bindSlideInteractions(el, slide);
  linksManagerCtrl?.decorateSlideDom?.(el, { isEdit: !document.body.classList.contains('immersive') });
  if (!document.body.classList.contains('immersive')) proToolsCtrl?.renderGuidesIn?.(el);

  const info = ARCHETYPE_CATALOG.find((a) => a.type === slide.type);
  slideCounter.textContent = `${String(currentIdx + 1).padStart(2, '0')} / ${String(deck.slides.length).padStart(2, '0')}`;
  metaCode.textContent = slide.type;
  metaName.textContent = info ? `${info.name} (${info.en})` : slide.type;
}

function bindSlideInteractions(slideEl, slide) {
  // 0. 轻量「修改圈注层」交互优先
  bindAnnotationInteractions(slideEl, slide, {
    annTool,
    annColor,
    getSpaceDown: () => spaceDown,
    onSelectAnn: (id, switchToSelect = false) => {
      selectedAnnId = id;
      if (switchToSelect) setAnnTool('select');
      else { renderActiveSlide(); renderInspector(); }
    },
    onCommit: (fn) => commitChange(fn),
    onPushUndo: pushUndoSnapshot,
    onRenderActive: () => { renderActiveSlide(); refreshThumb(currentIdx); },
    onAutoSave: () => { scheduleAutoSave(); refreshThumb(currentIdx); renderInspector(); },
  });

  // 1. 文本点击记录字号微调槽位 + 双击即时编辑 + 失焦落盘
  slideEl.querySelectorAll('[data-bind], [data-bind-meta], [data-cell]').forEach((node) => {
    if (node.dataset.bind) {
      node.addEventListener('click', () => {
        if (annTool !== 'none' || document.body.classList.contains('immersive')) return;
        if (selectedTextBind !== node.dataset.bind) {
          selectedTextBind = node.dataset.bind;
          renderInspector();
        }
      });
    }
    // [data-bind] 双击编辑统一交给 canvasEditor.enterInlineTextEdit（自动隐藏移动外框并切为 I 形文字选择光标）
    if (!node.dataset.bind) {
      node.addEventListener('dblclick', (e) => {
        if (document.body.classList.contains('immersive') || annTool !== 'none') return;
        e.stopPropagation();
        if (node.dataset.cell) {
          const [tk, r, c] = node.dataset.cell.split(':');
          const rawCell = slide.data[tk]?.[Number(r)]?.[Number(c)];
          if (typeof rawCell === 'string' && rawCell.includes('{{')) node.textContent = rawCell;
        }
        node.contentEditable = 'true';
        node.classList.add('is-text-editing');
        node.style.outline = '1.5px dashed #F9D177';
        node.focus();
      });
      node.addEventListener('blur', () => {
        if (node.contentEditable !== 'true') return;
        node.contentEditable = 'false';
        node.classList.remove('is-text-editing');
        node.style.outline = '';
        const val = node.textContent.trim();
        pushUndoSnapshot();
        if (node.dataset.bindMeta) deck.meta[node.dataset.bindMeta] = val;
        else if (node.dataset.cell) {
          const [tk, r, c] = node.dataset.cell.split(':');
          if (slide.data[tk] && slide.data[tk][Number(r)]) slide.data[tk][Number(r)][Number(c)] = val;
        }
        if (val.includes('{{')) {
          scheduleAutoSave();
          renderActiveAndThumb();
          return;
        }
        if (node.classList.contains('dist-chars')) applyDistChars(node);
        highlightTextOverflowsIn(slideEl);
        scheduleAutoSave();
        refreshThumb(currentIdx);
        if (slide.type === 'T09') renderInspector();
      });
    }
  });

  // 2. 单击选中图片 + 桌面图片直接拖入任意图框替换！
  slideEl.querySelectorAll('[data-img-path]').forEach((img) => {
    const imgPath = img.dataset.imgPath;
    const slotLabel = img.dataset.slotLabel || imgPath;
    const isPlaceholder = img.tagName !== 'IMG';

    img.addEventListener('click', (e) => {
      if (document.body.classList.contains('immersive') || spaceDown || annTool !== 'none') return;
      if (slide.type === 'T09' && (slide.data.mode !== 'plan' || t09Interact !== 'none')) return;
      if (slide.type === 'T10' && imgPath === 'minimapImg') return;
      e.stopPropagation();
      selectedImgPath = imgPath;
      selectedFocalPath = img.dataset.focalPath || (imgPath === 'tableImg' ? 'tableFocal' : null);
      if (isPlaceholder) {
        singleImgUpload.value = '';
        singleImgUpload.click();
        return;
      }
      slideEl.querySelectorAll('img.img-selected').forEach((n) => n.classList.remove('img-selected'));
      img.classList.add('img-selected');
      renderInspector();
    });

    // 桌面拖图直换（零弹窗！）
    img.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault(); e.stopPropagation();
        img.classList.add('drop-target-hover');
      }
    });
    img.addEventListener('dragleave', () => img.classList.remove('drop-target-hover'));
    img.addEventListener('drop', async (e) => {
      img.classList.remove('drop-target-hover');
      const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault(); e.stopPropagation();
      try {
        showToast(`正在上传替换「${slotLabel}」...`, 2000);
        const uploaded = await uploadImageFile(files[0]);
        commitChange(() => {
          const prev = getByPath(slide.data, imgPath);
          if (prev) archiveOldImage(deck, prev, slide.type, `${slide.data?.titleZh || slide.type} · ${slotLabel}`);
          setByPath(slide.data, imgPath, uploaded.src);
          if (slide.type === 'T09' && imgPath === 'planImg') slide.data.useGlobalPlan = false;
          if (slide.type === 'T10' && imgPath === 'minimapImg') slide.data.useGlobalMinimap = false;
          if (slide.type === 'T14' && imgPath === 'tableImg') slide.data.rightMode = 'table-image';
        });
        showToast(`已拖入替换「${slotLabel}」（旧图已自动留存历史库）`, 2600);
      } catch (err) {
        showToast(`拖入替换失败：${err.message}`);
      }
    });
  });

  if (slide.type === 'T09' && annTool === 'none') bindT09Interactions(slideEl, slide);
  if (slide.type === 'T10' && annTool === 'none') bindT10Interactions(slideEl, slide);
  if (slide.type === 'T11A' && annTool === 'none') {
    bindT11aGutters(slideEl, slide);
    bindT11aEmptySlots(slideEl, slide);
  }
  canvasEditor.bindToSlide(slideEl, slide);
}

function padT11aItems(slide, count) {
  slide.data.items = slide.data.items || [];
  while (slide.data.items.length < count) {
    slide.data.items.push({ img: '', label: '', focal: { x: 50, y: 50, zoom: 1 } });
  }
}

function bindT11aEmptySlots(slideEl, slide) {
  slideEl.querySelectorAll('.t11a-tile.is-empty[data-empty-slot]').forEach((tile) => {
    const slotPath = tile.dataset.emptySlot;
    const tIdx = Number(tile.dataset.tileIdx || 0);
    tile.addEventListener('click', (e) => {
      e.stopPropagation();
      padT11aItems(slide, tIdx + 1);
      selectedImgPath = slotPath;
      selectedFocalPath = `items.${tIdx}.focal`;
      singleImgUpload.value = '';
      singleImgUpload.click();
    });
    tile.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        e.stopPropagation();
        tile.classList.add('drop-target-hover');
      }
    });
    tile.addEventListener('dragleave', () => tile.classList.remove('drop-target-hover'));
    tile.addEventListener('drop', async (e) => {
      tile.classList.remove('drop-target-hover');
      const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault(); e.stopPropagation();
      try {
        showToast(`正在上传图片至槽位 ${tIdx + 1}...`, 1800);
        const uploaded = await uploadImageFile(files[0]);
        commitChange(() => {
          padT11aItems(slide, tIdx + 1);
          slide.data.items[tIdx].img = uploaded.src;
          slide.data.items[tIdx].focal = { ...DEFAULT_IMAGE_ADJUST };
        });
        showToast(`已添加图片到拼板槽位 ${tIdx + 1}`, 2200);
      } catch (err) {
        showToast(`上传失败：${err.message}`);
      }
    });
  });
}

// ---------- T11A 拼板核心交互：画布分栏线直拖调比（含四宫格左右独立分缝）+ 删图自动重排 + 拖拽换位 + 跨页移图 ----------
function bindT11aGutters(slideEl, slide) {
  const wrap = slideEl.querySelector('.t11a-board-wrap');
  const board = wrap?.querySelector('.t11a-board');
  if (!wrap || !board) return;

  wrap.querySelectorAll('.t11a-gutter').forEach((gutter) => {
    gutter.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || spaceDown || annTool !== 'none') return;
      e.preventDefault();
      e.stopPropagation();

      const axis = gutter.dataset.gutterAxis; // 'col' | 'row' | 'colrow'
      const idx = Number(gutter.dataset.gutterIdx || 0);
      const colIdx = Number(gutter.dataset.gutterCol || 0);
      const count = Math.max(1, Math.min(8, slide.data.count || (slide.data.items || []).length || 1));
      const spec = getT11aTrackSpec(count, slide.data.layout || '', slide.data.gridCols, slide.data.gridRows, slide.data.colRows);
      const tracks = axis === 'col'
        ? [...spec.cols]
        : (axis === 'colrow' ? [...spec.colRows[colIdx]] : [...spec.rows]);
      if (idx < 0 || idx >= tracks.length - 1) return;

      const startTracks = [...tracks];
      const pairSum = startTracks[idx] + startTracks[idx + 1];
      const minPct = Math.min(18, pairSum * 0.3);
      const rect = board.getBoundingClientRect();
      const totalPx = axis === 'col' ? rect.width : rect.height;
      const startClient = axis === 'col' ? e.clientX : e.clientY;
      if (totalPx < 20) return;

      pushUndoSnapshot();
      gutter.classList.add('is-dragging');
      document.body.style.cursor = axis === 'col' ? 'col-resize' : 'row-resize';

      const tip = document.createElement('div');
      tip.className = 't11a-gutter-tip';
      wrap.appendChild(tip);

      const updateLive = (nextTracks) => {
        if (axis === 'col') {
          board.style.gridTemplateColumns = nextTracks.map((v) => `${v.toFixed(2)}fr`).join(' ');
          let acc = 0;
          wrap.querySelectorAll('.t11a-gutter.is-v').forEach((gEl, gi) => {
            acc += nextTracks[gi];
            gEl.style.left = `${acc.toFixed(2)}%`;
          });
          if (spec.isIndependentColGrid) {
            const gL = wrap.querySelector('.t11a-gutter[data-gutter-col="0"]');
            const gR = wrap.querySelector('.t11a-gutter[data-gutter-col="1"]');
            if (gL) { gL.style.left = '0%'; gL.style.width = `${nextTracks[0].toFixed(2)}%`; }
            if (gR) { gR.style.left = `${nextTracks[0].toFixed(2)}%`; gR.style.width = `${nextTracks[1].toFixed(2)}%`; }
          } else {
            const updatedSpec = getT11aTrackSpec(count, slide.data.layout || '', nextTracks, slide.data.gridRows, slide.data.colRows);
            wrap.querySelectorAll('.t11a-gutter.is-h').forEach((gEl) => {
              gEl.style.left = `${updatedSpec.hSpan[0].toFixed(2)}%`;
              gEl.style.width = `${updatedSpec.hSpan[1].toFixed(2)}%`;
            });
          }
        } else if (axis === 'colrow') {
          const stackEl = board.querySelector(`.t11a-col-stack[data-col-idx="${colIdx}"]`);
          if (stackEl) stackEl.style.gridTemplateRows = nextTracks.map((v) => `minmax(0,${v.toFixed(2)}fr)`).join(' ');
          gutter.style.top = `${nextTracks[0].toFixed(2)}%`;
        } else {
          board.style.gridTemplateRows = nextTracks.map((v) => `minmax(0,${v.toFixed(2)}fr)`).join(' ');
          let acc = 0;
          wrap.querySelectorAll('.t11a-gutter.is-h').forEach((gEl, gi) => {
            acc += nextTracks[gi];
            gEl.style.top = `${acc.toFixed(2)}%`;
          });
        }
        const aPct = Math.round(nextTracks[idx]);
        const bPct = Math.round(nextTracks[idx + 1]);
        tip.textContent = axis === 'colrow'
          ? `${colIdx === 0 ? '左栏' : '右栏'} ${aPct}% : ${bPct}%`
          : `${aPct}% : ${bPct}%`;
        if (axis === 'col') {
          const cum = nextTracks.slice(0, idx + 1).reduce((a, b) => a + b, 0);
          tip.style.left = `${cum.toFixed(2)}%`;
          tip.style.top = '50%';
        } else if (axis === 'colrow') {
          tip.style.top = `${nextTracks[0].toFixed(2)}%`;
          const leftMid = colIdx === 0 ? spec.cols[0] / 2 : (spec.cols[0] + spec.cols[1] / 2);
          tip.style.left = `${leftMid.toFixed(2)}%`;
        } else {
          const cum = nextTracks.slice(0, idx + 1).reduce((a, b) => a + b, 0);
          tip.style.top = `${cum.toFixed(2)}%`;
          const updatedSpec = getT11aTrackSpec(count, slide.data.layout || '', slide.data.gridCols, nextTracks, slide.data.colRows);
          tip.style.left = `${(updatedSpec.hSpan[0] + updatedSpec.hSpan[1] / 2).toFixed(2)}%`;
        }
      };

      let latest = [...startTracks];
      updateLive(latest);

      const onMove = (ev) => {
        const deltaPx = (axis === 'col' ? ev.clientX : ev.clientY) - startClient;
        const deltaPct = (deltaPx / totalPx) * 100;
        let a = Math.max(minPct, Math.min(pairSum - minPct, startTracks[idx] + deltaPct));
        let b = pairSum - a;
        // 吸附 50% 中点；四宫格独立分缝时亦柔和吸附对侧分缝高度
        if (Math.abs(a - pairSum / 2) < 1.2) { a = pairSum / 2; b = pairSum / 2; }
        else if (axis === 'colrow') {
          const siblingTop = spec.colRows[colIdx === 0 ? 1 : 0]?.[0];
          if (siblingTop != null && Math.abs(a - siblingTop) < 1.3) { a = siblingTop; b = pairSum - a; }
        }
        latest = [...startTracks];
        latest[idx] = Number(a.toFixed(2));
        latest[idx + 1] = Number(b.toFixed(2));
        updateLive(latest);
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        gutter.classList.remove('is-dragging');
        document.body.style.cursor = '';
        tip.remove();
        if (axis === 'col') slide.data.gridCols = latest;
        else if (axis === 'colrow') {
          const curCR = spec.colRows.map((arr) => [...arr]);
          curCR[colIdx] = latest;
          slide.data.colRows = curCR;
        } else slide.data.gridRows = latest;
        canvasEditor.clearSelection(true);
        renderInspector();
        refreshThumb(currentIdx);
        scheduleAutoSave();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  });
}

function swapT11aSlots(fromIdx, toIdx) {
  const slide = deck?.slides?.[currentIdx];
  if (!slide || slide.type !== 'T11A') return;
  const items = slide.data.items || [];
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= items.length || toIdx >= items.length) return;
  commitChange(() => {
    const tmp = items[fromIdx];
    items[fromIdx] = items[toIdx];
    items[toIdx] = tmp;
  });
  showToast(`已调换拼板图 ${fromIdx + 1} ↔ 图 ${toIdx + 1}`, 1800);
}

function deleteT11aSlot(tileIdx) {
  const slide = deck?.slides?.[currentIdx];
  if (!slide || slide.type !== 'T11A') return;
  const items = slide.data.items || [];
  if (tileIdx < 0 || tileIdx >= items.length) return;
  if (items.length <= 1) {
    showToast('当前拼板仅剩 1 张图，无法继续删除', 2000);
    return;
  }
  const nextCount = items.length - 1;
  commitChange(() => {
    items.splice(tileIdx, 1);
    slide.data.count = nextCount;
    delete slide.data.layout;
    delete slide.data.gridCols;
    delete slide.data.gridRows;
    delete slide.data.colRows;
    selectedImgPath = null;
    selectedFocalPath = null;
  });
  canvasEditor.clearSelection(true);
  showToast(`已删除第 ${tileIdx + 1} 张图，自动智能重排为 ${nextCount} 图版式`, 2200);
}

function moveT11aSlotToAdjacentSlide(tileIdx, dir = 1) {
  const slide = deck?.slides?.[currentIdx];
  if (!slide || slide.type !== 'T11A') return;
  const items = slide.data.items || [];
  if (tileIdx < 0 || tileIdx >= items.length) return;
  if (items.length <= 1) {
    showToast('当前拼板仅剩 1 张图，无法移走最后一张', 2000);
    return;
  }

  let toastMsg = '';
  commitChange(() => {
    const [moved] = items.splice(tileIdx, 1);
    slide.data.count = Math.max(1, items.length);
    delete slide.data.layout;
    delete slide.data.gridCols;
    delete slide.data.gridRows;
    delete slide.data.colRows;

    const targetIdx = currentIdx + dir;
    const targetSlide = deck.slides[targetIdx];
    if (targetSlide && targetSlide.type === 'T11A' && (targetSlide.data.items || []).length < 8) {
      targetSlide.data.items = targetSlide.data.items || [];
      if (dir > 0) targetSlide.data.items.push(moved);
      else targetSlide.data.items.push(moved);
      targetSlide.data.count = targetSlide.data.items.length;
      delete targetSlide.data.layout;
      delete targetSlide.data.gridCols;
      delete targetSlide.data.gridRows;
      delete targetSlide.data.colRows;
      toastMsg = `已将图 ${tileIdx + 1} 移至第 ${targetIdx + 1} 页（现为 ${targetSlide.data.count} 图），本页重排为 ${slide.data.count} 图`;
    } else if (dir > 0) {
      const clonedFree = (slide.data.freeItems || []).map((fi) => ({ ...structuredClone(fi), id: `${fi.id || 'fi'}-${uid()}` }));
      const newSlide = {
        id: `s-${uid()}`,
        type: 'T11A',
        hidden: false,
        data: {
          titleZh: slide.data.titleZh || '分区意向',
          titleEn: `${(slide.data.titleEn || 'LANDSCAPE REFERENCES').replace(/\s*·\s*[\d–-]+$/, '')} · CONT.`,
          count: 1,
          items: [moved],
          ...(clonedFree.length ? { freeItems: clonedFree } : {}),
        },
      };
      deck.slides.splice(currentIdx + 1, 0, newSlide);
      toastMsg = `已在第 ${currentIdx + 2} 页新建拼板并移入图 ${tileIdx + 1}，本页重排为 ${slide.data.count} 图`;
    } else {
      // 上一页非 T11A 时放回原处
      items.splice(tileIdx, 0, moved);
      slide.data.count = items.length;
      toastMsg = '上一页不是拼板页或已满 8 张图';
    }
    selectedImgPath = null;
    selectedFocalPath = null;
  }, { rerenderAll: true });
  canvasEditor.clearSelection(true);
  if (toastMsg) showToast(toastMsg, 2600);
}

const canvasEditor = createCanvasEditorController({
  onAiImage: sel => openSlotImage(sel.freeId ? 'free:' + sel.freeId : sel.imgPath),
  onDeleteT11aSlot: (tileIdx) => deleteT11aSlot(tileIdx),
  onMoveT11aSlotNext: (tileIdx) => moveT11aSlotToAdjacentSlide(tileIdx, 1),
  onMoveT11aSlotPrev: (tileIdx) => moveT11aSlotToAdjacentSlide(tileIdx, -1),
  getSlide: () => deck?.slides?.[currentIdx] || null,
  getByPath,
  setByPath,
  applyDistChars,
  pushUndo: () => pushUndoSnapshot(),
  showToast,
  isBlocked: (imgPath = null) => {
    if (document.body.classList.contains('immersive') || spaceDown || annTool !== 'none') return true;
    const s = deck?.slides?.[currentIdx];
    if (imgPath && s?.type === 'T09' && (s.data.mode !== 'plan' || t09Interact !== 'none')) return true;
    if (imgPath && s?.type === 'T10' && imgPath === 'minimapImg') return true;
    return false;
  },
  onSelectionChanged: (sel) => {
    if (!sel) {
      renderInspector();
      return;
    }
    if (sel.kind === 'text' && sel.bindKey) {
      selectedTextBind = sel.bindKey;
    } else if (sel.kind === 'image' && sel.imgPath) {
      selectedImgPath = sel.imgPath;
      selectedFocalPath = sel.focalPath || null;
    }
    renderInspector();
  },
  onMutateComplete: (fullRerender = false) => {
    if (fullRerender) {
      renderActiveSlide();
      renderInspector();
    }
    refreshThumb(currentIdx);
    scheduleAutoSave();
  },
  onTextEdited: (info) => {
    const s = deck?.slides?.[currentIdx];
    if (s?.type === 'T03') syncTocFromChapters();
    refreshThumb(currentIdx);
    if (s?.type === 'T03') renderThumbSidebar();
    scheduleAutoSave();
    if (s && info?.bindKey && info.newVal && info.newVal !== info.prevVal) {
      maybeAutoTranslateEn(s, info.bindKey, info.newVal);
    }
  },
  onReplaceImage: (sel) => {
    if (sel.source === 'free') {
      pendingFreeImgReplaceId = sel.freeId;
      freeImgUpload.value = '';
      freeImgUpload.click();
    } else if (sel.imgPath) {
      selectedImgPath = sel.imgPath;
      selectedFocalPath = sel.focalPath || null;
      singleImgUpload.value = '';
      singleImgUpload.click();
    }
  },
  onDuplicateFree: (item, step = null) => {
    const s = deck?.slides?.[currentIdx];
    if (!s) return null;
    const copy = structuredClone(item);
    copy.id = `fr-${uid()}`;
    const dx = Number(step?.dxPct ?? 2.2);
    const dy = Number(step?.dyPct ?? 2.2);
    copy.x = Math.max(0, Math.min(92, Number(((copy.x || 30) + dx).toFixed(2))));
    copy.y = Math.max(0, Math.min(92, Number(((copy.y || 30) + dy).toFixed(2))));
    commitChange(() => {
      s.data.freeItems = s.data.freeItems || [];
      s.data.freeItems.push(copy);
    });
    const slideEl = deckEl.querySelector('.slide');
    if (slideEl) canvasEditor.selectFreeItem(slideEl, copy.id);
    showToast('已等距再制元素 (⌘D)');
    return copy;
  },
  onDeleteFree: (freeId) => {
    const s = deck?.slides?.[currentIdx];
    if (!s) return;
    commitChange(() => {
      s.data.freeItems = (s.data.freeItems || []).filter((f) => f.id !== freeId);
    });
    showToast('已删除自由元素');
  },
});

btnAddFreeText?.addEventListener('click', () => {
  const s = deck?.slides?.[currentIdx];
  if (!s) return;
  const id = `fr-${uid()}`;
  const isLightTheme = deck?.global?.theme === 'sandstone-gold';
  commitChange(() => {
    s.data.freeItems = s.data.freeItems || [];
    s.data.freeItems.push({
      id,
      kind: 'text',
      x: 34,
      y: 42,
      w: 32,
      h: 9,
      rot: 0,
      z: 90,
      text: '双击输入自由标题或注释',
      style: {
        font: 'Source Han Sans CN',
        sizePt: 24,
        bold: true,
        color: isLightTheme ? '#2C2621' : '#F9D177',
        align: 'l',
        opacity: 100,
      },
    });
  });
  const slideEl = deckEl.querySelector('.slide');
  if (slideEl) canvasEditor.selectFreeItem(slideEl, id);
  showToast('已添加自由文本框（拖拽移动 / 8点缩放 / 顶部悬浮栏改样式）', 2600);
});

btnAddFreeImg?.addEventListener('click', () => {
  pendingFreeImgReplaceId = null;
  freeImgUpload.value = '';
  freeImgUpload.click();
});

freeImgUpload?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const uploaded = await uploadImageFile(file);
    const s = deck?.slides?.[currentIdx];
    if (!s) return;
    if (pendingFreeImgReplaceId) {
      const targetId = pendingFreeImgReplaceId;
      pendingFreeImgReplaceId = null;
      commitChange(() => {
        const it = (s.data.freeItems || []).find((f) => f.id === targetId);
        if (it) it.src = uploaded.src;
      });
      showToast('已替换自由图片');
    } else {
      const id = `fr-${uid()}`;
      commitChange(() => {
        s.data.freeItems = s.data.freeItems || [];
        s.data.freeItems.push({
          id,
          kind: 'image',
          x: 60,
          y: 24,
          w: 28,
          h: 36,
          rot: 0,
          z: 90,
          src: uploaded.src,
          focal: { ...DEFAULT_IMAGE_ADJUST },
          style: { radius: 8, border: false, fit: 'cover' },
        });
      });
      const slideEl = deckEl.querySelector('.slide');
      if (slideEl) canvasEditor.selectFreeItem(slideEl, id);
      showToast('已插入自由图片（支持拖拽/8点缩放/悬浮栏调色与圆角）', 2600);
    }
  } catch (err) {
    showToast(`上传失败：${err.message}`);
  }
});

// 点击画布空白区域取消选中框与悬浮编辑栏（框选松手时不误清空）
stageViewport?.addEventListener('click', (e) => {
  if (canvasEditor.shouldSuppressStageClick?.()) return;
  if (e.target === stageViewport || e.target.classList.contains('slide') || e.target.classList.contains('t01-bg-wrap')) {
    canvasEditor.clearSelection();
  }
});

// ---------- 中英文自动同步翻译（调用宿主 Agent / 本机大模型 CLI） ----------
function resolvePairedEnField(slide, bindKey) {
  if (!slide || !bindKey) return null;
  const t = slide.type;
  if (t === 'T01' && (bindKey === 'titleLine1' || bindKey === 'titleLine2')) {
    const combined = [slide.data.titleLine1, slide.data.titleLine2].filter(Boolean).join(' · ');
    return { enKey: 'subtitleEn', zhText: combined, label: 'Cover English Subtitle' };
  }
  if ((t === 'T03' || t === 'T04') && bindKey === 'titleZh') {
    return { enKey: 'subtitleEn', zhText: slide.data.titleZh, label: 'Chapter English Subtitle' };
  }
  if (t === 'T07A' && (bindKey === 'heroTitle' || bindKey === 'heroSub')) {
    const combined = [slide.data.heroTitle, slide.data.heroSub].filter(Boolean).join(' — ');
    return { enKey: 'heroEn', zhText: combined, label: 'Concept Hero English Motto' };
  }
  if (bindKey === 'titleZh' && 'titleEn' in (slide.data || {})) {
    return { enKey: 'titleEn', zhText: slide.data.titleZh, label: 'Slide Header English Title' };
  }
  const mItem = bindKey.match(/^items\.(\d+)\.name$/);
  if (mItem) return { enKey: `items.${mItem[1]}.en`, zhText: getByPath(slide.data, bindKey), label: 'TOC Chapter English Title' };
  const mPil = bindKey.match(/^pillars\.(\d+)\.title$/);
  if (mPil && t === 'T15') return { enKey: `pillars.${mPil[1]}.en`, zhText: getByPath(slide.data, bindKey), label: 'Strategy Pillar English Label' };
  const mRow = bindKey.match(/^rows\.(\d+)\.cat$/);
  if (mRow && t === 'T11B') return { enKey: `rows.${mRow[1]}.en`, zhText: getByPath(slide.data, bindKey), label: 'Plant Category English Label' };
  return null;
}

let translateSeq = 0;
async function maybeAutoTranslateEn(slide, bindKey, newVal) {
  if (!/[\u4e00-\u9fa5]/.test(String(newVal || ''))) return;
  const pair = resolvePairedEnField(slide, bindKey);
  if (!pair || !pair.zhText) return;
  const seq = ++translateSeq;
  const currentEn = String(getByPath(slide.data, pair.enKey) || '');
  showToast('正在调用本机 Agent 同步翻译对应英文...', 2400);
  try {
    const r = await fetch('api/ai/translate-en', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        zhText: pair.zhText,
        contextLabel: pair.label,
        currentEn,
        slideType: slide.type,
      }),
    });
    const j = await r.json();
    if (seq !== translateSeq) return;
    if (j.ok && j.en) {
      setByPath(slide.data, pair.enKey, j.en);
      if (slide.type === 'T03') syncTocFromChapters();
      renderActiveSlide();
      refreshThumb(currentIdx);
      if (slide.type === 'T03') renderThumbSidebar();
      scheduleAutoSave();
      showToast(`已同步英文：${j.en}（via ${j.provider || '本机 Agent'}）`, 3200);
    } else if (j.error) {
      showToast(`英文自动同步未完成：${j.error}`, 3000);
    }
  } catch (_) {}
}

// ---------- T09 彩平与分析图完整闭环交互（含平滑曲线 + 整条矢量平移 + Ctrl+D 复制） ----------
function bindT09Interactions(slideEl, slide) {
  const wrap = slideEl.querySelector('[data-t09-plan-wrap]');
  if (!wrap) return;
  const isPlan = slide.data.mode === 'plan';

  const clientToPlanPct = (ev, fixedRect = null) => {
    const liveWrap = deckEl.querySelector('[data-t09-plan-wrap]') || wrap;
    const rect = fixedRect || liveWrap.getBoundingClientRect();
    if (!rect || rect.width < 1 || rect.height < 1) return [50, 50];
    const x = Math.max(0.5, Math.min(99.5, ((ev.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0.5, Math.min(99.5, ((ev.clientY - rect.top) / rect.height) * 100));
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  };

  if (isPlan) {
    wrap.querySelectorAll('.t09-pin').forEach((pinEl) => {
      pinEl.addEventListener('mousedown', (e) => {
        if (document.body.classList.contains('immersive') || spaceDown || e.button !== 0) return;
        e.stopPropagation(); e.preventDefault();
        const pIdx = Number(pinEl.dataset.pinIdx);
        const dragRect = wrap.getBoundingClientRect();
        pushUndoSnapshot();
        const onMove = (ev) => {
          const [nx, ny] = clientToPlanPct(ev, dragRect);
          slide.data.pins[pIdx].x = nx;
          slide.data.pins[pIdx].y = ny;
          pinEl.style.left = `${nx}%`;
          pinEl.style.top = `${ny}%`;
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          scheduleAutoSave();
          refreshThumb(currentIdx);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });

    wrap.addEventListener('click', (e) => {
      if (spaceDown || t09Interact !== 'pin' || e.target.closest('.t09-pin')) return;
      const [x, y] = clientToPlanPct(e);
      commitChange(() => {
        const nextNum = (slide.data.pins || []).length + 1;
        slide.data.pins = slide.data.pins || [];
        slide.data.pins.push({ num: nextNum, label: `新增节点 ${nextNum}`, x, y });
      });
      showToast(`已落点编号 ${slide.data.pins.length}，可拖动微调位置`);
    });
    return;
  }

  // A. 点击左侧图例直接切换画笔/高亮组
  slideEl.querySelectorAll('.t09-legend-pickable[data-legend-id]').forEach((item) => {
    item.addEventListener('click', (e) => {
      if (e.target.isContentEditable) return;
      e.stopPropagation();
      const lgId = item.dataset.legendId;
      t09ActiveLegendId = lgId;
      t09SelectedVecId = null;
      draftVector = null;
      const lg = (slide.data.legendLines || []).find((l) => l.id === lgId);
      if (lg && lg.visible === false) lg.visible = true;
      renderActiveSlide();
      renderInspector();
      if (lg) showToast(`已选图例「${lg.label}」${t09Interact === 'draw' ? '，可直接在彩平上绘制' : '（点“绘制”开始落笔）'}`, 1800);
    });
  });

  // B. 悬浮工具条
  const bar = wrap.querySelector('[data-t09-canvas-bar]');
  if (bar) {
    bar.addEventListener('mousedown', (e) => e.stopPropagation());
    bar.addEventListener('click', (e) => e.stopPropagation());
    bar.querySelectorAll('[data-cb-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.cbTool;
        if (mode === 'draw') {
          getOrCreateActiveLegend(slide);
          t09Interact = 'draw'; t09SelectedVecId = null; draftVector = null;
        } else {
          t09Interact = 'select'; draftVector = null;
        }
        renderActiveSlide(); renderInspector();
      });
    });
    bar.querySelectorAll('[data-cb-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.cbAct;
        if (act === 'finish') finishDraftVector(slide);
        else if (act === 'pop') popDraftPoint();
        else if (act === 'cancel') cancelDraftVector();
      });
    });
  }

  // C. 橡皮筋实时动态预览
  wrap.addEventListener('mousemove', (ev) => {
    if (t09Interact !== 'draw') return;
    const svg = wrap.querySelector('.t09-vector-layer');
    if (!svg) return;
    const [px, py] = clientToPlanPct(ev);
    const sx = (px / 100 * 1355).toFixed(1);
    const sy = (py / 100 * 1080).toFixed(1);
    const curDot = svg.querySelector('[data-rubber-cursor]');
    if (curDot) { curDot.setAttribute('cx', sx); curDot.setAttribute('cy', sy); curDot.setAttribute('visibility', 'visible'); }
    if (!draftVector || !draftVector.points?.length) return;
    const last = draftVector.points[draftVector.points.length - 1];
    const rLine = svg.querySelector('[data-rubber-line]');
    if (rLine) {
      rLine.setAttribute('x1', (last[0] / 100 * 1355).toFixed(1));
      rLine.setAttribute('y1', (last[1] / 100 * 1080).toFixed(1));
      rLine.setAttribute('x2', sx); rLine.setAttribute('y2', sy);
      rLine.setAttribute('visibility', 'visible');
    }
    const rClose = svg.querySelector('[data-rubber-close]');
    if (rClose && draftVector.kind === 'zone' && draftVector.points.length >= 2) {
      const first = draftVector.points[0];
      rClose.setAttribute('x1', sx); rClose.setAttribute('y1', sy);
      rClose.setAttribute('x2', (first[0] / 100 * 1355).toFixed(1));
      rClose.setAttribute('y2', (first[1] / 100 * 1080).toFixed(1));
      rClose.setAttribute('visibility', 'visible');
    }
  });

  // D. 绘图模式
  wrap.addEventListener('mousedown', (e) => {
    if (document.body.classList.contains('immersive') || spaceDown) return;
    if (e.target.closest('[data-t09-canvas-bar]')) return;
    if (t09Interact !== 'draw' || e.button !== 0) return;

    e.preventDefault(); e.stopPropagation();
    const [x, y] = clientToPlanPct(e);
    const activeLg = getOrCreateActiveLegend(slide);

    if (activeLg.kind === 'dot') {
      const newId = uid('vec');
      commitChange(() => {
        slide.data.vectors = slide.data.vectors || [];
        slide.data.vectors.push({ id: newId, legendId: activeLg.id, kind: 'dot', color: activeLg.color, points: [[x, y]], label: '' });
        t09SelectedVecId = newId;
      });
      showToast(`已落点标「${activeLg.label}」`, 1800);
      return;
    }

    if (!draftVector) {
      draftVector = {
        id: uid('vec'), legendId: activeLg.id, kind: activeLg.kind,
        color: activeLg.color, width: activeLg.width, dash: activeLg.dash,
        arrow: !!activeLg.arrow, dotStart: !!activeLg.dotStart, smooth: !!activeLg.smooth,
        fillAlpha: activeLg.fillAlpha ?? 34, points: [[x, y]], label: '',
      };
      renderActiveSlide(); renderInspector();
      showToast('已定起点（左键继续加点，右键或 Enter 落笔）', 2000);
      return;
    }

    if (draftVector.kind === 'zone' && draftVector.points.length >= 3) {
      const [fx, fy] = draftVector.points[0];
      if (Math.hypot(x - fx, y - fy) < 2.6) { finishDraftVector(slide); return; }
    }

    const prev = draftVector.points[draftVector.points.length - 1];
    if (Math.hypot(x - prev[0], y - prev[1]) < 0.7) return;

    draftVector.points.push([x, y]);
    renderActiveSlide(); renderInspector();
  });

  wrap.addEventListener('contextmenu', (e) => {
    if (t09Interact === 'draw' && draftVector) {
      e.preventDefault(); e.stopPropagation();
      const minPts = draftVector.kind === 'zone' ? 3 : 2;
      if (draftVector.points.length >= minPts) finishDraftVector(slide);
      else { cancelDraftVector(); showToast('点数不足，已取消本次绘制'); }
    }
  });

  wrap.addEventListener('dblclick', (e) => {
    if (t09Interact === 'draw' && draftVector) {
      e.preventDefault(); e.stopPropagation();
      const minPts = draftVector.kind === 'zone' ? 3 : 2;
      if (draftVector.points.length >= minPts) finishDraftVector(slide);
    }
  });

  // E. 选择/编辑模式（顶点拖拽 + 中点插点 + 整条矢量整体平移！）
  if (t09Interact === 'select') {
    wrap.querySelectorAll('.t09-v-handle').forEach((hEl) => {
      hEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || spaceDown) return;
        e.stopPropagation(); e.preventDefault();
        const vId = hEl.dataset.vecId;
        const ptIdx = Number(hEl.dataset.ptIdx);
        const vec = (slide.data.vectors || []).find((v) => v.id === vId);
        if (!vec || !vec.points?.[ptIdx]) return;
        const dragRect = wrap.getBoundingClientRect();
        pushUndoSnapshot();
        const onMove = (ev) => { vec.points[ptIdx] = clientToPlanPct(ev, dragRect); renderActiveSlide(); };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          scheduleAutoSave(); refreshThumb(currentIdx); renderInspector();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      hEl.addEventListener('contextmenu', (e) => {
        e.preventDefault(); e.stopPropagation();
        const vId = hEl.dataset.vecId;
        const ptIdx = Number(hEl.dataset.ptIdx);
        const vec = (slide.data.vectors || []).find((v) => v.id === vId);
        if (!vec) return;
        const st = resolveT09VectorStyle(vec, slide.data.legendLines);
        const minPts = st?.kind === 'zone' ? 3 : 2;
        if (vec.points.length <= minPts) { showToast(`至少保留 ${minPts} 个顶点`); return; }
        commitChange(() => { vec.points.splice(ptIdx, 1); });
        showToast('已删除该顶点');
      });
    });

    wrap.querySelectorAll('.t09-v-mid').forEach((mEl) => {
      mEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || spaceDown) return;
        e.stopPropagation(); e.preventDefault();
        const vId = mEl.dataset.vecId;
        const segIdx = Number(mEl.dataset.segIdx);
        const vec = (slide.data.vectors || []).find((v) => v.id === vId);
        if (!vec) return;
        const dragRect = wrap.getBoundingClientRect();
        const [nx, ny] = clientToPlanPct(e, dragRect);
        pushUndoSnapshot();
        vec.points.splice(segIdx + 1, 0, [nx, ny]);
        const newPtIdx = segIdx + 1;
        renderActiveSlide();
        const onMove = (ev) => { vec.points[newPtIdx] = clientToPlanPct(ev, dragRect); renderActiveSlide(); };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          scheduleAutoSave(); refreshThumb(currentIdx); renderInspector();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });

    // 点选并支持按住整条矢量/色块/点标整体平移！
    wrap.querySelectorAll('.t09-vec-hit').forEach((hitEl) => {
      hitEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || spaceDown) return;
        e.stopPropagation(); e.preventDefault();
        const vId = hitEl.dataset.vecId;
        const vec = (slide.data.vectors || []).find((v) => v.id === vId);
        if (!vec || !vec.points?.length) return;
        t09SelectedVecId = vId;
        if (vec.legendId) t09ActiveLegendId = vec.legendId;

        const dragRect = wrap.getBoundingClientRect();
        const [sx, sy] = clientToPlanPct(e, dragRect);
        const origPts = vec.points.map((p) => [p[0], p[1]]);
        let moved = false;

        const onMove = (ev) => {
          const [cx, cy] = clientToPlanPct(ev, dragRect);
          const dx = cx - sx, dy = cy - sy;
          if (!moved && Math.hypot(dx, dy) < 0.6) return;
          if (!moved) { moved = true; pushUndoSnapshot(); }
          vec.points = origPts.map(([px, py]) => [
            Math.max(0.5, Math.min(99.5, Math.round((px + dx) * 10) / 10)),
            Math.max(0.5, Math.min(99.5, Math.round((py + dy) * 10) / 10)),
          ]);
          renderActiveSlide();
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          if (moved) { scheduleAutoSave(); refreshThumb(currentIdx); }
          renderActiveSlide(); renderInspector();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });

    wrap.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || spaceDown) return;
      if (e.target.closest('.t09-vec-hit, .t09-v-handle, .t09-v-mid, [data-t09-canvas-bar]')) return;
      if (t09SelectedVecId) { t09SelectedVecId = null; renderActiveSlide(); renderInspector(); }
    });
  }
}

function popDraftPoint() {
  if (!draftVector) return;
  if (draftVector.points.length <= 1) draftVector = null;
  else draftVector.points.pop();
  renderActiveSlide(); renderInspector();
}

function cancelDraftVector() {
  draftVector = null;
  renderActiveSlide(); renderInspector();
}

function finishDraftVector(slide) {
  if (!draftVector) return;
  const minPts = draftVector.kind === 'zone' ? 3 : 2;
  if (draftVector.points.length < minPts) {
    showToast(draftVector.kind === 'zone' ? '区域色块至少需要 3 个顶点' : '分析折线至少需要 2 个顶点');
    return;
  }
  const finished = cloneObj(draftVector);
  draftVector = null;
  commitChange(() => {
    slide.data.vectors = slide.data.vectors || [];
    slide.data.vectors.push(finished);
    t09SelectedVecId = finished.id;
    t09Interact = 'select';
  });
  showToast('已落笔并绑定左侧图例（可拖拽顶点或整条平移，Ctrl+D 复制）', 2800);
}

function bindT10Interactions(slideEl, slide) {
  const mm = slideEl.querySelector('[data-t10-minimap]');
  const rotHandle = slideEl.querySelector('[data-t10-rot]');
  if (mm) {
    mm.addEventListener('mousedown', (e) => {
      if (document.body.classList.contains('immersive') || spaceDown || e.target === rotHandle || e.button !== 0) return;
      const rect = mm.getBoundingClientRect();
      if (t10Interact === 'cone') {
        commitChange(() => {
          slide.data.coneX = Math.round(((e.clientX - rect.left) / rect.width) * 100);
          slide.data.coneY = Math.round(((e.clientY - rect.top) / rect.height) * 100);
        });
        return;
      }
      if ((slide.data.zoom ?? 1) <= 1.02) return;
      e.preventDefault();
      const startX = e.clientX, startY = e.clientY;
      const origX = slide.data.panX ?? 50, origY = slide.data.panY ?? 50;
      pushUndoSnapshot();
      const onMove = (ev) => {
        slide.data.panX = Math.max(0, Math.min(100, Math.round(origX - (ev.clientX - startX) * 0.45)));
        slide.data.panY = Math.max(0, Math.min(100, Math.round(origY - (ev.clientY - startY) * 0.45)));
        const img = mm.querySelector('.t10-minimap-img');
        if (img) {
          img.style.transformOrigin = `${slide.data.panX}% ${slide.data.panY}%`;
          img.style.transform = `scale(${slide.data.zoom})`;
        }
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        scheduleAutoSave(); refreshThumb(currentIdx); renderInspector();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }
  if (rotHandle && mm) {
    rotHandle.addEventListener('mousedown', (e) => {
      if (spaceDown || e.button !== 0) return;
      e.stopPropagation(); e.preventDefault();
      const rect = mm.getBoundingClientRect();
      const cx = rect.left + ((slide.data.coneX ?? 50) / 100) * rect.width;
      const cy = rect.top + ((slide.data.coneY ?? 50) / 100) * rect.height;
      pushUndoSnapshot();
      const onMove = (ev) => {
        const rad = Math.atan2(ev.clientY - cy, ev.clientX - cx);
        const deg = Math.round((rad * 180) / Math.PI - 90);
        slide.data.coneAngle = ((deg + 540) % 360) - 180;
        const wrap = rotHandle.parentElement;
        if (wrap) wrap.style.transform = `rotate(${slide.data.coneAngle}deg)`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        scheduleAutoSave(); refreshThumb(currentIdx); renderInspector();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }
}

// ---------- 左侧实时缩略图栏（按 T03 章节可折叠 + ★收藏经典页 + 精准缩放） ----------
function syncThumbScales() {
  thumbList.querySelectorAll('.thumb-frame').forEach((frame) => {
    const w = frame.clientWidth;
    if (!w || w < 20) return;
    const stage = frame.querySelector('.thumb-stage');
    if (stage) stage.style.transform = `scale(${(w / 1920).toFixed(6)})`;
  });
}

function buildThumbContent(stage, slide, idx) {
  stage.innerHTML = '';
  const el = renderSlideElement(slide, deck, { active: true, isThumb: true, idPrefix: `th-${idx}-` });
  stage.appendChild(el);
  applyFontScalesIn(el, slide);
  syncDistributedIn(el);
  linksManagerCtrl?.decorateSlideDom?.(el, { isEdit: false });
  const frame = stage.parentElement;
  if (frame && frame.clientWidth > 20) {
    stage.style.transform = `scale(${(frame.clientWidth / 1920).toFixed(6)})`;
  }
}

function refreshThumb(idx) {
  const item = thumbList.querySelector(`.thumb-item[data-slide-idx="${idx}"]`);
  if (!item || !deck.slides[idx]) return;
  buildThumbContent(item.querySelector('.thumb-stage'), deck.slides[idx], idx);
}

function findSavedEntryForSlide(slide) {
  if (!slide) return null;
  const list = library.savedSlides || [];
  return list.find((it) => slide.id && it.sourceSlideId && it.sourceSlideId === slide.id) || null;
}

function renderThumbSidebar() {
  thumbList.innerHTML = '';
  const hasChapters = deck.slides.some((s) => s.type === 'T03');
  let activeChapterId = null;

  // 预计算每个 T03 章节包含的子页数量
  const chapterCounts = new Map();
  if (hasChapters) {
    let curCh = null;
    deck.slides.forEach((s) => {
      if (s.type === 'T03') { curCh = s.id; chapterCounts.set(curCh, 0); }
      else if (curCh) chapterCounts.set(curCh, (chapterCounts.get(curCh) || 0) + 1);
    });
  }

  deck.slides.forEach((s, idx) => {
    if (hasChapters && s.type === 'T03') {
      activeChapterId = s.id;
      const isCol = collapsedChapters.has(s.id);
      const cnt = chapterCounts.get(s.id) || 0;
      const hd = document.createElement('div');
      hd.className = 'thumb-chapter-hd';
      hd.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;">${iconHtml(isCol ? 'chevRight' : 'chevDown', 'sm')} ${s.data?.badge || ''} · ${s.data?.titleZh || '章节'}</span><span class="thumb-chapter-cnt">${cnt + 1}页</span>`;
      hd.addEventListener('click', () => {
        if (collapsedChapters.has(s.id)) collapsedChapters.delete(s.id);
        else collapsedChapters.add(s.id);
        renderThumbSidebar();
      });
      thumbList.appendChild(hd);
    }

    const info = ARCHETYPE_CATALOG.find((a) => a.type === s.type);
    const num = String(idx + 1).padStart(2, '0');
    const titleHint = s.data?.titleZh || s.data?.titleLine1 || info?.name || s.type;
    const isCollapsedChild = hasChapters && s.type !== 'T03' && activeChapterId && collapsedChapters.has(activeChapterId) && idx !== currentIdx;
    const isStarred = !!findSavedEntryForSlide(s);

    const item = document.createElement('div');
    item.className = `thumb-item${idx === currentIdx ? ' active' : ''}${s.hidden ? ' is-hidden' : ''}${isCollapsedChild ? ' collapsed-child' : ''}${isStarred ? ' is-starred' : ''}`;
    item.dataset.slideIdx = String(idx);
    item.draggable = true;
    item.innerHTML = `
      <span class="thumb-star-badge" title="已收藏至经典页收藏夹">${iconHtml('starFilled', 'sm')}</span>
      <div class="thumb-hover-ops">
        <button class="thumb-op-btn${isStarred ? ' star-active' : ''}" data-op="fav" title="${isStarred ? '已收藏 · 点击取消收藏' : '收藏本页至跨项目「经典页收藏夹」'}">${iconHtml(isStarred ? 'starFilled' : 'star', 'sm')}</button>
        <button class="thumb-op-btn" data-op="dup" title="复制本页">${iconHtml('layers', 'sm')}</button>
        <button class="thumb-op-btn" data-op="hide" title="${s.hidden ? '取消隐藏' : '隐藏本页（跳过导出）'}">${iconHtml(s.hidden ? 'eye' : 'eyeOff', 'sm')}</button>
        <button class="thumb-op-btn del" data-op="del" title="删除本页">${iconHtml('close', 'sm')}</button>
      </div>
      <div class="thumb-frame"><div class="thumb-stage"></div></div>
      <div class="thumb-caption">
        <span class="thumb-num">${num}</span>
        <span class="thumb-label">${s.type} · ${titleHint}</span>
      </div>`;

    item.addEventListener('click', (e) => {
      const opBtn = e.target.closest('[data-op]');
      if (opBtn) { e.stopPropagation(); handleSlideOp(opBtn.dataset.op, idx); return; }
      goTo(idx);
    });

    item.addEventListener('dragstart', () => { dragSlideIdx = idx; });
    item.addEventListener('dragover', (e) => { e.preventDefault(); item.classList.add('drag-over'); });
    item.addEventListener('dragleave', () => item.classList.remove('drag-over'));
    item.addEventListener('drop', (e) => {
      e.preventDefault(); item.classList.remove('drag-over');
      if (dragSlideIdx === null || dragSlideIdx === idx) return;
      commitChange(() => {
        const [moved] = deck.slides.splice(dragSlideIdx, 1);
        deck.slides.splice(idx, 0, moved);
        currentIdx = idx;
      }, { rerenderAll: true, syncToc: true });
      dragSlideIdx = null;
      showToast('已调整页面顺序');
    });

    thumbList.appendChild(item);
    buildThumbContent(item.querySelector('.thumb-stage'), s, idx);
  });
  syncThumbScales();
}

if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => syncThumbScales()).observe(thumbList);
}

async function handleSlideOp(op, idx) {
  if (op === 'fav') {
    const s = deck.slides[idx];
    const existing = findSavedEntryForSlide(s);
    const defName = `${s.type} · ${s.data?.titleZh || s.data?.titleLine1 || '经典页'}`;
    try {
      if (existing) {
        // 已收藏 -> 直接取消收藏！
        const r = await fetch(`api/saved-slides/${encodeURIComponent(existing.id)}`, { method: 'DELETE' });
        const j = await r.json();
        if (j.ok && j.library) {
          library = j.library;
          renderThumbSidebar();
          if (addModal.classList.contains('open')) renderSavedSlidesTab();
          showToast(`已取消收藏「${existing.name}」`, 2400);
        }
      } else {
        const fp = `${s.type}::${defName}::${JSON.stringify(s.data || {}).slice(0, 600)}`;
        const r = await fetch('api/saved-slides', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: defName, tag: s.type, slide: s, fingerprint: fp }),
        });
        const j = await r.json();
        if (j.ok && j.library) {
          library = j.library;
          renderThumbSidebar();
          if (addModal.classList.contains('open')) renderSavedSlidesTab();
          showToast(`已收藏「${defName}」至经典页收藏夹（再次点 ★ 可取消）`, 2800);
        }
      }
    } catch (e) { showToast(`收藏操作失败：${e.message}`); }
    return;
  }
  if (op === 'dup') {
    commitChange(() => {
      const copy = cloneObj(deck.slides[idx]);
      copy.id = uid('s');
      deck.slides.splice(idx + 1, 0, copy);
      currentIdx = idx + 1;
    }, { rerenderAll: true, syncToc: true });
    showToast('已复制当前页');
  } else if (op === 'hide') {
    commitChange(() => { deck.slides[idx].hidden = !deck.slides[idx].hidden; }, { rerenderAll: true, syncToc: true });
    showToast(deck.slides[idx].hidden ? '已隐藏该页（导出时跳过）' : '已取消隐藏');
  } else if (op === 'del') {
    if (deck.slides.length <= 1) { showToast('至少保留 1 页幻灯片'); return; }
    commitChange(() => {
      deck.slides.splice(idx, 1);
      currentIdx = Math.max(0, Math.min(currentIdx, deck.slides.length - 1));
    }, { rerenderAll: true, syncToc: true });
    showToast('已删除页面（Ctrl+Z 可撤销）');
  }
}

// ---------- 右侧动态属性编辑台 ----------
function renderInspector() {
  const slide = deck.slides[currentIdx];
  if (!slide) return;
  const info = ARCHETYPE_CATALOG.find((a) => a.type === slide.type);
  inspTitle.textContent = `${slide.type} · ${info?.name || ''}`;
  inspBody.innerHTML = '';

  // 0. 若当前选中了修改圈注项，置顶显示圈注编辑卡
  const selAnn = selectedAnnId ? (slide.annotations || []).find((a) => a.id === selectedAnnId) : null;
  if (selAnn) {
    const secAnn = document.createElement('div');
    secAnn.className = 'insp-section';
    secAnn.style.borderColor = 'rgba(255, 59, 48, 0.55)';
    secAnn.innerHTML = `
      <div class="insp-sec-title">
        <span>已选中修改圈注（导出为原生形状）</span>
        <button id="iBtnDelAnn" class="qa-btn danger" style="height:22px;font-size:11px;">删除</button>
      </div>
      <div class="insp-field">
        <label>标注说明文字（双击画布标签也可改）</label>
        <input id="iAnnLabel" type="text" value="${escHtml(selAnn.label || selAnn.text || '')}" placeholder="输入改动要点，如：取消水景改树池..." />
      </div>
      <div class="insp-field">
        <label>圈注颜色</label>
        <input id="iAnnClr" type="color" value="${escHtml(selAnn.color || '#FF3B30')}" style="width:48px;height:26px;background:none;border:0;cursor:pointer;" />
      </div>`;
    inspBody.appendChild(secAnn);
    let annLabelEditing = false;
    const annLabelInp = secAnn.querySelector('#iAnnLabel');
    annLabelInp.addEventListener('blur', () => { annLabelEditing = false; });
    annLabelInp.addEventListener('input', (e) => {
      if (!annLabelEditing) { pushUndoSnapshot(); annLabelEditing = true; }
      selAnn.label = e.target.value;
      delete selAnn.text;
      renderActiveSlide();
      refreshThumb(currentIdx);
    });
    annLabelInp.addEventListener('change', scheduleAutoSave);
    secAnn.querySelector('#iAnnClr').addEventListener('input', (e) => { selAnn.color = e.target.value; renderActiveSlide(); refreshThumb(currentIdx); });
    secAnn.querySelector('#iAnnClr').addEventListener('change', scheduleAutoSave);
    secAnn.querySelector('#iBtnDelAnn').addEventListener('click', () => {
      commitChange(() => { slide.annotations = (slide.annotations || []).filter((a) => a.id !== selAnn.id); selectedAnnId = null; });
    });
  }

  // 1. 全局母版风格 + 单一全局总平底图中枢（一换全同步 + 方案原定风格一键切回！）
  const secGlobal = document.createElement('div');
  secGlobal.className = 'insp-section';
  const savedStyleOpts = (deck.global.savedStyles || []).map((st) => {
    const val = `saved:${st.id}`;
    return `<option value="${val}" ${deck.global.backdropPreset === val ? 'selected' : ''}>★ ${escHtml(st.label)}</option>`;
  }).join('');
  const coverOpts = savedStyleOpts + (library.covers || []).map((c) =>
    `<option value="${c.id}" ${deck.global.backdropPreset === c.id ? 'selected' : ''}>${c.label}</option>`
  ).join('');
  const mpSrc = deck.global.masterplanImg || 'library/samples/masterplan_main.jpg';
  const linkedT09 = deck.slides.filter((s) => s.type === 'T09' && s.data?.useGlobalPlan !== false).length;
  const linkedT10 = deck.slides.filter((s) => s.type === 'T10' && s.data?.useGlobalMinimap !== false).length;

  secGlobal.innerHTML = `
    <div class="insp-sec-title">全局母版风格 & 单一全局总平</div>
    <div class="mp-preview-box">
      <div class="mp-preview-summary">
        <img src="${mpSrc}" alt="全局总平" />
        <div class="mp-preview-meta">
          <strong>全局总平面底图</strong><br/>
          已联动 ${linkedT09} 页 T09 + ${linkedT10} 页 T10 小图
        </div>
      </div>
      <div class="mp-preview-actions">
        <button class="qa-btn aig-inspector" data-ai-slot="masterplanImg" title="全局总平概念配图">✧ AI 配图</button>
        <button id="iBtnChangeMasterplan" class="qa-btn">全局换图</button>
      </div>
    </div>
    <div class="insp-field">
      <label>主题配色皮肤</label>
      <select id="iTheme">
        <option value="black-gold" ${deck.global.theme === 'black-gold' ? 'selected' : ''}>2026 黑金鎏光（主基准）</option>
        <option value="sandstone-gold" ${deck.global.theme === 'sandstone-gold' ? 'selected' : ''}>2026 暖沙雅韵（天津桂语）</option>
        <option value="emerald-gold" ${deck.global.theme === 'emerald-gold' ? 'selected' : ''}>2025 深翠鎏金（贵阳C2）</option>
        <option value="obsidian-amber" ${deck.global.theme === 'obsidian-amber' ? 'selected' : ''}>2025 玄墨暖金（嘉兴企划）</option>
        <option value="deep-teal-gold" ${deck.global.theme === 'deep-teal-gold' ? 'selected' : ''}>2025 深海青金（莆田）</option>
        <option value="obsidian-green" ${deck.global.theme === 'obsidian-green' ? 'selected' : ''}>2025 炭黑森绿（迎恩门）</option>
      </select>
    </div>
    <div class="insp-field">
      <label>全局模板底图（同步封面/目录/章节/封底）</label>
      <select id="iGlobalBg">${coverOpts}<option value="custom" ${deck.global.backdropPreset === 'custom' ? 'selected' : ''}>自定义全局底图</option></select>
    </div>
    <div class="insp-row-2">
      <button id="iBtnRevertOriginStyle" class="qa-btn" title="一键恢复本方案最初调定的配色、不透明度与每一页的专属底图顺序">↺ 切回方案原定风格</button>
      <button id="iBtnSaveProjectStyle" class="qa-btn" title="把当前配色与每一页的底图顺序存为专属预设，随时一键切回">★ 存为方案专属风格</button>
    </div>
    <div class="insp-row-2">
      <button id="iBtnGlobalBgUp" class="qa-btn">上传全局底图</button>
      <button id="iBtnLogoUp" class="qa-btn">上传品牌 Logo</button>
    </div>
    <details id="iGlobalBgAdjDetails" class="insp-sub-details">
      <summary style="cursor:pointer;font-size:11.5px;font-weight:600;color:var(--ui-text-1);padding:4px 0;user-select:none;">全局模板底图构图与调色（同步封面/目录/章节/封底）</summary>
      <div id="iGlobalBgAdjMount" style="display:flex;flex-direction:column;gap:8px;padding-top:6px;"></div>
    </details>
    <div class="insp-field">
      <label>品牌 Logo 插槽（封面 + 封底）</label>
      <select id="iLogoMode">
        <option value="great-landscape" ${deck.global.logoMode === 'great-landscape' ? 'selected' : ''}>Great+Landscape | 大风景集</option>
        <option value="topd" ${deck.global.logoMode === 'topd' ? 'selected' : ''}>T.O.P.D 文字签</option>
        <option value="custom" ${deck.global.logoMode === 'custom' ? 'selected' : ''}>自定义上传 / 占位槽</option>
        <option value="none" ${deck.global.logoMode === 'none' ? 'selected' : ''}>隐藏 Logo</option>
      </select>
    </div>`;
  inspBody.appendChild(secGlobal);

  // 挂载全局模板底图 PPT 级调图控件（InDesign 画框内裁剪逻辑：X/Y 0~100% 平移不露黑边）
  const mountImageAdjustControls = (mountEl, getVal, onInputPatch, onCommitEnd, onReset) => {
    const cur = { ...DEFAULT_IMAGE_ADJUST, ...(getVal() || {}) };
    const specs = [
      { key: 'x', label: '框内水平 X（左→右）', min: 0, max: 100, step: 1, fmt: (v) => `${Math.round(v)}%` },
      { key: 'y', label: '框内垂直 Y（上→下）', min: 0, max: 100, step: 1, fmt: (v) => `${Math.round(v)}%` },
      { key: 'zoom', label: '框内缩放（≥1x 满框）', min: 0.5, max: 4.0, step: 0.05, fmt: (v) => `${Number(v).toFixed(2)}x` },
      { key: 'opacity', label: '不透明度', min: 0, max: 100, step: 1, fmt: (v) => `${Math.round(v)}%` },
      { key: 'saturate', label: '饱和度', min: 0, max: 200, step: 2, fmt: (v) => `${Math.round(v)}%` },
      { key: 'brightness', label: '亮度', min: 30, max: 180, step: 2, fmt: (v) => `${Math.round(v)}%` },
      { key: 'contrast', label: '对比度', min: 40, max: 180, step: 2, fmt: (v) => `${Math.round(v)}%` },
    ];
    mountEl.innerHTML = specs.map((sp) => `
      <div class="insp-field">
        <label><span>${sp.label}</span><strong data-val-for="${sp.key}">${sp.fmt(cur[sp.key])}</strong></label>
        <input type="range" data-adj-key="${sp.key}" min="${sp.min}" max="${sp.max}" step="${sp.step}" value="${cur[sp.key]}" />
      </div>`).join('')
      + (onReset ? `<button type="button" data-adj-reset="1" class="qa-btn" style="height:26px;font-size:11px;">重置全部调图参数</button>` : '');
    specs.forEach((sp) => {
      const inp = mountEl.querySelector(`input[data-adj-key="${sp.key}"]`);
      const valEl = mountEl.querySelector(`[data-val-for="${sp.key}"]`);
      inp.addEventListener('input', (e) => {
        const num = Number(e.target.value);
        if (valEl) valEl.textContent = sp.fmt(num);
        onInputPatch({ [sp.key]: num });
      });
      inp.addEventListener('change', () => onCommitEnd());
    });
    mountEl.querySelector('[data-adj-reset="1"]')?.addEventListener('click', () => onReset());
  };

  mountImageAdjustControls(
    secGlobal.querySelector('#iGlobalBgAdjMount'),
    () => deck.global.backdropFocal,
    (patch) => {
      deck.global.backdropFocal = { ...DEFAULT_IMAGE_ADJUST, ...(deck.global.backdropFocal || {}), ...patch };
      renderActiveSlide();
      deck.slides.forEach((sl, idx) => {
        if (['T01', 'T02', 'T03', 'T04', 'T13'].includes(sl.type)) refreshThumb(idx);
      });
    },
    () => scheduleAutoSave(),
    () => commitChange(() => { deck.global.backdropFocal = { ...DEFAULT_IMAGE_ADJUST }; }, { rerenderAll: true })
  );

  secGlobal.querySelector('#iBtnChangeMasterplan').addEventListener('click', () => { masterplanUpload.value = ''; masterplanUpload.click(); });
  secGlobal.querySelector('#iTheme').addEventListener('change', (e) => applyGlobalTheme(e.target.value));
  secGlobal.querySelector('#iGlobalBg').addEventListener('change', (e) => applyGlobalBackdrop(e.target.value, true));
  secGlobal.querySelector('#iBtnRevertOriginStyle')?.addEventListener('click', () => {
    const styles = deck.global.savedStyles || [];
    const target = styles.find((x) => x.id === 'project-origin') || styles[0];
    if (!target) { showToast('当前尚无已保存的方案原定风格，可先点击「存为方案专属风格」', 2600); return; }
    applySavedProjectStyle(target.id);
  });
  secGlobal.querySelector('#iBtnSaveProjectStyle')?.addEventListener('click', () => {
    const defName = `${deck.meta?.title || '本方案'}专属风格 ${((deck.global.savedStyles || []).length) + 1}`;
    const name = window.prompt('请输入本方案专属风格名称（将完整保存当前配色与逐页底图顺序）：', defName);
    if (!name || !name.trim()) return;
    const id = `custom-${Date.now().toString(36)}`;
    commitChange(() => {
      deck.global.savedStyles = deck.global.savedStyles || [];
      deck.global.savedStyles.push(captureCurrentProjectStyle(id, name.trim()));
      deck.global.backdropPreset = `saved:${id}`;
    }, { rerenderAll: true });
    showToast(`已保存专属风格「★ ${name.trim()}」，随时可在顶栏或右侧一键切回`, 2800);
  });
  secGlobal.querySelector('#iBtnGlobalBgUp').addEventListener('click', () => { globalBgUpload.value = ''; globalBgUpload.click(); });
  secGlobal.querySelector('#iLogoMode').addEventListener('change', (e) => {
    commitChange(() => { deck.global.logoMode = e.target.value; }, { rerenderAll: true });
  });
  secGlobal.querySelector('#iBtnLogoUp').addEventListener('click', () => { logoUpload.value = ''; logoUpload.click(); });

  // 1b. 若选中了文本框，显示字号防溢出微调卡 (A- / 100% / A+)
  if (selectedTextBind) {
    const curScale = Number(slide.data?._fontScale?.[selectedTextBind] || 1);
    const secFs = document.createElement('div');
    secFs.className = 'insp-section';
    secFs.innerHTML = `
      <div class="insp-sec-title"><span>当前文本字号微调（防溢出）</span><span>${Math.round(curScale * 100)}%</span></div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
        <button id="iBtnFsDown" class="qa-btn">A− 缩小</button>
        <button id="iBtnFsReset" class="qa-btn">100%</button>
        <button id="iBtnFsUp" class="qa-btn">A+ 放大</button>
      </div>`;
    inspBody.appendChild(secFs);
    const setScale = (v) => {
      const clamped = Math.max(0.65, Math.min(1.4, Math.round(v * 100) / 100));
      commitChange(() => {
        slide.data._fontScale = slide.data._fontScale || {};
        if (Math.abs(clamped - 1) < 0.01) delete slide.data._fontScale[selectedTextBind];
        else slide.data._fontScale[selectedTextBind] = clamped;
      });
    };
    secFs.querySelector('#iBtnFsDown').addEventListener('click', () => setScale(curScale - 0.08));
    secFs.querySelector('#iBtnFsUp').addEventListener('click', () => setScale(curScale + 0.08));
    secFs.querySelector('#iBtnFsReset').addEventListener('click', () => setScale(1));
  }

  // 2. 同类母版页内一键切换 & 历史旧图快选对比
  const histImgs = deck.history?.images || [];
  if (['T05A', 'T05B', 'T06', 'T12'].includes(slide.type)) {
    const secSwap = document.createElement('div');
    secSwap.className = 'insp-section';
    if (slide.type === 'T05A' || slide.type === 'T05B') {
      const histPickerHtml = (slide.type === 'T05B' && histImgs.length) ? `
        <div class="insp-field" style="border-top:1px solid rgba(255,255,255,0.08);padding-top:6px;">
          <label>从历史旧图一键填入「修改前」</label>
          <div style="display:grid;grid-template-columns:1fr auto auto;gap:5px;">
            <select id="iHistSrc">${histImgs.map((h) => `<option value="${h.src}">${h.label} (${h.savedAt.slice(5, 16)})</option>`).join('')}</select>
            <select id="iHistCardIdx" style="width:62px;">${(slide.data.cards || []).map((_, ci) => `<option value="${ci}">第${ci + 1}条</option>`).join('')}</select>
            <button id="iBtnApplyHistT05B" class="qa-btn primary">填入</button>
          </div>
        </div>` : '';
      secSwap.innerHTML = `
        <div class="insp-sec-title">评审纪要版式切换 & 自动分页快建</div>
        <div class="insp-chip-row">
          <button class="insp-chip ${slide.type === 'T05A' ? 'active' : ''}" data-sw="T05A">T05A 深底双栏纯文</button>
          <button class="insp-chip ${slide.type === 'T05B' ? 'active' : ''}" data-sw="T05B">T05B 图文闭环</button>
        </div>
        <div class="insp-field">
          <label>粘贴会议纪要一键拆条（T05B 超 6 条自动分页续页！）</label>
          <textarea id="iMinutesPaste" placeholder="1. 主入口太绕需调整&#10;回复：已改为直入式&#10;2. 屋顶第五立面需优化&#10;回复：已补充绿篱收边"></textarea>
        </div>
        <button id="iBtnParseMin" class="qa-btn primary insp-btn-full">一键拆条填入（超 6 条自动续页）</button>
        ${histPickerHtml}`;
      inspBody.appendChild(secSwap);
      secSwap.querySelectorAll('[data-sw]').forEach((b) => b.addEventListener('click', () => swapMinutesLayout(slide, b.dataset.sw)));
      secSwap.querySelector('#iBtnParseMin').addEventListener('click', () => {
        const txt = secSwap.querySelector('#iMinutesPaste').value.trim();
        if (!txt) return;
        parseMinutesIntoSlide(slide, txt);
      });
      secSwap.querySelector('#iBtnApplyHistT05B')?.addEventListener('click', () => {
        const src = secSwap.querySelector('#iHistSrc').value;
        const ci = Number(secSwap.querySelector('#iHistCardIdx').value);
        if (!src || !slide.data.cards?.[ci]) return;
        commitChange(() => { slide.data.cards[ci].before = src; });
        showToast(`已将历史旧图填入第 ${ci + 1} 条「修改前」`);
      });
    } else if (slide.type === 'T06') {
      const histPickerHtml = histImgs.length ? `
        <div class="insp-field" style="border-top:1px solid rgba(255,255,255,0.08);padding-top:6px;">
          <label>从历史旧图库一键填入「修改前方案」</label>
          <div style="display:grid;grid-template-columns:1fr auto;gap:6px;">
            <select id="iHistSrcT06">${histImgs.map((h) => `<option value="${h.src}">${h.label} (${h.savedAt.slice(5, 16)})</option>`).join('')}</select>
            <button id="iBtnApplyHistT06" class="qa-btn primary">填入左图</button>
          </div>
        </div>` : '';
      secSwap.innerHTML = `
        <div class="insp-sec-title">设计调整对比（会议纪要大图延续）</div>
        <div class="insp-chip-row">
          <button class="insp-chip ${slide.data.orientation !== 'vertical' ? 'active' : ''}" data-ori="horizontal">左右 50/50 对比</button>
          <button class="insp-chip ${slide.data.orientation === 'vertical' ? 'active' : ''}" data-ori="vertical">上下宽幅对比</button>
        </div>
        ${histPickerHtml}`;
      inspBody.appendChild(secSwap);
      secSwap.querySelectorAll('[data-ori]').forEach((b) => b.addEventListener('click', () => {
        commitChange(() => { slide.data.orientation = b.dataset.ori; });
      }));
      secSwap.querySelector('#iBtnApplyHistT06')?.addEventListener('click', () => {
        const src = secSwap.querySelector('#iHistSrcT06').value;
        if (!src) return;
        commitChange(() => { slide.data.left.img = src; });
        showToast('已从历史旧图库一键填入「修改前方案」');
      });
    } else if (slide.type === 'T12') {
      secSwap.innerHTML = `
        <div class="insp-sec-title">表格样式 & Excel 一键导入</div>
        <div class="insp-chip-row">
          <button class="insp-chip ${slide.data.mode !== 'dark' ? 'active' : ''}" data-m="cost">三联工程概算表</button>
          <button class="insp-chip ${slide.data.mode === 'dark' ? 'active' : ''}" data-m="dark">深色极简策略表</button>
        </div>
        <div class="insp-field">
          <label>导入目标表格</label>
          <select id="iExcelTarget">
            <option value="summaryRows" ${excelTargetKey === 'summaryRows' ? 'selected' : ''}>汇总表</option>
            <option value="leftRows" ${excelTargetKey === 'leftRows' ? 'selected' : ''}>左表（展示区估算）</option>
            <option value="rightRows" ${excelTargetKey === 'rightRows' ? 'selected' : ''}>右表（大区估算）</option>
            <option value="darkRows" ${excelTargetKey === 'darkRows' ? 'selected' : ''}>深色分期策略表</option>
          </select>
        </div>
        <button id="iBtnExcelFile" class="qa-btn primary insp-btn-full">上传 .xlsx / .csv 导入表格</button>
        <div class="insp-field">
          <label>或直接从 Excel 复制粘贴 (Ctrl+V)</label>
          <textarea id="iExcelPaste" placeholder="直接粘贴 Excel 选中的多行多列数据..."></textarea>
        </div>
        <button id="iBtnExcelPaste" class="qa-btn insp-btn-full">解析粘贴内容并覆盖目标表</button>`;
      inspBody.appendChild(secSwap);
      secSwap.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => commitChange(() => { slide.data.mode = b.dataset.m; })));
      secSwap.querySelector('#iExcelTarget').addEventListener('change', (e) => { excelTargetKey = e.target.value; });
      secSwap.querySelector('#iBtnExcelFile').addEventListener('click', () => { excelUpload.value = ''; excelUpload.click(); });
      secSwap.querySelector('#iBtnExcelPaste').addEventListener('click', async () => {
        const text = secSwap.querySelector('#iExcelPaste').value.trim();
        if (!text) return;
        const r = await fetch('api/parse-excel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
        const j = await r.json();
        if (j.ok && j.rows?.length) {
          commitChange(() => { slide.data[excelTargetKey] = j.rows; });
          showToast(`已从剪贴板导入 ${j.rows.length} 行表格数据`);
        }
      });
    }
  }

  // 2b. T01 封面文字排版 3 种版式切换
  if (slide.type === 'T01') {
    const curLayout = slide.data.layout || 'classic';
    const secT01 = document.createElement('div');
    secT01.className = 'insp-section';
    secT01.innerHTML = `
      <div class="insp-sec-title">封面文字排版风格（3 套高定版式）</div>
      <div class="insp-chip-row">
        ${T01_COVER_LAYOUTS.map((lo) => `<button class="insp-chip ${curLayout === lo.id ? 'active' : ''}" data-t01lo="${lo.id}">${lo.label}</button>`).join('')}
      </div>
      <div class="insp-hint">${(T01_COVER_LAYOUTS.find((x) => x.id === curLayout) || T01_COVER_LAYOUTS[0]).desc}</div>`;
    inspBody.appendChild(secT01);
    secT01.querySelectorAll('[data-t01lo]').forEach((b) => b.addEventListener('click', () => {
      commitChange(() => { slide.data.layout = b.dataset.t01lo; });
    }));
  }

  // 2c. T08 客群分析 6 大市场客群预设一键套用（同步切换专属 6 张生活实景图 + 需求柱 + 标签）
  if (slide.type === 'T08') {
    const curPre = slide.data.audiencePreset || 'luxury-elite';
    const secT08 = document.createElement('div');
    secT08.className = 'insp-section';
    secT08.innerHTML = `
      <div class="insp-sec-title">客群类型预设（6 大主流住宅客群 · 图文同步）</div>
      <div class="insp-field">
        <label>一键套用对应客群的 6 张专属实景配图 + 需求柱 + 标签</label>
        <select id="iT08Preset">
          ${T08_AUDIENCE_PRESETS.map((p) => `<option value="${p.id}" ${curPre === p.id ? 'selected' : ''}>${p.label}</option>`).join('')}
        </select>
      </div>
      <div class="insp-chip-row">
        ${T08_AUDIENCE_PRESETS.map((p) => `<button class="insp-chip ${curPre === p.id ? 'active' : ''}" data-t08p="${p.id}">${p.label.split(' · ')[0]}</button>`).join('')}
      </div>
      <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;cursor:pointer;">
        <input id="iT08SwapImgs" type="checkbox" checked /> 切换预设时同步替换 6 张客群专属实景图
      </label>
      <div class="insp-hint">6 类客群内置 36 张独立实景配图（library/audiences/），套用后仍可双击改字或拖图微调。</div>`;
    inspBody.appendChild(secT08);
    const applyAudiencePreset = (pid) => {
      const preset = T08_AUDIENCE_PRESETS.find((x) => x.id === pid);
      if (!preset) return;
      const swapImgs = secT08.querySelector('#iT08SwapImgs')?.checked !== false;
      commitChange(() => {
        slide.data.audiencePreset = preset.id;
        slide.data.pillars = preset.pillars.map((p) => ({ ...p }));
        const curGal = Array.isArray(slide.data.gallery) ? slide.data.gallery : [];
        slide.data.gallery = preset.labels.map((lbl, idx) => ({
          img: swapImgs
            ? (preset.images?.[idx] || `library/audiences/${preset.id}/0${idx + 1}.jpg`)
            : (curGal[idx]?.img || preset.images?.[idx] || `library/audiences/${preset.id}/0${idx + 1}.jpg`),
          label: lbl,
          focal: swapImgs ? { ...DEFAULT_IMAGE_ADJUST } : (curGal[idx]?.focal || { ...DEFAULT_IMAGE_ADJUST }),
        }));
      });
      showToast(`已切换「${preset.label}」并同步更新 6 张专属实景图`);
    };
    secT08.querySelector('#iT08Preset').addEventListener('change', (e) => applyAudiencePreset(e.target.value));
    secT08.querySelectorAll('[data-t08p]').forEach((b) => b.addEventListener('click', () => applyAudiencePreset(b.dataset.t08p)));
  }

  // 2d. T14 区位与基地解读 · 建筑刊排 vs 规划表格/图纸截图模式
  if (slide.type === 'T14') {
    const curMode = slide.data.rightMode || 'editorial';
    const curFit = slide.data.tableFit === 'cover' ? 'cover' : 'contain';
    const secT14 = document.createElement('div');
    secT14.className = 'insp-section';
    secT14.innerHTML = `
      <div class="insp-sec-title">右侧信息排版 & 规划表格/图纸上传</div>
      <div class="insp-chip-row">
        <button class="insp-chip ${curMode !== 'table-image' ? 'active' : ''}" data-t14m="editorial">建筑刊排指标带</button>
        <button class="insp-chip ${curMode === 'table-image' ? 'active' : ''}" data-t14m="table-image">规划表格 / 图纸截图</button>
      </div>
      <button id="iBtnT14UpTable" class="qa-btn primary insp-btn-full">上传规划经济技术指标表 / 规划图纸</button>
      ${curMode === 'table-image' ? `
        <div class="insp-chip-row">
          <button class="insp-chip ${curFit === 'contain' ? 'active' : ''}" data-t14fit="contain">完整显示（不裁切表格）</button>
          <button class="insp-chip ${curFit === 'cover' ? 'active' : ''}" data-t14fit="cover">填满裁切</button>
        </div>` : ''}
      <div class="insp-hint">支持直接上传甲方规划指标表截图或控规图纸，也可随时切换回建筑刊排无框指标带。</div>`;
    inspBody.appendChild(secT14);
    secT14.querySelectorAll('[data-t14m]').forEach((b) => b.addEventListener('click', () => {
      commitChange(() => { slide.data.rightMode = b.dataset.t14m; });
    }));
    secT14.querySelectorAll('[data-t14fit]').forEach((b) => b.addEventListener('click', () => {
      commitChange(() => { slide.data.tableFit = b.dataset.t14fit; });
    }));
    secT14.querySelector('#iBtnT14UpTable').addEventListener('click', () => {
      slide.data.rightMode = 'table-image';
      selectedImgPath = 'tableImg';
      selectedFocalPath = 'tableFocal';
      singleImgUpload.value = '';
      singleImgUpload.click();
    });
  }

  // 3. T09 彩平与 12 类分析图闭环工作台
  if (slide.type === 'T09') renderT09Inspector(slide);

  // 4. T10 效果图所见即所得小地图控制
  if (slide.type === 'T10') {
    const secT10 = document.createElement('div');
    secT10.className = 'insp-section';
    secT10.innerHTML = `
      <div class="insp-sec-title">右下角彩平缩略图 · 局部放大与视点</div>
      <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;cursor:pointer;">
        <input id="iT10GlobalMini" type="checkbox" ${slide.data.useGlobalMinimap !== false ? 'checked' : ''} /> 同步使用全局项目总平面（一换全变）
      </label>
      <div class="insp-chip-row">
        <button class="insp-chip ${t10Interact === 'pan' ? 'active' : ''}" data-mm="pan">${iconHtml('hand', 'sm')} 拖拽选局部区域</button>
        <button class="insp-chip ${t10Interact === 'cone' ? 'active' : ''}" data-mm="cone">${iconHtml('crosshair', 'sm')} 点击小图落机位</button>
      </div>
      <div class="insp-field">
        <label><span>局部放大倍率</span><strong>${Number(slide.data.zoom ?? 1).toFixed(1)}x</strong></label>
        <input id="iT10Zoom" type="range" min="1" max="4" step="0.1" value="${slide.data.zoom ?? 1}" />
      </div>
      <div class="insp-field">
        <label><span>视角锥朝向角度</span><strong>${slide.data.coneAngle ?? -32}°</strong></label>
        <input id="iT10Angle" type="range" min="-180" max="180" step="2" value="${slide.data.coneAngle ?? -32}" />
      </div>
      <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:#cfd4dc;cursor:pointer;">
        <input id="iT10Note" type="checkbox" ${slide.data.showNote ? 'checked' : ''} /> 显示左上角节点说明浮卡
      </label>`;
    inspBody.appendChild(secT10);
    secT10.querySelector('#iT10GlobalMini').addEventListener('change', (e) => {
      commitChange(() => {
        slide.data.useGlobalMinimap = e.target.checked;
        if (e.target.checked && deck.global.masterplanImg) slide.data.minimapImg = deck.global.masterplanImg;
      });
    });
    secT10.querySelectorAll('[data-mm]').forEach((b) => b.addEventListener('click', () => {
      t10Interact = b.dataset.mm; renderActiveSlide(); renderInspector();
    }));
    secT10.querySelector('#iT10Zoom').addEventListener('input', (e) => { slide.data.zoom = Number(e.target.value); renderActiveAndThumb(); });
    secT10.querySelector('#iT10Zoom').addEventListener('change', scheduleAutoSave);
    secT10.querySelector('#iT10Angle').addEventListener('input', (e) => { slide.data.coneAngle = Number(e.target.value); renderActiveAndThumb(); });
    secT10.querySelector('#iT10Angle').addEventListener('change', scheduleAutoSave);
    secT10.querySelector('#iT10Note').addEventListener('change', (e) => commitChange(() => { slide.data.showNote = e.target.checked; }));
  }

  // 5. T11A 多图自动排版 + 可视化拖拽换位缩略图 + 空槽加号上传 + 删图/跨页移图 + 独立分栏重置
  if (slide.type === 'T11A') {
    const sec11A = document.createElement('div');
    sec11A.className = 'insp-section';
    const items = slide.data.items || [];
    const curCount = Math.max(1, Math.min(8, slide.data.count || items.length || 5));
    const curLayout = slide.data.layout || '';
    const hasCustomSplit = !!(slide.data.gridCols || slide.data.gridRows || slide.data.colRows);
    const spec = getT11aTrackSpec(curCount, curLayout, slide.data.gridCols, slide.data.gridRows, slide.data.colRows);

    const renderMiniCell = (i) => {
      const it = items[i] || { img: '' };
      if (!it.img) {
        return `
          <div class="t11a-mini-cell is-empty" draggable="true" data-mini-idx="${i}" data-mini-empty="1" title="点击上传或拖入图片到槽位 ${i + 1}">
            <div class="t11a-mini-empty-inner"><span>+</span><small>加图</small></div>
            <span class="t11a-mini-num">${i + 1}</span>
            <div class="t11a-mini-acts">
              <button type="button" class="t11a-mini-btn is-del" data-mini-del="${i}" title="删除此空槽并自动重排">✕</button>
            </div>
          </div>`;
      }
      return `
        <div class="t11a-mini-cell${selectedImgPath === `items.${i}.img` ? ' is-selected' : ''}" draggable="true" data-mini-idx="${i}" title="拖动到另一格可互换位置；点击选中调图">
          <img src="${it.img}" alt="图${i + 1}" draggable="false" />
          <span class="t11a-mini-num">${i + 1}</span>
          <div class="t11a-mini-acts">
            <button type="button" class="t11a-mini-btn" data-mini-next="${i}" title="移至下一页拼图">→下页</button>
            <button type="button" class="t11a-mini-btn is-del" data-mini-del="${i}" title="删除本图并自动重排">✕</button>
          </div>
        </div>`;
    };

    let miniGridStyle = '';
    let miniInnerHtml = '';
    if (spec.isIndependentColGrid) {
      miniGridStyle = `grid-template-columns:${spec.cols.map((v) => `${v}fr`).join(' ')};grid-template-rows:minmax(0,1fr);`;
      miniInnerHtml = `
        <div class="t11a-mini-col" style="grid-template-rows:minmax(0,${spec.colRows[0][0]}fr) minmax(0,${spec.colRows[0][1]}fr);">
          ${renderMiniCell(0)}${renderMiniCell(2)}
        </div>
        <div class="t11a-mini-col" style="grid-template-rows:minmax(0,${spec.colRows[1][0]}fr) minmax(0,${spec.colRows[1][1]}fr);">
          ${renderMiniCell(1)}${renderMiniCell(3)}
        </div>`;
    } else {
      miniGridStyle = [
        spec.canResizeCols && spec.cols.length > 1 ? `grid-template-columns:${spec.cols.map((v) => `${v}fr`).join(' ')}` : '',
        spec.canResizeRows && spec.rows.length > 1 ? `grid-template-rows:${spec.rows.map((v) => `minmax(0,${v}fr)`).join(' ')}` : '',
      ].filter(Boolean).join(';');
      miniInnerHtml = Array.from({ length: curCount }, (_, i) => renderMiniCell(i)).join('');
    }

    sec11A.innerHTML = `
      <div class="insp-sec-title">
        <span>多图自由排版与拖拽换位</span>
        <div style="display:flex;gap:4px;">
          ${curCount < 8 ? '<button id="iBtnAddT11aSlot" class="qa-btn" style="height:22px;font-size:11px;">+ 加1图</button>' : ''}
          ${hasCustomSplit ? '<button id="iBtnResetT11aSplit" class="qa-btn" style="height:22px;font-size:11px;">重置分栏</button>' : ''}
        </div>
      </div>
      <div class="insp-chip-row">
        ${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<button class="insp-chip ${curCount === n ? 'active' : ''}" data-n="${n}">${n}图</button>`).join('')}
      </div>
      ${curCount === 4 ? `
        <div class="insp-chip-row" style="margin-top:2px;">
          <button class="insp-chip ${curLayout !== '4-hero2' ? 'active' : ''}" data-t11a-lay="">四宫格（左右独立分缝）</button>
          <button class="insp-chip ${curLayout === '4-hero2' ? 'active' : ''}" data-t11a-lay="4-hero2">左2大右2小</button>
        </div>` : ''}
      <div class="t11a-mini-head">
        <span>拖缩略图可互换 · 点「+」或拖入桌面图片即增图 · 画布缝隙直拖改比例</span>
      </div>
      <div class="t11a-mini-map${spec.isIndependentColGrid ? ' is-col-stack' : ''}" data-count="${curCount}"${curLayout ? ` data-layout="${curLayout}"` : ''}${miniGridStyle ? ` style="${miniGridStyle}"` : ''}>
        ${miniInnerHtml}
      </div>
      <button id="iBtnT11aBatch" class="qa-btn primary insp-btn-full">批量上传 2~8 张图并自动重排</button>`;
    inspBody.appendChild(sec11A);

    sec11A.querySelectorAll('[data-n]').forEach((b) => b.addEventListener('click', () => commitChange(() => {
      const nextN = Number(b.dataset.n);
      slide.data.count = nextN;
      padT11aItems(slide, nextN);
      delete slide.data.layout;
      delete slide.data.gridCols;
      delete slide.data.gridRows;
      delete slide.data.colRows;
    })));
    sec11A.querySelector('#iBtnAddT11aSlot')?.addEventListener('click', () => commitChange(() => {
      const nextN = Math.min(8, curCount + 1);
      slide.data.count = nextN;
      padT11aItems(slide, nextN);
      delete slide.data.layout;
      delete slide.data.gridCols;
      delete slide.data.gridRows;
      delete slide.data.colRows;
    }));
    sec11A.querySelectorAll('[data-t11a-lay]').forEach((b) => b.addEventListener('click', () => commitChange(() => {
      slide.data.layout = b.dataset.t11aLay || '';
      delete slide.data.gridCols;
      delete slide.data.gridRows;
      delete slide.data.colRows;
    })));
    sec11A.querySelector('#iBtnResetT11aSplit')?.addEventListener('click', () => commitChange(() => {
      delete slide.data.gridCols;
      delete slide.data.gridRows;
      delete slide.data.colRows;
    }));
    sec11A.querySelector('#iBtnT11aBatch').addEventListener('click', () => { t11aBatchUpload.value = ''; t11aBatchUpload.click(); });

    // 可视化缩略图拖拽互换顺序 + 空槽点击上传/桌面拖入 + 移至下页 + 删除自动重排
    let dragFromIdx = null;
    sec11A.querySelectorAll('.t11a-mini-cell').forEach((cell) => {
      const idx = Number(cell.dataset.miniIdx);
      const isEmpty = cell.dataset.miniEmpty === '1';
      cell.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (isEmpty) {
          padT11aItems(slide, idx + 1);
          selectedImgPath = `items.${idx}.img`;
          selectedFocalPath = `items.${idx}.focal`;
          singleImgUpload.value = '';
          singleImgUpload.click();
          return;
        }
        selectedImgPath = `items.${idx}.img`;
        selectedFocalPath = `items.${idx}.focal`;
        renderActiveSlide();
        renderInspector();
      });
      cell.addEventListener('dragstart', (e) => {
        dragFromIdx = idx;
        cell.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(idx));
        }
      });
      cell.addEventListener('dragend', () => {
        dragFromIdx = null;
        sec11A.querySelectorAll('.t11a-mini-cell').forEach((c) => c.classList.remove('is-dragging', 'is-drop-target'));
      });
      cell.addEventListener('dragover', (e) => {
        const hasFiles = e.dataTransfer?.types?.includes('Files');
        if (!hasFiles && (dragFromIdx === null || dragFromIdx === idx)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = hasFiles ? 'copy' : 'move';
        cell.classList.add('is-drop-target');
      });
      cell.addEventListener('dragleave', () => cell.classList.remove('is-drop-target'));
      cell.addEventListener('drop', async (e) => {
        e.preventDefault();
        cell.classList.remove('is-drop-target');
        const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
        if (files.length) {
          try {
            showToast(`正在上传图片至槽位 ${idx + 1}...`, 1800);
            const uploaded = await uploadImageFile(files[0]);
            commitChange(() => {
              padT11aItems(slide, idx + 1);
              slide.data.items[idx].img = uploaded.src;
              slide.data.items[idx].focal = { ...DEFAULT_IMAGE_ADJUST };
            });
            showToast(`已替换/添加图片至槽位 ${idx + 1}`, 2200);
          } catch (err) { showToast(`上传失败：${err.message}`); }
          return;
        }
        const from = dragFromIdx !== null ? dragFromIdx : Number(e.dataTransfer?.getData('text/plain'));
        if (Number.isFinite(from) && from !== idx) {
          padT11aItems(slide, Math.max(from, idx) + 1);
          swapT11aSlots(from, idx);
        }
      });
    });
    sec11A.querySelectorAll('[data-mini-del]').forEach((btn) => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteT11aSlot(Number(btn.dataset.miniDel));
    }));
    sec11A.querySelectorAll('[data-mini-next]').forEach((btn) => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      moveT11aSlotToAdjacentSlide(Number(btn.dataset.miniNext), 1);
    }));
  }

  // 6. T11B 动态扫描本地气候带苗木库
  if (slide.type === 'T11B') {
    const sec11B = document.createElement('div');
    sec11B.className = 'insp-section';
    const regs = Object.values(library.plants || {});
    const curReg = library.plants?.[slide.data.region] || regs[0];
    sec11B.innerHTML = `
      <div class="insp-sec-title">项目所在地 · 本土苗木库自动适配</div>
      <div class="insp-field">
        <label>实时扫描自 landscape-ppt-library/plants/</label>
        <select id="iPlantReg">
          ${regs.map((r) => `<option value="${r.id}" ${r.id === slide.data.region ? 'selected' : ''}>${r.name}</option>`).join('')}
        </select>
      </div>
      <div class="insp-hint">${curReg?.climate || ''}</div>
      <button id="iBtnRefreshLib" class="qa-btn insp-btn-full">重新扫描本地素材库</button>`;
    inspBody.appendChild(sec11B);
    sec11B.querySelector('#iPlantReg').addEventListener('change', (e) => {
      const rObj = library.plants[e.target.value];
      if (!rObj) return;
      commitChange(() => {
        slide.data.region = rObj.id;
        slide.data.regionLabel = rObj.name;
        deck.meta.region = rObj.id;
        slide.data.rows = rObj.rows.map((r) => ({ ...r, items: r.items.slice(0, r.cat === '林带树' ? 5 : 4).map((x) => ({ ...x })) }));
      });
      showToast(`已适配 ${rObj.name} 本土乔木库`);
    });
    sec11B.querySelector('#iBtnRefreshLib').addEventListener('click', async () => {
      await loadLibrary(); renderInspector(); showToast('已重新扫描本地 landscape-ppt-library');
    });
  }

  if (slide.type === 'T15') {
    const cnt = Math.max(3, Math.min(5, Number(slide.data.count || 4)));
    const sec15 = document.createElement('div');
    sec15.className = 'insp-section';
    sec15.innerHTML = `
      <div class="insp-sec-title">产品策略柱列数（3~5列自适应）</div>
      <div class="insp-chip-row">
        ${[3, 4, 5].map((n) => `<button class="insp-chip ${cnt === n ? 'active' : ''}" data-t15c="${n}">${n} 列策略柱</button>`).join('')}
      </div>
      <div class="insp-hint">画布内双击编号/标题/描述即可直接改字，拖图可替换每列氛围竖图。</div>`;
    inspBody.appendChild(sec15);
    sec15.querySelectorAll('[data-t15c]').forEach((b) => b.addEventListener('click', () => {
      const n = Number(b.dataset.t15c);
      commitChange(() => {
        slide.data.count = n;
        slide.data.pillars = slide.data.pillars || [];
        while (slide.data.pillars.length < n) {
          const i = slide.data.pillars.length;
          slide.data.pillars.push({ num: String(i + 1).padStart(2, '0'), title: `核心价值 ${i + 1}`, en: 'VALUE PILLAR', img: `library/samples/dna_${(i % 4) + 1}.jpg`, desc: '点击填写策略要点', focal: { x: 50, y: 50, zoom: 1 } });
        }
      });
    }));
  }

  if (slide.type === 'T16') {
    const cp = slide.data.cartouchePos || 'br';
    const sec16 = document.createElement('div');
    sec16.className = 'insp-section';
    sec16.innerHTML = `
      <div class="insp-sec-title">节点放大平面 · 指北针与比例尺位置</div>
      <div class="insp-chip-row">
        <button class="insp-chip ${cp === 'br' ? 'active' : ''}" data-t16cp="br">彩平右下</button>
        <button class="insp-chip ${cp === 'tr' ? 'active' : ''}" data-t16cp="tr">彩平右上</button>
        <button class="insp-chip ${cp === 'bl' ? 'active' : ''}" data-t16cp="bl">彩平左下</button>
      </div>
      <div class="insp-hint">支持点击放大平面后在下方的「构图调焦」滑块局部放大，底部 4 项面积指标可双击直接修改。</div>`;
    inspBody.appendChild(sec16);
    sec16.querySelectorAll('[data-t16cp]').forEach((b) => b.addEventListener('click', () => {
      commitChange(() => { slide.data.cartouchePos = b.dataset.t16cp; });
    }));
  }

  // 7. 选中图片的 PPT/InDesign 级构图与调色（底图支持清晰的「全局统一调图 | 本页独立调图」左右双态切换）
  const isBgSlide = ['T01', 'T02', 'T03', 'T04', 'T13'].includes(slide.type);
  const autoBgSelected = isBgSlide && !selectedImgPath;
  const effImgPath = selectedImgPath || (autoBgSelected ? 'bg' : null);
  const effFocalPath = selectedFocalPath || (autoBgSelected ? 'bgFocal' : null);

  if (effImgPath && effFocalPath) {
    const isEditingBackdrop = isBgSlide && effImgPath === 'bg';
    const followGlobalBg = isEditingBackdrop && slide.data.useGlobalBgAdjust !== false;
    const syncedBgPages = deck.slides.filter((s) => ['T01', 'T02', 'T03', 'T04', 'T13'].includes(s.type) && s.data?.useGlobalBgAdjust !== false).length;
    const secFocal = document.createElement('div');
    secFocal.className = 'insp-section';
    secFocal.innerHTML = `
      <div class="insp-sec-title">
        <span>${isEditingBackdrop ? '模板底图 · 构图与调色' : '选中图片 · InDesign 框内裁剪与调色'}</span>
        <button id="iBtnResetFocal" class="qa-btn" style="height:22px;font-size:11px;">重置</button>
      </div>
      ${isEditingBackdrop ? `
        <div class="bg-scope-seg" role="tablist" aria-label="底图调图范围">
          <button type="button" class="bg-scope-btn ${followGlobalBg ? 'active' : ''}" data-bg-scope="global">全局统一调图</button>
          <button type="button" class="bg-scope-btn ${!followGlobalBg ? 'active' : ''}" data-bg-scope="local">本页独立调图</button>
        </div>
        <div class="insp-hint" id="iBgScopeHint">${followGlobalBg
          ? `● 全局模式：拖动下方滑块将同步调整全套 ${syncedBgPages} 页跟随全局的底图`
          : '● 单页模式：仅调整本页底图，不影响其他封面/目录/扉页'}</div>` : `
        <div class="insp-hint">画框固定不动，拖动 X/Y 平移图片内层展示未显示区域，绝不露黑边。</div>`}
      <div id="iLinkStripMount"></div>
      <div id="iFocalSlidersMount" style="display:flex;flex-direction:column;gap:8px;"></div>`;
    inspBody.appendChild(secFocal);
    const resolvedEffSrc = (() => {
      const direct = getByPath(slide.data, effImgPath);
      if (direct) return direct;
      if (effImgPath === 'bg') {
        if (slide.type === 'T01') return deck.global?.backdropCover || '';
        if (slide.type === 'T13') return deck.global?.backdropEnding || '';
        return deck.global?.backdropDivider || '';
      }
      if (effImgPath === 'planImg' || effImgPath === 'mapImg') return deck.global?.masterplanImg || '';
      return '';
    })();
    linksManagerCtrl?.appendInspectorLinkStrip?.(secFocal.querySelector('#iLinkStripMount'), slide, effImgPath, resolvedEffSrc);

    if (isEditingBackdrop) {
      secFocal.querySelectorAll('[data-bg-scope]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const wantGlobal = btn.dataset.bgScope === 'global';
          if (wantGlobal === (slide.data.useGlobalBgAdjust !== false)) return;
          commitChange(() => {
            slide.data.useGlobalBgAdjust = wantGlobal;
            if (!wantGlobal && !slide.data.bgFocal) {
              slide.data.bgFocal = { ...DEFAULT_IMAGE_ADJUST, ...(deck.global.backdropFocal || {}) };
            }
          });
          showToast(wantGlobal ? '已切换至【全局统一调图】：改动将同步全部底图页' : '已切换至【本页独立调图】：仅作用于当前页', 2000);
        });
      });
    }

    const getCurFocal = () => (isEditingBackdrop
      ? resolveEffectiveBgFocal(slide.data, deck.global)
      : (getByPath(slide.data, effFocalPath) || DEFAULT_IMAGE_ADJUST));

    mountImageAdjustControls(
      secFocal.querySelector('#iFocalSlidersMount'),
      getCurFocal,
      (patch) => {
        if (isEditingBackdrop && slide.data.useGlobalBgAdjust !== false) {
          // 左侧「全局统一调图」：直接修改全局 backdropFocal 并同步刷新所有底图页！
          deck.global.backdropFocal = { ...DEFAULT_IMAGE_ADJUST, ...(deck.global.backdropFocal || {}), ...patch };
          renderActiveSlide();
          deck.slides.forEach((sl, idx) => {
            if (['T01', 'T02', 'T03', 'T04', 'T13'].includes(sl.type)) refreshThumb(idx);
          });
        } else {
          // 右侧「本页独立调图」或普通内容图：仅修改当前页当前图片
          const next = { ...DEFAULT_IMAGE_ADJUST, ...(getByPath(slide.data, effFocalPath) || {}), ...patch };
          setByPath(slide.data, effFocalPath, next);
          renderActiveSlide();
          refreshThumb(currentIdx);
        }
      },
      () => scheduleAutoSave(),
      null
    );

    secFocal.querySelector('#iBtnResetFocal').addEventListener('click', () => commitChange(() => {
      if (isEditingBackdrop && slide.data.useGlobalBgAdjust !== false) {
        deck.global.backdropFocal = { ...DEFAULT_IMAGE_ADJUST };
      } else if (isEditingBackdrop) {
        slide.data.bgFocal = { ...DEFAULT_IMAGE_ADJUST };
      } else {
        setByPath(slide.data, effFocalPath, { ...DEFAULT_IMAGE_ADJUST });
      }
    }, { rerenderAll: isEditingBackdrop && slide.data.useGlobalBgAdjust !== false }));
  }

  // 8. 当前页所有图片槽位清单
  const slideDom = deckEl.querySelector('.slide');
  const imgs = slideDom ? Array.from(slideDom.querySelectorAll('img[data-img-path]')) : [];
  if (imgs.length) {
    const secImgs = document.createElement('div');
    secImgs.className = 'insp-section';
    secImgs.innerHTML = `<div class="insp-sec-title"><span>本页图片槽位（支持桌面直拖换图）</span><span style="color:#8f96a3">${imgs.length}</span></div><div class="insp-img-list"></div>`;
    const list = secImgs.querySelector('.insp-img-list');
    imgs.forEach((im) => {
      const p = im.dataset.imgPath;
      const fp = im.dataset.focalPath || null;
      const mT11a = slide.type === 'T11A' ? p.match(/^items\.(\d+)\.img$/) : null;
      const row = document.createElement('div');
      row.className = `insp-img-row${selectedImgPath === p ? ' selected' : ''}`;
      row.innerHTML = `<img src="${im.src}" alt=""/><div class="insp-img-meta">${im.dataset.slotLabel || p}</div><button class="qa-btn" data-slot-act="replace">替换</button>`;
      row.addEventListener('click', () => { selectedImgPath = p; selectedFocalPath = fp; renderActiveSlide(); renderInspector(); });
      row.querySelector('[data-slot-act="replace"]').addEventListener('click', (e) => {
        e.stopPropagation(); selectedImgPath = p; selectedFocalPath = fp;
        singleImgUpload.value = ''; singleImgUpload.click();
      });
      if (mT11a) {
        const tIdx = Number(mT11a[1]);
        const mvBtn = document.createElement('button');
        mvBtn.className = 'qa-btn';
        mvBtn.textContent = '→下页';
        mvBtn.title = '移至下一页拼图';
        mvBtn.addEventListener('click', (e) => { e.stopPropagation(); moveT11aSlotToAdjacentSlide(tIdx, 1); });
        row.appendChild(mvBtn);

        const delBtn = document.createElement('button');
        delBtn.className = 'qa-btn danger';
        delBtn.textContent = '删除';
        delBtn.title = '删除此图并自动重排';
        delBtn.addEventListener('click', (e) => { e.stopPropagation(); deleteT11aSlot(tIdx); });
        row.appendChild(delBtn);
      } else {
        const ai = document.createElement('button');
        ai.className = 'qa-btn aig-inspector';
        ai.dataset.aiSlot = p;
        ai.textContent = '✧ AI 配图';
        row.appendChild(ai);
      }
      list.appendChild(row);
    });
    inspBody.appendChild(secImgs);
  }
  proToolsCtrl?.appendInspectorSections?.(inspBody, slide);
  planScaleCtrl?.appendInspectorPlanScaleSection?.(inspBody);
  speakerNotesCtrl?.appendInspectorNotesSection?.(inspBody);
}

// ---------- T09 专属闭环属性台（新增平滑曲线开关 + 全局总平绑定开关） ----------
function renderT09Inspector(slide) {
  ensureT09ClosedLoop(slide.data);
  const d = slide.data;
  const isPlan = d.mode === 'plan';
  const modeBtns = [
    ['plan', '总平面图'], ['structure', '景观结构'], ['vehicle', '车行动线'],
    ['pedestrian', '人行动线'], ['fire', '消防分析'], ['boundary', '周界围墙'],
    ['green', '绿地核算'], ['elevation', '竖向标高'], ['utility', '管井二改'],
    ['sightline', '视线场景'], ['scale', '空间尺度'], ['visit', '参观动线']
  ];

  const secMode = document.createElement('div');
  secMode.className = 'insp-section';
  secMode.innerHTML = `
    <div class="insp-sec-title">12 类分析图模板（导出共享母版底图）</div>
    <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;cursor:pointer;">
      <input id="iT09UseGlobal" type="checkbox" ${d.useGlobalPlan !== false ? 'checked' : ''} /> 绑定全局项目总平面（改一次全套同步）
    </label>
    <div class="insp-chip-row">
      ${modeBtns.map(([k, lbl]) => `<button class="insp-chip ${d.mode === k ? 'active' : ''}" data-t09m="${k}">${lbl}</button>`).join('')}
    </div>
    <div class="insp-sec-title" style="margin-top:4px;">指北针 + 比例尺位置（彩平内置）</div>
    <div class="insp-chip-row">
      <button class="insp-chip ${d.cartouchePos === 'br' ? 'active' : ''}" data-cp="br">彩平右下</button>
      <button class="insp-chip ${d.cartouchePos === 'tr' ? 'active' : ''}" data-cp="tr">彩平右上</button>
      <button class="insp-chip ${d.cartouchePos === 'bl' ? 'active' : ''}" data-cp="bl">彩平左下</button>
    </div>`;
  inspBody.appendChild(secMode);

  secMode.querySelector('#iT09UseGlobal').addEventListener('change', (e) => {
    commitChange(() => {
      d.useGlobalPlan = e.target.checked;
      if (e.target.checked && deck.global.masterplanImg) d.planImg = deck.global.masterplanImg;
    });
  });
  secMode.querySelectorAll('[data-t09m]').forEach((b) => b.addEventListener('click', () => {
    const m = b.dataset.t09m;
    const preset = T09_VECTOR_PRESETS[m];
    draftVector = null; t09SelectedVecId = null;
    t09Interact = m === 'plan' ? 'none' : 'select';
    commitChange(() => {
      d.mode = m; d.titleZh = preset.titleZh; d.titleEn = preset.titleEn; d.dim = preset.dim; d.legendTitle = preset.legendTitle;
      if (m !== 'plan') {
        d.legendLines = cloneObj(preset.legendLines);
        d.vectors = cloneObj(preset.vectors);
        t09ActiveLegendId = d.legendLines[0]?.id || null;
      }
    });
  }));
  secMode.querySelectorAll('[data-cp]').forEach((b) => b.addEventListener('click', () => commitChange(() => { d.cartouchePos = b.dataset.cp; })));

  if (isPlan) {
    const secPin = document.createElement('div');
    secPin.className = 'insp-section';
    secPin.innerHTML = `
      <div class="insp-sec-title">彩平落点编号（联动左侧单列图例）</div>
      <div class="insp-row-2">
        <button id="iBtnPinAdd" class="qa-btn ${t09Interact === 'pin' ? 'active' : ''}">${t09Interact === 'pin' ? '● 点击彩平落点中' : '+ 点击彩平落标'}</button>
        <button id="iBtnPinPop" class="qa-btn danger">删末位标号</button>
      </div>`;
    inspBody.appendChild(secPin);
    secPin.querySelector('#iBtnPinAdd').addEventListener('click', () => {
      t09Interact = t09Interact === 'pin' ? 'none' : 'pin'; renderActiveSlide(); renderInspector();
    });
    secPin.querySelector('#iBtnPinPop').addEventListener('click', () => {
      if (!d.pins?.length) return; commitChange(() => { d.pins.pop(); });
    });
    return;
  }

  const activeLg = syncT09ActiveLegend(slide);
  const secLegend = document.createElement('div');
  secLegend.className = 'insp-section';
  const kindMap = { line: '折线', zone: '色块', dot: '点标' };
  const lgRowsHtml = (d.legendLines || []).map((lg) => {
    const cnt = (d.vectors || []).filter((v) => v.legendId === lg.id).length;
    const isAct = activeLg && activeLg.id === lg.id;
    return `
      <div class="t09-lg-row${isAct ? ' active' : ''}${lg.visible === false ? ' hidden-lg' : ''}" data-lg-row="${lg.id}">
        <input type="color" class="t09-lg-color" data-lg-color="${lg.id}" value="${lg.color || '#F79646'}" title="改色同步所有关联矢量" />
        <span class="t09-lg-name" title="${lg.label}">${lg.label}</span>
        <span class="t09-lg-badge">${kindMap[lg.kind] || '线'} · ${cnt}</span>
        <button type="button" class="t09-lg-mini" data-lg-vis="${lg.id}">${iconHtml(lg.visible === false ? 'eyeOff' : 'eye', 'sm')}</button>
        <button type="button" class="t09-lg-mini del" data-lg-del="${lg.id}">${iconHtml('close', 'sm')}</button>
      </div>`;
  }).join('');

  secLegend.innerHTML = `
    <div class="insp-sec-title">
      <span>图例与矢量闭环管理</span>
      <button type="button" id="iBtnAddLegend" class="qa-btn primary" style="height:24px;font-size:11px;padding:0 8px;">+ 新增图例并画线</button>
    </div>
    <div class="insp-row-2">
      <button type="button" id="iBtnT09Select" class="qa-btn ${t09Interact === 'select' ? 'active' : ''}">${iconHtml('cursor', 'sm')} 选择/改点/平移</button>
      <button type="button" id="iBtnT09Draw" class="qa-btn ${t09Interact === 'draw' ? 'active' : ''}">${iconHtml('annotate', 'sm')} 按当前图例绘制</button>
    </div>
    <div class="t09-lg-list">${lgRowsHtml || '<div class="insp-hint">暂无图例，点击“+ 新增图例并画线”。</div>'}</div>
    ${activeLg ? `
      <div style="border-top:1px solid rgba(255,255,255,0.08);padding-top:8px;display:flex;flex-direction:column;gap:6px;">
        <div class="insp-field"><label>当前图例名称</label><input id="iLgLabel" type="text" value="${activeLg.label || ''}" /></div>
        <div class="insp-row-2">
          <div class="insp-field">
            <label>图元形态</label>
            <select id="iLgKind">
              <option value="line" ${activeLg.kind === 'line' ? 'selected' : ''}>折线 / 弧线动线</option>
              <option value="zone" ${activeLg.kind === 'zone' ? 'selected' : ''}>闭合分区色块</option>
              <option value="dot" ${activeLg.kind === 'dot' ? 'selected' : ''}>单点落标(道闸/口)</option>
            </select>
          </div>
          <div class="insp-field">
            <label>线型样式</label>
            <select id="iLgDash" ${activeLg.kind === 'dot' ? 'disabled' : ''}>
              <option value="solid" ${activeLg.dash === 'solid' ? 'selected' : ''}>实线</option>
              <option value="sysDash" ${activeLg.dash === 'sysDash' ? 'selected' : ''}>长虚线</option>
              <option value="sysDot" ${activeLg.dash === 'sysDot' ? 'selected' : ''}>点虚线</option>
            </select>
          </div>
        </div>
        ${activeLg.kind !== 'dot' ? `
          <div class="insp-field"><label><span>线宽 (${activeLg.width ?? 4.5} pt)</span></label><input id="iLgWidth" type="range" min="1.5" max="10" step="0.5" value="${activeLg.width ?? 4.5}" /></div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            <label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer;">
              <input id="iLgSmooth" type="checkbox" ${activeLg.smooth ? 'checked' : ''} /> 平滑贝塞尔曲线
            </label>
            ${activeLg.kind === 'line' ? `
              <label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer;">
                <input id="iLgArrow" type="checkbox" ${activeLg.arrow ? 'checked' : ''} /> 末端箭头
              </label>
              <label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer;">
                <input id="iLgDotStart" type="checkbox" ${activeLg.dotStart ? 'checked' : ''} /> 起点圆点
              </label>` : ''}
          </div>` : ''}
        ${activeLg.kind === 'zone' ? `
          <div class="insp-field"><label><span>填充透明度 (${activeLg.fillAlpha ?? 34}%)</span></label><input id="iLgAlpha" type="range" min="10" max="80" step="2" value="${activeLg.fillAlpha ?? 34}" /></div>` : ''}
      </div>` : ''}`;
  inspBody.appendChild(secLegend);

  secLegend.querySelector('#iBtnT09Select').addEventListener('click', () => { t09Interact = 'select'; draftVector = null; renderActiveSlide(); renderInspector(); });
  secLegend.querySelector('#iBtnT09Draw').addEventListener('click', () => { getOrCreateActiveLegend(slide); t09Interact = 'draw'; t09SelectedVecId = null; draftVector = null; renderActiveSlide(); renderInspector(); });
  secLegend.querySelector('#iBtnAddLegend').addEventListener('click', () => {
    const palette = ['#00E5FF', '#F79646', '#92D050', '#FF4D94', '#FFD166', '#A78BFA', '#FF5252'];
    const newLg = {
      id: uid('lg'), kind: 'line', color: palette[d.legendLines.length % palette.length],
      width: 5, dash: 'solid', arrow: true, dotStart: false, smooth: false, fillAlpha: 36, visible: true,
      label: `新增分析项 ${d.legendLines.length + 1}`,
    };
    commitChange(() => {
      d.legendLines.push(newLg); t09ActiveLegendId = newLg.id; t09SelectedVecId = null; draftVector = null; t09Interact = 'draw';
    });
    showToast(`已新增图例「${newLg.label}」并进入绘制模式`);
  });

  secLegend.querySelectorAll('[data-lg-row]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('input, button')) return;
      t09ActiveLegendId = row.dataset.lgRow; t09SelectedVecId = null; draftVector = null;
      renderActiveSlide(); renderInspector();
    });
  });
  secLegend.querySelectorAll('[data-lg-color]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const lg = d.legendLines.find((l) => l.id === inp.dataset.lgColor);
      if (!lg) return; lg.color = e.target.value;
      if (draftVector && draftVector.legendId === lg.id) draftVector.color = lg.color;
      renderActiveSlide(); refreshThumb(currentIdx);
    });
    inp.addEventListener('change', scheduleAutoSave);
  });
  secLegend.querySelectorAll('[data-lg-vis]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const lg = d.legendLines.find((l) => l.id === btn.dataset.lgVis);
      if (!lg) return; commitChange(() => { lg.visible = lg.visible === false ? true : false; });
    });
  });
  secLegend.querySelectorAll('[data-lg-del]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.lgDel;
      commitChange(() => {
        d.legendLines = d.legendLines.filter((l) => l.id !== id);
        d.vectors = (d.vectors || []).filter((v) => v.legendId !== id);
        if (t09ActiveLegendId === id) t09ActiveLegendId = d.legendLines[0]?.id || null;
        if (t09SelectedVecId && !d.vectors.some((v) => v.id === t09SelectedVecId)) t09SelectedVecId = null;
        draftVector = null;
      });
    });
  });

  if (activeLg) {
    secLegend.querySelector('#iLgLabel').addEventListener('input', (e) => { activeLg.label = e.target.value; renderActiveSlide(); refreshThumb(currentIdx); });
    secLegend.querySelector('#iLgLabel').addEventListener('change', () => { scheduleAutoSave(); renderInspector(); });
    secLegend.querySelector('#iLgKind').addEventListener('change', (e) => commitChange(() => { activeLg.kind = e.target.value; draftVector = null; }));
    secLegend.querySelector('#iLgDash')?.addEventListener('change', (e) => commitChange(() => { activeLg.dash = e.target.value; }));
    secLegend.querySelector('#iLgWidth')?.addEventListener('input', (e) => { activeLg.width = Number(e.target.value); renderActiveSlide(); refreshThumb(currentIdx); });
    secLegend.querySelector('#iLgWidth')?.addEventListener('change', () => { scheduleAutoSave(); renderInspector(); });
    secLegend.querySelector('#iLgSmooth')?.addEventListener('change', (e) => commitChange(() => { activeLg.smooth = e.target.checked; }));
    secLegend.querySelector('#iLgArrow')?.addEventListener('change', (e) => commitChange(() => { activeLg.arrow = e.target.checked; }));
    secLegend.querySelector('#iLgDotStart')?.addEventListener('change', (e) => commitChange(() => { activeLg.dotStart = e.target.checked; }));
    secLegend.querySelector('#iLgAlpha')?.addEventListener('input', (e) => { activeLg.fillAlpha = Number(e.target.value); renderActiveSlide(); refreshThumb(currentIdx); });
    secLegend.querySelector('#iLgAlpha')?.addEventListener('change', () => { scheduleAutoSave(); renderInspector(); });
  }

  const selVec = t09SelectedVecId ? (d.vectors || []).find((v) => v.id === t09SelectedVecId) : null;
  if (selVec) {
    const selSt = resolveT09VectorStyle(selVec, d.legendLines);
    const secSel = document.createElement('div');
    secSel.className = 'insp-section';
    secSel.style.borderColor = 'rgba(249, 209, 119, 0.5)';
    secSel.innerHTML = `
      <div class="insp-sec-title">
        <span>已选中矢量 (${selVec.points?.length || 0} 顶点)</span>
        <div style="display:flex;gap:4px;">
          <button type="button" id="iBtnDupVec" class="qa-btn" style="height:22px;font-size:11px;padding:0 7px;">复制</button>
          <button type="button" id="iBtnDelVec" class="qa-btn danger" style="height:22px;font-size:11px;padding:0 7px;">删除</button>
        </div>
      </div>
      <div class="insp-field">
        <label>归属图例分类</label>
        <select id="iVecLegend">${(d.legendLines || []).map((lg) => `<option value="${lg.id}" ${selVec.legendId === lg.id ? 'selected' : ''}>${lg.label}</option>`).join('')}</select>
      </div>
      <div class="insp-field">
        <label>彩平叠加文字标注（可选）</label>
        <input id="iVecLabel" type="text" value="${selVec.label || ''}" placeholder="输入标注文字..." />
      </div>
      ${selSt?.kind === 'line' ? `<button type="button" id="iBtnRevVec" class="qa-btn insp-btn-full">${iconHtml('swap', 'sm')} 反转起止箭头方向</button>` : ''}
      <div class="insp-hint">按住线条本身可整条平移；拖白点改顶点；点中点插点；Ctrl+D 快速复制。</div>`;
    inspBody.appendChild(secSel);
    secSel.querySelector('#iVecLegend').addEventListener('change', (e) => commitChange(() => { selVec.legendId = e.target.value; t09ActiveLegendId = e.target.value; }));
    secSel.querySelector('#iVecLabel').addEventListener('input', (e) => { delete selVec.autoMeasure; selVec.label = e.target.value; renderActiveSlide(); refreshThumb(currentIdx); });
    secSel.querySelector('#iVecLabel').addEventListener('change', scheduleAutoSave);
    secSel.querySelector('#iBtnRevVec')?.addEventListener('click', () => commitChange(() => { selVec.points.reverse(); }));
    secSel.querySelector('#iBtnDupVec').addEventListener('click', () => duplicateSelectedT09Vector(slide));
    secSel.querySelector('#iBtnDelVec').addEventListener('click', () => {
      commitChange(() => { d.vectors = (d.vectors || []).filter((v) => v.id !== selVec.id); t09SelectedVecId = null; });
    });
  }

  const secTrack = document.createElement('div');
  secTrack.className = 'insp-section';
  secTrack.innerHTML = `
    <div class="insp-sec-title">底图压暗 & 成品图双轨切换</div>
    <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;color:#cfd4dc;cursor:pointer;">
      <input id="iT09Dim" type="checkbox" ${d.dim ? 'checked' : ''} /> 彩平底图 80% 压暗（共享“总图压暗分析母版”）
    </label>
    <button type="button" id="iBtnClearVec" class="qa-btn danger insp-btn-full">清空全部矢量（改贴 PS/CAD 成品图）</button>`;
  inspBody.appendChild(secTrack);
  secTrack.querySelector('#iT09Dim').addEventListener('change', (e) => commitChange(() => { d.dim = e.target.checked; }));
  secTrack.querySelector('#iBtnClearVec').addEventListener('click', () => {
    commitChange(() => { d.vectors = []; d.dim = false; d.useGlobalPlan = false; t09SelectedVecId = null; draftVector = null; });
    showToast('已清空矢量并解绑全局总平，可直接将成品分析图拖到彩平区域替换');
  });
}

function duplicateSelectedT09Vector(slide) {
  if (!t09SelectedVecId) return;
  const orig = (slide.data?.vectors || []).find((v) => v.id === t09SelectedVecId);
  if (!orig) return;
  const copy = cloneObj(orig);
  copy.id = uid('vec');
  copy.points = (copy.points || []).map(([x, y]) => [Math.min(98, Math.round((x + 3) * 10) / 10), Math.min(98, Math.round((y + 3) * 10) / 10)]);
  commitChange(() => {
    slide.data.vectors.push(copy);
    t09SelectedVecId = copy.id;
  });
  showToast('已复制选中矢量');
}

// 评审纪要 T05A <-> T05B 互转 & 超 6 条自动分页续页
function swapMinutesLayout(slide, targetType) {
  if (slide.type === targetType) return;
  commitChange(() => {
    if (targetType === 'T05B') {
      const all = [...(slide.data.leftItems || []), ...(slide.data.rightItems || [])];
      slide.type = 'T05B';
      slide.data = {
        titleZh: slide.data.titleZh || '会议纪要', titleEn: 'REVIEW CLOSURE', batchLabel: slide.data.leftSession || '评审闭环：',
        cards: Array.from({ length: Math.min(6, Math.max(2, all.length)) }, (_, i) => ({
          q: all[i]?.q || `${i + 1}. 意见条目`, a: all[i]?.a || '回复：已落实优化',
          before: 'library/samples/compare_before.jpg', after: 'library/samples/compare_after.jpg',
        }))
      };
    } else {
      const cards = slide.data.cards || [];
      const half = Math.ceil(cards.length / 2);
      slide.type = 'T05A';
      slide.data = {
        titleZh: slide.data.titleZh || '会议纪要', titleEn: 'MEETING MINUTES',
        leftSession: slide.data.batchLabel || '评审会意见记录：',
        leftItems: cards.slice(0, half).map((c) => ({ q: c.q, a: c.a })),
        rightSession: '深化协同事项：', rightItems: cards.slice(half).map((c) => ({ q: c.q, a: c.a })),
      };
    }
  }, { rerenderAll: true });
}

function parseMinutesIntoSlide(slide, rawText) {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const pairs = [];
  for (const line of lines) {
    if (/^回复[:：]/.test(line) && pairs.length) pairs[pairs.length - 1].a = line;
    else pairs.push({ q: line, a: '回复：已落实调整' });
  }
  if (!pairs.length) return;
  const needMultiPages = slide.type === 'T05B' && pairs.length > 6;
  commitChange(() => {
    if (slide.type === 'T05B') {
      const chunks = [];
      for (let i = 0; i < pairs.length; i += 6) chunks.push(pairs.slice(i, i + 6));
      const baseBatch = (slide.data.batchLabel || '评审闭环').replace(/\s*P\d+-\d+.*$/, '').replace(/[:：]\s*$/, '');
      slide.data.batchLabel = `${baseBatch} P1-${chunks[0].length}：`;
      slide.data.cards = chunks[0].map((p, i) => ({
        q: p.q, a: p.a,
        before: slide.data.cards?.[i]?.before || 'library/samples/compare_before.jpg',
        after: slide.data.cards?.[i]?.after || 'library/samples/compare_after.jpg',
      }));
      chunks.slice(1).forEach((ch, ci) => {
        const startN = (ci + 1) * 6 + 1;
        const endN = startN + ch.length - 1;
        const extraSlide = {
          id: uid('s'), type: 'T05B', hidden: false, annotations: [],
          data: {
            titleZh: slide.data.titleZh || '会议纪要',
            titleEn: slide.data.titleEn || 'REVIEW CLOSURE',
            batchLabel: `${baseBatch} P${startN}-${endN}：`,
            cards: ch.map((p) => ({
              q: p.q, a: p.a,
              before: 'library/samples/compare_before.jpg',
              after: 'library/samples/compare_after.jpg',
            }))
          }
        };
        deck.slides.splice(currentIdx + 1 + ci, 0, extraSlide);
      });
    } else {
      const half = Math.ceil(pairs.length / 2);
      slide.data.leftItems = pairs.slice(0, half);
      slide.data.rightItems = pairs.slice(half);
    }
  }, { rerenderAll: needMultiPages });
  showToast(needMultiPages
    ? `已自动拆分 ${pairs.length} 条意见并自动分页续建 ${Math.ceil(pairs.length / 6)} 页 T05B！`
    : `已自动拆分为 ${pairs.length} 条评审意见与回复`, 3000);
}

// ---------- 方案专属风格快照（保护原定配色与逐页底图顺序，随时一键切回） ----------
const BACKDROP_SLIDE_TYPES = new Set(['T01', 'T02', 'T03', 'T04', 'T07A', 'T13']);

function captureCurrentProjectStyle(id, label) {
  const slideBgs = (deck.slides || [])
    .map((s, idx) => {
      if (!BACKDROP_SLIDE_TYPES.has(s.type) && !s.data?.bg) return null;
      return {
        id: s.id || '',
        idx,
        type: s.type,
        bg: s.data?.bg || '',
        bgFocal: s.data?.bgFocal ? cloneObj(s.data.bgFocal) : null,
        useGlobalBgAdjust: s.data?.useGlobalBgAdjust !== false,
      };
    })
    .filter(Boolean);
  return {
    id,
    label,
    theme: deck.global?.theme || 'black-gold',
    backdropPreset: deck.global?.backdropPreset || '',
    backdropCover: deck.global?.backdropCover || '',
    backdropDivider: deck.global?.backdropDivider || '',
    backdropEnding: deck.global?.backdropEnding || '',
    backdropFocal: deck.global?.backdropFocal ? cloneObj(deck.global.backdropFocal) : cloneObj(DEFAULT_IMAGE_ADJUST),
    slideBgs,
  };
}

function ensureOriginStyleSaved() {
  if (!deck?.global) return;
  deck.global.savedStyles = Array.isArray(deck.global.savedStyles) ? deck.global.savedStyles : [];
  if (!deck.global.savedStyles.some((s) => s.id === 'project-origin')) {
    deck.global.savedStyles.unshift(captureCurrentProjectStyle('project-origin', '本方案原定风格（含逐页底图）'));
  }
}

function applySavedProjectStyle(styleId) {
  const st = (deck.global?.savedStyles || []).find((x) => x.id === styleId);
  if (!st) return;
  commitChange(() => {
    deck.global.theme = st.theme || deck.global.theme;
    document.documentElement.setAttribute('data-theme', deck.global.theme);
    themeSelect.value = deck.global.theme;
    deck.global.backdropPreset = `saved:${st.id}`;
    if (st.backdropCover) deck.global.backdropCover = st.backdropCover;
    if (st.backdropDivider) deck.global.backdropDivider = st.backdropDivider;
    if (st.backdropEnding) deck.global.backdropEnding = st.backdropEnding;
    if (st.backdropFocal) deck.global.backdropFocal = cloneObj(st.backdropFocal);
    const byId = new Map((st.slideBgs || []).filter((x) => x.id).map((x) => [x.id, x]));
    const byIdx = new Map((st.slideBgs || []).map((x) => [x.idx, x]));
    (deck.slides || []).forEach((s, idx) => {
      const rec = (s.id && byId.get(s.id)) || (byIdx.get(idx)?.type === s.type ? byIdx.get(idx) : null);
      if (rec) {
        if (rec.bg) s.data.bg = rec.bg;
        if (rec.bgFocal) s.data.bgFocal = cloneObj(rec.bgFocal);
        s.data.useGlobalBgAdjust = rec.useGlobalBgAdjust !== false;
      } else if (BACKDROP_SLIDE_TYPES.has(s.type)) {
        if (s.type === 'T01' && st.backdropCover) s.data.bg = st.backdropCover;
        else if (s.type === 'T13' && st.backdropEnding) s.data.bg = st.backdropEnding;
        else if (st.backdropDivider) s.data.bg = st.backdropDivider;
      }
    });
  }, { rerenderAll: true });
  if (studioBgPreset === 'sync-ppt') applyStudioBgPreset('sync-ppt', true);
  showToast(`已切回「★ ${st.label}」（含全部逐页底图与配色）`, 2600);
}

// ---------- 全局皮肤 & 底图同步 ----------
function applyGlobalTheme(newTheme) {
  ensureOriginStyleSaved();
  const match = (library.covers || []).find((c) => c.theme === newTheme) || library.covers?.[0];
  commitChange(() => {
    deck.global.theme = newTheme;
    document.documentElement.setAttribute('data-theme', newTheme);
    themeSelect.value = newTheme;
    if (match) {
      deck.global.backdropPreset = match.id;
      deck.global.backdropCover = match.cover;
      deck.global.backdropDivider = match.divider;
      deck.global.backdropEnding = match.ending;
      syncGlobalBackdropToSlides(match.cover, match.divider, match.ending);
    }
  }, { rerenderAll: true });
}

function applyGlobalBackdrop(presetId, syncTheme = true) {
  if (String(presetId).startsWith('saved:')) {
    applySavedProjectStyle(String(presetId).slice(6));
    return;
  }
  ensureOriginStyleSaved();
  if (presetId === 'custom') { globalBgUpload.value = ''; globalBgUpload.click(); return; }
  const preset = (library.covers || []).find((c) => c.id === presetId);
  if (!preset) return;
  commitChange(() => {
    deck.global.backdropPreset = preset.id;
    deck.global.backdropCover = preset.cover;
    deck.global.backdropDivider = preset.divider;
    deck.global.backdropEnding = preset.ending;
    if (syncTheme && preset.theme) {
      deck.global.theme = preset.theme;
      document.documentElement.setAttribute('data-theme', preset.theme);
      themeSelect.value = preset.theme;
    }
    syncGlobalBackdropToSlides(preset.cover, preset.divider, preset.ending);
  }, { rerenderAll: true });
  showToast(`已切换模板底图：${preset.label}（可随时在下拉首项一键切回原定风格）`, 2600);
}

function syncGlobalBackdropToSlides(cover, divider, ending) {
  deck.slides.forEach((s) => {
    if (s.type === 'T01') s.data.bg = cover;
    else if (s.type === 'T02' || s.type === 'T03' || s.type === 'T04') s.data.bg = divider;
    else if (s.type === 'T13') s.data.bg = ending;
  });
  if (studioBgPreset === 'sync-ppt') applyStudioBgPreset('sync-ppt', true);
}

function populateTopGlobalBgSelect() {
  const savedHtml = (deck?.global?.savedStyles || [])
    .map((st) => `<option value="saved:${st.id}">★ ${escHtml(st.label)}</option>`)
    .join('');
  globalBgSelect.innerHTML = savedHtml
    + (library.covers || []).map((c) => `<option value="${c.id}">${c.label}</option>`).join('')
    + `<option value="custom">自定义全局底图...</option>`;
  globalBgSelect.value = deck?.global?.backdropPreset || (library.covers?.[0]?.id || '');
  globalBgSelect.dispatchEvent(new Event('lg:sync'));
}

function renderActiveAndThumb() {
  renderActiveSlide();
  refreshThumb(currentIdx);
  renderInspector();
}

function renderAll() {
  bindLegacyScale(deck);
  displayTitle(deck);
  document.documentElement.setAttribute('data-theme', deck.global?.theme || 'black-gold');
  themeSelect.value = deck.global?.theme || 'black-gold';
  populateTopGlobalBgSelect();
  renderActiveSlide();
  renderThumbSidebar();
  renderInspector();
  updateUndoButtons();
}

function goTo(idx) {
  currentIdx = Math.max(0, Math.min(deck.slides.length - 1, idx));
  selectedImgPath = null; selectedFocalPath = null; selectedTextBind = null; selectedAnnId = null;
  canvasEditor?.clearSelection(true);
  const s = deck.slides[currentIdx];
  t09Interact = (s?.type === 'T09' && s.data?.mode !== 'plan') ? 'select' : 'none';
  t09ActiveLegendId = null; t09SelectedVecId = null; draftVector = null;
  renderActiveSlide();
  thumbList.querySelectorAll('.thumb-item').forEach((t) => {
    const isCur = Number(t.dataset.slideIdx) === currentIdx;
    t.classList.toggle('active', isCur);
    if (isCur) {
      t.classList.remove('collapsed-child');
      t.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
  renderInspector();
  aiDockCtrl?.syncSlideContext();
  try { history.replaceState(null, '', `#slide=${currentIdx + 1}`); } catch (_) {}
}

// ---------- 轻量「修改圈注层」工具栏 ----------
function setAnnTool(tool) {
  annTool = tool;
  if (tool === 'none') {
    annBar.classList.remove('open');
    btnAnnotate.classList.remove('active');
    selectedAnnId = null;
  } else {
    annBar.classList.add('open');
    btnAnnotate.classList.add('active');
    annBar.querySelectorAll('[data-ann-tool]').forEach((b) => b.classList.toggle('active', b.dataset.annTool === tool));
  }
  renderActiveSlide();
  renderInspector();
}

btnAnnotate.addEventListener('click', () => setAnnTool(annTool === 'none' ? 'rect' : 'none'));
document.getElementById('btnAnnExit').addEventListener('click', () => setAnnTool('none'));
annBar.querySelectorAll('[data-ann-tool]').forEach((b) => b.addEventListener('click', () => setAnnTool(b.dataset.annTool)));
annBar.querySelectorAll('[data-ann-clr]').forEach((b) => {
  b.addEventListener('click', () => {
    annColor = b.dataset.annClr;
    annBar.querySelectorAll('[data-ann-clr]').forEach((n) => n.classList.toggle('active', n === b));
  });
});

// ---------- 新增页弹窗（16 类标准母版实时缩略图 + ★ 经典页收藏夹同类分组缩略图） ----------
function mountPreviewIntoFrame(frameEl, slideObj, idPrefix) {
  const stage = frameEl.querySelector('.thumb-stage');
  if (!stage) return;
  stage.innerHTML = '';
  const el = renderSlideElement(slideObj, deck, { active: true, isThumb: true, idPrefix });
  stage.appendChild(el);
  applyFontScalesIn(el, slideObj);
  syncDistributedIn(el);
  const w = frameEl.clientWidth || 220;
  stage.style.transform = `scale(${(w / 1920).toFixed(6)})`;
}

function renderArchetypeModalGrid() {
  if (!deck) return;
  addModalGrid.innerHTML = '';
  ARCHETYPE_CATALOG.filter((a) => !a.hiddenInCreate).forEach((a) => {
    const sampleSlide = createSlideTemplate(a.type, deck, library);
    const card = document.createElement('div');
    card.className = 'arch-card';
    card.innerHTML = `
      <div class="arch-thumb-frame"><div class="thumb-stage"></div></div>
      <div class="arch-card-head">
        <span class="arch-code">${a.type}</span>
        <span class="arch-name">${a.name}</span>
      </div>
      <span class="arch-desc">${a.desc}</span>`;
    card.addEventListener('click', () => {
      commitChange(() => {
        const s = createSlideTemplate(a.type, deck, library);
        deck.slides.splice(currentIdx + 1, 0, s);
        currentIdx = currentIdx + 1;
      }, { rerenderAll: true, syncToc: a.type === 'T03' });
      addModal.classList.remove('open');
      showToast(`已插入 ${a.type} · ${a.name}`);
    });
    addModalGrid.appendChild(card);
    mountPreviewIntoFrame(card.querySelector('.arch-thumb-frame'), sampleSlide, `tpl-${a.type}-`);
  });
}

function renderSavedSlidesTab() {
  const list = library.savedSlides || [];
  savedSlidesCount.textContent = String(list.length);
  savedSlidesPane.innerHTML = '';
  if (!list.length) {
    savedSlidesPane.innerHTML = `<div class="insp-hint" style="grid-column:1/-1;padding:36px;text-align:center;">暂无收藏页。悬停左侧任意缩略图点击 <strong>★</strong> 即可收藏（同类母版仅保留 1 份最新，再次点 ★ 可取消）。</div>`;
    return;
  }

  const catalogOrder = ARCHETYPE_CATALOG.map((a) => a.type);
  const sorted = [...list].sort((a, b) => {
    const ia = catalogOrder.indexOf(a.type), ib = catalogOrder.indexOf(b.type);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });

  sorted.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'arch-card';
    card.innerHTML = `
      <div class="arch-thumb-frame"><div class="thumb-stage"></div></div>
      <div class="arch-card-head">
        <span class="arch-code" style="display:inline-flex;align-items:center;gap:4px;">${iconHtml('starFilled', 'sm')} ${item.type}</span>
        <button class="qa-btn danger" data-del-fav="${item.id}" style="height:22px;font-size:10.5px;padding:0 8px;flex:none;">取消收藏</button>
      </div>
      <span class="arch-name" title="${item.name}">${item.name}</span>
      <span class="arch-desc">同类仅保留最新 1 份 · 点击一键插入当前页之后</span>`;
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-del-fav]')) return;
      commitChange(() => {
        const cloned = cloneObj(item.slide);
        cloned.id = uid('s');
        deck.slides.splice(currentIdx + 1, 0, cloned);
        currentIdx = currentIdx + 1;
      }, { rerenderAll: true, syncToc: item.type === 'T03' });
      addModal.classList.remove('open');
      showToast(`已从经典页收藏夹插入「${item.name}」`);
    });
    card.querySelector('[data-del-fav]').addEventListener('click', async (e) => {
      e.stopPropagation();
      const r = await fetch(`api/saved-slides/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      const j = await r.json();
      if (j.ok && j.library) {
        library = j.library;
        renderSavedSlidesTab();
        renderThumbSidebar();
        showToast(`已取消收藏「${item.name}」`);
      }
    });
    savedSlidesPane.appendChild(card);
    mountPreviewIntoFrame(card.querySelector('.arch-thumb-frame'), item.slide, `fav-${item.id}-`);
  });
}

tabStdArchetypes.addEventListener('click', () => {
  tabStdArchetypes.classList.add('active'); tabSavedSlides.classList.remove('active');
  addModalGrid.style.display = 'grid'; savedSlidesPane.style.display = 'none';
  renderArchetypeModalGrid();
});
tabSavedSlides.addEventListener('click', () => {
  tabSavedSlides.classList.add('active'); tabStdArchetypes.classList.remove('active');
  addModalGrid.style.display = 'none'; savedSlidesPane.style.display = 'grid';
  renderSavedSlidesTab();
});

// ---------- 旧项目 .pptx 逆向抽页导入弹窗 ----------
function renderPptxImportCards() {
  pptxImportList.innerHTML = '';
  if (!impSession.slides.length) {
    pptxImportList.innerHTML = `<div class="insp-hint" style="grid-column:1/-1;padding:28px;text-align:center;">点击上方「选择本地 .pptx 文件」上传公司任意历史方案，系统将自动提取目录/图文/表格与母版底图供逐页勾选复用。</div>`;
  } else {
    impSession.slides.forEach((s) => {
      const sel = impSession.selected.has(s.index);
      const card = document.createElement('div');
      card.className = `imp-card${sel ? ' selected' : ''}`;
      card.innerHTML = `
        <div class="imp-thumb">${s.previewDataUrl ? `<img src="${s.previewDataUrl}" alt=""/>` : `<span>${s.detectedLabel}</span>`}</div>
        <div class="imp-meta-row">
          <span class="imp-type-pill">P${String(s.index).padStart(2, '0')} · ${s.detectedType}</span>
          <span class="insp-hint">${s.picCount}图${s.tableCount ? ` · ${s.tableCount}表` : ''}</span>
        </div>
        <div class="imp-title">${s.titleZh}</div>
        <div class="imp-desc">${s.textPreview || s.detectedLabel}</div>`;
      card.addEventListener('click', () => {
        if (impSession.selected.has(s.index)) impSession.selected.delete(s.index);
        else impSession.selected.add(s.index);
        renderPptxImportCards();
      });
      pptxImportList.appendChild(card);
    });
  }
  impSelCount.textContent = `已勾选 ${impSession.selected.size} / ${impSession.slides.length} 页`;
  btnCommitPptxImport.disabled = impSession.selected.size === 0 || !impSession.token;
  btnImpSelectAll.disabled = impSession.slides.length === 0;
}

document.getElementById('btnImportPptx').addEventListener('click', () => {
  pptxImportModal.classList.add('open');
  renderPptxImportCards();
});
document.getElementById('btnCloseImportModal').addEventListener('click', () => pptxImportModal.classList.remove('open'));
pptxImportModal.addEventListener('click', (e) => { if (e.target === pptxImportModal) pptxImportModal.classList.remove('open'); });
document.getElementById('btnPickPptxFile').addEventListener('click', () => { pptxImportUpload.value = ''; pptxImportUpload.click(); });

pptxImportUpload.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  impStatusText.textContent = `正在解析 ${file.name}...`;
  pptxImportList.innerHTML = `<div class="insp-hint" style="grid-column:1/-1;padding:28px;text-align:center;">正在解析 ${file.name}（提取母版底图、文字与表格）...</div>`;
  try {
    const r = await fetch('api/import-pptx/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    const j = await r.json();
    if (!r.ok || !j.ok) throw new Error(j.error || '解析失败');
    impSession = { token: j.token, slides: j.slides || [], selected: new Set((j.slides || []).slice(0, 3).map((x) => x.index)) };
    impStatusText.textContent = `已解析 ${file.name}（共 ${j.slideCount} 页），点击卡片勾选要复用的页面`;
    renderPptxImportCards();
  } catch (err) {
    impStatusText.textContent = `解析失败：${err.message}`;
    showToast(`PPTX 解析失败：${err.message}`);
  }
});

btnImpSelectAll.addEventListener('click', () => {
  if (impSession.selected.size === impSession.slides.length) impSession.selected.clear();
  else impSession.slides.forEach((s) => impSession.selected.add(s.index));
  renderPptxImportCards();
});

btnCommitPptxImport.addEventListener('click', async () => {
  if (!impSession.token || !impSession.selected.size) return;
  btnCommitPptxImport.disabled = true;
  btnCommitPptxImport.textContent = '导入中...';
  try {
    const r = await fetch('api/import-pptx/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: impSession.token,
        selectedIndices: Array.from(impSession.selected).sort((a, b) => a - b),
        mode: importModeSelect.value,
      }),
    });
    const j = await r.json();
    if (!r.ok || !j.ok) throw new Error(j.error || '导入失败');
    commitChange(() => {
      deck.slides.splice(currentIdx + 1, 0, ...j.slides);
      currentIdx = currentIdx + 1;
    }, { rerenderAll: true, syncToc: true });
    impSession = { token: null, slides: [], selected: new Set() };
    pptxImportModal.classList.remove('open');
    showToast(`已成功从旧 PPTX 导入 ${j.slides.length} 页并自动适配当前方案！`, 3400);
  } catch (err) {
    showToast(`导入失败：${err.message}`);
  } finally {
    btnCommitPptxImport.textContent = '确认导入勾选页面到当前位置';
    btnCommitPptxImport.disabled = false;
  }
});

// ---------- 文件保存管理、多版本记录与全屏汇报演示已模块化至 file-version-ui.js & presenter.js ----------
let presenterCtrl = null;

// ---------- 可选：在线汇报网页导出 & Netlify 一键部署弹窗 ----------
const webPublishModal = document.getElementById('webPublishModal');
async function openWebPublishModal() {
  if (!webPublishModal) return;
  exportMenu.classList.remove('open');
  webPublishModal.classList.add('open');
  const box = webPublishModal.querySelector('.modal-box');
  if (box) syncOpticalLenses();
  try {
    const r = await fetch('api/publish/config');
    const j = await r.json();
    if (j.ok && j.config) {
      const tok = document.getElementById('wpTokenInp');
      const sid = document.getElementById('wpSiteIdInp');
      const resBox = document.getElementById('wpResultBox');
      if (tok && j.config.hasNetlifyToken && !tok.value) tok.value = '********';
      if (sid && j.config.netlifySiteId && !sid.value) sid.value = j.config.netlifySiteId;
      if (resBox && j.config.lastPublishedUrl) {
        resBox.style.display = 'block';
        resBox.innerHTML = `<div class="fv-pkg-ok"><strong>上次已发布链接：</strong><a href="${escHtml(j.config.lastPublishedUrl)}" target="_blank" rel="noopener" style="color:#0A84FF;">${escHtml(j.config.lastPublishedUrl)}</a><span>发布时间：${escHtml(String(j.config.lastPublishedAt || '').slice(0, 19).replace('T', ' '))}</span></div>`;
      }
    }
  } catch (_) {}
}
document.getElementById('btnOpenWebPublish')?.addEventListener('click', openWebPublishModal);
document.getElementById('btnCloseWebPublish')?.addEventListener('click', () => webPublishModal?.classList.remove('open'));
webPublishModal?.addEventListener('click', (e) => { if (e.target === webPublishModal) webPublishModal.classList.remove('open'); });
document.getElementById('wpBtnDownloadZip')?.addEventListener('click', async () => {
  try { await downloadWeb(deck); showToast('网页演示包已生成'); }
  catch(e) { showToast(e.message); }
});
document.getElementById('wpBtnDeployNetlify')?.addEventListener('click', async () => {
  const btn = document.getElementById('wpBtnDeployNetlify');
  const resBox = document.getElementById('wpResultBox');
  const netlifyToken = document.getElementById('wpTokenInp')?.value?.trim() || '';
  const siteId = document.getElementById('wpSiteIdInp')?.value?.trim() || '';
  const siteName = document.getElementById('wpSiteNameInp')?.value?.trim() || '';
  if (btn) { btn.disabled = true; btn.textContent = '正在打包并部署至 Netlify...'; }
  if (resBox) { resBox.style.display = 'block'; resBox.textContent = '正在构建独立网页演示包并推送到 Netlify...'; }
  try {
    const snapshot = await deliverySnapshot(deck,'netlify');
    const r = await fetch('api/publish/netlify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deck:snapshot, netlifyToken, siteId, siteName }),
    });
    const j = await r.json();
    if (j.ok && j.url) {
      const sid = document.getElementById('wpSiteIdInp');
      if (sid && j.siteId) sid.value = j.siteId;
      if (resBox) {
        resBox.innerHTML = `
          <div class="fv-pkg-ok">
            <strong>✓ 已一键部署上线（${j.slideCount} 页 · ${j.mediaCount} 图）</strong>
            <a href="${escHtml(j.url)}" target="_blank" rel="noopener" style="color:#0A84FF;word-break:break-all;">${escHtml(j.url)}</a>
            <div class="fv-btn-row" style="margin-top:6px;">
              <button type="button" id="wpBtnCopyUrl" class="qa-btn primary">复制汇报链接</button>
              <a href="${escHtml(j.url)}" target="_blank" rel="noopener" class="qa-btn" style="text-decoration:none;">立即打开预览 ↗</a>
            </div>
          </div>`;
        resBox.querySelector('#wpBtnCopyUrl')?.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(j.url); showToast('已复制在线汇报链接！', 2200); } catch (_) {}
        });
      }
      showToast(`已成功发布至 Netlify：${j.url}`, 3600);
    } else {
      if (resBox) resBox.innerHTML = `<span style="color:#D97706;">${escHtml(j.error || '发布未完成')}</span>`;
      if (j.needAuth) showToast('未配置 Netlify Token，可直接下载上方 .zip 拖入 Netlify Drop 5 秒上线', 3600);
    }
  } catch (err) {
    if (resBox) resBox.innerHTML = `<span style="color:#DC2626;">部署失败：${escHtml(err.message)}</span>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '一键部署到 Netlify'; }
  }
});

// ---------- 汇报前「一键出图体检」弹窗 ----------
async function openAndRunPreflight() {
  preflightModal.classList.add('open');
  preflightSummary.innerHTML = `<span class="insp-hint">正在扫描全套 ${deck.slides.length} 页的占位文案、图片分辨率、破图与 T09 图例闭环...</span>`;
  preflightList.innerHTML = '';
  const res = await runPreflightAudit(deck);
  preflightSummary.innerHTML = `
    <span class="pf-pill ${res.errCount === 0 && res.warnCount === 0 ? 'ok' : (res.errCount ? 'err' : 'warn')}">出图健康分：${res.score} / 100</span>
    <span class="pf-pill err">严重缺陷 ${res.errCount}</span>
    <span class="pf-pill warn">提醒项 ${res.warnCount}</span>
    <span class="insp-hint">提示信息 ${res.infoCount} · 扫描页数 ${deck.slides.length} 页</span>`;
  if (!res.issues.length) {
    preflightList.innerHTML = `<div class="pf-item" style="border-left-color:#9BBB59;"><div><div class="pf-item-title">全套体检 100% 通过！</div><div class="pf-item-desc">无破图、无低清图、无残留占位文案、T09 图例矢量全部闭环，可直接导出汇报 PPTX。</div></div></div>`;
    return;
  }
  res.issues.forEach((iss) => {
    const el = document.createElement('div');
    el.className = `pf-item sev-${iss.sev}`;
    el.innerHTML = `
      <div>
        <div class="pf-item-title">P${String(iss.slideNum).padStart(2, '0')} (${iss.slideType}) · ${iss.title}</div>
        <div class="pf-item-desc">${iss.desc}</div>
      </div>
      <button class="qa-btn primary">定位修复 →</button>`;
    el.querySelector('button').addEventListener('click', () => {
      preflightModal.classList.remove('open');
      goTo(iss.slideIdx);
    });
    preflightList.appendChild(el);
  });
}

document.getElementById('btnPreflight').addEventListener('click', openAndRunPreflight);
document.getElementById('btnRerunPreflight').addEventListener('click', openAndRunPreflight);
document.getElementById('btnClosePreflightModal').addEventListener('click', () => preflightModal.classList.remove('open'));
preflightModal.addEventListener('click', (e) => { if (e.target === preflightModal) preflightModal.classList.remove('open'); });

// ---------- 全套网格总览模态框（60~150 页大方案鸟瞰与调序） ----------
function openGridOverview() {
  gridOverviewModal.classList.add('open');
  gridOverviewBody.innerHTML = '';
  let ovDragIdx = null;
  deck.slides.forEach((s, idx) => {
    const info = ARCHETYPE_CATALOG.find((a) => a.type === s.type);
    const titleHint = s.data?.titleZh || s.data?.titleLine1 || info?.name || s.type;
    const card = document.createElement('div');
    card.className = `ov-card${idx === currentIdx ? ' active' : ''}`;
    card.draggable = true;
    card.innerHTML = `
      <div class="ov-frame"><div class="thumb-stage"></div></div>
      <div class="thumb-caption">
        <span class="thumb-num">${String(idx + 1).padStart(2, '0')}</span>
        <span class="thumb-label">${s.type} · ${titleHint}</span>
      </div>`;
    card.addEventListener('click', () => { gridOverviewModal.classList.remove('open'); goTo(idx); });
    card.addEventListener('dragstart', () => { ovDragIdx = idx; });
    card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drag-over'); });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', (e) => {
      e.preventDefault(); card.classList.remove('drag-over');
      if (ovDragIdx === null || ovDragIdx === idx) return;
      commitChange(() => {
        const [moved] = deck.slides.splice(ovDragIdx, 1);
        deck.slides.splice(idx, 0, moved);
        currentIdx = idx;
      }, { rerenderAll: true, syncToc: true });
      openGridOverview();
    });
    gridOverviewBody.appendChild(card);
    const frame = card.querySelector('.ov-frame');
    const stage = card.querySelector('.thumb-stage');
    const el = renderSlideElement(s, deck, { active: true, isThumb: true, idPrefix: `ov-${idx}-` });
    stage.appendChild(el);
    applyFontScalesIn(el, s);
    syncDistributedIn(el);
    const w = frame.clientWidth || 220;
    stage.style.transform = `scale(${(w / 1920).toFixed(6)})`;
  });
}

document.getElementById('btnGridOverview').addEventListener('click', openGridOverview);
document.getElementById('btnCloseGridModal').addEventListener('click', () => gridOverviewModal.classList.remove('open'));
gridOverviewModal.addEventListener('click', (e) => { if (e.target === gridOverviewModal) gridOverviewModal.classList.remove('open'); });

// ---------- 文件上传事件 ----------
masterplanUpload.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    showToast('正在上传新总平面并同步全套 T09 / T10...', 3000);
    const u = await uploadImageFile(file);
    let counts = { t09Count: 0, t10Count: 0 };
    commitChange(() => { counts = syncGlobalMasterplan(deck, u.src); }, { rerenderAll: true });
    showToast(`已全局更新总平面！同步 ${counts.t09Count} 页 T09 + ${counts.t10Count} 页 T10 小图，旧版已留存历史库`, 3600);
  } catch (err) { showToast(`上传失败：${err.message}`); }
});

singleImgUpload.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file || !selectedImgPath) return;
  try {
    const uploaded = await uploadImageFile(file);
    commitChange(() => {
      const s = deck.slides[currentIdx];
      const prev = getByPath(s.data, selectedImgPath);
      if (prev) archiveOldImage(deck, prev, s.type, `${s.data?.titleZh || s.type} · 旧图`);
      setByPath(s.data, selectedImgPath, uploaded.src);
      if (s.type === 'T09' && selectedImgPath === 'planImg') s.data.useGlobalPlan = false;
      if (s.type === 'T10' && selectedImgPath === 'minimapImg') s.data.useGlobalMinimap = false;
    });
    showToast(`已替换并落盘至 ${uploaded.src}（旧图已自动留存历史库）`);
  } catch (err) { showToast(`上传失败：${err.message}`); }
});

multiRenderUpload.addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  showToast(`正在批量上传 ${files.length} 张效果图...`, 4000);
  try {
    const uploaded = [];
    for (const f of files) uploaded.push(await uploadImageFile(f));
    const baseMinimap = deck.global?.masterplanImg || 'library/samples/masterplan_main.jpg';
    commitChange(() => {
      uploaded.forEach((u, idx) => {
        const s = createSlideTemplate('T10', deck, library);
        s.data.heroImg = u.src; s.data.minimapImg = baseMinimap; s.data.useGlobalMinimap = true; s.data.noteTitle = u.name;
        deck.slides.splice(currentIdx + 1 + idx, 0, s);
      });
      currentIdx = currentIdx + 1;
    }, { rerenderAll: true });
    showToast(`已批量生成 ${uploaded.length} 页连续 T10 效果图页！`, 3000);
  } catch (err) { showToast(`批量导入失败：${err.message}`); }
});

t11aBatchUpload.addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []).slice(0, 8);
  if (files.length < 2) { showToast('请选择 2~8 张图片以触发自动拼板排版'); return; }
  try {
    const uploaded = [];
    for (const f of files) uploaded.push(await uploadImageFile(f));
    commitChange(() => {
      const s = deck.slides[currentIdx];
      s.data.count = uploaded.length;
      s.data.items = uploaded.map((u) => ({ img: u.src, label: u.name, focal: { x: 50, y: 50, zoom: 1 } }));
    });
    showToast(`已按 ${uploaded.length} 张图自动重排拼板并落盘`);
  } catch (err) { showToast(`上传失败：${err.message}`); }
});

globalBgUpload.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const u = await uploadImageFile(file);
    commitChange(() => {
      deck.global.backdropPreset = 'custom';
      deck.global.backdropCover = u.src; deck.global.backdropDivider = u.src; deck.global.backdropEnding = u.src;
      syncGlobalBackdropToSlides(u.src, u.src, u.src);
    }, { rerenderAll: true });
    showToast('已将自定义底图全局应用并自动保存');
  } catch (err) { showToast(`上传失败：${err.message}`); }
});

logoUpload.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const u = await uploadImageFile(file);
    commitChange(() => { deck.global.logoMode = 'custom'; deck.global.customLogo = u.src; }, { rerenderAll: true });
    showToast('自定义 Logo 已全局生效');
  } catch (err) { showToast(`上传失败：${err.message}`); }
});

excelUpload.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const base64 = await new Promise((resolve) => {
    const rd = new FileReader(); rd.onload = () => resolve(String(rd.result).split(',')[1]); rd.readAsDataURL(file);
  });
  const r = await fetch('api/parse-excel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: file.name, base64 }) });
  const j = await r.json();
  if (j.ok && j.rows?.length) { commitChange(() => { deck.slides[currentIdx].data[excelTargetKey] = j.rows; }); showToast(`已导入 ${j.rows.length} 行数据`); }
  else showToast('Excel 解析失败');
});

// ---------- 顶部按钮与快捷键 ----------
themeSelect.addEventListener('change', (e) => applyGlobalTheme(e.target.value));
globalBgSelect.addEventListener('change', (e) => applyGlobalBackdrop(e.target.value, true));
document.getElementById('btnAddSlide').addEventListener('click', () => {
  addModal.classList.add('open');
  savedSlidesCount.textContent = String((library.savedSlides || []).length);
  if (tabSavedSlides.classList.contains('active')) renderSavedSlidesTab();
  else renderArchetypeModalGrid();
  syncAllGlassGliders(addModal);
});
document.getElementById('btnCloseAddModal').addEventListener('click', () => addModal.classList.remove('open'));
addModal.addEventListener('click', (e) => { if (e.target === addModal) addModal.classList.remove('open'); });
document.getElementById('btnBatchRenders').addEventListener('click', () => { multiRenderUpload.value = ''; multiRenderUpload.click(); });
document.getElementById('btnPrev').addEventListener('click', () => goTo(currentIdx - 1));
document.getElementById('btnNext').addEventListener('click', () => goTo(currentIdx + 1));

function doUndo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(deck));
  deck = JSON.parse(undoStack.pop());
  currentIdx = Math.min(currentIdx, deck.slides.length - 1);
  draftVector = null; t09SelectedVecId = null; selectedAnnId = null;
  displayTitle(deck);
  scheduleAutoSave(); renderAll();
  revisionHubCtrl?.updateBadge?.();
  aiDockCtrl?.syncSlideContext?.();
  showToast('已撤销');
}
function doRedo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(deck));
  deck = JSON.parse(redoStack.pop());
  currentIdx = Math.min(currentIdx, deck.slides.length - 1);
  draftVector = null; t09SelectedVecId = null; selectedAnnId = null;
  displayTitle(deck);
  scheduleAutoSave(); renderAll();
  revisionHubCtrl?.updateBadge?.();
  aiDockCtrl?.syncSlideContext?.();
  showToast('已重做');
}
document.getElementById('btnUndo').addEventListener('click', doUndo);
document.getElementById('btnRedo').addEventListener('click', doRedo);

const btnUiMode = document.getElementById('btnUiMode');
const btnStudioBg = document.getElementById('btnStudioBg');
const bgPickerPop = document.getElementById('bgPickerPop');
const bgSwatchGrid = document.getElementById('bgSwatchGrid');
const bgSolidRow = document.getElementById('bgSolidRow');
const bgActiveLabel = document.getElementById('bgActiveLabel');
const bgVeilSlider = document.getElementById('bgVeilSlider');
const bgVeilVal = document.getElementById('bgVeilVal');
const glassClearSlider = document.getElementById('glassClearSlider');
const glassClearVal = document.getElementById('glassClearVal');
const overlayClearSlider = document.getElementById('overlayClearSlider');
const overlayClearVal = document.getElementById('overlayClearVal');
const glassMatSeg = document.getElementById('glassMatSeg');
const glassEngineBadge = document.getElementById('glassEngineBadge');

function updateGlassEngineBadge() {
  if (!glassEngineBadge) return;
  const info = getGlassEngineInfo();
  const label = info.backend === 'webgpu' ? 'WebGPU WGSL' : info.backend === 'webgl2' ? 'WebGL2 GLSL' : 'CSS Glass';
  glassEngineBadge.textContent = label;
}

function applyGlassMaterialPreset(matId, silent = false) {
  const id = ['thin', 'regular', 'thick'].includes(matId) ? matId : 'thin';
  setGlassMaterial(id);
  try { localStorage.setItem('landscape_studio_glass_material', id); } catch (_) {}
  glassMatSeg?.querySelectorAll('[data-glass-mat]').forEach((b) => {
    b.classList.toggle('active', b.dataset.glassMat === id);
  });
  updateGlassEngineBadge();
  if (!silent) {
    const names = { thin: '轻盈薄晶 Thin', regular: '标准液态 Regular', thick: '厚晶透镜 Thick' };
    showToast(`已切换光学材质：${names[id]}`, 1800);
  }
}

let studioBgPreset = 'solid-warm-white';
let studioCustomSolidHex = '#F6F3EC';

const STUDIO_SOLID_PRESETS = [
  { id: 'solid-warm-white', label: '暖白', fullLabel: '暖白画廊（纯色）', hex: '#F6F3EC', uiMode: 'light' },
  { id: 'solid-pure-white', label: '纯白', fullLabel: '极简纯白（纯色）', hex: '#FFFFFF', uiMode: 'light' },
  { id: 'solid-warm-stone', label: '暖石', fullLabel: '暖灰石膏（纯色）', hex: '#ECE9E1', uiMode: 'light' },
  { id: 'solid-warm-dark',  label: '暖黑', fullLabel: '曜石暖黑（纯色）', hex: '#161615', uiMode: 'dark' },
];

const STUDIO_BG_PRESETS = [
  { id: 'sync-ppt', label: '跟随 PPT 底图', getUrl: () => deck?.global?.backdropCover || 'library/covers/01_现代山林暗调.jpg' },
  { id: 'minimal', label: '暖白建筑微光', minimal: true },
  { id: 'forest-mist', label: '现代山林暗调', url: 'library/covers/01_现代山林暗调.jpg' },
  { id: 'water-night', label: '江南水韵夜色', url: 'library/covers/02_江南水韵夜色.jpg' },
  { id: 'coastal-teal', label: '滨海度假青金', url: 'library/covers/03_滨海度假青金.jpg' },
  { id: 'courtyard-zen', label: '静谧水庭光影', url: 'library/covers/06_静谧水庭光影.jpg' },
];

function hexToRgbTriplet(hex) {
  const m = String(hex || '#F6F3EC').replace('#', '').trim();
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m.padEnd(6, 'F').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 246;
  const g = parseInt(full.slice(2, 4), 16) || 243;
  const b = parseInt(full.slice(4, 6), 16) || 236;
  return { r, g, b, str: `${r}, ${g}, ${b}`, luma: (0.299 * r + 0.587 * g + 0.114 * b) / 255 };
}

function applyStudioVeil(pct) {
  const v = Math.max(0, Math.min(90, Number(pct)));
  document.documentElement.style.setProperty('--wall-veil-alpha', (v / 100).toFixed(2));
  if (bgVeilSlider) bgVeilSlider.value = String(v);
  if (bgVeilVal) bgVeilVal.textContent = `${v}%`;
  try { localStorage.setItem('landscape_studio_wall_veil', String(v)); } catch (_) {}
}

function applyGlassClarity(pct) {
  const v = Math.max(16, Math.min(96, Number(pct)));
  // 通透度越高 (96%) -> scrim scale 越低 (0.22)，玻璃越晶莹清透
  const scrimScale = Math.max(0.22, 1.35 - (v / 100) * 1.12);
  document.documentElement.style.setProperty('--glass-scrim-scale', scrimScale.toFixed(2));
  if (glassClearSlider) glassClearSlider.value = String(v);
  if (glassClearVal) glassClearVal.textContent = `${v}%`;
  try { localStorage.setItem('landscape_studio_glass_clear', String(v)); } catch (_) {}
}

function applyOverlayClarity(pct) {
  const v = Math.max(16, Math.min(92, Number(pct)));
  // 弹出二级菜单/浮层独立通透度：越高越清澈透底，越低越柔雾隐私
  const alpha = Math.max(0.12, Math.min(0.84, 0.94 - (v / 100) * 0.84));
  const blurPx = Math.max(6, Math.min(24, 25.5 - (v / 100) * 19.5));
  document.documentElement.style.setProperty('--overlay-alpha', alpha.toFixed(2));
  document.documentElement.style.setProperty('--overlay-blur', `${blurPx.toFixed(1)}px`);
  if (overlayClearSlider) overlayClearSlider.value = String(v);
  if (overlayClearVal) overlayClearVal.textContent = `${v}%`;
  try { localStorage.setItem('landscape_studio_overlay_clear', String(v)); } catch (_) {}
}

const bgCustomSolidPanel = document.getElementById('bgCustomSolidPanel');
const bgTunerPreview = document.getElementById('bgTunerPreview');
const bgTunerHex = document.getElementById('bgTunerHex');
const bgNativeColorInp = document.getElementById('bgNativeColorInp');
const bgTunerH = document.getElementById('bgTunerH');
const bgTunerS = document.getElementById('bgTunerS');
const bgTunerL = document.getElementById('bgTunerL');
const bgTunerHVal = document.getElementById('bgTunerHVal');
const bgTunerSVal = document.getElementById('bgTunerSVal');
const bgTunerLVal = document.getElementById('bgTunerLVal');

function hexToHsl(hex) {
  const { r, g, b } = hexToRgbTriplet(hex);
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn: h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6; break;
      case gn: h = ((bn - rn) / d + 2) / 6; break;
      default: h = ((rn - gn) / d + 4) / 6; break;
    }
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex(h, s, l) {
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const toHex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function syncCustomColorTunerUi(hex, skipInputs = false) {
  const { h, s, l } = hexToHsl(hex);
  if (bgTunerPreview) bgTunerPreview.style.background = hex;
  if (!skipInputs) {
    if (bgTunerHex && document.activeElement !== bgTunerHex) bgTunerHex.value = hex.toUpperCase();
    if (bgNativeColorInp) bgNativeColorInp.value = hex.toLowerCase();
    if (bgTunerH) bgTunerH.value = String(h);
    if (bgTunerS) bgTunerS.value = String(s);
    if (bgTunerL) bgTunerL.value = String(l);
  }
  if (bgTunerHVal) bgTunerHVal.textContent = `${h}°`;
  if (bgTunerSVal) bgTunerSVal.textContent = `${s}%`;
  if (bgTunerLVal) bgTunerLVal.textContent = `${l}%`;
  if (bgTunerH) bgTunerH.style.background = 'linear-gradient(90deg,#f55,#fd5,#5d5,#5dd,#55f,#d5f,#f55)';
  if (bgTunerS) bgTunerS.style.background = `linear-gradient(90deg, hsl(${h},0%,${l}%), hsl(${h},100%,${l}%))`;
  if (bgTunerL) bgTunerL.style.background = `linear-gradient(90deg, #111, hsl(${h},${s}%,50%), #fff)`;
  const customDot = bgSolidRow?.querySelector('[data-solid-id="solid-custom"] .bg-solid-dot');
  if (customDot) customDot.style.background = hex;
}

let bgSwatchesBuilt = false;
function renderBgSwatches(forceRebuildPhoto = false) {
  if (bgSolidRow && !bgSwatchesBuilt) {
    bgSwatchesBuilt = true;
    bgSolidRow.innerHTML = '';
    STUDIO_SOLID_PRESETS.forEach((sp) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bg-solid-btn';
      btn.dataset.solidId = sp.id;
      btn.title = `${sp.fullLabel} (${sp.hex})`;
      btn.innerHTML = `<span class="bg-solid-dot" style="background:${sp.hex};"></span><span class="bg-solid-name">${sp.label}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        bgCustomSolidPanel?.classList.remove('open');
        applyStudioBgPreset(sp.id);
      });
      bgSolidRow.appendChild(btn);
    });
    // 第 5 格：自选纯色（点击展开/切换内联连续拖拽调色板，永不销毁节点或误关面板）
    const customBtn = document.createElement('button');
    customBtn.type = 'button';
    customBtn.className = 'bg-solid-btn';
    customBtn.dataset.solidId = 'solid-custom';
    customBtn.title = '展开自由调色板，支持连续拖拽调节任意纯色背景';
    customBtn.innerHTML = `<span class="bg-solid-dot" style="background:${studioCustomSolidHex};"></span><span class="bg-solid-name">自选</span>`;
    customBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = studioBgPreset !== 'solid-custom' || !bgCustomSolidPanel?.classList.contains('open');
      bgCustomSolidPanel?.classList.toggle('open', willOpen);
      if (willOpen) {
        syncCustomColorTunerUi(studioCustomSolidHex);
        applyStudioBgPreset('solid-custom', true);
      }
      syncOpticalLenses();
    });
    bgSolidRow.appendChild(customBtn);
  }
  // 仅更新选中态，绝不重建 DOM（确保颜色滑杆和系统取色器拖拽时永不断开！）
  bgSolidRow?.querySelectorAll('[data-solid-id]').forEach((el) => {
    el.classList.toggle('active', el.dataset.solidId === studioBgPreset);
  });
  if (bgCustomSolidPanel) {
    if (studioBgPreset !== 'solid-custom') bgCustomSolidPanel.classList.remove('open');
  }

  if (!bgSwatchGrid) return;
  if (!bgSwatchGrid.children.length || forceRebuildPhoto) {
    bgSwatchGrid.innerHTML = '';
    STUDIO_BG_PRESETS.forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bg-swatch';
      btn.dataset.bgPreset = p.id;
      const rawUrl = p.getUrl ? p.getUrl() : p.url;
      const absUrl = rawUrl ? `/${String(rawUrl).replace(/^\/+/, '')}` : '';
      const thumbStyle = p.minimal
        ? 'background: linear-gradient(135deg, #FAF8F3 0%, #EFEAE0 100%);'
        : `background-image: url("${encodeURI(absUrl)}");`;
      btn.innerHTML = `<div class="bg-swatch-thumb" style='${thumbStyle}'></div><span class="bg-swatch-name">${p.label}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        bgCustomSolidPanel?.classList.remove('open');
        applyStudioBgPreset(p.id);
      });
      bgSwatchGrid.appendChild(btn);
    });
  }
  bgSwatchGrid.querySelectorAll('[data-bg-preset]').forEach((el) => {
    el.classList.toggle('active', el.dataset.bgPreset === studioBgPreset);
  });
}

// 绑定内联色相/饱和度/明度连续拖拽 + HEX 输入 + 持久系统取色器（永不关闭面板）
const applyCustomHexLive = (hex, fromHsl = false) => {
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) return;
  studioCustomSolidHex = hex.toUpperCase();
  try { localStorage.setItem('landscape_studio_solid_hex', studioCustomSolidHex); } catch (_) {}
  syncCustomColorTunerUi(studioCustomSolidHex, fromHsl);
  applyStudioBgPreset('solid-custom', true);
};
const onHslDrag = () => {
  const hex = hslToHex(Number(bgTunerH.value), Number(bgTunerS.value), Number(bgTunerL.value));
  applyCustomHexLive(hex, true);
  if (bgTunerHex && document.activeElement !== bgTunerHex) bgTunerHex.value = hex;
  if (bgNativeColorInp) bgNativeColorInp.value = hex.toLowerCase();
};
[bgTunerH, bgTunerS, bgTunerL].forEach((sl) => {
  sl?.addEventListener('input', (e) => { e.stopPropagation(); onHslDrag(); });
  sl?.addEventListener('pointerdown', (e) => e.stopPropagation());
});
bgTunerHex?.addEventListener('input', (e) => {
  e.stopPropagation();
  let v = e.target.value.trim();
  if (!v.startsWith('#')) v = '#' + v;
  if (/^#[0-9A-Fa-f]{6}$/.test(v)) applyCustomHexLive(v, false);
});
bgNativeColorInp?.addEventListener('input', (e) => {
  e.stopPropagation();
  applyCustomHexLive(e.target.value, false);
});
bgNativeColorInp?.addEventListener('click', (e) => e.stopPropagation());

function applyStudioBgPreset(presetId, silent = false) {
  // 1) 纯色预设 / 自定义纯色
  const sp = STUDIO_SOLID_PRESETS.find((x) => x.id === presetId);
  if (sp || presetId === 'solid-custom') {
    const hex = sp ? sp.hex : studioCustomSolidHex;
    const label = sp ? sp.fullLabel : `自定义纯色 (${hex.toUpperCase()})`;
    const rgb = hexToRgbTriplet(hex);
    studioBgPreset = sp ? sp.id : 'solid-custom';
    try { localStorage.setItem('landscape_studio_bg_preset', studioBgPreset); } catch (_) {}
    document.body.dataset.bgStyle = 'solid';
    document.documentElement.style.setProperty('--studio-solid-color', hex);
    document.documentElement.style.setProperty('--studio-solid-rgb', rgb.str);
    document.documentElement.style.removeProperty('--studio-wall-custom');
    const targetMode = sp ? sp.uiMode : (rgb.luma < 0.45 ? 'dark' : 'light');
    if (document.body.dataset.uiMode !== targetMode) {
      applyStudioUiMode(targetMode, true);
    }
    if (bgActiveLabel) bgActiveLabel.textContent = label;
    btnStudioBg?.classList.add('active');
    renderBgSwatches();
    syncOpticalLenses();
    if (!silent) showToast(`已切换纯色画布：${label}`, 2000);
    return;
  }

  // 2) 摄影 / 微光背景
  const p = STUDIO_BG_PRESETS.find((x) => x.id === presetId) || STUDIO_BG_PRESETS[0];
  studioBgPreset = p.id;
  try { localStorage.setItem('landscape_studio_bg_preset', p.id); } catch (_) {}

  if (p.minimal) {
    document.body.dataset.bgStyle = 'minimal';
    document.documentElement.style.removeProperty('--studio-wall-custom');
  } else {
    document.body.dataset.bgStyle = 'photo';
    const rawUrl = p.getUrl ? p.getUrl() : p.url;
    const absUrl = rawUrl ? `/${String(rawUrl).replace(/^\/+/, '')}` : '';
    document.documentElement.style.setProperty('--studio-wall-custom', `url("${encodeURI(absUrl)}")`);
  }
  if (bgActiveLabel) bgActiveLabel.textContent = p.label;
  btnStudioBg?.classList.toggle('active', !p.minimal);
  renderBgSwatches();
  syncOpticalLenses();
  if (!silent) showToast(`已切换网页背景：${p.label}`, 2000);
}

function applyStudioUiMode(mode, silent = false) {
  const m = mode === 'light' ? 'light' : 'dark';
  document.body.dataset.uiMode = m;
  try { localStorage.setItem('landscape_studio_ui_mode', m); } catch (_) {}
  if (btnUiMode) {
    btnUiMode.innerHTML = iconHtml(m === 'light' ? 'moon' : 'sun');
    btnUiMode.title = m === 'light' ? '切换到黑夜液态玻璃模式' : '切换到白天液态玻璃模式';
  }
  // 默认昼夜纯色联动
  if (!silent) {
    if (m === 'light' && studioBgPreset === 'solid-warm-dark') applyStudioBgPreset('solid-warm-white', true);
    else if (m === 'dark' && (studioBgPreset === 'solid-warm-white' || studioBgPreset === 'solid-pure-white' || studioBgPreset === 'solid-warm-stone')) applyStudioBgPreset('solid-warm-dark', true);
  }
  syncOpticalLenses();
  if (!silent) showToast(m === 'light' ? '已切换至白天暖白液态玻璃模式' : '已切换至黑夜曜石液态玻璃模式', 2000);
}

btnUiMode?.addEventListener('click', () => {
  applyStudioUiMode(document.body.dataset.uiMode === 'light' ? 'dark' : 'light');
});
btnStudioBg?.addEventListener('click', (e) => {
  e.stopPropagation();
  exportMenu.classList.remove('open');
  closeGlassSelectMenu();
  renderBgSwatches(true);
  if (studioBgPreset === 'solid-custom') {
    bgCustomSolidPanel?.classList.add('open');
    syncCustomColorTunerUi(studioCustomSolidHex);
  }
  updateGlassEngineBadge();
  bgPickerPop?.classList.toggle('open');
  syncOpticalLenses();
});
glassMatSeg?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-glass-mat]');
  if (!btn) return;
  e.stopPropagation();
  applyGlassMaterialPreset(btn.dataset.glassMat);
});
let pointerDownInsideBgPop = false;
bgPickerPop?.addEventListener('pointerdown', (e) => { pointerDownInsideBgPop = true; e.stopPropagation(); });
bgPickerPop?.addEventListener('click', (e) => e.stopPropagation());
bgVeilSlider?.addEventListener('input', (e) => { applyStudioVeil(e.target.value); syncOpticalLenses(); });
glassClearSlider?.addEventListener('input', (e) => { applyGlassClarity(e.target.value); syncOpticalLenses(); });
overlayClearSlider?.addEventListener('input', (e) => { applyOverlayClarity(e.target.value); });

const btnThumbs = document.getElementById('btnThumbs');
const btnGuides = document.getElementById('btnGuides');
const btnInspector = document.getElementById('btnInspector');
function toggleThumbs() { document.body.classList.toggle('thumbs-closed'); btnThumbs.classList.toggle('active', !document.body.classList.contains('thumbs-closed')); fitSlide(); syncThumbScales(); }
function toggleGuides() { document.body.classList.toggle('show-guides'); btnGuides.classList.toggle('active', document.body.classList.contains('show-guides')); }
function toggleInspector() { document.body.classList.toggle('inspector-closed'); btnInspector.classList.toggle('active', !document.body.classList.contains('inspector-closed')); fitSlide(); }
function toggleImmersive(force) {
  const on = typeof force === 'boolean' ? force : !document.body.classList.contains('immersive');
  document.body.classList.toggle('immersive', on);
  if (on) { setAnnTool('none'); resetStageZoom(); }
  else fitSlide();
}

btnThumbs.addEventListener('click', toggleThumbs);
btnGuides.addEventListener('click', toggleGuides);
btnInspector.addEventListener('click', toggleInspector);
document.getElementById('btnImmersive').addEventListener('click', () => toggleImmersive(true));
document.getElementById('btnExitImmersive').addEventListener('click', () => toggleImmersive(false));

document.getElementById('btnExportMenu').addEventListener('click', (e) => {
  e.stopPropagation();
  bgPickerPop?.classList.remove('open');
  closeGlassSelectMenu();
  exportMenu.classList.toggle('open');
  syncOpticalLenses();
});
document.addEventListener('click', (e) => {
  exportMenu.classList.remove('open');
  if (pointerDownInsideBgPop) { pointerDownInsideBgPop = false; return; }
  if (bgPickerPop?.contains(e.target)) return;
  bgPickerPop?.classList.remove('open');
});

async function triggerNativePptxExport(quality) {
  exportMenu.classList.remove('open');
  const btn = document.getElementById('btnExportMenu');
  btn.disabled = true; btn.textContent = '原生导出中...';
  try {
    const snapshot = await deliverySnapshot(deck,'pptx');
    const res = await fetch('api/export-pptx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quality, deck:snapshot }) });
    if (!res.ok) throw new Error((await res.json()).error || 'HTTP ' + res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${snapshot.meta?.title || '景观方案'}_${quality === 'original' ? '原图定稿' : '汇报高清'}.pptx`;
    a.click();
    URL.revokeObjectURL(url);
    const sc = res.headers.get('X-Slide-Count') || deck.slides.length;
    const lc = res.headers.get('X-Layout-Count') || '';
    showToast(`已导出全原生矢量 .pptx（${sc} 页${lc ? ` / ${lc} 个可复用母版版式` : ''}）！`, 3600);
  } catch (err) {
    showToast(`导出失败：${err.message}`, 4000);
  } finally {
    btn.disabled = false; btn.innerHTML = `${iconHtml('exportDoc')}<span>导出 PPTX</span>`;
  }
}

document.getElementById('btnExportCompact').addEventListener('click', () => triggerNativePptxExport('compact'));
document.getElementById('btnExportOriginal').addEventListener('click', () => triggerNativePptxExport('original'));
document.getElementById('btnPrintPdf').addEventListener('click', () => {
  exportMenu.classList.remove('open');
  if (!deck.slides.some(s=>!s.hidden)) return showToast('没有可打印的可见页');
  deckEl.innerHTML = '';
  deck.slides.forEach((s, i) => {
    const el = renderSlideElement(s, deck, { active: i === currentIdx, renderMode: 'print', idPrefix: `pr-${i}-` });
    deckEl.appendChild(el); applyFontScalesIn(el, s); syncDistributedIn(el);
  });
  setTimeout(() => { window.print(); renderActiveSlide(); }, 150);
});
document.getElementById('btnExportBundle').addEventListener('click', async () => { exportMenu.classList.remove('open'); try { await downloadProject(deck); } catch(e) { showToast(e.message); } });

document.addEventListener('keydown', (e) => {
  if (presenterCtrl?.isActive?.() || e.defaultPrevented || e.isComposing) return;
  if (document.querySelector('.modal-backdrop.open, #aiImgPopover:not([hidden])')) return;
  if (e.target.isContentEditable || e.target.closest?.('input,textarea,select')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    if (e.shiftKey) { e.preventDefault(); doRedo(); } else { e.preventDefault(); doUndo(); } return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return; }
  if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) { e.preventDefault(); setStageZoomManual((stageZoomMode === 'fit' ? getFitScale() : stageZoom) * 1.2); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === '-') { e.preventDefault(); setStageZoomManual((stageZoomMode === 'fit' ? getFitScale() : stageZoom) / 1.2); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === '0') { e.preventDefault(); resetStageZoom(); return; }

  const curSlide = deck?.slides?.[currentIdx];
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && curSlide?.type === 'T09' && t09SelectedVecId) {
    e.preventDefault(); duplicateSelectedT09Vector(curSlide); return;
  }

  if (document.activeElement && (document.activeElement.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName))) return;

  if (e.code === 'Space' && e.target.closest?.('button')) return;
  if (e.code === 'Space' && !e.repeat) { e.preventDefault(); spaceDown = true; stageViewport.classList.add('space-ready'); return; }

  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnId && curSlide) {
    e.preventDefault();
    commitChange(() => { curSlide.annotations = (curSlide.annotations || []).filter((a) => a.id !== selectedAnnId); selectedAnnId = null; });
    showToast('已删除修改圈注'); return;
  }

  const isT09Analysis = curSlide?.type === 'T09' && curSlide.data?.mode !== 'plan' && annTool === 'none';
  if (isT09Analysis) {
    if (e.key === 'Enter' && draftVector) { e.preventDefault(); finishDraftVector(curSlide); return; }
    if (e.key === 'Backspace' && draftVector) { e.preventDefault(); popDraftPoint(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && t09SelectedVecId && !draftVector) {
      e.preventDefault();
      commitChange(() => { curSlide.data.vectors = (curSlide.data.vectors || []).filter((v) => v.id !== t09SelectedVecId); t09SelectedVecId = null; });
      showToast('已删除选中矢量'); return;
    }
    if (e.key.toLowerCase() === 'v') { t09Interact = 'select'; draftVector = null; renderActiveSlide(); renderInspector(); return; }
    if (e.key.toLowerCase() === 'd') { getOrCreateActiveLegend(curSlide); t09Interact = 'draw'; t09SelectedVecId = null; draftVector = null; renderActiveSlide(); renderInspector(); return; }
  }

  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); goTo(currentIdx + 1); }
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goTo(currentIdx - 1); }
  else if (e.key.toLowerCase() === 't') toggleThumbs();
  else if (e.key.toLowerCase() === 'i') toggleInspector();
  else if (e.key.toLowerCase() === 'r') toggleGuides();
  else if (e.key.toLowerCase() === 'f') toggleImmersive();
  else if (e.key === 'Escape') {
    if (draftVector) { cancelDraftVector(); showToast('已取消当前绘制'); return; }
    if (annTool !== 'none') { setAnnTool('none'); return; }
    if (t09SelectedVecId) { t09SelectedVecId = null; renderActiveSlide(); renderInspector(); return; }
    exportMenu.classList.remove('open');
    bgPickerPop?.classList.remove('open');
    closeGlassSelectMenu();
    if (document.body.classList.contains('immersive')) toggleImmersive(false);
  }
});

window.addEventListener('hashchange', () => {
  if (!deck?.slides?.length) return;
  const m = location.hash.match(/slide=(\d+)/);
  if (!m) return;
  const idx = Math.max(0, Math.min(deck.slides.length - 1, Number(m[1]) - 1));
  if (idx !== currentIdx) goTo(idx);
});

document.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; stageViewport.classList.remove('space-ready'); } });
window.addEventListener('blur', () => { spaceDown = false; stageViewport.classList.remove('space-ready'); });
window.addEventListener('resize', () => { fitSlide(); syncThumbScales(); });

// ---------- 启动加载 ----------
async function loadLibrary() {
  const r = await fetch('api/library');
  library = await r.json();
}

async function init() {
  hydrateStudioIcons(document);
  try {
    const UI_DEFAULTS_VER = '2.5';
    if (localStorage.getItem('landscape_studio_ui_defaults_ver') !== UI_DEFAULTS_VER) {
      localStorage.setItem('landscape_studio_ui_defaults_ver', UI_DEFAULTS_VER);
      localStorage.setItem('landscape_studio_ui_mode', 'light');
      localStorage.setItem('landscape_studio_bg_preset', 'solid-warm-white');
      localStorage.setItem('landscape_studio_wall_veil', '76');
      localStorage.setItem('landscape_studio_glass_clear', '84');
      localStorage.setItem('landscape_studio_overlay_clear', '62');
      localStorage.setItem('landscape_studio_glass_material', 'thin');
    }
    studioCustomSolidHex = localStorage.getItem('landscape_studio_solid_hex') || '#F6F3EC';
    const savedMode = localStorage.getItem('landscape_studio_ui_mode') || 'light';
    const savedBg = localStorage.getItem('landscape_studio_bg_preset') || 'solid-warm-white';
    const savedVeil = localStorage.getItem('landscape_studio_wall_veil') || '76';
    const savedClear = localStorage.getItem('landscape_studio_glass_clear') || '84';
    const savedOverlayClear = localStorage.getItem('landscape_studio_overlay_clear') || '62';
    const savedMat = localStorage.getItem('landscape_studio_glass_material') || 'thin';
    applyStudioUiMode(savedMode, true);
    applyStudioBgPreset(savedBg, true);
    applyStudioVeil(savedVeil);
    applyGlassClarity(savedClear);
    applyOverlayClarity(savedOverlayClear);
    applyGlassMaterialPreset(savedMat, true);
  } catch (_) {
    applyStudioUiMode('light', true);
    applyStudioBgPreset('solid-warm-white', true);
    applyStudioVeil(76);
    applyGlassClarity(84);
    applyOverlayClarity(62);
    applyGlassMaterialPreset('thin', true);
  }
  initGlassEffects();
  initGlassSelects();
  initMotionPrism();
  initWorkspaceTools();
  initOpticalLensEngine().then(() => updateGlassEngineBadge());
  await loadLibrary();
  const dr = await fetch('api/deck');
  if (!dr.ok || !dr.headers.get('X-Workspace-Id')) {
    document.body.textContent='此页面需要新版工作台服务。请先在原窗口保存，再重启服务并打开首页。';
    return;
  }
  deck = await dr.json();
  displayTitle(deck);
  startDocument(dr, {
    getDeck: () => deck,
    undoStack, redoStack,
    replace: next => { deck = next; },
    conflict: info => deckHygieneCtrl?.showConflictDialog(info),
  });
  deck.global = deck.global || {};
  ensureOriginStyleSaved();
  if (studioBgPreset === 'sync-ppt') applyStudioBgPreset('sync-ppt', true);
  if (!deck.global.masterplanImg) {
    const t09 = (deck.slides || []).find((s) => s.type === 'T09' && s.data?.planImg);
    deck.global.masterplanImg = t09?.data?.planImg || 'library/samples/masterplan_main.jpg';
  }
  bindLegacyScale(deck);
  deck.history = deck.history || { images: [] };

  const hashM = location.hash.match(/slide=(\d+)/);
  currentIdx = hashM ? Math.max(0, Math.min(deck.slides.length - 1, Number(hashM[1]) - 1)) : 0;
  const s = deck.slides[currentIdx];
  t09Interact = (s?.type === 'T09' && s.data?.mode !== 'plan') ? 'select' : 'none';
  renderAll();
  fitSlide();
  const imageHooks = { getDeck: () => deck, getSlide: () => deck.slides[currentIdx], pushUndo: pushUndoSnapshot,
    showToast, flushSave, renderAll, scheduleAutoSave, setByPath, replaceDeck: next => {
      deck = next;
      currentIdx = Math.max(0, Math.min(currentIdx, (deck.slides?.length || 1) - 1));
      displayTitle(deck);
      renderAll();
      revisionHubCtrl?.updateBadge?.();
      aiDockCtrl?.syncSlideContext?.();
      linksManagerCtrl?.refresh?.();
    } };
  initFolderIngest(imageHooks);
  initSlotImageGen(imageHooks);
  linksManagerCtrl = initLinksManager({
    ...imageHooks,
    renderInspector,
    goTo,
  });
  assetLibraryCtrl = initAssetLibrary({
    getLibrary: () => library,
    reloadLibrary: loadLibrary,
    getDeck: () => deck,
    openLinksManager: () => linksManagerCtrl?.open?.(),
    triggerUpload: () => { singleImgUpload.value = ''; singleImgUpload.click(); },
    showToast,
    applyImageToSelectedSlot: (src) => {
      const slide = deck.slides[currentIdx];
      if (!slide) return false;
      const slideDom = deckEl.querySelector('.slide');
      const fallbackImg = slideDom?.querySelector('img[data-img-path]');
      const targetPath = selectedImgPath || fallbackImg?.dataset?.imgPath;
      if (!targetPath) {
        showToast('当前页没有可替换的图片槽位，请点「贴入画布」以自由图层插入', 2400);
        return false;
      }
      commitChange(() => {
        const prev = getByPath(slide.data, targetPath);
        if (prev && prev !== src) archiveOldImage(deck, prev, slide.type, `${slide.data?.titleZh || slide.type} · 资源库替换`);
        if (targetPath === 'planImg' && slide.type === 'T09' && slide.data?.useGlobalPlan !== false) {
          syncGlobalMasterplan(deck, src);
        } else {
          setByPath(slide.data, targetPath, src);
        }
      }, { rerenderAll: targetPath === 'planImg' && slide.type === 'T09' && slide.data?.useGlobalPlan !== false });
      showToast('已套用资源库图片（保留原有裁剪与滤镜）', 2000);
      return true;
    },
    insertFreeImage: (src) => {
      const slide = deck.slides[currentIdx];
      if (!slide) return;
      commitChange(() => {
        slide.data.freeItems = Array.isArray(slide.data.freeItems) ? slide.data.freeItems : [];
        slide.data.freeItems.push({
          id: uid('fimg'),
          kind: 'image',
          src,
          x: 34, y: 24, w: 32, h: 42,
          rot: 0,
          radius: 8,
          focal: { ...DEFAULT_IMAGE_ADJUST },
        });
      });
      showToast('已从资源库贴入自由图片图层', 2000);
    },
  });
  cadOverlayCtrl = initCadOverlay({
    getDeck: () => deck,
    replaceDeck: imageHooks.replaceDeck,
    goTo,
    showToast,
    onVersionsChanged: () => fileVersionCtrl?.refreshInfo?.(),
  });
  proToolsCtrl = initProTools({
    getDeck: () => deck,
    getSlide: () => deck.slides[currentIdx],
    getCanvasEditor: () => canvasEditor,
    commitChange,
    pushUndo: pushUndoSnapshot,
    scheduleAutoSave,
    renderAll,
    renderActiveAndThumb,
    renderInspector,
    goTo,
    showToast,
  });
  speakerNotesCtrl = initSpeakerNotesAndPdf({
    getDeck: () => deck,
    getSlide: () => deck.slides[currentIdx],
    getCurrentIdx: () => currentIdx,
    scheduleAutoSave,
    flushSave,
    pushUndo: pushUndoSnapshot,
    showToast,
    iconHtml,
  });
  revisionHubCtrl = initRevisionHub({
    getDeck: () => deck,
    getCurrentIdx: () => currentIdx,
    pushUndo: pushUndoSnapshot,
    scheduleAutoSave,
    renderAll,
    goTo,
    showToast,
    setActiveAnnId: (id) => { selectedAnnId = id; renderActiveSlide(); renderInspector(); },
  });
  deckHygieneCtrl = initDeckHygiene({
    showToast,
    protectedRefs,
    onReloadFromDisk: discardAndReload,
    onSaveCopy: keepConflictCopy,
    onForceOverwrite: async () => {
      await overwriteConfirmed();
      showToast('当前稿件已保存', 2800);
    },
  });
  planScaleCtrl = initPlanScaleTools({
    getDeck: () => deck,
    getSlide: () => deck?.slides?.[currentIdx],
    pushUndo: pushUndoSnapshot,
    scheduleAutoSave,
    renderAll,
    showToast,
  });
  variablesCtrl = initVariablesAndConsistency({
    getDeck: () => deck,
    pushUndo: pushUndoSnapshot,
    scheduleAutoSave,
    renderAll,
    goTo,
    showToast,
  });
  initProjectHub({
    getDeck: () => deck,
    getCurrentIdx: () => currentIdx,
    flushSave,
    pushUndo: pushUndoSnapshot,

    openVariablesModal: () => variablesCtrl?.open?.(),
    replaceDeck: (next, targetSlideIdx = null) => {
      deck = next;
      deck.global = deck.global || {};
      ensureOriginStyleSaved();
      if (Number.isInteger(targetSlideIdx)) {
        currentIdx = Math.max(0, Math.min(targetSlideIdx, (deck.slides?.length || 1) - 1));
      } else {
        currentIdx = Math.max(0, Math.min(currentIdx, (deck.slides?.length || 1) - 1));
      }
      renderAll();
      fitSlide();
      aiDockCtrl?.syncSlideContext?.();
      revisionHubCtrl?.updateBadge?.();
    },
    showToast,
  });
  renderInspector();
  fileVersionCtrl = initFileVersionCenter({
    getDeck: () => deck,
    flushSave,
    pushUndo: pushUndoSnapshot,
    showToast,
    goTo,
    onRestoreDeck: (next) => {
      deck = next;
      deck.global = deck.global || {};
      ensureOriginStyleSaved();
      currentIdx = Math.max(0, Math.min(currentIdx, (deck.slides?.length || 1) - 1));
      renderAll();
      fitSlide();
      aiDockCtrl?.syncSlideContext?.();
      revisionHubCtrl?.updateBadge?.();
      linksManagerCtrl?.refresh?.();
    },
    replaceDeck: (next) => {
      deck = next;
      deck.global = deck.global || {};
      ensureOriginStyleSaved();
      currentIdx = Math.max(0, Math.min(currentIdx, (deck.slides?.length || 1) - 1));
      renderAll();
      fitSlide();
      aiDockCtrl?.syncSlideContext?.();
      revisionHubCtrl?.updateBadge?.();
      linksManagerCtrl?.refresh?.();
    },
  });
  presenterCtrl = initPresenterMode({
    showToast,
    getDeck: () => deck,
    getCurrentIdx: () => currentIdx,
    goTo: (idx) => goTo(idx),
    onOpenPublish: openWebPublishModal,
    onCaptureRevision: (payload) => revisionHubCtrl?.capturePresenterFeedback?.(payload),
  });
  document.getElementById('btnPresent')?.addEventListener('click', (e) => {
    presenterCtrl.start({ fromStart: !!e.shiftKey });
  });
  aiDockCtrl = initAiDock({
    getDeck: () => deck,
    getCurrentIdx: () => currentIdx,
    getCurrentSlide: () => deck?.slides?.[currentIdx],
    commitChange,
    pushUndo: pushUndoSnapshot,
    afterBatchChange: ({ rerenderAll = false, syncToc = false } = {}) => {
      if (syncToc) syncTocFromChapters();
      scheduleAutoSave();
      if (rerenderAll) renderAll();
      else renderActiveAndThumb();
    },
    applyGlobalTheme,
    goTo,
    doUndo,
    showToast,
    handleSlideOp,
    switchPlantRegion: (slide, regId) => {
      const rObj = library.plants?.[regId];
      if (!rObj) return;
      commitChange(() => {
        slide.data.region = rObj.id;
        slide.data.regionLabel = rObj.name;
        deck.meta.region = rObj.id;
        slide.data.rows = rObj.rows.map((r) => ({ ...r, items: r.items.slice(0, r.cat === '林带树' ? 5 : 4).map((x) => ({ ...x })) }));
      });
    },
    insertSlideByType: (slideType, t09Mode) => {
      commitChange(() => {
        const s = createSlideTemplate(slideType, deck, library);
        if (slideType === 'T09' && t09Mode && T09_VECTOR_PRESETS[t09Mode]) {
          const pr = T09_VECTOR_PRESETS[t09Mode];
          s.data.mode = t09Mode; s.data.titleZh = pr.titleZh; s.data.titleEn = pr.titleEn;
          s.data.dim = pr.dim; s.data.legendTitle = pr.legendTitle;
          if (t09Mode !== 'plan') { s.data.legendLines = cloneObj(pr.legendLines); s.data.vectors = cloneObj(pr.vectors); }
        }
        deck.slides.splice(currentIdx + 1, 0, s);
        currentIdx = currentIdx + 1;
      }, { rerenderAll: true, syncToc: slideType === 'T03' });
    },
  });
  aiDockCtrl.syncSlideContext();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      syncDistributedIn(deckEl);
      syncDistributedIn(thumbList);
      syncThumbScales();
    });
  }
}

init();
