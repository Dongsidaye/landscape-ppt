/* ==========================================================================
   CAD 自动导入、坐标配准、竖向标高 & 消防矢量叠加前端控制器 (studio/src/cad-overlay.js)
   - 支持 DXF / SVG / DWG 导入 & 一键载入示范区综合 CAD 样板
   - 实时彩平叠加预览 + 2~3 点精准锚点配准 + 偏移/缩放/旋转微调
   - 一键批量生成 T09 竖向标高、消防登高面/车道、周界围墙、绿地核算分析图
   - 同步写入 links/ 独立 SVG 文件与「彩平 × CAD 联动版本」时间线
   ========================================================================== */

import { attachLensToElement } from './optical-lens.js';
import { syncGlassGlider, upgradeHardwareGlassButtons } from './glass-fx.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const MODE_OPTIONS = [
  { key: 'elevation', label: '竖向标高分析', desc: 'AI 识别高程点与室内±0.00' },
  { key: 'fire', label: '消防分析（登高面+车道）', desc: 'SVG + 原生闭合矢量面' },
  { key: 'boundary', label: '周界围墙与红线', desc: '用地红线与边界折线' },
  { key: 'green', label: '绿地率核算', desc: '闭合绿地范围矢量' },
];

export function initCadOverlay(hooks) {
  const {
    getDeck,
    replaceDeck,
    goTo,
    showToast,
    onVersionsChanged,
  } = hooks;

  let modalEl = null;
  let session = null; // parsed response from /api/cad/parse or /api/cad/sample
  let activePreviewMode = 'elevation';
  let enabledModes = new Set(['elevation', 'fire']);
  let selectedLayersByMode = {}; // mode -> Set<layerName>
  let viewTab = 'overlay'; // 'overlay' | 'anchors'
  let anchors = []; // [{ cad:[nx,ny], plan:[px,py] }]
  let pendingCadPt = null;
  let adjust = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 };
  let maxElevations = 28;
  let previewData = null;

  async function apiJson(url, opts = {}) {
    const r = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    if (!r.ok || j.ok === false) throw new Error(j.error || `请求失败 (${r.status})`);
    return j;
  }

  function autoSelectLayersForSession(sess) {
    selectedLayersByMode = {};
    for (const m of MODE_OPTIONS) {
      const matched = (sess.layers || []).filter((l) => {
        if (m.key === 'elevation') return l.role === 'elevation' || l.textCount > 0;
        if (m.key === 'fire') return l.role === 'fire_zone' || l.role === 'fire_lane';
        if (m.key === 'boundary') return l.role === 'boundary';
        if (m.key === 'green') return l.role === 'green';
        return false;
      });
      selectedLayersByMode[m.key] = new Set(matched.map((l) => l.name));
    }
  }

  async function refreshPreview() {
    if (!session) return;
    try {
      const sel = [...(selectedLayersByMode[activePreviewMode] || [])];
      previewData = await apiJson('api/cad/preview', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: session.sessionId,
          mode: activePreviewMode,
          selectedLayers: sel,
          anchors,
          adjust,
          maxElevations,
        }),
      });
      renderStage();
      renderFoot();
    } catch (err) {
      showToast?.(`预览刷新失败：${err.message}`, 2800);
    }
  }

  async function loadCadFile(file) {
    if (!file) return;
    try {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      let payload;
      if (ext === 'dwg') {
        const b64 = await new Promise((resolve, reject) => {
          const rd = new FileReader();
          rd.onload = () => resolve(rd.result);
          rd.onerror = reject;
          rd.readAsDataURL(file);
        });
        payload = { filename: file.name, base64: b64 };
      } else {
        const text = await file.text();
        payload = { filename: file.name, text };
      }
      session = await apiJson('api/cad/parse', { method: 'POST', body: JSON.stringify(payload) });
      anchors = [];
      pendingCadPt = null;
      adjust = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 };
      autoSelectLayersForSession(session);
      renderAllModal();
      await refreshPreview();
      showToast?.(`已解析 CAD「${session.filename}」：${session.summary.layerCount} 个图层 · ${session.summary.elevationCount} 个标高点`, 2800);
    } catch (err) {
      showToast?.(err.message, 4500);
    }
  }

  async function loadSampleDxf() {
    try {
      session = await apiJson('api/cad/sample', { method: 'POST', body: '{}' });
      anchors = [];
      pendingCadPt = null;
      adjust = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 };
      autoSelectLayersForSession(session);
      renderAllModal();
      await refreshPreview();
      showToast?.('已载入示范区综合 CAD 样板（含建筑轮廓、消防登高面、消防车道、14 个竖向标高与绿地）', 2800);
    } catch (err) {
      showToast?.(`载入样板失败：${err.message}`, 3000);
    }
  }

  async function handleCommit() {
    if (!session) { showToast?.('请先导入 CAD 图纸或载入样板', 2200); return; }
    const modes = [...enabledModes];
    if (!modes.length) { showToast?.('请至少勾选一种要生成的分析图', 2200); return; }
    const layerMap = {};
    for (const m of modes) layerMap[m] = [...(selectedLayersByMode[m] || [])];
    const btn = modalEl.querySelector('#cadBtnCommit');
    btn.disabled = true;
    btn.textContent = '生成中…';
    try {
      const res = await apiJson('api/cad/commit', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: session.sessionId,
          modes,
          layerMap,
          anchors,
          adjust,
          maxElevations,
        }),
      });
      if (res.deck) replaceDeck?.(res.deck);
      onVersionsChanged?.();
      close();
      const first = res.committed?.[0];
      if (first && Number.isInteger(first.slideIndex)) goTo?.(first.slideIndex);
      showToast?.(
        `已生成 ${res.committed?.length || 0} 页 CAD 分析图（${res.versionTag}），SVG 与配准参数已归档至彩平版本中心`,
        3600
      );
    } catch (err) {
      showToast?.(`生成失败：${err.message}`, 3600);
    } finally {
      btn.disabled = false;
      btn.textContent = '一键生成分析图并写入彩平版本';
    }
  }

  function ensureModal() {
    if (modalEl) return modalEl;
    modalEl = document.createElement('div');
    modalEl.id = 'cadImportModal';
    modalEl.className = 'modal-backdrop';
    modalEl.innerHTML = `
      <div class="modal-box cad-modal-box mp-beam-surface" role="dialog" aria-modal="true" aria-label="CAD 自动导入与分析图生成">
        <div class="cad-head">
          <div class="cad-head-left">
            <h3 class="cad-title">CAD 自动导入与分析图生成引擎</h3>
            <span class="cad-sub">竖向标高 AI 识别自动落位 · 消防登高面 SVG/原生矢量叠加 · 彩平版本统一联动</span>
          </div>
          <div class="cad-head-right">
            <button type="button" class="qa-btn icon-pill" id="cadBtnClose" title="关闭 (Esc)">✕</button>
          </div>
        </div>

        <div class="cad-upload-bar" id="cadDropBar">
          <div class="cad-upload-info" id="cadUploadInfo">
            <span>拖入本地 <code>.dxf</code> / <code>.svg</code> / <code>.dwg</code> 总图文件，自动识别标高与消防图层</span>
          </div>
          <div class="cad-upload-acts">
            <input type="file" id="cadFileInp" accept=".dxf,.svg,.dwg" style="display:none" />
            <button type="button" class="qa-btn" id="cadBtnPickFile">选择本地 CAD 文件…</button>
            <button type="button" class="qa-btn" id="cadBtnLoadSample">载入示范区 CAD 样板</button>
          </div>
        </div>

        <div class="cad-body">
          <div class="cad-panel">
            <div class="cad-left-scroll">
              <div class="cad-sec">
                <div class="cad-sec-hd"><span>1. 勾选自动生成的分析图</span><span id="cadModeHint" style="font-weight:400;opacity:.75;">支持一次生成多页</span></div>
                <div class="cad-mode-grid" id="cadModeGrid"></div>
              </div>

              <div class="cad-sec">
                <div class="cad-sec-hd"><span>2. 当前预览分析图与 CAD 图层</span><span id="cadLayerStats" style="font-weight:400;opacity:.75;"></span></div>
                <div class="cad-layer-list" id="cadLayerList">
                  <div style="font-size:11.5px;color:var(--ui-text-2);padding:8px 2px;">请先导入 CAD 图纸或点击上方「载入示范区 CAD 样板」</div>
                </div>
              </div>

              <div class="cad-sec" id="cadElevCtrlSec">
                <div class="cad-sec-hd"><span>3. 竖向标高 AI 密度抽稀</span><strong id="cadMaxElevVal">28 点</strong></div>
                <div class="cad-slider-row">
                  <span>上限点数</span>
                  <input type="range" id="cadMaxElevSlider" min="8" max="60" step="2" value="28" />
                  <strong id="cadMaxElevVal2">28</strong>
                </div>
              </div>

              <div class="cad-sec">
                <div class="cad-sec-hd">
                  <span>4. 叠加位置精调</span>
                  <button type="button" class="qa-btn" id="cadBtnResetAdj" style="height:22px;font-size:10.5px;">归零</button>
                </div>
                <div class="cad-slider-row">
                  <span>X 偏移</span><input type="range" id="cadAdjX" min="-35" max="35" step="0.5" value="0" /><strong id="cadAdjXVal">0%</strong>
                </div>
                <div class="cad-slider-row">
                  <span>Y 偏移</span><input type="range" id="cadAdjY" min="-35" max="35" step="0.5" value="0" /><strong id="cadAdjYVal">0%</strong>
                </div>
                <div class="cad-slider-row">
                  <span>缩放</span><input type="range" id="cadAdjScale" min="0.4" max="1.8" step="0.02" value="1" /><strong id="cadAdjScaleVal">100%</strong>
                </div>
                <div class="cad-slider-row">
                  <span>旋转</span><input type="range" id="cadAdjRot" min="-180" max="180" step="0.5" value="0" /><strong id="cadAdjRotVal">0°</strong>
                </div>
              </div>
            </div>
          </div>

          <div class="cad-panel">
            <div class="cad-right-head">
              <div class="modal-tabs lg-segmented" id="cadViewSeg" role="tablist">
                <button type="button" class="modal-tab active" data-cad-view="overlay">彩平实时叠加预览</button>
                <button type="button" class="modal-tab" data-cad-view="anchors">2~3 点精准锚点配准</button>
              </div>
              <div style="display:flex;align-items:center;gap:6px;" id="cadPreviewModeBtns"></div>
            </div>
            <div class="cad-stage-wrap" id="cadStageWrap"></div>
          </div>
        </div>

        <div class="cad-foot">
          <span id="cadFootStats">等待导入 CAD 图纸…</span>
          <div style="display:flex;align-items:center;gap:8px;">
            <button type="button" class="qa-btn" id="cadBtnClearAnchors" hidden>清除锚点</button>
            <button type="button" class="qa-btn primary" id="cadBtnCommit" disabled>一键生成分析图并写入彩平版本</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modalEl);

    const box = modalEl.querySelector('.modal-box');
    attachLensToElement(box);
    upgradeHardwareGlassButtons(box);

    modalEl.addEventListener('click', (e) => { if (e.target === modalEl) close(); });
    modalEl.querySelector('#cadBtnClose').addEventListener('click', close);

    const fileInp = modalEl.querySelector('#cadFileInp');
    modalEl.querySelector('#cadBtnPickFile').addEventListener('click', () => { fileInp.value = ''; fileInp.click(); });
    fileInp.addEventListener('change', () => { if (fileInp.files?.[0]) loadCadFile(fileInp.files[0]); });
    modalEl.querySelector('#cadBtnLoadSample').addEventListener('click', loadSampleDxf);

    const dropBar = modalEl.querySelector('#cadDropBar');
    dropBar.addEventListener('dragover', (e) => { e.preventDefault(); dropBar.classList.add('is-dragover'); });
    dropBar.addEventListener('dragleave', () => dropBar.classList.remove('is-dragover'));
    dropBar.addEventListener('drop', (e) => {
      e.preventDefault();
      dropBar.classList.remove('is-dragover');
      if (e.dataTransfer?.files?.[0]) loadCadFile(e.dataTransfer.files[0]);
    });

    modalEl.querySelectorAll('#cadViewSeg .modal-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        viewTab = btn.dataset.cadView;
        modalEl.querySelectorAll('#cadViewSeg .modal-tab').forEach((b) => b.classList.toggle('active', b === btn));
        requestAnimationFrame(() => syncGlassGlider?.(modalEl.querySelector('#cadViewSeg')));
        renderStage();
      });
    });

    // Density & Adjust sliders
    const maxElevSlider = modalEl.querySelector('#cadMaxElevSlider');
    maxElevSlider.addEventListener('input', () => {
      maxElevations = Number(maxElevSlider.value);
      modalEl.querySelector('#cadMaxElevVal').textContent = `${maxElevations} 点`;
      modalEl.querySelector('#cadMaxElevVal2').textContent = String(maxElevations);
      refreshPreview();
    });

    const bindSlider = (id, key, fmt, valId) => {
      const inp = modalEl.querySelector(id);
      inp.addEventListener('input', () => {
        const v = Number(inp.value);
        if (key === 'scale') { adjust.scaleX = v; adjust.scaleY = v; }
        else adjust[key] = v;
        modalEl.querySelector(valId).textContent = fmt(v);
        refreshPreview();
      });
    };
    bindSlider('#cadAdjX', 'offsetX', (v) => `${v}%`, '#cadAdjXVal');
    bindSlider('#cadAdjY', 'offsetY', (v) => `${v}%`, '#cadAdjYVal');
    bindSlider('#cadAdjScale', 'scale', (v) => `${Math.round(v * 100)}%`, '#cadAdjScaleVal');
    bindSlider('#cadAdjRot', 'rotateDeg', (v) => `${v}°`, '#cadAdjRotVal');

    modalEl.querySelector('#cadBtnResetAdj').addEventListener('click', () => {
      adjust = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotateDeg: 0 };
      modalEl.querySelector('#cadAdjX').value = 0; modalEl.querySelector('#cadAdjXVal').textContent = '0%';
      modalEl.querySelector('#cadAdjY').value = 0; modalEl.querySelector('#cadAdjYVal').textContent = '0%';
      modalEl.querySelector('#cadAdjScale').value = 1; modalEl.querySelector('#cadAdjScaleVal').textContent = '100%';
      modalEl.querySelector('#cadAdjRot').value = 0; modalEl.querySelector('#cadAdjRotVal').textContent = '0°';
      refreshPreview();
    });

    modalEl.querySelector('#cadBtnClearAnchors').addEventListener('click', () => {
      anchors = [];
      pendingCadPt = null;
      refreshPreview();
    });
    modalEl.querySelector('#cadBtnCommit').addEventListener('click', handleCommit);

    return modalEl;
  }

  function renderAllModal() {
    if (!modalEl) return;

    // Upload info
    const infoEl = modalEl.querySelector('#cadUploadInfo');
    if (session) {
      infoEl.innerHTML = `<strong>${esc(session.filename)}</strong>
        <span class="cad-role-tag">${esc(session.format.toUpperCase())}</span>
        <span>${session.summary.layerCount} 图层 · ${session.summary.polyCount} 矢量 · ${session.summary.elevationCount} 标高点</span>`;
    }
    modalEl.querySelector('#cadBtnCommit').disabled = !session;

    // Mode checkboxes
    const modeGrid = modalEl.querySelector('#cadModeGrid');
    modeGrid.innerHTML = MODE_OPTIONS.map((m) => `
      <label class="cad-mode-card ${enabledModes.has(m.key) ? 'is-active' : ''}">
        <input type="checkbox" data-cad-mode="${m.key}" ${enabledModes.has(m.key) ? 'checked' : ''} />
        <div>
          <div style="font-weight:600;">${esc(m.label)}</div>
          <div style="font-size:10px;opacity:.72;">${esc(m.desc)}</div>
        </div>
      </label>`).join('');
    modeGrid.querySelectorAll('input[data-cad-mode]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const k = chk.dataset.cadMode;
        if (chk.checked) {
          enabledModes.add(k);
          activePreviewMode = k;
        } else {
          enabledModes.delete(k);
        }
        renderAllModal();
        refreshPreview();
      });
    });

    // Right preview mode quick switcher
    const pvBtns = modalEl.querySelector('#cadPreviewModeBtns');
    pvBtns.innerHTML = MODE_OPTIONS.map((m) =>
      `<button type="button" class="qa-btn ${activePreviewMode === m.key ? 'primary' : ''}" data-pv-mode="${m.key}" style="height:26px;font-size:11px;padding:0 9px;">${esc(m.label.split('（')[0])}</button>`
    ).join('');
    pvBtns.querySelectorAll('[data-pv-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        activePreviewMode = b.dataset.pvMode;
        renderAllModal();
        refreshPreview();
      });
    });

    // Layers list for activePreviewMode
    const layerList = modalEl.querySelector('#cadLayerList');
    if (!session) {
      layerList.innerHTML = `<div style="font-size:11.5px;color:var(--ui-text-2);padding:8px 2px;">请先导入 CAD 图纸或载入示范区 CAD 样板</div>`;
    } else {
      const selSet = selectedLayersByMode[activePreviewMode] || new Set();
      modalEl.querySelector('#cadLayerStats').textContent = `已选 ${selSet.size} / ${session.layers.length}`;
      layerList.innerHTML = session.layers.map((l) => `
        <label class="cad-layer-row">
          <div class="cad-layer-left">
            <input type="checkbox" data-cad-layer="${esc(l.name)}" ${selSet.has(l.name) ? 'checked' : ''} />
            <span class="cad-layer-dot" style="background:${esc(l.color)}"></span>
            <span class="cad-layer-name" title="${esc(l.name)}">${esc(l.name)}</span>
          </div>
          <span class="cad-role-tag">${esc(l.roleLabel)} · ${l.entityCount}</span>
        </label>`).join('');
      layerList.querySelectorAll('input[data-cad-layer]').forEach((chk) => {
        chk.addEventListener('change', () => {
          const set = (selectedLayersByMode[activePreviewMode] ||= new Set());
          if (chk.checked) set.add(chk.dataset.cadLayer);
          else set.delete(chk.dataset.cadLayer);
          modalEl.querySelector('#cadLayerStats').textContent = `已选 ${set.size} / ${session.layers.length}`;
          refreshPreview();
        });
      });
    }

    renderStage();
    renderFoot();
  }

  function getMasterplanImgSrc() {
    const deck = getDeck?.();
    return deck?.global?.masterplanImg || deck?.slides?.find((s) => s.type === 'T09' && s.data?.planImg)?.data?.planImg || 'library/samples/masterplan_main.jpg';
  }

  function renderStage() {
    if (!modalEl) return;
    const wrap = modalEl.querySelector('#cadStageWrap');
    const mpSrc = getMasterplanImgSrc();
    modalEl.querySelector('#cadBtnClearAnchors').hidden = anchors.length === 0 && !pendingCadPt;

    if (!session) {
      wrap.innerHTML = `<div class="cad-overlay-stage"><div style="text-align:center;color:#94a3b8;font-size:13px;line-height:1.7;">
        拖入 <code>.dxf</code> / <code>.svg</code> / <code>.dwg</code> 总图，或点击上方「载入示范区 CAD 样板」<br/>
        系统将自动识别竖向标高、消防登高面与绿地边界，并精准叠加至彩平图
      </div></div>`;
      return;
    }

    if (viewTab === 'overlay') {
      const svgInner = previewData?.svgMarkup
        ? previewData.svgMarkup.replace(/^[\s\S]*?<svg[^>]*>/i, '').replace(/<\/svg>\s*$/i, '')
        : '';
      wrap.innerHTML = `
        <div class="cad-overlay-stage">
          <div class="cad-overlay-frame">
            <img src="${esc(mpSrc)}" alt="全局彩平底图" />
            <svg viewBox="0 0 1355 1080" preserveAspectRatio="none">${svgInner}</svg>
          </div>
        </div>`;
      return;
    }

    // 2~3 point interactive anchor registration split view
    const wireElems = (session.previewPolys || []).map((p) => {
      const pts = p.points.map(([x, y]) => `${(x * 10).toFixed(1)},${(y * 10).toFixed(1)}`).join(' ');
      const clr = p.role === 'fire_zone' ? '#FF453A' : (p.role === 'building' ? '#C084FC' : (p.role === 'boundary' ? '#F9D177' : '#38BDF8'));
      return p.closed
        ? `<polygon points="${pts}" fill="${clr}" fill-opacity="0.12" stroke="${clr}" stroke-width="2"/>`
        : `<polyline points="${pts}" fill="none" stroke="${clr}" stroke-width="1.8"/>`;
    }).join('');

    const cadPins = anchors.map((a, i) =>
      `<g><circle cx="${a.cad[0] * 10}" cy="${a.cad[1] * 10}" r="16" fill="#A855F7" stroke="#fff" stroke-width="3"/><text x="${a.cad[0] * 10}" y="${a.cad[1] * 10 + 5}" fill="#fff" font-size="15" font-weight="700" text-anchor="middle">${i + 1}</text></g>`
    ).join('') + (pendingCadPt
      ? `<circle cx="${pendingCadPt[0] * 10}" cy="${pendingCadPt[1] * 10}" r="18" fill="#EC4899" stroke="#fff" stroke-width="3"/>`
      : '');

    const planPins = anchors.map((a, i) =>
      `<g><circle cx="${a.plan[0] * 13.55}" cy="${a.plan[1] * 10.8}" r="18" fill="#38BDF8" stroke="#fff" stroke-width="3"/><text x="${a.plan[0] * 13.55}" y="${a.plan[1] * 10.8 + 6}" fill="#fff" font-size="16" font-weight="700" text-anchor="middle">${i + 1}</text></g>`
    ).join('');

    wrap.innerHTML = `
      <div class="cad-anchor-split">
        <div class="cad-pick-box">
          <div class="cad-pick-cap">A. 点击 CAD 建筑角点 / 红线拐点（${pendingCadPt ? '已选源点，请点右侧彩平对应点' : `已配对 ${anchors.length} 组`}）</div>
          <div class="cad-pick-canvas" id="cadPickLeft">
            <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">${wireElems}${cadPins}</svg>
          </div>
        </div>
        <div class="cad-pick-box">
          <div class="cad-pick-cap">B. 点击彩平图上对应角点（2 点相似配准 / 3 点仿射配准）</div>
          <div class="cad-pick-canvas" id="cadPickRight">
            <img src="${esc(mpSrc)}" alt="彩平图" style="object-fit:fill;" />
            <svg viewBox="0 0 1355 1080" preserveAspectRatio="none">${planPins}</svg>
          </div>
        </div>
      </div>`;

    wrap.querySelector('#cadPickLeft').addEventListener('click', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      const nx = Number((((e.clientX - r.left) / r.width) * 100).toFixed(2));
      const ny = Number((((e.clientY - r.top) / r.height) * 100).toFixed(2));
      pendingCadPt = [nx, ny];
      renderStage();
    });

    wrap.querySelector('#cadPickRight').addEventListener('click', (e) => {
      if (!pendingCadPt) { showToast?.('请先在左侧 CAD 线框上点击一个特征角点', 2000); return; }
      const r = e.currentTarget.getBoundingClientRect();
      const px = Number((((e.clientX - r.left) / r.width) * 100).toFixed(2));
      const py = Number((((e.clientY - r.top) / r.height) * 100).toFixed(2));
      anchors.push({ cad: pendingCadPt, plan: [px, py] });
      if (anchors.length > 3) anchors = anchors.slice(-3);
      pendingCadPt = null;
      refreshPreview();
      showToast?.(`已锁定第 ${anchors.length} 组锚点（${anchors.length >= 3 ? '3 点仿射矩阵' : anchors.length === 2 ? '2 点相似矩阵' : '再选 1 组即可精准对齐'}）`, 2200);
    });
  }

  function renderFoot() {
    if (!modalEl) return;
    const el = modalEl.querySelector('#cadFootStats');
    if (!session) { el.textContent = '等待导入 CAD 图纸…'; return; }
    const methodLbl = previewData?.method === 'affine-3pt'
      ? '3 点仿射配准'
      : (previewData?.method === 'similarity-2pt' ? '2 点相似配准' : '自动框对齐');
    el.textContent = `当前预览：${previewData?.titleZh || activePreviewMode} · 已生成 ${previewData?.vectors?.length || 0} 个矢量/标高对象 · 配准方式：${methodLbl}（锚点 ${anchors.length} 组）`;
  }

  function open() {
    ensureModal();
    modalEl.classList.add('open');
    renderAllModal();
    requestAnimationFrame(() => syncGlassGlider?.(modalEl.querySelector('#cadViewSeg')));
  }

  function close() {
    if (modalEl) modalEl.classList.remove('open');
  }

  document.getElementById('btnCadImport')?.addEventListener('click', open);

  return { open, close };
}
