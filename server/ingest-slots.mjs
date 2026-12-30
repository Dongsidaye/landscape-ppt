// Only enumerate positions actually drawn by renderSlideModel. The setter and
// recommendation use the same descriptor, never a path supplied by a client.
export function slideSlots(slide, global = {}) {
  if (slide.hidden) return [];
  const d = slide.data || {};
  const slots = [];
  function add(field, label, categories, aspect, options = {}) {
    const { target = d, key = field, itemIndex = null, fallback, priority = 1, optional = false } = options;
    if (!target || typeof target !== 'object') return;
    const currentSrc = typeof options.currentSrc === 'string'
      ? options.currentSrc
      : String(target[key] || fallback || '');
    slots.push({
      field, label, itemIndex, acceptedCategories: categories, targetAspect: Number(aspect.toFixed(2)),
      priority, optional, hasCurrentImage: Boolean(currentSrc), currentSrc,
      set(src) {
        slide.data = d;
        target[key] = src;
        if (field === 'planImg' && slide.type === 'T09') d.useGlobalPlan = false;
        if (field === 'minimapImg') d.useGlobalMinimap = false;
        if (field === 'tableImg') d.rightMode = 'table-image';
      },
    });
  }
  const series = (key, limit, label, categories, aspect, priority = 1, prop = 'img') => {
    (d[key] || []).slice(0, limit).forEach((target, i) => {
      add(`${key}[].${prop}`, `${label} ${i + 1}`, categories, typeof aspect === 'number' ? aspect : aspect(i),
        { target, key: prop, itemIndex: i, priority });
    });
  };
  switch (slide.type) {
    case 'T01': case 'T02': case 'T03': case 'T04': case 'T13': {
      const fallback = slide.type === 'T01' ? global.backdropCover : slide.type === 'T13' ? global.backdropEnding : global.backdropDivider;
      add('bg', '页面背景', ['mood', 'aerial', 'rendering'], 16 / 9, { fallback, priority: 4 });
      break;
    }
    case 'T05B':
      series('cards', 6, '修改前', ['rendering', 'diagram'], 1.23, 4, 'before');
      series('cards', 6, '调整后', ['rendering', 'diagram'], 1.23, 4, 'after');
      break;
    case 'T06':
      for (const side of ['left', 'right']) {
        if (d[side]) add(`${side}.img`, side === 'left' ? '原方案' : '调整方案', ['rendering', 'diagram'],
          d.orientation === 'vertical' ? 4.87 : 1.5, { target: d[side], key: 'img', priority: 3 });
      }
      break;
    case 'T07A': add('bg', '意境海报', ['mood'], 1); break;
    case 'T07B': series('cards', 4, '元素意向', ['mood'], 1); break;
    case 'T08': series('gallery', 6, '客群意向', ['mood'], i => i < 3 ? 0.62 : 1.22, 2); break;
    case 'T09': {
      const plan = !d.mode || d.mode === 'plan';
      add('planImg', plan ? '景观总平面图' : '景观分析图', [plan ? 'master_plan' : 'diagram'], 1.26,
        { currentSrc: d.useGlobalPlan !== false && global.masterplanImg || d.planImg, priority: 0 });
      break;
    }
    case 'T10':
      add('heroImg', '鸟瞰或人视效果图', ['rendering', 'aerial'], 16 / 9, { priority: 0 });
      add('minimapImg', '视角定位图', ['master_plan'], 1.46, { currentSrc: d.useGlobalMinimap !== false && global.masterplanImg || d.minimapImg, priority: 3 });
      break;
    case 'T11A': {
      const n = Math.max(1, Math.min(8, d.count || d.items?.length || 5));
      const ratios = { 1: [1.9], 2: [1.11], 3: [1.27, 1.92, 1.92], 4: [2.25], 5: [1.42, 1.99, 0.79, 1.03, 1.43], 6: [1.49], 7: [1.21, 1.21, 1.21, 1.21, 1.38, 1.38, 1.38], 8: [1.11] };
      series('items', n, '铺装或部品', ['material'], i => ratios[n]?.[i] ?? ratios[n]?.[0] ?? 1);
      break;
    }
    case 'T11B':
      (d.rows || []).slice(0, 3).forEach((row, r) => (row?.items || []).forEach((target, c, items) => {
        const ratio = (74.9 - 0.45 * (items.length - 1)) / items.length / 24 * 16 / 9;
        add('rows[].items[].img', `${row.cat || '苗木'} ${c + 1}`, ['plant'], ratio, { target, key: 'img', itemIndex: [r, c] });
      }));
      break;
    case 'T14':
      add('mapImg', '区位图', ['diagram', 'master_plan'], 1.44, { fallback: global.masterplanImg });
      add('tableImg', '区位指标截图', ['table_img'], 1.47, { optional: d.rightMode !== 'table-image' });
      break;
    case 'T15': {
      const count = Math.max(3, Math.min(5, d.count || d.pillars?.length || 4));
      series('pillars', count, '策略配图', ['mood', 'rendering'], 2.96 / count, 2);
      break;
    }
    case 'T16':
      add('planImg', '节点放大平面图', ['master_plan', 'diagram'], 1.66, { fallback: global.masterplanImg });
      series('details', 2, '节点细节', ['rendering', 'material'], 2.13, 2);
      break;
  }
  return slots;
}

