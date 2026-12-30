/* ==========================================================================
   Landscape PPT Studio — 精密 SF 风格线性矢量图标库 & 纯净中性光学品牌 Logo
   - 统一 24x24 光学网格、1.55px 圆头描边 (round cap / round join)
   - 去土味纯中性单色光学质感，自动适配黑夜模式与白天模式 (currentColor)
   ========================================================================== */

const S = (inner, vb = '0 0 24 24', cls = 'lg-ico') =>
  `<svg class="${cls}" viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

/**
 * 高定建筑景观光学棱镜品牌徽标（双层黄金比例叠台 + 建筑透视线 + 折射微光，自适应昼夜模式）
 */
export const STUDIO_BRAND_LOGO = `
<svg class="brand-emblem-svg" viewBox="0 0 36 36" fill="none" aria-hidden="true">
  <defs>
    <linearGradient id="lgPrismBg" x1="4" y1="3" x2="32" y2="33" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#A855F7" stop-opacity="0.22"/>
      <stop offset="50%" stop-color="#38BDF8" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="currentColor" stop-opacity="0.06"/>
    </linearGradient>
    <linearGradient id="lgPrismRim" x1="4" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#C084FC" stop-opacity="0.82"/>
      <stop offset="48%" stop-color="currentColor" stop-opacity="0.26"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0.65"/>
    </linearGradient>
    <linearGradient id="lgArchAccent" x1="8" y1="10" x2="28" y2="28" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#A855F7"/>
      <stop offset="55%" stop-color="#EC4899"/>
      <stop offset="100%" stop-color="#38BDF8"/>
    </linearGradient>
  </defs>
  <!-- 连续曲率光学玻璃底座 -->
  <rect x="2" y="2" width="32" height="32" rx="10.5" fill="url(#lgPrismBg)" stroke="url(#lgPrismRim)" stroke-width="1.2"/>
  <!-- 顶部极细折射高光弦 -->
  <path d="M9.5 5.4H26.5" stroke="currentColor" stroke-opacity="0.34" stroke-width="0.9" stroke-linecap="round"/>
  <!-- 建筑等轴测几何叠台（Landscape Terrace Architecture） -->
  <path d="M18 8.2L27.6 13.7L18 19.2L8.4 13.7L18 8.2Z" fill="url(#lgArchAccent)" fill-opacity="0.24" stroke="url(#lgArchAccent)" stroke-width="1.35" stroke-linejoin="round"/>
  <!-- 中层景墙折线 -->
  <path d="M8.8 18.8L18 24.1L27.2 18.8" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- 底层水岸基准线 -->
  <path d="M11.6 23.9L18 27.6L24.4 23.9" stroke="currentColor" stroke-opacity="0.58" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- 右上星芒焦点 -->
  <circle cx="18" cy="13.7" r="1.45" fill="url(#lgArchAccent)"/>
