import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { projectSlide, activeScale } from '../studio/src/deck-model.mjs';
import { resolveAssetFilePath, verifiedImageDimensions } from './library.mjs';

// Only renderer inputs for the active layout leave the editor.
const fieldsByType = {
  T01:'bg layout subtitleEn titleLine1 titleLine2', T02:'bg items',
  T03:'badge bg subtitleEn', T04:'bg subtitleEn',
  T05A:'leftItems leftSession rightItems rightSession', T05B:'batchLabel cards',
  T06:'left orientation right', T07A:'bg heroEn heroSub heroTitle',
  T07B:'cards', T08:'gallery pillars',
  T09:'cartouchePos dim hideScaleBar legendLines legendTitle mode pinTheme pins planFocal planImg useGlobalPlan vectors',
  T10:'coneAngle coneX coneY disclaimer heroFocal heroImg minimapImg noteBody noteTitle panX panY showNote useGlobalMinimap zoom',
  T11A:'colRows count gridCols gridRows items layout', T11B:'regionLabel rows',
  T12:'bars darkRows darkTitle leftRows leftTitle mode rightRows rightTitle strategyNote summaryRows summaryTitle',
  T13:'bg',
  T14:'kpis mapCaption mapFocal mapImg points rightMode sectionTitle siteTag tableCaption tableFit tableFocal tableImg',
  T15:'count pillars', T16:'cartouchePos details kpis noteBody noteTitle planFocal planImg',
  T_IMPORT:'pics texts',
};
const pick=(obj,keys)=>Object.fromEntries(Object.entries(obj||{}).filter(([k])=>keys.has(k)));
const webTargets = new Set(['web','netlify']);
const itemFields = new Set((
  'id label kind text title name num en kw cat items cap note desc hd bd lbl val range pct q a '+
  'src img before after focal beforeFocal afterFocal x y w h z rot points color legendId width dash '+
  'visible arrow dotStart smooth fillAlpha rxPct ryPct radiusMeters autoMeasure zoom opacity contrast '+
  'saturate brightness style border borderColor radius fit font sizePt bold italic underline strike align '+
  'uppercase letterSpc lineHeight bgColor dx dy hidden'
).split(' '));

function displayItem(value) {
  if(Array.isArray(value)) return value.map(displayItem);
  if(!value || typeof value!=='object') return value;
  return Object.fromEntries(Object.entries(pick(value,itemFields)).map(([k,v])=>[k,displayItem(v)]));
}
// CSS visibility alone would leave the source text and the original image
// available for download. Keep the slot to preserve the layout and indices.
const transparentPixel='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
function redactHiddenBindings(d) {
  for (const [key,layout] of Object.entries(d._elLayout||{})) {
    if (!layout?.hidden || !/^(text|img):/.test(key) || key==='img:bg') continue;
    const parts=key.slice(key.indexOf(':')+1).split('.');
    const last=parts.pop();
    let owner=d;
    for (const k of parts) {
      if (!owner || typeof owner!=='object' || !Object.hasOwn(owner,k)) { owner=null; break; }
      owner=owner[k];
    }
    if (owner && typeof owner==='object' && Object.hasOwn(owner,last) && typeof owner[last]==='string')
      owner[last]=key.startsWith('img:') ? transparentPixel : '';
  }
}

