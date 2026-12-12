import { LlmClient } from './client.js';
import { directorRevisionMessages, directorStoryboardMessages, styleStoryboardMessages } from './prompts.js';
import { mockDirectorRevision, mockDirectorStoryboard, mockStyleStoryboard } from './mock.js';

/**
 * 编排大脑：有大模型就用大模型，没有就用内置模板。
 * 每次返回 { data, source }，source 记录这份分镜是谁写的（界面上展示）。
 */
export class Orchestrator {
  constructor({ settings, fetch } = {}) {
    this.settings = settings;
    this.fetch = fetch;
    this.clients = new Map();
  }

  /** 同一套配置复用同一个客户端（它会记住"这个模型不支持 response_format"，避免每次多失败一次）。 */
  #client() {
    const cfg = this.settings.llmConfig();
    if (cfg.mode !== 'live') return { client: null, cfg };
    const key = `${cfg.baseUrl}|${cfg.model}|${cfg.apiKey}`;
    if (!this.clients.has(key)) {
      this.clients.clear();
      this.clients.set(key, new LlmClient({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, fetch: this.fetch }));
    }
    return { client: this.clients.get(key), cfg };
  }

  async #run(messages, fallback, { useTemplate = false, temperature = 0.8 } = {}) {
    const { client, cfg } = this.#client();
    if (!client || useTemplate) {
      return { data: fallback(), source: { mode: 'template', reason: useTemplate ? 'manual' : cfg.reason } };
    }
    const startedAt = Date.now();
    const { data, model, usage } = await client.completeJson(messages, { temperature });
    return { data, source: { mode: 'llm', model, usage, elapsedMs: Date.now() - startedAt } };
  }

  directorStoryboard(input, options) {
    return this.#run(directorStoryboardMessages(input), () => mockDirectorStoryboard(input), options);
  }

  directorRevision(args, options) {
    return this.#run(directorRevisionMessages(args), () => mockDirectorRevision(args), { temperature: 0.4, ...options });
  }

  styleStoryboard(input, options) {
    return this.#run(styleStoryboardMessages(input), () => mockStyleStoryboard(input), options);
  }
}
