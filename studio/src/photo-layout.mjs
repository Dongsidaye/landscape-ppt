// The Studio, print viewer and native slide must use the same text and crop coordinates.
// Other templates already emit the standard deck footer. On a split plan, keep the
// lettering inside the map column so that it never crosses the two backgrounds.
export function additionalFooter(type, spread) {
  if (type === 'T09') return {x:32.7, w:64, color:'F7F1E6'};
  if (spread) return {x:15, w:70, color:'F7F1E6'};
  if (type === 'T01' || type === 'T13') return {x:15, w:70};
  return null;
}

export function pictureSpread(type, d, withFooter = false) {
  const atlas = type === 'T14' && d.rightMode === 'atlas';
  const solo = type === 'T11A' && Array.isArray(d.items) && d.items.length === 1 && Number(d.count) === 1 &&
    ['photo-top', 'photo-bottom', 'drawing'].includes(d.layout);
  if (!atlas && !solo) return null;
  const page = {fields:[], rules:[], stops:[], background:'000000'};
  const field = (bindKey,text,x,y,w,h,sizePt,color='FFFFFF',bold=false,letterSpc=0,align='l',lineSpcPct=100) => {
    if (text) page.fields.push({bindKey,text,x,y,w,h,sizePt,color,bold,letterSpc,align,lineSpcPct});
  };
  const rule = (x,y,w,h,fill) => page.rules.push({x,y,w,h,fill});
  const full = {x:0,y:0,w:100,h:100};
  if (atlas) {
    // Preserve the whole diagram, including line endings, the gate and elevation labels.
    page.image = {x:0,y:withFooter ? 1.8 : 4.15,w:74,h:91.7,imgKey:'mapImg',src:d.mapImg,focal:d.mapFocal,fit:'contain'};
    const x=76.1, w=21.8;
    field('siteTag',d.siteTag,x,5.8,w,3.3,12,'EED5A7',true,2.3);
    field('titleZh',d.titleZh,x,10.7,w,5,21,'FFFFFF',true);
    field('titleEn',d.titleEn,x,16.5,w,3.8,13,'D7D5CE',false,0.65);
    const keys = (Array.isArray(d.kpis) ? d.kpis : []).slice(0,4);
    const step = keys.length===4 ? 17.2 : 22.3;
    keys.forEach((k,i)=>{
      if (!k) return;
      const y=26+i*step, path='kpis.'+i+'.';
      if (typeof k.color==='string' && /^[a-f0-9]{6}$/i.test(k.color)) rule(x,y+1.45,1.18,0.58,k.color);
      field(path+'val',k.val,x+1.99,y,w-1.99,3.65,16.5,'FFFFFF',true);
      field(path+'lbl',k.lbl,x+1.99,y+4.1,w-1.99,6.1,13,'F3F2EF',false,0,'l',109);
      field(path+'en',k.en,x+1.99,y+10.25,w-1.99,3.45,11.5,'D2CDC4');
    });
    return page;
  }
  const a=d.items[0];
  if (!a?.img) return null;
  page.image = {...full,imgKey:'items.0.img',src:a.img,focal:a.focal,fit:'cover'};
  if (d.layout === 'drawing') {
    // Fit the complete linework without stretching it or trimming the signature.
    page.image.fit = 'contain';
    if (withFooter) page.image.h = 93.5;
    if (a.fit === 'contain') page.background = '040404';
    field('titleZh',d.titleZh,3.8,4.1,65,4.5,21,'FFFFFF',true,0.55);
    field('titleEn',d.titleEn,3.8,9,55,3.3,12.5,'EEDAC3',false,0.7);
    return page;
  }
  const top=d.layout==='photo-top';
  const y=top ? 5.3 : (withFooter ? 68.6 : 70);
  const stops=[[0,90],[13,79],[24,73],[29,67],[38,25],[51,0],[100,0]];
  // A top caption leaves the lower edge of a bright photo entirely exposed.
  if (top && withFooter) stops.splice(-1,1,[81,0],[90,28],[95,70],[100,79]);
  page.stops=stops.map(([pos,alpha])=>({color:'060908',alpha,pos:top ? pos : 100-pos})).sort((a,b)=>a.pos-b.pos);
  field('items.0.title',a.title,4.35,y,91.3,3.5,13,'FFE6B5',true,2.6);
  field('titleZh',d.titleZh,4.25,y+4.5,91.6,7.15,35,'FFFFFF',true,0.05);
  field('items.0.desc',a.desc,4.35,y+12.5,91.3,5.35,17,'FFFFFF');
  field('titleEn',d.titleEn,4.35,y+18.6,91.3,3.8,13,'F7F1E6',false,0.55);
  return page;
}
