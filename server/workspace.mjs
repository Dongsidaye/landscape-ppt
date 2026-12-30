import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { computeDeckRevision } from './deck-hygiene.mjs';

// Publish a fully populated directory atomically. A stale owner's unique file
// cannot remove a new owner's lock, even when two processes recover at once.
const held = new Set();
process.once('exit', () => { for (const unlock of held) unlock(); });
export async function acquireWorkspace(dir) {
  const lock = path.join(dir, '.studio-lock');
  const owner = process.pid + '-' + randomUUID();
  const temp = fs.mkdtempSync(path.join(dir, '.studio-wait-'));
  try {
    fs.writeFileSync(path.join(temp, owner), '');
    for (let i=0; i<250; i++) {
      try {
        fs.renameSync(temp, lock);
        const release = () => {
          if (!held.delete(release)) return;
          fs.rmSync(path.join(lock, owner), {force:true});
          try { fs.rmdirSync(lock); } catch {}
        };
        held.add(release);
        return release;
      } catch (e) {
        if (!['EEXIST','ENOTEMPTY','EPERM','EACCES'].includes(e.code)) throw e;
        try {
          const [file] = fs.readdirSync(lock);
          if (/^\d+-[0-9a-f-]{36}$/.test(file)) {
            try { process.kill(Number(file.split('-')[0]), 0); }
            catch (err) { if (err.code === 'ESRCH') fs.unlinkSync(path.join(lock,file)); }
          }
        } catch {}
        await delay(40);
      }
    }
    throw Object.assign(new Error('工程正在写入，请稍后重试'),{status:423});
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
}

const writes = new Set(['/api/deck','/api/project/save','/api/project/backup','/api/versions','/api/snapshots',
  '/api/ingest/commit','/api/versions/restore','/api/snapshots/restore','/api/hub/cherry-pick/commit']);
export function guardPolicy(method, route, params) {
  const mutate = method !== 'GET';
  const required = mutate && (writes.has(route) ||
    /^\/api\/(versions|snapshots)\//.test(route) ||
    (route === '/api/project/open-package' && params.get('mode') === 'replace'));
  const serialize = required || /^\/api\/(?:versions|snapshots|export-|publish\/web-bundle|publish\/netlify|project\/(?!switch|consistency-audit|variables|protect-assets)|hub\/create|upload|import-pptx\/commit|ingest\/commit|ai\/generate-image\/[^/]+\/apply)/.test(route);
  return { required, serialize };
}

export function verifyBase(req, file, required) {
  const expected = req.headers['x-expected-deck-revision'] || req.headers['if-match']?.replace(/^"|"$/g,'');
  if (!required && !expected) return;
  const currentRevision = computeDeckRevision(file);
  if (!expected || !currentRevision || expected !== currentRevision) {
    return {ok:false,code:'DECK_CONFLICT',currentRevision,expectedRevision:expected,
      serverSavedAt:fs.statSync(file).mtime.toISOString(),
      error:expected ? '工程或版本已变化，已阻止写入' : '缺少工程版本，请先读取最新版本'};
  }
}
