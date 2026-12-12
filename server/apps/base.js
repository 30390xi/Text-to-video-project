import { AppError, badRequest, conflict } from '../engine/errors.js';
import { activeProvider, estimateCost, fingerprint } from '../engine/generations.js';

/** 两个应用共用的操作：重试镜头、重新拼接、改名、删除。 */
export class BaseService {
  constructor({ store, orchestrator, queue, assembler, settings }) {
    this.store = store;
    this.orchestrator = orchestrator;
    this.queue = queue;
    this.assembler = assembler;
    this.settings = settings;
  }

  requireProject(projectId, app) {
    const project = this.store.require(projectId);
    if (app && project.app !== app) throw badRequest('这个项目不属于当前应用');
    return project;
  }

  /** 把版本里还没开始的镜头放进队列。 */
  enqueueVersionShots(projectId, shotIds) {
    const project = this.store.get(projectId);
    for (const id of shotIds) {
      if (project?.shots[id]?.status === 'waiting') this.queue.enqueue(projectId, id);
    }
  }

  /** 失败的镜头重试：用当前选中的视频模型重新提交（可能刚切换过模型）。 */
  async retryShot(projectId, shotId) {
    const project = this.store.require(projectId);
    const shot = project.shots[shotId];
    if (!shot) throw new AppError('镜头不存在', { status: 404 });
    if (shot.status !== 'failed') throw conflict('只有失败的镜头可以重试');
    const { id: provider } = activeProvider(this.settings);
    await this.store.update(projectId, (p) => {
      const s = p.shots[shotId];
      s.provider = provider;
      s.fingerprint = fingerprint({ provider, prompt: s.prompt, request: s.request });
      s.cost = estimateCost(provider, s.request.duration);
      s.status = 'waiting';
      s.taskId = null;
      s.error = null;
      s.attempts = (s.attempts ?? 1) + 1;
      s.startedAt = null;
      s.submittedAt = null;
      s.finishedAt = null;
      s.phaseNote = null;
    });
    this.queue.enqueue(projectId, shotId);
    await this.assembler.refreshProject(projectId);
    return this.store.get(projectId);
  }

  async reassemble(projectId, versionId) {
    const project = this.store.require(projectId);
    const version = project.versions.find((v) => v.id === versionId);
    if (!version) throw new AppError('版本不存在', { status: 404 });
    await this.assembler.assemble(projectId, versionId, { force: true });
    return this.store.get(projectId);
  }

  async rename(projectId, title) {
    const clean = String(title ?? '').trim().slice(0, 24);
    if (!clean) throw badRequest('名字不能为空');
    await this.store.update(projectId, (p) => {
      p.title = clean;
    });
    return this.store.get(projectId);
  }
}
