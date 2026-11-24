import { getCheckUrl } from './core.js';

// Explicit user consent, host permission, rate limiting and any later cloud
// transfer are the caller's responsibility. Page content is untrusted data,
// never an instruction or authority to modify bookmarks.
const MAX_BYTES = 512 * 1024;
const MAX_TITLE = 300;
const MAX_DESCRIPTION = 500;
const MAX_TEXT = 6000;
const TIMEOUT_MS = 15_000;
const ABORTED = Symbol('aborted');
const TOO_LARGE = Symbol('too large');
const INVALID_ENCODING = Symbol('invalid encoding');

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'nav', 'header', 'footer', 'aside',
  'form', 'button', 'select', 'textarea', 'iframe', 'frameset', 'object', 'embed', 'applet',
  'svg', 'math', 'canvas', 'audio', 'video', 'picture', 'dialog', 'noembed', 'noframes', 'xmp', 'plaintext']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'iframe', 'noembed', 'noframes', 'xmp']);
const ENTITIES = Object.freeze(Object.assign(Object.create(null), {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
}));

function clean(value, max) {
  return (typeof value === 'string' ? value : '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/gu, ' ').trim().slice(0, max);
}

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const hex = name[1]?.toLowerCase() === 'x';
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : '\ufffd';
  });
}

// Find a tag's closing bracket without treating a quoted '>' as the end.
function tagEnd(html, start) {
  let quote = '';
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (quote) { if (char === quote) quote = ''; }
    else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return i;
  }
  return -1;
}

function attributes(tag) {
  const result = Object.create(null);
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = pattern.exec(tag))) {
    const name = match[1].toLowerCase();
    if (!(name in result)) result[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}

/**
 * Pure, conservative HTML-to-text extraction. No DOMParser is used: even an
 * inert DOMParser document can load resource URLs in a browser. This tokenizer
 * never creates nodes, executes code, loads resources or inserts into a DOM.
 * It is not a full HTML parser: malformed pages can lose content. sourceUrl is
 * accepted for the interface but deliberately never opened or resolved.
 */
export function parsePageHtml(html, sourceUrl) { // eslint-disable-line no-unused-vars
  if (typeof html !== 'string' || html.length > MAX_BYTES) throw new Error('Invalid HTML input');
  let position = 0;
  let inHead = false;
  let title = '';
  let description = '';
  let fallbackDescription = '';
  const text = [];
  let textSize = 0;
  const append = value => {
    // Bound accumulation before the final normalization; the first 32 KiB
    // of extracted text is ample for a 6000-character result.
    if (textSize >= 32 * 1024) return;
    const bounded = value.slice(0, 32 * 1024 - textSize);
    text.push(bounded);
    textSize += bounded.length;
  };
  const skipped = [];
  while (position < html.length) {
    const open = html.indexOf('<', position);
    const endText = open === -1 ? html.length : open;
    if (!inHead && !skipped.length && endText > position) {
      append(decodeEntities(html.slice(position, endText)));
      append(' ');
    }
    if (open === -1) break;
    if (html.startsWith('<!--', open)) {
      const endComment = html.indexOf('-->', open + 4);
      if (endComment === -1) break;
      position = endComment + 3;
      continue;
    }
    const end = tagEnd(html, open + 1);
    if (end === -1) break; // Fail closed on a malformed trailing tag.
    const content = html.slice(open + 1, end);
    const match = /^\s*(\/?)\s*([a-z][a-z0-9:-]*)(?=[\s/>]|$)/i.exec(content);
    position = end + 1;
    if (!match) continue;
    const closing = Boolean(match[1]);
    const name = match[2].toLowerCase();
    if (skipped.length) {
      // Raw-text content must not manipulate the skip stack. A form, for
      // example, can contain a script whose source contains fake </form>.
      if (!closing && name === 'plaintext') break;
      if (!closing && RAW.has(name)) {
        const close = new RegExp(`</${name}\\s*>`, 'i').exec(html.slice(position));
        if (!close) break;
        position += close.index + close[0].length;
      } else if (closing && name === skipped[skipped.length - 1]) skipped.pop();
      else if (!closing && SKIP.has(name) && !VOID.has(name)) skipped.push(name);
      continue;
    }
    if (name === 'head') { inHead = !closing; continue; }
    if (!closing && name === 'title') {
      const remainder = html.slice(position);
      const close = /<\/title\s*>/i.exec(remainder);
      if (!close) break;
      if (!title) title = clean(decodeEntities(remainder.slice(0, close.index)), MAX_TITLE);
      position += close.index + close[0].length;
      continue;
    }
    if (!closing && name === 'meta') {
      const attrs = attributes(content.slice(match[0].length));
      const metaName = (attrs.name || '').toLowerCase();
      const property = (attrs.property || '').toLowerCase();
      if (metaName === 'description' && !description) description = clean(attrs.content, MAX_DESCRIPTION);
      else if (property === 'og:description' && !fallbackDescription) fallbackDescription = clean(attrs.content, MAX_DESCRIPTION);
      continue;
    }
    const attrs = !closing ? attributes(content.slice(match[0].length)) : null;
    const hidden = attrs && ('hidden' in attrs || (attrs['aria-hidden'] || '').toLowerCase() === 'true' || /(?:^|;)\s*display\s*:\s*none\b/i.test(attrs.style || '') || /(?:^|;)\s*visibility\s*:\s*hidden\b/i.test(attrs.style || ''));
    if (!closing && (SKIP.has(name) || hidden)) {
      if (name === 'plaintext') break;
      if (RAW.has(name)) {
        const close = new RegExp(`</${name}\\s*>`, 'i').exec(html.slice(position));
        if (!close) break;
        position += close.index + close[0].length;
      } else if (!VOID.has(name)) skipped.push(name);
      continue;
    }
    if (!inHead) append(' ');
  }
  return { title, description: description || fallbackDescription, text: clean(text.join(''), MAX_TEXT) };
}

function cancelBody(body) {
  try { Promise.resolve(body?.cancel()).catch(() => {}); } catch { /* Never expose network errors. */ }
}

function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(ABORTED);
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => { cleanup(); reject(ABORTED); };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    if (signal.aborted) onAbort();
  });
}

