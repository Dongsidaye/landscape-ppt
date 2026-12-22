/* ==========================================================================
   Apple Liquid Glass 光学交互与真实阻尼弹簧物理引擎 v2 (studio/src/glass-fx.js)
   融合 bilalgursen/liquid-glass 核心物理机制 + 零依赖原生 DOM 兼容：
   1. 解析二阶阻尼弹簧引擎 stepSpring(s, target, omega, zeta, dt)（静息零帧耗）
   2. 液滴透镜滑块 (Liquid Lens RangeSlider)：静息瓷白磨砂胶囊 → 按住拖动瞬间化为
      清澈高折光液滴透镜 + 速度驱动水平拉伸/纵向压扁形变 (Squash & Stretch)
   3. 按钮按压液滴吸附微拉 (Liquid Pointer Pull) + 异相弹性果冻回弹 (HOVER_X/Y)
   4. 指针追踪镜面反射高光 (--gx, --gy) + 分段滑动玻璃指示器 + 双层硬件主按钮
   5. 原生复选框自动升级为按压化镜透光拨片开关 (Morphing Tactile Switch)
   ========================================================================== */

/** 解析二阶阻尼弹簧（来自 bilalgursen/liquid-glass physics.ts） */
export function stepSpring(s, target, omega, zeta, dt) {
  const d = s.x - target;
  if (zeta > 0.9995) {
    const b = s.v + omega * d;
    const e = Math.exp(-omega * dt);
    s.x = target + (d + b * dt) * e;
    s.v = (s.v - omega * b * dt) * e;
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const b = (s.v + zeta * omega * d) / wd;
    const e = Math.exp(-zeta * omega * dt);
    const cos = Math.cos(wd * dt);
    const sin = Math.sin(wd * dt);
    const x = (d * cos + b * sin) * e;
    s.x = target + x;
    s.v = e * wd * (b * cos - d * sin) - zeta * omega * x;
  }
  const settled = Math.abs(s.x - target) < 5e-4 * Math.max(1, Math.abs(target)) && Math.abs(s.v) < 0.005;
  if (settled) {
    s.x = target;
    s.v = 0;
  }
  return !settled;
}

const PRESS_SPRING = { omega: 16, zeta: 0.58 };
const SLIDE_SPRING = { omega: 28, zeta: 0.92 };
const PULL_SPRING_X = { omega: 17, zeta: 0.44 };
const PULL_SPRING_Y = { omega: 13, zeta: 0.38 };

const SHEEN_SELECTOR = [
  '.fm-asset-card', '.fm-slot-row', '.aig-chip', '.aig-cand', '.rv-item', '.dh-card', '.hub-proj-card', '.hub-cherry-card', '.hub-loc-opt',
  '.qa-capsule',
  '.qa-btn',
  '.lg-select-trigger',
  '.insp-chip',
  '.zoom-btn',
  '.ai-icon-btn',
  '.ai-send-btn',
  '.ai-dock-bar',
  '.insp-section',
  '.arch-card',
  '.imp-card',
  '.ov-card',
  '.snap-row',
  '.pf-item',
].join(',');

/**
 * 1. 全局轻量指针镜面光追（仅更新悬停目标的局部 CSS 变量，零重排）
 */
function initPointerSpecularTracking() {
  let activeEl = null;
  let rafId = 0;
  let lastX = 0;
  let lastY = 0;

  const flush = () => {
    rafId = 0;
    if (!activeEl) return;
    const rect = activeEl.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const rx = ((lastX - rect.left) / rect.width) * 100;
    const ry = ((lastY - rect.top) / rect.height) * 100;
    activeEl.style.setProperty('--gx', `${rx.toFixed(1)}%`);
    activeEl.style.setProperty('--gy', `${ry.toFixed(1)}%`);
  };

  document.addEventListener('pointermove', (e) => {
    const target = e.target?.closest?.(SHEEN_SELECTOR) || null;
    if (activeEl && activeEl !== target) activeEl.classList.remove('is-lit');
    activeEl = target;
    if (!activeEl) return;
    activeEl.classList.add('is-lit');
    lastX = e.clientX;
    lastY = e.clientY;
    if (!rafId) rafId = requestAnimationFrame(flush);
  }, { passive: true });

  document.addEventListener('pointerleave', () => {
    if (activeEl) {
      activeEl.classList.remove('is-lit');
      activeEl = null;
    }
  });
}

