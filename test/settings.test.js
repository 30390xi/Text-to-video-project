import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Settings, TELEAI_LLM_BASE_URL, maskSecret } from '../server/settings.js';

async function settingsFile(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-settings-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, 'nested', 'settings.json');
}

async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof data === 'string' ? data : JSON.stringify(data));
}

describe('Settings precedence', () => {
  test('defaults with an empty environment', () => {
    const { values } = new Settings({ env: {} });
    assert.deepEqual(values, {
      videoProvider: 'xing',
      resolution: '480p',
      teleaiApiKey: '',
      teleaiVideoModel: 'Xing-Video2.1',
      arkApiKey: '',
      arkVideoModel: 'doubao-seedance-2-5-flash-261115',
      llmProvider: 'teleai',
      llmBaseUrl: '',
      llmApiKey: '',
      llmModel: 'TeleChat3-438B-A24B',
      xingConcurrency: 2,
      seedanceConcurrency: 3,
      mockSpeed: 1,
    });
  });

  test('environment overrides defaults (trimmed strings, coerced numbers, blanks ignored)', () => {
    const settings = new Settings({
      env: {
        VIDEO_PROVIDER: ' mock ',
        MOCK_SPEED: '20',
        XING_CONCURRENCY: 'abc',
        SEEDANCE_CONCURRENCY: '0',
        VIDEO_RESOLUTION: '   ',
        TELEAI_API_KEY: 'tk-1234567890',
        ARK_VIDEO_MODEL: 'doubao-seedance-x',
        UNRELATED: 'x',
      },
    });
    const v = settings.values;
    assert.equal(v.videoProvider, 'mock');
    assert.equal(v.mockSpeed, 20);
    assert.equal(v.xingConcurrency, 2, 'non-numeric falls back to the default');
    assert.equal(v.seedanceConcurrency, 3, 'non-positive falls back to the default');
    assert.equal(v.resolution, '480p', 'blank env values are ignored');
    assert.equal(v.teleaiApiKey, 'tk-1234567890');
    assert.equal(v.arkVideoModel, 'doubao-seedance-x');
    assert.equal('UNRELATED' in v, false);
    assert.equal(settings.get('mockSpeed'), 20);
  });

  test('saved settings override the environment; unknown keys are ignored', async (t) => {
    const file = await settingsFile(t);
    await writeJson(file, { videoProvider: 'seedance', arkApiKey: 'ark-saved', mockSpeed: '3', xingConcurrency: -1, somethingElse: 1 });
    const settings = await new Settings({ file, env: { VIDEO_PROVIDER: 'mock', ARK_API_KEY: 'ark-env', MOCK_SPEED: '20' } }).load();
    const v = settings.values;
    assert.equal(v.videoProvider, 'seedance');
    assert.equal(v.arkApiKey, 'ark-saved');
    assert.equal(v.mockSpeed, 3);
    assert.equal(v.xingConcurrency, 2);
    assert.equal('somethingElse' in v, false);
  });

  test('a missing file is fine; a corrupt file is reported and ignored', async (t) => {
    const file = await settingsFile(t);
    const missing = await new Settings({ file, env: { VIDEO_PROVIDER: 'mock' } }).load();
    assert.equal(missing.values.videoProvider, 'mock');

    await writeJson(file, '{ not json');
    const warn = t.mock.method(console, 'warn', () => {});
    const corrupt = await new Settings({ file, env: { VIDEO_PROVIDER: 'mock' } }).load();
    assert.equal(corrupt.values.videoProvider, 'mock');
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0].arguments[0]), /读取设置失败/);
  });
});

