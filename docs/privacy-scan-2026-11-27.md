# 隐私扫描 2026-11-27

范围：仓库全部已跟踪文件（46 个，不含 node_modules）、git 可达提交说明与补丁、README、docs、tests。无截图入库。扫描脚本在 /home/kam/chrome-plugin-test/privacy-scan.sh 与 privacy-scan2.sh。未改任何命中，因为没有需要替换的真实数据。

| 类别 | 命中数 | 结论 |
| --- | --- | --- |
| 真实路径（/home/kam、用户名 kam、Windows 用户路径、/Users/） | 0 | 干净 |
| 真名 / 网名 | 0 | 产品名 Bookmark Companion 不是个人身份。GitHub 登录名只出现在重写后的提交作者，不在文件里 |
| 非示例邮箱 | 0 | 10 处邮箱都是测试夹具 `user:pass@example.com` 一类，用来断言凭证 URL 被拒绝 |
| 可路由公网 IP | 0 | IPv4 共 38 处：127.0.0.1（29）、127.0.0.2（1）、10.0.0.1（2）、192.168.1.1（2）、192.168.1.2（2）、169.254.169.254（2）。全是回环、内网或链路本地，且都在测试里当拦截用例 |
| 令牌 / API Key | 0 个真实密钥 | `apiKey`、Bearer、password、secret 都是产品处理用户自填密钥的代码，或测试占位。无 sk-、ghp_、github_pat_、AKIA、私钥块 |
| 真实书签 URL / 标题 | 0 | 域名是 example.*、搜索引擎、localhost、registry.npmjs.org、github.com、developer 文档类引用。无个人书签 |

git log：可达的 8 个提交作者均为 Happiness-J 的 GitHub noreply 邮箱。提交说明和补丁里的邮箱、路径命中与工作区相同，都是 example.com 测试夹具。

复扫：分类计数如上，无需替换，未做第二轮替换后再扫。
