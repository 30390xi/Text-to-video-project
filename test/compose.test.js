import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectorPrompt, buildStylePrompt, promptLength } from '../server/engine/compose.js';
import { STYLE_PRESETS, customStyle, findStyle } from '../server/engine/styles.js';
import { applyRevisionPlan, normalizeDirectorStory } from '../server/engine/storyboard.js';

const directorStory = () =>
  normalizeDirectorStory(
    {
      visualStyle: '电影质感，暖色调。',
      setting: '雨夜的便利店门口；',
      characters: [
        { name: '小明', look: '黑色短发，米白外套，' },
        { name: '小红', look: '扎马尾，红色雨衣' },
      ],
      shots: [
        { action: '小明撑伞走来', shotSize: '全景', camera: '缓慢推近', mood: '安静', sound: '雨声' },
        { action: '小红在屋檐下躲雨', shotSize: '中景' },
        { action: '雨滴落在积水里', shotSize: '特写' },
      ],
    },
    { total: 15 },
  );

describe('buildDirectorPrompt', () => {
  test('repeats style, setting and only the cast of this shot, without trailing punctuation', () => {
    const story = directorStory();
    assert.equal(
      buildDirectorPrompt(story, story.shots[0]),
      [
        '电影质感，暖色调。',
        '场景：雨夜的便利店门口。',
        '镜头：全景，缓慢推近。',
        '画面：小明撑伞走来。',
        '人物：小明：黑色短发，米白外套。',
        '氛围：安静。',
        '声音：雨声。',
        '要求：人物外观和服装前后一致；画面中不要出现文字、字幕和水印。',
      ].join('\n'),
    );
    const empty = buildDirectorPrompt(story, story.shots[2]);
    assert.doesNotMatch(empty, /人物：|氛围：|声音：/, 'empty sections are left out');
    assert.match(empty, /镜头：特写，固定机位。/);
  });

  test("a character's new look changes only the prompts of shots that character is in", () => {
    const story = directorStory();
    const before = story.shots.map((s) => buildDirectorPrompt(story, s));
    const { story: revised, diff } = applyRevisionPlan(story, { globalUpdates: { characters: [{ name: '小红', look: '短发，绿色雨衣' }] } });
    const after = revised.shots.map((s) => buildDirectorPrompt(revised, s));
    assert.deepEqual(
      after.map((p, i) => p !== before[i]),
      diff.map((d) => d.status === 'update'),
      'prompt changes line up with the revision diff (so reuse by fingerprint matches "keep")',
    );
    assert.deepEqual(diff.map((d) => d.status), ['keep', 'update', 'keep']);
  });
});

describe('buildStylePrompt', () => {
  const story = {
    setting: '雪夜的森林',
    characters: [{ name: '小狐狸', identity: '狐狸', traits: '橙色毛，红围巾' }, { name: '小兔子', identity: '', traits: '白色' }],
    shots: [{ id: 's1', shotSize: '中景', camera: '跟拍', action: '小狐狸提着灯笼带小兔子回家', characters: ['小狐狸', '小兔子'], sound: '踩雪声' }],
  };

  test('puts the style first and keeps the content identical across styles', () => {
    const paper = buildStylePrompt(story, story.shots[0], findStyle('paper-cut'));
    const clay = buildStylePrompt(story, story.shots[0], findStyle('clay'));
    assert.ok(paper.startsWith(`画面风格：${findStyle('paper-cut').prompt}。整段视频始终保持这一风格。`));
    assert.match(paper, /角色（外形特征保持不变）：小狐狸（狐狸）：橙色毛，红围巾；小兔子（角色）：白色。/);
    assert.match(paper, /动态：/);
    const content = (p) => p.split('\n').filter((line) => !line.startsWith('画面风格：') && !line.startsWith('动态：'));
    assert.deepEqual(content(paper), content(clay));
    assert.doesNotMatch(buildStylePrompt(story, story.shots[0], customStyle('水彩', '水彩画')), /动态：/, 'custom styles have no motion line');
  });

  test('promptLength counts characters, not UTF-16 units', () => {
    assert.equal(promptLength(['一二三', 'ab', '🎬']), 6);
  });
});

describe('style presets and custom styles', () => {
  test('preset ids are unique and resolvable', () => {
    const ids = STYLE_PRESETS.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ['paper-cut', 'clay', 'ink']) assert.equal(findStyle(id)?.id, id);
    assert.equal(findStyle('nope'), undefined);
  });

  test('customStyle cleans its input and is stable for the same input', () => {
    const style = customStyle('  我的超级无敌水彩风格  ', '  水彩画，\n 柔和晕染  ');
    assert.equal(style.name, '我的超级无敌水彩');
    assert.equal(style.prompt, '水彩画， 柔和晕染');
    assert.equal(style.custom, true);
    assert.equal(customStyle('', 'x').name, '自定义');
    assert.equal(customStyle('水彩', '柔和').id, customStyle('水彩', '柔和').id);
    assert.equal(customStyle('', 'y'.repeat(500)).prompt.length, 120);
  });

  test('different custom styles get different ids', () => {
    assert.notEqual(customStyle('', '水彩画，柔和晕染').id, customStyle('', '赛博朋克霓虹').id);
    assert.notEqual(customStyle('wc', 'soft watercolor').id, customStyle('wc', 'soft pencil').id);
  });
});
