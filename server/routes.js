import express from 'express';
import { PROVIDER_CAPABILITIES } from './providers/index.js';
import { LlmClient } from './llm/client.js';
import { computeStats } from './engine/generations.js';
import { STYLE_PRESETS } from './engine/styles.js';
import { SHOT_LIMITS, TOTAL_LIMITS } from './engine/storyboard.js';
import {
  CAMERA_STYLES,
  DURATIONS,
  IDEA_EXAMPLES,
  MOODS,
  NOTE_SUGGESTIONS,
  RATIOS,
  SCENE_EXAMPLES,
} from './engine/presets.js';
import { findFfmpeg } from './media/ffmpeg.js';
import { AppError, badRequest } from './engine/errors.js';

/** 给前端的项目数据：附带统计和排队位置。 */
export function serializeProject(project, ctx) {
  const positions = {};
  for (const [id, shot] of Object.entries(project.shots)) {
    if (shot.status === 'waiting') positions[id] = ctx.queue.positionOf(project.id, id);
  }
  return { ...project, stats: computeStats(project), queuePositions: positions };
}

export function summarizeProject(project) {
  const latest = [...project.versions].reverse().find((v) => v.film?.posterUrl || v.status === 'ready') ?? project.versions.at(-1);
  const firstShot = latest ? project.shots[latest.slots[0]?.shotId] : null;
  return {
    id: project.id,
    app: project.app,
    title: project.title,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    input: project.input,
    storyStatus: project.storyStatus,
    versionCount: project.versions.length,
    latestVersion: latest ? { id: latest.id, label: latest.label, status: latest.status } : null,
    cover: latest?.film?.posterUrl ?? firstShot?.clip?.posterUrl ?? null,
    stats: computeStats(project),
  };
}

async function probeEndpoint(url, apiKey) {
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 401) return { ok: false, message: 'API Key 无效或已过期' };
    if (res.status === 403) return { ok: false, message: 'Key 有效，但账号还没开通这个模型' };
    return { ok: true, message: '连接正常，Key 可用' };
  } catch (err) {
    return { ok: false, message: `连接失败：${err.message}` };
  }
}

