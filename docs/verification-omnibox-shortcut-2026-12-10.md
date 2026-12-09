# Omnibox 与快捷键真实安装验证（2026-12-10）

只验证、不改功能。分支 `docs/verify-omnibox-shortcut-20261210`，起点 `955d0d3`（`main`）。没有合并，没有推送。没有打开、读取或改写真实书签。截图只含合成书签，存在 `~/codex-browser/shots/`，不进仓库。

## 环境与方法

- 浏览器：Chrome for Testing 160.0.8195.19（稳定通道，`chrome-linux64`），来自 `storage.googleapis.com/chrome-for-testing-public`，解压在 `~/chrome-plugin-test/cft/chrome-linux64/`。
- 显示：`xvfb-run -a -s "-screen 0 1440x900x24"`，Ozone 为 X11。不是 `--headless=new`。官方 Chrome 157 仍不能用 `--load-extension` 加载未打包扩展，所以没有用它。
- 沙箱：无 `--no-sandbox` 时进程在 zygote 处退出（`No usable sandbox!`）。本次启动加了 `--no-sandbox` 和 `--disable-dev-shm-usage`。这是环境限制，不是产品行为。
- 档案：新建 `~/chrome-plugin-test/omnibox-20261210/profile`。启动前写入 9 条合成书签，全部在书签栏，标题与网址如下。没有从真实档案复制。
- 加载：`--load-extension=/home/kam/chrome_plugin`，工作区就是 `955d0d3` 的源码，没有另做打包。
- 观察：调试协议读扩展 ID、权限、`chrome.commands.getAll()` 和 `chrome.bookmarks.getTree()`；整窗截图用该 Xvfb 的 `import -window root`。地址栏操作用 `xdotool` 点关键词芯片并输入。

合成书签：

| 标题 | 网址 |
| --- | --- |
| Alpha Docs | `https://example.com/alpha-docs` |
| Beta Guide | `https://example.org/beta-guide` |
| Gamma Tutorial | `https://example.com/gamma-tutorial` |
| Delta Notes | `https://example.org/delta-notes` |
| Alpha Reference | `https://example.com/alpha-reference` |
| Epsilon Cookbook | `https://example.org/epsilon-cookbook` |
| Zeta Handbook | `https://example.com/zeta-handbook` |
| Alpha Labs Overview | `https://example.org/alpha-labs` |
| Eta Checklist | `https://example.com/eta-checklist` |

书签权限是可选权限。页面上点「允许访问书签」后，Chrome 权限框出现了（「读取和更改您的书签」）。调试协议鼠标、`xdotool` 鼠标和键盘都点不进这个框，和 2026-12-09 旅程记录相同。为了继续测 omnibox，在浏览器退出后只改了这个隔离档案里该扩展的 `granted_permissions` / `active_permissions` / `runtime_granted_permissions`，只加入 `bookmarks`。重启后 `chrome.permissions.contains({permissions:['bookmarks']})` 为 true，`getTree()` 读到上面 9 条。这不是用户点「允许」完成的，文档里单独标明。

## 预期行为

代码在 `manifest.json` 与 `src/background.js`。`background.js` 没有 `omnibox.onInputStarted`，也没有 `setDefaultSuggestion`。

1. 关键词是 `bm`。`_execute_action` 的建议键是 `Alt+Shift+B`，说明是「Open Bookmark Companion」。`action.onClicked` 用新标签打开 `index.html`。
2. `onInputChanged`：没有书签权限时回调直接结束，不调用 `suggest`。有权限时，扁平化全部书签，去掉 `noSearch` 保护范围内的条目，再调用 `searchBookmarks(text, …, 5, true)`。建议的 `content` 是书签 id，`description` 只有标题，`<`、`>`、`&` 做了转义。不显示网址、目录、摘要或标签。
3. `searchBookmarks`：查询 trim 后按空白拆 token，每个 token 都要出现在标题、网址、目录、摘要或标签里。`webOnly` 为 true 时丢掉 `normalizeUrl` 失败的条目（非 http/https，或带用户名密码）。空查询返回空数组。排序是分数从高到低，同分按标题 `localeCompare`。分数：整段查询出现在标题 +5，出现在网址 +3，出现在合并文本 +2。最多 5 条。
4. 对查询 `alpha`、无 metadata、无保护规则，三条都是标题命中（5）加合并文本命中（2），分数都是 7。标题序是 Alpha Docs、Alpha Labs Overview、Alpha Reference。网址都不含整段 `alpha`，不加那 3 分。
5. `onInputEntered`：没有书签权限、id 落在 `noSearch`、或找不到可打开的 http/https 网址时，什么都不做。否则 `chrome.tabs.create` 打开该书签网址。不会打开插件搜索页。
6. 代码没有给默认建议单独文案。Chrome 自己的默认行是「当前输入 - Bookmark Companion」。用户指南写的是选中一条后回车，在新标签打开该书签。

