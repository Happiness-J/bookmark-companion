# 搜索提醒与 omnibox（2026-12-17 夜间第 97 轮）

开工时 `HEAD` 与 `origin/main` 都是 `709bfaa`，工作区干净。`git fetch` 后仍是这一提交。版本仍是 0.2.6。

没有打开用户真实 Chrome。隔离档案只在 `/tmp/bc-p97-iso`。Chrome for Testing 160.0.8195.19，无头，调试端口 9971。隔离浏览器已关闭。没有调用外部服务，没有填写真实密钥。合成书签只用 Guide note、Guide query、Guide hidden，域名只用 `saved.example`。

真实 Bookmarks 轮前轮后都是 442 条、362688 字节。用户自己的 Chrome 当时开着，本轮没有打开它。没有做逐字节比对，不能写成逐字节一致。零写入。哈希不写入仓库。

未测：Alt+Shift+B；Chrome 网上应用店提交。

## 环境

整浏览器装载没走成。隔离 Chrome 因没有可用沙箱在启动时退出，调试口没有打开。不记成产品缺陷。同一旅程在模拟页走完。模拟页用本机 Chrome，无头。

## 旅程

模拟页，中文，合成书签 3 条。一个目录设成搜索页和地址栏不列出。

- 默认勾 Google 和 Bing。改成 Google 和 Baidu 后开启。四个勾选都禁用。说明写「搜索提醒开着，勾选已锁定。先关掉提醒，再改搜索引擎。」强制点标签、以及把勾选改掉再触发变更，勾选和已保存的引擎都不变。注入只挂 Google 和 Baidu。换成英文后同一条说明写成 Search reminders are on, so these boxes stay locked。关掉提醒后勾选又能改，锁定说明消失。
- 库里搜 gude，三条都在，并写「只在库里。搜索页和地址栏不列出中间缺字的结果。」英文写成 Library only，以及 letters missing。搜 guide 时不再写只在库里，三条都写匹配了标题和网址。
- 还没隐藏时，地址栏搜 gude 没有建议。搜 guide 会列出三条。隐藏目录保存后，Guide hidden 不在地址栏建议里。选中它的 id 再回车，不打开。英文默认行写 This bookmark stays hidden. It was not opened。中文写「这条书签保持隐藏，没有打开。」库里仍列出这一条，并写搜索页和地址栏不列出。换英文后写成 Hidden on search pages and the address bar。可见的那条回车仍打开 `https://saved.example/guide`。

## 修复

搜索提醒开着时，搜索引擎勾选锁住。点标签或改勾选都会回到开启时的选择，并写明要先关掉提醒。换语言时这条说明重写，不会多出一条。地址栏里选中已隐藏的书签再回车，不打开，并写明保持隐藏。

## 测试

`npm test` 285/0。`npm run test:browser` 42/0。本轮整组一次通过。模拟页旅程 19/0。本轮 diff 与验证记录隐私扫描无真命中。只有回环地址和示例域名。

不发版。版本仍是 0.2.6。
