/* ==========================================================================
   T09 / T16 总图真实比例尺测距、面积与步行服务半径圆计算引擎 (server/plan-scale.mjs)
   - 与前端 studio/src/plan-scale.js 共用同一数学定义，确保画布与原生 PPTX 导出 1:1 一致
   - T09 彩平区占 1920×1080 画布的右侧 70%（width = 1344px, height = 1080px），
     points 坐标为 0..100 百分比空间，因此 X 与 Y 方向每 1% 对应的真实米数按 1344:1080 严格换算
   ========================================================================== */

export const T09_PLAN_WIDTH_PX = 1355;
export const T09_PLAN_HEIGHT_PX = 1080;
export const T09_PLAN_ASPECT = T09_PLAN_WIDTH_PX / T09_PLAN_HEIGHT_PX;

export function calibratePlanScale({ p1, p2, meters }) {
  const distM = Number(meters);
  if (!Number.isFinite(distM) || distM <= 0 || distM > 50000) {
    throw new Error('请输入有效的真实基准长度（米，0 < L ≤ 50000）');
  }
  const dxPx = ((Number(p2[0]) - Number(p1[0])) / 100) * T09_PLAN_WIDTH_PX;
  const dyPx = ((Number(p2[1]) - Number(p1[1])) / 100) * T09_PLAN_HEIGHT_PX;
  const distPx = Math.hypot(dxPx, dyPx);
  if (distPx < 5) throw new Error('标定两点距离过近，请在总图上拉出更清晰的基准线段');

  const metersPerPx = distM / distPx;
  return {
    metersPerPx: Number(metersPerPx.toFixed(6)),
    metersPerPctX: Number((metersPerPx * (T09_PLAN_WIDTH_PX / 100)).toFixed(4)),
    metersPerPctY: Number((metersPerPx * (T09_PLAN_HEIGHT_PX / 100)).toFixed(4)),
    refP1: [Number(Number(p1[0]).toFixed(2)), Number(Number(p1[1]).toFixed(2))],
    refP2: [Number(Number(p2[0]).toFixed(2)), Number(Number(p2[1]).toFixed(2))],
    refMeters: distM,
    calibratedAt: new Date().toISOString(),
  };
}

export function measureT09Vector(vector, planScale) {
  if (!vector || !planScale || !planScale.metersPerPctX || !planScale.metersPerPctY) return null;
  const mx = Number(planScale.metersPerPctX);
  const my = Number(planScale.metersPerPctY);
  const pts = vector.points || [];

  if (vector.kind === 'radius' || vector.radiusMeters) {
    const rM = Number(vector.radiusMeters || 100);
    const area = Math.PI * rM * rM;
    const walkMin = rM / 75; // 常规步行 75m/min (4.5km/h)
    return {
      kind: 'radius',
      radiusMeters: rM,
      areaSqm: Math.round(area),
      walkMinutes: Number(walkMin.toFixed(1)),
      summary: `R=${rM}m · 步行约 ${walkMin.toFixed(1)} 分钟 · 覆盖 ${Math.round(area).toLocaleString('en-US')}㎡`,
    };
  }

  if (pts.length < 2) return null;

  // Polyline path length
  let totalM = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = (pts[i][0] - pts[i - 1][0]) * mx;
    const dy = (pts[i][1] - pts[i - 1][1]) * my;
    totalM += Math.hypot(dx, dy);
  }
  const walkMin = totalM / 75;

  // Polygon area (shoelace formula in meter space)
  let areaSqm = 0;
  if (pts.length >= 3) {
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      sum += (x1 * mx) * (y2 * my) - (x2 * mx) * (y1 * my);
    }
    areaSqm = Math.abs(sum) / 2;
  }

  return {
    lengthMeters: Math.round(totalM),
    walkMinutes: Number(walkMin.toFixed(1)),
    areaSqm: Math.round(areaSqm),
    lengthSummary: `${Math.round(totalM)}m · 步行约 ${walkMin.toFixed(1)} 分钟`,
    areaSummary: `${Math.round(areaSqm).toLocaleString('en-US')}㎡`,
  };
}

export function buildServiceRadiusVector({ cx = 50, cy = 50, radiusMeters = 100, planScale, color = '#0A84FF', legendId = '' }) {
  if (!planScale || !planScale.metersPerPctX || !planScale.metersPerPctY) {
    throw new Error('请先在总图上完成两点比例尺标定，再添加真实比例步行半径圆');
  }
  const rM = Math.max(5, Math.min(5000, Number(radiusMeters) || 100));
  const rxPct = Number((rM / planScale.metersPerPctX).toFixed(3));
  const ryPct = Number((rM / planScale.metersPerPctY).toFixed(3));
  const walkMin = (rM / 75).toFixed(1);
  return {
    id: `rad_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    kind: 'radius',
    legendId,
    points: [[Number(cx), Number(cy)]],
    radiusMeters: rM,
    rxPct,
    ryPct,
    color,
    width: 3,
    dash: 'dash',
    fillAlpha: 0.10,
    label: `R=${rM}m · ${walkMin}min`,
  };
}
