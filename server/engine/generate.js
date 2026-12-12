import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { VideoApiError } from '../providers/errors.js';
import { sleep, withRetry } from '../providers/http.js';

/**
 * 跑完一个视频生成任务：提交（或接着轮询已有任务）→ 轮询到结束 → 立刻下载到本地。
 * 两家返回的视频链接都会过期，所以拿到就下载。
 *
 * onStatus 会收到 { phase, taskId, elapsedMs, ... }，phase 取值：
 *   retrying / submitted / resumed / queued / running / unknown / downloading
 * 'submitted' 时请把 taskId 存下来（服务重启后可以用 taskId 接着轮询，不会重复扣费）。
 */
export async function runGeneration(
  provider,
  request,
  {
    taskId: resumeTaskId,
    outputPath,
    onStatus = () => {},
    pollIntervalMs = 4000,
    maxPollIntervalMs = 10_000,
    timeoutMs = 15 * 60_000,
    signal,
    sleepFn = sleep,
  } = {},
) {
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  const pause = (ms) => sleepFn(ms, signal);

  let taskId = resumeTaskId;
  if (taskId) {
    await onStatus({ phase: 'resumed', taskId, elapsedMs: elapsed() });
  } else {
    const submitted = await withRetry(() => provider.submit(request), {
      retries: 2,
      // 只在服务端明确返回 429/5xx 时重新提交；网络超时可能已经建了任务，重提会重复扣费
      shouldRetry: (err) => err.retryable && err.status !== undefined,
      sleepFn: pause,
      onRetry: (err, attempt, delayMs) => onStatus({ phase: 'retrying', attempt, delayMs, message: err.userMessage }),
    });
    taskId = submitted.taskId;
    await onStatus({ phase: 'submitted', taskId, notes: submitted.normalized?.notes ?? [], elapsedMs: elapsed() });
  }

  let interval = pollIntervalMs;
  let unknownStreak = 0;
  for (;;) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted');
    if (elapsed() > timeoutMs) {
      throw new VideoApiError(`[${provider.id}] task ${taskId} timed out`, {
        provider: provider.id,
        code: 'TIMEOUT',
        userMessage: `等了 ${Math.round(timeoutMs / 60_000)} 分钟还没生成完，可以稍后重试`,
      });
    }
    await pause(interval);
    interval = Math.min(maxPollIntervalMs, Math.round(interval * 1.25));

    const task = await withRetry(() => provider.getTask(taskId), { retries: 4, sleepFn: pause });
    if (task.status !== 'succeeded' && task.status !== 'failed') {
      await onStatus({ phase: task.status, taskId, elapsedMs: elapsed() });
    }

    if (task.status === 'succeeded') {
      await onStatus({ phase: 'downloading', taskId, elapsedMs: elapsed() });
      // 已被取消（比如项目被删除）就不再写文件
      if (signal?.aborted) throw signal.reason ?? new Error('aborted');
      if (outputPath) {
        if (task.localFile) {
          await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
          await fs.promises.copyFile(task.localFile, outputPath);
        } else if (task.videoUrl) {
          await withRetry(() => downloadFile(provider.fetch ?? globalThis.fetch, task.videoUrl, outputPath, signal), {
            retries: 2,
            sleepFn: pause,
          });
        } else {
          throw new VideoApiError(`[${provider.id}] task ${taskId} succeeded without video url`, {
            provider: provider.id,
            code: 'NO_VIDEO_URL',
            userMessage: '生成成功但没有拿到视频地址，请重试',
          });
        }
      }
      return {
        taskId,
        filePath: outputPath,
        videoUrl: task.videoUrl,
        lastFrameUrl: task.lastFrameUrl,
        actualPrompt: task.actualPrompt,
        usage: task.usage,
        elapsedMs: elapsed(),
      };
    }

    if (task.status === 'failed') {
      const reason = task.error?.message || task.error?.code || '未知原因';
      throw new VideoApiError(`[${provider.id}] task ${taskId} failed: ${reason}`, {
        provider: provider.id,
        code: task.error?.code,
        userMessage: `视频生成失败：${reason}`,
      });
    }

    unknownStreak = task.status === 'unknown' ? unknownStreak + 1 : 0;
    if (unknownStreak >= 5) {
      throw new VideoApiError(`[${provider.id}] task ${taskId} unknown`, {
        provider: provider.id,
        code: 'UNKNOWN_TASK',
        userMessage: '查不到这个任务，可能已过期，请重新生成',
      });
    }
  }
}

export async function downloadFile(fetchImpl, url, outputPath, signal) {
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  const timeout = AbortSignal.timeout(5 * 60_000);
  let res;
  try {
    res = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (err) {
    throw new VideoApiError(`download failed: ${err.message}`, {
      code: 'DOWNLOAD',
      retryable: true,
      userMessage: '视频下载失败，请检查网络后重试',
      cause: err,
    });
  }
  if (!res.ok || !res.body) {
    throw new VideoApiError(`download failed: HTTP ${res.status}`, {
      status: res.status,
      code: 'DOWNLOAD',
      retryable: res.status === 429 || res.status >= 500,
      userMessage: res.status === 403 ? '视频链接已过期，请重新生成' : '视频下载失败，请重试',
    });
  }
  const tmp = `${outputPath}.part`;
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
  await fs.promises.rename(tmp, outputPath);
}
