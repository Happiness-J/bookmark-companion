import test from 'node:test';
import assert from 'node:assert/strict';
import { bookmarkUrl, flattenBookmarks, normalizeUrl, getCheckUrl, findDuplicates, recommendFolder, searchBookmarks, searchFolders } from '../src/core.js';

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
