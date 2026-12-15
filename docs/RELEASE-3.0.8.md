# MAPcalender 3.0.8

## 基准文件

- 从 GitHub `3.0.3` 标签下载了完整源码归档。
- 下载了 3.0.3 的全部 Release 附件：
  - `main.js`
  - `manifest.json`
  - `styles.css`
  - `calendar.browser.html`
  - `README.md`
  - `SYNC.md`
  - `SHA256SUMS`
  - `MAPcalender-3.0.3.zip`
- 原始附件保存在 `artifacts/release-3.0.3/`，并用附件中的 `SHA256SUMS` 校验通过。

## 修改

在完整 3.0.3 工程上保留 3.0.4–3.0.7 的全部修改，并升级到 3.0.8：

- 一对一个督日期选择与星期限制；
- 设置 → 数据：给 Obsidian 用户看的同步步骤，不含 DSH 文案；
- 设置 → 记录批量删除：分类数量、卡片行、选中样式和移动端排版；
- 设置 → 关于：作者 YUTOj、版本 3.0.8、项目 MAPCalendar；
- DSH 侧栏插件同步到 3.0.8。

## 验证

- `python scripts/build.py --check` 通过。
- `node scripts/check.mjs` 通过。
- 73 项 Node 测试通过。
- 3.0.3 Release 附件全部匹配 `SHA256SUMS`。
- 真实 Obsidian Sync、移动端真机仍为 NOT RUN。
