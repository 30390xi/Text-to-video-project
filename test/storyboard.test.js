import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRevisionPlan,
  clampTotal,
  normalizeDirectorStory,
  normalizeStyleStory,
  rebalanceDurations,
  sanitizeEditedStory,
  shotCountRange,
  SHOT_LIMITS,
  text,
} from '../server/engine/storyboard.js';

const sum = (list) => list.reduce((a, b) => a + b, 0);

/** Small deterministic PRNG so the property checks are reproducible. */
function prng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

describe('rebalanceDurations', () => {
  /** Without `limits` the function's own default (SHOT_LIMITS, 5–15 s) is used. */
  const checkInvariants = (durations, total, limits) => {
    const out = limits ? rebalanceDurations(durations, total, limits) : rebalanceDurations(durations, total);
    const { minShot, maxShot } = limits ?? SHOT_LIMITS;
    const n = durations.length;
    const target = Math.min(n * maxShot, Math.max(n * minShot, Math.round(total)));
    const label = JSON.stringify({ durations, total, out });
    assert.equal(out.length, n, label);
    assert.ok(out.every(Number.isInteger), `whole seconds: ${label}`);
    assert.ok(out.every((d) => d >= minShot && d <= maxShot), `bounds: ${label}`);
    assert.equal(sum(out), target, `sum: ${label}`);
  };

  test('hand-picked inputs keep sum and bounds', () => {
    const cases = [
      [[5, 5, 5], 15],
      [[10, 10], 20],
      [[1, 1, 1, 1], 30],
      [[100, 1, 1], 20],
      [[0, -3, Number.NaN, 'x', null], 22],
      [[7.3, 8.9], 16.4],
      [[3], 40],
      [[3], 2],
      [[15, 15, 15, 15, 15, 15], 90],
      [[2, 2, 2, 2, 2, 2], 10],
      [['6', '9'], '15'],
    ];
    for (const [durations, total] of cases) checkInvariants(durations, total);
  });

  test('random inputs keep sum and bounds (default and custom limits)', () => {
    const rand = prng(20261212);
    for (let i = 0; i < 300; i += 1) {
      const n = 1 + Math.floor(rand() * 6);
      const durations = Array.from({ length: n }, () => (rand() < 0.1 ? 0 : Math.round(rand() * 3000) / 100));
      const total = Math.round(rand() * 1000) / 10;
      checkInvariants(durations, total);
      checkInvariants(durations, total, { minShot: 4, maxShot: 30 });
    }
  });

  test('splits proportionally when it can', () => {
    assert.deepEqual(rebalanceDurations([], 20), []);
    assert.deepEqual(rebalanceDurations([10, 10], 20), [10, 10]);
    assert.deepEqual(rebalanceDurations([2, 1, 1], 20), [10, 5, 5]);
    assert.deepEqual(rebalanceDurations([Number.NaN, 0], 20), [10, 10], 'invalid durations count as an even share');
    assert.deepEqual(rebalanceDurations([8, 6, 6], 20), [8, 6, 6]);
  });

  test('a longer requested shot never ends up shorter than a shorter one', () => {
    // durations 25.57 > 22.42 but the result gives 10 s vs 11 s
    const durations = [24.69, 16.89, 25.57, 1.72, 22.42];
    const out = rebalanceDurations(durations, 43.6);
    for (let i = 0; i < durations.length; i += 1) {
      for (let j = 0; j < durations.length; j += 1) {
        if (durations[i] > durations[j]) assert.ok(out[i] >= out[j], `shot ${i} (${durations[i]}s) got ${out[i]} < shot ${j} (${durations[j]}s) got ${out[j]}`);
      }
    }
  });
});

