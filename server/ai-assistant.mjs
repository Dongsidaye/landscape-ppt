/* ==========================================================================
   Studio 本机 AI Agent 语音改页与离线语音转写引擎 (server/ai-assistant.mjs)
   - 默认零配置直连本机已登录的 AI Agent CLI（优先 Codex CLI / Claude Code / Gemini CLI），
     无需手动填写任何 API Key！
   - 极速本地指令快轨（常见改字/换皮肤/压暗/指北针/换苗木/翻页/插页 <5ms 秒响应）
   - 保留可选高级自定义 OpenAI 兼容接口（默认折叠，不打扰使用）
   - 集成懒加载常驻 Python faster-whisper-large-v3-turbo 语音引擎（国内离线稳）
   ========================================================================== */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LIBRARY_DIR } from './library.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASR_WORKER_SCRIPT = path.join(HERE, 'asr_worker.py');

function getConfigPath(libraryDir = DEFAULT_LIBRARY_DIR) {
  return path.join(libraryDir, '.ai-config.json');
}

// 缓存本机已安装的 CLI Agent 检测结果，避免每次请求重复扫描 PATH
let cachedAgents = null;

function commandExists(cmd) {
  const probe = process.platform === 'win32'
    ? spawnSync('where.exe', [cmd], { encoding: 'utf-8', windowsHide: true })
    : spawnSync('which', [cmd], { encoding: 'utf-8' });
  if (probe.status !== 0 || !probe.stdout) return null;
  const lines = probe.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  // Windows 优先挑选 .exe 或 .cmd，规避 .ps1 直接 spawn 失败
  const best = lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) || lines[0];
  return best || null;
}

export function detectHostAgent() {
  const convId = String(
    process.env.ANTIGRAVITY_CONVERSATION_ID
    || process.env.WORKBUDDY_SESSION_ID
    || process.env.CODEX_THREAD_ID
    || process.env.CLAUDE_SESSION_ID
    || process.env.LANDSCAPE_PPT_SESSION_ID
    || ''
  ).trim();
  const hasAntigravityLs = !!(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);
  const callbackUrl = String(process.env.LANDSCAPE_HOST_CALLBACK_URL || '').trim();

  const explicit = String(process.env.LANDSCAPE_PPT_HOST_AGENT || '').trim().toLowerCase();
  if (explicit) {
    const names = {
      agy: 'Antigravity (反重力)',
      antigravity: 'Antigravity (反重力)',
      workbuddy: 'WorkBuddy',
      codex: 'Codex',
      claude: 'Claude Code',
      gemini: 'Gemini CLI',
      cursor: 'Cursor',
    };
    const id = explicit === 'antigravity' ? 'agy' : explicit;
    return { id, name: names[explicit] || explicit, conversationId: convId, hasAntigravityLs, callbackUrl };
  }
  if (process.env.ANTIGRAVITY_AGENT || process.env.ANTIGRAVITY_CONVERSATION_ID || process.env.ANTIGRAVITY_LS_ADDRESS || process.env.AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP) {
    return { id: 'agy', name: 'Antigravity (反重力)', conversationId: convId, hasAntigravityLs, callbackUrl };
  }
  if (process.env.WORKBUDDY_SESSION_ID || process.env.WORKBUDDY_AGENT || process.env.WORKBUDDY_HOME) {
    return { id: 'workbuddy', name: 'WorkBuddy', conversationId: convId, hasAntigravityLs: false, callbackUrl };
  }
  if (process.env.CODEX_THREAD_ID || process.env.CODEX_HOME || process.env.OPENAI_CODEX) {
    return { id: 'codex', name: 'Codex', conversationId: convId, hasAntigravityLs: false, callbackUrl };
  }
  if (process.env.CLAUDECODE || process.env.CLAUDE_CODE_ENTRYPOINT) {
    return { id: 'claude', name: 'Claude Code', conversationId: convId, hasAntigravityLs: false, callbackUrl };
  }
  if (process.env.GEMINI_CLI) {
    return { id: 'gemini', name: 'Gemini CLI', conversationId: convId, hasAntigravityLs: false, callbackUrl };
  }
  if (process.env.CURSOR_TRACE_ID || process.env.CURSOR_SESSION_ID) {
    return { id: 'cursor', name: 'Cursor', conversationId: convId, hasAntigravityLs: false, callbackUrl };
  }
  return { id: 'host', name: '当前启动宿主 Agent', conversationId: convId, hasAntigravityLs, callbackUrl };
}

