#!/usr/bin/env node
/**
 * 接口联调脚本：用当前配置（.env 或界面里保存的设置）真实生成一条视频，或测试大模型。
 *
 *   npm run smoke -- --dry-run                       只打印请求体，不提交、不花额度
 *   npm run smoke -- --prompt "一只橘猫在雨夜奔跑"     用当前视频模型生成 5 秒 480p
 *   npm run smoke -- --provider seedance --duration 5 指定模型
 *   npm run smoke -- --llm                           测试编排大模型能否正常返回 JSON
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadEnv, resolveDataDir } from '../server/config.js';
import { Settings } from '../server/settings.js';
import { createVideoProvider, PROVIDER_CAPABILITIES } from '../server/providers/index.js';
import { runGeneration } from '../server/engine/generate.js';
import { LlmClient } from '../server/llm/client.js';

const { values: args } = parseArgs({
  options: {
    provider: { type: 'string' },
    prompt: { type: 'string', short: 'p' },
    duration: { type: 'string', short: 'd' },
    resolution: { type: 'string', short: 'r' },
    ratio: { type: 'string' },
    'no-audio': { type: 'boolean', default: false },
    'prompt-extend': { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    llm: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (args.help) {
  console.log(`用法：
  npm run smoke -- --dry-run                       只打印请求体，不提交
  npm run smoke -- --prompt "提示词" [--duration 5] [--provider xing|seedance|mock] [--resolution 480p] [--ratio 16:9] [--no-audio]
  npm run smoke -- --llm                           测试编排大模型`);
  process.exit(0);
}

loadEnv();
const dataDir = resolveDataDir();
const settings = await new Settings({ file: path.join(dataDir, 'settings.json') }).load();
const v = settings.values;

if (args.llm) {
  const cfg = settings.llmConfig();
  if (cfg.mode !== 'live') {
    console.log('还没配置大模型（会使用内置模板）。请设置 TELEAI_API_KEY 或 LLM_API_KEY。');
    process.exit(1);
  }
  console.log(`大模型：${cfg.model} @ ${cfg.baseUrl}`);
  const client = new LlmClient(cfg);
  const t = Date.now();
  try {
    const { data, model } = await client.completeJson([
      { role: 'system', content: '只输出 JSON。' },
      { role: 'user', content: '给"雨夜捡到小猫"写一个 12 字以内的片名，输出 {"title": "..."}' },
    ]);
    console.log(`返回（${model}，${((Date.now() - t) / 1000).toFixed(1)} 秒）：`, data);
  } catch (err) {
    console.error('失败：', err.userMessage ?? err.message);
    process.exit(1);
  }
  process.exit(0);
}

const providerId = args.provider ?? v.videoProvider;
const dryRun = args['dry-run'];
const caps = PROVIDER_CAPABILITIES[providerId];
let provider;
try {
  provider = createVideoProvider(
    providerId,
    { ...v, teleaiApiKey: v.teleaiApiKey || (dryRun ? 'DRY-RUN' : ''), arkApiKey: v.arkApiKey || (dryRun ? 'DRY-RUN' : '') },
    { workDir: path.join(dataDir, 'mock-work') },
  );
} catch (err) {
  console.error(err.userMessage ?? err.message);
  process.exit(1);
}

const request = {
  prompt: args.prompt ?? '电影质感，雨夜的城市街头，一只橘色小猫从便利店门口跑过，霓虹灯倒映在积水里，镜头缓慢跟随。画面中不要出现文字。',
  duration: args.duration ? Number(args.duration) : caps.minDuration,
  resolution: args.resolution ?? v.resolution,
  ratio: args.ratio ?? '16:9',
  audio: !args['no-audio'],
  promptExtend: args['prompt-extend'],
};

try {
  const { body, normalized } = provider.buildSubmitBody(request);
  console.log(`视频模型：${caps.label}（model = ${provider.model ?? 'mock'}）`);
  for (const note of normalized.notes) console.log(`注意：${note}`);
  console.log('请求体：');
  console.log(JSON.stringify(body, null, 2));
  if (dryRun) {
    console.log('\n（--dry-run：没有真正提交，不消耗额度）');
    process.exit(0);
  }
  if (caps.costPerSecond) console.log(`\n预计消耗：${normalized.duration * caps.costPerSecond} ${caps.costUnit}`);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.join(dataDir, 'smoke', `${providerId}-${stamp}.mp4`);
  const labels = { submitted: '已提交', queued: '排队中', running: '生成中', resumed: '继续查询', downloading: '下载中', retrying: '重试', unknown: '查询中' };
  const result = await runGeneration(provider, request, {
    outputPath: out,
    onStatus: (s) => {
      const sec = ((s.elapsedMs ?? 0) / 1000).toFixed(0).padStart(4);
      console.log(`[${sec}s] ${labels[s.phase] ?? s.phase}${s.taskId ? `  task=${s.taskId}` : ''}${s.message ? `  ${s.message}` : ''}`);
    },
  });
  console.log(`\n完成！耗时 ${(result.elapsedMs / 1000).toFixed(1)} 秒`);
  console.log(`文件：${result.filePath}`);
  if (result.actualPrompt && result.actualPrompt !== request.prompt) console.log(`平台改写后的提示词：${result.actualPrompt}`);
  if (result.usage) console.log('用量：', JSON.stringify(result.usage));
} catch (err) {
  console.error(`\n失败：${err.userMessage ?? err.message}`);
  if (err.userMessage && err.message !== err.userMessage) console.error(`详情：${err.message}`);
  process.exit(1);
}
