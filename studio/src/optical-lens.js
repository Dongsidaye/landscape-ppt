/* ==========================================================================
   WebGPU (WGSL) + WebGL2 (GLSL) Hybrid Real-Time Liquid Glass Optical Engine v4
   (studio/src/optical-lens.js)
   融合微信文章 @glass-sdk/liquid-glass (Glass-HQ/liquid-glass) 的真实 GPU 着色器管线
   与本体系的零依赖、轻盈薄晶、双模式与背景遮罩全栏同步特性：
   1. 优先启用原生 WebGPU (WGSL) 实时像素着色器（支持 Chrome 113+ / Edge 113+ / Safari 18+），
      无 WebGPU 时自动无缝降级为同源数学方程的 WebGL2 (GLSL ES 3.0)，全平台零依赖运行！
   2. 单画布实例化全视口 GPU 渲染（零 DOM 壁纸克隆、零 SVG 8-bit 量化锯齿、零黑角伪影）：
      - 精确解析圆角矩形有符号距离场 (Analytical Rounded-Box SDF)
      - 3D 平凸弯月面法线场 + 真实斯涅尔折射光路 (Snell's Law, IOR = 1.52)
      - 柯西三通道波长色散 (Cauchy RGB Chromatic Dispersion)
      - Schlick 菲涅尔掠射边缘反光 (F0 + (1-F0)*(1-N·V)^5)
      - 鼠标响应动态 Blinn-Phong 镜面边缘流光 + 中心 9-Tap 渐进光学柔焦
      - 精确匹配 CSS `background-size: cover` UV 映射，玻璃内外接缝 0px 错位
      - 实时同步背景柔化遮罩 (veil)、玻璃通透度 (clarity)、昼夜模式与材质厚度预设 (thin/regular/thick)
   3. 置顶浮层（下拉菜单、导出菜单、壁纸面板、AI 抽屉、模态窗）自动挂载同步光学高光环与高斯散射层。
   ========================================================================== */

const MAX_PANES = 16;

// 材质预设（默认极致轻盈 1.2mm 薄晶玻璃：聚焦纯净斯涅尔折射，杜绝厚重白雾反光边）
export const GLASS_MATERIALS = {
  thin:    { label: '轻盈薄晶', bevel: 8.0,  refract: 14.0, dispersion: 0.22, blur: 1.4, fresnel: 0.16, spec: 0.10 },
  regular: { label: '标准液态', bevel: 13.0, refract: 22.0, dispersion: 0.34, blur: 2.0, fresnel: 0.24, spec: 0.14 },
  thick:   { label: '厚晶透镜', bevel: 20.0, refract: 34.0, dispersion: 0.48, blur: 2.6, fresnel: 0.34, spec: 0.20 },
};

// 全视口 GPU 统一渲染的底层悬浮玻璃表面（位于舞台外围，不遮盖幻灯片）
const GPU_PANE_SELECTORS = [
  '.qa-capsule',
  '.thumb-sidebar',
  '.inspector-panel',
];

// 覆盖在幻灯片/侧栏之上的高阶悬浮面板与底栏胶囊（全站 100% 统一为 2x Retina 凸弯月面折射 + RGB 边缘色散 + 智能底色明度反色纯液态玻璃）
const OVERLAY_PANE_SELECTORS = [
  '#folderMappingModal .modal-box', '#linksManagerModal .modal-box', '#assetLibraryModal .modal-box', '#cadImportModal .modal-box', '#revisionHubModal .modal-box', '#deckConflictModal .modal-box', '#projectHubModal .modal-box', '#variablesModal .modal-box', '#aiImgPopover', '#aiImgTaskPill', '#findReplacePopover', '#shapePickerPop', '.lm-live-toast',
  '.ai-dock-bar',
  '.stage-zoom-bar',
  '.slide-meta-bar',
  '.qa-exit-immersive',
  '.ai-drawer',
  '.ai-settings-pop',
  '.export-menu',
  '.bg-picker-pop',
  '.lg-select-menu',
  '.el-float-bar',
  '.ef-pop',
  '.ann-toolbar',
  '.t09-canvas-bar',
  '.qa-toast',
  '.pres-hud',
  '.pres-filmstrip',
  '.modal-box',
];

