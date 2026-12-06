# UX 第 2 轮验收（2026-12-07，只验不改）

对照 `docs/verification-ux-round2.md` 与任务声称，复核提交 `f677689`（相对基线 `8cf4497`）。本轮没有改功能代码。

## 测试数字

- `npm test`：231 通过，0 失败，0 跳过。与实现轮汇报一致（基线 230，只多 1 条匹配说明回归）。
- `npm run test:browser`：7 通过，0 失败，0 跳过。与实现轮汇报一致。

## 逐项

1. 书签库浏览。通过。不搜索时列表来自当前范围（`scopedBookmarks`），不是全部书签。默认按 `dateAdded` 降序，可选按标题。提示写明正在看的目录。空目录中文是「这个目录里还没有书签。」英文是 “Nothing in this folder yet.” 隔离实测：全部书签按最近添加是 Guide、Tutorial、Docs；按标题是 Docs、Guide、Tutorial。切到 Notes（含子目录 Nested 里的 Docs）只剩 Guide、Docs。空目录 Empty shelf 显示上述空目录句。

2. 列表信息。通过。搜索时多一行「匹配：标题 / 网址 / 目录 / 摘要」（英文 “Matched title, address, folder, note”）。命中目录单独成组，标成「目录」，书签标成「书签」，按钮是「打开目录」。隔离实测：搜 tutorial 匹配行是 “Matched title, address”；中文搜「代码」匹配行是「匹配 摘要」；搜 shelf 只列出目录 Shelf 与 Empty shelf，组标题是「目录」。标签仍参与搜索，但不单独写进匹配行。用户指南写的是标题、网址、目录或摘要，与界面一致。

3. 搜索范围。通过。空搜索只看当前目录；输入关键词且未在搜索中改目录时搜全部；搜索中改目录把 `searchScopeOverride` 设为真，只收窄这一次；再改关键词又清掉覆盖、搜全部。提示写明全部还是哪个目录，并写只在这台电脑上比对、不调用 AI。隔离实测：空搜索提示「正在看「全部书签」。输入关键词会搜索全部书签。」；搜全部是「正在搜索全部书签。只在这台电脑上比对，不调用 AI。」；搜索中改到 Notes / Empty shelf 后提示只搜索该目录；把词改成 guide 或「代码」后又回到搜全部；清空后回到当前目录。

4. 键盘。通过。方向键、Home、End、回车只在搜索框有词且有书签行时才选中或打开。浏览时 `libraryRows` 为空，方向键直接返回。隔离实测：空搜索按方向键选中数为 0；有词时方向键选中 Tutorial / Docs。回车打开的是选中行的链接（`https://example.com/docs`），本轮没有真的按回车，避免离开本机页面。

5. 无结果。通过。中文是「没有找到匹配的书签。换个词，或清空搜索再看当前目录。」英文是 “No bookmarks match that search. Try another word, or clear the search to see this folder.” 隔离实测中英文都出现了这句。

6. 用户指南。通过。「书签库与搜索」分成浏览与搜索，写了当前目录、排序、空目录句、输入即搜全部、搜索中改目录只限这一次、匹配原因、目录成组、只在本地、无结果句，以及只有搜索时方向键才选中。「搜不到」改成了关键词、搜索中改范围、清空回到当前目录。

7. 整理建议、设置页、链接检查没动。通过。相对基线，字符串表只变了书签库相关的 13 个键（`library*`、`noBookmarks`、`noMatching`、`searchPlaceholder`）。`organizeSubtitle`、`healthPrivacyText`、`testNeedsSetup` 等未改。`README.md` 与 `manifest.json`（含 `update_url`）无 diff。链接检查英文仍是 “Checking contacts…”，中文仍是「检查会访问所选网站…」。缺口 3 留给第 3 轮。

8. 翻译键。通过。`en` / `zh` 各 247 键，无缺对。`index.html` 的 130 个 `data-i18n` / `data-placeholder`，以及 `t('…')` 的 87 个键，两边都有文案，没有回落到键名。隔离实测中英文界面没有露出键名。

## 隔离档案

- 路径：`/home/kam/chrome-plugin-test/ux-r2-r2/profile`（本轮新建，持久目录，不在 `/tmp`）。Chrome 157.0.8103.38。
- 官方 Chrome 157 仍拒绝命令行加载未打包扩展。实测沿用实现轮做法：同一持久档案打开本仓库页面，书签 API 换成合成树。合成数据只有 `https://example.com/docs`、`https://example.com/guide`、`https://example.com/tutorial`，外加空目录。没有读取或写入 `~/.config/google-chrome`，也没有读取真实书签。
- `move` / `remove` / `update` / `create` 均为 0（英文走查、中文走查、摘要与子目录走查各一次）。
- 除本机页面外没有请求。无 Key 时测试连接只显示「请先填地址、模型和密钥。这次没有发送任何请求。」（英文 “Add the address, model and key first. Nothing was sent.”），`requests` 为空。
- 控制台没有脚本异常。唯一的 error 是 Chrome 请求 `/favicon.ico` 得到 404（一次是服务已停时的 `ERR_CONNECTION_REFUSED`）。本地存储只有 `language`，另一次走查为了摘要匹配写入了合成 `metadata`，没有密钥。

## 隐私抽查

全仓扫描（排除 `.git` 与 `node_modules`）：真实姓名、非示例邮箱、公网 IP、真实密钥、真实书签标题与 URL 为 0。命中的是测试里的 example 邮箱、`sensitive-test-key`、私网与链路本地地址，以及验收文档里写出的禁读路径 `~/.config/google-chrome`。本轮实测地址只有 example 域名和 `127.0.0.1`。

## 结论

通过。

声称的书签库浏览、匹配说明、搜索范围、键盘、无结果和用户指南都落地。整理建议、设置页、链接检查文案没有被改。测试数字与汇报一致。隔离档案下书签写接口没有被调用，无 Key 不发请求。

留给以后、本轮不修：

1. 链接检查文案（缺口 3）仍留给 UX 第 3 轮。英文 “Checking contacts…” 不通顺，本轮确认没动。
2. 官方 Chrome 157 不能用命令行加载未打包扩展。隔离实测是持久档案加合成书签 API，不是已安装扩展的选项页。
3. 匹配行不单列标签。标签能命中，说明只写标题、网址、目录、摘要。与用户指南一致，不算本轮缺口。
