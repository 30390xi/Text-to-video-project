import { validationError } from './errors.js';

/**
 * 把业务层的生成请求规整成某个模型能接受的参数。
 * 时长超出范围时自动收敛，并在 notes 里说明（界面上可以提示用户）。
 *
 * 请求字段：
 *   prompt, duration(秒), resolution('480p'|'720p'), ratio('16:9'...),
 *   firstFrame, lastFrame, referenceImages[], audio, watermark, promptExtend, seed
 */
export function normalizeRequest(req = {}, caps, provider) {
  const prompt = String(req.prompt ?? '').trim();
  if (!prompt) throw validationError(provider, '提示词不能为空');

  const notes = [];
  const wanted = req.duration === undefined ? caps.minDuration : Number(req.duration);
  if (!Number.isFinite(wanted)) throw validationError(provider, `时长必须是数字，收到：${req.duration}`);
  const clamped = Math.min(caps.maxDuration, Math.max(caps.minDuration, wanted));
  const duration = caps.integerDuration ? Math.round(clamped) : clamped;
  if (clamped !== wanted) {
    notes.push(`时长 ${wanted} 秒超出 ${caps.label} 支持的 ${caps.minDuration}–${caps.maxDuration} 秒，已改为 ${duration} 秒`);
  } else if (duration !== wanted) {
    notes.push(`${caps.label} 只支持整数秒，时长已从 ${wanted} 秒改为 ${duration} 秒`);
  }

  const resolution = String(req.resolution ?? '480p').toLowerCase();
  if (!caps.resolutions.includes(resolution)) {
    throw validationError(provider, `${caps.label} 不支持 ${resolution}，可选：${caps.resolutions.join(' / ')}`);
  }

  const ratio = req.ratio ?? '16:9';
  if (!caps.ratios.includes(ratio)) {
    throw validationError(provider, `${caps.label} 不支持画面比例 ${ratio}，可选：${caps.ratios.join(' / ')}`);
  }

  const referenceImages = req.referenceImages ?? [];
  if (referenceImages.length > caps.referenceImages) {
    throw validationError(
      provider,
      caps.referenceImages ? `${caps.label} 参考图最多 ${caps.referenceImages} 张` : `${caps.label} 不支持参考图`,
    );
  }

  if (req.seed !== undefined && !Number.isInteger(req.seed)) {
    throw validationError(provider, 'seed 必须是整数');
  }

  return {
    prompt,
    duration,
    resolution,
    ratio,
    firstFrame: req.firstFrame || undefined,
    lastFrame: req.lastFrame || undefined,
    referenceImages,
    audio: req.audio ?? true,
    watermark: req.watermark ?? false,
    // 我们自己会编排好每个镜头的提示词，默认关闭平台的"智能改写"（它还会增加耗时）
    promptExtend: req.promptExtend ?? false,
    seed: req.seed,
    notes,
  };
}
