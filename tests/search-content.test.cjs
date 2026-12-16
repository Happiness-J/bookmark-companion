'use strict';

// No external packages or browser profile are used. These tests execute the
// real content script against a small deterministic DOM and fake Chrome API.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'search-content.js'), 'utf8');

function createFixture(initialUrl, language = 'en') {
  const observers = [];
  let mutationCount = 0;
  const listeners = new Map();
  const timers = new Map();
  let clock = 0;
  let nextTimer = 1;
  const messages = [];
  let lastError = null;
  let sendError = false;
  let responder = () => ({ results: [], bookmarkedUrls: [] });

  function notify(record) {
    mutationCount += 1;
    for (const observer of observers) {
      if (observer.callback) observer.callback([record]);
    }
  }

  class Element {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.parentNode = null;
      this.children = [];
      this.attributes = {};
      this.style = {};
      this._text = '';
    }
    get parentElement() { return this.parentNode instanceof Element ? this.parentNode : null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return this.parentNode.children[i + 1] || null;
    }
    get previousSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return this.parentNode.children[i - 1] || null;
    }
    set textContent(value) {
      this._text = String(value);
      this.children = [];
    }
    get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
    set href(value) { this.setAttribute('href', value); }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === 'href' || name === 'data-testid') notify({ type: 'attributes', target: this });
    }
    getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    removeAttribute(name) { delete this.attributes[name]; }
    matches(selector) {
      if (selector.startsWith('#')) return this.getAttribute('id') === selector.slice(1);
      const attribute = /^(?:([a-z]+))?\[([\w-]+)(?:="([^"]*)")?\]$/i.exec(selector);
      if (attribute) {
        return (!attribute[1] || this.tagName === attribute[1].toUpperCase()) &&
          this.hasAttribute(attribute[2]) &&
          (attribute[3] === undefined || this.getAttribute(attribute[2]) === attribute[3]);
      }
      return this.tagName.toLowerCase() === selector;
    }
    closest(selector) {
      for (let node = this; node instanceof Element; node = node.parentElement) {
        if (node.matches(selector)) return node;
      }
      return null;
    }
    contains(node) {
      return this === node || this.children.some(child => child.contains(node));
    }
    querySelectorAll(selector) {
      const result = [];
      function visit(node) {
        for (const child of node.children) {
          if (child.matches(selector)) result.push(child);
          visit(child);
        }
      }
      visit(this);
      return result;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    appendChild(child) { return this.insertBefore(child, null); }
    insertBefore(child, reference) {
      if (child.parentNode) child.remove();
      const index = reference ? this.children.indexOf(reference) : this.children.length;
      assert.notEqual(index, -1);
      this.children.splice(index, 0, child);
      child.parentNode = this;
      notify({ type: 'childList', target: this, addedNodes: [child], removedNodes: [] });
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      const parent = this.parentNode;
      const index = parent.children.indexOf(this);
      parent.children.splice(index, 1);
      this.parentNode = null;
      notify({ type: 'childList', target: parent, addedNodes: [], removedNodes: [this] });
    }
  }

  class MutationObserver {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe() {}
  }
  const body = new Element('body');
  const doc = {
    createElement: tag => new Element(tag),
    querySelector: selector => body.matches(selector) ? body : body.querySelector(selector),
    querySelectorAll: selector => body.querySelectorAll(selector),
    addEventListener: (type, listener) => addListener(`document:${type}`, listener)
  };
  const location = { href: initialUrl };
  const navigation = { addEventListener: (type, listener) => addListener(`navigation:${type}`, listener) };
  const window = { navigation, addEventListener: (type, listener) => addListener(type, listener) };
  const chrome = {
    i18n: { getUILanguage: () => language },
    runtime: {
      onMessage: {addListener: listener => addListener('runtime-message',listener)},
      get lastError() { return lastError; },
      sendMessage(message, callback) {
        messages.push(message);
        if (sendError) throw new Error('extension unavailable');
        responder(message, callback);
      }
    }
  };
  function addListener(type, listener) {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(listener);
  }
  function emit(type) { for (const listener of listeners.get(type) || []) listener(); }
  function setTimeoutFake(callback, delay) {
    const id = nextTimer++;
    timers.set(id, { callback, at: clock + delay });
    return id;
  }
  function advance(duration = 2000) {
    const end = clock + duration;
    let executions = 0;
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      if (++executions > 100) throw new Error('possible infinite scheduled update loop');
      timers.delete(due[0]);
      clock = due[1].at;
      due[1].callback();
    }
    clock = end;
  }
  const context = vm.createContext({
    URL, Set, Map, JSON, Object, Boolean, Array, String, Math,
    document: doc, window, location, navigator: { language }, chrome,
    MutationObserver, setTimeout: setTimeoutFake, clearTimeout: id => timers.delete(id)
  });
  function root(id = 'search', tag = 'div') {
    const element = new Element(tag);
    element.setAttribute('id', id);
    body.appendChild(element);
    return element;
  }
  function addResult(parent, href, headingTag = 'h3', label = 'Result') {
    const anchor = new Element('a');
    anchor.setAttribute('href', href);
    const heading = new Element(headingTag);
    heading.textContent = label;
    anchor.appendChild(heading);
    parent.appendChild(anchor);
    return anchor;
  }
  function element(tag) { return new Element(tag); }
  function addDuckResult(parent, href, label = 'Result') {
    // Publicly observed DDG layout has an article and data-testid title link.
    const item = new Element('li');
    const article = new Element('article');
    article.setAttribute('data-testid', 'result');
    const anchor = new Element('a');
    anchor.setAttribute('data-testid', 'result-title-a');
    anchor.setAttribute('href', href);
    const heading = new Element('h2');
    heading.textContent = label;
    anchor.appendChild(heading);
    article.appendChild(anchor);
    item.appendChild(article);
    parent.appendChild(item);
    return { item, article, anchor };
  }
  return {
    body, doc, location, messages, root, element, addResult, addDuckResult, advance, emit,
    run: () => vm.runInContext(source, context),
    setResponder(fn) { responder = fn; },
    setSendError(value) { sendError = value; },
    setLastError(value) { lastError = value; },
    invalidate() { for (const listener of listeners.get('runtime-message') || []) listener({type:'BOOKMARK_SEARCH_INVALIDATE'}); },
    get mutationCount() { return mutationCount; }
  };
}

