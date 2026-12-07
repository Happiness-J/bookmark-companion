# UX 第 3 轮验收（2026-12-08，只验不改）

对照 `docs/verification-ux-round3.md` 与任务声称，复核提交 `c7dbb03`（相对基线 `d25eb68`）。本轮没有改功能代码。Codex（Carizon）配额已耗尽（429），验收由 muse1 直接用 shell 命令完成，没有启动 `codex exec`。

## 测试数字

- `npm test`：232 通过，0 失败，0 跳过。与实现轮汇报一致（基线 231，只多 1 条中英文与 HTML 文案一致的回归）。
- `npm run test:browser`：8 通过，0 失败，0 跳过。与实现轮汇报一致（基线 7，只多 1 条重复原因、检查结果与能否撤销的回归）。

## 逐项

1. 链接检查文案。通过。英文 “Checking contacts…” 已不在代码与 HTML 里（全仓只剩旧文档里的引用）。`healthPrivacyText` 中英文与 HTML 静态稿是同一句：每条链接只打开一次、不带 Cookie、网站能看到 IP、问号后面的内容不带上、要登录/被拦住/跳转时标成待复查、不会删除书签。检查前确认框中英文都只有三句（问句 + 打开一次 + 不会删除书签）。检查结果分成可达、打不开、待复查、已跳过，每一行都写明原因，并写明这只是提示、书签还在。结束行写看过几条、跳过几条、没能检查几条，并再次写明没有删除书签。空目录建议已从链接检查页移除（`renderHealth` 不再调用 `renderEmptyFolders`；隔离实测链接检查面板里没有 Empty shelf）。注：英文隐私句写 “can look uncertain”，中文写“结果会标成待复查”——意思一致，这类状态在界面上的标签就是“待复查 / Check again yourself”，不算缺口。

2. 重复项。通过。组头写明条数与类别（“Exact duplicate · 2” / “Possible duplicate · 3”，中文「完全重复 · 2」「可能重复 · 3」），原因句写明网址完全一样、或去掉追踪参数后一样，并写明留哪一条由用户决定、这里不会删除也不会合并。空状态中文是「这个范围里没有重复书签。」英文是 “No duplicates in this folder.”。隔离实测中英文都出现了这两组与空状态。

3. 操作记录。通过。每一行写移动了哪一条、从哪到哪、什么时候，以及能不能撤销（可以撤销 / 已经撤销 / 结果还要对一下）。记录只供查看，不会自己改书签。空状态中文是「还没有确认过的操作。」英文是 “Nothing confirmed yet. Moves you confirm will show up here.”。隔离实测三条合成记录把三种撤销状态都走了一遍。

4. 用户指南。通过。重复书签、链接检查、操作记录、空目录四段都已按实现改过，与界面一致。缺口见结论：指南“看懂检查结果”写“结果分成一眼能分清的三类”，下面却列出四项（可达、打不开、待复查、已跳过）。

5. 未动区域。通过。`README.md` 与 `manifest.json`（含 `update_url`）无 diff；字符串表只变了 14 个键，全是 `health*` / `duplicates*` / `activity*` / `checkLinks` / `checked` / `checking` / `confirmHealth`，整理建议与设置相关键无改动；`index.html` 的 diff 只有一个 hunk，只改了重复项、链接检查、操作记录三处标题区与检查按钮；`renderEmptyFolders` 仍只在整理建议里调用；没有新增 `bookmarks.remove` / `update` / `create` 调用（全仓只有三处 `move`：确认移动、撤销移动、批量移动）；API key 只读输入框的当前值，`profiles` 保存不含 key 字段，`storage.local.set` 调用里没有 key；`localStorage` 全程未使用（隔离实测 `localStorageKeys` 为空）。

6. 翻译键。通过。`en` / `zh` 各 247 键，无缺对。`index.html` 的 129 个 `data-i18n` 与 1 个 `data-placeholder` 全部有文案。`t('…')` 静态键 87 个全部有文案；动态 `t(state)` 已随旧 `statusNames` 删除而消失。HTML 静态稿与 `strings.en` 逐键核对一致（回归测试覆盖 `healthPrivacyText`、`healthSubtitle`、`duplicatesText`、`activitySubtitle`）。隔离实测中英文界面没有露出键名。

