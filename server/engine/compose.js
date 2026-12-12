/**
 * 把结构化分镜组装成发给视频模型的提示词。
 * 人物外观、整体风格每个镜头都原样带上，这是多镜头保持一致的关键。
 */
const strip = (s) => String(s ?? '').trim().replace(/[。；;，,\s]+$/u, '');

function castLines(story, shot, describe) {
  return (shot.characters ?? [])
    .map((name) => story.characters?.find((c) => c.name === name))
    .filter(Boolean)
    .map(describe);
}

/** 「再来一条」：统一视觉风格 + 场景 + 镜头语言 + 画面动作 + 人物外观。 */
export function buildDirectorPrompt(story, shot) {
  const cast = castLines(story, shot, (c) => `${c.name}：${strip(c.look)}`);
  return [
    story.visualStyle && `${strip(story.visualStyle)}。`,
    story.setting && `场景：${strip(story.setting)}。`,
    `镜头：${strip(shot.shotSize)}，${strip(shot.camera)}。`,
    `画面：${strip(shot.action)}。`,
    cast.length && `人物：${cast.join('；')}。`,
    shot.mood && `氛围：${strip(shot.mood)}。`,
    shot.sound && `声音：${strip(shot.sound)}。`,
    '要求：人物外观和服装前后一致；画面中不要出现文字、字幕和水印。',
  ]
    .filter(Boolean)
    .join('\n');
}

/** 「百变片场」：风格写在最前面，角色只写不随风格改变的特征。 */
export function buildStylePrompt(story, shot, style) {
  const cast = castLines(story, shot, (c) => `${c.name}（${strip(c.identity) || '角色'}）：${strip(c.traits)}`);
  return [
    `画面风格：${strip(style.prompt)}。整段视频始终保持这一风格。`,
    story.setting && `场景：${strip(story.setting)}。`,
    `镜头：${strip(shot.shotSize)}，${strip(shot.camera)}。`,
    `画面：${strip(shot.action)}。`,
    cast.length && `角色（外形特征保持不变）：${cast.join('；')}。`,
    style.motion && `动态：${strip(style.motion)}。`,
    shot.sound && `声音：${strip(shot.sound)}。`,
    '要求：角色外形、关键动作和事件顺序保持不变；画面中不要出现文字、字幕和水印。',
  ]
    .filter(Boolean)
    .join('\n');
}

/** 估算直接调模型要写多少提示词（用于"比直接调模型省了什么"的对比）。 */
export function promptLength(prompts) {
  return prompts.reduce((n, p) => n + [...String(p)].length, 0);
}
