# Bookmark Companion 上架材料

对应版本 0.2.44，日期 2026-12-29。文案与 `manifest.json`、选项页实际行为一致。这是商店条目草稿，不是已经提交的记录。本轮没有登录商店，没有填写任何表单。

## 名称

- 英文名称：Bookmark Companion
- 中文名称：Bookmark Companion

商店名称沿用 manifest 的 `name`，中英文用同一个名字。界面里的中文副题是「书签，简单一点」，不放进名称。

## 简介

英文简介与 manifest 的 `description` 相同，90 个字符：

Understand and safely organize your Chrome bookmarks, and rediscover them while searching.

中文简介，33 个字：

看清并安全整理 Chrome 书签，搜索时重新找到已经收藏的页面。

## 详细描述

英文：

Bookmark Companion helps you find and tidy bookmarks already in Chrome. Search stays on this device and matches titles, addresses, folders, notes, summaries and tags. Type bm and a space in the address bar to search bookmarks. Alt+Shift+U opens the extension. On macOS the suggested shortcut is Control+Shift+U.

Suggestions say where a bookmark might fit. Nothing moves, and nothing is deleted, until you confirm that one action. Duplicate groups ask you to keep one first. Link check runs only after you start it and never deletes a bookmark. Optional AI and search-by-meaning stay off until you fill in your own address and confirm. The key stays in the open page and is not saved.

中文：

Bookmark Companion 用来查找和整理已经在 Chrome 里的书签。搜索留在这台电脑上，按标题、网址、目录、笔记、摘要和标签匹配。地址栏输入 bm 再加一个空格，可以直接搜书签。Alt+Shift+U 打开插件。macOS 上的建议键是 Control+Shift+U。

整理建议会写明可能放进哪个目录。不经你确认，不会移动，也不会删除。重复项要先选留下的一条。要删的笔记和标签会并到留下的那条上。搜索里一次移动或删除两条以上时，可以在操作记录里一起撤销。链接检查只有你动手才开始，也不会删除书签。再查某一条只打开这一条，并写明是打不开、等了太久，还是发生了跳转。AI 和按意思找默认关闭，要先填你自己的地址并确认。密钥只留在当前打开的页面，不会保存。

## 权限用途

按 `manifest.json` 的实际权限写。安装时只有 `storage` 和 `downloads`。其余都是可选权限。

| 权限 | 何时持有 | 用途 |
| --- | --- | --- |
| `storage` | 安装后就有 | 在本机保存摘要、检查结果、整理选择、目录规则、清单模板、模型地址与模型名、搜索页开关和操作记录。不保存 API Key。 |
| `downloads` | 安装后就有 | 导出后只在本机下载列表里查找刚才那个文件名，用来判断有没有保存。不读取别的下载。 |
| `bookmarks` | 可选。欢迎页或设置里点允许后才申请 | 读取标题、网址、目录和日期，才能搜索、给建议和导出。Chrome 把读取和修改放在同一项。扩展只在你确认某一条时才改书签，不自动删除。 |
| `scripting` | 可选。只在开启搜索页提醒并确认所选搜索引擎时，和书签权限一起申请 | 在所选搜索结果页标出本地已收藏的结果。关闭提醒时注销脚本。 |
| `https://*/*` 与 `http://*/*` | 可选。链接检查确认后，或批量分析勾选抓取网页正文并确认后才申请 | 对当前范围内的公开网址发不带 Cookie 的请求。不检查、不抓取时不申请。目标网站能看到你的 IP。 |
| 单个来源 | 可选。测试连接、AI 分析或语义索引确认后，申请你填写的那个来源 | 只向你填写的地址发请求。搜索页提醒另外只申请所选搜索引擎的来源。 |

## 隐私声明草案

全文仍在 `docs/privacy-policy.md`，日期 2026-12-29，对应 0.2.38。这次只把版本和日期对齐，没有改权限或数据范围。商店后台的政策网址要等公开页面备好再填。不要把仓库路径当成已经生效的链接。提交时还要用户自己准备开发者账号、登记费和身份材料。这一轮不登录、不代填、不代付。

要点：搜索、同域名建议、重复比对和空目录判断都在浏览器里完成。安装后不读取书签，允许后才申请。笔记、摘要、检查结果和操作记录写在扩展自己的本地存储，目前不加密。卸掉扩展会删掉这些，不删 Chrome 书签。AI 可选，密钥不落盘。链接检查和网页抓取会让目标网站看到 IP。搜索页提醒默认关闭。扩展没有开发者运营的后台，也不发送使用统计。

## 图标核对

`manifest.json` 的 `action.default_icon` 和 `icons` 都指向这四张，尺寸和文件一致：

| 文件 | 尺寸 | 角上像素 |
| --- | --- | --- |
| `icons/icon16.png` | 16×16 | 透明 |
| `icons/icon32.png` | 32×32 | 透明 |
| `icons/icon48.png` | 48×48 | 透明 |
| `icons/icon128.png` | 128×128 | 透明 |

四张都是深蓝圆角底、白色书页、一条红色书签。选项页侧栏的标志是绿色方块加白色星标，和这四张不是同一套。商店图标可以先用 `icons/icon128.png`。要和选项页一致，需要另做一版，本轮没有改图标。

## 截图清单

商店至少要 1 张 1280×800。下面 6 张都是 1280×1100 的 PNG，2026-12-26 按 0.2.21 的页面重拍。本机 Chrome 无头，页面由本机静态服务提供，书签接口换成合成数据。侧栏版本是 `v0.2.21`。目录只用 Shelf、Drawer。书签名只用 Kept page、Guide page、Aside page。域名只用 pair.example。页面错误 0。请求只打到本机静态页。设置页地址框里的 example 地址是页面自带的空占位，不是填进去的服务。欢迎页没有给书签权限，所以停在「先允许访问书签」，下面列不出书签。

| 文件 | 画面 |
| --- | --- |
| `docs/store-assets/00-welcome-zh.png` | 中文欢迎页，还没允许访问书签 |
| `docs/store-assets/01-library-zh.png` | 中文书签库，4 条合成书签 |
| `docs/store-assets/02-organize-zh.png` | 中文整理建议，确认后才移动 |
| `docs/store-assets/03-duplicates-zh.png` | 中文重复书签，先选留下的一条 |
| `docs/store-assets/04-settings-zh.png` | 中文设置与隐私，地址框是页面自带的空占位 |
| `docs/store-assets/05-library-en.png` | 英文 Library，同一批合成书签 |

本轮没有提交商店。
