# 阶段二实测记录（2026-11-28）

## 第 1 轮：收尾白天改动 + Release 打包

### 白天任务 028 复核与提交

- 复核范围：工作树仅有 `tests/` 下 5 个文件（+315 行）与新文件 `docs/user-guide.md`（250 行）。无产品代码（`src/`、`index.html`、`manifest.json`）改动，无 README 改动。
- 隐私扫描：diff 与用户指南中无个人路径、真名、邮箱、密钥或真实书签内容，用例全部使用 example 域名。
- `npm test`：207 通过、0 失败、0 跳过。
- 提交 `a1d5c7e`（作者沿用仓库已配身份，未改 git 身份），未 push，`main` 比 `origin/main` 超前 1。

### 打包方法

- 脚本：`scripts/package-release.sh`（可重复执行）。
- 版本号从 `manifest.json` 的 `version` 字段读取，输出文件名 `bookmark-companion-<version>.zip`。
- 内容只含扩展运行所需文件：`manifest.json`、`index.html`、`src/`（含图标，如有）。排除 `tests/`、`docs/`、`node_modules/`、`.git` 与打包脚本自身。
- 输出目录默认在仓库外的 `~/chrome-plugin-releases/`（可用第一个参数改），zip 不进仓库。
- 脚本自校验：zip 内出现排除目录即失败；zip 内 `manifest.json` 的版本必须与文件名一致。

### 产物

- 路径：`/home/kam/chrome-plugin-releases/bookmark-companion-0.1.0.zip`
- sha256：`265662998e84a3f8e2c1a29c407efcb89e1c5fd9dc6fe602bac7ba109d633b71`
- 内容 21 项：`manifest.json`、`index.html`、`src/` 及其 18 个源文件。zip 内 manifest 版本 `0.1.0`，与文件名一致。

### 隔离加载验证

- 解压到持久目录 `/home/kam/chrome-plugin-test/unpacked-0.1.0/`（不用 /tmp）。
- 隔离档案 `/home/kam/chrome-plugin-test/profile`，Chrome 157.0.8103.38 headless，调试端口 9341。
- 加载方式：CDP `Extensions.loadUnpacked`（`chrome://extensions` 的“加载已解压”文件选择框在 headless 下未弹出，改用该命令）。扩展 id `jkpeckkjkjajbgmgjbmaiiamhidfpdce`，路径指向解压目录。
- 结果：service worker `src/background.js` 正常注册；选项页 `index.html` 自动打开，标题 Bookmark Companion，界面渲染出书签库、整理建议、待处理、重复书签、链接检查、操作记录、设置与隐私，页脚显示 `v0.1.0 · Prototype`；打开后控制台无异常、无 console 报错。
- 冒烟数据：档案内原有 6 条 example 域名合成书签，未新增、未改动；真实书签档案未触碰。
- 验证后测试 Chrome 已退出。

### 本轮未做（留给下一轮）

GitHub Pages、更新清单、`manifest.json` 的 `update_url`、GitHub Release 均未动。`update_url` 需等 Pages 上线后才能确定。

## 第 2 轮：稳定扩展 id、GitHub Pages、自托管更新清单

### 稳定扩展 id

- 打包命令：`google-chrome --pack-extension=<仓库外的扩展目录>`。Chrome 在该目录旁写出 `.pem` 与 `.crx`。
- 私钥路径（仅路径，不含内容）：`/home/kam/chrome-plugin-releases/bookmark-companion.pem`，权限 600。私钥不在仓库内。
- id 算法：从私钥导出 SubjectPublicKeyInfo（DER），SHA-256 前 16 字节的每个半字节映射为 a–p。同一公钥的 base64 写入 `manifest.json` 的 `key`。公钥 base64 不写入本记录。
- 稳定 id：`iidfnbnjjepjkgibooodknhgmomljlmg`。与 `docs/updates.xml` 的 `appid` 一致。

### GitHub Pages

- `gh api` 创建 Pages：`main` 分支、路径 `/docs`、legacy。创建后查询状态为 `building`，`html_url` 为 `https://happiness-j.github.io/bookmark-companion/`。
- `docs/.nojekyll` 已加入，避免 Jekyll 改写静态文件。
- push `b5a5877` 后 Pages 重新构建为 `built`。
- curl `https://happiness-j.github.io/bookmark-companion/updates.xml`：HTTP 200，`content-type: application/xml`。正文与仓库 `docs/updates.xml` 逐字节一致（6 行）。内容只有 appid、版本 `0.1.0` 和 Release 下载地址。

### 更新清单

- 文件：`docs/updates.xml`，gupdate protocol 2.0。
- `appid`：`iidfnbnjjepjkgibooodknhgmomljlmg`。
- `version`：`0.1.0`。
- `codebase`：`https://github.com/Happiness-J/bookmark-companion/releases/download/v0.1.0/bookmark-companion-0.1.0.zip`（本轮不建 Release，不验证该下载链接）。
- `manifest.json` 增加 `update_url`：`https://happiness-j.github.io/bookmark-companion/updates.xml`，并增加 `key`。版本仍为 `0.1.0`。

### 新 zip