describe('shot count and totals', () => {
  test('shotCountRange follows the 5–15 s per shot rule, at most 5 shots', () => {
    assert.deepEqual(shotCountRange(15), { min: 2, max: 3 });
    assert.deepEqual(shotCountRange(20), { min: 2, max: 4 });
    assert.deepEqual(shotCountRange(25), { min: 2, max: 5 });
    assert.deepEqual(shotCountRange(30), { min: 2, max: 5 });
    assert.deepEqual(shotCountRange(60, { minShot: 4, maxShot: 30 }), { min: 2, max: 5 });
    assert.deepEqual(shotCountRange(100, { minShot: 5, maxShot: 10 }), { min: 10, max: 10 });
  });

  test('clampTotal rounds into 15–30 s and defaults to 20', () => {
    const cases = [
      [undefined, 20],
      ['abc', 20],
      [0, 20],
      [10, 15],
      [45, 30],
      [22.6, 23],
      ['25', 25],
    ];
    for (const [input, expected] of cases) assert.equal(clampTotal(input), expected, String(input));
  });

  test('too many shots: the tail is merged into the last allowed shot', () => {
    const shots = Array.from({ length: 8 }, (_, i) => ({ title: `镜${i + 1}`, action: `动作${i + 1}`, duration: 5 }));
    const story = normalizeDirectorStory({ shots }, { total: 20 });
    assert.deepEqual(story.shots.map((s) => s.id), ['s1', 's2', 's3', 's4']);
    assert.equal(story.shots[3].action, '动作4；动作5；动作6；动作7；动作8');
    assert.deepEqual(story.shots.map((s) => s.duration), [5, 5, 5, 5]);
    assert.equal(story.totalDuration, 20);
  });

  test('too few shots: the longest shot is split in two', () => {
    const story = normalizeDirectorStory({ shots: [{ title: '开场', action: '雨夜街道全景', duration: 20 }] }, { total: 20 });
    assert.deepEqual(story.shots.map((s) => [s.id, s.title, s.duration]), [
      ['s1', '开场', 10],
      ['s2', '开场（续）', 10],
    ]);
    const untitled = normalizeDirectorStory({ shots: [{ action: '雨夜' }] }, { total: 15 });
    assert.deepEqual(untitled.shots.map((s) => s.title), ['镜头 1', '镜头（续）']);
  });

  test('shots without an action are dropped; description is accepted as the action', () => {
    const story = normalizeDirectorStory({ shots: [{ title: '空' }, { description: '小猫跳上窗台' }, { action: '  ' }, { action: '雨停了' }] }, { total: 15 });
    assert.deepEqual(story.shots.map((s) => s.action), ['小猫跳上窗台', '雨停了']);
    assert.throws(() => normalizeDirectorStory({ shots: [{ title: 'x' }] }, { total: 15 }), /分镜里没有可用的镜头/);
    assert.throws(() => normalizeDirectorStory({}, { total: 15 }), /分镜里没有可用的镜头/);
  });

  test('a null entry in the shot list is skipped like any unusable shot', () => {
    const story = normalizeDirectorStory({ shots: [null, { action: '雨夜' }, { action: '小猫' }] }, { total: 15 });
    assert.equal(story.shots.length, 2);
  });
});