## 逐项结论

### 1. 安装状态：通过

- 扩展已加载。调试协议里的 service worker 是 `chrome-extension://iidfnbnjjepjkgibooodknhgmomljlmg/src/background.js`。扩展页 `chrome.runtime.id` 相同。
- 这个 ID 与 `manifest.json` 固定 `key` 的 SHA-256 前 16 字节、按 a–p 编码一致。
- 扩展详情页：已启用，版本 0.2.0，来源「未打包的扩展程序」，加载来源 `~/chrome_plugin`，说明与 manifest 一致。
- 扩展页和 service worker 里 `chrome.commands.getAll()` 都返回一条：`name` 为 `_execute_action`，`description` 为空字符串，`shortcut` 为空字符串。
- `chrome://extensions/shortcuts` 上同一条命令显示为「激活该扩展程序」，输入快捷键 `Alt + Shift + B`，范围「在 Chromium 中」。Preferences 里只有 `suggested_key: Alt+Shift+B`，没有已提交的快捷键字段。

结论拆开：扩展和 service worker 通过。命令已注册，界面和 manifest 都写着 `Alt+Shift+B`。`getAll()` 没有把这个建议键填进 `shortcut`，所以「API 确认快捷键为 Alt+Shift+B」这一句不成立。见问题 1。

### 2. Omnibox 建议：通过（关键词模式），默认文案与代码不完全同形

- 新标签聚焦地址栏，输入 `bm`。下拉同时有「bm - Google 搜索」和带扩展图标的「Bookmark Companion」芯片。点该芯片后，地址栏变成「Bookmark Companion |」，下拉不再是 Google 建议。截图 `omnibox-20261210-chip-click.png`。
- 再输入 `alpha`。默认行是「alpha - Bookmark Companion」。下面三条，顺序为 Alpha Docs、Alpha Labs Overview、Alpha Reference。没有其他合成书签。截图 `omnibox-20261210-keyword-alpha.png`。
- 与搜索函数一致：只显示标题，不显示网址；最多 5 条这里实际 3 条；排序与标题 `localeCompare` 一致。
- 输入 `zzzz-no-match` 时只有默认行「zzzz-no-match - Bookmark Companion」，没有书签行。截图 `omnibox-20261210-nomatch2.png`。
- 没给书签权限之前没有进入关键词模式做对照。授权后的建议与「有权限才搜索」一致，但不能把「无权限时 suggest 不被调用」说成已在界面上复现。

### 3. Omnibox 执行：选中建议通过；默认建议部分通过

- 在 `alpha` 结果里选中「Alpha Docs」后回车（方向键把查询改成了 `alpha10`，见问题 2），新标签打开 `https://example.com/alpha-docs`。截图 `omnibox-20261210-alpha-enter.png`。这与 `onInputEntered` 用书签 id 打开网址一致，不是打开插件页。
- 默认行「alpha - Bookmark Companion」用鼠标点下后，同样新开 `https://example.com/alpha-docs`。截图 `omnibox-20261210-default-click2.png`。代码没有 `setDefaultSuggestion`，Chrome 把默认接受交给第一条建议的 id。实际打开的是排序第一的书签，不是插件搜索页，也不是用查询文本当网址。
- 无匹配时只有默认行。点它之后地址栏仍留着「Bookmark Companion | zzzz-no-match」，没有新标签，当前页不变。截图 `omnibox-20261210-nomatch-click.png`。这与「id 不是书签 id 时 `onInputEntered` 什么都不做」一致。
- 直接按回车没有干净地打在默认行上：书签栏打开时回车触发了书签栏上的 Delta Notes；关掉书签栏再按，回车又把书签栏打开，omnibox 被打断。所以「回车接受默认建议」这一下没有单独验成。鼠标点默认行是本次的执行证据。

### 4. 快捷键：受限。物理按键触发未在本环境验到

- 在普通网页上用调试协议 `Input.dispatchKeyEvent` 发送 Alt+Shift+B（modifiers 1|8，key `B`）。没有新开 `index.html`，当前页仍是 `example.com/alpha-docs`。浏览器级调试会话不提供 `Input.dispatchKeyEvent`（方法不存在），所以按键发在已聚焦的页面会话上。
- 再用 `xdotool key --clearmodifiers alt+shift+b` 发了两次，一次在网页上，一次就在 `chrome://extensions/shortcuts` 已显示 `Alt + Shift + B` 的时候。标签列表没有出现扩展页。截图 `omnibox-20261210-shortcut-xdo.png`、`omnibox-20261210-shortcut-from-shortcuts.png`。
- 可达成的最强证据是：manifest 声明 `_execute_action.suggested_key.default = Alt+Shift+B`；快捷键页把该命令画成 `Alt + Shift + B`；`chrome.commands.getAll()` 确认命令名已注册，但 `shortcut` 为 `""`。不能宣称按键会打开插件。

