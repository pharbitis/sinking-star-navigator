# 《沉星之序》可打关卡实时定位导航器 — 设计文档

**日期**: 2026-12-20  
**项目目录**: `e:\geminiProject\sinking-star-navigator`  
**目标游戏**: 《沉星之序》（*Order of the Sinking Star*）

---

## 1. 背景与目标

《沉星之序》的谜题分布在包含地面（Ground）、天空（Sky）、地下（Underworld）三层的超大环形地图中，并按大地图机关、能力与前置关卡递进解锁。玩家在探索过程中经常难以快速判断：

1. 当前存档下有哪些尚未通关且**已经可以进入游玩**的关卡；
2. 这些可打关卡大致在大地图的什么位置、属于哪一层与哪个区域、在角色当前位置的哪个方向和大致距离。

本工具是一个纯本地运行的中文网页导航应用，核心目标：

- **零手动操作实时同步**：自动发现并监听 Windows 本地存档目录（默认 `%USERPROFILE%\Saved Games\Order of the Sinking Star\`），游戏存盘后网页自动刷新。
- **默认严格防剧透**：基于存档真实迷雾状态遮罩未探索区域，仅高亮当前可打关卡与已探索区域，不提前泄露未探索区域名或未解锁内容；同时提供一键切换揭示等级的能力。
- **聚焦定位体验**：以三层高清游戏地图底图 + 玩家当前位置 + 相对八方位/距离提示 + 官方简体中文区域/关卡名为核心，界面清爽无冗余。

---

## 2. 总体架构与模块边界

采用「**离线数据提取 + 本地只读监听服务 + 浏览器端解析计算与定制导航界面**」三层架构：

```
┌─────────────────────────────────────────────────────────────┐
│  1. 离线游戏数据提取层 (scripts/)                              │
│  输入: 本地游戏 data/levels.package + data/strings/s-cn.localization │
│        + MIT 参考 schema.json                                │
│  输出: data/progress.json, data/walk.json, data/level-cells.json │
└──────────────────────────────┬──────────────────────────────┘
                               │ 构建时/开发时作为静态资源加载
┌──────────────────────────────▼──────────────────────────────┐
│  2. 本地只读存档监听服务 (server/)                             │
│  监控: %USERPROFILE%\Saved Games\Order of the Sinking Star\  │
│  接口: GET /api/saves                                        │
│        GET /api/saves/:slot/status                           │
│        GET /api/saves/:slot/history                          │
│        GET /api/events (SSE 实时推送变更)                     │
└──────────────────────────────┬──────────────────────────────┘
                               │ 自动拉取二进制存档
