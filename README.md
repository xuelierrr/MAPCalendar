# MAPcalender 2.9.8

MAPcalender 是一个 Obsidian 咨询日程插件，支持桌面端（Windows/macOS/Linux）、iPhone 和 iPad。

## 2.9.8 UI 调整

- 新建日程不再弹二级分类界面，直接打开表单，在节次类型右侧选择：初筛、咨询、督导、自定义。
- 督导/自定义表单与咨询共用同一个弹窗，宽度一致。
- 个性化拆分为“结案特效”和“日程颜色”两个并列板块。
- 结案颜色可单独选择。
- 日程颜色改为圆形缩略图选择。
- 个案颜色改为搜索 + 下拉选择，再用缩略图设置颜色。
- 炫彩颜色减少为一个虹彩，其余改为柔和双色渐变。
- 设置页有未保存修改时，离开会提示是否保存。

## 版本与合规

- manifest id：`map-calendar`
- 版本：`2.9.8`
- 正式 Release 只需：`main.js`、`manifest.json`、`styles.css`
- 不含个人数据
- CSS 无 `!important`、无远程 `@import`
- 不加载 CDN、远程脚本或本地 HTML 文件

## HTML 打包方式

- 日历 HTML、React 18.3.1、ReactDOM 18.3.1 在构建时全部内嵌进 `main.js`。
- Release 不包含 `calendar.html`。
- 桌面端从内嵌 HTML 生成运行时缓存 `calendar.local.html`，通过 `app://local` 加载，保留旧版桌面 localStorage origin。
- 移动端使用内嵌 HTML 的 `srcdoc`，不调用 Node/Electron API。
- “在浏览器打开”仍保留，打开的是已生成的完整本地页面。

## 新增功能

### 督导

- 个督 / 团督。
- 团督默认 2 小时；个督 90 分钟 + 45 分钟两档。
- 默认规律：每 3 次 90 分钟后安排 1 次 45 分钟。
- 规律可在“设置 → 督导”修改：常规次数、常规时长、短时、团督时长、默认方式、笔记根目录。
- 支持每周循环；45 分钟场次开始时间可设置。
- 不计入咨询时长，首页不显示督导时长；周期结算下单独统计。
- 本次安排没有爽约、取消、结案。
- 督导名字选填。
- 笔记文件夹：`督导笔记/<督导名>-个督笔记` 或 `督导笔记/<督导名>-团督笔记`。
- 单篇笔记按日期和“第几次”命名。

### 自定义活动

- 自定义活动名称、开始/结束时间、每周循环。
- 可添加参与人、地点、备注。
- 不计入任何时长。
- 笔记标题为活动标题，根目录为 `自定义活动笔记`。

### 日历与颜色

- 跨年日历：可滚动下一年全年。
- 首页目标文本旁增加“修改”，点击进入目标与结算。
- 个性化新增日程颜色：线上、线下、初筛、督导、自定义活动。
- 可选基础颜色、虹彩、极光、落日、糖果、海雾、霓虹等渐变。
- 单个个案可单独设置颜色。

### 响应式

- macOS/Windows 桌面窄窗口自动堆叠。
- iPhone/iPad：
  - 日历改为 7 列，隐藏左侧周标记；
  - 设置分类可横向滚动；
  - 弹窗限高并内部滚动；
  - 安全区 padding；
  - 日历高度使用视口高度上限。

### 同步

- iOS 将数据写入 `MAPcalender/同步数据.json`。
- Windows 菜单：同步 → 选择同步文件夹，选择同一个 `MAPcalender` 文件夹。
- 使用 Obsidian Sync / iCloud / 其他 Vault 同步服务同步。
- 督导、自定义活动、颜色与笔记设置随数据同步。

## 安装

```text
<Vault>/.obsidian/plugins/map-calendar/
```

也可以使用包内 `MAPcalendar` 文件夹；manifest id 仍为 `map-calendar`。

## data.json

设置 → 数据 → 导出日程 会创建：

```text
MAPcalender 数据备份 Data Backup YYYY-MM-DD HH-mm/
├─ data.json
└─ 数据说明 Data Notes.md
```

- `data.json` 为原始数据，可直接导入。
- 推荐：设置 → 数据 → 导入 data.json。
- 也可替换插件目录的 `data.json`，重新加载插件后自动检测并导入。
- 导入或替换会覆盖当前数据，且不可撤销。

## 构建

```powershell
node dist/obsidian-build/build.mjs
node dist/obsidian-build/test-release.mjs
node --check dist/obsidian-release/MAPcalendar/main.js
```

构建会验证 React 标签、无 CDN、无外部 script、无个人种子、无 `!important`、无 Release HTML，并执行 `node --check`。

## 已知说明

- 未在真实 Obsidian iOS/Android/桌面环境执行端到端测试，发布前需要人工验证。
- 同步仍使用现有共享快照文件；大规模多设备冲突解决未在本版本完成。
- 外部浏览器使用 `file://` 本地页面，其 localStorage 与 Obsidian 内 iframe 可能不是同一 origin。
