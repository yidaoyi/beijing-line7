# beijing-line7 / 地铁食单 · 项目级交接

> 通用规矩见 `C:\Users\麦冬\.workbuddy\HANDOFF.md`，本文件只写本项目。
> 更新：2026-12-30 ｜ **每完成一步必须 git commit + 同步本文件与 README**（她明确要求的长期规范）

## 目标一句话
北京地铁每站 800m，出站看「清单」就能不踩雷地吃；逐步破除「北京美食荒漠」。总路线见工作区 `../docs/地铁食单-总体大纲.md`。

## 当前状态（2026-12-30）
| 项 | 当前值 |
|---|---|
| 7 号线站点 | 30/30 有数据：精编 1（广安门内 21 家）+ 初筛 29（327 家）= 348 家；群芳 1 家、万盛西 5 家（真实稀疏） |
| 清单 | v1：入选 7 · 候选 341 · 剔除 0（连锁/跨站同名/废词已在初筛前置剔除，剔除页顶部有汇总） |
| 自检 | `node tools/roster-audit.js` → 分类互斥 348/348、无重复、入选四件套齐全 ✓ |
| 线上 | 线路版 https://beijing-line7-shidan.app.workbuddy.host/?sharecode=WN3AFZASBG （12-29 21:20 已同步至 348 家，线上实测 `line7-data.js` 站数 30 / 店铺 348 / raw池 4657） ｜ 单站版 `../beijing-food-map/` https://beijing-food-map-92909.app.workbuddy.host/?sharecode=JAET5RPYKD |
| GitHub | 单站版 `yidaoyi/beijing-food-map`（commit `9d6d273`）；线路版 `yidaoyi/beijing-line7`（已建并推送） |
| 额度 | 三把 key 共 600 次/日（`k1 麦冬 / k2 朋友 / k3 朋友2`，12-29 晚 k3 实测可用），存 `../.workbuddy/keys.json`（**绝不进 git/页面**）；12-29 共 611 次用尽，12-30 共 606 次用尽（k1 204/k2 201/k3 201，本地日期记账），见 `../.workbuddy/usage-YYYY-MM-DD.json`；脚本支持 `--only=<owner>` 单 key 与 `--force` 重抓 |
| P3 初筛 | 已生成初筛：7 号线 348 家、1 号线八通线 418 家、2 号线 204 家、4 号线大兴线 408 家、5 号线 216 家（5 站 pend）；3 号线 10 站 raw 待初筛。未改页面、未发布 |
| P2 站点坐标 | `data/bjsubway-lines.json`（官网 29 线站序）+ `data/all-stations.json`（552/552 站次、431 座不重复站）全齐 ✓ |

## 29 线 ingest 交接（2026-12-30）

为避免各线路共用输出文件，`tools/ingest.js` 现按线路全名选取官网站序与全网坐标。每次读取所选线路的本地 raw，换乘站复用同名文件。筛选、评分、去重和上限沿用 v2。缺文件标为 `pend`，待补齐后可按同一命令重跑。

- 默认或 `node tools/ingest.js 7号线` 沿用原四个文件，保留广安门内精编 21 家。回归得到 30 站、327 家初筛、348 家合计，四份输出 SHA-256 均与原版一致。
- `node tools/roster-audit.js` 仍只校验 7 号线，分类互斥 348/348、无重复、入选四件套齐全。
- `node tools/ingest.js 2号线` 在 `data/` 下写 `pick-2号线.json`、`pick-log-2号线.json`、`pick-summary-2号线.json`、`line-2号线-data.js`。其他线路替换对应全名，JS 使用 `window.LINES[线路名]`。核对 17 站各 12 家，2,989 条 → 2,411 → 1,520 → 1,508 → 204，前置剔除 2,785 条，明细与汇总相符。
- 本次 API 消耗 0。29 线站序与坐标已核对，实际运行初筛仅 7、2 号线。其余 27 线未运行。

