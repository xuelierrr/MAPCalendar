# MAPcalender

Obsidian 咨询日程插件，支持桌面端、iPhone 和 iPad。提供咨询与初筛、督导、自定义活动、循环安排、个案管理、笔记创建、目标结算及个性化设置。

当前测试版本为 **3.0.2-beta.1（预发布）**，经维护者确认开放用户测试；稳定版仍为 3.0.1。测试版安装包与说明见 [GitHub Release](https://github.com/xuelierrr/MAPCalendar/releases/tag/3.0.2-beta.1)。升级前先导出浏览器和插件数据，并备份 Vault；真实 Obsidian Sync、系统目录授权和移动设备验收尚未完成。

## 安装

备份现有数据后，将以下三个文件放到插件目录，再启用插件：

```text
<Vault>/.obsidian/plugins/map-calendar/
├─ main.js
├─ manifest.json
└─ styles.css
```

插件 ID 为 `map-calendar`。旧安装使用其他插件文件夹名称时，保留原目录升级，以继续读取本设备的旧数据。

左侧日历图标、状态栏或命令 `MAPcalender: 打开日历` 均可打开插件。移动端也可以通过 Obsidian 的插件设置打开。

## Obsidian Sync

插件将初始化数据和修改日志存放在当前 Vault 的 `MAPcalender/sync-v3/` 中，由 Obsidian Sync 传输。无需登录额外的插件同步服务，也无需选择 Windows 文件夹。

在每台设备上：

1. 连接同一个 Obsidian Sync 远程 Vault。
2. 开启 Sync 的 **同步所有其他类型 / Sync all other types**，以传输 JSON 文件。
3. 确认 `MAPcalender` 文件夹未被排除。
4. 安装并启用相同的修复版本；如需 Sync 同时分发插件，也开启对应的社区插件同步选项。

首次升级时，在日历 **设置 → 数据** 中选择数据来源。可以先导出各来源的 `data.json` 核对内容，再点击“备份并合并所有来源”。其他设备应先等待同步文件到达；不要在文件尚未到达时反复初始化。

- 不同记录的并发修改会合并。
- 同一记录或同一组设置的并发修改，会在设置中显示双方版本，可选择一个或编辑合并。
- 多设备分别初始化时，明确选择内容后会采用共同的数据集基准；不同选择会作为并发修改处理。
- 本地保存失败会明确提示；已确认保存的待发送修改由插件宿主在后台重试，关闭日历面板不影响重试。
- “已保存本地”表示插件已落盘；云端传输进度以 Obsidian Sync 的状态和日志为准。
- 旧 `MAPcalender/同步数据.json` 仅作为迁移候选，不再持续覆盖。

配置、迁移、冲突与恢复步骤见 [同步指南](docs/SYNC.md)。

## 日历功能

- 咨询与初筛：个案管理、循环日程、状态变更、结案效果和咨询时长统计。
- 督导：个督 / 团督、常规与短时场次、每周循环和独立结算；不计入咨询时长。
- 自定义活动：名称、时间、参与人、地点、备注和每周循环；不计入咨询时长。
- 笔记：按咨询、督导、自定义活动创建与打开 Vault 内的 Markdown 笔记。
- 日历：跨年滚动、时间冲突提示、日程颜色和个案颜色。
- 设置：目标周期、学期延续、笔记目录、模板、主题和个性化效果。
- 布局：桌面窄窗口与移动设备响应式布局；界面布局偏好留在本设备。

## 备份与导入

**设置 → 数据 → 导出日程** 会创建一个带时间的 Vault 文件夹：

```text
MAPcalender 数据备份 Data Backup YYYY-MM-DD HH-mm/
├─ data.json
└─ 数据说明 Data Notes.md
```

恢复时使用 **设置 → 数据 → 导入 data.json**。先自动备份并校验，再按记录 ID 合并：相同内容去重，不删除文件中未包含的已有记录；同 ID 不同内容、删除与导入、不同设置均保留为待处理冲突。解决结果继续通过 v3 日志同步。

插件目录的 `data.json` 仅是首次迁移候选。手动替换它不会覆盖已建立的同步日志，不再作为日常恢复方式。迁移前及解决冲突前会在插件目录的 `sync-backups/` 中生成校验过的本地备份。

## 开发

`calendar.html` 为实际页面源码；`src/plugin.js` 为宿主源码；`src/sync-*.js` 为同步模块。`main.js` 和 `calendar.browser.html` 是生成文件。开发源码 `calendar.html` 直接打开时提供原缓存导出入口；日常浏览器使用构建产物或插件的“在浏览器打开”。

```sh
python3 scripts/build.py
node scripts/check.mjs
node scripts/test.mjs
```

构建不依赖 npm 包或网络。React 18.3.1、ReactDOM 18.3.1 与页面全部内嵌；发布包仍只有三个插件文件。浏览器迁移及授权步骤见 [迁移指南](docs/BROWSER-MIGRATION.md)。详见 [开发说明](docs/DEVELOPMENT.md)、[验证记录与设备验收](docs/TESTING.md) 和 [更新记录](CHANGELOG.md)。

## 当前边界

- 已完成自动化测试与浏览器消息桥验证；已验证独立文件系统副本及两个真实 React 界面的往返同步；未执行真实 Obsidian 账号的桌面、iOS、Android 云端验收。
- “在浏览器打开”以及构建产物 `calendar.browser.html` 共用 v3 引擎。未授权时明确显示独立存储；授权同一 Vault 根目录后使用同一 `MAPcalender/sync-v3/`。浏览器没有 Obsidian 笔记消息桥，笔记功能仍需在插件内操作。
- 日志暂不自动压缩或清理，避免离线设备依赖的操作被提前删除。不要手动删除 `sync-v3` 中的历史操作。
- 多份初始化先备份再按 ID 合并；不会按姓名猜测去重，不同内容必须处理冲突。原文件及历史日志保留。
- 本次未修改 `LICENSE.md`；使用与分发仍遵循仓库现有许可。

本次修复的测试证据、二次审查及 P0 发布阻断项见 [验收报告](docs/MIGRATION-VALIDATION.md)。
