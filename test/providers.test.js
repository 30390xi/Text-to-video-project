import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { XingVideoProvider, XING_CAPABILITIES } from '../server/providers/xing.js';
import { SeedanceProvider, SEEDANCE_CAPABILITIES } from '../server/providers/seedance.js';
import { MockVideoProvider, MOCK_CAPABILITIES } from '../server/providers/mock.js';
import { normalizeRequest } from '../server/providers/normalize.js';
import { VideoApiError, httpError } from '../server/providers/errors.js';
import { requestJson, sleep, withRetry } from '../server/providers/http.js';
import { createVideoProvider, isProviderConfigured, PROVIDER_IDS } from '../server/providers/index.js';

// ---------- fake fetch ----------

function reply(status, body) {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status });
}

/**
 * Fake fetch that answers with the given replies in order (the last one repeats) and records every call.
 * A reply is { status, body }, an Error (thrown like a network failure) or a function returning a Response.
 */
function fakeFetch(...replies) {
  const calls = [];
  async function fetch(url, init = {}) {
    calls.push({
      url: String(url),
      method: init.method ?? 'GET',
      headers: init.headers ?? {},
      body: init.body === undefined ? undefined : JSON.parse(init.body),
      signal: init.signal,
    });
    const next = replies[Math.min(calls.length, replies.length) - 1];
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next(calls.at(-1));
    return reply(next.status ?? 200, next.body);
  }
  fetch.calls = calls;
  return fetch;
}

const rejectsWith = (promise, check) =>
  assert.rejects(promise, (err) => {
    check(err);
    return true;
  });

// ---------- Xing ----------

