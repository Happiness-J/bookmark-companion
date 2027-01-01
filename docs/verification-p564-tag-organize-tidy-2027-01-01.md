# 标签跟着整理建议换目录（2027-01-01 P564）

开工时 `HEAD` 与 `origin/main` 都是 `aa181a3`，版本 0.2.101。没有打开用户真实 Chrome。没有读、也没有写真实书签。合成书签只用 Oak page、Elm page、Reed page。目录只用 Shelf、Drawer、Spare。域名只用 tag-tidy.example。标签只用 Field，笔记只用 reed note stays。页面错误 0。请求只打到本机页面。

## 实测

- 整理页只列出 1 条建议，是 Drawer 里的 Reed page，建议放进 Shelf。这一行带着 Field。Oak page、Elm page 和空目录 Spare 不在建议里。
- 取消这次移动后，提示写成没有修改。书签仍是 3 条，Reed page 仍在 Drawer。Field 和笔记还在这条上。建议仍是这 1 条。
- 继续后只把 Reed page 移进 Shelf。Oak page 和 Elm page 仍在 Shelf。Spare 仍是空目录。Field 和笔记还在 Reed page 原来的编号上，没有另存一份。Oak page 和 Elm page 没有标签。
- 在 Shelf 里搜 Field，只列出 Reed page。刷新后它仍在 Shelf，Field 和笔记还在。

## 改了什么

- 没有改功能。整理建议移动后，已有标签和笔记跟着原书签走，不复制到别的书签。
- 版本仍是 0.2.101。

## 测试

- 标签整理 journey 单跑 1/1，再跑一次仍是 1/1。
- `npm test` 327 通过，0 失败。基线仍是 327，本轮没有新增单元测试。浏览器 journey 不在 `npm test` 里。
