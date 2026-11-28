# 阶段二收尾核验（2026-11-29）

只核验，未改产品代码。仓库 HEAD `ef7a1cc`，工作树在核验前干净。未立项阶段三。

## 测试

- `npm test`：207 通过、0 失败、0 跳过（约 1.5s）。
- `npm run test:browser`：3 通过、0 失败、0 跳过（约 6.4s）。

## GitHub Pages `updates.xml`

- `curl -D` `https://happiness-j.github.io/bookmark-companion/updates.xml`
- HTTP 200，`content-type: application/xml`，331 字节。
- 与仓库 `docs/updates.xml` 逐字节一致（`cmp` 无差异）。
- sha256：`1a5f5b3205a098500c87776b64bc30971e47caddee9e23f82d30907f4b05de32`

## Release zip

- URL：`https://github.com/Happiness-J/bookmark-companion/releases/download/v0.1.0/bookmark-companion-0.1.0.zip`
- HTTP 302 后 200，83955 字节。
- sha256：`e7f1193110aaed5785b535cd1f5ebeea36b705e685f42278a0390bb62057aed5`（与发布记录一致）。
- 解压 21 项：`manifest.json`、`index.html`、`src/` 及 18 个源文件。

## 隔离加载

- 解压目录：`/home/kam/chrome-plugin-test/unpacked-verify-20261129/`
- 新建档案：`/home/kam/chrome-plugin-test/profile-verify-20261129/`（未使用 `~/.config/google-chrome`）。
- Chrome 157.0.8103.38 headless，调试端口 9344。`Extensions.loadUnpacked` 返回 id `iidfnbnjjepjkgibooodknhgmomljlmg`。
- service worker：`chrome-extension://iidfnbnjjepjkgibooodknhgmomljlmg/src/background.js`。
- 选项页标题 Bookmark Companion，页脚 `v0.1.0 · Prototype`，`document.readyState` 为 complete。Runtime / console / Log 事件 0。
- 未授予书签权限。隔离档案无 `Default/Bookmarks`。未写入任何书签。
- 验证后该 Chrome 已退出（匹配 `profile-verify-20261129` 的进程为 0）。
- 真实书签文件仍为 2026-11-26 22:05:29、362441 字节，本轮未打开。

## 差异与缺陷

无。未改 `README.md`、`manifest.json`、`src/`。
