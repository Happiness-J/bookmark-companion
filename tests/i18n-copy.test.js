import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const app = readFileSync(resolve(root, 'src/app.js'), 'utf8');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');

function stringsFrom(source) {
  const marker = 'const strings = {';
  const start = source.indexOf(marker);
  const stop = source.indexOf('const t =');
  if (start < 0 || stop < 0) throw new Error('string table not found');
  const slice = source.slice(start, stop);
  const kept = [];
  let depth = 0;
  let started = false;
  for (const line of slice.split('\n')) {
    const trimmed = line.trim();
    const opens = (line.match(/\{/g) || []).length;
    const closes = (line.match(/\}/g) || []).length;
    const inTable = started && depth > 0;
    const beginsTable = trimmed.startsWith('const strings') || trimmed.startsWith('Object.assign(strings.') || trimmed.startsWith('strings.en.') || trimmed.startsWith('strings.zh.');
    if (beginsTable || inTable) kept.push(line);
    if (beginsTable) started = true;
    depth += opens - closes;
    if (started && depth <= 0 && trimmed.endsWith(';')) started = false;
  }
  const context = vm.createContext({});
  vm.runInContext(`${kept.join('\n')}\nthis.strings = strings;`, context);
  return context.strings;
}

const strings = stringsFrom(app);
const dataI18n = [...html.matchAll(/data-i18n="([^"]+)"/g)].map(match => match[1]);
const placeholders = [...html.matchAll(/data-placeholder="([^"]+)"/g)].map(match => match[1]);
const used = [...new Set([...dataI18n, ...placeholders])];

function shown(language, key) {
  return strings[language][key] || strings.en[key] || key;
}

test('every visible i18n key has copy in both languages and never falls back to the key name', () => {
  const missing = [];
  for (const key of used) {
    for (const language of ['en', 'zh']) {
      const value = strings[language][key];
      if (!value || value === key) missing.push(`${language}:${key}`);
      assert.notEqual(shown(language, key), key);
    }
  }
  assert.deepEqual(missing, []);
});

test('acceptance keys show real copy, including test connection and save rule', () => {
  assert.equal(shown('zh', 'testProvider'), '测试连接');
  assert.equal(shown('en', 'testProvider'), 'Test connection');
  assert.equal(shown('zh', 'saveRule'), '保存规则');
  assert.equal(shown('en', 'saveRule'), 'Save rule');
  assert.equal(shown('zh', 'pauseIndex'), '暂停索引');
  assert.equal(shown('en', 'pauseIndex'), 'Pause index');
  assert.equal(shown('zh', 'profileSelect'), '已保存的地址和模型');
  assert.equal(shown('en', 'profileSelect'), 'Saved address and model');
  assert.equal(shown('zh', 'librarySemantic'), 'AI 语义搜索');
  assert.equal(shown('en', 'librarySemantic'), 'AI semantic search');
  assert.equal(shown('en', 'newOnly'), 'Added since access');
  assert.equal(shown('zh', 'newOnly'), '授权后新添加');
  assert.match(shown('en', 'accessBaseline'), /already here are not new/);
  assert.match(shown('en', 'accessBaseline'), /imported later/);
  assert.match(shown('en', 'accessBaseline'), /Moving or renaming/);
  assert.match(shown('zh', 'accessBaseline'), /已经在这里的书签不算新添加/);
  assert.match(shown('zh', 'accessBaseline'), /后来导入的也算/);
  assert.match(shown('zh', 'accessBaseline'), /移动或改名不会/);
  assert.match(shown('en', 'accessBaselineKept'), /earlier start still stands/);
  assert.match(shown('zh', 'accessBaselineKept'), /上次记下的起点还在/);
  assert.match(shown('en', 'welcomeNote'), /first open after an update does not analyze/);
  assert.match(shown('zh', 'welcomeNote'), /升级后第一次打开不会分析/);
  assert.match(shown('en', 'welcomeNote'), /keeps notes, rules and saved settings/);
  assert.match(shown('zh', 'welcomeNote'), /已有的笔记、规则和设置/);
  assert.match(app, /function bookmarksAddedSince/);
  assert.equal(app.includes('item.dateAdded >= data.newBookmarksSince'), false);
  assert.match(shown('en', 'semanticPrivacy'), /nothing is sent/i);
  assert.match(shown('en', 'semanticPrivacy'), /not notes you wrote/);
  assert.match(shown('en', 'semanticPrivacy'), /Another model keeps its own index/);
  assert.match(shown('zh', 'semanticPrivacy'), /不会发送任何内容/);
  assert.match(shown('zh', 'semanticPrivacy'), /不发送你写的笔记/);
  assert.match(shown('zh', 'semanticPrivacy'), /原来的索引还在/);
  assert.match(shown('en', 'recentHint'), /not the same as sorting/);
  assert.equal(shown('zh', 'folder'), '文件夹');
  assert.equal(shown('en', 'folder'), 'Folder');
  assert.match(shown('en', 'protectionText'), /not suggested for a move or a removal/);
  assert.match(shown('en', 'protectionText'), /until you refresh it/);
  assert.match(shown('zh', 'protectionText'), /不会出现在移动或删除建议里/);
  assert.match(shown('zh', 'protectionText'), /要刷新那一页/);
});

