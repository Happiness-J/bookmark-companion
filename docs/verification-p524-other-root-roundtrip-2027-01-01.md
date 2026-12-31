# 其他书签根往返（2027-01-01 P524）

开工时 `HEAD` 与 `origin/main` 都是 `7d55426`，版本 0.2.88。没有打开用户真实 Chrome。没有读、也没有写真实书签。合成书签只用 Bar page、Other page。目录只用 Other shelf。域名只用 roots.example。页面错误 0。请求只打到本机页面。

## 实测

- 整库 HTML 写出 1 个目录、2 条书签。文件里有 Other shelf、Other page、Bar page，以及带查询串的网址。文件里没有 Other bookmarks，也没有 Bookmarks bar。
- 再导入这一份后，书签从 2 条变成 4 条。原来的 Other page 仍在 Other bookmarks / Other shelf。新的一份落在 Bookmarks bar / Other shelf。Bar page 仍有 2 条，都在 Bookmarks bar。
- 导入说明写成新增 2 条、现在一共 4 条、其中 2 个网址原来就有。原目录没有被挪走。

## 改了什么

- 没有改功能。这是导出时不写 Chrome 根目录的既有行为，再导入会把「其他书签」里的内容追加到书签栏。
- 版本仍是 0.2.88。

## 测试

- 往返 journey 单跑 1/1，再跑一次仍是 1/1。
- `npm test` 327 通过，0 失败。基线仍是 327，本轮没有新增单元测试。
