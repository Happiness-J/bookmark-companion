# 保护规则与批量删除交叉（2026-12-20 夜间第 174 轮）

开工时 `HEAD` 与 `origin/main` 都是 `2d5cbd5`。`git fetch` 后仍是这一提交。工作区干净。版本仍是 0.2.10。

没有打开用户真实 Chrome。没有调用外部服务，没有填写真实密钥。未测 Alt+Shift+B。未测导入对话框的原生弹窗。未做 Chrome 网上应用店提交。

## 隔离浏览器

本机 Chrome 157.0.8103.38，无头，独立档案，调试端口 17401。调试口打开了。只试了这一次。没有打开用户真实 Chrome。隔离浏览器已关闭。

不记成产品缺陷。同一旅程在模拟页走完。浏览器仍是这只本机 Chrome，无头。页面由本机静态服务提供。合成书签只用 Gone page、Held page、Kept page。目录只用 Shelf、Drawer。域名只用 pair.example。页面错误 0。请求只打到本机页面。

## 实测

- 链接检查后，打不开的有 Gone page 和 Held page。Held page 在受保护的 Drawer 里。选择列出的 2 条后，选择行写成可以删除 1 条，不能移动或删除的 1 条会留着。
- 确认框标题按可以删除的 1 条来写，不把受保护的算进去。正文写这个筛选选中 2 条，可以删除 1 条，不能移动或删除的 1 条会留着，其余结果也留着。确认框不列出标题或网址。
- 点确认框里的中文后，标题、范围和按钮跟着重写。点暂时不用，写成没有进行任何修改，3 条都还在。
- 再确认后，只删掉 Gone page。提示写成已删除 1 条，跳过不能移动或删除的 1 条。删完后按当前范围重数：现在 2 条，已保存的检查结果 2 条。Held page 还在。
- 从操作记录恢复后，进度写成当前范围现在 3 条，已保存的检查结果 3 条，并写出重复组和目录建议。切回英文后同一句跟着重写。中英文对齐。

## 改了什么

- 批量删除的选择行和确认框分开写选中、可以删除、受保护跳过。确认范围只算当前筛选里打不开的选中项。真正删除时按整库看，受保护的留着。
- 删除完成后按当前范围重数，写出删掉几条、跳过几条、范围里还剩几条、已保存的检查结果几条。
- 这次批量删除撤销后，进度和提示按恢复后的当前范围重写范围、检查结果、重复组和目录建议。切语言时按记下的条数重写。
- 打开的确认框切语言时，按钮跟着改。确认框还在时，不拿还没写上的旧语言盖掉当前语言。

## 测试

- `npm test`：288 通过，0 失败。
- 新浏览器用例单独通过。旧用例「a large link check names the whole scope, pauses, filters, and caps removal」和「an open settings confirm rewrites the count and buttons in both languages」单独通过。
- `npm run test:browser` 第一次整组 96 通过、2 失败。失败的是旧用例「an open settings confirm rewrites the count and buttons in both languages」和「one page clearing data updates the other page, and both clears do not double-wipe」。原因是确认框切语言时按钮没跟上，另一页还拿旧语言盖掉当前语言。改完后这两条单独通过。
- 第二次整组 97 通过、1 失败。失败的是旧用例「an import into a protected same-named folder keeps the old rule and does not protect the new folder」。原因是调试时误改了它的目录选择。改回后单独通过。
- 第三次整组 98 通过、0 失败。
- 本轮 diff 与这份验证记录的隐私扫描无真命中。本机回环地址只出现在测试页地址里。

## 真实书签

夜间只读核对。轮前两次读取逐字节一致：书签网址 442 条，目录 37 个，362688 字节。轮后两次读取逐字节一致，条数和字节与轮前一致。零写入。哈希不写入仓库。

## 未测

- Alt+Shift+B。
- 导入对话框的原生弹窗。
- Chrome 网上应用店提交。
