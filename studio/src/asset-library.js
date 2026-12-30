/* ==========================================================================
   统一图片资源库面板 (studio/src/asset-library.js)
   - 顶栏中岛独立入口 #btnAssetLibrary
   - 聚合：本项目 links/ 链接图、公共素材库（封面底图 / 样板图 / 植物 / Logo / 专项）、历史旧图
   - 支持一键替换当前选中图框、贴入自由图片、直达上传/本机路径链接与链接管理器
   ========================================================================== */

import { attachLensToElement } from './optical-lens.js';
import { upgradeHardwareGlassButtons } from './glass-fx.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function initAssetLibrary(hooks) {
  const {
    getLibrary,
    reloadLibrary,
    getDeck,
    applyImageToSelectedSlot,
    insertFreeImage,
    openLinksManager,
    triggerUpload,
    showToast,
  } = hooks;

  let modalEl = null;
  let activeCat = 'all';
  let searchText = '';
  let linkItems = [];

  async function fetchLinksSnapshot() {
    try {
      const r = await fetch('api/links');
      const j = await r.json();
      if (j.ok && Array.isArray(j.items)) linkItems = j.items;
    } catch (_) {}
  }

  function buildCatalog() {
    const lib = getLibrary?.() || {};
    const deck = getDeck?.() || {};
    const out = [];
    const seen = new Set();

    const push = (cat, badge, name, src, meta = '') => {
      if (!src || seen.has(src)) return;
      seen.add(src);
      out.push({ cat, badge, name: name || src.split('/').pop(), src, meta });
    };

    // 1. 本项目 links/ 链接图
    for (const it of linkItems) {
      if (it.projectSrc) {
        const badge = it.sourceKind === 'external' ? '外链' : (it.projectSrc.startsWith('links/') ? 'links/' : '项目图');
        push('links', badge, it.displayName, it.projectSrc, it.width && it.height ? `${it.width}×${it.height}` : '');
      }
    }

    // 2. 公共素材库各类
    const libGroups = [
      ['covers', '氛围底图', lib.covers],
      ['samples', '方案样图', lib.samples],
      ['plants', '植物苗木', lib.plants],
      ['logos', '品牌徽标', lib.logos],
      ['materials', '铺装材质', lib.materials],
      ['special', '专项图库', lib.special],
    ];
    for (const [cat, badge, arr] of libGroups) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        const src = typeof item === 'string' ? item : item?.src;
        const name = typeof item === 'string' ? item.split('/').pop() : (item?.name || item?.label || src?.split('/').pop());
        push(cat, badge, name, src);
      }
    }

    // 3. 历史旧图
    for (const h of deck?.history?.images || []) {
      if (h?.src) push('history', '历史旧图', h.label || h.src.split('/').pop(), h.src);
    }

    return out;
  }

  function ensureModal() {
    if (modalEl) return modalEl;
    modalEl = document.createElement('div');
    modalEl.id = 'assetLibraryModal';
    modalEl.className = 'modal-backdrop';
    modalEl.innerHTML = `
      <div class="modal-box al-modal-box" role="dialog" aria-modal="true" aria-label="图片资源库">
        <div class="al-head">
          <div class="al-head-left">
            <h3 class="al-title">图片资源库</h3>
            <span class="al-sub">项目 links/ 链接图 · 公司公共素材库 · 历史留痕旧图</span>
          </div>
          <div class="al-head-right">
            <button type="button" class="qa-btn" id="alBtnUpload">上传图片到 links/</button>
            <button type="button" class="qa-btn" id="alBtnOpenLinks">管理链接与热更新</button>
            <button type="button" class="qa-btn icon-pill" id="alBtnClose" title="关闭 (Esc)">✕</button>
          </div>
        </div>

        <div class="al-toolbar">
          <div class="al-cats" id="alCatRow"></div>
          <div class="al-tools-right">
            <input id="alSearchInp" class="al-search" type="search" placeholder="搜索图片名称或分类…" />
            <button type="button" class="qa-btn" id="alBtnRefresh">刷新扫描</button>
          </div>
        </div>

        <div class="al-grid-wrap">
          <div class="al-grid" id="alGrid"></div>
        </div>

        <div class="al-foot">
          <span id="alFootStats">加载资源库…</span>
          <span>提示：「套用当前槽位」保留原裁剪与滤镜；「贴入画布」以独立自由图片图层插入</span>
        </div>
      </div>`;
    document.body.appendChild(modalEl);

    const box = modalEl.querySelector('.modal-box');
    attachLensToElement(box);
    upgradeHardwareGlassButtons(box);

    modalEl.addEventListener('click', (e) => { if (e.target === modalEl) close(); });
    modalEl.querySelector('#alBtnClose').addEventListener('click', close);
    modalEl.querySelector('#alSearchInp').addEventListener('input', (e) => {
      searchText = e.target.value.trim().toLowerCase();
      render();
    });
    modalEl.querySelector('#alBtnRefresh').addEventListener('click', async () => {
      await Promise.all([reloadLibrary?.(), fetchLinksSnapshot()]);
      render();
      showToast?.('已重新扫描本地素材库与项目 links/', 1800);
    });
    modalEl.querySelector('#alBtnUpload').addEventListener('click', () => {
      close();
      triggerUpload?.();
    });
    modalEl.querySelector('#alBtnOpenLinks').addEventListener('click', () => {
      close();
      openLinksManager?.();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalEl && modalEl.classList.contains('open')) close();
    });

    return modalEl;
  }

  function render() {
    if (!modalEl) return;
    const all = buildCatalog();
    const countOf = (k) => (k === 'all' ? all.length : all.filter((x) => x.cat === k).length);

    const cats = [
      ['all', '全部'],
      ['links', '项目 links/'],
      ['covers', '氛围底图'],
      ['samples', '方案样图'],
      ['plants', '植物苗木'],
      ['logos', '品牌徽标'],
      ['history', '历史旧图'],
    ].filter(([k]) => k === 'all' || k === 'links' || countOf(k) > 0);

    const catRow = modalEl.querySelector('#alCatRow');
    catRow.innerHTML = cats.map(([k, lbl]) =>
      `<button type="button" class="al-chip ${activeCat === k ? 'active' : ''}" data-al-cat="${k}">${lbl}<span class="al-cnt">${countOf(k)}</span></button>`
    ).join('');
    catRow.querySelectorAll('.al-chip').forEach((b) => {
      b.addEventListener('click', () => {
        activeCat = b.dataset.alCat;
        render();
      });
    });

    const filtered = all.filter((it) => {
      if (activeCat !== 'all' && it.cat !== activeCat) return false;
      if (searchText && !`${it.name} ${it.badge} ${it.src}`.toLowerCase().includes(searchText)) return false;
      return true;
    });

    const grid = modalEl.querySelector('#alGrid');
    if (!filtered.length) {
      grid.innerHTML = `<div class="al-empty" style="grid-column:1/-1;">当前分类下暂无图片素材。<br/>点击右上角「上传图片到 links/」或拖图到画布即可快速收录。</div>`;
    } else {
      grid.innerHTML = filtered.map((it) => `
        <div class="al-card mc-glow-card" data-src="${esc(it.src)}">
          <div class="al-thumb">
            <img src="${esc(it.src)}" alt="" loading="lazy" />
            <span class="al-badge">${esc(it.badge)}</span>
          </div>
          <div class="al-card-name" title="${esc(it.name)}">${esc(it.name)}</div>
          <div class="al-card-acts">
            <button type="button" class="qa-btn primary" data-al-act="apply">套用槽位</button>
            <button type="button" class="qa-btn" data-al-act="insert">贴入画布</button>
          </div>
        </div>`).join('');

      grid.querySelectorAll('.al-card').forEach((card) => {
        const src = card.dataset.src;
        card.querySelector('[data-al-act="apply"]').addEventListener('click', () => {
          const ok = applyImageToSelectedSlot?.(src);
          if (ok) close();
        });
        card.querySelector('[data-al-act="insert"]').addEventListener('click', () => {
          insertFreeImage?.(src);
          close();
        });
      });
    }

    modalEl.querySelector('#alFootStats').textContent = `当前显示 ${filtered.length} / 共 ${all.length} 张可用图片`;
  }

  async function open(defaultCat = '') {
    ensureModal();
    if (defaultCat) activeCat = defaultCat;
    modalEl.classList.add('open');
    await fetchLinksSnapshot();
    render();
  }

  function close() {
    if (modalEl) modalEl.classList.remove('open');
  }

  document.getElementById('btnAssetLibrary')?.addEventListener('click', () => open());

  return { open, close, render };
}