// ======================== WebGPU WGSL 着色器 ========================
const WGSL_SHADER = /* wgsl */ `
struct SceneUniforms {
  viewport: vec2f,     // CSS px (vw, vh)
  texSize: vec2f,      // natural (tw, th)
  pointer: vec2f,      // normalized (0..1, 0..1)
  veilRgb: vec3f,      // 0..1
  veilAlpha: f32,      // 0..0.95
  scrimRgb: vec3f,     // dark/light glass tint
  scrimScale: f32,     // clarity scale
  bevelPx: f32,
  refractPx: f32,
  dispersion: f32,
  blurPx: f32,
  fresnelAmt: f32,
  specAmt: f32,
  isLight: f32,
  hasTex: f32,
  paneCount: f32,
  pressGlow: f32,
  _pad1: f32,
  _pad2: f32,
};

struct PaneData {
  rect: vec4f,   // x, y, w, h (CSS px)
  params: vec4f, // radius, scrimBase, bevelScale, blurScale
};

@group(0) @binding(0) var<uniform> u: SceneUniforms;
@group(0) @binding(1) var<uniform> panes: array<PaneData, ${MAX_PANES}>;
@group(0) @binding(2) var bgTex: texture_2d<f32>;
@group(0) @binding(3) var bgSamp: sampler;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0)
  );
  var out: VsOut;
  let p = pts[vid];
  out.pos = vec4f(p, 0.0, 1.0);
  out.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn sdRoundedBox(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn screenToCoverUv(sUv: vec2f) -> vec2f {
  let vpAspect = u.viewport.x / max(u.viewport.y, 1.0);
  let txAspect = u.texSize.x / max(u.texSize.y, 1.0);
  var uv = sUv;
  if (vpAspect > txAspect) {
    let sc = txAspect / vpAspect;
    uv.y = (sUv.y - 0.5) * sc + 0.5;
  } else {
    let sc = vpAspect / txAspect;
    uv.x = (sUv.x - 0.5) * sc + 0.5;
  }
  return clamp(uv, vec2f(0.001), vec2f(0.999));
}

fn sampleWorldBase(sUv: vec2f) -> vec3f {
  var col: vec3f;
  if (u.hasTex > 0.5) {
    col = textureSampleLevel(bgTex, bgSamp, screenToCoverUv(sUv), 0.0).rgb;
  } else {
    // 极简模式程序化暖中性建筑渐变（对齐 Apple Starlight 暖白 / 曜石暖黑，零冷蓝灰偏色）
    let d1 = length(sUv - vec2f(0.18, 0.14));
    let d2 = length(sUv - vec2f(0.84, 0.84));
    if (u.isLight > 0.5) {
      col = mix(vec3f(0.976, 0.968, 0.950), vec3f(0.945, 0.930, 0.902), sUv.y);
      col += vec3f(0.025, 0.020, 0.010) * exp(-d1 * d1 * 4.5);
      col += vec3f(0.018, 0.014, 0.008) * exp(-d2 * d2 * 4.5);
    } else {
      col = mix(vec3f(0.102, 0.098, 0.094), vec3f(0.068, 0.066, 0.063), sUv.y);
      col += vec3f(0.060, 0.052, 0.040) * exp(-d1 * d1 * 5.0);
      col += vec3f(0.042, 0.038, 0.032) * exp(-d2 * d2 * 5.0);
    }
  }
  // 同步背景柔化遮罩（保证三栏与中央背景 100% 统一！）
  return mix(col, u.veilRgb, u.veilAlpha);
}

fn sampleSoftWorld(sUv: vec2f, blurPx: f32) -> vec3f {
  let px = vec2f(blurPx) / max(u.viewport, vec2f(1.0));
  var acc = sampleWorldBase(sUv) * 0.24;
  acc += sampleWorldBase(sUv + vec2f( px.x,  0.0)) * 0.115;
  acc += sampleWorldBase(sUv + vec2f(-px.x,  0.0)) * 0.115;
  acc += sampleWorldBase(sUv + vec2f( 0.0,  px.y)) * 0.115;
  acc += sampleWorldBase(sUv + vec2f( 0.0, -px.y)) * 0.115;
  acc += sampleWorldBase(sUv + vec2f( px.x,  px.y) * 0.78) * 0.075;
  acc += sampleWorldBase(sUv + vec2f(-px.x,  px.y) * 0.78) * 0.075;
  acc += sampleWorldBase(sUv + vec2f( px.x, -px.y) * 0.78) * 0.075;
  acc += sampleWorldBase(sUv + vec2f(-px.x, -px.y) * 0.78) * 0.075;
  return acc;
}

@fragment
fn fsMain(in: VsOut) -> @location(0) vec4f {
  let fragPx = in.uv * u.viewport;
  let count = i32(u.paneCount + 0.5);

  var hitIdx: i32 = -1;
  var hitD: f32 = 1e6;
  var hitLocal = vec2f(0.0);
  var hitHalf = vec2f(1.0);
  var hitR: f32 = 1.0;

  for (var i: i32 = 0; i < ${MAX_PANES}; i++) {
    if (i >= count) { break; }
    let r = panes[i].rect;
    let halfSize = r.zw * 0.5;
    let center = r.xy + halfSize;
    let local = fragPx - center;
    let rad = min(panes[i].params.x, min(halfSize.x, halfSize.y));
    let d = sdRoundedBox(local, halfSize, rad);
    if (d < 1.2) {
      hitIdx = i;
      hitD = d;
      hitLocal = local;
      hitHalf = halfSize;
      hitR = rad;
    }
  }

  if (hitIdx < 0) {
    discard;
  }

  // 平滑抗锯齿外边缘 (1px AA)
  let aa = 1.0 - smoothstep(-0.6, 0.75, hitD);
  if (aa <= 0.002) {
    discard;
  }

  let pane = panes[hitIdx];
  let depth = max(0.0, -hitD);
  let bevel = max(6.0, u.bevelPx * pane.params.z);
  let rimT = 1.0 - clamp(depth / bevel, 0.0, 1.0); // 1.0 在最边缘, 0.0 在平坦中心

  // 精确解析 SDF 梯度作为 2D 外法向
  let eps = 0.85;
  let gx = sdRoundedBox(hitLocal + vec2f(eps, 0.0), hitHalf, hitR) - sdRoundedBox(hitLocal - vec2f(eps, 0.0), hitHalf, hitR);
  let gy = sdRoundedBox(hitLocal + vec2f(0.0, eps), hitHalf, hitR) - sdRoundedBox(hitLocal - vec2f(0.0, eps), hitHalf, hitR);
  let gLen = max(length(vec2f(gx, gy)), 0.0001);
  let grad = vec2f(gx, gy) / gLen;

  // Convex Meniscus 3D 法线场（融合 bilalgursen/liquid-glass 指数收束折射带 bendCurve=1.65）
  let dome = pow(rimT, 1.65);
  let slope = pow(rimT, 2.35);
  let n3 = normalize(vec3f(grad * slope * 0.92, max(0.24, 1.0 - slope * 0.66)));
  let viewDir = vec3f(0.0, 0.0, 1.0);

  // 真实 3D 斯涅尔折射光路 (IOR = 1.52)
  let eta = 1.0 / 1.52;
  let refractDir = refract(-viewDir, n3, eta);
  let baseShift = (refractDir.xy * u.refractPx * dome) / max(u.viewport, vec2f(1.0));

  // 边缘保持清晰锐利折射，玻璃中心叠加温和光学微柔焦（Progressive Blur）
  let effBlur = mix(u.blurPx * pane.params.w, 0.42, dome * 0.85);

  // 柯西三通道棱镜色散 (RGB 分离偏移)
  let disp = u.dispersion * dome;
  let colR = sampleSoftWorld(in.uv + baseShift * (1.0 + disp), effBlur).r;
  let colG = sampleSoftWorld(in.uv + baseShift, effBlur).g;
  let colB = sampleSoftWorld(in.uv + baseShift * (1.0 - disp), effBlur).b;
  var glassCol = vec3f(colR, colG, colB);

  // 边缘微饱和光学聚光 (克制自然，仅强化折射通透感)
  let luma = dot(glassCol, vec3f(0.299, 0.587, 0.114));
  glassCol = mix(vec3f(luma), glassCol, 1.0 + 0.16 * dome);

  // 可读性通透蒙层（保持全片均匀清透，无厚白晕边）
  let scrimAlpha = clamp(pane.params.y * u.scrimScale, 0.03, 0.82);
  glassCol = mix(glassCol, u.scrimRgb, scrimAlpha);

  // 极细薄晶边缘菲涅尔（严格收束在最外侧 2~3px，杜绝宽白塑料反光带！）
  let razorEdge = pow(rimT, 6.2);
  let ndotv = max(dot(n3, viewDir), 0.0);
  let fresnel = pow(1.0 - ndotv, 5.0) * razorEdge;

  // 极克制的动态镜面微光（仅贴合最外缘微闪）
  let ptrBias = (u.pointer - vec2f(0.5)) * 0.46;
  let light1 = normalize(vec3f(-0.62 + ptrBias.x, -0.68 + ptrBias.y, 0.72));
  let half1 = normalize(light1 + viewDir);
  let spec1 = pow(max(dot(n3, half1), 0.0), 46.0) * razorEdge;

  // 微弱棱镜色散细丝 + 对侧暖色光学焦散弧 (Warm Caustic from bilalgursen/liquid-glass)
  let dirDiag = dot(grad, normalize(vec2f(-0.707, -0.707)));
  let prismBand = razorEdge * fresnel * u.dispersion;
  let prismTint = mix(vec3f(1.0, 0.88, 0.80), vec3f(0.80, 0.94, 1.0), clamp(dirDiag * 0.5 + 0.5, 0.0, 1.0));
  glassCol += prismTint * prismBand * select(0.20, 0.11, u.isLight > 0.5);
  let causticArc = pow(max(-dirDiag, 0.0), 2.2) * pow(rimT, 3.6);
  glassCol += vec3f(1.0, 0.93, 0.82) * causticArc * select(0.08, 0.05, u.isLight > 0.5);

  // 色彩保留型按压透光 (Luminance-Preserving Press Glow: L' = L^(1/(1+amt)))
  if (u.pressGlow > 0.005) {
    let ptrPx = u.pointer * u.viewport;
    let dPtr = length(fragPx - ptrPx);
    let gFalloff = exp(-(dPtr * dPtr) / (155.0 * 155.0)) * u.pressGlow;
    if (gFalloff > 0.002) {
      let invGamma = 1.0 / (1.0 + gFalloff * select(0.45, 0.24, u.isLight > 0.5));
      glassCol = pow(max(glassCol, vec3f(0.0001)), vec3f(invGamma));
    }
  }

  // 极细 1px 薄晶切边高光（替代厚倒角宽反光）
  let rimLine = smoothstep(1.25, 0.0, depth) * (0.35 + 0.65 * max(dirDiag, 0.0));
  let rimBack = smoothstep(1.25, 0.0, depth) * max(-dirDiag, 0.0) * 0.30;

  let hiTint = select(vec3f(0.94, 0.97, 1.0), vec3f(1.0, 1.0, 1.0), u.isLight > 0.5);
  let fresnelGain = select(0.24, 0.14, u.isLight > 0.5) * u.fresnelAmt;
  glassCol = mix(glassCol, hiTint, clamp(fresnel * fresnelGain, 0.0, 0.22));
  glassCol += hiTint * spec1 * u.specAmt * select(0.85, 0.45, u.isLight > 0.5);
  glassCol += hiTint * (rimLine * select(0.16, 0.18, u.isLight > 0.5) + rimBack * 0.08);

  // 极轻薄底缘微收边（去除厚重暗唇）
  let bottomShade = smoothstep(2.0, 0.0, depth) * max(grad.y, 0.0) * select(0.06, 0.02, u.isLight > 0.5);
  glassCol *= (1.0 - bottomShade);

  // 预乘 Alpha 输出（消除 1px 抗锯齿外缘灰边/白边）
  return vec4f(clamp(glassCol, vec3f(0.0), vec3f(1.0)) * aa, aa);
}
`;

