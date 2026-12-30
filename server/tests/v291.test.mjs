import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { fileURLToPath } from 'node:url';
import { parseWebReviewPackage } from '../revision-hub.mjs';
import { runConsistencyAudit } from '../deck-variables.mjs';
import { createProjectFromWizard } from '../project-hub.mjs';
import { deriveLocalizedProject } from '../localize-deck.mjs';
import { exportNativePptx } from '../export-native-pptx.mjs';
import { scanOrphanAssets, cleanOrphanAssets } from '../deck-hygiene.mjs';
import { guardPolicy } from '../workspace.mjs';
import { slideSlots } from '../ingest-slots.mjs';
import { buildPdfRenderHtml } from '../export-pdf.mjs';
import { buildStaticWebPresentation } from '../web-publish.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LIB_DIR = path.join(ROOT, 'library');

test('v2.9.1 schema alignment: web review label, T14/T16 KPI audit, wizard logoMode, T11A 1-slot', () => {
  const deck = {
    meta: { title: '契约回归测试' },
    global: { logoMode: 'topd' },
    slides: [
      { id: 's1', type: 'T01', data: { titleLine1: '封面' } },
      { id: 's2', type: 'T14', data: { kpis: [{ lbl: '绿地率', val: '35.2%' }, { lbl: '总用地面积', val: '32800㎡' }] } },
      { id: 's3', type: 'T16', data: { kpis: [{ lbl: '绿地率', val: '42.0%' }] } },
      { id: 's4', type: 'T11A', data: { count: 1, items: [{ img: 'assets/a.jpg', label: '单图' }] } },
    ],
  };

  // 1) Web review backflow must write annotation.label (not .text)
  const imported = parseWebReviewPackage({
    deck,
    payload: { reviewer: '张总', pins: [{ slideId: 's1', slideIndex: 0, x: 40, y: 40, comment: '标题调暗' }] },
  });
  const ann = imported.annotationsToAdd[0].annotation;
  assert.ok(ann.label && ann.label.includes('标题调暗'), 'annotation must populate .label');
  assert.equal('text' in ann, false, 'annotation must not write legacy .text field');

  // 2) Consistency audit must inspect T14/T16 kpis ({lbl, val})
  const audit = runConsistencyAudit(deck);
  assert.ok(audit.issues.some((i) => i.kind === 'metric-conflict' && i.metricKey === '绿地率'),
    'T14 vs T16 kpis conflict (35.2% vs 42.0%) must be detected');

  // 3) T11A single-image layout must enumerate 1 slot (not clamped to 2)
  assert.equal(slideSlots(deck.slides[3], deck.global).length, 1);

  // 4) protect-assets must not acquire workspace serialization lock
  assert.equal(guardPolicy('POST', '/api/project/protect-assets', new URLSearchParams()).serialize, false);
});

test('v2.9.1 wizard logoMode, English data._fontScale & native PPTX _fontScale fidelity', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lppt-v291-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const created = createProjectFromWizard({
    currentDeckDir: path.join(tmp, 'seed'),
    parentDir: tmp,
    title: '云境测试',
    logo: 'topd',
    preset: 'strategy-minimal',
    libraryDir: LIB_DIR,
  });
  assert.equal(created.deck.global.logoMode, 'topd', 'wizard must write global.logoMode');
  assert.equal(created.deck.global.logoPreset, undefined, 'wizard must not write stale global.logoPreset');

  // English derivation writes slide.data._fontScale (not top-level slide.fontScales)
  const en = deriveLocalizedProject({ sourceDeckDir: created.dir, targetMode: 'en', libraryDir: LIB_DIR });
  const enCover = en.deck.slides.find((s) => s.type === 'T01');
  assert.ok(enCover.data._fontScale?.titleLine1 <= 0.75, 'English T01 must set data._fontScale.titleLine1');
  assert.equal(enCover.fontScales, undefined, 'must not write unused top-level fontScales');

  // Native PPTX must apply data._fontScale on T01..T16
  const baseDeck = structuredClone(created.deck);
  const scaledDeck = structuredClone(created.deck);
  scaledDeck.slides[0].data._fontScale = { titleLine1: 0.5 };
  const pBase = await exportNativePptx(baseDeck, { deckDir: created.dir, libraryDir: LIB_DIR, quality: 'compact' });
  const pScaled = await exportNativePptx(scaledDeck, { deckDir: created.dir, libraryDir: LIB_DIR, quality: 'compact' });
  const xmlBase = await (await JSZip.loadAsync(pBase.buffer)).file('ppt/slides/slide1.xml').async('string');
  const xmlScaled = await (await JSZip.loadAsync(pScaled.buffer)).file('ppt/slides/slide1.xml').async('string');
  const firstSzBase = Number(xmlBase.match(/sz="(\d+)"/)?.[1]);
  const firstSzScaled = Number(xmlScaled.match(/sz="(\d+)"/)?.[1]);
  assert.ok(firstSzBase > 0 && firstSzScaled < firstSzBase, `expected scaled sz (${firstSzScaled}) < base sz (${firstSzBase})`);
});

test('v2.9.1 deck-hygiene handles missing assets/ gracefully and allows cleaning replaced AI assets', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lppt-v291-hyg-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // Missing assets/ directory must not crash with ENOENT
  fs.writeFileSync(path.join(tmp, 'deck.json'), JSON.stringify({ meta: { title: 'Empty' }, global: {}, slides: [] }));
  const emptyScan = scanOrphanAssets(tmp);
  assert.equal(emptyScan.ok, true);
  assert.equal(emptyScan.totalAssets, 0);
  const emptyClean = cleanOrphanAssets(tmp, { relPaths: [] });
  assert.equal(emptyClean.cleanedCount, 0);

  // Replaced AI asset listed only in assets/manifest.json provenance log must be reclaimable
  const assetsDir = path.join(tmp, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const pngBytes = fs.readFileSync(path.join(LIB_DIR, 'logos/scalebar_40m.png'));
  fs.writeFileSync(path.join(assetsDir, 'ai_old.png'), pngBytes);
  fs.writeFileSync(path.join(assetsDir, 'manifest.json'), JSON.stringify([
    { src: 'assets/ai_old.png', previousSrc: 'assets/ai_old.png', provenance: 'ai-generated' },
  ]));
  const scan = scanOrphanAssets(tmp);
  assert.equal(scan.orphanCount, 1);
  assert.equal(scan.orphans[0].relPath, 'assets/ai_old.png');
});

test('v2.9.1 PDF template & standalone Web bundle delivery hygiene', async (t) => {
  const pdfHtml = buildPdfRenderHtml('compact');
  assert.ok(pdfHtml.includes("renderMode: 'print'"), 'PDF renderer must pass renderMode: print');
  assert.ok(pdfHtml.includes('.t11a-empty-box') && pdfHtml.includes('.t11a-gutter') && pdfHtml.includes('.t14-table-placeholder'));
  assert.ok(pdfHtml.includes("c.toDataURL('image/png')"), 'compact PDF must preserve PNG transparency');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lppt-v291-web-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const created = createProjectFromWizard({
    currentDeckDir: path.join(tmp, 'seed'),
    parentDir: tmp,
    title: 'WebStandaloneCheck',
    preset: 'strategy-minimal',
    libraryDir: LIB_DIR,
  });
  const built = await buildStaticWebPresentation(created.dir, { libraryDir: LIB_DIR });
  const zip = await JSZip.loadAsync(built.zipBuffer);
  const boot = await zip.file('src/web-player-boot.js').async('string');
  assert.ok(boot.includes('standalone: true'), 'standalone web player must enable standalone mode so Escape never blacks out');
});
