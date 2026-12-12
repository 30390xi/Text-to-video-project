/** 界面上的可选项和对应的镜头语言指引（前端通过 /api/presets 获取）。 */
export const MOODS = [
  { id: 'warm', name: '温暖', emoji: '☀️', guide: '暖色调与柔和逆光，节奏舒缓，镜头靠近人物表情' },
  { id: 'suspense', name: '悬疑', emoji: '🕯️', guide: '低调光与大面积阴影，冷色调，缓慢推近，关键信息先藏后露' },
  { id: 'epic', name: '热血', emoji: '🔥', guide: '低角度仰拍，快速推拉与跟拍，强对比光，动作干脆有力' },
  { id: 'funny', name: '搞笑', emoji: '🤪', guide: '明快色彩，夸张的表情与动作，结尾来一个意外反转' },
  { id: 'healing', name: '治愈', emoji: '🌿', guide: '清新柔和的自然光，慢节奏，留白与生活小细节' },
  { id: 'romantic', name: '浪漫', emoji: '🌸', guide: '粉金色调，浅景深与光斑，慢动作' },
  { id: 'tense', name: '紧张', emoji: '⏱️', guide: '手持晃动，快速切换，局部特写，心跳一样的节奏' },
  { id: 'nostalgic', name: '怀旧', emoji: '📼', guide: '偏黄褪色的色调，胶片颗粒，缓慢摇镜' },
  { id: 'fantasy', name: '奇幻', emoji: '✨', guide: '梦幻光效与漂浮粒子，宏大远景接细节特写' },
];

export const CAMERA_STYLES = [
  { id: 'auto', name: '交给 AI', guide: '根据情绪自由选择最合适的镜头语言' },
  { id: 'cinematic', name: '电影感', guide: '稳定的推拉摇移，浅景深，构图讲究' },
  { id: 'handheld', name: '手持纪实', guide: '手持跟拍，自然光，真实的临场感' },
  { id: 'aerial', name: '航拍大景', guide: '先用航拍和远景交代环境，再切到人物' },
  { id: 'closeup', name: '特写情绪', guide: '以近景和特写为主，突出表情和细节' },
  { id: 'oner', name: '一镜到底感', guide: '镜头持续运动，镜头之间用动作或运动方向自然衔接' },
];

export const RATIOS = [
  { id: '16:9', name: '横屏 16:9' },
  { id: '9:16', name: '竖屏 9:16' },
  { id: '1:1', name: '方形 1:1' },
];

export const DURATIONS = [15, 20, 25, 30];

export const IDEA_EXAMPLES = [
  '雨夜，外卖小哥在便利店门口捡到一只湿透的小猫',
  '老爷爷第一次用智能手机，给远方的孙女打视频电话',
  '一只纸飞机从教室窗口飞出去，穿过了整座城市',
  '深夜末班地铁上，车厢里只剩下我和一个戴面具的人',
  '小女孩在沙滩上堆的城堡，被潮水带走之前发生的事',
  '外星人第一次吃到重庆火锅',
  '图书馆闭馆后，一本旧书自己翻开了',
  '高考结束那天，两个好朋友在天台上把试卷折成纸飞机',
];

export const SCENE_EXAMPLES = [
  '小狐狸在雪夜里提着灯笼，给迷路的小兔子引路回家',
  '老渔夫在月光下出海，钓起了一条会发光的大鱼',
  '小男孩追着风筝跑过麦田，风筝挂在了一棵老树上',
  '两只小猫在屋顶上抢一条小鱼干，最后一起分着吃',
  '宇航员在月球上种下了第一朵花',
  '少年骑着自行车穿过老街，把一封信投进了邮筒',
];

export const NOTE_SUGGESTIONS = [
  '只把结尾改得更悬疑',
  '开头节奏再快一点',
  '第二个镜头换成夜景',
  '结尾加一个反转',
  '主角换成扎马尾的小女孩',
  '整体换成暖色调',
];
