import { BaseService } from './base.js';
import { AppError, badRequest, conflict } from '../engine/errors.js';
import { applyRevisionPlan, clampTotal, normalizeDirectorStory, sanitizeEditedStory, text } from '../engine/storyboard.js';
import { buildDirectorPrompt } from '../engine/compose.js';
import { activeProvider, obtainGeneration } from '../engine/generations.js';
import { CAMERA_STYLES, MOODS, RATIOS } from '../engine/presets.js';
import { newId } from '../engine/store.js';

const APP = 'director';

/**
 * 「再来一条」—— 一分钟新手导演
 * 一个点子 → AI 分镜（可改）→ 开拍 Take 1 → 一句导演意见 → 只重拍受影响的镜头 → Take 2 …
 */
export class DirectorService extends BaseService {
  validateInput(body = {}) {
    const idea = text(body.idea, 300);
    if (!idea) throw badRequest('先写下你的点子');
    return {
      idea,
      mood: MOODS.some((m) => m.id === body.mood) ? body.mood : 'warm',
      camera: CAMERA_STYLES.some((c) => c.id === body.camera) ? body.camera : 'auto',
      ratio: RATIOS.some((r) => r.id === body.ratio) ? body.ratio : '16:9',
      duration: clampTotal(body.duration ?? 20),
      extra: text(body.extra, 200),
    };
  }

  async create(body) {
    const input = this.validateInput(body);
    return this.store.create({ app: APP, title: input.idea.slice(0, 16), input, lockedSlots: [] });
  }

  async updateInput(projectId, body) {
    this.requireProject(projectId, APP);
    const input = this.validateInput(body);
    await this.store.update(projectId, (p) => {
      p.input = input;
    });
    return this.store.get(projectId);
  }

  async generateStoryboard(projectId, { useTemplate = false } = {}) {
    const project = this.requireProject(projectId, APP);
    if (project.storyStatus === 'generating') throw conflict('分镜正在生成中，请稍候');
    await this.store.update(projectId, (p) => {
      p.storyStatus = 'generating';
      p.storyError = null;
    });
    try {
      const { data, source } = await this.orchestrator.directorStoryboard(project.input, { useTemplate });
      const story = normalizeDirectorStory(data, { total: project.input.duration });
      await this.store.update(projectId, (p) => {
        p.story = story;
        p.storyStatus = 'ready';
        p.storySource = source;
        p.storyEdited = false;
        p.lockedSlots = [];
        if (!p.versions.length) p.title = story.title || p.title;
      });
    } catch (err) {
      await this.store.update(projectId, (p) => {
        p.storyStatus = p.story ? 'ready' : 'failed';
        p.storyError = err.userMessage ?? err.message;
      });
      throw err;
    }
    return this.store.get(projectId);
  }

  async saveStoryboard(projectId, story) {
    this.requireProject(projectId, APP);
    const clean = sanitizeEditedStory(story, { app: APP });
    await this.store.update(projectId, (p) => {
      p.story = clean;
      p.storyStatus = 'ready';
      p.storyEdited = true;
      p.lockedSlots = (p.lockedSlots ?? []).filter((id) => clean.shots.some((s) => s.id === id));
    });
    return this.store.get(projectId);
  }

  async setLocks(projectId, slotIds = []) {
    this.requireProject(projectId, APP);
    await this.store.update(projectId, (p) => {
      const valid = new Set((p.story?.shots ?? []).map((s) => s.id));
      p.lockedSlots = [...new Set(slotIds)].filter((id) => valid.has(id));
    });
    return this.store.get(projectId);
  }

