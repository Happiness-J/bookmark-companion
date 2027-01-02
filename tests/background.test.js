import test from 'node:test';
import assert from 'node:assert/strict';

let listener;
let enabled = true;
let granted = true;
let protectionRules = {};
let searchEngines = ['google','bing'];
let uiLanguage = 'en';
const omnibox = {changed:null, entered:null, started:null, defaults:[]};
const tree = [{ id:'0', children:[{ id:'1', title:'Library', children:[
  {id:'a',parentId:'1',title:'Open guide',url:'https://example.com/guide'},
  {id:'b',parentId:'1',title:'Private guide',url:'https://example.com/guide?token=secret'},
  {id:'c',parentId:'1',title:'Private credentials guide',url:'https://user:password@example.com/guide'},
  {id:'d',parentId:'1',title:'Local guide',url:'file:///some/path'},
  {id:'e',parentId:'1',title:'Fragment guide',url:'https://example.com/guide#access_token=secret'}
]}]}];
globalThis.chrome = {
  runtime:{id:'extension-id',getURL:path=>path,getContexts:async filter=>extensionContexts.filter(context=>{
    const types = filter?.contextTypes;
    const urls = filter?.documentUrls;
    if (types && !types.includes(context.contextType)) return false;
    if (urls && !urls.includes(context.documentUrl)) return false;
    return true;
  }),onInstalled:{addListener(callback){installedListener=callback;}},onMessage:{addListener(callback){listener=callback;}}},
  action:{onClicked:{addListener(callback){actionClicked=callback;}}},
  omnibox:{
    onInputChanged:{addListener(callback){omnibox.changed=callback;}},
    onInputEntered:{addListener(callback){omnibox.entered=callback;}},
    onInputStarted:{addListener(callback){omnibox.started=callback;}},
    setDefaultSuggestion(suggestion){omnibox.defaults.push(suggestion);}
  },
  i18n:{getUILanguage:()=>uiLanguage},
  permissions:{contains:async()=>granted,onRemoved:{addListener(){}}},
  storage:{onChanged:{addListener(){}},local:{get:async defaults=>({...defaults,searchEnabled:enabled,metadata:{},protectionRules,searchEngines}),set:async values=>{storedUpdates.push(values);},remove:async()=>{},setAccessLevel:async()=>{}}},
  bookmarks:{getTree:async()=>tree},
  scripting:{unregisterContentScripts:async()=>{}},
  tabs:{
    create:async options=>{ const tab = {id:nextTabId++, windowId:1, ...options}; created.push(tab); return tab; },
    update:async (tabId, properties)=>{
      if (!created.some(item => item.id === tabId) && !extensionContexts.some(item => item.tabId === tabId && item.tabId !== 404)) throw new Error('No tab with id');
      tabUpdates.push({tabId, properties});
      return {id:tabId, ...properties};
    },
    get:async tabId=>{
      const tab = created.find(item => item.id === tabId);
      if (!tab) throw new Error('No tab with id');
      return tab;
    }
  },
  windows:{update:async (windowId, properties)=>{ windowUpdates.push({windowId, properties}); return {id:windowId, ...properties}; }}
};
const created = [];
const tabUpdates = [];
const windowUpdates = [];
const extensionContexts = [];
let nextTabId = 10;
const storedUpdates = [];
let actionClicked;
let installedListener;
await import('../src/background.js');
chrome.runtime.onInstalled._emit = detail => installedListener(detail);
const sender = {id:'extension-id',url:'https://www.google.com/search?q=guide'};
function request(message, from = sender) {
  return new Promise(resolve => { const asyncResponse = listener(message, from, resolve); if (!asyncResponse) resolve(undefined); });
}

