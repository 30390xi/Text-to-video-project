import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GENERATED } from '../scripts/sync-skills.js';
import { buildRequest, parseTask, xingVideoUrl } from '../skills/teleai-seedance-video-api/scripts/t2v.mjs';
import { XingVideoProvider } from '../server/providers/xing.js';
import { SeedanceProvider } from '../server/providers/seedance.js';
import { SHOT_LIMITS, TOTAL_LIMITS } from '../server/engine/storyboard.js';
import { STYLE_PRESETS } from '../server/engine/styles.js';
import { CAMERA_STYLES, MOODS } from '../server/engine/presets.js';

/**
 * skills/ 里的 Skill 是"写给 Agent 的编排方法"，必须和应用实际用的规则一致。
 * 这组测试保证：格式符合 Agent Skills 规范、链接有效、规则/模型 ID/接口地址/请求体与代码一致。
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS = path.join(ROOT, 'skills');
const SKILL_NAMES = fs
  .readdirSync(SKILLS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const read = (name) => fs.readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8');

function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) fields[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return fields;
}

describe('skills/ 符合 Agent Skills 格式', () => {
  test('三个 Skill 都在', () => {
    assert.deepEqual(SKILL_NAMES, ['one-minute-director', 'style-swap-lab', 'teleai-seedance-video-api']);
  });

  for (const name of SKILL_NAMES) {
    test(`${name}：frontmatter 合规`, () => {
      const text = read(name);
      const fm = frontmatter(text);
      assert.ok(fm, '有 YAML frontmatter');
      assert.equal(fm.name, name, 'name 与文件夹同名');
      assert.match(fm.name, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'name 只含小写字母、数字和连字符');
      assert.ok(fm.name.length <= 64);
      assert.ok(!/anthropic|claude/.test(fm.name), 'name 不含保留词');
      assert.ok(fm.description && fm.description.length <= 1024, 'description 非空且不超过 1024 字符');
      assert.ok(!/[<>]/.test(fm.description), 'description 里没有 XML 标签');
      assert.ok(text.split('\n').length < 500, 'SKILL.md 保持在 500 行以内');
    });

    test(`${name}：相对链接都指向存在的文件`, () => {
      const text = read(name);
      const links = [...text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)].map((m) => m[1]).filter((l) => !/^[a-z]+:/i.test(l));
      assert.ok(links.length > 0);
      for (const link of links) assert.ok(fs.existsSync(path.join(SKILLS, name, link)), `${link} 存在`);
    });
  }
});

describe('Skill 与代码保持一致', () => {
  test('生成的参考文件是最新的（不一致时运行 npm run skills:sync）', () => {
    for (const [rel, render] of Object.entries(GENERATED)) {
      assert.equal(fs.readFileSync(path.join(ROOT, rel), 'utf8'), render(), rel);
    }
  });

  test('参考文件覆盖全部情绪、镜头偏好和风格', () => {
    const moods = fs.readFileSync(path.join(SKILLS, 'one-minute-director/references/moods-and-cameras.md'), 'utf8');
    for (const m of [...MOODS, ...CAMERA_STYLES]) assert.ok(moods.includes(m.guide), m.id);
    const styles = fs.readFileSync(path.join(SKILLS, 'style-swap-lab/references/styles.md'), 'utf8');
    for (const s of STYLE_PRESETS) assert.ok(styles.includes(s.prompt) && styles.includes(s.motion), s.id);
  });

  test('两个编排 Skill 写的时长规则和代码一致', () => {
    for (const name of ['one-minute-director', 'style-swap-lab']) {
      const text = read(name);
      assert.ok(text.includes(`${SHOT_LIMITS.minShot}–${SHOT_LIMITS.maxShot} 秒`), `${name} 写明每镜时长`);
      assert.ok(text.includes(`${TOTAL_LIMITS.min}–${TOTAL_LIMITS.max} 秒`), `${name} 写明总时长`);
    }
  });

  test('接口 Skill 的模型 ID 和接口地址与适配器一致', () => {
    const text = read('teleai-seedance-video-api');
    const xing = new XingVideoProvider({ apiKey: 'k' });
    const ark = new SeedanceProvider({ apiKey: 'k' });
    assert.ok(text.includes(xing.model));
    assert.ok(text.includes(ark.model));
    assert.ok(text.includes(`${xing.baseUrl}/v1/services/aigc/video-generation/video-synthesis`));
    assert.ok(text.includes(`${xing.baseUrl}/v1/tasks/`));
    assert.ok(text.includes(`${ark.baseUrl}/contents/generations/tasks`));
  });
});

describe('t2v.mjs 和应用里的适配器发出完全相同的请求', () => {
  const cases = [
    { prompt: '雨夜的城市街头，一只橘猫跑过', duration: 5, resolution: '480p', ratio: '16:9' },
    { prompt: '雨夜的城市街头，一只橘猫跑过', duration: 7.4, resolution: '720p', ratio: '9:16', audio: false },
    { prompt: '雨夜的城市街头，一只橘猫跑过', duration: 20, resolution: '480p', ratio: '1:1' },
    { prompt: '雨夜的城市街头，一只橘猫跑过', duration: 3, resolution: '480p', ratio: '16:9', firstFrame: 'https://example.com/first.png' },
  ];
  for (const c of cases) {
    const label = `${c.duration}s ${c.resolution} ${c.ratio}${c.firstFrame ? ' 首帧' : ''}${c.audio === false ? ' 无声' : ''}`;
    test(`天翼：${label}`, () => {
      const app = new XingVideoProvider({ apiKey: 'k' }).buildSubmitBody(c).body;
      assert.deepEqual(buildRequest('xing', c).body, app);
    });
    test(`火山方舟：${label}`, () => {
      const app = new SeedanceProvider({ apiKey: 'k' }).buildSubmitBody(c).body;
      assert.deepEqual(buildRequest('seedance', c).body, app);
    });
  }

  test('天翼视频地址的拼接与适配器一致', () => {
    const xing = new XingVideoProvider({ apiKey: 'k' });
    for (const raw of ['/bucket/a.mp4?X-Amz-Signature=abc', 'bucket/a.mp4?X-Amz-Date=1', '/aipaas-file/lm/bucket/a.mp4', 'https://cdn.example.com/a.mp4']) {
      assert.equal(xingVideoUrl(raw), xing.resolveVideoUrl(raw), raw);
    }
  });

  test('查询结果解析与适配器的状态映射一致', () => {
    assert.equal(parseTask('xing', { output: { task_status: 'RUNNING' } }).status, 'running');
    assert.equal(parseTask('xing', { output: { task_status: 'WHATEVER' } }).status, 'unknown');
    assert.equal(parseTask('xing', { output: { task_status: 'SUCCEEDED', video_url: '/v/a.mp4' } }).videoUrl, 'https://api-maas.teleai.com.cn/aipaas-file/lm/v/a.mp4');
    assert.equal(parseTask('seedance', { status: 'expired' }).status, 'failed');
    assert.equal(parseTask('seedance', { status: 'succeeded', content: { video_url: 'https://x/v.mp4' } }).videoUrl, 'https://x/v.mp4');
  });

  test('天翼的首帧只接受公网地址', () => {
    assert.throws(() => buildRequest('xing', { prompt: 'x', firstFrame: 'data:image/png;base64,AAAA' }), /公网/);
    assert.equal(buildRequest('seedance', { prompt: 'x', firstFrame: 'data:image/png;base64,AAAA' }).body.ratio, 'adaptive');
  });

  test('--dry-run 只打印请求体，不需要 Key', () => {
    const script = path.join(SKILLS, 'teleai-seedance-video-api/scripts/t2v.mjs');
    const out = execFileSync(process.execPath, [script, '--provider', 'seedance', '--prompt', '雨夜的橘猫', '--duration', '6', '--dry-run'], {
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    });
    assert.deepEqual(JSON.parse(out), buildRequest('seedance', { prompt: '雨夜的橘猫', duration: 6 }).body);
  });
});