// ======================== WebGL2 GLSL ES 3.0 等价回退着色器 ========================
const GLSL_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 pts[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vec2 p = pts[gl_VertexID];
  gl_Position = vec4(p, 0.0, 1.0);
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
}
`;

const GLSL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform vec2 uViewport;
uniform vec2 uTexSize;
uniform vec2 uPointer;
uniform vec3 uVeilRgb;
uniform float uVeilAlpha;
uniform vec3 uScrimRgb;
uniform float uScrimScale;
uniform float uBevelPx;
uniform float uRefractPx;
uniform float uDispersion;
uniform float uBlurPx;
uniform float uFresnelAmt;
uniform float uSpecAmt;
uniform float uIsLight;
uniform float uHasTex;
uniform float uPressGlow;
uniform int uPaneCount;
uniform vec4 uPaneRects[${MAX_PANES}];
uniform vec4 uPaneParams[${MAX_PANES}];
uniform sampler2D uBgTex;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec2 screenToCoverUv(vec2 sUv) {
  float vpAspect = uViewport.x / max(uViewport.y, 1.0);
  float txAspect = uTexSize.x / max(uTexSize.y, 1.0);
  vec2 uv = sUv;
  if (vpAspect > txAspect) {
    float sc = txAspect / vpAspect;
    uv.y = (sUv.y - 0.5) * sc + 0.5;
  } else {
    float sc = vpAspect / txAspect;
    uv.x = (sUv.x - 0.5) * sc + 0.5;
  }
  return clamp(uv, vec2(0.001), vec2(0.999));
}

vec3 sampleWorldBase(vec2 sUv) {
  vec3 col;
  if (uHasTex > 0.5) {
    col = texture(uBgTex, screenToCoverUv(sUv)).rgb;
  } else {
    float d1 = length(sUv - vec2(0.18, 0.14));
    float d2 = length(sUv - vec2(0.84, 0.84));
    if (uIsLight > 0.5) {
      col = mix(vec3(0.976, 0.968, 0.950), vec3(0.945, 0.930, 0.902), sUv.y);
      col += vec3(0.025, 0.020, 0.010) * exp(-d1 * d1 * 4.5);
      col += vec3(0.018, 0.014, 0.008) * exp(-d2 * d2 * 4.5);
    } else {
      col = mix(vec3(0.102, 0.098, 0.094), vec3(0.068, 0.066, 0.063), sUv.y);
      col += vec3(0.060, 0.052, 0.040) * exp(-d1 * d1 * 5.0);
      col += vec3(0.042, 0.038, 0.032) * exp(-d2 * d2 * 5.0);
    }
  }
  return mix(col, uVeilRgb, uVeilAlpha);
}

vec3 sampleSoftWorld(vec2 sUv, float blurPx) {
  vec2 px = vec2(blurPx) / max(uViewport, vec2(1.0));
  vec3 acc = sampleWorldBase(sUv) * 0.24;
  acc += sampleWorldBase(sUv + vec2( px.x,  0.0)) * 0.115;
  acc += sampleWorldBase(sUv + vec2(-px.x,  0.0)) * 0.115;
  acc += sampleWorldBase(sUv + vec2( 0.0,  px.y)) * 0.115;
  acc += sampleWorldBase(sUv + vec2( 0.0, -px.y)) * 0.115;
  acc += sampleWorldBase(sUv + vec2( px.x,  px.y) * 0.78) * 0.075;
  acc += sampleWorldBase(sUv + vec2(-px.x,  px.y) * 0.78) * 0.075;
  acc += sampleWorldBase(sUv + vec2( px.x, -px.y) * 0.78) * 0.075;
  acc += sampleWorldBase(sUv + vec2(-px.x, -px.y) * 0.78) * 0.075;
  return acc;
}

void main() {
  vec2 fragPx = vUv * uViewport;
  int hitIdx = -1;
  float hitD = 1e6;
  vec2 hitLocal = vec2(0.0);
  vec2 hitHalf = vec2(1.0);
  float hitR = 1.0;

  for (int i = 0; i < ${MAX_PANES}; i++) {
    if (i >= uPaneCount) break;
    vec4 r = uPaneRects[i];
    vec2 halfSize = r.zw * 0.5;
    vec2 center = r.xy + halfSize;
    vec2 local = fragPx - center;
    float rad = min(uPaneParams[i].x, min(halfSize.x, halfSize.y));
    float d = sdRoundedBox(local, halfSize, rad);
    if (d < 1.2) {
      hitIdx = i;
      hitD = d;
      hitLocal = local;
      hitHalf = halfSize;
      hitR = rad;
    }
  }
  if (hitIdx < 0) discard;
  float aa = 1.0 - smoothstep(-0.6, 0.75, hitD);
  if (aa <= 0.002) discard;

  vec4 param = uPaneParams[hitIdx];
  float depth = max(0.0, -hitD);
  float bevel = max(6.0, uBevelPx * param.z);
  float rimT = 1.0 - clamp(depth / bevel, 0.0, 1.0);

  float eps = 0.85;
  float gx = sdRoundedBox(hitLocal + vec2(eps, 0.0), hitHalf, hitR) - sdRoundedBox(hitLocal - vec2(eps, 0.0), hitHalf, hitR);
  float gy = sdRoundedBox(hitLocal + vec2(0.0, eps), hitHalf, hitR) - sdRoundedBox(hitLocal - vec2(0.0, eps), hitHalf, hitR);
  vec2 grad = vec2(gx, gy) / max(length(vec2(gx, gy)), 0.0001);

  float dome = pow(rimT, 1.65);
  float slope = pow(rimT, 2.35);
  vec3 n3 = normalize(vec3(grad * slope * 0.92, max(0.24, 1.0 - slope * 0.66)));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);

  vec3 refractDir = refract(-viewDir, n3, 1.0 / 1.52);
  vec2 baseShift = (refractDir.xy * uRefractPx * dome) / max(uViewport, vec2(1.0));
  float effBlur = mix(uBlurPx * param.w, 0.42, dome * 0.85);

  float disp = uDispersion * dome;
  float colR = sampleSoftWorld(vUv + baseShift * (1.0 + disp), effBlur).r;
  float colG = sampleSoftWorld(vUv + baseShift, effBlur).g;
  float colB = sampleSoftWorld(vUv + baseShift * (1.0 - disp), effBlur).b;
  vec3 glassCol = vec3(colR, colG, colB);

  float luma = dot(glassCol, vec3(0.299, 0.587, 0.114));
  glassCol = mix(vec3(luma), glassCol, 1.0 + 0.16 * dome);

  float scrimAlpha = clamp(param.y * uScrimScale, 0.03, 0.82);
  glassCol = mix(glassCol, uScrimRgb, scrimAlpha);

  float razorEdge = pow(rimT, 6.2);
  float ndotv = max(dot(n3, viewDir), 0.0);
  float fresnel = pow(1.0 - ndotv, 5.0) * razorEdge;

  vec2 ptrBias = (uPointer - vec2(0.5)) * 0.46;
  vec3 light1 = normalize(vec3(-0.62 + ptrBias.x, -0.68 + ptrBias.y, 0.72));
  float spec1 = pow(max(dot(n3, normalize(light1 + viewDir)), 0.0), 46.0) * razorEdge;

  float dirDiag = dot(grad, normalize(vec2(-0.707, -0.707)));
  float prismBand = razorEdge * fresnel * uDispersion;
  vec3 prismTint = mix(vec3(1.0, 0.88, 0.80), vec3(0.80, 0.94, 1.0), clamp(dirDiag * 0.5 + 0.5, 0.0, 1.0));
  glassCol += prismTint * prismBand * (uIsLight > 0.5 ? 0.11 : 0.20);
  float causticArc = pow(max(-dirDiag, 0.0), 2.2) * pow(rimT, 3.6);
  glassCol += vec3(1.0, 0.93, 0.82) * causticArc * (uIsLight > 0.5 ? 0.05 : 0.08);

  if (uPressGlow > 0.005) {
    vec2 ptrPx = uPointer * uViewport;
    float dPtr = length(fragPx - ptrPx);
    float gFalloff = exp(-(dPtr * dPtr) / (155.0 * 155.0)) * uPressGlow;
    if (gFalloff > 0.002) {
      float invGamma = 1.0 / (1.0 + gFalloff * (uIsLight > 0.5 ? 0.24 : 0.45));
      glassCol = pow(max(glassCol, vec3(0.0001)), vec3(invGamma));
    }
  }

  float rimLine = smoothstep(1.25, 0.0, depth) * (0.35 + 0.65 * max(dirDiag, 0.0));
  float rimBack = smoothstep(1.25, 0.0, depth) * max(-dirDiag, 0.0) * 0.30;

  vec3 hiTint = uIsLight > 0.5 ? vec3(1.0) : vec3(0.94, 0.97, 1.0);
  float fresnelGain = (uIsLight > 0.5 ? 0.14 : 0.24) * uFresnelAmt;
  glassCol = mix(glassCol, hiTint, clamp(fresnel * fresnelGain, 0.0, 0.22));
  glassCol += hiTint * spec1 * uSpecAmt * (uIsLight > 0.5 ? 0.45 : 0.85);
  glassCol += hiTint * (rimLine * (uIsLight > 0.5 ? 0.18 : 0.16) + rimBack * 0.08);

  float bottomShade = smoothstep(2.0, 0.0, depth) * max(grad.y, 0.0) * (uIsLight > 0.5 ? 0.02 : 0.06);
  glassCol *= (1.0 - bottomShade);

  outColor = vec4(clamp(glassCol, 0.0, 1.0) * aa, aa);
}
`;

