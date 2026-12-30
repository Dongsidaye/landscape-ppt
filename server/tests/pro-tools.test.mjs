import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

import { exportNativePptx } from '../export-native-pptx.mjs';
import { verifyPptx, webProjection } from '../delivery-preflight.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB_DIR = path.resolve(HERE, '..', '..', 'library');

test('v2.12.0 native PPTX vector shapes (rect/roundRect/ellipse/line/arrow/biArrow) & hidden freeItem privacy filter', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-pro-shapes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });

  const deck = {
    meta: { title: 'PPT+InDesign 专业工具验证', stage: '方案深化' },
    global: { theme: 'black-gold', logoMode: 'none' },
    slides: [
      {
        id: 's1',
        type: 'T01',
        data: {
          titleLine1: '景观概念方案',
          bg: 'library/covers/01_现代山林暗调.jpg',
          freeItems: [
            { id: 'sh1', kind: 'shape', shapeType: 'roundRect', x: 10, y: 20, w: 20, h: 15, label: '核心水景节点', style: { fill: '#A855F7', fillAlpha: 30, stroke: '#F9D177', strokeWidth: 3 } },
            { id: 'sh2', kind: 'shape', shapeType: 'ellipse', x: 40, y: 20, w: 16, h: 16, style: { fill: '#38BDF8', fillAlpha: 25, stroke: '#FFFFFF', strokeWidth: 2, dash: 'dash' } },
            { id: 'sh3', kind: 'shape', shapeType: 'arrow', x: 20, y: 55, w: 30, h: 4, style: { stroke: '#F9D177', strokeWidth: 3 } },
            { id: 'sh4', kind: 'shape', shapeType: 'biArrow', x: 20, y: 65, w: 30, h: 4, style: { stroke: '#EC4899', strokeWidth: 3 } },
            { id: 'sh_hidden', kind: 'shape', shapeType: 'rect', x: 60, y: 60, w: 20, h: 10, hidden: true, label: 'SECRET_HIDDEN_SHAPE', style: { fill: '#FF0000', fillAlpha: 80 } },
          ],
        },
      },
    ],
  };
  fs.writeFileSync(path.join(root, 'deck.json'), JSON.stringify(deck, null, 2));

  // 1) Web projection excludes hidden freeItem
  const proj = webProjection(deck);
  assert.equal(proj.slides[0].data.freeItems.length, 4);
  assert.ok(!JSON.stringify(proj).includes('SECRET_HIDDEN_SHAPE'));

  // 2) Native PPTX export contains native vector shapes & connectors, excludes hidden shape
  const pptx = await exportNativePptx(deck, { deckDir: root, libraryDir: LIB_DIR });
  await verifyPptx(pptx.buffer, 1);
  const zip = await JSZip.loadAsync(pptx.buffer);
  const slideXml = await zip.file('ppt/slides/slide1.xml').async('string');
  assert.ok(slideXml.includes('prst="roundRect"'), 'roundRect exported natively');
  assert.ok(slideXml.includes('prst="ellipse"'), 'ellipse exported natively');
  assert.ok(slideXml.includes('<p:cxnSp>') && slideXml.includes('<a:tailEnd') && slideXml.includes('<a:headEnd'), 'arrow & biArrow exported natively');
  assert.ok(slideXml.includes('核心水景节点'), 'shape embedded label exported');
  assert.ok(!slideXml.includes('SECRET_HIDDEN_SHAPE'), 'hidden shape must not enter PPTX');
});