test('search page exposes only HTTP(S) results without URL credentials or query parameters',async()=>{
  const response = await request({type:'SEARCH_PAGE',query:'guide',links:[
    {url:'https://example.com/guide'}, {url:'https://example.com/guide?token=secret'}, {url:'https://example.com/guide#different'}
  ]});
  assert.deepEqual(response.results.map(item=>item.id),['a']);
  assert.deepEqual(response.bookmarkedUrls,['https://example.com/guide']);
  assert(!JSON.stringify(response).includes('secret'));
});

test('protected folders hide all descendant bookmarks from search pages',async()=>{
  protectionRules = {'1':{noSearch:true}};
  const response = await request({type:'SEARCH_PAGE',query:'guide',links:[{url:'https://example.com/guide'}]});
  assert.deepEqual(response.results,[]); assert.deepEqual(response.bookmarkedUrls,[]);
  protectionRules = {};
});

test('sender cannot request a different query',async()=>{
  assert.equal((await request({type:'SEARCH_PAGE',query:'private'})).error,'Invalid query');
});

test('long queries match in full and preserve exact link and privacy filtering',async()=>{
  const query = `guide ${'longword'.repeat(30)} finalword`;
  const pageUrl = new URL('https://www.google.com/search');
  pageUrl.searchParams.set('q', query);
  const from = {id:'extension-id',url:pageUrl.href};
  const item = {id:'long',parentId:'1',title:query,url:'https://example.com/long-guide'};
  const children = tree[0].children[0].children;
  children.push(item);
  try {
    const links = [
      {url:item.url}, {url:`${item.url}?token=secret`}, {url:`${item.url}#fragment`},
      {url:'https://example.com/long-guide-extra'}
    ];
    const response = await request({type:'SEARCH_PAGE',query,links},from);
    assert.deepEqual(response.results.map(result=>result.id),['long']);
    assert.deepEqual(response.bookmarkedUrls,[item.url]);
    assert.equal((await request({type:'SEARCH_PAGE',query:query.slice(0,200),links},from)).error,'Invalid query');
    assert.equal((await request({type:'SEARCH_PAGE',query:`${query}x`,links},from)).error,'Invalid query');
    assert(!JSON.stringify(response).includes('secret'));
  } finally { children.pop(); }
});

test('search page compares complete decoded queries for every supported engine',async()=>{
  const query = `guide ${'a'.repeat(210)} + 中文`;
  const previousEngines = searchEngines;
  searchEngines = ['google','bing','ddg','baidu'];
  try {
    for (const [base,param] of [
      ['https://www.google.com/search','q'], ['https://www.bing.com/search','q'],
      ['https://duckduckgo.com/','q'], ['https://www.baidu.com/s','wd']
    ]) {
      const pageUrl = new URL(base);
      pageUrl.searchParams.set(param,query);
      const from = {id:'extension-id',url:pageUrl.href};
      const response = await request({type:'SEARCH_PAGE',query,links:[{url:'https://example.com/guide'}]},from);
      assert.deepEqual(response.results,[],base);
      assert.deepEqual(response.bookmarkedUrls,['https://example.com/guide'],base);
      assert.equal((await request({type:'SEARCH_PAGE',query:query.slice(0,-1)},from)).error,'Invalid query',base);
    }
  } finally { searchEngines = previousEngines; }
});

test('oversized and malformed queries are rejected explicitly without truncating',async()=>{
  const query = 'x'.repeat(8193);
  const pageUrl = new URL('https://www.google.com/search');
  pageUrl.searchParams.set('q',query);
  assert.equal((await request({type:'SEARCH_PAGE',query}, {id:'extension-id',url:pageUrl.href})).error,'Query too long');
  const limitQuery = query.slice(0,8192);
  pageUrl.searchParams.set('q',limitQuery);
  const result = await request({type:'SEARCH_PAGE',query:limitQuery}, {id:'extension-id',url:pageUrl.href});
  assert.deepEqual(result.results,[]);
  assert.equal((await request({type:'SEARCH_PAGE',query:null})).error,'Invalid query');
});

