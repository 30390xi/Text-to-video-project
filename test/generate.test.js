import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runGeneration, downloadFile } from '../server/engine/generate.js';
import { VideoApiError, httpError, validationError } from '../server/providers/errors.js';
import { XingVideoProvider } from '../server/providers/xing.js';
import { MockVideoProvider } from '../server/providers/mock.js';

const instant = async () => {};

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-generate-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function reply(status, body) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

/**
 * Fake provider. `submit` is an optional function (attempt) => result; `tasks` is a list of getTask results
 * (objects, Errors to throw, or functions); the last one repeats forever.
 */
function fakeProvider({ submit, tasks = [{ status: 'succeeded' }], fetch } = {}) {
  const provider = {
    id: 'fake',
    submitCalls: 0,
    polled: [],
    fetch,
    async submit(req) {
      provider.submitCalls += 1;
      provider.lastRequest = req;
      if (submit) return submit(provider.submitCalls);
      return { taskId: 'task-1', normalized: { notes: ['时长已调整'] } };
    },
    async getTask(taskId) {
      provider.polled.push(taskId);
      const next = tasks[Math.min(provider.polled.length, tasks.length) - 1];
      if (next instanceof Error) throw next;
      const value = typeof next === 'function' ? next() : next;
      return { taskId, ...value };
    },
  };
  return provider;
}

const networkError = () =>
  new VideoApiError('[fake] network error: socket hang up', { provider: 'fake', code: 'NETWORK', retryable: true, userMessage: '连接视频服务失败，请检查网络后重试' });