function names(body) {
  return body.querySelectorAll('[data-local-bookmark-search-owned]')
    .filter(element => !element.parentElement || !element.parentElement.closest('[data-local-bookmark-search-owned]'))
    .map(element => element.textContent);
}
function test(label, fn) {
  fn();
  process.stdout.write(`PASS ${label}\n`);
}

test('Google results, redirect decoding, safe display and self-mutation suppression', () => {
  const f = createFixture('https://www.google.com/search?q=hello', 'zh-CN');
  const root = f.root();
  f.addResult(root, '/url?q=https%3A%2F%2Fexample.com%2Fa%3Fx%3D1');
  f.addResult(root, 'javascript:alert(1)');
  f.addResult(root, '/url?q=javascript%3Aalert(1)');
  f.setResponder((message, reply) => reply({
    results: [
      { id: '1', title: '<img src=x>', url: 'https://example.com/a?x=1', folder: '<script>' },
      { id: '2', title: 'unsafe', url: 'javascript:alert(1)', folder: 'x' }
    ],
    bookmarkedUrls: ['https://example.com/a?x=1']
  }));
  f.run();
  f.advance();
  assert.equal(f.messages.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(f.messages[0])), {
    type: 'SEARCH_PAGE', query: 'hello', links: [{ url: 'https://example.com/a?x=1' }]
  });
  assert.equal(names(f.body).length, 2);
  assert(names(f.body)[0].includes('已收藏的相关书签'));
  assert(names(f.body)[0].includes('<img src=x>'));
  assert(names(f.body)[0].includes('<script>'));
  assert.equal(names(f.body)[1], '已收藏');
  assert.equal(f.body.querySelectorAll('img').length, 0);
  const count = f.mutationCount;
  f.advance(10000);
  assert.equal(f.mutationCount, count);
  assert.equal(f.messages.length, 1);
});

test('permission or protection invalidation clears cached results and rejects stale responses', () => {
  const f=createFixture('https://www.google.com/search?q=hello'); const root=f.root(); f.addResult(root,'https://example.com/');
  const callbacks=[]; f.setResponder((message,reply)=>callbacks.push(reply)); f.run(); f.advance();
  callbacks[0]({results:[{title:'Saved',url:'https://example.com/'}],bookmarkedUrls:[]}); f.advance(); assert.equal(names(f.body).length,1);
  f.invalidate(); assert.deepEqual(names(f.body),[]); f.advance();
  assert.equal(callbacks.length,2); callbacks[1]({error:'Disabled'}); f.advance();
  const note = names(f.body).join('\n');
  assert(note.includes('Saved bookmarks were not compared'));
  assert(note.includes('allow bookmark access'));
  assert(note.includes('were not changed'));
});

