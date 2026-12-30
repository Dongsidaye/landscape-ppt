export function buildVariablesMap(deck) {
  const map = new Map();
  if (deck?.meta?.title) map.set('项目名', String(deck.meta.title).trim());
  if (deck?.meta?.stage) map.set('汇报阶段', String(deck.meta.stage).trim());
  const list = Array.isArray(deck?.variables) ? deck.variables : [];
  for (const v of list) {
    const k = String(v?.key || '').trim();
    if (!k || ['项目名','汇报阶段'].includes(k)) continue;
    const val = String(v?.value ?? '').trim();
    const unit = String(v?.unit || '').trim();
    const combined = unit && val && !val.endsWith(unit) ? `${val}${unit}` : val;
    map.set(k, combined);
  }
  return map;
}

export function resolveDeckTextVariables(text, deck) {
  if (typeof text !== 'string' || !text.includes('{{')) return text;
  const map = buildVariablesMap(deck);
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (full, rawKey) => {
    const key = String(rawKey || '').trim();
    if (map.has(key) && map.get(key) !== '') return map.get(key);
    return full;
  });
}

// SVG 与 OOXML 的 Catmull-Rom 段按相同参数采样，弧长和面积为近似值。
function trace(points, closed, smooth, visit) {
  const n=points.length;
  const count=closed ? n : n-1;
  const at=i=>points[closed ? (i+n)%n : Math.max(0,Math.min(i,n-1))];
  for(let i=0;i<count;i++){
    if(!smooth || n<3){visit(at(i+1)); continue;}
    const [a,b,c,d]=[at(i-1),at(i),at(i+1),at(i+2)];
    for(let j=1;j<=48;j++){
      const t=j/48;
      visit([0,1].map(k=>b[k]+0.5*t*((c[k]-a[k])+t*((2*a[k]-5*b[k]+4*c[k]-d[k])+t*(3*(b[k]-c[k])+d[k]-a[k])))));
    }
  }
}

export function measureT09Vector(v,scale,legendLines=[]) {
  const mx=scale?.metersPerPctX, my=scale?.metersPerPctY;
  if(!v || ![mx,my].every(x=>Number.isFinite(x) && x>0)) return null;
  const legend=v.legendId && legendLines.find(item=>item.id===v.legendId);
  const kind=v.kind==='radius' ? v.kind : legend?.kind || v.kind || 'line';
  if(kind==='radius'){
    const radiusMeters=Number(v.radiusMeters);
    if(!Number.isFinite(radiusMeters) || radiusMeters<=0) return null;
    const areaSqm=Math.round(Math.PI*radiusMeters**2);
    const walkMinutes=+(radiusMeters/75).toFixed(1);
    return {kind,radiusMeters,areaSqm,walkMinutes,summary:'R='+radiusMeters+'m · 步行约 '+walkMinutes+' 分钟 · 覆盖 '+areaSqm.toLocaleString('en-US')+'㎡'};
  }
  const points=v.points, closed=kind==='zone';
  if(kind==='dot' || !Array.isArray(points) || points.length<(closed?3:2) ||
     points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))) return null;
  let length=0, twiceArea=0, [x,y]=points[0];
  trace(points,closed,legend ? legend.smooth : v.smooth,([a,b])=>{
    length+=Math.hypot((a-x)*mx,(b-y)*my);
    if(closed) twiceArea+=x*b-y*a;
    x=a; y=b;
  });
  const areaSqm=Math.round(Math.abs(twiceArea)*mx*my/2);
  const lengthMeters=Math.round(length), walkMinutes=+(length/75).toFixed(1);
  const lengthSummary=lengthMeters+'m · 步行约 '+walkMinutes+' 分钟';
  const areaSummary=closed ? areaSqm.toLocaleString('en-US')+'㎡' : '';
  return {kind,lengthMeters,walkMinutes,areaSqm,lengthSummary,areaSummary,
    summary:closed ? areaSummary+' · 周长 '+lengthMeters+'m' : lengthSummary,
    label:closed ? areaSummary : lengthMeters+'m · '+walkMinutes+'min'};
}

