# 版本对齐并发版（2027-01-02 P612）

只修版本与补一条断言，不改功能。没有打开用户真实 Chrome。没有读、也没有写真实书签。本轮未起测试页，未结束用户的浏览器进程。

## 已有覆盖

`tests/background.test.js` 只读 `manifest.json` 检查快捷键与权限形状，没有任何断言把 `manifest.json` 的版本和 `package.json` 对上。`scripts/package-release.sh` 只从 `manifest.json` 读版本命名 zip，并在包内 manifest 与文件名不一致时退出；它不读 `package.json`，所以 `package.json` 落后或超前都不会让发版脚本报错。

## 缺陷

P610 升版只改了 `package.json`（0.2.113 → 0.2.114），`manifest.json` 与 `package-lock.json` 仍停在 0.2.113。按现状打包，zip 会叫 `bookmark-companion-0.2.113.zip`，与已推送的 0.2.114 记录不一致，发版产物版本落后一档。

## 修复

- `manifest.json`、`package.json`、`package-lock.json` 一起升到 0.2.115。
- `tests/background.test.js` 新增一条断言：`manifest.version` 必须等于 `package.json` 的 `version`，以后只改一边会直接红。

## 结果

版本三处一致，均为 0.2.115。新增断言单跑 22/22 全绿。

## 测试

`npm test` 330 通过，0 失败。基线从 329 变为 330，只因为新增了这一条版本一致性断言，没有删除或跳过任何既有测试。

## 发版

`./scripts/package-release.sh` 产出 `bookmark-companion-0.2.115.zip`，31 个条目、306602 字节。包内 `manifest.json` 的 `version` 为 0.2.115，与仓库 `manifest.json` 逐字节相同（`cmp` 无差异）。zip 放在仓库外，不进仓库。

## 隐私

本轮没有真实书签读写，没有真实 hash，没有密钥。未授权、未抽 token、未改 config、未切模型、未 pkill chrome。新增内容隐私扫描 0。