test('waits for body results; later dynamic content changes are batched', () => {
  const f = createFixture('https://www.google.com/search?q=dynamic');
  f.setResponder((message, reply) => reply({ results: [], bookmarkedUrls: message.links.map(x => x.url) }));
  f.run();
  f.advance();
  assert.equal(f.messages.length, 0);
  const root = f.root();
  f.addResult(root, 'https://one.example/');
  f.addResult(root, 'https://two.example/');
  f.advance();
  assert.equal(f.messages.length, 1);
  assert.equal(names(f.body).length, 3);
  f.addResult(root, 'https://three.example/');
  f.advance();
  assert.equal(f.messages.length, 2);
  assert.equal(names(f.body).length, 4);
});

test('Bing h2 direct destinations work while opaque redirects are skipped', () => {
  const f = createFixture('https://www.bing.com/search?q=bing');
  const root = f.root('b_results');
  f.addResult(root, 'https://direct.example/', 'h2');
  f.addResult(root, 'https://www.bing.com/ck/a?u=opaque', 'h2');
  f.setResponder((message, reply) => reply({ results: [], bookmarkedUrls: message.links.map(x => x.url) }));
  f.run();
  f.advance();
  assert.deepEqual(JSON.parse(JSON.stringify(f.messages[0].links)), [{ url: 'https://direct.example/' }]);
  assert.equal(names(f.body).at(-1), 'Saved');
  assert(names(f.body)[0].includes('No saved bookmark contains every word as written'));
});

test('DuckDuckGo extracts direct links and a single explicit uddg destination only', () => {
  const f = createFixture('https://duckduckgo.com/?q=hello+world', 'zh-CN');
  const results = f.root('results', 'ul');
  f.addDuckResult(results, 'https://direct.example/path?q=1');
  f.addDuckResult(results, '/l/?uddg=https%3A%2F%2Flinked.example%2Fa%3Fx%3D1&rut=abc');
  f.addDuckResult(results, 'https://duckduckgo.com/l/?uddg=https%3A%2F%2Flinked.example%2Fa%3Fx%3D1');
  const skipped = [
    '/l/?uddg=javascript%3Aalert(1)',
    '/l/?uddg=https%3A%2F%2Fone.example%2F&uddg=https%3A%2F%2Ftwo.example%2F',
    '/l/?uddg=https%3A%2F%2Fone.example%2F%ZZ',
    '/l/?uddg=https%3A%2F%2Fone.example%2F%E0%A4%A',
    '/l/?uddg=https%3A%2F%2Fone.example%2F%FF',
    '/l/?uddg=https%3A%2F%2Fwww.baidu.com%2Flink%3Furl%3Dopaque',
    '/l/?uddg=https%3A%2F%2Fduckduckgo.com%2Fl%2F%3Fuddg%3Dopaque',
    '/l/?uddg=%2Frelative',
    '/l/?q=opaque',
    'https://links.duckduckgo.com/opaque',
    'ftp://duckduckgo.com/l/?uddg=https%3A%2F%2Fno.example',
    'https://duckduckgo.com./l/?uddg=https%3A%2F%2Fno.example',
    'https://www.baidu.com./link?url=opaque',
    'https://www.google.com/url?q=https%3A%2F%2Fone.example%2F',
    'https://www.bing.com/ck/a?u=opaque',
    'https://username:password@credentials.example/',
    'https://unsafe.example/%ZZ',
    '//relative.example/',
    'javascript:alert(1)'
  ];
  skipped.forEach(url => f.addDuckResult(results, url));
  // Headings outside DDG's observed result articles must not become matches.
  f.addResult(f.body, 'https://not-an-article.example/', 'h2');
  f.setResponder((message, reply) => reply({
    results: [{ title: '<img src=x>', url: 'https://direct.example/', folder: '<script>' }],
    bookmarkedUrls: [...message.links.map(x => x.url), ...skipped]
  }));
  f.run();
  f.advance();
  assert.deepEqual(JSON.parse(JSON.stringify(f.messages[0])), {
    type: 'SEARCH_PAGE', query: 'hello world', links: [
      { url: 'https://direct.example/path?q=1' },
      { url: 'https://linked.example/a?x=1' }
    ]
  });
  assert.equal(names(f.body).filter(name => name === '已收藏').length, 3);
  assert(names(f.body)[0].includes('<img src=x>'));
  assert(names(f.body)[0].includes('<script>'));
  assert.equal(f.body.querySelectorAll('img').length, 0);
  assert.equal(f.body.querySelectorAll('[data-local-bookmark-search-owned]').length, 4);
  assert(results.children.every(child => child.tagName === 'LI'));
  const count = f.mutationCount;
  f.advance(10000);
  assert.equal(f.mutationCount, count);
  assert.equal(f.messages.length, 1);
});

