import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from '../server/index.js';
import { probe } from '../server/media/ffmpeg.js';

const POLL_MS = 200;
const WAIT_MS = 60_000;

describe('HTTP API end to end (mock video model, template LLM, real ffmpeg)', () => {
  let dataDir;
  let server;
  let ctx;
  let base;
  const logs = [];
  const log = {
    log: (...args) => logs.push(`log   ${args.join(' ')}`),
    warn: (...args) => logs.push(`warn  ${args.join(' ')}`),
    error: (...args) => logs.push(`error ${args.map((a) => a?.stack ?? a).join(' ')}`),
  };

  before(async () => {
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-it-'));
    const created = await createServer({
      dataDir,
      env: { VIDEO_PROVIDER: 'mock', MOCK_SPEED: '20', LLM_PROVIDER: 'mock' },
      pollIntervalMs: 50,
      log,
    });
    ctx = created.ctx;
    server = created.app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    // Let queued generations, film assembly and compare rendering finish so nothing writes into the temp dir after removal.
    const settled = () =>
      ctx.queue.idle() && ctx.assembler.inflight.size === 0 && ctx.store.all().every((p) => p.compares.every((c) => c.status !== 'rendering'));
    await waitFor(settled, 'background work to settle', 30_000).catch(() => {});
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await Promise.allSettled([...ctx.store.writes.values()]);
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  // ---------- helpers ----------

  async function api(method, url, body, expectedStatus) {
    const res = await fetch(`${base}/api${url}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (expectedStatus !== undefined) assert.equal(res.status, expectedStatus, `${method} ${url} → HTTP ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  }

  async function waitFor(check, what, timeoutMs = WAIT_MS) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}\nrecent server logs:\n${logs.slice(-15).join('\n')}`);
      await delay(POLL_MS);
    }
  }

  /** Poll GET /projects/:id until predicate(project) holds; fail fast if any shot fails. */
  const waitForProject = (id, predicate, what) =>
    waitFor(async () => {
      const project = await api('GET', `/projects/${id}`, undefined, 200);
      const failed = Object.values(project.shots).filter((g) => g.status === 'failed');
      if (failed.length) throw new Error(`a shot failed while waiting for ${what}: ${JSON.stringify(failed.map((g) => g.error))}`);
      return predicate(project) && project;
    }, what);

  async function fetchMedia(url, type) {
    assert.ok(url, 'media url is set');
    const res = await fetch(base + url);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get('content-type') ?? '', type, url);
    return Buffer.from(await res.arrayBuffer());
  }

  async function assertMp4(url) {
    const bytes = await fetchMedia(url, /^video\/mp4/);
    assert.ok(bytes.length > 1000, `${url} is suspiciously small (${bytes.length} bytes)`);
    assert.equal(bytes.subarray(4, 8).toString('latin1'), 'ftyp', `${url} is not an mp4`);
  }

  // ---------- tests ----------

  test('errors, settings, SSE, media guard, custom styles and deletion', async () => {
    assert.equal((await api('GET', '/health', undefined, 200)).ffmpeg, true);
    assert.deepEqual(await api('POST', '/projects', { app: 'other' }, 400), {
      error: 'app 只能是 director 或 style-lab',
      code: null,
      detail: 'app 只能是 director 或 style-lab',
    });
    assert.equal((await api('POST', '/projects', { app: 'director', idea: '   ' }, 400)).error, '先写下你的点子');
    assert.equal((await api('GET', '/projects/p-missing', undefined, 404)).error, '项目不存在或已删除');
    assert.equal((await api('GET', '/no-such-route', undefined, 404)).error, '接口不存在');

    const settings = await api('GET', '/settings', undefined, 200);
    assert.equal(settings.videoProvider, 'mock');
    assert.equal(settings.mockSpeed, 20);
    assert.equal(settings.llm.mode, 'mock');
    assert.match((await api('PUT', '/settings', { videoProvider: 'sora' }, 400)).error, /未知的视频模型：sora/);
    assert.equal((await api('POST', '/settings/check', { target: 'llm' }, 200)).ok, false);
    assert.equal((await api('GET', '/presets', undefined, 200)).styles.length > 0, true);

    const director = await api('POST', '/projects', { app: 'director', idea: '老爷爷第一次用智能手机' }, 201);
    assert.equal(director.input.duration, 20, 'default duration');
    assert.equal((await api('POST', `/projects/${director.id}/takes`, {}, 400)).error, '还没有分镜，先让 AI 写分镜');
    assert.equal((await api('POST', `/projects/${director.id}/style-tests`, { styleIds: ['clay'] }, 400)).error, '这个操作不属于当前应用');

    // live progress: the first server-sent event is a full project snapshot
    const controller = new AbortController();
    const sse = await fetch(`${base}/api/projects/${director.id}/events`, { signal: controller.signal });
    assert.match(sse.headers.get('content-type'), /^text\/event-stream/);
    const { value } = await sse.body.getReader().read();
    assert.match(Buffer.from(value).toString('utf8'), /^event: project\ndata: \{"id":"/);
    controller.abort();

    // the media route only serves media files, never project.json
    assert.equal((await fetch(`${base}/media/${director.id}/project.json`)).status, 404);

    const lab = await api('POST', '/projects', { app: 'style-lab', scene: '宇航员在月球上种下了第一朵花' }, 201);
    const withStyle = await api('POST', `/projects/${lab.id}/custom-styles`, { name: '敦煌', description: '敦煌壁画风格，矿物颜料，飞天飘带' }, 200);
    assert.equal(withStyle.customStyles.length, 1);
    const styleId = withStyle.customStyles[0].id;
    assert.deepEqual((await api('DELETE', `/projects/${lab.id}/custom-styles/${encodeURIComponent(styleId)}`, undefined, 200)).customStyles, []);

    await api('DELETE', `/projects/${director.id}`, undefined, 204);
    await api('GET', `/projects/${director.id}`, undefined, 404);
    await assert.rejects(fs.access(path.join(dataDir, 'projects', director.id)), 'project folder is removed');
  });

  test('director: take 1, then "只把结尾改得更悬疑" re-shoots only the last shot', { timeout: 150_000 }, async () => {
    const idea = '雨夜，外卖小哥在便利店门口捡到一只湿透的小猫';
    let project = await api('POST', '/projects', { app: 'director', idea, mood: 'warm', camera: 'cinematic', ratio: '16:9', duration: 15 }, 201);
    const id = project.id;
    assert.equal(project.app, 'director');
    assert.deepEqual(project.input, { idea, mood: 'warm', camera: 'cinematic', ratio: '16:9', duration: 15, extra: '' });
    assert.equal(project.storyStatus, 'idle');

    project = await api('POST', `/projects/${id}/storyboard`, {}, 200);
    assert.equal(project.storyStatus, 'ready');
    assert.deepEqual(project.storySource, { mode: 'template', reason: 'manual' });
    assert.deepEqual(project.story.shots.map((s) => [s.id, s.duration]), [['s1', 5], ['s2', 5], ['s3', 5]]);

    project = await api('POST', `/projects/${id}/takes`, {}, 200);
    const v1 = project.versions[0];
    assert.equal(v1.label, 'Take 1');
    assert.equal(v1.status, 'generating');
    assert.deepEqual(v1.slots.map((s) => s.reused), [false, false, false]);

    project = await waitForProject(id, (p) => p.versions[0].status === 'ready', 'take 1 to be ready');
    const film1 = project.versions[0].film;
    assert.ok(film1, `take 1 should be one assembled film (${project.versions[0].assembleError ?? 'no film'})`);
    assert.ok(Math.abs(film1.duration - 15) < 0.6, `film duration ${film1.duration}`);
    assert.deepEqual([film1.width, film1.height], [854, 480]);
    await assertMp4(film1.url);
    await fetchMedia(film1.posterUrl, /^image\/jpeg/);
    for (const slot of v1.slots) {
      const shot = project.shots[slot.shotId];
      assert.equal(shot.status, 'succeeded');
      assert.match(shot.taskId, /^mock-/);
      await assertMp4(shot.clip.url);
    }

    project = await api('POST', `/projects/${id}/revisions`, { note: '只把结尾改得更悬疑' }, 200);
    const revision = project.revisions.at(-1);
    assert.equal(revision.status, 'proposed');
    assert.equal(revision.baseVersionId, 'v1');
    assert.deepEqual(revision.diff.map((d) => [d.shotId, d.status]), [['s1', 'keep'], ['s2', 'keep'], ['s3', 'update']]);

    project = await api('POST', `/projects/${id}/revisions/${revision.id}/apply`, {}, 200);
    const v2 = project.versions[1];
    assert.equal(v2.label, 'Take 2');
    assert.equal(v2.parentId, 'v1');
    assert.equal(project.revisions.at(-1).status, 'applied');
    assert.deepEqual(v2.slots.map((s) => [s.slotId, s.reused]), [['s1', true], ['s2', true], ['s3', false]]);
    assert.deepEqual(v2.slots.slice(0, 2).map((s) => s.shotId), v1.slots.slice(0, 2).map((s) => s.shotId));
    assert.notEqual(v2.slots[2].shotId, v1.slots[2].shotId);

    project = await waitForProject(id, (p) => p.versions[1].status === 'ready', 'take 2 to be ready');
    const film2 = project.versions[1].film;
    assert.ok(film2, project.versions[1].assembleError);
    assert.notEqual(film2.url, film1.url);
    await assertMp4(film2.url);
    assert.equal(Object.keys(project.shots).length, 4, 'only the last shot was generated again');
    assert.equal(project.stats.shotsGenerated, 4);
    assert.equal(project.stats.shotsReused, 2);
    assert.equal(project.stats.secondsReused, 10);

    const summary = (await api('GET', '/projects?app=director', undefined, 200)).find((p) => p.id === id);
    assert.equal(summary.versionCount, 2);
    assert.deepEqual(summary.latestVersion, { id: 'v2', label: 'Take 2', status: 'ready' });
    assert.equal(summary.cover, film2.posterUrl);
  });

  test('style lab: style test → films reuse the key shot → side-by-side compare', { timeout: 150_000 }, async () => {
    let project = await api('POST', '/projects', { app: 'style-lab', scene: '小狐狸在雪夜里提着灯笼，给迷路的小兔子引路回家', ratio: '9:16', duration: 15 }, 201);
    const id = project.id;
    project = await api('POST', `/projects/${id}/storyboard`, {}, 200);
    assert.equal(project.story.keyShotId, 's2');
    assert.equal(project.story.shots.length, 3);

    project = await api('POST', `/projects/${id}/style-tests`, { styleIds: ['paper-cut', 'clay'] }, 200);
    const { entries, slotId } = project.styleTests[0];
    assert.equal(slotId, 's2');
    assert.deepEqual(entries.map((e) => [e.styleId, e.reused]), [['paper-cut', false], ['clay', false]]);
    project = await waitForProject(id, (p) => entries.every((e) => p.shots[e.shotId].status === 'succeeded'), 'style test clips');
    for (const e of entries) await assertMp4(project.shots[e.shotId].clip.url);

    project = await api('POST', `/projects/${id}/style-films`, { styleIds: ['paper-cut', 'clay'] }, 200);
    assert.deepEqual(project.versions.map((v) => [v.id, v.label, v.styleId]), [['v1', '剪纸版', 'paper-cut'], ['v2', '黏土定格版', 'clay']]);
    entries.forEach((entry, i) => {
      const film = project.versions[i];
      assert.deepEqual(film.slots.map((s) => [s.slotId, s.reused]), [['s1', false], ['s2', true], ['s3', false]]);
      assert.equal(film.slots[1].shotId, entry.shotId, `${film.label} reuses the ${entry.styleName} test clip`);
    });

    project = await waitForProject(id, (p) => p.versions.every((v) => v.status === 'ready'), 'style films to be ready');
    for (const v of project.versions) {
      assert.ok(v.film, `${v.label}: ${v.assembleError ?? 'no film'}`);
      assert.deepEqual([v.film.width, v.film.height], [480, 854], 'portrait film');
      await assertMp4(v.film.url);
    }
    assert.equal(Object.keys(project.shots).length, 6, '2 style-test clips + 4 new clips');
    assert.equal(project.stats.shotsReused, 2);

    assert.equal((await api('POST', `/projects/${id}/compares`, { versionIds: ['v1'] }, 400)).error, '选 2–4 个风格版本来对比');
    project = await api('POST', `/projects/${id}/compares`, { versionIds: ['v1', 'v2'] }, 200);
    assert.equal(project.compares[0].status, 'rendering');
    project = await waitForProject(id, (p) => p.compares[0].status !== 'rendering', 'the compare video');
    const compare = project.compares[0];
    assert.equal(compare.status, 'ready', compare.error);
    await assertMp4(compare.url);
    const meta = await probe(path.join(dataDir, 'projects', id, 'compares', `${compare.id}.mp4`));
    assert.deepEqual([meta.width, meta.height], [540, 480], 'two portrait tiles side by side');
  });
});