export function createApiRouter(ctx) {
  const { store, settings, director, styleLab } = ctx;
  const r = express.Router();
  const serviceFor = (project) => (project.app === 'director' ? director : styleLab);
  const send = (res, project) => res.json(serializeProject(project, ctx));

  // 接口数据实时变化，禁止浏览器和代理缓存（否则轮询会拿到旧数据）
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  r.get('/health', async (req, res) => {
    res.json({ ok: true, ffmpeg: Boolean(await findFfmpeg()), time: new Date().toISOString() });
  });

  // ---------- 设置 ----------
  r.get('/settings', async (req, res) => {
    res.json({ ...settings.publicView(), ffmpeg: Boolean(await findFfmpeg()) });
  });

  r.put('/settings', async (req, res) => {
    try {
      await settings.update(req.body ?? {});
    } catch (err) {
      throw badRequest(err.message);
    }
    res.json({ ...settings.publicView(), ffmpeg: Boolean(await findFfmpeg()) });
  });

  /** 检测连接：用一个不存在的任务号查询，只验证 Key，不消耗额度。 */
  r.post('/settings/check', async (req, res) => {
    const target = req.body?.target;
    const v = settings.values;
    if (target === 'xing') {
      if (!v.teleaiApiKey) return res.json({ ok: false, message: '还没填天翼 AI 的 Key' });
      return res.json(await probeEndpoint(`https://api-maas.teleai.com.cn/v1/tasks/check-${Date.now()}`, v.teleaiApiKey));
    }
    if (target === 'seedance') {
      if (!v.arkApiKey) return res.json({ ok: false, message: '还没填火山方舟的 Key' });
      return res.json(
        await probeEndpoint(`https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/check-${Date.now()}`, v.arkApiKey),
      );
    }
    if (target === 'llm') {
      const cfg = settings.llmConfig();
      if (cfg.mode !== 'live') return res.json({ ok: false, message: '还没配置大模型，正在使用内置模板编排' });
      try {
        const client = new LlmClient({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, timeoutMs: 30_000 });
        const { model } = await client.complete([{ role: 'user', content: '只回复一个字：好' }], { json: false, maxTokens: 16, temperature: 0 });
        return res.json({ ok: true, message: `连接正常（${model}）` });
      } catch (err) {
        return res.json({ ok: false, message: err.userMessage ?? err.message });
      }
    }
    throw badRequest('未知的检测目标');
  });

  r.get('/presets', (req, res) => {
    res.json({
      moods: MOODS,
      cameraStyles: CAMERA_STYLES,
      ratios: RATIOS,
      durations: DURATIONS,
      ideaExamples: IDEA_EXAMPLES,
      sceneExamples: SCENE_EXAMPLES,
      noteSuggestions: NOTE_SUGGESTIONS,
      styles: STYLE_PRESETS,
      limits: { ...SHOT_LIMITS, minTotal: TOTAL_LIMITS.min, maxTotal: TOTAL_LIMITS.max },
      providers: PROVIDER_CAPABILITIES,
    });
  });

  // ---------- 项目 ----------
  r.get('/projects', (req, res) => {
    res.json(store.list(req.query.app).map(summarizeProject));
  });

  r.post('/projects', async (req, res) => {
    const app = req.body?.app;
    if (app !== 'director' && app !== 'style-lab') throw badRequest('app 只能是 director 或 style-lab');
    const service = app === 'director' ? director : styleLab;
    const project = await service.create(req.body);
    res.status(201);
    send(res, project);
  });

  r.get('/projects/:id', (req, res) => send(res, store.require(req.params.id)));

  r.patch('/projects/:id', async (req, res) => {
    const project = store.require(req.params.id);
    send(res, await serviceFor(project).rename(project.id, req.body?.title));
  });

  r.put('/projects/:id/input', async (req, res) => {
    const project = store.require(req.params.id);
    send(res, await serviceFor(project).updateInput(project.id, req.body));
  });

  r.delete('/projects/:id', async (req, res) => {
    await store.remove(req.params.id);
    res.status(204).end();
  });

  /** 实时进度：每次项目变化推送完整快照（体积很小）。 */
  r.get('/projects/:id/events', (req, res) => {
    const id = req.params.id;
    store.require(id);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const push = () => {
      const project = store.get(id);
      if (project) res.write(`event: project\ndata: ${JSON.stringify(serializeProject(project, ctx))}\n\n`);
    };
    push();
    let timer = null;
    const onChange = (changedId) => {
      if (changedId !== id || timer) return;
      timer = setTimeout(() => {
        timer = null;
        push();
      }, 150);
    };
    const onRemoved = (removedId) => {
      if (removedId === id) res.write('event: removed\ndata: {}\n\n');
    };
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    store.on('change', onChange);
    store.on('removed', onRemoved);
    req.on('close', () => {
      clearInterval(ping);
      clearTimeout(timer);
      store.off('change', onChange);
      store.off('removed', onRemoved);
    });
  });

  r.post('/projects/:id/storyboard', async (req, res) => {
    const project = store.require(req.params.id);
    send(res, await serviceFor(project).generateStoryboard(project.id, { useTemplate: Boolean(req.body?.useTemplate) }));
  });

  r.put('/projects/:id/storyboard', async (req, res) => {
    const project = store.require(req.params.id);
    send(res, await serviceFor(project).saveStoryboard(project.id, req.body?.story ?? req.body));
  });

  r.post('/projects/:id/shots/:shotId/retry', async (req, res) => {
    const project = store.require(req.params.id);
    send(res, await serviceFor(project).retryShot(project.id, req.params.shotId));
  });

  r.post('/projects/:id/versions/:versionId/assemble', async (req, res) => {
    const project = store.require(req.params.id);
    send(res, await serviceFor(project).reassemble(project.id, req.params.versionId));
  });

  // ---------- 再来一条 ----------
  const requireApp = (project, app) => {
    if (project.app !== app) throw badRequest('这个操作不属于当前应用');
  };

  r.post('/projects/:id/takes', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'director');
    send(res, await director.startTake(project.id));
  });

  r.put('/projects/:id/locks', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'director');
    send(res, await director.setLocks(project.id, req.body?.slotIds ?? []));
  });

  r.post('/projects/:id/revisions', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'director');
    send(res, await director.proposeRevision(project.id, req.body ?? {}));
  });

  r.post('/projects/:id/revisions/:rid/apply', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'director');
    send(res, await director.applyRevision(project.id, req.params.rid, req.body ?? {}));
  });

  r.post('/projects/:id/revisions/:rid/discard', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'director');
    send(res, await director.discardRevision(project.id, req.params.rid));
  });

  r.post('/projects/:id/versions/:versionId/reroll', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'director');
    send(res, await director.reroll(project.id, req.params.versionId, req.body?.slotId));
  });

  // ---------- 百变片场 ----------
  r.post('/projects/:id/style-tests', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'style-lab');
    send(res, await styleLab.startStyleTest(project.id, req.body ?? {}));
  });

  r.post('/projects/:id/style-films', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'style-lab');
    send(res, await styleLab.startStyleFilms(project.id, req.body ?? {}));
  });

  r.post('/projects/:id/custom-styles', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'style-lab');
    send(res, await styleLab.addCustomStyle(project.id, req.body ?? {}));
  });

  r.delete('/projects/:id/custom-styles/:styleId', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'style-lab');
    send(res, await styleLab.removeCustomStyle(project.id, req.params.styleId));
  });

  r.post('/projects/:id/compares', async (req, res) => {
    const project = store.require(req.params.id);
    requireApp(project, 'style-lab');
    send(res, await styleLab.createCompare(project.id, req.body ?? {}));
  });

  r.use((req, res) => {
    throw new AppError('接口不存在', { status: 404 });
  });

  // 统一错误格式：{ error: 给用户看的提示, code, detail }
  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : err.retryable ? 503 : 500;
    if (status >= 500) console.error('[api]', err);
    res.status(status).json({ error: err.userMessage ?? err.message ?? '出错了', code: err.code ?? null, detail: err.message });
  });

  return r;
}