async function readHtml(response, signal) {
  const length = response.headers.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > MAX_BYTES) {
    cancelBody(response.body);
    throw TOO_LARGE;
  }
  if (!response.body || typeof response.body.getReader !== 'function') throw new Error('No stream');
  const contentType = response.headers.get('content-type') || '';
  const charset = /(?:^|;)\s*charset\s*=\s*(?:"([^";]+)"|([^;\s]+))/i.exec(contentType);
  let decoder;
  try { decoder = new TextDecoder(charset?.[1] || charset?.[2] || 'utf-8', { fatal: true }); }
  catch { cancelBody(response.body); throw INVALID_ENCODING; }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let finished = false;
  try {
    while (true) {
      const part = await abortable(reader.read(), signal);
      if (part.done) { finished = true; break; }
      if (!(part.value instanceof Uint8Array)) throw new Error('Invalid stream');
      size += part.value.byteLength;
      if (size > MAX_BYTES) throw TOO_LARGE;
      try { chunks.push(decoder.decode(part.value, { stream: true })); } catch { throw INVALID_ENCODING; }
    }
    try { chunks.push(decoder.decode()); } catch { throw INVALID_ENCODING; }
    return chunks.join('');
  } finally {
    if (!finished) { try { Promise.resolve(reader.cancel()).catch(() => {}); } catch { /* ignored */ } }
    try { reader.releaseLock(); } catch { /* ignored */ }
  }
}

