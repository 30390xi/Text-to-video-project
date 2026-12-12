import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LlmClient, LlmError, extractJson } from '../server/llm/client.js';
import { Orchestrator } from '../server/llm/index.js';
import { mockDirectorRevision, mockDirectorStoryboard, mockStyleStoryboard } from '../server/llm/mock.js';
import { directorStoryboardMessages } from '../server/llm/prompts.js';
import { MOODS } from '../server/engine/presets.js';
import { Settings } from '../server/settings.js';
import { applyRevisionPlan, normalizeDirectorStory, normalizeStyleStory } from '../server/engine/storyboard.js';

// ---------- fakes ----------

function reply(status, body) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

const chat = (content, extra = {}) => ({ status: 200, body: { model: 'served-model', choices: [{ message: { role: 'assistant', content } }], usage: { total_tokens: 42 }, ...extra } });

/** Replies in order (last one repeats); a reply is { status, body }, an Error to throw, or a function. */
function fakeFetch(...replies) {
  const calls = [];
  async function fetch(url, init = {}) {
    calls.push({ url: String(url), method: init.method, headers: init.headers, body: JSON.parse(init.body), signal: init.signal });
    const next = replies[Math.min(calls.length, replies.length) - 1];
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next(calls.at(-1));
    return reply(next.status, next.body);
  }
  fetch.calls = calls;
  return fetch;
}

function makeClient(fetch, options = {}) {
  const sleeps = [];
  const client = new LlmClient({ baseUrl: 'https://llm.example.com/v1/', apiKey: 'llm-key', model: 'm1', fetch, sleepFn: async (ms) => sleeps.push(ms), ...options });
  return { client, sleeps };
}

const messages = [{ role: 'user', content: '写一个片名' }];

const rejectsLlm = (promise, check) =>
  assert.rejects(promise, (err) => {
    assert.ok(err instanceof LlmError, `expected LlmError, got ${err?.name}`);
    check(err);
    return true;
  });

// ---------- extractJson ----------

describe('extractJson', () => {
  test('plain, fenced and prose-wrapped JSON', () => {
    const cases = [
      ['{"a":1}', { a: 1 }],
      ['  \n {"a":1}\n ', { a: 1 }],
      ['好的，下面是分镜：\n```json\n{"title":"雨夜"}\n```\n希望你喜欢', { title: '雨夜' }],
      ['```\n{"a":[1,2]}\n```', { a: [1, 2] }],
      ['```JSON\n{"a":1}\n```', { a: 1 }],
      ['```javascript\n{"a":1}\n```', { a: 1 }],
      ['Sure! {"a":{"b":"c}"}} Done.', { a: { b: 'c}' } }],
      ['```json\n{"a":1}', { a: 1 }],
    ];
    for (const [input, expected] of cases) assert.deepEqual(extractJson(input), expected, input);
  });

  test('<think> blocks are removed before parsing, even when they contain braces', () => {
    assert.deepEqual(extractJson('<think>先想想 {"draft": true} 嗯</think>\n{"final":true}'), { final: true });
    assert.deepEqual(extractJson('<THINK>a</THINK><think>b { c</think>```json\n{"x":1}\n```'), { x: 1 });
    assert.deepEqual(extractJson('<think>\n多行\n思考\n</think>\n\n```json\n{"shots":[{"id":"s1"}]}\n```'), { shots: [{ id: 's1' }] });
  });

  test('invalid output throws an LlmError with a friendly message', () => {
    for (const input of ['no json here', '```json\n{"a":1,}\n```', '{"a": }', '', undefined, null, '<think>{"only":"thinking"}</think>']) {
      assert.throws(
        () => extractJson(input),
        (err) => err instanceof LlmError && err.userMessage === '大模型返回的格式不对，请重试',
        String(input),
      );
    }
  });
});

// ---------- LlmClient ----------

