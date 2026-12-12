import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProjectStore } from '../server/engine/store.js';
import { Settings } from '../server/settings.js';
import { Orchestrator } from '../server/llm/index.js';
import { DirectorService } from '../server/apps/director.js';
import { StyleLabService } from '../server/apps/stylelab.js';

/**
 * Service-level tests: real store, settings, template LLM and storyboard logic,
 * but a fake queue/assembler so no video is rendered. Generations are "finished" by hand.
 */
async function setup(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-apps-'));
  const store = await new ProjectStore(dataDir).init();
  const settings = new Settings({ env: { VIDEO_PROVIDER: 'mock', LLM_PROVIDER: 'mock' } });
  const enqueued = [];
  const compares = [];
  const queue = { enqueue: (projectId, shotId) => enqueued.push(shotId), positionOf: () => 0 };
  const assembler = {
    refreshVersion: async () => {},
    refreshProject: async () => {},
    assemble: async () => {},
    buildCompare: async (projectId, compareId) => compares.push(compareId),
  };
  const services = { store, settings, queue, assembler, orchestrator: new Orchestrator({ settings }) };
  t.after(async () => {
    await Promise.allSettled([...store.writes.values()]);
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  return { store, enqueued, compares, director: new DirectorService(services), styleLab: new StyleLabService(services) };
}

/** Pretend the queue finished every waiting generation. */
const finishWaiting = (store, projectId) =>
  store.update(projectId, (p) => {
    for (const g of Object.values(p.shots)) if (g.status === 'waiting') g.status = 'succeeded';
  });

const rejectsWithStatus = (promise, status, message) =>
  assert.rejects(promise, (err) => {
    assert.equal(err.status, status);
    if (message) assert.equal(err.userMessage, message);
    return true;
  });

async function directorWithTake(t, idea = '雨夜，外卖小哥在便利店门口捡到一只湿透的小猫') {
  const ctx = await setup(t);
  const { id } = await ctx.director.create({ idea, mood: 'suspense', camera: 'cinematic', ratio: '16:9', duration: 15 });
  await ctx.director.generateStoryboard(id);
  const project = await ctx.director.startTake(id);
  await finishWaiting(ctx.store, id);
  return { ...ctx, id, v1: project.versions[0] };
}

describe('DirectorService', () => {
  test('input is validated and defaulted', async (t) => {
    const { director } = await setup(t);
    const project = await director.create({ idea: '  外星人第一次吃火锅  ', mood: 'nope', camera: 'nope', ratio: '4:3', duration: 99 });
    assert.equal(project.app, 'director');
    assert.deepEqual(project.input, { idea: '外星人第一次吃火锅', mood: 'warm', camera: 'auto', ratio: '16:9', duration: 30, extra: '' });
    assert.equal(project.title, '外星人第一次吃火锅');
    await rejectsWithStatus(director.create({ idea: '   ' }), 400, '先写下你的点子');
  });

  test('take 1 creates and queues one generation per shot', async (t) => {
    const { director, store, enqueued } = await setup(t);
    const { id } = await director.create({ idea: '雨夜捡到小猫', duration: 15 });
    await rejectsWithStatus(director.startTake(id), 400, '还没有分镜，先让 AI 写分镜');

    const withStory = await director.generateStoryboard(id);
    assert.equal(withStory.storyStatus, 'ready');
    assert.deepEqual(withStory.storySource, { mode: 'template', reason: 'manual' });
    assert.deepEqual(withStory.story.shots.map((s) => [s.id, s.duration]), [['s1', 5], ['s2', 5], ['s3', 5]]);

    const project = await director.startTake(id);
    const v1 = project.versions[0];
    assert.equal(v1.id, 'v1');
    assert.equal(v1.label, 'Take 1');
    assert.equal(v1.note, '第一版');
    assert.equal(v1.parentId, null);
    assert.equal(v1.provider, 'mock');
    assert.deepEqual(v1.slots.map((s) => [s.slotId, s.reused]), [['s1', false], ['s2', false], ['s3', false]]);
    assert.deepEqual(enqueued, v1.slots.map((s) => s.shotId));
    assert.ok(v1.slots.every((s) => store.get(id).shots[s.shotId].status === 'waiting'));
  });

  test('a second take of an unchanged storyboard reuses every shot', async (t) => {
    const { director, enqueued, id, v1 } = await directorWithTake(t);
    const project = await director.startTake(id);
    const v2 = project.versions[1];
    assert.equal(v2.note, '按当前分镜重拍');
    assert.equal(v2.parentId, 'v1');
    assert.deepEqual(v2.slots.map((s) => s.shotId), v1.slots.map((s) => s.shotId));
    assert.ok(v2.slots.every((s) => s.reused));
    assert.equal(enqueued.length, 3, 'nothing new was queued');
  });

  test('"只把结尾改得更悬疑" re-shoots only the last shot', async (t) => {
    const { director, enqueued, id, v1 } = await directorWithTake(t);
    const proposed = await director.proposeRevision(id, { note: '只把结尾改得更悬疑' });
    const revision = proposed.revisions[0];
    assert.equal(revision.status, 'proposed');
    assert.equal(revision.baseVersionId, 'v1');
    assert.deepEqual(revision.diff.map((d) => [d.shotId, d.status]), [['s1', 'keep'], ['s2', 'keep'], ['s3', 'update']]);
    assert.equal(revision.source.mode, 'template');

    const applied = await director.applyRevision(id, revision.id);
    const v2 = applied.versions[1];
    assert.deepEqual(v2.slots.map((s) => s.reused), [true, true, false]);
    assert.deepEqual(v2.slots.slice(0, 2).map((s) => s.shotId), v1.slots.slice(0, 2).map((s) => s.shotId));
    assert.notEqual(v2.slots[2].shotId, v1.slots[2].shotId);
    assert.equal(v2.revisionId, revision.id);
    assert.equal(v2.note, '只把结尾改得更悬疑');
    assert.equal(applied.revisions[0].status, 'applied');
    assert.equal(applied.revisions[0].resultVersionId, 'v2');
    assert.equal(enqueued.at(-1), v2.slots[2].shotId);
    assert.equal(enqueued.length, 4);

    await rejectsWithStatus(director.applyRevision(id, revision.id), 409, '这条修改方案已经处理过了');
    await rejectsWithStatus(director.applyRevision(id, 'r-missing'), 404, '修改方案不存在');
  });

  test('overrides: keep an updated shot, force a kept one', async (t) => {
    const { director, id, v1 } = await directorWithTake(t);
    const { revisions } = await director.proposeRevision(id, { note: '只把结尾改得更悬疑' });
    const applied = await director.applyRevision(id, revisions[0].id, { overrides: { s3: 'keep', s1: 'regenerate' } });
    const v2 = applied.versions[1];
    assert.deepEqual(v2.slots.map((s) => s.reused), [false, true, true]);
    assert.notEqual(v2.slots[0].shotId, v1.slots[0].shotId, 'forced re-shoot even though the prompt is unchanged');
    assert.equal(v2.slots[2].shotId, v1.slots[2].shotId);
    assert.deepEqual(v2.story.shots[2], v1.story.shots[2], 'the kept shot keeps its original storyboard entry');
    assert.deepEqual(applied.revisions[0].overrides, { s3: 'keep', s1: 'regenerate' });
  });

  test('a new proposal supersedes the open one; discard marks it discarded', async (t) => {
    const { director, id } = await directorWithTake(t);
    await rejectsWithStatus(director.proposeRevision(id, { note: '   ' }), 400);
    await director.proposeRevision(id, { note: '开头节奏再快一点' });
    const second = await director.proposeRevision(id, { note: '第二个镜头换成夜景' });
    assert.deepEqual(second.revisions.map((r) => r.status), ['superseded', 'proposed']);
    assert.deepEqual(second.revisions[1].diff.map((d) => d.status), ['keep', 'update', 'keep']);
    const discarded = await director.discardRevision(id, second.revisions[1].id);
    assert.equal(discarded.revisions[1].status, 'discarded');
  });

  test('revisions need a first take', async (t) => {
    const { director } = await setup(t);
    const { id } = await director.create({ idea: '纸飞机飞过城市', duration: 15 });
    await director.generateStoryboard(id);
    await rejectsWithStatus(director.proposeRevision(id, { note: '结尾加一个反转' }), 400, '先拍出第一版，再提修改意见');
  });

  test('reroll re-shoots exactly one slot', async (t) => {
    const { director, id, v1 } = await directorWithTake(t);
    const project = await director.reroll(id, 'v1', 's2');
    const v2 = project.versions[1];
    assert.deepEqual(v2.slots.map((s) => s.reused), [true, false, true]);
    assert.equal(v2.slots[0].shotId, v1.slots[0].shotId);
    assert.notEqual(v2.slots[1].shotId, v1.slots[1].shotId);
    assert.equal(project.shots[v2.slots[1].shotId].prompt, project.shots[v1.slots[1].shotId].prompt);
    assert.match(v2.note, /^再来一条：/);
    await rejectsWithStatus(director.reroll(id, 'v1', 's9'), 404, '镜头不存在');
  });

  test('locks: only known slots can be locked, and a locked target is left alone', async (t) => {
    const { director, id } = await directorWithTake(t);
    const locked = await director.setLocks(id, ['s3', 's3', 's9']);
    assert.deepEqual(locked.lockedSlots, ['s3']);
    const { revisions } = await director.proposeRevision(id, { note: '只把结尾改得更悬疑' });
    assert.deepEqual(revisions[0].diff.map((d) => [d.status, d.locked]), [['keep', false], ['keep', false], ['keep', true]]);
    assert.ok(revisions[0].warnings.includes('有镜头已锁定，没有改动'));
  });

  test('a locked shot keeps its video when a global change re-shoots the rest', async (t) => {
    const { director, id, v1 } = await directorWithTake(t);
    await director.setLocks(id, ['s1']);
    const { revisions } = await director.proposeRevision(id, { note: '整体换成暖色调' });
    assert.deepEqual(revisions[0].diff.map((d) => [d.shotId, d.status, d.locked]), [
      ['s1', 'keep', true],
      ['s2', 'update', false],
      ['s3', 'update', false],
    ]);
    const applied = await director.applyRevision(id, revisions[0].id);
    const v2 = applied.versions[1];
    assert.equal(v2.slots[0].shotId, v1.slots[0].shotId, 'the locked shot reuses the take-1 video');
    assert.equal(v2.slots[0].reused, true);
  });

  test('retryShot re-queues failed shots only', async (t) => {
    const { director, store, enqueued, id, v1 } = await directorWithTake(t);
    const shotId = v1.slots[1].shotId;
    await rejectsWithStatus(director.retryShot(id, shotId), 409, '只有失败的镜头可以重试');
    await rejectsWithStatus(director.retryShot(id, 'g-missing'), 404, '镜头不存在');
    await store.update(id, (p) => {
      Object.assign(p.shots[shotId], { status: 'failed', taskId: 'mock-1', error: { message: 'x' } });
    });
    const project = await director.retryShot(id, shotId);
    const shot = project.shots[shotId];
    assert.equal(shot.status, 'waiting');
    assert.equal(shot.attempts, 2);
    assert.equal(shot.taskId, null);
    assert.equal(shot.error, null);
    assert.equal(enqueued.at(-1), shotId);
  });

  test('saving an edited storyboard keeps locks only for shots that still exist', async (t) => {
    const { director, store, id } = await directorWithTake(t);
    await director.setLocks(id, ['s2', 's3']);
    const story = structuredClone(store.get(id).story);
    story.shots = story.shots.filter((s) => s.id !== 's3');
    const saved = await director.saveStoryboard(id, story);
    assert.equal(saved.storyEdited, true);
    assert.deepEqual(saved.lockedSlots, ['s2']);
    const take = await director.startTake(id);
    assert.equal(take.versions.at(-1).note, '手动修改分镜后重拍');
    assert.deepEqual(take.versions.at(-1).slots.map((s) => s.reused), [true, true]);
  });
});

describe('StyleLabService', () => {
  async function styleProject(t) {
    const ctx = await setup(t);
    const { id } = await ctx.styleLab.create({ scene: '小狐狸在雪夜里提着灯笼，给迷路的小兔子引路回家', duration: 15 });
    return { ...ctx, id };
  }

  test('style tests and films need a storyboard and 1–4 known styles', async (t) => {
    const { styleLab, id } = await styleProject(t);
    await rejectsWithStatus(styleLab.startStyleTest(id, { styleIds: ['paper-cut'] }), 400, '还没有分镜，先让 AI 写分镜');
    await styleLab.generateStoryboard(id);
    await rejectsWithStatus(styleLab.startStyleTest(id, { styleIds: ['no-such-style'] }), 400, '至少选一种风格');
    const five = ['paper-cut', 'clay', 'ink', 'pixel', 'oil'];
    await rejectsWithStatus(styleLab.startStyleTest(id, { styleIds: five }), 400, '一次最多试 4 种风格');
    await rejectsWithStatus(styleLab.startStyleFilms(id, { styleIds: five }), 400, '一次最多拍 4 种风格');
  });

  test('the key shot from the style test is reused by the film, even while still generating', async (t) => {
    const { styleLab, enqueued, id } = await styleProject(t);
    const withStory = await styleLab.generateStoryboard(id);
    assert.equal(withStory.story.keyShotId, 's2');

    const tested = await styleLab.startStyleTest(id, { styleIds: ['paper-cut', 'clay', 'no-such-style'] });
    const entries = tested.styleTests[0].entries;
    assert.equal(tested.styleTests[0].slotId, 's2');
    assert.deepEqual(entries.map((e) => [e.styleId, e.styleName, e.reused]), [['paper-cut', '剪纸', false], ['clay', '黏土定格', false]]);
    assert.deepEqual(enqueued, entries.map((e) => e.shotId));

    const filmed = await styleLab.startStyleFilms(id, { styleIds: ['paper-cut'] });
    const film = filmed.versions[0];
    assert.equal(film.label, '剪纸版');
    assert.equal(film.kind, 'style-film');
    assert.equal(film.style.id, 'paper-cut');
    assert.deepEqual(film.slots.map((s) => [s.slotId, s.reused]), [['s1', false], ['s2', true], ['s3', false]]);
    assert.equal(film.slots[1].shotId, entries[0].shotId);
    assert.equal(enqueued.length, 4, 'only the two non-key shots were queued');
    assert.equal(filmed.shots[entries[0].shotId].styleId, 'paper-cut');
  });

  test('custom styles are stored on the project and can be filmed by id', async (t) => {
    const { styleLab, id } = await styleProject(t);
    await styleLab.generateStoryboard(id);
    const tested = await styleLab.startStyleTest(id, { customStyles: [{ name: '水彩', description: '水彩画，柔和晕染' }, { name: 'empty', description: '  ' }] });
    assert.equal(tested.customStyles.length, 1);
    const custom = tested.customStyles[0];
    const entry = tested.styleTests[0].entries[0];
    assert.equal(entry.styleId, custom.id);
    assert.equal(entry.styleName, '水彩');
    assert.match(tested.shots[entry.shotId].prompt, /^画面风格：水彩画，柔和晕染。/);

    const filmed = await styleLab.startStyleFilms(id, { styleIds: [custom.id] });
    assert.equal(filmed.versions[0].label, '水彩版');
    assert.equal(filmed.versions[0].style.custom, true);
    assert.equal(filmed.versions[0].slots[1].shotId, entry.shotId);
  });

  test('addCustomStyle / removeCustomStyle manage the project style list', async (t) => {
    const { styleLab, id } = await styleProject(t);
    await rejectsWithStatus(styleLab.addCustomStyle(id, { name: '空', description: '   ' }), 400, '写一句画风描述，比如：敦煌壁画风格，矿物颜料，飞天飘带');
    const added = await styleLab.addCustomStyle(id, { name: '敦煌', description: '敦煌壁画风格，矿物颜料，飞天飘带' });
    assert.equal(added.customStyles.length, 1);
    const style = added.customStyles[0];
    assert.deepEqual([style.name, style.prompt, style.custom], ['敦煌', '敦煌壁画风格，矿物颜料，飞天飘带', true]);
    const again = await styleLab.addCustomStyle(id, { name: '敦煌', description: '敦煌壁画风格，矿物颜料，飞天飘带' });
    assert.equal(again.customStyles.length, 1, 'adding the same style twice does not duplicate it');

    await styleLab.generateStoryboard(id);
    const tested = await styleLab.startStyleTest(id, { styleIds: [style.id] });
    assert.equal(tested.styleTests[0].entries[0].styleName, '敦煌');

    assert.equal((await styleLab.removeCustomStyle(id, 'custom-unknown')).customStyles.length, 1);
    assert.deepEqual((await styleLab.removeCustomStyle(id, style.id)).customStyles, []);
  });

  test('adding a second custom style keeps both', async (t) => {
    const { styleLab, id } = await styleProject(t);
    await styleLab.addCustomStyle(id, { description: '水彩画，柔和晕染' });
    const project = await styleLab.addCustomStyle(id, { description: '赛博朋克霓虹' });
    assert.deepEqual(project.customStyles.map((s) => s.prompt), ['水彩画，柔和晕染', '赛博朋克霓虹']);
  });

  test('two different unnamed custom styles stay different', async (t) => {
    const { styleLab, id } = await styleProject(t);
    await styleLab.generateStoryboard(id);
    await styleLab.startStyleTest(id, { customStyles: [{ name: '', description: '水彩画，柔和晕染' }] });
    const second = await styleLab.startStyleTest(id, { customStyles: [{ name: '', description: '赛博朋克霓虹' }] });
    const entry = second.styleTests[1].entries[0];
    assert.equal(entry.reused, false);
    assert.match(second.shots[entry.shotId].prompt, /赛博朋克霓虹/);
    assert.equal(second.customStyles.length, 2);
  });

  test('compares need 2–4 versions that already have a film', async (t) => {
    const { styleLab, store, compares, id } = await styleProject(t);
    await styleLab.generateStoryboard(id);
    await styleLab.startStyleFilms(id, { styleIds: ['paper-cut', 'clay'] });
    await rejectsWithStatus(styleLab.createCompare(id, { versionIds: ['v1', 'v1'] }), 400, '选 2–4 个风格版本来对比');
    await rejectsWithStatus(styleLab.createCompare(id, { versionIds: ['v1', 'v2'] }), 400, '「剪纸版」还没有拼好的成片');
    await store.update(id, (p) => {
      for (const v of p.versions) v.film = { file: `films/${v.id}.mp4`, url: `/media/${id}/films/${v.id}.mp4` };
    });
    const project = await styleLab.createCompare(id, { versionIds: ['v1', 'v2'] });
    assert.equal(project.compares.length, 1);
    assert.equal(project.compares[0].status, 'rendering');
    assert.deepEqual(project.compares[0].versionIds, ['v1', 'v2']);
    assert.deepEqual(compares, [project.compares[0].id]);
  });
});
