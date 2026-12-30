import { projectSlide, resolveDeckTextVariables } from './deck-model.mjs';
/* ==========================================================================
   全屏网页汇报演示模块 (studio/src/presenter.js)
   对标 Apple Keynote / PowerPoint 专业汇报体验：
   1. 真全屏 Fullscreen API（支持降级全视口影院模式），16:9 1920x1080 无损自适应缩放
   2. 自动跳过隐藏页，支持三种建筑感转场（优雅溶图 / 推入滑动 / 零延迟直切）
   3. 自动隐身 Apple 液态玻璃悬浮控制条（鼠标静止 2.4s 自动隐藏控制条与光标）
   4. 汇报交互工具箱：
      - 激光笔 (L)：带柔和尾迹的红宝石演示光点
      - 现场画笔圈注 (P / 换色 / C 清除)：汇报答疑时直接在画面上勾画（独立临时层，不污染原稿）
      - 局部放大镜 (Z)：总平面/细节 2.2x 实时放大检视
      - 缩略图快跳抽屉 (G)：底栏胶片缩略图一键跳转任意章节页
      - 汇报计时器：实时已用时长（暂停/重置）
      - 休场遮罩：B 黑屏 / W 白屏，随时恢复
   5. 完整键盘与手势：→/Space/点击翻页、←回退、Home/End、L/P/Z/G/B/W/Esc
   ========================================================================== */

