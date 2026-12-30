/* ==========================================================================
   Universal Liquid Glass Select Popover (studio/src/glass-select.js)
   - 自动接管全站所有原生 <select>（顶栏、属性台、缩放条、AI配置、导入弹窗），
     彻底消灭 Windows 原生蓝底直角下拉框。
   - 严格保持原 <select> DOM ID、value、options 与 change 事件 100% 兼容！
   - 弹出动效复刻参考视频 (Ethereal_Interfaces)：锚定触发按钮原点弹性展开、
     高斯模糊光学溶解显现、选项微阶梯浮入、严格同心圆角 (R=20 -> padding=6 -> item=14)。
   ========================================================================== */

import { iconHtml } from './icons.js';
import { attachLensToElement } from './optical-lens.js';

const selectMap = new WeakMap();
let activeMenu = null;
let activeSelect = null;
let activeTrigger = null;

function ensureMenuPortal() {
  if (activeMenu) return activeMenu;
  const menu = document.createElement('div');
  menu.id = 'lgSelectPortal';
  menu.className = 'lg-select-menu';
  menu.setAttribute('role', 'listbox');
  document.body.appendChild(menu);
  activeMenu = menu;
  return menu;
}

export function closeGlassSelectMenu() {
  if (!activeMenu) return;
  activeMenu.classList.remove('open');
  if (activeTrigger) {
    activeTrigger.classList.remove('is-open');
    activeTrigger.setAttribute('aria-expanded', 'false');
  }
  activeSelect = null;
  activeTrigger = null;
}

function syncTriggerDisplay(selectEl) {
  const entry = selectMap.get(selectEl);
  if (!entry) return;
  const { trigger, labelEl } = entry;
  const opt = selectEl.options[selectEl.selectedIndex] || selectEl.options[0];
  labelEl.textContent = opt ? opt.textContent : '';
  trigger.disabled = !!selectEl.disabled;
  trigger.title = selectEl.title || '';
}

function openGlassSelectMenu(selectEl, trigger) {
  if (selectEl.disabled) return;
  if (activeSelect === selectEl && activeMenu?.classList.contains('open')) {
    closeGlassSelectMenu();
    return;
  }
  closeGlassSelectMenu();

  const menu = ensureMenuPortal();
  activeSelect = selectEl;
  activeTrigger = trigger;
  trigger.classList.add('is-open');
  trigger.setAttribute('aria-expanded', 'true');

  // 构建选项列表（仅保留非透镜结构层，由 attachLensToElement 挂载玻璃层）
  menu.querySelectorAll('.lg-select-list').forEach((n) => n.remove());
  const list = document.createElement('div');
  list.className = 'lg-select-list';

  const opts = Array.from(selectEl.options);
  opts.forEach((opt, idx) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `lg-select-opt${opt.value === selectEl.value ? ' selected' : ''}`;
    item.style.setProperty('--i', String(Math.min(idx, 8)));
    item.dataset.val = opt.value;
    const txtSpan = document.createElement('span');
    txtSpan.className = 'lg-select-opt-txt';
    txtSpan.textContent = opt.textContent;
    const chkSpan = document.createElement('span');
    chkSpan.className = 'lg-select-opt-chk';
    if (opt.value === selectEl.value) chkSpan.innerHTML = iconHtml('check', 'sm');
    item.append(txtSpan, chkSpan);
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      const changed = selectEl.value !== opt.value;
      selectEl.value = opt.value;
      syncTriggerDisplay(selectEl);
      closeGlassSelectMenu();
      if (changed) {
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    list.appendChild(item);
  });
  menu.appendChild(list);

  // 智能锚点定位（自动判断向下或向上弹出，绝不溢出视口）
  const tRect = trigger.getBoundingClientRect();
  const estWidth = Math.max(tRect.width, selectEl.classList.contains('zoom-select') ? 118 : 176);
  const estHeight = Math.min(310, opts.length * 36 + 14);
  const spaceBelow = window.innerHeight - tRect.bottom - 12;
  const openUp = spaceBelow < estHeight && tRect.top > spaceBelow;

  let left = tRect.left;
  if (left + estWidth > window.innerWidth - 12) {
    left = Math.max(12, window.innerWidth - estWidth - 12);
  }
  menu.style.minWidth = `${Math.round(estWidth)}px`;
  menu.style.maxWidth = `${Math.min(320, window.innerWidth - 24)}px`;
  menu.style.left = `${Math.round(left)}px`;

  if (openUp) {
    menu.style.top = 'auto';
    menu.style.bottom = `${Math.round(window.innerHeight - tRect.top + 8)}px`;
    menu.dataset.dir = 'up';
  } else {
    menu.style.bottom = 'auto';
    menu.style.top = `${Math.round(tRect.bottom + 8)}px`;
    menu.dataset.dir = 'down';
  }

  // 触发帧弹性光学溶解入场 + 同步实时斯涅尔折射透镜坐标
  menu.classList.remove('open');
  void menu.offsetWidth;
  menu.classList.add('open');
  requestAnimationFrame(() => {
    attachLensToElement(menu, { scale: 28, blur: 2.2, bevel: 14, dispersion: 5.0 });
  });
}

