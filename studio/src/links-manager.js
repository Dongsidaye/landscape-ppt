/* ==========================================================================
   InDesign 风格图片链接与资源管理模块 (studio/src/links-manager.js)
   - SSE 实时监听本地 links/ 与外部自定义路径替换，原位热刷新（100% 保留裁剪/滤镜/矢量）
   - 全局自动/手动更新策略 + 单图锁定 + 一键还原上一版
   - 完整液态玻璃资源管理弹窗（按图聚合、Effective PPI、Split-Wipe 对比、整文件夹重连）
   - 右侧属性台紧凑链接状态条 + 画布编辑态微型告警角标
   ========================================================================== */

import { attachLensToElement } from './optical-lens.js';
import { syncGlassGlider, upgradeHardwareGlassButtons } from './glass-fx.js';
import { archiveOldImage } from './features.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function cleanSrc(src) {
  return String(src || '').split('?')[0].split('#')[0];
}

function fmtBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtStatusLabel(status) {
  switch (status) {
    case 'ok': return '已同步';
    case 'modified': return '源文件已修改';
    case 'missing': return '源文件缺失';
    default: return status || '未知';
  }
}

function rewriteDeckStringRefs(obj, fromSrc, toSrc) {
  let count = 0;
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        if (typeof node[i] === 'string' && cleanSrc(node[i]) === fromSrc) {
          node[i] = toSrc;
          count++;
        } else if (node[i] && typeof node[i] === 'object') {
          walk(node[i]);
        }
      }
      return;
    }
    if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (typeof v === 'string' && cleanSrc(v) === fromSrc) {
          node[k] = toSrc;
          count++;
        } else if (v && typeof v === 'object') {
          walk(v);
        }
      }
    }
  };
  walk(obj);
  return count;
}

