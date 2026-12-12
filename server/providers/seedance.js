import { requestJson } from './http.js';
import { VideoApiError, httpError, validationError } from './errors.js';
import { normalizeRequest } from './normalize.js';

/**
 * 火山方舟 Seedance 2.5 Flash 适配器（路演用，Key 由主办方路演前提供）
 * 官方文档：https://ark.volcengine.com/region:cn-beijing/docs/seedance-2-5
 *
 * 要点：
 * - 异步任务：POST /contents/generations/tasks 创建 → GET /contents/generations/tasks/{id} 查询
 * - Flash 版支持 480p / 720p，单条 4–30 秒（整数），最多 10 张参考图，图片可传 URL 或 Base64
 * - 使用首尾帧时 ratio 必须为 adaptive
 * - 个人账号并发上限 3；视频链接保存 24 小时
 */
const PROVIDER = 'seedance';
const DEFAULT_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

export const SEEDANCE_CAPABILITIES = Object.freeze({
  id: PROVIDER,
  label: '火山方舟 Seedance 2.5 Flash',
  vendor: '火山方舟',
  minDuration: 4,
  maxDuration: 30,
  integerDuration: true,
  resolutions: ['480p', '720p'],
  ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
  firstFrame: true,
  lastFrame: true,
  referenceImages: 10,
  imageInput: 'url-or-base64',
  maxConcurrency: 3,
  costPerSecond: null, // 按返回的 usage.completion_tokens 计费
  costUnit: 'tokens',
});

const STATUS_MAP = {
  queued: 'queued',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'failed',
  expired: 'failed',
};

export class SeedanceProvider {
  constructor({ apiKey, model, baseUrl, fetch: fetchImpl = globalThis.fetch } = {}) {
    if (!apiKey) {
      throw new VideoApiError('ARK_API_KEY is missing', {
        provider: PROVIDER,
        code: 'NO_API_KEY',
        userMessage: '还没配置火山方舟的 API Key：请在设置里填写主办方提供的 Key，或写进 .env 的 ARK_API_KEY',
      });
    }
    this.id = PROVIDER;
    this.apiKey = apiKey;
    this.model = model || 'doubao-seedance-2-5-flash-261115';
    this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetch = fetchImpl;
    this.capabilities = SEEDANCE_CAPABILITIES;
  }

  authHeaders() {
    return { Authorization: `Bearer ${this.apiKey}` };
  }

  buildSubmitBody(req) {
    const r = normalizeRequest(req, this.capabilities, PROVIDER);
    const usesFrames = Boolean(r.firstFrame || r.lastFrame);
    if (usesFrames && r.referenceImages.length) {
      throw validationError(PROVIDER, '首尾帧和参考图不能同时使用');
    }
    const image = (url, role) => ({ type: 'image_url', image_url: { url }, role });
    const content = [{ type: 'text', text: r.prompt }];
    if (r.firstFrame) content.push(image(r.firstFrame, 'first_frame'));
    if (r.lastFrame) content.push(image(r.lastFrame, 'last_frame'));
    for (const url of r.referenceImages) content.push(image(url, 'reference_image'));

    const body = {
      model: this.model,
      content,
      resolution: r.resolution,
      ratio: usesFrames ? 'adaptive' : r.ratio,
      duration: r.duration,
      generate_audio: r.audio,
      watermark: r.watermark,
    };
    if (r.seed !== undefined) body.seed = r.seed;
    return { body, normalized: r };
  }

  async submit(req) {
    const { body, normalized } = this.buildSubmitBody(req);
    const res = await requestJson(this.fetch, PROVIDER, `${this.baseUrl}/contents/generations/tasks`, {
      method: 'POST',
      headers: this.authHeaders(),
      body,
    });
    const taskId = res.json?.id;
    if (res.ok && taskId) return { taskId, normalized };
    throw this.toError(res);
  }

  async getTask(taskId) {
    const res = await requestJson(this.fetch, PROVIDER, `${this.baseUrl}/contents/generations/tasks/${encodeURIComponent(taskId)}`, {
      headers: this.authHeaders(),
    });
    const j = res.json;
    if (!res.ok || !j?.status) throw this.toError(res);
    const status = STATUS_MAP[j.status] ?? 'unknown';
    let error;
    if (status === 'failed') {
      const fallback = { cancelled: '任务已取消', expired: '任务已过期' }[j.status];
      error = { code: j.error?.code ?? j.status, message: j.error?.message ?? fallback };
    }
    return {
      taskId,
      status,
      videoUrl: status === 'succeeded' ? j.content?.video_url : undefined,
      lastFrameUrl: j.content?.last_frame_url,
      error,
      usage: j.usage,
      raw: j,
    };
  }

  toError(res) {
    const err = res.json?.error ?? {};
    return httpError(PROVIDER, res.status, {
      code: err.code,
      message: err.message ?? (res.json ? undefined : res.text?.slice(0, 200)),
      requestId: res.json?.request_id,
    });
  }
}
