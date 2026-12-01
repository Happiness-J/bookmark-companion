# 阶段三第 1 项第 2 轮：空目录建议验收（2026-12-01）

本轮只验收，不改功能。对照 `docs/product-spec.md` 阶段三第 1 项、`docs/reference-comparison.md`（空目录清理只作为建议）和 `docs/verification-stage3-item1-round1.md`。基线提交 `0c8d647`。

## 复核了什么

- `findEmptyFolders`（`src/core.js`）：没有书签、也没有非空子目录才算空；只含空子目录的文件夹本身也算空。Chrome 根目录 `0/1/2/3` 和 `unmodifiable === 'managed'` 的目录不进入建议。函数只读，不改树。
- 确认和忽略（`recordEmptyFolderAction`）只写插件本地的 `emptyFolderActions`，然后刷新列表。没有调用删除、移动、改名或新建。
- 整理建议和链接检查都会列出这些建议。已记录过的目录下次不再显示。

## 测试

- `npm test`：208 通过，0 失败，0 跳过。
- `npm run test:browser`：4 通过，0 失败。空目录用例仍覆盖：空目录出现、非空目录不出现、忽略后书签树不变。

## 隔离档案

- 档案：`/home/kam/chrome-plugin-test/stage3-item1-r2/profile`。未使用 `~/.config/google-chrome`。验证结束时该 Chrome 已退出。
- Chrome 157.0.8103.38 headless，调试端口 9346。`Extensions.loadUnpacked` 加载复制到档案旁的扩展，id `iidfnbnjjepjkgibooodknhgmomljlmg`。service worker 为 `src/background.js`。选项页标题 Bookmark Companion，页脚含 `v0.1.0`，中文导航正常。
- 档案里的 Bookmarks 只有合成数据：Reading / Docs → `https://example.com/docs`，Old notes 为空，Archive 只含空目录 2020。共 1 条 URL，没有真实书签。
- 扩展页内用同一套合成树调用 `findEmptyFolders`：建议只有 Old notes、2020、Archive。Reading、Policy lock（managed）、书签栏、其他书签、移动设备书签都不在列。调用前后树逐字相同。确认记录写入 `emptyFolderActions.empty.action = confirmed`。
- 同一套合成树在页面里点「确认建议」：整理建议列出 Old notes、2020、Archive，不列出 Reading、Policy lock 和三个根目录。确认后提示「已记录。书签没有任何改动。」，Old notes 从列表消失，树与确认前逐字相同。`move` / `remove` / `update` / `create` 调用次数都是 0。链接检查仍列出 2020 和 Archive，不列出 Reading 和 Policy lock。控制台无异常。
- 未授权时整理建议文案在，列表为「当前范围没有空目录建议。」，因为真实 `chrome.bookmarks` 尚未授权，不会去读档案里的合成文件。这和下面的权限缺口是同一件事。

## 真实权限路径缺口

仍待人工授权，本轮不算通过。headless 下 `chrome.permissions.request({permissions:['bookmarks']})` 返回「This function must be called during a user gesture」。第 1 轮已试过 CDP 点击、真实鼠标和改 Preferences，本轮没有再试这三条。需要有人在可见窗口里点一次「允许访问书签」，再核对扩展读到的真实空目录建议。白天不碰真实书签，这次补验也不应使用真实档案。

## 真实书签零接触

- 未打开 `~/.config/google-chrome`。隔离进程的 `--user-data-dir` 只指向上面的测试档案。
- 只读比对 `chrome-plugin-backups/20261130-0008/Bookmarks` 与当前真实书签文件：两边都是 441 条，名称和 URL 逐条一致（顺序也一致）。HTML 导出同样是 441 条链接。比对没有改任何一边。

## 验收结论

附条件通过。空目录判定、只写本地、确认前书签零改动，在测试和隔离合成树上成立。真实书签权限弹窗仍要人工点一次，补验前不能把「扩展读到 Chrome 书签里的空目录」写成已通过。
