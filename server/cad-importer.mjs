/* ==========================================================================
   CAD (DXF / SVG / DWG) 自动导入、坐标配准、竖向标高 AI 推理 & 消防矢量叠加引擎
   (server/cad-importer.mjs)
   - Node.js 零外部依赖工业级 ASCII DXF & SVG 解析器
   - DWG 自动探测本机 ODAFileConverter / dwg2dxf 转换（无转换器时返回清晰引导）
   - 竖向标高智能识别（TEXT/MTEXT/ATTRIB）+ 空间碰撞避让抽稀 + 自动分类（室内/场地/景观）
   - 消防登高面 / 消防车道 / 周界围墙 / 绿地核算闭合多边形自动抽取 -> SVG + T09 原生矢量
   - 0/2/3 点锚点配准解算（自动框对齐 / 2 点相似变换 / 3 点仿射变换）
   - 与彩平图版本记录统一管理（deck.global.cadLink + deck.global.masterplanVersions）
   ========================================================================== */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureLinksDir } from './link-manager.mjs';
import { writeDeckAtomic, syncManifest } from './project-manager.mjs';

const ACI_COLORS = {
  1: '#FF3B30', 2: '#FFD60A', 3: '#34C759', 4: '#32ADE6', 5: '#0A84FF',
  6: '#BF5AF2', 7: '#FFFFFF', 8: '#8E8E93', 9: '#AEAEB2', 30: '#FF9F0A',
  40: '#F9D177', 90: '#4CD690', 140: '#38BDF8', 210: '#EC4899',
};

const LAYER_RULES = [
  {
    role: 'fire_zone',
    label: '消防登高面',
    mode: 'fire',
    color: '#FF453A',
    re: /登高|扑救|消防面|fire[\s_-]*(zone|pad|rescue|ops|dgm)|dgm|xf[\s_-]*dg|登高场地/i,
  },
  {
    role: 'fire_lane',
    label: '消防车道',
    mode: 'fire',
    color: '#FF9F0A',
    re: /消防车道|消防路|消防通道|消防|回车|fire[\s_-]*(lane|road|way)|xfcd|xf/i,
  },
  {
    role: 'elevation',
    label: '竖向标高',
    mode: 'elevation',
    color: '#38BDF8',
    re: /标高|竖向|高程|地坪|elev|vert|level|bg|sx|height|spot/i,
  },
  {
    role: 'boundary',
    label: '用地红线/周界',
    mode: 'boundary',
    color: '#F9D177',
    re: /红线|用地|周界|围墙|界线|redline|boundary|site[\s_-]*line|yx|wq/i,
  },
  {
    role: 'green',
    label: '绿地核算',
    mode: 'green',
    color: '#34C759',
    re: /绿地|绿化|草坪|乔木|植物|green|lawn|plant|ld/i,
  },
  {
    role: 'building',
    label: '建筑轮廓（配准参考）',
    mode: 'structure',
    color: '#A78BFA',
    re: /建筑|首层|楼栋|外墙|基底|build|arch|wall|jz|bldg/i,
  },
];

