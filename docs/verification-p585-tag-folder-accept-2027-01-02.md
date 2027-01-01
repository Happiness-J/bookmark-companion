# 整理页接受后标签仍按开始时的目录（2027-01-02 P585）

标签跟着单条整理建议移动、跳过一条后换目录，以及待处理页接受一条后说明笔记和标签去向，都已有旅程。这次没有重做。没有打开用户真实 Chrome。没有读、也没有写真实书签。合成书签只用 Oak page、Elm page、Held page、Reed page、Pad one、Pad two、Pad three。目录只用 Shelf、Drawer、Spare。域名只用 tag-accept.example。标签只用 Linen，笔记只用 oak note stays。页面请求只打到 127.0.0.1。本轮测试页已随测试关掉，没有结束用户的浏览器进程。

## 已有覆盖

单条建议移动后，标签留在原来的编号上。跳过一条后再换目录，提示仍写开始时的 Shelf。这次只看整理页一次接受两条之后，再换目录、再换语言。

## 本轮

Shelf 里 Oak page 和 Elm page 都建议放到 Drawer。两条都有 Linen，只有 Oak page 有笔记。Held page 不能移动或删除，不在建议里。Drawer 里另有 4 条，Spare 是空目录。确认框写可以移动 2 条，列出 Oak page 和 Elm page，不含 Reed page、Held page、Spare。点取消后 7 条都留在原处，标签和笔记不动。继续后两条都进了 Drawer。Held page 仍在 Shelf。提示写接受的 2 条里有笔记 1 条、有标签 2 条，其中 1 条笔记和标签都有，还在原来的编号上，没有另存一份。切到 Drawer 再切中文后，仍写开始时的 Bookmarks bar / Shelf，不是 Drawer，也不是接受 4 条或 6 条。Reed page 没有标签。Spare 仍是空目录。

## 结果

产品行为已符合上面的预期，没有缺陷，没有改产品代码，没有升版本。版本仍是 0.2.107。manifest 未改。

## 测试

新旅程单跑 1/1，再跑一次仍是 1/1。`npm test` 见本轮简报。基线仍是 327，本轮没有新增那一档的测试。浏览器 journey 不在 `npm test` 里。

## 隐私

合成书签 7 条，目录 3 个，域名只用 tag-accept.example。请求没有离开 127.0.0.1。没有真实书签读写。没有密钥。扫描 0。
