/* ==========================================================================
   纯静态网页汇报导出 & 可选 Netlify 一键发布引擎 (server/web-publish.mjs)
   1. 零后端依赖纯静态汇报包构建：
      - 将当前方案导出为独立可托管目录 + .zip（仅包含可见页引用的图片与精简静态播放器）
      - 自动拷贝并重映射 library/... 资源至 assets/_lib/...，上线后 0 破图
      - 打开 index.html 即刻进入 16:9 全屏汇报演示（翻页/转场/激光笔/画笔/放大镜/缩略图/黑屏/计时器）
   2. 三轨可选 Netlify 发布（用户不配置也可 100% 使用本地汇报与 .zip 离线包）：
      - 轨道 A：输入 Netlify Personal Access Token → 官方 REST API 直传 ZIP 秒出 https://*.netlify.app 链接（支持复用同一站点更新链接）
      - 轨道 B：检测到本机已登录 netlify CLI → 直接 `netlify deploy --prod` 一键发布
      - 轨道 C：零配置兜底 → 生成静态网页包 .zip，拖入 https://app.netlify.com/drop 5 秒获得公开汇报链接
   ========================================================================== */

import fs from 'node:fs';
import { implicitImages, webProjection } from './delivery-preflight.mjs';
import { safeChild } from './asset-store.mjs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { DEFAULT_LIBRARY_DIR, resolveAssetFilePath } from './library.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_DIR = path.resolve(HERE, '..', 'studio');

function sanitizeSlug(name, fallback = 'landscape-presentation') {
  const s = String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
  return s || fallback;
}

function getPublishConfigPath(libraryDir = DEFAULT_LIBRARY_DIR) {
  return path.join(path.resolve(libraryDir), '.publish-config.json');
}

export function loadPublishConfig(libraryDir = DEFAULT_LIBRARY_DIR) {
  const fp = getPublishConfigPath(libraryDir);
  let saved = {};
  if (fs.existsSync(fp)) {
    try { saved = JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch (_) {}
  }
  const hasCli = (() => {
    const probe = process.platform === 'win32'
      ? spawnSync('where.exe', ['netlify'], { encoding: 'utf-8', windowsHide: true })
      : spawnSync('which', ['netlify'], { encoding: 'utf-8' });
    return probe.status === 0;
  })();
  const envToken = String(process.env.NETLIFY_AUTH_TOKEN || '').trim();
  const token = String(saved.netlifyToken || envToken || '').trim();
  return {
    hasNetlifyToken: !!token,
    netlifySiteId: String(saved.netlifySiteId || '').trim(),
    lastPublishedUrl: String(saved.lastPublishedUrl || '').trim(),
    lastPublishedAt: String(saved.lastPublishedAt || '').trim(),
    hasNetlifyCli: hasCli,
    _token: token,
  };
}

export function savePublishConfig(patch = {}, libraryDir = DEFAULT_LIBRARY_DIR) {
  const fp = getPublishConfigPath(libraryDir);
  let prev = {};
  if (fs.existsSync(fp)) {
    try { prev = JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch (_) {}
  }
  const next = { ...prev };
  if (typeof patch.netlifyToken === 'string' && patch.netlifyToken !== '********') {
    next.netlifyToken = patch.netlifyToken.trim();
  }
  if (typeof patch.netlifySiteId === 'string') next.netlifySiteId = patch.netlifySiteId.trim();
  if (typeof patch.lastPublishedUrl === 'string') next.lastPublishedUrl = patch.lastPublishedUrl.trim();
  if (typeof patch.lastPublishedAt === 'string') next.lastPublishedAt = patch.lastPublishedAt.trim();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(next, null, 2), 'utf-8');
  const { _token, ...pub } = loadPublishConfig(libraryDir);
  return pub;
}

function collectImageRefs(obj, out = new Set()) {
  if (typeof obj === 'string') {
    const clean = obj.split('?')[0].split('#')[0];
    if (clean.startsWith('assets/') || clean.startsWith('links/') || clean.startsWith('library/')) out.add(clean);
    return out;
  }
  if (Array.isArray(obj)) { obj.forEach((v) => collectImageRefs(v, out)); return out; }
  if (obj && typeof obj === 'object') {
    for (const v of Object.values(obj)) collectImageRefs(v, out);
  }
  return out;
}

function rewriteImageRefs(obj, mapFn) {
  if (typeof obj === 'string') return mapFn(obj);
  if (Array.isArray(obj)) return obj.map((v) => rewriteImageRefs(v, mapFn));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = rewriteImageRefs(v, mapFn);
    return out;
  }
  return obj;
}

