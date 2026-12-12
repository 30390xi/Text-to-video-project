import { BaseService } from './base.js';
import { badRequest, conflict } from '../engine/errors.js';
import { clampTotal, normalizeStyleStory, sanitizeEditedStory, text } from '../engine/storyboard.js';
import { buildStylePrompt } from '../engine/compose.js';
import { activeProvider, obtainGeneration } from '../engine/generations.js';
import { RATIOS } from '../engine/presets.js';
import { customStyle, findStyle } from '../engine/styles.js';
import { newId } from '../engine/store.js';

const APP = 'style-lab';

/**
 * 「百变片场」—— 风格变装实验室
 * 一个场景 → 与画风无关的分镜（角色特征、事件顺序是不变量）→ 关键镜头多风格试镜 →
 * 选中的风格拍整片（试镜镜头直接复用）→ 对比墙 / 导出并排对比视频
 */
export class StyleLabService extends BaseService {
  validateInput(body = {}) {
    const scene = text(body.scene, 300);
    if (!scene) throw badRequest('先写一个场景或小故事');
    return {
      scene,
      ratio: RATIOS.some((r) => r.id === body.ratio) ? body.ratio : '16:9',
      duration: clampTotal(body.duration ?? 15),
      extra: text(body.extra, 200),
    };
  }

  async create(body) {
    const input = this.validateInput(body);
    return this.store.create({ app: APP, title: input.scene.slice(0, 16), input, styleTests: [], customStyles: [] });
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
      const { data, source } = await this.orchestrator.styleStoryboard(project.input, { useTemplate });
      const story = normalizeStyleStory(data, { total: project.input.duration });
      await this.store.update(projectId, (p) => {
        p.story = story;
        p.storyStatus = 'ready';
        p.storySource = source;
        p.storyEdited = false;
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
    });
    return this.store.get(projectId);
  }

  /** 新增一种自定义风格（存进项目，之后可以像预设风格一样选择）。 */
  async addCustomStyle(projectId, { name, description } = {}) {
    this.requireProject(projectId, APP);
    if (!text(description, 120)) throw badRequest('写一句画风描述，比如：敦煌壁画风格，矿物颜料，飞天飘带');
    const style = customStyle(name, description);
    await this.store.update(projectId, (p) => {
      p.customStyles ??= [];
      if (!p.customStyles.some((s) => s.id === style.id)) p.customStyles.push(style);
    });
    return this.store.get(projectId);
  }

  async removeCustomStyle(projectId, styleId) {
    this.requireProject(projectId, APP);
    await this.store.update(projectId, (p) => {
      p.customStyles = (p.customStyles ?? []).filter((s) => s.id !== styleId);
    });
    return this.store.get(projectId);
  }

