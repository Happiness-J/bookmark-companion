import test from 'node:test';
import assert from 'node:assert/strict';
import { bookmarkUrl, flattenBookmarks, normalizeUrl, getCheckUrl, findDuplicates, describeBookmarkImport, findEmptyFolders, buildFolderIndex, recommendFolder, searchBookmarks, searchFolders } from '../src/core.js';

const tree = [{ id:'0', children:[{id:'1',title:'Bookmarks bar',children:[
  {id:'2',title:'Research',parentId:'1',children:[
    {id:'a',title:'GitHub docs',url:'https://github.com/docs',parentId:'2',index:0},
    {id:'b',title:'Code',url:'https://github.com/project#readme',parentId:'2',index:1},
    {id:'3',title:'Nested',parentId:'2',children:[{id:'c',title:'Saved',url:'https://example.org/path?x=1',parentId:'3',index:0}]}
  ]},
  {id:'4',title:'Other',parentId:'1',children:[{id:'d',title:'Project',url:'https://github.com/project',parentId:'4',index:0}]},
  {id:'5',title:'Managed',parentId:'1',unmodifiable:'managed',children:[{id:'e',title:'Policy',url:'https://example.com/',parentId:'5'}]}
]}]}];
const {bookmarks,folders} = flattenBookmarks(tree);

test('an empty bookmark title stays empty instead of becoming the address', () => {
  const sample = [{ id:'0', children:[{ id:'1', title:'Bar', children:[
    { id:'blank', title:'', url:'https://example.com/empty', parentId:'1' },
    { id:'spaces', title:'   ', url:'https://example.com/spaces', parentId:'1' },
    { id:'named', title:'Kept', url:'https://example.com/kept', parentId:'1' }
  ]}]}];
  const flat = flattenBookmarks(sample).bookmarks;
  assert.equal(flat.find(item => item.id === 'blank').title, '');
  assert.equal(flat.find(item => item.id === 'spaces').title, '');
  assert.equal(flat.find(item => item.id === 'named').title, 'Kept');
  assert.equal(flat.find(item => item.id === 'blank').url, 'https://example.com/empty');
});

test('flattens descendants with their full paths and managed state',()=>{
  assert.equal(bookmarks.length,5);
  assert.equal(bookmarks.find(item=>item.id==='c').path,'Bookmarks bar / Research / Nested');
  assert.equal(bookmarks.find(item=>item.id==='e').managed,true);
  assert.equal(folders.find(item=>item.id==='5').managed,true);
});

test('normalizes only HTTP(S) links and retains meaningful query parameters',()=>{
  assert.equal(normalizeUrl('https://EXAMPLE.com/path?x=1#part'),'https://example.com/path?x=1');
  assert.equal(bookmarkUrl('https://EXAMPLE.com/path?x=1#part'),'https://example.com/path?x=1#part');
  assert.equal(normalizeUrl('javascript:alert(1)'),'');
  assert.equal(normalizeUrl('https://user:pass@example.com/'),'');
});

test('health check strips query and fragment and rejects numeric and local hosts',()=>{
  assert.equal(getCheckUrl('https://example.com/path?token=secret#frag'),'https://example.com/path');
  for (const url of ['http://localhost:3000/','http://127.0.0.1/','http://[::1]/','http://printer.local/','http://nas.home.arpa/a','http://nas.localdomain/a','http://123/','file:///test']) assert.equal(getCheckUrl(url),'',url);
});

test('identifies duplicate URLs without deleting anything',()=>{
  const groups = findDuplicates(bookmarks);
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].map(item=>item.id),['b','d']);
});

test('suggests the most common existing folder of the same hostname',()=>{
  const result = recommendFolder(bookmarks.find(item=>item.id==='d'),bookmarks,folders);
  assert.equal(result.folder.id,'2'); assert.equal(result.count,2);
  assert.equal(recommendFolder(bookmarks.find(item=>item.id==='a'),bookmarks,folders),null);
});

