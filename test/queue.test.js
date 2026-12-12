import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from '../server/index.js';
import { ProjectStore } from '../server/engine/store.js';

/**
 * The generation queue driving the real Xing adapter through a fake fetch:
 * resume after restart, per-provider concurrency, failure → retry, and project deletion.
 */
const SAMPLE = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'assets', 'mock', 'sample-1.mp4'));
const SUBMIT = '/v1/services/aigc/video-generation/video-synthesis';
const quiet = { log() {}, warn() {}, error() {} };

/** A temp data dir whose single cleanup hook first drains background work, then deletes the folder. */
async function workspace(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-queue-'));
  const drains = [];
  t.after(async () => {
    for (const drain of drains) await drain().catch(() => {});
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, onCleanup: (fn) => drains.push(fn) };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

async function waitUntil(check, what, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await delay(25);
  }
}

/** Start the backend on the workspace with Xing selected and a fake fetch. */
async function startXing(ws, { fetch, env = {} }) {
  const { ctx } = await createServer({
    dataDir: ws.dataDir,
    env: { VIDEO_PROVIDER: 'xing', TELEAI_API_KEY: 'tele-key', LLM_PROVIDER: 'mock', ...env },
    fetch,
    pollIntervalMs: 5,
    log: quiet,
  });
  ws.onCleanup(async () => {
    await waitUntil(() => ctx.queue.idle() && ctx.assembler.inflight.size === 0, 'the queue to drain');
    await Promise.allSettled([...ctx.store.writes.values()]);
  });
  return ctx;
}

async function takeOne(ctx, idea = '雨夜，外卖小哥在便利店门口捡到一只湿透的小猫') {
  const { id } = await ctx.director.create({ idea, duration: 15 });
  await ctx.director.generateStoryboard(id);
  const project = await ctx.director.startTake(id);
  return { id, version: project.versions[0] };
}

describe('GenerationQueue with the Xing adapter', () => {
  test('a task submitted before a restart is resumed by taskId and never submitted again', async (t) => {
    const ws = await workspace(t);
    // "previous run": the shot was submitted (taskId saved) when the server stopped
    const before = await new ProjectStore(ws.dataDir).init();
    const { id } = await before.create({ app: 'director', title: '恢复测试', input: { idea: 'x', ratio: '16:9', duration: 15 }, lockedSlots: [] });
    await before.update(id, (p) => {
      p.shots.g1 = {
        id: 'g1',
        slotId: 's1',
        title: '开场',
        provider: 'xing',
        prompt: '雨夜的街道',
        request: { duration: 5, ratio: '16:9', resolution: '480p', audio: true },
        status: 'running',
        taskId: 'xt-before-restart',
        startedAt: new Date().toISOString(),
        attempts: 1,
      };
      p.versions.push({
        id: 'v1',
        number: 1,
        label: 'Take 1',
        story: { shots: [{ id: 's1', caption: '雨夜' }] },
        slots: [{ slotId: 's1', shotId: 'g1', reused: false }],
        status: 'generating',
        film: null,
        playlist: false,
        ratio: '16:9',
        resolution: '480p',
      });
    });
    await Promise.allSettled([...before.writes.values()]);

    const calls = [];
    const fetch = async (url, init = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`);
      if (url.endsWith(SUBMIT)) return json({ output: { task_id: 'xt-duplicate' } });
      if (url.includes('/v1/tasks/')) return json({ output: { task_id: 'xt-before-restart', task_status: 'SUCCEEDED', video_url: '/v/resumed.mp4?sig=1' } });
      return new Response(SAMPLE, { status: 200 });
    };
    const ctx = await startXing(ws, { fetch });
    await waitUntil(() => ctx.store.get(id).versions[0].status === 'ready', 'the resumed take');

    assert.equal(calls.some((c) => c.endsWith(SUBMIT)), false, 'no second submit (no double billing)');
    assert.deepEqual(calls, [
      'GET https://api-maas.teleai.com.cn/v1/tasks/xt-before-restart',
      'GET https://api-maas.teleai.com.cn/aipaas-file/lm/v/resumed.mp4?sig=1',
    ]);
    const project = ctx.store.get(id);
    assert.equal(project.shots.g1.status, 'succeeded');
    assert.deepEqual(await fs.readFile(ctx.store.file(id, project.shots.g1.clip.file)), SAMPLE);
    assert.ok(project.versions[0].film, project.versions[0].assembleError);
    assert.ok(project.versions[0].film.vttUrl, 'the caption becomes a subtitle track');
  });

  test('never runs more Xing jobs at once than the configured concurrency', async (t) => {
    const ws = await workspace(t);
    let submits = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const fetch = async (url) => {
      if (url.endsWith(SUBMIT)) {
        submits += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return json({ output: { task_id: `xt-${submits}` } });
      }
      if (url.includes('/v1/tasks/')) return json({ output: { task_status: 'SUCCEEDED', video_url: `/v/${url.split('/').pop()}.mp4` } });
      await delay(60);
      inFlight -= 1;
      return new Response(SAMPLE, { status: 200 });
    };
    const ctx = await startXing(ws, { fetch, env: { XING_CONCURRENCY: '2' } });
    const { id, version } = await takeOne(ctx);
    assert.equal(version.slots.length, 3);
    await waitUntil(() => ctx.store.get(id).versions[0].status === 'ready', 'take 1');
    assert.equal(submits, 3);
    assert.equal(maxInFlight, 2, 'two jobs overlap, the third waits');
  });

  test('a rejected key fails every shot with a clear message; retry succeeds once the key works', async (t) => {
    const ws = await workspace(t);
    let keyValid = false;
    let submits = 0;
    const fetch = async (url) => {
      if (url.endsWith(SUBMIT)) {
        submits += 1;
        return keyValid ? json({ output: { task_id: `xt-${submits}` } }) : json({ code: 'InvalidApiKey', message: 'invalid api key' }, 401);
      }
      if (url.includes('/v1/tasks/')) return json({ output: { task_status: 'SUCCEEDED', video_url: '/v/ok.mp4' } });
      return new Response(SAMPLE, { status: 200 });
    };
    const ctx = await startXing(ws, { fetch });
    const { id, version } = await takeOne(ctx);
    await waitUntil(() => ctx.store.get(id).versions[0].status === 'failed', 'the take to fail');

    let project = ctx.store.get(id);
    assert.equal(submits, 3, 'a 401 is not retried');
    for (const slot of version.slots) {
      const shot = project.shots[slot.shotId];
      assert.equal(shot.status, 'failed');
      assert.equal(shot.error.message, 'API Key 无效或已过期，请检查 .env 里的密钥');
      assert.equal(shot.error.code, 'InvalidApiKey');
    }

    keyValid = true;
    for (const slot of version.slots) await ctx.director.retryShot(id, slot.shotId);
    await waitUntil(() => ctx.store.get(id).versions[0].status === 'ready', 'the retried take');
    project = ctx.store.get(id);
    assert.ok(version.slots.every((s) => project.shots[s.shotId].status === 'succeeded' && project.shots[s.shotId].attempts === 2));
    assert.ok(project.versions[0].film);
    assert.equal(submits, 6);
  });

  test('deleting a project while its shots are generating leaves no files behind', async (t) => {
    const ws = await workspace(t);
    let deleted = false;
    let submits = 0;
    const fetch = async (url) => {
      if (url.endsWith(SUBMIT)) return json({ output: { task_id: `xt-${++submits}` } });
      if (url.includes('/v1/tasks/')) return json({ output: { task_status: deleted ? 'SUCCEEDED' : 'RUNNING', video_url: '/v/x.mp4' } });
      return new Response(SAMPLE, { status: 200 });
    };
    const ctx = await startXing(ws, { fetch });
    const { id, version } = await takeOne(ctx);
    await waitUntil(() => version.slots.slice(0, 2).every((s) => ctx.store.get(id).shots[s.shotId].status === 'running'), 'shots to be running');
    await ctx.store.remove(id);
    deleted = true;
    await waitUntil(() => ctx.queue.idle(), 'the queue to drain');
    await delay(100);
    await assert.rejects(fs.access(path.join(ws.dataDir, 'projects', id)), 'the project folder stays deleted');
  });
});
