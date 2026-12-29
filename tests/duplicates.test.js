import test from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicates } from '../src/core.js';
import { findDuplicateGroups } from '../src/duplicates.js';

const bookmark = (id, url, extra = {}) => ({ id, title: `标题 ${id}`, url, path: `目录 / ${id}`, ...extra });
const ids = groups => groups.map(group => group.map(item => item.id));

test('精确重复遵循 core 规则：忽略 hash，保留 query，保留原始记录', () => {
  const input = [
    bookmark('a', 'https://EXAMPLE.com:443/docs?q=1#top', { parentId: 'f1', index: 0, managed: true, dateAdded: 123 }),
    bookmark('b', 'https://example.com/docs?q=1#bottom', { parentId: 'f2', index: 4 }),
    bookmark('c', 'https://example.com/docs?q=2#top'),
    bookmark('d', 'https://example.com/docs'),
  ];
  const result = findDuplicateGroups(input);
  assert.deepEqual(result.exact, findDuplicates(input));
  assert.deepEqual(ids(result.exact), [['a', 'b']]);
  assert.deepEqual(result.possible, []);
  assert.equal(result.exact[0][0], input[0]);
  assert.deepEqual(result.exact[0][0], input[0]);
  assert.equal(result.exact[0][0].url, 'https://EXAMPLE.com:443/docs?q=1#top');
});

test('只移除指定追踪参数进行可能重复匹配，包括重复参数和编码参数名', () => {
  const input = [
    bookmark('a', 'https://example.com/p?id=42#one'),
    bookmark('b', 'https://example.com/p?utm_source=news&id=42&gclid=1#two'),
    bookmark('c', 'https://example.com/p?fbclid=2&id=42&msclkid=3&utm_campaign=x&utm_campaign=y'),
    bookmark('d', 'https://example.com/p?id=42&%75tm_medium=mail'),
  ];
  const result = findDuplicateGroups(input);
  assert.deepEqual(result.exact, []);
  assert.deepEqual(ids(result.possible), [['a', 'b', 'c', 'd']]);
  assert.deepEqual(result.possible[0], input);
  assert.equal(result.possible[0][1].url, 'https://example.com/p?utm_source=news&id=42&gclid=1#two');
});

test('非追踪参数、参数顺序、大小写、协议及路径不同，不应被合并', () => {
  const input = [
    bookmark('base', 'https://example.com/p?a=1&b=2'),
    bookmark('otherValue', 'https://example.com/p?a=2&b=2&utm_source=x'),
    bookmark('otherName', 'https://example.com/p?a=1&b=2&ref=tracking'),
    bookmark('otherOrder', 'https://example.com/p?b=2&a=1&utm_source=x'),
    bookmark('nameCase', 'https://example.com/p?a=1&b=2&UTM_source=x'),
    bookmark('nearName', 'https://example.com/p?a=1&b=2&gclid_extra=x'),
    bookmark('otherScheme', 'http://example.com/p?a=1&b=2&utm_source=x'),
    bookmark('otherPath', 'https://example.com/other?a=1&b=2&utm_source=x'),
    bookmark('changedEncoding', 'https://example.com/p?a=%31&b=2&utm_source=x'),
    bookmark('matched', 'https://example.com/p?utm_source=x&a=1&b=2'),
  ];
  const result = findDuplicateGroups(input);
  assert.deepEqual(result.exact, []);
  assert.deepEqual(ids(result.possible), [['base', 'matched']]);
});

test('保留参数空值、分隔符和不完整编码，不进行额外规范化', () => {
  const input = [
    bookmark('base', 'https://example.com/p?k=a%20b'),
    bookmark('plus', 'https://example.com/p?k=a+b&utm_source=x'),
    bookmark('empty', 'https://example.com/p?k=a%20b&'),
    bookmark('malformed', 'https://example.com/p?k=a%20b&%utm_source=x'),
    bookmark('matched', 'https://example.com/p?k=a%20b&utm_source=x'),
  ];
  assert.deepEqual(ids(findDuplicateGroups(input).possible), [['base', 'matched']]);
});

