// T09 底图原生画框为 1355 × 1080。T16 由画布传入实测尺寸。
export { measureT09Vector } from '../studio/src/deck-model.mjs';
export const T09_PLAN_WIDTH_PX = 1355;
export const T09_PLAN_HEIGHT_PX = 1080;
export const T09_PLAN_ASPECT = T09_PLAN_WIDTH_PX / T09_PLAN_HEIGHT_PX;

export function calibratePlanScale({ p1, p2, meters, width = T09_PLAN_WIDTH_PX, height = T09_PLAN_HEIGHT_PX }) {
  if (![width,height].every(n=>Number.isFinite(n) && n>0 && n<=10000) ||
      ![p1,p2].every(p=>Array.isArray(p) && p.length===2 && p.every(n=>Number.isFinite(n) && n>=0 && n<=100))) {
    throw new Error('标定点或画框无效');
  }
  const distM = Number(meters);
  if (!Number.isFinite(distM) || distM < 0.01 || distM > 50000) {
    throw new Error('请输入有效的真实基准长度（米，0.01 ≤ L ≤ 50000）');
  }
  const dxPx = ((Number(p2[0]) - Number(p1[0])) / 100) * width;
  const dyPx = ((Number(p2[1]) - Number(p1[1])) / 100) * height;
  const distPx = Math.hypot(dxPx, dyPx);
  if (distPx < 5) throw new Error('标定两点距离过近，请在总图上拉出更清晰的基准线段');

  const metersPerPx = distM / distPx;
  return {
    metersPerPx: Number(metersPerPx.toFixed(6)),
    metersPerPctX: Number((metersPerPx * (width / 100)).toFixed(9)),
    metersPerPctY: Number((metersPerPx * (height / 100)).toFixed(9)),
    refP1: [Number(Number(p1[0]).toFixed(2)), Number(Number(p1[1]).toFixed(2))],
    refP2: [Number(Number(p2[0]).toFixed(2)), Number(Number(p2[1]).toFixed(2))],
    refMeters: distM,
    calibratedAt: new Date().toISOString(),
  };
}

export function buildServiceRadiusVector({ cx = 50, cy = 50, radiusMeters = 100, planScale, color = '#0A84FF', legendId = '' }) {
  if (!planScale || ![planScale.metersPerPctX,planScale.metersPerPctY].every(n=>Number.isFinite(n) && n>0)) {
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