test('Baidu only matches safe direct destinations; all Baidu relay hosts are skipped', () => {
  const f = createFixture('https://www.baidu.com/s?wd=search+query');
  const root = f.root('content_left');
  f.addResult(root, 'https://external.example/article');
  const skipped = [
    'https://www.baidu.com/link?url=opaque',
    'https://www.baidu.com/link?url=https%3A%2F%2Fexternal.example%2Farticle',
    '/link?url=opaque',
    'https://m.baidu.com/link?url=opaque',
    'https://www.baidu.com./link?url=opaque',
    'https://baidu.com.cn/link?url=opaque',
    'https://sub.baidu.cn/link?url=opaque',
    'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexternal.example%2Farticle',
    'https://www.google.com/url?q=https%3A%2F%2Fexternal.example%2Farticle',
    'https://www.bing.com/ck/a?u=opaque',
    'javascript:alert(1)',
    '//relative.example/',
    'https://user@external.example/',
    'https://external.example/%GG'
  ];
  skipped.forEach(url => f.addResult(root, url));
  f.setResponder((message, reply) => reply({
    results: [], bookmarkedUrls: [...message.links.map(x => x.url), ...skipped]
  }));
  f.run();
  f.advance();
  assert.deepEqual(JSON.parse(JSON.stringify(f.messages[0])), {
    type: 'SEARCH_PAGE', query: 'search query', links: [{ url: 'https://external.example/article' }]
  });
  assert.equal(names(f.body).filter(name => name === 'Saved').length, 1);
});

test('DuckDuckGo dynamic results, navigation, stale callbacks and panel replacement', () => {
  const f = createFixture('https://duckduckgo.com/?q=old');
  const results = f.root('results', 'ul');
  const callbacks = [];
  f.setResponder((message, reply) => callbacks.push(reply));
  f.run();
  f.advance();
  assert.equal(f.messages.length, 0);
  let first = f.addDuckResult(results, 'https://old.example/');
  f.advance();
  assert.equal(callbacks.length, 1);
  f.location.href = 'https://duckduckgo.com/?q=new';
  f.emit('navigation:currententrychange');
  f.advance();
  assert.equal(callbacks.length, 2);
  callbacks[0]({ results: [{ title: 'Old', url: 'https://old.example/' }], bookmarkedUrls: [] });
  f.advance();
  assert.deepEqual(names(f.body), []);
  callbacks[1]({ results: [{ title: 'New', url: 'https://new.example/' }], bookmarkedUrls: ['https://old.example/'] });
  f.advance();
  assert(names(f.body)[0].includes('New'));
  assert.equal(names(f.body)[1], 'Saved');
  first.item.remove();
  first = f.addDuckResult(results, 'https://old.example/');
  f.advance();
  assert.equal(f.messages.length, 2);
  assert.equal(names(f.body).length, 2);
  assert.equal(first.anchor.nextSibling.textContent, 'Saved');
  f.addDuckResult(results, 'https://added.example/');
  f.advance();
  assert.equal(f.messages.length, 3);
  f.location.href = 'https://duckduckgo.com/about?q=new';
  f.emit('popstate');
  f.advance();
  assert.deepEqual(names(f.body), []);
});