describe('normalizeDirectorStory', () => {
  test('cleans fields: truncation, whitespace, shot sizes, camera default', () => {
    const story = normalizeDirectorStory(
      {
        title: '一个非常非常非常非常长的短片名字超过十六个字',
        shots: [
          { title: 'ABCDEFGHIJKLMNOP', action: '  小猫\n\n  跳上窗台  ', shotSize: '大远景', duration: 10 },
          { title: 't2', action: 'a2', shotSize: '近距离', camera: '' },
          { title: 't3', action: 'a3', shotSize: 'close-up' },
          { title: 't4', action: 'a4', shotSize: '特写镜头' },
        ],
      },
      { total: 20 },
    );
    assert.equal(story.title, '一个非常非常非常非常长的短片名…');
    assert.equal(story.title.length, 16);
    assert.equal(story.shots[0].title, 'ABCDEFGHIJK…');
    assert.equal(story.shots[0].action, '小猫 跳上窗台');
    assert.deepEqual(story.shots.map((s) => s.shotSize), ['远景', '近景', '中景', '特写']);
    assert.equal(story.shots[1].camera, '固定机位');
    assert.equal(text('  a \n b  ', 200), 'a b');
  });

  test('defaults: title, characters capped at 4 with fallback names, appearance accepted as look', () => {
    const story = normalizeDirectorStory(
      {
        characters: [{ name: '小明', appearance: '黑色短发' }, { look: '无名' }, { name: 'c' }, { name: 'd' }, { name: 'e' }],
        shots: [{ action: 'a' }, { action: 'b' }],
      },
      { total: 100 },
    );
    assert.equal(story.title, '未命名短片');
    assert.deepEqual(story.characters, [
      { name: '小明', look: '黑色短发' },
      { name: '角色2', look: '无名' },
      { name: 'c', look: '' },
      { name: 'd', look: '' },
    ]);
    assert.equal(story.totalDuration, 30, 'total is clamped to 30 s');
  });

  test('cast names are resolved against the character list', () => {
    const story = normalizeDirectorStory(
      {
        characters: [
          { name: '外卖小哥', look: '黄色雨衣' },
          { name: '小猫', look: '橘色' },
          { name: '店员', look: '蓝色围裙' },
        ],
        shots: [
          { action: '小哥推门而入', characters: ['小哥'] },
          { action: '雨夜街道空镜', characters: ['路人甲'] },
          { action: '外卖小哥蹲下抱起小猫', characters: [] },
          { action: '店员递来毛巾', characters: ['外卖小哥', '外卖小哥'] },
        ],
      },
      { total: 20 },
    );
    assert.deepEqual(story.shots.map((s) => s.characters), [['外卖小哥'], [], ['外卖小哥', '小猫'], ['外卖小哥', '店员']]);
  });

  test('an empty cast entry does not pull in the first character', () => {
    const story = normalizeDirectorStory(
      { characters: [{ name: '小明', look: '黑色短发' }], shots: [{ action: '雨夜街道空镜', characters: [''] }, { action: '路灯闪烁', characters: [null] }] },
      { total: 15 },
    );
    assert.deepEqual(story.shots.map((s) => s.characters), [[], []]);
  });
});

describe('normalizeStyleStory', () => {
  const shots = [{ action: '小狐狸提着灯笼走进雪林' }, { action: '小兔子迷路了，独自在雪地里的大树下瑟瑟发抖' }, { action: '它们一起回到家' }];

  test('keyShotIndex is 1-based and clamped; defaults to the second shot', () => {
    const cases = [
      [3, 's3'],
      ['1', 's1'],
      [undefined, 's2'],
      [0, 's2'],
      [99, 's3'],
      [-5, 's1'],
    ];
    for (const [keyShotIndex, expected] of cases) {
      assert.equal(normalizeStyleStory({ shots, keyShotIndex }, { total: 15 }).keyShotId, expected, String(keyShotIndex));
    }
  });

  test('characters keep style-independent traits; every shot gets an event', () => {
    const story = normalizeStyleStory(
      { characters: [{ name: '小狐狸', identity: '狐狸', look: '橙色毛，红围巾' }], shots: [{ ...shots[0], event: '出发' }, shots[1]] },
      { total: 15 },
    );
    assert.deepEqual(story.characters, [{ name: '小狐狸', identity: '狐狸', traits: '橙色毛，红围巾' }]);
    assert.equal(story.title, '未命名故事');
    assert.equal(story.shots[0].event, '出发');
    assert.equal(story.shots[1].event, '小兔子迷路了，独自在雪地里的…', 'event falls back to the action, cut to 15 characters');
    assert.deepEqual(story.shots[0].characters, ['小狐狸']);
    assert.equal(story.totalDuration, 15);
  });
});

