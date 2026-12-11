# 开发与验证

`calendar.html` 是实际内嵌页面的源码；`src/plugin.js` 是 Obsidian 宿主源码。
`main.js` 为生成文件，不要直接编辑。React 与 ReactDOM 保留在页面内，无 CDN 依赖。

构建（Python 3，无第三方依赖）：

```sh
python3 scripts/build.py
```

检查（Node.js 18 或更新版本）：

```sh
node scripts/check.mjs
node --test tests/*.test.cjs
```

发布包仍由 `main.js`、`manifest.json`、`styles.css` 三个文件组成。
源码提交与 Git 推送不等于发布；不要在未完成设备验收时创建发布版本。
