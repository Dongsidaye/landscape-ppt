import { closeGlassSelectMenu } from './glass-select.js';
import { attachLensToElement } from './optical-lens.js';

export function displayTitle(deck) {
  const title=deck.meta?.title||'未命名方案';
  const node=document.getElementById('workspaceTitle');
  node.title=node.textContent=title;
  document.title=title+' · Landscape Studio';
}

export function initWorkspaceTools() {
  const more=document.getElementById('workspaceMore');
  const menu=document.getElementById('workspaceTools');
  attachLensToElement(menu);
  const toggle=open=>{
    more.setAttribute('aria-expanded',String(open));
    menu.classList.toggle('open',open);
  };
  more.onclick=()=>toggle(!menu.classList.contains('open'));
  menu.querySelectorAll('[data-proxy]').forEach(b=>{
    b.onclick=()=>{ toggle(false); document.getElementById(b.dataset.proxy).click(); };
  });
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('#workspaceMore,#workspaceTools,#lgSelectPortal')) toggle(false);
  },true);

  const openers=new Map();
  let lastTrigger;
  const track=e=>{lastTrigger=e.target.closest('button,[tabindex]')||document.activeElement;};
  document.addEventListener('click',track,true);
  const topDialog=()=>[...document.querySelectorAll('.modal-backdrop.open')]
    .sort((a,b)=>Number(getComputedStyle(b).zIndex)-Number(getComputedStyle(a).zIndex))[0];
  new MutationObserver(records=>{
    for(const {target} of records) {
      if(!target.matches('.modal-backdrop')) continue;
      if(target.classList.contains('open')) {
        if(!openers.has(target)) openers.set(target,lastTrigger||document.activeElement);
        if(!target.contains(document.activeElement)) {
          const box=target.querySelector('.modal-box');
          if(box) {box.tabIndex=-1;box.setAttribute('role','dialog');box.focus({preventScroll:true});}
        }
      } else if(openers.has(target)) {
        const trigger=openers.get(target);
        openers.delete(target);
        if(!topDialog()) (trigger?.getClientRects().length?trigger:document.querySelector('.brand-lockup')).focus({preventScroll:true});
      }
    }
  }).observe(document.body,{attributes:true,attributeFilter:['class'],subtree:true});
  window.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.key!=='Escape') return;
    const dialog=topDialog();
    if(document.querySelector('#lgSelectPortal.open')) closeGlassSelectMenu();
    else if(document.querySelector('#aiImgPopover:not([hidden])')) return;
    else if(menu.classList.contains('open')) {toggle(false); more.focus();}
    else if(dialog) {
      if(dialog.id!=='deckConflictModal') {
        dialog.click();
        if(dialog.id!=='folderMappingModal') dialog.classList.remove('open');
      }
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  },true);
}