test('unapproved senders and disabled permission are rejected',async()=>{
  assert.equal((await request({type:'SEARCH_PAGE',query:'guide'}, {id:'other',url:sender.url})).error,'Invalid sender');
  assert.equal((await request({type:'SEARCH_PAGE',query:'guide'}, {id:'extension-id',url:'https://evil.example/search?q=guide'})).error,'Invalid sender');
  searchEngines=['bing'];
  assert.equal((await request({type:'SEARCH_PAGE',query:'guide'})).error,'Disabled');
  searchEngines=['google','bing'];
  enabled=false;
  assert.equal((await request({type:'SEARCH_PAGE',query:'guide'})).error,'Disabled');
  enabled=true; granted=false;
  assert.equal((await request({type:'SEARCH_PAGE',query:'guide'})).error,'Need bookmark access');
  granted=true;
  assert.equal(await request({type:'UNKNOWN'}),undefined);
});

function suggestFor(text) {
  return new Promise(resolve => { omnibox.changed(text, resolve); });
}

test('omnibox default suggestion says what Enter will do', async () => {
  omnibox.started();
  assert.deepEqual(omnibox.defaults.at(-1), {description:'Type keywords to search bookmarks'});
  uiLanguage = 'zh';
  omnibox.started();
  assert.deepEqual(omnibox.defaults.at(-1), {description:'输入关键词搜索书签'});
  uiLanguage = 'en';

  granted = false;
  assert.deepEqual(await suggestFor('guide'), []);
  assert.equal(omnibox.defaults.at(-1).description, 'Bookmark access is required. Press Enter to open Bookmark Companion and allow it');
  uiLanguage = 'zh';
  assert.deepEqual(await suggestFor('guide'), []);
  assert.equal(omnibox.defaults.at(-1).description, '需要先允许访问书签。按回车打开 Bookmark Companion 去授权');
  uiLanguage = 'en';
  granted = true;

  assert.deepEqual(await suggestFor('   '), []);
  assert.equal(omnibox.defaults.at(-1).description, 'Type keywords to search bookmarks');
  uiLanguage = 'zh';
  assert.deepEqual(await suggestFor(''), []);
  assert.equal(omnibox.defaults.at(-1).description, '输入关键词搜索书签');
  uiLanguage = 'en';

  const matches = await suggestFor('guide');
  assert.equal(matches[0].content, 'e');
  assert.equal(matches[0].description, 'Fragment guide');
  assert.equal(omnibox.defaults.at(-1).description, 'Press Enter to open the first match: Fragment guide');
  const many = [];
  const children = tree[0].children[0].children;
  for (let index = 0; index < 6; index += 1) {
    const item = {id:`extra-${index}`, parentId:'1', title:`Guide extra ${index}`, url:`https://example.com/guide-extra-${index}`};
    children.push(item);
    many.push(item);
  }
  try {
    const limited = await suggestFor('guide');
    assert.equal(limited.length, 5);
    assert.equal(omnibox.defaults.at(-1).description, 'Showing 5 of 9. Press Enter to open the first: Fragment guide. Open Bookmark Companion to see the rest');
    uiLanguage = 'zh';
    await suggestFor('guide');
    assert.equal(omnibox.defaults.at(-1).description, '只列出 5 条，一共 9 条。按回车打开第一条：Fragment guide。其余的到 Bookmark Companion 里看');
    uiLanguage = 'en';
  } finally {
    for (const item of many) children.splice(children.indexOf(item), 1);
  }
  uiLanguage = 'zh';
  await suggestFor('guide & <notes>');
  assert.equal(omnibox.defaults.at(-1).description, '没有匹配的书签。按回车打开 Bookmark Companion，并在那里搜索');
  uiLanguage = 'en';
  await suggestFor('a & b <c>');
  assert.equal(omnibox.defaults.at(-1).description, 'No matching bookmarks. Press Enter to open Bookmark Companion and search this there');
});

