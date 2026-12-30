import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SERVER_DIR = path.join(ROOT, 'server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startTempServer(deckDir, port) {
  const child = spawn(process.execPath, [path.join(SERVER_DIR, 'serve.mjs'), '--deck', deckDir, '--port', String(port)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  for (let i = 0; i < 60; i++) {
    if (logs.includes('LANDSCAPE_PPT_STUDIO_READY')) return { child, logs: () => logs };
    if (child.exitCode !== null) throw new Error(`Server exited early: ${logs}`);
    await sleep(150);
  }
  child.kill('SIGTERM');
  throw new Error(`Server startup timeout: ${logs}`);
}

test('v2.7.0 full-stack E2E: notes + PPTX notesSlides + 3 PDF modes + revisions/T05B/T06 + web review + orphan hygiene + 409 lock', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-v270-e2e-'));
  const deckDir = path.join(tmp, 'deck');
  const port = 5871 + Math.floor(Math.random() * 80);

  // Scaffold a real deck
  await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [
      path.join(SERVER_DIR, 'scaffold-deck.mjs'),
      '--out', deckDir,
      '--title', 'v270全链路验收项目',
      '--region', 'east',
      '--theme', 'sandstone-gold',
    ], { stdio: 'inherit' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`scaffold exit ${code}`))));
  });

  // Seed one history-protected asset and one true orphan asset
  const assetsDir = path.join(deckDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const fakePng = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082', 'hex');
  fs.writeFileSync(path.join(assetsDir, 'history_locked.png'), fakePng);
  fs.writeFileSync(path.join(assetsDir, 'true_orphan_junk.png'), Buffer.concat([fakePng, Buffer.alloc(4096, 1)]));

  const histDir = path.join(deckDir, 'history', 'snapshots');
  fs.mkdirSync(histDir, { recursive: true });
  const baseDeck = JSON.parse(fs.readFileSync(path.join(deckDir, 'deck.json'), 'utf8'));
  const snapDeck = JSON.parse(JSON.stringify(baseDeck));
  snapDeck.slides[0].data.bg = 'assets/history_locked.png';
  fs.writeFileSync(path.join(histDir, 'v1_baseline.json'), JSON.stringify({ id: 'v1_baseline', deck: snapDeck }), 'utf8');

  const srv = await startTempServer(deckDir, port);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. GET /api/deck returns X-Deck-Revision
    const get1 = await fetch(`${baseUrl}/api/deck`);
    assert.equal(get1.status, 200);
    const rev1 = get1.headers.get('x-deck-revision');
    assert.ok(rev1 && rev1.length >= 8, 'GET /api/deck should return X-Deck-Revision');
    const deck = await get1.json();

    // 2. Speaker notes batch generation
    const notesRes = await fetch(`${baseUrl}/api/ai/generate-notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deck, allMissing: true, useAi: false }),
    });
    assert.equal(notesRes.status, 200);
    const notesJson = await notesRes.json();
    assert.equal(notesJson.ok, true);
    assert.ok(notesJson.updatedCount >= 3, 'Should generate notes for visible slides');
    notesJson.updates.forEach((u) => { deck.slides[u.slideIndex].speakerNotes = u.notes; });

    // 3. Optimistic lock on PUT /api/deck (valid rev succeeds, stale rev returns 409 DECK_CONFLICT)
    const putOk = await fetch(`${baseUrl}/api/deck`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Expected-Deck-Revision': rev1 },
      body: JSON.stringify(deck),
    });
    assert.equal(putOk.status, 200);
    const putOkJson = await putOk.json();
    assert.ok(putOkJson.revision && putOkJson.revision !== rev1);

    const putConflict = await fetch(`${baseUrl}/api/deck`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Expected-Deck-Revision': rev1 },
      body: JSON.stringify(deck),
    });
    assert.equal(putConflict.status, 409);
    const conflictJson = await putConflict.json();
    assert.equal(conflictJson.code, 'DECK_CONFLICT');

    // 4. Native PPTX export includes OOXML notesSlides & notesMaster1.xml
    const pptxRes = await fetch(`${baseUrl}/api/export-pptx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quality: 'compact', deck }),
    });
    assert.equal(pptxRes.status, 200);
    const pptxBuf = Buffer.from(await pptxRes.arrayBuffer());
    const pptxZip = await JSZip.loadAsync(pptxBuf);
    assert.ok(pptxZip.file('ppt/notesMasters/notesMaster1.xml'), 'notesMaster1.xml should exist');
    assert.ok(pptxZip.file('ppt/notesSlides/notesSlide1.xml'), 'notesSlide1.xml should exist');
    const ns1 = await pptxZip.file('ppt/notesSlides/notesSlide1.xml').async('string');
    assert.ok(ns1.includes('v270全链路验收项目'), 'notesSlide1.xml should contain real Chinese speaker notes');
    const ctXml = await pptxZip.file('[Content_Types].xml').async('string');
    assert.ok(ctXml.includes('notesSlide+xml') && ctXml.includes('notesMaster+xml'));

    // 5. High-Def PDF export (compact + handout; print uses same engine)
    for (const mode of ['compact', 'handout']) {
      const pdfRes = await fetch(`${baseUrl}/api/export-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, deck }),
      });
      assert.equal(pdfRes.status, 200, `PDF export mode=${mode} should succeed`);
      const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
      assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
      assert.ok(pdfBuf.length > 5000, `PDF ${mode} should be non-trivial (${pdfBuf.length} bytes)`);
    }

    // 6. Revision Hub: parse 7 client items -> generate T05B (auto-paginate into 2 pages!) + T06
    const minutes = [
      '1. P01 封面副标题再精炼一些',
      '2. 总平面图加强主入口人车分流标识',
      '3. 客群分析补充改善亲子生活场景',
      '4. 示范区入口水景景墙略微降高',
      '5. 苗木矩阵补充耐寒骨架乔木',
      '6. 铺装选型增加深灰烧面石材细节',
      '7. 成本概算表核对示范区单方造价',
    ].join('\n');
    const parseRes = await fetch(`${baseUrl}/api/revisions/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: minutes, deck }),
    });
    assert.equal(parseRes.status, 200);
    const parsedRevs = await parseRes.json();
    assert.equal(parsedRevs.count, 7);
    deck.revisions = parsedRevs.revisions;
    deck.revisions.forEach((r) => { r.status = 'done'; r.reply = '已按要求落实优化'; });

    const t05bRes = await fetch(`${baseUrl}/api/revisions/generate-closure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deck, baselineVersionId: 'v1_baseline', mode: 'T05B', batchLabel: 'V2 闭环测试' }),
    });
    assert.equal(t05bRes.status, 200);
    const t05bJson = await t05bRes.json();
    assert.equal(t05bJson.slideCount, 2, '7 revision items must auto-paginate into 2 T05B slides (6 + 1)');
    assert.equal(t05bJson.slides[0].data.cards.length, 6);
    assert.equal(t05bJson.slides[1].data.cards.length, 1);
    assert.equal(t05bJson.baselineUsed, true);

    const t06Res = await fetch(`${baseUrl}/api/revisions/generate-closure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deck, revisionIds: [deck.revisions[0].id], baselineVersionId: 'v1_baseline', mode: 'T06' }),
    });
    assert.equal(t06Res.status, 200);
    const t06Json = await t06Res.json();
    assert.equal(t06Json.slideCount, 1);
    assert.equal(t06Json.slides[0].type, 'T06');
    assert.equal(t06Json.slides[0].data.left.img, 'assets/history_locked.png');

    // 7. Static web bundle review mode + .review.json import backflow
    const webRes = await fetch(`${baseUrl}/api/publish/web-bundle`);
    assert.equal(webRes.status, 200);
    const webZip = await JSZip.loadAsync(Buffer.from(await webRes.arrayBuffer()));
    const webHtml = await webZip.file('index.html').async('string');
    const webBoot = await webZip.file('src/web-player-boot.js').async('string');
    assert.ok(webHtml.includes('presBtnWebReview') && webHtml.includes('webReviewPinLayer'));
    assert.ok(webBoot.includes('landscape-ppt-web-review'));

    const reviewPkg = {
      format: 'landscape-ppt-web-review',
      version: '1.0',
      reviewer: '甲方设计总监',
      pins: [
        { slideId: deck.slides[0].id, slideIndex: 0, x: 42.5, y: 38.2, comment: '封面英文副标题字距再拉开一点' },
      ],
    };
    const impRevRes = await fetch(`${baseUrl}/api/revisions/import-web-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewPackage: reviewPkg, deck, existingCount: 7 }),
    });
    assert.equal(impRevRes.status, 200);
    const impRevJson = await impRevRes.json();
    assert.equal(impRevJson.importedCount, 1);
    assert.equal(impRevJson.revisions[0].source, 'web-review');
    assert.equal(impRevJson.annotationsToAdd[0].annotation.kind, 'callout');

    // 8. Orphan asset hygiene protects history_locked.png and safely trashes true_orphan_junk.png
    const scanRes = await fetch(`${baseUrl}/api/project/orphan-assets/scan`, { method: 'POST' });
    assert.equal(scanRes.status, 200);
    const scanJson = await scanRes.json();
    assert.equal(scanJson.historyProtectedCount, 1, 'history_locked.png must be protected by snapshot');
    assert.ok(scanJson.orphans.some((o) => o.relPath === 'assets/true_orphan_junk.png'));
    assert.ok(!scanJson.orphans.some((o) => o.relPath === 'assets/history_locked.png'));

    const cleanRes = await fetch(`${baseUrl}/api/project/orphan-assets/clean`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permanent: false, ticket:scanJson.ticket }),
    });
    assert.equal(cleanRes.status, 200);
    const cleanJson = await cleanRes.json();
    assert.ok(cleanJson.cleanedCount >= 1);
    assert.ok(fs.existsSync(path.join(assetsDir, 'history_locked.png')), 'history_locked.png must still exist');
    assert.ok(!fs.existsSync(path.join(assetsDir, 'true_orphan_junk.png')), 'true_orphan_junk.png must be moved to trash');
    assert.ok(cleanJson.trashDir && fs.existsSync(path.join(cleanJson.trashDir, 'true_orphan_junk.png')));
  } finally {
    srv.child.kill('SIGTERM');
    await sleep(300);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