</svg>`;

export const ICONS = {
  undo: S(`<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>`),
  redo: S(`<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>`),
  chevLeft: S(`<path d="M14.5 6.5L9 12l5.5 5.5"/>`),
  chevRight: S(`<path d="M9.5 6.5L15 12l-5.5 5.5"/>`),
  chevDown: S(`<path d="M6.5 9.5L12 15l5.5-5.5"/>`),
  chevUp: S(`<path d="M6.5 14.5L12 9l5.5 5.5"/>`),
  sun: S(`<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.2M12 19v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.8 12H5M19 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>`),
  moon: S(`<path d="M20.2 14.8A8.2 8.2 0 1 1 9.2 3.8a6.6 6.6 0 0 0 11 11z"/>`),
  wallpaper: S(`<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="9.5" r="1.4"/><path d="M4.5 16.5l4.4-4.2 3.2 3 2.5-2.3 4.9 4.2"/>`),
  annotate: S(`<path d="M16.86 3.49a2.1 2.1 0 0 1 2.97 2.97L8.4 17.9l-4.4 1.1 1.1-4.4L16.86 3.49z"/><path d="M14.5 5.85l3.65 3.65"/>`),
  importFolder: S(`<path d="M3 18V6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M12 9v8m-3-3 3 3 3-3"/>`),
  importPptx: S(`<path d="M12 3v11"/><path d="M8 10l4 4 4-4"/><path d="M4.5 15.5v2.2A2.3 2.3 0 0 0 6.8 20h10.4a2.3 2.3 0 0 0 2.3-2.3v-2.2"/>`),
  snapshots: S(`<circle cx="12" cy="12" r="8.25"/><path d="M12 7.5v4.8l3.2 1.9"/><path d="M4.6 7.4L3.8 4.6l2.8.8"/>`),
  preflight: S(`<path d="M12 3.2l7.2 2.9v5.4c0 4.6-3.1 8-7.2 9.3-4.1-1.3-7.2-4.7-7.2-9.3V6.1L12 3.2z"/><path d="M8.8 12.2l2.2 2.2 4.4-4.6"/>`),
  sidebarLeft: S(`<rect x="3.5" y="4.5" width="17" height="15" rx="3.2"/><path d="M9.2 4.5v15"/>`),
  sidebarRight: S(`<rect x="3.5" y="4.5" width="17" height="15" rx="3.2"/><path d="M14.8 4.5v15"/>`),
  guides: S(`<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M9 4v16M15 4v16M4 9h16M4 15h16" stroke-opacity="0.65"/>`),
  immersive: S(`<path d="M8.5 4.5H5.8A1.3 1.3 0 0 0 4.5 5.8v2.7"/><path d="M15.5 4.5h2.7a1.3 1.3 0 0 1 1.3 1.3v2.7"/><path d="M19.5 15.5v2.7a1.3 1.3 0 0 1-1.3 1.3h-2.7"/><path d="M4.5 15.5v2.7a1.3 1.3 0 0 0 1.3 1.3h2.7"/>`),
  play: S(`<polygon points="6.5 4.8 19.2 12 6.5 19.2 6.5 4.8" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>`),
  globe: S(`<circle cx="12" cy="12" r="8.5"/><path d="M3.8 12h16.4"/><path d="M12 3.5a12.5 12.5 0 0 1 0 17"/><path d="M12 3.5a12.5 12.5 0 0 0 0 17"/>`),
  exportDoc: S(`<path d="M12 15V4"/><path d="M8.2 7.8L12 4l3.8 3.8"/><path d="M4.5 15.5v2.2A2.3 2.3 0 0 0 6.8 20h10.4a2.3 2.3 0 0 0 2.3-2.3v-2.2"/>`),
  plus: S(`<path d="M12 5.2v13.6M5.2 12h13.6"/>`),
  minus: S(`<path d="M5.5 12h13"/>`),
  close: S(`<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>`),
  layers: S(`<rect x="4.5" y="6.5" width="12" height="12" rx="2.4"/><path d="M8.5 6.5V5.3A1.8 1.8 0 0 1 10.3 3.5h8.4a1.8 1.8 0 0 1 1.8 1.8v8.4a1.8 1.8 0 0 1-1.8 1.8h-1.2"/>`),
  batchImg: S(`<rect x="3.5" y="6" width="13.5" height="12" rx="2.4"/><path d="M7.5 6V5a1.5 1.5 0 0 1 1.5-1.5h10A1.5 1.5 0 0 1 20.5 5v9a1.5 1.5 0 0 1-1.5 1.5h-2"/><circle cx="8.2" cy="10.4" r="1.2"/><path d="M4.2 16l3.4-3.3 2.5 2.4 2.1-1.9 4 3.5"/>`),
  grid: S(`<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>`),
  star: S(`<path d="M12 3.8l2.5 5.1 5.6.8-4.05 3.95.96 5.55L12 16.58 6.99 19.2l.96-5.55L3.9 9.7l5.6-.8L12 3.8z"/>`),
  starFilled: `<svg class="lg-ico" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.8l2.5 5.1 5.6.8-4.05 3.95.96 5.55L12 16.58 6.99 19.2l.96-5.55L3.9 9.7l5.6-.8L12 3.8z"/></svg>`,
  eye: S(`<path d="M2.5 12s3.5-6.2 9.5-6.2S21.5 12 21.5 12s-3.5 6.2-9.5 6.2S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.7"/>`),
  eyeOff: S(`<path d="M3 3l18 18"/><path d="M10.6 6a9.7 9.7 0 0 1 1.4-.1c6 0 9.5 6.1 9.5 6.1a16.8 16.8 0 0 1-3.3 4"/><path d="M6.4 7.7A16.5 16.5 0 0 0 2.5 12s3.5 6.1 9.5 6.1a9.8 9.8 0 0 0 3.7-.7"/>`),
  spark: `<svg class="lg-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.6c.45 4.45 2.95 6.95 7.4 7.4-4.45.45-6.95 2.95-7.4 7.4-.45-4.45-2.95-6.95-7.4-7.4 4.45-.45 6.95-2.95 7.4-7.4z"/><path d="M18.6 15.2c.22 1.68 1.12 2.58 2.8 2.8-1.68.22-2.58 1.12-2.8 2.8-.22-1.68-1.12-2.58-2.8-2.8 1.68-.22 2.58-1.12 2.8-2.8z" opacity="0.72"/></svg>`,
  mic: S(`<rect x="9" y="3.5" width="6" height="10.5" rx="3"/><path d="M5.8 11.2a6.2 6.2 0 0 0 12.4 0"/><path d="M12 17.4V21M9 21h6"/>`),
  send: `<svg class="lg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h13.5"/><path d="M13 6.5L18.8 12 13 17.5"/></svg>`,
  sliders: S(`<path d="M4 7h10M18 7h2"/><circle cx="16" cy="7" r="2"/><path d="M4 17h4M12 17h8"/><circle cx="10" cy="17" r="2"/><path d="M4 12h7M15 12h5"/><circle cx="13" cy="12" r="2"/>`),
  cursor: S(`<path d="M5.5 4.2l12.4 6.2-5.4 1.8-2.2 5.4-4.8-13.4z"/>`),
  rect: S(`<rect x="4.5" y="5.5" width="15" height="13" rx="2.4"/>`),
  ellipse: S(`<ellipse cx="12" cy="12" rx="7.8" ry="6.2"/>`),
  callout: S(`<path d="M5 18l8-8"/><path d="M13 10h6v-5h-6v5z"/><circle cx="5" cy="18" r="1.5"/>`),
  hand: S(`<path d="M11 11V5.5a1.3 1.3 0 0 1 2.6 0V11"/><path d="M13.6 9.5V6.5a1.3 1.3 0 0 1 2.6 0v4.8"/><path d="M16.2 10.2V8.2a1.3 1.3 0 0 1 2.5 0V14a6.2 6.2 0 0 1-6.2 6.2h-1.2a5.8 5.8 0 0 1-4.8-2.6L4.6 14a1.3 1.3 0 0 1 2.1-1.5L8.4 14V6.8a1.3 1.3 0 0 1 2.6 0V11"/>`),
  crosshair: S(`<circle cx="12" cy="12" r="6.5"/><path d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>`),
  swap: S(`<path d="M7 8h11l-3-3"/><path d="M17 16H6l3 3"/>`),
  link: S(`<path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.9 5"/><path d="M14 11a5 5 0 0 0-7.07 0L4.81 13.1a5 5 0 0 0 7.07 7.07L13.1 19"/>`),
  library: S(`<rect x="3.5" y="4.5" width="7.2" height="7.2" rx="2"/><rect x="13.3" y="4.5" width="7.2" height="7.2" rx="2"/><rect x="3.5" y="14.3" width="7.2" height="5.2" rx="1.8"/><path d="M13.5 19.2l2.1-2.4 1.8 1.6 1.6-2 1.6 2.8"/>`),
  cad: S(`<path d="M12 3.5L20.5 8.2L12 13L3.5 8.2L12 3.5Z"/><path d="M3.5 12.6L12 17.4L20.5 12.6"/><path d="M3.5 16.8L12 21.5L20.5 16.8"/>`),
  shapes: S(`<rect x="3.5" y="4.5" width="8" height="8" rx="1.8"/><circle cx="16.5" cy="15.5" r="4"/><path d="M14.5 5.5l5 5M19.5 5.5l-5 5" stroke-opacity="0"/>` + `<path d="M15.5 4.5l4.5 5.5h-9z"/>`),
  search: S(`<circle cx="10.8" cy="10.8" r="6.2"/><path d="M15.6 15.6l4.6 4.6"/>`),
  check: S(`<path d="M5.5 12.5l4.2 4.2L18.8 7.5"/>`),
};

export function iconHtml(name, cls = '') {
  const raw = ICONS[name] || '';
  if (!cls) return raw;
  return raw.replace('class="lg-ico"', `class="lg-ico ${cls}"`);
}
