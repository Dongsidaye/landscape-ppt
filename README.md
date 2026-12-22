# Landscape PPT Studio (`landscape-ppt` · v2.8.0)

> 面向建筑景观、住宅示范区与大区方案汇报的一体化 AI + 本地可视化工作台与全原生矢量 OOXML 导出引擎（Agent Skill for Antigravity / Codex / Claude Code / OpenClaw）。

[![Version](https://img.shields.io/badge/version-2.8.0-147A4B?style=flat-square)](#)
[![Canvas](https://img.shields.io/badge/canvas-527.98%C3%97296.99mm%20(16%3A9%20A3)-0071E3?style=flat-square)](#)
[![Exporter](https://img.shields.io/badge/export-Native%20OOXML%20PPTX%20%2B%203x%20HD%20PDF-8C7355?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-MIT-555555?style=flat-square)](LICENSE)

**核心定位**：从「零散项目素材文件夹 → AI 智能配页初稿 → 本地 Apple 液态玻璃三栏工作台精修 → 全屏网页影院演示与甲方改稿闭环 → 1:1 全原生可编辑 `.pptx` / A3 高清 PDF 交付」，彻底告别套娃拼贴与导出后文字错位、矢量被拍平的痛点。

---

## 一、核心界面与实机效果（图文并茂）

### 1. 日间暖白画廊 / 黑夜暖曜石双模三栏工作台
严格采用 **Apple 暖中性画廊色温（`#F6F3EC`）+ 轻盈薄晶液态玻璃（WebGPU WGSL / WebGL2 实时折射）**，左栏章节缩略图、中栏 1:1 锁定 `1920×1080` 画布与 8 点自由操控、右栏场景化属性台与全局总平联动。

| 日间暖白薄晶工作台（默认） | 黑夜暖曜石薄晶工作台 |
| :---: | :---: |
| ![日间暖白工作台](docs/images/01-studio-light-overview.png) | ![黑夜暖曜石工作台](docs/images/07-studio-dark-overview.png) |

---

### 2. 方案大厅 + 可视化新建向导 + 跨方案抽页复用（v2.8.0）
点击左上角品牌标识呼出整块液态玻璃方案大厅（**顶栏零膨胀**）：卡片墙管理本机多方案、可视化勾选母版骨架新建项目，或直接浏览本机其他方案 / `.lppt` 便携包的逐页缩略图，勾选抽入当前方案并**自动拷贝图片素材至 `assets/xpick_*`、自动适配当前皮肤底图**。

| 本机多方案卡片大厅 | 跨方案抽页复用（自动拷贝素材 + 换皮） |
| :---: | :---: |
| ![方案大厅](docs/images/02-project-hub-light.png) | ![跨方案抽页复用](docs/images/03-cross-project-cherry-pick.png) |

---

### 3. T09 / T16 总图真实比例尺标定 · 实时测距 / 算面积 / 步行服务半径圆（v2.8.0）
在 `T09` / `T16` 总图页面上两点标定已知基准长度（如红线边或楼宽 80m），全套总图页自动共享比例尺：实时计算每条动线米数、步行分钟数与闭合多边形真实面积（㎡），支持一键写入矢量标注，并可一键投放 **`50m / 100m / 150m / 300m` 真实比例步行服务半径圆**（画布矢量 SVG 渲染 + 原生可编辑 PowerPoint 虚线圆导出）。

![T09 真实比例尺标定与步行服务半径圆](docs/images/04-t09-scale-service-radius.png)

---

### 4. 全册经济技术指标台账（`{{变量}}`）+ 汇报前数字打架一致性体检（v2.8.0）
集中维护总用地面积、景观面积、绿地率、单方造价等单源真理变量（支持直接导入 Excel / CSV）；在任意文本框、表格或汇报讲稿中写入 `{{指标名}}` 即全册联动更新并同步导出至 PPTX/PDF；双击画布文字编辑时自动还原并保护原始 `{{变量}}` 语法。「体检」同步交叉核验全册可见页与讲稿中的同名数字，**提前揪出“封面写 26800㎡、正文写 29500㎡”类汇报事故并一键定位跳转**。

![全局指标台账与全册数字一致性体检](docs/images/05-variables-consistency-audit.png)

---

### 5. 整套方案一键多语言派生（港台繁体 / 中英双语 / 国际竞赛纯英 · v2.8.0）
针对港资/外资/国际竞赛交付场景，一键克隆为**独立同级语言副本**（完整复制 `assets/` 与版本基线，**绝不破坏中文母稿**），内置建筑景观专业简繁/中英词库（总平面图→總平面圖、铺装→鋪裝、示范区→示範區等），纯英版自动启用标题字号收敛防止长英文爆框。

![多语言独立副本派生（黑夜模式）](docs/images/06-localize-dark-mode.png)

---

## 二、全栈能力矩阵

| 能力维度 | 关键特性 |
| :--- | :--- |
| **16 类标准母版 & 6 套皮肤** | `T01`–`T16` 覆盖封面/目录/章节/会议纪要闭环/理念/客群(6预设36实景图)/区位/策略柱/12类总图分析/全屏效果图+视点小图/1–8图自由拼板/地域本土苗木矩阵/成本概算/节点放大平面；6 套实案配色皮肤一键联动 |
| **1:1 全原生矢量 PPTX** | 严格 `527.98×296.99mm`（16:9 A3 等高）；输出真正可编辑的 PowerPoint `slideMaster` + 命名共享 `slideLayout`、贝塞尔曲线、箭头、虚线步行半径圆、视角扇形锥、字符级均匀分布（`algn="dist"`）与原生 `notesSlides` 讲稿 |
| **3 种服务端高清 PDF** | 基于本机 Chromium CDP 同源渲染：A3 印刷原画版、微信审图压缩版、A4 横版汇报讲义（左画面 + 右主创讲稿） |
| **甲方多轮改稿闭环** | 纪要智能拆单、全屏演示现场画笔按 `K` 一键转红框待办、独立静态网页审稿包 `.review.json` 批注回流、一键长出 `T05B / T06` 修改前后对比页 |
| **智能素材配页 + 槽位生图** | 导入项目文件夹规则+视觉 AI 映射配页；单槽位文生补图与基于原图重绘统一色调（复用本机宿主 Agent，零 Key 配置） |
| **工程安全与便携包** | `.lppt` 跨设备自包含工程包、多版本里程碑与逐页 Diff、废弃素材安全清理（保护历史快照）、多窗口 `409 DECK_CONFLICT` 乐观锁 |

---

## 三、系统架构概览

详细底层架构、数学公式与视觉规范请阅读 **[设计说明文档（docs/DESIGN.md）](docs/DESIGN.md)**。

```mermaid
flowchart LR
  A["项目素材 / Excel / 纪要 / .lppt"] --> B["Node 本地服务 (server/serve.mjs)"]
  B --> C["前端液态玻璃工作台 (studio/)"]
  C <--> |"PUT /api/deck (乐观锁)"| D["单源工程目录 deck.json + assets/"]
  B --> E["项目大厅 & 跨方案抽页 (project-hub.mjs)"]
  B --> F["比例尺测算引擎 (plan-scale.mjs)"]
  B --> G["指标台账 & 一致性体检 (deck-variables.mjs)"]
  B --> H["多语言隔离派生 (localize-deck.mjs)"]
  D --> I["全原生 OOXML 导出器 (export-native-pptx.mjs)"]
  D --> J["Chromium 高清 PDF & 讲义 (export-pdf.mjs)"]
  D --> K["独立静态网页演示 & 审稿包 (web-publish.mjs)"]
```

---

## 四、3 分钟快速上手与示例

### 环境要求
- **Node.js** `>= 20`（推荐 `22+` / `24+`，零外部框架编译步骤）
- **Google Chrome / Chromium**（仅高清 PDF 导出与自动化浏览器验证需要）

### 1. 安装依赖
```bash
git clone https://github.com/Dongsidaye/landscape-ppt.git
cd landscape-ppt/server
npm ci
```

### 2. 一键脚手架生成示例方案并启动工作台
```bash
# 返回仓库根目录，生成 18 页标准示例方案
cd ..
node server/scaffold-deck.mjs \
  --out ./demo-output/yunqi-demo \
  --title "云境观澜 · 住宅景观概念方案" \
  --region east \
  --theme sandstone-gold

# 启动本地液态玻璃可视化工作台（默认端口 5380）
node server/serve.mjs --deck ./demo-output/yunqi-demo --port 5380
```
打开浏览器访问 `http://127.0.0.1:5380/` 即可体验全功能！

### 3. 随仓附带的可直接实操示例文件（`examples/`）
- **[examples/sample-indicators.csv](examples/sample-indicators.csv)**：标准住宅景观经济技术指标表。打开工作台「体检 → 打开指标台账 → 导入 Excel/CSV」上传该文件，即可立即体验 `{{景观面积}}`、`{{绿地率}}` 全册联动与数字一致性体检。
- **[examples/sample-minutes.md](examples/sample-minutes.md)**：典型甲方方案评审会议纪要。打开顶栏「改稿 → 纪要与网页审稿」粘贴内容，即可体验自动拆单、按页匹配与一键生成 `T05B / T06` 修改对照页。

### 4. 命令行直接导出全原生矢量 PPTX
```bash
node server/export-native-pptx.mjs \
  ./demo-output/yunqi-demo \
  ./demo-output/yunqi-demo/exports/presentation.pptx \
  --quality compact
```

### 5. 作为 AI Agent Skill 安装使用
将本仓库目录放置于你的 Agent Skills 目录（如 `~/.agents/skills/landscape-ppt`），并在 `server/` 下执行 `npm ci`，即可在支持 Agent Skills 协议的助手中直接通过自然语言驱动全流程。

### 6. 运行自动化全栈回归测试
```bash
node --test server/tests/ac.test.mjs server/tests/v270.test.mjs server/tests/v280.test.mjs
```

---

## 五、相关设计体系与协议

- 本工作台 UI 严格遵循同源开源设计体系 **[`Dongsidaye/apple-liquid-glass-ui`](https://github.com/Dongsidaye/apple-liquid-glass-ui)**（Apple macOS Tahoe / iOS 26 液态玻璃规范与同心圆角几何标准）。
- 详细架构与模块契约见 [docs/DESIGN.md](docs/DESIGN.md)、[SKILL.md](SKILL.md) 及 [references/](references/)。
- 本仓库遵循 **MIT License**，详见 [LICENSE](LICENSE)。