describe('sanitizeEditedStory', () => {
  test('keeps user shot ids, gives duplicate and invalid ids fresh unique ones', () => {
    const clean = sanitizeEditedStory(
      {
        title: '改过的',
        visualStyle: '黑白',
        tone: '悬疑',
        shots: [
          { id: 's3', action: 'A', duration: 7 },
          { id: 's3', action: 'B', duration: 7 },
          { id: 'abc', action: 'C' },
          { action: 'D', duration: 22 },
          { id: 's5', action: 'E', duration: 3.4 },
        ],
      },
      { app: 'director' },
    );
    assert.deepEqual(clean.shots.map((s) => s.id), ['s3', 's6', 's7', 's8', 's5']);
    assert.equal(new Set(clean.shots.map((s) => s.id)).size, 5);
    assert.deepEqual(clean.shots.map((s) => s.title), ['镜头 1', '镜头 2', '镜头 3', '镜头 4', '镜头 5']);
    assert.deepEqual(clean.shots.map((s) => s.duration), [7, 7, 5, 15, 5], 'per-shot clamp, no rebalancing');
    assert.equal(clean.totalDuration, 39);
    assert.equal(clean.visualStyle, '黑白');
    assert.equal(clean.tone, '悬疑');
  });

  test('needs at least 2 and at most 6 usable shots', () => {
    assert.throws(
      () => sanitizeEditedStory({ shots: [{ action: 'A' }, { action: '' }, { title: 'no action' }] }, { app: 'director' }),
      (err) => err.status === 400 && err.userMessage === '至少需要 2 个镜头',
    );
    assert.throws(() => sanitizeEditedStory({}, { app: 'director' }), (err) => err.status === 400);
    const seven = Array.from({ length: 7 }, (_, i) => ({ id: `s${i + 1}`, action: `a${i}` }));
    assert.throws(() => sanitizeEditedStory({ shots: seven }, { app: 'director' }), (err) => err.status === 400 && err.userMessage === '最多 6 个镜头');
    assert.equal(sanitizeEditedStory({ shots: seven.slice(0, 6) }, { app: 'director' }).shots.length, 6);
  });

  test('null shots in an edited storyboard are ignored, not a server error', () => {
    const clean = sanitizeEditedStory({ shots: [null, { action: 'A' }, { action: 'B' }] }, { app: 'director' });
    assert.equal(clean.shots.length, 2);
  });

  test('style-lab: keyShotId kept when valid, else the second shot; traits and events', () => {
    const base = {
      characters: [{ name: '小狐狸', identity: '狐狸', traits: '红围巾', look: 'ignored' }],
      shots: [
        { id: 's1', action: '小狐狸出发' },
        { id: 's2', action: '遇见小兔子', event: '相遇' },
        { id: 's4', action: '回家' },
      ],
    };
    const kept = sanitizeEditedStory({ ...base, keyShotId: 's4' }, { app: 'style-lab' });
    assert.equal(kept.keyShotId, 's4');
    assert.deepEqual(kept.characters, [{ name: '小狐狸', identity: '狐狸', traits: '红围巾' }]);
    assert.deepEqual(kept.shots.map((s) => s.event), ['小狐狸出发', '相遇', '回家']);
    assert.equal('visualStyle' in kept, false);
    assert.equal(sanitizeEditedStory({ ...base, keyShotId: 's9' }, { app: 'style-lab' }).keyShotId, 's2');
  });
});

