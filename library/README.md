# 公司景观方案 PPT 可扩展本地素材库 (`landscape-ppt-library`)

本目录与全局 Skill `/landscape-ppt` 实时联动——直接把图片放进对应子目录，刷新编辑台即可自动识别入库，无需改代码。

## 目录规范

- `covers/`：封面与章节氛围底图（支持 `.jpg / .png / .webp`，文件名即为预设名称）
- `logos/`：品牌 Logo 与标准比例尺图元
- `plants/<气候区>/<庭荫树|林带树|造景树>/<植物名称>.jpg`：
  - 内置气候区：`east`（华东·江浙沪）、`south`（华南·闽粤琼）、`north`（华北·京津鲁）、`southwest`（西南·川渝滇）
  - 可自由新建任意地区目录（如 `central` 华中、`northeast` 东北），并在该目录下建 `庭荫树 / 林带树 / 造景树` 三个文件夹放图即可自动出现在 `T11B` 地区下拉列表中！
- `specs/<专项类型>/`：铺装 / 灯具 / 软装 / 部品选型图库
- `audiences/<客群预设ID>/01~06.jpg`：`T08` 客群分析 6 大主流住宅客群专属实景配图库（内置 `luxury-elite` 塔尖豪宅、`young-family` 改善亲子、`multi-gen` 三代同堂、`urban-elite` 都市新贵、`resort-vacation` 文旅康养、`rigid-upgrade` 品质首置，共 36 张）
