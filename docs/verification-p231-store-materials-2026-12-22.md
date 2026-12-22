# P231 商店材料核对（2026-12-22）

## 范围

对照已发布的 0.2.13 核对上架材料，只准备，不提交。没有登录商店，没有填表，没有付款。没有按下 Alt+Shift+B。没有打开用户真实 Chrome，也没有读写真实书签。

## 文案

`docs/store-listing.md`、`docs/privacy-policy.md`、`docs/manual-alt-shift-b.md` 的版本都是 0.2.13，日期 2026-12-22。名称与 manifest 的 `name` 相同。英文简介与 `description` 相同，90 个字符。中文简介 33 个字。详细描述中英文都写本机搜索、地址栏 `bm`、Alt+Shift+B、确认后才移动或删除、链接检查不删书签、AI 和按意思找默认关闭且密钥不保存。

权限表只列 manifest 里的项。安装时是 `storage` 和 `downloads`。可选是 `bookmarks`、`scripting`，以及 `https://*/*` 和 `http://*/*`。单个来源按用户填写的地址或所选搜索引擎申请，不在 manifest 里预列。

## 包

本地包 `bookmark-companion-0.2.13.zip` 245542 字节，30 个条目。包内版本 0.2.13。名称、简介、图标路径与 manifest 一致。包里只有 manifest、页面、`src` 和 `icons`。自托管清单版本和 zip 地址也是 0.2.13。

## 截图

原先 6 张侧栏是 `v0.2.10`，欢迎页是 1050×737。已按当前页面重拍，6 张都是 1280×1100。本机 Chrome 无头，本机静态页，书签接口换成合成数据。目录只用 Shelf、Drawer。书签名只用 Kept page、Guide page、Aside page。域名只用 pair.example。侧栏是 `v0.2.13`。页面错误 0。请求只打到本机页面。欢迎页没有给书签权限。设置页地址是页面自带的空占位。

## 测试

`npm test` 297/0。没有改产品代码。本轮材料与截图的隐私扫描无真命中。

## 只由用户做

开发者账号、登记费、身份材料、公开隐私政策网址，以及真正提交。Alt+Shift+B 仍只留清单，本轮没有按。

## 发版

不发版。版本仍是 0.2.13。