export function initLinksManager(hooks) {
  const {
    getDeck,
    pushUndo,
    scheduleAutoSave,
    renderAll,
    renderInspector,
    goTo,
    showToast,
    setByPath,
  } = hooks;

  let linksData = {
    autoUpdate: true,
    items: [],
    counts: { total: 0, ok: 0, modified: 0, missing: 0, external: 0, projectLinks: 0, embedded: 0, locked: 0 },
  };
  const linkBySrc = new Map();
  const versionMap = new Map(); // projectSrc -> sha10
  let modalEl = null;
  let toastEl = null;
  let toastTimer = null;
  let eventSource = null;
  let reconnectTimer = null;
  let disposed = false;

  // UI state inside modal
  let filterKind = 'all';
  let searchText = '';
  let selectedSrc = '';
  let compareMode = true;
  let folderDrawerOpen = false;
  let folderPathInput = '';
  let folderIgnoreExt = true;

  function versionedUrl(rawSrc) {
    const base = cleanSrc(rawSrc);
    if (!base.startsWith('links/')) return rawSrc;
    const v = versionMap.get(base);
    return v ? `${base}?v=${encodeURIComponent(v)}` : base;
  }

  function ingestItems(payload) {
    if (!payload) return;
    linksData = payload;
    linkBySrc.clear();
    for (const item of payload.items || []) {
      linkBySrc.set(item.projectSrc, item);
      const ver = item.version || (item.sha256 ? item.sha256.slice(0, 10) : '');
      if (ver) versionMap.set(item.projectSrc, ver);
    }
    updateTopBadge();
    decorateAllVisibleImages();
    if (modalEl && modalEl.classList.contains('open')) renderModalContent();
  }

  function updateTopBadge() {
    const badge = document.getElementById('linksTopBadge');
    if (!badge) return;
    const missing = linksData.counts?.missing || 0;
    const modified = linksData.counts?.modified || 0;
    if (missing > 0) {
      badge.textContent = String(missing);
      badge.className = 'lm-top-badge is-err';
      badge.hidden = false;
      badge.title = `${missing} 张链接图片缺失`;
    } else if (modified > 0) {
      badge.textContent = String(modified);
      badge.className = 'lm-top-badge is-warn';
      badge.hidden = false;
      badge.title = `${modified} 张链接图片有本地更新待同步`;
    } else {
      badge.hidden = true;
    }
  }

  function hotSwapDomImages(projectSrc, sha10) {
    const target = cleanSrc(projectSrc);
    const nextUrl = sha10 ? `${target}?v=${encodeURIComponent(sha10)}` : `${target}?v=${Date.now()}`;
    document.querySelectorAll('#deck img, #thumbList img, #inspBody img').forEach((img) => {
      const attr = img.getAttribute('src') || '';
      if (cleanSrc(attr) === target) {
        img.setAttribute('src', nextUrl);
      }
    });
  }

  function decorateSlideDom(slideEl, { isEdit = false } = {}) {
    if (!slideEl) return;
    slideEl.querySelectorAll('.lm-frame-badge').forEach((b) => b.remove());
    slideEl.querySelectorAll('img').forEach((img) => {
      const attr = img.getAttribute('src') || '';
      const base = cleanSrc(attr);
      if (base.startsWith('links/')) {
        const nextUrl = versionedUrl(base);
        if (attr !== nextUrl) img.setAttribute('src', nextUrl);
      }
      if (!isEdit) return;
      const item = linkBySrc.get(base);
      if (!item || (item.status !== 'modified' && item.status !== 'missing')) return;
      const host = img.closest('.img-slot, .t09-plan-wrap, .t10-hero-wrap, .t11a-card, .t14-map, .t16-plan, .free-img-box') || img.parentElement;
      if (!host || host.querySelector('.lm-frame-badge')) return;
      const cs = getComputedStyle(host);
      if (cs.position === 'static') host.style.position = 'relative';
      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className = `lm-frame-badge ${item.status === 'missing' ? 'is-missing' : 'is-modified'}`;
      badge.textContent = item.status === 'missing' ? '! 链接缺失' : '↻ 本地已更新';
      badge.title = item.status === 'missing'
        ? `原图已移动或删除（${item.displayName}），点击打开链接管理器重连`
        : `检测到本地原图已更新（${item.displayName}），点击查看或同步`;
      badge.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        open(base);
      });
      host.appendChild(badge);
    });
  }

  function decorateAllVisibleImages() {
    const activeSlide = document.querySelector('#deck .slide');
    if (activeSlide) decorateSlideDom(activeSlide, { isEdit: !document.body.classList.contains('immersive') });
    document.querySelectorAll('#thumbList .slide').forEach((s) => decorateSlideDom(s, { isEdit: false }));
  }

  async function apiJson(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || data.ok === false) throw new Error(data.error || `请求失败 (${res.status})`);
    return data;
  }

  async function refresh() {
    try {
      const data = await apiJson('api/links', { method: 'GET' });
      ingestItems(data);
    } catch (_) {}
  }

  function ensureLiveToast() {
    if (toastEl) return toastEl;
    toastEl = document.createElement('div');
    toastEl.className = 'lm-live-toast';
    toastEl.hidden = true;
    document.body.appendChild(toastEl);
    attachLensToElement(toastEl);
    return toastEl;
  }

  function showLiveUpdateToast({ linkId, projectSrc, displayName, usageCount, aspectChanged, archivedOldSrc }) {
    const el = ensureLiveToast();
    clearTimeout(toastTimer);
    el.innerHTML = `
      <div class="lm-live-toast-body">
        <strong>已自动刷新「${esc(displayName)}」</strong>${usageCount > 1 ? ` · 同步 ${usageCount} 处引用` : ''}
        <div class="lm-live-toast-sub">${aspectChanged
          ? '新图画幅比例变化较大，已保留原裁剪与滤镜，建议检查构图'
          : '已保留原裁剪、滤镜与标注，旧版已归档可随时还原'}</div>
      </div>
      <div class="lm-live-toast-acts">
        ${archivedOldSrc && linkId ? '<button type="button" class="qa-btn" data-lt="revert">还原上一版</button>' : ''}
        <button type="button" class="qa-btn" data-lt="open">管理</button>
      </div>`;
    el.hidden = false;
    el.querySelector('[data-lt="open"]')?.addEventListener('click', () => {
      el.hidden = true;
      open(projectSrc);
    });
    el.querySelector('[data-lt="revert"]')?.addEventListener('click', async () => {
      el.hidden = true;
      await handleRevert(linkId, projectSrc);
    });
    toastTimer = setTimeout(() => { el.hidden = true; }, 6500);
  }

  function connectSse() {
    if (disposed || typeof EventSource === 'undefined') return;
    try { eventSource?.close(); } catch (_) {}
    const es = new EventSource('api/links/events');
    eventSource = es;

    es.addEventListener('link-updated', (ev) => {
      try {
        const msg = JSON.parse(ev.data || '{}');
        const link = msg.link || {};
        const projectSrc = link.projectSrc;
        if (!projectSrc) return;
        const sha10 = link.version || (link.sha256 || '').slice(0, 10) || String(Date.now());
        versionMap.set(projectSrc, sha10);
        if (msg.archivedOldSrc) {
          const deck = getDeck();
          if (deck) archiveOldImage(deck, msg.archivedOldSrc, 'link', `${link.displayName || projectSrc}（更新前）`);
        }
        hotSwapDomImages(projectSrc, sha10);
        refresh().then(() => {
          const cur = linkBySrc.get(projectSrc) || link;
          showLiveUpdateToast({
            linkId: cur.id,
            projectSrc,
            displayName: cur.displayName || projectSrc.split('/').pop(),
            usageCount: cur.usageCount || 1,
            aspectChanged: Boolean(msg.aspectChanged),
            archivedOldSrc: msg.archivedOldSrc || cur.previousArchiveSrc || '',
          });
          renderInspector?.();
        });
      } catch (_) {}
    });

    const onStatusChange = () => {
      refresh().then(() => renderInspector?.());
    };
    es.addEventListener('link-modified', onStatusChange);
    es.addEventListener('link-missing', onStatusChange);
    es.addEventListener('link-ok', onStatusChange);

    es.onerror = () => {
      try { es.close(); } catch (_) {}
      eventSource = null;
      if (!disposed) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectSse, 3000);
      }
    };
  }

  function applyDeckRewrite(rewriteSrc) {
    if (!rewriteSrc || !rewriteSrc.from || !rewriteSrc.to || rewriteSrc.from === rewriteSrc.to) return 0;
    const deck = getDeck();
    if (!deck) return 0;
    pushUndo?.();
    const n = rewriteDeckStringRefs(deck, cleanSrc(rewriteSrc.from), cleanSrc(rewriteSrc.to));
    if (n > 0) {
      scheduleAutoSave?.();
      renderAll?.();
    }
    return n;
  }

  async function handleUpdateSingle(item) {
    if (!item?.id) return;
    try {
      const res = await apiJson('api/links/update', { method: 'POST', body: JSON.stringify({ linkId: item.id }) });
      const ver = res.link?.version || (res.link?.sha256 || '').slice(0, 10);
      if (ver) {
        versionMap.set(item.projectSrc, ver);
        hotSwapDomImages(item.projectSrc, ver);
      }
      if (res.archivedOldSrc) {
        const deck = getDeck();
        if (deck) archiveOldImage(deck, res.archivedOldSrc, 'link', `${item.displayName}（更新前）`);
      }
      if (res.list) ingestItems(res.list);
      else await refresh();
      renderInspector?.();
      showToast?.(res.aspectChanged ? '已同步更新（画幅比例有变动，请核对构图）' : '已原位更新链接图片，保留全部裁剪与滤镜', 2600);
    } catch (err) {
      showToast?.(`更新失败：${err.message}`, 3200);
    }
  }

  async function handleUpdateAll() {
    try {
      const res = await apiJson('api/links/update-all', { method: 'POST', body: '{}' });
      for (const u of res.updated || []) {
        const ver = u.link?.version || (u.link?.sha256 || '').slice(0, 10);
        if (ver && u.link?.projectSrc) {
          versionMap.set(u.link.projectSrc, ver);
          hotSwapDomImages(u.link.projectSrc, ver);
        }
      }
      if (res.list) ingestItems(res.list);
      else await refresh();
      renderInspector?.();
      showToast?.(res.updatedCount ? `已批量更新 ${res.updatedCount} 张链接图片` : '当前没有待更新的链接图片', 2400);
    } catch (err) {
      showToast?.(`批量更新失败：${err.message}`, 3200);
    }
  }

  async function handleRevert(linkId, projectSrc) {
    try {
      const res = await apiJson('api/links/revert', { method: 'POST', body: JSON.stringify({ linkId }) });
      const ver = res.link?.version || (res.link?.sha256 || '').slice(0, 10);
      if (ver && projectSrc) {
        versionMap.set(projectSrc, ver);
        hotSwapDomImages(projectSrc, ver);
      }
      if (res.list) ingestItems(res.list);
      else await refresh();
      renderInspector?.();
      showToast?.('已还原到上一版图片字节', 2400);
    } catch (err) {
      showToast?.(`还原失败：${err.message}`, 3000);
    }
  }

  async function handleRelinkSingle(itemOrSrc) {
    const projectSrc = typeof itemOrSrc === 'string' ? cleanSrc(itemOrSrc) : itemOrSrc?.projectSrc;
    const linkId = typeof itemOrSrc === 'object' ? (itemOrSrc?.id || '') : (linkBySrc.get(projectSrc)?.id || '');
    try {
      const picked = await apiJson('api/links/pick-native', {
        method: 'POST',
        body: JSON.stringify({ folder: false, multiple: false }),
      });
      if (picked.cancelled || !picked.path) return;
      const res = await apiJson('api/links/relink', {
        method: 'POST',
        body: JSON.stringify({ linkId, projectSrc, newPath: picked.path }),
      });
      if (res.rewriteSrc) {
        applyDeckRewrite(res.rewriteSrc);
        selectedSrc = res.rewriteSrc.to;
      }
      const nextKey = res.link?.projectSrc || projectSrc;
      const ver = res.link?.version || (res.link?.sha256 || '').slice(0, 10);
      if (ver && nextKey) {
        versionMap.set(nextKey, ver);
        hotSwapDomImages(nextKey, ver);
      }
      if (res.list) ingestItems(res.list);
      else await refresh();
      renderInspector?.();
      showToast?.(`已重新链接至 ${picked.path.split('/').pop()}（保留裁剪与滤镜）`, 2600);
    } catch (err) {
      showToast?.(`重新链接失败：${err.message}`, 3200);
    }
  }

  async function handleToggleLock(item, locked) {
    if (!item?.id) return;
    try {
      const res = await apiJson('api/links/config', { method: 'POST', body: JSON.stringify({ linkId: item.id, locked }) });
      if (res.list) ingestItems(res.list);
      else await refresh();
      renderInspector?.();
      showToast?.(locked ? '已锁定此图：本地替换时将暂停自动覆盖' : '已解除锁定', 2000);
    } catch (err) {
      showToast?.(`操作失败：${err.message}`, 2800);
    }
  }

  async function handleCollect(linkIds = []) {
    try {
      const res = await apiJson('api/links/collect', { method: 'POST', body: JSON.stringify({ linkIds }) });
      for (const r of res.rewrites || []) applyDeckRewrite(r);
      if (res.list) ingestItems(res.list);
      else await refresh();
      renderInspector?.();
      showToast?.(res.collectedCount ? `已归集 ${res.collectedCount} 张图片至项目 links/ 文件夹` : '所有图片均已在项目 links/ 中托管', 2400);
    } catch (err) {
      showToast?.(`归集失败：${err.message}`, 3000);
    }
  }

  async function handleRevealOrEdit(itemOrSrc, endpoint) {
    const projectSrc = typeof itemOrSrc === 'string' ? cleanSrc(itemOrSrc) : itemOrSrc?.projectSrc;
    const linkId = typeof itemOrSrc === 'object' ? (itemOrSrc?.id || '') : (linkBySrc.get(projectSrc)?.id || '');
    try {
      await apiJson(`api/links/${endpoint}`, { method: 'POST', body: JSON.stringify({ linkId, projectSrc }) });
    } catch (err) {
      showToast?.(`打开失败：${err.message}`, 2800);
    }
  }

  async function pickAndLinkExternalForSlot(slide, imgPath) {
    try {
      const picked = await apiJson('api/links/pick-native', {
        method: 'POST',
        body: JSON.stringify({ folder: false, multiple: false }),
      });
      if (picked.cancelled || !picked.path) return null;
      const res = await apiJson('api/links/import-external', {
        method: 'POST',
        body: JSON.stringify({ sourcePath: picked.path }),
      });
      const ver = res.link?.sha256 ? res.link.sha256.slice(0, 10) : '';
      if (ver) versionMap.set(res.src, ver);
      if (slide && imgPath && setByPath) {
        pushUndo?.();
        setByPath(slide.data, imgPath, res.src);
        scheduleAutoSave?.();
        renderAll?.();
      }
      await refresh();
      showToast?.(`已链接本地原图：${picked.path.split('/').pop()}（后续同名替换将自动更新）`, 2800);
      return res;
    } catch (err) {
      showToast?.(`链接本机图片失败：${err.message}`, 3200);
      return null;
    }
  }

  function ensureModal() {
    if (modalEl) return modalEl;
    modalEl = document.createElement('div');
    modalEl.id = 'linksManagerModal';
    modalEl.className = 'modal-backdrop';
    modalEl.innerHTML = `
      <div class="modal-box lm-modal-box" role="dialog" aria-modal="true" aria-label="图片链接与资源管理">
        <div class="lm-head">
          <div class="lm-head-left">
            <h3 class="lm-title">图片链接与资源管理</h3>
            <span id="lmHeadSub" class="lm-sub">默认存放于项目 links/ · 监听本地与自定义路径替换</span>
          </div>
          <div class="lm-head-right">
            <div class="modal-tabs lg-segmented" id="lmAutoSeg" role="tablist" aria-label="本地更新模式">
              <button type="button" class="modal-tab" data-auto="true">自动热更新</button>
              <button type="button" class="modal-tab" data-auto="false">手动确认</button>
            </div>
            <button type="button" class="qa-btn icon-pill" id="lmBtnClose" title="关闭 (Esc)">✕</button>
          </div>
        </div>

        <div class="lm-toolbar">
          <div class="lm-filters" id="lmFilterRow"></div>
          <div class="lm-actions">
            <input id="lmSearchInp" class="lm-search" type="search" placeholder="搜索文件名或路径…" />
            <button type="button" class="qa-btn" id="lmBtnLinkExternal" title="从任意本地文件夹链接图片（保留原路径监听）">从本机路径链接</button>
            <button type="button" class="qa-btn" id="lmBtnUpdateAll">全部更新</button>
            <button type="button" class="qa-btn" id="lmBtnFolderRelink">整文件夹重连</button>
            <button type="button" class="qa-btn" id="lmBtnCollectAll" title="将外链与旧 assets 图片统一归集到项目 links/">归集到 links/</button>
            <button type="button" class="qa-btn" id="lmBtnRescan">刷新检查</button>
          </div>
        </div>

        <div class="lm-folder-drawer" id="lmFolderDrawer" hidden>
          <div class="lm-folder-row">
            <strong style="font-size:12px;">整文件夹重连（InDesign Relink to Folder）</strong>
            <input id="lmFolderInp" class="lm-folder-input" type="text" placeholder="输入或选择新素材目录绝对路径…" />
            <button type="button" class="qa-btn" id="lmBtnPickFolder">选择文件夹…</button>
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer;">
              <input id="lmFolderIgnoreExt" type="checkbox" checked /> 忽略扩展名（.png ↔ .jpg）
            </label>
            <button type="button" class="qa-btn" id="lmBtnPreviewFolder">预览匹配</button>
            <button type="button" class="qa-btn primary" id="lmBtnApplyFolder" disabled>确认批量重连</button>
          </div>
          <div class="lm-folder-preview" id="lmFolderPreview">请选择目标目录并点击「预览匹配」，系统将按文件名自动配对缺失或全部链接。</div>
        </div>

        <div class="lm-body">
          <div class="lm-pane">
            <div class="lm-list" id="lmList"></div>
          </div>
          <div class="lm-pane">
            <div class="lm-detail" id="lmDetail"></div>
          </div>
        </div>

        <div class="lm-foot">
          <span id="lmFootStats">统计加载中…</span>
          <span>提示：替换项目 links/ 或原外部路径下的同名文件，将原位刷新并保留所有裁剪、滤镜与 T09/T10 矢量标注</span>
        </div>
      </div>`;
    document.body.appendChild(modalEl);

    const box = modalEl.querySelector('.modal-box');
    attachLensToElement(box);
    upgradeHardwareGlassButtons(box);

    modalEl.addEventListener('click', (e) => { if (e.target === modalEl) close(); });
    modalEl.querySelector('#lmBtnClose').addEventListener('click', close);

    modalEl.querySelectorAll('#lmAutoSeg .modal-tab').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const wantAuto = btn.dataset.auto === 'true';
        try {
          const res = await apiJson('api/links/config', { method: 'POST', body: JSON.stringify({ autoUpdate: wantAuto }) });
          if (res.list) ingestItems(res.list);
          else await refresh();
          showToast?.(wantAuto ? '已开启【自动热更新】：本地原图替换后将即时刷新画布' : '已切换为【手动确认】：检测到本地替换时仅亮起黄色提示', 2400);
        } catch (err) {
          showToast?.(`切换失败：${err.message}`, 2800);
        }
      });
    });

    modalEl.querySelector('#lmSearchInp').addEventListener('input', (e) => {
      searchText = e.target.value.trim().toLowerCase();
      renderModalContent();
    });

    modalEl.querySelector('#lmBtnLinkExternal').addEventListener('click', async () => {
      try {
        const picked = await apiJson('api/links/pick-native', {
          method: 'POST',
          body: JSON.stringify({ folder: false, multiple: true }),
        });
        if (picked.cancelled || !picked.paths?.length) return;
        const res = await apiJson('api/links/import-external', {
          method: 'POST',
          body: JSON.stringify({ paths: picked.paths }),
        });
        selectedSrc = res.src || '';
        await refresh();
        showToast?.(`已加入 ${res.items?.length || 1} 张本地路径链接（已开启自动热更新监听）`, 2600);
      } catch (err) {
        showToast?.(`操作失败：${err.message}`, 3000);
      }
    });

    modalEl.querySelector('#lmBtnUpdateAll').addEventListener('click', handleUpdateAll);
    modalEl.querySelector('#lmBtnCollectAll').addEventListener('click', () => handleCollect([]));
    modalEl.querySelector('#lmBtnRescan').addEventListener('click', async () => {
      try {
        const res = await apiJson('api/links/scan', { method: 'POST', body: '{}' });
        ingestItems(res);
        showToast?.('已完成全部本地与外部链接状态扫描', 1800);
      } catch (err) {
        showToast?.(`扫描失败：${err.message}`, 2800);
      }
    });

    modalEl.querySelector('#lmBtnFolderRelink').addEventListener('click', () => {
      folderDrawerOpen = !folderDrawerOpen;
      modalEl.querySelector('#lmFolderDrawer').hidden = !folderDrawerOpen;
    });
    modalEl.querySelector('#lmFolderInp').addEventListener('input', (e) => {
      folderPathInput = e.target.value.trim();
      modalEl.querySelector('#lmBtnApplyFolder').disabled = true;
    });
    modalEl.querySelector('#lmFolderIgnoreExt').addEventListener('change', (e) => {
      folderIgnoreExt = e.target.checked;
    });
    modalEl.querySelector('#lmBtnPickFolder').addEventListener('click', async () => {
      try {
        const picked = await apiJson('api/links/pick-native', {
          method: 'POST',
          body: JSON.stringify({ folder: true, multiple: false }),
        });
        if (picked.cancelled || !picked.path) return;
        folderPathInput = picked.path;
        modalEl.querySelector('#lmFolderInp').value = folderPathInput;
        await previewFolderRelink();
      } catch (err) {
        showToast?.(`选择文件夹失败：${err.message}`, 2800);
      }
    });
    modalEl.querySelector('#lmBtnPreviewFolder').addEventListener('click', previewFolderRelink);
    modalEl.querySelector('#lmBtnApplyFolder').addEventListener('click', applyFolderRelink);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalEl && modalEl.classList.contains('open')) close();
    });

    return modalEl;
  }

  async function previewFolderRelink() {
    if (!folderPathInput) { showToast?.('请先选择或输入文件夹路径', 2000); return; }
    const box = modalEl.querySelector('#lmFolderPreview');
    const applyBtn = modalEl.querySelector('#lmBtnApplyFolder');
    try {
      const res = await apiJson('api/links/relink-folder', {
        method: 'POST',
        body: JSON.stringify({ folderPath: folderPathInput, ignoreExtension: folderIgnoreExt, previewOnly: true }),
      });
      if (!res.matchCount) {
        box.innerHTML = `<span style="color:var(--st-warn-fg);">在目标文件夹中未找到匹配项（待匹配候选 ${res.candidateCount} 项）。</span>`;
        applyBtn.disabled = true;
      } else {
        box.innerHTML = `<div>已匹配 <strong>${res.matchCount}</strong> / ${res.candidateCount} 张图片：</div>` +
          (res.matches || []).slice(0, 12).map((m) => `<div>· ${esc(m.projectSrc)} → <code>${esc(m.matchedPath)}</code></div>`).join('') +
          (res.matchCount > 12 ? `<div>… 以及另外 ${res.matchCount - 12} 项</div>` : '');
        applyBtn.disabled = false;
      }
    } catch (err) {
      box.innerHTML = `<span style="color:var(--st-err-fg);">${esc(err.message)}</span>`;
      applyBtn.disabled = true;
    }
  }

  async function applyFolderRelink() {
    if (!folderPathInput) return;
    try {
      const res = await apiJson('api/links/relink-folder', {
        method: 'POST',
        body: JSON.stringify({ folderPath: folderPathInput, ignoreExtension: folderIgnoreExt, previewOnly: false }),
      });
      for (const r of res.rewrites || []) applyDeckRewrite(r);
      for (const lnk of res.links || []) {
        const ver = lnk.version || (lnk.sha256 || '').slice(0, 10);
        if (ver && lnk.projectSrc) {
          versionMap.set(lnk.projectSrc, ver);
          hotSwapDomImages(lnk.projectSrc, ver);
        }
      }
      folderDrawerOpen = false;
      modalEl.querySelector('#lmFolderDrawer').hidden = true;
      if (res.list) ingestItems(res.list);
      else await refresh();
      renderInspector?.();
      showToast?.(`已完成整文件夹重连，共更新 ${res.relinkedCount || 0} 张图片`, 2600);
    } catch (err) {
      showToast?.(`批量重连失败：${err.message}`, 3200);
    }
  }

  function filteredItems() {
    return (linksData.items || []).filter((it) => {
      if (filterKind === 'modified' && it.status !== 'modified') return false;
      if (filterKind === 'missing' && it.status !== 'missing') return false;
      if (filterKind === 'external' && it.sourceKind !== 'external') return false;
      if (filterKind === 'project-links' && it.sourceKind !== 'project-links') return false;
      if (filterKind === 'embedded' && it.sourceKind !== 'embedded') return false;
      if (filterKind === 'locked' && !it.locked) return false;
      if (searchText) {
        const hay = `${it.displayName} ${it.projectSrc} ${it.externalPath || ''}`.toLowerCase();
        if (!hay.includes(searchText)) return false;
      }
      return true;
    });
  }

  function renderModalContent() {
    if (!modalEl) return;
    const sum = linksData.counts || {};

    const seg = modalEl.querySelector('#lmAutoSeg');
    seg.querySelectorAll('.modal-tab').forEach((b) => {
      b.classList.toggle('active', (b.dataset.auto === 'true') === Boolean(linksData.autoUpdate));
    });
    requestAnimationFrame(() => syncGlassGlider?.(seg));

    const chips = [
      ['all', '全部', sum.total || 0],
      ['modified', '已修改', sum.modified || 0],
      ['missing', '缺失', sum.missing || 0],
      ['external', '外部路径', sum.external || 0],
      ['project-links', '项目 links/', sum.projectLinks || 0],
      ['embedded', '内嵌旧图', sum.embedded || 0],
      ['locked', '已锁定', sum.locked || 0],
    ];
    const filterRow = modalEl.querySelector('#lmFilterRow');
    filterRow.innerHTML = chips.map(([k, lbl, cnt]) =>
      `<button type="button" class="lm-chip ${filterKind === k ? 'active' : ''}" data-fk="${k}">${lbl}<span class="lm-cnt">${cnt}</span></button>`
    ).join('');
    filterRow.querySelectorAll('.lm-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterKind = btn.dataset.fk;
        renderModalContent();
      });
    });

    const list = filteredItems();
    if (!selectedSrc || !list.some((x) => x.projectSrc === selectedSrc)) {
      selectedSrc = list[0]?.projectSrc || '';
    }

    const listEl = modalEl.querySelector('#lmList');
    if (!list.length) {
      listEl.innerHTML = `<div class="lm-empty">当前筛选条件下暂无链接图片。<br/>上传图片、拖入画布或点击「从本机路径链接」即可自动进入项目 <code>links/</code> 管理。</div>`;
    } else {
      listEl.innerHTML = list.map((it) => {
        const thumbUrl = versionedUrl(it.projectSrc);
        const srcTag = it.sourceKind === 'external'
          ? `<span class="lm-pill ext">外链</span>`
          : (it.sourceKind === 'project-links' ? `<span class="lm-pill subtle">links/</span>` : `<span class="lm-pill subtle">assets/</span>`);
        const stCls = it.status === 'ok' ? 'ok' : (it.status === 'modified' ? 'modified' : (it.status === 'missing' ? 'missing' : 'subtle'));
        const pages = (it.usages || []).slice(0, 3).map((u) => {
          const pNum = (u.slideIndex ?? 0) + 1;
          return `<button type="button" class="lm-page-btn" data-jump-idx="${u.slideIndex}" title="跳转到第 ${pNum} 页">P${String(pNum).padStart(2, '0')}</button>`;
        }).join('');
        const extraPages = (it.usages?.length || 0) > 3 ? `<span class="lm-pill subtle">+${it.usages.length - 3}</span>` : '';
        return `
          <div class="lm-card ${it.projectSrc === selectedSrc ? 'selected' : ''}" data-src="${esc(it.projectSrc)}">
            <div class="lm-thumb-wrap">
              <img src="${esc(thumbUrl)}" alt="" loading="lazy" />
              <span class="lm-status-dot st-${esc(it.sourceKind === 'embedded' && it.status === 'ok' ? 'embedded' : it.status)}" title="${esc(fmtStatusLabel(it.status))}"></span>
            </div>
            <div class="lm-card-main">
              <div class="lm-card-name">
                ${it.locked ? '<span title="已锁定">🔒</span>' : ''}
                <span>${esc(it.displayName)}</span>
              </div>
              <div class="lm-card-meta">
                <span class="lm-pill ${stCls}">${esc(fmtStatusLabel(it.status))}</span>
                ${srcTag}
                ${it.width && it.height ? `<span>${it.width}×${it.height}</span>` : ''}
                ${it.usageCount > 1 ? `<span>×${it.usageCount} 处</span>` : ''}
                ${it.lowPpi ? `<span class="lm-pill modified">${it.effectivePpi} PPI</span>` : ''}
              </div>
            </div>
            <div class="lm-card-pages">${pages}${extraPages}</div>
          </div>`;
      }).join('');

      listEl.querySelectorAll('.lm-card').forEach((card) => {
        card.addEventListener('click', () => {
          selectedSrc = card.dataset.src;
          renderModalContent();
        });
      });
      listEl.querySelectorAll('.lm-page-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.jumpIdx);
          if (Number.isInteger(idx) && idx >= 0) {
            close();
            goTo?.(idx);
          }
        });
      });
    }

    const detailEl = modalEl.querySelector('#lmDetail');
    const cur = linkBySrc.get(selectedSrc) || list[0] || null;
    if (!cur) {
      detailEl.innerHTML = `<div class="lm-empty">在左侧选择一张图片查看路径、分辨率、印刷有效 PPI 与版本对比。</div>`;
    } else {
      const curUrl = versionedUrl(cur.projectSrc);
      const hasPendingDiff = cur.status === 'modified' && cur.sourceKind === 'external';
      const hasPrevArchive = Boolean(cur.previousArchiveSrc);
      const canCompare = hasPendingDiff || hasPrevArchive;
      const beforeUrl = hasPendingDiff
        ? curUrl
        : (hasPrevArchive ? `api/links/preview?id=${encodeURIComponent(cur.id)}&which=previous&t=${Date.now()}` : curUrl);
      const afterUrl = hasPendingDiff
        ? `api/links/preview?id=${encodeURIComponent(cur.id)}&which=pending&t=${Date.now()}`
        : curUrl;
      const beforeTag = hasPendingDiff ? '当前画布' : '上一版本';
      const afterTag = hasPendingDiff ? '本地新版' : '当前版本';
      const fullPath = cur.sourceKind === 'external' ? (cur.externalPath || cur.projectSrc) : (cur.localPath || cur.projectSrc);

      detailEl.innerHTML = `
        <div class="lm-preview-stage" id="lmPreviewStage">
          ${canCompare && compareMode ? `
            <img src="${esc(beforeUrl)}" alt="" />
            <img class="lm-wipe-after" id="lmWipeAfter" src="${esc(afterUrl)}" alt="" />
            <div class="lm-wipe-line" id="lmWipeLine"></div>
            <div class="lm-wipe-knob" id="lmWipeKnob">⇄</div>
            <span class="lm-wipe-tag left">${beforeTag}</span>
            <span class="lm-wipe-tag right">${afterTag}</span>
            <input type="range" class="lm-wipe-range" id="lmWipeRange" min="0" max="100" value="50" aria-label="拉杆对比新旧版本" />
          ` : `<img src="${esc(curUrl)}" alt="" />`}
        </div>

        <div class="lm-detail-bar">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            <strong style="font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(cur.displayName)}</strong>
            <span class="lm-pill ${cur.status === 'ok' ? 'ok' : (cur.status === 'modified' ? 'modified' : (cur.status === 'missing' ? 'missing' : 'subtle'))}">${esc(fmtStatusLabel(cur.status))}</span>
          </div>
          ${canCompare ? `<button type="button" class="qa-btn" id="lmToggleCompare">${compareMode ? '切换单图预览' : '开启新旧拉杆对比'}</button>` : ''}
        </div>

        <div class="lm-meta-grid">
          <div class="lm-meta-cell">
            <span class="lm-meta-k">原始像素</span>
            <span class="lm-meta-v">${cur.width && cur.height ? `${cur.width} × ${cur.height} px` : '未知'}</span>
          </div>
          <div class="lm-meta-cell">
            <span class="lm-meta-k">文件大小</span>
            <span class="lm-meta-v">${fmtBytes(cur.sizeBytes)}</span>
          </div>
          <div class="lm-meta-cell">
            <span class="lm-meta-k">印刷有效精度 (A3)</span>
            <span class="lm-meta-v ${cur.lowPpi ? 'is-warn' : ''}">${cur.effectivePpi ? `${cur.effectivePpi} PPI${cur.lowPpi ? ' (偏低)' : ''}` : '—'}</span>
          </div>
        </div>

        <div class="lm-path-box">
          <span class="lm-path-text" title="${esc(fullPath)}">${cur.sourceKind === 'external' ? '外部原路径：' : '本地路径：'}${esc(fullPath)}</span>
          <button type="button" class="qa-btn" id="lmBtnCopyPath">复制</button>
        </div>

        ${cur.aspectChanged ? `<div class="lm-pill modified" style="padding:6px 10px;border-radius:10px;">画幅比例变动较大，已保留原有裁剪与滤镜参数，建议切回页面确认构图。</div>` : ''}

        <div class="lm-btn-row">
          ${cur.status === 'modified' ? '<button type="button" class="qa-btn primary" id="lmActUpdate">立即更新</button>' : ''}
          <button type="button" class="qa-btn" id="lmActRelink">重新链接…</button>
          <button type="button" class="qa-btn" id="lmActReveal">访达定位</button>
          <button type="button" class="qa-btn" id="lmActEdit">打开原图</button>
          ${cur.sourceKind !== 'project-links' ? '<button type="button" class="qa-btn" id="lmActCollect">归集到 links/</button>' : ''}
          ${cur.sourceKind !== 'embedded' ? `<button type="button" class="qa-btn" id="lmActLock">${cur.locked ? '解除锁定' : '锁定此图'}</button>` : ''}
          ${cur.previousArchiveSrc ? '<button type="button" class="qa-btn" id="lmActRevert">还原上一版</button>' : ''}
        </div>

        <div class="lm-usages-box">
          <div style="font-size:11.5px;font-weight:600;color:var(--ui-text-2);">画布引用位置（${cur.usageCount || 0} 处）</div>
          ${(cur.usages || []).length ? cur.usages.map((u) => {
            const pNum = (u.slideIndex ?? 0) + 1;
            return `
              <div class="lm-usage-row">
                <span><strong>P${String(pNum).padStart(2, '0')}</strong> · ${esc(u.slideType)} · ${esc(u.label)}${u.effectivePpi ? ` · ${u.effectivePpi} PPI` : ''}</span>
                <button type="button" class="qa-btn" data-jump-usage="${u.slideIndex}" style="height:22px;font-size:11px;">跳转</button>
              </div>`;
          }).join('') : '<div style="font-size:11.5px;color:var(--ui-text-2);">当前未被可见页引用（仍保留在 links/ 文件夹中）</div>'}
        </div>`;

      const wipeRange = detailEl.querySelector('#lmWipeRange');
      if (wipeRange) {
        const afterImg = detailEl.querySelector('#lmWipeAfter');
        const line = detailEl.querySelector('#lmWipeLine');
        const knob = detailEl.querySelector('#lmWipeKnob');
        const syncWipe = () => {
          const pct = Number(wipeRange.value);
          afterImg.style.clipPath = `inset(0 0 0 ${pct}%)`;
          line.style.left = `${pct}%`;
          knob.style.left = `${pct}%`;
        };
        wipeRange.addEventListener('input', syncWipe);
        syncWipe();
      }
      detailEl.querySelector('#lmToggleCompare')?.addEventListener('click', () => {
        compareMode = !compareMode;
        renderModalContent();
      });
      detailEl.querySelector('#lmBtnCopyPath')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(fullPath);
          showToast?.('已复制文件路径', 1500);
        } catch (_) {
          showToast?.(fullPath, 2500);
        }
      });
      detailEl.querySelector('#lmActUpdate')?.addEventListener('click', () => handleUpdateSingle(cur));
      detailEl.querySelector('#lmActRelink')?.addEventListener('click', () => handleRelinkSingle(cur));
      detailEl.querySelector('#lmActReveal')?.addEventListener('click', () => handleRevealOrEdit(cur, 'reveal'));
      detailEl.querySelector('#lmActEdit')?.addEventListener('click', () => handleRevealOrEdit(cur, 'edit-original'));
      detailEl.querySelector('#lmActCollect')?.addEventListener('click', () => handleCollect([cur.id]));
      detailEl.querySelector('#lmActLock')?.addEventListener('click', () => handleToggleLock(cur, !cur.locked));
      detailEl.querySelector('#lmActRevert')?.addEventListener('click', () => handleRevert(cur.id, cur.projectSrc));
      detailEl.querySelectorAll('[data-jump-usage]').forEach((b) => {
        b.addEventListener('click', () => {
          close();
          goTo?.(Number(b.dataset.jumpUsage));
        });
      });
    }

    modalEl.querySelector('#lmFootStats').textContent =
      `共 ${sum.total || 0} 项 · 正常 ${sum.ok || 0} · 待更新 ${sum.modified || 0} · 缺失 ${sum.missing || 0} · 外链 ${sum.external || 0} · 项目 links/ ${sum.projectLinks || 0}`;
  }

  async function open(focusSrc = '') {
    ensureModal();
    if (focusSrc) selectedSrc = cleanSrc(focusSrc);
    modalEl.classList.add('open');
    await refresh();
    renderModalContent();
  }

  function close() {
    if (modalEl) modalEl.classList.remove('open');
  }

  function appendInspectorLinkStrip(container, slide, imgPath, rawSrc) {
    if (!container || !imgPath) return;
    const base = cleanSrc(rawSrc);
    if (!base || base.startsWith('data:')) return;
    const item = linkBySrc.get(base);
    const isLibrary = base.startsWith('library/');
    const status = item?.status || (base.startsWith('links/') ? 'ok' : 'embedded');
    const displayName = item?.displayName || base.split('/').pop() || base;
    const sourceDesc = item?.sourceKind === 'external'
      ? `外链 · ${item.externalPath}`
      : (base.startsWith('links/') ? `项目 links/ · 同名替换即自动刷新` : (isLibrary ? '公共素材库' : '旧内嵌 assets/ · 可重连或归集'));

    const strip = document.createElement('div');
    strip.className = 'lm-insp-strip';
    strip.innerHTML = `
      <div class="lm-insp-top">
        <div class="lm-insp-name" title="${esc(displayName)}">
          <span class="lm-insp-dot st-${esc(item?.sourceKind === 'embedded' && status === 'ok' ? 'embedded' : status)}"></span>
          <span>${esc(displayName)}</span>
        </div>
        <button type="button" class="qa-btn" data-ls="open" style="height:20px;padding:0 6px;font-size:10px;">链接面板</button>
      </div>
      <div class="lm-insp-sub" title="${esc(sourceDesc)}">${esc(sourceDesc)}${item?.effectivePpi ? ` · ${item.effectivePpi} PPI` : ''}</div>
      <div class="lm-insp-btns">
        ${status === 'modified' && item ? '<button type="button" class="qa-btn primary" data-ls="update">更新</button>' : ''}
        <button type="button" class="qa-btn" data-ls="link-ext" title="从本机任意文件夹链接图片并开启自动刷新">本机链接</button>
        ${!isLibrary ? '<button type="button" class="qa-btn" data-ls="relink">重连</button>' : ''}
        ${!isLibrary ? '<button type="button" class="qa-btn" data-ls="reveal">访达</button>' : ''}
        ${item && item.sourceKind !== 'embedded' ? `<button type="button" class="qa-btn" data-ls="lock">${item.locked ? '解锁' : '锁定'}</button>` : ''}
      </div>`;
    container.appendChild(strip);

    strip.querySelector('[data-ls="open"]')?.addEventListener('click', () => open(base));
    strip.querySelector('[data-ls="update"]')?.addEventListener('click', () => item && handleUpdateSingle(item));
    strip.querySelector('[data-ls="link-ext"]')?.addEventListener('click', () => pickAndLinkExternalForSlot(slide, imgPath));
    strip.querySelector('[data-ls="relink"]')?.addEventListener('click', () => handleRelinkSingle(item || base));
    strip.querySelector('[data-ls="reveal"]')?.addEventListener('click', () => handleRevealOrEdit(item || base, 'reveal'));
    strip.querySelector('[data-ls="lock"]')?.addEventListener('click', () => item && handleToggleLock(item, !item.locked));
  }

  const btnTop = document.getElementById('btnLinksManager');
  if (btnTop) btnTop.addEventListener('click', () => open());

  refresh();
  connectSse();

  return {
    open,
    close,
    refresh,
    versionedUrl,
    decorateSlideDom,
    appendInspectorLinkStrip,
    pickAndLinkExternalForSlot,
    getLinkForSrc: (src) => linkBySrc.get(cleanSrc(src)) || null,
    dispose: () => {
      disposed = true;
      clearTimeout(reconnectTimer);
      clearTimeout(toastTimer);
      try { eventSource?.close(); } catch (_) {}
    },
  };
}
