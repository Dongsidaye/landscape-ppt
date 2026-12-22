# Landscape PPT Studio 系统设计说明（v2.8.0）

本文档说明 Landscape PPT Studio 的核心工程架构、1:1 视觉与原生 OOXML 导出契约，以及 v2.7.0 / v2.8.0 新增四大专业引擎的设计原理。

---

## 1. 核心设计原则

1. **单源 JSON 驱动双端 1:1 还原**：所有页面内容、构图裁剪参数（`focal`）、自由图层（`freeItems`）、T09 矢量（`vectors`）、比例尺（`planScale`）、全局变量（`variables`）、讲稿（`speakerNotes`）与改稿台账（`revisions`）统一落盘于工程目录 `deck.json`，由前端 `studio/src/renderer.js` 与后端 `server/export-native-pptx.mjs` 共用同一套坐标与语义契约。
2. **零顶栏膨胀的信息架构**：编辑台顶栏维持经典三岛式光学居中布局（左岛品牌+皮肤+保存状态 / 中岛编辑工具簇 / 右岛视图+演示+导出），高阶能力按场景就近收纳：
   - 方案大厅 / 新建向导 / 跨方案抽页 → 左上角品牌标识；
   - T09/T16 比例尺与步行圈 → 选中总图页时的右侧属性台；
   - 全局指标台账与数字一致性体检 → 体检弹窗 + 方案大厅；
   - 多语言派生 → 导出菜单 + 方案大厅。
3. **非破坏性工程安全**：任何大范围覆盖（导入文件夹、恢复版本、跨方案抽页、多语言派生）均自动留存快照或克隆为独立同级目录；`PUT /api/deck` 采用 `X-Deck-Revision` 乐观锁，多窗口并发冲突时返回 `409 DECK_CONFLICT` 交由用户裁决。

---

## 2. 画布坐标与全原生 OOXML 导出架构

- **严格物理尺寸**：`527.98 × 296.99 mm`（`19,007,138 × 10,691,813 EMU`，16:9 A3 等高），对应 Web 画布 `1920 × 1080 px`（换算因子 `9,899.55 EMU/px`）。
- **真正保留 PowerPoint 母版与版式继承**：`export-native-pptx.mjs` 生成 `slideMaster1.xml` 及多套命名共享 `slideLayout*.xml`（如总平面彩平母版、总图压暗分析母版、封面主视觉母版），多页 T09 共享同一份底图关系，交付甲方后在 PowerPoint「视图 → 幻灯片母版」中换图一次即可全套联动。
- **全矢量可编辑对象**：
  - 文本支持字符级均匀分布（`algn="dist"`），杜绝中英文按词撕裂；
  - 图片裁剪参数 `{ x, y, zoom }` 精确换算为 OOXML `<a:srcRect>`，无黑边、无拍平；
  - T09 动线、贝塞尔曲线、闭合分区与步行服务半径圆全部输出原生 `<a:custGeom>` / `<a:prstGeom prst="ellipse">`；
  - 主创讲稿同步写入 `ppt/notesSlides/notesSlide*.xml`。

---

## 3. v2.8.0 四大核心引擎设计详解

### 3.1 方案大厅与跨方案抽页（`server/project-hub.mjs` + `studio/src/project-hub.js`）
- **目录发现与安全隔离**：扫描当前工程同级父目录及最近项目清单，缩略图接口 `/api/hub/thumb` 强制通过 `fs.realpathSync` 校验文件必须严格位于目标工程目录或 `LIBRARY_DIR` 之内，彻底阻断路径穿越。
- **跨方案抽页零破图**：`commitCrossProjectExtract` 递归遍历被抽入页面中的全部图片引用字段，将源项目私有 `assets/*` 自动复制并去重重命名为 `assets/xpick_<hash>_<name>`，同步重写页面 JSON 路径；开启「自动适配当前皮肤」时清空源页硬编码的旧主题底图覆盖，使抽入页瞬间融入目标方案视觉体系。

