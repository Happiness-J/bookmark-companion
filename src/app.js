import { bookmarkUrl, buildFolderIndex, flattenBookmarks, describeBookmarkImport, findDuplicates, findEmptyFolders, normalizeUrl, recommendFolder, searchBookmarks, searchFolders } from './core.js';
import { resultPopulationTotal } from './library-count.js';
import { analyzeBookmarks, classifyProviderError, providerFailureCopy, validateProvider } from './ai.js';
import { effectiveRules, expandedRules, RULES } from './protection.js';
import { findDuplicateGroups, withoutTrackingParameters } from './duplicates.js';
import { applyBulkMoves } from './bulk-organize.js';
import { SEMANTIC_LIMITS, embedTexts, rankSemantic } from './semantic.js';
import { createIndexedDBSemanticStore, deleteSemanticIndex, getSemanticIndexState, listSemanticIndex, runSemanticIndex, semanticHitReason, semanticInventoryLine, semanticProgressLine, semanticSearchLine, withSemanticIndexLock } from './semantic-index.js';
import { createAnalysisJob, runAnalysisJob, resetFailed } from './analysis-queue.js';
import { fetchPageEvidence } from './page-analysis.js';
import { deriveSummaryEvidence } from './summary-evidence.js';
import { checkLink, suggestReview, markForRecheck, clearRecheckFlag, isMarkedForRecheck, emptyHealthCounts, tallyHealthCheck, healthCheckOutcome, describeHealthCheck, summarizeHealthResults, filterHealthResults, readableHealthCheck, healthFilterKey, healthProgressLine, healthResumeLine, healthRunPlan, markStoppedHealthItems, reattachHealthCheck, healthTallyLine, HEALTH_CHECK_CONCURRENCY, HEALTH_LIST_LIMIT, HEALTH_DELETE_LIMIT } from './link-health.js';
import { readLiveEligibility } from './live-guard.js';
import { buildExportPayload, clearDataCounts, clearExtensionData, CLEARED_STORAGE_STATE, EXPORT_KEYS, exportDownloadSaved, exportSectionCounts, extensionDataExportFilename, metadataWithoutNotes, sectionClearCounts, serializeExportPayload } from './data-export.js';
import { bookmarkCsvFilename, bookmarkExportCounts, bookmarkExportFilename, buildBookmarkCsv, buildBookmarkHtml, classifyBookmarkImportText } from './bookmark-html.js';
import { createSelectionState, fuzzySearchBookmarks, isSelectionKey, matchReasons, mergeRankedResults } from './fuzzy-search.js';
import { addSharedTag, applyUserNote, applyUserSummary, applyUserTags, mergeAnalysisResult, mergeDuplicateMetadata, noteText, reattachMetadata } from './bookmark-notes.js';
import { BUILTIN_REVIEW_TEMPLATES, REVIEW_TEMPLATE_KEY, activeReviewTemplate, deleteReviewTemplate, filterInboxItems, listReviewTemplates, normalizeReviewTemplate, renameReviewTemplate, saveReviewTemplate } from './inbox-templates.js';
import { LOCAL_PRESET_KEY, applyLocalModelPreset, deleteLocalModelPreset, listLocalModelPresets, normalizeLocalModelPreset, renameLocalModelPreset, saveLocalModelPreset } from './local-model-presets.js';

const $ = selector => document.querySelector(selector);
const strings = {
  en: {
    navLabel:'Main views', navCurrent:'Current view', navLibrary:'Library', navOrganize:'Organize', navHealth:'Link check', navActivity:'Activity', navPreferences:'SETTINGS', navSettings:'Settings & privacy', privateByDefault:'Stays on this device', sidebarPrivacy:'Nothing moves or gets deleted unless you confirm it.', eyebrow:'A LITTLE MORE CLARITY', appTitle:'Your bookmarks, rediscovered.', appSubtitle:'Find what you saved. Move it only when you say so.', refresh:'↻ Refresh', storageRetry:'Retry this write', welcomeEyebrow:"LET'S GET STARTED", welcomeTitle:'Start by allowing bookmark access.', welcomeText:'Chrome asks for read and change together. This extension still will not move or delete anything unless you confirm. You can say no and decide later. Import stays in Chrome’s bookmark manager and only adds bookmarks. The count appears here after you allow access. This card stays until then, and it does not come back on the next open once access is allowed.', allowBookmarks:'Allow bookmark access', notNow:'Not now', welcomeDeclined:'Nothing was changed. Allow bookmark access above when you want the library. An import in Chrome still only adds bookmarks, but this page cannot count them until you allow access. Folder rules already saved stay, and this card still counts them. The welcome card stays until then.', welcomeNote:'No analysis or upload starts automatically. Folder rules already on this device stay, and this card counts them without listing folders until you allow bookmark access. You can revoke bookmark access under Your data in Settings. An update keeps notes, rules and saved settings already on this device. The first open after an update does not analyze or upload anything.', scopeLabel:'YOUR SCOPE', scope:'Look at', scopeHint:'The whole library, or one folder and everything inside it.', localOnly:'Local by default', libraryEyebrow:'YOUR COLLECTION', libraryTitle:'The library', librarySubtitle:'Browse the folder you picked. A search looks through everything you saved.', quickAddLabel:'This page', quickAddTitle:'Title', quickAddFolder:'Folder', quickAddSave:'Save', quickAddCancel:'Cancel', quickAddMissing:'Not saved', quickAddSaved:'Saved', quickAddBlocked:'This page cannot be saved', quickAddDuplicate:'Already saved. Nothing new was added.', quickAddDone:'Saved in {folder}.', quickAddCanceled:'Nothing was added.', searchPlaceholder:'Search titles, addresses, folders, notes, summaries or tags', newOnly:'Added since access', organizeEyebrow:'A GENTLE TIDY-UP', organizeTitle:'Where should this go?', organizeSubtitle:'Each row says where we would put it. Move it, or skip it. Nothing moves until you say so.', organizeRuleTitle:'Why these suggestions', organizeRuleText:'If most bookmarks from the same site already live in one folder, we suggest that folder. It is a simple guess, not an understanding of the page. Nothing moves on its own.', emptyFolderTitle:'Empty folders', emptyFolderText:'These folders have nothing in them. Hide this and Not empty only hide the suggestion. Delete empty folder removes it after you continue, and you can put it back from activity.', emptyFolderConfirm:'Noted', emptyFolderIgnore:'Not empty', emptyFolderConfirmed:'Recorded. Nothing was changed in your bookmarks.', emptyFolderNone:'No empty folders here.', emptyFolderReason:'Empty folder · nothing will be deleted', healthEyebrow:'LINK CHECK', healthTitle:'Check your links', healthSubtitle:'A result is only a hint. It does not prove a site is gone, and this check never deletes a bookmark.', healthPrivacyTitle:'Before you check', healthPrivacyText:'Each check opens the site once, without cookies. The site can see your IP address. Query strings are left off. A login page or a block can look uncertain. A redirect is labeled as a redirect, not as a page you still need to review. Nothing is deleted.', checkLinks:'Check “{scope}”', permissionDeniedNote:'Without bookmark access, this library stays empty. An import in Chrome still only adds bookmarks, but this page cannot count them until you allow access. Click “Allow bookmark access” above to ask again.', permissionBlockedLibrary:'Bookmark access is off, so this list cannot read titles, addresses or folders. Nothing is listed. The bookmarks stay in Chrome, and nothing was changed. Click “Allow bookmark access” above. The same button brings this list back.', permissionBlockedOrganize:'Folder suggestions need bookmark access, so none are listed. Click “Allow bookmark access” above. Nothing was moved.', permissionBlockedDuplicates:'Duplicate groups need bookmark access, so none are listed. Click “Allow bookmark access” above. Nothing was removed.', permissionBlockedHealth:'Link check needs bookmark access, so no addresses are opened. Click “Allow bookmark access” above. Nothing was deleted.', permissionBlockedSettings:'Bookmarks are not allowed yet, so bookmark export, link check and analysis cannot read them. Analysis does not start, and the review inbox is not sent. The new-bookmark count comes back after you allow access. Language, sort, added-since-access, fetch page content and search engines can still be changed. Extension data can still be exported. Click “Allow bookmark access” above to try again.', permissionBlockedInbox:'Bookmark access is off, so saved suggestions cannot be matched to titles or addresses and none are listed. New bookmarks are not counted here until you allow access again. The saved list stays on this device. Click “Allow bookmark access” above. Nothing was moved.', permissionBlockedActivity:'Bookmark access is off, so this log cannot show which bookmark moved or was removed. The log itself stays on this device. Click “Allow bookmark access” above. Nothing was changed.', stop:'Stop', activityEyebrow:'ACTIVITY', activityTitle:'What you confirmed', activitySubtitle:'Each row is something you confirmed: a move or a removal, when it happened, and whether it can be undone. This page shows 100 at a time. At most 500 are kept. A row whose result still needs a look stays, and that row has no undo. An older finished row drops off when a new one is added. If the bookmark is no longer where this row says, undo is refused and nothing is moved. This list only records. It never changes a bookmark by itself.', backupTitle:'Export a Chrome bookmark backup before organizing', backupText:'Chrome menu → Bookmarks and lists → Bookmark manager → ⋮ → Export bookmarks. Undo is best-effort, not a full backup. Chrome import adds bookmarks rather than replacing your existing collection.', settingsEyebrow:'YOUR CHOICES', settingsTitle:'Settings & privacy', settingsSubtitle:'Add an AI service if you want one. Everything else can wait.', searchSettingTitle:'Search-page reminders', searchSettingText:'Show saved links that contain every word as written, and mark exact link matches on the selected search pages. A word with letters left out stays in the library and is not shown here. This is not search by meaning, and it does not use or delete an index.', searchPrivacy:'Requires access to the selected search engines. The search term and result links are matched on this device. The page can read displayed bookmarks. Links with query parameters or fragments are omitted, and a hidden folder stays hidden. A word with letters left out stays in the library. Titles, folders and paths may still be sensitive. The page may change and matches can be incomplete.', searchStatusOn:'Search-page reminders: on', searchStatusOff:'Search-page reminders: off', permissionBookmarksOn:'Bookmarks: allowed', permissionBookmarksOff:'Bookmarks: not allowed', permissionSitesOn:'Websites: allowed for link check or analysis', permissionSitesOff:'Websites: not allowed yet. Link check asks before it opens an address.', permissionSearchOn:'Search pages: {engines}', permissionSearchOff:'Search pages: not allowed', aiTitle:'Connect an AI service', aiText:'Optional. Fill in the address, model and key, then test. Nothing is sent until you ask.', aiEndpoint:'API base URL', aiModel:'Model', aiKey:'Key (this page only)', aiPrivacy:'The key stays on this open page and is never saved. Testing sends one fake bookmark, not yours.', runAi:'Analyze the first 20 in scope', dataTitle:'Your data', shortcutTitle:'Keyboard shortcut', shortcutAssigned:'This Chrome profile opens Bookmark Companion with {shortcut}.', shortcutEmpty:'This Chrome profile has no shortcut for Open Bookmark Companion yet.', shortcutUnknown:'The shortcut for this Chrome profile could not be read.', shortcutSteps:'Open chrome://extensions/shortcuts, find Bookmark Companion, and set Open Bookmark Companion. A profile that was installed before this shortcut was suggested does not pick it up on its own. Alt+Shift+B is reserved by Chrome for the bookmarks bar.', shortcutOpen:'Open the shortcuts page', shortcutCopy:'Copy the shortcuts page address', shortcutCopied:'Copied. Paste it into the address bar.', shortcutCopyFailed:'Could not copy it. Type chrome://extensions/shortcuts into the address bar.', copyLink:'Copy link', copyTitle:'Copy title', bookmarkCopied:'Copied. The bookmark was not changed.', bookmarkCopyFailed:'Could not copy it. Clipboard access was denied, so nothing was copied. The bookmark was not changed.', shortcutOpenFailed:'Could not open the shortcuts page. Type chrome://extensions/shortcuts into the address bar.', dataText:'Export extension data copies notes you wrote, AI summaries and tags, check results, move history, protection rules and saved provider profiles. A saved profile that includes a key is left out, and the key is not written. It is not the whole bookmark library. Export bookmarks (HTML) has the titles, addresses, folders and dates in the current scope, and does not include these notes, summaries or tags. A repeated address is written once for each bookmark, in its own folder. The file name includes the local date and time. Exporting does not change duplicate groups. It does not include the search-by-meaning index, which duplicate you chose to keep, or which groups you selected. Language, sort, fetch page content and search engines stay on this page and are not written in either file. Import bookmarks (HTML) reads a Netscape bookmark file on this page. An empty file, a file that is not bookmarks, a file that cannot be read, and a file larger than 8 MB are named and do not change the library. Importing a readable HTML file adds bookmarks and does not change those. This page cannot read the extension data file back in. Exporting does not change duplicate groups. Delete extension data removes those notes and summaries, check results, activity, the analysis job, the local search-by-meaning index, dismissed empty-folder rows, saved review views and custom local presets. The confirmation counts each of those. Delete notes and summaries, delete folder rules, and delete saved profiles each ask on their own and leave the other two. It does not remove Chrome bookmarks, protection rules, saved profiles, the access baseline, language, sort, fetch page content or search settings. The key is never stored. Delete index removes only the index for the address and model filled in now. Removing the extension deletes notes, check results, activity, protection rules, saved profiles, review views, local presets and the search-by-meaning index. Chrome bookmarks stay. Updating keeps that extension data. The first open after an update does not analyze or upload anything.', exportData:'Export extension data', exportBookmarks:'Export bookmarks (HTML)', exportBookmarksCsv:'Export bookmarks (CSV)', metaBookmarkCsv:'This CSV has {bookmarks}. Each row is one bookmark, with its title, address and folder. It does not contain notes, summaries or tags. A repeated address is written once for each bookmark. This page cannot import a CSV file, and this export does not change bookmarks. The file is {file}.', importBookmarks:'Import bookmarks (HTML)', importFaultEmpty:'This file is empty, so nothing was imported. The library count stays {count}.', importFaultBad:'This file is not a bookmark file, so nothing was imported. The library count stays {count}.', importFaultRead:'This file could not be read, so nothing was imported. The library count stays {count}.', importFaultLarge:'This file is larger than 8 MB, so nothing was imported. The library count stays {count}.', importFaultPartial:'Import stopped while writing. {written} already added, and nothing after that was added. The library now has {count}. This cannot be undone here.',  exportBookmarksScoped:'Export “{scope}” (HTML)', exportBookmarksName:'bookmarks.html', metaBookmarkExport:'This HTML file has {bookmarks} and {folders}. It contains bookmark titles, addresses, folders and dates. It does not contain notes, AI summaries or tags. A repeated address is written once for each bookmark. The file name includes the local date and time. Exporting does not change duplicate groups. Language, sort, fetch page content and search engines stay as they are and are not in this file. Chrome import adds these bookmarks. It does not merge or replace what is already there, and it does not change language, sort, fetch page content or search engines. Importing the file again counts those added bookmarks in duplicate groups. The file is {file}. Keep it safe.', revoke:'Revoke bookmark access', footerLeft:'Made for the things worth saving.', all:'All bookmarks', bookmarks:'Bookmarks', folders:'Folders', duplicates:'Duplicate groups', recent:'Added since access', results:'suggestions', noBookmarks:'Nothing in this folder yet.', noSuggestions:'Nothing to tidy in this view. A bookmark that cannot be moved or removed is left out of this list.', noChecks:'No checks in this scope yet.', noActivity:'Nothing confirmed yet. Moves and removals you confirm will show up here. When every one has been undone, this list is empty again.', sameDomain:'same-domain bookmarks in this folder', aiSuggested:'AI suggested folder · based on title and URL only', suggestionFolderGone:'That suggested folder is no longer here. This row is not replaced by another suggestion, and nothing was moved.', suggestionFolderProtected:'That suggested folder cannot be moved or removed. Accept does not move this one there, and this row does not switch to the site guess. Nothing was moved.', suggestionAlreadyThere:'That suggested folder is the one this bookmark is already in. Nothing was moved, and this row does not switch to the site guess.', move:'Move here', confirmMove:'Move this bookmark?', titleLabel:'Title', confirmActionProceed:'Continue', confirmLanguage:'中文', from:'From', to:'To', moved:'Bookmark moved.', moveError:'Could not move this bookmark. It may have changed or be managed.',moveSameFolder:'This bookmark is already in that folder. Nothing was moved.',moveFolderRenamed:'That folder was renamed. Nothing was moved. Refresh, then choose the name it has now.',moveIntoChild:'That folder is inside the current one. The bookmark moves there only after you continue.',batchReasonSameFolder:'This bookmark is already in that folder, so it stayed put.',batchReasonFolderRenamed:'That folder was renamed, so this one stayed put.',emptyFolderDelete:'Delete empty folder',emptyFolderDeleteTitle:'Delete this empty folder?',emptyFolderDeleteBody:'This deletes the empty folder. Empty folders inside it go with it. There is no bookmark to delete. It is deleted only after you continue. You can put the folder back from activity if the folder above it is still there.',emptyFolderDeleted:'Empty folder deleted. You can put it back from activity if the folder above it is still there.',emptyFolderNotEmpty:'That folder is not empty now. Nothing was deleted.',emptyFolderGone:'That folder is no longer here. Nothing was deleted.',emptyFolderProtected:'That folder cannot be moved or removed now, so it was not deleted.',emptyFolderRestored:'The empty folder is back.',emptyFolderRestoreFailed:'The folder above it is no longer here, so this empty folder was not put back.',emptyFolderUndo:'You can put this empty folder back if the folder above it is still there, even after a rename. A deleted parent is not recreated.',putFolderBack:'Put folder back',emptyFolderRemoved:'Removed the empty folder “{title}”', moveTargetMissing:'That folder is no longer here. Nothing was moved. Refresh, then choose another folder.', moveSelectionMissing:'One bookmark in this selection is no longer where it was. Nothing in this batch was moved. Refresh, then choose again.', batchReasonSourceChanged:'This bookmark was deleted or moved before this batch reached it, so it stayed out of the move.',batchReasonFolderMissing:'That folder is no longer here, so this one stayed put.',batchReasonProtected:'This one or its folder cannot be moved or removed now, so it stayed put.',batchReasonManaged:'That folder is managed by Chrome, so this one stayed put.',batchReasonCancelled:'This one was not moved. The batch stopped before it.', batchReasonStopped:'This one was not started. An earlier move still needs a look.', batchReasonUncertain:'This move needs a look in the activity log before another one starts.', batchReasonSkipped:'This one stayed put.', undo:'Undo', undone:'Undone', undoConflict:'Cannot undo: the bookmark is not where this row says, or the folder changed. Nothing was moved. Please review it yourself.',undoRemoveConflict:'Cannot undo this removal: the bookmark is not where this row says, or the folder changed. Nothing was restored. Please review it yourself.', removed:'Removed “{title}”', restored:'Restored', restore:'Restore', canceled:'Nothing was changed.', permissionDenied:'Permission was not granted. Nothing was changed. Use the same button to ask again.', enabled:'Enabled · turn off', disabled:'Enable search reminders', searchNeedsRestart:'Search reminders are off on pages. Turn them on again above. Bookmarks were not changed.', confirmSearch:'Enable reminders on the selected search pages?\n\nThose pages can read the bookmark titles, folders and paths shown there. Every word has to appear as written on this device. A word with letters left out stays in the library. Links with query parameters are not shown, and a hidden folder stays hidden.', searchEnabled:'Search reminders enabled. Refresh open search pages to use them.', searchDisabled:'Search reminders are off. Refresh an open search page and its reminder goes away. Bookmarks were not changed. Turn reminders back on from Settings when you want them. This page is “{page}”. Changing page or language rewrites this page.', grantError:'Could not request permission. Nothing started.', noData:'No bookmarks in this scope.', confirmHealth:'Check links in “{scope}”?\n\nThis pass will look at {count}. Each site is opened once, without cookies, so it can see your IP address. Nothing is deleted. Added since access does not narrow this check. A library search does not narrow this check either. The search text stays, and the search count is not this check. A new bookmark in Review inbox is included only when it is in this folder. An older bookmark in the same folder is opened too unless it already has a result or must not be contacted. After a move, that saved result still follows the bookmark in Review inbox. Undo keeps the same result.', confirmHealthProceed:'Continue the check', healthPermissionDenied:'Site access was not allowed, so this check does not start. This scope has {count}. No address is opened and nothing was deleted. Ask again with the same check button. Websites stay not allowed until then.', checking:'Checking links', checked:'Check finished', stopped:'Check stopped', reachable:'Responded', uncertain:'Uncertain', failed:'Could not reach', skipped:'Skipped: unsupported or local address', status:'HTTP', confirmRevoke:'Revoke access to Chrome bookmarks?\n\nBookmarks stay in Chrome. The library, suggestions and link check go empty until you allow access again. Search-page reminders turn off with this, including marks already on open search pages after you refresh them.', revoked:'Bookmark access is off, so titles, addresses and folders cannot be read. Nothing was moved or deleted. Saved suggestions and the activity log stay on this device, but their bookmark rows stay hidden until you allow access again. Search-page reminders are off; refresh an open search page to clear its marks. The welcome card is back. Use Allow bookmark access on it. This page is “{page}”. Changing page or language rewrites this page.', exportName:'bookmark-companion-data.json', exportDuplicatesUnchanged:'Exporting did not change duplicate groups. The file still shows the groups from then: {count}. This scope now has {now}. The HTML file lists a repeated address once for each bookmark and does not include notes, summaries, tags or which bookmarks cannot be moved or removed. Those notes, summaries and tags stay on the bookmarks here, and extension data has them. Extension data does not include which one you chose to keep. The file is from a scope that then had {notes} with a note or tag, and {protected} that cannot be moved or removed. That scope then had {broken} broken {brokenMark}, {marked} marked to look at again. The HTML file does not include a broken mark or a look-again mark. Those stay on the bookmarks here, and extension data has them. A new bookmark does not get one. Exporting did not change those. Language, sort, fetch page content and search engines stayed as they were and are not in either file. Importing that HTML file again adds bookmarks without those notes or tags, and a new bookmark is not protected on its own unless it lands in a folder that already has a rule. Duplicate groups are counted again for this scope after that import.', exportFilterRelation:'{relation} A search word and added-since-access only change the list. They do not change this export. Switching language rewrites this sentence for the folder you are looking at.', importPickerBlocked:'The file chooser could not be opened, so nothing was imported. The library count stays {count}. An empty file, a file that is not bookmarks, a file that cannot be read, and a file larger than 8 MB are named separately.', exportUnconfirmed:'The name is {file}. If the download list does not show that name, the file may not have been saved. This bookmark export has {bookmarks} and {folders}. A bookmark HTML file has titles, addresses, folders and dates, not notes, summaries or tags. A repeated address is written once for each bookmark. An extension data file has those notes, summaries and tags, not which duplicate you chose to keep, and cannot be read back on this page. Neither file has language, sort, fetch page content or search engines, and those stay as they are. Exporting does not change duplicate groups.', aiConfirm:'Send the first 20 bookmarks in this scope, plus the available folder names, to your selected AI provider?\n\nAnything past 20 is not sent this time and no result is saved for it. Full bookmark URLs (including query strings), titles and folder names may contain private information. The provider may retain or process them under its own policies. No page content is sent.', aiWorking:'Analyzing…', aiDone:'Analysis saved locally. Summaries are inferences, not verified page contents.', aiError:'Analysis failed. Check the provider settings and permissions.', aiAddressInvalid:'That address is not a usable http(s) URL. Nothing was sent and no bookmark was changed. Fix the address, then try again.', aiFailTimeout:'The service took too long. Nothing was saved and no bookmarks were changed. Try again.', aiFailHttp:'The service returned an error. Nothing was saved and no bookmarks were changed. Check the address, model and key, then try again.', aiFailFormat:'The reply was not usable. Nothing was saved and no bookmarks were changed. Try again.', aiFailEmpty:'The service returned no suggestions. Nothing was saved and no bookmarks were changed. Try again, or skip this one.', aiFailFolder:'A suggested folder is not in this library. Nothing was saved and no bookmarks were changed. Try again.', aiFailNetwork:'The service could not be reached. Nothing was saved and no bookmarks were changed. Check the address, then try again.', aiNone:'No bookmarks in the selected scope.', summaryBasis:'AI inference from title and URL',markRecheck:'Mark for recheck',clearRecheck:'Clear recheck flag',recheckFlagged:'Marked for recheck',recheckCount:'marked for recheck',sourceExcerpt:'Source excerpt', loadMore:'Show more', manual:'Another folder', moveHistory:'Moved', alreadyUndone:'Undone', currentFolder:'Current folder', recentHint:'“Added since access” starts when this extension is allowed to read bookmarks. It is not the same as sorting by recently added.', healthHint:'Only public-looking HTTP(S) URLs are checked; redirects are not followed.', scopeResults:'bookmarks', update:'Updated', aiOriginDenied:'Provider access was not granted. Nothing was sent. Use the same button to ask again.', searchNoPermission:'Allow bookmark access first.', noMatching:'No bookmarks match that search. Try another word, or clear the search to see this folder.', libraryEmptySearch:'No bookmarks match that search. Try another word, or clear the search to see this folder. Arrow keys do not select a row until a result is listed. A shorter word stays in the library only.', libraryEmptySearchRecent:'No bookmarks match that search among ones added since access. Try another word, clear the search, or clear “Added since access”. Arrow keys do not select a row until a result is listed. A shorter word stays in the library only.', libraryEmptyFolder:'Nothing in this folder yet.', libraryEmptyBare:'This folder is empty. There are no bookmarks or folders inside it.', libraryEmptyRecent:'Nothing here was added after bookmark access was allowed. Clear “Added since access” to see the rest.', libraryEmptyNested:'No bookmarks in this folder. It only contains empty folders. Look under Organize for empty-folder notes.', libraryEmptyAll:'Nothing saved yet. Add or import a few in Chrome, then refresh. Bookmark access is already on.', emptyLibraryGuide:'The library has 0 bookmarks. Nothing was moved or deleted. Add or import a few in Chrome, then refresh, and this page will show them. Import bookmarks is under Your data in Settings. Organize, duplicates, review, link check and activity stay empty until then. Link check does not open an address.', libraryCountShown:'Showing {shown} of {total}', libraryListed:'Listed {listed} of {matched}', libraryScopeCount:'In “{scope}”: listed {listed} of {matched}. Showing {shown} of {total}.', libraryProtectedCount:'{count} in this filter cannot be moved or removed. Those stay if you move the rest.', moveProtectedLeftOut:'{folder} cannot be moved or removed, so it is left out of this list. Nothing was moved.', moveProtectedLeftOutMany:'{folder} cannot be moved or removed, so those {count} are left out of this list. Nothing was moved.', searchMoveShown:'Move the ones listed here', searchMoveTitle:'Move the listed results?', searchMoveBody:'{movable} can move. {protected} cannot be moved or removed and stay. The list below shows {shown}. {hidden} more are not listed. Nothing moves until you continue.', searchMoveDone:'Moved {moved}. Left {left}, which cannot be moved or removed. The search stays, and the results list what moved and what stayed.', searchMoveNone:'Nothing listed here can be moved. {protected} cannot be moved or removed and stay.',searchMoveNewFolder:'New folder',searchMoveNewFolderNeed:'Type a folder name first. Nothing was moved.',searchMoveFolderTaken:'A folder with that name is already here. Nothing was moved.',searchMoveFolderRenamed:'Moved {moved}. That folder was renamed while these were selected. Nothing more was moved. Refresh, then choose the name it has now. {protected} that cannot be moved or removed stay.',searchMoveStopped:'Moved {moved}. The rest were not moved. {protected} that cannot be moved or removed stay. The search stays.',searchDeleteShown:'Delete the ones listed here',searchDeleteTitle:'Delete the listed results?',searchDeleteBody:'This removes {removable} from Chrome. {protected} cannot be moved or removed and stay. The list below shows {shown}. {hidden} more are not listed. At most {max} at a time. Nothing is removed until you continue.',searchDeleteTooMany:'{count} selected. At most {max} can be removed at once. Clear the search or show fewer. Nothing was removed.',searchDeleteNone:'Nothing listed here can be removed. {protected} cannot be moved or removed and stay.',searchDeleteDone:'Removed {removed}. Left {left}, which cannot be moved or removed. The search stays. Duplicate groups now: {groups}.',searchDeleteStopped:'Removed {removed}. The rest were not removed. {protected} that cannot be moved or removed stay. The search stays. What was removed can be restored from activity.',searchDeleteCap:'The ones listed here can be removed after you continue. At most {max} at a time. A search does not remove bookmarks by itself.',searchBatchUndoTitle:'Undo this batch of {count}?',searchBatchUndoBody:'This puts {count} back together. {protected} cannot be moved or removed and stayed. The list below shows {shown}. {hidden} more are not listed. Nothing goes back until you continue.',searchBatchUndoButton:'Undo this batch of {count}',searchBatchRestoreButton:'Put this batch of {count} back',searchBatchUndoDone:'Put this batch of {count} back. {protected} cannot be moved or removed and stayed. {left} could not go back.',searchBatchUndoNone:'This batch cannot be undone together. Nothing was put back.',searchTagShown:'Add a tag to the ones listed here',searchTagLabel:'Tag',searchTagNeed:'Type a tag first. Nothing was tagged.',searchTagTitle:'Add this tag to the listed results?',searchTagBody:'This adds “{tag}” to {ready}. {already} already {alreadyVerb} it and {alreadyVerb} their own spelling. {protected} cannot be moved or removed, so they are not tagged. The list below shows {shown}. {hidden} more are not listed. At most {max} at a time. Nothing is tagged until you continue.',searchTagTooMany:'{count} can take this tag. At most {max} at a time. Nothing was tagged.',searchTagNone:'Nothing listed here can take a tag. {protected} cannot be moved or removed and stay untagged.',searchTagFull:'One listed result already has 8 tags, so this tag was not added to any of them.',searchTagLong:'That tag is over 40 characters, so nothing was tagged.',searchTagDone:'Added “{tag}” to {added}. {already} already had it. Left {left} untagged, because they cannot be moved or removed. The search stays. A later analysis does not replace these tags.', libraryNarrow:'Search or pick a folder to see fewer.', libraryRemaining:'{remaining} more not listed', batchMoveTitle:'Move {count}?', batchMoveBody:'{count} can move. {left} cannot be moved or removed and stay. {blockedLine} The list below shows {shown} of the ones that can move. {hidden} of those are not listed. Nothing moves until you continue. At most {max} at a time.',batchSkipShown:'Skip suggestions listed here',batchSkipShownDone:'Skipped {count}. {left} cannot be moved or removed and were not in this list. The skipped ones stay where they are and will not be suggested again.',batchCancelLeft:'Nothing was moved. {left} cannot be moved or removed and stay where they are. {blockedLine} The other selected suggestions stay selected.', batchMoveTooMany:'{count} selected. At most {max} can move at once. Clear some, or move this batch and look again. Nothing was moved.', batchMoveDone:'Moved {moved}. Skipped {skipped}.',batchMoveStillSelected:'{count} were not moved and stay selected.',batchUndoTitle:'Undo this batch of {count}?',batchUndoBody:'This batch moved {moved}. These {count} can go back, newest first. {protected} stayed because they cannot be moved or removed, and this undo does not move them. The list below shows {shown} of the ones that can go back. {hidden} of those are not listed. One that is no longer where this batch put it is left there. Nothing else is moved. At most 500 records are kept, so an older row from this batch may already be gone.',batchUndoButton:'Undo this batch',batchUndoDone:'This batch moved {moved}. Put {done} back. Left {left} where they are. {protected} cannot be moved or removed and stayed. This undo did not move those.',batchUndoNone:'Nothing in this batch could be put back. Bookmarks were not moved.',pendingAfterMove:'A saved link result still belongs to this bookmark after the move. Duplicate groups use the folder it is in now.',batchDuplicateMove:'This batch moved {moved}. Duplicate groups in this scope went from {before} to {after}. {entered} joined a group here. {left} left a group here. {split} left a group and joined one here. Moving does not remove a bookmark. Undo puts them back and counts this scope again.',linkResultUnchanged:'The ones that were not moved keep the same saved link result.',linkResultRestored:'Put back. The saved link result is the one from before the move.', batchMoveResult:'Moved {moved}. Skipped {skipped}. One move still needs a look. {stopped} were not started, and nothing after that one was moved.', emptyHideShown:'Hide the folders shown here', emptyFolderBatchConfirmed:'{count} hidden. Nothing was deleted.', emptyFoldersLeft:'{remaining} not listed. Show more, or pick a folder.', librarySortLabel:'Sort', librarySortRecent:'Recently added', librarySelectPage:'Select this page', libraryUnselectPage:'Unselect this page', libraryInvertPage:'Invert this page', libraryMoveSelected:'Move selected', libraryMoveNone:'Select the rows to move first. Nothing was moved.', librarySortTitle:'By title', librarySortFolder:'By folder', librarySortPaused:'Results follow the closest match, not Recently added, By title, or By folder. Clear the search to use that order again. A word with one letter wrong still matches in the library only.', libraryMatchIn:'Matched', libraryMatchFolder:'folder', libraryGroupFolders:'Folders', libraryGroupBookmarks:'Bookmarks', libraryKeyboardHint:'Arrow keys select a result. Enter opens it.', progressDone:'Done', warningLarge:'This run checks the first 500 eligible bookmarks. The rest are not opened and keep whatever result they already have.', healthFilterAll:'All results', healthFilterFailed:'Did not open', healthFilterOk:'Reachable', healthFilterReview:'Check again yourself', healthFilterSkipped:'Skipped', healthFilterWaiting:'Not checked this time', healthFilterRedirect:'Redirected', healthCountLine:'Listed {shown} of {total} in this filter', healthScopeLine:'Saved checks: {total}. This filter: {filter}.', healthBreakdown:'Reachable {ok}. Did not open {failed}. Check again yourself {review}. Redirected {redirect}. Skipped {skipped}. Not checked this time {waiting}.', healthNext:'Next: use the filters to see one kind, or check this folder again. A check does not delete a bookmark.', healthSearchFailed:'This filter has {count} that did not open. The search lists {search}. The search text stays, and this filter is not the search count.', healthDeleteShown:'Select listed', healthDeleteSelected:'Remove selected', healthDeleteTitle:'Remove these {count}?', healthDeleteBody:'This removes {count} from Chrome. At most {max} at a time. Link check itself does not delete a bookmark. One that was already deleted or moved is skipped. The others can still be removed.', healthDeleteScope:'This filter has {selected} selected. {removable} can be removed. {skipped} cannot be moved or removed and stay. The other results in this filter stay. After this, this scope recounts.', healthDeleteTooMany:'{count} selected. At most {max} can be removed at a time. Choose fewer. Nothing was removed.', healthDeleteDone:'Removed {count} from this filter. Skipped {skipped} that cannot be moved or removed. The other results stay. This check did not remove them. You confirmed the removal. This scope now has {scope}. Saved checks: {checks}. Duplicate groups: {groups}.', healthDeleteRestored:'Restored this one. This scope now has {scope}. Saved checks: {checks}. Duplicate groups: {groups}. Folder suggestions: {suggestions}. The note, tags and link mark come back with it. This check did not open an address again.', healthDeleteCap:'Ones that did not open can be selected and removed. At most {max} at a time. Link check itself does not delete a bookmark.', healthOpen:'Open', healthRetry:'Try this one again', healthRemove:'Remove bookmark', healthRemoveTitle:'Remove this bookmark?', healthRemoveBody:'This deletes it from Chrome. The link check itself never deletes a bookmark. The note, summary and tags stay with this bookmark and come back only if you restore it. If this bookmark was deleted or moved before you continue, nothing is removed.', healthRemoved:'Removed. You can restore this one from activity if that folder is still there.', healthSearchRemove:'This removes it from Chrome. The search and the filters stay, and this row leaves the results. The note, summary and tags stay with this bookmark and come back only if you restore it. A bookmark that cannot be moved or removed is not deleted. You can put a removed one back from activity, and the search lists it again.', healthSearchProtected:'This one cannot be moved or removed, so it was not deleted. The search stays, and this row stays in the results.', healthSearchRemoved:'Removed from these search results. The search stays. You can put it back from activity.', healthSearchRestored:'Restored. The search stays, and this bookmark is listed again.', healthRemoveBlocked:'This one was deleted or moved, so nothing was removed from here.', healthRetryWorking:'Checking this one again. The other results stay.', healthKept:'Results stay on this device. Switching pages, refreshing, or reopening keeps them. This check did not delete a bookmark.', healthAlreadyRunning:'A check is already running. This click did not start another one. This check did not delete a bookmark.', metaExport:'This JSON file has {notes} with a note, {summaries} with a summary and {tags} with tags. Saved checks: {checks}. Activity records: {activity}. Folder rules: {rules}. Saved profiles: {profiles}. A profile that includes a key is left out, and the key is not written. Left out for that reason: {omitted}. Entries that could not be read are left out too: {badNotes} notes, {partialNotes} notes that kept only the readable fields, {badChecks} checks, {badActivity} activity records, {badRules} folder rules, {badProfiles} saved profiles and {badAnalysis} analysis jobs. Those counts are not included above. Bookmarks stay in Chrome and are not in this file. Move history includes the title and address from that move. It does not include the search-by-meaning index, which duplicate you chose to keep, or which groups you selected. It is not the whole bookmark library. Language, sort, fetch page content and search engines are not in this file and stay as they are. Exporting this file does not change duplicate groups. The file name includes the local date and time. This page cannot read that file back in, and importing an HTML bookmark file does not change language, sort, fetch page content or search engines. The file is {file}. Keep it safe.', checkError:'Unable to check links.', allFolders:'Folders', permissionMissing:'Please allow bookmark access first.',
    brandTag:'BOOKMARKS, KEPT SIMPLE',moveGroupTitle:'Suggested moves',skipSuggestion:'Not now',suggestionSkipped:'Skipped. It stays where it is and will not be suggested again.',suggestionLead:'Put it in',changeFolder:'Change folder',emptyDismiss:'Hide this',inboxManage:'Save or rename a view',aiKeyNote:'The key stays in this open page only. It is not saved.',aiPresets:'Saved setups',advancedTitle:'Advanced',advancedText:'You can ignore this. Search, tidy-up and link check work without it.',aiAnalyzeTitle:'Ask AI about bookmarks',aiAnalyzeText:'Sends titles and full addresses to the service above. You confirm before anything is sent.',testNeedsSetup:'Fill in whichever is empty. Nothing was sent.',
    analysisNeedsSetup:'Fill in whichever is empty above, then analyze. Folder suggestions and search stay on this device and still work. Nothing was sent.',
  },
  zh: {
    navLabel:'主要页面', navCurrent:'当前页面', navLibrary:'书签库', navOrganize:'整理建议', navHealth:'链接检查', navActivity:'操作记录', navPreferences:'设置', navSettings:'设置与隐私', privateByDefault:'只在这台电脑上', sidebarPrivacy:'不经你确认，不会移动，也不会删除。', eyebrow:'让收藏重新清晰', appTitle:'让你的书签，再次被发现。', appSubtitle:'找到你收藏的网页。只有你点了，才会移动。', refresh:'↻ 刷新', storageRetry:'重试这次写入', welcomeEyebrow:'开始之前', welcomeTitle:'先允许访问书签。', welcomeText:'Chrome 会把读取和修改一起授权。即便如此，不经你确认，这个插件也不会移动或删除书签。可以先不授权。导入仍在 Chrome 的书签管理器里，只会追加。允许访问之后，这里才写出新增了多少条。欢迎卡会留到那时；一旦允许，下次打开不会再出现。', allowBookmarks:'允许访问书签', notNow:'暂时不用', welcomeDeclined:'没有改动。想看书签库时，再点上方「允许访问书签」。在 Chrome 里导入仍只会追加，但没允许之前，这一页数不出新增了多少条。已经保存的目录规则还在，欢迎卡仍会数出条数。欢迎卡会留到允许为止。', welcomeNote:'不会自动开始分析或上传。这台电脑上已有的目录规则会留着。欢迎卡会数出规则条数，但没允许访问之前列不出目录。你可以在设置与隐私的「你的数据」里点「撤销书签权限」。升级会留下这台电脑上已有的笔记、规则和设置。升级后第一次打开不会分析，也不会上传。', scopeLabel:'整理范围', scope:'看哪里', scopeHint:'全部书签，或某一个文件夹和里面的内容。', localOnly:'默认本地处理', libraryEyebrow:'你的收藏', libraryTitle:'书签库', librarySubtitle:'先看所选目录。输入关键词会搜索全部收藏。', quickAddLabel:'当前页', quickAddTitle:'标题', quickAddFolder:'目录', quickAddSave:'保存', quickAddCancel:'取消', quickAddMissing:'还没收藏', quickAddSaved:'已收藏', quickAddBlocked:'这一页不能收藏', quickAddDuplicate:'已经收藏，没有再添加。', quickAddDone:'已保存到「{folder}」。', quickAddCanceled:'没有添加。', searchPlaceholder:'搜索标题、网址、目录、笔记、摘要或标签', newOnly:'授权后新添加', organizeEyebrow:'轻松整理', organizeTitle:'这些书签放哪？', organizeSubtitle:'每一行都写着建议放进哪个文件夹。点移过去才会动，点不用就跳过。', organizeRuleTitle:'为什么会有这条建议', organizeRuleText:'同一个网站的书签大多已经放在某个文件夹时，就建议也放进去。这只是猜测，不代表看懂了网页。不会自己移动。', emptyFolderTitle:'空文件夹', emptyFolderText:'这些文件夹里什么都没有。不再提示和其实有内容都只是藏起这条提示。删除空目录要先确认，确认后才会删掉，之后可以在操作记录里放回去。', emptyFolderConfirm:'知道了', emptyFolderIgnore:'其实有内容', emptyFolderConfirmed:'已记录。书签没有任何改动。', emptyFolderNone:'这里没有空文件夹。', emptyFolderReason:'空文件夹 · 不会删除', healthEyebrow:'重新检查', healthTitle:'检查链接', healthSubtitle:'结果只是提示，不能说明网站没了。这次检查不会删除书签。', healthPrivacyTitle:'检查前请知悉', healthPrivacyText:'每条链接只打开一次，不带 Cookie。网站能看到你的 IP。网址里问号后面的内容不会带上。要登录或被拦住时，结果会标成待复查。发生跳转会单独标成跳转，不算待复查。不会删除书签。', checkLinks:'检查「{scope}」', permissionDeniedNote:'没有书签权限，这里看不到书签。在 Chrome 里导入仍只会追加，但没允许之前，这一页数不出新增了多少条。再点上方「允许访问书签」，就能重新申请。', permissionBlockedLibrary:'书签权限关着，这份列表读不到标题、网址和目录，所以一条都列不出来。书签仍留在 Chrome，没有改动。点上方「允许访问书签」。同一个按钮会把这份列表带回来。', permissionBlockedOrganize:'整理建议要先读到书签，现在列不出来。点上方「允许访问书签」。没有移动任何书签。', permissionBlockedDuplicates:'重复书签要先读到网址，现在列不出来。点上方「允许访问书签」。没有删除任何书签。', permissionBlockedHealth:'链接检查要先读到书签，现在不会打开任何网址。点上方「允许访问书签」。没有删除任何书签。', permissionBlockedSettings:'还没有允许访问书签，所以书签导出、链接检查和分析都读不到书签。分析不会开始，待处理也不会发送。新书签计数要等再次允许后才重数。语言、排序、授权后新添加、抓取网页正文和搜索引擎仍可以改。插件数据仍可以导出。点上方「允许访问书签」再试一次。', permissionBlockedInbox:'书签权限关着，待处理建议对不上标题和网址，所以现在列不出来。新书签要等再次允许后才在这里重数。建议还留在这台电脑上。点上方「允许访问书签」。没有移动任何书签。', permissionBlockedActivity:'书签权限关着，操作记录对不上是哪一条被移动或删除，所以现在列不出来。记录还留在这台电脑上。点上方「允许访问书签」。书签没有改动。', justNow:'刚刚', duplicateGroupCount:'显示 {shown} / {total} 组', duplicatesHow:'每一组先选留下的那一条。同标题、不同网址不会单独成组。完全重复和去掉追踪参数后的重复分开选，不会共用留下哪一条。勾上要一起处理的组，再确认。不确认就不会删除。', duplicateKeep:'留下这条', duplicateRemoveOthers:'删掉其余 {count} 条', duplicateRemoveTitle:'删掉这组里没选中的书签？', duplicateKept:'留下', duplicateRemoved:'删掉', duplicateWhere:'原位置', duplicateRemovedToast:'已删除 {count} 条。留下的那条还在原处。', duplicateRemovedKeptMeta:'留下的那条，笔记和标签还在这条上。', duplicateRemovedKeptNote:'留下的那条，笔记还在这条上。', duplicateRemovedKeptTags:'留下的那条，标签还在这条上。', duplicateRemovedDroppedMeta:'删掉的 {count} 条，笔记和标签也会并到留下的那条上。恢复那一条时，原来的还回到那一条。', duplicateRemovedDroppedNote:'删掉的 {count} 条，笔记还跟着那一条，只有恢复那一条才会回来。', duplicateRemovedDroppedTags:'删掉的 {count} 条，标签还跟着那一条，只有恢复那一条才会回来。', duplicateRemoveError:'这一组都没有删。有一条已经删掉或移走了。请刷新后再看。', duplicateNoneSelected:'先选一条留下，再处理这一组。', duplicateBusy:'这些组还在删除。等这一次完成，再处理下一组。', duplicateMore:'还有 {rest} 组不在这一页。点下方「加载更多」就能看到，没有删除任何书签。', duplicateKeepNewest:'这一页都留下最新的', duplicateKeepOldest:'这一页都留下最早的', duplicateKeptByAge:'这一页每一组都勾了{which}。还没有删除。确认后才会删。', duplicateOneAtATime:'可以一次处理多组。每一组都先选留下哪一条，也可以用这一页都留下最新的或最早的。确认时按组列出，一次最多 20 组。不确认就不会删除。', duplicateSelectGroup:'同时处理这一组', duplicateSelectedCount:'已选 {selected} / 这一页 {shown} 组', duplicateProcessSelected:'确认并处理所选 {count} 组', duplicateBatchTitle:'处理所选的 {count} 组？', duplicateBatchGroup:'第 {index} 组 · 留下 1 条，删掉 {remove} 条', duplicateBatchTooMany:'一次最多处理 {max} 组。先少选几组。', duplicateBatchNone:'先勾选要一起处理的组。', duplicateBatchOverlap:'这几组里有同一条书签。一次只处理不重叠的组，所以这次都没有删。', duplicateBatchPartial:'已处理 {done} 组，删掉 {count} 条。后面一组没能删完，其余组没有动。请看操作记录。', duplicateRemoveBlocked:'这一组里有不能动的书签，所以整组都不删。', duplicatePartial:'已删除 {count} 条。其余有一条已经删掉或移走，这一组剩下的就留下了。请看操作记录。', duplicateKeepNote:'留下的这条有笔记。删掉其余的不会删掉这篇笔记。', duplicateRemoveNote:'要删的里面有 {count} 条带着笔记。删掉之后，笔记会并到留下的那条上，恢复那一条时原来的笔记还在。', duplicateKeepTags:'留下的这条有标签。删掉其余的不会删掉这些标签。', duplicateRemoveTags:'要删的里面有 {count} 条带着标签。删掉之后，标签会并到留下的那条上，恢复那一条时原来的标签还在。', duplicateKeepSummary:'留下的这条有摘要。删掉其余的不会删掉这篇摘要。', duplicateRemoveSummary:'要删的里面有 {count} 条带着摘要。删掉之后，只有恢复那一条才会把摘要带回来。', duplicateProtectedNamed:'「{title}」不能移动或删除，所以这一组都不删。', duplicateProtectedHere:'这一组有 {count} 条不能移动或删除。不能删的会留着。只剩不能删的时，这一组不能删除。', duplicateProtectedRow:'不能移动或删除', duplicateProtectedOnly:'这一组只剩不能移动或删除的书签，所以不能删除。', duplicateBatchProtected:'所选里有 {count} 条不能移动或删除。含有这些的组都不会删。', stop:'停止', activityEyebrow:'操作记录', activityTitle:'你确认过的操作', activitySubtitle:'每一行写着做了什么、什么时候做的、还能不能撤销。移动和删除都会记在这里。这一页一次显示 100 条。最多留下 500 条。结果还没对完的会一直留着，这一行没有撤销。新的一条记上之后，更早且已经做完的那条会去掉。书签已经不在这一行写的位置时，撤销会被拒绝，书签不会被移动。这份记录只供查看，不会自己改书签。', backupTitle:'整理前请先导出 Chrome 原生书签备份', backupText:'Chrome 菜单 → 书签和清单 → 书签管理器 → ⋮ → 导出书签。撤销只能尽力恢复，不能代替备份；Chrome 导入书签通常会新增而不是覆盖现有收藏。', settingsEyebrow:'由你决定', settingsTitle:'设置与隐私', settingsSubtitle:'想用 AI 就填这一张卡。其他都可以以后再说。', searchSettingTitle:'搜索页面提醒', searchSettingText:'在所选搜索页面显示每个词都连着出现的收藏，并标记网址完全一致的结果。中间缺字的结果只留在库里，这里不显示。这不是按意思找，也不会使用或删除索引。', searchPrivacy:'需要访问所选搜索引擎。搜索词和结果链接只在这台电脑上匹配。网站可能读取页面上显示的书签内容。不展示带查询参数或片段的书签，已隐藏的目录也不会出现。中间缺字的结果只留在库里。标题、目录和路径仍可能包含敏感信息。页面结构变化可能导致匹配不完整。', searchStatusOn:'搜索页提醒：已开启', searchStatusOff:'搜索页提醒：已关闭', permissionBookmarksOn:'书签：已允许', permissionBookmarksOff:'书签：未允许', permissionSitesOn:'网站：已允许检查或分析', permissionSitesOff:'网站：还没允许。链接检查会先问，得到允许才会打开网址。', permissionSearchOn:'搜索页：{engines}', permissionSearchOff:'搜索页：未允许', aiTitle:'连接 AI', aiText:'可选。填地址、模型和密钥，再测一次连接。你不点，就不会发送。', aiEndpoint:'API 地址', aiModel:'模型名称', aiKey:'密钥（只在这个页面）', aiPrivacy:'密钥只留在当前打开的页面里，不会保存。测试连接只发送一条假书签，不会发送你的书签。', runAi:'分析范围内前 20 条', dataTitle:'你的数据', shortcutTitle:'快捷键', shortcutAssigned:'这个 Chrome 档案用 {shortcut} 打开 Bookmark Companion。', shortcutEmpty:'这个 Chrome 档案还没有给「打开 Bookmark Companion」分配快捷键。', shortcutUnknown:'读不到这个 Chrome 档案里的快捷键。', shortcutSteps:'打开 chrome://extensions/shortcuts，找到 Bookmark Companion，给「打开 Bookmark Companion」设快捷键。以前装过的档案不会自动用上后来建议的键。Alt+Shift+B 是 Chrome 用来聚焦书签栏的保留键。', shortcutOpen:'打开快捷键页面', shortcutCopy:'复制快捷键页面地址', shortcutCopied:'已复制。粘贴到地址栏即可。', shortcutCopyFailed:'没能复制。请在地址栏输入 chrome://extensions/shortcuts。', copyLink:'复制链接', copyTitle:'复制标题', bookmarkCopied:'已复制。书签没有改动。', bookmarkCopyFailed:'没能复制。剪贴板没有允许，所以什么都没有复制。书签没有改动。', shortcutOpenFailed:'没能打开快捷键页面。请在地址栏输入 chrome://extensions/shortcuts。', dataText:'导出插件数据会带上你写的笔记、AI 摘要和标签、检查结果、移动记录、保护规则和已保存的服务配置。带密钥的配置整段不写入，密钥也不会写进去。不是整份书签库。导出书签（HTML）才包含当前范围的标题、网址、目录和日期，不含这些笔记、摘要和标签。重复网址按每条书签各写一次，仍在各自的目录里。文件名带本机日期和时间。导出后重复组不变。不含按意思找的向量索引，也不含留下哪一条、勾了哪些组。语言、排序、抓取网页正文和搜索引擎留在这一页，两种文件都不写入。导入书签（HTML）会在这一页读取 Netscape 书签文件。空文件、不是书签文件、读不了的文件和超过 8 MB 的文件会另外说明，也不改书签库。能读的 HTML 再导入只追加书签，不会改这些。这个页面不能把插件数据文件再读回来。导出后重复组不变。清除插件数据会去掉这些笔记和摘要、检查结果、操作记录、AI 任务、按意思找的本地向量索引、已记下的空目录、保存的待处理视图和自定义本地预设。确认框会写出这次各有几条。清除笔记和摘要、清除目录规则、清除已保存的配置各自单独确认，清一项时另外两项还在。不会去掉 Chrome 书签、保护规则、已保存的配置、授权起点、语言、排序和搜索设置。密钥不会被保存。删除索引只去掉当前填的地址和模型那一份。卸掉插件会删掉笔记、检查结果、操作记录、保护规则、已保存的配置、待处理视图、本地预设和按意思找的索引。Chrome 书签还在。升级会留下这些插件数据。升级后第一次打开不会分析，也不会上传。', exportData:'导出插件数据', exportBookmarks:'导出书签（HTML）', exportBookmarksCsv:'导出书签（CSV）', metaBookmarkCsv:'这个 CSV 有 {bookmarks} 条。每一行是一条书签，有标题、网址和目录。不含笔记、摘要和标签。重复网址按每条书签各写一次。这个页面不能导入 CSV，这次导出也没有改书签。文件是 {file}。', importBookmarks:'导入书签（HTML）', importFaultEmpty:'这个文件是空的，所以没有导入。书签计数还是 {count}。', importFaultBad:'这个文件不是书签文件，所以没有导入。书签计数还是 {count}。', importFaultRead:'这个文件读不了，所以没有导入。书签计数还是 {count}。', importFaultLarge:'这个文件超过 8 MB，所以没有导入。书签计数还是 {count}。', importFaultPartial:'导入写到一半停下了。已经写入 {written}，后面的没有再写入。书签现在一共 {count}。这里不能撤销。',  exportBookmarksScoped:'导出「{scope}」（HTML）', exportBookmarksName:'bookmarks.html', metaBookmarkExport:'这个 HTML 有 {bookmarks} 条书签、{folders} 个目录。文件包含书签标题、网址、目录和日期。不含笔记、AI 摘要和标签。重复网址按每条书签各写一次。文件名带本机日期和时间。导出后重复组不变。语言、排序、抓取网页正文和搜索引擎保持原样，也不写入这个文件。用 Chrome 导入是追加，不会合并，也不会替换已经在的书签，也不会改语言、排序、抓取网页正文和搜索引擎。再导入这个文件后，新增的书签会计进重复组。文件是 {file}。请妥善保存。', revoke:'撤销书签权限', footerLeft:'为值得收藏的内容而作。', all:'全部书签', bookmarks:'书签', folders:'目录', duplicates:'重复链接组', recent:'授权后新添加', results:'条建议', noBookmarks:'这个目录里还没有书签。', noSuggestions:'这里没有需要整理的书签。不能移动或删除的不出现在这份建议里。', noChecks:'当前范围还没有检查结果。', noActivity:'还没有确认过的操作。你确认的移动和删除会出现在这里。全部撤销之后，这里会重新空着。', sameDomain:'条同网站书签保存在此目录', aiSuggested:'AI 推荐目录 · 仅依据标题和 URL', suggestionFolderGone:'建议的目录已经不在了。这一行不换成别的建议，书签没有移动。', suggestionFolderProtected:'建议的目录不能移动或删除。接受不会把这一条移进去，这一行也不改用同网站的猜测。书签没有移动。', suggestionAlreadyThere:'建议的目录就是这一条现在所在的目录。没有移动，这一行也不改用同网站的猜测。', move:'移过去', confirmMove:'确认移动此书签？', titleLabel:'标题', confirmActionProceed:'继续', confirmLanguage:'EN', from:'原位置', to:'目标位置', moved:'书签已移动。', moveError:'移动失败，书签可能已变化或受到管理策略限制。',moveSameFolder:'这条已经在这个目录里。没有移动。',moveFolderRenamed:'这个目录改了名。没有移动。刷新后，再选现在的名字。',moveIntoChild:'这是当前目录里面的子目录。点继续才会移进去。',batchReasonSameFolder:'这条已经在这个目录里，所以留在原地。',batchReasonFolderRenamed:'那个目录改了名，所以这一条留在原地。',emptyFolderDelete:'删除空目录',emptyFolderDeleteTitle:'删除这个空目录？',emptyFolderDeleteBody:'这会删掉这个空目录。里面的空目录会一起删掉。里面没有书签，所以不会删书签。点继续才会删除。如果上面的目录还在，可以在操作记录里放回去。',emptyFolderDeleted:'已删除空目录。上面的目录还在的话，可以在操作记录里放回去。',emptyFolderNotEmpty:'这个目录现在不是空的。没有删除。',emptyFolderGone:'这个目录已经不在了。没有删除。',emptyFolderProtected:'这个目录现在不能移动或删除，所以没有删。',emptyFolderRestored:'空目录已放回。',emptyFolderRestoreFailed:'上面的目录已经不在了，所以没有把这个空目录放回去。',emptyFolderUndo:'如果上面的目录还在，可以把这个空目录放回去。上面的目录改名了也可以。上面的目录已经删掉的话，这里不会另找位置。',putFolderBack:'放回目录',emptyFolderRemoved:'删除了空目录「{title}」', moveTargetMissing:'这个目录已经不在了。没有移动。刷新后，再选另一个目录。', moveSelectionMissing:'这次选中的有一条已经不在原来的位置。这一批都没有移动。刷新后再选。', batchReasonSourceChanged:'这条在这一批轮到之前已经被删掉或移走，所以没有移动它。',batchReasonFolderMissing:'那个目录已经不在了，所以这一条留在原地。',batchReasonProtected:'这条或它的目录现在不能移动或删除，所以留在原地。',batchReasonManaged:'那个目录由 Chrome 管理，所以这一条留在原地。',batchReasonCancelled:'这一条没有移动。轮到它之前，这一批已经停下。', batchReasonStopped:'这一条没有开始。前面有一条移动还要对一下。', batchReasonUncertain:'这一条的结果还要对一下。先看操作记录，再移动后面的。', batchReasonSkipped:'这一条留在原地。', undo:'撤销', undone:'已撤销', undoConflict:'无法撤销：书签已经不在这一行写的位置，或目录变了。没有移动。请自己看一下。',undoRemoveConflict:'无法撤销这次删除：书签已经不在这一行写的位置，或目录变了。没有放回。请自己看一下。', removed:'已删除「{title}」', restored:'已恢复', restore:'恢复', canceled:'没有进行任何修改。', permissionDenied:'未获得权限。没有改动。还要的话，再点同一个按钮申请。', enabled:'已开启 · 点击关闭', disabled:'开启搜索提醒', searchNeedsRestart:'搜索页上的提醒没挂上。再点上方按钮重新开启。书签没有改动。', confirmSearch:'开启所选搜索页的提醒？\n\n这些页面能读到展示出来的书签标题、目录和路径。每个词都要在这台电脑上连着出现。中间缺字的结果只留在库里。带查询参数的链接不会展示，已隐藏的目录也不会出现。', searchEnabled:'搜索提醒已开启。请刷新已打开的搜索页面。', searchDisabled:'搜索页提醒已关闭。刷新已打开的搜索页后，提醒会消失。书签没有改动。想再用时，到设置里重新开启。现在停在「{page}」。切页面或切语言时按这一页重写。', grantError:'无法申请权限。没有开始。', noData:'当前范围没有书签。', confirmHealth:'检查「{scope}」的链接？\n\n这次会查看 {count} 条书签。每条网站只打开一次，不带 Cookie，所以对方能看到你的 IP。不会删除书签。勾选授权后新添加不会缩小这次检查。书签搜索也不会缩小这次检查。搜索词还留着，搜索条数不是这次检查的条数。待处理里的新书签，只有在这个目录里才会算进去。同一目录里更早的书签，只要还没有结果、也没有禁止访问网站，这次也会打开。移走之后，已保存的链接结果还跟着这条出现在待处理里。撤销后还是这一份结果。', confirmHealthProceed:'继续检查', healthPermissionDenied:'没有允许访问这些网站，所以这次检查不启动。当前范围有 {count} 条。没有打开任何网址，也没有删除。再点同一个检查按钮才会重新申请。在此之前网站仍是未允许。', checking:'正在检查', checked:'检查完成', stopped:'已停止检查', reachable:'网站有响应', uncertain:'结果不确定', failed:'无法访问', skipped:'已跳过：不支持或本地地址', status:'HTTP', confirmRevoke:'撤销 Chrome 书签权限？\n\n书签仍留在 Chrome。书签库、整理建议和链接检查会空着，直到你再次允许访问。搜索页提醒会一起关掉；已经打开的搜索页要刷新后，标记才会消失。', revoked:'书签权限已关掉，所以读不到标题、网址和目录。没有移动或删除书签。待处理建议和操作记录还留在这台电脑上，但里面的书签行要重新允许访问后才能再看。搜索页提醒已关闭，刷新已打开的搜索页后标记才会去掉。欢迎卡回来了。点上面的「允许访问书签」。现在停在「{page}」。切页面或切语言时按这一页重写。', exportName:'bookmark-companion-data.json', exportDuplicatesUnchanged:'导出没有改变重复组。文件里仍是当时的 {count}。这个范围现在是 {now}。HTML 里重复网址按每条书签各写一次，不含笔记、摘要、标签，也不写哪些不能移动或删除。那些笔记、摘要和标签还在这边的书签上，插件数据里有它们。插件数据不含留下哪一条。文件来自当时那个范围：有笔记或标签的是 {notes} 条，不能移动或删除的是 {protected} 条。当时那个范围失效 {broken} 条，其中 {marked} 条标了再查。HTML 不含失效标记，也不含再查标记。那些还在这边的书签上，插件数据里有。新书签不会得到这些标记。导出没有改这些。语言、排序、抓取网页正文和搜索引擎仍是原来的，两种文件都没有。再导入这个 HTML 后，新增的书签不带这些笔记或标签；新书签不会自己受保护，除非落在已有规则的目录里。语言、排序、抓取网页正文和搜索引擎也不改。再导入后，重复组按当前范围重数。', exportFilterRelation:'{relation} 搜索词和授权后新添加只改列表，不改这次导出。切语言时按正在看的目录重写这一句。', importPickerBlocked:'文件选择器打不开，所以没有导入。书签计数还是 {count}。空文件、不是书签文件、读不了的文件和超过 8 MB 的文件会另外说明。', exportUnconfirmed:'文件名是 {file}。如果下载列表里没有这个名字，文件可能没有保存。这次书签导出有 {bookmarks} 条书签、{folders} 个目录。书签 HTML 里有标题、网址、目录和日期，没有笔记、摘要和标签。重复网址按每条书签各写一次。插件数据文件里有这些笔记、摘要和标签，不含留下哪一条，这个页面读不回来。两种文件都没有语言、排序、抓取网页正文和搜索引擎，这些仍保持原样。导出后重复组不变。', aiConfirm:'向所选 AI 服务发送当前范围的前 20 条书签和可选目录名称？\n\n超过 20 条时，其余的这次不发送，也不会保存结果。完整书签 URL（包括查询参数）、标题和目录名称可能包含隐私数据。服务商可能按照其政策保存或处理数据。不会发送网页正文。', aiWorking:'正在分析…', aiDone:'分析结果已保存到本地。摘要只是推测，不是经过核实的网页内容。', aiError:'分析失败，请检查服务商设置和权限。', aiAddressInvalid:'这个地址格式不对，需要能用的 http 或 https 地址。没有发送任何请求，书签没有改动。改好地址再试。', aiFailTimeout:'等太久，没有回应。这次没有保存结果，书签没有改动。可以再试一次。', aiFailHttp:'服务返回了错误。这次没有保存结果，书签没有改动。请核对地址、模型和密钥后再试。', aiFailFormat:'返回的内容没法用。这次没有保存结果，书签没有改动。可以再试一次。', aiFailEmpty:'这次没有建议。这次没有保存结果，书签没有改动。可以再试一次，也可以先跳过。', aiFailFolder:'建议指向一个不存在的目录。这次没有保存结果，书签没有改动。可以再试一次。', aiFailNetwork:'连不上这个服务。这次没有保存结果，书签没有改动。请核对地址后再试。', aiNone:'当前范围没有书签。', summaryBasis:'AI 根据标题和 URL 推测',markRecheck:'标记待复查',clearRecheck:'取消待复查标记',recheckFlagged:'已标记待复查',recheckCount:'条已标记待复查',sourceExcerpt:'来源摘录', loadMore:'显示更多', manual:'换个文件夹', moveHistory:'已移动', alreadyUndone:'已撤销', currentFolder:'当前目录', recentHint:'「授权后新添加」从允许读取书签时开始记。它和按最近添加排序不是同一件事。', healthHint:'只检查看起来是公开地址的 HTTP(S) 链接，不跟随重定向。', scopeResults:'条书签', update:'已更新', aiOriginDenied:'未获得访问 AI 服务的权限。没有发送任何内容。还要的话，再点同一个按钮申请。', searchNoPermission:'请先允许访问书签。', noMatching:'没有找到匹配的书签。换个词，或清空搜索再看当前目录。', libraryEmptySearch:'没有找到匹配的书签。换个词，或清空搜索再看当前目录。还没有结果时，方向键选不中这一行。中间缺字的结果只留在库里。', libraryEmptySearchRecent:'授权后新添加的书签里没有匹配。换个词、清空搜索，或取消勾选「授权后新添加」。还没有结果时，方向键选不中这一行。中间缺字的结果只留在库里。', libraryEmptyFolder:'这个目录里还没有书签。', libraryEmptyBare:'这个目录是空的，里面没有书签，也没有文件夹。', libraryEmptyRecent:'这里没有授权之后新添加的书签。取消勾选「授权后新添加」就能看到其余的。', libraryEmptyNested:'这个目录里没有书签，只有空文件夹。空文件夹的说明在整理建议里。', libraryEmptyAll:'还没有书签。在 Chrome 里添加或导入几条，再点刷新，这里就会出现。书签访问已经允许。', emptyLibraryGuide:'书签库是 0 条。没有移动或删除。在 Chrome 里添加或导入几条，再点刷新，这里就会出现。导入书签在设置与隐私的「你的数据」里。在此之前，整理建议、重复书签、待处理和链接检查都是空的，操作记录也没有确认过的操作。链接检查不会打开网址。', libraryCountShown:'显示 {shown} / 共 {total}', libraryListed:'已列出 {listed} / 匹配 {matched}', libraryScopeCount:'范围「{scope}」：已列出 {listed} / 匹配 {matched}。显示 {shown} / 共 {total}。', libraryProtectedCount:'这个筛选里 {count} 条不能移动或删除。移动其余结果时，这几条会留着。', moveProtectedLeftOut:'{folder}不能移动或删除，所以不在这个列表里。这次没有移动。', moveProtectedLeftOutMany:'{folder}不能移动或删除，所以这 {count} 个不在这个列表里。这次没有移动。', searchMoveShown:'移动这里列出的', searchMoveTitle:'移动列出的这些结果？', searchMoveBody:'可以移动 {movable} 条。不能移动或删除的有 {protected} 条，会留着。下面列出 {shown} 条，还有 {hidden} 条没列出来。点继续才会移动。', searchMoveDone:'已移动 {moved} 条。不能移动或删除的 {left} 条留着。搜索词还在，结果里仍列出移动的和留下的。', searchMoveNone:'这里列出的都不能移动。不能移动或删除的有 {protected} 条，会留着。',searchMoveNewFolder:'新建目录',searchMoveNewFolderNeed:'先写下目录名。这次没有移动。',searchMoveFolderTaken:'这里已经有这个名字的目录。这次没有移动。',searchMoveFolderRenamed:'已经移动 {moved} 条。这些还选着时，那个目录改了名。后面的没有移动。刷新后，再选现在的名字。不能移动或删除的 {protected} 条留着。',searchMoveStopped:'已经移动 {moved} 条。后面的没有移动。不能移动或删除的 {protected} 条留着。搜索词还在。',searchDeleteShown:'删除这里列出的',searchDeleteTitle:'删除列出的这些结果？',searchDeleteBody:'这会从 Chrome 里删掉 {removable} 条。不能移动或删除的有 {protected} 条，会留着。下面列出 {shown} 条，还有 {hidden} 条没列出来。一次最多 {max} 条。点继续才会删除。',searchDeleteTooMany:'选了 {count} 条，一次最多删除 {max} 条。先把搜索收窄，或少列出一些。这次没有删除。',searchDeleteNone:'这里列出的都不能删除。不能移动或删除的有 {protected} 条，会留着。',searchDeleteDone:'已删除 {removed} 条。不能移动或删除的 {left} 条留着。搜索词还在。重复组现在 {groups} 组。',searchDeleteStopped:'已经删除 {removed} 条。后面的没有删除。不能移动或删除的 {protected} 条留着。搜索词还在。已经删掉的可以在操作记录里恢复。',searchDeleteCap:'这里列出的可以在确认后删除。一次最多 {max} 条。搜索本身不会删除书签。',searchBatchUndoTitle:'撤销这一批 {count} 条？',searchBatchUndoBody:'这会把 {count} 条一起放回去。不能移动或删除的 {protected} 条留着。下面列出 {shown} 条，还有 {hidden} 条没列出来。点继续才会放回。',searchBatchUndoButton:'撤销这一批 {count} 条',searchBatchRestoreButton:'放回这一批 {count} 条',searchBatchUndoDone:'放回了这一批 {count} 条。不能移动或删除的 {protected} 条留着。还有 {left} 条没能放回。',searchBatchUndoNone:'这一批不能一起撤销。这次没有放回。',searchTagShown:'给这里列出的加标签',searchTagLabel:'标签',searchTagNeed:'先写下标签。这次没有加。',searchTagTitle:'给列出的这些结果加上这个标签？',searchTagBody:'这会给 {ready} 条加上“{tag}”。{already} 条已经有这个标签，保留原来的写法。不能移动或删除的有 {protected} 条，不加标签。下面列出 {shown} 条，还有 {hidden} 条没列出来。一次最多 {max} 条。点继续才会加上。',searchTagTooMany:'可以加标签的有 {count} 条。一次最多 {max} 条。这次没有加。',searchTagNone:'这里列出的都不能加标签。不能移动或删除的有 {protected} 条，不加。',searchTagFull:'有一条已经有 8 个标签，所以这次一条都没有加。',searchTagLong:'这个标签超过 40 字，这次没有加。',searchTagDone:'已给 {added} 条加上“{tag}”。{already} 条本来就有。不能移动或删除的 {left} 条没有加。搜索词还在。以后的分析不会盖掉这些标签。', libraryNarrow:'用搜索或目录缩小范围。', libraryRemaining:'还有 {remaining} 条没列出', batchMoveTitle:'移动这 {count}？', batchMoveBody:'这次可以移动 {count} 条。另外 {left} 条不能移动或删除，会留着。{blockedLine}下面列出能移动的 {shown} 条，还有 {hidden} 条没列出来。点继续才会移动。一次最多 {max} 条。',batchSkipShown:'忽略这里列出的建议',batchSkipShownDone:'已忽略 {count} 条。另外 {left} 条不能移动或删除，本来就不在这份建议里。忽略的留在原地，这些建议不再出现。',batchCancelLeft:'没有移动。另外 {left} 条不能移动或删除，留在原地。{blockedLine}其余选中的建议还留着。', batchMoveTooMany:'选了 {count} 条，一次最多移动 {max} 条。先少选一些，或移完这一批再看。这次没有移动。', batchMoveDone:'已移动 {moved} 条。跳过 {skipped} 条。',batchMoveStillSelected:'还有 {count} 条没移动，选择还留着。',batchUndoTitle:'撤销这一批 {count} 条？',batchUndoBody:'这一批移动了 {moved} 条。这 {count} 条可以按从新到旧放回原来的目录。另外 {protected} 条不能移动或删除，当时留着，这次撤销也不移动它们。下面列出能放回的 {shown} 条，还有 {hidden} 条没列出来。已经不在这一批放下的位置的，留在原地。不会移动别的书签。操作记录最多留下 500 条，这一批里更早的一行可能已经不在。',batchUndoButton:'撤销这一批',batchUndoDone:'这一批移动了 {moved} 条。放回了 {done} 条。{left} 条留在原地。另外 {protected} 条不能移动或删除，当时留着，这次撤销也没有移动它们。',batchUndoNone:'这一批没有能放回去的。书签没有移动。',pendingAfterMove:'移动后，这条已保存的链接结果还算在它身上。重复组按它现在的目录算。',batchDuplicateMove:'这一批移动了 {moved} 条。这个范围的重复组从 {before} 组变成 {after} 组。{entered} 条新进了这里的一组。{left} 条离开了这里的一组。{split} 条离开一组后又进了这里的另一组。移动不会删书签。撤销会放回去，并按这个范围再数一次。',linkResultUnchanged:'没有移动的那几条，已保存的链接结果没有变。',linkResultRestored:'已经放回。已保存的链接结果还是移动前的那一份。', batchMoveResult:'已移动 {moved} 条。跳过 {skipped} 条。有一条结果还要对一下。后面 {stopped} 条没有开始，也没有移动。', emptyHideShown:'藏起这里列出的', emptyFolderBatchConfirmed:'已藏起 {count} 条提示。没有删除任何东西。', emptyFoldersLeft:'还有 {remaining} 个空文件夹没列出。可以显示更多，或先选一个目录。', librarySortLabel:'排序', librarySortRecent:'最近添加', librarySelectPage:'选择这一页', libraryUnselectPage:'取消这一页', libraryInvertPage:'反选这一页', libraryMoveSelected:'移动选中的', libraryMoveNone:'先勾选要移动的。这次没有移动。', librarySortTitle:'按标题', librarySortFolder:'按目录', librarySortPaused:'结果按匹配接近程度排列，不按最近添加、按标题或按目录。清空搜索后，再按那个顺序排。差一个字母仍只在书签库里匹配。', libraryMatchIn:'匹配', libraryMatchFolder:'目录', libraryGroupFolders:'目录', libraryGroupBookmarks:'书签', libraryKeyboardHint:'方向键选择，回车打开。', progressDone:'完成', warningLarge:'这次只检查前 500 条符合条件的书签。其余的不打开，原来的结果还留着。', healthFilterAll:'全部结果', healthFilterFailed:'打不开', healthFilterOk:'可达', healthFilterReview:'待复查', healthFilterSkipped:'已跳过', healthFilterWaiting:'这次没查到', healthFilterRedirect:'发生了跳转', healthCountLine:'已列出 {shown} / 这个筛选 {total} 条', healthScopeLine:'已保存的检查一共 {total} 条。这个筛选 {filter} 条。', healthBreakdown:'可达 {ok}。打不开 {failed}。待复查 {review}。发生了跳转 {redirect}。已跳过 {skipped}。这次没查到 {waiting}。', healthNext:'下一步：用上面的筛选看其中一类，或再检查这个范围。检查本身不会删除书签。', healthSearchFailed:'这个筛选里打不开的有 {count} 条。搜索结果里列出其中 {search} 条。搜索词还在，这个筛选不是搜索条数。', healthDeleteShown:'选择列出的', healthDeleteSelected:'删除选中的', healthDeleteTitle:'删除选中的这 {count} 条？', healthDeleteBody:'这会从 Chrome 里删掉选中的 {count} 条。一次最多 {max} 条。链接检查本身不会删除书签。已经删掉或移走的会跳过，其余的还可以删。', healthDeleteScope:'这个筛选里选中 {selected} 条。可以删除 {removable} 条。不能移动或删除的 {skipped} 条会留着。这个筛选里其余结果也留着。删完后按当前范围重数。', healthDeleteTooMany:'选了 {count} 条，一次最多删除 {max} 条。先少选一些。这次没有删除。', healthDeleteDone:'这个筛选里已删除 {count} 条。跳过不能移动或删除的 {skipped} 条。其余结果留着。这次检查没有删除它们，是你确认后删的。当前范围现在 {scope} 条。已保存的检查结果 {checks} 条。重复组现在 {groups} 组。', healthDeleteRestored:'已恢复这一条。当前范围现在 {scope} 条。已保存的检查结果 {checks} 条。重复组现在 {groups} 组。目录建议现在 {suggestions} 条。笔记、标签和链接标记跟着这一条回来。这次没有再打开地址。', healthDeleteCap:'打不开的可以选中后删除。一次最多 {max} 条。链接检查本身不会删除书签。', healthOpen:'打开', healthRetry:'再查这一条', healthRemove:'删除书签', healthRemoveTitle:'删除这条书签？', healthRemoveBody:'这会从 Chrome 里删掉它。链接检查本身不会删除书签。笔记、摘要和标签还跟着这一条，只有恢复才会回来。如果这条在你确认前已经被删掉或移走，这里不会再删。', healthRemoved:'已删除。原来的文件夹还在的话，可以在操作记录里恢复这一条。', healthSearchRemove:'这会从 Chrome 里删掉它。搜索词和现在的筛选还留着，结果会少这一条。笔记、摘要和标签还跟着这一条，只有恢复才会回来。不能移动或删除的不会删。删掉的可以在操作记录里恢复，恢复后搜索结果会再列出它。', healthSearchProtected:'这一条不能移动或删除，所以没有删。搜索词还在，这一行还留在结果里。', healthSearchRemoved:'已从搜索结果里删掉。搜索词还在。可以在操作记录里恢复。', healthSearchRestored:'已恢复。搜索词还在，这条会重新出现在结果里。', healthRemoveBlocked:'这条已经删掉或移走了，这里没有再删。', healthRetryWorking:'正在再查这一条。其余结果留着。', healthKept:'结果留在这台电脑上。切到别的页面、刷新或重新打开，结果还在。这次检查没有删除书签。', healthAlreadyRunning:'检查已经在进行。这次点击没有再开一轮。这次检查没有删除书签。', metaExport:'这个 JSON 有 {notes} 条笔记、{summaries} 条摘要、{tags} 条标签。检查结果 {checks} 条，操作记录 {activity} 条，目录规则 {rules} 条，已保存配置 {profiles} 条。带密钥的配置整段不写入，密钥也不会写进去。因此这次没有写入 {omitted} 条。读不全的也不写入：笔记 {badNotes} 条，只留下能读字段的笔记 {partialNotes} 条，检查结果 {badChecks} 条，操作记录 {badActivity} 条，目录规则 {badRules} 条，已保存配置 {badProfiles} 条，AI 任务 {badAnalysis} 个。上面的条数不含这些。书签仍在 Chrome，也不在这个文件里。移动记录里有当时的标题和网址。不含按意思找的向量索引，也不含留下哪一条、勾了哪些组。也没有整份书签库。语言、排序、抓取网页正文和搜索引擎不在这个文件里，仍保持原样。导出这个文件后重复组不变。文件名带本机日期和时间。这个页面不能把该文件再读回来，再导入 HTML 书签也不会改语言、排序、抓取网页正文和搜索引擎。文件是 {file}。请妥善保存。', checkError:'链接检查失败。', allFolders:'目录', permissionMissing:'请先允许访问书签。',
    brandTag:'书签，简单一点',moveGroupTitle:'建议移动',skipSuggestion:'不用',suggestionSkipped:'已忽略。书签留在原地，这条建议不再出现。',suggestionLead:'建议放进',changeFolder:'换个文件夹',emptyDismiss:'不再提示',inboxManage:'保存或改名',aiKeyNote:'密钥只留在当前打开的页面里，不会保存。',aiPresets:'已保存的配置',advancedTitle:'高级',advancedText:'可以先不管这里。搜索、整理和检查链接都不用它。',aiAnalyzeTitle:'让 AI 看看书签',aiAnalyzeText:'会把标题和完整网址发给上面的服务。发送前会再问你一次。',testNeedsSetup:'先补上缺的那一项。这次没有发送任何请求。',analysisNeedsSetup:'先补上缺的那一项，再点分析。整理建议和搜索不用 AI，仍然可用。这次没有发送任何请求。',
  }
};
let language = navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
let shortcutCommandCache = undefined;
let languageChoice = '';
function noteLanguageChoice(value) { languageChoice = value; }
const SEARCH_ENGINE_IDS = ['google', 'bing', 'ddg', 'baidu'];
function storedObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function storedList(value) {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : [];
}
function storedHistory(value) {
  if (!Array.isArray(value)) return [];
  return value.map(item => (item && typeof item === 'object' ? item : { unreadable: true }));
}
function storedSearchEngines(value) {
  const ids = Array.isArray(value) ? value.filter(id => SEARCH_ENGINE_IDS.includes(id)) : [];
  return [...new Set(ids)];
}
function storedLanguage(value, fallback) {
  return value === 'en' || value === 'zh' ? value : fallback;
}
function storedLibrarySort(value) {
  return value === 'title' || value === 'folder' ? value : 'recent';
}
function storedLibraryScope(value) {
  return typeof value === 'string' && value && value !== 'all' && value.length <= 80 ? value : 'all';
}
function applyStoredLibraryScope(value) {
  const select = $('#scope-select');
  if (!select) return;
  const next = storedLibraryScope(value);
  select.dataset.pendingScope = next;
  if ([...select.options].some(option => option.value === next)) select.value = next;
}
function storedTheme(value) {
  return value === 'light' || value === 'dark' ? value : 'system';
}
function applyTheme(value) {
  const theme = storedTheme(value);
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  const control = $('#theme-choice');
  if (control && control.value !== theme) control.value = theme;
}
let appliedLibrarySort = 'recent';
function storedProfiles(value) {
  const profiles = [];
  const seen = new Set();
  let dropped = 0;
  let keyed = 0;
  const list = Array.isArray(value) ? value : null;
  if (value != null && !list) dropped += 1;
  for (const item of list || []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { dropped += 1; continue; }
    const id = typeof item.id === 'string' ? item.id : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const baseUrl = typeof item.baseUrl === 'string' ? item.baseUrl : '';
    const model = typeof item.model === 'string' ? item.model : '';
    const hasSecret = 'apiKey' in item || 'key' in item;
    if (hasSecret) keyed += 1;
    if (!id || id.length > 80 || seen.has(id) || !name || name.length > 100 || !baseUrl || !model) {
      dropped += 1;
      continue;
    }
    if (hasSecret) continue;
    seen.add(id);
    profiles.push({
      id, name, baseUrl, model,
      embeddingModel: typeof item.embeddingModel === 'string' ? item.embeddingModel : '',
    });
    if (profiles.length >= 30) break;
  }
  return { profiles, dropped, keyed };
}
function storedRules(value) {
  return storedRuleReport(value).rules;
}
function storedRuleReport(value) {
  const rules = {};
  let dropped = 0;
  if (value != null && (typeof value !== 'object' || Array.isArray(value))) return { rules, dropped: 1 };
  for (const [id, own] of Object.entries(storedObject(value))) {
    if (!own || typeof own !== 'object' || Array.isArray(own)) { dropped += 1; continue; }
    const known = RULES.filter(rule => rule in own);
    if (!known.length) { dropped += 1; continue; }
    if (known.some(rule => own[rule] !== true && own[rule] !== false)) dropped += 1;
    rules[id] = Object.fromEntries(RULES.map(rule => [rule, own[rule] === true]));
  }
  return { rules, dropped };
}
function storedMetadataReport(value) {
  if (value != null && (typeof value !== 'object' || Array.isArray(value))) return { metadata: {}, dropped: 1 };
  const metadata = {};
  let dropped = 0;
  for (const [id, entry] of Object.entries(storedObject(value))) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { dropped += 1; continue; }
    const next = { ...entry };
    if (typeof entry.note !== 'string') delete next.note;
    if (typeof entry.summary !== 'string') delete next.summary;
    if (!Array.isArray(entry.tags)) delete next.tags;
    else next.tags = entry.tags.filter(tag => typeof tag === 'string' && tag.trim());
    if (entry.tagsEdited !== true) delete next.tagsEdited;
    if (entry.summaryEdited !== true) delete next.summaryEdited;
    if (entry.suggestedFolderId != null && typeof entry.suggestedFolderId !== 'string') delete next.suggestedFolderId;
    if (entry.suggestedFolderId === '') delete next.suggestedFolderId;
    if (entry.basis !== 'page-text' && entry.basis !== 'page-description' && entry.basis !== 'title-url') delete next.basis;
    if (typeof entry.evidenceQuote !== 'string') delete next.evidenceQuote;
    if (typeof entry.evidenceStatus !== 'string') delete next.evidenceStatus;
    else next.evidenceStatus = entry.evidenceStatus.slice(0, 40);
    if (!Number.isFinite(Number(entry.evidenceAt))) delete next.evidenceAt;
    const hadBad = (entry.note != null && typeof entry.note !== 'string')
      || (entry.summary != null && typeof entry.summary !== 'string')
      || (entry.tags != null && !Array.isArray(entry.tags))
      || (Array.isArray(entry.tags) && entry.tags.some(tag => typeof tag !== 'string' || !String(tag).trim()));
    if (hadBad) dropped += 1;
    if (Object.keys(next).length) metadata[id] = next;
  }
  return { metadata, dropped };
}
function storedCheckReport(value) {
  if (value != null && (typeof value !== 'object' || Array.isArray(value))) return { checks: {}, partial: 0, unreadable: 1 };
  const checks = {};
  let partial = 0;
  let unreadable = 0;
  for (const [id, check] of Object.entries(storedObject(value))) {
    if (!check || typeof check !== 'object' || Array.isArray(check) || typeof (check.kind || check.status) !== 'string') {
      unreadable += 1;
      continue;
    }
    if (check.checkedAt != null && !Number.isFinite(Number(check.checkedAt))) partial += 1;
    checks[id] = check;
  }
  return { checks, partial, unreadable };
}
function listDropCount(value, normalize) {
  if (value == null) return 0;
  if (!Array.isArray(value)) return 1;
  let dropped = 0;
  for (const item of value) if (!normalize(item)) dropped += 1;
  return dropped;
}
function storedAnalysisJob(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (!Array.isArray(value.bookmarks) || !Array.isArray(value.complete) || !Array.isArray(value.pending) || !Array.isArray(value.processing) || !Array.isArray(value.failed)) return null;
  return value;
}
function storageQuotaError(error) {
  const name = String(error?.name || '');
  const message = String(error?.message || '');
  return name === 'QuotaExceededError' || /quota/i.test(name + message);
}
let storageNotices = [];
function rememberStorageNotice(kind, count) {
  const amount = Number(count) || 0;
  if (!kind || amount <= 0) return;
  storageNotices = storageNotices.filter(item => item.kind !== kind);
  storageNotices.push({ kind, count: amount });
}
function storageNoticeLine() {
  if (!storageNotices.length) return '';
  const zh = language === 'zh';
  const parts = storageNotices.map(item => {
    const count = item.count;
    if (item.kind === 'notes') return zh ? `${count} 条笔记有字段读不全。能读的还显示，读不全的字段不显示。书签还在。` : `${englishCount(count, 'saved note')} had a field that could not be read. Fields that can be read still show. The bookmarks stay.`;
    if (item.kind === 'checks') return zh ? `${count} 条检查记录缺了检查时间，结果还在，时间不显示。` : `${englishCount(count, 'saved check')} ${count === 1 ? 'is' : 'are'} missing when ${count === 1 ? 'it was' : 'they were'} checked. The result stays. The time is not shown.`;
    if (item.kind === 'checks-gone') return zh ? `${count} 条检查记录读不全，没有算进结果。书签还在。` : `${englishCount(count, 'saved check')} could not be read, so ${count === 1 ? 'it is' : 'they are'} not in the results. The bookmarks stay.`;
    if (item.kind === 'history') return zh ? `${count} 条操作记录缺了当时的位置，所以这里不能撤销。` : `${englishCount(count, 'activity record')} ${count === 1 ? 'is' : 'are'} missing where ${count === 1 ? 'it' : 'they'} happened, so ${count === 1 ? 'it' : 'they'} cannot be undone here.`;
    if (item.kind === 'rules') return zh ? `${count} 条目录规则读不全。认识的开关仍套用，读不全的不套用。` : `${englishCount(count, 'folder rule')} could not be read in full. Switches that can be read still apply. The rest do not.`;
    if (item.kind === 'profiles') return zh ? `${count} 条已保存配置读不全，没有列出来。密钥也不会显示。` : `${englishCount(count, 'saved setup')} could not be read, so ${count === 1 ? 'it is' : 'they are'} not listed. A key is not shown either.`;
    if (item.kind === 'profiles-key') return zh ? `${count} 条配置里带着密钥，这一页不会用，也不会显示那个密钥。` : `${englishCount(count, 'saved setup')} included a key. This page does not use ${count === 1 ? 'it' : 'them'} and does not show that key.`;
    if (item.kind === 'presets') return zh ? `${count} 条本地预设读不全，只留下能用的和内置项。` : `${englishCount(count, 'local preset')} could not be read. Usable ones and the built-in ones stay.`;
    if (item.kind === 'views') return zh ? `${count} 条待处理视图读不全，只留下能用的和内置项。` : `${englishCount(count, 'review view')} could not be read. Usable ones and the built-in ones stay.`;
    if (item.kind === 'empty') return zh ? `${count} 条空文件夹记录读不全，所以那条提示可能还会出现。` : `${englishCount(count, 'empty-folder record')} could not be read, so ${count === 1 ? 'that suggestion' : 'those suggestions'} may show again.`;
    if (item.kind === 'baseline') return zh ? '授权起点读不全，所以这里不把旧书签算成新添加。' : 'The access start could not be read, so older bookmarks are not treated as newly added.';
    if (item.kind === 'index-progress') return zh ? '索引进度读不全，所以这里不报已保存条数。' : 'The index progress could not be read, so no saved row count is shown.';
    return zh ? '有一项已保存的数据读不全。' : 'One saved item could not be read.';
  });
  return parts.join(zh ? '' : ' ');
}
function importReportSaveFailure(error) {
  const full = storageQuotaError(error);
  return language === 'zh'
    ? (full
      ? '插件存储快满了，这次导入说明没有写上。书签已经导入，没有撤回。刷新后计数还在，另一页可能看不到这句说明。删掉一些笔记、检查结果或操作记录后再导入，说明才能记下。'
      : '这次导入说明没有写上。书签已经导入，没有撤回。刷新后计数还在，另一页可能看不到这句说明。')
    : (full
      ? 'Extension storage is nearly full, so this import line was not saved. The bookmarks were imported and were not rolled back. The count stays after a refresh. Another page may not show this line. Remove some notes, check results or activity before the next import if you want the line saved.'
      : 'This import line was not saved. The bookmarks were imported and were not rolled back. The count stays after a refresh. Another page may not show this line.');
}
function storageWriteKind(kind) {
  const zh = language === 'zh';
  const names = {
    note: ['笔记', 'the note'],
    summary: ['摘要', 'the summary'],
    tags: ['标签', 'the tag'],
    preset: ['本地预设', 'the local preset'],
    profile: ['这条配置', 'this setup'],
    rule: ['这条目录规则', 'this folder rule'],
    language: ['界面语言', 'the language'],
    sort: ['排序', 'the sort'],
    engines: ['搜索引擎', 'the search engine list'],
    page: ['抓取网页正文', 'fetch page content'],
    view: ['授权后新添加', 'added since access'],
    defaults: ['默认显示', 'the view defaults'],
    theme: ['主题', 'the theme'],
    scope: ['查看范围', 'the folder'],
    search: ['搜索页提醒', 'the search reminder'],
    empty: ['空文件夹记录', 'the empty-folder record'],
  };
  return names[kind] ? (zh ? names[kind][0] : names[kind][1]) : (zh ? '这项' : 'this');
}
function storageFailureFromDataset(value) {
  const [code, kind] = String(value || '').split(':');
  const error = code === 'quota' ? { name: 'QuotaExceededError' } : { message: 'write failed' };
  return kind === 'import' ? importReportSaveFailure(error) : storageFailureText(error, kind || undefined);
}
function storageFailureText(error, kind, scopeId, scope) {
  const full = storageQuotaError(error);
  const what = storageWriteKind(kind);
  const again = language === 'zh' ? '点「重试这次写入」。' : 'Use “Retry this write”.';
  const place = scope ? settingsStartedLine(scopeId, scope) : '';
  const owned = place ? (language === 'zh' ? place : ` ${place}`) : '';
  const verb = kind === 'defaults' ? 'were' : 'was';
  return language === 'zh'
    ? (full ? `插件存储快满了，${what}这次没有写上。已经在的笔记、规则和设置还在，没有改成一份读不全的。${owned}书签没有改动。删掉一些笔记、检查结果或操作记录后${again}` : `${what}这次没有写上。已经在的笔记、规则和设置还在。${owned}书签没有改动。${again}`)
    : (full ? `Extension storage is nearly full, so ${what} ${verb} not saved. Notes, rules and settings already here stay, and were not replaced with an unreadable copy.${owned} Bookmarks were not changed. Remove some notes, check results or activity, then ${again[0].toLowerCase()}${again.slice(1)}` : `${what[0].toUpperCase()}${what.slice(1)} ${verb} not saved. Notes, rules and settings already here stay.${owned} Bookmarks were not changed. ${again}`);
}

let pendingStorageRetry = null;
function markStorageFailure(error, kind, retry, scopeId, scope) {
  const code = `${storageQuotaError(error) ? 'quota' : 'write'}:${kind || ''}`;
  let opened = null;
  try { opened = JSON.parse($('#semantic-status')?.dataset.detail || 'null'); } catch { opened = null; }
  const explicit = scopeId != null || scope != null;
  const startedScopeId = explicit ? (scopeId || 'all') : (opened?.scopeId || $('#scope-select')?.value || 'all');
  const startedScope = explicit ? (scope || '') : (opened?.scope || libraryScopePath() || libraryScopeName());
  const node = toast(storageFailureText(error, kind, startedScopeId, startedScope), { storageFailure: code, args: { scopeId: startedScopeId, scope: startedScope }, action: retry ? { labelKey: 'storageRetry', run: () => retryStorageWrite(retry) } : null });
  if (!node) return node;
  if (retry) node.dataset.storageRetry = retry;
  else delete node.dataset.storageRetry;
  return node;
}
function retryStorageWrite(kind) {
  const pending = pendingStorageRetry?.kind === kind ? pendingStorageRetry : null;
  pendingStorageRetry = null;
  if ((kind === 'profile' || kind === 'profile-delete') && (pending?.scopeId || pending?.scope)) {
    const status = $('#ai-status');
    if (status) status.dataset.profileRetryScope = JSON.stringify({ scopeId: pending.scopeId || 'all', scope: pending.scope || '' });
  }
  if (kind === 'preset' && pending?.scope) {
    const status = $('#ai-status');
    if (status) status.dataset.presetRetryScope = JSON.stringify({ scopeId: pending.scopeId || 'all', scope: pending.scope, action: pending.action || 'save', id: pending.id || '', name: pending.name || '' });
  }
  if ((kind === 'engines' || kind === 'page') && pending?.scope) {
    const status = $('#semantic-status');
    if (status) status.dataset.settingsRetryScope = JSON.stringify({ scopeId: pending.scopeId || 'all', scope: pending.scope });
  }
  if (kind === 'sort') {
    if (pending) $('#library-sort').value = pending.value;
    return $('#library-sort')?.dispatchEvent(new Event('change'));
  }
  if (kind === 'view') {
    if (pending) {
      $('#new-only').checked = pending.value;
      const toastNode = $('#toast');
      if (toastNode && pending.scope) toastNode.dataset.viewRetryScope = JSON.stringify({ scopeId: pending.scopeId || 'all', scope: pending.scope });
    }
    return $('#new-only')?.dispatchEvent(new Event('change'));
  }
  if (kind === 'page') {
    if (pending) $('#analysis-page-content').checked = pending.value;
    return $('#analysis-page-content')?.dispatchEvent(new Event('change'));
  }
  if (kind === 'engines') {
    if (pending) {
      for (const id of ['google', 'bing', 'ddg', 'baidu']) $(`#engine-${id}`).checked = pending.value.includes(id);
    }
    const box = ['google', 'bing', 'ddg', 'baidu'].map(id => $(`#engine-${id}`)).find(Boolean);
    return box?.dispatchEvent(new Event('change'));
  }
  if (kind === 'language') return $('#language-toggle')?.click();
  if (kind === 'theme') {
    const control = $('#theme-choice');
    if (control && pending?.value) control.value = pending.value;
    return control?.dispatchEvent(new Event('change'));
  }
  if (kind === 'scope') {
    const select = $('#scope-select');
    if (select && pending?.value) {
      select.value = pending.value;
      select.dataset.pendingScope = pending.value;
    }
    return select?.dispatchEvent(new Event('change'));
  }
  if (kind === 'search') return toggleSearch({ confirmed: true });
  if (kind === 'preset') {
    const action = pending?.action || 'save';
    if (pending?.name != null) $('#local-preset-name').value = pending.name;
    if (action === 'rename') return $('#rename-local-preset')?.click();
    if (action === 'delete') return $('#delete-local-preset')?.click();
    return $('#save-local-preset')?.click();
  }
  if (kind === 'profile') return $('#save-profile')?.click();
  if (kind === 'profile-delete') return $('#delete-profile')?.click();
  if (kind === 'rule') {
    const select = $('#protected-folder');
    if (select && pending?.id) select.value = pending.id;
    if (pending?.checks) {
      for (const rule of RULES) {
        const box = $(`#rule-${rule}`);
        if (box) box.checked = Boolean(pending.checks[rule]);
      }
    }
    rememberProtectionDraft();
    return $('#save-protection')?.click();
  }
  if ((kind === 'summary' || kind === 'note' || kind === 'tags') && pending?.id) {
    const opened = pending.opened ?? '';
    const field = kind === 'summary' ? 'openedSummary' : kind === 'note' ? 'openedNote' : 'openedTags';
    const save = kind === 'summary' ? saveUserSummary : kind === 'note' ? saveUserNote : saveUserTags;
    return metadataWrite.then(() => save({ id: pending.id }, pending.value, { disabled: false, form: { querySelector: () => ({ dataset: { [field]: opened } }) } }));
  }
}
function storedSearchEnabled(value) {
  return value === true;
}
let allBookmarks = [], allFolders = [], scopedBookmarks = [], scopedFolders = [];
let folderIndex = buildFolderIndex([], []), folderMap = new Map(), newBookmarkSet = new Set();
// Legacy storage key: nothing in the codebase ever writes semanticIndex a value;
// the real semantic index lives in the IndexedDB store managed by semantic-index.js.
// Kept only so refresh() still reads the old key harmlessly and "Delete extension
// data" can reset it to null for old installs.
let metadata = {}, checks = {}, history = [], newBookmarkIds = [], searchEnabled = false, searchReminderActive = false, protectionRules = {}, profiles = [], semanticIndex = null, emptyFolderActions = {}, ruleListsStale = false;
let bookmarkTree = [];
let batchSelection = new Set(), suggestionSources = new Map(), batchMoveResult = null, inboxSelection = new Set(), duplicateKeep = new Map(), duplicateSelected = new Set(), duplicateLimit = 100, analysisController = null, analysisKeptSummary = false, analysisKeptTags = false, operationActive = false, semanticActive = false, pendingSemanticNotice = false, semanticController = null, aiSingleActive = false, historyLimit = 100, refreshTimer = null, editingOperation = false, protectionDraft = null, localDataClear = false, localIndexClear = false, pendingPeerIndex = false;
let view = 'library', displayLimit = 50, folderLimit = 50, organizeLimit = 100, emptyFolderLimit = 50, inboxLimit = 100, controller = null, runningHealth = null, toastTimer, toastShownAt = 0, aiTargetId = null, searchScopeOverride = false, searchStartedScope = null, scopeBeforeChange = 'all', searchTagOpenedScope = '', searchTagOpenedRows = null, scopeGeneration = 0, analysisJobLive = null, importNotice = null;
let reviewTemplates = listReviewTemplates([]), activeReviewTemplateId = BUILTIN_REVIEW_TEMPLATES[0].id;
let localModelPresets = listLocalModelPresets([]), activeLocalPresetId = '';
const selectionState = createSelectionState();
let libraryRows = [];
const selectedDestinations = new Map();
let hasBookmarkPermission = false;
let bookmarkAccessDenied = false;
let recentActivityId = '';
let movedNoteId = '';
let acceptedSuggestionNote = null;
let suggestionJourney = null, suggestionUndoHeld = null;
let emptyFolderWrite = Promise.resolve();
let metadataWrite = Promise.resolve();
let movedNoteView = '';
let analysisJobUnreadable = false;
let lastAnalysisJob = null;
Object.assign(strings.en, {inboxTemplates:'Saved views', inboxTemplateName:'View name', saveInboxTemplate:'Save current view', renameInboxTemplate:'Rename', deleteInboxTemplate:'Delete view', inboxTemplateSaved:'View saved. Bookmarks were not changed.', inboxTemplateRenamed:'View renamed.', inboxTemplateDeleted:'View deleted.', inboxTemplateBuiltin:'Built-in views cannot be renamed or deleted.', inboxTemplateNameInvalid:'Enter a view name (80 characters or fewer).', inboxFilterNew:'New bookmarks', inboxFilterSuggestions:'Folder suggestions', inboxFilterLinks:'Links to review', builtinAll:'All to review', builtinDead:'Dead links to review', navInbox:'Review inbox',navDuplicates:'Duplicates',inboxEyebrow:'A MOMENT TO REVIEW',inboxTitle:'Review inbox',inboxText:'New bookmarks, checks and suggestions that may need your attention.',duplicatesEyebrow:'DUPLICATES',duplicatesTitle:'Duplicate bookmarks',duplicatesText:'Same address, or the same address once tracking tags are ignored. Choose what stays, then confirm before anything else is removed. Nothing is removed until you confirm, and nothing is merged for you. A removed duplicate also leaves the link-check results. The one you keep keeps its result.',selectSuggestions:'Select every suggestion in this filter, including ones not listed', selectShownSuggestions:'Select suggestions listed here', invertSuggestions:'Invert selection in this filter', clearSuggestions:'Clear selection', suggestionSelection:'{selected} of {total} selected in this filter · {listed} listed', suggestionSelectionPage:'{selected} of {total} selected in this filter · {pageSelected} of {listed} on this page',applySuggestions:'Confirm and move selected',selectInbox:'Select shown suggestions',applyInbox:'Move selected',inboxMove:'Move here',inboxSkip:'Not now',inboxEmpty:'Nothing in the folder you are looking at matches this view. New bookmarks stay until they are no longer added since access. A skipped suggestion stays here, without its move button. A link leaves this list when its check says it opened. Folder suggestions and search still work without AI.',inboxSkippedStay:'Not moved. The folder suggestion stays hidden, so this row has no move button. It is still here because it is new or its link still needs a look.',inboxCount:'to review', inboxListed:'{count} to review · {listed} listed', justNow:'Just now', duplicateGroupCount:'Showing {shown} of {total}', duplicatesHow:'Choose the one to keep in each group. The same title with a different address is not its own group. Exact matches and tracking-tag matches keep their choices separate. Select the groups to process together, then confirm. Nothing is removed until you confirm.', duplicateKeep:'Keep this one', duplicateRemoveOthers:'Remove the other {count}', duplicateRemoveTitle:'Remove the bookmarks you did not keep?', duplicateKept:'Keep', duplicateRemoved:'Remove', duplicateWhere:'Original folder', duplicateRemovedToast:'Removed {count}. The one you kept stays where it was.', duplicateRemovedKeptMeta:'The note and tags on the one you kept stay with it.', duplicateRemovedKeptNote:'The note on the one you kept stays with it.', duplicateRemovedKeptTags:'The tags on the one you kept stay with it.', duplicateRemovedDroppedMeta:'The note and tags on the removed {count} are also copied onto the one you kept. Restoring that bookmark puts its own back.', duplicateRemovedDroppedNote:'The note on the removed {count} stays with that bookmark and comes back only if you restore it.', duplicateRemovedDroppedTags:'The tags on the removed {count} stay with that bookmark and come back only if you restore it.', duplicateRemoveError:'Nothing in this group was removed. One bookmark was already deleted or moved. Refresh and look again.', duplicateNoneSelected:'Choose one to keep before processing this group.', duplicateBusy:'These groups are still being removed. Wait for this pass to finish before starting another.', duplicateMore:'{rest} are not on this page. Use Load more below to see them. Nothing was removed.', duplicateKeepNewest:'Keep the newest on this page', duplicateKeepOldest:'Keep the oldest on this page', duplicateKeptByAge:'Checked the {which} in each group on this page. Nothing was removed. Confirm before anything is deleted.', duplicateOneAtATime:'Several groups can be processed together. Choose which bookmark stays in each group, or use Keep the newest or Keep the oldest on this page. The confirmation lists each group. At most 20 groups at once. Nothing is removed until you confirm.', duplicateSelectGroup:'Process this group too', duplicateSelectedCount:'{selected} of {shown} on this page selected', duplicateProcessSelected:'Confirm and process {count} selected', duplicateBatchTitle:'Process the {count} selected groups?', duplicateBatchGroup:'Group {index} · 1 stays, {remove} would be removed', duplicateBatchTooMany:'At most {max} groups at once. Select fewer groups first.', duplicateBatchNone:'Select the groups to process together first.', duplicateBatchOverlap:'These groups share a bookmark. Only groups that do not overlap are processed together, so nothing was removed.', duplicateBatchPartial:'Processed {done} groups and removed {count}. A later group was not finished, so the remaining groups were left. Check the activity log.', duplicateRemoveBlocked:'This group has a bookmark that cannot be changed, so nothing in it is removed.', duplicatePartial:'Removed {count}. One of the others was already deleted or moved, so the rest of this group was left. Check the activity log.', duplicateKeepNote:'The one you keep has a note. Removing the others does not remove that note.', duplicateRemoveNote:'{count} to remove still have a note. A removed note is also copied onto the one you keep, and comes back on the removed bookmark if you restore it.', duplicateKeepTags:'The one you keep has tags. Removing the others does not remove those tags.', duplicateRemoveTags:'{count} to remove still have tags. Those tags are also copied onto the one you keep, and come back on the removed bookmark if you restore it.', duplicateKeepSummary:'The one you keep has a summary. Removing the others does not remove that summary.', duplicateRemoveSummary:'{count} to remove still have a summary. A removed summary comes back only if you restore that bookmark.', duplicateProtectedNamed:'{title} cannot be moved or removed, so this group is not removed.', duplicateProtectedHere:'{count} in this group cannot be moved or removed. Those stay. A group with only those cannot be removed.', duplicateProtectedRow:'Cannot be moved or removed', duplicateProtectedOnly:'Only bookmarks that cannot be moved or removed are left, so this group cannot be removed.', duplicateBatchProtected:'{count} of the selected bookmarks cannot be moved or removed. A group that includes one is not removed.',protectionTitle:'Keep a folder alone',protectionText:'Rules apply to the selected folder and its descendants. These are extension rules, not Chrome permissions. A protected bookmark is not suggested for a move or a removal. Saving updates this page now. An open search page keeps its old list until you refresh it.',protectedFolder:'Folder',ruleProtect:'Do not move',ruleNoCloud:'Do not send to AI',ruleNoCheck:'Do not contact websites',ruleNoSearch:'Hide on search pages and address bar',saveProtection:'Save folder rules',profileName:'Profile name',savedProfiles:'Saved profiles (no key)',saveProfile:'Save profile',deleteProfile:'Delete profile',localPresetTitle:'Local model presets',localPresetText:'Fill the endpoint and model from a local OpenAI-compatible service. Nothing is contacted, and the fields are not kept until you save a profile or a custom preset.',localPresetSelect:'Preset',localPresetName:'Custom preset name',applyLocalPreset:'Use this preset',saveLocalPreset:'Save current as preset',renameLocalPreset:'Rename',deleteLocalPreset:'Delete preset',localPresetApplied:'Endpoint and model filled. The API key was cleared. An index already built for the previous address or model stays on this device and is not used for the fields now. Save a profile if you want them next time. No request was sent.',localPresetSaved:'Preset saved locally. Bookmarks were not changed and no request was sent.',localPresetRenamed:'Preset renamed.',localPresetDeleted:'Preset deleted. The address and model stay in the fields, and an index already built stays. Bookmarks were not changed.',localPresetDeleteTitle:'Delete this preset?',localPresetDeleteBody:'“{name}” leaves the menu. The address and model stay in the fields. Bookmarks are not changed and nothing is sent.',localPresetBuiltin:'Built-in presets cannot be renamed or deleted.',localPresetNameInvalid:'Enter a preset name (80 characters or fewer).',localPresetInvalid:'Enter an http(s) endpoint and a model name before saving a preset.',builtinOllamaLlama:'Ollama · llama3.1',builtinOllamaQwen:'Ollama · qwen2.5',builtinOllamaMistral:'Ollama · mistral',builtinLmLlama:'LM Studio · llama3.1',builtinLmQwen:'LM Studio · qwen2.5',builtinLmMistral:'LM Studio · mistral',analysisPageContent:'Fetch page content for AI analysis',analysisPagePrivacy:'The site sees your IP and URL path; page text will be sent to your AI provider. Login pages and internal hosts may not work; do not run on sensitive bookmarks.',startAnalysis:'Start batch analysis',resumeAnalysis:'Resume',pauseAnalysis:'Pause',retryAnalysis:'Retry failures',semanticTitle:'Search by meaning',semanticPrivacy:'This is not the library search above. It needs an embedding address, model and key. With nothing filled in, or with a saved address that has no key, nothing is sent. Building an index sends titles, full URLs and summaries, not notes you wrote. A later query sends the search text too. Vectors stay on this device and can be deleted. Another model keeps its own index until you build that one.',embeddingModel:'Embedding model',semanticQuery:'Semantic query',buildIndex:'Build or resume index',semanticSearch:'Search index',clearIndex:'Delete index',clearData:'Delete extension data', themeLabel:'Theme', themeSystem:'Match this device', themeLight:'Light', themeDark:'Dark', restoreDefaults:'Restore view defaults', confirmRestore:'Restore the view defaults?', confirmRestoreBody:'Puts language back to Chinese, theme back to matching this device, sort back to recently added, added since access off, fetch page content off, and search engines back to Google and Bing.\nLeaves bookmarks, notes, rules, saved profiles and the API key alone. The key is never stored. Fetch page content only decides whether a later analysis asks the site for page text. It does not fetch anything now. Search engines only choose where a later reminder can run. Turning one on does not open that site.', restoredDefaults:'View defaults restored. Bookmarks were not changed.'});
Object.assign(strings.zh, {inboxTemplates:'清单模板', inboxTemplateName:'模板名称', saveInboxTemplate:'保存当前筛选', renameInboxTemplate:'改名', deleteInboxTemplate:'删除模板', inboxTemplateSaved:'已保存模板。没有改动任何书签。', inboxTemplateRenamed:'已改名。', inboxTemplateDeleted:'已删除模板。', inboxTemplateBuiltin:'内置模板不能改名或删除。', inboxTemplateNameInvalid:'请填写不超过 80 字的模板名称。', inboxFilterNew:'新书签', inboxFilterSuggestions:'未分类建议', inboxFilterLinks:'死链待复查', builtinAll:'全部待处理', builtinDead:'仅死链待复查', navInbox:'待处理',navDuplicates:'重复书签',inboxEyebrow:'集中处理',inboxTitle:'待处理收件箱',inboxText:'集中查看新书签、检查异常和待整理建议。',duplicatesEyebrow:'重复项',duplicatesTitle:'重复书签',duplicatesText:'网址完全一样，或去掉追踪参数后一样。先选留下哪一条，再确认才会删掉其余的。不确认就不会删除，也不会合并。删掉的那一条，链接检查里的结果也去掉。留下的那条，结果还在。',selectSuggestions:'选择这个筛选里的全部建议，含还没列出的', selectShownSuggestions:'选择这里列出的建议', invertSuggestions:'反选这个筛选', clearSuggestions:'清空选择', suggestionSelection:'已选 {selected} / 这个筛选共 {total} 条建议 · 已列出 {listed}', suggestionSelectionPage:'已选 {selected} / 这个筛选共 {total} 条建议 · 这一页已选 {pageSelected} / 已列出 {listed}',applySuggestions:'确认并移动所选',selectInbox:'选择显示中的建议',applyInbox:'移动所选',inboxMove:'移到这里',inboxSkip:'先不处理',inboxEmpty:'现在看的这个目录里，没有符合当前视图的待处理。新书签会一直留着，直到不再算新添加。跳过的建议还在这里，只是没有移动按钮。链接检查显示打开过之后，才会从这里消失。不用 AI，整理建议和搜索仍然可用。',inboxSkippedStay:'没有移动。目录建议不再出现，所以这一行没有移动按钮。它还在这里，是因为仍算新书签，或链接还要再看。',inboxCount:'条待处理', inboxListed:'{count} 条待处理 · 已列出 {listed}',protectionTitle:'让某个文件夹不被打扰',protectionText:'规则作用于所选目录及其子目录；这些是插件规则，不是 Chrome 授权。设了禁止移动的书签，不会出现在移动或删除建议里。保存后这一页马上按新规则重画。已经打开的搜索页还是旧的，要刷新那一页。',protectedFolder:'目录',ruleProtect:'禁止移动',ruleNoCloud:'禁止发送 AI',ruleNoCheck:'禁止访问网站',ruleNoSearch:'不显示在搜索页和地址栏',saveProtection:'保存目录规则',profileName:'配置名称',savedProfiles:'已保存配置（不含密钥）',saveProfile:'保存配置',deleteProfile:'删除配置',localPresetTitle:'本地模型预设',localPresetText:'把本机 OpenAI 兼容服务的地址和模型名填进下面的输入框。不会连接模型。要下次还在，请保存配置，或存成自定义预设。',localPresetSelect:'预设',localPresetName:'自定义预设名称',applyLocalPreset:'使用此预设',saveLocalPreset:'把当前设置存为预设',renameLocalPreset:'改名',deleteLocalPreset:'删除预设',localPresetApplied:'已填入地址和模型，并清空密钥。上一个地址或模型已经建立的索引还在这台电脑上，不会拿来搜现在填的这一份。要下次还在，请保存配置。没有发送任何请求。',localPresetSaved:'预设已保存在本机。没有改动书签，也没有发送请求。',localPresetRenamed:'已改名。',localPresetDeleted:'已删除预设。地址和模型还留在输入框里，已经建立的索引还在。书签没有改动。',localPresetDeleteTitle:'删除这个预设？',localPresetDeleteBody:'「{name}」会从下拉框里去掉。地址和模型还留在输入框里。书签不会改动，也不会发送请求。',localPresetBuiltin:'内置预设不能改名或删除。',localPresetNameInvalid:'请填写不超过 80 字的预设名称。',localPresetInvalid:'保存预设前请填写 http(s) 地址和模型名。',builtinOllamaLlama:'Ollama · llama3.1',builtinOllamaQwen:'Ollama · qwen2.5',builtinOllamaMistral:'Ollama · mistral',builtinLmLlama:'LM Studio · llama3.1',builtinLmQwen:'LM Studio · qwen2.5',builtinLmMistral:'LM Studio · mistral',analysisPageContent:'抓取网页正文用于 AI 分析',analysisPagePrivacy:'网站会看到你的 IP 和 URL 路径；网页内容会发送给 AI 服务商。登录页及内网可能无法读取，请勿分析敏感书签。',startAnalysis:'开始批量分析',resumeAnalysis:'继续任务',pauseAnalysis:'暂停',retryAnalysis:'重试失败项',semanticTitle:'按意思找',semanticPrivacy:'这不是上面的书签搜索。需要填写向量地址、模型和密钥。什么都没填，或只保存了地址却没有密钥时，不会发送任何内容。建立索引会发送标题、完整网址和摘要，不发送你写的笔记。之后的查询也会发送搜索词。向量留在这台电脑上，可以删除。换一个模型时，原来的索引还在，要为新模型另外建立。',embeddingModel:'Embedding 模型',semanticQuery:'语义搜索词',buildIndex:'建立或继续索引',semanticSearch:'搜索索引',clearIndex:'删除索引',clearData:'清除插件数据', themeLabel:'外观', themeSystem:'跟随这台设备', themeLight:'浅色', themeDark:'深色', restoreDefaults:'恢复默认显示', confirmRestore:'恢复默认显示？', confirmRestoreBody:'语言回到中文，外观回到跟随这台设备，排序回到最近添加，授权后新添加关掉，抓取网页正文关掉，搜索引擎回到 Google 和 Bing。\n不改书签、笔记、目录规则和已保存的配置。密钥本来就不会被保存。抓取网页正文只决定以后分析时要不要向网站要正文，现在不会去抓。搜索引擎只决定以后提醒可以出现在哪，勾上一个并不会打开那个网站。', restoredDefaults:'已恢复默认显示。没有改动书签。'});
strings.en.testProvider = 'Test connection'; strings.zh.testProvider = '测试连接';
strings.en.clearDataTitle = 'Delete this extension data?'; strings.zh.clearDataTitle = '清除这些插件数据？';
strings.en.clearNotes = 'Delete notes and summaries'; strings.zh.clearNotes = '清除笔记和摘要';
strings.en.clearRules = 'Delete folder rules'; strings.zh.clearRules = '清除目录规则';
strings.en.clearProfiles = 'Delete saved profiles'; strings.zh.clearProfiles = '清除已保存的配置';
strings.en.clearNotesTitle = 'Delete notes, summaries and tags?'; strings.zh.clearNotesTitle = '清除笔记、摘要和标签？';
strings.en.clearRulesTitle = 'Delete every folder rule?'; strings.zh.clearRulesTitle = '清除全部目录规则？';
strings.en.clearProfilesTitle = 'Delete every saved profile?'; strings.zh.clearProfilesTitle = '清除全部已保存的配置？';
strings.en.librarySemantic = 'Search by meaning'; strings.zh.librarySemantic = '按意思找';
strings.en.semanticStaleEmpty = 'Search by meaning did not list a bookmark. These were added or edited after the index was built. The bookmark search above can still find them. Bookmarks were not changed.'; strings.zh.semanticStaleEmpty = '按意思找没有列出书签。这些书签是新建或改过之后还没重建索引。上面的书签搜索仍能找到它们。书签没有改动。';
strings.en.buildIndex = 'Build or resume index'; strings.zh.buildIndex = '建立或继续索引';
strings.en.pauseIndex = 'Pause index'; strings.zh.pauseIndex = '暂停索引';
strings.en.saveRule = 'Save rule'; strings.zh.saveRule = '保存规则';
strings.en.profileSelect = 'Saved address and model'; strings.zh.profileSelect = '已保存的地址和模型';
strings.en.folder = 'Folder'; strings.zh.folder = '文件夹';
strings.en.permissionGranted = 'Bookmark access granted'; strings.zh.permissionGranted = '书签权限：已授予';
strings.en.updatedKept = 'Updated. Notes, rules, saved settings and the search-by-meaning index already on this device are still here. An entry that could not be read stays out of the counts and is not repaired by this open. This open does not analyze or upload anything. Bookmarks were not changed.';
strings.zh.updatedKept = '已升级。这台电脑上的笔记、规则、设置和按意思找的索引还在。读不全的仍不计入条数，这一次打开也不会修好它。这一次打开不会分析，也不会上传。书签没有改动。';
strings.en.accessBaseline = 'Access starts here. Bookmarks already here are not new. Added since access only counts bookmarks added after this, including ones imported later. Moving or renaming one does not make it new. The welcome card is put away. Folder rules already saved are still the same count. Nothing was moved.';
strings.en.accessDeniedKept = 'Permission was not granted. Nothing was changed. Language, sort and added-since-access stay as you left them. Folder rules already saved stay, and this card still counts them. Saving a rule stays off until bookmark access is allowed. Review inbox and analysis cannot count new bookmarks until you allow access again. An import in Chrome still only adds bookmarks. The welcome card stays. Use the same button to ask again.';
strings.en.accessDeniedPages = 'Bookmark access is still off. The library, suggestions, duplicates, link check, review inbox and activity cannot read titles or addresses. Analysis does not start and does not send this inbox. The new-bookmark count stays until you allow access again. Language, sort and added-since-access stay as you set them. Nothing was moved or deleted.';
strings.zh.accessBaseline = '从这次允许开始记。已经在这里的书签不算新添加。授权后新添加只算这次之后新加的，后来导入的也算。移动或改名不会把它算成新添加。欢迎卡已经收起。已经保存的目录规则条数还是刚才那一份。没有移动任何书签。';
strings.zh.accessDeniedKept = '未获得权限。没有改动。语言、排序和授权后新添加仍按你刚才留下的。已经保存的目录规则还在，欢迎卡仍会数出条数。保存规则要等允许访问之后。待处理和分析在再次允许之前数不出新书签。在 Chrome 里导入仍只会追加。欢迎卡会留着。还要的话，再点同一个按钮申请。';
strings.zh.accessDeniedPages = '书签访问仍是关的。书签库、整理建议、重复项、链接检查、待处理和操作记录都读不到标题和网址。分析不会开始，也不会发送这次待处理。新书签计数要等再次允许后才重数。语言、排序和授权后新添加仍按你设的留下。没有移动或删除。';
strings.en.accessBaselineKept = 'Access is allowed again. The earlier start still stands, so bookmarks already here are not new. Review inbox and analysis count new bookmarks from that start again. Added since access still counts only what was added after that start. The welcome card is put away. Folder rules already saved are still the same count. Nothing was moved.';
strings.zh.accessBaselineKept = '又允许访问了。上次记下的起点还在，已经在这里的书签仍不算新添加。待处理和分析重新按那个起点数新书签。授权后新添加仍只算那个起点之后新加的。欢迎卡已经收起。已经保存的目录规则条数还是刚才那一份。没有移动任何书签。';
strings.en.permissionNotGranted = 'Bookmark access not granted'; strings.zh.permissionNotGranted = '书签权限：未授予';
strings.en.permissionUnknown = 'Permission status unavailable'; strings.zh.permissionUnknown = '权限状态不可用';
const t = (key, values) => {
  let value = strings[language][key] || strings.en[key] || key;
  if (values) for (const [name, replacement] of Object.entries(values)) value = value.replaceAll(`{${name}}`, replacement);
  return value;
};
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
function providerReady() {
  const baseUrl = $('#ai-endpoint').value.trim(), model = $('#ai-model').value.trim(), apiKey = $('#ai-key').value;
  if (!baseUrl || !model || !apiKey) return false;
  try { validateProvider({ baseUrl, model, apiKey }); return true; } catch { return false; }
}
function providerFieldGap(baseUrl, model, apiKey) {
  const missing = [
    !baseUrl ? (language === 'zh' ? '地址' : 'address') : '',
    !model ? (language === 'zh' ? '模型' : 'model') : '',
    !apiKey ? (language === 'zh' ? '密钥' : 'key') : '',
  ].filter(Boolean);
  if (!missing.length) return '';
  const list = language === 'zh'
    ? missing.join('、')
    : missing.length === 1 ? missing[0] : missing.length === 2 ? missing.join(' and ') : `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`;
  return language === 'zh'
    ? `还缺${list}。`
    : `The ${list} ${missing.length === 1 ? 'is' : 'are'} still missing.`;
}
function currentTestFailure(code, held = null) {
  const [what, next] = providerFailureCopy(code, language);
  const kept = language === 'zh' ? '没有发送你的书签。' : 'None of your bookmarks were sent.';
  const scope = held?.scope || '';
  const owned = scope
    ? (language === 'zh'
      ? `这句属于开始时的「${scope}」，不是现在下拉框里的范围。`
      : `This line belongs to “${scope}”, the folder when it started, not whatever the folder menu shows now.`)
    : '';
  return language === 'zh' ? `测试没有成功。${what}${kept}${next}${owned}` : `The test did not succeed. ${what} ${kept} ${next} ${owned}`.trim();
}
function providerStatus(kind, text) {
  const status = $('#ai-status');
  if (!status) return;
  if (kind !== 'profile-saved') delete status.dataset.profileSavedCount;
  if (kind !== 'setup' && kind !== 'batch-unusable' && kind !== 'entry-stopped') delete status.dataset.analysisEntry;
  if (text) {
    status.dataset.i18n = '';
    status.dataset.providerStatus = kind;
    delete status.dataset.singleDone;
    status.textContent = text;
  } else {
    delete status.dataset.i18n;
    delete status.dataset.providerStatus;
    delete status.dataset.singleDone;
    status.textContent = '';
  }
}
function analysisScopeNow() {
  const scopeId = $('#scope-select')?.value || 'all';
  const scope = !scopeId || scopeId === 'all' ? libraryScopeName() : (libraryScopePath() || libraryScopeName());
  return { scopeId, scope };
}
function rememberAnalysisScope(node) {
  if (!node) return null;
  const current = analysisScopeNow();
  let held = null;
  try { held = JSON.parse(node.dataset.analysisScope || 'null'); } catch { held = null; }
  if (!held || typeof held.scopeId !== 'string' || typeof held.scope !== 'string') {
    held = current;
    node.dataset.analysisScope = JSON.stringify(held);
  }
  return held;
}
function batchUnusableCopy(mode) {
  const zh = language === 'zh';
  const lead = zh ? '这个地址或模型没法用。' : 'That address or model cannot be used.';
  const tail = zh ? '改好后再试。' : 'Fix it, then try again.';
  if (mode === 'retry') return zh
    ? `${lead}这是「重试失败项」。失败的批次还在，这次没有重试，也没有发送。书签没有改动。${tail}`
    : `${lead} This is “Retry failures”. The failed batches stay. This did not retry them and nothing was sent. Bookmarks were not changed. ${tail}`;
  if (mode === 'resume') return zh
    ? `${lead}这是「继续任务」。已保存的进度还在，这次没有继续，也没有发送。书签没有改动。${tail}`
    : `${lead} This is “Resume”. The saved progress stays. This did not resume it and nothing was sent. Bookmarks were not changed. ${tail}`;
  return zh
    ? `${lead}这次没有开始分析，也没有发送。书签没有改动。${tail}`
    : `${lead} Analysis did not start and nothing was sent. Bookmarks were not changed. ${tail}`;
}
function analysisEntryStoppedCopy(mode) {
  const zh = language === 'zh';
  if (mode === 'retry') return zh
    ? '没有失败批次。这次没有重试，也没有发送。书签没有改动。'
    : 'No failed batches. This did not retry them and nothing was sent. Bookmarks were not changed.';
  return zh
    ? '没有可恢复的任务。这次没有继续，也没有发送。书签没有改动。'
    : 'No saved analysis job. This did not resume one and nothing was sent. Bookmarks were not changed.';
}
function sayAnalysisEntryStopped(mode) {
  const message = analysisEntryStoppedCopy(mode);
  const status = $('#ai-status');
  if (status) status.dataset.analysisEntry = mode;
  providerStatus('entry-stopped', message);
  toast(message, { key: 'analysisEntryStopped', args: { mode } });
}
function analysisEntrySetupCopy(mode) {
  const zh = language === 'zh';
  if (mode === 'retry') return zh
    ? '这是「重试失败项」。失败的批次还在，这次没有重试，也没有发送。书签没有改动。'
    : 'This is “Retry failures”. The failed batches stay. This did not retry them and nothing was sent. Bookmarks were not changed.';
  if (mode === 'resume') return zh
    ? '这是「继续任务」。已保存的进度还在，这次没有继续，也没有发送。书签没有改动。'
    : 'This is “Resume”. The saved progress stays. This did not resume it and nothing was sent. Bookmarks were not changed.';
  return t('analysisNeedsSetup');
}
function sayAnalysisNeedsSetup(mode) {
  const baseUrl = $('#ai-endpoint').value.trim();
  const model = $('#ai-model').value.trim();
  const apiKey = $('#ai-key').value;
  const gap = providerFieldGap(baseUrl, model, apiKey);
  const message = `${gap} ${analysisEntrySetupCopy(mode)}`.trim();
  const status = $('#ai-status');
  if (status && (mode === 'retry' || mode === 'resume')) status.dataset.analysisEntry = mode;
  providerStatus('setup', message);
  toast(message);
  (baseUrl ? (model ? $('#ai-key') : $('#ai-model')) : $('#ai-endpoint')).focus();
}
function singleAnalysisDoneCopy(facts) {
  const keptSummary = facts?.keptSummary === true;
  const keptTags = facts?.keptTags === true;
  const saved = Number(facts?.saved) || 0;
  const empty = Number(facts?.empty) || 0;
  const changed = Number(facts?.changed) || 0;
  const total = Number(facts?.total) || 0;
  const zh = language === 'zh';
  const scope = typeof facts?.scope === 'string' && facts.scope ? facts.scope : libraryScopeName();
  const owned = zh
    ? `这次结果属于开始时的「${scope}」，不是现在下拉框里的范围。`
    : `This result belongs to “${scope}”, the folder when it started, not whatever the folder menu shows now.`;
  const keptBits = [];
  if (keptSummary) keptBits.push(zh ? '你改过的摘要还在，没有被这次分析盖掉。' : 'A summary you edited is still there and was not replaced.');
  if (keptTags) keptBits.push(zh ? '你改过的标签还在，没有被这次分析盖掉。' : 'Tags you edited are still there and were not replaced.');
  if (!total) return `${t('aiFailEmpty')} ${owned}`;
  if (saved === total) {
    const lead = keptBits.length ? `${t('aiDone')} ${keptBits.join(' ')}` : t('aiDone');
    return `${lead} ${owned}`;
  }
  const parts = [];
  if (saved) parts.push(zh ? `已保存 ${saved} 条。` : `Saved ${saved}.`);
  parts.push(...keptBits);
  if (empty) parts.push(zh ? `${empty} 条没有建议，没有保存。` : `${empty} had no suggestion and were not saved.`);
  if (changed) parts.push(zh ? `${changed} 条在分析时变了，没有保存。` : `${changed} changed during analysis and were not saved.`);
  parts.push(owned);
  parts.push(zh ? '书签没有改动。可以再试一次。' : 'No bookmarks were changed. You can try again.');
  return parts.join(' ');
}
function currentProviderStatus() {
  const baseUrl = $('#ai-endpoint')?.value.trim() || '';
  const model = $('#ai-model')?.value.trim() || '';
  const apiKey = $('#ai-key')?.value || '';
  const status = $('#ai-status');
  const kind = status?.dataset.providerStatus || '';
  if (kind === 'selected') {
    const title = status.dataset.selectedTitle || '';
    const held = rememberAnalysisScope(status);
    const owned = held?.scope
      ? (language === 'zh'
        ? `这次选择属于开始时的「${held.scope}」，不是现在下拉框里的范围。`
        : `This selection belongs to “${held.scope}”, the folder when it started, not whatever the folder menu shows now.`)
      : '';
    return [`${language === 'zh' ? '已选择' : 'Selected'}: ${title}`, owned].filter(Boolean).join(' ');
  }
  if (kind === 'setup') return `${providerFieldGap(baseUrl, model, apiKey)} ${analysisEntrySetupCopy(status?.dataset.analysisEntry || '')}`.trim();
  if (kind === 'test-setup') return `${providerFieldGap(baseUrl, model, apiKey)} ${t('testNeedsSetup')}`.trim();
  if (kind === 'address') return t('aiAddressInvalid');
  if (kind === 'unusable') {
    return language === 'zh'
      ? '这个地址或模型没法用。这次没有分析，也没有发送。书签没有改动。改好后再试。'
      : 'That address or model cannot be used. Nothing was analyzed and nothing was sent. Bookmarks were not changed. Fix it, then try again.';
  }
  if (kind === 'batch-unusable') return batchUnusableCopy(status?.dataset.analysisEntry || '');
  if (kind === 'entry-stopped') return analysisEntryStoppedCopy(status?.dataset.analysisEntry === 'retry' ? 'retry' : 'resume');
  if (kind === 'analysis') {
    const held = rememberAnalysisScope(status);
    if (held?.scopeId) held.scope = analysisScopeTitle(held.scopeId);
    if (status.dataset.failCode === 'missing-folder') {
      const owned = held?.scope
        ? (language === 'zh'
          ? `这次结果属于开始时的「${held.scope}」，不是现在下拉框里的范围。`
          : `This result belongs to “${held.scope}”, the folder when it started, not whatever the folder menu shows now.`)
        : '';
      return [t('aiFailFolder'), owned].filter(Boolean).join(' ');
    }
    return singleAnalysisFailure({ code: status.dataset.failCode }, held);
  }
  if (kind === 'profile') return profileSwitchedCopy();
  if (kind === 'profile-saved') return profileSavedCopy(status?.dataset.profileRenamed === '1');
  if (kind === 'profile-deleted') return profileDeletedCopy();
  if (kind.startsWith('test:')) {
    const held = rememberAnalysisScope(status);
    if (held?.scopeId) held.scope = analysisScopeTitle(held.scopeId);
    return currentTestFailure(kind.slice(5), held);
  }
  return '';
}
let toastAction = null;
let semanticActionOpen = false;
function placeToastAction(node, options = {}) {
  node.querySelector('[data-toast-action]')?.remove();
  const action = options.action || null;
  if (action) toastAction = action;
  if (!action && options.keep !== true) toastAction = null;
  const current = options.keep ? toastAction : action;
  if (!current || node.hidden) {
    if (!current) node.removeAttribute('tabindex');
    return;
  }
  const labelKey = current.labelKey || 'undo';
  const button = el('button', 'button subtle small-button toast-action', t(labelKey));
  button.type = 'button';
  button.dataset.toastAction = '1';
  button.dataset.i18n = labelKey;
  button.addEventListener('click', () => current.run());
  node.append(button);
  if (!node.dataset.toastKeys) {
    node.dataset.toastKeys = '1';
    node.addEventListener('keydown', event => {
      const actionButton = event.target?.closest?.('[data-toast-action]');
      if (!actionButton || !node.contains(actionButton)) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      actionButton.click();
    }, true);
  }
  node.tabIndex = 0;
}
function toast(message, options = {}) {
  const node = $('#toast');
  if (options.storageFailure) node.dataset.storageFailure = options.storageFailure;
  node.textContent = message;
  if (options.reason) node.dataset.toastReason = options.reason;
  else delete node.dataset.toastReason;
  delete node.dataset.sectionClear;
  if (options.storageFailure) node.dataset.storageFailure = options.storageFailure;
  else delete node.dataset.storageFailure;
  node.hidden = false;
  if (options.key) node.dataset.toastKey = options.key;
  else delete node.dataset.toastKey;
  if (options.args) node.dataset.toastArgs = JSON.stringify(options.args);
  else delete node.dataset.toastArgs;
  toastShownAt = Date.now();
  clearTimeout(toastTimer);
  const stamp = toastShownAt;
  node.dataset.toastStamp = String(stamp);
  // A permission choice stays up so a later language switch can rewrite it.
  // The next toast replaces it. Other notices still leave after a few seconds.
  const languageSwitch = document.documentElement.dataset.languageSave === '1';
  const hold = options.storageFailure || options.key === 'analysisEntryStopped' || options.key === 'welcomeContinue' || options.key === 'revoked' || options.key === 'accessBaseline' || options.key === 'accessBaselineKept' || options.key === 'duplicateProtectedNamed' || options.key === 'duplicateBatchTooMany' || ((options.key === 'exportSaved' || options.key === 'exportUnconfirmed') && languageSwitch) || options.key === 'inboxTemplateSaved' || options.key === 'inboxTemplateRenamed' || options.key === 'inboxTemplateDeleted' || options.key === 'folderMoveDone' || options.key === 'restoredDefaults' || options.key === 'profileWriteFailed' || options.key === 'summarySaved' || options.key === 'summaryWriteFailed' || options.key === 'noteWriteFailed' || options.key === 'tagWriteFailed' || options.key === 'localPresetSaved' || options.key === 'localPresetRenamed' || options.key === 'localPresetDeleted' || options.key === 'presetWriteFailed' || options.key === 'activityUndoMove' || options.key === 'emptyFolderDeleted' || options.key === 'emptyFolderRestored' || options.key === 'searchBatchUndoDone' || options.key === 'moveTargetMissing' || options.key === 'healthSearchRemoved' || ((options.key === 'bookmarkCopied' || options.key === 'bookmarkCopyFailed') && languageSwitch);
  placeToastAction(node, options);
  if (!hold) toastTimer = setTimeout(() => { if (node.dataset.toastStamp === String(stamp)) { node.hidden = true; toastAction = null; } }, 4000);
  return node;
}
function syncBookmarkDenial() {
  const note = $('#bookmark-permission-note');
  if (!note) return;
  note.hidden = !bookmarkAccessDenied;
  note.textContent = bookmarkAccessDenied ? t('permissionDeniedNote') : '';
  const toastNode = $('#toast');
  if (!toastNode || toastNode.hidden || !toastNode.dataset.toastKey) return;
  let args;
  try { args = JSON.parse(toastNode.dataset.toastArgs || 'null'); } catch { args = undefined; }
  if ((toastNode.dataset.toastKey === 'suggestionUndoOne' || toastNode.dataset.toastKey === 'suggestionUndoBack') && args?.id) {
    toastNode.textContent = suggestionUndoOneCopy(args.id);
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'activityUndoMove') {
    const bookmarkId = args?.id || '';
    const importLine = bookmarkId ? importActionLine('undo-move', bookmarkId) : '';
    toastNode.textContent = [t('undone'), importLine].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'batchSkipShownDone') {
    const skipMeta = acceptedSuggestionNote?.kind === 'ignored' ? suggestionMetaLine(metadata[acceptedSuggestionNote.id], { moved: false, ignored: true }) : '';
    const skipDecision = acceptedSuggestionNote?.kind === 'ignored' ? ignoredSuggestionCopy() : '';
    const skipTags = !acceptedSuggestionNote && Array.isArray(suggestionJourney?.ids) ? batchTagKeepCopy({ ...suggestionTagFacts(suggestionJourney.ids), skipped: true }) : '';
    toastNode.textContent = [suggestionJourneyCopy(), skipTags, skipMeta, skipDecision].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'batchSuggestionTags') {
    const acceptDecision = acceptedSuggestionNote?.kind === 'accepted' ? acceptedSuggestionCopy() : '';
    toastNode.textContent = [suggestionJourneyCopy(), batchTagKeepCopy(suggestionTagFacts(batchMoveResult?.appliedIds || [])), acceptDecision].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'batchUndoDone' && args) {
    const undoKept = (batchMoveResult?.placements || []).map(item => item.bookmarkId);
    toastNode.textContent = [suggestionJourneyCopy(), batchTagKeepCopy(suggestionTagFacts(undoKept))].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'batchCancelLeft' && args && Number.isInteger(args.left)) {
    args = batchAcceptArgs({ left: args.left, blocked: args.blocked }, 'cancel');
  }
  if (toastNode.dataset.toastKey === 'duplicateRemovalStatus' || toastNode.dataset.toastKey === 'duplicateUndoStatus') {
    const status = $('#duplicates-list [data-duplicate-status]');
    let detail = null;
    if (status?.dataset.detail) {
      try { detail = JSON.parse(status.dataset.detail); } catch { detail = null; }
    }
    if (!detail && args && (args.kind === 'undo' || args.kind === 'remove')) detail = args;
    if (detail && (detail.kind === 'undo' || detail.kind === 'remove')) {
      const counts = duplicateScopeCounts();
      detail = { ...detail, bookmarks: counts.bookmarks, groups: counts.groups, tagFacts: duplicateTagFacts(), cross: inboxNewDuplicateCopy(inboxNewDuplicateFacts()), health: duplicateHealthCopy(), healthFacts: duplicateHealthFacts() };
    }
    const line = detail?.kind === 'undo' ? duplicateUndoStatus(detail) : duplicateRemovalStatus(detail);
    if (line && toastNode.dataset.toastKey === 'duplicateUndoStatus') {
      const searchLine = detail.search ? t('healthSearchRestored') : '';
      const extra = importActionLine('undo-remove', detail?.importId);
      toastNode.textContent = [searchLine, line, extra].filter(Boolean).join(' ');
      placeToastAction(toastNode, { keep: true });
    return;
    }
    if (line) toastNode.textContent = line;
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'welcomeRules') {
    toastNode.textContent = welcomeRuleCopy();
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'welcomeContinue') {
    toastNode.textContent = deniedContinueCopy();
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'accessBaseline' || toastNode.dataset.toastKey === 'accessBaselineKept') {
    toastNode.textContent = accessRestoreCopy(null, toastNode.dataset.toastKey === 'accessBaselineKept');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'healthDeleteDone' && args) {
    toastNode.textContent = healthDeleteDoneCopy(args.removed, args.skipped);
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'healthDeleteRestored') {
    let saved = null;
    try { saved = JSON.parse(toastNode.dataset.toastArgs || 'null'); } catch { saved = null; }
    const lead = saved?.search ? t('healthSearchRestored') : '';
    toastNode.textContent = [lead, healthDeleteRestoredCopy()].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'healthSearchRemoved') {
    const extra = importActionLine('remove', args?.importId);
    const searchQuery = $('#search-input')?.value.trim() || '';
    toastNode.textContent = [t('healthSearchRemoved'), searchQuery ? searchRemovalLine(searchQuery) : '', extra].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'emptyFolderDeleted' && args) {
    toastNode.textContent = emptyFolderDeletedCopy(args);
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'emptyFolderRestored' && args) {
    toastNode.textContent = emptyFolderRestoredCopy(args);
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'protectedDeleteBlock') {
    toastNode.textContent = protectedDeleteBlockCopy();
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'undoMismatch') {
    toastNode.textContent = undoMismatchCopy(args?.kind === 'remove' ? 'remove' : 'move');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'searchBatchUndoDone' && args && Number.isInteger(args.protected)) {
    const count = language === 'zh' ? args.count : englishCount(args.count, 'bookmark');
    const protectedCount = language === 'zh' ? args.protected : englishCount(args.protected, 'bookmark');
    const left = language === 'zh' ? args.left : englishCount(args.left, 'bookmark');
    toastNode.textContent = t('searchBatchUndoDone', { count, protected: protectedCount, left });
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'searchDeleteDone' && args) {
    const query = $('#search-input')?.value.trim() || '';
    const left = language === 'zh' ? args.protected : englishCount(args.protected, 'bookmark');
    const groupsNow = Number.isInteger(args.groups) ? args.groups : (findDuplicateGroups(scopedBookmarks).exact.length + findDuplicateGroups(scopedBookmarks).possible.length);
    const lead = args.stopped
      ? t('searchDeleteStopped', { removed: args.removed, protected: left })
      : t('searchDeleteDone', { removed: args.removed, left, groups: groupsNow });
    toastNode.textContent = [lead, searchRemovalLine(query)].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'searchMoveRecount' && args) {
    const searchQuery = $('#search-input')?.value.trim() || args.query || '';
    const recount = searchMoveRecountCopy(searchQuery, args);
    const lead = args.undone ? t('undone') : t('searchMoveDone', { moved: args.moved, left: language === 'zh' ? args.stayed : englishCount(args.stayed, 'bookmark') });
    const started = args.scopeId ? folderMoveStartedLine(args.scopeId, args.scope) : '';
    toastNode.textContent = [lead, recount, started, args.importLine].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'searchTagDone' && args) {
    const query = $('#search-input')?.value.trim() || '';
    const facts = searchTagDoneFacts(args.ids || [], args.tag || '');
    const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
    const lead = t('searchTagDone', { tag: args.tag || '', added: phrase(facts.added), already: phrase(facts.already), left: phrase(facts.left) });
    toastNode.textContent = [lead, tagSearchRecountCopy(query)].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'tagSearchRecount') {
    const searchQuery = $('#search-input')?.value.trim() || '';
    const removedNow = args?.removed === true;
    const changedElsewhere = args?.elsewhere === true;
    const recount = searchQuery ? tagSearchRecountCopy(searchQuery) : '';
    const inbox = inboxNoteTagRecountCopy();
    const merged = Number(args?.merged) || 0;
    const mergedLine = merged
      ? (language === 'zh' ? `其中 ${merged} 个和已有标签相同，已并成一个，没有另存一份。` : `${merged === 1 ? '1 tag matched' : merged + ' tags matched'} one already there, so ${merged === 1 ? 'it was' : 'they were'} merged into one and not saved again.`)
      : '';
    const lead = changedElsewhere
      ? (language === 'zh' ? '标签已按这一页保存。另一页刚才打开的内容和现在留下的不一样。以后的分析不会盖掉这些标签。' : 'Tags were saved from this page. What the other page had open is not what stayed. A later analysis does not replace these tags.')
      : removedNow
      ? (language === 'zh' ? '标签已去掉。书签和摘要还在。以后的分析不会再写回标签。' : 'Tags removed. The bookmark and summary are still there. A later analysis will not write tags back.')
      : (language === 'zh' ? '标签已保存。书签和摘要没有改动。以后的分析不会盖掉这些标签。' : 'Tags saved. The bookmark and summary were not changed. A later analysis does not replace these tags.');
    toastNode.textContent = [lead, mergedLine, recount, inbox].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'summarySaved') {
    toastNode.textContent = summarySavedCopy(args || {});
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'summaryWriteFailed' || toastNode.dataset.storageFailure?.endsWith(':summary') || toastNode.dataset.toastKey === 'noteWriteFailed' || toastNode.dataset.storageFailure?.endsWith(':note') || toastNode.dataset.toastKey === 'tagWriteFailed' || toastNode.dataset.storageFailure?.endsWith(':tags')) {
    const failureKind = toastNode.dataset.storageFailure?.endsWith(':note') || toastNode.dataset.toastKey === 'noteWriteFailed' ? 'note' : toastNode.dataset.storageFailure?.endsWith(':tags') || toastNode.dataset.toastKey === 'tagWriteFailed' ? 'tags' : 'summary';
    if (toastNode.dataset.storageRetry !== failureKind) toastNode.dataset.storageRetry = failureKind;
    rewriteStorageFailureToast();
    return;
  }
  if (toastNode.dataset.toastKey === 'libraryDraftDropped') {
    toastNode.textContent = libraryDraftDroppedCopy(args || {});
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'noteInboxRecount') {
    const removedNow = args?.removed === true;
    const changedElsewhere = args?.elsewhere === true;
    const inbox = inboxNoteTagRecountCopy();
    const lead = changedElsewhere
      ? (language === 'zh' ? '笔记已按这一页保存。另一页刚才打开的内容和现在留下的不一样。按意思找不含这篇笔记。' : 'The note was saved from this page. What the other page had open is not what stayed. Search by meaning does not include this note.')
      : removedNow
      ? (language === 'zh' ? '笔记已去掉。书签还在。按意思找本来也不含这篇笔记。' : 'Note removed. The bookmark is still there. Search by meaning did not include this note.')
      : (language === 'zh' ? '笔记已保存。没有改动书签。按意思找不含这篇笔记，已有向量不用为此重建。' : 'Note saved. The bookmark was not changed. Search by meaning does not include this note, so the saved vector does not need a rebuild for it.');
    toastNode.textContent = [lead, inbox].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'healthPermissionDenied') {
    let held = null;
    try { held = JSON.parse($('#check-progress')?.dataset.healthNotStarted || 'null'); } catch { held = null; }
    const planned = Number.isInteger(args?.count) ? args.count : (Number.isInteger(held?.count) ? held.count : null);
    const scopeName = held?.scope || args?.scope || '';
    toastNode.textContent = healthNotStartedCopy(Number.isInteger(planned) ? planned : healthPlannedCount(), scopeName);
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'analysisPermissionDenied') {
    const fresh = analysisDeniedFacts(args?.kind === 'one' ? 'one' : 'batch');
    toastNode.dataset.toastArgs = JSON.stringify(fresh);
    toastNode.textContent = analysisDeniedCopy(fresh);
    const progress = $('#analysis-progress');
    if (progress?.dataset.analysisDenied && !analysisController) {
      progress.dataset.analysisDenied = JSON.stringify(fresh);
      progress.textContent = toastNode.textContent;
    }
    const status = $('#ai-status');
    if (status && !aiSingleActive) status.textContent = toastNode.textContent;
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if ((toastNode.dataset.toastKey === 'exportSaved' || toastNode.dataset.toastKey === 'exportUnconfirmed') && (args?.kind === 'html' || args?.kind === 'csv' || args?.kind === 'data')) {
    const kind = toastNode.dataset.toastKey === 'exportUnconfirmed' && args.kind === 'html' ? 'unconfirmed' : args.kind;
    toastNode.textContent = exportSavedCopy(kind, args).replaceAll('{file}', args.file || '');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'bookmarkCopied' || toastNode.dataset.toastKey === 'bookmarkCopyFailed') {
    const rewritten = t(toastNode.dataset.toastKey, args || undefined);
    if (rewritten && rewritten !== toastNode.dataset.toastKey) toastNode.textContent = rewritten;
    placeToastAction(toastNode, { keep: true });
    if (document.documentElement.dataset.languageSave !== '1') {
      const stamp = toastNode.dataset.toastStamp;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { if (toastNode.dataset.toastStamp === stamp) { toastNode.hidden = true; toastAction = null; } }, 4000);
    }
    return;
  }
  if (toastNode.dataset.toastKey === 'searchDisabled') {
    toastNode.textContent = searchDisabledCopy();
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'inboxTemplateSaved' || toastNode.dataset.toastKey === 'inboxTemplateRenamed' || toastNode.dataset.toastKey === 'inboxTemplateDeleted') {
    toastNode.textContent = inboxTemplateDoneCopy(toastNode.dataset.toastKey, args || {});
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'localPresetSaved' || toastNode.dataset.toastKey === 'localPresetRenamed' || toastNode.dataset.toastKey === 'localPresetDeleted') {
    toastNode.textContent = localPresetDoneCopy(toastNode.dataset.toastKey, args || {});
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'presetWriteFailed' || toastNode.dataset.storageFailure?.endsWith(':preset')) {
    rewriteStorageFailureToast();
    return;
  }
  if (toastNode.dataset.toastKey === 'folderMoveDone') {
    toastNode.textContent = [t('moved'), folderMoveStartedLine(args?.scopeId, args?.scope)].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  if (toastNode.dataset.toastKey === 'restoredDefaults') {
    toastNode.textContent = [t('restoredDefaults'), settingsStartedLine(args?.scopeId, args?.scope)].filter(Boolean).join(' ');
    placeToastAction(toastNode, { keep: true });
    return;
  }
  const rewritten = t(toastNode.dataset.toastKey, args || undefined);
  if (rewritten && rewritten !== toastNode.dataset.toastKey) toastNode.textContent = rewritten;
  placeToastAction(toastNode, { keep: true });
}
const folderRenameDrafts = new Map();
function editorDrafts() {
  return [...document.querySelectorAll('[data-note-editor], [data-tag-editor], [data-summary-editor]')].map(editor => {
    const field = editor.querySelector('textarea, input');
    const opened = field?.dataset.openedNote ?? field?.dataset.openedTags ?? field?.dataset.openedSummary ?? '';
    const focused = editor.contains(document.activeElement);
    return {
      kind: editor.dataset.noteEditor ? 'note' : editor.dataset.tagEditor ? 'tag' : 'summary',
      id: editor.dataset.noteEditor || editor.dataset.tagEditor || editor.dataset.summaryEditor,
      value: field?.value ?? '',
      opened,
      changed: (field?.value ?? '') !== opened && (field?.value ?? '') !== savedDraftValue({ kind: editor.dataset.noteEditor ? 'note' : editor.dataset.tagEditor ? 'tag' : 'summary', id: editor.dataset.noteEditor || editor.dataset.tagEditor || editor.dataset.summaryEditor }),
      connected: editor.isConnected,
      focused
    };
  });
}
function rewriteOpenEditors() {
  document.querySelectorAll('[data-note-editor], [data-tag-editor], [data-summary-editor]').forEach(editor => {
    const kind = editor.dataset.noteEditor ? 'note' : editor.dataset.tagEditor ? 'tag' : 'summary';
    const zh = language === 'zh';
    const hint = editor.querySelector('p.small');
    const save = editor.querySelector('button[type="submit"]');
    const cancel = [...editor.querySelectorAll('button')].find(button => button.type !== 'submit');
    if (kind === 'note') {
      if (hint) hint.textContent = zh ? '留空再保存会去掉笔记。摘要还在。最多 4000 字。按意思找不含这篇笔记；改笔记不会让已有向量失效。' : 'Saving an empty note removes it. A summary stays. 4,000 characters at most. Search by meaning does not include this note, and editing it does not make a saved vector stale.';
      if (save) save.textContent = zh ? '保存笔记' : 'Save note';
    } else if (kind === 'tag') {
      if (hint) hint.textContent = zh ? '用逗号分开。同一个标签再写一次会并成一个，不另存一份。留空再保存会去掉标签。摘要还在。最多 8 个，每个最多 40 字。改标签不会改书签，也不会改摘要。保存后，以后的分析不会盖掉这些标签。' : 'Separate tags with commas. The same tag written again is merged into one and is not saved twice. Saving an empty field removes them. A summary stays. 8 tags at most, 40 characters each. Editing tags does not change the bookmark or the summary. After you save, a later analysis does not replace these tags.';
      if (save) save.textContent = zh ? '保存标签' : 'Save tags';
    } else {
      if (hint) hint.textContent = zh ? '留空再保存会去掉摘要。笔记和标签还在。最多 2000 字。保存后，以后的分析不会盖掉这篇摘要。' : 'Saving an empty summary removes it. The note and tags stay. 2,000 characters at most. After you save, a later analysis does not replace this summary.';
      if (save) save.textContent = zh ? '保存摘要' : 'Save summary';
    }
    if (cancel) cancel.textContent = zh ? '取消' : 'Cancel';
  });
}
function restoreEditorDrafts(drafts) {
  for (const draft of drafts) {
    const bookmark = allBookmarks.find(item => item.id === draft.id) || scopedBookmarks.find(item => item.id === draft.id);
    if (!bookmark) continue;
    if (draft.kind === 'note') openNoteEditor(bookmark);
    else if (draft.kind === 'tag') openTagEditor(bookmark);
    else openSummaryEditor(bookmark);
    const selector = draft.kind === 'note' ? 'data-note-editor' : draft.kind === 'tag' ? 'data-tag-editor' : 'data-summary-editor';
    const editor = document.querySelector(`[${selector}="${CSS.escape(draft.id)}"]`);
    const field = editor?.querySelector('textarea, input');
    if (!field) continue;
    field.value = draft.value;
    if (draft.focused) field.focus();
  }
  rewriteOpenEditors();
}
function selectionFocusTarget() {
  const active = document.activeElement;
  if (!active || active.tagName !== 'BUTTON') return null;
  const id = active.id || '';
  if (!['select-suggestions', 'select-shown-suggestions', 'invert-suggestions', 'clear-suggestions', 'apply-suggestions'].includes(id)) return null;
  return id;
}
function confirmFocusTarget() {
  const dialog = document.querySelector('.confirm-dialog');
  const active = document.activeElement;
  if (!dialog || !active || !dialog.contains(active)) return null;
  const buttons = [...dialog.querySelectorAll('button')];
  const index = buttons.indexOf(active);
  if (index < 0) return null;
  return { dialogId: dialog.id || '', index };
}
function restoreConfirmFocus(target) {
  if (!target) return;
  const dialog = target.dialogId ? document.getElementById(target.dialogId) : document.querySelector('.confirm-dialog');
  if (!dialog) return;
  const buttons = [...dialog.querySelectorAll('button')];
  const button = buttons[target.index];
  if (button) button.focus();
}
function confirmReturnTarget() {
  const dialog = document.querySelector('.confirm-dialog');
  if (!dialog) return null;
  const opener = dialog.returnFocus;
  if (!opener || opener === document.body || !opener.isConnected) return null;
  const row = opener.closest?.('[data-bookmark-id]');
  const buttons = row ? [...row.querySelectorAll('button')].filter(button => button.type !== 'checkbox') : [];
  return {
    id: opener.id || '',
    bookmarkId: row?.dataset.bookmarkId || '',
    index: buttons.indexOf(opener)
  };
}
function focusConfirmReturn(target) {
  if (!target) return false;
  let opener = null;
  if (target.bookmarkId && target.index >= 0) {
    const panel = document.querySelector(`[data-panel="${view}"]`) || document;
    const row = panel.querySelector(`[data-bookmark-id="${CSS.escape(target.bookmarkId)}"]`)
      || document.querySelector(`[data-bookmark-id="${CSS.escape(target.bookmarkId)}"]`);
    opener = row ? [...row.querySelectorAll('button')].filter(button => button.type !== 'checkbox')[target.index] || null : null;
  }
  if (!opener && target.id) opener = document.getElementById(target.id);
  if (!opener || !opener.isConnected) return false;
  opener.focus();
  return document.activeElement === opener;
}
function restoreConfirmReturn(target) {
  const dialog = document.querySelector('.confirm-dialog');
  if (!target) return;
  if (!dialog) {
    focusConfirmReturn(target);
    return;
  }
  let opener = null;
  if (target.bookmarkId && target.index >= 0) {
    const panel = document.querySelector(`[data-panel="${view}"]`) || document;
    const row = panel.querySelector(`[data-bookmark-id="${CSS.escape(target.bookmarkId)}"]`)
      || document.querySelector(`[data-bookmark-id="${CSS.escape(target.bookmarkId)}"]`);
    opener = row ? [...row.querySelectorAll('button')].filter(button => button.type !== 'checkbox')[target.index] || null : null;
  }
  if (!opener && target.id) opener = document.getElementById(target.id);
  if (opener) dialog.returnFocus = opener;
}
function searchBatchDraft() {
  const tag = $('#search-shared-tag');
  const folder = $('#search-new-folder');
  return {
    tag: tag?.value || '',
    tagFocused: Boolean(tag && tag === document.activeElement),
    folder: folder?.value || '',
    folderFocused: Boolean(folder && folder === document.activeElement),
  };
}
function restoreSearchBatchDraft(draft) {
  if (!draft) return;
  const tag = $('#search-shared-tag');
  const folder = $('#search-new-folder');
  if (tag && !tag.value) tag.value = draft.tag || '';
  if (folder && !folder.value) folder.value = draft.folder || '';
  if (draft.tagFocused && tag) tag.focus();
  else if (draft.folderFocused && folder) folder.focus();
}
async function translate() {
  const drafts = editorDrafts();
  const searchDraft = searchBatchDraft();
  const selectionFocus = selectionFocusTarget();
  const confirmFocus = confirmFocusTarget();
  const confirmTarget = confirmReturnTarget();
  const progress = $('#check-progress');
  const progressHold = progress?.dataset.healthHold === '1' ? progress.textContent : '';
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  const libraryList = $('#library-list');
  if (libraryList && $('#search-input')?.value.trim()) libraryList.setAttribute('aria-label', language === 'zh' ? '搜索结果' : 'Search results');
  document.querySelectorAll('[data-note-editor] textarea').forEach(field => field.setAttribute('aria-label', language === 'zh' ? '笔记' : 'Note'));
  document.querySelectorAll('#organize-list input[type="checkbox"], #inbox-list input[type="checkbox"]').forEach(box => box.setAttribute('aria-label', language === 'zh' ? '选择此建议' : 'Select suggestion'));
  document.querySelectorAll('[data-tag-editor] input').forEach(field => field.setAttribute('aria-label', language === 'zh' ? '标签' : 'Tags'));
  const sortControl = $('#library-sort');
  const keptSort = storedLibrarySort(sortControl?.value || appliedLibrarySort);
  document.querySelectorAll('[data-i18n]').forEach(node => {
    if (!node.dataset.i18n) return;
    if (node.closest('.confirm-dialog')) return;
    if (node.id === 'ai-status' && node.dataset.providerStatus) return;
    if (node.id === 'shortcut-status') return paintShortcutStatus();
    if (node === progress && !node.dataset.i18nAttr) return;
    const text = t(node.dataset.i18n);
    if (node.dataset.i18nAttr) node.setAttribute(node.dataset.i18nAttr, text);
    else if (node.tagName === 'SUMMARY') node.firstChild.textContent = text;
    else node.textContent = text;
  });
  if (sortControl) sortControl.value = appliedLibrarySort = keptSort;
  if (progress?.dataset.healthNotStarted && !controller) {
    try {
      const held = JSON.parse(progress.dataset.healthNotStarted);
      progress.textContent = healthNotStartedCopy(held.count, held.scope);
    } catch { progress.textContent = healthNotStartedCopy(); }
  }
  syncBookmarkDenial();
  const continueToast = $('#toast');
  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'welcomeContinue') continueToast.textContent = deniedContinueCopy();
  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'revoked') continueToast.textContent = t('revoked', { page: guidePageName() });
  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'searchDisabled') continueToast.textContent = searchDisabledCopy();
  if (continueToast && !continueToast.hidden && (continueToast.dataset.toastKey === 'accessBaseline' || continueToast.dataset.toastKey === 'accessBaselineKept')) continueToast.textContent = accessRestoreCopy(null, continueToast.dataset.toastKey === 'accessBaselineKept');
  if (continueToast && !continueToast.hidden && (continueToast.dataset.toastKey === 'emptyLibraryGuide' || continueToast.dataset.toastKey === 'importCancel')) continueToast.textContent = importCancelCopy();
  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'importPickerBlocked') {
    const count = hasBookmarkPermission ? allBookmarks.length : (importNotice?.change?.total || 0);
    const phrase = language === 'zh' ? `${count} 条` : englishCount(count, 'bookmark');
    continueToast.dataset.toastArgs = JSON.stringify({ count: phrase });
    continueToast.textContent = t('importPickerBlocked', { count: phrase });
  }
  if ($('#update-notice')?.dataset.kept === '1') showUpdateNotice().catch(() => {});
  document.querySelectorAll('[data-placeholder]').forEach(node => { node.placeholder = t(node.dataset.placeholder); });
  const checkButton = $('#check-links');
  if (checkButton && !controller) checkButton.textContent = t('checkLinks', { scope: libraryScopeName() });
  rewriteExportDuplicateStatus();
  rewriteClearKeptStatus();
  rewriteOpenImportCopy();
  paintSearchToggle();
  paintRunAiLabel();
  // Rewriting option labels clears a select that is not on its first option.
  // Read the stored choice first. Reading the control after the rewrite sees the
  // first option, and a later import refresh would save that as the user's sort.
  updateScopeOptions(); render(); await renderPermissionStatus(); await renderShortcutStatus({ replace: false }); renderProfiles(); renderLocalModelPresets();
  if (view !== 'library' && $('#library-count') && hasBookmarkPermission) renderLibrary();

  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'searchBatchUndoDone') {
    let saved = null;
    try { saved = JSON.parse(continueToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved && Number.isInteger(saved.protected)) {
      const count = language === 'zh' ? saved.count : englishCount(saved.count, 'bookmark');
      const protectedCount = language === 'zh' ? saved.protected : englishCount(saved.protected, 'bookmark');
      const left = language === 'zh' ? saved.left : englishCount(saved.left, 'bookmark');
      continueToast.textContent = t('searchBatchUndoDone', { count, protected: protectedCount, left });
    }
  }
  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'searchDeleteDone') {
    let saved = null;
    try { saved = JSON.parse(continueToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved) {
      const searchQuery = $('#search-input')?.value.trim() || '';
      const left = language === 'zh' ? saved.protected : englishCount(saved.protected, 'bookmark');
      const groupsNow = Number.isInteger(saved.groups) ? saved.groups : (findDuplicateGroups(scopedBookmarks).exact.length + findDuplicateGroups(scopedBookmarks).possible.length);
      const lead = saved.stopped
        ? t('searchDeleteStopped', { removed: saved.removed, protected: left })
        : t('searchDeleteDone', { removed: saved.removed, left, groups: groupsNow });
      continueToast.textContent = [lead, searchRemovalLine(searchQuery)].filter(Boolean).join(' ');
    }
  }
  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'searchTagDone') {
    let saved = null;
    try { saved = JSON.parse(continueToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved) {
      const query = $('#search-input')?.value.trim() || '';
      const facts = searchTagDoneFacts(saved.ids || [], saved.tag || '');
      const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
      const lead = t('searchTagDone', { tag: saved.tag || '', added: phrase(facts.added), already: phrase(facts.already), left: phrase(facts.left) });
      continueToast.textContent = [lead, tagSearchRecountCopy(query)].filter(Boolean).join(' ');
    }
  }
  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'searchMoveRecount') {
    let saved = null;
    try { saved = JSON.parse(continueToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved) {
      const searchQuery = $('#search-input')?.value.trim() || saved.query || '';
      const recount = searchMoveRecountCopy(searchQuery, saved);
      const stayed = language === 'zh' ? saved.stayed : englishCount(saved.stayed, 'bookmark');
      const lead = saved.undone
        ? t('undone')
        : saved.stopped
          ? (saved.renamed ? t('searchMoveFolderRenamed', { moved: saved.moved, protected: stayed }) : t('searchMoveStopped', { moved: saved.moved, protected: stayed }))
          : t('searchMoveDone', { moved: saved.moved, left: stayed });
      continueToast.textContent = [lead, recount].filter(Boolean).join(' ');
    }
  }
  if (continueToast && !continueToast.hidden && continueToast.dataset.toastKey === 'analysisEntryStopped') {
    let saved = null;
    try { saved = JSON.parse(continueToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    continueToast.textContent = analysisEntryStoppedCopy(saved?.mode === 'retry' ? 'retry' : 'resume');
  }
  repaintSemanticHits();
  const semanticNode = $('#semantic-status');
  if (semanticNode?.dataset.peer === '1' && !semanticActive) rewritePeerWork();
  else if (semanticNode?.dataset.providerChanged === '1' && !semanticActive) {
    rememberSemanticStatus({
      modelChanged: semanticNode.dataset.providerKind === 'model',
      addressChanged: semanticNode.dataset.providerKind !== 'model',
    }).catch(()=>{});
  } else if (semanticNode?.dataset.detail && !semanticActive) {
    try {
      const rewritten = semanticStatusFromDetail(JSON.parse(semanticNode.dataset.detail));
      if (rewritten) semanticNode.textContent = rewritten;
    } catch { /* keep the line already shown */ }
  } else if (semanticNode && !semanticActive) rememberSemanticStatus().catch(()=>{});
  rewriteClearStatus();
  if (analysisJobLive) renderAnalysisProgress(analysisJobLive);
  else if (!analysisController) {
    chrome.storage.local.get({ analysisJob: null }).then(saved => {
      if (analysisController || analysisJobLive) return;
      if (saved.analysisJob) renderAnalysisProgress(saved.analysisJob);
      else if (analysisJobUnreadable) renderAnalysisProgress({ unreadable: true });
    }).catch(() => {});
  }
  showWelcomeRules();
  showDeniedProtection();
  deniedImportLine();
  const protectionStatus = $('#protection-status');
  if (protectionStatus?.dataset.state === 'draft') showProtectionDraftStatus(protectionStatus.dataset.draftPeer === '1');
  else if (protectionStatus?.dataset.state === 'peer') showProtectionPeerStatus();
  else if ($('#protected-folder')?.options?.length) restoreProtectionStatus();
  const doneStatus = $('#ai-status');
  if (doneStatus?.dataset.singleDone && !doneStatus.dataset.providerStatus && !aiSingleActive) {
    try { doneStatus.textContent = singleAnalysisDoneCopy({ ...JSON.parse(doneStatus.dataset.singleDone), ...rememberAnalysisScope(doneStatus) }); }
    catch { /* keep the line already shown */ }
  }
  const providerLine = currentProviderStatus();
  if (providerLine) providerStatus($('#ai-status').dataset.providerStatus, providerLine);
  restoreEditorDrafts(drafts);
  restoreSearchBatchDraft(searchDraft);
  restoreConfirmReturn(confirmTarget);
  restoreConfirmFocus(confirmFocus);
  if (!confirmTarget && pendingConfirmReturn && focusConfirmReturn(pendingConfirmReturn)) pendingConfirmReturn = null;
  if (selectionFocus) document.getElementById(selectionFocus)?.focus();
  const selectionNode = $('#suggestion-selection');
  if (selectionNode && view === 'organize' && hasBookmarkPermission) {
    const listed = document.querySelectorAll('#organize-list .bookmark-row').length;
    const total = suggestions().length;
    selectionNode.textContent = suggestionSelectionCopy(total, listed);
  }
  rewriteDuplicateRemovalStatus();
  if (progress && progressHold) {
    progress.dataset.healthHold = '1';
    progress.textContent = rewriteHealthHold(progressHold);
  } else if (controller && runningHealth) {
    rewriteRunningHealth();
  } else if (progress?.dataset.healthNotStarted && !controller) {
    try {
      const held = JSON.parse(progress.dataset.healthNotStarted);
      progress.textContent = healthNotStartedCopy(held.count, held.scope);
    } catch { progress.textContent = healthNotStartedCopy(); }
  } else if (progress?.dataset.healthRetry === '1' && !controller) {
    rewriteHealthRetry(progress);
  } else if (progress?.dataset.healthProgress && !controller && progress.dataset.healthRetry !== '1') {
    try {
      const detail = JSON.parse(progress.dataset.healthProgress);
      const place = healthLineScope(detail);
      progress.textContent = healthProgressLine({ ...detail, ...place, language, stopped: detail.stopped === null ? undefined : detail.stopped });
    } catch { /* keep the line already shown */ }
  }
  document.querySelectorAll('.confirm-dialog').forEach(dialog => {
    if (rewriteHealthConfirm(dialog)) return;
    if (dialog.dataset.confirmLive) { rewriteLiveConfirm(dialog); return; }
    translateConfirmDialog(dialog);
    rememberOpenedClearSettings(dialog);
    const clearBody = dialog.querySelector('[data-clear-counts]');
    if (clearBody) {
      let counts = null;
      try { counts = JSON.parse(clearBody.dataset.clearCounts || 'null'); } catch { counts = null; }
      if (counts?.kind === 'notes' || counts?.kind === 'rules' || counts?.kind === 'profiles') clearBody.textContent = sectionClearBody(counts.kind, counts);
      else if (counts) clearBody.textContent = clearDataBody(counts);
    }
    rewriteLiveConfirm(dialog);
  });
  const healthDialog = $('#health-confirm');
  if (healthDialog) rewriteHealthConfirm(healthDialog);
  rewriteOpenImportCopy();
  if ($('#permission-status')?.childElementCount) renderPermissionStatus().catch(() => {});
}
function storageFailureScope(scopeId, scope) {
  if (!scope) return scope;
  if ((scopeId || 'all') === 'all') return t('all');
  return analysisScopeTitle(scopeId);
}
function rewriteStorageFailureToast() {
  const toastNode = $('#toast');
  if (!toastNode || toastNode.hidden || !toastNode.dataset.storageFailure) return;
  const failure = toastNode.dataset.storageFailure;
  const retry = toastNode.dataset.storageRetry || '';
  let saved = null;
  try { saved = JSON.parse(toastNode.dataset.toastArgs || 'null'); } catch { saved = null; }
  const [, kind] = String(failure).split(':');
  const error = failure.startsWith('quota:') ? { name: 'QuotaExceededError' } : { message: 'write failed' };
  const scope = storageFailureScope(saved?.scopeId, saved?.scope);
  toastNode.textContent = kind === 'import' ? importReportSaveFailure(error) : storageFailureText(error, kind || undefined, saved?.scopeId, scope);
  toastNode.dataset.storageFailure = failure;
  if (!retry) return;
  toastNode.dataset.storageRetry = retry;
  placeToastAction(toastNode, { action: { labelKey: 'storageRetry', run: () => retryStorageWrite(retry) } });
  toastNode.dataset.storageFailure = failure;
  toastNode.dataset.storageRetry = retry;
}

function searchMoveRecountCopy(query, facts) {
  if (!query) return '';
  const counts = searchRemovalRecount(query);
  const moved = Number(facts?.moved) || 0;
  const stayed = Number(facts?.stayed) || 0;
  const undone = facts?.undone === true;
  const zh = language === 'zh';
  if (undone) {
    return zh
      ? `搜索词还在。撤销后按搜索结果重数，现在 ${counts.shown} 条。放回去的又在结果里。当前范围现在 ${counts.scopeBookmarks} 条，不是这个搜索条数。这次撤销没有再移动别的。`
      : `The search text stays. After undo, these results recount to ${englishCount(counts.shown, 'result')}. The one put back is listed again. This folder now has ${englishCount(counts.scopeBookmarks, 'bookmark')}, not this search count. This undo did not move anything else.`;
  }
  return zh
    ? `搜索词还在。按搜索结果重数，现在 ${counts.shown} 条。这一次移动了 ${moved} 条，不能移动或删除的 ${stayed} 条留着。当前范围现在 ${counts.scopeBookmarks} 条，不是这个搜索条数。`
    : `The search text stays. These results recount to ${englishCount(counts.shown, 'result')}. This move moved ${englishCount(moved, 'bookmark')} and left ${englishCount(stayed, 'bookmark')} that cannot be moved or removed. This folder now has ${englishCount(counts.scopeBookmarks, 'bookmark')}, not this search count.`;
}
function searchRemovalLine(query) {
  if (!query) return '';
  const searchRecount = searchRemovalRecount(query);
  return language === 'zh'
    ? `搜索词还在。搜索结果现在 ${searchRecount.shown} 条，其中失效 ${searchRecount.failed} 条，标了再查 ${searchRecount.marked} 条，其中重复 ${searchRecount.groups} 组。失效筛选按当前范围重数，现在 ${searchRecount.scopeFailed} 条失效，其中 ${searchRecount.scopeMarked} 条标了再查。重复页按当前范围重数，现在 ${searchRecount.scopeGroups} 组，不是这个搜索条数。`
    : `The search text stays. Search results now show ${englishCount(searchRecount.shown, 'result')}, with ${englishCount(searchRecount.failed, 'broken mark')}, ${searchRecount.marked} marked to look at again, with ${englishCount(searchRecount.groups, 'duplicate group')}. The broken filter recounts the current folder: ${englishCount(searchRecount.scopeFailed, 'broken mark')}, ${searchRecount.scopeMarked} marked to look at again. The duplicate page recounts the current folder: ${englishCount(searchRecount.scopeGroups, 'group')}, not this search.`;
}

function emptyFolderRestoredCopy(facts = {}) {
  const restoredCount = Number(facts.restored) || 0;
  const listed = Number(facts.listed) || 0;
  const followed = Number(facts.followed) || 0;
  const started = folderMoveStartedLine(facts.scopeId, facts.scope);
  const ruleBack = followed
    ? (language === 'zh'
      ? `跟着放回的目录规则有 ${followed} 条，还挂在新目录上。`
      : `${englishCount(followed, 'folder rule')} ${followed === 1 ? 'follows' : 'follow'} the folder that came back.`)
    : (language === 'zh' ? '放回的目录没有自己的规则。' : 'The folder that came back has no rule of its own.');
  return language === 'zh'
    ? `空目录已放回。放回 ${restoredCount} 层，和删掉时的层级一样。${ruleBack}开始时的范围现在列出 ${listed} 个空目录。${started}`
    : `Empty folder restored. ${englishCount(restoredCount, 'level')} ${restoredCount === 1 ? 'is' : 'are'} back, the same depth as before. ${ruleBack} The folder when this started now lists ${englishCount(listed, 'empty folder')}. ${started}`;
}
function emptyFolderTwinLine(count) {
  const twins = Number(count) || 0;
  if (!twins) return '';
  return language === 'zh'
    ? `这个名字旁边还有 ${twins} 个空目录。删掉的是这一行。`
    : `${twins === 1 ? 'One empty folder' : englishCount(twins, 'empty folder')} with this name ${twins === 1 ? 'sits' : 'sit'} beside this row. Delete removes this row.`;
}
function emptyFolderDeletedCopy(facts = {}) {
  const removedCount = Number(facts.removed) || 0;
  const nested = Number(facts.nested) || 0;
  const listed = Number(facts.listed) || 0;
  const markedLeft = Number(facts.marked) || 0;
  const started = folderMoveStartedLine(facts.scopeId, facts.scope);
  return language === 'zh'
    ? `已删除 ${removedCount} 个空目录。${nested ? `里面 ${nested} 个一起删了。` : ''}开始时的范围还列出 ${listed} 个空目录。${markedLeft ? `这 ${markedLeft} 条目录规则还留在删掉的目录上。放回去才会跟着新目录。` : '删掉的这些目录没有自己的规则。'}上面的目录还在的话，可以按原来的层级放回去。${started}`
    : `Deleted ${englishCount(removedCount, 'empty folder')}.${nested ? ` ${englishCount(nested, 'empty folder')} inside went with it.` : ''} The folder when this started still lists ${englishCount(listed, 'empty folder')}. ${markedLeft ? `${englishCount(markedLeft, 'folder rule')} ${markedLeft === 1 ? 'stays' : 'stay'} on the deleted folder until you put it back.` : 'None of these folders had a rule of its own.'} You can put the same depth back if the folder above is still there. ${started}`;
}
function protectedDeleteFacts() {
  const scope = scopedBookmarks.length;
  const held = scopedBookmarks.filter(item => !item.managed && hasRule(item, 'protect')).length;
  const undoable = history.filter(entry => entry && !entry.undone && activitySettled(entry) && (entry.action === 'remove' || (entry.fromPath && entry.toPath && entry.action !== 'remove-folder'))).length;
  return { scope, held, undoable };
}
function protectedDeleteBlockCopy(facts = protectedDeleteFacts(), heldBack = true) {
  const scope = language === 'zh' ? facts.scope : englishCount(facts.scope, 'bookmark');
  const held = language === 'zh' ? facts.held : englishCount(facts.held, 'bookmark');
  const undoable = language === 'zh' ? facts.undoable : englishCount(facts.undoable, 'row');
  const lead = heldBack
    ? (language === 'zh' ? '这一条不能移动或删除，所以没有删。其余结果留着。' : 'This one cannot be moved or removed, so it was not deleted. The other results stay.')
    : (language === 'zh' ? '这一条可以删除。确认后才会删。' : 'This one can be removed. It is removed only after you continue.');
  return language === 'zh'
    ? `${lead}当前范围现在 ${scope} 条，其中 ${held} 条不能移动或删除，都留着。操作记录里可以撤销的还有 ${undoable} 条。这次没有撤销它们，也没有再打开地址。`
    : `${lead} This folder now has ${scope}. ${held} cannot be moved or removed and stay. Activity still has ${undoable} that can be undone. This did not undo them, and no address was opened.`;
}
function removalProgressScope() {
  const node = $('#check-progress');
  let detail = null;
  try { detail = JSON.parse(node?.dataset.removalProgress || 'null'); } catch { detail = null; }
  if (!detail || !detail.scopeId) return null;
  const currentId = $('#scope-select')?.value || 'all';
  if (detail.scopeId === currentId) return null;
  const source = scopeFromLoadedTree(detail.scopeId);
  return {
    ...detail,
    scopeMoved: true,
    bookmarks: source.bookmarks.length,
    bookmarksSource: source.bookmarks,
  };
}
function removalScopePhrase(detail) {
  const count = language === 'zh' ? `${detail.bookmarks} 条` : String(detail.bookmarks);
  if (!detail.scopeMoved) return language === 'zh' ? `当前范围现在 ${count}` : `This scope now has ${detail.bookmarks}`;
  const name = detail.scopePath || detail.scopeName || '';
  return language === 'zh'
    ? `开始时的「${name}」现在 ${count}`
    : `“${name}”, the folder when this started, now has ${detail.bookmarks}`;
}
function removedBookmarkProgress(searchQuery) {
  const pinned = removalProgressScope();
  const left = pinned ? pinned.bookmarksSource : scopedBookmarks;
  const summary = summarizeHealthResults(left, checks);
  const groups = findDuplicateGroups(left);
  const groupCount = groups.exact.length + groups.possible.length;
  const suggestionCount = pinned
    ? suggestions().filter(item => left.some(bookmark => bookmark.id === item.bookmark?.id)).length
    : suggestions().length;
  const searchLine = searchQuery ? searchRemovalLine(searchQuery) : '';
  const place = pinned ? removalScopePhrase(pinned) : (language === 'zh' ? `当前范围现在 ${left.length} 条` : `This scope now has ${left.length}`);
  return language === 'zh'
    ? `这一条已删除。这次检查没有删除它，是你确认后删的。${place}。已保存的检查结果 ${summary.total} 条，其中失效 ${summary.failed} 条。重复组现在 ${groupCount} 组。目录建议按剩下的书签重算，现在 ${suggestionCount} 条。删掉的这一条不在里面，失效标记也不再算它。${searchLine}`
    : `This one is removed. This check did not remove it. You confirmed the removal. ${place}. Saved checks: ${summary.total}, including ${englishCount(summary.failed, 'broken mark')}. Duplicate groups: ${groupCount}. Folder suggestions refresh from the bookmarks that remain: ${suggestionCount}. This one is no longer included, and its broken mark is not counted. ${searchLine}`;
}

function healthRetrySentence(check) {
  const plain = readableHealthCheck(check) ? healthPlain(check) : null;
  if (!plain) return '';
  const why = plain.why ? plain.why.replace(/\s+/g, ' ').trim() : '';
  return language === 'zh'
    ? `只再查了这一条：${plain.label}。${why}其余结果留着。这次检查没有删除书签。`
    : `Checked only this one: ${plain.label}. ${why} The other results stay. This check did not delete a bookmark.`;
}
function rewriteHealthRetry(node = $('#check-progress')) {
  if (!node || node.dataset.healthRetry !== '1') return '';
  const say = healthRetrySentence(checks[node.dataset.healthRetryId]);
  if (say) node.textContent = say;
  return say;
}
function rewriteHealthHold(text) {
  const zh = language === 'zh';
  if (/这一条已删除|This one is removed/.test(text)) {
    const searchQuery = $('#check-progress')?.dataset.searchRecount === '1' ? ($('#search-input')?.value.trim() || '') : '';
    return removedBookmarkProgress(searchQuery);
  }
  if (/已恢复这一条|Restored this one/.test(text)) {
    const node = $('#check-progress');
    if (node?.dataset.healthScopePinned === '1') {
      let started = null;
      try { started = JSON.parse(node.dataset.removalProgress || 'null'); } catch { started = null; }
      const source = scopeFromLoadedTree(started?.scopeId);
      const summary = summarizeHealthResults(source.bookmarks, checks);
      const name = started?.scopePath || '';
      const place = zh
        ? `开始时的「${name}」现在有 ${source.bookmarks.length} 条`
        : `“${name}”, the folder when this started, now has ${source.bookmarks.length}`;
      return zh
        ? `已恢复这一条。${place}。已保存的检查结果 ${summary.total} 条。这次没有再打开地址。`
        : `Restored this one. ${place}. Saved checks: ${summary.total}. No address was opened again.`;
    }
    if (node?.dataset.healthRestore === '1' || node?.dataset.healthDelete) return healthDeleteRestoredCopy();
    const summary = summarizeHealthResults(scopedBookmarks, checks);
    const suggestionCount = suggestions().length;
    const kept = $('#check-progress')?.dataset.healthRestore === 'kept';
    const marked = duplicateHealthFacts().marked;
    const markLine = zh
      ? `其中失效 ${summary.failed} 条，标了再查 ${marked} 条。`
      : `including ${englishCount(summary.failed, 'link that did not open', 'links that did not open')}. ${marked} ${marked === 1 ? 'is' : 'are'} marked to look at again. `;
    return zh
      ? (kept
        ? `已恢复这一条。当前范围里现在有 ${scopedBookmarks.length} 条。已保存的检查结果 ${summary.total} 条，${markLine}原来的链接结果跟着这条，这次没有再打开地址。目录建议现在 ${suggestionCount} 条。`
        : `已恢复这一条。当前范围里现在有 ${scopedBookmarks.length} 条。已保存的检查结果 ${summary.total} 条，${markLine}这条还没有新的检查结果。这次没有再打开地址。目录建议现在 ${suggestionCount} 条。`)
      : (kept
        ? `Restored this one. This scope now has ${scopedBookmarks.length}. Saved checks: ${summary.total}, ${markLine}The earlier link result stays with it. No address was opened again. Folder suggestions: ${suggestionCount}.`
        : `Restored this one. This scope now has ${scopedBookmarks.length}. Saved checks: ${summary.total}, ${markLine}This one has no new check yet. No address was opened again. Folder suggestions: ${suggestionCount}.`);
  }
  const removed = text.match(/已删掉 (\d+) 条重复|Removed (\d+) duplicate/);
  if (removed) {
    const node = $('#check-progress');
    let detail = null;
    try { detail = JSON.parse(node?.dataset.duplicateRemoval || 'null'); } catch { detail = null; }
    if (!detail || !Number.isInteger(detail.count)) detail = { count: Number(removed[1] || removed[2]) };
    else detail = { ...detail, healthFacts: duplicateHealthFacts() };
    return duplicateRemovalNote(detail);
  }
  if (/这个筛选里已删除|from this filter/.test(text)) {
    const node = $('#check-progress');
    let detail = null;
    try { detail = JSON.parse(node?.dataset.healthDelete || 'null'); } catch { detail = null; }
    const removed = Number.isInteger(detail?.removed) ? detail.removed : Number((text.match(/已删除 (\d+) 条|Removed (\d+)/) || []).slice(1).find(Boolean) || 0);
    const skipped = Number.isInteger(detail?.skipped) ? detail.skipped : 0;
    return healthDeleteDoneCopy(removed, skipped);
  }
  if (/不能移动或删除|cannot be moved or removed/.test(text)) {
    const node = $('#check-progress');
    if (node?.dataset.protectedDelete === '1') return protectedDeleteBlockCopy();
    return zh
      ? '这条现在不能移动或删除，所以没有删。其余结果留着。没有再打开别的地址。'
      : 'This one cannot be moved or removed now, so it was not removed. The other results stay. No other address was opened.';
  }
  if (/删掉或移走|deleted or moved/.test(text)) {
    return zh
      ? '这条已经删掉或移走了，这里没有再删。其余结果留着。没有再打开别的地址。'
      : 'This one was deleted or moved, so nothing was removed from here. The other results stay. No other address was opened.';
  }
  if (/检查结束|检查已停下|Check finished|Check stopped/.test(text)) {
    const node = $('#check-progress');
    let detail = null;
    try { detail = JSON.parse(node?.dataset.healthProgress || 'null'); } catch { detail = null; }
    if (detail) {
      const place = healthLineScope(detail);
      return healthProgressLine({ ...detail, ...place, language, stopped: detail.stopped === null ? undefined : detail.stopped });
    }
  }
  return text;
}
function showView(name) {
  view = name;
  if (name !== 'settings') {
    aiTargetId = null;
    const status = $('#ai-status');
    if (status) {
      status.textContent = '';
      delete status.dataset.singleDone;
    }
  } else if ($('#protection-status')?.dataset.state === 'draft') showProtectionDraftStatus($('#protection-status').dataset.draftPeer === '1');
  else restoreProtectionStatus();
  paintRunAiLabel();
  document.querySelectorAll('[data-view]').forEach(node => {
    const on = node.dataset.view === name;
    node.classList.toggle('active', on);
    if (on) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-panel]').forEach(node => { node.hidden = node.dataset.panel !== name; });
  if (ruleListsStale) {
    ruleListsStale = false;
    renderLibrary();
    renderOrganize();
    renderDuplicates();
    renderHealth();
    renderInbox();
  }
  render();
  const toastNode = $('#toast');
  if (toastNode && !toastNode.hidden && toastNode.dataset.toastKey === 'welcomeContinue') toastNode.textContent = deniedContinueCopy();
  if (toastNode && !toastNode.hidden && toastNode.dataset.toastKey === 'revoked') toastNode.textContent = t('revoked', { page: guidePageName() });
  if (toastNode && !toastNode.hidden && toastNode.dataset.toastKey === 'searchDisabled') toastNode.textContent = searchDisabledCopy();
  if (toastNode && !toastNode.hidden && (toastNode.dataset.toastKey === 'accessBaseline' || toastNode.dataset.toastKey === 'accessBaselineKept')) toastNode.textContent = accessRestoreCopy(null, toastNode.dataset.toastKey === 'accessBaselineKept');
  showWelcomeRules();
}


function bookmarksAddedSince(items, since) {
  const start = Number(since);
  if (!Number.isFinite(start) || start <= 0) return [];
  return (items || []).filter(item => Number.isFinite(Number(item?.dateAdded)) && Number(item.dateAdded) >= start);
}
function recentBookmarks(items) {
  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => (b.item.dateAdded || 0) - (a.item.dateAdded || 0) || b.index - a.index)
    .map(entry => entry.item);
}
function analysisScopeCounts() {
  const held = scopedBookmarks.filter(item => hasRule(item, 'noCloud')).length;
  const eligible = scopedBookmarks.length - held;
  return { eligible, held, send: Math.min(20, eligible) };
}
function paintRunAiLabel() {
  const button = $('#run-ai');
  if (!button) return;
  if (aiTargetId) {
    button.textContent = language === 'zh' ? '分析已选择的书签' : 'Analyze selected bookmark';
    return;
  }
  if (!hasBookmarkPermission) {
    button.textContent = t('runAi');
    return;
  }
  const { eligible, held, send } = analysisScopeCounts();
  const heldNote = held
    ? (language === 'zh' ? `，${held} 条不发送` : `, ${held} not sent`)
    : '';
  button.textContent = language === 'zh'
    ? (eligible > 20 ? `分析范围内前 20 条${heldNote}` : `分析范围内这 ${send} 条${heldNote}`)
    : (eligible > 20 ? `Analyze the first 20 in scope${heldNote}` : `Analyze these ${send} in scope${heldNote}`);
}
function updateScopeOptions() {
  const select = $('#scope-select'); const selected = storedLibraryScope(select.dataset.pendingScope || select.value || 'all');
  select.replaceChildren(); const all = el('option', '', t('all')); all.value = 'all'; select.append(all);
  for (const folder of allFolders) { const option = el('option', '', folder.path); option.value = folder.id; select.append(option); }
  const chosen = [...select.options].some(option => option.value === selected) ? selected : 'all';
  select.value = chosen;
  if (chosen === 'all') delete select.dataset.pendingScope;
  else select.dataset.pendingScope = chosen;
  const checkButton = $('#check-links');
  if (checkButton) checkButton.textContent = t('checkLinks', { scope: libraryScopeName() });
  const exportButton = $('#export-bookmarks');
  if (exportButton) {
    const scopeId = $('#scope-select')?.value || 'all';
    exportButton.textContent = !scopeId || scopeId === 'all'
      ? t('exportBookmarks')
      : t('exportBookmarksScoped', { scope: libraryScopeName() });
  }
  const protectedSelect = $('#protected-folder');
  const remembered = readProtectionStatusMemory();
  const protectedId = protectedSelect.value || protectedSelect.dataset.chosen || remembered?.folderId || '';
  const heldDraft = protectionDraft && protectionDraft.id === protectedId && protectionChecksDiffer(protectionDraft.checks, protectionChecksFor(protectedId)) ? protectionDraft : null;
  protectedSelect.replaceChildren();
  for (const folder of allFolders) { const option = el('option','',folder.path); option.value = folder.id; protectedSelect.append(option); }
  if ([...protectedSelect.options].some(option => option.value === protectedId)) protectedSelect.value = protectedId;
  if (protectedSelect.value) protectedSelect.dataset.chosen = protectedSelect.value;
  protectionDraft = heldDraft;
  renderProtection();
  if (heldDraft) showProtectionDraftStatus($('#protection-status')?.dataset.draftPeer === '1');
  else restoreProtectionStatus();
}

function healthLineScope(detail) {
  const id = detail?.scopeId || $('#check-progress')?.dataset.healthScope || '';
  const current = $('#scope-select')?.value || 'all';
  const name = detail?.scopeName || '';
  if (!name || !id || id === current) return { scopeName: '', scopeMoved: false };
  return { scopeName: name, scopeMoved: true };
}
function rememberRunningHealth(detail) {
  if (!detail) return;
  runningHealth = detail;
  const node = $('#check-progress');
  if (!node) return;
  node.dataset.healthProgress = JSON.stringify(detail);
  const place = healthLineScope(detail);
  node.textContent = healthProgressLine({ ...detail, ...place, language, stopped: detail.stopped === null ? undefined : detail.stopped });
}
function rewriteRunningHealth() {
  const node = $('#check-progress');
  if (!node || !controller || !runningHealth) return;
  node.dataset.healthProgress = JSON.stringify(runningHealth);
  const place = healthLineScope(runningHealth);
  node.textContent = healthProgressLine({ ...runningHealth, ...place, language, stopped: runningHealth.stopped === null ? undefined : runningHealth.stopped });
}
function scopeFromLoadedTree(id) {
  if (!id || id === 'all') return { bookmarks: allBookmarks, folders: allFolders };
  if (!folderMap.has(id)) return { bookmarks: [], folders: [] };
  const folderIds = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of allFolders) {
      if (folderIds.has(folder.id) || !folderIds.has(folder.parentId)) continue;
      folderIds.add(folder.id);
      grew = true;
    }
  }
  return {
    bookmarks: allBookmarks.filter(item => folderIds.has(item.parentId)),
    folders: allFolders.filter(item => folderIds.has(item.id)),
  };
}
async function updateScope({reset = true} = {}) {
  holdLibraryDrafts(editorDrafts());
  const id = $('#scope-select').value, generation = ++scopeGeneration;
  const scoped = scopeFromLoadedTree(id);
  let bookmarks = scoped.bookmarks, folders = scoped.folders;
  if (generation !== scopeGeneration || id !== $('#scope-select').value) return;
  scopedBookmarks = bookmarks; scopedFolders = folders;
  if (reset) { displayLimit = 50; folderLimit = 50; organizeLimit = 100; emptyFolderLimit = 50; inboxLimit = 100; duplicateLimit = 100; historyLimit = 100; const keptSelection = new Set(batchSelection); const keptResult = batchMoveResult; suggestionSources.clear(); inboxSelection.clear(); duplicateKeep.clear(); duplicateSelected.clear(); selectedDestinations.clear(); batchSelection = keptSelection; batchMoveResult = keptResult; }
  const checkButton = $('#check-links');
  if (checkButton) checkButton.textContent = t('checkLinks', { scope: libraryScopeName() });
  const exportButton = $('#export-bookmarks');
  if (exportButton) {
    exportButton.textContent = !id || id === 'all'
      ? t('exportBookmarks')
      : t('exportBookmarksScoped', { scope: libraryScopeName() });
  }
  rewriteExportDuplicateStatus();
  rewriteClearKeptStatus();
  rewriteOpenImportCopy();
  if (batchMoveResult?.placements) batchMoveResult.duplicateFacts = batchDuplicateFacts(batchMoveResult.placements);
  // A finish line belongs to the run that produced it. Leaving it up after
  // the folder changes makes "looked at 5" sit next to an empty folder.
  // A check that is still running keeps its counts. A language change rewrites
  // that same sentence instead of clearing it.
  const progress = $('#check-progress');
  if (progress && controller) {
    rewriteRunningHealth();
  } else if (progress && !healthRetryActive && progress.dataset.healthHold === '1' && progress.dataset.healthScope && progress.dataset.healthScope !== id) {
    let detail = null;
    try { detail = JSON.parse(progress.dataset.healthProgress || 'null'); } catch { detail = null; }
    if (detail) {
      const place = healthLineScope({ ...detail, scopeId: progress.dataset.healthScope });
      progress.textContent = healthProgressLine({ ...detail, ...place, language, stopped: detail.stopped === null ? undefined : detail.stopped });
    } else progress.textContent = '';
  } else if (progress && !healthRetryActive && progress.dataset.healthHold !== '1' && !progress.dataset.healthNotStarted && progress.dataset.healthRetry !== '1') progress.textContent = '';
  else if (progress?.dataset.healthNotStarted && !controller) {
    try {
      const held = JSON.parse(progress.dataset.healthNotStarted);
      progress.textContent = healthNotStartedCopy(held.count, held.scope);
    } catch { progress.textContent = healthNotStartedCopy(); }
  }
  if (analysisController && analysisJobLive) renderAnalysisProgress(analysisJobLive);
  paintSingleAnalysisWorking();
  if (!analysisController) {
    const progress = $('#analysis-progress');
    let denied = null;
    try { denied = JSON.parse(progress?.dataset.analysisDenied || 'null'); } catch { denied = null; }
    if (denied) {
      const fresh = analysisDeniedFacts(denied.kind === 'one' ? 'one' : 'batch');
      progress.dataset.analysisDenied = JSON.stringify(fresh);
      progress.textContent = analysisDeniedCopy(fresh);
      const status = $('#ai-status');
      if (status && !aiSingleActive) status.textContent = progress.textContent;
      const toastNode = $('#toast');
      if (toastNode && !toastNode.hidden && toastNode.dataset.toastKey === 'analysisPermissionDenied') {
        toastNode.dataset.toastArgs = JSON.stringify(fresh);
        toastNode.textContent = progress.textContent;
      }
    } else {
      const savedJob = storedAnalysisJob(analysisJobLive) || storedAnalysisJob(lastAnalysisJob);
      if (savedJob) renderAnalysisProgress(savedJob);
      else if (analysisJobUnreadable) renderAnalysisProgress({ unreadable: true });
    }
  } else if (analysisJobLive) renderAnalysisProgress(analysisJobLive);
  rewriteClearStatus();
  const doneStatus = $('#ai-status');
  if (doneStatus?.dataset.singleDone && !doneStatus.dataset.providerStatus && !aiSingleActive) {
    try { doneStatus.textContent = singleAnalysisDoneCopy({ ...JSON.parse(doneStatus.dataset.singleDone), ...rememberAnalysisScope(doneStatus) }); }
    catch { /* keep the line already shown */ }
  }
  document.querySelectorAll('.confirm-dialog').forEach(rewriteLiveConfirm);
  if (view === 'organize' || view === 'inbox') {
    if (view === 'inbox' || suggestionJourney) showBatchResult();
    const journeyToast = $('#toast');
    if (journeyToast && !journeyToast.hidden && ['batchSkipShownDone', 'batchSuggestionTags', 'batchUndoDone'].includes(journeyToast.dataset.toastKey)) {
      const tags = journeyToast.dataset.toastKey === 'batchSkipShownDone'
        ? (acceptedSuggestionNote?.kind === 'ignored' || !Array.isArray(suggestionJourney?.ids) ? '' : batchTagKeepCopy({ ...suggestionTagFacts(suggestionJourney.ids), skipped: true }))
        : batchTagKeepCopy(suggestionTagFacts(journeyToast.dataset.toastKey === 'batchUndoDone' ? (batchMoveResult?.placements || []).map(item => item.bookmarkId) : (batchMoveResult?.appliedIds || [])));
      const decision = journeyToast.dataset.toastKey === 'batchSkipShownDone' && acceptedSuggestionNote?.kind === 'ignored'
        ? [suggestionMetaLine(metadata[acceptedSuggestionNote.id], { moved: false, ignored: true }), ignoredSuggestionCopy()]
        : journeyToast.dataset.toastKey === 'batchSuggestionTags' && acceptedSuggestionNote?.kind === 'accepted'
          ? [acceptedSuggestionCopy()]
          : [];
      journeyToast.textContent = [suggestionJourneyCopy(), tags, ...decision].filter(Boolean).join(' ');
    }
  }
  const grantToast = $('#toast');
  if (grantToast && !grantToast.hidden && (grantToast.dataset.toastKey === 'accessBaseline' || grantToast.dataset.toastKey === 'accessBaselineKept')) grantToast.textContent = accessRestoreCopy(null, grantToast.dataset.toastKey === 'accessBaselineKept');
  if (grantToast && !grantToast.hidden && (grantToast.dataset.toastKey === 'inboxTemplateSaved' || grantToast.dataset.toastKey === 'inboxTemplateRenamed' || grantToast.dataset.toastKey === 'inboxTemplateDeleted')) {
    let saved = null;
    try { saved = JSON.parse(grantToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved) grantToast.textContent = inboxTemplateDoneCopy(grantToast.dataset.toastKey, saved);
  }
  if (grantToast && !grantToast.hidden && grantToast.dataset.toastKey === 'summarySaved') {
    let saved = null;
    try { saved = JSON.parse(grantToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved) grantToast.textContent = summarySavedCopy(saved);
  }
  if (grantToast && !grantToast.hidden && grantToast.dataset.toastKey === 'activityUndoMove') {
    let saved = null;
    try { saved = JSON.parse(grantToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    const bookmarkId = saved?.id || '';
    const importLine = bookmarkId ? importActionLine('undo-move', bookmarkId) : '';
    grantToast.textContent = [t('undone'), importLine].filter(Boolean).join(' ');
  }
  render();
  paintRunAiLabel();
}
function selectedSearchEngineIds() {
  return ['google', 'bing', 'ddg', 'baidu'].filter(id => $(`#engine-${id}`)?.checked);
}
function siteAccessGranted(all) {
  const origins = all?.origins || [];
  return origins.some(origin => origin === 'http://*/*' || origin === 'https://*/*' || origin === '*://*/*' || origin === '<all_urls>');
}
function healthNotStartedFacts(count) {
  const planned = Number.isInteger(count) ? count : healthPlannedCount();
  return { count: planned, scope: libraryScopeName() };
}
function healthNotStartedCopy(count, scopeName) {
  const planned = Number.isInteger(count) ? count : healthPlannedCount();
  const shown = language === 'zh' ? planned : englishCount(planned, 'bookmark');
  const scope = scopeName || libraryScopeName();
  const zh = language === 'zh';
  return zh
    ? `没有允许访问这些网站，所以这次检查不启动。打开时的范围「${scope}」有 ${shown} 条。没有打开任何网址，也没有删除。换范围不会把这句改成后来的范围。再点同一个检查按钮才会重新申请。在此之前网站仍是未允许。`
    : `Site access was not allowed, so this check does not start. “${scope}”, the scope when this opened, has ${shown}. No address is opened and nothing was deleted. Changing the folder does not rewrite this line as the later scope. Ask again with the same check button. Websites stay not allowed until then.`;
}
function analysisScopePhrase(count) {
  const value = Number.isInteger(count) ? count : 0;
  return language === 'zh' ? `${value} 条` : englishCount(value, 'bookmark');
}
function analysisDeniedFacts(kind) {
  const pageContent = Boolean($('#analysis-page-content')?.checked);
  const looking = $('#scope-select')?.value || 'all';
  const scope = libraryScopeName();
  const one = kind === 'one' && aiTargetId ? scopedBookmarks.filter(item => item.id === aiTargetId) : null;
  const source = one || scopedBookmarks;
  const total = source.length;
  const held = source.filter(item => hasRule(item, 'noCloud')).length;
  const eligible = source.filter(item => !hasRule(item, 'noCloud') && (kind === 'one' || !pageContent || !hasRule(item, 'noCheck')) && (kind === 'one' || !metadata[item.id]?.summary?.trim()));
  const wouldSend = kind === 'one' ? Math.min(one ? eligible.length : 20, eligible.length) : eligible.length;
  return { kind, scope, looking, total, held, eligible: eligible.length, wouldSend, pageContent: kind === 'batch' && pageContent };
}
function analysisDeniedCopy(facts) {
  const zh = language === 'zh';
  const current = facts || analysisDeniedFacts('batch');
  const scope = current.scope || libraryScopeName();
  const total = analysisScopePhrase(current.total);
  const held = analysisScopePhrase(current.held);
  const eligible = analysisScopePhrase(current.eligible);
  const wouldSend = analysisScopePhrase(current.wouldSend);
  const stay = current.held === 1 ? 'stays' : 'stay';
  const counts = zh
    ? `当前范围「${scope}」有 ${total}，其中可分析 ${eligible}，这次会发送 ${wouldSend}，不发送 ${held}。`
    : `“${scope}” has ${total}, ${eligible} can be analyzed, this run would send ${wouldSend}, and ${held} ${stay} unsent.`;
  const pages = current.kind === 'one'
    ? (zh ? '这次本来就不发送网页正文。' : 'Page text was not going to be sent.')
    : (current.pageContent
      ? (zh ? '勾了抓取网页正文，这次也不抓、不发送。' : 'Page text was checked, but it is not fetched or sent.')
      : (zh ? '这次本来就不抓网页正文。' : 'Page text was not going to be fetched.'));
  return zh
    ? `没有允许访问这个服务，所以这次分析不开始。${counts}没有发送标题、网址或目录。${pages}书签没有移动或删除。再点同一个分析按钮才会重新申请。在此之前这个服务仍是未允许。`
    : `Access to this provider was not allowed, so this analysis does not start. ${counts} No title, address or folder was sent. ${pages} No bookmark was moved or deleted. Ask again with the same analysis button. This provider stays not allowed until then.`;
}
function rememberAnalysisDenied(facts) {
  const progress = $('#analysis-progress');
  const status = $('#ai-status');
  const line = analysisDeniedCopy(facts);
  if (progress && !analysisController) {
    progress.dataset.analysisDenied = JSON.stringify(facts);
    progress.textContent = line;
  }
  if (status && !aiSingleActive) status.textContent = line;
  toast(line, { key: 'analysisPermissionDenied', args: facts });
}
function rememberHealthNotStarted(count) {
  const node = $('#check-progress');
  if (!node || controller) return;
  const facts = healthNotStartedFacts(count);
  node.dataset.healthNotStarted = JSON.stringify(facts);
  delete node.dataset.healthHold;
  node.textContent = healthNotStartedCopy(facts.count, facts.scope);
}
function permissionLines(all) {
  const permissions = all?.permissions || [];
  const origins = all?.origins || [];
  const bookmarks = permissions.includes('bookmarks');
  const siteWide = siteAccessGranted(all);
  const granted = new Set([
    ['google', 'https://www.google.com/'],
    ['bing', 'https://www.bing.com/'],
    ['ddg', 'https://duckduckgo.com/'],
    ['baidu', 'https://www.baidu.com/']
  ].filter(([, origin]) => origins.some(item => item.startsWith(origin))).map(([id]) => id));
  const engines = selectedSearchEngineIds().filter(id => granted.has(id));
  const engineNames = { google: 'Google', bing: 'Bing', ddg: 'DuckDuckGo', baidu: 'Baidu' };
  return [
    t(bookmarks ? 'permissionBookmarksOn' : 'permissionBookmarksOff'),
    t(siteWide ? 'permissionSitesOn' : 'permissionSitesOff'),
    engines.length ? t('permissionSearchOn', { engines: engines.map(id => engineNames[id]).join(', ') }) : t('permissionSearchOff'),
    t(searchEnabled && searchReminderActive ? 'searchStatusOn' : 'searchStatusOff')
  ];
}
const SHORTCUTS_PAGE = 'chrome://extensions/shortcuts';

function shortcutCommand() {
  const read = chrome.commands?.getAll?.().then(commands => (commands || []).find(command => command.name === '_execute_action') || null).catch(() => null);
  return Promise.resolve(read).then(command => {
    shortcutCommandCache = command || null;
    return shortcutCommandCache;
  });
}

function shortcutStatusCopy(command) {
  if (!command) return t('shortcutUnknown');
  return command.shortcut ? t('shortcutAssigned', { shortcut: command.shortcut }) : t('shortcutEmpty');
}

function paintShortcutStatus() {
  const status = $('#shortcut-status');
  if (!status) return;
  if (status.dataset.i18n === 'shortcutCopied' || status.dataset.i18n === 'shortcutCopyFailed' || status.dataset.i18n === 'shortcutOpenFailed') {
    status.textContent = t(status.dataset.i18n);
    return;
  }
  if (shortcutCommandCache === undefined) return;
  const key = shortcutCommandCache ? (shortcutCommandCache.shortcut ? 'shortcutAssigned' : 'shortcutEmpty') : 'shortcutUnknown';
  status.dataset.i18n = key;
  status.textContent = shortcutStatusCopy(shortcutCommandCache);
}

async function renderShortcutStatus(options = {}) {
  const status = $('#shortcut-status');
  if (!status) return;
  if (options.replace && (status.dataset.i18n === 'shortcutOpenFailed' || status.dataset.i18n === 'shortcutCopied' || status.dataset.i18n === 'shortcutCopyFailed')) delete status.dataset.i18n;
  if (status.dataset.i18n === 'shortcutCopied' || status.dataset.i18n === 'shortcutCopyFailed' || status.dataset.i18n === 'shortcutOpenFailed') return;
  const generation = (renderShortcutStatus.generation || 0) + 1;
  renderShortcutStatus.generation = generation;
  const command = await shortcutCommand();
  if (generation !== renderShortcutStatus.generation) return;
  paintShortcutStatus();
}

async function openShortcutsPage() {
  const status = $('#shortcut-status');
  try {
    await chrome.tabs.create({ url: SHORTCUTS_PAGE });
    if (status && (status.dataset.i18n === 'shortcutOpenFailed' || status.dataset.i18n === 'shortcutCopyFailed' || status.dataset.i18n === 'shortcutCopied')) {
      delete status.dataset.i18n;
      paintShortcutStatus();
    }
  } catch {
    if (status) { status.dataset.i18n = 'shortcutOpenFailed'; status.textContent = t('shortcutOpenFailed'); }
  }
}

async function copyShortcutsPage() {
  const status = $('#shortcut-status');
  let copied = false;
  try {
    await navigator.clipboard.writeText(SHORTCUTS_PAGE);
    copied = true;
  } catch { copied = false; }
  if (status) {
    status.dataset.i18n = copied ? 'shortcutCopied' : 'shortcutCopyFailed';
    status.textContent = t(status.dataset.i18n);
  }
}

async function renderPermissionStatus() {
  const status = $('#permission-status');
  const generation = (renderPermissionStatus.generation || 0) + 1;
  renderPermissionStatus.generation = generation;
  try {
    const all = await chrome.permissions.getAll?.();
    if (generation !== renderPermissionStatus.generation) return;
    status.replaceChildren();
    for (const line of permissionLines(all)) status.append(el('span', 'permission-line', line));
    if (!siteAccessGranted(all) && $('#check-progress')?.dataset.healthNotStarted) {
      let held = null;
      try { held = JSON.parse($('#check-progress').dataset.healthNotStarted); } catch { held = null; }
      status.append(el('span', 'permission-line', healthNotStartedCopy(held?.count, held?.scope)));
    }
    if (!hasBookmarkPermission) status.append(el('span', 'permission-line', t('permissionBlockedSettings')));
    if (!hasBookmarkPermission && bookmarkAccessDenied) status.append(el('span', 'permission-line', deniedContinueCopy('settings')));
  } catch {
    if (generation !== renderPermissionStatus.generation) return;
    status.textContent = t('permissionUnknown');
  }
}
async function showUpdateNotice() {
  const node = $('#update-notice');
  if (!node) return;
  let stored = { upgradeNotice: '' };
  try { stored = await chrome.storage.local.get({ upgradeNotice: '' }); } catch { stored = { upgradeNotice: '' }; }
  if (stored.upgradeNotice === 'update') node.dataset.kept = '1';
  if (node.dataset.kept !== '1') return;
  node.hidden = false;
  node.textContent = t('updatedKept');
  if (stored.upgradeNotice === 'update') chrome.storage.local.remove('upgradeNotice').catch(() => {});
}
function translateConfirmDialog(dialog) {
  if (!dialog || dialog.dataset.confirmLive || dialog.id === 'health-confirm') return;
  if (rewriteHealthDeleteConfirm(dialog)) return;
  dialog.querySelectorAll('[data-i18n]').forEach(node => {
    if (!node.dataset.confirmArgs && node.tagName !== 'H2') node.textContent = t(node.dataset.i18n);
    let args = null;
    try { args = JSON.parse(node.dataset.confirmArgs || 'null'); } catch { args = null; }
    if (node.dataset.i18n === 'batchMoveTitle' && args && Number.isInteger(args.count)) args = { count: countPhrase(args.count, 'bookmark') };
    if (node.dataset.i18n === 'searchBatchUndoTitle' && args && Number.isInteger(args.count)) args = { count: language === 'zh' ? args.count : englishCount(args.count, 'bookmark') };
    if (node.dataset.i18n === 'healthDeleteTitle' && args && Number.isInteger(args.count)) args = { count: language === 'zh' ? args.count : englishCount(args.count, 'bookmark') };
    if ((node.dataset.i18n === 'duplicateProtectedHere' || node.dataset.i18n === 'duplicateRemoveOthers') && args && Number.isInteger(args.count)) args = { count: language === 'zh' ? args.count : englishCount(args.count, 'bookmark') };
    const text = node.tagName === 'H2' ? t(node.dataset.i18n, args || undefined).trim() : t(node.dataset.i18n, args || undefined);
    if (node.dataset.i18nAttr) node.setAttribute(node.dataset.i18nAttr, text);
    else node.textContent = text;
  });
  rewriteDuplicateConfirm(dialog);
  dialog.querySelectorAll('[data-confirm-body]').forEach(node => {
    let args = null;
    try { args = JSON.parse(node.dataset.confirmArgs || 'null'); } catch { args = null; }
    if (node.dataset.confirmBody === 'duplicateBatchProtected' && args && Number.isInteger(args.count)) args = { count: language === 'zh' ? args.count : englishCount(args.count, 'bookmark') };
    if ((node.dataset.confirmBody === 'moveIntoChild' || node.dataset.confirmBody === 'folderMoveStarted') && args) {
      node.dataset.confirmRest = folderMoveStartedLine(args.scopeId, args.scope);
    }
    if (node.dataset.confirmBody === 'searchMoveBody' && args && Number.isInteger(args.movable)) {
      const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
      args = { ...args, movable: phrase(args.movable), protected: phrase(args.protected) };
      const already = Number.isInteger(args.already) ? args.already : 0;
      node.dataset.confirmRest = already
        ? (language === 'zh' ? `另外 ${already} 条已经在这个目录，不会再移动。` : `${englishCount(already, 'bookmark')} already in that folder stays.`)
        : '';
    }
    if (node.dataset.confirmBody === 'searchDeleteBody' && args && Number.isInteger(args.removable)) {
      const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
      args = { ...args, removable: phrase(args.removable), protected: phrase(args.protected) };
    }
    if (node.dataset.confirmBody === 'searchBatchUndoBody' && args && Number.isInteger(args.count)) {
      const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
      const count = phrase(args.count);
      const protectedCount = phrase(args.protected);
      args = { count, protected: protectedCount, shown: args.shown, hidden: args.hidden };
    }
    if (node.dataset.confirmBody === 'searchTagBody' && args && Number.isInteger(args.ready)) {
      const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
      if (!args.openedScope) args.openedScope = args.scopeId || $('#scope-select')?.value || 'all';
      const looking = $('#scope-select')?.value || 'all';
      const fresh = args.openedScope === looking ? searchTagConfirmFacts(args.tag || '') : null;
      if (fresh) searchTagOpenedRows = fresh.readyRows;
      const ready = fresh ? fresh.ready : args.ready;
      const already = fresh ? fresh.already : args.already;
      const protectedCount = fresh ? fresh.protected : args.protected;
      const shown = fresh ? fresh.shown : args.shown;
      const hidden = fresh ? fresh.hidden : args.hidden;
      args = { ...args, ready: phrase(ready), already: phrase(already), alreadyVerb: already === 1 ? 'has' : 'have', protected: phrase(protectedCount), shown, hidden };
      const openedName = node.dataset.confirmScope || (args.scope && args.scope !== 'all' ? args.scope : '');
      if (openedName) node.dataset.confirmScope = openedName;
      node.dataset.confirmRest = openedName && args.openedScope !== looking ? 'search-tag-opened' : '';
      try {
        const stored = JSON.parse(node.dataset.confirmArgs || 'null') || {};
        if (!stored.openedScope) {
          stored.openedScope = args.openedScope;
          node.dataset.confirmArgs = JSON.stringify(stored);
        }
        searchTagOpenedScope = stored.openedScope || args.openedScope || '';
      } catch { searchTagOpenedScope = args.openedScope || ''; }
    }
    if (node.dataset.confirmBody === 'healthDeleteBody' && args && Number.isInteger(args.count)) {
      const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
      args = { ...args, count: phrase(args.count) };
      const scope = Number.isInteger(args.selected) ? healthDeleteScopeCopy({ selected: args.selected, removable: args.removable, skipped: args.skipped }) : '';
      node.dataset.confirmRest = scope;
    }
    if (node.dataset.confirmBody === 'batchUndoBody' && args) {
      const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
      args = { ...args, moved: phrase(args.moved), count: phrase(args.count), protected: phrase(args.protected) };
    }
    if (node.dataset.confirmBody === 'batchMoveBody' && args) {
      const rawCount = Number.isInteger(args.count) ? args.count : Number(String(args.count).split(' ')[0]);
      const rawLeft = Number.isInteger(args.left) ? args.left : Number(String(args.left).split(' ')[0]);
      const rawBlocked = Number.isInteger(args.blocked) ? args.blocked : 0;
      let openedScopeId = args.scopeId || '';
      let openedScope = args.scope || '';
      try {
        const stored = JSON.parse(node.dataset.confirmArgs || 'null') || {};
        if (stored.scopeId) {
          openedScopeId = stored.scopeId;
          openedScope = stored.scope || openedScope;
        } else if (args.scopeId) {
          stored.scopeId = args.scopeId;
          stored.scope = args.scope || '';
          node.dataset.confirmArgs = JSON.stringify(stored);
        }
      } catch { /* keep the scope already stored */ }
      args = {
        count: language === 'zh' ? rawCount : englishCount(rawCount, 'bookmark'),
        shown: args.shown,
        hidden: args.hidden,
        max: args.max,
        ...batchAcceptArgs({ left: rawLeft, blocked: rawBlocked }),
      };
      node.dataset.confirmRest = folderMoveStartedLine(openedScopeId, openedScope);
    }
    if (args?.scopeId && (node.dataset.confirmBody === 'moveIntoChild' || node.dataset.confirmBody === 'folderMoveStarted')) {
      try {
        const stored = JSON.parse(node.dataset.confirmArgs || 'null') || {};
        if (!stored.scopeId) {
          stored.scopeId = args.scopeId;
          stored.scope = args.scope;
          node.dataset.confirmArgs = JSON.stringify(stored);
        }
      } catch { /* keep the line already shown */ }
    }
    const lead = node.dataset.confirmBody && node.dataset.confirmBody !== 'folderMoveStarted' ? t(node.dataset.confirmBody, args || undefined) : '';
    let rest = node.dataset.confirmRest || '';
    if (rest === 'protected-delete-scope' || rest === 'protected-delete-blocked') {
      let openedFacts = null;
      try { openedFacts = JSON.parse(node.dataset.protectedFacts || 'null'); } catch { openedFacts = null; }
      rest = protectedDeleteBlockCopy(openedFacts || protectedDeleteFacts(), rest === 'protected-delete-blocked');
    }
    if (node.dataset.confirmBody === 'healthDeleteBody' && args && Number.isInteger(args.selected)) {
      rest = healthDeleteScopeCopy({ selected: args.selected, removable: args.removable, skipped: args.skipped });
    }
    if (node.dataset.confirmBody === 'emptyFolderDeleteBody') {
      rest = emptyFolderTwinLine(args?.twins);
    }
    if (node.dataset.confirmBody === 'confirmRestoreBody' && rest) {
      let saved = null;
      try { saved = JSON.parse(node.dataset.confirmArgs || 'null'); } catch { saved = null; }
      rest = settingsStartedLine(saved?.scopeId, rest);
    }
    if (rest === 'search-tag-opened') {
      const openedName = node.dataset.confirmScope || '';
      const lookingNow = $('#scope-select')?.value || 'all';
      let openedId = '';
      try { openedId = (JSON.parse(node.dataset.confirmArgs || 'null') || {}).openedScope || ''; } catch { openedId = ''; }
      rest = openedName
        ? (language === 'zh'
          ? (openedId && openedId !== lookingNow ? `这句属于开始时的「${openedName}」，不是现在下拉框里的范围。` : `这句属于「${openedName}」。`)
          : (openedId && openedId !== lookingNow ? `This line belongs to “${openedName}”, the folder when it started, not whatever the folder menu shows now.` : `This line belongs to “${openedName}”.`))
        : '';
    }
    node.textContent = [lead, rest].filter(Boolean).join('\n\n');
    if (node.dataset.confirmBody === 'searchTagBody') {
      let saved = null;
      try { saved = JSON.parse(node.dataset.confirmArgs || 'null'); } catch { saved = null; }
      const looking = $('#scope-select')?.value || 'all';
      const sameFolder = !saved?.openedScope || saved.openedScope === looking;
      const fresh = sameFolder && saved?.tag ? searchTagConfirmFacts(saved.tag) : null;
      const list = node.parentElement?.querySelector('.confirm-details');
      if (fresh && list) {
        list.replaceChildren();
        for (const bookmark of fresh.rows) {
          const term = el('dt', '', t('titleLabel'));
          term.dataset.i18n = 'titleLabel';
          list.append(term, el('dd', '', bookmark.title || ''));
        }
      } else if (list) {
        list.querySelectorAll('dt[data-i18n="titleLabel"]').forEach(term => { term.textContent = t('titleLabel'); });
      }
    }
  });
}
async function refresh({ reportImport = false, keepTarget = false } = {}) {
  if (confirmInFlight && !$('#action-confirm')) confirmInFlight = false;
  if ($('#action-confirm') || $('#health-confirm')) {
    const serial = ++confirmRewriteSerial;
    if (!keepTarget && $('#action-confirm')?.dataset.confirmLive !== 'analysis-one') aiTargetId = null;
    bookmarkTree = await chrome.bookmarks.getTree();
    ({ bookmarks: allBookmarks, folders: allFolders } = flattenBookmarks(bookmarkTree));
    folderMap = new Map(allFolders.map(folder => [folder.id, folder]));
    ({ bookmarks: scopedBookmarks, folders: scopedFolders } = scopeFromLoadedTree($('#scope-select').value));
    await followStoredView();
    if (serial !== confirmRewriteSerial) return;
    document.querySelectorAll('.confirm-dialog').forEach(dialog => {
      if (dialog.dataset.confirmLive) rewriteLiveConfirm(dialog);
      else translateConfirmDialog(dialog);
    });
    return;
  }

  const reporting = reportImport || bookmarkImportRefresh;
  const baseline = reporting ? bookmarkImportBaseline() : null;
  const beforeBookmarks = baseline ? baseline.bookmarks : null;
  const beforeFolders = baseline ? baseline.folders : null;
  const importBeganAt = reporting ? importBeganAtStamp : 0;
  if (reporting) {
    bookmarkImportRefresh = false;
    importBeganAtStamp = 0;
  }
  const allowed = await chrome.permissions.contains({ permissions: ['bookmarks'] });
  hasBookmarkPermission = allowed;
  $('#onboarding').hidden = allowed;
  $('#workspace').hidden = false;
  await renderPermissionStatus();
  if (!allowed) {
    const keptActivityPage = historyLimit;
    const kept = await chrome.storage.local.get({ history: [], checks: {}, emptyFolderActions: {}, language, librarySort: 'recent', newOnly: false, libraryScope: 'all', theme: 'system', searchEngines: ['google','bing'], analysisPageContent: false, importReport: null, protectionRules: {}, [REVIEW_TEMPLATE_KEY]: [] });
    history = storedHistory(kept.history);
    checks = storedObject(kept.checks);
    emptyFolderActions = storedObject(kept.emptyFolderActions);
    const ruleReport = storedRuleReport(kept.protectionRules);
    protectionRules = ruleReport.rules;
    rememberStorageNotice('rules', ruleReport.dropped);
    reviewTemplates = listReviewTemplates(kept[REVIEW_TEMPLATE_KEY]);
    const engines = storedSearchEngines(kept.searchEngines);
    for (const id of SEARCH_ENGINE_IDS) {
      const box = $(`#engine-${id}`);
      if (box) box.checked = engines.includes(id);
    }
    const previousLanguage = language;
    const storedViewLanguage = storedLanguage(kept.language, language);
    if (languageChoice) language = languageChoice;
    else if ((document.documentElement.dataset.languageSave === '1' || languageChoice || $('#action-confirm') || $('#health-confirm')) && (previousLanguage === 'en' || previousLanguage === 'zh')) language = previousLanguage;
    else language = storedViewLanguage;
    const sortControl = $('#library-sort');
    if (sortControl) sortControl.value = appliedLibrarySort = storedLibrarySort(kept.librarySort);
    const newOnlyControl = $('#new-only');
    if (newOnlyControl) newOnlyControl.checked = kept.newOnly === true;
    applyStoredLibraryScope(kept.libraryScope);
    applyTheme(kept.theme);
    const pageContentControl = $('#analysis-page-content');
    if (pageContentControl) pageContentControl.checked = kept.analysisPageContent === true;
    if (language !== previousLanguage) await translate();
    else await renderPermissionStatus();
    allBookmarks = []; allFolders = []; scopedBookmarks = []; scopedFolders = [];
    bookmarkTree = [];
    newBookmarkIds = []; newBookmarkSet = new Set();
    folderIndex = buildFolderIndex([], []); folderMap = new Map();
    updateScopeOptions();
    showWelcomeRules();
    showDeniedProtection();
    historyLimit = keptActivityPage;
    const deniedView = view;
    render();
    if (deniedView !== view) showView(deniedView);
    await showUpdateNotice();
    if (reporting && !importSnapshot && !(beforeBookmarks || []).length) {
      let tree = [];
      try { tree = await chrome.bookmarks.getTree(); } catch { tree = []; }
      const flat = flattenBookmarks(tree);
      const seen = importNotice?.addedIds || [];
      const started = importBeganAt || Date.now();
      const recent = item => {
        if (seen.includes(item.id)) return false;
        const added = Number(item.dateAdded) || 0;
        if (!added) return false;
        if (added >= started - 1000) return false;
        return Date.now() - added > 60000;
      };
      const previous = flat.bookmarks.filter(recent);
      const previousFolders = flat.folders.filter(item => !(importNotice?.addedFolderIds || []).includes(item.id) && recent(item));
      if (!previous.length && flat.bookmarks.length && !importBeganAt) {
        reportBookmarkImport([], [], flat.bookmarks, flat.folders);
      } else {
        reportBookmarkImport(previous, previousFolders, flat.bookmarks, flat.folders);
      }
    } else if (reporting) {
      let tree = [];
      try { tree = await chrome.bookmarks.getTree(); } catch { tree = []; }
      const flat = flattenBookmarks(tree);
      reportBookmarkImport(beforeBookmarks, beforeFolders, flat.bookmarks, flat.folders);
    } else if (!importNotice) applyImportReport(kept.importReport);
    if (reporting) importSnapshot = null;
    rewriteExportDuplicateStatus();
    await renderShortcutStatus({ replace: true });
    return;
  }
  // semanticIndex is a legacy key (see the declaration above): read only for
  // backward compatibility, never used afterwards.
  await metadataWrite;
  await metadataWrite;
  const data = await chrome.storage.local.get({ metadata: {}, checks: {}, history: [], newBookmarksSince: 0, searchEnabled: false, searchEngines: ['google','bing'], protectionRules: {}, profiles: [], semanticIndex: null, emptyFolderActions: {}, analysisJob: null, semanticProgress: null, importReport: null, language, librarySort: 'recent', newOnly: false, libraryScope: 'all', theme: 'system', analysisPageContent: false, [REVIEW_TEMPLATE_KEY]: [], [LOCAL_PRESET_KEY]: [] });
  if (!importNotice) applyImportReport(data.importReport);
  const notesReport = storedMetadataReport(data.metadata);
  const checkReport = storedCheckReport(data.checks);
  const ruleReport = storedRuleReport(data.protectionRules);
  const profileReport = storedProfiles(data.profiles);
  const incoming = notesReport.metadata;
  if (operationActive) {
    for (const [id, entry] of Object.entries(metadata)) {
      const kept = typeof entry?.summary === 'string' ? entry.summary : '';
      const stored = typeof incoming[id]?.summary === 'string' ? incoming[id].summary : '';
      if (entry?.summaryEdited === true && kept && !stored && !incoming[id]?.summaryEdited) incoming[id] = { ...(incoming[id] || {}), ...entry };
    }
  }
  metadata = incoming;
  if (!controller) checks = checkReport.checks;
  history = storedHistory(data.history);
  searchEnabled = storedSearchEnabled(data.searchEnabled);
  if (carriedLibraryQuery() && !$('#search-input').value.trim()) applyCarriedLibraryQuery();
  protectionRules = ruleReport.rules;
  profiles = profileReport.profiles;
  semanticIndex = data.semanticIndex ?? null;
  emptyFolderActions = storedObject(data.emptyFolderActions);
  reviewTemplates = listReviewTemplates(data[REVIEW_TEMPLATE_KEY]);
  localModelPresets = listLocalModelPresets(data[LOCAL_PRESET_KEY]);
  storageNotices = [];
  rememberStorageNotice('notes', notesReport.dropped);
  rememberStorageNotice('checks', checkReport.partial);
  rememberStorageNotice('checks-gone', checkReport.unreadable);
  rememberStorageNotice('rules', ruleReport.dropped);
  rememberStorageNotice('profiles', profileReport.dropped);
  rememberStorageNotice('profiles-key', profileReport.keyed);
  rememberStorageNotice('presets', listDropCount(data[LOCAL_PRESET_KEY], normalizeLocalModelPreset));
  rememberStorageNotice('views', listDropCount(data[REVIEW_TEMPLATE_KEY], normalizeReviewTemplate));
  const thinHistory = history.filter(item => item && !item.unreadable && item.action === 'move' && !(item.fromPath && item.toPath)).length;
  rememberStorageNotice('history', thinHistory);
  const emptyDropped = data.emptyFolderActions != null && (typeof data.emptyFolderActions !== 'object' || Array.isArray(data.emptyFolderActions))
    ? 1
    : Object.values(storedObject(data.emptyFolderActions)).filter(item => !item || typeof item !== 'object' || !item.action).length;
  rememberStorageNotice('empty', emptyDropped);
  const since = data.newBookmarksSince;
  if (since != null && since !== 0 && since !== '' && !(typeof since === 'number' && Number.isFinite(since))) rememberStorageNotice('baseline', 1);
  const progress = data.semanticProgress;
  if (progress != null && (typeof progress !== 'object' || Array.isArray(progress) || !['running', 'paused', 'completed', 'failed'].includes(progress.status))) rememberStorageNotice('index-progress', 1);
  if (!reviewTemplates.some(item => item.id === activeReviewTemplateId)) activeReviewTemplateId = reviewTemplates[0].id;
  const engines = storedSearchEngines(data.searchEngines);
  for (const id of SEARCH_ENGINE_IDS) $(`#engine-${id}`).checked = engines.includes(id);
  const pageContent = $('#analysis-page-content');
  if (pageContent) pageContent.checked = data.analysisPageContent === true;
  const previousLanguage = language;
  const storedViewLanguage = storedLanguage(data.language, language);
  if (languageChoice) language = languageChoice;
  else if ((document.documentElement.dataset.languageSave === '1' || languageChoice || $('#action-confirm') || $('#health-confirm')) && (previousLanguage === 'en' || previousLanguage === 'zh')) language = previousLanguage;
  else language = storedViewLanguage;
  const sortControl = $('#library-sort');
  if (sortControl) sortControl.value = appliedLibrarySort = storedLibrarySort(data.librarySort);
  const newOnlyControl = $('#new-only');
  if (newOnlyControl) newOnlyControl.checked = data.newOnly === true;
  applyStoredLibraryScope(data.libraryScope);
  applyTheme(data.theme);
  if (language !== previousLanguage) await translate();
  else await renderPermissionStatus();
  if (controller && runningHealth) rewriteRunningHealth();
  bookmarkTree = await chrome.bookmarks.getTree();
  ({ bookmarks: allBookmarks, folders: allFolders } = flattenBookmarks(bookmarkTree));
  lastKnownBookmarks = allBookmarks.map(item => ({ id: item.id, url: item.url }));
  lastKnownFolders = allFolders.map(item => ({ id: item.id, parentId: item.parentId, title: item.title || '', path: item.path || '' }));
  newBookmarkIds = bookmarksAddedSince(allBookmarks, data.newBookmarksSince).map(item => item.id);
  newBookmarkSet = new Set(newBookmarkIds);
  for (const row of history) {
    if (row?.action === 'remove' && row.undone && row.restoredId && newBookmarkSet.has(row.bookmarkId)) newBookmarkSet.add(row.restoredId);
  }
  newBookmarkIds = [...newBookmarkSet];
  folderIndex = buildFolderIndex(allBookmarks, allFolders); folderMap = new Map(allFolders.map(folder => [folder.id,folder]));
  updateScopeOptions();
  ({ bookmarks: scopedBookmarks, folders: scopedFolders } = scopeFromLoadedTree($('#scope-select').value));
  renderProfiles(); renderLocalModelPresets();
  const keepView = view;
  await updateScope({reset:false});
  if (pendingConfirmReturn && focusConfirmReturn(pendingConfirmReturn)) pendingConfirmReturn = null;
  if (controller && runningHealth) rewriteRunningHealth();
  if (view !== keepView) showView(keepView);
  const reminderWasOn = searchEnabled;
  await syncSearchReminder();
  if (reminderWasOn && !searchReminderActive && Date.now() - toastShownAt > 4000) toast(t('searchNeedsRestart'));
  analysisJobUnreadable = data.analysisJob != null && !storedAnalysisJob(data.analysisJob);
  lastAnalysisJob = storedAnalysisJob(data.analysisJob);
  if (!analysisController) renderAnalysisProgress(data.analysisJob);
  else if (analysisJobLive) renderAnalysisProgress(analysisJobLive);
  const doneStatus = $('#ai-status');
  if (doneStatus?.dataset.singleDone && !doneStatus.dataset.providerStatus && !aiSingleActive) {
    try { doneStatus.textContent = singleAnalysisDoneCopy({ ...JSON.parse(doneStatus.dataset.singleDone), ...rememberAnalysisScope(doneStatus) }); } catch { /* keep the line already shown */ }
  }
  const analysisLine = $('#analysis-progress');
  if (analysisLine && !analysisLine.textContent.trim() && doneStatus?.dataset.singleDone && !analysisController) {
    try {
      const held = rememberAnalysisScope(doneStatus);
      if (held?.scope) analysisLine.textContent = analysisProgressLine({ bookmarks: [{ id: 'one' }], complete: [0], pending: [], processing: [], failed: [], scopeId: held.scopeId || 'all' });
    } catch { /* the status line already names the folder */ }
  }
  await showUpdateNotice();
  const peerDetailNow = peerDetail($('#semantic-status'));
  const peerBusy = $('#semantic-status')?.dataset.peer === '1' && !peerDetailNow.clear && !peerDetailNow.indexGone;
  if (!peerDetailNow.clear && $('#semantic-status')?.dataset.detail) {
    try {
      const own = JSON.parse($('#semantic-status').dataset.detail);
      if (own?.kind === 'cleared') rewriteClearStatus();
      else if (['search', 'search-failure', 'index', 'index-deleted', 'engine-note', 'page-note', 'sort-note'].includes(own?.kind)) {
        const rewritten = semanticStatusFromDetail(own);
        if (rewritten) $('#semantic-status').textContent = rewritten;
      } else rememberSemanticStatus({ external: true }).catch(()=>{});
    } catch { rememberSemanticStatus({ external: true }).catch(()=>{}); }
  } else if (!peerDetailNow.clear) rememberSemanticStatus({ external: true }).catch(()=>{});
  else rewritePeerWork();
  if ($('#protection-status')?.dataset.state === 'peer') showProtectionPeerStatus();
  else restoreProtectionStatus();
  const profileKind = $('#ai-status')?.dataset.providerStatus || '';
  if (profileKind === 'profile-saved') providerStatus('profile-saved', profileSavedCopy($('#ai-status')?.dataset.profileRenamed === '1'));
  else if (profileKind === 'profile-deleted' || profileKind === 'profile') {
    const selectedNow = savedProfileId();
    const gone = profileKind === 'profile-deleted' ? !selectedNow || selectedNow === ($('#ai-status')?.dataset.deletedProfile || '') : !selectedNow;
    if (gone) providerStatus('profile-deleted', profileDeletedCopy());
    else providerStatus('profile', profileSwitchedCopy());
  }
  if (pendingPeerIndex && !peerBusy) {
    pendingPeerIndex = false;
    confirmPeerIndexGone().catch(()=>{});
  }
  if (reporting) {
    reportBookmarkImport(beforeBookmarks, beforeFolders, allBookmarks, allFolders);
    importSnapshot = null;
    bookmarkImportRefresh = false;
  } else rewriteOpenImportCopy();
  rewriteExportDuplicateStatus();
  await renderShortcutStatus({ replace: true });
}

function semanticSetupGap(baseUrl, model, apiKey) {
  const filled = [baseUrl, model, apiKey].filter(Boolean).length;
  if (filled === 3) return '';
  if (!filled) {
    return language === 'zh'
      ? '还没有填写地址、模型和密钥。按意思找不会开始，也没有发送任何内容。填好后再点「建立或继续索引」。上面的书签搜索不需要这些。书签没有改动。'
      : 'No address, model or key is filled in. Search by meaning does not start, and nothing is sent. Fill them in, then choose “Build or resume index”. The bookmark search above does not need them. Bookmarks were not changed.';
  }
  const missing = [
    !baseUrl ? (language === 'zh' ? '地址' : 'address') : '',
    !model ? (language === 'zh' ? '模型' : 'model') : '',
    !apiKey ? (language === 'zh' ? '密钥' : 'key') : '',
  ].filter(Boolean);
  const list = language === 'zh' ? missing.join('、') : missing.join(' and ');
  return language === 'zh'
    ? `还缺${list}。按意思找不会开始，也没有发送任何内容。三个都填好后，再点「建立或继续索引」。书签没有改动。`
    : `The ${list} ${missing.length === 1 ? 'is' : 'are'} still missing. Search by meaning does not start and nothing is sent. Fill in all three, then choose “Build or resume index”. Bookmarks were not changed.`;
}
async function rememberSemanticStatus({ modelChanged = false, addressChanged = false, external = false } = {}) {
  if (semanticActive || !$('#semantic-status')) return;
  if ($('#semantic-status').dataset.peer === '1') return;
  if (external) delete $('#semantic-status').dataset.live;
  const providerChanged = modelChanged || addressChanged;
  const baseUrl = $('#ai-endpoint')?.value.trim() || '';
  const model = $('#embedding-model')?.value.trim() || '';
  const apiKey = $('#ai-key')?.value || '';
  const gap = semanticSetupGap(baseUrl, model, apiKey);
  if (gap) {
    if ($('#semantic-status').dataset.hold === '1') return;
    const otherModel = providerChanged
      ? (language === 'zh'
        ? (addressChanged ? '上一个地址已经建立的索引还在，不会拿来搜现在这个地址。' : '别的模型已经建立的索引还在，不会拿来搜现在这个模型。')
        : (addressChanged ? 'An index already built for the previous address stays, and is not used for this one.' : 'An index already built for another model stays, and is not used for this one.'))
      : '';
    $('#semantic-status').textContent = otherModel ? `${gap} ${otherModel}` : gap;
    return;
  }
  try { validateProvider({ baseUrl, model, apiKey }); } catch {
    $('#semantic-status').textContent = language === 'zh'
      ? '这个地址或模型没法用。这次没有建立索引，也没有发送搜索词。书签没有改动。'
      : 'That address or model cannot be used. No index was built and no search text was sent. Bookmarks were not changed.';
    return;
  }
  let store;
  try {
    store = await createIndexedDBSemanticStore();
    const saved = await getSemanticIndexState({ store, baseUrl, model });
    if (semanticActive || $('#semantic-status').dataset.hold === '1' || $('#semantic-status').dataset.peer === '1' || (!providerChanged && !external && $('#semantic-status').dataset.live === '1')) return;
    if (!saved.state) {
      const query = $('#semantic-query')?.value.trim();
      const carried = $('#semantic-query')?.dataset.carried === '1';
      const missing = language === 'zh'
        ? (query
          ? (carried
            ? '搜索词已从书签搜索带到这里，还没有发送。按意思找和上面的书签搜索不是同一件事。先点「建立或继续索引」。索引没建好时，点「搜索索引」也不会发送这个词。书签没有改动。'
            : '搜索词已带到这里，还没有发送。先点「建立或继续索引」。索引没建好时，点「搜索索引」也不会发送这个词。书签没有改动。')
          : '按意思找还没有开始。先点「建立或继续索引」。索引没建好时不会发送搜索词。书签没有改动。')
        : (query
          ? (carried
            ? 'The search text was carried over from bookmark search and has not been sent. Search by meaning is not the same as the bookmark search above. Choose “Build or resume index” first. “Search index” does not send it until an index exists. Bookmarks were not changed.'
            : 'The search text is here and has not been sent. Choose “Build or resume index” first. “Search index” does not send it until an index exists. Bookmarks were not changed.')
          : 'Search by meaning has not started. Choose “Build or resume index” first. Nothing is sent until an index exists. Bookmarks were not changed.');
      const otherModel = providerChanged
        ? (language === 'zh'
          ? (addressChanged
            ? '换了地址。这个地址还没有索引。上一个地址已经建立的索引还在，不会拿来搜现在这个地址。'
            : '换了模型。这个模型还没有索引。别的模型已经建立的索引还在，不会拿来搜这个模型。')
          : (addressChanged
            ? 'The address changed. This address has no index. An index already built for the previous address stays, and is not used for this one.'
            : 'The model changed. This model has no index. An index already built for another model stays, and is not used for this one.'))
        : '';
      $('#semantic-status').textContent = otherModel ? `${missing} ${otherModel}` : missing;
      if (providerChanged) delete $('#semantic-status').dataset.live;
      return;
    }
    const line = semanticProgressLine(saved.state, language);
    const inventory = semanticInventoryLine({ language, stored: saved.records, dimension: saved.dimension });
    const resume = saved.state.status === 'completed' ? '' : (language === 'zh'
      ? '重新打开这一页没有继续建立索引。'
      : 'Reopening this page did not continue the index. ');
    const otherModel = '';
    const carriedQuery = $('#semantic-query')?.dataset.carried === '1' && $('#semantic-query')?.value.trim();
    const carried = carriedQuery
      ? (language === 'zh'
        ? '搜索词已从书签搜索带到这里，这次还没有发送。按意思找和上面的书签搜索不是同一件事。'
        : 'The search text was carried over from bookmark search and has not been sent this time. Search by meaning is not the same as the bookmark search above.')
      : '';
    $('#semantic-status').textContent = `${resume}${line} ${inventory}${carried ? ` ${carried}` : ''}${otherModel ? ` ${otherModel}` : ''}`;
    if (providerChanged) delete $('#semantic-status').dataset.live;
  } catch (error) {
    if (!$('#semantic-status').dataset.live) {
      const corrupt = error?.code === 'STORAGE_CORRUPT';
      $('#semantic-status').textContent = corrupt
        ? (language === 'zh'
          ? '这个模型的索引读不全，所以这里不拿它搜索，也没有发送。已经写入的条数说不准。书签没有改动。可以删掉这个索引再重建。'
          : 'This model’s index could not be read, so it is not searched and nothing was sent. The saved row count is not reliable. Bookmarks were not changed. Delete this index and build it again.')
        : (language === 'zh'
          ? '这一页没能读出已保存的索引，所以没有继续，也没有发送。书签没有改动。'
          : 'This page could not read the saved index, so it did not continue and nothing was sent. Bookmarks were not changed.');
    }
  }
  finally { store?.close(); }
}
function importedEmptyFolders(addedIds) {
  const ids = addedIds instanceof Set ? addedIds : new Set(addedIds || []);
  const empty = findEmptyFolders(bookmarkTree).filter(folder => ids.has(folder.id));
  const names = new Set();
  let beside = 0;
  for (const folder of empty) {
    const key = `${folder.parentId}\0${folder.title || ''}`;
    if (names.has(key)) continue;
    names.add(key);
    const siblings = findEmptyFolders(bookmarkTree).filter(item => item.parentId === folder.parentId && (item.title || '') === (folder.title || ''));
    if (siblings.length > 1) beside += 1;
  }
  return { empty: empty.length, beside };
}
function importActionLine(kind, bookmarkId) {
  if (!importedBookmarkIds().has(bookmarkId)) return '';
  const roll = importRollbackFacts(importNotice.change);
  const zh = language === 'zh';
  if (kind === 'move') {
    return zh
      ? `这一条是这次导入的。新增计数仍是 ${roll.still} 条，其中 ${roll.moved} 条已移动。撤销后回到导入时的目录。导入本身仍不能在这里撤销。`
      : `This one came from the import. The added count is still ${englishCount(roll.still, 'bookmark')}, and ${englishCount(roll.moved, 'bookmark')} ${roll.moved === 1 ? 'has' : 'have'} moved. Undo puts it back in the folder from the import. The import itself still cannot be undone here.`;
  }
  if (kind === 'remove') {
    return zh
      ? `这一条是这次导入的。已经删掉 ${roll.removed} 条，新增计数现在是 ${roll.still} 条。「授权后新添加」不再列出删掉的。导入本身仍不能在这里撤销。`
      : `This one came from the import. ${englishCount(roll.removed, 'bookmark')} ${roll.removed === 1 ? 'was' : 'were'} deleted, so the added count is now ${englishCount(roll.still, 'bookmark')}. Added since access no longer lists the deleted one. The import itself still cannot be undone here.`;
  }
  if (kind === 'undo-move') {
    return zh
      ? `这一条是这次导入的，已放回导入时的目录。新增计数仍是 ${roll.still} 条。导入本身仍不能在这里撤销。`
      : `This one came from the import and is back in the folder from the import. The added count is still ${englishCount(roll.still, 'bookmark')}. The import itself still cannot be undone here.`;
  }
  if (kind === 'undo-remove') {
    return zh
      ? `这一条是这次导入的，撤销删除后放了回去。新增计数加回，现在是 ${roll.still} 条。「授权后新添加」重新列出它。导入本身仍不能在这里撤销。`
      : `This one came from the import. Undoing the delete put it back, so the added count includes it again and is now ${englishCount(roll.still, 'bookmark')}. Added since access lists it again. The import itself still cannot be undone here.`;
  }
  return '';
}
function importedBookmarkIds() {
  const ids = new Set(importNotice?.addedIds || []);
  for (const row of history) {
    if (row?.action === 'remove' && row.undone && row.restoredId && ids.has(row.bookmarkId)) ids.add(row.restoredId);
  }
  return ids;
}
function importRollbackFacts(change) {
  const addedIds = importedBookmarkIds();
  const liveAdded = allBookmarks.filter(item => addedIds.has(item.id));
  const moved = liveAdded.filter(item => history.some(row => row && row.bookmarkId === item.id && row.action !== 'remove' && activitySettled(row) && !row.undone && row.fromId && row.toId && row.toId === item.parentId)).length;
  const removedRows = history.filter(row => row && row.action === 'remove' && addedIds.has(row.bookmarkId) && activitySettled(row) && !row.undone).length;
  const restored = history.filter(row => row && row.action === 'remove' && addedIds.has(row.bookmarkId) && row.undone && row.restoredId && allBookmarks.some(item => item.id === row.restoredId)).length;
  const still = liveAdded.length;
  // Without bookmark access the tree is unread, so an empty list is not a deletion.
  const gone = hasBookmarkPermission ? Math.max(0, (change?.added || 0) - still) : 0;
  return { still: hasBookmarkPermission ? still : (change?.added || 0), moved, removed: Math.max(removedRows, gone), restored, gone };
}
function importScopeFacts(change, scopeId = null) {
  const addedIds = importedBookmarkIds();
  const pool = scopeId == null ? importCountPool() : scopeFromLoadedTree(scopeId).bookmarks;
  const addedHere = pool.filter(item => addedIds.has(item.id));
  const rollback = importRollbackFacts(change);
  const addedElsewhere = Math.max(0, rollback.still - addedHere.length);
  const sameHere = new Set();
  const beforeUrls = new Set(allBookmarks.filter(item => !addedIds.has(item.id)).map(item => normalizeUrl(item.url)).filter(Boolean));
  for (const item of addedHere) {
    const url = normalizeUrl(item.url);
    if (url && beforeUrls.has(url)) sameHere.add(url);
  }
  const groups = findDuplicateGroups(pool);
  const groupCount = groups.exact.length + groups.possible.length;
  const withCheck = addedHere.filter(item => readableHealthCheck(checks[item.id])).length;
  const withoutCheck = addedHere.length - withCheck;
  const folderIds = new Set(importNotice?.addedFolderIds || []);
  const empties = importedEmptyFolders(folderIds);
  const emptyHere = findEmptyFolders(bookmarkTree).filter(folder => {
    if (!folderIds.has(folder.id)) return false;
    const looking = scopeId == null ? ($('#scope-select')?.value || 'all') : scopeId;
    if (!looking || looking === 'all') return true;
    const scope = folderMap.get(looking) || null;
    if (!scope) return false;
    return folder.id === scope.id || folder.path === scope.path || folder.path.startsWith(scope.path + ' / ');
  }).length;
  const health = exportHealthFacts(pool);
  const addedBroken = addedHere.filter(item => readableHealthCheck(checks[item.id]) && healthFilterKey(checks[item.id]) === 'failed');
  const addedMarked = addedBroken.filter(item => isMarkedForRecheck(checks[item.id])).length;
  return { addedHere: addedHere.length, addedElsewhere, sameHere: sameHere.size, groupCount, withCheck, withoutCheck, emptyAdded: empties.empty, emptyBeside: empties.beside, emptyHere, rollback, broken: Math.max(0, health.broken - addedBroken.length), marked: Math.max(0, health.marked - addedMarked), addedBroken: addedBroken.length };
}

function importRuleHits(items) {
  const hits = Object.fromEntries(RULES.map(rule => [rule, 0]));
  for (const item of items) {
    for (const rule of RULES) if (hasRule(item, rule)) hits[rule] += 1;
  }
  hits.any = items.filter(item => RULES.some(rule => hasRule(item, rule))).length;
  return hits;
}
function importCountPool() {
  if (importViewHeld?.scopeId) return scopeFromLoadedTree(importViewHeld.scopeId).bookmarks;
  const query = $('#search-input')?.value.trim();
  return query && !searchScopeOverride ? allBookmarks : scopedBookmarks;
}
function importScopeLabel() {
  if (importViewHeld?.scope) return importViewHeld.scope;
  const query = $('#search-input')?.value.trim();
  if (query && !searchScopeOverride) return t('all');
  return libraryScopeName();
}
function importProtectionFacts() {
  const addedIds = importedBookmarkIds();
  const addedFolderIds = new Set(importNotice?.addedFolderIds || []);
  const added = allBookmarks.filter(item => addedIds.has(item.id));
  const pool = importViewHeld?.scopeId ? scopeFromLoadedTree(importViewHeld.scopeId).bookmarks : importCountPool();
  const addedHere = pool.filter(item => addedIds.has(item.id));
  const addedElsewhere = added.filter(item => !addedHere.some(here => here.id === item.id));
  const here = importRuleHits(addedHere);
  const elsewhere = importRuleHits(addedElsewhere);
  const protectedAdded = here.protect + elsewhere.protect;
  const protectedHere = here.protect;
  const liveIds = new Set([...allBookmarks, ...allFolders].map(item => item.id));
  const rules = Object.keys(storedRules(protectionRules)).filter(id => liveIds.has(id)).length;
  const sameName = (importNotice?.change?.sameFolderName) || 0;
  const addedFolders = [...addedFolderIds].map(id => allFolders.find(item => item.id === id)).filter(Boolean);
  const newFolderRules = addedFolders.filter(folder => protectionRules[folder.id] && RULES.some(rule => protectionRules[folder.id][rule])).length;
  return { protectedAdded, protectedHere, rules, addedFolders: addedFolderIds.size, newFolderRules, sameName, here, elsewhere };
}
function importRulePhrase(count, rule) {
  const names = {
    protect: ['不能移动或删除', 'cannot be moved or removed', 'cannot be moved or removed'],
    noCloud: ['不发送给 AI', 'is not sent to AI', 'are not sent to AI'],
    noCheck: ['不访问这个网站', 'is not opened for a check', 'are not opened for a check'],
    noSearch: ['搜索页和地址栏不列出', 'stays off search pages and the address bar', 'stay off search pages and the address bar'],
  };
  const [zh, one, many] = names[rule];
  if (language === 'zh') return `${count} 条${zh}`;
  return `${englishCount(count, 'added bookmark')} ${count === 1 ? one : many}`;
}
function importRuleCountLine(hits, where) {
  const parts = RULES.filter(rule => hits[rule]).map(rule => importRulePhrase(hits[rule], rule));
  const joined = language === 'zh' ? parts.join('，') : parts.join(', ');
  if (language === 'zh') {
    if (!hits.any) return where === 'here'
      ? '这个范围里没有新增书签落在已有规则的目录里。'
      : '';
    return where === 'here'
      ? `这个范围里 ${hits.any} 条落在已有规则的目录里，跟着那个目录受保护：${joined}。`
      : `另外 ${hits.any} 条在别的目录里跟着已有规则：${joined}。`;
  }
  if (!hits.any) return where === 'here'
    ? 'In this scope, none of the added bookmarks land in a folder that already has a rule.'
    : '';
  const follow = hits.any === 1 ? 'it follows' : 'they follow';
  return where === 'here'
    ? `In this scope, ${englishCount(hits.any, 'added bookmark')} ${hits.any === 1 ? 'lands' : 'land'} in a folder that already has a rule, so ${follow} that folder: ${joined}.`
    : `${englishCount(hits.any, 'added bookmark')} in another folder ${hits.any === 1 ? 'follows' : 'follow'} a rule too: ${joined}.`;
}
function importViewNow() {
  const scopeId = $('#scope-select')?.value || 'all';
  const searching = Boolean($('#search-input')?.value.trim()) && !searchScopeOverride;
  return {
    language: language === 'zh' ? 'zh' : 'en',
    scopeId: searching ? 'all' : scopeId,
    scope: searching ? t('all') : libraryScopeName(),
  };
}
function rememberImportView() {
  if (!importViewHeld) importViewHeld = importViewNow();
  return importViewHeld;
}
function clearImportView() {
  importViewHeld = null;
}
function importFaultCopy(kind) {
  const count = hasBookmarkPermission ? allBookmarks.length : (importNotice?.change?.total || 0);
  const phrase = language === 'zh' ? `${count} 条` : englishCount(count, 'bookmark');
  const key = kind === 'empty' ? 'importFaultEmpty' : kind === 'read' ? 'importFaultRead' : kind === 'large' ? 'importFaultLarge' : kind === 'partial' ? 'importFaultPartial' : 'importFaultBad';
  const written = Math.max(0, Number(importNotice?.change?.written) || 0);
  const writtenPhrase = language === 'zh' ? `${written} 条` : englishCount(written, 'bookmark');
  const held = importViewHeld;
  const scopeName = held?.scope || importScopeLabel();
  const scopeCount = hasBookmarkPermission
    ? (held ? scopeFromLoadedTree(held.scopeId).bookmarks.length : importCountPool().length)
    : count;
  const scopePhrase = language === 'zh' ? `${scopeCount} 条` : englishCount(scopeCount, 'bookmark');
  const scope = kind === 'partial'
    ? (language === 'zh'
      ? `当前范围「${scopeName}」现在 ${scopePhrase}。后面的没有再写入。目录规则没有改。`
      : `This scope, “${scopeName}”, now has ${scopePhrase}. Nothing after the stop was added. Folder rules were not changed.`)
    : (language === 'zh'
      ? `当前范围「${scopeName}」还是 ${scopePhrase}，不是上面的全库计数。这次没有新增，待处理里不标成新书签。「授权后新添加」里也看不到。目录规则没有改。`
      : `This scope, “${scopeName}”, still has ${scopePhrase}, not the library count above. Nothing was added, so Review does not mark anything New. Added since access does not show one either. Folder rules were not changed.`);
  return `${t(key, { count: phrase, written: writtenPhrase })} ${scope}`;
}
function bookmarkImportCopy(change, marked) {
  if (change?.fault) return importFaultCopy(change.fault);
  const currentTotal = hasBookmarkPermission ? allBookmarks.length : change.total;
  const libraryCount = (count) => language === 'zh' ? `${count} 条` : englishCount(count, 'bookmark');
  const still = change.total === currentTotal
    ? (language === 'zh' ? `现在一共 ${libraryCount(currentTotal)}。` : `The library now has ${libraryCount(currentTotal)}.`)
    : (language === 'zh'
      ? `导入结束时一共 ${libraryCount(change.total)}，现在一共 ${libraryCount(currentTotal)}。`
      : `When that import finished the library had ${libraryCount(change.total)}. The library now has ${libraryCount(currentTotal)}.`);
  const review = change.added === 0
    ? (language === 'zh'
      ? '这次没有新增，待处理里不标成新书签。「授权后新添加」里也看不到。'
      : 'Nothing was added, so Review does not mark anything New. Added since access does not show one either.')
    : (language === 'zh'
      ? (marked
        ? `待处理里这 ${marked} 条标成新书签。勾选「授权后新添加」也能看到。`
        : '这些书签的添加时间早于这次允许访问，待处理里不标成新书签。「授权后新添加」里也看不到。')
      : (marked
        ? (marked === 1 ? 'That bookmark is marked New in Review. Added since access shows it too.' : `Those ${marked} are marked New in Review. Added since access shows them too.`)
        : 'Their dates are before this access, so Review does not mark them New. Added since access does not show them either.'));
  const settings = currentViewSettingsLabel(importSettingsSnapshot, { frozen: true });
  const held = importViewHeld;
  const started = held?.scope
    ? (language === 'zh'
      ? `这次导入属于开始时的「${held.scope}」，不是现在下拉框里的范围。`
      : `This import belongs to “${held.scope}”, the folder when it started, not whatever the folder menu shows now.`)
    : '';
  const notes = language === 'zh'
    ? `新书签没有原来的笔记、标签和摘要。那些还在原来的书签上。HTML 文件里本来就没有这些。新书签不会自动受保护。${settings}，和导入前一样。这次导入没有改它们。`
    : `A new bookmark does not get the old note, tags or summary. Those stay on the bookmark that already had them. The HTML file never had them. A new bookmark is not protected on its own. ${settings}, the same as before this import. This import did not change them.`;
  const scope = held ? importScopeFacts(change, held.scopeId) : importScopeFacts(change);
  const scopeName = held?.scope || importScopeLabel();
  const sameLibrary = change.sameAddress || 0;
  const placed = importProtectionFacts();
  const protectedHere = placed.protectedHere || 0;
  const hereLine = importRuleCountLine(placed.here, 'here');
  const elsewhereLine = importRuleCountLine(placed.elsewhere, 'elsewhere');
  const folderLine = language === 'zh'
    ? (placed.newFolderRules
      ? `新目录自己有规则的是 ${placed.newFolderRules} 个，其余新目录没有自己的规则。`
      : '新目录自己没有规则。')
    : (placed.newFolderRules
      ? `${englishCount(placed.newFolderRules, 'new folder')} ${placed.newFolderRules === 1 ? 'has' : 'have'} a rule of ${placed.newFolderRules === 1 ? 'its' : 'their'} own. The other new folders do not.`
      : 'A new folder has no rule of its own.');
  const placedLine = language === 'zh'
    ? `${hereLine}${elsewhereLine ? `${elsewhereLine}` : (placed.here.any ? '' : '这次新增的书签都没有落在已有规则的目录里。')}${folderLine}`
    : `${hereLine}${elsewhereLine ? ` ${elsewhereLine}` : ''} ${folderLine}`;
  const ruleLine = language === 'zh'
    ? `目录规则还是 ${placed.rules} 条，和导入前一样。`
    : `Folder rules are still ${englishCount(placed.rules, 'folder rule')}, the same as before this import.`;
  const roll = scope.rollback || { still: change.added || 0, moved: 0, removed: 0, restored: 0 };
  const rollbackLine = language === 'zh'
    ? (roll.moved || roll.removed || roll.restored
      ? `这次新增还在的有 ${roll.still} 条。${roll.moved ? `其中 ${roll.moved} 条已经移到别的目录，撤销后会回到导入时的目录。` : ''}${roll.removed ? `已经删掉 ${roll.removed} 条，新增计数不再算它们。「授权后新添加」也不再列出。` : ''}${roll.restored ? `撤销删除后放回 ${roll.restored} 条，新书签计数加回这 ${roll.restored} 条。导入本身仍不能在这里撤销。` : ''}`
      : '')
    : (roll.moved || roll.removed || roll.restored
      ? `${englishCount(roll.still, 'added bookmark')} ${roll.still === 1 ? 'is' : 'are'} still here.${roll.moved ? ` ${englishCount(roll.moved, 'bookmark')} ${roll.moved === 1 ? 'was' : 'were'} moved to another folder. Undo puts ${roll.moved === 1 ? 'it' : 'them'} back in the folder from the import.` : ''}${roll.removed ? ` ${englishCount(roll.removed, 'bookmark')} ${roll.removed === 1 ? 'was' : 'were'} deleted, so the added count no longer includes ${roll.removed === 1 ? 'it' : 'them'}. Added since access no longer lists ${roll.removed === 1 ? 'it' : 'them'}.` : ''}${roll.restored ? ` Undoing that delete put ${englishCount(roll.restored, 'bookmark')} back, and the new-bookmark count includes ${roll.restored === 1 ? 'it' : 'them'} again. The import itself still cannot be undone here.` : ''}`
      : '');
  const scopeLine = language === 'zh'
    ? (scope.addedHere
      ? `当前范围「${scopeName}」里有这次新增的 ${scope.addedHere} 条。${scope.addedElsewhere ? `另外 ${scope.addedElsewhere} 条在别的目录。` : ''}上面写的 ${sameLibrary} 个重复网址是整个书签库；这个范围里原来就有的是 ${scope.sameHere} 个。${scope.sameHere ? '这些会进重复组。' : '这个范围里没有和原来完全相同的网址。'}${scope.groupCount ? `重复组现在是 ${scope.groupCount} 组。只差跟踪参数的也会进重复组，即使上面写成没有完全相同的网址。` : '重复组现在是 0 组。'}链接检查会算上这 ${scope.addedHere} 条。${scope.withCheck ? `已有结果 ${scope.withCheck} 条，再检查时不会重新打开。` : ''}${scope.withoutCheck ? `还没有结果 ${scope.withoutCheck} 条，不会算进已列出的结果。` : ''}${scope.addedBroken ? `这次新增里有失效标记 ${scope.addedBroken} 条，这些标记本来就在新增的书签上。` : '这次新增的没有失效标记，也没有再查标记。'}原来的失效还是 ${scope.broken} 条，其中 ${scope.marked} 条标了再查，都留在原来的书签上，没有跟着新书签复制一份。${placedLine}${ruleLine}${rollbackLine}`
      : `当前范围「${scopeName}」里没有这次新增的书签。${hasBookmarkPermission && scope.addedElsewhere ? `另外 ${scope.addedElsewhere} 条在别的目录。` : ''}${hasBookmarkPermission ? '这里的链接检查和重复组都不算它们。' : '还没允许访问，所以这里还列不出这些书签。'}${placedLine}${ruleLine}${rollbackLine}`)
    : (scope.addedHere
      ? `This scope, “${scopeName}”, includes ${englishCount(scope.addedHere, 'bookmark')} added just now. ${scope.addedElsewhere ? `${englishCount(scope.addedElsewhere, 'bookmark')} ${scope.addedElsewhere === 1 ? 'is' : 'are'} in another folder. ` : ''}The ${englishCount(sameLibrary, 'address', 'addresses')} already in the library ${sameLibrary === 1 ? 'is' : 'are'} counted above. In this scope, ${englishCount(scope.sameHere, 'address', 'addresses')} already existed. ${scope.sameHere ? 'Those appear in duplicate groups. ' : 'None repeat an address already in this scope. '}${scope.groupCount ? `Duplicate groups here: ${scope.groupCount}. A near match is counted there even when the import line says no address is exactly the same. ` : 'Duplicate groups here: 0. '}Link check counts ${englishCount(scope.addedHere, 'bookmark')}. ${scope.withCheck ? `${scope.withCheck} already ${scope.withCheck === 1 ? 'has' : 'have'} a result and ${scope.withCheck === 1 ? 'is' : 'are'} not opened again. ` : ''}${scope.withoutCheck ? `${scope.withoutCheck} ${scope.withoutCheck === 1 ? 'has' : 'have'} no result yet and ${scope.withoutCheck === 1 ? 'is' : 'are'} not in the listed results. ` : ''}${scope.addedBroken ? `${englishCount(scope.addedBroken, 'added bookmark')} already ${scope.addedBroken === 1 ? 'has' : 'have'} a broken mark. ` : 'None of the bookmarks added just now has a broken mark or a look-again mark. '}The earlier broken marks are still ${englishCount(scope.broken, 'broken mark')}, ${scope.marked} marked to look at again. They stay on the bookmarks that already had them and are not copied onto a new bookmark. ${placedLine} ${ruleLine}${rollbackLine ? ` ${rollbackLine}` : ""}`
      : `This scope, “${scopeName}”, has none of the bookmarks added just now. ${hasBookmarkPermission && scope.addedElsewhere ? `${englishCount(scope.addedElsewhere, 'bookmark')} ${scope.addedElsewhere === 1 ? 'is' : 'are'} in another folder. ` : ''}${hasBookmarkPermission ? 'Link check and duplicate groups here do not count them. ' : 'Bookmark access is still off, so they are not listed yet. '}${placedLine} ${ruleLine}${rollbackLine ? ` ${rollbackLine}` : ""}`);
  const welcome = hasBookmarkPermission ? '' : welcomeStepCopy();
  const guide = hasBookmarkPermission
    ? (language === 'zh'
      ? '这一页已经把这个文件追加进去，并按现在的书签重数。访问已经允许，欢迎卡不在这一步里。'
      : 'This page appended that file and recounts the bookmarks now. Access is already allowed, so the welcome card is not part of this step.')
    : (language === 'zh'
      ? '导入入口在 Chrome 书签管理器，不在这张卡上。这一步仍是先允许访问，再看计数。'
      : 'The import stays in Chrome’s bookmark manager, not on this card. This step is still allow access first, then read the count.');
  const lead = language === 'zh'
    ? `导入结束。新增 ${change.added} 条，${still}${welcome}${guide}${change.sameAddress ? `其中 ${change.sameAddress} 个网址原来就有，现在算进重复组。没有合并，也没有删掉原来的。` : '没有和原来重复的网址。'}同名目录${change.sameFolderName ? `有 ${change.sameFolderName} 个，会并排留下。` : '没有并排留下。'}${scope.emptyAdded ? `这次新增的空目录有 ${scope.emptyAdded} 个。` : '这次没有新增空目录。'}${scope.emptyBeside ? `其中 ${scope.emptyBeside} 个名字和旁边的空目录一样，整理建议里会分开列出。` : ''}${scope.emptyHere !== scope.emptyAdded ? `当前范围里能看到 ${scope.emptyHere} 个。` : ''}${notes}这是追加，这里不能撤销。要去掉的话，用导入前导出的备份，或在书签库里逐条删除。${review}${scopeLine}`
    : `Import finished. ${change.added} added. ${still} ${welcome} ${guide} ${change.sameAddress ? `${change.sameAddress} address${change.sameAddress === 1 ? '' : 'es'} already existed, so ${change.sameAddress === 1 ? 'that one is' : 'those are'} now in a duplicate group. Nothing was merged or removed.` : 'No address was already here.'} ${change.sameFolderName ? `${change.sameFolderName} folder name${change.sameFolderName === 1 ? '' : 's'} now sit${change.sameFolderName === 1 ? 's' : ''} side by side.` : 'No folder name was added beside an existing one.'} ${scope.emptyAdded ? `${englishCount(scope.emptyAdded, 'empty folder')} ${scope.emptyAdded === 1 ? 'was' : 'were'} added.` : 'No empty folder was added.'}${scope.emptyBeside ? ` ${englishCount(scope.emptyBeside, 'name')} ${scope.emptyBeside === 1 ? 'matches' : 'match'} an empty folder beside it, and Organize lists them apart.` : ''}${scope.emptyHere !== scope.emptyAdded ? ` This scope lists ${englishCount(scope.emptyHere, 'empty folder')}.` : ''} ${notes} This adds bookmarks. It cannot be undone here. Remove them from the backup you exported before importing, or delete them one by one in the library. ${review} ${scopeLine}`;
  return started ? `${lead} ${started}` : lead;
}
function importReportFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.fault === 'empty' || value.fault === 'bad-format' || value.fault === 'read' || value.fault === 'large' || value.fault === 'partial') {
    const count = (item, key) => Number.isInteger(item?.[key]) && item[key] >= 0 ? item[key] : null;
    const total = count(value, 'total');
    if (total == null) return null;
    const written = value.fault === 'partial' ? count(value, 'written') : 0;
    if (value.fault === 'partial' && written == null) return null;
    return {
      change: { added: written || 0, removed: 0, sameAddress: 0, addedFolders: 0, sameFolderName: 0, total, fault: value.fault, written: written || 0 },
      addedIds: Array.isArray(value.addedIds) ? value.addedIds.filter(id => typeof id === 'string') : [],
      addedFolderIds: Array.isArray(value.addedFolderIds) ? value.addedFolderIds.filter(id => typeof id === 'string') : [],
    };
  }
  const count = (item, key) => Number.isInteger(item?.[key]) && item[key] >= 0 ? item[key] : null;
  const change = {
    added: count(value, 'added'),
    removed: count(value, 'removed'),
    sameAddress: count(value, 'sameAddress'),
    addedFolders: count(value, 'addedFolders'),
    sameFolderName: count(value, 'sameFolderName'),
    total: count(value, 'total'),
  };
  if (Object.values(change).some(item => item == null)) return null;
  const ids = list => Array.isArray(list) ? list.filter(item => typeof item === 'string' && item && item.length <= 80).slice(0, 500) : [];
  return { change, addedIds: ids(value.addedIds), addedFolderIds: ids(value.addedFolderIds) };
}
function applyImportReport(report, { announce = false } = {}) {
  const readable = importReportFrom(report);
  if (!readable) return false;
  importNotice = readable;
  if (!importSettingsSnapshot && report?.settings && typeof report.settings === 'object') {
    const saved = report.settings;
    if (saved.language === 'en' || saved.language === 'zh') importSettingsSnapshot = {
      language: saved.language,
      sort: saved.sort === 'title' || saved.sort === 'folder' ? saved.sort : 'recent',
      engines: typeof saved.engines === 'string' ? saved.engines : '',
      pageContent: saved.pageContent === '1' ? '1' : '0',
    };
  }
  if (pageBusyForRefresh()) {
    rewriteOpenImportCopy();
    return true;
  }
  if (announce) toast(bookmarkImportCopy(readable.change, [...importedBookmarkIds()].filter(id => newBookmarkSet.has(id)).length));
  if (view === 'library') renderLibrary();
  else if (view === 'organize') renderOrganize();
  else if (view === 'health') renderHealth();
  if (announce) clearImportView();
  return true;
}
function reportBookmarkImport(beforeBookmarks, beforeFolders, nextBookmarks, nextFolders) {
  rememberImportView();
  if (!importSettingsSnapshot) importSettingsSnapshot = viewSettingsSnapshot();
  const previous = beforeBookmarks || [];
  const next = nextBookmarks || [];
  const source = importSourceText;
  importSourceText = '';
  const verdict = source ? classifyBookmarkImportText(source) : '';
  if (verdict === 'empty' || verdict === 'bad-format') {
    const unchanged = JSON.stringify(previous.map(item => item.id)) === JSON.stringify(next.map(item => item.id));
    if (unchanged) {
      reportImportFault(verdict);
      return;
    }
  }
  const change = describeBookmarkImport(
    { bookmarks: previous, folders: beforeFolders || [] },
    { bookmarks: next, folders: nextFolders || [] },
  );
  const addedIds = next.filter(item => !previous.some(itemBefore => itemBefore.id === item.id)).map(item => item.id);
  const previousFolders = beforeFolders || [];
  const addedFolderIds = (nextFolders || []).filter(item => !previousFolders.some(itemBefore => itemBefore.id === item.id)).map(item => item.id);
  const report = { ...change, addedIds, addedFolderIds, settings: importSettingsSnapshot, at: Date.now() };
  importReportStamp = report.at;
  applyImportReport(report, { announce: true });
  chrome.storage.local.set({ importReport: report }).catch(error => {
    const node = toast(importReportSaveFailure(error));
    if (node) node.dataset.storageFailure = `${storageQuotaError(error) ? 'quota' : 'write'}:import`;
  });
}
function analysisFailureReason(code) {
  const zh = language === 'zh';
  const shared = ['timeout', 'unauthorized', 'forbidden', 'rate-limit', 'not-found', 'http-error', 'network', 'invalid-results'].includes(code)
    ? providerFailureCopy(code, language) : null;
  if (shared) {
    const [what, next] = shared;
    const kept = zh ? '这一批没有保存，已完成的结果还在，书签没有移动，也没有删除。' : 'This batch was not saved. Finished results stay and no bookmark was moved or deleted.';
    const retryOnly = zh ? '重试只重发没完成的批次。' : 'A retry sends only a batch that did not finish.';
    const step = zh
      ? (code === 'rate-limit' ? `等一会儿再点「重试失败项」。${retryOnly}` : `${next.replace('再试一次。', '点「重试失败项」。').replace('再试。', '点「重试失败项」。')}${retryOnly}`)
      : (code === 'timeout' || code === 'invalid-results'
        ? `Use “Retry failures”. ${retryOnly}`
        : `${next.replace('try again.', 'use “Retry failures”.').replace('Try again.', 'Use “Retry failures”.')} ${retryOnly}`);
    return zh ? `${what}${kept}${step}` : `${what} ${kept} ${step}`;
  }
  if (code === 'cancelled') return zh ? '你停了这一批。已完成的还在。书签没有移动，也没有删除。可以点「继续任务」。继续不会重发已完成的批次。' : 'You stopped this batch. Finished results stay. No bookmark was moved or deleted. Use “Resume”. Resume does not send a finished batch again.';
  if (code === 'interrupted') return zh ? '这一批中断了。已完成的还在。书签没有移动，也没有删除。可以点「重试失败项」。重试只重发没完成的批次。' : 'This batch was interrupted. Finished results stay. No bookmark was moved or deleted. Use “Retry failures”. A retry sends only a batch that did not finish.';
  if (code === 'results-save-failed') return zh ? '结果没能保存。已完成的还在。书签没有移动，也没有删除。可以点「重试失败项」。重试只重发没完成的批次。' : 'The result could not be saved. Finished results stay. No bookmark was moved or deleted. Use “Retry failures”. A retry sends only a batch that did not finish.';
  return zh ? '这一批没有完成。已完成的还在。书签没有移动，也没有删除。可以点「重试失败项」。重试只重发没完成的批次。' : 'This batch did not finish. Finished results stay. No bookmark was moved or deleted. Use “Retry failures”. A retry sends only a batch that did not finish.';
}

function classifyAnalysisError(error) {
  const code = classifyProviderError(error);
  if (code === 'bad-address' || code === 'bad-model' || code === 'missing-key') return 'process-failed';
  return code;
}
function singleAnalysisFailure(error, facts = null) {
  const code = classifyAnalysisError(error);
  const named = facts?.scopeId ? analysisScopeTitle(facts.scopeId) : '';
  const scope = named || (typeof facts?.scope === 'string' && facts.scope ? facts.scope : '');
  const owned = scope
    ? (language === 'zh'
      ? `这次结果属于开始时的「${scope}」，不是现在下拉框里的范围。`
      : `This result belongs to “${scope}”, the folder when it started, not whatever the folder menu shows now.`)
    : '';
  if (code === 'cancelled') {
    const stopped = language === 'zh'
      ? '这次停在这里。这次没有保存结果，书签没有改动。'
      : 'This stopped here. Nothing was saved and no bookmarks were changed.';
    const again = language === 'zh' ? '还要的话再点一次。' : 'Choose it again if you still want to.';
    return [stopped, owned, again].filter(Boolean).join(' ');
  }
  if (code === 'process-failed') return [t('aiError'), owned].filter(Boolean).join(' ');
  const [what, next] = providerFailureCopy(code, language);
  const kept = language === 'zh' ? '这次没有保存结果，书签没有改动。' : 'Nothing was saved and no bookmarks were changed.';
  return language === 'zh' ? `${what}${kept}${owned}${next}` : [what, kept, owned, next].filter(Boolean).join(' ');
}

function entryHasWrittenSummary(entry) {
  return typeof entry?.summary === 'string' && entry.summary.trim().length > 0;
}
function metadataFollowCopy(entry, { moved, ignored, justMoved }) {
  const hasNote = Boolean(noteText(entry).trim());
  const hasTags = Array.isArray(entry?.tags) && entry.tags.some(tag => typeof tag === 'string' && tag.trim());
  const hasSummary = entryHasWrittenSummary(entry);
  if (!hasNote && !hasTags && !hasSummary) return '';
  const zh = language === 'zh';
  const parts = [
    hasNote ? (zh ? '笔记' : 'the note') : '',
    hasSummary ? (zh ? '摘要' : 'the summary') : '',
    hasTags ? (zh ? '标签' : 'the tags') : '',
  ].filter(Boolean);
  const named = zh
    ? (parts.length === 3 ? '笔记、摘要和标签' : parts.join('和'))
    : (parts.length === 1 ? parts[0] : parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts[0]}, ${parts[1]} and ${parts[2]}`);
  const singular = parts.length === 1 && !hasTags;
  if (justMoved) {
    return zh ? `刚移过来。${named}还跟着这条。` : `Just moved. ${named[0].toUpperCase()}${named.slice(1)} still ${singular ? 'follows' : 'follow'} this bookmark.`;
  }
  if (moved) {
    return zh ? `${named}跟着这条去了新目录，没有另存一份。` : `${named[0].toUpperCase()}${named.slice(1)} went with it to the new folder. Nothing was copied.`;
  }
  if (ignored) {
    return zh ? `${named}还在原地，没有跟着建议换目录。` : `${named[0].toUpperCase()}${named.slice(1)} ${singular ? 'stays' : 'stay'} where this bookmark is. ${singular ? 'It' : 'They'} did not follow the suggestion.`;
  }
  return zh ? `${named}还跟着这条。` : `${named[0].toUpperCase()}${named.slice(1)} still ${singular ? 'follows' : 'follow'} this bookmark.`;
}
function suggestionMetaLine(entry, { moved, ignored }) {
  const undone = acceptedSuggestionNote && history.some(item => item?.bookmarkId === acceptedSuggestionNote.id && item.undone && activitySettled(item) && item.fromPath && item.toPath);
  return metadataFollowCopy(entry, { moved: moved && !undone, ignored });
}
function suggestionDecisionCopy(kind, items) {
  const note = acceptedSuggestionNote;
  if (!note || note.kind !== kind) return '';
  const listed = items
    ? items.some(item => item.id === note.id)
    : Boolean(document.querySelector(`#inbox-list [data-bookmark-id="${CSS.escape(note.id)}"]`));
  const sameView = note.templateId === activeReviewTemplateId;
  const viewLine = sameView
    ? (language === 'zh' ? '还是这个筛选。' : 'Same saved view.')
    : (language === 'zh' ? '当时用的是另一个筛选。' : 'That was a different saved view.');
  const scopeLine = note.scopeId && note.scopeId !== ($('#scope-select')?.value || 'all')
    ? (language === 'zh' ? '「看哪里」已不在刚才的范围，所以条数按现在的范围重数。' : 'The folder menu is no longer that scope, so the count follows the folder menu now.')
    : '';
  const inScope = !note.scopeId || note.scopeId === 'all' || note.scopeId === ($('#scope-select')?.value || 'all') || scopedBookmarks.some(item => item.id === note.id);
  const stay = language === 'zh'
    ? (listed
      ? '它还在，是因为仍算新的或链接还要看，不再提供移动。'
      : (inScope ? '它还在这个范围里，只是这个筛选不再把它算进去。' : '它已经不在刚才的范围里，这个筛选不再把它算进去。'))
    : (listed
      ? 'It stays because it is still new or its link still needs a look, and it no longer offers a move.'
      : (inScope ? 'It is still in this scope, but this view no longer counts it.' : 'It is no longer in that scope, so this view no longer counts it.'));
  const meta = suggestionMetaLine(metadata[note.id], { moved: kind === 'accepted', ignored: kind === 'ignored' });
  const lead = kind === 'ignored'
    ? (language === 'zh' ? '刚忽略 1 条目录建议。' : 'Ignored 1 folder suggestion.')
    : (language === 'zh' ? '刚接受 1 条目录建议。' : 'Accepted 1 folder suggestion.');
  const recount = language === 'zh' ? '待处理按现在的筛选重数。' : 'Review recounts the current view.';
  return language === 'zh'
    ? `${lead}${viewLine}${stay}${scopeLine}${meta}${recount}`
    : `${lead} ${viewLine} ${stay}${scopeLine ? ' ' + scopeLine : ''}${meta ? ' ' + meta : ''} ${recount}`;
}
function acceptedSuggestionCopy(items) {
  return suggestionDecisionCopy('accepted', items);
}
function ignoredSuggestionCopy(items) {
  return suggestionDecisionCopy('ignored', items);
}
function analysisInboxFacts(candidates) {
  const looking = $('#scope-select')?.value || 'all';
  const inboxScope = looking === 'all' ? allBookmarks : scopedBookmarks;
  const previousScope = scopedBookmarks;
  scopedBookmarks = inboxScope;
  let recommended;
  try { recommended = new Set(suggestions().filter(item => item.folder).map(item => item.bookmark.id)); }
  finally { scopedBookmarks = previousScope; }
  const template = currentInboxTemplate();
  const form = $('#inbox-filter-new');
  const filters = form ? inboxFiltersFromForm(template) : template.filters;
  const items = filterInboxItems(inboxScope, { template: { ...template, filters, scope: 'all' }, newIds: newBookmarkSet, suggestionIds: recommended, checks, ancestorsOf: ancestorIdsOf });
  const sending = new Set((candidates || []).map(item => item.id));
  const fresh = items.filter(item => newBookmarkSet.has(item.id));
  const freshSent = fresh.filter(item => sending.has(item.id)).length;
  return {
    listed: items.length,
    fresh: fresh.length,
    freshSent,
    sent: (candidates || []).filter(item => items.some(row => row.id === item.id)).length,
    scope: analysisScopeTitle(looking),
    template: inboxTemplateLabel(template),
    health: analysisHealthFacts(candidates),
  };
}
function analysisInboxOverlap(candidates) {
  return analysisInboxFacts(candidates);
}
function analysisHealthFacts(candidates, scopeId = $('#scope-select')?.value || 'all') {
  const sending = new Set((candidates || []).map(item => item.id));
  const readable = item => readableHealthCheck(checks[item.id]);
  const broken = item => readable(item) && healthFilterKey(checks[item.id]) === 'failed';
  const lookAgain = item => readable(item) && healthFilterKey(checks[item.id]) === 'review';
  const pool = scopeFromLoadedTree(scopeId).bookmarks;
  const inScope = pool.filter(readable);
  const brokenInScope = pool.filter(broken);
  const lookAgainInScope = pool.filter(lookAgain);
  const brokenSent = brokenInScope.filter(item => sending.has(item.id));
  const lookAgainSent = lookAgainInScope.filter(item => sending.has(item.id));
  return {
    checked: inScope.length,
    broken: brokenInScope.length,
    brokenSent: brokenSent.length,
    review: lookAgainInScope.length,
    reviewSent: lookAgainSent.length,
  };
}
function analysisHealthNote(facts, scopeName = '') {
  if (!facts) return '';
  const zh = language === 'zh';
  const review = Number(facts.review) || 0;
  const reviewSent = Number(facts.reviewSent) || 0;
  const reviewLine = zh
    ? (review ? `另外 ${review} 条是待复查，不是打不开，这次分析含其中 ${reviewSent} 条。` : '')
    : (review ? ` ${englishCount(review, 'saved check')} ${review === 1 ? 'asks' : 'ask'} for another look and ${review === 1 ? 'is' : 'are'} not counted as a link that did not open. This analysis includes ${englishCount(reviewSent, 'one', 'of those')}.` : '');
  const place = scopeName
    ? (zh ? `这是开始时「${scopeName}」里的链接结果，不是现在下拉框里的范围。` : `These link results belong to “${scopeName}”, the folder when it started, not whatever the folder menu shows now. `)
    : '';
  return zh
    ? `${place}同一范围里已有链接结果 ${facts.checked} 条，其中打不开 ${facts.broken} 条。这次分析含打不开 ${facts.brokenSent} 条。${reviewLine}打不开的标记和目录建议一起留着，暂停或恢复后按这个范围重数，不按待处理条数重数。`
    : `${place}The same scope already has ${englishCount(facts.checked, 'link result')}, including ${englishCount(facts.broken, 'link that did not open', 'links that did not open')}. This analysis includes ${englishCount(facts.brokenSent, 'link that did not open', 'links that did not open')}.${reviewLine} A mark for a link that did not open stays beside the folder suggestion. Pause and resume recount this scope, not the review inbox count.`;
}
function analysisInboxNote(facts, kind) {
  if (!facts) return '';
  const zh = language === 'zh';
  const left = Math.max(0, facts.fresh - facts.freshSent);
  const leftLine = zh
    ? `另外 ${left} 条新书签这次不发送。`
    : `${englishCount(left, 'new bookmark')} ${left === 1 ? 'is' : 'are'} not sent.`;
  const healthLine = analysisHealthNote(facts.health);
  if (kind === 'batch') {
    return zh
      ? `待处理「${facts.template}」里现在有 ${facts.listed} 条，其中新书签 ${facts.fresh} 条。这次会分析其中 ${facts.sent} 条，含新书签 ${facts.freshSent} 条。${leftLine}${healthLine}接受目录建议后，待处理按现在的筛选重数，不会把已移走的再算成待移动。`
      : `Review inbox “${facts.template}” lists ${englishCount(facts.listed, 'item')} now, including ${englishCount(facts.fresh, 'new bookmark')}. This run analyzes ${englishCount(facts.sent, 'item')} of them, including ${englishCount(facts.freshSent, 'new bookmark')}. ${leftLine} ${healthLine} After you accept a folder suggestion, the inbox recounts the current view and does not keep a moved bookmark as one still to move.`;
  }
  return zh
    ? `待处理「${facts.template}」里现在有 ${facts.listed} 条，其中新书签 ${facts.fresh} 条。这次发送其中 ${facts.sent} 条，含新书签 ${facts.freshSent} 条。${leftLine}${healthLine}`
    : `Review inbox “${facts.template}” lists ${englishCount(facts.listed, 'item')} now, including ${englishCount(facts.fresh, 'new bookmark')}. This sends ${englishCount(facts.sent, 'item')} of them, including ${englishCount(facts.freshSent, 'new bookmark')}. ${leftLine} ${healthLine}`;
}
function analysisBatchPresent(job) {
  const total = job?.bookmarks?.length || 0;
  const batches = Math.ceil(total / 20);
  const waiting = job?.pending?.length || 0;
  const unfinished = (job?.processing?.length || 0) + (job?.failed?.length || 0);
  const looking = job?.scopeId || $('#scope-select')?.value || 'all';
  const inboxScope = scopeFromLoadedTree(looking).bookmarks;
  const previousScope = scopedBookmarks;
  scopedBookmarks = inboxScope;
  let recommended;
  try { recommended = new Set(suggestions().filter(item => item.folder).map(item => item.bookmark.id)); }
  finally { scopedBookmarks = previousScope; }
  const template = currentInboxTemplate();
  const form = $('#inbox-filter-new');
  const filters = form ? inboxFiltersFromForm(template) : template.filters;
  const items = filterInboxItems(inboxScope, { template: { ...template, filters, scope: 'all' }, newIds: newBookmarkSet, suggestionIds: recommended, checks, ancestorsOf: ancestorIdsOf });
  const listed = Math.min(items.length, inboxLimit);
  const shown = Math.min(20, total);
  return { total, batches, waiting, unfinished, review: items.length, listed, shown };
}
function analysisBatchPresentNote(facts) {
  if (!facts) return '';
  const zh = language === 'zh';
  return zh
    ? `这次一共 ${facts.total} 条，分成 ${facts.batches} 批，每批最多 20 条。还没分析 ${facts.waiting} 批，没完成 ${facts.unfinished} 批。待处理现在是 ${facts.review} 条，这一页列出 ${facts.listed} 条，不是这一批的 ${facts.shown} 条。`
    : `This run is ${englishCount(facts.total, 'bookmark')} in ${englishCount(facts.batches, 'batch', 'batches')}, at most 20 each. Not started ${englishCount(facts.waiting, 'batch', 'batches')}. Not finished ${englishCount(facts.unfinished, 'batch', 'batches')}. Review inbox lists ${englishCount(facts.review, 'item')} now, and this page lists ${facts.listed}, not the ${facts.shown} in one batch.`;
}
function analysisPausedJob() {
  const job = storedAnalysisJob(analysisJobLive) || storedAnalysisJob(lastAnalysisJob);
  if (!job || !(job.failed || []).some(entry => entry.code === 'cancelled')) return null;
  return job;
}
function analysisImportPauseFacts(job) {
  const paused = job || analysisPausedJob();
  if (!paused || !importNotice) return null;
  const addedIds = importedBookmarkIds();
  const added = allBookmarks.filter(item => addedIds.has(item.id));
  const inRun = new Set((paused.bookmarks || []).map(item => item.id));
  const outside = added.filter(item => !inRun.has(item.id)).length;
  const looking = $('#scope-select')?.value || 'all';
  const pool = looking === 'all' ? allBookmarks : scopedBookmarks;
  const here = pool.filter(item => addedIds.has(item.id) && !inRun.has(item.id)).length;
  const waiting = paused.pending?.length || 0;
  const unfinished = (paused.processing?.length || 0) + (paused.failed?.length || 0);
  return {
    added: added.length,
    outside,
    here,
    elsewhere: Math.max(0, outside - here),
    run: paused.bookmarks?.length || 0,
    waiting,
    unfinished,
    scope: analysisScopeTitle(looking),
    runScope: analysisScopeTitle(paused.scopeId),
  };
}
function analysisImportPauseNote(job) {
  const facts = analysisImportPauseFacts(job);
  if (!facts || !facts.added) return '';
  const zh = language === 'zh';
  const stayed = zh
    ? `已暂停的这一次仍是「${facts.runScope}」里的 ${facts.run} 条，还没分析 ${facts.waiting} 批，没完成 ${facts.unfinished} 批。`
    : `The paused run is still the ${englishCount(facts.run, 'bookmark')} from “${facts.runScope}”. Not started ${englishCount(facts.waiting, 'batch', 'batches')}. Not finished ${englishCount(facts.unfinished, 'batch', 'batches')}.`;
  if (!facts.outside) {
    return zh
      ? `这次导入新增 ${facts.added} 条，都已经在暂停的那一次里，待分析批次数不因此增加。${stayed}`
      : `This import added ${englishCount(facts.added, 'bookmark')}, and ${facts.added === 1 ? 'it is' : 'they are'} already in the paused run, so the batches still to analyze do not grow. ${stayed}`;
  }
  const place = zh
    ? `当前范围「${facts.scope}」里有 ${facts.here} 条不在那一次里。${facts.elsewhere ? `另外 ${facts.elsewhere} 条在别的目录，也不在那一次里。` : '没有新增落在别的目录。'}`
    : `This scope, “${facts.scope}”, includes ${englishCount(facts.here, 'bookmark')} not in that run.${facts.elsewhere ? ` ${englishCount(facts.elsewhere, 'bookmark')} ${facts.elsewhere === 1 ? 'is' : 'are'} in another folder and not in that run.` : ' No added bookmark is in another folder.'}`;
  return zh
    ? `这次导入新增 ${facts.added} 条，其中 ${facts.outside} 条不在已暂停的那一次里，所以待分析批次数仍是暂停时的数字，不是导入后的待处理。${place}${stayed}继续任务不发送这些新增。要分析它们，等这次停稳后重新开始。`
    : `This import added ${englishCount(facts.added, 'bookmark')}. ${englishCount(facts.outside, 'bookmark')} ${facts.outside === 1 ? 'is' : 'are'} not in the paused run, so the batches still to analyze stay the paused count, not the review count after import. ${place} ${stayed} Resume does not send these additions. To analyze them, start again after this run has stopped.`;
}
function analysisPauseInboxNote() {
  const job = analysisPausedJob();
  if (!job) return '';
  const started = analysisScopeTitle(job.scopeId);
  const health = analysisHealthNote(analysisHealthFacts(job.bookmarks || [], job.scopeId), started);
  const present = analysisBatchPresentNote(analysisBatchPresent(job));
  const imported = analysisImportPauseNote(job);
  const owned = language === 'zh'
    ? `进度仍属于开始时的「${started}」，不是现在下拉框里的范围。`
    : `Progress still belongs to “${started}”, the folder when it started, not whatever the folder menu shows now.`;
  return language === 'zh'
    ? `分析已暂停。${owned}上面的条数仍是这个筛选里的待处理，不是还没分析的批次数。${present}${health}${imported}`
    : `Analysis is paused. ${owned} The count above is still this view, not how many batches are not started. ${present} ${health}${imported ? ` ${imported}` : ''}`;
}
function analysisScopeTitle(scopeId) {
  if (!scopeId || scopeId === 'all') return t('all');
  const folder = folderMap.get(scopeId);
  return folder?.path || folder?.title || (language === 'zh' ? '原来的范围' : 'the original scope');
}
function analysisHeldLine(job) {
  const held = Number(job?.heldBack);
  if (!Number.isInteger(held) || held < 1) return '';
  return language === 'zh'
    ? `另外 ${held} 条设了不发送给 AI，不在这一次里。`
    : `${held} more ${held === 1 ? 'was' : 'were'} set not to be sent to AI, so ${held === 1 ? 'it is' : 'they are'} not in this run.`;
}
function analysisFailureSummary(job) {
  const failed = job?.failed || [];
  if (!failed.length) return '';
  const zh = language === 'zh';
  const parts = failed.map(entry => {
    const batch = zh ? `第${entry.batchIndex + 1}批` : `batch ${entry.batchIndex + 1}`;
    const [what] = providerFailureCopy(entry.code, language);
    return `${batch}${zh ? '：' : ': '}${what || ''}`.trim();
  });
  const listed = zh ? parts.join('，') : parts.join(', ');
  return zh
    ? `失败原因：${listed}。这一批没有保存，书签没有移动，也没有删除。`
    : `Failure: ${listed}. That batch was not saved, and no bookmark was moved or deleted.`;
}
function analysisProgressLine(job) {
  const total = job.bookmarks?.length || 0;
  const batches = Math.ceil(total / 20);
  const finished = job.complete.length;
  const waiting = job.pending.length;
  const unfinished = job.processing.length + job.failed.length;
  if (finished + waiting + unfinished !== batches) return language === 'zh'
    ? '已保存的分析进度对不上，所以这里不报已完成、还没分析和没完成。书签没有移动。'
    : 'The saved analysis progress does not add up, so done, not started and not finished are not shown. No bookmark was moved.';
  const paused = (job.failed || []).some(entry => entry.code === 'cancelled');
  const present = paused ? analysisBatchPresentNote(analysisBatchPresent(job)) : '';
  const imported = paused ? analysisImportPauseNote(job) : '';
  const pauseNote = paused
    ? (language === 'zh' ? ` · 已暂停。${present}${imported}` : ` · Paused. ${present}${imported ? ` ${imported}` : ''}`)
    : '';
  const healthNote = analysisHealthNote(analysisHealthFacts(job.bookmarks || [], job.scopeId), analysisScopeTitle(job.scopeId));
  const counts = `${language === 'zh' ? '已完成' : 'Done'} ${finished} · ${language === 'zh' ? '还没分析' : 'Not started'} ${waiting} · ${language === 'zh' ? '没完成' : 'Not finished'} ${unfinished}${pauseNote}`;
  const looking = $('#scope-select')?.value || 'all';
  const same = (job.scopeId || 'all') === looking;
  const count = language === 'zh' ? `${total} 条` : englishCount(total, 'bookmark');
  const scope = language === 'zh'
    ? `这是「${analysisScopeTitle(job.scopeId)}」里的 ${count}，不是现在下拉框里的范围。`
    : `This is the ${count} from “${analysisScopeTitle(job.scopeId)}”, not whatever the folder menu shows now.`;
  const match = language === 'zh'
    ? `这次分析的是「${analysisScopeTitle(job.scopeId)}」里的 ${count}。`
    : `This run is the ${count} from “${analysisScopeTitle(job.scopeId)}”.`;
  const failure = analysisFailureSummary(job);
  return `${counts} · ${same ? match : scope}${healthNote ? ` · ${healthNote}` : ''}${failure ? ` ${failure}` : ''}`;
}
function analysisProcessingLine(index, names, running) {
  const zh = language === 'zh';
  if (running) {
    return zh
      ? `第${index+1}批正在分析。这一批还没保存，书签没有移动。点「暂停」会停在这一批。${names}`
      : `Batch ${index+1} is running. This batch is not saved yet and no bookmark was moved. Pause stops this batch. ${names}`;
  }
  return zh
    ? `第${index+1}批上次关掉时还在分析。重新打开不会自动继续。点「继续任务」会把它标成中断，已完成的还在。这一批没有保存，书签没有移动。${names}`
    : `Batch ${index+1} was still running when this page closed. Reopening does not continue it. Resume marks it interrupted. Finished results stay. This batch was not saved and no bookmark was moved. ${names}`;
}
function renderAnalysisProgress(job) {
  const readable = storedAnalysisJob(job);
  const progress = $('#analysis-progress');
  const container = $('#analysis-failures');
  if ((job && !readable) || job?.unreadable) {
    progress.textContent = language === 'zh'
      ? '已保存的分析任务读不全，所以这里不显示进度。书签没有移动。可以重新开始，或先清除插件数据里的任务。'
      : 'The saved analysis job could not be read, so no progress is shown. No bookmark was moved. Start again, or clear the job with extension data.';
    container.replaceChildren();
    return;
  }
  progress.textContent = readable ? analysisProgressLine(readable) : '';
  job = readable;
  container.replaceChildren();
  if (!job) return;
  const batches = Math.ceil((job.bookmarks?.length || 0) / 20);
  const settled = new Set([...(job.complete || []), ...(job.processing || []), ...(job.failed || []).map(item => item.batchIndex)]);
  if (job.complete?.length && (job.failed?.length || job.processing?.length || job.pending?.length) && settled.size < batches) {
    container.append(el('p','', language === 'zh'
      ? `已完成 ${job.complete.length} 批，结果还在。没完成的批次没有保存，书签没有移动。`
      : `${job.complete.length} batch${job.complete.length === 1 ? '' : 'es'} finished and those results stay. Unfinished batches were not saved. No bookmark was moved.`));
  }
  if (analysisKeptSummary && job.complete?.length) {
    container.append(el('p','', language === 'zh'
      ? '你改过的摘要还在，这一批没有盖掉它。'
      : 'A summary you edited is still there. This batch did not replace it.'));
  }
  if (analysisKeptTags && job.complete?.length) {
    container.append(el('p','', language === 'zh'
      ? '你改过的标签还在，这一批没有盖掉。'
      : 'Tags you edited are still there. This batch did not replace them.'));
  }
  for (const index of job.processing || []) {
    const bookmarks = job.bookmarks.slice(index*20,(index+1)*20);
    const names = bookmarks.map(item=>item.title).join(language === 'zh' ? '、' : ', ');
    container.append(el('p','', analysisProcessingLine(index, names, Boolean(analysisController))));
  }
  for (const failure of job.failed || []) {
    const bookmarks = job.bookmarks.slice(failure.batchIndex*20,(failure.batchIndex+1)*20);
    container.append(el('p','',`${language === 'zh' ? '第' : 'Batch '}${failure.batchIndex+1}${language === 'zh' ? '批' : ''}: ${analysisFailureReason(failure.code)} ${bookmarks.map(item=>item.title).join(language === 'zh' ? '、' : ', ')}`));
  }
}
function hasRule(bookmark, rule) { return effectiveRules(bookmark, folderMap, protectionRules)[rule]; }
function ruleSet(items, rule) {
  return new Set(items.filter(item => hasRule(item, rule)).map(item => item.id));
}
async function verifyLiveBookmarks(bookmarks, checks) {
  return readLiveEligibility({ ids:bookmarks, checks, getTree:()=>chrome.bookmarks.getTree(), getRules:async()=>(await chrome.storage.local.get({protectionRules:{}})).protectionRules });
}
async function authorizeProvider(baseUrl) {
  const provider = new URL(baseUrl);
  return chrome.permissions.request({origins:[`${provider.protocol}//${provider.hostname}/*`]});
}
function protectionChecksFor(id) {
  const own = id ? (protectionRules[id] || {}) : {};
  return Object.fromEntries(RULES.map(rule => [rule, Boolean(own[rule])]));
}
function currentProtectionChecks() {
  return Object.fromEntries(RULES.map(rule => [rule, Boolean($(`#rule-${rule}`)?.checked)]));
}
function protectionChecksDiffer(left, right) {
  return RULES.some(rule => Boolean(left?.[rule]) !== Boolean(right?.[rule]));
}
function rememberProtectionDraft() {
  const select = $('#protected-folder');
  const id = select?.dataset.chosen || select?.value;
  if (select?.value) select.dataset.chosen = select.value;
  if (!id) { protectionDraft = null; return; }
  const current = currentProtectionChecks();
  protectionDraft = protectionChecksDiffer(current, protectionChecksFor(id)) ? { id, checks: current } : null;
  const node = $('#protection-status');
  if (protectionDraft) showProtectionDraftStatus();
  else if (node?.dataset.state === 'draft' || node?.textContent.includes('not saved yet') || node?.textContent.includes('还没保存')) {
    delete node.dataset.state;
    delete node.dataset.viewLanguage;
    node.textContent = '';
  }
}

function welcomeRuleCount() {
  return Object.keys(storedRules(protectionRules)).length;
}
function welcomeImportFacts() {
  const change = importNotice?.change;
  if (!change || change.fault) return null;
  return {
    added: change.added || 0,
    total: change.total || 0,
    rules: welcomeRuleCount(),
  };
}
function welcomeStepCopy() {
  const facts = welcomeImportFacts();
  const rules = welcomeRuleCount();
  const rulePhrase = language === 'zh' ? `${rules} 条` : englishCount(rules, 'folder rule');
  const addedPhrase = facts ? (language === 'zh' ? `${facts.added} 条` : englishCount(facts.added, 'bookmark')) : '';
  const totalPhrase = facts ? (language === 'zh' ? `${facts.total} 条` : englishCount(facts.total, 'bookmark')) : '';
  if (!hasBookmarkPermission) {
    if (!facts) {
      return language === 'zh'
        ? `还在第 1 步：先允许访问书签。还没有导入，所以这里还没有新增计数。已保存的目录规则 ${rulePhrase}。没允许之前列不出目录，也不能在这里改规则。`
        : `Step 1 of 2: allow bookmark access first. Nothing has been imported, so there is no added count yet. Saved folder rules: ${rulePhrase}. Folders stay unlisted and rules cannot be changed here until you allow access.`;
    }
    return language === 'zh'
      ? `还在第 1 步：先允许访问书签。这次导入新增 ${addedPhrase}，现在一共 ${totalPhrase}，书签还列不出来。已保存的目录规则 ${rulePhrase}，和导入前一样。允许之后仍是这 ${rulePhrase}，新增计数也还是这 ${addedPhrase}。`
      : `Step 1 of 2: allow bookmark access first. This import added ${addedPhrase}, and the library now has ${totalPhrase}, but the bookmarks are not listed yet. Saved folder rules are still ${rulePhrase}, the same as before this import. After you allow access, the rule count is still ${rulePhrase} and the added count is still ${addedPhrase}.`;
  }
  const place = guideDoneCopy();
  if (!facts) {
    return language === 'zh'
      ? `第 2 步已经完成：欢迎卡收起。还没有导入，所以没有新增计数。已保存的目录规则仍是 ${rulePhrase}，和允许之前一样。${place}`
      : `Step 2 of 2 is done: the welcome card is put away. Nothing has been imported, so there is no added count. Saved folder rules are still ${rulePhrase}, the same count as before access was allowed. ${place}`;
  }
  return language === 'zh'
    ? `第 2 步已经完成：欢迎卡收起。这次导入新增 ${addedPhrase}，现在一共 ${totalPhrase}，和允许之前写下的一样。已保存的目录规则仍是 ${rulePhrase}。${place}`
    : `Step 2 of 2 is done: the welcome card is put away. This import added ${addedPhrase}, and the library now has ${totalPhrase}, the same counts written before access was allowed. Saved folder rules are still ${rulePhrase}. ${place}`;
}
function welcomeRuleCopy() {
  return welcomeStepCopy();
}
function showWelcomeRules() {
  const card = $('#onboarding');
  const workspace = $('#workspace');
  if (!card) return;
  let line = document.querySelector('#welcome-rules');
  const host = hasBookmarkPermission && workspace ? workspace : card;
  if (card.hidden && !hasBookmarkPermission && !importNotice) return;
  if (!line) {
    line = el('p', 'small', welcomeRuleCopy());
    line.id = 'welcome-rules';
  } else line.textContent = welcomeRuleCopy();
  if (line.parentElement !== host) {
    if (host === card) {
      const note = card.querySelector('[data-i18n="welcomeNote"]');
      if (note) note.after(line);
      else card.append(line);
    } else host.prepend(line);
  }
  line.hidden = false;
}
function showDeniedProtection() {
  const card = $('#protection-card');
  const save = $('#save-protection');
  const select = $('#protected-folder');
  if (!card || !save) return;
  let line = card.querySelector('#protection-welcome');
  if (hasBookmarkPermission) {
    save.disabled = false;
    if (select) select.disabled = false;
    for (const rule of RULES) {
      const box = $(`#rule-${rule}`);
      if (box) box.disabled = false;
    }
    if (!line?.dataset.kept) {
      line?.remove();
      return;
    }
    const count = welcomeRuleCount();
    const phrase = language === 'zh' ? `${count} 条` : englishCount(count, 'folder rule');
    line.hidden = false;
    line.textContent = language === 'zh'
      ? `欢迎卡已经收起。目录可以选了。已保存的目录规则仍是 ${phrase}，和允许之前一样。${guideDoneCopy('settings')}`
      : `The welcome card is put away. Folders can be chosen now. Saved folder rules are still ${phrase}, the same count as before access was allowed. ${guideDoneCopy('settings')}`;
    return;
  }
  save.disabled = true;
  if (select) select.disabled = true;
  for (const rule of RULES) {
    const box = $(`#rule-${rule}`);
    if (box) box.disabled = true;
  }
  const count = welcomeRuleCount();
  const phrase = language === 'zh' ? `${count} 条` : englishCount(count, 'folder rule');
  const text = language === 'zh'
    ? `欢迎卡还在，所以这里列不出目录，也不能保存规则。已保存的目录规则 ${phrase}，允许访问之后仍是这 ${phrase}。没有改动书签。`
    : `The welcome card is still here, so folders stay unlisted and a rule cannot be saved. Saved folder rules: ${phrase}. After bookmark access is allowed, the count is still ${phrase}. Bookmarks were not changed.`;
  if (!line) {
    line = el('p', 'small', text);
    line.id = 'protection-welcome';
    line.dataset.kept = '1';
    card.querySelector('[data-i18n="protectionText"]')?.after(line);
  } else line.textContent = text;
}

function renderProtection() {
  showWelcomeRules();
  showDeniedProtection();
  const selected = $('#protected-folder').value;
  const stored = protectionChecksFor(selected);
  const drafted = protectionDraft?.id === selected ? protectionDraft.checks : null;
  const shown = drafted || stored;
  protectionPaint = true;
  try {
    for (const rule of RULES) {
      const box = $(`#rule-${rule}`);
      if (box) box.checked = Boolean(shown[rule]);
    }
  } finally {
    protectionPaint = false;
  }
  if (drafted && protectionChecksDiffer(drafted, stored)) showProtectionDraftStatus($('#protection-status')?.dataset.draftPeer === '1');
}
function renderProfiles() {
  const select = $('#profile-select'); if (!select) return;
  const list = Array.isArray(profiles) ? profiles : [];
  const current = select.value;
  select.replaceChildren(); const blank = el('option','',language === 'zh' ? '选择配置' : 'Choose profile'); blank.value = ''; select.append(blank);
  for (const profile of list) { const option = el('option','',profile.name); option.value = profile.id; select.append(option); }
  if (list.some(profile => profile.id === current)) select.value = current;
  const note = storageNoticeLine();
  const host = select.parentElement;
  let line = host?.querySelector('[data-storage-notice="1"]');
  if (!note) { line?.remove(); return; }
  if (!line && host) {
    line = el('p', 'small', note);
    line.dataset.storageNotice = '1';
    select.insertAdjacentElement('afterend', line);
  } else if (line) line.textContent = note;
}
function localPresetLabel(preset) {
  if (!preset.builtin) return preset.name;
  return t({
    'builtin-ollama-llama':'builtinOllamaLlama',
    'builtin-ollama-qwen':'builtinOllamaQwen',
    'builtin-ollama-mistral':'builtinOllamaMistral',
    'builtin-lmstudio-llama':'builtinLmLlama',
    'builtin-lmstudio-qwen':'builtinLmQwen',
    'builtin-lmstudio-mistral':'builtinLmMistral',
  }[preset.id]);
}
function renderLocalModelPresets() {
  const select = $('#local-preset-select'); if (!select) return;
  const current = activeLocalPresetId;
  select.replaceChildren();
  const blank = el('option','', language === 'zh' ? '选择预设' : 'Choose a preset'); blank.value = ''; select.append(blank);
  for (const preset of localModelPresets) {
    const option = el('option','', localPresetLabel(preset)); option.value = preset.id; select.append(option);
  }
  if (localModelPresets.some(item => item.id === current)) select.value = current;
  else { select.value = ''; activeLocalPresetId = ''; }
  const builtin = !select.value || localModelPresets.find(item => item.id === select.value)?.builtin !== false;
  $('#rename-local-preset').disabled = builtin;
  $('#delete-local-preset').disabled = builtin;
  markLocalPresetFields();
}
function selectedLocalPreset() {
  return localModelPresets.find(item => item.id === ($('#local-preset-select')?.value || activeLocalPresetId)) || null;
}
function localPresetFieldsMatch(preset = selectedLocalPreset()) {
  if (!preset) return false;
  const fields = applyLocalModelPreset(preset);
  return $('#ai-endpoint')?.value.trim() === fields.endpoint && $('#ai-model')?.value.trim() === fields.model;
}
function localPresetMarkCopy() {
  const preset = selectedLocalPreset();
  const node = $('#local-preset-mark');
  if (!preset || !node) return '';
  const name = localPresetLabel(preset);
  const matched = node.dataset.matched === '1';
  return language === 'zh'
    ? (matched ? `地址和模型仍是「${name}」。改过之后就不再算这个预设。` : `地址或模型已经改过，不再是「${name}」。下拉框仍停在这个预设上。`)
    : (matched ? `The address and model still match “${name}”. Editing either one leaves this preset.` : `The address or model was edited, so this is no longer “${name}”. The menu still shows that preset.`);
}
function markLocalPresetFields() {
  const node = $('#local-preset-mark');
  const preset = selectedLocalPreset();
  if (!node) return;
  if (!preset) {
    node.hidden = true;
    node.textContent = '';
    delete node.dataset.matched;
    delete node.dataset.presetId;
    return;
  }
  node.hidden = false;
  node.dataset.presetId = preset.id;
  node.dataset.matched = localPresetFieldsMatch(preset) ? '1' : '0';
  node.textContent = localPresetMarkCopy();
}
function fillLocalPreset(preset) {
  const fields = applyLocalModelPreset(preset);
  $('#ai-endpoint').value = fields.endpoint;
  $('#ai-model').value = fields.model;
  $('#ai-key').value = '';
  markLocalPresetFields();
}
function addStat(label, value, icon) { const box = el('div','stat card'); box.append(el('div','stat-label',label)); const bottom = el('div','stat-bottom'); bottom.append(el('span','stat-number',String(value)),el('span','stat-icon',icon)); box.append(bottom); return box; }
function empty(container, message) { const node = el('div','empty',message); container.replaceChildren(node); return node; }
function displayTitle(bookmark) {
  const title = String(bookmark?.title || '').trim();
  if (title) return title;
  return language === 'zh' ? '没有标题' : 'No title';
}
function titleNode(bookmark) {
  const url = bookmarkUrl(bookmark.url);
  const node = el(url ? 'a' : 'span','bookmark-title', displayTitle(bookmark));
  if (url) { node.href = url; node.target = '_blank'; node.rel = 'noopener noreferrer'; }
  return node;
}
function protectionMarks(bookmark) {
  if (!bookmark) return [];
  const marks = [];
  if (hasRule(bookmark, 'protect')) marks.push(language === 'zh' ? '不能移动或删除' : 'Cannot be moved or removed');
  if (hasRule(bookmark, 'noCloud')) marks.push(language === 'zh' ? '不发送给 AI' : 'Not sent to AI');
  if (hasRule(bookmark, 'noCheck')) marks.push(language === 'zh' ? '不访问这个网站' : 'This site is not contacted');
  if (hasRule(bookmark, 'noSearch')) marks.push(language === 'zh' ? '搜索页和地址栏不列出' : 'Hidden on search pages and the address bar');
  return marks;
}
function importHitLine(item) {
  if (!item || (!importedBookmarkIds().has(item.id) && !(importNotice?.addedFolderIds || []).includes(item.id))) return '';
  const rules = effectiveRules(item, folderMap, protectionRules);
  const hit = RULES.filter(rule => rules[rule]);
  if (!hit.length) {
    return language === 'zh'
      ? '这次导入的这一条没有命中已有规则。'
      : 'This imported row does not follow a saved rule.';
  }
  const labels = {
    protect: language === 'zh' ? '不能移动或删除' : 'cannot be moved or removed',
    noCloud: language === 'zh' ? '不发送给 AI' : 'not sent to AI',
    noCheck: language === 'zh' ? '不访问这个网站' : 'this site is not contacted',
    noSearch: language === 'zh' ? '搜索页和地址栏不列出' : 'hidden on search pages and the address bar',
  };
  const listed = hit.map(rule => labels[rule]).join(language === 'zh' ? '，' : ', ');
  return language === 'zh'
    ? `这次导入命中已有规则：${listed}。`
    : `This imported row follows a saved rule: ${listed}.`;
}
function markProtection(main, bookmark) {
  const marks = protectionMarks(bookmark);
  const hit = importHitLine(bookmark);
  if (!marks.length && !hit) return;
  if (!main) return;
  if (marks.length) main.append(el('div', 'bookmark-why protected-marks', marks.join(language === 'zh' ? ' · ' : ' · ')));
  if (hit) main.append(el('div', 'bookmark-why import-rule', hit));
}
function bookmarkRow(bookmark) {
  const row = el('div','bookmark-row'); const icon = el('div','bookmark-icon', String(bookmark.title || '').trim().charAt(0).toUpperCase() || '↗');
  const main = el('div','bookmark-main'); main.append(titleNode(bookmark), el('div','bookmark-url',bookmark.url), el('div','bookmark-path',bookmark.path));
  markProtection(main, bookmark);
  const extra = metadata[bookmark.id];
  const written = noteText(extra);
  if (written.trim()) main.append(el('div','bookmark-description', `${language === 'zh' ? '笔记' : 'Note'}: ${written}`));
  if (extra?.summary) {
    const basis = extra.summaryEdited === true
      ? (language === 'zh' ? '你改过的摘要' : 'Summary you edited')
      : extra.basis === 'page-text' ? (language === 'zh' ? '依据网页正文（AI 生成）' : 'Based on page text (AI-generated)') : extra.basis === 'page-description' ? (language === 'zh' ? '依据页面描述（AI 生成）' : 'Based on page description (AI-generated)') : t('summaryBasis');
    main.append(el('div','bookmark-description',`${basis}: ${extra.summary}`));
    if (extra.evidenceQuote) main.append(el('div','bookmark-description',`${t('sourceExcerpt')}: “${extra.evidenceQuote}”`));
    if (extra.evidenceAt) main.append(el('div','bookmark-path',`${language === 'zh' ? '分析时间' : 'Analyzed'}: ${new Date(extra.evidenceAt).toLocaleString()}`));
  }
  if (extra?.evidenceStatus && extra.evidenceStatus !== 'ok' && extra.evidenceStatus !== 'not-requested') main.append(el('div','bookmark-path',`${language === 'zh' ? '网页获取状态' : 'Page retrieval'}: ${extra.evidenceStatus}`));
  if (Array.isArray(extra?.tags) && extra.tags.some(tag => typeof tag === 'string' && tag.trim())) {
    if (extra.tagsEdited === true) main.append(el('div','bookmark-path', language === 'zh' ? '你改过的标签' : 'Tags you edited'));
    for (const tag of extra.tags) if (typeof tag === 'string' && tag.trim()) main.append(el('span','tag',tag));
  } else if (extra?.tagsEdited === true) {
    main.append(el('div','bookmark-path', language === 'zh' ? '你去掉的标签还空着，这次分析不会再写回。' : 'Tags you removed stay empty. A later analysis does not write them back.'));
  }
  row.append(icon,main); return { row, main };
}
function noteDraftsOpen() {
  return Boolean(document.querySelector('[data-note-editor], [data-tag-editor], [data-summary-editor], [data-folder-rename]'));
}
function noteEditor(bookmark, actions) {
  const button = el('button', 'button subtle small-button', noteText(metadata[bookmark.id]).trim() ? (language === 'zh' ? '编辑笔记' : 'Edit note') : (language === 'zh' ? '加笔记' : 'Add note'));
  button.type = 'button';
  button.addEventListener('click', () => openNoteEditor(bookmark));
  actions.append(button);
  const tags = el('button', 'button subtle small-button', Array.isArray(metadata[bookmark.id]?.tags) && metadata[bookmark.id].tags.some(tag => String(tag).trim()) ? (language === 'zh' ? '改标签' : 'Edit tags') : (language === 'zh' ? '加标签' : 'Add tags'));
  tags.type = 'button';
  tags.addEventListener('click', () => openTagEditor(bookmark));
  actions.append(tags);
  const summary = el('button', 'button subtle small-button', typeof metadata[bookmark.id]?.summary === 'string' && metadata[bookmark.id].summary.trim() ? (language === 'zh' ? '改摘要' : 'Edit summary') : (language === 'zh' ? '写摘要' : 'Write summary'));
  summary.type = 'button';
  summary.addEventListener('click', () => openSummaryEditor(bookmark));
  actions.append(summary);
}
function openNoteEditor(bookmark) {
  const existing = document.querySelector(`[data-note-editor="${CSS.escape(bookmark.id)}"]`);
  if (existing) { existing.querySelector('textarea')?.focus(); return; }
  const row = [...document.querySelectorAll('.bookmark-row')].find(node => node.dataset.bookmarkId === bookmark.id);
  const main = row?.querySelector('.bookmark-main');
  if (!main) return;
  const editor = el('form', 'note-editor');
  editor.dataset.noteEditor = bookmark.id;
  const field = document.createElement('textarea');
  field.rows = 4;
  field.value = noteText(metadata[bookmark.id]);
  field.dataset.openedNote = field.value;
  field.setAttribute('aria-label', language === 'zh' ? '笔记' : 'Note');
  const hint = el('p', 'small', language === 'zh' ? '留空再保存会去掉笔记。摘要还在。最多 4000 字。按意思找不含这篇笔记；改笔记不会让已有向量失效。' : 'Saving an empty note removes it. A summary stays. 4,000 characters at most. Search by meaning does not include this note, and editing it does not make a saved vector stale.');
  const save = el('button', 'button primary small-button', language === 'zh' ? '保存笔记' : 'Save note');
  save.type = 'submit';
  const cancel = el('button', 'button subtle small-button', language === 'zh' ? '取消' : 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => editor.remove());
  const buttons = el('div', 'button-row');
  buttons.append(save, cancel);
  editor.append(field, hint, buttons);
  editor.addEventListener('submit', event => { event.preventDefault(); saveUserNote(bookmark, field.value, save); });
  main.append(editor);
  field.focus();
}
function openSummaryEditor(bookmark) {
  const existing = document.querySelector(`[data-summary-editor="${CSS.escape(bookmark.id)}"]`);
  if (existing) { existing.querySelector('textarea')?.focus(); return; }
  const row = [...document.querySelectorAll('.bookmark-row')].find(node => node.dataset.bookmarkId === bookmark.id);
  const main = row?.querySelector('.bookmark-main');
  if (!main) return;
  const editor = el('form', 'note-editor');
  editor.dataset.summaryEditor = bookmark.id;
  const field = document.createElement('textarea');
  field.rows = 3;
  field.value = typeof metadata[bookmark.id]?.summary === 'string' ? metadata[bookmark.id].summary : '';
  field.dataset.openedSummary = field.value;
  field.setAttribute('aria-label', language === 'zh' ? '摘要' : 'Summary');
  const hint = el('p', 'small', language === 'zh' ? '留空再保存会去掉摘要。笔记和标签还在。最多 2000 字。保存后，以后的分析不会盖掉这篇摘要。' : 'Saving an empty summary removes it. The note and tags stay. 2,000 characters at most. After you save, a later analysis does not replace this summary.');
  const save = el('button', 'button primary small-button', language === 'zh' ? '保存摘要' : 'Save summary');
  save.type = 'submit';
  const cancel = el('button', 'button subtle small-button', language === 'zh' ? '取消' : 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => editor.remove());
  const buttons = el('div', 'button-row');
  buttons.append(save, cancel);
  editor.append(field, hint, buttons);
  editor.addEventListener('submit', event => { event.preventDefault(); saveUserSummary(bookmark, field.value, save); });
  main.append(editor);
  field.focus();
}
async function saveUserSummary(bookmark, value, button) {
  if (operationActive) return;
  const result = applyUserSummary(metadata[bookmark.id], value);
  if (!result.ok) {
    button.disabled = false;
    return toast(language === 'zh' ? '摘要超过 2000 字，没有保存。' : 'That summary is over 2,000 characters, so it was not saved.');
  }
  button.disabled = true;
  operationActive = true;
  const writing = (async () => {
  const openedSummary = button.form?.querySelector('[data-opened-summary]')?.dataset.openedSummary ?? '';
  let storedSummary = openedSummary;
  try {
    await withMetadataLock(async () => {
      const stored = await chrome.storage.local.get({ metadata: {} });
      const next = { ...storedObject(stored.metadata) };
      storedSummary = typeof next[bookmark.id]?.summary === 'string' ? next[bookmark.id].summary : '';
      const again = applyUserSummary(next[bookmark.id], value);
      if (!again.ok) throw new Error('too-long');
      if (again.entry) next[bookmark.id] = again.entry;
      else delete next[bookmark.id];
      await chrome.storage.local.set({ metadata: next });
      metadata = next;
    });
    const changedElsewhere = openedSummary !== storedSummary && openedSummary !== value;
    const removedNow = !(typeof metadata[bookmark.id]?.summary === 'string' && metadata[bookmark.id].summary.trim());
    const pending = pendingStorageRetry?.kind === 'summary' && pendingStorageRetry.id === bookmark.id ? pendingStorageRetry : null;
    const retrying = Boolean(pending && pending.value === value);
    if (pending) pendingStorageRetry = null;
    const started = retrying && pending.scope ? { scopeId: pending.scopeId, scope: pending.scope } : analysisScopeNow();
    toast(summarySavedCopy({ removed: removedNow, elsewhere: changedElsewhere, scopeId: started.scopeId, scope: started.scope }), { key: 'summarySaved', args: { removed: removedNow, elsewhere: changedElsewhere, scopeId: started.scopeId, scope: started.scope } });
    render();
  } catch (error) {
    button.disabled = false;
    const pending = pendingStorageRetry?.kind === 'summary' && pendingStorageRetry.id === bookmark.id ? pendingStorageRetry : null;
    const started = pending?.scope ? { scopeId: pending.scopeId, scope: pending.scope } : analysisScopeNow();
    if (error?.message !== 'too-long') pendingStorageRetry = { kind: 'summary', id: bookmark.id, value, opened: openedSummary, scopeId: started.scopeId, scope: started.scope };
    const failed = error?.message !== 'too-long';
    toast(error?.message === 'too-long'
      ? (language === 'zh' ? '摘要超过 2000 字，没有保存。' : 'That summary is over 2,000 characters, so it was not saved.')
      : storageFailureText(error, 'summary', started.scopeId, started.scope), failed ? { key: 'summaryWriteFailed', storageFailure: `${storageQuotaError(error) ? 'quota' : 'write'}:summary`, args: { scopeId: started.scopeId, scope: started.scope }, action: { labelKey: 'storageRetry', run: () => retryStorageWrite('summary') } } : undefined);
  } finally { operationActive = false; }
  })();
  const settled = writing.catch(() => {});
  metadataWrite = metadataWrite.then(() => settled, () => settled);
  return writing;
}
function openTagEditor(bookmark) {
  const existing = document.querySelector(`[data-tag-editor="${CSS.escape(bookmark.id)}"]`);
  if (existing) { existing.querySelector('input')?.focus(); return; }
  const row = [...document.querySelectorAll('.bookmark-row')].find(node => node.dataset.bookmarkId === bookmark.id);
  const main = row?.querySelector('.bookmark-main');
  if (!main) return;
  const editor = el('form', 'note-editor');
  editor.dataset.tagEditor = bookmark.id;
  const field = document.createElement('input');
  field.type = 'text';
  const current = Array.isArray(metadata[bookmark.id]?.tags) ? metadata[bookmark.id].tags.filter(tag => typeof tag === 'string') : [];
  field.value = current.join(', ');
  field.dataset.openedTags = field.value;
  field.setAttribute('aria-label', language === 'zh' ? '标签' : 'Tags');
  const hint = el('p', 'small', language === 'zh' ? '用逗号分开。同一个标签再写一次会并成一个，不另存一份。留空再保存会去掉标签。摘要还在。最多 8 个，每个最多 40 字。改标签不会改书签，也不会改摘要。保存后，以后的分析不会盖掉这些标签。' : 'Separate tags with commas. The same tag written again is merged into one and is not saved twice. Saving an empty field removes them. A summary stays. 8 tags at most, 40 characters each. Editing tags does not change the bookmark or the summary. After you save, a later analysis does not replace these tags.');
  const save = el('button', 'button primary small-button', language === 'zh' ? '保存标签' : 'Save tags');
  save.type = 'submit';
  const cancel = el('button', 'button subtle small-button', language === 'zh' ? '取消' : 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => editor.remove());
  const buttons = el('div', 'button-row');
  buttons.append(save, cancel);
  editor.append(field, hint, buttons);
  editor.addEventListener('submit', event => { event.preventDefault(); saveUserTags(bookmark, field.value, save); });
  main.append(editor);
  field.focus();
}
async function saveUserTags(bookmark, value, button) {
  if (operationActive) return;
  const result = applyUserTags(metadata[bookmark.id], value);
  if (!result.ok) {
    button.disabled = false;
    return toast(result.reason === 'too-many'
      ? (language === 'zh' ? '超过 8 个标签，没有保存。' : 'More than 8 tags, so they were not saved.')
      : (language === 'zh' ? '有一个标签超过 40 字，没有保存。' : 'One tag is over 40 characters, so they were not saved.'));
  }
  button.disabled = true;
  operationActive = true;
  const openedTags = button.form?.querySelector('[data-opened-tags]')?.dataset.openedTags ?? '';
  let storedTags = openedTags;
  let againMerged = 0;
  try {
    await withMetadataLock(async () => {
      const stored = await chrome.storage.local.get({ metadata: {} });
      const next = { ...storedObject(stored.metadata) };
      storedTags = Array.isArray(next[bookmark.id]?.tags) ? next[bookmark.id].tags.filter(tag => typeof tag === 'string').join(', ') : '';
      const again = applyUserTags(next[bookmark.id], value);
      if (!again.ok) throw new Error(again.reason);
      againMerged = again.merged || 0;
      if (again.entry) next[bookmark.id] = again.entry;
      else delete next[bookmark.id];
      await chrome.storage.local.set({ metadata: next });
      metadata = next;
    });
    const changedElsewhere = openedTags !== storedTags && openedTags !== value;
    const removedNow = !(Array.isArray(metadata[bookmark.id]?.tags) && metadata[bookmark.id].tags.some(tag => String(tag).trim()));
    const pending = pendingStorageRetry?.kind === 'tags' && pendingStorageRetry.id === bookmark.id ? pendingStorageRetry : null;
    if (pending) pendingStorageRetry = null;
    const searchQuery = $('#search-input')?.value.trim() || '';
    const recount = view === 'library' && searchQuery ? tagSearchRecountCopy(searchQuery) : '';
    const inbox = inboxNoteTagRecountCopy();
    const merged = Number(againMerged) || 0;
    const mergedLine = merged
      ? (language === 'zh' ? `其中 ${merged} 个和已有标签相同，已并成一个，没有另存一份。` : `${merged === 1 ? '1 tag matched' : merged + ' tags matched'} one already there, so ${merged === 1 ? 'it was' : 'they were'} merged into one and not saved again.`)
      : '';
    const lead = changedElsewhere
      ? (language === 'zh' ? '标签已按这一页保存。另一页刚才打开的内容和现在留下的不一样。以后的分析不会盖掉这些标签。' : 'Tags were saved from this page. What the other page had open is not what stayed. A later analysis does not replace these tags.')
      : removedNow
      ? (language === 'zh' ? '标签已去掉。书签和摘要还在。以后的分析不会再写回标签。' : 'Tags removed. The bookmark and summary are still there. A later analysis will not write tags back.')
      : (language === 'zh' ? '标签已保存。书签和摘要没有改动。以后的分析不会盖掉这些标签。' : 'Tags saved. The bookmark and summary were not changed. A later analysis does not replace these tags.');
    toast([lead, mergedLine, recount, inbox].filter(Boolean).join(' '), { key: 'tagSearchRecount', args: { removed: removedNow, elsewhere: changedElsewhere, merged } });
    render();
  } catch (error) {
    button.disabled = false;
    const failed = error?.message !== 'too-many' && error?.message !== 'too-long';
    const pending = pendingStorageRetry?.kind === 'tags' && pendingStorageRetry.id === bookmark.id ? pendingStorageRetry : null;
    const started = pending?.scope ? { scopeId: pending.scopeId, scope: pending.scope } : analysisScopeNow();
    if (failed) pendingStorageRetry = { kind: 'tags', id: bookmark.id, value, opened: openedTags, scopeId: started.scopeId, scope: started.scope };
    toast(error?.message === 'too-many'
      ? (language === 'zh' ? '超过 8 个标签，没有保存。' : 'More than 8 tags, so they were not saved.')
      : error?.message === 'too-long'
        ? (language === 'zh' ? '有一个标签超过 40 字，没有保存。' : 'One tag is over 40 characters, so they were not saved.')
        : storageFailureText(error, 'tags', started.scopeId, started.scope), failed ? { key: 'tagWriteFailed', storageFailure: `${storageQuotaError(error) ? 'quota' : 'write'}:tags`, args: { scopeId: started.scopeId, scope: started.scope }, action: { labelKey: 'storageRetry', run: () => retryStorageWrite('tags') } } : undefined);
  } finally { operationActive = false; }
}
async function saveUserNote(bookmark, value, button) {
  if (operationActive) return;
  const result = applyUserNote(metadata[bookmark.id], value);
  if (!result.ok) {
    button.disabled = false;
    return toast(language === 'zh' ? '笔记超过 4000 字，没有保存。' : 'That note is over 4,000 characters, so it was not saved.');
  }
  button.disabled = true;
  operationActive = true;
  const openedNote = button.form?.querySelector('[data-opened-note]')?.dataset.openedNote ?? '';
  let storedNote = openedNote;
  try {
    await withMetadataLock(async () => {
      const stored = await chrome.storage.local.get({ metadata: {} });
      const next = { ...storedObject(stored.metadata) };
      storedNote = noteText(next[bookmark.id]);
      const again = applyUserNote(next[bookmark.id], value);
      if (!again.ok) throw new Error('too-long');
      if (again.entry) next[bookmark.id] = again.entry;
      else delete next[bookmark.id];
      await chrome.storage.local.set({ metadata: next });
      metadata = next;
    });
    const changedElsewhere = openedNote !== storedNote && openedNote !== value;
    const removedNow = !noteText(metadata[bookmark.id]).trim();
    const pending = pendingStorageRetry?.kind === 'note' && pendingStorageRetry.id === bookmark.id ? pendingStorageRetry : null;
    if (pending) pendingStorageRetry = null;
    const inbox = inboxNoteTagRecountCopy();
    const lead = changedElsewhere
      ? (language === 'zh' ? '笔记已按这一页保存。另一页刚才打开的内容和现在留下的不一样。按意思找不含这篇笔记。' : 'The note was saved from this page. What the other page had open is not what stayed. Search by meaning does not include this note.')
      : removedNow
      ? (language === 'zh' ? '笔记已去掉。书签还在。按意思找本来也不含这篇笔记。' : 'Note removed. The bookmark is still there. Search by meaning did not include this note.')
      : (language === 'zh' ? '笔记已保存。没有改动书签。按意思找不含这篇笔记，已有向量不用为此重建。' : 'Note saved. The bookmark was not changed. Search by meaning does not include this note, so the saved vector does not need a rebuild for it.');
    toast([lead, inbox].filter(Boolean).join(' '), { key: 'noteInboxRecount', args: { removed: removedNow, elsewhere: changedElsewhere } });
    render();
  } catch (error) {
    button.disabled = false;
    const failed = error?.message !== 'too-long';
    if (failed) pendingStorageRetry = { kind: 'note', id: bookmark.id, value, opened: openedNote };
    toast(error?.message === 'too-long'
      ? (language === 'zh' ? '笔记超过 4000 字，没有保存。' : 'That note is over 4,000 characters, so it was not saved.')
      : storageFailureText(error, 'note'), failed ? { key: 'noteWriteFailed', storageFailure: `${storageQuotaError(error) ? 'quota' : 'write'}:note`, action: { labelKey: 'storageRetry', run: () => retryStorageWrite('note') } } : undefined);
  } finally { operationActive = false; }
}
let libraryDraftsHeld = [];
function holdLibraryDrafts(drafts) {
  const incoming = (drafts || []).filter(draft => draft.changed && (draft.value || '').trim());
  if (!incoming.length) return;
  const kept = new Map(libraryDraftsHeld.map(draft => [`${draft.kind}:${draft.id}`, draft]));
  for (const draft of incoming) kept.set(`${draft.kind}:${draft.id}`, draft);
  libraryDraftsHeld = [...kept.values()];
}
function savedDraftValue(draft) {
  const entry = metadata[draft.id];
  if (draft.kind === 'note') return noteText(entry);
  if (draft.kind === 'summary') return typeof entry?.summary === 'string' ? entry.summary : '';
  const tags = Array.isArray(entry?.tags) ? entry.tags.filter(tag => typeof tag === 'string') : [];
  return tags.join(', ');
}
function draftMatchesSaved(draft) {
  return (draft.value ?? '') === savedDraftValue(draft);
}
function takeHeldLibraryDrafts(ids) {
  const visible = ids instanceof Set ? ids : new Set(ids || []);
  const back = libraryDraftsHeld.filter(draft => visible.has(draft.id));
  if (back.length) {
    const released = new Set(back.map(draft => `${draft.kind}:${draft.id}`));
    libraryDraftsHeld = libraryDraftsHeld.filter(draft => !released.has(`${draft.kind}:${draft.id}`));
  }
  return back;
}
function libraryDraftDroppedCopy(args = {}) {
  const zhParts = [];
  const enParts = [];
  if (args.note) { zhParts.push('没保存的笔记'); enParts.push('an unsaved note'); }
  if (args.tag) { zhParts.push('没保存的标签'); enParts.push('unsaved tags'); }
  if (args.summary) { zhParts.push('没保存的摘要'); enParts.push('an unsaved summary'); }
  const scope = args.scope || libraryScopeName();
  const verb = enParts.length === 1 && enParts[0] !== 'unsaved tags' ? 'was' : 'were';
  return language === 'zh'
    ? `这条已经不在「${scope}」里。${zhParts.join('、')}没有保存，书签没有改动。回到原来的范围可以再写。`
    : `That bookmark is no longer in “${scope}”. ${enParts.join(', ')} ${verb} not saved, and the bookmark was not changed. Go back to the earlier folder to write it again.`;
}
function noteDroppedLibraryDrafts(drafts) {
  const dropped = (drafts || []).filter(draft => draft.changed && (draft.value || '').trim() && !draft.told);
  if (!dropped.length) return;
  holdLibraryDrafts(dropped.map(draft => ({ ...draft, told: true })));
  const kinds = new Set(dropped.map(draft => draft.kind));
  const toastNode = $('#toast');
  if (toastNode && !toastNode.hidden && toastNode.dataset.toastKey === 'tagWriteFailed') return;
  const args = { scope: libraryScopeName(), note: kinds.has('note'), tag: kinds.has('tag'), summary: kinds.has('summary') };
  toast(libraryDraftDroppedCopy(args), { key: 'libraryDraftDropped', args });
}
const LIBRARY_WINDOW = 24;
const LIBRARY_WINDOW_AFTER = 100;
let libraryWindowStart = 0;
let libraryWindowList = [];
let libraryWindowFrame = 0;
let libraryWindowPainting = false;
let libraryWindowHoldTop = null;
let libraryExactResults = [];
let libraryDuplicateFacts = null;
let libraryHighlightId = '';
let librarySelectionFollows = false;
function libraryWindowRange(count, anchor = libraryWindowStart, pinSelection = false) {
  if (count <= LIBRARY_WINDOW) return { start: 0, end: count };
  let start = Math.max(0, Math.min(anchor, count - LIBRARY_WINDOW));
  const selected = selectionState.index;
  if (pinSelection && selected >= 0 && (selected < start || selected >= start + LIBRARY_WINDOW)) {
    start = Math.max(0, Math.min(selected - Math.floor(LIBRARY_WINDOW / 3), count - LIBRARY_WINDOW));
  }
  return { start, end: Math.min(count, start + LIBRARY_WINDOW) };
}
function scheduleLibraryWindow() {
  if (libraryWindowFrame) return;
  libraryWindowFrame = requestAnimationFrame(() => {
    libraryWindowFrame = 0;
    syncLibraryWindow();
  });
}
function syncLibraryWindow() {
  const container = $('#library-list');
  const count = libraryWindowList.length;
  if (!container || count <= LIBRARY_WINDOW_AFTER) return;
  const scroller = document.scrollingElement || document.documentElement;
  if (container.dataset.windowHold === '1') {
    if (libraryWindowHoldTop == null || Math.abs(scroller.scrollTop - libraryWindowHoldTop) < 160) return;
    delete container.dataset.windowHold;
    libraryWindowHoldTop = null;
  }
  if (scroller.scrollTop < window.innerHeight && container.dataset.windowed !== '1') return;
  if (container.dataset.windowed !== '1') container.dataset.windowed = '1';
  const rowHeight = libraryRowHeight(container);
  const label = container.querySelector('.list-label');
  const labelHeight = label?.getBoundingClientRect().height || 0;
  const listTop = container.getBoundingClientRect().top + scroller.scrollTop + labelHeight;
  const anchor = Math.max(0, Math.floor((scroller.scrollTop + 80 - listTop) / rowHeight));
  const range = libraryWindowRange(count, anchor, false);
  if (range.start === libraryWindowStart && container.querySelectorAll('.bookmark-row').length === range.end - range.start) return;
  const previous = scroller.scrollTop;
  libraryWindowStart = range.start;
  paintLibraryWindow(range);
  if (Math.abs(scroller.scrollTop - previous) > 1) scroller.scrollTop = previous;
}
function libraryRowHeight(container) {
  const saved = Number(container?.dataset.rowHeight);
  if (saved > 0) return saved;
  const sample = container?.querySelector('.bookmark-row');
  const measured = sample?.getBoundingClientRect().height || 0;
  const height = Math.max(1, Math.round(measured || 96));
  if (container && measured) container.dataset.rowHeight = String(height);
  return height;
}
function paintLibraryWindow(range) {
  const container = $('#library-list');
  libraryWindowPainting = true;
  try { paintLibraryWindowBody(range); } finally { libraryWindowPainting = false; }
}
function paintLibraryWindowBody(range) {
  const container = $('#library-list');
  if (!container || container.dataset.windowed !== '1') return;
  const drafts = editorDrafts();
  const query = $('#search-input')?.value.trim() || '';
  const pageRows = libraryWindowList.slice(range.start, range.end);
  const focusedId = document.activeElement?.closest?.('.bookmark-row')?.dataset.bookmarkId || '';
  const tools = container.querySelector('[data-library-tools]');
  const searchTools = container.querySelector('[data-search-tools]');
  const label = container.querySelector('.list-label');
  const more = container.querySelector('.load-more');
  const rowHeight = libraryRowHeight(container);
  container.replaceChildren();
  if (tools) container.append(tools);
  if (searchTools) container.append(searchTools);
  if (label) container.append(label);
  const top = el('div', 'library-spacer');
  top.style.height = `${range.start * rowHeight}px`;
  container.append(top);
  libraryRows = [];
  for (const bookmark of pageRows) appendLibraryBookmark(bookmark, container, query);
  const bottom = el('div', 'library-spacer');
  bottom.style.height = `${Math.max(0, libraryWindowList.length - range.end) * rowHeight}px`;
  container.append(bottom);
  if (more) container.append(more);
  highlightLibrarySelection();
  const visible = new Set(pageRows.map(item => item.id));
  restoreEditorDrafts(drafts.filter(draft => visible.has(draft.id)));
  if (focusedId && visible.has(focusedId)) container.querySelector(`[data-bookmark-id="${CSS.escape(focusedId)}"] button, [data-bookmark-id="${CSS.escape(focusedId)}"] a`)?.focus({ preventScroll: true });
  paintLibraryPageSelection(libraryWindowList.length, query ? 0 : Math.max(0, (Number($('#library-list')?.dataset.libraryTotal) || libraryWindowList.length) - libraryWindowList.length));
}
function appendLibraryBookmark(bookmark, container, query) {
  const { row, main } = bookmarkRow(bookmark);
  row.dataset.bookmarkId = bookmark.id;
  if (query) {
    const reasons = matchReasons(query, bookmark, metadata[bookmark.id], language);
    const libraryOnly = !libraryExactResults.some(item => item.id === bookmark.id);
    const why = [
      ...(reasons.length ? [`${t('libraryMatchIn')} ${reasons.join(language === 'zh' ? '、' : ', ')}`] : []),
      ...(libraryOnly ? [language === 'zh' ? '只在库里。搜索页和地址栏不列出中间缺字的结果。' : 'Library only. Search pages and the address bar leave out a word with letters missing.'] : []),
      ...(reasons.includes(language === 'zh' ? '笔记' : 'note')
        ? [language === 'zh' ? '笔记只在这次书签搜索里。按意思找不拿笔记当命中原因，也不会把这篇笔记写进索引。' : 'This note counts only in this bookmark search. Search by meaning does not use the note as the reason, and does not put this note in the index.']
        : []),
      ...(reasons.includes(language === 'zh' ? '标签' : 'tag')
        ? [language === 'zh' ? '标签只在这次书签搜索里。按意思找不拿标签当命中原因。' : 'This tag counts only in this bookmark search. Search by meaning does not use the tag as the reason.']
        : []),
    ];
    const startedRow = searchStartedLine(language === 'zh');
    if (startedRow) why.push(startedRow.replace(/这句/, '这行').replace(/This line/, 'This row'));
    if (why.length) main.append(el('div', 'bookmark-why', why.join(language === 'zh' ? ' · ' : ' · ')));
    const failedCopy = searchFailedRowCopy(bookmark);
    if (failedCopy) main.append(el('div', 'bookmark-why search-failed-result', failedCopy));
    const duplicateCopy = searchDuplicateRowCopy(bookmark, libraryDuplicateFacts);
    if (duplicateCopy) main.append(el('div', 'bookmark-why search-duplicate-result', duplicateCopy));
  }
  if (query) libraryRows.push(row);
  if (!bookmark.managed) {
    const actions = el('div', 'bookmark-actions');
    const pick = el('input');
    pick.type = 'checkbox';
    pick.dataset.libraryPick = bookmark.id;
    pick.setAttribute('aria-label', language === 'zh' ? '选择这一行' : 'Select this row');
    pick.checked = libraryPageSelection.has(bookmark.id);
    pick.addEventListener('change', () => {
      if (pick.checked) libraryPageSelection.add(bookmark.id);
      else libraryPageSelection.delete(bookmark.id);
      const total = Number($('#library-list')?.dataset.libraryTotal) || libraryWindowList.length;
      paintLibraryPageSelection(libraryWindowList.length, query ? 0 : Math.max(0, total - libraryWindowList.length));
    });
    actions.append(pick);
    noteEditor(bookmark, actions);
    actions.append(bookmarkCopyControl(bookmark, 'link'), bookmarkCopyControl(bookmark, 'title'));
    if (normalizeUrl(bookmark.url)) {
      const button = el('button', 'button subtle small-button', language === 'zh' ? 'AI 分析此条' : 'Analyze with AI');
      button.addEventListener('click', () => {
        aiTargetId = bookmark.id;
        showView('settings');
        const advanced = $('#advanced-settings');
        if (advanced) advanced.open = true;
        const status = $('#ai-status');
        if (status) {
          status.dataset.selectedTitle = bookmark.title;
          status.dataset.analysisScope = JSON.stringify(analysisScopeNow());
        }
        const held = rememberAnalysisScope(status);
        const owned = held?.scope
          ? (language === 'zh'
            ? `这次选择属于开始时的「${held.scope}」，不是现在下拉框里的范围。`
            : `This selection belongs to “${held.scope}”, the folder when it started, not whatever the folder menu shows now.`)
          : '';
        providerStatus('selected', [`${language === 'zh' ? '已选择' : 'Selected'}: ${bookmark.title}`, owned].filter(Boolean).join(' '));
        $('#ai-endpoint').focus();
      });
      actions.append(button);
    }
    if (query) {
      if (hasRule(bookmark, 'protect')) {
        const blocked = el('p', 'small search-protected-remove', language === 'zh'
          ? '这一条不能移动或删除。搜索结果里仍列出它，这里没有移动或删除。'
          : 'This one cannot be moved or removed. It stays in the search results, with no move or delete here.');
        actions.append(blocked);
      } else {
        actions.append(libraryMoveControl(bookmark));
        const remove = el('button', 'button subtle small-button', t('healthRemove'));
        remove.type = 'button';
        remove.addEventListener('click', () => removeCheckedBookmark(bookmark, remove));
        actions.append(remove);
      }
    }
    if (actions.childElementCount) row.append(actions);
  }
  container.append(row);
}

function bookmarkCopyText(bookmark, kind) {
  if (kind === 'title') return String(bookmark?.title || '').trim();
  return bookmarkUrl(bookmark.url);
}
async function copyBookmarkText(bookmark, kind) {
  const value = bookmarkCopyText(bookmark, kind);
  if (!value) {
    toast(t('bookmarkCopyFailed'), { key: 'bookmarkCopyFailed', args: { kind } });
    return false;
  }
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    toast(t('bookmarkCopyFailed'), { key: 'bookmarkCopyFailed', args: { kind } });
    return false;
  }
  toast(t('bookmarkCopied'), { key: 'bookmarkCopied', args: { kind } });
  return true;
}
function bookmarkCopyControl(bookmark, kind) {
  const button = el('button', 'button subtle small-button', t(kind === 'title' ? 'copyTitle' : 'copyLink'));
  button.type = 'button';
  button.dataset.copyBookmark = kind;
  button.disabled = !bookmarkCopyText(bookmark, kind);
  button.addEventListener('click', () => copyBookmarkText(bookmark, kind));
  return button;
}
function highlightLibrarySelection() {
  const list = $('#library-list');
  const searching = Boolean($('#search-input')?.value.trim());
  const active = searching && selectionState.index >= 0;
  if (list) {
    if (searching) {
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', language === 'zh' ? '搜索结果' : 'Search results');
    } else {
      list.removeAttribute('role');
      list.removeAttribute('aria-label');
      list.removeAttribute('aria-activedescendant');
    }
    if (active) list.setAttribute('aria-activedescendant', `library-result-${selectionState.index}`);
    else list.removeAttribute('aria-activedescendant');
  }
  const search = $('#search-input');
  if (search) {
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('aria-controls', 'library-list');
    search.setAttribute('aria-expanded', active ? 'true' : 'false');
  }
  libraryRows.forEach((row, offset) => {
    const index = libraryWindowStart + offset;
    const selected = index === selectionState.index;
    row.id = `library-result-${index}`;
    if (searching) {
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', selected ? 'true' : 'false');
    } else {
      row.removeAttribute('role');
      row.removeAttribute('aria-selected');
    }
    row.classList.toggle('selected', selected);
    if (!selected) return;
    const rect = row.getBoundingClientRect();
    const visible = rect.bottom <= window.innerHeight - 12 && rect.top >= 12 && rect.height > 0;
    if (visible || libraryWindowPainting) return;
    const rowHeight = Number(list?.dataset.rowHeight) || rect.height || 96;
    const scroller = document.scrollingElement || document.documentElement;
    const labelHeight = list?.querySelector('.list-label')?.getBoundingClientRect().height || 0;
    const listTop = (list?.getBoundingClientRect().top || 0) + scroller.scrollTop + labelHeight;
    const target = listTop + index * rowHeight - 24;
    window.scrollTo(0, Math.max(0, target));
  });
}
function openSelectedLibraryBookmark() {
  const bookmark = libraryWindowList[selectionState.index];
  const row = libraryRows.find(item => item.dataset.bookmarkId === bookmark?.id) || libraryRows[selectionState.index - libraryWindowStart];
  if (!row && bookmark) {
    const opened = libraryWindowRange(libraryWindowList.length, selectionState.index, true);
    libraryWindowStart = opened.start;
    paintLibraryWindow(opened);
  }
  (row || libraryRows.find(item => item.dataset.bookmarkId === bookmark?.id))?.querySelector('a.bookmark-title')?.click();
}
function librarySortValue() {
  const value = $('#library-sort')?.value;
  return value === 'title' || value === 'folder' ? value : 'recent';
}
function librarySortLabel(mode = librarySortValue()) {
  if (mode === 'title') return t('librarySortTitle');
  if (mode === 'folder') return t('librarySortFolder');
  return t('librarySortRecent');
}
function sortLibraryBookmarks(list, mode) {
  const copy = [...list];
  const locale = language === 'zh' ? 'zh' : 'en';
  const byTitle = (a, b) => String(a.title || '').localeCompare(String(b.title || ''), locale);
  const byId = (a, b) => String(a.id || '').localeCompare(String(b.id || ''));
  if (mode === 'title') {
    copy.sort((a, b) => byTitle(a, b) || String(a.path || '').localeCompare(String(b.path || ''), locale) || byId(a, b));
    return copy;
  }
  if (mode === 'folder') {
    copy.sort((a, b) => String(a.path || '').localeCompare(String(b.path || ''), locale) || byTitle(a, b) || byId(a, b));
    return copy;
  }
  copy.sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0) || byTitle(a, b) || byId(a, b));
  return copy;
}
const libraryPageSelection = new Set();
function libraryPageSelectionCopy(listed, hidden) {
  const ids = new Set(libraryWindowList.map(item => item.id));
  const selected = libraryPageSelection.size;
  const onPage = [...libraryPageSelection].filter(id => ids.has(id)).length;
  const zh = language === 'zh';
  const hiddenLine = hidden
    ? (zh ? `还没列出的 ${hidden} 条没算进去` : `${hidden} not listed ${hidden === 1 ? 'is' : 'are'} not included`)
    : '';
  const pageLine = zh ? `这一页 ${onPage} / 已列出 ${listed}` : `${onPage} of ${listed} on this page`;
  const totalLine = zh ? `已选 ${selected}` : `${selected} selected`;
  const parts = [totalLine, pageLine, hiddenLine].filter(Boolean);
  return parts.join(zh ? '。' : '. ') + (zh ? '。' : '.');
}
function paintLibraryPageSelection(listed, hidden) {
  const node = $('#library-selection');
  if (node) node.textContent = libraryPageSelectionCopy(listed, hidden);
}
function setLibraryPageSelection(ids, listed, hidden) {
  libraryPageSelection.clear();
  ids.forEach(id => libraryPageSelection.add(id));
  document.querySelectorAll('#library-list input[data-library-pick]').forEach(box => { box.checked = libraryPageSelection.has(box.dataset.libraryPick); });
  paintLibraryPageSelection(listed, hidden);
}
function libraryScopeFolder() {
  const id = $('#scope-select').value;
  if (!id || id === 'all') return null;
  return folderMap.get(id) || null;
}
function libraryScopeName() {
  const folder = libraryScopeFolder();
  if (!folder) return t('all');
  return folder.title || folder.path || t('all');
}
function libraryScopePath() {
  const folder = libraryScopeFolder();
  if (!folder) return t('all');
  return folder.path || folder.title || t('all');
}
function wholeLibraryHasNoBookmarks() {
  return hasBookmarkPermission && allBookmarks.length === 0;
}
function emptyLibraryGuideCopy() {
  return t('emptyLibraryGuide');
}
function appendEmptyLibraryGuide(container) {
  if (!wholeLibraryHasNoBookmarks() || !container) return;
  const panel = container.closest('[data-panel]') || container;
  if (panel.querySelector('[data-empty-library]')) return;
  const line = el('div', 'small empty-library-guide', emptyLibraryGuideCopy());
  line.dataset.emptyLibrary = '1';
  container.append(line);
}

function libraryCountText(shown, total, extra, listed, { searching = false } = {}) {
  const visible = Number.isInteger(listed) ? Math.min(listed, shown) : shown;
  const truncated = visible < shown;
  const full = shown === total && !searching;
  const base = truncated
    ? `${t('libraryListed', { listed: visible, matched: shown })} · ${t('libraryCountShown', { shown, total })}`
    : full
      ? (language === 'zh' ? `${shown} ${t('scopeResults')}` : englishCount(shown, 'bookmark'))
      : t('libraryCountShown', { shown, total });
  const narrow = truncated ? ` · ${t('libraryNarrow')}` : '';
  return `${base}${narrow}${extra}`;
}
function searchStartedLine(zh) {
  if (!searchStartedScope || !searchScopeOverride) return '';
  const looking = $('#scope-select')?.value || 'all';
  if ((searchStartedScope.scopeId || 'all') === looking) return '';
  const scope = searchStartedScope.scope || '';
  return zh
    ? `这句属于开始时的「${scope}」，不是现在下拉框里的范围。`
    : `This line belongs to “${scope}”, the folder when it started, not whatever the folder menu shows now.`;
}
function libraryListedPool() {
  const query = $('#search-input')?.value.trim() || '';
  const searchAll = Boolean(query && !searchScopeOverride);
  const pool = searchAll ? allBookmarks : scopedBookmarks;
  if ($('#new-only')?.checked) return pool.filter(bookmark => newBookmarkSet.has(bookmark.id));
  return pool;
}
function deniedImportLine() {
  const node = $('#bookmark-permission-note');
  const card = $('#onboarding');
  if (!node || !card) return;
  showWelcomeRules();
  const host = card.hidden ? node.parentElement : card;
  let line = document.querySelector('#import-notice');
  if (!importNotice || hasBookmarkPermission) {
    if (!hasBookmarkPermission) line?.remove();
    return;
  }
  const text = bookmarkImportCopy(importNotice.change, 0);
  if (!line) {
    line = el('p', 'small', text);
    line.id = 'import-notice';
  }
  host.append(line);
  line.textContent = text;
}
function renderLibrary() {
  document.querySelectorAll('[data-folder-rename]').forEach(field => {
    if (field.dataset.folderRename) folderRenameDrafts.set(field.dataset.folderRename, field.value);
  });
  const drafts = editorDrafts();
  if (!hasBookmarkPermission) {
    $('#library-count').textContent = ''; $('#search-scope-hint').textContent = '';
    syncBookmarkDenial();
    deniedImportLine();
    return empty($('#library-list'), t('permissionBlockedLibrary'));
  }
  document.querySelector('#onboarding #import-notice')?.remove();
  syncBookmarkDenial();
  const query = $('#search-input').value.trim();
  const searchAll = Boolean(query && !searchScopeOverride);
  const pool = searchAll ? allBookmarks : scopedBookmarks;
  const recentOnly = $('#new-only').checked;
  const countTotal = allBookmarks.length;
  let list = pool;
  if (recentOnly) list = list.filter(bookmark => newBookmarkSet.has(bookmark.id));
  let exactResults = [];
  if (query) {
    exactResults = searchBookmarks(query, list, metadata, Number.MAX_SAFE_INTEGER);
    list = mergeRankedResults(exactResults, fuzzySearchBookmarks(query, list, metadata, Number.MAX_SAFE_INTEGER));
  } else {
    list = sortLibraryBookmarks(list, librarySortValue());
  }
  const previousIndex = selectionState.index;
  const keptSelectionId = query
    ? (previousIndex >= 0 ? libraryWindowList[previousIndex]?.id : '') || libraryHighlightId
    : '';
  libraryRows = [];
  selectionState.reset(query ? list.length : 0);
  const keptStillSaved = keptSelectionId && allBookmarks.some(item => item.id === keptSelectionId);
  if (query && list.length && keptStillSaved) {
    const found = list.findIndex(item => item.id === keptSelectionId);
    const nextIndex = found >= 0 ? found : (librarySelectionFollows ? 0 : -1);
    if (nextIndex >= 0) {
      for (let step = 0; step <= nextIndex; step += 1) selectionState.move('ArrowDown');
    }
  }
  libraryHighlightId = query && selectionState.index >= 0 ? list[selectionState.index]?.id || '' : '';
  const matchedFolders = query ? searchFolders(query, searchAll ? allFolders : scopedFolders) : [];
  const scopeId = $('#scope-select')?.value || 'all';
  const scopeName = libraryScopeName();
  const sortControl = $('#library-sort');
  if (sortControl) {
    sortControl.disabled = Boolean(query);
    sortControl.title = query ? t('librarySortPaused') : '';
    sortControl.closest('.library-sort')?.classList.toggle('is-disabled', Boolean(query));
  }
  const reminderHint = !query ? '' : searchEnabled && searchReminderActive
    ? (language === 'zh' ? '搜索页提醒开着，和设置里一致。' : 'Search-page reminders are on, matching Settings.')
    : (language === 'zh' ? '搜索页提醒关着，和设置里一致。' : 'Search-page reminders are off, matching Settings.');
  if (!query) {
    $('#search-scope-hint').textContent = language === 'zh'
      ? `正在看「${libraryScopePath()}」。输入关键词会搜索全部书签。`
      : `Showing “${libraryScopePath()}”. Type a word to search every bookmark.`;
  } else if (searchAll) {
    $('#search-scope-hint').textContent = $('#new-only').checked
      ? (language === 'zh' ? `这是书签搜索，不是按意思找。正在搜索授权后新添加的书签，范围是全部目录。标题、网址、目录、笔记、摘要和标签都会比对。只在这台电脑上，不发送搜索词。笔记命中不会进入向量索引。${reminderHint}` : `This is bookmark search, not search by meaning. Searching bookmarks added since access, in every folder, on this device. Titles, addresses, folders, notes, summaries and tags are included. The search text is not sent. A note match is not added to the vector index. ${reminderHint}`)
      : (language === 'zh' ? `这是书签搜索，不是按意思找。正在搜索全部书签。标题、网址、目录、笔记、摘要和标签都会比对。只在这台电脑上，不发送搜索词。笔记命中不会进入向量索引。${reminderHint}` : `This is bookmark search, not search by meaning. Searching every bookmark, on this device. Titles, addresses, folders, notes, summaries and tags are included. The search text is not sent. A note match is not added to the vector index. ${reminderHint}`);
  } else if (!libraryScopeFolder()) {
    $('#search-scope-hint').textContent = language === 'zh'
      ? `这是书签搜索，不是按意思找。范围已经回到全部书签。再改一次关键词也会搜索全部。不发送搜索词。笔记命中不会进入向量索引。${reminderHint}`
      : `This is bookmark search, not search by meaning. The scope is every bookmark again. Edit the search and it still looks through everything. The search text is not sent. A note match is not added to the vector index. ${reminderHint}`;
  } else {
    $('#search-scope-hint').textContent = language === 'zh'
      ? `这是书签搜索，不是按意思找。只搜索「${libraryScopePath()}」和它里面的目录。再改一次关键词会回到全部书签。不发送搜索词。笔记命中不会进入向量索引。${reminderHint}`
      : `This is bookmark search, not search by meaning. Only “${libraryScopePath()}” and the folders inside it. Edit the search to look through everything again. The search text is not sent. A note match is not added to the vector index. ${reminderHint}`;
  }
  const startedSearch = searchStartedLine(language === 'zh');
  if (startedSearch && query) $('#search-scope-hint').textContent = `${$('#search-scope-hint').textContent} ${startedSearch}`;
  const folderCount = matchedFolders.length ? (language === 'zh' ? `${matchedFolders.length} ${t('folders')}` : englishCount(matchedFolders.length, 'folder')) : '';
  const pageRows = list.slice(0, displayLimit);
  const protectedInFilter = pageRows.filter(bookmark => bookmark.url && hasRule(bookmark, 'protect')).length;
  const protectedTargets = query && pageRows.some(item => protectedMoveTargetsLeftOut(item).length) ? ` · ${pageRows.map(item => protectedMoveLeftOutCopy(item)).find(Boolean) || ''}` : '';
  const protectedCount = protectedInFilter
    ? (query
      ? ` · ${t('libraryProtectedCount', { count: language === 'zh' ? protectedInFilter : englishCount(protectedInFilter, 'bookmark') })}`
      : (language === 'zh'
        ? ` · 这一页列出的里面，${protectedInFilter} 条不能移动或删除。移动其余书签时，这几条会留着。`
        : ` · ${englishCount(protectedInFilter, 'bookmark')} among the ones listed cannot be moved or removed. Those stay if you move the rest.`))
    : '';
  const failedFacts = query ? searchFailedFacts(pageRows) : null;
  const failedCount = failedFacts && failedFacts.failed
    ? (language === 'zh'
      ? ` · 这一页里打不开 ${failedFacts.failed} 条，标了再查 ${failedFacts.marked} 条。还没列出的不在这句里。失效筛选按当前范围重数，不是这一页。当前范围现在 ${failedFacts.scopeFailed} 条失效，其中 ${failedFacts.scopeMarked} 条标了再查。`
      : ` · ${englishCount(failedFacts.failed, 'result')} on this page did not open, ${failedFacts.marked} marked to look at again. Ones not listed yet are not in this sentence. The broken filter recounts the current folder, not this page. This folder now has ${englishCount(failedFacts.scopeFailed, 'broken mark')}, ${failedFacts.scopeMarked} marked to look at again.`)
    : '';
  const duplicateInSearch = query && pageRows.length ? searchDuplicateFacts(pageRows) : null;
  const duplicateCount = duplicateInSearch && duplicateInSearch.groups
    ? (language === 'zh'
      ? ` · 这一页里有 ${duplicateInSearch.groups} 组重复。还没列出的不在这句里。重复页按当前范围重数，不是这一页。`
      : ` · ${englishCount(duplicateInSearch.groups, 'duplicate group')} on this page. Ones not listed yet are not in this sentence. The duplicate page recounts the current folder, not this page.`)
    : '';
  const countExtra = `${folderCount ? ` · ${folderCount}` : ''}${protectedCount}${protectedTargets}${failedCount}${duplicateCount}${recentOnly ? ` · ${t('recentHint')}` : ''}${query ? ` · ${t('librarySortPaused')} · ${t('libraryKeyboardHint')}` : ''}`;
  const listed = Math.min(list.length, displayLimit);
  const counted = query ? list.length : resultPopulationTotal(query, recentOnly, pool, newBookmarkSet, countTotal);
  const base = listed < list.length
    ? (searchAll
      ? `${t('libraryListed', { listed, matched: list.length })} · ${t('libraryCountShown', { shown: list.length, total: counted })}`
      : t('libraryScopeCount', { scope: scopeName, listed, matched: list.length, shown: list.length, total: counted }))
    : libraryCountText(list.length, counted, '', listed, { searching: Boolean(query) });
  $('#library-count').textContent = `${base}${countExtra}`;
  const container = $('#library-list');
  const storedBit = storageNoticeLine();
  let storageLine = container.parentElement?.querySelector('#storage-notice');
  if (storedBit && !query) {
    if (!storageLine) {
      storageLine = el('p', 'small', storedBit);
      storageLine.id = 'storage-notice';
      container.before(storageLine);
    } else storageLine.textContent = storedBit;
  } else storageLine?.remove();
  let importLine = container.parentElement?.querySelector('#import-notice');
  if (importNotice && !query) {
    if (!importLine) {
      importLine = el('p', 'small');
      importLine.id = 'import-notice';
      container.before(importLine);
    }
    const stillThere = [...importedBookmarkIds()].filter(id => allBookmarks.some(item => item.id === id) && newBookmarkSet.has(id)).length;
    importLine.textContent = bookmarkImportCopy(importNotice.change, stillThere);
  } else importLine?.remove();
  if (!list.length && !matchedFolders.length) {
    if (query) {
      container.replaceChildren();
      const visibleNow = new Set((searchAll ? allBookmarks : scopedBookmarks).map(item => item.id));
      holdLibraryDrafts(drafts.filter(draft => visibleNow.has(draft.id)));
      noteDroppedLibraryDrafts(drafts.filter(draft => !visibleNow.has(draft.id)));
      const reminderLine = searchEnabled && searchReminderActive
        ? (language === 'zh' ? '搜索页提醒开着，和设置里一致。' : 'Search-page reminders are on, matching Settings.')
        : (language === 'zh' ? '搜索页提醒关着，和设置里一致。这里仍按标题、网址、目录、笔记、摘要和标签来找。' : 'Search-page reminders are off, matching Settings. This search still looks through titles, addresses, folders, notes, summaries and tags.');
      const startedEmpty = searchStartedLine(language === 'zh');
      const folderNamed = libraryScopeFolder();
      const activeFilters = [
        language === 'zh' ? `搜索词「${query}」` : `the search word “${query}”`,
        ...(recentOnly ? [language === 'zh' ? '授权后新添加' : 'added since access'] : []),
        ...(!searchAll && folderNamed ? [language === 'zh' ? `目录「${libraryScopePath()}」` : `the folder “${libraryScopePath()}”`] : []),
      ];
      const activeLine = language === 'zh'
        ? `现在还开着：${activeFilters.join('、')}。`
        : `Still on: ${activeFilters.join(', ')}.`;
      container.append(el('div', 'empty', `${recentOnly ? t('libraryEmptySearchRecent') : t('libraryEmptySearch')} ${activeLine} ${reminderLine}${startedEmpty ? ` ${startedEmpty}` : ''}`));
      const actions = el('div', 'button-row');
      const clearSearch = el('button', 'button subtle small-button', language === 'zh' ? '清空搜索' : 'Clear search');
      clearSearch.type = 'button';
      clearSearch.addEventListener('click', () => { $('#search-input').value = ''; searchStartedScope = null; searchScopeOverride = false; displayLimit = 50; renderLibrary(); $('#search-input').focus(); });
      actions.append(clearSearch);
      if (recentOnly) {
        const clearRecent = el('button', 'button subtle small-button', language === 'zh' ? '取消授权后新添加' : 'Clear added since access');
        clearRecent.type = 'button';
        clearRecent.addEventListener('click', () => { $('#new-only').checked = false; chrome.storage.local.set({ newOnly: false }); displayLimit = 50; renderLibrary(); });
        actions.append(clearRecent);
      }
      if (searchScopeOverride && scopeId && scopeId !== 'all') {
        const widen = el('button', 'button subtle small-button', language === 'zh' ? '改为搜索全部书签' : 'Search every bookmark');
        widen.type = 'button';
        widen.addEventListener('click', () => { searchScopeOverride = false; displayLimit = 50; renderLibrary(); });
        actions.append(widen);
      }
      container.append(actions);
      return;
    }
    const lookingAtEverything = !scopeId || scopeId === 'all';
    const wholeLibraryEmpty = !query && !recentOnly && lookingAtEverything && allBookmarks.length === 0;
    const onlyEmptyFolders = !query && !recentOnly && !wholeLibraryEmpty && scopedFolders.length > 1;
    const trulyEmpty = !query && !recentOnly && !wholeLibraryEmpty && !onlyEmptyFolders && scopedBookmarks.length === 0 && scopedFolders.length <= 1;
    const message = recentOnly ? t('libraryEmptyRecent')
      : wholeLibraryEmpty ? t('libraryEmptyAll')
      : onlyEmptyFolders ? t('libraryEmptyNested')
      : trulyEmpty ? t('libraryEmptyBare')
      : t('libraryEmptyFolder');
    const node = empty(container, message);
    if (wholeLibraryEmpty) appendEmptyLibraryGuide(container);
    const actions = el('div', 'button-row');
    if (wholeLibraryEmpty) {
      const refreshButton = el('button', 'button subtle small-button', language === 'zh' ? '刷新' : 'Refresh');
      refreshButton.type = 'button';
      refreshButton.addEventListener('click', () => { refresh().catch(() => toast(t('permissionMissing'))); });
      const importButton = el('button', 'button subtle small-button', language === 'zh' ? '导入书签' : 'Import bookmarks');
      importButton.type = 'button';
      importButton.addEventListener('click', () => { showView('settings'); queueMicrotask(() => $('#import-bookmarks')?.focus()); });
      actions.append(refreshButton, importButton);
    }
    if (trulyEmpty || onlyEmptyFolders) {
      const organizeButton = el('button', 'button subtle small-button', language === 'zh' ? '看空目录' : 'Show empty folders');
      organizeButton.type = 'button';
      organizeButton.addEventListener('click', () => { showView('organize'); queueMicrotask(() => document.querySelector('#empty-folder-list button, #empty-folder-list .empty')?.focus?.() || document.querySelector('[data-view="organize"]')?.focus()); });
      const backButton = el('button', 'button subtle small-button', language === 'zh' ? '回到全部书签' : 'Back to all bookmarks');
      backButton.type = 'button';
      backButton.addEventListener('click', async () => { $('#scope-select').value = 'all'; delete $('#scope-select').dataset.pendingScope; chrome.storage.local.set({ libraryScope: 'all' }).catch(() => {}); await updateScope(); });
      actions.append(organizeButton, backButton);
    }
    if (recentOnly) {
      const clearRecent = el('button', 'button subtle small-button', language === 'zh' ? '取消授权后新添加' : 'Clear added since access');
      clearRecent.type = 'button';
      clearRecent.addEventListener('click', () => { $('#new-only').checked = false; chrome.storage.local.set({ newOnly: false }); displayLimit = 50; renderLibrary(); });
      actions.append(clearRecent);
    }
    if (actions.childElementCount) container.append(actions);
    const staying = new Set((searchAll ? allBookmarks : scopedBookmarks).map(item => item.id));
    holdLibraryDrafts(drafts.filter(draft => staying.has(draft.id)));
    noteDroppedLibraryDrafts(drafts.filter(draft => !staying.has(draft.id)));
    return node;
  }
  container.replaceChildren();
  if (query && list.length) appendSearchResultTools(container, list, pageRows);
  if (list.length) {
    const tools = el('div', 'button-row');
    const listedIds = () => libraryWindowList.map(item => item.id);
    const hiddenLeft = () => query ? 0 : Math.max(0, list.length - libraryWindowList.length);
    const selectPage = el('button', 'button subtle small-button', t('librarySelectPage'));
    selectPage.type = 'button';
    selectPage.id = 'library-select-page';
    selectPage.addEventListener('click', () => setLibraryPageSelection(listedIds(), libraryWindowList.length, hiddenLeft()));
    const clearPage = el('button', 'button subtle small-button', t('libraryUnselectPage'));
    clearPage.type = 'button';
    clearPage.id = 'library-unselect-page';
    clearPage.addEventListener('click', () => setLibraryPageSelection([], libraryWindowList.length, hiddenLeft()));
    const invertPage = el('button', 'button subtle small-button', t('libraryInvertPage'));
    invertPage.type = 'button';
    invertPage.id = 'library-invert-page';
    invertPage.addEventListener('click', () => {
      const next = listedIds().filter(id => !libraryPageSelection.has(id));
      setLibraryPageSelection(next, libraryWindowList.length, hiddenLeft());
    });
    const chosen = el('span', 'small');
    chosen.id = 'library-selection';
    const moveSelected = el('button', 'button subtle small-button', t('libraryMoveSelected'));
    moveSelected.type = 'button';
    moveSelected.id = 'library-move-selected';
    moveSelected.addEventListener('click', () => {
      const picked = allBookmarks.filter(bookmark => libraryPageSelection.has(bookmark.id));
      moveSearchResults(picked, moveSelected);
    });
    tools.append(selectPage, clearPage, invertPage, moveSelected, chosen);
    tools.dataset.libraryTools = 'page';
    container.append(tools);
  }
  if (matchedFolders.length) {
    container.append(el('div', 'list-label', t('libraryGroupFolders')));
    for (const folder of matchedFolders.slice(0, folderLimit)) {
      const row = el('div', 'bookmark-row'); row.append(el('div', 'bookmark-icon', '▤')); const main = el('div', 'bookmark-main');
      main.append(el('div', 'bookmark-title', folder.title || folder.path), el('div', 'bookmark-path', folder.path));
      markProtection(main, folder);
      const folderWhy = [`${t('libraryMatchIn')} ${t('libraryMatchFolder')}`];
      const twinFolders = matchedFolders.filter(item => item.id !== folder.id && item.parentId === folder.parentId && (item.title || '') === (folder.title || ''));
      if (twinFolders.length) folderWhy.push(language === 'zh'
        ? `同名目录并排。这一行是「${folder.path}」。`
        : `Same folder name, side by side. This row is “${folder.path}”.`);
      main.append(el('div', 'bookmark-why', folderWhy.join(language === 'zh' ? ' · ' : ' · ')));
      row.append(main);
      const actions = el('div', 'bookmark-actions');
      const button = el('button', 'button subtle small-button', language === 'zh' ? '打开目录' : 'Open folder');
      button.addEventListener('click', async () => { searchScopeOverride = false; $('#search-input').value = ''; $('#scope-select').value = folder.id; $('#scope-select').dataset.pendingScope = storedLibraryScope(folder.id); chrome.storage.local.set({ libraryScope: storedLibraryScope(folder.id) }).catch(() => {}); await updateScope(); });
      const rename = el('button', 'button subtle small-button', language === 'zh' ? '重命名' : 'Rename');
      rename.type = 'button';
      rename.addEventListener('click', () => renameLibraryFolder(folder, rename));
      if (folderRenameDrafts.has(folder.id)) {
        const kept = el('input');
        kept.type = 'text';
        kept.maxLength = 80;
        kept.value = folderRenameDrafts.get(folder.id);
        kept.dataset.folderRename = folder.id;
        kept.setAttribute('aria-label', language === 'zh' ? '目录新名字' : 'New folder name');
        kept.addEventListener('input', () => folderRenameDrafts.set(folder.id, kept.value));
        rename.before(kept);
      }
      const remove = el('button', 'button subtle small-button', language === 'zh' ? '删除目录' : 'Delete folder');
      remove.type = 'button';
      remove.addEventListener('click', () => deleteLibraryFolder(folder, remove));
      actions.append(button, rename, remove);
      row.append(actions); container.append(row);
    }
    if (matchedFolders.length > folderLimit) { const button = el('button', 'load-more', `${language === 'zh' ? '显示更多目录' : 'Show more folders'} (${folderLimit} / ${matchedFolders.length})`); button.addEventListener('click', () => { folderLimit += 50; renderLibrary(); }); container.append(button); }
  }
  libraryExactResults = exactResults;
  libraryDuplicateFacts = duplicateInSearch;
  libraryWindowList = pageRows;
  container.dataset.libraryTotal = String(list.length);
  const stillSaved = new Set(allBookmarks.map(item => item.id));
  for (const id of [...libraryPageSelection]) if (!stillSaved.has(id)) libraryPageSelection.delete(id);
  libraryWindowStart = 0;
  libraryWindowHoldTop = null;
  delete container.dataset.rowHeight;
  delete container.dataset.windowed;
  delete container.dataset.windowHold;
  const scroller = document.scrollingElement || document.documentElement;
  if (scroller.scrollTop > 0) scroller.scrollTop = 0;
  if (pageRows.length) container.append(el('div', 'list-label', query ? t('libraryGroupBookmarks') : librarySortLabel()));
  for (const bookmark of pageRows) appendLibraryBookmark(bookmark, container, query);
  paintLibraryPageSelection(pageRows.length, query ? 0 : Math.max(0, list.length - pageRows.length));

  if (list.length > displayLimit) { const remaining = list.length - displayLimit; const button = el('button', 'load-more', `${t('loadMore')} · ${t('libraryRemaining', { remaining })} (${displayLimit} / ${list.length})`); button.addEventListener('click', () => { const listNode = $('#library-list'); if (listNode) listNode.dataset.windowHold = '1'; displayLimit += 50; renderLibrary(); libraryWindowHoldTop = (document.scrollingElement || document.documentElement).scrollTop; }); container.append(button); }
  highlightLibrarySelection();
  const visible = new Set((container.dataset.windowed === '1' ? pageRows.slice(libraryWindowStart, libraryWindowStart + LIBRARY_WINDOW) : pageRows).map(item => item.id));
  const poolIds = new Set(list.map(item => item.id));
  const detached = drafts.filter(draft => draft.connected !== true);
  const rebuilt = drafts.filter(draft => draft.connected !== false && visible.has(draft.id));
  holdLibraryDrafts([...detached.filter(draft => poolIds.has(draft.id)), ...rebuilt]);
  const stillOpen = detached.filter(draft => visible.has(draft.id));
  const held = takeHeldLibraryDrafts(visible);
  const returning = held.filter(draft => !stillOpen.some(open => open.kind === draft.kind && open.id === draft.id));
  restoreEditorDrafts([...stillOpen, ...returning]);
  const gone = [...detached, ...drafts.filter(draft => draft.connected !== false)].filter(draft => !poolIds.has(draft.id));
  noteDroppedLibraryDrafts(gone.length ? gone : libraryDraftsHeld.filter(draft => !poolIds.has(draft.id)));
}
function librarySelectedRows(allRows, listedRows) {
  const all = Array.isArray(allRows) ? allRows : [];
  const listed = Array.isArray(listedRows) ? listedRows : all;
  const picked = all.filter(bookmark => libraryPageSelection.has(bookmark.id));
  return picked.length ? picked : listed;
}
function appendSearchResultTools(container, allRows, listedRows) {
  const tools = el('div', 'list-actions');
  tools.dataset.searchTools = '1';
  const moveShown = el('button', 'button subtle small-button', t('searchMoveShown'));
  moveShown.type = 'button';
  moveShown.id = 'search-move-listed';
  moveShown.addEventListener('click', () => moveSearchResults(librarySelectedRows(allRows, listedRows), moveShown));
  const newFolder = el('input');
  newFolder.type = 'text';
  newFolder.id = 'search-new-folder';
  newFolder.maxLength = 80;
  newFolder.setAttribute('aria-label', t('searchMoveNewFolder'));
  newFolder.placeholder = t('searchMoveNewFolder');
  const makeFolder = el('button', 'button subtle small-button', t('searchMoveNewFolder'));
  makeFolder.type = 'button';
  makeFolder.id = 'search-make-folder';
  makeFolder.addEventListener('click', () => moveSearchResults(librarySelectedRows(allRows, listedRows), makeFolder, { createName: newFolder.value }));
  const deleteShown = el('button', 'button subtle small-button', t('searchDeleteShown'));
  deleteShown.type = 'button';
  deleteShown.id = 'search-delete-listed';
  deleteShown.addEventListener('click', () => removeSearchResults(librarySelectedRows(allRows, listedRows), deleteShown));
  const tagField = el('input');
  tagField.type = 'text';
  tagField.id = 'search-shared-tag';
  tagField.maxLength = 40;
  tagField.setAttribute('aria-label', t('searchTagLabel'));
  tagField.placeholder = t('searchTagLabel');
  const tagShown = el('button', 'button subtle small-button', t('searchTagShown'));
  tagShown.type = 'button';
  tagShown.id = 'search-tag-listed';
  tagShown.addEventListener('click', () => tagSearchResults(librarySelectedRows(allRows, listedRows), tagShown, tagField.value));
  tools.append(moveShown, newFolder, makeFolder, deleteShown, tagField, tagShown);
  const cap = el('p', 'small search-delete-cap', t('searchDeleteCap', { max: HEALTH_DELETE_LIMIT }));
  tools.append(cap);
  container.append(tools);
}
function suggestions() {
  const protectedIds = ruleSet([...scopedBookmarks, ...allFolders], 'protect');
  const result = scopedBookmarks.map(bookmark => {
    if (bookmark.managed || protectedIds.has(bookmark.id)) return null;
    if (emptyFolderActions['bookmark:'+bookmark.id]) return null;
    const extra = metadata[bookmark.id];
    const namedId = typeof extra?.suggestedFolderId === 'string' ? extra.suggestedFolderId : '';
    const namedFolder = namedId ? folderIndex.folderMap.get(namedId) : null;
    const rawRule = recommendFolder(bookmark,allBookmarks,allFolders,folderIndex);
    const rule = rawRule && !protectedIds.has(rawRule.folder.id) ? rawRule : null;
    let notice = '';
    let blocked = '';
    if (namedId && !namedFolder) {
      notice = t('suggestionFolderGone');
      blocked = 'invalid-destination';
    } else if (namedFolder && protectedIds.has(namedFolder.id)) {
      notice = t('suggestionFolderProtected');
      blocked = 'protected';
    } else if (namedFolder && namedFolder.id === bookmark.parentId) {
      notice = t('suggestionAlreadyThere');
      blocked = 'already-there';
    }
    const aiFolder = namedFolder && namedFolder.id !== bookmark.parentId && !protectedIds.has(namedFolder.id) ? namedFolder : null;
    if (blocked) return { bookmark, folder: null, reason: notice, notice, blocked };
    if (aiFolder) return { bookmark, folder: aiFolder, reason:t('aiSuggested'), notice: '' };
    if (rule) return { bookmark, folder:rule.folder, reason:`${rule.count} ${t('sameDomain')}`, notice };
    return null;
  }).filter(Boolean);
  return result.sort((a,b) => Number(Boolean(b.notice)) - Number(Boolean(a.notice)) || Number(newBookmarkSet.has(b.bookmark.id)) - Number(newBookmarkSet.has(a.bookmark.id)));
}

function clearRecountFacts() {
  const groups = findDuplicateGroups(scopedBookmarks);
  const inbox = analysisInboxFacts([]);
  return {
    groups: groups.exact.length + groups.possible.length,
    suggestions: suggestions().length,
    held: scopedBookmarks.filter(item => !item.managed && hasRule(item, 'protect')).length,
    inbox: inbox.listed,
    fresh: inbox.fresh,
    analysis: storedAnalysisJob(analysisJobLive) || storedAnalysisJob(lastAnalysisJob) ? 1 : 0,
  };
}
function clearRecountLine() {
  const facts = clearRecountFacts();
  const heldZh = facts.held === 0
    ? '这个范围里没有不能移动或删除的书签。'
    : (facts.held === 1 ? '受保护的那一条还是不能移动或删除。' : `受保护的 ${facts.held} 条还是不能移动或删除。`);
  const heldEn = facts.held === 0
    ? 'This scope has no bookmark that cannot be moved or removed.'
    : (facts.held === 1 ? 'The protected one still cannot be moved or removed.' : `The ${facts.held} protected ones still cannot be moved or removed.`);
  return language === 'zh'
    ? `保护规则还在。按当前范围重数后，重复组是 ${facts.groups} 组，目录建议是 ${facts.suggestions} 条，待处理是 ${facts.inbox} 条，其中新书签 ${facts.fresh} 条，分析任务是 ${facts.analysis} 个。${heldZh}`
    : `Protection rules stay. Recounted for this scope: ${facts.groups === 1 ? '1 duplicate group' : facts.groups + ' duplicate groups'}, ${facts.suggestions === 1 ? '1 folder suggestion' : facts.suggestions + ' folder suggestions'}, ${facts.inbox === 1 ? '1 review item' : facts.inbox + ' review items'} including ${facts.fresh === 1 ? '1 new bookmark' : facts.fresh + ' new bookmarks'}, and ${facts.analysis === 1 ? '1 analysis job' : facts.analysis + ' analysis jobs'}. ${heldEn}`;
}
function emptyFoldersInScope(scopeId) {
  const looking = scopeId || 'all';
  const scope = !looking || looking === 'all' ? null : folderMap.get(looking);
  return findEmptyFolders(bookmarkTree).filter(folder => {
    if (emptyFolderActions[folder.id]) return false;
    if (!scope) return true;
    return folder.id === scope.id || folder.path === scope.path || folder.path.startsWith(scope.path + ' / ');
  });
}
function emptyFolderSuggestions() {
  return emptyFoldersInScope($('#scope-select').value);
}
async function recordEmptyFolderActions(ids, action, returnFocus) {
  const unique = [...new Set(ids)].filter(Boolean);
  if (!unique.length) return;
  const next = await rememberEmptyFolderActions(current => {
    const stored = { ...current };
    const at = Date.now();
    for (const id of unique) stored[id] = { action, at };
    return stored;
  });
  emptyFolderActions = next;
  toast(unique.length === 1 ? t('emptyFolderConfirmed') : t('emptyFolderBatchConfirmed', { count: language === 'zh' ? unique.length : englishCount(unique.length, 'empty folder') }));
  render();
  const landed = returnFocus && returnFocus.isConnected ? returnFocus : document.querySelector('[data-view="organize"]');
  landed?.focus();
}
async function recordEmptyFolderAction(id, action, returnFocus) {
  await recordEmptyFolderActions([id], action, returnFocus);
}
function renderEmptyFolders(container) {
  const list = emptyFolderSuggestions();
  if (!list.length) {
    container.append(el('div','empty',t('emptyFolderNone')));
    appendEmptyLibraryGuide(container);
    return;
  }
  const actions = el('div', 'button-row');
  const hideShown = el('button', 'button subtle small-button', t('emptyHideShown'));
  hideShown.type = 'button';
  hideShown.addEventListener('click', () => recordEmptyFolderActions(list.slice(0, emptyFolderLimit).map(folder => folder.id), 'ignored'));
  actions.append(hideShown);
  container.append(actions);
  const shown = list.slice(0, emptyFolderLimit);
  for (const folder of shown) {
    const row = el('div','bookmark-row');
    row.dataset.folderId = folder.id;
    row.append(el('div','bookmark-icon','▤'));
    const main = el('div','bookmark-main');
    const twins = list.filter(item => item.id !== folder.id && item.parentId === folder.parentId && (item.title || '') === (folder.title || ''));
    const beside = twins.length
      ? (language === 'zh'
        ? `这个名字旁边还有 ${twins.length} 个空目录。删掉的是这一行。`
        : `${twins.length === 1 ? 'One empty folder' : englishCount(twins.length, 'empty folder')} with this name ${twins.length === 1 ? 'sits' : 'sit'} beside this row. Delete removes this row.`)
      : '';
    main.append(el('div','bookmark-title',folder.title || folder.path), el('div','bookmark-path',folder.path), el('div','bookmark-description', beside ? `${t('emptyFolderReason')} ${beside}` : t('emptyFolderReason')));
    markProtection(main, folder);
    row.append(main);
    const actions = el('div','bookmark-actions');
    const dismissButton = el('button','button primary small-button',t('emptyDismiss'));
    dismissButton.addEventListener('click', () => recordEmptyFolderAction(folder.id, 'ignored', dismissButton.closest('.bookmark-row')?.nextElementSibling?.querySelector('.bookmark-actions button')));
    const keepButton = el('button','button subtle small-button',t('emptyFolderIgnore'));
    keepButton.addEventListener('click', () => recordEmptyFolderAction(folder.id, 'confirmed', keepButton.closest('.bookmark-row')?.nextElementSibling?.querySelector('.bookmark-actions button')));
    const deleteButton = el('button','button subtle small-button',t('emptyFolderDelete'));
    deleteButton.type = 'button';
    deleteButton.addEventListener('click', () => deleteEmptyFolder(folder, deleteButton));
    actions.append(dismissButton, keepButton, deleteButton);
    row.append(actions);
    container.append(row);
  }
  if (list.length > shown.length) {
    const remaining = list.length - shown.length;
    container.append(el('div', 'small', t('emptyFoldersLeft', { remaining: language === 'zh' ? remaining : englishCount(remaining, 'empty folder') })));
    const button = el('button', 'load-more', `${t('loadMore')} · ${t('libraryRemaining', { remaining })} (${shown.length} / ${list.length})`);
    button.addEventListener('click', () => { emptyFolderLimit += 50; renderOrganize(); });
    container.append(button);
  }
}

async function rememberEmptyFolderActions(change) {
  const run = emptyFolderWrite.then(async () => {
    const current = emptyFolderActions;
    const next = change(current);
    await chrome.storage.local.set({ emptyFolderActions: next });
    emptyFolderActions = next;
    return next;
  });
  emptyFolderWrite = run.then(() => {}, () => {});
  return run;
}
async function skipShownSuggestions(button) {
  const ids = [...document.querySelectorAll('#organize-list input[type="checkbox"]')]
    .map(box => box.closest('[data-bookmark-id]')?.dataset.bookmarkId)
    .filter(Boolean);
  if (!ids.length) return toast(language === 'zh' ? '这里没有可以忽略的建议。' : 'No suggestions listed here to skip.');
  let next;
  try {
    next = await rememberEmptyFolderActions(current => {
      const stored = { ...current };
      const at = Date.now();
      for (const id of ids) stored['bookmark:' + id] = { action: 'skipped', at };
      return stored;
    });
  } catch (error) {
    return toast(storageFailureText(error));
  }
  emptyFolderActions = next;
  for (const id of ids) batchSelection.delete(id);
  acceptedSuggestionNote = null;
  suggestionJourney = {
    kind: 'skipped',
    acted: ids.length,
    ids: [...ids],
    scopeId: $('#scope-select')?.value || 'all',
    scope: libraryScopePath(),
  };
  toast([suggestionJourneyCopy(), batchTagKeepCopy({ ...suggestionTagFacts(ids), skipped: true })].filter(Boolean).join(' '), { key: 'batchSkipShownDone' });
  render();
  button?.focus();
}
async function skipSuggestion(id) {
  const rows = [...document.querySelectorAll('#organize-list .bookmark-row, #inbox-list .bookmark-row')];
  const current = rows.find(row => row.dataset.bookmarkId === id);
  const nextId = current?.nextElementSibling?.dataset?.bookmarkId || '';
  try {
    const next = await rememberEmptyFolderActions(currentActions => ({ ...currentActions, ['bookmark:'+id]: { action: 'skipped', at: Date.now() } }));
    emptyFolderActions = next;
    batchSelection.delete(id);
    acceptedSuggestionNote = {
      id,
      kind: 'ignored',
      templateId: activeReviewTemplateId,
      scopeId: $('#scope-select')?.value || 'all',
    };
    suggestionJourney = {
      kind: 'skipped',
      acted: 1,
      scopeId: $('#scope-select')?.value || 'all',
      scope: libraryScopePath(),
    };
    const meta = suggestionMetaLine(metadata[id], { moved: false, ignored: true });
    render();
    toast([suggestionJourneyCopy(), meta, ignoredSuggestionCopy()].filter(Boolean).join(' '), { key: 'batchSkipShownDone' });
    const row = nextId ? document.querySelector(`#organize-list [data-bookmark-id="${CSS.escape(nextId)}"], #inbox-list [data-bookmark-id="${CSS.escape(nextId)}"]`) : null;
    const landed = row?.querySelector('.bookmark-actions > button') || document.querySelector('[data-view="organize"]');
    landed?.focus();
  } catch (error) {
    toast(storageFailureText(error));
  }
}
function englishCount(count, singular, plural = `${singular}s`) {
  const number = Number(count) || 0;
  return `${number} ${number === 1 ? singular : plural}`;
}
function countPhrase(count, singular, plural = `${singular}s`) {
  const number = Number(count) || 0;
  if (language === 'zh') return `${number} 条`;
  return englishCount(number, singular, plural);
}
function batchProtectedLeft() {
  const started = suggestionJourney?.scopeId;
  const looking = $('#scope-select')?.value || 'all';
  const books = started && started !== looking ? scopeFromLoadedTree(started).bookmarks : scopedBookmarks;
  return books.filter(item => !item.managed && hasRule(item, 'protect')).length;
}
function batchProtectedSkipped() {
  return (batchMoveResult?.lines || []).filter(line => line.reason === 'protected').length;
}
function blockedSuggestionCount(ids) {
  const selected = ids instanceof Set ? ids : new Set(ids || []);
  return suggestions().filter(item => item.blocked === 'protected' && selected.has(item.bookmark.id)).length;
}
function suggestionBlockedLine(blocked, kind) {
  const count = Number(blocked) || 0;
  if (language === 'zh') {
    if (!count) return '选中的里面没有建议目录不能移动或删除的。';
    return kind === 'cancel'
      ? `选中的里面有 ${count} 条，建议的目录不能移动或删除，也还留着。`
      : `选中的里面有 ${count} 条，建议的目录不能移动或删除，接受不会把它们移进去。`;
  }
  if (!count) return 'None of the selected suggestions has a folder that cannot be moved or removed.';
  if (count === 1) return kind === 'cancel'
    ? '1 selected suggestion has a folder that cannot be moved or removed, and it stayed selected too.'
    : '1 selected suggestion has a folder that cannot be moved or removed, so accepting does not move it there.';
  return kind === 'cancel'
    ? `${count} selected suggestions have a folder that cannot be moved or removed, and they stayed selected too.`
    : `${count} selected suggestions have a folder that cannot be moved or removed, so accepting does not move them there.`;
}
function batchAcceptArgs(facts, kind = 'move') {
  const left = Number(facts?.left) || 0;
  const blocked = Number(facts?.blocked) || 0;
  return {
    left: language === 'zh' ? left : englishCount(left, 'bookmark'),
    blocked,
    blockedLine: suggestionBlockedLine(blocked, kind),
  };
}
function suggestionSelectionCopy(total, listed) {
  const matched = Number.isInteger(total) ? total : 0;
  const visible = Number.isInteger(listed) ? listed : matched;
  const selected = batchSelection.size;
  const pageSelected = [...document.querySelectorAll('#organize-list input[type="checkbox"]')].filter(box => box.checked).length;
  const key = pageSelected === Math.min(selected, visible) ? 'suggestionSelection' : 'suggestionSelectionPage';
  return t(key, { selected, total: matched, listed: visible, pageSelected });
}
function updateSuggestionSelectionCount(total, listed) {
  const node = $('#suggestion-selection');
  if (!node) return;
  node.textContent = suggestionSelectionCopy(total, listed);
}
function batchSkipReason(detail) {
  if (detail.status === 'not-started') return t('batchReasonStopped');
  if (detail.status === 'uncertain') return t('batchReasonUncertain');
  if (detail.reason === 'source-changed' || detail.reason === 'source-index-changed') return t('batchReasonSourceChanged');
  if (detail.reason === 'same-folder') return t('batchReasonSameFolder');
  if (detail.reason === 'folder-path-changed') return t('batchReasonFolderRenamed');
  if (detail.reason === 'invalid-destination') return t('batchReasonFolderMissing');
  if (detail.reason === 'protected') return t('batchReasonProtected');
  if (detail.reason === 'managed') return t('batchReasonManaged');
  if (detail.reason === 'cancelled-before-move') return t('batchReasonCancelled');
  return t('batchReasonSkipped');
}
function bookmarkTitleFor(id) {
  return allBookmarks.find(item => item.id === id)?.title || '';
}
function linkResultSnapshot(id) {
  const check = checks[id];
  if (!readableCheck(check)) return null;
  return { id, title: bookmarkTitleFor(id), kind: check.kind || check.status || '' };
}
function rememberBatchResult(result, moves, leftSelected = 0) {
  const appliedIds = result.details.filter(item => item.status === 'applied').map(detail => detail.bookmarkId).filter(Boolean);
  const placedMoves = batchMoveResult?.placements || [];
  const left = Number.isInteger(result.leftSelected) ? result.leftSelected : leftSelected;
  const skippedIds = result.details.filter(item => item.status !== 'applied').map(detail => detail.bookmarkId).filter(Boolean);
  batchMoveResult = {
    applied: result.applied,
    skipped: result.skipped,
    uncertain: result.uncertain,
    stopped: result.details.filter(item => item.status === 'not-started').length,
    appliedIds,
    leftSelected: left,
    journalIds: result.details.filter(item => item.status === 'applied' && item.journalId).map(item => item.journalId),
    lines: result.details.filter(item => item.status !== 'applied').map(detail => ({ title: moves[detail.index]?.title || moves.find(move => move.bookmarkId === detail.bookmarkId)?.title || bookmarkTitleFor(detail.bookmarkId), status: detail.status, reason: detail.reason || '' })),
    followed: appliedIds.map(linkResultSnapshot).filter(Boolean),
    stayed: skippedIds.map(linkResultSnapshot).filter(Boolean),
    placements: [
      ...placedMoves.filter(item => !appliedIds.includes(item.bookmarkId)),
      ...(moves || []).filter(move => appliedIds.includes(move.bookmarkId)).map(move => ({ bookmarkId: move.bookmarkId, fromId: move.fromId, toId: move.toId })),
    ],
  };
}
function showBatchResult() {
  const node = view === 'inbox' ? $('#inbox-result') : $('#organize-result');
  if (!node || !batchMoveResult) return;
  if (batchMoveResult.placements) batchMoveResult.duplicateFacts = batchDuplicateFacts(batchMoveResult.placements);
  const summary = batchMoveResult.uncertain
    ? t('batchMoveResult', { moved: batchMoveResult.applied, skipped: batchMoveResult.skipped, stopped: batchMoveResult.stopped })
    : t('batchMoveDone', { moved: batchMoveResult.applied, skipped: batchMoveResult.skipped });
  node.hidden = false;
  node.replaceChildren(el('strong','', summary));
  for (const line of batchMoveResult.lines) node.append(el('p','', `${line.title}: ${batchSkipReason(line)}`));
  const sameKind = item => readableCheck(checks[item.id]) && (checks[item.id].kind || checks[item.id].status || '') === item.kind;
  const followed = (batchMoveResult.followed || []).filter(sameKind);
  const stayed = (batchMoveResult.stayed || []).filter(sameKind);
  const peerIndex = followed.length ? null : duplicatePeerIndex(allBookmarks);
  const movedWithResult = followed.length
    ? followed
    : (batchMoveResult.appliedIds || []).filter(id => readableCheck(checks[id]) || duplicatePeer(id, peerIndex)).map(id => ({ id }));
  if (movedWithResult.length) node.append(el('p','small pending-after-move', t('pendingAfterMove', { count: movedWithResult.length })));
  if (stayed.length) node.append(el('p','small link-result-unchanged', t('linkResultUnchanged')));
  const duplicateLine = el('p', 'small batch-duplicate-move', batchDuplicateMoveCopy(batchMoveResult.duplicateFacts));
  duplicateLine.dataset.batchDuplicate = '1';
  node.append(duplicateLine);
  if (batchMoveResult.placements) batchMoveResult.suggestionFacts = batchSuggestionFacts(batchMoveResult.placements);
  const suggestionLine = el('p', 'small batch-suggestion-recount', suggestionJourney ? suggestionJourneyCopy() : batchSuggestionCopy(batchMoveResult.suggestionFacts));
  suggestionLine.dataset.batchSuggestion = '1';
  node.append(suggestionLine);
  const keptIds = batchMoveResult.undone
    ? (batchMoveResult.placements || []).map(item => item.bookmarkId)
    : (batchMoveResult.appliedIds || []);
  const tagLine = el('p', 'small batch-tag-keep', batchTagKeepCopy(suggestionTagFacts(keptIds)));
  tagLine.dataset.batchTagKeep = '1';
  node.append(tagLine);
  const storedLeft = batchMoveResult.leftSelected;
  const leftover = Number.isInteger(storedLeft)
    ? storedLeft
    : [...batchSelection].filter(id => !(batchMoveResult.appliedIds || []).includes(id)).length;
  if (leftover > 0) node.append(el('p','small batch-still-selected', t('batchMoveStillSelected', { count: leftover })));
  const undoable = (batchMoveResult.journalIds || []).filter(id => history.some(entry => entry?.id === id && !entry.undone && activitySettled(entry)));
  const restored = batchMoveResult.restored || [];
  if (batchMoveResult.undone) {
    const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
    const undoSummary = t('batchUndoDone', {
      moved: phrase(batchMoveResult.applied),
      done: phrase(batchMoveResult.undoDone || 0),
      left: phrase(batchMoveResult.undoLeft || 0),
      protected: phrase(batchProtectedSkipped()),
    });
    node.append(el('p','small batch-undo-recount', [undoSummary, batchDuplicateMoveCopy(batchMoveResult.duplicateFacts)].filter(Boolean).join(' ')));
  }
  if (batchMoveResult.undone && restored.length) node.append(el('p','small link-result-restored', t('linkResultRestored')));
  if (undoable.length && !batchMoveResult.uncertain) {
    const button = el('button','button subtle small-button', t('batchUndoButton', { count: undoable.length }));
    button.type = 'button';
    button.addEventListener('click', () => undoBatchMoves(button));
    node.append(button);
  }
}
function readableCheck(check) {
  return Boolean(check) && typeof check === 'object' && typeof (check.kind || check.status) === 'string';
}
function duplicatePeer(id, index = duplicatePeerIndex(allBookmarks)) {
  return Boolean(index.get(id));
}
function duplicateGroupCountFor(bookmarks) {
  const groups = findDuplicateGroups(bookmarks);
  return groups.exact.length + groups.possible.length;
}
function scopeIdsFor(folderId) {
  if (!folderId || folderId === 'all' || !folderMap.has(folderId)) return null;
  const folderIds = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of allFolders) {
      if (folderIds.has(folder.id) || !folderIds.has(folder.parentId)) continue;
      folderIds.add(folder.id);
      grew = true;
    }
  }
  return folderIds;
}
function bookmarksPlaced(placements) {
  const placed = new Map((placements || []).filter(item => item?.id && item.parentId).map(item => [item.id, item.parentId]));
  if (!placed.size) return allBookmarks;
  return allBookmarks.map(item => placed.has(item.id) ? { ...item, parentId: placed.get(item.id) } : item);
}
function booksInScope(folderId, placements) {
  const books = bookmarksPlaced(placements);
  const folderIds = scopeIdsFor(folderId);
  return folderIds ? books.filter(item => folderIds.has(item.parentId)) : books;
}
function duplicatePeerIndex(books) {
  const found = findDuplicateGroups(books);
  const groups = [...found.exact, ...found.possible];
  const membership = new Map();
  groups.forEach((group, index) => {
    for (const item of group) {
      const indexes = membership.get(item.id);
      if (indexes) indexes.push(index);
      else membership.set(item.id, [index]);
    }
  });
  const peers = new Map();
  for (const [id, indexes] of membership) {
    peers.set(id, indexes
      .flatMap(index => groups[index].map(item => item.id))
      .filter(peer => peer !== id)
      .sort()
      .join('|'));
  }
  return peers;
}
function duplicatePeers(books, id, index = duplicatePeerIndex(books)) {
  return index.get(id) || '';
}
function scopeHolds(folderId, parentId) {
  const folderIds = scopeIdsFor(folderId);
  return !folderIds || folderIds.has(parentId);
}
function batchDuplicateFacts(moves) {
  const looking = $('#scope-select')?.value || 'all';
  const applied = (moves || []).filter(move => move?.bookmarkId && move.fromId && move.toId && move.fromId !== move.toId);
  const previousParent = move => (batchMoveResult?.undone ? move.toId : move.fromId);
  const currentParent = move => {
    const live = allBookmarks.find(item => item.id === move.bookmarkId);
    if (live?.parentId) return live.parentId;
    return batchMoveResult?.undone ? move.fromId : move.toId;
  };
  const beforeBooks = booksInScope(looking, applied.map(move => ({ id: move.bookmarkId, parentId: previousParent(move) })));
  const afterBooks = booksInScope(looking);
  const beforePeers = duplicatePeerIndex(beforeBooks);
  const afterPeers = duplicatePeerIndex(afterBooks);
  let entered = 0;
  let left = 0;
  let split = 0;
  for (const move of applied) {
    const wasHere = scopeHolds(looking, previousParent(move));
    const nowHere = scopeHolds(looking, currentParent(move));
    const oldPeers = duplicatePeers(beforeBooks, move.bookmarkId, beforePeers);
    const newPeers = duplicatePeers(afterBooks, move.bookmarkId, afterPeers);
    if (wasHere === nowHere) {
      if (!oldPeers && newPeers) entered += 1;
      else if (oldPeers && !newPeers) left += 1;
      else if (oldPeers && newPeers && oldPeers !== newPeers) split += 1;
    } else if (nowHere && newPeers) entered += 1;
    else if (wasHere && oldPeers) left += 1;
  }
  const before = duplicateGroupCountFor(beforeBooks);
  const after = duplicateGroupCountFor(afterBooks);
  return { moved: applied.length, before, after, entered, left, split, scope: libraryScopeName() };
}
function batchSuggestionFacts(moves) {
  const looking = $('#scope-select')?.value || 'all';
  const applied = (moves || []).filter(move => move?.bookmarkId && move.fromId && move.toId && move.fromId !== move.toId);
  const now = suggestions();
  const listed = new Set(now.map(item => item.bookmark.id));
  const blocked = now.filter(item => item.blocked === 'protected').length;
  const undone = batchMoveResult?.undone === true;
  const returned = applied.filter(move => scopeHolds(looking, undone ? move.fromId : move.toId) && listed.has(move.bookmarkId)).length;
  const stayedAway = applied.filter(move => {
    const home = undone ? move.toId : move.fromId;
    const away = undone ? move.fromId : move.toId;
    return scopeHolds(looking, home) && !scopeHolds(looking, away);
  }).length;
  return { suggestions: now.length, blocked, returned, stayedAway, undone };
}
function suggestionJourneyFacts(kind) {
  const currentScope = $('#scope-select')?.value || 'all';
  const frozen = suggestionJourney?.kind !== 'undone' && suggestionJourney?.scopeId && suggestionJourney.scopeId !== currentScope;
  const looking = frozen ? suggestionJourney.scopeId : currentScope;
  const savedScope = scopedBookmarks;
  const savedFolders = scopedFolders;
  if (frozen) {
    const scoped = scopeFromLoadedTree(looking);
    scopedBookmarks = scoped.bookmarks;
    scopedFolders = scoped.folders;
  }
  let now;
  try { now = suggestions(); }
  finally {
    if (frozen) {
      scopedBookmarks = savedScope;
      scopedFolders = savedFolders;
    }
  }
  const open = new Set(now.map(item => item.bookmark.id));
  const skipped = Object.keys(emptyFolderActions).filter(key => {
    if (!key.startsWith('bookmark:') || emptyFolderActions[key]?.action !== 'skipped') return false;
    const id = key.slice('bookmark:'.length);
    if (open.has(id)) return false;
    const bookmark = allBookmarks.find(item => item.id === id);
    return Boolean(bookmark) && scopeHolds(looking, bookmark.parentId);
  }).length;
  const needsLook = new Set((batchMoveResult?.lines || []).filter(line => line.status === 'uncertain').map(line => line.title));
  return {
    kind,
    suggestions: now.length,
    blocked: now.filter(item => item.blocked === 'protected').length,
    uncertain: (batchMoveResult?.lines || []).filter(line => line.status === 'uncertain').length,
    skipped,
    scope: libraryScopeName(),
  };
}
function suggestionUndoOneCopy(id) {
  if (!id) return '';
  const saved = suggestionJourney;
  const savedBatch = batchMoveResult;
  const held = suggestionUndoHeld?.id === id ? suggestionUndoHeld : null;
  suggestionJourney = { kind: 'accepted', acted: 1, bookmarkId: id, scopeId: held?.scopeId || $('#scope-select')?.value || 'all' };
  batchMoveResult = null;
  const line = suggestionJourneyCopy();
  suggestionJourney = saved;
  batchMoveResult = savedBatch;
  return line;
}
function suggestionJourneyCopy() {
  const note = suggestionJourney || {};
  const kind = note.kind === 'accepted' || note.kind === 'undone' ? note.kind : 'skipped';
  const facts = suggestionJourneyFacts(kind);
  const movedScope = kind !== 'undone' && note.scopeId && note.scopeId !== ($('#scope-select')?.value || 'all');
  if (note.scope && movedScope) facts.scope = note.scope;
  const acted = Number(note.acted) || 0;
  const zh = language === 'zh';
  const phrase = (count, singular) => zh ? `${count} 条` : englishCount(count, singular);
  const blockedLine = facts.blocked
    ? (zh
      ? `其中 ${facts.blocked} 条建议的目录不能移动或删除，接受不会移进去。`
      : `${englishCount(facts.blocked, 'suggestion')} ${facts.blocked === 1 ? 'has' : 'have'} a folder that cannot be moved or removed, so accepting does not move ${facts.blocked === 1 ? 'it' : 'them'} there.`)
    : (zh ? '其中没有建议目录不能移动或删除的。' : 'None of them has a folder that cannot be moved or removed.');
  const uncertain = kind === 'undone' && note.bookmarkId ? 0 : (Number(facts.uncertain) || 0);
  const uncertainLine = uncertain
    ? (zh
      ? `另外 ${uncertain} 条这次没能确认是否已经移动，先去操作记录看，不要把它写成不能移动或删除。`
      : `${englishCount(uncertain, 'suggestion')} still ${uncertain === 1 ? 'needs' : 'need'} a look in the activity log. ${uncertain === 1 ? 'It is' : 'They are'} not a folder that cannot be moved or removed.`)
    : '';
  const started = note.scope && movedScope
    ? (zh
      ? `这次${kind === 'undone' ? '撤销' : kind === 'accepted' ? '接受' : '跳过'}属于开始时的「${note.scope}」，不是现在下拉框里的范围。`
      : `This ${kind === 'undone' ? 'undo' : kind === 'accepted' ? 'accept' : 'skip'} belongs to “${note.scope}”, the folder when it started, not whatever the folder menu shows now.`)
    : '';
  const scopeLine = zh
    ? `当前范围「${facts.scope}」里目录建议现在 ${phrase(facts.suggestions, 'suggestion')}。`
    : `This scope “${facts.scope}” has ${englishCount(facts.suggestions, 'folder suggestion')} now.`;
  const skippedLine = zh
    ? `已跳过的目录建议一共 ${phrase(facts.skipped, 'suggestion')}，跳过的不另算成还能接受的一条。`
    : `${englishCount(facts.skipped, 'skipped folder suggestion')} in all. A skipped one is not counted again as one you can still accept.`;
  const singleUndo = kind === 'undone' && Boolean(note.bookmarkId);
  const movedBefore = singleUndo ? acted : (Number(batchMoveResult?.applied) || acted);
  const leftBehind = singleUndo ? 0 : (Number(batchMoveResult?.undoLeft) || 0);
  const protectedKept = singleUndo ? 0 : batchProtectedSkipped();
  const looking = movedScope ? note.scopeId : ($('#scope-select')?.value || 'all');
  const hereBooks = movedScope ? scopeFromLoadedTree(looking).bookmarks : scopedBookmarks;
  const hereNow = hereBooks.length;
  const seenHere = singleUndo
    ? hereBooks.filter(item => item.id === note.bookmarkId).length
    : hereBooks.filter(item => (batchMoveResult?.placements || []).some(row => row.bookmarkId === item.id && scopeHolds(looking, item.parentId))).length;
  const backHere = Math.min(acted, seenHere);
  const elsewhere = Math.max(0, acted - backHere);
  const singleId = suggestionJourney?.bookmarkId || acceptedSuggestionNote?.id;
  const noteBack = kind === 'accepted' && acted === 1 && singleId && history.some(item => item?.bookmarkId === singleId && item.undone && activitySettled(item) && item.fromPath && item.toPath);
  const batchBack = kind === 'accepted' && acted > 1 && history.filter(item => item?.undone && activitySettled(item) && item.fromPath && item.toPath && (batchMoveResult?.appliedIds || []).includes(item.bookmarkId)).length >= acted;
  const putBack = noteBack || batchBack;
  const lead = kind === 'accepted' && putBack
    ? (zh ? `已撤销。放回了 ${phrase(acted, 'bookmark')}。这次接受过 ${phrase(acted, 'suggestion')}，现在已经放回。` : `Undone. Put ${englishCount(acted, 'bookmark')} back. Accepted ${englishCount(acted, 'suggestion')} this time, and ${acted === 1 ? 'it is' : 'they are'} back now.`)
    : kind === 'accepted'
    ? (zh ? `已移动 ${phrase(acted, 'suggestion')}。这次接受了 ${phrase(acted, 'suggestion')}。` : `Moved ${englishCount(acted, 'suggestion')}. Accepted ${englishCount(acted, 'suggestion')} this time.`)
    : kind === 'undone'
      ? (zh
        ? `已撤销。这一批移动了 ${phrase(movedBefore, 'bookmark')}。放回了 ${phrase(acted, 'bookmark')}。${phrase(leftBehind, 'bookmark')}留在原地。另外 ${phrase(protectedKept, 'bookmark')}不能移动或删除，当时留着，这次撤销也没有移动它们。这次撤销了 ${phrase(acted, 'suggestion')}。当前范围现在 ${hereNow} 条。放回的里面，这个范围能看到 ${backHere} 条${elsewhere ? `，另外 ${elsewhere} 条在别的目录` : ''}。`
        : `Undone. This batch moved ${englishCount(movedBefore, 'bookmark')}. Put ${englishCount(acted, 'bookmark')} back. Left ${englishCount(leftBehind, 'bookmark')} where they are. ${englishCount(protectedKept, 'bookmark')} cannot be moved or removed and stayed. Undid ${englishCount(acted, 'suggestion')} this time. This scope now has ${englishCount(hereNow, 'bookmark')}. ${englishCount(backHere, 'bookmark')} put back ${backHere === 1 ? 'is' : 'are'} in this scope${elsewhere ? `, and ${englishCount(elsewhere, 'bookmark')} ${elsewhere === 1 ? 'is' : 'are'} in another folder` : ''}. `)
      : (zh ? `这次跳过了 ${phrase(acted, 'suggestion')}。` : `Skipped ${englishCount(acted, 'suggestion')} this time. `);
  const held = batchProtectedLeft();
  const heldLine = zh
    ? (held ? `另外 ${held} 条不能移动或删除，本来就不在这份建议里。` : '另外 0 条不能移动或删除，本来就不在这份建议里。')
    : `${englishCount(held, 'bookmark')} cannot be moved or removed and ${held === 1 ? 'was' : 'were'} not in this list.`;
  const tail = kind === 'undone' || putBack
    ? (zh ? '撤销只放回这一次接受的，没有再移动别的。' : 'This undo puts back only what this accept moved. Nothing else was moved.')
    : kind === 'accepted'
      ? (zh ? '接受的已经移走，跳过的留在原地。' : 'Accepted ones were moved. Skipped ones stay where they are.')
      : (zh ? '跳过的留在原地，这次没有移动。' : 'Skipped ones stay where they are. Nothing was moved.');
  const space = zh ? '' : ' ';
  return [lead, started, scopeLine, skippedLine, blockedLine, uncertainLine, heldLine, tail].filter(Boolean).join(space);
}

function batchSuggestionCopy(facts) {
  const counts = facts || { suggestions: suggestions().length, blocked: 0, returned: 0, stayedAway: 0, undone: false };
  const total = Number(counts.suggestions) || 0;
  const blocked = Number(counts.blocked) || 0;
  const returned = Number(counts.returned) || 0;
  const stayedAway = Number(counts.stayedAway) || 0;
  const undone = counts.undone === true;
  if (language === 'zh') {
    const blockedLine = blocked
      ? `其中 ${blocked} 条建议的目录不能移动或删除，接受不会移进去。`
      : '其中没有建议目录不能移动或删除的。';
    if (undone) {
      return `按当前范围重数，目录建议现在 ${total} 条。放回去的 ${returned} 条又回到建议里。${blockedLine}这次撤销没有再移动。`;
    }
    return `按当前范围重数，目录建议现在 ${total} 条。这一批移走后，这个范围少了 ${stayedAway} 条建议。${blockedLine}`;
  }
  const totalLine = englishCount(total, 'folder suggestion');
  const blockedLine = blocked
    ? `${englishCount(blocked, 'suggestion')} ${blocked === 1 ? 'has' : 'have'} a folder that cannot be moved or removed, so accepting does not move ${blocked === 1 ? 'it' : 'them'} there.`
    : 'None of them has a folder that cannot be moved or removed.';
  if (undone) {
    return `Recounted for this scope: ${totalLine} now. ${englishCount(returned, 'bookmark')} put back ${returned === 1 ? 'is' : 'are'} suggested again. ${blockedLine} This undo did not move anything else.`;
  }
  const fewer = stayedAway === 1 ? '1 fewer suggestion' : `${stayedAway} fewer suggestions`;
  return `Recounted for this scope: ${totalLine} now. After this batch, this scope has ${fewer}. ${blockedLine}`;
}
function batchDuplicateMoveCopy(facts) {
  const counts = facts || { moved: 0, before: duplicateScopeCounts().groups, after: duplicateScopeCounts().groups, entered: 0, left: 0, split: 0 };
  const moved = Number(counts.moved) || 0;
  const before = Number(counts.before) || 0;
  const after = Number(counts.after) || 0;
  const entered = Number(counts.entered) || 0;
  const left = Number(counts.left) || 0;
  const split = Number(counts.split) || 0;
  if (language === 'zh') {
    return `这一批移动了 ${moved} 条。这个范围的重复组从 ${before} 组变成 ${after} 组。${entered} 条新进了这里的一组。${left} 条离开了这里的一组。${split} 条离开一组后又进了这里的另一组。移动不会删书签。撤销会放回去，并按这个范围再数一次。`;
  }
  const phrase = (count, singular, plural = `${singular}s`) => englishCount(count, singular, plural);
  return `This batch moved ${phrase(moved, 'bookmark')}. Duplicate groups in this scope went from ${phrase(before, 'group')} to ${phrase(after, 'group')}. ${phrase(entered, 'bookmark')} joined a group here. ${phrase(left, 'bookmark')} left a group here. ${phrase(split, 'bookmark')} left a group and joined one here. Moving does not remove a bookmark. Undo puts them back and counts this scope again.`;
}
function accessRestoreFacts() {
  const looking = $('#scope-select')?.value || 'all';
  const scope = analysisScopeTitle(looking);
  const bookmarks = scopedBookmarks.length;
  const suggestionsHere = suggestions().length;
  const groups = findDuplicateGroups(scopedBookmarks);
  const duplicateGroups = groups.exact.length + groups.possible.length;
  const checksHere = summarizeHealthResults(scopedBookmarks, checks).total;
  const inbox = analysisInboxFacts([]);
  return {
    scope,
    bookmarks,
    suggestions: suggestionsHere,
    groups: duplicateGroups,
    checks: checksHere,
    inbox: inbox.listed,
    fresh: inbox.fresh,
    activity: history.length,
  };
}
function accessRestoreCopy(facts, again) {
  const current = facts || accessRestoreFacts();
  const zh = language === 'zh';
  const phrase = (count, singular, plural) => zh ? `${count} 条` : englishCount(count, singular, plural || `${singular}s`);
  const pages = zh
    ? `当前范围「${current.scope}」里有 ${phrase(current.bookmarks, 'bookmark')}。整理建议 ${phrase(current.suggestions, 'suggestion')}。重复组 ${current.groups} 组。已保存的检查 ${phrase(current.checks, 'check')}。待处理 ${phrase(current.inbox, 'item')}，其中新书签 ${phrase(current.fresh, 'new bookmark')}。操作记录 ${phrase(current.activity, 'activity record')}。`
    : `This scope, “${current.scope}”, includes ${phrase(current.bookmarks, 'bookmark')}. Organize lists ${phrase(current.suggestions, 'suggestion')}. Duplicate groups: ${current.groups}. Saved checks: ${phrase(current.checks, 'check')}. Review inbox lists ${phrase(current.inbox, 'item')}, including ${phrase(current.fresh, 'new bookmark')}. Activity: ${phrase(current.activity, 'activity record')}.`;
  const ask = again
    ? (zh ? '又允许访问了。上次记下的起点还在，已经在这里的仍不算新添加。待处理和分析重新按那个起点数新书签。欢迎卡已经收起。切页面或切语言时按这个范围重写。没有移动或删除。' : 'Access is allowed again. The earlier start still stands, so bookmarks already here are not new. Review inbox and analysis count new bookmarks from that start again. The welcome card is put away. Changing page or language rewrites this scope. Nothing was moved or deleted.')
    : (zh ? '从这次允许开始记。已经在这里的不算新添加。欢迎卡已经收起。已经保存的目录规则条数还是刚才那一份。切页面或切语言时按这个范围重写。没有移动或删除。' : 'Access starts here. Bookmarks already here are not new. The welcome card is put away. Folder rules already saved are still the same count. Changing page or language rewrites this scope. Nothing was moved or deleted.');
  return `${pages} ${ask} ${guideDoneCopy()}`;
}
function deniedContinueCopy(name = view) {
  const rules = welcomeRuleCount();
  const phrase = language === 'zh' ? `${rules} 条` : englishCount(rules, 'folder rule');
  const zh = language === 'zh';
  const pages = {
    library: zh
      ? '这一页可以继续：搜索先留空，语言、排序和抓取网页正文仍能改。书签库列不出标题、网址或目录。'
      : 'You can continue on this page: leave search empty, and language, sort and fetch page content can still be changed. The library cannot list titles, addresses or folders.',
    organize: zh
      ? '这一页可以继续：目录建议先不列。语言、排序和抓取网页正文仍能改。没有移动。'
      : 'You can continue on this page: folder suggestions stay unlisted. Language, sort and fetch page content can still be changed. Nothing was moved.',
    duplicates: zh
      ? '这一页可以继续：重复组先不列。语言、排序和抓取网页正文仍能改。没有删除。'
      : 'You can continue on this page: duplicate groups stay unlisted. Language, sort and fetch page content can still be changed. Nothing was removed.',
    health: zh
      ? '这一页可以继续：链接检查先不开。语言、排序和抓取网页正文仍能改。没有打开地址，也没有删除。'
      : 'You can continue on this page: link check stays off. Language, sort and fetch page content can still be changed. No address was opened, and nothing was deleted.',
    inbox: zh
      ? '这一页可以继续：待处理先不列，新书签先不数。语言、排序和抓取网页正文仍能改。分析不会开始，也不会发送。'
      : 'You can continue on this page: review inbox stays unlisted, and new bookmarks are not counted yet. Language, sort and fetch page content can still be changed. Analysis does not start and is not sent.',
    activity: zh
      ? '这一页可以继续：操作记录先不逐条看。语言、排序和抓取网页正文仍能改。没有改动书签。'
      : 'You can continue on this page: activity stays unread line by line. Language, sort and fetch page content can still be changed. No bookmark was changed.',
    settings: zh
      ? `这一页可以继续：语言、排序、授权后新添加、抓取网页正文和搜索引擎仍能改，插件数据仍可以导出。书签导出、链接检查和分析先停着。已保存的目录规则 ${phrase}，欢迎卡仍会数出条数。`
      : `You can continue on this page: language, sort, added-since-access, fetch page content and search engines can still be changed, and extension data can still be exported. Bookmark export, link check and analysis stay off. Saved folder rules: ${phrase}. This card still counts them.`,
  };
  const page = pages[name] || pages.library;
  const facts = welcomeImportFacts();
  const added = facts ? (zh ? `${facts.added} 条` : englishCount(facts.added, 'bookmark')) : '';
  const total = facts ? (zh ? `${facts.total} 条` : englishCount(facts.total, 'bookmark')) : '';
  const imported = facts
    ? (zh
      ? `这次导入新增 ${added}，现在一共 ${total}，还没允许，所以这里数不出、也列不出。`
      : `This import added ${added}, and the library now has ${total}, but this page cannot count or list them until you allow access.`)
    : (zh
      ? '还没有导入，所以这里还没有新增计数。'
      : 'Nothing has been imported, so there is no added count yet.');
  const ask = zh
    ? '还要看书签的话，再点欢迎卡上的同一个按钮。欢迎卡会留着。'
    : 'To read bookmarks, use the same button on the welcome card. The welcome card stays.';
  return `${page} ${imported} ${ask} ${guidePlaceCopy(name)}`;
}
function guidePageName(name = view) {
  const zh = language === 'zh';
  const names = {
    library: zh ? '书签库' : 'Library',
    organize: zh ? '整理建议' : 'Organize',
    duplicates: zh ? '重复书签' : 'Duplicates',
    health: zh ? '链接检查' : 'Link check',
    inbox: zh ? '待处理' : 'Review inbox',
    activity: zh ? '操作记录' : 'Activity',
    settings: zh ? '设置与隐私' : 'Settings & privacy',
  };
  return names[name] || names.library;
}
function searchDisabledCopy(name = view) {
  return t('searchDisabled', { page: guidePageName(name) });
}
function guidePlaceCopy(name = view) {
  const page = guidePageName(name);
  return language === 'zh'
    ? `现在停在「${page}」。欢迎卡还在，切页面或切语言时按这一页重写。`
    : `This guide is on “${page}”. The welcome card stays. Changing page or language rewrites this page.`;
}
function guideDoneCopy(name = view) {
  const page = guidePageName(name);
  return language === 'zh'
    ? `引导这两步已经走完，欢迎卡收起。现在停在「${page}」。切页面或切语言时按这一页重写。`
    : `Both guide steps are done, and the welcome card is put away. This page is “${page}”. Changing page or language rewrites this page.`;
}
function deniedPageLine() {
  if (hasBookmarkPermission) return '';
  if (!bookmarkAccessDenied) return '';
  return deniedContinueCopy();
}
function importInboxFacts() {
  if (!importNotice) return null;
  const addedIds = [...importedBookmarkIds()];
  const added = importNotice.change?.added || addedIds.length || 0;
  const repeated = importNotice.change?.sameAddress || 0;
  const live = allBookmarks.filter(item => addedIds.includes(item.id));
  const marked = live.filter(item => newBookmarkSet.has(item.id)).length;
  const here = scopedBookmarks.filter(item => addedIds.includes(item.id) && newBookmarkSet.has(item.id)).length;
  return { added, repeated, marked, here, elsewhere: Math.max(0, marked - here) };
}
function importJourneyFacts() {
  if (!importNotice || !hasBookmarkPermission) return null;
  const addedIds = importedBookmarkIds();
  const added = allBookmarks.filter(item => addedIds.has(item.id));
  const marked = added.filter(item => newBookmarkSet.has(item.id));
  const looking = $('#scope-select')?.value || 'all';
  const pool = scopeFromLoadedTree(looking).bookmarks;
  const addedHere = pool.filter(item => addedIds.has(item.id));
  const markedHere = addedHere.filter(item => newBookmarkSet.has(item.id));
  const previousScope = scopedBookmarks;
  scopedBookmarks = pool;
  let suggested = [];
  try { suggested = suggestions(); }
  finally { scopedBookmarks = previousScope; }
  const suggestedHere = suggested.filter(item => addedIds.has(item.bookmark.id));
  const groups = findDuplicateGroups(pool);
  const ordered = [...groups.exact, ...groups.possible];
  const freshGroups = ordered.filter(group => group.some(item => addedIds.has(item.id) && newBookmarkSet.has(item.id)));
  const freshInGroups = new Set(freshGroups.flatMap(group => group.filter(item => addedIds.has(item.id) && newBookmarkSet.has(item.id)).map(item => item.id)));
  return {
    added: added.length,
    marked: marked.length,
    here: addedHere.length,
    markedHere: markedHere.length,
    elsewhere: Math.max(0, added.length - addedHere.length),
    suggestions: suggested.length,
    suggestedHere: suggestedHere.length,
    groups: ordered.length,
    freshGroups: freshGroups.length,
    freshInGroups: freshInGroups.size,
    scope: analysisScopeTitle(looking),
  };
}
function importJourneyCopy(facts) {
  if (!facts) return '';
  const zh = language === 'zh';
  const place = zh
    ? `当前范围「${facts.scope}」里有 ${facts.here} 条，其中 ${facts.markedHere} 条标成新书签。${facts.elsewhere ? `另外 ${facts.elsewhere} 条在别的目录。` : '没有新增在别的目录。'}`
    : `This scope, “${facts.scope}”, includes ${englishCount(facts.here, 'bookmark')}, ${facts.markedHere} marked New.${facts.elsewhere ? ` ${englishCount(facts.elsewhere, 'bookmark')} ${facts.elsewhere === 1 ? 'is' : 'are'} in another folder.` : ' No added bookmark is in another folder.'}`;
  const organize = zh
    ? `整理建议现在 ${facts.suggestions} 条，其中这次新增 ${facts.suggestedHere} 条。`
    : `Organize lists ${englishCount(facts.suggestions, 'suggestion')} now, ${facts.suggestedHere} from this import.`;
  const groups = zh
    ? `重复组现在 ${facts.groups} 组，其中 ${facts.freshGroups} 组含这次的新书签，一共 ${facts.freshInGroups} 条。`
    : `Duplicate groups: ${facts.groups}. ${facts.freshGroups} of them ${facts.freshGroups === 1 ? 'includes' : 'include'} a new bookmark from this import, ${facts.freshInGroups} in all.`;
  const lead = zh
    ? `这次导入还在的有 ${facts.added} 条，待处理标成新书签的是 ${facts.marked} 条。`
    : `This import still has ${englishCount(facts.added, 'bookmark')}. Review inbox marks ${englishCount(facts.marked, 'bookmark')} New.`;
  return [lead, place, organize, groups].join(' ');
}
function importInboxCopy(facts) {
  if (!facts) return '';
  const zh = language === 'zh';
  const scope = libraryScopeName();
  if (!facts.added) {
    return zh
      ? `这次导入没有新增。待处理不把已有的书签再标成新书签。重复网址 ${facts.repeated} 个，没有新的一条进待处理。`
      : `This import added nothing. Review inbox does not mark a bookmark that was already here as New again. ${englishCount(facts.repeated, 'address', 'addresses')} ${facts.repeated === 1 ? 'was' : 'were'} already here, and none of them enter review inbox as new.`;
  }
  if (!hasBookmarkPermission) {
    return zh
      ? `这次导入新增 ${facts.added} 条，其中 ${facts.repeated} 个网址原来就有。还没允许访问，待处理列不出这些新增，也不把它们标成新书签。再次允许后按上次记下的起点重数。`
      : `This import added ${englishCount(facts.added, 'bookmark')}. ${englishCount(facts.repeated, 'address', 'addresses')} already existed. Bookmark access is still off, so review inbox does not list these additions or mark them New. After you allow access again, they are recounted from the earlier start.`;
  }
  const repeated = facts.repeated
    ? (zh
      ? `其中 ${facts.repeated} 个网址原来就有，现在算进重复组。没有合并，也没有删掉原来的。`
      : `${englishCount(facts.repeated, 'address', 'addresses')} already existed, so ${facts.repeated === 1 ? 'that one is' : 'those are'} now in a duplicate group. Nothing was merged or removed.`)
    : (zh ? '没有和原来重复的网址。' : 'No address was already here.');
  return zh
    ? `这次导入新增 ${facts.added} 条，${repeated}待处理把这次的 ${facts.marked} 条标成新书签。当前范围「${scope}」里有 ${facts.here} 条。${facts.elsewhere ? `另外 ${facts.elsewhere} 条在别的目录。` : '没有新增的新书签在别的目录。'}再次导入同一批不会把已经在这里的再标一次。`
    : `This import added ${englishCount(facts.added, 'bookmark')}. ${repeated} Review inbox marks ${englishCount(facts.marked, 'bookmark')} from this import as New. This scope, “${scope}”, includes ${englishCount(facts.here, 'bookmark')}.${facts.elsewhere ? ` ${englishCount(facts.elsewhere, 'bookmark')} ${facts.elsewhere === 1 ? 'is' : 'are'} in another folder.` : ' No added bookmark marked New is in another folder.'} Importing the same bookmarks again does not mark one that is already here as New again.`;
}
function deniedReviewLine() {
  const saved = Object.keys(emptyFolderActions).filter(key => key.startsWith('bookmark:')).length;
  const zh = language === 'zh';
  const savedLine = saved
    ? (zh ? `还留着 ${saved} 条建议，重新允许访问后才能再看。` : `${saved} saved ${saved === 1 ? 'suggestion stays' : 'suggestions stay'} here. Allow bookmark access to see them again.`)
    : (zh ? '现在列不出待处理，也数不出其中的新书签。' : 'Review inbox cannot list items or count the new bookmarks in it.');
  const analysisLine = zh
    ? '分析不会开始，这次待处理也不会发送。'
    : 'Analysis does not start, and this inbox is not sent.';
  const restoreLine = zh
    ? '再次允许后，待处理和分析按上次记下的起点重数新书签。这次先不数。'
    : 'After you allow access again, review inbox and analysis recount new bookmarks from the earlier start. They are not counted until then.';
  return `${savedLine} ${analysisLine} ${restoreLine}`;
}
function renderOrganize() {
  if (!hasBookmarkPermission) {
    $('#suggestion-count').textContent = '0'; $('#organize-count').textContent = deniedPageLine();
    empty($('#organize-list'), t('permissionBlockedOrganize'));
    const empties = $('#empty-folder-list');
    if (empties) empty(empties, t('permissionBlockedOrganize'));
    return;
  }
  const list = suggestions();
  for (const item of list) if (!suggestionSources.has(item.bookmark.id)) suggestionSources.set(item.bookmark.id, item.bookmark.parentId);
  for (const id of [...suggestionSources.keys()]) if (!list.some(item => item.bookmark.id === id)) suggestionSources.delete(id);
  const heldBack = scopedBookmarks.filter(item => !item.managed && hasRule(item, 'protect')).length;
  const heldLine = heldBack
    ? (language === 'zh' ? `另外 ${heldBack} 条不能移动或删除，所以不在建议里。` : `${heldBack} more cannot be moved or removed, so ${heldBack === 1 ? 'it is' : 'they are'} not suggested.`)
    : '';
  $('#suggestion-count').textContent = String(list.length);
  const journey = importJourneyCopy(importJourneyFacts());
  $('#organize-count').textContent = [`${language === 'zh' ? `${list.length} ${t('results')}` : englishCount(list.length, 'suggestion')}${heldLine ? ` ${heldLine}` : ''}`, journey].filter(Boolean).join(' ');
  const moves = $('#organize-list');
  moves.replaceChildren();
  renderSuggestionMoves(moves, list);
  if (!list.length) appendEmptyLibraryGuide(moves);
  if (batchMoveResult && Number.isInteger(batchMoveResult.leftSelected)) batchSelection = new Set([...batchSelection].filter(id => !(batchMoveResult.appliedIds || []).includes(id)));
  showBatchResult();
  const empties = $('#empty-folder-list');
  if (empties) { empties.replaceChildren(); renderEmptyFolders(empties); }
}

function duplicateLinkResultCopy(bookmark) {
  const check = checks[bookmark.id];
  if (!readableHealthCheck(check)) return null;
  const key = healthFilterKey(check);
  const plain = healthPlain(check);
  const zh = language === 'zh';
  if (key === 'failed') {
    const tag = zh ? '打不开' : 'Did not open';
    const marked = isMarkedForRecheck(check);
    const mark = marked
      ? (zh ? '已标再查。' : 'Marked to look at again. ')
      : (zh ? '没有标再查。' : 'Not marked to look at again. ');
    return {
      tag,
      note: zh
        ? `链接检查：${tag}。${mark}这只是这一条上的失效标记，不是打不开的证明，也不会单独删掉这一组。留下或删掉其余的，仍要先确认。`
        : `Link check: ${tag}. ${mark}This is only a broken mark on this bookmark. It is not proof the page is gone, and it does not remove the group by itself. Keeping one and removing the others still asks first.`,
    };
  }
  const label = plain?.label || (zh ? '有结果' : 'Has a result');
  return {
    tag: label,
    note: zh
      ? `链接检查：${label}。这不是失效，也没有再查标记。结果留在这一条上，删掉其余的仍要先确认。`
      : `Link check: ${label}. That is not a broken mark, and it is not marked to look at again. The result stays on this bookmark. Removing the others still asks first.`,
  };
}
function linkResultCopy(bookmark) {
  const check = checks[bookmark.id];
  if (!readableHealthCheck(check)) return null;
  const key = healthFilterKey(check);
  const plain = healthPlain(check);
  const zh = language === 'zh';
  if (key === 'failed') {
    return {
      tag: zh ? '打不开' : 'Did not open',
      note: zh
        ? `链接检查：${plain.label}。这和目录建议是分开的，建议还在。暂停或恢复分析后，失效标记仍留在这一条上，并按当前范围重数。`
        : `Link check: ${plain.label}. That stays separate from the folder suggestion, which is still here. After analysis pauses or resumes, the broken mark stays on this row and is recounted for the current scope.`,
    };
  }
  if (key === 'redirect') {
    return {
      tag: zh ? '发生了跳转' : 'Redirected',
      note: zh
        ? '链接检查：发生了跳转。这不是打不开，目录建议还在。'
        : 'Link check: it redirected. That is not a link that did not open. The folder suggestion stays.',
    };
  }
  if (key === 'review') {
    return {
      tag: zh ? '待复查' : 'Check again yourself',
      note: zh
        ? '链接检查：待复查。这不是打不开，目录建议还在。'
        : 'Link check: check this one yourself. That is not a link that did not open. The folder suggestion stays.',
    };
  }
  if (key === 'ok') {
    return {
      tag: zh ? '可达' : 'Reachable',
      note: zh
        ? '链接检查：可达。目录建议还在，两条结果互不覆盖。'
        : 'Link check: reachable. The folder suggestion stays. Neither result replaces the other.',
    };
  }
  if (key === 'skipped') {
    return {
      tag: zh ? '已跳过' : 'Skipped',
      note: zh
        ? '链接检查：已跳过。这不是打不开，目录建议还在。'
        : 'Link check: skipped. That is not a link that did not open. The folder suggestion stays.',
    };
  }
  if (key === 'not-checked') {
    return {
      tag: zh ? '这次没查到' : 'Not checked this time',
      note: zh
        ? '链接检查：这次没查到。这不是打不开，目录建议还在。'
        : 'Link check: not checked this time. That is not a link that did not open. The folder suggestion stays.',
    };
  }
  return null;
}
function appendLinkResult(main, bookmark) {
  const copy = linkResultCopy(bookmark);
  if (!copy) return;
  main.append(el('span', 'tag link-result', copy.tag));
  main.append(el('div', 'bookmark-description link-result-note', copy.note));
}
function renderSuggestionMoves(container, list) {
  if (!list.length) { batchSelection.clear(); updateSuggestionSelectionCount(0, 0); container.append(el('div','empty',t('noSuggestions'))); return; }
  const display = list.slice(0,organizeLimit);
  const knownIds = new Set(list.map(item=>item.bookmark.id));
  batchSelection = new Set([...batchSelection].filter(id=>knownIds.has(id)));
  const protectedFolders = ruleSet(allFolders, 'protect');
  for (const suggestion of display) {
    const { row, main } = bookmarkRow(suggestion.bookmark);
    row.dataset.bookmarkId = suggestion.bookmark.id;
    if (suggestion.folder) main.append(el('div','suggestion-lead',`${t('suggestionLead')} ${suggestion.folder.path}`));
    if (!suggestion.blocked) main.append(el('div','bookmark-description',suggestion.reason));
    if (suggestion.notice) main.append(el('div','bookmark-description suggestion-fallback', suggestion.folder ? suggestion.notice : suggestion.reason));
    appendLinkResult(main, suggestion.bookmark);
    if (newBookmarkSet.has(suggestion.bookmark.id)) main.append(el('span','tag',language === 'zh' ? '新书签' : 'New bookmark'));
    const actions = el('div','bookmark-actions');
    const checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.setAttribute('aria-label', language === 'zh' ? '选择此建议' : 'Select suggestion'); checkbox.checked = batchSelection.has(suggestion.bookmark.id);
    checkbox.addEventListener('change',()=>{ if (checkbox.checked) batchSelection.add(suggestion.bookmark.id); else batchSelection.delete(suggestion.bookmark.id); if (batchMoveResult) batchMoveResult.leftSelected = [...batchSelection].filter(id => !(batchMoveResult.appliedIds || []).includes(id)).length; updateSuggestionSelectionCount(list.length, display.length); showBatchResult(); });
    const skip = el('button','button subtle small-button',t('skipSuggestion'));
    skip.addEventListener('click',()=>skipSuggestion(suggestion.bookmark.id));
    if (suggestion.folder) {
    const select = el('select','move-select'); select.hidden = true; select.setAttribute('aria-label',t('manual')); select.dataset.bookmarkId = suggestion.bookmark.id;
    const chosen = selectedDestinations.get(suggestion.bookmark.id) || suggestion.folder.id;
    const stay = el('option','', language === 'zh' ? '换个文件夹' : 'Change folder');
    stay.value = '';
    select.append(stay);
    const fill = () => {
      if (select.dataset.moveReady === '1') return;
      const picked = selectedDestinations.get(suggestion.bookmark.id) || suggestion.folder.id;
      select.replaceChildren();
      for (const folder of allFolders.filter(item => !item.managed && !protectedFolders.has(item.id) && item.id !== suggestion.bookmark.parentId)) { const option = el('option','',folder.path); option.value = folder.id; select.append(option); }
      if ([...select.options].some(option => option.value === picked)) select.value = picked;
      select.dataset.moveReady = '1';
    };
    const release = () => {
      if (select.dataset.moveReady !== '1') return;
      const stayAgain = el('option','', language === 'zh' ? '换个文件夹' : 'Change folder');
      stayAgain.value = '';
      select.replaceChildren(stayAgain);
      delete select.dataset.moveReady;
    };
    select.addEventListener('change',()=>{ if (select.value) selectedDestinations.set(suggestion.bookmark.id, select.value); });
    const button = el('button','button primary small-button',t('move'));
    button.addEventListener('click',()=>{
      const folderId = selectedDestinations.get(suggestion.bookmark.id) || suggestion.folder.id;
      moveBookmark(suggestion.bookmark, folderId, button);
    });
    const change = el('button','button text-button folder-toggle',t('changeFolder'));
    change.type = 'button';
    change.addEventListener('click',()=>{
      const opening = select.hidden;
      if (opening) fill();
      else release();
      select.hidden = !opening;
    });
    actions.append(checkbox,button,skip,change,select);
    } else actions.append(checkbox, skip);
    row.append(actions); container.append(row);
  }
  updateSuggestionSelectionCount(list.length, display.length);
  if (list.length > display.length) { const button=el('button','load-more',`${t('loadMore')} (${display.length} / ${list.length})`); button.addEventListener('click',()=>{organizeLimit+=100;renderOrganize();}); container.append(button); }
}
function duplicateGroupKey(group, type) {
  const urls = group.map(item => {
    const normalized = normalizeUrl(item.url);
    return normalized ? withoutTrackingParameters(normalized) : '';
  }).filter(Boolean).sort();
  return `${type}:${urls.join('|')}`;
}
function duplicateHealthFacts() {
  const groups = findDuplicateGroups(scopedBookmarks);
  const ordered = [
    ...groups.exact.map(group => ({ type: 'exact', group })),
    ...groups.possible.map(group => ({ type: 'possible', group })),
  ];
  const readable = bookmark => readableHealthCheck(checks[bookmark.id]);
  const broken = bookmark => readable(bookmark) && healthFilterKey(checks[bookmark.id]) === 'failed';
  const marked = bookmark => broken(bookmark) && isMarkedForRecheck(checks[bookmark.id]);
  const withResult = ordered.filter(item => item.group.some(readable));
  const brokenGroups = ordered.filter(item => item.group.some(broken));
  const brokenCount = brokenGroups.reduce((sum, item) => sum + item.group.filter(broken).length, 0);
  const markedCount = ordered.reduce((sum, item) => sum + item.group.filter(marked).length, 0);
  const summary = summarizeHealthResults(scopedBookmarks, checks);
  return {
    groups: ordered.length,
    withResult: withResult.length,
    brokenGroups: brokenGroups.length,
    broken: brokenCount,
    marked: markedCount,
    saved: summary.total,
    failed: summary.failed,
  };
}
function duplicateHealthCopy(facts) {
  const counts = facts || duplicateHealthFacts();
  const zh = language === 'zh';
  if (!counts.groups) {
    return zh
      ? `这个范围现在没有重复组。已保存的检查结果 ${counts.saved} 条，其中失效 ${counts.failed} 条。失效标记只留在还在的书签上。`
      : `This scope has no duplicate groups now. Saved checks: ${counts.saved}, including ${englishCount(counts.failed, 'link that did not open', 'links that did not open')}. A broken mark stays only on a bookmark that is still here.`;
  }
  const markLine = zh
    ? `其中 ${counts.marked} 条标了再查。`
    : (counts.marked === 1 ? '1 is marked to look at again.' : `${counts.marked} are marked to look at again.`);
  return zh
    ? `这个范围的重复组 ${counts.groups} 组里，${counts.withResult} 组已有链接结果，其中 ${counts.brokenGroups} 组含失效，组里一共 ${counts.broken} 条失效。${markLine}已保存的检查结果 ${counts.saved} 条，其中失效 ${counts.failed} 条。失效不是打不开的证明，也不会单独删掉这一组。`
    : `Of ${englishCount(counts.groups, 'duplicate group')} in this scope, ${counts.withResult} already ${counts.withResult === 1 ? 'has' : 'have'} a link result. ${counts.brokenGroups} of them ${counts.brokenGroups === 1 ? 'includes' : 'include'} a link that did not open, ${counts.broken} in those groups. ${markLine} Saved checks: ${counts.saved}, including ${englishCount(counts.failed, 'link that did not open', 'links that did not open')}. A broken mark is not proof the page is gone, and it does not remove the group by itself.`;
}
function duplicateHealthRemovalCopy(detail) {
  const facts = detail?.healthFacts || duplicateHealthFacts();
  const removedResults = Number.isInteger(detail?.removedResults) ? detail.removedResults : 0;
  const keptResult = detail?.keptResult === true;
  const zh = language === 'zh';
  const keptLine = keptResult
    ? (zh ? '留下的那条，链接结果还在。' : 'The link result on the one you kept stays.')
    : (zh ? '留下的那条还没有链接结果。' : 'The one you kept has no link result yet.');
  const recount = facts.groups
    ? (zh
      ? `当前范围的重复组 ${facts.groups} 组里，${facts.withResult} 组已有链接结果，其中 ${facts.brokenGroups} 组含失效，组里一共 ${facts.broken} 条失效。`
      : `Of ${englishCount(facts.groups, 'duplicate group')} in this scope, ${facts.withResult} already ${facts.withResult === 1 ? 'has' : 'have'} a link result. ${facts.brokenGroups} of them ${facts.brokenGroups === 1 ? 'includes' : 'include'} a link that did not open, ${facts.broken} in those groups.`)
    : (zh
      ? '这个范围现在没有重复组。'
      : 'This scope has no duplicate groups now.');
  const saved = zh
    ? `已保存的检查结果 ${facts.saved} 条，其中失效 ${facts.failed} 条。这次检查没有删除书签。`
    : `Saved checks: ${facts.saved}, including ${englishCount(facts.failed, 'link that did not open', 'links that did not open')}. This check did not delete a bookmark.`;
  return zh
    ? `删掉的 ${removedResults} 条，链接结果跟着离开这个范围。${keptLine}${recount}${saved}`
    : `The link result on ${englishCount(removedResults, 'removed bookmark')} left this scope with it. ${keptLine} ${recount} ${saved}`;
}
function duplicateHealthUndoCopy(detail) {
  const facts = detail?.healthFacts || duplicateHealthFacts();
  const followed = detail?.checkFollowed === true;
  const zh = language === 'zh';
  const follow = followed
    ? (zh ? '原来的链接结果跟着这一条回来了，这次没有再打开地址。' : 'The earlier link result came back with this one. No address was opened again.')
    : (zh ? '这一条还没有链接结果回来，这次没有再打开地址。' : 'No link result came back with this one. No address was opened again.');
  const markLine = zh
    ? `其中 ${facts.marked} 条标了再查。`
    : (facts.marked === 1 ? '1 is marked to look at again. ' : `${facts.marked} are marked to look at again. `);
  return zh
    ? `${follow}当前范围的重复组 ${facts.groups} 组里，${facts.withResult} 组已有链接结果，其中 ${facts.brokenGroups} 组含失效，组里一共 ${facts.broken} 条失效。${markLine}已保存的检查结果 ${facts.saved} 条，其中失效 ${facts.failed} 条。`
    : `${follow} Of ${englishCount(facts.groups, 'duplicate group')} in this scope, ${facts.withResult} already ${facts.withResult === 1 ? 'has' : 'have'} a link result. ${facts.brokenGroups} of them ${facts.brokenGroups === 1 ? 'includes' : 'include'} a link that did not open, ${facts.broken} in those groups. ${markLine}Saved checks: ${facts.saved}, including ${englishCount(facts.failed, 'link that did not open', 'links that did not open')}.`;
}
function duplicateGroupPlan(group, type) {
  const key = duplicateGroupKey(group, type);
  const removable = group.filter(item => !hasRule(item, 'protect'));
  const pool = removable.length ? removable : group;
  if (!duplicateKeep.has(key) || !pool.some(item => item.id === duplicateKeep.get(key))) duplicateKeep.set(key, pool[0].id);
  const keepId = duplicateKeep.get(key);
  const keep = group.find(item => item.id === keepId);
  const extras = group.filter(item => item.id !== keepId);
  return { key, keep, extras };
}
function renderDuplicates() {
  const container = $('#duplicates-list');
  if (!hasBookmarkPermission) {
    empty(container, t('permissionBlockedDuplicates'));
    const banner = deniedPageLine();
    if (banner) container.append(el('div','small', banner));
    return;
  }
  const groups = findDuplicateGroups(scopedBookmarks);
  const status = container.querySelector('[data-duplicate-status]');
  container.replaceChildren();
  if (status) {
    container.append(status);
    rewriteDuplicateRemovalStatus();
  }
  const ordered = [
    ...groups.exact.map(group => ({ type: 'exact', group })),
    ...groups.possible.map(group => ({ type: 'possible', group })),
  ];
  const total = ordered.length;
  const shownCount = Math.min(total, duplicateLimit);
  const visible = ordered.slice(0, shownCount);
  const visibleKeys = new Set(visible.map(item => duplicateGroupKey(item.group, item.type)));
  duplicateSelected = new Set([...duplicateSelected].filter(key => visibleKeys.has(key)));
  for (const key of [...duplicateKeep.keys()]) if (!visibleKeys.has(key)) duplicateKeep.delete(key);
  if (total) {
    const countNode = el('div','small', t('duplicateGroupCount', { shown: shownCount, total: language === 'zh' ? total : englishCount(total, 'group') }));
    countNode.dataset.duplicateCount = '1';
    container.append(countNode);
  }
  const journey = importJourneyCopy(importJourneyFacts());
  if (journey) container.append(el('div', 'small import-journey', journey));
  const cross = el('div', 'small duplicate-inbox-cross', inboxNewDuplicateCopy(inboxNewDuplicateFacts()));
  cross.dataset.i18n = 'duplicateInboxCross';
  container.append(cross);
  const healthCross = el('div', 'small duplicate-health-cross', duplicateHealthCopy());
  healthCross.dataset.i18n = 'duplicateHealthCross';
  container.append(healthCross);
  if (batchMoveResult?.placements?.length) {
    const movedCross = el('div', 'small batch-duplicate-cross', batchDuplicateMoveCopy(batchDuplicateFacts(batchMoveResult.placements)));
    movedCross.dataset.batchDuplicate = '1';
    container.append(movedCross);
  }
  if (importNotice) {
    const importLine = el('p', 'small', bookmarkImportCopy(importNotice.change, [...importedBookmarkIds()].filter(id => allBookmarks.some(item => item.id === id) && newBookmarkSet.has(id)).length));
    importLine.id = 'duplicate-import-notice';
    container.append(importLine);
  }
  container.append(el('div','bookmark-description duplicates-how', t('duplicatesHow')));
  container.append(el('div','bookmark-description', t('duplicateOneAtATime')));
  if (!total) appendEmptyLibraryGuide(container);
  if (total > shownCount) container.append(el('div','small', t('duplicateMore', { rest: language === 'zh' ? (total - shownCount) : englishCount(total - shownCount, 'more group') })));
  if (total) {
    const bar = el('div','button-row duplicate-actions');
    const keepNewest = el('button','button subtle small-button', t('duplicateKeepNewest'));
    keepNewest.type = 'button';
    keepNewest.dataset.i18n = 'duplicateKeepNewest';
    keepNewest.addEventListener('click', () => keepDuplicateByAge(visible, 'newest'));
    const keepOldest = el('button','button subtle small-button', t('duplicateKeepOldest'));
    keepOldest.type = 'button';
    keepOldest.dataset.i18n = 'duplicateKeepOldest';
    keepOldest.addEventListener('click', () => keepDuplicateByAge(visible, 'oldest'));
    const selectedCount = el('div','small', t('duplicateSelectedCount', { selected: duplicateSelected.size, shown: language === 'zh' ? shownCount : englishCount(shownCount, 'group') }));
    const processSelected = el('button','button primary small-button', t('duplicateProcessSelected', { count: duplicateSelected.size }));
    processSelected.type = 'button';
    processSelected.disabled = duplicateSelected.size === 0;
    processSelected.addEventListener('click', () => removeSelectedDuplicates(ordered, processSelected));
    bar.append(keepNewest, keepOldest, selectedCount, processSelected);
    container.append(bar);
  }
  const exactWhy = language === 'zh'
    ? '这几条网址完全一样。标题和目录可以不同。只差 # 后面的内容也算完全一样。路径里的大小写、尾斜杠、协议或问号后面的内容不同，就不算。网站名的大小写仍算一样。同标题、不同网址不会进这一组。默认勾的是这一组里先出现的那条，不是最早添加的。选一条留下，确认后才会删掉其余的。'
    : 'These addresses are exactly the same. Titles and folders can differ. Only the part after # is ignored. A different capital letter in the path, a trailing slash, a different protocol, or a query does not count. Capital letters in the site name still match. The same title with a different address is not in this group. The first one in this group is checked, not the earliest one saved. Choose one to keep. The others are removed only after you confirm.';
  const possibleWhy = language === 'zh'
    ? '去掉 utm_ 开头、gclid、fbclid、msclkid 之后，这几条网址相同。标题和目录可以不同。其他参数、参数顺序、路径里的大小写、尾斜杠或协议不同，就不算。同标题、不同网址不会进这一组。默认勾的是这一组里先出现的那条。选一条留下，确认后才会删掉其余的，不会合并。这一组和上面的完全重复分开选留下哪一条。'
    : 'These match once utm_ tags, gclid, fbclid and msclkid are ignored. Titles and folders can differ. Any other query, a different order, capitals in the path, a trailing slash or a different protocol does not count. The same title with a different address is not in this group. The first one in this group is checked. Choose one to keep. The others are removed only after you confirm. Nothing is merged. This choice stays separate from the exact group above.';
  visible.forEach((item, index) => {
    const { type, group } = item;
    const plan = duplicateGroupPlan(group, type);
    const card = el('div','duplicate-group');
    card.dataset.groupKey = plan.key;
    const name = type === 'exact' ? (language === 'zh' ? '完全重复' : 'Exact duplicate') : (language === 'zh' ? '可能重复' : 'Possible duplicate');
    card.append(el('div','small',`${name} · ${group.length}`));
    card.append(el('div','bookmark-description',type === 'exact' ? exactWhy : possibleWhy));
    for (const bookmark of group) {
      const { row, main } = bookmarkRow(bookmark);
      const choice = el('label','check-label duplicate-keep');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = `duplicate-keep-${index + 1}`;
      radio.value = bookmark.id;
      radio.checked = bookmark.id === plan.keep.id;
      radio.setAttribute('aria-label', t('duplicateKeep'));
      radio.addEventListener('change', () => { if (radio.checked) duplicateKeep.set(plan.key, bookmark.id); });
      choice.append(radio, document.createTextNode(t('duplicateKeep')));
      main.append(choice);
      const linkCopy = duplicateLinkResultCopy(bookmark);
      if (linkCopy) {
        main.append(el('span', 'tag link-result', linkCopy.tag));
        main.append(el('div', 'bookmark-description link-result-note', linkCopy.note));
      }
      card.append(row);
    }
    const actions = el('div','button-row duplicate-actions');
    const select = el('label','check-label');
    const box = el('input');
    box.type = 'checkbox';
    const groupLocked = group.filter(bookmark => !hasRule(bookmark, 'protect')).length < 2;
    if (groupLocked) duplicateSelected.delete(plan.key);
    box.checked = duplicateSelected.has(plan.key);
    box.disabled = groupLocked;
    box.setAttribute('aria-label', t('duplicateSelectGroup'));
    box.addEventListener('change', () => {
      if (box.checked) duplicateSelected.add(plan.key);
      else duplicateSelected.delete(plan.key);
      renderDuplicates();
    });
    select.append(box, document.createTextNode(t('duplicateSelectGroup')));
    const protectedHere = group.filter(bookmark => hasRule(bookmark, 'protect'));
    const removable = group.filter(bookmark => !hasRule(bookmark, 'protect'));
    if (protectedHere.length) {
      const note = el('div', 'bookmark-description duplicate-protected', removable.length
        ? t('duplicateProtectedHere', { count: language === 'zh' ? protectedHere.length : englishCount(protectedHere.length, 'bookmark') })
        : t('duplicateProtectedOnly'));
      note.dataset.i18n = removable.length ? 'duplicateProtectedHere' : 'duplicateProtectedOnly';
      if (removable.length) note.dataset.confirmArgs = JSON.stringify({ count: protectedHere.length });
      actions.append(note);
    }
    const process = el('button','button subtle small-button', removable.length > 1
      ? t('duplicateRemoveOthers', { count: language === 'zh' ? removable.length - 1 : englishCount(removable.length - 1, 'bookmark') })
      : t('duplicateProtectedOnly'));
    process.type = 'button';
    process.disabled = removable.length < 2;
    if (process.disabled) process.setAttribute('aria-disabled', 'true');
    if (removable.length > 1) {
      process.dataset.i18n = 'duplicateRemoveOthers';
      process.dataset.confirmArgs = JSON.stringify({ count: removable.length - 1 });
    } else {
      process.dataset.i18n = 'duplicateProtectedOnly';
    }
    process.addEventListener('click', () => {
      const picked = card.querySelector('input[type="radio"]:checked');
      const keepId = picked?.value || duplicateKeep.get(plan.key);
      if (keepId) duplicateKeep.set(plan.key, keepId);
      removeDuplicateGroups([{ type, group, keepId }], process);
    });
    actions.append(select, process);
    card.append(actions);
    container.append(card);
  });
  if (!shownCount) container.append(el('div','empty',language === 'zh' ? '这个范围里没有重复书签。' : 'No duplicate groups in this scope.'));
  if (total > shownCount) {
    const button = el('button','load-more', `${t('loadMore')} (${shownCount} / ${total})`);
    button.addEventListener('click', () => { duplicateLimit += 100; renderDuplicates(); });
    container.append(button);
  }
}
function inboxTemplateDoneCopy(key, args = {}) {
  const name = args.name || '';
  const scope = args.scope || '';
  const looking = $('#scope-select')?.value || 'all';
  const moved = args.scopeId && args.scopeId !== looking;
  const zh = language === 'zh';
  const place = moved
    ? (zh ? `这句属于开始时的「${scope}」，不是现在下拉框里的范围。` : `This line belongs to “${scope}”, the folder when it started, not whatever the folder menu shows now.`)
    : (zh ? `这句属于「${scope}」。` : `This line belongs to “${scope}”.`);
  if (key === 'inboxTemplateRenamed') {
    return zh
      ? `已把「${args.from || name}」改成「${name}」。${place}书签没有改动。`
      : `“${args.from || name}” is now “${name}”. ${place} Bookmarks were not changed.`;
  }
  if (key === 'inboxTemplateDeleted') {
    return zh
      ? `已删掉「${name}」。${place}书签没有改动。`
      : `“${name}” is deleted. ${place} Bookmarks were not changed.`;
  }
  return zh
    ? `已保存「${name}」。${place}书签没有改动。`
    : `“${name}” is saved. ${place} Bookmarks were not changed.`;
}
function inboxTemplateLabel(template) {
  if (template.id === 'builtin-all') return t('builtinAll');
  if (template.id === 'builtin-dead-links') return t('builtinDead');
  return template.name;
}
function currentInboxTemplate() {
  return activeReviewTemplate(reviewTemplates, activeReviewTemplateId);
}
function inboxFiltersFromForm(template) {
  const form = $('#inbox-filter-new');
  if (!form) return template.filters;
  return { new: $('#inbox-filter-new').checked, suggestions: $('#inbox-filter-suggestions').checked, linkReview: $('#inbox-filter-links').checked };
}
function ancestorIdsOf(bookmark) {
  const ids = [];
  let parent = folderMap.get(bookmark.parentId);
  while (parent) { ids.push(parent.id); parent = folderMap.get(parent.parentId); }
  return ids;
}
function renderInbox() {
  const drafts = editorDrafts();
  const lookingNow = $('#scope-select')?.value || 'all';
  const sameMovedView = !movedNoteView || movedNoteView === `${activeReviewTemplateId}|${lookingNow}`;
  const container = $('#inbox-list');
  const storedTemplate = currentInboxTemplate();
  const select = $('#inbox-template-select');
  if (select && select.dataset.applied !== storedTemplate.id) {
    if (select.dataset.keepFilters === '1') delete select.dataset.keepFilters;
    else {
      $('#inbox-filter-new').checked = storedTemplate.filters.new === true;
      $('#inbox-filter-suggestions').checked = storedTemplate.filters.suggestions === true;
      $('#inbox-filter-links').checked = storedTemplate.filters.linkReview === true;
    }
    select.dataset.applied = storedTemplate.id;
  }
  const formFilters = inboxFiltersFromForm(storedTemplate);
  const filtersDiffer = JSON.stringify(formFilters) !== JSON.stringify(storedTemplate.filters);
  const looking = $('#scope-select')?.value || 'all';
  const scopeDiffer = (storedTemplate.scope || 'all') !== looking;
  const template = { ...storedTemplate, filters: formFilters };
  const inboxScope = looking === 'all' ? allBookmarks : scopedBookmarks;
  const previousScope = scopedBookmarks;
  scopedBookmarks = inboxScope;
  let recommended;
  try { recommended = new Set(suggestions().filter(item => item.folder).map(item => item.bookmark.id)); }
  finally { scopedBookmarks = previousScope; }
  const items = filterInboxItems(inboxScope, { template: { ...template, scope: 'all' }, newIds: newBookmarkSet, suggestionIds: recommended, checks, ancestorsOf: ancestorIdsOf });
  if (sameMovedView && movedNoteId && !items.some(item => item.id === movedNoteId)) {
    const moved = allBookmarks.find(item => item.id === movedNoteId);
    if (moved && inboxScope.some(item => item.id === moved.id)) items.unshift(moved);
  }
  const bar = $('#inbox-templates');
  if (bar) {
    const select = $('#inbox-template-select');
    const chosen = storedTemplate.id;
    if (select.dataset.filled !== '1' || [...select.options].map(option => option.value).join('|') !== reviewTemplates.map(item => item.id).join('|')) {
      select.replaceChildren();
      for (const item of reviewTemplates) {
        const option = el('option', '', inboxTemplateLabel(item));
        option.value = item.id;
        select.append(option);
      }
      select.dataset.filled = '1';
    } else {
      for (const item of reviewTemplates) {
        const option = [...select.options].find(option => option.value === item.id);
        if (option) option.textContent = inboxTemplateLabel(item);
      }
    }
    if (select.value !== chosen) select.value = chosen;
    const builtin = storedTemplate.builtin === true;
    $('#rename-inbox-template').disabled = builtin;
    $('#delete-inbox-template').disabled = builtin;
    let note = bar.querySelector('#inbox-template-note');
    if (filtersDiffer || scopeDiffer) {
      if (!note) {
        note = el('p', 'small');
        note.id = 'inbox-template-note';
        bar.append(note);
      }
      const savedScope = analysisScopeTitle(storedTemplate.scope);
      const currentScope = analysisScopeTitle(looking);
      const name = inboxTemplateLabel(storedTemplate);
      const zh = [];
      const en = [];
      if (filtersDiffer) {
        zh.push(`勾选的筛选和「${name}」保存的不一样`);
        en.push(`the filters checked now, not the ones saved in “${name}”`);
      }
      if (scopeDiffer) {
        zh.push(`「看哪里」现在是「${currentScope}」，这个模板保存的是「${savedScope}」。下面按现在的「${currentScope}」列出，不是按保存时的范围`);
        en.push(`the folder menu is “${currentScope}”, while “${name}” was saved for “${savedScope}”. The list follows “${currentScope}”, not the saved folder`);
      }
      if (filtersDiffer) {
        if (formFilters.suggestions !== true) {
          zh.push('当前筛选不含目录建议，所以下面不标建议、也不提供移动');
          en.push('folder suggestions are off in the filters checked now, so rows do not show a suggestion or a move');
        } else {
          zh.push('当前筛选含目录建议，所以符合的行会标出建议');
          en.push('folder suggestions are on in the filters checked now, so a matching row shows that suggestion');
        }
      }
      note.textContent = language === 'zh'
        ? `${zh.join('。')}。要点「保存当前筛选」才会改这个模板。`
        : `The list uses ${en.join(', and ')}. Save current view to change that view.`;
    } else note?.remove();
  }
  const count = $('#inbox-count');
  const inboxListed = Math.min(items.length, inboxLimit);
  const scopeName = analysisScopeTitle(looking);
  const scopeCount = language === 'zh' ? `「${scopeName}」里 ` : `in “${scopeName}” · `;
  const pauseCount = analysisPauseInboxNote();
  const acceptedCount = [acceptedSuggestionCopy(items), ignoredSuggestionCopy(items)].filter(Boolean).join(' ');
  const importedCount = [importInboxCopy(importInboxFacts()), importJourneyCopy(importJourneyFacts())].filter(Boolean).join(' ');
  const metaCount = inboxNoteTagCountCopy(items);
  const healthCount = inboxHealthMarkCopy(inboxHealthMarkFacts(items));
  if (count) count.textContent = [items.length
    ? `${scopeCount}${t('inboxListed', { count: language === 'zh' ? items.length : englishCount(items.length, 'item'), listed: inboxListed })}`
    : (language === 'zh' ? `「${scopeName}」里 0 ${t('inboxCount')}` : `0 ${t('inboxCount')} in “${scopeName}”`), metaCount, healthCount, pauseCount, acceptedCount, importedCount, inboxNewDuplicateCopy(inboxNewDuplicateFacts())].filter(Boolean).join(' ');
  if (!hasBookmarkPermission) {
    const banner = deniedPageLine();
    if (count) count.textContent = [deniedReviewLine(), importedCount, banner].filter(Boolean).join(' ');
    return empty(container, t('permissionBlockedInbox'));
  }
  if (!items.length) {
    const node = empty(container, t('inboxEmpty'));
    appendEmptyLibraryGuide(node.parentElement);
    return node;
  }
  container.replaceChildren();
  const shown = items.slice(0,inboxLimit);
  const suggestOn = template.filters.suggestions === true;
  const suggested = suggestOn ? new Map(suggestions().map(item => [item.bookmark.id, item])) : new Map();
  inboxSelection = new Set([...inboxSelection].filter(id => shown.some(item => item.id === id) && suggested.has(id) && !emptyFolderActions['bookmark:'+id]));
  for (const bookmark of shown) {
    const {row,main} = bookmarkRow(bookmark);
    row.dataset.bookmarkId = bookmark.id;
    if (newBookmarkSet.has(bookmark.id)) main.append(el('span','tag',language === 'zh' ? '新书签' : 'New'));
    if (sameMovedView && bookmark.id === movedNoteId) {
      const followed = metadata[bookmark.id];
      const line = metadataFollowCopy(followed, { justMoved: true });
      if (line) main.append(el('div','bookmark-description moved-note', line));
      const carried = linkResultCopy(bookmark);
      if (carried) {
        const undone = history.some(entry => entry?.bookmarkId === bookmark.id && entry.undone && activitySettled(entry) && entry.fromPath && entry.toPath);
        main.append(el('div','bookmark-description moved-link-result', undone
          ? (language === 'zh'
            ? `已经放回。链接结果「${carried.tag}」还是移动前的那一份。`
            : `Put back. The link result “${carried.tag}” is still the one from before the move.`)
          : (language === 'zh'
            ? `移走之后，链接结果「${carried.tag}」还跟着这条。`
            : `After the move, the link result “${carried.tag}” still follows this bookmark.`)));
      }
    }
    const suggestion = suggested.get(bookmark.id);
    const skippedSuggestion = Boolean(emptyFolderActions['bookmark:'+bookmark.id]);
    if (suggestion && !skippedSuggestion) main.append(el('span','tag',language === 'zh' ? '目录建议' : 'Folder suggestion'));
    appendLinkResult(main, bookmark);
    if (skippedSuggestion) main.append(el('div','bookmark-description', t('inboxSkippedStay')));
    if (suggestion && !skippedSuggestion) {
      if (suggestion.folder) main.append(el('div','suggestion-lead',`${t('suggestionLead')} ${suggestion.folder.path}`));
      if (suggestion.notice && suggestion.folder) main.append(el('div','bookmark-description suggestion-fallback', suggestion.notice));
      if (suggestion.blocked) main.append(el('div','bookmark-description suggestion-fallback', suggestion.reason));
      if (!suggestion.folder) {
        const actions = el('div','bookmark-actions');
        const skip = el('button','button subtle small-button', t('inboxSkip'));
        skip.addEventListener('click',()=>skipSuggestion(bookmark.id));
        actions.append(skip);
        row.append(actions);
      } else {
      const actions = el('div','bookmark-actions');
      const checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.dataset.bookmarkId = bookmark.id; checkbox.setAttribute('aria-label', language === 'zh' ? '选择此建议' : 'Select suggestion'); checkbox.checked = inboxSelection.has(bookmark.id);
      checkbox.addEventListener('change',()=>{ if (checkbox.checked) inboxSelection.add(bookmark.id); else inboxSelection.delete(bookmark.id); });
      const move = el('button','button primary small-button', t('inboxMove'));
      move.addEventListener('click',()=>moveBookmark(bookmark, suggestion.folder.id, move));
      const skip = el('button','button subtle small-button', t('inboxSkip'));
      skip.addEventListener('click',()=>skipSuggestion(bookmark.id));
      actions.append(checkbox, move, skip);
      row.append(actions);
      }
    }
    container.append(row);
  }
  if (items.length > inboxLimit) { const button=el('button','load-more',`${t('loadMore')} (${inboxLimit} / ${items.length})`); button.addEventListener('click',()=>{inboxLimit+=100;renderInbox();}); container.append(button); }
  const visible = new Set(shown.map(item => item.id));
  restoreEditorDrafts(drafts.filter(draft => visible.has(draft.id)));
}
async function persistReviewTemplates(next, activeId) {
  const stored = next.filter(item => !item.builtin);
  await chrome.storage.local.set({ [REVIEW_TEMPLATE_KEY]: stored });
  reviewTemplates = listReviewTemplates(stored);
  activeReviewTemplateId = reviewTemplates.some(item => item.id === activeId) ? activeId : reviewTemplates[0].id;
  inboxLimit = 100;
  renderInbox();
}
function healthPlain(check) {
  return describeHealthCheck(check, language);
}
let healthFilter = 'all';
let healthRetryActive = false;
const healthSelection = new Set();
function healthActions(bookmark, check, row) {
  const state = check.kind || check.status;
  const failed = healthFilterKey(check) === 'failed';
  const waiting = state === 'not-checked';
  if (!failed && !waiting) return;
  const actions = el('div', 'bookmark-actions');
  if (failed) {
    const pick = el('input');
    pick.type = 'checkbox';
    pick.checked = healthSelection.has(bookmark.id);
    pick.setAttribute('aria-label', language === 'zh' ? '选择这条打不开的书签' : 'Select this result');
    pick.addEventListener('change', () => {
      if (pick.checked) healthSelection.add(bookmark.id);
      else healthSelection.delete(bookmark.id);
      const node = $('#health-selection');
      if (node) node.textContent = healthSelectionCopy();
    });
    actions.append(pick);
  }
  const retry = el('button', 'button subtle small-button', t('healthRetry'));
  retry.type = 'button';
  retry.addEventListener('click', () => retryHealthCheck(bookmark, retry));
  actions.append(retry);
  if (bookmarkUrl(bookmark.url)) {
    const open = el('a', 'button subtle small-button', t('healthOpen'));
    open.href = bookmarkUrl(bookmark.url);
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    actions.append(open);
  }
  if (failed) {
    if (isMarkedForRecheck(check)) {
      row.append(el('span', 'tag', t('recheckFlagged')));
      const clearButton = el('button', 'button subtle small-button', t('clearRecheck'));
      clearButton.type = 'button';
      clearButton.addEventListener('click', async () => { checks[bookmark.id] = clearRecheckFlag(check); await chrome.storage.local.set({ checks }); renderHealth(); });
      actions.append(clearButton);
    } else {
      const markButton = el('button', 'button subtle small-button', t('markRecheck'));
      markButton.type = 'button';
      markButton.addEventListener('click', async () => { try { checks[bookmark.id] = markForRecheck(check); } catch { return; } await chrome.storage.local.set({ checks }); renderHealth(); });
      actions.append(markButton);
    }
    const remove = el('button', 'button subtle small-button', t('healthRemove'));
    remove.type = 'button';
    remove.addEventListener('click', () => removeCheckedBookmark(bookmark, remove));
    actions.append(remove);
  }
  row.append(actions);
}

function healthSelectionCopy() {
  const chosen = healthSelection.size;
  const split = healthDeleteSplit();
  const skipped = split.skipped;
  return language === 'zh'
    ? `已选 ${chosen} 条。可以删除 ${split.removable} 条。不能移动或删除的 ${skipped} 条会留着。一次最多删除 ${HEALTH_DELETE_LIMIT} 条。`
    : `${englishCount(chosen, 'bookmark')} selected. ${englishCount(split.removable, 'bookmark')} can be removed. ${englishCount(skipped, 'bookmark')} cannot be moved or removed and stay. At most ${HEALTH_DELETE_LIMIT} can be removed at a time.`;
}
function healthDeleteCandidates(pool = scopedBookmarks) {
  return pool.filter(item => {
    const state = checks[item.id]?.kind || checks[item.id]?.status;
    return healthSelection.has(item.id) && healthFilterKey(checks[item.id]) === 'failed';
  });
}
function healthDeleteSplit() {
  const chosen = healthDeleteCandidates();
  const skipped = chosen.filter(item => hasRule(item, 'protect')).length;
  return { selected: chosen.length, removable: chosen.length - skipped, skipped };
}
function healthScopeRecount() {
  const groups = findDuplicateGroups(scopedBookmarks);
  const summary = summarizeHealthResults(scopedBookmarks, checks);
  return {
    scope: scopedBookmarks.length,
    checks: summary.total,
    groups: groups.exact.length + groups.possible.length,
    suggestions: suggestions().length,
  };
}
function healthDeleteScopeCopy(split = healthDeleteSplit()) {
  const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
  return t('healthDeleteScope', { selected: phrase(split.selected), removable: phrase(split.removable), skipped: phrase(split.skipped) });
}
function healthDeleteDoneCopy(removed, skipped) {
  const recount = healthScopeRecount();
  const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
  return t('healthDeleteDone', {
    count: phrase(removed),
    skipped: phrase(skipped),
    scope: recount.scope,
    checks: recount.checks,
    groups: recount.groups,
  });
}
function healthDeleteRestoredCopy() {
  const recount = healthScopeRecount();
  return t('healthDeleteRestored', recount);
}
function renderHealth() {
  const container = $('#health-list');
  if (!hasBookmarkPermission) {
    empty(container, t('permissionBlockedHealth'));
    const banner = deniedPageLine();
    if (banner) container.append(el('div','small', banner));
    return;
  }
  const summary = summarizeHealthResults(scopedBookmarks, checks);
  const items = filterHealthResults(scopedBookmarks, checks, healthFilter);
  container.replaceChildren();
  const scopeName = libraryScopeName();
  const finishNode = $('#check-progress');
  const finishHeld = finishNode?.dataset.healthHold === '1' && finishNode.dataset.healthScope && finishNode.dataset.healthScope !== ($('#scope-select')?.value || 'all');
  let finishName = '';
  if (finishHeld) {
    try { finishName = JSON.parse(finishNode.dataset.healthProgress || 'null')?.scopeName || ''; } catch { finishName = ''; }
  }
  const scopeLine = finishName
    ? (language === 'zh'
      ? `这些结果属于「${scopeName}」。上面的结束行仍是「${finishName}」的检查，换范围不会改成这一范围。已保存的检查还在。`
      : `These results are for “${scopeName}”. The finish line above still belongs to “${finishName}”. Changing the folder does not rewrite it as this scope. Saved checks stay.`)
    : (language === 'zh'
      ? `这些结果属于「${scopeName}」。上面没有别的范围留下的结束行。已保存的检查还在。`
      : `These results are for “${scopeName}”. No finish line from another folder is still above. Saved checks stay.`);
  container.append(el('div','small', scopeLine));
  if (importNotice) {
    const importLine = el('p', 'small', bookmarkImportCopy(importNotice.change, [...importedBookmarkIds()].filter(id => allBookmarks.some(item => item.id === id) && newBookmarkSet.has(id)).length));
    importLine.id = 'health-import-notice';
    container.append(importLine);
  }
  container.append(el('div','small', t('healthKept')));
  const resume = healthResumeLine(summary.notChecked, language);
  if (resume && !controller) {
    const resumeLine = el('div', 'small', resume);
    resumeLine.id = 'health-resume';
    container.append(resumeLine);
  }
  const unread = scopedBookmarks.filter(bookmark => {
    const check = checks[bookmark.id];
    return check != null && !readableHealthCheck(check);
  }).length;
  const storedUnread = storageNotices.find(item => item.kind === 'checks-gone')?.count || 0;
  const unreadShown = Math.max(unread, storedUnread);
  if (unreadShown) container.append(el('div','small', language === 'zh' ? `${unreadShown} 条检查记录读不全，没有算进下面的结果。书签还在，可以再检查一次。` : `${englishCount(unreadShown, 'saved check')} could not be read, so ${unreadShown === 1 ? 'it is' : 'they are'} not in the counts below. The bookmarks stay. You can check ${unreadShown === 1 ? 'it' : 'them'} again.`));
  const partialChecks = scopedBookmarks.filter(bookmark => {
    const check = checks[bookmark.id];
    return check && typeof check === 'object' && typeof (check.kind || check.status) === 'string' && check.checkedAt != null && !Number.isFinite(Number(check.checkedAt));
  }).length;
  if (partialChecks) container.append(el('div','small', language === 'zh' ? `${partialChecks} 条检查记录缺了检查时间，结果还在，时间不显示。` : `${partialChecks} saved checks are missing when they were checked. The result stays. The time is not shown.`));
  if (!summary.total) {
    container.append(el('div','empty',t('noChecks')));
    appendEmptyLibraryGuide(container);
    return;
  }
  const filters = el('div','button-row health-filters');
  for (const [key, label] of [['all','healthFilterAll'],['failed','healthFilterFailed'],['ok','healthFilterOk'],['review','healthFilterReview'],['redirect','healthFilterRedirect'],['skipped','healthFilterSkipped'],['not-checked','healthFilterWaiting']]) {
    const button = el('button', key === healthFilter ? 'button primary small-button' : 'button subtle small-button', t(label));
    button.type = 'button';
    button.setAttribute('aria-pressed', key === healthFilter ? 'true' : 'false');
    button.addEventListener('click', () => { healthFilter = key; renderHealth(); });
    filters.append(button);
  }
  container.append(filters);
  const addedIds = importedBookmarkIds();
  items.sort((a, b) => Number(addedIds.has(b.id)) - Number(addedIds.has(a.id)));
  const healthListed = Math.min(items.length, HEALTH_LIST_LIMIT);
  const healthTotal = language === 'zh' ? items.length : englishCount(items.length, 'result');
  const countLine = el('div','small', t('healthCountLine', { shown: healthListed, total: healthTotal }));
  countLine.id = 'health-count';
  countLine.dataset.healthCounts = `${summary.ok}|${summary.failed}|${summary.review}|${summary.redirect}|${summary.skipped}|${summary.notChecked}`;
  container.append(countLine);
  const tally = el('div', 'small', t('healthScopeLine', {
    total: language === 'zh' ? summary.total : englishCount(summary.total, 'result'),
    filter: healthTotal
  }));
  tally.id = 'health-tally';
  container.append(tally);
  const phrase = (count, singular) => language === 'zh' ? count : englishCount(count, singular);
  const breakdown = el('div', 'small', t('healthBreakdown', {
    ok: phrase(summary.ok, 'result'),
    failed: phrase(summary.failed, 'result'),
    review: phrase(summary.review, 'result'),
    redirect: phrase(summary.redirect, 'result'),
    skipped: phrase(summary.skipped, 'result'),
    waiting: phrase(summary.notChecked, 'result'),
  }));
  breakdown.id = 'health-breakdown';
  container.append(breakdown);
  const next = el('div', 'small', t('healthNext'));
  next.id = 'health-next';
  container.append(next);
  const searchQuery = $('#search-input')?.value.trim() || '';
  if (healthFilter === 'failed' && searchQuery) {
    const searchHits = libraryListedPool().filter(bookmark => readableHealthCheck(checks[bookmark.id]) && healthFilterKey(checks[bookmark.id]) === 'failed');
    const searchLine = el('div', 'small', t('healthSearchFailed', {
      count: language === 'zh' ? items.length : englishCount(items.length, 'result'),
      search: language === 'zh' ? searchHits.length : englishCount(searchHits.length, 'result'),
    }));
    searchLine.id = 'health-search-failed';
    container.append(searchLine);
  }
  const failedItems = items.filter(item => healthFilterKey(checks[item.id]) === 'failed');
  if (failedItems.length) {
    container.append(el('div', 'small', t('healthDeleteCap', { max: HEALTH_DELETE_LIMIT })));
    const tools = el('div', 'button-row');
    const selectShown = el('button', 'button subtle small-button', t('healthDeleteShown'));
    selectShown.type = 'button';
    selectShown.id = 'health-select-listed';
    selectShown.addEventListener('click', () => {
      for (const item of failedItems.slice(0, HEALTH_LIST_LIMIT)) healthSelection.add(item.id);
      renderHealth();
    });
    const removeSelected = el('button', 'button subtle small-button', t('healthDeleteSelected'));
    removeSelected.type = 'button';
    removeSelected.id = 'health-delete-selected';
    removeSelected.addEventListener('click', () => removeCheckedBookmarks(removeSelected));
    const chosen = el('div', 'small', healthSelectionCopy());
    chosen.id = 'health-selection';
    tools.append(selectShown, removeSelected, chosen);
    container.append(tools);
  }
  if (!items.length) {
    container.append(el('div','empty', language === 'zh' ? '这个筛选下没有结果。点「全部结果」可以看到这次留下的检查。' : 'Nothing matches this filter. Choose “All results” to see the checks that stayed.'));
    return;
  }
  if (items.length > HEALTH_LIST_LIMIT) container.append(el('div','small',language === 'zh' ? `只列出前 ${HEALTH_LIST_LIMIT} 条。刚导入且已有结果的排在前面。上面的「这个筛选」是全部 ${items.length} 条，不是已经画出来的条数。换个筛选，或把上方范围改到更小的文件夹，可以看到其余的。` : `Only the first ${HEALTH_LIST_LIMIT} are listed. A just-imported bookmark with a result is listed first. “In this filter” above is all ${englishCount(items.length, 'result')}, not the rows drawn here. Change the filter, or pick a smaller folder above, to see the rest.`));
  const flaggedCount = items.filter(item=>isMarkedForRecheck(checks[item.id])).length;
  if (flaggedCount) container.append(el('div','small',`${flaggedCount} ${t('recheckCount')}`));
  for (const bookmark of items.slice(0, HEALTH_LIST_LIMIT)) {
    const { row } = bookmarkRow(bookmark); const check = checks[bookmark.id];
    const movedHere = history.find(entry => entry?.bookmarkId === bookmark.id && entry.fromPath && entry.toPath && !entry.undone && activitySettled(entry));
    if (movedHere) row.append(el('div','small health-after-move', language === 'zh' ? `这条刚从 ${movedHere.fromPath} 移到 ${movedHere.toPath}。结果还算在这一条上，不是旧目录里的另一条。` : `This one just moved from ${movedHere.fromPath} to ${movedHere.toPath}. The result still belongs to this bookmark, not to another one in the old folder.`));
    const plain = healthPlain(check);
    const code = check.httpStatus || (typeof check.status === 'number' ? check.status : null);
    const when = Number.isFinite(Number(check.checkedAt)) ? '' : (check.checkedAt != null ? (language === 'zh' ? ' · 检查时间读不全' : ' · check time could not be read') : '');
    const detail = el('div',`health-status ${plain.tone}`.trim(),`${plain.label}${code ? ` · HTTP ${code}` : ''}${when}`);
    row.append(detail);
    const extra = suggestReview(check) ? (language === 'zh' ? ' 连续几次都没打开，值得你自己再看一次。' : ' It failed on several different days, so it is worth another look.') : '';
    row.append(el('div','bookmark-description',plain.why + extra));
    healthActions(bookmark, check, row);
    container.append(row);
  }
}
function activityKind(entry) {
  const removed = entry.action === 'remove';
  const folderOnly = entry.action === 'remove-folder';
  const moved = !removed && !folderOnly && Boolean(entry.fromPath && entry.toPath);
  return { removed, folderOnly, moved };
}
function activitySettled(entry) {
  return [undefined, 'applied', 'undone'].includes(entry?.state);
}
function activityLine(entry) {
  const zh = language === 'zh';
  const when = Number.isFinite(entry.at) ? new Date(entry.at).toLocaleString() : '';
  const { removed, folderOnly, moved } = activityKind(entry);
  const readable = !entry?.unreadable && Boolean(entry && (entry.title || entry.bookmarkId || entry.url || entry.fromPath || entry.toPath || entry.action));
  const what = folderOnly
    ? t('emptyFolderRemoved', { title: entry.title || '' })
    : removed
    ? t('removed', { title: entry.title || '' })
    : moved
      ? (zh ? `移动了「${entry.title || ''}」` : `Moved “${entry.title || ''}”`)
      : readable
        ? (zh ? (entry.title || '一次确认过的操作') : (entry.title || 'A confirmed change'))
        : (zh ? '一条记录读不全' : 'One record could not be read');
  const where = folderOnly
    ? (zh ? `从 ${entry.fromPath || ''} 删掉这个空目录` : `Removed the empty folder from ${entry.fromPath || ''}`)
    : removed
    ? (zh ? `从 ${entry.fromPath || ''} 删除${entry.folderRemoved ? '。当时连同这个目录一起删掉，恢复只会放回这一条书签。' : ''}` : `Removed from ${entry.fromPath || ''}${entry.folderRemoved ? '. The folder went with it. Restore puts this bookmark back, not the folder.' : ''}`)
    : moved
      ? (zh ? `从 ${entry.fromPath} 到 ${entry.toPath}` : `From ${entry.fromPath} to ${entry.toPath}`)
      : '';
  let undo;
  if (entry.undone || entry.state === 'undone') undo = removed
    ? (zh ? '已经恢复，不能再恢复一次。' : 'Already restored. It cannot be restored again.')
    : (zh ? '已经撤销，不能再撤一次。' : 'Already undone. It cannot be undone again.');
  else if (!activitySettled(entry)) undo = removed
    ? (zh ? '删除结果还要对一下，所以这里先不恢复。书签可能已经删掉，也可能还在。请先看目录。' : 'The removal still needs a look, so restore waits. The bookmark may already be gone, or it may still be there. Look at the folder first.')
    : folderOnly
      ? (zh ? '删除结果还要对一下，所以这里先不放回。目录可能已经删掉，也可能还在。请先看原来的位置。' : 'The removal still needs a look, so putting the folder back waits. It may already be gone, or it may still be there. Look at the original place first.')
      : moved
        ? (zh ? '移动结果还要对一下，所以这里先不撤销。书签可能已经移走，也可能还在原地。请先看书签。' : 'The move still needs a look, so undo waits. The bookmark may already have moved, or it may still be where it was. Look at the bookmark first.')
        : (zh ? '结果还要对一下，所以这里先不撤销。书签没有因为这条记录被改动。' : 'The result still needs a look, so undo waits. This record did not change a bookmark.');
  else if (entry.undoBlocked) undo = removed
    ? (zh ? '书签已经不在这一行写的位置，或原来的文件夹不在了，所以不能再恢复。刚才没有放回。' : 'This bookmark is not where this row says, or that folder is gone, so it cannot be restored again. Nothing was put back.')
    : (zh ? '书签已经不在这一行写的位置，或目录改过了，所以不能再撤销。刚才没有移动。' : 'This bookmark is not where this row says, or the folder changed, so it cannot be undone again. Nothing was moved.');
  else if (folderOnly) undo = t('emptyFolderUndo');
  else if (removed) undo = zh ? '如果原来的文件夹还在，可以恢复这一条。目录改名了也可以。这里不会把删掉的目录建回来。搜索还留着的话，恢复后这条会重新出现在结果里。' : 'You can restore this bookmark if that folder is still there, even after a rename. This does not recreate a deleted folder. If a search is still showing, restoring lists this bookmark there again.';
  else if (moved) undo = zh ? '如果这条书签之后没被改过，可以撤销。目录改名后，原来的文件夹还在，也可以撤销。' : 'You can undo this if the bookmark has not changed since. A renamed folder can still take it back.';
  else undo = readable
    ? (zh ? '这条只是记录，不能在这里撤销。' : 'This row is only a record. It cannot be undone here.')
    : (zh ? '这条记录读不全，所以这里不能撤销。书签没有改动。' : 'This record could not be read, so it cannot be undone here. Bookmarks were not changed.');
  return { what, where, when, undo, moved, removed, folderOnly };
}

function activityUndoFacts() {
  const undoableEntry = entry => entry && !entry.undone && !entry.undoBlocked && activitySettled(entry) && (entry.action === 'remove' || entry.action === 'remove-folder' || Boolean(entry.fromPath && entry.toPath));
  const listed = history.slice(0, historyLimit);
  return {
    listed: listed.filter(undoableEntry).length,
    hidden: history.slice(historyLimit).filter(undoableEntry).length,
  };
}
function undoMismatchCopy(kind) {
  const remove = kind === 'remove';
  const lead = remove ? t('undoRemoveConflict') : t('undoConflict');
  const facts = protectedDeleteFacts();
  const rows = activityUndoFacts();
  const zh = language === 'zh';
  const scope = zh ? facts.scope : englishCount(facts.scope, 'bookmark');
  const listed = zh ? rows.listed : englishCount(rows.listed, 'row');
  const hidden = zh ? rows.hidden : englishCount(rows.hidden, 'row');
  const scopeLine = zh
    ? `当前范围现在 ${scope} 条。这一页列出的可以撤销 ${listed} 条。${rows.hidden ? `更早的 ${hidden} 条可以撤销，但还没列在这一页。` : '更早的记录里没有还能撤销的。'}`
    : `This folder now has ${scope}. This page lists ${listed} that can be undone.${rows.hidden ? ` ${hidden} that can be undone ${rows.hidden === 1 ? 'is' : 'are'} older and not listed on this page.` : ' No older row can still be undone.'}`;
  const importLine = importNotice
    ? (zh ? '这次导入仍不能整批撤销。' : 'This import still cannot be undone as a batch.')
    : '';
  return [lead, scopeLine, importLine].filter(Boolean).join(' ');
}
function activityUndoScopeCopy() {
  const savedScope = scopedBookmarks;
  const savedFolders = scopedFolders;
  if (suggestionJourney?.scopeId) {
    const scoped = scopeFromLoadedTree(suggestionJourney.scopeId);
    scopedBookmarks = scoped.bookmarks;
    scopedFolders = scoped.folders;
  }
  let facts;
  try { facts = protectedDeleteFacts(); }
  finally {
    if (suggestionJourney?.scopeId) {
      scopedBookmarks = savedScope;
      scopedFolders = savedFolders;
    }
  }
  const rows = activityUndoFacts();
  const scope = language === 'zh' ? facts.scope : englishCount(facts.scope, 'bookmark');
  const held = language === 'zh' ? facts.held : englishCount(facts.held, 'bookmark');
  const listed = language === 'zh' ? rows.listed : englishCount(rows.listed, 'row');
  const hidden = language === 'zh' ? rows.hidden : englishCount(rows.hidden, 'row');
  const hiddenLine = rows.hidden
    ? (language === 'zh'
      ? `更早的 ${hidden} 条可以撤销，但还没列在这一页。`
      : ` ${hidden} that can be undone ${rows.hidden === 1 ? 'is' : 'are'} older and not listed on this page.`)
    : (language === 'zh' ? '更早的记录里没有还能撤销的。' : ' No older row can still be undone.');
  const movedScope = suggestionJourney?.scopeId && suggestionJourney.scopeId !== ($('#scope-select')?.value || 'all');
  const started = suggestionJourney?.scope && (movedScope || suggestionJourney.kind === 'undone')
    ? (language === 'zh'
      ? `这句属于开始时的「${suggestionJourney.scope}」，不是现在下拉框里的范围。`
      : `This line belongs to “${suggestionJourney.scope}”, the folder when it started, not whatever the folder menu shows now.`)
    : '';
  const body = language === 'zh'
    ? `当前范围现在 ${scope} 条，其中 ${held} 条不能移动或删除。这一页列出的可以撤销 ${listed} 条。${hiddenLine}撤销只放回这一行，不能移动或删除的不会被撤销。`
    : `This folder now has ${scope}. ${held} cannot be moved or removed. This page lists ${listed} that can be undone.${hiddenLine} Undo puts back only this row. One that cannot be moved or removed is not undone.`;
  return started ? `${started} ${body}` : body;
}
function activityKeptCopy(kept, listed) {
  const hidden = Math.max(0, kept - listed);
  if (language === 'zh') {
    return hidden
      ? `还留着 ${kept} 条操作记录。这一页一条都没有列出，其中 ${hidden} 条本来就要再点一次才列出来。没有删掉，也没有改书签。重新允许访问后才能再看每一条。`
      : `还留着 ${kept} 条操作记录。这一页一条都没有列出。没有删掉，也没有改书签。重新允许访问后才能再看每一条。`;
  }
  const hiddenLine = hidden
    ? ` ${englishCount(hidden, 'record')} ${hidden === 1 ? 'needs another click before it is listed' : 'need another click before they are listed'}.`
    : '';
  const stay = kept === 1 ? 'stays' : 'stay';
  return `${englishCount(kept, 'activity record')} ${stay} on this device. This page lists none of them.${hiddenLine} Nothing was deleted, and no bookmark was changed. Allow bookmark access to see each one again.`;
}
function renderHistory() {
  const container = $('#activity-list');
  if (!hasBookmarkPermission) {
    container.replaceChildren();
    const kept = history.length;
    container.append(el('div','empty', t('permissionBlockedActivity')));
    const banner = deniedPageLine();
    if (banner) container.append(el('div','small', banner));
    if (kept) container.append(el('div','small activity-kept', activityKeptCopy(kept, Math.min(kept, historyLimit))));
    return;
  }
  if (!history.length) {
    const node = empty(container, t('noActivity'));
    appendEmptyLibraryGuide(node.parentElement);
    return;
  }
  container.replaceChildren();
  const scopeLine = el('div', 'small activity-undo-scope', activityUndoScopeCopy());
  scopeLine.id = 'activity-undo-scope';
  container.append(scopeLine);
  const shownHistory = history.slice(0, historyLimit);
  const batchButtons = new Set();
  for (const entry of shownHistory) {
    const batchId = entry?.searchBatchId;
    if (!batchId || batchButtons.has(batchId) || entry.undone || !activitySettled(entry)) continue;
    const members = shownHistory.filter(item => item?.searchBatchId === batchId && !item.undone && activitySettled(item));
    if (members.length < 2) continue;
    batchButtons.add(batchId);
    const kind = members[0].searchBatchKind === 'remove' ? 'remove' : 'move';
    const protectedCount = Number(members[0].searchBatchProtected) || 0;
    const button = el('button', 'button subtle small-button', t(kind === 'remove' ? 'searchBatchRestoreButton' : 'searchBatchUndoButton', { count: language === 'zh' ? members.length : englishCount(members.length, 'bookmark') }));
    button.type = 'button';
    button.addEventListener('click', () => undoSearchBatch(batchId, kind, protectedCount, button));
    container.append(button);
  }
  for (const entry of shownHistory) {
    const line = activityLine(entry);
    const row = el('div','bookmark-row'); if (entry.id && entry.id === recentActivityId) row.classList.add('just-confirmed');
    row.append(el('div','bookmark-icon','↶')); const main = el('div','bookmark-main');
    const title = el('div','bookmark-title',line.what);
    if (entry.id && entry.id === recentActivityId) title.append(el('span','tag just-now', t('justNow')));
    main.append(title);
    if (line.where) main.append(el('div','bookmark-path',line.where));
    main.append(el('div','bookmark-url',line.when));
    main.append(el('div','bookmark-description',line.undo));
    const importLine = entry.undone && entry.bookmarkId ? importActionLine(entry.action === 'remove' ? 'undo-remove' : 'undo-move', entry.bookmarkId) : '';
    if (importLine) main.append(el('div','bookmark-description import-undo-line', importLine));
    row.append(main);
    const settled = activitySettled(entry) && !entry.undoBlocked;
    if (line.folderOnly && settled) {
      const button = el('button','button subtle small-button', t(entry.undone ? 'alreadyUndone' : 'putFolderBack'));
      button.disabled = Boolean(entry.undone);
      button.addEventListener('click', () => undoEmptyFolder(entry, button));
      row.append(button);
    } else if (line.removed && settled) {
      const button = el('button','button subtle small-button', t(entry.undone ? 'restored' : 'restore'));
      button.disabled = Boolean(entry.undone);
      button.addEventListener('click', () => undoRemoval(entry, button));
      row.append(button);
    } else if (line.moved && settled) {
      const button = el('button','button subtle small-button',t(entry.undone ? 'alreadyUndone' : 'undo')); button.disabled = Boolean(entry.undone);
      button.addEventListener('click',()=>undoMove(entry,button)); row.append(button);
    }
    container.append(row);
  }
  if (history.length > historyLimit) {
    const open = history.filter(item => !activitySettled(item)).length;
    const openLine = open
      ? (language === 'zh'
        ? `其中 ${open} 条结果还没对完，这些会一直留着，不会被新记录挤掉。`
        : `${open} still need a result. Those stay and are not dropped for a new row.`)
      : (language === 'zh' ? '已经做完的才会被新记录挤掉。' : 'Only a finished row is dropped for a new one.');
    container.append(el('div','small', language === 'zh'
      ? `还有 ${history.length - historyLimit} 条更早的记录没列在这一页。最多留下 500 条。${openLine}最新的在最上面。还没对完的不会出现撤销。已经做完的，从最新的开始撤销。书签已经不在这一行写的位置时，撤销会被拒绝。`
      : `${history.length - historyLimit} older records are not on this page. At most 500 are kept. ${openLine} The newest is at the top. A row that still needs a result has no undo. Undo a finished row from the newest one. If the bookmark is not where that row says, undo is refused.`));
    const button=el('button','load-more',`${t('loadMore')} (${historyLimit} / ${history.length})`);
    button.addEventListener('click',()=>{historyLimit+=100;renderHistory();});
    container.append(button);
  }
}
function render() {
  $('#workspace').classList.remove('workspace-pending');
  if ($('#workspace').hidden) return;
  const summary = $('#summary');
  summary.replaceChildren();
  if (hasBookmarkPermission) summary.append(addStat(t('bookmarks'),scopedBookmarks.length,'◫'),addStat(t('folders'),scopedFolders.length,'▤'),addStat(t('duplicates'),(view === 'library' ? findDuplicates(scopedBookmarks) : findDuplicateGroups(scopedBookmarks).exact).length,'≋'),addStat(t('recent'),scopedBookmarks.filter(item => newBookmarkSet.has(item.id)).length,'✦'));
  $('#suggestion-count').textContent = hasBookmarkPermission && (view === 'organize' || view === 'inbox') ? String(suggestions().length) : ($('#suggestion-count').textContent || '0');
  if (view === 'library') renderLibrary(); if (view === 'organize') renderOrganize(); if (view === 'health') renderHealth(); if (view === 'activity') renderHistory(); if (view === 'duplicates') renderDuplicates(); if (view === 'inbox') renderInbox(); renderQuickAdd();
}
async function withMetadataLock(callback) {
  if (!navigator.locks?.request) throw new Error('lock unavailable');
  return navigator.locks.request('bookmark-companion-metadata',callback);
}
async function lockMutation(callback) {
  if (!navigator.locks?.request) throw new Error('lock unavailable');
  return navigator.locks.request('bookmark-companion-mutation',{ifAvailable:true},async lock=>{
    if (!lock) throw new Error('busy');
    const latest = await chrome.storage.local.get({protectionRules:{}}); protectionRules = storedRules(latest.protectionRules);
    return callback();
  });
}
function protectedMoveTargetsLeftOut(bookmark) {
  const offered = new Set(allFolders.filter(item => !item.managed && !hasRule(item, 'protect') && item.id !== bookmark?.parentId).map(item => item.id));
  return allFolders.filter(item => !item.managed && item.id !== bookmark?.parentId && !offered.has(item.id) && hasRule(item, 'protect'));
}
function protectedMoveLeftOutCopy(bookmark) {
  const left = protectedMoveTargetsLeftOut(bookmark);
  if (!left.length) return '';
  const named = left.map(folder => {
    const twins = allFolders.filter(item => item.path === folder.path);
    if (twins.length < 2) return language === 'zh' ? `「${folder.path || folder.title}」` : `“${folder.path || folder.title}”`;
    const place = twins.findIndex(item => item.id === folder.id);
    const which = language === 'zh'
      ? ['第一个', '第二个', '第三个'][place] || `第 ${place + 1} 个`
      : ['The first', 'The second', 'The third'][place] || `Number ${place + 1}`;
    return language === 'zh'
      ? `${which}「${folder.path || folder.title}」`
      : `${which} “${folder.path || folder.title}”`;
  });
  const name = named.length === 1
    ? named[0]
    : (language === 'zh' ? named.join('、') : named.join(', '));
  return t(named.length === 1 ? 'moveProtectedLeftOut' : 'moveProtectedLeftOutMany', { folder: name, count: named.length });
}
function libraryMoveTargets(bookmark) {
  return allFolders.filter(item => !item.managed && !hasRule(item, 'protect') && item.id !== bookmark.parentId);
}
function fillLibraryMoveOptions(select, bookmark) {
  if (select.dataset.moveReady === '1') return;
  const chosen = select.value;
  const extra = [...select.options].filter(option => option.value && option.dataset.added === '1');
  const stay = el('option', '', language === 'zh' ? '移到另一个目录' : 'Move to another folder');
  stay.value = '';
  select.replaceChildren(stay);
  for (const folder of libraryMoveTargets(bookmark)) {
    const option = el('option', '', folder.path);
    option.value = folder.id;
    select.append(option);
  }
  for (const option of extra) select.append(option);
  select.dataset.moveReady = '1';
  if (chosen && [...select.options].some(option => option.value === chosen)) select.value = chosen;
}
function releaseLibraryMoveOptions(select) {
  if (select.dataset.moveReady !== '1') return;
  const stay = el('option', '', language === 'zh' ? '移到另一个目录' : 'Move to another folder');
  stay.value = '';
  select.replaceChildren(stay);
  delete select.dataset.moveReady;
}
function libraryMoveControl(bookmark) {
  const actions = el('div');
  const select = el('select', 'move-select');
  select.setAttribute('aria-label', t('manual'));
  const stay = el('option', '', language === 'zh' ? '移到另一个目录' : 'Move to another folder');
  stay.value = '';
  select.append(stay);
  const leftOutCopy = protectedMoveLeftOutCopy(bookmark);
  if (leftOutCopy) actions.append(el('p', 'small move-left-out', leftOutCopy));
  const open = () => fillLibraryMoveOptions(select, bookmark);
  select.addEventListener('pointerdown', open);
  select.addEventListener('mousedown', open);
  select.addEventListener('keydown', open);
  select.addEventListener('focus', open);
  select.addEventListener('change', () => {
    fillLibraryMoveOptions(select, bookmark);
    const folderId = select.value;
    select.value = '';
    releaseLibraryMoveOptions(select);
    if (folderId) moveBookmark(bookmark, folderId, select);
  });
  actions.append(select);
  return actions;
}

async function renameLibraryFolder(folder, button) {
  if (operationActive || !folder) return;
  if (folder.managed || hasRule(folder, 'protect')) return toast(language === 'zh' ? '这个目录不能改名。这次没有改。' : 'This folder cannot be renamed. Nothing was changed.');
  const host = button.parentElement;
  let input = host?.querySelector('[data-folder-rename]');
  if (!input) {
    input = el('input');
    input.type = 'text';
    input.maxLength = 80;
    input.value = folderRenameDrafts.get(folder.id) ?? (folder.title || '');
    input.dataset.folderRename = folder.id;
    input.setAttribute('aria-label', language === 'zh' ? '目录新名字' : 'New folder name');
    input.addEventListener('input', () => folderRenameDrafts.set(folder.id, input.value));
    button.before(input);
    folderRenameDrafts.set(folder.id, input.value);
    input.focus();
    return;
  }
  folderRenameDrafts.set(folder.id, input.value);
  const nextTitle = String(input.value || '').trim().slice(0, 80);
  if (!nextTitle) return toast(language === 'zh' ? '先写下目录名。这次没有改。' : 'Type a folder name first. Nothing was changed.');
  let currentFolder = folder;
  let siblingFolders = allFolders;
  let liveBookmarks = allBookmarks;
  try {
    const live = flattenBookmarks(await chrome.bookmarks.getTree());
    const found = live.folders.find(item => item.id === folder.id);
    if (found) currentFolder = found;
    siblingFolders = live.folders;
    liveBookmarks = live.bookmarks;
  } catch { /* the confirm path checks the live tree again */ }
  if (siblingFolders.some(item => item.id !== currentFolder.id && item.parentId === currentFolder.parentId && (item.title || '').trim() === nextTitle)) {
    return toast(language === 'zh' ? '旁边已经有这个名字。这次没有改。' : 'A folder beside it already has this name. Nothing was changed.');
  }
  if (nextTitle === (currentFolder.title || '').trim()) return toast(language === 'zh' ? '名字没变。这次没有改。' : 'That is already the name. Nothing was changed.');
  const inside = liveBookmarks.filter(item => item.parentId === currentFolder.id).length;
  const nested = siblingFolders.filter(item => item.parentId === currentFolder.id).length;
  const ask = language === 'zh'
    ? `只改这个目录的名字。里面 ${inside} 条书签和 ${nested} 个子目录还在原来的位置。`
    : `Only this folder name changes. ${inside} bookmark${inside === 1 ? '' : 's'} and ${nested} folder${nested === 1 ? '' : 's'} inside stay where they are.`;
  if (!(await confirmAction({
    title: language === 'zh' ? '重命名这个目录？' : 'Rename this folder?',
    body: ask,
    rows: [
      { label: language === 'zh' ? '现在' : 'Now', value: currentFolder.title || currentFolder.path },
      { label: language === 'zh' ? '改为' : 'To', value: nextTitle },
      { label: language === 'zh' ? '位置' : 'Path', value: currentFolder.path },
    ],
  }))) return toast(t('canceled'));
  button.disabled = true;
  operationActive = true;
  try {
    await lockMutation(async () => {
      const live = flattenBookmarks(await chrome.bookmarks.getTree());
      const liveFolders = new Map(live.folders.map(item => [item.id, item]));
      const current = liveFolders.get(folder.id);
      if (!current || current.managed || current.path !== folder.path || effectiveRules(current, liveFolders, protectionRules).protect) throw new Error('gone');
      if ([...liveFolders.values()].some(item => item.id !== current.id && item.parentId === current.parentId && (item.title || '').trim() === nextTitle)) throw new Error('taken');
      await chrome.bookmarks.update(current.id, { title: nextTitle });
    });
    folderRenameDrafts.delete(folder.id);
    await refresh();
    toast(language === 'zh' ? `已改名为「${nextTitle}」。里面的书签还在。` : `Renamed to “${nextTitle}”. The bookmarks inside stayed.`);
  } catch (error) {
    const taken = String(error?.message || error) === 'taken';
    toast(taken
      ? (language === 'zh' ? '旁边已经有这个名字。这次没有改。' : 'A folder beside it already has this name. Nothing was changed.')
      : (language === 'zh' ? '这个目录已经不在，或不能改名。这次没有改。' : 'That folder is gone or cannot be renamed. Nothing was changed.'));
    await refresh();
  } finally {
    operationActive = false;
    if (button.isConnected) button.disabled = false;
  }
}
async function deleteLibraryFolder(folder, button) {
  if (operationActive || !folder) return;
  if (folder.managed || hasRule(folder, 'protect')) return toast(language === 'zh' ? '这个目录不能删除。这次没有删。' : 'This folder cannot be deleted. Nothing was deleted.');
  let chain = [];
  let liveFolder = null;
  let bookmarkCount = 0;
  try {
    const tree = await chrome.bookmarks.getSubTree(folder.id);
    const node = tree?.[0];
    if (!node || node.url || node.unmodifiable) throw new Error('gone');
    const live = flattenBookmarks(await chrome.bookmarks.getTree());
    const liveFolders = new Map(live.folders.map(item => [item.id, item]));
    liveFolder = liveFolders.get(folder.id);
    if (!liveFolder || liveFolder.managed || liveFolder.path !== folder.path || effectiveRules(liveFolder, liveFolders, protectionRules).protect) throw new Error('gone');
    const countNode = current => {
      let bookmarks = 0;
      let folders = current.id === folder.id ? 0 : 1;
      for (const child of current.children || []) {
        if (child.url) bookmarks += 1;
        else {
          const nested = countNode(child);
          bookmarks += nested.bookmarks;
          folders += nested.folders;
        }
      }
      return { bookmarks, folders };
    };
    const counted = countNode(node);
    bookmarkCount = counted.bookmarks;
    chain = counted;
  } catch {
    return toast(language === 'zh' ? '这个目录已经不在。这次没有删。' : 'That folder is no longer here. Nothing was deleted.');
  }
  const empty = bookmarkCount === 0;
  const title = empty
    ? (language === 'zh' ? '删除这个空目录？' : 'Delete this empty folder?')
    : (language === 'zh' ? '删除这个目录和里面的书签？' : 'Delete this folder and the bookmarks inside?');
  const body = empty
    ? (language === 'zh'
      ? `「${liveFolder.title || liveFolder.path}」里面没有书签。${chain.folders ? `里面 ${chain.folders} 个空目录会一起删掉。` : ''}确认后才会删。`
      : `“${liveFolder.title || liveFolder.path}” has no bookmarks.${chain.folders ? ` ${chain.folders} empty folder${chain.folders === 1 ? '' : 's'} inside go with it.` : ''} It is deleted only after you continue.`)
    : (language === 'zh'
      ? `这会删掉「${liveFolder.title || liveFolder.path}」和里面的 ${bookmarkCount} 条书签${chain.folders ? `、${chain.folders} 个子目录` : ''}。这些书签不会挪到别处。确认后才会删。`
      : `This deletes “${liveFolder.title || liveFolder.path}” and the ${bookmarkCount} bookmark${bookmarkCount === 1 ? '' : 's'} inside${chain.folders ? `, plus ${chain.folders} folder${chain.folders === 1 ? '' : 's'}` : ''}. Those bookmarks are not moved somewhere else. Nothing is deleted until you continue.`);
  if (!(await confirmAction({
    title,
    body,
    rows: [
      { label: language === 'zh' ? '目录' : 'Folder', value: liveFolder.path },
      { label: language === 'zh' ? '书签' : 'Bookmarks', value: String(bookmarkCount) },
    ],
  }))) return toast(t('canceled'));
  button.disabled = true;
  operationActive = true;
  let removedIds = [];
  try {
    await withMetadataLock(() => lockMutation(async () => {
      const again = await chrome.bookmarks.getSubTree(folder.id);
      const node = again?.[0];
      if (!node || node.url) throw new Error('gone');
      const recount = current => (current.children || []).reduce((sum, child) => sum + (child.url ? 1 : recount(child)), 0);
      if (recount(node) !== bookmarkCount) throw new Error('changed');
      const live = flattenBookmarks(again);
      const nestedIds = new Set([liveFolder.id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const item of live.folders) {
          if (!nestedIds.has(item.id) && nestedIds.has(item.parentId)) { nestedIds.add(item.id); grew = true; }
        }
      }
      const folderIds = nestedIds;
      const inside = bookmarkCount ? live.bookmarks.filter(item => folderIds.has(item.parentId)) : [];
      if (inside.length !== bookmarkCount) throw new Error('changed');
      const stored = await chrome.storage.local.get({ history: [] });
      const prior = Array.isArray(stored.history) ? stored.history : [];
      let unresolved = prior.filter(item => !item || ![undefined, 'applied', 'undone'].includes(item.state)).length;
      if (unresolved + inside.length > 500) throw new Error('history full');
      const kept = [];
      for (const item of prior) {
        if (!item || ![undefined, 'applied', 'undone'].includes(item.state)) { kept.push(item); unresolved -= 1; }
        else if (kept.length + unresolved < 500 - inside.length) kept.push(item);
      }
      const entries = inside.map(bookmark => {
        const removedMeta = metadata[bookmark.id];
        const savedCheck = readableHealthCheck(checks[bookmark.id]) ? checks[bookmark.id] : null;
        return {
          id: crypto.randomUUID(), action: 'remove', bookmarkId: bookmark.id, title: bookmark.title, url: bookmark.url,
          fromId: bookmark.parentId, fromIndex: bookmark.index, fromPath: bookmark.path, at: Date.now(), undone: false, state: 'pending',
          removedMeta: removedMeta && typeof removedMeta === 'object' ? removedMeta : null,
          linkCheck: savedCheck,
        };
      });
      history = [...entries, ...kept];
      await chrome.storage.local.set({ history });
      await chrome.bookmarks.removeTree(node.id);
      for (const bookmark of inside) dropRemovedLocal(bookmark.id);
      history = history.map(item => entries.some(entry => entry.id === item.id) ? { ...item, state: 'applied' } : item);
      await chrome.storage.local.set({ history, checks });
      if (entries.some(entry => entry.removedMeta)) {
        const stored = await chrome.storage.local.get({ metadata: {} });
        const next = { ...storedObject(stored.metadata) };
        for (const bookmark of inside) delete next[bookmark.id];
        metadata = next;
        await chrome.storage.local.set({ metadata: next });
      }
      removedIds = inside.map(bookmark => bookmark.id);
      if (entries[0]) recentActivityId = entries[0].id;
    }));
    clearTimeout(refreshTimer);
    await refresh();
    const recordLine = language === 'zh'
      ? `操作记录记下 ${removedIds.length} 条。笔记没有留在已删的书签上。`
      : `${removedIds.length === 1 ? '1 record was written' : removedIds.length + ' records were written'}. Notes did not stay on the deleted bookmarks.`;
    toast(empty
      ? (language === 'zh' ? `已删除空目录「${liveFolder.title}」。` : `Deleted the empty folder “${liveFolder.title}”.`)
      : (language === 'zh'
        ? `已删除「${liveFolder.title}」。里面 ${bookmarkCount} 条书签一起删了，没有挪走。${recordLine}`
        : `Deleted “${liveFolder.title}”. ${bookmarkCount} bookmark${bookmarkCount === 1 ? '' : 's'} inside went with it and were not moved. ${recordLine}`));
  } catch {
    toast(language === 'zh' ? '这个目录已经变了或不在了。这次没有删。' : 'That folder changed or is gone. Nothing was deleted.');
    await refresh();
  } finally {
    operationActive = false;
    if (button.isConnected) button.disabled = false;
  }
}
async function createSearchFolder(name, parentId) {
  const title = String(name || '').trim().slice(0, 80);
  if (!title) return null;
  const parent = allFolders.find(item => item.id === parentId && !item.managed && !hasRule(item, 'protect'));
  if (!parent) return null;
  return lockMutation(async () => {
    const live = flattenBookmarks(await chrome.bookmarks.getTree());
    const liveFolders = new Map(live.folders.map(item => [item.id, item]));
    const liveParent = liveFolders.get(parent.id);
    if (!liveParent || liveParent.managed || liveParent.path !== parent.path || effectiveRules(liveParent, liveFolders, protectionRules).protect) return null;
    const created = await chrome.bookmarks.create({ parentId: liveParent.id, title });
    return created?.id || null;
  });
}
async function moveSearchResults(shown, button, options = {}) {
  if (operationActive || !Array.isArray(shown) || !shown.length) return;
  const protectedRows = shown.filter(bookmark => hasRule(bookmark, 'protect'));
  const movable = shown.filter(bookmark => !bookmark.managed && !hasRule(bookmark, 'protect'));
  const protectedCount = language === 'zh' ? protectedRows.length : englishCount(protectedRows.length, 'bookmark');
  if (!movable.length) {
    if (!protectedRows.length) return toast(t('libraryMoveNone'));
    return toast(t('searchMoveNone', { protected: protectedCount }));
  }
  const creating = Object.prototype.hasOwnProperty.call(options, 'createName');
  const folderTitle = creating ? String(options.createName || '').trim().slice(0, 80) : '';
  let folderId = '';
  if (creating) {
    if (!folderTitle) return toast(t('searchMoveNewFolderNeed'));
    const scopeId = $('#scope-select')?.value;
    const parentId = scopeId && scopeId !== 'all' ? scopeId : '1';
    if (allFolders.some(item => item.parentId === parentId && (item.title || '').trim() === folderTitle)) return toast(t('searchMoveFolderTaken'));
  } else {
    const select = el('select', 'move-select');
    select.id = 'search-move-folder';
    const stay = el('option', '', language === 'zh' ? '选择目标目录' : 'Choose a folder');
    stay.value = '';
    select.append(stay);
    for (const folder of allFolders.filter(item => !item.managed && !hasRule(item, 'protect'))) {
      const option = el('option', '', folder.path);
      option.value = folder.id;
      select.append(option);
    }
    if (select.options.length < 2 && !shown.some(item => protectedMoveTargetsLeftOut(item).length)) return toast(t('moveTargetMissing'));
    const host = button.parentElement;
    if (!host?.querySelector('#search-move-folder')) button.after(select);
    const picker = host.querySelector('#search-move-folder');
    if (!picker.dataset.keys) {
      picker.dataset.keys = '1';
      picker.addEventListener('keydown', event => {
        if (event.key === 'Enter' && picker.value) {
          event.preventDefault();
          moveSearchResults(shown, button);
          return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
        const choices = [...picker.options].map((option, index) => index).filter(index => picker.options[index].value);
        if (!choices.length) return;
        event.preventDefault();
        const current = choices.indexOf(picker.selectedIndex);
        const next = event.key === 'Home' || event.key === 'ArrowUp' ? choices[0]
          : choices[choices.length - 1];
        picker.selectedIndex = next;
      });
    }
    if (!picker.value) {
      picker.focus();
      return toast(language === 'zh' ? '先选一个目标目录。这次没有移动。' : 'Choose a destination folder first. Nothing was moved.');
    }
    folderId = picker.value;
    picker.value = '';
  }
  const ready = movable.filter(bookmark => bookmark.parentId !== folderId && !hasRule(bookmark, 'protect'));
  const already = creating ? 0 : movable.filter(bookmark => bookmark.parentId === folderId && !hasRule(bookmark, 'protect')).length;
  if (!ready.length) return toast(t('moveSameFolder'));
  const previewCount = Math.min(ready.length, 8);
  const body = [
    t('searchMoveBody', {
      movable: language === 'zh' ? ready.length : englishCount(ready.length, 'bookmark'),
      protected: protectedCount,
      shown: previewCount,
      hidden: Math.max(0, ready.length - previewCount),
    }),
    creating ? (language === 'zh' ? `先在当前目录里新建「${folderTitle}」，再把这些书签移进去。` : `This first makes “${folderTitle}” in the current folder, then moves these bookmarks into it.`) : '',
    already ? (language === 'zh' ? `另外 ${already} 条已经在这个目录，不会再移动。` : `${englishCount(already, 'bookmark')} already in that folder stays.`) : '',
  ].filter(Boolean).join('\n');
  if (!(await confirmAction({
    title: t('searchMoveTitle'),
    titleKey: 'searchMoveTitle',
    body,
    bodyKey: 'searchMoveBody',
    bodyArgs: { movable: ready.length, protected: protectedRows.length, shown: previewCount, hidden: Math.max(0, ready.length - previewCount), already },
    rows: [
      ...ready.slice(0, previewCount).map(bookmark => ({ label: t('titleLabel'), labelKey: 'titleLabel', value: `${bookmark.title}\n${bookmark.path}` })),
      ...protectedRows.slice(0, 3).map(bookmark => ({ label: t('duplicateProtectedRow'), labelKey: 'duplicateProtectedRow', value: `${bookmark.title}\n${bookmark.path}` })),
    ],
  }))) return toast(t('canceled'));
  if (creating) {
    const scopeId = $('#scope-select')?.value;
    const parentId = scopeId && scopeId !== 'all' ? scopeId : '1';
    if (allFolders.some(item => item.parentId === parentId && (item.title || '').trim() === folderTitle)) return toast(t('searchMoveFolderTaken'));
    try {
      folderId = await createSearchFolder(folderTitle, parentId);
    } catch {
      folderId = '';
    }
    if (!folderId) return toast(t('moveTargetMissing'));
    await refresh();
  }
  const expectedPath = allFolders.find(item => item.id === folderId)?.path || '';
  if (!expectedPath) return toast(t('moveTargetMissing'));
  let moved = 0;
  let stopped = '';
  let renamed = false;
  const searchBatchId = crypto.randomUUID();
  const searchBatchProtected = protectedRows.length;
  moveBookmark.skipConfirm = true;
  moveBookmark.searchBatch = { id: searchBatchId, protected: searchBatchProtected };
  try {
  for (const bookmark of ready) {
    const before = history[0]?.id || '';
    const toastNode = $('#toast');
    if (toastNode) delete toastNode.dataset.toastReason;
    const destination = allFolders.find(item => item.id === folderId);
    if (!destination || hasRule(destination, 'protect')) {
      stopped = t('moveTargetMissing');
      renamed = false;
      break;
    }
    try {
      const live = flattenBookmarks(await chrome.bookmarks.getTree());
      const liveFolder = live.folders.find(item => item.id === folderId);
      if (!liveFolder) {
        stopped = t('moveTargetMissing');
        renamed = false;
        break;
      }
      if (liveFolder.path !== expectedPath) {
        stopped = t('searchMoveFolderRenamed', { moved, protected: language === 'zh' ? protectedRows.length : englishCount(protectedRows.length, 'bookmark') });
        renamed = true;
        break;
      }
    } catch {
      stopped = t('moveTargetMissing');
      break;
    }
    await moveBookmark(bookmark, folderId, button);
    const entry = history[0];
    if (!entry || entry.id === before || entry.bookmarkId !== bookmark.id || entry.state !== 'applied' || entry.undone) {
      stopped = $('#toast')?.textContent || '';
      renamed = $('#toast')?.dataset.toastReason === 'folder-renamed';
      break;
    }
    moved += 1;
    await refresh();
  }
  const query = $('#search-input')?.value.trim() || '';
  const stayed = language === 'zh' ? protectedRows.length : englishCount(protectedRows.length, 'bookmark');
  if (moved) {
    const movedIds = new Set(ready.slice(0, moved).map(bookmark => bookmark.id));
    for (const id of movedIds) libraryPageSelection.delete(id);
  }
  const missing = Boolean(stopped) && !renamed && !moved;
  if (moved && moved === ready.length) {
    toast([t('searchMoveDone', { moved, left: protectedCount }), searchMoveRecountCopy(query, { moved, stayed: protectedRows.length, undone: false })].filter(Boolean).join(' '), { key: 'searchMoveRecount', args: { moved, stayed: protectedRows.length, undone: false, query } });
  }
  else if (moved) toast([renamed ? t('searchMoveFolderRenamed', { moved, protected: stayed }) : t('searchMoveStopped', { moved, protected: stayed }), searchMoveRecountCopy(query, { moved, stayed: protectedRows.length, undone: false })].filter(Boolean).join(' '), { key: 'searchMoveRecount', args: { moved, stayed: protectedRows.length, undone: false, query, stopped: true, renamed } });
  else if (renamed) toast(t('searchMoveFolderRenamed', { moved, protected: stayed }));
  else if (missing) toast(t('moveTargetMissing'), { key: 'moveTargetMissing' });
  else if (!stopped) toast(t('searchMoveNone', { protected: protectedCount }));
  } finally { moveBookmark.skipConfirm = false; moveBookmark.searchBatch = null; }
}

function removalCarry(bookmark) {
  const removedMeta = metadata[bookmark.id];
  const savedCheck = readableHealthCheck(checks[bookmark.id]) ? checks[bookmark.id] : null;
  return {
    removedMeta: removedMeta && typeof removedMeta === 'object' ? removedMeta : null,
    linkCheck: savedCheck,
  };
}
function dropRemovedLocal(bookmarkId) {
  if (checks[bookmarkId]) delete checks[bookmarkId];
  if (metadata[bookmarkId]) delete metadata[bookmarkId];
}

async function tagSearchResults(shown, button, rawTag) {
  if (operationActive || !Array.isArray(shown) || !shown.length) return;
  const tag = String(rawTag || '').trim();
  if (!tag) return toast(t('searchTagNeed'), { key: 'searchTagNeed' });
  if (tag.length > 40) return toast(t('searchTagLong'), { key: 'searchTagLong' });
  const protectedRows = shown.filter(bookmark => hasRule(bookmark, 'protect') || bookmark.managed);
  const openRows = shown.filter(bookmark => !bookmark.managed && !hasRule(bookmark, 'protect'));
  const protectedCount = language === 'zh' ? protectedRows.length : englishCount(protectedRows.length, 'bookmark');
  if (!openRows.length) return toast(t('searchTagNone', { protected: protectedCount }));
  const key = tag.toLocaleLowerCase();
  const ready = openRows.filter(bookmark => {
    const tags = metadata[bookmark.id]?.tags;
    return !(Array.isArray(tags) && tags.some(item => String(item).toLocaleLowerCase() === key));
  });
  const already = openRows.length - ready.length;
  if (!ready.length) return toast(t('searchTagDone', {
    tag,
    added: 0,
    already: language === 'zh' ? already : englishCount(already, 'bookmark'),
    left: protectedCount,
  }));
  if (ready.length > HEALTH_DELETE_LIMIT) return toast(t('searchTagTooMany', { count: ready.length, max: HEALTH_DELETE_LIMIT }), { key: 'searchTagTooMany', args: { count: ready.length, max: HEALTH_DELETE_LIMIT } });
  const preview = addSharedTag(ready.map(bookmark => metadata[bookmark.id]), tag);
  if (!preview.ok) return toast(preview.reason === 'too-many' ? t('searchTagFull') : t('searchTagLong'), { key: preview.reason === 'too-many' ? 'searchTagFull' : 'searchTagLong' });
  const previewCount = Math.min(ready.length, 8);
  const alreadyPhrase = language === 'zh' ? already : englishCount(already, 'bookmark');
  const alreadyVerb = already === 1 ? 'has' : 'have';
  const body = t('searchTagBody', {
    tag,
    ready: language === 'zh' ? ready.length : englishCount(ready.length, 'bookmark'),
    already: alreadyPhrase,
    alreadyVerb,
    protected: protectedCount,
    shown: previewCount,
    hidden: Math.max(0, ready.length - previewCount),
    max: HEALTH_DELETE_LIMIT,
  });
  if (!(await confirmAction({
    title: t('searchTagTitle'),
    titleKey: 'searchTagTitle',
    body,
    bodyKey: 'searchTagBody',
    bodyArgs: { tag, ready: ready.length, already, alreadyVerb, protected: protectedRows.length, shown: previewCount, hidden: Math.max(0, ready.length - previewCount), max: HEALTH_DELETE_LIMIT, scopeId: $('#scope-select')?.value || 'all', scope: libraryScopePath() },
    rows: ready.slice(0, previewCount).map(bookmark => ({ label: t('titleLabel'), labelKey: 'titleLabel', value: bookmark.title })),
  }))) return toast(t('canceled'));
  if (operationActive) return;
  const savedScope = searchTagOpenedScope || '';
  const scopeNow = $('#scope-select')?.value || 'all';
  const heldRows = searchTagOpenedRows;
  searchTagOpenedScope = '';
  searchTagOpenedRows = null;
  const currentReady = savedScope && savedScope !== scopeNow ? (heldRows || ready) : ready;
  if (!currentReady.length) return toast(t('searchTagNone', { protected: language === 'zh' ? (current?.protected || 0) : englishCount(current?.protected || 0, 'bookmark') }), { key: 'searchTagNone' });
  if (currentReady.length > HEALTH_DELETE_LIMIT) return toast(t('searchTagTooMany', { count: currentReady.length, max: HEALTH_DELETE_LIMIT }), { key: 'searchTagTooMany', args: { count: currentReady.length, max: HEALTH_DELETE_LIMIT } });
  const againPreview = addSharedTag(currentReady.map(bookmark => metadata[bookmark.id]), tag);
  if (!againPreview.ok) return toast(againPreview.reason === 'too-many' ? t('searchTagFull') : t('searchTagLong'), { key: againPreview.reason === 'too-many' ? 'searchTagFull' : 'searchTagLong' });
  button.disabled = true;
  operationActive = true;
  try {
    await withMetadataLock(async () => {
      const stored = await chrome.storage.local.get({ metadata: {} });
      const next = { ...storedObject(stored.metadata) };
      const again = addSharedTag(currentReady.map(bookmark => next[bookmark.id]), tag);
      if (!again.ok) throw new Error(again.reason);
      currentReady.forEach((bookmark, index) => { next[bookmark.id] = again.entries[index]; });
      await chrome.storage.local.set({ metadata: next });
      metadata = next;
    });
    const addedIds = currentReady.map(bookmark => bookmark.id);
    const facts = searchTagDoneFacts(addedIds, tag);
    const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
    toast([t('searchTagDone', { tag, added: phrase(facts.added), already: phrase(facts.already), left: phrase(facts.left) }), tagSearchRecountCopy($('#search-input')?.value.trim() || '')].filter(Boolean).join(' '), { key: 'searchTagDone', args: { tag, ids: addedIds } });
    render();
  } catch (error) {
    button.disabled = false;
    toast(error?.message === 'too-many' ? t('searchTagFull') : error?.message === 'too-long' ? t('searchTagLong') : storageFailureText(error));
  } finally { operationActive = false; }
}

async function removeSearchResults(shown, button) {
  if (operationActive || !Array.isArray(shown) || !shown.length) return;
  const protectedRows = shown.filter(bookmark => hasRule(bookmark, 'protect'));
  const removable = shown.filter(bookmark => !bookmark.managed && !hasRule(bookmark, 'protect'));
  const protectedCount = language === 'zh' ? protectedRows.length : englishCount(protectedRows.length, 'bookmark');
  if (!removable.length) return toast(t('searchDeleteNone', { protected: protectedCount }));
  if (removable.length > HEALTH_DELETE_LIMIT) return toast(t('searchDeleteTooMany', { count: removable.length, max: HEALTH_DELETE_LIMIT }));
  const previewCount = Math.min(removable.length, 8);
  const body = t('searchDeleteBody', {
    removable: language === 'zh' ? removable.length : englishCount(removable.length, 'bookmark'),
    protected: protectedCount,
    shown: previewCount,
    hidden: Math.max(0, removable.length - previewCount),
    max: HEALTH_DELETE_LIMIT,
  });
  if (!(await confirmAction({
    title: t('searchDeleteTitle'),
    titleKey: 'searchDeleteTitle',
    body,
    bodyKey: 'searchDeleteBody',
    bodyArgs: { removable: removable.length, protected: protectedRows.length, shown: previewCount, hidden: Math.max(0, removable.length - previewCount), max: HEALTH_DELETE_LIMIT },
    rows: [
      ...removable.slice(0, previewCount).map(bookmark => ({ label: t('titleLabel'), labelKey: 'titleLabel', value: `${bookmark.title}\n${bookmark.path}` })),
      ...protectedRows.slice(0, 3).map(bookmark => ({ label: t('duplicateProtectedRow'), labelKey: 'duplicateProtectedRow', value: `${bookmark.title}\n${bookmark.path}` })),
    ],
  }))) return toast(t('canceled'));
  if (operationActive) return;
  button.disabled = true;
  operationActive = true;
  let removed = 0;
  let stopped = false;
  const searchBatchId = crypto.randomUUID();
  try {
    await lockMutation(async () => {
      for (const bookmark of removable) {
        const live = flattenBookmarks(await chrome.bookmarks.getTree());
        const liveFolders = new Map(live.folders.map(item => [item.id, item]));
        const current = live.bookmarks.find(item => item.id === bookmark.id);
        if (!current || current.managed || current.url !== bookmark.url || current.title !== bookmark.title || current.parentId !== bookmark.parentId) { stopped = true; break; }
        if (effectiveRules(current, liveFolders, protectionRules).protect) continue;
        const stored = await chrome.storage.local.get({ history: [] });
        const unresolved = Array.isArray(stored.history) ? stored.history.filter(entry => entry && ![undefined, 'applied', 'undone'].includes(entry.state)).length : 0;
        if (unresolved >= 500) { stopped = true; break; }
        const carried = removalCarry(bookmark);
        const entry = { id: crypto.randomUUID(), action: 'remove', bookmarkId: bookmark.id, title: bookmark.title, url: bookmark.url, fromId: current.parentId, fromIndex: current.index, fromPath: bookmark.path, at: Date.now(), undone: false, state: 'pending', searchBatchId, searchBatchKind: 'remove', searchBatchProtected: protectedRows.length, ...carried };
        history = [entry, ...(Array.isArray(stored.history) ? stored.history : [])].slice(0, 500);
        await chrome.storage.local.set({ history });
        const [fresh] = await chrome.bookmarks.get(bookmark.id);
        if (!fresh || fresh.unmodifiable || fresh.url !== bookmark.url || (fresh.title || fresh.url) !== bookmark.title || fresh.parentId !== current.parentId) { stopped = true; break; }
        await chrome.bookmarks.remove(bookmark.id);
        removed += 1;
        dropRemovedLocal(bookmark.id);
        history = history.map(item => item.id === entry.id ? { ...item, state: 'applied' } : item);
        const nextStore = { history };
        if (carried.linkCheck) nextStore.checks = checks;
        if (carried.removedMeta) nextStore.metadata = metadata;
        await chrome.storage.local.set(nextStore);
        recentActivityId = entry.id;
      }
    });
    await refresh();
    const query = $('#search-input')?.value.trim() || '';
    const left = language === 'zh' ? protectedRows.length : englishCount(protectedRows.length, 'bookmark');
    const groupsNow = findDuplicateGroups(scopedBookmarks);
    const groupCount = groupsNow.exact.length + groupsNow.possible.length;
    const lead = stopped
      ? t('searchDeleteStopped', { removed, protected: left })
      : t('searchDeleteDone', { removed, left, groups: groupCount });
    toast([lead, searchRemovalLine(query)].filter(Boolean).join(' '), { key: 'searchDeleteDone', args: { removed, protected: protectedRows.length, stopped, groups: groupCount } });
  } catch {
    toast(t('searchDeleteStopped', { removed, protected: language === 'zh' ? protectedRows.length : englishCount(protectedRows.length, 'bookmark') }));
    await refresh();
  } finally {
    operationActive = false;
    if (button) button.disabled = false;
  }
}


function folderStillEmpty(node) {
  if (!node || node.url) return false;
  return (node.children || []).every(child => !child.url && folderStillEmpty(child));
}
function emptyFolderChain(node, path) {
  const next = node.id === '0' ? path : [...path, node.title || ''];
  const rows = [];
  for (const child of node.children || []) {
    if (child.url) return null;
    const nested = emptyFolderChain(child, next);
    if (!nested) return null;
    rows.push(...nested);
  }
  if (node.id !== '0') rows.push({ id: node.id, title: node.title || '', path: next.join(' / '), parentId: node.parentId });
  return rows;
}
async function deleteEmptyFolder(folder, button) {
  if (operationActive) return;
  if (hasRule(folder, 'protect')) return toast(t('emptyFolderProtected'), { key: 'emptyFolderProtected' });
  let liveFolder;
  let chain = [];
  try {
    const tree = await chrome.bookmarks.getSubTree(folder.id);
    const node = tree?.[0];
    if (!node || node.url || node.unmodifiable) throw new Error('gone');
    if (!folderStillEmpty(node)) return toast(t('emptyFolderNotEmpty'));
    const live = flattenBookmarks(await chrome.bookmarks.getTree());
    const liveFolders = new Map(live.folders.map(item => [item.id, item]));
    liveFolder = liveFolders.get(folder.id);
    if (!liveFolder || liveFolder.managed || liveFolder.path !== folder.path || effectiveRules(liveFolder, liveFolders, protectionRules).protect) {
      return toast(liveFolder && liveFolder.path !== folder.path ? t('moveFolderRenamed') : t('emptyFolderGone'));
    }
    chain = emptyFolderChain(node, liveFolder.path.split(' / ').slice(0, -1));
    if (!chain) return toast(t('emptyFolderNotEmpty'));
  } catch {
    return toast(t('emptyFolderGone'));
  }
  button.disabled = true;
  operationActive = true;
  const twinCount = emptyFolderSuggestions().filter(item => item.id !== liveFolder.id && item.parentId === liveFolder.parentId && (item.title || '') === (liveFolder.title || '')).length;
  if (!(await confirmAction({ title: t('emptyFolderDeleteTitle'), titleKey: 'emptyFolderDeleteTitle', body: [t('emptyFolderDeleteBody'), emptyFolderTwinLine(twinCount)].filter(Boolean).join(' '), bodyKey: 'emptyFolderDeleteBody', bodyArgs: twinCount ? { twins: twinCount } : null, rows: [{ label: t('titleLabel'), labelKey: 'titleLabel', value: liveFolder.title || liveFolder.path }, { label: t('from'), labelKey: 'from', value: liveFolder.path }] }))) {
    button.disabled = false;
    operationActive = false;
    return toast(t('canceled'));
  }
  let removeAttempted = false;
  try {
    await lockMutation(async () => {
      const again = await chrome.bookmarks.getSubTree(folder.id);
      const node = again?.[0];
      const live = flattenBookmarks(await chrome.bookmarks.getTree());
      const liveFolders = new Map(live.folders.map(item => [item.id, item]));
      const current = liveFolders.get(folder.id);
      if (!node || !current || current.path !== liveFolder.path || current.managed || !folderStillEmpty(node) || effectiveRules(current, liveFolders, protectionRules).protect) throw new Error(current && current.path !== liveFolder.path ? 'renamed' : 'changed');
      chain = emptyFolderChain(node, current.path.split(' / ').slice(0, -1)) || chain;
      const parent = liveFolders.get(current.parentId);
      if (!parent) throw new Error('changed');
      const siblings = await chrome.bookmarks.getChildren(current.parentId);
      const index = siblings.findIndex(item => item && item.id === current.id);
      if (index < 0) throw new Error('changed');
      const entry = { id: crypto.randomUUID(), action: 'remove-folder', bookmarkId: current.id, title: current.title || '', fromId: current.parentId, fromIndex: index, fromPath: current.path, folderChain: chain.map(item => ({ id: item.id, title: item.title, parentId: item.parentId, path: item.path })), at: Date.now(), undone: false, state: 'pending' };
      const stored = await chrome.storage.local.get({ history: [] });
      let unresolved = stored.history.filter(item => !item || ![undefined, 'applied', 'undone'].includes(item.state)).length;
      if (unresolved >= 500) throw new Error('history full');
      const kept = [];
      for (const item of stored.history) {
        if (!item || ![undefined, 'applied', 'undone'].includes(item.state)) { kept.push(item); unresolved--; }
        else if (kept.length + unresolved < 499) kept.push(item);
      }
      history = [entry, ...kept];
      await chrome.storage.local.set({ history });
      removeAttempted = true;
      await chrome.bookmarks.removeTree(current.id);
      try {
        history = history.map(item => item.id === entry.id ? { ...item, state: 'applied' } : item);
        await chrome.storage.local.set({ history });
      } catch {
        toast(language === 'zh' ? '空目录已删除，但操作记录更新失败；请手动核对。' : 'The empty folder was deleted, but the change log could not be updated. Please review manually.');
        await refresh();
        return;
      }
      recentActivityId = entry.id;
      const removedCount = chain.length;
      const startedScopeId = $('#scope-select')?.value || 'all';
      const startedScope = libraryScopePath();
      await refresh();
      const listed = emptyFoldersInScope(startedScopeId).length;
      const nested = Math.max(0, removedCount - 1);
      const markedIds = chain.map(item => item.id).filter(id => protectionRules[id]);
      const markedLeft = markedIds.filter(id => protectionRules[id]).length;
      const deletedArgs = { removed: removedCount, nested, listed, marked: markedLeft, scopeId: startedScopeId, scope: startedScope };
      toast(emptyFolderDeletedCopy(deletedArgs), { key: 'emptyFolderDeleted', args: deletedArgs });
    });
  } catch (error) {
    toast(removeAttempted
      ? (language === 'zh' ? '删除结果待核对，请检查目录和操作记录。' : 'Delete status is uncertain. Please check the folder and activity log.')
      : error?.message === 'renamed' ? t('moveFolderRenamed')
      : error?.message === 'history full'
        ? (language === 'zh' ? '操作记录已有 500 条还没对完的结果。这一次没有删除。' : '500 activity rows still need a result. This folder was not deleted.')
        : t('emptyFolderGone'));
    button.disabled = false;
    await refresh();
  } finally { operationActive = false; }
}
async function undoEmptyFolder(entry, button) {
  if (operationActive) return;
  const parent = folderMap.get(entry.fromId);
  if (!parent) return toast(t('emptyFolderRestoreFailed'));
  if (hasRule(parent, 'protect')) return toast(t('emptyFolderProtected'));
  button.disabled = true;
  operationActive = true;
  let createAttempted = false;
  try {
    await lockMutation(async () => {
      const live = flattenBookmarks(await chrome.bookmarks.getTree());
      const liveFolders = new Map(live.folders.map(item => [item.id, item]));
      const destination = liveFolders.get(entry.fromId);
      if (!destination || destination.managed || effectiveRules(destination, liveFolders, protectionRules).protect) throw new Error('protected');
      if (liveFolders.has(entry.bookmarkId)) throw new Error('changed');
      const stored = await chrome.storage.local.get({ history: [] });
      const matches = stored.history.filter(item => item?.id === entry.id);
      const saved = matches[0];
      if (matches.length !== 1 || saved.undone || saved.action !== 'remove-folder' || ![undefined, 'applied'].includes(saved.state) || saved.fromId !== entry.fromId || saved.fromPath !== entry.fromPath || saved.title !== entry.title) throw new Error('history changed');
      const chain = Array.isArray(saved.folderChain) ? saved.folderChain : [{ id: saved.bookmarkId, title: saved.title, parentId: saved.fromId }];
      history = stored.history.map(item => item?.id === entry.id ? { ...item, state: 'undo-pending' } : item);
      await chrome.storage.local.set({ history });
      createAttempted = true;
      const created = new Map();
      const ordered = [...chain].sort((a, b) => String(a.path || '').split(' / ').length - String(b.path || '').split(' / ').length || String(a.path || '').length - String(b.path || '').length);
      for (const item of ordered) {
        const parentId = item.id === saved.bookmarkId ? saved.fromId : created.get(item.parentId);
        if (!parentId) throw new Error('changed');
        const node = await chrome.bookmarks.create({ parentId, title: item.title || '', index: item.id === saved.bookmarkId ? saved.fromIndex : undefined });
        created.set(item.id, node.id);
      }
      if (ordered.length > 1 && created.size !== ordered.length) throw new Error('changed');
      try {
        history = history.map(item => item.id === entry.id ? { ...item, undone: true, state: 'undone', restoredId: created.get(saved.bookmarkId) || '' } : item);
        await chrome.storage.local.set({ history });
      } catch {
        toast(language === 'zh' ? '空目录已放回，但操作记录更新失败；请手动核对。' : 'The empty folder is back, but the change log could not be updated. Please review manually.');
        await refresh();
        return;
      }
      const storedRulesNow = await chrome.storage.local.get({ protectionRules: {} });
      const carriedRules = reattachRuleChain(storedRules(storedRulesNow.protectionRules), created);
      const rulesChanged = JSON.stringify(carriedRules) !== JSON.stringify(storedRules(storedRulesNow.protectionRules));
      if (rulesChanged) {
        protectionRules = carriedRules;
        await chrome.storage.local.set({ protectionRules: carriedRules });
      }
      const restoredCount = created.size;
      const followed = [...created.keys()].filter(id => storedRules(storedRulesNow.protectionRules)[id] && carriedRules[created.get(id)]).length;
      const startedScopeId = $('#scope-select')?.value || 'all';
      const startedScope = libraryScopePath();
      await refresh();
      const listed = emptyFoldersInScope(startedScopeId).length;
      const ruleBack = followed
        ? (language === 'zh'
          ? `跟着放回的目录规则有 ${followed} 条，还挂在新目录上。`
          : `${englishCount(followed, 'folder rule')} ${followed === 1 ? 'follows' : 'follow'} the folder that came back.`)
        : (language === 'zh' ? '放回的目录没有自己的规则。' : 'The folder that came back has no rule of its own.');
      const restoredArgs = { restored: restoredCount, listed, followed, scopeId: startedScopeId, scope: startedScope };
      toast(emptyFolderRestoredCopy(restoredArgs), { key: 'emptyFolderRestored', args: restoredArgs });
    });
  } catch (error) {
    button.disabled = false;
    toast(createAttempted
      ? (language === 'zh' ? '放回结果待核对，请检查目录和操作记录。' : 'Restore status is uncertain. Please check the folder and activity log.')
      : error?.message === 'protected' ? t('emptyFolderProtected') : t('emptyFolderRestoreFailed'));
    await refresh();
  } finally { operationActive = false; }
}

async function moveBookmark(bookmark, folderId, button) {
  if (operationActive) return;
  if (hasRule(bookmark,'protect')) return toast(language === 'zh' ? '这条现在不能移动或删除，所以没有移动。' : 'This bookmark cannot be moved or removed now, so nothing was moved.');
  let folder = allFolders.find(item => item.id === folderId && !item.managed);
  if (!folder) return toast(t('moveTargetMissing'));
  if (hasRule(folder,'protect')) return toast(language === 'zh' ? '目标目录现在不能移动或删除，所以没有移动。' : 'That destination folder cannot be moved or removed now, so nothing was moved.');
  try {
    const live = flattenBookmarks(await chrome.bookmarks.getTree());
    const liveFolders = new Map(live.folders.map(item => [item.id, item]));
    const liveBookmark = live.bookmarks.find(item => item.id === bookmark.id);
    const liveFolder = liveFolders.get(folder.id);
    if (liveBookmark && liveFolder && liveBookmark.parentId === liveFolder.id) {
      await refresh();
      return toast(t('moveSameFolder'));
    }
    if (liveFolder && liveFolder.path !== folder.path && liveFolders.has(folder.id)) {
      await refresh();
      return toast(t('moveFolderRenamed'), { reason: 'folder-renamed' });
    }
    if (!liveBookmark || liveBookmark.parentId !== bookmark.parentId || liveBookmark.url !== bookmark.url || liveBookmark.path !== bookmark.path || !liveFolder || liveFolder.path !== folder.path || liveFolder.managed || effectiveRules(liveFolder, liveFolders, protectionRules).protect) {
      await refresh();
      return toast(t('moveTargetMissing'));
    }
    folder = liveFolder;
    bookmark = liveBookmark;
  } catch {
    return toast(t('moveTargetMissing'));
  }
  const intoChild = folder.path === bookmark.path || folder.path.startsWith(`${bookmark.path} / `);
  const startedScopeId = $('#scope-select')?.value || 'all';
  const startedScope = libraryScopePath();
  const startedLine = folderMoveStartedLine(startedScopeId, startedScope);
  const confirmBody = [intoChild ? t('moveIntoChild') : '', startedLine].filter(Boolean).join('\n\n');
  if (!moveBookmark.skipConfirm && !(await confirmAction({ title: t('confirmMove').trim(), titleKey: 'confirmMove', body: confirmBody, bodyKey: intoChild ? 'moveIntoChild' : 'folderMoveStarted', bodyArgs: { scopeId: startedScopeId, scope: startedScope }, bodyRest: startedLine, rows: [{ label: t('titleLabel'), labelKey: 'titleLabel', value: bookmark.title }, { label: t('from'), labelKey: 'from', value: bookmark.path }, { label: t('to'), labelKey: 'to', value: folder.path }] }))) return toast(t('canceled'));
  if (operationActive) return;
  button.disabled = true; operationActive = true;
  let moveAttempted = false;
  try {
    await lockMutation(async()=>{
    const liveTree = flattenBookmarks(await chrome.bookmarks.getTree());
    const liveFolders = new Map(liveTree.folders.map(item=>[item.id,item]));
    const liveBookmark = liveTree.bookmarks.find(item=>item.id===bookmark.id), liveDestination = liveFolders.get(folder.id);
    if (!liveBookmark || !liveDestination || liveBookmark.path !== bookmark.path || liveDestination.path !== folder.path || effectiveRules(liveBookmark,liveFolders,protectionRules).protect || effectiveRules(liveDestination,liveFolders,protectionRules).protect) throw new Error('protected');
    const [current] = await chrome.bookmarks.get(bookmark.id);
    if (!current || current.unmodifiable || current.parentId !== bookmark.parentId || current.url !== bookmark.url || (current.title || current.url) !== bookmark.title) throw new Error('changed');
    const [destination] = await chrome.bookmarks.get(folder.id); if (!destination || destination.url || destination.unmodifiable) throw new Error('invalid destination');
    const entry = { id:crypto.randomUUID(), bookmarkId:bookmark.id, title:bookmark.title, url:bookmark.url, fromId:current.parentId, fromIndex:current.index, fromPath:bookmark.path, toId:folder.id, toPath:folder.path, at:Date.now(), undone:false, state:'pending', ...(moveBookmark.searchBatch ? { searchBatchId: moveBookmark.searchBatch.id, searchBatchKind: 'move', searchBatchProtected: moveBookmark.searchBatch.protected } : {}) };
    const stored = await chrome.storage.local.get({ history:[] });
    let unresolved = stored.history.filter(item=>!item || ![undefined,'applied','undone'].includes(item.state)).length;
    if (unresolved >= 500) throw new Error('history full');
    const kept = [];
    for (const item of stored.history) {
      if (!item || ![undefined,'applied','undone'].includes(item.state)) { kept.push(item); unresolved--; }
      else if (kept.length + unresolved < 499) kept.push(item);
    }
    history = [entry,...kept]; await chrome.storage.local.set({ history });
    const recheck = flattenBookmarks(await chrome.bookmarks.getTree());
    const recheckFolders = new Map(recheck.folders.map(item=>[item.id,item]));
    const recheckBookmark = recheck.bookmarks.find(item=>item.id===bookmark.id), recheckDestination = recheckFolders.get(folder.id);
    if (!recheckBookmark || !recheckDestination || recheckBookmark.parentId!==bookmark.parentId || recheckBookmark.index!==current.index || recheckBookmark.title!==bookmark.title || recheckBookmark.url!==bookmark.url || recheckBookmark.path!==bookmark.path || recheckDestination.path!==folder.path || effectiveRules(recheckBookmark,recheckFolders,protectionRules).protect || effectiveRules(recheckDestination,recheckFolders,protectionRules).protect) throw new Error('changed after journal');
    moveAttempted = true;
    await chrome.bookmarks.move(bookmark.id,{ parentId:folder.id });
    try {
      history = history.map(item => item.id === entry.id ? {...item,state:'applied'} : item);
      await chrome.storage.local.set({ history });
    } catch {
      toast(language === 'zh' ? '书签已移动，但操作记录更新失败；请手动核对。' : 'Moved, but the change log could not be updated. Please review manually.');
      await refresh(); return;
    }
    recentActivityId = entry.id;
    const followed = metadata[bookmark.id];
    movedNoteId = bookmark.id;
    movedNoteView = `${activeReviewTemplateId}|${$('#scope-select')?.value || 'all'}`;
    const followLine = metadataFollowCopy(followed, {});
    acceptedSuggestionNote = {
      id: bookmark.id,
      kind: 'accepted',
      templateId: activeReviewTemplateId,
      scopeId: $('#scope-select')?.value || 'all',
    };
    suggestionJourney = {
      kind: 'accepted',
      acted: 1,
      scopeId: $('#scope-select')?.value || 'all',
      scope: libraryScopePath(),
    };
    await refresh();
    const acceptedLine = acceptedSuggestionCopy();
    const importLine = importActionLine('move', bookmark.id);
    const fromSuggestion = view === 'organize' || view === 'inbox';
    if (!fromSuggestion) suggestionJourney = null;
    const startedLine = fromSuggestion ? '' : folderMoveStartedLine(startedScopeId, startedScope);
    toast([fromSuggestion ? suggestionJourneyCopy() : t('moved'), followLine, importLine, fromSuggestion ? acceptedLine : '', startedLine].filter(Boolean).join(' '), {
      ...(fromSuggestion ? { key: 'batchSuggestionTags' } : { key: 'folderMoveDone', args: { scopeId: startedScopeId, scope: startedScope } }),
      action: { labelKey: 'undo', run: () => { showView('activity'); const button = document.querySelector('#activity-list .bookmark-row button'); button?.focus(); } }
    });
    await noteIndexAfterChange('move', 1, '#library-list');
    });
  } catch (error) {
    const full = error?.message === 'history full';
    toast(moveAttempted
      ? (language === 'zh' ? '操作结果待核对，请检查书签和操作记录。' : 'Move status is uncertain. Please check the bookmark and activity log.')
      : error?.message === 'protected'
        ? (language === 'zh' ? '这条或目标目录现在不能移动或删除，所以没有移动。' : 'This bookmark or the destination folder cannot be moved or removed now, so nothing was moved.')
        : full
        ? (language === 'zh' ? '操作记录已有 500 条还没对完的结果。这一次没有移动。先在记录页处理完，或清除插件数据里的操作记录。' : '500 activity rows still need a result. This one was not moved. Finish those rows, or clear activity with extension data.')
        : t('moveError'));
    button.disabled = false;
    await refresh();
  }
  finally { operationActive = false; }
}

function folderMoveStartedLine(scopeId, scope) {
  const looking = $('#scope-select')?.value || 'all';
  const name = scope || libraryScopePath();
  const zh = language === 'zh';
  if (scopeId && scopeId !== looking) {
    return zh
      ? `这句属于开始时的「${name}」，不是现在下拉框里的范围。`
      : `This line belongs to “${name}”, the folder when it started, not whatever the folder menu shows now.`;
  }
  return zh ? `这句属于「${name}」。` : `This line belongs to “${name}”.`;
}
function reattachRules(rules, fromId, toId) {
  const source = storedRules(rules);
  if (!fromId || !toId || fromId === toId || !source[fromId]) return source;
  const next = { ...source };
  const carried = next[fromId];
  delete next[fromId];
  if (!next[toId]) next[toId] = carried;
  return next;
}
function reattachRuleChain(rules, created) {
  let next = storedRules(rules);
  for (const [fromId, toId] of created) next = reattachRules(next, fromId, toId);
  return next;
}


function duplicateMetaCounts(bookmarks) {
  const list = Array.isArray(bookmarks) ? bookmarks : [];
  const notes = list.filter(bookmark => noteText(metadata[bookmark.id]).trim()).length;
  const tags = list.filter(bookmark => Array.isArray(metadata[bookmark.id]?.tags) && metadata[bookmark.id].tags.some(tag => typeof tag === 'string' && tag.trim())).length;
  const summaries = list.filter(bookmark => entryHasWrittenSummary(metadata[bookmark.id])).length;
  return { notes, tags, summaries };
}
function duplicateMetaPhrase(counts, side) {
  const notes = counts?.notes || 0;
  const summaries = counts?.summaries || 0;
  const tags = counts?.tags || 0;
  if (!notes && !summaries && !tags) return '';
  const zh = language === 'zh';
  const parts = [notes ? (zh ? '笔记' : 'the note') : '', summaries ? (zh ? '摘要' : 'the summary') : '', tags ? (zh ? '标签' : 'the tags') : ''].filter(Boolean);
  const named = zh
    ? (parts.length === 3 ? '笔记、摘要和标签' : parts.join('和'))
    : (parts.length === 1 ? parts[0] : parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts[0]}, ${parts[1]} and ${parts[2]}`);
  const singular = parts.length === 1 && !tags;
  if (side === 'kept') {
    return zh ? `留下的那条，${named}还在这条上。` : `${named[0].toUpperCase()}${named.slice(1)} ${singular ? 'stays' : 'stay'} on the one you kept.`;
  }
  const count = Math.max(notes, summaries, tags);
  const copied = [];
  if (notes) copied.push(zh ? '笔记' : 'the note');
  if (tags) copied.push(zh ? '标签' : 'the tags');
  const copiedName = zh
    ? (copied.length === 2 ? '笔记和标签' : copied[0] || '')
    : (copied.length === 2 ? 'the note and the tags' : copied[0] || '');
  const summaryOnly = summaries && !notes && !tags;
  const summaryToo = summaries && (notes || tags);
  if (zh) {
    const copyLine = copiedName ? `${copiedName}也会并到留下的那条上。` : '';
    const summaryLine = summaryOnly
      ? '摘要还跟着那一条，只有恢复那一条才会回来。'
      : (summaryToo ? '摘要还跟着那一条，只有恢复那一条才会回来。' : '恢复那一条时，原来的笔记和标签还回到那一条，留下的那条仍留着合并后的笔记和标签。');
    return `删掉的 ${count} 条，${copyLine}${summaryLine}`;
  }
  const copyLine = copiedName ? `${copiedName} ${copied.length === 1 && !tags ? 'is' : 'are'} also copied onto the one you kept. ` : '';
  const summaryLine = summaryOnly
    ? `The summary stays with that bookmark and comes back only if you restore it.`
    : (summaryToo
      ? 'The summary stays with that bookmark and comes back only if you restore it. '
      : 'Restoring that bookmark puts its own note and tags back on it. The one you kept still has the merged note and tags.');
  return `On the ${count} removed, ${copyLine}${summaryLine}`;
}
function duplicateGroupNote(item, index, total) {
  const keptNote = noteText(metadata[item.keep.id]).trim();
  const keptTags = Array.isArray(metadata[item.keep.id]?.tags) && metadata[item.keep.id].tags.some(tag => typeof tag === 'string' && tag.trim());
  const keptSummary = typeof metadata[item.keep.id]?.summary === 'string' && metadata[item.keep.id].summary.trim();
  const removeNotes = item.extras.filter(bookmark => noteText(metadata[bookmark.id]).trim()).length;
  const removeTags = item.extras.filter(bookmark => Array.isArray(metadata[bookmark.id]?.tags) && metadata[bookmark.id].tags.some(tag => typeof tag === 'string' && tag.trim())).length;
  const removeSummaries = item.extras.filter(bookmark => typeof metadata[bookmark.id]?.summary === 'string' && metadata[bookmark.id].summary.trim()).length;
  const protectedCount = item.group.filter(bookmark => hasRule(bookmark, 'protect')).length;
  const head = total === 1
    ? (language === 'zh'
      ? `这一组 ${item.group.length} 条，留下 1 条，删掉 ${item.extras.length} 条。${protectedCount ? `另外 ${protectedCount} 条不能移动或删除，会留着。` : ''}`
      : `This group has ${item.group.length}. ${countPhrase(1, 'bookmark')} stays. ${countPhrase(item.extras.length, 'bookmark')} would be removed.${protectedCount ? ` ${countPhrase(protectedCount, 'bookmark')} cannot be moved or removed and stays.` : ''}`)
    : [t('duplicateBatchGroup', { index: index + 1, remove: item.extras.length }), protectedCount ? t('duplicateProtectedHere', { count: language === 'zh' ? protectedCount : englishCount(protectedCount, 'bookmark') }) : ''].filter(Boolean).join('\n');
  return [
    head,
    keptNote ? t('duplicateKeepNote') : '',
    removeNotes ? t('duplicateRemoveNote', { count: removeNotes }) : '',
    keptTags ? t('duplicateKeepTags') : '',
    removeTags ? t('duplicateRemoveTags', { count: removeTags }) : '',
    (removeNotes || removeTags) ? (language === 'zh'
      ? '要删的笔记和标签也会并到留下的那条上。相同的标签只留一次。摘要不并过去。'
      : 'Notes and tags on the ones to remove are also copied onto the one you keep. The same tag is kept once. A summary is not copied.') : '',
    keptSummary ? t('duplicateKeepSummary') : '',
    removeSummaries ? t('duplicateRemoveSummary', { count: removeSummaries }) : ''
  ].filter(Boolean).join('\n');
}
function duplicateConfirmBody(plans, protectedCount) {
  const notes = plans.map((item, index) => duplicateGroupNote(item, index, plans.length)).join('\n\n');
  const protectedLine = protectedCount ? t('duplicateBatchProtected', { count: language === 'zh' ? protectedCount : englishCount(protectedCount, 'bookmark') }) : '';
  return [protectedLine, notes].filter(Boolean).join('\n\n');
}
function duplicateConfirmValue(bookmark) {
  if (!bookmark) return '';
  return `${displayTitle(bookmark)}\n${bookmark.url}\n${bookmark.path}${duplicateExtraNote(bookmark)}`;
}
function duplicateConfirmStartedLine(scopeId, scopeName) {
  const looking = $('#scope-select')?.value || 'all';
  const frozen = scopeId && scopeId !== looking;
  const name = scopeName || (language === 'zh' ? '当时的范围' : 'the folder when it started');
  return frozen
    ? (language === 'zh'
      ? `这句属于开始时的「${name}」，不是现在下拉框里的范围。`
      : `This line belongs to “${name}”, the folder when it started, not whatever the folder menu shows now.`)
    : (language === 'zh' ? `这句属于「${name}」。` : `This line belongs to “${name}”.`);
}
function rewriteDuplicateConfirm(dialog) {
  if (!dialog.querySelector('[data-duplicate-plans]')) return;
  const body = dialog.querySelector('[data-duplicate-plans]');
  dialog.querySelectorAll('[data-confirm-bookmark]').forEach(node => {
    const bookmark = allBookmarks.find(item => item.id === node.dataset.confirmBookmark);
    const value = duplicateConfirmValue(bookmark);
    if (value) node.textContent = value;
  });
  const node = dialog.querySelector('[data-duplicate-plans]');
  if (!node) return;
  let plans = null;
  try { plans = JSON.parse(node.dataset.duplicatePlans || 'null'); } catch { plans = null; }
  if (!Array.isArray(plans)) return;
  // The dialog only stores ids. A language switch has to look those bookmarks
  // up again, or the note and tag counts in the confirm body become zero.
  const live = plans.map(item => ({
    ...item,
    group: (item.group || []).map(bookmark => allBookmarks.find(entry => entry.id === bookmark.id)).filter(Boolean),
    keep: allBookmarks.find(entry => entry.id === item.keep?.id) || null,
    extras: (item.extras || []).map(bookmark => allBookmarks.find(entry => entry.id === bookmark.id)).filter(Boolean),
  })).filter(item => item.keep && item.group.length);
  if (live.length !== plans.length) return;
  const started = duplicateConfirmStartedLine(node.dataset.duplicateScope, node.dataset.duplicateScopeName);
  node.textContent = [duplicateConfirmBody(live, Number(node.dataset.duplicateProtected) || 0), started].filter(Boolean).join('\n\n');
}
function duplicateTagFacts(bookmarks = scopedBookmarks) {
  const list = Array.isArray(bookmarks) ? bookmarks : [];
  let tagged = 0;
  let noted = 0;
  for (const bookmark of list) {
    const entry = metadata[bookmark.id];
    if (entryHasNote(entry)) noted += 1;
    if (entryHasTags(entry)) tagged += 1;
  }
  return { tagged, noted, bookmarks: list.length };
}
function duplicateMergeFacts(plans) {
  const list = Array.isArray(plans) ? plans : [];
  let notes = 0;
  let tags = 0;
  let sameTags = 0;
  for (const item of list) {
    const merged = mergeDuplicateMetadata(metadata[item.keep?.id], (item.extras || []).map(bookmark => metadata[bookmark.id]));
    notes += merged.addedNotes;
    tags += merged.addedTags;
    sameTags += merged.skippedTags;
  }
  return { notes, tags, sameTags };
}
function duplicateMergeCopy(facts) {
  const notes = Number(facts?.notes) || 0;
  const tags = Number(facts?.tags) || 0;
  const same = Number(facts?.sameTags) || 0;
  const zh = language === 'zh';
  if (facts?.keptMerged) {
    return zh
      ? '留下的那条仍留着合并后的笔记和标签。'
      : 'The one you kept still has the merged note and tags.';
  }
  if (!notes && !tags && !same) return '';
  const parts = [];
  if (notes) parts.push(zh ? `删掉的 ${notes} 篇笔记接在留下的那条后面。` : `${englishCount(notes, 'removed note')} ${notes === 1 ? 'is' : 'are'} added after the note on the one you kept.`);
  if (tags) parts.push(zh ? `删掉的 ${tags} 个标签并到了留下的那条上。` : `${englishCount(tags, 'removed tag')} ${tags === 1 ? 'is' : 'are'} copied onto the one you kept.`);
  if (same) parts.push(zh ? '相同的标签只留一次，留下的写法还在。' : 'The same tag is kept once. The spelling on the one you kept stays.');
  return parts.join(' ');
}
function duplicateTagRecountCopy(facts, mergeFacts) {
  const counts = facts || duplicateTagFacts();
  const zh = language === 'zh';
  const lead = zh
    ? `按当前范围重数，还剩有标签 ${counts.tagged} 条，有笔记 ${counts.noted} 条。`
    : `Recounted for this scope: ${englishCount(counts.tagged, 'bookmark')} still ${counts.tagged === 1 ? 'has' : 'have'} tags, and ${englishCount(counts.noted, 'bookmark')} still ${counts.noted === 1 ? 'has' : 'have'} a note.`;
  const merge = duplicateMergeCopy(mergeFacts);
  return [lead, merge].filter(Boolean).join(' ');
}
function duplicateRemovalLinesFromCounts(keptMeta, removedMeta) {
  return [duplicateMetaPhrase(keptMeta, 'kept'), duplicateMetaPhrase(removedMeta, 'removed')].filter(Boolean);
}
function duplicateRemovalLines(kept, removed) {
  return duplicateRemovalLinesFromCounts(duplicateMetaCounts(kept), duplicateMetaCounts(removed));
}
function duplicateRemovalFollowUp(plans) {
  const groups = plans.map(item => {
    const removed = duplicateMetaCounts(item.extras);
    return {
      kept: duplicateMetaCounts(item.keep ? [item.keep] : []),
      removed,
      dropped: Math.max(removed.notes, removed.tags, removed.summaries),
    };
  }).filter(item => item.kept.notes || item.kept.tags || item.kept.summaries || item.removed.notes || item.removed.tags || item.removed.summaries);
  const lines = plans.flatMap(item => duplicateRemovalLines(item.keep ? [item.keep] : [], item.extras));
  return { lines, groups };
}
function duplicateBatchSteps(plans, books = scopedBookmarks) {
  const list = Array.isArray(plans) ? plans : [];
  let remaining = Array.isArray(books) ? books.slice() : [];
  return list.map((item, index) => {
    const before = duplicateGroupCountFor(remaining);
    const removedIds = new Set((item.extras || []).map(bookmark => bookmark?.id).filter(Boolean));
    remaining = remaining.filter(bookmark => !removedIds.has(bookmark.id));
    return {
      index: index + 1,
      removed: removedIds.size,
      before,
      after: duplicateGroupCountFor(remaining),
    };
  });
}
function duplicateBatchStepCopy(steps, scopeName) {
  const list = Array.isArray(steps) ? steps.filter(step => Number.isInteger(step?.index)) : [];
  if (list.length < 2) return '';
  const zh = language === 'zh';
  const scope = scopeName || (zh ? '当时的范围' : 'the scope then');
  const lines = list.map(step => {
    const removed = Number(step.removed) || 0;
    const before = Number(step.before) || 0;
    const after = Number(step.after) || 0;
    if (zh) return `第 ${step.index} 组删掉 ${removed} 条，这一组从 ${before} 组变成 ${after} 组。留下的那条还在。`;
    return `Group ${step.index} removed ${englishCount(removed, 'bookmark')}. That group went from ${englishCount(before, 'group')} to ${englishCount(after, 'group')}. The one kept in that group stays.`;
  });
  const head = zh
    ? `一次处理了 ${list.length} 组。处理时的范围是「${scope}」。每一组删完都重数一次，不把几组合计成一次。`
    : `Processed ${englishCount(list.length, 'group')} together. The scope then was “${scope}”. Each group is counted again after it is removed, not added into one total.`;
  return [head, ...lines].join(' ');
}
function rememberDuplicateRemovalNote(detail) {
  const node = $('#check-progress');
  if (!node || controller) return;
  if (detail) node.dataset.duplicateRemoval = JSON.stringify(detail);
  else delete node.dataset.duplicateRemoval;
}
function duplicateRemovalStatusNode() {
  const list = $('#duplicates-list');
  if (!list) return null;
  let node = list.querySelector('[data-duplicate-status]');
  if (!node) {
    node = el('div', 'small duplicate-status');
    node.dataset.duplicateStatus = '1';
  }
  return node;
}
function duplicateScopeCounts() {
  const groups = findDuplicateGroups(scopedBookmarks);
  return { bookmarks: scopedBookmarks.length, groups: groups.exact.length + groups.possible.length };
}

function entryHasNote(entry) {
  return Boolean(noteText(entry).trim());
}
function entryHasTags(entry) {
  return Array.isArray(entry?.tags) && entry.tags.some(tag => typeof tag === 'string' && tag.trim());
}

function suggestionTagFacts(ids) {
  const list = [...new Set((ids || []).filter(id => typeof id === 'string' && id))];
  let notes = 0;
  let tags = 0;
  let summaries = 0;
  for (const id of list) {
    const entry = metadata[id];
    if (entryHasNote(entry)) notes += 1;
    if (entryHasTags(entry)) tags += 1;
    if (entryHasWrittenSummary(entry)) summaries += 1;
  }
  return {
    moved: list.length,
    notes,
    tags,
    summaries,
    both: list.filter(id => entryHasNote(metadata[id]) && entryHasTags(metadata[id])).length,
  };
}
function batchKeptParts(notes, summaries, tags, zh) {
  const parts = [
    notes ? (zh ? `有笔记 ${notes} 条` : `${englishCount(notes, 'bookmark')} ${notes === 1 ? 'has' : 'have'} a note`) : '',
    summaries ? (zh ? `有摘要 ${summaries} 条` : `${englishCount(summaries, 'bookmark')} ${summaries === 1 ? 'has' : 'have'} a summary`) : '',
    tags ? (zh ? `有标签 ${tags} 条` : `${englishCount(tags, 'bookmark')} ${tags === 1 ? 'has' : 'have'} tags`) : '',
  ].filter(Boolean);
  if (!parts.length) return '';
  if (zh) return parts.join('，');
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts[0]}, ${parts[1]} and ${parts[2]}`;
}
function batchKeptNames(notes, summaries, tags, zh) {
  const parts = [
    notes ? (zh ? '笔记' : 'note') : '',
    summaries ? (zh ? '摘要' : 'summary') : '',
    tags ? (zh ? '标签' : 'tags') : '',
  ].filter(Boolean);
  if (!parts.length) return zh ? '笔记、摘要或标签' : 'note, summary or tags';
  if (zh) return parts.length === 3 ? '笔记、摘要和标签' : parts.join('和');
  if (parts.length === 1) return parts[0] === 'tags' ? 'tags' : `the ${parts[0]}`;
  if (parts.length === 2) return `the ${parts[0]} and the ${parts[1]}`;
  return 'the note, the summary and the tags';
}
function batchTagKeepCopy(facts) {
  const counts = facts || { moved: 0, notes: 0, tags: 0, summaries: 0, both: 0 };
  const moved = Number(counts.moved) || 0;
  const notes = Number(counts.notes) || 0;
  const tags = Number(counts.tags) || 0;
  const summaries = Number(counts.summaries) || 0;
  const both = Number(counts.both) || 0;
  if (!moved) return '';
  const zh = language === 'zh';
  const skipped = counts.skipped === true;
  const undone = !skipped && batchMoveResult?.undone === true;
  const kept = batchKeptParts(notes, summaries, tags, zh);
  const names = batchKeptNames(notes, summaries, tags, zh);
  const plural = zh || [notes, summaries, tags].filter(Boolean).length !== 1 || tags > 0;
  const bothLine = both
    ? (zh ? `其中 ${both} 条笔记和标签都有。` : `${englishCount(both, 'bookmark')} ${both === 1 ? 'has' : 'have'} both a note and tags. `)
    : '';
  if (skipped) {
    if (!kept) return zh
      ? `跳过的 ${moved} 条本来就没有笔记、摘要或标签。没有另存一份。`
      : `The skipped ${englishCount(moved, 'bookmark')} had no note, summary or tags. Nothing was copied.`;
    return zh
      ? `跳过的 ${moved} 条里，${kept}。${bothLine}${names}还在原地，没有另存一份。`
      : `Of the skipped ${englishCount(moved, 'bookmark')}, ${kept}. ${bothLine}${names[0].toUpperCase()}${names.slice(1)} ${plural ? 'stay' : 'stays'} where these bookmarks are. Nothing was copied.`;
  }
  if (undone) {
    if (!kept) return zh
      ? `放回去的 ${moved} 条本来就没有笔记、摘要或标签。没有另存一份。`
      : `${englishCount(moved, 'bookmark')} put back had no note, summary or tags. Nothing was copied.`;
    return zh
      ? `放回去的 ${moved} 条里，${kept}。${bothLine}${names}还在原来的编号上，没有另存一份。`
      : `Of the ${englishCount(moved, 'bookmark')} put back, ${kept}. ${bothLine}${names[0].toUpperCase()}${names.slice(1)} ${plural ? 'stay' : 'stays'} on the same bookmark. Nothing was copied.`;
  }
  if (!kept) return zh
    ? `接受的 ${moved} 条本来就没有笔记、摘要或标签。没有另存一份。`
    : `The accepted ${englishCount(moved, 'bookmark')} had no note, summary or tags. Nothing was copied.`;
  return zh
    ? `接受的 ${moved} 条里，${kept}。${bothLine}${names}还在原来的编号上，跟着这条去了新目录，没有另存一份。`
    : `Of the accepted ${englishCount(moved, 'bookmark')}, ${kept}. ${bothLine}${names[0].toUpperCase()}${names.slice(1)} ${plural ? 'stay' : 'stays'} on the same bookmark and went with it to the new folder. Nothing was copied.`;
}
function inboxItemsNow() {
  const looking = $('#scope-select')?.value || 'all';
  const inboxScope = looking === 'all' ? allBookmarks : scopedBookmarks;
  const previousScope = scopedBookmarks;
  scopedBookmarks = inboxScope;
  let recommended;
  try { recommended = new Set(suggestions().filter(item => item.folder).map(item => item.bookmark.id)); }
  finally { scopedBookmarks = previousScope; }
  const template = currentInboxTemplate();
  const form = $('#inbox-filter-new');
  const filters = form ? inboxFiltersFromForm(template) : template.filters;
  return filterInboxItems(inboxScope, { template: { ...template, filters, scope: 'all' }, newIds: newBookmarkSet, suggestionIds: recommended, checks, ancestorsOf: ancestorIdsOf });
}
function inboxNoteTagFacts(items = inboxItemsNow()) {
  const list = Array.isArray(items) ? items : [];
  let notes = 0;
  let tags = 0;
  let both = 0;
  for (const item of list) {
    const entry = metadata[item.id];
    const hasNote = entryHasNote(entry);
    const hasTags = entryHasTags(entry);
    if (hasNote) notes += 1;
    if (hasTags) tags += 1;
    if (hasNote && hasTags) both += 1;
  }
  const looking = $('#scope-select')?.value || 'all';
  return { total: list.length, notes, tags, both, scope: analysisScopeTitle(looking) };
}
function inboxNoteTagCountCopy(items) {
  const facts = inboxNoteTagFacts(items);
  const zh = language === 'zh';
  if (!facts.total && !facts.notes && !facts.tags) {
    return zh
      ? '其中有笔记 0 条，有标签 0 条。笔记和标签不单独增加待处理。'
      : '0 with a note and 0 with tags among them. A note or tags do not add an item to review on their own.';
  }
  return zh
    ? `其中有笔记 ${facts.notes} 条，有标签 ${facts.tags} 条${facts.both ? `，笔记和标签都有的 ${facts.both} 条` : ''}。按当前范围和筛选来数，不按笔记或标签个数另算一条。`
    : `${englishCount(facts.notes, 'item')} with a note and ${englishCount(facts.tags, 'item')} with tags among them${facts.both ? `, ${englishCount(facts.both, 'item')} with both` : ''}. The count follows this scope and these filters, not one extra item per note or tag.`;
}
function inboxHealthMarkFacts(items = inboxItemsNow()) {
  const list = Array.isArray(items) ? items : [];
  const broken = item => readableHealthCheck(checks[item.id]) && healthFilterKey(checks[item.id]) === 'failed';
  const failed = list.filter(broken);
  const marked = failed.filter(item => isMarkedForRecheck(checks[item.id]));
  const scopeItems = scopedBookmarks.filter(broken);
  const scopeMarked = scopeItems.filter(item => isMarkedForRecheck(checks[item.id]));
  const looking = $('#scope-select')?.value || 'all';
  return {
    listed: list.length,
    failed: failed.length,
    marked: marked.length,
    scopeFailed: scopeItems.length,
    scopeMarked: scopeMarked.length,
    scope: analysisScopeTitle(looking),
  };
}
function inboxHealthMarkCopy(facts) {
  if (!facts) return '';
  const zh = language === 'zh';
  const scope = zh ? `「${facts.scope}」` : `“${facts.scope}”`;
  return zh
    ? `待处理里现在 ${facts.failed} 条标成失效，其中 ${facts.marked} 条标了再查。链接检查里${scope}现在 ${facts.scopeFailed} 条失效，其中 ${facts.scopeMarked} 条标了再查。失效标记留在两边，不因为这条还在待处理里就多算一条，切语言时按现在的筛选重数。`
    : `Review inbox marks ${englishCount(facts.failed, 'item')} as a broken link, and ${facts.marked} of them ${facts.marked === 1 ? 'is' : 'are'} marked to look at again. Link check counts ${englishCount(facts.scopeFailed, 'broken mark')} in ${scope}, ${facts.scopeMarked} of them marked to look at again. The mark stays on both sides. Staying in review does not add another one. Switching language recounts the filters checked now.`;
}
function inboxNoteTagRecountCopy(scopeId) {
  const looking = scopeId || $('#scope-select')?.value || 'all';
  const savedBookmarks = scopedBookmarks;
  const savedFolders = scopedFolders;
  if (scopeId) {
    const scoped = scopeFromLoadedTree(scopeId);
    scopedBookmarks = scoped.bookmarks;
    scopedFolders = scoped.folders;
  }
  let facts;
  try { facts = inboxNoteTagFacts(); }
  finally {
    scopedBookmarks = savedBookmarks;
    scopedFolders = savedFolders;
  }
  facts = { ...facts, scope: analysisScopeTitle(looking) };
  const zh = language === 'zh';
  const scope = zh ? `「${facts.scope}」` : `“${facts.scope}”`;
  return zh
    ? `待处理按现在的范围重数，仍是 ${facts.total} 条。其中有笔记 ${facts.notes} 条，有标签 ${facts.tags} 条。范围是${scope}。加上或去掉笔记、标签不会让一条进出待处理。`
    : `Review recounts this scope and is still ${englishCount(facts.total, 'item')}. ${englishCount(facts.notes, 'item')} ${facts.notes === 1 ? 'has' : 'have'} a note and ${englishCount(facts.tags, 'item')} ${facts.tags === 1 ? 'has' : 'have'} tags. The scope is ${scope}. Adding or removing a note or tags does not add or drop an item from review.`;
}

function summarySavedCopy(args = {}) {
  const removedNow = args.removed === true;
  const changedElsewhere = args.elsewhere === true;
  const inbox = inboxNoteTagRecountCopy(args.scopeId);
  const place = settingsStartedLine(args.scopeId, args.scope);
  const lead = changedElsewhere
    ? (language === 'zh' ? '摘要已按这一页保存。另一页刚才打开的内容和现在留下的不一样。以后的分析不会盖掉这篇摘要。' : 'The summary was saved from this page. What the other page had open is not what stayed. A later analysis does not replace this summary.')
    : removedNow
    ? (language === 'zh' ? '摘要已去掉。笔记和标签还在。以后的分析不会再写回摘要。' : 'Summary removed. The note and tags are still there. A later analysis will not write a summary back.')
    : (language === 'zh' ? '摘要已保存。笔记和标签没有改动。以后的分析不会盖掉这篇摘要。' : 'Summary saved. The note and tags were not changed. A later analysis does not replace this summary.');
  return [lead, place, inbox].filter(Boolean).join(' ');
}
function inboxNewDuplicateFacts() {
  const looking = $('#scope-select')?.value || 'all';
  const inboxScope = looking === 'all' ? allBookmarks : scopedBookmarks;
  const groups = findDuplicateGroups(inboxScope);
  const ordered = [
    ...groups.exact.map(group => ({ type: 'exact', group })),
    ...groups.possible.map(group => ({ type: 'possible', group })),
  ];
  const freshGroups = ordered.filter(item => item.group.some(bookmark => newBookmarkSet.has(bookmark.id)));
  const freshInGroups = new Set(freshGroups.flatMap(item => item.group.filter(bookmark => newBookmarkSet.has(bookmark.id)).map(bookmark => bookmark.id)));
  const previousScope = scopedBookmarks;
  scopedBookmarks = inboxScope;
  let recommended;
  try { recommended = new Set(suggestions().filter(item => item.folder).map(item => item.bookmark.id)); }
  finally { scopedBookmarks = previousScope; }
  const template = currentInboxTemplate();
  const form = $('#inbox-filter-new');
  const filters = form ? inboxFiltersFromForm(template) : template.filters;
  const items = filterInboxItems(inboxScope, { template: { ...template, filters, scope: 'all' }, newIds: newBookmarkSet, suggestionIds: recommended, checks, ancestorsOf: ancestorIdsOf });
  const page = items.slice(0, inboxLimit);
  const listedFresh = items.filter(item => freshInGroups.has(item.id));
  const pageFresh = page.filter(item => freshInGroups.has(item.id));
  return {
    groups: ordered.length,
    freshGroups: freshGroups.length,
    freshInGroups: freshInGroups.size,
    inboxListed: items.length,
    inboxPage: page.length,
    inboxFreshInGroups: listedFresh.length,
    inboxPageFresh: pageFresh.length,
    scope: analysisScopeTitle(looking),
  };
}
function inboxPageDuplicateLine(facts) {
  const total = facts.inboxListed;
  const page = Number.isInteger(facts.inboxPage) ? facts.inboxPage : total;
  const matched = facts.inboxFreshInGroups;
  const onPage = Number.isInteger(facts.inboxPageFresh) ? facts.inboxPageFresh : matched;
  const hidden = Math.max(0, matched - onPage);
  const zh = language === 'zh';
  if (page >= total) {
    const matchedLine = matched === 0
      ? 'none of them are also in those groups'
      : `${matched} of them ${matched === 1 ? 'is' : 'are'} also in those groups`;
    return zh
      ? `待处理里现在有 ${total} 条，这一页都列出来了，其中 ${matched} 条也在这些重复组里。`
      : `Review inbox lists ${englishCount(total, 'item')} now, all on this page, and ${matchedLine}.`;
  }
  return zh
    ? `待处理里现在有 ${total} 条，这一页列出 ${page} 条，其中 ${onPage} 条也在这些重复组里。还有 ${hidden} 条也在这些重复组里，要再点一次才列出来。`
    : `Review inbox lists ${englishCount(total, 'item')} now. This page lists ${page}, and ${onPage} of them ${onPage === 1 ? 'is' : 'are'} also in those groups. ${hidden} more ${hidden === 1 ? 'is' : 'are'} also in those groups and ${hidden === 1 ? 'appears' : 'appear'} after one more click.`;
}
function inboxNewDuplicateCopy(facts) {
  if (!facts) return '';
  const zh = language === 'zh';
  const freshGroups = facts.freshGroups;
  const fresh = facts.freshInGroups;
  const scope = facts.scope;
  const pageLine = inboxPageDuplicateLine(facts);
  if (!facts.groups) {
    const none = zh
      ? `「${scope}」里现在没有重复组。`
      : `“${scope}” has no duplicate groups now.`;
    return `${none}${zh ? '' : ' '}${pageLine}`;
  }
  if (!freshGroups) {
    const none = zh
      ? `「${scope}」里的重复组现在是 ${facts.groups} 组。这些组里没有新书签。`
      : `“${scope}” has ${facts.groups} duplicate ${facts.groups === 1 ? 'group' : 'groups'} now. None of them includes a new bookmark.`;
    return `${none}${zh ? '' : ' '}${pageLine}`;
  }
  const lead = zh
    ? `「${scope}」里的重复组现在是 ${facts.groups} 组，其中 ${freshGroups} 组含新书签，一共 ${fresh} 条新书签。`
    : `“${scope}” has ${facts.groups} duplicate ${facts.groups === 1 ? 'group' : 'groups'} now. ${freshGroups} of them ${freshGroups === 1 ? 'includes' : 'include'} a new bookmark, ${fresh} in all.`;
  return `${lead}${zh ? '' : ' '}${pageLine}`;
}

function restoredMetaSentence(note, tags, summary) {
  const zh = language === 'zh';
  const parts = [note ? (zh ? '笔记' : 'the note') : '', summary ? (zh ? '摘要' : 'the summary') : '', tags ? (zh ? '标签' : 'the tags') : ''].filter(Boolean);
  if (!parts.length) return '';
  const named = zh
    ? (parts.length === 3 ? '笔记、摘要和标签' : parts.join('和'))
    : (parts.length === 1 ? parts[0] : parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts[0]}, ${parts[1]} and ${parts[2]}`);
  const singular = parts.length === 1 && !tags;
  const sentence = zh ? `${named}回到了这一条上。` : `${named[0].toUpperCase()}${named.slice(1)} ${singular ? 'is' : 'are'} back on this one.`;
  return zh ? `${t('restored')}。${sentence}` : `${t('restored')}. ${sentence}`;
}
function duplicateUndoStatus(detail) {
  if (!detail || typeof detail !== 'object') return '';
  const zh = language === 'zh';
  const bookmarks = Number.isInteger(detail.bookmarks) ? detail.bookmarks : duplicateScopeCounts().bookmarks;
  const groups = Number.isInteger(detail.groups) ? detail.groups : duplicateScopeCounts().groups;
  const restoredNote = detail.note === true;
  const restoredTags = detail.tags === true;
  const restoredSummary = detail.summary === true;
  const meta = restoredMetaSentence(restoredNote, restoredTags, restoredSummary)
    || (zh ? `${t('restored')}。这一条没有笔记、摘要或标签要放回。` : `${t('restored')}. This one had no note, summary or tags to put back.`);
  const again = zh
    ? '再删一次会再问一次，留下的那条还在。'
    : 'Removing it again asks again. The one you kept stays.';
  const scopeThen = detail.batchScope || '';
  const scopeNow = libraryScopePath();
  const moved = scopeThen && scopeThen !== scopeNow;
  const lead = zh
    ? (moved
      ? `已撤销这次删除。这句是「${scopeThen}」的撤销。当前范围「${scopeNow}」现在 ${bookmarks} 条，重复组重算后是 ${groups} 组。${detail.cross ? ' ' + detail.cross : ''}`
      : `已撤销这次删除。当前范围现在 ${bookmarks} 条，重复组重算后是 ${groups} 组。${detail.cross ? ' ' + detail.cross : ''}`)
    : (moved
      ? `Undid this removal. This line is the undo from “${scopeThen}”. This scope, “${scopeNow}”, now has ${bookmarks}. Duplicate groups were counted again: ${groups}.${detail.cross ? ' ' + detail.cross : ''}`
      : `Undid this removal. This scope now has ${bookmarks}. Duplicate groups were counted again: ${groups}.${detail.cross ? ' ' + detail.cross : ''}`);
  return [lead, meta, duplicateTagRecountCopy(detail.tagFacts, detail.mergeFacts), duplicateHealthUndoCopy(detail), again].filter(Boolean).join(' ');
}
function duplicateRemovalStatus(detail) {
  if (!detail || typeof detail !== 'object') return '';
  if (detail.kind === 'undo') return duplicateUndoStatus(detail);
  const zh = language === 'zh';
  const count = Number.isInteger(detail.count) ? detail.count : 0;
  const bookmarks = Number.isInteger(detail.bookmarks) ? detail.bookmarks : duplicateScopeCounts().bookmarks;
  const groups = Number.isInteger(detail.groups) ? detail.groups : duplicateScopeCounts().groups;
  const scopeThen = detail.batchScope || '';
  const scopeNow = libraryScopePath();
  const moved = scopeThen && scopeThen !== scopeNow;
  const lead = zh
    ? (moved
      ? `已删除 ${count} 条。这句是「${scopeThen}」的删除。当前范围「${scopeNow}」现在 ${bookmarks} 条，重复组重算后是 ${groups} 组。`
      : `已删除 ${count} 条。当前范围现在 ${bookmarks} 条，重复组重算后是 ${groups} 组。`)
    : (moved
      ? `Removed ${count}. This line is the removal from “${scopeThen}”. This scope, “${scopeNow}”, now has ${bookmarks}. Duplicate groups were counted again: ${groups}.`
      : `Removed ${count}. This scope now has ${bookmarks}. Duplicate groups were counted again: ${groups}.`);
  const cross = detail.cross ? (zh ? detail.cross : ' ' + detail.cross) : '';
  const lines = (Array.isArray(detail.groupNotes) ? detail.groupNotes : []).flatMap(item => duplicateRemovalLinesFromCounts(item.kept, item.removed));
  const again = zh
    ? '撤销后会按这个范围再数一次。再删仍要先确认。'
    : 'Undo counts this scope again. Removing them again asks first.';
  const tags = duplicateTagRecountCopy(detail.tagFacts, detail.mergeFacts);
  const steps = duplicateBatchStepCopy(detail.batchSteps, detail.batchScope);
  return [lead + cross, steps, tags, duplicateHealthRemovalCopy(detail), ...lines, again].filter(Boolean).join(' ');
}
function showDuplicateRemovalStatus(detail) {
  const node = duplicateRemovalStatusNode();
  if (!node) return;
  node.dataset.detail = JSON.stringify(detail);
  node.textContent = duplicateRemovalStatus(detail);
  if (detail?.search) node.dataset.searchOnly = '1';
  else delete node.dataset.searchOnly;
  const list = $('#duplicates-list');
  if (list && node.parentElement !== list) list.prepend(node);
}
function rewriteDuplicateRemovalStatus() {
  const node = $('#duplicates-list [data-duplicate-status]');
  if (!node?.dataset.detail) return;
  let detail = null;
  try { detail = JSON.parse(node.dataset.detail); } catch { detail = null; }
  if (!detail) return;
  if (node.dataset.searchOnly === '1') {
    let saved = null;
    try { saved = JSON.parse(node.dataset.detail || 'null'); } catch { saved = null; }
    const searchLine = t('healthSearchRestored');
    const currentScope = libraryScopePath();
    const carried = saved?.kind === 'undo' ? duplicateUndoStatus({ ...saved, search: false, batchScope: currentScope, cross: inboxNewDuplicateCopy(inboxNewDuplicateFacts()) }) : '';
    node.textContent = [searchLine, carried].filter(Boolean).join(' ');
    const toastNode = $('#toast');
    if (toastNode && toastNode.dataset.toastKey === 'duplicateUndoStatus') toastNode.textContent = node.textContent;
    return;
  }
  if (detail.kind === 'undo' || detail.kind === 'remove') {
    const counts = duplicateScopeCounts();
    detail = { ...detail, bookmarks: counts.bookmarks, groups: counts.groups, tagFacts: duplicateTagFacts(), cross: inboxNewDuplicateCopy(inboxNewDuplicateFacts()), health: duplicateHealthCopy(), healthFacts: duplicateHealthFacts() };
    node.dataset.detail = JSON.stringify(detail);
  }
  node.textContent = duplicateRemovalStatus(detail);
}
function duplicateRemovalNote(detail) {
  if (!detail || !Number.isInteger(detail.count)) return '';
  const count = detail.count;
  const lead = language === 'zh'
    ? `已删掉 ${count} 条重复。`
    : `Removed ${count} duplicate${count === 1 ? '' : 's'}.`;
  const groups = Array.isArray(detail.groups) ? detail.groups : [];
  const lines = groups.flatMap(item => duplicateRemovalLinesFromCounts(item.kept, item.removed));
  return [lead, duplicateHealthRemovalCopy(detail), ...lines].filter(Boolean).join(' ');
}

function duplicateExtraNote(bookmark) {
  const entry = metadata[bookmark.id];
  const bits = [];
  if (noteText(entry).trim()) bits.push(language === 'zh' ? '有笔记' : 'Has a note');
  const tags = Array.isArray(entry?.tags) ? entry.tags.filter(tag => typeof tag === 'string' && tag.trim()) : [];
  if (tags.length) bits.push(language === 'zh' ? `有标签：${tags.join('、')}` : `Has tags: ${tags.join(', ')}`);
  if (hasRule(bookmark, 'protect')) bits.push(language === 'zh' ? '不能移动或删除' : 'Cannot be moved or removed');
  return bits.length ? `\n${bits.join(language === 'zh' ? ' · ' : ' · ')}` : '';
}

function duplicateAddedAt(bookmark) {
  const added = Number(bookmark?.dateAdded);
  return Number.isFinite(added) ? added : Number.POSITIVE_INFINITY;
}
function keepDuplicateByAge(visible, which) {
  for (const item of visible || []) {
    const plan = duplicateGroupPlan(item.group, item.type);
    const removable = item.group.filter(bookmark => !hasRule(bookmark, 'protect'));
    const pool = removable.length ? removable : item.group;
    const ranked = [...pool].sort((a, b) => {
      const delta = duplicateAddedAt(a) - duplicateAddedAt(b);
      if (delta) return which === 'newest' ? -delta : delta;
      return String(a.id).localeCompare(String(b.id));
    });
    if (ranked[0]) duplicateKeep.set(plan.key, ranked[0].id);
  }
  renderDuplicates();
  const whichLabel = language === 'zh' ? (which === 'newest' ? '最新的' : '最早的') : (which === 'newest' ? 'newest' : 'oldest');
  toast(t('duplicateKeptByAge', { which: whichLabel }), { key: 'duplicateKeptByAge', args: { which: whichLabel } });
}
function removeSelectedDuplicates(ordered, button) {
  const chosen = ordered.filter(item => duplicateSelected.has(duplicateGroupKey(item.group, item.type)))
    .map(item => {
      const key = duplicateGroupKey(item.group, item.type);
      const picked = document.querySelector(`[data-group-key="${CSS.escape(key)}"] input[type="radio"]:checked`);
      const keepId = picked?.value || duplicateKeep.get(key);
      if (keepId) duplicateKeep.set(key, keepId);
      return { ...item, keepId };
    });
  return removeDuplicateGroups(chosen, button);
}
function duplicateKeepFromCard(key, fallback) {
  const opened = $('#action-confirm [data-duplicate-plans]');
  const openedScope = opened?.dataset.duplicateScope || '';
  const currentScope = $('#scope-select')?.value || 'all';
  // A confirm that is already open belongs to the folder it started in.
  // Radios redrawn for another folder must not replace that choice.
  if (confirmInFlight || (openedScope && openedScope !== currentScope)) return duplicateKeep.get(key) || fallback;
  const picked = document.querySelector(`[data-group-key="${CSS.escape(key)}"] input[type="radio"]:checked`);
  return picked?.value || duplicateKeep.get(key) || fallback;
}
async function removeDuplicateGroups(plans, button) {
  const prepared = plans.map(item => {
    const plan = duplicateGroupPlan(item.group, item.type);
    const keepId = duplicateKeepFromCard(plan.key, item.keepId || plan.keep?.id);
    if (keepId) duplicateKeep.set(plan.key, keepId);
    return { ...item, ...plan, keepId };
  }).map(item => {
    const removable = item.group.filter(bookmark => !hasRule(bookmark, 'protect'));
    const preferred = removable.find(bookmark => bookmark.id === item.keepId) || removable[0];
    const keep = preferred || item.group.find(bookmark => bookmark.id === item.keepId);
    const extras = removable.filter(bookmark => bookmark.id !== keep?.id);
    return { ...item, keep, extras };
  });
  if (operationActive) return toast(t('duplicateBusy'));
  if (!prepared.length) return toast(t('duplicateBatchNone'));
  if (prepared.length > 20) return toast(t('duplicateBatchTooMany', { max: 20 }));
  const seenBookmark = new Map();
  for (const item of prepared) {
    for (const bookmark of item.group) {
      const previous = seenBookmark.get(bookmark.id);
      if (previous && previous !== item.key) return toast(t('duplicateBatchOverlap'));
      seenBookmark.set(bookmark.id, item.key);
    }
  }
  const lockedGroup = prepared.find(item => item.group.filter(bookmark => !hasRule(bookmark, 'protect')).length < 2);
  if (lockedGroup) {
    const named = lockedGroup.group.find(item => hasRule(item, 'protect')) || lockedGroup.group[0];
    return toast(t('duplicateProtectedNamed', { title: displayTitle(named) }), { key: 'duplicateProtectedNamed', args: { title: displayTitle(named) } });
  }
  if (prepared.some(item => !item.keep || !item.extras.length)) return toast(t('duplicateNoneSelected'));
  const protectedBookmarks = prepared.flatMap(item => item.group).filter(item => hasRule(item, 'protect'));
  const openedScopeId = $('#scope-select')?.value || 'all';
  const openedScopeName = libraryScopePath();
  const notesWithProtection = [duplicateConfirmBody(prepared, protectedBookmarks.length), duplicateConfirmStartedLine(openedScopeId, openedScopeName)].filter(Boolean).join('\n\n');
  const duplicatePlans = prepared.map(item => ({
    group: item.group.map(bookmark => ({ id: bookmark.id })),
    keep: { id: item.keep.id },
    extras: item.extras.map(bookmark => ({ id: bookmark.id })),
  }));
  const rows = prepared.flatMap(item => [
    { label: t('duplicateKept'), labelKey: 'duplicateKept', bookmarkId: item.keep.id, value: duplicateConfirmValue(item.keep) },
    ...item.extras.map(bookmark => ({ label: t('duplicateRemoved'), labelKey: 'duplicateRemoved', bookmarkId: bookmark.id, value: duplicateConfirmValue(bookmark) })),
    ...item.group.filter(bookmark => hasRule(bookmark, 'protect')).map(bookmark => ({ label: t('duplicateProtectedRow'), labelKey: 'duplicateProtectedRow', bookmarkId: bookmark.id, value: duplicateConfirmValue(bookmark) }))
  ]);
  const title = prepared.length === 1 ? t('duplicateRemoveTitle') : t('duplicateBatchTitle', { count: prepared.length });
  const titleKey = prepared.length === 1 ? 'duplicateRemoveTitle' : 'duplicateBatchTitle';
  const titleArgs = prepared.length === 1 ? null : { count: prepared.length };
  if (!(await confirmAction({ title, titleKey, titleArgs, body: notesWithProtection, duplicatePlans, duplicateProtected: protectedBookmarks.length, rows }))) return toast(t('canceled'));
  if (operationActive) return;
  button.disabled = true;
  operationActive = true;
  let removed = 0;
  let finishedGroups = 0;
  const removalFollowUp = duplicateRemovalFollowUp(prepared);
  const removedResults = prepared.reduce((sum, item) => sum + item.extras.filter(bookmark => readableHealthCheck(checks[bookmark.id])).length, 0);
  const keptResult = prepared.some(item => item.keep && readableHealthCheck(checks[item.keep.id]));
  try {
    await lockMutation(async () => {
      for (const item of prepared) {
        const snapshot = await chrome.bookmarks.getTree();
        const live = flattenBookmarks(snapshot);
        const liveFolders = new Map(live.folders.map(folder => [folder.id, folder]));
        const liveBookmarks = new Map(live.bookmarks.map(bookmark => [bookmark.id, bookmark]));
        const still = item.group.every(bookmark => {
          const current = liveBookmarks.get(bookmark.id);
          return current && current.url === bookmark.url && current.title === bookmark.title && current.parentId === bookmark.parentId && current.path === bookmark.path;
        });
        if (!still) throw new Error(finishedGroups ? 'changed-later' : 'changed');
        const blockedExtra = item.extras.some(bookmark => effectiveRules(liveBookmarks.get(bookmark.id), liveFolders, protectionRules).protect);
        if (blockedExtra) throw new Error(finishedGroups ? 'protected-later' : 'protected');
        const merged = mergeDuplicateMetadata(metadata[item.keep.id], item.extras.map(bookmark => metadata[bookmark.id]));
        if (merged.addedNotes || merged.addedTags) {
          metadata = { ...metadata, [item.keep.id]: merged.entry };
          await chrome.storage.local.set({ metadata });
        }
        const stored = await chrome.storage.local.get({ history: [] });
        if (!Array.isArray(stored.history)) throw new Error('history');
        let unresolved = stored.history.filter(entry => !entry || ![undefined, 'applied', 'undone'].includes(entry.state)).length;
        if (unresolved + item.extras.length > 500) throw new Error('history full');
        const kept = [];
        for (const entry of stored.history) {
          if (!entry || ![undefined, 'applied', 'undone'].includes(entry.state)) { kept.push(entry); unresolved--; }
          else if (kept.length + unresolved < 500 - item.extras.length) kept.push(entry);
        }
        const entries = item.extras.map(bookmark => {
          const current = liveBookmarks.get(bookmark.id) || bookmark;
          const removedMeta = metadata[current.id];
          const savedCheck = readableHealthCheck(checks[current.id]) ? checks[current.id] : null;
          return {
            id: crypto.randomUUID(), action: 'remove', bookmarkId: current.id, title: current.title, url: current.url,
            fromId: current.parentId, fromIndex: current.index, fromPath: current.path, at: Date.now(), undone: false, state: 'pending',
            removedMeta: removedMeta && typeof removedMeta === 'object' ? removedMeta : null,
            linkCheck: savedCheck
          };
        });
        history = [...entries, ...kept];
        await chrome.storage.local.set({ history });
        for (const entry of entries) {
          const [current] = await chrome.bookmarks.get(entry.bookmarkId);
          const removedBefore = entries.slice(0, entries.indexOf(entry)).filter(earlier => earlier.fromId === entry.fromId && earlier.fromIndex < entry.fromIndex).length;
          const expectedIndex = entry.fromIndex - removedBefore;
          if (!current || current.unmodifiable || current.url !== entry.url || (current.title || current.url) !== entry.title || current.parentId !== entry.fromId || current.index !== expectedIndex) throw new Error(finishedGroups || removed ? 'changed-later' : 'changed after journal');
          await chrome.bookmarks.remove(entry.bookmarkId);
          removed++;
          delete checks[entry.bookmarkId];
          if (metadata[entry.bookmarkId]) delete metadata[entry.bookmarkId];
          history = history.map(saved => saved.id === entry.id ? { ...saved, state: 'applied' } : saved);
          const nextStore = { history, checks };
          if (entry.removedMeta) nextStore.metadata = metadata;
          await chrome.storage.local.set(nextStore);
        }
        finishedGroups++;
        duplicateSelected.delete(item.key);
        recentActivityId = entries[0]?.id || recentActivityId;
      }
      const batchSteps = duplicateBatchSteps(prepared);
      const batchScope = libraryScopePath();
      await refresh();
      const node = $('#check-progress');
      const removalDetail = { count: removed, groups: removalFollowUp.groups, removedResults, keptResult, healthFacts: duplicateHealthFacts() };
      if (node && !controller) {
        node.dataset.healthHold = '1';
        rememberDuplicateRemovalNote(removalDetail);
        node.textContent = duplicateRemovalNote(removalDetail);
      }
      const counts = duplicateScopeCounts();
      const duplicateDetail = { kind: 'remove', count: removed, groupNotes: removalFollowUp.groups, bookmarks: counts.bookmarks, groups: counts.groups, tagFacts: duplicateTagFacts(), mergeFacts: duplicateMergeFacts(prepared), removedResults, keptResult, cross: inboxNewDuplicateCopy(inboxNewDuplicateFacts()), health: duplicateHealthCopy(), healthFacts: duplicateHealthFacts(), batchSteps, batchScope };
      showDuplicateRemovalStatus(duplicateDetail);
      toast([t('duplicateRemovedToast', { count: removed }), duplicateRemovalStatus(duplicateDetail)].filter(Boolean).join(' '), { key: 'duplicateRemovalStatus', args: duplicateDetail });
      await noteIndexAfterChange('remove', removed, '#duplicates-list');
    });
  } catch (error) {
    const changed = error?.message === 'changed' || error?.message === 'changed after journal';
    const later = error?.message === 'changed-later' || error?.message === 'protected-later';
    toast(later
      ? t('duplicateBatchPartial', { done: finishedGroups, count: removed })
      : removed
        ? t('duplicatePartial', { count: removed })
        : error?.message === 'protected'
          ? (language === 'zh' ? '这一组里有一条现在不能移动或删除，所以都没有删。' : 'One bookmark in this group cannot be moved or removed now, so nothing in it was removed.')
          : (changed ? t('duplicateRemoveError') : (language === 'zh' ? '这一组没有删完。请看操作记录。' : 'This group was not finished. Check the activity log.')));
    button.disabled = false;
    await refresh();
  } finally { operationActive = false; }
}
async function removeDuplicateGroup(group, keepId, button) {
  return removeDuplicateGroups([{ type: 'exact', group, keepId }], button);
}

async function markUndoBlocked(entry) {
  if (!entry?.id || entry.undoBlocked) return;
  entry.undoBlocked = true;
  const stored = await chrome.storage.local.get({ history: [] });
  const next = (Array.isArray(stored.history) ? stored.history : []).map(item => item?.id === entry.id ? { ...item, undoBlocked: true } : item);
  await chrome.storage.local.set({ history: next });
  history = storedHistory(next);
  if (view === 'activity') renderHistory();
}


function searchBatchCopy(count, protectedCount, left) {
  return {
    count: language === 'zh' ? count : englishCount(count, 'bookmark'),
    protected: language === 'zh' ? protectedCount : englishCount(protectedCount, 'bookmark'),
    left: language === 'zh' ? left : englishCount(left, 'bookmark'),
  };
}
async function undoSearchBatch(batchId, kind, protectedCount, button) {
  if (operationActive || !batchId) return;
  const rows = history.filter(entry => entry?.searchBatchId === batchId && !entry.undone && activitySettled(entry) && (kind === 'remove' ? entry.action === 'remove' : entry.fromPath && entry.toPath));
  if (rows.length < 2) return toast(t('searchBatchUndoNone'), { key: 'searchBatchUndoNone' });
  rows.sort((a, b) => (b.at || 0) - (a.at || 0));
  const previewCount = Math.min(rows.length, 8);
  const countArgs = searchBatchCopy(rows.length, protectedCount, 0);
  if (!(await confirmAction({
    title: t('searchBatchUndoTitle', { count: countArgs.count }),
    titleKey: 'searchBatchUndoTitle',
    titleArgs: { count: rows.length },
    body: t('searchBatchUndoBody', { ...countArgs, shown: previewCount, hidden: rows.length - previewCount }),
    bodyKey: 'searchBatchUndoBody',
    bodyArgs: { count: rows.length, protected: protectedCount, shown: previewCount, hidden: rows.length - previewCount },
    rows: rows.slice(0, previewCount).map(entry => ({ label: entry.title || '', value: kind === 'remove' ? (entry.fromPath || '') : `${entry.toPath} → ${entry.fromPath}` })),
  }))) return toast(t('canceled'));
  button.disabled = true;
  operationActive = true;
  undoSearchBatch.running = true;
  let done = 0;
  let left = 0;
  try {
    for (const entry of rows) {
      let applied = false;
      try {
        if (kind === 'remove') await undoRemoval(entry, button);
        else await undoMove(entry, button);
        applied = history.some(item => item?.id === entry.id && item.undone);
      } catch { applied = false; }
      if (applied) done += 1;
      else left += 1;
    }
    toast(t('searchBatchUndoDone', searchBatchCopy(done, protectedCount, left)), { key: 'searchBatchUndoDone', args: { count: done, protected: protectedCount, left } });
  } finally {
    undoSearchBatch.running = false;
    operationActive = false;
    if (button) button.disabled = false;
  }
}

async function undoRemoval(entry, button) {
  if ((operationActive && !undoSearchBatch.running) || entry.action !== 'remove') return;
  const fromSearchBatch = Boolean(undoSearchBatch.running);
  if (fromSearchBatch) operationActive = false;
  const folder = folderMap.get(entry.fromId);
  if (!folder) { await markUndoBlocked(entry); return toast(undoMismatchCopy('remove'), { key: 'undoMismatch', args: { kind: 'remove' } }); }
  if (hasRule(folder, 'protect')) return toast(protectedDeleteBlockCopy(), { key: 'protectedDeleteBlock' });
  button.disabled = true;
  operationActive = true;
  let created = false;
  try {
    await lockMutation(async () => {
      const live = flattenBookmarks(await chrome.bookmarks.getTree());
      const liveFolders = new Map(live.folders.map(item => [item.id, item]));
      const destination = liveFolders.get(entry.fromId);
      if (!destination || destination.id !== entry.fromId) throw new Error('changed');
      if (effectiveRules(destination, liveFolders, protectionRules).protect) throw new Error('protected');
      if (live.bookmarks.some(item => item.id === entry.bookmarkId)) throw new Error('still there');
      const stored = await chrome.storage.local.get({ history: [] });
      const matches = stored.history.filter(item => item?.id === entry.id);
      const saved = matches[0];
      if (matches.length !== 1 || saved.undone || saved.action !== 'remove' || ![undefined, 'applied'].includes(saved.state) || saved.bookmarkId !== entry.bookmarkId || saved.fromId !== entry.fromId || saved.fromIndex !== entry.fromIndex || saved.fromPath !== entry.fromPath || saved.url !== entry.url || saved.title !== entry.title) throw new Error('history changed');
      const [parent] = await chrome.bookmarks.get(saved.fromId);
      if (!parent || parent.url || parent.unmodifiable) throw new Error('missing folder');
      const siblings = await chrome.bookmarks.getChildren(saved.fromId);
      const returnedBefore = stored.history.filter(item => item && item.id !== saved.id && item.undone && item.action !== 'remove' && item.fromId === saved.fromId && item.toId && item.toId !== saved.fromId && Number.isInteger(item.fromIndex) && Number.isInteger(saved.fromIndex) && item.fromIndex <= saved.fromIndex && Number(item.at) < Number(saved.at)).length;
      history = stored.history.map(item => item?.id === entry.id ? { ...item, state: 'undo-pending' } : item);
      await chrome.storage.local.set({ history });
      const createdBookmark = await chrome.bookmarks.create({
        parentId: saved.fromId,
        title: saved.title,
        url: saved.url,
        index: Math.min((saved.fromIndex ?? siblings.length) + returnedBefore, siblings.length)
      });
      created = true;
      history = history.map(item => item.id === entry.id ? { ...item, undone: true, state: 'undone', restoredId: createdBookmark.id } : item);
      await chrome.storage.local.set({ history });
      if (newBookmarkSet.has(entry.bookmarkId)) {
        newBookmarkSet.add(createdBookmark.id);
        newBookmarkIds = [...newBookmarkSet];
      }
      const addedIds = importNotice?.addedIds || [];
      if (importNotice && addedIds.includes(entry.bookmarkId) && !addedIds.includes(createdBookmark.id)) {
        importNotice = { ...importNotice, addedIds: [...addedIds, createdBookmark.id] };
      }
      const storedNotes = await chrome.storage.local.get({ metadata: {}, protectionRules: {}, checks: {} });
      const sourceNotes = storedObject(storedNotes.metadata);
      if (saved.removedMeta && typeof saved.removedMeta === 'object' && !sourceNotes[entry.bookmarkId] && !sourceNotes[createdBookmark.id]) sourceNotes[entry.bookmarkId] = saved.removedMeta;
      const carried = reattachMetadata(sourceNotes, entry.bookmarkId, createdBookmark.id);
      const carriedRules = reattachRules(storedRules(storedNotes.protectionRules), entry.bookmarkId, createdBookmark.id);
      const carriedChecks = readableHealthCheck(saved.linkCheck) && !readableHealthCheck(storedCheckReport(storedNotes.checks).checks[createdBookmark.id])
        ? { ...storedCheckReport(storedNotes.checks).checks, [createdBookmark.id]: saved.linkCheck }
        : reattachHealthCheck(storedCheckReport(storedNotes.checks).checks, entry.bookmarkId, createdBookmark.id);
      const notesChanged = JSON.stringify(carried) !== JSON.stringify(storedObject(storedNotes.metadata));
      const rulesChanged = JSON.stringify(carriedRules) !== JSON.stringify(storedRules(storedNotes.protectionRules));
      const checksChanged = JSON.stringify(carriedChecks) !== JSON.stringify(storedCheckReport(storedNotes.checks).checks);
      if (notesChanged) metadata = carried;
      if (rulesChanged) protectionRules = carriedRules;
      if (checksChanged) checks = carriedChecks;
      if (notesChanged || rulesChanged || checksChanged) {
        const nextStore = {};
        if (notesChanged) nextStore.metadata = carried;
        if (rulesChanged) nextStore.protectionRules = carriedRules;
        if (checksChanged) nextStore.checks = carriedChecks;
        await chrome.storage.local.set(nextStore);
      }
      recentActivityId = entry.id;
      const backToSearch = Boolean($('#search-input')?.value.trim());
      const restoredId = createdBookmark.id;
      const keptCheck = readableHealthCheck(checks[restoredId]);
      const restoredMeta = metadata[restoredId] || {};
      const restoredNote = Boolean(noteText(restoredMeta).trim());
      const restoredTags = Array.isArray(restoredMeta.tags) && restoredMeta.tags.some(tag => typeof tag === 'string' && tag.trim());
      const restoredSummary = entryHasWrittenSummary(restoredMeta);
      await refresh();
      const counts = duplicateScopeCounts();
      const undoDetail = { kind: 'undo', note: restoredNote, tags: restoredTags, summary: restoredSummary, checkFollowed: Boolean(keptCheck), search: backToSearch, bookmarks: counts.bookmarks, groups: counts.groups, tagFacts: duplicateTagFacts(), mergeFacts: (restoredNote || restoredTags) && metadata[restoredId] ? { notes: restoredNote ? 1 : 0, tags: restoredTags ? (metadata[restoredId].tags || []).length : 0, sameTags: 0, keptMerged: true } : null, cross: inboxNewDuplicateCopy(inboxNewDuplicateFacts()), health: duplicateHealthCopy(), healthFacts: duplicateHealthFacts(), importId: restoredId, batchScope: libraryScopePath() };
      showDuplicateRemovalStatus(undoDetail);
      const undoLine = duplicateUndoStatus(undoDetail);
      const searchLine = backToSearch ? t('healthSearchRestored') : '';
      const importLine = importActionLine('undo-remove', restoredId);
      const fromBulkDelete = Boolean($('#check-progress')?.dataset.healthDelete);
      const bulkLine = fromBulkDelete ? healthDeleteRestoredCopy() : '';
      const undoText = [searchLine, undoLine, bulkLine, importLine].filter(Boolean).join(' ');
      toast(undoText, fromBulkDelete
        ? { key: 'healthDeleteRestored', args: { search: backToSearch } }
        : { key: 'duplicateUndoStatus', args: { ...undoDetail, search: backToSearch } });
      const statusNode = $('#duplicates-list [data-duplicate-status]');
      if (statusNode && backToSearch) statusNode.textContent = undoText;
      folderIndex = buildFolderIndex(allBookmarks, allFolders);
      if (view === 'organize' || view === 'inbox') render();
      if (backToSearch) showView('library');
      const node = $('#check-progress');
      if (node && !controller) {
        const summary = summarizeHealthResults(scopedBookmarks, checks);
        node.dataset.healthHold = '1';
        const suggestionCount = suggestions().length;
        const backInSuggestions = suggestions().some(item => item.bookmark.id === restoredId);
        const bulkRestore = Boolean(node.dataset.healthDelete);
        if (node.dataset.healthDelete) {
          delete node.dataset.healthDelete;
          delete node.dataset.removalProgress;
          node.dataset.healthRestore = '1';
          node.textContent = healthDeleteRestoredCopy();
        } else if (node.dataset.removalProgress) {
          let started = null;
          try { started = JSON.parse(node.dataset.removalProgress); } catch { started = null; }
          const currentId = $('#scope-select')?.value || 'all';
          const movedAway = started && started.scopeId && started.scopeId !== currentId;
          if (movedAway) node.dataset.healthScopePinned = '1';
          else delete node.dataset.healthScopePinned;
        }
        if (!bulkRestore && node.dataset.healthScopePinned !== '1') {
          node.dataset.healthRestore = keptCheck ? 'kept' : 'none';
          const marked = duplicateHealthFacts().marked;
        const markLine = language === 'zh'
          ? `其中失效 ${summary.failed} 条，标了再查 ${marked} 条。`
          : `including ${englishCount(summary.failed, 'link that did not open', 'links that did not open')}. ${marked} ${marked === 1 ? 'is' : 'are'} marked to look at again. `;
        node.textContent = language === 'zh'
          ? (keptCheck
            ? `已恢复这一条。当前范围里现在有 ${scopedBookmarks.length} 条。已保存的检查结果 ${summary.total} 条，${markLine}原来的链接结果跟着这条，这次没有再打开地址。目录建议现在 ${suggestionCount} 条${backInSuggestions ? '，这一条也回到建议里' : ''}。`
            : `已恢复这一条。当前范围里现在有 ${scopedBookmarks.length} 条。已保存的检查结果 ${summary.total} 条，${markLine}这条还没有新的检查结果。这次没有再打开地址。目录建议现在 ${suggestionCount} 条。`)
          : (keptCheck
            ? `Restored this one. This scope now has ${scopedBookmarks.length}. Saved checks: ${summary.total}, ${markLine}The earlier link result stays with it. No address was opened again. Folder suggestions: ${suggestionCount}${backInSuggestions ? '. This one is suggested again' : ''}.`
            : `Restored this one. This scope now has ${scopedBookmarks.length}. Saved checks: ${summary.total}, ${markLine}This one has no new check yet. No address was opened again. Folder suggestions: ${suggestionCount}.`);
        } else if (node.dataset.healthScopePinned === '1') {
          let started = null;
          try { started = JSON.parse(node.dataset.removalProgress || 'null'); } catch { started = null; }
          const startedScope = scopeFromLoadedTree(started?.scopeId);
          const startedSummary = summarizeHealthResults(startedScope.bookmarks, checks);
          const name = started?.scopePath || '';
          const place = language === 'zh'
            ? `开始时的「${name}」现在有 ${startedScope.bookmarks.length} 条`
            : `“${name}”, the folder when this started, now has ${startedScope.bookmarks.length}`;
          node.dataset.healthRestore = keptCheck ? 'kept' : 'none';
          node.textContent = language === 'zh'
            ? `已恢复这一条。${place}。已保存的检查结果 ${startedSummary.total} 条。这次没有再打开地址。`
            : `Restored this one. ${place}. Saved checks: ${startedSummary.total}. No address was opened again.`;
        }
      }
    });
  } catch (error) {
    button.disabled = false;
    if (!created && error?.message !== 'protected') await markUndoBlocked(entry);
    toast(created
      ? (language === 'zh' ? '书签已放回，但操作记录更新失败；请手动核对。' : 'Restored, but the change log could not be updated. Please review manually.')
      : error?.message === 'protected'
        ? protectedDeleteBlockCopy()
        : undoMismatchCopy('remove'), error?.message === 'protected' && !created ? { key: 'protectedDeleteBlock' } : { key: created ? '' : 'undoMismatch', args: { kind: 'remove' } });
    await refresh();
  } finally { if (!fromSearchBatch) operationActive = false; }
}
async function undoMove(entry, button) {
  if (operationActive && !undoSearchBatch.running) return;
  const fromSearchBatch = Boolean(undoSearchBatch.running);
  if (fromSearchBatch) operationActive = false;
  const sourceFolder = folderMap.get(entry.toId), destinationFolder = folderMap.get(entry.fromId);
  let bookmark = allBookmarks.find(item => item.id === entry.bookmarkId);
  try {
    const live = flattenBookmarks(await chrome.bookmarks.getTree());
    bookmark = live.bookmarks.find(item => item.id === entry.bookmarkId) || null;
  } catch { bookmark = null; }
  if (!bookmark || bookmark.parentId !== entry.toId || bookmark.url !== entry.url || (bookmark.title || bookmark.url) !== entry.title || !sourceFolder || !destinationFolder || sourceFolder.id !== entry.toId || destinationFolder.id !== entry.fromId) { await markUndoBlocked(entry); return toast(undoMismatchCopy('move'), { key: 'undoMismatch', args: { kind: 'move' } }); }
  if (hasRule(bookmark,'protect') || hasRule(destinationFolder,'protect')) return toast(protectedDeleteBlockCopy(), { key: 'protectedDeleteBlock' });
  if (operationActive && !undoSearchBatch.running) return;
  const fromBatch = (batchMoveResult?.placements || []).some(row => row.bookmarkId === entry.bookmarkId)
    || (batchMoveResult?.appliedIds || []).includes(entry.bookmarkId);
  const undoScopeId = fromBatch && suggestionJourney?.scopeId ? suggestionJourney.scopeId : ($('#scope-select')?.value || 'all');
  const undoScopeName = fromBatch && suggestionJourney?.scope ? suggestionJourney.scope : libraryScopePath();
  button.disabled = true; operationActive = true;
  let moveAttempted = false;
  try {
    await lockMutation(async()=>{
    const liveTree = flattenBookmarks(await chrome.bookmarks.getTree());
    const liveFolders = new Map(liveTree.folders.map(item=>[item.id,item]));
    const liveBookmark = liveTree.bookmarks.find(item=>item.id===bookmark.id), liveDestination = liveFolders.get(destinationFolder.id);
    if (!liveBookmark || !liveDestination || effectiveRules(liveBookmark,liveFolders,protectionRules).protect || effectiveRules(liveDestination,liveFolders,protectionRules).protect) throw new Error('protected');
    const [current] = await chrome.bookmarks.get(entry.bookmarkId); const [folder] = await chrome.bookmarks.get(entry.fromId);
    if (!current || current.unmodifiable || !folder || folder.url || folder.unmodifiable || current.parentId !== entry.toId || current.url !== entry.url || (current.title || current.url) !== entry.title) throw new Error('changed');
    const siblings = await chrome.bookmarks.getChildren(entry.fromId);
    const stored = await chrome.storage.local.get({ history:[] });
    const matches = stored.history.filter(item=>item?.id===entry.id), saved = matches[0];
    if (matches.length!==1 || saved.undone || ![undefined,'applied','pending'].includes(saved.state) || saved.bookmarkId!==entry.bookmarkId || saved.fromId!==entry.fromId || saved.toId!==entry.toId || saved.fromIndex!==entry.fromIndex || saved.fromPath!==entry.fromPath || saved.toPath!==entry.toPath || saved.url!==entry.url || saved.title!==entry.title) throw new Error('history changed');
    history = stored.history.map(item => item?.id === entry.id ? {...item,state:'undo-pending'} : item); await chrome.storage.local.set({ history });
    const recheck = flattenBookmarks(await chrome.bookmarks.getTree());
    const recheckFolders = new Map(recheck.folders.map(item=>[item.id,item]));
    const recheckBookmark = recheck.bookmarks.find(item=>item.id===entry.bookmarkId), recheckDestination = recheckFolders.get(entry.fromId);
    if (!recheckBookmark || !recheckDestination || recheckBookmark.parentId!==entry.toId || recheckBookmark.title!==entry.title || recheckBookmark.url!==entry.url || recheckDestination.id!==entry.fromId || effectiveRules(recheckBookmark,recheckFolders,protectionRules).protect || effectiveRules(recheckDestination,recheckFolders,protectionRules).protect) throw new Error('changed after journal');
    moveAttempted = true;
    await chrome.bookmarks.move(entry.bookmarkId,{ parentId:saved.fromId, index:Math.min(saved.fromIndex ?? siblings.length,siblings.length) });
    try {
      history = history.map(item => item.id === entry.id ? {...item,undone:true,state:'undone'} : item); await chrome.storage.local.set({ history });
    } catch {
      toast(language === 'zh' ? '书签已移回，但操作记录更新失败；请手动核对。' : 'Moved back, but the change log could not be updated. Please review manually.');
      await refresh(); return;
    }
    const backToSearch = Boolean($('#search-input')?.value.trim());
    const carried = linkResultCopy(bookmark);
    const restoredLine = carried
      ? (language === 'zh' ? `已经放回。链接结果「${carried.tag}」还是移动前的那一份。` : `Put back. The link result “${carried.tag}” is still the one from before the move.`)
      : '';
    if (!backToSearch && carried) {
      movedNoteId = entry.bookmarkId;
      movedNoteView = `${activeReviewTemplateId}|${$('#scope-select')?.value || 'all'}`;
    }
    await refresh();
    const importLine = importActionLine('undo-move', entry.bookmarkId);
    const searchQuery = $('#search-input')?.value.trim() || '';
    const recount = backToSearch ? searchMoveRecountCopy(searchQuery, { moved: 1, stayed: 0, undone: true }) : '';
    suggestionUndoHeld = { id: entry.bookmarkId, scopeId: undoScopeId, scope: undoScopeName };
    const singleSuggestion = !backToSearch && suggestions().some(item => item.bookmark.id === entry.bookmarkId && item.folder);
    if (singleSuggestion) {
      acceptedSuggestionNote = {
        id: entry.bookmarkId,
        kind: 'accepted',
        templateId: activeReviewTemplateId,
        scopeId: $('#scope-select')?.value || 'all',
      };
    } else if (!backToSearch && suggestionJourney) suggestionJourney = { ...suggestionJourney, kind: 'undone', acted: 1 };
    suggestionUndoHeld = { id: entry.bookmarkId, scopeId: undoScopeId, scope: undoScopeName };
    const undoText = [singleSuggestion ? suggestionUndoOneCopy(entry.bookmarkId) : (restoredLine ? `${t('undone')} ${restoredLine}` : t('undone')), recount, importLine].filter(Boolean).join(' ');
    toast(undoText, singleSuggestion ? { key: 'suggestionUndoBack', args: { id: entry.bookmarkId } } : backToSearch ? { key: 'searchMoveRecount', args: { moved: 1, stayed: 0, undone: true, query: searchQuery, importLine } } : { key: 'activityUndoMove', args: { id: entry.bookmarkId, importLine } });
    if (backToSearch) showView('library');
    });
  } catch (error) { button.disabled = false; toast(moveAttempted ? (language === 'zh' ? '撤销结果待核对，请检查书签和操作记录。' : 'Undo status is uncertain. Please check the bookmark and activity log.') : error?.message === 'protected' ? protectedDeleteBlockCopy() : undoMismatchCopy('move'), error?.message === 'protected' && !moveAttempted ? { key: 'protectedDeleteBlock' } : { key: moveAttempted ? '' : 'undoMismatch', args: { kind: 'move' } }); await refresh(); }
  finally { if (!fromSearchBatch) operationActive = false; }
}

async function undoBatchMoves(button) {
  if (operationActive || !batchMoveResult?.journalIds?.length) return;
  const ids = batchMoveResult.journalIds.filter(id => history.some(entry => entry?.id === id && !entry.undone && activitySettled(entry) && entry.fromPath && entry.toPath));
  if (!ids.length) return toast(t('batchUndoNone'));
  const rows = ids.map(id => history.find(entry => entry.id === id)).filter(Boolean);
  rows.sort((a, b) => (b.at || 0) - (a.at || 0));
  const previewCount = Math.min(rows.length, 8);
  const protectedCount = batchProtectedSkipped();
  const undoArgs = { moved: batchMoveResult.applied, count: rows.length, protected: protectedCount, shown: previewCount, hidden: rows.length - previewCount };
  if (!(await confirmAction({
    title: t('batchUndoTitle', { count: rows.length }),
    titleKey: 'batchUndoTitle',
    titleArgs: { count: rows.length },
    body: t('batchUndoBody', {
      ...undoArgs,
      moved: language === 'zh' ? undoArgs.moved : englishCount(undoArgs.moved, 'bookmark'),
      count: language === 'zh' ? undoArgs.count : englishCount(undoArgs.count, 'bookmark'),
      protected: language === 'zh' ? undoArgs.protected : englishCount(undoArgs.protected, 'bookmark'),
    }),
    bodyKey: 'batchUndoBody',
    bodyArgs: undoArgs,
    rows: rows.slice(0, previewCount).map(entry => ({ label: entry.title || '', value: `${entry.toPath} → ${entry.fromPath}` })),
  }))) return toast(t('canceled'));
  const undoScopeId = $('#scope-select')?.value || 'all';
  const undoScopeName = libraryScopePath();
  const undoScopeLanguage = language === 'zh' ? 'zh' : 'en';
  button.disabled = true;
  operationActive = true;
  let done = 0;
  let left = 0;
  try {
    for (const entry of rows) {
      const current = allBookmarks.find(item => item.id === entry.bookmarkId);
      const sourceFolder = folderMap.get(entry.toId);
      const destinationFolder = folderMap.get(entry.fromId);
      const eligible = current && current.parentId === entry.toId && current.url === entry.url && (current.title || current.url) === entry.title && sourceFolder && destinationFolder && !hasRule(current, 'protect') && !hasRule(destinationFolder, 'protect');
      if (!eligible) { left += 1; continue; }
      let moved = false;
      try {
        await lockMutation(async () => {
          const liveTree = flattenBookmarks(await chrome.bookmarks.getTree());
          const liveFolders = new Map(liveTree.folders.map(item => [item.id, item]));
          const liveBookmark = liveTree.bookmarks.find(item => item.id === entry.bookmarkId);
          const destination = liveFolders.get(entry.fromId);
          if (!liveBookmark || !destination || liveBookmark.parentId !== entry.toId || liveBookmark.url !== entry.url || (liveBookmark.title || liveBookmark.url) !== entry.title || effectiveRules(liveBookmark, liveFolders, protectionRules).protect || effectiveRules(destination, liveFolders, protectionRules).protect) throw new Error('changed');
          const stored = await chrome.storage.local.get({ history: [] });
          const matches = stored.history.filter(item => item?.id === entry.id);
          const saved = matches[0];
          if (matches.length !== 1 || saved.undone || ![undefined, 'applied'].includes(saved.state)) throw new Error('history changed');
          const pending = stored.history.map(item => item?.id === entry.id ? { ...item, state: 'undo-pending' } : item);
          await chrome.storage.local.set({ history: pending });
          history = pending;
          const siblings = await chrome.bookmarks.getChildren(saved.fromId);
          await chrome.bookmarks.move(entry.bookmarkId, { parentId: saved.fromId, index: Math.min(saved.fromIndex ?? siblings.length, siblings.length) });
          moved = true;
          const applied = history.map(item => item.id === entry.id ? { ...item, undone: true, state: 'undone' } : item);
          await chrome.storage.local.set({ history: applied });
          history = applied;
        });
      } catch {
        if (!moved) left += 1;
        continue;
      }
      done += 1;
    }
    const restored = (batchMoveResult.followed || []).filter(item => readableCheck(checks[item.id]) && (checks[item.id].kind || checks[item.id].status || '') === item.kind);
    const protectedLeft = batchProtectedSkipped();
    const undoneIds = new Set(rows.filter(entry => history.some(item => item?.id === entry.id && item.undone)).map(entry => entry.bookmarkId));
    const returned = batchMoveResult.placements || [];
    batchMoveResult = { ...batchMoveResult, journalIds: [], undone: true, undoDone: done, undoLeft: left, leftSelected: 0, appliedIds: [], followed: [], restored, placements: returned };
    const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
    const undoCounts = { moved: batchMoveResult.applied, done, left, protected: protectedLeft };
    await refresh();
    if (batchMoveResult) {
      batchMoveResult.duplicateFacts = batchDuplicateFacts(batchMoveResult.placements || []);
      batchMoveResult.suggestionFacts = batchSuggestionFacts(batchMoveResult.placements || []);
    }
    const undoKept = (batchMoveResult?.placements || []).map(item => item.bookmarkId);
    if (done) suggestionJourney = { kind: 'undone', acted: done, scopeId: undoScopeId };
    const undoLine = done ? [suggestionJourneyCopy(), batchTagKeepCopy(suggestionTagFacts(undoKept))].filter(Boolean).join(' ') : t('batchUndoNone');
    toast(undoLine, done ? { key: 'batchUndoDone', args: undoCounts } : undefined);
    if (view === 'organize' || view === 'inbox') showBatchResult();
  } finally { operationActive = false; }
}

function selectInboxSuggestions() {
  inboxSelection = new Set([...document.querySelectorAll('#inbox-list input[type="checkbox"]')].map(box => box.dataset.bookmarkId).filter(Boolean));
  renderInbox();
}
async function applyInboxSuggestions() {
  if (!inboxSelection.size) return toast(language === 'zh' ? '请选择要移动的建议。' : 'Select suggestions to move.');
  const previous = new Set(batchSelection);
  const chosen = new Set(inboxSelection);
  batchSelection = chosen;
  try { await applySelectedSuggestions(); }
  finally {
    batchSelection = previous;
    inboxSelection = chosen;
    if (view === 'inbox') renderInbox();
  }
}
async function applySelectedSuggestions() {
  if (operationActive) return;
  const available = new Map(suggestions().map(item => [item.bookmark.id,item]));
  const moves = [];
  const sameFolderMoves = [];
  const orderedIds = [...available.keys()].filter(id => batchSelection.has(id));
  for (const id of orderedIds) {
    const item = available.get(id), select = [...document.querySelectorAll('select[data-bookmark-id]')].find(node=>node.dataset.bookmarkId===id);
    const folderId = item?.folder ? (selectedDestinations.get(id) || select?.value || item.folder.id) : '';
    if (!item) continue;
    if (!folderId) {
      sameFolderMoves.push({ bookmarkId:id, title:item.bookmark.title, url:item.bookmark.url, fromId:item.bookmark.parentId, fromIndex:item.bookmark.index, fromPath:item.bookmark.path, toId:'', toPath:'', seenFromId:suggestionSources.get(id) || item.bookmark.parentId, dropReason: item.blocked === 'protected' ? 'protected' : 'invalid-destination' });
      continue;
    }
    const folder = folderMap.get(folderId);
    const move = {bookmarkId:id,title:item.bookmark.title,url:item.bookmark.url,fromId:item.bookmark.parentId,fromIndex:item.bookmark.index,fromPath:item.bookmark.path,toId:folder?.id || folderId,toPath:folder?.path || '',seenFromId:suggestionSources.get(id) || item.bookmark.parentId};
    if (!folder || hasRule(folder,'protect') || hasRule(item.bookmark,'protect')) {
      sameFolderMoves.push({ ...move, dropReason: 'protected' });
      continue;
    }
    if (folder.id === item.bookmark.parentId) sameFolderMoves.push({ ...move, dropReason: 'same-folder' });
    else moves.push(move);
  }
  if (operationActive) return;
  if (!moves.length && !sameFolderMoves.length) return toast(language === 'zh' ? '请选择要移动的建议。' : 'Select suggestions to move.');
  const droppedMoves = [];
  try {
    const live = flattenBookmarks(await chrome.bookmarks.getTree());
    const liveFolders = new Map(live.folders.map(item => [item.id, item]));
    const liveBookmarks = new Map(live.bookmarks.map(item => [item.id, item]));
    const sourceBlocked = moves.filter(move => {
      const current = liveBookmarks.get(move.bookmarkId);
      const source = liveFolders.get(move.fromId);
      return !current || current.parentId !== move.seenFromId || current.parentId !== move.fromId || current.url !== move.url || !source || source.id !== move.seenFromId;
    });
    if (sourceBlocked.length) {
      const kept = new Set([...batchSelection].filter(id => !sourceBlocked.some(move => move.bookmarkId === id)));
      await refresh();
      batchSelection = kept;
      if (view === 'organize') renderOrganize();
      return toast(t('moveSelectionMissing'));
    }
    const folderGone = moves.filter(move => {
      const destination = liveFolders.get(move.toId);
      return !destination || destination.id !== move.toId || destination.managed;
    });
    for (const move of sameFolderMoves) {
      const destination = liveFolders.get(move.toId);
      if (destination && !destination.managed && destination.path !== move.toPath) move.dropReason = 'folder-path-changed';
    }
    for (const move of moves) {
      const destination = liveFolders.get(move.toId);
      if (destination && !destination.managed && destination.path !== move.toPath) move.toPath = destination.path;
    }
    for (const move of folderGone) droppedMoves.push({ ...move, dropReason: 'invalid-destination' });
    droppedMoves.push(...sameFolderMoves);
    if (droppedMoves.length) {
      const droppedIds = new Set(droppedMoves.map(move => move.bookmarkId));
      for (let index = moves.length - 1; index >= 0; index -= 1) {
        if (droppedIds.has(moves[index].bookmarkId)) moves.splice(index, 1);
      }
    }
  } catch {
    return toast(t('moveTargetMissing'));
  }
  if (!moves.length) {
    const keptSelection = [...batchSelection];
    rememberBatchResult({
      applied: 0, skipped: droppedMoves.length, uncertain: 0, leftSelected: keptSelection.length,
      details: droppedMoves.map(move => ({ bookmarkId: move.bookmarkId, status: 'skipped', reason: move.dropReason })),
    }, droppedMoves);
    batchSelection = new Set(keptSelection);
    const gone = droppedMoves.length && droppedMoves.every(move => move.dropReason === 'invalid-destination');
    if (view === 'organize') renderOrganize();
    return toast(gone ? t('moveTargetMissing') : t('batchMoveDone', { moved: 0, skipped: droppedMoves.length }));
  }
  const maxMoves = 500;
  if (moves.length > maxMoves) return toast(t('batchMoveTooMany', { count: moves.length, max: maxMoves }));
  const previewCount = Math.min(moves.length, 8);
  if (!(await confirmAction({
    title: t('batchMoveTitle', { count: countPhrase(moves.length, 'bookmark') }),
    titleKey: 'batchMoveTitle',
    titleArgs: { count: moves.length },
    body: t('batchMoveBody', { count: language === 'zh' ? moves.length : englishCount(moves.length, 'bookmark'), shown: previewCount, hidden: moves.length - previewCount, max: maxMoves, ...batchAcceptArgs({ left: batchProtectedLeft(), blocked: blockedSuggestionCount(batchSelection) }) }),
    bodyKey: 'batchMoveBody',
    bodyArgs: { count: moves.length, shown: previewCount, hidden: moves.length - previewCount, max: maxMoves, left: batchProtectedLeft(), blocked: blockedSuggestionCount(batchSelection), scopeId: $('#scope-select')?.value || 'all', scope: libraryScopePath() },

    rows: moves.slice(0, previewCount).map(item => ({ label: item.title, value: `${item.fromPath} → ${item.toPath}` })),
  }))) return toast(t('batchCancelLeft', batchAcceptArgs({ left: batchProtectedLeft(), blocked: blockedSuggestionCount(batchSelection) }, 'cancel')), { key: 'batchCancelLeft', args: { left: batchProtectedLeft(), blocked: blockedSuggestionCount(batchSelection) } });
  const batchScopeId = $('#scope-select')?.value || 'all';
  const batchScopeName = libraryScopePath();
  operationActive = true;
  try {
    await lockMutation(async()=>{
    const liveTree = flattenBookmarks(await chrome.bookmarks.getTree());
    const protectedIds = expandedRules(liveTree.bookmarks,liveTree.folders,protectionRules,'protect');
    const result = await applyBulkMoves({moves,protectedIds,getBookmark:id=>chrome.bookmarks.get(id),getChildren:id=>chrome.bookmarks.getChildren(id),moveBookmark:(id,dest)=>chrome.bookmarks.move(id,dest),readHistory:async()=> (await chrome.storage.local.get({history:[]})).history,writeHistory:async value=>chrome.storage.local.set({history:value})});
    const finished = new Set(result.details.filter(item => item.status === 'applied').map(item => item.bookmarkId));
    batchSelection = new Set([...batchSelection].filter(id => !finished.has(id)));
    for (const id of finished) selectedDestinations.delete(id);
    const stoppedCount = result.details.filter(item => item.status === 'not-started').length;
    const appliedDetail = [...result.details].reverse().find(item => item.status === 'applied' && item.journalId);
    recentActivityId = appliedDetail?.journalId || '';
    if (droppedMoves.length) {
      result.skipped += droppedMoves.length;
      result.details.push(...droppedMoves.map(move => ({ bookmarkId: move.bookmarkId, status: 'skipped', reason: move.dropReason })));
      moves.push(...droppedMoves);
    }
    rememberBatchResult(result, moves, batchSelection.size);
    await refresh();
    if (batchMoveResult) {
      batchMoveResult.duplicateFacts = batchDuplicateFacts(batchMoveResult.placements || []);
      batchMoveResult.suggestionFacts = batchSuggestionFacts(batchMoveResult.placements || []);
    }
    const movedLine = result.uncertain
      ? t('batchMoveResult', { moved: result.applied, skipped: result.skipped, stopped: stoppedCount })
      : t('batchMoveDone', { moved: result.applied, skipped: result.skipped });
    const keptIds = (batchMoveResult?.appliedIds || []);
    suggestionJourney = { kind: 'accepted', acted: result.applied, scopeId: batchScopeId, scope: batchScopeName, scopeLanguage: language === 'zh' ? 'zh' : 'en' };
    toast([suggestionJourneyCopy(), batchTagKeepCopy(suggestionTagFacts(keptIds))].filter(Boolean).join(' '), { key: 'batchSuggestionTags' });
    showBatchResult();
    await noteIndexAfterChange('move', result.applied, '#organize-result');
    });
  } catch { toast(language === 'zh' ? '批量操作失败，请核对操作记录。' : 'Batch failed. Review the activity log.'); }
  finally { operationActive = false; }
}

async function noteIndexAfterChange(kind, count, target) {
  const node = typeof target === 'string' ? $(target) : target;
  if (!node || count < 1) return;
  const baseUrl = $('#ai-endpoint')?.value.trim() || '';
  const model = $('#embedding-model')?.value.trim() || '';
  const apiKey = $('#ai-key')?.value || '';
  if (!baseUrl || !model || semanticSetupGap(baseUrl, model, apiKey)) return;
  let store;
  try {
    store = await createIndexedDBSemanticStore();
    const saved = await getSemanticIndexState({ store, baseUrl, model });
    if (!saved.state) return;
    const inventory = semanticInventoryLine({ language, stored: saved.records, dimension: saved.dimension });
    const line = kind === 'move'
      ? (language === 'zh'
        ? `刚移动了 ${count} 条。移动不改变标题、网址和摘要，所以这些向量仍然对得上，不用为这次移动重建。`
        : `Moved ${count}. A move does not change the title, address or summary, so those vectors still match and do not need a rebuild for the move.`)
      : (language === 'zh'
        ? `刚删除了 ${count} 条。删掉的书签不会再出现在按意思找的结果里。这个模型实际保存的条数要等下次建立索引才减少。`
        : `Removed ${count}. A removed bookmark no longer appears in search by meaning. This model’s saved row count goes down the next time you build the index.`);
    const note = el('p', 'small index-after-change', `${line} ${inventory}`);
    node.hidden = false;
    node.append(note);
  } catch { /* the action already finished; the index line is only an explanation */ }
  finally { store?.close(); }
}
async function stoppedIndexLine(store, baseUrl, model) {
  if (!store) return '';
  try {
    const saved = await getSemanticIndexState({ store, baseUrl, model });
    if (!saved.state || saved.state.status === 'running') return '';
    return semanticProgressLine(saved.state, language);
  } catch { return ''; }
}
function showSemanticStatus(text, detail) {
  const node = $('#semantic-status');
  if (!node) return;
  delete node.dataset.providerChanged;
  delete node.dataset.providerKind;
  node.dataset.live = '1';
  node.dataset.hold = '1';
  if (detail) node.dataset.detail = JSON.stringify(detail);
  else delete node.dataset.detail;
  node.textContent = text;
}
function settingsStartedLine(scopeId, scope) {
  const looking = $('#scope-select')?.value || 'all';
  const name = scope || libraryScopePath();
  const zh = language === 'zh';
  if (scopeId && scopeId !== looking) {
    return zh
      ? `这句属于开始时的「${name}」，不是现在下拉框里的范围。`
      : `This line belongs to “${name}”, the folder when it started, not whatever the folder menu shows now.`;
  }
  return zh ? `这句属于「${name}」。` : `This line belongs to “${name}”.`;
}
function engineIndexNote(scopeId, scope) {
  const place = settingsStartedLine(scopeId, scope);
  return language === 'zh'
    ? `搜索引擎只管搜索页提醒。它不是按意思找，也不会使用或删除已经建立的索引。${place}书签没有改动。`
    : `Search engines only change search-page reminders. They are not search by meaning, and they do not use or delete an index already built. ${place} Bookmarks were not changed.`;
}
function pageContentNote(scopeId, scope, checked) {
  const place = settingsStartedLine(scopeId, scope);
  return language === 'zh'
    ? `抓取网页正文${checked ? '开着' : '关着'}。它只决定以后分析时要不要向网站要正文，现在不会去抓。${place}书签没有改动。`
    : `Fetch page content is ${checked ? 'on' : 'off'}. It only decides whether a later analysis asks a site for the page. Nothing is fetched now. ${place} Bookmarks were not changed.`;
}
function sortNote(scopeId, scope, sort) {
  const place = settingsStartedLine(scopeId, scope);
  const name = language === 'zh'
    ? (sort === 'title' ? '按标题' : sort === 'folder' ? '按目录' : '最近添加')
    : (sort === 'title' ? 'By title' : sort === 'folder' ? 'By folder' : 'Recently added');
  return language === 'zh'
    ? `排序是${name}。列表按这个顺序重排，书签没有改动。${place}`
    : `Sort is ${name}. The list uses that order. Bookmarks were not changed. ${place}`;
}
function deletedIndexLine() {
  return language === 'zh'
    ? '只删了当前这一份地址和模型的本地索引。别的地址或模型的索引还在。笔记、记录、保护规则、配置、授权起点和语言都还在。按意思找要为这一份重新建立后才能再用。书签没有改动。'
    : 'Only the local index for this address and model is deleted. An index for another address or model stays. Notes, activity, protection rules, profiles, the access baseline and language are still here. Search by meaning needs a new index for this one. Bookmarks were not changed.';
}
function clearedIndexLine(accessStill) {
  const recount = hasBookmarkPermission ? ` ${clearRecountLine()}` : '';
  return language === 'zh'
    ? (accessStill
      ? `插件数据已清除，按意思找的本地向量索引也清掉了。书签、保护规则、已保存的服务配置和授权起点还在。书签权限没有撤销。要再按意思找，需要重新建立索引。${recount}`
      : '插件数据已清除，按意思找的本地向量索引也清掉了。保护规则、已保存的服务配置和授权起点还在。书签权限仍是关掉的，所以这里读不到书签。要再按意思找，先允许访问书签，再重新建立索引。')
    : (accessStill
      ? `Extension data is cleared, including the local search-by-meaning index. Bookmarks, protection rules, saved provider profiles and the access baseline are still here. Bookmark access was not revoked. Search by meaning needs a new index.${recount}`
      : 'Extension data is cleared, including the local search-by-meaning index. Protection rules, saved provider profiles and the access baseline are still here. Bookmark access is still off, so bookmarks cannot be read here. Allow bookmark access, then build the index again before searching by meaning.');
}
function rewriteClearStatus() {
  const node = $('#semantic-status');
  if (!node || semanticActive || node.dataset.peer === '1') return;
  if (!node.dataset.detail) return;
  try {
    const detail = JSON.parse(node.dataset.detail);
    if (detail?.kind !== 'cleared') return;
    const rewritten = semanticStatusFromDetail(detail);
    if (rewritten) node.textContent = rewritten;
  } catch { /* keep the line already shown */ }
}
function semanticOwnedLine(detail) {
  const scope = typeof detail?.scope === 'string' ? detail.scope : '';
  if (!scope) return '';
  return language === 'zh'
    ? `这次结果属于开始时的「${scope}」，不是现在下拉框里的范围。`
    : `This result belongs to “${scope}”, the folder when it started, not whatever the folder menu shows now.`;
}
function semanticStatusFromDetail(detail) {
  if (!detail || typeof detail !== 'object') return '';
  if (detail.kind === 'engine-note') return engineIndexNote(detail.scopeId, detail.scope);
  if (detail.kind === 'page-note') return pageContentNote(detail.scopeId, detail.scope, detail.checked === true);
  if (detail.kind === 'sort-note') return sortNote(detail.scopeId, detail.scope, detail.sort);
  if (detail.kind === 'index-deleted') return deletedIndexLine();
  if (detail.kind === 'cleared') return clearedIndexLine(detail.accessStill === true);
  if (detail.kind === 'search-failure') {
    const [what, next] = providerFailureCopy(detail.code || 'http-error', language);
    const kept = language === 'zh' ? '所以这次没有列出结果。书签没有移动，也没有删除，索引也还在。' : 'Nothing is listed. No bookmark was moved or deleted, and the index is still there.';
    const reason = detail.stopped
      ? (language === 'zh' ? '这次搜索停在这里，没有列出结果。书签没有移动，也没有删除，索引也还在。' : 'This search stopped here, so nothing is listed. No bookmark was moved or deleted, and the index is still there.')
      : (language === 'zh' ? `${what}${kept}${next}` : `${what} ${kept} ${next}`);
    const progress = `${semanticProgressLine(detail.state || {}, language)} ${semanticInventoryLine({ language, stored: detail.stored, dimension: detail.dimension })}`;
    return `${reason} ${progress}`;
  }
  if (detail.kind === 'index') {
    return [semanticOwnedLine(detail), `${semanticProgressLine(detail.state || {}, language)} ${semanticInventoryLine({ language, stored: detail.stored, dimension: detail.dimension })}`].filter(Boolean).join(' ');
  }
  if (detail.kind === 'search') {
    const unfinished = detail.done ? '' : (language === 'zh'
      ? `索引还没建完。${semanticProgressLine(detail.state || {}, language)}`
      : `The index is not finished. ${semanticProgressLine(detail.state || {}, language)} `);
    const inventory = semanticInventoryLine({ language, stored: detail.stored, dimension: detail.dimension });
    const carried = detail.querySent === true && $('#semantic-query')?.dataset.carried === '1' && $('#semantic-query')?.value.trim()
      ? (language === 'zh'
        ? '搜索词已从书签搜索带到这里，这次已经发送过。按意思找和上面的书签搜索不是同一件事。'
        : 'The search text was carried over from bookmark search and was sent for this search. Search by meaning is not the same as the bookmark search above.')
      : '';
    return [semanticOwnedLine(detail), `${unfinished}${semanticSearchLine({ language, shown: detail.shown, eligible: detail.eligible, searchable: detail.searchable, heldBack: detail.heldBack, querySent: detail.querySent === true })} ${inventory}${carried ? ` ${carried}` : ''}`].filter(Boolean).join(' ');
  }
  return '';
}
function semanticHitText(score) {
  const number = Number(score);
  const shown = Number.isFinite(number) ? number.toFixed(3) : '';
  return `${language === 'zh' ? '相似度' : 'Similarity'}: ${shown} · ${semanticHitReason(language)}`;
}
function repaintSemanticHits() {
  document.querySelectorAll('#semantic-results .semantic-hit').forEach(node => {
    node.textContent = semanticHitText(node.dataset.score);
  });
}
function semanticProgressText(state) {
  showSemanticStatus(semanticProgressLine(state, language), {
    kind: 'index',
    state,
    stored: null,
    dimension: null,
  });
}
async function semanticAction(build) {
  if (semanticActive || semanticActionOpen || analysisController || aiSingleActive) return;
  semanticActionOpen = true;
  try { await runSemanticAction(build); }
  finally { semanticActionOpen = false; }
}
async function runSemanticAction(build) {
  if (semanticActive || analysisController || aiSingleActive) return;
  const peerNode = $('#semantic-status');
  if (peerNode?.dataset.peer === '1') {
    delete peerNode.dataset.peer;
    delete peerNode.dataset.peerDetail;
  }
  const latest = await chrome.storage.local.get({protectionRules:{},metadata:{}}); protectionRules = latest.protectionRules; metadata = latest.metadata;
  const live = flattenBookmarks(await chrome.bookmarks.getTree()); allBookmarks = live.bookmarks; allFolders = live.folders; folderMap = new Map(allFolders.map(item=>[item.id,item]));
  const baseUrl = $('#ai-endpoint').value.trim(), model = $('#embedding-model').value.trim(), apiKey = $('#ai-key').value;
  if (!baseUrl || !model || !apiKey) {
    showSemanticStatus(semanticSetupGap(baseUrl, model, apiKey) || (language === 'zh'
      ? '地址、模型或密钥还没填齐。这次没有建立索引，也没有发送搜索词。书签没有改动。'
      : 'The address, model or key is still missing. No index was built and no search text was sent. Bookmarks were not changed.'));
    return;
  }
  try { validateProvider({baseUrl,model,apiKey}); } catch {
    showSemanticStatus(language === 'zh'
      ? '这个地址或模型没法用。这次没有建立索引，也没有发送搜索词。书签没有改动。'
      : 'That address or model cannot be used. No index was built and no search text was sent. Bookmarks were not changed.');
    return;
  }
  const startedScope = semanticScopeNow();
  const candidates = allBookmarks.filter(item=>!hasRule(item,'noCloud'));
  const snapshots = new Map(candidates.map(item=>[item.id,item]));
  const indexItems = candidates.map(item=>({id:item.id,title:item.title,url:item.url,summary:(metadata[item.id]?.summary || '').slice(0,8192)}));
  const indexById = new Map(indexItems.map(item=>[item.id,item]));
  const query = $('#semantic-query').value.trim();
  if (build && !candidates.length) return toast(t('noData'));
  if (!build && !query) {
    $('#semantic-results').replaceChildren();
    let store;
    try {
      store = await createIndexedDBSemanticStore();
      const saved = await getSemanticIndexState({ store, baseUrl, model });
      if (!saved.state) {
        showSemanticStatus(language === 'zh'
          ? '这个模型还没有可搜索的索引，所以这次不搜索，也没有发送搜索词。先点「建立或继续索引」。书签没有改动。'
          : 'This model has no searchable index yet, so this search did not run and the search text was not sent. Choose “Build or resume index” first. Bookmarks were not changed.');
        return;
      }
    } catch {
      showSemanticStatus(language === 'zh'
        ? '这一页没能读出已保存的索引，所以没有搜索，也没有发送搜索词。书签没有改动。'
        : 'This page could not read the saved index, so this search did not run and the search text was not sent. Bookmarks were not changed.');
      return;
    } finally { store?.close(); }
    return toast(language === 'zh' ? '请输入搜索词。' : 'Enter a search query.');
  }
  const indexBatches = Math.ceil(candidates.length / SEMANTIC_LIMITS.batchSize) || 0;
  const description = build
    ? (language === 'zh'
      ? `${candidates.length} 条书签的标题、完整 URL 和摘要可能被分批发送给服务商。每批最多 ${SEMANTIC_LIMITS.batchSize} 条，这次大约 ${indexBatches} 批。已有有效索引的会跳过，实际发送可能更少。`
      : `${englishCount(candidates.length, 'bookmark')} may have titles, complete URLs and summaries sent in batches. At most ${SEMANTIC_LIMITS.batchSize} per batch, about ${englishCount(indexBatches, 'batch', 'batches')} this time. An entry that already has a valid index is skipped, so fewer may be sent.`)
    : `${language === 'zh' ? '搜索词将发送至服务商：' : 'Query will be sent to provider: '}${query}`;
  const provider = new URL(baseUrl); const origin = `${provider.protocol}//${provider.hostname}/*`;
  // Ask for the address while the click is still a user gesture. A confirm()
  // dialog spends that gesture, and the permission request then fails closed.
  try {
    if (!(await chrome.permissions.contains({origins:[origin]})) && !(await chrome.permissions.request({origins:[origin]}))) {
      showSemanticStatus(language === 'zh'
        ? '还没有允许访问这个地址，所以没有建立索引，也没有发送搜索词。还要的话，再点同一个按钮。书签没有改动。'
        : 'Access to that address was not allowed, so no index was built and no search text was sent. Choose the same button again if you still want to. Bookmarks were not changed.');
      return;
    }
  } catch {
    showSemanticStatus(language === 'zh'
      ? '访问这个地址的权限没能打开。这次没有建立索引，也没有发送搜索词。书签没有改动。'
      : 'The permission for that address could not be opened. No index was built and no search text was sent. Bookmarks were not changed.');
    return;
  }
  if (!(await confirmLive('semantic-send', { build, candidates: candidates.length, batchSize: SEMANTIC_LIMITS.batchSize, batches: indexBatches, query, baseUrl, recount: true, scopeId: startedScope.scopeId, scope: startedScope.scope }))) {
    showSemanticStatus(language === 'zh'
      ? '你取消了。这次没有发送书签，也没有发送搜索词。书签没有改动。'
      : 'You cancelled. No bookmark text was sent and no search text was sent. Bookmarks were not changed.');
    return;
  }
  if (semanticActive || analysisController || aiSingleActive) return;
  semanticActive = true; semanticController = new AbortController();
  let store;
  try {
    store = await createIndexedDBSemanticStore();
    const checkBatch = async batch=>{
      const original = batch.map(item=>snapshots.get(item.id));
      if (original.some(item=>!item)) return false;
      try {
        await verifyLiveBookmarks(original,{noCheck:false,noCloud:true});
        const stored = await chrome.storage.local.get({metadata:{}});
        return batch.every(item=>(stored.metadata[item.id]?.summary || '').slice(0,8192) === item.summary);
      } catch { return false; }
    };
    if (build) {
      let restart = false;
      const progress = async state => {
      if (state.status === 'running' || state.status === 'completed' || state.status === 'failed' || state.status === 'paused') semanticProgressText(state);
      if (state.status !== 'running' && state.status !== 'completed' && state.status !== 'failed' && state.status !== 'paused') return;
      await chrome.storage.local.set({ semanticProgress: { status: state.status, cursor: state.cursor, total: state.total, indexed: state.indexed, skipped: state.skipped, batchIndexed: state.batchIndexed, batchSkipped: state.batchSkipped, failure: state.failure || '', at: Date.now() } }).catch(()=>{});
    };
      const options = {store,baseUrl,model,apiKey,bookmarks:indexItems,confirmed:true,checkBatch,embedBatch:embedTexts,withLock:withSemanticIndexLock,signal:semanticController.signal,onProgress:progress};
      let state;
      try { state = await runSemanticIndex(options); }
      catch (error) {
        if (error.code !== 'DATA_CHANGED' || !(await confirmLive('semantic-restart', {}))) throw error;
        restart = true; state = await runSemanticIndex({...options,restart});
      }
      const saved = await getSemanticIndexState({ store, baseUrl, model });
      showSemanticStatus([semanticOwnedLine(startedScope), `${semanticProgressLine(state, language)} ${semanticInventoryLine({ language, stored: saved.records, dimension: saved.dimension })}`].filter(Boolean).join(' '), {
        kind: 'index',
        state,
        stored: saved.records,
        dimension: saved.dimension,
        scopeId: startedScope.scopeId,
        scope: startedScope.scope,
      });
      pendingSemanticNotice = true;
    } else {
      $('#semantic-results').replaceChildren();
      const indexState = await getSemanticIndexState({store,baseUrl,model});
      const records = [];
      for await (const page of listSemanticIndex({store,baseUrl,model,bookmarks:indexItems,checkBatch})) records.push(...page);
      const savedRows = Number.isSafeInteger(indexState.records) ? indexState.records : null;
      const keptFromEarlier = (indexState.state?.indexed || 0) + (indexState.state?.skipped || 0);
      const hasSavedVectors = savedRows == null ? keptFromEarlier > 0 : savedRows > 0;
      if (!indexState.dimension || !hasSavedVectors) {
        showSemanticStatus(language === 'zh'
          ? '这个模型还没有可搜索的索引，所以这次不搜索，也没有发送搜索词。先点「建立或继续索引」。书签没有改动。'
          : 'This model has no searchable index yet, so this search did not run and the search text was not sent. Choose “Build or resume index” first. Bookmarks were not changed.');
        return;
      }
      if (!records.length) {
        const heldBack = allBookmarks.length - candidates.length;
        const unfinished = indexState.state.status === 'completed' ? '' : (language === 'zh'
          ? `索引还没建完。${semanticProgressLine(indexState.state, language)}`
          : `The index is not finished. ${semanticProgressLine(indexState.state, language)} `);
        const inventory = semanticInventoryLine({ language, stored: indexState.records, dimension: indexState.dimension });
        const detail = { kind: 'search', done: indexState.state.status === 'completed', state: indexState.state, stored: indexState.records, dimension: indexState.dimension, shown: 0, eligible: candidates.length, searchable: 0, heldBack, querySent: false, scopeId: startedScope.scopeId, scope: startedScope.scope };
        showSemanticStatus([semanticOwnedLine(startedScope), `${unfinished}${semanticSearchLine({ language, shown: 0, eligible: candidates.length, searchable: 0, heldBack, querySent: false })} ${inventory}`].filter(Boolean).join(' '), detail);
        const staleEmpty = empty($('#semantic-results'), t('semanticStaleEmpty'));
        if (staleEmpty) staleEmpty.dataset.i18n = 'semanticStaleEmpty';
        return;
      }
      const [vector] = await embedTexts({baseUrl,model,apiKey,texts:[query],signal:semanticController.signal});
      const byId = new Map(candidates.map(item=>[item.id,item]));
      const ranked = rankSemantic(vector,records,10); const container = $('#semantic-results');
      let shown = 0;
      for (const item of ranked) {
        const bookmark = byId.get(records[item.index].id); const indexItem = indexById.get(bookmark?.id);
        if (!bookmark || !scopeHolds(startedScope.scopeId, bookmark.parentId) || !indexItem || !await checkBatch([indexItem])) continue;
        const row = bookmarkRow(bookmark);
        const why = el('div','bookmark-why semantic-hit');
        why.dataset.score = item.score.toFixed(3);
        why.textContent = semanticHitText(item.score);
        row.main.append(why);
        container.append(row.row);
        shown += 1;
      }
      if (!container.children.length) empty(container, language === 'zh' ? '按意思找没有列出书签。换个说法，或先看下面有没有还没重建索引的书签。书签没有改动。' : 'Search by meaning did not list a bookmark. Try another phrase, or see below if some bookmarks still need the index rebuilt. Bookmarks were not changed.');
      const heldBack = allBookmarks.length - candidates.length;
      const unfinished = indexState.state.status === 'completed' ? '' : (language === 'zh'
        ? `索引还没建完。${semanticProgressLine(indexState.state, language)}`
        : `The index is not finished. ${semanticProgressLine(indexState.state, language)} `);
      const inventory = semanticInventoryLine({ language, stored: indexState.records, dimension: indexState.dimension });
      const detail = { kind: 'search', done: indexState.state.status === 'completed', state: indexState.state, stored: indexState.records, dimension: indexState.dimension, shown, eligible: candidates.length, searchable: records.length, heldBack, querySent: true, scopeId: startedScope.scopeId, scope: startedScope.scope };
      showSemanticStatus([semanticOwnedLine(startedScope), `${unfinished}${semanticSearchLine({ language, shown, eligible: candidates.length, searchable: records.length, heldBack, querySent: true })} ${inventory}`].filter(Boolean).join(' '), detail);
    }
  } catch (error) {
    const failed = error?.name === 'AbortError' || error?.code === 'DATA_CHANGED';
    const message = error?.message || '';
    const badVectors = error?.code === 'INVALID_VECTORS' || /向量|嵌入响应/.test(message);
    const embedFailed = error?.code === 'EMBED_FAILED' || /嵌入(服务|网络|请求)/.test(message);
    if (!build) $('#semantic-results').replaceChildren();
    if (error?.code === 'DATA_CHANGED') {
      showSemanticStatus(language === 'zh'
        ? '暂停之后有书签增删改过。这次没有重新发送，也没有清掉已经写入的索引。点「建立或继续索引」并确认后，才会按现在的书签重扫。书签没有改动。'
        : 'Bookmarks were added, edited or removed after indexing paused. Nothing new was sent, and the saved index was not cleared. Choose “Build or resume index” and confirm to scan the bookmarks as they are now. Bookmarks were not changed.');
    } else if (build && failed) {
      const stopped = await stoppedIndexLine(store, baseUrl, model);
      showSemanticStatus(stopped || (language === 'zh'
        ? '索引停在这里。关掉页面不会自己接着建。已经写入的还能搜，再点「建立或继续索引」才继续。书签没有改动。'
        : 'Indexing stopped here. Closing the page does not continue it. What is already saved can still be searched. Choose “Build or resume index” to go on. Bookmarks were not changed.'));
    } else if (!build && (badVectors || embedFailed || failed)) {
      const [what, next] = providerFailureCopy(badVectors ? 'invalid-results' : classifyProviderError(error), language);
      const kept = language === 'zh' ? '所以这次没有列出结果。书签没有移动，也没有删除，索引也还在。' : 'Nothing is listed. No bookmark was moved or deleted, and the index is still there.';
      const searchFailure = badVectors || embedFailed
        ? (language === 'zh' ? `${what}${kept}${next}` : `${what} ${kept} ${next}`)
        : (language === 'zh' ? '这次搜索停在这里，没有列出结果。书签没有移动，也没有删除，索引也还在。' : 'This search stopped here, so nothing is listed. No bookmark was moved or deleted, and the index is still there.');
      const savedProgress = await stoppedIndexLine(store, baseUrl, model);
      const savedIndex = store ? await getSemanticIndexState({ store, baseUrl, model }).catch(() => null) : null;
      showSemanticStatus(savedProgress ? `${searchFailure} ${savedProgress}` : searchFailure, savedIndex?.state ? {
        kind: 'search-failure',
        code: badVectors ? 'invalid-results' : classifyProviderError(error),
        stopped: !(badVectors || embedFailed),
        state: savedIndex.state,
        stored: savedIndex.records,
        dimension: savedIndex.dimension,
      } : null);
    } else if (error?.code === 'STORAGE_CORRUPT') {
      showSemanticStatus(language === 'zh'
        ? '这个模型的索引读不全，所以这次没有写入，也没有发送。这里不拿它搜索。书签没有改动。可以删掉这个索引再重建。'
        : 'This model’s index could not be read, so nothing was written and nothing was sent. It is not searched. Bookmarks were not changed. Delete this index and build it again.');
    } else if (storageQuotaError(error)) {
      showSemanticStatus(storageFailureText(error));
    } else {
      showSemanticStatus(language === 'zh'
        ? '索引没有完成。再点「建立或继续索引」。已经写入的还能搜。书签没有改动。'
        : 'The index did not finish. Choose “Build or resume index” to continue. What is already saved can still be searched. Bookmarks were not changed.');
    }
  } finally {
    store?.close();
    semanticController = null;
    semanticActive = false;
    if (pendingSemanticNotice) {
      pendingSemanticNotice = false;
      chrome.storage.local.set({ semanticRevision: Date.now(), semanticProgress: null }).catch(()=>{});
    } else chrome.storage.local.set({ semanticProgress: null }).catch(()=>{});
  }
}
function setAnalysisBusy(busy) {
  for (const id of ['start-analysis', 'resume-analysis', 'retry-analysis', 'run-ai']) {
    const button = $(`#${id}`);
    if (button) button.disabled = busy;
  }
}
function bookmarkAccessRequired() {
  if (hasBookmarkPermission) return false;
  const message = `${t('permissionBlockedSettings')} ${deniedReviewLine()}`;
  const status = $('#ai-status');
  if (status) status.textContent = message;
  const progress = $('#analysis-progress');
  if (progress && !analysisController) progress.textContent = message;
  toast(message);
  return true;
}
let analysisStartPending = false;
let singleAnalysisRun = null;
async function runBatchAnalysis(mode) {
  if (analysisController || analysisStartPending || semanticActive || aiSingleActive || $('#start-analysis')?.disabled) {
    return toast(language === 'zh' ? '还有分析没结束。等它停下来再开始或继续。' : 'Analysis is still running. Wait for it to stop before starting or resuming.');
  }
  if (bookmarkAccessRequired()) return;
  analysisStartPending = true;
  setAnalysisBusy(true);
  let analysisAccepted = false;
  const releaseAnalysisBusy = () => { if (!analysisAccepted) { analysisStartPending = false; setAnalysisBusy(false); } };
  const baseUrl = $('#ai-endpoint').value.trim(), apiKey = $('#ai-key').value;
  let model = $('#ai-model').value.trim();
  if (!baseUrl || !model || !apiKey) { releaseAnalysisBusy(); return sayAnalysisNeedsSetup(mode); }
  try { validateProvider({baseUrl,model,apiKey}); } catch {
    releaseAnalysisBusy();
    const kind = baseUrl.startsWith('http://') || baseUrl.startsWith('https://') ? 'batch-unusable' : 'address';
    const status = $('#ai-status');
    if (status && kind === 'batch-unusable' && (mode === 'retry' || mode === 'resume')) status.dataset.analysisEntry = mode;
    const message = kind === 'batch-unusable' ? batchUnusableCopy(mode) : t('aiAddressInvalid');
    providerStatus(kind, message);
    return toast(message);
  }
  const latest = await chrome.storage.local.get({analysisJob:null,protectionRules:{}}); protectionRules = storedRules(latest.protectionRules);
  const live = flattenBookmarks(await chrome.bookmarks.getTree()); allBookmarks = live.bookmarks; allFolders = live.folders; folderMap = new Map(allFolders.map(item=>[item.id,item]));
  const scopeIds = new Set(scopedBookmarks.map(item=>item.id)); scopedBookmarks = allBookmarks.filter(item=>scopeIds.has(item.id));
  let job = latest.analysisJob;
  const observedJobSnapshot = JSON.stringify(job);
  let heldFromCloud = 0;
  if (mode === 'start') {
    if (apiKey && scopedBookmarks.some(item=>[item.title,item.url,item.path].some(value=>value.includes(apiKey)))) { releaseAnalysisBusy(); return toast(language === 'zh' ? '书签内容包含当前 API 密钥，已停止任务。' : 'A bookmark contains the current API key. Job stopped.'); }
    if (job && (job.pending?.length || job.processing?.length || job.failed?.length) && !(await confirmLive('analysis-replace', { complete: job.complete?.length || 0, pending: job.pending?.length || 0, processing: job.processing?.length || 0, failed: job.failed?.length || 0 }))) { releaseAnalysisBusy(); return; }
    heldFromCloud = scopedBookmarks.filter(item => hasRule(item, 'noCloud')).length;
    const skippedSummary = scopedBookmarks.filter(item => !hasRule(item,'noCloud') && metadata[item.id]?.summary?.trim()).length;
    const items = recentBookmarks(scopedBookmarks.filter(item=>!hasRule(item,'noCloud') && (!$('#analysis-page-content').checked || !hasRule(item,'noCheck')) && !metadata[item.id]?.summary?.trim()));
    if (!items.length) {
      releaseAnalysisBusy();
      return toast(language === 'zh'
        ? (skippedSummary ? `当前范围没有还没写摘要的书签。已有摘要的 ${skippedSummary} 条这次不发送，你改过的摘要或标签也不会被盖掉。` : '当前范围没有可分析的书签。')
        : (skippedSummary ? `No bookmark in scope is still without a summary. ${englishCount(skippedSummary, 'bookmark')} already ${skippedSummary === 1 ? 'has' : 'have'} one and ${skippedSummary === 1 ? 'is' : 'are'} not sent. A summary or tags you edited stay.` : 'No eligible bookmarks in scope.'));
    }
    try { job = createAnalysisJob({bookmarks:items,scopeId:$('#scope-select').value,modelId:JSON.stringify([validateProvider({baseUrl,model,apiKey}).baseUrl]),includePageContent:$('#analysis-page-content').checked}); }
    catch { releaseAnalysisBusy(); return toast(language === 'zh' ? '任务过大或书签信息无效；请缩小目录范围。' : 'Job too large or invalid. Narrow the scope.'); }
  } else if (!job) { releaseAnalysisBusy(); return sayAnalysisEntryStopped(mode === 'retry' ? 'retry' : 'resume'); }
  else if (mode === 'resume' && !job.pending?.length && !job.processing?.length) {
    const paused = (job.failed || []).filter(entry => entry.code === 'cancelled');
    if (!paused.length) { releaseAnalysisBusy(); return toast(language === 'zh' ? '没有可继续的批次。失败的批次要点「重试失败项」。' : 'Nothing left to resume. Failed batches use “Retry failures”.'); }
    try { job = resetFailed(job, { codes: ['cancelled'] }); } catch { releaseAnalysisBusy(); return toast(t('aiError')); }
  }
  const currentModelId = JSON.stringify([validateProvider({baseUrl,model,apiKey}).baseUrl, model]);
  const endpointModelId = JSON.stringify([validateProvider({baseUrl,model,apiKey}).baseUrl]);
  if (mode !== 'start' && job.modelId !== currentModelId && job.modelId !== JSON.stringify([baseUrl,model]) && job.modelId !== endpointModelId && job.modelId !== JSON.stringify([baseUrl])) {
    releaseAnalysisBusy();
    return toast(language === 'zh' ? '恢复时必须使用任务原来的服务地址和模型。' : 'Resume with the original provider and model.');
  }
  if (mode === 'retry') {
    if (job.processing?.length) { releaseAnalysisBusy(); return toast(language === 'zh' ? '请先点击继续以标记中断批次，核对后再重试。' : 'Resume once to mark interrupted work, then review before retrying.'); }
    if (!job.failed?.length) { releaseAnalysisBusy(); return sayAnalysisEntryStopped('retry'); }
    if (!(await confirmLive('analysis-retry', { failed: job.failed?.length || 0 }))) { releaseAnalysisBusy(); return; }
    try { job = resetFailed(job); } catch { releaseAnalysisBusy(); return toast(t('aiError')); }
  }
  const allowedFolders = allFolders.filter(item=>!item.managed && !hasRule(item,'noCloud') && !hasRule(item,'protect')).slice(0,1000);
  const siteText = job.includePageContent ? (language === 'zh' ? '将访问书签网站并向 AI 发送网页标题、描述和最多 6000 字正文；网站能看到 IP 和路径。' : 'Websites will be contacted and up to 6000 characters of page text will be sent to the provider; sites see your IP and path.') : (language === 'zh' ? '仅发送标题、完整 URL 和目录，不抓取网页。' : 'Only titles, full URLs and folders will be sent; no page content will be fetched.');
  const heldLine = mode === 'start' ? analysisHeldLine({ heldBack: heldFromCloud }) : '';
  const summarized = mode === 'start' ? scopedBookmarks.filter(item => !hasRule(item, 'noCloud') && metadata[item.id]?.summary?.trim() && !job.bookmarks.some(row => row.id === item.id)).length : 0;
  const summarizedLine = summarized
    ? (language === 'zh'
      ? `另外 ${summarized} 条已经有摘要，这次不发送。你改过的摘要或标签不会被盖掉。`
      : `${englishCount(summarized, 'bookmark')} already ${summarized === 1 ? 'has' : 'have'} a summary and ${summarized === 1 ? 'is' : 'are'} not sent. A summary or tags you edited stay.`)
    : '';
  const inboxLine = mode === 'start' ? [analysisInboxNote(analysisInboxOverlap(job.bookmarks), 'batch'), summarizedLine].filter(Boolean).join(' ') : '';
  const resumeHealth = mode === 'resume' ? analysisHealthNote(analysisHealthFacts(job.bookmarks || [])) : '';
  const resumePresent = mode === 'resume' ? analysisBatchPresentNote(analysisBatchPresent(job)) : '';
  if (!(await confirmLive('analysis-send', { pageContent: Boolean(job.includePageContent), baseUrl, bookmarks: job.bookmarks.length, batches: Math.ceil(job.bookmarks.length / 20), heldLine, inboxLine, resumeHealth, resumePresent, folders: allowedFolders.length, folderPaths: allowedFolders.map(item => item.path), recount: mode === 'start', resume: mode === 'resume', mode, scopeId: job.scopeId || $('#scope-select')?.value || 'all', scope: analysisScopeTitle(job.scopeId || $('#scope-select')?.value || 'all') }))) { releaseAnalysisBusy(); return; }
  const provider = new URL(baseUrl); const origins = [`${provider.protocol}//${provider.hostname}/*`, ...(job.includePageContent ? ['http://*/*','https://*/*'] : [])];
  try { if (!(await chrome.permissions.contains({origins})) && !(await chrome.permissions.request({origins}))) { releaseAnalysisBusy(); rememberAnalysisDenied(analysisDeniedFacts('batch')); return; } } catch { releaseAnalysisBusy(); return toast(t('grantError')); }
  if (!navigator.locks?.request) { releaseAnalysisBusy(); return toast(language === 'zh' ? '当前浏览器不支持任务锁，无法安全运行。' : 'A browser job lock is required.'); }
  if (analysisController || aiSingleActive) { releaseAnalysisBusy(); return; }
  analysisAccepted = true;
  analysisKeptSummary = false;
  analysisKeptTags = false;
  analysisController = new AbortController();
  try {
    await navigator.locks.request('bookmark-companion-analysis',{ifAvailable:true},async lock=>{
      if (!lock) throw new Error('busy');
      const saved = await chrome.storage.local.get({analysisJob:null});
      if (mode !== 'start' && saved.analysisJob?.jobId !== job.jobId) throw new Error('changed');
      if (mode === 'retry') {
        if (JSON.stringify(saved.analysisJob) !== observedJobSnapshot || saved.analysisJob.processing?.length || !saved.analysisJob.failed?.length) throw new Error('changed');
        job = resetFailed(saved.analysisJob);
      } else if (mode === 'resume' && !saved.analysisJob?.pending?.length && !saved.analysisJob?.processing?.length) {
        job = resetFailed(saved.analysisJob, { codes: ['cancelled'] });
      } else if (mode !== 'start') job = saved.analysisJob;
      else if (JSON.stringify(saved.analysisJob) !== observedJobSnapshot) throw new Error('changed');
      const finished = await runAnalysisJob({job,signal:analysisController.signal,
        saveState:state=>chrome.storage.local.set({analysisJob:state}),
        onProgress:state=>{ analysisJobLive = state; lastAnalysisJob = storedAnalysisJob(state); renderAnalysisProgress(state); if (view === 'inbox') renderInbox(); },
        processBatch:async ({bookmarks,includePageContent,signal})=>{
          const state = await chrome.storage.local.get({protectionRules:{}}); const live = flattenBookmarks(await chrome.bookmarks.getTree()); const map = new Map(live.bookmarks.map(item=>[item.id,item])); const folders = new Map(live.folders.map(item=>[item.id,item]));
          for (const item of bookmarks) { const actual=map.get(item.id); const rules=actual && effectiveRules(actual,folders,state.protectionRules); if (!actual || actual.url!==item.url || actual.parentId!==item.parentId || actual.title!==item.title || actual.path!==item.path || rules.noCloud || (includePageContent && rules.noCheck)) throw new Error('changed'); }
          const approved = new Map(allowedFolders.map(item=>[item.id,item.path]));
          const choices = live.folders.filter(item=>approved.get(item.id)===item.path && !item.managed && !effectiveRules(item,folders,state.protectionRules).noCloud && !effectiveRules(item,folders,state.protectionRules).protect).map(item=>({id:item.id,path:item.path}));
          const inputs = [], evidence = new Map();
          for (const bookmark of bookmarks) {
            const item = {id:bookmark.id,title:bookmark.title,url:bookmark.url,folder:bookmark.path};
            if (includePageContent) {
              await verifyLiveBookmarks([bookmark],{noCheck:true,noCloud:true});
              const page = await fetchPageEvidence(bookmark,{signal});
              if (signal.aborted) throw new Error('cancelled');
              evidence.set(bookmark.id,page);
              if (page.status === 'ok') item.evidence = {title:page.title,description:page.description,text:page.text};
              await new Promise(resolve=>setTimeout(resolve,250));
            }
            inputs.push(item);
          }
          await verifyLiveBookmarks(bookmarks,{noCheck:includePageContent,noCloud:true});
          const latestRules = (await chrome.storage.local.get({protectionRules:{}})).protectionRules;
          const latestTree = flattenBookmarks(await chrome.bookmarks.getTree()); const latestFolders = new Map(latestTree.folders.map(folder=>[folder.id,folder]));
          const latestBookmarks = new Map(latestTree.bookmarks.map(bookmark=>[bookmark.id,bookmark]));
          if (bookmarks.some(item=>{ const current=latestBookmarks.get(item.id); return !current || current.url!==item.url || current.title!==item.title || current.parentId!==item.parentId || current.path!==item.path || effectiveRules(current,latestFolders,latestRules).noCloud || (includePageContent && effectiveRules(current,latestFolders,latestRules).noCheck); })) throw new Error('protected or changed');
          const safeChoices = choices.filter(choice=>{ const folder=latestFolders.get(choice.id); if (!folder || folder.path!==choice.path || folder.managed) return false; const rules=effectiveRules(folder,latestFolders,latestRules); return !rules.noCloud && !rules.protect; });
          let results;
          try { results = await analyzeBookmarks({baseUrl,model,apiKey,bookmarks:inputs,folders:safeChoices,language,signal}); }
          catch (error) {
            const classified = new Error('analysis-failed');
            classified.code = error?.code === 'missing-folder' ? 'invalid-results' : classifyAnalysisError(error);
            throw classified;
          }
          return results.map(result=>{const page=evidence.get(result.id); const derived=deriveSummaryEvidence(page); const failedFetch = page && page.status !== 'ok'; return {...result,summary:failedFetch ? '' : result.summary,tags:failedFetch ? [] : result.tags,suggestedFolderId:failedFetch ? null : result.suggestedFolderId,basis:derived.basis,evidenceQuote:derived.evidenceQuote,evidenceStatus:page?.status || 'not-requested',evidenceAt:Date.now()};});
        },
        persistResults:async ({results,bookmarks})=>withMetadataLock(async()=>{
          const live = flattenBookmarks(await chrome.bookmarks.getTree()); const current = new Map(live.bookmarks.map(item=>[item.id,item])); const folders = new Map(live.folders.map(item=>[item.id,item]));
          const state = await chrome.storage.local.get({metadata:{},protectionRules:{}}); const next={...state.metadata};
          const keptWritten = results.some(item => next[item.id]?.summaryEdited === true);
          const keptTags = results.some(item => next[item.id]?.tagsEdited === true);
          for (const item of results) { const before=bookmarks.find(bookmark=>bookmark.id===item.id), now=current.get(item.id); if (!before || !now || now.url!==before.url || now.title!==before.title || now.path!==before.path || effectiveRules(now,folders,state.protectionRules).noCloud) throw new Error('changed'); if (item.evidenceStatus && item.evidenceStatus !== 'ok' && item.evidenceStatus !== 'not-requested' && !(typeof item.summary === 'string' && item.summary.trim())) { next[item.id] = { ...(next[item.id] || {}), evidenceStatus: item.evidenceStatus, evidenceAt: item.evidenceAt, basis: 'title-url', evidenceQuote: '' }; continue; } next[item.id]=mergeAnalysisResult(next[item.id], item); }
          if (keptWritten) analysisKeptSummary = true;
          if (keptTags) analysisKeptTags = true;
          const writing = chrome.storage.local.set({metadata:next}).then(() => { metadata=next; });
          metadataWrite = metadataWrite.then(() => writing, () => writing);
          await writing;
        })
      });
      // Fully successful run: drop the snapshot (it holds full bookmark URLs,
      // titles and paths) instead of leaving it in storage. Failed, cancelled
      // or interrupted runs keep it so the user can resume or retry. The clear
      // is deferred 30 s so the completion summary stays visible briefly; it
      // only runs if the stored job is still this finished one, so a newer
      // job started in the meantime is never wiped.
      if (finished && !finished.pending.length && !finished.processing.length && !finished.failed.length) {
        const finishedId = finished.jobId;
        setTimeout(async () => {
          try {
            const stored = await chrome.storage.local.get({analysisJob:null});
            const storedJob = stored.analysisJob;
            if (storedJob?.jobId === finishedId && !storedJob.pending.length && !storedJob.processing.length && !storedJob.failed.length) {
              await chrome.storage.local.set({analysisJob:null});
              renderAnalysisProgress(null);
            }
          } catch { /* best-effort cleanup; the snapshot stays for manual clearing */ }
        }, 30000);
      }
    });
    await refresh();
  } catch { toast(language === 'zh' ? '任务未运行或保存失败，请核对进度后重试。' : 'Job could not run or save. Review its progress before retrying.'); }
  finally { analysisController=null; analysisJobLive = null; analysisStartPending = false; setAnalysisBusy(false); if (view === 'inbox') renderInbox(); }
}
async function searchReminderRegistered() {
  try {
    const scripts = await chrome.scripting.getRegisteredContentScripts({ ids:['bookmark-search'] });
    return scripts.length > 0;
  } catch {
    return false;
  }
}
function paintSearchToggle() {
  const button = $('#toggle-search');
  if (!button) return;
  button.textContent = t(searchEnabled && searchReminderActive ? 'enabled' : 'disabled');
  const locked = Boolean(searchReminderActive);
  const lockText = locked
    ? (language === 'zh' ? '搜索提醒开着，勾选已锁定。先关掉提醒，再改搜索引擎。' : 'Search reminders are on, so these boxes stay locked. Turn reminders off before changing a search engine.')
    : '';
  for (const id of ['google','bing','ddg','baidu']) {
    const box = $(`#engine-${id}`);
    if (!box) continue;
    const label = box.closest('label');
    if (locked && (box.dataset.lockedChecked === '1' || box.dataset.lockedChecked === '0')) box.checked = box.dataset.lockedChecked === '1';
    box.disabled = locked;
    if (locked) box.dataset.lockedChecked = box.checked ? '1' : '0';
    else delete box.dataset.lockedChecked;
    if (label) {
      label.classList.toggle('is-locked', locked);
      if (locked) label.title = lockText;
      else label.removeAttribute('title');
    }
  }
  const row = document.querySelector('.engine-row');
  if (row) {
    for (const extra of document.querySelectorAll('#engine-lock-note')) {
      if (extra.previousElementSibling !== row) extra.remove();
    }
    let note = row.nextElementSibling?.id === 'engine-lock-note' ? row.nextElementSibling : null;
    if (locked) {
      if (!note) {
        note = document.createElement('p');
        note.id = 'engine-lock-note';
        note.className = 'small';
        row.after(note);
      }
      note.textContent = lockText;
    } else note?.remove();
  }
}
function guardLockedSearchEngines(event) {
  if (!searchReminderActive) return;
  const box = event.target?.closest?.('#engine-google, #engine-bing, #engine-ddg, #engine-baidu');
  if (!box) return;
  event.preventDefault();
  event.stopPropagation();
  paintSearchToggle();
}
async function syncSearchReminder() {
  const wanted = searchEnabled;
  const registered = wanted ? await searchReminderRegistered() : false;
  searchReminderActive = Boolean(wanted && registered);
  paintSearchToggle();
  await renderPermissionStatus();
  return searchReminderActive;
}
async function toggleSearch({ confirmed = false } = {}) {
  if (searchEnabled && searchReminderActive) {
    try { await chrome.storage.local.set({ searchEnabled: false }); }
    catch (error) {
      pendingStorageRetry = { kind: 'search', value: false };
      paintSearchToggle();
      await renderPermissionStatus();
      markStorageFailure(error, 'search', 'search');
      return;
    }
    searchEnabled = false;
    searchReminderActive = false;
    try { await chrome.scripting.unregisterContentScripts({ ids:['bookmark-search'] }); } catch { /* Already unregistered. */ }
    paintSearchToggle();
    await renderPermissionStatus();
    return toast(searchDisabledCopy(), { key: 'searchDisabled' });
  }
  if (!confirmed) {
    const accepted = await confirmAction({ title: t('confirmSearch'), titleKey: 'confirmSearch', body: t('searchPrivacy'), bodyKey: 'searchPrivacy' });
    if (!accepted) return;
  }
  const engines = [
    {id:'google',origin:'https://www.google.com/*',match:'https://www.google.com/search*'},
    {id:'bing',origin:'https://www.bing.com/*',match:'https://www.bing.com/search*'},
    {id:'ddg',origin:'https://duckduckgo.com/*',match:'https://duckduckgo.com/*'},
    {id:'baidu',origin:'https://www.baidu.com/*',match:'https://www.baidu.com/s*'}
  ].filter(item=>$(`#engine-${item.id}`).checked);
  if (!engines.length) return toast(language === 'zh' ? '请选择至少一个搜索引擎。' : 'Choose at least one search engine.');
  try {
    const granted = await chrome.permissions.request({ permissions:['bookmarks','scripting'], origins:engines.map(item=>item.origin) });
    if (!granted) { await renderPermissionStatus(); return toast(t('permissionDenied')); }
    const scripts = await chrome.scripting.getRegisteredContentScripts({ ids:['bookmark-search'] });
    if (scripts.length) await chrome.scripting.unregisterContentScripts({ids:['bookmark-search']});
    await chrome.scripting.registerContentScripts([{ id:'bookmark-search', matches:engines.map(item=>item.match), js:['src/search-content.js'], runAt:'document_idle', persistAcrossSessions:true }]);
    try { await chrome.storage.local.set({ searchEnabled: true, searchEngines: engines.map(item=>item.id) }); }
    catch (error) {
      try { await chrome.scripting.unregisterContentScripts({ ids:['bookmark-search'] }); } catch { /* Already unregistered. */ }
      pendingStorageRetry = { kind: 'search', value: true };
      paintSearchToggle();
      await renderPermissionStatus();
      markStorageFailure(error, 'search', 'search');
      return;
    }
    searchEnabled = true;
    searchReminderActive = true;
    paintSearchToggle();
    await renderPermissionStatus();
    toast(t('searchEnabled'), { key: 'searchEnabled' });
  } catch { await renderPermissionStatus(); toast(t('grantError'), { key: 'grantError' }); }
}


function confirmFocusables(dialog) {
  const nodes = [...dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]')]
    .filter(node => !node.disabled && node.tabIndex >= 0);
  const visible = nodes.filter(node => node.getClientRects().length);
  return visible.length ? visible : nodes;
}
function trapConfirmFocus(dialog) {
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const focusable = confirmFocusables(dialog);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const inside = dialog.contains(active);
    const index = focusable.indexOf(active);
    event.preventDefault();
    if (event.shiftKey) {
      if (!inside || index <= 0) last.focus();
      else focusable[index - 1].focus();
      return;
    }
    if (!inside || index < 0 || index >= focusable.length - 1) first.focus();
    else focusable[index + 1].focus();
  });
}
function holdConfirmFocus(dialog) {
  let ignoreActivation = false;
  const pullBack = () => {
    if (!dialog.isConnected) return;
    if (dialog.contains(document.activeElement)) return;
    ignoreActivation = true;
    const [first] = confirmFocusables(dialog);
    first?.focus();
  };
  const keepKeyInside = event => {
    if (!dialog.isConnected) return;
    const activating = event.key === 'Enter' || event.key === ' ';
    if (!activating) return;
    const active = document.activeElement;
    if (ignoreActivation && dialog.contains(active) && active?.tagName === 'BUTTON') {
      event.preventDefault();
      event.stopImmediatePropagation();
      ignoreActivation = false;
      return;
    }
    if (!dialog.contains(active)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      pullBack();
    }
  };
  document.addEventListener('focusin', pullBack);
  document.addEventListener('keydown', keepKeyInside, true);
  return () => {
    document.removeEventListener('focusin', pullBack);
    document.removeEventListener('keydown', keepKeyInside, true);
  };
}
let confirmInFlight = false;
let pendingConfirmReturn = null;
let confirmRewriteSerial = 0;
const liveConfirmCopy = new Map();
function currentAnalysisSendFacts(baseUrl) {
  const pageContent = Boolean($('#analysis-page-content')?.checked);
  const jobBookmarks = scopedBookmarks.filter(item => !hasRule(item, 'noCloud') && (!pageContent || !hasRule(item, 'noCheck')) && !metadata[item.id]?.summary?.trim());
  const held = scopedBookmarks.filter(item => hasRule(item, 'noCloud')).length;
  const summarized = scopedBookmarks.filter(item => !hasRule(item, 'noCloud') && metadata[item.id]?.summary?.trim()).length;
  const overlap = analysisInboxOverlap(jobBookmarks);
  const folders = allFolders.filter(item => !item.managed && !hasRule(item, 'noCloud') && !hasRule(item, 'protect')).slice(0, 1000);
  const summarizedLine = summarized
    ? (language === 'zh'
      ? `另外 ${summarized} 条已经有摘要，这次不发送。你改过的摘要或标签不会被盖掉。`
      : `${englishCount(summarized, 'bookmark')} already ${summarized === 1 ? 'has' : 'have'} a summary and ${summarized === 1 ? 'is' : 'are'} not sent. A summary or tags you edited stay.`)
    : '';
  return {
    pageContent, baseUrl, bookmarks: jobBookmarks.length, batches: Math.ceil(jobBookmarks.length / 20),
    heldLine: analysisHeldLine({ heldBack: held }),
    inboxLine: [overlap ? analysisInboxNote(overlap, 'batch') : '', summarizedLine].filter(Boolean).join(' '),
    resumeHealth: '', resumePresent: '', folders: folders.length, folderPaths: folders.map(item => item.path), recount: true, resume: false,
    scopeId: $('#scope-select')?.value || 'all', scope: analysisScopeNow().scope,
  };
}
function currentAnalysisOneFacts(baseUrl, openedScopeId) {
  const address = baseUrl || $('#ai-endpoint')?.value.trim() || '';
  const lookingId = openedScopeId || $('#scope-select')?.value || 'all';
  const looking = openedScopeId ? scopeFromLoadedTree(lookingId) : null;
  const pool = looking ? looking.bookmarks : scopedBookmarks;
  const folderPool = looking ? looking.folders : allFolders;
  const previousBookmarks = scopedBookmarks;
  const previousFolders = scopedFolders;
  if (looking) {
    scopedBookmarks = looking.bookmarks;
    scopedFolders = looking.folders;
  }
  let eligible;
  let folderChoices;
  try {
    eligible = pool.filter(item => !hasRule(item, 'noCloud'));
    folderChoices = folderPool.filter(item => !item.managed && !hasRule(item, 'noCloud') && !hasRule(item, 'protect')).slice(0, 1000);
  } finally {
    scopedBookmarks = previousBookmarks;
    scopedFolders = previousFolders;
  }
  const targeted = aiTargetId ? pool.filter(item => item.id === aiTargetId) : [];
  const inScope = targeted.length ? targeted : eligible;
  const selected = targeted.length ? targeted : recentBookmarks(inScope).slice(0, 20);
  const scopeCount = inScope.length;
  const heldBack = targeted.length ? 0 : pool.filter(item => hasRule(item, 'noCloud')).length;
  const orderNote = targeted.length ? '' : (language === 'zh' ? '按最近添加，和书签库默认排序一样。' : 'Ordered by most recently added, the same order as the library.');
  const heldNote = heldBack
    ? (language === 'zh'
      ? `另外 ${heldBack} 条设了不发送给 AI，不在这 ${scopeCount} 条里，这次也不发送。`
      : `${heldBack} more ${heldBack === 1 ? 'is' : 'are'} set not to be sent to AI, so ${heldBack === 1 ? 'it is' : 'they are'} not in these ${scopeCount} and ${heldBack === 1 ? 'is' : 'are'} not sent.`)
    : '';
  const inboxOverlap = analysisInboxOverlap(selected);
  const inboxNote = inboxOverlap ? analysisInboxNote(inboxOverlap, 'single') : '';
  const limitNote = !targeted.length && scopeCount > selected.length
    ? (language === 'zh'
      ? `可发送的有 ${scopeCount} 条。${orderNote}这次只发送这 ${selected.length} 条。其余 ${scopeCount - selected.length} 条这次不发送，也不会保存结果。${heldNote}${inboxNote ? ` ${inboxNote}` : ''}`
      : `${scopeCount} can be sent. ${orderNote} Only these ${selected.length} are sent. The other ${scopeCount - selected.length} stay unsent and unsaved. ${heldNote}${inboxNote ? ` ${inboxNote}` : ''}`)
    : [orderNote, heldNote, inboxNote].filter(Boolean).join(' ');
  const pageContent = $('#analysis-page-content')?.checked === true;
  const pageLine = pageContent
    ? (language === 'zh' ? '将访问这些书签的网站，并把标题、描述和最多 6000 字正文发给服务。' : 'These bookmark sites will be opened, and the title, description and up to 6000 characters of page text will be sent.')
    : (language === 'zh' ? '不发送网页正文。' : 'Page content is not sent.');
  const lead = targeted.length === 1
    ? (language === 'zh' ? `发送当前范围里这 1 条书签和可选目录名称？${pageLine}` : `Send 1 bookmark in this scope, plus the available folder names? ${pageLine}`)
    : (selected.length < 20
      ? (language === 'zh' ? `发送当前范围里这 ${selected.length} 条书签和可选目录名称？${pageLine}` : `Send ${englishCount(selected.length, 'bookmark')} in this scope, plus the available folder names? ${pageLine}`)
      : t('aiConfirm'));
  return {
    lead, baseUrl: address,
    sentCount: language === 'zh' ? `${selected.length} ${t('scopeResults')}` : englishCount(selected.length, 'bookmark'),
    limitNote, rows: selected.map(item => `• ${item.title} — ${item.url}`),
    folders: folderChoices.length, folderPaths: folderChoices.map(folder => folder.path), recount: true, pageContent,
    scopeId: lookingId, scope: analysisScopeTitle(lookingId),
  };
}
function semanticScopeNow() {
  const scopeId = $('#scope-select')?.value || 'all';
  const scope = !scopeId || scopeId === 'all' ? libraryScopeName() : (libraryScopePath() || libraryScopeName());
  return { scopeId, scope };
}
function currentSemanticSendFacts(facts) {
  const scope = facts.scopeId ? { scopeId: facts.scopeId, scope: facts.scope } : semanticScopeNow();
  if (!facts.build) return { ...facts, ...scope, candidates: facts.candidates, batches: facts.batches };
  const looking = scopeFromLoadedTree(scope.scopeId);
  const savedBookmarks = scopedBookmarks;
  const savedFolders = scopedFolders;
  scopedBookmarks = looking.bookmarks;
  scopedFolders = looking.folders;
  let candidates;
  try { candidates = allBookmarks.filter(item => !hasRule(item, 'noCloud')); }
  finally {
    scopedBookmarks = savedBookmarks;
    scopedFolders = savedFolders;
  }
  return { ...facts, ...scope, candidates: candidates.length, batches: Math.ceil(candidates.length / SEMANTIC_LIMITS.batchSize) || 0 };
}
function settingsConfirmCopy(kind, facts) {
  const zh = language === 'zh';
  const phrase = (count, singular, plural = `${singular}s`) => zh ? String(count) : englishCount(count, singular, plural);
  if (kind === 'semantic-send') {
    const batches = phrase(facts.batches, 'batch', 'batches');
    const scope = facts.scope || (zh ? '全部书签' : 'All bookmarks');
    const owned = zh
      ? `这次${facts.build ? '索引' : '搜索'}属于开始时的「${scope}」，不是现在下拉框里的范围。`
      : `This ${facts.build ? 'index' : 'search'} belongs to “${scope}”, the folder when it started, not whatever the folder menu shows now.`;
    const lead = facts.build
      ? (zh
        ? `${facts.candidates} 条书签的标题、完整 URL 和摘要可能被分批发送给服务商。每批最多 ${facts.batchSize} 条，这次大约 ${facts.batches} 批。已有有效索引的会跳过，实际发送可能更少。${owned}`
        : `${phrase(facts.candidates, 'bookmark')} may have titles, complete URLs and summaries sent in batches. At most ${facts.batchSize} per batch, about ${batches} this time. An entry that already has a valid index is skipped, so fewer may be sent. ${owned}`)
      : (zh ? `搜索词将发送至服务商：${facts.query}${owned}` : `Query will be sent to provider: ${facts.query} ${owned}`);
    return { title: zh ? (facts.build ? '建立或继续索引？' : '搜索这个索引？') : (facts.build ? 'Build or resume this index?' : 'Search this index?'), body: `${lead}\n${facts.baseUrl}` };
  }
  if (kind === 'semantic-restart') return { title: zh ? '重新扫描这个索引？' : 'Scan this index again?', body: zh ? '暂停后的书签内容已变化。重新扫描不会删除旧索引，但可能再次调用模型。' : 'Bookmarks changed since the paused scan. Restarting does not delete old records, but it may call the model again.' };
  if (kind === 'analysis-replace') return { title: zh ? '换掉没完成的分析？' : 'Replace the unfinished analysis?', body: zh ? `当前范围里这次会重新开始。已完成 ${facts.complete} 批，还没分析 ${facts.pending} 批，没完成 ${facts.processing + facts.failed} 批。替换会丢掉这些进度。书签没有移动。` : `This scope would start again. Done ${phrase(facts.complete, 'batch', 'batches')}, not started ${phrase(facts.pending, 'batch', 'batches')}, not finished ${phrase(facts.processing + facts.failed, 'batch', 'batches')}. Replacing drops that progress. No bookmark was moved.` };
  if (kind === 'analysis-retry') return { title: zh ? '重试没完成的批次？' : 'Retry the unfinished batches?', body: zh ? `失败或中断的有 ${facts.failed} 批。重试可能再次调用 AI 并产生费用。先核对结果再继续。` : `${phrase(facts.failed, 'failed or interrupted batch', 'failed or interrupted batches')} can be sent again, and that can incur charges. Review the results first.` };
  if (kind === 'analysis-send') {
    const owned = facts.scope
      ? (facts.scopeMoved
        ? (zh
          ? `打开确认时是「${facts.scope}」。条数按现在的下拉框重数，不是打开时的范围。`
          : `The confirm opened on “${facts.scope}”. Counts follow the folder menu now, not the folder it opened on.`)
        : (zh
          ? `这次分析属于开始时的「${facts.scope}」，不是现在下拉框里的范围。`
          : `This analysis belongs to “${facts.scope}”, the folder when it started, not whatever the folder menu shows now.`))
      : '';
    const site = facts.pageContent
      ? (zh ? '将访问书签网站并向 AI 发送网页标题、描述和最多 6000 字正文；网站能看到 IP 和路径。' : 'Websites will be contacted and up to 6000 characters of page text will be sent to the provider; sites see your IP and path.')
      : (zh ? '仅发送标题、完整 URL 和目录，不抓取网页。' : 'Only titles, full URLs and folders will be sent; no page content will be fetched.');
    const lines = [zh ? '批量任务会在本地保存完整书签快照，向服务商发送数据。继续前请确认无敏感内容。' : 'This job saves full bookmark snapshots locally and sends data to the provider. Confirm there is no sensitive content.', owned, site, facts.baseUrl, zh ? `${facts.bookmarks} ${t('scopeResults')} · ${facts.batches} 批（费用依实际用量）` : `${phrase(facts.bookmarks, 'bookmark')} · ${phrase(facts.batches, 'batch', 'batches')} (charges depend on usage)`].filter(Boolean);
    if (facts.heldLine) lines.push(facts.heldLine);
    if (facts.inboxLine) lines.push(facts.inboxLine);
    if (facts.resumePresent) lines.push(facts.resumePresent);
    if (facts.resumeHealth) lines.push(facts.resumeHealth);
    lines.push(zh ? `最多发送目录数：${facts.folders}` : `Maximum folder names sent: ${phrase(facts.folders, 'folder')}`, ...facts.folderPaths.map(path => `• ${path}`));
    return { title: zh ? '开始这次分析？' : 'Start this analysis?', body: lines.join('\n') };
  }
  if (kind === 'analysis-one') {
    const owned = facts.scope
      ? (facts.scopeMoved
        ? (zh
          ? `打开确认时是「${facts.scope}」。这条仍是打开时选中的书签，不是现在下拉框里的范围。`
          : `The confirm opened on “${facts.scope}”. This is still the bookmark selected then, not whatever the folder menu shows now.`)
        : (zh
          ? `这次选择属于开始时的「${facts.scope}」，不是现在下拉框里的范围。`
          : `This selection belongs to “${facts.scope}”, the folder when it started, not whatever the folder menu shows now.`))
      : '';
    const lines = [facts.lead, owned, `${zh ? '服务地址' : 'Provider'}: ${facts.baseUrl}`, facts.sentCount].filter(Boolean);
    if (facts.limitNote) lines.push(facts.limitNote);
    lines.push(...facts.rows, '', `${zh ? '可选目录' : 'Available folders'} (${facts.folders}):`, ...facts.folderPaths.map(path => `• ${path}`));
    return { title: zh ? '分析这些书签？' : 'Analyze these bookmarks?', body: lines.join('\n') };
  }
  if (kind === 'provider-test') {
    const scope = facts.scope || (zh ? '全部书签' : 'All bookmarks');
    const owned = zh
      ? `这句属于开始时的「${scope}」，不是现在下拉框里的范围。`
      : `This line belongs to “${scope}”, the folder when it started, not whatever the folder menu shows now.`;
    return { title: zh ? '测试这个服务？' : 'Test this provider?', body: zh ? `测试会向所配置服务发送一条固定的模拟书签数据，可能产生费用。不发送你的真实书签。${owned}` : `Test sends one fixed synthetic bookmark to your provider and may incur a charge. No real bookmark is sent. ${owned}` };
  }
  if (kind === 'index-clear') return { title: zh ? '删除这一份本地索引？' : 'Delete this local index?', body: zh ? '只删除当前填的这一份地址和模型的本地索引。别的地址或模型已经建立的索引还在。笔记、摘要、标签、检查结果、操作记录、保护规则、配置、授权起点和语言都不会清掉。书签也不会改。' : 'Delete only the local index for the address and model filled in now. An index already built for another address or model stays. Notes, summaries, tags, check results, activity, protection rules, profiles, the access baseline and language stay. Bookmarks are not changed.' };
  return { title: '', body: '' };
}
function currentAnalysisResumeFacts(facts) {
  const job = storedAnalysisJob(analysisJobLive) || storedAnalysisJob(lastAnalysisJob);
  if (!job) return facts;
  const scope = analysisScopeTitle(job.scopeId);
  return {
    ...facts,
    scopeId: job.scopeId || 'all',
    scope,
    bookmarks: job.bookmarks?.length || 0,
    batches: Math.ceil((job.bookmarks?.length || 0) / 20),
    resumeHealth: analysisHealthNote(analysisHealthFacts(job.bookmarks || [], job.scopeId), scope),
    resumePresent: [analysisBatchPresentNote(analysisBatchPresent(job)), analysisImportPauseNote(job)].filter(Boolean).join(' '),
    resume: true,
  };
}
function liveConfirmFacts(kind, facts) {
  if (kind === 'analysis-send' && facts.resume) return currentAnalysisResumeFacts(facts);
  if (kind === 'analysis-send' && facts.recount && facts.mode === 'start') {
    const fresh = currentAnalysisSendFacts(facts.baseUrl);
    const opened = facts.scopeId || fresh.scopeId;
    const looking = $('#scope-select')?.value || 'all';
    return {
      ...fresh,
      scopeId: opened,
      scope: facts.scope || fresh.scope,
      scopeMoved: opened !== looking,
    };
  }
  if (kind === 'analysis-one' && facts.recount) {
    const opened = facts.scopeId || $('#scope-select')?.value || 'all';
    const looking = $('#scope-select')?.value || 'all';
    const fresh = currentAnalysisOneFacts(facts.baseUrl, facts.scopeId);
    const scope = fresh.scope || facts.scope;
    const scopeMoved = Boolean(facts.scopeId) && opened !== looking;
    if (typeof facts.pageContent === 'boolean') {
      const pageLine = facts.pageContent
        ? (language === 'zh' ? '将访问这些书签的网站，并把标题、描述和最多 6000 字正文发给服务。' : 'These bookmark sites will be opened, and the title, description and up to 6000 characters of page text will be sent.')
        : (language === 'zh' ? '不发送网页正文。' : 'Page content is not sent.');
      const lead = String(fresh.lead || '').replace(/将访问这些书签的网站，并把标题、描述和最多 6000 字正文发给服务。|不发送网页正文。|These bookmark sites will be opened, and the title, description and up to 6000 characters of page text will be sent\.|Page content is not sent\./, pageLine);
      return { ...fresh, lead, pageContent: facts.pageContent, scopeId: opened, scope, scopeMoved };
    }
    return { ...fresh, scopeId: opened, scope, scopeMoved };
  }
  if (kind === 'semantic-send' && facts.recount) return currentSemanticSendFacts(facts);
  return facts;
}
function rewriteHealthDeleteConfirm(dialog) {
  const paragraph = dialog?.querySelector('[data-confirm-body="healthDeleteBody"]');
  if (!paragraph) return false;
  let args = null;
  try { args = JSON.parse(paragraph.dataset.confirmArgs || 'null'); } catch { args = null; }
  if (!args || !Number.isInteger(args.count)) return false;
  const phrase = value => language === 'zh' ? value : englishCount(value, 'bookmark');
  const heading = dialog.querySelector('h2');
  if (heading) heading.textContent = t('healthDeleteTitle', { count: phrase(args.count) });
  const scope = Number.isInteger(args.selected)
    ? healthDeleteScopeCopy({ selected: args.selected, removable: args.removable, skipped: args.skipped })
    : '';
  paragraph.textContent = [t('healthDeleteBody', { count: phrase(args.count), max: args.max }), scope].filter(Boolean).join('\n\n');
  dialog.querySelectorAll('[data-i18n]').forEach(node => {
    if (node === heading) return;
    node.textContent = t(node.dataset.i18n);
  });
  return true;
}
function rewriteLiveConfirm(dialog) {
  dialog?.querySelectorAll('[data-i18n]').forEach(node => {
    if (node.dataset.confirmArgs || node.tagName === 'H2') return;
    node.textContent = t(node.dataset.i18n);
  });
  const kind = dialog?.dataset.confirmLive;
  if (!kind) return;
  const facts = liveConfirmCopy.get(dialog);
  if (!facts) return;
  const copy = settingsConfirmCopy(kind, liveConfirmFacts(kind, facts));
  const heading = dialog.querySelector('h2');
  const paragraph = dialog.querySelector('p');
  if (heading) heading.textContent = copy.title;
  if (paragraph) paragraph.textContent = copy.body;
}
function confirmLive(kind, facts) {
  const copy = settingsConfirmCopy(kind, liveConfirmFacts(kind, facts));
  const pending = confirmAction({ title: copy.title, body: copy.body });
  const dialog = $('#action-confirm');
  if (dialog) {
    dialog.dataset.confirmLive = kind;
    liveConfirmCopy.set(dialog, facts);
    const heading = dialog.querySelector('h2');
    const paragraph = dialog.querySelector('p');
    if (heading) delete heading.dataset.i18n;
    if (paragraph) delete paragraph.dataset.confirmBody;
  }
  return pending.finally(() => { if (dialog) liveConfirmCopy.delete(dialog); });
}
function confirmAction({ title, body = '', rows = [], titleKey = '', bodyKey = '', titleArgs = null, bodyArgs = null, bodyRest = '', clearCounts = null, duplicatePlans = null, duplicateProtected = 0, protectedFacts = null } = {}) {
  const copy = { titleKey, bodyKey, titleArgs, bodyArgs };

  const existing = $('#action-confirm');
  if (existing) existing.remove();
  document.querySelectorAll('.confirm-dialog').forEach(node => node.remove());
  const dialog = el('div', 'confirm-dialog', '');
  dialog.id = 'action-confirm';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'action-confirm-title');
  const described = body ? 'action-confirm-body' : '';
  if (described) dialog.setAttribute('aria-describedby', described);
  const card = el('div', 'confirm-card', '');
  const heading = el('h2', 'confirm-title', title);
  heading.id = 'action-confirm-title';
  if (copy.titleKey) heading.dataset.i18n = copy.titleKey;
  if (copy.titleArgs) heading.dataset.confirmArgs = JSON.stringify(copy.titleArgs);
  card.append(heading);
  if (body) {
    const paragraph = el('p', 'confirm-body', body);
    paragraph.id = 'action-confirm-body';
    if (copy.bodyKey) paragraph.dataset.confirmBody = copy.bodyKey;
    if (copy.bodyArgs) paragraph.dataset.confirmArgs = JSON.stringify(copy.bodyArgs);
    if (copy.bodyKey === 'searchTagBody' && copy.bodyArgs?.scope && copy.bodyArgs.scope !== 'all') paragraph.dataset.confirmScope = copy.bodyArgs.scope;
    if (bodyRest) paragraph.dataset.confirmRest = bodyRest;
    if (protectedFacts) paragraph.dataset.protectedFacts = JSON.stringify(protectedFacts);
    if (clearCounts) {
      const storedCounts = clearCounts.kind ? clearCounts : {
        ...clearCounts,
        openedSettings: clearCounts.openedSettings || {
          language: language === 'zh' ? 'zh' : 'en',
          sort: librarySortValue(),
          recent: $('#new-only')?.checked === true,
          pageContent: $('#analysis-page-content')?.checked === true,
          engines: selectedSearchEngineIds(),
          profiles: Array.isArray(profiles) ? profiles.length : 0,
        },
      };
      paragraph.dataset.clearCounts = JSON.stringify(storedCounts);
    }
    if (Array.isArray(duplicatePlans)) {
      paragraph.dataset.duplicatePlans = JSON.stringify(duplicatePlans);
      paragraph.dataset.duplicateProtected = String(duplicateProtected || 0);
      paragraph.dataset.duplicateScope = $('#scope-select')?.value || 'all';
      paragraph.dataset.duplicateScopeName = libraryScopePath();
    }
    card.append(paragraph);
  }
  if (rows.length) {
    const list = el('dl', 'confirm-details', '');
    for (const row of rows) {
      const term = el('dt', '', row.label || '');
      if (row.labelKey) term.dataset.i18n = row.labelKey;
      const shown = row.labelKey === 'titleLabel' && !String(row.value || '').trim() ? displayTitle({}) : (row.value || '');
      const value = el('dd', '', shown);
      if (row.bookmarkId) value.dataset.confirmBookmark = row.bookmarkId;
      list.append(term, value);
    }
    card.append(list);
  }
  const actions = el('div', 'button-row', '');
  const languageButton = el('button', 'button subtle', t('confirmLanguage'));
  languageButton.type = 'button';
  languageButton.dataset.confirmLanguage = '1';
  languageButton.dataset.i18n = 'confirmLanguage';
  const cancel = el('button', 'button subtle', t('notNow'));
  cancel.dataset.i18n = 'notNow';
  const proceed = el('button', 'button primary', t('confirmActionProceed'));
  proceed.dataset.i18n = 'confirmActionProceed';
  cancel.type = 'button';
  proceed.type = 'button';
  actions.append(languageButton, cancel, proceed);
  card.append(actions);
  dialog.append(card);
  document.body.append(dialog);
  trapConfirmFocus(dialog);
  const releaseConfirmFocus = holdConfirmFocus(dialog);
  const returnFocus = document.activeElement;
  dialog.returnFocus = returnFocus;
  cancel.focus();
  confirmInFlight = true;
  return new Promise(resolve => {
    let settled = false;
    const finish = accepted => {
      if (settled) return;
      settled = true;
      confirmInFlight = false;
      releaseConfirmFocus();
      pendingConfirmReturn = confirmReturnTarget() || pendingConfirmReturn;
      dialog.remove();
      resolve(accepted);
      const back = dialog.returnFocus || returnFocus;
      if (back && back.isConnected && back !== document.body) back.focus();
      else if (pendingConfirmReturn) focusConfirmReturn(pendingConfirmReturn);
    };
    const wakeRefresh = () => scheduleBookmarkRefresh(false);
    languageButton.addEventListener('click', () => { switchLanguage(); });
    cancel.addEventListener('click', () => { finish(false); wakeRefresh(); });
    proceed.addEventListener('click', () => { finish(true); wakeRefresh(); });
    dialog.addEventListener('click', event => { if (event.target === dialog) { finish(false); wakeRefresh(); } });
    dialog.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); finish(false); wakeRefresh(); } });

  });
}
function healthCheckPreviewCount() {
  return healthRunPlan(scopedBookmarks.filter(item => !hasRule(item, 'noCheck')).length).planned;
}
function healthInboxFacts() {
  const looking = $('#scope-select')?.value || 'all';
  const inboxScope = looking === 'all' ? allBookmarks : scopedBookmarks;
  const previousScope = scopedBookmarks;
  let recommended = new Set();
  scopedBookmarks = inboxScope;
  try { recommended = new Set(suggestions().filter(item => item.folder).map(item => item.bookmark.id)); }
  finally { scopedBookmarks = previousScope; }
  const items = filterInboxItems(inboxScope, {
    template: currentInboxTemplate(),
    newIds: newBookmarkSet,
    suggestionIds: recommended,
    checks,
    ancestorsOf: ancestorIdsOf,
  });
  const fresh = items.filter(item => newBookmarkSet.has(item.id));
  const needsCheck = item => !hasRule(item, 'noCheck') && !(readableHealthCheck(checks[item.id]) && checks[item.id].status !== 'not-checked');
  const inCheck = scopedBookmarks.filter(item => newBookmarkSet.has(item.id) && needsCheck(item));
  const older = scopedBookmarks.filter(item => !newBookmarkSet.has(item.id) && needsCheck(item));
  return { fresh: fresh.length, inCheck: inCheck.length, older: older.length };
}
function healthPlannedCount() {
  return healthRunPlan(scopedBookmarks.filter(item => !hasRule(item, 'noCheck')).length).planned;
}
function healthConfirmSnapshot() {
  const eligible = scopedBookmarks.filter(item => !hasRule(item, 'noCheck')).length;
  const plan = healthRunPlan(eligible);
  const imported = importNotice ? importScopeFacts(importNotice.change) : null;
  const alreadyChecked = scopedBookmarks.filter(item => !hasRule(item, 'noCheck') && readableHealthCheck(checks[item.id]) && checks[item.id].status !== 'not-checked').length;
  const notContacted = scopedBookmarks.filter(item => hasRule(item, 'noCheck')).length;
  return {
    scope: libraryScopeName(),
    scopeTotal: scopedBookmarks.length,
    notContacted,
    eligible,
    planned: plan.planned,
    beyondLimit: plan.beyondLimit,
    imported: imported ? { addedHere: imported.addedHere || 0, withoutCheck: imported.withoutCheck || 0 } : null,
    alreadyChecked,
    willOpen: Math.max(0, plan.planned - alreadyChecked),
    inbox: healthInboxFacts(),
    searchQuery: $('#search-input')?.value.trim() || '',
    searchHits: ($('#search-input')?.value.trim() ? libraryListedPool().length : 0),
    duplicates: duplicateHealthFacts(),
    inboxMarks: inboxHealthMarkFacts(),
  };
}
function healthConfirmCopy(snapshot = healthConfirmSnapshot()) {
  const plan = { planned: snapshot.planned, beyondLimit: snapshot.beyondLimit };
  const eligible = snapshot.eligible;
  const limitNote = plan.beyondLimit
    ? (language === 'zh'
      ? `符合条件的有 ${eligible} 条。这次只检查前 ${plan.planned} 条，其余 ${plan.beyondLimit} 条不打开。`
      : `${englishCount(eligible, 'bookmark')} ${eligible === 1 ? 'is' : 'are'} eligible. This pass checks the first ${englishCount(plan.planned, 'bookmark')}. The other ${englishCount(plan.beyondLimit, 'bookmark')} ${plan.beyondLimit === 1 ? 'is' : 'are'} not opened.`)
    : '';
  const imported = snapshot.imported;
  const alreadyChecked = snapshot.alreadyChecked;
  const willOpen = snapshot.willOpen;
  const importNote = imported
    ? (language === 'zh'
      ? (imported.addedHere
        ? `这 ${plan.planned} 条里，刚才导入且还没有结果的有 ${imported.withoutCheck} 条。这次会打开 ${willOpen} 条。已有结果的 ${alreadyChecked} 条这次不打开。`
        : '刚才导入的书签不在这个范围里，这次数不包含它们。')
      : (imported.addedHere
        ? `Of these ${englishCount(plan.planned, 'bookmark')}, ${englishCount(imported.withoutCheck, 'bookmark')} ${imported.withoutCheck === 1 ? 'was' : 'were'} added by the import and ${imported.withoutCheck === 1 ? 'has' : 'have'} no result yet. This pass opens ${englishCount(willOpen, 'bookmark')}. ${englishCount(alreadyChecked, 'bookmark')} already ${alreadyChecked === 1 ? 'has' : 'have'} a result and ${alreadyChecked === 1 ? 'is' : 'are'} not opened again.`
        : 'The bookmarks added by that import are not in this scope, so this count leaves them out.'))
    : '';
  const inbox = snapshot.inbox;
  const inboxNote = language === 'zh'
    ? `待处理里的新书签有 ${inbox.fresh} 条。这次范围里会打开、还没有结果的新书签有 ${inbox.inCheck} 条。同一范围里更早、还没有结果的书签有 ${inbox.older} 条，这次也会打开。授权后新添加只筛书签库，不缩小这次检查。`
    : `Review inbox has ${englishCount(inbox.fresh, 'new bookmark')}. This scope opens ${englishCount(inbox.inCheck, 'new bookmark')} that ${inbox.inCheck === 1 ? 'has' : 'have'} no result yet. ${englishCount(inbox.older, 'older bookmark')} in the same scope ${inbox.older === 1 ? 'has' : 'have'} no result yet and ${inbox.older === 1 ? 'is' : 'are'} opened too. Added since access filters the library only. It does not narrow this check.`;
  const searchQuery = snapshot.searchQuery;
  const searchHits = snapshot.searchHits;
  const searchNote = searchQuery
    ? (language === 'zh'
      ? `书签库里还有搜索。搜索结果现在 ${searchHits} 条。这次仍检查「${snapshot.scope}」，不按搜索结果缩小。搜索词还留着。`
      : `A library search is still showing ${englishCount(searchHits, 'result')}. This pass still checks “${snapshot.scope}”. It does not narrow to those results. The search text stays.`)
    : '';
  const duplicateNote = healthDuplicateKeepCopy(snapshot.duplicates);
  const inboxMarks = inboxHealthMarkCopy(snapshot.inboxMarks);
  const scopeTotal = Math.max(0, Number(snapshot.scopeTotal) || 0);
  const notContacted = Math.max(0, Number(snapshot.notContacted) || 0);
  const ruleNote = notContacted
    ? (language === 'zh'
      ? `这个范围一共 ${scopeTotal} 条。其中 ${notContacted} 条写了不访问这个网站，这次不打开，也不算进上面的 ${plan.planned} 条。`
      : `This scope has ${englishCount(scopeTotal, 'bookmark')}. ${englishCount(notContacted, 'bookmark')} ${notContacted === 1 ? 'says' : 'say'} this site is not contacted, so ${notContacted === 1 ? 'it is' : 'they are'} not opened and ${notContacted === 1 ? 'is' : 'are'} not part of the ${englishCount(plan.planned, 'bookmark')} above.`)
    : '';
  return `${t('confirmHealth', { scope: snapshot.scope, count: language === 'zh' ? plan.planned : englishCount(plan.planned, 'bookmark') })}${limitNote ? `

${limitNote}` : ''}${importNote ? `

${importNote}` : ''}${searchNote ? `

${searchNote}` : ''}${ruleNote ? `

${ruleNote}` : ''}

${duplicateNote}

${inboxMarks}

${inboxNote}`;
}
function healthDuplicateKeepCopy(facts = duplicateHealthFacts()) {
  const zh = language === 'zh';
  if (!facts.groups) {
    return zh
      ? `这个范围现在没有重复组。留下的失效重复项是 0 条，标了再查的是 0 条。这次仍检查当前范围，不按重复组缩小。`
      : 'This scope has no duplicate groups now. Kept broken duplicates: 0. Marked to look at again: 0. This pass still checks the current scope. It does not narrow to duplicate groups.';
  }
  return zh
    ? `留下的失效重复项还在这个范围里，一共 ${facts.broken} 条，其中 ${facts.marked} 条标了再查。这次仍检查当前范围，不按重复组缩小，也不会清掉这些标记。`
    : `${englishCount(facts.broken, 'kept broken duplicate')} ${facts.broken === 1 ? 'stays' : 'stay'} in this scope. ${facts.marked === 1 ? '1 of them is' : `${facts.marked} of them are`} marked to look at again. This pass still checks the current scope. It does not narrow to duplicate groups, and it does not clear those marks.`;
}
function confirmHealthCheck() {
  const existing = $('#health-confirm');
  if (existing) existing.remove();
  const dialog = el('div', 'confirm-dialog', '');
  dialog.id = 'health-confirm';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'health-confirm-title');
  dialog.setAttribute('aria-describedby', 'health-confirm-body');
  const card = el('div', 'confirm-card', '');
  const healthTitle = el('h2', 'confirm-title', t('healthTitle'));
  healthTitle.id = 'health-confirm-title';
  healthTitle.dataset.i18n = 'healthTitle';
  card.append(healthTitle);
  const openedHealth = healthConfirmSnapshot();
  const healthBody = el('p', '', healthConfirmCopy(openedHealth));
  healthBody.id = 'health-confirm-body';
  healthBody.dataset.healthConfirm = '1';
  healthBody.dataset.healthOpened = JSON.stringify(openedHealth);
  card.append(healthBody);
  const actions = el('div', 'button-row', '');
  const languageButton = el('button', 'button subtle', t('confirmLanguage'));
  languageButton.type = 'button';
  languageButton.dataset.confirmLanguage = '1';
  languageButton.dataset.i18n = 'confirmLanguage';
  const cancel = el('button', 'button subtle', t('notNow'));
  cancel.dataset.i18n = 'notNow';
  const proceed = el('button', 'button primary', t('confirmHealthProceed'));
  proceed.dataset.i18n = 'confirmHealthProceed';
  cancel.type = 'button';
  proceed.type = 'button';
  actions.append(languageButton, cancel, proceed);
  card.append(actions);
  dialog.append(card);
  document.body.append(dialog);
  trapConfirmFocus(dialog);
  const releaseConfirmFocus = holdConfirmFocus(dialog);
  const returnFocus = document.activeElement;
  dialog.returnFocus = returnFocus;
  cancel.focus();
  return new Promise(resolve => {
    let settled = false;
    const finish = accepted => {
      if (settled) return;
      settled = true;
      releaseConfirmFocus();
      pendingConfirmReturn = confirmReturnTarget() || pendingConfirmReturn;
      dialog.remove();
      resolve(accepted);
      const back = dialog.returnFocus || returnFocus;
      if (back && back.isConnected && back !== document.body) back.focus();
      else if (pendingConfirmReturn) focusConfirmReturn(pendingConfirmReturn);
    };
    languageButton.addEventListener('click', () => { switchLanguage(); queueMicrotask(() => rewriteHealthConfirm(dialog)); });
    cancel.addEventListener('click', () => finish(false));
    proceed.addEventListener('click', () => finish(true));
    dialog.addEventListener('click', event => { if (event.target === dialog) finish(false); });
    dialog.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); finish(false); } });
  });
}
function rewriteHealthConfirm(dialog) {
  if (!dialog?.isConnected) return false;
  const body = dialog.querySelector('[data-health-confirm]');
  if (!body) return false;
  dialog.querySelectorAll('[data-i18n]').forEach(node => {
    if (node.tagName === 'H2') return;
    node.textContent = t(node.dataset.i18n);
  });
  const title = dialog.querySelector('h2');
  if (title?.dataset.i18n) title.textContent = t(title.dataset.i18n);
  let opened = null;
  try { opened = JSON.parse(body.dataset.healthOpened || 'null'); } catch { opened = null; }
  body.textContent = opened ? healthConfirmCopy(opened) : healthConfirmCopy();
  return true;
}
async function checkLinks() {
  if (controller) return toast(t('healthAlreadyRunning'));
  if (wholeLibraryHasNoBookmarks()) return toast(emptyLibraryImportCopy(), { key: 'emptyLibraryGuide' });
  if (!scopedBookmarks.length) return toast(t('noData'));
  const openedScopeId = $('#scope-select')?.value || 'all';
  const openedScopeName = libraryScopePath();
  const openedScopeTotal = scopedBookmarks.length;
  if (!(await confirmHealthCheck())) return;
  try {
    const granted = await chrome.permissions.request({ origins:['http://*/*','https://*/*'] });
    if (!granted) {
      const planned = healthPlannedCount();
      rememberHealthNotStarted(planned);
      await renderPermissionStatus();
      const deniedFacts = healthNotStartedFacts(planned);
      return toast(healthNotStartedCopy(deniedFacts.count, deniedFacts.scope), { key: 'healthPermissionDenied', args: deniedFacts });
    }
    const progressNode = $('#check-progress');
    if (progressNode) delete progressNode.dataset.healthNotStarted;
  } catch (error) {
    console.error('Could not request link-check permission.', error);
    const detail = error?.message ? ` ${error.message}` : '';
    const planned = healthPlannedCount();
    rememberHealthNotStarted(planned);
    await renderPermissionStatus();
    return toast(`${t('grantError')}${detail}`, { key: 'grantError' });
  }
  if (controller) return toast(t('healthAlreadyRunning'));
  if (bookmarkImportRefresh) {
    clearTimeout(refreshTimer);
    const report = bookmarkImportRefresh;
    bookmarkImportRefresh = false;
    await refresh({ reportImport: report });
  }
  const progressNode = $('#check-progress');
  if (progressNode) delete progressNode.dataset.healthHold;
  const latest = await chrome.storage.local.get({protectionRules:{}}); protectionRules = latest.protectionRules;
  const live = flattenBookmarks(await chrome.bookmarks.getTree()); folderMap = new Map(live.folders.map(item=>[item.id,item]));
  const selectedIds = new Set(scopeFromLoadedTree(openedScopeId).bookmarks.map(item=>item.id));
  const eligible = live.bookmarks.filter(item => selectedIds.has(item.id) && !hasRule(item,'noCheck'));
  const plan = healthRunPlan(eligible.length);
  const items = eligible.slice(0, plan.planned);
  controller = new AbortController();
  const run = controller;
  $('#check-links').disabled = true; $('#stop-check').disabled = false;
  if (plan.beyondLimit) toast(t('warningLarge'));
  let counts = emptyHealthCounts();
  let notChecked = 0;
  let broken = 0;
  let inFlight = 0;
  const openIds = new Set();
  let cursor = 0;
  const runScopeId = openedScopeId;
  const runScopeName = openedScopeName;
  const runScopeTotal = openedScopeTotal;
  const progressDetail = (stopped) => ({
    handled: counts.looked + counts.skipped + counts.failed, planned: items.length,
    looked: counts.looked, skipped: counts.skipped, failed: counts.failed, broken,
    inFlight, notChecked, beyondLimit: plan.beyondLimit, scopeTotal: runScopeTotal,
    scopeId: runScopeId, scopeName: runScopeName,
    stopped: stopped === undefined ? null : stopped
  });
  const progressLine = (stopped) => {
    const detail = progressDetail(stopped);
    const place = healthLineScope(detail);
    return healthProgressLine({ ...detail, ...place, language, stopped: detail.stopped === null ? undefined : detail.stopped });
  };
  const paintProgress = (stopped) => {
    const node = $('#check-progress');
    if (!node) return;
    delete node.dataset.healthNotStarted;
    rememberRunningHealth(progressDetail(stopped));
  };
  paintProgress();
  let settled = false;
  const settle = async bookmark => {
    if (settled || run.signal.aborted) return;
    try { await verifyLiveBookmarks([bookmark],{noCheck:true,noCloud:false}); }
    catch (error) {
      if (run.signal.aborted) return;
      counts = tallyHealthCheck(counts, error.code === 'LIVE_NO_CHECK' ? 'skipped' : 'failed');
      paintProgress();
      return;
    }
    if (run.signal.aborted) return;
    if (readableHealthCheck(checks[bookmark.id]) && checks[bookmark.id].status !== 'not-checked') {
      counts = tallyHealthCheck(counts, 'skipped');
      paintProgress();
      return;
    }
    inFlight += 1;
    openIds.add(bookmark.id);
    paintProgress();
    let result;
    try {
      result = await checkLink(bookmark,{signal:run.signal,history:checks[bookmark.id] && checks[bookmark.id].status !== 'not-checked' ? checks[bookmark.id] : undefined});
    } catch (error) {
      if (settled || run.signal.aborted) return;
      throw error;
    }
    if (settled || result.reason === 'aborted' || run.signal.aborted) { if (!settled) paintProgress(); return; }
    inFlight = Math.max(0, inFlight - 1);
    openIds.delete(bookmark.id);
    counts = tallyHealthCheck(counts, healthCheckOutcome(result));
    if (healthFilterKey(result) === 'failed') broken += 1;
    if (!checks[bookmark.id] || checks[bookmark.id].status === 'not-checked') checks[bookmark.id] = result;
    paintProgress();
    const handled = counts.looked + counts.skipped + counts.failed;
    if (handled === 1 || handled % 10 === 0) { await chrome.storage.local.set({ checks }); if (view === 'health') renderHealth(); }
  };
  const workers = Array.from({ length: Math.min(HEALTH_CHECK_CONCURRENCY, items.length) }, async () => {
    while (!run.signal.aborted) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await settle(items[index]);
    }
  });
  const stopped = await new Promise(resolve => {
    run.signal.addEventListener('abort', () => resolve(true), { once: true });
    Promise.all(workers).then(() => resolve(run.signal.aborted));
  });
  settled = true;
  const progressHold = $('#check-progress');
  const finishScope = runScopeId;
  if (progressHold) {
    progressHold.dataset.healthHold = '1';
    progressHold.dataset.healthScope = finishScope;
  }
  const storedNow = await chrome.storage.local.get({ checks: {} });
  const storedChecks = storedNow.checks && typeof storedNow.checks === 'object' ? storedNow.checks : {};
  for (const bookmark of items) {
    const incoming = checks[bookmark.id];
    const stored = storedChecks[bookmark.id];
    if (incoming && (!stored || stored.status === 'not-checked')) storedChecks[bookmark.id] = incoming;
  }
  if (stopped) {
    const marked = markStoppedHealthItems(items, storedChecks, Date.now(), [...openIds]);
    checks = marked.checks;
    notChecked = marked.notChecked;
  } else checks = storedChecks;
  await chrome.storage.local.set({ checks });
  const finishedDetail = progressDetail(stopped);
  if (controller === run) controller = null;
  $('#check-links').disabled = false; $('#stop-check').disabled = true; paintProgress(stopped); runningHealth = null;
  const finishLine = $('#check-progress');
  if (finishLine) {
    finishLine.dataset.healthHold = '1';
    finishLine.dataset.healthScope = finishScope;
    finishLine.dataset.healthProgress = JSON.stringify(finishedDetail);
  }
  renderHealth();
  if (bookmarkImportRefresh) scheduleBookmarkRefresh(false);
}
async function retryHealthCheck(bookmark, button) {
  if (controller || healthRetryActive || !bookmark) return;
  healthRetryActive = true;
  button.disabled = true;
  const retryProgress = $('#check-progress');
  if (retryProgress) delete retryProgress.dataset.healthHold;
  retryProgress.textContent = t('healthRetryWorking');
  try {
    const granted = await chrome.permissions.contains({ origins:['http://*/*','https://*/*'] });
    if (!granted) return toast(t('healthPermissionDenied'));
    await verifyLiveBookmarks([bookmark], { noCheck:true, noCloud:false });
    const previous = checks[bookmark.id];
    const result = await checkLink(bookmark, { history: previous && previous.status !== 'not-checked' ? previous : undefined });
    checks[bookmark.id] = result;
    await chrome.storage.local.set({ checks });
    const node = $('#check-progress');
    if (node) {
      node.dataset.healthRetry = '1';
      node.dataset.healthRetryId = bookmark.id;
      rewriteHealthRetry(node);
    }
    renderHealth();
  } catch (error) {
    const gone = ['LIVE_BOOKMARK_CHANGED', 'LIVE_STATE_CHANGED', 'LIVE_DATA_INVALID', 'LIVE_READ_FAILED'].includes(error?.code);
    const say = error?.code === 'LIVE_NO_CHECK'
      ? (language === 'zh' ? '这条现在不访问这个网站，所以没有再查。其余结果留着。' : 'This site is not contacted now, so this one was not checked again. The other results stay.')
      : gone
        ? (language === 'zh' ? '这一条已经删掉或移走了，所以没有再查。其余结果留着。' : 'This one was deleted or moved, so it was not checked again. The other results stay.')
        : t('checkError');
    $('#check-progress').textContent = say;
    button.disabled = false;
  } finally { healthRetryActive = false; }
}

function failedMark(bookmark) {
  const check = checks[bookmark.id];
  if (!readableHealthCheck(check) || healthFilterKey(check) !== 'failed') return null;
  return { broken: true, marked: isMarkedForRecheck(check) };
}
function searchFailedFacts(bookmarks) {
  const rows = (bookmarks || []).map(failedMark).filter(Boolean);
  const scope = scopedBookmarks.map(failedMark).filter(Boolean);
  return {
    failed: rows.length,
    marked: rows.filter(row => row.marked).length,
    scopeFailed: scope.length,
    scopeMarked: scope.filter(row => row.marked).length,
  };
}
function searchFailedRowCopy(bookmark) {
  const mark = failedMark(bookmark);
  if (!mark) return '';
  const facts = searchFailedFacts(scopedBookmarks);
  return language === 'zh'
    ? `链接结果：打不开${mark.marked ? '，已标再查' : '，没有标再查'}。失效筛选按当前范围重数，现在 ${facts.scopeFailed} 条失效，其中 ${facts.scopeMarked} 条标了再查，不是这个搜索条数。搜索词还在。`
    : `Link result: did not open${mark.marked ? ', marked to look at again' : ', not marked to look at again'}. The broken filter recounts the current folder: ${englishCount(facts.scopeFailed, 'broken mark')}, ${facts.scopeMarked} marked to look at again, not this search. The search text stays.`;
}
function searchDuplicateFacts(bookmarks) {
  const groups = findDuplicateGroups(bookmarks);
  const membership = new Map();
  const remember = (group, type) => {
    for (const item of group) {
      const current = membership.get(item.id) || { exact: false, possible: false };
      current[type] = true;
      membership.set(item.id, current);
    }
  };
  groups.exact.forEach(group => remember(group, 'exact'));
  groups.possible.forEach(group => remember(group, 'possible'));
  return {
    groups: groups.exact.length + groups.possible.length,
    exact: groups.exact.length,
    possible: groups.possible.length,
    membership,
  };
}
function searchDuplicateRowCopy(bookmark, facts) {
  const mark = facts?.membership?.get(bookmark.id);
  if (!mark) return '';
  const zh = language === 'zh';
  const kind = mark.exact && mark.possible
    ? (zh ? '完全重复，也是可能重复' : 'an exact duplicate and a possible duplicate')
    : mark.exact
      ? (zh ? '完全重复' : 'an exact duplicate')
      : (zh ? '可能重复' : 'a possible duplicate');
  return zh
    ? `重复组：${kind}。重复页按当前范围重数，不是这个搜索条数。搜索词还在。`
    : `Duplicate group: ${kind}. The duplicate page recounts the current folder, not this search. The search text stays.`;
}
function searchRemovalRecount(query) {
  const listed = libraryListedPool();
  const searchAll = Boolean(query && !searchScopeOverride);
  const pool = searchAll ? allBookmarks : scopedBookmarks;
  const filtered = $('#new-only')?.checked ? pool.filter(bookmark => newBookmarkSet.has(bookmark.id)) : pool;
  const results = query
    ? mergeRankedResults(searchBookmarks(query, filtered, metadata, filtered.length), fuzzySearchBookmarks(query, filtered, metadata, filtered.length))
    : filtered;
  const facts = searchDuplicateFacts(results);
  const failed = searchFailedFacts(results);
  const scope = findDuplicateGroups(scopedBookmarks);
  return {
    shown: results.length,
    groups: facts.groups,
    failed: failed.failed,
    marked: failed.marked,
    scopeFailed: failed.scopeFailed,
    scopeMarked: failed.scopeMarked,
    scopeGroups: scope.exact.length + scope.possible.length,
    scopeBookmarks: scopedBookmarks.length,
  };
}
function tagSearchFacts(query) {
  const listed = libraryListedPool();
  const searchAll = Boolean(query && !searchScopeOverride);
  const pool = searchAll ? allBookmarks : scopedBookmarks;
  const filtered = $('#new-only')?.checked ? pool.filter(bookmark => newBookmarkSet.has(bookmark.id)) : pool;
  const results = query
    ? mergeRankedResults(searchBookmarks(query, filtered, metadata, filtered.length), fuzzySearchBookmarks(query, filtered, metadata, filtered.length))
    : [];
  const tagHits = results.filter(bookmark => {
    const reasons = matchReasons(query, bookmark, metadata[bookmark.id], 'en');
    return reasons.includes('tag') && !reasons.some(reason => reason !== 'tag');
  }).length;
  return { shown: results.length, tagHits, scope: filtered.length, searchAll };
}
function listedSearchRows() {
  const query = $('#search-input')?.value.trim() || '';
  if (!query) return [];
  const searchAll = Boolean(query && !searchScopeOverride);
  const pool = searchAll ? allBookmarks : scopedBookmarks;
  const filtered = $('#new-only')?.checked ? pool.filter(bookmark => newBookmarkSet.has(bookmark.id)) : pool;
  const exact = searchBookmarks(query, filtered, metadata, filtered.length);
  const ranked = mergeRankedResults(exact, fuzzySearchBookmarks(query, filtered, metadata, filtered.length));
  return ranked.slice(0, displayLimit);
}
function searchTagConfirmFacts(tag) {
  const query = $('#search-input')?.value.trim() || '';
  if (!query || !String(tag || '').trim()) return null;
  const key = String(tag).trim().toLocaleLowerCase();
  const shown = listedSearchRows();
  const openRows = shown.filter(bookmark => !bookmark.managed && !hasRule(bookmark, 'protect'));
  const readyRows = openRows.filter(bookmark => {
    const tags = metadata[bookmark.id]?.tags;
    return !(Array.isArray(tags) && tags.some(item => String(item).toLocaleLowerCase() === key));
  });
  const previewCount = Math.min(readyRows.length, 8);
  return {
    ready: readyRows.length,
    already: openRows.length - readyRows.length,
    protected: shown.length - openRows.length,
    shown: previewCount,
    hidden: Math.max(0, readyRows.length - previewCount),
    rows: readyRows.slice(0, previewCount),
    readyRows,
  };
}
function searchTagDoneFacts(ids, tag) {
  const tagged = new Set(Array.isArray(ids) ? ids : []);
  const key = String(tag || '').trim().toLocaleLowerCase();
  const hasTag = bookmark => {
    const tags = metadata[bookmark.id]?.tags;
    return key && Array.isArray(tags) && tags.some(item => String(item).toLocaleLowerCase() === key);
  };
  const open = scopedBookmarks.filter(bookmark => !bookmark.managed && !hasRule(bookmark, 'protect'));
  return {
    added: open.filter(bookmark => tagged.has(bookmark.id) && hasTag(bookmark)).length,
    already: open.filter(bookmark => !tagged.has(bookmark.id) && hasTag(bookmark)).length,
    left: scopedBookmarks.filter(bookmark => bookmark.managed || hasRule(bookmark, 'protect')).length,
  };
}
function tagSearchRecountCopy(query) {
  if (!query) return '';
  const facts = tagSearchFacts(query);
  const zh = language === 'zh';
  const scope = zh
    ? (facts.searchAll ? '全部书签' : `当前范围 ${facts.scope} 条`)
    : (facts.searchAll ? 'every bookmark' : `this folder’s ${englishCount(facts.scope, 'bookmark')}`);
  return zh
    ? `搜索词还在。按标签重数后，搜索结果现在 ${facts.shown} 条，其中标签命中 ${facts.tagHits} 条。范围是${scope}，不是标签个数。`
    : `The search text stays. After recounting tags, search results now show ${englishCount(facts.shown, 'result')}, ${englishCount(facts.tagHits, 'tag match', 'tag matches')} among them. The scope is ${scope}, not the number of tags.`;
}

function librarySearchRemoval(bookmark) {
  const query = $('#search-input')?.value.trim() || '';
  if (!query || view !== 'library') return false;
  return libraryListedPool().some(item => item.id === bookmark.id);
}

async function removeCheckedBookmarks(button) {
  if (operationActive || controller || healthRetryActive) return;
  const chosen = healthDeleteCandidates(allBookmarks.length ? allBookmarks : scopedBookmarks);
  if (!chosen.length) return toast(language === 'zh' ? '还没有选中打不开的书签。这次没有删除。' : 'No result that did not open is selected. Nothing was removed.');
  if (chosen.length > HEALTH_DELETE_LIMIT) return toast(t('healthDeleteTooMany', { count: chosen.length, max: HEALTH_DELETE_LIMIT }));
  const split = healthDeleteSplit();
  const countLabel = language === 'zh' ? split.removable : englishCount(split.removable, 'bookmark');
  if (!(await confirmAction({
    title: t('healthDeleteTitle', { count: countLabel }),
    titleKey: 'healthDeleteTitle',
    titleArgs: { count: split.removable },
    body: [t('healthDeleteBody', { count: countLabel, max: HEALTH_DELETE_LIMIT }), healthDeleteScopeCopy(split)].join('\n\n'),
    bodyKey: 'healthDeleteBody',
    bodyArgs: { count: split.removable, max: HEALTH_DELETE_LIMIT, selected: split.selected, removable: split.removable, skipped: split.skipped },
    bodyRest: '',
  }))) return toast(t('canceled'));
  if (operationActive || controller) return;
  button.disabled = true;
  operationActive = true;
  let removed = 0;
  try {
    await lockMutation(async () => {
      for (const bookmark of chosen) {
        if (removed >= HEALTH_DELETE_LIMIT) break;
        const live = flattenBookmarks(await chrome.bookmarks.getTree());
        const liveFolders = new Map(live.folders.map(item => [item.id, item]));
        const current = live.bookmarks.find(item => item.id === bookmark.id);
        if (!current || current.managed || current.url !== bookmark.url || current.title !== bookmark.title || current.parentId !== bookmark.parentId) continue;
        if (effectiveRules(current, liveFolders, protectionRules).protect) continue;
        const stored = await chrome.storage.local.get({ history: [] });
        const unresolved = Array.isArray(stored.history) ? stored.history.filter(entry => entry && ![undefined, 'applied', 'undone'].includes(entry.state)).length : 0;
        if (unresolved >= 500) break;
        const carried = removalCarry(bookmark);
        const entry = { id: crypto.randomUUID(), action: 'remove', bookmarkId: bookmark.id, title: bookmark.title, url: bookmark.url, fromId: current.parentId, fromIndex: current.index, fromPath: bookmark.path, at: Date.now(), undone: false, state: 'pending', ...carried };
        history = [entry, ...(Array.isArray(stored.history) ? stored.history : [])].slice(0, 500);
        await chrome.storage.local.set({ history });
        const [fresh] = await chrome.bookmarks.get(bookmark.id);
        if (!fresh || fresh.unmodifiable || fresh.url !== bookmark.url || (fresh.title || fresh.url) !== bookmark.title || fresh.parentId !== current.parentId) continue;
        await chrome.bookmarks.remove(bookmark.id);
        removed += 1;
        dropRemovedLocal(bookmark.id);
        healthSelection.delete(bookmark.id);
        history = history.map(item => item.id === entry.id ? { ...item, state: 'applied' } : item);
        const nextStore = { history, checks };
        if (carried.removedMeta) nextStore.metadata = metadata;
        await chrome.storage.local.set(nextStore);
        recentActivityId = entry.id;
      }
    });
    const skipped = chosen.length - removed;
    await refresh();
    const node = $('#check-progress');
    if (node && !controller) {
      node.dataset.healthHold = '1';
      delete node.dataset.removalProgress;
      node.dataset.healthDelete = JSON.stringify({ removed, skipped });
      node.textContent = healthDeleteDoneCopy(removed, skipped);
    }
    toast(healthDeleteDoneCopy(removed, skipped), { key: 'healthDeleteDone', args: { removed, skipped } });
  } catch {
    toast(language === 'zh' ? '删除停在这里。已经删掉的可以在操作记录里恢复。' : 'Removal stopped here. What was removed can be restored from activity.');
    await refresh();
  } finally {
    operationActive = false;
    if (button) button.disabled = false;
  }
}
async function removeCheckedBookmark(bookmark, button) {
  if (operationActive || controller) return;
  const fromSearch = librarySearchRemoval(bookmark);
  const rows = [
    { label: t('titleLabel'), labelKey: 'titleLabel', value: bookmark.title || '' },
    { label: t('from'), labelKey: 'from', value: bookmark.path || '' }
  ];
  const openedProtectFacts = protectedDeleteFacts();
  const removeBody = [t(fromSearch ? 'healthSearchRemove' : 'healthRemoveBody'), protectedDeleteBlockCopy(openedProtectFacts, hasRule(bookmark, 'protect'))].join('\n\n');
  if (!(await confirmAction({
    title: t('healthRemoveTitle'),
    titleKey: 'healthRemoveTitle',
    body: removeBody,
    bodyKey: fromSearch ? 'healthSearchRemove' : 'healthRemoveBody',
    bodyRest: hasRule(bookmark, 'protect') ? 'protected-delete-blocked' : 'protected-delete-scope',
    protectedFacts: openedProtectFacts,
    rows,
  }))) return toast(t('canceled'));
  if (operationActive) return;
  button.disabled = true;
  operationActive = true;
  let removed = false;
  try {
    await lockMutation(async () => {
      const live = flattenBookmarks(await chrome.bookmarks.getTree());
      const current = live.bookmarks.find(item => item.id === bookmark.id);
      if (!current || current.managed || current.url !== bookmark.url || current.title !== bookmark.title || current.parentId !== bookmark.parentId) throw new Error('changed');
      if (hasRule(current, 'protect')) throw new Error('protected');
      const carried = removalCarry(bookmark);
      const entry = { id: crypto.randomUUID(), action: 'remove', bookmarkId: bookmark.id, title: bookmark.title, url: bookmark.url, fromId: current.parentId, fromIndex: current.index, fromPath: bookmark.path, at: Date.now(), undone: false, state: 'pending', ...carried };
      const stored = await chrome.storage.local.get({ history: [] });
      history = [entry, ...stored.history].slice(0, 500);
      await chrome.storage.local.set({ history });
      const [fresh] = await chrome.bookmarks.get(bookmark.id);
      if (!fresh || fresh.unmodifiable || fresh.url !== bookmark.url || (fresh.title || fresh.url) !== bookmark.title || fresh.parentId !== current.parentId) throw new Error('changed after journal');
      await chrome.bookmarks.remove(bookmark.id);
      removed = true;
      dropRemovedLocal(bookmark.id);
      history = history.map(item => item.id === entry.id ? { ...item, state: 'applied' } : item);
      const nextStore = { history, checks };
      if (carried.removedMeta) nextStore.metadata = metadata;
      await chrome.storage.local.set(nextStore);
      recentActivityId = entry.id;
      const importLine = importActionLine('remove', bookmark.id);
      const searchQuery = fromSearch ? ($('#search-input')?.value.trim() || '') : '';
      toast([t(fromSearch ? 'healthSearchRemoved' : 'healthRemoved'), searchQuery ? searchRemovalLine(searchQuery) : '', importLine].filter(Boolean).join(' '), {
        ...(fromSearch ? { key: 'healthSearchRemoved', args: { importId: bookmark.id } } : {}),
        action: { labelKey: 'restore', run: () => { showView('activity'); queueMicrotask(() => { const button = document.querySelector('#activity-list .bookmark-row button:not([disabled])'); button?.focus(); }); } }
      });
      const node = $('#check-progress');
      if (node && !controller && !node.dataset.healthDelete) {
        node.dataset.healthHold = '1';
        node.dataset.removalProgress = JSON.stringify({
          scopeId: $('#scope-select')?.value || 'all',
          scopePath: libraryScopePath(),
        });
      } else if (node && !controller) node.dataset.healthHold = '1';
      await refresh();
      folderIndex = buildFolderIndex(allBookmarks, allFolders);
      if (view === 'organize' || view === 'inbox') render();
      if (node && !controller) {
        node.dataset.healthHold = '1';
        const searchQuery = fromSearch ? ($('#search-input')?.value.trim() || '') : '';
        node.dataset.searchRecount = searchQuery ? '1' : '';
        node.textContent = removedBookmarkProgress(searchQuery);
      }
      if (fromSearch) showView('library');
      await noteIndexAfterChange('remove', removed ? 1 : 0, fromSearch ? '#library-list' : '#health-list');
    });
  } catch (error) {
    const blocked = error?.message === 'protected';
    const changed = !removed && !blocked;
    if (blocked) {
      const node = $('#check-progress');
      if (node && !controller) {
        node.dataset.healthHold = '1';
        node.dataset.protectedDelete = '1';
        node.textContent = protectedDeleteBlockCopy();
      }
      toast(protectedDeleteBlockCopy(), { key: 'protectedDeleteBlock' });
    } else {
      toast(removed
        ? (language === 'zh' ? '书签已删除，但记录可能没写上。请看操作记录。' : 'Removed, but the activity log may not have saved. Check activity.')
        : (language === 'zh' ? '这条已经删掉或移走了，这里没有再删。其余结果留着。' : 'This one was deleted or moved, so nothing was removed from here. The other results stay.'));
      if (changed) {
        const node = $('#check-progress');
        if (node && !controller) {
          node.dataset.healthHold = '1';
          delete node.dataset.protectedDelete;
          node.textContent = language === 'zh'
            ? '这条已经删掉或移走了，这里没有再删。其余结果留着。没有再打开别的地址。'
            : 'This one was deleted or moved, so nothing was removed from here. The other results stay. No other address was opened.';
        }
      }
    }
    button.disabled = false;
    await refresh();
    if (fromSearch) showView('library');
  } finally { operationActive = false; }
}
function singleAnalysisWorkingCopy(scopeId) {
  const scope = analysisScopeTitle(scopeId);
  return language === 'zh'
    ? `正在分析开始时的「${scope}」。这句不是现在下拉框里的范围。结果还没回来，也还没保存。`
    : `Analyzing “${scope}”, the folder when it started. This is not whatever the folder menu shows now. The reply is not back, and nothing is saved yet.`;
}
function paintSingleAnalysisWorking() {
  if (!aiSingleActive || !singleAnalysisRun) return;
  const status = $('#ai-status');
  if (!status || status.dataset.providerStatus) return;
  status.textContent = singleAnalysisWorkingCopy(singleAnalysisRun.scopeId);
}
async function runAi() {
  if (analysisController || semanticActive || aiSingleActive) return;
  if (bookmarkAccessRequired()) return;
  setAnalysisBusy(true);
  let singleAccepted = false;
  const releaseSingleBusy = () => { if (!singleAccepted) setAnalysisBusy(false); };
  const latest = await chrome.storage.local.get({protectionRules:{}}); protectionRules = latest.protectionRules;
  const live = flattenBookmarks(await chrome.bookmarks.getTree()); folderMap = new Map(live.folders.map(item=>[item.id,item]));
  const scopeIds = new Set(scopedBookmarks.map(item=>item.id));
  const eligible = live.bookmarks.filter(item => !hasRule(item,'noCloud'));
  const inScope = eligible.filter(item => scopeIds.has(item.id));
  const recentFirst = recentBookmarks(inScope);
  const selected = aiTargetId ? eligible.filter(item => item.id === aiTargetId) : recentFirst.slice(0, 20);
  if (!selected.length) {
    releaseSingleBusy();
    const heldBack = aiTargetId
      ? live.bookmarks.filter(item => item.id === aiTargetId && hasRule(item, 'noCloud')).length
      : scopedBookmarks.filter(item => hasRule(item, 'noCloud')).length;
    if (heldBack) {
      const started = libraryScopePath() || libraryScopeName();
      return toast(language === 'zh'
        ? `这 ${heldBack} 条设了不发送给 AI，所以这次不发送。这句属于开始时的「${started}」。书签没有改动。`
        : `${heldBack === 1 ? 'This bookmark is' : `These ${heldBack} bookmarks are`} set not to be sent to AI, so nothing is sent. This line belongs to “${started}”, the folder when it started. Bookmarks were not changed.`);
    }
    return toast(t('aiNone'));
  }
  const baseUrl = $('#ai-endpoint').value.trim(), model = $('#ai-model').value.trim(), apiKey = $('#ai-key').value;
  const folderChoices = live.folders.filter(item => !item.managed && !hasRule(item,'noCloud') && !hasRule(item,'protect')).slice(0,1000).map(item => ({id:item.id,path:item.path}));
  if (!baseUrl || !model || !apiKey) { releaseSingleBusy(); return sayAnalysisNeedsSetup(); }
  try { validateProvider({baseUrl,model,apiKey}); } catch {
    providerStatus(baseUrl.startsWith('http://') || baseUrl.startsWith('https://') ? 'unusable' : 'address', baseUrl.startsWith('http://') || baseUrl.startsWith('https://')
      ? (language === 'zh' ? '这个地址或模型没法用。这次没有分析，也没有发送。书签没有改动。改好后再试。' : 'That address or model cannot be used. Nothing was analyzed and nothing was sent. Bookmarks were not changed. Fix it, then try again.')
      : t('aiAddressInvalid'));
    releaseSingleBusy();
    return;
  }
  const scopeCount = aiTargetId ? selected.length : inScope.length;
  const heldBack = aiTargetId ? 0 : scopedBookmarks.filter(item => hasRule(item, 'noCloud')).length;
  const orderNote = aiTargetId ? '' : (language === 'zh' ? '按最近添加，和书签库默认排序一样。' : 'Ordered by most recently added, the same order as the library.');
  const heldNote = heldBack
    ? (language === 'zh'
      ? `另外 ${heldBack} 条设了不发送给 AI，不在这 ${scopeCount} 条里，这次也不发送。`
      : `${heldBack} more ${heldBack === 1 ? 'is' : 'are'} set not to be sent to AI, so ${heldBack === 1 ? 'it is' : 'they are'} not in these ${scopeCount} and ${heldBack === 1 ? 'is' : 'are'} not sent.`)
    : '';
  const inboxOverlap = analysisInboxOverlap(selected);
  const inboxNote = inboxOverlap ? analysisInboxNote(inboxOverlap, 'single') : '';
  const limitNote = !aiTargetId && scopeCount > selected.length
    ? (language === 'zh'
      ? `可发送的有 ${scopeCount} 条。${orderNote}这次只发送这 ${selected.length} 条。其余 ${scopeCount - selected.length} 条这次不发送，也不会保存结果。${heldNote}${inboxNote ? ` ${inboxNote}` : ''}`
      : `${scopeCount} can be sent. ${orderNote} Only these ${selected.length} are sent. The other ${scopeCount - selected.length} stay unsent and unsaved. ${heldNote}${inboxNote ? ` ${inboxNote}` : ''}`)
    : [aiTargetId ? '' : orderNote, heldNote, inboxNote].filter(Boolean).join(' ');
  const pageContent = $('#analysis-page-content')?.checked === true;
  const pageLine = pageContent
    ? (language === 'zh' ? '将访问这些书签的网站，并把标题、描述和最多 6000 字正文发给服务。' : 'These bookmark sites will be opened, and the title, description and up to 6000 characters of page text will be sent.')
    : (language === 'zh' ? '不发送网页正文。' : 'Page content is not sent.');
  const confirmLead = aiTargetId
    ? (language === 'zh' ? `发送当前范围里这 1 条书签和可选目录名称？${pageLine}` : `Send 1 bookmark in this scope, plus the available folder names? ${pageLine}`)
    : (selected.length < 20
      ? (language === 'zh'
        ? `发送当前范围里这 ${selected.length} 条书签和可选目录名称？${pageLine}`
        : `Send ${englishCount(selected.length, 'bookmark')} in this scope, plus the available folder names? ${pageLine}`)
      : t('aiConfirm'));
  const sentCount = language === 'zh' ? `${selected.length} ${t('scopeResults')}` : englishCount(selected.length, 'bookmark');
  const openedScope = analysisScopeNow();
  if (!(await confirmLive('analysis-one', { lead: confirmLead, baseUrl, sentCount, limitNote, rows: selected.map(item => `• ${item.title} — ${item.url}`), folders: folderChoices.length, folderPaths: folderChoices.map(folder => folder.path), recount: true, pageContent, scopeId: openedScope.scopeId, scope: openedScope.scope }))) { releaseSingleBusy(); return; }
  const providerUrl = new URL(baseUrl);
  const origin = `${providerUrl.protocol}//${providerUrl.hostname}/*`;
  try {
    const already = await chrome.permissions.contains({origins:[origin]});
    if (!already && !(await chrome.permissions.request({origins:[origin]}))) { releaseSingleBusy(); rememberAnalysisDenied(analysisDeniedFacts('one')); return; }
  } catch { releaseSingleBusy(); return toast(t('aiOriginDenied')); }
  if (analysisController || semanticActive || aiSingleActive) { releaseSingleBusy(); return; }
  singleAccepted = true;
  aiSingleActive = true;
  const singleScopeId = $('#scope-select')?.value || 'all';
  const singleLanguage = language;
  singleAnalysisRun = { scopeId: singleScopeId, language: singleLanguage };
  const singleLeft = () => ($('#scope-select')?.value || 'all') !== singleScopeId || language !== singleLanguage;
  const button = $('#run-ai'); button.disabled = true; providerStatus('', ''); paintSingleAnalysisWorking();
  try {
    if (pageContent) {
      const hostAlready = await chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] });
      if (!hostAlready && !(await chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] }))) { releaseSingleBusy(); rememberAnalysisDenied(analysisDeniedFacts('one')); return; }
    }
    await verifyLiveBookmarks(selected,{noCheck:pageContent,noCloud:true});
    const evidence = new Map();
    const inputs = [];
    for (const bookmark of selected) {
      const item = { id: bookmark.id, title: bookmark.title, url: bookmark.url, folder: bookmark.path };
      if (pageContent) {
        const fetched = await fetchPageEvidence(bookmark);
        evidence.set(bookmark.id, fetched);
        if (fetched.status === 'ok') item.evidence = { title: fetched.title, description: fetched.description, text: fetched.text };
      }
      inputs.push(item);
    }
    const latestRules = (await chrome.storage.local.get({protectionRules:{}})).protectionRules;
    const safeFolders = folderChoices.filter(folder=>{ const current=folderMap.get(folder.id); return current && !effectiveRules(current,folderMap,latestRules).noCloud && !effectiveRules(current,folderMap,latestRules).protect; });
    const results = await analyzeBookmarks({baseUrl,model,apiKey,language:singleLanguage,bookmarks:inputs,folders:safeFolders});
    if (singleLeft()) throw Object.assign(new Error('AI 请求已取消'), { code: 'cancelled' });
    const statusNow = $('#ai-status');
    if (statusNow?.dataset.analysisScope) delete statusNow.dataset.analysisScope;
    const usable = results.filter(item => item.summary.trim() || item.tags.length || item.suggestedFolderId);
    let savedCount = 0;
    let keptWrittenSummary = false;
    let keptWrittenTags = false;
    await withMetadataLock(async()=>{
    const current = flattenBookmarks(await chrome.bookmarks.getTree()); const currentMap = new Map(current.bookmarks.map(item=>[item.id,item])); const currentFolders = new Map(current.folders.map(item=>[item.id,item]));
    const currentRules = (await chrome.storage.local.get({protectionRules:{}})).protectionRules;
    const saved = await chrome.storage.local.get({metadata:{}}); const updated = {...saved.metadata};
    keptWrittenSummary = usable.some(item => updated[item.id]?.summaryEdited === true);
    keptWrittenTags = usable.some(item => updated[item.id]?.tagsEdited === true);
    for (const item of usable) { const before=selected.find(bookmark=>bookmark.id===item.id), now=currentMap.get(item.id); if (before && now && now.url===before.url && now.title===before.title && now.path===before.path && !effectiveRules(now,currentFolders,currentRules).noCloud) { const page = evidence.get(item.id); const derived = page ? deriveSummaryEvidence(page) : { basis: 'title-url', evidenceQuote: '' }; updated[item.id] = mergeAnalysisResult(updated[item.id], {summary:item.summary,tags:item.tags,suggestedFolderId:item.suggestedFolderId,basis:derived.basis,evidenceQuote:derived.evidenceQuote,evidenceStatus:page?.status || 'not-requested',evidenceAt:Date.now(),updatedAt:Date.now()}); savedCount++; } }
    const writing = chrome.storage.local.set({metadata:updated}).then(() => { metadata = updated; });
    metadataWrite = metadataWrite.then(() => writing, () => writing);
    await writing;
    });
    if (singleLeft()) throw Object.assign(new Error('AI 请求已取消'), { code: 'cancelled' });
    aiTargetId = null; paintRunAiLabel();
    const emptyCount = results.length - usable.length;
    const changedCount = usable.length - savedCount;
    const keptFacts = { keptSummary: keptWrittenSummary, keptTags: keptWrittenTags, saved: savedCount, empty: emptyCount, changed: changedCount, total: results.length };
    const status = $('#ai-status');
    if (status) {
      const held = rememberAnalysisScope(status) || analysisScopeNow();
      status.dataset.singleDone = JSON.stringify({ ...keptFacts, ...held });
      delete status.dataset.providerStatus;
      status.textContent = singleAnalysisDoneCopy({ ...keptFacts, ...held });
      const line = $('#analysis-progress');
      if (line) {
        const total = Math.max(1, results.length);
        const count = language === 'zh' ? `${total} 条` : englishCount(total, 'bookmark');
        const name = held.scope || analysisScopeTitle(held.scopeId);
        line.textContent = language === 'zh'
          ? `已完成 1 · 还没分析 0 · 没完成 0 · 这次分析的是「${name}」里的 ${count}。书签没有改动。`
          : `Done 1 · Not started 0 · Not finished 0 · This run is the ${count} from “${name}”. No bookmarks were changed.`;
      }
    }
    render();
    aiSingleActive = false;
  } catch (error) {
    if (singleLeft() && error?.code !== 'missing-folder') error = Object.assign(new Error('AI 请求已取消'), { code: 'cancelled' });
    const failCode = error?.code === 'missing-folder' ? 'missing-folder' : classifyAnalysisError(error);
    const status = $('#ai-status');
    if (status) {
      status.dataset.failCode = failCode;
      status.dataset.analysisScope = JSON.stringify({ scopeId: singleScopeId, scope: analysisScopeTitle(singleScopeId) });
      delete status.dataset.singleDone;
    }
    const held = { scopeId: singleScopeId, scope: analysisScopeTitle(singleScopeId) };
    if (status) status.dataset.analysisScope = JSON.stringify(held);
    providerStatus('analysis', failCode === 'missing-folder'
      ? [t('aiFailFolder'), language === 'zh'
        ? `这次结果属于开始时的「${held.scope}」，不是现在下拉框里的范围。`
        : `This result belongs to “${held.scope}”, the folder when it started, not whatever the folder menu shows now.`].join(' ')
      : singleAnalysisFailure(error, held));
  }
  finally { button.disabled = false; aiSingleActive = false; singleAnalysisRun = null; setAnalysisBusy(false); }
}
$('#library-semantic').addEventListener('click',()=>{
  const query=$('#search-input').value.trim();
  const semanticQuery = $('#semantic-query');
  if (query && semanticQuery) {
    semanticQuery.value=query;
    semanticQuery.dataset.carried='1';
  }
  showView('settings');
  const advanced = $('#advanced-settings');
  if (advanced) advanced.open = true;
  if (!hasBookmarkPermission) {
    showSemanticStatus(t('permissionBlockedLibrary'));
    return;
  }
  const baseUrl = $('#ai-endpoint').value.trim();
  const model = $('#embedding-model').value.trim();
  const apiKey = $('#ai-key').value;
  const ready = Boolean(baseUrl && model && apiKey);
  const gap = semanticSetupGap(baseUrl, model, apiKey);
  const status = $('#semantic-status');
  if (status && query) {
    delete status.dataset.live;
    delete status.dataset.hold;
    delete status.dataset.detail;
  }
  const carriedLine = query
    ? (language === 'zh'
      ? '搜索词已从书签搜索带到这里，这次还没有发送。按意思找和上面的书签搜索不是同一件事。'
      : 'The search text was carried over from bookmark search and has not been sent this time. Search by meaning is not the same as the bookmark search above.')
    : '';
  if (!ready) showSemanticStatus(carriedLine ? `${gap} ${carriedLine}` : gap);
  else rememberSemanticStatus().catch(()=>{});
  (ready ? $('#semantic-query') : (baseUrl ? $('#embedding-model') : $('#ai-endpoint'))).focus();
});
$('#start-analysis').addEventListener('click',()=>runBatchAnalysis('start').catch(()=>toast(t('aiError'))));
$('#resume-analysis').addEventListener('click',()=>runBatchAnalysis('resume').catch(()=>toast(t('aiError'))));
$('#retry-analysis').addEventListener('click',()=>runBatchAnalysis('retry').catch(()=>toast(t('aiError'))));
$('#pause-analysis').addEventListener('click',()=>analysisController?.abort());
$('#build-index').addEventListener('click',()=>semanticAction(true).catch(()=>toast(t('aiError'))));
$('#pause-index').addEventListener('click',()=>semanticController?.abort());
$('#semantic-search').addEventListener('click',()=>semanticAction(false).catch(()=>toast(t('aiError'))));
$('#semantic-query')?.addEventListener('input', () => { delete $('#semantic-query').dataset.carried; });
for (const id of ['#ai-endpoint', '#embedding-model', '#ai-key']) {
  $(id)?.addEventListener('change', () => {
    const node = $('#semantic-status');
    const changed = id === '#embedding-model' || id === '#ai-endpoint';
    if (node && changed && node.dataset.detail) node.dataset.keptIndex = node.dataset.detail;
    if (node) delete node.dataset.hold;
    if (id === '#embedding-model' || id === '#ai-endpoint') $('#semantic-results')?.replaceChildren();
    const refreshStatus = () => {
      if (semanticActive) return;
      const node = $('#semantic-status');
      if (node && (id === '#ai-endpoint' || id === '#embedding-model')) {
        node.dataset.providerChanged = '1';
        node.dataset.providerKind = id === '#embedding-model' ? 'model' : 'address';
        delete node.dataset.detail;
      }
      rememberSemanticStatus({ modelChanged: id === '#embedding-model', addressChanged: id === '#ai-endpoint' }).catch(()=>{});
    };
    if (semanticActive) setTimeout(refreshStatus, 0);
    else refreshStatus();
  });
}
$('#test-provider').addEventListener('click',async()=>{
  const baseUrl=$('#ai-endpoint').value.trim(), model=$('#ai-model').value.trim(), apiKey=$('#ai-key').value;
  if (!baseUrl || !model || !apiKey) {
    const gap = providerFieldGap(baseUrl, model, apiKey);
    const message = `${gap} ${t('testNeedsSetup')}`.trim();
    providerStatus('test-setup', message);
    return toast(message);
  }
  try { validateProvider({baseUrl,model,apiKey}); } catch { providerStatus('address', t('aiAddressInvalid')); return toast(t('aiAddressInvalid')); }
  const openedScope = analysisScopeNow();
  if (!(await confirmLive('provider-test', openedScope))) return;
  try {
    if (!(await authorizeProvider(baseUrl))) return toast(t('aiOriginDenied'));
    await analyzeBookmarks({baseUrl,model,apiKey,language,bookmarks:[{id:'test',title:'Example',url:'https://example.com/',folder:'Example'}],folders:[{id:'folder',path:'Example'}]});
    providerStatus('', '');
    toast(language === 'zh' ? '测试请求成功。' : 'Test request succeeded.');
  }
  catch (error) {
    const denied = /permission|not granted|未获得/i.test(String(error?.message || ''));
    if (denied) return toast(t('aiOriginDenied'));
    const code = classifyProviderError(error);
    const held = openedScope;
    const status = $('#ai-status');
    if (status) status.dataset.analysisScope = JSON.stringify(held);
    const line = currentTestFailure(code, { ...held, scope: analysisScopeTitle(held.scopeId) });
    providerStatus(`test:${code}`, line);
    toast(line);
  }
});
$('#clear-index').addEventListener('click',async()=>{
  if (semanticActive) return toast(language === 'zh' ? '请等待索引任务结束。' : 'Wait for indexing to finish.');
  const baseUrl=$('#ai-endpoint').value.trim(), model=$('#embedding-model').value.trim();
  try { validateProvider({baseUrl,model}); } catch {
    return toast(language === 'zh'
      ? '这个地址或模型没法用，所以没有删除索引。书签没有改动。'
      : 'That address or model cannot be used, so the index was not deleted. Bookmarks were not changed.');
  }
  const indexConfirm = language === 'zh'
    ? '只删除当前填的这一份地址和模型的本地索引？别的地址或模型已经建立的索引还在。笔记、摘要、标签、检查结果、操作记录、保护规则、配置、授权起点和语言都不会清掉。书签也不会改。'
    : 'Delete only the local index for the address and model filled in now? An index already built for another address or model stays. Notes, summaries, tags, check results, activity, protection rules, profiles, the access baseline and language stay. Bookmarks are not changed.';
  if (!(await confirmLive('index-clear', {}))) return;
  let store;
  localIndexClear = true;
  const node = $('#semantic-status');
  if (node) node.dataset.localIndex = '1';
  try {
    store=await createIndexedDBSemanticStore();
    await deleteSemanticIndex({store,baseUrl,model,confirmed:true,withLock:withSemanticIndexLock});
    $('#semantic-results').replaceChildren();
    showSemanticStatus(language === 'zh'
      ? '只删了当前这一份地址和模型的本地索引。别的地址或模型的索引还在。笔记、记录、保护规则、配置、授权起点和语言都还在。按意思找要为这一份重新建立后才能再用。书签没有改动。'
      : 'Only the local index for this address and model is deleted. An index for another address or model stays. Notes, activity, protection rules, profiles, the access baseline and language are still here. Search by meaning needs a new index for this one. Bookmarks were not changed.',
      { kind: 'index-deleted' });
    chrome.storage.local.set({ semanticRevision: Date.now() }).catch(()=>{});
  }
  catch { toast(language === 'zh' ? '索引没有删掉。当前这个模型的本地索引还在，笔记和记录也还在。书签没有改动。' : 'The index was not deleted. This model’s local index is still there, and so are notes and activity. Bookmarks were not changed.'); }
  finally { localIndexClear = false; store?.close(); }
});
function rememberOpenedClearSettings(dialog = document.querySelector('#action-confirm')) {
  const node = dialog?.querySelector?.('[data-clear-counts]');
  if (!node) return null;
  let counts = null;
  try { counts = JSON.parse(node.dataset.clearCounts || 'null'); } catch { counts = null; }
  if (!counts || counts.kind) return null;
  if (!counts.openedSettings) {
    counts.openedSettings = {
      language: language === 'zh' ? 'zh' : 'en',
      sort: librarySortValue(),
      recent: $('#new-only')?.checked === true,
      pageContent: $('#analysis-page-content')?.checked === true,
      engines: selectedSearchEngineIds(),
      profiles: Array.isArray(profiles) ? profiles.length : 0,
    };
    node.dataset.clearCounts = JSON.stringify(counts);
  }
  return counts.openedSettings;
}
function openedClearSettings() {
  return rememberOpenedClearSettings();
}
function clearSettingsFacts(opened) {
  const recorded = opened?.language === 'en' || opened?.language === 'zh' ? opened.language : (language === 'zh' ? 'zh' : 'en');
  return {
    language: recorded,
    sort: opened?.sort || librarySortValue(),
    recent: opened ? opened.recent === true : $('#new-only')?.checked === true,
    pageContent: opened ? opened.pageContent === true : $('#analysis-page-content')?.checked === true,
    engines: opened?.engines || selectedSearchEngineIds(),
    profiles: Number.isInteger(opened?.profiles) ? opened.profiles : (Array.isArray(profiles) ? profiles.length : 0),
  };
}
function clearKeptSettingsLine(opened = null) {
  const facts = clearSettingsFacts(opened);
  const sort = facts.sort;
  const sortName = sort === 'title' ? t('librarySortTitle') : sort === 'folder' ? t('librarySortFolder') : t('librarySortRecent');
  const recent = facts.recent;
  const pageContent = facts.pageContent;
  const engines = facts.engines;
  const engineName = engines.length
    ? engines.map(id => ({ google: 'Google', bing: 'Bing', ddg: 'DuckDuckGo', baidu: 'Baidu' }[id])).join(', ')
    : (language === 'zh' ? '没有搜索引擎' : 'no search engines');
  const recorded = facts.language === 'zh' ? 'zh' : 'en';
  const languageName = language === 'zh' ? (recorded === 'zh' ? '中文' : '英文') : (recorded === 'zh' ? 'Chinese' : 'English');
  const recentName = language === 'zh'
    ? (recent ? '授权后新添加开着' : '授权后新添加关着')
    : (recent ? 'added since access is on' : 'added since access is off');
  const pageName = language === 'zh'
    ? (pageContent ? '抓取网页正文开着' : '抓取网页正文关着')
    : (pageContent ? 'fetch page content is on' : 'fetch page content is off');
  const profileCount = facts.profiles;
  return language === 'zh'
    ? `留下的设置仍是：语言${languageName}，排序${sortName}，${recentName}，${pageName}，搜索引擎 ${engineName}。已保存的服务配置 ${profileCount} 个，不含密钥。`
    : `Settings that stay: language ${languageName}, sort ${sortName}, ${recentName}, ${pageName}, search engines ${engineName}. Saved provider profiles: ${profileCount === 1 ? '1 profile' : profileCount + ' profiles'}, never the key.`;
}
function clearDataKeptLine() {
  const settings = clearKeptSettingsLine(openedClearSettings());
  return language === 'zh'
    ? `不会清掉：Chrome 书签、保护规则、已保存的服务配置（不含密钥）、授权起点。${settings}密钥本来就不会被保存。`
    : `Leaves Chrome bookmarks, protection rules, saved provider profiles (never the key) and the access baseline. ${settings} The key is never stored.`;
}
function showClearKeptStatus() {
  const node = $('#clear-kept-status');
  if (!node) return;
  node.hidden = false;
  node.dataset.kept = '1';
  node.textContent = clearKeptSettingsLine();
}
function rewriteClearKeptStatus() {
  const node = $('#clear-kept-status');
  if (!node || node.dataset.kept !== '1') return;
  node.textContent = clearKeptSettingsLine();
}
function clearDataBody(counts) {
  return `${clearDataCountLine(counts)}\n${clearDataKeptLine()}`;
}
function omittedRecountLine(omitted = {}) {
  const notes = Number(omitted.notes) || 0;
  const checks = Number(omitted.checks) || 0;
  const activity = Number(omitted.activity) || 0;
  const analysis = Number(omitted.analysis) || 0;
  const emptyFolders = Number(omitted.emptyFolders) || 0;
  const views = Number(omitted.views) || 0;
  const presets = Number(omitted.presets) || 0;
  const rules = Number(omitted.rules) || 0;
  const profiles = Number(omitted.profiles) || 0;
  const total = notes + checks + activity + analysis + emptyFolders + views + presets + rules + profiles;
  if (!total) return '';
  return language === 'zh'
    ? `重数时跳过读不全的：笔记 ${notes} 条，检查结果 ${checks} 条，操作记录 ${activity} 条，AI 任务 ${analysis} 个，已记下的空目录 ${emptyFolders} 条，待处理视图 ${views} 个，自定义本地预设 ${presets} 个，目录规则 ${rules} 条，已保存配置 ${profiles} 个。这些没有算进上面的条数。书签没有改动。`
    : `Recount skips entries that could not be read: ${notes} notes, ${checks} checks, ${activity} activity records, ${analysis} analysis jobs, ${emptyFolders} dismissed empty-folder rows, ${views} review views, ${presets} local presets, ${rules} folder rules and ${profiles} saved profiles. Those are not in the counts above. Bookmarks were not changed.`;
}
function clearDataCountLine(counts) {
  const zh = language === 'zh';
  const one = (count, singular, plural) => count === 1 ? `1 ${singular}` : `${count} ${plural}`;
  const base = zh
    ? `这次会清掉：笔记 ${counts.notes} 条，摘要 ${counts.summaries} 条，标签 ${counts.tags} 条，检查结果 ${counts.checks} 条，操作记录 ${counts.activity} 条，AI 任务 ${counts.analysis} 个，按意思找的向量 ${counts.index} 条，已记下的空目录 ${counts.emptyFolders} 条，待处理视图 ${counts.views} 个，自定义本地预设 ${counts.presets} 个。`
    : `This removes ${one(counts.notes, 'note', 'notes')}, ${one(counts.summaries, 'summary', 'summaries')}, ${one(counts.tags, 'tag set', 'tag sets')}, ${one(counts.checks, 'check result', 'check results')}, ${one(counts.activity, 'activity row', 'activity rows')}, ${one(counts.analysis, 'analysis job', 'analysis jobs')}, ${one(counts.index, 'search-by-meaning vector', 'search-by-meaning vectors')}, ${one(counts.emptyFolders, 'dismissed empty-folder row', 'dismissed empty-folder rows')}, ${one(counts.views, 'saved review view', 'saved review views')} and ${one(counts.presets, 'custom local preset', 'custom local presets')}.`;
  const extra = omittedRecountLine(counts.omitted);
  return extra ? `${base} ${extra}` : base;
}
async function readClearDataCounts() {
  const data = await chrome.storage.local.get(['metadata', 'checks', 'history', 'analysisJob', 'emptyFolderActions', REVIEW_TEMPLATE_KEY, LOCAL_PRESET_KEY]);
  let indexRows = 0;
  let store;
  try {
    store = await createIndexedDBSemanticStore();
    const count = await store.countAll();
    indexRows = Number.isInteger(count) && count > 0 ? count : 0;
  } catch { indexRows = 0; }
  finally { store?.close(); }
  return clearDataCounts(data, indexRows);
}
function sectionClearBody(kind, counts) {
  const zh = language === 'zh';
  if (kind === 'notes') {
    const extra = omittedRecountLine(counts.omitted);
    const base = zh
      ? `这次只清笔记 ${counts.notes} 条、摘要 ${counts.summaries} 条、标签 ${counts.tags} 条。目录规则 ${counts.rules} 条和已保存的配置 ${counts.profiles} 个都还在。检查结果、操作记录、索引、语言、排序、授权后新添加、抓取网页正文和搜索引擎也不动。书签不改。密钥本来就不会被保存。`
      : `This removes ${counts.notes === 1 ? '1 note' : counts.notes + ' notes'}, ${counts.summaries === 1 ? '1 summary' : counts.summaries + ' summaries'} and ${counts.tags === 1 ? '1 tag set' : counts.tags + ' tag sets'}. ${counts.rules === 1 ? '1 folder rule stays' : counts.rules + ' folder rules stay'} and ${counts.profiles === 1 ? '1 saved profile stays' : counts.profiles + ' saved profiles stay'}. Check results, activity, the index, language, sort, added since access, fetch page content and search engines stay too. Bookmarks are not changed. The key is never stored.`;
    return extra ? `${base} ${extra}` : base;
  }
  if (kind === 'rules') {
    const extra = omittedRecountLine(counts.omitted);
    const base = zh
      ? `这次只清目录规则 ${counts.rules} 条。笔记 ${counts.notes} 条、摘要 ${counts.summaries} 条、标签 ${counts.tags} 条和已保存的配置 ${counts.profiles} 个都还在。检查结果、操作记录、索引和显示设置也不动。书签不改。`
      : `This removes ${counts.rules === 1 ? '1 folder rule' : counts.rules + ' folder rules'}. ${counts.notes === 1 ? '1 note stays' : counts.notes + ' notes stay'}, ${counts.summaries === 1 ? '1 summary stays' : counts.summaries + ' summaries stay'}, ${counts.tags === 1 ? '1 tag set stays' : counts.tags + ' tag sets stay'} and ${counts.profiles === 1 ? '1 saved profile stays' : counts.profiles + ' saved profiles stay'}. Check results, activity, the index and view settings stay too. Bookmarks are not changed.`;
    return extra ? `${base} ${extra}` : base;
  }
  const extra = omittedRecountLine(counts.omitted);
  const base = zh
    ? `这次只清已保存的配置 ${counts.profiles} 个。地址和模型还留在输入框里。密钥本来就不会被保存。笔记 ${counts.notes} 条、摘要 ${counts.summaries} 条、标签 ${counts.tags} 条和目录规则 ${counts.rules} 条都还在。书签和以前的目录建议不改。`
    : `This removes ${counts.profiles === 1 ? '1 saved profile' : counts.profiles + ' saved profiles'}. The address and model stay in the fields. The key is never stored. ${counts.notes === 1 ? '1 note stays' : counts.notes + ' notes stay'}, ${counts.summaries === 1 ? '1 summary stays' : counts.summaries + ' summaries stay'}, ${counts.tags === 1 ? '1 tag set stays' : counts.tags + ' tag sets stay'} and ${counts.rules === 1 ? '1 folder rule stays' : counts.rules + ' folder rules stay'}. Bookmarks and earlier folder suggestions are not changed.`;
  return extra ? `${base} ${extra}` : base;
}
async function readSectionClearCounts() {
  const data = await chrome.storage.local.get(['metadata', 'protectionRules', 'profiles']);
  return sectionClearCounts(data);
}
function sectionClearBusy() {
  return toast(language === 'zh'
    ? '这一页还在处理，所以没有清除。笔记、目录规则和配置都还在。'
    : 'This page is still working, so nothing was cleared. Notes, folder rules and profiles are still here.');
}
async function clearNotesSection() {
  const counts = await readSectionClearCounts();
  if (!(await confirmAction({ title: t('clearNotesTitle'), titleKey: 'clearNotesTitle', body: sectionClearBody('notes', counts), clearCounts: { kind: 'notes', ...counts } }))) return;
  if (operationActive || analysisController || semanticActive || aiSingleActive || controller) return sectionClearBusy();
  const latest = await chrome.storage.local.get({ metadata: {} });
  const metadataNext = metadataWithoutNotes(latest.metadata);
  await chrome.storage.local.set({ metadata: metadataNext });
  metadata = metadataNext;
  render();
  const node = toast(sectionClearDone('notes', counts));
  if (node) node.dataset.sectionClear = JSON.stringify({ kind: 'notes', rules: counts.rules, profiles: counts.profiles, notes: counts.notes });
}
async function clearRulesSection() {
  const counts = await readSectionClearCounts();
  if (!(await confirmAction({ title: t('clearRulesTitle'), titleKey: 'clearRulesTitle', body: sectionClearBody('rules', counts), clearCounts: { kind: 'rules', ...counts } }))) return;
  if (operationActive || analysisController || semanticActive || aiSingleActive || controller) return sectionClearBusy();
  if (!hasBookmarkPermission) {
    showDeniedProtection();
    return toast(welcomeRuleCopy(), { key: 'welcomeRules' });
  }
  await chrome.storage.local.set({ protectionRules: {} });
  protectionRules = {};
  protectionDraft = null;
  showProtectionStatus('all');
  render();
  const node = toast(sectionClearDone('rules', counts));
  if (node) node.dataset.sectionClear = JSON.stringify({ kind: 'rules', rules: counts.rules, profiles: counts.profiles, notes: counts.notes });
}
async function clearProfilesSection() {
  const counts = await readSectionClearCounts();
  if (!(await confirmAction({ title: t('clearProfilesTitle'), titleKey: 'clearProfilesTitle', body: sectionClearBody('profiles', counts), clearCounts: { kind: 'profiles', ...counts } }))) return;
  if (operationActive || analysisController || semanticActive || aiSingleActive || controller) return sectionClearBusy();
  await chrome.storage.local.set({ profiles: [] });
  profiles = [];
  renderProfiles();
  const node = toast(sectionClearDone('profiles', counts));
  if (node) node.dataset.sectionClear = JSON.stringify({ kind: 'profiles', rules: counts.rules, profiles: counts.profiles, notes: counts.notes });
  providerStatus('profile-deleted', node?.textContent || '');
}
$('#clear-notes')?.addEventListener('click', () => { clearNotesSection().catch(error => toast(storageFailureText(error))); });
$('#clear-rules')?.addEventListener('click', () => { clearRulesSection().catch(error => toast(storageFailureText(error))); });
$('#clear-profiles')?.addEventListener('click', () => { clearProfilesSection().catch(error => toast(storageFailureText(error))); });
$('#clear-data').addEventListener('click',async()=>{
  const counts = await readClearDataCounts();
  if (!(await confirmAction({
    title: t('clearDataTitle'),
    titleKey: 'clearDataTitle',
    body: clearDataBody(counts),
    clearCounts: counts,
  }))) return;
  const advanced = $('#advanced-settings');
  if (advanced?.open) advanced.dataset.holdOpen = '1';
  if (operationActive || analysisController || semanticActive || aiSingleActive || controller) {
    return toast(language === 'zh'
      ? '这一页还在处理，所以没有清除。笔记、记录和索引都还在。'
      : 'This page is still working, so nothing was cleared. Notes, activity and the index are still here.');
  }
  if (!navigator.locks?.request) return toast(t('grantError'));
  let failedAfterIndex = false;
  localDataClear = true;
  let clearedThisPage = false;
  try {
    await navigator.locks.request('bookmark-companion-analysis',{ifAvailable:true},async analysisLock=>{
      if (!analysisLock) throw new Error('busy');
      await navigator.locks.request('bookmark-companion:semantic:all',{ifAvailable:true},async indexLock=>{
        if (!indexLock) throw new Error('busy');
        await lockMutation(()=>withMetadataLock(async()=>{
          const store=await createIndexedDBSemanticStore();
          try {
            await clearExtensionData({
              store,
              storage: chrome.storage.local,
              onIndexCleared() { failedAfterIndex = true; },
            });
          } finally { store.close(); }
        }));
      });
    });
    movedNoteId = '';
    movedNoteView = '';
    await refresh();
    const heldOpen = $('#advanced-settings');
    if (heldOpen?.dataset.holdOpen === '1') {
      heldOpen.open = true;
      delete heldOpen.dataset.holdOpen;
    }
    const accessStill = await chrome.permissions.contains({ permissions: ['bookmarks'] });
    const clearedLine = clearedIndexLine(accessStill);
    showSemanticStatus(clearedLine, { kind: 'cleared', accessStill });
    clearedThisPage = true;
    showClearKeptStatus();
    const statusNode = $('#semantic-status');
    if (statusNode) statusNode.dataset.hold = '1';
    toast(clearedLine);
    $('#semantic-results')?.replaceChildren();
  } catch (error) {
    if (error?.message === 'busy') {
      toast(language === 'zh' ? '其他窗口正在处理，请稍后重试。这一次没有清除。' : 'Another window is working. Try again later. Nothing was cleared.');
      return;
    }
    toast(failedAfterIndex
      ? (language === 'zh'
        ? '清除停在半路。按意思找的索引可能已经清掉，笔记和记录可能还在。书签没有改动。刷新后再看一遍。'
        : 'Clearing stopped halfway. The search-by-meaning index may already be gone, while notes and activity may still be here. Bookmarks were not changed. Refresh and look again.')
      : (language === 'zh'
        ? '没有清除。笔记、记录和按意思找的索引都还在。书签没有改动。'
        : 'Nothing was cleared. Notes, activity and the search-by-meaning index are still here. Bookmarks were not changed.'));
  } finally {
    localDataClear = false;
    if (clearedThisPage) rewriteClearStatus();
  }
});
function focusAfterSelection(button) {
  const row = document.querySelector('#organize-list .bookmark-row');
  const box = row?.querySelector('input[type="checkbox"]');
  if (box) box.focus();
  else button?.focus();
}
$('#select-suggestions').addEventListener('click',()=>{ batchSelection = new Set(suggestions().map(item=>item.bookmark.id)); renderOrganize(); focusAfterSelection($('#select-suggestions')); });
$('#select-shown-suggestions').addEventListener('click',()=>{
  for (const box of document.querySelectorAll('#organize-list input[type="checkbox"]')) batchSelection.add(box.closest('[data-bookmark-id]')?.dataset.bookmarkId);
  renderOrganize();
  focusAfterSelection($('#select-shown-suggestions'));
});
$('#invert-suggestions').addEventListener('click',()=>{
  const next = new Set(batchSelection);
  for (const item of suggestions()) {
    if (next.has(item.bookmark.id)) next.delete(item.bookmark.id);
    else next.add(item.bookmark.id);
  }
  batchSelection = next;
  renderOrganize();
  focusAfterSelection($('#invert-suggestions'));
});
$('#clear-suggestions').addEventListener('click',()=>{ batchSelection.clear(); renderOrganize(); focusAfterSelection($('#clear-suggestions')); });
$('#select-inbox').addEventListener('click',()=>selectInboxSuggestions());
$('#apply-inbox').addEventListener('click',()=>applyInboxSuggestions());
$('#skip-shown-suggestions')?.addEventListener('click', event => skipShownSuggestions(event.currentTarget));
$('#apply-suggestions').addEventListener('click',()=>applySelectedSuggestions());
$('#protected-folder').addEventListener('change', () => {
  const select = $('#protected-folder');
  const nextId = select?.value || '';
  protectionDraft = null;
  if (nextId) select.dataset.chosen = nextId;
  const node = $('#protection-status');
  if (node?.dataset.state === 'draft') {
    delete node.dataset.state;
    delete node.dataset.draftPeer;
    delete node.dataset.viewLanguage;
    node.textContent = '';
  }
  renderProtection();
  restoreProtectionStatus();
});
let protectionPaint = false;
for (const rule of RULES) $(`#rule-${rule}`)?.addEventListener('change', () => {
  if (protectionPaint) return;
  rememberProtectionDraft();
  queueMicrotask(() => { if (!protectionPaint) rememberProtectionDraft(); });
  setTimeout(() => { if (!protectionPaint) rememberProtectionDraft(); }, 250);
});



const PROTECTION_STATUS_KEY = 'bookmark-companion-protection-status';
function readProtectionStatusMemory() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PROTECTION_STATUS_KEY) || 'null');
    if (!saved || (saved.state !== 'saved' && saved.state !== 'cleared' && saved.state !== 'all')) return null;
    return { state: saved.state, folderId: String(saved.folderId || '') };
  } catch { return null; }
}
function writeProtectionStatusMemory(state, folderId) {
  try {
    const previous = readProtectionStatusMemory();
    const nextId = folderId || previous?.folderId || '';
    sessionStorage.setItem(PROTECTION_STATUS_KEY, JSON.stringify({ state, folderId: nextId }));
  } catch { /* a private window can refuse session storage; the sentence still shows this time */ }
}
function restoreProtectionStatus() {
  const node = $('#protection-status');
  const select = $('#protected-folder');
  if (!node || !select) return;
  if (node.dataset.state === 'draft' || node.dataset.state === 'peer') return;
  const memory = node.dataset.state ? null : readProtectionStatusMemory();
  const state = node.dataset.state || memory?.state || '';
  if (state !== 'saved' && state !== 'cleared' && state !== 'all') return;
  const folderId = node.dataset.folderId || memory?.folderId || '';
  if (!node.dataset.state && !select.value && folderId && [...select.options].some(option => option.value === folderId)) {
    select.value = folderId;
    renderProtection();
  }
  const sameLanguage = node.dataset.viewLanguage === protectionViewLanguage();
  if (node.textContent.trim() && node.dataset.localSave === '1' && node.dataset.state === state && sameLanguage) return;
  const named = protectionFolderOption(folderId);
  const folderReady = state === 'all' || Boolean(named?.textContent?.trim() || node.dataset.folderPath);
  if (!folderReady) return;
  showProtectionStatus(state === 'all' ? 'all' : state === 'saved', { folderId });
}
function protectionFolderOption(folderId = '') {
  const select = $('#protected-folder');
  const id = String(folderId || '');
  if (!id || !select) return null;
  return [...select.options].find(option => option.value === id) || null;
}
function protectionFolderPhrase(folderId = '') {
  const node = $('#protection-status');
  const id = String(folderId || '');
  const option = protectionFolderOption(id);
  const path = option?.textContent?.trim() || (id && node?.dataset.folderPath) || (!id ? ($('#protected-folder')?.selectedOptions?.[0]?.textContent?.trim() || '') : '');
  if (!path) return '';
  return language === 'zh' ? `「${path}」` : `“${path}”`;
}
function protectionViewLanguage() {
  if (languageChoice === 'en' || languageChoice === 'zh') return languageChoice;
  if (document.documentElement.lang === 'zh-CN') return 'zh';
  if (document.documentElement.lang === 'en') return 'en';
  return language;
}
function protectionStatusMessage(active, folderId = '') {
  const viewLanguage = protectionViewLanguage();
  const folder = protectionFolderPhrase(folderId);
  const named = folder
    ? (viewLanguage === 'zh' ? `这一条写在${folder}上。` : ` This one is on ${folder}.`)
    : '';
  const saved = viewLanguage === 'zh'
    ? `已保存。${named}整理建议、重复处理和链接检查里的删除都按新规则重画。旧的建议不再能移动或删除。切过去就能看到新的标记。已经打开的搜索页还是旧的，刷新那一页才会去掉旧提示。`
    : `Saved.${named} Folder suggestions, duplicate removal and link-check removal now follow the new rule. An older suggestion can no longer move or remove it. The new marks are there when you open that page. An open search page still shows the old list until you refresh it.`;
  const cleared = viewLanguage === 'zh'
    ? `${folder ? folder + '的规则已去掉。' : '这个目录的规则已去掉。'}整理建议、重复处理和链接检查里的删除都已重画。切过去就不再标旧规则。已经打开的搜索页还是旧的，刷新那一页才会去掉旧提示。`
    : `${folder ? folder + ' has no rule now.' : 'This folder has no rule now.'} Folder suggestions, duplicate removal and link-check removal were redrawn. The old marks are gone when you open that page. An open search page still shows the old list until you refresh it.`;
  const every = viewLanguage === 'zh'
    ? '全部目录规则都已去掉。整理建议、重复处理和链接检查里的删除都已重画。切过去就不再标旧规则。已经打开的搜索页还是旧的，刷新那一页才会去掉旧提示。'
    : 'Every folder rule is gone. Folder suggestions, duplicate removal and link-check removal were redrawn. The old marks are gone when you open that page. An open search page still shows the old list until you refresh it.';
  if (active === 'all') return every;
  return active ? saved : cleared;
}
function showProtectionStatus(active, options = {}) {
  const node = $('#protection-status');
  if (!node) return;
  const state = active === 'all' ? 'all' : (active ? 'saved' : 'cleared');
  const select = $('#protected-folder');
  const listed = state === 'all'
    ? ''
    : (options.adoptSelection ? (select?.selectedOptions?.[0]?.value || '') : (options.folderId || node.dataset.folderId || ''));
  node.dataset.state = state;
  node.dataset.localSave = '1';
  node.dataset.viewLanguage = protectionViewLanguage();
  node.dataset.folderId = listed;
  const option = protectionFolderOption(listed);
  if (option?.textContent?.trim()) node.dataset.folderPath = option.textContent.trim();
  else if (!listed) delete node.dataset.folderPath;
  writeProtectionStatusMemory(state, listed);
  node.textContent = protectionStatusMessage(active, listed);
}
function savedProfileId() {
  const selected = $('#profile-select')?.value || '';
  return (Array.isArray(profiles) ? profiles : []).some(item => item.id === selected) ? selected : '';
}
function profileSavedCount() {
  const saved = Number($('#ai-status')?.dataset.profileSavedCount);
  if (Number.isInteger(saved) && saved >= 0) return saved;
  return Array.isArray(profiles) ? profiles.length : 0;
}
function profilePlace(status) {
  let held = null;
  try { held = JSON.parse(status?.dataset.profileScope || 'null'); } catch { held = null; }
  if (!held || typeof held.scope !== 'string') return '';
  return settingsStartedLine(held.scopeId, held.scope);
}
function profileSavedCopy(renamed) {
  const count = profileSavedCount();
  const countLine = language === 'zh'
    ? `现在有 ${count} 个配置。`
    : `${englishCount(count, 'profile')} saved.`;
  const place = profilePlace($('#ai-status'));
  const owned = place ? (language === 'zh' ? place : ` ${place}`) : '';
  return language === 'zh'
    ? (renamed
      ? `已改这个配置的名称、地址和模型。密钥没有保存。${countLine}${owned}这次没有发送请求，书签没有改动。`
      : `已保存这个配置的地址和模型。密钥没有保存。${countLine}${owned}这次没有发送请求，书签没有改动。`)
    : (renamed
      ? `Renamed this profile and saved its address and model. The key is not saved. ${countLine}${owned} No request was sent and bookmarks were not changed.`
      : `Saved this profile’s address and model. The key is not saved. ${countLine}${owned} No request was sent and bookmarks were not changed.`);
}
function profileSwitchedCopy() {
  const place = profilePlace($('#ai-status'));
  const owned = place ? (language === 'zh' ? place : ` ${place}`) : '';
  return language === 'zh'
    ? `已换上这个配置的地址和模型，密钥已清空。以前分析留下的目录建议还在对应书签上，不会自动重做。别的模型已经建立的索引还在，不会拿来搜现在这个模型。${owned}这次没有发送请求。`
    : `This profile’s address and model are filled in, and the key is cleared. Folder suggestions already saved on a bookmark stay there and are not redone. An index built for another model stays, and is not used for this model.${owned} No request was sent.`;
}
function profileDeletedCopy() {
  const place = profilePlace($('#ai-status'));
  const owned = place ? (language === 'zh' ? place : ` ${place}`) : '';
  return language === 'zh'
    ? `这个配置已从本机删掉。地址和模型还留在输入框里，密钥本来就没保存。书签和以前的目录建议没有改动。${owned}这次没有发送请求。`
    : `This profile is deleted from this device. The address and model stay in the fields. The key was never stored. Bookmarks and earlier folder suggestions were not changed.${owned} No request was sent.`;
}
function rememberProfileScope(status) {
  if (!status) return;
  let retried = null;
  try { retried = JSON.parse(status.dataset.profileRetryScope || 'null'); } catch { retried = null; }
  delete status.dataset.profileRetryScope;
  const current = retried && typeof retried.scope === 'string' ? retried : analysisScopeNow();
  status.dataset.profileScope = JSON.stringify(current);
}
function protectionDraftMessage(peer = false) {
  if (peer) {
    return language === 'zh'
      ? '另一页已经保存了这个目录的规则。这里还是你没保存的勾选。再点保存会按这一页留下。'
      : 'Another page already saved this folder’s rules. These boxes are still the ones you have not saved. Saving again keeps this page.';
  }
  return language === 'zh'
    ? '这些勾选还没保存。再点保存才会按这一页留下。现在没有改目录规则，书签也没有改动。'
    : 'These boxes are not saved yet. Saving again is what keeps this page. Folder rules are unchanged, and bookmarks were not changed.';
}
function protectionPeerMessage() {
  const recount = hasBookmarkPermission ? clearRecountLine() : '';
  return language === 'zh'
    ? `另一页保存了目录规则。这一页的勾选已经换成那一页留下的。${recount}`
    : `Another page saved the folder rules. The boxes on this page now match what that page left. ${recount}`;
}
function showProtectionDraftStatus(peer = false) {
  const node = $('#protection-status');
  if (!node) return;
  delete node.dataset.localSave;
  node.dataset.state = 'draft';
  node.dataset.draftPeer = peer ? '1' : '0';
  node.textContent = protectionDraftMessage(peer);
}
function showProtectionPeerStatus() {
  const node = $('#protection-status');
  if (!node) return;
  delete node.dataset.localSave;
  node.dataset.state = 'peer';
  node.textContent = protectionPeerMessage();
}
$('#save-protection').addEventListener('click',async()=>{
  if (!hasBookmarkPermission) {
    showDeniedProtection();
    return toast(welcomeRuleCopy(), { key: 'welcomeRules' });
  }
  const folderSelect = $('#protected-folder');
  const id = folderSelect.value; if (!id || operationActive || analysisController || semanticActive || aiSingleActive) return;
  const values = Object.fromEntries(RULES.map(rule=>[rule,$(`#rule-${rule}`).checked]));
  const active = RULES.some(rule => values[rule]);
  try {
    await lockMutation(async()=>{
      const next = { ...protectionRules };
      if (active) next[id] = values;
      else delete next[id];
      protectionRules = next;
      await chrome.storage.local.set({protectionRules});
    });
    protectionDraft = null;
    showProtectionStatus(active, { adoptSelection: true });
    renderProtection();
    batchSelection.clear();
    ruleListsStale = false;
    renderLibrary();
    renderOrganize();
    renderDuplicates();
    renderHealth();
    renderInbox();
    render();
  } catch (error) {
    if (error?.message === 'busy') {
      toast(language === 'zh' ? '整理正在进行，请稍后保存。' : 'A move is in progress. Try again later.');
      return;
    }
    const pending = pendingStorageRetry?.kind === 'rule' ? pendingStorageRetry : null;
    const started = pending?.scope ? { scopeId: pending.scopeId, scope: pending.scope } : analysisScopeNow();
    pendingStorageRetry = { kind: 'rule', id, checks: values, scopeId: started.scopeId, scope: started.scope };
    const failed = markStorageFailure(error, 'rule', 'rule', started.scopeId, started.scope);
    if (failed) failed.dataset.toastKey = 'ruleWriteFailed';
  }
});
$('#save-profile').addEventListener('click',async()=>{
  const name = $('#profile-name').value.trim(), baseUrl = $('#ai-endpoint').value.trim(), model = $('#ai-model').value.trim(), key = $('#ai-key').value;
  try { validateProvider({baseUrl,model,apiKey:key}); if (!name || name.length > 100 || (key && (name.includes(key) || $('#embedding-model').value.includes(key)))) throw new Error('name'); }
  catch (error) {
    const message = error?.message === 'name'
      ? (language === 'zh' ? '请填写不超过 100 字的配置名称，并且不要把密钥写进名称或模型。这次没有保存。' : 'Enter a setup name of 100 characters or fewer, and do not put the key in the name or model. Nothing was saved.')
      : (!baseUrl || !model
        ? `${providerFieldGap(baseUrl, model, 'present')} ${language === 'zh' ? '先补上再保存。密钥不会保存。' : 'Fill that in before saving. The key is not saved.'}`
        : (language === 'zh' ? '这个地址或模型没法用，所以没有保存配置。密钥不会保存。' : 'That address or model cannot be used, so the setup was not saved. The key is not saved.'));
    return toast(message);
  }
  const list = Array.isArray(profiles) ? profiles : [];
  const selectedId = savedProfileId();
  const named = list.find(item => item.name === name);
  if (named && named.id !== selectedId) {
    return toast(language === 'zh'
      ? '已经有同名配置。改一个没被占用的名称，或先在下拉框里选中那一个再保存。这次没有另存。密钥不会保存。'
      : 'A profile already has that name. Use another name, or choose that profile before saving. Nothing else was saved. The key is not saved.');
  }
  const renamed = Boolean(selectedId && list.some(item => item.id === selectedId && item.name !== name));
  const profile = {id:selectedId || named?.id || crypto.randomUUID(),name,baseUrl,model,embeddingModel:$('#embedding-model').value.trim()};
  const previous = profiles;
  const started = analysisScopeNow();
  profiles = [profile,...list.filter(item=>item.id!==profile.id)].slice(0,30);
  try {
    const status = $('#ai-status');
    if (status) {
      status.dataset.profileRenamed = renamed ? '1' : '0';
      status.dataset.profileSavedCount = String(Array.isArray(profiles) ? profiles.length : 0);
      rememberProfileScope(status);
    }
    providerStatus('profile-saved', profileSavedCopy(renamed));
    await chrome.storage.local.set({profiles});
    renderProfiles();
    $('#profile-select').value = profile.id;
  } catch (error) {
    profiles = previous;
    renderProfiles();
    if (selectedId && $('#profile-select')) $('#profile-select').value = selectedId;
    pendingStorageRetry = { kind: 'profile', scopeId: started.scopeId, scope: started.scope };
    const failed = markStorageFailure(error, 'profile', 'profile', started.scopeId, started.scope);
    if (failed) failed.dataset.toastKey = 'profileWriteFailed';
  }
});
$('#profile-select').addEventListener('change',()=>{
  const profile = profiles.find(item=>item.id===$('#profile-select').value); if (!profile) return;
  $('#profile-name').value=profile.name; $('#ai-endpoint').value=profile.baseUrl; $('#ai-model').value=profile.model; $('#embedding-model').value=profile.embeddingModel || ''; $('#ai-key').value='';
  const status = $('#ai-status');
  if (status?.dataset.deletedProfile && status.dataset.deletedProfile !== profile.id) delete status.dataset.deletedProfile;
  if (status?.dataset.providerStatus === 'profile-deleted' && status.dataset.deletedProfile !== profile.id) delete status.dataset.providerStatus;
  rememberProfileScope(status);
  providerStatus('profile', profileSwitchedCopy());
  if ($('#semantic-status')) delete $('#semantic-status').dataset.hold;
  rememberSemanticStatus({ modelChanged: true }).catch(()=>{});
});
$('#delete-profile').addEventListener('click',async()=>{
  const id = $('#profile-select').value; if (!id) return;
  const previous = profiles;
  const started = analysisScopeNow();
  profiles = (Array.isArray(profiles) ? profiles : []).filter(item=>item.id!==id);
  try {
    const status = $('#ai-status');
    if (status) {
      status.dataset.deletedProfile = id;
      rememberProfileScope(status);
    }
    providerStatus('profile-deleted', profileDeletedCopy());
    await chrome.storage.local.set({profiles});
    renderProfiles();
  } catch (error) {
    profiles = previous;
    renderProfiles();
    if ($('#profile-select')) $('#profile-select').value = id;
    pendingStorageRetry = { kind: 'profile-delete', id, scopeId: started.scopeId, scope: started.scope };
    const failed = markStorageFailure(error, 'profile', 'profile-delete', started.scopeId, started.scope);
    if (failed) failed.dataset.toastKey = 'profileWriteFailed';
  }
});
$('#local-preset-select').addEventListener('change', () => {
  activeLocalPresetId = $('#local-preset-select').value;
  renderLocalModelPresets();
});
function localPresetPlace(args = {}) {
  if (!args.scope) return '';
  return settingsStartedLine(args.scopeId, args.scope);
}
function localPresetDoneCopy(key, args = {}) {
  const name = args.name || '';
  const place = localPresetPlace(args);
  const owned = place ? (language === 'zh' ? place : ` ${place}`) : '';
  const zh = language === 'zh';
  if (key === 'localPresetRenamed') {
    return zh
      ? `已把「${args.from || name}」改成「${name}」。${owned}地址和模型还留在输入框里。书签没有改动，也没有发送请求。`
      : `“${args.from || name}” is now “${name}”.${owned} The address and model stay in the fields. Bookmarks were not changed and nothing was sent.`;
  }
  if (key === 'localPresetDeleted') {
    return zh
      ? `已删掉「${name}」。${owned}地址和模型还留在输入框里，已经建立的索引还在。书签没有改动。`
      : `“${name}” is deleted.${owned} The address and model stay in the fields, and an index already built stays. Bookmarks were not changed.`;
  }
  return zh
    ? `已保存「${name}」。${owned}没有改动书签，也没有发送请求。`
    : `“${name}” is saved.${owned} Bookmarks were not changed and nothing was sent.`;
}
function rememberPresetScope(status, extra = {}) {
  if (!status) return analysisScopeNow();
  let retried = null;
  try { retried = JSON.parse(status.dataset.presetRetryScope || 'null'); } catch { retried = null; }
  delete status.dataset.presetRetryScope;
  const current = retried && typeof retried.scope === 'string' ? retried : { ...analysisScopeNow(), ...extra };
  status.dataset.presetScope = JSON.stringify({ ...current, ...extra, scopeId: current.scopeId, scope: current.scope });
  return JSON.parse(status.dataset.presetScope);
}
function presetScopeArgs(extra = {}) {
  const status = $('#ai-status');
  let held = null;
  try { held = JSON.parse(status?.dataset.presetScope || 'null'); } catch { held = null; }
  const current = held && typeof held.scope === 'string' ? held : analysisScopeNow();
  return { ...current, ...extra };
}
$('#apply-local-preset').addEventListener('click', () => {
  const preset = localModelPresets.find(item => item.id === $('#local-preset-select').value);
  if (!preset) return;
  const previousEndpoint = $('#ai-endpoint').value.trim();
  const previousModel = $('#ai-model').value.trim();
  fillLocalPreset(preset);
  const changed = previousEndpoint !== $('#ai-endpoint').value.trim() || previousModel !== $('#ai-model').value.trim();
  toast(t('localPresetApplied'), { key: 'localPresetApplied' });
  if (changed && $('#semantic-status')) {
    delete $('#semantic-status').dataset.hold;
    rememberSemanticStatus({ addressChanged: true }).catch(()=>{});
  }
});
$('#save-local-preset').addEventListener('click', async () => {
  const name = $('#local-preset-name').value.trim();
  const endpoint = $('#ai-endpoint').value.trim();
  const model = $('#ai-model').value.trim();
  const started = analysisScopeNow();
  try {
    const stored = await chrome.storage.local.get({ [LOCAL_PRESET_KEY]: [] });
    const next = saveLocalModelPreset(stored[LOCAL_PRESET_KEY], { name, endpoint, model });
    await chrome.storage.local.set({ [LOCAL_PRESET_KEY]: next });
    localModelPresets = listLocalModelPresets(next);
    activeLocalPresetId = next[0].id;
    $('#local-preset-name').value = '';
    renderLocalModelPresets();
    rememberPresetScope($('#ai-status'), { action: 'save', name });
    toast(localPresetDoneCopy('localPresetSaved', presetScopeArgs({ name })), { key: 'localPresetSaved', args: presetScopeArgs({ name }) });
  } catch (error) {
    if (error?.message === 'invalid name') toast(t('localPresetNameInvalid'));
    else if (error?.message === 'invalid preset') toast(t('localPresetInvalid'));
    else {
      pendingStorageRetry = { kind: 'preset', action: 'save', name, scopeId: started.scopeId, scope: started.scope };
      const failed = markStorageFailure(error, 'preset', 'preset', started.scopeId, started.scope);
      if (failed) failed.dataset.toastKey = 'presetWriteFailed';
    }
  }
});
$('#rename-local-preset').addEventListener('click', async () => {
  const id = $('#local-preset-select').value;
  const preset = localModelPresets.find(item => item.id === id);
  if (!preset || preset.builtin) return toast(t('localPresetBuiltin'));
  const name = $('#local-preset-name').value.trim();
  const from = preset.name;
  const started = analysisScopeNow();
  try {
    const stored = await chrome.storage.local.get({ [LOCAL_PRESET_KEY]: [] });
    const next = renameLocalModelPreset(stored[LOCAL_PRESET_KEY], id, name);
    await chrome.storage.local.set({ [LOCAL_PRESET_KEY]: next });
    localModelPresets = listLocalModelPresets(next);
    activeLocalPresetId = id;
    $('#local-preset-name').value = '';
    renderLocalModelPresets();
    rememberPresetScope($('#ai-status'), { action: 'rename', id, name, from });
    toast(localPresetDoneCopy('localPresetRenamed', presetScopeArgs({ name, from })), { key: 'localPresetRenamed', args: presetScopeArgs({ name, from }) });
  } catch (error) {
    if (error?.message === 'builtin') toast(t('localPresetBuiltin'));
    else if (error?.message === 'invalid name' || error?.message === 'duplicate name' || error?.message === 'missing') toast(t('localPresetNameInvalid'));
    else {
      pendingStorageRetry = { kind: 'preset', action: 'rename', id, name, scopeId: started.scopeId, scope: started.scope };
      const failed = markStorageFailure(error, 'preset', 'preset', started.scopeId, started.scope);
      if (failed) failed.dataset.toastKey = 'presetWriteFailed';
    }
  }
});
$('#delete-local-preset').addEventListener('click', async () => {
  const id = $('#local-preset-select').value;
  const preset = localModelPresets.find(item => item.id === id);
  if (!preset || preset.builtin) return toast(t('localPresetBuiltin'));
  const name = localPresetLabel(preset);
  const started = analysisScopeNow();
  const accepted = await confirmAction({
    title: t('localPresetDeleteTitle'),
    titleKey: 'localPresetDeleteTitle',
    body: t('localPresetDeleteBody', { name }),
    bodyKey: 'localPresetDeleteBody',
    bodyArgs: { name },
  });
  if (!accepted) {
    activeLocalPresetId = id;
    if ($('#local-preset-select')) $('#local-preset-select').value = id;
    renderLocalModelPresets();
    return toast(t('canceled'));
  }
  try {
    const stored = await chrome.storage.local.get({ [LOCAL_PRESET_KEY]: [] });
    const next = deleteLocalModelPreset(stored[LOCAL_PRESET_KEY], id);
    await chrome.storage.local.set({ [LOCAL_PRESET_KEY]: next });
    localModelPresets = listLocalModelPresets(next);
    activeLocalPresetId = '';
    renderLocalModelPresets();
    rememberPresetScope($('#ai-status'), { action: 'delete', id, name });
    toast(localPresetDoneCopy('localPresetDeleted', presetScopeArgs({ name })), { key: 'localPresetDeleted', args: presetScopeArgs({ name }) });
  } catch (error) {
    if (error?.message === 'builtin') toast(t('localPresetBuiltin'));
    else {
      pendingStorageRetry = { kind: 'preset', action: 'delete', id, name, scopeId: started.scopeId, scope: started.scope };
      const failed = markStorageFailure(error, 'preset', 'preset', started.scopeId, started.scope);
      if (failed) failed.dataset.toastKey = 'presetWriteFailed';
    }
  }
});
for (const id of ['#ai-endpoint', '#ai-model']) {
  $(id)?.addEventListener('input', () => markLocalPresetFields());
}
$('#grant-bookmarks').addEventListener('click',async()=>{ try { const granted = await chrome.permissions.request({permissions:['bookmarks']}); if (granted) { bookmarkAccessDenied = false; const {newBookmarksSince} = await chrome.storage.local.get('newBookmarksSince'); const kept = Boolean(newBookmarksSince); if (!kept) await chrome.storage.local.set({newBookmarksSince:Date.now()}); subscribeBookmarkChanges(); const stayed = view; await refresh(); showView(stayed); toast(accessRestoreCopy(null, kept), { key: kept ? 'accessBaselineKept' : 'accessBaseline' }); } else { bookmarkAccessDenied = true; showWelcomeRules(); showDeniedProtection(); toast(deniedContinueCopy(), { key: 'welcomeContinue' }); render(); await renderPermissionStatus(); } } catch { toast(t('grantError'), { key: 'grantError' }); } });
$('#decline-bookmarks').addEventListener('click',()=>{ bookmarkAccessDenied = true; showWelcomeRules(); showDeniedProtection(); toast(deniedContinueCopy(), { key: 'welcomeContinue' }); render(); renderPermissionStatus(); });
$('#refresh-button').addEventListener('click',()=>refresh().catch(()=>toast(t('permissionMissing'))));
$('#open-shortcuts').addEventListener('click',()=>openShortcutsPage());
$('#copy-shortcuts').addEventListener('click',()=>copyShortcutsPage());

$('#scope-select').addEventListener('focus', () => { scopeBeforeChange = $('#scope-select').value || 'all'; });
$('#scope-select').addEventListener('change',()=>{ holdLibraryDrafts(editorDrafts()); if ($('#action-confirm')?.dataset.confirmLive !== 'analysis-one') aiTargetId = null; const searching = Boolean($('#search-input').value.trim()); const previousId = scopeBeforeChange || 'all'; if (searching && !searchStartedScope) { const previous = scopeFromLoadedTree(previousId); const folder = previousId === 'all' ? null : previous.folders.find(item => item.id === previousId) || folderMap.get(previousId); searchStartedScope = { scopeId: previousId, scope: folder ? (folder.path || folder.title || t('all')) : t('all') }; } const nextScope = storedLibraryScope($('#scope-select').value); $('#scope-select').dataset.pendingScope = nextScope; scopeBeforeChange = nextScope; searchScopeOverride = searching; librarySelectionFollows = searching; const openConfirm = Boolean($('#action-confirm') || $('#health-confirm')); chrome.storage.local.set({ libraryScope: nextScope }).catch(error => { $('#scope-select').value = previousId; if (previousId === 'all') delete $('#scope-select').dataset.pendingScope; else $('#scope-select').dataset.pendingScope = previousId; scopeBeforeChange = previousId; pendingStorageRetry = { kind: 'scope', value: nextScope, scopeId: previousId, scope: libraryScopePath() || libraryScopeName() }; markStorageFailure(error, 'scope', 'scope', previousId, libraryScopePath() || libraryScopeName()); updateScope().catch(() => {}); }); (openConfirm ? refresh() : updateScope()).catch(()=>toast(t('permissionMissing'))); });
$('#search-input').addEventListener('input',()=>{displayLimit=50;folderLimit=50;searchScopeOverride=false;searchStartedScope=null;librarySelectionFollows=false;renderLibrary();rewriteExportDuplicateStatus();});
const onLibraryScroll = () => { const list = $('#library-list'); if (!list) return; if (list.dataset.windowed === '1' || libraryWindowList.length > LIBRARY_WINDOW_AFTER) scheduleLibraryWindow(); };
window.addEventListener('scroll', onLibraryScroll, { passive: true });
document.addEventListener('scroll', onLibraryScroll, { passive: true, capture: true });
$('#search-input').addEventListener('keydown',event=>{
  if (event.key === 'Escape' && $('#search-input').value) {
    event.preventDefault();
    event.stopPropagation();
    if (selectionState.index >= 0) {
      selectionState.clear();
      libraryHighlightId = '';
      highlightLibrarySelection();
    }
    return;
  }
  if (!$('#search-input').value.trim()) return;
  if (!libraryRows.length) {
    if (!isSelectionKey(event.key) && event.key !== 'Enter') return;
    event.preventDefault();
    selectionState.clear();
    libraryHighlightId = '';
    const list = $('#library-list');
    const emptyLine = list?.querySelector('.empty');
    if (emptyLine) emptyLine.dataset.shortcut = 'empty';
    const clearSearch = [...(list?.querySelectorAll('button') || [])].find(button => button.textContent === (language === 'zh' ? '清空搜索' : 'Clear search'));
    clearSearch?.focus();
    return;
  }
  if (isSelectionKey(event.key)) {
    event.preventDefault();
    selectionState.move(event.key);
    libraryHighlightId = selectionState.index >= 0 ? libraryWindowList[selectionState.index]?.id || '' : '';
    const range = libraryWindowRange(libraryWindowList.length, libraryWindowStart, true);
    if ($('#library-list')?.dataset.windowed === '1' && (selectionState.index < libraryWindowStart || selectionState.index >= libraryWindowStart + LIBRARY_WINDOW)) {
      libraryWindowStart = range.start;
      paintLibraryWindow(range);
    } else highlightLibrarySelection();
  } else if (selectionState.shouldOpen(event.key)) {
    event.preventDefault();
    openSelectedLibraryBookmark();
  }
});
$('#analysis-page-content')?.addEventListener('change', () => {
  rewriteClearKeptStatus();
  rewriteExportDuplicateStatus();
  const checked = $('#analysis-page-content').checked;
  const status = $('#semantic-status');
  let startedScopeId = $('#scope-select')?.value || 'all';
  let startedScope = libraryScopePath() || libraryScopeName();
  if (status && !semanticActive && status.dataset.peer !== '1') {
    try {
      const opened = JSON.parse(status.dataset.detail || 'null');
      if (opened?.scopeId && opened?.scope) {
        startedScopeId = opened.scopeId;
        startedScope = opened.scope;
      }
    } catch { /* the folder showing now is the one this change started in */ }
    let retryScope = null;
    try { retryScope = JSON.parse(status.dataset.settingsRetryScope || 'null'); } catch { retryScope = null; }
    delete status.dataset.settingsRetryScope;
    if (retryScope?.scope) {
      startedScopeId = retryScope.scopeId || startedScopeId;
      startedScope = retryScope.scope;
    }
    status.dataset.pageNote = '1';
    status.dataset.live = '1';
    status.dataset.hold = '1';
    status.dataset.detail = JSON.stringify({ kind: 'page-note', scopeId: startedScopeId, scope: startedScope, checked });
    status.textContent = pageContentNote(startedScopeId, startedScope, checked);
  }
  chrome.storage.local.set({ analysisPageContent: checked }).catch(error => {
    $('#analysis-page-content').checked = !checked;
    pendingStorageRetry = { kind: 'page', value: checked, scopeId: startedScopeId, scope: startedScope };
    markStorageFailure(error, 'page', 'page', startedScopeId, startedScope);
    rewriteClearKeptStatus();
    rewriteExportDuplicateStatus();
  });
});
$('#new-only').addEventListener('change', () => {
  displayLimit = 50;
  rewriteClearKeptStatus();
  rewriteExportDuplicateStatus();
  const checked = $('#new-only').checked;
  let startedScopeId = $('#scope-select')?.value || 'all';
  let startedScope = libraryScopePath() || libraryScopeName();
  let retryScope = null;
  try { retryScope = JSON.parse($('#toast')?.dataset.viewRetryScope || 'null'); } catch { retryScope = null; }
  delete $('#toast')?.dataset.viewRetryScope;
  if (retryScope?.scope) {
    startedScopeId = retryScope.scopeId || startedScopeId;
    startedScope = retryScope.scope;
  }
  chrome.storage.local.set({ newOnly: checked }).then(() => {
    renderLibrary();
  }).catch(error => {
    $('#new-only').checked = !checked;
    pendingStorageRetry = { kind: 'view', value: checked, scopeId: startedScopeId, scope: startedScope };
    markStorageFailure(error, 'view', 'view', startedScopeId, startedScope);
    rewriteExportDuplicateStatus();
    renderLibrary();
  });
  renderLibrary();
});
$('#library-sort').addEventListener('change', () => {
  displayLimit = 50;
  rewriteClearKeptStatus();
  rewriteExportDuplicateStatus();
  const next = librarySortValue();
  const previous = appliedLibrarySort;
  appliedLibrarySort = next;
  const status = $('#semantic-status');
  if (status && !semanticActive && status.dataset.peer !== '1') {
    let startedScopeId = $('#scope-select')?.value || 'all';
    let startedScope = libraryScopePath() || libraryScopeName();
    try {
      const opened = JSON.parse(status.dataset.detail || 'null');
      if (opened?.scopeId && opened?.scope) {
        startedScopeId = opened.scopeId;
        startedScope = opened.scope;
      }
    } catch { /* the folder showing now is the one this change started in */ }
    let retryScope = null;
    try { retryScope = JSON.parse(status.dataset.settingsRetryScope || 'null'); } catch { retryScope = null; }
    delete status.dataset.settingsRetryScope;
    if (retryScope?.scope) {
      startedScopeId = retryScope.scopeId || startedScopeId;
      startedScope = retryScope.scope;
    }
    status.dataset.live = '1';
    status.dataset.hold = '1';
    status.dataset.detail = JSON.stringify({ kind: 'sort-note', scopeId: startedScopeId, scope: startedScope, sort: next });
    status.textContent = sortNote(startedScopeId, startedScope, next);
  }
  chrome.storage.local.set({ librarySort: next }).catch(error => {
    appliedLibrarySort = previous;
    $('#library-sort').value = previous;
    pendingStorageRetry = { kind: 'sort', value: next };
    markStorageFailure(error, 'sort', 'sort');
    renderLibrary();
  });
  renderLibrary();
});
for (const id of ['google','bing','ddg','baidu']) {
  const box = $(`#engine-${id}`);
  const label = box.closest('label');
  label?.addEventListener('click', guardLockedSearchEngines, true);
  box.addEventListener('keydown', event => {
    if (!searchReminderActive || (event.key !== ' ' && event.key !== 'Enter')) return;
    guardLockedSearchEngines(event);
  });
  box.addEventListener('change', () => {
    if (searchReminderActive) {
      paintSearchToggle();
      return;
    }
    const searchEngines = selectedSearchEngineIds();
    let startedScopeId = $('#scope-select')?.value || 'all';
    let startedScope = libraryScopePath() || libraryScopeName();
    try {
      const opened = JSON.parse($('#semantic-status')?.dataset.detail || 'null');
      if (opened?.scopeId && opened?.scope) {
        startedScopeId = opened.scopeId;
        startedScope = opened.scope;
      }
    } catch { /* the folder showing now is the one this change started in */ }
    chrome.storage.local.set({ searchEngines }).catch(error => {
      box.checked = !box.checked;
      pendingStorageRetry = { kind: 'engines', value: searchEngines, scopeId: startedScopeId, scope: startedScope };
      markStorageFailure(error, 'engines', 'engines', startedScopeId, startedScope);
      renderPermissionStatus();
    });
    renderPermissionStatus();
    rewriteClearKeptStatus();
    rewriteExportDuplicateStatus();
    const status = $('#semantic-status');
    if (status && !semanticActive && status.dataset.peer !== '1') {
      status.dataset.engineNote = '1';
      status.dataset.live = '1';
      status.dataset.hold = '1';
      let startedScopeId = $('#scope-select')?.value || 'all';
      let startedScope = libraryScopePath() || libraryScopeName();
      try {
        const opened = JSON.parse(status.dataset.detail || 'null');
        if (opened?.scopeId && opened?.scope) {
          startedScopeId = opened.scopeId;
          startedScope = opened.scope;
        }
      } catch { /* the folder showing now is the one this change started in */ }
      let retryScope = null;
      try { retryScope = JSON.parse(status.dataset.settingsRetryScope || 'null'); } catch { retryScope = null; }
      delete status.dataset.settingsRetryScope;
      if (retryScope?.scope) {
        startedScopeId = retryScope.scopeId || startedScopeId;
        startedScope = retryScope.scope;
      }
      status.dataset.detail = JSON.stringify({ kind: 'engine-note', scopeId: startedScopeId, scope: startedScope });
      status.textContent = engineIndexNote(startedScopeId, startedScope);
    }
  });
}
const DEFAULT_VIEW = { language: 'zh', librarySort: 'recent', newOnly: false, searchEngines: ['google', 'bing'], analysisPageContent: false, theme: 'system' };
function applyViewDefaults() {
  language = DEFAULT_VIEW.language;
  applyTheme(DEFAULT_VIEW.theme);
  appliedLibrarySort = DEFAULT_VIEW.librarySort;
  $('#library-sort').value = appliedLibrarySort;
  $('#new-only').checked = DEFAULT_VIEW.newOnly;
  const pageContent = $('#analysis-page-content');
  if (pageContent) pageContent.checked = DEFAULT_VIEW.analysisPageContent;
  for (const id of ['google','bing','ddg','baidu']) $(`#engine-${id}`).checked = DEFAULT_VIEW.searchEngines.includes(id);
  translate();
  displayLimit = 50;
  render();
}
$('#restore-defaults').addEventListener('click', async () => {
  let startedScopeId = $('#scope-select')?.value || 'all';
  let startedScope = libraryScopePath() || libraryScopeName();
  try {
    const opened = JSON.parse($('#semantic-status')?.dataset.detail || 'null');
    if (opened?.scopeId && opened?.scope) {
      startedScopeId = opened.scopeId;
      startedScope = opened.scope;
    }
  } catch { /* the folder showing now is the one this restore started in */ }
  const place = settingsStartedLine(startedScopeId, startedScope);
  if (!(await confirmAction({ title: t('confirmRestore'), titleKey: 'confirmRestore', body: `${t('confirmRestoreBody')}\n${place}`, bodyKey: 'confirmRestoreBody', bodyArgs: { scopeId: startedScopeId }, bodyRest: startedScope }))) return;
  try {
    await chrome.storage.local.set(DEFAULT_VIEW);
    applyViewDefaults();
    toast(`${t('restoredDefaults')} ${settingsStartedLine(startedScopeId, startedScope)}`, { key: 'restoredDefaults', args: { scopeId: startedScopeId, scope: startedScope } });
  } catch (error) {
    markStorageFailure(error, 'defaults', '', startedScopeId, startedScope);
  }
});
$('#inbox-template-select').addEventListener('change',()=>{
  const drafts = editorDrafts().filter(draft => (draft.value || '').trim());
  const select = $('#inbox-template-select');
  if (select) delete select.dataset.keepFilters;
  activeReviewTemplateId = select.value;
  inboxLimit = 100;
  renderInbox();
  const still = new Set([...document.querySelectorAll('[data-note-editor], [data-tag-editor], [data-summary-editor]')].map(editor => editor.dataset.noteEditor || editor.dataset.tagEditor || editor.dataset.summaryEditor));
  const dropped = drafts.filter(draft => !still.has(draft.id));
  if (!dropped.length) return;
  const kinds = new Set(dropped.map(draft => draft.kind));
  const zh = [];
  const en = [];
  if (kinds.has('note')) { zh.push('没保存的笔记'); en.push('an unsaved note'); }
  if (kinds.has('tag')) { zh.push('没保存的标签'); en.push('unsaved tags'); }
  if (kinds.has('summary')) { zh.push('没保存的摘要'); en.push('an unsaved summary'); }
  toast(language === 'zh'
    ? `这条已经不在当前待处理里。${zh.join('、')}没有保存，书签没有改动。切回原来的视图可以再写。`
    : `That bookmark is no longer in this review view. ${en.join(', ')} ${en.length === 1 ? 'was' : 'were'} not saved, and the bookmark was not changed. Switch back to write it again.`);
});
$('#inbox-filter-new').addEventListener('change',()=>{ inboxLimit = 100; renderInbox(); });
$('#inbox-filter-suggestions').addEventListener('change',()=>{ inboxLimit = 100; renderInbox(); });
$('#inbox-filter-links').addEventListener('change',()=>{ inboxLimit = 100; renderInbox(); });
$('#save-inbox-template').addEventListener('click',async()=>{
  const name = $('#inbox-template-name').value;
  const scope = $('#scope-select').value || 'all';
  const filters = inboxFiltersFromForm(currentInboxTemplate());
  try {
    const stored = saveReviewTemplate(reviewTemplates, { name, scope, filters });
    const saved = stored[0];
    const select = $('#inbox-template-select');
    if (select) select.dataset.keepFilters = '1';
    await persistReviewTemplates(stored, saved.id);
    $('#inbox-template-name').value = '';
    const started = libraryScopePath() || libraryScopeName();
    toast(inboxTemplateDoneCopy('inboxTemplateSaved', { name: saved.name, scope: started, scopeId: scope }), { key: 'inboxTemplateSaved', args: { name: saved.name, scope: started, scopeId: scope } });
  } catch (error) {
    toast(error?.message === 'invalid name' || error?.message === 'invalid template' ? t('inboxTemplateNameInvalid') : storageFailureText(error));
  }
});
$('#rename-inbox-template').addEventListener('click',async()=>{
  const template = currentInboxTemplate();
  if (template.builtin) return toast(t('inboxTemplateBuiltin'));
  const name = $('#inbox-template-name').value.trim() || template.name;
  const scopeId = $('#scope-select').value || 'all';
  const started = libraryScopePath() || libraryScopeName();
  try {
    const stored = renameReviewTemplate(reviewTemplates, template.id, name);
    await persistReviewTemplates(stored, template.id);
    $('#inbox-template-name').value = '';
    toast(inboxTemplateDoneCopy('inboxTemplateRenamed', { name, from: template.name, scope: started, scopeId }), { key: 'inboxTemplateRenamed', args: { name, from: template.name, scope: started, scopeId } });
  } catch (error) {
    if (error?.message === 'builtin') toast(t('inboxTemplateBuiltin'));
    else if (error?.message === 'invalid name' || error?.message === 'duplicate name' || error?.message === 'missing') toast(t('inboxTemplateNameInvalid'));
    else toast(storageFailureText(error));
  }
});
$('#delete-inbox-template').addEventListener('click',async()=>{
  const template = currentInboxTemplate();
  if (template.builtin) return toast(t('inboxTemplateBuiltin'));
  const scopeId = $('#scope-select').value || 'all';
  const started = libraryScopePath() || libraryScopeName();
  try {
    const stored = deleteReviewTemplate(reviewTemplates, template.id);
    const fallback = reviewTemplates.find(item => item.builtin)?.id || reviewTemplates[0].id;
    await persistReviewTemplates(stored, fallback);
    toast(inboxTemplateDoneCopy('inboxTemplateDeleted', { name: template.name, scope: started, scopeId }), { key: 'inboxTemplateDeleted', args: { name: template.name, scope: started, scopeId } });
  } catch (error) {
    toast(error?.message === 'builtin' ? t('inboxTemplateBuiltin') : storageFailureText(error));
  }
});
function revealNavButton(button) {
  const nav = button?.closest('nav');
  if (!nav || nav.scrollWidth <= nav.clientWidth + 1) return;
  const left = button.offsetLeft;
  const right = left + button.offsetWidth;
  if (left < nav.scrollLeft) nav.scrollLeft = left;
  else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth;
}
document.querySelectorAll('[data-view]').forEach(button => {
  button.addEventListener('click', () => showView(button.dataset.view));
  button.addEventListener('focus', () => revealNavButton(button));
});
function renderAppVersion() {
  const node = $('#app-version');
  if (!node) return;
  let version = '';
  try {
    version = chrome.runtime?.getManifest?.()?.version || '';
  } catch {
    version = '';
  }
  if (!version) {
    node.textContent = '';
    node.hidden = true;
    return;
  }
  node.textContent = `v${version}`;
  node.hidden = false;
}
renderAppVersion();


function sectionClearDone(kind, counts) {
  const rules = Number(counts.rules) || 0;
  const profiles = Number(counts.profiles) || 0;
  const notes = Number(counts.notes) || 0;
  const zh = language === 'zh';
  if (kind === 'notes') {
    return zh
      ? `已清掉笔记、摘要和标签。目录规则 ${rules} 条和已保存的配置 ${profiles} 个都还在。书签没有改动。`
      : `Notes, summaries and tags are deleted. ${rules === 1 ? '1 folder rule stays' : rules + ' folder rules stay'} and ${profiles === 1 ? '1 saved profile stays' : profiles + ' saved profiles stay'}. Bookmarks were not changed.`;
  }
  if (kind === 'rules') {
    return zh
      ? `已清掉 ${rules} 条目录规则。笔记 ${notes} 条和已保存的配置 ${profiles} 个都还在。书签没有改动。`
      : `${rules === 1 ? '1 folder rule is' : rules + ' folder rules are'} deleted. ${notes === 1 ? '1 note stays' : notes + ' notes stay'} and ${profiles === 1 ? '1 saved profile stays' : profiles + ' saved profiles stay'}. Bookmarks were not changed.`;
  }
  return zh
    ? `已清掉 ${profiles} 个已保存的配置。地址和模型还留在输入框里。笔记 ${notes} 条和目录规则 ${rules} 条都还在。密钥本来就没保存。书签没有改动。`
    : `${profiles === 1 ? '1 saved profile is' : profiles + ' saved profiles are'} deleted. The address and model stay in the fields. ${notes === 1 ? '1 note stays' : notes + ' notes stay'} and ${rules === 1 ? '1 folder rule stays' : rules + ' folder rules stay'}. The key was never stored. Bookmarks were not changed.`;
}
function rewriteSectionClearToast() {
  const node = $('#toast');
  if (!node || node.hidden || !node.dataset.sectionClear) return;
  let facts = null;
  try { facts = JSON.parse(node.dataset.sectionClear); } catch { facts = null; }
  if (!facts) return;
  const rules = Number(facts.rules) || 0;
  const profiles = Number(facts.profiles) || 0;
  const notes = Number(facts.notes) || 0;
  const zh = language === 'zh';
  if (facts.kind === 'notes' || facts.kind === 'rules' || facts.kind === 'profiles') node.textContent = sectionClearDone(facts.kind, { rules, profiles, notes });
}
function switchLanguage() {
  librarySelectionFollows = true;
  const previous = language;
  const next = language === 'zh' ? 'en' : 'zh';
  noteLanguageChoice(next);
  language = next;
  document.querySelectorAll('.confirm-dialog').forEach(dialog => {
    if (dialog.id === 'health-confirm') return;
    if (dialog.dataset.confirmLive) return;
    translateConfirmDialog(dialog);
  });
  const heldFailure = $('#toast')?.dataset.storageFailure || '';
  translate();
  rewriteSectionClearToast();
  if (analysisJobLive) renderAnalysisProgress(analysisJobLive);
  else if (lastAnalysisJob) renderAnalysisProgress(lastAnalysisJob);
  else if (analysisJobUnreadable) renderAnalysisProgress({ unreadable: true });
  paintSingleAnalysisWorking();
  let heldSettingsLine = '';
  try {
    const heldDetail = JSON.parse($('#semantic-status')?.dataset.detail || 'null');
    if (heldDetail?.kind === 'engine-note' || heldDetail?.kind === 'page-note' || heldDetail?.kind === 'sort-note') heldSettingsLine = JSON.stringify(heldDetail);
  } catch { heldSettingsLine = ''; }
  if ($('#action-confirm') || $('#health-confirm')) {
    document.querySelectorAll('.confirm-dialog').forEach(dialog => {
      if (rewriteHealthConfirm(dialog) || rewriteHealthDeleteConfirm(dialog)) return;
      rewriteLiveConfirm(dialog);
    });
    refresh({ keepTarget: true }).catch(() => {});
  }
  if (heldFailure && $('#toast')) {
    $('#toast').dataset.storageFailure = heldFailure;
    rewriteStorageFailureToast();
  }
  const summaryFailure = $('#toast');
  if (summaryFailure && !summaryFailure.hidden && summaryFailure.dataset.toastKey === 'summaryWriteFailed') rewriteStorageFailureToast();
  if (summaryFailure && !summaryFailure.hidden && summaryFailure.dataset.toastKey === 'summarySaved') {
    let saved = null;
    try { saved = JSON.parse(summaryFailure.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved) {
      const current = analysisScopeNow();
      summaryFailure.textContent = summarySavedCopy({ ...saved, scopeId: current.scopeId, scope: current.scope });
    }
  }
  if (view === 'organize' || view === 'inbox') showBatchResult();
  if (view === 'inbox') {
    const inboxSelect = $('#inbox-template-select');
    if (inboxSelect) inboxSelect.dataset.keepFilters = '1';
    renderInbox();
  }
  if (view === 'duplicates') renderDuplicates();
  if (view === 'activity') renderHistory();
  const journeyToast = $('#toast');
  if (journeyToast && !journeyToast.hidden && journeyToast.dataset.toastKey === 'activityUndoMove') {
    let saved = null;
    try { saved = JSON.parse(journeyToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    const bookmarkId = saved?.id || '';
    const importLine = bookmarkId ? importActionLine('undo-move', bookmarkId) : '';
    journeyToast.textContent = [t('undone'), importLine].filter(Boolean).join(' ');
  }
  if (journeyToast && !journeyToast.hidden && (journeyToast.dataset.toastKey === 'suggestionUndoOne' || journeyToast.dataset.toastKey === 'suggestionUndoBack')) {
    let undoArgs = null;
    try { undoArgs = JSON.parse(journeyToast.dataset.toastArgs || 'null'); } catch { undoArgs = null; }
    if (undoArgs?.id) {
      const saved = suggestionJourney;
      suggestionJourney = null;
      journeyToast.textContent = suggestionUndoOneCopy(undoArgs.id);
      suggestionJourney = saved;
    }
  }
  if (journeyToast && !journeyToast.hidden && (journeyToast.dataset.toastKey === 'inboxTemplateSaved' || journeyToast.dataset.toastKey === 'inboxTemplateRenamed' || journeyToast.dataset.toastKey === 'inboxTemplateDeleted')) {
    let saved = null;
    try { saved = JSON.parse(journeyToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved) journeyToast.textContent = inboxTemplateDoneCopy(journeyToast.dataset.toastKey, saved);
  }
  if (journeyToast && !journeyToast.hidden && (journeyToast.dataset.toastKey === 'localPresetSaved' || journeyToast.dataset.toastKey === 'localPresetRenamed' || journeyToast.dataset.toastKey === 'localPresetDeleted')) {
    let saved = null;
    try { saved = JSON.parse(journeyToast.dataset.toastArgs || 'null'); } catch { saved = null; }
    if (saved) journeyToast.textContent = localPresetDoneCopy(journeyToast.dataset.toastKey, saved);
  }
  if (journeyToast && !journeyToast.hidden && (journeyToast.dataset.toastKey === 'batchSkipShownDone' || journeyToast.dataset.toastKey === 'batchSuggestionTags' || journeyToast.dataset.toastKey === 'batchUndoDone')) {
    const tags = journeyToast.dataset.toastKey === 'batchSkipShownDone'
        ? (acceptedSuggestionNote?.kind === 'ignored' || !Array.isArray(suggestionJourney?.ids) ? '' : batchTagKeepCopy({ ...suggestionTagFacts(suggestionJourney.ids), skipped: true }))
        : batchTagKeepCopy(suggestionTagFacts(journeyToast.dataset.toastKey === 'batchUndoDone' ? (batchMoveResult?.placements || []).map(item => item.bookmarkId) : (batchMoveResult?.appliedIds || [])));
    const decision = journeyToast.dataset.toastKey === 'batchSkipShownDone' && acceptedSuggestionNote?.kind === 'ignored'
      ? [suggestionMetaLine(metadata[acceptedSuggestionNote.id], { moved: false, ignored: true }), ignoredSuggestionCopy()]
      : journeyToast.dataset.toastKey === 'batchSuggestionTags' && acceptedSuggestionNote?.kind === 'accepted'
        ? [acceptedSuggestionCopy()]
        : [];
    journeyToast.textContent = [suggestionJourneyCopy(), tags, ...decision].filter(Boolean).join(' ');
  }
  if (journeyToast && !journeyToast.hidden && (journeyToast.dataset.toastKey === 'exportSaved' || journeyToast.dataset.toastKey === 'exportUnconfirmed')) {
    const stamp = journeyToast.dataset.toastStamp;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (journeyToast.dataset.toastStamp === stamp) { journeyToast.hidden = true; toastAction = null; } }, 4000);
  }
  document.documentElement.dataset.languageSave = '1';
  const languageSave = chrome.storage.local.set({ language: next }).then(() => {
    const savedToast = $('#toast');
    if (savedToast && (savedToast.dataset.storageRetry === 'language' || String(savedToast.dataset.storageFailure || '').endsWith(':language'))) {
      savedToast.hidden = true;
      delete savedToast.dataset.storageFailure;
      delete savedToast.dataset.storageRetry;
    }
    if (heldSettingsLine) {
      const status = $('#semantic-status');
      if (status && !status.dataset.detail) {
        status.dataset.detail = heldSettingsLine;
        status.dataset.live = '1';
        status.dataset.hold = '1';
      }
      try {
        const rewritten = semanticStatusFromDetail(JSON.parse(status?.dataset.detail || 'null'));
        if (rewritten && status) status.textContent = rewritten;
      } catch { /* keep the line already shown */ }
    }
    if (language !== next) return;
    const statusNode = $('#protection-status');
    const chosenId = $('#protected-folder')?.value || '';
    const boxesDiffer = chosenId && protectionChecksDiffer(currentProtectionChecks(), protectionChecksFor(chosenId));
    if (protectionDraft && boxesDiffer) showProtectionDraftStatus(statusNode?.dataset.draftPeer === '1');
    else if (statusNode?.dataset.state === 'peer') showProtectionPeerStatus();
    else if (statusNode?.dataset.state === 'saved' || statusNode?.dataset.state === 'cleared' || statusNode?.dataset.state === 'all') showProtectionStatus(statusNode.dataset.state === 'all' ? 'all' : statusNode.dataset.state === 'saved', { folderId: statusNode.dataset.folderId || '' });
    else restoreProtectionStatus();
    if (languageChoice === next) noteLanguageChoice('');
    if (view === 'organize' || view === 'inbox') showBatchResult();
  }).catch(async error => {
    if (languageChoice !== next) return;
    noteLanguageChoice(previous);
    language = previous;
    try { await translate(); } catch { /* the failure line still names the language */ }
    if (heldFailure) {
      const node = $('#toast');
      if (node) {
        node.dataset.storageFailure = heldFailure;
        node.hidden = false;
        rewriteStorageFailureToast();
      }
      return;
    }
    markStorageFailure(error, 'language', 'language');
  });
  languageSave.finally(() => {
    delete document.documentElement.dataset.languageSave;
    if (language !== next) return;
    const statusNode = $('#protection-status');
    const chosenId = $('#protected-folder')?.value || '';
    const boxesDiffer = chosenId && protectionChecksDiffer(currentProtectionChecks(), protectionChecksFor(chosenId));
    if (protectionDraft && boxesDiffer) showProtectionDraftStatus(statusNode?.dataset.draftPeer === '1');
    else if (statusNode?.dataset.state === 'peer') showProtectionPeerStatus();
    else if (statusNode?.dataset.state === 'saved' || statusNode?.dataset.state === 'cleared' || statusNode?.dataset.state === 'all') showProtectionStatus(statusNode.dataset.state === 'all' ? 'all' : statusNode.dataset.state === 'saved', { folderId: statusNode.dataset.folderId || '' });
  });
}
$('#language-toggle').addEventListener('click', () => { switchLanguage(); });
$('#theme-choice')?.addEventListener('change', () => {
  const control = $('#theme-choice');
  const next = storedTheme(control?.value);
  const previous = storedTheme(document.documentElement.dataset.theme || 'system');
  applyTheme(next);
  chrome.storage.local.set({ theme: next }).catch(error => {
    applyTheme(previous);
    pendingStorageRetry = { kind: 'theme', value: next };
    markStorageFailure(error, 'theme', 'theme');
  });
});
$('#toggle-search').addEventListener('click',()=>toggleSearch());
$('#check-links').addEventListener('click',()=>{ if (controller) return toast(t('healthAlreadyRunning')); return checkLinks().catch(()=>{ $('#check-links').disabled=false; $('#stop-check').disabled=true; controller=null; toast(t('checkError')); }); });
$('#stop-check').addEventListener('click',()=>controller?.abort());
$('#run-ai').addEventListener('click',()=>runAi().catch(()=>toast(t('aiError'))));
$('#revoke-bookmarks').addEventListener('click',async()=>{
  if(analysisController || semanticActive || aiSingleActive || controller || operationActive) return;
  if(!(await confirmAction({ title: t('confirmRevoke'), titleKey: 'confirmRevoke' }))) return;
  try{
    try{await chrome.scripting.unregisterContentScripts({ids:['bookmark-search']});}catch{}
    searchEnabled = false;
    searchReminderActive = false;
    await chrome.storage.local.set({searchEnabled:false});
    paintSearchToggle();
    await chrome.permissions.remove({permissions:['bookmarks']});
    const scopeSelect = $('#scope-select');
    if (scopeSelect) {
      scopeSelect.value = 'all';
      delete scopeSelect.dataset.pendingScope;
    }
    await chrome.storage.local.set({ libraryScope: 'all' });
    toast(t('revoked', { page: guidePageName('library') }), { key: 'revoked' });
    await refresh();
    showView('library');
  }catch{toast(t('grantError'));}
});
function exportCountPhrase(value, noun) {
  const count = Number(value) || 0;
  return language === 'zh' ? String(count) : englishCount(count, noun);
}
function exportSavedCopy(kind, args) {
  if (kind === 'html' || kind === 'unconfirmed') {
    args = { ...args, bookmarks: exportCountPhrase(args.bookmarks, 'bookmark'), folders: exportCountPhrase(args.folders, 'folder') };
  }
  if (kind === 'html') {
    return t('metaBookmarkExport', args);
  }
  if (kind === 'unconfirmed') return t('exportUnconfirmed', args);
  if (kind === 'csv') {
    const bookmarks = Number(args.bookmarks) || 0;
    const phrase = language === 'zh' ? String(bookmarks) : englishCount(bookmarks, 'bookmark');
    return t('metaBookmarkCsv', { ...args, bookmarks: phrase });
  }
  if (kind === 'data') return t('metaExport', args);
  return '';
}
function downloadExport(filename, blob, message, saved) {
  const url = URL.createObjectURL(blob);
  const anchor = el('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  const savedLine = () => (saved ? exportSavedCopy(saved.kind, { ...saved, file: filename }) : message).replaceAll('{file}', filename);
  const savedToast = () => toast(savedLine(), saved ? { key: 'exportSaved', args: { ...saved, file: filename } } : undefined);
  const unconfirmedLine = () => {
    if (saved?.kind !== 'html') return t('exportUnconfirmed', { file: filename });
    return exportSavedCopy('unconfirmed', { ...saved, file: filename });
  };
  const reveal = () => {
    URL.revokeObjectURL(url);
    savedToast();
  };
  if (!chrome.downloads?.search) return setTimeout(reveal, 0);
  const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  setTimeout(() => {
    chrome.downloads.search({ filenameRegex: escaped + '$', orderBy: ['-startTime'], limit: 5 }).then(items => {
      URL.revokeObjectURL(url);
      const node = $('#toast');
      let currentFile = '';
      try { currentFile = JSON.parse(node?.dataset.toastArgs || '{}').file || ''; } catch { currentFile = ''; }
      const sameSaved = node && !node.hidden && node.dataset.toastKey === 'exportSaved' && currentFile === filename;
      const named = (Array.isArray(items) ? items : []).filter(item => String(item?.filename || '').endsWith(filename));
      if (exportDownloadSaved(named)) {
        if (!sameSaved) savedToast();
      } else toast(unconfirmedLine(), { key: 'exportUnconfirmed', args: { ...(saved?.kind === 'html' ? saved : {}), file: filename } });
    }).catch(() => {
      URL.revokeObjectURL(url);
      toast(unconfirmedLine(), { key: 'exportUnconfirmed', args: { ...(saved?.kind === 'html' ? saved : {}), file: filename } });
    });
  }, 700);
}
$('#export-data').addEventListener('click',async()=>{
  const data = await chrome.storage.local.get(EXPORT_KEYS);
  const exportedAt = new Date();
  const payload = buildExportPayload(data, exportedAt);
  const counts = exportSectionCounts(data, payload);
  const bad = counts.omittedBad || {};
  const dataArgs = {
    notes: counts.notes,
    summaries: counts.summaries,
    tags: counts.tags,
    checks: counts.checks,
    activity: counts.activity,
    rules: counts.rules,
    profiles: counts.profiles,
    omitted: counts.omitted,
    badNotes: bad.notes || 0,
    partialNotes: bad.partialNotes || 0,
    badChecks: bad.checks || 0,
    badActivity: bad.activity || 0,
    badRules: bad.rules || 0,
    badProfiles: bad.profiles || 0,
    badAnalysis: bad.analysis || 0,
  };
  downloadExport(extensionDataExportFilename(exportedAt), new Blob([serializeExportPayload(payload)], { type: 'application/json' }), t('metaExport', dataArgs), { kind: 'data', ...dataArgs });
});
function reportImportFault(kind, extra = {}) {
  rememberImportView();
  if (!importSettingsSnapshot) importSettingsSnapshot = viewSettingsSnapshot();
  const total = hasBookmarkPermission ? allBookmarks.length : (importNotice?.change?.total || 0);
  const report = {
    added: kind === 'partial' ? Math.max(0, Number(extra.written) || 0) : 0,
    removed: 0,
    sameAddress: 0,
    addedFolders: kind === 'partial' && Array.isArray(extra.addedFolderIds) ? extra.addedFolderIds.length : 0,
    sameFolderName: 0,
    total,
    fault: kind === 'empty' || kind === 'read' || kind === 'large' || kind === 'partial' ? kind : 'bad-format',
    written: kind === 'partial' ? Math.max(0, Number(extra.written) || 0) : 0,
    addedIds: kind === 'partial' && Array.isArray(extra.addedIds) ? extra.addedIds.filter(id => typeof id === 'string') : [],
    addedFolderIds: kind === 'partial' && Array.isArray(extra.addedFolderIds) ? extra.addedFolderIds.filter(id => typeof id === 'string') : [],
    settings: importSettingsSnapshot,
    at: Date.now(),
  };
  importReportStamp = report.at;
  applyImportReport(report, { announce: true });
  chrome.storage.local.set({ importReport: report }).catch(() => {});
}
function importCancelCopy() {
  const known = hasBookmarkPermission || importNotice?.change;
  const count = hasBookmarkPermission ? allBookmarks.length : (importNotice?.change?.total || 0);
  const phrase = language === 'zh' ? `${count} 条` : englishCount(count, 'bookmark');
  const guide = wholeLibraryHasNoBookmarks() ? `${emptyLibraryGuideCopy()} ` : '';
  const rest = !known
    ? (language === 'zh'
      ? '没有选文件，所以没有导入。还没允许访问书签，所以这里还没有书签计数。空文件、不是书签文件、读不了的文件和超过 8 MB 的文件会另外说明。'
      : 'No file was chosen, so nothing was imported. Bookmark access is still off, so this page has no library count yet. An empty file, a file that is not bookmarks, a file that cannot be read, and a file larger than 8 MB are named separately.')
    : (language === 'zh'
      ? `没有选文件，所以没有导入。书签计数还是 ${phrase}。空文件、不是书签文件、读不了的文件和超过 8 MB 的文件会另外说明。`
      : `No file was chosen, so nothing was imported. The library count stays ${phrase}. An empty file, a file that is not bookmarks, a file that cannot be read, and a file larger than 8 MB are named separately.`);
  return `${guide}${rest}`;
}
function emptyLibraryImportCopy() {
  return importCancelCopy();
}
const IMPORT_TEXT_LIMIT = 8 * 1024 * 1024;
function chosenImportText(file, knownSize = Number(file?.size)) {
  const oversized = Number.isFinite(knownSize) && knownSize > IMPORT_TEXT_LIMIT;
  if (oversized) return Promise.reject(new Error('large'));
  if (file && typeof file.text === 'function') {
    return Promise.resolve(file.text()).then(value => {
      if (String(value ?? '').length > IMPORT_TEXT_LIMIT) throw new Error('large');
      return value;
    });
  }
  if (file && typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then(buffer => {
      if (buffer.byteLength > IMPORT_TEXT_LIMIT) throw new Error('large');
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    });
  }
  return Promise.reject(new Error('unreadable'));
}
async function readChosenImport(file) {
  if (!file) return;
  const size = Number(file.size);
  if (Number.isFinite(size) && size > IMPORT_TEXT_LIMIT) {
    reportImportFault('large');
    return;
  }
  let text = '';
  try { text = await chosenImportText(file, size); }
  catch (error) {
    reportImportFault(error?.message === 'large' ? 'large' : 'read');
    return;
  }
  if (text.length > IMPORT_TEXT_LIMIT) {
    reportImportFault('large');
    return;
  }
  const kind = classifyBookmarkImportText(text);
  if (kind === 'empty' || kind === 'bad-format') {
    importSourceText = text;
    reportImportFault(kind);
    return;
  }
  importSourceText = text;
  onBookmarkImportBegan();
  if (hasBookmarkPermission) {
    try { await appendNetscapeBookmarks(text); }
    catch (error) {
      const landed = error?.importLanded;
      const written = Number(landed?.written);
      if (Number.isInteger(written) && written > 0) {
        importSourceText = '';
        bookmarkImportRefresh = false;
        importBeganAtStamp = 0;
        importSnapshot = null;
        await refresh({ reportImport: false });
        reportImportFault('partial', landed);
        return;
      }
    }
  }
  onBookmarkImportEnded();
}
async function appendNetscapeBookmarks(text) {
  const tree = await chrome.bookmarks.getTree();
  const root = tree?.[0];
  const bar = (root?.children || []).find(item => item.id === '1') || (root?.children || [])[0];
  if (!bar?.id) return { written: 0, addedIds: [], addedFolderIds: [] };
  const doc = new DOMParser().parseFromString(String(text), 'text/html');
  let written = 0;
  const addedIds = [];
  const addedFolderIds = [];
  for (const description of [...doc.querySelectorAll('dd')]) {
    const folder = description.previousElementSibling;
    const list = description.nextElementSibling;
    if (folder?.tagName === 'DT' && folder.querySelector('h3') && list?.tagName === 'DL' && !folder.querySelector('dl')) folder.append(list);
  }
  const rootList = [...doc.querySelectorAll('dl')].find(list => !list.parentElement?.closest('dl')) || doc.querySelector('dl');
  if (!rootList) return;
  const fileDate = node => {
    const raw = Number(node?.getAttribute?.('add_date'));
    return Number.isInteger(raw) && raw >= 0 ? raw * 1000 : undefined;
  };
  const fileModified = node => {
    const raw = Number(node?.getAttribute?.('last_modified'));
    return Number.isInteger(raw) && raw >= 0 ? raw * 1000 : undefined;
  };
  const walk = async (list, parentId) => {
    for (const item of list.children) {
      if (item.tagName !== 'DT') continue;
      const folder = [...item.children].find(child => child.tagName === 'H3');
      const link = [...item.children].find(child => child.tagName === 'A');
      const nested = [...item.children].find(child => child.tagName === 'DL');
      if (folder) {
        let created;
        try {
          const props = { parentId, title: folder.textContent || '' };
          const added = fileDate(folder);
          const modified = fileModified(folder);
          if (added !== undefined) props.dateAdded = added;
          if (modified !== undefined) props.dateGroupModified = modified;
          created = await chrome.bookmarks.create(props);
        }
        catch (error) {
          error.importLanded = { written, addedIds: [...addedIds], addedFolderIds: [...addedFolderIds] };
          throw error;
        }
        if (created?.id) addedFolderIds.push(created.id);
        if (nested && created?.id) await walk(nested, created.id);
      } else if (link) {
        const url = (link.getAttribute('href') || '').trim();
        if (/^https?:\/\//i.test(url)) {
          let created;
          try { const title = link.textContent || '';
          const props = { parentId, title: title.trim() ? title : '', url };
          const added = fileDate(link);
          const modified = fileModified(link);
          if (added !== undefined) props.dateAdded = added;
          if (modified !== undefined) props.dateGroupModified = modified;
          created = await chrome.bookmarks.create(props); }
          catch (error) {
            error.importLanded = { written, addedIds: [...addedIds], addedFolderIds: [...addedFolderIds] };
            throw error;
          }
          if (created?.id) {
            written += 1;
            addedIds.push(created.id);
          }
        }
      }
    }
  };
  try { await walk(rootList, bar.id); }
  catch (error) {
    if (!error.importLanded) error.importLanded = { written, addedIds: [...addedIds], addedFolderIds: [...addedFolderIds] };
    throw error;
  }
  return { written, addedIds, addedFolderIds };
}
function installImportPicker() {
  const host = $('#export-bookmarks')?.parentElement;
  if (!host || $('#import-bookmarks')) return;
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.id = 'import-bookmarks-file';
  picker.accept = '.html,.htm,text/html';
  picker.hidden = true;
  picker.addEventListener('change', () => {
    const [file] = picker.files || [];
    picker.value = '';
    if (!file) {
      const empty = wholeLibraryHasNoBookmarks();
      toast(importCancelCopy(), empty ? { key: 'emptyLibraryGuide' } : { key: 'importCancel' });
      return;
    }
    readChosenImport(file);
  });
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button subtle';
  button.id = 'import-bookmarks';
  button.dataset.i18n = 'importBookmarks';
  button.textContent = t('importBookmarks');
  button.addEventListener('click', () => {
    const offered = window.__bookmarkImportOffer;
    if (offered && typeof offered.text === 'string') {
      readChosenImport({ text: async () => offered.text, size: offered.size });
      return;
    }
    if (offered && typeof offered.file === 'object') {
      readChosenImport(offered.file);
      return;
    }
    const explainCancel = () => {
      const empty = wholeLibraryHasNoBookmarks();
      toast(importCancelCopy(), empty ? { key: 'emptyLibraryGuide' } : { key: 'importCancel' });
    };
    const explainBlocked = () => {
      const count = hasBookmarkPermission ? allBookmarks.length : (importNotice?.change?.total || 0);
      const phrase = language === 'zh' ? `${count} 条` : englishCount(count, 'bookmark');
      toast(t('importPickerBlocked', { count: phrase }), { key: 'importPickerBlocked', args: { count: phrase } });
    };
    if (window.__bookmarkImportOffer === null || (!hasBookmarkPermission && wholeLibraryHasNoBookmarks())) {
      explainCancel();
      return;
    }
    try { picker.click(); }
    catch { explainBlocked(); }
  });
  host.append(picker, button);
}
installImportPicker();
function installCsvExport() {
  const host = $('#export-bookmarks')?.parentElement;
  if (!host || $('#export-bookmarks-csv')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button subtle';
  button.id = 'export-bookmarks-csv';
  button.dataset.i18n = 'exportBookmarksCsv';
  button.textContent = t('exportBookmarksCsv');
  button.addEventListener('click', () => {
    if (!hasBookmarkPermission) return toast(t('permissionMissing'));
    const scopeId = $('#scope-select').value;
    const csv = buildBookmarkCsv({ bookmarks: scopedBookmarks, folders: scopedFolders });
    const counts = bookmarkExportCounts(scopedBookmarks, scopedFolders, scopeId);
    const filename = bookmarkCsvFilename(new Date(), (scopeId || 'all') === 'all' ? '' : libraryScopeName());
    const csvArgs = { bookmarks: counts.bookmarks };
    downloadExport(filename, new Blob([csv], { type: 'text/csv' }), t('metaBookmarkCsv', csvArgs), { kind: 'csv', ...csvArgs });
  });
  $('#export-bookmarks').insertAdjacentElement('afterend', button);
}
installCsvExport();
$('#export-bookmarks').addEventListener('click',async()=>{
  if (!hasBookmarkPermission) return toast(t('permissionMissing'));
  const scopeId = $('#scope-select').value;
  const html = buildBookmarkHtml({ bookmarks: scopedBookmarks, folders: scopedFolders, scopeId });
  const counts = bookmarkExportCounts(scopedBookmarks, scopedFolders, scopeId);
  const filename = bookmarkExportFilename(new Date(), (scopeId || 'all') === 'all' ? '' : libraryScopeName());
  const htmlArgs = { bookmarks: counts.bookmarks, folders: counts.folders };
  downloadExport(filename, new Blob([html], { type: 'text/html' }), exportSavedCopy('html', htmlArgs), { kind: 'html', ...htmlArgs });
  const duplicateStatus = $('#duplicate-export-status');
  if (duplicateStatus) {
    const groups = findDuplicateGroups(scopedBookmarks);
    const count = groups.exact.length + groups.possible.length;
    const view = exportListFacts();
    duplicateStatus.dataset.groups = String(count);
    duplicateStatus.dataset.now = String(count);
    duplicateStatus.dataset.scope = String(view.scope);
    duplicateStatus.dataset.listed = String(view.listed);
    duplicateStatus.dataset.narrow = view.narrow;
    duplicateStatus.dataset.notes = String(exportScopeMetaCount());
    duplicateStatus.dataset.protected = String(exportScopeProtectedCount());
    const health = exportHealthFacts();
    duplicateStatus.dataset.broken = String(health.broken);
    duplicateStatus.dataset.marked = String(health.marked);
    duplicateStatus.dataset.sort = librarySortValue();
    duplicateStatus.dataset.pageContent = $('#analysis-page-content')?.checked ? '1' : '0';
    duplicateStatus.dataset.engines = selectedSearchEngineIds().join(',');
    duplicateStatus.hidden = false;
    duplicateStatus.textContent = exportSettingsStatus(count);
  }
});

function viewSettingsSnapshot() {
  return {
    language: language === 'zh' ? 'zh' : 'en',
    sort: librarySortValue(),
    engines: selectedSearchEngineIds().join(','),
    pageContent: $('#analysis-page-content')?.checked === true ? '1' : '0',
  };
}
function currentViewSettingsLabel(saved = null, { frozen = false } = {}) {
  const noted = $('#duplicate-export-status');
  const held = saved;
  const sort = held?.sort || (noted && !noted.hidden && noted.dataset.sort ? noted.dataset.sort : librarySortValue());
  const engines = held
    ? String(held.engines || '').split(',').filter(Boolean)
    : (noted && !noted.hidden && noted.dataset.engines !== undefined
      ? noted.dataset.engines.split(',').filter(Boolean)
      : selectedSearchEngineIds());
  const pageContent = held
    ? held.pageContent === '1'
    : (noted && !noted.hidden && noted.dataset.pageContent != null
      ? noted.dataset.pageContent === '1'
      : $('#analysis-page-content')?.checked === true);
  const zh = language === 'zh';
  const recorded = frozen && (held?.language === 'en' || held?.language === 'zh') ? held.language : (zh ? 'zh' : 'en');
  const sortName = zh
    ? (sort === 'title' ? '按标题' : sort === 'folder' ? '按目录' : '最近添加')
    : (sort === 'title' ? 'By title' : sort === 'folder' ? 'By folder' : 'Recently added');
  const engineName = engines.length ? engines.map(id => ({ google:'Google', bing:'Bing', ddg:'DuckDuckGo', baidu:'Baidu' }[id])).filter(Boolean).join(', ') : (zh ? '没有搜索引擎' : 'no search engines');
  const pageName = zh
    ? (pageContent ? '抓取网页正文开着' : '抓取网页正文关着')
    : (pageContent ? 'fetch page content is on' : 'fetch page content is off');
  const languageName = zh ? (recorded === 'zh' ? '中文' : '英文') : (recorded === 'zh' ? 'Chinese' : 'English');
  return zh
    ? `语言是${languageName}，排序是${sortName}，${pageName}，搜索引擎是 ${engineName}`
    : `Language is ${languageName}, sort is ${sortName}, ${pageName}, and search engines are ${engineName}`;
}
function exportScopeMetaCount() {
  return scopedBookmarks.filter(bookmark => {
    const extra = metadata[bookmark.id];
    const note = typeof extra?.note === 'string' && extra.note.trim();
    const tags = Array.isArray(extra?.tags) && extra.tags.some(tag => String(tag).trim());
    return note || tags;
  }).length;
}
function exportScopeProtectedCount() {
  return scopedBookmarks.filter(bookmark => hasRule(bookmark, 'protect')).length;
}
function exportHealthFacts(bookmarks = scopedBookmarks) {
  const brokenItems = bookmarks.filter(bookmark => readableHealthCheck(checks[bookmark.id]) && healthFilterKey(checks[bookmark.id]) === 'failed');
  return {
    broken: brokenItems.length,
    marked: brokenItems.filter(bookmark => isMarkedForRecheck(checks[bookmark.id])).length,
  };
}
function exportScopeGroupCount() {
  const groups = findDuplicateGroups(scopedBookmarks);
  return groups.exact.length + groups.possible.length;
}
function exportListFacts() {
  const query = $('#search-input')?.value.trim() || '';
  const recentOnly = Boolean($('#new-only')?.checked);
  const scope = scopedBookmarks.length;
  const searchAll = Boolean(query && !searchScopeOverride);
  const listed = query || recentOnly ? libraryListedPool().length : scope;
  const narrow = query && recentOnly && searchAll ? 'search-all-recent'
    : query && searchAll ? 'search-all'
    : query && recentOnly ? 'search-folder-recent'
    : query ? 'search-folder'
    : recentOnly ? 'recent'
    : 'none';
  return { scope, listed, narrow };
}
function exportFilterRelation() {
  const noted = $('#duplicate-export-status');
  const live = hasBookmarkPermission ? exportListFacts() : null;
  const scope = live ? live.scope : Number(noted?.dataset.scope || 0);
  const listed = live ? live.listed : Number(noted?.dataset.listed || 0);
  const narrow = live ? live.narrow : (noted?.dataset.narrow || 'none');
  const scopeCount = language === 'zh' ? `${scope} 条` : englishCount(scope, 'bookmark');
  const listedCount = language === 'zh' ? `${listed} 条` : englishCount(listed, 'bookmark');
  const folder = libraryScopeName();
  if (language === 'zh') {
    if (narrow === 'search-all-recent') return `搜索词在全部书签里找，再按授权后新添加收窄，列表列出 ${listedCount}。导出仍按正在看的「${folder}」写这 ${scopeCount}，不按列表。`;
    if (narrow === 'search-all') return `搜索词在全部书签里找，不限正在看的目录，列表列出 ${listedCount}。导出仍按正在看的「${folder}」写这 ${scopeCount}，不按列表。`;
    if (narrow === 'search-folder-recent') return `搜索词留在正在看的目录里，再按授权后新添加收窄，列表列出 ${listedCount}。导出仍按正在看的「${folder}」写这 ${scopeCount}，不按列表。`;
    if (narrow === 'search-folder') return `搜索词留在正在看的目录里，列表列出 ${listedCount}。导出仍按正在看的「${folder}」写这 ${scopeCount}，不按列表。`;
    if (narrow === 'recent') return `列表按授权后新添加列出 ${listedCount}。导出仍按正在看的「${folder}」写这 ${scopeCount}，不按列表。`;
    return `没有搜索词，也没有只看授权后新添加。导出和列表都是正在看的「${folder}」这 ${scopeCount}。`;
  }
  if (narrow === 'search-all-recent') return `The search word looks through every bookmark, then added-since-access narrows the list to ${listedCount}. Export still writes ${scopeCount} in “${folder}”, not the list.`;
  if (narrow === 'search-all') return `The search word looks through every bookmark, not only the folder you are looking at, and the list shows ${listedCount}. Export still writes ${scopeCount} in “${folder}”, not the list.`;
  if (narrow === 'search-folder-recent') return `The search word stays in the folder you are looking at, then added-since-access narrows the list to ${listedCount}. Export still writes ${scopeCount} in “${folder}”, not the list.`;
  if (narrow === 'search-folder') return `The search word stays in the folder you are looking at, and the list shows ${listedCount}. Export still writes ${scopeCount} in “${folder}”, not the list.`;
  if (narrow === 'recent') return `The list shows ${listedCount} for added-since-access. Export still writes ${scopeCount} in “${folder}”, not the list.`;
  return `No search word, and added-since-access is off. Export and the list are both ${scopeCount} in “${folder}”.`;
}
function rewriteExportDuplicateStatus() {
  const noted = $('#duplicate-export-status');
  if (!noted || noted.hidden || noted.dataset.groups == null) return;
  if (hasBookmarkPermission) {
    const view = exportListFacts();
    noted.dataset.now = String(exportScopeGroupCount());
    noted.dataset.scope = String(view.scope);
    noted.dataset.listed = String(view.listed);
    noted.dataset.narrow = view.narrow;
  }
  noted.textContent = exportSettingsStatus(Number(noted.dataset.groups));
}
function exportSettingsStatus(count) {
  const noted = $('#duplicate-export-status');
  const notes = noted && !noted.hidden && noted.dataset.notes != null ? Number(noted.dataset.notes) : exportScopeMetaCount();
  const protectedCount = noted && !noted.hidden && noted.dataset.protected != null ? Number(noted.dataset.protected) : exportScopeProtectedCount();
  const broken = noted && !noted.hidden && noted.dataset.broken != null ? Number(noted.dataset.broken) : (hasBookmarkPermission ? exportHealthFacts().broken : 0);
  const marked = noted && !noted.hidden && noted.dataset.marked != null ? Number(noted.dataset.marked) : (hasBookmarkPermission ? exportHealthFacts().marked : 0);
  const now = noted && !noted.hidden && noted.dataset.now != null ? Number(noted.dataset.now) : (hasBookmarkPermission ? exportScopeGroupCount() : count);
  const settings = currentViewSettingsLabel();
  const relation = t('exportFilterRelation', { relation: exportFilterRelation() });
  return `${t('exportDuplicatesUnchanged', {
    count: language === 'zh' ? count : englishCount(count, 'group'),
    now: language === 'zh' ? now : englishCount(now, 'group'),
    notes: language === 'zh' ? notes : englishCount(notes, 'bookmark'),
    protected: language === 'zh' ? protectedCount : englishCount(protectedCount, 'bookmark'),
    broken,
    brokenMark: language === 'zh' ? '条' : (broken === 1 ? 'mark' : 'marks'),
    marked,
  })} ${settings}. ${relation}`;
}
function analysisStillRunning(job) {
  const readable = storedAnalysisJob(job);
  return Boolean(readable && (readable.pending?.length || readable.processing?.length));
}
function peerWorkLine(changes) {
  const analysis = changes.analysisJob?.newValue;
  const readable = storedAnalysisJob(analysis);
  const index = changes.semanticProgress?.newValue;
  if (index && index.status === 'running') {
    return language === 'zh'
      ? `另一页正在建立索引。${semanticProgressLine(index, language)}这一页不会接着建，也不会发送。`
      : `Another page is building the index. ${semanticProgressLine(index, language)} This page does not continue it and sends nothing.`;
  }
  if (readable && (readable.pending?.length || readable.processing?.length)) {
    return language === 'zh'
      ? `另一页有分析任务。${analysisProgressLine(readable)}这一页不会接着分析，也不会发送。`
      : `Another page has an analysis job. ${analysisProgressLine(readable)} This page does not continue it and sends nothing.`;
  }
  return '';
}
function peerDetail(node) {
  try { return JSON.parse(node?.dataset.peerDetail || '{}') || {}; }
  catch { return {}; }
}
function peerClearLine() {
  const recount = hasBookmarkPermission ? ` ${clearRecountLine()}` : '';
  return language === 'zh'
    ? `另一页清除了插件数据。笔记、标签、摘要、检查结果、操作记录和按意思找的索引都没了。书签、目录规则和已保存的配置还在。这一页不会接着发送。${recount}`
    : `Another page cleared the extension data. Notes, tags, summaries, check results, activity and the search-by-meaning index are gone. Bookmarks, folder rules and saved setups are still here. This page does not go on to send anything.${recount}`;
}
function peerIndexGoneLine() {
  return language === 'zh'
    ? '另一页删掉了当前这个地址和模型的本地索引。别的模型的索引还在。笔记、记录和目录规则都还在。这一页不会接着建立，也不会发送。'
    : 'Another page deleted the local index for the address and model filled in now. An index for another model stays. Notes, activity and folder rules are still here. This page does not continue the index and sends nothing.';
}
function showPeerWork(changes) {
  const line = peerWorkLine(changes);
  if (!line) return false;
  const node = $('#semantic-status');
  if (!node || semanticActive) return true;
  const detail = peerDetail(node);
  if (changes.semanticProgress?.newValue) detail.index = changes.semanticProgress.newValue;
  else if ('semanticProgress' in changes) delete detail.index;
  if (changes.analysisJob?.newValue) detail.analysis = storedAnalysisJob(changes.analysisJob.newValue);
  else if ('analysisJob' in changes) delete detail.analysis;
  delete detail.clear;
  delete detail.indexGone;
  node.dataset.peer = '1';
  node.dataset.live = '1';
  node.dataset.peerDetail = JSON.stringify(detail);
  node.textContent = line;
  return true;
}
function storedValueCleared(key, value) {
  const cleared = CLEARED_STORAGE_STATE[key];
  if (Array.isArray(cleared)) return Array.isArray(value) && value.length === 0;
  if (cleared && typeof cleared === 'object') return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;
  return value == null;
}
function looksLikeDataClear(changes) {
  return Object.keys(CLEARED_STORAGE_STATE).every(key => key in changes && storedValueCleared(key, changes[key]?.newValue));
}
function showPeerClear() {
  const node = $('#semantic-status');
  if (!node || semanticActive || localDataClear) return;
  node.dataset.peer = '1';
  node.dataset.live = '1';
  node.dataset.peerDetail = JSON.stringify({ clear: true });
  node.textContent = peerClearLine();
}
async function confirmPeerIndexGone() {
  if (localIndexClear || localDataClear || semanticActive) return;
  const baseUrl = $('#ai-endpoint')?.value.trim() || '';
  const model = $('#embedding-model')?.value.trim() || '';
  if (!baseUrl || !model) return;
  let store;
  try {
    store = await createIndexedDBSemanticStore();
    const saved = await getSemanticIndexState({ store, baseUrl, model });
    if (!saved.state) showPeerIndexGone();
  } catch { /* a missing read is not proof the other page deleted the index */ }
  finally { store?.close(); }
}
function showPeerIndexGone() {
  const node = $('#semantic-status');
  if (!node || semanticActive || localDataClear || localIndexClear || node.dataset.localIndex === '1') return;
  const baseUrl = $('#ai-endpoint')?.value.trim() || '';
  const model = $('#embedding-model')?.value.trim() || '';
  if (!baseUrl || !model) return;
  node.dataset.peer = '1';
  node.dataset.live = '1';
  node.dataset.peerDetail = JSON.stringify({ indexGone: true });
  node.textContent = peerIndexGoneLine();
}
function rewritePeerWork() {
  const node = $('#semantic-status');
  if (!node || node.dataset.peer !== '1') return;
  const detail = peerDetail(node);
  if (detail.clear) { node.textContent = peerClearLine(); return; }
  const line = peerWorkLine({
    semanticProgress: detail.index ? { newValue: detail.index } : undefined,
    analysisJob: detail.analysis ? { newValue: detail.analysis } : undefined,
  });
  if (line) { node.textContent = line; return; }
  if (detail.indexGone) node.textContent = peerIndexGoneLine();
}
function notePeerProtection(changes) {
  if (!('protectionRules' in changes) || localDataClear) return;
  const node = $('#protection-status');
  if (node?.dataset.localSave === '1') {
    delete node.dataset.localSave;
    return;
  }
  const selected = $('#protected-folder')?.value;
  if (protectionDraft && protectionDraft.id === selected) { showProtectionDraftStatus(true); return; }
  showProtectionPeerStatus();
}
function onStoredViewChanged(changes, area) {
  if (area !== 'local') return;
  const keys = Object.keys(changes);
  const watched = ['language', 'librarySort', 'newOnly', 'libraryScope', 'searchEngines', 'analysisPageContent', 'emptyFolderActions', 'metadata', 'history', 'checks', 'semanticRevision', 'protectionRules', 'profiles', 'analysisJob', 'semanticProgress', 'importReport', REVIEW_TEMPLATE_KEY, LOCAL_PRESET_KEY];
  if (!keys.some(key => watched.includes(key))) return;
  const runningOnly = keys.every(key => key === 'semanticProgress' || key === 'analysisJob');
  const analysisSettled = 'analysisJob' in changes && analysisStillRunning(changes.analysisJob.oldValue) && !analysisStillRunning(changes.analysisJob.newValue);
  const indexSettled = 'semanticRevision' in changes;
  if (looksLikeDataClear(changes) && !semanticActive) showPeerClear();
  else if (!semanticActive && $('#semantic-status')?.dataset.peer === '1' && peerDetail($('#semantic-status')).clear && !localDataClear) rewritePeerWork();
  else if ('semanticRevision' in changes && !('semanticProgress' in changes) && changes.semanticRevision.newValue !== changes.semanticRevision.oldValue) pendingPeerIndex = true;
  notePeerProtection(changes);
  const node = $('#semantic-status');
  const detail = peerDetail(node);
  if (!peerWorkLine(changes) && node?.dataset.peer === '1' && !detail.clear && !detail.indexGone && ('semanticProgress' in changes || 'analysisJob' in changes)) {
    delete node.dataset.peer;
    delete node.dataset.live;
    delete node.dataset.peerDetail;
  }
  if ('importReport' in changes && changes.importReport.newValue?.at !== importReportStamp) applyImportReport(changes.importReport.newValue);
  if (runningOnly && !analysisSettled && !indexSettled && showPeerWork(changes)) return;
  showPeerWork(changes);
  if (pageBusyForRefresh() && keys.every(key => key === 'importReport' || key === 'language')) {
    followStoredView().then(() => refresh({ keepTarget: true })).catch(() => {});
    return;
  }
  if (keys.length === 1 && keys[0] === 'libraryScope') return;
  scheduleBookmarkRefresh(false);
}
function subscribeViewChanges() {
  if (chrome.storage?.onChanged?.addListener && !chrome.storage.onChanged.hasListener?.(onStoredViewChanged)) {
    chrome.storage.onChanged.addListener(onStoredViewChanged);
  }
  const began = chrome.bookmarks?.onImportBegan;
  if (began?.addListener && !began.hasListener?.(onBookmarkImportBegan)) began.addListener(onBookmarkImportBegan);
  const imported = chrome.bookmarks?.onImportEnded;
  if (imported?.addListener && !imported.hasListener?.(onBookmarkImportEnded)) imported.addListener(onBookmarkImportEnded);
}
function subscribeBookmarkChanges() {
  subscribeViewChanges();
  const events = [chrome.bookmarks?.onCreated, chrome.bookmarks?.onChanged, chrome.bookmarks?.onMoved, chrome.bookmarks?.onRemoved];
  for (const event of events) {
    if (!event?.addListener || event.hasListener?.(scheduleBookmarkRefresh)) continue;
    event.addListener(() => scheduleBookmarkRefresh(false));
  }
}
function onBookmarkImportBegan() {
  importBeganAtStamp = Date.now();
  clearImportView();
  rememberImportView();
  importSettingsSnapshot = viewSettingsSnapshot();
  const known = (allBookmarks || []).length || (lastKnownBookmarks || []).length;
  const sourceBookmarks = (allBookmarks || []).length ? allBookmarks : (lastKnownBookmarks || []);
  const sourceFolders = (allFolders || []).length ? allFolders : (lastKnownFolders || []);
  if (!known && !sourceFolders.length) {
    importSnapshot = null;
    return;
  }
  importSnapshot = {
    bookmarks: sourceBookmarks.map(item => ({ id: item.id, url: item.url })),
    folders: sourceFolders.map(item => ({ id: item.id, parentId: item.parentId, title: item.title || '', path: item.path || '' })),
  };
}
function bookmarkImportBaseline() {
  if (importSnapshot) return importSnapshot;
  return {
    bookmarks: (allBookmarks || []).map(item => ({ id: item.id, url: item.url })),
    folders: (allFolders || []).map(item => ({ id: item.id, parentId: item.parentId, title: item.title || '' })),
  };
}
window.__bookmarkImportBegan = onBookmarkImportBegan;
function onBookmarkImportEnded() {
  clearTimeout(refreshTimer);
  bookmarkImportRefresh = true;
  const gate = window.__bookmarkImportRefreshGate;
  const run = () => refresh({ reportImport: true }).catch(()=>toast(t('permissionMissing')));
  if (gate && typeof gate.then === 'function') gate.then(run, run);
  else run();
}
let bookmarkImportRefresh = false;
let importBeganAtStamp = 0;
let importSnapshot = null;
let importSettingsSnapshot = null;
let importViewHeld = null;
let lastKnownBookmarks = [];
let lastKnownFolders = [];
let importReportStamp = 0;
let importSourceText = '';
function pageBusyForRefresh() {
  if (confirmInFlight && !$('#action-confirm') && !$('#health-confirm')) confirmInFlight = false;
  return Boolean($('#action-confirm') || operationActive || analysisController || semanticActive || aiSingleActive || controller || editingOperation || confirmInFlight || noteDraftsOpen() || $('#health-confirm'));
}
function rewriteOpenImportCopy() {
  if (!importNotice) return;
  deniedImportLine();
  if (!hasBookmarkPermission) return;
  const marked = [...importedBookmarkIds()].filter(id => allBookmarks.some(item => item.id === id) && newBookmarkSet.has(id)).length;
  const line = bookmarkImportCopy(importNotice.change, marked);
  for (const id of ['import-notice', 'duplicate-import-notice', 'health-import-notice']) {
    const node = document.getElementById(id);
    if (node) node.textContent = line;
  }
}
async function followStoredView() {
  const kept = await chrome.storage.local.get({ language, librarySort: 'recent', newOnly: false, libraryScope: 'all', theme: 'system', searchEngines: ['google', 'bing'], analysisPageContent: false });
  const previous = language;
  const storedViewLanguage = storedLanguage(kept.language, language);
  if (languageChoice) language = languageChoice;
  else if ((document.documentElement.dataset.languageSave === '1' || languageChoice) && (previous === 'en' || previous === 'zh')) language = previous;
  else language = storedViewLanguage;
  const sortControl = $('#library-sort');
  if (sortControl) sortControl.value = appliedLibrarySort = storedLibrarySort(kept.librarySort);
  const newOnlyControl = $('#new-only');
  if (newOnlyControl) newOnlyControl.checked = kept.newOnly === true;
  applyStoredLibraryScope(kept.libraryScope);
  applyTheme(kept.theme);
  const engines = storedSearchEngines(kept.searchEngines);
  for (const id of SEARCH_ENGINE_IDS) {
    const box = $(`#engine-${id}`);
    if (box) box.checked = engines.includes(id);
  }
  const pageContent = $('#analysis-page-content');
  if (pageContent) pageContent.checked = kept.analysisPageContent === true;
  if (language !== previous) await translate();
  document.querySelectorAll('.confirm-dialog').forEach(dialog => {
    if (dialog.dataset.confirmLive) rewriteLiveConfirm(dialog);
    else translateConfirmDialog(dialog);
  });
}
function scheduleBookmarkRefresh(reportImport = false) {
  if (reportImport) bookmarkImportRefresh = true;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(()=>{
    if (pageBusyForRefresh()) {
      followStoredView().catch(()=>{});
      return scheduleBookmarkRefresh(bookmarkImportRefresh);
    }
    const report = bookmarkImportRefresh;
    if (report) bookmarkImportRefresh = false;
    refresh({ reportImport: report }).catch(()=>toast(t('permissionMissing')));
  },400);
}
function carriedLibraryQuery() {
  try {
    const text = new URL(location.href).searchParams.get('q') || '';
    return text.trim().slice(0, 500);
  } catch {
    return '';
  }
}
function applyCarriedLibraryQuery() {
  const text = carriedLibraryQuery();
  const field = $('#search-input');
  if (!text || !field || field.value.trim()) return;
  field.value = text;
  displayLimit = 50;
  folderLimit = 50;
  searchScopeOverride = false;
  searchStartedScope = null;
}

function savablePageUrl(value) {
  try {
    const page = new URL(String(value || ''));
    if (page.protocol !== 'http:' && page.protocol !== 'https:') return '';
    if (page.username || page.password) return '';
    return page.href;
  } catch { return ''; }
}
function quickAddRoot() {
  return document.getElementById('quick-add');
}
function folderChoices() {
  return allFolders.filter(folder => folder.id !== '0' && !folder.url);
}
function fillQuickAddFolders(selected) {
  const select = document.getElementById('quick-add-folder');
  if (!select) return;
  const current = selected || select.value;
  select.replaceChildren();
  for (const folder of folderChoices()) {
    const option = document.createElement('option');
    option.value = folder.id;
    option.textContent = folder.path || folder.title || folder.id;
    select.append(option);
  }
  const choice = [...select.options].some(option => option.value === current)
    ? current
    : (select.options[1]?.value || select.options[0]?.value || '');
  if (choice) select.value = choice;
}
async function readCurrentPage() {
  let tab = window.testActiveTab || null;
  if (!tab) {
    try {
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      tab = active || null;
    } catch { tab = null; }
  }
  const title = String(tab?.title || '').trim().slice(0, 300);
  const raw = String(tab?.url || '');
  return { title, raw, url: savablePageUrl(raw) };
}
async function renderQuickAdd() {
  const root = quickAddRoot();
  if (!root) return;
  const heading = document.getElementById('quick-add-page');
  const status = document.getElementById('quick-add-status');
  const address = document.getElementById('quick-add-url');
  const title = document.getElementById('quick-add-title');
  const save = document.getElementById('quick-add-save');
  const folder = document.getElementById('quick-add-folder');
  if (!hasBookmarkPermission) {
    root.hidden = true;
    return;
  }
  const page = await readCurrentPage();
  root.hidden = false;
  fillQuickAddFolders(folder?.value);
  if (heading) heading.textContent = page.title;
  if (address) address.textContent = page.raw;
  if (!page.raw) {
    root.hidden = true;
    return;
  }
  if (!page.url) {
    if (status) status.textContent = t('quickAddBlocked');
    if (title) { title.value = page.title; title.disabled = true; }
    if (save) save.disabled = true;
    if (folder) folder.disabled = true;
    return;
  }
  const saved = allBookmarks.some(item => item.url === page.url);
  if (status) status.textContent = saved ? t('quickAddSaved') : t('quickAddMissing');
  if (title && document.activeElement !== title) title.value = page.title;
  if (title) title.disabled = false;
  if (save) save.disabled = !folderChoices().length;
  if (folder) folder.disabled = false;
}
async function saveQuickAdd() {
  const page = await readCurrentPage();
  if (!page.url) return;
  if (allBookmarks.some(item => item.url === page.url)) {
    toast(t('quickAddDuplicate'));
    await renderQuickAdd();
    return;
  }
  const title = document.getElementById('quick-add-title')?.value.trim().slice(0, 300) || page.title || page.url;
  const parentId = document.getElementById('quick-add-folder')?.value;
  const parent = folderMap.get(parentId);
  if (!parent) return;
  await chrome.bookmarks.create({ parentId, title, url: page.url });
  await refresh();
  toast(t('quickAddDone', { folder: parent.title || parent.path || '' }));
  await renderQuickAdd();
}
function cancelQuickAdd() {
  const title = document.getElementById('quick-add-title');
  const page = window.testActiveTab || {};
  if (title) title.value = String(page.title || '').trim().slice(0, 300);
  toast(t('quickAddCanceled'));
}
function installQuickAdd() {
  if (!quickAddRoot() || document.getElementById('quick-add-save')?.dataset.bound === '1') return;
  const save = document.getElementById('quick-add-save');
  const cancel = document.getElementById('quick-add-cancel');
  if (!save || !cancel) return;
  save.dataset.bound = '1';
  save.addEventListener('click', () => { saveQuickAdd().catch(() => toast(t('permissionMissing'))); });
  cancel.addEventListener('click', () => cancelQuickAdd());
}

chrome.storage.local.get({ language, librarySort: 'recent', newOnly: false, libraryScope: 'all', theme: 'system' }).then(result => {
  applyCarriedLibraryQuery();
  applyTheme(result.theme);
  if (!languageChoice) language = storedLanguage(result.language, language);
  const sortControl = $('#library-sort');
  if (sortControl) sortControl.value = appliedLibrarySort = storedLibrarySort(result.librarySort);
  const newOnlyControl = $('#new-only');
  if (newOnlyControl) newOnlyControl.checked = result.newOnly === true;
  applyStoredLibraryScope(result.libraryScope);
  installQuickAdd();
  translate();
  return refresh();
}).then(async () => {
  subscribeViewChanges();
  if (await chrome.permissions.contains({ permissions: ['bookmarks'] })) subscribeBookmarkChanges();
}).catch(() => toast(t('permissionMissing')));
