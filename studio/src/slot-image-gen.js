import { archiveOldImage, syncGlobalMasterplan } from './features.js';
import { attachLensToElement } from './optical-lens.js';
import { syncAllGlassGliders, upgradeHardwareGlassButtons, upgradeLiquidSliders } from './glass-fx.js';
import { upgradeAllGlassSelects, closeGlassSelectMenu } from './glass-select.js';

const themes = {
  'black-gold':['黑金鎏光','玄武岩','暖金洗墙','镜面水庭','墨绿剪影'],
  'sandstone-gold':['暖沙雅韵','柔和晨光','浅色洞石','香槟铜','橄榄绿'],
  'emerald-gold':['深翠鎏金','雨后林雾','层叠树冠','金色径灯','翡翠水面'],
  'obsidian-amber':['玄墨暖金','琥珀灯光','柚木格栅','深色石材','明暗层次'],
  'deep-teal-gold':['深海青金','蓝调时刻','海岸岩石','滨水栈道','雾金灯带'],
  'obsidian-green':['炭黑森绿','林间光束','浅灰花岗岩','生态群落','炭黑廊架'],
};
const regions = {east:'华东',south:'华南',north:'华北',southwest:'西南',northwest:'西北',central:'华中',northeast:'东北'};
const types = {T01:'封面',T02:'目录',T03:'章节',T04:'分区',T07A:'海报',T07B:'文化',T08:'客群',T09:'总平意向',T10:'效果图',T11A:'部品',T11B:'苗木',T13:'封底',T14:'区位',T15:'策略',T16:'细节',generic:'通用'};
const api = 'api/ai/generate-image';
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
const esc = text=>String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const img = url=>'<img src="'+esc(url)+'" alt="">';
const steps = {prompting:'组装提示词',generating:'宿主 Agent 渲染中',validating:'画质比例核验'};
const options = (key,name,values)=>`<div class="aig-chip"><select title="${name}" data-option="${key}">${Object.entries(values).map(([v,label])=>`<option value="${v}">${label}</option>`).join('')}</select></div>`;
const segment = (key,values)=>`<div class="modal-tabs lg-segmented">${Object.entries(values).map(([v,label])=>`<button class="modal-tab" data-${key}="${v}">${label}</button>`).join('')}</div>`;
async function request(url,body,method=body?'POST':'GET') {
  const r = await fetch(url,{method,headers:{'Content-Type':'application/json'},body:body ? JSON.stringify(body):undefined});
  const data = await r.json();
  if (!r.ok || !data.ok) throw new Error([data.code,data.error].filter(Boolean).join(' · '));
  if (data.previewUrl?.startsWith('/api/')) data.previewUrl = data.previewUrl.slice(1);
  return data;
}
const discard = id => id && request(api+'/'+id,null,'DELETE').catch(()=>{});
export function openSlotImage(slotKey) {
  document.dispatchEvent(new CustomEvent('landscape:open-ai-img',{detail:{slotKey}}));
}

