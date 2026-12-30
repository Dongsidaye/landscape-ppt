import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exportNativePptx } from '../export-native-pptx.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = path.resolve(__dirname, '../..');

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForServer(baseUrl, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${baseUrl}/api/deck`);
      if (r.ok) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${baseUrl} did not become ready within ${timeoutMs}ms`);
}

function createTinyPng(filePath) {
  // Valid 1x1 gold PNG
  const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
}

test('v2.8.0 full-stack: Project Hub, Cherry-Pick, T09 Scale/Radius, Variables/Audit, Multi-Language Derivation', async () => {
  const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'landscape-v280-')));
  const masterDir = path.join(tmpRoot, 'master_project');

  // 1. Scaffold initial master deck
  execFileSync('node', [
    path.join(SKILL_ROOT, 'server/scaffold-deck.mjs'),
    '--out', masterDir,
    '--title', '云境观澜 · 住宅景观概念方案',
    '--region', 'east',
    '--theme', 'sandstone-gold',
  ], { stdio: 'pipe' });

  // Place a custom local asset in master so we can verify asset cloning & cherry-pick copy
  createTinyPng(path.join(masterDir, 'assets/custom_master_sample.png'));

  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn('node', [
    path.join(SKILL_ROOT, 'server/serve.mjs'),
    '--deck', masterDir,
    '--port', String(port),
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let stderrLog = '';
  proc.stderr.on('data', (d) => { stderrLog += d.toString(); });

  try {
    await waitForServer(baseUrl);

    // ---- Feature 1A: Project Hub list + Visual Wizard creation ----
    const hub1 = await (await fetch(`${baseUrl}/api/hub/projects`)).json();
    assert.equal(hub1.ok, true);
    assert.ok(hub1.projects.length >= 1, 'should list master project');
    assert.equal(hub1.projects[0].isCurrent, true);

    // Create sibling project via Wizard (strategy-minimal, 7 slides, switchTo: false)
    const wizRes = await (await fetch(`${baseUrl}/api/hub/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '麓湖森屿 · 前期意向碰撞',
        stage: '前期意向 + 平面碰撞',
        region: 'south',
        theme: 'black-gold',
        logo: 'topd',
        name: 'luhu_minimal',
        preset: 'strategy-minimal',
        switchTo: false,
      }),
    })).json();
    assert.equal(wizRes.ok, true, `wizard create failed: ${JSON.stringify(wizRes)}`);
    assert.equal(wizRes.slideCount, 7, 'strategy-minimal should create 7 slides');
    assert.ok(fs.existsSync(path.join(wizRes.dir, 'deck.json')));

    // Add a unique local asset to the sibling project's first slide so cherry-pick must copy it
    const siblingDeckPath = path.join(wizRes.dir, 'deck.json');
    const siblingDeck = JSON.parse(fs.readFileSync(siblingDeckPath, 'utf8'));
    createTinyPng(path.join(wizRes.dir, 'assets/luhu_unique_hero.png'));
    siblingDeck.slides[0].data.bg = 'assets/luhu_unique_hero.png';
    if (siblingDeck.slides[3]?.type === 'T07A') {
      siblingDeck.slides[3].data.heroImg = 'assets/luhu_unique_hero.png';
    }
    fs.writeFileSync(siblingDeckPath, JSON.stringify(siblingDeck, null, 2));

    // Verify thumbnail endpoint works & blocks traversal
    const thumbOk = await fetch(`${baseUrl}/api/hub/thumb?dir=${encodeURIComponent(wizRes.dir)}&src=${encodeURIComponent('assets/luhu_unique_hero.png')}`);
    assert.equal(thumbOk.status, 200);
    const thumbBad = await fetch(`${baseUrl}/api/hub/thumb?dir=${encodeURIComponent(wizRes.dir)}&src=${encodeURIComponent('../../etc/passwd')}`);
    assert.ok(thumbBad.status === 403 || thumbBad.status === 404, `traversal must be blocked, got ${thumbBad.status}`);

    // ---- Feature 1B: Cross-Project Slide Cherry-Pick ----
    const inspRes = await (await fetch(`${baseUrl}/api/hub/cherry-pick/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceDir: wizRes.dir }),
    })).json();
    assert.equal(inspRes.ok, true);
    assert.equal(inspRes.slides.length, 7);

    const before = await fetch(`${baseUrl}/api/deck`);
    const beforeDeck = await before.json();
    const beforeCount = beforeDeck.slides.length;

    const commitRes = await (await fetch(`${baseUrl}/api/hub/cherry-pick/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Expected-Deck-Revision': before.headers.get('X-Deck-Revision') },
      body: JSON.stringify({
        sourceDir: wizRes.dir,
        slideIndices: [0, 3],
        adaptTheme: true,
        insertAt: 1,
      }),
    })).json();
    assert.equal(commitRes.ok, true, `cherry-pick commit failed: ${JSON.stringify(commitRes)}`);
    assert.equal(commitRes.extractedCount, 2);
    assert.ok(commitRes.copiedAssets >= 1, 'should copy local asset into master assets/');
    assert.equal(commitRes.deck.slides.length, beforeCount + 2);

    // Verify copied asset exists in masterDir/assets/xpick_*
    const copiedFiles = fs.readdirSync(path.join(masterDir, 'assets')).filter((f) => f.startsWith('xpick_'));
    assert.ok(copiedFiles.length >= 1, 'xpick_ asset file must exist on disk');

    // ---- Feature 2: T09 Real-Scale Calibration + Radius Ring + Native PPTX Export ----
    const calibRes = await (await fetch(`${baseUrl}/api/t09/calibrate-scale`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p1: [20, 50], p2: [60, 50], meters: 80 }),
    })).json();
    assert.equal(calibRes.ok, true);
    assert.ok(calibRes.planScale.metersPerPctX > 0);
    assert.ok(calibRes.planScale.metersPerPctY > 0);

    const radRes = await (await fetch(`${baseUrl}/api/t09/radius-vector`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cx: 50,
        cy: 50,
        radiusMeters: 50,
        planScale: calibRes.planScale,
        color: '#0A84FF',
      }),
    })).json();
    assert.equal(radRes.ok, true);
    assert.equal(radRes.vector.kind, 'radius');
    assert.equal(radRes.vector.radiusMeters, 50);
    // Check true circle geometry in 1355x1080 space: rxPx == ryPx
    const rxPx = (radRes.vector.rxPct / 100) * 1355;
    const ryPx = (radRes.vector.ryPct / 100) * 1080;
    assert.ok(Math.abs(rxPx - ryPx) < 0.5, `radius must be circular in 1355x1080 space: rxPx=${rxPx}, ryPx=${ryPx}`);

    // ---- Feature 3: Global Indicator Variables + Consistency Audit ----
    const varExcelRes = await (await fetch(`${baseUrl}/api/project/variables/from-excel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: '指标名称,数值,单位\n总用地面积,34500,㎡\n景观面积,26800,㎡\n绿地率,36.5,%\n单方造价,720,元/㎡',
      }),
    })).json();
    assert.equal(varExcelRes.ok, true);
    assert.equal(varExcelRes.count, 4);

    // Load current deck, attach variables, inject {{景观面积}} + deliberate conflict + T09 radius ring
    const deckRes = await fetch(`${baseUrl}/api/deck`);
    const rev = deckRes.headers.get('X-Deck-Revision');
    const deck = await deckRes.json();
    deck.variables = varExcelRes.variables;
    deck.global.planScale = calibRes.planScale;

    // Put {{景观面积}} on slide 0 subtitle & speakerNotes, and deliberate conflict on another slide
    deck.slides[0].data.subtitleEn = 'LANDSCAPE AREA {{景观面积}} · GREEN {{绿地率}}';
    deck.slides[0].speakerNotes = '各位领导好，本项目景观面积约 {{景观面积}}，单方造价 {{单方造价}}。';
    // Inject conflicting raw number + unresolved variable on slide 2
    if (deck.slides[2]) {
      deck.slides[2].speakerNotes = '说明：本页误写为景观面积 29500㎡，另有 {{缺失指标}} 未定义。';
    }
    // Attach radius ring to first T09 slide
    const t09Slide = deck.slides.find((s) => s.type === 'T09');
    assert.ok(t09Slide, 'deck must contain a T09 slide');
    t09Slide.data.mode = 'scale';
    t09Slide.data.vectors = t09Slide.data.vectors || [];
    t09Slide.data.vectors.push(radRes.vector);

    const putRes = await fetch(`${baseUrl}/api/deck`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Expected-Deck-Revision': rev },
      body: JSON.stringify(deck),
    });
    assert.equal(putRes.status, 200);

    // Run consistency audit — must detect both the 26800 vs 29500 conflict and {{缺失指标}}
    const auditRes = await (await fetch(`${baseUrl}/api/project/consistency-audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deck }),
    })).json();
    assert.equal(auditRes.ok, true);
    assert.ok(auditRes.issues.some((i) => i.kind === 'metric-conflict'), `expected metric-conflict, got ${JSON.stringify(auditRes.issues)}`);
    assert.ok(auditRes.issues.some((i) => i.kind === 'unresolved-var' && i.title.includes('缺失指标')), `expected unresolved-var, got ${JSON.stringify(auditRes.issues)}`);

    // Export native PPTX & inspect XML for resolved {{景观面积}} (26800㎡) and ServiceRadius_1 ellipse!
    const pptxRes = await fetch(`${baseUrl}/api/export-pptx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quality: 'compact', deck }),
    });
    assert.equal(pptxRes.status, 200);
    const pptxBuf = Buffer.from(await pptxRes.arrayBuffer());
    const pptxOut = path.join(tmpRoot, 'v280_check.pptx');
    fs.writeFileSync(pptxOut, pptxBuf);
    const unzipDir = path.join(tmpRoot, 'pptx_unzipped');
    execFileSync('unzip', ['-qq', '-o', pptxOut, '-d', unzipDir]);

    const slideXmls = fs.readdirSync(path.join(unzipDir, 'ppt/slides'))
      .filter((f) => f.endsWith('.xml'))
      .map((f) => fs.readFileSync(path.join(unzipDir, 'ppt/slides', f), 'utf8'))
      .join('\n');
    const noteXmls = fs.existsSync(path.join(unzipDir, 'ppt/notesSlides'))
      ? fs.readdirSync(path.join(unzipDir, 'ppt/notesSlides'))
          .filter((f) => f.endsWith('.xml'))
          .map((f) => fs.readFileSync(path.join(unzipDir, 'ppt/notesSlides', f), 'utf8'))
          .join('\n')
      : '';

    assert.ok(slideXmls.includes('26800㎡'), 'slide XML must resolve {{景观面积}} to 26800㎡');
    assert.ok(!slideXmls.includes('{{景观面积}}'), 'slide XML must not contain raw {{景观面积}}');
    assert.ok(noteXmls.includes('26800㎡') && noteXmls.includes('720元/㎡'), 'notesSlide XML must resolve variables');
    assert.ok(slideXmls.includes('ServiceRadius_'), 'slide XML must include native ServiceRadius ellipse');
    assert.ok(slideXmls.includes('R=50m'), 'slide XML must include radius label R=50m');

    // ---- Feature 4: One-Click Multi-Language Derivation (zh-TW / bilingual / en) ----
    const masterSnapshotBefore = fs.readFileSync(path.join(masterDir, 'deck.json'), 'utf8');

    const locTw = await (await fetch(`${baseUrl}/api/project/localize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'zh-TW', switchTo: false }),
    })).json();
    assert.equal(locTw.ok, true, `zh-TW localize failed: ${JSON.stringify(locTw)}`);
    assert.equal(locTw.title, '雲境觀瀾 · 住宅景觀概念方案', `zh-TW title must convert accurately, got: ${locTw.title}`);
    assert.ok(fs.existsSync(path.join(locTw.dir, 'assets/custom_master_sample.png')), 'assets must be cloned into localized copy');
    const twDeckStr = fs.readFileSync(path.join(locTw.dir, 'deck.json'), 'utf8');
    assert.ok(twDeckStr.includes('景觀') && twDeckStr.includes('設計') && twDeckStr.includes('目錄'), 'zh-TW should convert to Traditional Chinese accurately');

    const locBi = await (await fetch(`${baseUrl}/api/project/localize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'bilingual', switchTo: false }),
    })).json();
    assert.equal(locBi.ok, true);
    assert.ok(locBi.transformedFields > 0);

    const locEn = await (await fetch(`${baseUrl}/api/project/localize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'en', switchTo: false }),
    })).json();
    assert.equal(locEn.ok, true);
    const enDeck = JSON.parse(fs.readFileSync(path.join(locEn.dir, 'deck.json'), 'utf8'));
    assert.equal(enDeck.meta.locale, 'en');
    assert.ok(enDeck.slides.some((s) => s.data?._fontScale && s.data._fontScale.titleZh <= 0.9), 'English mode must auto-scale titleZh via data._fontScale to prevent overflow');

    // Master deck must remain 100% untouched!
    const masterSnapshotAfter = fs.readFileSync(path.join(masterDir, 'deck.json'), 'utf8');
    assert.equal(masterSnapshotAfter, masterSnapshotBefore, 'master Chinese deck must never be mutated by localization');

    // Export PPTX on derived zh-TW & en copies to confirm full native export compatibility
    const twDeckObj = JSON.parse(fs.readFileSync(path.join(locTw.dir, 'deck.json'), 'utf8'));
    const twPptx = path.join(locTw.dir, 'exports/tw_check.pptx');
    const enPptx = path.join(locEn.dir, 'exports/en_check.pptx');
    fs.mkdirSync(path.dirname(twPptx), { recursive: true });
    fs.mkdirSync(path.dirname(enPptx), { recursive: true });
    await exportNativePptx(twDeckObj, { deckDir: locTw.dir, outFile: twPptx, quality: 'compact' });
    await exportNativePptx(enDeck, { deckDir: locEn.dir, outFile: enPptx, quality: 'compact' });
    assert.ok(fs.statSync(twPptx).size > 20000);
    assert.ok(fs.statSync(enPptx).size > 20000);

    // Final Hub listing should show master + luhu_minimal + 3 localized copies = 5 projects!
    const hubFinal = await (await fetch(`${baseUrl}/api/hub/projects`)).json();
    assert.ok(hubFinal.projects.length >= 5, `expected >= 5 projects in hub, got ${hubFinal.projects.length}`);
  } finally {
    proc.kill('SIGTERM');
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  assert.equal(stderrLog.trim(), '', `Unexpected server stderr: ${stderrLog}`);
});