## 协作分工（2026-12-30 重排，她明确要求）
- **WB**：抓取、批量初筛、回归校验、文档同步、git commit、线上发布、额度调度（耗 token 的活）
- **codex**：选品规则修订、误杀审计、10 站深度精编草稿、证据分级、盲测设计（需判断力的活）

## 文件分工（别改乱）
- `index.html`：线路条/切站/卡片/定位/清单适配（`rosterStations()` + `rosterOpts()`）
- `line7-data.js`：`window.LINE7 = {summary, stations}`，由 `tools/ingest.js` 生成，**别手改**
- `roster.js` + `roster-notes.js`：清单算法与人工注释（与 `../beijing-food-map/` 同份，改一边必须复制到另一边）
- `tools/fetch-stations.js`：多 key 轮转抓取，撞 121 自动换，记 `../.workbuddy/usage-YYYY-MM-DD.json`
- `tools/ingest.js`：初筛 v2（≤800m、废词、连锁词表、跨站同名≥2 删、120m 同店合并、每站≤12）
- `tools/roster-audit.js`：每日自检 CLI（可传日期模拟过期）
- `data/raw/<站>.json` 原始 POI；`data/line7_pick.json` 初筛；`data/pick-log.json` 逐条剔除原因；`data/pick-summary.json` 汇总
- `docs/清单规范与每日校验.md`：分类/去重/入选四道门/排序/每日 SOP
- `docs/选店算法规范-v2.md`：**交给 codex 的完整选店算法**（硬过滤/评分权重/阈值/排序/异常/每轮输出格式/额度分批）
- `docs/执行台账.md`：**统筹进度**（已跑/待跑地点、每日额度清单、复盘记录）

## 关键坑
- 腾讯 `nearby(...,800,1)` 的 `autoExtend=1` 会把半径偷偷扩到 >800m，必须在初筛自己砍 `≤800m`（已写进 ingest）。
- ⚠️ **绝对不要加 `orderby=_distance`**：会让接口只返最近 20 条且 `count=20`（12-29 踩过，导致东段 9 站与 2/3 号线初次只抓到 20 条，已重抓）。
- `page_index` 才是翻页参数，`page_no` 永远停第 1 页且不报错。
- `lzh` 分类正则必须写具体老字号全名，不要写「洪记/白记」泛词（会误伤洪记肉饼/白记肉饼）。
- 地图 5 类（给颜色）与清单 7 类决策分类是两套，不要混。
- 清单里价位是**参考区间（待核）**，没逐家确价前不许写死人均。

## 下一步（按顺序）
1. **P1 精编**：每站从 12 家里选 3–5 家，在 `roster-notes.js` 的 `reviewed['站名|店名']` 填 `why/value/src/band/priceRef/verified`（0 次 API）；AI 起草，她点头。
2. **P2 多线路管线已完成**。后续可先用 3 号线已有 raw 做离线初筛。
3. **P3 抓取**：3 号线 10/10、1 号线八通线 36/36、4 号线大兴线 35/35、5 号线 18/23 已抓；每天约 550 次 → 431 座不重复站约 6–7 天。
4. **P4 全路网页**：线路切换 + 按线路筛 + 全网入选榜。
5. **P6 运营**：每日 `node tools/roster-audit.js`；30 天未复核自动降级。

## 停止条件
每站 3–5 家入选即收手，不追求 12 家全覆盖；每阶段达标就停，不反复打磨。

2026-12-30｜1 号线八通线 36/36 站已有 raw（原有 17 站、复用复兴门/建国门/花庄/环球度假区、新抓国贸至土桥 15 站）。离线初筛 6,048 条，保留 418 家候选，四份独立产物已生成，未接页面、未发布。站点覆盖齐全，受分页限制，新抓中有 8 站各取到 200 条，少于接口 count。 抓取脚本按 UTC 日期记账，本批 148 次已归回北京时间 12-30。凌晨执行需核对日期。
