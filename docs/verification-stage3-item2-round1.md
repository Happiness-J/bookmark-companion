# 阶段三第 2 项第 1 轮：处理清单模板（2026-12-03）

## 做了什么

- 待处理视图增加清单模板。模板是一条命名预设：分析范围（全部或某个目录）加上筛选（新书签、未分类建议、死链待复查）。
- 内置两项，不能改名或删除：全部待处理、仅死链待复查。用户可以保存当前筛选、应用、改名、删除。自定义模板存在 `chrome.storage.local` 的 `reviewTemplates`，最多 30 条。
- 应用模板只重画待处理列表。不移动、不删除、不修改、不新建书签。模板不导出、不导入。
- 中英文文案。用户指南「待处理」下补了「清单模板」一节。

## 测试

- `npm test`：214 通过，0 失败，0 跳过。新增 `tests/inbox-templates.test.js`（内置模板、死链筛选、按目录保存、改名删除、非法名称）。
- `npm run test:browser`：5 通过，0 失败。新增用例：保存「Only new」、切回全部待处理、再应用自定义模板、删除后下拉框不再出现；期间 `move` / `remove` / `update` / `create` 均为 0。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item2-r1/profile`。未使用 `~/.config/google-chrome`。调试端口 9338。验证结束时该 Chrome 已退出。
- 官方 Chrome 不接受 `--load-extension`。用调试协议 `Extensions.loadUnpacked` 加载本仓库，id `iidfnbnjjepjkgibooodknhgmomljlmg`，service worker 为 `src/background.js`。选项页可打开，控制台无异常。
- Headless 下 `chrome.permissions.request({permissions:['bookmarks']})` 没有可点击的权限框，`Browser.grantPermissions` 也不认识 `bookmarks`。因此没有写入真实 `chrome.bookmarks`。页面内换成合成树：Gone page（`https://example.com/gone`，检查结果为未找到）、Fine page（有响应）、Fresh page（新书签）。域名只用 example.com。
- 结果：全部待处理列出 Gone page 与 Fresh page，不列出 Fine page。切到仅死链待复查后只剩 Gone page。保存「只看新书签」后只剩 Fresh page。再切回全部、再应用该模板，列表与筛选一致。删除后下拉框只剩两项内置模板。合成树与操作前一致，`move` / `remove` / `update` / `create` 均为 0。

## 未做

模板不导出、不导入。未做自动归类，未做 MCP 或双向同步。