export function planView(slide,deck) {
  const d=slide.data || {}, global=deck.global?.masterplanImg;
  const src=slide.type==='T09' ? (d.useGlobalPlan!==false && global)||d.planImg : d.planImg||global;
  const {x=50,y=50,zoom=1}=d.planFocal || {};
  const {w,h}=d._elLayout?.['img:planImg'] || {};
  return {type:slide.type,src:src||'',x,y,zoom,w:w??null,h:h??null};
}
function matches(view,other) {
  return other && Object.keys(view).every(k=>view[k]===other[k]);
}
// Old files had only a global scale. Bind it to the first linked plan once,
// before any edit can change the map or crop.
export function bindLegacyScale(deck) {
  const scale=deck.global?.planScale;
  if(scale && !scale.view) {
    const initial=deck.slides.find(s=>s.type==='T09' && s.data?.useGlobalPlan!==false);
    if(initial) scale.view=planView(initial,deck);
  }
}
export function activeScale(slide,deck) {
  const view=planView(slide,deck);
  const local=slide.data?.planScale;
  if(matches(view,local?.view)) return local;
  const shared=deck.global?.planScale;
  if(slide.type==='T09' && shared && slide.data?.useGlobalPlan!==false &&
     (!shared.view || matches(view,shared.view))) return shared;
  return null;
}

function refreshMeasurements(d,scale) {
  for(const v of d.vectors || []) {
    if(v.kind==='radius' && v.radiusMeters>0) {
      v.rxPct=+(v.radiusMeters/scale.metersPerPctX).toFixed(6);
      v.ryPct=+(v.radiusMeters/scale.metersPerPctY).toFixed(6);
    } else if(v.autoMeasure) {
      v.label=measureT09Vector(v,scale,d.legendLines)?.label || '';
    }
  }
}

export function calibrateView(deck,slide,scale) {
  const view=planView(slide,deck);
  const value=scale && {...scale,view};
  const shared=slide.type==='T09' && slide.data.useGlobalPlan!==false && view.src===deck.global?.masterplanImg;
  const affected=shared ? deck.slides.filter(s=>s.type==='T09' && s.data.useGlobalPlan!==false && matches(view,planView(s,deck))) : [slide];
  // Keep the previous scale on other crops. Never transfer it to a different map.
  if(shared) {
    const old=deck.global.planScale;
    if(old) for(const s of deck.slides) {
      if(s.type==='T09' && !affected.includes(s) && activeScale(s,deck)===old)
        s.data.planScale={...old,view:planView(s,deck)};
    }
    if(value) deck.global.planScale=value;
    else delete deck.global.planScale;
  }
  for(const s of affected) {
    delete s.data.planScale;
    if(value) {
      if(!shared) s.data.planScale=value;
      refreshMeasurements(s.data,value);
    }
  }
  return affected.length;
}

function resolveData(obj,deck,key) {
  if(typeof obj==='string') {
    if(/^(assets|links|library)\//.test(obj) || /^(id|key|legendId|bindKey|src|type|mode)$/.test(key)) return obj;
    return resolveDeckTextVariables(obj,deck);
  }
  if(Array.isArray(obj)) return obj.map(v=>resolveData(v,deck,key));
  if(obj && typeof obj==='object') return Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,resolveData(v,deck,k)]));
  return obj;
}
export function projectSlide(slide,deck) {
  const data=resolveData(slide.data||{},deck);
  if(slide.type==='T09') {
    const scale=activeScale(slide,deck);
    if(scale) refreshMeasurements(data,scale);
  }
  return {...slide,data,speakerNotes:resolveDeckTextVariables(slide.speakerNotes||'',deck)};
}
