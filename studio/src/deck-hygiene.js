/* ==========================================================================
   工程健康度、废弃素材一键瘦身 & 多开并发防覆盖 (studio/src/deck-hygiene.js)
   1. 在体检弹窗 (#preflightModal) 内注入「废弃素材移入回收站」模块（保护全部历史快照素材）
   2. 当 PUT /api/deck 返回 409 DECK_CONFLICT 时，弹出整块液态玻璃冲突解决弹窗，
      杜绝多标签页静默覆盖
   ========================================================================== */

import { attachLensToElement, syncOpticalLenses } from './optical-lens.js';

function formatBytes(b) {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function initDeckHygiene(hooks) {
  const { showToast, onReloadFromDisk, onForceOverwrite } = hooks;

  // 1) 体检弹窗内注入「废弃素材移入回收站」卡片
  const preflightModal = document.getElementById('preflightModal');
  const preflightSummary = document.getElementById('preflightSummary');
  let hygieneBox = null, ticket, requestId=0;
  const protection=()=>JSON.stringify({ticket,protectedRefs:hooks.protectedRefs()});

  function ensureHygieneCard() {
    if (!preflightModal || !preflightSummary) return null;
    if (hygieneBox && hygieneBox.isConnected) return hygieneBox;
    hygieneBox = document.createElement('div');
    hygieneBox.id = 'pfHygieneCard';
    hygieneBox.className = 'dh-card';
    hygieneBox.innerHTML = `
      <div class="dh-row">
        <div class="dh-info">
          <strong>工程资产瘦身（自动保护所有历史版本快照引用的素材）</strong>
          <div id="dhStatusText" class="dh-sub">正在扫描 assets/ 目录未引用废弃素材...</div>
        </div>
        <div class="dh-actions">
          <button type="button" id="dhRestore" class="qa-btn" hidden>还原上一批</button>
          <button type="button" id="dhBtnRescan" class="qa-btn">复扫</button>
          <button type="button" id="dhBtnClean" class="qa-btn primary" disabled>移入回收站</button>
        </div>
      </div>
      <div id="dhOrphanList" class="dh-list" hidden></div>
    `;
    preflightSummary.insertAdjacentElement('afterend', hygieneBox);

    hygieneBox.querySelector('#dhRestore').onclick=async()=>{
      try {
        const r=await fetch('api/project/orphan-assets/restore',{method:'POST'});
        const j=await r.json();
        showToast(j.ok?'还原 '+j.count+' 份素材，重名文件保留在回收站':j.error);
        await refreshOrphanScan();
      } catch(e) { showToast(e.message); }
    };
    hygieneBox.querySelector('#dhBtnRescan').addEventListener('click', () => refreshOrphanScan());
    hygieneBox.querySelector('#dhBtnClean').addEventListener('click', async () => {
      const btn = hygieneBox.querySelector('#dhBtnClean');
      btn.disabled = true;
      btn.textContent = '瘦身清理中...';
      try {
        const res = await fetch('api/project/orphan-assets/clean', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: protection(),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        showToast(`已将 ${data.cleanedCount} 个废弃素材移入回收站，合计 ${formatBytes(data.reclaimedBytes)}`, 3600);
        await refreshOrphanScan();
      } catch (err) {
        showToast(`资产瘦身失败：${err.message}`, 3600);
        btn.disabled = false;
        btn.textContent = '移入回收站';
      }
    });
    return hygieneBox;
  }

  async function refreshOrphanScan() {
    const box = ensureHygieneCard();
    if (!box) return;
    const statusEl = box.querySelector('#dhStatusText');
    const cleanBtn = box.querySelector('#dhBtnClean');
    const listEl = box.querySelector('#dhOrphanList');
    statusEl.textContent = '正在扫描 assets/ 目录与历史快照引用...';
    cleanBtn.disabled = true;
    try {
      const id=++requestId;
      const res = await fetch('api/project/orphan-assets/scan', { method: 'POST',body:protection() });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (id!==requestId) return;
      ticket=data.ticket;
      box.querySelector('#dhRestore').hidden=!data.canRestore;
      if (data.orphanCount === 0) {
        statusEl.textContent = `资产整洁：共 ${data.totalAssets} 个文件（${formatBytes(data.totalBytes)}），历史快照受保护 ${data.historyProtectedCount} 个，0 个废弃孤儿文件。`;
        cleanBtn.disabled = true;
        cleanBtn.textContent = '无需瘦身';
        listEl.hidden = true;
      } else {
        statusEl.textContent = `发现 ${data.orphanCount} 个未引用废弃文件（共 ${formatBytes(data.reclaimableBytes)}）；历史版本受保护 ${data.historyProtectedCount} 个不会被误删。`;
        cleanBtn.disabled = false;
        cleanBtn.textContent = `移入回收站 (${formatBytes(data.reclaimableBytes)})`;
        listEl.hidden = false;
        listEl.replaceChildren(...data.orphans.map(o=>{
          const row=document.createElement('div');
          row.className='dh-orphan-row';
          row.textContent=o.relPath+' · '+formatBytes(o.size);
          return row;
        }));
      }
    } catch (err) {
      statusEl.textContent = `扫描失败：${err.message}`;
    }
  }

  // Hook into Preflight open/rerun buttons automatically
  document.getElementById('btnPreflight')?.addEventListener('click', () => setTimeout(refreshOrphanScan, 60));
  document.getElementById('btnRerunPreflight')?.addEventListener('click', () => setTimeout(refreshOrphanScan, 60));

  // 2) 多开并发防覆盖冲突弹窗 (#deckConflictModal)
  const conflictBackdrop = document.createElement('div');
  conflictBackdrop.id = 'deckConflictModal';
  conflictBackdrop.className = 'modal-backdrop';
  conflictBackdrop.innerHTML = `
    <div class="modal-box modal-conflict">
      <div class="dh-cf-head">
        <strong>检测到多窗口并发修改（已阻止覆盖）</strong>
      </div>
      <div id="dhConflictDesc" class="dh-cf-desc">
        本地 <code>deck.json</code> 已被另一标签页或外部进程更新。为防止静默丢失修改，请选择处理方式：
      </div>
      <div class="dh-cf-foot">
        <button type="button" id="dhBtnCopy" class="qa-btn primary">保留为副本</button>
        <button type="button" id="dhBtnReloadDisk" class="qa-btn">加载最新磁盘版本</button>
        <button type="button" id="dhBtnForceSave" class="qa-btn danger">以当前窗口强制覆盖</button>
      </div>
    </div>
  `;
  document.body.appendChild(conflictBackdrop);
  attachLensToElement(conflictBackdrop.querySelector('.modal-box'));

  let conflictOpen = false;
  const btnCopy = conflictBackdrop.querySelector('#dhBtnCopy');
  btnCopy.onclick=async()=>{
    if (btnCopy.disabled) return;
    btnCopy.disabled = true;
    const oldText = btnCopy.textContent;
    btnCopy.textContent = '正在保存副本...';
    try {
      const dest=await hooks.onSaveCopy();
      conflictBackdrop.querySelector('#dhConflictDesc').textContent='当前窗口已另存为 '+dest+'。现在可以加载磁盘版本。';
    } catch(e) { showToast(e.message); }
    finally { btnCopy.disabled = false; btnCopy.textContent = oldText; }
  };
  conflictBackdrop.querySelector('#dhBtnReloadDisk').addEventListener('click', async () => {
    conflictBackdrop.classList.remove('open');
    conflictOpen = false;
    await onReloadFromDisk?.();
  });
  conflictBackdrop.querySelector('#dhBtnForceSave').addEventListener('click', async () => {
    if(!confirm('确认用当前窗口覆盖刚才提示的磁盘版本？建议先保留副本。')) return;
    conflictBackdrop.classList.remove('open');
    conflictOpen = false;
    try { await onForceOverwrite(); } catch(e) { showToast(e.message); }
  });

  function showConflictDialog(info = {}) {
    if (conflictOpen) return;
    conflictOpen = true;
    const desc = conflictBackdrop.querySelector('#dhConflictDesc');
    const ts = info.serverSavedAt ? new Date(info.serverSavedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '刚刚';
    desc.innerHTML = `本地 <code>deck.json</code> 已于 <strong>${ts}</strong> 被另一标签页或外部进程更新（版本指纹变更）。为避免静默覆盖他人或另一窗口的修改，请选择处理方式：`;
    conflictBackdrop.classList.add('open');
    syncOpticalLenses();
  }

  return { refreshOrphanScan, showConflictDialog };
}
