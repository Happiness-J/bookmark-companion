import { bookmarkUrl, flattenBookmarks, normalizeUrl, searchBookmarks } from './core.js';
import { expandedRules } from './protection.js';

const SEARCH_HOSTS = new Set(['www.google.com', 'www.bing.com', 'duckduckgo.com', 'www.baidu.com']);
const SEARCH_PATHS = new Map([['www.google.com','/search'],['www.bing.com','/search'],['duckduckgo.com','/'],['www.baidu.com','/s']]);
const SEARCH_ENGINE_IDS = new Map([['www.google.com','google'],['www.bing.com','bing'],['duckduckgo.com','ddg'],['www.baidu.com','baidu']]);
const SEARCH_MATCHES = ['https://www.google.com/*','https://www.bing.com/*','https://duckduckgo.com/*','https://www.baidu.com/*'];
// Bound work from a content script without silently truncating the page query.
const MAX_SEARCH_QUERY_LENGTH = 8192;
async function invalidateSearchPages() {
  try {
    const tabs = await chrome.tabs.query({url:SEARCH_MATCHES});
    await Promise.allSettled(tabs.filter(tab=>tab.id != null).map(tab=>chrome.tabs.sendMessage(tab.id,{type:'BOOKMARK_SEARCH_INVALIDATE'})));
  } catch { /* Search tabs without permission cannot receive a message. */ }
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if (area === 'local' && ['searchEnabled','searchEngines','protectionRules','metadata'].some(key=>key in changes)) invalidateSearchPages();
});
chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
  if (reason === 'update') chrome.storage.local.set({ upgradeNotice: 'update' });
});

for (const event of ['onCreated','onChanged','onMoved','onRemoved']) {
  try { chrome.bookmarks?.[event]?.addListener(invalidateSearchPages); } catch { /* Permission may not be granted. */ }
}
chrome.permissions.onRemoved.addListener(async permissions => {
  invalidateSearchPages();
  if (!permissions.permissions?.includes('bookmarks')) return;
  await chrome.storage.local.set({ searchEnabled: false });
  try { await chrome.scripting.unregisterContentScripts({ ids: ['bookmark-search'] }); } catch { /* Already unregistered. */ }
});

chrome.action.onClicked.addListener(() => openExtensionPage());

function omniboxLanguage() {
  let language = 'en';
  try { language = chrome.i18n.getUILanguage(); }
  catch { language = (typeof navigator !== 'undefined' && navigator.language) || 'en'; }
  return /^zh\b/i.test(language) ? 'zh' : 'en';
}
function escapeOmniboxXml(value) {
  return String(value ?? '').replace(/[<>&]/g, char => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[char]));
}
const OMNIBOX_COPY = {
  en: {
    start: 'Type keywords to search bookmarks',
    needPermission: 'Bookmark access is required. Press Enter to open Bookmark Companion and allow it',
    match: 'Press Enter to open the first match: {title}',
    none: 'No matching bookmarks. Press Enter to open Bookmark Companion and search this there',
    hidden: 'This bookmark stays hidden. It was not opened.',
    more: 'Showing 5 of {total}. Press Enter to open the first: {title}. Open Bookmark Companion to see the rest',
  },
  zh: {
    start: '输入关键词搜索书签',
    needPermission: '需要先允许访问书签。按回车打开 Bookmark Companion 去授权',
    match: '按回车打开第一条匹配：{title}',
    none: '没有匹配的书签。按回车打开 Bookmark Companion，并在那里搜索',
    hidden: '这条书签保持隐藏，没有打开。',
    more: '只列出 5 条，一共 {total} 条。按回车打开第一条：{title}。其余的到 Bookmark Companion 里看',
  }
};
function omniboxText(key, values) {
  let value = OMNIBOX_COPY[omniboxLanguage()][key];
  if (values) for (const [name, replacement] of Object.entries(values)) value = value.replaceAll(`{${name}}`, replacement);
  return escapeOmniboxXml(value);
}
function setOmniboxDefault(description) {
  try { chrome.omnibox.setDefaultSuggestion({description}); } catch { /* Omnibox may be inactive. */ }
}
async function omniboxMatches(query) {
  const {bookmarks,folders} = flattenBookmarks(await chrome.bookmarks.getTree());
  const stored = await chrome.storage.local.get({metadata:{},protectionRules:{}});
  const hidden = expandedRules(bookmarks,folders,stored.protectionRules,'noSearch');
  return {
    bookmarks, hidden,
    matches: searchBookmarks(query, bookmarks.filter(item => !hidden.has(item.id)), stored.metadata, 5, true),
    total: searchBookmarks(query, bookmarks.filter(item => !hidden.has(item.id)), stored.metadata, Number.MAX_SAFE_INTEGER, true).length
  };
}
function librarySearchUrl(query) {
  const base = chrome.runtime.getURL('index.html');
  const page = new URL(base, 'https://extension.invalid/');
  const text = String(query || '').trim().slice(0, 500);
  if (text) page.searchParams.set('q', text);
  if (/^[a-z][a-z0-9+.-]*:/i.test(base)) return page.href;
  return `${page.pathname.replace(/^\//, '')}${page.search}`;
}
function appPagePath(value) {
  const base = chrome.runtime.getURL('index.html');
  const origin = /^[a-z][a-z0-9+.-]*:/i.test(base) ? base : 'https://extension.invalid/index.html';
  try {
    return new URL(String(value || ''), origin).pathname.replace(/\/$/, '');
  } catch { return ''; }
}
function isAppPage(value) {
  const app = appPagePath(chrome.runtime.getURL('index.html'));
  const page = appPagePath(value);
  return Boolean(app) && page === app;
}
async function openExtensionPage(query) {
  const url = librarySearchUrl(query);
  if (!query) {
    try {
      const contexts = await chrome.runtime.getContexts({contextTypes: ['TAB']});
      const open = (contexts || []).find(context => isAppPage(context.documentUrl) && context.tabId >= 0);
      if (open) {
        try {
          await chrome.tabs.update(open.tabId, {active: true});
          if (open.windowId >= 0) await chrome.windows.update(open.windowId, {focused: true});
          return;
        } catch { /* The page closed between the lookup and the focus. */ }
      }
    } catch { /* A browser without this lookup opens a new tab. */ }
  }
  await chrome.tabs.create({url});
}
chrome.omnibox.onInputStarted.addListener(() => {
  setOmniboxDefault(omniboxText('start'));
});
chrome.omnibox.onInputChanged.addListener((text, suggest) => {
  (async () => {
    if (!(await chrome.permissions.contains({permissions:['bookmarks']}))) {
      setOmniboxDefault(omniboxText('needPermission'));
      return [];
    }
    if (!String(text || '').trim()) {
      setOmniboxDefault(omniboxText('start'));
      return [];
    }
    const {matches: results, total} = await omniboxMatches(text);
    const first = results[0];
    const description = !first
      ? omniboxText('none')
      : total > results.length
        ? omniboxText('more', {total, title: first.title})
        : omniboxText('match', {title: first.title});
    setOmniboxDefault(description);
    return results.map(item => ({content: item.id, description: escapeOmniboxXml(item.title)}));
  })().then(suggest).catch(() => suggest([]));
});
chrome.omnibox.onInputEntered.addListener(async text => {
  try {
    const granted = await chrome.permissions.contains({permissions:['bookmarks']});
    if (!granted) {
      await openExtensionPage();
      return;
    }
    const {bookmarks, hidden, matches} = await omniboxMatches(text);
    const selected = bookmarks.find(item => item.id === text);
    if (selected) {
      if (hidden.has(selected.id)) {
        setOmniboxDefault(omniboxText('hidden'));
        return;
      }
      const url = bookmarkUrl(selected.url);
      if (url) await chrome.tabs.create({url});
      return;
    }
    const first = matches[0];
    const url = bookmarkUrl(first?.url);
    if (url) await chrome.tabs.create({url});
    else await openExtensionPage(text);
  } catch { /* Bookmark may no longer exist. */ }
});