test('does not suggest a tied or managed folder',()=>{
  const a = {id:'a',url:'https://example.com/a',parentId:'a'};
  const b = {id:'b',url:'https://example.com/b',parentId:'b'};
  const c = {id:'c',url:'https://example.com/c',parentId:'c'};
  assert.equal(recommendFolder(a,[a,b,c],[{id:'b'},{id:'c'}]),null);
  assert.equal(recommendFolder(a,[a,b,b],[{id:'b',managed:true}]),null);
});

test('search finds matching folders including empty and nested folders',()=>{
  const dirs = [...folders,{id:'empty',path:'Entertainment / 电影网站',title:'电影网站'}];
  assert.deepEqual(searchFolders('电影网站',dirs).map(item=>item.id),['empty']);
  assert.deepEqual(searchFolders('research nested',dirs).map(item=>item.id),['3']);
  assert.deepEqual(searchFolders('',dirs),[]);
});

test('searches title, URL, folder and explicitly stored metadata',()=>{
  assert.deepEqual(searchBookmarks('research github',bookmarks,{},10).map(item=>item.id).sort(),['a','b']);
  assert.deepEqual(searchBookmarks('machine learning',bookmarks,{c:{summary:'Machine learning guides'}},10).map(item=>item.id),['c']);
  assert.deepEqual(searchBookmarks('',bookmarks,{},10),[]);
});

test('folder and bookmark searches require every token, including the thirteenth',()=>{
  const firstTwelve = Array.from({length:12},(_, index)=>`word${index}`).join(' ');
  const query = `${firstTwelve} missing`;
  const dirs = [{id:'folder',title:firstTwelve,path:firstTwelve}];
  const items = [{id:'bookmark',title:firstTwelve,url:'https://example.com/',path:''}];
  assert.equal(searchFolders(firstTwelve,dirs).length,1);
  assert.equal(searchBookmarks(firstTwelve,items).length,1);
  assert.deepEqual(searchFolders(query,dirs),[]);
  assert.deepEqual(searchBookmarks(query,items),[]);
});

test('folder and bookmark searches use characters beyond 200 without truncation',()=>{
  const prefix = 'a'.repeat(200);
  const query = `${prefix} required`;
  const dirs = [{id:'folder',title:prefix,path:prefix}];
  const items = [{id:'bookmark',title:prefix,url:'https://example.com/',path:''}];
  assert.deepEqual(searchFolders(query,dirs),[]);
  assert.deepEqual(searchBookmarks(query,items),[]);
  dirs[0].path += ' required';
  items[0].title += ' required';
  assert.equal(searchFolders(query,dirs).length,1);
  assert.equal(searchBookmarks(query,items).length,1);
});

test('webOnly search only returns web links; scope switching never leaks non-web entries', () => {
  const items = [
    { id: 'web', title: 'Settings guide', url: 'https://example.com/settings', path: '' },
    { id: 'chrome', title: 'Settings page', url: 'chrome://extensions', path: '' },
    { id: 'script', title: 'Settings helper', url: 'javascript:void(0)', path: '' }
  ];
  assert.deepEqual(searchBookmarks('settings', items, {}, 10, false).map(item => item.id), ['web', 'script', 'chrome']);
  assert.deepEqual(searchBookmarks('settings', items, {}, 10, true).map(item => item.id), ['web']);
});

test('search defaults to five results and ranks title matches above URL-only matches', () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ id: `item${i}`, title: `Guide ${i}`, url: 'https://example.com/guide', path: '' }));
  assert.equal(searchBookmarks('guide', items).length, 5);
  const ranked = searchBookmarks('github', [
    { id: 'url-only', title: 'Project notes', url: 'https://example.com/github-notes', path: '' },
    { id: 'title-hit', title: 'GitHub docs', url: 'https://example.com/docs', path: '' }
  ], {}, 10);
  assert.deepEqual(ranked.map(item => item.id), ['title-hit', 'url-only']);
  assert.ok(ranked[0].score > ranked[1].score);
});

