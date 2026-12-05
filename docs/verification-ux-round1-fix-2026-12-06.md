# UX 第 1 轮验收缺口修复（2026-12-06）

只修第 2 轮验收（`029d6d8`）记下的两项文案缺口。阶段三没有重做。链接检查英文说明和中文 HTML 稿不一致仍留给 UX 第 3 轮，本轮没有动。

## 修了什么

- 补上界面会显示成键名的文案：`saveRule`（保存规则 / Save rule）、`profileSelect`（已保存的地址和模型 / Saved address and model）。全仓 `data-i18n` 再对过一遍，`folder` 同样没有文案，一并补上（文件夹 / Folder）。`testProvider`、`pauseIndex`、`librarySemantic` 原先已有中英文，本轮核对后没有改词。
- 批量按钮按中文意思对齐：中文仍是「预览所选移动」，英文从 “Move selected” 改为 “Preview selected moves”。HTML 静态稿同步为同一句。
- 切语言时，文件夹下拉还没有选项、已保存配置还不是列表，会在整理建议和设置页抛异常。各加了一处空值判断，避免控制台报错。没有改移动、删除或请求逻辑。

## 测试数字

- `npm test`：230 通过，0 失败，0 跳过。比第 1、2 轮的 227 多 3 条，都是本轮文案回归（缺翻译的键不再显示键名、批量按钮中英文都是预览）。
- `npm run test:browser`：7 通过，0 失败，0 跳过。与第 1、2 轮一致。

## 隔离档案

- 路径：`/home/kam/chrome-plugin-test/ux-r1-r3/profile`（本轮新建，持久目录，不在 `/tmp`）。没有读取或写入真实 Chrome 配置目录。
- 合成书签只有 `https://docs.example/` 的 Docs、Guide、Tutorial，外加空文件夹 Empty box。页面上的 `fetch` 被换成直接失败；非本机地址的请求会被拦截。
- 中文：测试连接、保存规则、暂停索引、已保存的地址和模型、AI 语义搜索、文件夹都是文案，不是键名。批量按钮是「预览所选移动」。
- 英文：Test connection、Save rule、Pause index、Saved address and model、AI semantic search、Folder。批量按钮是 “Preview selected moves”。
- 两种语言走完整理建议和设置页后，`move` / `remove` / `update` / `create` 都是 0。`fetch` 调用次数是 0，没有向本机静态页以外的地址发请求。控制台 error 为 0，页面异常为 0。

## 剩余缺口

- 本轮两项缺口已修完。
- 第 2 轮缺口 3 未修：链接检查英文 “Checking contacts…” 不通顺，且中文 HTML 稿和脚本不一致。留给 UX 第 3 轮。
