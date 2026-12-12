#!/usr/bin/env node
/**
 * 环境自检：npm run doctor
 * 检查 Node 版本、依赖、ffmpeg、API Key、大模型配置、前端构建和端口，给出中文提示。
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { loadEnv, PROJECT_ROOT, resolveDataDir } from '../server/config.js';
import { Settings } from '../server/settings.js';
import { findFfmpeg, runFfmpeg } from '../server/media/ffmpeg.js';

const ok = (text) => console.log(`  \x1b[32m✓\x1b[0m ${text}`);
const warn = (text, hint) => console.log(`  \x1b[33m!\x1b[0m ${text}${hint ? `\n      → ${hint}` : ''}`);
const bad = (text, hint) => console.log(`  \x1b[31m✗\x1b[0m ${text}${hint ? `\n      → ${hint}` : ''}`);
let problems = 0;

console.log('\n万物试镜 · 环境自检\n');

// Node
const [major, minor] = process.versions.node.split('.').map(Number);
if (major > 22 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19)) ok(`Node.js ${process.versions.node}`);
else {
  bad(`Node.js ${process.versions.node} 太旧`, '请安装 Node.js 22 LTS：https://nodejs.org/zh-cn');
  problems += 1;
}

// 依赖
const deps = ['express', 'vue', 'vue-router', 'vite'];
const missing = deps.filter((d) => !fs.existsSync(path.join(PROJECT_ROOT, 'node_modules', d)));
if (missing.length) {
  bad(`缺少依赖：${missing.join(', ')}`, '在项目目录运行 npm install（国内可先运行 npm config set registry https://registry.npmmirror.com）');
  problems += 1;
} else ok('依赖已安装');

// ffmpeg
const ffmpeg = await findFfmpeg();
if (ffmpeg) {
  const { stderr } = await runFfmpeg(['-version'], { allowFail: true }).catch(() => ({ stderr: '' }));
  ok(`ffmpeg 可用（${ffmpeg === 'ffmpeg' ? '系统 PATH' : ffmpeg}）${/ffmpeg version (\S+)/.exec(stderr)?.[1] ? `，版本 ${/ffmpeg version (\S+)/.exec(stderr)[1]}` : ''}`);
} else {
  warn(
    '没有找到 ffmpeg：成片会以"按镜头连播"的方式播放，不能导出拼接好的 mp4 和并排对比视频',
    '重新安装可选依赖：FFMPEG_BINARIES_URL=https://registry.npmmirror.com/-/binary/ffmpeg-static npm install ffmpeg-static；或安装系统 ffmpeg 后设置 FFMPEG_PATH',
  );
}

// 配置
loadEnv();
const envFile = path.join(PROJECT_ROOT, '.env');
if (fs.existsSync(envFile)) ok('.env 已存在');
else warn('还没有 .env', '复制 .env.example 为 .env 后填写 Key；也可以启动后在页面右上角「设置」里填写');

const settings = await new Settings({ file: path.join(resolveDataDir(), 'settings.json') }).load();
const view = settings.publicView();
for (const p of view.providers) {
  const mark = p.active ? '（当前）' : '';
  if (p.id === 'mock') {
    if (p.active) warn('当前是演示模式：不会调用真实接口', '路演前到「设置」里切换到天翼或火山方舟');
    continue;
  }
  if (p.configured) ok(`${p.label}${mark}：Key 已配置（${view.keys[p.id === 'xing' ? 'teleaiApiKey' : 'arkApiKey']}）`);
  else if (p.active) {
    bad(`${p.label}${mark}：还没配置 Key`, p.id === 'xing' ? '在 .env 填 TELEAI_API_KEY，或在页面「设置」里粘贴' : '路演前把主办方给的 Key 填进 ARK_API_KEY，或在页面「设置」里粘贴');
    problems += 1;
  } else warn(`${p.label}：未配置 Key${p.id === 'seedance' ? '（路演前由主办方提供，现在可以先不填）' : ''}`);
}
if (view.llm.mode === 'live') ok(`编排大模型：${view.llm.model}`);
else warn('编排大模型未配置：会用内置模板写分镜和修改方案', '天翼控制台开通 TeleChat3 或 Xing4.1 后会自动复用天翼 Key；也可在「设置」里换其他兼容 OpenAI 的模型');

// 前端
if (fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'index.html'))) ok('前端已构建（npm start 会自动重新构建）');
else warn('前端还没构建', 'npm start 会先自动构建');

// 端口
const port = Number(process.env.PORT) || 3000;
const free = await new Promise((resolve) => {
  const srv = net.createServer().once('error', () => resolve(false)).once('listening', () => srv.close(() => resolve(true)));
  srv.listen(port, '127.0.0.1');
});
if (free) ok(`端口 ${port} 空闲`);
else warn(`端口 ${port} 被占用（可能应用已经在运行）`, `换个端口：PORT=3001 npm start（Windows PowerShell：$env:PORT=3001; npm start）`);

console.log(problems ? `\n有 ${problems} 个问题需要处理。\n` : '\n一切就绪：运行 npm start，然后打开 http://localhost:3000\n');
process.exit(problems ? 1 : 0);