describe('Xing-Video2.0 adapter', () => {
  const make = (fetch, extra = {}) => new XingVideoProvider({ apiKey: 'tele-key', fetch, ...extra });

  test('refuses to start without an API key', () => {
    assert.throws(
      () => new XingVideoProvider({}),
      (err) => err instanceof VideoApiError && err.code === 'NO_API_KEY' && err.provider === 'xing' && /TELEAI_API_KEY/.test(err.userMessage),
    );
  });

  test('text-to-video body: model Xing-Video2.1, uppercase resolution, ratio kept', () => {
    const { body, normalized } = make().buildSubmitBody({ prompt: '  一只橘猫在雨夜奔跑  ', duration: 6, ratio: '9:16' });
    assert.deepEqual(body, {
      model: 'Xing-Video2.1',
      input: { prompt: '一只橘猫在雨夜奔跑' },
      parameters: { resolution: '480P', duration: 6, prompt_extend: false, watermark: false, audio: true, ratio: '9:16' },
    });
    assert.deepEqual(normalized.notes, []);
    assert.equal(make().buildSubmitBody({ prompt: 'p', resolution: '720p' }).body.parameters.resolution, '720P');
    assert.equal(make().buildSubmitBody({ prompt: 'p', resolution: '720P' }).body.parameters.resolution, '720P');
  });

  test('optional parameters: seed, audio, watermark, prompt_extend', () => {
    const { body } = make().buildSubmitBody({ prompt: 'p', seed: 42, audio: false, watermark: true, promptExtend: true });
    assert.equal(body.parameters.seed, 42);
    assert.equal(body.parameters.audio, false);
    assert.equal(body.parameters.watermark, true);
    assert.equal(body.parameters.prompt_extend, true);
    assert.equal('seed' in make().buildSubmitBody({ prompt: 'p' }).body.parameters, false);
  });

  test('first/last frames go into input.media and ratio is omitted', () => {
    const both = make().buildSubmitBody({
      prompt: 'p',
      ratio: '16:9',
      firstFrame: 'https://img.example.com/a.png',
      lastFrame: 'http://img.example.com/b.png',
    }).body;
    assert.deepEqual(both.input.media, [
      { type: 'first_frame', url: 'https://img.example.com/a.png' },
      { type: 'last_frame', url: 'http://img.example.com/b.png' },
    ]);
    assert.equal('ratio' in both.parameters, false);

    const lastOnly = make().buildSubmitBody({ prompt: 'p', lastFrame: 'https://img.example.com/b.png' }).body;
    assert.deepEqual(lastOnly.input.media, [{ type: 'last_frame', url: 'https://img.example.com/b.png' }]);
    assert.equal('ratio' in lastOnly.parameters, false);

    const plain = make().buildSubmitBody({ prompt: 'p', firstFrame: '' }).body;
    assert.equal('media' in plain.input, false);
    assert.equal(plain.parameters.ratio, '16:9');
  });

  test('frame URLs must be public http(s) addresses', () => {
    const cases = [
      ['firstFrame', 'data:image/png;base64,AAAA', '首帧'],
      ['firstFrame', '/uploads/a.png', '首帧'],
      ['lastFrame', 'ftp://example.com/b.png', '尾帧'],
    ];
    for (const [field, url, label] of cases) {
      assert.throws(
        () => make().buildSubmitBody({ prompt: 'p', [field]: url }),
        (err) => err.code === 'VALIDATION' && err.userMessage.includes(label) && err.userMessage.includes('http(s)'),
        `${field}=${url}`,
      );
    }
  });

  test('rejects what Xing cannot do: reference images, odd ratios/resolutions, bad seed, empty prompt', () => {
    const p = make();
    const invalid = [
      [{ prompt: 'p', referenceImages: ['https://x/a.png'] }, /不支持参考图/],
      [{ prompt: 'p', ratio: '2:1' }, /不支持画面比例 2:1/],
      [{ prompt: 'p', resolution: '1080p' }, /不支持 1080p/],
      [{ prompt: 'p', seed: 1.5 }, /seed 必须是整数/],
      [{ prompt: '   ' }, /提示词不能为空/],
      [{ prompt: 'p', duration: 'abc' }, /时长必须是数字/],
    ];
    for (const [req, message] of invalid) {
      assert.throws(() => p.buildSubmitBody(req), (err) => err instanceof VideoApiError && err.code === 'VALIDATION' && message.test(err.userMessage));
    }
  });

  test('submit posts to video-synthesis with bearer auth and returns the task id', async () => {
    const fetch = fakeFetch({ body: { output: { task_id: 'task-1', task_status: 'PENDING' }, request_id: 'req-1' } });
    const res = await make(fetch).submit({ prompt: '小猫', duration: 3 });
    assert.equal(res.taskId, 'task-1');
    assert.equal(res.requestId, 'req-1');
    assert.equal(res.normalized.duration, 5);
    assert.equal(fetch.calls.length, 1);
    const [call] = fetch.calls;
    assert.equal(call.url, 'https://api-maas.teleai.com.cn/v1/services/aigc/video-generation/video-synthesis');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.Authorization, 'Bearer tele-key');
    assert.equal(call.headers['Content-Type'], 'application/json');
    assert.ok(call.signal instanceof AbortSignal, 'requests carry a timeout signal');
    assert.equal(call.body.model, 'Xing-Video2.1');
    assert.equal(call.body.parameters.duration, 5);
  });

  test('custom model and base URL (trailing slash trimmed)', async () => {
    const fetch = fakeFetch({ body: { output: { task_id: 't' } } });
    await make(fetch, { baseUrl: 'http://127.0.0.1:9999///', model: 'Xing-Video9' }).submit({ prompt: 'p' });
    assert.equal(fetch.calls[0].url, 'http://127.0.0.1:9999/v1/services/aigc/video-generation/video-synthesis');
    assert.equal(fetch.calls[0].body.model, 'Xing-Video9');
  });

  test('HTTP errors map to Chinese user messages and retryable flags', async () => {
    const cases = [
      [400, false, '请求参数有误：duration out of range'],
      [401, false, 'API Key 无效或已过期，请检查 .env 里的密钥'],
      [403, false, '账号还没开通这个模型，请先到控制台开通或领取额度'],
      [404, false, '任务不存在或已过期'],
      [429, true, '请求太频繁，触发了限流，稍后会自动重试'],
      [500, true, '视频服务暂时不可用，请稍后重试'],
      [502, true, '视频服务暂时不可用，请稍后重试'],
      [503, true, '视频服务暂时不可用，请稍后重试'],
      [504, true, '视频服务暂时不可用，请稍后重试'],
      [418, false, '视频服务返回错误（HTTP 418）：duration out of range'],
    ];
    for (const [status, retryable, userMessage] of cases) {
      const fetch = fakeFetch({ status, body: { code: 'E1', message: 'duration out of range', request_id: 'rid' } });
      await rejectsWith(make(fetch).submit({ prompt: 'p' }), (err) => {
        assert.ok(err instanceof VideoApiError);
        assert.equal(err.status, status);
        assert.equal(err.retryable, retryable, `retryable for ${status}`);
        assert.equal(err.userMessage, userMessage);
        assert.equal(err.code, 'E1');
        assert.equal(err.requestId, 'rid');
        assert.equal(err.provider, 'xing');
        assert.match(err.message, new RegExp(`HTTP ${status}`));
      });
    }
  });

  test('HTTP 200 with a business code (e.g. 10903) is an error, not a task', async () => {
    const fetch = fakeFetch({ status: 200, body: { code: 10903, message: '参数错误：duration', request_id: 'r-9' } });
    await rejectsWith(make(fetch).submit({ prompt: 'p' }), (err) => {
      assert.equal(err.status, 200);
      assert.equal(err.code, 10903);
      assert.equal(err.retryable, false);
      assert.equal(err.requestId, 'r-9');
      assert.equal(err.userMessage, '请求被拒绝：参数错误：duration');
    });
    // gateway errors nest the code under output
    const gateway = fakeFetch({ status: 200, body: { output: { code: 990004, message: '鉴权失败' } } });
    await rejectsWith(make(gateway).submit({ prompt: 'p' }), (err) => {
      assert.equal(err.code, 990004);
      assert.equal(err.userMessage, '请求被拒绝：鉴权失败');
    });
  });

  test('non-JSON gateway pages and network failures become VideoApiErrors', async () => {
    const html = fakeFetch({ status: 502, body: '<html>Bad Gateway</html>' });
    await rejectsWith(make(html).submit({ prompt: 'p' }), (err) => {
      assert.equal(err.status, 502);
      assert.equal(err.retryable, true);
      assert.match(err.message, /<html>Bad Gateway<\/html>/);
    });

    const cause = new TypeError('fetch failed');
    const offline = fakeFetch(cause);
    await rejectsWith(make(offline).submit({ prompt: 'p' }), (err) => {
      assert.ok(err instanceof VideoApiError);
      assert.equal(err.code, 'NETWORK');
      assert.equal(err.status, undefined, 'network errors carry no HTTP status');
      assert.equal(err.retryable, true);
      assert.equal(err.userMessage, '连接视频服务失败，请检查网络后重试');
      assert.equal(err.cause, cause);
    });
  });

  test('getTask maps task_status values', async () => {
    const expected = { PENDING: 'queued', RUNNING: 'running', SUCCEEDED: 'succeeded', FAILED: 'failed', UNKNOWN: 'unknown', SOMETHING_NEW: 'unknown' };
    for (const [raw, status] of Object.entries(expected)) {
      const fetch = fakeFetch({ body: { output: { task_id: 't', task_status: raw, video_url: '/v/t.mp4' } } });
      const task = await make(fetch).getTask('t');
      assert.equal(task.status, status, raw);
      assert.equal(task.videoUrl, status === 'succeeded' ? 'https://api-maas.teleai.com.cn/aipaas-file/lm/v/t.mp4' : undefined);
      if (status === 'failed') assert.equal(typeof task.error, 'object');
      else assert.equal(task.error, undefined);
    }
  });

  test('getTask queries /v1/tasks/{id} and returns url, prompt and usage', async () => {
    const fetch = fakeFetch({
      body: {
        output: { task_id: 'a/b c', task_status: 'SUCCEEDED', video_url: 'files/a.mp4?Expires=1&Signature=x%2By', actual_prompt: '改写后' },
        usage: { output_video_duration: 5 },
      },
    });
    const task = await make(fetch).getTask('a/b c');
    assert.equal(fetch.calls[0].url, 'https://api-maas.teleai.com.cn/v1/tasks/a%2Fb%20c');
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].headers.Authorization, 'Bearer tele-key');
    assert.equal(fetch.calls[0].headers['Content-Type'], undefined, 'no JSON content type without a body');
    assert.equal(task.taskId, 'a/b c');
    assert.equal(task.videoUrl, 'https://api-maas.teleai.com.cn/aipaas-file/lm/files/a.mp4?Expires=1&Signature=x%2By');
    assert.equal(task.actualPrompt, '改写后');
    assert.deepEqual(task.usage, { output_video_duration: 5 });
  });

  test('failed tasks carry the reason (output first, then top level)', async () => {
    const nested = fakeFetch({ body: { output: { task_status: 'FAILED', code: 'DataInspectionFailed', message: '内容审核未通过' } } });
    assert.deepEqual((await make(nested).getTask('t')).error, { code: 'DataInspectionFailed', message: '内容审核未通过' });
    const top = fakeFetch({ body: { code: 'X1', message: 'top level', output: { task_status: 'FAILED' } } });
    assert.deepEqual((await make(top).getTask('t')).error, { code: 'X1', message: 'top level' });
  });

  test('getTask errors: missing task_status on HTTP 200, and 404', async () => {
    const business = fakeFetch({ body: { code: 990003, message: '请求超时' } });
    await rejectsWith(make(business).getTask('t'), (err) => {
      assert.equal(err.status, 200);
      assert.equal(err.retryable, false);
      assert.equal(err.userMessage, '请求被拒绝：请求超时');
    });
    const missing = fakeFetch({ status: 404, body: { code: 'NotFound', message: 'no such task' } });
    await rejectsWith(make(missing).getTask('t'), (err) => assert.equal(err.userMessage, '任务不存在或已过期'));
  });

  test('resolveVideoUrl prefixes relative signed paths with /aipaas-file/lm exactly once', () => {
    const p = make();
    const base = 'https://api-maas.teleai.com.cn';
    const cases = [
      [undefined, undefined],
      ['', undefined],
      ['https://cdn.example.com/a.mp4?sig=1', 'https://cdn.example.com/a.mp4?sig=1'],
      ['HTTP://cdn.example.com/a.mp4', 'HTTP://cdn.example.com/a.mp4'],
      ['/2026/12/12/t.mp4?Expires=1&Signature=a%2Bb%3D', `${base}/aipaas-file/lm/2026/12/12/t.mp4?Expires=1&Signature=a%2Bb%3D`],
      ['2026/12/12/t.mp4?x=1', `${base}/aipaas-file/lm/2026/12/12/t.mp4?x=1`],
      ['/aipaas-file/lm/2026/t.mp4?x=1', `${base}/aipaas-file/lm/2026/t.mp4?x=1`],
      ['aipaas-file/lm/2026/t.mp4', `${base}/aipaas-file/lm/2026/t.mp4`],
    ];
    for (const [input, expected] of cases) assert.equal(p.resolveVideoUrl(input), expected, String(input));
    assert.equal(make(undefined, { baseUrl: 'http://127.0.0.1:9999/' }).resolveVideoUrl('/x.mp4'), 'http://127.0.0.1:9999/aipaas-file/lm/x.mp4');
  });
});

