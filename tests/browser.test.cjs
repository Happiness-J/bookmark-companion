const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { resolve, extname, sep } = require('node:path');

const { existsSync } = require('node:fs');
// Phase 1 item 2: prefer the playwright-core devDependency, then an explicit
// PLAYWRIGHT_CORE_PATH; prefer CHROME_PATH, then a local Chrome install.
const CHROME_CANDIDATES = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'];
function findChromeBinary() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return CHROME_CANDIDATES.find(path => existsSync(path)) || null;
}
function loadPlaywright() {
  try { return require('playwright-core'); } catch { /* fall through to env path */ }
  if (!process.env.PLAYWRIGHT_CORE_PATH) return null;
  try { return require(process.env.PLAYWRIGHT_CORE_PATH); } catch { return null; }
}
const playwright = loadPlaywright();
const chromePath = findChromeBinary();


function installPageDialog(page) {
  if (page.__pageDialog) return;
  page.__pageDialog = true;
  const queued = [];
  let busy = false;
  const pump = async () => {
    if (busy || !queued.length || !page.__dialogArmed) return;
    const dialog = page.locator('#action-confirm');
    if (!(await dialog.count().catch(() => 0))) return;
    busy = true;
    const item = queued[0].once ? queued.shift() : queued[0];
    let accepted = true;
    const message = await dialog.innerText().catch(() => '');
    const fake = {
      message: () => message,
      accept: () => { accepted = true; },
      dismiss: () => { accepted = false; },
    };
    try {
      const result = item.fn(fake);
      if (result && typeof result.then === 'function') await result;
      if (await dialog.count().catch(() => 0)) await clickConfirm(accepted);
    } catch {
      queued.unshift(item);
    } finally { busy = false; }
  };
  const timer = setInterval(() => { pump().catch(() => {}); }, 50);
  page.on('close', () => clearInterval(timer));
  const realOn = page.on.bind(page);
  const realOnce = page.once.bind(page);
  const realOff = page.off.bind(page);
  page.on = (event, handler) => {
    if (event !== 'dialog') return realOn(event, handler);
    queued.push({ fn: handler, once: false });
    page.__dialogArmed = true;
    return page;
  };
  page.once = (event, handler) => {
    if (event !== 'dialog') return realOnce(event, handler);
    queued.push({ fn: handler, once: true });
    page.__dialogArmed = true;
    return page;
  };
  page.off = (event, handler) => {
    if (event !== 'dialog') return realOff(event, handler);
    const index = queued.findIndex(item => item.fn === handler);
    if (index >= 0) queued.splice(index, 1);
    if (!queued.length) page.__dialogArmed = false;
    return page;
  };
  const realRemove = page.removeAllListeners.bind(page);
  page.removeAllListeners = event => {
    if (!event || event === 'dialog') { queued.splice(0, queued.length); page.__dialogArmed = false; }
    if (!event) return page;
    return event === 'dialog' ? page : realRemove(event);
  };
  const clickConfirm = async (accepted) => {
    const name = accepted ? /^(Continue|继续)$/ : /^(Not now|暂时不用)$/;
    const button = page.locator('#action-confirm').getByRole('button', { name });
    await button.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await page.locator('#action-confirm').count().catch(() => 0))) return;
      try {
        await button.click({ timeout: 4000 });
        return;
      } catch (error) {
        if (attempt === 2) throw error;
        await page.waitForTimeout(150);
      }
    }
  };
  page.clickConfirm = clickConfirm;
}

test('real browser UI with simulated Chrome APIs', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required (npm install; CHROME_PATH / PLAYWRIGHT_CORE_PATH override)', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    await context.addInitScript(() => {
      let granted = false;
      window.testGrant = value => { granted = value; };
      const data = {};
      const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
        {id:'2',title:'Test A',parentId:'1',children:[{id:'a',title:'Docs',url:'https://example.com/docs',parentId:'2',index:0},{id:'b',title:'Guide',url:'https://example.com/guide',parentId:'2',index:1}]},
        {id:'3',title:'Test B',parentId:'1',children:[{id:'c',title:'Tutorial',url:'https://example.com/tutorial',parentId:'3',index:0,dateAdded:Date.now()+10000}]}
      ]}]}];
      function locate(id, node = tree[0]) { if(node.id === id) return node; for(const child of node.children || []) { const found = locate(id,child); if(found) return found; } }
      const bookmarkListeners = new Map();
      window.testTree = tree; window.testData = data; window.testStorage = data; window.testRequests = [];
      if (!navigator.locks) {
        const waiters = new Map();
        navigator.locks = { request(name, options, callback) {
          const fn = typeof options === 'function' ? options : callback;
          const opts = typeof options === 'function' ? {} : (options || {});
          const queue = waiters.get(name) || Promise.resolve();
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          const next = queue.then(async () => {
            try { return await fn(opts.ifAvailable ? { name } : { name }); }
            finally { release(); }
          });
          waiters.set(name, gate);
          return next;
        } };
      }
      window.emitBookmark = type => { for (const listener of bookmarkListeners.get(type) || []) listener(); };
      const event = type => ({addListener(listener){if(!bookmarkListeners.has(type))bookmarkListeners.set(type,[]);bookmarkListeners.get(type).push(listener);},hasListener(listener){return (bookmarkListeners.get(type)||[]).includes(listener);}});
      window.fetch = async (url, options) => {
        window.testRequests.push({url,body:options?.body});
        if (url === 'https://ai.example/v1/embeddings' && window.holdNextEmbedding) {
          window.holdNextEmbedding = false;
          await new Promise(resolve => { window.releaseEmbedding = resolve; });
        }
        if (url === 'https://ai.example/v1/chat/completions') {
          const input=JSON.parse(JSON.parse(options.body).messages[1].content);
          return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(input.bookmarks.map(item=>({id:item.id,summary:'Synthetic result',tags:['test'],suggestedFolderId:null})))}}]}),{status:200,headers:{'content-type':'application/json'}});
        }
        if (url === 'https://ai.example/v1/embeddings') {
          const input=JSON.parse(options.body).input;
          return new Response(JSON.stringify({data:input.map((_,index)=>({index,embedding:[1,0.5]}))}),{status:200,headers:{'content-type':'application/json'}});
        }
        if (String(url).startsWith('https://example.com/')) return new Response('<html><head><title>Test page</title><meta name="description" content="Test page description"></head><body><p>Example article text</p></body></html>',{status:200,headers:{'content-type':'text/html; charset=utf-8'}});
        throw new Error('unexpected request');
      };
      window.chrome = {
        runtime:{getManifest:()=>({version:'9.9.9'})},
        permissions:{
          contains:async query=>{
            if (query?.permissions) return query.permissions.every(item => item==='bookmarks' ? granted : (window.testPermissions||[]).includes(item));
            if (query?.origins) return query.origins.every(item => (window.testOrigins||[]).includes(item));
            return granted;
          },
          getAll:async()=>({ permissions:[...(granted?['bookmarks']:[]), ...(window.testPermissions||[])], origins:[...(window.testOrigins||[])] }),
          request:async query=>{
            window.testPermissionRequests = window.testPermissionRequests || [];
            window.testPermissionRequests.push(query);
            if (window.permissionDecision === false) return false;
            if ((query?.permissions||[]).includes('bookmarks')) granted=true;
            window.testPermissions = [...new Set([...(window.testPermissions||[]), ...(query?.permissions||[])])];
            window.testOrigins = [...new Set([...(window.testOrigins||[]), ...(query?.origins||[])])];
            return true;
          },
          remove:async query=>{
            if (query?.permissions?.includes('bookmarks')) granted=false;
            return true;
          }
        },
        storage:{local:{get:async keys=>{ if(typeof keys === 'string') return keys in data ? {[keys]:data[keys]} : {}; if(Array.isArray(keys)) return Object.fromEntries(keys.filter(k=>k in data).map(k=>[k,data[k]])); return {...keys,...data}; },set:async values=>Object.assign(data,structuredClone(values))}},
        bookmarks:{onCreated:event('created'),onChanged:event('changed'),onMoved:event('moved'),onRemoved:event('removed'),onImportBegan:event('import-began'),onImportEnded:event('imported'),getTree:async()=>structuredClone(tree),getSubTree:async id=>[structuredClone(locate(id))],get:async id=>[structuredClone(locate(id))],getChildren:async id=>structuredClone(locate(id).children),move:async (id,dest)=>{const node=locate(id);if(!node) throw new Error('missing');const target=locate(dest.parentId);if(!target||target.url!==undefined) throw new Error('bad parent');let cursor=target;while(cursor){if(cursor.id===id) throw new Error('invalid destination');cursor=cursor.parentId?locate(cursor.parentId):null;}const from=locate(node.parentId);from.children=from.children.filter(item=>item.id!==id);node.parentId=dest.parentId;target.children=target.children||[];target.children.splice(dest.index ?? target.children.length,0,node);target.children.forEach((item,index)=>item.index=index);from.children.forEach((item,index)=>item.index=index);return structuredClone(node);},update:async (id,changes)=>{const node=locate(id);if(!node) throw new Error('missing');if(typeof changes.title==='string') node.title=changes.title;if(node.url!==undefined && typeof changes.url==='string') node.url=changes.url;return structuredClone(node);},removeTree:async id=>{const node=locate(id);if(!node||node.id==='0'||node.url!==undefined) throw new Error('not a folder');const from=locate(node.parentId);from.children=from.children.filter(item=>item.id!==id);from.children.forEach((item,index)=>item.index=index);},remove:async id=>{const node=locate(id);if(!node||node.url===undefined) throw new Error('not a bookmark');const from=locate(node.parentId);from.children=from.children.filter(item=>item.id!==id);from.children.forEach((item,index)=>item.index=index);},create:async props=>{const parent=locate(props.parentId);if(!parent||parent.url!==undefined) throw new Error('bad parent');const node={id:'created-'+Math.random().toString(16).slice(2),title:props.title||'',parentId:props.parentId,index:props.index ?? (parent.children||[]).length,dateAdded:Date.now()};if(props.url){node.url=props.url;node.dateAdded=Date.now();}else node.children=[];parent.children=parent.children||[];parent.children.splice(node.index,0,node);parent.children.forEach((item,index)=>item.index=index);return structuredClone(node);}},
        scripting:{getRegisteredContentScripts:async()=>window.testContentScripts||[],registerContentScripts:async scripts=>{window.testContentScripts=scripts;},unregisterContentScripts:async()=>{window.testContentScripts=[];}}
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').waitFor();
    // Before bookmark access, the welcome card stays and the stats stay empty
    // so a zero count is not mistaken for an empty collection. Each page still
    // says what it cannot read. Declining keeps the grant button available.
    assert.equal(await page.locator('#workspace').isVisible(), true);
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    assert.equal(await page.locator('#summary').textContent(), '');
    assert.match(await page.locator('#library-list').textContent(), /cannot read titles/);
    await page.locator('#decline-bookmarks').click();
    assert.match(await page.locator('#toast').textContent(), /You can continue on this page/);
    assert.match(await page.locator('#toast').textContent(), /same button on the welcome card/);
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    assert.equal(await page.locator('#grant-bookmarks').isVisible(), true);
    assert.match(await page.locator('#library-list').textContent(), /cannot read titles/);
    await page.evaluate(() => { window.permissionDecision = false; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('You can continue on this page'));
    const deniedNote = await page.locator('#bookmark-permission-note').textContent();
    assert.match(deniedNote, /stays empty/);
    assert.match(deniedNote, /Allow bookmark access/);
    assert.equal(await page.locator('#bookmark-permission-note').isVisible(), true);
    assert.match(await page.locator('#library-list').textContent(), /nothing was changed/);
    await page.locator('[data-view="organize"]').click();
    assert.match(await page.locator('#organize-list').textContent(), /Nothing was moved/);
    await page.locator('[data-view="duplicates"]').click();
    assert.match(await page.locator('#duplicates-list').textContent(), /Nothing was removed/);
    await page.locator('[data-view="health"]').click();
    assert.match(await page.locator('#health-list').textContent(), /no addresses are opened/);
    await page.locator('[data-view="inbox"]').click();
    assert.match(await page.locator('#inbox-list').textContent(), /none are listed/);
    assert.doesNotMatch(await page.locator('#inbox-list').textContent(), /Nothing needs review/);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').textContent(), /Nothing was changed/);
    assert.doesNotMatch(await page.locator('#activity-list').textContent(), /Nothing confirmed yet/);
    await page.locator('[data-view="settings"]').click();
    assert.match(await page.locator('#permission-status').textContent(), /cannot read them/);
    await page.locator('[data-view="library"]').click();
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.getByText('Tutorial', {exact:true}).first().waitFor();
    await page.locator('[data-view="duplicates"]').click();
    await page.evaluate(() => {
      window.__originalGetTree = window.chrome.bookmarks.getTree;
      window.chrome.bookmarks.getTree = async () => [{ id:'0', title:'', children:[{ id:'1', title:'Bookmarks bar', children:[{ id:'solo', title:'Only one', url:'https://example.com/only' }] }] }];
    });
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => document.querySelector('#duplicates-list')?.textContent.includes('No duplicates in this view.'));
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.querySelector('#duplicates-list')?.textContent.includes('这个范围里没有重复书签。'));
    await page.locator('#language-toggle').click();
    await page.evaluate(() => { window.chrome.bookmarks.getTree = window.__originalGetTree; });
    await page.locator('[data-view="library"]').click();
    await page.locator('#refresh-button').click();
    await page.getByText('Tutorial', {exact:true}).first().waitFor();
    await page.locator('#new-only').check();
    assert.equal(await page.getByText('Tutorial', {exact:true}).count(),1);
    assert.equal(await page.getByText('Docs', {exact:true}).count(),0);
    await page.locator('#search-input').fill('example.com');
    assert.equal(await page.getByText('Tutorial', {exact:true}).count(),1);
    assert.equal(await page.getByText('Docs', {exact:true}).count(),0);
    await page.locator('#search-input').fill('');
    await page.locator('#new-only').uncheck();
    await page.locator('#scope-select').selectOption('2');
    await page.waitForFunction(() => document.querySelector('#library-count').textContent.includes('Showing 2 of'));
    assert.equal(await page.getByText('Tutorial', {exact:true}).count(),0);
    await page.locator('#search-input').fill('Tutorial');
    await page.getByText('Tutorial',{exact:true}).first().waitFor();
    assert.equal(await page.evaluate(()=>window.testRequests.length),0);
    await page.locator('#search-input').fill('Test B');
    await page.locator('#library-list .bookmark-why', {hasText:'Matched folder'}).first().waitFor();
    await page.locator('#library-list').getByRole('button',{name:'Open folder'}).first().waitFor();
    await page.locator('#library-list').getByRole('button',{name:'Open folder'}).first().click();
    assert.equal(await page.locator('#scope-select').inputValue(),'3');
    assert.equal(await page.locator('#search-input').inputValue(),'');
    await page.evaluate(()=>{
      const parent=window.testTree[0].children[0];
      for(let i=0;i<55;i++) parent.children.push({id:`folder-${i}`,title:`Linux ${i}`,parentId:'1',children:[]});
      parent.children[2].children.push({id:'new-linux',title:'Linux added',url:'https://linux.example/',parentId:'folder-0',dateAdded:Date.now()});
      window.emitBookmark('created');
    });
    await page.locator('#search-input').fill('linux');
    await page.waitForFunction(()=>document.querySelector('#library-count').textContent.includes('55 folders'));
    assert.equal(await page.locator('#library-list').getByRole('button',{name:'Open folder'}).count(),50);
    await page.locator('#library-list').getByRole('button',{name:/Show more folders/}).click();
    assert.equal(await page.locator('#library-list').getByRole('button',{name:'Open folder'}).count(),55);
    await page.getByText('Linux added',{exact:true}).waitFor();
    await page.evaluate(()=>{const parent=window.testTree[0].children[0];parent.children=parent.children.filter(item=>!item.id.startsWith('folder-'));window.emitBookmark('removed');});
    await page.locator('#search-input').fill('');
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(()=>document.querySelector('#summary .stat-number').textContent === '3');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('3');
    await page.locator('#rule-protect').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('duplicate removal and link-check removal'));
    assert.match(await page.locator('#protection-card').innerText(), /not suggested for a move or a removal/);
    await page.locator('[data-view="organize"]').click();
    assert.equal(await page.locator('#organize-list .bookmark-row').filter({hasText:'Tutorial'}).count(),0);
    assert.match(await page.locator('#organize-list').innerText(), /Nothing to tidy/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#rule-protect').uncheck();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('no rule now'));
    assert.equal(await page.evaluate(() => window.testData.protectionRules['3']), undefined);
    await page.locator('#rule-noSearch').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => window.testData.protectionRules['3']?.noSearch === true);
    await page.locator('#rule-noSearch').uncheck();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => window.testData.protectionRules['3'] === undefined);
    await page.evaluate(() => {
      window.testData.metadata = { c: { summary: 'Old folder guess', suggestedFolderId: '2', tags: [], basis: 'title-url' } };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list .bookmark-row').filter({ hasText: 'Tutorial' }).waitFor();
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('details.fold').filter({ has: page.locator('#profile-name') }).evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('old-model');
    await page.locator('#embedding-model').fill('old-embed');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#profile-name').fill('Old setup');
    await page.locator('#save-profile').click();
    await page.locator('#ai-endpoint').fill('https://other.example/v1');
    await page.locator('#ai-model').fill('new-model');
    await page.locator('#embedding-model').fill('new-embed');
    await page.locator('#profile-select').selectOption({ label: 'Old setup' });
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('not redone'));
    assert.match(await page.locator('#ai-status').textContent(), /not used for this model/);
    assert.match(await page.locator('#semantic-status').textContent(), /another model stays/);
    await page.locator('[data-view="organize"]').click();
    assert.equal(await page.locator('#organize-list .bookmark-row').filter({ hasText: 'Tutorial' }).count(), 1);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#delete-profile').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('deleted from this device'));
    assert.equal(await page.evaluate(() => (window.testData.profiles || []).length), 0);
    assert.equal(await page.locator('#ai-endpoint').inputValue(), 'https://ai.example/v1');
    await page.evaluate(() => { delete window.testData.metadata.c; });
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('#protected-folder').selectOption('3');
    await page.locator('#rule-protect').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('已保存'));
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('Saved. Folder suggestions, duplicate removal'));
    await page.locator('#rule-protect').uncheck();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => window.testData.protectionRules['3'] === undefined);
    await page.locator('[data-view="organize"]').click();
    const suggestion = page.locator('#organize-list .bookmark-row').filter({ hasText:'Tutorial' });
    await suggestion.waitFor();
    await suggestion.getByRole('button', { name: 'Move here' }).click();
    await page.clickConfirm(false);
    assert.equal(await page.evaluate(()=>window.testTree[0].children[0].children[1].children[0].parentId),'3');
    const originalSet = await page.evaluate(() => {window.originalStorageSet=chrome.storage.local.set; chrome.storage.local.set=async()=>{throw new Error('storage full');}; return true;});
    assert.equal(originalSet,true);
    await suggestion.getByRole('button', { name: 'Move here' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Could not move'));
    assert.equal(await page.evaluate(()=>window.testTree[0].children[0].children[1].children.some(item=>item.id==='c')),true);
    await page.evaluate(()=>{chrome.storage.local.set=window.originalStorageSet;});
    await suggestion.getByRole('button', { name: 'Move here' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(()=>window.testTree[0].children[0].children[0].children.some(item=>item.id==='c'));
    await page.locator('[data-view="activity"]').click();
    const justMoved = page.locator('#activity-list .bookmark-row.just-confirmed');
    await justMoved.waitFor();
    assert.match(await justMoved.textContent(), /Just now/);
    assert.match(await justMoved.textContent(), /Tutorial/);
    await page.locator('#activity-list button').first().click();
    await page.waitForFunction(()=>window.testTree[0].children[0].children[1].children.some(item=>item.id==='c'));
    await page.locator('[data-view="settings"]').click();
    await page.locator('#toggle-search').click();
    await page.locator('#action-confirm').waitFor();
    assert.match(await page.locator('#action-confirm').innerText(), /query parameters/);
    assert.match(await page.locator('#action-confirm').innerText(), /this device/);
    await page.clickConfirm(false);
    assert.equal(await page.locator('#toggle-search').textContent(), 'Enable search reminders');
    await page.evaluate(() => { window.permissionDecision = false; });
    await page.locator('#toggle-search').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Permission was not granted'));
    assert.equal(await page.locator('#toggle-search').textContent(), 'Enable search reminders');
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#toggle-search').click();
    await page.clickConfirm(true);
    await page.waitForFunction(()=>document.querySelector('#toggle-search').textContent.includes('turn off'));
    assert.match(await page.locator('#permission-status').innerText(), /Bookmarks: allowed/);
    assert.match(await page.locator('#permission-status').innerText(), /Search pages: Google, Bing/);
    assert.match(await page.locator('#permission-status').innerText(), /Search-page reminders: on/);
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    assert.equal(await page.locator('#engine-google').isDisabled(), true);
    assert.match(await page.locator('#engine-lock-note').innerText(), /stay locked/);
    await page.locator('#engine-google').evaluate(node => { node.disabled = false; node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    assert.equal(await page.locator('#engine-google').isChecked(), true);
    assert.deepEqual(await page.evaluate(() => window.testData.searchEngines), ['google', 'bing']);
    await page.locator('#engine-google').locator('xpath=ancestor::label[1]').click({ force: true });
    assert.equal(await page.locator('#engine-google').isChecked(), true);
    assert.equal(await page.locator('#engine-google').isDisabled(), true);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#engine-lock-note')?.textContent || '').includes('勾选已锁定'));
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#engine-lock-note')?.textContent || '').includes('stay locked'));
    await page.locator('#toggle-search').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Search reminders are off'));
    await page.waitForTimeout(500);
    assert.match(await page.locator('#toast').textContent(), /Search reminders are off/);
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#engine-google').uncheck();
    await page.locator('#toggle-search').click();
    await page.locator('#action-confirm').waitFor();
    await page.evaluate(() => { for (const listener of window.storageListeners || []) listener({ language: { newValue: 'en' } }, 'local'); });
    await page.waitForTimeout(700);
    assert.equal(await page.locator('#action-confirm').count(), 1);
    await page.clickConfirm(false);
    await page.waitForFunction(() => !document.querySelector('#action-confirm'));
    await page.locator('#engine-google').check();
    await page.locator('#engine-google').uncheck();
    await page.locator('#engine-bing').uncheck();
    await page.locator('#engine-ddg').check();
    await page.locator('#toggle-search').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => document.querySelector('#permission-status').innerText.includes('Search pages: DuckDuckGo'));
    assert.equal((await page.locator('#permission-status').innerText()).includes('Google'), false);
    assert.match(await page.locator('#permission-status').innerText(), /Search-page reminders: on/);
    await page.locator('#toggle-search').click();
    await page.waitForFunction(() => document.querySelector('#toggle-search').textContent === 'Enable search reminders');
    await page.locator('#engine-google').check();
    await page.locator('#engine-bing').check();
    await page.locator('#engine-ddg').uncheck();
    await page.locator('[data-view="organize"]').click();
    const again = page.locator('#organize-list .bookmark-row').filter({hasText:'Tutorial'});
    await again.waitFor();
    await again.getByRole('button', { name: 'Move here' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(()=>window.testTree[0].children[0].children[0].children.some(item=>item.id==='c'));
    await page.locator('[data-view="activity"]').click();
    await page.evaluate(()=>{window.testTree[0].children[0].children[0].children.find(item=>item.id==='c').title='Edited elsewhere';});
    await page.locator('#activity-list button').first().click();
    await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Cannot undo'));
    await page.waitForFunction(()=>document.querySelector('#activity-list').textContent.includes('Edited elsewhere') === false);
    assert.equal(await page.evaluate(()=>window.testTree[0].children[0].children[0].children.some(item=>item.id==='c')),true);
    await page.evaluate(()=>{
      const a=window.testTree[0].children[0].children[0], b=window.testTree[0].children[0].children[1];
      const item=a.children.find(item=>item.id==='a'); a.children=a.children.filter(node=>node.id!=='a'); a.children.forEach((node,index)=>node.index=index); item.parentId='3';item.index=0;b.children.push(item);
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    const reverse = page.locator('#organize-list .bookmark-row').filter({hasText:'Docs'});
    await reverse.waitFor();
    await reverse.getByRole('button', { name: 'Change folder' }).click();
    await reverse.locator('select').selectOption('2');
    await reverse.locator('input[type="checkbox"]').check();
    await page.waitForFunction(() => document.querySelector('#suggestion-selection').textContent === '1 of 1 selected in this filter · 1 listed');
    await page.locator('#clear-suggestions').click();
    await page.waitForFunction(() => document.querySelector('#suggestion-selection').textContent === '0 of 1 selected in this filter · 1 listed');
    await page.locator('#select-suggestions').click();
    await page.waitForFunction(() => document.querySelector('#suggestion-selection').textContent === '1 of 1 selected in this filter · 1 listed');
    assert.equal(await page.locator('#apply-suggestions').textContent(), 'Confirm and move selected');
    await page.locator('#apply-suggestions').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => document.querySelector('#suggestion-selection').textContent === '0 of 0 selected in this filter · 0 listed');
    await page.waitForFunction(()=>window.testTree[0].children[0].children[0].children.some(item=>item.id==='a'));
    await page.waitForFunction(()=>window.testData.history?.some(item=>item.bookmarkId==='a' && item.state==='applied'));
    await page.locator('[data-view="activity"]').click();
    const staleEntry = await page.evaluate(()=>{
      const entry=window.testData.history.find(item=>item.bookmarkId==='a' && item.state==='applied');
      window.testData.history=window.testData.history.filter(item=>item.id!==entry.id); return entry.id;
    });
    assert.ok(staleEntry);
    const staleRow=page.locator('#activity-list .bookmark-row').filter({hasText:'Docs'}).first();
    await staleRow.getByRole('button').click();
    await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Cannot undo'));
    assert.equal(await page.evaluate(()=>window.testTree[0].children[0].children[0].children.some(item=>item.id==='a')),true);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#start-analysis').click();
    const setupState = await page.evaluate(()=>document.querySelector('#ai-status').textContent);
    assert.match(setupState, /address, model or key is still missing/);
    assert.match(setupState, /Nothing was sent/);
    assert.equal(await page.evaluate(()=>window.testRequests.length),0);
    await page.locator('#protected-folder').selectOption('3');
    await page.locator('#rule-noCloud').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(()=>window.testData.protectionRules['3'] && window.testData.protectionRules['3'].noCloud === true);
    await page.locator('#scope-select').selectOption('3');
    await page.waitForFunction(()=>document.querySelector('#summary .stat-number').textContent === '0');
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#start-analysis').click();
    await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('No eligible'));
    assert.equal(await page.evaluate(()=>window.testRequests.length),0);
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(()=>document.querySelector('#summary .stat-number').textContent === '3');
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#analysis-page-content').check();
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#start-analysis').click();
    await page.waitForFunction(()=>window.testData.analysisJob?.complete?.length === 1);
    const analyzed = await page.evaluate(()=>({job:window.testData.analysisJob,metadata:window.testData.metadata,requests:window.testRequests}));
    assert.equal(analyzed.job.bookmarks.length,3);
    assert.equal(analyzed.metadata.a.basis,'page-text');
    assert.equal(analyzed.metadata.a.summary,'Synthetic result');
    assert.equal(JSON.stringify(analyzed.job).includes('fake-key'),false);
    assert.equal(analyzed.requests.some(item=>String(item.url).includes('example.com/docs')),true);
    await page.evaluate(()=>{
      const job = window.testData.analysisJob;
      job.pending = [];
      job.processing = [];
      job.failed = [{ batchIndex: 1, code: 'network' }];
      job.complete = [0];
      job.pending = [];
      while (job.bookmarks.length < 40) {
        const i = job.bookmarks.length;
        job.bookmarks.push({ id: `f${i}`, title: `Failure item ${i}`, url: `https://example.test/f${i}`, parentId: '1', path: '' });
      }
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.evaluate(() => document.querySelector('#refresh-button').click());
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.innerText || '').includes('could not be reached'));
    const failureNow = await page.locator('#analysis-failures').innerText();
    assert.match(failureNow, /no bookmark was moved/);
    assert.match(failureNow, /Retry failures/);
    assert.match(failureNow, /Failure item 20/);
    const beforeSemantic = await page.evaluate(() => window.testRequests.length);
    await page.locator('#embedding-model').evaluate(node => { node.value = ''; });
    await page.locator('#ai-key').evaluate(node => { node.value = ''; });
    await page.locator('[data-view="library"]').click();
    await page.locator('#library-semantic').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('still missing'));
    assert.match(await page.locator('#semantic-status').textContent(), /model and key are still missing/);
    assert.equal(await page.evaluate(() => window.testRequests.length), beforeSemantic);
    await page.locator('#ai-endpoint').fill('');
    await page.locator('#ai-key').fill('');
    await page.evaluate(() => document.querySelector('#library-semantic').click());
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('No address, model or key'));
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.evaluate(() => document.querySelector('#library-semantic').click());
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('model and key are still missing'));
    await page.locator('#ai-endpoint').fill('http://example.test/v1');
    await page.locator('#ai-key').fill('not-a-real-key');
    await page.locator('#embedding-model').fill('not-a-model');
    await page.locator('#build-index').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('cannot be used'));
    assert.equal(await page.evaluate(() => window.testRequests.length), beforeSemantic);
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#embedding-model').fill('embedding-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.evaluate(() => { window.holdNextEmbedding = true; });
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#build-index').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Building the index'));
    await page.locator('#pause-index').click();
    await page.evaluate(() => { if (window.releaseEmbedding) window.releaseEmbedding(); });
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Indexing stopped here'));
    const paused = await page.locator('#semantic-status').textContent();
    assert.match(paused, /Looked at 0 of 3/);
    assert.match(paused, /Newly saved 0/);
    assert.match(paused, /Closing the page does not continue it/);
    assert.equal(await page.evaluate(() => window.testRequests.some(item => String(item.url).includes('/embeddings'))), true);
    assert.match(paused, /this batch was not saved|Newly saved 0/i);
    await page.reload();
    await page.locator('#library-list').waitFor();
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#embedding-model').fill('embedding-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#ai-key').dispatchEvent('change');
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Reopening this page did not continue the index'));
    assert.match(await page.locator('#semantic-status').textContent(), /Indexing stopped here/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.evaluate(() => { window.testTree[0].children[0].children[0].children.find(item => item.id === 'a').title = 'Changed while paused'; });
    let seen = 0;
    const onPauseDialog = dialog => { seen += 1; return seen === 1 ? dialog.accept() : dialog.dismiss(); };
    page.on('dialog', onPauseDialog);
    await page.evaluate(() => document.querySelector('#build-index').click());
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Nothing new was sent'));
    page.off('dialog', onPauseDialog);
    await page.evaluate(() => { window.testTree[0].children[0].children[0].children.find(item => item.id === 'a').title = 'Docs'; });
    const dialogs = [];
    const onDialog = dialog => { dialogs.push(dialog.message()); return dialog.accept(); };
    page.on('dialog', onDialog);
    await page.locator('#build-index').click();
    await page.waitForTimeout(1000);
    page.off('dialog', onDialog);
    const resumed = await page.locator('#semantic-status').textContent();
    if (!resumed.includes('Index finished')) throw new Error('resume ' + JSON.stringify({ resumed, dialogs }));
    assert.ok(dialogs.some(message => message.includes('changed since the paused scan')));
    assert.match(await page.locator('#semantic-status').textContent(), /Newly saved 3/);
    const embedBodies = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/embeddings')).length);
    assert.equal(embedBodies, 1);
    await page.locator('#semantic-query').fill('example');
    page.once('dialog', dialog => dialog.accept());
    await page.evaluate(() => document.querySelector('#semantic-search').click());
    await page.waitForTimeout(1500);
    const searched = { rows: await page.locator('#semantic-results .bookmark-row').count(), status: await page.locator('#semantic-status').textContent(), requests: await page.evaluate(() => window.testRequests.length) };
    if (searched.rows !== 3) throw new Error('search ' + JSON.stringify(searched));
    const order = await page.locator('#semantic-results .bookmark-row').allTextContents();
    assert.match(order[0], /Docs|Guide|Tutorial/);
    const scores = order.map(line => Number((line.match(/Similarity: ([0-9.]+)/) || [])[1]));
    assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
    assert.match(order[0], /Because the title, address or summary vector is close/);
    assert.match(order[0], /A note is not in the vector/);
    assert.match(order[0], /Library search is what lists a note/);
    const noteRequests = await page.evaluate(() => window.testRequests.filter(item => String(item.body || '').includes('orchid-mark')).length);
    assert.equal(noteRequests, 0);

    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-results .bookmark-why')?.textContent || '').includes('笔记不在向量里'));
    assert.match(await page.locator('#semantic-status').textContent(), /列出/);
    assert.match(await page.locator('#semantic-status').textContent(), /搜索词已经发给这个服务/);
    assert.match(await page.locator('#semantic-status').textContent(), /你写的笔记不在索引请求里/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('A note you wrote is not in an index request'));
    await page.waitForFunction(() => (document.querySelector('#semantic-results .bookmark-why')?.textContent || '').includes('A note is not in the vector'));
    await page.evaluate(() => { window.testTree[0].children[0].children[0].children.find(item => item.id === 'a').title = 'Modified after index'; });
    page.once('dialog', dialog => dialog.accept());
    await page.evaluate(() => document.querySelector('#semantic-search').click());
    await page.waitForTimeout(1000);
    const afterEdit = { rows: await page.locator('#semantic-results .bookmark-row').count(), status: await page.locator('#semantic-status').textContent() };
    if (afterEdit.rows !== 2) throw new Error('edit ' + JSON.stringify(afterEdit));
    const stale = await page.locator('#semantic-status').textContent();
    if (!stale.includes('added or edited')) throw new Error('stale ' + stale);
    assert.match(stale, /bookmark search above can still match/);
    assert.match(await page.locator('#semantic-status').textContent(), /The search text was sent/);
    const exported = await page.evaluate(async () => {
      const data = await window.chrome.storage.local.get(['metadata', 'checks', 'history', 'protectionRules', 'profiles', 'analysisJob']);
      return JSON.stringify(data);
    });
    assert.equal(exported.includes('embedding'), false);
    assert.equal(exported.includes('[1,0.5]'), false);
    await page.evaluate(() => { window.testTree[0].children[0].children[0].children.push({ id: 'd', title: 'Added after index', url: 'https://example.com/added', parentId: '2', index: 2 }); });
    page.once('dialog', dialog => dialog.accept());
    await page.evaluate(() => document.querySelector('#semantic-search').click());
    await page.waitForTimeout(1200);
    const added = await page.locator('#semantic-status').textContent();
    if (!added.includes('were added or edited')) throw new Error('added ' + added);
    assert.match(added, /not listed in either place/);
    await page.locator('#embedding-model').fill('other-embed');
    await page.locator('#embedding-model').dispatchEvent('change');
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('This model has no index'));
    const switched = await page.locator('#semantic-status').textContent();
    assert.match(switched, /not used for this one/);
    assert.equal(await page.locator('#semantic-results .bookmark-row').count(), 0);
    await page.locator('#semantic-query').fill('example');
    page.once('dialog', dialog => dialog.accept());
    await page.evaluate(() => document.querySelector('#semantic-search').click());
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('no searchable index'));
    assert.match(await page.locator('#semantic-status').textContent(), /search text was not sent/);
    const otherModelRequests = await page.evaluate(() => window.testRequests.filter(item => String(item.body || '').includes('"model":"other-embed"')).length);
    assert.equal(otherModelRequests, 0);
    await page.locator('#embedding-model').fill('embedding-model');
    await page.locator('#embedding-model').dispatchEvent('change');
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('This model has'));
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#clear-index').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('is deleted'));
    const deleted = await page.locator('#semantic-status').textContent();
    assert.match(deleted, /another address or model stays/);
    assert.match(deleted, /needs a new index/);
    assert.equal(await page.locator('#semantic-results .bookmark-row').count(), 0);
    await page.locator('#ai-key').fill('');
    await page.locator('#ai-key').dispatchEvent('change');
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('still missing'));
    assert.match(await page.locator('#semantic-status').textContent(), /The key is still missing/);
    await page.locator('#ai-key').fill('fake-key');
    assert.deepEqual(errors,[]);
    await page.evaluate(() => {
      Object.assign(window.testData, {
        language: 'de',
        librarySort: 'oldest',
        newOnly: 'yes',
        searchEnabled: 'on',
        searchEngines: ['google', 'bing'],
        metadata: ['note'],
        checks: 'broken',
        history: { id: 'not-a-list' },
        protectionRules: ['protect'],
        profiles: [
          { id: 'kept', name: 'Kept', baseUrl: 'https://ai.example/v1', model: 'model-name', embeddingModel: 'embed', extra: 'ignored' },
          { id: 'secret', name: 'Secret', baseUrl: 'https://ai.example/v1', model: 'model-name', apiKey: 'should-not-load' },
          { name: 'Nameless' },
          'old-string-profile',
        ],
        analysisJob: { version: 0, complete: 'done' },
        reviewTemplates: { id: 'not-a-list' },
        localModelPresets: 'legacy-string',
        unknownFutureSetting: { enabled: true },
      });
    });
    await page.locator('#ai-key').fill('');
    await page.evaluate(() => document.querySelector('#refresh-button').click());
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const degraded = await page.evaluate(() => ({
      language: document.documentElement.lang,
      sort: document.querySelector('#library-sort').value,
      recent: document.querySelector('#new-only').checked,
      engines: ['google', 'bing', 'ddg', 'baidu'].filter(id => document.querySelector('#engine-' + id).checked),
      searchLabel: document.querySelector('#toggle-search').textContent,
      library: document.querySelector('#library-list').textContent,
      settings: document.querySelector('#settings-view, [data-view="settings"]') ? true : false,
    }));
    assert.equal(degraded.language, 'en');
    assert.equal(degraded.sort, 'recent');
    assert.equal(degraded.recent, false);
    assert.deepEqual(degraded.engines, ['google', 'bing']);
    assert.match(degraded.searchLabel, /Enable search reminders/);
    assert.match(degraded.library, /Docs|Guide|Tutorial|cannot read titles/);
    await page.evaluate(() => { window.testGrant(true); document.querySelector('#refresh-button').click(); });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('summary[data-i18n="aiPresets"]').click();
    const profileNames = await page.locator('#profile-select option').allTextContents();
    assert.deepEqual(profileNames, ['Choose profile', 'Kept']);
    assert.equal(await page.locator('#ai-key').inputValue(), '');
    await page.locator('#profile-select').selectOption('kept');
    assert.equal(await page.locator('#ai-key').inputValue(), '');
    assert.equal(await page.locator('#ai-endpoint').inputValue(), 'https://ai.example/v1');
    assert.doesNotMatch(await page.locator('[data-panel="settings"]').innerText(), /should-not-load|apiKey/);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /Nothing confirmed yet|No activity|confirmed/);
    const stillThere = await page.evaluate(() => window.testData.unknownFutureSetting);
    assert.deepEqual(stillThere, { enabled: true });
    assert.equal(await page.evaluate(() => Array.isArray(window.testData.profiles) && window.testData.profiles.some(item => item.apiKey)), true);
    assert.deepEqual(errors, []);

    await page.evaluate(() => {
      window.testData.metadata = { a: { summary: 'Stored note' } };
      window.testData.checks = { a: { status: 'online' } };
      window.testData.history = [{ id: 'h1', action: 'move', title: 'Docs', state: 'applied' }];
      window.testData.analysisJob = { bookmarks: [{ title: 'Docs' }], complete: [], pending: [0], processing: [], failed: [] };
      window.testData.emptyFolderActions = { f1: { action: 'confirmed' } };
      window.testData.reviewTemplates = [{ id: 'saved-view', name: 'Saved view', scope: 'all', filters: { new: true, suggestions: false, linkReview: false } }];
      window.testData.localModelPresets = [{ id: 'local-one', name: 'Local one', endpoint: 'http://127.0.0.1:9/v1', model: 'local-model' }];
      window.testData.protectionRules = { '1': { protect: true } };
      window.testData.language = 'zh';
      window.testData.librarySort = 'title';
      window.testData.searchEngines = ['ddg'];
      window.testData.profiles = [{ id: 'kept', name: 'Kept', baseUrl: 'https://ai.example/v1', model: 'model-name' }];
    });
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="settings"]').click();
    const clearCopy = await page.locator('[data-i18n="dataText"]').innerText();
    assert.match(clearCopy, /已记下的空目录/);
    assert.match(clearCopy, /保存的待处理视图/);
    assert.match(clearCopy, /自定义本地预设/);
    assert.match(clearCopy, /不会去掉 Chrome 书签/);
    assert.match(clearCopy, /不含按意思找的向量索引/);
    assert.match(clearCopy, /按意思找的本地向量索引/);
    assert.match(clearCopy, /确认框会写出这次各有几条/);
    assert.match(clearCopy, /授权起点/);
    await page.locator('#clear-data').click();
    await page.locator('#action-confirm').waitFor();
    const clearDialog = await page.locator('#action-confirm').innerText();
    assert.match(clearDialog, /笔记 0 条，摘要 1 条，标签 0 条/);
    assert.match(clearDialog, /检查结果 1 条，操作记录 1 条，AI 任务 1 个/);
    assert.match(clearDialog, /按意思找的向量 0 条/);
    assert.match(clearDialog, /已记下的空目录 1 条，待处理视图 1 个，自定义本地预设 1 个/);
    assert.match(clearDialog, /不会清掉：Chrome 书签/);
    assert.match(clearDialog, /授权起点/);
    assert.equal(clearDialog.includes('语义索引'), false);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('This removes'));
    const clearEnglish = await page.locator('#action-confirm').innerText();
    assert.match(clearEnglish, /1 summary/);
    assert.match(clearEnglish, /1 check result/);
    assert.match(clearEnglish, /0 search-by-meaning vectors/);
    assert.match(clearEnglish, /1 saved review view/);
    assert.match(clearEnglish, /1 custom local preset/);
    assert.match(clearEnglish, /Leaves Chrome bookmarks/);
    assert.match(clearEnglish, /Settings that stay: language English, sort By title/);
    assert.match(clearEnglish, /added since access is off/);
    assert.match(clearEnglish, /search engines DuckDuckGo/);
    assert.match(clearEnglish, /1 profile/);
    assert.match(clearEnglish, /Delete this extension data\?/);
    assert.equal(clearEnglish.includes('清除这些插件数据'), false);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('笔记 0 条'));
    await page.clickConfirm(false);
    assert.equal(await page.evaluate(() => window.testData.metadata.a.summary), 'Stored note');
    await page.locator('#clear-data').click();
    await page.locator('#action-confirm').waitFor();
    await page.locator('#action-confirm .button.primary').click();
    await page.waitForFunction(() => window.testData.metadata && Object.keys(window.testData.metadata).length === 0 && window.testData.history.length === 0);
    const afterClear = await page.evaluate(() => ({
      metadata: window.testData.metadata,
      checks: window.testData.checks,
      history: window.testData.history,
      analysisJob: window.testData.analysisJob,
      semanticIndex: window.testData.semanticIndex,
      emptyFolderActions: window.testData.emptyFolderActions,
      reviewTemplates: window.testData.reviewTemplates,
      localModelPresets: window.testData.localModelPresets,
      rules: window.testData.protectionRules,
      language: window.testData.language,
      sort: window.testData.librarySort,
      engines: window.testData.searchEngines,
      profiles: window.testData.profiles,
      bookmarks: window.testTree,
      unknown: window.testData.unknownFutureSetting,
    }));
    assert.deepEqual(afterClear.metadata, {});
    assert.deepEqual(afterClear.checks, {});
    assert.deepEqual(afterClear.history, []);
    assert.equal(afterClear.analysisJob, null);
    assert.equal(afterClear.semanticIndex, null);
    assert.match(await page.locator('#semantic-status').textContent(), /本地向量索引也清掉了/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Extension data is cleared'));
    assert.match(await page.locator('#semantic-status').textContent(), /needs a new index/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('本地向量索引也清掉了'));
    await page.locator('[data-view="settings"]').click();
    const keptAfter = await page.locator('#clear-kept-status').innerText();
    assert.match(keptAfter, /留下的设置仍是：语言中文，排序按标题/);
    assert.match(keptAfter, /授权后新添加关着/);
    assert.match(keptAfter, /搜索引擎 DuckDuckGo/);
    assert.match(keptAfter, /已保存的服务配置 1 个/);
    await page.locator('#library-sort').selectOption('recent', { force: true });
    await page.locator('#new-only').evaluate(node => { node.checked = true; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#engine-ddg').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#engine-baidu').evaluate(node => { node.checked = true; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForFunction(() => (document.querySelector('#clear-kept-status')?.textContent || '').includes('排序最近添加'));
    const keptChanged = await page.locator('#clear-kept-status').innerText();
    assert.match(keptChanged, /授权后新添加开着/);
    assert.match(keptChanged, /搜索引擎 Baidu/);
    assert.equal(keptChanged.includes('DuckDuckGo'), false);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#clear-kept-status')?.textContent || '').includes('Settings that stay'));
    const keptEnglish = await page.locator('#clear-kept-status').innerText();
    assert.match(keptEnglish, /language English/);
    assert.match(keptEnglish, /sort Recently added/);
    assert.match(keptEnglish, /added since access is on/);
    assert.match(keptEnglish, /search engines Baidu/);
    assert.match(keptEnglish, /1 profile/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#clear-kept-status')?.textContent || '').includes('语言中文'));
    const indexLeft = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('bookmark-companion-semantic-index');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      const count = await new Promise((resolve, reject) => {
        const tx = db.transaction('records', 'readonly');
        const request = tx.objectStore('records').count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return count;
    });
    assert.equal(indexLeft, 0);
    assert.deepEqual(afterClear.emptyFolderActions, {});
    assert.deepEqual(afterClear.reviewTemplates, []);
    assert.deepEqual(afterClear.localModelPresets, []);
    assert.deepEqual(afterClear.rules, { '1': { protect: true } });
    assert.equal(afterClear.language, 'zh');
    assert.equal(afterClear.sort, 'title');
    assert.deepEqual(afterClear.engines, ['ddg']);
    assert.equal(afterClear.profiles[0].name, 'Kept');
    assert.equal(afterClear.profiles[0].apiKey, undefined);
    assert.equal(afterClear.bookmarks[0].children[0].children[0].children.some(item => item.id === 'a'), true);
    assert.deepEqual(afterClear.unknown, { enabled: true });

    await page.evaluate(() => {
      window.testData.language = 'zh';
      window.testData.librarySort = 'title';
      window.testData.newOnly = true;
      window.testData.searchEngines = ['baidu', 'baidu', 'nope'];
      window.testData.profiles = [{ id: 'kept', name: 'Kept', baseUrl: 'https://ai.example/v1', model: 'model-name' }];
    });
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.equal(await page.locator('#library-sort').inputValue(), 'title');
    assert.equal(await page.locator('#new-only').isChecked(), true);
    assert.deepEqual(await page.evaluate(() => ['google', 'bing', 'ddg', 'baidu'].filter(id => document.querySelector('#engine-' + id).checked)), ['baidu']);
    await page.evaluate(() => {
      document.querySelector('#ai-endpoint').value = 'https://ai.example/v1';
      document.querySelector('#ai-model').value = 'model-name';
      document.querySelector('#ai-key').value = 'typed-key';
      document.querySelector('#profile-name').value = 'Half saved';
    });
    await page.evaluate(() => { document.body.dataset.left = '1'; });
    await page.reload();
    await page.locator('#library-list').waitFor();
    assert.equal(await page.locator('#ai-key').inputValue(), '');
    assert.equal(await page.evaluate(() => (window.testData.profiles || []).some(item => item.name === 'Half saved')), false);
    assert.equal(await page.evaluate(() => JSON.stringify(window.testData).includes('typed-key')), false);

    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

// Phase 1 item 2: empty-tree browser case. Same simulated Chrome APIs as the
// main UI test, but the bookmark tree is empty: the popup must render an empty
// library without errors and without issuing any network request.
function chromeMock(tree) {
  let granted = Boolean(window.testGrantDefault);
  window.testGrant = value => { granted = value; };
  const data = {};
  function locate(id, node = window.testTree[0]) { if(node.id === id) return node; for(const child of node.children || []) { const found = locate(id,child); if(found) return found; } }
  const bookmarkListeners = new Map();
  window.testTree = tree; window.testData = Object.assign(data, window.testData || {}); window.testRequests = [];
  window.emitBookmark = type => { for (const listener of bookmarkListeners.get(type) || []) listener(); };
  const event = type => ({addListener(listener){if(!bookmarkListeners.has(type))bookmarkListeners.set(type,[]);bookmarkListeners.get(type).push(listener);},hasListener(listener){return (bookmarkListeners.get(type)||[]).includes(listener);}});
  window.fetch = async (url, options) => {
    window.testRequests.push({url,body:options?.body});
    if (url === 'https://ai.example/v1/chat/completions') {
      const input=JSON.parse(JSON.parse(options.body).messages[1].content);
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(input.bookmarks.map(item=>({id:item.id,summary:'Synthetic result',tags:['test'],suggestedFolderId:null})))}}]}),{status:200,headers:{'content-type':'application/json'}});
    }
    if (url === 'https://ai.example/v1/embeddings') {
      const input=JSON.parse(options.body).input;
      return new Response(JSON.stringify({data:input.map((_,index)=>({index,embedding:[1,0.5]}))}),{status:200,headers:{'content-type':'application/json'}});
    }
    if (String(url).startsWith('https://example.com/')) return new Response('<html><head><title>Test page</title><meta name="description" content="Test page description"></head><body><p>Example article text</p></body></html>',{status:200,headers:{'content-type':'text/html; charset=utf-8'}});
    throw new Error('unexpected request');
  };
  window.chrome = {
    runtime:{getManifest:()=>{ if (window.manifestThrows) throw new Error('manifest unavailable'); const version = window.manifestVersion; return version ? {version} : {}; }},
    permissions:{contains:async query=>{ if (query?.permissions) return query.permissions.every(item => item==='bookmarks' ? granted : (window.testPermissions||[]).includes(item)); if (query?.origins) return query.origins.every(item => (window.testOrigins||[]).includes(item)); return granted; },getAll:async()=>({ permissions:[...(granted?['bookmarks']:[]), ...(window.testPermissions||[]).filter(item => item !== 'bookmarks')], origins:[...(window.testOrigins||[])] }),request:async request=>{ window.permissionRequests = window.permissionRequests || []; window.permissionRequests.push(request); if (window.permissionDecision === false) return false; if ((request?.permissions||[]).includes('bookmarks')) granted=true; window.testPermissions = [...new Set([...(window.testPermissions||[]), ...(request?.permissions||[])])]; if (request?.origins) window.testOrigins = [...new Set([...(window.testOrigins||[]), ...request.origins])]; return true; },remove:async request=>{ if (request?.permissions?.includes('bookmarks')) granted=false; return true; }},
    storage:{onChanged:{addListener(listener){window.storageListeners=window.storageListeners||[];window.storageListeners.push(listener);},hasListener(listener){return (window.storageListeners||[]).includes(listener);}},local:{get:async keys=>{ if(typeof keys === 'string') return keys in data ? {[keys]:data[keys]} : {}; if(Array.isArray(keys)) return Object.fromEntries(keys.filter(k=>k in data).map(k=>[k,data[k]])); return {...keys,...data}; },set:async values=>{const before=structuredClone(data);Object.assign(data,structuredClone(values));const changes={};for (const key of Object.keys(values)) changes[key]={oldValue:before[key],newValue:data[key]};for (const listener of window.storageListeners||[]) listener(changes,'local');},remove:async keys=>{const names=Array.isArray(keys)?keys:[keys];for (const key of names) delete data[key];}}},
    bookmarks:{onCreated:event('created'),onChanged:event('changed'),onMoved:event('moved'),onRemoved:event('removed'),onImportBegan:event('import-began'),onImportEnded:event('imported'),getTree:async()=>structuredClone(window.testTree),getSubTree:async id=>[structuredClone(locate(id))],get:async id=>[structuredClone(locate(id))],getChildren:async id=>structuredClone(locate(id).children),move:async (id,dest)=>{const node=locate(id);if(!node) throw new Error('missing');const target=locate(dest.parentId);if(!target||target.url!==undefined) throw new Error('bad parent');let cursor=target;while(cursor){if(cursor.id===id) throw new Error('invalid destination');cursor=cursor.parentId?locate(cursor.parentId):null;}const from=locate(node.parentId);from.children=from.children.filter(item=>item.id!==id);node.parentId=dest.parentId;target.children=target.children||[];target.children.splice(dest.index ?? target.children.length,0,node);target.children.forEach((item,index)=>item.index=index);from.children.forEach((item,index)=>item.index=index);return structuredClone(node);},update:async (id,changes)=>{const node=locate(id);if(!node) throw new Error('missing');if(typeof changes.title==='string') node.title=changes.title;if(node.url!==undefined && typeof changes.url==='string') node.url=changes.url;return structuredClone(node);},removeTree:async id=>{const node=locate(id);if(!node||node.id==='0'||node.url!==undefined) throw new Error('not a folder');const from=locate(node.parentId);from.children=from.children.filter(item=>item.id!==id);from.children.forEach((item,index)=>item.index=index);},remove:async id=>{const node=locate(id);if(!node||node.url===undefined) throw new Error('not a bookmark');const from=locate(node.parentId);from.children=from.children.filter(item=>item.id!==id);from.children.forEach((item,index)=>item.index=index);},create:async props=>{const parent=locate(props.parentId);if(!parent||parent.url!==undefined) throw new Error('bad parent');const node={id:'created-'+Math.random().toString(16).slice(2),title:props.title||'',parentId:props.parentId,index:props.index ?? (parent.children||[]).length,dateAdded:Date.now()};if(props.url){node.url=props.url;node.dateAdded=Date.now();}else node.children=[];parent.children=parent.children||[];parent.children.splice(node.index,0,node);parent.children.forEach((item,index)=>item.index=index);return structuredClone(node);}},
    scripting:{getRegisteredContentScripts:async()=>window.testContentScripts||[],registerContentScripts:async scripts=>{window.testContentScripts=scripts;},unregisterContentScripts:async()=>{window.testContentScripts=[];}},
    downloads:{search:async query=>{ const items = window.testDownloads!==undefined ? window.testDownloads : [{filename:'export.bin', state:'complete'}]; return items.filter(item => { try { return new RegExp(query?.filenameRegex || '.*').test(String(item.filename || '')); } catch { return false; } }); }}
  };
}

test('sidebar version comes from the extension manifest', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required (npm install; CHROME_PATH / PLAYWRIGHT_CORE_PATH override)', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const emptyTree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[]}]}];
    const open = async (setup) => {
      const context = await browser.newContext({ locale:'en-US' });
      if (setup) await context.addInitScript(setup);
      await context.addInitScript(chromeMock, emptyTree);
      const page = await context.newPage();
    installPageDialog(page);
      const errors = [];
      page.on('pageerror', error => errors.push(String(error)));
      await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
      await page.waitForFunction(() => document.querySelector('#app-version'));
      return { context, page, errors };
    };
    const shown = await open(() => { window.manifestVersion = '9.9.9'; });
    try {
      await shown.page.waitForFunction(() => document.querySelector('#app-version').textContent === 'v9.9.9' && document.querySelector('#app-version').hidden === false);
      assert.deepEqual(shown.errors, []);
    } finally {
      await shown.context.close();
    }
    const hidden = await open(() => { window.manifestThrows = true; });
    try {
      await hidden.page.waitForFunction(() => document.querySelector('#app-version').textContent === '' && document.querySelector('#app-version').hidden === true);
      assert.deepEqual(hidden.errors, []);
    } finally {
      await hidden.context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('empty bookmark tree renders an empty library without errors or network', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required (npm install; CHROME_PATH / PLAYWRIGHT_CORE_PATH override)', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    const emptyTree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[]}]}];
    await context.addInitScript(chromeMock, emptyTree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').waitFor();
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.waitForFunction(() => document.querySelector('#summary .stat-number').textContent === '0');
    assert.match(await page.locator('#library-list').textContent(), /Nothing saved yet/);
    assert.equal(await page.evaluate(()=>window.testRequests.length),0);
    await page.locator('#search-input').fill('nothing here');
    assert.equal(await page.locator('#library-list .bookmark-row').count(),0);
    assert.match(await page.locator('#library-list').textContent(), /No bookmarks match that search/);
    assert.deepEqual(errors,[]);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('duplicates explain why they match and activity says if undo is possible', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Notes',parentId:'1',children:[
        {id:'a',title:'Docs',url:'https://example.com/docs',parentId:'2',index:0},
        {id:'b',title:'Docs again',url:'https://example.com/docs?utm_source=test',parentId:'2',index:1}
      ]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.locator('[data-view="health"]').click();
    await page.evaluate(() => {
      window.testData.checks = { a: { status:'online', httpStatus:200, checkedAt:1, checked:[{status:'online', httpStatus:200, checkedAt:1}], lastSuccessAt:1, consecutiveFailures:0, reviewFlaggedAt:null } };
      window.testData.history = [{ id:'h1', bookmarkId:'a', title:'Docs', url:'https://example.com/docs', fromId:'2', fromIndex:0, fromPath:'Notes', toId:'2', toPath:'Notes', at:Date.parse('2026-12-01T00:00:00Z'), undone:false, state:'applied' }];
    });
    await page.locator('#refresh-button').click();
    const health = await page.locator('#health-list').textContent();
    assert.match(health, /Reachable/);
    assert.match(health, /only a hint/);
    assert.match(health, /bookmark stays/);
    assert.equal(health.includes('Old notes'), false);
    await page.locator('[data-view="duplicates"]').click();
    await page.getByText('Possible duplicate', {exact:false}).first().waitFor();
    const dup = await page.locator('#duplicates-list').textContent();
    assert.match(dup, /Possible duplicate · 2/);
    assert.match(dup, /utm_ tags/);
    assert.match(dup, /trailing slash/);
    assert.match(dup, /Nothing is merged/);
    assert.match(dup, /Nothing is removed until you confirm/);
    assert.match(dup, /Showing 1 of 1 group/);
    assert.match(dup, /0 of 1 group on this page selected/);
    assert.equal(/1 groups/.test(dup), false);
    const group = page.locator('.duplicate-group');
    await group.getByRole('radio', { name: 'Keep this one' }).nth(1).check();
    await group.getByRole('button', { name: 'Remove the other 1' }).click();
    const confirm = page.locator('#action-confirm');
    await confirm.waitFor();
    const confirmText = await confirm.textContent();
    assert.match(confirmText, /Docs again/);
    assert.match(confirmText, /Keep/);
    assert.match(confirmText, /Remove/);
    assert.match(confirmText, /Notes/);
    assert.match(confirmText, /1 bookmark stays/);
    assert.match(confirmText, /1 bookmark would be removed/);
    assert.match(confirmText, /https:\/\/example\.com\/docs/);
    await confirm.getByRole('button', { name: 'Not now' }).click();
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[0].children.map(item => item.id).join(',')), 'a,b');
    await group.getByRole('button', { name: 'Remove the other 1' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.testTree[0].children[0].children[0].children.length === 1);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[0].children[0].id), 'b');
    await page.locator('[data-view="activity"]').click();
    const removedRow = page.locator('#activity-list .bookmark-row').first();
    await removedRow.waitFor();
    assert.match(await removedRow.textContent(), /Removed “Docs”/);
    assert.match(await removedRow.textContent(), /Removed from Bookmarks bar \/ Notes/);
    await removedRow.getByRole('button', { name: 'Restore' }).click();
    await page.waitForFunction(() => window.testTree[0].children[0].children[0].children.some(item => item.title === 'Docs' && item.index === 0));
    assert.match(await page.locator('#toast').textContent(), /Restored/);
    const log = await page.locator('#activity-list').textContent();
    assert.match(log, /Moved “Docs”/);
    assert.match(log, /From Notes to Notes/);
    assert.match(log, /You can undo this/);
    assert.match(log, /Already restored/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.evaluate(() => {
      window.testData.history = [{ id: 'kept-move', action: 'move', title: 'Kept row', fromPath: 'Before', toPath: 'After', at: 1, undone: false }];
      window.testData.emptyFolderActions = { 'bookmark:c': { action: 'skipped', at: 1 } };
    });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#revoke-bookmarks').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Nothing was moved or deleted'));
    assert.match(await page.locator('#library-list').textContent(), /cannot read titles/);
    assert.match(await page.locator('#library-list').textContent(), /nothing was changed/);
    await page.locator('[data-view="organize"]').click();
    assert.match(await page.locator('#organize-list').textContent(), /Nothing was moved/);
    await page.locator('[data-view="health"]').click();
    assert.match(await page.locator('#health-list').textContent(), /no addresses are opened/);
    await page.locator('[data-view="inbox"]').click();
    assert.match(await page.locator('#inbox-list').textContent(), /stays on this device/);
    assert.match(await page.locator('#inbox-count').textContent(), /1 saved suggestion/);
    assert.match(await page.locator('#inbox-count').textContent(), /not counted until then/);
    assert.doesNotMatch(await page.locator('#inbox-list').textContent(), /Nothing needs review/);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').textContent(), /1 activity record/);
    assert.match(await page.locator('#activity-list').textContent(), /Nothing was changed/);
    assert.equal(await page.evaluate(() => window.testData.history.length), 1);
    await page.locator('[data-view="settings"]').click();
    assert.match(await page.locator('#permission-status').textContent(), /not allowed/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#grant-bookmarks').click();
    await page.getByText('Docs', { exact: true }).first().waitFor();
    await page.locator('[data-view="activity"]').click();
    await page.getByText('Kept row', { exact: false }).first().waitFor();
    assert.match(await page.locator('#activity-list').textContent(), /Already restored|already restored|You can undo this/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('[data-view="library"]').click();
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

// Phase 1 item 7: scope behavior regression (需真实浏览器).
// (a) Default scope is global (all bookmarks).
// (b) Switching to a folder only affects the current operation.
// (c) Re-entering a keyword restores the global scope.
test('scope behavior: default global, folder switch is per-operation, new keyword restores global', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required (npm install; CHROME_PATH / PLAYWRIGHT_CORE_PATH override)', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Test A',parentId:'1',children:[{id:'a',title:'Docs',url:'https://example.com/docs',parentId:'2',index:0},{id:'b',title:'Guide',url:'https://example.com/guide',parentId:'2',index:1}]},
      {id:'3',title:'Test B',parentId:'1',children:[{id:'c',title:'Tutorial',url:'https://example.com/tutorial',parentId:'3',index:0}]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').waitFor();
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.getByText('Tutorial', {exact:true}).first().waitFor();
    // (a) Default scope is global: the folder selector starts at "all" and a
    // search reaches bookmarks in every folder.
    assert.equal(await page.locator('#scope-select').inputValue(),'all');
    assert.match(await page.locator('#search-scope-hint').textContent(), /Showing “All bookmarks”/);
    assert.equal(await page.locator('#library-list .list-label').first().textContent(), 'Recently added');
    assert.match(await page.locator('#library-count').textContent(), /^3 bookmarks/);
    assert.equal((await page.locator('#library-count').textContent()).includes('Showing'), false);
    await page.locator('#library-sort').selectOption('title');
    await page.waitForFunction(() => document.querySelector('#library-list .list-label').textContent === 'By title');
    await page.locator('#library-sort').selectOption('recent');
    await page.locator('#search-input').fill('Tutorial');
    await page.getByText('Tutorial',{exact:true}).first().waitFor();
    assert.match(await page.locator('#search-scope-hint').textContent(), /This is bookmark search, not search by meaning/);
    assert.match(await page.locator('#library-count').textContent(), /Showing 1 of 3/);
    assert.match(await page.locator('#library-count').textContent(), /closest match/);
    assert.equal(await page.locator('#library-sort').isDisabled(), true);
    assert.match(await page.locator('#library-list .bookmark-why').first().textContent(), /Matched title/);
    await page.locator('#search-input').fill('tutrl');
    await page.getByText('Tutorial',{exact:true}).first().waitFor();
    assert.match(await page.locator('#library-list .bookmark-why').first().textContent(), /Library only/);
    await page.locator('#search-input').fill('Tutorial');
    await page.locator('#search-input').press('ArrowDown');
    assert.equal(await page.locator('#library-list .bookmark-row.selected').count(), 1);
    await page.waitForFunction(()=>document.querySelector('#library-count').textContent.includes('Showing 1 of 3'));
    // (b) Switching folder with no query in progress, then typing a keyword,
    // still searches globally: the switch alone does not pin later searches.
    await page.locator('#search-input').fill('');
    await page.locator('#scope-select').selectOption('2');
    await page.waitForFunction(()=>document.querySelector('#library-count').textContent.includes('Showing 2 of 3'));
    assert.equal(await page.getByText('Tutorial', {exact:true}).count(),0);
    await page.locator('#search-input').fill('Tutorial');
    await page.getByText('Tutorial',{exact:true}).first().waitFor();
    assert.match(await page.locator('#search-scope-hint').textContent(), /This is bookmark search, not search by meaning/);
    // (b) Switching folder while a search is showing re-scopes only that
    // current search: 'Guide' lives in folder A, so it vanishes from folder B.
    await page.locator('#search-input').fill('Guide');
    await page.getByText('Guide',{exact:true}).first().waitFor();
    await page.locator('#scope-select').selectOption('3');
    await page.waitForFunction(()=>document.querySelector('#library-count').textContent.includes('Showing 0 of'));
    assert.equal(await page.getByText('Guide', {exact:true}).count(),0);
    assert.match(await page.locator('#search-scope-hint').textContent(), /Only “Bookmarks bar \/ Test B” and the folders inside it/);
    // (c) Re-entering a keyword restores the global scope even though the
    // folder selector still points at folder B.
    await page.locator('#search-input').fill('Guide');
    await page.getByText('Guide',{exact:true}).first().waitFor();
    assert.equal(await page.locator('#scope-select').inputValue(),'3');
    assert.match(await page.locator('#search-scope-hint').textContent(), /This is bookmark search, not search by meaning/);
    await page.waitForFunction(()=>document.querySelector('#library-count').textContent.includes('Showing 1 of 3'));
    // Clearing the search returns to browsing the selected folder (1 item),
    // which is the only lasting effect of the folder switch.
    await page.locator('#search-input').fill('');
    await page.waitForFunction(()=>document.querySelector('#library-count').textContent.includes('Showing 1 of 3'));
    assert.equal(await page.getByText('Tutorial', {exact:true}).count(),1);
    assert.deepEqual(errors,[]);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});



test('empty folder suggestions list empty folders only and do not change bookmarks', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'zh-CN' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'kept',title:'Reading',parentId:'1',children:[{id:'b1',title:'Docs',url:'https://example.com/docs',parentId:'kept',index:0}]},
      {id:'empty',title:'Old notes',parentId:'1',children:[]},
      {id:'shell',title:'Archive',parentId:'1',children:[{id:'inner',title:'2020',parentId:'shell',children:[]}]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.locator('#scope-select').selectOption('shell');
    await page.waitForFunction(() => document.querySelector('#library-list .empty')?.textContent.includes('空文件夹'));
    assert.match(await page.locator('#library-count').textContent(), /显示 0 \/ 共/);
    await page.locator('#scope-select').selectOption('empty');
    await page.waitForFunction(() => document.querySelector('#library-list .empty')?.textContent.includes('也没有文件夹'));
    await page.locator('#scope-select').selectOption('all');
    await page.locator('[data-view="organize"]').click();
    await page.getByText('Old notes', {exact:true}).waitFor();
    const list = page.locator('#empty-folder-list');
    assert.match(await list.textContent(), /空文件夹/);
    assert.equal(await list.getByText('Old notes', {exact:true}).count(), 1);
    assert.equal(await list.getByText('2020', {exact:true}).count(), 1);
    assert.equal(await list.getByText('Archive', {exact:true}).count(), 1);
    assert.equal(await list.getByText('Reading', {exact:true}).count(), 0);
    const before = await page.evaluate(() => JSON.stringify(window.testTree));
    await list.locator('.bookmark-row').filter({hasText:'Old notes'}).getByRole('button', {name:'不再提示'}).click();
    await page.getByText('已记录。书签没有任何改动。').waitFor();
    assert.equal(await list.getByText('Old notes', {exact:true}).count(), 0);
    const after = await page.evaluate(() => JSON.stringify(window.testTree));
    assert.equal(after, before);
    assert.equal(await page.evaluate(() => window.testData.emptyFolderActions.empty.action), 'ignored');
    await list.getByRole('button', { name: '藏起这里列出的' }).click();
    await page.getByText('已藏起 2 条提示。没有删除任何东西。').waitFor();
    assert.equal(await list.locator('.bookmark-row').count(), 0);
    assert.equal(await page.evaluate(() => JSON.stringify(window.testTree)), before);
    assert.equal(await page.evaluate(() => window.testData.emptyFolderActions.inner.action), 'ignored');
    assert.equal(await page.evaluate(() => window.testData.emptyFolderActions.shell.action), 'ignored');
    await page.locator('[data-view="health"]').click();
    const healthCopy = await page.locator('[data-panel="health"]').textContent();
    assert.match(healthCopy, /never deletes|不会删除书签/);
    assert.equal(await page.locator('#health-list').getByText('2020', {exact:true}).count(), 0);
    assert.match(await page.locator('#health-list').textContent(), /No checks in this scope yet|当前范围还没有检查结果/);
    
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});


test('review inbox templates filter the list and do not change bookmarks', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Test A',parentId:'1',children:[
        {id:'dead',title:'Gone page',url:'https://example.com/gone',parentId:'2',index:0},
        {id:'fine',title:'Fine page',url:'https://example.com/fine',parentId:'2',index:1}
      ]},
      {id:'3',title:'Test B',parentId:'1',children:[
        {id:'fresh',title:'Fresh page',url:'https://example.com/fresh',parentId:'3',index:0,dateAdded:Date.now()+10000}
      ]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.checks = { dead: { status: 'not-found', kind: 'not-found', reviewFlaggedAt: 1 } };
      window.testBookmarkOps = { move: 0, remove: 0, update: 0, create: 0 };
      for (const name of ['move', 'remove', 'update', 'create']) {
        const original = window.chrome.bookmarks[name];
        window.chrome.bookmarks[name] = async (...args) => {
          window.testBookmarkOps[name] += 1;
          return original ? original(...args) : undefined;
        };
      }
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Gone page', { exact: true }).waitFor();
    await page.locator('#inbox-list').getByText('Fresh page', { exact: true }).waitFor();
    assert.equal(await page.locator('#inbox-list').getByText('Fine page', { exact: true }).count(), 0);
    const beforeOps = await page.evaluate(() => ({ ...window.testBookmarkOps }));
    await page.locator('#inbox-template-select').selectOption('builtin-dead-links');
    await page.waitForFunction(() => {
      const text = document.querySelector('#inbox-list').textContent;
      return text.includes('Gone page') && !text.includes('Fresh page');
    });
    await page.locator('details.fold').filter({ has: page.locator('#inbox-template-name') }).evaluate(node => { node.open = true; });
    await page.locator('#inbox-filter-new').check();
    await page.locator('#inbox-filter-suggestions').uncheck();
    await page.locator('#inbox-filter-links').uncheck();
    await page.locator('#inbox-template-name').fill('Only new');
    await page.locator('#save-inbox-template').click();
    await page.waitForFunction(() => [...document.querySelector('#inbox-template-select').options].some(option => option.textContent === 'Only new'));
    await page.waitForFunction(() => {
      const text = document.querySelector('#inbox-list').textContent;
      return text.includes('Fresh page') && !text.includes('Gone page');
    });
    await page.locator('#inbox-template-select').selectOption('builtin-all');
    await page.waitForFunction(() => document.querySelector('#inbox-list').textContent.includes('Gone page') && document.querySelector('#inbox-list').textContent.includes('Fresh page'));
    const customValue = await page.evaluate(() => [...document.querySelector('#inbox-template-select').options].find(option => option.textContent === 'Only new').value);
    await page.locator('#inbox-template-select').selectOption(customValue);
    await page.waitForFunction(() => {
      const text = document.querySelector('#inbox-list').textContent;
      return text.includes('Fresh page') && !text.includes('Gone page') && !text.includes('Fine page');
    });
    await page.locator('#delete-inbox-template').click();
    await page.waitForFunction(() => ![...document.querySelector('#inbox-template-select').options].some(option => option.textContent === 'Only new'));
    const afterOps = await page.evaluate(() => ({ ...window.testBookmarkOps }));
    assert.deepEqual(beforeOps, { move: 0, remove: 0, update: 0, create: 0 });
    assert.deepEqual(afterOps, beforeOps);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('local model presets fill the form and do not request or change bookmarks', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Test A',parentId:'1',children:[
        {id:'a',title:'Docs',url:'https://example.com/docs',parentId:'2',index:0}
      ]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testBookmarkOps = { move: 0, remove: 0, update: 0, create: 0 };
      window.testRequests = [];
      for (const name of ['move', 'remove', 'update', 'create']) {
        const original = window.chrome.bookmarks[name];
        window.chrome.bookmarks[name] = async (...args) => {
          window.testBookmarkOps[name] += 1;
          return original ? original(...args) : undefined;
        };
      }
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.locator('[data-view="settings"]').click();
    await page.locator('details.fold').filter({ has: page.locator('#local-preset-select') }).evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('kept-model');
    await page.locator('#ai-key').fill('session-key');
    await page.locator('#local-preset-select').selectOption('builtin-ollama-qwen');
    await page.locator('#apply-local-preset').click();
    await page.waitForFunction(() => document.querySelector('#ai-endpoint').value === 'http://localhost:11434/v1' && document.querySelector('#ai-model').value === 'qwen2.5' && document.querySelector('#ai-key').value === '');
    assert.equal(await page.locator('#rename-local-preset').isDisabled(), true);
    assert.equal(await page.locator('#delete-local-preset').isDisabled(), true);
    await page.locator('#ai-endpoint').fill('http://127.0.0.1:11434/v1');
    await page.locator('#ai-model').fill('qwen2.5');
    await page.locator('#local-preset-name').fill('Desk');
    await page.locator('#save-local-preset').click();
    await page.waitForFunction(() => [...document.querySelector('#local-preset-select').options].some(option => option.textContent === 'Desk'));
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('other');
    const customValue = await page.evaluate(() => [...document.querySelector('#local-preset-select').options].find(option => option.textContent === 'Desk').value);
    await page.locator('#local-preset-select').selectOption(customValue);
    await page.locator('#apply-local-preset').click();
    await page.waitForFunction(() => document.querySelector('#ai-endpoint').value === 'http://127.0.0.1:11434/v1' && document.querySelector('#ai-model').value === 'qwen2.5');
    await page.locator('#local-preset-name').fill('Desk renamed');
    await page.locator('#rename-local-preset').click();
    await page.waitForFunction(() => [...document.querySelector('#local-preset-select').options].some(option => option.textContent === 'Desk renamed'));
    await page.locator('#delete-local-preset').click();
    await page.waitForFunction(() => ![...document.querySelector('#local-preset-select').options].some(option => option.textContent === 'Desk renamed' || option.textContent === 'Desk'));
    const builtinCount = await page.locator('#local-preset-select option').count();
    assert.equal(builtinCount, 7);
    const ops = await page.evaluate(() => ({ ops: window.testBookmarkOps, requests: window.testRequests.length, stored: (window.testData.localModelPresets || []).length }));
    assert.deepEqual(ops.ops, { move: 0, remove: 0, update: 0, create: 0 });
    assert.equal(ops.requests, 0);
    assert.equal(ops.stored, 0);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('changing the address or a preset says the old index stays and engines are not that search', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  const errors = [];
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Shelf',parentId:'1',children:[
        {id:'a',title:'Guide note',url:'https://guide.example/note',parentId:'2',index:0}
      ]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    page.on('pageerror', error => errors.push(String(error)));
    const dialogs = [];
    page.on('dialog', dialog => { dialogs.push(dialog.message()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('guide-model');
    await page.locator('#embedding-model').fill('guide-embed');
    await page.locator('#ai-key').fill('fake-key');
    page.once('dialog', dialog => dialog.accept());
    await page.evaluate(() => document.querySelector('#build-index').click());
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Index finished'));
    const built = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/embeddings')).length);
    assert.equal(built, 1);
    await page.locator('#ai-endpoint').fill('https://other.example/v1');
    await page.locator('#ai-endpoint').blur();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('The address changed'));
    const moved = await page.locator('#semantic-status').textContent();
    assert.match(moved, /previous address stays/);
    assert.match(moved, /not used for this one/);
    assert.equal(await page.locator('#semantic-results .bookmark-row').count(), 0);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('换了地址'));
    assert.match(await page.locator('#semantic-status').textContent(), /上一个地址已经建立的索引还在/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('The address changed'));
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-endpoint').blur();
    await page.waitForTimeout(400);
    const back = await page.locator('#semantic-status').textContent();
    if (!back.includes('Index finished')) throw new Error('back ' + back);
    await page.locator('details.fold').filter({ has: page.locator('#local-preset-select') }).evaluate(node => { node.open = true; });
    await page.locator('#local-preset-select').selectOption('builtin-ollama-qwen');
    await page.locator('#apply-local-preset').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('previous address or model'));
    assert.match(await page.locator('#toast').textContent(), /is not used for the fields now/);
    assert.equal(await page.locator('#ai-key').inputValue(), '');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#embedding-model').fill('guide-embed');
    const presetStatus = await page.locator('#semantic-status').textContent();
    assert.match(presetStatus, /This address has no index|The address changed|Search by meaning has not started|previous address stays/);
    assert.match(await page.locator('#toast').textContent(), /index already built|previous address or model/);
    const afterPreset = await page.evaluate(() => window.testRequests.length);
    assert.equal(afterPreset, built);
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('guide-model');
    await page.locator('#ai-endpoint').blur();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Index finished'));
    dialogs.length = 0;
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#clear-index').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Only the local index'));
    assert.match(dialogs.at(-1) || '', /Delete only the local index/);
    assert.match(dialogs.at(-1) || '', /another address or model stays/);
    const deleted = await page.locator('#semantic-status').textContent();
    assert.match(deleted, /another address or model stays/);
    assert.match(deleted, /needs a new index for this one/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('只删了当前这一份'));
    assert.match(await page.locator('#semantic-status').textContent(), /别的地址或模型的索引还在/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Only the local index'));
    await page.locator('#engine-ddg').check();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Search engines only change'));
    assert.match(await page.locator('#semantic-status').textContent(), /not search by meaning/);
    assert.match(await page.locator('#semantic-status').textContent(), /do not use or delete an index/);
    assert.match(await page.locator('[data-i18n="searchSettingText"]').textContent(), /not search by meaning/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('搜索引擎只管搜索页提醒'));
    assert.match(await page.locator('#semantic-status').textContent(), /不是按意思找/);
    assert.match(await page.locator('[data-i18n="searchSettingText"]').textContent(), /不是按意思找/);
    const ops = await page.evaluate(() => ({
      requests: window.testRequests.filter(item => !String(item.url).includes('ai.example') && !String(item.url).includes('other.example')).length,
      bookmarks: window.testTree[0].children[0].children[0].children.length,
    }));
    assert.equal(ops.requests, 0);
    assert.equal(ops.bookmarks, 1);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('export journey keeps special characters, duplicate addresses and says import adds', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'zh-CN' });
    const tree = [{id:'0',title:'',children:[
      {id:'1',title:'Bookmarks bar',parentId:'0',index:0,children:[]},
      {id:'2',title:'Other bookmarks',parentId:'0',index:1,children:[]},
    ]}];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => { window.testGrantDefault = true; window.testDownloads = []; });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.evaluate(() => window.chrome.storage.local.set({ language: 'zh' }));
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.match(await page.locator('#library-list').innerText(), /还没有书签/);
    await page.locator('[data-view="settings"]').click();
    const card = await page.locator('.setting-card', { has: page.locator('#export-bookmarks') }).innerText();
    assert.match(card, /导出插件数据/);
    assert.match(card, /不是整份书签库/);
    assert.match(card, /导出书签（HTML）/);
    assert.match(card, /不含这些笔记/);
    assert.match(card, /不含按意思找的向量索引/);
    const emptyHtml = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    assert.match(emptyHtml.suggestedFilename(), /^bookmarks-\d{4}-\d{2}-\d{2}-\d{4}\.html$/);
    const emptyFile = readFileSync(await emptyHtml.path(), 'utf8');
    assert.equal(emptyFile.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>'), true);
    assert.equal(emptyFile.includes('<DT>'), false);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const other = window.testTree[0].children[1];
      bar.children = [
        {id:'shelf', title:'Shelf / Inner', parentId:'1', index:0, dateAdded:1700000001000, children:[
          {id:'kept', title:'Kept "page"', url:'https://example.com/kept?q=1&x=2', parentId:'shelf', index:0, dateAdded:1700000002000},
        ]},
        {id:'empty', title:'Empty shelf', parentId:'1', index:1, dateAdded:1700000003000, children:[]},
        {id:'again', title:'Again', url:'https://example.com/kept?q=1&x=2', parentId:'1', index:2, dateAdded:1700000004000},
      ];
      other.children = [
        {id:'other-item', title:'Other page', url:'https://example.com/other', parentId:'2', index:0, dateAdded:1700000005000},
      ];
    });
    await page.evaluate(() => window.chrome.storage.local.set({
      metadata: { kept: { note: 'Keep this note', summary: 'Short summary', tags: ['guide', 'local'] } },
      checks: { kept: { status: 'online' } },
      history: [{ id: 'h1', bookmarkId: 'kept', title: 'Kept "page"', url: 'https://example.com/kept?q=1&x=2', fromPath: 'Shelf', toPath: 'Inner', at: 1 }],
      protectionRules: { shelf: { protect: true } },
      profiles: [{ id: 'p1', name: 'Local', baseUrl: 'http://127.0.0.1:9/v1', model: 'mock' }],
      analysisJob: { jobId: 'j1', pending: ['kept'], complete: [] },
      semanticIndex: { vectors: [[1, 0.5]] },
    }));
    await page.locator('#scope-select').selectOption('shelf');
    await page.waitForFunction(() => document.querySelector('#export-bookmarks').textContent.includes('Shelf / Inner'));
    const scoped = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    assert.match(scoped.suggestedFilename(), /^bookmarks-\d{4}-\d{2}-\d{2}-\d{4}-Shelf Inner\.html$/);
    const html = readFileSync(await scoped.path(), 'utf8');
    assert.equal(html.includes('Shelf / Inner'), true);
    assert.equal(html.includes('Kept &quot;page&quot;'), true);
    assert.equal(html.includes('https://example.com/kept?q=1&amp;x=2'), true);
    assert.equal(html.includes('Keep this note'), false);
    assert.equal(html.includes('Short summary'), false);
    assert.equal(html.includes('Empty shelf'), false);
    assert.equal(html.includes('Other page'), false);
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => document.querySelector('#export-bookmarks').textContent === '导出书签（HTML）');
    const full = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    const fullHtml = readFileSync(await full.path(), 'utf8');
    assert.equal(fullHtml.split('https://example.com/kept?q=1&amp;x=2').length - 1, 2);
    assert.equal(fullHtml.includes('>Empty shelf</H3>'), true);
    assert.equal(fullHtml.includes('Other page'), true);
    assert.equal(fullHtml.includes('Keep this note'), false);
    await page.evaluate(() => {
      if (!HTMLAnchorElement.prototype.__exportNameHook) {
        const anchorClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (this.download) window.testDownloads.unshift({ filename: this.download, state: 'complete' });
          return anchorClick.call(this);
        };
        HTMLAnchorElement.prototype.__exportNameHook = true;
      }
    });
    const dataFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    assert.match(dataFile.suggestedFilename(), /^bookmark-companion-data-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
    await page.waitForFunction(name => (document.querySelector('#toast')?.textContent || '').includes(name) && (document.querySelector('#toast')?.textContent || '').includes('不能把该文件再读回来'), dataFile.suggestedFilename());
    const payload = JSON.parse(readFileSync(await dataFile.path(), 'utf8'));
    assert.equal(payload.metadata.kept.note, 'Keep this note');
    assert.equal(payload.metadata.kept.summary, 'Short summary');
    assert.deepEqual(payload.metadata.kept.tags, ['guide', 'local']);
    assert.equal(payload.checks.kept.status, 'online');
    assert.equal(payload.history[0].title, 'Kept "page"');
    assert.equal(payload.history[0].url, 'https://example.com/kept?q=1&x=2');
    assert.equal(payload.protectionRules.shelf.protect, true);
    assert.equal(payload.profiles[0].model, 'mock');
    assert.equal(payload.analysisJob.jobId, 'j1');
    assert.equal(payload.semanticIndex, undefined);
    assert.equal(JSON.stringify(payload).includes('apiKey'), false);
    const before = await page.evaluate(() => window.testTree[0].children[0].children.length);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push(
        {id:'added-1', title:'Added one', url:'https://example.com/added', parentId:'1', dateAdded:Date.now()},
        {id:'added-2', title:'Added two', url:'https://example.com/kept?q=1&x=2', parentId:'1', dateAdded:Date.now()},
        {id:'shelf-2', title:'Shelf / Inner', parentId:'1', children:[
          {id:'added-3', title:'Inner page', url:'https://example.com/inner', parentId:'shelf-2', dateAdded:Date.now()},
        ]},
      );
      bar.children.forEach((item, index) => { item.index = index; });
      window.emitBookmark('imported');
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /新增 3 条/);
    assert.match(notice, /没有合并/);
    assert.match(notice, /并排留下/);
    assert.match(notice, /这是追加/);
    const after = await page.evaluate(() => window.testTree[0].children[0].children.length);
    assert.equal(after, before + 3);
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('bookmark html export downloads netscape html for the selected scope', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Test A',parentId:'1',index:0,children:[
        {id:'a',title:'Docs',url:'https://example.com/docs',parentId:'2',index:0},
        {id:'4',title:'Nested',parentId:'2',index:1,children:[
          {id:'b',title:'Guide',url:'https://example.com/guide',parentId:'4',index:0}
        ]}
      ]},
      {id:'3',title:'Test B',parentId:'1',index:1,children:[
        {id:'c',title:'Tutorial',url:'https://example.com/tutorial',parentId:'3',index:0}
      ]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testBookmarkOps = { move: 0, remove: 0, update: 0, create: 0 };
      window.testRequests = [];
      for (const name of ['move', 'remove', 'update', 'create']) {
        const original = window.chrome.bookmarks[name];
        window.chrome.bookmarks[name] = async (...args) => {
          window.testBookmarkOps[name] += 1;
          return original ? original(...args) : undefined;
        };
      }
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.locator('[data-view="settings"]').click();
    assert.equal(await page.locator('#export-bookmarks').textContent(), 'Export bookmarks (HTML)');
    const download = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    assert.match(download.suggestedFilename(), /^bookmarks-\d{4}-\d{2}-\d{2}-\d{4}\.html$/);
    await page.waitForFunction(name => (document.querySelector('#toast')?.textContent || '').includes(name), download.suggestedFilename());
    assert.match(await page.locator('#toast').innerText(), /may not have been saved/);
    const exportCard = await page.locator('.setting-card', { has: page.locator('#export-bookmarks') }).innerText();
    assert.match(exportCard, /local date and time/);
    assert.match(exportCard, /summaries and tags/);
    assert.match(exportCard, /cannot read the extension data file back in/);
    const exported = require('node:fs').readFileSync(await download.path(), 'utf8');
    assert.equal(exported.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>'), true);
    assert.equal(exported.includes('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">'), true);
    assert.equal(exported.includes('<TITLE>Bookmarks</TITLE>'), true);
    assert.equal(exported.includes('<H1>Bookmarks</H1>'), true);
    const folder = exported.indexOf('>Test A</H3>');
    const nestedFolder = exported.indexOf('>Nested</H3>');
    const guide = exported.indexOf('https://example.com/guide');
    const docs = exported.indexOf('https://example.com/docs');
    assert.ok(folder >= 0 && folder < nestedFolder && nestedFolder < guide);
    assert.ok(folder < docs && docs < nestedFolder);
    assert.equal(exported.includes('https://example.com/tutorial'), true);
    assert.equal(exported.includes('>Test B</H3>'), true);
    await page.locator('#scope-select').selectOption('2');
    await page.waitForFunction(() => document.querySelector('#summary .stat-number').textContent === '2');
    await page.waitForFunction(() => document.querySelector('#export-bookmarks').textContent === 'Export “Test A” (HTML)');
    const scopedDownload = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    assert.match(scopedDownload.suggestedFilename(), /^bookmarks-\d{4}-\d{2}-\d{2}-\d{4}-Test A\.html$/);
    assert.notEqual(scopedDownload.suggestedFilename(), download.suggestedFilename());
    const scoped = require('node:fs').readFileSync(await scopedDownload.path(), 'utf8');
    assert.equal(scoped.includes('https://example.com/docs'), true);
    assert.equal(scoped.includes('https://example.com/guide'), true);
    assert.equal(scoped.includes('https://example.com/tutorial'), false);
    assert.equal(scoped.includes('Test B'), false);
    await page.evaluate(() => {
      window.testData.metadata = { a: { note: 'Keep this note', summary: 'Short summary', tags: ['guide', 'local'] } };
      window.testData.checks = { a: { status: 'online' } };
      window.testData.history = [{ id: 'h1', title: 'Docs', url: 'https://example.com/docs', action: 'move' }];
      window.testData.protectionRules = { '2': { protect: true } };
      window.testData.profiles = [{ id: 'p1', name: 'Local', baseUrl: 'http://127.0.0.1:9/v1', model: 'mock' }];
      window.testDownloads = [];
    });
    const dataDownload = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    assert.match(dataDownload.suggestedFilename(), /^bookmark-companion-data-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
    await page.waitForFunction(name => (document.querySelector('#toast')?.textContent || '').includes(name) && (document.querySelector('#toast')?.textContent || '').includes('may not have been saved'), dataDownload.suggestedFilename());
    assert.match(exportCard, /notes you wrote/);
    assert.match(exportCard, /summaries and tags/);
    assert.match(exportCard, /not the whole bookmark library|search-by-meaning index/);
    const payload = JSON.parse(require('node:fs').readFileSync(await dataDownload.path(), 'utf8'));
    assert.equal(payload.metadata.a.note, 'Keep this note');
    assert.equal(payload.metadata.a.summary, 'Short summary');
    assert.deepEqual(payload.metadata.a.tags, ['guide', 'local']);
    assert.equal(payload.checks.a.status, 'online');
    assert.equal(payload.history[0].title, 'Docs');
    assert.equal(payload.history[0].url, 'https://example.com/docs');
    assert.equal(payload.protectionRules['2'].protect, true);
    assert.equal(payload.profiles[0].model, 'mock');
    assert.equal(payload.semanticIndex, undefined);
    assert.equal(Object.hasOwn(payload, 'language'), false);
    const stamp = dataDownload.suggestedFilename().match(/(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})/);
    const exportedAt = new Date(payload.exportedAt);
    assert.equal(exportedAt.getFullYear(), Number(stamp[1]));
    assert.equal(exportedAt.getMonth() + 1, Number(stamp[2]));
    assert.equal(exportedAt.getDate(), Number(stamp[3]));
    assert.equal(exportedAt.getHours(), Number(stamp[4]));
    assert.equal(exportedAt.getMinutes(), Number(stamp[5]));
    await page.locator('#scope-select').selectOption('all');
    await page.evaluate(() => { window.testTree[0].children[0].children = []; });
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.length), 0);
    await page.evaluate(() => {
      window.testDownloads = [];
      if (!HTMLAnchorElement.prototype.__exportNameHook) {
        const anchorClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (this.download) window.testDownloads.unshift({ filename: this.download, state: 'complete' });
          return anchorClick.call(this);
        };
        HTMLAnchorElement.prototype.__exportNameHook = true;
      }
    });
    const emptyDownload = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    await page.waitForFunction(name => (document.querySelector('#toast')?.textContent || '').includes(name) && !(document.querySelector('#toast')?.textContent || '').includes('may not have been saved'), emptyDownload.suggestedFilename());
    assert.match(await page.locator('#toast').innerText(), /cannot read that file back in, and importing an HTML bookmark file does not change language, sort or search engines/);
    const emptyPayload = JSON.parse(require('node:fs').readFileSync(await emptyDownload.path(), 'utf8'));
    assert.equal(emptyPayload.metadata.a.note, 'Keep this note');
    assert.deepEqual(emptyPayload.metadata.a.tags, ['guide', 'local']);
    assert.equal(emptyPayload.history.length, 1);
    assert.equal(emptyPayload.analysisJob, null);
    assert.equal(emptyPayload.semanticIndex, undefined);
    await page.evaluate(() => window.chrome.storage.local.set({
      metadata: {}, checks: {}, history: [], protectionRules: {}, profiles: [], analysisJob: null,
    }));
    const clearedDownload = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    await page.waitForFunction(name => (document.querySelector('#toast')?.textContent || '').includes(name), clearedDownload.suggestedFilename());
    const cleared = JSON.parse(require('node:fs').readFileSync(await clearedDownload.path(), 'utf8'));
    assert.deepEqual(cleared.metadata, {});
    assert.deepEqual(cleared.checks, {});
    assert.deepEqual(cleared.history, []);
    assert.deepEqual(cleared.protectionRules, {});
    assert.deepEqual(cleared.profiles, []);
    assert.equal(cleared.analysisJob, null);
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="settings"]').click();
    const emptyHtml = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    const emptyFile = require('node:fs').readFileSync(await emptyHtml.path(), 'utf8');
    assert.equal(emptyFile.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>'), true);
    assert.equal(emptyFile.includes('<DT>'), false);
    await page.locator('#refresh-button').click();
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({ id: '9', title: 'Brought', parentId: '1', index: 0, children: [
        { id: 'n1', title: 'Docs', url: 'https://example.com/docs', parentId: '9', index: 0 },
        { id: 'n2', title: 'Extra', url: 'https://example.com/extra', parentId: '9', index: 1 },
      ] });
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Import finished'));
    const imported = await page.locator('#toast').innerText();
    assert.match(imported, /2 added/);
    assert.match(imported, /The library now has 2/);
    assert.match(imported, /Nothing was merged or skipped|No address was already here/);
    assert.match(imported, /cannot be undone here/);
    assert.equal(payload.metadata.a.note, 'Keep this note');
    const exportOps = await page.evaluate(() => ({ ops: window.testBookmarkOps, requests: window.testRequests.length, metadata: window.testData.metadata }));
    assert.deepEqual(exportOps.ops, { move: 0, remove: 0, update: 0, create: 0 });
    assert.equal(exportOps.requests, 0);
    assert.deepEqual(exportOps.metadata, {});
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('link check asks on the confirm click and stays put when site access is declined', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Example folder',parentId:'1',children:[
        {id:'a',title:'Example page',url:'https://example.com/',parentId:'2',index:0}
      ]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const logs = []; page.on('console', message => { if (message.type() === 'error') logs.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    try {
      await page.locator('#workspace').waitFor({ state: 'visible', timeout: 1500 }).catch(async () => { throw new Error('TOAST:' + await page.locator('#toast').innerText() + ' PROG:' + await page.locator('#check-progress').innerText()); });
    } catch (error) {
      throw new Error(`grant errors:${errors.join('|')} onboarding:${await page.locator('#onboarding').isVisible()} workspace:${await page.locator('#workspace').isHidden()} toast:${await page.locator('#toast').textContent()}`);
    }
    await page.locator('[data-view="health"]').click();
    assert.equal(await page.locator('#check-links').textContent(), 'Check “All bookmarks”');
    await page.locator('#scope-select').selectOption('2');
    await page.waitForFunction(() => document.querySelector('#check-links').textContent === 'Check “Example folder”');
    await page.evaluate(() => { document.querySelector('#check-progress').textContent = 'Check stopped. Looked at 5, skipped 3, could not check 0. No bookmarks were deleted.'; });
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => document.querySelector('#check-progress').textContent === '');
    await page.evaluate(() => { window.testData.checks = { a: { status: 'online', httpStatus: 200, kind: 'online' } }; });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="health"]').click();
    await page.waitForFunction(() => document.querySelector('#health-list').innerText.includes('All bookmarks') && document.querySelector('#health-list').innerText.includes('Example page'));
    await page.locator('#scope-select').selectOption('1');
    await page.waitForFunction(() => document.querySelector('#check-progress').textContent === '' && document.querySelector('#health-list').innerText.includes('Bookmarks bar'));
    await page.evaluate(() => { window.permissionRequests = []; window.permissionDecision = false; });
    await page.locator('#check-links').click();
    const dialog = page.locator('#health-confirm');
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.permissionRequests.length), 0);
    await page.locator('#check-links').click();
    await dialog.waitFor();
    const copy = await dialog.innerText();
    assert.match(copy, /Check links in “Bookmarks bar”/);
    assert.match(copy, /This pass will look at 1 bookmark\./);
    assert.match(copy, /Nothing is deleted/);
    assert.equal(await page.evaluate(() => window.permissionRequests.length), 0);
    await dialog.getByRole('button', { name: 'Not now' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.permissionRequests.length), 0);
    assert.equal(await page.locator('#check-links').isDisabled(), false);
    assert.equal(await page.locator('#check-progress').textContent(), '');
    await page.locator('#check-links').click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Continue the check' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Site access was not allowed'));
    const denied = await page.evaluate(() => ({
      requests: window.permissionRequests,
      progress: document.querySelector('#check-progress').textContent,
      disabled: document.querySelector('#check-links').disabled,
      fetches: window.testRequests.length,
      sites: document.querySelector('#permission-status')?.innerText || ''
    }));
    assert.equal(denied.requests.length, 1);
    assert.deepEqual(denied.requests[0].origins, ['http://*/*', 'https://*/*']);
    assert.match(denied.progress, /this check does not start/);
    assert.match(denied.progress, /This scope has 1 bookmark/);
    assert.match(denied.progress, /No address is opened/);
    assert.match(denied.progress, /nothing was deleted/);
    assert.equal(denied.disabled, false);
    assert.equal(denied.fetches, 0);
    await page.locator('[data-view="settings"]').click();
    await page.waitForFunction(() => (document.querySelector('#permission-status')?.innerText || '').includes('Websites: not allowed'));
    const sites = await page.locator('#permission-status').innerText();
    assert.match(sites, /Link check does not start until this is allowed/);
    assert.match(sites, /This scope has 1 bookmark/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('不启动'));
    const zhProgress = await page.locator('#check-progress').innerText();
    assert.match(zhProgress, /当前范围有 1 条/);
    assert.match(zhProgress, /没有打开任何网址/);
    assert.match(await page.locator('#toast').innerText(), /当前范围有 1 条/);
    assert.match(await page.locator('#permission-status').innerText(), /网站：未允许/);
    assert.match(await page.locator('#permission-status').innerText(), /当前范围有 1 条/);
    await page.locator('#language-toggle').click();
    await page.locator('[data-view="health"]').click();
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.permissionRequests = [];
      window.chrome.permissions.request = async request => {
        window.permissionRequests.push(request);
        const error = new Error('This function must be called during a user gesture');
        throw error;
      };
    });
    await page.locator('#check-links').click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Continue the check' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('user gesture'));
    const failed = await page.evaluate(() => ({
      toast: document.querySelector('#toast').textContent,
      progress: document.querySelector('#check-progress').textContent,
      disabled: document.querySelector('#check-links').disabled,
      fetches: window.testRequests.length
    }));
    assert.match(failed.toast, /Could not request permission/);
    assert.match(failed.toast, /Nothing started/);
    assert.match(failed.toast, /user gesture/);
    assert.match(failed.progress, /this check does not start/);
    assert.match(failed.progress, /This scope has 1 bookmark/);
    assert.equal(failed.disabled, false);
    assert.equal(failed.fetches, 0);
    assert.deepEqual(errors, []);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /Could not request link-check permission/);
    assert.match(logs[0], /user gesture/);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('long titles stay readable in the in-page move confirm and Escape cancels', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const longTitle = '超长中文标题'.repeat(40) + ' ' + 'VeryLongEnglishTitle'.repeat(20);
  const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
    {id:'2',title:'Example folder',parentId:'1',children:[
      {id:'a',title:'Shared title',url:'https://example.com/a',parentId:'2',index:0},
      {id:'b',title:'Shared title',url:'https://example.com/a',parentId:'2',index:1}
    ]},
    {id:'3',title:'Other folder',parentId:'1',children:[
      {id:'c',title:longTitle,url:'https://example.com/long',parentId:'3',index:0}
    ]}
  ]}]}];
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    const row = page.locator('#organize-list .bookmark-row', { hasText: longTitle.slice(0, 24) });
    await row.locator('button', { hasText: 'Move here' }).click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    const shown = await dialog.locator('dd').first().innerText();
    assert.equal(shown, longTitle);
    assert.equal(await dialog.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    const box = await dialog.locator('.confirm-card').boundingBox();
    assert.ok(box.height < 700);
    const parentBefore = await page.evaluate(() => (function find(node){ if(node.id==='c') return node.parentId; for (const child of node.children||[]) { const found=find(child); if(found) return found; } })(window.testTree[0]));
    await page.keyboard.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => (function find(node){ if(node.id==='c') return node.parentId; for (const child of node.children||[]) { const found=find(child); if(found) return found; } })(window.testTree[0])), parentBefore);
    await row.locator('button', { hasText: 'Move here' }).click();
    await dialog.waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Continue' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    assert.equal(await page.evaluate(() => document.getElementById('action-confirm').contains(document.activeElement)), true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => (function find(node){ if(node.id==='c') return node.parentId; for (const child of node.children||[]) { const found=find(child); if(found) return found; } })(window.testTree[0])), parentBefore);
    assert.equal(await row.locator('button', { hasText: 'Move here' }).evaluate(node => document.activeElement === node), true);
    await row.locator('button', { hasText: 'Move here' }).click();
    await dialog.waitFor();
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.querySelector('#action-confirm h2')?.textContent === '确认移动此书签？');
    assert.deepEqual(await dialog.locator('button').evaluateAll(nodes => nodes.map(node => node.textContent)), ['EN', '暂时不用', '继续']);
    assert.equal(await dialog.locator('dt').first().textContent(), '标题');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await row.getByRole('button', { name: '移过去' }).evaluate(node => document.activeElement === node), true);
    assert.match(await page.locator('#toast').textContent(), /没有进行任何修改/);
    assert.equal(await page.evaluate(() => (function find(node){ if(node.id==='c') return node.parentId; for (const child of node.children||[]) { const found=find(child); if(found) return found; } })(window.testTree[0])), parentBefore);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('a missing destination says nothing moved and skips the confirm', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
    {id:'2',title:'Inbox',parentId:'1',children:[
      {id:'a',title:'Stay put',url:'https://alpha.example/a',parentId:'2',index:0}
    ]},
    {id:'3',title:'Notes',parentId:'1',children:[
      {id:'b',title:'Already here',url:'https://alpha.example/b',parentId:'3',index:0},
      {id:'c',title:'Also here',url:'https://alpha.example/c',parentId:'3',index:1}
    ]},
    {id:'4',title:'Doomed',parentId:'1',children:[]}
  ]}]}];
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    const row = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Stay put' });
    await row.waitFor();
    await row.locator('button', { hasText: 'Change folder' }).click();
    await row.locator('select').selectOption({ label: 'Bookmarks bar / Doomed' });
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children = bar.children.filter(item => item.id !== '4');
    });
    const parentBefore = await page.evaluate(() => (function find(node){ if(node.id==='a') return node.parentId; for (const child of node.children||[]) { const found=find(child); if(found) return found; } })(window.testTree[0]));
    await row.locator('button', { hasText: 'Move here' }).click();
    await page.waitForFunction(() => document.querySelector('#toast') && !document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes('no longer here'));
    assert.equal(await page.locator('#action-confirm').count(), 0);
    assert.match(await page.locator('#toast').innerText(), /Nothing was moved/);
    assert.equal(await page.evaluate(() => (function find(node){ if(node.id==='a') return node.parentId; for (const child of node.children||[]) { const found=find(child); if(found) return found; } })(window.testTree[0])), parentBefore);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('view choices persist across reload and restore defaults leaves bookmarks', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
    {id:'a',title:'Alpha',url:'https://example.com/a',parentId:'1',index:0,dateAdded:1},
    {id:'b',title:'Beta',url:'https://example.com/b',parentId:'1',index:1,dateAdded:Date.now()+60000}
  ]}]}];
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      const storage = window.chrome.storage.local;
      const readSaved = () => { try { return JSON.parse(localStorage.getItem('p10-view') || '{}'); } catch { return {}; } };
      window.chrome.storage.local = {
        get: async keys => {
          const pageValue = await storage.get(keys);
          const saved = readSaved();
          const pick = source => {
            if (typeof keys === 'string') return keys in source ? { [keys]: source[keys] } : {};
            if (Array.isArray(keys)) return Object.fromEntries(keys.filter(key => key in source).map(key => [key, source[key]]));
            return { ...(keys || {}), ...source };
          };
          return { ...pick(pageValue), ...pick(saved) };
        },
        set: async values => {
          localStorage.setItem('p10-view', JSON.stringify({ ...readSaved(), ...values }));
          await storage.set(values);
        }
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#library-sort').selectOption('title');
    await page.locator('#new-only').check();
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').click();
    await page.locator('#engine-google').uncheck();
    await page.locator('#engine-ddg').check();
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.reload();
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#library-sort').inputValue(), 'title');
    assert.equal(await page.locator('#new-only').isChecked(), true);
    assert.equal(await page.locator('#engine-google').isChecked(), false);
    assert.equal(await page.locator('#engine-ddg').isChecked(), true);
    const before = await page.evaluate(() => JSON.stringify(window.testTree));
    await page.locator('[data-view="settings"]').click();
    await page.locator('#restore-defaults').click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /Chinese/);
    assert.match(await dialog.innerText(), /never stored/);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.equal(await page.locator('#library-sort').inputValue(), 'recent');
    assert.equal(await page.locator('#new-only').isChecked(), false);
    assert.equal(await page.locator('#engine-google').isChecked(), true);
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="library"]').click();
    await page.locator('#new-only').check();
    await page.waitForFunction(() => document.querySelector('#library-count').textContent.includes('显示 1 / 共 2'));
    assert.match(await page.locator('#library-list').textContent(), /Beta/);
    assert.equal(await page.getByText('Alpha', {exact:true}).count(), 0);
    await page.locator('#search-input').fill('Alpha');
    await page.waitForFunction(() => document.querySelector('#library-list').textContent.includes('取消勾选'));
    assert.match(await page.locator('#library-count').textContent(), /显示 0 \/ 共 2/);
    await page.locator('#search-input').fill('');
    await page.locator('#new-only').uncheck();
    assert.equal(await page.locator('#engine-bing').isChecked(), true);
    assert.equal(await page.locator('#engine-ddg').isChecked(), false);
    assert.equal(await page.evaluate(() => JSON.stringify(window.testTree)), before);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});


test('analysis scope names the first 20 and a failed reply says bookmarks stay', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    const children = [];
    for (let index = 1; index <= 21; index += 1) children.push({ id:'s'+index, title:'Scope '+index, url:'https://scope.example.com/'+index, parentId:'4', index:index-1 });
    await context.addInitScript(chromeMock, [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'4',title:'Scope folder',parentId:'1',children}
    ]}]}]);
    const page = await context.newPage();
    installPageDialog(page);
    const dialogs = [];
    page.on('dialog', dialog => { dialogs.push(dialog.message()); if (dialogs.length === 1) return dialog.dismiss(); return dialog.accept(); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state:'visible' });
    await page.locator('#scope-select').selectOption('4');
    await page.waitForFunction(() => document.querySelector('#summary .stat-number').textContent === '21');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    assert.equal(await page.locator('#run-ai').textContent(), 'Analyze the first 20 in scope');
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#run-ai').click();
    await page.waitForTimeout(300);
    assert.match(dialogs.at(-1) || '', /first 20/);
    assert.match(dialogs.at(-1) || '', /21 can be sent/);
    assert.match(dialogs.at(-1) || '', /most recently added/);
    assert.match(dialogs.at(-1) || '', /not sent this time/);
    assert.equal((dialogs.at(-1).match(/• Scope /g) || []).length, 20);
    assert.match(dialogs.at(-1), /The other 1 stay unsent/);
    assert.match(dialogs.at(-1), /Scope 21/);
    assert.doesNotMatch(dialogs.at(-1), /• Scope 1 —/);
    await page.evaluate(() => {
      window.fetch = async () => new Response(JSON.stringify({ choices:[{ message:{ content:'not-json' } }] }), { status:200, headers:{ 'content-type':'application/json' } });
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#scope-select').selectOption('all');
    const only = page.locator('#library-list .bookmark-row').filter({ hasText: 'Scope 21' });
    await only.getByRole('button', { name:'Analyze with AI' }).click();
    assert.equal(await page.locator('#run-ai').textContent(), 'Analyze selected bookmark');
    await page.locator('#run-ai').click();
    await page.waitForTimeout(300);
    const single = dialogs.at(-1) || '';
    assert.match(single, /Send 1 bookmark in this scope/);
    assert.match(single, /\n1 bookmark\n/);
    assert.doesNotMatch(single, /1 bookmarks/);
    assert.doesNotMatch(single, /条书签/);
    assert.doesNotMatch(single, /first 20/);
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('not usable'));
    const statusNow = await page.locator('#ai-status').textContent();
    const failed = await page.locator('#ai-status').textContent();
    assert.match(failed, /no bookmarks were changed/i);
    assert.match(failed, /Try again/);
    assert.equal(await page.evaluate(() => Object.keys(window.testData.metadata || {}).length), 0);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('link check keeps finished rows when stopped and asks before removing one', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'en-US' });
    const children = [
      { id:'ok', title:'Reachable page', url:'https://ok.example.com/page', parentId:'1', index:0 },
      { id:'slow', title:'Slow page', url:'https://slow.example.com/page', parentId:'1', index:1 },
      { id:'later', title:'Later page', url:'https://later.example.com/page', parentId:'1', index:2 }
    ];
    await context.addInitScript(chromeMock, [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children}]}]);
    const page = await context.newPage();
    installPageDialog(page);
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        window.testRequests.push({ url: href });
        if (href.includes('slow.example.com')) return new Promise(() => {});
        if (href.includes('later.example.com')) return new Promise(() => {});
        if (href.includes('ok.example.com')) return new Response('', { status:200, headers:{ 'content-type':'text/plain' } });
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        return new Response('', { status:404 });
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state:'visible' });
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    const dialog = page.locator('#health-confirm');
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /This pass will look at 3 bookmarks/);
    await dialog.getByRole('button', { name:'Continue the check' }).click();
    await page.waitForFunction(() => /Checking \d+ \/ 3/.test(document.querySelector('#check-progress')?.textContent || '') && (document.querySelector('#check-progress')?.textContent || '').includes('still waiting'));
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('1');
    await page.locator('#rule-noCheck').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => window.testData.protectionRules && window.testData.protectionRules["1"] && window.testData.protectionRules["1"].noCheck === true);
    for (const id of ['#rule-protect', '#rule-noCloud', '#rule-noCheck', '#rule-noSearch']) await page.locator(id).uncheck();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => !window.testData.protectionRules || window.testData.protectionRules["1"] === undefined);
    await page.locator('[data-view="health"]').click();
    await page.locator('#stop-check').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Check stopped'));
    const stopped = await page.locator('#health-list').innerText();
    assert.match(stopped, /Reachable/);
    assert.match(stopped, /Not checked this time/);
    assert.match(await page.locator('#check-progress').textContent(), /were not checked this time/);
    assert.match(await page.locator('#check-progress').textContent(), /This check did not delete a bookmark/);
    assert.equal(await page.locator('#check-links').isDisabled(), false);
    const saved = await page.evaluate(() => window.testData.checks);
    assert.equal(saved.ok.status, 'online');
    assert.equal(saved.slow.status, 'not-checked');
    assert.equal(saved.later.status, 'not-checked');
    assert.ok(['in-flight', 'stopped'].includes(saved.slow.reason));
    assert.ok(['in-flight', 'stopped'].includes(saved.later.reason));
    await page.locator('[data-view="library"]').click();
    await page.locator('[data-view="health"]').click();
    await page.waitForFunction(() => document.querySelector('#health-list').innerText.includes('Not checked this time'));
    assert.match(await page.locator('#health-list').innerText(), /Reachable page/);
    assert.match(await page.locator('#health-list').innerText(), /stay on this device/);
    await page.locator('#check-links').click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name:'Continue the check' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Checking 1 / 3'));
    await page.locator('#stop-check').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Check stopped'));
    await page.evaluate(() => {
      const node = window.testTree[0].children[0];
      node.children.push({ id:'missing', title:'Missing page', url:'https://missing.example.com/gone', parentId:'1', index:3 });
      window.testData.checks.missing = { status:'not-found', httpStatus:404, checkedAt:1, checked:[{ status:'not-found', httpStatus:404, checkedAt:1 }] };
    });
    await page.locator('#refresh-button, [data-i18n="refresh"]').click();
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name:'Did not open' }).click();
    const failedOnly = await page.locator('#health-list').innerText();
    assert.match(failedOnly, /Missing page/);
    assert.doesNotMatch(failedOnly, /Reachable page/);
    assert.match(failedOnly, /Listed 1 of 1 result in this filter/);
    await page.getByRole('button', { name:'Remove bookmark' }).click();
    await page.locator('#action-confirm').waitFor();
    assert.match(await page.locator('#action-confirm').innerText(), /Remove this bookmark/);
    assert.match(await page.locator('#action-confirm').innerText(), /never deletes/);
    await page.locator('#action-confirm').getByRole('button', { name:'Not now' }).click();
    assert.match(await page.locator('#toast').textContent(), /Nothing was changed/);
    await page.getByRole('button', { name:'Remove bookmark' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'Continue' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Removed'));
    const after = await page.evaluate(() => ({
      stillThere: JSON.stringify(window.testTree).includes('missing.example.com'),
      check: window.testData.checks.missing || null,
      removed: (window.testData.history || []).some(item => item.action === 'remove' && item.title === 'Missing page')
    }));
    assert.equal(after.stillThere, false);
    assert.equal(after.check, null);
    assert.equal(after.removed, true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});


test('large duplicate lists say what is hidden and undo the newest removal first', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (res.headersSent) return;
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const same = [];
    const other = [];
    for (let i = 0; i < 105; i++) {
      const url = `https://dup.example/item-${i}`;
      same.push({ id: `a${i}`, title: i === 0 ? 'Quote "keep" <tag> & slash / end' : `Keep ${i}`, url, parentId: '2', index: same.length });
      other.push({ id: `b${i}`, title: `Drop ${i}`, url: `${url}#part`, parentId: '3', index: other.length });
    }
    same.push({ id: 'solo', title: 'Only this title', url: 'https://solo.example/one', parentId: '2', index: same.length });
    other.push({ id: 'title-twin', title: 'Only this title', url: 'https://solo.example/two', parentId: '3', index: other.length });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Notes', parentId: '1', children: same },
      { id: '3', title: 'Later', parentId: '1', children: other },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      const storage = window.chrome.storage.local;
      const readSaved = () => { try { return JSON.parse(localStorage.getItem('p15-history') || '{}'); } catch { return {}; } };
      window.chrome.storage.local = {
        get: async keys => {
          const pageValue = await storage.get(keys);
          const saved = readSaved();
          const pick = source => {
            if (typeof keys === 'string') return keys in source ? { [keys]: source[keys] } : {};
            if (Array.isArray(keys)) return Object.fromEntries(keys.filter(key => key in source).map(key => [key, source[key]]));
            return { ...(keys || {}), ...source };
          };
          const base = pick(pageValue);
          const persisted = pick(saved);
          return Array.isArray(keys) || typeof keys === 'string' ? { ...base, ...persisted } : { ...base, ...persisted };
        },
        set: async values => {
          localStorage.setItem('p15-history', JSON.stringify({ ...readSaved(), ...values }));
          await storage.set(values);
        }
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const list = await page.locator('#duplicates-list').innerText();
    assert.match(list, /Showing 100 of 105 groups/);
    assert.match(list, /5 more groups are not on this page/);
    assert.match(list, /At most 20 groups at once/);
    assert.match(list, /Quote "keep"/);
    assert.equal(await page.locator('.duplicate-group').count(), 100);
    assert.equal(list.includes('Only this title'), false);
    const first = page.locator('.duplicate-group').first();
    await first.getByRole('radio', { name: 'Keep this one' }).nth(1).check();
    await first.getByRole('button', { name: 'Remove the other 1' }).click();
    const confirm = page.locator('#action-confirm');
    await confirm.waitFor();
    const confirmText = await confirm.innerText();
    assert.match(confirmText, /Drop 0/);
    assert.match(confirmText, /Bookmarks bar \/ Later/);
    assert.match(confirmText, /Quote "keep"/);
    await confirm.getByRole('button', { name: 'Not now' }).click();
    assert.match(await page.locator('#toast').innerText(), /Nothing was changed/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[1].children.some(item => item.id === 'b0')), true);
    await first.getByRole('button', { name: 'Remove the other 1' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Removed 1'));
    await page.evaluate(() => {
      const original = window.chrome.bookmarks.remove;
      let held = false;
      window.chrome.bookmarks.remove = id => new Promise(resolve => {
        if (held) return resolve(original(id));
        held = true;
        window.__releaseDuplicateRemove = () => resolve(original(id));
        window.__duplicateRemoveStarted = id;
      });
    });
    const second = page.locator('.duplicate-group').first();
    await second.getByRole('button', { name: 'Remove the other 1' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.__duplicateRemoveStarted === 'b1');
    await page.locator('.duplicate-group').nth(1).getByRole('button', { name: 'Remove the other 1' }).click();
    assert.match(await page.locator('#toast').innerText(), /still being removed/);
    await page.evaluate(() => { window.__releaseDuplicateRemove(); window.__duplicateRemovePause = null; });
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Removed 1'));
    await page.locator('#duplicates-list .load-more').click();
    await page.waitForFunction(() => document.querySelector('#duplicates-list').textContent.includes('Showing 103 of 103 groups'));
    await page.locator('[data-view="activity"]').click();
    const restore = page.locator('#activity-list').getByRole('button', { name: 'Restore' });
    assert.equal(await restore.count(), 2);
    await restore.first().click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Restored'));
    const restoredTitle = await page.locator('#activity-list .bookmark-row').first().innerText();
    assert.match(restoredTitle, /Already restored/);
    assert.match(restoredTitle, /Drop 1/);
    await page.reload();
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /Restore/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[1].children.some(item => item.id === 'b0')), true);
    await page.locator('#activity-list').getByRole('button', { name: 'Restore', exact: true }).click();
    await page.waitForFunction(() => window.testTree[0].children[0].children[0].children.some(item => item.id === 'a0'));
    const finished = await page.locator('#activity-list').innerText();
    assert.match(finished, /Already restored/);
    assert.match(finished, /Quote "keep"/);
    assert.equal(finished.includes('Nothing confirmed yet'), false);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('duplicate near-matches name the difference and a moved bookmark stops the group', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'Bookmarks bar', parentId:'0', children:[
      { id:'same-a', title:'Alpha title', url:'https://dup.example/page#one', parentId:'1', index:0 },
      { id:'same-b', title:'Beta title', url:'https://dup.example/page#two', parentId:'1', index:1 },
      { id:'slash', title:'Slash title', url:'https://dup.example/page/', parentId:'1', index:2 },
      { id:'query', title:'Query title', url:'https://dup.example/page?ref=1', parentId:'1', index:3 },
      { id:'case-mark', title:'Case title', url:'https://dup.example/Page', parentId:'1', index:4 },
      { id:'track', title:'Tracked title', url:'https://dup.example/page?utm_source=mail', parentId:'1', index:5 },
      { id:'http-mark', title:'Http title', url:'http://dup.example/page', parentId:'1', index:6 },
      { id:'shelf', title:'Shelf', parentId:'1', children:[
        { id:'other-folder', title:'Same words', url:'https://dup.example/page', parentId:'shelf', index:0 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const list = await page.locator('#duplicates-list').innerText();
    assert.match(list, /Showing 2 of 2 groups/);
    assert.match(list, /Exact duplicate · 3/);
    assert.match(list, /Possible duplicate · 4/);
    assert.match(list, /Capital letters in the site name still match/);
    assert.match(list, /Only the part after # is ignored/);
    assert.match(list, /trailing slash/);
    assert.match(list, /different order/);
    assert.equal(list.includes('Slash title'), false);
    assert.equal(list.includes('Query title'), false);
    assert.equal(list.includes('Case title'), false);
    assert.equal(list.includes('Http title'), false);
    const exact = page.locator('.duplicate-group').filter({ hasText: 'Exact duplicate' });
    assert.match(await exact.innerText(), /Alpha title/);
    assert.match(await exact.innerText(), /Beta title/);
    assert.match(await exact.innerText(), /Same words/);
    assert.match(await exact.innerText(), /Shelf/);
    await exact.getByRole('radio', { name: 'Keep this one' }).nth(2).check();
    await exact.getByRole('button', { name: 'Remove the other 2' }).click();
    const dialog = page.locator('#action-confirm');
    const confirm = await dialog.innerText();
    assert.match(confirm, /Same words/);
    assert.match(confirm, /https:\/\/dup\.example\/page/);
    assert.match(confirm, /Alpha title/);
    assert.match(confirm, /Beta title/);
    await dialog.getByRole('button', { name: 'Not now' }).click();
    assert.match(await page.locator('#toast').innerText(), /Nothing was changed/);
    await page.evaluate(() => window.chrome.bookmarks.move('same-b', { parentId: 'shelf' }));
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => document.querySelector('#duplicates-list')?.innerText.includes('Bookmarks bar / Shelf') && document.querySelector('#duplicates-list')?.innerText.includes('Beta title'));
    const movedExact = page.locator('.duplicate-group').filter({ hasText: 'Exact duplicate' });
    await movedExact.locator('.bookmark-row', { hasText: 'Beta title' }).getByRole('radio', { name: 'Keep this one' }).check();
    await movedExact.getByRole('button', { name: 'Remove the other 2' }).click();
    const movedConfirm = await page.locator('#action-confirm').innerText();
    assert.match(movedConfirm, /Bookmarks bar \/ Shelf/);
    assert.match(movedConfirm, /Beta title/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Removed 2'));
    assert.equal(await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children.find(item => item.id === 'shelf');
      return shelf.children.some(item => item.id === 'same-b')
        && shelf.children.every(item => item.id !== 'other-folder')
        && window.testTree[0].children[0].children.every(item => item.id !== 'same-a');
    }), true);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Restore' }).first().click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Restored'));
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    assert.match(await page.locator('#duplicates-list').innerText(), /Alpha title/);
    await page.locator('#language-toggle').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const zh = await page.locator('#duplicates-list').innerText();
    assert.match(zh, /显示 2 \/ 2 组/);
    assert.match(zh, /完全重复 · 2/);
    assert.match(zh, /可能重复 · 3/);
    assert.match(zh, /网站名的大小写仍算一样/);
    assert.match(zh, /只差 # 后面/);
    assert.match(zh, /尾斜杠/);
    assert.match(zh, /参数顺序/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('duplicate groups keep their own choice and process together', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'Bookmarks bar', parentId:'0', children:[
      { id:'shelf', title:'Shelf', parentId:'1', children:[
        { id:'exact-keep', title:'Kept page', url:'https://dup.example/page', parentId:'shelf', index:0 },
        { id:'exact-drop', title:'Kept page', url:'https://dup.example/page#later', parentId:'shelf', index:1 },
      ]},
      { id:'inner', title:'Inner', parentId:'1', children:[
        { id:'track-keep', title:'Again', url:'https://dup.example/page?utm_source=mail', parentId:'inner', index:0 },
        { id:'second-keep', title:'Second page', url:'https://dup.example/second', parentId:'inner', index:1 },
        { id:'other-title', title:'Other title', url:'https://dup.example/other', parentId:'inner', index:2 },
        { id:'other-twin', title:'Other title', url:'https://dup.example/elsewhere', parentId:'inner', index:3 },
      ]},
      { id:'later', title:'Later', parentId:'1', children:[
        { id:'second-drop', title:'Second page', url:'https://dup.example/second#end', parentId:'later', index:0 },
      ]},
      { id:'locked', title:'Locked', parentId:'1', children:[
        { id:'lock-a', title:'Stay', url:'https://dup.example/locked', parentId:'locked', index:0 },
        { id:'lock-b', title:'Stay copy', url:'https://dup.example/locked', parentId:'locked', index:1 },
      ]},
    ]}] }];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.chrome.storage.local.set({
        metadata: {
          'exact-keep': { note: 'Keep this note', tags: ['recipe'] },
          'exact-drop': { note: 'Drop this note', tags: ['old'] },
          'track-keep': { summary: 'A short summary' },
        },
        protectionRules: { locked: { protect: true } },
      });
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const list = await page.locator('#duplicates-list').innerText();
    assert.match(list, /Showing 4 of 4 groups/);
    assert.match(list, /Exact duplicate · 2/);
    assert.match(list, /Possible duplicate · 3/);
    assert.match(list, /same title with a different address is not in this group/i);
    assert.equal(list.includes('Other title'), false);
    const exact = page.locator('.duplicate-group', { hasText: 'Kept page' }).first();
    const second = page.locator('.duplicate-group', { hasText: 'Second page' });
    const possible = page.locator('.duplicate-group', { hasText: 'Again' });
    await exact.getByRole('radio', { name: 'Keep this one' }).nth(1).check();
    await second.getByRole('radio', { name: 'Keep this one' }).nth(1).check();
    await page.locator('#refresh-button').click();
    await page.locator('.duplicate-group').first().waitFor();
    const exactAfter = page.locator('.duplicate-group', { hasText: 'Kept page' }).first();
    const secondAfter = page.locator('.duplicate-group', { hasText: 'Second page' });
    const possibleAfter = page.locator('.duplicate-group', { hasText: 'Again' });
    assert.equal(await exactAfter.getByRole('radio', { name: 'Keep this one' }).nth(1).isChecked(), true);
    assert.equal(await secondAfter.getByRole('radio', { name: 'Keep this one' }).nth(1).isChecked(), true);
    await exactAfter.getByRole('checkbox', { name: 'Process this group too' }).check();
    await possibleAfter.getByRole('checkbox', { name: 'Process this group too' }).check();
    await page.getByRole('button', { name: 'Confirm and process 2 selected' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('share a bookmark'));
    assert.equal(await page.locator('#action-confirm').count(), 0);
    await exactAfter.getByRole('checkbox', { name: 'Process this group too' }).uncheck();
    await secondAfter.getByRole('checkbox', { name: 'Process this group too' }).check();
    await page.getByRole('button', { name: 'Confirm and process 2 selected' }).click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    const confirm = await dialog.innerText();
    assert.match(confirm, /Process the 2 selected groups/);
    assert.match(confirm, /Group 1/);
    assert.match(confirm, /Group 2/);
    assert.match(confirm, /Has a note/);
    assert.match(confirm, /Has tags: recipe/);
    assert.match(confirm, /does not remove that note/);
    assert.match(confirm, /still have a note/);
    await dialog.getByRole('button', { name: 'Not now' }).click();
    assert.match(await page.locator('#toast').innerText(), /Nothing was changed/);
    await page.getByRole('button', { name: 'Confirm and process 2 selected' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Removed 3'));
    assert.equal(await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children.find(item => item.id === 'shelf');
      const inner = window.testTree[0].children[0].children.find(item => item.id === 'inner');
      const later = window.testTree[0].children[0].children.find(item => item.id === 'later');
      return shelf.children.map(item => item.id).join(',') === 'exact-keep'
        && inner.children.map(item => item.id).join(',') === 'other-title,other-twin'
        && later.children.map(item => item.id).join(',') === 'second-drop';
    }), true);
    const locked = page.locator('.duplicate-group').filter({ hasText: 'Stay copy' });
    assert.match(await locked.innerText(), /Only bookmarks that cannot be moved or removed are left/);
    assert.equal(await locked.getByRole('button', { name: /cannot be removed/ }).isDisabled(), true);
    assert.equal(await page.locator('#action-confirm').count(), 0);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Restore' }).first().click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Restored'));
    await page.locator('#language-toggle').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const zh = await page.locator('#duplicates-list').innerText();
    assert.match(zh, /不会单独成组/);
    assert.match(zh, /分开选/);
    assert.match(zh, /一次最多 20 组/);
    assert.match(zh, /完全重复 · 2/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('skipping a folder suggestion says it stays put and hides that row', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const notes = [];
    for (let i = 1; i <= 5; i++) notes.push({ id: `n${i}`, title: `Note ${i}`, url: `https://notes.example/item/${i}`, parentId: '2', index: i - 1 });
    const loose = [
      { id: 's1', title: 'Skip me', url: 'https://notes.example/loose/1', parentId: '3', index: 0 },
      { id: 's2', title: 'Move me', url: 'https://notes.example/loose/2', parentId: '3', index: 1 },
    ];
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Notes', parentId: '1', children: notes },
      { id: '3', title: 'Inbox', parentId: '1', children: loose },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list').getByText('Skip me').waitFor();
    const before = await page.locator('#organize-list').innerText();
    assert.match(before, /Put it in Bookmarks bar \/ Notes/);
    assert.match(await page.locator('#suggestion-selection').innerText(), /0 of 2 selected in this filter · 2 listed/);
    const skipRow = page.locator('#organize-list .bookmark-row', { hasText: 'Skip me' });
    await skipRow.getByRole('button', { name: 'Not now' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('will not be suggested again'));
    assert.equal(await page.evaluate(() => document.activeElement?.textContent || ''), 'Move here');
    assert.equal(await page.locator('#organize-list').getByText('Skip me').count(), 0);
    assert.match(await page.locator('#organize-list').innerText(), /Move me/);
    const moveRow = page.locator('#organize-list .bookmark-row', { hasText: 'Move me' });
    await moveRow.locator('input[type="checkbox"]').check();
    await page.locator('#apply-suggestions').click();
    const batch = page.locator('#action-confirm');
    await batch.waitFor();
    assert.match(await batch.innerText(), /Move 1 bookmark\?/);
    await batch.getByRole('button', { name: 'Not now' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Nothing was moved'));
    assert.match(await page.locator('#toast').innerText(), /cannot be moved or removed and stay where they are/);
    await moveRow.getByRole('button', { name: 'Move' }).click();
    const confirm = page.locator('#action-confirm');
    await confirm.waitFor();
    const confirmText = await confirm.innerText();
    assert.match(confirmText, /Move me/);
    assert.match(confirmText, /Bookmarks bar \/ Inbox/);
    assert.match(confirmText, /Bookmarks bar \/ Notes/);
    await confirm.getByRole('button', { name: 'Not now' }).click();
    assert.match(await page.locator('#toast').innerText(), /Nothing was changed/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[1].children.some(item => item.id === 's2')), true);
    await moveRow.getByRole('button', { name: 'Move' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.testTree[0].children[0].children[0].children.some(item => item.id === 's2'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[0].children.some(item => item.id === 's2')), true);
    await page.locator('[data-view="activity"]').click();
    const activity = await page.locator('#activity-list').innerText();
    assert.match(activity, /Moved “Move me”/);
    assert.match(activity, /From Bookmarks bar \/ Inbox to Bookmarks bar \/ Notes/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an import says what was added, what already existed, and that it cannot be undone here', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Recipes', parentId: '1', index: 0, children: [
        { id: 'a', title: 'Tomato soup', url: 'https://example.com/p18/tomato', parentId: '2', index: 0 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    assert.match(await page.locator('#summary').innerText(), /1/);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({ id: '8', title: 'Recipes', parentId: '1', index: 1, children: [
        { id: 'b', title: 'Tomato soup', url: 'https://example.com/p18/tomato#again', parentId: '8', index: 0, dateAdded: Date.now() },
        { id: 'c', title: 'New dish', url: 'https://example.com/p18/new', parentId: '8', index: 1, dateAdded: Date.now() },
      ] });
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Import finished'));
    const notice = await page.locator('#toast').innerText();
    assert.match(notice, /2 added/);
    assert.match(notice, /The library now has 3/);
    assert.match(notice, /1 address already existed/);
    assert.match(notice, /Nothing was merged or skipped/);
    assert.match(notice, /1 folder name now sits/);
    assert.match(notice, /cannot be undone here/);
    assert.match(notice, /marked New in Review/);
    assert.match(await page.locator('#import-notice').innerText(), /2 added/);
    assert.match(await page.locator('#import-notice').innerText(), /marked New in Review/);
    assert.match(await page.locator('#library-count').innerText(), /3/);
    await page.locator('#new-only').uncheck();
    await page.locator('#scope-select').selectOption('8');
    await page.locator('#library-list').getByText('New dish', { exact: true }).waitFor();
    assert.equal(await page.locator('#library-list .bookmark-title').count(), 2);
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#new-only').check();
    await page.waitForFunction(() => document.querySelector('#library-list').textContent.includes('New dish'));
    assert.equal(await page.locator('#library-list .bookmark-title').count(), 2);
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-filter-new').check();
    await page.locator('#inbox-list').getByText('New dish', { exact: true }).waitFor();
    const importedRow = page.locator('#inbox-list .bookmark-row', { hasText: 'New dish' });
    assert.match(await importedRow.innerText(), /New/);
    assert.match(await importedRow.innerText(), /Recipes/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#new-only').uncheck();
    await page.locator('#search-input').fill('soup');
    await page.waitForFunction(() => !document.querySelector('#import-notice'));
    await page.locator('#search-input').fill('');
    await page.locator('#import-notice').waitFor();
    await page.locator('#refresh-button').click();
    await page.locator('#import-notice').waitFor();
    assert.match(await page.locator('#import-notice').innerText(), /The library now has 3 bookmarks/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('导入结束'));
    assert.match(await page.locator('#import-notice').innerText(), /新增 2 条/);
    assert.match(await page.locator('#import-notice').innerText(), /标成新书签/);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({ id: '10', title: 'Recipes', parentId: '1', index: 2, children: [
        { id: 'd', title: 'Another soup', url: 'https://example.com/p18/another', parentId: '10', index: 0, dateAdded: Date.now() },
      ] });
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('导入结束'));
    const zhNotice = await page.locator('#toast').innerText();
    assert.match(zhNotice, /新增 1 条/);
    assert.match(zhNotice, /现在一共 4 条/);
    assert.match(zhNotice, /没有合并，也没有跳过|没有和原来重复的网址/);
    assert.match(zhNotice, /这是追加/);
    assert.match(zhNotice, /这里不能撤销/);
    assert.match(zhNotice, /标成新书签/);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children = [];
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('新增 0 条'));
    const emptyNotice = await page.locator('#import-notice').innerText();
    assert.match(emptyNotice, /现在一共 0 条/);
    assert.match(emptyNotice, /没有和原来重复的网址/);
    assert.match(emptyNotice, /同名目录没有并排留下/);
    assert.match(emptyNotice, /这次没有新增/);
    assert.match(emptyNotice, /不标成新书签/);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({
        id: '20', title: 'Shelf', parentId: '1', index: 0, children: [
          { id: 'inner', title: 'Inner', parentId: '20', index: 0, children: [
            { id: 'kept', title: 'Kept page', url: 'https://example.test/kept', parentId: 'inner', index: 0, dateAdded: Date.now() },
          ] },
        ],
      });
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('现在一共 1 条'));
    assert.match(await page.locator('#import-notice').innerText(), /新增 1 条/);
    assert.match(await page.locator('#import-notice').innerText(), /标成新书签/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#new-only').uncheck();
    await page.locator('#scope-select').selectOption('20');
    await page.locator('#library-list').getByText('Kept page', { exact: true }).waitFor();
    assert.match(await page.locator('#library-list').innerText(), /Shelf \/ Inner/);
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#inbox-filter-new').check();
    await page.locator('[data-view="inbox"]').click();
    const keptRow = page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' });
    await keptRow.waitFor();
    assert.match(await keptRow.innerText(), /New|新书签/);
    assert.match(await keptRow.innerText(), /Shelf/);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({ id: 'old-page', title: 'Older page', url: 'https://example.test/older', parentId: '1', index: bar.children.length, dateAdded: 1 });
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('现在一共 2 条'));
    const older = await page.locator('#toast').innerText();
    assert.match(older, /新增 1 条/);
    assert.match(older, /不标成新书签/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#new-only').check();
    assert.equal(await page.locator('#library-list').getByText('Older page', { exact: true }).count(), 0);
    assert.equal(await page.locator('#library-list').getByText('Kept page', { exact: true }).count(), 1);
    await page.evaluate(() => {
      function drop(node) {
        if (!node.children) return;
        node.children = node.children.filter(child => child.id !== 'kept');
        node.children.forEach(drop);
      }
      drop(window.testTree[0]);
      window.emitBookmark('removed');
    });
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('现在一共 1 条'));
    const afterDelete = await page.locator('#import-notice').innerText();
    assert.match(afterDelete, /导入结束时一共 2 条/);
    assert.match(afterDelete, /不标成新书签/);
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('0 条待处理'));
    assert.equal(await page.locator('#inbox-list').getByText('Kept page', { exact: true }).count(), 0);
    assert.equal(await page.locator('#inbox-list').getByText('Older page', { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('another page language and sort show up without a manual refresh', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless:true });
    const context = await browser.newContext({ locale:'zh-CN' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Notes',parentId:'1',children:[{id:'a',title:'Zebra',url:'https://example.com/z',parentId:'2',index:0},{id:'b',title:'Alpha',url:'https://example.com/a',parentId:'2',index:1}]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({state:'visible'});
    assert.match(await page.locator('h1').textContent(), /再次被发现/);
    await page.evaluate(() => {
      window.testData.language = 'en';
      window.testData.librarySort = 'title';
      const changes = { language:{newValue:'en'}, librarySort:{newValue:'title'} };
      for (const listener of window.storageListeners || []) listener(changes, 'local');
    });
    await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Your bookmarks, rediscovered.');
    assert.equal(await page.locator('#library-sort').inputValue(), 'title');
    const titles = await page.locator('#library-list .bookmark-title').allTextContents();
    assert.deepEqual(titles.slice(0, 2), ['Alpha', 'Zebra']);
    assert.deepEqual(errors, []);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.waitForTimeout(500);
    assert.match(await page.locator('#library-count').textContent(), /2 条书签/);
    assert.match(await page.locator('#search-scope-hint').textContent(), /正在看/);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN');
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('a large link check shows finished progress, keeps each result, and explains a stopped reopen', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const children = [];
    for (let index = 0; index < 120; index += 1) {
      const kind = index % 5;
      const host = ['ok', 'missing', 'login', 'moved', 'local'][kind];
      const scheme = host === 'local' ? 'http' : 'https';
      children.push({ id: `b${index}`, title: `Synthetic ${index}`, url: `${scheme}://${host}.example.com/${index}`, parentId: '1', index });
    }
    await context.addInitScript(chromeMock, [{ id:'0', title:'', children:[{ id:'1', title:'Bookmarks bar', parentId:'0', children }] }]);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      window.testOpen = 0;
      window.testMaxOpen = 0;
      window.testByHost = {};
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        const host = new URL(href).hostname.split('.')[0];
        window.testByHost[host] = (window.testByHost[host] || 0) + 1;
        window.testRequests.push({ url: href });
        window.testOpen += 1;
        window.testMaxOpen = Math.max(window.testMaxOpen, window.testOpen);
        if (host === 'ok' && (window.testByHost.ok || 0) <= 4) await new Promise(() => {});
        else await new Promise(resolveWait => setTimeout(resolveWait, 20));
        window.testOpen -= 1;
        if (options?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        if (host === 'missing') return new Response('', { status: 404 });
        if (host === 'login') return new Response('', { status: 401 });
        if (host === 'moved') return new Response('', { status: 302, headers: { location: 'https://elsewhere.example.com/' } });
        return new Response('', { status: 200 });
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    const dialog = page.locator('#health-confirm');
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /120 bookmarks/);
    await dialog.getByRole('button', { name: 'Continue the check' }).click();
    await page.waitForFunction(() => /Checking \d+ \/ 120/.test(document.querySelector('#check-progress')?.textContent || ''));
    assert.equal(await page.locator('#check-links').isDisabled(), true);
    const second = await page.evaluate(async () => {
      const button = document.querySelector('#check-links');
      const before = (window.testRequests || []).length;
      button.disabled = false;
      button.click();
      await new Promise(resolveWait => setTimeout(resolveWait, 200));
      return { toast: document.querySelector('#toast')?.textContent || '', after: (window.testRequests || []).length, before, confirms: document.querySelectorAll('#health-confirm').length };
    });
    assert.match(second.toast, /already running/);
    assert.equal(second.confirms, 0);
    assert.match(await page.locator('#check-progress').textContent(), /\/ 120/);
    assert.equal(await page.locator('#health-confirm').count(), 0);
    await page.waitForFunction(() => {
      const text = document.querySelector('#check-progress')?.textContent || '';
      const match = text.match(/Checking (\d+) \/ 120/);
      return match && Number(match[1]) >= 8 && text.includes('still waiting');
    }, null, { timeout: 15000 });
    const mid = await page.locator('#check-progress').textContent();
    const finishedNow = Number(mid.match(/Checking (\d+) \/ 120/)[1]);
    const openNow = Number(mid.match(/(\d+) are still waiting/)[1]);
    assert.ok(finishedNow + openNow <= 120);
    assert.equal(await page.evaluate(() => window.testMaxOpen), 4);
    const openHosts = await page.evaluate(() => window.testByHost);
    assert.equal(openHosts.ok, 4);
    assert.ok(openHosts.missing >= 1 && openHosts.login >= 1 && openHosts.moved >= 1 && openHosts.local >= 1);
    await page.locator('#stop-check').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Check stopped'));
    const done = await page.locator('#check-progress').textContent();
    assert.match(done, /Check stopped/);
    assert.match(done, /were not checked this time/);
    assert.match(done, /This check did not delete a bookmark/);
    assert.equal((done.match(/\.{2,}/g) || []).length, 0);
    const counts = (await page.locator('[data-health-counts]').getAttribute('data-health-counts')).split('|').map(Number);
    const [okCount, failedCount, reviewCount, redirectCount, skippedCount, waitingCount] = counts;
    assert.equal(okCount + failedCount + reviewCount + redirectCount + skippedCount + waitingCount, 120);
    assert.equal(skippedCount, 0);
    assert.ok(waitingCount >= 4);
    assert.ok(failedCount >= 1 && reviewCount >= 1);
    await page.getByRole('button', { name: 'Reachable' }).click();
    assert.equal(await page.getByRole('button', { name: 'Remove bookmark' }).count(), 0);
    await page.getByRole('button', { name: 'Did not open', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Remove bookmark' }).count(), failedCount);
    await page.getByRole('button', { name: 'Needs a look' }).click();
    assert.equal(await page.getByRole('button', { name: 'Remove bookmark' }).count(), 0);
    assert.equal((await page.locator('#health-list').innerText()).includes('not a public web page'), false);
    await page.getByRole('button', { name: 'Not checked this time' }).click();
    assert.equal(await page.getByRole('button', { name: 'Remove bookmark' }).count(), 0);
    assert.ok((await page.evaluate(() => window.testMaxOpen)) > 1);
    assert.ok((await page.evaluate(() => window.testMaxOpen)) <= 4);
    await page.locator('[data-view="library"]').click();
    await page.locator('[data-view="health"]').click();
    const reopened = await page.locator('#health-list').innerText();
    assert.match(reopened, /Not checked this time/);
    assert.match(reopened, /does not continue the requests/);
    assert.match(reopened, /reopening keeps them/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="health"]').click();
    assert.match(await page.locator('#health-resume').innerText(), /does not continue the requests/);
    assert.deepEqual(errors, []);

    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a written note is edited, searched, kept across a move, and restored with a new id', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (res.headersSent) return;
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: '书签栏', parentId: '0', children: [
      { id: '2', title: '稍后', parentId: '1', children: [
        { id: 'n1', title: '普通标题', url: 'https://example.test/plain', parentId: '2', index: 0 },
      ] },
      { id: '3', title: '归档', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#library-list').getByRole('button', { name: '加笔记' }).click();
    const editor = page.locator('.note-editor textarea');
    await editor.fill('   ');
    await page.locator('.note-editor').getByRole('button', { name: '保存笔记' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('笔记已去掉'));
    assert.equal(await page.evaluate(() => window.testData.metadata.n1), undefined);
    await page.locator('#library-list').getByRole('button', { name: '加笔记' }).click();
    await page.locator('.note-editor textarea').fill('甲'.repeat(4001));
    await page.locator('.note-editor').getByRole('button', { name: '保存笔记' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('超过 4000'));
    assert.equal(await page.evaluate(() => window.testData.metadata.n1), undefined);
    assert.equal(await page.locator('.note-editor').getByRole('button', { name: '保存笔记' }).isDisabled(), false);
    await page.locator('.note-editor textarea').fill('   ');
    await page.locator('.note-editor').getByRole('button', { name: '保存笔记' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('笔记已去掉'));
    await page.locator('#library-list').getByRole('button', { name: '加笔记' }).click();
    await page.locator('.note-editor textarea').fill('只有笔记里有 violet-token');
    await page.locator('.note-editor').getByRole('button', { name: '保存笔记' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('笔记已保存'));
    assert.equal(await page.evaluate(() => window.testData.metadata.n1.note), '只有笔记里有 violet-token');
    await page.locator('#search-input').fill('violet-token');
    await page.waitForFunction(() => document.querySelector('#library-list').textContent.includes('匹配'));
    const hit = await page.locator('#library-list').innerText();
    assert.match(hit, /普通标题/);
    assert.match(hit, /笔记/);
    assert.match(hit, /violet-token/);
    await page.locator('#library-list .move-select').selectOption('3');
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('书签已移动'));
    assert.equal(await page.evaluate(() => window.testData.metadata.n1.note), '只有笔记里有 violet-token');
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[1].children[0].id), 'n1');
    await page.evaluate(() => {
      const folder = window.testTree[0].children[0].children[1];
      folder.children.push({ id: 'n2', title: '普通标题', url: 'https://example.test/plain', parentId: '3', index: 1 });
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    await page.locator('.duplicate-group').getByRole('button', { name: /删掉其余/ }).first().click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除'));
    const after = await page.evaluate(() => {
      const left = window.testTree[0].children[0].children.flatMap(folder => folder.children || []);
      const notes = left.map(item => window.testData.metadata[item.id]?.note || '');
      return { count: left.filter(item => item.title === '普通标题').length, notes };
    });
    assert.equal(after.count, 1);
    assert.equal(after.notes.includes('只有笔记里有 violet-token'), true);
    assert.match(await page.locator('#toast').innerText(), /笔记还在这条上/);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已恢复'));
    const carried = await page.evaluate(() => window.testData.metadata);
    assert.equal(Object.values(carried).filter(item => item.note === '只有笔记里有 violet-token').length >= 1, true);
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('violet-token');
    await page.waitForFunction(() => document.querySelector('#library-list').textContent.includes('violet-token'));
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});


test('notes tags and a handwritten summary stay through search, analysis, move and restore', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (res.headersSent) return;
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://example.test/kept', parentId: 'shelf', index: 0 },
        { id: 'inner', title: 'Inner', parentId: 'shelf', children: [] },
      ] },
      { id: 'again', title: 'Again page', url: 'https://example.test/again', parentId: '1', index: 1 },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const dialogs = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.accept(); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#library-list').getByRole('button', { name: 'Add note' }).first().waitFor();
    assert.match(await page.locator('#search-input').getAttribute('placeholder'), /summaries or tags/);
    const kept = () => page.locator('.bookmark-row', { has: page.locator('.bookmark-title', { hasText: 'Kept page' }) });
    await kept().getByRole('button', { name: 'Add note', exact: true }).click();
    await page.locator('[data-note-editor="kept"] textarea').fill('n'.repeat(4001));
    await page.locator('[data-note-editor="kept"]').getByRole('button', { name: 'Save note' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('over 4,000'));
    assert.equal(await page.locator('[data-note-editor="kept"]').getByRole('button', { name: 'Save note' }).isDisabled(), false);
    await page.locator('[data-note-editor="kept"] textarea').fill('   ');
    await page.locator('[data-note-editor="kept"]').getByRole('button', { name: 'Save note' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Note removed'));
    await kept().getByRole('button', { name: 'Add note', exact: true }).click();
    await page.locator('[data-note-editor="kept"] textarea').fill('pond note');
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.querySelector('[data-note-editor="kept"] textarea')?.getAttribute('aria-label') === '笔记');
    assert.equal(await page.locator('[data-note-editor="kept"] textarea').inputValue(), 'pond note');
    assert.equal(await page.locator('[data-note-editor="kept"]').getByRole('button', { name: '保存笔记' }).count(), 1);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.querySelector('[data-note-editor="kept"] button[type="submit"]')?.textContent === 'Save note');
    await page.locator('[data-note-editor="kept"]').getByRole('button', { name: 'Save note' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Note saved'));
    await kept().getByRole('button', { name: 'Add tags', exact: true }).click();
    await page.locator('[data-tag-editor="kept"] input').fill('one, two, three, four, five, six, seven, eight, nine');
    await page.locator('[data-tag-editor="kept"]').getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('More than 8 tags'));
    assert.equal(await page.locator('[data-tag-editor="kept"]').getByRole('button', { name: 'Save tags' }).isDisabled(), false);
    await page.locator('[data-tag-editor="kept"] input').fill('maple, ' + 't'.repeat(41));
    await page.locator('[data-tag-editor="kept"]').getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('over 40 characters'));
    await page.locator('[data-tag-editor="kept"] input').fill('maple, cedar');
    await page.locator('[data-tag-editor="kept"]').getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Tags saved'));
    assert.deepEqual(await kept().locator('.tag').allInnerTexts(), ['maple', 'cedar']);
    await kept().getByRole('button', { name: 'Edit tags', exact: true }).click();
    await page.locator('[data-tag-editor="kept"] input').fill(' , ');
    await page.locator('[data-tag-editor="kept"]').getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Tags removed'));
    await kept().getByRole('button', { name: 'Add tags', exact: true }).click();
    await page.locator('[data-tag-editor="kept"] input').fill('maple, cedar');
    await page.locator('[data-tag-editor="kept"]').getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Tags saved'));
    await kept().getByRole('button', { name: 'Write summary', exact: true }).click();
    await page.locator('[data-summary-editor="kept"] textarea').fill('s'.repeat(2001));
    await page.locator('[data-summary-editor="kept"]').getByRole('button', { name: 'Save summary' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('over 2,000'));
    assert.equal(await page.locator('[data-summary-editor="kept"]').getByRole('button', { name: 'Save summary' }).isDisabled(), false);
    await page.locator('[data-summary-editor="kept"] textarea').fill('hand brief about ponds');
    await page.locator('[data-summary-editor="kept"]').getByRole('button', { name: 'Save summary' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Summary saved'));
    await page.locator('#search-input').fill('ponds');
    await page.waitForFunction(() => (document.querySelector('.bookmark-why')?.textContent || '').includes('Matched summary'));
    assert.match(await page.locator('#search-scope-hint').innerText(), /summaries and tags are included/);
    await page.locator('#search-input').fill('maple');
    await page.waitForFunction(() => (document.querySelector('.bookmark-why')?.textContent || '').includes('Matched tag'));
    await page.locator('#search-input').fill('pond note');
    await page.waitForFunction(() => (document.querySelector('.bookmark-why')?.textContent || '').includes('Matched note'));
    await page.locator('#search-input').fill('Kept page');
    await kept().getByRole('button', { name: 'Analyze with AI' }).click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('mock-model');
    await page.locator('#ai-key').fill('mock-key');
    await page.locator('#run-ai').click();
    await page.waitForFunction(() => /summary you edited/i.test(document.querySelector('#ai-status')?.textContent || '') && /tags you edited/i.test(document.querySelector('#ai-status')?.textContent || ''));
    assert.match(dialogs.at(-1) || '', /Kept page/);
    await page.locator('[data-view="library"]').click();
    const after = await kept().innerText();
    assert.match(after, /hand brief about ponds/);
    assert.match(after, /Summary you edited/);
    assert.match(after, /pond note/);
    assert.match(after, /Tags you edited/);
    assert.match(after, /maple/);
    assert.match(after, /cedar/);
    assert.equal((await page.evaluate(() => window.testData.metadata.kept.tags.join(','))), 'maple,cedar');
    assert.doesNotMatch(after, /Synthetic result/);
    await page.locator('#search-input').fill('Kept page');
    await page.locator('#library-list .move-select').first().selectOption('inner');
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('note and tags still follow'));
    assert.equal(await page.evaluate(() => window.testData.metadata.kept.note), 'pond note');
    assert.equal(await page.evaluate(() => window.testData.metadata.kept.summary), 'hand brief about ponds');
    await page.evaluate(() => {
      const inner = window.testTree[0].children[0].children[0].children.find(item => item.id === 'inner');
      inner.children.push({ id: 'copy', title: 'Kept page', url: 'https://example.test/kept', parentId: 'inner', index: 1 });
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    await page.locator('.duplicate-group').getByRole('radio', { name: 'Keep this one' }).nth(1).check();
    await page.locator('.duplicate-group').getByRole('button', { name: /Remove the other/ }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Removed'));
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Restore' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Restored'));
    const carried = await page.evaluate(() => window.testData.metadata);
    assert.equal(carried.kept, undefined);
    const restored = Object.values(carried).find(item => item.note === 'pond note');
    assert.equal(restored.summary, 'hand brief about ponds');
    assert.equal(restored.summaryEdited, true);
    assert.equal(restored.tagsEdited, true);
    assert.deepEqual(restored.tags, ['maple', 'cedar']);
    await page.locator('[data-view="settings"]').click();
    const dataDownload = page.waitForEvent('download');
    await page.locator('#export-data').click();
    const dataFile = await (await dataDownload).createReadStream();
    const chunks = [];
    for await (const chunk of dataFile) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const exported = Object.values(payload.metadata).find(item => item.note === 'pond note');
    assert.equal(exported.summary, 'hand brief about ponds');
    assert.deepEqual(exported.tags, ['maple', 'cedar']);
    assert.equal('semanticIndex' in payload, false);
    const htmlDownload = page.waitForEvent('download');
    await page.locator('#export-bookmarks').click();
    const htmlFile = await (await htmlDownload).createReadStream();
    const htmlChunks = [];
    for await (const chunk of htmlFile) htmlChunks.push(chunk);
    const html = Buffer.concat(htmlChunks).toString('utf8');
    assert.match(html, /Kept page/);
    assert.doesNotMatch(html, /pond note|hand brief|maple/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.match(await page.locator('[data-i18n="dataText"]').innerText(), /笔记、AI 摘要和标签/);
    assert.match(await page.locator('[data-i18n="dataText"]').innerText(), /不含这些笔记、摘要和标签/);
    assert.doesNotMatch(await page.locator('[data-i18n="dataText"]').innerText(), /插件数据导出、/);
    assert.match(await page.locator('#search-input').getAttribute('placeholder'), /摘要或标签/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a note and a summary are named apart, and the index count is the rows saved', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (res.headersSent) return;
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: '书签栏', parentId: '0', children: [
      { id: '2', title: '稍后', parentId: '1', children: [
        { id: 's1', title: '普通标题', url: 'https://example.test/one', parentId: '2', index: 0 },
        { id: 's2', title: '另一条', url: 'https://example.test/two', parentId: '2', index: 1 },
      ] },
      { id: '3', title: '归档', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text()); });
    await page.route('https://ai.example/**', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }),
    }));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.metadata = {
        s1: { note: '只有笔记里有 orchid-mark', summary: '摘要里有 cedar-brief', tags: ['标签里有 birch-tag'] },
      };
    });
    await page.locator('#refresh-button').click();
    await page.locator('#search-input').fill('orchid-mark');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('笔记'));
    const noteWhy = await page.locator('#library-list .bookmark-why').first().textContent();
    assert.match(noteWhy, /笔记/);
    assert.equal(noteWhy.includes('摘要'), false);
    await page.locator('#search-input').fill('cedar-brief');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('摘要'));
    const summaryWhy = await page.locator('#library-list .bookmark-why').first().textContent();
    assert.match(summaryWhy, /摘要/);
    assert.equal(summaryWhy.includes('笔记'), false);
    await page.locator('#search-input').fill('birch-tag');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('标签'));
    await page.locator('#library-list').getByRole('button', { name: '编辑笔记' }).first().click();
    assert.match(await page.locator('.note-editor').innerText(), /按意思找不含这篇笔记/);
    await page.locator('.note-editor textarea').fill('只有笔记里有 orchid-mark');
    await page.locator('.note-editor').getByRole('button', { name: '保存笔记' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('不用为此重建'));
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    const privacy = await page.locator('[data-i18n="semanticPrivacy"]').textContent();
    assert.match(privacy, /不发送你写的笔记/);
    assert.match(privacy, /原来的索引还在/);
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#embedding-model').fill('embedding-one');
    await page.locator('#ai-key').fill('fake-key');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#build-index').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('实际保存 2 条'));
    const built = await page.locator('#semantic-status').textContent();
    assert.match(built, /不含你写的笔记/);
    assert.match(built, /移动书签不会让这条向量失效/);
    const sent = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/embeddings')).map(item => item.body || ''));
    assert.equal(sent.some(body => body.includes('orchid-mark')), false);
    assert.equal(sent.some(body => body.includes('cedar-brief')), true);
    await page.locator('#embedding-model').fill('embedding-two');
    await page.locator('#embedding-model').dispatchEvent('change');
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('这个模型还没有索引'));
    assert.match(await page.locator('#semantic-status').textContent(), /别的模型已经建立的索引还在/);
    await page.locator('#embedding-model').fill('embedding-one');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#ai-key').dispatchEvent('change');
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('实际保存 2 条'));
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('普通标题');
    await page.waitForFunction(() => document.querySelector('#library-list .move-select'));
    const move = page.locator('#library-list .bookmark-row').filter({ hasText: '普通标题' }).locator('.move-select');
    await move.selectOption('3');
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#library-list .index-after-change')?.textContent || '').includes('不用为这次移动重建'));
    assert.match(await page.locator('#library-list .index-after-change').textContent(), /实际保存 2 条/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('');
    await page.evaluate(() => {
      const folder = window.testTree[0].children[0].children.find(item => item.id === '3');
      folder.children.push({ id: 's3', title: '普通标题', url: 'https://example.test/one', parentId: '3', index: 1 });
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    await page.locator('.duplicate-group').getByRole('button', { name: /删掉其余/ }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#duplicates-list .index-after-change')?.textContent || '').includes('刚删除了'));
    const removed = await page.locator('#duplicates-list .index-after-change').textContent();
    assert.match(removed, /不会再出现在按意思找的结果里/);
    assert.match(removed, /实际保存的条数要等下次建立索引才减少/);
    assert.match(removed, /实际保存 2 条/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a second page follows a skip, a note, activity and a cleared index', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'2',title:'Shelf',parentId:'1',children:[
        {id:'a',title:'Alpha guide',url:'https://alpha.example/guide',parentId:'2',index:0,dateAdded:Date.now()},
        {id:'b',title:'Alpha notes',url:'https://alpha.example/notes',parentId:'2',index:1,dateAdded:Date.now()}
      ]},
      {id:'3',title:'Drawer',parentId:'1',children:[
        {id:'c',title:'Alpha kept',url:'https://alpha.example/kept',parentId:'3',index:0,dateAdded:Date.now()-1000},
        {id:'d',title:'Alpha also',url:'https://alpha.example/also',parentId:'3',index:1,dateAdded:Date.now()-1000}
      ]}
    ]}]}];
    const shared = { data: {} };
    await context.exposeBinding('__bcRead', () => structuredClone(shared.data));
    await context.exposeBinding('__bcWrite', async (_source, values) => {
      const before = structuredClone(shared.data);
      Object.assign(shared.data, structuredClone(values));
      const changes = {};
      for (const key of Object.keys(values)) changes[key] = { oldValue: before[key], newValue: shared.data[key] };
      for (const other of context.pages()) {
        other.evaluate(next => {
          for (const listener of window.storageListeners || []) listener(next, 'local');
        }, changes).catch(() => {});
      }
      return true;
    });
    await context.addInitScript(() => {
      const original = window.chrome;
    });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      const local = window.chrome.storage.local;
      window.chrome.storage.local = {
        get: async keys => {
          const source = await window.__bcRead();
          if (typeof keys === 'string') return keys in source ? { [keys]: source[keys] } : {};
          if (Array.isArray(keys)) return Object.fromEntries(keys.filter(key => key in source).map(key => [key, source[key]]));
          return { ...keys, ...source };
        },
        set: async values => { await window.__bcWrite(values); },
      };
      window.chrome.storage.local._local = local;
    });
    const pageA = await context.newPage();
    installPageDialog(pageA);
    const pageB = await context.newPage();
    installPageDialog(pageB);
    const errors = [];
    for (const page of [pageA, pageB]) page.on('pageerror', error => errors.push(error.message));
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    await pageA.goto(url);
    await pageB.goto(url);
    await pageA.locator('#grant-bookmarks').click();
    await pageB.locator('#grant-bookmarks').click();
    await pageA.locator('#workspace').waitFor({ state: 'visible' });
    await pageB.locator('#workspace').waitFor({ state: 'visible' });
    await pageA.locator('[data-view="organize"]').click();
    await pageA.locator('#organize-list .bookmark-row').filter({ hasText: 'Alpha guide' }).getByRole('button', { name: '不用' }).click();
    await pageB.locator('[data-view="organize"]').click();
    await pageB.waitForFunction(() => !(document.querySelector('#organize-list')?.textContent || '').includes('Alpha guide'));
    await pageB.locator('[data-view="inbox"]').click();
    const inbox = await pageB.locator('#inbox-list').innerText();
    assert.equal(inbox.includes('Alpha guide'), false);
    assert.match(await pageB.locator('#inbox-count').textContent(), /条待处理/);
    await pageA.locator('[data-view="library"]').click();
    const row = pageA.locator('#library-list .bookmark-row').filter({ hasText: 'Alpha notes' });
    await row.getByRole('button', { name: '加笔记' }).click();
    await pageA.locator('.note-editor textarea').fill('只有笔记里有 orchid-mark');
    await pageA.locator('.note-editor').getByRole('button', { name: '保存笔记' }).click();
    await pageB.locator('[data-view="library"]').click();
    await pageB.waitForFunction(() => (document.querySelector('#library-list')?.textContent || '').includes('只有笔记里有 orchid-mark'));
    await pageA.evaluate(() => window.chrome.storage.local.set({
      history: [
        { id: 'h-new', action: 'move', title: 'Alpha notes', bookmarkId: 'b', fromPath: 'Bookmarks bar / Shelf', toPath: 'Bookmarks bar / Drawer', fromId: '2', toId: '3', url: 'https://alpha.example/notes', undone: false, state: 'applied', at: Date.now() },
        { id: 'h-remove', action: 'remove', title: 'Alpha also', bookmarkId: 'd', fromPath: 'Bookmarks bar / Drawer', fromId: '3', url: 'https://alpha.example/also', undone: false, state: 'applied', at: Date.now() - 10 },
        { id: 'h-batch', title: 'Alpha kept', bookmarkId: 'c', fromPath: 'Bookmarks bar / Drawer', toPath: 'Bookmarks bar / Shelf', fromId: '3', toId: '2', url: 'https://alpha.example/kept', undone: false, state: 'applied', at: Date.now() - 20 },
        { id: 'h-ignore', title: '一次确认过的操作', at: Date.now() - 30 },
        ...Array.from({ length: 101 }, (_, index) => ({ id: `old-${index}`, action: 'move', title: `Older ${index}`, bookmarkId: 'b', fromPath: 'Bookmarks bar / Shelf', toPath: 'Bookmarks bar / Drawer', fromId: '2', toId: '3', url: 'https://alpha.example/notes', undone: true, state: 'undone', at: index })),
      ],
    }));
    await pageB.locator('[data-view="activity"]').click();
    await pageB.waitForFunction(() => (document.querySelector('#activity-list')?.textContent || '').includes('移动了'));
    const activity = await pageB.locator('#activity-list').innerText();
    assert.match(activity, /移动了「Alpha notes」/);
    assert.match(activity, /从 Bookmarks bar \/ Shelf 到 Bookmarks bar \/ Drawer/);
    assert.match(activity, /可以撤销/);
    assert.match(activity, /已删除「Alpha also」/);
    assert.match(activity, /如果原来的文件夹还在，可以恢复/);
    assert.match(activity, /这条只是记录，不能在这里撤销/);
    assert.match(activity, /还有 5 条更早的记录/);
    assert.match(activity, /最多留下 500 条/);
    assert.match(await pageB.locator('[data-i18n="activitySubtitle"]').textContent(), /最多留下 500 条/);
    await pageB.locator('#language-toggle').click();
    await pageB.waitForFunction(() => (document.querySelector('[data-i18n="activitySubtitle"]')?.textContent || '').includes('At most 500'));
    const english = await pageB.locator('#activity-list').innerText();
    assert.match(english, /Moved “Alpha notes”/);
    assert.match(english, /You can undo this if the bookmark has not changed since/);
    assert.match(english, /Removed “Alpha also”/);
    assert.match(english, /You can restore this bookmark if that folder is still there/);
    assert.match(english, /This row is only a record/);
    assert.match(english, /5 older records are not on this page/);
    await pageB.locator('#language-toggle').click();
    await pageA.evaluate(() => {
      const full = Array.from({ length: 500 }, (_, index) => ({ id: `pending-${index}`, state: 'pending', title: '待核对', at: index }));
      return window.chrome.storage.local.set({ history: full });
    });
    await pageA.locator('#language-toggle').click();
    await pageA.locator('[data-view="library"]').click();
    await pageA.locator('#search-input').fill('Alpha notes');
    await pageA.locator('#library-list .bookmark-row').filter({ hasText: 'Alpha notes' }).locator('.move-select').waitFor();
    await pageA.locator('#library-list .bookmark-row').filter({ hasText: 'Alpha notes' }).locator('.move-select').selectOption('3');
    await pageA.locator('#action-confirm').getByRole('button', { name: /继续|Continue/ }).click();
    await pageA.waitForFunction(() => /500/.test(document.querySelector('#toast')?.textContent || ''));
    assert.match(await pageA.locator('#toast').textContent(), /没有移动|was not moved/);
    if ((await pageA.locator('h1').textContent()) === 'Your bookmarks, rediscovered.') await pageA.locator('#language-toggle').click();
    await pageA.waitForFunction(() => (document.querySelector('h1')?.textContent || '').includes('再次被发现'));
    await pageA.locator('[data-view="settings"]').click();
    await pageA.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await pageA.locator('#ai-endpoint').fill('https://ai.example/v1');
    await pageA.locator('#embedding-model').fill('embedding-one');
    await pageA.locator('#ai-key').fill('fake-key');
    pageA.once('dialog', dialog => dialog.accept());
    await pageA.locator('#build-index').click();
    try {
      await pageA.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('实际保存'));
    } catch (error) {
      const dialogs = await pageA.locator('#action-confirm, .confirm-dialog').count();
      throw new Error(`build status:${await pageA.locator('#semantic-status').textContent()} dialogs:${dialogs} errors:${errors.join('|')}`);
    }
    await pageB.locator('[data-view="settings"]').click();
    await pageB.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await pageB.locator('#ai-endpoint').fill('https://ai.example/v1');
    await pageB.locator('#embedding-model').fill('embedding-one');
    await pageB.locator('#ai-key').fill('fake-key');
    await pageB.locator('#ai-key').dispatchEvent('change');
    try {
      await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('实际保存'));
    } catch (error) {
      throw new Error(`B status:${await pageB.locator('#semantic-status').textContent()}\nA status:${await pageA.locator('#semantic-status').textContent()}`);
    }
    await pageA.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('实际保存'));
    pageA.once('dialog', dialog => dialog.accept());
    await pageA.locator('#clear-index').click();
    try {
      await pageA.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('只删了当前这一份'));
    } catch (error) {
      throw new Error(`clear A:${await pageA.locator('#semantic-status').textContent()}\ntoast:${await pageA.locator('#toast').textContent()}`);
    }
    try {
      await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('另一页删掉了'));
    } catch (error) {
      throw new Error(`A:${await pageA.locator('#semantic-status').textContent()}\nB:${await pageB.locator('#semantic-status').textContent()}`);
    }
    const cleared = await pageB.locator('#semantic-status').textContent();
    assert.match(cleared, /不会接着建立/);
    assert.equal(cleared.includes('实际保存'), false);
    await pageA.locator('details.fold').filter({ has: pageA.locator('#profile-name') }).evaluate(node => { node.open = true; });
    await pageA.locator('#profile-name').fill('Mock setup');
    await pageA.locator('#ai-model').fill('model-one');
    await pageA.locator('#save-profile').click();
    await pageB.locator('details.fold').filter({ has: pageB.locator('#profile-select') }).evaluate(node => { node.open = true; });
    await pageB.waitForFunction(() => (document.querySelector('#profile-select')?.textContent || '').includes('Mock setup'));
    await pageB.locator('#protected-folder').selectOption('2');
    await pageB.locator('#rule-noCloud').check();
    await pageA.locator('#protected-folder').selectOption('2');
    await pageA.locator('#rule-protect').check();
    await pageA.locator('#save-protection').click();
    await pageB.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('没保存的勾选'));
    assert.equal(await pageB.locator('#rule-noCloud').isChecked(), true);
    assert.equal(await pageB.locator('#rule-protect').isChecked(), false);
    await pageB.locator('[data-view="library"]').click();
    await pageB.waitForFunction(() => (document.querySelector('#library-list')?.textContent || '').includes('不能移动或删除'));
    await pageB.locator('[data-view="settings"]').click();
    await pageB.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await pageA.locator('[data-view="library"]').click();
    await pageA.locator('#search-input').fill('');
    await pageA.locator('#library-list').getByText('Alpha notes', { exact: true }).waitFor();
    const noteA = pageA.locator('#library-list .bookmark-row').filter({ hasText: 'Alpha notes' });
    const noteB = pageB.locator('#library-list .bookmark-row').filter({ hasText: 'Alpha notes' });
    await noteA.getByRole('button', { name: '编辑笔记' }).click();
    await pageB.locator('[data-view="library"]').click();
    await pageB.locator('#search-input').fill('');
    await noteB.getByRole('button', { name: '编辑笔记' }).click();
    await pageA.locator('.note-editor textarea').fill('note from page A');
    await pageB.locator('.note-editor textarea').fill('note from page B');
    await pageA.locator('.note-editor button[type="submit"]').click();
    await pageA.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('笔记已保存'));
    assert.equal(await pageB.locator('.note-editor textarea').inputValue(), 'note from page B');
    await pageB.locator('.note-editor button[type="submit"]').click();
    await pageB.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('另一页刚才打开的内容'));
    await pageA.waitForFunction(() => (document.querySelector('#library-list')?.textContent || '').includes('note from page B'));
    await pageA.evaluate(() => window.chrome.storage.local.set({
      analysisJob: { jobId: 'job-1', scopeId: 'all', bookmarks: [{ id: 'b', title: 'Alpha notes', url: 'https://alpha.example/notes' }], complete: [], pending: [0], processing: [], failed: [] },
    }));
    await pageB.locator('[data-view="settings"]').click();
    await pageB.locator('#advanced-settings').evaluate(node => { node.open = true; });
    try {
      await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('另一页有分析任务'), null, { timeout: 8000 });
    } catch (error) {
      throw new Error(`status:${await pageB.locator('#semantic-status').textContent()} endpoint:${await pageB.locator('#ai-endpoint').inputValue()} errors:${errors.join('|')}`);
    }
    assert.match(await pageB.locator('#semantic-status').textContent(), /不会接着分析/);
    await pageA.evaluate(() => window.chrome.storage.local.set({
      semanticProgress: { status: 'running', cursor: 1, total: 2, indexed: 0, skipped: 0, failure: '', at: Date.now() },
    }));
    try {
      await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('另一页正在建立索引'), null, { timeout: 8000 });
    } catch (error) {
      throw new Error(`index status:${await pageB.locator('#semantic-status').textContent()}`);
    }
    assert.match(await pageB.locator('#semantic-status').textContent(), /不会接着建/);
    assert.match(await pageB.locator('#semantic-status').textContent(), /看过 1 \/ 2 条/);
    await pageB.locator('#refresh-button').click();
    try {
      await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('看过 1 / 2 条'), null, { timeout: 8000 });
    } catch (error) {
      throw new Error(`after refresh:${await pageB.locator('#semantic-status').textContent()}`);
    }
    assert.match(await pageB.locator('#semantic-status').textContent(), /另一页正在建立索引/);
    await pageB.locator('#language-toggle').click();
    try {
      await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Another page is building the index'), null, { timeout: 8000 });
    } catch (error) {
      throw new Error(`english status:${await pageB.locator('#semantic-status').textContent()} lang:${await pageB.evaluate(() => document.documentElement.lang)}`);
    }
    assert.match(await pageB.locator('#semantic-status').textContent(), /Looked at 1 of 2/);
    await pageA.evaluate(() => window.chrome.storage.local.set({ analysisJob: null, semanticProgress: null }));
    await pageB.waitForFunction(() => document.documentElement.lang === 'en');
    await pageA.waitForFunction(() => document.documentElement.lang === 'en');
    assert.match(await pageA.locator('#library-list').innerText(), /Cannot be moved or removed/);
    await pageB.locator('#language-toggle').click();
    await pageA.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await pageA.locator('[data-view="settings"]').click();
    await pageA.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await pageA.locator('#ai-endpoint').fill('https://ai.example/v1');
    await pageA.locator('#embedding-model').fill('embedding-one');
    await pageA.locator('#ai-key').fill('fake-key');
    pageA.once('dialog', dialog => dialog.accept());
    await pageA.locator('#clear-index').click();
    await pageA.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('只删了当前这一份'));
    await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('另一页删掉了'));
    assert.match(await pageB.locator('#semantic-status').textContent(), /不会接着建立/);
    assert.equal((await pageB.locator('#semantic-status').textContent()).includes('实际保存'), false);
    await pageA.locator('[data-view="settings"]').click();
    await pageA.locator('#clear-data').click();
    await pageA.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    try {
      await pageA.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('插件数据已清除'), null, { timeout: 5000 });
    } catch (error) {
      const probe = await pageA.evaluate(() => ({
        status: document.querySelector('#semantic-status')?.textContent || '',
        toast: document.querySelector('#toast')?.textContent || '',
        dialog: document.querySelector('#action-confirm')?.textContent || '',
        view: document.querySelector('.nav-button.active')?.textContent || '',
      }));
      throw new Error(`clear stuck ${JSON.stringify(probe)} ${error.message}`);
    }
    await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('另一页清除了插件数据'));
    assert.match(await pageB.locator('#semantic-status').textContent(), /目录规则/);
    await pageB.locator('#language-toggle').click();
    await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Another page cleared'));
    await pageB.locator('#language-toggle').click();
    await pageB.locator('[data-view="library"]').click();
    await pageB.waitForFunction(() => !(document.querySelector('#library-list')?.textContent || '').includes('note from page B'));
    assert.match(await pageB.locator('#profile-select').innerText(), /Mock setup/);
    assert.match(await pageB.locator('#library-list').innerText(), /Cannot be moved or removed|不能移动或删除/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('damaged storage degrades in place and a large library counts what is listed', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const children = [{ id: 'kept', title: 'Kept sample', url: 'https://example.com/kept', parentId: '1', index: 0 }];
    for (let index = 0; index < 520; index += 1) {
      children.push({ id: `bulk-${index}`, title: `Bulk sample ${index}`, url: `https://example.com/bulk/${index}`, parentId: '1', index: index + 1 });
    }
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Samples', parentId: '0', children }] }];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.metadata = {
        'bulk-0': { note: 'pond note', summary: 12, tags: ['maple', 4], extraField: 'leave-me' },
        'bulk-1': 'not-an-entry',
      };
      window.testData.protectionRules = { '1': { protect: 'yes', noCloud: true, spare: true }, '9': { spare: true } };
      window.testData.profiles = [
        { id: 'ok-setup', name: 'Plain setup', baseUrl: 'https://ai.example/v1', model: 'model-one', spare: 'leave-me' },
        { id: 'keyed', name: 'Keyed setup', baseUrl: 'https://ai.example/v1', model: 'model-one', apiKey: 'secret-value' },
        { name: 'Missing id' },
      ];
      window.testData.localModelPresets = [{ id: 'local-one', name: 'Local one', endpoint: 'http://127.0.0.1:9/v1', model: 'local-model' }, { id: 'broken-preset' }];
      window.testData.reviewTemplates = [{ id: 'saved-view', name: 'Saved view', scope: 'all', filters: { new: true } }, 'not-a-view'];
      window.testData.newBookmarksSince = 'yesterday';
      window.testData.semanticProgress = 'not-progress';
      window.testData.semanticIndex = { vectors: 'too-big' };
      window.testData.history = [null, 'broken-row', { title: 'No place' }, { id: 'moved', bookmarkId: 'kept', url: 'https://example.com/kept', title: 'Kept sample', fromId: '1', toId: '1', fromPath: 'Samples', toPath: 'Samples', at: 1, state: 'applied' }];
      window.testData.checks = { kept: 'not-a-check', 'bulk-0': { status: 'online', httpStatus: 200, checkedAt: 'yesterday' } };
      window.testData.analysisJob = { bookmarks: 'not-a-list' };
      window.testData.language = 'nope';
      window.testData.librarySort = 'nope';
      window.testData.searchEnabled = 'yes';
      window.testData.searchEngines = 'all';
      window.testData.emptyFolderActions = ['not-a-map'];
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    try {
      await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('已列出 50'), null, { timeout: 8000 });
    } catch (error) {
      throw new Error(`library:${await page.locator('#library-count').textContent()} rows:${await page.locator('#library-list .bookmark-row').count()} errors:${errors.join('|')} body:${(await page.locator('#library-list').innerText()).slice(0, 180)}`);
    }
    const library = await page.locator('#library-count').textContent();
    assert.match(library, /范围「全部书签」：已列出 50 \/ 匹配 521/);
    assert.match(library, /显示 521 \/ 共 521/);
    assert.equal(/读不全|带着密钥/.test(library), false);
    const stored = await page.locator('#storage-notice').innerText();
    assert.match(stored, /2 条笔记有字段读不全/);
    assert.match(stored, /2 条目录规则读不全/);
    assert.match(stored, /1 条已保存配置读不全/);
    assert.match(stored, /带着密钥/);
    assert.match(stored, /1 条本地预设读不全/);
    assert.match(stored, /1 条待处理视图读不全/);
    assert.match(stored, /授权起点读不全/);
    assert.match(stored, /索引进度读不全/);
    assert.match(await page.locator('#library-list').innerText(), /pond note/);
    assert.match(await page.locator('#library-list').innerText(), /不发送给 AI/);
    assert.match(await page.locator('#library-list').innerText(), /maple/);
    assert.equal((await page.locator('#library-list').innerText()).includes('secret-value'), false);
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 50);
    await page.locator('#search-input').fill('Bulk sample 500');
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('显示 1 / 共 521'));
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 1);
    await page.evaluate(() => { document.querySelector('#search-input').value = ''; });
    await page.locator('[data-view="health"]').click();
    const health = await page.locator('#health-list').innerText();
    assert.match(health, /1 条检查记录读不全/);
    assert.match(health, /已列出 1 \/ 这个筛选 1 条/);
    assert.match(health, /检查时间读不全/);
    assert.match(health, /可达/);
    assert.equal((await page.locator('#health-list .bookmark-row').innerText()).includes('待复查'), false);
    await page.locator('[data-view="activity"]').click();
    const activity = await page.locator('#activity-list').innerText();
    assert.match(activity, /一条记录读不全/);
    assert.match(activity, /不能撤销/);
    assert.match(activity, /No place/);
    assert.match(activity, /这条只是记录/);
    assert.match(activity, /移动了「Kept sample」/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('details.fold').filter({ has: page.locator('#local-preset-select') }).evaluate(node => { node.open = true; });
    assert.match(await page.locator('#profile-select').innerText(), /Plain setup/);
    assert.equal((await page.locator('#profile-select').innerText()).includes('Keyed setup'), false);
    assert.match(await page.locator('[data-storage-notice="1"]').innerText(), /带着密钥/);
    const analysis = await page.locator('#analysis-progress').textContent();
    assert.match(analysis, /读不全/);
    assert.match(analysis, /没有移动/);
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('model-one');
    await page.locator('#embedding-model').fill('embedding-one');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#embedding-model').dispatchEvent('change');
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('先点'));
    assert.equal((await page.locator('#semantic-status').textContent()).includes('实际保存'), false);
    await page.evaluate(() => {
      window.originalStorageSet = window.chrome.storage.local.set;
      window.chrome.storage.local.set = async () => {
        const error = new Error('quota');
        error.name = 'QuotaExceededError';
        throw error;
      };
    });
    await page.locator('#local-preset-name').fill('Local sample');
    await page.locator('#save-local-preset').click();
    try {
      await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('快满了'), null, { timeout: 8000 });
    } catch (error) {
      throw new Error(`toast:${await page.locator('#toast').textContent()} hidden:${await page.locator('#toast').isHidden()} errors:${errors.join('|')}`);
    }
    assert.match(await page.locator('#toast').textContent(), /本地预设这次没有写上/);
    assert.match(await page.locator('#toast').textContent(), /书签没有改动/);
    await page.evaluate(() => { window.chrome.storage.local.set = window.originalStorageSet; });
    await page.locator('[data-view="library"]').click();
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('listed 50 of 521'), null, { timeout: 8000 });
    const englishLibrary = await page.locator('#library-count').textContent();
    assert.match(englishLibrary, /In “All bookmarks”: listed 50 of 521/);
    assert.match(englishLibrary, /Showing 521 of 521/);
    assert.equal(/could not be read|included a key/.test(englishLibrary), false);
    const englishStored = await page.locator('#storage-notice').innerText();
    assert.match(englishStored, /2 saved notes had a field/);
    assert.match(englishStored, /included a key/);
    assert.equal(englishStored.includes('secret-value'), false);
    assert.equal(englishLibrary.includes('secret-value'), false);
    await page.locator('[data-view="health"]').click();
    const englishHealth = await page.locator('#health-list').innerText();
    assert.match(englishHealth, /1 saved check could not be read/);
    assert.match(englishHealth, /Listed 1 of 1 result in this filter/);
    const unreadLine = englishHealth.split('\n').find(line => line.includes('could not be read')) || '';
    assert.match(unreadLine, /1 saved check could not be read/);
    assert.equal(/1 saved checks/.test(unreadLine), false);
    await page.locator('[data-view="activity"]').click();
    const englishActivity = await page.locator('#activity-list').innerText();
    assert.match(englishActivity, /could not be read/);
    assert.match(englishActivity, /This row is only a record/);
    assert.match(englishActivity, /Moved “Kept sample”/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('details.fold').filter({ has: page.locator('#local-preset-select') }).evaluate(node => { node.open = true; });
    assert.match(await page.locator('#analysis-progress').textContent(), /could not be read/);
    await page.evaluate(() => {
      window.chrome.storage.local.set = async () => {
        const error = new Error('quota');
        error.name = 'QuotaExceededError';
        throw error;
      };
    });
    await page.locator('#local-preset-name').fill('Local sample');
    await page.locator('#save-local-preset').click();
    await page.waitForFunction(() => /nearly full/i.test(document.querySelector('#toast')?.textContent || ''));
    await page.evaluate(() => { window.chrome.storage.local.set = window.originalStorageSet; });
    assert.match(await page.locator('#toast').textContent(), /local preset was not saved/);
    assert.match(await page.locator('#toast').textContent(), /Bookmarks were not changed/);
    await page.evaluate(() => window.chrome.storage.local.set({
      metadata: {}, protectionRules: {}, profiles: [], localModelPresets: [], reviewTemplates: [], history: [], checks: {}, analysisJob: null, language: 'zh', librarySort: 'recent', searchEnabled: false, searchEngines: ['google', 'bing'], emptyFolderActions: {}
    }));
    await page.locator('[data-view="library"]').click();
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="library"]').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && (document.querySelector('#library-count')?.textContent || '').includes('已列出 50'), null, { timeout: 20000 });
    await page.locator('[data-view="health"]').click();
    assert.equal((await page.locator('#health-list').innerText()).includes('读不全'), false);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /还没有确认过的操作/);
    await page.evaluate(() => {
      window.testData.metadata = { 'bulk-0': { note: 'pond note', summary: 'kept brief', tags: ['maple'], spare: 'leave' } };
      window.testData.profiles = [
        { id: 'plain', name: 'Plain setup', baseUrl: 'https://ai.example/v1', model: 'model-one' },
        { id: 'keyed', name: 'Keyed setup', baseUrl: 'https://ai.example/v1', model: 'model-one', apiKey: 'secret-value' },
      ];
      window.testData.protectionRules = { '1': { protect: true, noCloud: true } };
      window.testData.checks = {};
      window.testData.history = [];
      window.testData.analysisJob = null;
      window.testData.language = 'zh';
      window.testData.newBookmarksSince = 1;
      window.testData.semanticProgress = null;
      window.testData.localModelPresets = [];
      window.testData.reviewTemplates = [];
      window.testData.emptyFolderActions = {};
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="library"]').click();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('pond') === false && (document.querySelector('#library-list')?.innerText || '').includes('pond note'), null, { timeout: 8000 });
    assert.match(await page.locator('#library-list').innerText(), /kept brief/);
    assert.match(await page.locator('#library-list').innerText(), /maple/);
    assert.equal((await page.locator('body').innerText()).includes('secret-value'), false);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    assert.match(await page.locator('#profile-select').innerText(), /Plain setup/);
    assert.equal((await page.locator('#profile-select').innerText()).includes('Keyed'), false);
    await page.evaluate(() => {
      window.chrome.storage.local.set = async () => { const error = new Error('quota'); error.name = 'QuotaExceededError'; throw error; };
    });
    await page.locator('#profile-name').fill('Night setup');
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('model-one');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#save-profile').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('这条配置'));
    assert.match(await page.locator('#toast').textContent(), /快满了/);
    assert.equal((await page.locator('#profile-select').innerText()).includes('Night setup'), false);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('folder moves follow a rename and refuse a missing or nested target', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'书签栏', parentId:'0', children:[
      { id:'src', title:'出发', parentId:'1', children:[
        { id:'one', title:'一条笔记', url:'https://notes.example/one', parentId:'src', index:0 },
        { id:'two', title:'两条笔记', url:'https://notes.example/two', parentId:'src', index:1 },
        { id:'three', title:'三条笔记', url:'https://notes.example/three', parentId:'src', index:2 },
        { id:'lone', title:'单独一条', url:'https://other.example/lone', parentId:'src', index:3 }
      ]},
      { id:'dst', title:'到达', parentId:'1', children:[
        { id:'keep', title:'留在到达', url:'https://notes.example/keep', parentId:'dst', index:0 },
        { id:'keep2', title:'也留在到达', url:'https://notes.example/keep-two', parentId:'dst', index:1 }
      ]},
      { id:'nest', title:'外层', parentId:'1', children:[
        { id:'mid', title:'中层', parentId:'nest', children:[
          { id:'deep', title:'内层', parentId:'mid', children:[
            { id:'buried', title:'深层一条', url:'https://deep.example/item', parentId:'deep', index:0 }
          ]}
        ]}
      ]},
      { id:'emptybox', title:'空盒', parentId:'1', children:[] }
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state:'visible' });
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');

    const parentOf = () => page.evaluate(() => {
      const found = {};
      function visit(node) {
        if (node.url) found[node.id] = node.parentId;
        for (const child of node.children || []) visit(child);
      }
      visit(window.testTree[0]);
      return found;
    });

    await page.locator('#search-input').fill('单独一条');
    await page.getByText('单独一条', { exact:true }).first().waitFor({ timeout: 8000 }).catch(async error => {
      const body = await page.locator('body').innerText();
      throw new Error(error.message + '\nPAGE\n' + body.slice(0, 1200));
    });
    assert.match(await page.locator('#library-list').innerText(), /书签栏 \/ 出发/);
    await page.locator('#library-list .move-select').first().selectOption('dst');
    await page.getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('书签已移动'));
    assert.equal((await parentOf()).lone, 'dst');
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /从 书签栏 \/ 出发 到 书签栏 \/ 到达/);
    assert.match(await page.locator('#activity-list').innerText(), /可以撤销/);

    await page.evaluate(async () => {
      await window.chrome.bookmarks.create({ parentId:'1', title:'新建柜' });
      const created = window.testTree[0].children[0].children.find(item => item.title === '新建柜');
      await window.chrome.bookmarks.move('two', { parentId: created.id });
      window.emitBookmark('created');
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('两条笔记');
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('书签栏 / 新建柜'));

    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const folder = bar.children.find(item => item.id === 'dst');
      folder.title = '到达改名';
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#refresh-button').click();
    await page.locator('#search-input').fill('单独一条');
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('书签栏 / 到达改名'), { timeout: 8000 }).catch(async error => {
      throw new Error(error.message + '\nLIB\n' + (await page.locator('#library-list').innerText()).slice(0, 800));
    });
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /从 书签栏 \/ 出发 到 书签栏 \/ 到达/);
    assert.match(await page.locator('#activity-list').innerText(), /目录改名后/);
    await page.locator('#activity-list').getByRole('button', { name:'撤销' }).click();
    await page.waitForFunction(() => {
      const found = {};
      function visit(node) {
        if (node.url) found[node.id] = node.parentId;
        for (const child of node.children || []) visit(child);
      }
      visit(window.testTree[0]);
      return found.lone === 'src';
    });
    assert.match(await page.locator('#activity-list').innerText(), /已经撤销/);

    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings > summary').click();
    await page.locator('#protected-folder').selectOption('dst');
    await page.locator('#rule-protect').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('已保存'), { timeout: 8000 }).catch(async error => {
      throw new Error(error.message + '\nSTATUS\n' + (await page.locator('#protection-status').innerText()) + '\nTOAST\n' + (await page.locator('#toast').innerText()));
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('一条笔记');
    const options = await page.locator('#library-list .move-select option').allTextContents();
    assert.equal(options.some(item => item.includes('到达改名')), false);
    await page.evaluate(() => { delete window.testData.protectionRules['dst']; });
    await page.locator('#refresh-button').click();

    await page.locator('#search-input').fill('一条笔记');
    await page.waitForFunction(() => document.querySelector('#library-list .bookmark-row[data-bookmark-id="one"] button'));
    await page.waitForTimeout(300);
    const noteRow = page.locator('#library-list .bookmark-row[data-bookmark-id="one"]');
    await noteRow.getByRole('button', { name:'加笔记' }).click();
    await noteRow.locator('textarea').fill('跟着走的笔记');
    await noteRow.getByRole('button', { name:'保存笔记' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('笔记已保存'));
    await page.locator('#library-list .move-select').first().selectOption('dst');
    await page.getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('书签已移动'));
    await page.locator('#search-input').fill('一条笔记');
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('跟着走的笔记') && (document.querySelector('#library-list')?.innerText || '').includes('到达改名'));

    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-list')?.innerText || '').includes('三条笔记'));
    assert.match(await page.locator('#organize-list').innerText(), /书签栏 \/ 到达改名/);
    await page.locator('#organize-list input[type="checkbox"]').first().check();
    const gone = page.locator('#organize-list input[type="checkbox"]').nth(1);
    if (await gone.count()) await gone.check();
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const src = bar.children.find(item => item.id === 'src');
      src.children = src.children.filter(item => item.id !== 'three');
    });
    await page.locator('#apply-suggestions').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已经不在原来的位置'), { timeout: 8000 }).catch(async error => {
      throw new Error(error.message + '\nORG\n' + (await page.locator('#organize-list').innerText()).slice(0, 700) + '\nTOAST\n' + (await page.locator('#toast').innerText()));
    });
    assert.equal((await parentOf()).three, undefined);

    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const src = bar.children.find(item => item.id === 'src');
      src.children.push({ id:'three', title:'三条笔记', url:'https://notes.example/three', parentId:'src', index:src.children.length });
      window.emitBookmark('created');
    });
    await page.locator('#refresh-button').click();
    await page.locator('#organize-list input[type="checkbox"]').first().check();
    await page.evaluate(async () => { await window.chrome.bookmarks.removeTree('dst'); });
    await page.locator('#apply-suggestions').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('这个目录已经不在'));
    assert.equal((await parentOf()).three, 'src');

    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('深层一条');
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('书签栏 / 外层 / 中层 / 内层'));
    await page.locator('#scope-select').selectOption('deep');
    await page.waitForFunction(() => (document.querySelector('#scope-select')?.selectedOptions?.[0]?.textContent || '').includes('书签栏 / 外层 / 中层 / 内层'));

    await page.evaluate(async () => {
      await window.chrome.bookmarks.create({ parentId:'1', title:'将删' });
      const folder = window.testTree[0].children[0].children.find(item => item.title === '将删');
      await window.chrome.bookmarks.create({ parentId: folder.id, title:'目录里的一条', url:'https://folder.example/inside' });
      window.testData.history = [{ id:'folder-remove', action:'remove', bookmarkId:'inside-gone', title:'目录里的一条', url:'https://folder.example/inside', fromId: folder.id, fromPath:'书签栏 / 将删', fromIndex:0, at: Date.now(), undone:false, state:'applied', folderRemoved:true }];
      await window.chrome.bookmarks.removeTree(folder.id);
      window.emitBookmark('removed');
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="activity"]').click();
    await page.waitForFunction(() => (document.querySelector('#activity-list')?.innerText || '').includes('连同这个目录一起删掉'));
    assert.match(await page.locator('#activity-list').innerText(), /不会把删掉的目录建回来/);
    await page.locator('#activity-list').getByRole('button', { name:'恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('无法撤销'));

    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="activity"]').click();
    const activity = await page.locator('#activity-list').innerText();
    assert.match(activity, /does not recreate a deleted folder/);
    assert.match(activity, /The folder went with it/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#search-input').fill('深层一条');
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('外层 / 中层 / 内层'));
    assert.equal((await page.locator('#library-list').innerText()).includes('Bookmarks bar'), false);
    assert.match(await page.locator('#library-list .move-select option').first().innerText(), /Move to another folder/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="organize"]').click();
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => (document.querySelector('#empty-folder-list')?.innerText || '').includes('空盒'));
    const emptyRow = page.locator('#empty-folder-list .bookmark-row').filter({ hasText: '空盒' });
    await emptyRow.getByRole('button', { name: '删除空目录' }).click();
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('点继续才会删除'));
    await page.getByRole('button', { name: '暂时不用' }).click();
    assert.equal(await page.evaluate(() => Boolean(window.testTree[0].children[0].children.find(item => item.id === 'emptybox'))), true);
    await emptyRow.getByRole('button', { name: '删除空目录' }).click();
    await page.getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除'));
    assert.equal(await page.evaluate(() => Boolean(window.testTree[0].children[0].children.find(item => item.id === 'emptybox'))), false);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /删除了空目录「空盒」/);
    assert.match(await page.locator('#activity-list').innerText(), /可以把这个空目录放回去/);
    await page.locator('#activity-list').getByRole('button', { name: '放回目录' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('空目录已放回'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.some(item => item.title === '空盒' && !item.url)), true);

    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="organize"]').click();
    const emptyEnglish = await page.locator('#empty-folder-list').innerText();
    assert.match(emptyEnglish, /Delete empty folder/);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /Removed the empty folder/);
    assert.match(await page.locator('#activity-list').innerText(), /Already undone/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');

    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('batch selection keeps unlisted rows and says what a stopped move did', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const home = [];
    for (let i = 1; i <= 102; i++) {
      home.push({ id: `h${i}a`, title: `Kept ${i}a`, url: `https://batch.example/item/${i}`, parentId: '2', index: home.length });
      home.push({ id: `h${i}b`, title: `Kept ${i}b`, url: `https://batch.example/item/${i}`, parentId: '2', index: home.length });
    }
    const loose = [];
    for (let i = 1; i <= 102; i++) loose.push({ id: `b${i}`, title: `Batch ${i}`, url: `https://batch.example/item/${i}`, parentId: '3', index: i - 1 });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Home', parentId: '1', children: home },
      { id: '3', title: 'Loose', parentId: '1', children: loose },
      { id: '4', title: 'Other', parentId: '1', children: [{ id: 'o1', title: 'Other site', url: 'https://other.example/only', parentId: '4', index: 0 }] },
    ] }] }];
    const open = async locale => {
      const context = await browser.newContext({ locale });
      await context.addInitScript(chromeMock, structuredClone(tree));
      const page = await context.newPage();
    installPageDialog(page);
      const errors = [];
      page.on('pageerror', error => errors.push(String(error)));
      await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
      await page.locator('#grant-bookmarks').click();
      await page.locator('#workspace').waitFor({ state: 'visible' });
      return { context, page, errors };
    };
    const english = await open('en-US');
    const page = english.page;
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list').getByRole('link', { name: 'Batch 1', exact: true }).waitFor();
    assert.equal(await page.locator('#select-suggestions').textContent(), 'Select every suggestion in this filter, including ones not listed');
    assert.equal(await page.locator('#organize-list .bookmark-row').count(), 100);
    await page.locator('#select-suggestions').click();
    await page.waitForFunction(() => document.querySelector('#suggestion-selection').textContent === '102 of 102 selected in this filter · 100 listed');
    assert.equal(await page.locator('#organize-list input[type="checkbox"]:checked').count(), 100);
    await page.locator('[data-view="library"]').click();
    await page.locator('[data-view="organize"]').click();
    assert.equal(await page.locator('#suggestion-selection').textContent(), '102 of 102 selected in this filter · 100 listed');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.querySelector('#select-suggestions').textContent.includes('含还没列出的'));
    assert.equal(await page.locator('#suggestion-selection').textContent(), '已选 102 / 这个筛选共 102 条建议 · 已列出 100');
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    assert.equal(await page.locator('#suggestion-selection').textContent(), '已选 102 / 这个筛选共 102 条建议 · 已列出 100');
    await page.locator('#scope-select').selectOption('4');
    await page.waitForFunction(() => document.querySelector('#suggestion-selection').textContent.startsWith('已选 0'));
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#select-suggestions').click();
    await page.locator('#apply-suggestions').click();
    const confirm = page.locator('#action-confirm');
    await confirm.waitFor();
    const confirmText = await confirm.innerText();
    assert.match(confirmText, /移动这 102 条？/);
    assert.match(confirmText, /下面列出能移动的 8 条/);
    assert.match(confirmText, /还有 94 条没列出来/);
    assert.match(confirmText, /一次最多 500 条/);
    await confirm.getByRole('button', { name: '暂时不用' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('没有移动'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[1].children.length), 102);
    await page.evaluate(() => {
      const loose = window.testTree[0].children[0].children[1];
      const other = window.testTree[0].children[0].children[2];
      const moved = loose.children.find(item => item.id === 'b1');
      loose.children = loose.children.filter(item => item.id !== 'b1');
      loose.children.forEach((item, index) => { item.index = index; });
      moved.parentId = '4';
      other.children.push(moved);
      other.children.forEach((item, index) => { item.index = index; });
    });

    await page.locator('#action-confirm').evaluateAll(nodes => nodes.forEach(node => node.remove())).catch(() => {});
    await page.evaluate(() => {
      window.chrome.bookmarks.onMoved.addListener = () => {};
      window.chrome.bookmarks.onCreated.addListener = () => {};
      window.chrome.bookmarks.onChanged.addListener = () => {};
      window.chrome.bookmarks.onRemoved.addListener = () => {};
      window.toastLog = [];
      const toast = document.querySelector('#toast');
      if (!toast) return;
      new MutationObserver(() => {
        const text = toast.textContent || '';
        if (text) window.toastLog.push(text);
      }).observe(toast, { childList: true, characterData: true, subtree: true, attributes: true });
    });
    await page.locator('#apply-suggestions').click();
    let missingToast = '';
    for (let attempt = 0; attempt < 80; attempt += 1) {
      missingToast = await page.evaluate(() => (window.toastLog || []).join('\n'));
      const confirmOpen = await page.locator('#action-confirm').count();
      if (missingToast.includes('这一批都没有移动')) break;
      if (confirmOpen) throw new Error(`confirm opened: ${missingToast}`);
      await page.waitForTimeout(250);
    }
    if (!missingToast.includes('这一批都没有移动')) throw new Error(missingToast || 'no toast');
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[1].children.some(item => item.id === 'b1')), false);
    await page.locator('#clear-suggestions').click();
    const boxes = page.locator('#organize-list input[type="checkbox"]');
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await boxes.nth(2).check();
    await page.evaluate(() => {
      const original = window.chrome.bookmarks.move;
      let moved = 0;
      window.chrome.bookmarks.move = async (id, dest) => {
        moved += 1;
        if (moved === 2) throw new Error('browser rejected the move');
        return original(id, dest);
      };
    });
    await page.locator('#apply-suggestions').click();
    await page.clickConfirm(true);
    await page.waitForTimeout(200);
    const snap = await page.evaluate(() => ({
      strong: document.querySelector('#organize-result strong')?.textContent || '',
      toast: document.querySelector('#toast')?.textContent || '',
      hidden: document.querySelector('#organize-result')?.hidden
    }));
    if (!snap.strong.includes('没有开始')) throw new Error(JSON.stringify(snap) + ' ERR ' + english.errors.join('|'));
    const result = await page.locator('#organize-result').innerText();
    assert.match(result, /已移动 1 条/);
    assert.match(result, /跳过 0 条/);
    assert.match(result, /后面 1 条没有开始，也没有移动/);
    assert.match(result, /还要对一下/);
    assert.match(result, /没有开始/);
    assert.equal(result.includes('not-started'), false);
    assert.equal(result.includes('uncertain'), false);
    await page.locator('[data-view="activity"]').click();
    const activity = await page.locator('#activity-list').innerText();
    assert.match(activity, /撤销/);
    assert.match(activity, /可以撤销/);
    await page.locator('[data-view="library"]').click();
    await page.locator('[data-view="organize"]').click();
    const afterView = (await page.locator('#organize-result').innerText()).replace(/\s+/g, ' ');
    assert.match(afterView, /已移动 1 条/);
    assert.match(afterView, /Batch 3/);
    assert.match(afterView, /Batch 4/);
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    assert.match(await page.locator('#organize-result').innerText(), /已移动 1 条/);
    assert.match(await page.locator('#suggestion-selection').textContent(), /已选 2 \/ 这个筛选共 101/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.equal(await page.locator('#select-suggestions').textContent(), 'Select every suggestion in this filter, including ones not listed');
    assert.equal(await page.locator('#select-shown-suggestions').textContent(), 'Select suggestions listed here');
    assert.equal(await page.locator('#invert-suggestions').textContent(), 'Invert selection in this filter');
    assert.match(await page.locator('#organize-result').innerText(), /Moved 1/);
    assert.match(await page.locator('#organize-result').innerText(), /needs a look/);
    await page.locator('#clear-suggestions').click();
    await page.locator('#select-shown-suggestions').click();
    await page.waitForFunction(() => /^\d+ of \d+ selected in this filter · \d+ listed$/.test(document.querySelector('#suggestion-selection').textContent || ''));
    const shownCount = await page.locator('#organize-list input[type="checkbox"]').count();
    await page.evaluate(count => { window.shownCount = count; }, shownCount);
    assert.equal(await page.locator('#organize-list input[type="checkbox"]:checked').count(), 100);
    await page.locator('#invert-suggestions').click();
    await page.waitForFunction(() => { const text = document.querySelector('#suggestion-selection').textContent || ''; const selected = Number((text.match(/^(\d+)/)||[])[1]); const total = Number((text.match(/of (\d+)/)||[])[1]); return selected === total - window.shownCount; });
    assert.equal(await page.locator('#organize-list input[type="checkbox"]:checked').count(), 0);
    await page.locator('#organize-list input[type="checkbox"]').first().check();
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection').textContent || '').includes('1 of 100 on this page'));
    await page.locator('#clear-suggestions').click();
    const sameRow = page.locator('#organize-list .bookmark-row').first();
    const sameTitle = (await sameRow.locator('.bookmark-title').innerText()).trim();
    await sameRow.locator('input[type="checkbox"]').check();
    const sameParent = await page.evaluate(() => {
      const id = document.querySelector('#organize-list [data-bookmark-id]')?.dataset.bookmarkId;
      const walk = node => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const found = walk(child);
          if (found) return found;
        }
        return null;
      };
      return walk(window.testTree[0])?.parentId || '';
    });
    await page.evaluate(parentId => {
      const box = document.querySelector('#organize-list select[data-bookmark-id]');
      const option = document.createElement('option');
      option.value = parentId;
      option.textContent = 'same folder';
      box.append(option);
      box.value = parentId;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }, sameParent);
    await page.locator('#apply-suggestions').click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('already in that folder'));
    const sameResult = await page.locator('#organize-result').innerText();
    assert.equal(sameResult.includes(sameTitle), true);
    assert.match(sameResult, /Moved 0/);
    assert.match(sameResult, /Skipped 1/);
    assert.equal(await page.evaluate(({ parentId, title }) => {
      const find = node => {
        if (!node) return null;
        if (node.url && node.title === title) return node.parentId;
        for (const child of node.children || []) {
          const found = find(child);
          if (found) return found;
        }
        return null;
      };
      return find(window.testTree[0]);
    }, { parentId: sameParent, title: sameTitle }), sameParent);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('已经在这个目录里'));
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.deepEqual(english.errors, []);
    await english.context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('scope counts, the first 20, and review templates stay in step', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const added = Date.now();
    const shelf = [];
    for (let i = 1; i <= 21; i += 1) {
      shelf.push({ id: `s${i}`, title: `Scope ${i}`, url: `https://scope.example/item/${i}`, parentId: '2', index: i - 1, dateAdded: added + i });
    }
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Shelf', parentId: '1', children: shelf },
      { id: '3', title: 'Later', parentId: '1', children: [
        { id: 'fresh', title: 'Fresh page', url: 'https://scope.example/fresh', parentId: '3', index: 0, dateAdded: added + 100 },
        { id: 'old', title: 'Old page', url: 'https://scope.example/old', parentId: '3', index: 1, dateAdded: added - 100 },
      ] },
      { id: '4', title: 'Empty', parentId: '1', children: [] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, structuredClone(tree));
    await context.addInitScript(() => {
      window.testData.checks = { old: { status: 'not-found', kind: 'not-found' } };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const dialogs = [];
    await page.exposeFunction('recordDialog', message => { dialogs.push(message); });
    page.on('dialog', dialog => {
      const message = dialog.message();
      dialogs.push(message);
      return message.includes('full bookmark snapshots') ? dialog.accept() : dialog.dismiss();
    });
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#summary .stat-number')?.textContent === '23');
    assert.match(await page.locator('#library-count').textContent(), /23 bookmarks/);
    assert.equal(await page.locator('#run-ai').textContent(), 'Analyze the first 20 in scope');
    await page.evaluate(() => {
      const later = window.testTree[0].children[0].children.find(item => item.id === '3');
      const added = { id: 'added', title: 'Added after', url: 'https://scope.example/added', parentId: '3', index: later.children.length, dateAdded: Date.now() + 1000 };
      later.children.push(added);
      window.emitBookmark('created');
    });
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => document.querySelector('#summary .stat-number')?.textContent === '24');
    await page.locator('#new-only').check();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('Showing 1 of 24'));
    assert.match(await page.locator('#library-count').textContent(), /Added since access/);
    assert.equal(await page.locator('#library-list').getByText('Added after', { exact: true }).count(), 1);
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 1);
    await page.locator('#scope-select').selectOption('3');
    await page.waitForFunction(() => document.querySelector('#summary .stat-number')?.textContent === '3');
    assert.match(await page.locator('#library-count').textContent(), /Showing 1 of 24/);
    assert.equal(await page.locator('#run-ai').textContent(), 'Analyze these 3 in scope');
    await page.locator('#new-only').uncheck();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('Showing 3 of 24'));
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#run-ai').click();
    await page.waitForTimeout(200);
    if (dialogs.length < 1) throw new Error('no dialog');
    assert.match(dialogs[0], /Send 3 bookmarks/);
    assert.match(dialogs[0], /Fresh page/);
    assert.match(dialogs[0], /Old page/);
    assert.doesNotMatch(dialogs[0], /Scope 21/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => document.querySelector('#run-ai').textContent === 'Analyze the first 20 in scope');
    await page.locator('#run-ai').click();
    await page.waitForTimeout(200);
    if (dialogs.length < 2) throw new Error('no second dialog ' + dialogs.length);
    assert.match(dialogs[1], /24 can be sent/);
    assert.match(dialogs[1], /most recently added/);
    assert.match(dialogs[1], /Only these 20 are sent/);
    assert.match(dialogs[1], /The other 4 stay unsent/);
    assert.match(dialogs[1], /Added after/);
    assert.match(dialogs[1], /Scope 21/);
    assert.doesNotMatch(dialogs[1], /• Old page/);
    assert.doesNotMatch(dialogs[1], /• Scope 1 —/);
    await page.locator('#scope-select').selectOption('2');
    await page.evaluate(() => {
      window.fetch = async (url, options) => {
        window.testRequests.push({ url, body: options?.body });
        if (String(url).includes('/chat/completions')) {
          await new Promise((resolveHold, rejectHold) => {
            const timer = setTimeout(() => rejectHold(new Error('held too long')), 25000);
            window.releaseAnalysis = () => { clearTimeout(timer); resolveHold(); };
          });
          const input = JSON.parse(JSON.parse(options.body).messages[1].content);
          return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(input.bookmarks.map(item => ({ id: item.id, summary: 'Synthetic result', tags: ['test'], suggestedFolderId: null }))) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error('unexpected');
      };
    });
    await page.locator('#start-analysis').click();
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('Shelf'));
    const running = await page.locator('#analysis-progress').textContent();
    assert.match(running, /21 bookmarks from “Bookmarks bar \/ Shelf”/);
    await page.locator('#scope-select').selectOption('4');
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('not whatever the folder menu shows now'));
    assert.match(await page.locator('#analysis-progress').textContent(), /21 bookmarks from “Bookmarks bar \/ Shelf”/);
    assert.match(await page.locator('#summary').textContent(), /Bookmarks0/);
    const sent = await page.evaluate(() => {
      const body = window.testRequests.find(item => String(item.url).includes('/chat/completions'))?.body || '';
      return JSON.parse(JSON.parse(body).messages[1].content).bookmarks.map(item => item.title);
    });
    assert.equal(sent.length, 20);
    assert.equal(sent.includes('Scope 1'), false);
    assert.equal(sent[0], 'Scope 21');
    await page.evaluate(() => window.releaseAnalysis?.());
    await page.locator('#scope-select').selectOption('all');
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Old page', { exact: true }).waitFor();
    assert.match(await page.locator('#inbox-count').textContent(), /in “All bookmarks” · 3 items to review · 3 listed/);
    await page.locator('details.fold').filter({ has: page.locator('#inbox-template-name') }).evaluate(node => { node.open = true; });
    await page.locator('#inbox-filter-links').uncheck();
    await page.waitForFunction(() => (document.querySelector('#inbox-template-note')?.textContent || '').includes('not the ones saved'));
    assert.equal(await page.locator('#inbox-template-select option:checked').textContent(), 'All to review');
    await page.locator('#inbox-filter-new').uncheck();
    await page.locator('#inbox-filter-suggestions').uncheck();
    await page.waitForFunction(() => !document.querySelector('#inbox-list').textContent.includes('Old page'));
    await page.locator('#inbox-template-name').fill('Only new');
    await page.locator('#save-inbox-template').click();
    await page.waitForFunction(() => document.querySelector('#inbox-template-select option:checked')?.textContent === 'Only new');
    assert.equal(await page.locator('#inbox-template-note').count(), 0);
    await page.locator('#inbox-template-name').fill('New ones');
    await page.locator('#rename-inbox-template').click();
    await page.waitForFunction(() => document.querySelector('#inbox-template-select option:checked')?.textContent === 'New ones');
    await page.locator('#scope-select').selectOption('3');
    await page.waitForFunction(() => (document.querySelector('#inbox-template-note')?.textContent || '').includes('The list follows'));
    assert.match(await page.locator('#inbox-template-note').textContent(), /Later/);
    assert.match(await page.locator('#inbox-template-note').textContent(), /saved for/);
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => document.querySelector('#inbox-template-note') === null);
    await page.evaluate(() => { window.testData.reviewTemplates = { broken: true }; });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => document.querySelector('#inbox-template-select option:checked')?.textContent === 'All to review');
    assert.equal(await page.locator('#inbox-list').getByText('Old page', { exact: true }).count(), 1);
    await page.locator('[data-view="library"]').click();
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.equal(await page.locator('#run-ai').textContent(), '分析范围内前 20 条');
    await page.locator('#scope-select').selectOption('3');
    await page.waitForFunction(() => document.querySelector('#run-ai').textContent === '分析范围内这 3 条');
    assert.match(await page.locator('#library-count').textContent(), /显示 3 \/ 共 24/);
    await page.locator('#new-only').check();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('显示 1 / 共 24'));
    assert.match(await page.locator('#library-count').textContent(), /授权后新添加/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    dialogs.length = 0;
    await page.locator('#run-ai').click();
    await page.waitForTimeout(300);
    if (!dialogs.length) throw new Error('no zh dialog');
    assert.match(dialogs.at(-1), /这 3 条书签/);
    assert.match(dialogs[0], /按最近添加/);
    assert.doesNotMatch(dialogs[0], /前 20/);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('tags and summaries stay visible through search, edit, move, restore, export and clear', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (res.headersSent) return;
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US', acceptDownloads: true });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Later', parentId: '1', children: [
        { id: 't1', title: 'Plain title', url: 'https://example.test/one', parentId: '2', index: 0 },
        { id: 't2', title: 'Other page', url: 'https://example.test/two', parentId: '2', index: 1 },
      ] },
      { id: '3', title: 'Archive', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.metadata = {
        t1: { note: 'handwritten oak-note', summary: 'old brief', tags: ['stale'] },
      };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.evaluate(() => {
      window.failNextAnalysis = false;
      const six = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
      window.fetch = async (url, options) => {
        window.testRequests = window.testRequests || [];
        window.testRequests.push({ url, body: options?.body });
        if (window.failNextAnalysis) {
          window.failNextAnalysis = false;
          return new Response(JSON.stringify({ choices: [{ message: { content: 'not-json' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        let bookmarks = [{ id: 't1' }];
        try { bookmarks = JSON.parse(JSON.parse(options.body).messages[1].content).bookmarks; } catch { /* keep default */ }
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(bookmarks.map(item => ({
          id: item.id,
          summary: item.id === 't1' ? 'cedar brief about ponds' : 'other brief',
          tags: item.id === 't1' ? six : ['other-tag'],
          suggestedFolderId: null,
        }))) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).getByRole('button', { name: 'Analyze with AI' }).click();
    await page.locator('#run-ai').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('inferences'));
    const saved = await page.evaluate(() => window.testData.metadata.t1);
    assert.equal(saved.note, 'handwritten oak-note');
    assert.equal(saved.summary, 'cedar brief about ponds');
    assert.deepEqual(saved.tags, ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']);
    await page.locator('[data-view="library"]').click();
    const row = page.locator('#library-list .bookmark-row', { hasText: 'Plain title' });
    await row.waitFor();
    const shown = await row.innerText();
    assert.match(shown, /AI inference from title and URL/);
    assert.match(shown, /cedar brief about ponds/);
    for (const tag of ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']) assert.match(shown, new RegExp(tag));
    await page.locator('#search-input').fill('foxtrot');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('tag'));
    const why = await page.locator('#library-list .bookmark-why').first().textContent();
    assert.match(why, /tag/);
    assert.equal(/\bnote\b/.test(why), false);
    assert.equal(why.includes('summary'), false);
    await page.locator('#search-input').fill('ponds');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('summary'));
    assert.equal((await page.locator('#library-list .bookmark-why').first().textContent()).includes('tag'), false);
    await page.locator('#search-input').fill('');
    await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).getByRole('button', { name: 'Edit tags' }).click();
    await page.locator('[data-tag-editor] input').fill('maple, cedar');
    await page.locator('[data-tag-editor]').getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('does not replace these tags'));
    const edited = await page.evaluate(() => window.testData.metadata.t1);
    assert.deepEqual(edited.tags, ['maple', 'cedar']);
    assert.equal(edited.summary, 'cedar brief about ponds');
    assert.equal(edited.note, 'handwritten oak-note');
    await page.evaluate(() => { window.failNextAnalysis = true; });
    await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).getByRole('button', { name: 'Analyze with AI' }).click();
    await page.locator('#run-ai').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('not usable'));
    const failedStatus = await page.locator('#ai-status').textContent();
    assert.match(failedStatus, /Nothing was saved/);
    assert.match(failedStatus, /no bookmarks were changed/i);
    assert.equal((await page.evaluate(() => window.testData.metadata.t1.summary)), 'cedar brief about ponds');
    assert.deepEqual((await page.evaluate(() => window.testData.metadata.t1.tags)), ['maple', 'cedar']);
    await page.locator('[data-view="library"]').click();
    await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).getByRole('button', { name: 'Edit summary' }).click();
    const summaryHint = await page.locator('[data-summary-editor] .small').textContent();
    assert.match(summaryHint, /does not replace this summary/);
    await page.locator('[data-summary-editor] textarea').fill('hand brief about ponds');
    await page.locator('[data-summary-editor]').getByRole('button', { name: 'Save summary' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Summary saved'));
    assert.equal((await page.evaluate(() => window.testData.metadata.t1.summary)), 'hand brief about ponds');
    await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).getByRole('button', { name: 'Analyze with AI' }).click();
    await page.locator('#run-ai').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('was not replaced'));
    assert.equal((await page.evaluate(() => window.testData.metadata.t1.summary)), 'hand brief about ponds');
    assert.equal((await page.evaluate(() => window.testData.metadata.t1.note)), 'handwritten oak-note');
    assert.deepEqual((await page.evaluate(() => window.testData.metadata.t1.tags)), ['maple', 'cedar']);
    const keptStatus = await page.locator('#ai-status').textContent();
    assert.match(keptStatus, /Tags you edited are still there/);
    await page.locator('[data-view="library"]').click();
    const keptRow = await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).innerText();
    assert.match(keptRow, /Tags you edited/);
    assert.match(keptRow, /maple/);
    await page.locator('#search-input').fill('maple');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('tag'));
    await page.locator('#search-input').fill('');
    const editedRow = await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).innerText();
    assert.match(editedRow, /Summary you edited/);
    assert.match(editedRow, /hand brief about ponds/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('Plain title');
    await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).locator('.move-select').waitFor();
    await page.locator('#library-list .bookmark-row', { hasText: 'Plain title' }).locator('.move-select').selectOption('3');
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('note and tags still follow'));
    assert.deepEqual((await page.evaluate(() => window.testData.metadata.t1.tags)), ['maple', 'cedar']);
    assert.equal((await page.evaluate(() => window.testData.metadata.t1.note)), 'handwritten oak-note');
    await page.evaluate(() => {
      const folder = window.testTree[0].children[0].children.find(item => item.id === '3');
      folder.children.push({ id: 't3', title: 'Plain title', url: 'https://example.test/one', parentId: '3', index: folder.children.length });
      window.emitBookmark('created');
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    await page.locator('.duplicate-group').getByRole('button', { name: /Remove the other/ }).first().click();
    const duplicateBody = await page.locator('#action-confirm .confirm-body').textContent();
    assert.match(duplicateBody, /has a summary|still have a summary/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Removed'));
    const keptSummary = await page.evaluate(() => {
      const left = window.testTree[0].children[0].children.flatMap(folder => folder.children || []);
      return left.map(item => ({ summary: window.testData.metadata[item.id]?.summary || '', title: item.title }));
    });
    assert.equal(keptSummary.filter(item => item.title === 'Plain title').length, 1);
    assert.equal(keptSummary.some(item => item.summary === 'hand brief about ponds'), true);
    assert.match(await page.locator('#toast').innerText(), /The one you kept stays where it was/);
    assert.match(await page.locator('#toast').innerText(), /note and tags on the one you kept|summary on the one you kept/);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Restore' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Restored'));
    const carried = await page.evaluate(() => window.testData.metadata);
    assert.equal(Object.values(carried).filter(item => item.summary === 'hand brief about ponds').length >= 1, true);
    await page.locator('[data-view="settings"]').click();
    await page.evaluate(() => {
      window.exportedFiles = [];
      window.testDownloads = [];
      const original = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        blob.text().then(text => window.exportedFiles.push(text));
        return original.call(URL, blob);
      };
      const anchorClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) window.testDownloads.unshift({ filename: this.download, state: 'complete' });
        return anchorClick.call(this);
      };
    });
    await page.locator('#export-data').click();
    await page.waitForFunction(() => window.exportedFiles.length >= 1);
    await page.waitForTimeout(1200);
    const exportToast = await page.locator('#toast').textContent();
    const exportCount = await page.evaluate(() => window.exportedFiles?.length || 0);
    if (!exportToast.includes('AI summaries and tags')) throw new Error(`export toast=${exportToast} files=${exportCount}`);
    await page.waitForFunction(() => window.exportedFiles.length >= 1);
    const dataFile = await page.evaluate(() => window.exportedFiles[0]);
    assert.match(dataFile, /hand brief about ponds/);
    assert.match(dataFile, /maple/);
    assert.match(dataFile, /handwritten oak-note/);
    await page.locator('#export-bookmarks').click();
    await page.waitForTimeout(1500);
    const htmlToast = await page.locator('#toast').textContent();
    const htmlCount = await page.evaluate(() => window.exportedFiles.length);
    if (!htmlToast.includes('does not contain notes')) throw new Error(`html toast=${htmlToast} files=${htmlCount}`);
    const htmlFile = await page.evaluate(() => window.exportedFiles[1]);
    assert.match(htmlFile, /Plain title/);
    assert.equal(htmlFile.includes('cedar brief'), false);
    assert.equal(htmlFile.includes('maple'), false);
    await page.locator('#clear-data').click();
    const clearBody = await page.locator('#action-confirm .confirm-body').textContent();
    assert.match(clearBody, /1 note, 1 summary, 1 tag set/);
    assert.match(clearBody, /2 activity rows/);
    assert.match(clearBody, /0 search-by-meaning vectors/);
    assert.match(clearBody, /the access baseline/);
    assert.match(clearBody, /Leaves Chrome bookmarks/);
    assert.match(clearBody, /Settings that stay/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.testData.metadata && Object.keys(window.testData.metadata).length === 0);
    assert.deepEqual(await page.evaluate(() => window.testData.metadata), {});
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="library"]').click();
    await page.locator('#library-list .bookmark-row').first().getByRole('button', { name: '加标签' }).click();
    const hint = await page.locator('[data-tag-editor] .small').textContent();
    assert.match(hint, /最多 8 个/);
    assert.match(hint, /摘要还在/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('access baseline counts only bookmarks added after it', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'old', title: 'Already here', url: 'https://example.test/old', parentId: '1', index: 0, dateAdded: 1 },
      { id: 'undated', title: 'No date', url: 'https://example.test/undated', parentId: '1', index: 1 },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => document.querySelector('#toast') && document.querySelector('#toast').textContent.includes('already here are not new'));
    const baseline = await page.evaluate(() => window.testData.newBookmarksSince);
    assert.equal(typeof baseline, 'number');
    await page.locator('#new-only').check();
    await page.waitForFunction(() => document.querySelector('#library-count').textContent.includes('Showing 0 of 2'));
    assert.match(await page.locator('#library-list').textContent(), /Nothing here was added after bookmark access/);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({ id: 'fresh', title: 'Fresh page', url: 'https://example.test/fresh', parentId: '1', index: bar.children.length, dateAdded: Date.now() });
      window.emitBookmark('created');
    });
    await page.waitForFunction(() => document.querySelector('#library-list').textContent.includes('Fresh page'));
    assert.equal(await page.getByText('Already here', { exact: true }).count(), 0);
    assert.equal(await page.getByText('No date', { exact: true }).count(), 0);
    await page.locator('#search-input').fill('Fresh');
    await page.waitForFunction(() => document.querySelector('#library-count').textContent.includes('Showing 1 of 3'));
    assert.match(await page.locator('#library-count').textContent(), /Added since access/);
    await page.locator('#search-input').fill('');
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Fresh page', { exact: true }).waitFor();
    assert.equal(await page.locator('#inbox-list').getByText('Already here', { exact: true }).count(), 0);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const folder = { id: 'shelf', title: 'Shelf', parentId: '1', index: bar.children.length, children: [], dateAdded: 1 };
      bar.children.push(folder);
      folder.children.push({ id: 'brought', title: 'Imported page', url: 'https://example.test/imported', parentId: 'shelf', index: 0, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    try {
      await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Import finished'), { timeout: 4000 });
    } catch (error) {
      const state = await page.evaluate(() => ({
        toast: document.querySelector('#toast')?.textContent || '',
        inbox: document.querySelector('#inbox-list')?.textContent || '',
        count: document.querySelector('#inbox-count')?.textContent || '',
      }));
      throw new Error(`import toast missing ${JSON.stringify(state)}`);
    }
    assert.match(await page.locator('#toast').textContent(), /1 added/);
    await page.locator('#inbox-list').getByText('Imported page', { exact: true }).waitFor();
    await page.evaluate(() => {
      const node = (function find(current) { if (current.id === 'fresh') return current; for (const child of current.children || []) { const found = find(child); if (found) return found; } })(window.testTree[0]);
      node.title = 'Renamed page';
      window.emitBookmark('changed');
    });
    await page.locator('#inbox-list').getByText('Renamed page', { exact: true }).waitFor();
    assert.equal(await page.locator('#inbox-list').getByText('Already here', { exact: true }).count(), 0);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const node = bar.children.find(item => item.id === 'fresh');
      const shelf = bar.children.find(item => item.id === 'shelf');
      bar.children = bar.children.filter(item => item.id !== 'fresh');
      node.parentId = 'shelf';
      shelf.children.push(node);
      window.emitBookmark('moved');
    });
    await page.waitForFunction(() => document.querySelector('#inbox-list').textContent.includes('Shelf'));
    assert.equal(await page.locator('#inbox-list').getByText('Already here', { exact: true }).count(), 0);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('http://127.0.0.1:9/v1');
    await page.locator('#ai-model').fill('local-mock');
    await page.locator('#ai-key').fill('local-mock-key');
    await page.locator('#run-ai').click();
    const confirm = await page.locator('#action-confirm').innerText();
    assert.match(confirm, /Send 4 bookmarks/);
    await page.clickConfirm(false);
    assert.match(confirm, /Renamed page/);
    assert.match(confirm, /Imported page/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.locator('#revoke-bookmarks').click();
    await page.clickConfirm(true);
    await page.locator('#onboarding').waitFor({ state: 'visible' });
    const kept = await page.evaluate(() => window.testData.newBookmarksSince);
    assert.equal(kept, baseline);
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('earlier start still stands'));
    assert.equal(await page.evaluate(() => window.testData.newBookmarksSince), baseline);
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-filter-new').evaluate(node => { node.checked = true; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#inbox-filter-suggestions').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#inbox-filter-links').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => {
      const text = document.querySelector('#inbox-list').textContent || '';
      return text.includes('Imported page') && text.includes('Renamed page') && !text.includes('Already here');
    });
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({ id: 'later', title: 'Later page', url: 'https://example.test/later', parentId: '1', index: bar.children.length, dateAdded: Date.now() });
      window.emitBookmark('created');
    });
    await page.locator('#inbox-filter-new').check();
    await page.locator('#inbox-list').getByText('Later page', { exact: true }).waitFor();
    assert.equal(await page.locator('#inbox-list').getByText('Already here', { exact: true }).count(), 0);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="library"]').click();
    await page.locator('#new-only').check();
    await page.waitForFunction(() => document.querySelector('#library-count').textContent.includes('授权后新添加'));
    assert.match(await page.locator('#library-count').textContent(), /显示 3 \/ 共 5/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('link check labels outcomes and restores only the removed result', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const filePath = resolve(root, `.${pathname}`);
    if (!filePath.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(filePath)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(filePath));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const children = [
      { id:'ok', title:'Reachable page', url:'https://ok.example.com/page', parentId:'1', index:0 },
      { id:'gone', title:'Missing page', url:'https://missing.example.com/gone', parentId:'1', index:1 },
      { id:'hop', title:'Redirect page', url:'https://hop.example.com/next', parentId:'1', index:2 },
      { id:'slow', title:'Slow page', url:'https://slow.example.com/page', parentId:'1', index:3 },
      { id:'cert', title:'Certificate page', url:'https://cert.example.com/page', parentId:'1', index:4 },
      { id:'file', title:'Other protocol', url:'https://file.example.com/page', parentId:'1', index:5 },
      { id:'local', title:'Local page', url:'http://127.0.0.1/local', parentId:'1', index:6 }
    ];
    await context.addInitScript(chromeMock, [{ id:'0', title:'', children:[{ id:'1', title:'Bookmarks bar', parentId:'0', children }] }]);
    const page = await context.newPage();
    installPageDialog(page);
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        window.testRequests.push({ url: href });
        if (href.includes('slow.example.com')) return new Promise(() => {});
        if (href.includes('ok.example.com')) return new Response('', { status: 200 });
        if (href.includes('missing.example.com')) return new Response('', { status: 404 });
        if (href.includes('hop.example.com')) return new Response('', { status: 302 });
        if (href.includes('cert.example.com')) return Promise.reject(Object.assign(new TypeError('net::ERR_CERT_AUTHORITY_INVALID'), { name: 'TypeError' }));
        if (href.includes('file.example.com')) return Promise.reject(new TypeError('unsupported protocol'));
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        return new Response('', { status: 404 });
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    const dialog = page.locator('#health-confirm');
    await dialog.waitFor();
    await dialog.getByRole('button', { name:'继续检查' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('检查结束'));
    const finished = await page.locator('#check-progress').innerText();
    assert.match(finished, /看过 6 条/);
    assert.match(finished, /跳过 1 条/);
    assert.match(finished, /没有删除书签/);
    const all = await page.locator('#health-list').innerText();
    assert.match(all, /网站有回应/);
    assert.match(all, /没有这个页面/);
    assert.match(all, /发生了跳转/);
    assert.match(all, /等了太久/);
    assert.match(all, /证书没通过/);
    assert.match(all, /协议这里不支持/);
    assert.match(all, /不是公开网页/);
    assert.match(all, /已列出 7 \/ 这个筛选 7 条/);
    const tally = (await page.locator('[data-health-counts]').getAttribute('data-health-counts')).split('|').map(Number);
    assert.deepEqual(tally, [1, 4, 0, 1, 1, 0]);
    await page.getByRole('button', { name:'已跳过', exact:true }).click();
    const skippedOnly = await page.locator('#health-list').innerText();
    assert.match(skippedOnly, /已列出 1 \/ 这个筛选 1 条/);
    assert.match(skippedOnly, /Local page/);
    assert.doesNotMatch(skippedOnly, /Missing page/);
    await page.getByRole('button', { name:'待复查' }).click();
    assert.match(await page.locator('#health-list').innerText(), /这个筛选下没有结果/);
    await page.getByRole('button', { name:'打不开' }).click();
    const failed = await page.locator('#health-list').innerText();
    assert.match(failed, /已列出 4 \/ 这个筛选 4 条/);
    assert.match(failed, /Missing page/);
    assert.match(failed, /Certificate page/);
    assert.doesNotMatch(failed, /Reachable page/);
    assert.doesNotMatch(failed, /Redirect page/);
    await page.getByRole('button', { name:'发生了跳转' }).click();
    const redirected = await page.locator('#health-list').innerText();
    assert.match(redirected, /已列出 1 \/ 这个筛选 1 条/);
    assert.match(redirected, /Redirect page/);
    assert.doesNotMatch(redirected, /删除书签\n/);
    await page.getByRole('button', { name:'打不开' }).click();
    const missing = page.locator('#health-list .bookmark-row', { hasText: 'Missing page' });
    await missing.getByRole('button', { name:'删除书签' }).click();
    await page.locator('#action-confirm').waitFor();
    assert.match(await page.locator('#action-confirm').innerText(), /已经被删掉或移走/);
    await page.locator('#action-confirm').getByRole('button', { name:'暂时不用' }).click();
    assert.match(await page.locator('#health-list').innerText(), /Missing page/);
    await page.evaluate(async () => { await window.chrome.storage.local.set({ protectionRules: { '1': { protect: true } } }); });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name:'打不开' }).click();
    await page.waitForFunction(() => (document.querySelector('#health-list')?.innerText || '').includes('不能移动或删除'));
    await missing.getByRole('button', { name:'删除书签' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('不能移动或删除'));
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('不能移动或删除'));
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('不能移动或删除'));
    assert.match(await page.locator('#check-progress').innerText(), /其余结果留着/);
    assert.match(await page.locator('#health-list').innerText(), /Certificate page/);
    assert.equal(await page.evaluate(() => JSON.stringify(window.testTree).includes('missing.example.com')), true);
    await page.evaluate(async () => { await window.chrome.storage.local.set({ protectionRules: {} }); });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name:'打不开' }).click();
    await missing.getByRole('button', { name:'删除书签' }).click();
    await page.locator('#action-confirm').waitFor();
    await page.evaluate(() => {
      const real = window.chrome.bookmarks.get;
      window.chrome.bookmarks.get = async (id) => {
        if (id === 'gone') {
          window.chrome.bookmarks.get = real;
          return [null];
        }
        return real(id);
      };
    });
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('移走'));
    assert.match(await page.locator('#health-list').innerText(), /Certificate page/);
    await page.evaluate(() => {
      const node = window.testTree[0].children[0];
      const gone = node.children.find(item => item.id === 'gone');
      gone.parentId = '1';
    });
    await missing.getByRole('button', { name:'删除书签' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除'));
    assert.doesNotMatch(await page.locator('#health-list').innerText(), /Missing page/);
    await page.locator('[data-view="activity"]').click();
    await page.locator('.bookmark-row.just-confirmed').getByRole('button', { name:'恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已恢复'));
    const restored = await page.evaluate(() => JSON.stringify(window.testTree).includes('missing.example.com'));
    assert.equal(restored, true);
    await page.locator('[data-view="health"]').click();
    await page.locator('#health-list').getByRole('button', { name:'全部结果' }).click();
    const slow = page.locator('#health-list .bookmark-row', { hasText: 'Slow page' });
    await page.evaluate(() => {
      const real = window.chrome.bookmarks.getTree;
      let moved = false;
      window.chrome.bookmarks.getTree = async () => {
        if (!moved) {
          moved = true;
          const node = window.testTree[0].children[0];
          const slow = node.children.find(item => item.id === 'slow');
          if (slow) slow.parentId = 'elsewhere';
        }
        return real();
      };
    });
    await slow.getByRole('button', { name:'再查这一条' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('没有再查'));
    const movedAway = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('slow.example.com')).length);
    assert.equal(movedAway, 1);
    await page.evaluate(() => {
      const node = window.testTree[0].children[0];
      const slow = node.children.find(item => item.id === 'slow');
      slow.parentId = '1';
      const original = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        if (href.includes('slow.example.com')) {
          window.testRequests.push({ url: href });
          return new Response('', { status: 200 });
        }
        return original(url, options);
      };
    });
    await slow.getByRole('button', { name:'再查这一条' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('只再查了这一条'));
    const again = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('slow.example.com')).length);
    const others = await page.evaluate(() => window.testRequests.filter(item => !String(item.url).includes('slow.example.com') && !String(item.url).startsWith('http://127.0.0.1')).length);
    assert.equal(again, 2);
    assert.equal(others, 5);
    assert.match(await page.locator('#health-list').innerText(), /可达/);
    assert.match(await page.locator('#health-list').innerText(), /Other protocol/);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('duplicate groups name the keep choice, notes, tags and a protected bookmark', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'书签栏', parentId:'0', children:[
      { id:'shelf', title:'甲层', parentId:'1', children:[
        { id:'keep', title:'留下甲', url:'https://dup.example/item#one', parentId:'shelf', index:0 },
        { id:'note', title:'笔记乙', url:'https://dup.example/item#two', parentId:'shelf', index:1 },
        { id:'plain', title:'普通丙', url:'https://dup.example/item?utm_source=mail', parentId:'shelf', index:2 }
      ]},
      { id:'drawer', title:'乙层', parentId:'1', children:[
        { id:'locked', title:'受保护丁', url:'https://dup.example/locked', parentId:'drawer', index:0 },
        { id:'open', title:'可动戊', url:'https://dup.example/locked#rest', parentId:'drawer', index:1 }
      ]},
      { id:'other', title:'丙层', parentId:'1', children:[] }
    ]}] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.evaluate(() => {
      window.testData.metadata = {
        keep: { note: '手写笔记', tags: ['枫叶'] },
        note: { note: '另一篇笔记' },
        plain: { tags: ['松树'] }
      };
      window.testData.protectionRules = { drawer: { protect: true } };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const list = await page.locator('#duplicates-list').innerText();
    assert.match(list, /显示 3 \/ 3 组/);
    assert.match(list, /完全重复 · 2/);
    assert.match(list, /可能重复 · 3/);
    const exact = page.locator('.duplicate-group').filter({ hasText: '完全重复' }).first();
    assert.equal(await exact.getByRole('radio').first().isChecked(), true);
    await exact.getByRole('radio', { name: '留下这条' }).nth(1).check();
    await exact.getByRole('button', { name: '删掉其余 1 条' }).click();
    let dialog = page.locator('#action-confirm');
    let confirm = await dialog.innerText();
    assert.match(confirm, /留下 1 条，删掉 1 条/);
    assert.match(confirm, /笔记乙/);
    assert.match(confirm, /有笔记/);
    assert.match(confirm, /留下甲/);
    assert.match(confirm, /有笔记/);
    assert.match(confirm, /有标签：枫叶/);
    assert.match(confirm, /带着笔记/);
    assert.match(confirm, /带着标签/);
    assert.match(confirm, /有标签：枫叶/);
    await dialog.getByRole('button', { name: '暂时不用' }).click();
    assert.match(await page.locator('#toast').innerText(), /没有进行任何修改/);
    await exact.getByRole('radio', { name: '留下这条' }).first().check();
    await exact.getByRole('button', { name: '删掉其余 1 条' }).click();
    dialog = page.locator('#action-confirm');
    confirm = await dialog.innerText();
    assert.match(confirm, /留下甲/);
    assert.match(confirm, /笔记乙/);
    assert.match(confirm, /有笔记/);
    assert.match(confirm, /带着笔记/);
    assert.match(confirm, /不会删掉这篇笔记/);
    await dialog.getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除 1 条'));
    assert.equal(await page.evaluate(() => window.testData.metadata.keep.note), '手写笔记');
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已恢复'));
    assert.equal(await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children.find(item => item.id === 'shelf');
      const restored = Object.entries(window.testData.metadata).find(([, value]) => value.note === '另一篇笔记');
      return shelf.children.some(item => item.title === '笔记乙') && Boolean(restored);
    }), true);
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    await page.evaluate(async () => { await window.chrome.bookmarks.move('plain', { parentId: 'other' }); });
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => document.querySelector('#duplicates-list')?.innerText.includes('书签栏 / 丙层'));
    const afterMove = await page.locator('#duplicates-list').innerText();
    assert.match(afterMove, /可能重复 · 3/);
    assert.match(afterMove, /普通丙/);
    assert.match(afterMove, /书签栏 \/ 丙层/);
    assert.match(afterMove, /受保护丁/);
    assert.match(afterMove, /完全重复 · 2/);
    const blocked = page.locator('.duplicate-group').filter({ hasText: '受保护丁' });
    assert.match(await blocked.innerText(), /这一组只剩不能移动或删除的书签/);
    assert.equal(await blocked.getByRole('button', { name: /不能删除/ }).isDisabled(), true);
    assert.equal(await page.locator('#action-confirm').count(), 0);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('.duplicate-group').first().waitFor();
    const english = await page.locator('#duplicates-list').innerText();
    assert.match(english, /Showing 3 of 3 groups/);
    assert.match(english, /Exact duplicate/);
    assert.match(english, /Possible duplicate/);
    const blockedEn = page.locator('.duplicate-group').filter({ hasText: '受保护丁' });
    assert.match(await blockedEn.innerText(), /Only bookmarks that cannot be moved or removed are left/);
    assert.equal(await blockedEn.getByRole('button', { name: /cannot be removed/ }).isDisabled(), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('provider errors say the same next step for analysis and search by meaning', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const filePath = resolve(root, `.${decodeURIComponent(pathname)}`);
    if (!filePath.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(filePath)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(filePath));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  const mock = createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      mock.bodies.push(body);
      let model = '';
      try { model = JSON.parse(body).model || ''; } catch { model = ''; }
      const fail = status => { res.writeHead(status, { 'content-type': 'text/plain' }); res.end('no'); };
      if (model === 'm-401') return fail(401);
      if (model === 'm-403') return fail(403);
      if (model === 'm-404') return fail(404);
      if (model === 'm-408') return fail(408);
      if (model === 'm-429') return fail(429);
      if (model === 'm-500') return fail(500);
      if (model === 'm-bad') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('not-json'); return; }
      if (req.url.includes('/embeddings')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }));
        return;
      }
      const content = JSON.stringify([{ id: 'b1', summary: 'mock summary', tags: ['sample'], suggestedFolderId: null }]);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  mock.bodies = [];
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${mock.address().port}/v1`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    await context.addInitScript(chromeMock, [{ id:'0', title:'', children:[{ id:'1', title:'Bar', parentId:'0', children:[
      { id:'b1', title:'Sample one', url:'https://example.test/one', parentId:'1' }
    ]}]}]);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      const realFetch = window.fetch;
      window.fetch = async (url, options) => {
        const target = String(url);
        if (target.includes('/v1/chat/completions') || target.includes('/v1/embeddings')) {
          let model = '';
          try { model = JSON.parse(options?.body || '{}').model || ''; } catch { model = ''; }
          const fail = status => new Response('no', { status });
          if (model === 'm-401') return fail(401);
          if (model === 'm-403') return fail(403);
          if (model === 'm-404') return fail(404);
          if (model === 'm-408') return fail(408);
          if (model === 'm-429') return fail(429);
          if (model === 'm-500') return fail(500);
          if (model === 'm-bad') return new Response('not-json', { status: 200 });
          if (target.includes('/embeddings')) {
            return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }), { status: 200, headers: { 'content-type': 'application/json' } });
          }
          const content = JSON.stringify([{ id: 'b1', summary: 'mock summary', tags: ['sample'], suggestedFolderId: null }]);
          return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return realFetch(url, options);
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('not a url');
    await page.locator('#ai-model').fill('m-ok');
    await page.locator('#ai-key').fill('fake-key-p67');
    await page.locator('#test-provider').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('格式不对'));
    assert.match(await page.locator('#ai-status').textContent(), /没有发送/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('not a usable'));
    assert.match(await page.locator('#ai-status').textContent(), /Nothing was sent/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('格式不对'));
    assert.equal(mock.bodies.length, 0);
    await page.locator('#ai-endpoint').fill(base);
    await page.locator('#ai-model').fill('');
    await page.locator('#ai-key').fill('');
    await page.locator('#test-provider').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('还缺模型、密钥'));
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('model and key are still missing'));
    await page.locator('#language-toggle').click();
    await page.locator('#ai-model').fill('m-408');
    await page.locator('#ai-key').fill('fake-key-p67');
    await page.locator('#test-provider').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('等太久'));
    assert.match(await page.locator('#ai-status').textContent(), /没有发送你的书签/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('too long'));
    assert.match(await page.locator('#ai-status').textContent(), /None of your bookmarks were sent/);
    await page.locator('#language-toggle').click();
    await page.locator('#ai-model').fill('m-ok');
    await page.locator('#ai-key').fill('');
    await page.locator('#start-analysis').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('还缺密钥'));
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('key is still missing'));
    await page.locator('#language-toggle').click();
    assert.equal(mock.bodies.length, 0);
    const cases = [
      ['m-401', /拒绝了密钥/, /核对密钥/, /核对密钥/],
      ['m-403', /拒绝了这次访问/, /这项权限/, /这项权限/],
      ['m-404', /模型不存在/, /核对模型名/, /核对模型名/],
      ['m-429', /请求太密/, /等一会儿/, /等一会儿/],
      ['m-500', /返回了错误/, /地址、模型和密钥/, /地址、模型和密钥/],
      ['m-bad', /没法用/, /再试一次/, /建立或继续索引/],
    ];
    for (const [model, what, analysisNext, indexNext] of cases) {
      await page.locator('#ai-model').fill(model);
      await page.locator('#ai-key').fill('fake-key-p67');
      await page.locator('#embedding-model').fill(model);
      await page.locator('#library-list').waitFor({ state: 'attached' }).catch(() => {});
      await page.locator('[data-view="library"]').click();
      await page.locator('#library-list').getByRole('button', { name: 'AI 分析此条' }).click();
      await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
      await page.locator('#run-ai').click();
      await page.waitForFunction(pattern => new RegExp(pattern).test(document.querySelector('#ai-status')?.textContent || ''), what.source);
      const analysis = await page.locator('#ai-status').textContent();
      assert.match(analysis, what);
      assert.match(analysis, analysisNext);
      assert.match(analysis, /书签没有改动/);
      assert.equal(analysis.includes('fake-key-p67'), false);
      await page.locator('#build-index').click();
      await page.waitForFunction(pattern => new RegExp(pattern).test(document.querySelector('#semantic-status')?.textContent || ''), what.source);
      const search = await page.locator('#semantic-status').textContent();
      assert.match(search, what);
      assert.match(search, indexNext);
      assert.match(search, /这一批没有写入/);
      assert.equal(search.includes('fake-key-p67'), false);
    }
    await page.locator('#ai-model').fill('m-ok');
    await page.locator('#embedding-model').fill('m-ok');
    await page.locator('summary', { hasText: '已保存的配置' }).click();
    await page.locator('#profile-name').fill('local mock');
    await page.locator('#save-profile').click();
    await page.waitForFunction(() => (window.testData.profiles || []).some(item => item.name === 'local mock'));
    const saved = await page.evaluate(() => JSON.stringify(window.testData.profiles));
    assert.equal(saved.includes('fake-key-p67'), false);
    await page.locator('#profile-select').selectOption({ label: 'local mock' });
    await page.waitForFunction(() => document.querySelector('#ai-key').value === '');
    assert.match(await page.locator('#ai-status').textContent(), /密钥已清空/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#ai-status')?.textContent || '').includes('key is cleared'));
    assert.equal(await page.locator('#ai-key').inputValue(), '');
    await page.locator('#language-toggle').click();
    await page.locator('#export-data').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('bookmark-companion-data'));
    const exported = await page.evaluate(() => document.querySelector('#toast').textContent);
    assert.equal(exported.includes('fake-key-p67'), false);
    const stored = await page.evaluate(() => JSON.stringify(window.testData));
    assert.equal(stored.includes('fake-key-p67'), false);
    assert.equal(mock.bodies.some(body => body.includes('fake-key-p67')), false);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => mock.close(resolve));
  }
});

test('a failed analysis keeps finished work and a failed index keeps its progress', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const filePath = resolve(root, `.${decodeURIComponent(pathname)}`);
    if (!filePath.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(filePath)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(filePath));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const children = [];
  for (let i = 0; i < 21; i += 1) {
    children.push({ id: `p${i}`, title: i === 20 ? 'Last page' : `Kept page ${i}`, url: `https://pair.example/p${i}`, parentId: '1' });
  }
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, [{ id:'0', title:'', children:[{ id:'1', title:'Shelf', parentId:'0', children }, { id:'2', title:'Drawer', parentId:'0', children: [] }] }]);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.failAfterChat = 1;
      window.failNextEmbed = false;
      window.chatBodies = [];
      window.embedBodies = [];
      const realFetch = window.fetch;
      window.fetch = async (url, options) => {
        const target = String(url);
        if (target.includes('/v1/chat/completions')) {
          window.chatBodies.push(options?.body || '');
          if (window.chatBodies.length > window.failAfterChat) {
            return new Response('no', { status: 500 });
          }
          const input = JSON.parse(JSON.parse(options.body).messages[1].content);
          const content = JSON.stringify(input.bookmarks.map(item => ({ id: item.id, summary: 'mock summary', tags: ['sample'], suggestedFolderId: null })));
          return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (target.includes('/v1/embeddings')) {
          window.embedBodies.push(options?.body || '');
          if (window.failNextEmbed) {
            window.failNextEmbed = false;
            return new Response('no', { status: 500 });
          }
          const input = JSON.parse(options.body).input;
          return new Response(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, 0] })) }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return realFetch(url, options);
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://pair.example/v1');
    await page.locator('#ai-model').fill('pair-model');
    await page.locator('#ai-key').fill('pair-key');
    await page.locator('#embedding-model').fill('pair-embed');
    await page.evaluate(() => document.querySelector('#start-analysis').click());
    await page.waitForFunction(() => {
      const text = document.querySelector('#analysis-failures')?.innerText || '';
      const progress = document.querySelector('#analysis-progress')?.innerText || '';
      return text.includes('returned an error') || progress.includes('Not finished');
    }, null, { timeout: 15000 });
    const probe = await page.evaluate(() => ({
      progress: document.querySelector('#analysis-progress')?.innerText || '',
      failures: document.querySelector('#analysis-failures')?.innerText || '',
      toast: document.querySelector('#toast')?.textContent || '',
      chats: window.chatBodies.length,
      job: window.testData.analysisJob ? { complete: window.testData.analysisJob.complete, failed: window.testData.analysisJob.failed, pending: window.testData.analysisJob.pending } : null,
    }));
    if (!probe.failures.includes('returned an error')) throw new Error('analysis probe ' + JSON.stringify(probe));
    const firstFailure = await page.locator('#analysis-failures').innerText();
    if (!/Done 1/.test(await page.locator('#analysis-progress').innerText())) throw new Error('progress ' + await page.locator('#analysis-progress').innerText());
    assert.match(firstFailure, /Batch 2/);
    assert.match(firstFailure, /returned an error/);
    assert.match(firstFailure, /Finished results stay/);
    assert.match(firstFailure, /only a batch that did not finish/);
    assert.match(firstFailure, /Kept page 0/);
    const sentBeforeRetry = await page.evaluate(() => window.chatBodies.length);
    const firstIds = await page.evaluate(() => window.chatBodies.map(body => {
      const input = JSON.parse(JSON.parse(body).messages[1].content);
      return input.bookmarks.map(item => item.id).join(',');
    }));
    await page.evaluate(() => { window.failAfterChat = 99; });
    await page.locator('#retry-analysis').click();
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.innerText || '').includes('Done 2'));
    const sentAfterRetry = await page.evaluate(() => window.chatBodies.map(body => {
      const input = JSON.parse(JSON.parse(body).messages[1].content);
      return input.bookmarks.map(item => item.id);
    }));
    if (sentAfterRetry.length !== sentBeforeRetry + 1) {
      throw new Error('retry bodies ' + JSON.stringify({ before: sentBeforeRetry, after: sentAfterRetry.map(ids => ids.join(',')) }));
    }
    const retried = sentAfterRetry[sentAfterRetry.length - 1];
    assert.deepEqual(retried, ['p0']);
    assert.equal(sentAfterRetry.slice(0, -1).filter(ids => ids.join(',') === 'p0').length, 1);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.innerText || '').includes('已完成 2'));
    await page.locator('#language-toggle').click();
    await page.locator('[data-view="library"]').click();
    await page.locator('#library-semantic').click();
    await page.locator('#build-index').waitFor();
    await page.evaluate(() => { window.failNextEmbed = true; });
    await page.locator('#build-index').click();
    await page.waitForFunction(() => {
      const line = document.querySelector('#semantic-status')?.textContent || '';
      return line.includes('returned an error') || line.includes('not allowed') || line.includes('could not be opened') || line.includes('cancelled');
    }, null, { timeout: 8000 }).catch(async () => {});
    const indexProbe = await page.locator('#semantic-status').textContent();
    if (!indexProbe.includes('returned an error')) throw new Error('index probe ' + indexProbe);
    const indexLine = await page.locator('#semantic-status').textContent();
    assert.match(indexLine, /returned an error/);
    assert.match(indexLine, /this batch was not saved/i);
    assert.match(indexLine, /Progress stays/);
    assert.match(indexLine, /Looked at/);
    assert.ok(indexLine.indexOf('returned an error') < indexLine.indexOf('Looked at'));
    const embedBefore = await page.evaluate(() => window.embedBodies.length);
    await page.evaluate(() => { window.failNextEmbed = false; });
    const dialogs = [];
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.accept(); });
    await page.locator('#build-index').click();
    await page.waitForTimeout(1500);
    const afterClick = await page.locator('#semantic-status').textContent();
    if (!afterClick.includes('Index finished')) {
      throw new Error('resume dialogs ' + JSON.stringify({ dialogs, line: afterClick, embeds: await page.evaluate(() => window.embedBodies.length) }));
    }
    const embedAfter = await page.evaluate(() => window.embedBodies.length);
    assert.equal(embedAfter, embedBefore + 1);
    await page.locator('#semantic-query').fill('kept');
    await page.evaluate(() => { window.failNextEmbed = true; });
    const searchDialogs = [];
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => { searchDialogs.push(dialog.message()); return dialog.accept(); });
    await page.locator('#semantic-search').click();
    await page.waitForTimeout(1200);
    const searchNow = await page.locator('#semantic-status').textContent();
    if (!searchNow.includes('returned an error')) throw new Error('search dialogs ' + JSON.stringify({ searchDialogs, line: searchNow, embeds: await page.evaluate(() => window.embedBodies.length) }));
    const searchLine = await page.locator('#semantic-status').textContent();
    assert.match(searchLine, /Check the address, model and key, then try again/);
    assert.match(searchLine, /index is still there/);
    assert.match(searchLine, /Index finished/);
    await page.locator('#language-toggle').click();
    await page.waitForTimeout(400);
    const zhLine = await page.locator('#semantic-status').textContent();
    if (!zhLine.includes('返回了错误') || !zhLine.includes('索引建完')) throw new Error('zh line ' + zhLine);
    assert.equal((await page.locator('#semantic-status').textContent()).includes('pair-key'), false);
    assert.equal(await page.evaluate(() => window.chatBodies.some(body => body.includes('pair-key')) || window.embedBodies.some(body => body.includes('pair-key'))), false);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('large counts name what is listed, checked, selected and kept', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const home = [];
    const loose = [];
    for (let index = 0; index < 510; index += 1) {
      const url = `https://bulk.example/item/${index}`;
      home.push({ id: `kept-${index}`, title: `Kept ${index}`, url, parentId: '2', index, dateAdded: 1_700_000_000_000 + index });
      loose.push({ id: `bulk-${index}`, title: `Bulk sample ${index}`, url, parentId: '3', index, dateAdded: 1_700_000_100_000 + index });
    }
    for (let index = 0; index < 6; index += 1) {
      loose.push({ id: `twin-${index}`, title: `Twin sample ${index}`, url: 'https://example.com/same-page', parentId: '3', index: 510 + index, dateAdded: 1_700_000_510_000 + index });
    }
    loose.push({ id: 'home', title: 'Home sample', url: 'https://example.com/', parentId: '3', index: 516, dateAdded: 1_700_000_600_000 });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bar', parentId: '0', children: [
      { id: '2', title: 'Home', parentId: '1', children: home },
      { id: '3', title: 'Loose', parentId: '1', children: loose }
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      const checks = {};
      for (let index = 0; index < 210; index += 1) checks[`bulk-${index}`] = { status: 'online', httpStatus: 200 };
      window.testData.checks = checks;
      window.testData.metadata = { 'bulk-0': { summary: 'Already written' } };
      const history = [];
      for (let index = 0; index < 120; index += 1) {
        history.push({ id: `row-${index}`, bookmarkId: 'home', url: 'https://example.com/', title: 'Home sample', fromId: '1', toId: '1', fromPath: 'Samples', toPath: 'Samples', at: 1_700_000_700_000 + index, state: 'applied', undone: index < 110 });
      }
      window.testData.history = history;
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const started = Date.now();
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    try {
      await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('已列出 50'), null, { timeout: 8000 });
    } catch (error) {
      throw new Error(`library:${await page.locator('#library-count').textContent()} lang:${await page.evaluate(() => document.documentElement.lang)} rows:${await page.locator('#library-list .bookmark-row').count()} errors:${errors.join('|')} body:${(await page.locator('body').innerText()).slice(0, 400)}`);
    }
    const library = await page.locator('#library-count').textContent();
    assert.match(library, /已列出 50 \/ 匹配 1027/);
    assert.match(library, /显示 1027 \/ 共 1027/);
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 50);
    await page.locator('#search-input').fill('Bulk sample 500');
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('显示 2 / 共 1027'));
    assert.match(await page.locator('#search-scope-hint').textContent(), /正在搜索全部书签/);
    assert.match(await page.locator('#search-scope-hint').textContent(), /摘要和标签都会比对/);
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 2);
    assert.match(await page.locator('#library-list').innerText(), /只在库里/);
    await page.locator('#search-input').fill('');
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('1020'));
    assert.match(await page.locator('#organize-count').textContent(), /1020 条建议/);
    await page.locator('#select-suggestions').click();
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection')?.textContent || '').includes('已选 1020'));
    const selected = await page.locator('#suggestion-selection').textContent();
    assert.match(selected, /已选 1020 \/ 这个筛选共 1020 条建议/);
    assert.match(selected, /已列出 100/);
    assert.equal(await page.locator('#organize-list input[type="checkbox"]').count(), 100);
    await page.locator('#apply-suggestions').click();
    const blocked = await page.locator('#toast').textContent();
    assert.match(blocked, /选了 1020 条/);
    assert.match(blocked, /一次最多移动 500 条/);
    assert.match(blocked, /这次没有移动/);
    assert.equal(await page.locator('#confirm-dialog').count(), 0);
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('1020'));
    assert.match(await page.locator('#inbox-count').textContent(), /1020 条待处理 · 已列出 100/);
    assert.equal(await page.locator('#inbox-list .bookmark-row').count(), 100);
    await page.locator('#select-inbox').click();
    assert.equal(await page.locator('#inbox-list input[type="checkbox"]:checked').count(), 100);
    await page.locator('[data-view="duplicates"]').click();
    const duplicates = await page.locator('#duplicates-list').innerText();
    assert.match(duplicates, /显示 100 \/ 511 组/);
    assert.match(duplicates, /还有 411 组不在这一页/);
    assert.match(duplicates, /完全重复 · 2/);
    assert.equal(await page.locator('#duplicates-list .duplicate-group').count(), 100);
    await page.locator('[data-view="health"]').click();
    const health = await page.locator('#health-list').innerText();
    assert.match(health, /已列出 200 \/ 这个筛选 210 条/);
    assert.match(health, /只列出前 200 条/);
    assert.match(health, /不是已经画出来的条数/);
    assert.equal(await page.locator('#health-list .bookmark-row').count(), 200);
    await page.locator('#check-links').click();
    await page.locator('#health-confirm').waitFor();
    const healthAsk = await page.locator('#health-confirm').innerText();
    assert.match(healthAsk, /这次会查看 500 条书签/);
    assert.match(healthAsk, /符合条件的有 1027 条/);
    assert.match(healthAsk, /其余 527 条不打开/);
    await page.locator('#health-confirm').getByRole('button', { name: '暂时不用' }).click();
    await page.locator('[data-view="activity"]').click();
    const activity = await page.locator('#activity-list').innerText();
    assert.match(activity, /还有 20 条更早的记录没列在这一页/);
    assert.match(activity, /最多留下 500 条/);
    assert.equal(await page.locator('#activity-list .bookmark-row').count(), 100);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('mock-model');
    await page.locator('#ai-key').fill('test-key');
    await page.locator('#embedding-model').fill('mock-embed');
    await page.locator('#build-index').click();
    const indexAsk = await page.locator('#action-confirm').innerText();
    await page.clickConfirm(false);
    assert.match(indexAsk, /1027 条书签/);
    assert.match(indexAsk, /分批发送/);
    assert.match(indexAsk, /每批最多 32 条/);
    assert.match(indexAsk, /大约 33 批/);
    assert.equal(indexAsk.includes('test-key'), false);
    const status = await page.locator('#semantic-status').textContent();
    assert.match(status, /你取消了/);
    assert.match(status, /没有发送书签/);
    await page.locator('#run-ai').click();
    const analysisAsk = await page.locator('#action-confirm').innerText();
    await page.clickConfirm(false);
    assert.match(analysisAsk, /前 20 条|这 20 条|20 条书签/);
    assert.equal(analysisAsk.includes('test-key'), false);
    assert.ok(Date.now() - started < 60000);
    await page.locator('[data-view="library"]').click();
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('listed 50 of 1027'), null, { timeout: 20000 });
    await page.locator('[data-view="health"]').click();
    const englishHealth = await page.locator('#health-list').innerText();
    assert.match(englishHealth, /Listed 200 of 210 results in this filter/);
    assert.match(englishHealth, /Only the first 200 are listed/);
    await page.locator('[data-view="inbox"]').click();
    assert.match(await page.locator('#inbox-count').textContent(), /in “All bookmarks” · 1020 items to review · 100 listed/);
    await page.locator('[data-view="organize"]').click();
    assert.match(await page.locator('#organize-count').textContent(), /1020 suggestions/);
    assert.match(await page.locator('#suggestion-selection').textContent(), /1020 of 1020 selected in this filter · 100 listed/);
    await page.locator('[data-view="duplicates"]').click();
    assert.match(await page.locator('#duplicates-list').innerText(), /Showing 100 of 511 groups/);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /20 older records are not on this page/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('an update keeps old notes, rules, profiles and the index, and says so once', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      const content = readFileSync(path);
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'Bar', parentId:'0', children:[
      { id:'2', title:'Notes', parentId:'1', children:[
        { id:'a', title:'Kept page', url:'https://example.test/kept', parentId:'2', index:0 },
      ] },
    ] }] }];
    const legacy = {
      upgradeNotice: 'update',
      language: 'en',
      newBookmarksSince: 1,
      metadata: {
        a: { note: 'Still here', summary: 'Old summary', tags: ['kept'], extraField: 'ignore-me' },
        missing: 'not-an-entry',
      },
      checks: { a: { status: 'ok', extra: true }, broken: 'nope' },
      history: [{ id: 'h1', title: 'Old move', url: 'https://example.test/kept', state: 'done' }, 'not-an-object'],
      protectionRules: { '2': { protect: true, noSearch: true, laterRule: true }, bad: 'nope' },
      profiles: [
        { id: 'old', name: 'Old service', baseUrl: 'https://ai.example/v1', model: 'old-model', embeddingModel: 'old-embed', extra: 'kept-out' },
        { id: 'secret', name: 'Secret', baseUrl: 'https://ai.example/v1', model: 'old-model', apiKey: 'should-not-load' },
        { name: 'Nameless' },
      ],
      reviewTemplates: [
        { id: 'view-old', name: 'Old view', scope: 'all', filters: { new: true }, extra: true },
        { id: '', name: 'Dropped' },
      ],
      localModelPresets: [
        { id: 'preset-old', name: 'Old preset', endpoint: 'http://127.0.0.1:9/v1', model: 'old-local', extra: true },
        'not-a-preset',
      ],
      analysisJob: { bookmarks: [{ id: 'a' }], complete: [], pending: ['a'], processing: [], failed: [], extra: true },
      semanticIndex: { legacy: true, extra: 'unused' },
      unknownFutureSetting: { enabled: true },
      searchEngines: ['google', 'later-engine'],
    };
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(data => { window.__legacy = data; }, legacy);
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => { Object.assign(window.testData, window.__legacy); });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#update-notice').waitFor({ state: 'visible' });
    const notice = await page.locator('#update-notice').innerText();
    assert.match(notice, /Updated/);
    assert.match(notice, /Notes, rules, saved settings/);
    assert.match(notice, /does not analyze or upload/);
    assert.match(notice, /Bookmarks were not changed/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.equal(await page.evaluate(() => window.testData.upgradeNotice), undefined);
    await page.getByText('Kept page', { exact: true }).waitFor();
    assert.match(await page.locator('#library-list').innerText(), /Edit note/);
    await page.locator('#library-list').getByRole('button', { name: 'Edit note' }).click();
    assert.equal(await page.locator('[data-note-editor] textarea').inputValue(), 'Still here');
    await page.locator('[data-view="settings"]').click();
    const loaded = await page.evaluate(() => {
      const profiles = [...document.querySelectorAll('#profile-select option')].map(option => ({ value: option.value, text: option.textContent }));
      const presets = [...document.querySelectorAll('#local-preset-select option')].map(option => option.value);
      document.querySelector('#protected-folder').value = '2';
      document.querySelector('#protected-folder').dispatchEvent(new Event('change'));
      return {
        profiles,
        presets,
        endpoint: document.querySelector('#ai-endpoint').value,
        model: document.querySelector('#ai-model').value,
        embedding: document.querySelector('#embedding-model').value,
        key: document.querySelector('#ai-key').value,
        protect: document.querySelector('#rule-protect').checked,
        noSearch: document.querySelector('#rule-noSearch').checked,
      };
    });
    assert.equal(loaded.profiles.some(item => item.value === 'old' && item.text === 'Old service'), true);
    assert.equal(loaded.profiles.some(item => item.text.includes('Secret')), false);
    assert.equal(loaded.profiles.some(item => item.text === 'Nameless'), false);
    assert.equal(loaded.presets.includes('preset-old'), true);
    assert.equal(loaded.endpoint, '');
    assert.equal(loaded.model, '');
    assert.equal(loaded.embedding, '');
    assert.equal(loaded.key, '');
    assert.equal(loaded.protect, true);
    assert.equal(loaded.noSearch, true);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /Old move/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#update-notice')?.textContent || '').includes('已升级'));
    const zh = await page.locator('#update-notice').innerText();
    assert.match(zh, /笔记、规则、设置/);
    assert.match(zh, /不会分析，也不会上传/);
    assert.match(zh, /书签没有改动/);
    assert.match(await page.locator('[data-i18n="dataText"]').innerText(), /卸掉插件会删掉/);
    assert.match(await page.locator('[data-i18n="dataText"]').innerText(), /Chrome 书签还在/);
    assert.match(await page.locator('[data-i18n="welcomeNote"]').innerText(), /升级后第一次打开不会分析/);
    const kept = await page.evaluate(() => ({
      note: window.testData.metadata.a.note,
      extra: window.testData.metadata.a.extraField,
      rule: window.testData.protectionRules['2'].protect,
      future: window.testData.unknownFutureSetting,
      legacyIndex: window.testData.semanticIndex.legacy,
      bookmarks: window.testTree[0].children[0].children[0].children.length,
    }));
    assert.equal(kept.note, 'Still here');
    assert.equal(kept.extra, 'ignore-me');
    assert.equal(kept.rule, true);
    assert.deepEqual(kept.future, { enabled: true });
    assert.equal(kept.legacyIndex, true);
    assert.equal(kept.bookmarks, 1);
    assert.deepEqual(errors, []);
    await context.close();

    const fresh = await browser.newContext({ locale: 'en-US' });
    await fresh.addInitScript(chromeMock, [{ id:'0', title:'', children:[{ id:'1', title:'Bar', parentId:'0', children:[] }] }]);
    const freshPage = await fresh.newPage();
    installPageDialog(freshPage);
    await freshPage.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await freshPage.locator('#onboarding').waitFor({ state: 'visible' });
    const welcome = await freshPage.locator('#onboarding').innerText();
    assert.match(welcome, /Start by allowing bookmark access/);
    assert.match(welcome, /will not move or delete/);
    assert.match(welcome, /Not now/);
    assert.match(welcome, /first open after an update does not analyze/);
    assert.match(welcome, /Your data in Settings/);
    assert.match(welcome, /revoke bookmark access/);
    assert.equal(await freshPage.locator('#toast').isVisible(), false);
    await freshPage.locator('#decline-bookmarks').click();
    assert.match(await freshPage.locator('#toast').innerText(), /You can continue on this page/);
    assert.match(await freshPage.locator('#toast').innerText(), /same button on the welcome card/);
    assert.equal(await freshPage.locator('#onboarding').isVisible(), true);
    await freshPage.evaluate(() => { window.permissionDecision = false; });
    await freshPage.locator('#grant-bookmarks').click();
    await freshPage.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('You can continue on this page'));
    assert.match(await freshPage.locator('#bookmark-permission-note').innerText(), /Allow bookmark access/);
    await freshPage.locator('[data-view="settings"]').click();
    assert.match(await freshPage.locator('#permission-status').innerText(), /not allowed/);
    assert.match(await freshPage.locator('[data-i18n="dataTitle"]').innerText(), /Your data/);
    assert.match(await freshPage.locator('[data-i18n="dataText"]').innerText(), /Removing the extension deletes/);
    assert.match(await freshPage.locator('[data-i18n="dataText"]').innerText(), /Chrome bookmarks stay/);
    await freshPage.locator('#language-toggle').click();
    await freshPage.waitForFunction(() => (document.querySelector('#onboarding')?.textContent || '').includes('先允许访问书签'));
    const zhWelcome = await freshPage.locator('#onboarding').innerText();
    assert.match(zhWelcome, /暂时不用/);
    assert.match(zhWelcome, /你的数据/);
    assert.match(zhWelcome, /撤销书签权限/);
    assert.match(zhWelcome, /升级后第一次打开不会分析/);
    assert.match(await freshPage.locator('[data-i18n="dataText"]').innerText(), /卸掉插件会删掉/);
    assert.match(await freshPage.locator('[data-i18n="dataText"]').innerText(), /Chrome 书签还在/);
    await freshPage.evaluate(() => { window.permissionDecision = true; });
    await freshPage.locator('#grant-bookmarks').click();
    await freshPage.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('从这次允许开始记'));
    const baseline = await freshPage.evaluate(() => window.testData.newBookmarksSince);
    assert.equal(Number.isFinite(baseline) && baseline > 0, true);
    await freshPage.locator('[data-view="settings"]').click();
    await freshPage.locator('#revoke-bookmarks').click();
    const revokeDialog = await freshPage.locator('#action-confirm').innerText();
    assert.match(revokeDialog, /撤销 Chrome 书签权限/);
    assert.match(revokeDialog, /书签仍留在 Chrome/);
    await freshPage.locator('#action-confirm').getByRole('button', { name: '暂时不用' }).click();
    assert.equal(await freshPage.evaluate(() => window.testData.newBookmarksSince), baseline);
    assert.equal(await freshPage.locator('#onboarding').isVisible(), false);
    await freshPage.locator('#revoke-bookmarks').click();
    await freshPage.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await freshPage.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('回到欢迎卡点「允许访问书签」'));
    assert.equal(await freshPage.locator('#onboarding').isVisible(), true);
    assert.equal(await freshPage.evaluate(() => window.testData.newBookmarksSince), baseline);
    assert.match(await freshPage.locator('#library-list').innerText(), /允许访问书签/);
    await freshPage.locator('[data-view="organize"]').click();
    assert.match(await freshPage.locator('#organize-list').innerText(), /没有移动任何书签/);
    await freshPage.locator('[data-view="duplicates"]').click();
    assert.match(await freshPage.locator('#duplicates-list').innerText(), /没有删除任何书签/);
    await freshPage.locator('[data-view="health"]').click();
    assert.match(await freshPage.locator('#health-list').innerText(), /不会打开任何网址/);
    await freshPage.locator('[data-view="inbox"]').click();
    assert.match(await freshPage.locator('#inbox-list').innerText(), /没有移动任何书签/);
    await freshPage.locator('[data-view="activity"]').click();
    assert.match(await freshPage.locator('#activity-list').innerText(), /书签没有改动/);
    await freshPage.locator('#grant-bookmarks').click();
    await freshPage.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('上次记下的起点还在'));
    assert.equal(await freshPage.evaluate(() => window.testData.newBookmarksSince), baseline);
    assert.equal(await freshPage.locator('#onboarding').isVisible(), false);
    await fresh.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('a stale suggestion names a deleted bookmark or a missing folder, and a paused batch can resume', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Notes', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://notes.example/kept', parentId: '2', index: 0 },
      ] },
      { id: '3', title: 'Inbox', parentId: '1', children: [
        { id: 'stay', title: 'Stay page', url: 'https://notes.example/stay', parentId: '3', index: 0 },
        { id: 'gone', title: 'Gone page', url: 'https://notes.example/gone', parentId: '3', index: 1 },
      ] },
      { id: '4', title: 'Shelf', parentId: '1', children: [
        { id: 'one', title: 'Batch one', url: 'https://notes.example/one', parentId: '4', index: 0 },
        { id: 'two', title: 'Batch two', url: 'https://notes.example/two', parentId: '4', index: 1 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.toastLog = [];
      const toast = document.querySelector('#toast');
      new MutationObserver(() => {
        const text = toast?.textContent || '';
        if (text) window.toastLog.push(text);
      }).observe(toast, { childList: true, characterData: true, subtree: true, attributes: true });
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    const stay = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Stay page' });
    await stay.waitFor();
    await stay.locator('input[type="checkbox"]').check();
    await page.evaluate(() => {
      const inbox = window.testTree[0].children[0].children.find(item => item.id === '3');
      inbox.children = inbox.children.filter(item => item.id !== 'stay');
    });
    await page.locator('#apply-suggestions').click();
    await page.waitForFunction(() => (window.toastLog || []).some(item => item.includes('Nothing in this batch was moved')));
    assert.equal(await page.locator('#action-confirm').count(), 0);
    await page.evaluate(() => {
      const inbox = window.testTree[0].children[0].children.find(item => item.id === '3');
      inbox.children.push({ id: 'stay', title: 'Stay page', url: 'https://notes.example/stay', parentId: '3', index: inbox.children.length });
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list').getByText('Stay page', { exact: true }).waitFor();
    const stayBack = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Stay page' });
    await stayBack.locator('button', { hasText: 'Change folder' }).click();
    await stayBack.locator('select').selectOption({ label: 'Bookmarks bar / Shelf' });
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children = bar.children.filter(item => item.id !== '4');
    });
    await stayBack.locator('button', { hasText: 'Move' }).click();
    await page.waitForFunction(() => (window.toastLog || []).some(item => item.includes('no longer here')));
    assert.equal(await page.locator('#action-confirm').count(), 0);
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({ id: '4', title: 'Shelf', parentId: '1', children: [
        { id: 'one', title: 'Batch one', url: 'https://notes.example/one', parentId: '4', index: 0 },
        { id: 'two', title: 'Batch two', url: 'https://notes.example/two', parentId: '4', index: 1 },
      ] });
    });
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      if (!bar.children.some(item => item.id === '2')) {
        bar.children.push({ id: '2', title: 'Notes', parentId: '1', children: [
          { id: 'kept', title: 'Kept page', url: 'https://notes.example/kept', parentId: '2', index: 0 },
        ] });
      }
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    const stayAgain = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Stay page' });
    await stayAgain.waitFor();
    await stayAgain.locator('input[type="checkbox"]').check();
    await stayAgain.locator('button', { hasText: 'Change folder' }).click();
    await stayAgain.locator('select').selectOption({ label: 'Bookmarks bar / Notes' });
    await page.locator('#apply-suggestions').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === '2').children.some(item => item.id === 'stay'));
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /You can undo this/);
    await page.locator('#activity-list').getByRole('button', { name: 'Undo' }).first().click();
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === '3').children.some(item => item.id === 'stay'));
    assert.match(await page.locator('#toast').innerText(), /Undone/);
    await page.locator('[data-view="organize"]').click();
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#scope-select').selectOption('4');
    await page.evaluate(() => {
      window.fetch = async (url, options) => {
        window.testRequests.push({ url, body: options?.body });
        if (!String(url).includes('/chat/completions')) throw new Error('unexpected');
        const input = JSON.parse(JSON.parse(options.body).messages[1].content);
        if (input.bookmarks.some(item => item.title === 'Batch one')) {
          await new Promise((resolveHold, rejectHold) => {
            const timer = setTimeout(() => rejectHold(new Error('held too long')), 20000);
            window.releaseAnalysis = () => { clearTimeout(timer); resolveHold(); };
          });
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(input.bookmarks.map(item => ({ id: item.id, summary: 'Synthetic result', tags: [], suggestedFolderId: null }))) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
    });
    await page.locator('#start-analysis').click();
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('Batch 1 is running'));
    await page.locator('#pause-analysis').click();
    await page.evaluate(() => window.releaseAnalysis?.());
    await page.waitForTimeout(1500);
    const paused = await page.evaluate(() => document.querySelector('#analysis-failures')?.textContent || document.querySelector('#analysis-progress')?.textContent || '');
    if (!paused.includes('You stopped this batch') && !paused.includes('Resume')) throw new Error(paused);
    assert.match(await page.locator('#analysis-failures').textContent(), /Resume/);
    await page.locator('#resume-analysis').click();
    await page.waitForFunction(() => {
      const progress = document.querySelector('#analysis-progress')?.textContent || '';
      const failures = document.querySelector('#analysis-failures')?.textContent || '';
      return progress.includes('Done 1') || failures.includes('Not finished') || failures.includes('Retry');
    });
    assert.match(await page.locator('#analysis-progress').textContent(), /Shelf/);
    assert.equal(await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/chat/completions')).length), 2);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.equal(await page.locator('#resume-analysis').textContent(), '继续任务');
    assert.equal(await page.locator('#pause-analysis').textContent(), '暂停');
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('review inbox follows the folder you are looking at, and activity names what can be undone', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const loose = [];
    for (let i = 1; i <= 101; i++) loose.push({ id: `n${i}`, title: `Review ${i}`, url: `https://inbox.example/item/${i}`, parentId: '3', index: i - 1 });
    loose.push({ id: 'fine', title: 'Fine page', url: 'https://inbox.example/fine', parentId: '3', index: 101 });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Home', parentId: '1', children: [
        { id: 'kept', title: 'Kept', url: 'https://inbox.example/item/1', parentId: '2', index: 0 },
        { id: 'kept2', title: 'Kept two', url: 'https://inbox.example/kept', parentId: '2', index: 1 },
        { id: 'home-review', title: 'Home review', url: 'https://home.example/only', parentId: '2', index: 2 },
      ] },
      { id: '3', title: 'Loose', parentId: '1', children: loose },
      { id: '4', title: 'Shelf', parentId: '1', children: [
        { id: 's1', title: 'Shelf one', url: 'https://home.example/shelf-one', parentId: '4', index: 0 },
        { id: 's2', title: 'Shelf two', url: 'https://home.example/shelf-two', parentId: '4', index: 1 },
      ] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, structuredClone(tree));
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    const checks = { 'home-review': { status: 'not-found', httpStatus: 404, checkedAt: 1 } };
    for (let i = 1; i <= 101; i++) checks[`n${i}`] = { status: 'not-found', httpStatus: 404, checkedAt: 1 };
    checks.fine = { status: 'online', httpStatus: 200, checkedAt: 1 };
    await page.evaluate(stored => { window.testData.checks = stored; }, checks);
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Review 1', { exact: true }).waitFor();
    assert.match(await page.locator('#inbox-count').textContent(), /in “All bookmarks”/);
    assert.match(await page.locator('#inbox-count').textContent(), /items to review · 100 listed/);
    assert.equal(await page.locator('#inbox-list .bookmark-row').count(), 100);
    assert.equal(await page.locator('#inbox-list').getByText('Fine page', { exact: true }).count(), 0);
    const suggestion = page.locator('#inbox-list .bookmark-row', { hasText: 'Home review' });
    await suggestion.waitFor();
    const suggestionText = await suggestion.innerText();
    if (!suggestionText.includes('Move here')) throw new Error(suggestionText.slice(0, 500));
    await suggestion.getByRole('button', { name: 'Not now' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Skipped'));
    const skipped = await suggestion.innerText();
    assert.match(skipped, /Did not open/);
    assert.match(skipped, /no move button/);
    assert.equal(skipped.includes('Move here'), false);
    assert.equal(skipped.includes('Not now'), false);
    const beforeCount = await page.locator('#inbox-count').textContent();
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="inbox"]').click();
    const afterSkip = await page.locator('#inbox-list .bookmark-row', { hasText: 'Home review' }).innerText();
    assert.match(afterSkip, /no move button/);
    assert.equal(afterSkip.includes('Move here'), false);
    assert.match(await page.locator('#inbox-count').textContent(), /in “All bookmarks”/);
    assert.equal((await page.locator('#inbox-count').textContent()).replace(/\s+/g, ' '), beforeCount.replace(/\s+/g, ' '));
    await page.locator('#scope-select').selectOption('3');
    await page.waitForTimeout(500);
    const afterScope = await page.evaluate(() => ({
      value: document.querySelector('#scope-select')?.value,
      count: document.querySelector('#inbox-count')?.textContent,
      rows: [...document.querySelectorAll('#inbox-list .bookmark-title')].slice(0, 5).map(node => node.textContent),
    }));
    if (!(afterScope.count || '').includes('Loose')) throw new Error(JSON.stringify(afterScope));
    assert.equal(await page.locator('#inbox-list').getByText('Home review', { exact: true }).count(), 0);
    assert.equal(await page.locator('#inbox-list').getByText('Review 1', { exact: true }).count(), 1);
    assert.equal(await page.locator('#inbox-list').getByText('Home review', { exact: true }).count(), 0);
    await page.locator('#inbox-filter-new').uncheck();
    await page.locator('#inbox-filter-suggestions').uncheck();
    await page.locator('#inbox-filter-links').uncheck();
    await page.waitForTimeout(300);
    const cleared = await page.evaluate(() => ({
      count: document.querySelector('#inbox-count')?.textContent,
      list: document.querySelector('#inbox-list')?.textContent?.slice(0, 240),
      note: document.querySelector('#inbox-template-note')?.textContent,
    }));
    if (!(cleared.count || '').includes('0 to review')) throw new Error(JSON.stringify(cleared));
    if (!(cleared.list || '').includes('Nothing in the folder you are looking at')) throw new Error(JSON.stringify(cleared));
    await page.locator('#inbox-filter-links').check();
    await page.waitForTimeout(400);
    const restored = await page.evaluate(() => ({
      count: document.querySelector('#inbox-count')?.textContent,
      links: document.querySelector('#inbox-filter-links')?.checked,
      rows: document.querySelectorAll('#inbox-list .bookmark-row').length,
      note: document.querySelector('#inbox-template-note')?.textContent,
    }));
    if ((restored.rows || 0) < 1 || (restored.count || '').includes('0 to review')) throw new Error(JSON.stringify(restored));
    assert.equal(await page.locator('#inbox-list').getByText('Fine page', { exact: true }).count(), 0);
    await page.locator('#scope-select').selectOption('2');
    await page.waitForTimeout(600);
    const homeScope = await page.evaluate(() => ({
      value: document.querySelector('#scope-select')?.value,
      count: document.querySelector('#inbox-count')?.textContent,
      titles: [...document.querySelectorAll('#inbox-list .bookmark-title')].slice(0, 8).map(node => node.textContent),
    }));
    if (!(homeScope.count || '').includes('Home') || (homeScope.titles || []).includes('Review 1')) throw new Error(JSON.stringify(homeScope));

    assert.equal(await page.locator('#inbox-list').getByText('Review 1', { exact: true }).count(), 0);
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('「全部书签」里') && (document.querySelector('#inbox-count')?.textContent || '').includes('条待处理 · 已列出 100'));
    const pending = [];
    for (let i = 0; i < 500; i++) pending.push({ id: `p${i}`, action: 'move', bookmarkId: 'kept', title: 'Kept', url: 'https://inbox.example/item/1', fromId: '2', fromIndex: 0, fromPath: 'Home', toId: '4', toPath: 'Shelf', at: i + 1, undone: false, state: 'pending' });
    const applied = { id: 'done', action: 'remove', bookmarkId: 'kept2', title: 'Kept two', url: 'https://inbox.example/kept', fromId: '2', fromIndex: 1, fromPath: 'Home', at: 900, undone: false, state: 'applied' };
    await page.evaluate(({ pending, applied }) => { window.testData.history = [...pending, applied]; }, { pending, applied });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="activity"]').click();
    await page.waitForTimeout(400);
    const activity = await page.locator('#activity-list').innerText();
    if (!activity.includes('移动结果还要对一下')) throw new Error(activity.slice(0, 500));
    assert.match(activity, /移动结果还要对一下/);
    assert.match(activity, /先不撤销/);
    assert.equal(await page.locator('#activity-list').getByRole('button', { name: '撤销' }).count(), 0);
    assert.equal(await page.locator('#activity-list').getByRole('button', { name: '恢复' }).count(), 0);
    assert.match(activity, /还有 401 条更早的记录/);
    assert.match(activity, /500 条结果还没对完/);
    assert.match(activity, /最多留下 500 条/);
    assert.match(activity, /还没对完的不会出现撤销/);
    await page.evaluate(() => { window.testData.history = window.testData.history.map((item, index) => index < 499 ? { ...item, state: 'applied' } : item); });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: '撤销' }).first().waitFor();
    await page.locator('#activity-list').getByRole('button', { name: '撤销' }).first().click();
    const confirm = page.locator('#action-confirm');
    if (await confirm.count()) await confirm.getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => /无法撤销|没有撤销|不能撤销|没有进行任何修改/.test(document.querySelector('#toast')?.textContent || ''));
    const undoToast = await page.locator('#toast').textContent();
    assert.match(undoToast, /无法撤销：书签已经不在这一行写的位置/);
    assert.match(undoToast, /没有移动/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[0].children.some(item => item.id === 'kept')), true);
    await page.evaluate(() => { window.testData.history = [{ id: 'gone', action: 'remove', bookmarkId: 'missing', title: 'Gone', url: 'https://inbox.example/gone', fromId: '2', fromIndex: 0, fromPath: 'Home', at: 3, undone: false, state: 'applied' }, { id: 'back', action: 'remove', bookmarkId: 'kept2', title: 'Kept two', url: 'https://inbox.example/other', fromId: '9', fromIndex: 0, fromPath: 'Missing', at: 2, undone: false, state: 'applied' }, { unreadable: true }]; });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="activity"]').click();
    const mismatch = await page.locator('#activity-list').innerText();
    assert.match(mismatch, /一条记录读不全/);
    assert.match(mismatch, /这里不能撤销/);
    assert.match(mismatch, /书签没有改动/);
    await page.locator('#activity-list .bookmark-row', { hasText: 'Kept two' }).getByRole('button', { name: '恢复', exact: true }).click();
    await page.waitForFunction(() => /无法撤销：书签已经不在这一行写的位置/.test(document.querySelector('#toast')?.textContent || ''));
    assert.match(await page.locator('#toast').textContent(), /没有移动/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="activity"]').click();
    const englishLog = await page.locator('#activity-list').innerText();
    assert.match(englishLog, /One record could not be read/);
    assert.match(englishLog, /cannot be undone here/);
    assert.match(englishLog, /Bookmarks were not changed/);
    assert.match(englishLog, /You can restore this bookmark if that folder is still there/);
    await page.locator('#activity-list .bookmark-row', { hasText: 'Kept two' }).getByRole('button', { name: 'Restore', exact: true }).click();
    await page.waitForFunction(() => /Cannot undo: the bookmark is not where this row says/.test(document.querySelector('#toast')?.textContent || ''));
    assert.match(await page.locator('#toast').textContent(), /Nothing was moved/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('analysis failures stay distinct and a mixed batch names each skip', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Notes', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://notes.example/kept', parentId: '2', index: 0 },
        { id: 'kept-two', title: 'Kept again', url: 'https://notes.example/again', parentId: '2', index: 1 },
      ] },
      { id: '3', title: 'Inbox', parentId: '1', children: [
        { id: 'stay', title: 'Stay page', url: 'https://stay.example/stay', parentId: '3', index: 0 },
        { id: 'gone', title: 'Gone page', url: 'https://gone.example/gone', parentId: '3', index: 1 },
        { id: 'same', title: 'Same page', url: 'https://same.example/same', parentId: '3', index: 2 },
      ] },
      { id: '4', title: 'Shelf', parentId: '1', children: [
        { id: 'one', title: 'Batch one', url: 'https://batch.example/one', parentId: '4', index: 0 },
        { id: 'two', title: 'Batch two', url: 'https://batch.example/two', parentId: '4', index: 1 },
      ] },
      { id: '5', title: 'Later', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    const dialogs = [];
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });

    await page.evaluate(() => {
      window.testData.metadata = {
        stay: { suggestedFolderId: '2' },
        gone: { suggestedFolderId: '5' },
        same: { suggestedFolderId: '2' },
      };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    await page.waitForTimeout(400);
    const listed = await page.locator('#organize-list').innerText();
    if (!listed.includes('Stay page')) throw new Error(listed.slice(0, 800) + ' dialogs=' + dialogs.join(' | '));
    const stay = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Stay page' });
    const gone = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Gone page' });
    const same = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Same page' });
    await stay.waitFor();
    await stay.locator('input[type="checkbox"]').check();
    await gone.locator('input[type="checkbox"]').check();
    await same.locator('input[type="checkbox"]').check();
    await stay.locator('button', { hasText: 'Change folder' }).click();
    await stay.locator('select').selectOption({ label: 'Bookmarks bar / Notes' });
    await gone.locator('button', { hasText: 'Change folder' }).click();
    await gone.locator('select').selectOption({ label: 'Bookmarks bar / Later' });
    await same.locator('button', { hasText: 'Change folder' }).click();
    await same.locator('select').selectOption({ label: 'Bookmarks bar / Notes' });
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children = bar.children.filter(item => item.id !== '5');
      const notes = bar.children.find(item => item.id === '2');
      notes.title = 'Notes renamed';
    });
    await page.locator('#apply-suggestions').click();
    const confirm = await page.locator('#action-confirm').innerText();
    assert.match(confirm, /Same page/);
    assert.match(confirm, /Notes renamed/);
    assert.equal(confirm.includes('Gone page'), false);
    await page.clickConfirm(true);
    await page.waitForFunction(() => /Moved \d+/.test(document.querySelector('#organize-result')?.textContent || ''));
    const result = await page.locator('#organize-result').innerText();
    assert.match(result, /Skipped 1/);
    assert.match(result, /Gone page: That folder is no longer here/);
    assert.equal(result.includes('renamed or is no longer here'), false);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === '2').children.some(item => item.id === 'same')), true);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /You can undo this/);
    await page.locator('#activity-list').getByRole('button', { name: 'Undo' }).first().click();
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === '3').children.some(item => item.id === 'same'));
    assert.match(await page.locator('#toast').innerText(), /Undone/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#scope-select').selectOption('4');
    const scopeLabel = await page.evaluate(() => {
      const select = document.querySelector('#scope-select');
      return [...select.options].map(option => option.value + ':' + option.textContent).join(' | ');
    });
    if (!scopeLabel.includes('Shelf')) throw new Error(scopeLabel);
    const shelfId = await page.evaluate(() => [...document.querySelector('#scope-select').options].find(option => option.textContent.includes('Shelf')).value);
    await page.locator('#scope-select').selectOption(shelfId);
    let calls = 0;
    await page.evaluate(() => {
      window.fetch = async (url, options) => {
        window.testRequests.push({ url, body: options?.body });
        if (!String(url).includes('/chat/completions')) throw new Error('unexpected');
        const input = JSON.parse(JSON.parse(options.body).messages[1].content);
        window.analysisCalls = (window.analysisCalls || 0) + 1;
        if (window.analysisCalls === 1) {
          return new Response('{}', { status: 408, headers: { 'content-type': 'application/json' } });
        }
        if (window.analysisCalls === 2) {
          await new Promise((resolveHold, rejectHold) => {
            const timer = setTimeout(() => rejectHold(new Error('held too long')), 20000);
            window.releaseAnalysis = () => { clearTimeout(timer); resolveHold(); };
          });
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(input.bookmarks.map(item => ({ id: item.id, summary: 'Synthetic result', tags: [], suggestedFolderId: null }))) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
    });
    await page.locator('#start-analysis').click();
    await page.locator('#action-confirm').waitFor({ timeout: 10000 });
    await page.locator('#action-confirm').getByRole('button', { name: 'Continue' }).click({ timeout: 10000 });
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('took too long'), null, { timeout: 45000 });
    const timedOut = await page.locator('#analysis-failures').innerText();
    assert.match(timedOut, /took too long/);
    assert.match(timedOut, /Retry failures/);
    assert.match(timedOut, /This batch was not saved/);
    assert.equal(timedOut.includes('You stopped this batch'), false);
    assert.equal(timedOut.includes('could not be reached'), false);
    await page.locator('#retry-analysis').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#action-confirm h2')?.textContent || '').includes('Start this analysis'));
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('Batch 1 is running'));
    const running = await page.locator('#analysis-failures').innerText();
    assert.match(running, /Pause stops this batch/);
    assert.equal(running.includes('when this page closed'), false);
    await page.locator('#pause-analysis').click();
    await page.evaluate(() => window.releaseAnalysis?.());
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('You stopped this batch'));
    const stopped = await page.locator('#analysis-failures').innerText();
    assert.match(stopped, /Use “Resume”/);
    assert.equal(stopped.includes('Retry failures'), false);
    await page.locator('#resume-analysis').click();
    await page.waitForFunction(() => (document.querySelector('#action-confirm h2')?.textContent || '').includes('Start this analysis'));
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('Done 1'));
    assert.equal(await page.evaluate(() => window.analysisCalls), 3);
    await page.evaluate(() => {
      window.testData.analysisJob = {
        ...window.testData.analysisJob,
        pending: [],
        processing: [0],
        complete: [],
        failed: [],
        current: 0,
      };
    });
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('when this page closed'));
    const closed = await page.locator('#analysis-failures').innerText();
    assert.match(closed, /Resume marks it interrupted/);
    assert.equal(closed.includes('You stopped this batch'), false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    const zh = await page.locator('#analysis-failures').innerText();
    assert.match(zh, /上次关掉时还在分析/);
    assert.match(zh, /继续任务/);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('review inbox follows the folder you are looking at, and activity names what can be undone', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const loose = [];
    for (let i = 1; i <= 101; i++) loose.push({ id: `n${i}`, title: `Review ${i}`, url: `https://inbox.example/item/${i}`, parentId: '3', index: i - 1 });
    loose.push({ id: 'fine', title: 'Fine page', url: 'https://inbox.example/fine', parentId: '3', index: 101 });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: '2', title: 'Home', parentId: '1', children: [
        { id: 'kept', title: 'Kept', url: 'https://inbox.example/item/1', parentId: '2', index: 0 },
        { id: 'kept2', title: 'Kept two', url: 'https://inbox.example/kept', parentId: '2', index: 1 },
        { id: 'home-review', title: 'Home review', url: 'https://home.example/only', parentId: '2', index: 2 },
      ] },
      { id: '3', title: 'Loose', parentId: '1', children: loose },
      { id: '4', title: 'Shelf', parentId: '1', children: [
        { id: 's1', title: 'Shelf one', url: 'https://home.example/shelf-one', parentId: '4', index: 0 },
        { id: 's2', title: 'Shelf two', url: 'https://home.example/shelf-two', parentId: '4', index: 1 },
      ] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, structuredClone(tree));
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    const checks = { 'home-review': { status: 'not-found', httpStatus: 404, checkedAt: 1 } };
    for (let i = 1; i <= 101; i++) checks[`n${i}`] = { status: 'not-found', httpStatus: 404, checkedAt: 1 };
    checks.fine = { status: 'online', httpStatus: 200, checkedAt: 1 };
    await page.evaluate(stored => { window.testData.checks = stored; }, checks);
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Review 1', { exact: true }).waitFor();
    assert.match(await page.locator('#inbox-count').textContent(), /in “All bookmarks”/);
    assert.match(await page.locator('#inbox-count').textContent(), /items to review · 100 listed/);
    assert.equal(await page.locator('#inbox-list .bookmark-row').count(), 100);
    assert.equal(await page.locator('#inbox-list').getByText('Fine page', { exact: true }).count(), 0);
    const suggestion = page.locator('#inbox-list .bookmark-row', { hasText: 'Home review' });
    await suggestion.waitFor();
    const suggestionText = await suggestion.innerText();
    if (!suggestionText.includes('Move here')) throw new Error(suggestionText.slice(0, 500));
    await suggestion.getByRole('button', { name: 'Not now' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Skipped'));
    const skipped = await suggestion.innerText();
    assert.match(skipped, /Did not open/);
    assert.match(skipped, /no move button/);
    assert.equal(skipped.includes('Move here'), false);
    assert.equal(skipped.includes('Not now'), false);
    const beforeCount = await page.locator('#inbox-count').textContent();
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="inbox"]').click();
    const afterSkip = await page.locator('#inbox-list .bookmark-row', { hasText: 'Home review' }).innerText();
    assert.match(afterSkip, /no move button/);
    assert.equal(afterSkip.includes('Move here'), false);
    assert.match(await page.locator('#inbox-count').textContent(), /in “All bookmarks”/);
    assert.equal((await page.locator('#inbox-count').textContent()).replace(/\s+/g, ' '), beforeCount.replace(/\s+/g, ' '));
    await page.locator('#scope-select').selectOption('3');
    await page.waitForTimeout(500);
    const afterScope = await page.evaluate(() => ({
      value: document.querySelector('#scope-select')?.value,
      count: document.querySelector('#inbox-count')?.textContent,
      rows: [...document.querySelectorAll('#inbox-list .bookmark-title')].slice(0, 5).map(node => node.textContent),
    }));
    if (!(afterScope.count || '').includes('Loose')) throw new Error(JSON.stringify(afterScope));
    assert.equal(await page.locator('#inbox-list').getByText('Home review', { exact: true }).count(), 0);
    assert.equal(await page.locator('#inbox-list').getByText('Review 1', { exact: true }).count(), 1);
    assert.equal(await page.locator('#inbox-list').getByText('Home review', { exact: true }).count(), 0);
    await page.locator('#inbox-filter-new').uncheck();
    await page.locator('#inbox-filter-suggestions').uncheck();
    await page.locator('#inbox-filter-links').uncheck();
    await page.waitForTimeout(300);
    const cleared = await page.evaluate(() => ({
      count: document.querySelector('#inbox-count')?.textContent,
      list: document.querySelector('#inbox-list')?.textContent?.slice(0, 240),
      note: document.querySelector('#inbox-template-note')?.textContent,
    }));
    if (!(cleared.count || '').includes('0 to review')) throw new Error(JSON.stringify(cleared));
    if (!(cleared.list || '').includes('Nothing in the folder you are looking at')) throw new Error(JSON.stringify(cleared));
    await page.locator('#inbox-filter-links').check();
    await page.waitForTimeout(400);
    const restored = await page.evaluate(() => ({
      count: document.querySelector('#inbox-count')?.textContent,
      links: document.querySelector('#inbox-filter-links')?.checked,
      rows: document.querySelectorAll('#inbox-list .bookmark-row').length,
      note: document.querySelector('#inbox-template-note')?.textContent,
    }));
    if ((restored.rows || 0) < 1 || (restored.count || '').includes('0 to review')) throw new Error(JSON.stringify(restored));
    assert.equal(await page.locator('#inbox-list').getByText('Fine page', { exact: true }).count(), 0);
    await page.locator('#scope-select').selectOption('2');
    await page.waitForTimeout(600);
    const homeScope = await page.evaluate(() => ({
      value: document.querySelector('#scope-select')?.value,
      count: document.querySelector('#inbox-count')?.textContent,
      titles: [...document.querySelectorAll('#inbox-list .bookmark-title')].slice(0, 8).map(node => node.textContent),
    }));
    if (!(homeScope.count || '').includes('Home') || (homeScope.titles || []).includes('Review 1')) throw new Error(JSON.stringify(homeScope));

    assert.equal(await page.locator('#inbox-list').getByText('Review 1', { exact: true }).count(), 0);
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('「全部书签」里') && (document.querySelector('#inbox-count')?.textContent || '').includes('条待处理 · 已列出 100'));
    const pending = [];
    for (let i = 0; i < 500; i++) pending.push({ id: `p${i}`, action: 'move', bookmarkId: 'kept', title: 'Kept', url: 'https://inbox.example/item/1', fromId: '2', fromIndex: 0, fromPath: 'Home', toId: '4', toPath: 'Shelf', at: i + 1, undone: false, state: 'pending' });
    const applied = { id: 'done', action: 'remove', bookmarkId: 'kept2', title: 'Kept two', url: 'https://inbox.example/kept', fromId: '2', fromIndex: 1, fromPath: 'Home', at: 900, undone: false, state: 'applied' };
    await page.evaluate(({ pending, applied }) => { window.testData.history = [...pending, applied]; }, { pending, applied });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="activity"]').click();
    await page.waitForTimeout(400);
    const activity = await page.locator('#activity-list').innerText();
    if (!activity.includes('移动结果还要对一下')) throw new Error(activity.slice(0, 500));
    assert.match(activity, /移动结果还要对一下/);
    assert.match(activity, /先不撤销/);
    assert.equal(await page.locator('#activity-list').getByRole('button', { name: '撤销' }).count(), 0);
    assert.equal(await page.locator('#activity-list').getByRole('button', { name: '恢复' }).count(), 0);
    assert.match(activity, /还有 401 条更早的记录/);
    assert.match(activity, /500 条结果还没对完/);
    assert.match(activity, /最多留下 500 条/);
    assert.match(activity, /还没对完的不会出现撤销/);
    await page.evaluate(() => { window.testData.history = window.testData.history.map((item, index) => index < 499 ? { ...item, state: 'applied' } : item); });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: '撤销' }).first().waitFor();
    await page.locator('#activity-list').getByRole('button', { name: '撤销' }).first().click();
    const confirm = page.locator('#action-confirm');
    if (await confirm.count()) await confirm.getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => /无法撤销|没有撤销|不能撤销|没有进行任何修改/.test(document.querySelector('#toast')?.textContent || ''));
    const undoToast = await page.locator('#toast').textContent();
    assert.match(undoToast, /无法撤销：书签已经不在这一行写的位置/);
    assert.match(undoToast, /没有移动/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[0].children.some(item => item.id === 'kept')), true);
    await page.evaluate(() => { window.testData.history = [{ id: 'gone', action: 'remove', bookmarkId: 'missing', title: 'Gone', url: 'https://inbox.example/gone', fromId: '2', fromIndex: 0, fromPath: 'Home', at: 3, undone: false, state: 'applied' }, { id: 'back', action: 'remove', bookmarkId: 'kept2', title: 'Kept two', url: 'https://inbox.example/other', fromId: '9', fromIndex: 0, fromPath: 'Missing', at: 2, undone: false, state: 'applied' }, { unreadable: true }]; });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="activity"]').click();
    const mismatch = await page.locator('#activity-list').innerText();
    assert.match(mismatch, /一条记录读不全/);
    assert.match(mismatch, /这里不能撤销/);
    assert.match(mismatch, /书签没有改动/);
    await page.locator('#activity-list .bookmark-row', { hasText: 'Kept two' }).getByRole('button', { name: '恢复', exact: true }).click();
    await page.waitForFunction(() => /无法撤销：书签已经不在这一行写的位置/.test(document.querySelector('#toast')?.textContent || ''));
    assert.match(await page.locator('#toast').textContent(), /没有移动/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="activity"]').click();
    const englishLog = await page.locator('#activity-list').innerText();
    assert.match(englishLog, /One record could not be read/);
    assert.match(englishLog, /cannot be undone here/);
    assert.match(englishLog, /Bookmarks were not changed/);
    assert.match(englishLog, /You can restore this bookmark if that folder is still there/);
    await page.locator('#activity-list .bookmark-row', { hasText: 'Kept two' }).getByRole('button', { name: 'Restore', exact: true }).click();
    await page.waitForFunction(() => /Cannot undo: the bookmark is not where this row says/.test(document.querySelector('#toast')?.textContent || ''));
    assert.match(await page.locator('#toast').textContent(), /Nothing was moved/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('move and empty-folder paths name the folder and refuse a stale choice', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'书签栏', parentId:'0', children:[
      { id:'src', title:'出发', parentId:'1', children:[
        { id:'one', title:'一条笔记', url:'https://notes.example/one', parentId:'src', index:0 },
        { id:'two', title:'两条笔记', url:'https://notes.example/two', parentId:'src', index:1 }
      ]},
      { id:'dst', title:'到达', parentId:'1', children:[
        { id:'keep', title:'留在到达', url:'https://notes.example/keep', parentId:'dst', index:0 }
      ]},
      { id:'nest', title:'外层', parentId:'1', children:[
        { id:'mid', title:'中层', parentId:'nest', children:[
          { id:'deep', title:'内层', parentId:'mid', children:[]}
        ]}
      ]},
      { id:'shell', title:'空壳', parentId:'1', children:[
        { id:'inner', title:'空内', parentId:'shell', children:[]}
      ]}
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state:'visible' });
    await page.locator('#scope-select').selectOption('deep');
    await page.waitForFunction(() => (document.querySelector('#search-scope-hint')?.textContent || '').includes('书签栏 / 外层 / 中层 / 内层'));
    await page.evaluate(async () => {
      await window.chrome.bookmarks.create({ parentId:'deep', title:'新建柜' });
      window.emitBookmark('created');
    });
    await page.locator('#refresh-button').click();
    const createdPath = await page.evaluate(() => {
      const folder = window.testTree[0].children[0].children.find(item => item.id === 'nest').children[0].children[0].children.find(item => item.title === '新建柜');
      return folder ? '书签栏 / 外层 / 中层 / 内层 / 新建柜' : '';
    });
    await page.waitForFunction(path => [...document.querySelectorAll('#scope-select option')].some(option => option.textContent === path), createdPath);
    await page.locator('#scope-select').selectOption({ label: createdPath });
    await page.waitForFunction(() => (document.querySelector('#search-scope-hint')?.textContent || '').includes('书签栏 / 外层 / 中层 / 内层 / 新建柜'));

    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('一条笔记');
    await page.waitForFunction(() => document.querySelector('#library-list .move-select'));
    const sameFolder = await page.locator('#library-list .move-select option').allTextContents();
    assert.equal(sameFolder.some(item => item.includes('出发')), false);
    await page.evaluate(() => {
      const select = document.querySelector('#library-list .move-select');
      const option = document.createElement('option');
      option.value = 'src';
      option.textContent = '书签栏 / 出发';
      select.append(option);
      select.value = 'src';
      select.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已经在这个目录里'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'src').children.some(item => item.id === 'one')), true);

    await page.evaluate(() => {
      window.testTree[0].children[0].children.find(item => item.id === 'dst').title = '到达改名';
    });
    await page.locator('#library-list .move-select').selectOption('dst');
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('改了名'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'src').children.some(item => item.id === 'one')), true);

    await page.locator('#refresh-button').click();
    await page.locator('#search-input').fill('一条笔记');
    await page.waitForFunction(() => [...document.querySelectorAll('#library-list .move-select option')].some(option => option.textContent.includes('到达改名')));
    await page.locator('#library-list .move-select').selectOption('dst');
    await page.getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('书签已移动'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'dst').children.some(item => item.id === 'one')), true);

    await page.locator('[data-view="organize"]').click();
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => (document.querySelector('#organize-list')?.innerText || '').includes('两条笔记'));
    await page.locator('#organize-list input[type="checkbox"]').first().check();
    await page.locator('#apply-suggestions').click();
    await page.getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已移动 1 条'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'dst').children.some(item => item.id === 'two')), true);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /从 书签栏 \/ 出发 到 书签栏 \/ 到达改名/);

    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#empty-folder-list')?.innerText || '').includes('空壳'));
    const shell = page.locator('#empty-folder-list .bookmark-row').filter({ has: page.locator('.bookmark-path', { hasText: '书签栏 / 空壳 / 空内' }) });
    await shell.getByRole('button', { name:'删除空目录' }).click();
    await page.getByRole('button', { name:'暂时不用' }).click();
    assert.equal(await page.evaluate(() => Boolean(window.testTree[0].children[0].children.find(item => item.id === 'shell'))), true);
    await page.evaluate(() => {
      const folder = window.testTree[0].children[0].children.find(item => item.id === 'shell');
      folder.title = '空壳改名';
      window.emitBookmark('changed');
    });
    await shell.getByRole('button', { name:'删除空目录' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('改了名'), null, { timeout: 8000 }).catch(async error => {
      throw new Error('TOAST[' + (await page.locator('#toast').innerText()) + '] HIDDEN[' + await page.locator('#toast').isHidden() + ']');
    });
    assert.equal(await page.evaluate(() => Boolean(window.testTree[0].children[0].children.find(item => item.id === 'shell'))), true);

    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#empty-folder-list')?.innerText || '').includes('空壳改名'));
    const renamed = page.locator('#empty-folder-list .bookmark-row').filter({ has: page.locator('.bookmark-title', { hasText: '空壳改名' }) });
    await renamed.getByRole('button', { name:'删除空目录' }).click();
    await page.waitForFunction(() => document.querySelector('#action-confirm'));
    const confirmText = await page.locator('#action-confirm').innerText();
    assert.match(confirmText, /空壳改名/);
    assert.match(confirmText, /书签栏 \/ 空壳改名/);
    await page.getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.some(item => item.id === 'shell')), false);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /删除了空目录「空壳改名」/);
    await page.locator('#activity-list .bookmark-row').filter({ hasText: '空壳改名' }).getByRole('button', { name:'放回目录' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('空目录已放回'), null, { timeout: 8000 }).catch(async error => {
      throw new Error('RESTORE[' + (await page.locator('#toast').innerText()) + ']');
    });
    const restored = await page.evaluate(() => {
      const folder = window.testTree[0].children[0].children.find(item => item.title === '空壳改名' && !item.url);
      return folder ? folder.children.map(item => item.title) : null;
    });
    assert.deepEqual(restored, ['空内']);

    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="library"]').click();
    await page.locator('#scope-select').selectOption('deep');
    await page.waitForFunction(() => (document.querySelector('#search-scope-hint')?.textContent || '').includes('书签栏 / 外层 / 中层 / 内层'));
    await page.locator('#search-input').fill('一条笔记');
    await page.waitForFunction(() => document.querySelector('#library-list .move-select'));
    await page.evaluate(() => {
      const select = document.querySelector('#library-list .move-select');
      const option = document.createElement('option');
      option.value = 'dst';
      option.textContent = '书签栏 / 到达改名';
      select.append(option);
      select.value = 'dst';
      select.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('already in that folder'));
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /Removed the empty folder/);
    assert.match(await page.locator('#activity-list').innerText(), /Already undone/);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a failed link removal redraws duplicate groups and a duplicate removal drops that result', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'书签栏', parentId:'0', children:[
      { id:'shelf', title:'甲层', parentId:'1', children:[
        { id:'keep', title:'Stay page', url:'https://pair.example/item#one', parentId:'shelf', index:0 },
        { id:'gone', title:'Gone page', url:'https://pair.example/item#two', parentId:'shelf', index:1 },
        { id:'open', title:'Open page', url:'https://pair.example/open', parentId:'shelf', index:2 },
        { id:'twin', title:'Open twin', url:'https://pair.example/open?utm_source=mail', parentId:'shelf', index:3 }
      ]},
      { id:'locked', title:'乙层', parentId:'1', children:[
        { id:'held', title:'Held page', url:'https://pair.example/held', parentId:'locked', index:0 },
        { id:'held2', title:'Held twin', url:'https://pair.example/held#rest', parentId:'locked', index:1 }
      ]}
    ]}] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        window.testRequests.push({ url: href });
        if (href.includes('pair.example/item')) return new Response('', { status: 404 });
        if (href.includes('pair.example/open')) return new Response('', { status: 200 });
        if (href.includes('pair.example/held')) return new Response('', { status: 404 });
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        return new Response('', { status: 404 });
      };
      window.testData.metadata = {
        gone: { note: 'gone note', tags: ['maple'], summary: 'gone brief' },
        keep: { note: 'stay note' },
        twin: { tags: ['pine'] }
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const before = await page.locator('#duplicates-list').innerText();
    assert.match(before, /显示 3 \/ 3 组/);
    assert.match(before, /完全重复 · 2/);
    assert.match(before, /可能重复 · 2/);
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    const dialog = page.locator('#health-confirm');
    await dialog.waitFor();
    await dialog.getByRole('button', { name:'继续检查' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('检查结束'));
    assert.match(await page.locator('#check-progress').innerText(), /这次检查没有删除书签/);
    assert.match(await page.locator('#health-list').innerText(), /已列出 6 \/ 这个筛选 6 条/);
    await page.getByRole('button', { name:'打不开' }).click();
    const gone = page.locator('#health-list .bookmark-row', { hasText: 'Gone page' });
    await gone.getByRole('button', { name:'删除书签' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'暂时不用' }).click();
    assert.match(await page.locator('#health-list').innerText(), /Gone page/);
    await gone.getByRole('button', { name:'删除书签' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('这一条已删除'));
    assert.match(await page.locator('#check-progress').innerText(), /是你确认后删的/);
    assert.doesNotMatch(await page.locator('#health-list').innerText(), /Gone page/);
    assert.match(await page.locator('#health-list').innerText(), /Held page/);
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const after = await page.locator('#duplicates-list').innerText();
    assert.match(after, /显示 2 \/ 2 组/);
    assert.match(after, /可能重复 · 2/);
    assert.equal((after.match(/完全重复 · 2/g) || []).length, 1);
    assert.doesNotMatch(after, /Gone page/);
    assert.doesNotMatch(after, /Stay page/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="health"]').click();
    assert.match(await page.locator('#check-progress').innerText(), /This one is removed/);
    assert.match(await page.locator('#check-progress').innerText(), /You confirmed the removal/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="activity"]').click();
    await page.locator('.bookmark-row.just-confirmed').getByRole('button', { name:'恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已恢复'));
    const carried = await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children.find(item => item.id === 'shelf');
      const back = shelf.children.find(item => item.title === 'Gone page');
      const note = back ? window.testData.metadata[back.id] : null;
      return { back: Boolean(back), note: note?.note || '', tags: note?.tags || [], summary: note?.summary || '' };
    });
    assert.equal(carried.back, true);
    assert.equal(carried.note, 'gone note');
    assert.deepEqual(carried.tags, ['maple']);
    assert.equal(carried.summary, 'gone brief');
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    assert.match(await page.locator('#duplicates-list').innerText(), /显示 3 \/ 3 组/);
    const possible = page.locator('.duplicate-group').filter({ hasText: '可能重复' }).filter({ hasText: 'Open page' });
    await possible.getByRole('button', { name: '删掉其余 1 条' }).click();
    const confirm = await page.locator('#action-confirm').innerText();
    assert.match(confirm, /Open twin/);
    assert.match(confirm, /有标签：pine/);
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('已删掉 1 条重复'));
    assert.match(await page.locator('#check-progress').innerText(), /这次检查没有删除书签/);
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name:'全部结果' }).click();
    const health = await page.locator('#health-list').innerText();
    assert.match(health, /Open page/);
    assert.doesNotMatch(health, /Open twin/);
    assert.match(health, /已列出 5 \/ 这个筛选 5 条/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('locked');
    await page.locator('#rule-protect').check();
    await page.locator('#save-protection').click();
    await page.locator('[data-view="duplicates"]').click();
    const locked = page.locator('.duplicate-group').filter({ hasText: 'Held page' });
    assert.match(await locked.innerText(), /这一组只剩不能移动或删除的书签/);
    assert.equal(await locked.getByRole('button', { name: /不能删除/ }).isDisabled(), true);
    assert.equal(await page.locator('#action-confirm').count(), 0);
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name:'打不开' }).click();
    const held = page.locator('#health-list .bookmark-row', { hasText: 'Held page' });
    await held.getByRole('button', { name:'删除书签' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('不能移动或删除'));
    assert.match(await page.locator('#health-list').innerText(), /Held twin/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.match(await page.locator('#check-progress').innerText(), /cannot be moved or removed/);
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    assert.match(await page.locator('#duplicates-list').innerText(), /Showing 2 of 2 groups/);
    assert.match(await page.locator('#duplicates-list').innerText(), /Cannot be moved or removed|cannot be moved or removed/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a batch move keeps the leftover selection, follows link results, and undoes together', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'书签栏', parentId:'0', children:[
      { id:'src', title:'来源', parentId:'1', children:[
        { id:'move-a', title:'Move alpha', url:'https://pair.example/alpha', parentId:'src', index:0 },
        { id:'stay', title:'Stay gamma', url:'https://other.example/gamma', parentId:'src', index:1 },
      ]},
      { id:'dst', title:'到达', parentId:'1', children:[
        { id:'home', title:'Home alpha', url:'https://pair.example/alpha', parentId:'dst', index:0 },
        { id:'home2', title:'Home beta', url:'https://pair.example/beta', parentId:'dst', index:1 },
        { id:'home3', title:'Home gamma', url:'https://pair.example/gamma', parentId:'dst', index:2 },
        { id:'other1', title:'Other one', url:'https://other.example/one', parentId:'dst', index:3 },
        { id:'other2', title:'Other two', url:'https://other.example/two', parentId:'dst', index:4 },
      ]},
      { id:'hold', title:'暂留', parentId:'1', children:[{ id:'held', title:'Held note', url:'https://held.example/one', parentId:'hold', index:0 }] },
      { id:'shell', title:'空壳', parentId:'1', children:[
        { id:'inner', title:'空内', parentId:'shell', children:[] },
      ]},
    ]}] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.testData.checks = { 'move-a': { kind:'not-found', status:'not-found', checkedAt: 1 } };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list .bookmark-row').first().waitFor();
    const listed = await page.locator('#organize-list').innerText();
    assert.match(listed, /Move alpha/);
    const alpha = page.locator('#organize-list .bookmark-row', { hasText: 'Move alpha' });
    const beta = page.locator('#organize-list .bookmark-row', { hasText: 'Move beta' });
    await alpha.locator('input[type="checkbox"]').check();
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection')?.textContent || '').startsWith('已选 1'));
    await page.locator('#apply-suggestions').click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('已移动 1 条'));
    const stay = page.locator('#organize-list .bookmark-row', { hasText: 'Stay gamma' });
    await stay.locator('input[type="checkbox"]').check();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('还有 1 条没移动，选择还留着'));
    const result = await page.locator('#organize-result').innerText();
    assert.match(result, /还有 1 条没移动，选择还留着/);
    assert.match(await page.locator('#suggestion-selection').textContent(), /^已选 1/);
    assert.match(result, /链接结果还算在它身上/);
    assert.match(await page.locator('#suggestion-selection').textContent(), /^已选 [12]/);
    assert.match(result, /链接结果还算在它身上/);
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const duplicates = await page.locator('#duplicates-list').innerText();
    assert.match(duplicates, /Move alpha/);
    assert.match(duplicates, /到达/);
    await page.locator('[data-view="health"]').click();
    const health = await page.locator('#health-list').innerText();
    assert.match(health, /Move alpha/);
    assert.match(health, /结果还算在这一条上/);
    await page.locator('[data-view="organize"]').click();
    await page.getByRole('button', { name:'撤销这一批' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === 'src').children.some(item => item.id === 'move-a'));
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /已经撤销/);
    await page.locator('[data-view="organize"]').click();
    const rows = await page.locator('#empty-folder-list .bookmark-path').allTextContents();
    const shell = page.locator('#empty-folder-list .bookmark-row').filter({ has: page.locator('.bookmark-path', { hasText: /^书签栏 \/ 空壳$/ }) });
    if (await shell.count() !== 1) throw new Error('PATHS[' + rows.join(' | ') + ']');
    await shell.getByRole('button', { name:'删除空目录' }).click();
    const deleteBody = await page.locator('#action-confirm').innerText();
    assert.match(deleteBody, /里面的空目录会一起删掉/);
    assert.match(deleteBody, /书签栏 \/ 空壳/);
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForTimeout(600);
    const toast = await page.locator('#toast').innerText();
    const leftTree = await page.evaluate(() => JSON.stringify(window.testTree[0].children[0].children.map(item => ({id:item.id, kids:(item.children||[]).map(child => child.id)}))));
    if (!toast.includes('里面 1 个一起删了')) throw new Error('TOAST[' + toast + '] TREE[' + leftTree + ']');
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.some(item => item.id === 'shell' || item.id === 'inner')), false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /Removed the empty folder/);
    assert.match(await page.locator('#activity-list').innerText(), /Removed the empty folder/);
    await page.locator('#activity-list .bookmark-row').filter({ hasText:'空壳' }).getByRole('button', { name:'Put folder back' }).click();
    await page.waitForTimeout(800);
    const restored = await page.evaluate(() => window.testTree[0].children[0].children.map(item => item.title + ':' + (item.children||[]).map(child => child.title).join(',')));
    const restoreToast = await page.locator('#toast').innerText();
    if (!restored.some(item => item.startsWith('空壳:空内'))) throw new Error('RESTORE[' + restored.join(' | ') + '] TOAST[' + restoreToast + ']');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && document.documentElement.dataset.languageSave !== '1');
    await page.locator('[data-view="organize"]').click();
    const undone = await page.locator('#organize-result').innerText();
    if (undone.includes('还有 1 条没移动')) throw new Error('UNDO STILL[' + undone.slice(0, 240) + ']');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dataset.languageSave !== '1');
    const english = await page.locator('#organize-result').innerText();
    if (!english.includes('Moved 1') || english.includes('were not moved')) throw new Error('EN[' + english.slice(0, 300) + ']');
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a protected skip keeps its link result and undo restores the moved one', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'书签栏', parentId:'0', children:[
      { id:'src', title:'来源', parentId:'1', children:[
        { id:'move-a', title:'Move alpha', url:'https://pair.example/alpha', parentId:'src', index:0 },
        { id:'held', title:'Held beta', url:'https://pair.example/beta', parentId:'src', index:1 },
      ]},
      { id:'dst', title:'到达', parentId:'1', children:[
        { id:'home', title:'Home alpha', url:'https://pair.example/home', parentId:'dst', index:0 },
        { id:'home2', title:'Home beta', url:'https://pair.example/home-b', parentId:'dst', index:1 },
        { id:'home3', title:'Home gamma', url:'https://pair.example/home-c', parentId:'dst', index:2 },
      ]},
      { id:'quiet', title:'安静', parentId:'1', children:[] },
    ]}] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.testData.checks = {
        'move-a': { kind:'not-found', status:'not-found', checkedAt: 1 },
        held: { kind:'redirect', status:'redirect', checkedAt: 2 },
      };
      window.testData.metadata = {
        'move-a': { suggestedFolderId: 'dst' },
        held: { suggestedFolderId: 'quiet' },
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('quiet');
    await page.locator('#rule-protect').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (window.testData.protectionRules || {}).quiet && window.testData.protectionRules.quiet.protect === true);
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list .bookmark-row', { hasText: 'Move alpha' }).waitFor();
    const before = await page.locator('#organize-list').innerText();
    assert.match(before, /Move alpha/);
    assert.match(before, /打不开/);
    assert.match(before, /Held beta/);
    assert.match(before, /发生了跳转/);
    await page.locator('#select-shown-suggestions').click();
    await page.locator('#apply-suggestions').click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('已移动 1 条'));
    const result = await page.locator('#organize-result').innerText();
    assert.match(result, /跳过 1 条/);
    assert.match(result, /Held beta/);
    assert.match(result, /不能移动或删除/);
    assert.match(result, /链接结果还算在它身上/);
    assert.match(result, /已保存的链接结果没有变/);
    assert.match(result, /还有 1 条没移动，选择还留着/);
    assert.match(await page.locator('#suggestion-selection').textContent(), /^已选 1/);
    const heldRow = await page.locator('#organize-list .bookmark-row', { hasText: 'Held beta' }).innerText();
    assert.match(heldRow, /发生了跳转/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'src').children.some(item => item.id === 'held')), true);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'dst').children.some(item => item.id === 'move-a')), true);
    const stored = await page.evaluate(() => ({ ...window.testData.checks }));
    assert.equal(stored['move-a'].kind, 'not-found');
    assert.equal(stored.held.kind, 'redirect');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dataset.languageSave !== '1');
    const english = await page.locator('#organize-result').innerText();
    assert.match(english, /Moved 1/);
    assert.match(english, /Skipped 1/);
    assert.match(english, /still belongs to this bookmark/);
    assert.match(english, /same saved link result/);
    assert.match(english, /stay selected/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && document.documentElement.dataset.languageSave !== '1');
    await page.getByRole('button', { name:'撤销这一批' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('已经放回'));
    const undone = await page.locator('#organize-result').innerText();
    assert.match(undone, /移动前的那一份/);
    assert.doesNotMatch(undone, /还算在它身上/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'src').children.map(item => item.id).sort().join(',')), 'held,move-a');
    const after = await page.evaluate(() => ({ move: window.testData.checks['move-a'].kind, held: window.testData.checks.held.kind }));
    assert.deepEqual(after, { move: 'not-found', held: 'redirect' });
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dataset.languageSave !== '1');
    assert.match(await page.locator('#organize-result').innerText(), /before the move/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('library search names a note and search by meaning leaves that note out of the index', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'kept', title: 'Kept page', url: 'https://notes.example/kept', parentId: '1', index: 0 },
      { id: 'shelf', title: 'Maple shelf', parentId: '1', children: [] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    const kept = page.locator('#library-list .bookmark-row', { hasText: 'Kept page' });
    await kept.getByRole('button', { name: 'Add note', exact: true }).click();
    await page.locator('[data-note-editor="kept"] textarea').fill('orchid-mark only in the note');
    await page.locator('[data-note-editor="kept"]').getByRole('button', { name: 'Save note' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('does not include this note'));
    await kept.getByRole('button', { name: 'Add tags', exact: true }).click();
    await page.locator('[data-tag-editor="kept"] input').fill('maple');
    await page.locator('[data-tag-editor="kept"]').getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Tags saved'));
    await page.locator('#search-input').fill('orchid-mark');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('Matched note'));
    const noteWhy = await page.locator('#library-list .bookmark-why').first().textContent();
    assert.match(noteWhy, /This note counts only in this bookmark search/);
    assert.equal(/\btag\b/.test(noteWhy), false);
    assert.match(await page.locator('#search-scope-hint').textContent(), /This is bookmark search, not search by meaning/);
    assert.match(await page.locator('#search-scope-hint').textContent(), /not added to the vector index/);
    await page.locator('#search-input').fill('maple');
    const tagRow = page.locator('#library-list .bookmark-row', { hasText: 'Kept page' });
    await tagRow.locator('.bookmark-why', { hasText: 'Matched tag' }).waitFor();
    const tagWhy = await tagRow.locator('.bookmark-why').textContent();
    assert.match(tagWhy, /This tag counts only in this bookmark search/);
    assert.equal(/\bnote\b/.test(tagWhy), false);
    await page.locator('#search-input').fill('notes.example');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('Matched address'));
    const addressWhy = await page.locator('#library-list .bookmark-why').first().textContent();
    assert.equal(/\bnote\b/.test(addressWhy), false);
    await page.locator('#search-input').fill('gthb');
    await page.locator('#library-list').getByRole('button', { name: 'Clear search' }).waitFor();
    assert.equal(await page.locator('#library-list .bookmark-why').count(), 0);
    await page.locator('#search-input').fill('Maple shelf');
    await page.locator('#library-list .bookmark-row', { hasText: 'Maple shelf' }).locator('.bookmark-why', { hasText: 'Matched folder' }).waitFor();
    await page.locator('#library-semantic').click();
    await page.locator('#semantic-query').waitFor();
    assert.equal(await page.locator('#semantic-query').inputValue(), 'Maple shelf');
    assert.match(await page.locator('#semantic-status').textContent(), /carried over from bookmark search/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#embedding-model').fill('embedding-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#build-index').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Index finished'));
    const sent = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/embeddings')).map(item => item.body || ''));
    assert.equal(sent.some(body => body.includes('orchid-mark')), false);
    assert.equal(sent.some(body => body.includes('Kept page')), true);
    assert.equal(sent.some(body => body.includes('notes.example')), true);
    await page.locator('#semantic-query').fill('a saved page');
    await page.locator('#semantic-search').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-results .bookmark-why')?.textContent || '').includes('A note is not in the vector'));
    const hit = await page.locator('#semantic-results').innerText();
    const why = await page.locator('#semantic-results .bookmark-why').first().textContent();
    assert.match(why, /Library search is what lists a note/);
    assert.equal(why.includes('orchid-mark'), false);
    assert.match(hit, /Kept page/);
    assert.match(hit, /orchid-mark only in the note/);
    await page.evaluate(() => {
      const kept = window.testTree[0].children[0].children.find(item => item.id === 'kept');
      kept.title = 'Renamed after index';
    });
    await page.locator('#semantic-query').fill('a saved page');
    const beforeSecond = await page.evaluate(() => window.testRequests.length);
    await page.locator('#semantic-search').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('bookmark search above can still match'));
    assert.equal(await page.evaluate(() => window.testRequests.length), beforeSecond);
    assert.match(await page.locator('#semantic-status').textContent(), /was not sent/);
    assert.equal((await page.locator('#semantic-results').innerText()).includes('Renamed after index'), false);
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('Renamed after index');
    await page.locator('#library-list .bookmark-row', { hasText: 'Renamed after index' }).locator('.bookmark-why', { hasText: 'Matched title' }).waitFor();
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && document.documentElement.dataset.languageSave !== '1');
    assert.match(await page.locator('#semantic-status').textContent(), /上面的书签搜索仍能/);
    assert.match(await page.locator('#semantic-results').textContent(), /还没重建索引/);
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('orchid-mark');
    await page.waitForFunction(() => (document.querySelector('#library-list .bookmark-why')?.textContent || '').includes('笔记只在这次书签搜索里'));
    assert.match(await page.locator('#search-scope-hint').textContent(), /这是书签搜索，不是按意思找/);
    await page.locator('#library-semantic').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('搜索词已从书签搜索带到这里'));
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('revoking access keeps language and sort, and clearing data does not turn access back on', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Guide shelf', parentId: '0', children: [
      { id: 'a', title: 'Guide note', url: 'https://notes.example/guide', parentId: '1', index: 0, dateAdded: 10 },
      { id: 'b', title: 'Empty shelf', parentId: '1', children: [] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#library-list .bookmark-row', { hasText: 'Guide note' }).waitFor();
    await page.locator('#library-sort').selectOption('title');
    await page.locator('#new-only').check();
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && document.documentElement.dataset.languageSave !== '1' && window.testData.librarySort === 'title' && window.testData.newOnly === true && window.testData.language === 'zh');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#engine-google').uncheck();
    await page.locator('#engine-ddg').check();
    await page.waitForFunction(() => Array.isArray(window.testData.searchEngines) && window.testData.searchEngines.join() === 'bing,ddg');
    await page.locator('#revoke-bookmarks').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('没有移动或删除'));
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN');
    assert.equal(await page.locator('#library-sort').inputValue(), 'title');
    assert.equal(await page.locator('#new-only').isChecked(), true);
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    assert.match(await page.locator('#library-list').textContent(), /读不到标题/);
    await page.locator('[data-view="organize"]').click();
    assert.match(await page.locator('#organize-list').textContent(), /没有移动任何书签/);
    await page.locator('[data-view="duplicates"]').click();
    assert.match(await page.locator('#duplicates-list').textContent(), /没有删除任何书签/);
    await page.locator('[data-view="health"]').click();
    assert.match(await page.locator('#health-list').textContent(), /不会打开任何网址/);
    await page.locator('[data-view="inbox"]').click();
    assert.match(await page.locator('#inbox-list').textContent(), /建议还留在这台电脑上/);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').textContent(), /书签没有改动/);
    await page.locator('[data-view="settings"]').click();
    const status = await page.locator('#permission-status').innerText();
    assert.match(status, /书签：未允许/);
    assert.match(status, /书签导出/);
    assert.match(status, /授权后新添加/);
    assert.match(status, /插件数据仍可以导出/);
    assert.match(status, /搜索页：未允许/);
    assert.match(status, /搜索页提醒：已关闭/);
    assert.equal(await page.locator('#engine-google').isChecked(), false);
    assert.equal(await page.locator('#engine-bing').isChecked(), true);
    assert.equal(await page.locator('#engine-ddg').isChecked(), true);
    await page.locator('#export-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('请先允许访问书签'));
    await page.locator('#clear-data').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('书签权限仍是关掉的'));
    assert.match(await page.locator('#semantic-status').textContent(), /授权起点还在/);
    const afterClear = await page.evaluate(() => ({
      language: window.testData.language,
      sort: window.testData.librarySort,
      newOnly: window.testData.newOnly,
      engines: window.testData.searchEngines,
      since: window.testData.newBookmarksSince,
    }));
    assert.equal(afterClear.language, 'zh');
    assert.equal(afterClear.sort, 'title');
    assert.equal(afterClear.newOnly, true);
    assert.deepEqual(afterClear.engines, ['bing', 'ddg']);
    assert.equal(typeof afterClear.since, 'number');
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('上次记下的起点还在'));
    assert.equal(await page.locator('[data-panel="settings"]').isVisible(), true);
    await page.locator('[data-view="library"]').click();
    assert.match(await page.locator('#library-list').textContent(), /Guide note|授权后新添加/);
    assert.equal(await page.locator('#library-sort').inputValue(), 'title');
    assert.equal(await page.locator('#new-only').isChecked(), true);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dataset.languageSave !== '1');
    await page.locator('[data-view="settings"]').click();
    const english = await page.locator('#permission-status').innerText();
    assert.match(english, /Bookmarks: allowed/);
    assert.match(english, /Search pages: not allowed/);
    assert.equal(english.includes('not allowed yet'), false);
    assert.equal(await page.locator('#engine-ddg').isChecked(), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('one page clearing data updates the other page, and both clears do not double-wipe', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: Date.now() },
      ] },
      { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: '1', index: 1, dateAdded: Date.now() - 1000 },
    ] }] }];
    const shared = { data: {} };
    await context.exposeBinding('__bcRead', () => structuredClone(shared.data));
    await context.exposeBinding('__bcWrite', async (_source, values) => {
      const before = structuredClone(shared.data);
      Object.assign(shared.data, structuredClone(values));
      const changes = {};
      for (const key of Object.keys(values)) changes[key] = { oldValue: before[key], newValue: shared.data[key] };
      for (const other of context.pages()) {
        other.evaluate(next => {
          for (const listener of window.storageListeners || []) listener(next, 'local');
        }, changes).catch(() => {});
      }
      return true;
    });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.chrome.storage.local = {
        get: async keys => {
          const source = await window.__bcRead();
          if (typeof keys === 'string') return keys in source ? { [keys]: source[keys] } : {};
          if (Array.isArray(keys)) return Object.fromEntries(keys.filter(key => key in source).map(key => [key, source[key]]));
          return { ...keys, ...source };
        },
        set: async values => { await window.__bcWrite(values); },
      };
    });
    const pageA = await context.newPage();
    installPageDialog(pageA);
    const pageB = await context.newPage();
    installPageDialog(pageB);
    const errors = [];
    for (const page of [pageA, pageB]) page.on('pageerror', error => errors.push(error.message));
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    await pageA.goto(url);
    await pageB.goto(url);
    await pageA.locator('#grant-bookmarks').click();
    await pageB.locator('#grant-bookmarks').click();
    await pageA.locator('#workspace').waitFor({ state: 'visible' });
    await pageB.locator('#workspace').waitFor({ state: 'visible' });
    await pageA.locator('#library-list').getByText('Kept page').waitFor();
    await pageA.evaluate(() => window.chrome.storage.local.set({
      metadata: { kept: { note: 'hand note stays here', summary: 'short brief', tags: ['guide-tag'] } },
      checks: { kept: { status: 'online', httpStatus: 200, checkedAt: 1 } },
      history: [{ id: 'moved', bookmarkId: 'kept', url: 'https://pair.example/kept', title: 'Kept page', fromId: '1', toId: 'shelf', fromPath: 'Bookmarks bar', toPath: 'Bookmarks bar / Shelf', at: 1, state: 'applied' }],
      protectionRules: { shelf: { protect: true, noCloud: true } },
      profiles: [{ id: 'setup', name: 'Mock setup', baseUrl: 'https://ai.example/v1', model: 'model-one', embeddingModel: 'embed-one' }],
      librarySort: 'title',
      searchEngines: ['google'],
      emptyFolderActions: { shelf: { action: 'hide' } },
      reviewTemplates: [{ id: 'saved-view', name: 'Saved view', scope: 'all', filters: { new: true } }],
      localModelPresets: [{ id: 'local-one', name: 'Local one', endpoint: 'http://127.0.0.1:9/v1', model: 'local-model' }],
      analysisJob: null,
    }));
    await pageA.locator('#library-list').getByText('hand note stays here').waitFor();
    await pageB.locator('#library-list').getByText('hand note stays here').waitFor();
    await pageB.locator('[data-view="settings"]').click();
    await pageB.locator('#protection-card').evaluate(node => {
      const fold = node.closest('details');
      if (fold) fold.open = true;
    });
    await pageB.locator('#protected-folder').selectOption('shelf');
    await pageB.locator('#rule-noCloud').check();
    await pageB.locator('[data-view="settings"]').click();
    await pageB.locator('#clear-data').scrollIntoViewIfNeeded();
    await pageB.locator('#clear-data').click({ force: true });
    await pageB.locator('#action-confirm').waitFor();
    const openConfirm = await pageB.locator('#action-confirm').innerText();
    assert.match(openConfirm, /笔记 1 条/);
    assert.match(openConfirm, /摘要 1 条/);
    assert.match(openConfirm, /标签 1 条/);
    assert.match(openConfirm, /保护规则/);
    await pageA.locator('#language-toggle').click();
    await pageB.waitForFunction(() => document.documentElement.lang === 'en');
    await pageB.waitForFunction(() => (document.querySelector('#action-confirm')?.textContent || '').includes('1 note'));
    const englishConfirm = await pageB.locator('#action-confirm').innerText();
    assert.match(englishConfirm, /1 summary/);
    assert.match(englishConfirm, /1 tag set/);
    assert.match(englishConfirm, /Leaves Chrome bookmarks/);
    assert.equal(await pageB.locator('#rule-noCloud').isChecked(), true);
    assert.match(await pageB.locator('#protection-status').innerText(), /not saved|unsaved|Another page/i);
    await pageB.locator('#action-confirm').getByRole('button', { name: 'Not now' }).click();
    await pageA.locator('#language-toggle').click();
    await pageB.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await pageA.locator('[data-view="settings"]').click();
    await pageA.locator('#clear-data').click();
    await pageA.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await pageA.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('插件数据已清除'));
    await pageB.locator('[data-view="library"]').click();
    await pageB.waitForFunction(() => (document.querySelector('#library-list')?.textContent || '').includes('Kept page') && !(document.querySelector('#library-list')?.textContent || '').includes('hand note'));
    assert.equal((await pageB.locator('#library-list').innerText()).includes('guide-tag'), false);
    assert.match(await pageB.locator('#semantic-status').innerText(), /另一页清除了插件数据/);
    assert.match(await pageB.locator('#semantic-status').innerText(), /目录规则/);
    const keptRules = await pageB.evaluate(async () => (await window.chrome.storage.local.get('protectionRules')).protectionRules);
    assert.equal(keptRules.shelf.protect, true);
    assert.equal(keptRules.shelf.noCloud, true);
    const stored = await pageA.evaluate(async () => window.chrome.storage.local.get(['metadata', 'checks', 'history', 'language', 'librarySort']));
    assert.deepEqual(stored.metadata, {});
    assert.deepEqual(stored.checks, {});
    assert.deepEqual(stored.history, []);
    assert.equal(stored.language, 'zh');
    assert.equal(stored.librarySort, 'title');
    await pageB.locator('[data-view="settings"]').click();
    await pageB.locator('#clear-data').evaluate(node => node.click());
    await pageB.locator('#action-confirm').waitFor();
    const second = await pageB.locator('#action-confirm').innerText();
    assert.match(second, /笔记 0 条/);
    await pageB.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await pageB.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('插件数据已清除'));
    await pageA.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('另一页清除了插件数据'));
    await pageB.locator('#ai-endpoint').fill('https://ai.example/v1');
    await pageB.locator('#embedding-model').fill('embed-one');
    await pageB.locator('#ai-key').fill('fake-key');
    await pageB.locator('#advanced-settings').evaluate(node => { node.open = true; });
    pageB.once('dialog', dialog => dialog.accept());
    await pageB.locator('#build-index').click();
    await pageB.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('索引建完'));
    const bodies = await pageB.evaluate(() => window.testRequests.map(item => String(item.body || '')));
    assert.equal(bodies.some(body => body.includes('hand note')), false);
    assert.equal(bodies.some(body => body.includes('pair.example/open')), true);
    assert.equal(bodies.some(body => body.includes('pair.example/kept')), false);
    await pageA.locator('#language-toggle').click();
    await pageB.waitForFunction(() => document.documentElement.lang === 'en');
    const englishStatus = await pageB.locator('#semantic-status').innerText();
    assert.match(englishStatus, /Index finished/);
    assert.match(englishStatus, /Looked at 1 of 1/);
    assert.match(englishStatus, /not a note you wrote/);
    assert.equal(englishStatus.includes('索引建完'), false);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('html export and import keep special titles, count a repeated address, and leave notes on the old bookmark', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN', acceptDownloads: true });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Notes & "marks"', parentId: '1', index: 0, dateAdded: 1700000001000, children: [
        { id: 'kept', title: 'A <guide> "again"', url: 'https://notes.example/same?q=1&x=2#old', parentId: 'shelf', index: 0, dateAdded: 1700000002000 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => window.chrome.storage.local.set({
      metadata: { kept: { note: 'hand note', summary: 'short brief', tags: ['guide-tag'] } },
    }));
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => (document.querySelector('#library-list')?.textContent || '').includes('hand note'));
    await page.locator('[data-view="settings"]').click();
    const card = await page.locator('.setting-card', { has: page.locator('#export-data') }).innerText();
    assert.match(card, /不能把插件数据文件再读回来/);
    assert.match(card, /不含这些笔记、摘要和标签/);
    const htmlFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    const html = readFileSync(await htmlFile.path(), 'utf8');
    assert.equal(html.includes('A &lt;guide&gt; &quot;again&quot;'), true);
    assert.equal(html.includes('Notes &amp; &quot;marks&quot;'), true);
    assert.equal(html.includes('https://notes.example/same?q=1&amp;x=2#old'), true);
    assert.equal(html.includes('hand note'), false);
    assert.equal(html.includes('guide-tag'), false);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('读不回来'));
    assert.match(await page.locator('#toast').innerText(), /书签 HTML 里有标题、网址、目录和日期，没有笔记、摘要和标签/);
    const dataFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('读不回来'));
    const payload = JSON.parse(readFileSync(await dataFile.path(), 'utf8'));
    assert.equal(payload.metadata.kept.note, 'hand note');
    assert.deepEqual(payload.metadata.kept.tags, ['guide-tag']);
    assert.equal(await page.locator('input[type="file"]').count(), 0);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.match(await page.locator('.setting-card', { has: page.locator('#export-data') }).innerText(), /cannot read the extension data file back in/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push({
        id: 'shelf-2', title: 'Notes & "marks"', parentId: '1', index: 1, dateAdded: Date.now(), children: [
          { id: 'again', title: 'A <guide> "again"', url: 'https://notes.example/same?q=1&x=2', parentId: 'shelf-2', index: 0, dateAdded: Date.now() },
        ],
      });
      window.emitBookmark('imported');
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /新增 1 条/);
    assert.match(notice, /现在一共 2 条/);
    assert.match(notice, /1 个网址原来就有/);
    assert.match(notice, /同名目录有 1 个/);
    assert.match(notice, /没有原来的笔记、标签和摘要/);
    const rows = page.locator('#library-list .bookmark-row', { hasText: 'A <guide> "again"' });
    await page.waitForFunction(() => document.querySelectorAll('#library-list .bookmark-row').length >= 2);
    assert.equal(await rows.count(), 2);
    const texts = await rows.allInnerTexts();
    assert.equal(texts.filter(text => text.includes('hand note') && text.includes('guide-tag')).length, 1);
    assert.equal(texts.filter(text => text.includes('hand note')).length, 1);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('does not get the old note'));
    const english = await page.locator('#import-notice').innerText();
    assert.match(english, /1 added/);
    assert.match(english, /The library now has 2 bookmarks/);
    assert.match(english, /1 address already existed/);
    assert.match(english, /1 folder name now sits side by side/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});


test('protection stays out of suggestions, analysis counts, and a skipped batch', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const shelf = [1, 2, 3, 4].map(index => ({ id: 's' + index, title: 'Shelf ' + index, url: 'https://notes.example/shelf-' + index, parentId: '4', index: index - 1 }));
  const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
    {id:'2',title:'Open',parentId:'1',children:[
      {id:'stay',title:'Stay page',url:'https://notes.example/stay',parentId:'2',index:0},
      {id:'twin',title:'Stay twin',url:'https://notes.example/twin',parentId:'2',index:1}
    ]},
    {id:'3',title:'Quiet',parentId:'1',children:[
      {id:'held',title:'Held page',url:'https://notes.example/held',parentId:'3',index:0},
      {id:'cloud',title:'Cloud page',url:'https://notes.example/cloud',parentId:'3',index:1}
    ]},
    {id:'4',title:'Shelf',parentId:'1',children:shelf},
    {id:'5',title:'Later',parentId:'1',children:[]}
  ]}]}];
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  const errors = [];
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const dialogs = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.dismiss(); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('3');
    await page.locator('#rule-protect').check();
    await page.locator('#rule-noCloud').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (window.testData.protectionRules||{})['3']&&window.testData.protectionRules['3'].protect === true && window.testData.protectionRules['3']?.noCloud === true);
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('not suggested'));
    const organize = await page.locator('#organize-list').innerText();
    assert.equal(organize.includes('Held page'), false);
    assert.equal(organize.includes('Cloud page'), false);
    assert.match(organize, /Stay page/);
    assert.match(await page.locator('#organize-count').textContent(), /2 more cannot be moved or removed/);
    const stay = page.locator('#organize-list .bookmark-row', { hasText: 'Stay page' });
    await stay.getByRole('button', { name: 'Change folder' }).click();
    await stay.locator('select').selectOption('5');
    const twin = page.locator('#organize-list .bookmark-row', { hasText: 'Stay twin' });
    await twin.getByRole('button', { name: 'Change folder' }).click();
    await twin.locator('select').selectOption('5');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('5');
    await page.locator('#rule-protect').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (window.testData.protectionRules||{})['5']&&window.testData.protectionRules['5'].protect === true);
    await page.locator('[data-view="organize"]').click();
    await page.locator('#select-shown-suggestions').click();
    await page.locator('#apply-suggestions').click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.textContent || '').includes('cannot be moved or removed'));
    const result = await page.locator('#organize-result').innerText();
    assert.match(result, /Moved 0/);
    assert.match(result, /Skipped 2/);
    assert.match(result, /Stay page/);
    assert.match(result, /2 were not moved and stay selected/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[0].children.map(item => item.id).join(',')), 'stay,twin');
    await page.locator('#scope-select').selectOption('3');
    await page.waitForFunction(() => (document.querySelector('#organize-list')?.textContent || '').includes('left out'));
    assert.match(await page.locator('#organize-count').textContent(), /0 suggestions/);
    await page.locator('[data-view="inbox"]').click();
    await page.locator('details.fold').filter({ has: page.locator('#inbox-template-name') }).evaluate(node => { node.open = true; });
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#inbox-template-name').fill('Open only');
    await page.locator('#save-inbox-template').click();
    await page.waitForFunction(() => document.querySelector('#inbox-template-select option:checked')?.textContent === 'Open only');
    await page.locator('#scope-select').selectOption('3');
    await page.waitForFunction(() => (document.querySelector('#inbox-template-note')?.textContent || '').includes('The list follows'));
    assert.match(await page.locator('#inbox-count').textContent(), /Quiet/);
    assert.equal(await page.locator('#inbox-list').getByText('Stay page', { exact: true }).count(), 0);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('details.fold').filter({ has: page.locator('#local-preset-select') }).evaluate(node => { node.open = true; });
    await page.locator('#local-preset-select').selectOption('builtin-ollama-llama');
    await page.locator('#apply-local-preset').click();
    assert.equal(await page.locator('#ai-endpoint').inputValue(), 'http://localhost:11434/v1');
    assert.equal(await page.locator('#ai-key').inputValue(), '');
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.waitForFunction(() => (document.querySelector('#run-ai')?.textContent || '').includes('not sent'));
    assert.match(await page.locator('#run-ai').textContent(), /Analyze these 0 in scope, 2 not sent/);
    dialogs.length = 0;
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => (document.querySelector('#run-ai')?.textContent || '').includes('2 not sent'));
    await page.locator('#run-ai').click();
    await page.waitForTimeout(300);
    assert.match(dialogs.at(-1) || '', /not in these 6/);
    assert.match(dialogs.at(-1) || '', /2 more are set not to be sent/);
    assert.doesNotMatch(dialogs.at(-1) || '', /Held page/);
    assert.doesNotMatch(dialogs.at(-1) || '', /Cloud page/);
    dialogs.length = 0;
    await page.locator('#start-analysis').click();
    await page.waitForTimeout(300);
    assert.match(dialogs.at(-1) || '', /not in this run/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#run-ai')?.textContent || '').includes('条不发送'));
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.textContent || '').includes('不能移动或删除'));
    assert.match(await page.locator('#organize-result').innerText(), /还留着/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('confirm dialogs keep keyboard focus, Escape, and both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
    {id:'2',title:'Inbox',parentId:'1',children:[
      {id:'a',title:'Key alpha',url:'https://pair.example/a',parentId:'2',index:0},
      {id:'b',title:'Key beta',url:'https://pair.example/b',parentId:'2',index:1}
    ]},
    {id:'3',title:'Shelf',parentId:'1',children:[
      {id:'c',title:'Already shelf',url:'https://pair.example/c',parentId:'3',index:0},
      {id:'d',title:'Twin shelf',url:'https://pair.example/a',parentId:'3',index:1}
    ]}
  ]}]}];
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  const errors = [];
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    const row = page.locator('#library-list .bookmark-row', { hasText: 'Key alpha' });
    await row.locator('button', { hasText: 'Add note' }).click();
    const note = row.locator('[data-note-editor] textarea');
    await note.fill('unsaved keyboard note');
    await page.locator('[data-view="organize"]').click();
    await page.locator('#select-shown-suggestions').click();
    await page.locator('#apply-suggestions').click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Continue' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    const before = await dialog.innerText();
    assert.match(before, /Move 4 bookmarks\?/);
    assert.match(before, /4 bookmarks can move/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm h2')?.textContent || '').includes('移动这 4 条'));
    const chinese = await dialog.innerText();
    assert.match(chinese, /可以移动 4 条/);
    assert.match(chinese, /下面列出能移动的 4 条/);
    assert.match(chinese, /暂时不用/);
    assert.match(chinese, /继续/);
    assert.equal(await dialog.getByRole('button', { name: '暂时不用' }).evaluate(node => document.activeElement === node), true);
    assert.equal(await page.locator('[data-note-editor] textarea').inputValue(), 'unsaved keyboard note');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.match(await page.locator('#toast').innerText(), /没有移动/);
    const parents = await page.evaluate(() => {
      const found = {};
      (function walk(node) {
        if (node.url) found[node.id] = node.parentId;
        for (const child of node.children || []) walk(child);
      })(window.testTree[0]);
      return found;
    });
    assert.equal(parents.a, '2');
    assert.equal(parents.b, '2');
    assert.equal(parents.c, '3');
    assert.equal(parents.d, '3');
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    const health = page.locator('#health-confirm');
    await health.waitFor();
    assert.equal(await health.getByRole('button', { name: '暂时不用' }).evaluate(node => document.activeElement === node), true);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#health-confirm')?.innerText || '').includes('Nothing is deleted'));
    assert.equal(await health.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await health.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await health.getByRole('button', { name: 'Continue the check' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Escape');
    await health.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.locator('[data-view="duplicates"]').click();
    const dup = page.locator('#duplicates-list .duplicate-group', { hasText: 'Key alpha' }).first();
    await dup.waitFor();
    await dup.getByRole('button', { name: 'Remove the other 1' }).click();
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /Keep/);
    assert.match(await dialog.innerText(), /Remove/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('留下'));
    const dupText = await dialog.innerText();
    assert.match(dupText, /删掉这组里没选中的书签/);
    assert.match(dupText, /留下/);
    assert.match(dupText, /删掉/);
    assert.equal(await dialog.getByRole('button', { name: '暂时不用' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(parents.a, await page.evaluate(() => {
      let parent = '';
      (function walk(node) {
        if (node.id === 'a') parent = node.parentId;
        for (const child of node.children || []) walk(child);
      })(window.testTree[0]);
      return parent;
    }));
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a large batch names the limit, lists the total, and undoes without redrawing each row', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 180000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const loose = [];
    const home = [];
    for (let index = 0; index < 1000; index += 1) {
      loose.push({ id: `bulk-${index}`, title: `Bulk page ${index}`, url: `https://pair.example/loose/${index}`, parentId: 'src', index });
    }
    for (let index = 0; index < 1001; index += 1) {
      home.push({ id: `home-${index}`, title: `Home page ${index}`, url: `https://pair.example/home/${index}`, parentId: 'dst', index });
    }
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: '书签栏', parentId: '0', children: [
      { id: 'src', title: '来源', parentId: '1', children: loose },
      { id: 'dst', title: '到达', parentId: '1', children: home },
    ] }] }];
    const context = await browser.newContext({ locale: 'zh-CN' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const started = Date.now();
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('1000'), null, { timeout: 20000 });
    assert.match(await page.locator('#organize-count').textContent(), /1000 条建议/);
    assert.equal(await page.locator('#organize-list .bookmark-row').count(), 100);
    await page.locator('#select-suggestions').click();
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection')?.textContent || '').includes('已选 1000'));
    const selected = await page.locator('#suggestion-selection').textContent();
    assert.match(selected, /已选 1000 \/ 这个筛选共 1000 条建议/);
    assert.match(selected, /已列出 100/);
    await page.locator('#apply-suggestions').click();
    const blocked = await page.locator('#toast').textContent();
    assert.match(blocked, /选了 1000 条/);
    assert.match(blocked, /一次最多移动 500 条/);
    assert.match(blocked, /这次没有移动/);
    assert.equal(await page.locator('#action-confirm').count(), 0);
    await page.locator('#clear-suggestions').click();
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection')?.textContent || '').startsWith('已选 0'));
    for (let pageIndex = 0; pageIndex < 5; pageIndex += 1) {
      if (pageIndex) {
        await page.locator('#organize-list .load-more').click();
        await page.waitForFunction(count => document.querySelectorAll('#organize-list .bookmark-row').length >= count, (pageIndex + 1) * 100);
      }
      await page.locator('#select-shown-suggestions').click();
      await page.waitForFunction(count => (document.querySelector('#suggestion-selection')?.textContent || '').includes(`已选 ${count}`), (pageIndex + 1) * 100);
    }
    const beforeMove = await page.locator('#suggestion-selection').textContent();
    assert.match(beforeMove, /已选 500 \/ 这个筛选共 1000 条建议/);
    assert.match(beforeMove, /已列出 500/);
    const moveStarted = Date.now();
    await page.locator('#apply-suggestions').click();
    await page.locator('#action-confirm').waitFor();
    const ask = await page.locator('#action-confirm').innerText();
    assert.match(ask, /移动这 500 条/);
    assert.match(ask, /下面列出能移动的 8 条/);
    assert.match(ask, /还有 492 条没列出来/);
    assert.match(ask, /一次最多 500 条/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('not listed'));
    const englishAsk = await page.locator('#action-confirm').innerText();
    assert.match(englishAsk, /Move 500 bookmarks\?/);
    assert.match(englishAsk, /shows 8/);
    assert.match(englishAsk, /492 of those are not listed/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('Moved 500'), null, { timeout: 120000 });
    const movedMs = Date.now() - moveStarted;
    const moved = await page.locator('#organize-result').innerText();
    assert.match(moved, /Moved 500/);
    assert.match(moved, /Skipped 0/);
    assert.equal(moved.includes('still selected'), false);
    assert.match(await page.locator('#suggestion-selection').textContent(), /0 of 500 selected/);
    const placed = await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'dst').children.filter(item => String(item.id).startsWith('bulk-')).length);
    assert.equal(placed, 500);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('已移动 500 条'));
    assert.match(await page.locator('#organize-result').innerText(), /撤销这一批/);
    const undoStarted = Date.now();
    await page.locator('#organize-result').getByRole('button', { name: '撤销这一批' }).click();
    await page.locator('#action-confirm').waitFor();
    const undoAsk = await page.locator('#action-confirm').innerText();
    assert.match(undoAsk, /撤销这一批 500 条/);
    assert.match(undoAsk, /下面列出能放回的 8 条/);
    assert.match(undoAsk, /还有 492 条没列出来/);
    assert.match(undoAsk, /这一批移动了 500 条/);
    assert.match(undoAsk, /另外 0 条不能移动或删除/);
    assert.match(undoAsk, /最多留下 500 条/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('not listed'));
    const englishUndo = await page.locator('#action-confirm').innerText();
    assert.match(englishUndo, /Undo this batch of 500\?/);
    assert.match(englishUndo, /shows 8 of the ones that can go back/);
    assert.match(englishUndo, /492 of those are not listed/);
    assert.match(englishUndo, /This batch moved 500/);
    assert.match(englishUndo, /0 bookmarks stayed because they cannot be moved or removed/);
    assert.match(englishUndo, /At most 500 records are kept/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Put 500 bookmarks back'), null, { timeout: 120000 });
    const undoMs = Date.now() - undoStarted;
    assert.match(await page.locator('#toast').textContent(), /Left 0 bookmarks where they are/);
    const back = await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'src').children.filter(item => String(item.id).startsWith('bulk-')).length);
    assert.equal(back, 1000);
    const stayed = await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'dst').children.filter(item => String(item.id).startsWith('home-')).length);
    assert.equal(stayed, 1001);
    await page.locator('[data-view="activity"]').click();
    const activity = await page.locator('#activity-list').innerText();
    assert.match(activity, /100 at a time|At most 500/);
    assert.equal(await page.locator('#activity-list .bookmark-row').count(), 100);
    assert.match(activity, /400 older records are not on this page/);
    assert.match(activity, /At most 500 are kept/);
    const kept = await page.evaluate(() => window.testData.history.length);
    assert.equal(kept, 500);
    assert.ok(movedMs < 90000);
    assert.ok(undoMs < 90000);
    assert.ok(Date.now() - started < 170000);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an import enters link check and a confirmed removal can be restored', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: '1', index: 0, dateAdded: 1 },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        window.testRequests.push({ url: href });
        if (href.includes('pair.example')) return new Response('', { status: 404, headers: { 'content-type': 'text/plain' } });
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        return new Response('', { status: 404 });
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    await page.locator('#health-confirm').getByRole('button', { name: 'Continue the check' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Check finished'));
    await page.locator('[data-view="library"]').click();
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push(
        { id: 'twin', title: 'Twin page', url: 'https://pair.example/kept#imported', parentId: '1', index: 1, dateAdded: Date.now() },
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: '1', index: 2, dateAdded: Date.now() },
      );
      window.emitBookmark('imported');
    });
    await page.locator('#import-notice').waitFor();
    await page.locator('[data-view="health"]').click();
    await page.locator('#health-import-notice').waitFor();
    const healthNotice = await page.locator('#health-import-notice').innerText();
    assert.match(healthNotice, /2 added/);
    assert.match(healthNotice, /The library now has 3/);
    assert.match(healthNotice, /1 address already existed/);
    assert.match(healthNotice, /includes 2 bookmarks added just now/);
    assert.match(healthNotice, /1 address already existed\. Those appear in duplicate groups/);
    assert.match(healthNotice, /Link check counts 2 bookmarks/);
    assert.match(healthNotice, /2 have no result yet/);
    assert.match(healthNotice, /Duplicate groups here: 1/);
    assert.match(await page.locator('#health-list').innerText(), /Listed 1 of 1 result/);
    await page.locator('#check-links').click();
    const confirm = await page.locator('#health-confirm').innerText();
    assert.match(confirm, /look at 3 bookmarks/);
    assert.match(confirm, /2 bookmarks were added by the import and have no result yet/);
    assert.match(confirm, /This pass opens 2 bookmarks/);
    assert.match(confirm, /1 bookmark already has a result and is not opened again/);
    await page.locator('#health-confirm').getByRole('button', { name: 'Continue the check' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('#health-list .bookmark-title')].some(node => node.textContent === 'Fresh page'));
    const opened = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('pair.example')).map(item => item.url));
    assert.equal(opened.filter(url => url.includes('/kept')).length, 2);
    assert.equal(opened.filter(url => url.includes('/fresh')).length, 1);
    assert.match(await page.locator('#health-list').innerText(), /Listed 3 of 3 results/);
    const fresh = page.locator('#health-list .bookmark-row', { hasText: 'Fresh page' });
    await fresh.getByRole('button', { name: 'Remove bookmark' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('This scope now has 2'));
    assert.match(await page.locator('#check-progress').innerText(), /Saved checks: 2/);
    assert.match(await page.locator('#check-progress').innerText(), /Duplicate groups: 1/);
    assert.match(await page.locator('#health-import-notice').innerText(), /includes 1 bookmark added just now/);
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('#duplicate-import-notice').waitFor();
    const dup = await page.locator('#duplicates-list').innerText();
    assert.match(dup, /Exact duplicate · 2/);
    assert.match(dup, /Kept page/);
    assert.match(dup, /Twin page/);
    assert.match(dup, /Duplicate groups here: 1/);
    await page.locator('[data-view="activity"]').click();
    await page.getByRole('button', { name: 'Restore' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Restored'));
    await page.locator('[data-view="health"]').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Restored this one'));
    assert.match(await page.locator('#check-progress').innerText(), /This scope now has 3/);
    assert.match(await page.locator('#check-progress').innerText(), /Saved checks: 3/);
    assert.match(await page.locator('#check-progress').innerText(), /The earlier link result stays with it/);
    assert.doesNotMatch(await page.locator('#check-progress').innerText(), /no new check yet/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#health-import-notice')?.textContent || '').includes('导入结束'));
    const zh = await page.locator('#health-import-notice').innerText();
    assert.match(zh, /新增 2 条/);
    assert.match(zh, /现在一共 3 条/);
    assert.match(zh, /链接检查会算上这 2 条/);
    assert.match(zh, /撤销删除后放回 1 条/);
    assert.match(zh, /已有结果 2 条，再检查时不会重新打开/);
    assert.match(zh, /重复组现在是 1 组/);
    assert.match(zh, /这个范围里原来就有的是 1 个/);
    assert.match(await page.locator('#check-progress').innerText(), /已恢复这一条/);
    assert.match(await page.locator('#check-progress').innerText(), /现在有 3 条/);
    assert.equal(errors.filter(item => !/Failed to load resource/.test(item)).length, 0);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('denied access keeps the page, the settings, and the earlier start', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(() => {
      let granted = false;
      const data = {};
      const tree = [{ id:'0', title:'', children:[{ id:'1', title:'Guide shelf', parentId:'0', children:[
        { id:'kept', title:'Kept page', url:'https://notes.example/kept', parentId:'1', index:0, dateAdded:10 }
      ] }] }];
      window.testData = data;
      window.chrome = {
        runtime:{getManifest:()=>({version:'9.9.9'})},
        permissions:{
          contains:async query=> query?.permissions ? query.permissions.every(item => item==='bookmarks' ? granted : true) : granted,
          getAll:async()=>({ permissions: granted ? ['bookmarks'] : [], origins: [] }),
          request:async query=>{ if (window.permissionDecision === false) return false; if ((query?.permissions||[]).includes('bookmarks')) granted=true; return true; },
          remove:async()=>{ granted=false; return true; }
        },
        storage:{local:{get:async keys=>{ if (typeof keys==='string') return keys in data ? {[keys]:data[keys]} : {}; if (Array.isArray(keys)) return Object.fromEntries(keys.filter(key=>key in data).map(key=>[key,data[key]])); return {...keys,...data}; }, set:async values=>Object.assign(data, structuredClone(values)), remove:async keys=>{ for (const key of [].concat(keys)) delete data[key]; }}},
        bookmarks:{getTree:async()=>structuredClone(tree), get:async()=>[], getChildren:async()=>[], onCreated:{addListener(){},hasListener(){return false;}}, onChanged:{addListener(){},hasListener(){return false;}}, onMoved:{addListener(){},hasListener(){return false;}}, onRemoved:{addListener(){},hasListener(){return false;}}, onImportEnded:{addListener(){},hasListener(){return false;}}}
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors=[]; page.on('pageerror', error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => { window.permissionDecision = false; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('You can continue on this page'));
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && (document.querySelector('#toast')?.textContent || '').includes('这一页可以继续'));
    assert.match(await page.locator('#toast').textContent(), /语言和排序仍能改/);
    await page.locator('#library-sort').selectOption('title');
    await page.locator('#new-only').check();
    for (const [view, sample] of [['organize','这一页可以继续'],['duplicates','这一页可以继续'],['health','这一页可以继续'],['settings','插件数据仍可以导出']]) {
      await page.locator(`[data-view="${view}"]`).click();
      const text = view === 'settings' ? await page.locator('#toast').textContent() : await page.locator(`#${view === 'organize' ? 'organize-count' : view + '-list'}`).textContent();
      assert.match(text, new RegExp(sample));
    }
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('从这次允许开始记'));
    assert.equal(await page.evaluate(() => document.querySelector('[data-panel="settings"]').hidden), false);
    const firstStart = await page.evaluate(() => window.testData.newBookmarksSince);
    assert.equal(typeof firstStart, 'number');
    assert.equal(await page.evaluate(() => window.testData.librarySort), 'title');
    assert.equal(await page.evaluate(() => window.testData.newOnly), true);
    await page.locator('#revoke-bookmarks').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => !document.querySelector('#onboarding').hidden);
    await page.locator('[data-view="organize"]').click();
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('上次记下的起点还在'));
    assert.equal(await page.evaluate(() => document.querySelector('[data-panel="organize"]').hidden), false);
    assert.equal(await page.evaluate(() => window.testData.newBookmarksSince), firstStart);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('mixed accept and skip names a missing or protected folder, then undo keeps the pause count', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'home', title: 'Home', parentId: '1', children: [
        { id: 'keep-a', title: 'Keep alpha', url: 'https://home.example/alpha', parentId: 'home', index: 0 },
        { id: 'keep-b', title: 'Keep beta', url: 'https://home.example/beta', parentId: 'home', index: 1 },
        { id: 'keep-c', title: 'Keep gamma', url: 'https://home.example/gamma', parentId: 'home', index: 2 },
      ] },
      { id: 'loose', title: 'Loose', parentId: '1', children: [
        { id: 'accept', title: 'Accept page', url: 'https://pair.example/accept', parentId: 'loose', index: 0 },
        { id: 'skip', title: 'Skip page', url: 'https://pair.example/skip', parentId: 'loose', index: 1 },
        { id: 'gone', title: 'Gone page', url: 'https://pair.example/gone', parentId: 'loose', index: 2 },
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'loose', index: 3 },
      ] },
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [] },
      { id: 'locked', title: 'Locked', parentId: '1', children: [] },
      { id: 'batch', title: 'Batch shelf', parentId: '1', children: [
        { id: 'one', title: 'Batch one', url: 'https://batch.example/one', parentId: 'batch', index: 0 },
        { id: 'two', title: 'Batch two', url: 'https://batch.example/two', parentId: 'batch', index: 1 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.metadata = {
        accept: { suggestedFolderId: 'home', summary: 'Synthetic result', tags: ['sample'] },
        skip: { suggestedFolderId: 'home', summary: 'Synthetic result', tags: ['sample'] },
        gone: { suggestedFolderId: 'missing-shelf', summary: 'Synthetic result', tags: ['sample'] },
        held: { suggestedFolderId: 'locked', summary: 'Synthetic result', tags: ['sample'] },
      };
      window.testData.protectionRules = { locked: { protect: true, noCloud: false, noCheck: false, noSearch: false } };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list').getByText('Gone page', { exact: true }).waitFor();
    const goneRow = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Gone page' });
    const heldRow = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Held page' });
    assert.match(await goneRow.innerText(), /That suggested folder is no longer here/);
    assert.equal((await goneRow.innerText()).includes('Put it in'), false);
    assert.match(await heldRow.innerText(), /That suggested folder cannot be moved or removed/);
    assert.match(await heldRow.innerText(), /does not switch to the site guess/);
    assert.equal((await heldRow.innerText()).split('That suggested folder cannot be moved or removed').length - 1, 1);
    assert.equal((await heldRow.innerText()).includes('Put it in'), false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.match(await goneRow.innerText(), /建议的目录已经不在了/);
    assert.match(await heldRow.innerText(), /不能移动或删除/);
    assert.equal((await goneRow.innerText()).includes('建议放进'), false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const skipRow = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Skip page' });
    await skipRow.getByRole('button', { name: 'Not now' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('will not be suggested again'));
    assert.equal(await page.locator('#organize-list').getByText('Skip page', { exact: true }).count(), 0);
    const acceptRow = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Accept page' });
    await acceptRow.getByRole('button', { name: 'Move' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === 'home').children.some(item => item.id === 'accept'));
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Undo' }).first().click();
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === 'loose').children.some(item => item.id === 'accept'));
    assert.match(await page.locator('#toast').innerText(), /Undone/);
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list').getByText('Accept page', { exact: true }).waitFor();
    await page.locator('#organize-list .bookmark-row').filter({ hasText: 'Accept page' }).locator('input[type="checkbox"]').check();
    await page.locator('#organize-list .bookmark-row').filter({ hasText: 'Gone page' }).locator('input[type="checkbox"]').check();
    await page.locator('#organize-list .bookmark-row').filter({ hasText: 'Held page' }).locator('input[type="checkbox"]').check();
    await page.locator('#apply-suggestions').click();
    const confirm = await page.locator('#action-confirm').innerText();
    assert.match(confirm, /Move 1 bookmark/);
    assert.match(confirm, /Accept page/);
    assert.equal(confirm.includes('Gone page'), false);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.textContent || '').includes('Moved 1'));
    const mixed = await page.locator('#organize-result').innerText();
    assert.match(mixed, /Skipped 2/);
    assert.match(mixed, /Gone page: That folder is no longer here/);
    assert.match(mixed, /Held page: .*cannot be moved or removed/);
    assert.match(mixed, /were not moved and stay selected/);
    await page.locator('#organize-result').getByRole('button', { name: 'Undo this batch' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === 'loose').children.some(item => item.id === 'accept'));
    assert.match(await page.locator('#toast').innerText(), /Put 1 bookmark back/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#scope-select').selectOption('batch');
    await page.evaluate(() => {
      window.fetch = async (url, options) => {
        window.testRequests.push({ url, body: options?.body });
        if (!String(url).includes('/chat/completions')) throw new Error('unexpected');
        const input = JSON.parse(JSON.parse(options.body).messages[1].content);
        await new Promise((resolveHold, rejectHold) => {
          const timer = setTimeout(() => rejectHold(new Error('held too long')), 20000);
          window.releaseAnalysis = () => { clearTimeout(timer); resolveHold(); };
        });
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(input.bookmarks.map(item => ({ id: item.id, summary: 'Synthetic result', tags: [], suggestedFolderId: null }))) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
    });
    await page.locator('#start-analysis').click();
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('Batch 1 is running'));
    const running = await page.locator('#analysis-progress').innerText();
    assert.match(running, /Done 0/);
    assert.match(running, /Not started 0/);
    assert.match(running, /Not finished 1/);
    await page.locator('#pause-analysis').click();
    await page.evaluate(() => window.releaseAnalysis?.());
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('You stopped this batch'));
    const paused = await page.locator('#analysis-progress').innerText();
    assert.match(paused, /Done 0/);
    assert.match(paused, /Not finished 1/);
    assert.match(paused, /Batch shelf/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="settings"]').click();
    const zh = await page.locator('#analysis-progress').innerText();
    assert.match(zh, /已完成 0/);
    assert.match(zh, /没完成 1/);
    assert.match(await page.locator('#analysis-failures').innerText(), /你停了这一批/);
    assert.equal(await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/chat/completions')).length), 1);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a protected duplicate stays listed, a mixed batch names it, and undo keeps the mark', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'open', title: 'Open', parentId: '1', children: [
        { id: 'keep', title: 'Keep page', url: 'https://pair.example/keep', parentId: 'open', index: 0 },
        { id: 'extra', title: 'Extra page', url: 'https://pair.example/keep#later', parentId: 'open', index: 1 },
        { id: 'held', title: 'Held page', url: 'https://pair.example/keep', parentId: 'open', index: 2 },
      ] },
      { id: 'locked', title: 'Locked', parentId: '1', children: [
        { id: 'only-a', title: 'Only page', url: 'https://pair.example/only', parentId: 'locked', index: 0 },
        { id: 'only-b', title: 'Only twin', url: 'https://pair.example/only', parentId: 'locked', index: 1 },
      ] },
      { id: 'other', title: 'Other', parentId: '1', children: [
        { id: 'side-a', title: 'Side page', url: 'https://pair.example/side', parentId: 'other', index: 0 },
        { id: 'side-b', title: 'Side twin', url: 'https://pair.example/side', parentId: 'other', index: 1 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.protectionRules = {
        held: { protect: true, noCloud: false, noCheck: false, noSearch: false },
        'only-a': { protect: true, noCloud: false, noCheck: false, noSearch: false },
        'only-b': { protect: true, noCloud: false, noCheck: false, noSearch: false },
      };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const mixed = page.locator('.duplicate-group').filter({ hasText: 'Keep page' });
    const only = page.locator('.duplicate-group').filter({ hasText: 'Only page' });
    const side = page.locator('.duplicate-group').filter({ hasText: 'Side page' });
    assert.match(await mixed.innerText(), /Cannot be moved or removed/);
    assert.match(await mixed.innerText(), /1 bookmark in this group cannot be moved or removed/);
    assert.match(await only.innerText(), /Only bookmarks that cannot be moved or removed are left/);
    assert.equal(await only.getByRole('button', { name: /Only bookmarks that cannot/ }).isDisabled(), true);
    assert.equal(await only.getByRole('checkbox', { name: 'Process this group too' }).isDisabled(), true);
    assert.equal(await mixed.locator('.bookmark-row', { hasText: 'Held page' }).getByRole('radio').isChecked(), false);
    await mixed.getByRole('checkbox', { name: 'Process this group too' }).check();
    await side.getByRole('checkbox', { name: 'Process this group too' }).check();
    await page.getByRole('button', { name: 'Confirm and process 2 selected' }).click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    const confirm = await dialog.innerText();
    assert.match(confirm, /1 bookmark of the selected bookmarks cannot be moved or removed/);
    assert.match(confirm, /Held page/);
    assert.match(confirm, /Extra page/);
    assert.match(confirm, /Side twin/);
    assert.equal(confirm.includes('Only page'), false);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    const zh = await dialog.innerText();
    assert.match(zh, /所选里有 1 条不能移动或删除/);
    assert.match(zh, /不能移动或删除/);
    assert.match(await only.innerText(), /这一组只剩不能移动或删除的书签/);
    await dialog.getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除'));
    assert.equal(await page.evaluate(() => {
      const open = window.testTree[0].children[0].children.find(item => item.id === 'open');
      const other = window.testTree[0].children[0].children.find(item => item.id === 'other');
      return open.children.map(item => item.id).sort().join(',') === 'held,keep'
        && other.children.map(item => item.id).join(',') === 'side-a';
    }), true);
    await page.locator('[data-view="activity"]').click();
    const extraRow = page.locator('#activity-list .bookmark-row', { hasText: 'Extra page' });
    await extraRow.getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已恢复'));
    const carried = await page.evaluate(() => {
      const open = window.testTree[0].children[0].children.find(item => item.id === 'open');
      const back = open.children.find(item => item.title === 'Extra page');
      return {
        back: Boolean(back),
        old: window.testData.protectionRules.extra,
        mark: back ? window.testData.protectionRules[back.id] : null,
      };
    });
    assert.equal(carried.back, true);
    assert.equal(carried.old, undefined);
    assert.equal(carried.mark, undefined);
    await page.locator('#refresh-button').click();
    await page.evaluate(() => {
      window.testData.protectionRules['side-b'] = { protect: true, noCloud: false, noCheck: false, noSearch: false };
    });
    const sideRow = page.locator('#activity-list .bookmark-row', { hasText: 'Side twin' });
    await sideRow.getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => {
      const other = window.testTree[0].children[0].children.find(item => item.id === 'other');
      return other.children.some(item => item.title === 'Side twin');
    });
    const restoredMark = await page.evaluate(() => {
      const other = window.testTree[0].children[0].children.find(item => item.id === 'other');
      const back = other.children.find(item => item.title === 'Side twin');
      return {
        ids: other.children.map(item => item.title).sort(),
        old: window.testData.protectionRules['side-b'],
        mark: back ? window.testData.protectionRules[back.id]?.protect === true : false,
      };
    });
    assert.match(await page.locator('#toast').innerText(), /已恢复/);
    assert.deepEqual(restoredMark.ids, ['Side page', 'Side twin']);
    assert.equal(restoredMark.old, undefined);
    assert.equal(restoredMark.mark, true);
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    assert.match(await page.locator('.duplicate-group').filter({ hasText: 'Side twin' }).innerText(), /不能移动或删除/);
    assert.match(await page.locator('.duplicate-group').filter({ hasText: 'Side twin' }).innerText(), /这一组只剩不能移动或删除的书签|不能移动或删除/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});


test('search results refresh after a move or removal, and undo keeps the search', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://notes.example/kept', parentId: 'shelf', index: 0, dateAdded: Date.now() + 120000 },
        { id: 'copy', title: 'Kept copy', url: 'https://notes.example/kept', parentId: 'shelf', index: 1, dateAdded: 1 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'other', title: 'Other page', url: 'https://notes.example/other', parentId: 'drawer', index: 0, dateAdded: 1 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#new-only').check();
    await page.locator('#search-input').fill('notes.example/kept');
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('Showing 1 of 3'));
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 1);
    const kept = page.locator('#library-list .bookmark-row').filter({ hasText: 'Kept page' });
    await kept.locator('.move-select').selectOption('drawer');
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('Drawer'));
    assert.equal(await page.locator('#search-input').inputValue(), 'notes.example/kept');
    assert.equal(await page.locator('#new-only').isChecked(), true);
    assert.match(await page.locator('#library-count').textContent(), /Showing 1 of 3/);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Undo' }).click();
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('Shelf'));
    assert.equal(await page.locator('#search-input').inputValue(), 'notes.example/kept');
    assert.equal(await page.locator('#new-only').isChecked(), true);
    assert.match(await page.locator('#library-count').textContent(), /Showing 1 of 3/);
    await kept.getByRole('button', { name: 'Remove bookmark' }).click();
    assert.match(await page.locator('#action-confirm').innerText(), /search and the filters stay/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('No bookmarks match that search'));
    assert.equal(await page.locator('#search-input').inputValue(), 'notes.example/kept');
    assert.equal(await page.locator('#new-only').isChecked(), true);
    assert.match(await page.locator('#library-count').textContent(), /Showing 0 of 2/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('显示 0 / 共 2'));
    assert.match(await page.locator('#toast').textContent(), /已从搜索结果里删掉/);
    await page.locator('[data-view="activity"]').click();
    assert.match(await page.locator('#activity-list').innerText(), /搜索还留着的话/);
    await page.locator('#activity-list').getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('Kept page'));
    assert.equal(await page.locator('#search-input').inputValue(), 'notes.example/kept');
    assert.equal(await page.locator('#new-only').isChecked(), true);
    assert.match(await page.locator('#library-count').textContent(), /显示 1 \/ 共 3/);
    assert.match(await page.locator('#toast').textContent(), /搜索词还在/);
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('changed view settings stay in both exports and survive clearing extension data', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://notes.example/kept?q=1&x=2', parentId: 'shelf', index: 0, dateAdded: 1700000002000 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'other', title: 'Other page', url: 'https://notes.example/other', parentId: 'drawer', index: 0, dateAdded: 1700000001000 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => { window.testDownloads = []; });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('#library-sort').selectOption('title');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#engine-google').uncheck();
    await page.locator('#engine-bing').uncheck();
    await page.locator('#engine-baidu').check();
    await page.locator('#ai-key').fill('session-only-key');
    await page.evaluate(() => {
      window.chrome.storage.local.set({
        metadata: { kept: { note: 'Keep this note', summary: 'Short summary', tags: ['guide'] } },
        profiles: [{ id: 'p1', name: 'Local', baseUrl: 'http://127.0.0.1:9/v1', model: 'mock', apiKey: 'stored-key' }],
      });
    });
    await page.waitForFunction(() => document.querySelector('[data-i18n="dataText"]').textContent.includes('不含这些笔记、摘要和标签'));
    const card = await page.locator('[data-i18n="dataText"]').innerText();
    assert.match(card, /语言、排序和搜索设置/);
    assert.match(card, /密钥不会被保存/);
    assert.match(card, /带密钥的配置整段不写入/);
    const htmlDownload = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    await page.waitForFunction(name => (document.querySelector('#toast')?.textContent || '').includes(name) && (document.querySelector('#toast')?.textContent || '').includes('可能没有保存'), htmlDownload.suggestedFilename());
    const htmlToast = await page.locator('#toast').innerText();
    assert.match(htmlToast, /书签 HTML 里有标题、网址、目录和日期，没有笔记、摘要和标签/);
    assert.match(htmlToast, /插件数据文件里有这些笔记、摘要和标签/);
    const html = readFileSync(await htmlDownload.path(), 'utf8');
    assert.equal(html.includes('Kept page'), true);
    assert.equal(html.includes('https://notes.example/kept?q=1&amp;x=2'), true);
    assert.equal(html.includes('Other page'), true);
    assert.equal(html.includes('Keep this note'), false);
    assert.equal(html.includes('Short summary'), false);
    assert.equal(html.includes('session-only-key'), false);
    assert.equal(html.includes('stored-key'), false);
    const dataDownload = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    await page.waitForFunction(name => (document.querySelector('#toast')?.textContent || '').includes(name) && (document.querySelector('#toast')?.textContent || '').includes('可能没有保存'), dataDownload.suggestedFilename());
    const payload = JSON.parse(readFileSync(await dataDownload.path(), 'utf8'));
    assert.equal(payload.metadata.kept.note, 'Keep this note');
    assert.equal(payload.metadata.kept.summary, 'Short summary');
    assert.deepEqual(payload.metadata.kept.tags, ['guide']);
    assert.equal(payload.profiles.length, 0);
    assert.equal(payload.profilesOmittedForKey, 1);
    assert.equal(JSON.stringify(payload).includes('session-only-key'), false);
    assert.equal(JSON.stringify(payload).includes('stored-key'), false);
    assert.equal(Object.hasOwn(payload, 'language'), false);
    assert.equal(Object.hasOwn(payload, 'librarySort'), false);
    assert.equal(Object.hasOwn(payload, 'searchEngines'), false);
    await page.locator('#clear-data').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('插件数据已清除'));
    const kept = await page.evaluate(() => window.chrome.storage.local.get(['language', 'librarySort', 'searchEngines', 'metadata', 'profiles']));
    assert.equal(kept.language, 'zh');
    assert.equal(kept.librarySort, 'title');
    assert.deepEqual(kept.searchEngines, ['baidu']);
    assert.deepEqual(kept.metadata, {});
    assert.equal(await page.locator('#library-sort').inputValue(), 'title');
    assert.equal(await page.locator('#engine-baidu').isChecked(), true);
    assert.equal(await page.locator('#engine-google').isChecked(), false);
    assert.equal(await page.locator('#ai-key').inputValue(), 'session-only-key');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const english = await page.locator('[data-i18n="dataText"]').innerText();
    assert.match(english, /does not include these notes, summaries or tags/);
    assert.match(english, /language, sort or search settings/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a link that did not open stays beside its folder suggestion, then both return after undo', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'home', title: 'Home page', url: 'https://pair.example/home', parentId: 'shelf', index: 0, dateAdded: 30 },
        { id: 'home-two', title: 'Home again', url: 'https://pair.example/again', parentId: 'shelf', index: 1, dateAdded: 20 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'gone', title: 'Gone page', url: 'https://pair.example/gone', parentId: 'drawer', index: 0, dateAdded: 10 },
        { id: 'hop', title: 'Hop page', url: 'https://pair.example/hop', parentId: 'drawer', index: 1, dateAdded: 9 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'drawer', index: 2, dateAdded: 8 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.checks = {
        gone: { status: 'unreachable', reason: 'timeout', checkedAt: 4 },
        hop: { status: 'redirect', checkedAt: 3 },
        open: { status: 'online', checkedAt: 2 },
      };
      window.testData.metadata = { gone: { suggestedFolderId: 'missing-folder' } };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list .bookmark-row', { hasText: 'Gone page' }).waitFor();
    const gone = await page.locator('#organize-list .bookmark-row', { hasText: 'Gone page' }).innerText();
    assert.match(gone, /Did not open/);
    assert.match(gone, /Link check: Did not open/);
    assert.match(gone, /folder suggestion, which is still here/);
    assert.match(gone, /not replaced by another suggestion/);
    assert.equal(await page.locator('#organize-list .bookmark-row', { hasText: 'Gone page' }).getByRole('button', { name: 'Move' }).count(), 0);
    assert.equal((await page.locator('#organize-list').innerText()).includes('Hop page'), false);
    assert.equal((await page.locator('#organize-list').innerText()).includes('Open page'), false);
    assert.equal(await page.locator('#suggestion-count').textContent(), '3');
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Gone page' }).waitFor();
    const inboxGone = await page.locator('#inbox-list .bookmark-row', { hasText: 'Gone page' }).innerText();
    assert.match(inboxGone, /Folder suggestion/);
    assert.match(inboxGone, /Did not open/);
    assert.doesNotMatch(inboxGone, /Link to review/);
    const inboxHop = await page.locator('#inbox-list .bookmark-row', { hasText: 'Hop page' }).innerText();
    assert.match(inboxHop, /Redirected/);
    assert.match(inboxHop, /not a link that did not open/);
    assert.doesNotMatch(inboxHop, /Did not open/);
    assert.equal((await page.locator('#inbox-list').innerText()).includes('Open page'), false);
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name: 'Did not open', exact: true }).click();
    const listed = await page.locator('#health-list').innerText();
    assert.match(listed, /Gone page/);
    assert.doesNotMatch(listed, /Hop page/);
    await page.locator('#health-list .bookmark-row', { hasText: 'Gone page' }).getByRole('button', { name: 'Remove bookmark' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Folder suggestions refresh from the bookmarks that remain: 4'));
    assert.match(await page.locator('#check-progress').innerText(), /This one is no longer included/);
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => document.querySelector('#suggestion-count')?.textContent === '4');
    assert.equal((await page.locator('#organize-list').innerText()).includes('Gone page'), false);
    const refreshedHome = await page.locator('#organize-list .bookmark-row', { hasText: 'Home page' }).innerText();
    assert.match(refreshedHome, /Bookmarks bar \/ Drawer/);
    const refreshedHop = await page.locator('#organize-list .bookmark-row', { hasText: 'Hop page' }).innerText();
    assert.match(refreshedHop, /Redirected/);
    assert.match(refreshedHop, /not a link that did not open/);
    assert.doesNotMatch(refreshedHop, /Did not open/);
    await page.locator('[data-view="activity"]').click();
    await page.getByRole('button', { name: 'Restore' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('The earlier link result stays with it'));
    assert.match(await page.locator('#check-progress').innerText(), /Folder suggestions: 3/);
    assert.match(await page.locator('#check-progress').innerText(), /This one is suggested again/);
    const restored = await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const drawer = bar.children.find(item => item.id === 'drawer');
      const bookmark = drawer.children.find(item => item.title === 'Gone page');
      return { id: bookmark?.id, status: window.testData.checks[bookmark?.id]?.status, old: window.testData.checks.gone };
    });
    assert.equal(restored.status, 'unreachable');
    assert.equal(restored.old, undefined);
    assert.notEqual(restored.id, 'gone');
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list .bookmark-row', { hasText: 'Gone page' }).waitFor();
    const restoredRow = await page.locator('#organize-list .bookmark-row', { hasText: 'Gone page' }).innerText();
    assert.match(restoredRow, /Did not open/);
    assert.match(restoredRow, /not replaced by another suggestion/);
    assert.equal(await page.locator('#suggestion-count').textContent(), '3');
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name: 'Did not open', exact: true }).click();
    assert.match(await page.locator('#health-list').innerText(), /Gone page/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="organize"]').click();
    const zhGone = await page.locator('#organize-list .bookmark-row', { hasText: 'Gone page' }).innerText();
    assert.match(zhGone, /打不开/);
    assert.match(zhGone, /这和目录建议是分开的，建议还在/);
    assert.match(zhGone, /不换成别的建议/);
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name: '发生了跳转', exact: true }).click();
    const zhHop = await page.locator('#health-list .bookmark-row', { hasText: 'Hop page' }).innerText();
    assert.match(zhHop, /发生了跳转/);
    assert.doesNotMatch(zhHop, /打不开/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a noted bookmark stays in review, follows a move, and leaves with cleared data', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://notes.example/kept', parentId: 'shelf', index: 0, dateAdded: 40 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'plain', title: 'Plain page', url: 'https://notes.example/plain', parentId: 'drawer', index: 0, dateAdded: 30 },
        { id: 'also', title: 'Also page', url: 'https://notes.example/also', parentId: 'drawer', index: 1, dateAdded: 20 },
        { id: 'fresh', title: 'Fresh page', url: 'https://other.example/fresh', parentId: 'drawer', index: 2, dateAdded: Date.now() },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.metadata = { kept: { note: 'violet shelf note', tags: ['violet'], summary: 'short shelf line' } };
      window.testData.newBookmarksSince = 1000;
    });
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('4'));
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' }).waitFor();
    const kept = await page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' }).innerText();
    assert.match(kept, /笔记: violet shelf note/);
    assert.match(kept, /violet/);
    assert.match(kept, /目录建议/);
    assert.match(kept, /Drawer/);
    const fresh = await page.locator('#inbox-list .bookmark-row', { hasText: 'Fresh page' }).innerText();
    assert.match(fresh, /新书签/);
    assert.doesNotMatch(fresh, /笔记/);
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' }).getByRole('button', { name: '移到这里' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('笔记和标签还跟着这条'));
    const followed = await page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' }).innerText();
    assert.match(followed, /笔记: violet shelf note/);
    assert.match(followed, /Drawer/);
    assert.match(followed, /violet/);
    assert.match(followed, /笔记和标签还跟着这条/);
    assert.doesNotMatch(followed, /目录建议/);
    const moved = await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const drawer = bar.children.find(item => item.id === 'drawer');
      const node = drawer.children.find(item => item.title === 'Kept page');
      return { parent: node?.parentId, note: window.testData.metadata.kept.note, tags: window.testData.metadata.kept.tags };
    });
    assert.equal(moved.parent, 'drawer');
    assert.equal(moved.note, 'violet shelf note');
    assert.deepEqual(moved.tags, ['violet']);
    await page.locator('#inbox-filter-new').evaluate(node => { node.checked = true; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#inbox-filter-suggestions').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#inbox-filter-links').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('details.fold').filter({ has: page.locator('#inbox-template-name') }).evaluate(node => { node.open = true; });
    await page.locator('#inbox-template-name').fill('Only fresh');
    await page.locator('#save-inbox-template').click();
    await page.waitForFunction(() => document.querySelector('#inbox-template-select option:checked')?.textContent === 'Only fresh');
    await page.waitForFunction(() => !(document.querySelector('#inbox-list')?.textContent || '').includes('Kept page'));
    assert.match(await page.locator('#inbox-list').innerText(), /Fresh page/);
    assert.equal((await page.evaluate(() => window.testData.metadata.kept.note)), 'violet shelf note');
    await page.locator('#inbox-template-select').selectOption('builtin-all');
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' }).waitFor();
    assert.match(await page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' }).innerText(), /笔记: violet shelf note/);
    await page.locator('#scope-select').selectOption('shelf');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('0'));
    assert.equal((await page.locator('#inbox-list').innerText()).includes('Kept page'), false);
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' }).waitFor();
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const english = await page.locator('#inbox-list .bookmark-row', { hasText: 'Kept page' }).innerText();
    assert.match(english, /Note: violet shelf note/);
    assert.match(english, /violet/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#clear-data').click();
    const dialog = await page.locator('#action-confirm').innerText();
    assert.match(dialog, /1 note/);
    assert.match(dialog, /1 tag set/);
    assert.match(dialog, /1 saved review view/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Extension data is cleared'));
    const after = await page.evaluate(() => ({ metadata: window.testData.metadata, views: window.testData.reviewTemplates }));
    assert.deepEqual(after.metadata, {});
    assert.deepEqual(after.views, []);
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Fresh page' }).waitFor();
    const cleared = await page.locator('#inbox-list').innerText();
    assert.doesNotMatch(cleared, /violet shelf note/);
    assert.doesNotMatch(cleared, /Kept page/);
    assert.match(cleared, /Fresh page/);
    const stillMoved = await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'drawer').children.some(item => item.title === 'Kept page'));
    assert.equal(stillMoved, true);
    assert.deepEqual(errors, []);
    assert.equal(requests.filter(url => !url.includes('127.0.0.1')).length, 0);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an imported empty folder is listed, deleted, and restored at the same depth', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: '1', index: 0, dateAdded: 1 },
      { id: 'old-empty', title: 'Drawer', parentId: '1', index: 1, children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => { window.testRequests = window.testRequests || []; });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push(
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: '1', index: 2, dateAdded: Date.now() },
        { id: 'drawer-2', title: 'Drawer', parentId: '1', index: 3, children: [
          { id: 'inner-empty', title: 'Drawer', parentId: 'drawer-2', index: 0, children: [] },
        ] },
        { id: 'drawer-3', title: 'Drawer', parentId: '1', index: 4, children: [] },
      );
      window.emitBookmark('imported');
    });
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /新增 1 条/);
    assert.match(notice, /现在一共 2 条/);
    assert.match(notice, /同名目录有 1 个，会并排留下/);
    assert.match(notice, /这次新增的空目录有 3 个/);
    assert.match(notice, /其中 1 个名字和旁边的空目录一样/);
    assert.match(notice, /整理建议里会分开列出/);
    await page.locator('[data-view="organize"]').click();
    const list = page.locator('#empty-folder-list');
    await list.getByText('Drawer', { exact: true }).first().waitFor();
    assert.equal(await list.locator('.bookmark-row').count(), 4);
    const imported = list.locator('.bookmark-row').filter({ hasText: 'Bookmarks bar / Drawer' }).filter({ hasNotText: 'Drawer / Drawer' }).nth(1);
    assert.match(await imported.innerText(), /这个名字旁边还有 2 个空目录/);
    assert.match(await imported.innerText(), /删掉的是这一行/);
    await imported.getByRole('button', { name: '删除空目录' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除 2 个空目录'));
    const deleted = await page.locator('#toast').innerText();
    assert.match(deleted, /里面 1 个一起删了/);
    assert.match(deleted, /整理建议里还列出 2 个/);
    assert.equal(await list.locator('.bookmark-row').count(), 2);
    await page.locator('[data-view="activity"]').click();
    const row = page.locator('#activity-list .bookmark-row').filter({ hasText: 'Bookmarks bar / Drawer' }).first();
    await row.getByRole('button', { name: '放回目录' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('放回 2 层'));
    const restored = await page.locator('#toast').innerText();
    assert.match(restored, /和删掉时的层级一样/);
    assert.match(restored, /整理建议里现在列出 4 个/);
    const shape = await page.evaluate(() => window.testTree[0].children[0].children.map(item => item.title + ':' + (item.children || []).map(child => child.title || child.url).join(',')));
    assert.equal(shape.filter(item => item.startsWith('Drawer:Drawer')).length, 1);
    assert.equal(shape.filter(item => item === 'Drawer:').length, 2);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="library"]').click();
    const english = await page.locator('#import-notice').innerText();
    assert.match(english, /1 empty folder was added/);
    assert.match(english, /1 name matches an empty folder beside it/);
    assert.match(english, /Organize lists them apart/);
    await page.locator('[data-view="organize"]').click();
    assert.match(await page.locator('#empty-folder-list').innerText(), /empty folders with this name sit beside this row/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('clearing data leaves the index empty, and a rebuild counts what is left to send', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'kept', title: 'Kept page', url: 'https://notes.example/kept', parentId: '1', index: 0 },
      { id: 'plain', title: 'Plain page', url: 'https://notes.example/plain', parentId: '1', index: 1 },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    const kept = page.locator('#library-list .bookmark-row', { hasText: 'Kept page' });
    await kept.getByRole('button', { name: 'Add note', exact: true }).click();
    await page.locator('[data-note-editor="kept"] textarea').fill('orchid-mark only in the note');
    await page.locator('[data-note-editor="kept"]').getByRole('button', { name: 'Save note' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('does not include this note'));
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#embedding-model').fill('embedding-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#build-index').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Index finished'));
    const built = await page.locator('#semantic-status').textContent();
    assert.match(built, /Looked at 2 of 2/);
    assert.match(built, /Newly saved 2 in total/);
    assert.match(built, /Everything in this pass has been looked at/);
    assert.match(built, /This model has 2 saved rows|Newly saved 2 in total/);
    const indexBodies = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/embeddings')).map(item => String(item.body || '')));
    assert.equal(indexBodies.some(body => body.includes('orchid-mark')), false);
    assert.equal(indexBodies.some(body => body.includes('Kept page')), true);
    await page.locator('#clear-data').click();
    const clearDialog = await page.locator('#action-confirm').innerText();
    assert.match(clearDialog, /1 note/);
    assert.match(clearDialog, /2 search-by-meaning vectors/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('笔记 1 条'));
    assert.match(await page.locator('#action-confirm').innerText(), /按意思找的向量 2 条/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('本地向量索引也清掉了'));
    assert.match(await page.locator('#semantic-status').textContent(), /需要重新建立索引/);
    const afterClear = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('bookmark-companion-semantic-index');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      const count = await new Promise((resolve, reject) => {
        const tx = db.transaction('records', 'readonly');
        const request = tx.objectStore('records').count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return { count, note: window.testData.metadata?.kept?.note || '' };
    });
    assert.equal(afterClear.count, 0);
    assert.equal(afterClear.note, '');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Extension data is cleared'));
    assert.match(await page.locator('#semantic-status').textContent(), /needs a new index/);
    const beforeRebuild = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/embeddings')).length);
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#build-index').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Index finished'));
    const rebuilt = await page.locator('#semantic-status').textContent();
    assert.match(rebuilt, /Looked at 2 of 2/);
    assert.match(rebuilt, /2 still to look at|Everything in this pass has been looked at/);
    assert.match(rebuilt, /This model has 2 saved rows|Newly saved 2 in total/);
    const rebuiltBodies = await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/embeddings')).slice(-2).map(item => String(item.body || '')));
    assert.equal(rebuiltBodies.some(body => body.includes('orchid-mark')), false);
    assert.ok((await page.evaluate(() => window.testRequests.filter(item => String(item.url).includes('/embeddings')).length)) > beforeRebuild);
    await page.evaluate(() => { window.testTree[0].children[0].children.find(item => item.id === 'kept').title = 'Kept page edited'; });
    await page.locator('#semantic-query').fill('kept');
    await page.locator('#semantic-search').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('added or edited'));
    const stale = await page.locator('#semantic-status').textContent();
    assert.match(stale, /bookmark search above can still match/);
    assert.match(stale, /A note you wrote is not in an index request/);
    assert.match(stale, /1 still to look at|1 of 2 indexable/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('还没重建索引'));
    assert.match(await page.locator('#semantic-status').textContent(), /你写的笔记不在索引请求里/);
    assert.match(await page.locator('#semantic-status').textContent(), /上面的书签搜索仍能/);
    const queryBodies = await page.evaluate(() => window.testRequests.filter(item => String(item.body || '').includes('orchid-mark')).length);
    assert.equal(queryBodies, 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('keyboard select, invert and the batch confirm stay in one focus loop', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
    {id:'shelf',title:'Shelf',parentId:'1',children:[
      {id:'kept',title:'Kept page',url:'https://pair.example/kept',parentId:'shelf',index:0},
      {id:'held',title:'Held page',url:'https://pair.example/held',parentId:'shelf',index:1},
      {id:'side',title:'Side page',url:'https://pair.example/side',parentId:'shelf',index:2}
    ]},
    {id:'drawer',title:'Drawer',parentId:'1',children:[
      {id:'plain',title:'Plain page',url:'https://pair.example/plain',parentId:'drawer',index:0}
    ]}
  ]}]}];
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#organize-list input[type="checkbox"]').length === 1);
    const status = page.locator('#suggestion-selection');
    assert.equal(await status.getAttribute('role'), 'status');
    assert.equal(await status.getAttribute('aria-live'), 'polite');
    await page.locator('#select-suggestions').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection')?.textContent || '') === '1 of 1 selected in this filter · 1 listed');
    const firstBox = page.locator('#organize-list input[type="checkbox"]').first();
    assert.equal(await firstBox.evaluate(node => document.activeElement === node), true);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#organize-list input[type="checkbox"]')].every(box => box.checked)), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('#organize-list .bookmark-row').first().getByRole('button', { name: 'Move here' }).evaluate(node => document.activeElement === node), true);
    await page.locator('#invert-suggestions').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection')?.textContent || '') === '0 of 1 selected in this filter · 1 listed');
    assert.equal(await firstBox.evaluate(node => document.activeElement === node), true);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#organize-list input[type="checkbox"]')].every(box => !box.checked)), true);
    await page.keyboard.press('Space');
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection')?.textContent || '') === '1 of 1 selected in this filter · 1 listed');
    await page.locator('#apply-suggestions').focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /Move 1 bookmark/);
    assert.equal(await dialog.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Continue' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Continue' }).evaluate(node => document.activeElement === node), true);
    assert.equal(await page.evaluate(() => document.getElementById('action-confirm').contains(document.activeElement)), true);
    await page.evaluate(() => document.querySelector('#language-toggle').focus());
    assert.equal(await dialog.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Not now' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Continue' }).evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm h2')?.textContent || '').includes('移动'));
    assert.match(await status.textContent(), /已选 1 \/ 这个筛选共 1 条建议/);
    assert.match(await status.textContent(), /已列出 1/);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#apply-suggestions').evaluate(node => document.activeElement === node), true);
    const parents = await page.evaluate(() => {
      const found = {};
      (function walk(node){ if (node.url) found[node.id] = node.parentId; for (const child of node.children || []) walk(child); })(window.testTree[0]);
      return found;
    });
    assert.equal(parents.plain, 'drawer');
    assert.equal(parents.kept, 'shelf');
    await page.locator('#clear-suggestions').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (document.querySelector('#suggestion-selection')?.textContent || '').startsWith('已选 0'));
    assert.equal(await firstBox.evaluate(node => document.activeElement === node && node.checked === false), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an import updates the other page, waits out its confirm, and rewrites in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
      {id:'shelf',title:'Shelf',parentId:'1',children:[
        {id:'kept',title:'Kept page',url:'https://pair.example/kept',parentId:'shelf',index:0,dateAdded:Date.now()-5000}
      ]},
      {id:'drawer',title:'Drawer',parentId:'1',children:[]}
    ]}]}];
    const shared = { data: {}, tree };
    await context.exposeBinding('__bcRead', () => structuredClone(shared.data));
    await context.exposeBinding('__bcWrite', async (_source, values) => {
      const before = structuredClone(shared.data);
      Object.assign(shared.data, structuredClone(values));
      const changes = {};
      for (const key of Object.keys(values)) changes[key] = { oldValue: before[key], newValue: shared.data[key] };
      for (const other of context.pages()) {
        other.evaluate(next => {
          for (const listener of window.storageListeners || []) listener(next, 'local');
        }, changes).catch(() => {});
      }
      return true;
    });
    await context.exposeBinding('__bcTree', () => structuredClone(shared.tree));
    await context.exposeBinding('__bcImport', async () => {
      for (const page of context.pages()) {
        await page.evaluate(() => window.emitBookmark('import-began'));
      }
      const shelf = shared.tree[0].children[0].children[0];
      const drawer = shared.tree[0].children[0].children[1];
      shelf.children.push({ id: 'brought', title: 'Brought page', url: 'https://pair.example/brought', parentId: 'shelf', index: shelf.children.length, dateAdded: Date.now() });
      drawer.children.push({ id: 'side', title: 'Side page', url: 'https://pair.example/kept', parentId: 'drawer', index: drawer.children.length, dateAdded: Date.now() });
      drawer.children.push({ id: 'blank', title: 'Blank shelf', parentId: 'drawer', index: drawer.children.length, children: [] });
      for (const page of context.pages()) {
        await page.evaluate(() => window.emitBookmark('changed'));
      }
      await new Promise(resolve => setTimeout(resolve, 700));
      for (const page of context.pages()) {
        await page.evaluate(() => window.emitBookmark('imported'));
      }
      return true;
    });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.chrome.storage.local = {
        get: async keys => {
          const source = await window.__bcRead();
          if (typeof keys === 'string') return keys in source ? { [keys]: source[keys] } : {};
          if (Array.isArray(keys)) return Object.fromEntries(keys.filter(key => key in source).map(key => [key, source[key]]));
          return { ...keys, ...source };
        },
        set: async values => { await window.__bcWrite(values); },
      };
      window.chrome.bookmarks.getTree = async () => window.__bcTree();
      const listeners = window.storageListeners || [];
      const original = window.chrome.storage.onChanged.addListener.bind(window.chrome.storage.onChanged);
      window.chrome.storage.onChanged.addListener = listener => { listeners.push(listener); original(listener); };
      window.storageListeners = listeners;
    });
    const pageA = await context.newPage();
    installPageDialog(pageA);
    const pageB = await context.newPage();
    installPageDialog(pageB);
    const errors = [];
    for (const page of [pageA, pageB]) page.on('pageerror', error => errors.push(error.message));
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    await pageA.goto(url);
    await pageB.goto(url);
    await pageA.locator('#grant-bookmarks').click();
    await pageB.locator('#grant-bookmarks').click();
    await pageA.locator('#workspace').waitFor({ state: 'visible' });
    await pageB.locator('#workspace').waitFor({ state: 'visible' });
    await pageB.locator('[data-view="settings"]').click();
    await pageB.locator('#revoke-bookmarks').click();
    await pageB.locator('#action-confirm').waitFor();
    const confirmText = await pageB.locator('#action-confirm').innerText();
    await pageA.evaluate(() => window.__bcImport());
    await pageA.locator('#import-notice').waitFor();
    const importing = await pageA.locator('#import-notice').innerText();
    assert.match(importing, /2 added/);
    assert.match(importing, /The library now has 3/);
    assert.match(importing, /1 address already existed/);
    assert.match(importing, /1 empty folder was added/);
    assert.match(importing, /This scope, “All bookmarks”/);
    assert.match(importing, /includes 2 bookmarks added just now/);
    assert.match(importing, /Duplicate groups here: 1/);
    assert.equal(await pageB.locator('#action-confirm').count(), 1);
    assert.equal(await pageB.locator('#action-confirm').innerText(), confirmText);
    assert.equal(await pageB.locator('#library-count').innerText().then(text => text.includes('3')), false);
    await pageB.locator('#action-confirm').getByRole('button', { name: 'Not now' }).click();
    await pageB.locator('[data-view="library"]').click();
    await pageB.locator('#library-list').getByText('Brought page').waitFor();
    await pageB.locator('#import-notice').waitFor();
    const other = await pageB.locator('#import-notice').innerText();
    assert.match(other, /2 added/);
    assert.match(other, /The library now has 3/);
    assert.match(other, /Review does not mark them New/);
    assert.match(await pageB.locator('#library-count').innerText(), /3 bookmarks/);
    assert.match(await pageB.locator('#library-list').innerText(), /Brought page/);
    assert.match(await pageB.locator('#library-list').innerText(), /Side page/);
    const shelfValue = await pageA.locator('#scope-select option', { hasText: 'Shelf' }).first().getAttribute('value');
    await pageA.locator('#scope-select').selectOption(shelfValue);
    await pageA.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('Shelf'));
    const shelfNotice = await pageA.locator('#import-notice').innerText();
    assert.match(shelfNotice, /includes 1 bookmark added just now/);
    assert.match(shelfNotice, /1 address already existed/);
    await pageB.locator('#language-toggle').click();
    await pageA.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('导入结束'));
    await pageB.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('导入结束'));
    const chineseA = await pageA.locator('#import-notice').innerText();
    const chineseB = await pageB.locator('#import-notice').innerText();
    assert.match(chineseA, /新增 2 条/);
    assert.match(chineseA, /现在一共 3 条/);
    assert.match(chineseA, /当前范围「Shelf」里有这次新增的 1 条/);
    assert.match(chineseB, /新增 2 条/);
    assert.match(chineseB, /现在一共 3 条/);
    assert.match(chineseB, /待处理里这 2 条标成新书签/);
    await pageA.locator('#language-toggle').click();
    await pageA.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('Import finished'));
    await pageB.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('Import finished'));
    const stored = await pageA.evaluate(async () => window.chrome.storage.local.get('importReport'));
    assert.equal(JSON.stringify(stored).includes('Brought page'), false);
    assert.equal(JSON.stringify(stored).includes('pair.example'), false);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a partial note stays beside the import count, and a full store does not roll the import back', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: Date.now() - 5000 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.metadata = { kept: { note: 'kept note', tags: ['maple', 4] } };
      window.testData.checks = { kept: { status: 'online', httpStatus: 200, checkedAt: 'not-a-time' } };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const host = new URL(request.url()).hostname;
      if (host !== '127.0.0.1' && host !== 'localhost') errors.push(request.url());
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#storage-notice').waitFor();
    const before = await page.locator('#storage-notice').innerText();
    assert.match(before, /1 saved note had a field/);
    assert.match(before, /1 saved check is missing when it was checked/);
    assert.equal((await page.locator('#library-count').innerText()).includes('could not be read'), false);
    assert.match(await page.locator('#library-list').innerText(), /kept note/);
    await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children[0];
      shelf.children.push({ id: 'brought', title: 'Brought page', url: 'https://pair.example/brought', parentId: 'shelf', index: 1, dateAdded: Date.now() });
      shelf.children.push({ id: 'side', title: 'Side page', url: 'https://pair.example/side', parentId: 'shelf', index: 2, dateAdded: Date.now() });
      shelf.children.push({ id: 'blank', title: 'Blank shelf', parentId: 'shelf', index: 3, children: [] });
      window.emitBookmark('imported');
    });
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /Import finished/);
    assert.match(notice, /2 added/);
    assert.match(notice, /The library now has 3/);
    assert.match(notice, /1 empty folder was added/);
    assert.match(notice, /Those 2 are marked New/);
    const after = await page.locator('#storage-notice').innerText();
    assert.match(after, /1 saved note had a field/);
    assert.equal(notice.includes('could not be read'), false);
    assert.equal(after.includes('2 added'), false);
    assert.match(await page.locator('#library-count').innerText(), /3 bookmarks/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('导入结束'));
    await page.waitForFunction(() => (document.querySelector('#storage-notice')?.textContent || '').includes('字段读不全'));
    const chineseImport = await page.locator('#import-notice').innerText();
    const chineseStored = await page.locator('#storage-notice').innerText();
    assert.match(chineseImport, /新增 2 条/);
    assert.match(chineseImport, /现在一共 3 条/);
    assert.match(chineseImport, /这次新增的空目录有 1 个/);
    assert.match(chineseStored, /1 条笔记有字段读不全/);
    assert.match(chineseStored, /1 条检查记录缺了检查时间/);
    assert.equal(chineseImport.includes('读不全'), false);
    assert.equal(chineseStored.includes('新增 2 条'), false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('Import finished'));
    await page.evaluate(() => {
      window.chrome.storage.local.set = async () => {
        const error = new Error('quota');
        error.name = 'QuotaExceededError';
        throw error;
      };
      window.emitBookmark('import-began');
      const shelf = window.testTree[0].children[0].children[0];
      shelf.children.push({ id: 'later', title: 'Later page', url: 'https://pair.example/later', parentId: 'shelf', index: shelf.children.length, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('nearly full'));
    const failed = await page.locator('#toast').innerText();
    assert.match(failed, /import line was not saved/);
    assert.match(failed, /were not rolled back/);
    assert.match(await page.locator('#import-notice').innerText(), /1 added/);
    assert.match(await page.locator('#import-notice').innerText(), /The library now has 4/);
    assert.match(await page.locator('#library-list').innerText(), /Later page/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children[0].children.some(item => item.id === 'later')), true);
    const stored = await page.evaluate(async () => window.chrome.storage.local.get('importReport'));
    assert.equal(JSON.stringify(stored).includes('Later page'), false);
    assert.equal(JSON.stringify(stored).includes('pair.example'), false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    const probe = await page.evaluate(() => ({
      toast: document.querySelector('#toast')?.textContent || '',
      hidden: document.querySelector('#toast')?.hidden,
      failure: document.querySelector('#toast')?.dataset.storageFailure || '',
      lang: document.documentElement.lang,
    }));
    if (!probe.toast.includes('快满了')) throw new Error(JSON.stringify(probe));
    const chineseFail = await page.locator('#toast').innerText();
    assert.match(chineseFail, /导入说明没有写上/);
    assert.match(chineseFail, /没有撤回/);
    assert.match(await page.locator('#import-notice').innerText(), /新增 1 条/);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an address-bar search opens in the library and follows the reminder setting', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(() => {
      let granted = true;
      const data = { language: 'en', searchEnabled: false, searchEngines: ['google', 'bing'] };
      const tree = [{id:'0',title:'',children:[{id:'1',title:'Bookmarks bar',parentId:'0',children:[
        {id:'shelf',title:'Shelf',parentId:'1',children:[
          {id:'kept',title:'Kept page',url:'https://pair.example/kept',parentId:'shelf',index:0,dateAdded:Date.now()-5000}
        ]},
        {id:'drawer',title:'Drawer',parentId:'1',children:[]}
      ]}]}];
      function locate(id, node = tree[0]) { if (node.id === id) return node; for (const child of node.children || []) { const found = locate(id, child); if (found) return found; } }
      const bookmarkListeners = new Map();
      window.testData = data;
      window.emitBookmark = type => { for (const listener of bookmarkListeners.get(type) || []) listener(); };
      const event = type => ({ addListener(listener){ if (!bookmarkListeners.has(type)) bookmarkListeners.set(type, []); bookmarkListeners.get(type).push(listener); } });
      window.chrome = {
        runtime: { getManifest: () => ({ version: '9.9.9' }), getURL: path => path },
        i18n: { getUILanguage: () => 'en' },
        permissions: {
          contains: async query => {
            if (query?.permissions) return query.permissions.every(item => item === 'bookmarks' ? granted : (window.testPermissions || []).includes(item));
            if (query?.origins) return query.origins.every(item => (window.testOrigins || []).includes(item));
            return granted;
          },
          getAll: async () => ({ permissions: granted ? ['bookmarks', 'scripting'] : [], origins: window.testOrigins || [] }),
          request: async query => {
            window.testPermissions = [...new Set([...(window.testPermissions || []), ...(query?.permissions || [])])];
            window.testOrigins = [...new Set([...(window.testOrigins || []), ...(query?.origins || [])])];
            if ((query?.permissions || []).includes('bookmarks')) granted = true;
            return true;
          },
          remove: async () => true
        },
        storage: {
          local: {
            get: async keys => {
              if (typeof keys === 'string') return keys in data ? { [keys]: data[keys] } : {};
              if (Array.isArray(keys)) return Object.fromEntries(keys.filter(key => key in data).map(key => [key, data[key]]));
              return { ...keys, ...data };
            },
            set: async values => Object.assign(data, structuredClone(values)),
            remove: async () => {}
          },
          onChanged: { addListener(){} }
        },
        bookmarks: {
          onCreated: event('created'), onChanged: event('changed'), onMoved: event('moved'), onRemoved: event('removed'),
          onImportBegan: event('import-began'), onImportEnded: event('imported'),
          getTree: async () => structuredClone(tree),
          getSubTree: async id => [structuredClone(locate(id))],
          get: async id => [structuredClone(locate(id))],
          getChildren: async id => structuredClone(locate(id).children || [])
        },
        scripting: {
          getRegisteredContentScripts: async () => window.testContentScripts || [],
          registerContentScripts: async scripts => { window.testContentScripts = scripts; },
          unregisterContentScripts: async () => { window.testContentScripts = []; }
        }
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html?q=Kept`);
    await page.locator('#search-input').waitFor();
    await page.waitForFunction(() => (document.querySelector('#search-input')?.value || '') === 'Kept');
    await page.getByText('Kept page', { exact: true }).first().waitFor();
    assert.match(await page.locator('#library-list').innerText(), /Kept page/);
    assert.doesNotMatch(await page.locator('#library-list').innerText(), /No bookmarks match/);
    await page.locator('#search-input').fill('');
    await page.waitForFunction(() => !(document.querySelector('#search-input')?.value || '').trim());
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => (document.querySelector('#search-input')?.value || '') === 'Kept');
    await page.getByText('Kept page', { exact: true }).first().waitFor();
    assert.match(await page.locator('#search-scope-hint').innerText(), /Search-page reminders are off, matching Settings/);
    assert.match(await page.locator('#search-scope-hint').innerText(), /Titles, addresses, folders, notes, summaries and tags/);
    await page.goto(`http://127.0.0.1:${port}/index.html?q=zzzz-no-match`);
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('No bookmarks match'));
    assert.equal(await page.locator('#search-input').inputValue(), 'zzzz-no-match');
    const emptyOff = await page.locator('#library-list').innerText();
    assert.match(emptyOff, /stays in the library only/);
    assert.match(emptyOff, /Search-page reminders are off, matching Settings/);
    assert.match(emptyOff, /titles, addresses, folders, notes, summaries and tags/);
    await page.locator('[data-view="settings"]').click();
    assert.match(await page.locator('#permission-status').innerText(), /Search-page reminders: off/);
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    assert.equal(await page.locator('#toggle-search').textContent(), 'Enable search reminders');
    await page.locator('#toggle-search').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#permission-status')?.innerText || '').includes('Search-page reminders: on'));
    assert.match(await page.locator('#toggle-search').textContent(), /turn off/);
    await page.locator('#refresh-button').click();
    await page.waitForFunction(() => (document.querySelector('#permission-status')?.innerText || '').includes('Search-page reminders: on'));
    assert.equal(await page.evaluate(() => window.testData.searchEnabled), true);
    await page.locator('[data-view="library"]').click();
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('Search-page reminders are on, matching Settings'));
    assert.match(await page.locator('#search-scope-hint').innerText(), /Search-page reminders are on, matching Settings/);
    assert.equal(await page.locator('#search-input').inputValue(), 'zzzz-no-match');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    const chineseEmpty = await page.locator('#library-list').innerText();
    assert.match(chineseEmpty, /没有找到匹配的书签/);
    assert.match(chineseEmpty, /中间缺字的结果只留在库里/);
    assert.match(chineseEmpty, /搜索页提醒开着，和设置里一致/);
    assert.match(await page.locator('#search-scope-hint').innerText(), /搜索页提醒开着，和设置里一致/);
    assert.match(await page.locator('#search-scope-hint').innerText(), /标题、网址、目录、笔记、摘要和标签/);
    assert.equal(await page.locator('#search-input').inputValue(), 'zzzz-no-match');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.waitForFunction(() => (document.querySelector('#permission-status')?.innerText || '').includes('搜索页提醒：已开启'));
    assert.match(await page.locator('#toggle-search').textContent(), /已开启/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.match(await page.locator('#permission-status').innerText(), /Search-page reminders: on/);
    await page.locator('#toggle-search').click();
    await page.waitForFunction(() => (document.querySelector('#permission-status')?.innerText || '').includes('Search-page reminders: off'));
    await page.locator('[data-view="library"]').click();
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('Search-page reminders are off, matching Settings'));
    assert.match(await page.locator('#search-scope-hint').innerText(), /Search-page reminders are off, matching Settings/);
    assert.equal(await page.locator('#search-input').inputValue(), 'zzzz-no-match');
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an import into a protected same-named folder keeps the old rule and does not protect the new folder', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: '1', index: 0, dateAdded: 1 },
      { id: 'shelf', title: 'Shelf', parentId: '1', index: 1, children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => { window.testRequests = window.testRequests || []; });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('shelf');
    await page.locator('#rule-protect').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('已保存'));
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      bar.children.push(
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'shelf', index: 0, dateAdded: Date.now() },
        { id: 'shelf-2', title: 'Shelf', parentId: '1', index: 2, children: [] },
        { id: 'drawer', title: 'Drawer', parentId: '1', index: 3, children: [
          { id: 'open-page', title: 'Open page', url: 'https://pair.example/open', parentId: 'drawer', index: 0, dateAdded: Date.now() },
        ] },
      );
      window.emitBookmark('imported');
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /新增 2 条/);
    assert.match(notice, /同名目录有 1 个，会并排留下/);
    assert.match(notice, /新书签不会自动受保护/);
    assert.match(notice, /这个范围里 1 条落在已有规则的目录里/);
    assert.match(notice, /新目录自己没有规则/);
    assert.match(notice, /目录规则还是 1 条，和导入前一样/);
    await page.locator('#search-input').fill('Shelf');
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('同名目录并排'));
    const rows = page.locator('#library-list .bookmark-row');
    const oldShelf = rows.filter({ hasText: 'Bookmarks bar / Shelf' }).filter({ hasText: '不能移动或删除' }).first();
    const newShelf = rows.filter({ hasText: 'Bookmarks bar / Shelf' }).filter({ hasNotText: '不能移动或删除' }).first();
    assert.match(await oldShelf.innerText(), /同名目录并排/);
    assert.match(await oldShelf.innerText(), /这一行是「Bookmarks bar \/ Shelf」/);
    assert.match(await newShelf.innerText(), /同名目录并排/);
    assert.doesNotMatch(await newShelf.innerText(), /不能移动或删除/);
    await page.locator('#search-input').fill('page');
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('Fresh page'));
    const fresh = page.locator('#library-list .bookmark-row', { hasText: 'Fresh page' });
    const open = page.locator('#library-list .bookmark-row', { hasText: 'Open page' });
    assert.match(await fresh.innerText(), /不能移动或删除/);
    assert.doesNotMatch(await open.innerText(), /不能移动或删除/);
    await page.locator('#search-input').fill('');
    await page.locator('[data-view="organize"]').click();
    const emptyRows = page.locator('#empty-folder-list .bookmark-row').filter({ hasText: 'Bookmarks bar / Shelf' });
    await emptyRows.first().waitFor();
    const locked = emptyRows.filter({ hasText: '不能移动或删除' });
    const plain = emptyRows.filter({ hasNotText: '不能移动或删除' });
    assert.equal(await locked.count(), 1);
    assert.equal(await plain.count(), 1);
    await locked.getByRole('button', { name: '删除空目录' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('所以没有删'));
    assert.match(await page.locator('#toast').innerText(), /这个目录现在不能移动或删除，所以没有删/);
    assert.equal(await page.evaluate(() => window.testData.protectionRules.shelf?.protect === true), true);
    await plain.getByRole('button', { name: '删除空目录' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('没有自己的规则'));
    assert.match(await page.locator('#toast').innerText(), /删掉的这些目录没有自己的规则/);
    assert.equal(await page.evaluate(() => window.testData.protectionRules.shelf?.protect === true), true);
    await page.locator('[data-view="activity"]').click();
    const row = page.locator('#activity-list .bookmark-row').filter({ hasText: 'Bookmarks bar / Shelf' }).first();
    await row.getByRole('button', { name: '放回目录' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('放回的目录没有自己的规则'));
    const restored = await page.locator('#toast').innerText();
    assert.match(restored, /放回 1 层/);
    assert.match(restored, /放回的目录没有自己的规则/);
    const marks = await page.evaluate(() => {
      const rules = window.testData.protectionRules;
      const folders = [];
      const walk = node => {
        for (const child of node.children || []) {
          if (child.url === undefined) folders.push(child);
          walk(child);
        }
      };
      walk(window.testTree[0]);
      const shelf = folders.filter(item => item.title === 'Shelf' && item.parentId === '1');
      return {
        oldStays: rules.shelf?.protect === true,
        marks: shelf.map(item => Boolean(rules[item.id]?.protect)),
      };
    });
    assert.equal(marks.oldStays, true);
    assert.deepEqual(marks.marks.sort(), [false, true]);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="library"]').click();
    await page.locator('#search-input').fill('');
    const english = await page.locator('#import-notice').innerText();
    assert.match(english, /A new bookmark is not protected on its own/);
    assert.match(english, /1 added bookmark lands in a folder that already has a rule/);
    assert.match(english, /A new folder has no rule of its own/);
    assert.match(english, /Folder rules are still 1 folder rule/);
    await page.locator('#search-input').fill('Shelf');
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('Same folder name, side by side'));
    assert.match(await page.locator('#library-list').innerText(), /This row is “Bookmarks bar \/ Shelf”/);
    assert.equal(requests.filter(url => !url.includes('127.0.0.1')).length, 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});
test('link check names the new bookmarks it opens, and a moved result follows back after undo', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'home', title: 'Home page', url: 'https://pair.example/home', parentId: 'shelf', index: 0, dateAdded: 30 },
        { id: 'home-two', title: 'Home again', url: 'https://pair.example/again', parentId: 'shelf', index: 1, dateAdded: 20 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'drawer', index: 0, dateAdded: Date.now() },
        { id: 'gone', title: 'Gone page', url: 'https://pair.example/gone', parentId: 'drawer', index: 1, dateAdded: 10 },
        { id: 'quiet', title: 'Quiet page', url: 'https://pair.example/quiet', parentId: 'drawer', index: 2, dateAdded: 8 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.testData.newBookmarksSince = 1000;
      window.testData.checks = { gone: { status: 'unreachable', reason: 'timeout', checkedAt: 4 } };
      window.testData.metadata = { gone: { suggestedFolderId: 'shelf' } };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#refresh-button').click();
    await page.locator('#new-only').check();
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Fresh page' }).waitFor();
    const fresh = await page.locator('#inbox-list .bookmark-row', { hasText: 'Fresh page' }).innerText();
    assert.match(fresh, /New/);
    assert.doesNotMatch(fresh, /Did not open/);
    const gone = await page.locator('#inbox-list .bookmark-row', { hasText: 'Gone page' }).innerText();
    assert.match(gone, /Did not open/);
    assert.match(gone, /folder suggestion, which is still here/);
    assert.equal((await page.locator('#inbox-list').innerText()).includes('Quiet page'), false);
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    const confirm = await page.locator('#health-confirm').innerText();
    assert.match(confirm, /Review inbox has 1 new bookmark/);
    assert.match(confirm, /This scope opens 1 new bookmark/);
    assert.match(confirm, /3 older bookmarks/);
    assert.match(confirm, /Added since access filters the library only/);
    assert.match(confirm, /does not narrow this check/);
    await page.locator('#health-confirm').getByRole('button', { name: 'Not now' }).click();
    await page.locator('#scope-select').selectOption('drawer');
    await page.locator('#check-links').click();
    const narrowed = await page.locator('#health-confirm').innerText();
    assert.match(narrowed, /Check links in “Drawer”/);
    assert.match(narrowed, /This scope opens 1 new bookmark/);
    assert.match(narrowed, /1 older bookmark/);
    assert.match(narrowed, /opened too/);
    await page.locator('#health-confirm').getByRole('button', { name: 'Not now' }).click();
    await page.locator('#scope-select').selectOption('all');
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Gone page' }).waitFor();
    await page.locator('#inbox-list .bookmark-row', { hasText: 'Gone page' }).getByRole('button', { name: 'Move here' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#inbox-list')?.innerText || '').includes('still follows this bookmark'));
    const followed = await page.locator('#inbox-list .bookmark-row', { hasText: 'Gone page' }).innerText();
    assert.match(followed, /Did not open/);
    assert.match(followed, /After the move, the link result “Did not open” still follows this bookmark/);
    assert.match(followed, /That suggested folder cannot be moved or removed/);
    assert.match(followed, /does not switch to the site guess/);
    assert.equal(followed.includes('Move here'), false);
    const parent = await page.evaluate(() => {
      const walk = node => {
        if (node.title === 'Gone page') return node.parentId;
        for (const child of node.children || []) {
          const found = walk(child);
          if (found) return found;
        }
      };
      return walk(window.testTree[0]);
    });
    assert.equal(parent, 'shelf');
    const stillThere = await page.evaluate(() => window.testData.checks.gone.status);
    assert.equal(stillThere, 'unreachable');
    await page.locator('[data-view="inbox"]').click();
    const stayed = await page.locator('#inbox-list .bookmark-row', { hasText: 'Gone page' }).innerText();
    assert.match(stayed, /Did not open/);
    assert.match(stayed, /still follows this bookmark/);
    assert.equal(requests.filter(url => !url.includes('127.0.0.1')).length, 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('duplicate removal says where notes and tags go, then undo brings them back', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'keep-a', title: 'Kept page', url: 'https://pair.example/keep', parentId: 'shelf', index: 0 },
        { id: 'drop-a', title: 'Noted page', url: 'https://pair.example/keep#later', parentId: 'shelf', index: 1 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'keep-b', title: 'Tagged page', url: 'https://pair.example/side', parentId: 'drawer', index: 0 },
        { id: 'drop-b', title: 'Tagged twin', url: 'https://pair.example/side', parentId: 'drawer', index: 1 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.chrome.storage.local.set({
        metadata: {
          'keep-a': { note: 'pond note', tags: ['maple'] },
          'drop-a': { note: 'gone note', tags: ['cedar'] },
          'keep-b': { tags: ['birch'] },
          'drop-b': { tags: ['oak'] },
        },
      });
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const noted = page.locator('.duplicate-group').filter({ hasText: 'Noted page' });
    const tagged = page.locator('.duplicate-group').filter({ hasText: 'Tagged page' });
    await noted.getByRole('checkbox', { name: 'Process this group too' }).check();
    await tagged.getByRole('checkbox', { name: 'Process this group too' }).check();
    await page.getByRole('button', { name: 'Confirm and process 2 selected' }).click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    const confirm = await dialog.innerText();
    assert.match(confirm, /The one you keep has a note/);
    assert.match(confirm, /1 to remove still have a note/);
    assert.match(confirm, /The one you keep has tags/);
    assert.match(confirm, /1 to remove still have tags/);
    assert.match(confirm, /Has a note/);
    assert.match(confirm, /Has tags: maple/);
    assert.match(confirm, /Has tags: cedar/);
    assert.match(confirm, /Group 2/);
    assert.match(confirm, /Has tags: birch/);
    assert.match(confirm, /Has tags: oak/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    const zhConfirm = await dialog.innerText();
    assert.match(zhConfirm, /不会删掉这篇笔记/);
    assert.match(zhConfirm, /不会删掉这些标签/);
    assert.match(zhConfirm, /有笔记/);
    assert.match(zhConfirm, /有标签：maple/);
    assert.match(zhConfirm, /有标签：oak/);
    assert.match(zhConfirm, /第 2 组/);
    await dialog.getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除 2 条'));
    const toast = await page.locator('#toast').innerText();
    assert.match(toast, /留下的那条，笔记和标签还在这条上/);
    assert.match(toast, /删掉的 1 条，笔记和标签还跟着那一条/);
    assert.match(toast, /删掉的 1 条，标签还跟着那一条/);
    assert.match(toast, /留下的那条，标签还在这条上/);
    assert.match(toast, /删掉的 1 条，标签还跟着那一条/);
    const progress = await page.locator('#check-progress').innerText();
    assert.match(progress, /已删掉 2 条重复/);
    assert.match(progress, /笔记和标签还在这条上/);
    assert.match(progress, /标签还在这条上/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const englishToast = await page.locator('#toast').innerText();
    assert.match(englishToast, /已删除 2 条|Removed 2/);
    const englishProgress = await page.locator('#check-progress').innerText();
    assert.match(englishProgress, /Removed 2 duplicates/);
    assert.match(englishProgress, /The note and tags on the one you kept stay with it/);
    assert.match(englishProgress, /The note and tags on the removed 1 stay with that bookmark/);
    assert.match(englishProgress, /The tags on the one you kept stay with it/);
    assert.match(englishProgress, /The tags on the removed 1 stay with that bookmark/);
    assert.equal((englishProgress.match(/The tags on the removed 1/g) || []).length, 1);
    assert.match(englishProgress, /The note and tags on the removed 1/);
    assert.equal(await page.evaluate(() => window.testData.metadata['keep-a'].note), 'pond note');
    assert.deepEqual(await page.evaluate(() => window.testData.metadata['keep-a'].tags), ['maple']);
    const afterRemove = await page.evaluate(() => ({
      drop: window.testData.metadata['drop-a'] || null,
      notes: Object.entries(window.testData.metadata).map(([id, item]) => [id, item.note || '', ...(item.tags || [])]),
    }));
    assert.equal(afterRemove.drop, null);
    assert.equal(afterRemove.notes.some(item => item.includes('gone note')), false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="activity"]').click();
    const notedRow = page.locator('#activity-list .bookmark-row', { hasText: 'Noted page' });
    await notedRow.getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('笔记和标签回到了这条上'));
    const restored = await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children.find(item => item.id === 'shelf');
      const back = shelf.children.find(item => item.title === 'Noted page');
      const entry = back ? window.testData.metadata[back.id] : null;
      return { back: Boolean(back), note: entry?.note || '', tags: entry?.tags || null };
    });
    assert.equal(restored.back, true);
    assert.equal(restored.note, 'gone note');
    assert.deepEqual(restored.tags, ['cedar']);
    const taggedRow = page.locator('#activity-list .bookmark-row', { hasText: 'Tagged twin' });
    await taggedRow.getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => {
      const drawer = window.testTree[0].children[0].children.find(item => item.id === 'drawer');
      const back = drawer.children.find(item => item.title === 'Tagged twin');
      return back && window.testData.metadata[back.id]?.tags?.includes('oak');
    });
    const restoredTags = await page.evaluate(() => {
      const drawer = window.testTree[0].children[0].children.find(item => item.id === 'drawer');
      const back = drawer.children.find(item => item.title === 'Tagged twin');
      return back ? window.testData.metadata[back.id]?.tags : null;
    });
    assert.deepEqual(restoredTags, ['oak']);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a large link check names the whole scope, pauses, filters, and caps removal', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const children = [];
    for (let index = 0; index < 1000; index += 1) {
      children.push({ id: `bulk-${index}`, title: index < 60 ? `Gone page ${index}` : `Kept page ${index}`, url: `https://bulk.example/${index}`, parentId: 'shelf', index, dateAdded: 1700000000000 + index });
    }
    children.push({ id: 'held', title: 'Held page', url: 'https://bulk.example/held', parentId: 'shelf', index: 1000, dateAdded: 1700000000000 });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      window.releaseSlow = null;
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        window.testRequests.push({ url: href });
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        if (href.includes('/0') && !window.slowReleased) {
          return new Promise(resolve => { window.releaseSlow = () => resolve(new Response('', { status: 200 })); });
        }
        if (href.includes('/held')) return new Response('', { status: 200 });
        const id = Number(href.split('/').pop());
        if (id < 60) return new Response('', { status: 404 });
        return new Response('', { status: 200 });
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    const confirm = await page.locator('#health-confirm').innerText();
    assert.match(confirm, /first 500/);
    assert.match(confirm, /1001 are eligible|1001 bookmarks are eligible|eligible/);
    assert.match(confirm, /not opened/);
    await page.locator('#health-confirm').getByRole('button', { name: 'Continue the check' }).click();
    await page.waitForFunction(() => /Checking \d+ \/ 500/.test(document.querySelector('#check-progress')?.textContent || '') && (document.querySelector('#check-progress')?.textContent || '').includes('This scope has 1001 bookmarks'));
    const started = Date.now();
    await page.locator('#stop-check').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Check stopped'));
    assert.ok(Date.now() - started < 8000);
    const stopped = await page.locator('#check-progress').innerText();
    assert.match(stopped, /starts this scope over/);
    assert.match(stopped, /This check did not delete a bookmark/);
    await page.evaluate(() => { window.slowReleased = true; window.releaseSlow?.(); });
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('检查已停下'));
    const chineseStop = await page.locator('#check-progress').innerText();
    assert.match(chineseStop, /重新检查这个范围/);
    assert.match(chineseStop, /不会接着这次没查完的请求/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('starts this scope over'));
    await page.locator('#check-links').click();
    await page.locator('#health-confirm').getByRole('button', { name: 'Continue the check' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Check finished'), null, { timeout: 20000 });
    const finished = await page.locator('#check-progress').innerText();
    assert.match(finished, /not queued/);
    const tally = await page.locator('#health-tally').innerText();
    assert.match(tally, /Saved checks: 1001 results/);
    assert.match(await page.locator('#health-list').innerText(), /Listed 200 of 1001 results/);
    await page.getByRole('button', { name: 'Not checked this time' }).click();
    await page.waitForFunction(() => (document.querySelector('#health-tally')?.textContent || '').includes('This filter: 501 results'));
    await page.getByRole('button', { name: 'All results' }).click();
    assert.match(await page.locator('#health-list').innerText(), /At most 50/);
    await page.getByRole('button', { name: 'Did not open' }).click();
    await page.waitForFunction(() => (document.querySelector('#health-tally')?.textContent || '').includes('This filter: 60 results'));
    assert.match(await page.locator('#health-count').innerText(), /Listed 60 of 60 results/);
    await page.locator('#health-select-listed').click();
    await page.waitForFunction(() => (document.querySelector('#health-selection')?.textContent || '').includes('60 bookmarks selected'));
    const rowsBefore = await page.locator('#health-list .bookmark-row').count();
    assert.equal(rowsBefore, 60);
    await page.locator('#health-delete-selected').click();
    assert.match(await page.locator('#toast').innerText(), /At most 50/);
    assert.equal(await page.evaluate(() => JSON.stringify(window.testTree).includes('Gone page 0')), true);
    for (let index = 10; index < 60; index += 1) {
      await page.locator('#health-list .bookmark-row', { hasText: `Gone page ${index}` }).locator('input[type="checkbox"]').uncheck();
    }
    await page.waitForFunction(() => (document.querySelector('#health-selection')?.textContent || '').includes('10 bookmarks selected'));
    await page.locator('#health-delete-selected').click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /At most 50/);
    assert.match(await dialog.innerText(), /10 bookmarks selected/);
    assert.match(await dialog.innerText(), /10 bookmarks can be removed/);
    assert.match(await dialog.innerText(), /0 bookmarks cannot be moved or removed and stay/);
    await dialog.getByRole('button', { name: '中文' }).click();
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.textContent || '').includes('一次最多 50'));
    assert.match(await dialog.innerText(), /选中 10 条/);
    assert.match(await dialog.innerText(), /可以删除 10 条/);
    assert.match(await dialog.innerText(), /不能移动或删除的 0 条/);
    await dialog.getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('这个筛选里已删除 10 条'));
    assert.match(await page.locator('#toast').innerText(), /跳过不能移动或删除的 0 条/);
    assert.match(await page.locator('#check-progress').innerText(), /当前范围现在 991 条/);
    assert.match(await page.locator('#health-tally').innerText(), /已保存的检查一共 991 条/);
    assert.match(await page.locator('#health-tally').innerText(), /这个筛选 50 条/);
    await page.locator('#language-toggle').click();
    await page.waitForTimeout(400);
    assert.match(await page.locator('#check-progress').innerText(), /Removed 10 bookmarks from this filter/);
    assert.match(await page.locator('#check-progress').innerText(), /This scope now has 991/);
    assert.match(await page.locator('#health-tally').innerText(), /Saved checks: 991 results/);
    assert.match(await page.locator('#health-tally').innerText(), /This filter: 50 results/);
    const still = await page.evaluate(() => JSON.stringify(window.testTree).includes('Gone page 0'));
    assert.equal(still, false);
    assert.equal(await page.evaluate(() => JSON.stringify(window.testTree).includes('Gone page 10')), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('first-run import stays on the welcome card until access is allowed', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Guide note', url: 'https://guide.example/kept', parentId: 'shelf', index: 0, dateAdded: Date.now() - 86400000 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#onboarding').waitFor({ state: 'visible' });
    const welcome = await page.locator('#onboarding').innerText();
    assert.match(welcome, /bookmark manager/);
    assert.match(welcome, /only adds bookmarks/);
    assert.match(welcome, /does not come back on the next open/);
    await page.locator('#decline-bookmarks').click();
    const declined = await page.locator('#toast').innerText();
    assert.match(declined, /You can continue on this page/);
    assert.match(declined, /no added count yet/);
    assert.match(declined, /welcome card stays/);
    await page.evaluate(() => { window.permissionDecision = false; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('You can continue on this page'));
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    await page.evaluate(() => {
      const folder = window.testTree[0].children[0].children[0];
      folder.children.push({ id: 'fresh', title: 'Guide note two', url: 'https://guide.example/fresh', parentId: 'shelf', index: 1, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await page.locator('#import-notice').waitFor();
    const blocked = await page.locator('#import-notice').innerText();
    assert.match(blocked, /1 added/);
    assert.match(blocked, /Step 1 of 2/);
    assert.match(blocked, /not listed yet/);
    assert.match(await page.locator('#welcome-rules').innerText(), /added 1 bookmark/);
    assert.match(await page.locator('#welcome-rules').innerText(), /still 1 bookmark/);
    assert.match(await page.locator('#library-list').innerText(), /Allow bookmark access/);
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#onboarding')?.textContent || '').includes('书签管理器'));
    const zhWelcome = await page.locator('#onboarding').innerText();
    assert.match(zhWelcome, /只会追加/);
    assert.match(zhWelcome, /下次打开不会再出现/);
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('还在第 1 步'));
    await page.waitForFunction(() => (document.querySelector('#welcome-rules')?.textContent || '').includes('新增 1 条'));
    const zhBlocked = await page.locator('#import-notice').innerText();
    assert.match(zhBlocked, /新增 1 条/);
    assert.match(zhBlocked, /还列不出这些书签/);
    assert.match(await page.locator('#bookmark-permission-note').innerText(), /数不出新增了多少条/);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    const afterGrant = await page.evaluate(() => ({
      notice: document.querySelector('#import-notice')?.textContent || '',
      toast: document.querySelector('#toast')?.textContent || '',
      hidden: document.querySelector('#onboarding')?.hidden,
      list: document.querySelector('#library-list')?.textContent || '',
    }));
    if (!afterGrant.notice.includes('新增 1 条')) throw new Error(JSON.stringify(afterGrant));
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /新增 1 条/);
    assert.match(notice, /现在一共 2 条/);
    assert.match(notice, /第 2 步已经完成/);
    assert.match(await page.locator('#welcome-rules').innerText(), /第 2 步已经完成/);
    assert.match(await page.locator('#welcome-rules').innerText(), /新增 1 条/);
    assert.match(notice, /不在这张卡上/);
    assert.match(await page.locator('#library-list').innerText(), /Guide note two/);
    const fresh = await browser.newContext({ locale: 'zh-CN' });
    await fresh.addInitScript(() => { window.testGrantDefault = true; });
    await fresh.addInitScript(chromeMock, tree);
    const againPage = await fresh.newPage();
    installPageDialog(againPage);
    againPage.on('pageerror', error => errors.push(String(error)));
    await againPage.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await againPage.locator('#workspace').waitFor({ state: 'visible' });
    await againPage.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    assert.equal(await againPage.locator('#import-notice').count(), 0);
    await againPage.evaluate(() => {
      const folder = window.testTree[0].children[0].children[0];
      folder.children.push({ id: 'later', title: 'Guide note three', url: 'https://guide.example/later', parentId: 'shelf', index: 1, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await againPage.locator('#import-notice').waitFor();
    const again = await againPage.locator('#import-notice').innerText();
    assert.match(again, /新增 1 条/);
    assert.match(again, /第 2 步已经完成/);
    assert.equal(await againPage.locator('#onboarding').isVisible(), false);
    await againPage.locator('#language-toggle').click();
    await againPage.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('Step 2 of 2 is done'));
    const english = await againPage.locator('#import-notice').innerText();
    assert.match(english, /1 added/);
    assert.match(english, /The library now has 2/);
    assert.match(english, /not on this card/);
    assert.equal(await againPage.locator('#onboarding').isVisible(), false);
    await fresh.close();
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('clearing data keeps protection and recounts duplicates and suggestions', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 0, dateAdded: 10 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 1, dateAdded: 20 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'twin', title: 'Twin page', url: 'https://pair.example/held', parentId: 'drawer', index: 0, dateAdded: 30 },
        { id: 'loose', title: 'Loose page', url: 'https://pair.example/loose', parentId: 'drawer', index: 1, dateAdded: 40 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.metadata = {
        held: { note: 'keep this note', summary: 'held summary', tags: ['pair'], suggestedFolderId: 'drawer' },
        loose: { note: 'loose note', summary: 'loose summary', tags: ['pair'], suggestedFolderId: 'shelf' },
      };
      window.testData.checks = {
        held: { status: 'online', httpStatus: 200, checkedAt: 1 },
        loose: { status: 'not-found', httpStatus: 404, checkedAt: 2 },
      };
      window.testData.history = [{ id: 'h1', action: 'move', title: 'Held page', state: 'applied' }];
      window.testData.newBookmarksSince = 1;
      window.testData.analysisJob = {
        jobId: 'job-clear', scopeId: 'all', bookmarks: [{ id: 'loose', title: 'Loose page' }],
        complete: [], pending: [0], processing: [], failed: [],
      };
      window.testData.protectionRules = { shelf: { protect: true, noCloud: false, noCheck: false, noSearch: false } };
      window.testData.profiles = [{ id: 'kept', name: 'Kept setup', baseUrl: 'https://ai.example/v1', model: 'model-name' }];
      window.testData.language = 'en';
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    const other = await context.newPage();
    installPageDialog(other);
    other.on('pageerror', error => errors.push(String(error)));
    await other.goto(`http://127.0.0.1:${port}/index.html`);
    await other.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('1 suggestion'));
    const before = await page.evaluate(() => ({
      suggestions: document.querySelector('#suggestion-count')?.textContent || '',
      organize: document.querySelector('#organize-count')?.textContent || '',
    }));
    assert.match(before.suggestions, /^1$/);
    assert.match(before.organize, /2 more cannot be moved or removed/);
    await page.locator('[data-view="duplicates"]').click();
    const duplicatesBefore = await page.locator('#duplicates-list').innerText();
    assert.match(duplicatesBefore, /Showing 1 of 1 group/);
    assert.match(duplicatesBefore, /Cannot be moved or removed/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#clear-data').click();
    await page.locator('#action-confirm').waitFor();
    const dialog = await page.locator('#action-confirm').innerText();
    assert.match(dialog, /2 notes/);
    assert.match(dialog, /2 summaries/);
    assert.match(dialog, /Leaves Chrome bookmarks, protection rules/);
    assert.match(dialog, /Settings that stay/);
    await page.evaluate(() => document.querySelector('#language-toggle').click());
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.textContent || '').includes('保护规则'));
    const zhDialog = await page.locator('#action-confirm').innerText();
    assert.match(zhDialog, /笔记 2 条/);
    assert.match(zhDialog, /摘要 2 条/);
    assert.match(zhDialog, /不会清掉：Chrome 书签、保护规则/);
    assert.equal(zhDialog.includes('Leaves Chrome bookmarks'), false);
    await page.clickConfirm(false);
    const keptNote = await page.evaluate(() => window.testData.metadata.held.note);
    assert.equal(keptNote, 'keep this note');
    await page.locator('#clear-data').click();
    await page.locator('#action-confirm .button.primary').click();
    try {
      await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('保护规则还在'), null, { timeout: 8000 });
    } catch (error) {
      const probe = await page.evaluate(() => ({
        status: document.querySelector('#semantic-status')?.textContent || '',
        toast: document.querySelector('#toast')?.textContent || '',
        dialog: document.querySelector('#action-confirm')?.textContent || '',
        rules: window.testData.protectionRules,
        notes: window.testData.metadata,
      }));
      throw new Error(JSON.stringify(probe) + ' ' + error.message);
    }
    const cleared = await page.locator('#semantic-status').innerText();
    assert.match(cleared, /按当前范围重数后，重复组是 1 组/);
    assert.match(cleared, /目录建议是 0 条/);
    assert.match(cleared, /待处理是 4 条，其中新书签 4 条/);
    assert.match(cleared, /分析任务是 0 个/);
    assert.match(cleared, /受保护的 2 条还是不能移动或删除/);
    const shared = await page.evaluate(() => structuredClone(window.testData));
    await other.evaluate(data => window.chrome.storage.local.set(data), shared);
    try {
      await other.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('另一页清除了插件数据'), null, { timeout: 8000 });
      await other.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('分析任务是 0 个'), null, { timeout: 8000 });
      await other.locator('[data-view="settings"]').click();
      await other.locator('#advanced-settings').evaluate(node => { node.open = true; });
      await other.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('分析任务是 0 个'), null, { timeout: 8000 });
    } catch (error) {
      const probe = await other.evaluate(() => ({
        status: document.querySelector('#semantic-status')?.textContent || '',
        protection: document.querySelector('#protection-status')?.textContent || '',
        view: document.querySelector('.nav-item.active')?.textContent || '',
        rules: window.testData.protectionRules,
      }));
      throw new Error(JSON.stringify(probe) + ' ' + error.message);
    }
    const peer = await other.locator('#protection-status').innerText();
    assert.match(peer, /待处理是 4 条，其中新书签 4 条/);
    assert.match(peer, /分析任务是 0 个/);
    assert.match(peer, /目录建议是 0 条/);
    const stored = await page.evaluate(() => ({
      rules: window.testData.protectionRules,
      notes: window.testData.metadata,
      history: window.testData.history,
      profiles: window.testData.profiles,
      job: window.testData.analysisJob,
      checks: window.testData.checks,
      since: window.testData.newBookmarksSince,
    }));
    assert.equal(stored.rules.shelf.protect, true);
    assert.deepEqual(stored.notes, {});
    assert.deepEqual(stored.history, []);
    assert.equal(stored.job, null);
    assert.deepEqual(stored.checks, {});
    assert.equal(stored.since, 1);
    assert.equal(stored.profiles[0].name, 'Kept setup');
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#suggestion-count')?.textContent || '') === '0');
    assert.match(await page.locator('#organize-count').innerText(), /另外 2 条不能移动或删除/);
    await page.locator('[data-view="duplicates"]').click();
    const duplicatesAfter = await page.locator('#duplicates-list').innerText();
    assert.match(duplicatesAfter, /显示 1 \/ 1 组/);
    assert.match(duplicatesAfter, /不能移动或删除/);
    await other.locator('[data-view="duplicates"]').click();
    await other.waitForFunction(() => (document.querySelector('#duplicates-list')?.textContent || '').includes('不能移动或删除'));
    assert.match(await other.locator('#duplicates-list').innerText(), /显示 1 \/ 1 组/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('Protection rules stay'));
    const english = await page.locator('#semantic-status').innerText();
    assert.match(english, /Recounted for this scope: 1 duplicate group, 0 folder suggestions, 4 review items including 4 new bookmarks, and 0 analysis jobs/);
    assert.match(english, /The 2 protected ones still cannot be moved or removed/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#semantic-status')?.textContent || '').includes('2 review items'));
    const narrowed = await page.locator('#semantic-status').innerText();
    assert.match(narrowed, /0 duplicate groups, 0 folder suggestions, 2 review items including 2 new bookmarks/);
    assert.match(narrowed, /This scope has no bookmark that cannot be moved or removed/);
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('2 items'));
    const inbox = await page.locator('#inbox-list').innerText();
    assert.match(inbox, /Loose page/);
    assert.match(inbox, /Twin page/);
    assert.equal(inbox.includes('Held page'), false);
    const storedJob = await page.evaluate(() => window.testData.analysisJob);
    assert.equal(storedJob, null);
    assert.equal(english.includes('重复组'), false);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('search results mark a protected bookmark, count it, and leave it when the rest move', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 0, dateAdded: 3 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 1, dateAdded: 2 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'loose', title: 'Loose page', url: 'https://pair.example/loose', parentId: 'drawer', index: 0, dateAdded: 1 },
      ] },
      { id: 'bin', title: 'Bin', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.protectionRules = { shelf: { protect: true, noCloud: false, noCheck: false, noSearch: false } };
      window.testData.language = 'en';
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#search-input').fill('pair.example');
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('2 bookmarks in this filter cannot be moved or removed'));
    const count = await page.locator('#library-count').innerText();
    assert.match(count, /Showing 3 of 3/);
    assert.match(count, /2 bookmarks in this filter cannot be moved or removed/);
    const held = page.locator('#library-list .bookmark-row').filter({ hasText: 'Held page' });
    assert.match(await held.innerText(), /Cannot be moved or removed/);
    assert.match(await held.innerText(), /with no move or delete here/);
    assert.equal(await held.getByRole('button', { name: 'Remove bookmark' }).count(), 0);
    assert.equal(await held.locator('.move-select').count(), 0);
    const loose = page.locator('#library-list .bookmark-row').filter({ hasText: 'Loose page' });
    assert.equal(await loose.getByRole('button', { name: 'Remove bookmark' }).count(), 1);
    assert.equal(await loose.locator('.move-select').count(), 1);
    await page.locator('#search-move-listed').click();
    assert.match(await page.locator('#toast').innerText(), /Choose a destination folder first/);
    await page.locator('#search-move-folder').selectOption('bin');
    await page.locator('#search-move-listed').click();
    await page.locator('#action-confirm').waitFor({ state: 'visible' });
    const dialog = await page.locator('#action-confirm').innerText();
    assert.match(dialog, /1 bookmark can move/);
    assert.match(dialog, /2 bookmarks cannot be moved or removed and stay/);
    assert.match(dialog, /Held page/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Moved 1'));
    assert.match(await page.locator('#toast').innerText(), /Left 2 bookmarks, which cannot be moved or removed/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    const after = await page.locator('#library-list').innerText();
    assert.match(after, /Bookmarks bar \/ Bin/);
    assert.match(after, /Held page/);
    assert.match(after, /Cannot be moved or removed/);
    const parents = await page.evaluate(() => {
      const find = (node, id) => {
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const nested = find(child, id);
          if (nested) return nested;
        }
        return null;
      };
      const root = window.testTree[0];
      return { held: find(root, 'held').parentId, open: find(root, 'open').parentId, loose: find(root, 'loose').parentId };
    });
    assert.equal(parents.held, 'shelf');
    assert.equal(parents.open, 'shelf');
    assert.equal(parents.loose, 'bin');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('这个筛选里 2 条不能移动或删除'));
    assert.match(await page.locator('#library-count').innerText(), /显示 3 \/ 共 3/);
    assert.match(await page.locator('#library-list').innerText(), /这里没有移动或删除/);
    assert.equal(await page.locator('#search-move-listed').innerText(), '移动这里列出的');
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('export leaves duplicate groups, lists repeated addresses, and import counts them again', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', index: 0, children: [
        { id: 'one', title: 'Twin page', url: 'https://pair.example/twin', parentId: 'shelf', index: 0, dateAdded: 3 },
        { id: 'two', title: 'Twin page again', url: 'https://pair.example/twin', parentId: 'shelf', index: 1, dateAdded: 2 },
        { id: 'near', title: 'Near page', url: 'https://pair.example/twin?utm_source=guide', parentId: 'shelf', index: 2, dateAdded: 1 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; window.testDownloads = []; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.language = 'en';
      window.testData.metadata = { one: { note: 'Keep this note', tags: ['guide'] } };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="duplicates"]').click();
    await page.waitForFunction(() => (document.querySelector('#duplicates-list')?.textContent || '').includes('Showing 2 of 2 groups'));
    const before = await page.locator('#duplicates-list').innerText();
    assert.match(before, /Exact duplicate/);
    assert.match(before, /Possible duplicate/);
    const group = page.locator('.duplicate-group').first();
    await group.getByRole('radio', { name: 'Keep this one' }).nth(1).check();
    await group.getByRole('checkbox', { name: 'Process this group too' }).check();
    await page.locator('[data-view="settings"]').click();
    const card = await page.locator('.setting-card', { has: page.locator('#export-bookmarks') }).innerText();
    assert.match(card, /repeated address is written once for each bookmark/);
    assert.match(card, /does not change duplicate groups/);
    assert.match(card, /which duplicate you chose to keep/);
    const htmlFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    const html = readFileSync(await htmlFile.path(), 'utf8');
    assert.equal(html.split('https://pair.example/twin').length - 1, 3);
    assert.equal(html.includes('Keep this note'), false);
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('did not change duplicate groups'));
    const status = await page.locator('#duplicate-export-status').innerText();
    assert.match(status, /still shows the groups from then: 2 groups/);
    assert.match(status, /This scope now has 2 groups/);
    assert.match(status, /counted again for this scope after that import/);
    assert.match(status, /once for each bookmark/);
    assert.match(status, /does not include notes, summaries, tags/);
    assert.match(status, /1 bookmark with a note or tag/);
    assert.match(status, /0 bookmarks that cannot be moved or removed/);
    assert.match(status, /does not include which one you chose to keep/);
    assert.match(status, /adds bookmarks without those notes or tags/);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('does not change duplicate groups'));
    assert.match(await page.locator('#toast').innerText(), /repeated address is written once/);
    await page.locator('[data-view="duplicates"]').click();
    const afterExport = await page.locator('#duplicates-list').innerText();
    assert.match(afterExport, /Showing 2 of 2 groups/);
    assert.match(afterExport, /Twin page again/);
    assert.match(afterExport, /Near page/);
    const ops = await page.evaluate(() => window.testBookmarkOps || { move: 0, remove: 0, update: 0, create: 0 });
    assert.deepEqual(ops, { move: 0, remove: 0, update: 0, create: 0 });
    await page.locator('[data-view="settings"]').click();
    const dataFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    const payload = JSON.parse(readFileSync(await dataFile.path(), 'utf8'));
    assert.equal(payload.metadata.one.note, 'Keep this note');
    assert.equal(JSON.stringify(payload).includes('duplicateKeep'), false);
    assert.equal(JSON.stringify(payload).includes('Twin page'), false);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('does not change duplicate groups'));
    assert.match(await page.locator('#toast').innerText(), /which duplicate you chose to keep/);
    await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children[0];
      shelf.children.push({ id: 'added', title: 'Twin page imported', url: 'https://pair.example/twin', parentId: 'shelf', index: 3, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('#duplicate-import-notice').waitFor();
    const notice = await page.locator('#duplicate-import-notice').innerText();
    assert.match(notice, /Duplicate groups here: 2/);
    assert.match(notice, /added just now/);
    const recounted = await page.locator('#duplicates-list').innerText();
    assert.match(recounted, /Showing 2 of 2 groups/);
    assert.match(recounted, /Twin page imported/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('导出没有改变重复组'));
    const chinese = await page.locator('#duplicate-export-status').innerText();
    assert.match(chinese, /文件里仍是当时的 2/);
    assert.match(chinese, /这个范围现在是 2/);
    assert.match(chinese, /再导入后，重复组按当前范围重数/);
    assert.match(chinese, /按每条书签各写一次/);
    assert.match(chinese, /不含笔记、摘要、标签/);
    assert.match(chinese, /有笔记或标签的是 1 条/);
    assert.match(chinese, /不能移动或删除的是 0 条/);
    assert.match(chinese, /不含留下哪一条/);
    assert.match(chinese, /再导入这个 HTML/);
    assert.match(await page.locator('#duplicate-import-notice').innerText(), /重复组现在是 2 组/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.evaluate(() => {
      window.emitBookmark('import-began');
      const bar = window.testTree[0].children[0];
      bar.children.push({ id: 'drawer', title: 'Drawer', parentId: '1', index: 1, children: [
        { id: 'pair', title: 'Pair page', url: 'https://pair.example/pair', parentId: 'drawer', index: 0, dateAdded: Date.now() },
        { id: 'pair-again', title: 'Pair page again', url: 'https://pair.example/pair', parentId: 'drawer', index: 1, dateAdded: Date.now() },
      ] });
      window.emitBookmark('imported');
    });
    await page.locator('#duplicate-import-notice').waitFor();
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('This scope now has 3 groups'));
    const recountedExport = await page.locator('#duplicate-export-status').innerText();
    assert.match(recountedExport, /still shows the groups from then: 2 groups/);
    assert.match(recountedExport, /This scope now has 3 groups/);
    assert.match(await page.locator('#duplicate-import-notice').innerText(), /1 address already existed/);
    assert.match(await page.locator('#duplicate-import-notice').innerText(), /Duplicate groups here: 3/);
    assert.match(await page.locator('#duplicates-list').innerText(), /Showing 3 of 3 groups/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('This scope now has 1 group'));
    const drawerExport = await page.locator('#duplicate-export-status').innerText();
    assert.match(drawerExport, /still shows the groups from then: 2 groups/);
    assert.match(drawerExport, /This scope now has 1 group/);
    assert.match(await page.locator('#duplicate-import-notice').innerText(), /Duplicate groups here: 1/);
    assert.match(await page.locator('#duplicates-list').innerText(), /Showing 1 of 1 group/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('文件里仍是当时的 2'));
    const drawerChinese = await page.locator('#duplicate-export-status').innerText();
    assert.match(drawerChinese, /这个范围现在是 1/);
    assert.match(drawerChinese, /再导入后，重复组按当前范围重数/);
    const focus = await page.evaluate(() => document.activeElement?.id || '');
    assert.equal(focus, 'language-toggle');
    await page.locator('[data-view="settings"]').click();
    assert.match(await page.locator('.setting-card', { has: page.locator('#export-bookmarks') }).innerText(), /导出后重复组不变/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('new bookmarks enter analysis, accepting a suggestion recounts review, and a pause keeps the inbox', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const added = Date.now();
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'home', title: 'Home page', url: 'https://cross.example/home', parentId: 'shelf', index: 0, dateAdded: added - 5000 },
        { id: 'kept', title: 'Kept page', url: 'https://cross.example/kept', parentId: 'shelf', index: 1, dateAdded: added - 4000 },
      ] },
      { id: 'loose', title: 'Loose', parentId: '1', children: [
        { id: 'fresh', title: 'Fresh page', url: 'https://cross.example/fresh', parentId: 'loose', index: 0, dateAdded: added + 4000 },
        { id: 'older', title: 'Older page', url: 'https://cross.example/older', parentId: 'loose', index: 1, dateAdded: added + 1000 },
        { id: 'quiet', title: 'Quiet page', url: 'https://cross.example/quiet', parentId: 'loose', index: 2, dateAdded: added - 9000 },
      ] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, structuredClone(tree));
    await context.addInitScript(() => {
      window.testData.metadata = {
        fresh: { summary: 'Already written', summaryEdited: true, tags: [] },
        quiet: { summary: 'Already written too', tags: [] },
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const dialogs = [];
    page.on('dialog', dialog => {
      const message = dialog.message();
      dialogs.push(message);
      if (dialogs.length <= 2) return dialog.accept();
      return dialog.dismiss();
    });
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Fresh page', { exact: true }).waitFor();
    assert.match(await page.locator('#inbox-count').textContent(), /4 items to review/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('cross-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#scope-select').selectOption('loose');
    await page.evaluate(() => {
      window.fetch = async (url, options) => {
        window.testRequests.push({ url, body: options?.body });
        if (!String(url).includes('/chat/completions')) throw new Error('unexpected');
        const input = JSON.parse(JSON.parse(options.body).messages[1].content);
        if (input.bookmarks.some(item => item.id === 'older')) {
          await new Promise((resolveHold, rejectHold) => {
            const timer = setTimeout(() => rejectHold(new Error('held too long')), 20000);
            window.releaseAnalysis = () => { clearTimeout(timer); resolveHold(); };
          });
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(input.bookmarks.map(item => ({ id: item.id, summary: 'Synthetic result', tags: [], suggestedFolderId: item.id === 'older' ? 'shelf' : null }))) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
    });
    dialogs.length = 0;
    await page.locator('[data-view="library"]').click();
    await page.locator('#library-list .bookmark-row', { hasText: 'Fresh page' }).getByRole('button', { name: 'Analyze with AI' }).click();
    await page.locator('#run-ai').click();
    await page.waitForTimeout(300);
    const single = dialogs.at(-1) || '';
    if (!/including 1 new bookmark/.test(single)) throw new Error('SINGLE:' + single);
    assert.match(single, /lists 2 items now, including 2 new bookmarks/);
    assert.match(single, /This sends 1 item of them, including 1 new bookmark/);
    assert.match(single, /1 new bookmark is not sent/);
    assert.doesNotMatch(single, /New bookmarks not sent:/);
    await page.locator('#ai-dialog').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !document.querySelector('#run-ai')?.disabled);
    dialogs.length = 0;
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#start-analysis').click();
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('Batch 1 is running'));
    const batch = dialogs.at(-1) || '';
    assert.match(batch, /lists 2 items now, including 2 new bookmarks/);
    assert.match(batch, /including 1 new bookmark/);
    assert.match(batch, /1 new bookmark is not sent/);
    assert.doesNotMatch(batch, /Fresh page|Older page|Quiet page|Home page|Kept page/);
    assert.match(batch, /already have a summary and are not sent/);
    assert.match(batch, /does not keep a moved bookmark as one still to move/);
    await page.locator('#pause-analysis').click();
    await page.evaluate(() => window.releaseAnalysis?.());
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('You stopped this batch'));
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Analysis is paused'));
    const pausedCount = await page.locator('#inbox-count').textContent();
    assert.match(pausedCount, /2 items to review/);
    assert.match(pausedCount, /not how many batches are not started/);
    assert.doesNotMatch(pausedCount, /Not started [1-9]/);
    assert.match(await page.locator('#inbox-list').innerText(), /Fresh page/);
    assert.match(await page.locator('#inbox-list').innerText(), /Older page/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.evaluate(() => { window.releaseAnalysis = null; });
    dialogs.length = 0;
    await page.locator('#resume-analysis').click();
    await page.waitForTimeout(400);
    const resume = dialogs.at(-1) || '';
    if (!/1 bookmark/.test(resume)) throw new Error('RESUME:' + resume);
    assert.doesNotMatch(resume, /Fresh page|Older page|Quiet page|Home page|Kept page/);
    await page.waitForFunction(() => window.testRequests.length >= 2);
    await page.waitForFunction(() => (document.querySelector('#analysis-failures')?.textContent || '').includes('Batch 1 is running'));
    await page.evaluate(() => window.releaseAnalysis?.());
    await page.waitForFunction(() => window.testData.metadata?.older?.suggestedFolderId === 'shelf');
    await page.locator('[data-view="inbox"]').click();
    const older = page.locator('#inbox-list .bookmark-row', { hasText: 'Older page' });
    await older.waitFor();
    assert.match(await older.innerText(), /Folder suggestion/);
    assert.match(await older.innerText(), /Shelf/);
    await older.getByRole('button', { name: 'Move here' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Accepted 1 folder suggestion'));
    const after = await page.locator('#inbox-count').textContent();
    assert.match(after, /2 items to review/);
    assert.match(after, /Accepted 1 folder suggestion/);
    assert.match(after, /Same saved view/);
    assert.match(after, /still in this scope/);
    assert.doesNotMatch(after, /Older page|Shelf/);
    const olderRow = page.locator('#inbox-list .bookmark-row', { hasText: 'Older page' });
    assert.equal(await olderRow.getByRole('button', { name: 'Move here' }).count(), 0);
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('3 items to review'));
    assert.match(await page.locator('#inbox-count').textContent(), /folder menu is no longer that scope/);
    assert.match(await page.locator('#inbox-count').textContent(), /still new/);
    assert.equal(await page.locator('#inbox-list .bookmark-row', { hasText: 'Older page' }).getByRole('button', { name: 'Move here' }).count(), 0);
    await page.locator('details.fold').filter({ has: page.locator('#inbox-template-name') }).evaluate(node => { node.open = true; });
    await page.locator('#inbox-filter-suggestions').uncheck();
    await page.waitForFunction(() => (document.querySelector('#inbox-template-note')?.textContent || '').includes('do not show a suggestion'));
    assert.equal(await page.locator('#inbox-list').getByText('Folder suggestion').count(), 0);
    await page.locator('#inbox-filter-suggestions').check();
    await page.locator('#inbox-template-select').selectOption('builtin-dead-links');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('0 to review'));
    assert.match(await page.locator('#inbox-count').textContent(), /different saved view/);
    await page.locator('#inbox-template-select').selectOption('builtin-all');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Same saved view'));
    await page.locator('#inbox-list').getByText('Fresh page', { exact: true }).waitFor();
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.match(await page.locator('#inbox-count').textContent(), /待处理/);
    assert.match(await page.locator('#inbox-count').textContent(), /刚接受 1 条目录建议/);
    assert.match(await page.locator('#inbox-count').textContent(), /还是这个筛选/);
    assert.match(await page.locator('#inbox-count').textContent(), /仍算新的/);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('denied access hides review and analysis, then allow restores the new count', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const added = Date.now();
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'home', title: 'Home page', url: 'https://cross.example/home', parentId: 'shelf', index: 0, dateAdded: added - 8000 },
      ] },
      { id: 'loose', title: 'Loose', parentId: '1', children: [
        { id: 'fresh', title: 'Fresh page', url: 'https://cross.example/fresh', parentId: 'loose', index: 0, dateAdded: added + 5000 },
        { id: 'older', title: 'Older page', url: 'https://cross.example/older', parentId: 'loose', index: 1, dateAdded: added + 2000 },
      ] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, structuredClone(tree));
    await context.addInitScript(() => {
      window.testData.newBookmarksSince = Date.now() - 1000;
      window.testData.emptyFolderActions = { 'bookmark:fresh': { action: 'skipped', at: 1 } };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Fresh page', { exact: true }).waitFor();
    assert.match(await page.locator('#inbox-count').textContent(), /3 items to review/);
    assert.match(await page.locator('#summary').textContent(), /Added since access/);
    const baseline = await page.evaluate(() => window.testData.newBookmarksSince);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#revoke-bookmarks').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Nothing was moved or deleted'));
    await page.evaluate(() => { window.permissionDecision = false; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('You can continue on this page'));
    const deniedToast = await page.locator('#toast').textContent();
    assert.match(deniedToast, /leave search empty/);
    assert.match(deniedToast, /cannot list titles, addresses or folders/);
    assert.equal(await page.evaluate(() => window.testData.newBookmarksSince), baseline);
    await page.locator('[data-view="inbox"]').click();
    const deniedInbox = await page.locator('#inbox-count').textContent();
    assert.match(deniedInbox, /1 saved suggestion/);
    assert.match(deniedInbox, /review inbox stays unlisted, and new bookmarks are not counted yet/);
    assert.match(deniedInbox, /Analysis does not start/);
    assert.match(deniedInbox, /recount new bookmarks from the earlier start/);
    assert.doesNotMatch(await page.locator('#inbox-list').innerText(), /Fresh page|Older page|Home page/);
    assert.equal(await page.locator('#summary').textContent(), '');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('cross-model');
    await page.locator('#ai-key').fill('fake-key');
    const requestsBefore = await page.evaluate(() => window.testRequests.length);
    await page.locator('#start-analysis').click();
    const blocked = `${await page.locator('#ai-status').textContent()} ${await page.locator('#analysis-progress').textContent()} ${await page.locator('#toast').textContent()}`;
    assert.match(blocked, /Analysis does not start/);
    assert.match(blocked, /review inbox is not sent/);
    assert.match(blocked, /new-bookmark count comes back/);
    assert.equal(await page.evaluate(() => window.testRequests.length), requestsBefore);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="inbox"]').click();
    const zhInbox = await page.locator('#inbox-count').textContent();
    assert.match(zhInbox, /还留着 1 条建议/);
    assert.match(zhInbox, /待处理先不列，新书签先不数/);
    assert.match(zhInbox, /分析不会开始/);
    assert.match(zhInbox, /上次记下的起点重数新书签/);
    assert.doesNotMatch(await page.locator('#inbox-list').innerText(), /Fresh page|Older page|Home page/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#start-analysis').click();
    const zhBlocked = `${await page.locator('#ai-status').textContent()} ${await page.locator('#analysis-progress').textContent()}`;
    assert.match(zhBlocked, /分析不会开始/);
    assert.match(zhBlocked, /待处理也不会发送/);
    assert.match(zhBlocked, /再次允许后才重数/);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('上次记下的起点还在'));
    assert.match(await page.locator('#toast').textContent(), /待处理和分析重新按那个起点数新书签/);
    assert.equal(await page.evaluate(() => window.testData.newBookmarksSince), baseline);
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Fresh page', { exact: true }).waitFor();
    await page.locator('#inbox-list').getByText('Older page', { exact: true }).waitFor();
    assert.match(await page.locator('#inbox-count').textContent(), /条待处理/);
    assert.match(await page.locator('#summary').textContent(), /授权后新添加/);
    const recent = await page.locator('#summary .stat').filter({ hasText: '授权后新添加' }).locator('.stat-number').textContent();
    assert.equal(recent, '2');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.match(await page.locator('#inbox-list').innerText(), /Fresh page/);
    assert.match(await page.locator('#inbox-count').textContent(), /3 items to review/);
    const recentEn = await page.locator('#summary .stat').filter({ hasText: 'Added since access' }).locator('.stat-number').textContent();
    assert.equal(recentEn, '2');
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('batch accept and skip leave protected bookmarks and recount both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'held', title: 'Held page', url: 'https://guide.example/held', parentId: 'shelf', index: 0 },
        { id: 'open', title: 'Open page', url: 'https://guide.example/open', parentId: 'shelf', index: 1 },
        { id: 'later', title: 'Later page', url: 'https://guide.example/later', parentId: 'shelf', index: 2 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'home', title: 'Home page', url: 'https://guide.example/home', parentId: 'drawer', index: 0 },
      ] },
      { id: 'bin', title: 'Bin', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.protectionRules = { shelf: { protect: true, noCloud: false, noCheck: false, noSearch: false } };
      window.testData.metadata = {
        home: { suggestedFolderId: 'bin' },
        open: { suggestedFolderId: 'drawer' },
        later: { suggestedFolderId: 'drawer' },
      };
      window.testData.language = 'en';
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('1 suggestion'));
    const count = await page.locator('#organize-count').innerText();
    assert.match(count, /1 suggestion/);
    assert.match(count, /3 more cannot be moved or removed/);
    assert.equal(await page.locator('#organize-list').getByText('Held page', { exact: true }).count(), 0);
    assert.equal(await page.locator('#organize-list').getByText('Open page', { exact: true }).count(), 0);
    assert.equal(await page.locator('#skip-shown-suggestions').innerText(), 'Skip suggestions listed here');
    await page.locator('#select-suggestions').click();
    await page.locator('#apply-suggestions').click();
    const dialog = await page.locator('#action-confirm').innerText();
    assert.match(dialog, /1 bookmark can move/);
    assert.match(dialog, /3 bookmarks cannot be moved or removed and stay/);
    assert.match(dialog, /Home page/);
    assert.doesNotMatch(dialog, /Held page|Open page|Later page/);
    await page.clickConfirm(false);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Nothing was moved'));
    const canceled = await page.locator('#toast').innerText();
    assert.match(canceled, /3 bookmarks cannot be moved or removed and stay where they are/);
    assert.match(canceled, /selected suggestions stay selected/);
    assert.equal(await page.locator('#organize-list input[type="checkbox"]:checked').count(), 1);
    const parents = () => page.evaluate(() => {
      const find = (node, id) => {
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const nested = find(child, id);
          if (nested) return nested;
        }
        return null;
      };
      const root = window.testTree[0];
      return ['held', 'open', 'later', 'home'].map(id => find(root, id).parentId);
    });
    assert.deepEqual(await parents(), ['shelf', 'shelf', 'shelf', 'drawer']);
    await page.locator('#skip-shown-suggestions').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Skipped 1'));
    const skipped = await page.locator('#toast').innerText();
    assert.match(skipped, /3 bookmarks cannot be moved or removed and were not in this list/);
    assert.match(await page.locator('#organize-count').innerText(), /0 suggestions/);
    assert.match(await page.locator('#organize-count').innerText(), /3 more cannot be moved or removed/);
    assert.deepEqual(await parents(), ['shelf', 'shelf', 'shelf', 'drawer']);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('另外 3 条不能移动或删除'));
    assert.equal(await page.locator('#skip-shown-suggestions').innerText(), '忽略这里列出的建议');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('shelf');
    await page.locator('#rule-protect').uncheck();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => !Object.prototype.hasOwnProperty.call(window.testData.protectionRules, 'shelf'));
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('2 条建议'));
    const listed = await page.locator('#organize-list').innerText();
    assert.match(listed, /Open page/);
    assert.match(listed, /Later page/);
    assert.doesNotMatch(listed, /Home page/);
    await page.locator('#select-suggestions').click();
    await page.locator('#apply-suggestions').click();
    const zhDialog = await page.locator('#action-confirm').innerText();
    assert.match(zhDialog, /可以移动 2 条/);
    assert.match(zhDialog, /另外 0 条不能移动或删除，会留着/);
    assert.doesNotMatch(zhDialog, /Home page/);
    assert.doesNotMatch(zhDialog, /Held page|Home page/);
    assert.match(zhDialog, /Open page/);
    assert.match(zhDialog, /Later page/);
    await page.clickConfirm(false);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('没有移动'));
    assert.match(await page.locator('#toast').innerText(), /另外 0 条不能移动或删除，留在原地/);
    assert.match(await page.locator('#toast').innerText(), /选中的建议还留着/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Nothing was moved'));
    assert.match(await page.locator('#toast').innerText(), /0 bookmarks cannot be moved or removed/);
    assert.equal(await page.locator('#action-confirm').count(), 0);
    await page.locator('#apply-suggestions').click();
    const again = await page.locator('#action-confirm').innerText();
    assert.match(again, /2 bookmarks can move/);
    assert.match(again, /0 bookmarks cannot be moved or removed and stay/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Moved 2'));
    assert.deepEqual(await parents(), ['shelf', 'drawer', 'drawer', 'drawer']);
    assert.doesNotMatch(await page.locator('#organize-count').innerText(), /cannot be moved or removed/);
    assert.match(await page.locator('#organize-list').innerText(), /Held page/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('undoing a duplicate removal recounts the group and says where notes and tags went', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'keep', title: 'Kept page', url: 'https://pair.example/item', parentId: 'shelf', index: 0 },
        { id: 'drop', title: 'Extra page', url: 'https://pair.example/item#copy', parentId: 'shelf', index: 1 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'near', title: 'Near page', url: 'https://pair.example/item?utm_source=mail', parentId: 'drawer', index: 0 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.metadata = {
        keep: { note: 'Kept note', tags: ['kept-tag'] },
        drop: { note: 'Dropped note', tags: ['dropped-tag'] },
      };
      window.testData.language = 'en';
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const before = await page.locator('#duplicates-list').innerText();
    assert.match(before, /Showing 2 of 2 groups/);
    const exact = page.locator('.duplicate-group').filter({ hasText: 'Exact duplicate' });
    await exact.getByRole('button', { name: 'Remove the other 1' }).click();
    const dialog = await page.locator('#action-confirm').innerText();
    assert.match(dialog, /Kept page/);
    assert.match(dialog, /Extra page/);
    assert.match(dialog, /does not remove that note/);
    assert.match(dialog, /does not remove those tags/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('Duplicate groups were counted again: 1'));
    const removed = await page.locator('[data-duplicate-status]').innerText();
    assert.match(removed, /Removed 1/);
    assert.match(removed, /This scope now has 2/);
    assert.match(removed, /note and tags on the one you kept stay with it/);
    assert.match(removed, /come back only if you restore it/);
    assert.match(removed, /Undo counts this scope again/);
    assert.match(await page.locator('#duplicates-list').innerText(), /Showing 1 of 1 group/);
    assert.equal(await page.evaluate(() => window.testData.metadata.keep.note), 'Kept note');
    assert.equal(await page.evaluate(() => window.testData.metadata.drop), undefined);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('重复组重算后是 1 组'));
    const removedZh = await page.locator('[data-duplicate-status]').innerText();
    assert.match(removedZh, /已删除 1 条/);
    assert.match(removedZh, /笔记和标签还在这条上/);
    assert.match(removedZh, /只有恢复那一条才会回来/);
    assert.match(removedZh, /再删仍要先确认|撤销后会按这个范围再数一次/);
    await page.locator('#language-toggle').click();
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Restore' }).click();
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('counted again: 2'));
    const undone = await page.locator('[data-duplicate-status]').innerText();
    assert.match(undone, /Undid this removal/);
    assert.match(undone, /This scope now has 3/);
    assert.match(undone, /The note and tags are back on this one/);
    assert.match(undone, /Removing it again asks again/);
    const afterUndo = await page.locator('#duplicates-list').innerText();
    assert.match(afterUndo, /Showing 1 of 1 group/);
    assert.match(afterUndo, /Possible duplicate/);
    assert.doesNotMatch(afterUndo, /Exact duplicate/);
    const restored = await page.evaluate(() => {
      const walk = node => {
        if (node.url && node.title === 'Extra page') return node.id;
        for (const child of node.children || []) {
          const found = walk(child);
          if (found) return found;
        }
        return '';
      };
      const id = walk(window.testTree[0]);
      return { id, meta: window.testData.metadata[id] };
    });
    assert.equal(restored.meta.note, 'Dropped note');
    assert.deepEqual(restored.meta.tags, ['dropped-tag']);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('重复组重算后是 2 组'));
    assert.match(await page.locator('[data-duplicate-status]').innerText(), /笔记和标签回到了这一条上/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const possible = page.locator('.duplicate-group').filter({ hasText: 'Possible duplicate' });
    await possible.getByRole('radio', { name: 'Keep this one' }).nth(1).check();
    await possible.getByRole('button', { name: /Remove the other/ }).click();
    const possibleDialog = await page.locator('#action-confirm').innerText();
    assert.match(possibleDialog, /Near page/);
    assert.match(possibleDialog, /Kept page/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('counted again: 0'));
    const afterSecond = await page.locator('[data-duplicate-status]').innerText();
    assert.match(afterSecond, /Removed 2/);
    assert.match(afterSecond, /This scope now has 1/);
    assert.match(afterSecond, /note and tags on the one you kept stay with it/);
    assert.match(await page.locator('#duplicates-list').innerText(), /No duplicates in this view/);
    assert.equal(await page.evaluate(() => {
      const walk = node => (node.url ? 1 : 0) + (node.children || []).reduce((sum, child) => sum + walk(child), 0);
      return walk(window.testTree[0]);
    }), 1);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a library search stays out of the link check, and the broken filter recounts back into search', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'gone', title: 'Gone page', url: 'https://pair.example/gone', parentId: 'shelf', index: 0, dateAdded: 30 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 1, dateAdded: 20 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'other', title: 'Other gone', url: 'https://pair.example/other', parentId: 'drawer', index: 0, dateAdded: 10 },
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'drawer', index: 1, dateAdded: 8 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.language = 'en';
      window.testData.checks = {
        gone: { status: 'unreachable', reason: 'timeout', checkedAt: 4 },
        open: { status: 'online', reason: 'ok', checkedAt: 4 },
        other: { status: 'not-found', reason: 'status', checkedAt: 4 },
        kept: { status: 'online', reason: 'ok', checkedAt: 4 },
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#search-input').fill('pair.example');
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('2 results did not open'));
    const count = await page.locator('#library-count').innerText();
    assert.match(count, /Showing 4 of 4/);
    assert.match(count, /The broken filter recounts the current folder, not this search/);
    const goneRow = page.locator('#library-list .bookmark-row').filter({ hasText: 'Gone page' });
    assert.match(await goneRow.innerText(), /Link result: did not open/);
    assert.match(await goneRow.innerText(), /The search text stays/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    const confirm = await page.locator('#health-confirm').innerText();
    assert.match(confirm, /A library search does not narrow this check either/);
    assert.match(confirm, /A library search is still showing 4 results/);
    assert.match(confirm, /still checks “All bookmarks”/);
    assert.match(confirm, /does not narrow to those results/);
    assert.match(confirm, /The search text stays/);
    await page.locator('#health-confirm').getByRole('button', { name: 'Not now' }).click();
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('#check-links').click();
    const narrowed = await page.locator('#health-confirm').innerText();
    assert.match(narrowed, /Check links in “Shelf”/);
    assert.match(narrowed, /still showing 2 results/);
    assert.match(narrowed, /still checks “Shelf”/);
    assert.match(narrowed, /does not narrow to those results/);
    await page.locator('#health-confirm').getByRole('button', { name: 'Not now' }).click();
    await page.getByRole('button', { name: 'Did not open' }).click();
    await page.waitForFunction(() => (document.querySelector('#health-search-failed')?.textContent || '').includes('This filter has 1 result'));
    const failed = await page.locator('#health-search-failed').innerText();
    assert.match(failed, /The search lists 1 result/);
    assert.match(failed, /this filter is not the search count/);
    assert.match(await page.locator('#health-tally').innerText(), /This filter: 1 result/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#health-search-failed')?.textContent || '').includes('搜索结果里列出其中 1 条'));
    const chinese = await page.locator('#health-search-failed').innerText();
    assert.match(chinese, /这个筛选里打不开的有 1 条/);
    assert.match(chinese, /不是搜索条数/);
    assert.match(chinese, /搜索词还在/);
    await page.locator('[data-view="library"]').click();
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('其中打不开 1 条'));
    const back = await page.locator('#library-count').innerText();
    assert.match(back, /显示 2 \/ 共 2/);
    assert.match(back, /失效筛选按当前范围重数，不是这个搜索条数/);
    assert.match(await page.locator('#library-list').innerText(), /链接结果：打不开/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('changed settings stay out of export and survive an html import', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: 20 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; window.testDownloads = []; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.language = 'en';
      window.testData.librarySort = 'recent';
      window.testData.searchEngines = ['google', 'bing'];
      window.testData.metadata = { kept: { note: 'Shelf note', tags: ['local'] } };
      window.testData.profiles = [
        { id: 'open', name: 'Open setup', baseUrl: 'http://127.0.0.1:9/v1', model: 'mock-model' },
        { id: 'keyed', name: 'Keyed setup', baseUrl: 'http://127.0.0.1:9/v1', model: 'secret-model', apiKey: 'page-only-key' },
      ];
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#library-sort').selectOption('title');
    await page.locator('[data-view="settings"]').click();
    await page.locator('#ai-key').fill('page-only-key');
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#engine-google').uncheck();
    await page.locator('#engine-bing').uncheck();
    await page.locator('#engine-baidu').check();
    const card = await page.locator('.setting-card', { has: page.locator('#export-bookmarks') }).innerText();
    assert.match(card, /not written in either file/);
    assert.match(card, /does not change those/);
    assert.match(card, /profile that includes a key is left out/);
    await page.evaluate(() => {
      if (!HTMLAnchorElement.prototype.__exportNameHook) {
        const anchorClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (this.download) window.testDownloads.unshift({ filename: this.download, state: 'complete' });
          return anchorClick.call(this);
        };
        HTMLAnchorElement.prototype.__exportNameHook = true;
      }
    });
    const htmlFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    const html = readFileSync(await htmlFile.path(), 'utf8');
    assert.equal(html.includes('Kept page'), true);
    assert.equal(html.includes('Shelf note'), false);
    assert.equal(html.includes('page-only-key'), false);
    assert.equal(html.includes('librarySort'), false);
    assert.equal(html.includes('Baidu'), false);
    const status = await page.locator('#duplicate-export-status').innerText();
    assert.match(status, /did not change duplicate groups/);
    assert.match(status, /Language is English, sort is By title, and search engines are Baidu/);
    assert.match(status, /not in either file/);
    const dataFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    const payload = JSON.parse(readFileSync(await dataFile.path(), 'utf8'));
    const raw = JSON.stringify(payload);
    assert.equal(payload.metadata.kept.note, 'Shelf note');
    assert.equal(payload.profiles.length, 1);
    assert.equal(payload.profiles[0].name, 'Open setup');
    assert.equal(payload.profilesOmittedForKey, 1);
    assert.equal(raw.includes('page-only-key'), false);
    assert.equal(raw.includes('apiKey'), false);
    assert.equal(raw.includes('librarySort'), false);
    assert.equal(raw.includes('searchEngines'), false);
    assert.equal(raw.includes('"language"'), false);
    await page.waitForFunction(() => {
      const text = document.querySelector('#toast')?.textContent || '';
      return text.includes('not the whole bookmark library') || text.includes('没有整份书签库');
    });
    const toastText = await page.locator('#toast').innerText();
    assert.match(toastText, /profile that includes a key is left out|带密钥的配置整段不写入/);
    assert.match(toastText, /language, sort or search engines|语言、排序和搜索引擎/);
    await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children[0];
      shelf.children.push({ id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'shelf', index: 1, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /Language is English, sort is By title, and search engines are Baidu/);
    assert.match(notice, /same as before this import/);
    assert.match(notice, /did not change them/);
    assert.equal(await page.locator('#library-sort').inputValue(), 'title');
    assert.equal(await page.locator('#engine-baidu').isChecked(), true);
    assert.equal(await page.locator('#engine-google').isChecked(), false);
    assert.equal(await page.locator('#ai-key').inputValue(), 'page-only-key');
    const stored = await page.evaluate(() => window.chrome.storage.local.get(['language', 'librarySort', 'searchEngines']));
    assert.equal(stored.language, 'en');
    assert.equal(stored.librarySort, 'title');
    assert.deepEqual(stored.searchEngines, ['baidu']);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('语言是中文'));
    const chinese = await page.locator('#import-notice').innerText();
    assert.match(chinese, /排序是按标题/);
    assert.match(chinese, /搜索引擎是 Baidu/);
    assert.match(chinese, /这次导入没有改它们/);
    await page.locator('[data-view="settings"]').click();
    const rewritten = await page.locator('#duplicate-export-status').innerText();
    assert.match(rewritten, /语言是中文，排序是按标题，搜索引擎是 Baidu/);
    assert.match(rewritten, /两种文件都没有/);
    const zhCard = await page.locator('.setting-card', { has: page.locator('#export-bookmarks') }).innerText();
    assert.match(zhCard, /两种文件都不写入/);
    assert.match(zhCard, /不会改这些/);
    assert.equal(await page.locator('#library-sort').inputValue(), 'title');
    assert.equal(await page.locator('#ai-key').inputValue(), 'page-only-key');
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('welcome card counts saved folder rules until access is allowed', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Guide note', url: 'https://guide.example/kept', parentId: 'shelf', index: 0 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(() => {
      window.testData = {
        protectionRules: {
          shelf: { protect: true, noCloud: false, noCheck: false, noSearch: false },
          drawer: { protect: false, noCloud: true, noCheck: false, noSearch: false },
          gone: 'not-a-rule',
        },
      };
    });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#onboarding').waitFor({ state: 'visible' });
    await page.locator('#welcome-rules').waitFor();
    const welcome = await page.locator('#welcome-rules').innerText();
    assert.match(welcome, /Step 1 of 2/);
    assert.match(welcome, /no added count yet/);
    assert.match(welcome, /Saved folder rules: 2 folder rules/);
    assert.match(welcome, /Folders stay unlisted/);
    assert.match(await page.locator('#onboarding').innerText(), /counts them without listing folders/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    const blockedCard = await page.locator('#protection-welcome').innerText();
    assert.match(blockedCard, /folders stay unlisted/);
    assert.match(blockedCard, /Saved folder rules: 2 folder rules/);
    assert.equal(await page.locator('#protected-folder option').count(), 0);
    assert.equal(await page.locator('#save-protection').isDisabled(), true);
    const before = await page.evaluate(() => structuredClone(window.testData.protectionRules));
    assert.equal(await page.locator('#rule-protect').isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => window.testData.protectionRules), before);
    await page.locator('#decline-bookmarks').click();
    const declined = await page.locator('#toast').innerText();
    assert.match(declined, /This card still counts them/);
    assert.match(declined, /extension data can still be exported/);
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    await page.evaluate(() => { window.permissionDecision = false; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('You can continue on this page'));
    const refused = await page.locator('#toast').innerText();
    assert.match(refused, /This card still counts them/);
    assert.match(await page.locator('#welcome-rules').innerText(), /2 folder rules/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#welcome-rules')?.textContent || '').includes('已保存的目录规则 2 条'));
    const zhWelcome = await page.locator('#welcome-rules').innerText();
    assert.match(zhWelcome, /还在第 1 步/);
    assert.match(zhWelcome, /还没有新增计数/);
    assert.match(zhWelcome, /列不出目录/);
    assert.match(await page.locator('#protection-welcome').innerText(), /不能保存规则/);
    assert.match(await page.locator('#protection-welcome').innerText(), /2 条/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#welcome-rules')?.textContent || '').includes('Step 1 of 2'));
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('still the same count'));
    assert.match(await page.locator('#toast').innerText(), /welcome card is put away/i);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protection-welcome').waitFor();
    const allowedCard = await page.locator('#protection-welcome').innerText();
    assert.match(allowedCard, /Folders can be chosen now/);
    assert.match(allowedCard, /still 2 folder rules/);
    assert.equal(await page.locator('#save-protection').isDisabled(), false);
    const options = await page.locator('#protected-folder option').allTextContents();
    assert.equal(options.some(item => item.includes('Shelf')), true);
    assert.equal(options.some(item => item.includes('Drawer')), true);
    await page.locator('#protected-folder').selectOption('shelf');
    assert.equal(await page.locator('#rule-protect').isChecked(), true);
    assert.deepEqual(await page.evaluate(() => window.testData.protectionRules.shelf), { protect: true, noCloud: false, noCheck: false, noSearch: false });
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#protection-welcome')?.textContent || '').includes('欢迎卡已经收起'));
    assert.match(await page.locator('#protection-welcome').innerText(), /仍是 2 条/);
    assert.match(await page.locator('#protection-welcome').innerText(), /目录可以选了/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});


test('a new bookmark in a duplicate group is counted in review inbox and both recount after it is removed', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const fresh = Date.now() + 10000;
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: 10 },
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/kept', parentId: 'shelf', index: 1, dateAdded: fresh },
        { id: 'solo', title: 'Solo page', url: 'https://pair.example/solo', parentId: 'shelf', index: 2, dateAdded: fresh },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testData = { newBookmarksSince: 1000 }; window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const dup = await page.locator('#duplicates-list').innerText();
    assert.match(dup, /Exact duplicate · 2/);
    assert.match(dup, /1 of them includes a new bookmark, 1 in all/);
    assert.match(dup, /Review inbox lists 2 now, and 1 of them is also in those groups/);
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-filter-suggestions').uncheck();
    await page.locator('#inbox-filter-links').uncheck();
    await page.locator('#inbox-filter-new').check();
    const inbox = await page.locator('#inbox-count').innerText();
    assert.match(inbox, /to review/);
    assert.match(inbox, /1 of them includes a new bookmark, 1 in all/);
    assert.match(inbox, /lists 2 now, and 1 of them is also in those groups/);
    assert.match(await page.locator('#inbox-list').innerText(), /Fresh page/);
    assert.doesNotMatch(await page.locator('#inbox-list').innerText(), /Kept page/);
    await page.locator('[data-view="duplicates"]').click();
    const group = page.locator('.duplicate-group').first();
    await group.getByRole('radio', { name: 'Keep this one' }).nth(0).check();
    await group.getByRole('button', { name: /Remove the other/ }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('Removed 1'));
    const after = await page.locator('[data-duplicate-status]').innerText();
    assert.match(after, /Duplicate groups were counted again: 0/);
    assert.match(after, /None of them includes a new bookmark/);
    assert.match(after, /0 of them are also in a duplicate group/);
    await page.locator('[data-view="inbox"]').click();
    const inboxAfter = await page.locator('#inbox-count').innerText();
    assert.match(inboxAfter, /None of them includes a new bookmark/);
    assert.match(inboxAfter, /0 of them are also in a duplicate group/);
    assert.match(inboxAfter, /to review/);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Restore' }).click();
    await page.locator('[data-view="duplicates"]').click();
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('Undid this removal'));
    const undone = await page.locator('[data-duplicate-status]').innerText();
    assert.match(undone, /Duplicate groups were counted again: 1/);
    assert.match(undone, /1 of them includes a new bookmark, 1 in all/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('已撤销这次删除'));
    const zh = await page.locator('[data-duplicate-status]').innerText();
    assert.match(zh, /重复组重算后是 1 组/);
    assert.match(zh, /其中 1 组含新书签，一共 1 条新书签/);
    assert.match(zh, /其中 1 条也在这些重复组里/);
    await page.locator('[data-view="inbox"]').click();
    const zhInbox = await page.locator('#inbox-count').innerText();
    assert.match(zhInbox, /待处理/);
    assert.match(zhInbox, /其中 1 组含新书签，一共 1 条新书签/);
    assert.match(zhInbox, /其中 1 条也在这些重复组里/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('analysis names broken links in the same scope, and pause or resume recounts them beside the suggestion', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'gone', title: 'Gone page', url: 'https://cross.example/gone', parentId: 'shelf', index: 0, dateAdded: 30 },
        { id: 'open', title: 'Open page', url: 'https://cross.example/open', parentId: 'shelf', index: 1, dateAdded: 20 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'home', title: 'Home page', url: 'https://cross.example/gone', parentId: 'drawer', index: 0, dateAdded: 40 },
        { id: 'kept', title: 'Kept page', url: 'https://cross.example/open', parentId: 'drawer', index: 1, dateAdded: 35 },
        { id: 'aside', title: 'Aside page', url: 'https://cross.example/aside', parentId: 'drawer', index: 2, dateAdded: 10 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.checks = {
        gone: { status: 'not-found', kind: 'not-found', checkedAt: 1 },
        open: { status: 'online', kind: 'online', checkedAt: 1 },
        aside: { status: 'gone', kind: 'gone', checkedAt: 1 },
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const dialogs = [];
    page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.dismiss(); });
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    await page.locator('[data-view="organize"]').click();
    const row = page.locator('#organize-list .bookmark-row', { hasText: 'Gone page' });
    await row.waitFor();
    assert.match(await row.innerText(), /Did not open/);
    assert.match(await row.innerText(), /folder suggestion, which is still here/);
    assert.match(await row.innerText(), /broken mark stays on this row/);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('cross-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#scope-select').selectOption('shelf');
    dialogs.length = 0;
    await page.locator('#start-analysis').click();
    await page.waitForTimeout(300);
    const start = dialogs.at(-1) || '';
    if (!/same scope already has 2 link results/.test(start)) throw new Error('START:' + start);
    assert.match(start, /including 1 link that did not open/);
    assert.match(start, /This analysis includes 1 link that did not open/);
    assert.match(start, /recount this scope, not the review count/);
    assert.doesNotMatch(start, /Gone page|Open page|Aside page|https:\/\/cross\.example/);
    const pausedContext = await browser.newContext({ locale: 'en-US' });
    await pausedContext.addInitScript(() => { window.testGrantDefault = true; });
    await pausedContext.addInitScript(chromeMock, tree);
    await pausedContext.addInitScript(() => {
      window.testData.checks = {
        gone: { status: 'not-found', kind: 'not-found', checkedAt: 1 },
        open: { status: 'online', kind: 'online', checkedAt: 1 },
        aside: { status: 'gone', kind: 'gone', checkedAt: 1 },
      };
      window.testData.analysisJob = {
        version: 1,
        jobId: '11111111-1111-4111-8111-111111111111',
        scopeId: 'shelf',
        modelId: JSON.stringify(['https://ai.example/v1', 'cross-model']),
        includePageContent: false,
        bookmarks: [
          { id: 'gone', title: 'Gone page', url: 'https://cross.example/gone', path: 'Shelf', parentId: 'shelf' },
          { id: 'open', title: 'Open page', url: 'https://cross.example/open', path: 'Shelf', parentId: 'shelf' },
        ],
        definitionHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        pending: [],
        processing: [],
        complete: [],
        failed: [{ batchIndex: 0, code: 'cancelled' }],
        current: null,
      };
    });
    const pausedPage = await pausedContext.newPage();
    installPageDialog(pausedPage);
    const resumeDialogs = [];
    pausedPage.on('dialog', dialog => { resumeDialogs.push(dialog.message()); return dialog.dismiss(); });
    pausedPage.on('pageerror', error => errors.push(String(error)));
    pausedPage.on('request', request => requests.push(request.url()));
    await pausedPage.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await pausedPage.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    await pausedPage.locator('[data-view="settings"]').click();
    await pausedPage.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await pausedPage.locator('#scope-select').selectOption('shelf');
    await pausedPage.waitForTimeout(400);
    const scopeNow = await pausedPage.locator('#scope-select').inputValue();
    const progressNow = await pausedPage.locator('#analysis-progress').innerText();
    if (!/2 link results/.test(progressNow)) throw new Error('SCOPE:' + scopeNow + ' PROGRESS:' + progressNow);
    const progress = await pausedPage.locator('#analysis-progress').innerText();
    assert.match(progress, /Paused/);
    assert.match(progress, /including 1 link that did not open/);
    assert.match(progress, /This analysis includes 1 link that did not open/);
    await pausedPage.locator('[data-view="inbox"]').click();
    await pausedPage.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Analysis is paused'));
    const paused = await pausedPage.locator('#inbox-count').innerText();
    assert.match(paused, /same scope already has 2 link results/);
    assert.match(paused, /not how many batches are not started/);
    assert.match(paused, /not the review count/);
    await pausedPage.locator('[data-view="settings"]').click();
    await pausedPage.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await pausedPage.locator('#ai-endpoint').fill('https://ai.example/v1');
    await pausedPage.locator('#ai-model').fill('cross-model');
    await pausedPage.locator('#ai-key').fill('fake-key');
    await pausedPage.locator('#resume-analysis').click();
    await pausedPage.waitForTimeout(300);
    const resume = resumeDialogs.at(-1) || '';
    const resumeToast = await pausedPage.locator('#toast').innerText();
    if (!/This analysis includes 1 link that did not open/.test(resume)) throw new Error('RESUME:' + resume + ' TOAST:' + resumeToast);
    assert.match(resume, /same scope already has 2 link results/);
    assert.match(resume, /recount this scope, not the review count/);
    assert.doesNotMatch(resume, /Gone page|Open page|https:\/\/cross\.example/);
    await pausedPage.locator('#language-toggle').click();
    await pausedPage.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('同一范围里已有链接结果 2 条'));
    const zh = await pausedPage.locator('#analysis-progress').innerText();
    assert.match(zh, /已暂停/);
    assert.match(zh, /其中失效 1 条/);
    assert.match(zh, /这次分析含失效 1 条/);
    assert.match(zh, /按这个范围重数，不按待处理条数重数/);
    await pausedPage.locator('[data-view="organize"]').click();
    const zhRow = await pausedPage.locator('#organize-list .bookmark-row', { hasText: 'Gone page' }).innerText();
    assert.match(zhRow, /打不开/);
    assert.match(zhRow, /目录建议/);
    assert.match(zhRow, /失效标记仍留在这一条上/);
    await pausedContext.close();
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('undoing a batch recounts the moved rows and the protected ones that stayed', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'move-a', title: 'Shift page', url: 'https://shift.example/one', parentId: 'shelf', index: 0 },
        { id: 'move-b', title: 'Shift page two', url: 'https://shift.example/two', parentId: 'shelf', index: 1 },
        { id: 'held', title: 'Held page', url: 'https://shift.example/held', parentId: 'shelf', index: 2 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'home-a', title: 'Home one', url: 'https://shift.example/one', parentId: 'drawer', index: 0 },
        { id: 'home-b', title: 'Home two', url: 'https://shift.example/two', parentId: 'drawer', index: 1 },
        { id: 'home-c', title: 'Home held', url: 'https://shift.example/held', parentId: 'drawer', index: 2 },
        { id: 'pad-a', title: 'Pad one', url: 'https://shift.example/pad-a', parentId: 'drawer', index: 3 },
        { id: 'pad-b', title: 'Pad two', url: 'https://shift.example/pad-b', parentId: 'drawer', index: 4 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.testData.protectionRules = { held: { protect: true, noCloud: false, noCheck: false, noSearch: false } };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list .bookmark-row').first().waitFor();
    const listed = await page.locator('#organize-list').innerText();
    assert.match(listed, /Shift page/);
    assert.equal(listed.includes('Held page'), false);
    await page.locator('#organize-list .bookmark-row').filter({ has: page.getByText('Shift page two', { exact: true }) }).locator('input[type="checkbox"]').check();
    await page.locator('#organize-list .bookmark-row').filter({ has: page.getByText('Shift page', { exact: true }) }).locator('input[type="checkbox"]').check();
    await page.locator('#apply-suggestions').click();
    const moveAsk = await page.locator('#action-confirm').innerText();
    assert.match(moveAsk, /Move 2 bookmarks/);
    assert.match(moveAsk, /1 bookmark cannot be moved or removed and stay/);
    assert.match(moveAsk, /Shift page/);
    assert.equal(moveAsk.includes('Held page'), false);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('Moved 2'));
    const moved = await page.locator('#organize-result').innerText();
    assert.match(moved, /Skipped 0/);
    assert.match(moved, /Undo this batch/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'drawer').children.filter(item => item.id === 'move-a' || item.id === 'move-b').length), 2);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'shelf').children.some(item => item.id === 'held')), true);
    await page.locator('#organize-result').getByRole('button', { name: 'Undo this batch' }).click();
    const undoAsk = await page.locator('#action-confirm').innerText();
    assert.match(undoAsk, /Undo this batch of 2\?/);
    assert.match(undoAsk, /This batch moved 2 bookmarks/);
    assert.match(undoAsk, /These 2 bookmarks can go back/);
    assert.match(undoAsk, /0 bookmarks stayed because they cannot be moved or removed/);
    assert.match(undoAsk, /shows 2 of the ones that can go back/);
    assert.match(undoAsk, /0 of those are not listed/);
    await page.clickConfirm(false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('#organize-result').getByRole('button', { name: '撤销这一批' }).click();
    const undoZh = await page.locator('#action-confirm').innerText();
    assert.match(undoZh, /撤销这一批 2 条/);
    assert.match(undoZh, /这一批移动了 2 条/);
    assert.match(undoZh, /这 2 条可以按从新到旧放回/);
    assert.match(undoZh, /另外 0 条不能移动或删除/);
    assert.match(undoZh, /下面列出能放回的 2 条，还有 0 条没列出来/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === 'shelf').children.filter(item => item.id === 'move-a' || item.id === 'move-b').length === 2);
    const undone = await page.locator('#organize-result').innerText();
    assert.match(undone, /这一批移动了 2 条/);
    assert.match(undone, /放回了 2 条/);
    assert.match(undone, /0 条留在原地/);
    assert.match(undone, /另外 0 条不能移动或删除，当时留着，这次撤销也没有移动它们/);
    assert.equal(undone.includes('Held page'), false);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dataset.languageSave !== '1');
    const english = await page.locator('#organize-result').innerText();
    assert.match(english, /This batch moved 2 bookmarks/);
    assert.match(english, /Put 2 bookmarks back/);
    assert.match(english, /Left 0 bookmarks where they are/);
    assert.match(english, /0 bookmarks cannot be moved or removed and stayed/);
    const toast = await page.locator('#toast').innerText();
    assert.match(toast, /This batch moved 2 bookmarks/);
    assert.match(toast, /Put 2 bookmarks back/);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('export names where notes and tags stay, and an import does not protect the new bookmark', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', index: 0, children: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 0, dateAdded: 3 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 1, dateAdded: 2 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', index: 1, children: [
        { id: 'loose', title: 'Loose page', url: 'https://pair.example/loose', parentId: 'drawer', index: 0, dateAdded: 1 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; window.testDownloads = []; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.language = 'en';
      window.testData.metadata = {
        held: { note: 'Held note', tags: ['kept'] },
        open: { tags: ['open'] },
      };
      window.testData.protectionRules = { shelf: { protect: true } };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').click();
    const card = await page.locator('.setting-card', { has: page.locator('#export-bookmarks') }).innerText();
    assert.match(card, /does not include these notes, summaries or tags/);
    assert.match(card, /protection rules/);
    const htmlFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    const html = readFileSync(await htmlFile.path(), 'utf8');
    assert.equal(html.includes('Held page'), true);
    assert.equal(html.includes('Open page'), true);
    assert.equal(html.includes('Loose page'), true);
    assert.equal(html.includes('Held note'), false);
    assert.equal(html.includes('kept'), false);
    assert.equal(html.includes('protect'), false);
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('does not include notes, summaries, tags'));
    const status = await page.locator('#duplicate-export-status').innerText();
    assert.match(status, /2 bookmarks with a note or tag/);
    assert.match(status, /2 bookmarks that cannot be moved or removed/);
    assert.match(status, /Those notes, summaries and tags stay on the bookmarks here/);
    assert.match(status, /a new bookmark is not protected on its own/);
    const dataFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-data').click(),
    ]).then(([file]) => file);
    const payload = JSON.parse(readFileSync(await dataFile.path(), 'utf8'));
    assert.equal(payload.metadata.held.note, 'Held note');
    assert.deepEqual(payload.metadata.open.tags, ['open']);
    assert.equal(payload.protectionRules.shelf.protect, true);
    assert.equal(JSON.stringify(payload).includes('Held page'), false);
    await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children[0];
      const drawer = window.testTree[0].children[0].children[1];
      shelf.children.push({ id: 'fresh-held', title: 'Fresh held', url: 'https://pair.example/fresh-held', parentId: 'shelf', index: 2, dateAdded: Date.now() });
      drawer.children.push({ id: 'fresh-open', title: 'Fresh open', url: 'https://pair.example/fresh-open', parentId: 'drawer', index: 1, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await page.locator('[data-view="library"]').click();
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /does not get the old note, tags or summary/);
    assert.match(notice, /1 added bookmark lands in a folder that already has a rule/);
    assert.match(notice, /A new folder has no rule of its own/);
    assert.match(notice, /Folder rules are still 1 folder rule/);
    const library = await page.locator('#library-list').innerText();
    assert.match(library, /Fresh held/);
    assert.match(library, /Cannot be moved or removed/);
    assert.equal(library.includes('Held note'), true);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('In this scope, none of the added bookmarks'));
    const drawerNotice = await page.locator('#import-notice').innerText();
    assert.match(drawerNotice, /1 added bookmark in another folder follows a rule/);
    assert.doesNotMatch(drawerNotice, /1 added bookmark lands in a folder/);
    const drawerText = await page.locator('#library-list').innerText();
    assert.match(drawerText, /Fresh open/);
    assert.equal(/Cannot be moved or removed/.test(drawerText), false);
    assert.equal(drawerText.includes('Held note'), false);
    await page.locator('#language-toggle').click();
    await page.locator('[data-view="settings"]').click();
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('有笔记或标签的是 0 条'));
    const chinese = await page.locator('#duplicate-export-status').innerText();
    assert.match(chinese, /不能移动或删除的是 0 条/);
    assert.match(chinese, /不含笔记、摘要、标签/);
    assert.match(chinese, /新书签不会自己受保护/);
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('#export-bookmarks').waitFor();
    const shelfFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    const shelfHtml = readFileSync(await shelfFile.path(), 'utf8');
    assert.equal(shelfHtml.includes('Held page'), true);
    assert.equal(shelfHtml.includes('Loose page'), false);
    assert.equal(shelfHtml.includes('Held note'), false);
    await page.waitForFunction(() => {
      const text = document.querySelector('#duplicate-export-status')?.textContent || '';
      return text.includes('有笔记或标签的是 2 条') && text.includes('不能移动或删除的是 3 条') && text.includes('不含笔记、摘要、标签');
    });
    const shelfStatus = await page.locator('#duplicate-export-status').innerText();
    assert.match(shelfStatus, /这个范围现在是 0/);
    assert.match(shelfStatus, /文件里仍是当时的 0/);
    assert.equal(shelfHtml.includes('Fresh held'), true);
    await page.locator('#scope-select').selectOption('drawer');
    await page.locator('#export-bookmarks').waitFor();
    const drawerFile = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').click(),
    ]).then(([file]) => file);
    const drawerHtml = readFileSync(await drawerFile.path(), 'utf8');
    assert.equal(drawerHtml.includes('Loose page'), true);
    assert.equal(drawerHtml.includes('Held page'), false);
    await page.waitForFunction(() => {
      const text = document.querySelector('#duplicate-export-status')?.textContent || '';
      return text.includes('有笔记或标签的是 0 条') && text.includes('不能移动或删除的是 0 条');
    });
    await page.locator('[data-view="library"]').click();
    const zhNotice = await page.locator('#import-notice').innerText();
    assert.match(zhNotice, /不带这些笔记或标签|没有原来的笔记、标签和摘要/);
    assert.match(zhNotice, /这个范围里没有新增书签落在已有规则的目录里/);
    assert.match(zhNotice, /另外 1 条在别的目录里跟着已有规则/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('undoing a batch leaves the protected skip and recounts only the moved rows', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: '书签栏', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'move-a', title: 'Shift page', url: 'https://shift.example/one', parentId: 'shelf', index: 0 },
        { id: 'held', title: 'Held page', url: 'https://shift.example/held', parentId: 'shelf', index: 1 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'home-a', title: 'Home one', url: 'https://shift.example/one', parentId: 'drawer', index: 0 },
        { id: 'home-b', title: 'Home two', url: 'https://shift.example/two', parentId: 'drawer', index: 1 },
        { id: 'home-c', title: 'Home held', url: 'https://shift.example/held', parentId: 'drawer', index: 2 },
        { id: 'pad-a', title: 'Pad one', url: 'https://shift.example/pad-a', parentId: 'drawer', index: 3 },
        { id: 'pad-b', title: 'Pad two', url: 'https://shift.example/pad-b', parentId: 'drawer', index: 4 },
      ] },
      { id: 'locked', title: 'Locked', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.testData.protectionRules = { locked: { protect: true, noCloud: false, noCheck: false, noSearch: false } };
      window.testData.metadata = {
        held: { suggestedFolderId: 'locked', summary: 'Synthetic result', tags: ['sample'] },
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="organize"]').click();
    await page.locator('#organize-list').getByText('Shift page', { exact: true }).waitFor();
    await page.locator('#organize-list').getByText('Held page', { exact: true }).waitFor();
    await page.locator('#organize-list .bookmark-row').filter({ has: page.getByText('Shift page', { exact: true }) }).locator('input[type="checkbox"]').check();
    await page.locator('#organize-list .bookmark-row').filter({ has: page.getByText('Held page', { exact: true }) }).locator('input[type="checkbox"]').check();
    await page.locator('#apply-suggestions').click();
    const moveAsk = await page.locator('#action-confirm').innerText();
    assert.match(moveAsk, /移动这 1 条/);
    assert.match(moveAsk, /Shift page/);
    assert.equal(moveAsk.includes('Held page'), false);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('已移动 1 条'));
    const moved = await page.locator('#organize-result').innerText();
    assert.match(moved, /跳过 1 条/);
    assert.match(moved, /Held page/);
    assert.match(moved, /不能移动或删除/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'shelf').children.some(item => item.id === 'held')), true);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'drawer').children.some(item => item.id === 'move-a')), true);
    await page.locator('#organize-result').getByRole('button', { name: '撤销这一批' }).click();
    const undoAsk = await page.locator('#action-confirm').innerText();
    assert.match(undoAsk, /撤销这一批 1 条/);
    assert.match(undoAsk, /这一批移动了 1 条/);
    assert.match(undoAsk, /这 1 条可以按从新到旧放回/);
    assert.match(undoAsk, /另外 1 条不能移动或删除，当时留着，这次撤销也不移动它们/);
    assert.match(undoAsk, /Shift page/);
    assert.equal(undoAsk.includes('Held page'), false);
    await page.clickConfirm(true);
    await page.waitForFunction(() => window.testTree[0].children[0].children.find(item => item.id === 'shelf').children.filter(item => item.id === 'move-a' || item.id === 'held').length === 2);
    const undone = await page.locator('#organize-result').innerText();
    assert.match(undone, /这一批移动了 1 条/);
    assert.match(undone, /放回了 1 条/);
    assert.match(undone, /0 条留在原地/);
    assert.match(undone, /另外 1 条不能移动或删除，当时留着，这次撤销也没有移动它们/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dataset.languageSave !== '1');
    const english = await page.locator('#organize-result').innerText();
    assert.match(english, /This batch moved 1 bookmark/);
    assert.match(english, /Put 1 bookmark back/);
    assert.match(english, /Left 0 bookmarks where they are/);
    assert.match(english, /1 bookmark cannot be moved or removed and stayed/);
    const toast = await page.locator('#toast').innerText();
    assert.match(toast, /This batch moved 1 bookmark/);
    assert.match(toast, /1 bookmark cannot be moved or removed and stayed/);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an import enters review inbox, a repeat import does not count it again, and a denial still names the added count', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const added = Date.now();
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 0, dateAdded: added - 9000 },
      ] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, structuredClone(tree));
    await context.addInitScript(() => { window.testData.newBookmarksSince = Date.now() - 1000; });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => /to review/.test(document.querySelector('#inbox-count')?.textContent || ''));
    assert.equal(await page.locator('#inbox-list').getByText('Held page', { exact: true }).count(), 0);
    await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children[0];
      shelf.children.push(
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'shelf', index: 1, dateAdded: Date.now() },
        { id: 'twin', title: 'Twin page', url: 'https://pair.example/held', parentId: 'shelf', index: 2, dateAdded: Date.now() },
      );
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('This import added 2 bookmarks'));
    const imported = await page.locator('#inbox-count').textContent();
    assert.match(imported, /2 items to review/);
    assert.match(imported, /1 address already existed/);
    assert.match(imported, /Nothing was merged or skipped/);
    assert.match(imported, /marks 2 bookmarks from this import as New/);
    assert.match(imported, /This scope, “All bookmarks”, includes 2 bookmarks/);
    assert.match(imported, /does not mark one that is already here as New again/);
    const fresh = page.locator('#inbox-list .bookmark-row', { hasText: 'Fresh page' });
    const twin = page.locator('#inbox-list .bookmark-row', { hasText: 'Twin page' });
    await fresh.waitFor();
    assert.match(await fresh.innerText(), /New/);
    assert.match(await twin.innerText(), /New/);
    await page.evaluate(() => { window.emitBookmark('imported'); });
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('This import added nothing'));
    const repeated = await page.locator('#inbox-count').textContent();
    assert.match(repeated, /2 items to review/);
    assert.match(repeated, /does not mark a bookmark that was already here as New again/);
    assert.match(repeated, /none of them enter review inbox as new/);
    assert.equal(await page.locator('#inbox-list .bookmark-row', { hasText: 'Fresh page' }).count(), 1);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('这次导入没有新增'));
    const repeatedZh = await page.locator('#inbox-count').textContent();
    assert.match(repeatedZh, /2 条待处理/);
    assert.match(repeatedZh, /不把已有的书签再标成新书签/);
    assert.match(repeatedZh, /没有新的一条进待处理/);
    await page.locator('#scope-select').selectOption('shelf');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Shelf'));
    await page.evaluate(() => {
      const loose = { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'loose', title: 'Loose page', url: 'https://pair.example/loose', parentId: 'drawer', index: 0, dateAdded: Date.now() },
      ] };
      window.testTree[0].children[0].children.push(loose);
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('这次导入新增 1 条'));
    const second = await page.locator('#inbox-count').textContent();
    assert.match(second, /其中 0 个网址原来就有/);
    assert.match(second, /待处理把这次的 1 条标成新书签/);
    assert.match(second, /当前范围「Shelf」里有 0 条/);
    assert.match(second, /另外 1 条在别的目录/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('当前范围「Drawer」里有 1 条'));
    await page.locator('#inbox-list').getByText('Loose page', { exact: true }).waitFor();
    assert.match(await page.locator('#inbox-list .bookmark-row', { hasText: 'Loose page' }).innerText(), /新书签/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('This scope, “Drawer”, includes 1 bookmark'));
    await page.locator('[data-view="settings"]').click();
    await page.locator('#revoke-bookmarks').click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Nothing was moved or deleted'));
    await page.evaluate(() => { window.permissionDecision = false; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('You can continue on this page'));
    await page.locator('[data-view="inbox"]').click();
    const denied = await page.locator('#inbox-count').textContent();
    assert.match(denied, /cannot list items or count the new bookmarks/);
    assert.match(denied, /This import added 1 bookmark/);
    assert.match(denied, /0 addresses already existed/);
    assert.match(denied, /does not list these additions or mark them New/);
    assert.doesNotMatch(await page.locator('#inbox-list').innerText(), /Loose page|Fresh page|Held page/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('这次导入新增 1 条'));
    const deniedZh = await page.locator('#inbox-count').textContent();
    assert.match(deniedZh, /列不出待处理，也数不出其中的新书签/);
    assert.match(deniedZh, /其中 0 个网址原来就有/);
    assert.match(deniedZh, /待处理列不出这些新增，也不把它们标成新书签/);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('上次记下的起点还在'));
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#inbox-list').getByText('Loose page', { exact: true }).waitFor();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('这次导入新增 1 条'));
    const restored = await page.locator('#inbox-count').textContent();
    assert.match(restored, /3 条待处理/);
    assert.match(restored, /待处理把这次的 1 条标成新书签/);
    assert.match(restored, /当前范围「全部书签」里有 1 条/);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an open settings confirm rewrites the count and buttons in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 0 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 1 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'loose', title: 'Loose page', url: 'https://pair.example/loose', parentId: 'drawer', index: 0 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.metadata = { open: { summary: 'Already written' } };
      window.testData.protectionRules = { held: { noCloud: true } };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('test-model');
    await page.locator('#ai-key').fill('fake-key');
    await page.locator('#scope-select').selectOption('drawer');
    await page.locator('#start-analysis').click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    const english = await dialog.innerText();
    assert.match(english, /Start this analysis/);
    assert.match(english, /1 bookmark/);
    assert.equal(english.includes('not to be sent to AI'), false);
    assert.equal(english.includes('2 bookmarks'), false);
    const buttons = await dialog.locator('button').allTextContents();
    assert.deepEqual(buttons, ['中文', 'Not now', 'Continue']);
    await dialog.locator('[data-confirm-language]').click();
    await page.waitForFunction(() => (document.querySelector('#action-confirm h2')?.textContent || '').includes('开始这次分析'));
    const chinese = await dialog.innerText();
    assert.match(chinese, /1 条/);
    assert.equal(chinese.includes('不发送给 AI'), false);
    assert.equal(chinese.includes('2 条书签'), false);
    assert.deepEqual(await dialog.locator('button').allTextContents(), ['EN', '暂时不用', '继续']);
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('另外 1 条设了不发送给 AI'));
    const widenedZh = await dialog.innerText();
    assert.match(widenedZh, /1 条书签/);
    assert.match(widenedZh, /另外 1 条已经有摘要，这次不发送/);
    assert.equal(widenedZh.includes('2 条书签'), false);
    await dialog.locator('[data-confirm-language]').click();
    await page.waitForFunction(() => (document.querySelector('#action-confirm h2')?.textContent || '').includes('Start this analysis'));
    const widened = await dialog.innerText();
    assert.match(widened, /1 bookmark/);
    assert.match(widened, /1 more was set not to be sent to AI/);
    assert.match(widened, /1 bookmark already has a summary/);
    assert.equal(widened.includes('2 bookmarks'), false);
    await dialog.getByRole('button', { name: 'Not now' }).click();
    await page.waitForFunction(() => !document.querySelector('#action-confirm'));
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    await page.locator('#clear-data').click();
    await dialog.waitFor();
    const clearEnglish = await dialog.innerText();
    assert.match(clearEnglish, /Delete this extension data/);
    assert.match(clearEnglish, /0 notes/);
    assert.match(clearEnglish, /1 summary/);
    assert.deepEqual(await dialog.locator('button').allTextContents(), ['中文', 'Not now', 'Continue']);
    await dialog.locator('[data-confirm-language]').click();
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('清除这些插件数据'));
    const clearChinese = await dialog.innerText();
    assert.match(clearChinese, /笔记 0 条/);
    assert.match(clearChinese, /摘要 1 条/);
    assert.deepEqual(await dialog.locator('button').allTextContents(), ['EN', '暂时不用', '继续']);
    await dialog.getByRole('button', { name: '暂时不用' }).click();
    await page.waitForFunction(() => !document.querySelector('#action-confirm'));
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('duplicate groups mark a broken link, drop that result after removal, and restore it', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'书签栏', parentId:'0', children:[
      { id:'shelf', title:'Shelf', parentId:'1', children:[
        { id:'keep', title:'Kept page', url:'https://pair.example/item#one', parentId:'shelf', index:0 },
        { id:'gone', title:'Gone page', url:'https://pair.example/item#two', parentId:'shelf', index:1 },
        { id:'solo', title:'Solo page', url:'https://pair.example/solo', parentId:'shelf', index:2 }
      ]}
    ]}] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        window.testRequests.push({ url: href });
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        if (href.includes('pair.example/item')) return new Response('', { status: 404 });
        if (href.includes('pair.example/solo')) return new Response('', { status: 200 });
        return new Response('', { status: 404 });
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    await page.locator('#health-confirm').getByRole('button', { name:'继续检查' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('检查结束'));
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const before = await page.locator('#duplicates-list').innerText();
    assert.match(before, /1 组已有链接结果，其中 1 组含失效，一共 2 条失效/);
    assert.match(before, /已保存的检查结果 3 条，其中失效 2 条/);
    assert.match(before, /失效不是打不开的证明/);
    const group = page.locator('.duplicate-group').filter({ hasText: 'Kept page' });
    assert.match(await group.innerText(), /打不开/);
    assert.match(await group.innerText(), /不是打不开的证明/);
    assert.match(await group.innerText(), /也不会单独删掉这一组/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const englishBefore = await page.locator('.duplicate-health-cross').innerText();
    assert.match(englishBefore, /1 duplicate group/);
    assert.match(englishBefore, /1 already has a link result/);
    assert.match(englishBefore, /includes a link that did not open, 2 in all/);
    assert.match(englishBefore, /Saved checks: 3, including 2 links that did not open/);
    assert.match(englishBefore, /not proof the page is gone/);
    assert.match(await page.locator('.duplicate-group').innerText(), /Did not open/);
    assert.match(await page.locator('.duplicate-group').innerText(), /not proof the page is gone/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await group.getByRole('radio', { name: '留下' }).nth(0).check();
    await group.getByRole('button', { name: '删掉其余 1 条' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'暂时不用' }).click();
    assert.match(await page.locator('#duplicates-list').innerText(), /Gone page/);
    await group.getByRole('button', { name: '删掉其余 1 条' }).click();
    await page.locator('#action-confirm').getByRole('button', { name:'继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('已删掉 1 条重复'));
    const progress = await page.locator('#check-progress').innerText();
    assert.match(progress, /删掉的 1 条，链接结果跟着离开这个范围/);
    assert.match(progress, /留下的那条，链接结果还在/);
    assert.match(progress, /这个范围现在没有重复组/);
    assert.match(progress, /已保存的检查结果 2 条，其中失效 1 条/);
    assert.match(progress, /已保存的检查结果 2 条，其中失效 1 条/);
    assert.match(progress, /这次检查没有删除书签/);
    const status = await page.locator('[data-duplicate-status]').innerText();
    assert.match(status, /已删除 1 条/);
    assert.match(status, /重复组重算后是 0 组/);
    assert.match(status, /链接结果跟着离开这个范围/);
    assert.match(status, /这个范围现在没有重复组/);
    assert.match(status, /其中失效 1 条/);
    await page.locator('[data-view="health"]').click();
    await page.getByRole('button', { name:'全部结果' }).click();
    const health = await page.locator('#health-list').innerText();
    assert.match(health, /Kept page/);
    assert.match(health, /Solo page/);
    assert.doesNotMatch(health, /Gone page/);
    assert.match(health, /已列出 2 \/ 这个筛选 2 条/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const englishProgress = await page.locator('#check-progress').innerText();
    assert.match(englishProgress, /Removed 1 duplicate/);
    assert.match(englishProgress, /The link result on 1 removed bookmark left this scope/);
    assert.match(englishProgress, /The link result on the one you kept stays/);
    assert.match(englishProgress, /no duplicate groups now/);
    assert.match(englishProgress, /1 link that did not open/);
    assert.match(englishProgress, /Saved checks: 2, including 1 link that did not open/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('[data-view="activity"]').click();
    await page.locator('.bookmark-row.just-confirmed').getByRole('button', { name:'恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('原来的链接结果跟着这一条回来了'));
    const toast = await page.locator('#toast').innerText();
    assert.match(toast, /已撤销这次删除/);
    assert.match(toast, /重复组重算后是 1 组/);
    assert.match(toast, /1 组含失效，一共 2 条失效/);
    assert.match(toast, /这次没有再打开地址/);
    const carried = await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children.find(item => item.id === 'shelf');
      const back = shelf.children.find(item => item.title === 'Gone page');
      return { id: back?.id || '', check: back ? window.testData.checks[back.id]?.kind || window.testData.checks[back.id]?.status || '' : '' };
    });
    assert.equal(carried.check, 'not-found');
    await page.locator('[data-view="duplicates"]').click();
    assert.match(await page.locator('.duplicate-health-cross').innerText(), /一共 2 条失效/);
    assert.match(await page.locator('.duplicate-group').innerText(), /Gone page/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const englishToast = await page.locator('#toast').innerText();
    assert.match(englishToast, /Undid this removal/);
    assert.match(englishToast, /The earlier link result came back with this one/);
    assert.match(englishToast, /2 in all/);
    assert.match(englishToast, /No address was opened again/);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('accepting or ignoring one suggestion says where the note and tags go, then recounts review', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const added = Date.now();
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'home', title: 'Home page', url: 'https://pair.example/home', parentId: 'shelf', index: 0, dateAdded: added - 9000 },
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 1, dateAdded: added - 8000 },
      ] },
      { id: 'loose', title: 'Loose', parentId: '1', children: [
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'loose', index: 0, dateAdded: added + 4000 },
        { id: 'quiet', title: 'Quiet page', url: 'https://pair.example/quiet', parentId: 'loose', index: 1, dateAdded: added + 2000 },
        { id: 'plain', title: 'Plain page', url: 'https://other.example/plain', parentId: 'loose', index: 2, dateAdded: added - 7000 },
      ] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, structuredClone(tree));
    await context.addInitScript(() => {
      window.testData.metadata = {
        fresh: { note: 'Carry this note', tags: ['guide'] },
        quiet: { note: 'Leave this note', tags: ['guide'] },
      };
      window.testData.newBookmarksSince = Date.now() - 1000;
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="inbox"]').click();
    await page.locator('#inbox-list').getByText('Fresh page', { exact: true }).waitFor();
    const before = await page.locator('#inbox-count').textContent();
    if (!/4 items to review/.test(before)) throw new Error('BEFORE:' + before);
    const fresh = page.locator('#inbox-list .bookmark-row', { hasText: 'Fresh page' });
    assert.match(await fresh.innerText(), /Folder suggestion/);
    await fresh.getByRole('button', { name: 'Move here' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Accepted 1 folder suggestion'));
    const accepted = await page.locator('#inbox-count').textContent();
    assert.match(accepted, /2 items to review/);
    assert.match(accepted, /The note and tags went with it to the new folder/);
    assert.match(accepted, /Nothing was copied/);
    assert.match(accepted, /Review recounts the current view/);
    assert.match(accepted, /Same saved view/);
    assert.doesNotMatch(accepted, /Carry this note|Leave this note|guide/);
    const toast = await page.locator('#toast').innerText();
    assert.match(toast, /The note and tags still follow this bookmark/);
    assert.match(toast, /went with it to the new folder/);
    const quiet = page.locator('#inbox-list .bookmark-row', { hasText: 'Quiet page' });
    await quiet.getByRole('button', { name: 'Not now' }).click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Ignored 1 folder suggestion'));
    const ignored = await page.locator('#inbox-count').textContent();
    assert.match(ignored, /2 items to review/);
    assert.match(ignored, /The note and tags stay where this bookmark is/);
    assert.match(ignored, /did not follow the suggestion/);
    assert.match(ignored, /still new/);
    assert.match(ignored, /no longer offers a move/);
    assert.match(ignored, /Review recounts the current view/);
    assert.doesNotMatch(ignored, /Leave this note|guide|Carry this note/);
    assert.match(await quiet.innerText(), /no move button/);
    assert.equal(await quiet.getByRole('button', { name: 'Move here' }).count(), 0);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    const chinese = await page.locator('#inbox-count').textContent();
    assert.match(chinese, /2 条待处理/);
    assert.match(chinese, /刚忽略 1 条目录建议/);
    assert.match(chinese, /笔记和标签还在原地/);
    assert.match(chinese, /待处理按现在的筛选重数/);
    assert.match(chinese, /还是这个筛选/);
    assert.doesNotMatch(chinese, /Leave this note|guide/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.match(await page.locator('#inbox-count').textContent(), /The note and tags stay where this bookmark is/);
    const stored = await page.evaluate(() => window.testData.metadata.fresh);
    assert.equal(stored.note, 'Carry this note');
    assert.deepEqual(stored.tags, ['guide']);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a large paused analysis names each batch of 20 beside the review page, and resume recounts both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const shelf = [];
    for (let i = 1; i <= 45; i += 1) {
      shelf.push({ id: `p${i}`, title: `Pile ${i}`, url: `https://batch.example/pile/${i}`, parentId: 'shelf', index: i - 1, dateAdded: 1000 + i });
    }
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: shelf },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [] },
    ] }] }];
    const bookmarks = shelf.map(item => ({ id: item.id, title: item.title, url: item.url, path: 'Shelf', parentId: 'shelf' }));
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(saved => {
      window.testData.analysisJob = saved;
      window.testData.metadata = Object.fromEntries(Array.from({ length: 45 }, (_, index) => [`p${index + 1}`, { suggestedFolderId: 'drawer' }]));
    }, {
      version: 1,
      jobId: '22222222-2222-4222-8222-222222222222',
      scopeId: 'shelf',
      modelId: JSON.stringify(['https://ai.example/v1', 'batch-model']),
      includePageContent: false,
      bookmarks,
      definitionHash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      pending: [2],
      processing: [],
      complete: [0],
      failed: [{ batchIndex: 1, code: 'cancelled' }],
      current: null,
    });

    const page = await context.newPage();
    installPageDialog(page);
    const dialogs = [];
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);

    await page.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#scope-select').selectOption('shelf');
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('at most 20 each'));
    const progress = await page.locator('#analysis-progress').innerText();
    assert.match(progress, /45 bookmarks in 3 batches, at most 20 each/);
    assert.match(progress, /Done 1/);
    assert.match(progress, /Not started 1/);
    assert.match(progress, /Not finished 1/);
    assert.match(progress, /Review inbox lists 45 items now, and this page lists 45, not the 20 in one batch/);
    assert.doesNotMatch(progress, /Pile 1|https:\/\/batch\.example/);
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('this page lists 45'));
    const paused = await page.locator('#inbox-count').innerText();
    assert.match(paused, /45 items to review/);
    assert.match(paused, /not how many batches are not started/);
    assert.match(paused, /45 bookmarks in 3 batches, at most 20 each/);
    assert.match(paused, /this page lists 45, not the 20 in one batch/);
    assert.equal(await page.locator('#inbox-list .bookmark-row').count(), 45);
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('batch-model');
    await page.locator('#ai-key').fill('fake-key');
    dialogs.length = 0;
    await page.locator('#resume-analysis').click();
    const opened = await page.locator('#action-confirm').waitFor({ state: 'visible', timeout: 4000 }).then(() => true).catch(() => false);
    const resume = opened ? await page.locator('#action-confirm').innerText() : (dialogs.at(-1) || '');
    if (!/this page lists 45/.test(resume)) throw new Error('RESUME:' + resume);
    assert.match(resume, /45 bookmarks · 3 batches/);
    assert.match(resume, /at most 20 each/);
    assert.match(resume, /Not started 1 batch/);
    assert.match(resume, /Not finished 1 batch/);
    assert.doesNotMatch(resume, /Pile 21|https:\/\/batch\.example/);
    await page.locator('#action-confirm [data-confirm-language]').click();
    await page.waitForTimeout(500);
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('这一页列出 45 条'));
    const zhDialog = await page.locator('#action-confirm').innerText();
    assert.match(zhDialog, /45 条书签 · 3 批/);
    assert.match(zhDialog, /每批最多 20 条/);
    assert.match(zhDialog, /还没分析 1 批/);
    assert.match(zhDialog, /没完成 1 批/);
    assert.match(zhDialog, /待处理现在是 45 条，这一页列出 45 条，不是这一批的 20 条/);
    await page.locator('#action-confirm [data-confirm-language]').click();
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('this page lists 45'));
    await page.clickConfirm(false);
    await page.locator('#language-toggle').click();
    await page.locator('[data-view="inbox"]').click();
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('每批最多 20 条'));
    const zhInbox = await page.locator('#inbox-count').innerText();
    assert.match(zhInbox, /45 条待处理/);
    assert.match(zhInbox, /不是还没分析的批次数/);
    assert.match(zhInbox, /分成 3 批，每批最多 20 条/);
    assert.match(zhInbox, /这一页列出 45 条，不是这一批的 20 条/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('search results mark duplicate groups, and removing one recounts the search beside the scope', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: 40 },
        { id: 'extra', title: 'Extra page', url: 'https://pair.example/kept?utm_source=ad', parentId: 'shelf', index: 1, dateAdded: 30 },
        { id: 'near', title: 'Near page', url: 'https://pair.example/near', parentId: 'shelf', index: 2, dateAdded: 20 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'other', title: 'Other page', url: 'https://pair.example/near', parentId: 'drawer', index: 0, dateAdded: 10 },
        { id: 'solo', title: 'Solo page', url: 'https://pair.example/solo', parentId: 'drawer', index: 1, dateAdded: 8 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => { window.testData.language = 'en'; });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#search-input').fill('pair.example');
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('2 duplicate groups in these results'));
    const count = await page.locator('#library-count').innerText();
    assert.match(count, /Showing 5 of 5/);
    assert.match(count, /The duplicate page recounts the current folder, not this search/);
    const kept = page.locator('#library-list .bookmark-row').filter({ hasText: 'Kept page' });
    const extra = page.locator('#library-list .bookmark-row').filter({ hasText: 'Extra page' });
    const near = page.locator('#library-list .bookmark-row').filter({ hasText: 'Near page' });
    const solo = page.locator('#library-list .bookmark-row').filter({ hasText: 'Solo page' });
    assert.match(await kept.innerText(), /Duplicate group: a possible duplicate/);
    assert.match(await extra.innerText(), /Duplicate group: a possible duplicate/);
    assert.match(await near.innerText(), /Duplicate group: an exact duplicate/);
    assert.doesNotMatch(await solo.innerText(), /Duplicate group/);
    assert.match(await kept.innerText(), /The search text stays/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    await extra.getByRole('button', { name: 'Remove bookmark' }).click();
    const confirm = await page.locator('#action-confirm').innerText();
    assert.match(confirm, /The search and the filters stay/);
    assert.match(confirm, /this row leaves the results/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Search results now show 4 results'));
    const progress = await page.locator('#check-progress').innerText();
    assert.match(progress, /This scope now has 4/);
    assert.match(progress, /Duplicate groups: 1/);
    assert.match(progress, /with 1 duplicate group/);
    assert.match(progress, /The duplicate page recounts the current folder: 1 group, not this search/);
    assert.match(progress, /The search text stays/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    assert.match(await page.locator('#library-count').innerText(), /1 duplicate group in these results/);
    assert.doesNotMatch(await page.locator('#library-list').innerText(), /Extra page/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('搜索结果现在 4 条'));
    const zh = await page.locator('#check-progress').innerText();
    assert.match(zh, /当前范围现在 4 条/);
    assert.match(zh, /重复组现在 1 组/);
    assert.match(zh, /其中重复 1 组/);
    assert.match(zh, /重复页按当前范围重数，现在 1 组，不是这个搜索条数/);
    assert.match(zh, /搜索词还在/);
    const zhCount = await page.locator('#library-count').innerText();
    assert.match(zhCount, /搜索结果里有 1 组重复/);
    assert.match(zhCount, /重复页按当前范围重数，不是这个搜索条数/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Near page' }).innerText(), /重复组：完全重复/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Other page' }).innerText(), /重复组：完全重复/);
    assert.doesNotMatch(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Kept page' }).innerText(), /重复组/);
    await page.locator('[data-view="duplicates"]').click();
    await page.waitForFunction(() => (document.querySelector('#duplicates-list')?.textContent || '').includes('1 组'));
    const duplicates = await page.locator('#duplicates-list').innerText();
    assert.match(duplicates, /完全重复/);
    assert.doesNotMatch(duplicates, /可能重复/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an import recounts a move, a delete, and undo in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: Date.now() - 5000 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#new-only').check();
    await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children[0];
      const drawer = window.testTree[0].children[0].children[1];
      window.emitBookmark('import-began');
      shelf.children.push({ id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'shelf', index: shelf.children.length, dateAdded: Date.now() });
      drawer.children.push({ id: 'side', title: 'Side page', url: 'https://pair.example/side', parentId: 'drawer', index: 0, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await page.locator('#import-notice').waitFor();
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('2 added'));
    await page.locator('#scope-select').selectOption('shelf');
    await page.waitForFunction(() => {
      const text = document.querySelector('#import-notice')?.textContent || '';
      return text.includes('includes 1 bookmark added just now') && text.includes('1 bookmark is in another folder');
    });
    await page.locator('#search-input').fill('Fresh page');
    const fresh = page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh page' });
    await fresh.locator('.move-select').selectOption('drawer');
    await page.clickConfirm(true);
    await page.waitForFunction(() => {
      const text = document.querySelector('#toast')?.textContent || '';
      return text.includes('came from the import') && text.includes('added count is still 2') && text.includes('1 bookmark has moved');
    });
    await page.locator('#search-input').fill('');
    await page.waitForFunction(() => {
      const text = document.querySelector('#import-notice')?.textContent || '';
      return text.includes('has none of the bookmarks added just now') && text.includes('2 added bookmarks are still here') && text.includes('1 bookmark was moved');
    });
    assert.match(await page.locator('#summary').innerText(), /0/);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: 'Undo' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('back in the folder from the import'));
    await page.locator('[data-view="library"]').click();
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('includes 1 bookmark added just now'));
    assert.doesNotMatch(await page.locator('#import-notice').innerText(), /was moved/);
    await page.locator('#search-input').fill('Fresh page');
    await page.locator('#library-list').getByRole('button', { name: 'Remove bookmark' }).click();
    await page.clickConfirm(true);
    await page.waitForFunction(() => {
      const text = document.querySelector('#toast')?.textContent || '';
      return text.includes('came from the import') && text.includes('1 bookmark was deleted') && text.includes('added count is now 1');
    });
    await page.locator('#search-input').fill('');
    await page.waitForFunction(() => {
      const text = document.querySelector('#import-notice')?.textContent || '';
      return text.includes('When that import finished the library had 3') && text.includes('The library now has 2') && text.includes('1 bookmark was deleted') && text.includes('Added since access no longer lists');
    });
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => {
      const text = document.querySelector('#import-notice')?.textContent || '';
      const toast = document.querySelector('#toast')?.textContent || '';
      return text.includes('新增 2 条') && text.includes('已经删掉 1 条') && text.includes('新增计数不再算它们') && text.includes('当前范围「Shelf」里没有这次新增的书签') && toast.includes('这一条是这次导入的') && toast.includes('新增计数现在是 1 条');
    });
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('新增计数加回'));
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => {
      const toast = document.querySelector('#toast')?.textContent || '';
      return toast.includes('came from the import') && toast.includes('added count includes it again');
    });
    await page.locator('#language-toggle').click();
    await page.locator('[data-view="library"]').click();
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => {
      const text = document.querySelector('#import-notice')?.textContent || '';
      return text.includes('现在一共 3 条') && text.includes('撤销删除后放回 1 条') && text.includes('当前范围「全部书签」里有这次新增的 2 条');
    });
    assert.match(await page.locator('#library-list').innerText(), /Fresh page/);
    assert.match(await page.locator('#summary').innerText(), /2/);
    await page.locator('#new-only').check();
    await page.waitForFunction(() => (document.querySelector('#library-list')?.innerText || '').includes('Fresh page'));
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an import before bookmark access rewrites the welcome step and keeps the added count', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Guide note', url: 'https://guide.example/kept', parentId: 'shelf', index: 0, dateAdded: 10 },
      ] },
    ] }] }];
    await context.addInitScript(() => {
      window.testData = {
        protectionRules: { shelf: { protect: true, noCloud: false, noCheck: false, noSearch: false } },
      };
    });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.locator('#onboarding').waitFor({ state: 'visible' });
    await page.locator('#welcome-rules').waitFor();
    const before = await page.locator('#welcome-rules').innerText();
    assert.match(before, /Step 1 of 2/);
    assert.match(before, /no added count yet/);
    assert.match(before, /1 folder rule/);
    await page.evaluate(() => {
      const folder = window.testTree[0].children[0].children[0];
      folder.children.push({ id: 'fresh', title: 'Fresh page', url: 'https://guide.example/fresh', parentId: 'shelf', index: 1, dateAdded: Date.now() });
      folder.children.push({ id: 'side', title: 'Side page', url: 'https://guide.example/side', parentId: 'shelf', index: 2, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await page.locator('#import-notice').waitFor();
    await page.waitForFunction(() => (document.querySelector('#welcome-rules')?.textContent || '').includes('added 2 bookmarks'));
    const step = await page.locator('#welcome-rules').innerText();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(step, /Step 1 of 2/);
    assert.match(step, /the library now has 3 bookmarks/);
    assert.match(step, /still 1 folder rule/);
    assert.match(step, /the added count is still 2 bookmarks/);
    assert.match(notice, /Step 1 of 2/);
    assert.match(notice, /2 added/);
    assert.match(notice, /not listed yet/);
    assert.match(notice, /allow access first, then read the count/);
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    assert.doesNotMatch(await page.locator('#library-list').innerText(), /Fresh page/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#welcome-rules')?.textContent || '').includes('还在第 1 步'));
    const zhStep = await page.locator('#welcome-rules').innerText();
    const zhNotice = await page.locator('#import-notice').innerText();
    assert.match(zhStep, /新增 2 条/);
    assert.match(zhStep, /现在一共 3 条/);
    assert.match(zhStep, /目录规则 1 条/);
    assert.match(zhStep, /新增计数也还是这 2 条/);
    assert.match(zhNotice, /还在第 1 步/);
    assert.match(zhNotice, /新增 2 条/);
    assert.match(zhNotice, /先允许访问，再看计数/);
    await page.evaluate(() => { window.permissionDecision = true; });
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    await page.locator('#welcome-rules').waitFor();
    const done = await page.locator('#welcome-rules').innerText();
    assert.match(done, /第 2 步已经完成/);
    assert.match(done, /新增 2 条/);
    assert.match(done, /现在一共 3 条/);
    assert.match(await page.locator('#import-notice').innerText(), /第 2 步已经完成/);
    assert.match(await page.locator('#library-list').innerText(), /Fresh page/);
    assert.match(await page.locator('#library-list').innerText(), /Side page/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#welcome-rules')?.textContent || '').includes('Step 2 of 2 is done'));
    const englishDone = await page.locator('#welcome-rules').innerText();
    assert.match(englishDone, /added 2 bookmarks/);
    assert.match(englishDone, /the library now has 3 bookmarks/);
    assert.match(englishDone, /still 1 folder rule/);
    assert.match(await page.locator('#import-notice').innerText(), /Step 2 of 2 is done/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${server.address().port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a protected bookmark is skipped in a bulk removal, then undo recounts the scope', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'gone', title: 'Gone page', url: 'https://pair.example/gone', parentId: 'shelf', index: 0, dateAdded: 1700000000000 },
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 1, dateAdded: 1700000000002 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'drawer', index: 0, dateAdded: 1700000000001 },
      ] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => {
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        window.testRequests.push({ url: href });
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        if (href.includes('/kept')) return new Response('', { status: 200 });
        return new Response('', { status: 404 });
      };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').click();
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#protected-folder').selectOption('drawer');
    await page.locator('#rule-protect').check();
    await page.locator('#save-protection').click();
    await page.waitForFunction(() => (document.querySelector('#protection-status')?.textContent || '').includes('Saved') || (document.querySelector('#protection-status')?.textContent || '').includes('已保存'));
    await page.locator('#scope-select').selectOption('1');
    await page.locator('[data-view="health"]').click();
    await page.locator('#check-links').click();
    await page.locator('#health-confirm').getByRole('button', { name: 'Continue the check' }).click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Check finished'), null, { timeout: 20000 });
    await page.getByRole('button', { name: 'Did not open' }).click();
    await page.locator('#health-select-listed').click();
    await page.waitForFunction(() => (document.querySelector('#health-selection')?.textContent || '').includes('2 bookmarks selected'));
    assert.match(await page.locator('#health-selection').innerText(), /1 bookmark can be removed/);
    assert.match(await page.locator('#health-selection').innerText(), /1 bookmark cannot be moved or removed/);
    await page.locator('#health-delete-selected').click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    const english = await dialog.innerText();
    assert.match(english, /Remove these 1 bookmark/);
    assert.match(english, /2 bookmarks selected/);
    assert.match(english, /1 bookmark can be removed/);
    assert.match(english, /1 bookmark cannot be moved or removed and stay/);
    assert.doesNotMatch(english, /Gone page|Held page|pair\.example/);
    await dialog.getByRole('button', { name: '中文' }).click();
    await page.waitForTimeout(300);
    const chinese = await dialog.innerText();
        assert.match(chinese, /删除选中的这 1 条/);
    assert.match(chinese, /选中 2 条/);
    assert.match(chinese, /不能移动或删除的 1 条会留着/);
    await dialog.getByRole('button', { name: '暂时不用' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('没有进行任何修改'));
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.reduce((sum, folder) => sum + folder.children.length, 0)), 3);
    await page.locator('#health-delete-selected').click();
    await page.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已删除 1 条'));
    const done = await page.locator('#toast').innerText();
    assert.match(done, /跳过不能移动或删除的 1 条/);
    assert.match(done, /当前范围现在 2 条/);
    assert.match(await page.locator('#check-progress').innerText(), /已保存的检查结果 2 条/);
    assert.equal(await page.evaluate(() => JSON.stringify(window.testTree).includes('Gone page')), false);
    assert.equal(await page.evaluate(() => JSON.stringify(window.testTree).includes('Held page')), true);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('已恢复这一条'));
    const restored = await page.locator('#check-progress').innerText();
    assert.match(restored, /当前范围现在 3 条/);
    assert.match(restored, /已保存的检查结果 3 条/);
    assert.match(restored, /重复组现在/);
    assert.match(restored, /目录建议现在/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('This scope now has 3'));
    assert.match(await page.locator('#check-progress').innerText(), /Saved checks: 3/);
    assert.match(await page.locator('#toast').innerText(), /Duplicate groups: /);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.reduce((sum, folder) => sum + folder.children.length, 0)), 3);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});

test('a tag search recounts after the tags change, in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: 40 },
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'shelf', index: 1, dateAdded: 30 },
        { id: 'solo', title: 'Solo page', url: 'https://pair.example/solo', parentId: 'shelf', index: 2, dateAdded: 20 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => { window.testData.language = 'en'; });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.metadata = {
        kept: { tags: ['cedar'], summary: 'kept brief' },
        fresh: { note: 'a handwritten line' },
        solo: { tags: ['maple'] },
      };
    });
    await page.locator('#refresh-button').click();
    await page.locator('#search-input').fill('maple');
    await page.waitForFunction(() => document.querySelectorAll('#library-list .bookmark-row').length === 1);
    const solo = page.locator('#library-list .bookmark-row').filter({ hasText: 'Solo page' });
    assert.match(await solo.innerText(), /This tag counts only in this bookmark search/);
    await solo.getByRole('button', { name: 'Edit tags', exact: true }).click();
    await solo.locator('[data-tag-editor] input').fill('maple, cedar');
    await solo.getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('After recounting tags, search results now show 1 result'));
    const still = await page.locator('#toast').innerText();
    assert.match(still, /Tags saved/);
    assert.match(still, /1 tag match among them/);
    assert.match(still, /The scope is every bookmark, not the number of tags/);
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 1);
    await page.locator('#search-input').fill('');
    const kept = page.locator('#library-list .bookmark-row').filter({ hasText: 'Kept page' });
    await kept.getByRole('button', { name: 'Edit tags', exact: true }).click();
    await kept.locator('[data-tag-editor] input').fill('maple');
    await page.locator('#search-input').evaluate((node, value) => { node.value = value; }, 'maple');
    await kept.getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('After recounting tags, search results now show 2 results'));
    const saved = await page.locator('#toast').innerText();
    assert.match(saved, /Tags saved/);
    assert.match(saved, /2 tag matches among them/);
    assert.equal(await page.locator('#search-input').inputValue(), 'maple');
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 2);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Kept page' }).innerText(), /This tag counts only in this bookmark search/);
    await page.locator('#search-input').fill('');
    const fresh = page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh page' });
    await fresh.getByRole('button', { name: 'Add tags', exact: true }).click();
    await fresh.locator('[data-tag-editor] input').fill('');
    await page.locator('#search-input').evaluate((node, value) => { node.value = value; }, 'maple');
    await fresh.getByRole('button', { name: 'Save tags' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Tags removed') || (document.querySelector('#toast')?.textContent || '').includes('After recounting tags, search results now show 2 results'));
    const unchanged = await page.locator('#toast').innerText();
    assert.match(unchanged, /2 tag matches among them/);
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 2);
    assert.equal(await page.evaluate(() => window.testData.metadata.fresh.note), 'a handwritten line');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('按标签重数后，搜索结果现在 2 条'));
    const chinese = await page.locator('#toast').innerText();
    assert.match(chinese, /其中标签命中 2 条/);
    assert.match(chinese, /范围是全部书签，不是标签个数/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Kept page' }).locator('.bookmark-why').innerText(), /标签只在这次书签搜索里/);
    await page.locator('#search-input').fill('');
    const keptZh = page.locator('#library-list .bookmark-row').filter({ hasText: 'Kept page' });
    await keptZh.getByRole('button', { name: '改标签' }).click();
    await keptZh.locator('[data-tag-editor] input').fill('');
    await page.locator('#search-input').evaluate((node, value) => { node.value = value; }, 'maple');
    await keptZh.getByRole('button', { name: '保存标签' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('搜索结果现在 1 条'));
    const removed = await page.locator('#toast').innerText();
    assert.match(removed, /标签已去掉/);
    assert.match(removed, /其中标签命中 1 条/);
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 1);
    assert.equal(await page.evaluate(() => window.testData.metadata.kept.tags), undefined);
    assert.equal(await page.evaluate(() => window.testData.metadata.kept.summary), 'kept brief');
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('After recounting tags, search results now show 1 result'));
    assert.match(await page.locator('#toast').innerText(), /1 tag match among them/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});

test('kept broken duplicates stay in the check scope and the confirm recounts their marks', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext();
    const failed = (marked) => ({ status: 'not-found', kind: 'not-found', httpStatus: 404, checkedAt: 1, checked: [{ status: 'not-found', httpStatus: 404, checkedAt: 1 }], consecutiveFailures: 1, reviewFlaggedAt: marked ? 1 : null });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'Bookmarks bar', parentId:'0', children:[
      { id:'shelf', title:'Shelf', parentId:'1', children:[
        { id:'gone', title:'Gone page', url:'https://pair.example/item', parentId:'shelf' },
        { id:'gone-two', title:'Gone page two', url:'https://pair.example/item', parentId:'shelf' },
        { id:'open', title:'Open page', url:'https://pair.example/open', parentId:'shelf' },
      ]},
      { id:'drawer', title:'Drawer', parentId:'1', children:[
        { id:'aside', title:'Aside page', url:'https://pair.example/aside', parentId:'drawer' },
      ]},
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(checks => { window.testData.checks = checks; }, {
      gone: failed(true),
      'gone-two': failed(false),
      open: { status: 'online', kind: 'online', httpStatus: 200, checkedAt: 1, checked: [{ status: 'online', httpStatus: 200, checkedAt: 1 }], consecutiveFailures: 0, reviewFlaggedAt: null },
      aside: failed(true),
    });
    await page.locator('#refresh-button').click();
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('[data-view="duplicates"]').click();
    await page.locator('.duplicate-group').first().waitFor();
    const duplicates = await page.locator('#duplicates-list').innerText();
    assert.match(duplicates, /显示 1 \/ 1 组/);
    assert.match(duplicates, /1 组已有链接结果，其中 1 组含失效，一共 2 条失效/);
    assert.match(duplicates, /其中 1 条标了再查/);
    assert.match(duplicates, /已保存的检查结果 3 条，其中失效 2 条/);
    assert.match(duplicates, /打不开/);
    assert.match(duplicates, /不是打不开的证明/);
    await page.locator('[data-view="health"]').click();
    await page.waitForFunction(() => (document.querySelector('#health-list')?.innerText || '').includes('Shelf'));
    const health = await page.locator('#health-list').innerText();
    assert.match(health, /这些结果属于「Shelf」/);
    assert.match(health, /已保存的检查一共 3 条/);
    assert.match(health, /已标记待复查/);
    assert.match(health, /Gone page/);
    assert.match(health, /Gone page two/);
    assert.equal(health.includes('Aside page'), false);
    await page.locator('#check-links').click();
    const dialog = page.locator('#health-confirm');
    await dialog.waitFor();
    const copy = await dialog.innerText();
    assert.match(copy, /检查「Shelf」的链接/);
    assert.match(copy, /这次会查看 3 条书签/);
    assert.match(copy, /留下的失效重复项还在这个范围里，一共 2 条，其中 1 条标了再查/);
    assert.match(copy, /不按重复组缩小，也不会清掉这些标记/);
    assert.equal(copy.includes('https://pair.example'), false);
    const languageButton = dialog.locator('[data-confirm-language]');
    await languageButton.click();
    await page.waitForFunction(() => (document.querySelector('#health-confirm')?.innerText || '').includes('kept broken duplicates'));
    const english = await dialog.innerText();
    assert.match(english, /Check links in “Shelf”/);
    assert.match(english, /This pass will look at 3 bookmarks/);
    assert.match(english, /2 kept broken duplicates stay in this scope/);
    assert.match(english, /1 of them is marked to look at again/);
    assert.match(english, /does not narrow to duplicate groups/);
    assert.match(english, /does not clear those marks/);
    assert.equal(await dialog.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await languageButton.click();
    await page.waitForFunction(() => (document.querySelector('#health-confirm')?.innerText || '').includes('留下的失效重复项还在这个范围里'));
    await dialog.getByRole('button', { name: '暂时不用' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.equal(await page.evaluate(() => window.testData.checks.gone.reviewFlaggedAt), 1);
    await page.locator('#scope-select').selectOption('drawer');
    await page.locator('#check-links').click();
    await dialog.waitFor();
    const drawer = await dialog.innerText();
    assert.match(drawer, /检查「Drawer」的链接/);
    assert.match(drawer, /这次会查看 1 条书签/);
    assert.match(drawer, /这个范围现在没有重复组/);
    assert.match(drawer, /留下的失效重复项是 0 条，标了再查的是 0 条/);
    await dialog.getByRole('button', { name: '暂时不用' }).click();
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a protected folder suggestion stays listed and accepting it does not move', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext();
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'Bookmarks bar', parentId:'0', children:[
      { id:'shelf', title:'Shelf', parentId:'1', children:[
        { id:'held', title:'Held page', url:'https://pair.example/held', parentId:'shelf' },
        { id:'open', title:'Open page', url:'https://other.example/open', parentId:'shelf' },
        { id:'pair', title:'Pair page', url:'https://other.example/pair', parentId:'shelf' },
      ]},
      { id:'locked', title:'Locked', parentId:'1', children:[
        { id:'kept', title:'Kept page', url:'https://pair.example/kept', parentId:'locked' },
        { id:'kept-two', title:'Kept page two', url:'https://pair.example/kept-two', parentId:'locked' },
      ]},
      { id:'loose', title:'Loose', parentId:'1', children:[
        { id:'spare', title:'Spare page', url:'https://other.example/spare', parentId:'loose' },
        { id:'spare-two', title:'Spare page two', url:'https://other.example/spare-two', parentId:'loose' },
      ]},
      { id:'drawer', title:'Drawer', parentId:'1', children:[
        { id:'aside', title:'Aside page', url:'https://pair.example/aside', parentId:'drawer' },
      ]},
    ]}]}];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.testData.protectionRules = { locked: { protect: true } };
      window.testData.metadata = { held: { suggestedFolderId: 'locked', summary: '', tags: [] } };
    });
    await page.locator('#refresh-button').click();
    await page.locator('[data-view="organize"]').click();
    const held = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Held page' });
    const open = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Open page' });
    await held.waitFor();
    await open.waitFor();
    const heldText = await held.innerText();
    assert.match(heldText, /建议的目录不能移动或删除/);
    assert.match(heldText, /接受不会把这一条移进去/);
    assert.match(heldText, /不改用同网站的猜测/);
    assert.equal(heldText.includes('移过去'), false);
    assert.equal(heldText.includes('Locked'), false);
    const openText = await open.innerText();
    assert.match(openText, /移过去/);
    assert.match(openText, /Loose/);
    await held.locator('input[type="checkbox"]').check();
    await open.locator('input[type="checkbox"]').check();
    await page.locator('#apply-suggestions').click();
    const dialog = page.locator('#action-confirm');
    await dialog.waitFor();
    const copy = await dialog.innerText();
    assert.match(copy, /可以移动 1 条/);
    assert.match(copy, /另外 2 条不能移动或删除/);
    assert.match(copy, /选中的里面有 1 条，建议的目录不能移动或删除，接受不会把它们移进去/);
    assert.match(copy, /Open page/);
    assert.equal(copy.includes('Held page'), false);
    await dialog.locator('[data-confirm-language]').click();
    await page.waitForFunction(() => (document.querySelector('#action-confirm')?.innerText || '').includes('does not move it there'));
    const english = await dialog.innerText();
    assert.match(english, /1 bookmark can move/);
    assert.match(english, /2 bookmarks cannot be moved or removed and stay/);
    assert.match(english, /1 selected suggestion has a folder that cannot be moved or removed, so accepting does not move it there/);
    assert.equal(await dialog.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await dialog.getByRole('button', { name: 'Not now' }).click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('stayed selected too'));
    const canceled = await page.locator('#toast').innerText();
    assert.match(canceled, /Nothing was moved/);
    assert.match(canceled, /2 bookmarks cannot be moved or removed/);
    assert.match(canceled, /1 selected suggestion has a folder that cannot be moved or removed, and it stayed selected too/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'shelf').children.some(item => item.id === 'held')), true);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    const rewritten = await held.innerText();
    assert.match(rewritten, /建议的目录不能移动或删除/);
    assert.match(rewritten, /不改用同网站的猜测/);
    assert.equal(rewritten.includes('移过去'), false);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('0'));
    assert.equal(await page.locator('#organize-list').innerText().then(text => text.includes('Aside page')), false);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});


test('review recounts notes and tags without adding an item, in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 900 } });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 0, dateAdded: 40 },
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 1, dateAdded: 30 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'loose', title: 'Loose page', url: 'https://pair.example/loose', parentId: 'drawer', index: 0, dateAdded: 20 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => { window.testData.language = 'en'; window.testData.newBookmarksSince = 1; });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="inbox"]').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('3 items to review'));
    const before = await page.locator('#inbox-count').innerText();
    assert.match(before, /in “All bookmarks”/);
    assert.match(before, /0 items with a note and 0 items with tags among them/);
    assert.match(before, /not one extra item per note or tag/);
    assert.equal(await page.locator('#inbox-list .bookmark-row').count(), 3);
    await page.locator('[data-view="library"]').evaluate(node => node.click());
    const open = page.locator('#library-list .bookmark-row').filter({ hasText: 'Open page' });
    await open.getByRole('button', { name: 'Add note', exact: true }).evaluate(node => node.click());
    await open.locator('[data-note-editor] textarea').fill('a shelf line');
    await open.getByRole('button', { name: 'Save note' }).evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('Review recounts this scope and is still 3 items'));
    const noted = await page.locator('#toast').innerText();
    assert.match(noted, /Note saved/);
    assert.match(noted, /1 item has a note and 0 items have tags/);
    assert.match(noted, /The scope is “All bookmarks”/);
    assert.match(noted, /does not add or drop an item from review/);
    await page.locator('[data-view="inbox"]').evaluate(node => node.click());
    const count = await page.locator('#inbox-count').innerText();
    assert.match(count, /3 items to review · 3 listed/);
    assert.match(count, /1 item with a note and 0 items with tags among them/);
    assert.match(await page.locator('#inbox-list .bookmark-row').filter({ hasText: 'Open page' }).innerText(), /Note: a shelf line/);
    await page.locator('[data-view="library"]').evaluate(node => node.click());
    await open.getByRole('button', { name: 'Add tags', exact: true }).evaluate(node => node.click());
    await open.locator('[data-tag-editor] input').fill('cedar, maple');
    await open.getByRole('button', { name: 'Save tags' }).evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('1 item has a note and 1 item has tags'));
    assert.match(await page.locator('#toast').innerText(), /Tags saved/);
    assert.match(await page.locator('#toast').innerText(), /still 3 items/);
    await page.locator('[data-view="inbox"]').evaluate(node => node.click());
    assert.match(await page.locator('#inbox-count').innerText(), /1 item with a note and 1 item with tags among them, 1 item with both/);
    assert.equal(await page.locator('#inbox-list .bookmark-row').count(), 3);
    await page.locator('[data-view="library"]').evaluate(node => node.click());
    const held = page.locator('#library-list .bookmark-row').filter({ hasText: 'Held page' });
    await held.getByRole('button', { name: 'Add tags', exact: true }).evaluate(node => node.click());
    await held.locator('[data-tag-editor] input').fill('cedar');
    await held.getByRole('button', { name: 'Save tags' }).evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('1 item has a note and 2 items have tags'));
    await page.locator('[data-view="inbox"]').evaluate(node => node.click());
    assert.match(await page.locator('#inbox-count').innerText(), /1 item with a note and 2 items with tags among them, 1 item with both/);
    assert.equal(await page.locator('#inbox-list .bookmark-row').count(), 3);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('1 item to review'));
    const drawer = await page.locator('#inbox-count').innerText();
    assert.match(drawer, /in “Bookmarks bar \/ Drawer”/);
    assert.match(drawer, /0 items with a note and 0 items with tags/);
    assert.equal(await page.locator('#inbox-list .bookmark-row').count(), 1);
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('2 items with tags'));
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('待处理按现在的范围重数，仍是 3 条'));
    const chineseToast = await page.locator('#toast').innerText();
    assert.match(chineseToast, /标签已保存/);
    assert.match(chineseToast, /其中有笔记 1 条，有标签 2 条/);
    assert.match(chineseToast, /范围是「全部书签」/);
    const chinese = await page.locator('#inbox-count').innerText();
    assert.match(chinese, /「全部书签」里 3 条待处理 · 已列出 3/);
    assert.match(chinese, /其中有笔记 1 条，有标签 2 条/);
    assert.match(chinese, /笔记和标签都有的 1 条/);
    assert.match(chinese, /不按笔记或标签个数另算一条/);
    assert.match(await page.locator('#inbox-list .bookmark-row').filter({ hasText: 'Open page' }).innerText(), /笔记: a shelf line/);
    await page.locator('[data-view="library"]').evaluate(node => node.click());
    const openZh = page.locator('#library-list .bookmark-row').filter({ hasText: 'Open page' });
    await openZh.getByRole('button', { name: '编辑笔记' }).evaluate(node => node.click());
    await openZh.locator('[data-note-editor] textarea').fill('');
    await openZh.getByRole('button', { name: '保存笔记' }).evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('其中有笔记 0 条，有标签 2 条'));
    const cleared = await page.locator('#toast').innerText();
    assert.match(cleared, /笔记已去掉/);
    assert.match(cleared, /待处理按现在的范围重数，仍是 3 条/);
    assert.match(cleared, /范围是「全部书签」/);
    await page.locator('[data-view="inbox"]').evaluate(node => node.click());
    assert.match(await page.locator('#inbox-count').innerText(), /其中有笔记 0 条，有标签 2 条/);
    assert.doesNotMatch(await page.locator('#inbox-count').innerText(), /笔记和标签都有的/);
    assert.equal(await page.evaluate(() => window.testData.metadata.open.note), undefined);
    assert.deepEqual(await page.evaluate(() => window.testData.metadata.open.tags), ['cedar', 'maple']);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('0 items have a note and 2 items have tags'));
    assert.match(await page.locator('#inbox-count').innerText(), /0 items with a note and 2 items with tags/);
    assert.match(await page.locator('#inbox-count').innerText(), /3 items to review/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a batch move recounts duplicate groups in the current scope, then undo puts them back', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  const requests = [];
  server.on('request', req => requests.push(req.url));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'pair-a', title: 'Pair page', url: 'https://pair.example/same', parentId: 'shelf', index: 0 },
        { id: 'pair-b', title: 'Pair page', url: 'https://pair.example/same', parentId: 'shelf', index: 1 },
        { id: 'solo', title: 'Solo page', url: 'https://pair.example/solo', parentId: 'shelf', index: 2 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'home-a', title: 'Home one', url: 'https://pair.example/same', parentId: 'drawer', index: 0 },
        { id: 'home-b', title: 'Home two', url: 'https://pair.example/drawer-b', parentId: 'drawer', index: 1 },
        { id: 'home-c', title: 'Home three', url: 'https://pair.example/drawer-c', parentId: 'drawer', index: 2 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('[data-view="duplicates"]').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#duplicates-list')?.innerText || '').includes('显示 1 / 1 组'));
    assert.match(await page.locator('#duplicates-list').innerText(), /这个范围的重复组 1 组/);
    await page.locator('[data-view="organize"]').evaluate(node => node.click());
    const row = page.locator('#organize-list .bookmark-row').filter({ hasText: 'Pair page' }).first();
    await row.waitFor();
    await row.locator('input[type="checkbox"]').evaluate(node => node.click());
    await page.locator('#apply-suggestions').evaluate(node => node.click());
    await page.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('从 1 组变成 0 组'));
    const moved = await page.locator('#organize-result').innerText();
    assert.match(moved, /已移动 1 条/);
    assert.match(moved, /这一批移动了 1 条/);
    assert.match(moved, /1 条离开了这里的一组/);
    assert.match(moved, /0 条新进了这里的一组/);
    assert.match(moved, /移动不会删书签/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'drawer').children.some(item => item.id === 'pair-a')), true);
    await page.locator('[data-view="duplicates"]').evaluate(node => node.click());
    const afterMove = await page.locator('#duplicates-list').innerText();
    assert.match(afterMove, /这个范围现在没有重复组/);
    assert.match(afterMove, /从 1 组变成 0 组/);
    assert.match(afterMove, /1 条离开了这里的一组/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('.batch-duplicate-cross')?.innerText || '').includes('从 0 组变成 1 组'));
    const drawer = await page.locator('#duplicates-list').innerText();
    assert.match(drawer, /显示 1 /);
    assert.match(drawer, /1 条新进了这里的一组/);
    assert.match(drawer, /0 条离开了这里的一组/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('.batch-duplicate-cross')?.innerText || '').includes('went from 0 groups to 1 group'));
    const englishDrawer = await page.locator('#duplicates-list').innerText();
    assert.match(englishDrawer, /This batch moved 1 bookmark/);
    assert.match(englishDrawer, /1 bookmark joined a group here/);
    assert.match(englishDrawer, /0 bookmarks left a group here/);
    assert.match(englishDrawer, /Moving does not remove a bookmark/);
    await page.locator('#scope-select').selectOption('shelf');
    await page.waitForFunction(() => (document.querySelector('.batch-duplicate-cross')?.innerText || '').includes('went from 1 group to 0 groups'));
    await page.locator('[data-view="organize"]').evaluate(node => node.click());
    const englishResult = await page.locator('#organize-result').innerText();
    assert.match(englishResult, /went from 1 group to 0 groups/);
    assert.match(englishResult, /1 bookmark left a group here/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && document.documentElement.dataset.languageSave !== '1');
    await page.getByRole('button', { name: '撤销这一批' }).click();
    await page.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#organize-result')?.innerText || '').includes('从 0 组变成 1 组'));
    const undone = await page.locator('#organize-result').innerText();
    assert.match(undone, /放回了 1 条/);
    assert.match(undone, /这一批移动了 1 条/);
    assert.match(undone, /1 条新进了这里的一组/);
    assert.match(undone, /0 条离开了这里的一组/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'shelf').children.filter(item => item.id === 'pair-a' || item.id === 'pair-b').length), 2);
    await page.locator('[data-view="duplicates"]').evaluate(node => node.click());
    const restored = await page.locator('#duplicates-list').innerText();
    assert.match(restored, /这个范围的重复组 1 组/);
    assert.match(restored, /从 0 组变成 1 组/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('.batch-duplicate-cross')?.innerText || '').includes('went from 0 groups to 1 group'));
    assert.match(await page.locator('#duplicates-list').innerText(), /Undo puts them back and counts this scope again/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith('/') || url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a refused provider permission names the analysis scope, then a folder change rewrites it', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  const requests = [];
  server.on('request', req => requests.push(req.url));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 0, dateAdded: 30 },
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 1, dateAdded: 20 },
        { id: 'noted', title: 'Noted page', url: 'https://pair.example/noted', parentId: 'shelf', index: 2, dateAdded: 10 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'quiet', title: 'Quiet page', url: 'https://pair.example/quiet', parentId: 'drawer', index: 0, dateAdded: 5 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.protectionRules = { held: { noCloud: true } };
      window.testData.metadata = { noted: { summary: 'Already written', summaryEdited: true } };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('[data-view="settings"]').evaluate(node => node.click());
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://model.example/v1');
    await page.locator('#ai-model').fill('local-model');
    await page.locator('#ai-key').fill('test-key');
    await page.evaluate(() => { window.permissionDecision = false; window.permissionRequests = []; });
    await page.locator('#start-analysis').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('这次分析不开始'));
    const denied = await page.locator('#analysis-progress').innerText();
    assert.match(denied, /当前范围「Shelf」有 3 条/);
    assert.match(denied, /其中可分析 1 条/);
    assert.match(denied, /这次会发送 1 条/);
    assert.match(denied, /不发送 1 条/);
    assert.match(denied, /没有发送标题、网址或目录/);
    assert.match(denied, /这次本来就不抓网页正文/);
    assert.match(denied, /书签没有移动或删除/);
    assert.match(denied, /再点同一个分析按钮才会重新申请/);
    assert.match(await page.locator('#toast').innerText(), /当前范围「Shelf」有 3 条/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.equal(await page.evaluate(() => window.testData.analysisJob || null), null);
    await page.locator('#analysis-page-content').evaluate(node => { node.checked = true; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#start-analysis').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('这次也不抓、不发送'));
    assert.match(await page.locator('#analysis-progress').innerText(), /当前范围「Shelf」有 3 条/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('「Drawer」有 1 条'));
    const drawer = await page.locator('#analysis-progress').innerText();
    assert.match(drawer, /其中可分析 1 条/);
    assert.match(drawer, /这次会发送 1 条/);
    assert.match(drawer, /不发送 0 条/);
    assert.match(drawer, /勾了抓取网页正文，这次也不抓、不发送/);
    assert.match(await page.locator('#toast').innerText(), /「Drawer」有 1 条/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('this analysis does not start'));
    const english = await page.locator('#analysis-progress').innerText();
    assert.match(english, /“Drawer” has 1 bookmark/);
    assert.match(english, /1 bookmark can be analyzed/);
    assert.match(english, /this run would send 1 bookmark/);
    assert.match(english, /0 bookmarks stay unsent/);
    assert.match(english, /No title, address or folder was sent/);
    assert.match(english, /Page text was checked, but it is not fetched or sent/);
    assert.match(english, /No bookmark was moved or deleted/);
    assert.match(english, /same analysis button/);
    assert.match(await page.locator('#toast').innerText(), /“Drawer” has 1 bookmark/);
    await page.locator('#scope-select').selectOption('shelf');
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('“Shelf” has 3 bookmarks'));
    await page.locator('#run-ai').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('Page text was not going to be sent'));
    const single = await page.locator('#analysis-progress').innerText();
    assert.match(single, /“Shelf” has 3 bookmarks/);
    assert.match(single, /2 bookmarks can be analyzed/);
    assert.match(single, /this run would send 2 bookmarks/);
    assert.match(single, /1 bookmark stays unsent/);
    assert.match(await page.locator('#ai-status').innerText(), /Page text was not going to be sent/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('这次本来就不发送网页正文'));
    const back = await page.locator('#analysis-progress').innerText();
    assert.match(back, /当前范围「Shelf」有 3 条/);
    assert.match(back, /其中可分析 2 条/);
    assert.match(back, /这次会发送 2 条/);
    assert.match(back, /不发送 1 条/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith('/') || url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});


test('search results mark a broken link, and removing one recounts the marks in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'gone', title: 'Gone page', url: 'https://pair.example/gone', parentId: 'shelf', index: 0, dateAdded: 40 },
        { id: 'again', title: 'Again page', url: 'https://pair.example/again', parentId: 'shelf', index: 1, dateAdded: 30 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 2, dateAdded: 20 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'aside', title: 'Aside page', url: 'https://pair.example/aside', parentId: 'drawer', index: 0, dateAdded: 10 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.language = 'en';
      window.testData.checks = {
        gone: { status: 'not-found', reason: 'status', checkedAt: 4, reviewFlaggedAt: 8 },
        again: { status: 'unreachable', reason: 'timeout', checkedAt: 4 },
        open: { status: 'online', reason: 'ok', checkedAt: 4 },
        aside: { status: 'gone', reason: 'status', checkedAt: 4, reviewFlaggedAt: 9 },
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#search-input').fill('pair.example');
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('3 results did not open'));
    const count = await page.locator('#library-count').innerText();
    assert.match(count, /Showing 4 of 4/);
    assert.match(count, /2 marked to look at again/);
    assert.match(count, /The broken filter recounts the current folder, not this search/);
    assert.match(count, /This folder now has 3 broken marks, 2 marked to look at again/);
    const gone = page.locator('#library-list .bookmark-row').filter({ hasText: 'Gone page' });
    const again = page.locator('#library-list .bookmark-row').filter({ hasText: 'Again page' });
    const open = page.locator('#library-list .bookmark-row').filter({ hasText: 'Open page' });
    assert.match(await gone.innerText(), /Link result: did not open, marked to look at again/);
    assert.match(await again.innerText(), /Link result: did not open, not marked to look at again/);
    assert.doesNotMatch(await open.innerText(), /did not open/);
    assert.match(await gone.innerText(), /The search text stays/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    await again.getByRole('button', { name: 'Remove bookmark' }).click();
    const confirm = await page.locator('#action-confirm').innerText();
    assert.match(confirm, /The search and the filters stay/);
    assert.match(confirm, /this row leaves the results/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('Search results now show 3 results'));
    const progress = await page.locator('#check-progress').innerText();
    assert.match(progress, /including 2 broken marks/);
    assert.match(progress, /its broken mark is not counted/);
    assert.match(progress, /with 2 broken marks, 2 marked to look at again, with 0 duplicate groups/);
    assert.match(progress, /The broken filter recounts the current folder: 2 broken marks, 2 marked to look at again/);
    assert.match(progress, /The search text stays/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    assert.match(await page.locator('#library-count').innerText(), /2 results did not open, 2 marked to look at again/);
    assert.equal(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Again page' }).count(), 0);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('搜索结果现在 3 条'));
    const chinese = await page.locator('#check-progress').innerText();
    assert.match(chinese, /其中失效 2 条/);
    assert.match(chinese, /失效标记也不再算它/);
    assert.match(chinese, /其中失效 2 条，标了再查 2 条/);
    assert.match(chinese, /失效筛选按当前范围重数，现在 2 条失效，其中 2 条标了再查/);
    assert.match(chinese, /搜索词还在/);
    const recount = await page.locator('#library-count').innerText();
    assert.match(recount, /其中打不开 2 条，标了再查 2 条/);
    assert.match(recount, /失效筛选按当前范围重数，不是这个搜索条数/);
    assert.match(recount, /当前范围现在 2 条失效，其中 2 条标了再查/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Gone page' }).innerText(), /链接结果：打不开，已标再查/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Aside page' }).innerText(), /链接结果：打不开，已标再查/);
    assert.doesNotMatch(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Open page' }).innerText(), /打不开/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('an import names each saved rule it lands in, then a folder change recounts both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: 5 },
      ] },
      { id: 'hold', title: 'Hold', parentId: '1', children: [] },
      { id: 'quiet', title: 'Quiet', parentId: '1', children: [] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.language = 'en';
      window.testData.protectionRules = {
        shelf: { protect: true },
        hold: { noCloud: true },
        quiet: { noCheck: true, noSearch: true },
      };
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      const bar = window.testTree[0].children[0];
      const shelf = bar.children.find(item => item.id === 'shelf');
      const hold = bar.children.find(item => item.id === 'hold');
      const quiet = bar.children.find(item => item.id === 'quiet');
      const drawer = bar.children.find(item => item.id === 'drawer');
      shelf.children.push({ id: 'fresh-kept', title: 'Fresh kept', url: 'https://pair.example/fresh-kept', parentId: 'shelf', index: 1, dateAdded: Date.now() });
      hold.children.push({ id: 'fresh-held', title: 'Fresh held', url: 'https://pair.example/fresh-held', parentId: 'hold', index: 0, dateAdded: Date.now() });
      quiet.children.push({ id: 'fresh-quiet', title: 'Fresh quiet', url: 'https://pair.example/fresh-quiet', parentId: 'quiet', index: 0, dateAdded: Date.now() });
      drawer.children.push({ id: 'fresh-open', title: 'Fresh open', url: 'https://pair.example/fresh-open', parentId: 'drawer', index: 0, dateAdded: Date.now() });
      bar.children.push({ id: 'shelf-2', title: 'Shelf', parentId: '1', index: 4, children: [] });
      window.emitBookmark('imported');
    });
    await page.locator('#import-notice').waitFor();
    const notice = await page.locator('#import-notice').innerText();
    assert.match(notice, /4 added/);
    assert.match(notice, /3 added bookmarks land in a folder that already has a rule/);
    assert.match(notice, /1 added bookmark cannot be moved or removed/);
    assert.match(notice, /1 added bookmark is not sent to AI/);
    assert.match(notice, /1 added bookmark is not opened for a check/);
    assert.match(notice, /1 added bookmark stays off search pages and the address bar/);
    assert.match(notice, /A new folder has no rule of its own/);
    assert.match(notice, /Folder rules are still 3 folder rules/);
    await page.locator('#search-input').fill('');
    await page.waitForFunction(() => !(document.querySelector('#search-input')?.value || '').trim());
    await page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh quiet' }).waitFor();
    const kept = page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh kept' });
    const held = page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh held' });
    const quiet = page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh quiet' });
    const open = page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh open' });
    assert.match(await kept.innerText(), /This imported row follows a saved rule: cannot be moved or removed/);
    assert.match(await held.innerText(), /This imported row follows a saved rule: not sent to AI/);
    assert.match(await quiet.innerText(), /This imported row follows a saved rule: this site is not contacted, hidden on search pages and the address bar/);
    assert.match(await open.innerText(), /This imported row does not follow a saved rule/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('none of the added bookmarks land'));
    const drawerNotice = await page.locator('#import-notice').innerText();
    assert.match(drawerNotice, /In this scope, none of the added bookmarks land in a folder that already has a rule/);
    assert.match(drawerNotice, /3 added bookmarks in another folder follow a rule too/);
    assert.match(drawerNotice, /1 added bookmark cannot be moved or removed/);
    assert.match(drawerNotice, /1 added bookmark is not sent to AI/);
    assert.match(drawerNotice, /1 added bookmark is not opened for a check/);
    assert.match(drawerNotice, /1 added bookmark stays off search pages and the address bar/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh open' }).innerText(), /This imported row does not follow a saved rule/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('这个范围里没有新增书签落在已有规则的目录里'));
    const chinese = await page.locator('#import-notice').innerText();
    assert.match(chinese, /另外 3 条在别的目录里跟着已有规则/);
    assert.match(chinese, /1 条不能移动或删除/);
    assert.match(chinese, /1 条不发送给 AI/);
    assert.match(chinese, /1 条不访问这个网站/);
    assert.match(chinese, /1 条搜索页和地址栏不列出/);
    assert.match(chinese, /新目录自己没有规则/);
    assert.match(chinese, /目录规则还是 3 条/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh open' }).innerText(), /这次导入的这一条没有命中已有规则/);
    await page.locator('#scope-select').selectOption('all');
    await page.locator('#search-input').fill('');
    await page.waitForFunction(() => (document.querySelector('#import-notice')?.textContent || '').includes('这个范围里 3 条落在已有规则的目录里'));
    const whole = await page.locator('#import-notice').innerText();
    assert.match(whole, /这个范围里 3 条落在已有规则的目录里，跟着那个目录受保护：1 条不能移动或删除，1 条不发送给 AI，1 条不访问这个网站，1 条搜索页和地址栏不列出/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh kept' }).innerText(), /这次导入命中已有规则：不能移动或删除/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh held' }).innerText(), /这次导入命中已有规则：不发送给 AI/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh quiet' }).innerText(), /这次导入命中已有规则：不访问这个网站，搜索页和地址栏不列出/);
    assert.match(await page.locator('#library-list .bookmark-row').filter({ hasText: 'Fresh open' }).innerText(), /这次导入的这一条没有命中已有规则/);
    const rules = await page.evaluate(() => window.testData.protectionRules);
    assert.equal(rules.shelf.protect, true);
    assert.equal(rules.hold.noCloud, true);
    assert.equal(rules.quiet.noCheck, true);
    assert.equal(rules.quiet.noSearch, true);
    assert.equal(rules['shelf-2'], undefined);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('undoing accepted suggestions recounts the folder suggestions in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: '书签栏', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0 },
        { id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'shelf', index: 1 },
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 2 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'home-kept', title: 'Home kept', url: 'https://pair.example/kept', parentId: 'drawer', index: 0 },
        { id: 'home-fresh', title: 'Home fresh', url: 'https://pair.example/fresh', parentId: 'drawer', index: 1 },
        { id: 'home-held', title: 'Home held', url: 'https://pair.example/held', parentId: 'drawer', index: 2 },
        { id: 'pad-a', title: 'Pad one', url: 'https://pair.example/pad-a', parentId: 'drawer', index: 3 },
        { id: 'pad-b', title: 'Pad two', url: 'https://pair.example/pad-b', parentId: 'drawer', index: 4 },
      ] },
      { id: 'locked', title: 'Locked', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.evaluate(() => {
      window.permissionDecision = true;
      window.testData.protectionRules = { locked: { protect: true, noCloud: false, noCheck: false, noSearch: false } };
      window.testData.metadata = { held: { suggestedFolderId: 'locked', summary: 'Synthetic result', tags: ['sample'] } };
    });
    await page.locator('#grant-bookmarks').click();
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('3 条建议'));
    const before = await page.locator('#organize-list').innerText();
    assert.match(before, /Kept page/);
    assert.match(before, /Fresh page/);
    assert.match(before, /不能移动或删除/);
    await page.locator('#select-shown-suggestions').click();
    await page.locator('#apply-suggestions').click();
    const ask = await page.locator('#action-confirm').innerText();
    assert.match(ask, /移动这 2 条/);
    assert.match(ask, /建议的目录不能移动或删除/);
    assert.equal(ask.includes('Locked'), false);
    await page.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#organize-result .batch-suggestion-recount')?.innerText || '').includes('目录建议现在 1 条'));
    const moved = await page.locator('#organize-result').innerText();
    assert.match(moved, /已移动 2 条/);
    assert.match(moved, /跳过 1 条/);
    assert.match(moved, /这个范围少了 2 条建议/);
    assert.match(moved, /其中 1 条建议的目录不能移动或删除/);
    assert.match(await page.locator('#organize-count').innerText(), /1 条建议/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'drawer').children.filter(item => item.id === 'kept' || item.id === 'fresh').length), 2);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'shelf').children.some(item => item.id === 'held')), true);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#organize-result .batch-suggestion-recount')?.innerText || '').includes('1 folder suggestion now'));
    const englishMoved = await page.locator('#organize-result .batch-suggestion-recount').innerText();
    assert.match(englishMoved, /Recounted for this scope/);
    assert.match(englishMoved, /2 fewer suggestions/);
    assert.match(englishMoved, /1 suggestion has a folder that cannot be moved or removed/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && document.documentElement.dataset.languageSave !== '1');
    await page.locator('#organize-result').getByRole('button', { name: '撤销这一批' }).click();
    const undoAsk = await page.locator('#action-confirm').innerText();
    assert.match(undoAsk, /撤销这一批 2 条/);
    await page.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('#organize-result .batch-suggestion-recount')?.innerText || '').includes('放回去的 2 条又回到建议里'));
    const undone = await page.locator('#organize-result').innerText();
    assert.match(undone, /放回了 2 条/);
    assert.match(undone, /目录建议现在 3 条/);
    assert.match(undone, /这次撤销没有再移动/);
    assert.match(await page.locator('#organize-count').innerText(), /3 条建议/);
    assert.equal(await page.evaluate(() => window.testTree[0].children[0].children.find(item => item.id === 'shelf').children.filter(item => ['kept', 'fresh', 'held'].includes(item.id)).length), 3);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#organize-result .batch-suggestion-recount')?.innerText || '').includes('suggested again'));
    const englishUndo = await page.locator('#organize-result .batch-suggestion-recount').innerText();
    assert.match(englishUndo, /3 folder suggestions now/);
    assert.match(englishUndo, /2 bookmarks put back are suggested again/);
    assert.match(englishUndo, /This undo did not move anything else/);
    assert.match(await page.locator('#toast').innerText(), /suggested again/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#organize-count')?.textContent || '').includes('0 suggestions'));
    const drawer = await page.locator('#organize-result .batch-suggestion-recount').innerText();
    assert.match(drawer, /0 folder suggestions now/);
    assert.match(drawer, /0 bookmarks put back are suggested again/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('onboarding permission denial keeps a continue path for the current page', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: 10 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(() => { window.permissionDecision = false; });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.testData = Object.assign(window.testData || {}, { protectionRules: { shelf: { protect: true } } });
    });
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#grant-bookmarks').waitFor();
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    await page.locator('#grant-bookmarks').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('You can continue on this page'));
    const library = await page.locator('#toast').innerText();
    assert.match(library, /leave search empty/);
    assert.match(library, /same button on the welcome card/);
    assert.match(await page.locator('#library-count').innerText(), /You can continue on this page/);
    assert.match(await page.locator('#library-list').innerText(), /cannot read titles/);
    assert.equal(await page.locator('#onboarding').isVisible(), true);
    await page.locator('[data-view="organize"]').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('folder suggestions stay unlisted'));
    assert.match(await page.locator('#organize-count').innerText(), /Nothing was moved/);
    await page.locator('[data-view="settings"]').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('extension data can still be exported'));
    const settings = await page.locator('#toast').innerText();
    assert.match(settings, /1 folder rule/);
    assert.match(settings, /This card still counts them/);
    assert.match(await page.locator('#permission-status').innerText(), /1 folder rule/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('这一页可以继续'));
    const chinese = await page.locator('#toast').innerText();
    assert.match(chinese, /插件数据仍可以导出/);
    assert.match(chinese, /已保存的目录规则 1 条/);
    assert.match(chinese, /同一个按钮/);
    assert.match(await page.locator('#permission-status').innerText(), /1 条/);
    await page.locator('[data-view="library"]').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('搜索先留空'));
    assert.match(await page.locator('#library-count').innerText(), /列不出标题、网址或目录/);
    await page.locator('#language-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('leave search empty'));
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('removing a duplicate says where its tags go and recounts the ones left', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  const requests = [];
  server.on('request', req => requests.push(req.url));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'keep', title: 'Kept page', url: 'https://pair.example/same', parentId: 'shelf', index: 0 },
        { id: 'drop', title: 'Twin page', url: 'https://pair.example/same#later', parentId: 'shelf', index: 1 },
        { id: 'solo', title: 'Solo page', url: 'https://pair.example/solo', parentId: 'shelf', index: 2 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'side', title: 'Side page', url: 'https://pair.example/side', parentId: 'drawer', index: 0 },
      ] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.chrome.storage.local.set({
        metadata: {
          keep: { note: 'pond note', tags: ['maple'] },
          drop: { tags: ['cedar'] },
          solo: { tags: ['birch'] },
          side: { note: 'side note', tags: ['oak'] },
        },
      });
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('[data-view="duplicates"]').evaluate(node => node.click());
    await page.locator('.duplicate-group').first().waitFor();
    const group = page.locator('.duplicate-group').filter({ hasText: 'Twin page' });
    await group.getByRole('radio', { name: '留下' }).nth(0).check();
    await group.getByRole('button', { name: '删掉其余 1 条' }).click();
    await page.locator('#action-confirm').getByRole('button', { name: '继续' }).click();
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('还剩有标签 2 条'));
    const status = await page.locator('[data-duplicate-status]').innerText();
    assert.match(status, /已删除 1 条/);
    assert.match(status, /重复组重算后是 0 组/);
    assert.match(status, /还剩有标签 2 条，有笔记 1 条/);
    assert.match(status, /删掉的标签不另算一条，也不会抄到留下的那条上/);
    assert.match(status, /留下的那条，笔记和标签还在这条上/);
    assert.match(status, /删掉的 1 条，标签还跟着那一条/);
    assert.deepEqual(await page.evaluate(() => window.testData.metadata.keep.tags), ['maple']);
    assert.equal(await page.evaluate(() => window.testData.metadata.drop || null), null);
    await page.locator('#scope-select').selectOption('all');
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('还剩有标签 3 条'));
    assert.match(await page.locator('[data-duplicate-status]').innerText(), /有笔记 2 条/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('still have tags'));
    const english = await page.locator('[data-duplicate-status]').innerText();
    assert.match(english, /Removed 1/);
    assert.match(english, /3 bookmarks still have tags/);
    assert.match(english, /2 bookmarks still have a note/);
    assert.match(english, /A removed tag is not counted again/);
    assert.match(english, /not copied onto the one you kept/);
    assert.match(english, /The note and tags on the one you kept stay with it/);
    assert.match(english, /The tags on the removed 1 stay with that bookmark/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('1 bookmark still has tags'));
    const drawer = await page.locator('[data-duplicate-status]').innerText();
    assert.match(drawer, /1 bookmark still has a note/);
    assert.match(drawer, /Duplicate groups were counted again: 0/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('[data-view="activity"]').evaluate(node => node.click());
    await page.locator('.bookmark-row.just-confirmed, #activity-list .bookmark-row').getByRole('button', { name: '恢复' }).click();
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('还剩有标签 3 条'));
    const undone = await page.locator('[data-duplicate-status]').innerText();
    assert.match(undone, /已撤销这次删除/);
    assert.match(undone, /标签回到了这一条上/);
    assert.match(undone, /有笔记 1 条/);
    assert.match(undone, /删掉的标签不另算一条/);
    const back = await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children.find(item => item.id === 'shelf');
      const twin = shelf.children.find(item => item.title === 'Twin page');
      return twin ? window.testData.metadata[twin.id]?.tags || null : null;
    });
    assert.deepEqual(back, ['cedar']);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('[data-duplicate-status]')?.textContent || '').includes('3 bookmarks still have tags'));
    const englishUndo = await page.locator('[data-duplicate-status]').innerText();
    assert.match(englishUndo, /Undid this removal/);
    assert.match(englishUndo, /The tags are back on this one/);
    assert.match(englishUndo, /1 bookmark still has a note/);
    assert.match(englishUndo, /not copied onto the one you kept/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith('/') || url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a paused analysis keeps its batches when an import adds bookmarks, and both languages recount the scope', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 120000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const added = Date.now();
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 0, dateAdded: added - 8000 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 1, dateAdded: added - 7000 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'side', title: 'Side page', url: 'https://pair.example/side', parentId: 'drawer', index: 0, dateAdded: added - 6000 },
      ] },
    ] }] }];
    const job = {
      version: 1,
      jobId: '33333333-3333-4333-8333-333333333333',
      scopeId: 'shelf',
      modelId: JSON.stringify(['https://ai.example/v1', 'pause-model']),
      includePageContent: false,
      bookmarks: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', path: 'Shelf', parentId: 'shelf' },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', path: 'Shelf', parentId: 'shelf' },
      ],
      definitionHash: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      pending: [],
      processing: [],
      complete: [],
      failed: [{ batchIndex: 0, code: 'cancelled' }],
      current: null,
    };
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(saved => { window.testData.analysisJob = saved; window.testData.language = 'en'; window.testData.newBookmarksSince = Date.now() - 1000; }, job);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    const dialogs = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.dismiss(); });
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.waitForFunction(() => document.querySelector('#onboarding')?.hidden === true);
    await page.locator('[data-view="settings"]').evaluate(node => node.click());
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#scope-select').selectOption('shelf');
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('Paused'));
    const before = await page.locator('#analysis-progress').innerText();
    assert.match(before, /Not started 0/);
    assert.match(before, /Not finished 1/);
    assert.doesNotMatch(before, /not in the paused run/);
    await page.evaluate(() => {
      const shelf = window.testTree[0].children[0].children.find(item => item.id === 'shelf');
      const drawer = window.testTree[0].children[0].children.find(item => item.id === 'drawer');
      shelf.children.push({ id: 'fresh', title: 'Fresh page', url: 'https://pair.example/fresh', parentId: 'shelf', index: 2, dateAdded: Date.now() });
      drawer.children.push({ id: 'loose', title: 'Loose page', url: 'https://pair.example/loose', parentId: 'drawer', index: 1, dateAdded: Date.now() });
      window.emitBookmark('imported');
    });
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('not in the paused run'));
    const paused = await page.locator('#analysis-progress').innerText();
    assert.match(paused, /This import added 2 bookmarks/);
    assert.match(paused, /2 bookmarks are not in the paused run/);
    assert.match(paused, /This scope, “Bookmarks bar \/ Shelf”, includes 1 bookmark not in that run/);
    assert.match(paused, /1 bookmark is in another folder and not in that run/);
    assert.match(paused, /The paused run is still the 2 bookmarks from “Bookmarks bar \/ Shelf”/);
    assert.match(paused, /Not started 0 batches/);
    assert.match(paused, /Not finished 1 batch/);
    assert.match(paused, /Resume does not send these additions/);
    assert.doesNotMatch(paused, /Fresh page|Loose page|https:\/\/pair\.example/);
    const stored = await page.evaluate(() => ({
      pending: window.testData.analysisJob.pending,
      failed: window.testData.analysisJob.failed,
      bookmarks: window.testData.analysisJob.bookmarks.map(item => item.id),
    }));
    assert.deepEqual(stored.pending, []);
    assert.deepEqual(stored.bookmarks, ['held', 'open']);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#analysis-progress')?.textContent || '').includes('Bookmarks bar / Drawer'));
    const drawer = await page.locator('#analysis-progress').innerText();
    assert.match(drawer, /1 bookmark is in another folder and not in that run/);
    assert.match(drawer, /still the 2 bookmarks from “Bookmarks bar \/ Shelf”/);
    await page.locator('[data-view="inbox"]').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Analysis is paused'));
    const inbox = await page.locator('#inbox-count').innerText();
    assert.match(inbox, /not how many batches are not started/);
    assert.match(inbox, /2 bookmarks are not in the paused run/);
    assert.match(inbox, /This scope, “Bookmarks bar \/ Drawer”, includes 1 bookmark not in that run/);
    assert.match(inbox, /This import added 2 bookmarks/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('不在已暂停的那一次里'));
    const chinese = await page.locator('#inbox-count').innerText();
    assert.match(chinese, /这次导入新增 2 条/);
    assert.match(chinese, /其中 2 条不在已暂停的那一次里/);
    assert.match(chinese, /当前范围「Bookmarks bar \/ Drawer」里有 1 条不在那一次里/);
    assert.match(chinese, /另外 1 条在别的目录/);
    assert.match(chinese, /已暂停的这一次仍是「Bookmarks bar \/ Shelf」里的 2 条/);
    assert.match(chinese, /还没分析 0 批/);
    assert.match(chinese, /没完成 1 批/);
    assert.match(chinese, /继续任务不发送这些新增/);
    assert.doesNotMatch(chinese, /Fresh page|Loose page|pair\.example/);
        await page.locator('[data-view="settings"]').evaluate(node => node.click());
    await page.locator('#advanced-settings').evaluate(node => { node.open = true; });
    await page.locator('#ai-endpoint').fill('https://ai.example/v1');
    await page.locator('#ai-model').fill('pause-model');
    await page.locator('#ai-key').fill('fake-key');
    dialogs.length = 0;
    await page.locator('#resume-analysis').evaluate(node => node.click());
    const opened = await page.locator('#action-confirm').waitFor({ state: 'visible', timeout: 4000 }).then(() => true).catch(() => false);
    const resume = opened ? await page.locator('#action-confirm').innerText() : (dialogs.at(-1) || '');
    if (!/不在已暂停的那一次里/.test(resume)) throw new Error('RESUME:' + resume);
    assert.match(resume, /还没分析 0 批/);
    assert.match(resume, /继续任务不发送这些新增/);
    assert.doesNotMatch(resume, /Fresh page|Loose page|pair\.example/);
    await page.clickConfirm(false);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});




test('export stays on the folder while search and added-since-access only change the list', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 0, dateAdded: 1700000000003 },
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 1, dateAdded: 1700000000002 },
        { id: 'old', title: 'Old page', url: 'https://pair.example/old', parentId: 'shelf', index: 2, dateAdded: 1700000000000 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'loose', title: 'Loose page', url: 'https://pair.example/loose', parentId: 'drawer', index: 0, dateAdded: 1700000000001 },
      ] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => { window.testData.newBookmarksSince = 1700000000001; window.testData.language = 'en'; });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#grant-bookmarks').evaluate(node => node.click());
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('#search-input').fill('page');
    await page.locator('#new-only').evaluate(node => { node.checked = true; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('[data-view="settings"]').evaluate(node => node.click());
    const file = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#export-bookmarks').evaluate(node => node.click()),
    ]).then(([download]) => download);
    const html = readFileSync(await file.path(), 'utf8');
    assert.equal(html.includes('Open page'), true);
    assert.equal(html.includes('Held page'), true);
    assert.equal(html.includes('Old page'), true);
    assert.equal(html.includes('Loose page'), false);
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('not the list'));
    const status = await page.locator('#duplicate-export-status').innerText();
    assert.match(status, /The search word looks through every bookmark, then added-since-access narrows the list to 3 bookmarks/);
    assert.match(status, /Export still writes 3 bookmarks in “Shelf”, not the list/);
    assert.match(status, /A search word and added-since-access only change the list/);
    assert.doesNotMatch(status, /Open page|Held page|Old page|pair\.example/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('stays in the folder'));
    const drawer = await page.locator('#duplicate-export-status').innerText();
    assert.match(drawer, /The search word stays in the folder you are looking at, then added-since-access narrows the list to 1 bookmark/);
    assert.match(drawer, /Export still writes 1 bookmark in “Drawer”, not the list/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('不改这次导出'));
    const chinese = await page.locator('#duplicate-export-status').innerText();
    assert.match(chinese, /搜索词留在正在看的目录里，再按授权后新添加收窄，列表列出 1 条/);
    assert.match(chinese, /导出仍按正在看的「Drawer」写这 1 条，不按列表/);
    assert.match(chinese, /搜索词和授权后新添加只改列表，不改这次导出/);
    assert.match(chinese, /切语言时按正在看的目录重写这一句/);
    assert.doesNotMatch(chinese, /Export writes|Loose page|pair\.example/);
    await page.locator('[data-view="library"]').evaluate(node => node.click());
    await page.locator('#search-input').fill('');
    await page.locator('#new-only').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('[data-view="settings"]').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('导出和列表都是正在看的「Drawer」这 1 条'));
    const cleared = await page.locator('#duplicate-export-status').innerText();
    assert.match(cleared, /没有搜索词，也没有只看授权后新添加/);
    assert.match(cleared, /搜索词和授权后新添加只改列表/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#duplicate-export-status')?.textContent || '').includes('added-since-access is off'));
    const english = await page.locator('#duplicate-export-status').innerText();
    assert.match(english, /No search word, and added-since-access is off\. Export and the list are both 1 bookmark in “Drawer”/);
    assert.match(english, /A search word and added-since-access only change the list/);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('settings language rewrites an in-progress link check', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'kept', title: 'Kept page', url: 'https://pair.example/kept', parentId: 'shelf', index: 0, dateAdded: 1700000000000 },
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 1, dateAdded: 1700000000001 },
        { id: 'wait', title: 'Wait page', url: 'https://pair.example/wait', parentId: 'shelf', index: 2, dateAdded: 1700000000002 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'side', title: 'Side page', url: 'https://pair.example/side', parentId: 'drawer', index: 0, dateAdded: 1700000000003 },
      ] },
    ] }] }];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.evaluate(() => {
      window.chrome.runtime.id = 'testextension';
      window.__BOOKMARK_COMPANION_TEST_EXTENSION__ = 'testextension';
      const real = window.fetch;
      window.fetch = async (url, options) => {
        const href = String(url);
        window.testRequests.push({ url: href });
        if (href.startsWith('http://127.0.0.1')) return real(url, options);
        if (href.includes('/kept')) return new Response('', { status: 200 });
        return new Promise(() => {});
      };
    });
    await page.locator('#grant-bookmarks').evaluate(node => node.click());
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('[data-view="settings"]').evaluate(node => node.click());
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('[data-view="health"]').evaluate(node => node.click());
    await page.locator('#check-links').evaluate(node => node.click());
    const dialog = page.locator('#health-confirm');
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /Shelf/);
    assert.match(await dialog.innerText(), /3 bookmarks/);
    await dialog.getByRole('button', { name: 'Continue the check' }).evaluate(node => node.click());
    await page.waitForFunction(() => /Checking \d+ \/ 3/.test(document.querySelector('#check-progress')?.textContent || ''), null, { timeout: 8000 });
    const before = await page.locator('#check-progress').innerText();
    assert.match(before, /This scope has 3 bookmarks/);
    assert.match(before, /still waiting/);
    assert.match(before, /Looked at/);
    assert.doesNotMatch(before, /Kept page|Held page|Wait page|pair\.example/);
    await page.locator('[data-view="settings"]').evaluate(node => node.click());
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#check-progress')?.textContent || '').includes('正在检查'), null, { timeout: 8000 });
    const chinese = await page.locator('#check-progress').innerText();
    assert.match(chinese, /这次范围一共 3 条/);
    assert.match(chinese, /正在等回应/);
    assert.match(chinese, /看过/);
    assert.doesNotMatch(chinese, /Checking |This scope has/);
    assert.doesNotMatch(chinese, /Kept page|Held page|Wait page|pair\.example/);
    assert.equal(await page.locator('#check-links').isDisabled(), true);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForTimeout(700);
    const english = await page.locator('#check-progress').innerText();
    if (!english.includes('Checking')) throw new Error('EN:' + english + ' LANG:' + await page.evaluate(() => document.documentElement.lang));
    assert.match(english, /This scope has 3 bookmarks/);
    assert.match(english, /still waiting/);
    assert.doesNotMatch(english, /正在检查|这次范围一共/);
    assert.equal(await page.locator('#check-links').isDisabled(), true);
    assert.equal(await page.locator('#stop-check').isDisabled(), false);
    const still = await page.locator('#check-progress').innerText();
    assert.match(still, /Checking/);
    assert.match(still, /still waiting/);
    assert.doesNotMatch(still, /Check stopped|Check finished/);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('review and link check count the same broken marks, in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const failed = (marked) => ({ status: 'not-found', kind: 'not-found', httpStatus: 404, checkedAt: 1, checked: [{ status: 'not-found', httpStatus: 404, checkedAt: 1 }], consecutiveFailures: 1, reviewFlaggedAt: marked ? 1 : null });
    const tree = [{ id:'0', title:'', children:[{ id:'1', title:'Bookmarks bar', parentId:'0', children:[
      { id:'shelf', title:'Shelf', parentId:'1', children:[
        { id:'gone', title:'Gone page', url:'https://pair.example/gone', parentId:'shelf', dateAdded: 1700000000000 },
        { id:'gone-two', title:'Gone page two', url:'https://pair.example/gone-two', parentId:'shelf', dateAdded: 1700000000001 },
        { id:'open', title:'Open page', url:'https://pair.example/open', parentId:'shelf', dateAdded: 1700000000002 },
        { id:'fresh', title:'Fresh page', url:'https://pair.example/fresh', parentId:'shelf', dateAdded: 1700000000003 },
      ]},
      { id:'drawer', title:'Drawer', parentId:'1', children:[
        { id:'aside', title:'Aside page', url:'https://pair.example/aside', parentId:'drawer', dateAdded: 1700000000000 },
      ]},
    ]}]}];
    const context = await browser.newContext({ locale: 'en-US' });
    await context.addInitScript(chromeMock, tree);
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#grant-bookmarks').evaluate(node => node.click());
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.evaluate(checks => { window.testData.checks = checks; }, {
      gone: failed(true),
      'gone-two': failed(false),
      open: { status: 'online', kind: 'online', httpStatus: 200, checkedAt: 1, checked: [{ status: 'online', httpStatus: 200, checkedAt: 1 }], consecutiveFailures: 0, reviewFlaggedAt: null },
      fresh: failed(true),
      aside: failed(true),
    });
    await page.evaluate(() => { window.testData.newBookmarksSince = 1700000000003; });
    await page.locator('#refresh-button').evaluate(node => node.click());
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('[data-view="inbox"]').evaluate(node => node.click());
    await page.locator('#inbox-filter-new').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#inbox-filter-suggestions').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#inbox-filter-links').evaluate(node => { node.checked = true; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('3 items to review'));
    const inbox = await page.locator('#inbox-count').innerText();
    assert.match(inbox, /in “Bookmarks bar \/ Shelf”/);
    assert.match(inbox, /3 items to review · 3 listed/);
    assert.match(inbox, /Review inbox marks 3 items as a broken link/);
    assert.match(inbox, /2 of them are marked to look at again/);
    assert.match(inbox, /Link check counts 3 broken marks in “Bookmarks bar \/ Shelf”/);
    assert.match(inbox, /Staying in review does not add another one/);
    assert.equal((await page.locator('#inbox-list').innerText()).includes('Aside page'), false);
    await page.locator('[data-view="health"]').evaluate(node => node.click());
    await page.locator('#check-links').evaluate(node => node.click());
    const dialog = page.locator('#health-confirm');
    await dialog.waitFor();
    const copy = await dialog.innerText();
    assert.match(copy, /Check links in “Shelf”/);
    assert.match(copy, /This pass will look at 4 bookmarks/);
    assert.match(copy, /Review inbox marks 3 items as a broken link/);
    assert.match(copy, /Link check counts 3 broken marks in “Bookmarks bar \/ Shelf”/);
    assert.match(copy, /2 of them marked to look at again/);
    assert.match(copy, /does not add another one/);
    assert.equal(copy.includes('https://pair.example'), false);
    const languageButton = dialog.locator('[data-confirm-language]');
    await languageButton.click();
    await page.waitForFunction(() => (document.querySelector('#health-confirm')?.innerText || '').includes('待处理里现在 3 条标成失效'));
    const chinese = await dialog.innerText();
    assert.match(chinese, /检查「Shelf」的链接/);
    assert.match(chinese, /这次会查看 4 条书签/);
    assert.match(chinese, /待处理里现在 3 条标成失效，其中 2 条标了再查/);
    assert.match(chinese, /链接检查里「Bookmarks bar \/ Shelf」现在 3 条失效，其中 2 条标了再查/);
    assert.match(chinese, /不因为这条还在待处理里就多算一条/);
    assert.equal(await dialog.locator('[data-confirm-language]').evaluate(node => document.activeElement === node), true);
    await dialog.getByRole('button', { name: '暂时不用' }).evaluate(node => node.click());
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('[data-view="inbox"]').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('待处理里现在 3 条标成失效'));
    const chineseInbox = await page.locator('#inbox-count').innerText();
    assert.match(chineseInbox, /「Bookmarks bar \/ Shelf」里 3 条待处理 · 已列出 3/);
    assert.match(chineseInbox, /其中 2 条标了再查/);
    assert.match(chineseInbox, /链接检查里「Bookmarks bar \/ Shelf」现在 3 条失效/);
    await page.locator('#inbox-filter-links').evaluate(node => { node.checked = false; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.locator('#inbox-filter-new').evaluate(node => { node.checked = true; node.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('待处理里现在 1 条标成失效'));
    const narrowed = await page.locator('#inbox-count').innerText();
    assert.match(narrowed, /1 条待处理 · 已列出 1/);
    assert.match(narrowed, /待处理里现在 1 条标成失效，其中 1 条标了再查/);
    assert.match(narrowed, /链接检查里「Bookmarks bar \/ Shelf」现在 3 条失效，其中 2 条标了再查/);
    await page.locator('#scope-select').selectOption('drawer');
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('「Bookmarks bar / Drawer」里 0 条待处理'));
    const drawer = await page.locator('#inbox-count').innerText();
    assert.match(drawer, /待处理里现在 0 条标成失效，其中 0 条标了再查/);
    assert.match(drawer, /链接检查里「Bookmarks bar \/ Drawer」现在 1 条失效，其中 1 条标了再查/);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#inbox-count')?.textContent || '').includes('Review inbox marks 0 items'));
    const englishInbox = await page.locator('#inbox-count').innerText();
    assert.match(englishInbox, /0 to review in “Bookmarks bar \/ Drawer”/);
    assert.match(englishInbox, /Link check counts 1 broken mark in “Bookmarks bar \/ Drawer”/);
    assert.match(englishInbox, /1 of them marked to look at again/);
    assert.equal(await page.evaluate(() => window.testRequests.length), 0);
    assert.equal(await page.evaluate(() => window.testData.checks.gone.reviewFlaggedAt), 1);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

test('a search batch move recounts the results, and undo recounts them again in both languages', { skip: (!playwright || !chromePath) && 'playwright-core and a local Chrome binary are required', timeout: 90000 }, async () => {
  const { chromium } = playwright;
  const root = resolve(__dirname, '..');
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try {
      const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css' }[extname(path)] || 'text/plain';
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path));
    } catch { if (!res.headersSent) res.writeHead(404).end(); }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  let browserHandle;
  try {
    browserHandle = await chromium.launch({ executablePath: chromePath, headless: true });
    const context = await browserHandle.newContext({ locale: 'en-US' });
    const tree = [{ id: '0', title: '', children: [{ id: '1', title: 'Bookmarks bar', parentId: '0', children: [
      { id: 'shelf', title: 'Shelf', parentId: '1', children: [
        { id: 'held', title: 'Held page', url: 'https://pair.example/held', parentId: 'shelf', index: 0, dateAdded: 4 },
        { id: 'open', title: 'Open page', url: 'https://pair.example/open', parentId: 'shelf', index: 1, dateAdded: 3 },
        { id: 'noted', title: 'Noted page', url: 'https://pair.example/noted', parentId: 'shelf', index: 2, dateAdded: 2 },
      ] },
      { id: 'drawer', title: 'Drawer', parentId: '1', children: [
        { id: 'aside', title: 'Aside page', url: 'https://model.example/aside', parentId: 'drawer', index: 0, dateAdded: 1 },
      ] },
      { id: 'bin', title: 'Bin', parentId: '1', children: [] },
    ] }] }];
    await context.addInitScript(() => { window.testGrantDefault = true; });
    await context.addInitScript(chromeMock, tree);
    await context.addInitScript(() => {
      window.testData.protectionRules = { held: { protect: true, noCloud: false, noCheck: false, noSearch: false } };
      window.testData.language = 'en';
    });
    const page = await context.newPage();
    installPageDialog(page);
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', request => requests.push(request.url()));
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    await page.locator('#scope-select').selectOption('shelf');
    await page.locator('#search-input').fill('pair.example');
    await page.waitForFunction(() => (document.querySelector('#library-count')?.textContent || '').includes('Showing 3 of 4'));
    assert.match(await page.locator('#library-count').innerText(), /Showing 3 of 4/);
    await page.locator('#search-move-listed').click();
    await page.locator('#search-move-folder').waitFor();
    await page.locator('#search-move-folder').selectOption('bin');
    await page.locator('#search-move-listed').click();
    await page.locator('#action-confirm').waitFor({ state: 'visible' });
    const dialog = await page.locator('#action-confirm').innerText();
    assert.match(dialog, /2 bookmarks can move/);
    assert.match(dialog, /1 bookmark cannot be moved or removed and stay/);
    await page.clickConfirm(true);
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('These results recount to 3 results'));
    const moved = await page.locator('#toast').innerText();
    assert.match(moved, /Moved 2/);
    assert.match(moved, /left 1 bookmark that cannot be moved or removed/);
    assert.match(moved, /This folder now has 1 bookmark, not this search count/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    assert.equal(await page.locator('#library-list .bookmark-row').count(), 3);
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('按搜索结果重数，现在 3 条'));
    const zhMoved = await page.locator('#toast').innerText();
    assert.match(zhMoved, /移动了 2/);
    assert.match(zhMoved, /不能移动或删除的 1 条留着/);
    assert.match(zhMoved, /当前范围现在 1 条，不是这个搜索条数/);
    await page.locator('[data-view="activity"]').click();
    await page.locator('#activity-list').getByRole('button', { name: '撤销' }).first().click();
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('撤销后按搜索结果重数，现在 3 条'));
    const undone = await page.locator('#toast').innerText();
    assert.match(undone, /已撤销/);
    assert.match(undone, /放回去的又在结果里/);
    assert.match(undone, /当前范围现在 2 条，不是这个搜索条数/);
    assert.match(undone, /这次撤销没有再移动别的/);
    assert.equal(await page.locator('#search-input').inputValue(), 'pair.example');
    await page.locator('#language-toggle').evaluate(node => node.click());
    await page.waitForFunction(() => (document.querySelector('#toast')?.textContent || '').includes('After undo, these results recount to 3 results'));
    const enUndone = await page.locator('#toast').innerText();
    assert.match(enUndone, /Undone/);
    assert.match(enUndone, /The one put back is listed again/);
    assert.match(enUndone, /This folder now has 2 bookmarks, not this search count/);
    assert.match(enUndone, /This undo did not move anything else/);
    const parents = await page.evaluate(() => {
      const find = (node, id) => {
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const nested = find(child, id);
          if (nested) return nested;
        }
        return null;
      };
      const root = window.testTree[0];
      return {
        held: find(root, 'held').parentId,
        open: find(root, 'open').parentId,
        noted: find(root, 'noted').parentId,
        aside: find(root, 'aside').parentId,
      };
    });
    assert.equal(parents.held, 'shelf');
    assert.equal(parents.aside, 'drawer');
    assert.equal([parents.open, parents.noted].filter(id => id === 'shelf').length, 1);
    assert.equal([parents.open, parents.noted].filter(id => id === 'bin').length, 1);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(url => url.startsWith(`http://127.0.0.1:${port}/`)), true);
  } finally {
    if (browserHandle) await browserHandle.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