describe('Settings.update', () => {
  test('persists overrides to disk, emits change and survives a reload', async (t) => {
    const file = await settingsFile(t);
    const settings = await new Settings({ file, env: { TELEAI_API_KEY: 'env-key' } }).load();
    const events = [];
    settings.on('change', (values) => events.push(values));

    const values = await settings.update({ videoProvider: 'mock', mockSpeed: '5', llmModel: '  Xing4.1-Preview  ', teleaiApiKey: undefined, bogus: 'x' });
    assert.equal(values.videoProvider, 'mock');
    assert.equal(values.mockSpeed, 5);
    assert.equal(values.llmModel, 'Xing4.1-Preview');
    assert.equal(values.teleaiApiKey, 'env-key', 'undefined means "unchanged"');
    assert.equal(events.length, 1);
    assert.deepEqual(events[0], values);

    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.deepEqual(saved, { videoProvider: 'mock', mockSpeed: 5, llmModel: 'Xing4.1-Preview' });
    if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600, 'the file holding API keys is private');
    await assert.rejects(fs.access(`${file}.tmp`), 'no temp file left behind');

    const reloaded = await new Settings({ file, env: { TELEAI_API_KEY: 'env-key' } }).load();
    assert.deepEqual(reloaded.values, settings.values);

    await settings.update({ resolution: '720p' });
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { videoProvider: 'mock', mockSpeed: 5, llmModel: 'Xing4.1-Preview', resolution: '720p' });
  });

  test('secrets: trimmed when set; clearing removes the saved value and .env applies again', async (t) => {
    const file = await settingsFile(t);
    const settings = await new Settings({ file, env: { TELEAI_API_KEY: 'env-key' } }).load();
    assert.equal(settings.publicView().keySources.teleaiApiKey, 'env');
    await settings.update({ arkApiKey: '  ark-pasted-key-123  ', teleaiApiKey: 'ui-key-456' });
    assert.equal(settings.values.arkApiKey, 'ark-pasted-key-123');
    assert.equal(settings.values.teleaiApiKey, 'ui-key-456', 'a key saved in the UI overrides .env');
    assert.deepEqual(settings.publicView().keySources, { teleaiApiKey: 'saved', arkApiKey: 'saved', llmApiKey: '' });
    await settings.update({ arkApiKey: '   ', teleaiApiKey: '' });
    assert.equal(settings.values.arkApiKey, '');
    assert.equal(settings.values.teleaiApiKey, 'env-key', 'clearing the saved key falls back to .env');
    assert.equal(settings.publicView().keySources.teleaiApiKey, 'env');
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), {});
  });

  test('invalid values are rejected and nothing is changed or written', async (t) => {
    const file = await settingsFile(t);
    const settings = await new Settings({ file, env: {} }).load();
    const cases = [
      [{ mockSpeed: 9, videoProvider: 'sora' }, '未知的视频模型：sora'],
      [{ llmProvider: 'openai' }, '未知的大模型来源：openai'],
      [{ resolution: '1080p' }, '清晰度只能是 480p 或 720p'],
    ];
    for (const [patch, message] of cases) {
      await assert.rejects(settings.update(patch), { message });
    }
    assert.equal(settings.values.mockSpeed, 1, 'no partial update');
    await assert.rejects(fs.access(file), 'nothing persisted');
  });

  test('null is not stored as the string "null"', async () => {
    const settings = new Settings({ env: {} });
    await settings.update({ llmApiKey: null, llmBaseUrl: null });
    assert.notEqual(settings.values.llmApiKey, 'null');
    assert.notEqual(settings.values.llmBaseUrl, 'null');
    assert.equal(settings.llmConfig().mode, 'mock');
  });
});

describe('Settings views', () => {
  test('maskSecret', () => {
    assert.equal(maskSecret(''), '');
    assert.equal(maskSecret(undefined), '');
    assert.equal(maskSecret('short'), '••••');
    assert.equal(maskSecret('0123456789'), '••••');
    assert.equal(maskSecret('sk-1234567890abcd'), 'sk-1••••abcd');
  });

  test('publicView masks every secret and summarizes providers', () => {
    const secrets = { TELEAI_API_KEY: 'tele-secret-0001', ARK_API_KEY: 'ark-secret-0002', LLM_API_KEY: 'llm-secret-0003' };
    const view = new Settings({ env: { ...secrets, VIDEO_PROVIDER: 'seedance' } }).publicView();
    const json = JSON.stringify(view);
    for (const secret of Object.values(secrets)) assert.equal(json.includes(secret), false, `${secret} leaked`);
    assert.deepEqual(view.keys, { teleaiApiKey: 'tele••••0001', arkApiKey: 'ark-••••0002', llmApiKey: 'llm-••••0003' });
    assert.deepEqual(
      view.providers.map((p) => [p.id, p.configured, p.active]),
      [
        ['xing', true, false],
        ['seedance', true, true],
        ['mock', true, false],
      ],
    );
    assert.deepEqual(view.llm, { mode: 'live', reason: undefined, model: 'TeleChat3-438B-A24B', provider: 'teleai' });

    const bare = new Settings({ env: {} }).publicView();
    assert.deepEqual(bare.keys, { teleaiApiKey: '', arkApiKey: '', llmApiKey: '' });
    assert.deepEqual(bare.providers.map((p) => p.configured), [false, false, true]);
    assert.deepEqual(bare.llm, { mode: 'mock', reason: 'not-configured', model: null, provider: 'teleai' });
  });

  test('llmConfig falls back to the built-in templates without a key', () => {
    const cfg = (env) => new Settings({ env }).llmConfig();
    assert.deepEqual(cfg({}), { mode: 'mock', reason: 'not-configured' });
    assert.deepEqual(cfg({ TELEAI_API_KEY: 'tk' }), { mode: 'live', provider: 'teleai', baseUrl: TELEAI_LLM_BASE_URL, apiKey: 'tk', model: 'TeleChat3-438B-A24B' });
    assert.equal(cfg({ TELEAI_API_KEY: 'tk', LLM_API_KEY: 'llm' }).apiKey, 'llm', 'a dedicated LLM key wins');
    assert.deepEqual(cfg({ LLM_PROVIDER: 'custom', TELEAI_API_KEY: 'tk' }), { mode: 'mock', reason: 'not-configured' }, 'custom never borrows the TeleAI key');
    assert.deepEqual(cfg({ LLM_PROVIDER: 'custom', LLM_API_KEY: 'k' }), { mode: 'mock', reason: 'not-configured' }, 'custom needs a base URL');
    assert.deepEqual(cfg({ LLM_PROVIDER: 'custom', LLM_API_KEY: 'k', LLM_BASE_URL: 'https://api.deepseek.com/v1', LLM_MODEL: 'deepseek-chat' }), {
      mode: 'live',
      provider: 'custom',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'k',
      model: 'deepseek-chat',
    });
    assert.deepEqual(cfg({ LLM_PROVIDER: 'mock', TELEAI_API_KEY: 'tk', LLM_API_KEY: 'k' }), { mode: 'mock', reason: 'manual' });
  });
});