// ---------- Seedance ----------

describe('Seedance 2.5 Flash adapter', () => {
  const make = (fetch, extra = {}) => new SeedanceProvider({ apiKey: 'ark-key', fetch, ...extra });
  const image = (url, role) => ({ type: 'image_url', image_url: { url }, role });

  test('refuses to start without an API key', () => {
    assert.throws(() => new SeedanceProvider({}), (err) => err.code === 'NO_API_KEY' && /ARK_API_KEY/.test(err.userMessage));
  });

  test('text-to-video body', () => {
    const { body } = make().buildSubmitBody({ prompt: '雨夜小猫', duration: 6, ratio: '9:16', resolution: '720P', audio: false, watermark: true, seed: 7 });
    assert.deepEqual(body, {
      model: 'doubao-seedance-2-5-flash-261115',
      content: [{ type: 'text', text: '雨夜小猫' }],
      resolution: '720p',
      ratio: '9:16',
      duration: 6,
      generate_audio: false,
      watermark: true,
      seed: 7,
    });
    const defaults = make().buildSubmitBody({ prompt: 'p' }).body;
    assert.equal(defaults.duration, 4);
    assert.equal(defaults.ratio, '16:9');
    assert.equal(defaults.generate_audio, true);
    assert.equal('seed' in defaults, false);
  });

  test('first/last frames get roles and force ratio to adaptive', () => {
    const { body } = make().buildSubmitBody({ prompt: 'p', ratio: '9:16', firstFrame: 'https://x/first.png', lastFrame: 'data:image/png;base64,AAAA' });
    assert.deepEqual(body.content, [
      { type: 'text', text: 'p' },
      image('https://x/first.png', 'first_frame'),
      image('data:image/png;base64,AAAA', 'last_frame'),
    ]);
    assert.equal(body.ratio, 'adaptive');
    assert.equal(make().buildSubmitBody({ prompt: 'p', ratio: '1:1', lastFrame: 'https://x/l.png' }).body.ratio, 'adaptive');
  });

  test('reference images: role reference_image, ratio kept, at most 10', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `https://x/ref-${i}.png`);
    const { body } = make().buildSubmitBody({ prompt: 'p', ratio: '9:16', referenceImages: ten });
    assert.equal(body.ratio, '9:16');
    assert.deepEqual(body.content.slice(1), ten.map((u) => image(u, 'reference_image')));
    assert.throws(() => make().buildSubmitBody({ prompt: 'p', referenceImages: [...ten, 'https://x/11.png'] }), (err) => /参考图最多 10 张/.test(err.userMessage));
  });

  test('frames and reference images together is an error', () => {
    assert.throws(
      () => make().buildSubmitBody({ prompt: 'p', firstFrame: 'https://x/f.png', referenceImages: ['https://x/r.png'] }),
      (err) => err.code === 'VALIDATION' && err.userMessage === '首尾帧和参考图不能同时使用',
    );
  });

  test('durations are whole seconds between 4 and 30', () => {
    const p = make();
    const cases = [
      [4.4, 4],
      [7.5, 8],
      [29.6, 30],
      [3, 4],
      [3.6, 4],
      [45, 30],
      ['8', 8],
    ];
    for (const [input, expected] of cases) assert.equal(p.buildSubmitBody({ prompt: 'p', duration: input }).body.duration, expected, String(input));
  });

  test('submit posts to /contents/generations/tasks and returns the task id', async () => {
    const fetch = fakeFetch({ body: { id: 'cgt-2026-abc' } });
    const res = await make(fetch).submit({ prompt: 'p', duration: 5 });
    assert.equal(res.taskId, 'cgt-2026-abc');
    assert.equal(fetch.calls[0].url, 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks');
    assert.equal(fetch.calls[0].method, 'POST');
    assert.equal(fetch.calls[0].headers.Authorization, 'Bearer ark-key');
    assert.equal(fetch.calls[0].body.duration, 5);
  });

  test('HTTP errors use the Ark error object', async () => {
    const cases = [
      [400, { code: 'InvalidParameter', message: 'duration invalid' }, false, '请求参数有误：duration invalid'],
      [401, { code: 'AuthenticationError', message: 'bad key' }, false, 'API Key 无效或已过期，请检查 .env 里的密钥'],
      [403, { code: 'AccessDenied', message: 'not activated' }, false, '账号还没开通这个模型，请先到控制台开通或领取额度'],
      [429, { code: 'RateLimitExceeded', message: 'slow down' }, true, '请求太频繁，触发了限流，稍后会自动重试'],
      [500, { code: 'InternalServiceError', message: 'oops' }, true, '视频服务暂时不可用，请稍后重试'],
    ];
    for (const [status, error, retryable, userMessage] of cases) {
      const fetch = fakeFetch({ status, body: { error, request_id: 'ark-req' } });
      await rejectsWith(make(fetch).submit({ prompt: 'p' }), (err) => {
        assert.equal(err.provider, 'seedance');
        assert.equal(err.status, status);
        assert.equal(err.code, error.code);
        assert.equal(err.retryable, retryable);
        assert.equal(err.userMessage, userMessage);
        assert.equal(err.requestId, 'ark-req');
      });
    }
    // HTTP 200 without a task id is not mistaken for success
    await rejectsWith(make(fakeFetch({ body: {} })).submit({ prompt: 'p' }), (err) => assert.equal(err.retryable, false));
  });

  test('status mapping: cancelled and expired count as failed', async () => {
    const cases = [
      ['queued', 'queued', undefined],
      ['running', 'running', undefined],
      ['succeeded', 'succeeded', undefined],
      ['failed', 'failed', { code: 'OutputVideoSensitiveContentDetected', message: '输出内容审核未通过' }],
      ['cancelled', 'failed', { code: 'cancelled', message: '任务已取消' }],
      ['expired', 'failed', { code: 'expired', message: '任务已过期' }],
      ['paused', 'unknown', undefined],
    ];
    for (const [raw, status, error] of cases) {
      const fetch = fakeFetch({
        body: {
          id: 'cgt-1',
          status: raw,
          content: { video_url: 'https://ark-cdn.example.com/v.mp4', last_frame_url: 'https://ark-cdn.example.com/last.png' },
          usage: { completion_tokens: 108900 },
          ...(raw === 'failed' ? { error: { code: 'OutputVideoSensitiveContentDetected', message: '输出内容审核未通过' } } : {}),
        },
      });
      const task = await make(fetch).getTask('cgt-1');
      assert.equal(task.status, status, raw);
      assert.deepEqual(task.error, error, raw);
      assert.equal(task.videoUrl, status === 'succeeded' ? 'https://ark-cdn.example.com/v.mp4' : undefined);
      assert.equal(task.lastFrameUrl, 'https://ark-cdn.example.com/last.png');
      assert.deepEqual(task.usage, { completion_tokens: 108900 });
      assert.equal(fetch.calls[0].url, 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/cgt-1');
    }
  });

  test('getTask 404 maps to an expired-task message', async () => {
    const fetch = fakeFetch({ status: 404, body: { error: { code: 'ResourceNotFound', message: 'task not found' } } });
    await rejectsWith(make(fetch).getTask('gone'), (err) => {
      assert.equal(err.code, 'ResourceNotFound');
      assert.equal(err.userMessage, '任务不存在或已过期');
    });
  });
});

