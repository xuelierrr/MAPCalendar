# MAPcalender 3.0.3：一键恢复浏览器数据

正式版，直接从 main 发布。新增面向普通用户的恢复向导，保留 v3 日志、自动备份、安全合并和 Obsidian Sync 能力。

## 怎么恢复

1. 在原浏览器日历“设置 → 数据 → 导出日程”，保存 `data.json`。
2. 在插件空日历首页，或“设置 → 数据”，点击 **恢复浏览器数据**。
3. **选择浏览器导出的文件**，核对个案、日程和循环数量。
4. 点击 **备份并恢复**。初始化、备份、合并和去重自动完成，不用选择数据源。
5. 完成后点击 **查看日历 / 稍后处理**。有差异时可展开普通文字比较，点击 **保留已有内容** 或 **使用浏览器内容**；也可稍后处理，双方版本一直保留。

模板与设置也会保留；导入文件缺少的已有记录不会被删除。失败时保留原数据和输入文件，可重试。同步目录、诊断和 JSON 工具移到“高级设置”。

## 更新

将附件 `main.js`、`manifest.json`、`styles.css` 替换到原插件目录，保留数据、日志与备份，重新加载插件；也可从 ZIP 的 `map-calendar/` 中取出这三个文件。独立浏览器使用附件 `calendar.browser.html`。所有参与编辑的设备应更新到同一版本。

升级前请导出当前数据并备份 Vault。本地恢复完成不代表 Obsidian Sync 云端传输完成。

## 验证范围

73 项 Node 测试、四组真实 Chrome 回归通过，覆盖完整向导、无来源选择的首次初始化、只读预览、重复导入、普通文字冲突选择、逐次写入中断和备份失败恢复。附件与 main 标签对应的构建一致，附 SHA256SUMS。

**NOT RUN：** 用户实际历史样本、真实系统目录授权、真实 Obsidian Sync 与移动设备完整验收、独立外部代码审查。原生句柄自动化采用 OPFS，不代替真实 Vault 验收。

[恢复指南](https://github.com/xuelierrr/MAPCalendar/blob/3.0.3/docs/BROWSER-MIGRATION.md) · [验收记录](https://github.com/xuelierrr/MAPCalendar/blob/3.0.3/docs/MIGRATION-VALIDATION.md)