async function searchPage(message, sender) {
  let senderUrl;
  try { senderUrl = new URL(sender.url); } catch { return { error: 'Invalid sender' }; }
  if (sender.id !== chrome.runtime.id || !SEARCH_HOSTS.has(senderUrl.hostname) || senderUrl.protocol !== 'https:' || senderUrl.pathname !== SEARCH_PATHS.get(senderUrl.hostname)) return { error: 'Invalid sender' };
  const enabled = await chrome.storage.local.get({ searchEnabled: false, searchEngines: ['google','bing'], metadata: {}, protectionRules: {} });
  if (!(await chrome.permissions.contains({ permissions: ['bookmarks'] }))) return { error: 'Need bookmark access' };
  const engines = Array.isArray(enabled.searchEngines) ? enabled.searchEngines : [];
  const notes = enabled.metadata && typeof enabled.metadata === 'object' && !Array.isArray(enabled.metadata) ? enabled.metadata : {};
  const rules = enabled.protectionRules && typeof enabled.protectionRules === 'object' && !Array.isArray(enabled.protectionRules) ? enabled.protectionRules : {};
  if (enabled.searchEnabled !== true || !engines.includes(SEARCH_ENGINE_IDS.get(senderUrl.hostname))) return { error: 'Disabled' };
  const ownRules = {};
  for (const [id, own] of Object.entries(rules)) {
    if (!own || typeof own !== 'object' || Array.isArray(own)) continue;
    ownRules[id] = own;
  }
  const queryParam = senderUrl.hostname === 'www.baidu.com' ? 'wd' : 'q';
  const actualQuery = senderUrl.searchParams.get(queryParam) || '';
  if (typeof message.query !== 'string') return { error: 'Invalid query' };
  if (message.query.length > MAX_SEARCH_QUERY_LENGTH || actualQuery.length > MAX_SEARCH_QUERY_LENGTH) return { error: 'Query too long' };
  if (message.query !== actualQuery) return { error: 'Invalid query' };
  const query = message.query;
  const links = Array.isArray(message.links) ? message.links.slice(0, 100) : [];
  const { bookmarks, folders } = flattenBookmarks(await chrome.bookmarks.getTree());
  const hidden = expandedRules(bookmarks, folders, ownRules, 'noSearch');
  const bookmarksWithoutQuery = bookmarks.filter(bookmark => {
    try { const url = new URL(bookmark.url); return !hidden.has(bookmark.id) && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
  });
  const knownUrls = new Set(bookmarksWithoutQuery.map(bookmark => normalizeUrl(bookmark.url)).filter(Boolean));
  const bookmarkedUrls = [];
  for (const item of links) {
    if (typeof item?.url !== 'string' || item.url.length > 4096) continue;
    try {
      const parsed = new URL(item.url);
      const normalized = parsed.hash ? '' : normalizeUrl(item.url);
      if (normalized && knownUrls.has(normalized)) bookmarkedUrls.push(item.url);
    } catch { /* Invalid result link. */ }
  }
  const ranked = searchBookmarks(query, bookmarksWithoutQuery, notes, Number.MAX_SAFE_INTEGER, true);
  const results = ranked.slice(0, 5)
    .map(({ id, title, url, path }) => ({ id, title, url, folder: path }));
  return { results, bookmarkedUrls, total: ranked.length, shown: results.length };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'SEARCH_PAGE') return false;
  searchPage(message, sender).then(sendResponse).catch(() => sendResponse({ error: 'Unavailable' }));
  return true;
});
