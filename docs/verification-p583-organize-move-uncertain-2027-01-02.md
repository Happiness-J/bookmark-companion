# 整理页批量移动中途失败（2027-01-02 P583）

搜索结果里的批量移动、批量删除和整理页的整批移动都已有旅程。这次没有重做。没有打开用户真实 Chrome。没有读、也没有写真实书签。合成书签只用 Oak page、Elm page、Reed page、Kept page、Spare page、Extra page、More page。目录只用 Shelf、Bin。域名只用 orgstop.example。页面请求只打到 127.0.0.1。本轮测试页已随测试关掉，没有结束用户的浏览器进程。

## 已有覆盖

搜索结果的批量移动会在下一次移动失败时只算已经移动的 1 条。整理页会把浏览器拒绝的那一次记成还要对一下，后面的不再开始。这次只看整理页自己的计数。

## 本轮

Shelf 里 3 条同域名书签都建议移到 Bin。Bin 里另有 4 条，用来让建议成立。确认框写明可以移动 3 条，并列出 Oak page、Elm page、Reed page，不含 Kept page、Spare page、Extra page、More page。点取消后 7 条都留在原处。继续后浏览器在第 2 次移动时拒绝。结果写 Moved 1、Skipped 0、still needs a look、1 were not started，不含 Moved 2、Moved 3。提示写 Accepted 1 suggestion，不含 Accepted 2、Accepted 3。只有 Oak page 进了 Bin，Elm page 和 Reed page 仍在 Shelf。切到中文后仍是已经移动 1 条，后面 1 条没有开始。刷新前位置不变。

## 结果

产品行为已符合上面的预期，没有缺陷，没有改产品代码，没有升版本。版本仍是 0.2.106。manifest 未改。

## 测试

新旅程单跑 1/1，再跑一次仍是 1/1。`npm test` 327 通过，0 失败。基线仍是 327，本轮没有新增那一档的测试。浏览器 journey 不在 `npm test` 里。

## 隐私

合成书签 7 条，目录 2 个，域名只用 orgstop.example。请求没有离开 127.0.0.1。没有真实书签读写。没有密钥。扫描 0。
