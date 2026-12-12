import { requestJson } from './http.js';
import { VideoApiError, httpError, validationError } from './errors.js';
import { normalizeRequest } from './normalize.js';

/**
 * 天翼 AI Xing-Video2.0 适配器
 * 官方文档：https://www.teleai.com.cn/doc/Im4Zp3LRtbMvyY8RiuUY/dRRAI3tnr4szrwlEF3bn
 *
 * 要点：
 * - 异步任务：POST video-synthesis 提交 → GET /v1/tasks/{task_id} 轮询（没有回调）
 * - model 必须填 "Xing-Video2.1"（产品名是 2.0）
 * - 参数错误会以 HTTP 200 + code 10903 返回，不能只看 HTTP 状态码
 * - 结果里的 video_url 是带签名的相对路径，要拼上 /aipaas-file/lm 前缀，且是临时链接
 */
const PROVIDER = 'xing';
const DEFAULT_BASE_URL = 'https://api-maas.teleai.com.cn';
const FILE_PATH_PREFIX = '/aipaas-file/lm';

export const XING_CAPABILITIES = Object.freeze({
  id: PROVIDER,
  label: '天翼 Xing-Video2.0',
  vendor: '天翼 AI',
  minDuration: 5,
  maxDuration: 15,
  integerDuration: false,
  resolutions: ['480p', '720p'],
  ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
  firstFrame: true,
  lastFrame: true,
  referenceImages: 0,
  imageInput: 'public-url',
  // 文档没写并发上限，保守取 2；超限时接口返回 429，会自动退避重试
  maxConcurrency: 2,
  // 计费：输出视频秒数 × 1.5 Token
  costPerSecond: 1.5,
  costUnit: 'Token',
});

const STATUS_MAP = {
  PENDING: 'queued',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  UNKNOWN: 'unknown',
};

export class XingVideoProvider {
  constructor({ apiKey, model, baseUrl, fetch: fetchImpl = globalThis.fetch } = {}) {
    if (!apiKey) {
      throw new VideoApiError('TELEAI_API_KEY is missing', {
        provider: PROVIDER,
        code: 'NO_API_KEY',
        userMessage: '还没配置天翼 AI 的 API Key：请在设置里填写，或写进 .env 的 TELEAI_API_KEY',
      });
    }
    this.id = PROVIDER;
    this.apiKey = apiKey;
    this.model = model || 'Xing-Video2.1';
    this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetch = fetchImpl;
    this.capabilities = XING_CAPABILITIES;
  }

  authHeaders() {
    return { Authorization: `Bearer ${this.apiKey}` };
  }

  buildSubmitBody(req) {
    const r = normalizeRequest(req, this.capabilities, PROVIDER);
    for (const [label, url] of [
      ['首帧', r.firstFrame],
      ['尾帧', r.lastFrame],
    ]) {
      if (url && !/^https?:\/\//i.test(url)) {
        throw validationError(PROVIDER, `天翼接口的${label}图片只支持公网可访问的 http(s) 地址`);
      }
    }
    const media = [];
    if (r.firstFrame) media.push({ type: 'first_frame', url: r.firstFrame });
    if (r.lastFrame) media.push({ type: 'last_frame', url: r.lastFrame });

    const input = { prompt: r.prompt };
    if (media.length) input.media = media;

    const parameters = {
      resolution: r.resolution.toUpperCase(), // 接口要求 480P / 720P
      duration: r.duration,
      prompt_extend: r.promptExtend,
      watermark: r.watermark,
      audio: r.audio,
    };
    // 画面比例只对文生视频生效，图生视频由首帧图自动适配
    if (!media.length) parameters.ratio = r.ratio;
    if (r.seed !== undefined) parameters.seed = r.seed;

    return { body: { model: this.model, input, parameters }, normalized: r };
  }

  async submit(req) {
    const { body, normalized } = this.buildSubmitBody(req);
    const res = await requestJson(this.fetch, PROVIDER, `${this.baseUrl}/v1/services/aigc/video-generation/video-synthesis`, {
      method: 'POST',
      headers: this.authHeaders(),
      body,
    });
    const taskId = res.json?.output?.task_id;
    if (res.ok && taskId) return { taskId, normalized, requestId: res.json.request_id };
    throw this.toError(res);
  }

  async getTask(taskId) {
    const res = await requestJson(this.fetch, PROVIDER, `${this.baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
      headers: this.authHeaders(),
    });
    const out = res.json?.output;
    if (!res.ok || !out?.task_status) throw this.toError(res);
    const status = STATUS_MAP[out.task_status] ?? 'unknown';
    return {
      taskId,
      status,
      videoUrl: status === 'succeeded' ? this.resolveVideoUrl(out.video_url) : undefined,
      error:
        status === 'failed'
          ? { code: out.code ?? res.json.code, message: out.message ?? res.json.message }
          : undefined,
      actualPrompt: out.actual_prompt,
      usage: res.json.usage,
      raw: res.json,
    };
  }

  /** video_url 是相对路径时拼上文件服务前缀；不改动路径和签名参数。 */
  resolveVideoUrl(videoUrl) {
    if (!videoUrl) return undefined;
    if (/^https?:\/\//i.test(videoUrl)) return videoUrl;
    const p = videoUrl.startsWith('/') ? videoUrl : `/${videoUrl}`;
    return p.startsWith(`${FILE_PATH_PREFIX}/`) ? `${this.baseUrl}${p}` : `${this.baseUrl}${FILE_PATH_PREFIX}${p}`;
  }

  toError(res) {
    const j = res.json ?? {};
    const code = j.output?.code ?? j.code;
    const message = j.output?.message ?? j.message ?? (res.json ? undefined : res.text?.slice(0, 200));
    if (res.status === 200) {
      // 业务错误（如 10903 参数错误）和网关错误（990003/990004）也以 HTTP 200 返回
      return new VideoApiError(`[${PROVIDER}] business error ${code}: ${message}`, {
        provider: PROVIDER,
        status: 200,
        code,
        requestId: j.request_id,
        retryable: false,
        userMessage: `请求被拒绝：${message ?? code ?? '未知错误'}`,
      });
    }
    return httpError(PROVIDER, res.status, { code, message, requestId: j.request_id });
  }
}