  /**
   * 生成一个新版本：和已有生成完全相同的镜头自动复用；
   * forceSlots 里的镜头强制重拍；keepMap 里的镜头强制沿用指定的旧视频。
   */
  async #createVersion(projectId, { story, forceSlots = [], keepMap = {}, revisionId = null, parentId = null, note = '' }) {
    const { id: provider, resolution } = activeProvider(this.settings);
    const force = new Set(forceSlots);
    const created = [];
    const versionId = await this.store.update(projectId, (p) => {
      const number = p.versions.length + 1;
      const snapshot = structuredClone(story);
      const slots = snapshot.shots.map((shot) => {
        const keepId = keepMap[shot.id];
        if (keepId && p.shots[keepId]) return { slotId: shot.id, shotId: keepId, reused: true };
        const { generation, reused } = obtainGeneration(p, {
          slot: shot,
          prompt: buildDirectorPrompt(snapshot, shot),
          provider,
          resolution,
          ratio: p.input.ratio,
          force: force.has(shot.id),
        });
        if (!reused) created.push(generation.id);
        return { slotId: shot.id, shotId: generation.id, reused };
      });
      p.versions.push({
        id: `v${number}`,
        number,
        label: `Take ${number}`,
        kind: 'take',
        note,
        createdAt: new Date().toISOString(),
        parentId: parentId ?? p.versions.at(-1)?.id ?? null,
        revisionId,
        story: snapshot,
        slots,
        status: 'generating',
        film: null,
        playlist: false,
        provider,
        resolution,
        ratio: p.input.ratio,
      });
      p.story = structuredClone(story);
      return `v${number}`;
    });
    this.enqueueVersionShots(projectId, created);
    await this.assembler.refreshVersion(projectId, versionId);
    return versionId;
  }

  /** 开拍：按当前分镜出一版。 */
  async startTake(projectId) {
    const project = this.requireProject(projectId, APP);
    if (!project.story) throw badRequest('还没有分镜，先让 AI 写分镜');
    const first = project.versions.length === 0;
    await this.#createVersion(projectId, {
      story: project.story,
      note: first ? '第一版' : project.storyEdited ? '手动修改分镜后重拍' : '按当前分镜重拍',
    });
    return this.store.get(projectId);
  }

  /** 导演意见 → 修改方案（还没开拍，先给导演看）。 */
  async proposeRevision(projectId, { note, baseVersionId, useTemplate = false } = {}) {
    const project = this.requireProject(projectId, APP);
    const cleanNote = text(note, 200);
    if (!cleanNote) throw badRequest('写一句导演意见，比如"只把结尾改得更悬疑"');
    const base = project.versions.find((v) => v.id === baseVersionId) ?? project.versions.at(-1);
    if (!base) throw badRequest('先拍出第一版，再提修改意见');
    const locked = project.lockedSlots ?? [];
    const { data, source } = await this.orchestrator.directorRevision({ story: base.story, note: cleanNote, locked }, { useTemplate });
    const knownShotIds = project.versions.flatMap((v) => v.story.shots.map((s) => s.id));
    const result = applyRevisionPlan(base.story, data, { locked, knownShotIds });
    const revision = {
      id: newId('r'),
      note: cleanNote,
      createdAt: new Date().toISOString(),
      baseVersionId: base.id,
      locked,
      summary: result.summary,
      diff: result.diff,
      warnings: result.warnings,
      globalChanges: result.globalChanges,
      story: result.story,
      status: 'proposed',
      source,
    };
    await this.store.update(projectId, (p) => {
      for (const r of p.revisions) if (r.status === 'proposed') r.status = 'superseded';
      p.revisions.push(revision);
    });
    return this.store.get(projectId);
  }

  /** 按修改方案开拍。overrides: { slotId: 'keep' | 'regenerate' } 让导演手动调整保留/重拍。 */
  async applyRevision(projectId, revisionId, { overrides = {} } = {}) {
    const project = this.requireProject(projectId, APP);
    const revision = project.revisions.find((r) => r.id === revisionId);
    if (!revision) throw new AppError('修改方案不存在', { status: 404 });
    if (revision.status !== 'proposed') throw conflict('这条修改方案已经处理过了');
    const base = project.versions.find((v) => v.id === revision.baseVersionId);
    if (!base) throw new AppError('原版本不存在', { status: 404 });

    const story = structuredClone(revision.story);
    const forceSlots = [];
    const keepMap = {};
    // 原版本里这一镜的视频还能用（成功或还在生成），才能直接沿用
    const reusableBaseShot = (slotId) => {
      const baseSlot = base.slots.find((s) => s.slotId === slotId);
      const status = baseSlot && project.shots[baseSlot.shotId]?.status;
      return status && status !== 'failed' ? baseSlot.shotId : null;
    };
    for (const d of revision.diff) {
      const choice = overrides[d.shotId];
      if (d.status === 'keep') {
        if (choice === 'regenerate') {
          forceSlots.push(d.shotId);
        } else {
          // 方案说"沿用"就一定沿用原视频——即使全局设定变了（比如锁定的镜头），也不重拍、不花额度
          const keepId = reusableBaseShot(d.shotId);
          if (keepId) keepMap[d.shotId] = keepId;
        }
      } else if (d.status === 'update' && choice === 'keep') {
        const keepId = reusableBaseShot(d.shotId);
        const baseShot = base.story.shots.find((s) => s.id === d.shotId);
        const idx = story.shots.findIndex((s) => s.id === d.shotId);
        if (keepId && baseShot && idx >= 0) {
          story.shots[idx] = structuredClone(baseShot);
          keepMap[d.shotId] = keepId;
        }
      }
    }
    const versionId = await this.#createVersion(projectId, {
      story,
      forceSlots,
      keepMap,
      revisionId,
      parentId: base.id,
      note: revision.note,
    });
    await this.store.update(projectId, (p) => {
      const r = p.revisions.find((x) => x.id === revisionId);
      r.status = 'applied';
      r.resultVersionId = versionId;
      r.overrides = overrides;
    });
    return this.store.get(projectId);
  }

  async discardRevision(projectId, revisionId) {
    this.requireProject(projectId, APP);
    await this.store.update(projectId, (p) => {
      const r = p.revisions.find((x) => x.id === revisionId);
      if (r && r.status === 'proposed') r.status = 'discarded';
    });
    return this.store.get(projectId);
  }

  /** 不改分镜，只把某一镜"再来一条"。 */
  async reroll(projectId, versionId, slotId) {
    const project = this.requireProject(projectId, APP);
    const version = project.versions.find((v) => v.id === versionId) ?? project.versions.at(-1);
    if (!version) throw badRequest('还没有可以重拍的版本');
    const shot = version.story.shots.find((s) => s.id === slotId);
    if (!shot) throw new AppError('镜头不存在', { status: 404 });
    const keepMap = Object.fromEntries(version.slots.filter((s) => s.slotId !== slotId).map((s) => [s.slotId, s.shotId]));
    await this.#createVersion(projectId, {
      story: version.story,
      forceSlots: [slotId],
      keepMap,
      parentId: version.id,
      note: `再来一条：${shot.title}`,
    });
    return this.store.get(projectId);
  }
}
