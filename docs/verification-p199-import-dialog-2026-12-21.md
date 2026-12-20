# P199 导入对话框验证（2026-12-21）

## 范围

插件本身没有文件选择控件。导入走 Chrome 书签管理器的原生导入。本轮在隔离档案里加载未打包扩展，打开 chrome://bookmarks，触发导入，并用 CDP 的 Page.setInterceptFileChooserDialog 等文件选择事件。合成文件只用 example 域名。没有用模拟页代替这次原生对话框。

## 隔离浏览器

没有打开用户真实 Chrome。隔离档案 /tmp/bc-p199-iso。用后已关闭，调试端口 19901 已关。只关了这次自己打开的标签。

第一次：本机 Chrome 157.0.8103.38，无头，--load-extension。调试口打印过一行，随后进程自己退出。没有页面可测。只试了这一次。

第二次：同一只本机 Chrome，xvfb 有头，同样加载扩展。调试口打开过，随后进程退出。没有页面可测。只试了这一次。

第三次：Chrome for Testing 160.0.8195.19。先不加 --no-sandbox，进程报 No usable sandbox 后退出。这是启动条件，不记成产品缺陷。补上 --no-sandbox 后，xvfb 有头，调试口打开。扩展 service worker 在。chrome://bookmarks 打开。页面是英文。书签库是空的，只有 Bookmarks bar 和 Other bookmarks。

菜单能打开。可见项是 Sort by name、Add new bookmark、Add new folder、Import bookmarks、Export bookmarks、Help center。Import bookmarks 的命令编号是 18。点这一项后，命令处理函数记到 18，菜单关闭。Page.setInterceptFileChooserDialog 开着时，没有 Page.fileChooserOpened。关掉拦截再调 chrome.bookmarkManagerPrivate.import()，X11 窗口树里没有新的文件选择窗口。

这次浏览器后来发现走的是 Wayland，文件框可能不在 X11。进程随后关闭。只试了这一次。

第四次：同一只 Chrome for Testing 160，改成 --ozone-platform=x11，xvfb 有头，新的隔离档案。调试口打开。扩展页和 chrome://bookmarks 都在。菜单同样列出 Import bookmarks。点击后命令处理函数再次记到 18，菜单关闭。拦截开着时仍没有 Page.fileChooserOpened。关掉拦截后再调 import()，X11 上仍只有原来的书签窗口，没有文件选择窗口。

这一次的 X11 点击没有落到菜单项上。窗口比页面高，页面坐标和窗口坐标差一截。后来用整窗截图对过，菜单确实还开着，但 xdotool 的点击没有把它关掉。能关掉菜单的是页面里对按钮的 click，以及直接调用导入命令。两种都没有带出文件框。

书签仍是空的。没有导入，所以插件页没有新增计数、没有新的一行、待处理里也没有新标。坏格式和取消选择都没有文件可喂，这两条没有走到插件页。不把这次记成插件缺陷。缺的是这个环境里的原生文件选择框：命令已经执行，拦截事件和 X11 窗口都没有出现。

## 没有改产品

插件页的导入按钮本来就只说明导入在 Chrome 书签管理器里完成。空文件和坏格式的计数不变、中英文重写，上一轮浏览器用例已经覆盖。这次文件框没有打开，没有新的错误可写，也没有新的回归可加。

## 测试

没有改测试。npm test 294/0。npm run test:browser 整组一次 120/0。本轮验证记录隐私扫描无真命中。

## 真实书签

夜间只读核对。两次读取逐字节一致：书签网址 442 条，目录 37 个，362760 字节。零写入。哈希不写入仓库。

## 未测

Alt+Shift+B。原生文件选择框喂入文件、取消选择、坏格式文件。Chrome 网上应用店提交。

## 发版

不发版。版本仍是 0.2.10。本轮没有产品改动。
