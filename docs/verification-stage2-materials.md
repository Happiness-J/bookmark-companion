# 阶段二上架材料验证

日期：2026-12-09。分支：`feat/stage2-store-materials`。基线提交：`26649c6`（与当时的 `main` 相同）。未合并、未推送。

## 做了什么

1. 图标：保留上一轮已生成的 `icons/icon16.png`、`icons/icon32.png`、`icons/icon48.png`、`icons/icon128.png`。没有打开、读取或查看 PNG 像素。`file` 报告为 8-bit RGBA、非交错 PNG，尺寸分别是 16×16、32×32、48×48、128×128；字节数分别是 126、180、225、567。`manifest.json` 的 `icons` 与 `action.default_icon` 指向这四个文件。`scripts/package-release.sh` 把 `icons/` 打进发布 zip。没有更换素材，本轮也没有图标绘制脚本留在仓库里。
2. 隐私政策：新增 `docs/privacy-policy.md`，中英各一份。写明本地优先、默认不上传、书签与扩展数据留在本机且扩展存储未加密、AI 可选且 Key 不落盘、链接检查和网页抓取会让目标网站看到 IP、搜索页提醒默认关闭、卸载删除扩展数据但不删 Chrome 书签。
3. 上架材料：新增 `docs/store-listing.md`，中英双语。包含商店名称、与 manifest 相同的英文短说明、中文短说明、单一用途，以及 `storage`、可选 `bookmarks`、可选 `scripting`、可选 `http://*/*` 与 `https://*/*`、按需的单个来源主机权限。每项写了何时申请、为什么需要、不用时不持有。
4. README 与界面中英核对：见下一节。
5. 商店截图：没有截。`docs/store-assets/` 为空。原因写在 `docs/store-listing.md`：Chrome 157.0.8103.38 拒绝命令行加载未打包扩展，隔离档案加合成书签 API 打开的是仓库页面，不是已安装扩展的选项页，不能当商店截图。没有使用真实书签或真实档案。

## README 与界面文案

`src/app.js` 的 `strings.en` 与 `strings.zh` 都是 247 个键，没有只存在于一边的键，也没有空值。`index.html` 里带 `data-i18n` 的默认英文与 `strings.en` 逐条相同，核对结果是 0 处不一致。

上一轮工作区已把空文件夹按钮从旧说法改到当前界面：中文是「不再提示」「其实有内容」，英文是 “Hide this” 和 “Not empty”。README 与用户指南原先只写了中文按钮名。本轮补上英文按钮名：

- `README.md` 使用一节的空文件夹条目。
- `docs/user-guide.md` 整理建议一节的按钮说明。

除此之外，本轮没有再改界面字符串。中文文档用「文件夹」，部分旧句仍用「目录」，指的是同一类 Chrome 书签文件夹，没有改这些旧句。

## 与代码一致的权限口径

本分支还没有合入 `fix/link-check-host-permission`（`e184790`）。当前 `src/app.js` 仍是：链接检查先 `confirm`，确认后才 `chrome.permissions.request({ origins:['http://*/*','https://*/*'] })`。上架材料和隐私政策按这个现状写，不把未合并修复写成已经上线的行为。

## 测试

- `npm test`：233 通过，0 失败。与基线相同，没有新增测试。
- `npm run test:browser`：8 通过，0 失败。任务简报里“主干合入后 browser 测试从 8 涨到 9”尚未发生在本分支：`e184790` 不是 `HEAD` 的祖先，那次新增的浏览器测试还在 `fix/link-check-host-permission`。本分支实测基线就是 8，本轮没有减少。

本轮改的是文档、图标引用和打包清单，没有改测试断言，所以没有为文案单独加测试。

## 隐私自查

本轮新增和改动的文件：`docs/privacy-policy.md`、`docs/store-listing.md`、`docs/verification-stage2-materials.md`、`README.md`、`docs/user-guide.md`、`manifest.json`、`scripts/package-release.sh`、`index.html`、`src/app.js`，以及四个图标文件名。

- 没有真实书签标题、网址或目录。
- 没有个人信息、邮箱、令牌或 API Key。`index.html` 只有密钥输入框，`type="password"`。
- 没有本机绝对路径。既有验收文档里的测试档案路径是以前的记录，本轮没有新增。
- 没有 IP 地址。文档只说明链接检查会让对方网站看到用户 IP，没有写下任何地址。
- 图标只核对了文件名、字节数和 `file` 输出的尺寸，没有把图片读进上下文。

## 红线

没有打开真实 Chrome 档案，没有读取或改写真实书签，没有移动或删除书签，没有把 Key 写入仓库或扩展存储。
