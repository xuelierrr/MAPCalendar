# MAPcalender

MAPcalender 是一个 Obsidian 咨询日程插件，支持桌面端、iPhone 和 iPad。

## 版本

- manifest id：`map-calendar`
- 版本：`2.8.5`
- 仅新版，不包含萱版或个人数据。

## 安装

```text
<Vault>/.obsidian/plugins/map-calendar/
```

也可以把 `MAPcalendar` 文件夹复制到：

```text
<Vault>/.obsidian/plugins/MAPcalendar/
```

插件只包含：

```text
main.js
manifest.json
styles.css
```

日历界面（HTML、React、ReactDOM）已全部内嵌进 `main.js`，不需要也不会加载 `calendar.html`。没有远程脚本、CDN 或外部样式请求。

## 桌面端缓存

桌面端不会从 Release 读取 HTML。插件会把内嵌 HTML 生成到插件目录：

```text
calendar.local.html
```

然后通过 Obsidian 的资源路径（app://local）加载。这样保留旧的桌面 localStorage origin，避免升级后历史数据不可见。该文件是运行时缓存，不属于 Release 产物。

移动端继续使用内嵌 HTML 的 `srcdoc`，不调用 Node/Electron API。

## 入口

- 桌面：左侧日历图标、状态栏、命令面板。
- iPhone / iPad：启用插件后自动尝试打开；也可在设置 → 第三方插件 → MAPcalender → “打开日历”。
- 命令：`MAPcalender: 打开日历`。

## data.json

设置 → 数据 → 导出日程 会创建：

```text
MAPcalender 数据备份 Data Backup YYYY-MM-DD HH-mm/
├─ data.json
└─ 数据说明 Data Notes.md
```

- `data.json` 是原始数据，可直接使用。
- 恢复推荐：设置 → 数据 → 导入 data.json。
- 或替换插件目录的 `data.json`，重新加载插件后自动导入。

手动替换路径：

```text
<Vault>/.obsidian/plugins/map-calendar/data.json
```

如果插件文件夹叫 `MAPcalendar`，则使用：

```text
<Vault>/.obsidian/plugins/MAPcalendar/data.json
```

导入或替换会覆盖当前数据，且不可撤销。

## 跨设备同步

iOS 插件把数据写入：

```text
MAPcalender/同步数据.json
```

使用 Obsidian Sync、iCloud 或其他 Vault 同步服务同步该文件；Windows 版选择同一个 `MAPcalender` 文件夹即可。

## 已知说明

- 插件不依赖 `app://local`、Node.js `fs` 或桌面本地 HTML 文件。
- 日历通过内嵌 HTML 的 `srcdoc` 加载。
- 面板空白时，先确认插件已启用，再查看 Obsidian 开发者控制台。
- 本插件不写入全局 CSS，不包含 `!important`，不加载远程样式。
