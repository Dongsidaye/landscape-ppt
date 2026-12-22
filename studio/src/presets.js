/* ==========================================================================
   13 类母版新增默认数据 + T09 7 类分析图全原生矢量预设 (0..100 归一化坐标)
   图例项 (legendLines) 与 矢量对象 (vectors) 通过 legendId 严格闭环绑定
   前后端共享同一份矢量坐标模型 -> 保证 Studio SVG 与 OOXML a:custGeom 1:1 一致
   ========================================================================== */

export const DEFAULT_IMAGE_ADJUST = {
  x: 50,
  y: 50,
  zoom: 1,
  opacity: 100,
  saturate: 100,
  brightness: 100,
  contrast: 100,
};

export const T01_COVER_LAYOUTS = [
  { id: 'classic', label: '经典阶梯金线', desc: '公司标准右置双行标题 + 阶梯金翼 + 通栏金线' },
  { id: 'editorial-left', label: '左置刊排竖轴', desc: '建筑画册非对称排版，左侧细金竖轴+标题，右侧留白突出主体建筑' },
  { id: 'cinema-bottom', label: '底置全景宽幅', desc: '顶部极简留白最大化展示氛围大片，底部横贯金线与宏大双行主标' },
];

export const T08_AUDIENCE_PRESETS = [
  {
    id: 'luxury-elite',
    label: '塔尖豪宅 · 城市财富精英',
    tag: '高端顶豪 / 终极改善',
    pillars: [
      { hd: '功能需求', bd: '高定私享功能模块 & 酒店式隐奢配套资源' },
      { hd: '审美需求', bd: '克制细腻奢石工艺 & 地标级艺术符号表达' },
      { hd: '精神需求', bd: '在地文化身份认同 & 塔尖圈层隐贵归属感' },
    ],
    labels: ['城市财富阶层', '企业精英人士', '行业塔尖人群', '私宴圈层社交', '酒店式归家礼序', '隐奢森居生活'],
    images: [1, 2, 3, 4, 5, 6].map((i) => `library/audiences/luxury-elite/0${i}.jpg`),
  },
  {
    id: 'young-family',
    label: '改善亲子 · 青年三口/二胎家庭',
    tag: '主流改善 / 成长型家庭',
    pillars: [
      { hd: '亲子成长', bd: '分龄全维自然童梦乐园 & 家门口的春知自然学堂' },
      { hd: '看护社交', bd: '林下轻咖看护坐区 & 邻里妈妈茶歇友好聚场' },
      { hd: '归家效率', bd: '全天候无雨连廊体系 & 安全人车分流归家流线' },
    ],
    labels: ['年轻精英父母', '全龄亲子互动', '自然美育学堂', '林下看护水吧', '阳光草坪露营', '安全无忧归家'],
    images: [1, 2, 3, 4, 5, 6].map((i) => `library/audiences/young-family/0${i}.jpg`),
  },
  {
    id: 'multi-gen',
    label: '三代同堂 · 全龄舒居改善',
    tag: '大平层 / 多代同住',
    pillars: [
      { hd: '长者康养', bd: '无障碍微高差漫步道 & 阳光棋弈品茗疗愈花园' },
      { hd: '中青舒压', bd: '400m 夜光森氧跑道 & 宅间静谧冥想会客廊架' },
      { hd: '幼龄探索', bd: '安全无动力微地形游乐 & 亲自然科普种植园' },
    ],
    labels: ['长者康养漫步', '全家草坪聚会', '林下品茗棋弈', '青年夜跑健身', '儿童自然科普', '静谧宅间花园'],
    images: [1, 2, 3, 4, 5, 6].map((i) => `library/audiences/multi-gen/0${i}.jpg`),
  },
  {
    id: 'urban-elite',
    label: '都市新贵 · 科创与高阶白领',
    tag: '核心城区 / 品质轻奢',
    pillars: [
      { hd: '松弛微度假', bd: '下楼即达的水院微度假场景，快速切换工作与生活' },
      { hd: '轻社交场域', bd: '户外共享咖啡水吧、林下轻办公与艺术打卡节点' },
      { hd: '宠友与运动', bd: '专属萌宠社交草坪、夜光热身环与高颜值夜航照明' },
    ],
    labels: ['科创青年精英', '林下轻奢办公', '水院森氧度假', '艺文打卡水院', '都市夜跑活力', '精奢酒店门厅'],
    images: [1, 2, 3, 4, 5, 6].map((i) => `library/audiences/urban-elite/0${i}.jpg`),
  },
  {
    id: 'resort-vacation',
    label: '文旅康养 · 度假旅居第二居所',
    tag: '山海湖林 / 度假康养',
    pillars: [
      { hd: '在地自然', bd: '顺应原生山水肌理与季相林木，最大化引景入园' },
      { hd: '慢享疗愈', bd: '汤泉水庭、观景挑台与五感芳香疗愈步道体验' },
      { hd: '松弛美学', bd: '低维护原木石材肌理，营造去都市化的松弛度假感' },
    ],
    labels: ['山水静谧隐居', '滨水观景挑台', '森氧康养漫步', '滨海度假水景', '四季花境疗愈', '云栖林海秘境'],
    images: [1, 2, 3, 4, 5, 6].map((i) => `library/audiences/resort-vacation/0${i}.jpg`),
  },
  {
    id: 'rigid-upgrade',
    label: '品质首置 · 年轻刚改与潮流社区',
    tag: '高颜高性价比 / 活力住区',
    pillars: [
      { hd: '超高颜值', bd: '聚焦主入口门厅与中心草坪高溢价界面，拉满辨识度' },
      { hd: '活力运动', bd: '羽球场、滑板趣味角与复合环形跑道，释放年轻活力' },
      { hd: '烟火街区', bd: '街角口袋公园串联商业外摆，打造高活跃度共享界面' },
    ],
    labels: ['年轻首置客群', '潮流口袋公园', '复合活力球场', '林下邻里聚场', '高颜礼仪门头', '精工低维绿化'],
    images: [1, 2, 3, 4, 5, 6].map((i) => `library/audiences/rigid-upgrade/0${i}.jpg`),
  },
];