test('search breaks equal scores by title and counts stored tags as metadata', () => {
  const items = [
    { id: 'beta', title: 'Beta', url: 'https://example.com/x', path: '' },
    { id: 'alpha', title: 'Alpha', url: 'https://example.com/x', path: '' }
  ];
  assert.deepEqual(searchBookmarks('example', items, {}, 10).map(item => item.id), ['alpha', 'beta']);
  const tagged = [{ id: 'tagged', title: 'Untitled', url: 'https://example.com/', path: '' }];
  assert.deepEqual(searchBookmarks('cooking', tagged, { tagged: { tags: ['cooking', 'recipes'] } }, 10).map(item => item.id), ['tagged']);
});

test('check URL keeps the port, lowercases the host and keeps a trailing-dot host usable', () => {
  assert.equal(getCheckUrl('https://EXAMPLE.COM./Path?x=1#f'), 'https://example.com./Path');
  assert.equal(getCheckUrl('http://example.com:8080/a?x=1'), 'http://example.com:8080/a');
  assert.equal(getCheckUrl('https://example.com./'), 'https://example.com./');
});

test('flattening an empty tree yields nothing and a titleless bookmark stays untitled', () => {
  assert.deepEqual(flattenBookmarks([]), { bookmarks: [], folders: [] });
  assert.deepEqual(flattenBookmarks([{ id: '0', children: [] }]), { bookmarks: [], folders: [] });
  const flat = flattenBookmarks([{ id: '0', children: [{ id: '1', title: 'Bar', children: [
    { id: 'u', url: 'https://example.com/', parentId: '1' },
    { id: 'f', title: 'Empty', parentId: '1', children: [] }
  ] } ] }]);
  assert.equal(flat.bookmarks[0].title, '');
  assert.equal(flat.bookmarks[0].url, 'https://example.com/');
  assert.equal(flat.folders.find(item => item.id === 'f').path, 'Bar / Empty');
});

test('duplicates ignore fragments, keep meaningful queries apart and skip invalid URLs', () => {
  const items = [
    { id: 'a', url: 'https://example.com/page?x=1' },
    { id: 'b', url: 'https://example.com/page?x=1#section' },
    { id: 'c', url: 'https://example.com/page?x=2' },
    { id: 'd', url: 'not a url' },
    { id: 'e', url: 'not a url' }
  ];
  const groups = findDuplicates(items);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].map(item => item.id), ['a', 'b']);
});

test('folder index ignores managed folders and bookmarks with invalid URLs', () => {
  const index = buildFolderIndex(
    [{ id: 'a', url: 'https://example.com/a', parentId: 'm' }, { id: 'b', url: 'bad url', parentId: 'ok' }],
    [{ id: 'm', managed: true }, { id: 'ok' }]
  );
  assert.equal(index.domains.size, 0);
  assert.equal(index.folderMap.has('m'), false);
  assert.equal(index.folderMap.has('ok'), true);
  assert.equal(recommendFolder({ url: 'https://unknown.example/a', parentId: 'ok' }, [], []), null);
  assert.equal(recommendFolder({ url: 'not a url', parentId: 'ok' }, [], []), null);
});

test('folder search respects the limit', () => {
  const dirs = [
    { id: '1', title: 'Research', path: 'Research' },
    { id: '2', title: 'Research notes', path: 'Research notes' },
    { id: '3', title: 'Research archive', path: 'Research archive' }
  ];
  assert.equal(searchFolders('research', dirs, 2).length, 2);
  assert.equal(searchFolders('research', dirs).length, 3);
});

