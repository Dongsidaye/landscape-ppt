import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { createLocalBackup, buildPortablePackageBuffer, unpackPortablePackage, restoreVersion, listVersions, readDeck, inspectPortablePackage } from '../project-manager.mjs';
import { storeAsset } from '../asset-store.mjs';
import { protectAssets } from '../asset-leases.mjs';
import { scanOrphanAssets, cleanOrphanAssets, restoreTrash } from '../deck-hygiene.mjs';
import { calibratePlanScale, measureT09Vector } from '../plan-scale.mjs';
import { calibrateView, activeScale, projectSlide } from '../../studio/src/deck-model.mjs';
import { deliveryReport, webProjection, verifyPptx } from '../delivery-preflight.mjs';
import { buildStaticWebPresentation } from '../web-publish.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const fixture=()=>({meta:{title:'TEST',stage:'概念'},global:{logoMode:'none'},
  slides:[{id:'cover',type:'T01',data:{titleLine1:'{{项目名}}',bg:'assets/hero.jpg'}}]});
const picture=n=>fs.readFileSync(path.join(root,'library/samples/aud_'+n+'.jpg'));
function setup(t) {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'lppt-290-'));
  const [a,b,lib]=['A','B','library'].map(s=>path.join(base,s));
  fs.mkdirSync(lib);
  for(const dir of [a,b]) {
    fs.mkdirSync(path.join(dir,'assets'),{recursive:true});
    fs.writeFileSync(path.join(dir,'deck.json'),JSON.stringify(fixture()));
    fs.writeFileSync(path.join(dir,'assets/hero.jpg'),picture(dir===a?1:2));
  }
  const services=[];
  t.after(async()=>{
    for(const svc of services) if(svc.exitCode===null && !svc.signalCode) {
      const done=once(svc,'exit');
      svc.kill();
      await done;
    }
    fs.rmSync(base,{recursive:true,force:true});
  });
  const start=async()=>{
    const socket=net.createServer().listen(0,'127.0.0.1');
    await once(socket,'listening');
    const {port}=socket.address();
    socket.close();
    await once(socket,'close');
    const svc=spawn(process.execPath,[path.join(root,'server/serve.mjs'),'--deck',a,'--library',lib,'--port',String(port)],
      {cwd:base,stdio:['ignore','pipe','inherit']});
    services.push(svc);
    assert.match(String((await once(svc.stdout,'data'))[0]),/STUDIO_READY/);
    return 'http://127.0.0.1:'+port+'/';
  };
  return {a,b,lib,start};
}
const call=(host,route,body,rev,method='POST')=>fetch(host+'api/'+route,{method,body:JSON.stringify(body),
  headers:{'Content-Type':'application/json',...(rev?{'X-Expected-Deck-Revision':rev}:{})}});
const revision=async host=>(await fetch(host+'api/deck')).headers.get('X-Deck-Revision');

