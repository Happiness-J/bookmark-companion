# Bookmark Companion 隐私政策

最后更新：2026-12-30。本政策描述 Bookmark Companion 0.2.57 的实际行为。先移动一条、再删除同一目录里更靠后的一条之后，撤销移动再恢复删除，会按原来的位置放回去。搜索里新建目录时，只含空白的名字不会建目录；两边的空格会去掉；和当前目录里已有的同名目录不会再建一个。书签和范围都不变。导出的 CSV 里，标题或目录若以 =、+、-、@ 开头（前面可以有空格或制表符），会写成纯文本单元格，表格软件不会把它当公式。复制和导出的提示在切换语言后仍会在几秒内收起，不改书签，也不发送。扩展没有开发者运营的后台服务器。

## 中文

### 本地优先

关键词搜索、同域名整理建议、重复项比对和空文件夹判断都在你的浏览器里完成，不会因此上传书签。复制一条书签的链接或标题只写进这台电脑的剪贴板，不改书签，也不发送。扩展不自带账号，也不向扩展作者发送使用统计。

### 书签数据留在本机

书签标题、网址、目录和日期来自你授权后的 Chrome 书签。你写的笔记、摘要、标签、检查结果、整理选择、目录保护规则、搜索页开关、清单模板、模型地址与模型名、操作记录和语义向量，都写在这个扩展自己的本地存储里。这些数据目前不加密。卸掉扩展后，Chrome 会删掉扩展存储；你的 Chrome 书签不会因此被删。

导出是你主动点的。「导出插件数据」会下载一份包含上述扩展数据的 JSON，不含 API Key。「导出书签（HTML）」只下载当前范围内的书签标题、网址、目录和日期，不含笔记、摘要或标签。旁边的 CSV 也只有标题、网址和目录；以 =、+、-、@ 开头的标题或目录会写成纯文本，避免表格软件把它当成公式。设置里的导入只把这样一份 Netscape 文件追加进 Chrome 书签，不读取或写回笔记。两份文件都在你的电脑上，请自己保管。导出之后，扩展用安装时就有的 `downloads` 权限，只在本机下载列表里查找刚才那个文件名，用来判断文件有没有保存。它不读取别的下载，也不把书签另存到开发者那边。

### 书签权限可选

安装后不会自动读取书签。只有你在欢迎页或设置里允许之后，扩展才申请 `bookmarks`。Chrome 把读取和修改放在同一项权限里；扩展在你逐项确认之前不会移动、改名或删除书签。重复项里删掉其余的，也要先在确认层看到标题和原位置。要删的笔记和标签会并到留下的那条上，摘要不并过去。搜索里一次移动或删除两条以上时，可以在操作记录里一起放回去。撤销这项权限不会删除书签，但会关掉搜索页提醒。

### AI 可选，密钥不落盘

不配置 AI 也可以搜索、整理和检查链接。填写的 API Key 只留在当前打开的页面里，不写入扩展存储，不放进导出文件，也不写进仓库。测试连接只发送一条固定的模拟书签。

真正分析前会再问一次。确认后，扩展只向你填写的那个地址申请主机权限，并发送你选中范围内最多 20 条书签的标题、完整 URL 和目录，以及可选目录名称。若你另外勾选抓取网页正文，还会先向这些网站发请求，再把提取到的标题、描述和最多 6000 字正文发给该 AI 服务。服务商按其自己的政策处理和保存数据。语义搜索同样只在你配置并确认后，把标题、完整网址和已保存的摘要发到你填写的 embedding 地址，不发送你写的笔记；向量存在本地。换一个模型不会删掉上一个模型的向量。

### 链接检查会让网站看到你的 IP

链接检查默认不做。你确认之后，扩展才会申请 `http://*/*` 与 `https://*/*`，并对当前范围里最多 500 条公开的 HTTP(S) 地址各发一次不带 Cookie 的请求。再查某一条也是同一次请求，只发给这一条，不跟随跳转，网址里问号后面的内容不会带上。目标网站因此能看到你的 IP 和被请求的地址。本地地址、内网地址和不支持的地址会跳过。检查不会删除书签。勾选网页正文抓取时也一样：被访问的网站能看到你的 IP。

### 搜索页提醒

默认关闭。你选择搜索引擎并确认后，扩展才申请 `scripting`、书签权限，以及所选站点的主机权限，用来在该搜索页上标出本地已收藏的结果。匹配在本地完成。搜索页上的脚本能读到展示出来的书签标题、目录和路径。

### 卸载

