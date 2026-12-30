/* ==========================================================================
   高清 PDF 导出引擎 (server/export-pdf.mjs)
   - 基于本机 Chromium / Google Chrome / Edge Headless CDP Page.printToPDF
   - 精确复用 Studio 同源渲染器（renderer.js + tokens.css + studio.css），1:1 零样式漂移
   - 三种专业模式：
     1. print   : A3 等高 527.98×296.99mm 印刷原画版（全分辨率原图 + 原生矢量字）
     2. compact : 微信审图高清压缩版（527.98×296.99mm，自动将超大图前端轻量化为 1600px JPEG）
     3. handout : 汇报讲义版（A4 横版，每页上方 16:9 画面 + 下方主创汇报讲稿/演讲者备注）
   ========================================================================== */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const CHROME_CANDIDATES = process.platform === 'darwin'
  ? [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ]
  : process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ]
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'];

export function detectChromiumBinary() {
  const envBin = String(process.env.LANDSCAPE_PPT_CHROME || process.env.CHROME_PATH || '').trim();
  if (envBin && fs.existsSync(envBin)) return envBin;
  for (const c of CHROME_CANDIDATES) {
    if (path.isAbsolute(c)) {
      if (fs.existsSync(c)) return c;
    } else {
      const probe = spawnSync('which', [c], { encoding: 'utf-8' });
      if (probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim().split('\n')[0];
    }
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findFreeDebugPort() {
  return 21400 + Math.floor(Math.random() * 4000);
}

class SimpleCDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
          else resolve(msg.result);
        }
      } catch (_) {}
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r?.exceptionDetails) {
      throw new Error(r.exceptionDetails.text || r.exceptionDetails.exception?.description || 'PDF render eval error');
    }
    return r?.result?.value;
  }
}