export const ARCHETYPE_CATALOG = [
  { type: 'T01', name: '封面页', en: 'Cover', desc: '全屏氛围底图 + 3 种高定版式（经典阶梯金线/左置刊排/底置宽幅）+ Logo' },
  { type: 'T02', name: '目录页', en: 'TOC', desc: '下半底图羽化 + 壹~伍总纲（与 T03 章节自动联动）' },
  { type: 'T03', name: '一级章节页', en: 'Chapter', desc: '圆角暗金徽章 + 分散标题 + 1pt横线 + 英文副标' },
  { type: 'T04', name: '二级分区页', en: 'Sub-Divider', desc: '上半61.7%横幅图 + 下半纯黑居中分区标题' },
  { type: 'T05A', name: '纯文评审纪要', en: 'Minutes Text', desc: '双栏深底评审意见 + 金色回复' },
  { type: 'T05B', name: '图文闭环', en: 'Minutes Matrix', desc: '三栏图文闭环：意见 + 回复 + 修改前后双图对照' },
  { type: 'T06', name: '设计调整对比', en: 'Revision Compare', desc: '会议纪要连续大幅对比：左右 50/50 或上下宽幅呈现修改前 vs 调整后' },
  { type: 'T07A', name: '意境概念海报', en: 'Concept Hero', desc: '居中氛围图三向羽化 + 80pt宋体重字案名' },
  { type: 'T07B', name: '四列文化基因', en: 'Cultural DNA', desc: '四列等高竖图 + 书名号宋体关键词 + 四字短评' },
  { type: 'T08', name: '客群与定位分析', en: 'Audience Analysis', desc: '左30%三层需求柱 + 右70%六图意向，内置 6 大住宅客群预设一键切换' },
  { type: 'T09', name: '总平面与分析图', en: 'Masterplan', desc: '左单列图例 + 右彩平内置指北针比例尺 + 落标/闭环画动线' },
  { type: 'T10', name: '效果图+视点小图', en: 'Hero Render', desc: '全出血效果图 + 右下可局部放大彩平与旋转视角锥' },
  { type: 'T11A', name: '专项选型拼板', en: 'Spec Mosaic', desc: '2~8张图自由批量上传自动重排网格 + 底栏说明' },
  { type: 'T11B', name: '地域苗木矩阵', en: 'Plant Matrix', desc: '三行色块分类 + 按项目所在地自动适配本土植物库' },
  { type: 'T12', name: '成本/配置表格', en: 'Data Table', desc: '支持直接粘贴 Excel 或导入 .xlsx/.csv + 双态切换' },
  { type: 'T13', name: '封底致谢页', en: 'Ending', desc: '居中感谢聆听 / HOPE YOU LIKE IT + 品牌 Logo' },
  { type: 'T14', name: '区位与基地解读', en: 'Site Context', desc: '左60%区位红线大图 + 右36%建筑刊排指标带或上传规划表格/图纸截图' },
  { type: 'T15', name: '产品策略价值柱', en: 'Strategy Pillars', desc: '3~5列竖向策略柱（编号+氛围竖图+核心主张），适配五大升级/产品诉求' },
  { type: 'T16', name: '节点放大平面', en: 'Node Plan', desc: '左64%节点彩平（内置指北针比例尺+面积指标条）+ 右32%双意向详图' },
  { type: 'T_IMPORT', name: '旧PPT保真页', en: 'Imported', desc: '自历史 .pptx 逆向导入的保真可编辑页面', hiddenInCreate: true },
];