卸掉扩展会删除扩展本地存储，包括你写的笔记、摘要、检查结果、操作记录、保护规则、已保存的服务配置、待处理视图、本地预设和按意思找的向量。Chrome 书签仍由浏览器保存。这和设置里的「清除插件数据」不是一回事：清除会留下保护规则、已保存的服务配置、授权起点、语言、排序、抓取网页正文和搜索设置，并按这次条数先确认。「删除索引」只删当前填写的地址和模型那一份向量。升级同一份安装不会清掉这些数据，升级后第一次打开也不会分析或上传。已经申请的可选权限随扩展一起消失。已经下载到电脑上的导出文件不会被删除。

### 本政策不承诺的事

扩展不能阻止你选中的 AI 服务商或被检查的网站按它们自己的方式记录请求。扩展存储目前不加密。导出的文件需要你自己保管。

## English

### Local first

Keyword search, same-site organization suggestions, duplicate comparison, and empty-folder detection run in your browser. They do not upload bookmarks. Copying a bookmark link or title writes only to the clipboard on this device. It does not change the bookmark and does not send it. Creating a folder from search does not create one from a blank name, trims spaces around a name, and does not add a second folder with the same name in the current folder. Bookmarks and the scope stay as they are. A CSV export writes a title or folder that starts with =, +, - or @, after spaces or tabs, as a text cell so a spreadsheet does not treat it as a formula. The extension has no account and sends no usage statistics to its author.

### Bookmark data stays on this device

Titles, addresses, folders, and dates come from Chrome bookmarks after you allow access. Summaries, tags, check results, tidy-up choices, folder rules, the search-page switch, list templates, model addresses and model names, activity history, and semantic vectors are stored in this extension’s local storage. That storage is not encrypted. Removing the extension deletes extension storage. It does not delete your Chrome bookmarks.

Export happens only when you click it. “Export extension data” downloads a JSON file of the extension data above and does not include the API key. “Export bookmarks (HTML)” downloads titles, addresses, folders, and dates for the current scope only. It does not include notes, summaries, or tags. The CSV beside it has only titles, addresses, and folders. A title or folder that starts with =, +, - or @ is written as text so a spreadsheet does not treat it as a formula. Import on this page only appends a Netscape file to Chrome bookmarks. It does not read or write notes. Both files stay on your computer. After that, the extension uses the install-time `downloads` permission only to look up that filename in the download list on this device, so it can say whether the file was saved. It does not read other downloads or send the bookmarks anywhere.

### Bookmark access is optional

Nothing reads your bookmarks until you allow it from the welcome screen or Settings. Chrome’s `bookmarks` permission covers both reading and changing. The extension does not move, rename, or delete a bookmark until you confirm that action. Removing extra duplicates also waits until the confirmation lists each title and its original folder. Notes and tags on a removed duplicate are copied onto the one you keep. A summary is not copied. Revoking bookmark access does not delete bookmarks. It does turn search-page reminders off.

### AI is optional, and the key is not saved

Search, tidy-up, and link check work without AI. The API key stays in the open page. It is not written to extension storage, export files, or the repository. Test connection sends one fixed fake bookmark.

A real analysis asks again before sending. After you confirm, the extension requests host access only for the address you entered, then sends titles, full URLs, and folders for up to 20 bookmarks in scope, plus available folder names. If you also choose to fetch page text, it first requests those sites and then sends the extracted title, description, and up to 6,000 characters to that AI service. The provider handles data under its own policy. Semantic search likewise sends the title, full URL and saved summary to the embedding address you entered, and only after you set it up and confirm. A note you wrote is not sent. Vectors stay local. Switching models does not delete the previous model's vectors.

### Link check lets the site see your IP

Link check does not run on its own. After you confirm, the extension requests `http://*/*` and `https://*/*`, then makes one cookieless request for each of up to 500 public HTTP(S) addresses in the current scope. Those sites can see your IP address and the requested URL. Local, private, and unsupported addresses are skipped. The check does not delete bookmarks. Fetching page text works the same way: the visited site can see your IP.

### Search-page reminders

These are off by default. After you pick search engines and confirm, the extension requests `scripting`, bookmark access, and host access for those sites so it can mark saved results on the search page. Matching stays local. The script on that page can read the bookmark titles, folders, and paths it displays.

### Removal

Removing the extension deletes its local storage, including notes, summaries, check results, activity, protection rules, saved provider profiles, review views, local presets, and search-by-meaning vectors. Chrome keeps your bookmarks. That is not the same as “Delete extension data” in Settings. Clearing leaves protection rules, saved provider profiles, the access baseline, language, sort, the fetch-page-content switch, and search settings, and it asks with the current counts first. “Delete index” removes only the vectors for the address and model filled in now. Updating the same install keeps that extension data, and the first open after an update does not analyze or upload anything. Optional permissions go away with the extension. Export files already downloaded to your computer are not deleted.

### What this policy does not promise

The extension cannot stop an AI provider you chose, or a site you asked it to check, from logging the request under that party’s own policy. Extension storage is not encrypted. You are responsible for export files you download.