export function buildPdfRenderHtml(mode = 'print') {
  const safeMode = ['print', 'compact', 'handout'].includes(mode) ? mode : 'print';
  const isHandout = safeMode === 'handout';
  const pageSizeCss = isHandout ? '297mm 210mm' : '527.98mm 296.99mm';
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="black-gold">
<head>
  <meta charset="UTF-8" />
  <title>Landscape PPT PDF Export (${safeMode})</title>
  <link rel="stylesheet" href="/styles/tokens.css" />
  <link rel="stylesheet" href="/styles/studio.css" />
  <style>
    @page { size: ${pageSizeCss}; margin: 0; }
    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; background: ${isHandout ? '#F7F5F0' : '#000000'};
      width: 100%; height: auto; overflow: visible !important;
      font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", "PingFang SC", sans-serif;
    }
    .pdf-page {
      position: relative;
      width: ${isHandout ? '297mm' : '527.98mm'};
      height: ${isHandout ? '210mm' : '296.99mm'};
      page-break-after: always;
      break-after: page;
      overflow: hidden;
      background: ${isHandout ? '#F7F5F0' : '#000000'};
    }
    .pdf-page:last-child { page-break-after: auto; break-after: auto; }
    .pdf-slide-box {
      position: absolute; inset: 0; overflow: hidden;
    }
    .pdf-slide-box > .slide {
      position: absolute !important;
      left: 0 !important; top: 0 !important;
      width: 1920px !important; height: 1080px !important;
      transform-origin: 0 0 !important;
      display: block !important;
      opacity: 1 !important;
      box-shadow: none !important;
    }
    /* Handout mode: A4 landscape with 16:9 slide top + structured speaker notes bottom */
    .pdf-handout-page {
      display: flex; flex-direction: column; padding: 10mm 14mm 10mm 14mm; gap: 6mm;
      background: #F7F5F0; color: #1D1D1F;
    }
    .pdf-ho-head {
      display: flex; align-items: baseline; justify-content: space-between;
      border-bottom: 0.4mm solid rgba(29,29,31,0.14); padding-bottom: 2.5mm;
      font-size: 9.5pt; color: #555;
    }
    .pdf-ho-head strong { font-size: 11pt; color: #1D1D1F; font-weight: 600; }
    .pdf-ho-body {
      flex: 1; display: grid; grid-template-columns: 186mm 1fr; gap: 8mm; min-height: 0; align-items: start;
    }
    .pdf-ho-stage {
      position: relative; width: 186mm; height: 104.625mm; overflow: hidden;
      border-radius: 2.5mm; box-shadow: 0 2mm 6mm rgba(0,0,0,0.12); background: #111;
    }
    .pdf-ho-stage > .slide {
      position: absolute !important; left: 0 !important; top: 0 !important;
      width: 1920px !important; height: 1080px !important;
      transform-origin: 0 0 !important; display: block !important; opacity: 1 !important;
    }
    .pdf-ho-notes {
      background: #FFFFFF; border: 0.35mm solid rgba(29,29,31,0.12); border-radius: 3mm;
      padding: 5mm 5.5mm; height: 162mm; display: flex; flex-direction: column; gap: 3mm;
    }
    .pdf-ho-notes-hd {
      font-size: 10pt; font-weight: 700; color: #8C7355; letter-spacing: 0.04em;
      border-bottom: 0.3mm solid rgba(140,115,85,0.22); padding-bottom: 2mm;
      display: flex; justify-content: space-between; align-items: center;
    }
    .pdf-ho-notes-body {
      font-size: 9.5pt; line-height: 1.72; color: #222; white-space: pre-wrap; word-break: break-word;
    }
    .pdf-ho-notes-empty {
      font-size: 9pt; color: #888; font-style: italic;
    }
    .pdf-ho-meta {
      margin-top: auto; padding-top: 2.5mm; border-top: 0.3mm solid rgba(29,29,31,0.08);
      font-size: 8pt; color: #777; display: flex; justify-content: space-between;
    }
    /* Hide interactive-only handles & empty upload prompts during PDF capture */
    .t09-canvas-bar, .t10-rot-handle, .t11a-gutter, .t11a-empty-box, .t14-table-placeholder, .ann-handle, .el-select-box { display: none !important; }
  </style>
</head>
<body class="pdf-export-body" data-pdf-mode="${safeMode}">
  <div id="pdfRoot"></div>
  <script type="module">
    import { projectSlide } from '/src/deck-model.mjs';
    import { renderSlideElement, syncDistributedIn, applyFontScalesIn } from '/src/renderer.js';

    const mode = '${safeMode}';
    const root = document.getElementById('pdfRoot');

    async function downscaleImgToDataUrl(imgEl, maxW = 1600, quality = 0.82) {
      try {
        const nw = imgEl.naturalWidth || 0;
        const nh = imgEl.naturalHeight || 0;
        if (!nw || !nh) return;
        const srcLower = String(imgEl.src || '').toLowerCase().split('?')[0];
        // Never re-encode transparent brand logos or scalebars to opaque JPEG
        if (srcLower.includes('/library/logos/') || srcLower.startsWith('data:image/gif')) return;
        const isPng = srcLower.endsWith('.png') || srcLower.startsWith('data:image/png');
        const scale = nw > maxW ? (maxW / nw) : 1;
        if (scale === 1 && (isPng || srcLower.endsWith('.jpg') || srcLower.endsWith('.jpeg'))) return;
        const w = Math.max(1, Math.round(nw * scale));
        const h = Math.max(1, Math.round(nh * scale));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(imgEl, 0, 0, w, h);
        imgEl.src = isPng ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', quality);
      } catch (_) {}
    }

    (async () => {
      try {
        const r = await fetch(new URLSearchParams(location.search).has('snapshot') ? 'api/pdf-snapshot/' + encodeURIComponent(new URLSearchParams(location.search).get('snapshot')) : 'api/deck', { cache: 'no-store' });
        const deck = await r.json();
        document.documentElement.setAttribute('data-theme', deck?.global?.theme || 'black-gold');
        const visible = (deck.slides || []).filter((s) => !s.hidden);

        const targetWpx = mode === 'handout' ? (186 * 96 / 25.4) : (527.98 * 96 / 25.4);
        const scale = targetWpx / 1920;

        visible.forEach((slide, idx) => {
          const page = document.createElement('div');
          page.className = mode === 'handout' ? 'pdf-page pdf-handout-page' : 'pdf-page';
          const slideEl = renderSlideElement(slide, deck, { active: true, renderMode: 'print', idPrefix: 'pdf-' + idx + '-' });
          slideEl.style.transform = 'scale(' + scale.toFixed(6) + ')';

          if (mode === 'handout') {
            const projected = projectSlide(slide, deck);
            const title = projected.data.titleZh || projected.data.titleLine1 || slide.type || '未命名页';
            const notes = String(projected.speakerNotes || '').trim();
            const estSec = notes ? Math.max(10, Math.round(notes.replace(/\\s+/g, '').length / 3.8)) : 0;
            const head = document.createElement('div');
            head.className = 'pdf-ho-head';
            head.innerHTML = '<strong>P' + String(idx + 1).padStart(2, '0') + ' · ' + title.replace(/</g, '&lt;') + '</strong><span>' + (deck.meta?.title || '景观方案汇报').replace(/</g, '&lt;') + ' · ' + slide.type + '</span>';

            const body = document.createElement('div');
            body.className = 'pdf-ho-body';
            const stage = document.createElement('div');
            stage.className = 'pdf-ho-stage';
            stage.appendChild(slideEl);

            const notesBox = document.createElement('div');
            notesBox.className = 'pdf-ho-notes';
            notesBox.innerHTML = '<div class="pdf-ho-notes-hd"><span>主创汇报讲稿 / 演讲者备注</span><span>' + (estSec ? ('约 ' + estSec + ' 秒') : '未填写') + '</span></div>'
              + (notes
                ? '<div class="pdf-ho-notes-body">' + notes.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</div>'
                : '<div class="pdf-ho-notes-empty">本页暂未填写讲稿，可在工作台右侧属性台「汇报讲稿」中一键 AI 生成或手动补充。</div>')
              + '<div class="pdf-ho-meta"><span>第 ' + (idx + 1) + ' / ' + visible.length + ' 页</span><span>' + (deck.meta?.stage || '方案汇报').replace(/</g, '&lt;') + '</span></div>';

            body.appendChild(stage);
            body.appendChild(notesBox);
            page.appendChild(head);
            page.appendChild(body);
          } else {
            const box = document.createElement('div');
            box.className = 'pdf-slide-box';
            box.appendChild(slideEl);
            page.appendChild(box);
          }
          root.appendChild(page);
          applyFontScalesIn(slideEl, slide);
          syncDistributedIn(slideEl);
        });

        // Wait for fonts + all images to decode
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
        const imgs = [...document.querySelectorAll('img')];
        await Promise.all(imgs.map((im) => new Promise((res) => {
          if (im.complete) return res();
          im.addEventListener('load', res, { once: true });
          im.addEventListener('error', res, { once: true });
          setTimeout(res, 6000);
        })));

        if (imgs.some(im=>!im.naturalWidth)) throw new Error('有图片无法加载，请检查素材');
        if (mode === 'compact') {
          for (const im of imgs) await downscaleImgToDataUrl(im, 1500, 0.80);
        }

        // Re-sync distributed letters after fonts settle
        document.querySelectorAll('.slide').forEach((el) => syncDistributedIn(el));
        await new Promise((r) => setTimeout(r, 180));
        window.__PDF_SLIDE_COUNT__ = visible.length;
        window.__PDF_READY__ = true;
      } catch (err) {
        window.__PDF_ERROR__ = err?.message || String(err);
        window.__PDF_READY__ = true;
      }
    })();
  </script>
</body>
</html>`;
}

export async function exportDeckToPdf({ port, deckDir, deck, mode = 'print', renderBase = '/', snapshot = '' }) {
  const safeMode = ['print', 'compact', 'handout'].includes(mode) ? mode : 'print';
  const chromeBin = detectChromiumBinary();
  if (!chromeBin) {
    throw new Error('未检测到本机 Chrome / Chromium / Edge，无法生成高清 PDF（可设置环境变量 LANDSCAPE_PPT_CHROME 指定浏览器路径）');
  }

  const dbgPort = findFreeDebugPort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-pdf-'));
  const renderUrl = `http://127.0.0.1:${port}${renderBase}__pdf-render?mode=${encodeURIComponent(safeMode)}${snapshot ? '&snapshot='+snapshot : ''}`;

  const chrome = spawn(chromeBin, [
    '--headless=new',
    `--remote-debugging-port=${dbgPort}`,
    `--user-data-dir=${userDataDir}`,
    '--disable-gpu-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--allow-file-access-from-files',
    '--font-render-hinting=none',
    '--window-size=1996,1122',
    renderUrl,
  ], { stdio: 'ignore' });

  let ws = null;
  try {
    let wsUrl = null;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${dbgPort}/json/list`);
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.url === renderUrl && t.webSocketDebuggerUrl);
        if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch (_) {}
      await sleep(200);
    }
    if (!wsUrl) throw new Error('Headless Chrome CDP 启动超时');

    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new SimpleCDP(ws);

    // Wait for page render completion (max 60s)
    let readyState = null;
    for (let i = 0; i < 240; i++) {
      readyState = await cdp.eval(`({ ready: !!window.__PDF_READY__, err: window.__PDF_ERROR__ || null, count: window.__PDF_SLIDE_COUNT__ || 0 })`);
      if (readyState?.ready) break;
      await sleep(250);
    }
    if (!readyState?.ready) throw new Error('PDF 页面渲染超时');
    if (readyState.err) throw new Error(`PDF 页面渲染异常：${readyState.err}`);

    const isHandout = safeMode === 'handout';
    if (readyState.count !== deck.slides.filter(s=>!s.hidden).length) throw new Error('PDF 渲染页数不一致');
    const pdfRes = await cdp.send('Page.printToPDF', {
      landscape: false,
      displayHeaderFooter: false,
      printBackground: true,
      preferCSSPageSize: true,
      paperWidth: isHandout ? (297 / 25.4) : (527.98 / 25.4),
      paperHeight: isHandout ? (210 / 25.4) : (296.99 / 25.4),
      marginTop: 0,
      marginBottom: 0,
      marginLeft: 0,
      marginRight: 0,
      scale: 1,
    });

    const buffer = Buffer.from(pdfRes.data, 'base64');
    if (!buffer.subarray(-1024).includes('%%EOF') || buffer.length < 100 || !buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new Error('生成的 PDF 文件头校验失败');
    }

    const safeTitle = String(deck?.meta?.title || '景观方案').replace(/[\\/:*?"<>|]/g, '_');
    const suffix = safeMode === 'handout' ? '汇报讲义' : (safeMode === 'compact' ? '微信审图高清' : 'A3印刷原画');
    const fileName = `${safeTitle}_${suffix}.pdf`;
    const outFile = path.join(deckDir, 'exports', fileName);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, buffer);

    return {
      buffer,
      fileName,
      outFile,
      mode: safeMode,
      slideCount: readyState.count || (deck?.slides || []).filter((s) => !s.hidden).length,
      byteLength: buffer.length,
    };
  } finally {
    try { ws?.close(); } catch (_) {}
    try { chrome.kill('SIGTERM'); } catch (_) {}
    setTimeout(() => {
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
    }, 600).unref();
  }
}
