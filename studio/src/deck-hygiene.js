/* ==========================================================================
   工程健康度、废弃素材一键瘦身 & 多开并发防覆盖 (studio/src/deck-hygiene.js)
   1. 在体检弹窗 (#preflightModal) 内注入「废弃素材安全瘦身」模块（保护全部历史快照素材）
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

  // 1) 体检弹窗内注入「废弃素材安全瘦身」卡片
  const preflightModal = document.getElementById('preflightModal');
  const preflightSummary = document.getElementById('preflightSummary');
  let hygieneBox = null;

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
          <button type="button" id="dhBtnRescan" class="qa-btn">复扫</button>
          <button type="button" id="dhBtnClean" class="qa-btn primary" disabled>安全瘦身</button>
        </div>
      </div>
      <div id="dhOrphanList" class="dh-list" hidden></div>
    `;
    preflightSummary.insertAdjacentElement('afterend', hygieneBox);

    hygieneBox.querySelector('#dhBtnRescan').addEventListener('click', () => refreshOrphanScan());
    hygieneBox.querySelector('#dhBtnClean').addEventListener('click', async () => {
      const btn = hygieneBox.querySelector('#dhBtnClean');
      btn.disabled = true;
      btn.textContent = '瘦身清理中...';
      try {
        const res = await fetch('/api/project/orphan-assets/clean', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ permanent: false }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        showToast(`已将 ${data.cleanedCount} 个废弃素材移入 .trash-assets/，释放 ${formatBytes(data.reclaimedBytes)}`, 3600);
        await refreshOrphanScan();
      } catch (err) {
        showToast(`资产瘦身失败：${err.message}`, 3600);
        btn.disabled = false;
        btn.textContent = '安全瘦身';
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
      const res = await fetch('/api/project/orphan-assets/scan', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.orphanCount === 0) {
        statusEl.textContent = `资产整洁：共 ${data.totalAssets} 个文件（${formatBytes(data.totalBytes)}），历史快照受保护 ${data.historyProtectedCount} 个，0 个废弃孤儿文件。`;
        cleanBtn.disabled = true;
        cleanBtn.textContent = '无需瘦身';
        listEl.hidden = true;
      } else {
        statusEl.textContent = `发现 ${data.orphanCount} 个未引用废弃文件（可释放 ${formatBytes(data.reclaimableBytes)}）；历史版本受保护 ${data.historyProtectedCount} 个不会被误删。`;
        cleanBtn.disabled = false;
        cleanBtn.textContent = `安全瘦身 (${formatBytes(data.reclaimableBytes)})`;
        listEl.hidden = false;
        listEl.innerHTML = data.orphans.slice(0, 8).map((o) => (
          `<div class="dh-orphan-row"><span>${o.relPath}</span><strong>${formatBytes(o.size)}</strong></div>`
        )).join('') + (data.orphans.length > 8 ? `<div class="dh-sub">…其余 ${data.orphans.length - 8} 个文件</div>` : '');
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
        <button type="button" id="dhBtnReloadDisk" class="qa-btn">加载最新磁盘版本</button>
        <button type="button" id="dhBtnForceSave" class="qa-btn primary">以当前窗口强制覆盖</button>
      </div>
    </div>
  `;
  document.body.appendChild(conflictBackdrop);
  attachLensToElement(conflictBackdrop.querySelector('.modal-box'));

  let conflictOpen = false;
  conflictBackdrop.querySelector('#dhBtnReloadDisk').addEventListener('click', async () => {
    conflictBackdrop.classList.remove('open');
    conflictOpen = false;
    await onReloadFromDisk?.();
  });
  conflictBackdrop.querySelector('#dhBtnForceSave').addEventListener('click', async () => {
    conflictBackdrop.classList.remove('open');
    conflictOpen = false;
    await onForceOverwrite?.();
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
