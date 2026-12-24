# 打开插件的快捷键清单

对应版本 0.2.17。建议键从 `Alt+Shift+B` 改为 `Alt+Shift+U`。macOS 上是 `Control+Shift+U`。

Chrome 在 Linux、Windows 和 ChromeOS 上用 `Alt+Shift+B` 聚焦书签栏。这组键不会登记给扩展。`chrome.commands.getAll()` 因此返回空快捷键，按下也没有插件页面。

`_execute_action` 仍由工具栏按钮的 `action.onClicked` 处理，没有 `default_popup`。它打开 `index.html`。Chrome 不给 `_execute_action` 派发 `commands.onCommand`。

建议键只在安装或更新时、这组键空着、且用户没有改过这项时自动登记。已经装过的档案会留着原来的空项或旧键。代码不能替用户改掉。

## 准备

1. 打开 `chrome://extensions`，确认 Bookmark Companion 已启用，版本是 0.2.17，来源仍指向这次更新的文件夹。
2. 点扩展卡片上的刷新，再打开 `chrome://extensions/shortcuts`。
3. 找到 Bookmark Companion 里 Open Bookmark Companion 那一行。

## 步骤与预期

1. 这一行应是 `Alt+Shift+U`。macOS 上应是 `Control+Shift+U`。空着时手动选它。提示已被占用时，换一组空闲键，不要改占着它的另一只扩展。
2. 打开一个普通网页，焦点放在页面里，不要放在地址栏。按下刚确认的组合。预期打开 Bookmark Companion。
3. 焦点改到地址栏，再按一次。预期仍打开插件页面，不把字母打进地址栏。
4. 再按一次 `Alt+Shift+B`。预期只聚焦 Chrome 书签栏，不打开插件。

## 失败时先看哪里

- 快捷键页没有这一行：扩展没装上，或装的不是这份 0.2.17。先看扩展页的名称、版本和加载路径。
- 这一行仍是空的：旧档案没有自动补上新建议键。手动选 `Alt+Shift+U`。
- 按下后没有页面：看焦点是不是在输入框里，或系统先用了这组键。换到普通网页再按一次。
- 打开的是别的扩展：这组键被别的扩展登记了。只把 Bookmark Companion 改到空闲键。
- 页面不是插件页：核对 `options_page` 仍是 `index.html`，工具栏按钮没有弹出页。
