# 住宅景观方案 5 篇章 26 模块内容框架 & `deck.json` 数据契约

## 一、标准 5 篇章内容框架（仅供参考，支持跨阶段自由勾选组合）

> 注：下表仅作为各汇报阶段的默认建议参考，**不得硬性限制模块归属**。实际制作前必须向用户展示完整模块池自由增删（如概念阶段也可勾选 `T05B` 评审图文闭环、`T11B` 苗木矩阵或 `T12` 成本概算），并先输出「逐页母版清单」经用户确认后再生成。

| 篇章 | 标准页面模块 | 推荐母版 | 概念建议 | 深化建议 | 终稿建议 |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **封面与目录** | 封面页 / 目录页（与 T03 章节自动联动） | `T01`, `T02` | 必选 | 必选 | 封面必选 |
| **前置 · 评审回顾** | 历次评审意见与闭环回复（文字/图文闭环修改前后对照/双方案对比） | `T05A`, `T05B`, `T06` | 按需可选 | 建议 | **核心必选** |
| **壹 · 景观理念溯源** | 章节页 → 区位基地解读 → 建筑/客群定位 → 产品策略价值柱 → 案名海报 → 四维文化基因 | `T03`, `T14`, `T08`, `T15`, `T07A`, `T07B` | 建议 | 建议 | 精简保留 |
| **贰 · 总体策略分析** | 章节页 → 总平面图 → 12类分析图（结构/车行/人行/消防/周界/绿地/竖向/管井二改/视线/尺度/参观动线）→ 成本策略 | `T03`, `T09×N`, `T12` | 按需勾选 | 建议 | 全套建议 |
| **叁 · 美学启航展示** | 章节页 → 分区过渡 → 节点放大平面与面积指标 → 连续全屏效果图+局部视点 | `T03`, `T04`, `T16`, `T10×N` | 建议 | 建议 | 全套建议 |
| **肆 · 大区场景解析** | 章节页 → 分区过渡 → 全龄/儿童/宅间策略与节点放大平面 → 大区节点效果图 | `T03`, `T04`, `T08`, `T16`, `T10×N` | 按需可选 | 建议 | 全套建议 |
| **伍 · 专项设计落位** | 章节页 → 铺装/围墙/灯具/软装/部品拼板 → 地域本土苗木矩阵 → 成本概算/配置表格 | `T03`, `T11A`, `T11B`, `T12` | 按需可选 | 建议 | 全套建议 |
| **封底** | 感谢聆听 / HOPE YOU LIKE IT + 品牌 Logo | `T13` | 必选 | 必选 | 必选 |

## 二、`deck.json` 核心结构契约

```json
{
  "version": 2,
  "meta": {
    "title": "绍兴柯桥区鉴水路TOD地块项目B地块",
    "stage": "景观深化方案",
    "footerEn": "LANDSCAPE CONCEPT PLAN FOR THE RESIDENTIAL PLOT",
    "region": "east"
  },
  "global": {
    "theme": "black-gold",
    "backdropPreset": "01_现代山林暗调",
    "backdropCover": "library/covers/01_现代山林暗调.jpg",
    "backdropDivider": "library/covers/06_静谧水庭光影.jpg",
    "backdropEnding": "library/covers/02_江南水韵夜色.jpg",
    "logoMode": "great-landscape",
    "customLogo": ""
  },
  "slides": [
    { "id": "s-1", "type": "T01", "hidden": false, "data": { "...": "..." } }
  ]
}
```

### 16 类标准母版 `type` 枚举
- `T01` 封面页 (`layout`: `classic`|`editorial-left`|`cinema-bottom`, `useGlobalBgAdjust`, `titleLine1`, `titleLine2`, `subtitleEn`, `bg`, `bgFocal`)
- `T02` 目录页 (`titleZh`, `titleEn`, `autoSyncChapters`, `items[]`, `bg`)
- `T03` 一级章节过渡页 (`badge`, `titleZh`, `subtitleEn`, `bg`)
- `T04` 二级分区过渡页 (`titleZh`, `subtitleEn`, `bg`)
- `T05A` 纯文字评审纪要 (`titleZh`, `titleEn`, `leftSession`, `leftItems[]`, `rightSession`, `rightItems[]`)
- `T05B` 图文闭环 (`titleZh`, `titleEn`, `batchLabel`, `cards[{q, a, before, after}]`)
- `T06` 设计调整对比 (`titleZh`, `titleEn`, `orientation: "horizontal"|"vertical"`, `left{cap,img,focal,note}`, `right{cap,img,focal,note}`，会议纪要连续大幅对比)
- `T07A` 意境概念海报 (`titleZh`, `titleEn`, `heroTitle`, `heroSub`, `heroEn`, `bg`)
- `T07B` 四列文化基因 (`titleZh`, `titleEn`, `cards[{img, kw, desc}]`)
- `T08` 客群与定位分析 (`titleZh`, `titleEn`, `audiencePreset`, `pillars[{hd,bd}]`, `gallery[{img,label,focal}]`，内置 6 大住宅客群预设)
- `T09` 总平面 & 12 类分析图 (`mode`: `plan`/`structure`/`vehicle`/`pedestrian`/`fire`/`boundary`/`green`/`elevation`/`utility`/`sightline`/`scale`/`visit`, `dim`, `legendTitle`, `cartouchePos`, `planImg`, `pins[]`, `legendLines[]`, `vectors[]`)
- `T10` 全屏效果图 + 局部视点 (`titleZh`, `titleEn`, `heroImg`, `heroFocal`, `showNote`, `noteTitle`, `noteBody`, `minimapImg`, `zoom`, `panX`, `panY`, `coneX`, `coneY`, `coneAngle`, `disclaimer`)
- `T11A` 专项选型拼板 2~8图 (`titleZh`, `titleEn`, `count`, `items[{img,label,focal}]`)
- `T11B` 地域本土苗木矩阵 (`titleZh`, `titleEn`, `region`, `regionLabel`, `rows[{cat,en,color,items[{name,img}]}]`)
- `T12` 成本/配置表格 (`titleZh`, `titleEn`, `mode: "cost"|"dark"`, `summaryTitle`, `summaryRows[][]`, `leftTitle`, `leftRows[][]`, `rightTitle`, `rightRows[][]`, `darkTitle`, `darkRows[][]`, `bars[{label,range,pct}]`, `strategyNote`)
- `T13` 封底致谢页 (`titleZh`, `titleEn`, `bg`)
- `T14` 区位与基地解读 (`titleZh`, `titleEn`, `rightMode`: `editorial`|`table-image`, `siteTag`, `mapImg`, `mapFocal`, `mapCaption`, `tableImg`, `tableFit`, `tableFocal`, `tableCaption`, `sectionTitle`, `kpis[{val,lbl}]`, `points[{hd,bd}]`)
- `T15` 产品策略价值柱 (`titleZh`, `titleEn`, `count`, `pillars[{num,title,en,img,desc,focal}]`)
- `T16` 节点放大平面与面积指标 (`titleZh`, `titleEn`, `planImg`, `planFocal`, `cartouchePos`, `kpis[{val,lbl}]`, `noteTitle`, `noteBody`, `details[{img,cap,focal}]`)
