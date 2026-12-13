# 开发与验证

## 源码与生成文件

| 文件 | 职责 |
|---|---|
| `calendar.html` | 实际内嵌 React 页面，含本地 React / ReactDOM |
| `src/plugin.js` | Obsidian 视图、笔记功能、事件与消息桥 |
| `src/sync-core.js` | 数据校验、差异计算、因果回放、冲突版本 |
| `src/sync-service.js` | 宿主队列、本地双副本日志、共享文件、迁移与备份 |
| `src/sync-client.js` | 页面未确认修改、消息桥重试、远端到达时保留本地编辑 |
| `src/sync-browser.js` | localStorage / 授权目录适配器、目录身份、权限降级和旧页面恢复 |
| `calendar.browser.html` | 与插件内嵌页面一致的完整浏览器生成文件 |
| `main.js` | 由上述源码生成的插件入口，不要直接编辑 |
| `scripts/build.py` | 无第三方依赖的打包器 |

构建时将同步核心同时内嵌到宿主和页面，服务与客户端也内嵌入对应入口。不会在运行时依赖仓库的 `src/`、Python、npm 包或本地 `calendar.html`。

桌面仍生成 `calendar.local.html` 缓存并通过 `app://local` 加载，以便读取旧 iframe 存储；移动端使用 `srcdoc`。宿主仅注入当前 Vault 的持久化设备身份，不再通过页面脚本把旧 `data.json` 强行覆盖到页面。

## 构建和检查

需要 Python 3 和 Node.js 18 或更新版本；无需安装 npm 依赖。

```sh
python3 scripts/build.py
node scripts/check.mjs
node scripts/test.mjs
```

检查脚本先验证生成文件与全部源码一致，再检查入口和内嵌脚本的语法、无外部 script 引用及基础样式约束。只检查一致性、不写文件也可执行：

```sh
python3 scripts/build.py --check
```

修改源码后必须重新构建并一并提交 `main.js`。测试使用临时内存 Vault，不访问用户 Vault、网络或 Obsidian 账号。

浏览器消息桥验证：

```sh
node scripts/browser-smoke.mjs /tmp/map-calendar-smoke.html
node scripts/browser-replicas.mjs /tmp/map-calendar-browser-replicas.html
```

用 Chromium 打开生成的页面，顶层结果应显示 `PASS`。该验证使用实际生成包中的 HTML、真实 React 和注入的内存宿主，覆盖来源选择、迁移备份、并发版本展示及冲突解决；不连接真实 Obsidian Sync。双界面验证另覆盖从 A 创建活动、B 接收并在真实表单编辑、A 收到修改的完整往返。

## 协议约定

- 继续兼容协议版本 3；新初始化与新操作增加 `datasetId`。
- 每个操作使用唯一 `opId`、父操作列表 `parents` 和一组 `mutations`。回执丢失后重试原始命令 ID，不重新生成操作。
- 依赖优先于设备时间。并发操作按标识的字符顺序确定稳定预览，不依赖设备语言的排序规则。
- 缺失依赖等待后续文件，循环依赖或同标识不同内容报错。
- 同一记录的并发版本全部保留；解决操作依赖当前所有已应用分支。
- 删除以操作记录保留，不删除历史文件。
- 老 v3 操作没有 `datasetId`，仅在选定的旧初始化上下文中回放。多个旧初始化无法自动确定归属，需明确选择并保留备份。
- 不把本地设备身份、队列和备份作为跨设备共享源。
- 共享文件只写一次：先写隐藏临时文件并校验，生产环境通过公开 `Vault.create` 创建正式文件，通知应用识别文件变化。不要使用全量快照覆盖来“简化”同步。
- 多初始化选择必须记录完整的内容选择，并采用确定的共同基准，避免各设备私自固定不同数据集。
- 页面未确认命令各占一个本地存储键，确认只删除该命令；多命令迁移通过单个恢复计划保证中断后可续做。
- 表单打开时暂缓远端数据展示，保存时先记录原编辑基准下的命令，再应用远端快照。
- 所有宿主操作串行化；本地持久化失败时不返回保存成功。
- 页面可能在远端读取或写入等待期间继续编辑；合并响应必须保留未确认命令。

## 发布边界

安装包仍是 `main.js`、`manifest.json`、`styles.css`。构建和 Git 推送均不会创建 Release。

当前版本为 `3.0.3`，兼容性映射位于 `versions.json`。验证范围与尚未执行的真实设备检查见 [验证记录](TESTING.md)。当前没有自动清理日志或压缩历史；新增这些功能前必须设计离线设备确认与依赖保留机制。

安装包及校验文件可通过以下命令生成，输出目录必须明确指定：

```sh
python3 scripts/package-release.py --output /tmp/MAPcalender-3.0.3
```

归档包含 `map-calendar/` 下的三个插件文件、许可和说明文档。源代码与构建脚本以 GitHub 仓库为准；安装归档不包含开发源码。发布流程先上传草稿附件、核对内容及校验和，再发布。

## 本次迁移修复候选

构建同时生成 `main.js` 与 `calendar.browser.html`，`--check` 对两者逐字比对。Windows 使用 `python scripts/build.py`；Node 检查器使用 `PYTHON` 环境变量指定解释器，默认 Windows 为 `python`，其他系统为 `python3`。文件编码显式为 UTF-8。

新增浏览器测试：

```sh
node scripts/browser-smoke.mjs artifacts/browser-smoke.html
node scripts/browser-replicas.mjs artifacts/browser-replicas.html
node scripts/browser-migration.mjs artifacts/browser-migration.html
node scripts/run-browser-tests.mjs
```

需先创建 `artifacts` 目录；运行器使用系统 Chrome（可用 `CHROME` 指定路径）、临时配置与 loopback HTTP，同时验证 `file://` 降级。证据保存为 JSON 和截图。原生目录句柄测试使用 OPFS，不代表系统目录选择器、真实 Obsidian 或云端验收。安装归档增加根目录的 `calendar.browser.html`；插件安装仍只用三个插件文件。3.0.2 按维护者明确要求直接在 main 正式发布；尚未执行的测试见 [验收报告](MIGRATION-VALIDATION.md)，不因发布而改记为通过。

`src/recovery-ui.js` 提供简化恢复对话框和普通文字冲突比较，构建时一并内嵌。`calendarImport` 的 `initialize: true` 在宿主串行事务内先校验备份，再初始化、合并和保存，页面无需分步切换来源。新增 `imported` 操作元数据保留导入来源并优先预览已有冲突版本，不删除任何分支；所有设备应更新到相同版本以保持预览一致。