describe('runGeneration: success paths', () => {
  test('copies a provider localFile to outputPath (creating folders) and reports every phase', async (t) => {
    const dir = await tempDir(t);
    const src = path.join(dir, 'rendered.mp4');
    await fs.writeFile(src, 'local-bytes');
    const provider = fakeProvider({
      tasks: [{ status: 'queued' }, { status: 'running' }, { status: 'succeeded', localFile: src, usage: { output_video_duration: 5 }, actualPrompt: '改写后' }],
    });
    const phases = [];
    const out = path.join(dir, 'nested', 'deeper', 'clip.mp4');
    const result = await runGeneration(provider, { prompt: 'p', duration: 5 }, { outputPath: out, sleepFn: instant, onStatus: (s) => phases.push(s) });

    assert.equal(await fs.readFile(out, 'utf8'), 'local-bytes');
    assert.deepEqual(phases.map((s) => s.phase), ['submitted', 'queued', 'running', 'downloading']);
    assert.equal(phases[0].taskId, 'task-1');
    assert.deepEqual(phases[0].notes, ['时长已调整']);
    assert.ok(phases.every((s) => typeof s.elapsedMs === 'number'));
    assert.deepEqual(provider.lastRequest, { prompt: 'p', duration: 5 });
    assert.equal(provider.submitCalls, 1);
    assert.deepEqual(provider.polled, ['task-1', 'task-1', 'task-1']);
    assert.equal(result.taskId, 'task-1');
    assert.equal(result.filePath, out);
    assert.equal(result.videoUrl, undefined);
    assert.equal(result.actualPrompt, '改写后');
    assert.deepEqual(result.usage, { output_video_duration: 5 });
  });

  test('downloads videoUrl through provider.fetch and writes the exact bytes', async (t) => {
    const dir = await tempDir(t);
    const bytes = crypto.randomBytes(200_000);
    const requested = [];
    const fetch = async (url, init) => {
      requested.push({ url, signal: init?.signal });
      return new Response(bytes, { status: 200, headers: { 'content-type': 'video/mp4' } });
    };
    const provider = fakeProvider({ tasks: [{ status: 'succeeded', videoUrl: 'https://cdn.example.com/v.mp4?sig=abc', lastFrameUrl: 'https://cdn.example.com/l.png' }], fetch });
    const out = path.join(dir, 'dl', 'clip.mp4');
    const result = await runGeneration(provider, { prompt: 'p' }, { outputPath: out, sleepFn: instant });

    assert.deepEqual(await fs.readFile(out), bytes);
    assert.deepEqual(await fs.readdir(path.dirname(out)), ['clip.mp4'], 'no .part file is left behind');
    assert.equal(requested.length, 1);
    assert.equal(requested[0].url, 'https://cdn.example.com/v.mp4?sig=abc');
    assert.ok(requested[0].signal instanceof AbortSignal);
    assert.equal(result.videoUrl, 'https://cdn.example.com/v.mp4?sig=abc');
    assert.equal(result.lastFrameUrl, 'https://cdn.example.com/l.png');
  });

  test('without outputPath nothing is downloaded', async () => {
    let fetched = 0;
    const provider = fakeProvider({ tasks: [{ status: 'succeeded', videoUrl: 'https://cdn/x.mp4' }], fetch: async () => (fetched++, reply(200, 'x')) });
    const result = await runGeneration(provider, { prompt: 'p' }, { sleepFn: instant });
    assert.equal(fetched, 0);
    assert.equal(result.filePath, undefined);
    assert.equal(result.videoUrl, 'https://cdn/x.mp4');
  });

  test('real Xing adapter end to end: 429 on submit is retried, relative url is resolved and downloaded', async (t) => {
    const dir = await tempDir(t);
    const calls = [];
    const fetch = async (url, init = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`);
      if (url.endsWith('/video-synthesis')) {
        const submits = calls.filter((c) => c.endsWith('/video-synthesis')).length;
        return submits < 3 ? reply(429, { code: 'Throttling', message: 'rate limited' }) : reply(200, { output: { task_id: 'xt-1', task_status: 'PENDING' } });
      }
      if (url.includes('/v1/tasks/')) {
        const polls = calls.filter((c) => c.includes('/v1/tasks/')).length;
        return polls < 2
          ? reply(200, { output: { task_id: 'xt-1', task_status: 'RUNNING' } })
          : reply(200, { output: { task_id: 'xt-1', task_status: 'SUCCEEDED', video_url: '/videos/xt-1.mp4?Signature=s%2B1' } });
      }
      return new Response(Buffer.from('xing-video-bytes'), { status: 200 });
    };
    const phases = [];
    const out = path.join(dir, 'xing.mp4');
    await runGeneration(new XingVideoProvider({ apiKey: 'k', fetch }), { prompt: '雨夜小猫', duration: 5 }, { outputPath: out, sleepFn: instant, onStatus: (s) => phases.push(s.phase) });

    assert.deepEqual(calls, [
      'POST https://api-maas.teleai.com.cn/v1/services/aigc/video-generation/video-synthesis',
      'POST https://api-maas.teleai.com.cn/v1/services/aigc/video-generation/video-synthesis',
      'POST https://api-maas.teleai.com.cn/v1/services/aigc/video-generation/video-synthesis',
      'GET https://api-maas.teleai.com.cn/v1/tasks/xt-1',
      'GET https://api-maas.teleai.com.cn/v1/tasks/xt-1',
      'GET https://api-maas.teleai.com.cn/aipaas-file/lm/videos/xt-1.mp4?Signature=s%2B1',
    ]);
    assert.deepEqual(phases, ['retrying', 'retrying', 'submitted', 'running', 'downloading']);
    assert.equal(await fs.readFile(out, 'utf8'), 'xing-video-bytes');
  });

  test('polling interval grows by 1.25x and is capped at maxPollIntervalMs', async () => {
    const delays = [];
    const provider = fakeProvider({ tasks: [...Array(5).fill({ status: 'running' }), { status: 'succeeded' }] });
    await runGeneration(provider, { prompt: 'p' }, { pollIntervalMs: 100, maxPollIntervalMs: 180, sleepFn: async (ms) => delays.push(ms) });
    assert.deepEqual(delays, [100, 125, 156, 180, 180, 180]);
  });
});

describe('runGeneration: submit retries', () => {
  test('a 429 from submit is retried with backoff (up to 2 retries)', async () => {
    const delays = [];
    const phases = [];
    const provider = fakeProvider({
      submit: (attempt) => {
        if (attempt < 3) throw httpError('fake', 429);
        return { taskId: 'task-after-429' };
      },
    });
    const result = await runGeneration(provider, { prompt: 'p' }, { pollIntervalMs: 7, sleepFn: async (ms) => delays.push(ms), onStatus: (s) => phases.push(s) });
    assert.equal(provider.submitCalls, 3);
    assert.equal(result.taskId, 'task-after-429');
    assert.deepEqual(delays.slice(0, 2), [1500, 3000]);
    const retrying = phases.filter((s) => s.phase === 'retrying');
    assert.deepEqual(retrying.map((s) => [s.attempt, s.delayMs]), [[1, 1500], [2, 3000]]);
    assert.equal(retrying[0].message, '请求太频繁，触发了限流，稍后会自动重试');
    assert.deepEqual(phases.find((s) => s.phase === 'submitted').notes, [], 'notes default to an empty list');
  });

  test('a persistent 503 gives up after 3 submit attempts', async () => {
    const provider = fakeProvider({
      submit: () => {
        throw httpError('fake', 503);
      },
    });
    await assert.rejects(runGeneration(provider, { prompt: 'p' }, { sleepFn: instant }), (err) => err.status === 503 && err.userMessage === '视频服务暂时不可用，请稍后重试');
    assert.equal(provider.submitCalls, 3);
    assert.equal(provider.polled.length, 0);
  });

  test('a network error on submit is NOT retried (the task may already exist and be billed)', async () => {
    const provider = fakeProvider({
      submit: () => {
        throw networkError();
      },
    });
    await assert.rejects(runGeneration(provider, { prompt: 'p' }, { sleepFn: instant }), (err) => err.code === 'NETWORK');
    assert.equal(provider.submitCalls, 1);
  });

  test('a network error from the real Xing adapter is not resubmitted either', async () => {
    let submits = 0;
    const fetch = async () => {
      submits += 1;
      throw new TypeError('fetch failed');
    };
    await assert.rejects(
      runGeneration(new XingVideoProvider({ apiKey: 'k', fetch }), { prompt: 'p' }, { sleepFn: instant }),
      (err) => err.code === 'NETWORK' && err.userMessage === '连接视频服务失败，请检查网络后重试',
    );
    assert.equal(submits, 1);
  });

  test('non-retryable submit errors (401, validation) fail immediately', async () => {
    for (const make of [() => httpError('fake', 401), () => validationError('fake', '提示词不能为空')]) {
      const provider = fakeProvider({
        submit: () => {
          throw make();
        },
      });
      await assert.rejects(runGeneration(provider, { prompt: 'p' }, { sleepFn: instant }), VideoApiError);
      assert.equal(provider.submitCalls, 1);
    }
  });
});

describe('runGeneration: polling outcomes', () => {
  test('resuming with an existing taskId skips submit', async () => {
    const phases = [];
    const provider = fakeProvider({ tasks: [{ status: 'running' }, { status: 'succeeded' }] });
    const result = await runGeneration(provider, { prompt: 'p' }, { taskId: 'old-task', sleepFn: instant, onStatus: (s) => phases.push(s) });
    assert.equal(provider.submitCalls, 0);
    assert.deepEqual(provider.polled, ['old-task', 'old-task']);
    assert.deepEqual(phases[0], { phase: 'resumed', taskId: 'old-task', elapsedMs: phases[0].elapsedMs });
    assert.equal(result.taskId, 'old-task');
  });

  test('a failed task throws a VideoApiError with a readable userMessage', async () => {
    const cases = [
      [{ code: 'DataInspectionFailed', message: '内容审核未通过' }, '视频生成失败：内容审核未通过', 'DataInspectionFailed'],
      [{ code: 'expired' }, '视频生成失败：expired', 'expired'],
      [undefined, '视频生成失败：未知原因', undefined],
    ];
    for (const [error, userMessage, code] of cases) {
      const provider = fakeProvider({ tasks: [{ status: 'running' }, { status: 'failed', error }] });
      await assert.rejects(runGeneration(provider, { prompt: 'p' }, { sleepFn: instant }), (err) => {
        assert.ok(err instanceof VideoApiError);
        assert.equal(err.userMessage, userMessage);
        assert.equal(err.code, code);
        assert.equal(err.provider, 'fake');
        assert.match(err.message, /task task-1 failed/);
        return true;
      });
    }
  });

  test('five "unknown" polls in a row fail the task', async () => {
    const phases = [];
    const provider = fakeProvider({ tasks: [{ status: 'unknown' }] });
    await assert.rejects(
      runGeneration(provider, { prompt: 'p' }, { sleepFn: instant, onStatus: (s) => phases.push(s.phase) }),
      (err) => err.code === 'UNKNOWN_TASK' && err.userMessage === '查不到这个任务，可能已过期，请重新生成',
    );
    assert.equal(provider.polled.length, 5);
    assert.deepEqual(phases, ['submitted', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
  });

  test('the unknown streak resets when a known status comes back', async () => {
    const unknown = { status: 'unknown' };
    const provider = fakeProvider({ tasks: [unknown, unknown, unknown, unknown, { status: 'running' }, unknown, unknown, unknown, unknown, { status: 'succeeded' }] });
    const result = await runGeneration(provider, { prompt: 'p' }, { sleepFn: instant });
    assert.equal(result.taskId, 'task-1');
    assert.equal(provider.polled.length, 10);
  });

  test('transient getTask errors are retried; permanent ones are not', async () => {
    const flaky = fakeProvider({ tasks: [networkError(), httpError('fake', 502), { status: 'succeeded' }] });
    await runGeneration(flaky, { prompt: 'p' }, { sleepFn: instant });
    assert.equal(flaky.polled.length, 3);

    const denied = fakeProvider({ tasks: [httpError('fake', 401), { status: 'succeeded' }] });
    await assert.rejects(runGeneration(denied, { prompt: 'p' }, { sleepFn: instant }), (err) => err.status === 401);
    assert.equal(denied.polled.length, 1);
  });

  test('succeeding without a localFile or videoUrl is an error when a file is expected', async (t) => {
    const dir = await tempDir(t);
    const provider = fakeProvider({ tasks: [{ status: 'succeeded' }] });
    await assert.rejects(
      runGeneration(provider, { prompt: 'p' }, { outputPath: path.join(dir, 'x.mp4'), sleepFn: instant }),
      (err) => err.code === 'NO_VIDEO_URL' && err.userMessage === '生成成功但没有拿到视频地址，请重试',
    );
  });

  test('gives up after timeoutMs', async () => {
    const provider = fakeProvider({ tasks: [{ status: 'running' }] });
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    await assert.rejects(
      runGeneration(provider, { prompt: 'p' }, { timeoutMs: 40, pollIntervalMs: 5, sleepFn: tick }),
      (err) => err.code === 'TIMEOUT' && /还没生成完，可以稍后重试/.test(err.userMessage),
    );
    assert.ok(provider.polled.length >= 2);
  });

  test('an abort signal stops polling', async () => {
    const controller = new AbortController();
    const provider = fakeProvider({
      tasks: [
        () => {
          controller.abort(new Error('user cancelled'));
          return { status: 'running' };
        },
      ],
    });
    await assert.rejects(runGeneration(provider, { prompt: 'p' }, { signal: controller.signal, pollIntervalMs: 1 }), /user cancelled/);
    assert.equal(provider.polled.length, 1);
  });
});

describe('downloadFile', () => {
  test('an expired link (403) is not retried and says so', async (t) => {
    const dir = await tempDir(t);
    let fetched = 0;
    const provider = fakeProvider({ tasks: [{ status: 'succeeded', videoUrl: 'https://cdn/x.mp4' }], fetch: async () => (fetched++, reply(403, 'AccessDenied')) });
    await assert.rejects(
      runGeneration(provider, { prompt: 'p' }, { outputPath: path.join(dir, 'x.mp4'), sleepFn: instant }),
      (err) => err.code === 'DOWNLOAD' && err.status === 403 && err.userMessage === '视频链接已过期，请重新生成',
    );
    assert.equal(fetched, 1);
  });

  test('5xx and network failures are retried twice', async (t) => {
    const dir = await tempDir(t);
    let fetched = 0;
    const flaky = async () => {
      fetched += 1;
      if (fetched === 1) throw new TypeError('socket hang up');
      if (fetched === 2) return reply(502, 'Bad Gateway');
      return new Response('finally', { status: 200 });
    };
    const out = path.join(dir, 'x.mp4');
    const provider = fakeProvider({ tasks: [{ status: 'succeeded', videoUrl: 'https://cdn/x.mp4' }], fetch: flaky });
    await runGeneration(provider, { prompt: 'p' }, { outputPath: out, sleepFn: instant });
    assert.equal(fetched, 3);
    assert.equal(await fs.readFile(out, 'utf8'), 'finally');

    fetched = 0;
    const down = async () => {
      fetched += 1;
      return reply(500, 'oops');
    };
    await assert.rejects(
      runGeneration(fakeProvider({ tasks: [{ status: 'succeeded', videoUrl: 'https://cdn/x.mp4' }], fetch: down }), { prompt: 'p' }, { outputPath: out, sleepFn: instant }),
      (err) => err.code === 'DOWNLOAD' && err.retryable === true && err.userMessage === '视频下载失败，请重试',
    );
    assert.equal(fetched, 3);
  });

  test('downloadFile wraps network errors as retryable DOWNLOAD errors', async (t) => {
    const dir = await tempDir(t);
    await assert.rejects(
      downloadFile(async () => {
        throw new TypeError('getaddrinfo ENOTFOUND');
      }, 'https://cdn/x.mp4', path.join(dir, 'a', 'x.mp4')),
      (err) => err.code === 'DOWNLOAD' && err.retryable === true && err.userMessage === '视频下载失败，请检查网络后重试',
    );
  });
});

describe('runGeneration with the real mock provider', () => {
  test('renders a playable mp4, and prompts containing 模拟失败 fail on purpose', async (t) => {
    const dir = await tempDir(t);
    const provider = new MockVideoProvider({ speed: 100, workDir: path.join(dir, 'work') });
    const okPath = path.join(dir, 'ok.mp4');
    const [ok, failed] = await Promise.allSettled([
      runGeneration(provider, { prompt: '一只橘猫在窗台上打哈欠', duration: 3, ratio: '1:1' }, { outputPath: okPath, pollIntervalMs: 25 }),
      runGeneration(provider, { prompt: '模拟失败：演示重试', duration: 3, ratio: '1:1' }, { outputPath: path.join(dir, 'bad.mp4'), pollIntervalMs: 25 }),
    ]);
    assert.equal(ok.status, 'fulfilled', ok.reason?.stack);
    const head = await fs.readFile(okPath);
    assert.ok(head.length > 1000);
    assert.equal(head.subarray(4, 8).toString('latin1'), 'ftyp', 'output is an ISO-BMFF / mp4 file');
    assert.deepEqual(ok.value.usage, { output_video_duration: 3 });
    assert.equal(ok.value.actualPrompt, '一只橘猫在窗台上打哈欠');

    assert.equal(failed.status, 'rejected');
    assert.equal(failed.reason.code, 'MOCK_FAIL');
    assert.equal(failed.reason.userMessage, '视频生成失败：这是演示用的模拟失败');
    await assert.rejects(fs.access(path.join(dir, 'bad.mp4')), 'nothing is written for a failed task');
  });
});