test('identical source files, independent workspaces, two server processes and stale commands',async t=>{
  const {a,b,start}=setup(t);
  const one=await start(),two=await start();
  const original=await revision(one);
  assert.equal((await fetch(one+'api/deck',{headers:{Origin:'http://example.invalid'}})).status,403);
  const expired=(await fetch(two+'api/deck')).headers.get('X-Workspace-Id');
  assert.equal((await fetch(one+'w/'+expired+'/api/deck')).status,410);
  const switched=await call(one,'project/switch',{deckDir:b});
  const second=new URL(switched.headers.get('X-Workspace-Url'),one).href;
  assert.notEqual(original,await revision(second));
  assert.equal(original,await revision(two));
  for(const rev of [null,original]) {
    const r=await call(second,'deck?force=1',fixture(),rev,'PUT');
    assert.equal(r.status,409);
  }
  const next=title=>({...fixture(),meta:{title}});
  const results=await Promise.all([call(one,'deck',next('FIRST'),original,'PUT'),
    call(two,'project/save',{deck:next('SECOND')},original)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const preview=await (await call(one,'project/orphan-assets/scan',{})).json();
  const clean=()=>call(one,'project/orphan-assets/clean',{ticket:preview.ticket});
  assert.equal((await clean()).status,200);
  assert.equal((await clean()).status,409);
  const latest=await revision(one);
  assert.notEqual(latest,original);
  for(const route of ['project/save','project/backup','versions','snapshots','versions/restore','snapshots/restore',
      'project/open-package?mode=replace','hub/cherry-pick/commit','ingest/commit']) {
    assert.equal((await call(one,route,{deck:fixture()},original)).status,409,route);
  }
  assert.equal(await revision(two),latest);
  assert.equal(readDeck(b).meta.title,'TEST');
  const manifest=fs.readFileSync(path.join(a,'manifest.json'),'utf8');
  assert.equal(JSON.parse(manifest).title,readDeck(a).meta.title);
  const ghost=next('PREVIEW');
  ghost.slides[0].speakerNotes='INTERNAL';
  const web=await call(one,'publish/web-bundle',{deck:ghost});
  assert.equal(web.status,200);
  const zip=await JSZip.loadAsync(await web.arrayBuffer());
  assert.equal(JSON.parse(await zip.file('deck.json').async('text')).slides[0].data.titleLine1,'PREVIEW');
  ghost.slides[0].hidden=true;
  for(const route of ['publish/web-bundle','export-pdf','export-pptx']) {
    assert.equal((await call(one,route,{deck:ghost})).status,422);
  }
  assert.equal(await revision(one),latest);
  assert.equal(fs.readFileSync(path.join(a,'manifest.json'),'utf8'),manifest);
  const copied=await (await call(one,'project/save-copy',{deck:next('COPY'),newName:'conflict copy'})).json();
  assert.equal(readDeck(copied.destDir).meta.title,'conflict copy');
  const duplicate=await call(one,'project/switch',{deckDir:copied.destDir});
  const host=new URL(duplicate.headers.get('X-Workspace-Url'),one);
  const pack=await fetch(new URL('api/project/export-package',host));
  assert.equal(pack.status,200);
  assert.match(decodeURIComponent(pack.headers.get('X-Package-Version')),/[^ -~]/);
  assert.equal((await inspectPortablePackage(await pack.arrayBuffer())).integrity,'full');
  assert.equal(await revision(two),latest);
});

test('archive collisions preserve previous media bytes, reject corruption before replacement',async t=>{
  const {a,b,lib}=setup(t);
  const {buffer}=await buildPortablePackageBuffer(a,{libraryDir:lib});
  assert.equal((await inspectPortablePackage(buffer)).integrity,'full');
  const bad=await JSZip.loadAsync(buffer);
  bad.file('assets/hero.jpg',picture(2));
  await assert.rejects(unpackPortablePackage(await bad.generateAsync({type:'nodebuffer'}),b,{libraryDir:lib}),/校验失败/);
  assert.deepEqual(readDeck(b),fixture());
  const result=await unpackPortablePackage(buffer,b,{libraryDir:lib});
  assert.ok(fs.existsSync(result.backup));
  const incoming=readDeck(b).slides[0].data.bg;
  assert.notEqual(incoming,'assets/hero.jpg');
  assert.deepEqual(fs.readFileSync(path.join(b,incoming)),picture(1));
  const snapshot=listVersions(b).find(v=>v.name.includes('导入 .lppt'));
  restoreVersion(b,snapshot.id);
  assert.deepEqual(readDeck(b),fixture());
  assert.deepEqual(fs.readFileSync(path.join(b,readDeck(b).slides[0].data.bg)),picture(2));
  const first=storeAsset(b,picture(1),'hero.jpg');
  assert.equal(storeAsset(b,picture(1),'new.jpg').src,first.src);
  assert.equal(first.src,incoming);
  assert.throws(()=>storeAsset(b,picture(1),'assets/../outside.jpg',{preserveName:true}),/非法/);
});

test('cleanup accepts only unchanged previewed objects, protects active work and restores trash',t=>{
  const {a}=setup(t);
  const put=name=>fs.writeFileSync(path.join(a,'assets',name),picture(1));
  ['loose.jpg','leased.jpg','changed.jpg','undo.jpg'].forEach(put);
  const scan=scanOrphanAssets(a);
  put('late.jpg');
  protectAssets(a,['assets/leased.jpg']);
  fs.writeFileSync(path.join(a,'assets/changed.jpg'),picture(2));
  const cleaned=cleanOrphanAssets(a,{relPaths:scan.orphans,protectedRefs:['assets/undo.jpg']});
  assert.deepEqual(cleaned.cleaned,['assets/loose.jpg']);
  assert.equal(restoreTrash(a).count,1);
  assert.deepEqual(fs.readFileSync(path.join(a,'assets/loose.jpg')),picture(1));
});

test('line, zone, smooth curve, radius recalibration, changed map and independent T16 frame',()=>{
  const cal=meters=>calibratePlanScale({p1:[0,0],p2:[100,0],meters});
  assert.throws(()=>calibratePlanScale({p1:[0,0],p2:[null,1],meters:1}));
  const line={legendId:'route',kind:'line',points:[[0,0],[3,0],[3,4]]};
  const scale={metersPerPctX:1,metersPerPctY:1};
  assert.equal(measureT09Vector(line,scale).areaSqm,0);
  assert.equal(measureT09Vector(line,scale).lengthMeters,7);
  const zone=measureT09Vector(line,scale,[{id:'route',kind:'zone'}]);
  assert.deepEqual([zone.areaSqm,zone.lengthMeters],[6,12]);
  assert.ok(measureT09Vector({...line,smooth:true,points:[[0,0],[50,0],[50,50]]},scale).lengthMeters>100);
  const s={type:'T09',data:{vectors:[{kind:'radius',radiusMeters:50}]}};
  const detail={type:'T16',data:{planImg:'detail'}};
  const deck={global:{masterplanImg:'a'},slides:[s,structuredClone(s),detail]};
  assert.equal(calibrateView(deck,s,cal(100)),2);
  calibrateView(deck,detail,cal(300));
  assert.equal(calibrateView(deck,s,cal(200)),2);
  assert.equal(activeScale(detail,deck).refMeters,300);
  assert.equal(deck.slides[1].data.vectors[0].rxPct,25);
  s.data.planFocal={zoom:2};
  assert.equal(activeScale(s,deck),null);
  assert.equal(deliveryReport(deck,'pptx','.','.').ok,false);
  deck.global.masterplanImg='b';
  assert.equal(activeScale(deck.slides[1],deck),null);
});

test('shared variables, private fields, static dependency closure and invalid OOXML relations',async t=>{
  const {a,lib}=setup(t);
  const deck=fixture();
  const slide=deck.slides[0];
  slide.speakerNotes='{{汇报阶段}} INTERNAL';
  assert.equal(projectSlide(slide,deck).speakerNotes,'概念 INTERNAL');
  assert.equal(projectSlide(slide,deck).data.titleLine1,'TEST');
  assert.equal(slide.data.titleLine1,'{{项目名}}');
  deck.variables=[{key:'项目名',value:'SHADOW'},{key:'private',value:'INTERNAL'}];
  deck.slides.push({...slide,hidden:true,data:{titleLine1:'INTERNAL'}});
  deck.global.masterplanImg='assets/INTERNAL.jpg';
  deck.revisions=[{text:'INTERNAL'}];
  slide.annotations=['INTERNAL'];
  const alternate=webProjection({...deck,global:{masterplanImg:'assets/public.jpg'},slides:[
    {type:'T12',data:{mode:'dark',darkTitle:'public',summaryRows:[{label:'INTERNAL'}]}},
    {type:'T11A',data:{count:1,items:[{cap:'public',private:'INTERNAL'},{cap:'INTERNAL'}]}},
    {type:'T09',data:{mode:'plan',vectors:[{label:'INTERNAL'}]}},
    {type:'T14',data:{tableImg:'assets/INTERNAL.jpg'}},
  ]});
  assert.match(JSON.stringify(alternate),/public/);
  assert.doesNotMatch(JSON.stringify(alternate),/INTERNAL/);
  const pub=webProjection(deck);
  assert.equal(pub.slides.length,1);
  assert.doesNotMatch(JSON.stringify(pub),/INTERNAL|SHADOW/);
  const result=await buildStaticWebPresentation(a,{deckOverride:deck,libraryDir:lib});
  const zip=await JSZip.loadAsync(result.zipBuffer);
  for(const file of ['src/renderer.js','src/element-style.js','src/deck-model.mjs']) assert.ok(zip.file(file));
  assert.doesNotMatch(await zip.file('deck.json').async('text'),/INTERNAL|SHADOW/);
  const bad=new JSZip();
  bad.file('ppt/slides/slide1.xml','<slide/>');
  bad.file('ppt/slides/_rels/slide1.xml.rels','<Relationship Target="../media/missing.png"/>');
  await assert.rejects(verifyPptx(await bad.generateAsync({type:'nodebuffer'}),1),/无效关系/);
});

test('a portable archive is read-only and fails early for missing current or historical dependencies',async t=>{
  const {a,lib}=setup(t);
  const opts={libraryDir:lib};
  await buildPortablePackageBuffer(a,opts);
  assert.equal(fs.existsSync(path.join(a,'history')),false);
  const deck=fixture();
  deck.slides[0].data.bg='assets/missing.jpg';
  await assert.rejects(buildPortablePackageBuffer(a,{...opts,deckOverride:deck}),{status:422});
  deck.slides[0].data.bg='library/missing.jpg';
  fs.mkdirSync(path.join(a,'snapshots'));
  fs.writeFileSync(path.join(a,'snapshots','old.json'),JSON.stringify({id:'old',deck}));
  await assert.rejects(buildPortablePackageBuffer(a,opts),{status:422});
  assert.equal(fs.existsSync(path.join(a,'history')),false);
  await assert.rejects(createLocalBackup(a,opts),{status:422});
  assert.deepEqual(fs.readdirSync(path.join(a,'backups')),[]);
  assert.deepEqual(fs.readdirSync(path.join(a,'snapshots')),['old.json']);
  const {buffer}=await buildPortablePackageBuffer(a,{...opts,includeHistory:false});
  assert.equal((await inspectPortablePackage(buffer)).integrity,'full');
});

test('explicitly hidden text and pictures never leave a visible slide in the web archive',async t=>{
  const {a,lib}=setup(t);
  const deck=fixture();
  deck.slides[0].data.titleLine2='INTERNAL';
  deck.slides[0].data._elLayout={'text:titleLine2':{hidden:true}};
  deck.slides.push({id:'board',type:'T11A',data:{items:[
    {img:'assets/hero.jpg',label:'INTERNAL'},{img:'assets/public.jpg',label:'public'}
  ],_elLayout:{'img:items.0.img':{hidden:true},'text:items.0.label':{hidden:true}}}});
  delete deck.slides[0].data.bg;
  fs.writeFileSync(path.join(a,'assets/public.jpg'),picture(2));
  const result=await buildStaticWebPresentation(a,{deckOverride:deck,libraryDir:lib});
  const zip=await JSZip.loadAsync(result.zipBuffer);
  assert.ok(zip.file('assets/public.jpg'));
  assert.ok(!zip.file('assets/hero.jpg'));
  assert.doesNotMatch(await zip.file('deck.json').async('text'),/INTERNAL|hero\.jpg/);
  assert.equal(deck.slides[1].data.items[0].label,'INTERNAL');
  assert.equal(deck.slides[1].data.items[0].img,'assets/hero.jpg');
});