function uid(prefix = 'cad') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function cleanDxfText(raw) {
  let s = String(raw || '');
  // Strip MTEXT inline formatting codes like {\fSimSun|b0|i0;text} or \P \L \H1.5x;
  s = s.replace(/\\P/gi, ' ')
    .replace(/\\[A-Za-z][^;]*;/g, '')
    .replace(/[{}]/g, '')
    .replace(/%%p/gi, '±')
    .replace(/%%d/gi, '°')
    .replace(/%%c/gi, 'Ø')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

export function classifyLayerRole(layerName) {
  const s = String(layerName || '');
  for (const rule of LAYER_RULES) {
    if (rule.re.test(s)) return rule;
  }
  return { role: 'other', label: '其他图层', mode: 'structure', color: '#94A3B8' };
}

// ---------- 1. 零依赖工业级 ASCII DXF 解析器 ----------
export function parseDxfString(content) {
  const lines = String(content || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push([code, lines[i + 1].trim()]);
  }

  const layers = new Map(); // name -> { name, color, role, entityCount }
  const entities = []; // { type, layer, closed, points, text, x, y }
  const ensureLayer = (name, aci = 7) => {
    const key = String(name || '0').trim() || '0';
    if (!layers.has(key)) {
      const rule = classifyLayerRole(key);
      layers.set(key, {
        name: key,
        color: ACI_COLORS[Math.abs(Number(aci) || 7)] || rule.color,
        role: rule.role,
        roleLabel: rule.label,
        suggestedMode: rule.mode,
        entityCount: 0,
        polyCount: 0,
        textCount: 0,
      });
    }
    return layers.get(key);
  };

  let section = '';
  let inLayerTable = false;
  let curLayerDef = null;

  let i = 0;
  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code === 0 && val === 'SECTION') {
      const next = pairs[i + 1];
      if (next && next[0] === 2) {
        section = next[1].toUpperCase();
        i += 2;
        continue;
      }
    }
    if (code === 0 && val === 'ENDSEC') {
      section = '';
      inLayerTable = false;
      i++;
      continue;
    }

    // TABLES -> LAYER definitions
    if (section === 'TABLES') {
      if (code === 0 && val === 'TABLE' && pairs[i + 1]?.[0] === 2 && pairs[i + 1][1].toUpperCase() === 'LAYER') {
        inLayerTable = true;
        i += 2;
        continue;
      }
      if (code === 0 && val === 'ENDTAB') {
        if (curLayerDef?.name) ensureLayer(curLayerDef.name, curLayerDef.aci);
        curLayerDef = null;
        inLayerTable = false;
        i++;
        continue;
      }
      if (inLayerTable) {
        if (code === 0 && val === 'LAYER') {
          if (curLayerDef?.name) ensureLayer(curLayerDef.name, curLayerDef.aci);
          curLayerDef = { name: '', aci: 7 };
        } else if (curLayerDef) {
          if (code === 2) curLayerDef.name = val;
          else if (code === 62) curLayerDef.aci = Number(val) || 7;
        }
      }
      i++;
      continue;
    }

    // ENTITIES section
    if (section === 'ENTITIES' && code === 0) {
      const etype = val.toUpperCase();
      i++;
      const fields = [];
      while (i < pairs.length && pairs[i][0] !== 0) {
        fields.push(pairs[i]);
        i++;
      }

      const getFirst = (c, def = null) => {
        const hit = fields.find(([fc]) => fc === c);
        return hit ? hit[1] : def;
      };
      const layerName = getFirst(8, '0');

      if (etype === 'LWPOLYLINE') {
        const flags = Number(getFirst(70, 0)) || 0;
        const pts = [];
        let curX = null;
        for (const [fc, fv] of fields) {
          if (fc === 10) {
            curX = Number(fv);
          } else if (fc === 20 && curX !== null) {
            const y = Number(fv);
            if (Number.isFinite(curX) && Number.isFinite(y)) pts.push([curX, y]);
            curX = null;
          }
        }
        if (pts.length >= 2) {
          const first = pts[0], last = pts[pts.length - 1];
          const autoClosed = pts.length >= 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-3;
          const closed = Boolean((flags & 1) || autoClosed);
          const L = ensureLayer(layerName);
          L.entityCount++;
          L.polyCount++;
          entities.push({ type: 'POLYLINE', layer: L.name, closed, points: pts });
        }
      } else if (etype === 'POLYLINE') {
        const flags = Number(getFirst(70, 0)) || 0;
        const pts = [];
        while (i < pairs.length) {
          if (pairs[i][0] === 0 && pairs[i][1].toUpperCase() === 'VERTEX') {
            i++;
            let vx = null, vy = null;
            while (i < pairs.length && pairs[i][0] !== 0) {
              if (pairs[i][0] === 10) vx = Number(pairs[i][1]);
              if (pairs[i][0] === 20) vy = Number(pairs[i][1]);
              i++;
            }
            if (Number.isFinite(vx) && Number.isFinite(vy)) pts.push([vx, vy]);
          } else if (pairs[i][0] === 0 && pairs[i][1].toUpperCase() === 'SEQEND') {
            i++;
            while (i < pairs.length && pairs[i][0] !== 0) i++;
            break;
          } else {
            break;
          }
        }
        if (pts.length >= 2) {
          const L = ensureLayer(layerName);
          L.entityCount++;
          L.polyCount++;
          entities.push({ type: 'POLYLINE', layer: L.name, closed: Boolean(flags & 1), points: pts });
        }
      } else if (etype === 'LINE') {
        const x1 = Number(getFirst(10)), y1 = Number(getFirst(20));
        const x2 = Number(getFirst(11)), y2 = Number(getFirst(21));
        if ([x1, y1, x2, y2].every(Number.isFinite)) {
          const L = ensureLayer(layerName);
          L.entityCount++;
          L.polyCount++;
          entities.push({ type: 'POLYLINE', layer: L.name, closed: false, points: [[x1, y1], [x2, y2]] });
        }
      } else if (etype === 'CIRCLE') {
        const cx = Number(getFirst(10)), cy = Number(getFirst(20)), r = Number(getFirst(40));
        if ([cx, cy, r].every(Number.isFinite) && r > 0) {
          const pts = [];
          for (let k = 0; k < 20; k++) {
            const a = (k / 20) * Math.PI * 2;
            pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
          }
          const L = ensureLayer(layerName);
          L.entityCount++;
          L.polyCount++;
          entities.push({ type: 'POLYLINE', layer: L.name, closed: true, points: pts });
        }
      } else if (etype === 'ARC') {
        const cx = Number(getFirst(10)), cy = Number(getFirst(20)), r = Number(getFirst(40));
        const a1 = Number(getFirst(50, 0)), a2 = Number(getFirst(51, 90));
        if ([cx, cy, r].every(Number.isFinite) && r > 0) {
          let sweep = a2 - a1;
          if (sweep <= 0) sweep += 360;
          const steps = Math.max(6, Math.min(24, Math.ceil(sweep / 15)));
          const pts = [];
          for (let k = 0; k <= steps; k++) {
            const rad = ((a1 + (sweep * k) / steps) * Math.PI) / 180;
            pts.push([cx + Math.cos(rad) * r, cy + Math.sin(rad) * r]);
          }
          const L = ensureLayer(layerName);
          L.entityCount++;
          L.polyCount++;
          entities.push({ type: 'POLYLINE', layer: L.name, closed: false, points: pts });
        }
      } else if (etype === 'TEXT' || etype === 'MTEXT' || etype === 'ATTRIB') {
        const x = Number(getFirst(10) ?? getFirst(11));
        const y = Number(getFirst(20) ?? getFirst(21));
        const chunks = fields.filter(([fc]) => fc === 3 || fc === 1).map(([, fv]) => fv);
        const text = cleanDxfText(chunks.join(''));
        if (text && Number.isFinite(x) && Number.isFinite(y)) {
          const L = ensureLayer(layerName);
          L.entityCount++;
          L.textCount++;
          entities.push({ type: 'TEXT', layer: L.name, x, y, text });
        }
      }
      continue;
    }

    i++;
  }

  return finalizeParsedCad({ format: 'dxf', yUp: true, layers: [...layers.values()], entities });
}