// ======================== 运行时引擎状态 ========================
let backend = 'none'; // 'webgpu' | 'webgl2' | 'css'
let canvas = null;
let gpuDevice = null;
let gpuCtx = null;
let gpuFormat = null;
let gpuPipeline = null;
let gpuSceneBuf = null;
let gpuPanesBuf = null;
let gpuSampler = null;
let gpuTexture = null;
let gpuBindGroup = null;

let gl = null;
let glProg = null;
let glLocs = {};
let glTex = null;

let currentTexUrl = '';
let texWidth = 1920;
let texHeight = 1080;
let hasLoadedTex = false;
let pointerNorm = [0.35, 0.25];
let currentMaterial = 'thin';
let rafId = 0;

function ensureCanvas() {
  if (canvas) return canvas;
  canvas = document.createElement('canvas');
  canvas.id = 'lgGpuSceneCanvas';
  canvas.className = 'lg-gpu-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const veil = document.getElementById('studioWallVeil');
  if (veil) veil.insertAdjacentElement('afterend', canvas);
  else document.body.prepend(canvas);
  return canvas;
}

function resizeCanvasIfNeeded() {
  if (!canvas) return false;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.max(1, Math.round(window.innerWidth * dpr));
  const targetH = Math.max(1, Math.round(window.innerHeight * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
    return true;
  }
  return false;
}

function extractCurrentWallpaperUrl() {
  if (document.body.dataset.bgStyle === 'minimal' || document.body.dataset.bgStyle === 'solid') return '';
  const rootStyle = getComputedStyle(document.documentElement);
  const custom = rootStyle.getPropertyValue('--studio-wall-custom').trim();
  const base = getComputedStyle(document.body).getPropertyValue('--studio-wall-img').trim();
  const raw = (custom && custom !== 'none') ? custom : base;
  const m = raw.match(/url\(["']?([^"')]+)["']?\)/i);
  if (!m) return '';
  let url = m[1];
  if (url.startsWith('../')) url = '/' + url.replace(/^\.\.\//, '');
  return url;
}

async function uploadImageToGpu(url) {
  if (!url) {
    hasLoadedTex = false;
    currentTexUrl = '';
    requestGpuRender();
    return;
  }
  if (url === currentTexUrl && hasLoadedTex) return;
  currentTexUrl = url;

  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    const bmp = await createImageBitmap(img);
    texWidth = bmp.width || 1920;
    texHeight = bmp.height || 1080;

    if (backend === 'webgpu' && gpuDevice) {
      if (gpuTexture) { try { gpuTexture.destroy(); } catch (_) {} }
      gpuTexture = gpuDevice.createTexture({
        size: [bmp.width, bmp.height, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      gpuDevice.queue.copyExternalImageToTexture({ source: bmp }, { texture: gpuTexture }, [bmp.width, bmp.height]);
      rebuildWebGpuBindGroup();
    } else if (backend === 'webgl2' && gl) {
      if (!glTex) glTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, glTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    }
    bmp.close?.();
    hasLoadedTex = true;
    cacheImageLumaFromImg(img, url);
    requestGpuRender();
    scheduleAdaptiveToneCheck();
  } catch (err) {
    console.warn('[optical-lens] texture load fallback:', err?.message || err);
    hasLoadedTex = false;
    requestGpuRender();
  }
}

function rebuildWebGpuBindGroup() {
  if (!gpuDevice || !gpuPipeline || !gpuTexture) return;
  gpuBindGroup = gpuDevice.createBindGroup({
    layout: gpuPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: gpuSceneBuf } },
      { binding: 1, resource: { buffer: gpuPanesBuf } },
      { binding: 2, resource: gpuTexture.createView() },
      { binding: 3, resource: gpuSampler },
    ],
  });
}

async function initWebGpu() {
  if (!navigator.gpu) return false;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return false;
    gpuDevice = await adapter.requestDevice();
    const cvs = ensureCanvas();
    gpuCtx = cvs.getContext('webgpu');
    if (!gpuCtx) return false;
    gpuFormat = navigator.gpu.getPreferredCanvasFormat();
    gpuCtx.configure({ device: gpuDevice, format: gpuFormat, alphaMode: 'premultiplied' });

    const mod = gpuDevice.createShaderModule({ code: WGSL_SHADER });
    gpuPipeline = gpuDevice.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mod, entryPoint: 'vsMain' },
      fragment: {
        module: mod,
        entryPoint: 'fsMain',
        targets: [{
          format: gpuFormat,
          blend: {
            color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'triangle-list' },
    });

    gpuSceneBuf = gpuDevice.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    gpuPanesBuf = gpuDevice.createBuffer({ size: MAX_PANES * 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    gpuSampler = gpuDevice.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

    // 创建 1x1 占位纹理，避免首帧纹理加载前报错
    gpuTexture = gpuDevice.createTexture({
      size: [1, 1, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    gpuDevice.queue.writeTexture({ texture: gpuTexture }, new Uint8Array([14, 18, 26, 255]), { bytesPerRow: 4 }, [1, 1]);
    rebuildWebGpuBindGroup();
    backend = 'webgpu';
    document.body.dataset.glassBackend = 'webgpu';
    return true;
  } catch (err) {
    console.warn('[optical-lens] WebGPU init failed, trying WebGL2:', err?.message || err);
    return false;
  }
}

function initWebGl2() {
  try {
    const cvs = ensureCanvas();
    gl = cvs.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) return false;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'GLSL compile error');
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, GLSL_VS);
    const fs = compile(gl.FRAGMENT_SHADER, GLSL_FS);
    glProg = gl.createProgram();
    gl.attachShader(glProg, vs);
    gl.attachShader(glProg, fs);
    gl.linkProgram(glProg);
    if (!gl.getProgramParameter(glProg, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(glProg) || 'GLSL link error');
    }
    const names = [
      'uViewport', 'uTexSize', 'uPointer', 'uVeilRgb', 'uVeilAlpha',
      'uScrimRgb', 'uScrimScale', 'uBevelPx', 'uRefractPx', 'uDispersion',
      'uBlurPx', 'uFresnelAmt', 'uSpecAmt', 'uIsLight', 'uHasTex', 'uPressGlow',
      'uPaneCount', 'uPaneRects', 'uPaneParams', 'uBgTex',
    ];
    names.forEach((n) => { glLocs[n] = gl.getUniformLocation(glProg, n); });

    glTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([14, 18, 26, 255]));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    backend = 'webgl2';
    document.body.dataset.glassBackend = 'webgl2';
    return true;
  } catch (err) {
    console.warn('[optical-lens] WebGL2 init failed, falling back to CSS:', err?.message || err);
    backend = 'css';
    document.body.dataset.glassBackend = 'css';
    return false;
  }
}

function collectVisibleGpuPanes() {
  const list = [];
  if (document.body.classList.contains('immersive')) return list;
  const isLight = document.body.dataset.uiMode === 'light';

  for (const sel of GPU_PANE_SELECTORS) {
    document.querySelectorAll(sel).forEach((el) => {
      if (list.length >= MAX_PANES) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return;
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12) return;
      const radius = parseFloat(cs.borderTopLeftRadius) || 20;
      const isIsland = sel === '.thumb-sidebar' || sel === '.inspector-panel';
      const isDock = sel === '.ai-dock-bar';
      const scrimBase = isIsland ? (isLight ? 0.44 : 0.40) : (isDock ? (isLight ? 0.22 : 0.20) : (isLight ? 0.26 : 0.22));
      const bevelScale = isIsland ? 1.0 : 0.88;
      const blurScale = isIsland ? 1.15 : 0.75;
      list.push({ x: r.left, y: r.top, w: r.width, h: r.height, radius, scrimBase, bevelScale, blurScale });
    });
  }
  return list;
}

