#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { scanLibrary, DEFAULT_LIBRARY_DIR } from './library.mjs';

export function buildDefaultDeck({
  title = '绍兴柯桥区鉴水路TOD地块',
  stage = '项目B地块景观深化方案',
  footerEn = 'LANDSCAPE CONCEPT PLAN FOR THE RESIDENTIAL PLOT',
  region = 'east',
  theme = 'black-gold',
  libraryDir = DEFAULT_LIBRARY_DIR,
} = {}) {
  const lib = scanLibrary(libraryDir);
  const regData = lib.plants[region] || lib.plants.east || Object.values(lib.plants)[0];

  return {
    version: 2,
    meta: { title, stage, footerEn, region: regData?.id || region },
    global: {
      theme,
      backdropPreset: '01_现代山林暗调',
      backdropCover: 'library/covers/01_现代山林暗调.jpg',
      backdropDivider: 'library/covers/06_静谧水庭光影.jpg',
      backdropEnding: 'library/covers/02_江南水韵夜色.jpg',
      backdropFocal: { x: 50, y: 50, zoom: 1, opacity: 100, saturate: 100, brightness: 100, contrast: 100 },
      masterplanImg: 'library/samples/masterplan_main.jpg',
      logoMode: 'great-landscape',
      customLogo: '',
    },
    history: {
      images: [],
    },
    slides: [
      {
        id: 's-01', type: 'T01', hidden: false,
        data: {
          titleLine1: title,
          titleLine2: stage,
          subtitleEn: 'LANDSCAPE CONCEPTUAL DESIGN OF JIANSHUI ROAD TOD PLOT B',
          bg: 'library/covers/01_现代山林暗调.jpg',
          bgFocal: { x: 50, y: 50, zoom: 1 },
        }
      },
      {
        id: 's-02', type: 'T02', hidden: false,
        data: {
          titleZh: '目录',
          titleEn: 'CONTENT',
          autoSyncChapters: true,
          bg: 'library/covers/06_静谧水庭光影.jpg',
          items: [
            { num: '壹', name: '景观理念溯源', en: 'PROJECT INTERPRETATION' },
            { num: '贰', name: '总体策略分析', en: 'MASTER STRATEGY' },
            { num: '叁', name: '美学启航展示', en: 'DEMONSTRATION AREA' },
            { num: '肆', name: '大区场景解析', en: 'RESIDENTIAL GARDEN' },
            { num: '伍', name: '专项设计落位', en: 'SPECIALIZED DESIGN' },
          ]
        }
      },
      {
        id: 's-03', type: 'T03', hidden: false,
        data: {
          badge: '壹',
          titleZh: '景观理念溯源',
          subtitleEn: 'LANDSCAPE CONCEPTUAL PLAN SKETCHES',
          bg: 'library/covers/02_江南水韵夜色.jpg',
        }
      },
      {
        id: 's-04', type: 'T04', hidden: false,
        data: {
          titleZh: '展示区 | 下沉庭院',
          subtitleEn: 'LANDSCAPE CONCEPTUAL PLAN SKETCHES',
          bg: 'library/covers/06_静谧水庭光影.jpg',
        }
      },
      {
        id: 's-05', type: 'T05A', hidden: false,
        data: {
          titleZh: '会议纪要',
          titleEn: 'MEETING MINUTES',
          leftSession: '260107 现场方案评审会：',
          leftItems: [
            { q: '1. 可借鉴标杆项目下沉庭院空间尺度关系及高端材色搭配，强化入口二层屋顶花园的视觉价值感体验；', a: '回复：已按屋顶花园拓展延伸滨水景观界面落实深化。' },
            { q: '2. 需统筹考虑楼王架空层如何衔接前后两个主题园区的关系，非主题架空层考虑独享围合小院落位；', a: '回复：已落实楼王前后花园主题化，架空层小院采用围合式营造。' },
            { q: '3. 东侧红线周界采用生息街区边界手法柔和融合，河道绿带需兼顾营销期展示氛围与交付后日常使用；', a: '回复：已围绕「水与织」全域协同完成三轮修改闭环。' },
            { q: '4. 绿带区域单方成本需严格控制在 1000 元/㎡ 以内，同步减少高维护水景比例；', a: '回复：已按目标成本测算核减硬景体量，单方可控。' },
          ],
          rightSession: '260213 三专业协同深化会：',
          rightItems: [
            { q: '5. 滨江路侧营造园区内道化处理手法，人车交界面均需设置地面材质变化或安全提示，配合减速带；', a: '回复：已与建筑、交通专业协同落实人车分流安全警示体系。' },
            { q: '6. 儿童活动区器械选型优先以成品蹦床、地形组合为主，周边补充家长固定看护坐墙；', a: '回复：已取消冗余大型定制器械，强化微地形互动与看护落座区。' },
            { q: '7. 消防登高面结合羽球场与铺装模数一体化软化处理，确保满足规范同时不破坏度假氛围；', a: '回复：已在专项登高面章节完成完整拼花与软装组合方案。' },
            { q: '8. 全区绿地率按最严格景观口径复核须满足 ≥35.0% 规划红线要求；', a: '回复：缩减硬质与打散次园路铺装后，实测绿地率达 35.01%。' },
          ],
        }
      },
      {
        id: 's-06', type: 'T05B', hidden: false,
        data: {
          titleZh: '会议纪要',
          titleEn: 'REVIEW CLOSURE',
          batchLabel: '260327 终稿闭环 P1-6：',
          cards: [
            { q: '1. 路口转角水景雕塑可取消，将 LOGO 移至上层水台并适当放大标识尺度', a: '回复：按照去雕塑、调整水台、提升标识方式完成优化', before: 'library/samples/min_b1.jpg', after: 'library/samples/min_a1.jpg' },
            { q: '2. 屋顶第五立面构成精致度需进一步提升，减少大块杂乱碎石', a: '回复：已优化屋顶几何模数与绿篱收边，提升高层俯瞰观感', before: 'library/samples/min_b2.jpg', after: 'library/samples/compare_after.jpg' },
            { q: '3. 滨水公园栈道过于曲折，部分转折需拉直以提升日常通行舒适度', a: '回复：已按简化流线方式调整栈道半径与观景挑台位置', before: 'library/samples/min_b3.jpg', after: 'library/samples/min_b4.jpg' },
            { q: '4. 东入口灰空间水景形态需与建筑天花镂空严格对位，台阶关系再推敲', a: '回复：已依据建筑最新天花投影边界完成对位及台阶微调', before: 'library/samples/min_b5.jpg', after: 'library/samples/min_a1.jpg' },
            { q: '5. 庭院外摆区适度缩减水景面积以控制成本与后期运维，增配户外软装', a: '回复：已按静谧林下休闲区方案替换，降低后期水处理运维', before: 'library/samples/compare_before.jpg', after: 'library/samples/compare_after.jpg' },
            { q: '6. 私宴厅外侧提升庄园花园氛围，控制东侧临边乔木高度不遮挡门头立面', a: '回复：兼顾室内私密与展示看面，已采用通透分枝点乔木与花境组合', before: 'library/samples/min_b2.jpg', after: 'library/samples/min_b5.jpg' },
          ]
        }
      },
      {
        id: 's-07', type: 'T06', hidden: false,
        data: {
          titleZh: '设计调整对比',
          titleEn: 'DESIGN REVISION COMPARISON',
          orientation: 'horizontal',
          left: {
            cap: '修改前 · 原评审方案（孤植树 + 大面镜面水景）',
            img: 'library/samples/compare_before.jpg',
            focal: { x: 50, y: 50, zoom: 1, opacity: 100, saturate: 100, brightness: 100, contrast: 100 },
            note: '评审问题：二进院硬质水面占比偏大、冬季枯水期视觉单调，且前期造价与物业常年水循环运维成本偏高。'
          },
          right: {
            cap: '调整后 · 深化闭环方案（花池跌水 + 轻海派雕塑）',
            img: 'library/samples/compare_after.jpg',
            focal: { x: 50, y: 50, zoom: 1, opacity: 100, saturate: 100, brightness: 100, contrast: 100 },
            note: '调整落实：增加绿化树池与多层次跌水听觉体验，降低水面占比约 28%，兼顾归家礼序感与全季绿化观赏度。'
          }
        }
      },
      {
        id: 's-08', type: 'T07A', hidden: false,
        data: {
          titleZh: '景观理念',
          titleEn: 'PROJECT INTERPRETATION',
          heroTitle: '锦月文华',
          heroSub: '以水为引　以织为脉',
          heroEn: 'WATER AS THE GUIDE · WEAVING AS THE VEIN',
          bg: 'library/samples/concept_hero_bg.jpg',
          bgFocal: { x: 50, y: 50, zoom: 1 },
        }
      },
      {
        id: 's-09', type: 'T07B', hidden: false,
        data: {
          titleZh: '元素提炼',
          titleEn: 'PROJECT INTERPRETATION',
          cards: [
            { img: 'library/samples/dna_1.jpg', kw: '「江南春水」', desc: '在地肌理', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/dna_2.jpg', kw: '「四经绞罗」', desc: '骨架搭建', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/dna_3.jpg', kw: '「越罗杯纹」', desc: '符号传承', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/dna_4.jpg', kw: '「越罗五色」', desc: '传统色彩', focal: { x: 50, y: 50, zoom: 1 } },
          ]
        }
      },
      {
        id: 's-10', type: 'T08', hidden: false,
        data: {
          titleZh: '客群分析',
          titleEn: 'PROJECT INTERPRETATION',
          pillars: [
            { hd: '功能需求', bd: '奢华功能模块 & 顶端定制资源' },
            { hd: '审美需求', bd: '极致化细节 & 视觉符号化表达' },
            { hd: '精神需求', bd: '传承文化身份 & 标识圈层价值' },
          ],
          gallery: [
            { img: 'library/samples/aud_1.jpg', label: '城市财富阶层', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/aud_2.jpg', label: '企业精英人士', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/aud_3.jpg', label: '行业塔尖人士', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/aud_4.jpg', label: '圈层社交', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/aud_5.jpg', label: '品质生活', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/aud_6.jpg', label: '居住改善', focal: { x: 50, y: 50, zoom: 1 } },
          ]
        }
      },
      {
        id: 's-11', type: 'T09', hidden: false,
        data: {
          titleZh: '景观平面',
          titleEn: 'DESIGN PLAN',
          mode: 'plan',
          dim: false,
          legendTitle: '丨图例说明',
          cartouchePos: 'br',
          useGlobalPlan: true,
          planImg: 'library/samples/masterplan_main.jpg',
          planFocal: { x: 50, y: 50, zoom: 1 },
          pins: [
            { num: 1, label: '街角口袋花园', x: 70, y: 82 },
            { num: 2, label: '文化归家广场', x: 80, y: 66 },
            { num: 3, label: '仪式落客前院', x: 73, y: 59 },
            { num: 4, label: '下沉艺术水庭', x: 60, y: 50 },
            { num: 5, label: '风雨归家连廊', x: 52, y: 42 },
            { num: 6, label: '恒温泳池会所', x: 45, y: 36 },
            { num: 7, label: '春知自然学堂', x: 36, y: 30 },
            { num: 8, label: '生态滨水绿廊', x: 86, y: 48 },
            { num: 9, label: '全龄童梦乐园', x: 40, y: 55 },
            { num: 10, label: '阳光微风草坪', x: 55, y: 65 },
            { num: 11, label: '林下阅读躺岛', x: 28, y: 46 },
            { num: 12, label: '宅间静谧花园', x: 34, y: 69 },
          ],
          legendLines: [],
          vectors: []
        }
      },
      {
        id: 's-11b', type: 'T09', hidden: false,
        data: {
          titleZh: '车行动线分析',
          titleEn: 'VEHICLE CIRCULATION',
          mode: 'vehicle',
          dim: true,
          legendTitle: '丨图例说明',
          cartouchePos: 'br',
          useGlobalPlan: true,
          planImg: 'library/samples/masterplan_main.jpg',
          planFocal: { x: 50, y: 50, zoom: 1 },
          pins: [],
          legendLines: [
            { id: 'lg-veh-road', kind: 'line', color: '#4F81BD', width: 5.5, dash: 'sysDash', arrow: false, visible: true, label: '市政规划主干道' },
            { id: 'lg-veh-car', kind: 'line', color: '#F79646', width: 5, dash: 'solid', arrow: true, visible: true, label: '机动车入库主动线' },
            { id: 'lg-veh-ebike', kind: 'line', color: '#FF99CC', width: 4.5, dash: 'solid', arrow: true, visible: true, label: '非机动车入库流线' },
            { id: 'lg-veh-gate', kind: 'dot', color: '#FF00FF', width: 4, dash: 'solid', arrow: false, visible: true, label: '车行道闸 / 地库坡道口' },
          ],
          vectors: [
            { id: 'v-veh-1', legendId: 'lg-veh-road', kind: 'line', color: '#4F81BD', width: 7, dash: 'sysDash', points: [[88, 5], [88, 91], [10, 91]], label: '' },
            { id: 'v-veh-2', legendId: 'lg-veh-car', kind: 'line', color: '#F79646', width: 5, dash: 'solid', arrow: true, points: [[86, 80], [72, 80], [72, 70]], label: '' },
            { id: 'v-veh-3', legendId: 'lg-veh-car', kind: 'line', color: '#F79646', width: 5, dash: 'solid', arrow: true, points: [[86, 26], [73, 26], [73, 20]], label: '' },
            { id: 'v-veh-4', legendId: 'lg-veh-ebike', kind: 'line', color: '#FF99CC', width: 4.5, dash: 'solid', arrow: true, points: [[38, 89], [38, 76]], label: '' },
            { id: 'v-veh-5', legendId: 'lg-veh-gate', kind: 'dot', color: '#FF00FF', points: [[72, 70]], label: '南地库口' },
            { id: 'v-veh-6', legendId: 'lg-veh-gate', kind: 'dot', color: '#FF00FF', points: [[73, 20]], label: '北地库口' },
          ]
        }
      },
      {
        id: 's-11c', type: 'T09', hidden: false,
        data: {
          titleZh: '消防分析',
          titleEn: 'FIRE ACCESS ANALYSIS',
          mode: 'fire',
          dim: true,
          legendTitle: '丨图例说明',
          cartouchePos: 'br',
          useGlobalPlan: true,
          planImg: 'library/samples/masterplan_main.jpg',
          planFocal: { x: 50, y: 50, zoom: 1 },
          pins: [],
          legendLines: [
            { id: 'lg-fire-loop', kind: 'line', color: '#C00000', width: 7.5, dash: 'solid', arrow: false, visible: true, label: '消防环形车道（宽≥4.0m）' },
            { id: 'lg-fire-pad', kind: 'zone', color: '#FFBF00', width: 2, dash: 'solid', fillAlpha: 46, visible: true, label: '消防登高操作场地' },
            { id: 'lg-fire-ent', kind: 'dot', color: '#FF0000', width: 4, dash: 'solid', visible: true, label: '消防车出入口（≥2处）' },
          ],
          vectors: [
            { id: 'v-fire-1', legendId: 'lg-fire-loop', kind: 'line', color: '#C00000', width: 8.5, dash: 'solid', points: [[20, 20], [71, 20], [76, 74], [22, 76], [20, 20]], label: '' },
            { id: 'v-fire-2', legendId: 'lg-fire-pad', kind: 'zone', color: '#FFBF00', fillAlpha: 46, width: 2, points: [[32, 17], [44, 17], [44, 21], [32, 21]], label: '登高面' },
            { id: 'v-fire-3', legendId: 'lg-fire-pad', kind: 'zone', color: '#FFBF00', fillAlpha: 46, width: 2, points: [[51, 17], [63, 17], [63, 21], [51, 21]], label: '' },
            { id: 'v-fire-4', legendId: 'lg-fire-pad', kind: 'zone', color: '#FFBF00', fillAlpha: 46, width: 2, points: [[31, 73], [43, 73], [43, 77], [31, 77]], label: '' },
            { id: 'v-fire-5', legendId: 'lg-fire-ent', kind: 'dot', color: '#FF0000', points: [[76, 58]], label: '东消防口' },
            { id: 'v-fire-6', legendId: 'lg-fire-ent', kind: 'dot', color: '#FF0000', points: [[22, 76]], label: '西消防口' },
          ]
        }
      },
      {
        id: 's-12', type: 'T10', hidden: false,
        data: {
          titleZh: '示范区 · 效果表达',
          titleEn: 'LANDSCAPE DESIGN',
          heroImg: 'library/samples/hero_render.jpg',
          heroFocal: { x: 50, y: 50, zoom: 1 },
          showNote: true,
          noteTitle: '转角街景 · 礼序迎宾界面',
          noteBody: '以舒展挑檐与跌级水景衔接城市转角，结合常绿骨架大乔与低矮花境群落，形成 45 米连续高辨识度归家第一界面。',
          minimapImg: 'library/samples/masterplan_main.jpg',
          useGlobalMinimap: true,
          zoom: 1.8,
          panX: 62,
          panY: 58,
          coneX: 52,
          coneY: 48,
          coneAngle: -32,
          disclaimer: '概念设计仅供参考',
        }
      },
      {
        id: 's-13', type: 'T11A', hidden: false,
        data: {
          titleZh: '专项设计 - 铺装',
          titleEn: 'SPECIALIZED DESIGN',
          count: 5,
          items: [
            { img: 'library/specs/铺装/休憩场地铺装.jpg', label: '休憩场地铺装 · 仿石 PC 砖荔枝面', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/specs/铺装/林下空间铺装.jpg', label: '林下空间铺装 · 世贸金麻波打拼花', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/specs/铺装/入户礼仪拼花铺装.jpg', label: '入户区域礼仪拼花铺装 · 600×300 模数对缝', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/specs/铺装/弧形园路铺装.jpg', label: '弧形园路铺装 · 小料石自然切边', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/specs/铺装/入口区域拼花铺装.jpg', label: '入口广场水洗石与花岗岩组合', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/dna_1.jpg', label: '滨水步道仿木纹理透水砖', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/dna_3.jpg', label: '景墙立面特色肌理石材对缝', focal: { x: 50, y: 50, zoom: 1 } },
            { img: 'library/samples/aud_5.jpg', label: '庭院外摆区防滑深灰花岗岩', focal: { x: 50, y: 50, zoom: 1 } },
          ]
        }
      },
      {
        id: 's-14', type: 'T11B', hidden: false,
        data: {
          titleZh: '专项设计 - 苗木',
          titleEn: 'PLANTING SELECTION',
          region: regData?.id || 'east',
          regionLabel: regData?.name || '华东 · 江浙沪',
          rows: regData ? regData.rows.map((r) => ({ ...r, items: r.items.slice(0, r.cat === '林带树' ? 5 : 4).map((x) => ({ ...x })) })) : []
        }
      },
      {
        id: 's-15', type: 'T12', hidden: false,
        data: {
          titleZh: '成本概算',
          titleEn: 'COST ESTIMATION',
          mode: 'cost',
          summaryTitle: '景观目标成本汇总表',
          summaryRows: [
            ['项目分区', '单位', '景观面积', '估算单方(元)', '合价(万元)', '目标单方(元)'],
            ['展示区景观（1.0+2.0）', '㎡', '7,070', '1,237.5', '874.91', '1,300.0'],
            ['交付大区剩余景观', '㎡', '28,450', '568.0', '1,615.96', '580.0'],
            ['全区景观合计', '㎡', '35,520', '701.3', '2,490.87', '720.0'],
          ],
          leftTitle: '展示区设计成本估算表【三专业终稿会——景观方案】',
          leftRows: [
            ['序号', '分部分项工程项目', '工程量', '单位', '单价(元)', '合价(万元)'],
            ['一', '硬质景观工程', '', '', '', ''],
            ['1', '主入口门头及景墙体系', '1', '项', '1,450,000', '145.00'],
            ['2', '礼仪花岗岩与奢石铺装', '2,860', '㎡', '680', '194.48'],
            ['3', '下沉庭院跌水水景系统', '420', '㎡', '2,400', '100.80'],
            ['4', '风雨连廊及特色格栅构筑', '310', '㎡', '2,850', '88.35'],
            ['二', '绿化种植及微地形', '', '', '', ''],
            ['5', '特选点景乔木（乌桕/朴树/金桂）', '46', '株', '16,500', '75.90'],
            ['6', '中下层灌木花境及果岭草坪', '3,480', '㎡', '310', '107.88'],
            ['三', '水电照明及软装标识', '', '', '', ''],
            ['7', '景观氛围照明及泛光控制', '7,070', '㎡', '115', '81.31'],
            ['8', '定制雕塑、户外家具及标识', '1', '项', '811,900', '81.19'],
            ['合计', '展示区小计（单方 1,237.5 元/㎡）', '7,070', '㎡', '1,237.5', '874.91'],
          ],
          rightTitle: '剩余大区设计成本估算表【三专业终稿会——景观方案】',
          rightRows: [
            ['序号', '分部分项工程项目', '工程量', '单位', '单价(元)', '合价(万元)'],
            ['一', '硬质景观及道路铺装', '', '', '', ''],
            ['1', '主园路与消防登高面仿石 PC 铺装', '10,850', '㎡', '360', '390.60'],
            ['2', '宅间园路及单元入户铺装', '4,620', '㎡', '410', '189.42'],
            ['3', '红线标准化围墙与智慧门禁', '680', 'm', '1,850', '125.80'],
            ['二', '全龄功能场地（好房子配置）', '', '', '', ''],
            ['4', '童梦 IP 乐园及无动力地形器械', '980', '㎡', '1,380', '135.24'],
            ['5', '春知自然学堂及林下休闲廊架', '1', '项', '1,185,000', '118.50'],
            ['三', '大区绿化、海绵与安装工程', '', '', '', ''],
            ['6', '常绿/落叶骨架乔木及季相组团', '12,980', '㎡', '320', '415.36'],
            ['7', '基础给排水、喷灌及庭院照明', '28,450', '㎡', '62', '176.39'],
            ['8', '海绵设施、软装座椅及标识系统', '1', '项', '646,500', '64.65'],
            ['合计', '交付大区小计（单方 568.0 元/㎡）', '28,450', '㎡', '568.0', '1,615.96'],
          ],
          darkTitle: '分期景观成本策略明细（深色汇报版）',
          darkRows: [
            ['分区名称', '面积(㎡)', '测算单方', '目标单方', '合计(万元)'],
            ['转角街景界面', '2,010', '1,120', '1,200', '225.12'],
            ['展示区 1.0 · 下沉庭院', '2,370', '1,237.5', '1,400', '293.29'],
            ['展示区 2.0 · 泳池会所', '4,700', '1,085', '1,150', '509.95'],
            ['大区核心 · 童梦春知', '8,600', '650', '700', '559.00'],
            ['组团宅间及入户花园', '17,840', '480', '500', '856.32'],
          ],
          bars: [
            { label: '入口大堂 / 形象门头', range: '1,500 - 1,800 元/㎡', pct: 94 },
            { label: '核心展示区 / 下沉水庭', range: '1,000 - 1,350 元/㎡', pct: 74 },
            { label: '中心花园 / 泳池综合体', range: '650 - 800 元/㎡', pct: 52 },
            { label: '宅间组团 / 生态林下', range: '450 - 520 元/㎡', pct: 36 },
          ],
          strategyNote: '策略原则：软硬比及草灌比由核心向组团依次递增，由人工精工雕琢自然过渡至生态低维护林带，在严控全区综合单方 ≤720 元/㎡ 前提下最大化核心展示面溢价感。',
        }
      },
      {
        id: 's-16', type: 'T13', hidden: false,
        data: {
          titleZh: '感谢聆听',
          titleEn: 'HOPE YOU LIKE IT',
          bg: 'library/covers/02_江南水韵夜色.jpg',
        }
      },
    ]
  };
}

// CLI 执行入口
const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isDirect) {
  const args = process.argv.slice(2);
  const get = (flag, def) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : def;
  };
  const outDir = path.resolve(get('--out', 'output/master-showcase'));
  fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'exports'), { recursive: true });
  const deck = buildDefaultDeck({
    title: get('--title', '绍兴柯桥区鉴水路TOD地块'),
    stage: get('--stage', '项目B地块景观深化方案'),
    region: get('--region', 'east'),
    theme: get('--theme', 'black-gold'),
  });
  const deckPath = path.join(outDir, 'deck.json');
  fs.writeFileSync(deckPath, JSON.stringify(deck, null, 2), 'utf-8');
  console.log(`Scaffolded ${deck.slides.length}-slide deck at: ${deckPath}`);
}
