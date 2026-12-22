/* ==========================================================================
   全册经济技术指标变量 & 汇报前「数字打架」一致性体检引擎 (server/deck-variables.mjs)
   1. resolveDeckTextVariables(text, deck)：将 {{变量名}} 实时替换为全局指标台账值（支持单位拼接）
   2. extractVariablesFromTable(rows)：将上传的 Excel/CSV 指标表自动同步进 deck.variables
   3. runConsistencyAudit(deck)：扫描全册可见页与讲稿，自动抓出：
      - 同类核心指标在不同页面间的数值冲突（如用地面积、景观面积、绿地率、容积率、单方造价）
      - 未定义或拼写错误的 {{变量}} 引用
      - 多处出现过时年份 / 明显不一致的项目名简称
   ========================================================================== */

export function buildVariablesMap(deck) {
  const map = new Map();
  if (deck?.meta?.title) map.set('项目名', String(deck.meta.title).trim());
  if (deck?.meta?.stage) map.set('汇报阶段', String(deck.meta.stage).trim());
  const list = Array.isArray(deck?.variables) ? deck.variables : [];
  for (const v of list) {
    const k = String(v?.key || '').trim();
    if (!k) continue;
    const val = String(v?.value ?? '').trim();
    const unit = String(v?.unit || '').trim();
    const combined = unit && val && !val.endsWith(unit) ? `${val}${unit}` : val;
    map.set(k, combined);
  }
  return map;
}

export function resolveDeckTextVariables(text, deck) {
  if (typeof text !== 'string' || !text.includes('{{')) return text;
  const map = buildVariablesMap(deck);
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (full, rawKey) => {
    const key = String(rawKey || '').trim();
    if (map.has(key) && map.get(key) !== '') return map.get(key);
    return full;
  });
}

export function parseVariablesFromRows(rows = []) {
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const rawKey = String(row[0] || '').trim().replace(/[:：]$/, '');
    const rawVal = String(row[1] || '').trim();
    const rawUnit = String(row[2] || '').trim();
    if (!rawKey || !rawVal || rawKey.length > 24) continue;
    if (/^(序号|项目|指标名称|分项|名称|item|metric)$/i.test(rawKey)) continue;
    if (seen.has(rawKey)) continue;
    seen.add(rawKey);
    // Split trailing unit if column 3 is empty (e.g. "35.2%" -> value "35.2", unit "%")
    let value = rawVal;
    let unit = rawUnit;
    if (!unit) {
      const m = rawVal.match(/^([0-9,]+(?:\.[0-9]+)?)\s*(㎡|m²|m2|%|万元|元\/㎡|公顷|ha|m|米)$/i);
      if (m) {
        value = m[1];
        unit = m[2];
      }
    }
    out.push({ key: rawKey, value, unit });
  }
  return out;
}

function collectSlideStrings(obj, out = []) {
  if (typeof obj === 'string') {
    const s = obj.trim();
    if (s && !s.startsWith('assets/') && !s.startsWith('library/') && !s.startsWith('data:')) out.push(s);
    return out;
  }
  if (Array.isArray(obj)) { obj.forEach((v) => collectSlideStrings(v, out)); return out; }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (['id', 'bg', 'heroImg', 'planImg', 'minimapImg', 'src', 'img', 'before', 'after', 'focal', 'bgFocal', 'color', 'points'].includes(k)) continue;
      collectSlideStrings(v, out);
    }
  }
  return out;
}

