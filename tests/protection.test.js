import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveRules, expandedRules } from '../src/protection.js';

test('inherits all distinct protections through folder ancestry',()=>{
  const folders = [{id:'1',parentId:'0'},{id:'2',parentId:'1'},{id:'3',parentId:'0'}];
  const bookmark = {id:'b',parentId:'2'};
  const rules = {'1':{protect:true,noCloud:true},'2':{noCheck:true},b:{noSearch:true}};
  assert.deepEqual(effectiveRules(bookmark,new Map(folders.map(f=>[f.id,f])),rules),{protect:true,noCloud:true,noCheck:true,noSearch:true});
  assert.deepEqual([...expandedRules([bookmark],folders,rules,'protect')],['b','1','2']);
  assert.throws(()=>expandedRules([bookmark],folders,rules,'unknown'));
});

test('cycles terminate and unrelated folders remain unaffected',()=>{
  const folders = [{id:'1',parentId:'2'},{id:'2',parentId:'1'},{id:'3',parentId:'0'}];
  assert.deepEqual(effectiveRules({id:'b',parentId:'3'},new Map(folders.map(f=>[f.id,f])),{'1':{protect:true}}),{protect:false,noCloud:false,noCheck:false,noSearch:false});
  assert.equal(effectiveRules({id:'b',parentId:'1'},new Map(folders.map(f=>[f.id,f])),{'2':{noCloud:true}}).noCloud,true);
});