export const T09_VECTOR_PRESETS = {
  plan: {
    titleZh: '景观平面', titleEn: 'DESIGN PLAN', dim: false, legendTitle: '丨图例说明',
    legendLines: [], vectors: []
  },
  structure: {
    titleZh: '景观结构', titleEn: 'LANDSCAPE STRUCTURE', dim: true, legendTitle: '丨空间骨架',
    legendLines: [
      { id: 'lg-str-park', kind: 'zone', color: '#92D050', width: 2, dash: 'sysDash', fillAlpha: 22, visible: true, label: '一园 · 全维流动核芯园' },
      { id: 'lg-str-cor', kind: 'line', color: '#00B0F0', width: 6, dash: 'solid', arrow: true, visible: true, label: '双廊 · 归家风雨廊 + 滨水廊' },
      { id: 'lg-str-core', kind: 'zone', color: '#FFFF00', width: 2, dash: 'solid', fillAlpha: 26, visible: true, label: '多芯 · 下沉水庭 / 童梦 / 草坪' },
      { id: 'lg-str-grp', kind: 'zone', color: '#8064A2', width: 2, dash: 'solid', fillAlpha: 38, visible: true, label: '组团 · 宅间林下疗愈花园' },
    ],
    vectors: [
      { id: 'v-str-1', legendId: 'lg-str-park', kind: 'zone', color: '#92D050', fillAlpha: 22, width: 2, dash: 'sysDash', points: [[25, 24], [69, 24], [72, 68], [26, 70]], label: '' },
      { id: 'v-str-2', legendId: 'lg-str-cor', kind: 'line', color: '#00B0F0', width: 6, dash: 'solid', arrow: true, points: [[76, 57], [49, 48], [28, 40]], label: '' },
      { id: 'v-str-3', legendId: 'lg-str-cor', kind: 'line', color: '#00B0F0', width: 6, dash: 'solid', arrow: false, points: [[82, 13], [84, 48], [79, 82]], label: '生息滨水廊' },
      { id: 'v-str-4', legendId: 'lg-str-core', kind: 'zone', color: '#FFFF00', fillAlpha: 26, width: 2, points: [[42, 42], [58, 42], [58, 54], [42, 54]], label: '核心下沉水庭' },
      { id: 'v-str-5', legendId: 'lg-str-core', kind: 'zone', color: '#FFFF00', fillAlpha: 24, width: 2, points: [[30, 31], [42, 31], [42, 40], [30, 40]], label: '浅水泳池芯' },
      { id: 'v-str-6', legendId: 'lg-str-grp', kind: 'zone', color: '#8064A2', fillAlpha: 38, width: 2, points: [[31, 56], [46, 56], [46, 65], [31, 65]], label: '童梦自然学堂' },
    ]
  },
  vehicle: {
    titleZh: '车行动线分析', titleEn: 'VEHICLE CIRCULATION', dim: true, legendTitle: '丨图例说明',
    legendLines: [
      { id: 'lg-veh-road', kind: 'line', color: '#4F81BD', width: 6, dash: 'sysDash', arrow: false, visible: true, label: '市政规划主干道' },
      { id: 'lg-veh-car', kind: 'line', color: '#F79646', width: 5, dash: 'solid', arrow: true, visible: true, label: '机动车入库主动线' },
      { id: 'lg-veh-ebike', kind: 'line', color: '#FF99CC', width: 4.5, dash: 'solid', arrow: true, visible: true, label: '非机动车入库流线' },
      { id: 'lg-veh-gate', kind: 'dot', color: '#FF00FF', width: 4, dash: 'solid', arrow: false, visible: true, label: '车行道闸 / 地库坡道口' },
    ],
    vectors: [
      { id: 'v-veh-1', legendId: 'lg-veh-road', kind: 'line', color: '#4F81BD', width: 6, dash: 'sysDash', points: [[88, 5], [88, 91], [10, 91]], label: '' },
      { id: 'v-veh-2', legendId: 'lg-veh-car', kind: 'line', color: '#F79646', width: 5, dash: 'solid', arrow: true, points: [[86, 80], [72, 80], [72, 70]], label: '' },
      { id: 'v-veh-3', legendId: 'lg-veh-car', kind: 'line', color: '#F79646', width: 5, dash: 'solid', arrow: true, points: [[86, 26], [73, 26], [73, 20]], label: '' },
      { id: 'v-veh-4', legendId: 'lg-veh-ebike', kind: 'line', color: '#FF99CC', width: 4.5, dash: 'solid', arrow: true, points: [[38, 89], [38, 76]], label: '' },
      { id: 'v-veh-5', legendId: 'lg-veh-gate', kind: 'dot', color: '#FF00FF', points: [[72, 70]], label: '南地库口' },
      { id: 'v-veh-6', legendId: 'lg-veh-gate', kind: 'dot', color: '#FF00FF', points: [[73, 20]], label: '北地库口' },
    ]
  },
  pedestrian: {
    titleZh: '人行动线分析', titleEn: 'PEDESTRIAN CIRCULATION', dim: true, legendTitle: '丨图例说明',
    legendLines: [
      { id: 'lg-ped-main', kind: 'line', color: '#FFC000', width: 5.5, dash: 'solid', arrow: true, dotStart: true, visible: true, label: '尊享仪式归家主轴' },
      { id: 'lg-ped-cor', kind: 'line', color: '#92D050', width: 4, dash: 'solid', arrow: false, visible: true, label: '无雨连廊与单元入户路' },
      { id: 'lg-ped-walk', kind: 'line', color: '#FF0180', width: 3.5, dash: 'sysDot', arrow: false, visible: true, label: '林下慢行微高差游步道' },
      { id: 'lg-ped-run', kind: 'line', color: '#00DDDD', width: 4, dash: 'sysDash', arrow: false, visible: true, label: '400m 全龄夜光跑道环' },
    ],
    vectors: [
      { id: 'v-ped-1', legendId: 'lg-ped-main', kind: 'line', color: '#FFC000', width: 5.5, dash: 'solid', arrow: true, dotStart: true, points: [[76, 57], [60, 51], [48, 47], [29, 40]], label: '' },
      { id: 'v-ped-2', legendId: 'lg-ped-cor', kind: 'line', color: '#92D050', width: 4, dash: 'solid', points: [[48, 47], [48, 30]], label: '' },
      { id: 'v-ped-3', legendId: 'lg-ped-cor', kind: 'line', color: '#92D050', width: 4, dash: 'solid', points: [[48, 47], [48, 67]], label: '' },
      { id: 'v-ped-4', legendId: 'lg-ped-run', kind: 'line', color: '#00DDDD', width: 4, dash: 'sysDash', points: [[24, 25], [70, 25], [71, 71], [25, 70], [24, 25]], label: '' },
      { id: 'v-ped-5', legendId: 'lg-ped-walk', kind: 'line', color: '#FF0180', width: 3.5, dash: 'sysDot', points: [[58, 52], [55, 64], [43, 63], [31, 49]], label: '' },
    ]
  },
  fire: {
    titleZh: '消防分析', titleEn: 'FIRE ACCESS ANALYSIS', dim: true, legendTitle: '丨图例说明',
    legendLines: [
      { id: 'lg-fire-loop', kind: 'line', color: '#C00000', width: 8, dash: 'solid', arrow: false, visible: true, label: '消防环形车道（宽≥4.0m）' },
      { id: 'lg-fire-pad', kind: 'zone', color: '#FFBF00', width: 2, dash: 'solid', fillAlpha: 46, visible: true, label: '消防登高操作场地' },
      { id: 'lg-fire-ent', kind: 'dot', color: '#FF0000', width: 4, dash: 'solid', visible: true, label: '消防车出入口（≥2处）' },
    ],
    vectors: [
      { id: 'v-fire-1', legendId: 'lg-fire-loop', kind: 'line', color: '#C00000', width: 8, dash: 'solid', points: [[20, 20], [71, 20], [76, 74], [22, 76], [20, 20]], label: '' },
      { id: 'v-fire-2', legendId: 'lg-fire-pad', kind: 'zone', color: '#FFBF00', fillAlpha: 46, width: 2, points: [[32, 17], [44, 17], [44, 21], [32, 21]], label: '登高面' },
      { id: 'v-fire-3', legendId: 'lg-fire-pad', kind: 'zone', color: '#FFBF00', fillAlpha: 46, width: 2, points: [[51, 17], [63, 17], [63, 21], [51, 21]], label: '' },
      { id: 'v-fire-4', legendId: 'lg-fire-pad', kind: 'zone', color: '#FFBF00', fillAlpha: 46, width: 2, points: [[31, 73], [43, 73], [43, 77], [31, 77]], label: '' },
      { id: 'v-fire-5', legendId: 'lg-fire-ent', kind: 'dot', color: '#FF0000', points: [[76, 58]], label: '东消防口' },
      { id: 'v-fire-6', legendId: 'lg-fire-ent', kind: 'dot', color: '#FF0000', points: [[22, 76]], label: '西消防口' },
    ]
  },
  boundary: {
    titleZh: '周界分析', titleEn: 'BOUNDARY & FENCE', dim: true, legendTitle: '丨图例说明',
    legendLines: [
      { id: 'lg-bnd-show', kind: 'line', color: '#FFC000', width: 5.5, dash: 'solid', visible: true, label: '形象展示面景墙（东/南侧）' },
      { id: 'lg-bnd-river', kind: 'line', color: '#00B050', width: 5.5, dash: 'solid', visible: true, label: '生息滨水通透栏杆（临河）' },
      { id: 'lg-bnd-wall', kind: 'line', color: '#FF00FF', width: 5.5, dash: 'solid', visible: true, label: '标准实墙+格栅（西/北侧）' },
      { id: 'lg-bnd-gate', kind: 'dot', color: '#FF0000', width: 4, dash: 'solid', visible: true, label: '人行/主入口智慧门禁' },
    ],
    vectors: [
      { id: 'v-bnd-1', legendId: 'lg-bnd-show', kind: 'line', color: '#FFC000', width: 5.5, dash: 'solid', points: [[16, 82], [79, 82], [79, 57]], label: '' },
      { id: 'v-bnd-2', legendId: 'lg-bnd-river', kind: 'line', color: '#00B050', width: 5.5, dash: 'solid', points: [[79, 57], [79, 14]], label: '' },
      { id: 'v-bnd-3', legendId: 'lg-bnd-wall', kind: 'line', color: '#FF00FF', width: 5.5, dash: 'solid', points: [[79, 14], [16, 14], [16, 82]], label: '' },
      { id: 'v-bnd-4', legendId: 'lg-bnd-gate', kind: 'dot', color: '#FF0000', points: [[79, 57]], label: '东主入口' },
    ]
  },
  green: {
    titleZh: '绿地率核算', titleEn: 'GREEN RATIO ANALYSIS', dim: true, legendTitle: '丨指标核算',
    legendLines: [
      { id: 'lg-grn-eff', kind: 'zone', color: '#50B3AC', width: 2.5, dash: 'solid', fillAlpha: 28, visible: true, label: '计入绿地率有效绿地' },
      { id: 'lg-grn-core', kind: 'zone', color: '#92D050', width: 3, dash: 'solid', fillAlpha: 42, visible: true, label: '核心集中绿地（≥1081㎡）' },
      { id: 'lg-grn-note', kind: 'line', color: '#F9D177', width: 3, dash: 'sysDash', visible: true, label: '结论：实测绿地率 35.01%' },
    ],
    vectors: [
      { id: 'v-grn-1', legendId: 'lg-grn-eff', kind: 'zone', color: '#50B3AC', fillAlpha: 28, width: 2.5, points: [[21, 23], [71, 23], [73, 71], [23, 73]], label: '' },
      { id: 'v-grn-2', legendId: 'lg-grn-core', kind: 'zone', color: '#92D050', fillAlpha: 42, width: 3, points: [[34, 39], [58, 39], [58, 59], [34, 59]], label: '绿地率 35.01%' },
    ]
  },
  elevation: {
    titleZh: '竖向标高分析', titleEn: 'ELEVATION & GRADING', dim: true, legendTitle: '丨竖向与放坡',
    legendLines: [
      { id: 'lg-elv-base', kind: 'dot', color: '#FFC000', width: 4, dash: 'solid', visible: true, label: '场地基准标高控制点 (±0.00)' },
      { id: 'lg-elv-slope', kind: 'line', color: '#00B0F0', width: 4.5, dash: 'solid', arrow: true, visible: true, label: '人行无障碍缓坡 (1.25%–2%)' },
      { id: 'lg-elv-sunk', kind: 'zone', color: '#8064A2', width: 2.5, dash: 'sysDash', fillAlpha: 34, visible: true, label: '下沉庭院 / 台地高差转换区' },
      { id: 'lg-elv-drain', kind: 'line', color: '#92D050', width: 3.5, dash: 'sysDot', arrow: true, visible: true, label: '场地雨水有组织汇水方向' },
    ],
    vectors: [
      { id: 'v-elv-1', legendId: 'lg-elv-sunk', kind: 'zone', color: '#8064A2', fillAlpha: 34, width: 2.5, dash: 'sysDash', points: [[40, 38], [60, 38], [60, 56], [40, 56]], label: '下沉 -3.6m' },
      { id: 'v-elv-2', legendId: 'lg-elv-slope', kind: 'line', color: '#00B0F0', width: 4.5, dash: 'solid', arrow: true, points: [[74, 54], [61, 49]], label: 'i=1.5%' },
      { id: 'v-elv-3', legendId: 'lg-elv-drain', kind: 'line', color: '#92D050', width: 3.5, dash: 'sysDot', arrow: true, points: [[28, 30], [39, 41]], label: '2%' },
      { id: 'v-elv-4', legendId: 'lg-elv-base', kind: 'dot', color: '#FFC000', points: [[75, 55]], label: '+0.45m' },
      { id: 'v-elv-5', legendId: 'lg-elv-base', kind: 'dot', color: '#FFC000', points: [[26, 29]], label: '+1.20m' },
    ]
  },
  utility: {
    titleZh: '设备管井与二改', titleEn: 'UTILITY & MODIFICATION', dim: true, legendTitle: '丨隐蔽美化管控',
    legendLines: [
      { id: 'lg-utl-scope', kind: 'zone', color: '#F79646', width: 3, dash: 'sysDash', fillAlpha: 18, visible: true, label: '景观二次改造与深化边界' },
      { id: 'lg-utl-vent', kind: 'dot', color: '#FF0000', width: 4, dash: 'solid', visible: true, label: '地库风井 / 空调管井美化点' },
      { id: 'lg-utl-box', kind: 'dot', color: '#FFC000', width: 4, dash: 'solid', visible: true, label: '变电箱 / 弱电井格栅隐蔽' },
      { id: 'lg-utl-pipe', kind: 'line', color: '#00DDDD', width: 4, dash: 'sysDot', visible: true, label: '综合管网退让与覆土校验带' },
    ],
    vectors: [
      { id: 'v-utl-1', legendId: 'lg-utl-scope', kind: 'zone', color: '#F79646', fillAlpha: 18, width: 3, dash: 'sysDash', points: [[19, 18], [78, 18], [78, 79], [19, 79]], label: '二改红线' },
      { id: 'v-utl-2', legendId: 'lg-utl-vent', kind: 'dot', color: '#FF0000', points: [[34, 48]], label: '风井格栅' },
      { id: 'v-utl-3', legendId: 'lg-utl-vent', kind: 'dot', color: '#FF0000', points: [[64, 34]], label: '采光井' },
      { id: 'v-utl-4', legendId: 'lg-utl-box', kind: 'dot', color: '#FFC000', points: [[74, 72]], label: '箱变隐蔽' },
      { id: 'v-utl-5', legendId: 'lg-utl-pipe', kind: 'line', color: '#00DDDD', width: 4, dash: 'sysDot', points: [[22, 74], [74, 74]], label: '' },
    ]
  },
  sightline: {
    titleZh: '视线与场景分析', titleEn: 'VIEW CORRIDOR & SCENES', dim: true, legendTitle: '丨视廊与价值点',
    legendLines: [
      { id: 'lg-vis-axis', kind: 'line', color: '#F9D177', width: 5.5, dash: 'solid', arrow: true, dotStart: true, visible: true, label: '归家礼仪核心对景视廊' },
      { id: 'lg-vis-open', kind: 'line', color: '#00B0F0', width: 4, dash: 'sysDash', arrow: true, visible: true, label: '楼栋首层通透观景视线' },
      { id: 'lg-vis-node', kind: 'zone', color: '#FF0180', width: 2.5, dash: 'solid', fillAlpha: 28, visible: true, label: '高价值情绪爆点 / 网红打卡芯' },
      { id: 'lg-vis-spot', kind: 'dot', color: '#FFFF00', width: 4, dash: 'solid', visible: true, label: '雕塑 / 特选主乔视觉焦点' },
    ],
    vectors: [
      { id: 'v-vis-1', legendId: 'lg-vis-axis', kind: 'line', color: '#F9D177', width: 5.5, dash: 'solid', arrow: true, dotStart: true, points: [[78, 56], [52, 48], [26, 40]], label: '主视廊' },
      { id: 'v-vis-2', legendId: 'lg-vis-open', kind: 'line', color: '#00B0F0', width: 4, dash: 'sysDash', arrow: true, points: [[48, 25], [48, 46]], label: '' },
      { id: 'v-vis-3', legendId: 'lg-vis-open', kind: 'line', color: '#00B0F0', width: 4, dash: 'sysDash', arrow: true, points: [[48, 72], [48, 52]], label: '' },
      { id: 'v-vis-4', legendId: 'lg-vis-node', kind: 'zone', color: '#FF0180', fillAlpha: 28, width: 2.5, points: [[42, 41], [58, 41], [58, 55], [42, 55]], label: '核心水院' },
      { id: 'v-vis-5', legendId: 'lg-vis-spot', kind: 'dot', color: '#FFFF00', points: [[52, 48]], label: 'IP主乔' },
    ]
  },
  scale: {
    titleZh: '空间尺度分析', titleEn: 'SPATIAL SCALE ANALYSIS', dim: true, legendTitle: '丨舒适尺度控制',
    legendLines: [
      { id: 'lg-scl-main', kind: 'line', color: '#F9D177', width: 5, dash: 'solid', arrow: true, dotStart: true, visible: true, label: '中央花园南向总面宽 (110m)' },
      { id: 'lg-scl-depth', kind: 'line', color: '#00DDDD', width: 4.5, dash: 'sysDash', arrow: true, dotStart: true, visible: true, label: '礼仪归家轴线进深 (68m)' },
      { id: 'lg-scl-lawn', kind: 'zone', color: '#92D050', width: 2.5, dash: 'solid', fillAlpha: 28, visible: true, label: '核心阳光草坪净宽 (≥32m)' },
      { id: 'lg-scl-yard', kind: 'line', color: '#F79646', width: 4, dash: 'sysDot', arrow: true, dotStart: true, visible: true, label: '宅间花园舒适进深 (18–24m)' },
    ],
    vectors: [
      { id: 'v-scl-1', legendId: 'lg-scl-main', kind: 'line', color: '#F9D177', width: 5, dash: 'solid', arrow: true, dotStart: true, points: [[24, 48], [72, 48]], label: '110m' },
      { id: 'v-scl-2', legendId: 'lg-scl-depth', kind: 'line', color: '#00DDDD', width: 4.5, dash: 'sysDash', arrow: true, dotStart: true, points: [[48, 22], [48, 72]], label: '68m' },
      { id: 'v-scl-3', legendId: 'lg-scl-lawn', kind: 'zone', color: '#92D050', fillAlpha: 28, width: 2.5, points: [[34, 36], [62, 36], [62, 58], [34, 58]], label: '32m × 24m' },
      { id: 'v-scl-4', legendId: 'lg-scl-yard', kind: 'line', color: '#F79646', width: 4, dash: 'sysDot', arrow: true, dotStart: true, points: [[28, 66], [42, 66]], label: '22m' },
    ]
  },
  visit: {
    titleZh: '示范区参观动线', titleEn: 'SHOWCASE VISIT ROUTE', dim: true, legendTitle: '丨看房体验动线',
    legendLines: [
      { id: 'lg-vst-vip', kind: 'line', color: '#FFC000', width: 5.5, dash: 'solid', arrow: true, dotStart: true, visible: true, label: 'VIP 销售看房主体验流线' },
      { id: 'lg-vst-loop', kind: 'line', color: '#FF0180', width: 4, dash: 'sysDash', arrow: true, visible: true, label: '实景示范区回游打卡动线' },
      { id: 'lg-vst-stop', kind: 'dot', color: '#00B0F0', width: 4, dash: 'solid', visible: true, label: '关键情绪触点 / 水吧停留点' },
      { id: 'lg-vst-back', kind: 'line', color: '#A6A6A6', width: 3.5, dash: 'sysDot', visible: true, label: '后勤与工程施工隔离边界' },
    ],
    vectors: [
      { id: 'v-vst-1', legendId: 'lg-vst-vip', kind: 'line', color: '#FFC000', width: 5.5, dash: 'solid', arrow: true, dotStart: true, points: [[80, 62], [65, 55], [50, 48], [38, 42]], label: '' },
      { id: 'v-vst-2', legendId: 'lg-vst-loop', kind: 'line', color: '#FF0180', width: 4, dash: 'sysDash', arrow: true, points: [[38, 42], [44, 60], [60, 62], [65, 55]], label: '' },
      { id: 'v-vst-3', legendId: 'lg-vst-stop', kind: 'dot', color: '#00B0F0', points: [[80, 62]], label: '①礼仪门厅' },
      { id: 'v-vst-4', legendId: 'lg-vst-stop', kind: 'dot', color: '#00B0F0', points: [[50, 48]], label: '②核心水院' },
      { id: 'v-vst-5', legendId: 'lg-vst-stop', kind: 'dot', color: '#00B0F0', points: [[38, 42]], label: '③样板入户' },
      { id: 'v-vst-6', legendId: 'lg-vst-back', kind: 'line', color: '#A6A6A6', width: 3.5, dash: 'sysDot', points: [[20, 28], [76, 28]], label: '施工隔离' },
    ]
  }
};

