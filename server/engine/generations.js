import crypto from 'node:crypto';
import { newId } from './store.js';
import { PROVIDER_CAPABILITIES, isProviderConfigured } from '../providers/index.js';
import { AppError } from './errors.js';

/**
 * "生成"记录：一次视频模型调用对应一条 project.shots[id]。
 * 版本（version）只引用生成记录，所以同一段视频可以被多个版本复用。
 */
export const ACTIVE_STATUSES = new Set(['waiting', 'submitting', 'queued', 'running', 'downloading']);

export function estimateCost(providerId, seconds) {
  const caps = PROVIDER_CAPABILITIES[providerId];
  const tokens = caps?.costPerSecond ? Math.round(seconds * caps.costPerSecond * 10) / 10 : caps?.costPerSecond === 0 ? 0 : null;
  return { seconds, tokens, unit: caps?.costUnit ?? 'Token' };
}

export function fingerprint({ provider, prompt, request }) {
  const key = JSON.stringify([provider, prompt, request.duration, request.ratio, request.resolution, request.audio !== false]);
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

/** 当前设置下用哪个视频模型；没配 Key 时给出清楚的提示。 */
export function activeProvider(settings) {
  const values = settings.values;
  const id = values.videoProvider;
  if (!isProviderConfigured(id, values)) {
    const name = PROVIDER_CAPABILITIES[id]?.label ?? id;
    throw new AppError(`还没配置「${name}」的 API Key，请先在右上角「设置」里填写，或切换到演示模式`, {
      status: 400,
      code: 'PROVIDER_NOT_CONFIGURED',
    });
  }
  return { id, resolution: values.resolution };
}

/**
 * 拿到一段可用的生成：如果已有完全相同（同模型、同提示词、同参数）且成功或进行中的生成，直接复用，
 * 否则新建一条（状态 waiting，等待加入队列）。force=true 时总是新建（"再来一条"）。
 */
export function obtainGeneration(project, { slot, prompt, provider, resolution, ratio, styleId = null, force = false }) {
  const request = { duration: slot.duration, ratio, resolution, audio: true };
  const fp = fingerprint({ provider, prompt, request });
  if (!force) {
    const candidates = Object.values(project.shots)
      .filter((g) => g.fingerprint === fp && (g.status === 'succeeded' || ACTIVE_STATUSES.has(g.status)))
      .sort((a, b) => (a.status === 'succeeded' ? -1 : 0) - (b.status === 'succeeded' ? -1 : 0));
    if (candidates.length) return { generation: candidates[0], reused: true };
  }
  const generation = {
    id: newId('g'),
    slotId: slot.id,
    styleId,
    title: slot.title,
    prompt,
    request,
    provider,
    fingerprint: fp,
    status: 'waiting',
    taskId: null,
    error: null,
    notes: [],
    attempts: 1,
    clip: null,
    cost: estimateCost(provider, slot.duration),
    createdAt: new Date().toISOString(),
    startedAt: null,
    submittedAt: null,
    finishedAt: null,
  };
  project.shots[generation.id] = generation;
  return { generation, reused: false };
}

/** 版本状态：全部成功→拼接/就绪；有进行中→生成中；都结束但有失败→部分完成。 */
export function versionStatus(project, version) {
  const shots = version.slots.map((s) => project.shots[s.shotId]);
  if (shots.every((g) => g?.status === 'succeeded')) {
    return version.film || version.playlist ? 'ready' : 'assembling';
  }
  if (shots.some((g) => g && ACTIVE_STATUSES.has(g.status))) return 'generating';
  return shots.some((g) => g?.status === 'succeeded') ? 'partial' : 'failed';
}

/** "比直接调模型省了什么"的统计。 */
export function computeStats(project) {
  const shots = Object.values(project.shots);
  const succeeded = shots.filter((g) => g.status === 'succeeded');
  const sum = (list, fn) => Math.round(list.reduce((n, x) => n + (fn(x) || 0), 0) * 10) / 10;
  let reusedSlots = 0;
  let reusedSeconds = 0;
  let reusedTokens = 0;
  for (const v of project.versions) {
    for (const slot of v.slots) {
      if (!slot.reused) continue;
      const g = project.shots[slot.shotId];
      reusedSlots += 1;
      reusedSeconds += g?.request.duration ?? 0;
      reusedTokens += g?.cost?.tokens ?? 0;
    }
  }
  return {
    versions: project.versions.length,
    shotsGenerated: succeeded.length,
    shotsFailed: shots.filter((g) => g.status === 'failed').length,
    shotsActive: shots.filter((g) => ACTIVE_STATUSES.has(g.status)).length,
    secondsGenerated: sum(succeeded, (g) => g.request.duration),
    tokensSpent: sum(succeeded, (g) => g.cost?.tokens),
    shotsReused: reusedSlots,
    secondsReused: Math.round(reusedSeconds * 10) / 10,
    tokensSaved: Math.round(reusedTokens * 10) / 10,
    promptChars: sum(shots, (g) => [...(g.prompt ?? '')].length),
  };
}
