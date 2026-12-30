import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { exportNativePptx } from '../export-native-pptx.mjs';
import { webProjection } from '../delivery-preflight.mjs';
import { editorialMode, footerTracking, hasSiteLayout, siteLayout } from '../../studio/src/editorial.mjs';

const makeDeck = speakerNotes => ({
  meta:{lang:'en',typography:'editorial',footerEn:'Landscape Strategy'},
  global:{theme:'warm-sand'},
  slides:[{id:'site',type:'T14',speakerNotes,data:{
    titleZh:'SITE LEVELS',titleEn:'场地高差',sectionTitle:'Three terraces',
    kpis:[{val:'5 m',lbl:'Level change'}],
    points:[{hd:'Upper terrace',bd:'The house is on the upper terrace.',label:'主宅位于上层。'}]
  }}]
});

test('Only explicitly selected bilingual projects use the site layout',()=>{
  const deck=makeDeck('PRIVATE NOTES');
  const view=webProjection(deck);
  assert.equal(editorialMode(view),true);
  assert.equal(editorialMode({meta:{lang:'en'}}),false);
  assert.equal(editorialMode({meta:{lang:'zh',typography:'editorial'}}),false);
  assert.equal(JSON.stringify(view).includes('PRIVATE NOTES'),false);
  const data=view.slides[0].data;
  assert.equal(hasSiteLayout(data),true);
  assert.equal(hasSiteLayout({...data,rightMode:'table-image'}),false);
  assert.equal(hasSiteLayout({points:[{hd:'Old',bd:'Old'}]}),false);
  assert.equal(hasSiteLayout({points:[null]}),false);
  assert.ok(footerTracking('Landscape') > footerTracking('Landscape '.repeat(12)));
  const boxes=siteLayout(data);
  const [hd,bd,label]=['hd','bd','label'].map(k=>boxes.find(b=>b.bindKey==='points.0.'+k));
  assert.ok(hd.y+hd.h<=bd.y && bd.y+bd.h<=label.y);
});

test('The 13-entry masterplan key stays clear of separators and the footer',()=>{
  const points=[5,6,2].map(n=>({hd:'Group',items:Array.from({length:n},()=>({num:'A',name:'House',label:'主宅'}))}));
  const boxes=siteLayout({points});
  assert.equal(boxes.filter(b=>b.bindKey?.endsWith('.name')).length,13);
  const rules=boxes.filter(b=>b.rule&&b.x>60);
  for(const b of boxes.filter(b=>!b.rule&&b.x>60)) {
    assert.ok(b.y+b.h < 94);
    assert.ok(!rules.some(r=>b.y<r.y+r.h && b.y+b.h>r.y));
  }
});

test('PowerPoint slide and notes masters own separate theme parts',async()=>{
  for (const speakerNotes of ['Presenter notes','']) {
    const deck=makeDeck(speakerNotes);
    const {buffer}=await exportNativePptx(deck,{deckDir:process.cwd()});
    const pkg=await JSZip.loadAsync(buffer);
    const read=file=>pkg.file(file).async('string');
    assert.match(await read('ppt/slideMasters/_rels/slideMaster1.xml.rels'),/theme\/theme1.xml/);
    assert.equal(Boolean(pkg.file('ppt/theme/theme2.xml')),!!speakerNotes);
    assert.equal((await read('[Content_Types].xml')).includes('theme2.xml'),!!speakerNotes);
    if(speakerNotes) {
      assert.match(await read('ppt/notesMasters/_rels/notesMaster1.xml.rels'),/theme\/theme2.xml/);
      assert.match(await read('ppt/notesSlides/notesSlide1.xml'),/Presenter notes/);
    }
    const page=await read('ppt/slides/slide1.xml');
    assert.match(page,/LANDSCAPE STRATEGY/);
    assert.match(page,/主宅位于上层/);
  }
});