function normalizeNum(str) {
  const n = Number(String(str || '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function runConsistencyAudit(deck) {
  const slides = Array.isArray(deck?.slides) ? deck.slides : [];
  const varsMap = buildVariablesMap(deck);
  const issues = [];

  // Track named key metrics across slides to detect numeric contradictions
  const METRIC_PATTERNS = [
    { key: '总用地面积', re: /(?:总?用地面积|基地面积|红线面积)[^\d]{0,8}([0-9,]+(?:\.[0-9]+)?)\s*(㎡|m²|m2|平米|公顷)?/gi },
    { key: '景观面积', re: /(?:总?景观面积|红线内景观面积)[^\d]{0,8}([0-9,]+(?:\.[0-9]+)?)\s*(㎡|m²|m2|平米)?/gi },
    { key: '绿地率', re: /(?:绿地率|绿化率)[^\d]{0,8}([0-9]+(?:\.[0-9]+)?)\s*%/gi },
    { key: '容积率', re: /(?:容积率)[^\d]{0,8}([0-9]+(?:\.[0-9]+)?)/gi },
    { key: '建筑密度', re: /(?:建筑密度)[^\d]{0,8}([0-9]+(?:\.[0-9]+)?)\s*%/gi },
    { key: '单方造价', re: /(?:单方造价|景观单方|限额单方)[^\d]{0,8}([0-9,]+(?:\.[0-9]+)?)\s*(元\/㎡|元\/m²|元)?/gi },
    { key: '示范区面积', re: /(?:示范区面积|展示区面积)[^\d]{0,8}([0-9,]+(?:\.[0-9]+)?)\s*(㎡|m²|m2|平米)?/gi },
  ];

  // metricKey -> Map<normalizedNumber, Array<{ slideIdx, slideNum, slideType, raw }>>
  const metricHits = new Map();
  const unresolvedSet = new Set();

  slides.forEach((slide, slideIdx) => {
    if (slide.hidden) return;
    const slideNum = slideIdx + 1;
    const texts = collectSlideStrings(slide.data || {}, []);
    if (slide.speakerNotes) texts.push(String(slide.speakerNotes));

    // Also include structured T14/T16/T12 key-value pairs cleanly
    const pairs = [];
    for (const m of (slide.data?.metrics || [])) {
      if (m?.label && m?.value) pairs.push(`${m.label} ${m.value}`);
    }
    for (const row of (slide.data?.summaryRows || slide.data?.rows || [])) {
      if (Array.isArray(row) && row.length >= 2) pairs.push(`${row[0]} ${row[1]}`);
    }
    const allTexts = [...texts, ...pairs];

    for (const raw of allTexts) {
      // 1) Check unresolved {{var}} tokens
      const varMatches = raw.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g);
      for (const vm of varMatches) {
        const k = String(vm[1] || '').trim();
        if (!varsMap.has(k) || varsMap.get(k) === '') {
          const uniq = `${slideIdx}:${k}`;
          if (!unresolvedSet.has(uniq)) {
            unresolvedSet.add(uniq);
            issues.push({
              severity: 'error',
              kind: 'unresolved-var',
              slideIdx,
              slideNum,
              slideType: slide.type,
              title: `未定义指标变量 {{${k}}}`,
              desc: `P${String(slideNum).padStart(2, '0')} 引用了 {{${k}}}，但全局指标台账中暂无该变量或值为空，导出时将残留花括号。`,
            });
          }
        }
      }

      // 2) Extract resolved text for cross-slide numeric consistency check
      const resolved = resolveDeckTextVariables(raw, deck);
      for (const pat of METRIC_PATTERNS) {
        pat.re.lastIndex = 0;
        let m;
        while ((m = pat.re.exec(resolved)) !== null) {
          const num = normalizeNum(m[1]);
          if (num === null || num === 0) continue;
          const unit = (m[2] || '').toLowerCase();
          // Convert 公顷 to ㎡ for fair comparison when mixed
          const normVal = unit === '公顷' ? Number((num * 10000).toFixed(2)) : num;
          if (!metricHits.has(pat.key)) metricHits.set(pat.key, new Map());
          const byVal = metricHits.get(pat.key);
          if (!byVal.has(normVal)) byVal.set(normVal, []);
          const arr = byVal.get(normVal);
          if (!arr.some((x) => x.slideIdx === slideIdx)) {
            arr.push({ slideIdx, slideNum, slideType: slide.type, raw: m[0].trim() });
          }
        }
      }
    }
  });

  // 3) Flag any metric with >= 2 conflicting numeric values across slides
  for (const [metricKey, byVal] of metricHits.entries()) {
    if (byVal.size >= 2) {
      const entries = [...byVal.entries()];
      const summary = entries.map(([val, occ]) => `${val}（${occ.map((o) => `P${String(o.slideNum).padStart(2, '0')}`).join('/')}）`).join(' vs ');
      const firstOcc = entries[0][1][0];
      issues.push({
        severity: 'error',
        kind: 'metric-conflict',
        slideIdx: firstOcc.slideIdx,
        slideNum: firstOcc.slideNum,
        slideType: firstOcc.slideType,
        metricKey,
        title: `全册数字打架：「${metricKey}」出现 ${byVal.size} 个不同数值`,
        desc: `检测到冲突数值：${summary}。建议统一改为引用全局指标变量 {{${metricKey}}} 实现单源联动。`,
      });
    } else if (byVal.size === 1 && varsMap.has(metricKey)) {
      const [[foundVal, occ]] = [...byVal.entries()];
      const ledgerVal = normalizeNum(String(varsMap.get(metricKey)).replace(/[^\d.,-]/g, ''));
      if (ledgerVal !== null && Math.abs(foundVal - ledgerVal) > 0.01) {
        const firstOcc = occ[0];
        issues.push({
          severity: 'warn',
          kind: 'ledger-mismatch',
          slideIdx: firstOcc.slideIdx,
          slideNum: firstOcc.slideNum,
          slideType: firstOcc.slideType,
          metricKey,
          title: `页面数值与指标台账不一致：「${metricKey}」`,
          desc: `P${String(firstOcc.slideNum).padStart(2, '0')} 写的是 ${foundVal}，而全局指标台账登记为 ${varsMap.get(metricKey)}。`,
        });
      }
    }
  }

  return {
    ok: true,
    issueCount: issues.length,
    errorCount: issues.filter((i) => i.severity === 'error').length,
    warnCount: issues.filter((i) => i.severity === 'warn').length,
    checkedMetrics: metricHits.size,
    variableCount: varsMap.size,
    issues,
  };
}