test('omnibox escapes suggestion titles the same way as the default row', async () => {
  const item = {id:'xml', parentId:'1', title:'A & B <C>', url:'https://example.com/xml-guide'};
  const children = tree[0].children[0].children;
  children.push(item);
  try {
    const matches = await suggestFor('xml');
    assert.equal(matches[0].description, 'A &amp; B &lt;C&gt;');
    assert.equal(omnibox.defaults.at(-1).description, 'Press Enter to open the first match: A &amp; B &lt;C&gt;');
  } finally { children.pop(); }
});

test('accepting a bookmark id still opens that bookmark and keeps search protections', async () => {
  created.length = 0;
  await omnibox.entered('a');
  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'https://example.com/guide');
  created.length = 0;
  protectionRules = {'1':{noSearch:true}};
  await omnibox.entered('a');
  assert.deepEqual(created, []);
  assert.equal(omnibox.defaults.at(-1).description, 'This bookmark stays hidden. It was not opened.');
  uiLanguage = 'zh';
  await omnibox.entered('a');
  assert.deepEqual(created, []);
  assert.equal(omnibox.defaults.at(-1).description, '这条书签保持隐藏，没有打开。');
  uiLanguage = 'en';
  protectionRules = {};
  created.length = 0;
  await omnibox.entered('b');
  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'https://example.com/guide?token=secret');
  created.length = 0;
  await omnibox.entered('d');
  assert.deepEqual(created, []);
});

test('a shorter word stays out of search pages and the address bar', async () => {
  const pageUrl = new URL('https://www.google.com/search');
  pageUrl.searchParams.set('q', 'gude');
  const page = await request({type:'SEARCH_PAGE', query:'gude'}, {id:'extension-id', url:pageUrl.href});
  assert.deepEqual(page.results, []);
  const suggestions = await suggestFor('gude');
  assert.deepEqual(suggestions, []);
  assert.equal(omnibox.defaults.at(-1).description, 'No matching bookmarks. Press Enter to open Bookmark Companion and search this there');
  const fullUrl = new URL('https://www.google.com/search');
  fullUrl.searchParams.set('q', 'guide');
  const full = await request({type:'SEARCH_PAGE', query:'guide'}, {id:'extension-id', url:fullUrl.href});
  assert.equal(full.results[0].id, 'a');
});

test('accepting the typed query opens the first match or the extension page', async () => {
  created.length = 0;
  await omnibox.entered('Open guide');
  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'https://example.com/guide');
  created.length = 0;
  await omnibox.entered('guide');
  assert.equal(created[0].url, 'https://example.com/guide#access_token=secret');
  created.length = 0;
  await omnibox.entered('zzzz-no-match');
  assert.equal(created.length, 1);
  const opened = new URL(created[0].url, 'chrome-extension://extension-id/');
  assert.equal(opened.pathname.endsWith('index.html'), true);
  assert.equal(opened.searchParams.get('q'), 'zzzz-no-match');
  created.length = 0;
  granted = false;
  await omnibox.entered('guide');
  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'index.html');
  granted = true;
});

test('toolbar click opens the full page and does not open a popup', async () => {
  created.length = 0;
  tabUpdates.length = 0;
  windowUpdates.length = 0;
  extensionContexts.length = 0;
  await actionClicked();
  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'index.html');
  assert.deepEqual(tabUpdates, []);
});

test('a second toolbar click focuses the open app page instead of opening another', async () => {
  created.length = 0;
  tabUpdates.length = 0;
  windowUpdates.length = 0;
  extensionContexts.length = 0;
  await actionClicked();
  const opened = created[0];
  extensionContexts.push({contextType:'TAB', documentUrl:'index.html', tabId:opened.id, windowId:4, frameId:0});
  await actionClicked();
  assert.equal(created.length, 1);
  assert.deepEqual(tabUpdates, [{tabId:opened.id, properties:{active:true}}]);
  assert.deepEqual(windowUpdates, [{windowId:4, properties:{focused:true}}]);
});