// ---------- 2. 轻量 SVG 矢量直读解析器 ----------
export function parseSvgString(content) {
  const raw = String(content || '');
  const layers = new Map();
  const entities = [];
  const ensureLayer = (name, color = '') => {
    const key = String(name || 'SVG_DEFAULT').trim() || 'SVG_DEFAULT';
    if (!layers.has(key)) {
      const rule = classifyLayerRole(key);
      layers.set(key, {
        name: key,
        color: color || rule.color,
        role: rule.role,
        roleLabel: rule.label,
        suggestedMode: rule.mode,
        entityCount: 0,
        polyCount: 0,
        textCount: 0,
      });
    }
    return layers.get(key);
  };

  const attrOf = (tag, key) => {
    const m = tag.match(new RegExp(`\\b${key}\\s*=\\s*["']([^"']+)["']`, 'i'));
    return m ? m[1] : '';
  };

  const parsePts = (str) => {
    const nums = (str.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) || []).map(Number);
    const pts = [];
    for (let k = 0; k + 1 < nums.length; k += 2) pts.push([nums[k], nums[k + 1]]);
    return pts;
  };

  // Polygons & Polylines
  for (const m of raw.matchAll(/<(polygon|polyline)\b([^>]*)\/?>/gi)) {
    const kind = m[1].toLowerCase();
    const attrs = m[2];
    const pts = parsePts(attrOf(attrs, 'points'));
    if (pts.length >= 2) {
      const layer = attrOf(attrs, 'data-layer') || attrOf(attrs, 'id') || attrOf(attrs, 'class') || 'SVG_SHAPE';
      const stroke = attrOf(attrs, 'stroke');
      const L = ensureLayer(layer, stroke && stroke !== 'none' ? stroke : '');
      L.entityCount++;
      L.polyCount++;
      entities.push({ type: 'POLYLINE', layer: L.name, closed: kind === 'polygon', points: pts });
    }
  }

  // Rects
  for (const m of raw.matchAll(/<rect\b([^>]*)\/?>/gi)) {
    const attrs = m[1];
    const x = Number(attrOf(attrs, 'x') || 0);
    const y = Number(attrOf(attrs, 'y') || 0);
    const w = Number(attrOf(attrs, 'width') || 0);
    const h = Number(attrOf(attrs, 'height') || 0);
    if (w > 0 && h > 0) {
      const layer = attrOf(attrs, 'data-layer') || attrOf(attrs, 'id') || attrOf(attrs, 'class') || 'SVG_RECT';
      const L = ensureLayer(layer);
      L.entityCount++;
      L.polyCount++;
      entities.push({
        type: 'POLYLINE',
        layer: L.name,
        closed: true,
        points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
      });
    }
  }

  // Simple Paths (M/L/H/V/Z)
  for (const m of raw.matchAll(/<path\b([^>]*)\/?>/gi)) {
    const attrs = m[1];
    const d = attrOf(attrs, 'd');
    if (!d) continue;
    const cmds = d.match(/[MLHVZmlhvz][^MLHVZmlhvz]*/g) || [];
    const pts = [];
    let cx = 0, cy = 0, closed = false;
    for (const seg of cmds) {
      const op = seg[0];
      const nums = (seg.slice(1).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
      if (op === 'M' || op === 'L') {
        for (let k = 0; k + 1 < nums.length; k += 2) { cx = nums[k]; cy = nums[k + 1]; pts.push([cx, cy]); }
      } else if (op === 'm' || op === 'l') {
        for (let k = 0; k + 1 < nums.length; k += 2) { cx += nums[k]; cy += nums[k + 1]; pts.push([cx, cy]); }
      } else if (op === 'H' && nums.length) { cx = nums[0]; pts.push([cx, cy]); }
      else if (op === 'h' && nums.length) { cx += nums[0]; pts.push([cx, cy]); }
      else if (op === 'V' && nums.length) { cy = nums[0]; pts.push([cx, cy]); }
      else if (op === 'v' && nums.length) { cy += nums[0]; pts.push([cx, cy]); }
      else if (op === 'Z' || op === 'z') closed = true;
    }
    if (pts.length >= 2) {
      const layer = attrOf(attrs, 'data-layer') || attrOf(attrs, 'id') || attrOf(attrs, 'class') || 'SVG_PATH';
      const L = ensureLayer(layer);
      L.entityCount++;
      L.polyCount++;
      entities.push({ type: 'POLYLINE', layer: L.name, closed, points: pts });
    }
  }

  // Texts
  for (const m of raw.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    const attrs = m[1];
    const text = m[2].replace(/<[^>]+>/g, '').trim();
    const x = Number(attrOf(attrs, 'x'));
    const y = Number(attrOf(attrs, 'y'));
    if (text && Number.isFinite(x) && Number.isFinite(y)) {
      const layer = attrOf(attrs, 'data-layer') || attrOf(attrs, 'id') || attrOf(attrs, 'class') || 'SVG_TEXT';
      const L = ensureLayer(layer);
      L.entityCount++;
      L.textCount++;
      entities.push({ type: 'TEXT', layer: L.name, x, y, text });
    }
  }

  return finalizeParsedCad({ format: 'svg', yUp: false, layers: [...layers.values()], entities });
}

// ---------- 3. 边界框归一化 & 标高智能抽取 ----------
function computeRobustBounds(entities, yUp = true) {
  const xs = [];
  const ys = [];
  for (const e of entities) {
    if (e.type === 'POLYLINE') {
      for (const [x, y] of e.points) {
        xs.push(x);
        ys.push(yUp ? -y : y);
      }
    } else if (e.type === 'TEXT') {
      xs.push(e.x);
      ys.push(yUp ? -e.y : e.y);
    }
  }
  if (!xs.length) return { minX: 0, maxX: 100, minY: 0, maxY: 100, width: 100, height: 100 };

  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  // Trim extreme 0.5% outliers if enough vertices exist (avoids stray origin dots ruining bounds)
  const trim = xs.length > 40 ? Math.floor(xs.length * 0.005) : 0;
  const minX = xs[trim];
  const maxX = xs[xs.length - 1 - trim];
  const minY = ys[trim];
  const maxY = ys[ys.length - 1 - trim];
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(1e-6, maxX - minX),
    height: Math.max(1e-6, maxY - minY),
  };
}

export function extractElevationCandidates(parsed) {
  const candidates = [];
  // Matches ±0.00, +32.50, -1.25, 32.50, 18.450, EL 24.5, H=31.2, 标高 32.50
  const ELEV_RE = /^(?:(?:EL|H|BG|标高|地坪|室内|室外|道路|顶标高|底标高|水景|水面|广场|台地|绿地|屋面|车库顶)\s*[=:：]?\s*)?([±+\-]?\d{1,4}\.\d{1,3})\s*(?:m|米)?$/i;

  for (const e of parsed.entities) {
    if (e.type !== 'TEXT') continue;
    const raw = String(e.text || '').trim();
    if (!raw || raw.length > 26) continue;
    const m = raw.match(ELEV_RE);
    if (!m) continue;
    const numStr = m[1].replace('±', '');
    const value = Number.parseFloat(numStr);
    if (!Number.isFinite(value) || Math.abs(value) > 6000) continue;

    const layerRole = classifyLayerRole(e.layer).role;
    let score = 0.55;
    if (layerRole === 'elevation') score += 0.35;
    if (/±|\+|EL|H=|标高|地坪/i.test(raw)) score += 0.25;
    if (/\.\d{2,3}$/.test(numStr)) score += 0.1;

    let category = 'road'; // default: 道路/场地控制标高
    if (/±0\.00|室内|首层|地坪|±/.test(raw) || /建筑|室内|地坪/i.test(e.layer)) {
      category = 'indoor';
    } else if (/水|湖|池|绿|坡|景|草|台/i.test(raw) || /水|绿|景/i.test(e.layer)) {
      category = 'landscape';
    }

    const displayLabel = raw.startsWith('±')
      ? raw
      : (value === 0 ? '±0.00' : (value > 0 && !raw.startsWith('+') ? `+${value.toFixed(2)}` : `${value >= 0 ? '+' : ''}${value.toFixed(2)}`));

    candidates.push({
      id: uid('el'),
      layer: e.layer,
      rawText: raw,
      label: displayLabel,
      value,
      category,
      score: Math.min(1, Number(score.toFixed(2))),
      cadX: e.x,
      cadY: parsed.yUp ? -e.y : e.y,
    });
  }
  return candidates;
}