test('DuckDuckGo observes data-testid on pre-existing result elements', () => {
  const f = createFixture('https://duckduckgo.com/?q=hydrated');
  const root = f.root('results');
  const article = f.element('article');
  const anchor = f.element('a');
  anchor.setAttribute('href', 'https://hydrated.example/');
  article.appendChild(anchor);
  root.appendChild(article);
  f.setResponder((message, reply) => reply({ results: [], bookmarkedUrls: message.links.map(x => x.url) }));
  f.run();
  f.advance();
  assert.equal(f.messages.length, 0);
  article.setAttribute('data-testid', 'result');
  anchor.setAttribute('data-testid', 'result-title-a');
  f.advance();
  assert.equal(f.messages.length, 1);
  assert.equal(f.messages[0].links[0].url, 'https://hydrated.example/');
  assert.equal(names(f.body).filter(name => name === 'Saved').length, 1);
});

test('new-engine DOM href mutations refresh results and repeated injection is harmless', () => {
  for (const [url, rootId, duck] of [
    ['https://duckduckgo.com/?q=test', 'results', true],
    ['https://www.baidu.com/s?wd=test', 'content_left', false]
  ]) {
    const f = createFixture(url);
    const root = f.root(rootId, duck ? 'ul' : 'div');
    const anchor = duck ? f.addDuckResult(root, 'https://one.example/').anchor
      : f.addResult(root, 'https://one.example/');
    f.setResponder((message, reply) => reply({ results: [], bookmarkedUrls: message.links.map(x => x.url) }));
    f.run();
    f.run();
    f.advance();
    assert.equal(f.messages.length, 1);
    assert.equal(anchor.nextSibling.textContent, 'Saved');
    anchor.setAttribute('href', 'https://two.example/');
    f.advance();
    assert.equal(f.messages.length, 2);
    assert.equal(f.messages[1].links[0].url, 'https://two.example/');
    assert.equal(names(f.body).filter(name => name === 'Saved').length, 1);
  }
});

test('Baidu search parameter changes trigger fresh queries and clear old badges', () => {
  const f = createFixture('https://www.baidu.com/s?wd=old');
  const root = f.root('content_left');
  const anchor = f.addResult(root, 'https://site.example/');
  f.setResponder((message, reply) => reply({
    results: [], bookmarkedUrls: message.query === 'old' ? ['https://site.example/'] : []
  }));
  f.run();
  f.advance();
  assert.equal(anchor.nextSibling.textContent, 'Saved');
  f.location.href = 'https://www.baidu.com/s?wd=new';
  f.emit('navigation:navigatesuccess');
  f.advance();
  assert.deepEqual(f.messages.map(message => message.query), ['old', 'new']);
  assert(names(f.body).join(' ').includes('were not compared') || names(f.body).join(' ').includes('every word as written'));
});

test('only supported new-engine hosts, paths and query parameters run', () => {
  const unsupported = [
    'http://duckduckgo.com/?q=x',
    'https://www.duckduckgo.com/?q=x',
    'https://duckduckgo.com/search?q=x',
    'https://duckduckgo.com/?q=%20',
    'https://duckduckgo.com/?wd=x',
    'http://www.baidu.com/s?wd=x',
    'https://baidu.com/s?wd=x',
    'https://m.baidu.com/s?wd=x',
    'https://www.baidu.com/search?wd=x',
    'https://www.baidu.com/s?q=x',
    'https://www.baidu.com/s?wd=%20'
  ];
  for (const url of unsupported) {
    const f = createFixture(url);
    f.addDuckResult(f.root('content_left'), 'https://site.example/');
    f.run();
    f.advance();
    assert.equal(f.messages.length, 0, url);
  }
});

test('navigation clears old UI and discards stale asynchronous replies', () => {
  const f = createFixture('https://www.google.com/search?q=old');
  const root = f.root();
  f.addResult(root, 'https://old.example/');
  const callbacks = [];
  f.setResponder((message, reply) => callbacks.push(reply));
  f.run();
  f.advance();
  assert.equal(callbacks.length, 1);
  f.location.href = 'https://www.google.com/search?q=new';
  f.emit('navigation:currententrychange');
  f.advance();
  assert.equal(callbacks.length, 2);
  callbacks[0]({ results: [{ title: 'Old', url: 'https://old.example/' }], bookmarkedUrls: [] });
  f.advance();
  assert.deepEqual(names(f.body), []);
  callbacks[1]({ results: [{ title: 'New', url: 'https://new.example/' }], bookmarkedUrls: [] });
  f.advance();
  assert(names(f.body)[0].includes('New'));
  f.location.href = 'https://www.google.com/other';
  f.emit('popstate');
  f.advance();
  assert.deepEqual(names(f.body), []);
});

