/* ==========================================================================
   文件保存管理、多版本记录与跨设备 .lppt 便携包中心 (studio/src/file-version-ui.js)
   - 文件保存 / ⌘S / 本地备份 / 另存为（切换工作区） / 另存为副本（保留当前） / 最近项目切换
   - 多版本管理（里程碑 / 自动留痕 / 恢复保护 / 置顶 / 逐页 Diff 对比 / 恢复 / 历史分支副本 / 历史导出 .lppt）
   - 跨设备 .lppt 工程包打包导出与拖放校验打开（0 破图、完整保留版本历史）
   ========================================================================== */

import { attachLensToElement } from './optical-lens.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtTime(iso) {
  if (!iso) return '—';
  return String(iso).slice(0, 19).replace('T', ' ');
}

export function initFileVersionCenter(hooks) {
  const modal = document.getElementById('snapshotsModal');
  if (!modal) return { open() {}, saveNow() {} };

  const btnOpen = document.getElementById('btnSnapshots');
  const btnClose = document.getElementById('btnCloseSnapModal');
  const savePill = document.getElementById('saveStatus');

  const tabs = {
    file: document.getElementById('tabFvFile'),
    versions: document.getElementById('tabSnapMilestones'),
    portable: document.getElementById('tabFvPortable'),
    imgs: document.getElementById('tabSnapHistoryImgs'),
  };
  const panes = {
    file: document.getElementById('fvFilePane'),
    versions: document.getElementById('snapMilestonesPane'),
    portable: document.getElementById('fvPortablePane'),
    imgs: document.getElementById('snapHistoryImgsPane'),
  };

  let activeTab = 'file';
  let versionFilter = 'all';
  let cachedInfo = null;
  let pendingPkgFile = null;

  function switchTab(tabKey) {
    activeTab = tabKey;
    Object.entries(tabs).forEach(([k, el]) => el?.classList.toggle('active', k === tabKey));
    Object.entries(panes).forEach(([k, el]) => { if (el) el.style.display = k === tabKey ? 'flex' : 'none'; });
    if (tabKey === 'imgs') renderHistoryImgs();
  }

  Object.entries(tabs).forEach(([k, el]) => {
    el?.addEventListener('click', () => switchTab(k));
  });

  async function fetchInfo() {
    const r = await fetch('/api/project/info');
    const j = await r.json();
    if (j.ok && j.info) {
      cachedInfo = j.info;
      updateTopVersionBadge(j.info);
    }
    return cachedInfo;
  }

  function updateTopVersionBadge(info) {
    const verTag = info?.manifest?.currentVersion || '';
    const badge = document.getElementById('fvTopVerBadge');
    if (badge && verTag) badge.textContent = verTag;
    const sub = document.querySelector('.insp-head-sub');
    if (sub && info?.manifest?.title) {
      sub.textContent = `当前工程：${info.manifest.title}（${verTag || 'V1'} · 自动落盘）`;
    }
  }

  function renderFilePane(info) {
    if (!info || !panes.file) return;
    const m = info.manifest || {};
    const st = info.stats || {};
    const elMeta = document.getElementById('fvProjectSummary');
    if (elMeta) {
      elMeta.innerHTML = `
        <div class="fv-proj-top">
          <div>
            <div class="fv-proj-title">${esc(m.title || '未命名景观方案')} <span class="fv-ver-pill">${esc(m.currentVersion || 'V1')}</span></div>
            <div class="fv-proj-path" title="${esc(info.deckDir)}">${esc(info.deckDir)}</div>
          </div>
          <button type="button" id="fvBtnCopyPath" class="qa-btn">复制路径</button>
        </div>
        <div class="fv-proj-stats">
          <span>页数 <b>${st.slideCount || 0}</b></span>
          <span>本地素材 <b>${st.assetFiles || 0} 个 (${fmtBytes(st.assetBytes)})</b></span>
          <span>版本记录 <b>${st.versionCount || 0} 条</b></span>
          <span>本地备份 <b>${st.backupCount || 0} 份</b></span>
          <span>最近保存 <b>${esc(fmtTime(m.savedAt))}</b></span>
        </div>`;
      elMeta.querySelector('#fvBtnCopyPath')?.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(info.deckDir); hooks.showToast('已复制本地工程路径', 1800); }
        catch (_) { hooks.showToast(info.deckDir, 2800); }
      });
    }

    const saveAsName = document.getElementById('fvSaveAsName');
    const saveAsDir = document.getElementById('fvSaveAsDir');
    const saveCopyName = document.getElementById('fvSaveCopyName');
    const saveCopyDir = document.getElementById('fvSaveCopyDir');
    if (saveAsName && !saveAsName.value) saveAsName.value = `${m.title || '景观方案'}_V2`;
    if (saveAsDir && !saveAsDir.value) saveAsDir.value = info.parentDir || '';
    if (saveCopyName && !saveCopyName.value) saveCopyName.value = `${m.title || '景观方案'}_副本`;
    if (saveCopyDir && !saveCopyDir.value) saveCopyDir.value = info.parentDir || '';

    // 本地备份列表
    const bakList = document.getElementById('fvBackupList');
    if (bakList) {
      const baks = info.backups || [];
      bakList.innerHTML = baks.length
        ? baks.slice(0, 8).map((b) => `
          <div class="fv-mini-row">
            <div class="fv-mini-info">
              <strong title="${esc(b.fileName)}">${esc(b.fileName)}</strong>
              <span>${esc(fmtTime(b.createdAt))} · ${fmtBytes(b.sizeBytes)}</span>
            </div>
            <button type="button" class="qa-btn" data-dl-bak="${esc(b.fileName)}">下载 .lppt</button>
          </div>`).join('')
        : '<div class="insp-hint" style="padding:8px 2px;">暂无本地备份。点击上方「生成本地备份」将同步在 backups/ 落盘 .lppt 离线备份包。</div>';
      bakList.querySelectorAll('[data-dl-bak]').forEach((btn) => {
        btn.addEventListener('click', () => {
          window.location.href = `/api/project/backup/download?file=${encodeURIComponent(btn.dataset.dlBak)}`;
        });
      });
    }

    // 最近本机项目列表
    const recList = document.getElementById('fvRecentList');
    if (recList) {
      const recents = info.recentProjects || [];
      recList.innerHTML = recents.length
        ? recents.slice(0, 8).map((rp) => `
          <div class="fv-mini-row ${rp.isCurrent ? 'is-current' : ''}">
            <div class="fv-mini-info">
              <strong>${esc(rp.title)} ${rp.isCurrent ? '<span class="fv-ver-pill">当前</span>' : `<span class="fv-ver-pill muted">${esc(rp.currentVersion || 'V1')}</span>`}</strong>
              <span title="${esc(rp.dir)}">${rp.slideCount} 页 · ${esc(rp.dir)}</span>
            </div>
            ${rp.isCurrent
              ? '<span class="insp-hint">编辑中</span>'
              : `<button type="button" class="qa-btn" data-switch-dir="${esc(rp.dir)}">切换打开</button>`}
          </div>`).join('')
        : '<div class="insp-hint" style="padding:8px 2px;">暂无其他本机历史项目。</div>';
      recList.querySelectorAll('[data-switch-dir]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const targetDir = btn.dataset.switchDir;
          if (!targetDir) return;
          await hooks.flushSave();
          const r = await fetch('/api/project/switch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deckDir: targetDir }),
          });
          const j = await r.json();
          if (j.ok && j.deck) {
            hooks.replaceDeck(j.deck);
            cachedInfo = j.info;
            updateTopVersionBadge(j.info);
            modal.classList.remove('open');
            hooks.showToast(`已切换工作区至「${j.info?.manifest?.title || '目标项目'}」`, 2800);
          } else {
            hooks.showToast(`切换失败：${j.error || '未知错误'}`, 3000);
          }
        });
      });
    }
  }

  function renderVersionsPane(info) {
    const snapList = document.getElementById('snapList');
    if (!snapList) return;
    const all = info?.versions || [];
    const list = all.filter((v) => {
      if (versionFilter === 'manual') return v.kind === 'manual';
      if (versionFilter === 'auto') return v.kind === 'auto';
      if (versionFilter === 'backup') return v.kind === 'backup' || v.kind === 'pre-restore' || v.kind === 'save-as';
      return true;
    });

    if (!list.length) {
      snapList.innerHTML = '<div class="insp-hint" style="padding:20px;text-align:center;">当前筛选下暂无版本记录。编辑时系统会自动留痕，大改前也可手动保存里程碑。</div>';
      return;
    }

    snapList.innerHTML = '';
    list.forEach((v) => {
      const row = document.createElement('div');
      row.className = `snap-row fv-ver-row kind-${esc(v.kind || 'manual')}`;
      row.innerHTML = `
        <div class="fv-ver-main">
          <div class="fv-ver-head">
            <span class="fv-ver-badge kind-${esc(v.kind || 'manual')}">${esc(v.versionTag || 'V')}</span>
            <span class="snap-name">${esc(v.name)}</span>
            ${v.pinned ? '<span class="fv-pin-tag">已置顶</span>' : ''}
          </div>
          ${v.note ? `<div class="fv-ver-note">${esc(v.note)}</div>` : ''}
          <div class="snap-sub">
            ${esc(fmtTime(v.savedAt))} · ${v.slideCount || 0} 页 · ${esc(v.diffSummary || '快照')} · ${fmtBytes(v.sizeBytes)}
          </div>
          <div class="fv-diff-box" data-diff-box="${esc(v.id)}" style="display:none;"></div>
        </div>
        <div class="fv-ver-ops">
          <button type="button" class="qa-btn" data-pin="${esc(v.id)}" title="${v.pinned ? '取消置顶保护' : '置顶保护（防误删）'}">${v.pinned ? '★' : '☆'}</button>
          <button type="button" class="qa-btn" data-diff="${esc(v.id)}" title="对比此版本与当前稿件差异">变更</button>
          <button type="button" class="qa-btn primary" data-restore="${esc(v.id)}">恢复</button>
          <button type="button" class="qa-btn" data-fork="${esc(v.id)}" title="将此历史版本另存为独立新项目副本">副本</button>
          <button type="button" class="qa-btn" data-dl="${esc(v.id)}" title="导出此历史版本为跨设备 .lppt 工程包">.lppt</button>
          <button type="button" class="qa-btn danger" data-del="${esc(v.id)}" ${v.pinned ? 'disabled title="已置顶，请先取消置顶"' : ''}>删</button>
        </div>`;

      row.querySelector('[data-pin]')?.addEventListener('click', async () => {
        const r = await fetch(`/api/versions/${encodeURIComponent(v.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pinned: !v.pinned }),
        });
        const j = await r.json();
        if (j.ok) { await refreshAll(); hooks.showToast(v.pinned ? '已取消置顶' : '已置顶保护此版本', 1600); }
      });

      row.querySelector('[data-diff]')?.addEventListener('click', async () => {
        const box = row.querySelector(`[data-diff-box="${CSS.escape(v.id)}"]`);
        if (!box) return;
        if (box.style.display === 'block') { box.style.display = 'none'; return; }
        box.style.display = 'block';
        box.textContent = '正在计算与当前稿件的逐页差异...';
        const r = await fetch(`/api/versions/${encodeURIComponent(v.id)}/diff`);
        const j = await r.json();
        if (!j.ok) { box.textContent = `对比失败：${j.error || ''}`; return; }
        const d = j.diff || {};
        const lines = [];
        lines.push(`<b>相对此版本，当前稿件变化：</b>${esc(d.summary || '无变化')}`);
        if (d.added?.length) lines.push(`<span class="fv-d-add">+ 新增：${esc(d.added.join('、'))}</span>`);
        if (d.removed?.length) lines.push(`<span class="fv-d-del">- 删除：${esc(d.removed.join('、'))}</span>`);
        if (d.modified?.length) lines.push(`<span class="fv-d-mod">✎ 修改：${esc(d.modified.slice(0, 8).join('、'))}${d.modified.length > 8 ? ` 等 ${d.modified.length} 页` : ''}</span>`);
        if (!d.added?.length && !d.removed?.length && !d.modified?.length && !d.themeChanged) {
          lines.push('<span>与当前稿件内容完全一致。</span>');
        }
        box.innerHTML = lines.join('<br/>');
      });

      row.querySelector('[data-restore]')?.addEventListener('click', async () => {
        await hooks.flushSave();
        const r = await fetch('/api/versions/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: v.id }),
        });
        const j = await r.json();
        if (j.ok && j.deck) {
          hooks.pushUndo();
          hooks.replaceDeck(j.deck);
          modal.classList.remove('open');
          hooks.showToast(`已恢复至「${v.name}」（恢复前已自动生成保护点）`, 3200);
          fetchInfo();
        } else {
          hooks.showToast(`恢复失败：${j.error || ''}`, 3000);
        }
      });

      row.querySelector('[data-fork]')?.addEventListener('click', async () => {
        const defName = `${cachedInfo?.manifest?.title || '方案'}_${v.versionTag || '历史'}_副本`;
        const name = window.prompt('将此历史版本另存为独立项目副本（不影响当前编辑），请输入新项目名称：', defName);
        if (!name || !name.trim()) return;
        const r = await fetch('/api/project/save-copy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newName: name.trim(), versionId: v.id }),
        });
        const j = await r.json();
        if (j.ok) {
          cachedInfo = j.info;
          renderFilePane(j.info);
          hooks.showToast(`已从「${v.name}」另存副本至：${j.destDir}`, 3400);
        } else {
          hooks.showToast(`另存副本失败：${j.error || ''}`, 3000);
        }
      });

      row.querySelector('[data-dl]')?.addEventListener('click', () => {
        window.location.href = `/api/project/export-package?versionId=${encodeURIComponent(v.id)}&includeHistory=0&bundleLibrary=1`;
        hooks.showToast(`正在打包历史版本「${v.name}」为跨设备 .lppt...`, 2400);
      });

      row.querySelector('[data-del]')?.addEventListener('click', async () => {
        const r = await fetch(`/api/versions/${encodeURIComponent(v.id)}`, { method: 'DELETE' });
        const j = await r.json();
        if (j.ok) await refreshAll();
        else hooks.showToast(j.error || '删除失败', 2600);
      });

      snapList.appendChild(row);
    });
  }

  function renderHistoryImgs() {
    const grid = document.getElementById('historyImgsGrid');
    if (!grid) return;
    const imgs = hooks.getDeck()?.history?.images || [];
    grid.innerHTML = imgs.length
      ? ''
      : '<div class="insp-hint" style="grid-column:1/-1;padding:18px;text-align:center;">暂无历史旧图。更换全局总平或效果图时，旧图会自动留存在这里。</div>';
    imgs.forEach((h) => {
      const c = document.createElement('div');
      c.className = 'hist-img-card';
      c.innerHTML = `<img src="${esc(h.src)}" alt=""/><div class="hist-img-meta" title="${esc(h.label)}">${esc(h.label)}</div><div class="insp-hint">${esc(h.savedAt)}</div>`;
      grid.appendChild(c);
    });
  }

  async function refreshAll() {
    const info = await fetchInfo();
    if (!info) return;
    renderFilePane(info);
    renderVersionsPane(info);
    if (activeTab === 'imgs') renderHistoryImgs();
  }

  async function saveNow({ createMilestone = false, milestoneName = '', milestoneNote = '' } = {}) {
    try {
      const deck = hooks.getDeck();
      const r = await fetch('/api/project/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deck, createMilestone, milestoneName, milestoneNote }),
      });
      const j = await r.json();
      if (j.ok) {
        cachedInfo = j.info;
        updateTopVersionBadge(j.info);
        if (savePill) {
          savePill.textContent = `已保存 ${new Date().toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })}`;
          savePill.classList.remove('saving');
        }
        if (modal.classList.contains('open')) {
          renderFilePane(j.info);
          renderVersionsPane(j.info);
        }
        hooks.showToast(createMilestone ? `已保存并记录新里程碑「${j.version?.name || '新版本'}」` : '已立即保存 deck.json 与 manifest.json', 2200);
      }
    } catch (err) {
      hooks.showToast(`保存失败：${err.message}`, 3000);
    }
  }

  // ---------- 事件绑定 ----------
  const openModal = (tab = 'file') => {
    modal.classList.add('open');
    const box = modal.querySelector('.modal-box');
    if (box) attachLensToElement(box);
    switchTab(tab);
    refreshAll();
  };

  btnOpen?.addEventListener('click', () => openModal('versions'));
  savePill?.addEventListener('click', () => openModal('file'));
  savePill && (savePill.style.cursor = 'pointer', savePill.title = '点击打开文件保存、备份与多版本管理中心 (⌘S 立即保存)');
  btnClose?.addEventListener('click', () => modal.classList.remove('open'));
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('open'); });

  // Ctrl+S / Cmd+S 全局立即保存快捷键
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveNow();
    }
  });

  // Tab 1 按钮绑定：立即保存 / 保存并记版本 / 本地备份 / 另存为 / 另存为副本
  document.getElementById('fvBtnSaveNow')?.addEventListener('click', () => saveNow());
  document.getElementById('fvBtnSaveMilestone')?.addEventListener('click', () => {
    const defName = `V${(cachedInfo?.stats?.manualVersionCount || 0) + 1} 阶段保存`;
    const name = window.prompt('请输入本轮版本名称：', defName);
    if (name === null) return;
    saveNow({ createMilestone: true, milestoneName: name.trim() || defName });
  });

  document.getElementById('fvBtnBackupNow')?.addEventListener('click', async () => {
    const label = document.getElementById('fvBackupLabel')?.value?.trim() || '';
    const btn = document.getElementById('fvBtnBackupNow');
    if (btn) { btn.disabled = true; btn.textContent = '备份打包中...'; }
    try {
      const r = await fetch('/api/project/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, deck: hooks.getDeck(), includeHistory: true }),
      });
      const j = await r.json();
      if (j.ok) {
        const inp = document.getElementById('fvBackupLabel');
        if (inp) inp.value = '';
        cachedInfo = j.info;
        renderFilePane(j.info);
        renderVersionsPane(j.info);
        hooks.showToast(`已生成本地备份：${j.backup.fileName} (${fmtBytes(j.backup.sizeBytes)})`, 3200);
      } else {
        hooks.showToast(`备份失败：${j.error || ''}`, 3000);
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '生成本地备份 (.lppt)'; }
    }
  });

  document.getElementById('fvBtnSaveAs')?.addEventListener('click', async () => {
    const newName = document.getElementById('fvSaveAsName')?.value?.trim();
    const targetParentDir = document.getElementById('fvSaveAsDir')?.value?.trim() || '';
    if (!newName) { hooks.showToast('请输入另存为的新项目名称', 2200); return; }
    const btn = document.getElementById('fvBtnSaveAs');
    if (btn) { btn.disabled = true; btn.textContent = '正在另存并切换...'; }
    try {
      const r = await fetch('/api/project/save-as', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newName, targetParentDir, deck: hooks.getDeck() }),
      });
      const j = await r.json();
      if (j.ok && j.deck) {
        hooks.replaceDeck(j.deck);
        cachedInfo = j.info;
        updateTopVersionBadge(j.info);
        renderFilePane(j.info);
        renderVersionsPane(j.info);
        hooks.showToast(`已另存为并切换至新项目「${j.title}」`, 3200);
      } else {
        hooks.showToast(`另存为失败：${j.error || ''}`, 3000);
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '另存为并切换打开'; }
    }
  });

  document.getElementById('fvBtnSaveCopy')?.addEventListener('click', async () => {
    const newName = document.getElementById('fvSaveCopyName')?.value?.trim();
    const targetParentDir = document.getElementById('fvSaveCopyDir')?.value?.trim() || '';
    if (!newName) { hooks.showToast('请输入副本名称', 2200); return; }
    const btn = document.getElementById('fvBtnSaveCopy');
    if (btn) { btn.disabled = true; btn.textContent = '正在生成副本...'; }
    try {
      const r = await fetch('/api/project/save-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newName, targetParentDir, deck: hooks.getDeck() }),
      });
      const j = await r.json();
      if (j.ok) {
        cachedInfo = j.info;
        renderFilePane(j.info);
        hooks.showToast(`已另存副本至：${j.destDir}（当前工作区保持不变）`, 3600);
      } else {
        hooks.showToast(`另存副本失败：${j.error || ''}`, 3000);
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '另存本地目录副本'; }
    }
  });

  document.getElementById('fvBtnDownloadCopyPkg')?.addEventListener('click', () => {
    window.location.href = '/api/project/export-package?includeHistory=1&bundleLibrary=1';
    hooks.showToast('正在下载 .lppt 跨设备完整副本...', 2400);
  });

  // Tab 2 多版本：创建里程碑 + 筛选器
  document.getElementById('btnSaveSnapshot')?.addEventListener('click', async () => {
    const nameInp = document.getElementById('snapNameInput');
    const noteInp = document.getElementById('snapNoteInput');
    const name = nameInp?.value?.trim() || `V${(cachedInfo?.stats?.manualVersionCount || 0) + 1} 轮次里程碑`;
    const note = noteInp?.value?.trim() || '';
    const r = await fetch('/api/versions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, note, kind: 'manual', deck: hooks.getDeck() }),
    });
    const j = await r.json();
    if (j.ok) {
      if (nameInp) nameInp.value = '';
      if (noteInp) noteInp.value = '';
      await refreshAll();
      hooks.showToast(`已记录新版本「${j.version?.versionTag || ''} · ${name}」`, 2400);
    }
  });

  document.querySelectorAll('#fvVerFilters [data-vfilter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      versionFilter = chip.dataset.vfilter || 'all';
      document.querySelectorAll('#fvVerFilters [data-vfilter]').forEach((c) => c.classList.toggle('active', c === chip));
      renderVersionsPane(cachedInfo);
    });
  });

  // Tab 3 跨设备 .lppt 打包与打开
  document.getElementById('fvBtnExportPortable')?.addEventListener('click', () => {
    const incHist = document.getElementById('fvOptIncHistory')?.checked !== false ? '1' : '0';
    const incLib = document.getElementById('fvOptIncLib')?.checked !== false ? '1' : '0';
    window.location.href = `/api/project/export-package?includeHistory=${incHist}&bundleLibrary=${incLib}`;
    hooks.showToast('正在打包跨设备 .lppt 工程包（发到另一台设备可用 Skill 直接打开）', 3200);
  });

  const pkgInput = document.getElementById('fvPkgFileInput');
  const pkgDrop = document.getElementById('fvPkgDropZone');
  const pkgPreview = document.getElementById('fvPkgPreview');
  const btnOpenNew = document.getElementById('fvBtnOpenPkgNew');
  const btnOpenReplace = document.getElementById('fvBtnOpenPkgReplace');

  async function inspectChosenPkg(file) {
    if (!file) return;
    pendingPkgFile = file;
    if (pkgPreview) {
      pkgPreview.style.display = 'block';
      pkgPreview.innerHTML = '正在校验 .lppt 工程包清单 (manifest.json)...';
    }
    try {
      const buf = await file.arrayBuffer();
      const r = await fetch('/api/project/inspect-package', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buf,
      });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || '工程包解析失败');
      const p = j.package;
      if (pkgPreview) {
        pkgPreview.innerHTML = `
          <div class="fv-pkg-ok">
            <strong>✓ 识别为标准工程包：${esc(p.title)}</strong>
            <span>格式 ${esc(p.format)} v${esc(p.schemaVersion)} · ${p.slideCount} 页 · ${esc(p.exportedVersion)} · ${p.assetCount} 图 + ${p.bundledLibraryCount} 库素材 + ${p.historyCount} 条历史版本</span>
          </div>`;
      }
      if (btnOpenNew) btnOpenNew.disabled = false;
      if (btnOpenReplace) btnOpenReplace.disabled = false;
    } catch (err) {
      pendingPkgFile = null;
      if (pkgPreview) pkgPreview.innerHTML = `<span style="color:#ff453a;">校验失败：${esc(err.message)}</span>`;
      if (btnOpenNew) btnOpenNew.disabled = true;
      if (btnOpenReplace) btnOpenReplace.disabled = true;
    }
  }

  document.getElementById('fvBtnPickPkg')?.addEventListener('click', () => {
    if (pkgInput) { pkgInput.value = ''; pkgInput.click(); }
  });
  pkgInput?.addEventListener('change', (e) => inspectChosenPkg(e.target.files?.[0]));
  pkgDrop?.addEventListener('dragover', (e) => { e.preventDefault(); pkgDrop.classList.add('drag-over'); });
  pkgDrop?.addEventListener('dragleave', () => pkgDrop.classList.remove('drag-over'));
  pkgDrop?.addEventListener('drop', (e) => {
    e.preventDefault();
    pkgDrop.classList.remove('drag-over');
    inspectChosenPkg(e.dataTransfer?.files?.[0]);
  });

  async function commitOpenPkg(mode) {
    if (!pendingPkgFile) return;
    await hooks.flushSave();
    const buf = await pendingPkgFile.arrayBuffer();
    const r = await fetch(`/api/project/open-package?mode=${encodeURIComponent(mode)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buf,
    });
    const j = await r.json();
    if (j.ok && j.deck) {
      hooks.replaceDeck(j.deck);
      cachedInfo = j.info;
      updateTopVersionBadge(j.info);
      pendingPkgFile = null;
      if (pkgPreview) pkgPreview.style.display = 'none';
      if (btnOpenNew) btnOpenNew.disabled = true;
      if (btnOpenReplace) btnOpenReplace.disabled = true;
      modal.classList.remove('open');
      hooks.showToast(`已打开跨设备工程「${j.info?.manifest?.title || '方案'}」（恢复 ${j.restoredHistory || 0} 条版本记录）`, 3600);
    } else {
      hooks.showToast(`打开失败：${j.error || ''}`, 3200);
    }
  }

  btnOpenNew?.addEventListener('click', () => commitOpenPkg('new'));
  btnOpenReplace?.addEventListener('click', () => commitOpenPkg('replace'));

  // 初始化静默拉取项目信息同步版本号
  fetchInfo().catch(() => {});

  return { open: openModal, saveNow, refreshInfo: fetchInfo };
}
