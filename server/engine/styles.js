import { createHash } from 'node:crypto';

/**
 * 「百变片场」的风格库。
 * prompt：放在每个镜头提示词最前面的风格描述（只写画风，不写内容）
 * motion：这种风格特有的运动质感
 * palette：界面色卡用
 */
export const STYLE_PRESETS = [
  {
    id: 'paper-cut',
    name: '剪纸',
    tagline: '红纸镂空，层层叠叠',
    prompt: '中国传统剪纸动画风格，红色宣纸镂空剪纸，平面分层的纸片造型，纸张边缘有细微毛边与纤维质感，背后透出暖色灯光，像灯箱前逐层移动的剪纸',
    motion: '角色像纸片一样平移、翻转，带一点逐帧摆拍的停顿感',
    palette: ['#c1121f', '#f6e7cb', '#780000'],
  },
  {
    id: 'clay',
    name: '黏土定格',
    tagline: '手捏黏土，一帧一帧',
    prompt: '黏土定格动画风格，手捏黏土角色和微缩模型场景，表面有指纹与哑光质感，柔和的摄影棚布光，浅景深',
    motion: '动作带有定格动画逐帧拍摄的轻微顿挫感',
    palette: ['#e76f51', '#f4a261', '#2a9d8f'],
  },
  {
    id: 'ink',
    name: '水墨',
    tagline: '墨分五色，留白写意',
    prompt: '中国水墨动画风格，宣纸纹理，墨色浓淡晕染，大面积留白，写意笔触，局部淡彩点缀',
    motion: '运动如笔墨流动，墨迹随动作晕开',
    palette: ['#1b1b1b', '#e9e4d8', '#8d99ae'],
  },
  {
    id: 'shadow-puppet',
    name: '皮影',
    tagline: '一口道尽千古事',
    prompt: '中国皮影戏风格，半透明彩色牛皮雕刻人偶，关节处可见铆钉，暖黄灯光从幕布后透出，彩色剪影投在白色幕布上',
    motion: '人偶靠关节转动和平移表演，动作有提线操纵感',
    palette: ['#f4d35e', '#ee964b', '#0d3b66'],
  },
  {
    id: 'pixel',
    name: '像素游戏',
    tagline: '16 位像素，复古卷轴',
    prompt: '复古 16 位像素游戏风格，清晰的方块像素颗粒，有限色板，横版卷轴构图，像素化的光影',
    motion: '动作是少帧数的像素动画，镜头横向卷轴移动',
    palette: ['#3a0ca3', '#4cc9f0', '#f72585'],
  },
  {
    id: 'cel-anime',
    name: '手绘动画',
    tagline: '干净线稿，平涂上色',
    prompt: '二维手绘赛璐璐动画风格，干净利落的线稿，平涂上色加简单阴影，明亮通透的天空与云朵',
    motion: '动作流畅夸张，带有手绘动画的弹性',
    palette: ['#8ecae6', '#ffb703', '#fb8500'],
  },
  {
    id: '3d-cartoon',
    name: '3D 动画',
    tagline: '圆润可爱，质感细腻',
    prompt: '高品质三维动画电影风格，圆润可爱的角色造型，细腻的毛发与材质，柔和的全局光照与环境光遮蔽',
    motion: '动作有弹性与挤压拉伸，表情丰富',
    palette: ['#ffd6a5', '#9bf6ff', '#bdb2ff'],
  },
  {
    id: 'film-doc',
    name: '胶片纪实',
    tagline: '35mm 胶片，手持真实',
    prompt: '35 毫米胶片纪录片风格，真实场景与自然光，轻微胶片颗粒和暖色偏色，略带褪色的色彩',
    motion: '手持摄影的轻微晃动，自然的人物动作',
    palette: ['#bc6c25', '#dda15e', '#283618'],
  },
  {
    id: 'oil',
    name: '油画',
    tagline: '厚涂笔触，光影流动',
    prompt: '印象派油画风格，厚涂的笔触与颜料肌理，流动的光影和色块，画布纹理可见',
    motion: '笔触随运动流动变化，画面像在缓缓重绘',
    palette: ['#264653', '#e9c46a', '#f4a261'],
  },
  {
    id: 'crayon',
    name: '蜡笔童画',
    tagline: '稚拙可爱，涂涂画画',
    prompt: '儿童蜡笔画风格，粗糙的蜡笔笔触，画纸纹理，稚拙可爱的造型，色彩明快饱满',
    motion: '线条轻微抖动，像一帧帧重新画出来',
    palette: ['#ff595e', '#ffca3a', '#1982c4'],
  },
  {
    id: 'ukiyo-e',
    name: '木刻版画',
    tagline: '粗线平涂，木纹肌理',
    prompt: '传统木刻版画风格，粗犷的轮廓线，平面色块，木纹肌理与套色印刷的错位感',
    motion: '画面元素分层平移，节奏沉稳',
    palette: ['#003049', '#d62828', '#eae2b7'],
  },
  {
    id: 'cyber-neon',
    name: '赛博霓虹',
    tagline: '雨夜霓虹，蓝紫光影',
    prompt: '赛博朋克霓虹风格，夜晚潮湿的街道，霓虹灯在积水中的反射，蓝紫与洋红色调，高对比光影',
    motion: '镜头缓慢推移，光斑与雨丝流动',
    palette: ['#10002b', '#7b2cbf', '#ff4d6d'],
  },
];

export function findStyle(id) {
  return STYLE_PRESETS.find((s) => s.id === id);
}

/** 自定义风格：用户输入一句画风描述。编号由名字和完整描述哈希得到，不同的描述不会撞号。 */
export function customStyle(name, description) {
  const clean = String(description ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const label = String(name ?? '').trim().slice(0, 8) || '自定义';
  return {
    id: `custom-${createHash('sha1').update(`${label}\n${clean}`).digest('hex').slice(0, 12)}`,
    name: label,
    tagline: '自定义风格',
    prompt: clean,
    motion: '',
    palette: ['#444', '#999', '#ddd'],
    custom: true,
  };
}
