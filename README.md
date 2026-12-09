# MAPcalender · Obsidian 接入包

这是一个 **Obsidian 桌面端 / iPhone / iPad 插件**，把咨询日程的独立网页界面嵌入 Obsidian 面板。

## 它是什么

- 不是把 DSH 插件直接移植成 Obsidian 原生 UI，而是嵌入 `calendar.html`。
- 数据保存在 Obsidian 的 `localStorage` 中，与 DSH 里的数据互相独立。
- 咨询笔记是 Vault 里的普通 Markdown 文件。
- 支持 iPhone / iPad：`manifest.json` 的 `isDesktopOnly` 已设为 `false`。

## 桌面端与移动端的加载方式

- **桌面端**：通过 Obsidian 的本地资源地址加载 `calendar.html`，并尝试把 React / ReactDOM 缓存为 `calendar.local.html`，避免 iframe 外部脚本受 CSP 限制。
- **iPhone / iPad**：通过 Vault 适配器读取 `calendar.html`，把 React / ReactDOM 内联后用 `srcdoc` 加载，不依赖 `app://local`、Node.js `fs` 或 Electron。
- 两端都使用 `requestUrl` 获取 React；移动端获取成功时完全离线运行，失败时才回退到 `unpkg.com`。

## 安装（桌面端）

1. 找到你的 Obsidian Vault 目录。
2. 把 `MAPcalendar` 整个文件夹复制到：

   ```text
   <Vault>/.obsidian/plugins/MAPcalendar/
   ```

   目录内应包含：

   ```text
   manifest.json
   main.js
   styles.css
   calendar.html
   data.json（数据文件）
   ```

3. 打开 Obsidian → 设置 → 第三方插件。
4. 关闭安全模式，刷新插件列表。
5. 启用 **MAPcalender**。
6. 点击左侧 ribbon 的日历图标，或执行命令“打开咨询日程”。

## 安装（iPhone / iPad）

1. 先在电脑上把对应版本的 `consultation-calendar` 文件夹放入 Vault：

   ```text
   <Vault>/.obsidian/plugins/MAPcalendar/
   ```

2. 如果 Vault 在 iCloud Drive 中，等文件同步完成；也可以在 iPad 的“文件”App 中把整个插件文件夹复制进 Vault 的 `.obsidian/plugins/`。
3. 打开 Obsidian iOS/iPadOS → 设置 → 第三方插件（Community plugins）。
4. 关闭“受限模式 / Safe mode”，刷新插件列表。
5. 启用 **MAPcalender**。
6. 在左侧栏点击日历图标，或使用命令“打开咨询日程”。

移动端说明：

- 不显示“在浏览器打开”按钮和桌面状态栏；用 ribbon 或命令打开。
- 插件通过 `srcdoc` 嵌入，不访问 `app://local`，也不需要 Electron。
- 如果首次加载较慢，是在通过 `requestUrl` 获取 React；之后再打开会更快。
- 如果面板空白，先在桌面浏览器确认 `calendar.html` 正常，再检查 Obsidian 控制台。

## 导出日程 / 数据

- 设置 → 数据 → **导出日程**。
- 生成 JSON 数据文件，包含全部日程、个案、循环、设置和模板；DSH 与 Obsidian 使用同一数据结构。
- Obsidian 内保存到 Vault 的 `咨询日程导出` 文件夹；DSH/网页版使用浏览器下载。

## 设置分类

设置页分为：目标与结算、笔记、转介模板、个性化、数据。

## 个性化与结案

- 设置 → **个性化** → **正常结案撒花**，默认“撒花 + 彩色”。
- 可选：关闭 / 仅撒花 / 撒花 + 彩色。
- 结案时选择 **正常结案** 或 **个案脱落**。
- 正常结案按模式显示彩带/彩色；个案脱落始终无特效。
- 只有正常结案的那一次日程彩色。
- 结案按钮只在：编辑日程 → **本次安排**。
- 当日安排中，结案场次显示“已结案”，脱落场次显示“已脱落”。

## 使用说明

- 面板内是完整的咨询日程界面：日历、当日安排、建议、个案档案、设置、咨询笔记。
- 修改循环日程的日期、开始时间或线上线下方式时，可勾选：
  - **以后每次也使用这个日期、时间和线上线下方式**
  - 例如周四的咨询改成周三：勾选后，之后每周的周四日程都会移到周三，并沿用新的时间和线上线下方式。
  - 更新本次及之后的循环日程，之前的保留不变。
- 初筛后第 7 天和第 1 个月显示电话图标；点击打开“转介电话模板”，模板可多条保存和切换。
- 数据保存在 Obsidian `localStorage`：
  - `dsh.consultation-schedule.v2`
  - `dsh.consultation-schedule.seed.v8`（萱版导入标记）
  - `dsh.consultation-schedule.layout.v1`

## 咨询笔记

Obsidian 版在每条咨询日程下提供笔记按钮：

- 尚无笔记：**添加笔记**。
- 已有笔记：**查看笔记**、**添加新笔记**。
- 首篇标题：`个案名称-第x次`。
- 后续标题：`个案名称-第x次-2`、`-3`……
- 默认根目录：`咨询笔记`。
- 默认启用个案名称、线上线下标签。
- 每个个案可在“个案档案 → 笔记标签”设置专属标签。
- 可设置是否按个案名称创建子文件夹。

## 常见问题

### 面板空白（桌面）

1. 在浏览器中双击打开 `calendar.html`，确认界面本身正常。
2. 检查 Obsidian 控制台的资源路径、CSP 或 React 加载错误。
3. 如果 React 获取失败，让 Obsidian 能访问 `unpkg.com`，或使用移动端的 `srcdoc` 方式排查。

### 面板空白（iPhone / iPad）

1. 确认插件文件夹完整，`calendar.html` 与 `main.js` 在同一目录。
2. 确认 `manifest.json` 中 `isDesktopOnly` 为 `false`。
3. 重启 Obsidian 后重新启用插件。
4. 如果 React 获取失败，检查网络；插件会尝试回退到 CDN。

### 数据在哪里

在 Obsidian 的浏览器存储中，不是 Vault 文件；换设备或重装前请先备份。  
萱版首次打开会用 `seed.v8` 把当前 DSH 数据导入 Obsidian。

## 限制

- 这是 iframe 嵌入方案，不是 Obsidian 原生 UI 移植。
- 笔记按钮只在 Obsidian 内出现。
- iOS/iPadOS 的 WebView 与桌面 WebView 行为略有差异；如果遇到 iframe 脚本或存储限制，先检查 Obsidian 控制台。