export function buildRecommendations(items, deck) {
  const candidates = items.filter(item => item.kind === 'image' && !item.readError && !item.projectSrc && item.category !== 'unknown');
  const slots = (deck.slides || []).flatMap((slide, slideIndex) => slideSlots(slide, deck.global).map(({ set, ...slot }) => ({
    ...slot, slideIndex, slideId: slide.id || '', slideType: slide.type, mode: slide.data?.mode || '',
    id: `${slideIndex}:${slot.field}:${slot.itemIndex ?? ''}`,
  })));
  // Reserve specialized slots before general backgrounds, then prefer empty positions.
  for (const slot of [...slots].sort((a, b) => a.priority - b.priority || Number(a.hasCurrentImage) - Number(b.hasCurrentImage))) {
    let best = -1, score = -Infinity;
    candidates.forEach((item, i) => {
      if (!slot.acceptedCategories.includes(item.category)) return;
      const fit = item.confidence - Math.abs(Math.log(item.aspect / slot.targetAspect)) * 0.1 - (item.lowResolution ? 0.08 : 0);
      if (fit > score) { best = i; score = fit; }
    });
    const image = best >= 0 ? candidates.splice(best, 1)[0] : null;
    Object.assign(slot, {
      category: image?.category || slot.acceptedCategories[0], sourceId: image?.id || null,
      sourceRelPath: image?.sourceRelPath || null, confidence: image?.confidence || 0,
      status: image ? 'suggested' : slot.hasCurrentImage ? 'existing' : slot.optional ? 'optional' : 'missing',
    });
  }
  return slots;
}

export function buildWarnings(items, slots) {
  const warnings = [];
  const images = new Map();
  for (const item of items) {
    if (item.kind !== 'image') continue;
    images.set(item.id, item);
    const warn = (code, message) => warnings.push({ code, sourceId: item.id, path: item.sourceRelPath, message });
    if (item.readError) warn('image-read-failed', item.readError);
    if (item.lowResolution) warn('low-resolution', `${item.name} 分辨率 ${item.width}×${item.height}，可能影响输出清晰度`);
    if (item.classificationSource === 'pending-vision') warn('needs-vision', `${item.name} 建议视觉识别`);
    if (item.classificationSource === 'vision' && (item.confidence < 0.65 || item.category === 'unknown')) warn('needs-review', `${item.name} 请人工确认分类`);
  }
  for (const { id, slideIndex, slideId, field, itemIndex, label, status, sourceId, targetAspect } of slots) {
    const target = { slotId: id, slideIndex, slideId, field, itemIndex };
    if (status === 'missing') warnings.push({ ...target, code: 'missing-slot', message: `${label} 缺少图片` });
    const item = images.get(sourceId);
    if (item?.aspect && Math.abs(Math.log(item.aspect / targetAspect)) > 0.35) {
      warnings.push({ ...target, code: 'aspect-mismatch', sourceId, aspect: item.aspect, targetAspect,
        message: `${item.name} 画幅比例 ${item.aspect}，与${label}的 ${targetAspect} 差异较大，请确认裁切` });
    }
  }
  return warnings;
}
