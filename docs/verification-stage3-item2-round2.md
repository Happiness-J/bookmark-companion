# 阶段三第 2 项第 2 轮：处理清单模板验收（2026-12-03）

本轮只验收，不改功能。对照 `docs/product-spec.md` 阶段三第 2 项、第 1 轮实现说明，以及 `docs/verification-stage3-item2-round1.md`。基线提交 `e0a3ff6`。

## 复核了什么

- 模板定义（`src/inbox-templates.js`）：一条命名预设，包含分析范围（全部或某个目录）和筛选（新书签、未分类建议、死链待复查）。内置两项 `builtin-all`、`builtin-dead-links`，改名和删除都会抛出 `builtin`。自定义模板经 `normalizeReviewTemplate` 丢掉非法行，`listReviewTemplates` 在内置项之后最多保留 30 条。
- 应用模板只调用 `filterInboxItems` 决定待处理列表显示哪些行。`save` / `rename` / `delete` 只改内存列表，再经 `persistReviewTemplates` 写入 `chrome.storage.local` 的 `reviewTemplates`。
- `src/app.js` 接线：下拉切换只设置 `activeReviewTemplateId` 并 `renderInbox()`。保存、改名、删除的监听只读写上述存储键和重画列表。这几条路径没有 `chrome.bookmarks.move` / `remove` / `update` / `create`。书签写操作仍在原有的确认移动、撤销和批量整理函数里，模板流程不进入这些函数。
- 界面：内置项选中时改名和删除按钮为禁用。筛选勾选与所选模板同步，之后只重画待处理列表。

## 测试

- `npm test`：214 通过，0 失败，0 跳过。收尾时再跑一次，仍是 214 / 0 / 0。与第 1 轮汇报一致。
- `npm run test:browser`：5 通过，0 失败，0 跳过。收尾时再跑一次，仍是 5 / 0 / 0。与第 1 轮汇报一致。其中模板用例覆盖保存「Only new」、切回全部待处理、再应用、删除，并断言 `move` / `remove` / `update` / `create` 为 0。本轮没有改测试。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item2-r2/profile`（本轮新建，持久目录，不在 `/tmp`）。未打开 `~/.config/google-chrome`。Chrome 157.0.8103.38 headless，调试端口 9348。验证结束时该 Chrome 已退出，端口已关闭。
- 浏览器级调试协议 `Extensions.loadUnpacked` 加载本仓库，id `iidfnbnjjepjkgibooodknhgmomljlmg`，service worker 为 `src/background.js`。选项页标题 Bookmark Companion，页脚含 `v0.1.0`，控制台无异常。
- 与第 1 轮相同：headless 下没有可点击的书签权限框，因此没有写入真实 `chrome.bookmarks`，也没有读档案外的书签。页面内换成合成树：Gone page（`https://example.com/gone`，检查结果为未找到）、Fine page（有响应）、Fresh page（新书签）。域名只用 example.com。写接口被换成计数桩，调用即抛错。
- 结果：全部待处理列出 Gone page 与 Fresh page，不列出 Fine page。切到仅死链待复查后只剩 Gone page。保存「只看新书签」后只剩 Fresh page。切回全部再应用该模板，列表与筛选一致。改名为「只看新的」后下拉文案更新，筛选不变，提示为「已改名。」。删除后下拉框只剩两项内置模板，存储中的自定义列表为空。全程 `move` / `remove` / `update` / `create` 均为 0。合成树仍是 `dead` / `fine` / `fresh` 三条 example.com 链接，父目录未变。`errors` 为空。
- 内置模板：选中「全部待处理」时改名、删除按钮均为 `disabled`。普通点击不会进监听。验收脚本用 `force: true` 点了已禁用的改名按钮，约 200 毫秒后读到提示仍是「已改名。」。这句是上一步改自定义模板留下的：`toast` 四秒后才隐藏，而且改名成功会清空名称框；读提示时框里仍是「不许改」，下拉也仍是「全部待处理」「仅死链待复查」「只看新的」。随后删除自定义模板，下拉只剩两项内置名称。内置模板没有被改名或删除。真实用户点不到这个禁用按钮。监听里对内置项会先返回「内置模板不能改名或删除。」，这次没有单独等提示消失后再测这条文案。

## 隐私抽查

本轮没有新增功能代码。新增文件只有本验收记录。记录中的路径只有上面这条隔离档案，以及明确写明未使用的真实 Chrome 配置目录。没有真实姓名、非示例邮箱、公网 IP、密钥或真实书签标题与 URL。

## 验收结论

通过。模板是待处理清单的命名筛选预设；内置两项在界面上禁用改名和删除，数据上也没有被改掉；自定义模板可保存、应用、改名、删除，并受 30 条上限约束；切换不写书签。测试数字与第 1 轮一致。隔离合成树上保存、应用、改名、删除和确认前零写入均复核过。

## 缺口

无功能缺口。模板不导出、不导入，与第 1 轮范围一致，不计入本项缺口。

观察（不挡住本项）：强制点击已禁用的改名按钮后，提示仍显示上一步的「已改名。」，因为提示保留四秒且该点击没有换文案。内置名称未变。真实点击进不了这条路径。本轮不改功能。