## 隔离档案

- 路径：`/home/kam/chrome-plugin-test/ux-r3-r2/profile`（本轮新建，持久目录，不在 `/tmp`）。Chrome 157.0.8103.38。
- 官方 Chrome 157 仍拒绝命令行加载未打包扩展。实测沿用实现轮做法：同一持久档案打开本仓库页面，书签 API 换成合成树。合成数据只有 `https://example.com/docs`、`https://example.com/docs`（另一条同址）、`https://example.com/docs?utm_source=test`、`https://example.com/guide`、`https://example.com/tutorial`，外加空目录 Empty shelf。没有读取或写入 `~/.config/google-chrome`，也没有读取真实书签。
- 重复项：英文走查 “Exact duplicate · 2” 与 “Possible duplicate · 3”；中文走查「完全重复 · 2」「可能重复 · 3」，原因句与不删不合并都出现；无重复的走查显示 “No duplicates in this folder.”。
- 链接检查：预置四条检查结果（可达 200 / 打不开 404 / 待复查-登录 / 已跳过）都按新文案显示，每行有原因。点检查后确认框是三句话；结束行英文是 “Check finished. Looked at 5, skipped 0, could not check 0. No bookmarks were deleted.”，中文是「检查结束。看过 5 条，跳过 0 条，没能检查 0 条。没有删除书签。」。检查后五条都标成已跳过（页面跑在普通地址而不是扩展地址，`checkLink` 直接返回 skipped，没有向网站发请求）。空目录 Empty shelf 不在链接检查页，仍在整理建议里。
- 操作记录：三条合成记录分别显示可以撤销 / 已经撤销 / 结果还要对一下；没有点撤销，所以没有移动。无记录的走查显示 “Nothing confirmed yet. Moves you confirm will show up here.”。
- 设置页测试连接在没有密钥时中英文都只显示提示，没有发出请求。
- `move` / `remove` / `update` / `create` 均为 0（英文、中文、空状态三轮走查）。除本机页面外没有请求；页面没有向 example.com 发请求，另外用 curl 单独发了一次 HEAD `https://example.com/`，返回 200，没有打开别的网站。控制台没有脚本异常，唯一的 error 是 Chrome 请求 `/favicon.ico` 得到 404。本地存储只有 `language`、`checks`、`history`，没有密钥；`localStorage` 为空。

## 隐私抽查

- 全仓扫描（`privacy-scan.sh`，76 个已跟踪文件）：真实姓名、非示例邮箱、公网 IP、真实密钥、真实书签标题与 URL 为 0。命中的是测试里的 example 邮箱（`user:pass@example.com` 一类）、回环/私网/链路本地地址、文档里的令牌模式名（`ghp_`、`github_pat_`、`sk-2`），以及旧验收文档里的测试档案路径。
- 只看本轮 diff（`d25eb68..c7dbb03`，418 行）：邮箱、令牌样式、公网 IP 均为 0；“真实路径” 2 处都在 `docs/verification-ux-round3.md` 里，是实现轮的测试档案路径与“没有读取或写入 `~/.config/google-chrome`”的说明；URL 只有 example.com 与 127.0.0.1。
- 本轮实测地址只有 example 域名和 `127.0.0.1`。

## 结论

附条件通过。

声称的链接检查文案、重复项原因、操作记录三态、用户指南与测试数字都落地。整理建议、设置页、README、manifest 没有被改。隔离档案下书签写接口没有被调用，无 Key 不发请求。

留给以后、本轮不修：

1. 用户指南“看懂检查结果”写“结果分成一眼能分清的三类”，下面却列出四项（可达、打不开、待复查、已跳过）。应改成“四类”（或改写句式）。这是本轮改指南时引入的文字不一致。
2. 结束行计数：`checkLink` 返回 skipped 的行也被算进“看过”（`done++`）。只在出现“已跳过”行时才看得出；旧逻辑，第三轮只改了文案，是否改计数留给以后决定。
3. 官方 Chrome 157 不能用命令行加载未打包扩展。隔离实测是持久档案加合成书签 API，不是已安装扩展的选项页（与第 2 轮相同）。