## 证据说明

| 结论 | 证据 | 强度 |
| --- | --- | --- |
| 扩展已加载且 ID 正确 | 调试目标 URL、`chrome.runtime.id`、扩展详情页 ID | 强 |
| service worker 在跑 | `json/list` 中的 service worker，并能在其中调用 `commands` / `bookmarks` | 强 |
| 命令已注册，建议键显示为 Alt+Shift+B | 快捷键页截图；manifest；Preferences 的 `suggested_key` | 强（显示） |
| `getAll()` 的 shortcut 是 Alt+Shift+B | 扩展页与 service worker 返回值都是 `""` | 不符，见问题 1 |
| `bm` 进入关键词模式 | 点芯片后地址栏前缀变为 Bookmark Companion | 强 |
| `alpha` 三条建议及顺序 | 整窗截图，标题与合成书签一致 | 强 |
| 选中建议打开书签网址 | 新标签地址 `example.com/alpha-docs` | 强 |
| 默认行打开第一条匹配 | 鼠标点「alpha - Bookmark Companion」后同一网址 | 中强。不是键盘回车 |
| 无匹配默认行不导航 | 点击后仍停在关键词输入 | 中强 |
| Alt+Shift+B 打开插件 | CDP 与 xdotool 都未打开 | 未验到，不通过 |

截图文件名都在 `~/codex-browser/shots/`，前缀 `omnibox-20261210-`。其中 `keyword-alpha.png`、`alpha-enter.png`、`default-click2.png`、`nomatch2.png`、`nomatch-click.png`、`shortcuts-final.png` 对上表足够。

## 发现的问题

只记录，不修。

1. `chrome.commands.getAll()` 的 `shortcut` 为空，快捷键页却显示 `Alt + Shift + B`。  
   复现：用本次隔离档案和 `--load-extension` 启动后，在扩展页执行 `chrome.commands.getAll()`。返回 `_execute_action`，`shortcut` 为 `""`，`description` 也为 `""`（manifest 里写的是 “Open Bookmark Companion”）。同时打开 `chrome://extensions/shortcuts`，该行显示 `Alt + Shift + B`。Preferences 只有 `suggested_key`。在这个状态下用 CDP 和 xdotool 发送 Alt+Shift+B，都没有打开 `index.html`。不能区分是建议键未真正绑定，还是本环境按键送不到浏览器命令系统。

2. 关键词模式下按向下键会把字符写进查询。  
   复现：进入 Bookmark Companion 关键词模式，输入 `alpha`，下拉已有三条书签。再按一次 Down。地址栏查询从 `alpha` 变成 `alpha10`，高亮仍在 Alpha Docs 一行。截图 `omnibox-20261210-alpha-down.png`。这发生在 Chrome 地址栏，不一定是扩展脚本，但用户指南写的「上下键选择后按 Enter」在这次有头会话里第一步就改了查询。

3. 权限框在本环境里点不到「允许」。  
   复现：扩展页点「允许访问书签」。整窗截图里出现「读取和更改您的书签」，按钮是「拒绝」「允许」。`xdotool` 按窗口坐标点「允许」、Tab / Right / Return，以及调试协议鼠标，都没有关掉这个框，`permissions.contains` 仍为 false。页面按钮本身可以点到。与 2026-12-09 的记录相同，这次仍然没有用调试协议把「允许」点成功。omnibox 搜索是靠事后改隔离档案权限才跑起来的。

4. 有匹配时，默认行打开的是第一条书签，而默认文案只重复查询。  
   复现：关键词模式输入 `alpha`。第一行文案是「alpha - Bookmark Companion」，没有书签标题。点这一行，打开的是 Alpha Docs 的网址。代码没有 `setDefaultSuggestion`，所以文案是 Chrome 的默认格式；接受时 Chrome 把第一条建议的 id 交给 `onInputEntered`。用户只看默认行时，看不出回车会打开哪一条。无匹配时同一形状的默认行点击后什么都不做。

5. 书签栏打开时，回车到不了 omnibox。  
   复现：关键词模式已输入 `alpha` 或 `zzzz-no-match`，书签栏可见。按 Return，书签栏上的 Delta Notes 被打开或得到焦点，omnibox 下拉消失。用 Ctrl+Shift+B 关掉书签栏后再按 Return，书签栏又被打开。因此「直接回车接受默认建议」这次没有干净复现。选中建议那次是在书签栏仍打开时、方向键已经把查询改成 `alpha10` 之后按的回车，那一次确实打开了 Alpha Docs。