┌──────────────────────────────▼──────────────────────────────┐
│  3. 浏览器前端 (src/, Vite + TypeScript)                      │
│  ├── src/engine/  (MIT 复用: 存档解析、历史回放、迷雾、可达性模型) │
│  ├── src/nav/     (自研: 导航视图模型、环绕方位/距离、筛选排序)   │
│  └── src/ui/      (自研: 三层大地图 Canvas/DOM、右侧导航栏、状态栏)│
└─────────────────────────────────────────────────────────────┘
```

### 2.1 参考开源复用说明（MIT License）

- 复用 `xPaw/order-of-the-sinking-cost`（MIT License）的：
  - `data/schema.json`：游戏实体二进制结构定义；
  - `scripts/` 游戏数据提取管线（改造 `build-areas.ts` 优先读取本地游戏 `data/strings/s-cn.localization` 输出官方简中区域名）；
  - 核心只读解析与模型模块（`reader.ts`、`blob.ts`、`status-file.ts`、`history-file.ts`、`fog.ts`、`save.ts`、`walk/`、`model/`）；
  - 三层渲染地图底图（`map-ground.avif`、`map-sky.avif`、`map-underworld.avif`）。
- 保留完整第三方 MIT 版权声明（`THIRD_PARTY_NOTICES.md`）。

---

## 3. 核心模块详细设计

### 3.1 离线游戏数据提取层（`scripts/`）

- 自动定位本地游戏目录：按 `--game DIR` → `$SOKO_GAME` → Steam 注册表与 `libraryfolders.vdf` 顺序查找（本机已验证位于 `F:\SteamLibrary\steamapps\common\Order of the Sinking Star`）。
- 执行 `npm run data` 依次生成：
  - `data/levels.json`
  - `data/level_areas.json`（使用官方 `s-cn.localization` 生成中文区域名，如「交汇之地」「飞石成径」「光随镜转」等，缺省时回退 `en.localization`）
  - `data/fog.json`、`data/world.json`、`data/map.json`
  - `data/progress.json`、`data/walk.json`、`data/level-cells.json`
- 若游戏后续发布更新，重新运行 `npm run data` 即可重建最新数据。

### 3.2 本地只读存档同步服务（`server/`）

- 独立模块 `server/index.ts`（同时集成到 Vite dev 中间件及生产静态服务中，单进程启动，默认监听 `127.0.0.1:4173`）。
- **只读原则**：仅调用 `fs.readdir`、`fs.stat`、`fs.readFile` 与 `fs.watch`，绝不对游戏存档目录做任何写操作。
- **自动发现存档槽位**：扫描存档根目录（默认 `%USERPROFILE%\Saved Games\Order of the Sinking Star`，支持 `SOKO_SAVES` 环境变量覆盖）下包含 `Status.sokoban_status` 的子目录，按 `Status.sokoban_status` 和 `overworld.history` 中较新的修改时间降序排列，默认选中最近更新槽位（如 `默认`）。
- **API 契约**：
  - `GET /api/saves`：返回 `{ savesDir: string, slots: Array<{ id: string, name: string, updatedAt: number, hasHistory: boolean }> }`
  - `GET /api/saves/:slot/status`：返回 `Status.sokoban_status` 原始二进制（`application/octet-stream`）
  - `GET /api/saves/:slot/history`：返回 `overworld.history` 原始二进制（缺失时返回 `404`）
  - `GET /api/events`：SSE 流，推送 `save-changed`（含 `{ slot, updatedAt }`）与 `slots-changed` 事件
- **防抖与防截断**：监听存档根目录（含子目录）变更事件，合并 300ms 内的连续写入后再发出通知；若文件正在被游戏占用或读出长度为 0，后端延迟 150ms 重试最多 3 次。

### 3.3 导航领域模型（`src/nav/`）

封装在 `src/engine/` 之上，向下屏蔽底层引擎细节，向上给 UI 提供稳定、易测的纯数据结构：

1. **关卡导航状态分类（`NavLevelStatus`）**
   - `playable_new`：当前在大地图可达且入口已解锁、尚未通关、玩家尚未进入过（**核心高亮：新可打**）。
   - `playable_visited`：玩家已进入过但尚未通关、且当前可达（**核心高亮：进过未通**）。
   - `solved`：已通关关卡。
   - `locked`：未解锁或当前不可达关卡。

2. **剧透等级（`SpoilerMode`）**
   - `strict`（默认）：严格遵循存档迷雾——地图绘制未探索区域的迷雾遮罩；列表、区域筛选与搜索结果只包含迷雾外已发现的关卡与区域，绝不暴露未探索区域名称。
   - `map_revealed`：去掉底图迷雾以方便观察大地图地形全貌，但关卡点位仍只显示当前已解锁/可打/已通关关卡，隐藏未解锁关卡。
   - `full`：关闭迷雾并显示全部关卡（包含未解锁关卡，便于查漏补缺）。

3. **环形大地图方位与距离计算（`src/nav/direction.ts`）**
   - 依据游戏大地图 `190 × 156` 环形网格（`grid.wrapping = true`）使用 `wrapDelta` 计算角色坐标 `(hx, hy)` 到目标关卡入口 `(tx, ty)` 的最短有向位移 `(dx, dy)`。
   - 欧氏格数距离：`distance = Math.round(Math.hypot(dx, dy))`。
   - 八方位映射：严格按游戏世界坐标约定（`+X` 为正东、`-X` 为正西、`+Y` 为正北、`-Y` 为正南；渲染到底图屏幕像素时 `Y` 轴向上对应正北），通过 `Math.atan2(dy, dx)` 将角度均分为 8 个 45° 扇区，映射为「正北 / 东北 / 正东 / 东南 / 正南 / 西南 / 正西 / 西北」及「就在附近（≤3 格）」。
   - **跨层处理**：依据游戏 `z` 轴分层规则（地面 `[-4, 10)`、地下 `< -4`、天空 `[10, 75.16)`；若玩家位于快速传送地图房 `z >= 75.16` 则归入其对应目标层提示），当目标关卡与玩家不在同一世界层时，排序默认让同层关卡优先，卡片明确标注目标所在层（如「天空层 · 相对当前位置西北方」），并在点击定位时自动切换到目标层。

4. **中文命名与兜底策略（`src/nav/naming.ts`）**
   - 区域名：优先使用 `s-cn.localization` 官方简体中文区域名；未落在区域框内的边界关卡显示为「邻近 · <最近已探索区域中文名>」或「未命名区域」。
   - 关卡显示名：优先展示可读名称（中文区域上下文 + 关卡可读名/内部标识清晰排版），保证玩家既能凭区域与方位在游戏里迅速找到，也能在需要对照时辨识具体关卡。

### 3.4 前端界面设计（`src/ui/`）

采用深色护眼主题（适配副屏/切屏游玩体验，不刺眼），双栏响应布局：

1. **顶部状态栏**
   - 存档槽位下拉选择器 + 同步指示灯（实时监听中 / 同步中 / 断线重连提示）+ 最近更新时间 + 手动刷新按钮。
   - 三层世界切换 Tab：**地面 / 天空 / 地下**，每个 Tab 右上角显示该层当前可打关卡数量徽章（`playable_new + playable_visited`）。
   - 角色当前状态胶囊：例如 `当前位置：地面 · 交汇之地`（若存档记录玩家正处于某个谜题内，额外提示 `正在游玩：<关卡名>`）。
   - 剧透模式三段切换：`防剧透`（默认） / `看底图` / `全显示`。

2. **左侧交互大地图视图（`src/ui/MapCanvas.ts`）**
   - **渲染管线**：底图层（对应 `map-ground.avif` / `map-sky.avif` / `map-underworld.avif`）→ 迷雾遮罩层（`strict` 模式下绘制未探索暗色迷雾）→ 方位指引线层（选中关卡时，从角色位置沿最短环绕方向绘出虚线箭头与方向标签）→ 标记层（已通关弱化小点、已激活传送点轻图标、可打关卡高亮标记、玩家当前位置脉冲标记）。
   - **标记样式区分**：
     - 玩家当前位置：蓝白色双环定位标 + 轻微呼吸动画。
     - `playable_new`（新可打）：琥珀金色圆点 + 外圈柔和脉冲，一眼可辨。
     - `playable_visited`（进过未通）：青蓝色圆点 + 空心内环，与全新关卡明确区分。
     - `solved`（已通关）：半透明小绿点，地图左上角提供一键「显示/隐藏已通关」切换。
   - **地图操作**：滚轮以鼠标为中心缩放、左键拖拽平移、底部悬浮快捷按钮（「回到我当前位置」「适配全图」「隐藏/显示已通关」）。点击地图上任意标记可直接选中并在右侧高亮对应条目。

3. **右侧「可打关卡导航栏」（`src/ui/Sidebar.ts`）**
   - **统计摘要**：当前总计可打数（拆分为 `新可打 X` · `进过未通 Y`）。
   - **筛选与排序控件**：
     - 排序：`离我最近`（默认，同层优先）/ `按区域分组`
     - 状态过滤：`全部可打` / `仅新可打` / `仅进过未通`
     - 层级范围：`当前层` / `全部三层`（默认全部三层，点击跨层卡片自动切层）
     - 搜索框：按中文区域名或关卡名实时过滤（严格防剧透模式下仅检索已发现内容）
   - **关卡列表卡片**：展示状态色标、关卡名、中文区域名、所在层徽章、相对方位与格数距离（如 `东北方 · 约 24 格`）。点击卡片后，大地图平滑飞行居中并画出方位指引线。

---

## 4. 错误处理与容错策略

| 场景 | 处理方式 |
| --- | --- |
| 游戏存盘时文件写入未完成 | 后端 300ms 防抖 + 最多 3 次 150ms 重试；前端解析异常时保留上一帧有效数据并展示非阻塞 toast 提示，自动在 1 秒后重拉。 |
| 存档目录不存在或为空 | 页面展示清晰指引，列出当前检测的路径与如何通过 `SOKO_SAVES` 指定自定义路径，不崩溃。 |
| 存档缺少 `overworld.history` | 优雅降级：仍基于 `Status.sokoban_status` 展示可打关卡，顶部温和提示“缺少大地图历史记录，暂无法定位角色坐标与迷雾”。 |
| SSE 连接临时断开 | 浏览器 `EventSource` 自动重连，并在重连成功后主动全量同步一次存档，保证不漏变更。 |
| 玩家位于谜题内部 | 地图定位使用 `overworld.history` 中角色进入谜题前的最新大地图坐标，状态栏补充显示当前所在关卡。 |

---

## 5. 启动与使用方式

- **首次构建数据**：`npm run data`（从本地 Steam 游戏目录提取 `levels.package` 与 `s-cn.localization`）。
- **日常使用**：双击项目根目录的 `start.bat`（或运行 `npm start`），自动启动本地监听与 Web 服务并打开默认浏览器，关闭终端即停止。

---

## 6. 验证与测试计划

1. **单元测试（Vitest）**
   - `direction.test.ts`：验证大地图环形边界（Torus Wrap）最短位移、八方位角度映射、零距离「就在附近」、跨层优先级排序。
   - `nav-model.test.ts`：验证 4 种关卡状态分类、`strict` / `map_revealed` / `full` 三种防剧透模式下的可见性与区域搜索防泄露边界。
   - `server.test.ts`：验证存档槽位扫描、排序、防抖通知与缺失 `overworld.history` 时的 404 降级。
2. **本机真实环境端到端验证**
   - 针对本机游戏目录执行 `npm run data`，校验 `data/level_areas.json` 中官方简中区域名提取完整。
   - 接入本机真实存档 `C:\Users\Alyui\Saved Games\Order of the Sinking Star\默认`，启动本地服务后实测：
     - 正确识别玩家当前所在层、坐标与中文区域；
     - 列出当前可打未通关关卡，并在三层底图上正确叠加迷雾与标记；
     - 点击关卡后平滑居中并正确绘出环绕最短方位连线；
     - 模拟或触发存档文件更新时，页面在 1 秒内无感自动刷新。