describe('LlmClient.complete', () => {
  test('sends an OpenAI-compatible chat request', async () => {
    const fetch = fakeFetch(chat('{"title":"雨夜"}'));
    const { client } = makeClient(fetch);
    const res = await client.complete(messages);
    assert.deepEqual(res, { content: '{"title":"雨夜"}', usage: { total_tokens: 42 }, model: 'served-model' });
    const [call] = fetch.calls;
    assert.equal(call.url, 'https://llm.example.com/v1/chat/completions');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.Authorization, 'Bearer llm-key');
    assert.equal(call.headers['Content-Type'], 'application/json');
    assert.ok(call.signal instanceof AbortSignal);
    assert.deepEqual(call.body, { model: 'm1', messages, temperature: 0.7, max_tokens: 4096, stream: false, response_format: { type: 'json_object' } });
  });

  test('json:false omits response_format; model falls back to the configured one', async () => {
    const fetch = fakeFetch({ status: 200, body: { choices: [{ message: { content: '好' } }] } });
    const { client } = makeClient(fetch);
    const res = await client.complete(messages, { json: false, temperature: 0, maxTokens: 16 });
    assert.equal(res.model, 'm1');
    assert.equal('response_format' in fetch.calls[0].body, false);
    assert.equal(fetch.calls[0].body.temperature, 0);
    assert.equal(fetch.calls[0].body.max_tokens, 16);
  });

  test('retries 429 and 5xx with backoff, then succeeds', async () => {
    const fetch = fakeFetch({ status: 429, body: { error: { message: 'slow down' } } }, { status: 502, body: 'Bad Gateway' }, chat('{}'));
    const { client, sleeps } = makeClient(fetch);
    await client.complete(messages);
    assert.equal(fetch.calls.length, 3);
    assert.deepEqual(sleeps, [1500, 3000]);
  });

  test('gives up after 3 attempts with a status-specific message', async () => {
    for (const [status, userMessage] of [
      [503, '大模型服务暂时不可用，请稍后重试'],
      [429, '大模型请求太频繁，请稍后重试'],
    ]) {
      const fetch = fakeFetch({ status, body: { error: { message: 'x' } } });
      const { client } = makeClient(fetch);
      await rejectsLlm(client.complete(messages), (err) => {
        assert.equal(err.status, status);
        assert.equal(err.retryable, true);
        assert.equal(err.userMessage, userMessage);
      });
      assert.equal(fetch.calls.length, 3);
    }
  });

  test('network errors are retried, timeouts are not', async () => {
    const flaky = fakeFetch(new TypeError('fetch failed'), chat('{}'));
    await makeClient(flaky).client.complete(messages);
    assert.equal(flaky.calls.length, 2);

    const slow = fakeFetch(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    await rejectsLlm(makeClient(slow).client.complete(messages), (err) => {
      assert.equal(err.retryable, false);
      assert.equal(err.userMessage, '大模型响应超时，请重试');
    });
    assert.equal(slow.calls.length, 1);

    const offline = fakeFetch(new TypeError('fetch failed'));
    await rejectsLlm(makeClient(offline).client.complete(messages), (err) => assert.equal(err.userMessage, '连接大模型失败，请检查网络'));
    assert.equal(offline.calls.length, 3);
  });

  test('a 400 drops response_format, retries once, and the client remembers', async () => {
    const fetch = fakeFetch({ status: 400, body: { error: { message: 'response_format is not supported' } } }, chat('{"a":1}'));
    const { client } = makeClient(fetch);
    const res = await client.complete(messages);
    assert.equal(res.content, '{"a":1}');
    assert.equal(fetch.calls.length, 2);
    assert.deepEqual(fetch.calls[0].body.response_format, { type: 'json_object' });
    assert.equal('response_format' in fetch.calls[1].body, false);
    await client.complete(messages);
    assert.equal('response_format' in fetch.calls[2].body, false, 'json mode stays off for this client');
  });

  test('other errors are not retried and carry readable messages', async () => {
    const cases = [
      [{ status: 401, body: { error: { message: 'invalid key' } } }, '大模型的 API Key 无效，请在设置里检查'],
      [{ status: 403, body: { message: 'forbidden' } }, '账号还没开通这个大模型，请先到控制台开通'],
      [{ status: 404, body: 'model not found' }, '大模型返回错误（HTTP 404）：model not found'],
    ];
    for (const [response, userMessage] of cases) {
      const fetch = fakeFetch(response);
      await rejectsLlm(makeClient(fetch).client.complete(messages), (err) => {
        assert.equal(err.status, response.status);
        assert.equal(err.userMessage, userMessage);
      });
      assert.equal(fetch.calls.length, 1);
    }
    const badRequest = fakeFetch({ status: 400, body: { error: { message: 'context too long' } } });
    await rejectsLlm(makeClient(badRequest).client.complete(messages, { json: false }), (err) => {
      assert.equal(err.userMessage, '大模型返回错误（HTTP 400）：context too long');
    });
    assert.equal(badRequest.calls.length, 1, 'no response_format to drop, so no second try');
  });

  test('an empty answer is an error', async () => {
    const fetch = fakeFetch(chat(''));
    await rejectsLlm(makeClient(fetch).client.complete(messages), (err) => assert.equal(err.userMessage, '大模型没有返回内容，请重试'));
  });
});

