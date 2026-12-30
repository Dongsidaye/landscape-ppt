// Local regression: never invoke a paid agent. This process owns its test CLI,
// deck, HTTP server and generated PNG, all in an isolated temporary directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildLandscapeImagePrompt as prompt, THEME_VISUAL_PROFILES, REGION_BOTANY_PROFILES } from '../image-prompts.mjs';
import { hostError } from '../slot-image-gen.mjs';
import { buildWarnings } from '../ingest-slots.mjs';

test('profiles, exact safe areas, subtypes, directives and malformed ratios',()=>{
  assert.equal(Object.keys(THEME_VISUAL_PROFILES).length,6);
  assert.equal(Object.keys(REGION_BOTANY_PROFILES).length,7);
  for (const theme of Object.keys(THEME_VISUAL_PROFILES)) for (const region of Object.keys(REGION_BOTANY_PROFILES)) {
    const p=prompt({theme,region,slideType:'T10'});
    assert.equal(p.sections.length,6);
    assert.equal(p.safeZones.length,3);
    assert.ok(p.positive.includes(THEME_VISUAL_PROFILES[theme].promptEn));
    assert.ok(p.positive.includes(REGION_BOTANY_PROFILES[region].promptEn));
    assert.match(p.negative,/CAD arrows/);
  }
  for (const [coverLayout,coords] of Object.entries({classic:[42,36,96,66],'editorial-left':[0,0,46,100],'cinema-bottom':[0,65,100,100]}))
    assert.deepEqual(Object.values(prompt({slideType:'T01',coverLayout}).safeZones[0]),coords);
  for (const [slideType,key,values] of [['T11A','materialType',['wall','paving','lighting','furniture']],['T11B','treeTier',['庭荫树','林带树','造景树']]])
    assert.equal(new Set(values.map(v=>prompt({slideType,[key]:v}).positive)).size,values.length);
  for (const type of ['T14','T16','T02','T03','T04','T07B','T15']) assert.match(prompt({slideType:type}).positive,/Never fabricate/);
  for (const strength of [35,55,75]) assert.equal(prompt({mode:'restyle',strength}).promptMeta.strength,strength/100);
  assert.throws(()=>prompt({mode:'restyle',strength:0.44}));
  assert.throws(()=>prompt({aspectRatio:'0:0'}));
  assert.equal(hostError('deadline exceeded').code,'TIMEOUT');
  assert.equal(hostError('quota exceeded').code,'QUOTA_429');
  assert.equal(hostError('503').code,'CAPACITY_503');
  assert.equal(buildWarnings([{id:'x',kind:'image',aspect:1.5}],[{sourceId:'x',targetAspect:1}])[0].code,'aspect-mismatch');
});

