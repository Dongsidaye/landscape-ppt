/* ==========================================================================
   悬浮大模型对话 & 语音修改模块 (studio/src/ai-dock.js)
   - 双引擎语音输入：本地离线 GPU faster-whisper (默认优先，国内免梯稳) + 浏览器 Web Speech API
   - 上下文感知快捷指令芯片 + 结构化 Action 执行器 + 一键撤销本次 AI 修改
   ========================================================================== */

import { uid } from './features.js';
import { iconHtml } from './icons.js';
import { attachLensToElement } from './optical-lens.js';
import { startVoiceWave, stopVoiceWave } from './motion-prism.js';

const PROVIDER_PRESETS = {
  ark:      { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-2-0-pro-260215' },
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  qwen:     { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  ollama:   { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' },
};

function quickPromptsForSlide(slide) {
  const t = slide?.type || 'T01';
  if (t === 'T01') return ['把主标题改得更有豪宅气度', '切换深海青金皮肤', '隐藏品牌Logo'];
  if (t === 'T03' || t === 'T04') return ['把标题改成「东方雅韵溯源」', '把徽章改成「贰」', '切换炭黑森绿皮肤'];
  if (t === 'T05A' || t === 'T05B') return ['润色本页汇报回复更克制专业', '复制本页', '加红框标注「重点优化区」'];
  if (t === 'T06') return ['加红框标注「水景树池优化」', '把标题改成「下沉水院优化比对」', '收藏本页'];
  if (t === 'T07A') return ['重写四字诗意案名与副标', '把案名改成「云栖水韵」', '切换黑金鎏光皮肤'];
  if (t === 'T09') return ['压暗总图底图', '把指北针移到左下角', '新增一页消防分析'];
  if (t === 'T10') return ['润色左上角节点氛围解说', '把解说改成「以舒展挑檐衔接跌级水景，营造酒店式归家礼序」', '加红框标注「迎宾门头」'];
  if (t === 'T11B') return ['切到华南苗木库', '切到华北苗木库', '切到西南苗木库'];
  return ['把标题改成「深化方案亮点」', '复制本页', '收藏本页'];
}

function deepMergeData(target, patch) {
  if (!patch || typeof patch !== 'object') return;
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object' && !Array.isArray(target[k])) {
      deepMergeData(target[k], v);
    } else {
      target[k] = v;
    }
  }
}

export function initAiDock(ctx) {
  const dock = document.getElementById('aiDock');
  const bar = dock?.querySelector('.ai-dock-bar');
  const drawer = document.getElementById('aiDrawer');
  const settingsPop = document.getElementById('aiSettingsPop');
  const messagesEl = document.getElementById('aiMessages');
  const quickChipsEl = document.getElementById('aiQuickChips');
  const slideTagEl = document.getElementById('aiSlideTag');
  const engineTagEl = document.getElementById('aiEngineTag');
  const inputEl = document.getElementById('aiChatInput');
  const voiceStatusEl = document.getElementById('aiVoiceStatus');
  const btnMic = document.getElementById('btnAiMic');
  const btnSend = document.getElementById('btnAiSend');
  const btnToggleDrawer = document.getElementById('btnAiToggleDrawer');
  const btnSettings = document.getElementById('btnAiSettings');
  const btnMinimize = document.getElementById('btnAiMinimize');
  if (!dock) return { syncSlideContext() {} };

  let aiConfig = { voiceEngine: 'browser', hasLocalWhisper: false, autoSendVoice: true, effectiveSource: 'none' };
  let chatHistory = [];
  let isBusy = false;

  // Voice recording state
  let isRecording = false;
  let mediaRecorder = null;
  let mediaStream = null;
  let audioChunks = [];
  let speechRec = null;
  let recTimer = null;
  let recSec = 0;

  async function refreshAiConfig() {
    try {
      const r = await fetch('api/ai/config');
      const j = await r.json();
      if (j.ok && j.config) {
        aiConfig = j.config;
        const modeEl = document.getElementById('aiCfgMode');
        const localAgentEl = document.getElementById('aiCfgLocalAgent');
        const autoCopyEl = document.getElementById('aiCfgAutoCopyHost');
        const detectedBadge = document.getElementById('aiDetectedBadge');
        const curMode = aiConfig.mode || 'host-session';
        if (modeEl) modeEl.value = curMode;
        if (localAgentEl) localAgentEl.value = aiConfig.localAgent || 'auto';
        if (autoCopyEl) autoCopyEl.checked = aiConfig.autoCopyHostPrompt !== false;
        document.getElementById('aiCfgBaseUrl').value = aiConfig.customBaseUrl || '';
        document.getElementById('aiCfgModel').value = aiConfig.customModel || '';
        document.getElementById('aiCfgKey').value = aiConfig.hasCustomKey ? '********' : '';
        const voiceSel = document.getElementById('aiCfgVoice');
        if (voiceSel) {
          voiceSel.value = (aiConfig.voiceEngine === 'whisper' && aiConfig.hasLocalWhisper === false)
            ? 'browser'
            : (aiConfig.voiceEngine || 'browser');
        }
        document.getElementById('aiCfgAutoSend').checked = aiConfig.autoSendVoice !== false;
        const hostName = aiConfig.hostAgent?.name || '当前宿主 Agent';
        if (detectedBadge) {
          detectedBadge.textContent = curMode === 'host-session'
            ? `已联动宿主 · ${hostName}`
            : (aiConfig.activeAgentName ? `独立 CLI · ${aiConfig.activeAgentName}` : '本地快轨模式');
        }
        engineTagEl.textContent = aiConfig.effectiveSource === 'custom'
          ? `自定义: ${aiConfig.effectiveModel || 'LLM'}`
          : (curMode === 'host-session'
            ? `当前宿主 · ${hostName}`
            : (aiConfig.activeAgentName ? `本机 Agent · ${aiConfig.activeAgentName}` : '本地指令快轨'));
      }
    } catch (_) {}
  }

  function syncSlideContext() {
    const slide = ctx.getCurrentSlide();
    const idx = ctx.getCurrentIdx();
    if (!slide) return;
    slideTagEl.textContent = `P${String(idx + 1).padStart(2, '0')} · ${slide.type}`;
    quickChipsEl.innerHTML = '';
    quickPromptsForSlide(slide).forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'insp-chip';
      b.textContent = p;
      b.addEventListener('click', () => {
        inputEl.value = p;
        sendMessage(p);
      });
      quickChipsEl.appendChild(b);
    });
  }

  function appendBubble(role, text, { actionCount = 0, needConfig = false, handoffPrompt = '', canDispatchAntigravity = false, rawMsg = '' } = {}) {
    const row = document.createElement('div');
    row.className = `ai-msg ${role}`;
    const bubble = document.createElement('div');
    bubble.className = 'ai-bubble';
    bubble.textContent = text;
    row.appendChild(bubble);

    if (role === 'assistant' && (actionCount > 0 || needConfig || handoffPrompt)) {
      const meta = document.createElement('div');
      meta.className = 'ai-msg-actions';
      if (actionCount > 0) {
        meta.innerHTML = `<span style="display:inline-flex;align-items:center;gap:4px;">${iconHtml('check', 'sm')} 已执行 ${actionCount} 项修改</span><button type="button" class="qa-btn" style="height:22px;font-size:10.5px;padding:0 9px;">${iconHtml('undo', 'sm')} 撤销本次修改</button>`;
        meta.querySelector('button').addEventListener('click', () => ctx.doUndo());
      } else if (handoffPrompt) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'qa-btn primary';
        copyBtn.style.cssText = 'height:24px;font-size:11px;padding:0 10px;';
        copyBtn.textContent = '复制直贴当前对话';
        copyBtn.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(handoffPrompt); ctx.showToast('已复制指令，直接在当前宿主对话框 ⌘V 发送即可', 2400); }
          catch (_) { ctx.showToast('请手动复制该条指令到当前对话'); }
        });
        meta.appendChild(copyBtn);
        if (canDispatchAntigravity) {
          const agyBtn = document.createElement('button');
          agyBtn.type = 'button';
          agyBtn.className = 'qa-btn';
          agyBtn.style.cssText = 'height:24px;font-size:11px;padding:0 10px;';
          agyBtn.textContent = '✦ Antigravity 后台直执';
          agyBtn.addEventListener('click', async () => {
            agyBtn.disabled = true;
            agyBtn.textContent = '派发中...';
            try {
              const r = await fetch('api/ai/dispatch-host', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  message: rawMsg || handoffPrompt,
                  slide: ctx.getCurrentSlide(),
                  slideIndex: ctx.getCurrentIdx(),
                  slideCount: ctx.getDeck().slides.length,
                  deckMeta: ctx.getDeck().meta,
                  createAntigravityTask: true,
                }),
              });
              const res = await r.json();
              if (res.antigravityConvId) {
                agyBtn.textContent = '✓ 已派发至 Antigravity';
                ctx.showToast('已派发至 Antigravity 联动会话执行', 2600);
              } else {
                agyBtn.textContent = '已写入会话收件箱';
              }
            } catch (_) {
              agyBtn.textContent = '派发失败，请 ⌘V 发送';
            }
          });
          meta.appendChild(agyBtn);
        }
      } else if (needConfig) {
        meta.innerHTML = `<button type="button" class="qa-btn primary" style="height:24px;font-size:11px;padding:0 10px;">${iconHtml('sliders', 'sm')} 打开引擎设置</button>`;
        meta.querySelector('button').addEventListener('click', () => {
          drawer.classList.remove('open');
          settingsPop.classList.add('open');
          attachLensToElement(settingsPop);
        });
      }
      row.appendChild(meta);
    }

    messagesEl.appendChild(row);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function executeAiActions(actions, targetSlide = null) {
    if (!Array.isArray(actions) || !actions.length) return 0;
    const slide = targetSlide || ctx.getCurrentSlide();
    let applied = 0;
    let pushedUndo = false;
    const ensureOnceUndo = () => {
      if (!pushedUndo && ctx.pushUndo) { ctx.pushUndo(); pushedUndo = true; }
    };
    let needRerenderAll = false;
    let needSyncToc = false;
    actions.forEach((act) => {
      if (!act || !act.type) return;
      if (act.type === 'patch_slide_data' && act.patch && slide) {
        ensureOnceUndo();
        deepMergeData(slide.data, act.patch);
        if (slide.type === 'T03') needSyncToc = true;
        applied++;
      } else if (act.type === 'set_global') {
        if (act.theme) { ctx.applyGlobalTheme(act.theme); applied++; }
        if (act.logoMode) {
          ensureOnceUndo();
          ctx.getDeck().global.logoMode = act.logoMode;
          needRerenderAll = true;
          applied++;
        }
      } else if (act.type === 'set_meta' && act.footerEn) {
        ensureOnceUndo();
        ctx.getDeck().meta.footerEn = act.footerEn;
        needRerenderAll = true;
        applied++;
      } else if (act.type === 'add_annotation' && act.annotation && slide) {
        ensureOnceUndo();
        slide.annotations = slide.annotations || [];
        const ann = { id: uid('ann'), color: '#FF3B30', ...act.annotation };
        if (!ann.label && ann.text) { ann.label = ann.text; delete ann.text; }
        slide.annotations.push(ann);
        applied++;
      } else if (act.type === 'add_t09_legend_vector' && slide?.type === 'T09') {
        ensureOnceUndo();
        const lgId = uid('lg');
        slide.data.legendLines = slide.data.legendLines || [];
        slide.data.vectors = slide.data.vectors || [];
        const lg = { id: lgId, kind: 'line', color: '#00E5FF', width: 5, dash: 'solid', arrow: true, visible: true, label: 'AI 新增动线', ...(act.legend || {}) };
        slide.data.legendLines.push(lg);
        if (act.vector?.points?.length) {
          slide.data.vectors.push({ id: uid('vec'), legendId: lgId, kind: lg.kind, color: lg.color, width: lg.width, dash: lg.dash, arrow: !!lg.arrow, smooth: !!lg.smooth, points: act.vector.points, label: act.vector.label || '' });
        }
        applied++;
      } else if (act.type === 'switch_plant_region' && act.region && slide?.type === 'T11B') {
        ctx.switchPlantRegion(slide, act.region);
        applied++;
      } else if (act.type === 'slide_op') {
        if (act.op === 'goto' && Number.isFinite(act.index)) ctx.goTo(act.index);
        else if (act.op === 'show' && slide) { ensureOnceUndo(); slide.hidden = false; needRerenderAll = true; needSyncToc = true; }
        else if (act.op === 'hide' && slide) { ensureOnceUndo(); slide.hidden = true; needRerenderAll = true; needSyncToc = true; }
        else if (act.op === 'dup' || act.op === 'fav') ctx.handleSlideOp(act.op, ctx.getCurrentIdx());
        applied++;
      } else if (act.type === 'insert_slide' && act.slideType) {
        ctx.insertSlideByType(act.slideType, act.t09Mode);
        applied++;
      }
    });
    if (pushedUndo && ctx.afterBatchChange) {
      ctx.afterBatchChange({ rerenderAll: needRerenderAll, syncToc: needSyncToc });
    }
    syncSlideContext();
    return applied;
  }

  async function sendMessage(rawText) {
    const msg = String(rawText ?? inputEl.value).trim();
    if (!msg || isBusy) return;
    inputEl.value = '';
    dock.classList.remove('minimized');
    settingsPop.classList.remove('open');
    drawer.classList.add('open');

    appendBubble('user', msg);
    chatHistory.push({ role: 'user', content: msg });

    isBusy = true;
    bar.classList.add('thinking');
    btnSend.disabled = true;
    btnSend.innerHTML = '<span>思考中...</span>';
    try {
      const deck = ctx.getDeck();
      const slide = ctx.getCurrentSlide();
      const r = await fetch('api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msg,
          slide,
          slideIndex: ctx.getCurrentIdx(),
          slideCount: deck.slides.length,
          deckMeta: deck.meta,
          deckGlobal: deck.global,
          history: chatHistory.slice(-6),
        }),
      });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (ctx.getDeck() !== deck || (slide && !deck.slides?.includes(slide))) {
        appendBubble('assistant', '请求期间页面或工程已切换，已忽略过期操作。');
        return;
      }
      const count = executeAiActions(j.actions || [], slide);
      if (j.handoffPrompt && j.autoCopyHostPrompt !== false) {
        try { await navigator.clipboard.writeText(j.handoffPrompt); } catch (_) {}
      }
      appendBubble('assistant', j.reply || '已完成处理。', {
        actionCount: count,
        needConfig: !!j.needConfig,
        handoffPrompt: j.handoffPrompt || '',
        canDispatchAntigravity: !!j.canDispatchAntigravity,
        rawMsg: msg,
      });
      chatHistory.push({ role: 'assistant', content: j.reply || '' });
      if (count > 0) ctx.showToast(`AI 已完成 ${count} 项修改（Ctrl+Z 可撤销）`);
      else if (j.handoffPrompt) ctx.showToast(`已联动当前宿主「${j.hostAgent?.name || 'Agent'}」并复制指令（⌘V 直贴当前对话）`, 2800);
    } catch (err) {
      appendBubble('assistant', `请求失败：${err.message}`, { needConfig: true });
    } finally {
      isBusy = false;
      bar.classList.remove('thinking');
      btnSend.disabled = false;
      btnSend.innerHTML = `${iconHtml('send')}<span>发送</span>`;
    }
  }

  // ---------- 双引擎语音识别（本地 GPU Whisper / 浏览器实时语音） ----------
  function setRecordingUi(on, statusText = '', stream = null) {
    isRecording = on;
    btnMic.classList.toggle('recording', on);
    bar.classList.toggle('recording', on);
    voiceStatusEl.textContent = statusText;
    voiceStatusEl.classList.toggle('show', !!statusText);
    if (on) startVoiceWave(stream);
    else stopVoiceWave();
  }

  async function startWhisperRecording() {
    if (!navigator.mediaDevices?.getUserMedia) {
      ctx.showToast('当前浏览器不支持麦克风录音，请改用 Chrome / Edge 打开 http://127.0.0.1:5380');
      return;
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      mediaRecorder = new MediaRecorder(mediaStream, { mimeType });
      audioChunks = [];
      mediaRecorder.ondataavailable = (ev) => { if (ev.data.size > 0) audioChunks.push(ev.data); };
      mediaRecorder.onstop = async () => {
        clearInterval(recTimer);
        if (mediaStream) { mediaStream.getTracks().forEach((t) => t.stop()); mediaStream = null; }
        const blob = new Blob(audioChunks, { type: mimeType });
        if (blob.size < 400) { setRecordingUi(false, ''); return; }
        setRecordingUi(false, '本地 Whisper 识别中...');
        try {
          const r = await fetch('api/ai/asr', { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: blob });
          const j = await r.json();
          setRecordingUi(false, '');
          if (j.ok && j.text) {
            inputEl.value = j.text;
            inputEl.focus();
            if (aiConfig.autoSendVoice !== false) sendMessage(j.text);
            else ctx.showToast('语音转写完成，按 Enter 发送修改');
          } else {
            ctx.showToast(`语音识别未检测到清晰人声${j.error ? `：${j.error}` : ''}`);
          }
        } catch (err) {
          setRecordingUi(false, '');
          ctx.showToast(`本地语音识别失败：${err.message}`);
        }
      };
      mediaRecorder.start();
      recSec = 0;
      setRecordingUi(true, '聆听中 0s · 再点停', mediaStream);
      recTimer = setInterval(() => {
        recSec++;
        voiceStatusEl.textContent = `录音 ${recSec}s · 再点停`;
      }, 1000);
    } catch (err) {
      setRecordingUi(false, '');
      ctx.showToast(`无法开启麦克风：${err.message}`);
    }
  }

  function startBrowserSpeech() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      startWhisperRecording();
      return;
    }
    speechRec = new SR();
    speechRec.lang = 'zh-CN';
    speechRec.interimResults = true;
    speechRec.continuous = false;
    let finalText = '';
    setRecordingUi(true, '聆听中...');
    speechRec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const tr = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finalText += tr;
        else interim += tr;
      }
      inputEl.value = (finalText + interim).trim();
    };
    speechRec.onerror = (ev) => {
      setRecordingUi(false, '');
      if (ev.error === 'network') {
        if (aiConfig.hasLocalWhisper) {
          ctx.showToast('浏览器云端语音不可达，自动切换本地离线 GPU Whisper 录音！', 2600);
          startWhisperRecording();
        } else {
          ctx.showToast('浏览器语音服务暂不可达（请检查网络或麦克风权限），可直接输入文字指令', 3200);
        }
      } else if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        ctx.showToast('请在浏览器地址栏允许麦克风权限后再试', 2800);
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        ctx.showToast(`语音识别中断：${ev.error}`);
      }
    };
    speechRec.onend = () => {
      setRecordingUi(false, '');
      const text = inputEl.value.trim();
      if (text && aiConfig.autoSendVoice !== false) sendMessage(text);
    };
    speechRec.start();
  }

  function toggleVoiceRecording() {
    dock.classList.remove('minimized');
    if (isRecording) {
      if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
      if (speechRec) { try { speechRec.stop(); } catch (_) {} speechRec = null; }
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (aiConfig.voiceEngine === 'browser' || (!aiConfig.hasLocalWhisper && SR)) {
      if (aiConfig.voiceEngine === 'whisper' && !aiConfig.hasLocalWhisper) {
        ctx.showToast('本机未安装 faster-whisper，已自动切换为浏览器实时语音', 2200);
      }
      startBrowserSpeech();
    } else if (aiConfig.hasLocalWhisper) {
      startWhisperRecording();
    } else {
      ctx.showToast('当前浏览器不支持实时语音，且本机未安装 faster-whisper，请直接输入文字指令', 3000);
    }
  }

  // 事件绑定
  btnMic.addEventListener('click', toggleVoiceRecording);
  btnSend.addEventListener('click', () => sendMessage());
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  btnToggleDrawer.addEventListener('click', () => {
    dock.classList.remove('minimized');
    settingsPop.classList.remove('open');
    drawer.classList.toggle('open');
    if (drawer.classList.contains('open')) attachLensToElement(drawer);
    syncSlideContext();
  });
  document.getElementById('btnAiCloseDrawer').addEventListener('click', () => drawer.classList.remove('open'));
  document.getElementById('btnAiClear').addEventListener('click', () => { chatHistory = []; messagesEl.innerHTML = ''; });
  btnSettings.addEventListener('click', () => {
    dock.classList.remove('minimized');
    drawer.classList.remove('open');
    settingsPop.classList.toggle('open');
    if (settingsPop.classList.contains('open')) attachLensToElement(settingsPop);
    refreshAiConfig();
  });
  document.getElementById('btnAiCloseCfg').addEventListener('click', () => settingsPop.classList.remove('open'));
  btnMinimize.addEventListener('click', () => {
    const min = dock.classList.toggle('minimized');
    btnMinimize.innerHTML = iconHtml(min ? 'plus' : 'minus');
    if (min) { drawer.classList.remove('open'); settingsPop.classList.remove('open'); }
  });

  document.querySelectorAll('#aiProviderPresets [data-prov]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = PROVIDER_PRESETS[btn.dataset.prov];
      if (!p) return;
      document.getElementById('aiCfgMode').value = 'custom';
      document.getElementById('aiCfgBaseUrl').value = p.baseUrl;
      document.getElementById('aiCfgModel').value = p.model;
    });
  });

  document.getElementById('btnAiSaveCfg').addEventListener('click', async () => {
    const payload = {
      mode: document.getElementById('aiCfgMode')?.value || 'host-session',
      localAgent: document.getElementById('aiCfgLocalAgent')?.value || 'auto',
      autoCopyHostPrompt: document.getElementById('aiCfgAutoCopyHost')?.checked !== false,
      baseUrl: document.getElementById('aiCfgBaseUrl').value,
      model: document.getElementById('aiCfgModel').value,
      apiKey: document.getElementById('aiCfgKey').value,
      voiceEngine: document.getElementById('aiCfgVoice').value,
      autoSendVoice: document.getElementById('aiCfgAutoSend').checked,
    };
    const r = await fetch('api/ai/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const j = await r.json();
    if (j.ok) {
      await refreshAiConfig();
      settingsPop.classList.remove('open');
      ctx.showToast('AI 模型与语音配置已保存');
    }
  });

  // 快捷键 Alt+M 快捷启停语音修改
  document.addEventListener('keydown', (e) => {
    if(e.defaultPrevented || e.isComposing || document.querySelector('.modal-backdrop.open, #aiImgPopover:not([hidden])')) return;
    if (e.altKey && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleVoiceRecording();
    }
  });

  refreshAiConfig();
  return { syncSlideContext };
}
