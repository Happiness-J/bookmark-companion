# 发布 0.2.33 复核（2026-12-29 第 362 轮）

开工时 main 已是 `62af94a`，与 `origin/main` 一致。只有 main。没有打开的 PR。v0.2.33 已在 GitHub Release 上，资产是 `bookmark-companion-0.2.33.zip`。这一轮不改产品代码、不重跑整组测试、不重打 zip、不新开版本。

P361 修的是导入书签 HTML：设置与隐私里选了文件以前只重数、从不写入 Chrome，报新增 0 条。现在这一页用 DOMParser 按嵌套目录（含空目录、重复网址保留）把文件追加到书签栏，只追加 http/https，导入提示中英两套都改成这一页已追加并重数。桌面搜索框改为在书签库标题栏内收缩，不再被裁切。`Alt+Shift+U` 已由用户确认能打开插件。

## 复核

`git diff 34d079d..62af94a` 是 11 个文件，+211 / -116。`src` 里没有 `__bookmarkImportInserted`。`window.__bookmarkImportOffer` 和 `window.__bookmarkImportRefreshGate` 是导入选择和重数用的既有钩子，不是这一轮新加的测试专用标记。测试文件没有重复块。中英导入提示一起改过。

本轮改动隐私扫描没有真命中：没有真实姓名、个人邮箱、公网 IP、令牌，也没有真实书签标题或网址。真实书签零读零写，只记录测试计数。没有打开用户真实 Chrome。没有调用外部模型，没有填写真实密钥。

## 测试与包

测试沿用协调者对这同一份 diff 的验收，本轮没有重跑：`npm test` 314/0，`npm run test:browser` 整组 223/0，EXIT:0。

已发布 zip 与本地 `/tmp/bc-release/bookmark-companion-0.2.33.zip` 都是 287525 字节，sha256 `effd3f250889813bdc34cc29e317f66c475b59ce57bc16308d009f5e070593b1`。包内 manifest 版本 0.2.33，30 个条目，只有 manifest、页面、`src` 和 `icons`。zip 不进仓库。

没有向 Chrome 网上应用店提交。Web Store 已否决，本轮不列待办。没有启动授权。没有新建仓库。没有评论 issue。
