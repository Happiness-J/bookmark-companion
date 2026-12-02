# 阶段三第 3 项第 1 轮：本地模型预设

日期：2026-12-03。实现轮。基线 `e293e3d`。只做本地模型预设，不做第 4 项，也不做模型连通性检测。

## 做了什么

- 新增 `src/local-model-presets.js`。内置 6 条预设：Ollama `http://localhost:11434/v1` 与 LM Studio `http://localhost:1234/v1`，模型名只有 llama3.1、qwen2.5、mistral。
- 应用预设只返回地址、模型名和空密钥，供设置页填进表单。不发请求，不写书签，也不把填写结果自动存成当前 AI 设置。
- 自定义预设可保存、改名、删除，存在 `chrome.storage.local` 的 `localModelPresets`。不含密钥。内置预设改名或删除会拒绝；界面上这两颗按钮在选中内置项时禁用。非法地址（非 http/https、带账号密码）丢弃。自定义最多 30 条。
- 设置页 AI 卡片增加预设下拉、名称和使用 / 保存 / 改名 / 删除。中英文文案。`docs/user-guide.md` 增加「本地模型预设」一节。

## 测试

- `npm test`：219 通过，0 失败，0 跳过。其中新增 5 个预设用例。
- `npm run test:browser`：6 通过，0 失败，0 跳过。新增用例覆盖：选用 Ollama qwen2.5 后地址、模型名正确且密钥被清空；保存自定义预设后再应用；改名；删除后下拉不再出现该项；`move` / `remove` / `update` / `create` 为 0；没有发出请求。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item3-r1/profile`（持久目录，不在 `/tmp`）。未打开真实 Chrome 配置目录。Chrome 157.0.8103.38 headless，调试端口 9356。验证结束时该 Chrome 已退出，端口已关闭。
- 浏览器级调试协议 `Extensions.loadUnpacked` 加载本仓库，id `iidfnbnjjepjkgibooodknhgmomljlmg`。选项页标题 Bookmark Companion，页脚含 `v0.1.0`。
- headless 下没有可点击的书签权限框，因此没有写入真实 `chrome.bookmarks`。页面内换成合成树：Example page，`https://example.com/docs`，目录 Example folder。写接口是计数桩，调用即抛错。
- 结果：选用 LM Studio · mistral 后，地址为 `http://localhost:1234/v1`，模型名为 mistral，密钥为空；改名和删除按钮为禁用。保存「Desk」（`http://127.0.0.1:11434/v1`，qwen2.5）后，改掉表单再应用，三项恢复为该预设且密钥再次清空。改名为「Desk renamed」后下拉更新。删除后下拉只剩 6 条内置预设，存储中的自定义列表为空。`move` / `remove` / `update` / `create` 均为 0。合成书签仍是 example.com 那一条。`fetch` 与页面请求均为空。控制台无异常。

## 隐私抽查

本轮新增代码和文档只含公开的 localhost / 127.0.0.1 默认地址、example 域名和通用模型名。没有真实姓名、非示例邮箱、公网 IP、密钥或真实书签标题与 URL。验收记录里的路径只有上面这条隔离档案。

## 未做

- 不检测本机 Ollama / LM Studio 是否在运行，也不自动保存填入后的 endpoint 与模型名。保存设置仍走原有配置档按钮。
- 第 4 项未做。
