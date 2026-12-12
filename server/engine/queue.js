import fs from 'node:fs';
import path from 'node:path';
import { createVideoProvider, PROVIDER_CAPABILITIES } from '../providers/index.js';
import { runGeneration } from './generate.js';
import { ACTIVE_STATUSES } from './generations.js';
import { extractPoster, findFfmpeg, probe } from '../media/ffmpeg.js';

const PHASE_TO_STATUS = {
  submitted: 'queued',
  queued: 'queued',
  running: 'running',
  resumed: 'running',
  unknown: 'running',
  downloading: 'downloading',
};

/**
 * 生成队列：按模型分别限制并发（天翼默认 2、火山方舟个人账号 3），
 * 任务状态实时写回项目（前端通过 SSE 看到每个镜头的进度）。
 * 服务重启后，已提交的任务凭 taskId 接着轮询，不会重复提交、重复扣费。
 */
export class GenerationQueue {
  constructor({ store, settings, dataDir, fetch, onSettled = () => {}, pollIntervalMs, sleepFn, log = console }) {
    this.store = store;
    this.settings = settings;
    this.workDir = path.join(dataDir, 'mock-work');
    this.fetch = fetch;
    this.onSettled = onSettled;
    this.pollIntervalMs = pollIntervalMs;
    this.sleepFn = sleepFn;
    this.log = log;
    this.pending = new Map();
    this.running = new Map();
    this.active = new Set();
    this.controllers = new Map();
    // 项目被删除：取消它正在跑和排队的任务，不再往它的目录里写文件
    store.on('removed', (projectId) => this.#dropProject(projectId));
  }

  #dropProject(projectId) {
    for (const [key, controller] of this.controllers) {
      if (key.startsWith(`${projectId}:`)) controller.abort(new Error('project removed'));
    }
    for (const [provider, list] of this.pending) {
      this.pending.set(
        provider,
        list.filter((job) => {
          if (job.projectId !== projectId) return true;
          this.active.delete(job.key);
          return false;
        }),
      );
    }
  }

