import test from 'node:test';
import assert from 'node:assert/strict';
import { pictureSpread } from '../../studio/src/photo-layout.mjs';
import { webProjection } from '../delivery-preflight.mjs';
import { exportNativePptx } from '../export-native-pptx.mjs';
import JSZip from 'jszip';

const photo = layout => ({layout,titleZh:'Arrival',titleEn:'入口',count:1,items:[{img:'assets/drive.jpg',title:'A',desc:'The drive curves uphill.'}]});
test('Legacy galleries and empty slots continue to use the mosaic editor',()=>{
  for (const d of [photo(''), {...photo('drawing'),count:2}, {...photo('photo-top'),items:[{}]}, {...photo('photo-bottom'),items:[]}])
    assert.equal(pictureSpread('T11A',d),null);
  assert.equal(pictureSpread('T14',{rightMode:'editorial'}), null);
});
test('Full-bleed photos have a mask under the caption only, while drawings retain all edges',()=>{
  const sketch=pictureSpread('T11A',photo('drawing'));
  assert.equal(sketch.image.fit,'contain');
  assert.equal(sketch.stops.length,0);
  for (const side of ['top','bottom']) {
    const p=pictureSpread('T11A',photo('photo-'+side));
    assert.equal(p.image.fit,'cover');
    assert.equal(p.fields.length,4);
    assert.equal(p.stops.at(side==='top'?0:-1).alpha,90);
    assert.equal(p.stops.at(side==='top'?-1:0).alpha,0);
    for (const [i,f] of p.fields.entries()) {
      assert.ok(f.y>=0 && f.y+f.h<=100 && f.x+f.w<=100);
      if(i) assert.ok(p.fields[i-1].y+p.fields[i-1].h<=f.y);
    }
  }
});
test('The circulation legend does not cover the plan and only uses valid key colours',()=>{
  const data={rightMode:'atlas',mapImg:'assets/plan.png',kpis:['abcdef','002233','884488','bad"'].map(color=>({val:'Key',lbl:'Route',en:'通道',color}))};
  const page=pictureSpread('T14',data);
  assert.equal(page.rules.length,3);
  assert.equal(page.image.fit,'contain');
  for(const box of [...page.rules,...page.fields]) assert.ok(box.x>=page.image.x+page.image.w && box.y+box.h<100);
});
test('The web copy and native PPTX both retain the editable overlay with the same text',async()=>{
  const deck={meta:{lang:'en',typography:'editorial'},global:{theme:'sandstone-gold'},
    slides:[{id:'a',type:'T11A',data:photo('photo-top'),speakerNotes:'Presenter notes'}]};
  const web=webProjection(deck);
  const fields = pictureSpread('T11A', web.slides[0].data).fields;
  assert.equal(fields.length,4);
  assert.ok(!JSON.stringify(web).includes('Presenter notes'));
  const {buffer}=await exportNativePptx(deck,{deckDir:process.cwd()});
  const zip=await JSZip.loadAsync(buffer);
  const xml=await zip.file('ppt/slides/slide1.xml').async('string');
  assert.ok(xml.includes('<a:gradFill'));
  for(const f of fields) assert.ok(xml.includes('<a:t>'+f.text+'</a:t>'));
});

test('Editorial footer keeps sketch and atlas clear and shades both ends on top-caption photos',()=>{
  const top=pictureSpread('T11A',photo('photo-top'),true);
  assert.ok(top.stops.at(-1).alpha>=70);
  assert.ok(top.stops.every((s,i,a)=>!i || s.pos>a[i-1].pos));
  for(const page of [pictureSpread('T11A',photo('drawing'),true),pictureSpread('T14',{rightMode:'atlas'},true)]) {
    assert.equal(page.image.fit,'contain');
    assert.ok(page.image.y+page.image.h<94.6);
  }
  const bottom=pictureSpread('T11A',photo('photo-bottom'),true);
  assert.ok(bottom.fields.at(-1).y+bottom.fields.at(-1).h<=92);
});
test('Web and native export use exactly one footer on new spreads, gallery, covers and plan, preserving legacy output',async()=>{
  const deck={meta:{lang:'en',typography:'editorial',footerEn:'Garden footer',footerAll:true},global:{theme:'sandstone-gold',logoMode:'none'},
    slides:[['T01',{}],['T11A',photo('photo-top')],['T11A',photo('drawing')],['T11A',{count:2,items:[{},{}]}],['T14',{rightMode:'atlas'}],['T09',{mode:'plan',hideScaleBar:true}],['T13',{}]].map(([type,data],i)=>({id:'s'+i,type,data}))};
  for (const flag of [true,false]) {
    deck.meta.footerAll=flag;
    const web=webProjection(deck);
    assert.equal(!!web.meta.footerAll,flag);
    const {buffer}=await exportNativePptx(deck,{deckDir:process.cwd()});
    const zip=await JSZip.loadAsync(buffer);
    for (let i=0;i<deck.slides.length;i++) {
      const xml=await zip.file('ppt/slides/slide'+(i+1)+'.xml').async('string');
      assert.equal(xml.split('<a:t>GARDEN FOOTER</a:t>').length-1,flag||i===3?1:0, 'slide '+(i+1));
    }
  }
});
