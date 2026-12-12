import { MOODS, CAMERA_STYLES } from '../engine/presets.js';
import { shotCountRange } from '../engine/storyboard.js';

/**
 * 内置模板：没有配置大模型时用它编排（界面会标注"内置模板"）。
 * 输出结构和大模型一致，后续流程完全相同。
 */
const DIRECTOR_TEMPLATES = [
  { title: '交代环境', purpose: '开场', shotSize: '远景', camera: '缓慢推近', sound: '环境声慢慢进入', transition: '硬切' },
  { title: '主角登场', purpose: '铺垫', shotSize: '中景', camera: '跟拍', sound: '脚步声与环境声', transition: '动作匹配' },
  { title: '关键瞬间', purpose: '转折', shotSize: '近景', camera: '缓慢环绕', sound: '音乐渐强', transition: '硬切' },
  { title: '情绪落点', purpose: '结尾', shotSize: '特写', camera: '缓慢拉远', sound: '音乐收尾', transition: '淡出' },
];

function pickCount(duration) {
  const { min, max } = shotCountRange(duration);
  return Math.min(max, Math.max(min, duration >= 25 ? 4 : 3));
}

function pickTemplates(count) {
  if (count <= 2) return [DIRECTOR_TEMPLATES[0], DIRECTOR_TEMPLATES[3]];
  if (count === 3) return [DIRECTOR_TEMPLATES[0], DIRECTOR_TEMPLATES[2], DIRECTOR_TEMPLATES[3]];
  return DIRECTOR_TEMPLATES.slice(0, 4);
}

export function mockDirectorStoryboard({ idea, mood, camera, duration }) {
  const m = MOODS.find((x) => x.id === mood) ?? MOODS[0];
  const c = CAMERA_STYLES.find((x) => x.id === camera) ?? CAMERA_STYLES[0];
  const actions = [
    `故事发生的地方全貌，${idea}，主角出现在画面中`,
    `主角的动作与表情，交代${idea}的起因`,
    `故事的关键瞬间：${idea}，主角的表情发生变化`,
    '主角的表情特写，随后镜头拉远看到整个场景，留下余韵',
  ];
  const templates = pickTemplates(pickCount(duration));
  return {
    title: idea.slice(0, 10),
    logline: idea,
    tone: m.name,
    visualStyle: `电影质感，${m.guide}；${c.guide}`,
    setting: '与故事相符的真实场景，光线自然',
    characters: [{ name: '主角', look: '二十多岁的年轻人，黑色短发，穿米白色外套和深色长裤' }],
    shots: templates.map((t) => ({
      ...t,
      action: actions[DIRECTOR_TEMPLATES.indexOf(t)],
      characters: ['主角'],
      mood: m.guide,
      caption: '',
      duration: duration / templates.length,
    })),
  };
}

const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

export function mockDirectorRevision({ story, note, locked = [] }) {
  const shots = story.shots;
  const moodHit = MOODS.find((m) => note.includes(m.name));
  let targets = [];
  const nth = /第\s*([一二三四五六\d])\s*个?\s*(?:镜头|镜|场)/.exec(note);
  if (nth) {
    const n = CN_NUM[nth[1]] ?? Number(nth[1]);
    if (shots[n - 1]) targets = [shots[n - 1]];
  } else if (/开头|开场|一开始/.test(note)) targets = [shots[0]];
  else if (/中间|中段/.test(note)) targets = [shots[Math.floor(shots.length / 2)]];
  else if (/结尾|最后|结局|收尾|末尾/.test(note)) targets = [shots[shots.length - 1]];

  if (!targets.length && /整体|全片|全部|所有|色调|画风|主角|人物/.test(note)) {
    const globalUpdates = {};
    const recast = /(?:主角|人物)\S*?(?:换成|改成|变成)(.+)$/.exec(note);
    if (recast && story.characters[0]) {
      globalUpdates.characters = [{ name: story.characters[0].name, look: recast[1].trim() }];
    } else {
      globalUpdates.visualStyle = `${story.visualStyle}；${moodHit ? moodHit.guide : note}`;
    }
    return { summary: `这条意见影响全片：${note}`, changes: [], globalUpdates, warnings: [] };
  }

  if (!targets.length) targets = [shots[shots.length - 1]];
  const editable = targets.filter((s) => !locked.includes(s.id));
  return {
    summary: `只改「${targets.map((t) => t.title).join('、')}」：${note}，其余镜头保留`,
    changes: editable.map((s) => ({
      op: 'update',
      shotId: s.id,
      reason: note,
      fields: {
        mood: moodHit ? moodHit.guide : `${s.mood}；${note}`,
        action: `${s.action}（按导演意见调整：${note}）`,
      },
    })),
    globalUpdates: {},
    warnings: editable.length < targets.length ? ['有镜头已锁定，没有改动'] : [],
  };
}

export function mockStyleStoryboard({ scene, duration }) {
  const count = pickCount(duration);
  const shots = [
    { title: '故事开场', shotSize: '全景', camera: '缓慢推近', action: `${scene}——全景交代场景，主角出现`, event: '主角登场', sound: '环境声' },
    { title: '关键事件', shotSize: '中景', camera: '跟拍', action: `关键事件发生：${scene}`, event: '关键事件发生', sound: '音效点缀' },
    { title: '情节推进', shotSize: '近景', camera: '缓慢环绕', action: '主角做出决定，动作清晰有力', event: '主角做出决定', sound: '音乐渐强' },
    { title: '温暖收尾', shotSize: '远景', camera: '缓慢拉远', action: '主角停下来望向远方，故事落幕', event: '故事结束', sound: '音乐收尾' },
  ];
  const picked = count <= 2 ? [shots[0], shots[3]] : count === 3 ? [shots[0], shots[1], shots[3]] : shots;
  return {
    title: scene.slice(0, 10),
    logline: scene,
    setting: '故事发生的地方，环境清晰可辨',
    characters: [{ name: '主角', identity: '故事的主人公', traits: '体型娇小，主色为橙色，系一条红色围巾' }],
    shots: picked.map((s) => ({ ...s, characters: ['主角'], duration: duration / picked.length })),
    keyShotIndex: Math.min(2, picked.length),
  };
}
