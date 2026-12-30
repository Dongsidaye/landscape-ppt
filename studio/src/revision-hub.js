/* ==========================================================================
   甲方多轮改稿闭环中心 & 演示画笔/网页审稿回流 (studio/src/revision-hub.js)
   1. 纪要拆单：粘贴微信/会议纪要自动匹配目标页生成编号改稿清单
   2. 甲方网页审稿回流：导入静态网页包导出的 .review.json，同步落点到页面圈注层 + 待办清单
   3. 演示画笔回流：全屏演示按 K 将现场画笔区域与备注直存为圈注 + 改稿待办
   4. 一键长出 T05B / T06 评审闭环对照页（自动从历史版本快照抓取修改前旧图 vs 当前新图）
   ========================================================================== */

import { attachLensToElement, syncOpticalLenses } from './optical-lens.js';
import { syncGlassGlider } from './glass-fx.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function uid(prefix = 'rev') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function initRevisionHub(hooks) {
  const { getDeck, pushUndo, scheduleAutoSave, renderAll, goTo, showToast, setActiveAnnId } = hooks;
  const topBtn = document.getElementById('btnRevisionHub');
  if (!topBtn) return { open() {}, updateBadge() {}, capturePresenterFeedback() {} };

  const badgeEl = document.getElementById('revOpenBadge');
  let activeTab = 'list'; // list | import | closure
  let listFilter = 'all'; // all | open | done
  let versionsCache = [];

  // Build single-slab Liquid Glass modal (#revisionHubModal)
  const backdrop = document.createElement('div');
  backdrop.id = 'revisionHubModal';
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-box modal-revision">
      <div class="rv-head">
        <div class="rv-head-l">
          <strong>甲方改稿闭环中心</strong>
          <span id="rvSummaryPill" class="rv-pill">0 条意见</span>
        </div>
        <div class="lg-segmented rv-tabs" role="tablist">
          <div class="lg-glider" aria-hidden="true"></div>
          <button type="button" class="modal-tab active" data-rv-tab="list">待办清单</button>
          <button type="button" class="modal-tab" data-rv-tab="import">纪要与网页审稿</button>
          <button type="button" class="modal-tab" data-rv-tab="closure">生成 T05B/T06</button>
        </div>
        <button type="button" id="rvBtnClose" class="qa-btn icon-pill" title="关闭">✕</button>
      </div>

      <div class="rv-body">
        <!-- Pane 1: 待办清单 -->
        <div id="rvPaneList" class="rv-pane">
          <div class="rv-toolbar">
            <div class="rv-filters">
              <button type="button" class="insp-chip active" data-rv-filter="all">全部</button>
              <button type="button" class="insp-chip" data-rv-filter="open">未闭环</button>
              <button type="button" class="insp-chip" data-rv-filter="done">已落实</button>
            </div>
            <div class="rv-add-inline">
              <input id="rvQuickInput" type="text" class="rv-inp" placeholder="快速新增一条当前页修改意见，回车添加..." />
              <button type="button" id="rvQuickAddBtn" class="qa-btn">添加到当前页</button>
            </div>
          </div>
          <div id="rvListWrap" class="rv-list"></div>
        </div>

        <!-- Pane 2: 纪要拆单 & 甲方网页审稿回流 -->
        <div id="rvPaneImport" class="rv-pane rv-import-grid" hidden>
          <div class="rv-card">
            <div class="rv-card-hd">
              <strong>1. 粘贴甲方会议纪要 / 微信修改意见</strong>
              <span class="insp-hint">自动按序号拆条，并按页码或关键词匹配目标页</span>
            </div>
            <textarea id="rvMinutesText" class="rv-textarea" rows="8" placeholder="示例：
