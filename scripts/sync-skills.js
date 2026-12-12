#!/usr/bin/env node
/**
 * 根据代码里的预设生成 Skill 的参考文件，保证 Skill 和应用用的是同一套规则：
 *   npm run skills:sync
 * test/skills.test.js 会检查这些文件是否和代码一致。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CAMERA_STYLES, MOODS } from '../server/engine/presets.js';
import { STYLE_PRESETS } from '../server/engine/styles.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOTICE = (source) => `<!-- 由 npm run skills:sync 根据 ${source} 生成，请勿手改 -->`;

export function renderMoodsAndCameras() {
  const lines = [
    NOTICE('server/engine/presets.js'),
    '',
    '# 情绪与镜头偏好',
    '',
    '写分镜时，把用户选的情绪和镜头偏好对应的"镜头语言指引"原样交给大模型（见 SKILL.md 第 1 步）。',
    '',
    '## 情绪',
    '',
    '| 情绪 | 镜头语言指引 |',
    '|---|---|',
    ...MOODS.map((m) => `| ${m.emoji} ${m.name}（\`${m.id}\`） | ${m.guide} |`),
    '',
    '## 镜头偏好',
    '',
    '| 偏好 | 指引 |',
    '|---|---|',
    ...CAMERA_STYLES.map((c) => `| ${c.name}（\`${c.id}\`） | ${c.guide} |`),
    '',
  ];
  return lines.join('\n');
}

export function renderStyles() {
  const lines = [
    NOTICE('server/engine/styles.js'),
    '',
    '# 风格库',
    '',
    '每种风格两段文字：**风格描述**放在每个镜头提示词的最前面；**动态**描述这种风格特有的运动质感。只写画风，不写内容。',
    '',
  ];
  for (const s of STYLE_PRESETS) {
    lines.push(`## ${s.name}（\`${s.id}\`）`, '', `- 一句话：${s.tagline}`, `- 风格描述：${s.prompt}`, `- 动态：${s.motion}`, `- 色卡：${s.palette.join(' ')}`, '');
  }
  lines.push(
    '## 自定义风格',
    '',
    '用户写一句画风描述（不超过 120 字，例如"敦煌壁画风格，矿物颜料，飞天飘带"）和一个不超过 8 个字的名字。描述原样作为风格描述，没有"动态"一段。',
    '',
  );
  return lines.join('\n');
}

export const GENERATED = {
  'skills/one-minute-director/references/moods-and-cameras.md': renderMoodsAndCameras,
  'skills/style-swap-lab/references/styles.md': renderStyles,
};

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  for (const [rel, render] of Object.entries(GENERATED)) {
    const file = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, render());
    console.log(`已生成 ${rel}`);
  }
}
