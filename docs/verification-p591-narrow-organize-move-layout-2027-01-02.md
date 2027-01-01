# 窄宽整理移动布局（2027-01-02 P591）

库内移动、搜索结果移动、勾选移动、搜索删除和重复组已经有 390 与 320 的布局旅程。这次只看整理页上的单条目录建议。没有打开用户真实 Chrome。没有读、也没有写真实书签。合成书签只用 Oak page、Elm page、Kept page、Twin page。目录只用 Shelf、Drawer。域名只用 narrow-organize.example。页面请求只打到 127.0.0.1。本轮测试页已随测试关掉，没有结束用户的浏览器进程。

## 已有覆盖

整理页已有确认、跳过和长标题。窄屏已有库内移动菜单。这次没有重做批量移动，也没有重做空目录。

## 本轮

390 宽时整理页列出 4 条建议。Oak page 的长标题建议放进 Drawer，Elm page 也建议放进 Drawer，Kept page 和 Twin page 建议放进 Shelf。按钮和标题都在视口内，页面没有横向溢出。收到 320 宽后仍是这样。点 Oak page 的移过去，确认框写着从 Shelf 到 Drawer，不提 Elm page 和 Kept page。三个确认按钮都在框内。暂时不用后书签不动。切中文后仍是 4 条建议，Oak page 仍写建议放进 Drawer。继续后只有 Oak page 进 Drawer，Elm page 留在 Shelf，Kept page 和 Twin page 仍在 Drawer。刷新后位置不变。

## 结果

没有缺陷。没有改产品代码，版本仍是 0.2.108。

## 测试

窄宽整理移动 journey 单跑 1/1，再跑一次仍是 1/1。`npm test` 的结果见本轮简报。基线是 327，本轮没有新增那一档的测试。浏览器 journey 不在 `npm test` 里。

## 隐私

合成书签 4 条，目录 2 个，域名只用 narrow-organize.example。请求没有离开 127.0.0.1。没有真实书签读写。没有密钥。