describe('applyRevisionPlan', () => {
  /** 4 shots × 6 s: 小明 in s1/s3, 小红 in s2/s3, s4 is an empty scene. */
  const baseStory = () =>
    normalizeDirectorStory(
      {
        title: '雨夜',
        tone: '温暖',
        visualStyle: '电影质感，暖色调',
        setting: '雨夜的便利店门口',
        characters: [
          { name: '小明', look: '黑色短发，米白外套' },
          { name: '小红', look: '扎马尾，红色雨衣' },
        ],
        shots: [
          { title: '开场', action: '雨夜街道全景，小明撑伞走来', characters: ['小明'], duration: 6 },
          { title: '相遇', action: '屋檐下有人在躲雨', characters: ['小红'], duration: 6 },
          { title: '对视', action: '两人对视一笑', characters: ['小明', '小红'], duration: 6 },
          { title: '空镜', action: '雨滴落在积水里', duration: 6 },
        ],
      },
      { total: 24 },
    );
  const statuses = (result) => result.diff.map((d) => [d.shotId, d.status]);

  test('fixture sanity', () => {
    const base = baseStory();
    assert.deepEqual(base.shots.map((s) => [s.id, s.duration, s.characters]), [
      ['s1', 6, ['小明']],
      ['s2', 6, ['小红']],
      ['s3', 6, ['小明', '小红']],
      ['s4', 6, []],
    ]);
  });

  test('updating one shot keeps the others and does not mutate the input', () => {
    const base = baseStory();
    const frozen = structuredClone(base);
    const result = applyRevisionPlan(base, {
      summary: '只改结尾',
      changes: [{ op: 'update', shotId: 's4', reason: '更悬疑', fields: { mood: '阴冷的蓝色调', action: '雨滴落在积水里，远处人影一闪', id: 'hack', duration: 6 } }],
    });
    assert.deepEqual(statuses(result), [
      ['s1', 'keep'],
      ['s2', 'keep'],
      ['s3', 'keep'],
      ['s4', 'update'],
    ]);
    assert.deepEqual(result.diff[3].changes, [
      { field: 'mood', before: '', after: '阴冷的蓝色调' },
      { field: 'action', before: '雨滴落在积水里', after: '雨滴落在积水里，远处人影一闪' },
    ]);
    assert.equal(result.story.shots[3].mood, '阴冷的蓝色调');
    assert.equal(result.story.shots[3].reason, '更悬疑');
    assert.equal(result.story.shots[3].id, 's4', 'non-editable fields are ignored');
    assert.equal(result.summary, '只改结尾');
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(result.globalChanges, []);
    assert.deepEqual(base, frozen);
  });

  test('default summaries', () => {
    const base = baseStory();
    assert.equal(applyRevisionPlan(base, { changes: [{ shotId: 's1', fields: { mood: '冷' } }] }).summary, '重拍 1 个镜头，其余保留');
    const noop = applyRevisionPlan(base, {});
    assert.equal(noop.summary, '这条意见没有带来画面上的改动');
    assert.ok(noop.diff.every((d) => d.status === 'keep'));
    const same = applyRevisionPlan(base, { changes: [{ op: 'update', shotId: 's1', fields: { title: '开场', duration: '6' } }] });
    assert.ok(same.diff.every((d) => d.status === 'keep'), 'values equal to the current ones are not changes');
  });

  test('unknown shots and locked shots produce warnings, never changes', () => {
    const base = baseStory();
    const result = applyRevisionPlan(
      base,
      {
        warnings: ['  意见有点模糊  ', '', '意见有点模糊'],
        changes: [
          { op: 'update', shotId: 's9', fields: { mood: 'x' } },
          { op: 'update', shotId: 's4', fields: { mood: '冷' } },
          { op: 'update', shotId: 's4', fields: { action: '换个画面' } },
        ],
      },
      { locked: ['s4'] },
    );
    assert.deepEqual(statuses(result).at(3), ['s4', 'keep']);
    assert.equal(result.diff[3].locked, true);
    assert.deepEqual(result.story.shots[3], base.shots[3]);
    assert.deepEqual(result.warnings, ['意见有点模糊', '找不到镜头 s9，已忽略这条修改', '「空镜」已锁定，没有改动']);
  });

  test('a global visualStyle change re-shoots every unlocked shot', () => {
    const result = applyRevisionPlan(baseStory(), { globalUpdates: { visualStyle: '黑白胶片，高反差' } }, { locked: ['s2'] });
    assert.deepEqual(statuses(result), [
      ['s1', 'update'],
      ['s2', 'keep'],
      ['s3', 'update'],
      ['s4', 'update'],
    ]);
    assert.deepEqual(result.diff[0].changes, [{ field: 'global', before: '', after: '整体设定变化' }]);
    assert.deepEqual(result.globalChanges, [{ field: 'visualStyle', before: '电影质感，暖色调', after: '黑白胶片，高反差' }]);
    assert.equal(result.story.visualStyle, '黑白胶片，高反差');
    assert.deepEqual(result.warnings, ['「相遇」已锁定，会保留旧设定，可能和其他镜头不一致']);
    assert.equal(result.summary, '重拍 3 个镜头，其余保留');
  });

  test('a global setting change also re-shoots every shot; tone alone re-shoots nothing', () => {
    const setting = applyRevisionPlan(baseStory(), { globalUpdates: { setting: '白天的海边' } });
    assert.ok(setting.diff.every((d) => d.status === 'update'));
    const tone = applyRevisionPlan(baseStory(), { globalUpdates: { tone: '悬疑' } });
    assert.ok(tone.diff.every((d) => d.status === 'keep'));
    assert.deepEqual(tone.globalChanges, [{ field: 'tone', before: '温暖', after: '悬疑' }]);
    const unchanged = applyRevisionPlan(baseStory(), { globalUpdates: { visualStyle: '电影质感，暖色调', setting: '' } });
    assert.deepEqual(unchanged.globalChanges, []);
    assert.ok(unchanged.diff.every((d) => d.status === 'keep'));
  });

  test("changing a character's look re-shoots only the shots that character appears in", () => {
    const result = applyRevisionPlan(baseStory(), { globalUpdates: { characters: [{ name: '小红', look: '短发，绿色雨衣' }] } });
    assert.deepEqual(statuses(result), [
      ['s1', 'keep'],
      ['s2', 'update'],
      ['s3', 'update'],
      ['s4', 'keep'],
    ]);
    assert.deepEqual(result.diff[1].changes, [{ field: 'cast', before: '', after: '人物外观变化' }]);
    assert.deepEqual(result.globalChanges, [{ field: '人物：小红', before: '扎马尾，红色雨衣', after: '短发，绿色雨衣' }]);
    assert.equal(result.story.characters[1].look, '短发，绿色雨衣');

    const partialName = applyRevisionPlan(baseStory(), { globalUpdates: { characters: [{ name: '小明同学', look: '戴眼镜' }] } });
    assert.deepEqual(statuses(partialName).map(([, s]) => s), ['update', 'keep', 'update', 'keep']);

    const sameLook = applyRevisionPlan(baseStory(), { globalUpdates: { characters: [{ name: '小红', look: '扎马尾，红色雨衣' }, { name: '', look: 'x' }] } });
    assert.ok(sameLook.diff.every((d) => d.status === 'keep'));
  });

  test('new characters are added (up to 4) without touching existing shots', () => {
    const result = applyRevisionPlan(baseStory(), {
      globalUpdates: { characters: [{ name: '小猫', look: '橘色' }, { name: '店员', look: '蓝围裙' }, { name: '路人', look: '灰外套' }] },
    });
    assert.deepEqual(result.story.characters.map((c) => c.name), ['小明', '小红', '小猫', '店员']);
    assert.deepEqual(result.globalChanges.map((c) => c.field), ['人物：小猫', '人物：店员']);
    assert.ok(result.diff.every((d) => d.status === 'keep'));
  });

  test('locked shots containing a recast character stay unchanged with a warning', () => {
    const result = applyRevisionPlan(baseStory(), { globalUpdates: { characters: [{ name: '小红', look: '短发' }] } }, { locked: ['s3'] });
    assert.deepEqual(statuses(result).map(([, s]) => s), ['keep', 'update', 'keep', 'keep']);
    assert.deepEqual(result.warnings, ['「对视」已锁定，会保留旧设定，可能和其他镜头不一致']);
  });

  test('durations are clamped per shot and an out-of-range total is flagged', () => {
    const result = applyRevisionPlan(baseStory(), { changes: [{ shotId: 's1', fields: { duration: 22 } }] });
    assert.equal(result.story.shots[0].duration, 15);
    assert.equal(result.story.totalDuration, 33);
    assert.deepEqual(result.warnings, ['改完后总时长 33 秒，超出活动建议的 15–30 秒']);
  });

  test('empty values in update fields mean "no change"', () => {
    const result = applyRevisionPlan(baseStory(), {
      changes: [{ op: 'update', shotId: 's1', fields: { duration: null, shotSize: '', mood: '', caption: null } }],
    });
    assert.deepEqual(result.diff[0].changes, []);
    assert.equal(result.diff[0].status, 'keep');
  });

  test('remove: drops the shot, respects locks and the 2-shot minimum', () => {
    const result = applyRevisionPlan(baseStory(), { changes: [{ op: 'remove', shotId: 's2' }, { op: 'remove', shotId: 's9' }] });
    assert.deepEqual(statuses(result), [
      ['s1', 'keep'],
      ['s3', 'keep'],
      ['s4', 'keep'],
      ['s2', 'remove'],
    ]);
    assert.equal(result.story.shots.length, 3);
    assert.equal(result.summary, '这条意见没有带来画面上的改动');

    const locked = applyRevisionPlan(baseStory(), { changes: [{ op: 'remove', shotId: 's2' }] }, { locked: ['s2'] });
    assert.equal(locked.story.shots.length, 4);
    assert.deepEqual(locked.warnings, ['「相遇」已锁定，没有删除']);

    const two = normalizeDirectorStory({ shots: [{ action: 'a', duration: 8 }, { action: 'b', duration: 8 }] }, { total: 16 });
    const min = applyRevisionPlan(two, { changes: [{ op: 'remove', shotId: 's1' }] });
    assert.equal(min.story.shots.length, 2);
    assert.deepEqual(min.warnings, ['至少要保留 2 个镜头，没有删除']);
  });

  test('add: fresh id after every id ever used, inserted after afterShotId', () => {
    const result = applyRevisionPlan(
      baseStory(),
      { changes: [{ op: 'add', afterShotId: 's2', reason: '加一个反转', shot: { title: '反转', action: '小猫突然开口说话', duration: 20 } }] },
      { knownShotIds: ['s1', 's2', 's3', 's4', 's5', 's6'] },
    );
    assert.deepEqual(statuses(result), [
      ['s1', 'keep'],
      ['s2', 'keep'],
      ['s7', 'add'],
      ['s3', 'keep'],
      ['s4', 'keep'],
    ]);
    const added = result.story.shots[2];
    assert.equal(added.duration, 15);
    assert.equal(added.reason, '加一个反转');
    assert.equal(added.title, '反转');
    assert.equal(result.summary, '重拍 1 个镜头，其余保留');

    const appended = applyRevisionPlan(baseStory(), { changes: [{ op: 'add', shot: { action: '小明回头看向小红' } }, { op: 'add', shot: { action: '' } }] });
    const last = appended.story.shots.at(-1);
    assert.deepEqual([last.id, last.title, last.duration, last.characters], ['s5', '新镜头', 5, ['小明', '小红']]);
    assert.equal(appended.story.shots.length, 5, 'an add without an action is ignored');
  });

  test('add: refuses to go beyond 6 shots; added shots are not double-counted by global changes', () => {
    const six = normalizeDirectorStory({ shots: Array.from({ length: 5 }, (_, i) => ({ action: `a${i}` })) }, { total: 25 });
    six.shots.push({ ...six.shots[0], id: 's6' });
    const full = applyRevisionPlan(six, { changes: [{ op: 'add', shot: { action: '再加一个' } }] });
    assert.equal(full.story.shots.length, 6);
    assert.deepEqual(full.warnings, ['镜头已经很多了，没有再加']);

    const both = applyRevisionPlan(baseStory(), { globalUpdates: { visualStyle: '水彩' }, changes: [{ op: 'add', shot: { action: '新画面' } }] });
    assert.deepEqual(both.diff.map((d) => d.status), ['update', 'update', 'update', 'update', 'add']);
    assert.deepEqual(both.diff[4].changes, []);
  });
});
