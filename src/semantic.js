// Optional, stateless OpenAI-compatible embeddings client and local ranking.
// The caller must obtain consent and host permission before calling embedTexts.
// Both bookmark text used for indexing and search queries are sent to the
// configured service; only ranking an already obtained vector is local.
import { classifyProviderError, validateProvider } from './ai.js';

export const SEMANTIC_LIMITS = Object.freeze({
  batchSize: 32,
  textLength: 8192, // JavaScript UTF-16 code units per text
  requestBytes: 256 * 1024,
  responseBytes: 8 * 1024 * 1024,
  dimensions: 8192,
  records: 100_000,
});

const TIMEOUT_MS = 30_000;
const ABORTED = Symbol('aborted');
const TOO_LARGE = Symbol('response too large');

function validSignal(signal) {
  return signal == null || (typeof signal.aborted === 'boolean' &&
    typeof signal.addEventListener === 'function' && typeof signal.removeEventListener === 'function');
}

function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(ABORTED);
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => { cleanup(); reject(ABORTED); };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => { cleanup(); resolve(value); },
      (error) => { cleanup(); reject(error); },
    );
    if (signal.aborted) onAbort();
  });
}

async function readResponse(response, signal) {
  const length = response.headers?.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > SEMANTIC_LIMITS.responseBytes) {
    try { Promise.resolve(response.body?.cancel()).catch(() => {}); } catch { /* ignored */ }
    throw TOO_LARGE;
  }
  if (!response.body || typeof response.body.getReader !== 'function') throw new Error('missing body');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let finished = false;
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) { finished = true; break; }
      if (!(value instanceof Uint8Array)) throw new Error('invalid body');
      size += value.byteLength;
      if (size > SEMANTIC_LIMITS.responseBytes) throw TOO_LARGE;
      chunks.push(value);
    }
  } finally {
    if (!finished) {
      try { Promise.resolve(reader.cancel()).catch(() => {}); } catch { /* ignored */ }
    }
    try { reader.releaseLock(); } catch { /* ignored */ }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

// Require ordinary number arrays with at least one nonzero value. Return the
// largest magnitude for stable normalization even for extreme finite values.
function vectorScale(vector, expectedDimension) {
  if (!Array.isArray(vector) || vector.length < 1 || vector.length > SEMANTIC_LIMITS.dimensions ||
      (expectedDimension !== undefined && vector.length !== expectedDimension)) {
    throw new Error('向量维度无效');
  }
  let scale = 0;
  for (const value of vector) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('向量值无效');
    scale = Math.max(scale, Math.abs(value));
  }
  if (scale === 0) throw new Error('零向量无效');
  return scale;
}

function parseEmbeddings(text, count) {
  let envelope;
  try { envelope = JSON.parse(text); } catch { throw new Error('嵌入响应不是有效的 JSON'); }
  const entries = envelope?.data;
  if (!Array.isArray(entries) || entries.length !== count) throw new Error('嵌入响应格式无效');
  const vectors = new Array(count);
  let dimension;
  for (const item of entries) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        !Number.isInteger(item.index) || item.index < 0 || item.index >= count || vectors[item.index] !== undefined) {
      throw new Error('嵌入响应索引无效');
    }
    try { vectorScale(item.embedding, dimension); } catch { throw new Error('嵌入响应向量无效'); }
    dimension ??= item.embedding.length;
    vectors[item.index] = item.embedding.slice();
  }
  return vectors;
}

/**
 * Send an explicitly selected batch of texts to the configured embeddings
 * endpoint. Returns number arrays in the same order as texts, regardless of
 * response order. No service request is made until this function is called.
 */