export const DRAW_STYLE_TEMPLATES = [
  { id: 'line-arrow', label: '箭头动线', kind: 'line', color: '#F79646', width: 5,   dash: 'solid',   arrow: true,  dotStart: false, fillAlpha: 34 },
  { id: 'line-solid', label: '实线廊道', kind: 'line', color: '#92D050', width: 4.5, dash: 'solid',   arrow: false, dotStart: false, fillAlpha: 34 },
  { id: 'line-dash',  label: '虚线流线', kind: 'line', color: '#00DDDD', width: 4,   dash: 'sysDash', arrow: false, dotStart: false, fillAlpha: 34 },
  { id: 'line-dot',   label: '点虚游步', kind: 'line', color: '#FF0180', width: 3.5, dash: 'sysDot',  arrow: false, dotStart: false, fillAlpha: 34 },
  { id: 'zone',       label: '分区色块', kind: 'zone', color: '#FFBF00', width: 2.5, dash: 'solid',   arrow: false, dotStart: false, fillAlpha: 36 },
  { id: 'dot',        label: '点位落标', kind: 'dot',  color: '#FF00FF', width: 4,   dash: 'solid',   arrow: false, dotStart: false, fillAlpha: 90 },
];

export const DRAW_STYLES = DRAW_STYLE_TEMPLATES;