test('精确组和可能重复组不会重复呈现相同成员，混合组保留全部原始书签', () => {
  const input = [
    bookmark('a', 'https://example.com/a#one'),
    bookmark('b', 'https://example.com/a#two'),
    bookmark('c', 'https://example.com/a?utm_source=email'),
    bookmark('d', 'https://example.org/b?ref=1#one'),
    bookmark('e', 'https://example.org/b?ref=1#two'),
    bookmark('f', 'https://example.net/?utm_source=x#one'),
    bookmark('g', 'https://example.net/?utm_source=x#two'),
  ];
  const result = findDuplicateGroups(input);
  assert.deepEqual(ids(result.exact), [['a', 'b'], ['d', 'e'], ['f', 'g']]);
  assert.deepEqual(ids(result.possible), [['a', 'b', 'c']]);
  assert.equal(new Set(result.possible[0]).size, 3);
});

test('跳过非法、非 HTTP(S) 及含用户名或密码的 URL，但允许内网地址', () => {
  const invalid = [
    'not a URL', 'javascript:alert(1)', 'file:///tmp/file', 'ftp://example.com/a',
    'https://user:pass@example.com/', 'https://user@example.com/', 'https://:pass@example.com/',
  ];
  const input = invalid.flatMap((url, i) => [bookmark(`bad${i}a`, url), bookmark(`bad${i}b`, url)]);
  input.push(bookmark('local1', 'http://localhost:3000/p#one'));
  input.push(bookmark('local2', 'http://localhost:3000/p#two'));
  input.push(bookmark('ip1', 'http://192.168.1.1/p'));
  input.push(bookmark('ip2', 'http://192.168.1.1/p?fbclid=x'));
  const result = findDuplicateGroups(input);
  assert.deepEqual(ids(result.exact), [['local1', 'local2']]);
  assert.deepEqual(ids(result.possible), [['ip1', 'ip2']]);
});

test('分析不修改输入或调用浏览器、网络 API', () => {
  const input = Object.freeze([
    Object.freeze(bookmark('a', 'https://example.com/?token=secret#first', { parentId: 'f1' })),
    Object.freeze(bookmark('b', 'https://example.com/?token=secret&utm_source=x#second', { parentId: 'f2' })),
  ]);
  const before = JSON.stringify(input);
  const chromeDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  try {
    Object.defineProperty(globalThis, 'chrome', { configurable: true, get() { throw new Error('browser API access'); } });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value() { throw new Error('network access'); } });
    const result = findDuplicateGroups(input);
    assert.deepEqual(ids(result.possible), [['a', 'b']]);
    assert.equal(result.possible[0][0].url, input[0].url);
    assert.equal(result.possible[0][1].url, input[1].url);
    assert.equal(JSON.stringify(input), before);
  } finally {
    if (chromeDescriptor) Object.defineProperty(globalThis, 'chrome', chromeDescriptor);
    else delete globalThis.chrome;
    if (fetchDescriptor) Object.defineProperty(globalThis, 'fetch', fetchDescriptor);
    else delete globalThis.fetch;
  }
});

test('空输入和单条书签不会生成重复组', () => {
  assert.deepEqual(findDuplicateGroups([]), { exact: [], possible: [] });
  assert.deepEqual(findDuplicateGroups([bookmark('one', 'https://example.com/?utm_source=x')]), { exact: [], possible: [] });
});

test('精确组与可能组可共享同一条书签，批处理按重叠拦下（钉住这一行为）', () => {
  const input = [
    bookmark('a', 'https://example.com/page'),
    bookmark('b', 'https://example.com/page'),
    bookmark('c', 'https://example.com/page?utm_source=mail'),
  ];
  const result = findDuplicateGroups(input);
  assert.deepEqual(ids(result.exact), [['a', 'b']]);
  assert.deepEqual(ids(result.possible), [['a', 'b', 'c']]);
  const shared = result.possible[0].filter(item => result.exact[0].some(peer => peer.id === item.id)).map(item => item.id);
  assert.deepEqual(shared, ['a', 'b']);
});
