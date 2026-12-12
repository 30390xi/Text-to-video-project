/** 0:07 / 1:05 */
export function clock(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 1 分 23 秒 */
export function elapsed(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 60) return `${s} 秒`;
  return `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, '0')} 秒`;
}

export function since(iso, now = Date.now()) {
  if (!iso) return '';
  const diff = Math.max(0, now - Date.parse(iso));
  const m = Math.floor(diff / 60_000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} 天前`;
  return new Date(iso).toLocaleDateString('zh-CN');
}

export function num(value, digits = 1) {
  const n = Number(value) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(digits);
}

export const SHOT_STATUS = {
  waiting: { label: '排队中', tone: 'muted' },
  submitting: { label: '提交中', tone: 'info' },
  queued: { label: '已提交，等待生成', tone: 'info' },
  running: { label: '生成中', tone: 'accent' },
  downloading: { label: '下载中', tone: 'accent' },
  succeeded: { label: '完成', tone: 'ok' },
  failed: { label: '失败', tone: 'danger' },
};

export const VERSION_STATUS = {
  generating: { label: '生成中', tone: 'accent' },
  assembling: { label: '拼接成片中', tone: 'info' },
  ready: { label: '已出片', tone: 'ok' },
  partial: { label: '部分镜头失败', tone: 'warn' },
  failed: { label: '生成失败', tone: 'danger' },
};

export const ACTIVE = new Set(['waiting', 'submitting', 'queued', 'running', 'downloading']);

/** 估算：直接调模型时一条成片大概要写的提示词字数（用于价值对比，取每镜 120 字）。 */
export const MANUAL_PROMPT_CHARS_PER_SHOT = 120;

export function costText(cost) {
  if (!cost) return '';
  if (cost.tokens === 0) return '演示模式，不消耗额度';
  if (cost.tokens == null) return `${num(cost.seconds)} 秒视频`;
  return `${num(cost.seconds)} 秒 · 约 ${num(cost.tokens)} ${cost.unit ?? 'Token'}`;
}
