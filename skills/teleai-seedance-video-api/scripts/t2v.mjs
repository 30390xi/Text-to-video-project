#!/usr/bin/env node
/**
 * 零依赖文生视频脚本：天翼 Xing-Video2.0 / 火山方舟 Seedance 2.5 Flash
 * 提交任务 → 轮询 → 下载 mp4。需要 Node 18+（自带 fetch）。
 *
 *   node t2v.mjs --provider xing|seedance --prompt "提示词"
 *                [--duration 5] [--resolution 480p] [--ratio 16:9]
 *                [--first-frame 图片URL] [--no-audio] [--out out.mp4] [--dry-run]
 *
 * Key 从环境变量读取：TELEAI_API_KEY（天翼）、ARK_API_KEY（火山方舟）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const XING_BASE = 'https://api-maas.teleai.com.cn';
const XING_FILE_PREFIX = '/aipaas-file/lm';
const ARK_BASE = 'https://ark.cn-beijing.volces.com/api/v3';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** 组装提交请求（地址 + 请求体）。 */
export function buildRequest(provider, { prompt, duration, resolution = '480p', ratio = '16:9', firstFrame, audio = true, model } = {}) {
  const text = String(prompt ?? '').trim();
  if (!text) throw new Error('缺少提示词（--prompt）');
  const res = String(resolution).toLowerCase();
  if (!['480p', '720p'].includes(res)) throw new Error('清晰度只能是 480p 或 720p');

  if (provider === 'xing') {
    if (firstFrame && !/^https?:\/\//i.test(firstFrame)) throw new Error('天翼的首帧图片只支持公网 http(s) 地址');
    const input = { prompt: text };
    if (firstFrame) input.media = [{ type: 'first_frame', url: firstFrame }];
    const parameters = {
      resolution: res.toUpperCase(), // 天翼要求大写：480P / 720P
      duration: clamp(Number(duration ?? 5) || 5, 5, 15),
      prompt_extend: false, // 关闭平台改写，保持提示词可控
      watermark: false,
      audio,
    };
    if (!firstFrame) parameters.ratio = ratio; // 画幅只对文生视频生效
    return { url: `${XING_BASE}/v1/services/aigc/video-generation/video-synthesis`, body: { model: model ?? 'Xing-Video2.1', input, parameters } };
  }

  if (provider === 'seedance') {
    const content = [{ type: 'text', text }];
    if (firstFrame) content.push({ type: 'image_url', image_url: { url: firstFrame }, role: 'first_frame' });
    return {
      url: `${ARK_BASE}/contents/generations/tasks`,
      body: {
        model: model ?? 'doubao-seedance-2-5-flash-261115',
        content,
        resolution: res,
        ratio: firstFrame ? 'adaptive' : ratio, // 用首尾帧时必须是 adaptive
        duration: Math.round(clamp(Number(duration ?? 5) || 5, 4, 30)),
        generate_audio: audio,
        watermark: false,
      },
    };
  }
  throw new Error(`未知的 --provider：${provider}（可选 xing / seedance）`);
}

/** 天翼的 video_url 是带签名的相对路径：拼上文件服务前缀，路径和签名参数不改。 */
export function xingVideoUrl(raw) {
  if (!raw) return undefined;
  if (/^https?:\/\//i.test(raw)) return raw;
  const p = raw.startsWith('/') ? raw : `/${raw}`;
  return p.startsWith(`${XING_FILE_PREFIX}/`) ? `${XING_BASE}${p}` : `${XING_BASE}${XING_FILE_PREFIX}${p}`;
}

/** 把两家的查询结果统一成 { status, videoUrl, error }。 */
export function parseTask(provider, json) {
  if (provider === 'xing') {
    const out = json?.output ?? {};
    const status = { PENDING: 'queued', RUNNING: 'running', SUCCEEDED: 'succeeded', FAILED: 'failed' }[out.task_status] ?? 'unknown';
    return { status, videoUrl: status === 'succeeded' ? xingVideoUrl(out.video_url) : undefined, error: out.message ?? out.code ?? json?.message };
  }
  const status = { queued: 'queued', running: 'running', succeeded: 'succeeded', failed: 'failed', cancelled: 'failed', expired: 'failed' }[json?.status] ?? 'unknown';
  return { status, videoUrl: json?.content?.video_url, error: json?.error?.message ?? json?.status };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function main() {
  const { values: a } = parseArgs({
    options: {
      provider: { type: 'string', default: 'xing' },
      prompt: { type: 'string', short: 'p' },
      duration: { type: 'string', short: 'd' },
      resolution: { type: 'string', short: 'r', default: '480p' },
      ratio: { type: 'string', default: '16:9' },
      'first-frame': { type: 'string' },
      'no-audio': { type: 'boolean', default: false },
      out: { type: 'string', short: 'o' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  const provider = a.provider;
  const req = buildRequest(provider, {
    prompt: a.prompt,
    duration: a.duration === undefined ? undefined : Number(a.duration),
    resolution: a.resolution,
    ratio: a.ratio,
    firstFrame: a['first-frame'],
    audio: !a['no-audio'],
  });
  if (a['dry-run']) {
    console.log(JSON.stringify(req.body, null, 2));
    return;
  }

  const key = provider === 'xing' ? process.env.TELEAI_API_KEY : process.env.ARK_API_KEY;
  if (!key) throw new Error(`缺少环境变量 ${provider === 'xing' ? 'TELEAI_API_KEY' : 'ARK_API_KEY'}`);
  const auth = { Authorization: `Bearer ${key}` };

  const submit = await fetch(req.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify(req.body) });
  const submitted = await readJson(submit);
  const taskId = provider === 'xing' ? submitted?.output?.task_id : submitted?.id;
  // 天翼的参数错误也是 HTTP 200，必须看有没有 task_id
  if (!submit.ok || !taskId) throw new Error(`提交失败（HTTP ${submit.status}）：${JSON.stringify(submitted)}`);
  console.log(`已提交，task_id = ${taskId}（程序中断后可以用它继续查询，不要重复提交）`);

  const queryUrl = provider === 'xing' ? `${XING_BASE}/v1/tasks/${encodeURIComponent(taskId)}` : `${ARK_BASE}/contents/generations/tasks/${encodeURIComponent(taskId)}`;
  const started = Date.now();
  let unknown = 0;
  for (;;) {
    await sleep(5000);
    const secs = Math.round((Date.now() - started) / 1000);
    if (secs > 15 * 60) throw new Error('等了 15 分钟还没生成完');
    const res = await fetch(queryUrl, { headers: auth });
    if (res.status === 429 || res.status >= 500) {
      console.log(`[${secs}s] 查询被限流或服务繁忙（HTTP ${res.status}），稍后再试`);
      continue;
    }
    const task = parseTask(provider, await readJson(res));
    console.log(`[${secs}s] ${task.status}`);
    if (task.status === 'succeeded') {
      if (!task.videoUrl) throw new Error('成功了但没有返回视频地址');
      const video = await fetch(task.videoUrl); // 签名地址，不要带 Authorization 头
      if (!video.ok) throw new Error(`下载失败（HTTP ${video.status}）`);
      const out = path.resolve(a.out ?? `${provider}-${Date.now()}.mp4`);
      fs.writeFileSync(out, Buffer.from(await video.arrayBuffer()));
      console.log(`完成：${out}`);
      return;
    }
    if (task.status === 'failed') throw new Error(`生成失败：${task.error ?? '未知原因'}`);
    if (task.status === 'unknown' && ++unknown >= 5) throw new Error('连续多次查不到任务，可能已过期');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`出错：${err.message}`);
    process.exit(1);
  });
}