  /** 预设风格 + 项目里保存的自定义风格；新的自定义风格会存进项目。 */
  #resolveStyles(project, styleIds = [], customStyles = []) {
    const fresh = customStyles
      .filter((c) => text(c?.description, 120))
      .map((c) => customStyle(c.name, c.description));
    const known = [...(project.customStyles ?? []), ...fresh];
    const ids = [...new Set([...styleIds, ...fresh.map((s) => s.id)])];
    const styles = ids.map((id) => findStyle(id) ?? known.find((s) => s.id === id)).filter(Boolean);
    return { styles, fresh };
  }

  /** 风格试镜：同一个关键镜头，用 1–4 种风格各拍一条，先看效果再决定拍哪几版整片。 */
  async startStyleTest(projectId, { styleIds = [], customStyles = [], slotId } = {}) {
    const project = this.requireProject(projectId, APP);
    if (!project.story) throw badRequest('还没有分镜，先让 AI 写分镜');
    const { styles, fresh } = this.#resolveStyles(project, styleIds, customStyles);
    if (!styles.length) throw badRequest('至少选一种风格');
    if (styles.length > 4) throw badRequest('一次最多试 4 种风格');
    const { id: provider, resolution } = activeProvider(this.settings);
    const created = [];
    await this.store.update(projectId, (p) => {
      for (const s of fresh) if (!p.customStyles.some((x) => x.id === s.id)) p.customStyles.push(s);
      const slot = p.story.shots.find((s) => s.id === (slotId ?? p.story.keyShotId)) ?? p.story.shots[0];
      const entries = styles.map((style) => {
        const { generation, reused } = obtainGeneration(p, {
          slot,
          prompt: buildStylePrompt(p.story, slot, style),
          provider,
          resolution,
          ratio: p.input.ratio,
          styleId: style.id,
        });
        if (!reused) created.push(generation.id);
        return { styleId: style.id, styleName: style.name, shotId: generation.id, reused };
      });
      p.styleTests.push({
        id: newId('t'),
        slotId: slot.id,
        slotTitle: slot.title,
        createdAt: new Date().toISOString(),
        entries,
      });
    });
    this.enqueueVersionShots(projectId, created);
    return this.store.get(projectId);
  }

  /** 选中的风格拍整片；和试镜相同的镜头直接复用，不重复花额度。 */
  async startStyleFilms(projectId, { styleIds = [], customStyles = [] } = {}) {
    const project = this.requireProject(projectId, APP);
    if (!project.story) throw badRequest('还没有分镜，先让 AI 写分镜');
    const { styles, fresh } = this.#resolveStyles(project, styleIds, customStyles);
    if (!styles.length) throw badRequest('至少选一种风格');
    if (styles.length > 4) throw badRequest('一次最多拍 4 种风格');
    const { id: provider, resolution } = activeProvider(this.settings);
    const created = [];
    const versionIds = [];
    await this.store.update(projectId, (p) => {
      for (const s of fresh) if (!p.customStyles.some((x) => x.id === s.id)) p.customStyles.push(s);
      for (const style of styles) {
        const number = p.versions.length + 1;
        const story = structuredClone(p.story);
        const slots = story.shots.map((shot) => {
          const { generation, reused } = obtainGeneration(p, {
            slot: shot,
            prompt: buildStylePrompt(story, shot, style),
            provider,
            resolution,
            ratio: p.input.ratio,
            styleId: style.id,
          });
          if (!reused) created.push(generation.id);
          return { slotId: shot.id, shotId: generation.id, reused };
        });
        const id = `v${number}`;
        versionIds.push(id);
        p.versions.push({
          id,
          number,
          label: `${style.name}版`,
          kind: 'style-film',
          styleId: style.id,
          style: { id: style.id, name: style.name, prompt: style.prompt, palette: style.palette, custom: Boolean(style.custom) },
          createdAt: new Date().toISOString(),
          story,
          slots,
          status: 'generating',
          film: null,
          playlist: false,
          provider,
          resolution,
          ratio: p.input.ratio,
        });
      }
    });
    this.enqueueVersionShots(projectId, created);
    await Promise.all(versionIds.map((id) => this.assembler.refreshVersion(projectId, id)));
    return this.store.get(projectId);
  }

  /** 导出并排对比视频（2–4 个已出片的风格版本）。 */
  async createCompare(projectId, { versionIds = [] } = {}) {
    const project = this.requireProject(projectId, APP);
    const ids = [...new Set(versionIds)];
    if (ids.length < 2 || ids.length > 4) throw badRequest('选 2–4 个风格版本来对比');
    for (const id of ids) {
      const v = project.versions.find((x) => x.id === id);
      if (!v?.film) throw badRequest(`「${v?.label ?? id}」还没有拼好的成片`);
    }
    const compareId = newId('c');
    await this.store.update(projectId, (p) => {
      p.compares.push({ id: compareId, versionIds: ids, status: 'rendering', createdAt: new Date().toISOString(), url: null, error: null });
    });
    this.assembler.buildCompare(projectId, compareId);
    return this.store.get(projectId);
  }
}
