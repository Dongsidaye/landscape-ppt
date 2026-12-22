/* ==========================================================================
   主创汇报讲稿 / 演讲者备注生成引擎 (server/speaker-notes.mjs)
   - 基于 16 类景观母版的真实数据结构，零延迟提炼 25~45 秒专业主创汇报说辞
   - 支持单页生成、全册缺失页批量补全，以及按需调用本机宿主 Agent 润色
   - 讲稿存于 slide.speakerNotes，同时同步导出到：
     1) 全屏演示模式提词卡 (N 键)
     2) 讲义 PDF (handout 模式)
     3) 原生 OOXML PowerPoint notesSlides
   ========================================================================== */

import { execFile } from 'node:child_process';
import { detectLocalAgents } from './ai-assistant.mjs';

function clean(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function listNonEmpty(arr = [], limit = 5) {
  return (arr || []).map((x) => clean(x)).filter(Boolean).slice(0, limit);
}

export function buildStructuredSlideNotes(slide, { slideIndex = 0, totalSlides = 1, deck = {}, nextSlide = null } = {}) {
  const d = slide?.data || {};
  const project = clean(deck?.meta?.title || '本项目');
  const stage = clean(deck?.meta?.stage || '景观方案');
  const title = clean(d.titleZh || d.titleLine1 || slide?.type || '本页');
  const nextTitle = nextSlide ? clean(nextSlide.data?.titleZh || nextSlide.data?.titleLine1 || '') : '';
  const transition = nextTitle ? `接下来我们切入「${nextTitle}」。` : '以上就是本部分的核心呈现。';

  switch (slide?.type) {
    case 'T01': {
      const sub = clean(d.subtitle || stage);
      return `各位领导好，今天向大家汇报「${project}」${sub}。整套方案围绕场地特征、空间骨架与可落地的产品价值展开，下面先快速过一遍整体汇报脉络。`;
    }
    case 'T02': {
      const items = (d.items || []).map((it) => clean(it.name)).filter(Boolean);
      const listStr = items.length ? `共分为${items.length}大板块：${items.join('、')}` : '涵盖前期策略、总图系统与核心节点展示';
      return `本次汇报${listStr}。我们会先明确核心定调与总图骨架，再重点展开高感知节点与落地配置。`;
    }
    case 'T03':
    case 'T04': {
      const badge = clean(d.badge || '');
      const sub = clean(d.subtitleZh || d.subtitleEn || '');
      return `现在进入${badge ? `第${badge}篇章：` : ''}「${title}」${sub ? `（${sub}）` : ''}。这一部分重点回应前期核心诉求与空间体验落地。${transition}`;
    }
    case 'T05A': {
      const rows = (d.items || d.rows || []).map((r) => clean(typeof r === 'string' ? r : (r.topic || r.title || r.issue))).filter(Boolean);
      return `首先回顾上轮评审纪要，共梳理 ${rows.length || '若干'} 项核心意见${rows.length ? `，重点涉及${rows.slice(0, 3).join('、')}` : ''}。本轮已在对应图纸与节点中逐条闭环落实。${transition}`;
    }
    case 'T05B':
    case 'T06': {
      const cards = (d.cards || d.items || []).map((c) => clean(c.title || c.issue || c.topic)).filter(Boolean);
      return `本页为修改前后图文闭环对照${cards.length ? `，重点呈现「${cards.slice(0, 3).join('、')}」的优化前后对比` : ''}。左侧保留上轮问题基线，右侧为调整后的最新方案与成本/体验增益。${transition}`;
    }
    case 'T07A':
    case 'T07B': {
      const desc = clean(d.desc || d.body || (d.cols || []).map((c) => c.title).filter(Boolean).join('、'));
      return `关于设计理念与文化转译，我们提炼出「${title}」这一核心意境${desc ? `，通过${desc.slice(0, 60)}将在地气质转译为可感知的景观语言` : ''}。${transition}`;
    }
    case 'T08': {
      const tags = (d.scenes || d.items || []).map((x) => clean(x.label || x.title)).filter(Boolean);
      return `基于项目客群画像，我们从功能、审美与精神三层拆解日常高频场景${tags.length ? `，重点落位${tags.slice(0, 4).join('、')}等生活界面` : ''}，确保景观既具展示昭示性，也服务长期居住体验。${transition}`;
    }
    case 'T09': {
      const legends = (d.legendLines || []).map((l) => clean(l.label)).filter(Boolean);
      const isPlan = d.mode === 'plan';
      if (isPlan) {
        return `这是「${project}」最新景观总平面图。整体以清晰轴线串联归家礼序与中心花园，${legends.length ? `重点节点包括${legends.slice(0, 5).join('、')}等` : '兼顾示范区昭示性与大区长期静谧体验'}。${transition}`;
      }
      return `本页为「${title}」专项矢量分析，基于同一张总平底图叠加梳理${legends.length ? `：左侧图例对应${legends.slice(0, 4).join('、')}` : '核心动线与分区关系'}，确保流线清晰、安全合规且无交叉干扰。${transition}`;
    }
    case 'T10': {
      const note = clean(d.noteBody || d.desc || d.subtitleZh || '');
      return `现在看到的是核心节点「${title}」的效果呈现${note ? `。设计上${note.slice(0, 75)}` : '，通过水景、景墙、归家连廊与精致植栽的层次围合，强化第一眼辨识度与归家仪式感'}。右下角同步标示了本视点在总平中的精确落位。${transition}`;
    }
    case 'T11A': {
      const caps = (d.images || d.items || []).map((x) => clean(x.cap || x.label)).filter(Boolean);
      return `本页汇总「${title}」的意向与材质选型${caps.length ? `，包含${caps.slice(0, 4).join('、')}等关键细部控制` : '，通过克制统一的石材、金属与光影质感，确保全区调性一致且便于施工落地'}。${transition}`;
    }
    case 'T11B': {
      const reg = clean(d.regionLabel || '本土');
      const plants = (d.rows || []).flatMap((r) => (r.items || []).map((i) => clean(i.name))).filter(Boolean);
      return `苗木配置严格遵循「${reg}」气候带适生原则，按庭荫树、林带树与造景树三层骨架选型${plants.length ? `，核心树种涵盖${plants.slice(0, 5).join('、')}等` : ''}，兼顾成景速度、季相变化与后期养护成本。${transition}`;
    }
    case 'T12': {
      const rows = (d.rows || d.summaryRows || []).length;
      return `本页为景观成本与配置指标汇总${rows ? `（共 ${rows} 项核心分项）` : ''}。我们在重点门厅与示范区保持高感知投入，在次级宅间优化铺装与苗木规格，实现整体造价可控与溢价最大化。${transition}`;
    }
    case 'T13': {
      return `以上为「${project}」${stage}的全部汇报内容，感谢各位领导聆听，欢迎提出宝贵修改意见，我们现场记录并逐项落实。`;
    }
    case 'T14': {
      const metrics = (d.metrics || []).map((m) => clean(`${m.label || ''}${m.value || ''}`)).filter(Boolean);
      return `从区位与基地解读来看${metrics.length ? `，核心规划指标为${metrics.slice(0, 4).join('、')}` : ''}。我们顺应城市界面与周边生态资源，在红线内外建立有节奏的过渡缓冲。${transition}`;
    }
    case 'T15': {
      const cols = (d.columns || d.pillars || []).map((c) => clean(c.title || c.head)).filter(Boolean);
      return `围绕项目定位，我们提炼出${cols.length || '多'}大核心产品价值主张${cols.length ? `：${cols.join('、')}` : ''}，将策略直接转化为可看、可用、可传播的空间卖点。${transition}`;
    }
    case 'T16': {
      const metrics = (d.metrics || []).map((m) => clean(`${m.label || ''}${m.value || ''}`)).filter(Boolean);
      return `本页聚焦「${title}」节点放大平面与尺度控制${metrics.length ? `（${metrics.slice(0, 3).join('、')}）` : ''}，结合右侧细部氛围意向，明确铺装模数、高差衔接与停留尺度的落地边界。${transition}`;
    }
    default: {
      const parts = listNonEmpty([d.subtitleZh, d.desc, d.body], 2).join('；');
      return `本页展示「${title}」（第 ${slideIndex + 1}/${totalSlides} 页）${parts ? `，核心要点为：${parts.slice(0, 80)}` : ''}。${transition}`;
    }
  }
}

async function polishWithLocalAgent(draft, slide, deck, timeoutMs = 20000) {
  const agents = detectLocalAgents();
  const agy = agents.find((a) => a.id === 'agy' && a.authenticated) || agents.find((a) => a.authenticated);
  if (!agy) return null;

  const prompt = [
    '你是一位顶尖住宅景观设计总监。请把下面这页汇报讲稿草稿润色成自然、克制、专业、适合 25~40 秒口播的中文汇报讲稿（纯文本 1~2 段，不要标题、不要项目符号、不要引号、不要 Markdown）。',
    `项目：${clean(deck?.meta?.title || '景观方案')}；页型：${slide?.type || ''}`,
    `草稿：${draft}`,
  ].join('\n');

  const args = agy.id === 'agy'
    ? ['--output-format', 'text', '--mode', 'plan', '-p', prompt]
    : (agy.id === 'codex'
        ? ['exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-c', 'mcp_servers={}', prompt]
        : null);
  if (!args) return null;

  return await new Promise((resolve) => {
    const child = execFile(agy.bin, args, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 512 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      const txt = String(stdout || '').replace(/^```[\s\S]*?\n|```$/g, '').trim();
      if (!txt || txt.length < 20 || txt.length > 900) return resolve(null);
      resolve(txt);
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end();
  });
}

export async function generateSpeakerNotes({ deck, slideIndex, allMissing = false, useAi = false }) {
  const slides = deck?.slides || [];
  if (allMissing) {
    const updates = [];
    const visible = slides.map((s, idx) => ({ s, idx })).filter((x) => !x.s.hidden);
    for (let vi = 0; vi < visible.length; vi++) {
      const { s, idx } = visible[vi];
      if (clean(s.speakerNotes)) continue;
      const nextSlide = visible[vi + 1]?.s || null;
      const notes = buildStructuredSlideNotes(s, { slideIndex: idx, totalSlides: slides.length, deck, nextSlide });
      updates.push({ slideIndex: idx, slideId: s.id, notes });
    }
    return { ok: true, mode: 'batch', source: 'structured', updatedCount: updates.length, updates };
  }

  const idx = Math.max(0, Math.min(slides.length - 1, Number(slideIndex) || 0));
  const slide = slides[idx];
  if (!slide) throw new Error('无效页面索引');
  const nextSlide = slides.slice(idx + 1).find((s) => !s.hidden) || null;
  const draft = buildStructuredSlideNotes(slide, { slideIndex: idx, totalSlides: slides.length, deck, nextSlide });

  if (useAi) {
    const polished = await polishWithLocalAgent(draft, slide, deck);
    if (polished) {
      return { ok: true, mode: 'single', source: 'host-ai', slideIndex: idx, slideId: slide.id, notes: polished };
    }
  }
  return { ok: true, mode: 'single', source: 'structured', slideIndex: idx, slideId: slide.id, notes: draft };
}