describe('LlmClient.completeJson', () => {
  test('parses fenced / thinking output in a single call', async () => {
    const fetch = fakeFetch(chat('<think>嗯</think>\n```json\n{"title":"雨夜"}\n```'));
    const res = await makeClient(fetch).client.completeJson(messages);
    assert.deepEqual(res, { data: { title: '雨夜' }, usage: { total_tokens: 42 }, model: 'served-model' });
    assert.equal(fetch.calls.length, 1);
  });

  test('asks the model to repair invalid JSON once', async () => {
    const fetch = fakeFetch(chat('片名是《雨夜》'), chat('{"title":"修好了"}', { model: 'repair-model' }));
    const res = await makeClient(fetch).client.completeJson(messages, { temperature: 0.8 });
    assert.deepEqual(res.data, { title: '修好了' });
    assert.equal(res.model, 'repair-model');
    assert.equal(fetch.calls.length, 2);
    assert.equal(fetch.calls[0].body.temperature, 0.8);
    const repair = fetch.calls[1].body;
    assert.equal(repair.temperature, 0.2);
    assert.deepEqual(repair.messages.slice(0, 2), [messages[0], { role: 'assistant', content: '片名是《雨夜》' }]);
    assert.equal(repair.messages[2].role, 'user');
    assert.match(repair.messages[2].content, /不是一个合法的 JSON 对象/);
  });

  test('gives up after one repair attempt', async () => {
    const fetch = fakeFetch(chat('nope'), chat('still nope'));
    await rejectsLlm(makeClient(fetch).client.completeJson(messages), (err) => assert.equal(err.userMessage, '大模型返回的格式不对，请重试'));
    assert.equal(fetch.calls.length, 2);
  });

  test('valid JSON that is not an object (array, null) also gets one repair round', async () => {
    const fetch = fakeFetch(chat('[{"title":"雨夜"}]'), chat('{"title":"雨夜"}'));
    const res = await makeClient(fetch).client.completeJson(messages);
    assert.deepEqual(res.data, { title: '雨夜' });
    assert.equal(fetch.calls.length, 2);

    const nulls = fakeFetch(chat('null'), chat('null'));
    await rejectsLlm(makeClient(nulls).client.completeJson(messages), (err) => assert.equal(err.userMessage, '大模型返回的格式不对，请重试'));
  });
});

// ---------- Orchestrator ----------

describe('Orchestrator', () => {
  const input = { idea: '雨夜捡到小猫', mood: 'suspense', camera: 'cinematic', ratio: '16:9', duration: 20, extra: '' };

  test('uses the built-in templates when no LLM is configured, without any request', async () => {
    let fetched = 0;
    const orchestrator = new Orchestrator({ settings: new Settings({ env: {} }), fetch: async () => (fetched++, reply(500, '')) });
    const { data, source } = await orchestrator.directorStoryboard(input);
    assert.deepEqual(source, { mode: 'template', reason: 'not-configured' });
    assert.equal(data.shots.length, 3);
    const manual = await new Orchestrator({ settings: new Settings({ env: { LLM_PROVIDER: 'mock' } }) }).styleStoryboard({ scene: '雪夜', ratio: '16:9', duration: 15 });
    assert.deepEqual(manual.source, { mode: 'template', reason: 'manual' });
    assert.equal(fetched, 0);
  });

  test('calls the configured LLM and reports the source', async () => {
    const story = { title: '雨夜', characters: [], shots: [{ action: 'a', duration: 10 }, { action: 'b', duration: 10 }] };
    const fetch = fakeFetch(chat(`\`\`\`json\n${JSON.stringify(story)}\n\`\`\``));
    const settings = new Settings({ env: { LLM_PROVIDER: 'custom', LLM_BASE_URL: 'https://llm.example.com/v1', LLM_API_KEY: 'sk-test', LLM_MODEL: 'deepseek-chat' } });
    const orchestrator = new Orchestrator({ settings, fetch });
    const { data, source } = await orchestrator.directorStoryboard(input);
    assert.deepEqual(data, story);
    assert.equal(source.mode, 'llm');
    assert.equal(source.model, 'served-model');
    assert.deepEqual(source.usage, { total_tokens: 42 });
    assert.equal(typeof source.elapsedMs, 'number');
    const body = fetch.calls[0].body;
    assert.equal(fetch.calls[0].url, 'https://llm.example.com/v1/chat/completions');
    assert.equal(fetch.calls[0].headers.Authorization, 'Bearer sk-test');
    assert.equal(body.model, 'deepseek-chat');
    assert.equal(body.temperature, 0.8);
    assert.deepEqual(body.messages, directorStoryboardMessages(input));

    await orchestrator.directorRevision({ story: normalizeDirectorStory(story, { total: 20 }), note: '结尾更悬疑', locked: [] });
    assert.equal(fetch.calls[1].body.temperature, 0.4, 'revisions use a lower temperature');

    const forced = await orchestrator.directorStoryboard(input, { useTemplate: true });
    assert.deepEqual(forced.source, { mode: 'template', reason: 'manual' });
    assert.equal(fetch.calls.length, 2);
  });

  test('reuses one client per configuration, so a dropped response_format is remembered', async () => {
    const story = { title: '雨夜', characters: [], shots: [{ action: 'a', duration: 10 }, { action: 'b', duration: 10 }] };
    // 第一次：带 response_format → 400；去掉后成功。之后的调用不应再带 response_format。
    const fetch = fakeFetch((call) => (call.body.response_format ? reply(400, { error: { message: 'response_format not supported' } }) : reply(200, chat(JSON.stringify(story)).body)));
    const settings = new Settings({ env: { LLM_PROVIDER: 'custom', LLM_BASE_URL: 'https://llm.example.com/v1', LLM_API_KEY: 'sk-test', LLM_MODEL: 'm' } });
    const orchestrator = new Orchestrator({ settings, fetch });
    await orchestrator.directorStoryboard(input);
    assert.equal(fetch.calls.length, 2);
    await orchestrator.directorStoryboard(input);
    assert.equal(fetch.calls.length, 3, 'the second call goes straight to the working request');
    assert.equal(fetch.calls[2].body.response_format, undefined);
  });

  test('the storyboard prompt states the shot-count and duration rules', () => {
    const [system, user] = directorStoryboardMessages(input);
    assert.match(system.content, /镜头数 2–4 个，每个镜头 5–15 秒，所有镜头加起来正好 20 秒/);
    assert.match(system.content, /悬疑/);
    assert.match(user.content, /点子：雨夜捡到小猫/);
    assert.doesNotMatch(user.content, /补充要求/);
  });
});