test('a blank bookmark title is labeled instead of showing the address as the name', () => {
  assert.match(app, /function displayTitle\(bookmark\)/);
  assert.match(app, /没有标题/);
  assert.match(app, /No title/);
  assert.match(app, /displayTitle\(bookmark\)/);
});

test('the bulk move button says it confirms and moves, in both languages', () => {
  assert.equal(strings.zh.applySuggestions, '确认并移动所选');
  assert.equal(strings.en.applySuggestions, 'Confirm and move selected');
  assert.equal(html.includes('data-i18n="applySuggestions">Confirm and move selected'), true);
  assert.equal(strings.en.applySuggestions.includes('Preview'), false);
  assert.equal(strings.zh.applySuggestions.includes('预览'), false);
});

test('denied bookmark access, link scope, duplicates and just-now copy stay aligned', () => {
  assert.equal(strings.en.permissionDeniedNote.includes('stays empty'), true);
  assert.equal(strings.en.permissionDeniedNote.includes('Allow bookmark access'), true);
  assert.equal(strings.zh.permissionDeniedNote.includes('看不到书签'), true);
  assert.equal(strings.zh.permissionDeniedNote.includes('允许访问书签'), true);
  for (const key of ['permissionBlockedLibrary','permissionBlockedOrganize','permissionBlockedDuplicates','permissionBlockedHealth','permissionBlockedSettings','permissionBlockedInbox','permissionBlockedActivity']) {
    assert.equal(strings.en[key].includes('Allow bookmark access'), true);
    assert.equal(strings.zh[key].includes('允许访问书签'), true);
  }
  assert.equal(strings.en.permissionBlockedLibrary.includes('cannot read titles'), true);
  assert.equal(strings.zh.permissionBlockedDuplicates.includes('没有删除'), true);
  assert.equal(strings.en.permissionBlockedHealth.includes('no addresses are opened'), true);
  assert.equal(strings.en.permissionBlockedInbox.includes('none are listed'), true);
  assert.equal(strings.en.permissionBlockedInbox.includes('stays on this device'), true);
  assert.equal(strings.zh.permissionBlockedInbox.includes('没有移动'), true);
  assert.equal(strings.zh.permissionBlockedInbox.includes('还留在这台电脑上'), true);
  assert.equal(strings.en.permissionBlockedActivity.includes('Nothing was changed'), true);
  assert.equal(strings.en.permissionBlockedActivity.includes('stays on this device'), true);
  assert.equal(strings.zh.permissionBlockedActivity.includes('没有改动'), true);
  assert.equal(strings.zh.permissionBlockedActivity.includes('还留在这台电脑上'), true);
  assert.equal(strings.en.permissionBlockedLibrary.includes('cannot read titles'), true);
  assert.equal(strings.zh.permissionBlockedLibrary.includes('读不到标题'), true);
  assert.equal(strings.en.revoked.includes('Nothing was moved or deleted'), true);
  assert.equal(strings.zh.revoked.includes('没有移动或删除'), true);
  assert.equal(strings.en.searchDisabled.includes('Bookmarks were not changed'), true);
  assert.equal(strings.zh.searchDisabled.includes('书签没有改动'), true);
  assert.equal(strings.en.libraryEmptyAll.includes('Nothing saved yet'), true);
  assert.equal(strings.en.libraryEmptyAll.includes('already on'), true);
  assert.equal(strings.en.libraryEmptyAll.includes('Allow bookmark access'), false);
  assert.equal(strings.zh.libraryEmptyAll.includes('还没有书签'), true);
  assert.equal(strings.zh.libraryEmptyAll.includes('已经允许'), true);
  assert.equal(strings.zh.libraryEmptyAll.includes('允许访问之后'), false);
  assert.equal(strings.en.welcomeDeclined.includes('Nothing was changed'), true);
  assert.equal(strings.en.welcomeDeclined.includes('Allow bookmark access'), true);
  assert.equal(strings.zh.welcomeDeclined.includes('没有改动'), true);
  assert.equal(strings.zh.welcomeDeclined.includes('允许访问书签'), true);
  assert.equal(strings.en.permissionDenied.includes('Nothing was changed'), true);
  assert.equal(strings.en.permissionDenied.includes('same button'), true);
  assert.equal(strings.zh.permissionDenied.includes('没有改动'), true);
  assert.equal(strings.zh.permissionDenied.includes('同一个按钮'), true);
  assert.equal(strings.en.aiOriginDenied.includes('Nothing was sent'), true);
  assert.equal(strings.en.aiOriginDenied.includes('same button'), true);
  assert.equal(strings.zh.aiOriginDenied.includes('没有发送'), true);
  assert.equal(strings.zh.aiOriginDenied.includes('同一个按钮'), true);
  assert.equal(app.includes("toast(t('welcomeDeclined'))"), true);
  assert.equal(app.includes('function bookmarkAccessRequired()'), true);
  assert.equal(app.includes('if (bookmarkAccessRequired()) return;'), true);
  assert.match(app, /library-semantic[\s\S]{0,500}permissionBlockedLibrary/);
  assert.match(app, /empty\(empties, t\('permissionBlockedOrganize'\)\)/);

  assert.equal(strings.en.libraryListed, 'Listed {listed} of {matched}');
  assert.equal(strings.zh.libraryListed, '已列出 {listed} / 匹配 {matched}');
  assert.equal(strings.en.libraryNarrow.includes('Search or pick a folder'), true);
  assert.equal(strings.zh.libraryNarrow.includes('缩小范围'), true);
  assert.equal(strings.en.libraryRemaining.includes('{remaining}'), true);
  assert.equal(strings.zh.libraryRemaining.includes('没列出'), true);
  assert.equal(strings.en.libraryEmptyBare.includes('no bookmarks or folders'), true);
  assert.equal(strings.zh.libraryEmptyBare.includes('也没有文件夹'), true);
  assert.equal(strings.en.emptyFoldersLeft.includes('{remaining}'), true);
  assert.equal(strings.zh.emptyFoldersLeft.includes('空文件夹没列出'), true);
  assert.equal(strings.en.batchMoveTitle, 'Move {count}?');
  assert.equal(strings.zh.batchMoveTitle, '移动这 {count}？');
  assert.equal(strings.en.batchMoveDone, 'Moved {moved}. Skipped {skipped}.');
  assert.equal(strings.zh.batchMoveDone.includes('已移动'), true);
  assert.equal(strings.en.batchMoveResult.includes('{stopped}'), true);
  assert.equal(strings.en.batchMoveResult.includes('One move'), true);
  assert.equal(strings.zh.batchMoveResult.includes('没有开始'), true);
  assert.equal(strings.en.batchReasonStopped.includes('not started'), true);
  assert.equal(strings.zh.batchReasonSourceChanged.includes('删掉或移走'), true);
  assert.equal(strings.en.batchReasonSourceChanged.includes('deleted or moved'), true);
  assert.equal(strings.zh.batchReasonFolderChanged.includes('已经不在'), true);
  assert.equal(strings.en.batchReasonFolderChanged.includes('no longer here'), true);
  assert.equal(strings.zh.batchReasonProtected.includes('不能移动或删除'), true);
  assert.equal(strings.en.batchReasonProtected.includes('cannot be moved or removed'), true);
  assert.equal(app.includes('batchReasonSourceChanged'), true);
  assert.equal(app.includes('batchReasonFolderChanged'), true);
  assert.equal(app.includes('batchReasonProtected'), true);
  assert.match(app, /下面按现在的/);
  assert.match(app, /The list follows/);
  assert.equal(app.includes("status === 'not-started'"), true);
  assert.equal(strings.en.batchMoveBody.includes('{shown}'), true);
  assert.equal(strings.en.batchMoveBody.includes('{hidden}'), true);
  assert.equal(strings.en.batchMoveBody.includes('{max}'), true);
  assert.equal(strings.zh.batchMoveBody.includes('没列出来'), true);
  assert.equal(strings.zh.batchMoveBody.includes('一次最多'), true);
  assert.equal(strings.en.batchMoveTooMany.includes('Nothing was moved'), true);
  assert.equal(strings.zh.batchMoveTooMany.includes('没有移动'), true);
  assert.equal(strings.en.moveSelectionMissing.includes('Nothing in this batch was moved'), true);
  assert.equal(strings.zh.moveSelectionMissing.includes('这一批都没有移动'), true);
  assert.equal(app.includes('moves.length > maxMoves'), true);
  assert.equal(app.includes('moves.slice(0, previewCount)'), true);
  assert.equal(strings.en.selectSuggestions, 'Select every suggestion in this filter, including ones not listed');
  assert.equal(strings.zh.selectSuggestions, '选择这个筛选里的全部建议，含还没列出的');
  assert.equal(strings.en.selectShownSuggestions, 'Select suggestions listed here');
  assert.equal(strings.zh.selectShownSuggestions, '选择这里列出的建议');
  assert.equal(strings.en.invertSuggestions, 'Invert selection in this filter');
  assert.equal(strings.zh.invertSuggestions, '反选这个筛选');
  assert.equal(strings.en.suggestionSelection, '{selected} of {total} selected in this filter · {listed} listed');
  assert.equal(strings.zh.suggestionSelection, '已选 {selected} / 这个筛选共 {total} 条建议 · 已列出 {listed}');
  assert.equal(strings.en.suggestionSelectionPage.includes('on this page'), true);
  assert.equal(strings.zh.suggestionSelectionPage.includes('这一页已选'), true);
  assert.equal(html.includes('id="invert-suggestions"'), true);
  assert.equal(html.includes('id="select-shown-suggestions"'), true);
  assert.equal(app.includes('batchMoveResult'), true);
  assert.equal(app.includes("countPhrase(moves.length, 'bookmark')"), true);
  assert.equal(app.includes('countPhrase(group.length - 1'), false);
  assert.equal(app.includes('suggestions().map(item=>item.bookmark.id)'), true);
  assert.equal(app.includes('batchSelection = new Set([...batchSelection].filter(id=>knownIds.has(id)))'), true);
  assert.equal(strings.en.checkLinks, 'Check “{scope}”');
  assert.equal(strings.zh.checkLinks, '检查「{scope}」');
  assert.equal(html.includes('data-i18n="checkLinks"'), false);
  assert.equal(strings.en.duplicatesHow.includes('Nothing is removed until you confirm'), true);
  assert.equal(strings.zh.duplicatesHow.includes('不确认就不会删除'), true);
  assert.equal(strings.en.duplicateRemoveTitle.includes('did not keep'), true);
  assert.equal(strings.zh.duplicateKept, '留下');
  assert.match(strings.en.duplicateRemoveError, /Nothing in this group was removed/);
  assert.match(strings.zh.duplicateRemoveError, /这一组都没有删/);
  assert.match(strings.en.duplicatePartial, /left/);
  assert.match(strings.zh.duplicatePartial, /剩下的就留下了/);
  assert.match(strings.en.duplicateKeepNote, /does not remove that note/);
  assert.match(strings.zh.duplicateKeepNote, /不会删掉这篇笔记/);
  assert.match(strings.en.duplicateRemoveNote, /restore that bookmark/);
  assert.match(strings.zh.duplicateRemoveNote, /恢复那一条/);
  assert.match(strings.en.duplicateKeepTags, /does not remove those tags/);
  assert.match(strings.zh.duplicateKeepTags, /不会删掉这些标签/);
  assert.match(strings.en.duplicateRemoveTags, /restore that bookmark/);
  assert.match(strings.zh.duplicateRemoveTags, /恢复那一条/);
  assert.match(strings.en.duplicateKeepSummary, /does not remove that summary/);
  assert.match(strings.zh.duplicateKeepSummary, /不会删掉这篇摘要/);
  assert.match(strings.en.duplicateRemoveSummary, /restore that bookmark/);
  assert.match(strings.zh.duplicateRemoveSummary, /恢复那一条/);
  assert.match(app, /A later analysis does not replace this summary/);
  assert.match(app, /以后的分析不会盖掉这篇摘要/);
  assert.match(app, /Summary you edited/);
  assert.match(app, /你改过的摘要/);
  assert.match(strings.en.duplicateProtectedNamed, /not removed/);
  assert.match(strings.zh.duplicateProtectedNamed, /不能移动或删除/);
  assert.match(strings.en.duplicateProtectedNamed, /cannot be moved or removed/);
  assert.match(strings.zh.duplicateProtectedNamed, /这一组都不删/);
  assert.match(app, /整理建议、重复处理和链接检查里的删除都按新规则重画/);
  assert.match(app, /duplicate removal and link-check removal on this page now follow the new rule/);
  assert.match(app, /Cannot be moved or removed/);
  assert.match(app, /不能移动或删除/);
  assert.match(app, /这条现在不能移动或删除，所以没有删/);
  assert.match(app, /cannot be moved or removed now, so it was not removed/);
  assert.match(app, /duplicateExtraNote/);
  assert.match(app, /countPhrase\(extras.length, 'bookmark'\)/);
  assert.match(app, /这一组/);
  assert.match(app, /只差 # 后面的内容也算完全一样/);
  assert.match(app, /Only the part after # is ignored/);
  assert.match(app, /参数顺序/);
  assert.match(app, /different order/);
  assert.match(app, /Capital letters in the site name still match/);
  assert.match(app, /网站名的大小写仍算一样/);
  assert.equal(strings.en.justNow, 'Just now');
  assert.equal(strings.zh.justNow, '刚刚');
});

test('link check, duplicates and activity say the same thing in HTML and both languages', () => {
  assert.equal(strings.en.healthPrivacyText.includes('Checking contacts'), false);
  assert.equal(strings.zh.healthPrivacyText.includes('不会删除书签'), true);
  assert.equal(strings.en.healthSubtitle.includes('never deletes'), true);
  assert.equal(html.includes('Checking contacts'), false);
  assert.equal(html.includes('data-i18n="healthPrivacyText">' + strings.en.healthPrivacyText), true);
  assert.equal(html.includes('data-i18n="healthSubtitle">' + strings.en.healthSubtitle), true);
  assert.equal(html.includes('data-i18n="duplicatesText">' + strings.en.duplicatesText), true);
  assert.equal(html.includes('data-i18n="activitySubtitle">' + strings.en.activitySubtitle), true);
  assert.equal(strings.zh.duplicatesText.includes('不确认就不会删除'), true);
  assert.equal(strings.en.activitySubtitle.includes('a move or a removal'), true);
  assert.equal(strings.en.activitySubtitle.includes('At most 500 are kept'), true);
  assert.equal(strings.en.activitySubtitle.includes('still needs a look stays'), true);
  assert.equal(strings.zh.activitySubtitle.includes('最多留下 500 条'), true);
  assert.equal(strings.zh.activitySubtitle.includes('结果还没对完的会一直留着'), true);
  assert.match(app, /The removal still needs a look, so restore waits/);
  assert.match(app, /删除结果还要对一下，所以这里先不恢复/);
  assert.match(app, /activitySettled\(entry\)/);
  assert.equal(html.includes('data-i18n="activitySubtitle">' + strings.en.activitySubtitle), true);
  assert.equal(strings.zh.noActivity.includes('还没有确认过的操作'), true);
  assert.equal(strings.en.noActivity.includes('Nothing confirmed yet'), true);
  assert.equal(strings.zh.confirmHealth.includes('不会删除书签'), true);
  assert.equal(strings.zh.confirmHealth.includes('{count}'), true);
  assert.equal(strings.en.confirmHealth.includes('Nothing is deleted'), true);
  assert.equal(strings.en.confirmHealth.includes('{scope}'), true);
  assert.equal(strings.en.clearSuggestions, 'Clear selection');
  assert.equal(strings.zh.clearSuggestions, '清空选择');
  assert.equal(strings.en.duplicateGroupCount.includes('{total}'), true);
  assert.equal(strings.zh.libraryMatchFolder, '目录');
  assert.match(strings.en.warningLarge, /first 500/);
  assert.match(strings.zh.warningLarge, /前 500 条/);
  assert.match(strings.en.warningLarge, /not opened/);
  assert.match(strings.zh.healthKept, /重新打开/);
  assert.match(strings.en.healthAlreadyRunning, /did not start another/);
  assert.match(strings.zh.healthAlreadyRunning, /没有再开一轮/);
  assert.equal(strings.en.healthRetry, 'Try this one again');
  assert.equal(strings.zh.healthRemove, '删除书签');
  assert.match(strings.en.healthRemoveBody, /never deletes/);
  assert.match(strings.en.healthRemoveBody, /deleted or moved/);
  assert.match(strings.zh.healthRemoveBody, /不会删除书签/);
  assert.match(strings.zh.healthRemoveBody, /删掉或移走/);
  assert.match(strings.en.healthRetryWorking, /other results stay/);
  assert.match(strings.zh.healthRetryWorking, /其余结果留着/);
  assert.match(strings.zh.healthPrivacyText, /单独标成跳转/);
  assert.match(strings.en.healthPrivacyText, /labeled as a redirect/);
  assert.equal(strings.zh.healthPrivacyText.includes('标成待复查。发生跳转'), true);
  assert.equal(strings.en.healthPrivacyText.includes('A login page, a block, or a redirect can look uncertain'), false);
});


test('empty folder copy names both buttons in both languages', () => {
  assert.equal(strings.en.emptyFolderText.includes('Hide this and Not empty'), true);
  assert.equal(strings.en.emptyFolderText.includes('after you continue'), true);
  assert.equal(strings.zh.emptyFolderText.includes('不再提示'), true);
  assert.equal(strings.zh.emptyFolderText.includes('其实有内容'), true);
  assert.equal(strings.zh.emptyFolderText.includes('删除空目录'), true);
  assert.equal(strings.en.emptyFolderText.includes('Delete empty folder'), true);
  assert.equal(strings.zh.emptyFolderDelete, '删除空目录');
  assert.equal(strings.en.emptyFolderDelete, 'Delete empty folder');
  assert.equal(strings.zh.emptyFolderDeleteBody.includes('点继续才会删除'), true);
  assert.equal(strings.en.emptyFolderDeleteBody.includes('only after you continue'), true);
  assert.equal(strings.zh.moveSameFolder.includes('已经在这个目录'), true);
  assert.equal(strings.en.moveSameFolder.includes('already in that folder'), true);
  assert.equal(strings.zh.moveFolderRenamed.includes('改了名'), true);
  assert.equal(strings.en.moveIntoChild.includes('inside the current one'), true);
  assert.equal(strings.zh.batchReasonSameFolder.includes('留在原地'), true);
  assert.equal(strings.en.batchReasonFolderRenamed.includes('renamed'), true);
  assert.equal(html.includes('data-i18n="emptyFolderText">' + strings.en.emptyFolderText), true);
  assert.equal(strings.en.emptyDismiss, 'Hide this');
  assert.equal(strings.zh.emptyDismiss, '不再提示');
  assert.equal(strings.en.emptyFolderIgnore, 'Not empty');
  assert.equal(strings.zh.emptyFolderIgnore, '其实有内容');
  assert.equal(strings.en.emptyHideShown, 'Hide the folders shown here');
  assert.equal(strings.zh.emptyHideShown, '藏起这里列出的');
  assert.equal(strings.en.emptyFolderBatchConfirmed.includes('{count}'), true);
  assert.equal(strings.en.emptyFolderBatchConfirmed.includes('Nothing was deleted'), true);
  assert.equal(strings.zh.emptyFolderBatchConfirmed.includes('没有删除'), true);
  assert.equal(app.includes('recordEmptyFolderActions(list.slice(0, emptyFolderLimit)'), true);
});

test('search reminder and revoke copy name what the page can read', () => {
  for (const lang of ['en', 'zh']) {
    assert.equal(strings[lang].confirmSearch.includes('Google and Bing'), false);
    assert.equal(strings[lang].confirmRevoke.includes('\\n'), false);
  }
  assert.equal(strings.en.confirmSearch.includes('query parameters'), true);
  assert.equal(strings.en.confirmSearch.includes('this device'), true);
  assert.equal(strings.en.confirmSearch.includes('letters left out'), true);
  assert.equal(strings.en.confirmSearch.includes('hidden folder stays hidden'), true);
  assert.equal(strings.zh.confirmSearch.includes('查询参数'), true);
  assert.equal(strings.zh.confirmSearch.includes('这台电脑'), true);
  assert.equal(strings.zh.confirmSearch.includes('中间缺字'), true);
  assert.equal(strings.zh.confirmSearch.includes('已隐藏的目录'), true);
  assert.equal(strings.en.searchSettingText.includes('letters left out'), true);
  assert.equal(strings.zh.searchSettingText.includes('中间缺字'), true);
  assert.equal(html.includes(strings.en.searchSettingText), true);
  assert.equal(html.includes('a hidden folder stays hidden'), true);
  assert.equal(strings.en.confirmRevoke.includes('Search-page reminders turn off'), true);
  assert.equal(strings.zh.confirmRevoke.includes('搜索页提醒会一起关掉'), true);
  assert.equal(strings.en.revoked.includes('Allow bookmark access'), true);
  assert.equal(strings.zh.revoked.includes('允许访问书签'), true);
  assert.equal(html.includes('data-i18n="searchPrivacy"'), true);
  assert.equal(strings.en.permissionBookmarksOn, 'Bookmarks: allowed');
  assert.equal(strings.zh.permissionSearchOff, '搜索页：未允许');
  assert.equal(strings.en.searchNeedsRestart.includes('Turn them on again'), true);
  assert.equal(strings.zh.searchNeedsRestart.includes('重新开启'), true);
  assert.equal(strings.en.searchNeedsRestart.includes('not changed'), true);
  assert.equal(strings.zh.searchNeedsRestart.includes('没有改动'), true);
});

test('restore view defaults names what comes back and what stays', () => {
  assert.equal(strings.en.restoreDefaults, 'Restore view defaults');
  assert.equal(strings.zh.restoreDefaults, '恢复默认显示');
  assert.equal(strings.en.confirmRestoreBody.includes('Chinese'), true);
  assert.equal(strings.zh.confirmRestoreBody.includes('不改书签'), true);
  assert.equal(strings.en.restoredDefaults.includes('not changed'), true);
  assert.equal(html.includes('id="restore-defaults"'), true);
});

test('analysis failure copy says what happened and that bookmarks stay', () => {
  for (const key of ['aiFailTimeout', 'aiFailHttp', 'aiFailFormat', 'aiFailEmpty', 'aiFailFolder', 'aiFailNetwork']) {
    assert.equal(strings.en[key].includes('No bookmarks were changed') || strings.en[key].includes('no bookmarks were changed'), true);
    assert.equal(strings.zh[key].includes('书签没有改动'), true);
    assert.equal(strings.en[key].toLowerCase().includes('try again'), true);
    assert.equal(strings.zh[key].includes('再试一次') || strings.zh[key].includes('后再试'), true);
  }
  assert.equal(strings.en.aiFailTimeout.includes('too long'), true);
  assert.equal(strings.zh.aiFailHttp.includes('错误'), true);
  assert.match(strings.en.analysisNeedsSetup, /address, model or key is still missing/);
  assert.match(strings.zh.analysisNeedsSetup, /还没填齐/);
  assert.match(strings.en.testNeedsSetup, /still missing/);
  assert.match(strings.zh.testNeedsSetup, /还没填齐/);
  assert.match(app, /providerFailureCopy/);
  assert.match(app, /classifyProviderError/);
  assert.match(app, /forbidden/);
  assert.match(app, /rate-limit/);
  assert.match(app, /not-found/);
  assert.equal(strings.en.aiFailFolder.includes('not in this library'), true);
  assert.equal(strings.zh.aiFailEmpty.includes('没有建议'), true);
});

test('a bad AI address says the format is wrong and nothing was sent', () => {
  assert.equal(strings.en.aiAddressInvalid.includes('not a usable http(s) URL'), true);
  assert.equal(strings.en.aiAddressInvalid.includes('Nothing was sent'), true);
  assert.equal(strings.en.aiAddressInvalid.includes('no bookmark was changed'), true);
  assert.equal(strings.zh.aiAddressInvalid.includes('格式不对'), true);
  assert.equal(strings.zh.aiAddressInvalid.includes('没有发送'), true);
  assert.equal(strings.zh.aiAddressInvalid.includes('书签没有改动'), true);
  assert.equal(app.includes("toast(t('aiAddressInvalid'))"), true);
  assert.equal(app.includes("$('#ai-status').textContent = t('aiAddressInvalid')"), true);
});

test('plugin data export names history titles and says it is not the whole library', () => {
  for (const language of ['en', 'zh']) {
    const copy = shown(language, 'metaExport');
    assert.match(copy, language === 'zh' ? /笔记/ : /notes/);
    assert.match(copy, language === 'zh' ? /移动记录里有当时的标题和网址/ : /Move history includes the title and address/);
    assert.match(copy, language === 'zh' ? /没有整份书签库/ : /not the whole bookmark library/);
    assert.match(copy, language === 'zh' ? /不含按意思找的向量索引/ : /does not include the search-by-meaning index/);
    assert.match(copy, language === 'zh' ? /摘要和标签/ : /summaries and tags/);
    assert.doesNotMatch(copy, language === 'zh' ? /书签元数据/ : /bookmark metadata/);
    const html = shown(language, 'metaBookmarkExport');
    assert.match(html, language === 'zh' ? /不含笔记、AI 摘要和标签/ : /does not contain notes, AI summaries or tags/);
    assert.match(html, language === 'zh' ? /文件名带本机日期和时间/ : /file name includes the local date and time/);
    assert.match(html, language === 'zh' ? /不会合并/ : /does not merge or replace/);
    assert.match(copy, language === 'zh' ? /不能把该文件再读回来/ : /cannot read that file back in/);
    assert.match(shown(language, 'exportUnconfirmed'), /\{file\}/);
    const data = shown(language, 'dataText');
    assert.match(data, language === 'zh' ? /导出插件数据/ : /Export extension data/);
    assert.match(data, language === 'zh' ? /不是整份书签库/ : /not the whole bookmark library/);
    assert.match(data, language === 'zh' ? /导出书签（HTML）/ : /Export bookmarks \(HTML\)/);
    assert.match(data, language === 'zh' ? /不含这些笔记/ : /does not include these notes/);
    assert.match(data, language === 'zh' ? /摘要和标签/ : /summaries and tags/);
    assert.match(data, language === 'zh' ? /文件名带本机日期和时间/ : /file name includes the local date and time/);
    assert.match(data, language === 'zh' ? /不能把该文件再读回来/ : /cannot read that file back in/);
    assert.match(data, language === 'zh' ? /不含按意思找的向量索引/ : /does not include the search-by-meaning index/);
    assert.match(data, language === 'zh' ? /按意思找的本地向量索引/ : /local search-by-meaning index/);
    assert.match(data, language === 'zh' ? /卸掉插件会删掉/ : /Removing the extension deletes/);
    assert.match(data, language === 'zh' ? /保护规则/ : /protection rules/);
    assert.match(data, language === 'zh' ? /按意思找的索引/ : /search-by-meaning index/);
    assert.match(data, language === 'zh' ? /Chrome 书签还在/ : /Chrome bookmarks stay/);
    assert.match(data, language === 'zh' ? /升级会留下这些插件数据/ : /Updating keeps that extension data/);
    assert.match(data, language === 'zh' ? /升级后第一次打开不会分析/ : /first open after an update does not analyze/);
  }
  assert.match(app, /按意思找的本地向量索引/);
  assert.match(app, /the local search-by-meaning index/);
  assert.equal(app.includes('、语义索引、'), false);
  assert.equal(app.includes('the semantic index,'), false);
});

test('one English suggestion or bookmark is singular and the Chinese count stays the same', () => {
  const count = new Function(`${app.slice(app.indexOf('function englishCount'), app.indexOf('function updateSuggestionSelectionCount'))}return englishCount;`)();
  assert.equal(count(1, 'suggestion'), '1 suggestion');
  assert.equal(count(2, 'suggestion'), '2 suggestions');
  assert.equal(count(1, 'bookmark'), '1 bookmark');
  assert.equal(count(0, 'folder'), '0 folders');
  assert.equal(strings.zh.results, '条建议');
  assert.equal(strings.zh.scopeResults, '条书签');
  assert.match(app, /language === 'zh' \? `\$\{list\.length\} \$\{t\('results'\)\}` : englishCount\(list\.length, 'suggestion'\)/);
  assert.match(app, /language === 'zh' \? `\$\{shown\} \$\{t\('scopeResults'\)\}` : englishCount\(shown, 'bookmark'\)/);
  assert.equal(strings.en.confirmHealth.includes('{count} bookmarks'), false);
  assert.equal(strings.en.confirmHealth.includes('{count}.'), true);
  assert.equal(strings.zh.confirmHealth.includes('{count} 条书签'), true);
  assert.equal(strings.en.emptyFolderBatchConfirmed, '{count} hidden. Nothing was deleted.');
  assert.equal(strings.zh.emptyFolderBatchConfirmed.includes('{count} 条'), true);
  assert.equal(strings.en.emptyFoldersLeft.includes('{remaining} not listed'), true);
  assert.equal(strings.zh.emptyFoldersLeft.includes('{remaining} 个空文件夹'), true);
  assert.equal(strings.en.healthFilterSkipped, 'Skipped');
  assert.equal(strings.zh.healthFilterSkipped, '已跳过');
  assert.equal(strings.en.healthCountLine, 'Listed {shown} of {total} in this filter');
  assert.equal(strings.zh.healthCountLine, '已列出 {shown} / 这个筛选 {total} 条');
  assert.equal(strings.en.inboxListed, '{count} to review · {listed} listed');
  assert.equal(strings.zh.inboxListed, '{count} 条待处理 · 已列出 {listed}');
  assert.match(strings.en.inboxEmpty, /folder you are looking at/);
  assert.match(strings.zh.inboxEmpty, /现在看的这个目录/);
  assert.match(app, /inboxScope = looking === 'all' \? allBookmarks : scopedBookmarks/);
  assert.equal(strings.en.duplicateGroupCount, 'Showing {shown} of {total}');
  assert.equal(strings.zh.duplicateGroupCount, '显示 {shown} / {total} 组');
  assert.equal(strings.en.duplicateMore.includes('{rest} are not on this page'), true);
  assert.equal(strings.zh.duplicateMore.includes('{rest} 组'), true);
  assert.match(app, /englishCount\(plan\.planned, 'bookmark'\)/);
  assert.match(app, /englishCount\(unique\.length, 'suggestion'\)/);
  assert.match(app, /englishCount\(remaining, 'empty folder'\)/);
  assert.match(app, /englishCount\(total, 'group'\)/);
  assert.match(app, /englishCount\(total - shownCount, 'more group'\)/);
  assert.match(app, /englishCount\(items\.length, 'result'\)/);
  assert.match(app, /'skipped','healthFilterSkipped'/);
  assert.match(app, /t\('inboxListed'/);
  assert.match(app, /englishCount\(Math\.ceil\(job\.bookmarks\.length\/20\), 'batch'\)/);
  assert.match(app, /const count = language === 'zh' \? `\$\{total\} 条` : englishCount\(total, 'bookmark'\)/);
  assert.equal(app.includes("'batches (charges depend on usage)'"), false);
});
