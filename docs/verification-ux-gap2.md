# UX 缺口第 2 项：链接检查结束行计数（2026-12-09）

只修验收遗留的第 2 项：结束行把已跳过的条目也算进「看过」。未改移动、删除、清单 `update_url`，也没有读写真实书签。

## 计数口径

改前（`checkLinks` 里的 `done` / `skipped` / `failed`）：

- `done`（结束行的「看过」）在 `checkLink` 返回之后加一，`reason === 'aborted'` 才中断。不支持或本地地址返回的 `skipped` 也算进「看过」。
- `skipped` 只计现场核对抛出 `LIVE_NO_CHECK` 的条目（设了不检查）。
- `failed` 只计现场核对的其他失败（书签变了、读不到）。
- 进行中的进度行有两套数字：核对失败时写 `done + skipped + failed`，检查返回后只写 `done`。跳过的条目会在两个数字里各出现一次。

改后三个数字互不重叠，加起来等于这次处理过的条数。中途停下时，还没轮到的不计入任何一个数字。

- **看过**：真正发出检查并拿到结果。包括网站有回应、打不开、待复查，以及连上了但结果不确定。
- **跳过**：没有发出检查。不支持或本地地址，以及设了不检查（`LIVE_NO_CHECK`）。
- **没能检查**：这次连结果都没有。书签在检查前变了，或现场读不到（`LIVE_NO_CHECK` 以外的现场核对失败）。

进行中的进度行改成同一套三个数字，不再把跳过或没能检查的条数加进「看过」。

## 改动文件

- `src/link-health.js`：抽出 `emptyHealthCounts`、`tallyHealthCheck`、`healthCheckOutcome`。
- `src/app.js`：检查循环改用这三个函数，中英文进度行和结束行共用同一口径。
- `tests/link-health.test.js`：一次检查里同时有已检查、已跳过、没能检查，断言三个数字不重叠。
- `docs/user-guide.md`：结束行那一句改成上面的口径。

## 测试

- `npm test`：233 通过，0 失败，0 跳过（基线 232，只多 1）。
- `npm run test:browser`：8 通过，0 失败，0 跳过（基线 8，没有减少）。

## 隔离复验

- 档案：`/home/kam/chrome-plugin-test/ux-gap2/profile`（本轮新建，持久目录，不在 `/tmp`）。没有读取或写入 `~/.config/google-chrome`。
- 官方 Chrome 157 仍拒绝命令行加载未打包扩展，所以页面跑在该档案里，书签 API 换成合成树。合成书签只有 `https://example.com/`、`https://example.com/#section`、`http://127.0.0.1/local`、`chrome://settings/`。
- 页面不在扩展地址时，`checkLink` 会在发请求前跳过。复验改为：先用同一套 `getCheckUrl` 判断，本地地址和 `chrome://` 得到空地址、不发请求；对 example 只发 HEAD（浏览器上下文，不跟随跳转），两次都是 200。再把结果交给同一套 `tallyHealthCheck` / `healthCheckOutcome`，写进页面的 `#check-progress`。
- 页面上看到的结束行原文：`检查结束。看过 2 条，跳过 2 条，没能检查 0 条。没有删除书签。`
- 看过的 2 条是两个 example 地址；`127.0.0.1` 和 `chrome://settings/` 只算跳过。`move` / `remove` / `update` / `create` 均为 0。控制台无脚本异常。没有向 example 以外的地址发请求。

## 提交

- 分支：`fix/ux-gap2-health-finish-count`（从 `main` `4b00984` 拉出）。只提交到本地，不推送、不合并。
- 提交 hash：`c5cdf62a7a7258ce3c7ce61f246f4a62383e5a74`（本记录补上 hash 的后续提交在同一分支，不推送）。
