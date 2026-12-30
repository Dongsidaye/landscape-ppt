// English-led bilingual layouts. Both clients use slide percentages and PowerPoint points.
export const editorialMode = deck => deck?.meta?.lang === 'en' && deck.meta.typography === 'editorial';
export function footerTracking(text) {
  const n = Array.from(String(text).trim()).length;
  return Math.max(0, Math.min(5.35, 800 / Math.max(n, 1) - 6.6));
}
export const siteImage = { x:2, y:13.5, w:58.6, h:72.5 };

export function hasSiteLayout(d) {
  return d.rightMode !== 'table-image' && Array.isArray(d.points) && d.points.length > 0 &&
    d.points.length <= 3 && (d.points.every(p => Array.isArray(p?.items)) ||
    (d.points.every(p => p && !Array.isArray(p.items)) && d.points.some(p => p.label)));
}

export function siteLayout(d) {
  const elements = [];
  function field(bindKey, text, x, y, w, h, sizePt, tone='text', bold=false, letterSpc=0, align='l') {
    elements.push({bindKey, text, x, y, w, h, sizePt, tone, bold, letterSpc, align});
  }
  function rule(x,y,w,h=0.09,alpha=35) { elements.push({rule:true,x,y,w,h,alpha}); }
  rule(2,87.2,58.6);
  field('mapCaption', d.mapCaption, 2,88.25,58.6,3.1,11,'textSec');
  field('siteTag',d.siteTag,63.2,13.4,34.8,2.3,10,'primary',true,2.5);
  field('sectionTitle',d.sectionTitle,63.2,16.6,34.8,4.3,20,'text',true,0.25);
  rule(63.2,22.1,34.8,0.14,92);
  const points = (d.points || []).slice(0,3);
  if (points.length && points.every(p => Array.isArray(p.items))) {
    // A program legend has one alignment for each language, even across groups.
    const count = points.reduce((sum,p)=>sum+p.items.length,0);
    const step = Math.min(4.2, (68 - 5.2*points.length) / Math.max(1,count));
    let y = 23.6;
    points.forEach((group,i)=>{
      if (i) rule(63.2,y-0.7,34.8);
      field(`points.${i}.hd`,group.hd,63.2,y,34.8,3.1,11.5,'primary',true,1.4);
      y += 3.9;
      group.items.forEach((item,j)=>{
        const key = `points.${i}.items.${j}`;
        field(key+'.num',item.num,63.2,y,2.5,3.1,13.5,'primary',true);
        field(key+'.name',item.name,66.1,y,21.4,3.1,13,'text',true);
        field(key+'.label',item.label,87.7,y,10.3,3.1,11,'textBody',false,0.4,'r');
        y += step;
      });
      y += 1.3;
    });
    return elements;
  }
  (d.kpis||[]).slice(0,4).forEach((k,i)=>{
    const x=63.2+17.9*(i%2), y=24.0+9.4*Math.floor(i/2);
    rule(x,y+0.65,0.075,6.75,42);
    field(`kpis.${i}.val`,k.val,x+1,y,15.85,4.55,21,'primary',true,0.4);
    field(`kpis.${i}.lbl`,k.lbl,x+1,y+4.95,15.85,2.9,10.5,'textBody');
  });
  points.forEach((point,i)=>{
    const y=43.6+16*i;
    rule(63.2,y,34.8);
    field(null,String(i+1).padStart(2,'0'),63.2,y+1.55,3.1,3.9,16,'primary',false,1);
    field(`points.${i}.hd`,point.hd,66.8,y+1.55,31.2,3.55,14.5,'text',true);
    field(`points.${i}.bd`,point.bd,66.8,y+5.3,31.2,6.3,13.5,'textSec');
    if (point.label) field(`points.${i}.label`,point.label,66.8,y+11.8,31.2,2.95,11,'textBody',false,0.45);
  });
  return elements;
}
