export const THEME_VISUAL_PROFILES = {
  "black-gold": {
    "label": "黑金鎏光",
    "promptEn": "low-key luxury architectural twilight, obsidian dark charcoal shadow base, subtle 2800K warm champagne-gold concealed linear wall-wash lighting, dark basalt and brushed antique bronze details, deep ink-green foliage silhouettes, calm mirror water reflections, restrained understated high-end tonal palette"
  },
  "sandstone-gold": {
    "label": "暖沙雅韵",
    "promptEn": "bright airy serene morning daylight, soft diffused warm natural sunlight (4800K), refined warm limestone and travertine sandstone palette, soft champagne-bronze and light oak louver accents, translucent olive-green and sage foliage, clean gallery editorial atmosphere, high-key luxury without harsh dark shadows"
  },
  "emerald-gold": {
    "label": "深翠鎏金",
    "promptEn": "deep forest emerald dusk atmosphere, misty post-rain woodland serenity, rich layered dark jade and emerald tree canopy, warm 2800K golden pathway glow filtering through leaves, dark slate natural stone, tranquil emerald mirror pond, quiet luxury mountain-forest living"
  },
  "obsidian-amber": {
    "label": "玄墨暖金",
    "promptEn": "warm obsidian charcoal evening ambiance, boutique resort hospitality lighting, rich 2700K amber-gold accent grazing light through timber and bronze screens, dark espresso stone and warm teak wood textures, dramatic yet refined architectural chiaroscuro"
  },
  "deep-teal-gold": {
    "label": "深海青金",
    "promptEn": "deep marine teal blue-hour twilight, cool slate-teal atmospheric sky balanced with soft 3000K pale champagne-gold architectural lights, coastal grey-blue stone and brushed muted brass trims, soft sage-grey coastal greenery, serene waterside resort mood"
  },
  "obsidian-green": {
    "label": "炭黑森绿",
    "promptEn": "crisp natural woodland light with dappled sunbeams through dense fresh-green foliage against deep charcoal-black architectural shadows, clean modern light-grey granite paving, vibrant multi-layered ecological planting, minimalist contemporary forest park aesthetic"
  }
};

export const REGION_BOTANY_PROFILES = {
  "east": {
    "label": "华东",
    "promptEn": "Jiangnan East China subtropical garden flora (multi-stem Chinese hackberry, camphor, osmanthus, Chinese tallow, Japanese maple, dawn redwood), dark blue-grey granite, natural sculptural garden rocks, gentle humid mist, refined Jiangnan courtyard elegance"
  },
  "south": {
    "label": "华南",
    "promptEn": "South China subtropical coastal resort planting (Madagascar almond Terminalia, frangipani Plumeria, royal foxtail palm, phoenix tree, jacaranda, lush tropical ferns), porous volcanic basalt and warm travertine stone, open shaded resort veranda"
  },
  "north": {
    "label": "华北",
    "promptEn": "North China temperate courtyard flora (sculptural Chinese black pine, lacebark pine, golden ginkgo, Shantung maple, crabapple, pagoda tree), crisp geometric grey granite and warm limestone masonry, clear dry golden-hour sunlight, structured northern estate order"
  },
  "southwest": {
    "label": "西南",
    "promptEn": "Southwest China misty mountain-forest garden flora (jacaranda, camphor, ginkgo, feathery maple, tallow, lush bamboo and moss groundcover), layered blue sandstone terraces and cascading water stones, soft diffused humid skylight, three-dimensional hillside sanctuary"
  },
  "northwest": {
    "label": "西北",
    "promptEn": "Northwest China refined arid-temperate courtyard landscape (sculptural Chinese pine, whitebark pine, pagoda tree, ginkgo, ornamental fountain grass and dry-creek gravel), warm ochre sandstone and matte weathering steel edges, crisp low-humidity sunlight, serene sheltered oasis"
  },
  "central": {
    "label": "华中",
    "promptEn": "Central China transitional monsoon garden flora (camphor, hackberry, ginkgo, sweet osmanthus, red maple, tallow), warm grey granite and calm water courtyard, balanced evergreen structure with seasonal foliage"
  },
  "northeast": {
    "label": "东北",
    "promptEn": "Northeast China cool-temperate landscape (hardy sculptural pine, white birch, mono maple, golden autumn foliage, frost-resistant shrubs), durable dark frost-proof granite stonework, crisp clear northern sunlight"
  }
};

