# UX 第 3 轮：链接检查、重复项、操作记录（2026-12-07）

只实现，不验收。基线提交 `d25eb68`。本轮从该提交新建本地分支 `ux-round3`，没有改 `ux-round2`。整理建议、设置页结构、README、manifest 没有动。

## 改前 → 改后

- 链接检查英文说明：改前是不通顺的 “Checking contacts…”，中文 HTML 稿也和脚本不一致。改后英文、中文和 HTML 稿是同一句话：每条链接只打开一次，不带 Cookie，网站能看到你的 IP，问号后面的内容不带上，要登录、被拦住或跳转时标成待复查，不会删除书签。
- 检查前确认：改前是一长段权限和技术说明。改后只留三句：打开一次、对方能看到 IP、不会删除书签。
- 检查结果：改前是 “Responded / Authentication required / Not found” 这类状态词。改后分成可达、打不开、待复查、已跳过，每一行写明原因，并写明这只是提示、不会删除书签。
- 检查结束：改前是 “Checked / Protected / Validation failed”。改后写成看过几条、跳过几条、没能检查几条，并再次写明没有删除书签。
- 空目录建议：改前链接检查页也会列出空文件夹。改后只留在整理建议里，链接检查只谈链接。
- 重复项：改前只标“完全重复 / 可能重复”，不说明为什么，也不写有几条。改后每一组写明几条、为什么算重复（网址完全一样，或去掉追踪参数后一样），并写明留哪一条由你决定，这里不会删除、不会合并。没有重复时写成「这个范围里没有重复书签。」
- 操作记录：改前标题是书签名，路径是「从 → 到」，看不出能不能撤销。改后每一行写「移动了哪一条」、从哪到哪、什么时候，以及能不能撤销（可以撤、已经撤过、结果还要对一下）。这份记录只供查看，不会自己改书签。还没有确认过的操作时，写「还没有确认过的操作。」
- 用户指南里重复书签、链接检查、操作记录、空目录这几段按上面改过。

没有新增自动移动、自动删除或自动合并。API 密钥仍然只留在当前页面，不写入本地存储。

## 测试

- 改前基线：`npm test` 231 通过、0 失败。`npm run test:browser` 7 通过、0 失败。
- 改后：`npm test` 232 通过、0 失败、0 跳过（新增中英文与 HTML 文案一致的回归）。`npm run test:browser` 8 通过、0 失败、0 跳过（新增重复原因、检查结果和能否撤销的回归）。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/ux-r3/profile`（本轮新建，持久目录，不在 `/tmp`）。Chrome 157.0.8103.38。
- 官方 Chrome 157 仍拒绝命令行加载未打包扩展，所以没有把扩展装进该档案。实测是：同一份持久档案打开本仓库页面，书签 API 换成合成树。合成数据只有 `https://example.com/docs`、`https://example.com/docs`（另一条同址）和 `https://example.com/docs?utm_source=test`。没有读取或写入 `~/.config/google-chrome`，也没有读取真实书签。
- 重复项：一组「Exact duplicate · 2」，写明网址完全一样、不会删除；一组「Possible duplicate · 3」，写明去掉追踪参数后相同、不会合并也不会删除。
- 链接检查页面：空状态是 “No checks in this scope yet.” 点检查后提示 “Check finished. Looked at 3, skipped 0, could not check 0. No bookmarks were deleted.” 因为页面跑在普通地址而不是扩展地址，检查按原有规则跳过，没有向网站发请求，三条都标成 “Skipped. This one was not checked. The bookmark stays.”
- 同一隔离档案另发一次只针对 `https://example.com/` 的 HEAD，返回 200。没有打开别的网站。之前误开过一次 `https://example.com/docs`，站点返回 404，并自行请求了 `https://example.com/s.js`；随后改用 HEAD，不再打开页面。
- 操作记录：写入一条合成移动后，页面显示 “Moved “Docs” / From Notes to Notes / You can undo this if the bookmark has not changed since.” 没有点撤销，所以没有移动。
- 设置页测试连接在没有密钥时显示 “Add the address, model and key first. Nothing was sent.” 没有发出请求。
- `move` / `remove` / `update` / `create` 均为 0。除本机页面和上面那一次 example 域名检查外没有请求。控制台没有脚本异常。本地存储只有新书签时间、检查结果和这条操作记录，没有密钥。

## 隐私抽查

提交前对本次改动检索真实 Chrome 配置目录、真名、非示例邮箱、公网 IP、真实密钥、真实书签标题与 URL。本轮改动文件 0 命中。地址只有 example 域名和回环测试地址。

## 剩余缺口

- 官方 Chrome 157 不能用命令行加载未打包扩展。本轮隔离实测走的是持久档案加合成书签 API，不是已安装扩展的选项页。因此页面里的链接检查会因「不是扩展页面」而跳过；真正打到 example 域名的是隔离档案里单独的一次 HEAD。
- 重复项仍然只展示，不在这里删除或合并。要删要留，仍由用户到 Chrome 书签管理器里自己决定。
- 操作记录目前只记录确认过的移动。插件没有删除、改名或新建书签的入口，所以没有硬加这几类记录。