  /** 项目已删除时，清掉生成过程中可能被重新创建的目录。 */
  async #cleanupRemoved(projectId) {
    if (this.store.get(projectId)) return false;
    await fs.promises.rm(this.store.dir(projectId), { recursive: true, force: true }).catch(() => {});
    return true;
  }

  limit(providerId) {
    const v = this.settings.values;
    if (providerId === 'xing') return v.xingConcurrency || PROVIDER_CAPABILITIES.xing.maxConcurrency;
    if (providerId === 'seedance') return v.seedanceConcurrency || PROVIDER_CAPABILITIES.seedance.maxConcurrency;
    return PROVIDER_CAPABILITIES[providerId]?.maxConcurrency ?? 2;
  }

  enqueue(projectId, shotId) {
    const key = `${projectId}:${shotId}`;
    if (this.active.has(key)) return;
    const shot = this.store.get(projectId)?.shots[shotId];
    if (!shot) return;
    this.active.add(key);
    const list = this.pending.get(shot.provider) ?? [];
    list.push({ projectId, shotId, key, provider: shot.provider });
    this.pending.set(shot.provider, list);
    this.#pump(shot.provider);
  }

  /** 启动时把没跑完的任务接上。 */
  resumePending() {
    let count = 0;
    for (const project of this.store.all()) {
      for (const shot of Object.values(project.shots)) {
        if (ACTIVE_STATUSES.has(shot.status)) {
          this.enqueue(project.id, shot.id);
          count += 1;
        }
      }
    }
    return count;
  }

  /** 队列里还在等待的位置（前端显示"排在第 N 位"）。 */
  positionOf(projectId, shotId) {
    for (const list of this.pending.values()) {
      const i = list.findIndex((j) => j.projectId === projectId && j.shotId === shotId);
      if (i >= 0) return i + 1;
    }
    return 0;
  }

  idle() {
    return this.active.size === 0;
  }

  #pump(providerId) {
    const list = this.pending.get(providerId) ?? [];
    while (list.length && (this.running.get(providerId) ?? 0) < this.limit(providerId)) {
      const job = list.shift();
      this.running.set(providerId, (this.running.get(providerId) ?? 0) + 1);
      this.#run(job).finally(() => {
        this.running.set(providerId, (this.running.get(providerId) ?? 1) - 1);
        this.active.delete(job.key);
        try {
          this.onSettled(job.projectId, job.shotId);
        } catch (err) {
          this.log.error('[queue] onSettled failed', err);
        }
        this.#pump(providerId);
      });
    }
  }

  async #patch(projectId, shotId, fn) {
    if (!this.store.get(projectId)?.shots[shotId]) return;
    await this.store.update(projectId, (p) => {
      const shot = p.shots[shotId];
      if (shot) fn(shot, p);
    });
  }

  async #run({ projectId, shotId, key }) {
    const shot = this.store.get(projectId)?.shots[shotId];
    if (!shot) return;
    const controller = new AbortController();
    this.controllers.set(key, controller);
    const startedAt = new Date().toISOString();
    await this.#patch(projectId, shotId, (s) => {
      s.status = s.taskId ? 'running' : 'submitting';
      s.startedAt ??= startedAt;
      s.error = null;
    });

    const clipRel = path.join('clips', `${shotId}.mp4`);
    const clipFile = this.store.file(projectId, clipRel);
    try {
      const provider = createVideoProvider(shot.provider, this.settings.values, { fetch: this.fetch, workDir: this.workDir });
      const result = await runGeneration(
        provider,
        { prompt: shot.prompt, ...shot.request },
        {
          taskId: shot.taskId || undefined,
          outputPath: clipFile,
          pollIntervalMs: this.pollIntervalMs,
          sleepFn: this.sleepFn,
          signal: controller.signal,
          onStatus: (st) => this.#onStatus(projectId, shotId, st),
        },
      );
      if (await this.#cleanupRemoved(projectId)) return;

      const clip = { file: clipRel.split(path.sep).join('/'), url: this.store.url(projectId, 'clips', `${shotId}.mp4`) };
      if (await findFfmpeg()) {
        try {
          Object.assign(clip, await probe(clipFile));
          const posterName = `${shotId}.jpg`;
          await fs.promises.mkdir(this.store.file(projectId, 'posters'), { recursive: true });
          await extractPoster(clipFile, this.store.file(projectId, 'posters', posterName), {
            at: Math.min(1, (clip.duration ?? 2) / 3),
          });
          clip.posterUrl = this.store.url(projectId, 'posters', posterName);
        } catch (err) {
          this.log.warn(`[queue] 封面/信息提取失败（不影响使用）：${err.message}`);
        }
      }
      await this.#patch(projectId, shotId, (s) => {
        s.status = 'succeeded';
        s.clip = clip;
        s.finishedAt = new Date().toISOString();
        s.elapsedMs = Date.parse(s.finishedAt) - Date.parse(s.startedAt ?? startedAt);
        s.usage = result.usage ?? null;
        s.actualPrompt = result.actualPrompt ?? null;
        s.phaseNote = null;
      });
    } catch (err) {
      if (controller.signal.aborted || (await this.#cleanupRemoved(projectId))) return;
      this.log.warn(`[queue] 镜头 ${shotId} 生成失败：${err.message}`);
      await this.#patch(projectId, shotId, (s) => {
        s.status = 'failed';
        s.error = { message: err.userMessage ?? err.message, code: err.code ?? null, detail: err.message };
        s.finishedAt = new Date().toISOString();
        s.phaseNote = null;
      });
    } finally {
      this.controllers.delete(key);
      if (!this.store.get(projectId)) await this.#cleanupRemoved(projectId);
    }
  }

  async #onStatus(projectId, shotId, st) {
    const current = this.store.get(projectId)?.shots[shotId];
    if (!current) return;
    if (st.phase === 'retrying') {
      await this.#patch(projectId, shotId, (s) => {
        s.phaseNote = `${st.message}（${Math.round(st.delayMs / 1000)} 秒后第 ${st.attempt} 次重试）`;
      });
      return;
    }
    const status = PHASE_TO_STATUS[st.phase];
    const needsTaskId = st.phase === 'submitted' && current.taskId !== st.taskId;
    if (!needsTaskId && (!status || status === current.status)) return;
    await this.#patch(projectId, shotId, (s) => {
      if (status) s.status = status;
      if (st.phase === 'submitted') {
        s.taskId = st.taskId;
        s.submittedAt = new Date().toISOString();
        if (st.notes?.length) s.notes = st.notes;
      }
      s.phaseNote = null;
    });
  }
}