function enhanceSingleSelect(selectEl) {
  if (!selectEl || selectMap.has(selectEl) || selectEl.dataset.nativeSelect === 'true') return;

  const isTopBar = !!selectEl.closest('.qa-toolbar');
  const isZoom = selectEl.classList.contains('zoom-select');
  const isModal = !!selectEl.closest('.modal-toolbar');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = `lg-select-trigger${isTopBar ? ' in-toolbar' : ''}${isZoom ? ' in-zoom' : ''}${isModal ? ' in-modal' : ''}`;
  if (selectEl.id) trigger.dataset.forSelect = selectEl.id;
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const labelEl = document.createElement('span');
  labelEl.className = 'lg-select-label';
  const arrowEl = document.createElement('span');
  arrowEl.className = 'lg-select-chevron';
  arrowEl.innerHTML = iconHtml('chevDown', 'sm');
  trigger.appendChild(labelEl);
  trigger.appendChild(arrowEl);

  selectEl.classList.add('lg-native-select-hidden');
  selectEl.insertAdjacentElement('afterend', trigger);

  selectMap.set(selectEl, { trigger, labelEl });
  syncTriggerDisplay(selectEl);

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    openGlassSelectMenu(selectEl, trigger);
  });

  // 监听外部 JS 修改 select.value 或重新填充 options
  selectEl.addEventListener('change', () => syncTriggerDisplay(selectEl));
  const optObs = new MutationObserver(() => syncTriggerDisplay(selectEl));
  optObs.observe(selectEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });

  // 拦截编程式 select.value = '...' 赋值，保持触发器文字时刻 100% 同步
  const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  if (desc && desc.set && !selectEl._lgValueHooked) {
    selectEl._lgValueHooked = true;
    Object.defineProperty(selectEl, 'value', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) {
        desc.set.call(this, v);
        syncTriggerDisplay(this);
      },
    });
  }
}

export function upgradeAllGlassSelects(root = document) {
  root.querySelectorAll('select:not(.lg-native-select-hidden)').forEach(enhanceSingleSelect);
}

export function initGlassSelects() {
  upgradeAllGlassSelects(document);

  document.addEventListener('click', (e) => {
    if (!activeMenu?.classList.contains('open')) return;
    if (e.target.closest('#lgSelectPortal, .lg-select-trigger')) return;
    closeGlassSelectMenu();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeMenu?.classList.contains('open')) {
      closeGlassSelectMenu();
    }
  });

  window.addEventListener('resize', closeGlassSelectMenu);
  document.addEventListener('scroll', (e) => {
    if (activeMenu?.classList.contains('open') && !activeMenu.contains(e.target)) {
      closeGlassSelectMenu();
    }
  }, true);

  const domObs = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList' && m.addedNodes.length) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType === 1) {
            if (n.tagName === 'SELECT') enhanceSingleSelect(n);
            else upgradeAllGlassSelects(n);
          }
        });
      }
    }
  });
  domObs.observe(document.body, { childList: true, subtree: true });
}