export function createSlideTemplate(type, deck, library) {
  const id = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const g = deck.global || {};
  const regKey = deck.meta?.region || 'east';
  const regObj = library?.plants?.[regKey] || Object.values(library?.plants || {})[0];

  const templates = {
    T01: { layout: 'classic', useGlobalBgAdjust: true, titleLine1: deck.meta?.title || '项目名称', titleLine2: deck.meta?.stage || '景观概念方案', subtitleEn: 'LANDSCAPE CONCEPTUAL DESIGN', bg: g.backdropCover || 'library/covers/01_现代山林暗调.jpg', bgFocal: { ...DEFAULT_IMAGE_ADJUST } },
    T02: { useGlobalBgAdjust: true, titleZh: '目录', titleEn: 'CONTENT', autoSyncChapters: true, bg: g.backdropDivider || 'library/covers/06_静谧水庭光影.jpg', bgFocal: { ...DEFAULT_IMAGE_ADJUST }, items: [{ num: '壹', name: '景观理念溯源', en: 'PROJECT INTERPRETATION' }] },
    T03: { useGlobalBgAdjust: true, badge: '壹', titleZh: '新章节标题', subtitleEn: 'LANDSCAPE CONCEPTUAL PLAN SKETCHES', bg: g.backdropDivider || 'library/covers/02_江南水韵夜色.jpg', bgFocal: { ...DEFAULT_IMAGE_ADJUST } },
    T04: { useGlobalBgAdjust: true, titleZh: '展示区 | 节点分区', subtitleEn: 'LANDSCAPE CONCEPTUAL PLAN SKETCHES', bg: g.backdropDivider || 'library/covers/06_静谧水庭光影.jpg', bgFocal: { ...DEFAULT_IMAGE_ADJUST } },
    T05A: { titleZh: '会议纪要', titleEn: 'MEETING MINUTES', leftSession: '评审会意见记录：', leftItems: [{ q: '1. 请填写评审意见条目', a: '回复：已按意见落实修改' }], rightSession: '深化协同事项：', rightItems: [{ q: '2. 请填写深化要点', a: '回复：已协同建筑精装落地' }] },
    T05B: { titleZh: '会议纪要', titleEn: 'REVIEW CLOSURE', batchLabel: '终稿闭环 P1-6：', cards: Array.from({ length: 6 }, (_, i) => ({ q: `${i + 1}. 请填写修改意见`, a: '回复：已落实优化', before: 'library/samples/compare_before.jpg', after: 'library/samples/compare_after.jpg', beforeFocal: { ...DEFAULT_IMAGE_ADJUST }, afterFocal: { ...DEFAULT_IMAGE_ADJUST } })) },
    T06: { titleZh: '设计调整对比', titleEn: 'DESIGN REVISION COMPARISON', orientation: 'horizontal', left: { cap: '修改前 · 原评审方案', img: 'library/samples/compare_before.jpg', focal: { ...DEFAULT_IMAGE_ADJUST }, note: '评审意见：原方案痛点与需调整要点说明' }, right: { cap: '调整后 · 深化闭环方案', img: 'library/samples/compare_after.jpg', focal: { ...DEFAULT_IMAGE_ADJUST }, note: '调整落实：优化后空间体验、尺度和造价收益说明' } },
    T07A: { titleZh: '景观理念', titleEn: 'PROJECT INTERPRETATION', heroTitle: '诗意案名', heroSub: '一句精炼核心空间主张', heroEn: 'LANDSCAPE POETIC STATEMENT', bg: 'library/samples/concept_hero_bg.jpg', bgFocal: { ...DEFAULT_IMAGE_ADJUST } },
    T07B: { titleZh: '元素提炼', titleEn: 'PROJECT INTERPRETATION', cards: [1, 2, 3, 4].map((i) => ({ img: `library/samples/dna_${i}.jpg`, kw: `「核心基因${i}」`, desc: '四字转译', focal: { ...DEFAULT_IMAGE_ADJUST } })) },
    T08: { titleZh: '客群分析', titleEn: 'AUDIENCE PROFILE', audiencePreset: 'luxury-elite', pillars: T08_AUDIENCE_PRESETS[0].pillars.map((p) => ({ ...p })), gallery: T08_AUDIENCE_PRESETS[0].labels.map((lbl, i) => ({ img: T08_AUDIENCE_PRESETS[0].images[i], label: lbl, focal: { ...DEFAULT_IMAGE_ADJUST } })) },
    T09: { titleZh: '景观平面', titleEn: 'DESIGN PLAN', mode: 'plan', dim: false, useGlobalPlan: true, legendTitle: '丨图例说明', cartouchePos: 'br', planImg: g.masterplanImg || 'library/samples/masterplan_main.jpg', planFocal: { ...DEFAULT_IMAGE_ADJUST }, pins: [{ num: 1, label: '人行主入口', x: 70, y: 80 }, { num: 2, label: '核心水庭', x: 55, y: 50 }], legendLines: [], vectors: [] },
    T10: { titleZh: '示范区 · 效果表达', titleEn: 'LANDSCAPE DESIGN', heroImg: 'library/samples/hero_render.jpg', heroFocal: { ...DEFAULT_IMAGE_ADJUST }, showNote: true, noteTitle: '节点名称 · 氛围定位', noteBody: '填写本视角空间设计亮点与材质植物营造说明。', useGlobalMinimap: true, minimapImg: g.masterplanImg || 'library/samples/masterplan_main.jpg', zoom: 1.8, panX: 55, panY: 55, coneX: 50, coneY: 50, coneAngle: -30, disclaimer: '概念设计仅供参考' },
    T11A: { titleZh: '专项设计 - 铺装', titleEn: 'SPECIALIZED DESIGN', count: 5, items: (library?.specs?.['铺装'] || []).slice(0, 5).map((x) => ({ img: x.img, label: x.label, focal: { ...DEFAULT_IMAGE_ADJUST } })) },
    T11B: { titleZh: '专项设计 - 苗木', titleEn: 'PLANTING SELECTION', region: regObj?.id || 'east', regionLabel: regObj?.name || '华东 · 江浙沪', rows: regObj ? regObj.rows.map((r) => ({ ...r, items: r.items.slice(0, r.cat === '林带树' ? 5 : 4).map((x) => ({ ...x })) })) : [] },
    T12: { titleZh: '成本概算', titleEn: 'COST ESTIMATION', mode: 'cost', summaryTitle: '景观目标成本汇总表', summaryRows: [['项目分区', '单位', '面积', '估算单方', '合价(万)', '目标单方'], ['展示区景观', '㎡', '5,000', '1,200', '600.0', '1,250'], ['合计', '㎡', '5,000', '1,200', '600.0', '1,250']], leftTitle: '展示区设计成本估算表', leftRows: [['序号', '分项工程', '工程量', '单位', '单价', '合价(万)'], ['1', '硬质铺装', '2,500', '㎡', '620', '155.0']], rightTitle: '大区设计成本估算表', rightRows: [['序号', '分项工程', '工程量', '单位', '单价', '合价(万)'], ['1', '大区园路', '8,000', '㎡', '360', '288.0']], darkTitle: '分期成本策略明细', darkRows: [['分区', '面积', '测算单方', '目标单方', '合计'], ['展示区', '5,000', '1,200', '1,250', '600.0']], bars: [{ label: '入口门头', range: '1,500-1,800 元/㎡', pct: 92 }, { label: '核心水庭', range: '1,000-1,300 元/㎡', pct: 72 }], strategyNote: '由外及内梯度投入，平衡溢价与单方成本。' },
    T13: { useGlobalBgAdjust: true, titleZh: '感谢聆听', titleEn: 'HOPE YOU LIKE IT', bg: g.backdropEnding || 'library/covers/02_江南水韵夜色.jpg', bgFocal: { ...DEFAULT_IMAGE_ADJUST } },
    T14: {
      titleZh: '区位与基地解读', titleEn: 'SITE & CONTEXT ANALYSIS',
      rightMode: 'editorial',
      siteTag: 'SITE DOSSIER · 01',
      mapImg: g.masterplanImg || 'library/samples/masterplan_main.jpg', mapFocal: { ...DEFAULT_IMAGE_ADJUST },
      mapCaption: 'FIG.01 — 基地紧邻城市水系与主干道，围合式中央大花园具备高溢价森居基底',
      tableImg: '',
      tableFit: 'contain',
      tableFocal: { ...DEFAULT_IMAGE_ADJUST },
      tableCaption: '规划经济技术指标表 / 控制性规划图纸',
      sectionTitle: '场地基因与规划研判',
      kpis: [
        { val: '20,300㎡', lbl: '景观设计面积' },
        { val: '40.0%', lbl: '规划绿地率' },
        { val: '110m', lbl: '中央花园面宽' },
        { val: '3.7km', lbl: '距城市核心' },
      ],
      points: [
        { hd: '区位交通与水脉优势', bd: '双主干道交汇，15分钟通达高铁枢纽与核心商圈，临河界面具备引水入园的稀缺生态价值。' },
        { hd: '建筑围合与大尺度格局', bd: '建筑呈大围合释放完整中央大花园，楼间距开阔，可承载礼仪水院与全龄森居复合场景。' },
        { hd: '高差化解与覆土破局', bd: '以台地微地形与下沉立体水院消化南侧市政道路高差及顶板覆土限制，变不利因素为视觉爆点。' },
      ],
    },
    T15: {
      titleZh: '产品策略体系', titleEn: 'PRODUCT UPGRADE STRATEGY',
      count: 4,
      pillars: [
        { num: '01', title: '礼序归家', en: 'CEREMONIAL ARRIVAL', img: 'library/samples/dna_1.jpg', desc: '三重归家序列：酒店式落客门厅 → 下沉内庭水院 → 精装单元门厅，拉满尊崇仪式感。', focal: { x: 50, y: 50, zoom: 1 } },
        { num: '02', title: '隐奢美学', en: 'QUIET LUXURY', img: 'library/samples/dna_2.jpg', desc: '精选奢石景墙、拉丝古铜金属与微光格栅，以克制细腻的材质工艺诠释高定格调。', focal: { x: 50, y: 50, zoom: 1 } },
        { num: '03', title: '森氧公园', en: 'FOREST PARK', img: 'library/samples/dna_3.jpg', desc: '以中央大草坪与特选造型主乔为骨架，营造松弛疗愈的微度假林下生活场域。', focal: { x: 50, y: 50, zoom: 1 } },
        { num: '04', title: '全龄聚场', en: 'ALL-AGE COMMUNITY', img: 'library/samples/dna_4.jpg', desc: '融合童梦自然学堂、邻里水吧与林下健身环，打造生态友好与全龄友好的活力住区。', focal: { x: 50, y: 50, zoom: 1 } },
        { num: '05', title: '内外渗透', en: 'SEAMLESS INTERFACE', img: 'library/samples/aud_1.jpg', desc: '打通街区商业灰空间与园区内部慢行系统，实现自然景观向城市界面的柔和延展。', focal: { x: 50, y: 50, zoom: 1 } },
      ],
    },
    T16: {
      titleZh: '核心水院 · 放大平面', titleEn: 'NODE ENLARGED MASTERPLAN',
      planImg: g.masterplanImg || 'library/samples/masterplan_main.jpg', planFocal: { x: 52, y: 48, zoom: 1.45 },
      cartouchePos: 'br',
      kpis: [
        { val: '610㎡', lbl: '节点总面积' },
        { val: '181㎡', lbl: '跌水水景' },
        { val: '211㎡', lbl: '疏林绿化' },
        { val: '218㎡', lbl: '奢石铺装' },
      ],
      noteTitle: '丨节点空间营造策略',
      noteBody: '依托下沉高差营造双层立体水院，上部连廊对景悬瀑，下部林泉水吧可坐可赏，实现步移景异的微度假归家体验。',
      details: [
        { img: 'library/samples/compare_after.jpg', cap: '节点意向 01 · 下沉镜水面与叠水景墙', focal: { x: 50, y: 50, zoom: 1 } },
        { img: 'library/samples/hero_render.jpg', cap: '节点意向 02 · 风雨连廊与林下会客水吧', focal: { x: 50, y: 50, zoom: 1 } },
      ],
    },
  };
  return { id, type, hidden: false, data: templates[type] || {} };
}
