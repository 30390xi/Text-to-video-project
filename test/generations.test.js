import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeProvider, computeStats, estimateCost, fingerprint, obtainGeneration, versionStatus } from '../server/engine/generations.js';
import { AppError } from '../server/engine/errors.js';

const emptyProject = () => ({ shots: {}, versions: [] });
const slot = (id, duration = 5) => ({ id, title: `镜头 ${id}`, duration });
const ask = (project, overrides = {}) =>
  obtainGeneration(project, { slot: slot('s1', 6), prompt: '雨夜小猫', provider: 'xing', resolution: '480p', ratio: '16:9', ...overrides });

describe('estimateCost', () => {
  test('per provider', () => {
    assert.deepEqual(estimateCost('xing', 5), { seconds: 5, tokens: 7.5, unit: 'Token' });
    assert.deepEqual(estimateCost('xing', 12), { seconds: 12, tokens: 18, unit: 'Token' });
    assert.deepEqual(estimateCost('seedance', 5), { seconds: 5, tokens: null, unit: 'tokens' }, 'billed by returned usage');
    assert.deepEqual(estimateCost('mock', 5), { seconds: 5, tokens: 0, unit: 'Token' });
    assert.deepEqual(estimateCost('unknown', 5), { seconds: 5, tokens: null, unit: 'Token' });
  });
});

describe('obtainGeneration', () => {
  test('creates a waiting generation with request, fingerprint and cost', () => {
    const project = emptyProject();
    const { generation, reused } = ask(project, { styleId: 'clay' });
    assert.equal(reused, false);
    assert.equal(project.shots[generation.id], generation);
    assert.match(generation.id, /^g/);
    assert.equal(generation.status, 'waiting');
    assert.equal(generation.slotId, 's1');
    assert.equal(generation.styleId, 'clay');
    assert.equal(generation.title, '镜头 s1');
    assert.equal(generation.attempts, 1);
    assert.equal(generation.taskId, null);
    assert.deepEqual(generation.request, { duration: 6, ratio: '16:9', resolution: '480p', audio: true });
    assert.deepEqual(generation.cost, { seconds: 6, tokens: 9, unit: 'Token' });
    assert.equal(generation.fingerprint, fingerprint({ provider: 'xing', prompt: '雨夜小猫', request: generation.request }));
  });

  test('identical requests reuse an active or succeeded generation; failed ones are not reused', () => {
    const project = emptyProject();
    const first = ask(project).generation;
    assert.equal(ask(project).generation, first, 'a waiting generation is reused');
    for (const status of ['submitting', 'queued', 'running', 'downloading', 'succeeded']) {
      first.status = status;
      const again = ask(project);
      assert.equal(again.reused, true, status);
      assert.equal(again.generation, first, status);
    }
    first.status = 'failed';
    const fresh = ask(project);
    assert.equal(fresh.reused, false);
    assert.notEqual(fresh.generation, first);
    assert.equal(Object.keys(project.shots).length, 2);
  });

  test('a succeeded generation is preferred over one still running', () => {
    const project = emptyProject();
    const running = ask(project).generation;
    running.status = 'running';
    const forced = ask(project, { force: true });
    assert.equal(forced.reused, false, 'force always creates a new generation');
    forced.generation.status = 'succeeded';
    assert.equal(ask(project).generation, forced.generation);
  });

  test('any difference in provider, prompt, duration, ratio or resolution means a new generation', () => {
    const project = emptyProject();
    ask(project);
    const variants = [{ provider: 'mock' }, { prompt: '雨夜小狗' }, { slot: slot('s1', 7) }, { ratio: '9:16' }, { resolution: '720p' }];
    for (const v of variants) assert.equal(ask(project, v).reused, false, JSON.stringify(v));
    assert.equal(ask(project, { slot: slot('s9', 6) }).reused, true, 'the slot id itself is not part of the fingerprint');
  });
});

describe('versionStatus', () => {
  const projectWith = (...statuses) => {
    const project = emptyProject();
    statuses.forEach((status, i) => (project.shots[`g${i}`] = { id: `g${i}`, status }));
    const version = { slots: statuses.map((_, i) => ({ slotId: `s${i + 1}`, shotId: `g${i}` })), film: null, playlist: false };
    return { project, version };
  };

  test('all succeeded → assembling until there is a film or playlist, then ready', () => {
    const { project, version } = projectWith('succeeded', 'succeeded');
    assert.equal(versionStatus(project, version), 'assembling');
    assert.equal(versionStatus(project, { ...version, film: { url: '/f.mp4' } }), 'ready');
    assert.equal(versionStatus(project, { ...version, playlist: true }), 'ready');
  });

  test('generating / partial / failed', () => {
    const generating = projectWith('succeeded', 'failed', 'queued');
    assert.equal(versionStatus(generating.project, generating.version), 'generating');
    const partial = projectWith('succeeded', 'failed');
    assert.equal(versionStatus(partial.project, partial.version), 'partial');
    const failed = projectWith('failed', 'failed');
    assert.equal(versionStatus(failed.project, failed.version), 'failed');
    const missing = projectWith('succeeded');
    missing.version.slots.push({ slotId: 's2', shotId: 'gone' });
    assert.equal(versionStatus(missing.project, missing.version), 'partial');
  });
});

describe('computeStats', () => {
  test('counts generated, failed, active and reused work', () => {
    const project = emptyProject();
    const add = (id, status, duration, tokens, prompt) =>
      (project.shots[id] = { id, status, prompt, request: { duration }, cost: { seconds: duration, tokens, unit: 'Token' } });
    add('g1', 'succeeded', 5, 7.5, '一二三');
    add('g2', 'succeeded', 6, 9, 'abc');
    add('g3', 'failed', 5, 7.5, '');
    add('g4', 'running', 5, 7.5, '🎬');
    project.versions = [
      { slots: [{ shotId: 'g1', reused: false }, { shotId: 'g2', reused: false }] },
      { slots: [{ shotId: 'g1', reused: true }, { shotId: 'g4', reused: false }] },
    ];
    assert.deepEqual(computeStats(project), {
      versions: 2,
      shotsGenerated: 2,
      shotsFailed: 1,
      shotsActive: 1,
      secondsGenerated: 11,
      tokensSpent: 16.5,
      shotsReused: 1,
      secondsReused: 5,
      tokensSaved: 7.5,
      promptChars: 7,
    });
  });
});

describe('activeProvider', () => {
  test('throws a clear 400 when the selected provider has no key', () => {
    assert.throws(
      () => activeProvider({ values: { videoProvider: 'xing', teleaiApiKey: '', resolution: '480p' } }),
      (err) => err instanceof AppError && err.status === 400 && err.code === 'PROVIDER_NOT_CONFIGURED' && err.userMessage.includes('天翼 Xing-Video2.0'),
    );
    assert.deepEqual(activeProvider({ values: { videoProvider: 'mock', resolution: '720p' } }), { id: 'mock', resolution: '720p' });
    assert.deepEqual(activeProvider({ values: { videoProvider: 'seedance', arkApiKey: 'k', resolution: '480p' } }), { id: 'seedance', resolution: '480p' });
  });
});
