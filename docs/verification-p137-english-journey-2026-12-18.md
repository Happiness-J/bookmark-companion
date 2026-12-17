# 英文全旅程（2026-12-18 夜间第 137 轮）

开工时 `HEAD` 与 `origin/main` 都是 `a0e9f95`。`git fetch` 后仍是这一提交。工作区干净。

没有打开用户真实 Chrome。没有调用外部服务，没有填写真实密钥。Alt+Shift+B 未测。没有向 Chrome 网上应用店提交。

## 隔离浏览器

Chrome for Testing 160.0.8195.19，无头，独立档案 `/tmp/bc-p137-iso`，调试端口 13701。没有可用沙箱，启动时退出，调试口没有打开。只试了一次。随后没有留下进程。没有打开用户真实 Chrome。不记成产品缺陷。

同一旅程在模拟页走完。浏览器仍是这只 Chrome for Testing，无头。页面由本机静态服务提供。合成书签只用 Kept page、Plain page、Also page、Fresh page。目录只用 Shelf、Drawer。域名只用 notes.example 和 other.example。页面错误 0。请求只打到本机页面。

## 实测

- 欢迎页是英文。点暂时不用后写明没有改动，允许按钮还在。允许后库里 4 条书签、3 个目录。搜索 page 仍写出匹配条数。
- 整理建议是 0 suggestions。空目录写出 Drawer，并写明不会删除。
- 重复是 Showing 1 of 1 group。这一页已选写成 0 of 1 group，不再写成 1 groups。确认框写留下 1 bookmark、删掉 1 bookmark。取消后两条都还在。
- 链接检查确认写查看 1 bookmark。取消后没有结果。只留 1 条后继续，结束行写 Looked at 0 bookmarks, skipped 1 bookmark, could not check 0 bookmarks。筛选写 Listed 1 of 1 result。
- 待处理、记录、设置都是英文。笔记保存后写明书签没改，按意思找不含这篇笔记。
- 1 条笔记字段读不全时，说明写成 1 saved note，不再接在计数后面。切到中文后语言存成中文，书签还在。再切回英文，库仍是 1 bookmark，说明仍是 1 saved note。
- 损坏存储里 1 条检查、1 条操作记录、1 条目录规则、1 条配置、1 条预设、1 条视图、1 条空目录记录都按单数说。导入说明里链接检查按 bookmark 来数。确认框里符合条件、这次打开、已有结果也按 bookmark 来数。

## 修复

- 链接检查的结束行，1 条用 bookmark。看过、跳过、没能检查、这次没查到、这次没排上，都按条数说。
- 重复页已选计数里，1 组写成 1 group。
- 读不全的检查、操作记录、目录规则、配置、预设、视图和空目录记录，1 条用单数。
- 导入说明和链接检查确认框里的条数带上 bookmark。

## 测试

`npm test` 287/0。`npm run test:browser` 第一次整组 2 条失败，是新句子和旧断言不一致。断言改成核对单数后，单独通过，整组再一次 65/0。本轮 diff 与本记录的隐私扫描无真命中。不发版。版本仍是 0.2.8。