test('limits requests to 100 result links and ignores unavailable background', () => {
  const f = createFixture('https://www.google.com/search?q=many');
  const root = f.root();
  for (let i = 0; i < 110; i += 1) f.addResult(root, `https://example.com/${i}`);
  f.setSendError(true);
  f.run();
  f.advance();
  assert.equal(f.messages.length, 1);
  assert.equal(f.messages[0].links.length, 100);
  assert(names(f.body).join(' ').includes('were not compared') || names(f.body).join(' ').includes('every word as written'));
  f.emit('focus');
  f.advance();
  assert.equal(f.messages.length, 2);
  f.advance(10000);
  assert.equal(f.messages.length, 2);
});

test('replaced result nodes reuse cached response and move badge and panel', () => {
  const f = createFixture('https://www.google.com/search?q=replace');
  let root = f.root();
  f.addResult(root, 'https://example.com/');
  f.setResponder((message, reply) => reply({
    results: [{ title: 'Example', url: 'https://example.com/', folder: 'Saved' }],
    bookmarkedUrls: ['https://example.com/']
  }));
  f.run();
  f.advance();
  root.remove();
  root = f.root();
  f.addResult(root, 'https://example.com/');
  f.advance();
  assert.equal(f.messages.length, 1);
  assert.equal(names(f.body).length, 2);
  assert.equal(names(f.body)[1], 'Saved');
});

test('unsupported host and blank query send no messages', () => {
  for (const url of ['https://www.google.co.uk/search?q=x', 'https://www.google.com/search?q=']) {
    const f = createFixture(url);
    f.root();
    f.run();
    f.advance();
    assert.equal(f.messages.length, 0);
  }
});

test('backend errors and Chrome runtime.lastError fail closed', () => {
  for (const useLastError of [false, true]) {
    const f = createFixture('https://www.google.com/search?q=unavailable');
    f.root();
    if (useLastError) f.setLastError({ message: 'worker unavailable' });
    f.setResponder((message, reply) => reply(useLastError
      ? { results: [{ title: 'not shown', url: 'https://example.com/' }] }
      : { error: 'worker unavailable' }));
    f.run();
    f.advance();
    assert(names(f.body).join(' ').includes('were not compared') || names(f.body).join(' ').includes('every word as written'));
  }
});

test('long search query is sent in full and results and exact badges render', () => {
  const query = `guide ${'longword'.repeat(30)} finalword`;
  const url = new URL('https://www.google.com/search');
  url.searchParams.set('q', query);
  const f = createFixture(url.href);
  const root = f.root();
  f.addResult(root, 'https://example.com/guide');
  f.addResult(root, 'https://example.com/guide-other');
  f.setResponder((message, reply) => reply({
    results: [{ title: query, url: 'https://example.com/guide' }],
    bookmarkedUrls: ['https://example.com/guide']
  }));
  f.run();
  f.advance();
  assert.equal(f.messages[0].query, query);
  assert.deepEqual(JSON.parse(JSON.stringify(f.messages[0].links)), [
    { url: 'https://example.com/guide' }, { url: 'https://example.com/guide-other' }
  ]);
  assert.equal(names(f.body).length, 2);
  assert(names(f.body)[0].includes(query));
  assert.equal(names(f.body)[1], 'Saved');
});

test('failed background requests retry on focus without looping and recover', () => {
  for (const failure of ['throw', 'lastError', 'backend', 'empty']) {
    const f = createFixture('https://www.google.com/search?q=recover');
    const root = f.root();
    f.addResult(root, 'https://example.com/');
    let staleReply;
    if (failure === 'throw') f.setSendError(true);
    if (failure === 'lastError') f.setLastError({ message: 'worker unavailable' });
    f.setResponder((message, reply) => {
      staleReply = reply;
      reply(failure === 'backend' ? { error: 'Unavailable' } : failure === 'empty' ? null
        : { results: [{ title: 'Rejected', url: 'https://example.com/' }] });
    });
    f.run();
    f.advance();
    assert.equal(f.messages.length, 1, failure);
    assert(names(f.body).join(' ').includes('were not compared'), failure);
    // Neither an unrelated page update nor the passage of time starts a retry.
    root.appendChild(f.element('div'));
    f.emit('popstate');
    f.advance(10000);
    assert.equal(f.messages.length, 1, failure);
    f.setSendError(false);
    f.setLastError(null);
    f.setResponder((message, reply) => reply({
      results: [{ title: 'Recovered', url: 'https://example.com/' }],
      bookmarkedUrls: ['https://example.com/']
    }));
    f.emit('focus');
    f.emit('focus');
    f.advance();
    assert.equal(f.messages.length, 2, failure);
    assert.equal(names(f.body).length, 2, failure);
    assert(names(f.body)[0].includes('Recovered'), failure);
    assert.equal(names(f.body)[1], 'Saved', failure);
    if (staleReply) {
      staleReply({ results: [{ title: 'Stale', url: 'https://example.com/' }], bookmarkedUrls: [] });
      f.advance();
      assert(names(f.body)[0].includes('Recovered'), failure);
      assert.equal(names(f.body)[1], 'Saved', failure);
    }
    f.advance(10000);
    assert.equal(f.messages.length, 2, failure);
  }
});

