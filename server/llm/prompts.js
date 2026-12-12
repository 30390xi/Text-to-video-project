import { MOODS, CAMERA_STYLES } from '../engine/presets.js';
import { SHOT_LIMITS, TOTAL_LIMITS, shotCountRange } from '../engine/storyboard.js';

/** 给大模型的提示词。所有输出都要求是 JSON，由 engine/storyboard.js 规整。 */

export function directorStoryboardMessages({ idea, mood, camera, ratio, duration, extra }) {
  const { min, max } = shotCountRange(duration);
  const moodPreset = MOODS.find((m) => m.id === mood);
  const cameraPreset = CAMERA_STYLES.find((c) => c.id === camera);
  const system = `你是「再来一条」的 AI 导演助手，帮新手把一个点子拍成一支 ${duration} 秒的短片。
你写的分镜会被逐镜交给文生视频模型生成，然后拼成成片。只输出 JSON，不要任何解释。

规则：
1. 镜头数 ${min}–${max} 个，每个镜头 ${SHOT_LIMITS.minShot}–${SHOT_LIMITS.maxShot} 秒，所有镜头加起来正好 ${duration} 秒。
2. 每个镜头只写一个连续的动作，而且必须"看得见"：谁、在哪、做什么、怎么动。不写心理活动和抽象概念。
3. 人物外观要写具体（年龄、发型、服装颜色、显著特征）；之后每个镜头都会原样复用这段描述，保证人物前后一致。
4. 情绪：${moodPreset ? `${moodPreset.name}——${moodPreset.guide}` : '根据点子自行判断'}。
5. 镜头偏好：${cameraPreset ? `${cameraPreset.name}——${cameraPreset.guide}` : '根据情绪自由选择'}。
6. 要有起承转合：第一个镜头交代环境和主角，最后一个镜头给出情绪落点。
7. 画面里不要出现需要阅读的文字（招牌、字幕、手机屏幕内容），视频模型画不好字。
8. 声音只写环境音、音效或一句很短的台词。

JSON 结构：
{
  "title": "片名，不超过 12 个字",
  "logline": "一句话故事",
  "tone": "整体情绪",
  "visualStyle": "整体视觉风格：色调、光线、质感、镜头语言（一句话，会加到每个镜头提示词开头）",
  "setting": "时间、地点、天气和环境细节",
  "characters": [{ "name": "人物称呼", "look": "固定外观描述" }],
  "shots": [{
    "title": "镜头名，不超过 8 个字",
    "purpose": "开场 / 铺垫 / 转折 / 高潮 / 结尾",
    "duration": 秒数（整数）,
    "shotSize": "远景 / 全景 / 中景 / 近景 / 特写",
    "camera": "运镜，例如：缓慢推近、手持跟拍、固定机位、环绕、俯拍、升镜头",
    "action": "画面内容与动作，具体、可见",
    "characters": ["本镜出场的人物称呼"],
    "mood": "光线与氛围",
    "sound": "环境音 / 音效 / 一句短台词",
    "caption": "给观众看的一句字幕，不超过 20 字，可以为空",
    "transition": "到下一镜的衔接方式，例如：硬切、动作匹配、声音先入"
  }]
}`;
  const user = [
    `点子：${idea}`,
    `情绪：${moodPreset?.name ?? '不限'}`,
    `镜头偏好：${cameraPreset?.name ?? '交给 AI'}`,
    `画幅：${ratio}`,
    `总时长：${duration} 秒`,
    extra ? `补充要求：${extra}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function directorRevisionMessages({ story, note, locked = [] }) {
  const compact = {
    title: story.title,
    tone: story.tone,
    visualStyle: story.visualStyle,
    setting: story.setting,
    characters: story.characters,
    shots: story.shots.map((s) => ({
      id: s.id,
      locked: locked.includes(s.id),
      title: s.title,
      purpose: s.purpose,
      duration: s.duration,
      shotSize: s.shotSize,
      camera: s.camera,
      action: s.action,
      characters: s.characters,
      mood: s.mood,
      sound: s.sound,
      caption: s.caption,
    })),
  };
  const system = `你是「再来一条」的 AI 剪辑指导。导演看完当前版本，给了一条修改意见。
你的任务是把这条意见翻译成"改动最小"的分镜修改方案。只输出 JSON，不要任何解释。

原则：
1. 只改意见涉及的镜头。没被提到的镜头一律保留——它们会直接复用已经生成好的视频，不重拍。
2. locked 为 true 的镜头是导演确认过的，不能改；如果意见必须动它，写进 warnings，不要改。
3. 如果意见影响全片（例如换主角外观、换整体色调、换时代或地点），用 globalUpdates 修改全局设定，并在 summary 里说明会影响哪些镜头。
4. 每个镜头 ${SHOT_LIMITS.minShot}–${SHOT_LIMITS.maxShot} 秒，整片尽量保持在 ${TOTAL_LIMITS.min}–${TOTAL_LIMITS.max} 秒。
5. 改动要具体、能拍：写清楚画面里看得见的变化（光线、动作、景别、运镜、声音）。
6. 只有意见明确要求时才增加镜头（op 为 add）或删除镜头（op 为 remove）。

JSON 结构：
{
  "summary": "一句话告诉导演打算怎么改（口语化）",
  "changes": [
    { "op": "update", "shotId": "s3", "reason": "为什么改", "fields": { "只放需要改的字段，可选": "title / duration / shotSize / camera / action / characters / mood / sound / caption / transition" } },
    { "op": "add", "afterShotId": "s3", "reason": "为什么加", "shot": { "title": "", "duration": 5, "shotSize": "", "camera": "", "action": "", "characters": [], "mood": "", "sound": "", "caption": "" } },
    { "op": "remove", "shotId": "s2", "reason": "为什么删" }
  ],
  "globalUpdates": { "visualStyle": "可选", "setting": "可选", "tone": "可选", "characters": [{ "name": "", "look": "" }] },
  "warnings": []
}
不需要的部分给空数组或空对象。`;
  const user = `当前分镜：
${JSON.stringify(compact, null, 2)}

导演的修改意见：${note}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function styleStoryboardMessages({ scene, ratio, duration, extra }) {
  const { min, max } = shotCountRange(duration);
  const system = `你是「百变片场」的分镜师。用户给出一个场景或小故事，你要写一份"与画风无关"的分镜。
同一份分镜之后会分别用剪纸、黏土定格、水墨等不同风格生成，所以：
1. 只描述内容（谁、在哪、做什么、怎么动），不要写任何画风、材质、色调、光影风格的词。
2. 角色要有不随风格改变的辨识特征：身份或物种、体型、主色、标志性服饰或道具。每个镜头都会原样复用。
3. 关键动作和事件顺序必须清楚：换了风格，观众也能认出是同一个故事。
4. 镜头数 ${min}–${max} 个，每个镜头 ${SHOT_LIMITS.minShot}–${SHOT_LIMITS.maxShot} 秒，总时长正好 ${duration} 秒。
5. 选一个最能体现风格差异的镜头作为"试镜镜头"，通常是角色和场景都清楚的一镜，用 keyShotIndex（从 1 开始）标出。
6. 画面里不要出现需要阅读的文字。
只输出 JSON，不要任何解释。

JSON 结构：
{
  "title": "故事名，不超过 12 个字",
  "logline": "一句话故事",
  "setting": "时间、地点、环境（不写画风）",
  "characters": [{ "name": "称呼", "identity": "身份或物种", "traits": "不随风格改变的辨识特征" }],
  "shots": [{
    "title": "镜头名，不超过 8 个字",
    "duration": 秒数（整数）,
    "shotSize": "远景 / 全景 / 中景 / 近景 / 特写",
    "camera": "运镜",
    "action": "可见的动作和画面内容",
    "event": "这一镜发生的关键事件，不超过 15 字",
    "characters": ["本镜出场的角色称呼"],
    "sound": "环境音或音效"
  }],
  "keyShotIndex": 2
}`;
  const user = [`场景 / 故事：${scene}`, `画幅：${ratio}`, `总时长：${duration} 秒`, extra ? `补充要求：${extra}` : '']
    .filter(Boolean)
    .join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