function renderGpuFrame() {
  rafId = 0;
  if (backend === 'none' || backend === 'css' || !canvas) return;
  resizeCanvasIfNeeded();

  const panes = collectVisibleGpuPanes();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isLight = document.body.dataset.uiMode === 'light';

  const rootCs = getComputedStyle(document.documentElement);
  const bodyCs = getComputedStyle(document.body);
  const isSolid = document.body.dataset.bgStyle === 'solid';
  const veilAlpha = isSolid ? 1.0 : (parseFloat(rootCs.getPropertyValue('--wall-veil-alpha')) || 0.76);
  const scrimScale = parseFloat(rootCs.getPropertyValue('--glass-scrim-scale')) || 0.41;
  const rawRgbStr = isSolid
    ? (rootCs.getPropertyValue('--studio-solid-rgb') || (isLight ? '246, 243, 236' : '22, 22, 21'))
    : (bodyCs.getPropertyValue('--wall-veil-rgb') || (isLight ? '247, 244, 238' : '20, 20, 19'));
  const veilParts = rawRgbStr
    .split(',').map((n) => Math.max(0, Math.min(255, parseFloat(n) || 0)) / 255);
  const scrimRgb = isLight ? [0.996, 0.993, 0.986] : [0.095, 0.092, 0.088];
  const mat = GLASS_MATERIALS[currentMaterial] || GLASS_MATERIALS.thin;

  if (backend === 'webgpu' && gpuDevice && gpuCtx && gpuBindGroup) {
    // 严格按 WGSL 16-byte 对齐打包 SceneUniforms (112 bytes <= 128)
    const sb = new Float32Array(32);
    sb[0] = vw; sb[1] = vh;
    sb[2] = texWidth; sb[3] = texHeight;
    sb[4] = pointerNorm[0]; sb[5] = pointerNorm[1];
    sb[6] = 0; sb[7] = 0; // vec3f 16-byte align padding -> offset 8
    sb[8] = veilParts[0]; sb[9] = veilParts[1]; sb[10] = veilParts[2];
    sb[11] = veilAlpha;
    sb[12] = scrimRgb[0]; sb[13] = scrimRgb[1]; sb[14] = scrimRgb[2];
    sb[15] = scrimScale;
    sb[16] = mat.bevel;
    sb[17] = mat.refract;
    sb[18] = mat.dispersion;
    sb[19] = mat.blur;
    sb[20] = mat.fresnel;
    sb[21] = mat.spec;
    sb[22] = isLight ? 1 : 0;
    sb[23] = hasLoadedTex ? 1 : 0;
    sb[24] = panes.length;
    sb[25] = pressGlowSpring.x;
    gpuDevice.queue.writeBuffer(gpuSceneBuf, 0, sb);

    const pb = new Float32Array(MAX_PANES * 8);
    panes.forEach((p, idx) => {
      const o = idx * 8;
      pb[o] = p.x; pb[o + 1] = p.y; pb[o + 2] = p.w; pb[o + 3] = p.h;
      pb[o + 4] = p.radius; pb[o + 5] = p.scrimBase; pb[o + 6] = p.bevelScale; pb[o + 7] = p.blurScale;
    });
    gpuDevice.queue.writeBuffer(gpuPanesBuf, 0, pb);

    const enc = gpuDevice.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{
        view: gpuCtx.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    if (panes.length > 0) {
      pass.setPipeline(gpuPipeline);
      pass.setBindGroup(0, gpuBindGroup);
      pass.draw(3);
    }
    pass.end();
    gpuDevice.queue.submit([enc.finish()]);
  } else if (backend === 'webgl2' && gl && glProg) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!panes.length) return;

    gl.useProgram(glProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    gl.uniform1i(glLocs.uBgTex, 0);
    gl.uniform2f(glLocs.uViewport, vw, vh);
    gl.uniform2f(glLocs.uTexSize, texWidth, texHeight);
    gl.uniform2f(glLocs.uPointer, pointerNorm[0], pointerNorm[1]);
    gl.uniform3f(glLocs.uVeilRgb, veilParts[0], veilParts[1], veilParts[2]);
    gl.uniform1f(glLocs.uVeilAlpha, veilAlpha);
    gl.uniform3f(glLocs.uScrimRgb, scrimRgb[0], scrimRgb[1], scrimRgb[2]);
    gl.uniform1f(glLocs.uScrimScale, scrimScale);
    gl.uniform1f(glLocs.uBevelPx, mat.bevel);
    gl.uniform1f(glLocs.uRefractPx, mat.refract);
    gl.uniform1f(glLocs.uDispersion, mat.dispersion);
    gl.uniform1f(glLocs.uBlurPx, mat.blur);
    gl.uniform1f(glLocs.uFresnelAmt, mat.fresnel);
    gl.uniform1f(glLocs.uSpecAmt, mat.spec);
    gl.uniform1f(glLocs.uIsLight, isLight ? 1 : 0);
    gl.uniform1f(glLocs.uHasTex, hasLoadedTex ? 1 : 0);
    gl.uniform1f(glLocs.uPressGlow, pressGlowSpring.x);
    gl.uniform1i(glLocs.uPaneCount, panes.length);

    const rects = new Float32Array(MAX_PANES * 4);
    const params = new Float32Array(MAX_PANES * 4);
    panes.forEach((p, idx) => {
      rects[idx * 4] = p.x; rects[idx * 4 + 1] = p.y; rects[idx * 4 + 2] = p.w; rects[idx * 4 + 3] = p.h;
      params[idx * 4] = p.radius; params[idx * 4 + 1] = p.scrimBase; params[idx * 4 + 2] = p.bevelScale; params[idx * 4 + 3] = p.blurScale;
    });
    gl.uniform4fv(glLocs.uPaneRects, rects);
    gl.uniform4fv(glLocs.uPaneParams, params);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

let layoutSyncUntil = 0;
let pressGlowSpring = { x: 0, v: 0 };
let pressGlowTarget = 0;
let lastGlowFrameTs = 0;

function stepPressGlow(now) {
  const dt = lastGlowFrameTs ? Math.min(0.05, Math.max(0.001, (now - lastGlowFrameTs) / 1000)) : 0.016;
  lastGlowFrameTs = now;
  const omega = 16, zeta = 0.72;
  const d = pressGlowSpring.x - pressGlowTarget;
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  const b = (pressGlowSpring.v + zeta * omega * d) / wd;
  const e = Math.exp(-zeta * omega * dt);
  const x = (d * Math.cos(wd * dt) + b * Math.sin(wd * dt)) * e;
  pressGlowSpring.x = pressGlowTarget + x;
  pressGlowSpring.v = e * wd * (b * Math.cos(wd * dt) - d * Math.sin(wd * dt)) - zeta * omega * x;
  const settled = Math.abs(pressGlowSpring.x - pressGlowTarget) < 0.002 && Math.abs(pressGlowSpring.v) < 0.01;
  if (settled) {
    pressGlowSpring.x = pressGlowTarget;
    pressGlowSpring.v = 0;
    lastGlowFrameTs = 0;
  }
  return !settled;
}

function requestGpuRender() {
  if (rafId) return;
  rafId = requestAnimationFrame((now) => {
    const glowMoving = stepPressGlow(now);
    renderGpuFrame();
    if (glowMoving || performance.now() < layoutSyncUntil) requestGpuRender();
  });
}

function animateLayoutSync(durationMs = 520) {
  layoutSyncUntil = Math.max(layoutSyncUntil, performance.now() + durationMs);
  requestGpuRender();
  scheduleAdaptiveToneCheck();
}

// ======================== 置顶浮层实时 SVG 光学弯月面折射 + RGB 色散纯液态玻璃引擎 ========================
const SVG_NS = 'http://www.w3.org/2000/svg';
let svgRefractDefs = null;
const refractFilterCache = new Map();
let refractElSeq = 0;

function ensureSvgRefractDefs() {
  if (svgRefractDefs && svgRefractDefs.isConnected) return svgRefractDefs;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.id = 'lgSvgRefractDefs';
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;overflow:hidden;';
  const defs = document.createElementNS(SVG_NS, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  svgRefractDefs = defs;
  return defs;
}

/**
 * 精确生成 2x Retina 解析圆角矩形凸弯月面位移贴图：
 * - 中心正文区严格保持 128/128（0 扭曲、0 色散，画面清透且文字锐利）
 * - 仅最外圈窄弯月面边缘（bevelPx）按真实光学 Snell 折射曲线平滑弯折
 */
function buildMeniscusDispDataUrl(w, h, r, bevelPx) {
  const dpr = Math.min(2, window.devicePixelRatio || 2);
  const cw = Math.max(64, Math.min(1800, Math.round(w * dpr)));
  const ch = Math.max(48, Math.min(1200, Math.round(h * dpr)));
  const scaleX = cw / Math.max(1, w);
  const scaleY = ch / Math.max(1, h);
  const sMin = Math.min(scaleX, scaleY);
  const rad = Math.max(4, Math.min(Math.min(cw, ch) * 0.5, r * sMin));
  const bev = Math.max(6, Math.min(Math.min(cw, ch) * 0.24, bevelPx * sMin));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(cw, ch);
  const data = img.data;
  const halfW = cw * 0.5;
  const halfH = ch * 0.5;
  const bx = halfW - rad;
  const by = halfH - rad;

  for (let y = 0; y < ch; y++) {
    const py = (y + 0.5) - halfH;
    const ay = Math.abs(py) - by;
    for (let x = 0; x < cw; x++) {
      const px = (x + 0.5) - halfW;
      const ax = Math.abs(px) - bx;
      const qx = Math.max(ax, 0);
      const qy = Math.max(ay, 0);
      const outside = Math.hypot(qx, qy);
      const inside = Math.min(Math.max(ax, ay), 0);
      const sd = outside + inside - rad;
      const distFromEdge = -sd;

      let dx = 0;
      let dy = 0;
      if (distFromEdge >= 0 && distFromEdge < bev) {
        let nx = 0, ny = 0;
        if (outside > 0.0001) {
          nx = (px >= 0 ? 1 : -1) * (qx / outside);
          ny = (py >= 0 ? 1 : -1) * (qy / outside);
        } else if (ax > ay) {
          nx = px >= 0 ? 1 : -1;
        } else {
          ny = py >= 0 ? 1 : -1;
        }
        // Apple 真实液态玻璃边缘弯月面折射：仅紧贴外缘 6~10px 平滑凸起，幂次 2.2 保证内缘过渡零断层
        const u = 1 - distFromEdge / bev;
        const mag = Math.pow(u, 2.2);
        dx = -nx * mag;
        dy = -ny * mag;
      }

      const idx = (y * cw + x) * 4;
      data[idx]     = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)));
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function getOrCreateOverlayRefractFilter(w, h, r) {
  const qw = Math.max(36, Math.round(w / 4) * 4);
  const qh = Math.max(24, Math.round(h / 4) * 4);
  const qr = Math.max(4, Math.round(r / 2) * 2);
  const key = `${currentMaterial}:${qw}x${qh}:${qr}`;
  if (refractFilterCache.has(key)) return refractFilterCache.get(key);

  const defs = ensureSvgRefractDefs();
  const id = `lg-rf-${++refractElSeq}`;
  // 边缘弯月面严格限宽在最外沿（细长胶囊条 ~9px，大面板 ~12px），中心正文区 100% 平直零畸变
  const minDim = Math.min(qw, qh);
  const maxBevel = currentMaterial === 'thick' ? 16 : (currentMaterial === 'regular' ? 13 : 11);
  const bevelPx = Math.max(7.5, Math.min(maxBevel, minDim * 0.24));

  // Apple 黄金甜点区光学折射与边缘微色散：最外圈弧边清晰可见红/青微棱镜色散，正文下方 0 扭曲 0 色散
  const baseScale = currentMaterial === 'thick' ? 18 : (currentMaterial === 'regular' ? 15 : 12.5);
  const dispDelta = currentMaterial === 'thick' ? 4.2 : (currentMaterial === 'regular' ? 3.5 : 2.8);
  const scaleR = (baseScale + dispDelta).toFixed(2);
  const scaleG = baseScale.toFixed(2);
  const scaleB = Math.max(2, baseScale - dispDelta).toFixed(2);
  // 极轻 0.65px 光学柔化（绝不糊掉边缘色散，同时保持玻璃清透锐利）
  const microBlur = currentMaterial === 'thick' ? 1.1 : (currentMaterial === 'regular' ? 0.85 : 0.65);
  const dataUrl = buildMeniscusDispDataUrl(qw, qh, qr, bevelPx);

  const filter = document.createElementNS(SVG_NS, 'filter');
  filter.setAttribute('id', id);
  filter.setAttribute('x', '0');
  filter.setAttribute('y', '0');
  filter.setAttribute('width', String(qw));
  filter.setAttribute('height', String(qh));
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  filter.innerHTML = `
    <feImage href="${dataUrl}" x="0" y="0" width="${qw}" height="${qh}" preserveAspectRatio="none" result="dispMap"/>
    <feGaussianBlur in="SourceGraphic" stdDeviation="${microBlur}" result="softSrc"/>
    <feDisplacementMap in="softSrc" in2="dispMap" scale="${scaleR}" xChannelSelector="R" yChannelSelector="G" result="dR"/>
    <feColorMatrix in="dR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cR"/>
    <feDisplacementMap in="softSrc" in2="dispMap" scale="${scaleG}" xChannelSelector="R" yChannelSelector="G" result="dG"/>
    <feColorMatrix in="dG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cG"/>
    <feDisplacementMap in="softSrc" in2="dispMap" scale="${scaleB}" xChannelSelector="R" yChannelSelector="G" result="dB"/>
    <feColorMatrix in="dB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="cB"/>
    <feComposite in="cR" in2="cG" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="rg"/>
    <feComposite in="rg" in2="cB" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="rgb"/>
  `;
  defs.appendChild(filter);
  refractFilterCache.set(key, id);
  if (refractFilterCache.size > 48) {
    const firstKey = refractFilterCache.keys().next().value;
    const oldId = refractFilterCache.get(firstKey);
    refractFilterCache.delete(firstKey);
    document.getElementById(oldId)?.remove();
  }
  return id;
}

function applyOverlayRefractFilter(el) {
  if (!el || !el.isConnected) return;
  const w = el.offsetWidth || el.getBoundingClientRect().width;
  const h = el.offsetHeight || el.getBoundingClientRect().height;
  if (w < 28 || h < 20) return;
  const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 16;
  const filterId = getOrCreateOverlayRefractFilter(w, h, r);
  const frost = el.querySelector(':scope > .lg-overlay-glass > .lg-overlay-frost');
  const bfVal = `url(#${filterId}) saturate(160%) brightness(1.03)`;
  if (frost) {
    frost.style.backdropFilter = bfVal;
    frost.style.webkitBackdropFilter = bfVal;
  } else if (el.matches?.('.ef-pop')) {
    el.style.backdropFilter = bfVal;
    el.style.webkitBackdropFilter = bfVal;
  }
}

function syncOverlayBevelVars() {
  const bevelMap = { thin: 8, regular: 12, thick: 16 };
  const px = bevelMap[currentMaterial] || 8;
  document.documentElement.style.setProperty('--ov-bevel', `${px}px`);
  document.querySelectorAll(OVERLAY_PANE_SELECTORS.join(',')).forEach((el) => applyOverlayRefractFilter(el));
}

function syncOverlayRadius(el) {
  if (!el || !el.isConnected) return;
  const r = parseFloat(getComputedStyle(el).borderTopLeftRadius);
  if (Number.isFinite(r) && r > 0) {
    el.style.setProperty('--ov-r', `${Math.min(999, Math.round(r))}px`);
  }
  applyOverlayRefractFilter(el);
}

let sharedOverlayRo = null;
function ensureOverlayRo() {
  if (sharedOverlayRo || typeof ResizeObserver === 'undefined') return sharedOverlayRo;
  sharedOverlayRo = new ResizeObserver((entries) => {
    entries.forEach((en) => {
      if (OVERLAY_PANE_SELECTORS.some((s) => en.target.matches?.(s))) {
        syncOverlayRadius(en.target);
      }
    });
  });
  return sharedOverlayRo;
}

/**
 * 为浮层（下拉菜单、导出菜单、壁纸面板、悬浮工具条、语音设置、AI抽屉、模态窗等）挂载实时 SVG 弯月面折射 + RGB 色散纯液态玻璃层
 */
export function attachLensToElement(el) {
  if (!el || !el.isConnected) return;
  const isEfPop = el.matches?.('.ef-pop');
  if (!isEfPop && !el.querySelector(':scope > .lg-lens-rim')) {
    const rim = document.createElement('div');
    rim.className = 'lg-lens-rim';
    rim.setAttribute('aria-hidden', 'true');
    el.prepend(rim);
  }
  const isOverlay = OVERLAY_PANE_SELECTORS.some((s) => el.matches?.(s));
  if (isOverlay && !isEfPop) {
    if (!el.querySelector(':scope > .lg-lens-scrim')) {
      const scrim = document.createElement('div');
      scrim.className = 'lg-lens-scrim';
      scrim.setAttribute('aria-hidden', 'true');
      el.prepend(scrim);
    }
    if (!el.querySelector(':scope > .lg-overlay-glass')) {
      const glass = document.createElement('div');
      glass.className = 'lg-overlay-glass';
      glass.setAttribute('aria-hidden', 'true');
      glass.innerHTML = '<div class="lg-overlay-frost"></div><div class="lg-overlay-bevel"></div>';
      el.prepend(glass);
    }
    const ro = ensureOverlayRo();
    if (ro && !el.__lgOverlayObserved) {
      el.__lgOverlayObserved = true;
      ro.observe(el);
    }
    syncOverlayBevelVars();
    syncOverlayRadius(el);
    requestAnimationFrame(() => applyOverlayRefractFilter(el));
  } else if (isEfPop) {
    const ro = ensureOverlayRo();
    if (ro && !el.__lgOverlayObserved) {
      el.__lgOverlayObserved = true;
      ro.observe(el);
    }
    requestAnimationFrame(() => applyOverlayRefractFilter(el));
  }
  requestGpuRender();
  scheduleAdaptiveToneCheck();
}

export function setGlassMaterial(materialId) {
  if (!GLASS_MATERIALS[materialId]) return;
  currentMaterial = materialId;
  document.body.dataset.glassMaterial = materialId;
  syncOverlayBevelVars();
  requestGpuRender();
  scheduleAdaptiveToneCheck();
}

export function getGlassEngineInfo() {
  return { backend, material: currentMaterial, hasTexture: hasLoadedTex };
}

// ======================== Apple 智能底色明度感知 & 自适应反色系统 ========================
// 实时采样任意悬浮液态玻璃面板正下方真实底色/幻灯片/图片明度（16x16 缓存网格 + DOM 合成），
// 深色底自动切白字深透玻璃 (data-glass-tone="on-dark")，浅色底自动切深墨字浅透玻璃 (data-glass-tone="on-light")。
const imgLumaCache = new Map();
let lumaScratchCanvas = null;
let lumaScratchCtx = null;

function srgbLuma(r, g, b) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function parseCssRgba(str) {
  if (!str || str === 'transparent' || str === 'none') return { r: 0, g: 0, b: 0, a: 0 };
  const m = str.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
  if (!m) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: Math.max(0, Math.min(255, parseFloat(m[1]) || 0)),
    g: Math.max(0, Math.min(255, parseFloat(m[2]) || 0)),
    b: Math.max(0, Math.min(255, parseFloat(m[3]) || 0)),
    a: m[4] === undefined ? 1 : Math.max(0, Math.min(1, parseFloat(m[4]))),
  };
}

function cacheImageLumaFromImg(img, key) {
  if (!img || !key || imgLumaCache.has(key)) return imgLumaCache.get(key) || null;
  if (!img.complete || !img.naturalWidth || !img.naturalHeight) return null;
  try {
    if (!lumaScratchCanvas) {
      lumaScratchCanvas = document.createElement('canvas');
      lumaScratchCanvas.width = 16;
      lumaScratchCanvas.height = 16;
      lumaScratchCtx = lumaScratchCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!lumaScratchCtx) return null;
    lumaScratchCtx.clearRect(0, 0, 16, 16);
    lumaScratchCtx.drawImage(img, 0, 0, 16, 16);
    const data = lumaScratchCtx.getImageData(0, 0, 16, 16).data;
    const grid = new Float32Array(256);
    let sum = 0;
    for (let i = 0; i < 256; i++) {
      const l = srgbLuma(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
      grid[i] = l;
      sum += l;
    }
    const entry = { grid, avg: sum / 256 };
    imgLumaCache.set(key, entry);
    if (imgLumaCache.size > 96) {
      const first = imgLumaCache.keys().next().value;
      imgLumaCache.delete(first);
    }
    return entry;
  } catch (_) {
    return null;
  }
}

function sampleImageUvLuma(img, u, v) {
  const key = img.currentSrc || img.src || '';
  if (!key) return null;
  const entry = imgLumaCache.get(key) || cacheImageLumaFromImg(img, key);
  if (!entry) return null;
  const ix = Math.max(0, Math.min(15, Math.floor(Math.max(0, Math.min(0.999, u)) * 16)));
  const iy = Math.max(0, Math.min(15, Math.floor(Math.max(0, Math.min(0.999, v)) * 16)));
  return entry.grid[iy * 16 + ix];
}

function computeStudioBaseLuma() {
  const isLight = document.body.dataset.uiMode === 'light';
  const bgStyle = document.body.dataset.bgStyle || 'solid';
  const rootCs = getComputedStyle(document.documentElement);
  const bodyCs = getComputedStyle(document.body);
  if (bgStyle === 'solid') {
    const parts = (rootCs.getPropertyValue('--studio-solid-rgb') || (isLight ? '246, 243, 236' : '22, 22, 21'))
      .split(',').map((n) => parseFloat(n) || 0);
    return srgbLuma(parts[0] ?? 246, parts[1] ?? 243, parts[2] ?? 236);
  }
  if (bgStyle === 'minimal') {
    return isLight ? 0.94 : 0.08;
  }
  const veilAlpha = Math.max(0, Math.min(1, parseFloat(rootCs.getPropertyValue('--wall-veil-alpha')) || 0.76));
  const veilParts = (bodyCs.getPropertyValue('--wall-veil-rgb') || (isLight ? '247, 244, 238' : '20, 20, 19'))
    .split(',').map((n) => parseFloat(n) || 0);
  const veilL = srgbLuma(veilParts[0] ?? 247, veilParts[1] ?? 244, veilParts[2] ?? 238);
  const photoEntry = currentTexUrl ? imgLumaCache.get(currentTexUrl) : null;
  const photoL = photoEntry ? photoEntry.avg : (isLight ? 0.42 : 0.14);
  return photoL * (1 - veilAlpha) + veilL * veilAlpha;
}

function sampleSlidePointLuma(px, py, activeSlide) {
  const theme = document.documentElement.getAttribute('data-theme') || 'black-gold';
  const slideBg = parseCssRgba(getComputedStyle(activeSlide).backgroundColor);
  let curL = slideBg.a > 0.2 ? srgbLuma(slideBg.r, slideBg.g, slideBg.b) : (theme === 'sandstone-gold' ? 0.94 : 0.07);

  if (typeof document.elementsFromPoint !== 'function') return curL;
  const hits = document.elementsFromPoint(px, py);
  const inside = [];
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    if (h === activeSlide) break;
    if (!activeSlide.contains(h)) continue;
    if (h.closest?.('.el-select-overlay, .id-grabber, .id-content-box, .t11a-gutter, .ann-overlay, .t09-canvas-bar, .t09-draft-layer')) continue;
    inside.push(h);
  }
  // 从底到顶合成幻灯片内部底图/色块明度
  for (let i = inside.length - 1; i >= 0; i--) {
    const node = inside[i];
    const cs = getComputedStyle(node);
    const op = Math.max(0, Math.min(1, parseFloat(cs.opacity ?? '1')));
    if (op < 0.02) continue;
    const bg = parseCssRgba(cs.backgroundColor);
    if (bg.a > 0.04) {
      const a = bg.a * op;
      curL = curL * (1 - a) + srgbLuma(bg.r, bg.g, bg.b) * a;
    }
    if (node.tagName === 'IMG') {
      const nr = node.getBoundingClientRect();
      if (nr.width > 4 && nr.height > 4) {
        const u = (px - nr.left) / nr.width;
        const v = (py - nr.top) / nr.height;
        const imgL = sampleImageUvLuma(node, u, v);
        if (imgL !== null) {
          let bright = 1;
          const bm = (cs.filter || '').match(/brightness\(([\d.]+)(%?)\)/i);
          if (bm) bright = bm[2] === '%' ? parseFloat(bm[1]) / 100 : parseFloat(bm[1]);
          const adjL = Math.max(0, Math.min(1, imgL * bright));
          curL = curL * (1 - op) + adjL * op;
        }
      }
    }
  }
  return curL;
}

let adaptiveToneRaf = 0;
export function refreshAdaptiveGlassTones() {
  adaptiveToneRaf = 0;
  const studioLuma = computeStudioBaseLuma();
  const activeSlide = document.querySelector('#deck .slide.active')
    || document.querySelector('.stage-viewport .slide.active')
    || document.querySelector('#slideScaler .slide');
  const slideRect = activeSlide ? activeSlide.getBoundingClientRect() : null;
  const stageVp = document.querySelector('.stage-viewport');
  const vpRect = (!document.body.classList.contains('immersive') && stageVp) ? stageVp.getBoundingClientRect() : null;
  const hasVisibleSlide = !!(activeSlide && slideRect && slideRect.width > 40 && slideRect.height > 40);

  const sampleOffsets = [
    [0.5, 0.5],
    [0.2, 0.5],
    [0.8, 0.5],
    [0.5, 0.25],
    [0.5, 0.75],
  ];

  // 1) 悬浮浮层与底栏胶囊：按正下方真实覆盖内容（幻灯片像素或画布底色）独立反色
  const overlayEls = document.querySelectorAll(OVERLAY_PANE_SELECTORS.join(','));
  overlayEls.forEach((el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return;
    // Full-screen modals sit over a dimmed .modal-backdrop; follow user's chosen UI mode cleanly
    if (el.classList.contains('modal-box')) {
      const uiTone = document.body.dataset.uiMode === 'dark' ? 'on-dark' : 'on-light';
      if (el.dataset.glassTone !== uiTone) el.dataset.glassTone = uiTone;
      return;
    }
    let total = 0;
    let count = 0;
    for (const [ox, oy] of sampleOffsets) {
      const px = Math.max(1, Math.min(window.innerWidth - 2, r.left + r.width * ox));
      const py = Math.max(1, Math.min(window.innerHeight - 2, r.top + r.height * oy));
      const inSlide = hasVisibleSlide
        && px >= slideRect.left && px <= slideRect.right && py >= slideRect.top && py <= slideRect.bottom
        && (!vpRect || (px >= vpRect.left && px <= vpRect.right && py >= vpRect.top && py <= vpRect.bottom));
      total += inSlide ? sampleSlidePointLuma(px, py, activeSlide) : studioLuma;
      count++;
    }
    const avgL = count ? (total / count) : studioLuma;
    const prev = el.dataset.glassTone;
    const isDark = prev === 'on-dark' ? avgL < 0.52 : avgL < 0.45;
    const nextTone = isDark ? 'on-dark' : 'on-light';
    if (prev !== nextTone) el.dataset.glassTone = nextTone;
  });

  // 2) 外围主浮岛（顶栏/左栏/右栏）：按有效画布/壁纸明度自适应反色（防止浅色模式选深色壁纸+低遮罩时黑字看不清）
  const gpuEls = document.querySelectorAll(GPU_PANE_SELECTORS.join(','));
  const outerDark = studioLuma < 0.46;
  const outerTone = outerDark ? 'on-dark' : 'on-light';
  gpuEls.forEach((el) => {
    if (el.dataset.glassTone !== outerTone) el.dataset.glassTone = outerTone;
  });
}

export function scheduleAdaptiveToneCheck() {
  if (adaptiveToneRaf) return;
  adaptiveToneRaf = requestAnimationFrame(refreshAdaptiveGlassTones);
}

export function syncOpticalLenses() {
  // 挂载高光细环，清除旧版残留 DOM 副本
  [...GPU_PANE_SELECTORS, ...OVERLAY_PANE_SELECTORS].forEach((sel) => {
    document.querySelectorAll(sel).forEach((el) => attachLensToElement(el));
  });
  const url = extractCurrentWallpaperUrl();
  uploadImageToGpu(url);
  requestGpuRender();
  scheduleAdaptiveToneCheck();
}

export async function initOpticalLensEngine() {
  const isReduced = window.matchMedia?.('(prefers-reduced-transparency: reduce)')?.matches;
  if (isReduced) {
    backend = 'css';
    document.body.dataset.glassBackend = 'css';
    return;
  }

  let ok = await initWebGpu();
  if (!ok) initWebGl2();

  syncOpticalLenses();

  // 鼠标移动驱动动态 Blinn-Phong 边缘高光流光 + 按压色彩保留透光（静息零开销）
  document.addEventListener('pointermove', (e) => {
    pointerNorm[0] = e.clientX / Math.max(1, window.innerWidth);
    pointerNorm[1] = e.clientY / Math.max(1, window.innerHeight);
    requestGpuRender();
  }, { passive: true });

  document.addEventListener('pointerdown', (e) => {
    pointerNorm[0] = e.clientX / Math.max(1, window.innerWidth);
    pointerNorm[1] = e.clientY / Math.max(1, window.innerHeight);
    pressGlowTarget = 1.0;
    requestGpuRender();
  }, { passive: true });
  const releaseGlow = () => {
    if (pressGlowTarget !== 0) {
      pressGlowTarget = 0;
      requestGpuRender();
    }
  };
  window.addEventListener('pointerup', releaseGlow, { passive: true });
  window.addEventListener('pointercancel', releaseGlow, { passive: true });

  window.addEventListener('resize', () => {
    resizeCanvasIfNeeded();
    animateLayoutSync(240);
    scheduleAdaptiveToneCheck();
  });

  // 监听舞台缩放/滚轮/平移滚动、主题切换、幻灯片切换与图片加载，毫秒级联动自适应文字反色
  const stageVp = document.querySelector('.stage-viewport');
  stageVp?.addEventListener('scroll', scheduleAdaptiveToneCheck, { passive: true });
  stageVp?.addEventListener('wheel', scheduleAdaptiveToneCheck, { passive: true });
  const stageDeck = document.getElementById('deck') || document.querySelector('.stage-viewport');
  if (stageDeck) {
    stageDeck.addEventListener('load', scheduleAdaptiveToneCheck, true);
    new MutationObserver(scheduleAdaptiveToneCheck).observe(stageDeck, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'src'],
    });
  }
  const slideScaler = document.getElementById('slideScaler');
  if (slideScaler) {
    new MutationObserver(scheduleAdaptiveToneCheck).observe(slideScaler, {
      attributes: true,
      attributeFilter: ['style', 'class'],
    });
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver((entries) => {
      let needGpu = false;
      entries.forEach((en) => {
        if (OVERLAY_PANE_SELECTORS.some((s) => en.target.matches?.(s))) {
          syncOverlayRadius(en.target);
        } else {
          needGpu = true;
        }
      });
      if (needGpu) requestGpuRender();
    });
    document.querySelectorAll([...GPU_PANE_SELECTORS, ...OVERLAY_PANE_SELECTORS, '.qa-toolbar', '.workspace'].join(','))
      .forEach((el) => ro.observe(el));
  }

  // 监听昼夜模式、侧边栏折叠、背景遮罩/晶透度变化，毫秒级重绘 GPU 帧
  new MutationObserver((muts) => {
    syncOpticalLenses();
    if (muts.some((m) => m.attributeName === 'class')) animateLayoutSync(540);
  }).observe(document.body, {
    attributes: true,
    attributeFilter: ['class', 'data-ui-mode', 'data-bg-style', 'data-glass-material'],
  });
  new MutationObserver(() => syncOpticalLenses()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'data-theme'],
  });

  // 全站全局监听任意二级弹出菜单 / 下拉框 / 语音设置 / 抽屉 / 模态窗展开，自动即时挂载 2x Retina 纯光学液态玻璃滤镜
  const overlaySelectorStr = OVERLAY_PANE_SELECTORS.join(',');
  new MutationObserver((muts) => {
    const toRefresh = new Set();
    muts.forEach((m) => {
      const t = m.target;
      if (!(t instanceof Element)) return;
      if (t.matches?.(overlaySelectorStr)) toRefresh.add(t);
      if (t.classList?.contains('modal-backdrop') && t.classList.contains('open')) {
        t.querySelectorAll('.modal-box').forEach((mb) => toRefresh.add(mb));
      }
      if (m.addedNodes?.length) {
        m.addedNodes.forEach((n) => {
          if (!(n instanceof Element)) return;
          if (n.matches?.(overlaySelectorStr)) toRefresh.add(n);
          n.querySelectorAll?.(overlaySelectorStr).forEach((el) => toRefresh.add(el));
        });
      }
    });
    if (toRefresh.size) {
      requestAnimationFrame(() => {
        toRefresh.forEach((el) => attachLensToElement(el));
        scheduleAdaptiveToneCheck();
      });
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  });
}