- 路径：`/home/kam/chrome-plugin-releases/bookmark-companion-0.1.0.zip`（覆盖第 1 轮产物）。
- sha256：`e7f1193110aaed5785b535cd1f5ebeea36b705e685f42278a0390bb62057aed5`。
- 21 项：`manifest.json`、`index.html`、`src/` 及 18 个源文件。zip 内 manifest 版本 `0.1.0`，含 `key` 与 `update_url`。

### 隔离加载

- 解压目录：`/home/kam/chrome-plugin-test/unpacked-0.1.0-keyed/`。档案：`/home/kam/chrome-plugin-test/profile`。Chrome 157.0.8103.38 headless，调试端口 9342。
- `Extensions.loadUnpacked` 返回 id `iidfnbnjjepjkgibooodknhgmomljlmg`，与更新清单 `appid` 相同。
- service worker：`src/background.js` 已注册。选项页标题 Bookmark Companion，页脚 `v0.1.0 · Prototype`，界面正常。Runtime 异常与 console 记录为 0。
- 验证后测试 Chrome 已退出。真实书签档案未打开。

### 隐私扫描（提交前）

口径与 `docs/privacy-scan-2026-11-27.md` 相同。范围：全部非 `node_modules` 文件（52 个，含新增 `docs/updates.xml`、`docs/.nojekyll`、打包脚本、本记录、`manifest.json`）以及 `git log -p`。

| 类别 | 命中数 | 结论 |
| --- | --- | --- |
| 真实路径（/home/kam、用户名 kam、Windows 用户路径、/Users/） | 10 | 都在两份 docs 扫描/实测记录里，用来说明口径或写出仓库外产物路径。无个人主目录下的真实书签路径 |
| 真名 / 网名 | 0 | 无 |
| 非示例邮箱 | 0 | 13 处邮箱都是 `user:pass@example.com` 一类测试夹具 |
| 可路由公网 IP | 0 | 44 处 IPv4 均为回环、内网或链路本地测试夹具（与 2026-11-27 扫描同类） |
| 令牌 / API Key / 私钥块 | 0 个真实密钥 | 5 处是文档里的模式名（`ghp_`、`github_pat_`、`sk-2`），不是密钥。无私钥块。`.pem` 不在仓库 |
| 真实书签 URL / 标题 | 0 | `updates.xml` 只有 appid、版本号和 Release 下载地址 |

`git log -p`：私钥块 0；`/home/kam` 2 处与 `ghp_` / `github_pat_` 2 处都在既有扫描文档的补丁里。`manifest.json` 的 `key` 是扩展 id 用的公钥，不是私钥。

## 第 3 轮：GitHub Release v0.1.0 与端到端验证

### 发布说明

Bookmark Companion 0.1.0

手动安装：

1. 下载本页的 bookmark-companion-0.1.0.zip。
2. 解压 zip。
3. 打开 chrome://extensions，打开开发者模式。
4. 选择「加载已解压的扩展程序」，指向解压后的目录。

用户指南：仓库 docs/user-guide.md。

更新方式：自托管更新清单。


### 开工核对

- HEAD `2febe09bffc4a590dc951bc9dc275e170b4b5453`，与 `origin/main` 一致。
- 仓库外 zip sha256 仍是 `e7f1193110aaed5785b535cd1f5ebeea36b705e685f42278a0390bb62057aed5`。
- zip 内 manifest 与仓库 manifest 逐字段一致：版本 `0.1.0`，含 `key` 与 `update_url`。三项一致后才建 Release。

### Release

- 地址：https://github.com/Happiness-J/bookmark-companion/releases/tag/v0.1.0
- tag：`v0.1.0`，目标 `main`，正式版（非草稿、非预发布）。
- 唯一附件：`bookmark-companion-0.1.0.zip`，83955 字节。
- 发布说明即上一节，只含版本、手动安装步骤、用户指南位置和自托管更新方式。

### 下载验证

- curl 跟随跳转下载 Release 附件：最终 HTTP 200，83955 字节。
- 下载件 sha256：`e7f1193110aaed5785b535cd1f5ebeea36b705e685f42278a0390bb62057aed5`，与仓库外产物一致。
- Pages `updates.xml`：HTTP 200，`content-type: application/xml`，331 字节，与仓库文件逐字节一致。

### 隔离加载验证

- 用上面下载的 zip 解压到 `/home/kam/chrome-plugin-test/unpacked-0.1.0-release/`。
- Chrome 157.0.8103.38 headless，调试端口 9343，档案 `/home/kam/chrome-plugin-test/profile-release-load`。
- `Extensions.loadUnpacked` 返回 id `iidfnbnjjepjkgibooodknhgmomljlmg`。扩展已启用，版本 `0.1.0`，路径指向该解压目录。
- service worker `src/background.js` 已注册。选项页标题 Bookmark Companion，页脚 `v0.1.0 · Prototype`。Runtime 异常 0，console 记录 0。
- 验证后测试 Chrome 已退出。真实书签档案未打开。

### 收工熔断核对

- 真实书签与当晚备份 `/home/kam/chrome-plugin-backups/20261128-0024/Bookmarks` 逐字节一致。
- sha256 `06dd35efc89e750d1e4435ed9f5fae0e8bb9f4a13df7d8b20b14733aea06b804`，计数 441 = 441。一致，无需恢复。
