import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __libDir = path.dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = path.resolve(__libDir, '..');

function resolveDefaultLibraryDir() {
  const candidates = [
    process.env.LANDSCAPE_PPT_LIBRARY,
    path.join(os.homedir(), 'Documents', 'Codex', 'landscape-ppt-library'),
    path.join(SKILL_ROOT, 'library'),
    path.join(process.cwd(), 'landscape-ppt-library'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return path.join(SKILL_ROOT, 'library');
}

export const DEFAULT_LIBRARY_DIR = resolveDefaultLibraryDir();

const IMG_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const REGION_META = {
  east:      { name: '华东 · 江浙沪（绍兴/杭州/上海）', climate: '亚热带季风气候 · 常绿落叶混交，重四季季相与江南疏林雅韵' },
  south:     { name: '华南 · 闽粤琼（莆田/厦门/深圳）', climate: '南亚热带海洋性气候 · 热带风情骨架，注重遮荫通透与繁花度假感' },
  north:     { name: '华北 · 京津鲁（济南/北京/青岛）', climate: '温带季风气候 · 耐寒抗风骨干，强调秋色金叶、常绿松柏与春花果园' },
  southwest: { name: '西南 · 川渝滇（成都/重庆/昆明）', climate: '亚热带湿润气候 · 温润少风多雾，主打蓝花楹、银杏林下与立体森居' },
  central:   { name: '华中 · 两湖中原（武汉/长沙/郑州）', climate: '南北过渡季风气候 · 兼顾常绿骨架与秋色色叶' },
  northeast: { name: '东北 · 严寒地区（沈阳/大连/长春）', climate: '温带寒地气候 · 耐寒针阔混交与彩叶林带' },
};

const CAT_META = {
  '庭荫树': { en: 'Canopy Shade Trees', color: '#065E2E' },
  '林带树': { en: 'Woodland Belt Trees', color: '#4F6E2E' },
  '造景树': { en: 'Specimen Accent Trees', color: '#2A6F86' },
};

function listImages(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => IMG_EXTS.has(path.extname(f).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function inferCoverTheme(filename) {
  if (/暖沙|桂语|天津|sandstone|dome/i.test(filename)) return 'sandstone-gold';
  if (/深翠|云栖|贵阳|emerald|guiyang/i.test(filename)) return 'emerald-gold';
  if (/隐奢|玄墨|嘉兴|amber|jiaxing/i.test(filename)) return 'obsidian-amber';
  if (/青金|莆田|putian|coastal/i.test(filename)) return 'deep-teal-gold';
  if (/森氧|迎恩门|yingenmen|forest/i.test(filename)) return 'obsidian-green';
  return 'black-gold';
}

export function scanLibrary(libraryDir = DEFAULT_LIBRARY_DIR) {
  const coversDir = path.join(libraryDir, 'covers');
  const logosDir = path.join(libraryDir, 'logos');
  const plantsDir = path.join(libraryDir, 'plants');
  const specsDir = path.join(libraryDir, 'specs');

  const covers = listImages(coversDir).map((f) => {
    const base = f.replace(/\.[^.]+$/, '');
    const cleanLabel = base.replace(/^\d+_/, '');
    const theme = inferCoverTheme(base);
    return {
      id: base,
      label: cleanLabel,
      theme,
      cover: `library/covers/${f}`,
      divider: `library/covers/${f}`,
      ending: `library/covers/${f}`,
    };
  });

  const logos = listImages(logosDir).map((f) => ({
    id: f.replace(/\.[^.]+$/, ''),
    name: f,
    src: `library/logos/${f}`,
  }));

  const plants = {};
  if (fs.existsSync(plantsDir)) {
    for (const regKey of fs.readdirSync(plantsDir)) {
      const regPath = path.join(plantsDir, regKey);
      if (!fs.statSync(regPath).isDirectory()) continue;
      const meta = REGION_META[regKey] || { name: regKey, climate: '自定义地域本土植物库' };
      const rows = [];
      for (const catName of ['庭荫树', '林带树', '造景树']) {
        const catPath = path.join(regPath, catName);
        const files = listImages(catPath);
        if (!files.length) continue;
        const cm = CAT_META[catName] || { en: catName, color: '#065E2E' };
        rows.push({
          cat: catName,
          en: cm.en,
          color: cm.color,
          items: files.map((f) => ({
            name: f.replace(/\.[^.]+$/, ''),
            img: `library/plants/${regKey}/${catName}/${f}`,
          })),
        });
      }
      if (rows.length) {
        plants[regKey] = { id: regKey, name: meta.name, climate: meta.climate, rows };
      }
    }
  }

  const specs = {};
  if (fs.existsSync(specsDir)) {
    for (const catName of fs.readdirSync(specsDir)) {
      const cp = path.join(specsDir, catName);
      if (!fs.statSync(cp).isDirectory()) continue;
      specs[catName] = listImages(cp).map((f) => ({
        label: f.replace(/\.[^.]+$/, ''),
        img: `library/specs/${catName}/${f}`,
      }));
    }
  }

  // 扫描跨项目「经典页收藏夹」
  const savedDir = path.join(libraryDir, 'saved-slides');
  const savedSlides = [];
  if (fs.existsSync(savedDir)) {
    const files = fs.readdirSync(savedDir)
      .filter((f) => f.endsWith('.json'))
      .sort((a, b) => b.localeCompare(a));
    for (const f of files) {
      try {
        const obj = JSON.parse(fs.readFileSync(path.join(savedDir, f), 'utf-8'));
        if (obj && obj.id && obj.slide) savedSlides.push(obj);
      } catch (_) {}
    }
  }

  return { libraryDir, covers, logos, plants, specs, savedSlides };
}

export function resolveAssetFilePath(relSrc, deckDir, libraryDir = DEFAULT_LIBRARY_DIR) {
  if (!relSrc || relSrc.startsWith('data:')) return null;
  const norm = relSrc.replace(/^\//, '').replace(/\?.*$/, '');
  if (norm.startsWith('library/')) {
    const p = path.join(libraryDir, norm.slice('library/'.length));
    return fs.existsSync(p) ? p : null;
  }
  if (norm.startsWith('assets/') || norm.startsWith('history/')) {
    const p = path.join(deckDir, norm);
    return fs.existsSync(p) ? p : null;
  }
  const direct = path.join(deckDir, norm);
  return fs.existsSync(direct) ? direct : null;
}

// 纯 JS 解析 PNG / JPEG 图片像素宽高（零依赖，用于 PPTX 非破坏性 srcRect 精确裁切）
export function getImageDimensions(buf) {
  if (!buf || buf.length < 24) return { w: 1600, h: 900, ext: 'jpg' };
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), ext: 'png' };
  }
  // JPEG
  if (buf[0] === 0xFF && buf[1] === 0xD8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xFF) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xC0 || marker === 0xC1 || marker === 0xC2 || marker === 0xC3) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7), ext: 'jpeg' };
      }
      if (marker === 0xD8 || marker === 0xD9 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
        i += 2;
      } else {
        const len = buf.readUInt16BE(i + 2);
        if (len < 2) break;
        i += 2 + len;
      }
    }
    return { w: 1600, h: 900, ext: 'jpeg' };
  }
  return { w: 1600, h: 900, ext: 'png' };
}
