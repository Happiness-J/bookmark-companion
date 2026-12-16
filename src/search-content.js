(() => {
  'use strict';

  // Chrome content scripts have an isolated global; avoid installing twice in it.
  const instanceKey = '__localBookmarkSearchContentInstalled__';
  if (globalThis[instanceKey]) return;
  globalThis[instanceKey] = true;

  const OWNED = 'data-local-bookmark-search-owned';
  const OWNED_SELECTOR = `[${OWNED}]`;
  const MAX_LINKS = 100;
  const MAX_HEADINGS = 250;
  const UPDATE_DELAY_MS = 250;
  const REQUEST_DELAY_MS = 400;

  let language = '';
  try {
    language = chrome.i18n.getUILanguage();
  } catch (_) {
    language = navigator.language || 'en';
  }
  const chinese = /^zh\b/i.test(language);
  const labels = chinese
    ? {
      heading: '已收藏的相关书签', saved: '已收藏',
      unavailable: '这次没有比对上已收藏的书签。打开 Bookmark Companion，允许访问书签并开启搜索页提醒，然后刷新这个页面。搜索结果本身没有改动。',
      none: '已收藏的书签里没有每个词都连着出现的结果。中间缺字的只留在库里。换个词，或到 Bookmark Companion 里搜标题和网址。',
      more: '相关收藏只列出 {shown} 条，一共 {total} 条。其余的到 Bookmark Companion 里看。'
    }
    : {
      heading: 'Related bookmarks', saved: 'Saved',
      unavailable: 'Saved bookmarks were not compared. Open Bookmark Companion, allow bookmark access, turn on search-page reminders, then refresh this page. These search results were not changed.',
      none: 'No saved bookmark contains every word as written. A word with letters left out stays in the library. Try another word, or search titles and addresses in Bookmark Companion.',
      more: 'Showing {shown} of {total} related bookmarks. Open Bookmark Companion to see the rest.'
    };

  let currentKey = null;
  let currentData = null;
  let requestFailed = false;
  let generation = 0;
  let updateTimer = null;
  let requestTimer = null;
  let panel = null;
  let panelKey = null;
  const badges = new Map();

  function pageContext() {
    let page;
    try {
      page = new URL(location.href);
    } catch (_) {
      return null;
    }
    if (page.protocol !== 'https:') return null;
    let selector;
    let parameter = 'q';
    if (page.hostname === 'www.google.com' && page.pathname === '/search') {
      selector = '#search';
    } else if (page.hostname === 'www.bing.com' && page.pathname === '/search') {
      selector = '#b_results';
    } else if (page.hostname === 'duckduckgo.com' && page.pathname === '/') {
      // The main page is JavaScript-rendered; wait for a real result article.
      selector = 'article[data-testid="result"]';
    } else if (page.hostname === 'www.baidu.com' && page.pathname === '/s') {
      selector = '#content_left';
      parameter = 'wd';
    } else {
      return null;
    }
    const query = page.searchParams.get(parameter) || '';
    if (!query.trim()) return null;
    return { page, query, selector };
  }

  function httpUrl(value, base) {
    try {
      const url = base ? new URL(value, base) : new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
    } catch (_) {
      return null;
    }
  }

  // A known search-engine host may itself be a redirector. Never claim it is a
  // destination for these engines, including host variants with a final dot.
  function isEngineHost(hostname) {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    return ['duckduckgo.com', 'baidu.com', 'baidu.com.cn', 'baidu.cn'].some(
      domain => host === domain || host.endsWith(`.${domain}`)
    );
  }

  function directExternalUrl(value) {
    // Only an explicit absolute HTTP(S) URL can establish a direct destination.
    // Avoid accepting invalid escaping or ambiguous control/userinfo syntax.
    if (!/^https?:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value) ||
        /%(?![0-9a-f]{2})/i.test(value)) return null;
    try {
      const url = new URL(value);
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') ||
          url.username || url.password || isEngineHost(url.hostname)) return null;
      const host = url.hostname.toLowerCase().replace(/\.$/, '');
      if ((host === 'www.google.com' && url.pathname === '/url') ||
          (host === 'www.bing.com' && url.pathname === '/ck/a')) return null;
      return url.href;
    } catch (_) {
      return null;
    }
  }

  function resultUrl(anchor, page) {
    const raw = anchor.getAttribute('href');
    if (!raw || raw.length > 8192) return null;
    let url;
    try {
      url = new URL(raw, page.href);
    } catch (_) {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (page.hostname === 'duckduckgo.com') {
      // Only the observed /l/?uddg= form has an explicit destination. Do
      // not follow it, accept multiple uddg values, or decode opaque redirects.
      if (url.hostname === 'duckduckgo.com' && url.pathname === '/l/' &&
          (/^https?:\/\/duckduckgo\.com(?::(?:80|443))?\/l\//i.test(raw) || raw.startsWith('/l/')) &&
          !url.username && !url.password &&
          !/[\u0000-\u0020\u007f\\]/.test(raw) && !/%(?![0-9a-f]{2})/i.test(raw)) {
        // URLSearchParams replaces malformed UTF-8 with U+FFFD, which would
        // silently change a destination. Reject instead of guessing.
        try { decodeURIComponent(url.search); } catch (_) { return null; }
        const destinations = url.searchParams.getAll('uddg');
        return destinations.length === 1 ? directExternalUrl(destinations[0]) : null;
      }
      return directExternalUrl(raw);
    }
    if (page.hostname === 'www.baidu.com') {
      // Baidu result URLs frequently point to opaque Baidu redirectors. Never
      // request or follow them, even if they have destination-looking params.
      return directExternalUrl(raw);
    }
    if (page.hostname === 'www.google.com' && url.hostname === 'www.google.com' && url.pathname === '/url') {
      // Google's common /url?q= form is decoded by URLSearchParams. Do not
      // treat an opaque or unsafe redirect as the destination bookmark.
      const destination = url.searchParams.get('q');
      return destination ? httpUrl(destination) : null;
    }
    // Bing's opaque /ck/a redirects are not decoded and cannot be reliably
    // compared to the destination. Skip rather than assert a false match.
    if (page.hostname === 'www.bing.com' && url.hostname === 'www.bing.com' && url.pathname === '/ck/a') {
      return null;
    }
    return httpUrl(url.href);
  }

  function collectResults(root, page) {
    const entries = [];
    const urls = [];
    const seenAnchors = new Set();
    const seenUrls = new Set();
    function add(anchor) {
      if (!anchor || seenAnchors.has(anchor)) return;
      seenAnchors.add(anchor);
      const url = resultUrl(anchor, page);
      if (!url) return;
      entries.push({ anchor, url });
      if (!seenUrls.has(url)) {
        seenUrls.add(url);
        urls.push(url);
      }
    }
    if (page.hostname === 'duckduckgo.com') {
      // Publicly observed modern DDG result markup; no guessed selectors for
      // unknown layouts: https://github.com/lazzybit/mcp-server-web-access/issues/2
      const articles = document.querySelectorAll('article[data-testid="result"]');
      for (let i = 0; i < articles.length && i < MAX_HEADINGS && entries.length < MAX_LINKS; i += 1) {
        add(articles[i].querySelector('a[data-testid="result-title-a"]'));
      }
    } else {
      // Baidu: https://github.com/h4ckf0r0day/obscura/issues/1587
      // Google and Baidu commonly use h3; Bing may use h2 instead.
      const headingSelectors = page.hostname === 'www.bing.com' ? ['h3', 'h2'] : ['h3'];
      let inspected = 0;
      for (const selector of headingSelectors) {
        const headings = root.querySelectorAll(selector);
        for (let i = 0; i < headings.length && inspected < MAX_HEADINGS && entries.length < MAX_LINKS; i += 1) {
          inspected += 1;
          const heading = headings[i];
          const anchor = heading.closest('a[href]') || heading.querySelector('a[href]');
          if (anchor && root.contains(anchor)) add(anchor);
        }
        if (inspected >= MAX_HEADINGS || entries.length >= MAX_LINKS) break;
      }
    }
    return { entries, urls };
  }

  function removePanel() {
    if (panel) panel.remove();
    panel = null;
    panelKey = null;
  }

  function removeBadges() {
    for (const badge of badges.values()) badge.remove();
    badges.clear();
  }

  function clearDisplay() {
    removePanel();
    removeBadges();
  }

  function reset() {
    generation += 1;
    currentKey = null;
    currentData = null;
    requestFailed = false;
    if (requestTimer !== null) clearTimeout(requestTimer);
    requestTimer = null;
    clearDisplay();
  }

  function safeResponse(response) {
    if (!response || typeof response !== 'object' || response.error) {
      return { results: [], bookmarkedUrls: [] };
    }
    const results = [];
    if (Array.isArray(response.results)) {
      for (const item of response.results.slice(0, 5)) {
        if (!item || typeof item !== 'object' || typeof item.url !== 'string') continue;
        const url = httpUrl(item.url);
        if (!url) continue;
        results.push({
          url,
          title: typeof item.title === 'string' && item.title.trim() ? item.title.slice(0, 500) : url,
          folder: typeof item.folder === 'string' ? item.folder.slice(0, 500) : ''
        });
      }
    }
    const bookmarkedUrls = Array.isArray(response.bookmarkedUrls)
      ? response.bookmarkedUrls.filter(value => typeof value === 'string')
      : [];
    const total = Number.isInteger(response.total) && response.total >= results.length ? response.total : results.length;
    return { results, bookmarkedUrls, total, unavailable: false };
  }

  function panelNote(text) {
    const note = document.createElement('p');
    note.textContent = text;
    Object.assign(note.style, { margin: '0 0 8px', color: '#526e74', fontSize: '12px' });
    return note;
  }

  function makePanel(results, note) {
    const section = document.createElement('section');
    section.setAttribute(OWNED, '');
    section.setAttribute('aria-label', labels.heading);
    Object.assign(section.style, {
      boxSizing: 'border-box', maxWidth: '100%', margin: '0 0 16px',
      padding: '12px 16px', border: '1px solid #cbdde2', borderRadius: '10px',
      background: '#f6fbfc', color: '#233c42', fontFamily: 'Arial, sans-serif',
      fontSize: '14px', lineHeight: '1.45', overflowWrap: 'anywhere'
    });
    const heading = document.createElement('div');
    heading.textContent = labels.heading;
    Object.assign(heading.style, { fontSize: '14px', fontWeight: '700', marginBottom: '6px' });
    section.appendChild(heading);
    if (note) section.appendChild(panelNote(note));
    const list = document.createElement('ul');
    Object.assign(list.style, { listStyle: 'none', padding: '0', margin: '0' });
    for (const result of results) {
      const item = document.createElement('li');
      Object.assign(item.style, { margin: '5px 0' });
      const link = document.createElement('a');
      link.href = result.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = result.title;
      Object.assign(link.style, { color: '#075b71', textDecoration: 'underline' });
      item.appendChild(link);
      if (result.folder) {
        const folder = document.createElement('span');
        folder.textContent = ` · ${result.folder}`;
        Object.assign(folder.style, { color: '#526e74', fontSize: '12px' });
        item.appendChild(folder);
      }
      list.appendChild(item);
    }
    section.appendChild(list);
    return section;
  }

  function statusNote(data) {
    if (!data) return '';
    if (data.unavailable) return labels.unavailable;
    const total = Number.isInteger(data.total) ? data.total : data.results.length;
    if (!data.results.length) return labels.none;
    if (total > data.results.length) {
      return labels.more.replace('{shown}', String(data.results.length)).replace('{total}', String(total));
    }
    return '';
  }

  function render(root, entries, data, page) {
    // If a DDG result is inside a list item, put the panel in its own list item
    // rather than inserting a section directly among the search page's LIs.
    const resultItem = page.hostname === 'duckduckgo.com' && root.parentElement &&
      root.parentElement.tagName === 'LI' && root.parentElement.parentElement &&
      /^(UL|OL)$/.test(root.parentElement.parentElement.tagName) ? root.parentElement : null;
    const panelAnchor = resultItem || root;
    const note = statusNote(data);
    if ((data.results.length || note) && panelAnchor.parentNode) {
      const nextPanelKey = JSON.stringify([data.results, note, Boolean(resultItem)]);
      if (!panel || nextPanelKey !== panelKey) {
        removePanel();
        panel = makePanel(data.results, note);
        if (resultItem) {
          const item = document.createElement('li');
          item.setAttribute(OWNED, '');
          item.style.listStyle = 'none';
          panel.removeAttribute(OWNED);
          item.appendChild(panel);
          panel = item;
        }
        panelKey = nextPanelKey;
      }
      if (panel.parentNode !== panelAnchor.parentNode || panel.nextSibling !== panelAnchor) {
        panelAnchor.parentNode.insertBefore(panel, panelAnchor);
      }
    } else {
      removePanel();
    }

    const saved = new Set(data.bookmarkedUrls);
    const wanted = new Set();
    for (const entry of entries) {
      if (!saved.has(entry.url) || !entry.anchor.parentNode) continue;
      wanted.add(entry.anchor);
      let badge = badges.get(entry.anchor);
      if (!badge) {
        badge = document.createElement('span');
        badge.setAttribute(OWNED, '');
        badge.textContent = labels.saved;
        Object.assign(badge.style, {
          display: 'inline-block', marginInlineStart: '6px', padding: '1px 5px',
          borderRadius: '4px', background: '#e3f2ed', color: '#216044',
          font: '600 11px/1.5 Arial, sans-serif', verticalAlign: 'middle'
        });
        badges.set(entry.anchor, badge);
      }
      if (badge.parentNode !== entry.anchor.parentNode || badge.previousSibling !== entry.anchor) {
        entry.anchor.parentNode.insertBefore(badge, entry.anchor.nextSibling);
      }
    }
    for (const [anchor, badge] of badges) {
      if (!wanted.has(anchor)) {
        badge.remove();
        badges.delete(anchor);
      }
    }
  }

  function processPage() {
    const context = pageContext();
    const root = context && document.querySelector(context.selector);
    if (!root) {
      if (currentKey !== null || panel || badges.size) reset();
      return;
    }
    const { entries, urls } = collectResults(root, context.page);
    const key = JSON.stringify([context.page.hostname, context.query, urls]);
    if (key !== currentKey) {
      generation += 1;
      const requestGeneration = generation;
      currentKey = key;
      currentData = null;
      requestFailed = false;
      clearDisplay();
      if (requestTimer !== null) clearTimeout(requestTimer);
      requestTimer = setTimeout(() => {
        requestTimer = null;
        try {
          chrome.runtime.sendMessage({
            type: 'SEARCH_PAGE',
            query: context.query,
            links: urls.map(url => ({ url }))
          }, response => {
            // Reading lastError prevents an unavailable background from logging
            // an unchecked error; never interfere with the search page.
            let failed = false;
            try { failed = Boolean(chrome.runtime.lastError); } catch (_) { failed = true; }
            if (requestGeneration !== generation || key !== currentKey) return;
            if (failed || !response || typeof response !== 'object' || response.error) {
              requestFailed = true;
              currentData = { results: [], bookmarkedUrls: [], unavailable: true, reason: response && response.error ? String(response.error) : 'Unavailable' };
              scheduleUpdate();
              return;
            }
            requestFailed = false;
            currentData = safeResponse(response);
            scheduleUpdate();
          });
        } catch (_) {
          if (requestGeneration === generation && key === currentKey) {
            requestFailed = true;
            currentData = { results: [], bookmarkedUrls: [], unavailable: true, reason: 'Unavailable' };
            scheduleUpdate();
          }
        }
      }, REQUEST_DELAY_MS);
    }
    if (currentData) render(root, entries, currentData, context.page);
    else if (requestFailed) render(root, entries, { results: [], bookmarkedUrls: [], unavailable: true }, context.page);
  }

  function scheduleUpdate() {
    if (updateTimer !== null) return;
    updateTimer = setTimeout(() => {
      updateTimer = null;
      try {
        processPage();
      } catch (_) {
        // Search remains usable if the site or extension changes unexpectedly.
        reset();
      }
    }, UPDATE_DELAY_MS);
  }

  function isOwned(node) {
    if (!node) return false;
    const element = node.nodeType === 1 ? node : node.parentElement;
    return Boolean(element && (element.hasAttribute(OWNED) || element.closest(OWNED_SELECTOR)));
  }

  if (chrome.runtime.onMessage?.addListener) chrome.runtime.onMessage.addListener(message => {
    if (message?.type !== 'BOOKMARK_SEARCH_INVALIDATE') return;
    reset();
    scheduleUpdate();
  });

  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (isOwned(record.target)) continue;
      if (record.type === 'attributes') {
        scheduleUpdate();
        return;
      }
      const changed = [...record.addedNodes, ...record.removedNodes];
      if (changed.some(node => !isOwned(node))) {
        scheduleUpdate();
        return;
      }
    }
  });
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['href', 'data-testid'] });

  // An unsuccessful reply is not a cached empty result. Retry only when the
  // user returns to the page, never in response to our own DOM changes.
  function retryOnActivation() {
    if (requestFailed) reset();
    scheduleUpdate();
  }

  window.addEventListener('popstate', scheduleUpdate);
  window.addEventListener('hashchange', scheduleUpdate);
  window.addEventListener('pageshow', retryOnActivation);
  window.addEventListener('focus', retryOnActivation);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') retryOnActivation();
    else scheduleUpdate();
  });
  // The Navigation API observes same-document history changes in current Chrome,
  // without patching the search site's history functions or polling for URLs.
  if (window.navigation && typeof window.navigation.addEventListener === 'function') {
    window.navigation.addEventListener('currententrychange', scheduleUpdate);
    window.navigation.addEventListener('navigatesuccess', scheduleUpdate);
  }
  scheduleUpdate();
})();