export async function embedTexts({ baseUrl, model, apiKey, texts, signal } = {}) {
  const provider = validateProvider({ baseUrl, model, apiKey });
  if (!Array.isArray(texts) || texts.length < 1 || texts.length > SEMANTIC_LIMITS.batchSize) {
    throw new Error('嵌入文本数量无效');
  }
  const safeTexts = [];
  for (const text of texts) {
    if (typeof text !== 'string' || !text.trim() || text.length > SEMANTIC_LIMITS.textLength ||
        (apiKey && text.includes(apiKey))) throw new Error('嵌入文本无效');
    safeTexts.push(text);
  }
  if (!validSignal(signal)) throw new Error('取消信号无效');
  if (signal?.aborted) throw new Error('嵌入请求已取消');
  const body = JSON.stringify({ model: provider.model, input: safeTexts });
  if (new TextEncoder().encode(body).byteLength > SEMANTIC_LIMITS.requestBytes) throw new Error('嵌入请求过大');

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  if (signal?.aborted) controller.abort();
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT_MS);
  const abortError = () => {
    const error = new Error(timedOut ? '嵌入请求超时' : '嵌入请求已取消');
    error.code = timedOut ? 'timeout' : 'cancelled';
    return error;
  };
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    let response;
    try {
      if (controller.signal.aborted) throw ABORTED;
      response = await abortable(fetch(`${provider.baseUrl}/embeddings`, {
        method: 'POST', headers, body, credentials: 'omit', redirect: 'error', signal: controller.signal,
      }), controller.signal);
    } catch {
      if (controller.signal.aborted) throw abortError();
      const error = new Error('嵌入网络请求失败');
      error.code = 'network';
      throw error;
    }
    if (controller.signal.aborted) throw abortError();
    if (!response?.ok) {
      try { Promise.resolve(response?.body?.cancel()).catch(() => {}); } catch { /* ignored */ }
      const status = Number.isInteger(response?.status) && response.status >= 100 && response.status <= 599
        ? ` (${response.status})` : '';
      const error = new Error(`嵌入服务请求失败${status}`);
      error.code = classifyProviderError(error);
      throw error;
    }
    let text;
    try { text = await readResponse(response, controller.signal); } catch (readError) {
      if (controller.signal.aborted) throw abortError();
      if (readError === TOO_LARGE) {
        const tooLarge = new Error('嵌入响应过大');
        tooLarge.code = 'invalid-results';
        throw tooLarge;
      }
      const unreadable = new Error('无法读取嵌入响应');
      unreadable.code = 'invalid-results';
      throw unreadable;
    }
    if (controller.signal.aborted) throw abortError();
    try { return parseEmbeddings(text, safeTexts.length); }
    catch (error) {
      error.code = classifyProviderError(error);
      throw error;
    }
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

function normalizeVector(vector, expectedDimension) {
  const scale = vectorScale(vector, expectedDimension);
  // Dividing by the maximum component first prevents overflow/underflow in
  // the norm even for Number.MAX_VALUE and Number.MIN_VALUE.
  let sum = 0;
  for (const value of vector) sum += (value / scale) ** 2;
  const norm = Math.sqrt(sum);
  return vector.map((value) => (value / scale) / norm);
}

/**
 * Rank records containing { vector: number[] }. Returns only { index, score },
 * where index refers to the supplied records array; callers choose what other
 * fields to expose. Rejects invalid, zero or dimension-mismatched vectors.
 * Ranking is local, but the query vector must first come from an embeddings
 * model compatible with the same model used for the stored vectors.
 */
export function rankSemantic(queryVector, records, limit = 20) {
  const query = normalizeVector(queryVector);
  if (!Array.isArray(records) || records.length > SEMANTIC_LIMITS.records ||
      !Number.isSafeInteger(limit) || limit < 1) throw new Error('语义检索参数无效');
  const ranked = [];
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('语义检索记录无效');
    const vector = normalizeVector(record.vector, query.length);
    let score = 0;
    for (let i = 0; i < query.length; i++) score += query[i] * vector[i];
    // Floating-point roundoff can put cosine just outside its mathematical range.
    ranked.push({ index, score: Math.max(-1, Math.min(1, score)) });
  }
  ranked.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return ranked.slice(0, limit);
}
