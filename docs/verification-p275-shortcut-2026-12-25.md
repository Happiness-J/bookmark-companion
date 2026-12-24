# P275 快捷键复验（2026-12-25）

版本仍是 0.2.17。只改快捷键声明和说明。没有发版，没有新的权限或数据范围。

## 根因

`manifest.json` 把 `_execute_action` 的建议键写成 `Alt+Shift+B`，`action` 没有 `default_popup`。`src/background.js` 已用 `chrome.action.onClicked` 打开 `index.html`。

Chrome 在 Linux、Windows 和 ChromeOS 上把 `Alt+Shift+B` 保留给聚焦书签栏（`IDC_FOCUS_BOOKMARKS`）。保留键不会自动登记成扩展快捷键。`_execute_action` 也不派发 `commands.onCommand`，所以后台没有这条监听是正常的。

用户日常档案只读核对了这一项：扩展已启用，未打包加载路径仍指向本仓，登记版本 0.2.17，来源不是商店。`_execute_action` 只有 `suggested_key: Alt+Shift+B`，没有已分配的 shortcut。全局快捷键表没有 `Alt+Shift+B`。其他扩展占用这组键的数量是 0。服务工作线程上次登记的是 0.2.9，监听里仍有 `action.onClicked`。没有读取书签标题或网址。

## 隔离复验

Chrome for Testing 160.0.8195.19，临时档案，虚拟显示。官方 Chrome 157 不接受 `--load-extension`。无沙箱时 Chrome for Testing 在 zygote 退出，所以沿用既有验证方式加了 `--no-sandbox`。验证结束只关闭本轮启动的隔离进程。

- 旧声明 `Alt+Shift+B`：扩展加载无错误，`chrome.commands.getAll()` 返回 shortcut 空字符串，档案快捷键表没有这一项。
- 新声明 `Alt+Shift+U`：同一扩展编号加载无错误，版本 0.2.17。`getAll()` 返回 `_execute_action` 的 shortcut 为 `Alt+Shift+U`。档案快捷键表有这一项，指向本扩展，没有 `Alt+Shift+B`。
- `action.onClicked` 有监听，弹出页为空。直接派发该监听会请求打开 `index.html`。再调用 `chrome.tabs.create` 后，页面目标是该扩展的 `index.html`。

macOS 建议键写成 `MacCtrl+Shift+U`，避免 manifest 在 macOS 上把 `Ctrl` 自动换成 `Command`。本机不是 macOS，没有实机按键复验。

## 修复

- `manifest.json`：默认建议键改为 `Alt+Shift+U`，macOS 为 `MacCtrl+Shift+U`。
- `README.md`、`docs/user-guide.md`、`docs/store-listing.md`、`docs/manual-alt-shift-b.md`：写明 Chrome 保留 `Alt+Shift+B`，以及到 `chrome://extensions/shortcuts` 检查。
- `tests/background.test.js`：锁定新建议键，并确认不再声明 `Alt+Shift+B`。

已装档案不会因为这份更新自动改掉空着的旧项。用户需要在扩展页刷新这次未打包安装，再打开快捷键页；若 Open Bookmark Companion 仍是空的，手动选 `Alt+Shift+U`。

## 测试

- `npm test`：306/0。基线 304/0，新增 2 个后台快捷键与说明断言。
- `npm run test:browser`：155/0，约 467 秒。基线 154/0，多出的 1 个是工作区里另一轮尚未提交的浏览器用例，本轮没有改它。

真实书签零写入。隔离浏览器已关闭。
