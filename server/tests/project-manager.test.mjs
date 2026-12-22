import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PACKAGE_FORMAT,
  PACKAGE_SCHEMA_VERSION,
  ensureProjectScaffold,
  readDeck,
  writeDeckAtomic,
  createVersion,
  listVersions,
  updateVersionMeta,
  deleteVersion,
  restoreVersion,
  diffVersionAgainstCurrent,
  createLocalBackup,
  cloneProjectDirectory,
  buildPortablePackageBuffer,
  inspectPortablePackage,
  unpackPortablePackage,
  getProjectInfo,
} from '../project-manager.mjs';
import { buildStaticWebPresentation } from '../web-publish.mjs';

test('multi-versioning, diff, pin protection, restore safety point, backup, save-as/copy & cross-device .lppt portability', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lppt-pm-test-'));
  const libA = path.join(tmpRoot, 'libA');
  const libB = path.join(tmpRoot, 'libB'); // simulates another machine with EMPTY library!
  const projA = path.join(tmpRoot, 'projA');
  fs.mkdirSync(path.join(libA, 'covers'), { recursive: true });
  fs.mkdirSync(libB, { recursive: true });

  // Fake cover image only on Device A's library
  const fakeImg = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  fs.writeFileSync(path.join(libA, 'covers', 'custom_deviceA_cover.png'), fakeImg);

  ensureProjectScaffold(projA, libA);
  fs.writeFileSync(path.join(projA, 'assets', 'hero.png'), fakeImg);

  const deckV1 = {
    meta: { title: '跨设备测试方案', stage: '概念方案' },
    global: { theme: 'emerald-gold', backdropCover: 'library/covers/custom_deviceA_cover.png' },
    slides: [
      { id: 's1', type: 'T01', data: { titleLine1: '方案初稿', bg: 'library/covers/custom_deviceA_cover.png' } },
      { id: 's2', type: 'T11A', data: { titleZh: '入口意向', items: [{ img: 'assets/hero.png' }] } },
    ],
  };
  writeDeckAtomic(projA, deckV1);

  // 1. Create V1 milestone + pin protection
  const v1 = createVersion(projA, deckV1, { name: 'V1 初稿里程碑', note: '首轮结构', kind: 'manual', pinned: true });
  assert.equal(v1.versionTag, 'V1');
  assert.equal(v1.pinned, true);
  assert.throws(() => deleteVersion(projA, v1.id), /置顶/);

  // 2. Modify deck & create V2 + verify slide-level Diff
  const deckV2 = JSON.parse(JSON.stringify(deckV1));
  deckV2.global.theme = 'sandstone-gold';
  deckV2.slides[0].data.titleLine1 = '方案二轮定稿';
  deckV2.slides.push({ id: 's3', type: 'T13', data: { titleZh: '感谢聆听' } });
  writeDeckAtomic(projA, deckV2);
  const v2 = createVersion(projA, deckV2, { name: 'V2 二轮修订', note: '换暖沙皮肤并加封底', kind: 'manual' });
  assert.equal(v2.versionTag, 'V2');

  const diffRes = diffVersionAgainstCurrent(projA, v1.id);
  assert.equal(diffRes.diff.added.length, 1);
  assert.equal(diffRes.diff.modified.length, 1);
  assert.equal(diffRes.diff.themeChanged, true);

  // 3. Local backup
  const bak = await createLocalBackup(projA, { libraryDir: libA, label: '汇报前' });
  assert.ok(fs.existsSync(bak.path));
  assert.ok(bak.fileName.endsWith('.lppt'));

  // 4. Save Copy (keeps projA untouched) & Save As from V1 historical version
  const copyRes = cloneProjectDirectory(projA, {
    newName: '跨设备测试方案_历史分支副本',
    targetParentDir: tmpRoot,
    versionId: v1.id,
    isCopy: true,
    libraryDir: libA,
  });
  assert.equal(readDeck(copyRes.destDir).slides.length, 2);
  assert.equal(readDeck(projA).slides.length, 3);

  // 5. Restore V1 -> creates pre-restore safety point automatically
  const beforeRestoreCount = listVersions(projA).length;
  const restored = restoreVersion(projA, v1.id);
  assert.equal(restored.deck.slides.length, 2);
  assert.equal(readDeck(projA).slides.length, 2);
  assert.equal(listVersions(projA).length, beforeRestoreCount + 1);
  assert.ok(listVersions(projA).some((v) => v.kind === 'pre-restore'));

  // 6. Export cross-device .lppt on Device A & unpack on Device B (which lacks libA's cover!)
  const pkg = await buildPortablePackageBuffer(projA, { libraryDir: libA, includeHistory: true, bundleLibraryDeps: true });
  assert.equal(pkg.manifest.format, PACKAGE_FORMAT);
  assert.equal(pkg.manifest.schemaVersion, PACKAGE_SCHEMA_VERSION);
  assert.equal(pkg.manifest.bundledLibraryCount, 1);
  assert.ok(pkg.manifest.historyCount >= 3);

  const inspected = await inspectPortablePackage(pkg.buffer);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.format, PACKAGE_FORMAT);
  assert.equal(inspected.bundledLibraryCount, 1);
  assert.ok(inspected.historyCount >= 3);

  const projOnDeviceB = path.join(tmpRoot, 'deviceB_workspace');
  const unpacked = await unpackPortablePackage(pkg.buffer, projOnDeviceB, { libraryDir: libB, backupExisting: false });
  assert.equal(unpacked.remappedLibraryAssets, 1);
  assert.ok(unpacked.restoredHistory >= 3);
  // Verify remapped library asset physically exists on Device B -> 0 broken images!
  assert.equal(unpacked.deck.global.backdropCover, 'assets/_bundled_lib/covers/custom_deviceA_cover.png');
  assert.ok(fs.existsSync(path.join(projOnDeviceB, 'assets/_bundled_lib/covers/custom_deviceA_cover.png')));
  assert.ok(fs.existsSync(path.join(projOnDeviceB, 'assets/hero.png')));

  // Verify version history survived cross-device transfer
  const infoB = getProjectInfo(projOnDeviceB, libB);
  assert.ok(infoB.versions.length >= 3);
  assert.equal(infoB.manifest.format, PACKAGE_FORMAT);

  // Unpin and delete v1 on Device B
  updateVersionMeta(projOnDeviceB, v1.id, { pinned: false });
  const afterDel = deleteVersion(projOnDeviceB, v1.id);
  assert.ok(!afterDel.some((v) => v.id === v1.id));

  // 7. Build static standalone web presentation bundle (for local static host / Netlify Drop / API)
  const webBuilt = await buildStaticWebPresentation(projA, { libraryDir: libA });
  assert.ok(fs.existsSync(path.join(webBuilt.outDir, 'index.html')));
  assert.ok(fs.existsSync(path.join(webBuilt.outDir, 'deck.json')));
  assert.ok(fs.existsSync(path.join(webBuilt.outDir, 'assets/_lib/covers/custom_deviceA_cover.png')));
  assert.ok(fs.existsSync(webBuilt.zipOutPath));
  assert.equal(webBuilt.slideCount, 2);
  assert.equal(webBuilt.mediaCount, 2);

  fs.rmSync(tmpRoot, { recursive: true, force: true });
});
