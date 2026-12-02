# 阶段三第 4 项第 2 轮：只读导出互操作验收（2026-12-03）

本轮只验收，不改功能。对照 `docs/product-spec.md` 阶段三第 4 项、第 5 轮实现说明，以及 `docs/verification-stage3-item4-round1.md`。基线提交 `bf60934`。

## 复核了什么

- 设置页「数据与权限」有「导出书签（HTML）」按钮（`#export-bookmarks`），与「导出插件数据」并排。点击后用当前分析范围的内存书签调用 `buildBookmarkHtml`，下载名为 `bookmarks-YYYY-MM-DD.html`，并提示「文件包含书签标题、网址、目录和日期，请妥善保存。」
- 文件以 `<!DOCTYPE NETSCAPE-Bookmark-file-1>` 开头，含 `META` charset=UTF-8、`TITLE` 与 `H1` 均为 Bookmarks。书签为 `DT/A`，带 `HREF`、`ADD_DATE`、`LAST_MODIFIED`。标题和 URL 做 HTML 转义。所选目录及其子目录会嵌套导出。没有书签的范围得到只有文件头的文件，不报错。
- 导出路径不调用 `chrome.bookmarks.move` / `remove` / `update` / `create`。读接口只有进入页面时的 `getTree`，以及切换分析范围时的 `getSubTree`。
- 对照代码：`flattenBookmarks` 写入目录时不保留 `dateAdded` 和 `index`。因此目录的 `ADD_DATE` 实际为空；同一父目录下的子目录按标题排序，不按书签栏里的顺序。这与本项「目录保留 ADD_DATE、嵌套结构完整保留」不符。单元测试只断言了书签上的 `ADD_DATE`，没有断言目录日期或同级顺序。

## 测试

- `npm test`：224 通过，0 失败，0 跳过。与第 1 轮汇报一致。其中 HTML 用例 5 个。
- `npm run test:browser`：7 通过，0 失败，0 跳过。与第 1 轮汇报一致。导出用例覆盖文件名、Netscape 文件头、Test A 包住内层目录和子书签、切到该目录后不含另一目录，并断言 `move` / `remove` / `update` / `create` 为 0、请求数为 0。本轮没有改测试。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item4-r2/profile`（本轮新建，持久目录，不在 `/tmp`）。导入对照档案：同级 `profile-import`。未打开 `~/.config/google-chrome`。进程的 `--user-data-dir` 只指向对应档案。Chrome 157.0.8103.38 headless，调试端口 9362（导出）与 9363（重建）。验证结束时两个 Chrome 已退出，端口已关闭。
- 浏览器级调试协议 `Extensions.loadUnpacked` 加载本仓库，id `iidfnbnjjepjkgibooodknhgmomljlmg`，service worker 为 `src/background.js`。选项页标题 Bookmark Companion，页脚含 `v0.1.0`。
- headless 下没有可点击的书签权限框，因此没有读真实 `chrome.bookmarks`。页面在文档脚本运行前换成合成树：书签栏下 Example other（index 0）、Example folder（index 1，内含一条书签和 Example nested）、Example empty。三条书签都是 `https://example.com/`。其中一条标题含 `<` 与 `&`，URL 含 `&`。写接口是计数桩，调用即抛错。`permissions.request` 换成返回 true 的桩，只为打开设置页；书签数据仍是这条合成树。
- 全部范围导出：文件名 `bookmarks-2026-12-03.html`。文件头、META、TITLE、H1 符合 Netscape 格式。三条书签的 URL 与标题转义正确，`ADD_DATE` 与 `LAST_MODIFIED` 都在 `A` 标签上。Example nested 在 Example folder 内，Example guide 在 nested 内。同级三个目录按标题排成 Example empty、Example folder、Example other，不是合成树里的 0、1、2。三个 `H3` 都没有 `ADD_DATE`。
- 选中 Example folder 后再导出：只剩该目录、Example nested 和两条 example.com 书签，不含 Example other。选中 Example empty 后再导出：只有该空目录和文件头，书签数为 0，没有报错。
- 全程 `move` / `remove` / `update` / `create` 均为 0。`fetch` 与 `XMLHttpRequest` 没有扩展之外的地址。页面网络请求只有 `chrome-extension://` 本扩展资源。控制台无异常，`window` error 为 0。点导出后的提示就是上面那句中文。
- 导入：`chrome://bookmarks/` 在该 headless 档案里没有可操作的菜单，系统文件选择框没有打开。与第 1 轮一样，这是环境限制，不是导出功能本身的缺陷。因此在全新的 `profile-import` 里，用只含 `bookmarks` 权限的临时探针，按 Example folder 那次导出的 HTML 调用 `chrome.bookmarks.create` 重建。重建前该档案书签条数为 0。重建后为 2 条 example.com 书签：Example folder 的第 0 项是「Example docs <a> & co」（`https://example.com/docs?x=1&y=2`），第 1 项是 Example nested，其第 0 项是 Example guide。与该次导出文件一致。这不是书签管理器自己的导入器，也不核对目录日期（导出文件里没有）。

## 隐私抽查

对 `bf60934` 新增或改动的文件（`src/bookmark-html.js`、`src/app.js`、`index.html`、`package.json`、`tests/bookmark-html.test.js`、`tests/browser.test.cjs`、`docs/user-guide.md`、`docs/verification-stage3-item4-round1.md`）检索个人主目录路径、非示例邮箱、公网 IP、密钥样式。唯一的 `/home/` 是上一轮验收记录里的隔离档案路径。IP 只有 `127.0.0.1`。没有非示例邮箱、密钥或真实书签标题与 URL。本验收记录里的路径只有上面两条隔离档案，以及明确写明未使用的真实 Chrome 配置目录。

## 验收结论

不通过。只读、文件名、书签转义、所选目录范围和空范围不报错已复核，测试数字与第 1 轮一致。导出的目录没有 `ADD_DATE`，同级目录按标题而不是书签栏顺序排列。

## 缺口

- 目录 `H3` 不带 `ADD_DATE`。原因是 `flattenBookmarks` 没有把目录的 `dateAdded` 放进页面使用的目录对象，导出时日期为空就被省略。
- 同一父目录下的子目录按标题排序。原因是目录对象没有 `index`，排序落到标题比较。书签仍按 `index`。
- Chrome 书签管理器自己的「导入书签」文件框本轮仍打不开。这是 headless 环境限制，不计入功能缺口。结构核对沿用隔离档案里的 `chrome.bookmarks.create` 重建。