function displayData(type,data) {
  if(!Object.hasOwn(fieldsByType,type)) throw Object.assign(new Error('无法识别母版 '+type),{status:422});
  const keys=new Set(fieldsByType[type].split(' '));
  if(type!=='T_IMPORT' && type!=='T01') { keys.add('titleZh'); keys.add('titleEn'); }
  if(keys.has('bg')) { keys.add('bgFocal'); keys.add('useGlobalBgAdjust'); }
  keys.add('freeItems');
  const d=Object.fromEntries(Object.entries(pick(data,keys)).map(([k,v])=>[k,displayItem(v)]));
  // Keep the geometry and colours of visible plan markers in the static viewer.
  for (const [i, item] of (Array.isArray(d.freeItems) ? d.freeItems : []).entries()) {
    if (item?.kind !== 'shape') continue;
    const original = data.freeItems[i];
    if (['ellipse','rect','roundRect'].includes(original.shapeType)) item.shapeType = original.shapeType;
    if (!item.style || typeof item.style !== 'object') continue;
    for (const key of ['fill','stroke']) {
      const value = original.style[key];
      if (typeof value === 'string' && /^(?:#[0-9a-f]{3,8}|none)$/i.test(value)) item.style[key] = value;
    }
    if (Number.isFinite(original.style.strokeWidth)) item.style.strokeWidth = original.style.strokeWidth;
  }
  for(const key of ['_fontScale','_elStyle','_elLayout']) {
    if(data[key]) d[key]=Object.fromEntries(Object.entries(data[key]).map(([k,v])=>[k,displayItem(v)]));
  }
  redactHiddenBindings(d);
  const limit=(field,n)=>{ if(Array.isArray(d[field])) d[field]=d[field].slice(0,n); };
  if(type==='T05B') limit('cards',6);
  if(type==='T07B') limit('cards',4);
  if(type==='T08') { limit('pillars',3); limit('gallery',6); }
  if(type==='T09') {
    if(d.mode==='plan') { delete d.legendLines; delete d.vectors; }
    else {
      delete d.pins;
      const hidden=new Set(d.legendLines?.filter(l=>l.visible===false).map(l=>l.id));
      if(hidden.size) {
        d.legendLines=d.legendLines.filter(l=>!hidden.has(l.id));
        d.vectors=d.vectors?.filter(v=>!hidden.has(v.legendId));
      }
    }
  }
  if(type==='T11A') limit('items',Math.max(1,Math.min(8,d.count||8)));
  if(type==='T11B') limit('rows',3);
  if(type==='T12') {
    const inactive=d.mode==='dark'
      ? ['summaryTitle','summaryRows','leftTitle','leftRows','rightTitle','rightRows']
      : ['darkTitle','darkRows','bars','strategyNote'];
    for(const key of inactive) delete d[key];
  }
  if(type==='T14') {
    if(d.rightMode==='table-image') { delete d.kpis; limit('points',2); }
    else { delete d.tableImg; delete d.tableCaption; delete d.tableFocal; limit('points',3); }
  }
  if(type==='T15') limit('pillars',Math.max(3,Math.min(5,d.count||5)));
  if(type==='T16') limit('details',2);
  if(Array.isArray(d.freeItems)) d.freeItems=d.freeItems.filter(fi=>fi && !fi.hidden);
  limit('kpis',4);
  return d;
}

export function webProjection(deck) {
  const g=deck.global||{};
  const global=pick(g,new Set(['theme','logoMode']));
  const hasBrand=deck.slides.some(s=>!s.hidden && ['T01','T13'].includes(s.type));
  if(!hasBrand) global.logoMode='none';
  if(global.logoMode==='custom') global.customLogo=g.customLogo;
  const slides=deck.slides.filter(s=>!s.hidden).map(s=>{
    const {id,type,data}=projectSlide(s,deck);
    const d=displayData(type,data);
    const bg={T01:'backdropCover',T02:'backdropDivider',T03:'backdropDivider',T04:'backdropDivider',T13:'backdropEnding'}[type];
    if(bg) {
      d.bg ||= g[bg];
      if(d.useGlobalBgAdjust!==false && g.backdropFocal) d.bgFocal=g.backdropFocal;
    }
    if(type==='T09' && d.useGlobalPlan!==false && g.masterplanImg)
      d.planImg=d._elLayout?.['img:planImg']?.hidden ? transparentPixel : g.masterplanImg;
    if(type==='T10') {
      if(d.useGlobalMinimap!==false && g.masterplanImg)
        d.minimapImg=d._elLayout?.['img:minimapImg']?.hidden ? transparentPixel : g.masterplanImg;
      if(!d.showNote){ delete d.noteBody; delete d.noteTitle; }
    }
    if(type==='T14') d.mapImg ||= d._elLayout?.['img:mapImg']?.hidden ? transparentPixel : g.masterplanImg;
    if(type==='T16') d.planImg ||= d._elLayout?.['img:planImg']?.hidden ? transparentPixel : g.masterplanImg;
    return {id,type,data:d};
  });
  if(!slides.length) throw Object.assign(new Error('没有可交付的可见页'),{status:422});
  const meta=pick(deck.meta,new Set(['title','footerEn']));
  if (deck.meta?.lang==='en') {
    meta.lang='en';
    if (deck.meta.typography==='editorial') {
      meta.typography='editorial';
      if (deck.meta.footerAll===true) meta.footerAll=true;
    }
  }
  return {meta,global,slides};
}

export function implicitImages(view) {
  const refs=[];
  if(!['none','topd','custom'].includes(view.global.logoMode)) refs.push('library/logos/great_landscape_light.png');
  if(view.slides.some(s=>s.type==='T16'||(s.type==='T09'&&!s.data.hideScaleBar))) refs.push('library/logos/scalebar_40m.png');
  return refs;
}

export function deliveryReport(deck,target,dir,library) {
  const errors=new Set(), warnings=new Set(), resources=new Set();
  const visible=deck.slides.filter(s=>!s.hidden);
  if(!visible.length) return {ok:false,errors:['没有可交付的可见页'],warnings:[],pages:0};
  const web=webTargets.has(target);
  const notes=['pptx','handout'].includes(target);
  const view=webProjection(deck);
  function inspect(obj,page) {
    if(typeof obj==='string') {
      if(/^(assets|links|library)\//.test(obj)) resources.add(obj);
      for(const match of obj.matchAll(/\{\{[^{}]*\}\}/g)) warnings.add(page+' 存在未解析变量 '+match[0]);
    } else if(obj && typeof obj==='object') Object.values(obj).forEach(val=>inspect(val,page));
  }
  inspect(view.global,'全局');
  for(const ref of implicitImages(view)) resources.add(ref);
  visible.forEach((slide,index)=>{
    const page='第 '+(index+1)+' 页';
    const {type,data}=view.slides[index];
    inspect(data,page);
    if(notes) inspect(projectSlide(slide,deck).speakerNotes,page);
    if(type==='T09' && data.vectors?.some(v=>v.kind==='radius'||v.autoMeasure) && !activeScale(slide,deck))
      errors.add(page+' 的测量标注需要重新标定');
    if(['T01','T02','T03','T04','T07A','T13'].includes(type) && !data.bg) warnings.add(page+' 缺少背景图');
    if(['T09','T16'].includes(type) && !data.planImg) warnings.add(page+' 缺少底图');
    if(type==='T10' && !data.heroImg) warnings.add(page+' 缺少主图');
    if(deck.meta?.locale==='en' && /[\u4e00-\u9fff]/.test(JSON.stringify(data).replace(/(?:library|assets|links)\/[^"]+/g,'')))
      warnings.add(page+' 仍含中文，请复核译文');
  });
  for(const ref of resources) {
    const file=resolveAssetFilePath(ref,dir,library);
    if(!file || !fs.statSync(file).size) { errors.add('缺少素材 '+ref); continue; }
    const ext=path.extname(file).toLowerCase();
    if(['.png','.jpg','.jpeg','.webp'].includes(ext)) {
      const fd=fs.openSync(file,'r');
      try {
        const buf=Buffer.alloc(Math.min(1024*1024,fs.fstatSync(fd).size));
        const len=fs.readSync(fd,buf);
        if(!verifiedImageDimensions(buf.subarray(0,len),ext)) errors.add('图片格式或尺寸无效 '+ref);
      } finally { fs.closeSync(fd); }
    }
  }
  return {ok:!errors.size,errors:[...errors],warnings:[...warnings],pages:visible.length,
    hidden:deck.slides.length-visible.length,images:resources.size,
    notes:notes && visible.some(s=>s.speakerNotes?.trim()), web};
}

export function requireDelivery(deck,target,dir,library) {
  const report=deliveryReport(deck,target,dir,library);
  if(!report.ok) throw Object.assign(new Error(report.errors.join('；')),{status:422});
  return report;
}

// Inspect the actual serialized archive, including layouts, notes and media.
export async function verifyPptx(buffer,count) {
  const zip=await JSZip.loadAsync(buffer);
  const names=Object.keys(zip.files);
  if(names.filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).length!==count) throw new Error('PPTX 页数不一致');
  for(const name of names.filter(n=>n.endsWith('.rels'))) {
    const rels=await zip.file(name).async('string');
    for(const [element] of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      if(/TargetMode="External"/.test(element)) continue;
      const raw=element.match(/\bTarget="([^"]+)"/)?.[1];
      if(!raw) throw new Error('PPTX 关系缺失');
      const dest=path.posix.resolve('/',path.posix.dirname(name),'..',raw).slice(1);
      const file=zip.file(dest);
      if(!file || (dest.startsWith('ppt/media/') && !(await file.async('nodebuffer')).length))
        throw new Error('PPTX 存在无效关系 '+dest);
    }
  }
}
