import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

export const digest = buf => createHash('sha256').update(buf).digest('hex');

export function safeChild(root, relative) {
  const parts = relative.split('/');
  if (parts.some(x=>!x || x.startsWith('.') || /[\\:\0]/.test(x))) throw new Error('非法素材路径');
  let target = root;
  for (const part of parts) {
    target = path.join(target,part);
    if (fs.lstatSync(target,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('素材路径不可包含符号链接');
  }
  return target;
}

// Existing relative names are immutable. Keep legacy names on first import,
// address new uploads by content and never truncate a file on collision.
export function storeAsset(root, bytes, preferred, {preserveName=false,prefix='img'}={}) {
  const hash = digest(bytes);
  const ext = path.extname(preferred).toLowerCase().replace(/^\.jpeg$/,'.jpg');
  if (!/^\.[a-z0-9]{1,12}$/.test(ext)) throw new Error('素材扩展名无效');
  const hashed = 'assets/'+prefix+'_'+hash+ext;
  const choices = preserveName ? [preferred,hashed] : [hashed];
  for (const src of choices) {
    const dest = safeChild(root,src);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    if (fs.existsSync(dest)) {
      if (fs.statSync(dest).isFile() && digest(fs.readFileSync(dest))===hash) return {src,created:false,hash};
      continue;
    }
    fs.writeFileSync(dest,bytes,{flag:'wx'});
    return {src,created:true,hash};
  }
  throw new Error('素材内容与已有存档不一致，已停止写入');
}

export function atomicJson(file, data) {
  const tmp = file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,JSON.stringify(data,null,2),{flag:'wx'});
    fs.renameSync(tmp,file);
  } finally { fs.rmSync(tmp,{force:true}); }
}

export async function validatePackage(zip) {
  const deckFile = zip.file('deck.json');
  if (!deckFile) throw new Error('工程包缺少 deck.json');
  const manifest = zip.file('manifest.json') ? JSON.parse(await zip.file('manifest.json').async('string')) : null;
  if (manifest && (manifest.format!=='landscape-ppt-package' || String(manifest.schemaVersion)!=='1.0'))
    throw new Error('无法识别的工程包版本');
  const entries = Object.values(zip.files).filter(f=>!f.dir);
  if (entries.length>12000) throw new Error('工程包文件过多');
  let size=0;
  for (const e of entries) {
    const name = e.unsafeOriginalName || e.name;
    if (name!==e.name || name.split('/').some(x=>!x || x==='..' || x==='.') || /[\\:\0]/.test(name)) throw new Error('工程包包含非法路径');
    size += e._data?.uncompressedSize || 0;
    if (size > 1024**3) throw new Error('工程包解压后超过 1 GB');
  }
  const raw = await deckFile.async('nodebuffer');
  const deck = JSON.parse(raw);
  if (!Array.isArray(deck?.slides) || deck.slides.some(s=>!s?.type)) throw new Error('无效的页面数据');
  const checks = manifest?.checksums || {};
  for (const [file,sum] of Object.entries(checks)) {
    const entry=zip.file(file);
    if (!entry || 'sha256:'+digest(file==='deck.json'?raw:await entry.async('nodebuffer'))!==sum)
      throw new Error('工程包校验失败，文件 '+file+' 已变化');
  }
  if (manifest?.integrity==='all-v1' && entries.some(e=>!['manifest.json','README_OPEN_WITH_SKILL.txt'].includes(e.name) && !Object.hasOwn(checks,e.name)))
    throw new Error('工程包内容未全部登记');
  return {deck,manifest,integrity:manifest?.integrity==='all-v1'?'full':checks['deck.json']?'deck-only':'legacy'};
}
