import { withRetry, sleep } from '../providers/http.js';

export class LlmError extends Error {
  constructor(message, { status, retryable = false, userMessage, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'LlmError';
    this.status = status;
    this.retryable = retryable;
    this.userMessage = userMessage ?? message;
  }
}

/** 从模型输出里取出 JSON：去掉思考过程、代码块标记，必要时截取第一个 {...}。 */
export function extractJson(text) {
  let t = String(text ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    // 继续尝试截取
  }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(t.slice(start, end + 1));
    } catch {
      // 落到下面抛错
    }
  }
  throw new LlmError('模型输出不是合法的 JSON', { userMessage: '大模型返回的格式不对，请重试' });
}

function parseObject(text) {
  try {
    const value = extractJson(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** 兼容 OpenAI Chat Completions 的客户端（天翼对话接口、DeepSeek、通义等都可以）。 */
export class LlmClient {
  constructor({ baseUrl, apiKey, model, fetch: fetchImpl = globalThis.fetch, timeoutMs = 120_000, sleepFn = sleep } = {}) {
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.model = model;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.sleepFn = sleepFn;
    this.jsonMode = true;
  }

  async #post(body) {
    let res;
    try {
      res = await this.fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const timedOut = err?.name === 'TimeoutError';
      throw new LlmError(`llm network error: ${err.message}`, {
        retryable: !timedOut,
        userMessage: timedOut ? '大模型响应超时，请重试' : '连接大模型失败，请检查网络',
        cause: err,
      });
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // 非 JSON 响应
    }
    return { status: res.status, ok: res.ok, json, text };
  }

  async complete(messages, { json = true, temperature = 0.7, maxTokens = 4096 } = {}) {
    const body = { model: this.model, messages, temperature, max_tokens: maxTokens, stream: false };
    if (json && this.jsonMode) body.response_format = { type: 'json_object' };

    const call = async () => {
      const res = await this.#post(body);
      if (res.status === 429 || res.status >= 500) {
        throw new LlmError(`llm HTTP ${res.status}`, {
          status: res.status,
          retryable: true,
          userMessage: res.status === 429 ? '大模型请求太频繁，请稍后重试' : '大模型服务暂时不可用，请稍后重试',
        });
      }
      return res;
    };
    let res = await withRetry(call, { retries: 2, sleepFn: this.sleepFn });

    // 有的模型不支持 response_format，去掉后再试一次
    if (res.status === 400 && body.response_format) {
      this.jsonMode = false;
      delete body.response_format;
      res = await withRetry(call, { retries: 2, sleepFn: this.sleepFn });
    }
    if (!res.ok) {
      const detail = res.json?.error?.message ?? res.json?.message ?? res.text?.slice(0, 200);
      const userMessage =
        res.status === 401
          ? '大模型的 API Key 无效，请在设置里检查'
          : res.status === 403
            ? '账号还没开通这个大模型，请先到控制台开通'
            : `大模型返回错误（HTTP ${res.status}）${detail ? `：${detail}` : ''}`;
      throw new LlmError(`llm HTTP ${res.status}: ${detail}`, { status: res.status, userMessage });
    }
    const content = res.json?.choices?.[0]?.message?.content;
    if (!content) throw new LlmError('llm empty content', { userMessage: '大模型没有返回内容，请重试' });
    return { content, usage: res.json.usage, model: res.json.model ?? this.model };
  }

  /** 要求输出一个 JSON 对象；解析失败或不是对象（数组、null 等）时让模型自己修正一次。 */
  async completeJson(messages, options = {}) {
    const first = await this.complete(messages, options);
    const parsed = parseObject(first.content);
    if (parsed) return { data: parsed, usage: first.usage, model: first.model };
    const repaired = await this.complete(
      [
        ...messages,
        { role: 'assistant', content: first.content },
        { role: 'user', content: '上面的输出不是一个合法的 JSON 对象。请只输出一个 JSON 对象（以 { 开头），不要任何解释，也不要代码块标记。' },
      ],
      { ...options, temperature: 0.2 },
    );
    const data = parseObject(repaired.content);
    if (!data) throw new LlmError('模型输出不是 JSON 对象', { userMessage: '大模型返回的格式不对，请重试' });
    return { data, usage: repaired.usage, model: repaired.model };
  }
}