export const restyleDirective = {
  "0.35": "Strictly preserve the exact architectural geometry, camera perspective, building massing, paving layout, and tree placement from the reference image. Only harmonize global color grading, ambient lighting temperature, contrast, and sky/water tonal mood to match the target theme profile.",
  "0.55": "Preserve the overall spatial layout, perspective composition, and primary architectural/landscape structures of the reference image. Upgrade stone/metal/water material realism, refine foliage naturalness, and unify lighting mood and color palette to match the target theme profile.",
  "0.75": "Use the reference image as spatial concept and rough massing inspiration. Re-render into a cohesive, flagship luxury architectural landscape photograph with refined proportions, upgraded materials, and unified atmospheric lighting matching the target theme profile."
};

export const QUALITY_BOOSTERS = "shot on Hasselblad / Phase One architectural medium-format camera, ultra-sharp architectural photography, physically accurate PBR natural materials, realistic global illumination and soft ambient occlusion, subtle atmospheric depth, curated landscape architecture monograph quality (ArchDaily / Gooood editorial aesthetic), natural restrained color science";
export const UNIVERSAL_NEGATIVE_PROMPT = "any text, Chinese characters, English letters, signage text, logos, watermarks, timestamps, dimension lines, map labels, CAD arrows, distorted or melted architecture, crooked vertical columns, warped stairs, impossible perspective, oversaturated neon colors, cheap plastic 3D SketchUp/Lumion rendering look, HDR halo artifacts, blurry mushy foliage, deformed human faces or extra limbs, people staring at camera, cluttered parked cars, construction debris, messy overhead power lines, cartoon, anime, oil painting, CGI glossy fake reflections";
export const SLOT_PROMPT_TEMPLATES = {
  "T01": "hero architectural landscape cover photograph of a luxury residential sanctuary entrance and water courtyard, serene monumental minimalism, balanced depth of field, clean negative space reserved for editorial typography at [SAFE_ZONE_BY_LAYOUT]",
  "T07A": "poetic minimalist architectural landscape mood art, misty distant silhouettes, still reflective water surface, subtle natural foliage framing the outer edges, calm uncluttered low-contrast center zone (x 22%-78%, y 36%-68%) reserved for large serif title typography, gallery fine-art photography",
  "T08": "candid luxury residential lifestyle photography inside a refined landscaped garden, natural relaxed human activity shown in mid-distance or subtle back/side silhouette (never looking at camera), warm authentic atmosphere, subject framed in upper-middle 75% with clean unobstructed foreground along bottom 20% for caption strip",
  "T10": "architectural visualization photography of a high-end residential landscape node ([NODE_TITLE]), 24mm tilt-shift eye-level perspective (1.6m height) with strictly vertical architectural lines, seamless integration of water features, stone walls, covered colonnade, and curated planting, keep top 12% airy and keep bottom-right corner (x 74%-98%, y 64%-95%) clean foreground ground or water free of key focal subjects",
  "T11B": "authentic real-world horticultural landscape photograph of [PLANT_NAME] ([TREE_TIER_HINT]), natural garden setting with clean minimalist architectural wall or lawn backdrop, full tree crown silhouette and distinct bark/foliage texture, natural daylight, uncluttered dark-toned lawn base in bottom 18% for plant name overlay",
  "T14": "elevated architectural aerial mood photograph of a contemporary waterfront residential enclave surrounded by lush urban park greenway and calm river, clean atmospheric overview without any map labels, pins, or graphic overlays",
  "T16": "intimate medium-shot architectural landscape detail photograph of [DETAIL_CAP], showcasing spatial atmosphere, stepped water wall, refined stone terrace, and shaded pavilion seating, clean framing without annotations",
  "T11A": {
    "paving": "macro oblique detail of stone paving joints, natural grain, tactile non-slip finish and precise edging",
    "lighting": "low-light architectural luminaire study at dusk, precise grazing beam and soft cut-off, no glare",
    "furniture": "outdoor designer seating and side table in shaded planting, ergonomic scale, joinery and textile detail",
    "wall": "front elevation of a refined garden screen wall, straight coursing, stone relief and concealed joints"
  },
  "T02": "quiet garden panorama with an uncluttered central field for a contents page",
  "T03": "cinematic garden threshold, calm center for chapter heading",
  "T04": "wide view through a layered landscape threshold for a section divider",
  "T07B": "a single landscape motif, natural local craft, texture and material study",
  "T15": "vertical editorial landscape vignette, one clear central subject and quiet margins",
  "T13": "tranquil closing garden vista with quiet center",
  "T09": "conceptual aerial landscape mood only, never a technical plan"
};