export function detectLocalAgents(force = false) {
  if (cachedAgents && !force) return cachedAgents;
  const home = os.homedir();
  const host = detectHostAgent();
  const list = [];

  let agyBin = commandExists('agy');
  if (!agyBin) {
    const localAgy = path.join(home, '.local', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy');
    if (fs.existsSync(localAgy)) agyBin = localAgy;
  }
  if (agyBin) {
    list.push({ id: 'agy', name: 'Antigravity CLI (agy)', bin: agyBin, authenticated: true });
  }

  const codexBin = commandExists('codex');
  if (codexBin) {
    const hasAuth = fs.existsSync(path.join(home, '.codex', 'auth.json'))
      || fs.existsSync(path.join(home, '.codex', 'config.toml'));
    list.push({ id: 'codex', name: 'Codex CLI', bin: codexBin, authenticated: hasAuth });
  }

  const claudeBin = commandExists('claude');
  if (claudeBin) {
    const hasAuth = fs.existsSync(path.join(home, '.claude', '.credentials.json'))
      || fs.existsSync(path.join(home, '.claude.json'));
    list.push({ id: 'claude', name: 'Claude Code', bin: claudeBin, authenticated: hasAuth });
  }

  const geminiBin = commandExists('gemini');
  if (geminiBin) {
    list.push({ id: 'gemini', name: 'Gemini CLI', bin: geminiBin, authenticated: true });
  }

  // 优先排序：1) 拉起本工作台的宿主 Agent 优先；2) 已认证的本机 Agent
  list.sort((a, b) => {
    const aHost = host && a.id === host.id ? 1 : 0;
    const bHost = host && b.id === host.id ? 1 : 0;
    if (aHost !== bHost) return bHost - aHost;
    return Number(b.authenticated) - Number(a.authenticated);
  });
  cachedAgents = list;
  return list;
}

let cachedWhisperAvail = null;
function hasLocalWhisper() {
  if (cachedWhisperAvail !== null) return cachedWhisperAvail;
  const py = commandExists('python3') || commandExists('python');
  if (!py) { cachedWhisperAvail = false; return false; }
  const probe = spawnSync(py, ['-c', 'import faster_whisper'], { encoding: 'utf-8', timeout: 3000 });
  cachedWhisperAvail = probe.status === 0;
  return cachedWhisperAvail;
}

export function loadAiConfig(libraryDir = DEFAULT_LIBRARY_DIR) {
  let saved = {};
  const fp = getConfigPath(libraryDir);
  if (fs.existsSync(fp)) {
    try { saved = JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch (_) {}
  }
  const agents = detectLocalAgents();
  const preferredAgent = saved.localAgent || 'auto';
  const resolvedAgent = preferredAgent === 'auto'
    ? (agents[0] || null)
    : (agents.find((a) => a.id === preferredAgent) || agents[0] || null);

  const hostAgent = detectHostAgent();
  const mode = saved.mode || 'host-session'; // host-session (默认直连启动本工作台的当前宿主会话) | agent | custom
  const useCustom = mode === 'custom' && saved.baseUrl && saved.apiKey;
  const effective = useCustom
    ? { source: 'custom', baseUrl: saved.baseUrl.replace(/\/+$/, ''), apiKey: saved.apiKey, model: saved.model || 'gpt-4o-mini' }
    : (mode === 'host-session'
      ? { source: 'host-session', hostAgent }
      : (resolvedAgent
        ? { source: 'local-agent', agentId: resolvedAgent.id, agentName: resolvedAgent.name, bin: resolvedAgent.bin }
        : { source: 'fast-only' }));

  return {
    mode,
    localAgent: preferredAgent,
    voiceEngine: saved.voiceEngine || (hasLocalWhisper() ? 'whisper' : 'browser'),
    hasLocalWhisper: hasLocalWhisper(),
    autoSendVoice: saved.autoSendVoice !== false,
    autoCopyHostPrompt: saved.autoCopyHostPrompt !== false,
    autoSyncEn: saved.autoSyncEn !== false,
    customBaseUrl: saved.baseUrl || '',
    customModel: saved.model || '',
    hasCustomKey: !!saved.apiKey,
    hostAgent,
    detectedAgents: agents.map((a) => ({ id: a.id, name: a.name, authenticated: a.authenticated })),
    activeAgentId: mode === 'host-session' ? (hostAgent?.id || 'host') : (resolvedAgent?.id || ''),
    activeAgentName: mode === 'host-session' ? `${hostAgent?.name || '当前宿主'} · 会话联动` : (resolvedAgent?.name || ''),
    effectiveSource: effective.source,
    effectiveModel: effective.source === 'custom'
      ? effective.model
      : (effective.source === 'host-session' ? `${hostAgent?.name || '当前宿主'} 会话` : (resolvedAgent?.name || '本地快轨')),
    _effective: effective,
  };
}

export function saveAiConfig(patch, libraryDir = DEFAULT_LIBRARY_DIR) {
  const fp = getConfigPath(libraryDir);
  let cur = {};
  if (fs.existsSync(fp)) {
    try { cur = JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch (_) {}
  }
  if (patch.mode !== undefined) cur.mode = patch.mode;
  if (patch.localAgent !== undefined) cur.localAgent = patch.localAgent;
  if (patch.voiceEngine !== undefined) cur.voiceEngine = patch.voiceEngine;
  if (patch.autoSendVoice !== undefined) cur.autoSendVoice = !!patch.autoSendVoice;
  if (patch.autoCopyHostPrompt !== undefined) cur.autoCopyHostPrompt = !!patch.autoCopyHostPrompt;
  if (patch.baseUrl !== undefined) cur.baseUrl = String(patch.baseUrl || '').trim();
  if (patch.model !== undefined) cur.model = String(patch.model || '').trim();
  if (patch.apiKey && !String(patch.apiKey).includes('****')) cur.apiKey = String(patch.apiKey).trim();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(cur, null, 2), 'utf-8');
  return loadAiConfig(libraryDir);
}

// 确定性本地极速快轨（常用语音改页指令 <5ms 秒级响应，零等待、支持 Ctrl+Z 撤销）
function tryLocalFastPath(msg, slide) {
  const s = msg.trim().replace(/[。！!？?]$/, '');
  const t = slide?.type || '';

  if (/(切换|换成|改成|使用|变).*(暖沙|桂语|天津|浅色|米色)/.test(s)) {
    return { reply: '已将全局皮肤切换为「2026 暖沙雅韵（天津桂语）」。', actions: [{ type: 'set_global', theme: 'sandstone-gold' }] };
  }
  if (/(切换|换成|改成|使用|变).*(深翠|贵阳|翡翠|墨绿)/.test(s)) {
    return { reply: '已将全局皮肤切换为「2025 深翠鎏金（贵阳C2）」。', actions: [{ type: 'set_global', theme: 'emerald-gold' }] };
  }
  if (/(切换|换成|改成|使用|变).*(玄墨|嘉兴|暖金|企划)/.test(s)) {
    return { reply: '已将全局皮肤切换为「2025 玄墨暖金（嘉兴企划）」。', actions: [{ type: 'set_global', theme: 'obsidian-amber' }] };
  }
  if (/(切换|换成|改成|使用|变).*(深海青金|莆田|青金)/.test(s)) {
    return { reply: '已将全局皮肤切换为「2025 深海青金（莆田）」，封面/章节/封底底图已同步联动。', actions: [{ type: 'set_global', theme: 'deep-teal-gold' }] };
  }
  if (/(切换|换成|改成|使用|变).*(炭黑森绿|迎恩门|森绿|绿色)/.test(s)) {
    return { reply: '已将全局皮肤切换为「2025 炭黑森绿（迎恩门）」。', actions: [{ type: 'set_global', theme: 'obsidian-green' }] };
  }
  if (/(切换|换成|改成|使用|变).*(黑金|鎏光|黑色)/.test(s)) {
    return { reply: '已将全局皮肤切换为「2026 黑金鎏光（主基准）」。', actions: [{ type: 'set_global', theme: 'black-gold' }] };
  }

  if (/(隐藏|去掉|关闭).*(logo|标志|商标)/i.test(s)) {
    return { reply: '已隐藏封面与封底的品牌 Logo。', actions: [{ type: 'set_global', logoMode: 'none' }] };
  }
  if (/(切换|使用|换成).*(topd|t\.o\.p\.d)/i.test(s)) {
    return { reply: '已将品牌 Logo 切换为「T.O.P.D 文字签」。', actions: [{ type: 'set_global', logoMode: 'topd' }] };
  }
  if (/(恢复|显示|切换).*(大风景|great|logo)/i.test(s)) {
    return { reply: '已恢复显示「Great+Landscape | 大风景集」Logo。', actions: [{ type: 'set_global', logoMode: 'great-landscape' }] };
  }

  if (/^(隐藏本页|隐藏这一页|跳过本页|先隐藏)$/.test(s)) {
    return { reply: '已隐藏当前页（导出 PPTX/PDF 时将自动跳过）。', actions: [{ type: 'slide_op', op: 'hide' }] };
  }
  if (/^(取消隐藏|显示本页|恢复显示)$/.test(s)) {
    return { reply: '已取消隐藏当前页。', actions: [{ type: 'slide_op', op: 'show' }] };
  }
  if (/^(复制本页|复制这一页|再复制一页|克隆这一页)$/.test(s)) {
    return { reply: '已复制当前页并插在下一页。', actions: [{ type: 'slide_op', op: 'dup' }] };
  }
  if (/^(收藏本页|收藏这一页|加入收藏)$/.test(s)) {
    return { reply: '已将本页加入跨项目「经典页收藏夹」。', actions: [{ type: 'slide_op', op: 'fav' }] };
  }
  const gotoM = s.match(/(?:跳到|跳转到|翻到|去|切到)第?\s*(\d+)\s*页/);
  if (gotoM) {
    const idx = Math.max(0, Number(gotoM[1]) - 1);
    return { reply: `已跳转至第 ${idx + 1} 页。`, actions: [{ type: 'slide_op', op: 'goto', index: idx }] };
  }

  const enM = s.match(/(?:把)?(?:英文副标|英文标题|英文|副标英文|subtitle)(?:改成|改为|换成|设为|写为|变成)[:：]?\s*[“"「]?(.+?)[”"」]?$/i);
  if (enM && enM[1]) {
    const val = enM[1].trim().toUpperCase();
    const field = (t === 'T01' || t === 'T03' || t === 'T04') ? 'subtitleEn' : (t === 'T07A' ? 'heroEn' : 'titleEn');
    return { reply: `已将本页英文修改为「${val}」（已同步字符均匀分布）。`, actions: [{ type: 'patch_slide_data', patch: { [field]: val } }] };
  }
  const badgeM = s.match(/(?:把)?(?:徽章|序号|章节号|编号)(?:改成|改为|换成|设为)[:：]?\s*[“"「]?(.{1,4})[”"」]?$/);
  if (badgeM && badgeM[1] && t === 'T03') {
    const val = badgeM[1].trim();
    return { reply: `已将章节徽章修改为「${val}」（目录页已自动同步）。`, actions: [{ type: 'patch_slide_data', patch: { badge: val } }] };
  }
  const footerM = s.match(/(?:把)?(?:底部页脚|英文页脚|页脚)(?:改成|改为|换成|设为)[:：]?\s*[“"「]?(.+?)[”"」]?$/);
  if (footerM && footerM[1]) {
    const val = footerM[1].trim().toUpperCase();
    return { reply: `已全局更新底部英文页脚为「${val}」。`, actions: [{ type: 'set_meta', footerEn: val }] };
  }
  const subM = s.match(/(?:把)?(?:副标题|第二行|副标|口号)(?:改成|改为|换成|设为)[:：]?\s*[“"「]?(.+?)[”"」]?$/);
  if (subM && subM[1]) {
    const val = subM[1].trim();
    const field = t === 'T01' ? 'titleLine2' : (t === 'T07A' ? 'heroSub' : 'subtitleEn');
    return { reply: `已更新副标题为「${val}」。`, actions: [{ type: 'patch_slide_data', patch: { [field]: val } }] };
  }
  const titleM = s.match(/(?:把)?(?:这页|本页|当前页)?(?:主标题|标题|案名|大标题|章节名)(?:改成|改为|换成|设为|写为|变成)[:：]?\s*[“"「]?(.+?)[”"」]?$/);
  if (titleM && titleM[1]) {
    const val = titleM[1].trim();
    const field = t === 'T01' ? 'titleLine1' : (t === 'T07A' ? 'heroTitle' : 'titleZh');
    return { reply: `已将本页标题修改为「${val}」（自动保持字符均匀分布）。`, actions: [{ type: 'patch_slide_data', patch: { [field]: val } }] };
  }
  const noteM = s.match(/(?:把)?(?:解说|说明|正文|介绍|备注)(?:改成|改为|换成|设为|写为)[:：]?\s*[“"「]?(.+?)[”"」]?$/);
  if (noteM && noteM[1] && t === 'T10') {
    return { reply: '已更新本页左上角节点说明卡片内容。', actions: [{ type: 'patch_slide_data', patch: { showNote: true, noteBody: noteM[1].trim() } }] };
  }

  if (t === 'T09') {
    if (/(取消压暗|不要压暗|变亮|恢复原色)/.test(s)) {
      return { reply: '已关闭彩平 80% 压暗遮罩。', actions: [{ type: 'patch_slide_data', patch: { dim: false } }] };
    }
    if (/(压暗|变暗)/.test(s)) {
      return { reply: '已开启彩平 80% 压暗遮罩（导出将归入总图压暗分析母版）。', actions: [{ type: 'patch_slide_data', patch: { dim: true } }] };
    }
    if (/指北针.*左下|比例尺.*左下/.test(s)) return { reply: '已将指北针与比例尺合体图签移至彩平左下角。', actions: [{ type: 'patch_slide_data', patch: { cartouchePos: 'bl' } }] };
    if (/指北针.*右上|比例尺.*右上/.test(s)) return { reply: '已将指北针与比例尺合体图签移至彩平右上角。', actions: [{ type: 'patch_slide_data', patch: { cartouchePos: 'tr' } }] };
    if (/指北针.*右下|比例尺.*右下/.test(s)) return { reply: '已将指北针与比例尺合体图签移至彩平右下角。', actions: [{ type: 'patch_slide_data', patch: { cartouchePos: 'br' } }] };
  }

  if (t === 'T11B' && /(华东|华南|华北|西南)/.test(s)) {
    const map = { '华东': 'east', '华南': 'south', '华北': 'north', '西南': 'southwest' };
    const hit = Object.keys(map).find((k) => s.includes(k));
    if (hit) {
      return { reply: `已将本页苗木矩阵自动适配为「${hit}」气候带本土树种库。`, actions: [{ type: 'switch_plant_region', region: map[hit] }] };
    }
  }

  const insM = s.match(/(?:新增|添加|插入|加)(?:一页|一张|个)?(封面|目录|章节|纪要|闭环|比对|总平|景观结构|车行|人行|消防|周界|绿地|竖向|标高|管井|二改|视线|场景|空间尺度|尺度|参观|效果图|铺装|苗木|成本|区位|基地|策略|价值柱|节点放大|放大平面)/);
  if (insM) {
    const map = {
      '封面': ['T01'], '目录': ['T02'], '章节': ['T03'], '纪要': ['T05A'], '闭环': ['T05B'], '比对': ['T06'],
      '总平': ['T09', 'plan'], '景观结构': ['T09', 'structure'], '车行': ['T09', 'vehicle'],
      '人行': ['T09', 'pedestrian'], '消防': ['T09', 'fire'], '周界': ['T09', 'boundary'], '绿地': ['T09', 'green'],
      '竖向': ['T09', 'elevation'], '标高': ['T09', 'elevation'], '管井': ['T09', 'utility'], '二改': ['T09', 'utility'],
      '视线': ['T09', 'sightline'], '场景': ['T09', 'sightline'], '空间尺度': ['T09', 'scale'], '尺度': ['T09', 'scale'],
      '参观': ['T09', 'visit'],
      '效果图': ['T10'], '铺装': ['T11A'], '苗木': ['T11B'], '成本': ['T12'],
      '区位': ['T14'], '基地': ['T14'], '策略': ['T15'], '价值柱': ['T15'], '节点放大': ['T16'], '放大平面': ['T16'],
    };
    const [st, mode] = map[insM[1]] || ['T10'];
    return {
      reply: `已在当前页之后插入一页「${insM[1]}」标准母版（${st}）。`,
      actions: [{ type: 'insert_slide', slideType: st, t09Mode: mode }],
    };
  }

  const annM = s.match(/(?:加|画|标)(?:一个|个)?(?:红框|圈注|标注)(?:写|叫|说明)?[:：]?\s*[“"「]?(.+?)[”"」]?$/);
  if (annM && annM[1]) {
    return {
      reply: `已在画面中叠加红框圈注「${annM[1].trim()}」（开启顶部“圈注”可自由拖动位置，导出 PPTX 仍为原生形状）。`,
      actions: [{ type: 'add_annotation', annotation: { kind: 'rect', color: '#FF3B30', x: 52, y: 26, w: 26, h: 24, label: annM[1].trim() } }],
    };
  }

  return null;
}

const SYSTEM_PROMPT = `你是「Landscape PPT Studio」公司住宅景观方案 PPT 专属 AI 助手，精通绿城/中交绿城系高端住宅景观设计语言（归家礼序、下沉水庭、林下疗愈、全龄社区、成本控价、消防与动线分析）。
不要调用任何工具、不要读写任何文件，直接仅基于提供的 JSON 上下文完成思考。
你必须严格只输出一个合法 JSON 对象（不要用 markdown 代码块包裹，不要有任何多余解释文字），结构如下：
{
  "reply": "1-2句简洁中文回复，告诉用户你做了什么修改",
  "actions": [
    // 支持的 action 类型（可组合 0 到多个）：
    // 1) 修改当前页数据字段（深度合并到 slide.data，保持原有字段结构，严禁破坏图片路径 src/img/bg/planImg/heroImg）：
    //    { "type": "patch_slide_data", "patch": { ... } }
    // 2) 修改全局皮肤或 Logo：
    //    { "type": "set_global", "theme": "black-gold"|"sandstone-gold"|"emerald-gold"|"obsidian-amber"|"deep-teal-gold"|"obsidian-green", "logoMode": "great-landscape"|"topd"|"none" }
    // 3) 修改底部全局英文页脚：
    //    { "type": "set_meta", "footerEn": "..." }
    // 4) 在当前页叠加轻量修改圈注（红框/圆圈/引线标注，坐标为 0..100 百分比）：
    //    { "type": "add_annotation", "annotation": { "kind": "rect"|"ellipse"|"callout", "color": "#FF3B30", "x": 50, "y": 28, "w": 24, "h": 20, "x1": 62, "y1": 22, "x2": 72, "y2": 36, "label": "标注短语" } }
    // 5) 在 T09 分析页新增一条闭环图例与对应原生矢量（坐标 0..100 百分比）：
    //    { "type": "add_t09_legend_vector", "legend": { "kind": "line"|"zone"|"dot", "color": "#00E5FF", "width": 5, "dash": "solid"|"sysDash"|"sysDot", "arrow": true, "smooth": false, "label": "图例名" }, "vector": { "points": [[20,60],[50,45],[75,35]], "label": "可选彩平标签" } }
    // 6) 切换 T11B 苗木库气候带：
    //    { "type": "switch_plant_region", "region": "east"|"south"|"north"|"southwest" }
    // 7) 页面快捷操作：
    //    { "type": "slide_op", "op": "dup"|"hide"|"show"|"fav"|"goto", "index": 0 }
    // 8) 在当前页后插入新页面：
    //    { "type": "insert_slide", "slideType": "T03"|"T05A"|"T05B"|"T06"|"T07A"|"T07B"|"T08"|"T09"|"T10"|"T11A"|"T11B"|"T12"|"T14"|"T15"|"T16", "t09Mode": "plan"|"structure"|"vehicle"|"pedestrian"|"fire"|"boundary"|"green"|"elevation"|"utility"|"sightline"|"scale"|"visit" }
  ]
}
硬规则：
- 若用户只是问建议/讨论方案且未要求改页，actions 返回空数组 []，在 reply 中给出专业建议；
- 若用户要求改标题/副标/案名/纪要/节点解说/图例/表格文字，请直接用 patch_slide_data 给出高质量、符合高端地产景观审美的改写结果，且不要修改任何图片路径；
- 英文副标题/页脚保持专业大写景观建筑术语；
- T01 封面用 titleLine1 / titleLine2 / subtitleEn；T03/T04 用 badge / titleZh / subtitleEn；T07A 用 heroTitle(4字最佳) / heroSub / heroEn；T10 用 titleZh / titleEn / showNote / noteTitle / noteBody。`;

function extractJsonObject(rawText) {
  const s = String(rawText || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : s;
  try { return JSON.parse(candidate); } catch (_) {}
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(candidate.slice(first, last + 1)); } catch (_) {}
  }
  return { reply: s || '已完成思考，但未返回结构化修改指令。', actions: [] };
}

/**
 * 直接调用本机已登录的 Agent CLI（Codex / Claude / Gemini），免填 API Key！
 */
function callLocalAgentCli(agent, fullPrompt, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const tmpDir = os.tmpdir();
    const outFile = path.join(tmpDir, `lp_agent_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}.txt`);
    let cmd = agent.bin;
    let args = [];
    let useShell = /\.(cmd|bat)$/i.test(cmd);

    if (agent.id === 'codex') {
      args = [
        'exec',
        '--skip-git-repo-check',
        '--ephemeral',
        '-s', 'read-only',
        '-c', 'model_reasoning_effort="low"',
        '-c', 'mcp_servers={}',
        '-o', outFile,
        '-',
      ];
    } else if (agent.id === 'claude') {
      args = ['-p', '--output-format', 'text', '--tools', '', '--no-session-persistence'];
    } else if (agent.id === 'agy') {
      args = ['-p'];
    } else {
      args = ['-p'];
    }

    const proc = spawn(cmd, args, {
      cwd: tmpDir,
      shell: useShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch (_) {}
      reject(new Error(`本机 ${agent.name} 响应超时（${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    proc.stdout.setEncoding('utf-8');
    proc.stderr.setEncoding('utf-8');
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (err) => { clearTimeout(timer); reject(err); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      let finalText = '';
      if (fs.existsSync(outFile)) {
        try { finalText = fs.readFileSync(outFile, 'utf-8').trim(); } catch (_) {}
        try { fs.unlinkSync(outFile); } catch (_) {}
      }
      if (!finalText) finalText = stdout.trim();
      if (code !== 0 && !finalText) {
        reject(new Error((stderr || stdout || `退出码 ${code}`).trim().slice(0, 260)));
        return;
      }
      resolve(finalText);
    });

    proc.stdin.write(fullPrompt + '\n');
    proc.stdin.end();
  });
}

function cleanTranslatedEn(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^```[a-z]*\s*/i, '').replace(/```$/i, '').trim();
  const firstLine = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0] || '';
  return firstLine.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim().toUpperCase();
}

// 景观建筑专业双语词典（仅在所有本机 Agent CLI 不可用/额度耗尽/超时时优雅兜底）
const LANDSCAPE_GLOSSARY = [
  ['设计调整对比', 'DESIGN REVISION COMPARISON'],
  ['区位与基地解读', 'SITE & CONTEXT ANALYSIS'],
  ['产品策略体系', 'PRODUCT UPGRADE STRATEGY'],
  ['景观理念溯源', 'LANDSCAPE CONCEPTUAL ORIGIN'],
  ['总体策略分析', 'MASTERPLAN & SYSTEMATIC STRATEGY'],
  ['美学启航展示', 'DEMONSTRATION AREA SHOWCASE'],
  ['大区场景解析', 'RESIDENTIAL GARDEN EXPERIENCE'],
  ['专项设计落位', 'SPECIALIZED DESIGN & DETAILS'],
  ['会议纪要', 'MEETING MINUTES'],
  ['客群分析', 'AUDIENCE PROFILE'],
  ['客群与定位分析', 'AUDIENCE & POSITIONING'],
  ['景观平面', 'LANDSCAPE MASTERPLAN'],
  ['景观总平面图', 'LANDSCAPE MASTERPLAN'],
  ['景观结构', 'LANDSCAPE STRUCTURE'],
  ['车行动线分析', 'VEHICLE CIRCULATION'],
  ['人行动线分析', 'PEDESTRIAN CIRCULATION'],
  ['消防分析', 'FIRE ACCESS ANALYSIS'],
  ['周界分析', 'BOUNDARY & FENCE'],
  ['绿地率核算', 'GREEN RATIO ANALYSIS'],
  ['竖向标高分析', 'ELEVATION & GRADING'],
  ['设备管井与二改', 'UTILITY & MODIFICATION'],
  ['视线与场景分析', 'VIEW CORRIDOR & SCENES'],
  ['空间尺度分析', 'SPATIAL SCALE ANALYSIS'],
  ['示范区参观动线', 'SHOWCASE VISIT ROUTE'],
  ['成本概算', 'COST ESTIMATION'],
  ['元素提炼', 'CULTURAL DNA EXTRACTION'],
  ['景观理念', 'LANDSCAPE PHILOSOPHY'],
  ['感谢聆听', 'HOPE YOU LIKE IT'],
  ['目录', 'CONTENTS'],
  ['下沉庭院', 'SUNKEN COURTYARD'],
  ['下沉水庭', 'SUNKEN WATER COURTYARD'],
  ['核心水院', 'CORE WATER COURTYARD'],
  ['示范区', 'DEMONSTRATION AREA'],
  ['展示区', 'EXHIBITION ZONE'],
  ['宅间花园', 'RESIDENTIAL COURTYARD'],
  ['儿童乐园', 'CHILDREN WONDERLAND'],
  ['童梦乐园', 'DREAMLAND PLAYGROUND'],
  ['春知学堂', 'NATURE DISCOVERY ACADEMY'],
  ['阳光草坪', 'SUNLIT LAWN'],
  ['风雨连廊', 'SHELTERED CORRIDOR'],
  ['礼序归家', 'CEREMONIAL HOMECOMING'],
  ['林下水庭', 'WOODLAND WATER COURTYARD'],
  ['森氧归家', 'FOREST OXYGEN HOMECOMING'],
  ['隐奢美学', 'QUIET LUXURY AESTHETICS'],
  ['森氧公园', 'FOREST OXYGEN PARK'],
  ['全龄聚场', 'ALL-AGE COMMUNITY'],
  ['内外渗透', 'SEAMLESS INTERFACE'],
  ['放大平面', 'ENLARGED PLAN'],
  ['效果表达', 'SPATIAL PERSPECTIVE'],
  ['住宅项目', 'RESIDENTIAL PROJECT'],
  ['概念方案', 'CONCEPTUAL DESIGN'],
  ['深化方案', 'DESIGN DEVELOPMENT'],
  ['终稿闭环', 'FINAL DESIGN CLOSURE'],
  ['铺装', 'PAVING'], ['苗木', 'PLANTING'], ['植物', 'BOTANICAL'], ['水景', 'WATER FEATURE'],
  ['入口', 'ENTRANCE'], ['归家', 'HOMECOMING'], ['林下', 'WOODLAND'], ['水庭', 'WATER COURTYARD'],
  ['滨水', 'WATERFRONT'], ['森居', 'FOREST LIVING'], ['山林', 'MOUNTAIN FOREST'], ['公园', 'PARK'],
  ['花园', 'GARDEN'], ['庭院', 'COURTYARD'], ['会所', 'CLUBHOUSE'], ['泳池', 'POOL'],
  ['景观', 'LANDSCAPE'], ['设计', 'DESIGN'], ['方案', 'PROPOSAL'], ['专项', 'SPECIALIZED'],
];

function fallbackTranslateLandscape(zh) {
  const s = String(zh || '').trim();
  for (const [k, v] of LANDSCAPE_GLOSSARY) {
    if (s === k) return v;
  }
  const hits = [];
  let rest = s;
  for (const [k, v] of LANDSCAPE_GLOSSARY) {
    if (rest.includes(k)) {
      hits.push(v);
      rest = rest.replaceAll(k, ' ');
    }
  }
  if (hits.length) return [...new Set(hits)].slice(0, 4).join(' · ');
  return 'LANDSCAPE ARCHITECTURAL DESIGN';
}

/**
 * 中英文同步翻译引擎：优先使用拉起本工作台的宿主 Agent / 本机已登录 Agent CLI，免填 API Key！
 */
export async function translateLandscapeZhToEn({ zhText, contextLabel = '', currentEn = '', slideType = '', libraryDir = DEFAULT_LIBRARY_DIR }) {
  const src = String(zhText || '').trim();
  if (!src) return { ok: false, error: '中文内容为空' };

  const cfg = loadAiConfig(libraryDir);
  const eff = cfg._effective;
  const host = cfg.hostAgent;
  const prompt = [
    'You are a senior architectural and residential landscape design translator for luxury Chinese residential proposals.',
    'Translate the Chinese PPT heading/phrase below into concise, refined UPPERCASE English architectural terminology (2 to 8 words max, suitable for a slide header or subtitle).',
    'STRICT RULE: Output ONLY the final uppercase English phrase on a single line. No quotes, no markdown, no Chinese, no explanation.',
    slideType ? `Slide template: ${slideType}` : '',
    contextLabel ? `Field role: ${contextLabel}` : '',
    currentEn ? `Previous English (for style reference only): ${currentEn}` : '',
    `Chinese text: ${src}`,
  ].filter(Boolean).join('\n');

  // 1) 自定义接口模式
  if (eff.source === 'custom' && eff.apiKey && eff.baseUrl) {
    try {
      const resp = await fetch(`${eff.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${eff.apiKey}` },
        body: JSON.stringify({
          model: eff.model,
          temperature: 0.2,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      const data = await resp.json();
      const raw = data?.choices?.[0]?.message?.content || '';
      const en = cleanTranslatedEn(raw);
      if (en) return { ok: true, en, provider: eff.model, hostAgent: host };
    } catch (_) {}
  }

  // 2) 本机 Agent CLI 模式（按宿主优先顺序依次尝试，单次限时 14s 防卡死）
  const agents = detectLocalAgents();
  const ordered = eff.source === 'local-agent'
    ? [agents.find((a) => a.id === eff.agentId), ...agents.filter((a) => a.id !== eff.agentId)].filter(Boolean)
    : agents;

  let lastErr = '';
  for (const agent of ordered) {
    try {
      const raw = await callLocalAgentCli(agent, prompt, 14000);
      const en = cleanTranslatedEn(raw);
      if (en && /[A-Z]/.test(en) && !/USAGE LIMIT|ERROR:/i.test(en)) {
        const viaNote = host && host.id !== agent.id
          ? `${agent.name}（宿主 ${host.name} 未安装 agy CLI，已自动接管）`
          : agent.name;
        return { ok: true, en, provider: viaNote, agentId: agent.id, hostAgent: host };
      }
    } catch (e) {
      lastErr = e.message;
    }
  }

  // 3) 若全部本机 CLI 均额度受限或超时，使用景观专业词库优雅兜底（绝不卡死或空回）
  const fallbackEn = fallbackTranslateLandscape(src);
  return {
    ok: true,
    en: fallbackEn,
    fallback: true,
    provider: `景观词库兜底（宿主 ${host?.name || '本机'} CLI 暂不可用/额度受限）`,
    reason: lastErr,
    hostAgent: host,
  };
}

export async function dispatchToHostSession({
  message,
  slide,
  slideIndex = 0,
  slideCount = 1,
  deckDir = '',
  deckMeta = {},
  createAntigravityTask = false,
}) {
  const host = detectHostAgent();
  const pageTag = `P${String((slideIndex || 0) + 1).padStart(2, '0')}/${String(slideCount || 1).padStart(2, '0')} (${slide?.type || 'Slide'}${slide?.data?.titleZh ? ` · ${slide.data.titleZh}` : ''})`;
  const deckJsonPath = deckDir ? path.join(deckDir, 'deck.json') : '';
  const handoffPrompt = `[PPT 工作台指令 · ${pageTag}] ${message}${deckJsonPath ? `\n（目标工程：${deckJsonPath}）` : ''}`;

  const entry = {
    id: `hb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    hostId: host.id,
    hostName: host.name,
    hostConversationId: host.conversationId || null,
    slideIndex,
    slideId: slide?.id || null,
    slideType: slide?.type || null,
    deckTitle: deckMeta?.title || '',
    deckJsonPath,
    message,
    handoffPrompt,
    status: 'pending',
  };

  let inboxPath = '';
  const dispatchedVia = [];
  if (deckDir) {
    try {
      inboxPath = path.join(deckDir, '.host-agent-inbox.jsonl');
      fs.appendFileSync(inboxPath, `${JSON.stringify(entry)}\n`, 'utf-8');
      dispatchedVia.push('inbox');
    } catch (_) {}
  }

  // 通用 Webhook 回调（支持 WorkBuddy / 自定义宿主 Agent 通过环境变量 LANDSCAPE_HOST_CALLBACK_URL 实时接收）
  if (host.callbackUrl) {
    try {
      const r = await fetch(host.callbackUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) dispatchedVia.push('webhook');
    } catch (_) {}
  }

  // Antigravity 官方文档接口（ConversationService/CreateConversation）：按需在同项目下派发联动执行会话
  let antigravityConvId = '';
  if (createAntigravityTask && host.hasAntigravityLs) {
    try {
      const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
      const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
      const bodyObj = {
        title: `PPT 修改 · ${pageTag}`,
        model: 'flash',
        tags: ['landscape-ppt-studio'],
        prompt: [{ text: handoffPrompt }],
      };
      if (process.env.ANTIGRAVITY_PROJECT_ID) bodyObj.projectId = process.env.ANTIGRAVITY_PROJECT_ID;
      const resp = await fetch(`http://${lsAddr}/product.v1.ConversationService/CreateConversation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrf,
        },
        body: JSON.stringify(bodyObj),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const j = await resp.json();
        antigravityConvId = j?.conversation?.id || '';
        dispatchedVia.push('antigravity-conversation');
      }
    } catch (_) {}
  }

  return {
    ok: true,
    entry,
    hostAgent: host,
    handoffPrompt,
    inboxPath,
    dispatchedVia,
    antigravityConvId,
  };
}

export async function runAiSlideChat({ message, slide, slideIndex, slideCount, deckDir = '', deckMeta, deckGlobal, history = [], libraryDir = DEFAULT_LIBRARY_DIR }) {
  const msg = String(message || '').trim();
  if (!msg) return { ok: false, error: '请输入或说出修改指令' };

  const fast = tryLocalFastPath(msg, slide);
  if (fast) return { ok: true, engine: 'local-fast', ...fast };

  const cfg = loadAiConfig(libraryDir);
  const eff = cfg._effective;

  // 默认路径：直连「启动本工作台的当前宿主 Agent 会话」（Antigravity / WorkBuddy / Codex / Claude 通用）
  if (eff.source === 'host-session') {
    const dispatched = await dispatchToHostSession({
      message: msg,
      slide,
      slideIndex,
      slideCount,
      deckDir,
      deckMeta,
      createAntigravityTask: false,
    });
    const hostName = dispatched.hostAgent?.name || '当前宿主 Agent';
    const viaWebhook = dispatched.dispatchedVia.includes('webhook');
    return {
      ok: true,
      engine: 'host-session',
      hostAgent: dispatched.hostAgent,
      handoffPrompt: dispatched.handoffPrompt,
      autoCopyHostPrompt: cfg.autoCopyHostPrompt !== false,
      canDispatchAntigravity: !!dispatched.hostAgent?.hasAntigravityLs,
      reply: viaWebhook
        ? `已直发至当前宿主「${hostName}」会话回调，并写入项目会话收件箱。`
        : `已封装为【${hostName}】当前会话联动指令（已自动写入 .host-agent-inbox.jsonl 并同步到剪贴板，直接在当前 ${hostName} 对话框 ⌘V 发送即可执行）。`,
      actions: [],
    };
  }

  const slimSlide = JSON.parse(JSON.stringify(slide || {}, (k, v) => (typeof v === 'string' && v.startsWith('data:image/') ? '[inline-image]' : v)));
  const contextText = JSON.stringify({
    currentSlideNumber: `${slideIndex + 1} / ${slideCount}`,
    slideType: slimSlide.type,
    deckMeta,
    deckGlobal: { theme: deckGlobal?.theme, logoMode: deckGlobal?.logoMode },
    slideData: slimSlide.data,
    annotations: slimSlide.annotations || [],
  });

  // 路径 A（默认优先）：直接调用本机已登录 Agent CLI，零 API 配置！
  if (eff.source === 'local-agent') {
    const histBlock = history.slice(-4).map((h) => `${h.role === 'assistant' ? '助手' : '用户'}: ${h.content}`).join('\n');
    const fullPrompt = `${SYSTEM_PROMPT}\n\n当前页面上下文 JSON：\n${contextText}${histBlock ? `\n\n最近对话：\n${histBlock}` : ''}\n\n用户指令：${msg}\n\n请只输出一个合法 JSON 对象：`;
    try {
      const rawOut = await callLocalAgentCli({ id: eff.agentId, name: eff.agentName, bin: eff.bin }, fullPrompt);
      const parsed = extractJsonObject(rawOut);
      return {
        ok: true,
        engine: `local-agent:${eff.agentId}`,
        reply: String(parsed.reply || '已由本机 Agent 完成修改。'),
        actions: Array.isArray(parsed.actions) ? parsed.actions : [],
      };
    } catch (agentErr) {
      return {
        ok: true,
        engine: 'agent-error',
        reply: `调用本机 ${eff.agentName} 失败（${agentErr.message}）。常用指令（改标题/换皮肤/压暗/指北针/插页/圈注）可直接使用本地秒级快轨，或在设置中切换其他本机 Agent。`,
        actions: [],
      };
    }
  }

  // 路径 B（仅在用户主动选择高级自定义 API 时启用）
  if (eff.source === 'custom' && eff.apiKey && eff.baseUrl) {
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'system', content: `当前页面上下文 JSON：\n${contextText}` },
      ...history.slice(-6).map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.content || '') })),
      { role: 'user', content: msg },
    ];
    try {
      const resp = await fetch(`${eff.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${eff.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: eff.model, messages, temperature: 0.35, max_tokens: 1800 }),
        signal: AbortSignal.timeout(45000),
      });
      const rawBody = await resp.text();
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const parsedResp = JSON.parse(rawBody);
      const parsed = extractJsonObject(parsedResp.choices?.[0]?.message?.content || '');
      return {
        ok: true,
        engine: `custom:${parsedResp.model || eff.model}`,
        reply: String(parsed.reply || '已按指令完成修改。'),
        actions: Array.isArray(parsed.actions) ? parsed.actions : [],
      };
    } catch (err) {
      return { ok: true, engine: 'api-error', reply: `自定义接口调用失败（${err.message}）。`, actions: [] };
    }
  }

  return {
    ok: true,
    engine: 'fast-only',
    reply: '未在本机 PATH 检测到 Codex / Claude / Gemini CLI。请先在系统登录任意本地 Agent，或直接使用本地快捷改页指令。',
    actions: [],
  };
}

// ---------- 懒加载常驻 Python faster-whisper 本地离线语音识别 ----------
let asrProc = null;
let asrBuf = '';
let asrQueue = [];

function ensureAsrWorker() {
  if (asrProc && !asrProc.killed) return asrProc;
  if (!hasLocalWhisper()) {
    throw new Error('本机未安装 Python faster-whisper，请改用浏览器实时语音');
  }
  const pyBin = commandExists('python3') || commandExists('python');
  if (!pyBin) {
    throw new Error('未检测到本机 python3 / faster-whisper，请改用浏览器实时语音');
  }
  asrProc = spawn(pyBin, ['-u', ASR_WORKER_SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
  asrProc.stdout.setEncoding('utf-8');
  asrProc.stdout.on('data', (chunk) => {
    asrBuf += chunk;
    let idx;
    while ((idx = asrBuf.indexOf('\n')) >= 0) {
      const line = asrBuf.slice(0, idx).trim();
      asrBuf = asrBuf.slice(idx + 1);
      if (!line) continue;
      const pending = asrQueue.shift();
      if (!pending) continue;
      try { pending.resolve(JSON.parse(line)); } catch (e) { pending.reject(e); }
    }
  });
  asrProc.stderr.on('data', () => {});
  asrProc.on('error', (err) => {
    asrProc = null;
    while (asrQueue.length) asrQueue.shift().reject(err);
  });
  asrProc.on('exit', () => {
    asrProc = null;
    while (asrQueue.length) asrQueue.shift().reject(new Error('ASR 进程已退出'));
  });
  return asrProc;
}

export async function transcribeAudioBuffer(audioBuf, ext = 'webm', tmpDir = os.tmpdir()) {
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmpFile = path.join(tmpDir, `voice_${Date.now().toString(36)}.${ext}`);
  fs.writeFileSync(tmpFile, audioBuf);
  try {
    const proc = ensureAsrWorker();
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('本地语音识别超时')), 45000);
      asrQueue.push({
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      proc.stdin.write(JSON.stringify({ audio_path: tmpFile }) + '\n');
    });
    return result;
  } finally {
    try { fs.unlinkSync(tmpFile); } catch (_) {}
  }
}