export function initSlotImageGen(hooks) {
  const box = document.createElement('aside'), pill = document.createElement('div');
  box.id='aiImgPopover';
  box.tabIndex=-1;
  box.setAttribute('aria-label','槽位 AI 配图');
  pill.id='aiImgTaskPill';
  document.body.append(box,pill);
  box.hidden = pill.hidden = true;
  attachLensToElement(box);
  attachLensToElement(pill);
  let active, drag;
  const tasks = new Set();
  function focus(t) {
    closeGlassSelectMenu();
    active = t;
    box.hidden = !active;
    for (const task of tasks) task.el.hidden = task!==active;
    if (active) {
      syncAllGlassGliders(active.el);
      limitPosition();
      if (!box.contains(document.activeElement)) box.focus({ preventScroll: true });
    }
    pills();
  }
  function pills() {
    pill.querySelectorAll('button').forEach(b=>b.remove());
    for (const t of tasks) {
      if (t===active) continue;
      const b=document.createElement('button');
      b.textContent = '✧ '+t.title+' · '+(t.busy ? steps[t.stage]+' '+t.seconds+'s' : t.error ? '重试' : t.candidates.length ? '查看候选' : '继续');
      b.onclick=()=>focus(t);
      pill.append(b);
    }
    pill.hidden = !pill.querySelector('button');
  }
  function limitPosition(x=box.offsetLeft,y=box.offsetTop) {
    if (box.hidden) return;
    box.style.left=Math.max(6,Math.min(x,innerWidth-box.offsetWidth-6))+'px';
    box.style.top=Math.max(6,Math.min(y,innerHeight-box.offsetHeight-6))+'px';
  }
  box.onpointerdown=e=>{
    if (!e.target.closest('.aig-head') || e.target.closest('button')) return;
    drag={x:e.clientX-box.offsetLeft,y:e.clientY-box.offsetTop};
    box.setPointerCapture(e.pointerId);
  };
  box.onpointermove=e=>{ if (drag) limitPosition(e.clientX-drag.x,e.clientY-drag.y); };
  box.onlostpointercapture=()=>{ drag=null; };
  window.addEventListener('resize',()=>limitPosition());
  new ResizeObserver(()=>limitPosition()).observe(box);
  box.onkeydown=e=>{
    e.stopPropagation();
    if (e.key==='Escape') { closeGlassSelectMenu(); focus(null); }
  };
  window.addEventListener('keydown',e=>{
    if (e.defaultPrevented || e.isComposing || e.key!=='Escape') return;
    if (box.hidden || document.querySelector('#lgSelectPortal.open')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeGlassSelectMenu();
    focus(null);
  },true);
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-ai-slot]');
    if (b) { e.stopPropagation(); openSlotImage(b.dataset.aiSlot); }
  },true);

  function cancel(t) {
    t.run++;
    t.busy=false;
    discard(t.jobId);
    t.jobId=null;
  }
  function close(t) {
    if (t.applying) return;
    cancel(t);
    clearTimeout(t.timer);
    t.candidates.forEach(c=>discard(c.jobId));
    tasks.delete(t);
    t.el.remove();
    focus(t===active ? null : active);
  }
  function draw(t) {
    if (!tasks.has(t)) return;
    const q=t.q;
    const candidate=t.candidates[t.index];
    const stage=q('.aig-stage-card');
    q('.aig-error').textContent=t.error || '';
    q('.aig-error').hidden=!t.error;
    q('.aig-generate').textContent=t.error?'一键重试':candidate?'再来一张':'开始生成';
    q('.aig-apply').disabled=!candidate || t.busy || t.applying;
    q('.aig-generate').disabled=t.busy || t.applying || (!t.ready && !t.error);
    q('.aig-cancel').textContent=t.busy?'停止':'取消';
    q('.aig-cancel').disabled=t.applying;
    q('.aig-controls').inert=t.busy || t.applying;
    stage.inert=t.applying;
    if (t.busy) {
      stage.innerHTML=`<div class="aig-wait"><div class="aig-wave">✧</div><strong>${steps[t.stage]} · ${t.seconds}s</strong>
        <div>${Object.keys(steps).map((k,i)=>'<span class="'+(k===t.stage?'current':'')+'">'+(i+1)+' '+steps[k]+'</span>').join('')}</div></div>`;
    } else if (!candidate) {
      stage.innerHTML=`<div class="aig-idle">✧　${t.opts.mode==='restyle'?'确认色调与原图后开始重绘':'根据当前槽位生成概念配图'}<small>通过本机已登录的 agy 调用宿主模型 · 请核对图像与原始设计</small></div>`;
    } else {
      const original=t.original;
      const comparison=original && t.view!=='new';
      const guides=!original && t.guides ? candidate.zones.map(({x,y,right,bottom})=>
        `<i style="left:${x}%;top:${y}%;width:${right-x}%;height:${bottom-y}%"></i>`).join('') : '';
      stage.innerHTML=`<div class="aig-scene ${comparison?t.view:'new'}" style="--ratio:${candidate.aspect}">
        ${comparison?img(original):''}<div class="aig-result">${img(candidate.previewUrl)}${guides}</div></div>
        ${comparison&&t.view==='wipe'?'<input type="range" min="0" max="100" value="50" aria-label="原图与候选对比">':''}
        <div class="aig-caption"><span>${candidate.width}×${candidate.height} · ${candidate.mode==='restyle'?'AI 风格统一':'AI 概念补图'}</span>
        ${original ? segment('view',{wipe:'滑杆',side:'并排',new:'仅新图'}) : '<button class="aig-chip" data-guides>'+(t.guides?'隐藏':'显示')+'安全区</button>'}</div>
        <div class="aig-candidates">${t.candidates.map((c,i)=>`<button class="aig-cand" data-cand="${i}" aria-pressed="${t.index===i}" title="候选 ${i+1}">${img(c.previewUrl)}</button>`).join('')}</div>`;
      const slider=q('input[type=range]');
      if (slider) slider.oninput=()=>q('.aig-scene').style.setProperty('--split',slider.value+'%');
      stage.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',t.view===b.dataset.view));
      upgradeLiquidSliders(stage);
      syncAllGlassGliders(stage);
    }
    if (active===t && !t.busy) {
      if (t.error) q('.aig-error').scrollIntoView({block:'nearest'});
      else if (candidate) stage.scrollIntoView({block:'nearest'});
    }
    pills();
  }
  function controls(t) {
    const {el,q,opts}=t;
    el.querySelectorAll('[data-mode],[data-strength]').forEach(b=>{
      const key=b.dataset.mode?'mode':'strength';
      b.classList.toggle('active',b.dataset[key]===String(opts[key]));
    });
    q('[data-mode=restyle]').disabled=!t.original;
    q('.aig-strength').hidden=opts.mode!=='restyle';
    q('.aig-quick').innerHTML=themes[opts.theme].slice(1).map(word=>'<button class="aig-chip" data-word="'+word+'">＋ '+word+'</button>').join('');
    syncAllGlassGliders(el);
  }
  async function preview(t,initial=false) {
    const seq=++t.previewSeq;
    try {
      const preview=await request('api/ai/image-prompt-preview',t.opts);
      if (seq!==t.previewSeq || !tasks.has(t)) return;
      const {target,host}=preview;
      if (initial) {
        t.fingerprint=target.fingerprint;
        const ctx=target.context;
        t.title=target.label;
        t.q('.aig-target').textContent=t.title;
        t.q('.aig-host').textContent=!host.installed?'未安装 agy':host.authenticated===true?'agy 已认证 · 额度待测':host.authenticated===false?'agy 未登录':'agy 认证待核实';
        const src=target.currentSrc;
        if (!t.detail.token && /^(assets|library)\//.test(src)) {
          t.original=src.split('/').map(encodeURIComponent).join('/');
          t.referenceSrc=src;
        }
        if (t.original) t.q('.aig-original').innerHTML=img(t.original);
        if (['masterplanImg','minimapImg','mapImg','planImg','tableImg'].includes(t.opts.slotKey)) {
          t.q('.aig-caution').hidden=false;
        }
        const aspect=t.q('[data-option=aspectRatio]');
        aspect.prepend(new Option('目标 '+ctx.targetAspect+':1',ctx.targetAspect));
        for (const select of t.el.querySelectorAll('[data-option]')) {
          const k=select.dataset.option;
          select.value=k==='aspectRatio'?ctx.targetAspect:preview.promptMeta[k];
          t.opts[k]=select.value;
        }
        t.ready=true;
        controls(t);
        draw(t);
      } else if (target.fingerprint!==t.fingerprint) throw new Error('槽位已更新，请重新打开配图');
      t.prompt=preview;
      if (!t.opts.promptOverride) t.q('.aig-positive').value=preview.positive;
      t.q('.aig-negative').textContent=preview.negative;
      t.q('.aig-host').title='宿主额度独立核验。重绘仅作概念参考，请核对构图和细节。';
      t.q('.aig-zones').textContent='留白区域 · '+(preview.safeZones.map(z=>'X '+z.x+'–'+z.right+'% / Y '+z.y+'–'+z.bottom+'%').join('，') || '按画幅自由构图');
      return preview;
    } catch(err) {
      if (seq===t.previewSeq) { t.error=err.message; draw(t); }
    }
  }
  function refresh(t) {
    clearTimeout(t.timer);
    t.previewSeq++;
    t.timer=setTimeout(()=>preview(t),240);
    controls(t);
  }
  function valid(t) {
    return tasks.has(t) && (t.detail.valid ? t.detail.valid() : hooks.getDeck().slides.some(s=>s.id===t.opts.slideId && !s.hidden));
  }
  async function generate(t) {
    if (t.busy || t.applying) return;
    const run=++t.run;
    t.error='';
    t.busy=true;
    t.seconds=0;
    t.stage='prompting';
    draw(t);
    try {
      clearTimeout(t.timer);
      await hooks.flushSave();
      const p=await preview(t,!t.ready);
      if (!p || t.run!==run) return;
      if (!valid(t)) throw new Error('目标已变化，请重新打开配图');
      const opts={...t.opts,fingerprint:t.fingerprint};
      if (opts.mode==='restyle') Object.assign(opts,{referenceSrc:t.referenceSrc,sourceId:t.detail.sourceId});
      const job=await request(api,opts);
      if (run!==t.run) return discard(job.jobId);
      t.jobId=job.jobId;
      while (run===t.run) {
        await wait(850);
        if (run!==t.run) return;
        const r=await request(api+'/'+job.jobId);
        if (run!==t.run) return;
        if (r.stage==='error') throw new Error(r.code+' · '+r.error);
        if (r.stage==='done') {
          t.jobId=null;
          t.candidates.unshift({...r,zones:p.safeZones,mode:opts.mode});
          if (t.candidates.length>4) discard(t.candidates.pop().jobId);
          t.index=0;
          t.view='wipe';
          return;
        }
        t.stage=r.stage;
        t.seconds=Math.round(r.elapsedMs/1000);
        draw(t);
      }
    } catch(err) {
      if (run===t.run) { t.error=err.message; discard(t.jobId); t.jobId=null; }
    } finally { if (run===t.run) { t.busy=false; draw(t); } }
  }
  async function apply(t) {
    const c=t.candidates[t.index];
    if (!c || t.applying || t.busy) return;
    t.applying=true;
    draw(t);
    try {
      await hooks.flushSave();
      if (!valid(t)) throw new Error('目标已变化，请重新打开配图');
      const {slotKey,slideId,token}=t.opts;
      const deck=hooks.getDeck();
      const slide=deck.slides.find(s=>s.id===slideId);
      const before=JSON.stringify([slide,deck.global]);
      const r=await request(api+'/'+c.jobId+'/apply',{slotKey,slideId,token});
      const stale='素材已保存，目标已变化，未覆盖当前配图';
      if (!valid(t) || hooks.getDeck()!==deck || JSON.stringify([slide,deck.global])!==before) throw new Error(stale);
      if (token) {
        if (!t.detail.accept(r.item)) throw new Error(stale);
        hooks.showToast('AI 素材已加入映射草稿，确认灌入后更新画布');
      } else {
        const free=slotKey.startsWith('free:') && slide.data.freeItems?.find(i=>'free:'+i.id===slotKey);
        if (slotKey.startsWith('free:') && !free) throw new Error(stale);
        hooks.pushUndo();
        if (slotKey==='masterplanImg') syncGlobalMasterplan(deck,r.src);
        else {
          archiveOldImage(deck,r.previousSrc,slotKey,t.title);
          if (free) free.src=r.src;
          else hooks.setByPath(slide.data,slotKey,r.src);
          if (slide.type==='T09' && slotKey==='planImg') slide.data.useGlobalPlan=false;
          if (slotKey==='minimapImg') slide.data.useGlobalMinimap=false;
          if (slotKey==='tableImg') slide.data.rightMode='table-image';
        }
        hooks.renderAll();
        hooks.scheduleAutoSave();
        await hooks.flushSave();
        hooks.showToast('图片已替换，原图已存入历史图库');
      }
      t.applying=false;
      close(t);
    } catch(err) { t.error=err.message; t.applying=false; draw(t); }
  }

  function mount(t) {
    const {el,q}=t;
    el.className='aig-panel';
    el.innerHTML=`<header class="aig-head"><strong>✧ AI 配图</strong><span class="aig-target">读取槽位…</span>
      <small class="aig-host">检测本机 agy…</small><button data-min title="最小化">—</button><button data-close title="关闭并清除任务">✕</button></header>
      <div class="aig-body"><div class="aig-controls" inert>
        <section class="aig-ctx-card">
          <div class="aig-caution" hidden>仅生成概念意向，不能用作实测图、CAD 或指标依据。</div>
          <div class="aig-chips">${options('theme','皮肤',Object.fromEntries(Object.entries(themes).map(([k,v])=>[k,v[0]])))}
          ${options('region','城市气候',regions)}${options('slideType','槽位类型',types)}
          ${options('aspectRatio','目标画幅',{'16:9':'16:9','4:3':'4:3','1:1':'1:1','3:4':'3:4','9:16':'9:16','21:9':'21:9'})}</div>
          <details><summary>查看与精修提示词</summary><div class="aig-zones"></div>
            <textarea class="aig-positive" aria-label="正向提示词" maxlength="5500"></textarea>
            <button class="aig-chip" data-reset>恢复自动组装</button>
            <small>负向提示词</small><div class="aig-negative"></div>
          </details>
        </section>
        <section class="aig-ctrl-card">
          ${segment('mode',{text2img:'文生补图',restyle:'基于原图重绘统一色调'})}
          <div class="aig-strength" hidden><span class="aig-original"></span>重绘强度 ${segment('strength',{'35':'35%','55':'55%','75':'75%'})}</div>
          <textarea class="aig-description" aria-label="补充描述" placeholder="补充场景、材质或希望保留的细节…" maxlength="1000"></textarea>
          <div class="aig-quick"></div>
        </section>
      </div><section class="aig-stage-card"></section>
      <div class="aig-error" role="alert" hidden></div></div>
      <footer class="aig-foot"><button class="qa-btn aig-cancel">取消</button><button class="qa-btn aig-copy" title="复制完整正负向提示词">复制提示词</button>
        <button class="qa-btn aig-generate">开始生成</button><button class="qa-btn primary aig-apply">确认替换并存为素材</button></footer>`;
    box.append(el);
    upgradeAllGlassSelects(el);
    upgradeHardwareGlassButtons(el);
    q('[data-min]').onclick=()=>focus(null);
    q('[data-close]').onclick=()=>close(t);
    q('.aig-cancel').onclick=()=>{ if (t.busy) { cancel(t); draw(t); } else close(t); };
    q('.aig-generate').onclick=()=>generate(t);
    q('.aig-apply').onclick=()=>apply(t);
    q('.aig-copy').onclick=async()=>{
      clearTimeout(t.timer);
      const p=t.busy ? t.prompt : await preview(t);
      if (!p) return;
      try {
        await navigator.clipboard.writeText(p.positive+'\n\nNegative prompt: '+p.negative);
        hooks.showToast('完整提示词已复制');
      } catch { q('details').open=true; q('.aig-positive').select(); }
    };
    el.onchange=e=>{
      if (!e.target.dataset.option) return;
      t.opts[e.target.dataset.option]=e.target.value;
      refresh(t);
    };
    q('.aig-description').oninput=e=>{t.opts.description=e.target.value; refresh(t);};
    q('.aig-positive').oninput=e=>{t.opts.promptOverride=e.target.value; refresh(t);};
    el.onclick=e=>{
      const b=e.target.closest('button');
      if (!b) return;
      const k=b.dataset;
      if ('cand' in k) t.index=Number(k.cand);
      else if ('guides' in k) t.guides=!t.guides;
      else if (k.view) t.view=k.view;
      else if (k.mode || k.strength || k.word || 'reset' in k) {
        if (k.word) {
          const area=q('.aig-description');
          t.opts.description=area.value=[area.value,k.word].filter(Boolean).join('，').slice(0,1000);
        } else if ('reset' in k) delete t.opts.promptOverride;
        else if (k.mode) t.opts.mode=k.mode;
        else t.opts.strength=Number(k.strength);
        refresh(t);
      } else return;
      draw(t);
    };
  }

  document.addEventListener('landscape:open-ai-img',async e=>{
    const detail=e.detail, slideId=detail.slideId || hooks.getSlide()?.id;
    if (!slideId || !detail.slotKey) return;
    for (const task of tasks) {
      if (task.opts.slideId===slideId && task.opts.slotKey===detail.slotKey && task.opts.token===detail.token) {
        if (valid(task)) return focus(task);
        close(task);
      }
    }
    if (tasks.size>=2) return hooks.showToast('已有两个配图任务，请先关闭其中一个');
    const el=document.createElement('div');
    const t={detail,el,q:s=>el.querySelector(s),title:detail.slotKey,original:detail.original,
      opts:{slotKey:detail.slotKey,slideId,token:detail.token,mode:detail.original?'restyle':'text2img',strength:55},
      candidates:[],index:0,run:0,previewSeq:0};
    tasks.add(t);
    mount(t);
    focus(t);
    draw(t);
    try {
      await hooks.flushSave();
      if (tasks.has(t)) await preview(t,true);
    } catch(err) { t.error=err.message; draw(t); }
  });
}