import { renderSlideElement, syncDistributedIn, applyFontScalesIn } from './renderer.js';
import { attachLensToElement } from './optical-lens.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function initPresenterMode(hooks) {
  const overlay = document.getElementById('presenterOverlay');
  if (!overlay) return { start() {}, stop() {}, isActive: () => false };

  const stageWrap = document.getElementById('presStageWrap');
  const stageSlot = document.getElementById('presStageSlot');
  const inkCanvas = document.getElementById('presInkCanvas');
  const laserDot = document.getElementById('presLaserDot');
  const laserTrail = document.getElementById('presLaserTrail');
  const loupeEl = document.getElementById('presLoupe');
  const blackoutEl = document.getElementById('presBlackout');
  const hud = document.getElementById('presHud');
  const filmstrip = document.getElementById('presFilmstrip');
  const filmstripList = document.getElementById('presFilmstripList');
  const counterBtn = document.getElementById('presCounterBtn');
  const slideTitleEl = document.getElementById('presSlideTitle');
  const timerEl = document.getElementById('presTimer');
  const progressBar = document.getElementById('presProgressFill');

  const btnPrev = document.getElementById('presBtnPrev');
  const btnNext = document.getElementById('presBtnNext');
  const btnHome = document.getElementById('presBtnHome');
  const btnLaser = document.getElementById('presBtnLaser');
  const btnPen = document.getElementById('presBtnPen');
  const btnPenColor = document.getElementById('presBtnPenColor');
  const btnClearInk = document.getElementById('presBtnClearInk');
  const btnLoupe = document.getElementById('presBtnLoupe');
  const btnFilmstrip = document.getElementById('presBtnFilmstrip');
  const btnBlackout = document.getElementById('presBtnBlackout');
  const btnTrans = document.getElementById('presBtnTrans');
  const btnFullscreen = document.getElementById('presBtnFullscreen');
  const btnPublish = document.getElementById('presBtnPublish');
  const btnExit = document.getElementById('presBtnExit');
  const btnNotes = document.getElementById('presBtnNotes');
  const btnCaptureRev = document.getElementById('presBtnCaptureRev');
  const notesCard = document.getElementById('presNotesCard');
  const notesMeta = document.getElementById('presNotesMeta');
  const notesBody = document.getElementById('presNotesBody');
  const capturePop = document.getElementById('presCapturePop');
  const captureInput = document.getElementById('presCaptureInput');
  const captureTitle = document.getElementById('presCaptureTitle');
  const captureHint = document.getElementById('presCaptureHint');

  const TRANS_MODES = [
    { id: 'fade', label: '溶图' },
    { id: 'slide', label: '滑动' },
    { id: 'none', label: '直切' },
  ];
  const PEN_COLORS = [
    { hex: '#FF3B30', name: '红' },
    { hex: '#F9D177', name: '金' },
    { hex: '#FFFFFF', name: '白' },
    { hex: '#34C759', name: '绿' },
  ];

  let active = false;
  let visibleIndices = []; // indices into deck.slides (skipping hidden slides)
  let pos = 0; // index into visibleIndices
  let transIdx = 0;
  let tool = 'none'; // none | laser | pen | loupe
  let penColorIdx = 0;
  let blackoutMode = 'none'; // none | black | white
  let hudHideTimer = 0;
  let timerInterval = 0;
  let timerSeconds = 0;
  let timerPaused = false;
  let isDrawing = false;
  let inkBySlideId = new Map(); // slideId -> ImageData / DataURL
  let inkBoundsBySlideId = new Map(); // slideId -> { minX, minY, maxX, maxY } in 1920x1080
  let notesOpen = false;
  let notesFontSize = 14;
  let currentScale = 1;
  let currentRect = { left: 0, top: 0, width: 1920, height: 1080 };
  let filmstripBuilt = false;
  let touchStartX = null;

  const inkCtx = inkCanvas?.getContext('2d') || null;
  if (inkCanvas) {
    inkCanvas.width = 1920;
    inkCanvas.height = 1080;
  }

  function formatTimer(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function startTimer() {
    clearInterval(timerInterval);
    timerSeconds = 0;
    timerPaused = false;
    if (timerEl) timerEl.textContent = '00:00';
    timerInterval = setInterval(() => {
      if (!active || timerPaused) return;
      timerSeconds++;
      if (timerEl) timerEl.textContent = formatTimer(timerSeconds);
    }, 1000);
  }

  function stopTimer() {
    clearInterval(timerInterval);
    timerInterval = 0;
  }

  function showHudTemporarily(forceKeep = false) {
    overlay.classList.remove('pres-idle');
    clearTimeout(hudHideTimer);
    if (!active || forceKeep || filmstrip?.classList.contains('open')) return;
    hudHideTimer = setTimeout(() => {
      if (active && !filmstrip?.classList.contains('open') && tool !== 'pen') {
        overlay.classList.add('pres-idle');
      }
    }, 2400);
  }

  function fitPresenterStage() {
    if (!active || !stageWrap) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scale = Math.min(vw / 1920, vh / 1080);
    currentScale = scale;
    const w = 1920 * scale;
    const h = 1080 * scale;
    const left = (vw - w) / 2;
    const top = (vh - h) / 2;
    currentRect = { left, top, width: w, height: h };
    stageWrap.style.width = `${w.toFixed(1)}px`;
    stageWrap.style.height = `${h.toFixed(1)}px`;
    stageSlot.style.transform = `scale(${scale.toFixed(6)})`;
  }

  function saveCurrentInk() {
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    const slide = deck?.slides?.[sIdx];
    if (!slide || !inkCanvas) return;
    // Check if canvas has any drawn strokes stored
    if (inkCanvas.dataset.dirty === '1') {
      inkBySlideId.set(slide.id || String(sIdx), inkCanvas.toDataURL('image/png'));
    }
  }

  function loadCurrentInk() {
    if (!inkCtx || !inkCanvas) return;
    inkCtx.clearRect(0, 0, 1920, 1080);
    inkCanvas.dataset.dirty = '0';
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    const slide = deck?.slides?.[sIdx];
    if (!slide) return;
    const saved = inkBySlideId.get(slide.id || String(sIdx));
    if (saved) {
      const img = new Image();
      img.onload = () => {
        inkCtx.clearRect(0, 0, 1920, 1080);
        inkCtx.drawImage(img, 0, 0, 1920, 1080);
        inkCanvas.dataset.dirty = '1';
      };
      img.src = saved;
    }
  }

  function clearCurrentInk() {
    if (!inkCtx || !inkCanvas) return;
    inkCtx.clearRect(0, 0, 1920, 1080);
    inkCanvas.dataset.dirty = '0';
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    const slide = deck?.slides?.[sIdx];
    if (slide) inkBySlideId.delete(slide.id || String(sIdx));
  }

  function updateToolUi() {
    overlay.dataset.presTool = tool;
    btnLaser?.classList.toggle('active', tool === 'laser');
    btnPen?.classList.toggle('active', tool === 'pen');
    btnLoupe?.classList.toggle('active', tool === 'loupe');
    if (btnPenColor) {
      const c = PEN_COLORS[penColorIdx];
      btnPenColor.style.display = tool === 'pen' ? 'inline-flex' : 'none';
      btnPenColor.innerHTML = `<span class="pres-color-dot" style="background:${c.hex};"></span>`;
      btnPenColor.title = `画笔颜色：${c.name}（点击切换）`;
    }
    if (btnClearInk) btnClearInk.style.display = tool === 'pen' ? 'inline-flex' : 'none';
    if (laserDot) laserDot.style.opacity = '0';
    if (laserTrail) laserTrail.style.opacity = '0';
    if (loupeEl) loupeEl.style.display = 'none';
    if (inkCanvas) inkCanvas.style.pointerEvents = tool === 'pen' ? 'auto' : 'none';
  }

  function setTool(nextTool) {
    tool = tool === nextTool ? 'none' : nextTool;
    updateToolUi();
    showHudTemporarily(tool === 'pen');
  }

  function setBlackout(mode) {
    blackoutMode = blackoutMode === mode ? 'none' : mode;
    if (blackoutEl) {
      blackoutEl.dataset.mode = blackoutMode;
      blackoutEl.classList.toggle('open', blackoutMode !== 'none');
    }
    btnBlackout?.classList.toggle('active', blackoutMode !== 'none');
  }

  function syncFilmstripActive() {
    if (!filmstripList) return;
    filmstripList.querySelectorAll('.pres-thumb').forEach((el) => {
      const isCur = Number(el.dataset.pos) === pos;
      el.classList.toggle('active', isCur);
      if (isCur && filmstrip?.classList.contains('open')) {
        el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    });
  }

  function buildFilmstrip() {
    if (!filmstripList) return;
    const deck = hooks.getDeck();
    filmstripList.innerHTML = '';
    visibleIndices.forEach((slideIdx, p) => {
      const s = deck.slides[slideIdx];
      const title = resolveDeckTextVariables(s?.data?.titleZh || s?.data?.titleLine1 || s?.data?.heroTitle || s?.type || '', deck);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `pres-thumb${p === pos ? ' active' : ''}`;
      card.dataset.pos = String(p);
      card.innerHTML = `
        <div class="pres-thumb-frame"><div class="pres-thumb-stage"></div></div>
        <div class="pres-thumb-cap"><span>${String(p + 1).padStart(2, '0')}</span><em>${esc(title)}</em></div>`;
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        goToPos(p);
        toggleFilmstrip(false);
      });
      filmstripList.appendChild(card);
      const stg = card.querySelector('.pres-thumb-stage');
      const el = renderSlideElement(s, deck, { active: true, isThumb: true, idPrefix: `pres-th-${p}-` });
      stg.appendChild(el);
      applyFontScalesIn(el, s);
      syncDistributedIn(el);
      const scale = 160 / 1920;
      stg.style.transform = `scale(${scale.toFixed(6)})`;
    });
    filmstripBuilt = true;
  }

  function toggleFilmstrip(force) {
    if (!filmstrip) return;
    const open = typeof force === 'boolean' ? force : !filmstrip.classList.contains('open');
    if (open && !filmstripBuilt) buildFilmstrip();
    filmstrip.classList.toggle('open', open);
    btnFilmstrip?.classList.toggle('active', open);
    if (open) {
      attachLensToElement(filmstrip);
      syncFilmstripActive();
      showHudTemporarily(true);
    } else {
      showHudTemporarily(false);
    }
  }

  function renderCurrentSlide(direction = 0) {
    const deck = hooks.getDeck();
    if (!deck || !visibleIndices.length || !stageSlot) return;
    const sIdx = visibleIndices[pos];
    const slide = deck.slides[sIdx];
    if (!slide) return;

    const trans = TRANS_MODES[transIdx]?.id || 'fade';
    const prevEl = stageSlot.querySelector('.pres-slide-layer.current');
    if (prevEl) {
      prevEl.classList.remove('current');
      prevEl.classList.add('leaving');
      if (trans === 'slide' && direction !== 0) {
        prevEl.classList.add(direction > 0 ? 'slide-out-left' : 'slide-out-right');
      } else if (trans === 'fade') {
        prevEl.classList.add('fade-out');
      }
      setTimeout(() => prevEl.remove(), trans === 'none' ? 0 : 420);
    }

    const layer = document.createElement('div');
    layer.className = 'pres-slide-layer';
    if (trans === 'slide' && direction !== 0) {
      layer.classList.add(direction > 0 ? 'slide-in-right' : 'slide-in-left');
    } else if (trans === 'fade' && direction !== 0) {
      layer.classList.add('fade-in');
    }

    const slideEl = renderSlideElement(slide, deck, { active: true, isThumb: false, renderMode: 'present', idPrefix: `pres-${pos}-` });
    // 演示态彻底禁用所有可编辑态与标注抓手，确保 100% 纯净演示
    slideEl.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
    slideEl.querySelectorAll('.t09-canvas-bar, .t10-rot-handle, .t09-v-handle, .t09-v-mid, .t09-draft-layer, .id-grabber, .id-content-box, .t11a-gutter, .t11a-empty-box, .t14-table-placeholder').forEach((n) => n.remove());
    layer.appendChild(slideEl);
    stageSlot.appendChild(layer);
    applyFontScalesIn(slideEl, slide);
    syncDistributedIn(slideEl);

    // 下一帧触发平滑进入动画
    requestAnimationFrame(() => {
      layer.classList.add('current');
      layer.classList.remove('fade-in', 'slide-in-right', 'slide-in-left');
    });

    // 更新底栏计数器、进度条与标题
    const total = visibleIndices.length;
    if (counterBtn) counterBtn.textContent = `${String(pos + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    const title = resolveDeckTextVariables(slide.data?.titleZh || slide.data?.titleLine1 || slide.data?.heroTitle || slide.type || '', deck);
    if (slideTitleEl) slideTitleEl.textContent = title;
    if (progressBar) progressBar.style.width = `${(((pos + 1) / Math.max(1, total)) * 100).toFixed(2)}%`;
    if (btnPrev) btnPrev.disabled = pos <= 0;
    if (btnNext) btnNext.disabled = pos >= total - 1;

    loadCurrentInk();
    syncFilmstripActive();
    syncNotesCard();
    window.dispatchEvent(new CustomEvent('landscape:presenter-slide-change', { detail: { pos, slideIndex: sIdx, slideId: slide.id } }));
  }

  function syncNotesCard() {
    if (!notesCard || !notesBody) return;
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    const slide = projectSlide(deck.slides[sIdx], deck);
    const raw = String(slide?.speakerNotes || '').trim();
    const sec = raw ? Math.max(8, Math.round(raw.replace(/\s+/g, '').length / 3.8)) : 0;
    if (notesMeta) {
      const title = slide?.data?.titleZh || slide?.data?.titleLine1 || slide?.type || `P${pos + 1}`;
      notesMeta.textContent = `提词 · P${String(pos + 1).padStart(2, '0')} ${title}${sec ? ` · 约 ${sec}s` : ''}`;
    }
    notesBody.style.fontSize = `${notesFontSize}px`;
    if (raw) {
      notesBody.classList.remove('pres-notes-empty');
      notesBody.textContent = raw;
    } else {
      notesBody.classList.add('pres-notes-empty');
      notesBody.textContent = '本页暂未填写汇报讲稿，可在右侧属性台「主创汇报讲稿」一键生成。';
    }
  }

  function toggleNotesCard(force) {
    if (!notesCard) return;
    notesOpen = typeof force === 'boolean' ? force : !notesOpen;
    notesCard.classList.toggle('open', notesOpen);
    btnNotes?.classList.toggle('active', notesOpen);
    if (notesOpen) syncNotesCard();
  }

  function openCapturePop() {
    if (!capturePop || !captureInput || !hooks.onCaptureRevision) return;
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    const slide = deck?.slides?.[sIdx];
    const key = slide?.id || String(sIdx);
    const b = inkBoundsBySlideId.get(key);
    if (captureTitle) captureTitle.textContent = `保存 P${String(sIdx + 1).padStart(2, '0')} 现场意见为改稿待办`;
    if (captureHint) captureHint.textContent = b ? '已检测到本页现场画笔圈画，将自动转为红框圈注' : '未检测到画笔笔迹，将自动在页面中央生成引线标注';
    captureInput.value = '';
    capturePop.classList.add('open');
    showHudTemporarily(true);
    setTimeout(() => captureInput.focus(), 40);
  }

  function closeCapturePop() {
    capturePop?.classList.remove('open');
  }

  function submitCapturePop() {
    if (!captureInput || !hooks.onCaptureRevision) return;
    const comment = captureInput.value.trim();
    if (!comment) return;
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    const slide = deck?.slides?.[sIdx];
    const key = slide?.id || String(sIdx);
    const b = inkBoundsBySlideId.get(key);
    let bbox = null;
    if (b) {
      const pad = 28;
      const x = Math.max(2, ((b.minX - pad) / 1920) * 100);
      const y = Math.max(2, ((b.minY - pad) / 1080) * 100);
      const w = Math.min(96 - x, Math.max(8, ((b.maxX - b.minX + pad * 2) / 1920) * 100));
      const h = Math.min(96 - y, Math.max(8, ((b.maxY - b.minY + pad * 2) / 1080) * 100));
      bbox = { x, y, w, h };
    }
    const ok = hooks.onCaptureRevision({ slideIndex: sIdx, comment, bbox });
    if (ok) {
      closeCapturePop();
      showHudTemporarily(false);
    }
  }

  function goToPos(nextPos) {
    const clamped = Math.max(0, Math.min(visibleIndices.length - 1, nextPos));
    if (clamped === pos && stageSlot.children.length > 0) return;
    saveCurrentInk();
    const dir = clamped > pos ? 1 : (clamped < pos ? -1 : 0);
    pos = clamped;
    renderCurrentSlide(dir);
  }

  function stepSlide(delta) {
    if (blackoutMode !== 'none') { setBlackout('none'); return; }
    goToPos(pos + delta);
  }

  async function toggleNativeFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await overlay.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch (_) {}
  }

  function start({ fromStart = false } = {}) {
    const deck = hooks.getDeck();
    if (!deck?.slides?.length) return;
    visibleIndices = deck.slides
      .map((s, idx) => (s.hidden ? -1 : idx))
      .filter((idx) => idx >= 0);
    if (!visibleIndices.length) return hooks.showToast?.('没有可演示的可见页');

    const curSlideIdx = hooks.getCurrentIdx();
    if (fromStart) {
      pos = 0;
    } else {
      const found = visibleIndices.indexOf(curSlideIdx);
      pos = found >= 0 ? found : 0;
    }

    active = true;
    tool = 'none';
    blackoutMode = 'none';
    filmstripBuilt = false;
    inkBySlideId.clear();
    inkBoundsBySlideId.clear();
    closeCapturePop();
    if (btnCaptureRev) btnCaptureRev.style.display = hooks.onCaptureRevision ? '' : 'none';
    stageSlot.innerHTML = '';

    overlay.classList.add('open');
    document.body.classList.add('presenting');
    if (hud) attachLensToElement(hud);
    if (blackoutEl) blackoutEl.classList.remove('open');
    toggleFilmstrip(false);
    updateToolUi();
    fitPresenterStage();
    renderCurrentSlide(0);
    startTimer();
    showHudTemporarily(false);

    // 主动尝试进入浏览器真全屏（如被浏览器策略拦截则平滑停留在全视口影院演示态）
    if (!document.fullscreenElement && overlay.requestFullscreen) {
      overlay.requestFullscreen().catch(() => {});
    }
  }

  function stop() {
    if (!active) return;
    active = false;
    clearTimeout(hudHideTimer);
    stopTimer();
    tool = 'none';
    blackoutMode = 'none';
    updateToolUi();
    toggleFilmstrip(false);
    overlay.classList.remove('open', 'pres-idle');
    document.body.classList.remove('presenting');
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    // 同步回编辑台当前正在讲解的那一页
    const targetIdx = visibleIndices[pos];
    if (Number.isInteger(targetIdx)) hooks.goTo?.(targetIdx);
  }

  // ---------- 激光笔、现场画笔、2.2x 放大镜交互 ----------
  function clientToSlideCoords(cx, cy) {
    const x = ((cx - currentRect.left) / Math.max(1, currentRect.width)) * 1920;
    const y = ((cy - currentRect.top) / Math.max(1, currentRect.height)) * 1080;
    return { x, y };
  }

  function updateLoupe(cx, cy) {
    if (!loupeEl || tool !== 'loupe') return;
    const inStage = cx >= currentRect.left && cx <= currentRect.left + currentRect.width
      && cy >= currentRect.top && cy <= currentRect.top + currentRect.height;
    if (!inStage) { loupeEl.style.display = 'none'; return; }
    loupeEl.style.display = 'block';
    const size = 240;
    loupeEl.style.left = `${cx - size / 2}px`;
    loupeEl.style.top = `${cy - size / 2}px`;
    const inner = loupeEl.querySelector('.pres-loupe-inner');
    const curSlide = stageSlot.querySelector('.pres-slide-layer.current .slide');
    if (inner && curSlide) {
      if (loupeEl.dataset.slideKey !== String(pos)) {
        loupeEl.dataset.slideKey = String(pos);
        inner.innerHTML = '';
        const clone = curSlide.cloneNode(true);
        inner.appendChild(clone);
      }
      const zoom = currentScale * 2.25;
      const sx = (cx - currentRect.left) / currentScale;
      const sy = (cy - currentRect.top) / currentScale;
      const tx = size / 2 - sx * zoom;
      const ty = size / 2 - sy * zoom;
      inner.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${zoom.toFixed(4)})`;
    }
  }

  overlay.addEventListener('pointermove', (e) => {
    if (!active) return;
    showHudTemporarily(false);
    if (tool === 'laser' && laserDot && laserTrail) {
      laserDot.style.opacity = '1';
      laserDot.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      laserTrail.style.opacity = '0.55';
      laserTrail.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
    } else if (tool === 'loupe') {
      updateLoupe(e.clientX, e.clientY);
    }
  }, { passive: true });

  inkCanvas?.addEventListener('pointerdown', (e) => {
    if (!active || tool !== 'pen' || !inkCtx) return;
    e.stopPropagation();
    isDrawing = true;
    inkCanvas.setPointerCapture?.(e.pointerId);
    const pt = clientToSlideCoords(e.clientX, e.clientY);
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    const key = deck?.slides?.[sIdx]?.id || String(sIdx);
    const prevB = inkBoundsBySlideId.get(key);
    inkBoundsBySlideId.set(key, prevB
      ? { minX: Math.min(prevB.minX, pt.x), minY: Math.min(prevB.minY, pt.y), maxX: Math.max(prevB.maxX, pt.x), maxY: Math.max(prevB.maxY, pt.y) }
      : { minX: pt.x, minY: pt.y, maxX: pt.x, maxY: pt.y });
    inkCtx.beginPath();
    inkCtx.moveTo(pt.x, pt.y);
    inkCtx.lineCap = 'round';
    inkCtx.lineJoin = 'round';
    inkCtx.strokeStyle = PEN_COLORS[penColorIdx].hex;
    inkCtx.lineWidth = 5;
    inkCtx.shadowColor = 'rgba(0,0,0,0.35)';
    inkCtx.shadowBlur = 4;
    inkCanvas.dataset.dirty = '1';
  });
  inkCanvas?.addEventListener('pointermove', (e) => {
    if (!isDrawing || !inkCtx) return;
    const pt = clientToSlideCoords(e.clientX, e.clientY);
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    const key = deck?.slides?.[sIdx]?.id || String(sIdx);
    const prevB = inkBoundsBySlideId.get(key);
    if (prevB) {
      prevB.minX = Math.min(prevB.minX, pt.x);
      prevB.minY = Math.min(prevB.minY, pt.y);
      prevB.maxX = Math.max(prevB.maxX, pt.x);
      prevB.maxY = Math.max(prevB.maxY, pt.y);
    }
    inkCtx.lineTo(pt.x, pt.y);
    inkCtx.stroke();
  });
  const endDraw = () => {
    if (!isDrawing) return;
    isDrawing = false;
    saveCurrentInk();
  };
  inkCanvas?.addEventListener('pointerup', endDraw);
  inkCanvas?.addEventListener('pointercancel', endDraw);

  // 点击舞台翻页（左侧 28% 上一页，右侧 72% 下一页；画笔/缩略图展开时不触发）
  stageWrap?.addEventListener('click', (e) => {
    if (!active || tool === 'pen') return;
    if (filmstrip?.classList.contains('open')) { toggleFilmstrip(false); return; }
    const ratio = (e.clientX - currentRect.left) / Math.max(1, currentRect.width);
    stepSlide(ratio < 0.28 ? -1 : 1);
  });

  // 触控/触摸板滑动翻页
  overlay.addEventListener('touchstart', (e) => { if (active && e.touches.length === 1) touchStartX = e.touches[0].clientX; }, { passive: true });
  overlay.addEventListener('touchend', (e) => {
    if (!active || touchStartX === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? touchStartX) - touchStartX;
    touchStartX = null;
    if (Math.abs(dx) > 48) stepSlide(dx < 0 ? 1 : -1);
  }, { passive: true });

  // 悬浮控制栏按钮事件
  hud?.addEventListener('click', (e) => e.stopPropagation());
  filmstrip?.addEventListener('click', (e) => e.stopPropagation());
  blackoutEl?.addEventListener('click', () => setBlackout('none'));

  btnPrev?.addEventListener('click', () => stepSlide(-1));
  btnNext?.addEventListener('click', () => stepSlide(1));
  btnHome?.addEventListener('click', () => goToPos(0));
  counterBtn?.addEventListener('click', () => toggleFilmstrip());
  btnFilmstrip?.addEventListener('click', () => toggleFilmstrip());
  btnLaser?.addEventListener('click', () => setTool('laser'));
  btnPen?.addEventListener('click', () => setTool('pen'));
  btnPenColor?.addEventListener('click', () => {
    penColorIdx = (penColorIdx + 1) % PEN_COLORS.length;
    updateToolUi();
  });
  btnClearInk?.addEventListener('click', () => {
    const deck = hooks.getDeck();
    const sIdx = visibleIndices[pos];
    inkBoundsBySlideId.delete(deck?.slides?.[sIdx]?.id || String(sIdx));
    clearCurrentInk();
  });
  btnNotes?.addEventListener('click', () => toggleNotesCard());
  btnCaptureRev?.addEventListener('click', () => openCapturePop());
  notesCard?.addEventListener('click', (e) => e.stopPropagation());
  capturePop?.addEventListener('click', (e) => e.stopPropagation());
  document.getElementById('presNotesClose')?.addEventListener('click', () => toggleNotesCard(false));
  document.getElementById('presNotesSmaller')?.addEventListener('click', () => { notesFontSize = Math.max(11, notesFontSize - 2); syncNotesCard(); });
  document.getElementById('presNotesLarger')?.addEventListener('click', () => { notesFontSize = Math.min(22, notesFontSize + 2); syncNotesCard(); });
  document.getElementById('presCaptureClose')?.addEventListener('click', closeCapturePop);
  document.getElementById('presCaptureSave')?.addEventListener('click', submitCapturePop);
  captureInput?.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submitCapturePop(); }
    if (e.key === 'Escape') { e.preventDefault(); closeCapturePop(); }
  });
  btnLoupe?.addEventListener('click', () => setTool('loupe'));
  btnBlackout?.addEventListener('click', () => setBlackout('black'));
  btnTrans?.addEventListener('click', () => {
    transIdx = (transIdx + 1) % TRANS_MODES.length;
    btnTrans.textContent = `转场·${TRANS_MODES[transIdx].label}`;
  });
  btnFullscreen?.addEventListener('click', toggleNativeFullscreen);
  btnPublish?.addEventListener('click', () => {
    stop();
    hooks.onOpenPublish?.();
  });
  btnExit?.addEventListener('click', stop);
  timerEl?.addEventListener('click', () => {
    timerPaused = !timerPaused;
    timerEl.classList.toggle('paused', timerPaused);
    timerEl.title = timerPaused ? '计时已暂停（点击继续，双击清零）' : '汇报计时（点击暂停，双击清零）';
  });
  timerEl?.addEventListener('dblclick', () => {
    timerSeconds = 0;
    timerEl.textContent = '00:00';
  });

  // 全局演示键盘快捷键
  window.addEventListener('keydown', (e) => {
    // 非演示态支持 F5（从头演示） / Shift+F5（从当前页演示）
    if (!active) {
      if (e.key === 'F5') {
        e.preventDefault();
        start({ fromStart: !e.shiftKey });
      }
      return;
    }
    if (capturePop?.classList.contains('open')) return;
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    const k = e.key;
    if (k === 'Escape') {
      e.preventDefault();
      if (blackoutMode !== 'none') setBlackout('none');
      else if (notesOpen) toggleNotesCard(false);
      else if (filmstrip?.classList.contains('open')) toggleFilmstrip(false);
      else if (tool !== 'none') setTool('none');
      else if (hooks.standalone) {
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      }
      else stop();
      return;
    }
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ' || k === 'Enter') {
      e.preventDefault(); stepSlide(1);
    } else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace') {
      e.preventDefault(); stepSlide(-1);
    } else if (k === 'Home') {
      e.preventDefault(); goToPos(0);
    } else if (k === 'End') {
      e.preventDefault(); goToPos(visibleIndices.length - 1);
    } else if (k.toLowerCase() === 'l') {
      e.preventDefault(); setTool('laser');
    } else if (k.toLowerCase() === 'p') {
      e.preventDefault(); setTool('pen');
    } else if (k.toLowerCase() === 'c' && tool === 'pen') {
      e.preventDefault(); clearCurrentInk();
    } else if (k.toLowerCase() === 'z') {
      e.preventDefault(); setTool('loupe');
    } else if (k.toLowerCase() === 'g') {
      e.preventDefault(); toggleFilmstrip();
    } else if (k.toLowerCase() === 'b') {
      e.preventDefault(); setBlackout('black');
    } else if (k.toLowerCase() === 'w') {
      e.preventDefault(); setBlackout('white');
    } else if (k.toLowerCase() === 'f') {
      e.preventDefault(); toggleNativeFullscreen();
    } else if (k.toLowerCase() === 'n') {
      e.preventDefault(); toggleNotesCard();
    } else if (k.toLowerCase() === 'k' && hooks.onCaptureRevision) {
      e.preventDefault(); openCapturePop();
    }
  });

  window.addEventListener('resize', fitPresenterStage);
  document.addEventListener('fullscreenchange', () => {
    if (active) fitPresenterStage();
  });

  return {
    start,
    stop,
    isActive: () => active,
    getCurrentVisibleIndex: () => pos,
    jumpToVisibleIndex: (idx) => goToPos(idx),
  };
}