// ---------- normalize ----------

describe('normalizeRequest', () => {
  test('fills defaults and trims the prompt', () => {
    const r = normalizeRequest({ prompt: '  hello  ' }, XING_CAPABILITIES, 'xing');
    assert.deepEqual(r, {
      prompt: 'hello',
      duration: 5,
      resolution: '480p',
      ratio: '16:9',
      firstFrame: undefined,
      lastFrame: undefined,
      referenceImages: [],
      audio: true,
      watermark: false,
      promptExtend: false,
      seed: undefined,
      notes: [],
    });
  });

  test('clamps the duration into the provider range and explains it in notes', () => {
    const low = normalizeRequest({ prompt: 'p', duration: 3 }, XING_CAPABILITIES, 'xing');
    assert.equal(low.duration, 5);
    assert.deepEqual(low.notes, ['时长 3 秒超出 天翼 Xing-Video2.0 支持的 5–15 秒，已改为 5 秒']);
    const high = normalizeRequest({ prompt: 'p', duration: 20 }, XING_CAPABILITIES, 'xing');
    assert.equal(high.duration, 15);
    assert.match(high.notes[0], /已改为 15 秒/);
    const seedanceLow = normalizeRequest({ prompt: 'p', duration: 3.6 }, SEEDANCE_CAPABILITIES, 'seedance');
    assert.equal(seedanceLow.duration, 4);
    assert.deepEqual(seedanceLow.notes, ['时长 3.6 秒超出 火山方舟 Seedance 2.5 Flash 支持的 4–30 秒，已改为 4 秒']);
  });

  test('rounds to whole seconds only for integer-duration providers', () => {
    const seedance = normalizeRequest({ prompt: 'p', duration: 7.4 }, SEEDANCE_CAPABILITIES, 'seedance');
    assert.equal(seedance.duration, 7);
    assert.deepEqual(seedance.notes, ['火山方舟 Seedance 2.5 Flash 只支持整数秒，时长已从 7.4 秒改为 7 秒']);
    const xing = normalizeRequest({ prompt: 'p', duration: 7.5 }, XING_CAPABILITIES, 'xing');
    assert.equal(xing.duration, 7.5);
    assert.deepEqual(xing.notes, []);
    const exact = normalizeRequest({ prompt: 'p', duration: 8 }, SEEDANCE_CAPABILITIES, 'seedance');
    assert.deepEqual(exact.notes, []);
  });

  test('a missing duration means the provider minimum, without a note', () => {
    assert.equal(normalizeRequest({ prompt: 'p' }, SEEDANCE_CAPABILITIES, 'seedance').duration, 4);
    assert.equal(normalizeRequest({ prompt: 'p' }, MOCK_CAPABILITIES, 'mock').duration, 3);
    assert.deepEqual(normalizeRequest({ prompt: 'p' }, XING_CAPABILITIES, 'xing').notes, []);
  });

  test('resolution is case-insensitive and validated', () => {
    assert.equal(normalizeRequest({ prompt: 'p', resolution: '720P' }, XING_CAPABILITIES, 'xing').resolution, '720p');
    assert.throws(() => normalizeRequest({ prompt: 'p', resolution: '4k' }, XING_CAPABILITIES, 'xing'), /不支持 4k/);
  });
});

