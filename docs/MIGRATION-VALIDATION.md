# 浏览器与 Obsidian 数据一致性修复验收

日期：2026-12-13（Asia/Shanghai）。版本：**3.0.2-beta.1，预发布用户测试**。维护者在本次对话中明确授权直接发布供用户测试；此授权允许预发布，但不表示真实设备验收已经完成，稳定版 P0 门禁仍保留。当前稳定版 3.0.1 不替换。

## 源码核对

`git ls-remote origin HEAD` 已成功核对：`c717b430d07ef925ccfbaaa9d4c617bb8ce56cdf`，与本地修改前 HEAD 一致。最初沙箱内代理 / DNS 失败，随后只读远端核对成功。

原始原因均确认：外部浏览器 localStorage 与 Obsidian Vault 隔离；宿主无法直接迁移外部缓存；原导入直接 `setData(normalizeStored(raw))` 替换数据；原来源选择以完整快照覆盖所选基准。另发现按姓名合并个案和删除无场次循环计划的标准化行为。

## 改动

- `src/sync-browser.js` 为独立浏览器接入同一核心、服务与客户端。未授权时使用 localStorage 中的 v3 日志；授权 Vault 根目录后读写同一共享目录。目录身份存入 IndexedDB；私有日志仍在浏览器本机，完整备份写入 Vault。
- `mergePlan` 与服务 `importData` 只添加或保留并发分支，不因导入缺项而删除记录。不同值、设置和删除冲突留在 v3 日志。已有冲突的任何分支均不在导入时消失。
- 来源迁移先备份再合并所有已知来源；原始 v1/v2 缓存不删除，并保存回读校验的原文备份。导入前备份包含原始输入、候选、草稿、完整日志与队列。
- 保留同名不同 ID 个案与无场次循环计划。标准化会改变记录集合时阻止导入，导出直接读取原始同步数据及待确认修改。
- 浏览器独立、已连接、待重授权状态明确展示；权限检查失败不报告保存成功。页面锁隔离复制标签页；已关闭页面的匹配日志与队列可恢复。
- 构建产生 `main.js` 与 `calendar.browser.html`；一致性检查覆盖两者，安装包增加独立浏览器页面，插件安装仍只需三个插件文件。无新增运行时网络依赖或云服务。

## 自动化与实际证据

Windows、Node.js 24.24.0、Python 3.9.13、Chrome 158.0.8127.108：**68 项 Node 测试全部通过；4 组真实 Chrome 测试全部通过；入口与 10 段内嵌脚本语法通过；生成文件逐字一致。**最终命令日志与浏览器结果位于 `artifacts/`。Node 测试、构建结果、浏览器版本与具体结果以这些文件为准；不能把旧版 `docs/TESTING.md` 的历史验证当作本次验收。

- `artifacts/node-tests.txt`：68 项 Node 测试的逐项原始输出。
- `artifacts/build-check.txt`：生成文件一致性及脚本解析输出。
- `artifacts/browser-results.json`：Chrome 实际版本与四组测试完整结果。
- `artifacts/browser-migration.png`、`artifacts/browser-file-fallback.png`、`artifacts/host-smoke.png`、`artifacts/two-react-replicas.png`：对应实际页面截图。
- `artifacts/release-beta/`：3.0.2-beta.1 预发布附件、安装 ZIP、浏览器页面和 SHA256SUMS。

执行方式：

```text
python scripts/build.py
node scripts/check.mjs
node scripts/test.mjs
node scripts/browser-smoke.mjs artifacts/browser-smoke.html
node scripts/browser-replicas.mjs artifacts/browser-replicas.html
node scripts/browser-migration.mjs artifacts/browser-migration.html
node scripts/run-browser-tests.mjs
python scripts/package-release.py --output artifacts/release-beta
```

浏览器运行器使用全新临时 Chrome 配置，无头运行；不访问用户实际 Vault 或 Obsidian 账号。原生 FileSystemDirectoryHandle 测试使用 **OPFS**，没有用系统目录授权弹窗。权限拒绝 / 故障注入属于模拟测试。

## 强制自查

