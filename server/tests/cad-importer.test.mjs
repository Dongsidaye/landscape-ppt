import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  buildSampleLandscapeDxf,
  parseDxfString,
  parseSvgString,
  solveRegistrationTransform,
  generateCadAnalysisData,
} from '../cad-importer.mjs';
import { exportNativePptx } from '../export-native-pptx.mjs';
import { verifyPptx } from '../delivery-preflight.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVE_MJS = path.resolve(HERE, '..', 'serve.mjs');
const LIB_DIR = path.resolve(HERE, '..', '..', 'library');

function startServer(deckDir, port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVE_MJS, '--deck', deckDir, '--port', String(port)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`timeout: ${out}\n${err}`)); }, 10000);
    child.stdout.on('data', (c) => {
      out += c.toString();
      if (out.includes('LANDSCAPE_PPT_STUDIO_READY')) {
        clearTimeout(timer);
        resolve({ child, baseUrl: `http://127.0.0.1:${port}` });
      }
    });
    child.stderr.on('data', (c) => { err += c.toString(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`exit ${code}: ${err}`)); });
  });
}

test('v2.11.0 CAD engine: DXF & SVG parsing, elevation extraction, 2pt/3pt registration & fire/elevation overlay generation', () => {
  const sampleDxf = buildSampleLandscapeDxf();
  const parsed = parseDxfString(sampleDxf);

  assert.equal(parsed.format, 'dxf');
  assert.ok(parsed.layers.length >= 6);
  assert.ok(parsed.elevations.length === 14, `expected 14 elevations, got ${parsed.elevations.length}`);
  assert.ok(parsed.elevations.some((e) => e.category === 'indoor' && e.label.includes('±0.00')));
  assert.ok(parsed.elevations.some((e) => e.category === 'landscape'));

  // 2-point similarity transform accuracy
  const sim = solveRegistrationTransform([
    { cad: [10, 10], plan: [20, 20] },
    { cad: [90, 10], plan: [80, 20] },
  ]);
  assert.equal(sim.method, 'similarity-2pt');
  const [mx, my] = sim.apply(50, 50);
  assert.ok(Math.abs(mx - 50) < 0.1 && Math.abs(my - 50) < 0.1);

  // 3-point affine transform accuracy
  const aff = solveRegistrationTransform([
    { cad: [0, 0], plan: [10, 10] },
    { cad: [100, 0], plan: [90, 10] },
    { cad: [0, 100], plan: [10, 80] },
  ]);
  assert.equal(aff.method, 'affine-3pt');
  const [ax, ay] = aff.apply(50, 50);
  assert.ok(Math.abs(ax - 50) < 0.1 && Math.abs(ay - 45) < 0.1);

  // Generate elevation analysis overlay
  const elevOut = generateCadAnalysisData(parsed, { mode: 'elevation', anchors: [{ cad: [10, 10], plan: [15, 15] }, { cad: [90, 90], plan: [85, 85] }] });
  assert.equal(elevOut.mode, 'elevation');
  assert.ok(elevOut.vectors.length >= 10);
  assert.ok(elevOut.vectors.every((v) => v.kind === 'elevation'));
  assert.ok(elevOut.svgMarkup.includes('<svg') && elevOut.svgMarkup.includes('±0.00'));

  // Generate fire analysis overlay (4 fire rescue zones + 2 fire lanes)
  const fireOut = generateCadAnalysisData(parsed, { mode: 'fire' });
  assert.equal(fireOut.mode, 'fire');
  const zones = fireOut.vectors.filter((v) => v.kind === 'zone');
  const lanes = fireOut.vectors.filter((v) => v.kind === 'line');
  assert.equal(zones.length, 4, '4 fire rescue pads');
  assert.equal(lanes.length, 2, '2 fire lanes');
  assert.ok(fireOut.svgMarkup.includes('<polygon'));

  // SVG direct import parser
  const parsedSvg = parseSvgString(fireOut.svgMarkup);
  assert.equal(parsedSvg.format, 'svg');
  assert.ok(parsedSvg.summary.polyCount >= 6);
});

test('v2.11.0 CAD HTTP commit + unified masterplanVersions + native PPTX export with elevation & fire vectors', { timeout: 25000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-cad-e2e-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const deckDir = path.join(root, 'proj');
  fs.mkdirSync(path.join(deckDir, 'assets'), { recursive: true });
  const deck = {
    meta: { title: 'CAD 自动化验证方案', stage: '方案深化' },
    global: { theme: 'black-gold', logoMode: 'none', masterplanImg: 'library/samples/masterplan_main.jpg' },
    slides: [
      { id: 's-plan', type: 'T09', data: { mode: 'plan', titleZh: '总平面图', planImg: 'library/samples/masterplan_main.jpg', useGlobalPlan: true, pins: [] } },
    ],
  };
  fs.writeFileSync(path.join(deckDir, 'deck.json'), JSON.stringify(deck, null, 2));

  const port = 16600 + Math.floor(Math.random() * 400);
  const srv = await startServer(deckDir, port);
  t.after(() => { try { srv.child.kill('SIGTERM'); } catch {} });

  // 1) Load sample CAD
  const sample = await (await fetch(`${srv.baseUrl}/api/cad/sample`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  assert.equal(sample.ok, true);
  assert.ok(sample.sessionId);

  // 2) Commit elevation + fire modes together
  const commit = await (await fetch(`${srv.baseUrl}/api/cad/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: sample.sessionId,
      modes: ['elevation', 'fire'],
      anchors: [{ cad: [10, 10], plan: [12, 12] }, { cad: [90, 90], plan: [88, 88] }],
    }),
  })).json();

  assert.equal(commit.ok, true);
  assert.equal(commit.versionTag, 'MP-V1');
  assert.equal(commit.committed.length, 2);
  for (const c of commit.committed) {
    assert.ok(c.svgSrc.startsWith('links/cad_'));
    assert.ok(fs.existsSync(path.join(deckDir, c.svgSrc)), `SVG file must exist: ${c.svgSrc}`);
  }

  // 3) Unified masterplan × CAD version timeline
  const vers = await (await fetch(`${srv.baseUrl}/api/cad/versions`)).json();
  assert.equal(vers.ok, true);
  assert.equal(vers.versions.length, 1);
  assert.equal(vers.versions[0].versionTag, 'MP-V1');
  assert.equal(vers.versions[0].overlays.length, 2);

  // 4) Export native PPTX containing T09 plan + elevation + fire vectors & verify archive integrity!
  const pptxRes = await exportNativePptx(commit.deck, { deckDir, libraryDir: LIB_DIR });
  await verifyPptx(pptxRes.buffer, 3);
});
