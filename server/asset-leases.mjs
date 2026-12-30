import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicJson } from './asset-store.mjs';

// A second Studio process may be cleaning this project while the first still
// has an unsaved upload, undo stack or an import on the canvas.
function leaseDir(dir) {
  const root=path.join(dir,'.studio-leases');
  const st=fs.lstatSync(root,{throwIfNoEntry:false});
  if(st && !st.isDirectory()) throw new Error('素材保护目录不可用');
  return root;
}
export function protectAssets(dir,objects,client=randomUUID()) {
  if(!/^[a-f0-9-]{36}$/.test(client)) throw new Error('无效的窗口标识');
  const refs=new Set();
  function visit(x) {
    if(typeof x==='string' && x.startsWith('assets/')) refs.add(x);
    else if(x && typeof x==='object') Object.values(x).forEach(visit);
  }
  visit(objects);
  if(!refs.size) return;
  const root=leaseDir(dir);
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  atomicJson(path.join(root,client+'.json'),{expires:Date.now()+30*60*1000,refs:[...refs]});
}
export function activeRefs(dir) {
  const root=leaseDir(dir);
  if(!fs.existsSync(root)) return [];
  const refs=[];
  for(const entry of fs.readdirSync(root,{withFileTypes:true})) {
    if(!entry.isFile() || !/^[a-f0-9-]{36}\.json$/.test(entry.name)) continue;
    const file=path.join(root,entry.name);
    const lease=JSON.parse(fs.readFileSync(file,'utf8'));
    if(lease.expires>Date.now()) refs.push(...lease.refs);
    else fs.unlinkSync(file);
  }
  return refs;
}