### 3.2 T09 / T16 总图真实比例尺与步行半径圆（`server/plan-scale.mjs` + `studio/src/plan-scale-ui.js`）
- **统一几何空间**：T09 右侧彩平 SVG 容器固定为 `1355 × 1080`（`viewBox="0 0 1355 1080"`），矢量点位以 `0..100` 百分比坐标存储。
- **标定公式**：已知两点 $P_1(x_1, y_1)$、$P_2(x_2, y_2)$（百分比）与真实距离 $L$（米）：
  $$d_{\text{px}} = \sqrt{\left(\frac{x_2 - x_1}{100}\cdot 1355\right)^2 + \left(\frac{y_2 - y_1}{100}\cdot 1080\right)^2}$$
  $$m_{\text{px}} = \frac{L}{d_{\text{px}}},\quad m_{\%x} = 13.55\,m_{\text{px}},\quad m_{\%y} = 10.80\,m_{\text{px}}$$
- **真圆步行半径换算**：投放真实半径 $R$（米）的步行服务圈时，椭圆百分比半轴为 $r_{x\%} = R / m_{\%x}$、$r_{y\%} = R / m_{\%y}$，在 `1355×1080` 视图与原生 PPTX 中严格还原为 $w/h = 1.000$ 的真圆；面积估算采用鞋带公式（Shoelace Formula）在米制空间精确积分。

### 3.3 全局经济技术指标台账与一致性体检（`server/deck-variables.mjs` + `studio/src/variables-ui.js`）
- **单源真理与渲染态解析**：变量存储于 `deck.variables`（`[{ key, value, unit }]`），内置保留变量 `{{项目名}}` 与 `{{汇报阶段}}`。`renderer.js` 仅在渲染显示层解析副本、`export-native-pptx.mjs` 在导出前解析副本，源 `deck.json` 始终保留 `{{变量名}}`。
- **行内编辑保护**：`canvas-editor.js` 与 `app.js` 在双击进入 `contentEditable` 时自动检测底层原始值是否含 `{{`，编辑态还原原始模板语法，失焦后自动重渲染为实时数值，避免误覆写。
- **数字打架体检**：`runConsistencyAudit` 扫描全册可见页文本与讲稿，按建筑景观核心指标正则（总用地面积、景观面积、绿地率、容积率、建筑密度、示范区面积、单方造价）提取数值并归一化对比，自动标记三类风险：`unresolved-var`（未定义变量）、`metric-conflict`（跨页同名指标数值冲突）、`ledger-mismatch`（页面手填值与台账不一致）。

### 3.4 多语言独立副本派生（`server/localize-deck.mjs`）
- **强隔离克隆**：派生前通过 `cloneProjectDirectory` 在同级目录创建独立副本并完整复制 `assets/` 与版本基线，源中文工程零改动。
- **三种模式**：
  - `zh-TW`：景观建筑专词短语优先 + 严格成对简繁映射表（杜绝索引错位），离线零延迟转换；
  - `bilingual`：保留中文主叙事，为标题/图例/表头补齐专业英文对照；
  - `en`：建筑景观专业术语英文转换，自动写入 `fontScales.titleZh = 0.85` 及封面 `titleLine1/titleLine2 = 0.72` 防止英文换行爆框。

---

## 4. 目录结构速览

```text
landscape-ppt/
├── SKILL.md                  # Agent Skill 协议入口与完整工作流规范
├── README.md                 # 仓库图文总览与快速上手指南
├── docs/
│   ├── DESIGN.md             # 本文档：系统架构与引擎设计说明
│   └── images/               # 2x Retina 实机功能展示图集
├── examples/
│   ├── sample-indicators.csv # 全局指标台账导入示例
│   └── sample-minutes.md     # 甲方改稿纪要拆单示例
├── references/               # 1:1 视觉规范与 5 篇章 26 模块内容契约
├── library/                  # 可扩展素材库（氛围底图/客群图/苗木/样图）
├── server/                   # Node.js 零编译后端、导出器与自动化测试
│   ├── serve.mjs             # 本地 HTTP API 与静态工作台服务
│   ├── export-native-pptx.mjs# 全原生 OOXML PPTX 导出引擎
│   ├── export-pdf.mjs        # Chromium CDP 高清 PDF & 讲义引擎
│   ├── project-hub.mjs       # 方案大厅、新建向导与跨方案抽页
│   ├── plan-scale.mjs        # T09/T16 比例尺标定与步行半径圆引擎
│   ├── deck-variables.mjs    # 全局指标变量与一致性体检引擎
│   ├── localize-deck.mjs     # 整套方案多语言独立派生引擎
│   └── tests/                # ac.test.mjs / v270.test.mjs / v280.test.mjs
└── studio/                   # 原生 ES Module + Apple 液态玻璃三栏工作台
```
