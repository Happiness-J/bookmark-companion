import test from 'node:test';
import assert from 'node:assert/strict';

let listener;
let enabled = true;
let granted = true;
let protectionRules = {};
let searchEngines = ['google','bing'];
const tree = [{ id:'0', children:[{ id:'1', title:'Library', children:[
  {id:'a',parentId:'1',title:'Open guide',url:'https://example.com/guide'},
  {id:'b',parentId:'1',title:'Private guide',url:'https://example.com/guide?token=secret'},
  {id:'c',parentId:'1',title:'Private credentials guide',url:'https://user:password@example.com/guide'},
  {id:'d',parentId:'1',title:'Local guide',url:'file:///some/path'},
  {id:'e',parentId:'1',title:'Fragment guide',url:'https://example.com/guide#access_token=secret'}
]}]}];
globalThis.chrome = {
  runtime:{id:'extension-id',getURL:path=>path,onInstalled:{addListener(){}},onMessage:{addListener(callback){listener=callback;}}},
  action:{onClicked:{addListener(){}}},
  omnibox:{onInputChanged:{addListener(){}},onInputEntered:{addListener(){}}},
  permissions:{contains:async()=>granted,onRemoved:{addListener(){}}},
  storage:{onChanged:{addListener(){}},local:{get:async defaults=>({...defaults,searchEnabled:enabled,metadata:{},protectionRules,searchEngines}),setAccessLevel:async()=>{}}},
  bookmarks:{getTree:async()=>tree},
  scripting:{unregisterContentScripts:async()=>{}},
  tabs:{create:async()=>{}}
};
await import('../src/background.js');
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
  assert.equal((await request({type:'SEARCH_PAGE',query:'guide'})).error,'Disabled');
  granted=true;
  assert.equal(await request({type:'UNKNOWN'}),undefined);
});