1. P01 封面副标题再克制一点，底图稍微压暗
2. 总平面图主入口人车分流再强化标注
3. 示范区入口水景景墙高度略压低，增加乌桕点景
4. 苗木矩阵补充几株耐寒常绿骨架树种"></textarea>
            <div class="rv-card-foot">
              <button type="button" id="rvBtnParseMinutes" class="qa-btn primary">智能拆单并匹配页面</button>
            </div>
          </div>

          <div class="rv-card">
            <div class="rv-card-hd">
              <strong>2. 导入甲方网页审稿包 (.review.json)</strong>
              <span class="insp-hint">兼容静态网页汇报包 / Netlify 链接导出的审稿意见，自动同步页面红圈标注与待办清单</span>
            </div>
            <div id="rvWebDropZone" class="rv-dropzone" tabindex="0">
              <div class="rv-drop-title">拖拽 <code>.review.json</code> 到此处，或点击选择文件</div>
              <div class="rv-drop-sub">自动按精确坐标在对应页面生成红圈引线标注，并归入改稿清单</div>
              <input id="rvWebFileInput" type="file" accept=".json,.review.json,application/json" style="display:none" />
            </div>
            <div id="rvWebImportResult" class="rv-result-box" hidden></div>
          </div>
        </div>

        <!-- Pane 3: 一键生成 T05B / T06 评审闭环对照页 -->
        <div id="rvPaneClosure" class="rv-pane rv-closure-pane" hidden>
          <div class="rv-card">
            <div class="rv-card-hd">
              <strong>一键长出评审闭环对照页（修改前旧图 vs 当前新图）</strong>
              <span class="insp-hint">自动从选定历史里程碑快照抓取旧图、对照当前最新页面图；T05B 超 6 条自动续页</span>
            </div>
            <div class="rv-closure-grid">
              <label class="rv-field">
                <span>对照页母版类型</span>
                <div class="lg-segmented rv-mode-seg" data-rv-closure-mode>
                  <div class="lg-glider" aria-hidden="true"></div>
                  <button type="button" class="modal-tab active" data-cmode="T05B">T05B 评审闭环卡 (每页6条)</button>
                  <button type="button" class="modal-tab" data-cmode="T06">T06 大幅左右对比 (每条1页)</button>
                </div>
              </label>
              <label class="rv-field">
                <span>修改前基准版本（用于自动抓取修改前旧图）</span>
                <select id="rvBaselineSelect" class="rv-select">
                  <option value="">自动使用各条目记录的修改前原图 / 历史旧图库</option>
                </select>
              </label>
              <label class="rv-field">
                <span>批次标识（如：V2 评审修改闭环 · 2026-12-22）</span>
                <input id="rvBatchLabel" type="text" class="rv-inp" placeholder="留空自动按今日日期生成" />
              </label>
            </div>
            <div id="rvClosurePreview" class="rv-closure-preview"></div>
            <div class="rv-card-foot">
              <button type="button" id="rvBtnGenerateClosure" class="qa-btn primary">一键生成并插入对照页</button>
            </div>
          </div>
        </div>
      </div>

      <div class="rv-foot">
        <span id="rvFootHint" class="insp-hint">提示：演示模式下按 K 可直接把现场画笔圈注保存为改稿待办</span>
        <div style="display:flex;gap:8px;">
          <button type="button" id="rvBtnGoClosure" class="qa-btn">去生成闭环对照页 →</button>
          <button type="button" id="rvBtnDoneClose" class="qa-btn primary">完成</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const modalBox = backdrop.querySelector('.modal-box');
  attachLensToElement(modalBox);

  const summaryPill = backdrop.querySelector('#rvSummaryPill');
  const listWrap = backdrop.querySelector('#rvListWrap');
  const quickInput = backdrop.querySelector('#rvQuickInput');
  const minutesText = backdrop.querySelector('#rvMinutesText');
  const webDropZone = backdrop.querySelector('#rvWebDropZone');
  const webFileInput = backdrop.querySelector('#rvWebFileInput');
  const webImportResult = backdrop.querySelector('#rvWebImportResult');
  const baselineSelect = backdrop.querySelector('#rvBaselineSelect');
  const batchLabelInp = backdrop.querySelector('#rvBatchLabel');
  const closurePreview = backdrop.querySelector('#rvClosurePreview');
  let closureMode = 'T05B';

  function ensureRevisions() {
    const deck = getDeck();
    if (!deck) return [];
    if (!Array.isArray(deck.revisions)) deck.revisions = [];
    return deck.revisions;
  }

  function updateBadge() {
    const revs = ensureRevisions();
    const openCount = revs.filter((r) => r.status !== 'done').length;
    if (badgeEl) {
      badgeEl.textContent = openCount > 0 ? String(openCount) : '';
      badgeEl.hidden = openCount === 0;
    }
    if (summaryPill) {
      summaryPill.textContent = `${openCount} 未闭环 / 共 ${revs.length} 条`;
    }
  }

  function switchTab(tab) {
    activeTab = tab;
    backdrop.querySelectorAll('[data-rv-tab]').forEach((b) => b.classList.toggle('active', b.dataset.rvTab === tab));
    backdrop.querySelector('#rvPaneList').hidden = tab !== 'list';
    backdrop.querySelector('#rvPaneImport').hidden = tab !== 'import';
    backdrop.querySelector('#rvPaneClosure').hidden = tab !== 'closure';
    const seg = backdrop.querySelector('.rv-tabs');
    if (seg) requestAnimationFrame(() => syncGlassGlider(seg));
    if (tab === 'closure') {
      loadVersionsForBaseline();
      renderClosurePreview();
      const modeSeg = backdrop.querySelector('.rv-mode-seg');
      if (modeSeg) requestAnimationFrame(() => syncGlassGlider(modeSeg));
    }
  }

  async function loadVersionsForBaseline() {
    try {
      const r = await fetch('api/versions');
      const data = await r.json();
      versionsCache = Array.isArray(data.versions) ? data.versions : (Array.isArray(data) ? data : []);
      baselineSelect.innerHTML = '<option value="">自动使用各条目修改前原图 / 历史旧图库</option>';
      versionsCache.forEach((v) => {
        const opt = document.createElement('option');
        opt.value = v.id;
        opt.textContent = `${v.versionTag || v.id} · ${v.name || '自动版本'} (${(v.createdAt || '').slice(0, 16).replace('T', ' ')})`;
        baselineSelect.appendChild(opt);
      });
    } catch (_) {}
  }

  function renderClosurePreview() {
    const revs = ensureRevisions();
    const doneRevs = revs.filter((r) => r.status === 'done');
    const targetRevs = doneRevs.length ? doneRevs : revs;
    if (!targetRevs.length) {
      closurePreview.innerHTML = '<div class="rv-empty">暂无改稿意见。请先在「待办清单」或「纪要与网页审稿」中录入意见。</div>';
      return;
    }
    const pages = closureMode === 'T06' ? targetRevs.length : Math.ceil(targetRevs.length / 6);
    closurePreview.innerHTML = `
      <div class="rv-cp-head">将纳入 <strong>${targetRevs.length}</strong> 条意见（${doneRevs.length ? '已勾选落实项' : '全部当前项'}），预计生成 <strong>${pages}</strong> 页 <code>${closureMode}</code>：</div>
      <div class="rv-cp-list">
        ${targetRevs.slice(0, 12).map((r) => `<div class="rv-cp-row"><span class="rv-code">${esc(r.code || 'R')}</span><span>P${String((r.slideIndex || 0) + 1).padStart(2, '0')} · ${esc(r.comment)}</span></div>`).join('')}
        ${targetRevs.length > 12 ? `<div class="insp-hint">…其余 ${targetRevs.length - 12} 条将自动续页</div>` : ''}
      </div>
    `;
  }

  function renderList() {
    updateBadge();
    const deck = getDeck();
    const slides = deck?.slides || [];
    const revs = ensureRevisions();
    const filtered = revs.filter((r) => (listFilter === 'all' ? true : (listFilter === 'done' ? r.status === 'done' : r.status !== 'done')));

    listWrap.innerHTML = '';
    if (!filtered.length) {
      listWrap.innerHTML = `<div class="rv-empty">${revs.length ? '当前筛选下没有条目' : '暂无改稿待办。你可以上方快速录入，或切到「纪要与网页审稿」粘贴甲方纪要 / 导入 .review.json。'}</div>`;
      return;
    }

    const srcLabels = { minutes: '纪要拆单', presenter: '演示画笔', 'web-review': '网页审稿', manual: '手动录入' };

    filtered.forEach((rev) => {
      let sIdx = slides.findIndex((s) => rev.slideId && s.id === rev.slideId);
      if (sIdx < 0) sIdx = Math.max(0, Math.min(slides.length - 1, rev.slideIndex || 0));
      const slide = slides[sIdx];
      const slideTitle = slide?.data?.titleZh || slide?.data?.titleLine1 || slide?.type || `第${sIdx + 1}页`;
      const isDone = rev.status === 'done';

      const row = document.createElement('div');
      row.className = `rv-item${isDone ? ' is-done' : ''}`;
      row.innerHTML = `
        <div class="rv-item-top">
          <div class="rv-item-meta">
            <button type="button" class="rv-check${isDone ? ' checked' : ''}" data-act="toggle" title="${isDone ? '标为未闭环' : '标为已落实'}">${isDone ? '✓' : ''}</button>
            <span class="rv-code">${esc(rev.code || 'R')}</span>
            <button type="button" class="rv-slide-link" data-act="jump" title="跳转到此页">P${String(sIdx + 1).padStart(2, '0')} · ${esc(slideTitle)}</button>
            <span class="rv-src-tag">${esc(srcLabels[rev.source] || '待办')}</span>
          </div>
          <div class="rv-item-ops">
            <button type="button" class="rv-mini-btn" data-act="pin" title="在该页画布添加对应的红圈圈注待办">${rev.annotationId ? '查看圈注' : '+ 打页内圈注'}</button>
            <button type="button" class="rv-mini-btn danger" data-act="del" title="删除此条">✕</button>
          </div>
        </div>
        <div class="rv-item-comment">${esc(rev.comment)}</div>
        <div class="rv-item-reply">
          <input type="text" class="rv-inp rv-reply-inp" value="${esc(rev.reply || '')}" placeholder="填写落实调整说明（生成 T05B/T06 时将自动填入右侧回复）..." />
        </div>
      `;

      row.querySelector('[data-act="toggle"]').addEventListener('click', () => {
        pushUndo();
        rev.status = isDone ? 'open' : 'done';
        rev.updatedAt = new Date().toISOString();
        scheduleAutoSave();
        renderList();
      });

      row.querySelector('[data-act="jump"]').addEventListener('click', () => {
        close();
        goTo(sIdx);
        if (rev.annotationId) setActiveAnnId?.(rev.annotationId);
      });

      row.querySelector('[data-act="pin"]').addEventListener('click', () => {
        if (!slide) return;
        pushUndo();
        slide.annotations = slide.annotations || [];
        let existingAnn = rev.annotationId ? slide.annotations.find((a) => a.id === rev.annotationId) : null;
        if (!existingAnn) {
          const annId = uid('ann');
          existingAnn = {
            id: annId,
            kind: 'rect',
            x: 18 + (sIdx % 4) * 6,
            y: 22 + (slide.annotations.length % 4) * 7,
            w: 24,
            h: 18,
            color: '#FF3B30',
            label: `${rev.code || 'R'} ${String(rev.comment || '').slice(0, 28)}`,
          };
          slide.annotations.push(existingAnn);
          rev.annotationId = annId;
          scheduleAutoSave();
          renderAll();
          showToast(`已在 P${String(sIdx + 1).padStart(2, '0')} 添加红圈修改待办`, 2400);
        }
        close();
        goTo(sIdx);
        setActiveAnnId?.(existingAnn.id);
      });

      row.querySelector('[data-act="del"]').addEventListener('click', () => {
        pushUndo();
        const list = ensureRevisions();
        const idx = list.findIndex((x) => x.id === rev.id);
        if (idx >= 0) list.splice(idx, 1);
        scheduleAutoSave();
        renderList();
      });

      const replyInp = row.querySelector('.rv-reply-inp');
      let replyEditing = false;
      replyInp.addEventListener('blur', () => { replyEditing = false; });
      replyInp.addEventListener('input', () => {
        if (!replyEditing) { pushUndo(); replyEditing = true; }
        rev.reply = replyInp.value;
        rev.updatedAt = new Date().toISOString();
        scheduleAutoSave();
      });

      listWrap.appendChild(row);
    });
  }

  function open(tab = 'list') {
    backdrop.classList.add('open');
    switchTab(tab);
    renderList();
    syncOpticalLenses();
  }

  function close() {
    backdrop.classList.remove('open');
  }

  topBtn.addEventListener('click', () => open('list'));
  backdrop.querySelector('#rvBtnClose').addEventListener('click', close);
  backdrop.querySelector('#rvBtnDoneClose').addEventListener('click', close);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

  backdrop.querySelectorAll('[data-rv-tab]').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.rvTab));
  });
  backdrop.querySelectorAll('[data-rv-filter]').forEach((b) => {
    b.addEventListener('click', () => {
      listFilter = b.dataset.rvFilter;
      backdrop.querySelectorAll('[data-rv-filter]').forEach((x) => x.classList.toggle('active', x === b));
      renderList();
    });
  });
  backdrop.querySelector('#rvBtnGoClosure').addEventListener('click', () => switchTab('closure'));

  backdrop.querySelectorAll('[data-cmode]').forEach((b) => {
    b.addEventListener('click', () => {
      closureMode = b.dataset.cmode;
      backdrop.querySelectorAll('[data-cmode]').forEach((x) => x.classList.toggle('active', x === b));
      const seg = backdrop.querySelector('.rv-mode-seg');
      if (seg) requestAnimationFrame(() => syncGlassGlider(seg));
      renderClosurePreview();
    });
  });

  function addQuickRevision() {
    const text = quickInput.value.trim();
    if (!text) return;
    const deck = getDeck();
    const curIdx = hooks.getCurrentIdx ? hooks.getCurrentIdx() : 0;
    const slide = deck?.slides?.[curIdx];
    const revs = ensureRevisions();
    pushUndo();
    const now = new Date().toISOString();
    revs.push({
      id: uid('rev'),
      code: `R${String(revs.length + 1).padStart(2, '0')}`,
      slideId: slide?.id || '',
      slideIndex: curIdx,
      slideTitle: slide?.data?.titleZh || slide?.data?.titleLine1 || slide?.type || `第${curIdx + 1}页`,
      title: text.slice(0, 26),
      comment: text,
      reply: '',
      status: 'open',
      source: 'manual',
      beforeImg: slide?.data?.heroImg || slide?.data?.planImg || slide?.data?.bg || '',
      afterImg: '',
      annotationId: '',
      createdAt: now,
      updatedAt: now,
    });
    quickInput.value = '';
    scheduleAutoSave();
    renderList();
  }
  backdrop.querySelector('#rvQuickAddBtn').addEventListener('click', addQuickRevision);
  quickInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addQuickRevision(); } });

  // Parse client meeting minutes
  backdrop.querySelector('#rvBtnParseMinutes').addEventListener('click', async () => {
    const text = minutesText.value.trim();
    if (!text) { showToast('请先粘贴甲方会议纪要或修改意见', 2600); return; }
    const btn = backdrop.querySelector('#rvBtnParseMinutes');
    btn.disabled = true; btn.textContent = '拆单匹配中...';
    try {
      const deck = getDeck();
      const revs = ensureRevisions();
      const res = await fetch('api/revisions/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, deck, existingCount: revs.length }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (getDeck() !== deck) throw new Error('当前工程已变更，请重试');
      pushUndo();
      revs.push(...(data.revisions || []));
      minutesText.value = '';
      scheduleAutoSave();
      switchTab('list');
      renderList();
      showToast(`已拆解并匹配 ${data.count} 条甲方改稿意见`, 3200);
    } catch (err) {
      showToast(`纪要拆单失败：${err.message}`, 3600);
    } finally {
      btn.disabled = false; btn.textContent = '智能拆单并匹配页面';
    }
  });

  // Import web review package (.review.json)
  async function handleWebReviewFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const reviewPackage = JSON.parse(text);
      const deck = getDeck();
      const revs = ensureRevisions();
      const res = await fetch('api/revisions/import-web-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewPackage, deck, existingCount: revs.length }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (getDeck() !== deck) throw new Error('当前工程已变更，请重试');
      pushUndo();
      revs.push(...(data.revisions || []));
      (data.annotationsToAdd || []).forEach((item) => {
        const slide = deck.slides?.[item.slideIndex];
        if (!slide) return;
        slide.annotations = slide.annotations || [];
        slide.annotations.push(item.annotation);
      });
      scheduleAutoSave();
      renderAll();
      webImportResult.hidden = false;
      webImportResult.textContent = `✓ 已导入「${data.reviewer || '甲方审稿'}」的 ${data.importedCount} 条批注，并同步在对应页面生成精确坐标圈注！`;
      updateBadge();
      showToast(`已回流 ${data.importedCount} 条网页审稿批注到待办与画布圈注`, 3400);
    } catch (err) {
      showToast(`导入审稿包失败：${err.message}`, 4000);
    }
  }
  webDropZone.addEventListener('click', () => webFileInput.click());
  webFileInput.addEventListener('change', (e) => { handleWebReviewFile(e.target.files?.[0]); e.target.value = ''; });
  webDropZone.addEventListener('dragover', (e) => { e.preventDefault(); webDropZone.classList.add('drag-over'); });
  webDropZone.addEventListener('dragleave', () => webDropZone.classList.remove('drag-over'));
  webDropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    webDropZone.classList.remove('drag-over');
    handleWebReviewFile(e.dataTransfer?.files?.[0]);
  });

  // Generate T05B / T06 closure slides
  backdrop.querySelector('#rvBtnGenerateClosure').addEventListener('click', async () => {
    const btn = backdrop.querySelector('#rvBtnGenerateClosure');
    btn.disabled = true; btn.textContent = '生成对照页中...';
    try {
      const deck = getDeck();
      const res = await fetch('api/revisions/generate-closure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deck,
          baselineVersionId: baselineSelect.value || '',
          mode: closureMode,
          batchLabel: batchLabelInp.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (getDeck() !== deck) throw new Error('当前工程已变更，请重试');
      pushUndo();
      // Insert after TOC/Cover (index 2) or at end of existing T05/T06 block
      let insertAt = Math.min(2, deck.slides.length);
      for (let i = 0; i < deck.slides.length; i++) {
        if (['T01', 'T02', 'T05A', 'T05B', 'T06'].includes(deck.slides[i].type)) insertAt = i + 1;
      }
      deck.slides.splice(insertAt, 0, ...(data.slides || []));
      scheduleAutoSave();
      renderAll();
      close();
      goTo(insertAt);
      showToast(`已生成 ${data.slideCount} 页 ${data.mode} 评审闭环对照（含 ${data.itemCount} 条意见）`, 3800);
    } catch (err) {
      showToast(`生成闭环对照页失败：${err.message}`, 4000);
    } finally {
      btn.disabled = false; btn.textContent = '一键生成并插入对照页';
    }
  });

  // Capture live presentation pen annotation + comment straight into slide.annotations & deck.revisions
  function capturePresenterFeedback({ slideIndex, comment, bbox }) {
    const deck = getDeck();
    const slide = deck?.slides?.[slideIndex];
    if (!slide || !comment?.trim()) return false;
    const revs = ensureRevisions();
    pushUndo();
    const code = `R${String(revs.length + 1).padStart(2, '0')}`;
    const annId = uid('ann');
    slide.annotations = slide.annotations || [];
    if (bbox && bbox.w > 1 && bbox.h > 1) {
      slide.annotations.push({
        id: annId,
        kind: 'rect',
        x: Number(bbox.x.toFixed(2)),
        y: Number(bbox.y.toFixed(2)),
        w: Number(bbox.w.toFixed(2)),
        h: Number(bbox.h.toFixed(2)),
        color: '#FF3B30',
        label: `${code} ${comment.trim().slice(0, 32)}`,
      });
    } else {
      slide.annotations.push({
        id: annId,
        kind: 'callout',
        x1: 38,
        y1: 28,
        x2: 50,
        y2: 40,
        color: '#FF3B30',
        label: `${code} ${comment.trim().slice(0, 32)}`,
      });
    }
    const now = new Date().toISOString();
    revs.push({
      id: uid('rev'),
      code,
      slideId: slide.id || '',
      slideIndex,
      slideTitle: slide.data?.titleZh || slide.data?.titleLine1 || slide.type || `第${slideIndex + 1}页`,
      title: comment.trim().slice(0, 26),
      comment: comment.trim(),
      reply: '',
      status: 'open',
      source: 'presenter',
      beforeImg: slide.data?.heroImg || slide.data?.planImg || slide.data?.bg || '',
      afterImg: '',
      annotationId: annId,
      createdAt: now,
      updatedAt: now,
    });
    scheduleAutoSave();
    updateBadge();
    renderAll();
    showToast(`已保存现场汇报圈注为 ${code} 改稿待办`, 3000);
    return true;
  }

  updateBadge();
  return { open, close, updateBadge, capturePresenterFeedback };
}
