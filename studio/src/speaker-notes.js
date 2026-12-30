import { deliverySnapshot } from './delivery.js';
/* ==========================================================================
   汇报讲稿 / 演讲者备注 + 高清 PDF 导出模块 (studio/src/speaker-notes.js)
   - 在右侧属性台底部挂载「主创汇报讲稿」编辑区（字数与口播时长预估、单页生成/AI润色/全册补全）
   - 绑定导出菜单中的 3 项服务端高清 PDF 导出（A3印刷原画 / 微信审图压缩 / 含讲稿讲义）
   - 供全屏演示模式 presenter.js 调用，按 N 键呼出半透液态玻璃提词卡
   ========================================================================== */

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function estimateSpeakSeconds(text) {
  const chars = String(text || '').replace(/\s+/g, '').length;
  if (!chars) return 0;
  return Math.max(8, Math.round(chars / 3.8));
}

export function initSpeakerNotesAndPdf(hooks) {
  const { getDeck, getSlide, getCurrentIdx, scheduleAutoSave, flushSave, pushUndo, showToast, iconHtml } = hooks;

  async function triggerServerPdfExport(mode) {
    const exportMenu = document.getElementById('exportMenu');
    exportMenu?.classList.remove('open');
    const btn = document.getElementById('btnExportMenu');
    const modeLabel = mode === 'handout' ? '汇报讲义 PDF' : (mode === 'compact' ? '微信审图 PDF' : 'A3 印刷原画 PDF');
    if (btn) {
      btn.disabled = true;
      btn.textContent = `导出 ${modeLabel}...`;
    }
    showToast(`正在渲染 ${modeLabel}，请稍候...`, 4000);
    try {
      const deck = await deliverySnapshot(getDeck(),mode);
      const res = await fetch('api/export-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, deck }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const suffix = mode === 'handout' ? '汇报讲义' : (mode === 'compact' ? '微信审图高清' : 'A3印刷原画');
      a.href = url;
      a.download = `${(deck?.meta?.title || '景观方案').replace(/[\\/:*?"<>|]/g, '_')}_${suffix}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      const sc = res.headers.get('X-Slide-Count') || (deck?.slides || []).filter((s) => !s.hidden).length;
      const mb = (blob.size / (1024 * 1024)).toFixed(2);
      showToast(`已导出 ${modeLabel}（${sc} 页 · ${mb} MB）`, 3800);
    } catch (err) {
      showToast(`PDF 导出失败：${err.message}`, 4500);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `${iconHtml ? iconHtml('exportDoc') : ''}<span>导出 PPTX</span>`;
      }
    }
  }

  document.getElementById('btnExportPdfPrint')?.addEventListener('click', () => triggerServerPdfExport('print'));
  document.getElementById('btnExportPdfCompact')?.addEventListener('click', () => triggerServerPdfExport('compact'));
  document.getElementById('btnExportPdfHandout')?.addEventListener('click', () => triggerServerPdfExport('handout'));

  function appendInspectorNotesSection(container) {
    if (!container) return;
    const slide = getSlide();
    const deck = getDeck();
    if (!slide || !deck) return;

    const existing = container.querySelector('#snInspectorSection');
    if (existing) existing.remove();

    const notes = String(slide.speakerNotes || '');
    const chars = notes.replace(/\s+/g, '').length;
    const sec = estimateSpeakSeconds(notes);
    const missingCount = (deck.slides || []).filter((s) => !s.hidden && !String(s.speakerNotes || '').trim()).length;

    const section = document.createElement('div');
    section.id = 'snInspectorSection';
    section.className = 'insp-section sn-section';
    section.innerHTML = `
      <div class="sn-head">
        <span class="insp-section-title" style="margin:0;">主创汇报讲稿（同步 PPTX 备注 &amp; 提词器）</span>
        <span id="snStatBadge" class="sn-stat">${chars ? `${chars} 字 · 约 ${sec} 秒` : '未填写'}</span>
      </div>
      <textarea id="snTextarea" class="sn-textarea" rows="4" placeholder="填写本页主创汇报要点或逐字稿。全屏演示按 N 呼出液态玻璃提词卡；导出 PPTX 自动写入 PowerPoint 演讲者备注，也可导出 A4 汇报讲义 PDF。">${esc(notes)}</textarea>
      <div class="sn-actions">
        <button type="button" id="snBtnGen" class="qa-btn sn-btn">生成本页讲稿</button>
        <button type="button" id="snBtnPolish" class="qa-btn sn-btn" title="调用本机宿主 Agent 润色为自然口播稿">AI 润色</button>
        <button type="button" id="snBtnBatch" class="qa-btn sn-btn" ${missingCount === 0 ? 'disabled' : ''}>补全缺失 (${missingCount})</button>
      </div>
    `;

    const textarea = section.querySelector('#snTextarea');
    const statEl = section.querySelector('#snStatBadge');
    const btnGen = section.querySelector('#snBtnGen');
    const btnPolish = section.querySelector('#snBtnPolish');
    const btnBatch = section.querySelector('#snBtnBatch');

    const updateStat = () => {
      const val = textarea.value || '';
      const c = val.replace(/\s+/g, '').length;
      const s = estimateSpeakSeconds(val);
      statEl.textContent = c ? `${c} 字 · 约 ${s} 秒` : '未填写';
    };

    let editing=false;
    textarea.addEventListener('blur',()=>{ editing=false; });
    textarea.addEventListener('input', () => {
      if (!editing) { pushUndo(); editing=true; }
      slide.speakerNotes = textarea.value;
      updateStat();
      scheduleAutoSave();
    });

    async function requestSingleNotes(useAi) {
      const targetBtn = useAi ? btnPolish : btnGen;
      const oldText = targetBtn.textContent;
      const reqDeck = getDeck();
      const reqSlide = slide;
      const reqSlideId = slide.id;
      btnGen.disabled = true;
      btnPolish.disabled = true;
      targetBtn.textContent = useAi ? '润色中...' : '生成中...';
      try {
        const res = await fetch('api/ai/generate-notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deck: reqDeck, slideIndex: getCurrentIdx(), useAi }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (getDeck() !== reqDeck || !reqDeck.slides?.some((s) => s === reqSlide || (reqSlideId && s.id === reqSlideId))) {
          showToast('页面已切换或删除，已忽略过期讲稿结果', 2600);
          return;
        }
        pushUndo();
        reqSlide.speakerNotes = data.notes || '';
        if (textarea.isConnected && getSlide() === reqSlide) {
          textarea.value = reqSlide.speakerNotes;
          updateStat();
        }
        scheduleAutoSave();
        showToast(data.source === 'host-ai' ? '已通过本机宿主 Agent 润色本页讲稿' : '已根据本页图文生成汇报讲稿', 2600);
      } catch (err) {
        showToast(`讲稿生成失败：${err.message}`, 3600);
      } finally {
        btnGen.disabled = false;
        btnPolish.disabled = false;
        targetBtn.textContent = oldText;
      }
    }

    btnGen.addEventListener('click', () => requestSingleNotes(false));
    btnPolish.addEventListener('click', () => requestSingleNotes(true));

    btnBatch.addEventListener('click', async () => {
      btnBatch.disabled = true;
      btnBatch.textContent = '批量生成中...';
      try {
        const curDeck = getDeck();
        const slideIds = (curDeck.slides || []).map((s) => s.id);
        const res = await fetch('api/ai/generate-notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deck: curDeck, allMissing: true, useAi: false }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (getDeck() !== curDeck) return;
        if (!data.updates?.length) {
          showToast('全部可见页面均已有汇报讲稿', 2400);
        } else {
          pushUndo();
          data.updates.forEach((u) => {
            const expectedId = slideIds[u.slideIndex];
            const targetSlide = expectedId
              ? curDeck.slides?.find((s) => s.id === expectedId)
              : curDeck.slides?.[u.slideIndex];
            if (targetSlide && !String(targetSlide.speakerNotes || '').trim()) {
              targetSlide.speakerNotes = u.notes;
            }
          });
          if (textarea.isConnected && getSlide() === slide) {
            textarea.value = String(slide.speakerNotes || '');
            updateStat();
          }
          scheduleAutoSave();
          showToast(`已为 ${data.updatedCount} 页缺失讲稿自动补全主创汇报要点`, 3200);
        }
        btnBatch.textContent = '补全缺失 (0)';
      } catch (err) {
        showToast(`批量补全失败：${err.message}`, 3600);
        btnBatch.disabled = false;
        btnBatch.textContent = `补全缺失 (${missingCount})`;
      }
    });

    container.appendChild(section);
  }

  return { appendInspectorNotesSection, triggerServerPdfExport };
}