// ---------- http helpers ----------

describe('http helpers', () => {
  test('withRetry retries retryable errors with exponential backoff', async () => {
    const delays = [];
    const retries = [];
    let calls = 0;
    const result = await withRetry(
      async (attempt) => {
        calls += 1;
        if (attempt < 2) throw Object.assign(new Error(`fail ${attempt}`), { retryable: true });
        return 'ok';
      },
      { retries: 3, baseDelayMs: 100, sleepFn: async (ms) => delays.push(ms), onRetry: (err, attempt, ms) => retries.push([err.message, attempt, ms]) },
    );
    assert.equal(result, 'ok');
    assert.equal(calls, 3);
    assert.deepEqual(delays, [100, 200]);
    assert.deepEqual(retries, [['fail 0', 1, 100], ['fail 1', 2, 200]]);
  });

  test('withRetry gives up after `retries` and never retries non-retryable errors', async () => {
    let calls = 0;
    const always = () => {
      calls += 1;
      throw Object.assign(new Error('busy'), { retryable: true });
    };
    await assert.rejects(withRetry(always, { retries: 2, sleepFn: async () => {} }), /busy/);
    assert.equal(calls, 3);

    calls = 0;
    const fatal = () => {
      calls += 1;
      throw new Error('fatal');
    };
    await assert.rejects(withRetry(fatal, { retries: 5, sleepFn: async () => {} }), /fatal/);
    assert.equal(calls, 1);

    calls = 0;
    await assert.rejects(withRetry(always, { retries: 5, shouldRetry: () => false, sleepFn: async () => {} }), /busy/);
    assert.equal(calls, 1);
  });

  test('sleep resolves after the delay and rejects when aborted', async () => {
    const started = Date.now();
    await sleep(20);
    assert.ok(Date.now() - started >= 15);

    const pre = new AbortController();
    pre.abort(new Error('already'));
    await assert.rejects(sleep(10_000, pre.signal), /already/);

    const mid = new AbortController();
    const pending = sleep(10_000, mid.signal);
    mid.abort(new Error('stop'));
    await assert.rejects(pending, /stop/);
  });

  test('requestJson: JSON body only when given, tolerant parsing of replies', async () => {
    const fetch = fakeFetch({ status: 200, body: '' }, { status: 503, body: 'Service Unavailable' }, { status: 201, body: { a: 1 } });
    const empty = await requestJson(fetch, 'x', 'https://h/a', { headers: { Authorization: 'Bearer k' } });
    assert.deepEqual(empty, { status: 200, ok: true, json: null, text: '' });
    assert.deepEqual(fetch.calls[0].headers, { Authorization: 'Bearer k' });
    assert.equal(fetch.calls[0].body, undefined);

    const text = await requestJson(fetch, 'x', 'https://h/b');
    assert.deepEqual(text, { status: 503, ok: false, json: null, text: 'Service Unavailable' });

    const created = await requestJson(fetch, 'x', 'https://h/c', { method: 'POST', headers: { Authorization: 'Bearer k' }, body: { q: 1 } });
    assert.deepEqual(created.json, { a: 1 });
    assert.deepEqual(fetch.calls[2].headers, { 'Content-Type': 'application/json', Authorization: 'Bearer k' });
    assert.deepEqual(fetch.calls[2].body, { q: 1 });
  });

  test('httpError keeps the technical detail in message and the friendly text in userMessage', () => {
    const err = httpError('xing', 500, { code: 'E', message: 'boom', requestId: 'r' });
    assert.equal(err.message, '[xing] HTTP 500 E: boom');
    assert.equal(err.userMessage, '视频服务暂时不可用，请稍后重试');
    assert.equal(err.name, 'VideoApiError');
  });
});

