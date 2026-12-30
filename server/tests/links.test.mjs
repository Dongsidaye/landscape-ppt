import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

import {
  importUploadedLink,
  importExternalLink,
  listLinksWithUsages,
  relinkToFolder,
  revertLinkVersion,
  collectLinksToProject,
  checkAndApplySingleLink,
  readLinksManifest,
  writeLinksManifest,
} from '../link-manager.mjs';
import { buildPortablePackageBuffer, unpackPortablePackage } from '../project-manager.mjs';
import { exportNativePptx } from '../export-native-pptx.mjs';
import { verifyPptx, requireDelivery } from '../delivery-preflight.mjs';
import { buildStaticWebPresentation } from '../web-publish.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVE_MJS = path.resolve(HERE, '..', 'serve.mjs');
const LIB_DIR = path.resolve(HERE, '..', '..', 'library');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head, data, crc]);
}

function makePng(w, h, rgb = [40, 120, 190]) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3);
  row[0] = 0;
  for (let x = 0; x < w; x++) {
    row[1 + x * 3] = rgb[0];
    row[1 + x * 3 + 1] = rgb[1];
    row[1 + x * 3 + 2] = rgb[2];
  }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function makeDeck(overrides = {}) {
  return {
    meta: { title: 'InDesign 链接测试方案', subtitle: 'v2.10.0', stage: '方案深化' },
    global: { theme: 'black-gold', logoMode: 'none', masterplanImg: '' },
    slides: [
      {
        id: 's1',
        type: 'T01',
        data: {
          titleLine1: '滨水公园景观方案',
          bg: '',
          bgFocal: { x: 24, y: 72, zoom: 1.45, brightness: 112, contrast: 105, saturate: 108 },
          _elLayout: { 'img:bg': { dx: 0, dy: 0, rot: 0 } },
        },
      },
      {
        id: 's2',
        type: 'T09',
        data: {
          mode: 'plan',
          titleZh: '景观总平面图',
          planImg: '',
          focal: { x: 35, y: 65, zoom: 1.6 },
          useGlobalPlan: true,
        },
      },
    ],
    ...overrides,
  };
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function startServer(deckDir, port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVE_MJS, '--deck', deckDir, '--port', String(port)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Server start timeout: ${out}\n${err}`));
    }, 10000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      if (out.includes('LANDSCAPE_PPT_STUDIO_READY')) {
        clearTimeout(timer);
        resolve({ child, baseUrl: `http://127.0.0.1:${port}` });
      }
    });
    child.stderr.on('data', (chunk) => { err += chunk.toString('utf8'); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited prematurely (${code}): ${err}`));
    });
  });
}

test('v2.10.0 links core: readable links/ storage, dedup, collision, external mirror, manual/lock, relink-folder, collect & revert', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-links-core-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const deckDir = path.join(root, 'proj');
  const extDir = path.join(root, 'external-renders');
  const altDir = path.join(root, 'moved-renders');
  fs.mkdirSync(path.join(deckDir, 'assets'), { recursive: true });
  fs.mkdirSync(extDir, { recursive: true });
  fs.mkdirSync(altDir, { recursive: true });

  const pngA = makePng(1600, 900, [30, 90, 150]);
  const pngA2 = makePng(1600, 900, [210, 90, 40]);
  const pngWide = makePng(1200, 1200, [50, 180, 90]); // aspect change > 15%
  const pngB = makePng(1280, 720, [90, 60, 200]);

  // 1) Upload stores readable name in links/ + deduplicates same bytes + suffixes collision
  const up1 = importUploadedLink(deckDir, { filename: '主入口效果图.png', bytes: pngA });
  assert.equal(up1.src, 'links/主入口效果图.png');
  assert.ok(fs.existsSync(path.join(deckDir, 'links/主入口效果图.png')));
  assert.ok(up1.archiveSrc.startsWith('assets/img_'));

  const upDedup = importUploadedLink(deckDir, { filename: '主入口效果图.png', bytes: pngA });
  assert.equal(upDedup.src, 'links/主入口效果图.png');

  const upCollision = importUploadedLink(deckDir, { filename: '主入口效果图.png', bytes: pngB });
  assert.equal(upCollision.src, 'links/主入口效果图_2.png');

  // 2) External custom path linking + mirror sync
  const extPlan = path.join(extDir, '总平面彩平.png');
  fs.writeFileSync(extPlan, pngA);
  const extLink = importExternalLink(deckDir, { sourcePath: extPlan });
  assert.equal(extLink.src, 'links/总平面彩平.png');
  assert.equal(extLink.link.sourceKind, 'external');
  assert.equal(extLink.link.externalPath, fs.realpathSync(extPlan));

  const deck = makeDeck();
  deck.slides[0].data.bg = up1.src;
  deck.slides[1].data.planImg = extLink.src;
  deck.global.masterplanImg = extLink.src;
  fs.writeFileSync(path.join(deckDir, 'deck.json'), JSON.stringify(deck, null, 2));

  // Verify Effective PPI calculation & grouping
  const listed = listLinksWithUsages(deckDir, deck);
  const planItem = listed.items.find((x) => x.projectSrc === 'links/总平面彩平.png');
  assert.ok(planItem);
  assert.equal(planItem.status, 'ok');
  assert.ok(planItem.effectivePpi > 0);
  assert.ok(planItem.usageCount >= 1);

  // 3) Manual mode (autoUpdate: false) flags modified without overwriting mirror
  const m = readLinksManifest(deckDir);
  m.autoUpdate = false;
  writeLinksManifest(deckDir, m);

  fs.writeFileSync(extPlan, pngA2);
  const mManual = readLinksManifest(deckDir);
  const recManual = mManual.items.find((x) => x.projectSrc === 'links/总平面彩平.png');
  const checkManual = checkAndApplySingleLink(deckDir, recManual, mManual, { forceApply: false });
  writeLinksManifest(deckDir, mManual);
  assert.equal(checkManual.event, 'link-modified');
  assert.equal(sha256(fs.readFileSync(path.join(deckDir, 'links/总平面彩平.png'))), sha256(pngA), 'mirror untouched in manual mode');

  // Force apply updates mirror & archives old bytes
  const applied = checkAndApplySingleLink(deckDir, recManual, mManual, { forceApply: true });
  writeLinksManifest(deckDir, mManual);
  assert.equal(applied.event, 'link-updated');
  assert.equal(sha256(fs.readFileSync(path.join(deckDir, 'links/总平面彩平.png'))), sha256(pngA2));
  assert.ok(applied.archivedOldSrc && fs.existsSync(path.join(deckDir, applied.archivedOldSrc)));

  // 4) Revert restores exact previous bytes
  const reverted = revertLinkVersion(deckDir, { linkId: recManual.id });
  assert.equal(sha256(fs.readFileSync(path.join(deckDir, 'links/总平面彩平.png'))), sha256(pngA));
  assert.equal(reverted.link.sha256, sha256(pngA));

  // 5) Auto mode (unlocked) with aspect ratio change > 15% flags aspectChanged
  const m2 = readLinksManifest(deckDir);
  m2.autoUpdate = true;
  const rec2 = m2.items.find((x) => x.id === recManual.id);
  rec2.locked = false;
  fs.writeFileSync(extPlan, pngWide);
  const wideApplied = checkAndApplySingleLink(deckDir, rec2, m2);
  writeLinksManifest(deckDir, m2);
  assert.equal(wideApplied.event, 'link-updated');
  assert.equal(wideApplied.aspectChanged, true);

  // 6) Locked link blocks auto-overwrite
  const m3 = readLinksManifest(deckDir);
  const rec3 = m3.items.find((x) => x.id === recManual.id);
  rec3.locked = true;
  fs.writeFileSync(extPlan, pngA2);
  const lockedCheck = checkAndApplySingleLink(deckDir, rec3, m3);
  writeLinksManifest(deckDir, m3);
  assert.equal(lockedCheck.event, 'link-modified');
  assert.equal(sha256(fs.readFileSync(path.join(deckDir, 'links/总平面彩平.png'))), sha256(pngWide));

  // 7) External deletion marks missing while local mirror stays intact
  fs.unlinkSync(extPlan);
  const m4 = readLinksManifest(deckDir);
  const rec4 = m4.items.find((x) => x.id === recManual.id);
  const missingCheck = checkAndApplySingleLink(deckDir, rec4, m4);
  writeLinksManifest(deckDir, m4);
  assert.equal(missingCheck.event, 'link-missing');
  assert.ok(fs.existsSync(path.join(deckDir, 'links/总平面彩平.png')), 'local mirror survives missing source');

  // 8) Relink to folder (with ignoreExtension + preview then apply)
  const movedPlan = path.join(altDir, '总平面彩平.png');
  fs.writeFileSync(movedPlan, pngB);
  const preview = relinkToFolder(deckDir, { folderPath: altDir, ignoreExtension: true, previewOnly: true, deck });
  assert.equal(preview.matchCount, 1);
  assert.equal(preview.matches[0].projectSrc, 'links/总平面彩平.png');

  const appliedFolder = relinkToFolder(deckDir, { folderPath: altDir, ignoreExtension: true, previewOnly: false, deck });
  assert.equal(appliedFolder.relinkedCount, 1);
  assert.equal(sha256(fs.readFileSync(path.join(deckDir, 'links/总平面彩平.png'))), sha256(pngB));

  // 9) Collect converts external link to project-links
  const collected = collectLinksToProject(deckDir, { linkIds: [recManual.id], deck });
  assert.equal(collected.collectedCount, 1);
  const afterCollect = readLinksManifest(deckDir).items.find((x) => x.id === recManual.id);
  assert.equal(afterCollect.sourceKind, 'project-links');
});

test('v2.10.0 links portability (.lppt), native PPTX, static Web bundle & live SSE auto-refresh', { timeout: 30000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-links-e2e-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const deckDir = path.join(root, 'deck-src');
  const extDir = path.join(root, 'ext-src');
  const unpackDir = path.join(root, 'device-b');
  fs.mkdirSync(path.join(deckDir, 'assets'), { recursive: true });
  fs.mkdirSync(extDir, { recursive: true });

  const pngV1 = makePng(1280, 720, [20, 80, 140]);
  const pngV2 = makePng(1280, 720, [180, 60, 30]);
  const extHero = path.join(extDir, '滨水主视觉.png');
  fs.writeFileSync(extHero, pngV1);

  const extLink = importExternalLink(deckDir, { sourcePath: extHero });
  const deck = makeDeck();
  deck.slides[0].data.bg = extLink.src;
  deck.slides[1].data.planImg = extLink.src;
  deck.global.masterplanImg = extLink.src;
  fs.writeFileSync(path.join(deckDir, 'deck.json'), JSON.stringify(deck, null, 2));

  // 1) Delivery preflight + native PPTX + verifyPptx with links/
  const rep = requireDelivery(deck, 'pptx', deckDir, LIB_DIR);
  assert.equal(rep.ok, true);
  const pptxRes = await exportNativePptx(deck, { deckDir, libraryDir: LIB_DIR });
  await verifyPptx(pptxRes.buffer, 2);

  // 2) Static Web bundle includes links/ media cleanly
  const webRes = await buildStaticWebPresentation(deckDir, { libraryDir: LIB_DIR, deckOverride: deck });
  const webZip = await JSZip.loadAsync(webRes.zipBuffer);
  assert.ok(webZip.file('links/滨水主视觉.png'), 'web zip must contain links/ image');

  // 3) .lppt cross-device packaging bundles links/ + links/manifest.json; unpacks with 0 broken images even if external path gone
  const pkg = await buildPortablePackageBuffer(deckDir, { libraryDir: LIB_DIR, includeHistory: false });
  const pkgZip = await JSZip.loadAsync(pkg.buffer);
  assert.ok(pkgZip.file('links/滨水主视觉.png'));
  assert.ok(pkgZip.file('links/manifest.json'));
  const unpacked = await unpackPortablePackage(pkg.buffer, unpackDir, { libraryDir: LIB_DIR, backupExisting: false });
  assert.ok(fs.existsSync(path.join(unpackDir, 'links/滨水主视觉.png')));
  assert.ok(fs.existsSync(path.join(unpackDir, 'links/manifest.json')));
  assert.equal(unpacked.deck.slides[0].data.bg, 'links/滨水主视觉.png');
  const unpackedLm = readLinksManifest(unpackDir);
  assert.ok(Array.isArray(unpackedLm.items) && unpackedLm.items.length === 1);

  // 4) Live HTTP + SSE test: start serve.mjs, upload image, overwrite external file, assert SSE link-updated fires!
  const port = 15800 + Math.floor(Math.random() * 600);
  const srv = await startServer(deckDir, port);
  t.after(() => { try { srv.child.kill('SIGTERM'); } catch (_) {} });

  // Verify /links/ static route serves image & blocks manifest.json
  const staticOk = await fetch(`${srv.baseUrl}/links/${encodeURIComponent('滨水主视觉.png')}`);
  assert.equal(staticOk.status, 200);
  assert.equal(sha256(Buffer.from(await staticOk.arrayBuffer())), sha256(pngV1));
  const blockManifest = await fetch(`${srv.baseUrl}/links/manifest.json`);
  assert.equal(blockManifest.status, 404);

  // Verify POST /api/upload writes to links/<readable>
  const upRes = await fetch(`${srv.baseUrl}/api/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: '节点透视.png',
      dataUrl: `data:image/png;base64,${pngV1.toString('base64')}`,
    }),
  });
  const upJson = await upRes.json();
  assert.equal(upRes.status, 200);
  assert.equal(upJson.src, 'links/节点透视.png');

  // Connect SSE and wait for link-updated when external file is overwritten on disk
  const sseEvent = await new Promise((resolve, reject) => {
    let triggered = false;
    let writeTimer = null;
    const req = http.get(`${srv.baseUrl}/api/links/events`, (res) => {
      assert.equal(res.statusCode, 200);
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (!triggered && buf.includes('event: ready')) {
          triggered = true;
          writeTimer = setTimeout(() => fs.writeFileSync(extHero, pngV2), 120);
        }
        const m = buf.match(/event: link-updated\ndata: ([^\n]+)\n/);
        if (m) {
          clearTimeout(timeout);
          clearTimeout(writeTimer);
          req.destroy();
          resolve(JSON.parse(m[1]));
        }
      });
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
    const timeout = setTimeout(() => {
      clearTimeout(writeTimer);
      req.destroy();
      reject(new Error('Timed out waiting for SSE link-updated'));
    }, 12000);
  });

  assert.equal(sseEvent.link.projectSrc, 'links/滨水主视觉.png');
  assert.equal(sseEvent.link.sha256, sha256(pngV2));
  assert.equal(sha256(fs.readFileSync(path.join(deckDir, 'links/滨水主视觉.png'))), sha256(pngV2));
});