test('a closed app page opens again, and a search query still opens a new page', async () => {
  created.length = 0;
  tabUpdates.length = 0;
  windowUpdates.length = 0;
  extensionContexts.length = 0;
  extensionContexts.push({contextType:'TAB', documentUrl:'index.html?old=1', tabId:99, windowId:2, frameId:0});
  await actionClicked();
  assert.equal(created.length, 0);
  assert.deepEqual(tabUpdates.at(-1), {tabId:99, properties:{active:true}});
  assert.deepEqual(windowUpdates.at(-1), {windowId:2, properties:{focused:true}});
  extensionContexts.length = 0;
  await omnibox.entered('zzzz-no-match');
  assert.equal(created.length, 1);
  const opened = new URL(created.at(-1).url, 'chrome-extension://extension-id/');
  assert.equal(opened.searchParams.get('q'), 'zzzz-no-match');
  created.length = 0;
  extensionContexts.push({contextType:'TAB', documentUrl:opened.href, tabId:100, windowId:8, frameId:0});
  await omnibox.entered('still-missing');
  assert.equal(created.length, 1);
  assert.equal(new URL(created.at(-1).url, 'chrome-extension://extension-id/').searchParams.get('q'), 'still-missing');
});

test('a missing remembered app tab falls back to a new page', async () => {
  created.length = 0;
  tabUpdates.length = 0;
  windowUpdates.length = 0;
  extensionContexts.length = 0;
  extensionContexts.push({contextType:'TAB', documentUrl:'index.html', tabId:404, windowId:3, frameId:0});
  await actionClicked();
  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'index.html');
});

test('a damaged engine list or note store disables the page instead of throwing', async () => {
  const previousEngines = searchEngines;
  searchEngines = 'google';
  try {
    const response = await request({type:'SEARCH_PAGE',query:'guide',links:[{url:'https://example.com/guide'}]});
    assert.equal(response.error, 'Disabled');
  } finally { searchEngines = previousEngines; }
});

test('a damaged rule list does not throw and still hides a valid folder rule', async () => {
  const previousRules = protectionRules;
  protectionRules = ['protect'];
  try {
    const broken = await request({type:'SEARCH_PAGE',query:'guide',links:[{url:'https://example.com/guide'}]});
    assert.deepEqual(broken.results.map(item => item.id), ['a']);
  } finally { protectionRules = previousRules; }
  protectionRules = { '1': { noSearch: true }, broken: 'yes' };
  try {
    const hidden = await request({type:'SEARCH_PAGE',query:'guide',links:[{url:'https://example.com/guide'}]});
    assert.deepEqual(hidden.results, []);
    assert.deepEqual(hidden.bookmarkedUrls, []);
  } finally { protectionRules = previousRules; }
});

test('an update marks the next open and does not open a tab or change bookmarks', async () => {
  const before = created.length;
  chrome.runtime.onInstalled._emit({ reason: 'update' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(storedUpdates.at(-1), { upgradeNotice: 'update' });
  assert.equal(created.length, before);
});

test('a fresh install opens the options page and does not mark an update', async () => {
  const before = storedUpdates.length;
  chrome.runtime.onInstalled._emit({ reason: 'install' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(created.at(-1).url, 'index.html');
  assert.equal(storedUpdates.length, before);
});

test('the action shortcut avoids the browser bookmark accelerator', async () => {
  const { readFile } = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  const command = manifest.commands._execute_action;
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(command.description, 'Open Bookmark Companion');
  assert.equal(command.suggested_key.default, 'Alt+Shift+U');
  assert.equal(command.suggested_key.mac, 'MacCtrl+Shift+U');
  assert.equal(JSON.stringify(manifest).includes('Alt+Shift+B'), false);
});

test('the extension version matches package.json and package-lock.json', async () => {
  const { readFile } = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});
