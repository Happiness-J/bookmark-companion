# Omnibox 默认建议行复验（2026-12-10）

分支 `feat/omnibox-default-suggestion`，起点 `955d0d3`（`main`）。没有合并，没有推送。没有打开、读取或改写真实书签。截图只含合成数据，存在 `~/codex-browser/shots/`，前缀 `omniboxfix-20261210-`，不进仓库。

今早 `docs/verification-omnibox-shortcut-2026-12-10.md` 的问题 2（方向键把查询改成 `alpha10`）、问题 3（自动化点不到权限框「允许」）、问题 5（书签栏抢回车）仍按环境伪影处理，这次没有为它们改代码。

## 改了什么

`src/background.js` 以前不调用 `chrome.omnibox.setDefaultSuggestion`。默认行是 Chrome 自己的「查询 - Bookmark Companion」，有匹配、无匹配、无书签权限三种情况看起来一样。

- `onInputStarted`：默认行提示输入关键词搜索书签。
- `onInputChanged`：无书签权限时说明需要先授权，回车打开 Bookmark Companion；有匹配时说明回车打开第一条，并写出那条标题；无匹配时说明没有匹配，回车打开 Bookmark Companion。标题与建议行一样做 `<`、`>`、`&` 的 XML 转义。
- `onInputEntered`：传入书签 id 时仍走原来的 `noSearch` 保护和 `bookmarkUrl` 过滤。传入查询文本时，无权限就新标签打开 `index.html`；有权限则用与 `onInputChanged` 同一个 `omniboxMatches()`（`flattenBookmarks`、`expandedRules(..., 'noSearch')`、`searchBookmarks(..., 5, true)`）重算，有第一条就打开它的网址，没有就打开 `index.html`。
- 文案中英文都有。背景脚本原先没有用户可见文案。这里跟 `src/search-content.js` 一样用 `chrome.i18n.getUILanguage()`，`zh` 用中文，其余用英文。`docs/user-guide.md` 只有中文，地址栏那一节已按新行为改过，没有另写一份英文指南。

## 测试

- `npm test`：238 通过，0 失败。
- `npm run test:browser`：9 通过，0 失败。
- `tests/background.test.js` 从 7 项增到 11 项。omnibox mock 补了 `setDefaultSuggestion`、`onInputStarted`，并捕获 `onInputChanged` / `onInputEntered`。新用例覆盖无权限、有匹配、无匹配三种默认行（中英文），以及接受书签 id 和接受查询文本两条路径，含无匹配文本、无权限文本都打开插件页。

## 复验环境

- Chrome for Testing 160.0.8195.19，`~/chrome-plugin-test/cft/chrome-linux64/chrome`。
- 显示：`Xvfb :98 -screen 0 1440x900x24`。不是 `--headless=new`。启动加了 `--no-sandbox` 和 `--disable-dev-shm-usage`，与今早相同，是环境限制。
- 档案：新建 `~/chrome-plugin-test/omniboxfix-20261210/profile`。加载 `--load-extension=/home/kam/chrome_plugin`，即本分支工作区。扩展 ID `iidfnbnjjepjkgibooodknhgmomljlmg`。
- 合成书签 9 条，与今早相同，全部在书签栏：Alpha Docs、Beta Guide、Gamma Tutorial、Delta Notes、Alpha Reference、Epsilon Cookbook、Zeta Handbook、Alpha Labs Overview、Eta Checklist。网址是 `example.com` / `example.org`。
- 调试端口 `127.0.0.1:9341`。地址栏用 `xdotool`。整窗截图用 `import -window root`。
- 书签权限是可选权限。无权限的结论是在首次启动、尚未改 Preferences 时记下的。有匹配和无匹配的结论是在浏览器退出后，只改这个隔离档案里该扩展的 `granted_permissions` / `active_permissions` / `runtime_granted_permissions`，只加入 `bookmarks`，再重启后记下的。重启后 `chrome.permissions.contains({permissions:['bookmarks']})` 为 true，`getTree()` 读到上面 9 条。这不是用户点「允许」完成的。

