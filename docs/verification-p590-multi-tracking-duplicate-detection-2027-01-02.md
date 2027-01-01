# 多条追踪参数的重复检测（2027-01-02 P590）

单条追踪参数、片段、路径大小写和百分号编码已经有旅程。这次只看同一条网址上叠着两条追踪参数，以及一个真实查询参数。没有打开用户真实 Chrome。没有读、也没有写真实书签。合成书签只用 Plain page、Both tags、Asked page、Click tag。目录只用 Shelf、Drawer、Bin。域名只用 multi-track.example。页面请求只打到 127.0.0.1。本轮测试页已随测试关掉，没有结束用户的浏览器进程。

## 已有覆盖

去掉 utm_、gclid、fbclid、msclkid 后相同的进可能重复。其他参数不算。完全重复和可能重复分开计。这次没有重做删除，也没有重做单条追踪参数。

## 本轮

重复页只列出 1 组，可能重复 3 条，是 Plain page、Both tags、Click tag。Both tags 同时带 utm_source 和 utm_campaign，Click tag 同时带 gclid 和 fbclid，仍是这一组。没有完全重复组。Asked page 带 ref=shelf，不进这一组。默认勾的是先出现的 Plain page。切到空的 Bin 后说这个范围里没有重复书签。回到全部后再切中文，仍是可能重复 3 条，并写明去掉 utm_ 开头、gclid、fbclid、msclkid。刷新后这一组还在。书签树与开始时逐字节相同，没有删除。

## 结果

没有缺陷。没有改产品代码，版本仍是 0.2.108。

## 测试

多条追踪参数 journey 单跑 1/1，再跑一次仍是 1/1。`npm test` 327/327。基线仍是 327，本轮没有新增那一档的测试。浏览器 journey 不在 `npm test` 里。

## 隐私

合成书签 4 条，目录 3 个，域名只用 multi-track.example。请求没有离开 127.0.0.1。没有真实书签读写。没有密钥。
