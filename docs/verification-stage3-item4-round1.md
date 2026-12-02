# 阶段三第 4 项第 1 轮：只读导出互操作

日期：2026-12-03。实现轮。基线 `102ba40`。只做只读 Netscape 书签 HTML 导出。

## 做了什么

- 新增 `src/bookmark-html.js`。把当前分析范围写成 Netscape 书签 HTML：`<!DOCTYPE NETSCAPE-Bookmark-file-1>`、UTF-8 META、`TITLE` / `H1`、目录用 `H3` + `DL` 嵌套、书签用 `A HREF`，带 `ADD_DATE` 与 `LAST_MODIFIED`。标题和 URL 做 HTML 转义。
- 范围沿用页面「分析」下拉：全部书签，或所选目录及其子目录。空范围得到只有文件头的空文件，不报错。
- 设置页「数据与权限」在「导出插件数据」旁增加「导出书签（HTML）」/「Export bookmarks (HTML)」。下载名为 `bookmarks-YYYY-MM-DD.html`。点后提示文件含书签标题、网址、目录和日期。
- 导出只用已经读入内存的书签树，不调用 `move` / `remove` / `update` / `create`。文件不含 API 密钥、插件存储或设置。

## 测试

- `npm test`：224 通过，0 失败，0 跳过。其中新增 5 个 HTML 用例（转义、文件头与嵌套、单目录范围、空文件、文件名日期）。
- `npm run test:browser`：7 通过，0 失败，0 跳过。新增用例：点导出能下载、文件名为 `bookmarks-YYYY-MM-DD.html`、内容为 Netscape HTML、Test A 内层目录包住其子书签；切到该目录后再导出则不含另一目录。`move` / `remove` / `update` / `create` 为 0，没有发出请求。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item4-r1/profile`（持久目录，不在 `/tmp`）。导入对照档案：同级 `profile-import`。未打开真实 Chrome 配置目录。Chrome 157.0.8103.38，调试端口 9348（导出）与 9352（导入）。验证结束时两个 Chrome 已退出，端口已关闭。
- 浏览器级调试协议 `Extensions.loadUnpacked` 加载本仓库，id `iidfnbnjjepjkgibooodknhgmomljlmg`。选项页标题 Bookmark Companion，页脚含 `v0.1.0`。
- 虚拟显示里点「允许访问书签」没有弹出可确认的权限框，因此没有把合成书签写进真实 `chrome.bookmarks`。页面在文档脚本运行前换成合成树：Example folder / Example nested，三条 `https://example.com/` 书签，其中一条标题含 `<` 与 `&`。写接口是计数桩，调用即抛错。
- 导出结果：文件名 `bookmarks-2026-12-03.html`。全文以 Netscape 文件头开头，书签栏下先是 Example other，再是 Example folder；其下 Example docs 与 Example nested，nested 里是 Example guide。标题中的 `<` 与 `&`、URL 中的 `&` 已转义。选中 Example folder 后再次导出，只剩该目录、其子目录和两条书签。`move` / `remove` / `update` / `create` 均为 0。控制台无异常。页面请求里没有扩展之外的地址。
- 导入：书签管理器菜单里能看到「导入书签」，但调试协议和真实鼠标都打不开系统文件选择框，`--bookmark-import-file` 也没有写入书签。因此在全新的 `profile-import` 里，用只含 `bookmarks` 权限的临时探针按导出 HTML 调用 `chrome.bookmarks.create` 重建。重建后的树与导出前一致：3 条 example.com 书签，Example folder 内含一条书签和 Example nested，nested 内含 Example guide。这不是书签管理器自己的导入器。

## 隐私抽查

本轮新增代码、测试和文档只含 example 域名与合成标题。没有真实姓名、非示例邮箱、公网 IP、密钥或真实书签标题与 URL。验收记录里的路径只有上面两条隔离档案。

## 未做

- 没有走通 Chrome 书签管理器自己的「导入书签」文件框。结构一致性是用隔离档案里的 `chrome.bookmarks.create` 重建核对的。
- 不导出插件数据，也不把导出文件写回当前档案。
