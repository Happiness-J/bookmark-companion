# 阶段三第 1 项第 1 轮：空目录建议（2026-12-01）

## 做了什么

- 新增 `findEmptyFolders`：没有书签、也没有非空子目录的文件夹才算空目录。只含空子目录的文件夹本身也算空。Chrome 根目录（0/1/2/3）和受管理策略锁定的目录不进入建议。函数不改书签树。
- 整理建议和链接检查都会列出这些建议。每条可以点「确认建议」或「忽略」。选择只写在插件本地的 `emptyFolderActions`，用来下次不再显示。不删除、不移动、不改名。
- 刷新按钮现在会重新读取书签。界面文案为中文（英文界面同步）。用户指南补了一节说明。

## 测试

- `npm test`：208 通过，0 失败，0 跳过。
- `npm run test:browser`：4 通过，0 失败。新增用例覆盖空目录出现、非空目录不出现、忽略后书签树不变。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item1-r1/profile2`。未使用 `~/.config/google-chrome`。
- Chrome 157.0.8103.38 headless，调试端口 9345。`Extensions.loadUnpacked` 加载复制到档案旁的扩展目录，id `iidfnbnjjepjkgibooodknhgmomljlmg`。service worker 为 `src/background.js`。选项页标题 Bookmark Companion，页脚 `v0.1.0 · Prototype`，中文导航正常，控制台无异常。
- 官方 Chrome 拒绝 `--load-extension`，headless 里点击「允许访问书签」返回「无法申请权限」（需要用户手势且权限弹窗无法出现）。因此本轮用页面内的合成书签树代替真实 `chrome.bookmarks` 写入：Reading 含一条 `https://example.com/docs`，Old notes 为空，Archive 只含空目录 2020。
- 结果：整理建议与链接检查都列出 Old notes、2020、Archive，不列出 Reading。点「确认建议」后提示「已记录。书签没有任何改动。」，Old notes 从列表消失，本地记录为 confirmed。合成树与确认前逐字相同，`move`/`remove`/`update`/`create` 均未被调用。
- 档案里预置的 Bookmarks 文件只有合成目录名和 example.com，没有真实书签。验证用的 Chrome 在记录写完后退出。

## 未做

本轮不自动删除空目录。验收留到下一轮。
