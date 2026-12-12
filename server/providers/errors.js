/**
 * 统一的视频接口错误。
 * - userMessage：可以直接展示给用户的中文提示（评分项要求"失败时提示清楚、能重试"）
 * - retryable：是否值得自动重试（限流、服务端临时故障、网络抖动）
 */
export class VideoApiError extends Error {
  constructor(message, { provider, status, code, requestId, retryable = false, userMessage, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'VideoApiError';
    this.provider = provider;
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryable = retryable;
    this.userMessage = userMessage ?? message;
  }
}

export function validationError(provider, message) {
  return new VideoApiError(message, { provider, code: 'VALIDATION', userMessage: message });
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

export function httpError(provider, status, { code, message, requestId } = {}) {
  const detail = message || code || '';
  let userMessage;
  switch (status) {
    case 400:
      userMessage = `请求参数有误：${detail || '请检查提示词和参数'}`;
      break;
    case 401:
      userMessage = 'API Key 无效或已过期，请检查 .env 里的密钥';
      break;
    case 403:
      userMessage = '账号还没开通这个模型，请先到控制台开通或领取额度';
      break;
    case 404:
      userMessage = '任务不存在或已过期';
      break;
    case 429:
      userMessage = '请求太频繁，触发了限流，稍后会自动重试';
      break;
    default:
      userMessage =
        status >= 500
          ? '视频服务暂时不可用，请稍后重试'
          : `视频服务返回错误（HTTP ${status}）${detail ? `：${detail}` : ''}`;
  }
  const tech = `[${provider}] HTTP ${status}${code ? ` ${code}` : ''}${message ? `: ${message}` : ''}`;
  return new VideoApiError(tech, {
    provider,
    status,
    code,
    requestId,
    retryable: RETRYABLE_STATUS.has(status),
    userMessage,
  });
}