/**
 * 1b. 液滴按钮按压微拉与异相弹性回弹（融合 bilalgursen/liquid-glass PULL & HOVER_X/Y）
 *     仅作用于顶栏与主按钮，位移上限 ±3.2px，静息零帧耗！
 */
function initLiquidButtonPull() {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  if (reduced) return;

  const PULL_SEL = '.qa-btn.primary, .ai-send-btn, .qa-btn.icon-pill';
  let heldBtn = null;
  let originX = 0;
  let originY = 0;
  let tx = 0;
  let ty = 0;
  const sx = { x: 0, v: 0 };
  const sy = { x: 0, v: 0 };
  let pullRaf = 0;
  let lastTs = 0;

  const tick = (now) => {
    pullRaf = 0;
    const dt = lastTs ? Math.min(0.04, Math.max(0.001, (now - lastTs) / 1000)) : 0.016;
    lastTs = now;
    const mx = stepSpring(sx, tx, PULL_SPRING_X.omega, PULL_SPRING_X.zeta, dt);
    const my = stepSpring(sy, ty, PULL_SPRING_Y.omega, PULL_SPRING_Y.zeta, dt);
    if (heldBtn && heldBtn.isConnected) {
      if (Math.abs(sx.x) < 0.03 && Math.abs(sy.x) < 0.03 && tx === 0 && ty === 0) {
        heldBtn.style.removeProperty('--pull-x');
        heldBtn.style.removeProperty('--pull-y');
        heldBtn.classList.remove('is-pulling');
      } else {
        heldBtn.style.setProperty('--pull-x', `${sx.x.toFixed(2)}px`);
        heldBtn.style.setProperty('--pull-y', `${sy.x.toFixed(2)}px`);
      }
    }
    if (mx || my) {
      pullRaf = requestAnimationFrame(tick);
    } else {
      lastTs = 0;
      if (tx === 0 && ty === 0) heldBtn = null;
    }
  };

  document.addEventListener('pointerdown', (e) => {
    const btn = e.target?.closest?.(PULL_SEL);
    if (!btn || btn.disabled) return;
    if (heldBtn && heldBtn !== btn) {
      heldBtn.style.removeProperty('--pull-x');
      heldBtn.style.removeProperty('--pull-y');
      heldBtn.classList.remove('is-pulling');
    }
    heldBtn = btn;
    heldBtn.classList.add('is-pulling');
    originX = e.clientX;
    originY = e.clientY;
    tx = 0;
    ty = 0;
  }, { passive: true });

  document.addEventListener('pointermove', (e) => {
    if (!heldBtn) return;
    const dx = e.clientX - originX;
    const dy = e.clientY - originY;
    tx = Math.max(-3.5, Math.min(3.5, dx * 0.14));
    ty = Math.max(-3.5, Math.min(3.5, dy * 0.14));
    if (!pullRaf) pullRaf = requestAnimationFrame(tick);
  }, { passive: true });

  const release = () => {
    if (!heldBtn) return;
    tx = 0;
    ty = 0;
    if (!pullRaf) pullRaf = requestAnimationFrame(tick);
  };
  window.addEventListener('pointerup', release, { passive: true });
  window.addEventListener('pointercancel', release, { passive: true });
}

/**
 * 2. 液态玻璃滑动指示器 (Spring Sliding Pill)
 */
export function syncGlassGlider(container) {
  if (!container) return;
  const active = container.querySelector('.modal-tab.active, .insp-chip.active, .qa-btn.active');
  let glider = container.querySelector(':scope > .lg-glider');
  if (!active) {
    if (glider) glider.style.opacity = '0';
    return;
  }
  if (!glider) {
    glider = document.createElement('span');
    glider.className = 'lg-glider';
    glider.setAttribute('aria-hidden', 'true');
    container.prepend(glider);
  }
  const w = active.offsetWidth;
  const h = active.offsetHeight;
  if (w < 10 || h < 10) return;
  glider.style.opacity = '1';
  glider.style.width = `${w}px`;
  glider.style.height = `${h}px`;
  glider.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
}

export function syncAllGlassGliders(root = document) {
  root.querySelectorAll('.modal-tabs, .lg-segmented').forEach((el) => {
    requestAnimationFrame(() => syncGlassGlider(el));
  });
}

/**
 * 3. 自动将所有 <input type="checkbox"> 装饰为「按压化镜透光拨片开关」
 */
