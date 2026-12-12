import { VideoApiError } from './errors.js';

export const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error('aborted'));
      },
      { once: true },
    );
  });

/**
 * 发请求并尽量解析 JSON。网络层错误统一包装成可重试的 VideoApiError（没有 status）。
 * fetchImpl 作为普通函数调用，便于测试时注入假的 fetch。
 */
export async function requestJson(fetchImpl, provider, url, { method = 'GET', headers = {}, body, timeoutMs = 30_000 } = {}) {
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new VideoApiError(`[${provider}] network error: ${err.message}`, {
      provider,
      code: 'NETWORK',
      retryable: true,
      userMessage: '连接视频服务失败，请检查网络后重试',
      cause: err,
    });
  }
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      // 非 JSON 响应（比如网关返回的 HTML），保留 text 供报错使用
    }
  }
  return { status: res.status, ok: res.ok, json, text };
}

/** 指数退避重试。shouldRetry 默认看 err.retryable。 */
export async function withRetry(
  fn,
  { retries = 3, baseDelayMs = 1500, shouldRetry = (err) => Boolean(err?.retryable), onRetry, sleepFn = sleep } = {},
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= retries || !shouldRetry(err)) throw err;
      const delayMs = baseDelayMs * 2 ** attempt;
      onRetry?.(err, attempt + 1, delayMs);
      await sleepFn(delayMs);
    }
  }
}