test('findEmptyFolders suggests folders with no bookmarks and no non-empty descendants', () => {
  const tree = [{ id: '0', title: '', children: [{
    id: '1', title: 'Bookmarks bar', children: [
      { id: 'kept', title: 'Reading', children: [
        { id: 'b1', title: 'Docs', url: 'https://example.com/docs' }
      ]},
      { id: 'empty', title: 'Old', children: [] },
      { id: 'nested-parent', title: 'Archive', children: [
        { id: 'nested-empty', title: '2020', children: [] }
      ]},
      { id: 'managed-empty', title: 'Managed', unmodifiable: 'managed', children: [] },
      { id: 'has-empty-child-only', title: 'Shell', children: [
        { id: 'inner', title: 'Inner', children: [] }
      ]}
    ]
  }]}];
  const found = findEmptyFolders(tree).map(item => item.id).sort();
  assert.deepEqual(found, ['empty', 'has-empty-child-only', 'inner', 'nested-empty', 'nested-parent']);
  assert.equal(findEmptyFolders(tree).some(item => item.id === 'kept' || item.id === '1'), false);
  const snapshot = JSON.stringify(tree);
  findEmptyFolders(tree);
  assert.equal(JSON.stringify(tree), snapshot);
});

test('describeBookmarkImport counts added bookmarks, repeated addresses, and same-named folders', () => {
  const before = {
    bookmarks: [
      { id: 'a', url: 'https://example.com/soup', title: 'Soup' },
      { id: 'b', url: 'https://example.com/tea#old', title: 'Tea' },
    ],
    folders: [
      { id: '1', parentId: '0', title: 'Bookmarks bar' },
      { id: '9', parentId: '1', title: 'Recipes' },
    ],
  };
  const after = {
    bookmarks: [
      ...before.bookmarks,
      { id: 'c', url: 'https://example.com/soup?from=import', title: 'Soup again' },
      { id: 'd', url: 'https://example.com/tea', title: 'Tea again' },
      { id: 'e', url: 'https://example.com/new', title: 'New' },
    ],
    folders: [
      ...before.folders,
      { id: '10', parentId: '1', title: 'Recipes' },
      { id: '12', parentId: '10', title: 'Notes' },
      { id: '11', parentId: '1', title: 'Notes' },
    ],
  };
  const nestedBefore = {
    bookmarks: before.bookmarks,
    folders: [...before.folders, { id: '8', parentId: '9', title: 'Notes' }],
  };
  const nested = {
    bookmarks: before.bookmarks,
    folders: [
      ...nestedBefore.folders,
      { id: '10', parentId: '1', title: 'Recipes' },
      { id: '12', parentId: '10', title: 'Notes' },
    ],
  };
  assert.deepEqual(describeBookmarkImport(before, after), {
    added: 3,
    removed: 0,
    sameAddress: 1,
    addedFolders: 3,
    sameFolderName: 1,
    total: 5,
  });
  assert.equal(describeBookmarkImport(nestedBefore, nested).sameFolderName, 2);
  const otherParent = {
    bookmarks: before.bookmarks,
    folders: [
      ...before.folders,
      { id: '20', parentId: '1', title: 'Other' },
      { id: '21', parentId: '20', title: 'Recipes' },
    ],
  };
  assert.equal(describeBookmarkImport(before, otherParent).sameFolderName, 0);
  assert.deepEqual(describeBookmarkImport(before, before), {
    added: 0,
    removed: 0,
    sameAddress: 0,
    addedFolders: 0,
    sameFolderName: 0,
    total: 2,
  });
});

test('an unspaced Chinese phrase matches only when each adjacent pair is present', () => {
  const dirs = [{ id: 'notes', title: '代码笔记', path: 'Work / 代码笔记' }, { id: 'other', title: '菜谱', path: '生活 / 菜谱' }];
  const items = [
    { id: 'hosted', title: '仓库', url: 'https://example.com/repo', path: 'Work / 代码笔记' },
    { id: 'recipe', title: '家常菜', url: 'https://example.com/recipe', path: '生活 / 菜谱' }
  ];
  assert.deepEqual(searchFolders('代码笔记', dirs).map(item => item.id), ['notes']);
  assert.deepEqual(searchFolders('代笔', dirs), []);
  assert.deepEqual(searchBookmarks('代码笔记', items, {}, 10).map(item => item.id), ['hosted']);
  assert.deepEqual(searchBookmarks('代笔', items, {}, 10), []);
});
