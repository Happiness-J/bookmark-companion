# 阶段三第 3 项第 2 轮：本地模型预设验收（2026-12-03）

本轮只验收，不改功能。对照 `docs/product-spec.md` 阶段三第 3 项、本轮简报，以及 `docs/verification-stage3-item3-round1.md`。基线提交 `31346fc`。

## 复核了什么

- 预设定义（`src/local-model-presets.js`）：内置 6 条。Ollama `http://localhost:11434/v1` 与 LM Studio `http://localhost:1234/v1`，模型名只有 llama3.1、qwen2.5、mistral。
- `applyLocalModelPreset` 只返回 `{ endpoint, model, apiKey: '' }`。不发请求，不写存储，不改书签。
- 自定义预设经 `saveLocalModelPreset` / `renameLocalModelPreset` / `deleteLocalModelPreset` 处理。内置项改名或删除抛出 `builtin`。非法地址（非 http/https、带账号密码）丢弃。自定义最多 30 条：列表截断与保存结果 `slice(0, 30)` 都在。同名保存会替换旧的那条。存储对象不含密钥字段。
- `src/app.js` 接线：使用预设只调用 `fillLocalPreset`，把地址、模型名写入输入框并清空密钥，然后提示「没有发送任何请求」。保存、改名、删除只读写 `chrome.storage.local` 的 `localModelPresets`。这几条路径没有 `fetch`，也没有 `chrome.bookmarks.move` / `remove` / `update` / `create`，也不调用 `validateProvider` 或 `authorizeProvider`。当前 AI 配置仍由原有的保存配置按钮写入 `profiles`。选中内置项或未选择时，改名和删除按钮为禁用。
- 没有模型连通性自动检测。设置页原有的「测试连接」按钮不在本项路径上，本轮没有点它。

## 测试

- `npm test`：219 通过，0 失败，0 跳过。与第 1 轮汇报一致。其中预设用例 5 个。
- `npm run test:browser`：6 通过，0 失败，0 跳过。与第 1 轮汇报一致。预设用例覆盖选用 Ollama qwen2.5、密钥清空、保存「Desk」、再应用、改名、删除后下拉回到 7 项（空白加 6 条内置），并断言 `move` / `remove` / `update` / `create` 为 0、请求数为 0。本轮没有改测试。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item3-r2/profile`（本轮新建，持久目录，不在 `/tmp`）。未打开 `~/.config/google-chrome`。进程的 `--user-data-dir` 只指向该档案。Chrome 157.0.8103.38 headless，调试端口 9357。验证结束时该 Chrome 已退出，端口已关闭。
- 浏览器级调试协议 `Extensions.loadUnpacked` 加载本仓库，id `iidfnbnjjepjkgibooodknhgmomljlmg`，service worker 为 `src/background.js`。选项页标题 Bookmark Companion，页脚含 `v0.1.0`，控制台无异常。
- headless 下没有可点击的书签权限框。`chrome.permissions.contains({permissions:['bookmarks']})` 为 false，因此没有读真实 `chrome.bookmarks`。页面内换成合成树：Example page，`https://example.com/docs`，目录 Example folder。写接口是计数桩，调用即抛错。为让设置页可操作，把 `permissions.request` 换成返回 true 的桩；书签接口仍是这条合成树。
- 结果：选用 LM Studio · mistral 后，地址为 `http://localhost:1234/v1`，模型名为 mistral，密钥从已填的会话值变为空；改名和删除按钮为禁用。提示为「已填入地址和模型，并清空密钥。若要保留，请再点保存。没有发送任何请求。」保存「Desk」（`http://127.0.0.1:11434/v1`，qwen2.5）后，存储只有这一条自定义预设，没有密钥字段，当时输入框里的密钥字符串也没有进入存储。改掉表单再应用，地址和模型恢复，密钥再次清空。改名为「Desk renamed」后下拉与存储同步。选中 Ollama · llama3.1 时改名、删除仍为禁用。删除自定义预设后下拉只剩空白项加 6 条内置预设，存储中的自定义列表为空。全程 `move` / `remove` / `update` / `create` 均为 0。合成树仍是 example.com 那一条。`performance` 资源列表与页面网络请求均为空。控制台无异常。

## 隐私抽查

对 `31346fc` 新增或改动的文件（`src/local-model-presets.js`、`src/app.js`、`src/style.css`、`index.html`、`package.json`、`tests/local-model-presets.test.js`、`tests/browser.test.cjs`、`docs/user-guide.md`、`docs/verification-stage3-item3-round1.md`）检索个人主目录路径、非示例邮箱、公网 IP、密钥样式。0 命中。内容只有 localhost / 127.0.0.1、example 域名和通用模型名。本验收记录里的路径只有上面这条隔离档案，以及明确写明未使用的真实 Chrome 配置目录。

## 验收结论

通过。内置 6 条本地模型预设点一下只填地址和模型名并清空密钥，要用户自己再保存才写入当前配置；自定义预设可命名保存、应用、改名、删除，存在 `chrome.storage.local`，上限 30，不含密钥；内置项不能改名或删除。确认前不改书签，应用预设不发请求。测试数字与第 1 轮一致。

## 缺口

无功能缺口。不检测本机 Ollama / LM Studio 是否在运行，与第 1 轮范围一致，不计入本项缺口。