function buildStaticPlayerHtml(title, theme) {
  const safeTitle = String(title || '景观方案在线汇报').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeTheme = String(theme || 'black-gold').replace(/[^a-z0-9-]/gi, '');
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${safeTheme}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} · 在线汇报演示</title>
  <link rel="stylesheet" href="styles/tokens.css" />
  <link rel="stylesheet" href="styles/studio.css" />
  <link rel="stylesheet" href="styles/liquid-glass.css" />
  <link rel="icon" href="data:," />
  <style>
    html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; background: #000; }
    .web-pres-loading {
      position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
      color: rgba(255,255,255,0.78); font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;
      font-size: 14px; background: #000; z-index: 10;
    }
    /* 甲方零后端审稿批注层 */
    .wr-pin-layer {
      position: absolute; inset: 0; z-index: 25; pointer-events: none;
    }
    .wr-pin-layer.active { pointer-events: auto; cursor: crosshair; }
    .wr-pin {
      position: absolute; transform: translate(-50%, -50%);
      width: 28px; height: 28px; border-radius: 999px;
      background: #FF3B30; color: #fff; font-size: 12px; font-weight: 700;
      border: 2px solid rgba(255,255,255,0.92);
      box-shadow: 0 4px 14px rgba(0,0,0,0.42);
      display: flex; align-items: center; justify-content: center;
      cursor: pointer; pointer-events: auto; z-index: 26;
      transition: transform 0.16s ease;
    }
    .wr-pin:hover { transform: translate(-50%, -50%) scale(1.14); }
    .wr-drawer {
      position: fixed; top: 16px; right: 16px; bottom: 82px; width: 320px; max-width: calc(100vw - 32px);
      z-index: 60; border-radius: 22px; padding: 14px;
      background: rgba(22, 22, 24, 0.84); backdrop-filter: blur(22px) saturate(180%);
      border: 1px solid rgba(255,255,255,0.16); color: #F5F5F7;
      display: none; flex-direction: column; gap: 10px;
      font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;
      box-shadow: 0 18px 46px rgba(0,0,0,0.45);
    }
    .wr-drawer.open { display: flex; }
    .wr-hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .wr-hd strong { font-size: 14px; }
    .wr-hint { font-size: 11.5px; color: rgba(255,255,255,0.65); line-height: 1.45; }
    .wr-inp {
      width: 100%; border-radius: 10px; padding: 7px 10px; font-size: 12.5px;
      background: rgba(255,255,255,0.09); border: 1px solid rgba(255,255,255,0.16); color: #fff;
      outline: none;
    }
    .wr-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 2px; }
    .wr-item {
      border-radius: 12px; padding: 9px 10px; background: rgba(255,255,255,0.07);
      border: 1px solid rgba(255,255,255,0.10); display: flex; flex-direction: column; gap: 4px;
      cursor: pointer;
    }
    .wr-item:hover { background: rgba(255,255,255,0.12); }
    .wr-item-top { display: flex; align-items: center; justify-content: space-between; font-size: 11.5px; color: #F9D177; }
    .wr-item-txt { font-size: 12.5px; color: #fff; line-height: 1.45; word-break: break-word; }
    .wr-item-del {
      background: transparent; border: none; color: rgba(255,105,97,0.85); cursor: pointer; font-size: 11px; padding: 0 4px;
    }
    .wr-foot { display: flex; gap: 8px; }
    .wr-btn {
      flex: 1; height: 34px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.18);
      background: rgba(255,255,255,0.10); color: #fff; font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .wr-btn.primary { background: #F9D177; color: #161616; border-color: #F9D177; }
    .wr-pop {
      position: fixed; z-index: 70; width: 270px; border-radius: 16px; padding: 10px;
      background: rgba(24,24,26,0.92); backdrop-filter: blur(20px);
      border: 1px solid rgba(255,255,255,0.18); color: #fff;
      display: none; flex-direction: column; gap: 8px;
      box-shadow: 0 14px 36px rgba(0,0,0,0.48);
    }
    .wr-pop.open { display: flex; }
    .wr-pop textarea {
      width: 100%; min-height: 64px; resize: vertical; border-radius: 10px; padding: 7px 9px;
      background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.16); color: #fff;
      font-size: 12.5px; font-family: inherit; outline: none;
    }
  </style>
</head>
<body data-ui-mode="dark" class="presenting web-standalone-player">
  <div id="webPresLoading" class="web-pres-loading">正在载入汇报演示...</div>

  <div id="presenterOverlay" class="pres-overlay open">
    <div id="presProgressTrack" class="pres-progress-track"><div id="presProgressFill" class="pres-progress-fill"></div></div>
    <div id="presStageWrap" class="pres-stage-wrap">
      <div id="presStageSlot" class="pres-stage-slot"></div>
      <canvas id="presInkCanvas" class="pres-ink-canvas" width="1920" height="1080"></canvas>
      <div id="webReviewPinLayer" class="wr-pin-layer"></div>
    </div>
    <div id="webReviewDrawer" class="wr-drawer" aria-hidden="true">
      <div class="wr-hd">
        <strong>甲方审稿批注</strong>
        <button type="button" id="wrBtnClose" class="pres-btn" style="height:26px;padding:0 10px;">收起</button>
      </div>
      <input id="wrReviewerInput" class="wr-inp" type="text" placeholder="审稿人姓名（如：张总 / 甲方景观）" />
      <div class="wr-hint">审稿模式开启后，直接点击画面任意位置即可落点留批注；完成后点下方导出 .review.json 发回设计师即可自动回流到工作台圈注层。</div>
      <div id="wrPinList" class="wr-list"></div>
      <div class="wr-foot">
        <button type="button" id="wrBtnClear" class="wr-btn">清空</button>
        <button type="button" id="wrBtnExport" class="wr-btn primary">导出审稿意见</button>
      </div>
    </div>
    <div id="webReviewPop" class="wr-pop">
      <textarea id="wrPopText" placeholder="输入本处修改意见..."></textarea>
      <div class="wr-foot">
        <button type="button" id="wrPopCancel" class="wr-btn">取消</button>
        <button type="button" id="wrPopSave" class="wr-btn primary">保存批注</button>
      </div>
    </div>
    <div id="presLaserTrail" class="pres-laser-trail"></div>
    <div id="presLaserDot" class="pres-laser-dot"></div>
    <div id="presLoupe" class="pres-loupe"><div class="pres-loupe-inner"></div></div>
    <div id="presBlackout" class="pres-blackout" data-mode="none"><span>休场中 · 点击或按任意键恢复汇报</span></div>
    <div id="presFilmstrip" class="pres-filmstrip">
      <div id="presFilmstripList" class="pres-filmstrip-list"></div>
    </div>
    <div id="presHud" class="pres-hud" data-glass-tone="on-dark">
      <button type="button" id="presBtnHome" class="pres-btn" title="回到第 1 页 (Home)">首页</button>
      <button type="button" id="presBtnPrev" class="pres-btn ico" title="上一页 (←)">‹</button>
      <button type="button" id="presCounterBtn" class="pres-counter" title="展开缩略图快速跳转 (G)">01 / 01</button>
      <button type="button" id="presBtnNext" class="pres-btn ico" title="下一页 (→ / Space)">›</button>
      <span id="presSlideTitle" class="pres-title"></span>
      <span class="pres-sep"></span>
      <button type="button" id="presBtnLaser" class="pres-btn" title="激光笔 (L)">激光笔</button>
      <button type="button" id="presBtnPen" class="pres-btn" title="现场圈画 (P)">画笔</button>
      <button type="button" id="presBtnPenColor" class="pres-btn ico" style="display:none;" title="切换画笔颜色"></button>
      <button type="button" id="presBtnClearInk" class="pres-btn" style="display:none;" title="清除本页笔迹 (C)">清笔</button>
      <button type="button" id="presBtnLoupe" class="pres-btn" title="2.2x 局部放大镜 (Z)">放大镜</button>
      <button type="button" id="presBtnFilmstrip" class="pres-btn" title="缩略图快跳 (G)">目录条</button>
      <button type="button" id="presBtnBlackout" class="pres-btn" title="黑屏休场 (B)">黑屏</button>
      <button type="button" id="presBtnTrans" class="pres-btn" title="切换翻页转场动效">转场·溶图</button>
      <span class="pres-sep"></span>
      <span id="presTimer" class="pres-timer" title="汇报计时（点击暂停，双击清零）">00:00</span>
      <button type="button" id="presBtnWebReview" class="pres-btn" title="开启甲方审稿批注模式：点击画面留意见并导出 .review.json">审稿批注</button>
      <button type="button" id="presBtnFullscreen" class="pres-btn" title="切换浏览器全屏 (F)">全屏</button>
    </div>
  </div>

  <script type="module" src="src/web-player-boot.js"></script>
</body>
</html>`;
}

const STATIC_BOOT_JS = `import { initPresenterMode } from './presenter.js';

(async () => {
  try {
    const r = await fetch('./deck.json', { cache: 'no-store' });
    const deck = await r.json();
    document.documentElement.setAttribute('data-theme', deck?.global?.theme || 'black-gold');
    const loading = document.getElementById('webPresLoading');
    if (loading) loading.remove();
    const presenter = initPresenterMode({
      standalone: true,
      getDeck: () => deck,
      getCurrentIdx: () => 0,
      goTo: () => {},
    });
    presenter.start({ fromStart: true });
    // 独立网页版不退出 overlay，改为切换全屏
    const exitBtn = document.getElementById('presBtnExit');
    if (exitBtn) exitBtn.style.display = 'none';

    // 零后端甲方审稿批注模式（支持点击画面落点、localStorage 留存、一键导出 .review.json）
    const pinLayer = document.getElementById('webReviewPinLayer');
    const drawer = document.getElementById('webReviewDrawer');
    const pinList = document.getElementById('wrPinList');
    const reviewerInp = document.getElementById('wrReviewerInput');
    const btnReview = document.getElementById('presBtnWebReview');
    const btnClose = document.getElementById('wrBtnClose');
    const btnClear = document.getElementById('wrBtnClear');
    const btnExport = document.getElementById('wrBtnExport');
    const pop = document.getElementById('webReviewPop');
    const popText = document.getElementById('wrPopText');
    const popCancel = document.getElementById('wrPopCancel');
    const popSave = document.getElementById('wrPopSave');

    const storageKey = 'lp_web_review_' + (deck?.meta?.title || 'deck');
    let reviewActive = false;
    let pins = [];
    let pendingPin = null;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
      if (Array.isArray(saved.pins)) pins = saved.pins;
      if (saved.reviewer && reviewerInp) reviewerInp.value = saved.reviewer;
    } catch (_) {}

    function persistReview() {
      try {
        localStorage.setItem(storageKey, JSON.stringify({
          reviewer: reviewerInp?.value?.trim() || '',
          pins,
        }));
      } catch (_) {}
    }

    function getCurrentSlideInfo() {
      const idx = typeof presenter.getCurrentVisibleIndex === 'function' ? presenter.getCurrentVisibleIndex() : 0;
      const slide = deck.slides?.[idx] || deck.slides?.[0];
      return {
        slideIndex: idx,
        slideId: slide?.id || ('s_' + idx),
        slideTitle: slide?.data?.titleZh || slide?.data?.titleLine1 || slide?.type || ('P' + (idx + 1)),
      };
    }

    function renderPins() {
      if (!pinLayer || !pinList) return;
      const cur = getCurrentSlideInfo();
      pinLayer.innerHTML = '';
      pins.forEach((p, i) => {
        if (p.slideId !== cur.slideId && p.slideIndex !== cur.slideIndex) return;
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'wr-pin';
        dot.style.left = p.x + '%';
        dot.style.top = p.y + '%';
        dot.textContent = String(i + 1);
        dot.title = (p.reviewer ? '[' + p.reviewer + '] ' : '') + p.comment;
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          if (drawer) drawer.classList.add('open');
        });
        pinLayer.appendChild(dot);
      });

      pinList.innerHTML = '';
      if (!pins.length) {
        pinList.innerHTML = '<div class="wr-hint" style="padding:12px 4px;">暂无批注。点击左侧画布任意位置即可添加第 1 条修改意见。</div>';
      } else {
        pins.forEach((p, i) => {
          const item = document.createElement('div');
          item.className = 'wr-item';
          item.innerHTML = '<div class="wr-item-top"><span>#' + (i + 1) + ' · P' + String((p.slideIndex || 0) + 1).padStart(2, '0') + ' ' + String(p.slideTitle || '').replace(/</g, '&lt;') + '</span><button type="button" class="wr-item-del">删除</button></div>'
            + '<div class="wr-item-txt">' + String(p.comment || '').replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</div>';
          item.addEventListener('click', () => {
            if (typeof presenter.jumpToVisibleIndex === 'function') presenter.jumpToVisibleIndex(p.slideIndex || 0);
            setTimeout(renderPins, 40);
          });
          item.querySelector('.wr-item-del').addEventListener('click', (e) => {
            e.stopPropagation();
            pins.splice(i, 1);
            persistReview();
            renderPins();
          });
          pinList.appendChild(item);
        });
      }
      if (btnReview) btnReview.textContent = pins.length ? ('审稿批注 (' + pins.length + ')') : '审稿批注';
    }

    function setReviewActive(on) {
      reviewActive = !!on;
      pinLayer?.classList.toggle('active', reviewActive);
      drawer?.classList.toggle('open', reviewActive);
      btnReview?.classList.toggle('active', reviewActive);
      if (!reviewActive) pop?.classList.remove('open');
      renderPins();
    }

    btnReview?.addEventListener('click', (e) => { e.stopPropagation(); setReviewActive(!reviewActive); });
    btnClose?.addEventListener('click', () => setReviewActive(false));
    reviewerInp?.addEventListener('input', persistReview);
    btnClear?.addEventListener('click', () => {
      if (!pins.length) return;
      pins = [];
      persistReview();
      renderPins();
    });
    btnExport?.addEventListener('click', () => {
      const payload = {
        format: 'landscape-ppt-web-review',
        version: '1.0',
        projectTitle: deck?.meta?.title || '景观方案',
        reviewer: reviewerInp?.value?.trim() || '甲方审稿',
        exportedAt: new Date().toISOString(),
        pins,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = (deck?.meta?.title || '景观方案').replace(/[\\\\/:*?"<>|]/g, '_') + '_审稿意见.review.json';
      a.click();
      URL.revokeObjectURL(url);
    });

    pinLayer?.addEventListener('click', (e) => {
      if (!reviewActive) return;
      e.stopPropagation();
      const rect = pinLayer.getBoundingClientRect();
      const x = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
      const y = Math.max(2, Math.min(98, ((e.clientY - rect.top) / rect.height) * 100));
      pendingPin = { ...getCurrentSlideInfo(), x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
      if (pop && popText) {
        pop.style.left = Math.min(window.innerWidth - 290, Math.max(12, e.clientX + 12)) + 'px';
        pop.style.top = Math.min(window.innerHeight - 170, Math.max(12, e.clientY + 12)) + 'px';
        popText.value = '';
        pop.classList.add('open');
        popText.focus();
      }
    });
    popCancel?.addEventListener('click', () => { pendingPin = null; pop?.classList.remove('open'); });
    popSave?.addEventListener('click', () => {
      const comment = popText?.value?.trim() || '';
      if (!pendingPin || !comment) return;
      pins.push({
        ...pendingPin,
        comment,
        reviewer: reviewerInp?.value?.trim() || '甲方审稿',
        createdAt: new Date().toISOString(),
      });
      pendingPin = null;
      pop?.classList.remove('open');
      persistReview();
      renderPins();
    });
    window.addEventListener('landscape:presenter-slide-change', renderPins);
    if (new URLSearchParams(location.search).get('review') === '1') setReviewActive(true);
    else renderPins();
  } catch (err) {
    const loading = document.getElementById('webPresLoading');
    if (loading) loading.textContent = '演示数据载入失败：' + (err?.message || err);
  }
})();
`;

export async function buildStaticWebPresentation(deckDir, {
  libraryDir = DEFAULT_LIBRARY_DIR,
  deckOverride = null,
} = {}) {
  const absDeckDir = path.resolve(deckDir);
  const rawDeck = deckOverride || JSON.parse(fs.readFileSync(path.join(absDeckDir, 'deck.json'), 'utf-8'));

  // 过滤隐藏页，仅打包汇报可见页所需资源
  const exportDeck = webProjection(rawDeck);
  const outDir = path.join(absDeckDir, 'exports', 'web-presentation');
  if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, 'styles'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });

  const zip = new JSZip();

  // 1) 拷贝精简静态样式与播放器模块
  const staticFiles = [
    ['styles/tokens.css', path.join(STUDIO_DIR, 'styles', 'tokens.css')],
    ['styles/studio.css', path.join(STUDIO_DIR, 'styles', 'studio.css')],
    ['styles/liquid-glass.css', path.join(STUDIO_DIR, 'styles', 'liquid-glass.css')],
    ['src/renderer.js', path.join(STUDIO_DIR, 'src', 'renderer.js')],
    ['src/presenter.js', path.join(STUDIO_DIR, 'src', 'presenter.js')],
    ['src/optical-lens.js', path.join(STUDIO_DIR, 'src', 'optical-lens.js')],
  ];
  for (const [rel, srcPath] of staticFiles) {
    // Walk static module dependencies, including shared render helpers.
    if (/\.(m?js)$/.test(rel)) {
      const code = fs.readFileSync(srcPath,'utf8');
      for (const [,dep] of code.matchAll(/^\s*(?:import|export)\s+(?:[^;]*?\s+from\s+)?['"](\.[^'"]+)['"]/gm)) {
        const name=path.posix.join(path.posix.dirname(rel),dep);
        if (!staticFiles.some(([key])=>key===name)) staticFiles.push([name,safeChild(STUDIO_DIR,name)]);
      }
    }
    const content = fs.readFileSync(srcPath);
    const dst = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, content);
    zip.file(rel, content);
  }
  fs.writeFileSync(path.join(outDir, 'src', 'web-player-boot.js'), STATIC_BOOT_JS, 'utf-8');
  zip.file('src/web-player-boot.js', STATIC_BOOT_JS);

  // 2) 收集并拷贝所有被引用的 assets/ 与 library/ 图片（library 自动重映射到 assets/_lib/ 保证 0 破图！）
  for(const ref of implicitImages(exportDeck)) {
    const file=resolveAssetFilePath(ref,absDeckDir,libraryDir) ||
      resolveAssetFilePath(ref,absDeckDir,path.resolve(HERE,'../library'));
    if(!file) throw new Error('缺少播放器资源 '+ref);
    const dst=safeChild(outDir,ref);
    fs.mkdirSync(path.dirname(dst),{recursive:true});
    const bytes=fs.readFileSync(file);
    fs.writeFileSync(dst,bytes);
    zip.file(ref,bytes);
  }
  const refs = collectImageRefs(exportDeck);
  const remap = new Map();
  let mediaCount = 0;
  for (const ref of refs) {
    const abs = resolveAssetFilePath(ref, absDeckDir, libraryDir);
    if (!abs) throw new Error('缺少素材 '+ref);
    let targetRel = ref;
    if (ref.startsWith('library/')) {
      targetRel = `assets/_lib/${ref.slice('library/'.length)}`;
      remap.set(ref, targetRel);
    }
    if (zip.file(targetRel)) throw new Error('打包路径冲突 '+ref);
    const dst = safeChild(outDir, targetRel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const buf = fs.readFileSync(abs);
    fs.writeFileSync(dst, buf);
    zip.file(targetRel, buf);
    mediaCount++;
  }

  const finalDeck = remap.size ? rewriteImageRefs(exportDeck, (v) => (remap.has(v) ? remap.get(v) : v)) : exportDeck;
  const deckJsonStr = JSON.stringify(finalDeck, null, 2);
  fs.writeFileSync(path.join(outDir, 'deck.json'), deckJsonStr, 'utf-8');
  zip.file('deck.json', deckJsonStr);

  const html = buildStaticPlayerHtml(finalDeck?.meta?.title || '景观方案在线汇报', finalDeck?.global?.theme || 'black-gold');
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf-8');
  zip.file('index.html', html);

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  const slug = sanitizeSlug(finalDeck?.meta?.title || path.basename(absDeckDir), 'landscape-web-presentation');
  const zipFileName = `${slug}_网页演示包.zip`;
  const zipOutPath = path.join(absDeckDir, 'exports', zipFileName);
  fs.writeFileSync(zipOutPath, zipBuffer);

  return {
    outDir,
    zipOutPath,
    zipFileName,
    zipBuffer,
    slideCount: finalDeck.slides.length,
    mediaCount,
    sizeBytes: zipBuffer.length,
  };
}

// ---------- 可选：一键发布至 Netlify（支持 REST API Token 或本机 Netlify CLI） ----------
export async function deployPresentationToNetlify(deckDir, {
  libraryDir = DEFAULT_LIBRARY_DIR,
  deckOverride = null,
  netlifyToken = '',
  siteId = '',
  siteName = '',
} = {}) {
  const built = await buildStaticWebPresentation(deckDir, { libraryDir, deckOverride });
  const cfg = loadPublishConfig(libraryDir);
  const token = String(netlifyToken && netlifyToken !== '********' ? netlifyToken : cfg._token || '').trim();
  let targetSiteId = String(siteId || cfg.netlifySiteId || '').trim();

  // 轨道 A：Netlify 官方 REST API 直接上传 ZIP（无需安装 CLI，跨平台秒部署）
  if (token) {
    const authHeaders = { Authorization: `Bearer ${token}` };
    if (!targetSiteId) {
      const createBody = siteName ? { name: sanitizeSlug(siteName, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 48) } : {};
      const createRes = await fetch('https://api.netlify.com/api/v1/sites', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(createBody),
        signal: AbortSignal.timeout(30000),
      });
      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createData.id) {
        throw new Error(`创建 Netlify 站点失败 (HTTP ${createRes.status}): ${createData.message || '请检查 Token 是否有效'}`);
      }
      targetSiteId = createData.id;
    }

    const depRes = await fetch(`https://api.netlify.com/api/v1/sites/${encodeURIComponent(targetSiteId)}/deploys`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/zip' },
      body: built.zipBuffer,
      signal: AbortSignal.timeout(120000),
    });
    const depData = await depRes.json().catch(() => ({}));
    if (!depRes.ok) {
      throw new Error(`Netlify 部署失败 (HTTP ${depRes.status}): ${depData.message || '上传超时或站点 ID 无效'}`);
    }
    const url = depData.ssl_url || depData.url || depData.deploy_ssl_url || depData.deploy_url || '';
    savePublishConfig({
      netlifyToken: token,
      netlifySiteId: targetSiteId,
      lastPublishedUrl: url,
      lastPublishedAt: new Date().toISOString(),
    }, libraryDir);

    return {
      ok: true,
      method: 'netlify-api',
      url,
      siteId: targetSiteId,
      deployId: depData.id || '',
      slideCount: built.slideCount,
      mediaCount: built.mediaCount,
      sizeBytes: built.sizeBytes,
      zipFileName: built.zipFileName,
    };
  }

  // 轨道 B：尝试本机已安装的 netlify CLI（若已登录）
  if (cfg.hasNetlifyCli) {
    const cliArgs = ['deploy', '--prod', '--dir', built.outDir, '--json'];
    if (targetSiteId) cliArgs.push('--site', targetSiteId);
    const run = spawnSync('netlify', cliArgs, { encoding: 'utf-8', timeout: 120000 });
    if (run.status === 0 && run.stdout) {
      try {
        const parsed = JSON.parse(run.stdout);
        const url = parsed.url || parsed.deploy_url || '';
        const sid = parsed.site_id || targetSiteId;
        if (url) {
          savePublishConfig({
            netlifySiteId: sid,
            lastPublishedUrl: url,
            lastPublishedAt: new Date().toISOString(),
          }, libraryDir);
          return {
            ok: true,
            method: 'netlify-cli',
            url,
            siteId: sid,
            slideCount: built.slideCount,
            mediaCount: built.mediaCount,
            sizeBytes: built.sizeBytes,
            zipFileName: built.zipFileName,
          };
        }
      } catch (_) {}
    }
  }

  // 轨道 C：未配置 Token / CLI → 仍返回已就绪的静态包，供 5 秒拖入 Netlify Drop 零配置发布！
  return {
    ok: false,
    needAuth: true,
    error: '未填写 Netlify Access Token（且本机未登录 netlify CLI）。您可直接下载下方「网页演示包 (.zip)」并拖入 Netlify Drop，或填入 Token 实现一键更新链接。',
    zipFileName: built.zipFileName,
    outDir: built.outDir,
    slideCount: built.slideCount,
    mediaCount: built.mediaCount,
    sizeBytes: built.sizeBytes,
  };
}