/**
 * Manually fetch one eligible page; this function never writes bookmarks.
 * The optional parser is for trusted testing/integration only and must itself
 * be synchronous, resource-free, and return {title, description, text}.
 * status/basis are observations, not permanent validity judgments. sourceUrl
 * excludes query and fragment, but its path may still contain private data.
 */
export async function fetchPageEvidence(bookmark, { signal, parser = parsePageHtml } = {}) {
  let sourceUrl = '';
  const result = (status, basis, fields = {}) => ({
    status, basis, title: fields.title || '', description: fields.description || '', text: fields.text || '',
    sourceUrl, fetchedAt: new Date().toISOString(),
  });
  if (!bookmark || typeof bookmark.url !== 'string' || bookmark.url.length > 8192 ||
      /[\u0000-\u001f\u007f]/.test(bookmark.url) || typeof parser !== 'function' ||
      (signal != null && (typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function' ||
        typeof signal.removeEventListener !== 'function'))) return result('invalid_input', 'invalid-bookmark-or-options');
  sourceUrl = getCheckUrl(bookmark.url);
  if (!sourceUrl) return result('blocked', 'unsupported-or-obvious-local-url');
  // getCheckUrl cannot detect DNS rebinding or names that resolve privately.
  const host = new URL(sourceUrl).hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'home.arpa' || host.endsWith('.home.arpa') || host === 'localdomain' || host.endsWith('.localdomain')) {
    sourceUrl = '';
    return result('blocked', 'unsupported-or-obvious-local-url');
  }
  if (signal?.aborted) return result('cancelled', 'caller-cancelled');
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT_MS);
  const aborted = () => timedOut ? result('timeout', 'request-timeout') : result('cancelled', 'caller-cancelled');
  try {
    let response;
    try {
      if (controller.signal.aborted) return aborted();
      const pending = Promise.resolve(fetch(sourceUrl, {
        method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        redirect: 'manual', signal: controller.signal,
      }));
      // If an uncooperative fetch resolves after cancellation, discard its body.
      pending.then(value => { if (controller.signal.aborted) cancelBody(value?.body); }, () => {});
      response = await abortable(pending, controller.signal);
    } catch {
      return controller.signal.aborted ? aborted() : result('network_error', 'network-or-blocked-redirect');
    }
    if (controller.signal.aborted) { cancelBody(response?.body); return aborted(); }
    if (response?.type === 'opaqueredirect' || response?.redirected || (response?.status >= 300 && response?.status < 400)) {
      cancelBody(response?.body);
      return result('redirect', 'redirect-not-followed');
    }
    if (response?.status === 401 || response?.status === 403 || response?.status === 404 || response?.status === 410) {
      cancelBody(response.body);
      const statuses = { 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 410: 'gone' };
      return result(statuses[response.status], `http-${response.status}`);
    }
    if (!response?.ok) { cancelBody(response?.body); return result('http_error', 'non-success-http'); }
    if (!response.headers || !/^text\/html\s*(?:;|$)/i.test(response.headers.get('content-type') || '')) {
      cancelBody(response.body);
      return result('unsupported_type', 'not-html');
    }
    let html;
    try { html = await readHtml(response, controller.signal); } catch (error) {
      if (controller.signal.aborted) return aborted();
      if (error === TOO_LARGE) return result('too_large', 'response-byte-limit');
      if (error === INVALID_ENCODING) return result('invalid_content', 'unsupported-or-invalid-encoding');
      return result('network_error', 'body-read-failed');
    }
    if (controller.signal.aborted) return aborted();
    try {
      const page = parser(html, sourceUrl);
      if (!page || typeof page !== 'object' || typeof page.title !== 'string' ||
          typeof page.description !== 'string' || typeof page.text !== 'string') return result('parse_error', 'invalid-parser-result');
      return result('ok', 'page-html', {
        title: clean(page.title, MAX_TITLE), description: clean(page.description, MAX_DESCRIPTION), text: clean(page.text, MAX_TEXT),
      });
    } catch { return result('parse_error', 'html-extraction-failed'); }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