const layouts = {
  classic: [[42,36,96,66], 'subject center-left x=14%-52%'],
  'editorial-left': [[0,0,46,100], 'subject center-right x=48%-92%'],
  'cinema-bottom': [[0,65,100,100], 'subject upper middle y=14%-62%'],
};
const tiers = { 庭荫树: 'broad shade canopy with clear trunk', 林带树: 'layered woodland canopy in a grove', 造景树: 'sculptural specimen with expressive branching' };
const zones = {
  T07A: [[22,36,78,68]], T08: [[0,80,100,100]], T10: [[0,0,100,12],[2,12,32,40],[74,64,98,95]],
  T11A: [[0,85,100,100]], T11B: [[0,82,100,100]], T02: [[15,18,85,82]], T03: [[22,32,78,68]],
  T04: [[12,38,88,62]], T13: [[22,32,78,68]],
};
const choose = (dict, key, fallback) => typeof key === 'string' && Object.hasOwn(dict, key) ? key : fallback;
const clean = (s, limit = 180) => typeof s === 'string' ? s.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, limit) : '';

export function buildLandscapeImagePrompt(opts = {}) {
  const theme = choose(THEME_VISUAL_PROFILES, opts.theme, 'black-gold');
  const region = choose(REGION_BOTANY_PROFILES, opts.region, 'east');
  const type = choose(SLOT_PROMPT_TEMPLATES, opts.slideType || opts.slotType, 'generic');
  const layout = choose(layouts, opts.coverLayout, 'classic');
  const [coverZone, composition] = layouts[layout];
  const ratio = String(opts.aspectRatio || opts.targetAspect || '16:9').split(':').map(Number);
  const aspect = ratio[0] / (ratio[1] ?? 1);
  if (ratio.length > 2 || ratio.some(n=>!Number.isFinite(n) || n<=0) || !(aspect >= 0.2 && aspect <= 5)) throw new Error('目标比例应在 1:5 至 5:1 之间');
  const safeZones = (type === 'T01' ? [coverZone] : zones[type] || []).map(([x,y,right,bottom]) => ({x,y,right,bottom}));
  const zoneText = safeZones.map(z => 'x='+z.x+'%-'+z.right+'%, y='+z.y+'%-'+z.bottom+'%').join(' and ');
  let scene = SLOT_PROMPT_TEMPLATES[type] || 'editorial photograph of a contemporary residential landscape';
  const material = choose(SLOT_PROMPT_TEMPLATES.T11A, opts.materialType || opts.subtype, 'paving');
  if (type === 'T11A') scene = scene[material] + ', bottom 15% quiet for a material strip';
  if (type === 'T10') scene += ', reserve the upper-left note card area as low-contrast negative space';
  if (type === 'T01') scene = scene.replace('[SAFE_ZONE_BY_LAYOUT]', zoneText) + ', ' + composition;
  const tier = choose(tiers, opts.treeTier || opts.tier, '庭荫树');
  scene = scene.replace('[NODE_TITLE]', () => clean(opts.nodeTitle) || 'courtyard')
    .replace('[PLANT_NAME]', () => clean(opts.plantName) || 'a regionally appropriate native tree')
    .replace('[TREE_TIER_HINT]', tiers[tier]).replace('[DETAIL_CAP]', () => clean(opts.detailCap) || 'a garden node');
  const mode = opts.mode === 'restyle' ? 'restyle' : 'text2img';
  const amount = Number(String(opts.strength ?? 0.55).replace('%',''));
  const strength = amount > 1 ? amount / 100 : amount;
  if (mode === 'restyle' && !Object.hasOwn(restyleDirective, strength)) throw new Error('请选择 35%、55% 或 75%');
  const constraint = 'Concept photograph only. Never fabricate place names, maps, labels, dimensions, data tables, CAD plans or annotations.';
  const sections = [
    mode==='restyle' && strength===0.35
      ? 'Color grade the existing reference image only. The image content and geometry override all scene, material, planting and composition suggestions. Do not add, remove or relocate objects.'
      : scene,
    THEME_VISUAL_PROFILES[theme].promptEn,
    [clean(opts.city), REGION_BOTANY_PROFILES[region].promptEn].filter(Boolean).join(', '),
    'Target aspect '+ratio.join(':')+(ratio.length === 1 ? ':1' : '')+(zoneText ? '. Leave clear '+zoneText : '. Balanced composition'),
    [mode === 'restyle' ? restyleDirective[strength] : 'Original photograph.', clean(opts.description, 1000), constraint].filter(Boolean).join(' '),
    QUALITY_BOOSTERS,
  ];
  const override = clean(opts.promptOverride, 5500);
  const positive = override ? [override, clean(opts.description,1000), sections[3], mode === 'restyle' && restyleDirective[strength], constraint].filter(Boolean).join('\n') : sections.join('\n');
  const negative = [clean(opts.extraNegative, 500), UNIVERSAL_NEGATIVE_PROMPT].filter(Boolean).join(', ');
  return { positive, negative, sections, safeZones, promptMeta: { theme, region, slideType: type, coverLayout: layout, aspect, mode,
    strength: mode === 'restyle' ? strength : null, material, tier, positive, negative, safeZones } };
}