// ---------- factory + mock ----------

describe('provider factory and mock provider', () => {
  test('createVideoProvider builds each adapter from settings', () => {
    const fetch = async () => reply(200, {});
    const xing = createVideoProvider('xing', { teleaiApiKey: 'k1' }, { fetch });
    assert.ok(xing instanceof XingVideoProvider);
    assert.equal(xing.model, 'Xing-Video2.1', 'falls back to the model id the API actually accepts');
    assert.equal(xing.fetch, fetch);
    const seedance = createVideoProvider('seedance', { arkApiKey: 'k2', arkVideoModel: 'doubao-x' }, { fetch });
    assert.ok(seedance instanceof SeedanceProvider);
    assert.equal(seedance.model, 'doubao-x');
    const mock = createVideoProvider('mock', { mockSpeed: 4 }, { workDir: '/tmp/x' });
    assert.ok(mock instanceof MockVideoProvider);
    assert.equal(mock.speed, 4);
    assert.throws(() => createVideoProvider('sora', {}), /未知的视频模型：sora/);
    assert.throws(() => createVideoProvider('xing', {}), (err) => err.code === 'NO_API_KEY');
    assert.deepEqual(PROVIDER_IDS, ['xing', 'seedance', 'mock']);
  });

  test('isProviderConfigured looks at the matching key', () => {
    assert.equal(isProviderConfigured('xing', { teleaiApiKey: 'k' }), true);
    assert.equal(isProviderConfigured('xing', { arkApiKey: 'k' }), false);
    assert.equal(isProviderConfigured('seedance', { arkApiKey: 'k' }), true);
    assert.equal(isProviderConfigured('mock', {}), true);
    assert.equal(isProviderConfigured('nope', { teleaiApiKey: 'k' }), false);
  });

  test('mock provider: speed floor, request normalization, lost tasks', async () => {
    assert.equal(new MockVideoProvider({ speed: 0 }).speed, 1);
    assert.equal(new MockVideoProvider({ speed: 0.01 }).speed, 0.1);
    assert.equal(new MockVideoProvider({ speed: 'fast' }).speed, 1);
    const mock = new MockVideoProvider({ speed: 2 });
    const { body, normalized } = mock.buildSubmitBody({ prompt: ' 演示 ', duration: 40, ratio: '9:16' });
    assert.deepEqual(body, { prompt: '演示', duration: 15, ratio: '9:16', resolution: '480p' });
    assert.equal(normalized.notes.length, 1);
    const lost = await mock.getTask('mock-does-not-exist');
    assert.equal(lost.status, 'failed');
    assert.equal(lost.error.code, 'MOCK_LOST');
  });
});