// ---------- template "LLM" ----------

describe('template storyboards and revisions', () => {
  test('template storyboards fit the duration rules', () => {
    for (const [duration, count] of [
      [15, 3],
      [20, 3],
      [25, 4],
      [30, 4],
    ]) {
      const story = normalizeDirectorStory(mockDirectorStoryboard({ idea: '雨夜捡到小猫', mood: 'warm', camera: 'auto', duration }), { total: duration });
      assert.equal(story.shots.length, count, `director ${duration}s`);
      assert.equal(story.totalDuration, duration);
      const style = normalizeStyleStory(mockStyleStoryboard({ scene: '雪夜', duration }), { total: duration });
      assert.equal(style.totalDuration, duration);
      assert.equal(style.keyShotId, 's2');
    }
  });

  test('director notes are routed to the right shots', () => {
    const story = normalizeDirectorStory(mockDirectorStoryboard({ idea: '雨夜捡到小猫', mood: 'warm', camera: 'auto', duration: 15 }), { total: 15 });
    const targets = (note) => mockDirectorRevision({ story, note }).changes.map((c) => c.shotId);
    assert.deepEqual(targets('只把结尾改得更悬疑'), ['s3']);
    assert.deepEqual(targets('开头节奏再快一点'), ['s1']);
    assert.deepEqual(targets('第二个镜头换成夜景'), ['s2']);
    assert.deepEqual(targets('第3个镜头加点雨'), ['s3']);
    assert.deepEqual(targets('中间加点雨'), ['s2']);
    assert.deepEqual(targets('随便改改'), ['s3'], 'unclear notes fall back to the ending');

    const suspense = mockDirectorRevision({ story, note: '只把结尾改得更悬疑' });
    assert.equal(suspense.changes[0].fields.mood, MOODS.find((m) => m.id === 'suspense').guide);
    assert.match(suspense.summary, /只改「情绪落点」/);
    const diff = applyRevisionPlan(story, suspense).diff;
    assert.deepEqual(diff.map((d) => d.status), ['keep', 'keep', 'update']);
  });

  test('global notes become globalUpdates', () => {
    const story = normalizeDirectorStory(mockDirectorStoryboard({ idea: '雨夜捡到小猫', mood: 'warm', camera: 'auto', duration: 15 }), { total: 15 });
    const warm = mockDirectorRevision({ story, note: '整体换成暖色调' });
    assert.deepEqual(warm.changes, []);
    assert.equal(warm.globalUpdates.visualStyle, `${story.visualStyle}；整体换成暖色调`);
    assert.ok(applyRevisionPlan(story, warm).diff.every((d) => d.status === 'update'));

    const recast = mockDirectorRevision({ story, note: '主角换成扎马尾的小女孩' });
    assert.deepEqual(recast.globalUpdates, { characters: [{ name: '主角', look: '扎马尾的小女孩' }] });
  });

  test('locked targets are skipped with a warning', () => {
    const story = normalizeDirectorStory(mockDirectorStoryboard({ idea: '雨夜捡到小猫', mood: 'warm', camera: 'auto', duration: 15 }), { total: 15 });
    const plan = mockDirectorRevision({ story, note: '只把结尾改得更悬疑', locked: ['s3'] });
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(plan.warnings, ['有镜头已锁定，没有改动']);
  });
});