界面语言是 `zh-CN`，所以地址栏文案是中文。

## 逐项结论

### 无书签权限：通过

输入 `bm alpha`。默认行是「需要先允许访问书签。按回车打开 Bookmark Companion 去授权 - Bookmark Companion」。按回车后新开 `chrome-extension://iidfnbnjjepjkgibooodknhgmomljlmg/index.html`，页面停在「先允许访问书签。」截图 `omniboxfix-20261210-noperm-alpha.png`、`omniboxfix-20261210-noperm-enter.png`。

回车前用 Ctrl+Shift+B 把书签栏打开了。书签栏可见时回车仍打开了插件页，没有去打开书签栏上的书签。

### 有匹配：通过

权限写入并重启后，输入 `bm alpha`。默认行是「按回车打开第一条匹配：Alpha Docs - Bookmark Companion」。下面三条建议是 Alpha Docs、Alpha Labs Overview、Alpha Reference。按回车新开 `https://example.com/alpha-docs`。截图 `omniboxfix-20261210-match-alpha.png`、`omniboxfix-20261210-match-enter.png`。

接受方式是键盘回车，不是鼠标点下拉行。两次鼠标点击都落在地址栏上，下拉被关掉，没有点中默认行。

### 无匹配：通过

输入 `bm zzzz-no-match`。默认行是「没有匹配的书签。按回车打开 Bookmark Companion - Bookmark Companion」，下面没有书签建议。按回车新开插件页 `index.html`。截图 `omniboxfix-20261210-nomatch.png`、`omniboxfix-20261210-nomatch-enter.png`。

### 初始默认行：未在这次安装里单独截到

`onInputStarted` 的「输入关键词搜索书签」有单元测试。真实安装里一进入关键词模式就带上了查询，没有单独停在空查询的初始行上。不把它算作已看见。

### 快捷键：未打开插件页

先确认普通输入。地址栏聚焦后输入 `hello`，字符落在地址栏里（`omniboxfix-20261210-omnibox-type.png`）。`example.com` 页面没有可输入框，点页面后输入的字母没有显示出来。随后打开 `data:text/html,<input id=q autofocus>`，输入 `abcxyz`，输入框里是 `abcxyz`（`omniboxfix-20261210-input-abc.png`）。再点回输入框补上 `ok`，框内变成 `abcxyzok`（`omniboxfix-20261210-refocus.png`）。普通字母可以进到已聚焦的输入位置。

在这次输入已经落进页面输入框之后，用 `xdotool key --clearmodifiers alt+shift+b` 发送 Alt+Shift+B。标签列表没有新的插件页，当前页仍是那个 data 页，输入框内容也没有被快捷键改掉（`omniboxfix-20261210-shortcut6.png`）。在 `example.com` 上另发过几次，同样没有新开插件页。

`chrome://extensions/shortcuts` 把「激活该扩展程序」画成 `Alt + Shift + B`，范围是「在 Chromium 中」（`omniboxfix-20261210-shortcuts.png`）。同一会话里扩展页 `chrome.commands.getAll()` 返回 `_execute_action`，`shortcut` 为 `""`，`description` 也为 `""`。不能宣称这个快捷键会打开插件。

## 证据

| 结论 | 证据 | 强度 |
| --- | --- | --- |
| 无权限默认行是授权提示，回车打开插件页 | 截图与新标签 URL | 强 |
| 有匹配默认行含 Alpha Docs，回车打开该书签 | 截图与 `example.com/alpha-docs` | 强 |
| 无匹配默认行如实，回车打开插件页 | 截图与新标签 URL | 强 |
| 空查询初始默认行 | 只有单元测试，安装时没有单独截到 | 未在安装里看见 |
| Alt+Shift+B 打开插件 | 普通输入已落进输入框；快捷键之后没有新插件页 | 未打开，不通过 |
