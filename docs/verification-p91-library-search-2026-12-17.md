# 库搜索、排序与筛选深挖（2026-12-17 夜间第 91 轮）

隔离档案只在 `/tmp/bc-p91-iso`。Chrome for Testing 160.0.8195.19，无头，调试端口 9911。没有打开用户真实 Chrome。隔离浏览器没有留着。没有调用外部服务，没有填写真实密钥。合成书签只用 Kept page、Again page、Alpha guide、普通标题，目录只用 Shelf、Inner、Reading。域名只用 `notes.example`。

开工时 `HEAD` 与 `origin/main` 都是 `4d71614`，工作区干净。`git fetch` 后仍是这一提交。

## 环境

隔离 Chrome 因没有可用沙箱在启动时退出，调试口没有打开。不记成产品缺陷。同一旅程在模拟页走完。模拟页用本机 Chrome，无头。

## 旅程

最近添加是 Again page、Alpha guide、普通标题、Kept page。切到按标题后是 Again page、Alpha guide、Kept page、普通标题。计数仍是 4 bookmarks。

搜 pond note 只写 Matched note，计数 Showing 1 of 4。排序框停用，并写结果按接近程度排，清空后才回到原来的顺序。搜完整网址只写 Matched address。搜 Shelf 先列出目录，再列出里面的书签，计数 Showing 2 of 4，另计 2 folders。搜摘要只写 Matched summary。搜 maple 只写 Matched tag。Kept 和 maple 分开落在标题和标签，原因写成 Matched title, address, tag。

普通和 orchid 对不上，写 No bookmarks match that search，并给出 Clear search。计数仍是 Showing 0 of 4。搜索中改选 Shelf，只留这个目录，写 Only “Shelf”，并给出 Search every bookmark。点下去后命中回来，目录选择还停在 Shelf。

搜索进行中把 Kept page 改成 Renamed guide，结果自己换成新标题，原因改成 Matched address。再用新标题能搜到，原因改成 Matched title。清空后排序回到按标题，浏览计数是 Showing 2 of 4。

切到中文后，笔记写成匹配笔记，标签写成匹配标签。空结果写没有找到匹配的书签，计数显示 0 / 共 4。标题命中写匹配标题。说明写明按接近程度排。请求数是 0。页面没有报错。

## 修复

- 搜索时计数一直写成显示 N / 共 M。N 是这次匹配的书签，M 是整个书签库。命中的目录另计。以前只有范围或「授权后新添加」把条数变少时才写共 M，整库搜到全部时会收成 N 条书签。
- 排序停用时写明结果按接近程度排，不按最近添加或按标题。清空搜索后才回到那个顺序。
- 英文原因行要求整个词对上。搜 note 不再因为地址是 notes.example 就写成匹配网址。中文仍按连着的字匹配。

## 测试

- `npm test`：285 通过，0 失败。
- `npm run test:browser`：41 通过，0 失败。本轮整组一次通过。
- 本轮 diff 与本记录没有密钥、邮箱、真实姓名、个人路径、IP、令牌或真实书签标题、网址。

## 真实书签

轮前轮后都是 442 条、362688 字节。用户自己的 Chrome 当时开着，本轮没有打开它。没有做逐字节比对，不能写成逐字节一致。零写入。哈希不写入仓库。

## 发版

不发版。这是搜索计数和原因行的说法修复，不是版本级成果。版本仍是 0.2.6。

未测 Alt+Shift+B。没有提交到 Chrome 网上应用店。
