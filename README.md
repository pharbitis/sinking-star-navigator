# 沉星之序 · 可打关卡实时定位器 (Sinking Star Navigator)

[English README](README.en.md)

面向解谜游戏《沉星之序》（*Order of the Sinking Star*）的本地中文网页辅助工具，专注于解决大地图递进解锁过程中「**不知道目前还有哪些关卡可打、大概在哪儿**」的痛点。

## 核心特性

- **自动监听本地存档**：无需手动选择文件夹，自动扫描 `%USERPROFILE%\Saved Games\Order of the Sinking Star\`，通过 SSE 实时同步 `Status.sokoban_status` 与 `overworld.history` 变更（全程只读，绝不修改存档）。
- **默认严格防剧透**：基于存档迷雾状态遮罩未探索区域，不泄露未探索区域名与未发现关卡；可一键切换 `防剧透` / `看底图` / `全显示`。
- **三层大地图交互定位**：支持 **地面 / 天空 / 地下** 三层高清游戏底图缩放拖拽，各层标签实时显示当前可打关卡数量。
- **角色定位与环绕方位指引**：醒目标记当前角色位置与所在中文区域，区分「**新可打**」与「**进过未通**」，点击任意关卡自动切层飞行居中，并按大地图环形边界（Torus Wrap）最短路径绘出方位虚线与八方位/格数提示。
- **官方简体中文区域名**：直接从你本机游戏目录的 `data/strings/s-cn.localization` 与 `data/levels.package` 离线提取数据。
- **中英界面切换**：顶栏可切换 English，中文仍为默认语言，选择会保存在浏览器本地。

距离按同层优先、环绕地图最短直线计算，不计障碍和换层成本。跨层目标会标出目标层，进入传送大厅时暂停方位指引。存档历史缺失或不完整时，防剧透模式遮住底图，只把存档能确认的关卡计入列表。

## 环境要求

- Windows（已安装 Steam 版《沉星之序》）
- [Node.js](https://nodejs.org/) v22.6+（推荐 v24+，使用原生 TypeScript 运行支持）

## 快速开始

### 方式一：下载 Release 便携包（推荐）

1. 前往 [Releases](https://github.com/pharbitis/sinking-star-navigator/releases/latest) 下载 `sinking-star-navigator-v*-win-portable.zip` 并解压到任意目录。
2. 确保本机已安装 Node.js v22.6+，直接双击 `start.bat` 即可启动并自动打开浏览器（无需 `npm install`）。

### 方式二：从源码运行（支持游戏更新后自行重新提取数据）

```bash
# 1. 安装依赖
npm install

# 2. 从本机游戏提取地图、官方中文区域名与可达性数据（首次或游戏更新后运行）
npm run data

# 3. 构建前端资源
npm run build

# 4. 启动本地服务并访问 http://127.0.0.1:4173/
npm start
```

在 Windows 上，也可以直接双击根目录的 `start.bat` 一键完成检查、启动与打开浏览器。

### 自定义路径（可选）

- 指定游戏目录：`npm run data:levels -- --game "D:\Path\To\Order of the Sinking Star"` 或设置环境变量 `SOKO_GAME`
- 指定存档目录：设置环境变量 `SOKO_SAVES`
- 指定端口：设置环境变量 `PORT`（默认 `4173`）

## 开发与测试

```bash
npm run dev        # 启动开发服务器（含本地存档 API 与热更新）
npm run typecheck  # TypeScript 类型检查
npm test           # 运行单元测试
```

## 鸣谢与许可

- 本项目采用 MIT License 开源（详见 [LICENSE](./LICENSE)）。
- 存档解析、数据提取管线、大地图可达性引擎及三层地图底图基于 [xPaw/order-of-the-sinking-cost](https://github.com/xPaw/order-of-the-sinking-cost)（MIT License），详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
- 本工具为非官方社区辅助工具，与 Thekla, Inc. 无关联。游戏内容与本地化数据均由玩家在本地从自有正版游戏文件中提取，仓库本身不包含任何游戏提取数据或个人存档。
