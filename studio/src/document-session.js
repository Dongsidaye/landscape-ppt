// Every page has its own queue. A workspace change loads a fresh document and
// all requests (including previews and downloads) stay relative to its URL.
let revision, blocked, hooks, key, timer, dirty = false, edits = 0;
let pending = Promise.resolve();
const client=crypto.randomUUID();
export function protectedRefs() {
  return [...new Set([JSON.stringify(hooks.getDeck()),...hooks.undoStack,...hooks.redoStack]
    .flatMap(json=>json.match(/assets\/[^"\\]+/g)||[]))];
}
function protect() {
  const refs=protectedRefs();
  if(!refs.length) return;
  fetch('api/project/protect-assets',{method:'POST',body:JSON.stringify({client,refs})}).catch(()=>{});
}

function status(text, busy=false) {
  const node = document.getElementById('saveStatus');
  node.classList.toggle('saving', busy);
  node.textContent = text;
  node.title = text + ' · 点击管理文件与版本';
  node.dataset.problem = String(!!blocked || text === '保存失败');
}

function remember() {
  if (!key) return;
  try {
    if (dirty) sessionStorage.setItem(key, JSON.stringify({revision,deck:hooks.getDeck()}));
    else sessionStorage.removeItem(key);
  } catch { return false; }
  return true;
}

export function startDocument(res, config) {
  hooks = config;
  revision = res.headers.get('X-Deck-Revision');
  const id=res.headers.get('X-Workspace-Id');
  // Even the initial window must not follow a restarted server to a new deck.
  if(location.pathname==='/' || location.pathname==='/index.html')
    history.replaceState(null,'','/w/'+id+'/'+location.search+location.hash);
  key = 'lppt:draft:' + id;
  let draft;
  try { draft = JSON.parse(sessionStorage.getItem(key)); } catch {}
  if (draft?.deck && JSON.stringify(draft.deck) !== JSON.stringify(hooks.getDeck())) {
    if (confirm('发现此窗口未保存的更改。点击确定恢复本地草稿，取消则保留磁盘版本。')) {
      hooks.replace(draft.deck);
      dirty = true;
      if (draft.revision !== revision) {
        blocked = {currentRevision:revision};
        revision = draft.revision;
        status('版本冲突');
        setTimeout(()=>hooks.conflict(blocked), 0);
      } else scheduleAutoSave();
    } else remember();
  }
  protect();
  setInterval(protect,120000);
  addEventListener('beforeunload',e=>{
    if (dirty || blocked) {
      remember();
      e.preventDefault();
      e.returnValue = '';
    }
  });
  // History is per tab and workspace. Reject a stack after an external edit.
  try {
    const history=JSON.parse(sessionStorage.getItem(key+':undo'));
    if (!dirty && history?.revision===revision) {
      hooks.undoStack.push(...history.undo);
      hooks.redoStack.push(...history.redo);
    }
    sessionStorage.removeItem(key+':undo');
  } catch {}
  addEventListener('pagehide',()=>{
    remember();
    if(dirty || blocked) return;
    try {
      const data=JSON.stringify({revision,undo:hooks.undoStack.slice(-15),redo:hooks.redoStack.slice(-15)});
      if(data.length<600000) sessionStorage.setItem(key+':undo',data);
    } catch {}
  });
  addEventListener('pageshow', e=>{ if (e.persisted) location.reload(); });
}

function serial(task) {
  const result = pending.then(task);
  pending = result.catch(()=>{});
  return result;
}

async function send(url, options, base=revision) {
  if (blocked) throw new Error('请先处理版本冲突，当前更改已保留');
  const headers = new Headers(options.headers);
  headers.set('X-Expected-Deck-Revision',base);
  const response = await fetch(url,{...options,headers});
  // Keep the queue locked until even a large restore's response has arrived.
  const bytes=await response.arrayBuffer();
  const r=new Response(bytes,{status:response.status,headers:response.headers});
  if (r.status === 409) {
    const data = await r.clone().json();
    if (data.code === 'DECK_CONFLICT') {
      blocked = data;
      clearTimeout(timer);
      remember();
      status('版本冲突');
      hooks.conflict(data);
    }
  }
  if (r.ok && !r.headers.has('X-Workspace-Url')) revision = r.headers.get('X-Deck-Revision') || revision;
  return r;
}

async function persist(manual=false, base) {
  if (blocked) throw new Error('请先处理版本冲突');
  if (!dirty && !manual) return;
  const version = edits;
  status('保存中',true);
  protect();
  try {
    const r = await send('api/deck',{method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(hooks.getDeck())},base);
    if (!r.ok) throw new Error((await r.json()).error || '保存失败');
    if (version === edits) {
      dirty = false;
      remember();
      status('已保存');
    }
  } catch(e) {
    if (!blocked) status('保存失败');
    remember();
    throw e;
  }
}

export function scheduleAutoSave() {
  edits++;
  dirty = true;
  clearTimeout(timer);
  if (blocked) { remember(); return; }
  status('保存中',true);
  timer = setTimeout(()=>flushSave().catch(()=>{}),300);
}

export function flushSave(manual=false) {
  clearTimeout(timer);
  return serial(async()=>{
    await persist(manual);
    while (dirty) await persist();
  });
}

// Same queue as autosave. A late response must never replace newer local edits.
export function commitRequest(url, options) {
  return serial(async()=>{
    clearTimeout(timer);
    await persist();
    if (dirty) throw new Error('画布仍在编辑，请重试');
    const version = edits;
    const r = await send(url,options);
    if (r.ok && version !== edits && r.headers.has('X-Deck-Revision')) {
      blocked = {currentRevision:revision};
      remember();
      status('版本冲突');
      hooks.conflict(blocked);
      throw new Error('提交期间画布已变化，请先保存副本');
    }
    return r;
  });
}
export async function enterWorkspace(r) {
  const target = r.headers.get('X-Workspace-Url');
  if (!r.ok || !/^\/w\/[a-f0-9-]+\/$/.test(target)) throw new Error('无法确认目标工程');
  if (dirty || blocked) throw new Error('切换时发生编辑，请先保存再切换');
  remember();
  location.assign(target);
}
export function discardAndReload() {
  clearTimeout(timer);
  dirty=false;
  remember();
  location.reload();
}
export function overwriteConfirmed() {
  return serial(async()=>{
    const conflict=blocked;
    if (!conflict?.currentRevision) throw new Error('请重新加载工程');
    blocked=null;
    try { await persist(true,conflict.currentRevision); }
    catch(e) { blocked ??= conflict; status('版本冲突'); hooks.conflict(blocked); throw e; }
  });
}
export async function keepConflictCopy() {
  const deck=hooks.getDeck();
  const r=await fetch('api/project/save-copy',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({deck,newName:(deck.meta?.title||'方案')+'_本地冲突副本_'+Date.now()})});
  const j=await r.json();
  if (!r.ok || !j.ok) throw new Error(j.error || '副本保存失败');
  return j.destDir;
}
