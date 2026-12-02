# 阶段三第 4 项第 4 轮：只读导出互操作修复后复验（2026-12-03）

本轮只验收，不改功能。对照 `docs/product-spec.md` 阶段三第 4 项、第 5 轮实现说明、`docs/verification-stage3-item4-round2.md`（两项缺口）与 `docs/verification-stage3-item4-round3.md`（修复记录）。基线提交 `5acbdae`，与 `origin/main` 一致。工作区在验收前干净。

## 复核了什么

- 代码：`flattenBookmarks` 展开目录时保留 `dateAdded` 与 `index`。`buildBookmarkHtml` 在目录 `H3` 上写 `ADD_DATE`；没有可用日期时省略该属性。同级子项按 `index` 排序；缺 `index` 的排在有 `index` 的后面，再按标题。导出仍只用已在内存中的树，不调用 `move` / `remove` / `update` / `create`。
- 缺口 1：有 `dateAdded` 的目录，导出的 `H3` 带 `ADD_DATE`。没有 `dateAdded` 的目录不写该属性，也不报错。
- 缺口 2：同一父目录下的子目录按书签栏 `index`，不是标题序。缺 `index` 时回退到标题，且排在有 `index` 的同级之后。
- 其余项：文件名 `bookmarks-YYYY-MM-DD.html`；书签标题与 URL 做 HTML 转义；所选目录及其子目录才进入文件；空目录导出只有该目录和文件头，不报错；嵌套完整。

## 测试

- `npm test`：227 通过，0 失败，0 跳过。与第 7 轮汇报一致。
- `npm run test:browser`：7 通过，0 失败，0 跳过。与第 7 轮汇报一致。本轮没有改测试。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item4-r4/profile`（本轮新建，持久目录，不在 `/tmp`）。HTML 对照档案：同级 `profile-import`。Chrome 157.0.8103.38 headless。调试端口 9371（导出）与 9372（重建）。验证结束时两个 Chrome 已退出，端口已关闭。
- 进程的 `--user-data-dir` 只指向对应档案。`HOME` 指到同级 `home/`，并关闭 crashpad。真实 Chrome 配置目录与其中崩溃库的时间戳在本轮前后没有变化。没有读取真实书签。
- 浏览器级调试协议 `Extensions.loadUnpacked` 加载本仓库，id `iidfnbnjjepjkgibooodknhgmomljlmg`，service worker 为 `src/background.js`。选项页标题 Bookmark Companion，页脚含 v0.1.0。
- headless 下没有可点击的书签权限框，因此没有读真实 `chrome.bookmarks`。页面换成合成树后再刷新：书签栏下 Example other（index 0）、Example folder（index 1，内含一条书签和 Example nested）、Example empty（index 2）、Example undated（没有 index，也没有 dateAdded）。三条书签都是 `https://example.com/`。其中一条标题含 `<` 与 `&`，URL 含 `&`。写接口是计数桩，调用即抛错。`permissions.request` 换成返回 true 的桩，只为打开工作区；书签数据仍是这条合成树。页面统计为 3 条书签、6 个目录。
- 全量导出：浏览器落盘文件名为 `bookmarks-2026-12-03.html`。文件头、META、TITLE、H1 符合 Netscape 格式。有日期的目录 `H3` 都带 `ADD_DATE`（书签栏 1700000100，Example other 1700000101，Example folder 1700000103，Example nested 1700000105，Example empty 1700000107）。Example undated 的 `H3` 没有 `ADD_DATE`。同级目录顺序是 Example other、Example folder、Example empty、Example undated，不是标题序。三条书签的 URL、标题转义和日期与合成树一致。Example nested 在 Example folder 内，Example guide 在 nested 内。
- 选中 Example folder 后再导出：只剩该目录、Example nested 和两条 example.com 书签，两个目录的 `ADD_DATE` 仍在，不含 Example other。选中 Example empty 后再导出：只有该空目录和文件头，`ADD_DATE="1700000107"`，书签数为 0，没有报错。
- 三次导出之后 `move` / `remove` / `update` / `create` 均为 0。`fetch` 与 `XMLHttpRequest` 桩没有记录。控制台 error 与未处理拒绝均为 0。点导出后的提示是「文件包含书签标题、网址、目录和日期，请妥善保存。」
- 对照：在全新的 `profile-import` 里打开空白页，用 `DOMParser` 按全量导出 HTML 重建节点，不调用 `chrome.bookmarks.create`。9 个节点的种类、标题、URL、同级 index、目录与书签的 `ADD_DATE` 都与导出前的合成树一致。无日期目录的 `ADD_DATE` 为缺省。书签管理器自己的导入文件框仍是已知的 headless 限制，本轮没有再试。

## 隐私抽查

本轮仓库新增只有这份验收记录，没有改功能代码或测试。代码与测试里的地址只有 example 域名、回环、内网和链路本地测试地址。本记录里的路径只有上面两条隔离档案，以及明确写明未使用的真实 Chrome 配置目录。没有非示例邮箱、公网 IP、真实密钥或真实书签标题与 URL。

## 验收结论

通过。第 6 轮的两项缺口在第 7 轮修复后复核成立。只读、文件名、转义、所选目录、空范围和嵌套结构一并复核通过。测试数字与第 7 轮一致。

## 缺口

无。