test('isolated agy double with a real PNG, queue, cancel, host errors, apply and ingest', {skip:process.platform!=='darwin',timeout:60000},async t=>{
  const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'landscape-ac-test-')));
  const root=fileURLToPath(new URL('../../',import.meta.url));
  const deckDir=path.join(base,'deck'), folder=path.join(base,'pool'), assets=path.join(deckDir,'assets');
  const deckPath=path.join(deckDir,'deck.json');
  fs.mkdirSync(folder);fs.mkdirSync(assets,{recursive:true});
  fs.mkdirSync(path.join(base,'library'));
  const deck={global:{},slides:[{id:'slide',type:'T01',data:{bg:''}},{id:'plan',type:'T09',data:{mode:'plan'}},{id:'detail',type:'T10',data:{}}]};
  fs.writeFileSync(deckPath,JSON.stringify(deck));
  const png=path.join(base,'source.png');
  execFileSync('/usr/bin/sips',['-z','720','1280','-s','format','png',path.join(root,'library/samples/aud_1.jpg'),'--out',png]);
  fs.copyFileSync(png,path.join(folder,'彩平.png'));
  fs.symlinkSync(png,path.join(assets,'outside.png'));
  fs.writeFileSync(path.join(base,'agy'),`#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
const input=process.argv.at(-1),send=x=>console.log(JSON.stringify(x));
if(process.argv.includes('usage'))send({status:'SUCCESS',response:'limit test'});
else {
  const id=require('node:crypto').randomUUID();
  send({event:'init',conversation_id:id});
  send({event:'step_update',step_update:{tool_name:input.includes('DENY')?'run_command':'generate_image'}});
  fs.writeFileSync(path.join(__dirname,'pid'),JSON.stringify([process.pid,process.cwd()]));
  setTimeout(()=>{
    const source=path.join(__dirname,'source.png');
    if(input.includes('SYMLINK')) fs.symlinkSync(source,'result.png');
    else if(input.includes('BROKEN')) fs.writeFileSync('result.png','broken');
    else fs.copyFileSync(source,'result.png');
    const error=input.includes('QUOTA')?'429':input.includes('BUSY')?'503':'';
    send({event:'result',result:{conversation_id:id,status:error?'ERROR':'SUCCESS',error}});
  },input.includes('SLOW')?12000:60)
}`,{mode:0o700});
  const socket=net.createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  socket.close();
  await once(socket,'close');
  const server=spawn(process.execPath,[path.join(root,'server/serve.mjs'),'--deck',deckDir,'--library',path.join(base,'library'),'--port',String(port)],{
    cwd:base,env:{...process.env,TMPDIR:base,PATH:base+':/usr/bin:/bin'},stdio:['ignore','pipe','inherit'],
  });
  t.after(async()=>{
    if (server.exitCode===null && !server.signalCode) { server.kill(); await once(server,'exit'); }
    fs.rmSync(base,{recursive:true,force:true});
  });
  assert.match(String((await once(server.stdout,'data'))[0]),/STUDIO_READY/);
  const host='http://127.0.0.1:'+port, route='/api/ai/generate-image';
  const api=async(p,body,method=body?'POST':'GET',headers={})=>{
    const response=await fetch(host+p,{method,body:body && JSON.stringify(body),headers});
    return {...await response.json(),http:response.status};
  };
  const target={slideId:'slide',slotKey:'bg'};
  const submit=(description,more={})=>api(route,{...target,description,...more});
  const waitJob=async j=>{
    assert.equal(j.stage,'prompting');
    for(let n=0;n<120;n++) {
      const r=await api(route+'/'+j.jobId);
      if (['done','error'].includes(r.stage)) return r;
      await sleep(50);
    }
    assert.fail('job timeout');
  };
  const apply=(j,extra={})=>api(route+'/'+j.jobId+'/apply',extra);
  assert.equal((await api(route,target,'POST',{Origin:'https://invalid.test'})).http,403);
  for (const referenceSrc of ['../source.png','assets/../source.png','assets/outside.png','https://example.com/a.jpg','/etc/passwd'])
    assert.equal((await submit('bad',{mode:'restyle',referenceSrc})).http,400);
  assert.equal((await submit('bad',{slotKey:'__proto__.src'})).http,409);
  assert.equal((await submit('bad',{token:'expired'})).http,410);
  const a=await submit('SLOW'), b=await submit('SLOW');
  assert.equal((await submit('SLOW')).code,'QUEUE_FULL');
  for (let i=0;i<100&&!fs.existsSync(path.join(base,'pid'));i++) await sleep(40);
  const [pid,cwd]=JSON.parse(fs.readFileSync(path.join(base,'pid')));
  for(const j of [a,b]) assert.equal((await api(route+'/'+j.jobId,null,'DELETE')).http,200);
  await sleep(100);
  assert.equal(fs.existsSync(cwd),false);
  assert.throws(()=>process.kill(pid,0));
  for(const [s,code] of [['BUSY','CAPACITY_503'],['QUOTA','QUOTA_429'],['DENY','HOST_TOOL_DENIED'],['BROKEN','INVALID_IMAGE'],['SYMLINK','INVALID_IMAGE']])
    assert.equal((await waitJob(await submit(s))).code,code,s);
  assert.equal((await waitJob(await submit('portrait',{aspectRatio:'9:16'}))).code,'ASPECT_MISMATCH');
  const stale=await waitJob(await submit('stale'));
  fs.writeFileSync(deckPath,JSON.stringify({...deck,global:{backdropCover:'assets/new.png'}}));
  assert.equal((await apply(stale)).code,'STALE_TARGET');
  fs.writeFileSync(deckPath,JSON.stringify(deck));
  const job=await waitJob(await submit('valid'));
  assert.equal(job.width,1280);
  const manifest=path.join(assets,'manifest.json');
  fs.symlinkSync(deckPath,manifest);
  assert.equal((await apply(job)).http,400);
  fs.unlinkSync(manifest);
  assert.deepEqual((await Promise.all([apply(job),apply(job)])).map(r=>r.http).sort(),[200,409]);
  const scan=await api('/api/ingest/scan',{folderPath:folder});
  assert.equal(scan.counts.images,1);
  const {token}=scan;
  const candidate=await waitJob(await submit('draft',{token}));
  const result=await apply(candidate,{token});
  assert.equal(result.provenance,'ai-generated');
  assert.equal(JSON.parse(fs.readFileSync(deckPath)).slides[0].data.bg,'');
  const final=await api('/api/ingest/commit',{token,mappings:[
    {slideId:'slide',field:'bg',sourceId:result.item.id},
    {slideId:'plan',field:'planImg',syncGlobal:true,sourceId:scan.items[0].id},
  ]},'POST',{'X-Expected-Deck-Revision':(await fetch(host+'/api/deck')).headers.get('X-Deck-Revision')});
  assert.equal(final.deck.slides[0].data.bg,result.src);
  assert.equal(final.deck.slides[2].data.minimapImg,final.deck.global.masterplanImg);
  assert.equal(JSON.parse(fs.readFileSync(manifest)).length,2);
  assert.equal(final.summary.assets,1);
});
