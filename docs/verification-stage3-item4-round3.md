# 阶段三第 4 项第 3 轮：只读导出互操作修复（2026-12-03）

修复轮。只补第 2 轮验收的两项缺口。基线 `ae6a1dc`（第 2 轮验收记录）；实现基线 `bf60934`。

## 修了什么

- `flattenBookmarks` 展开目录时保留 `dateAdded` 和 `index`，与书签对象一致。`buildBookmarkHtml` 因此能给目录 `H3` 写 `ADD_DATE`，并按书签栏里的 `index` 排同级目录。
- 没有 `dateAdded` 的目录仍不写 `ADD_DATE`，不报错。没有 `index` 的目录仍按原排序回退到标题，不报错。导出格式的其余部分没有改。

## 测试

- `npm test`：227 通过，0 失败，0 跳过。比第 1、2 轮的 224 多 3 个：目录 `ADD_DATE` 与同级 `index` 顺序（缺 `index` 时回退标题）、无日期目录省略 `ADD_DATE`、展开结果保留目录日期和顺序后再导出。
- `npm run test:browser`：7 通过，0 失败，0 跳过。与第 1、2 轮一致。本轮没有改浏览器测试。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item4-r3/profile`（本轮新建，持久目录，不在 `/tmp`）。HTML 对照档案：同级 `profile-import`。Chrome 157.0.8103.38 headless。调试端口 9364（全量与单目录导出）与 9365（空目录导出）。验证结束时这些 Chrome 已退出，端口已关闭。
- 进程的 `--user-data-dir` 只指向对应档案。`HOME` 指到同级 `home/`，并关闭 crashpad，避免 Chrome 把崩溃库写进 `~/.config/google-chrome`。最终两轮的崩溃库时间戳没有变化。没有读取真实书签。
- 浏览器级调试协议 `Extensions.loadUnpacked` 加载本仓库，id `iidfnbnjjepjkgibooodknhgmomljlmg`。选项页标题 Bookmark Companion，页脚含 v0.1.0。页面在文档脚本运行前换成合成树：书签栏下 Example other（index 0）、Example folder（index 1，内含一条书签和 Example nested）、Example empty（index 2）、Example undated（没有 index，也没有 dateAdded）。书签都是 `https://example.com/`。其中一条标题含 `<` 与 `&`，URL 含 `&`。写接口是计数桩，调用即抛错。
- 全量导出文件名 `bookmarks-2026-12-03.html`。文件头、META、TITLE、H1 符合 Netscape 格式。有日期的目录 `H3` 都带 `ADD_DATE`（书签栏 1700000100，Example other 1700000101，Example folder 1700000103，Example nested 1700000105，Example empty 1700000107）。Example undated 的 `H3` 没有 `ADD_DATE`。同级目录顺序是 Example other、Example folder、Example empty、Example undated，不是标题序。三条书签的 URL、标题转义和日期与合成树一致。
- 选中 Example folder 后再导出：只剩该目录、Example nested 和两条 example.com 书签，两个目录的 `ADD_DATE` 仍在，不含 Example other。选中 Example empty 后再导出：只有该空目录和文件头，`ADD_DATE="1700000107"`，书签数为 0，没有报错。
- 全程 `move` / `remove` / `update` / `create` 均为 0。`fetch` 与 `XMLHttpRequest` 桩没有记录。页面网络请求只有 `chrome-extension://` 本扩展资源。控制台无异常。点导出后的提示是「文件包含书签标题、网址、目录和日期，请妥善保存。」
- 对照：在全新的 `profile-import` 里打开空白页，用 `DOMParser` 按全量导出 HTML 重建节点，不调用 `chrome.bookmarks.create`。9 个节点的种类、标题、URL、同级 index、目录与书签的 `ADD_DATE` 都与导出前的合成树一致。书签管理器自己的导入文件框仍是已知的 headless 限制，本轮没有再试。

## 隐私抽查

本轮改动只有 `src/core.js` 与 `tests/bookmark-html.test.js`，加上这份记录。代码和测试只有 example 域名与合成标题。全仓检索里，个人主目录路径只出现在既有验收记录和本记录的隔离档案；IP 只有回环、内网和链路本地测试地址；没有非示例邮箱、公网 IP、真实密钥或真实书签。

## 结论

第 2 轮的两项缺口已补上。剩余缺口：无。