test('an activation during a pending retry preserves its result and rejects the old reply', () => {
  const f = createFixture('https://www.google.com/search?q=retry-pending');
  const root = f.root();
  f.addResult(root, 'https://example.com/');
  const callbacks = [];
  f.setResponder((message, reply) => callbacks.push(reply));
  f.run();
  f.advance();
  callbacks[0]({ error: 'Unavailable' });
  f.emit('focus');
  f.advance();
  assert.equal(callbacks.length, 2);
  f.emit('focus');
  f.advance();
  assert.equal(callbacks.length, 2);
  callbacks[0]({ results: [{ title: 'Stale', url: 'https://example.com/' }], bookmarkedUrls: [] });
  f.advance();
  assert.deepEqual(names(f.body), []);
  callbacks[1]({ results: [{ title: 'Recovered', url: 'https://example.com/' }], bookmarkedUrls: [] });
  f.advance();
  assert(names(f.body)[0].includes('Recovered'));
});

test('at most five related bookmarks are rendered', () => {
  const f = createFixture('https://www.google.com/search?q=limit');
  f.root();
  f.setResponder((message, reply) => reply({
    results: Array.from({ length: 7 }, (_, i) => ({ title: `Item ${i}`, url: `https://example.com/${i}` })),
    bookmarkedUrls: []
  }));
  f.run();
  f.advance();
  assert.equal(f.body.querySelectorAll('li').length, 5);
  assert(!names(f.body)[0].includes('Item 5'));
});

test('a search page with no saved match says what happened and what to try next', () => {
  const f = createFixture('https://www.google.com/search?q=missing', 'zh-CN');
  const root = f.root();
  f.addResult(root, 'https://example.com/missing');
  f.setResponder((message, reply) => reply({ results: [], bookmarkedUrls: [], total: 0, shown: 0 }));
  f.run();
  f.advance();
  const text = names(f.body).join('\n');
  assert(text.includes('已收藏的相关书签'));
  assert(text.includes('没有每个词都连着出现'));
  assert(text.includes('只留在库里'));
  assert(text.includes('Bookmark Companion'));
});

test('a search page says when related bookmarks are cut off at five', () => {
  const f = createFixture('https://www.google.com/search?q=guide');
  const root = f.root();
  f.addResult(root, 'https://example.com/guide');
  const results = Array.from({length: 5}, (_, index) => ({ title: `Guide ${index}`, url: `https://saved.example/${index}`, folder: 'Notes' }));
  f.setResponder((message, reply) => reply({ results, bookmarkedUrls: ['https://example.com/guide'], total: 9, shown: 5 }));
  f.run();
  f.advance();
  const text = names(f.body).join('\n');
  assert(text.includes('Showing 5 of 9 related bookmarks'));
  assert(text.includes('Bookmark Companion'));
  assert.equal(names(f.body).filter(name => name === 'Saved').length, 1);
});

test('bookmark access denied on a search page names the next step', () => {
  const f = createFixture('https://www.google.com/search?q=guide');
  const root = f.root();
  f.addResult(root, 'https://example.com/guide');
  f.setResponder((message, reply) => reply({ error: 'Need bookmark access' }));
  f.run();
  f.advance();
  const text = names(f.body).join('\n');
  assert(text.includes('Saved bookmarks were not compared'));
  assert(text.includes('turn on search-page reminders'));
  assert(text.includes('refresh this page'));
});