function finalizeParsedCad({ format, yUp, layers, entities }) {
  const bounds = computeRobustBounds(entities, yUp);
  // Convert all entity coordinates to normalized CAD 0..100 space (preserving aspect ratio!)
  const maxDim = Math.max(bounds.width, bounds.height);
  const padX = (maxDim - bounds.width) / 2;
  const padY = (maxDim - bounds.height) / 2;

  const normEntities = entities.map((e) => {
    if (e.type === 'POLYLINE') {
      return {
        type: 'POLYLINE',
        layer: e.layer,
        closed: e.closed,
        points: e.points.map(([x, y]) => {
          const fy = yUp ? -y : y;
          return [
            Number((((x - bounds.minX + padX) / maxDim) * 100).toFixed(4)),
            Number((((fy - bounds.minY + padY) / maxDim) * 100).toFixed(4)),
          ];
        }),
      };
    }
    const fy = yUp ? -e.y : e.y;
    return {
      type: 'TEXT',
      layer: e.layer,
      text: e.text,
      x: Number((((e.x - bounds.minX + padX) / maxDim) * 100).toFixed(4)),
      y: Number((((fy - bounds.minY + padY) / maxDim) * 100).toFixed(4)),
    };
  });

  const parsed = { format, yUp, bounds, maxDim, padX, padY, layers, entities, normEntities };
  const elevations = extractElevationCandidates(parsed).map((el) => ({
    ...el,
    nx: Number((((el.cadX - bounds.minX + padX) / maxDim) * 100).toFixed(4)),
    ny: Number((((el.cadY - bounds.minY + padY) / maxDim) * 100).toFixed(4)),
  }));

  return {
    ...parsed,
    elevations,
    summary: {
      layerCount: layers.length,
      entityCount: entities.length,
      polyCount: entities.filter((e) => e.type === 'POLYLINE').length,
      textCount: entities.filter((e) => e.type === 'TEXT').length,
      elevationCount: elevations.length,
    },
  };
}

