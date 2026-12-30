/* ==========================================================================
   T09 / T16 总图真实比例尺标定、实时测距算面积与步行服务半径圆 UI (studio/src/plan-scale-ui.js)
   - 零顶栏膨胀：仅在选中 T09 / T16 页时挂载于右侧属性台
   - 支持画布两点交互式标定，按底图、裁切、画框共享，仅同步同视图 T09
   - 实时计算 T09 动线真实长度/步行时间、闭合多边形真实面积，一键写入图例或 T16 面积指标
   - 一键投放 50m / 100m / 150m / 300m 真实比例步行服务半径圆（支持原生 PPTX 导出）
   ========================================================================== */

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

import { measureT09Vector as measureVectorLocally, planView, activeScale, calibrateView } from './deck-model.mjs';
export { measureVectorLocally };

export function initPlanScaleTools(hooks) {
  const { getDeck, getSlide, pushUndo, scheduleAutoSave, renderAll, showToast } = hooks;
  let calibPoints = [];
  let overlayEl = null;

  function clearCalibOverlay() {
    calibPoints = [];
    if (overlayEl) {
      overlayEl.remove();
      overlayEl = null;
    }
  }

  function startInteractiveCalibration(onDone) {
    clearCalibOverlay();
    const slideEl = document.querySelector('#deck .slide.active') || document.querySelector('#deck .slide');
    const planArea = slideEl?.querySelector('.t09-plan-wrap, .t16-plan-wrap');
    if (!planArea) {
      showToast('请先切换到包含彩平的 T09 或 T16 页面', 2600);
      return;
    }
    calibPoints = [];

    overlayEl = document.createElement('div');
    overlayEl.className = 'ps-calib-overlay';
    overlayEl.innerHTML = `
      <svg class="ps-calib-svg" viewBox="0 0 100 100" preserveAspectRatio="none"></svg>
      <div class="ps-calib-banner">
        <span id="psCalibHint">比例尺标定：请依次点击总图上已知距离的 2 个基准点（例如楼宽或红线边）</span>
        <button type="button" id="psCalibCancel" class="qa-btn" style="height:24px;padding:0 10px;">取消</button>
      </div>
    `;
    const target = getSlide();
    const view = JSON.stringify(planView(target,getDeck()));
    const overlay = overlayEl;
    if (getComputedStyle(planArea).position==='static') planArea.style.position = 'relative';
    planArea.appendChild(overlayEl);

    const svg = overlayEl.querySelector('.ps-calib-svg');
    const hint = overlayEl.querySelector('#psCalibHint');
    overlayEl.querySelector('#psCalibCancel').addEventListener('click', (e) => {
      e.stopPropagation();
      clearCalibOverlay();
    });

    overlayEl.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('.ps-calib-banner') || calibPoints.length>=2) return;
      e.stopPropagation();
      const rect = overlayEl.getBoundingClientRect();
      const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
      const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
      calibPoints.push([Number(x.toFixed(2)), Number(y.toFixed(2))]);

      if (calibPoints.length === 1) {
        svg.innerHTML = `<circle cx="${x}" cy="${y}" r="1.2" fill="#F9D177" stroke="#000" stroke-width="0.3"/>`;
        hint.textContent = '已选第 1 点，请点击第 2 个基准点...';
      } else if (calibPoints.length === 2) {
        const [p1, p2] = calibPoints;
        svg.innerHTML = `
          <line x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" stroke="#F9D177" stroke-width="0.6" stroke-dasharray="1.8 1"/>
          <circle cx="${p1[0]}" cy="${p1[1]}" r="1.2" fill="#F9D177" stroke="#000" stroke-width="0.3"/>
          <circle cx="${p2[0]}" cy="${p2[1]}" r="1.2" fill="#F9D177" stroke="#000" stroke-width="0.3"/>
        `;
        const banner = overlayEl.querySelector('.ps-calib-banner');
        banner.innerHTML = `
          <span>输入两点间真实距离（米）：</span>
          <input id="psMetersInput" type="number" min="1" max="50000" step="0.5" value="50" class="ps-inline-inp" />
          <button type="button" id="psMetersConfirm" class="qa-btn primary" style="height:26px;padding:0 12px;">确认标定</button>
          <button type="button" id="psMetersCancel" class="qa-btn" style="height:26px;padding:0 10px;">取消</button>
        `;
        const inp = banner.querySelector('#psMetersInput');
        inp.focus();
        inp.select();
        const submit = async () => {
          const meters = Number(inp.value);
          try {
            const res = await fetch('api/t09/calibrate-scale', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ p1, p2, meters, width:planArea.offsetWidth, height:planArea.offsetHeight }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
            const deck = getDeck();
            if (target !== getSlide() || !overlay.isConnected || overlay!==overlayEl ||
                view!==JSON.stringify(planView(target,deck))) return;
            pushUndo();
            const count=calibrateView(deck,target,data.planScale);
            scheduleAutoSave();
            clearCalibOverlay();
            renderAll();
            onDone?.(data.planScale);
            showToast(`总图比例尺标定成功（基准 ${meters}m · 已同步同视图 ${count} 页）`, 3200);
          } catch (err) {
            showToast(`标定失败：${err.message}`, 3600);
          }
        };
        banner.querySelector('#psMetersConfirm').addEventListener('click', (e2) => { e2.stopPropagation(); submit(); });
        banner.querySelector('#psMetersCancel').addEventListener('click', (e2) => { e2.stopPropagation(); clearCalibOverlay(); });
        inp.addEventListener('keydown', (e2) => {
          e2.stopPropagation();
          if (e2.key === 'Enter') { e2.preventDefault(); submit(); }
          if (e2.key === 'Escape') { e2.preventDefault(); clearCalibOverlay(); }
        });
      }
    });
  }

  async function addRadiusRing(radiusMeters) {
    const deck = getDeck();
    const slide = getSlide();
    if (!slide || slide.type !== 'T09') {
      showToast('步行服务半径圆仅支持添加在 T09 总图分析页', 2600);
      return;
    }
    const scale = activeScale(slide,deck);
    if (!scale?.metersPerPctX) {
      showToast('请先完成一次「两点标定比例尺」后再添加真实比例半径圆', 3000);
      return;
    }
    if (slide.data.mode === 'plan' && !confirm('添加步行服务半径圆会将本页从「总平面点标模式」切换为「尺度分析模式」（原编号点标数据会保留但暂时隐藏），是否继续？')) {
      return;
    }
    try {
      const res = await fetch('api/t09/radius-vector', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cx: 50,
          cy: 50,
          radiusMeters,
          planScale: scale,
          color: '#0A84FF',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (getSlide()!==slide || scale!==activeScale(slide,getDeck())) return;
      pushUndo();
      slide.data.vectors = slide.data.vectors || [];
      if (slide.data.mode === 'plan') slide.data.mode = 'scale';
      slide.data.vectors.push(data.vector);
      scheduleAutoSave();
      renderAll();
      showToast(`已添加真实比例 ${radiusMeters}m 步行服务半径圆（支持原生 PPTX 导出）`, 3000);
    } catch (err) {
      showToast(`添加半径圆失败：${err.message}`, 3600);
    }
  }

  function appendInspectorPlanScaleSection(container) {
    if (!container) return;
    const deck = getDeck();
    const slide = getSlide();
    const old = container.querySelector('#psInspectorSection');
    if (old) old.remove();
    if (!slide || !['T09', 'T16'].includes(slide.type)) return;

    const ps = activeScale(slide,deck);
    const vectors = slide.data?.vectors || [];
    const measuredRows = ps
      ? vectors.map((v, idx) => ({ v, idx, m: measureVectorLocally(v, ps, slide.data.legendLines) })).filter((x) => x.m)
      : [];

    const sec = document.createElement('div');
    sec.id = 'psInspectorSection';
    sec.className = 'insp-section ps-section';
    sec.innerHTML = `
      <div class="ps-head">
        <span class="insp-sec-title" style="margin:0;">总图比例尺 · 实时测距 / 算面积 / 步行圈</span>
        <span class="ps-badge${ps ? ' ok' : ''}">${ps ? `已标定 · 基准 ${ps.refMeters}m` : '未标定'}</span>
      </div>
      <div class="ps-row">
        <button type="button" id="psBtnCalib" class="qa-btn ps-btn">${ps ? '重新两点标定' : '两点标定总图比例尺'}</button>
        ${ps ? '<button type="button" id="psBtnClearCalib" class="qa-btn ps-btn">重置</button>' : ''}
      </div>
      ${slide.type === 'T09' ? `
        ${!ps && vectors.some(v=>v.kind==='radius'||v.autoMeasure) ? '<div class="insp-hint">测量标注缺少有效标定，请重新标定后交付。</div>' : ''}
        <div class="ps-sub-lbl">一键投放真实比例步行服务半径圆：</div>
        <div class="ps-radius-row">
          <button type="button" class="insp-chip" data-ps-rad="50">+50m</button>
          <button type="button" class="insp-chip" data-ps-rad="100">+100m</button>
          <button type="button" class="insp-chip" data-ps-rad="150">+150m</button>
          <button type="button" class="insp-chip" data-ps-rad="300">+300m</button>
        </div>
      ` : ''}
      ${measuredRows.length ? `
        <div class="ps-sub-lbl">本页矢量实时真实物理测算（共 ${measuredRows.length} 条）：</div>
        <div class="ps-measure-list">
          ${measuredRows.map((x) => `
            <div class="ps-m-row">
              <span>#${x.idx + 1} ${esc(x.v.label || (x.v.kind === 'radius' ? '服务半径圆' : '动线/分区'))}</span>
              <strong>${esc(x.m.summary)}</strong>
              ${x.v.kind !== 'radius' ? `<button type="button" class="ps-apply-btn" data-ps-apply="${x.idx}" title="将真实测算写入该矢量标签">写入标注</button>` : ''}
            </div>
          `).join('')}
        </div>
      ` : (slide.type === 'T16'
        ? (ps
          ? '<div class="insp-hint">本页节点放大平面已独立标定比例尺（不与 T09 总平面串值）。如需绘制动线或步行服务半径圆，请在 T09 总图分析页操作。</div>'
          : '<div class="insp-hint">可在放大平面上拉出已知长度线段记录本节点独立比例尺（仅绑定本页，不与 T09 总平面串值）。</div>')
        : (ps
          ? '<div class="insp-hint">在总图上绘制动线或闭合多边形后，将自动在此显示真实米数、步行时间与平方米面积。</div>'
          : '<div class="insp-hint">在总图上拉出任意一条已知长度线段完成标定，即可在相同底图与裁切的 T09 页解锁真实测距、面积估算与步行半径圆。</div>'))}
    `;

    sec.querySelector('#psBtnCalib')?.addEventListener('click', () => startInteractiveCalibration());
    sec.querySelector('#psBtnClearCalib')?.addEventListener('click', () => {
      pushUndo();
      calibrateView(deck,slide,null);
      scheduleAutoSave();
      renderAll();
      showToast('已清除总图比例尺标定', 2200);
    });
    sec.querySelectorAll('[data-ps-rad]').forEach((b) => {
      b.addEventListener('click', () => addRadiusRing(Number(b.dataset.psRad)));
    });
    sec.querySelectorAll('[data-ps-apply]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(b.dataset.psApply);
        const item = measuredRows.find((x) => x.idx === idx);
        if (!item) return;
        pushUndo();
        item.v.autoMeasure = true;
        item.v.label = item.m.label;
        scheduleAutoSave();
        renderAll();
        showToast(`已将真实测算结果「${item.v.label}」写入矢量标注`, 2400);
      });
    });

    container.appendChild(sec);
  }

  return { appendInspectorPlanScaleSection, startInteractiveCalibration, addRadiusRing, clearCalibOverlay };
}
