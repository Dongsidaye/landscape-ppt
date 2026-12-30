import { commitRequest } from './document-session.js';
import { attachLensToElement } from './optical-lens.js';
import { syncGlassGlider } from './glass-fx.js';

const kinds = {all:'全部',master_plan:'彩平',aerial:'鸟瞰',rendering:'人视效果图',mood:'氛围意向',plant:'苗木',material:'部品',documents:'Excel与纪要',unknown:'未识别'};
const kind = item => item.kind === 'document' || item.category === 'table_img' ? 'documents' : item.category === 'diagram' ? 'master_plan' : item.category;
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const badge = (style,label) => '<span class="fm-badge '+style+'">'+esc(label)+'</span>';
const keyFor = slot => {
  let index = 0;
  return slot.field.replace(/\[\]/g,()=>'.'+[slot.itemIndex].flat()[index++]);
};
async function post(action,body,signal) {
  const r = await (action==='commit'?commitRequest:fetch)('api/ingest/'+action,{ method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal });
  const data = await r.json();
  if (!r.ok || !data.ok) throw new Error(data.error || '导入失败');
  return data;
}

export function initFolderIngest(hooks) {
  const entry = document.querySelector('#btnImportFolder');
  const modal = document.createElement('div');
  modal.id = 'folderMappingModal';
  modal.className = 'modal-backdrop';
  modal.innerHTML = `<section class="modal-box modal-mapping" role="dialog" aria-label="智能配页映射板">
    <header class="fm-head"><strong>智能配页映射板</strong>
      <form><input type="text" aria-label="项目文件夹路径" placeholder="粘贴本机项目文件夹绝对路径" required><button class="qa-btn">扫描目录</button></form>
      <div class="modal-tabs lg-segmented"><button class="modal-tab active" data-view="all">全部槽位</button><button class="modal-tab" data-view="issues">仅看缺口与告警</button></div>
      <button class="qa-btn icon-pill fm-close" aria-label="关闭映射板">✕</button></header>
    <div class="fm-body">
      <div class="fm-pane fm-pool">
        <div class="fm-tools"><strong>项目素材池</strong><input type="search" placeholder="搜索文件名或描述" aria-label="搜索素材"><label><input type="checkbox">隐藏已配</label></div>
        <div class="fm-chips"></div><div class="fm-grid"></div>
      </div>
      <div class="fm-pane fm-slots"><div class="fm-tools"><strong>母版槽位</strong><span class="fm-tip" role="status"></span></div><div class="fm-list"></div></div>
    </div>
    <footer class="fm-foot"><div class="fm-progress"><span></span><progress max="100" value="0"></progress></div>
      <button class="fm-badge err" data-view="missing"></button><button class="fm-badge warn" data-view="warnings"></button>
      <button class="qa-btn fm-classify"></button><button class="qa-btn primary fm-commit">确认灌入画布</button></footer>
  </section>`;
  document.body.append(modal);
  const q = s=>modal.querySelector(s);
  const input = q('form input'), search = q('[type=search]'), hide = q('[type=checkbox]');
  const grid = q('.fm-grid'), list = q('.fm-list'), tip = q('.fm-tip');
  const classify = q('.fm-classify'), commit = q('.fm-commit');
  let draft, scan, run, committing = false, filter = 'all', view = 'all', selection, drag;
  const message = text => { tip.textContent = text; tip.title = text; };
  const itemFor = s => draft.items.get(s.value);
  const pending = () => [...(draft?.items.values() || [])].filter(i=>i.classificationSource==='pending-vision');
  const src = item => item.projectSrc ? item.projectSrc.split('/').map(encodeURIComponent).join('/') :
    'api/ingest/thumb?token='+encodeURIComponent(draft.token)+'&sourceId='+encodeURIComponent(item.id);
  function state() {
    const open = modal.classList.contains('open');
    entry.dataset.state = scan ? 'scanning' : open ? 'active' : draft ? 'has-draft' : 'default';
    entry.classList.toggle('active',open);
    entry.setAttribute('aria-expanded',String(open));
    q('form button').textContent = scan ? '扫描中…' : draft ? '更换目录' : '扫描目录';
    q('form button').disabled = committing || !!scan;
    input.readOnly = committing || !!scan;
    q('.fm-body').inert = committing || !!scan;
    classify.disabled = committing || !!scan || (!run && !pending().length);
    classify.textContent = run ? '停止细筛 · '+run.done+'/'+run.total : '视觉AI细筛未命名图 ('+pending().length+')';
    commit.disabled = !!(scan || run || committing || !draft || !(changed().length || draft.docs.size));
  }
  function changed() {
    return draft.slots.filter(s=>s.value && itemFor(s)?.projectSrc!==s.currentSrc);
  }
  function close() {
    if (committing) return;
    modal.classList.remove('open');
    state();
  }
  entry.onclick = () => {
    modal.classList.add('open');
    attachLensToElement(q('.modal-box'));
    requestAnimationFrame(()=>syncGlassGlider(q('.modal-tabs')));
    state();
    if (!draft) input.focus();
  };
  q('.fm-close').onclick = close;
  modal.addEventListener('click',e=>{ if (e.target===modal) close(); });
  document.addEventListener('keydown',e=>{
    if (!modal.classList.contains('open') || e.target.closest('#aiImgPopover,#lgSelectPortal')) return;
    if (e.key==='Escape') close();
    e.stopPropagation();
  },true);

  function renderPool() {
    const counts = new Map();
    for (const s of draft?.slots || []) if (s.value) counts.set(s.value,(counts.get(s.value)||0)+1);
    const assets = [...(draft?.items.values() || [])].filter(i=>i.classificationSource!=='existing');
    const used = i=>counts.get(i.id) || Number(draft.docs.has(i.id));
    const query = search.value.trim().toLowerCase();
    const matches = assets.filter(i=>(!hide.checked || !used(i)) && [i.sourceRelPath,i.description].join(' ').toLowerCase().includes(query));
    q('.fm-chips').innerHTML = Object.entries(kinds).map(([key,label])=>
      `<button data-kind="${key}" aria-pressed="${key===filter}">${label} <b>${matches.filter(i=>key==='all'||kind(i)===key).length}</b></button>`).join('');
    grid.innerHTML = matches.filter(i=>filter==='all'||kind(i)===filter).map(i=>{
      const doc = i.kind==='document', ai = i.classificationSource?.startsWith('ai-'), vision = i.classificationSource==='vision';
      const label = ai ? 'AI 补图' : vision ? '视觉AI识别' : doc || i.classificationSource==='rules' ? '规则命中' : '未识别';
      return `<button class="fm-asset-card" data-asset="${esc(i.id)}" draggable="${!doc&&!i.readError}" aria-pressed="${selection===i.id}" title="${esc(i.sourceRelPath+' · '+(doc?'单击切换一并归档':i.readError || i.description || kinds[kind(i)]))}" ${i.readError?'disabled':''}>
        <span class="fm-thumb">${doc ? esc(i.ext.toUpperCase()) : i.readError ? '无法读取' : '<img draggable="false" loading="lazy" src="'+esc(src(i))+'" alt="">'}
        ${badge(ai||vision?'ai':'neutral',label)}${i.lowResolution?badge('warn','低清'):''}${used(i)?badge('ok','✓ ×'+used(i)):''}</span>
        <span class="fm-filename">${esc(i.name)}</span><small>${doc ? draft.docs.has(i.id)?'将归档':'点击归档' : esc(kinds[kind(i)])+' · '+i.width+'×'+i.height}</small></button>`;
    }).join('') || `<div class="fm-empty">${draft?'没有符合条件的素材':'输入文件夹路径开始扫描'}<small>支持 JPG、PNG、WebP、Excel、CSV 和文本纪要</small></div>`;
  }
  function issues(s) {
    const item = itemFor(s);
    if (!item) return s.optional ? [] : ['missing'];
    return [item.lowResolution && 'low',Math.abs(Math.log(item.aspect/s.targetAspect))>0.35 && 'ratio'].filter(Boolean);
  }
  function slotRow(s) {
    const item = itemFor(s), warnings = issues(s);
    const stats = warnings.map(k=>k==='missing'?badge('err','缺图'):k==='ratio'?badge('ratio','画幅不匹配'):badge('warn','低清警告')).join('');
    const info = !item ? '' : item.name;
    return `<div class="fm-slot-row" data-slot="${esc(s.id)}" draggable="${!!item}" tabindex="0">
      <span class="fm-slot-well">${item?'<img draggable="false" loading="lazy" src="'+esc(src(item))+'" alt="">':'＋'}</span>
      <div class="fm-meta"><strong>${String(s.slideIndex+1).padStart(2,'0')} · ${esc(s.slideType)}　${esc(s.label)}</strong>
        <span title="${esc(info)}">${s.targetAspect}:1 · ${esc(info || (s.currentSrc?'未配新图，提交保留原图':'点击或拖入素材'))}</span>
        <div>${stats || badge(item?'ok':'neutral',item?'已匹配':'可选')}${s.global ? badge('ai','全局联动') : ''}</div></div>
      <button data-ai>✧ ${item?'统一色调':'AI 补图'}</button>${item?'<button data-remove title="移除草稿配图" aria-label="移除">✕</button>':''}</div>`;
  }
  function render() {
    renderPool();
    const slots = draft?.slots || [];
    const missing = slots.filter(s=>issues(s).includes('missing')).length;
    const warnings = slots.filter(s=>s.value && issues(s).length).length;
    const total = slots.filter(s=>!s.optional || s.value).length;
    const pct = total ? Math.round(100*(total-missing)/total) : 0;
    q('progress').value = pct;
    q('.fm-progress span').textContent = '配齐率 '+pct+'%　'+(total-missing)+' / '+total;
    q('[data-view=missing]').textContent = '缺口 '+missing;
    q('[data-view=warnings]').textContent = '告警 '+warnings;
    q('[data-view=all]').classList.toggle('active',view==='all');
    q('[data-view=issues]').classList.toggle('active',view!=='all');
    list.innerHTML = (draft?.chapters || []).map((ch,index)=>{
      const rows = ch.slots.filter(s=>view==='all' || (issues(s).length && (view==='issues' || (view==='warnings')===!!s.value)));
      if (!rows.length) return '';
      const count = rows.filter(s=>issues(s).length).length;
      const open = ch.open ?? (draft.pageCount<=25 || !!count);
      return `<button class="fm-chap-hd" data-chapter="${index}" aria-expanded="${open}">${open?'⌄':'›'}　${esc(ch.name)}<small>${rows.length} 槽位　${count?'待核对 '+count:'✓'}</small></button>`+(open?rows.map(slotRow).join(''):'');
    }).join('') || '<div class="fm-empty">'+(draft?'此筛选下没有槽位':'扫描后，按章节核对推荐配图')+'</div>';
    state();
  }
  function stop() {
    if (!run) return;
    run.abort();
    run = null;
    message('细筛已停止，保留已完成的批次');
    state();
  }
  q('form').onsubmit = async e=>{
    e.preventDefault();
    if (committing) return;
    stop();
    scan?.abort();
    const req = scan = new AbortController();
    message('正在扫描目录…');
    state();
    input.blur();
    try {
      await hooks.flushSave();
      const snapshot = JSON.stringify(hooks.getDeck());
      const folderPath = input.value.trim();
      const data = await post('scan',{folderPath},req.signal);
      if (scan!==req || folderPath!==input.value.trim()) return;
      const deck = hooks.getDeck();
      if (JSON.stringify(deck)!==snapshot) throw new Error('扫描期间项目发生变化，请重试');
      const items = new Map([...data.items,...(data.existing||[])].map(i=>[i.id,i]));
      const old = new Map((data.existing||[]).map(i=>[i.projectSrc,i.id]));
      const chapters = [{name:'开篇',slots:[]}];
      const slots = data.recommendations;
      deck.slides.forEach((s,i)=>{
        if (s.type==='T03' && !s.hidden) chapters.push({name:s.data.titleZh || '章节 '+chapters.length,slots:[]});
        for (const slot of slots.filter(t=>t.slideIndex===i)) {
          slot.original = old.get(slot.currentSrc);
          slot.value = slot.sourceId || slot.original;
          slot.version = 0;
          slot.global = s.type==='T09' && (s.data.mode||'plan')==='plan' && s.data.useGlobalPlan!==false && !slots.some(t=>t.global);
          chapters.at(-1).slots.push(slot);
        }
      });
      draft = {token:data.token,items,slots,chapters,pageCount:deck.slides.length,docs:new Set(),snapshot};
      filter = view = 'all';
      search.value = '';
      hide.checked = false;
      selection = drag = null;
      input.value = data.folderPath;
      list.scrollTop = grid.scrollTop = 0;
      message('拖入或点选素材填充 · 拖动右栏互换');
    } catch (err) { if (scan===req) message(err.message); }
    finally { if (scan===req) { scan = null; render(); } }
  };
  classify.onclick = async ()=>{
    if (run) return stop();
    const queue = new Set(pending().map(i=>i.id));
    const owner = draft, req = run = Object.assign(new AbortController(),{done:0,total:queue.size});
    let errors = 0;
    try {
      while (queue.size && owner===draft && req===run) {
        state();
        const sourceIds = [...queue].slice(0,64);
        message('视觉识别中 · 本批最多 24 张，仍可手动配图');
        const batch = crypto.randomUUID();
        const completed = req.total-queue.size;
        let data;
        const timer = setInterval(async ()=>{
          try {
            const r = await fetch('api/ingest/progress?token='+encodeURIComponent(owner.token),{signal:req.signal});
            const progress = await r.json();
            if (!data && run===req && progress.batch===batch) {
              req.done = Math.max(req.done,completed+progress.processed);
              state();
            }
          } catch { /* the batch response remains authoritative */ }
        },1000);
        try { data = await post('classify',{token:owner.token,sourceIds,batch},req.signal); }
        finally { clearInterval(timer); }
        if (req!==run || owner!==draft || data.token!==owner.token) return;
        const before = queue.size;
        for (const r of data.classification.results) {
          if (!sourceIds.includes(r.sourceId) || !queue.delete(r.sourceId)) continue;
          if (r.error) errors++;
        }
        if (before===queue.size) throw new Error('细筛没有返回新结果，已停止');
        req.done = req.total-queue.size;
        for (const i of data.items) owner.items.set(i.id,i);
        const reserved = new Set(owner.slots.filter(s=>s.manual).map(s=>s.value));
        const updates = new Map(data.recommendations.map(s=>[s.id,s.sourceId]));
        for (const slot of owner.slots) {
          if (slot.manual) continue;
          const id = updates.get(slot.id);
          const next = id && !reserved.has(id) ? id : slot.original;
          if (next!==slot.value) { slot.version++; slot.value = next; }
        }
        render();
      }
      if (run===req) message('已处理 '+req.done+' 张'+(errors?' · '+errors+' 张未识别，可重试':''));
    } catch (err) { if (run===req) message(err.message); }
    finally { if (run===req) { run=null; state(); } }
  };
  function assign(s,value) {
    s.manual = true;
    s.version++;
    s.value = value;
    selection = null;
  }
  function openAi(s) {
    const owner = draft, version = s.version;
    const valid = ()=>owner===draft && !scan && !committing && version===s.version && owner.snapshot===JSON.stringify(hooks.getDeck());
    document.dispatchEvent(new CustomEvent('landscape:open-ai-img',{detail:{
      slideId:s.slideId,slotKey:keyFor(s),token:owner.token,sourceId:s.value,original:s.value && src(itemFor(s)),valid,
      accept(item) {
        if (!valid()) return false;
        owner.items.set(item.id,item);
        assign(s,item.id);
        render();
        return true;
      },
    }}));
  }
  const find = node => draft?.slots.find(s=>s.id===node?.dataset.slot);
  modal.addEventListener('click',e=>{
    const button = e.target.closest('button');
    const row = e.target.closest('.fm-slot-row');
    if (button?.dataset.view) {
      view = button.dataset.view;
      draft?.chapters.forEach(c=>{c.open=undefined;});
      list.scrollTop=0;
    } else if (button?.dataset.kind) filter = button.dataset.kind;
    else if (button?.dataset.chapter) {
      draft.chapters[button.dataset.chapter].open = button.getAttribute('aria-expanded')!=='true';
    } else if (button?.dataset.asset) {
      const id = button.dataset.asset;
      if (draft.items.get(id).kind==='document') draft.docs.has(id)?draft.docs.delete(id):draft.docs.add(id);
      else selection = id===selection ? null : id;
      message(selection?'已选 '+draft.items.get(selection).name+' · 点击目标槽位':'拖入或点选素材填充');
    } else if (row) {
      const s = find(row);
      if (button?.hasAttribute('data-ai')) return openAi(s);
      if (button?.hasAttribute('data-remove')) assign(s,null);
      else if (selection) assign(s,selection);
      else return message('先在左栏选择图片');
    } else return;
    render();
  });
  search.oninput = hide.onchange = renderPool;
  list.onkeydown = e=>{ if (e.key==='Enter' && e.target.matches('.fm-slot-row')) e.target.click(); };
  modal.ondragstart = e=>{
    const id = e.target.closest('[data-asset]')?.dataset.asset;
    const slot = find(e.target.closest('[data-slot]'));
    if (!id && !slot?.value) return e.preventDefault();
    drag = {owner:draft,id,slot,version:slot?.version};
    e.dataTransfer.setData('text/plain',id || slot.id);
    e.dataTransfer.effectAllowed='copyMove';
  };
  const reset = ()=>modal.querySelectorAll('.is-drop').forEach(n=>n.classList.remove('is-drop'));
  modal.ondragend = ()=>{ drag=null; reset(); };
  list.ondragover = e=>{
    if (drag?.owner!==draft || !drag) return;
    e.preventDefault();
    reset();
    e.target.closest('[data-slot]')?.classList.add('is-drop');
  };
  list.ondragleave = reset;
  list.ondrop = e=>{
    e.preventDefault();
    const target = find(e.target.closest('[data-slot]'));
    if (!target || !drag || drag.owner!==draft) return;
    const {slot,id} = drag, value = target.value;
    if (slot && slot.version!==drag.version) { reset(); return message('来源槽位已变化，请重新拖动'); }
    assign(target,id || slot.value);
    if (slot && slot!==target) assign(slot,value);
    drag=null;
    render();
  };
  commit.onclick = async ()=>{
    if (commit.disabled) return;
    committing=true;
    state();
    try {
      await hooks.flushSave();
      if (draft.snapshot!==JSON.stringify(hooks.getDeck())) throw new Error('画布已变化，请重新扫描');
      const mappings = changed().map(({slideId,slideIndex,field,itemIndex,value,global})=>({slideId,slideIndex,field,itemIndex,sourceId:value,syncGlobal:global}));
      const result = await post('commit',{token:draft.token,mappings,documents:[...draft.docs]});
      hooks.pushUndo();
      hooks.replaceDeck(result.deck);
      draft=null;
      modal.classList.remove('open');
      hooks.showToast('已灌入 '+result.summary.mappings+' 个槽位 · 归档 '+result.summary.documents+' 份文档');
      message('');
      render();
    } catch (err) { message(err.message); }
    finally { committing=false; state(); }
  };
  render();
}
