/* ==========================================================================
   Motion Prism 交互驱动引擎 (studio/src/motion-prism.js)
   - 实时音频声纹波（Web Audio AnalyserNode + 无音频流平滑多相正弦动画）
   - 指针追踪卡片边缘微光 (Cursor-Tracking Ambient Glow)
   - 点击坐标液态玻璃水波纹 (Pointer-Origin Glass Ripple)
   ========================================================================== */

let audioCtx = null;
let analyser = null;
let audioSource = null;
let waveRaf = 0;
let waveActive = false;

function getWaveBars() {
  return Array.from(document.querySelectorAll('#mpVoiceWave .mp-wave-bar'));
}

export function startVoiceWave(mediaStream = null) {
  stopVoiceWave();
  waveActive = true;
  const bars = getWaveBars();
  if (!bars.length) return;

  let freqData = null;
  if (mediaStream && (window.AudioContext || window.webkitAudioContext)) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.74;
      audioSource = audioCtx.createMediaStreamSource(mediaStream);
      audioSource.connect(analyser);
      freqData = new Uint8Array(analyser.frequencyBinCount);
    } catch (_) {
      audioCtx = null;
      analyser = null;
    }
  }

  const startMs = performance.now();
  const weights = [0.55, 0.82, 1.0, 0.94, 1.0, 0.80, 0.56];

  const tick = (now) => {
    if (!waveActive) return;
    const t = (now - startMs) * 0.0055;
    if (analyser && freqData) {
      analyser.getByteFrequencyData(freqData);
      bars.forEach((bar, i) => {
        const bin = Math.min(freqData.length - 1, 2 + i * 2);
        const energy = freqData[bin] / 255;
        const idle = 0.18 + 0.14 * Math.sin(t * 1.4 + i * 0.85);
        const h = Math.round(5 + Math.min(1, Math.max(idle, energy * 1.25)) * 17 * weights[i % weights.length]);
        bar.style.height = `${h}px`;
      });
    } else {
      bars.forEach((bar, i) => {
        const wave = 0.5 + 0.5 * Math.sin(t * 1.9 + i * 0.92) * Math.cos(t * 0.72 + i * 0.4);
        const h = Math.round(5 + wave * 17 * weights[i % weights.length]);
        bar.style.height = `${h}px`;
      });
    }
    waveRaf = requestAnimationFrame(tick);
  };
  waveRaf = requestAnimationFrame(tick);
}

export function stopVoiceWave() {
  waveActive = false;
  if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = 0; }
  try { audioSource?.disconnect(); } catch (_) {}
  try { audioCtx?.close(); } catch (_) {}
  audioSource = null;
  analyser = null;
  audioCtx = null;
  getWaveBars().forEach((b) => { b.style.height = '6px'; });
}

export function initMotionPrism() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  // 1. 指针追踪微光卡片（事件委托，零额外监听器负担）
  document.addEventListener('pointermove', (e) => {
    const card = e.target?.closest?.('.mc-glow-card, .lm-card, .hub-card');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(1)}px`);
    card.style.setProperty('--my', `${(e.clientY - r.top).toFixed(1)}px`);
  }, { passive: true });

  // 2. 点击坐标液态玻璃水波纹（主按钮与核心胶囊）
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const btn = e.target?.closest?.('.qa-btn.primary, .ai-send-btn, #btnAssetLibrary, #btnLinksManager, #btnCadImport, #btnPresent');
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const cs = getComputedStyle(btn);
    if (cs.position === 'static') btn.style.position = 'relative';
    const prevOverflow = btn.style.overflow;
    if (cs.overflow !== 'hidden' && !btn.querySelector('.lm-top-badge, .rv-top-badge, .fv-top-ver')) {
      btn.style.overflow = 'hidden';
    }
    const wave = document.createElement('span');
    wave.className = 'mp-ripple-wave';
    const size = Math.max(r.width, r.height) * 1.15;
    wave.style.width = `${size}px`;
    wave.style.height = `${size}px`;
    wave.style.left = `${e.clientX - r.left}px`;
    wave.style.top = `${e.clientY - r.top}px`;
    btn.appendChild(wave);
    setTimeout(() => {
      wave.remove();
      if (prevOverflow !== undefined && !btn.querySelector('.mp-ripple-wave')) {
        btn.style.overflow = prevOverflow;
      }
    }, 560);
  }, { passive: true });
}