export function upgradeTactileSwitches(root = document) {
  root.querySelectorAll('input[type="checkbox"]:not(.lg-switch-input)').forEach((cb) => {
    cb.classList.add('lg-switch-input');
    const lbl = cb.closest('label');
    if (lbl) lbl.classList.add('lg-switch-row');
  });
}

/**
 * 3a. 自动将所有 <input type="range"> 升级为「液滴透镜滑块」
 *     (复刻 bilalgursen/liquid-glass RangeSlider：静息瓷白磨砂胶囊 → 拖动瞬间化为清澈透镜 + 速度挤压拉伸)
 *     100% 保留原生 <input type="range"> DOM ID、value 与 input/change 事件！
 */
export function upgradeLiquidSliders(root = document) {
  const inputs = [];
  if (root.matches?.('input[type="range"]:not(.lg-slider-upgraded)')) inputs.push(root);
  if (root.querySelectorAll) {
    root.querySelectorAll('input[type="range"]:not(.lg-slider-upgraded)').forEach((el) => inputs.push(el));
  }
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  inputs.forEach((inp) => {
    if (!inp.parentNode || inp.closest('.lg-slider-wrap')) return;
    inp.classList.add('lg-slider-upgraded');

    const wrap = document.createElement('div');
    wrap.className = 'lg-slider-wrap';
    inp.parentNode.insertBefore(wrap, inp);

    const track = document.createElement('div');
    track.className = 'lg-slider-track';
    const fill = document.createElement('div');
    fill.className = 'lg-slider-fill';
    track.appendChild(fill);

    const lens = document.createElement('div');
    lens.className = 'lg-slider-lens';
    lens.setAttribute('aria-hidden', 'true');

    wrap.appendChild(track);
    wrap.appendChild(lens);
    wrap.appendChild(inp);

    const getFrac = () => {
      const min = Number(inp.min === '' ? 0 : inp.min);
      const max = Number(inp.max === '' ? 100 : inp.max);
      const val = Number(inp.value || 0);
      return max > min ? Math.max(0, Math.min(1, (val - min) / (max - min))) : 0;
    };

    const sVal = { x: getFrac(), v: 0 };
    const sPress = { x: 0, v: 0 };
    let stretch = 0;
    let isHeld = false;
    let raf = 0;
    let prevTs = 0;

    const applyVisual = () => {
      const f = Math.max(0, Math.min(1, sVal.x));
      const p = Math.max(-0.08, Math.min(1.15, sPress.x));
      const pc = Math.max(0, Math.min(1, p));
      fill.style.width = `${(f * 100).toFixed(2)}%`;

      // 速度驱动果冻拉伸 + 按压放大为清澈液滴透镜
      const sx = (1 + 0.34 * p) * (1 + Math.abs(stretch));
      const sy = (1 + 0.22 * p) * (1 - Math.abs(stretch) * 0.45);
      lens.style.left = `calc(${(f * 100).toFixed(2)}% + ${(10 - f * 20).toFixed(1)}px)`;
      lens.style.transform = `translate3d(-50%, -50%, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
      lens.style.setProperty('--lens-clear', pc.toFixed(3));
      lens.classList.toggle('is-active-lens', pc > 0.08);
    };

    const tick = (now) => {
      raf = 0;
      const targetF = getFrac();
      const targetP = isHeld ? 1 : 0;
      if (reduced) {
        sVal.x = targetF; sVal.v = 0;
        sPress.x = targetP; sPress.v = 0;
        stretch = 0;
        applyVisual();
        return;
      }
      const dt = prevTs ? Math.min(0.04, Math.max(0.001, (now - prevTs) / 1000)) : 0.016;
      prevTs = now;
      const mVal = stepSpring(sVal, targetF, SLIDE_SPRING.omega, SLIDE_SPRING.zeta, dt);
      const mPress = stepSpring(sPress, targetP, PRESS_SPRING.omega, PRESS_SPRING.zeta, dt);
      const targetStretch = Math.max(-0.14, Math.min(0.14, sVal.v * 0.045));
      stretch += (targetStretch - stretch) * Math.min(1, dt * 18);
      applyVisual();
      if (mVal || mPress || Math.abs(stretch) > 0.002) {
        raf = requestAnimationFrame(tick);
      } else {
        prevTs = 0;
      }
    };

    const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };

    inp.addEventListener('pointerdown', () => {
      isHeld = true;
      window.addEventListener('pointerup', endHold, { passive: true });
      window.addEventListener('pointercancel', endHold, { passive: true });
      wake();
    }, { passive: true });
    inp.addEventListener('input', wake);
    inp.addEventListener('change', wake);
    const endHold = () => {
      window.removeEventListener('pointerup', endHold);
      window.removeEventListener('pointercancel', endHold);
      if (isHeld) { isHeld = false; wake(); }
    };

    // 拦截外部 JS 编程式修改 slider.value（如刷新默认设置时同步轨道与液滴位置）
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (desc && desc.set && !inp._lgSliderHooked) {
      inp._lgSliderHooked = true;
      Object.defineProperty(inp, 'value', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) {
          desc.set.call(this, v);
          sVal.x = getFrac();
          sVal.v = 0;
          applyVisual();
        },
      });
    }
    applyVisual();
  });
}

/**
 * 3b. 自动将所有主按钮 (.qa-btn.primary / .ai-send-btn) 升级为「双层物理硬件玻璃结构」
 */
export function upgradeHardwareGlassButtons(root = document) {
  const candidates = [];
  if (root.matches?.('.qa-btn.primary, .ai-send-btn')) candidates.push(root);
  if (root.querySelectorAll) {
    root.querySelectorAll('.qa-btn.primary, .ai-send-btn').forEach((b) => candidates.push(b));
  }
  candidates.forEach((btn) => {
    if (btn.querySelector(':scope > .lg-hw-base')) return;
    btn.classList.add('lg-hw-btn');
    const base = document.createElement('span');
    base.className = 'lg-hw-base';
    base.setAttribute('aria-hidden', 'true');
    const glow = document.createElement('span');
    glow.className = 'lg-hw-glow';
    base.appendChild(glow);

    const cap = document.createElement('span');
    cap.className = 'lg-hw-glass-cap';
    cap.setAttribute('aria-hidden', 'true');

    btn.prepend(cap);
    btn.prepend(base);
  });
}

/**
 * 4. 点击微涟漪物理反馈
 */
function initLiquidPressRipple() {
  document.addEventListener('pointerdown', (e) => {
    const btn = e.target?.closest?.('.qa-btn.primary, .ai-send-btn, .ai-icon-btn.spark');
    if (!btn || btn.disabled) return;
    const rect = btn.getBoundingClientRect();
    const wave = document.createElement('span');
    wave.className = 'lg-press-wave';
    wave.style.left = `${e.clientX - rect.left}px`;
    wave.style.top = `${e.clientY - rect.top}px`;
    btn.appendChild(wave);
    setTimeout(() => wave.remove(), 560);
  }, { passive: true });
}

/**
 * 5. 初始化 MutationObserver 自动覆盖动态渲染的控件
 */
export function initGlassEffects() {
  initPointerSpecularTracking();
  initLiquidButtonPull();
  initLiquidPressRipple();
  upgradeTactileSwitches(document);
  upgradeLiquidSliders(document);
  upgradeHardwareGlassButtons(document);
  syncAllGlassGliders(document);

  document.addEventListener('click', (e) => {
    const seg = e.target?.closest?.('.modal-tabs, .lg-segmented');
    if (seg) requestAnimationFrame(() => syncGlassGlider(seg));
  });

  const obs = new MutationObserver((muts) => {
    let needGlider = false;
    for (const m of muts) {
      if (m.type === 'childList' && m.addedNodes.length) {
        if (m.target?.nodeType === 1 && m.target.matches?.('.qa-btn.primary, .ai-send-btn')) {
          upgradeHardwareGlassButtons(m.target);
        }
        m.addedNodes.forEach((n) => {
          if (n.nodeType === 1) {
            upgradeTactileSwitches(n);
            upgradeLiquidSliders(n);
            upgradeHardwareGlassButtons(n);
          }
        });
        needGlider = true;
      } else if (m.type === 'attributes' && m.attributeName === 'class') {
        if (m.target?.matches?.('.qa-btn.primary, .ai-send-btn')) {
          upgradeHardwareGlassButtons(m.target);
        }
        if (m.target?.classList?.contains('open') || m.target?.classList?.contains('active')) {
          needGlider = true;
        }
      }
    }
    if (needGlider) syncAllGlassGliders(document);
  });

  obs.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
  });

  window.addEventListener('resize', () => syncAllGlassGliders(document));
}
