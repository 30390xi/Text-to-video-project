import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { normalizeRequest } from './normalize.js';
import { findFfmpeg, frameSize, renderMockClip } from '../media/ffmpeg.js';

/**
 * 演示模式：不调用真实接口、不消耗额度，用本地生成的占位视频走完整个流程。
 * 用于开发调试和离线排练；界面上会明确标注"演示模式"。
 */
export const MOCK_CAPABILITIES = Object.freeze({
  id: 'mock',
  label: '演示模式（不调用真实接口）',
  vendor: '本地模拟',
  minDuration: 3,
  maxDuration: 15,
  integerDuration: false,
  resolutions: ['480p', '720p'],
  ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
  firstFrame: false,
  lastFrame: false,
  referenceImages: 0,
  imageInput: 'none',
  maxConcurrency: 3,
  costPerSecond: 0,
  costUnit: 'Token',
});

const SAMPLE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'mock');
// 放在模块级，切换设置重建 provider 时任务不会丢
const tasks = new Map();

export function hashText(text) {
  let h = 2166136261;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class MockVideoProvider {
  constructor({ speed = 1, workDir } = {}) {
    this.id = 'mock';
    this.capabilities = MOCK_CAPABILITIES;
    this.speed = Math.max(0.1, Number(speed) || 1);
    this.workDir = workDir;
  }

  buildSubmitBody(req) {
    const r = normalizeRequest(req, this.capabilities, 'mock');
    return { body: { prompt: r.prompt, duration: r.duration, ratio: r.ratio, resolution: r.resolution }, normalized: r };
  }

  async submit(req) {
    const { normalized } = this.buildSubmitBody(req);
    const taskId = `mock-${crypto.randomUUID().slice(0, 8)}`;
    const task = {
      id: taskId,
      createdAt: Date.now(),
      totalMs: Math.round((5000 + normalized.duration * 800) / this.speed),
      normalized,
      file: path.join(this.workDir, `${taskId}.mp4`),
      rendered: false,
      error: null,
      // 提示词里带"模拟失败"可以演示失败提示与重试
      shouldFail: normalized.prompt.includes('模拟失败'),
    };
    tasks.set(taskId, task);
    this.#render(task).catch((err) => {
      task.error = err;
    });
    return { taskId, normalized };
  }

  async #render(task) {
    const seed = hashText(task.normalized.prompt);
    const { width, height } = frameSize(task.normalized.ratio, task.normalized.resolution);
    await fs.promises.mkdir(this.workDir, { recursive: true });
    if (await findFfmpeg()) {
      await renderMockClip({ output: task.file, duration: task.normalized.duration, width, height, seed });
    } else {
      const samples = (await fs.promises.readdir(SAMPLE_DIR)).filter((f) => f.endsWith('.mp4')).sort();
      await fs.promises.copyFile(path.join(SAMPLE_DIR, samples[seed % samples.length]), task.file);
    }
    task.rendered = true;
  }

  async getTask(taskId) {
    const task = tasks.get(taskId);
    if (!task) {
      return { taskId, status: 'failed', error: { code: 'MOCK_LOST', message: '演示任务已失效（服务重启过），请重试' } };
    }
    if (task.error) return { taskId, status: 'failed', error: { code: 'MOCK_RENDER', message: task.error.message } };
    const elapsed = Date.now() - task.createdAt;
    if (elapsed < task.totalMs * 0.2) return { taskId, status: 'queued' };
    if (elapsed < task.totalMs || !task.rendered) return { taskId, status: 'running' };
    if (task.shouldFail) {
      return { taskId, status: 'failed', error: { code: 'MOCK_FAIL', message: '这是演示用的模拟失败' } };
    }
    return {
      taskId,
      status: 'succeeded',
      localFile: task.file,
      actualPrompt: task.normalized.prompt,
      usage: { output_video_duration: task.normalized.duration },
    };
  }
}