// ---------- 4. DWG 自动转换探测 ----------
export function detectDwgConverter() {
  const candidates = [
    { name: 'ODAFileConverter', bin: '/Applications/ODAFileConverter.app/Contents/MacOS/ODAFileConverter' },
    { name: 'ODAFileConverter', bin: 'ODAFileConverter' },
    { name: 'dwg2dxf', bin: 'dwg2dxf' },
  ];
  for (const c of candidates) {
    try {
      if (c.bin.startsWith('/')) {
        if (fs.existsSync(c.bin)) return c;
      } else {
        const out = execFileSync('which', [c.bin], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (out) return { name: c.name, bin: out };
      }
    } catch (_) {}
  }
  return null;
}

export function convertDwgToDxf(dwgBuffer, filename = 'input.dwg') {
  const conv = detectDwgConverter();
  if (!conv) {
    const hasRhino = fs.existsSync('/Applications/Rhino 8.app');
    throw Object.assign(
      new Error(
        `本机未安装无头 DWG 转换器（ODAFileConverter / dwg2dxf）${hasRhino ? '（检测到已安装 Rhino 8）' : ''}。请在 AutoCAD / Rhino 中将图纸「另存为 .dxf（2013/2018 ASCII DXF）」或「导出 .svg」后直接拖入，本工作台可零延迟原生直读！`
      ),
      { status: 422, code: 'DWG_CONVERTER_MISSING' }
    );
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-dwg-'));
  try {
    const inDir = path.join(tmp, 'in');
    const outDir = path.join(tmp, 'out');
    fs.mkdirSync(inDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    const base = path.basename(filename).replace(/[^a-zA-Z0-9._\u4e00-\u9fff-]/g, '_') || 'drawing.dwg';
    const inFile = path.join(inDir, base);
    fs.writeFileSync(inFile, dwgBuffer);

    if (conv.name === 'ODAFileConverter') {
      execFileSync(conv.bin, [inDir, outDir, 'ACAD2018', 'DXF', '0', '1', base], { timeout: 45000, stdio: 'ignore' });
      const dxfName = base.replace(/\.dwg$/i, '.dxf');
      const outFile = path.join(outDir, dxfName);
      if (!fs.existsSync(outFile)) throw new Error('ODAFileConverter 未产出有效 DXF');
      return fs.readFileSync(outFile, 'utf8');
    }
    const outFile = path.join(outDir, 'converted.dxf');
    execFileSync(conv.bin, ['-o', outFile, inFile], { timeout: 45000, stdio: 'ignore' });
    if (!fs.existsSync(outFile)) throw new Error('dwg2dxf 未产出有效 DXF');
    return fs.readFileSync(outFile, 'utf8');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------- 5. CAD -> 彩平图坐标配准矩阵解算 ----------
// anchors: Array of { cad: [nx, ny], plan: [px, py] } (all in 0..100 coordinates)
// adjust: { offsetX, offsetY, scaleX, scaleY, rotateDeg }
export function solveRegistrationTransform(anchors = [], adjust = {}) {
  const ox = Number(adjust.offsetX || 0);
  const oy = Number(adjust.offsetY || 0);
  const sx = Number(adjust.scaleX || 1);
  const sy = Number(adjust.scaleY || 1);
  const rotRad = ((Number(adjust.rotateDeg || 0)) * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  const postAdjust = (px, py) => {
    const dx = (px - 50) * sx;
    const dy = (py - 50) * sy;
    return [
      Number((50 + dx * cosR - dy * sinR + ox).toFixed(2)),
      Number((50 + dx * sinR + dy * cosR + oy).toFixed(2)),
    ];
  };

  // Case A: 3+ anchors -> exact 3-point affine transform [a b tx; c d ty]
  if (anchors.length >= 3) {
    const [p1, p2, p3] = anchors;
    const [x1, y1] = p1.cad, [x2, y2] = p2.cad, [x3, y3] = p3.cad;
    const [u1, v1] = p1.plan, [u2, v2] = p2.plan, [u3, v3] = p3.plan;
    const det = x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2);
    if (Math.abs(det) > 1e-6) {
      const a = (u1 * (y2 - y3) + u2 * (y3 - y1) + u3 * (y1 - y2)) / det;
      const b = (u1 * (x3 - x2) + u2 * (x1 - x3) + u3 * (x2 - x1)) / det;
      const tx = (u1 * (x2 * y3 - x3 * y2) + u2 * (x3 * y1 - x1 * y3) + u3 * (x1 * y2 - x2 * y1)) / det;
      const c = (v1 * (y2 - y3) + v2 * (y3 - y1) + v3 * (y1 - y2)) / det;
      const d = (v1 * (x3 - x2) + v2 * (x1 - x3) + v3 * (x2 - x1)) / det;
      const ty = (v1 * (x2 * y3 - x3 * y2) + v2 * (x3 * y1 - x1 * y3) + v3 * (x1 * y2 - x2 * y1)) / det;
      return {
        method: 'affine-3pt',
        matrix: { a, b, tx, c, d, ty },
        apply: (nx, ny) => postAdjust(a * nx + b * ny + tx, c * nx + d * ny + ty),
      };
    }
  }

  // Case B: 2 anchors -> rigid similarity transform (uniform scale + rotation + translation)
  if (anchors.length >= 2) {
    const [p1, p2] = anchors;
    const dxC = p2.cad[0] - p1.cad[0];
    const dyC = p2.cad[1] - p1.cad[1];
    const dxP = p2.plan[0] - p1.plan[0];
    const dyP = p2.plan[1] - p1.plan[1];
    const lenC2 = dxC * dxC + dyC * dyC;
    if (lenC2 > 1e-6) {
      const a = (dxC * dxP + dyC * dyP) / lenC2;
      const b = (dxC * dyP - dyC * dxP) / lenC2;
      const tx = p1.plan[0] - (a * p1.cad[0] - b * p1.cad[1]);
      const ty = p1.plan[1] - (b * p1.cad[0] + a * p1.cad[1]);
      return {
        method: 'similarity-2pt',
        matrix: { a, b: -b, tx, c: b, d: a, ty },
        apply: (nx, ny) => postAdjust(a * nx - b * ny + tx, b * nx + a * ny + ty),
      };
    }
  }

  // Case C: Auto aspect-preserving fit inside 8%..92% safe frame of T09 plan (1355x1080)
  // T09 plan box aspect is 1355 / 1080 = 1.2546
  const scaleX = 0.84 / 1.2546;
  const scaleY = 0.84;
  return {
    method: 'auto-fit',
    matrix: { a: scaleX, b: 0, tx: 50 - 50 * scaleX, c: 0, d: scaleY, ty: 50 - 50 * scaleY },
    apply: (nx, ny) => postAdjust(50 + (nx - 50) * scaleX, 50 + (ny - 50) * scaleY),
  };
}

// ---------- 6. 道格拉斯-普克抽稀 & 面积计算 ----------
function simplifyPolyline(pts, eps = 0.22) {
  if (pts.length <= 3) return pts;
  const sqDist = (p, a, b) => {
    let x = a[0], y = a[1];
    let dx = b[0] - x, dy = b[1] - y;
    if (dx !== 0 || dy !== 0) {
      const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
      if (t > 1) { x = b[0]; y = b[1]; }
      else if (t > 0) { x += dx * t; y += dy * t; }
    }
    return (p[0] - x) ** 2 + (p[1] - y) ** 2;
  };
  const step = (arr, first, last, out) => {
    let maxD = eps * eps;
    let idx = -1;
    for (let k = first + 1; k < last; k++) {
      const d = sqDist(arr[k], arr[first], arr[last]);
      if (d > maxD) { idx = k; maxD = d; }
    }
    if (idx >= 0) {
      step(arr, first, idx, out);
      out.push(arr[idx]);
      step(arr, idx, last, out);
    }
  };
  const out = [pts[0]];
  step(pts, 0, pts.length - 1, out);
  out.push(pts[pts.length - 1]);
  return out;
}

// ---------- 7. 生成分析图矢量 + 独立高清 SVG ----------
const MODE_META = {
  elevation: {
    titleZh: '竖向标高分析',
    titleEn: 'VERTICAL ELEVATION ANALYSIS',
    legends: [
      { id: 'cad-el-indoor', label: '建筑首层室内地坪 (±0.00 / 室内)', kind: 'elevation', color: '#F9D177', width: 2.5, visible: true },
      { id: 'cad-el-road', label: '园区道路与场地控制标高', kind: 'elevation', color: '#38BDF8', width: 2.5, visible: true },
      { id: 'cad-el-land', label: '景观台地 / 水景控制标高', kind: 'elevation', color: '#4CD690', width: 2.5, visible: true },
    ],
  },
  fire: {
    titleZh: '消防分析',
    titleEn: 'FIRE PROTECTION ANALYSIS',
    legends: [
      { id: 'cad-fire-zone', label: '消防登高操作场地（CAD 矢量）', kind: 'zone', color: '#FF453A', width: 3.2, dash: 'solid', fillAlpha: 44, visible: true },
      { id: 'cad-fire-lane', label: '环形消防车道（≥4.0m）', kind: 'line', color: '#FF9F0A', width: 4.5, dash: 'dash', arrow: true, visible: true },
    ],
  },
  boundary: {
    titleZh: '周界围墙与红线分析',
    titleEn: 'BOUNDARY & PERIMETER ANALYSIS',
    legends: [
      { id: 'cad-boundary', label: '项目用地红线 / 实体围墙', kind: 'line', color: '#F9D177', width: 4.2, dash: 'solid', visible: true },
    ],
  },
  green: {
    titleZh: '绿地率核算分析',
    titleEn: 'GREEN SPACE CALCULATION',
    legends: [
      { id: 'cad-green-zone', label: '核算集中绿地范围（CAD 闭合面）', kind: 'zone', color: '#34C759', width: 2.6, dash: 'solid', fillAlpha: 38, visible: true },
    ],
  },
};

export function generateCadAnalysisData(parsed, {
  mode = 'elevation',
  selectedLayers = [],
  anchors = [],
  adjust = {},
  maxElevations = 32,
  minElevationDistPct = 4.2,
} = {}) {
  const xform = solveRegistrationTransform(anchors, adjust);
  const meta = MODE_META[mode] || MODE_META.fire;
  const legendLines = meta.legends.map((l) => ({ ...l }));
  const vectors = [];
  const layerSet = new Set(selectedLayers);

  if (mode === 'elevation') {
    const rawCands = parsed.elevations.filter((el) => !layerSet.size || layerSet.has(el.layer));
    // Sort by confidence + indoor priority + extreme min/max elevation preservation
    const values = rawCands.map((c) => c.value);
    const minVal = values.length ? Math.min(...values) : 0;
    const maxVal = values.length ? Math.max(...values) : 0;

    const sorted = [...rawCands].sort((a, b) => {
      const aPri = (a.category === 'indoor' ? 0.4 : 0) + (a.value === minVal || a.value === maxVal ? 0.3 : 0) + a.score;
      const bPri = (b.category === 'indoor' ? 0.4 : 0) + (b.value === minVal || b.value === maxVal ? 0.3 : 0) + b.score;
      return bPri - aPri;
    });

    const placed = [];
    const minDist = Math.max(1.5, Number(minElevationDistPct || 4.2));
    for (const el of sorted) {
      if (placed.length >= maxElevations) break;
      const [px, py] = xform.apply(el.nx, el.ny);
      if (px < 1 || px > 99 || py < 1 || py > 99) continue;
      if (placed.some((p) => Math.hypot(p.px - px, p.py - py) < minDist)) continue;
      placed.push({ ...el, px, py });

      const legendId = el.category === 'indoor'
        ? 'cad-el-indoor'
        : (el.category === 'landscape' ? 'cad-el-land' : 'cad-el-road');
      const color = legendLines.find((l) => l.id === legendId)?.color || '#38BDF8';
      vectors.push({
        id: uid('vec'),
        kind: 'elevation',
        legendId,
        color,
        label: el.label,
        elevValue: el.value,
        cadLayer: el.layer,
        points: [[px, py]],
      });
    }
  } else {
    // Geometry modes: fire / boundary / green
    const targetPolys = parsed.normEntities.filter((e) => {
      if (e.type !== 'POLYLINE') return false;
      if (layerSet.size) return layerSet.has(e.layer);
      const role = classifyLayerRole(e.layer).role;
      if (mode === 'fire') return role === 'fire_zone' || role === 'fire_lane';
      if (mode === 'boundary') return role === 'boundary';
      if (mode === 'green') return role === 'green';
      return false;
    });

    for (const poly of targetPolys.slice(0, 120)) {
      const mapped = poly.points.map(([nx, ny]) => xform.apply(nx, ny));
      const simplified = simplifyPolyline(mapped, 0.25);
      if (simplified.length < 2) continue;

      const role = classifyLayerRole(poly.layer).role;
      let kind = poly.closed && simplified.length >= 3 ? 'zone' : 'line';
      let legendId = legendLines[0].id;
      if (mode === 'fire') {
        if (role === 'fire_zone' || (poly.closed && simplified.length >= 3 && role !== 'fire_lane')) {
          kind = 'zone';
          legendId = 'cad-fire-zone';
        } else {
          kind = 'line';
          legendId = 'cad-fire-lane';
        }
      } else if (mode === 'green') {
        kind = simplified.length >= 3 ? 'zone' : 'line';
        legendId = 'cad-green-zone';
      } else if (mode === 'boundary') {
        kind = 'line';
        legendId = 'cad-boundary';
      }

      const lg = legendLines.find((l) => l.id === legendId) || legendLines[0];
      vectors.push({
        id: uid('vec'),
        kind,
        legendId: lg.id,
        color: lg.color,
        width: lg.width,
        dash: lg.dash || 'solid',
        fillAlpha: lg.fillAlpha ?? 38,
        arrow: Boolean(lg.arrow),
        cadLayer: poly.layer,
        points: simplified,
      });
    }
  }

  const svgMarkup = buildStandaloneOverlaySvg(vectors, legendLines, meta.titleZh);
  return {
    mode,
    titleZh: meta.titleZh,
    titleEn: meta.titleEn,
    method: xform.method,
    matrix: xform.matrix,
    legendLines,
    vectors,
    svgMarkup,
  };
}

export function buildStandaloneOverlaySvg(vectors, legendLines, title = 'CAD Overlay') {
  const toX = (p) => ((p / 100) * 1355).toFixed(1);
  const toY = (p) => ((p / 100) * 1080).toFixed(1);
  const escXml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const elems = [];

  for (const v of vectors) {
    const clr = v.color || legendLines.find((l) => l.id === v.legendId)?.color || '#FF453A';
    if (v.kind === 'elevation' && v.points?.[0]) {
      const cx = Number(toX(v.points[0][0]));
      const cy = Number(toY(v.points[0][1]));
      elems.push(`<g class="cad-elev" data-label="${escXml(v.label)}">`);
      elems.push(`  <polygon points="${cx},${cy} ${cx - 10},${cy - 14} ${cx + 10},${cy - 14}" fill="${clr}" stroke="#111318" stroke-width="1.4"/>`);
      elems.push(`  <line x1="${cx - 10}" y1="${cy - 14}" x2="${cx + 58}" y2="${cy - 14}" stroke="${clr}" stroke-width="2"/>`);
      elems.push(`  <rect x="${cx + 12}" y="${cy - 34}" width="64" height="19" rx="5" fill="rgba(12,14,20,0.84)" stroke="${clr}" stroke-width="1.2"/>`);
      elems.push(`  <text x="${cx + 44}" y="${cy - 20}" fill="#FFFFFF" font-size="12" font-weight="700" font-family="PingFang SC, Microsoft YaHei, sans-serif" text-anchor="middle">${escXml(v.label)}</text>`);
      elems.push(`</g>`);
    } else if (v.kind === 'zone' && v.points?.length >= 3) {
      const pts = v.points.map(([x, y]) => `${toX(x)},${toY(y)}`).join(' ');
      const op = ((v.fillAlpha ?? 40) / 100).toFixed(2);
      elems.push(`<polygon points="${pts}" fill="${clr}" fill-opacity="${op}" stroke="${clr}" stroke-width="${((v.width || 3) * 1.3).toFixed(1)}"/>`);
    } else if (v.points?.length >= 2) {
      const pts = v.points.map(([x, y]) => `${toX(x)},${toY(y)}`).join(' ');
      const dash = v.dash === 'dash' ? ' stroke-dasharray="14 8"' : '';
      elems.push(`<polyline points="${pts}" fill="none" stroke="${clr}" stroke-width="${((v.width || 3.5) * 1.3).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`);
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1355 1080" width="1355" height="1080">\n  <title>${escXml(title)}</title>\n  ${elems.join('\n  ')}\n</svg>\n`;
}

// ---------- 8. 内置景观综合样板 DXF（用于测试与零门槛一键体验） ----------
export function buildSampleLandscapeDxf() {
  const lines = [
    '0', 'SECTION', '2', 'TABLES',
    '0', 'TABLE', '2', 'LAYER',
    '0', 'LAYER', '2', '用地红线_REDLINE', '62', '40',
    '0', 'LAYER', '2', '建筑轮廓_BLDG', '62', '6',
    '0', 'LAYER', '2', '消防登高面_FIRE_ZONE', '62', '1',
    '0', 'LAYER', '2', '消防车道_FIRE_LANE', '62', '30',
    '0', 'LAYER', '2', '竖向标高_ELEV', '62', '4',
    '0', 'LAYER', '2', '绿地核算_GREEN', '62', '3',
    '0', 'ENDTAB', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
  ];
  const pushPoly = (layer, pts, closed = true) => {
    lines.push('0', 'LWPOLYLINE', '8', layer, '90', String(pts.length), '70', closed ? '1' : '0');
    for (const [x, y] of pts) lines.push('10', String(x), '20', String(y));
  };
  const pushText = (layer, x, y, text) => {
    lines.push('0', 'TEXT', '8', layer, '10', String(x), '20', String(y), '40', '2.2', '1', text);
  };

  // Site Redline (180m x 130m)
  pushPoly('用地红线_REDLINE', [[10, 10], [190, 10], [190, 140], [10, 140]], true);
  // 4 Residential Buildings
  pushPoly('建筑轮廓_BLDG', [[32, 92], [84, 92], [84, 114], [32, 114]], true);
  pushPoly('建筑轮廓_BLDG', [[112, 92], [166, 92], [166, 114], [112, 114]], true);
  pushPoly('建筑轮廓_BLDG', [[32, 36], [84, 36], [84, 58], [32, 58]], true);
  pushPoly('建筑轮廓_BLDG', [[112, 36], [166, 36], [166, 58], [112, 58]], true);
  // 4 Fire Rescue Zones (消防登高面 20x10m)
  pushPoly('消防登高面_FIRE_ZONE', [[38, 78], [76, 78], [76, 89], [38, 89]], true);
  pushPoly('消防登高面_FIRE_ZONE', [[118, 78], [158, 78], [158, 89], [118, 89]], true);
  pushPoly('消防登高面_FIRE_ZONE', [[38, 22], [76, 22], [76, 33], [38, 33]], true);
  pushPoly('消防登高面_FIRE_ZONE', [[118, 22], [158, 22], [158, 33], [118, 33]], true);
  // Ring Fire Lane
  pushPoly('消防车道_FIRE_LANE', [[20, 18], [180, 18], [180, 130], [20, 130], [20, 18]], false);
  pushPoly('消防车道_FIRE_LANE', [[20, 72], [180, 72]], false);
  // Central Green Space
  pushPoly('绿地核算_GREEN', [[56, 62], [142, 62], [142, 86], [56, 86]], true);
  pushPoly('绿地核算_GREEN', [[88, 36], [108, 36], [108, 58], [88, 58]], true);
  // 14 Realistic Landscape Elevations
  const elevs = [
    [58, 103, '室内±0.00'], [139, 103, '室内±0.00'], [58, 47, '室内+0.45'], [139, 47, '室内+0.45'],
    [24, 18, '+31.20'], [100, 18, '+31.65'], [176, 18, '+32.10'],
    [24, 72, '+32.40'], [100, 72, '+32.85'], [176, 72, '+33.00'],
    [24, 128, '+33.20'], [100, 128, '+33.50'], [176, 128, '+33.40'],
    [98, 74, '水景+32.15'],
  ];
  for (const [x, y, txt] of elevs) pushText('竖向标高_ELEV', x, y, txt);

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n') + '\n';
}

// ---------- 9. 工作区 HTTP Handler (/api/cad/*) ----------
export function createCadHandler({ deckDir, readBody, sendJson, saveSnapshot }) {
  const sessions = new Map(); // sessionId -> { parsed, filename, rawText, ext, createdAt }

  const readDeckSafe = () => JSON.parse(fs.readFileSync(path.join(deckDir, 'deck.json'), 'utf8'));

  function storeSession(filename, rawText, ext) {
    const parsed = ext === '.svg' ? parseSvgString(rawText) : parseDxfString(rawText);
    const id = uid('cadsess');
    sessions.set(id, { id, filename, rawText, ext, parsed, createdAt: Date.now() });
    if (sessions.size > 12) {
      const oldest = [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) sessions.delete(oldest.id);
    }
    return {
      ok: true,
      sessionId: id,
      filename,
      format: parsed.format,
      summary: parsed.summary,
      layers: parsed.layers,
      elevations: parsed.elevations.slice(0, 160),
      // Light wireframe preview payload for canvas registration UI
      previewPolys: parsed.normEntities
        .filter((e) => e.type === 'POLYLINE')
        .slice(0, 500)
        .map((e) => ({
          layer: e.layer,
          role: classifyLayerRole(e.layer).role,
          closed: e.closed,
          points: simplifyPolyline(e.points, 0.35),
        })),
    };
  }

  return async function cadHandler(req, res, urlObj) {
    const pathname = urlObj.pathname;
    try {
      // 1. Parse uploaded CAD file (DXF / SVG / DWG base64 or text)
      if (pathname === '/api/cad/parse' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req, 40 * 1024 * 1024)).toString('utf8') || '{}');
        const filename = path.basename(String(body.filename || 'plan.dxf'));
        const ext = path.extname(filename).toLowerCase() || '.dxf';
        let rawText = '';

        if (ext === '.dwg') {
          const buf = body.base64
            ? Buffer.from(String(body.base64).replace(/^data:[^;]+;base64,/, ''), 'base64')
            : (body.filePath ? fs.readFileSync(path.resolve(body.filePath)) : null);
          if (!buf) return sendJson(res, 400, { ok: false, error: '请提供有效的 .dwg 文件内容' });
          rawText = convertDwgToDxf(buf, filename);
        } else if (body.text) {
          rawText = String(body.text);
        } else if (body.base64) {
          rawText = Buffer.from(String(body.base64).replace(/^data:[^;]+;base64,/, ''), 'base64').toString('utf8');
        } else if (body.filePath) {
          rawText = fs.readFileSync(path.resolve(body.filePath), 'utf8');
        } else {
          return sendJson(res, 400, { ok: false, error: '请提供 DXF / SVG / DWG 文件内容' });
        }

        return sendJson(res, 200, storeSession(filename, rawText, ext === '.dwg' ? '.dxf' : ext));
      }

      // 2. Load built-in sample landscape CAD DXF for instant testing
      if (pathname === '/api/cad/sample' && req.method === 'POST') {
        const sampleText = buildSampleLandscapeDxf();
        return sendJson(res, 200, storeSession('示范区景观总图_样板.dxf', sampleText, '.dxf'));
      }

      // 3. Preview transformed overlay for a target mode (elevation / fire / boundary / green)
      if (pathname === '/api/cad/preview' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req, 2 * 1024 * 1024)).toString('utf8') || '{}');
        const sess = sessions.get(body.sessionId);
        if (!sess) return sendJson(res, 410, { ok: false, error: 'CAD 会话已过期，请重新导入图纸' });
        const generated = generateCadAnalysisData(sess.parsed, {
          mode: body.mode || 'elevation',
          selectedLayers: Array.isArray(body.selectedLayers) ? body.selectedLayers : [],
          anchors: Array.isArray(body.anchors) ? body.anchors : [],
          adjust: body.adjust || {},
          maxElevations: Number(body.maxElevations || 32),
          minElevationDistPct: Number(body.minElevationDistPct || 4.2),
        });
        return sendJson(res, 200, { ok: true, ...generated });
      }

      // 4. Commit CAD overlay(s) into deck (saves CAD source + SVG into links/ + binds to masterplanVersions + snapshot!)
      if (pathname === '/api/cad/commit' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString('utf8') || '{}');
        const sess = sessions.get(body.sessionId);
        if (!sess) return sendJson(res, 410, { ok: false, error: 'CAD 会话已过期，请重新导入图纸' });

        const modes = Array.isArray(body.modes) && body.modes.length ? body.modes : [body.mode || 'elevation'];
        const anchors = Array.isArray(body.anchors) ? body.anchors : [];
        const adjust = body.adjust || {};
        const layerMap = body.layerMap || {};

        const deck = readDeckSafe();
        const linksDir = ensureLinksDir(deckDir);

        // Save CAD source copy inside links/ so version history is 100% portable
        const safeCadBase = path.basename(sess.filename, path.extname(sess.filename))
          .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, '_').slice(0, 48) || 'cad_plan';
        const cadRel = `links/cad_src_${safeCadBase}${sess.ext}`;
        fs.writeFileSync(path.join(deckDir, cadRel), sess.rawText, 'utf8');
        const cadHash = sha256(Buffer.from(sess.rawText, 'utf8')).slice(0, 10);

        const committed = [];
        for (const mode of modes) {
          const gen = generateCadAnalysisData(sess.parsed, {
            mode,
            selectedLayers: Array.isArray(layerMap[mode]) ? layerMap[mode] : (Array.isArray(body.selectedLayers) ? body.selectedLayers : []),
            anchors,
            adjust,
            maxElevations: Number(body.maxElevations || 32),
            minElevationDistPct: Number(body.minElevationDistPct || 4.2),
          });
          // Save standalone SVG vector file into links/
          const svgFile = `cad_${mode}_${cadHash}.svg`;
          const svgRel = `links/${svgFile}`;
          fs.writeFileSync(path.join(linksDir, svgFile), gen.svgMarkup, 'utf8');

          // Find existing T09 slide of this mode OR create new T09 slide right after the masterplan slide
          let slide = null;
          if (body.targetSlideId && modes.length === 1) {
            slide = deck.slides.find((s) => s.id === body.targetSlideId && s.type === 'T09');
          }
          if (!slide && body.reuseExistingMode !== false) {
            slide = deck.slides.find((s) => s.type === 'T09' && s.data?.mode === mode);
          }
          if (!slide) {
            const planIdx = deck.slides.findIndex((s) => s.type === 'T09');
            slide = {
              id: uid('s'),
              type: 'T09',
              data: {
                mode,
                titleZh: gen.titleZh,
                titleEn: gen.titleEn,
                legendTitle: '丨图例说明',
                useGlobalPlan: true,
                planImg: deck.global?.masterplanImg || '',
                dimPlan: true,
                cartouchePos: 'br',
                legendLines: [],
                vectors: [],
              },
            };
            const insertAt = planIdx >= 0 ? planIdx + 1 : deck.slides.length;
            deck.slides.splice(insertAt, 0, slide);
          }

          slide.data ||= {};
          slide.data.mode = mode;
          slide.data.titleZh ||= gen.titleZh;
          slide.data.titleEn ||= gen.titleEn;
          slide.data.dimPlan = true;
          slide.data.useGlobalPlan = true;
          slide.data.legendLines = gen.legendLines;
          slide.data.vectors = gen.vectors;
          slide.data.cadOverlay = {
            sourceCad: cadRel,
            sourceName: sess.filename,
            svgSrc: svgRel,
            mode,
            method: gen.method,
            matrix: gen.matrix,
            anchors,
            adjust,
            vectorCount: gen.vectors.length,
            updatedAt: new Date().toISOString(),
          };
          committed.push({
            slideId: slide.id,
            slideIndex: deck.slides.indexOf(slide),
            mode,
            titleZh: slide.data.titleZh,
            svgSrc: svgRel,
            vectorCount: gen.vectors.length,
          });
        }
        // Recompute final slideIndex after all splices so navigation lands on the exact slide
        for (const c of committed) {
          c.slideIndex = deck.slides.findIndex((s) => s.id === c.slideId);
        }

        // Unify CAD + Masterplan Version Lineage in deck.global.masterplanVersions
        deck.global ||= {};
        const mpSrc = deck.global.masterplanImg || '';
        let mpHash = '';
        if (mpSrc) {
          const mpAbs = path.join(deckDir, mpSrc);
          if (fs.existsSync(mpAbs)) mpHash = sha256(fs.readFileSync(mpAbs)).slice(0, 10);
        }
        deck.global.cadLink = {
          sourceCad: cadRel,
          sourceName: sess.filename,
          cadHash,
          masterplanSrc: mpSrc,
          masterplanHash: mpHash,
          anchors,
          adjust,
          updatedAt: new Date().toISOString(),
        };
        deck.global.masterplanVersions ||= [];
        const versionTag = `MP-V${deck.global.masterplanVersions.length + 1}`;
        const snapshot = saveSnapshot?.(deck, `彩平 × CAD 联动 (${versionTag} · ${committed.map((c) => c.titleZh).join('+')})`, 'manual');
        deck.global.masterplanVersions.unshift({
          id: uid('mpv'),
          versionTag,
          createdAt: new Date().toISOString(),
          masterplanSrc: mpSrc,
          masterplanHash: mpHash,
          cadSrc: cadRel,
          cadName: sess.filename,
          cadHash,
          anchors,
          adjust,
          overlays: committed,
          snapshotId: snapshot?.id || '',
        });
        deck.global.masterplanVersions = deck.global.masterplanVersions.slice(0, 30);

        writeDeckAtomic(deckDir, deck);
        syncManifest(deckDir, deck);
        return sendJson(res, 200, { ok: true, versionTag, committed, deck, snapshot });
      }

      // 5. List unified masterplan × CAD version timeline
      if (pathname === '/api/cad/versions' && req.method === 'GET') {
        const deck = readDeckSafe();
        return sendJson(res, 200, {
          ok: true,
          cadLink: deck.global?.cadLink || null,
          masterplanImg: deck.global?.masterplanImg || '',
          versions: deck.global?.masterplanVersions || [],
          dwgConverter: detectDwgConverter()?.name || null,
        });
      }

      return sendJson(res, 404, { ok: false, error: '未知 CAD 接口' });
    } catch (err) {
      return sendJson(res, err.status || 400, { ok: false, error: err.message, code: err.code || '' });
    }
  };
}