| 要求 | 本次证据 | 真实设备验收 |
|---|---|---|
| 旧浏览器历史完整迁移 | v1/v2 同时存在的真实 React 读取、原文不变与备份；七类记录、七组设置和模板的精确值测试 | 用户实际历史样本 **NOT RUN** |
| 双方已有数据安全合并 | Node 全集合合并；Chrome 原生句柄中双方历史合并，备份回读 | 实际 OS Vault **NOT RUN** |
| 重复迁移不重复记录 | 同 ID 同内容重复导入不增加操作，原记录不删除 | 大型用户数据 **NOT RUN** |
| 中断 / 失败无数据丢失 | 导入每次写入边界故障、备份损坏、配额不足、重启恢复及原始数据保留 | 断电 / 真实进程强杀 **NOT RUN** |
| 日程、个案、督导、循环、模板及设置保留 | Node 全集合精确值；Chrome 同名不同 ID 个案及无场次循环保护 | 用户实际样本和完整功能回归 **NOT RUN** |
| Obsidian Sync 跨设备传输 | 独立磁盘副本和真实双 React 页面仅交换共享 JSON；插件使用 Vault.create 的测试 | 真实账号桌面 ↔ iOS / Android 云端 **NOT RUN** |
| 浏览器 / Obsidian 并发不静默覆盖 | 已有三方冲突、删除 / 导入冲突、并发导入 / 编辑、原生句柄双方冲突保留 | 真实 Obsidian 与外部浏览器并发 **NOT RUN** |
| 权限不足 / API 不支持正确降级 | 目录拒绝模拟；原生句柄重授权；file:// 禁用目录 API 的真实界面降级 | 系统授权弹窗拒绝 / 撤销、Safari / Firefox / 移动浏览器 **NOT RUN** |
| 桌面 / 移动 / 浏览器无回归 | 宿主加载、公开 Vault API、真实 React 表单往返、浏览器导入控件 | 真实桌面与移动笔记、布局、所有业务流程 **NOT RUN** |
| 最终构建与源码一致 | main.js 与浏览器生成文件逐字比较；归档附件、版本、ZIP 和 SHA256 自动校验 | 稳定版 Release **NOT RUN**；测试版发布按维护者本次授权执行 |

“已保存本地”及浏览器的“已连接”均不证明云端上传或另一设备接收完成。最终发布前必须对上述 NOT RUN 项补齐设备版本、Sync 设置、实际数据计数 / 内容、备份位置、操作日志及接收端证据。

## 第二轮代码审查

实现后单独审阅了核心、服务、浏览器适配器、客户端、界面和构建 diff，重点检查故障与并发路径，未仅检查正常路径。此轮由本次实施代理完成；**独立人员或另一个代理的代码审查为 NOT RUN**，不能冒称有外部审查者。

审查发现并已修正：

1. 只处理当前 v2 键会遗漏同时存在的 v1 历史：两个键均备份并迁移。
2. 显示标准化可能截断或改写导出内容：新增原始快照加待发送队列的导出路径。
3. 同名个案按姓名合并、无场次循环被删除：改为保留不同 ID 和无场次循环，记录集合变化时拒绝导入。
4. 已有并发分支或删除记录可能被普通导入覆盖：基于寄存器保留分支，导入不同值作为无父分支，基线冲突显式写入保留版本。
5. 页面刷新后队列可能被投到独立数据集：保留 Vault 身份，未重授权时只恢复私有快照并拒绝写入，允许带未确认队列重新授权。
6. 复制标签页可能复制可变日志身份：Web Locks 检测并分配新页面身份；关闭旧页面后的匹配队列按原命令 ID 恢复。
7. 导入 / 冲突解决后设置表单可能仍保存旧草稿：显式操作后重建设置表单，冲突在主界面也提示。
8. Windows 下 Python 别名、默认编码和校验和换行影响验证：解释器选择、UTF-8 与 CRLF 解析已修正。

这些修正均有相应自动化或浏览器回归覆盖；没有证据的真实设备路径保留为 NOT RUN。

## 剩余风险与 P0 门禁

- **发布阻断：** 真实用户历史样本、系统目录授权、Obsidian 外部文件检测、真实 Sync 与移动设备验收未完成；独立外部代码审查未执行。不能据现有测试宣称所有强制自查通过。
- 浏览器写入普通本地文件依赖 Obsidian 检测外部变化。测试证明文件格式可回放，不证明每个 OS / Sync 组合都能及时发现和上传。
- 浏览器 localStorage / IndexedDB 被清理、无痕会话结束或网址 / 文件地址改变可能使私有恢复材料不可达；须保留导出与 Vault 备份。不支持 Web Locks 时不会自动恢复其他页面队列。
- 不同 ID 的相同现实业务对象不做猜测去重；设置和模板按组冲突。用户需核对业务含义。再次导入已解决为另一内容的旧备份可能重新显示冲突。
- 损坏、重复 ID 或会在标准化中丢记录的旧格式会停止迁移并保留原文；没有真实样本证明支持所有历史格式。
- 历史日志、候选及备份不自动清理，长期使用会占用磁盘 / 浏览器配额。配额不足时停止保存并明确报错。

本次仅按维护者明确授权开放预发布用户测试。稳定版发布仍需完成上述验收、解除 P0 风险并取得维护者确认。
