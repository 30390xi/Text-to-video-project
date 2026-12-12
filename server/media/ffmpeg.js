import fs from 'node:fs';
import { spawn } from 'node:child_process';

/**
 * ffmpeg 工具：拼接成片、截取封面、并排对比、演示模式的占位视频。
 * 查找顺序：环境变量 FFMPEG_PATH → npm 包 ffmpeg-static → 系统 PATH 里的 ffmpeg。
 * 都找不到时应用仍可使用：成片改为"按镜头顺序连播"。
 */
let ffmpegLookup;

export function findFfmpeg() {
  ffmpegLookup ??= (async () => {
    const fromEnv = process.env.FFMPEG_PATH;
    if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
    try {
      const mod = await import('ffmpeg-static');
      if (mod.default && fs.existsSync(mod.default)) return mod.default;
    } catch {
      // 可选依赖没装上（比如网络原因下载失败），继续找系统 ffmpeg
    }
    if (await canRun('ffmpeg')) return 'ffmpeg';
    return null;
  })();
  return ffmpegLookup;
}

function canRun(cmd) {
  return new Promise((resolve) => {
    const child = spawn(cmd, ['-version'], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}

export class FfmpegError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FfmpegError';
  }
}

export async function runFfmpeg(args, { timeoutMs = 10 * 60_000, allowFail = false } = {}) {
  const bin = await findFfmpeg();
  if (!bin) throw new FfmpegError('没有找到 ffmpeg');
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 || allowFail) resolve({ code, stderr });
      else reject(new FfmpegError(`ffmpeg 退出码 ${code}：${stderr.trim().split('\n').slice(-6).join('\n')}`));
    });
  });
}

/** 读取时长、分辨率、是否有音轨（解析 ffmpeg -i 的输出，不依赖 ffprobe）。 */
export async function probe(file) {
  const { stderr } = await runFfmpeg(['-i', file], { allowFail: true });
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const v = /Video:.*?, (\d{2,5})x(\d{2,5})/.exec(stderr);
  const fps = /, (\d+(?:\.\d+)?) fps/.exec(stderr);
  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number.parseFloat(d[3]) : null,
    width: v ? Number(v[1]) : null,
    height: v ? Number(v[2]) : null,
    fps: fps ? Number.parseFloat(fps[1]) : null,
    hasAudio: /Stream #\d+:\d+.*: Audio:/.test(stderr),
  };
}

/** 按画面比例和清晰度算出画布尺寸（偶数像素）。 */
export function frameSize(ratio = '16:9', resolution = '480p') {
  const short = resolution === '720p' ? 720 : 480;
  const [w, h] = String(ratio).split(':').map(Number);
  if (!w || !h) return { width: Math.round((short * 16) / 9 / 2) * 2, height: short };
  if (w >= h) return { width: Math.round((short * w) / h / 2) * 2, height: short };
  return { width: short, height: Math.round((short * h) / w / 2) * 2 };
}

/**
 * 把多个镜头拼成一条成片：统一尺寸、帧率和音频格式；没有音轨的镜头补静音；
 * 可选附带软字幕（mov_text，不需要字体文件）。
 * clips: [{ path, duration, hasAudio }]
 */
export async function concatClips(clips, output, { width, height, fps = 24, subtitlesFile } = {}) {
  if (!clips.length) throw new FfmpegError('没有可拼接的镜头');
  const args = ['-y'];
  for (const c of clips) args.push('-i', c.path);
  const silentInput = new Map();
  let nextInput = clips.length;
  clips.forEach((c, i) => {
    if (!c.hasAudio) {
      silentInput.set(i, nextInput++);
      args.push('-f', 'lavfi', '-t', String(c.duration || 5), '-i', 'anullsrc=r=44100:cl=stereo');
    }
  });
  let subtitleInput;
  if (subtitlesFile) {
    subtitleInput = nextInput++;
    args.push('-i', subtitlesFile);
  }

  const filters = [];
  const pairs = [];
  clips.forEach((c, i) => {
    filters.push(
      `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p[v${i}]`,
    );
    const audioSource = c.hasAudio ? `${i}:a` : `${silentInput.get(i)}:a`;
    const dur = (c.duration || 5).toFixed(3);
    // 音频补齐/截断到画面时长，避免多段拼接后音画逐渐错位
    filters.push(
      `[${audioSource}]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${dur},asetpts=N/SR/TB[a${i}]`,
    );
    pairs.push(`[v${i}][a${i}]`);
  });
  filters.push(`${pairs.join('')}concat=n=${clips.length}:v=1:a=1[v][a]`);

  args.push('-filter_complex', filters.join(';'), '-map', '[v]', '-map', '[a]');
  if (subtitleInput !== undefined) {
    args.push('-map', `${subtitleInput}:s`, '-c:s', 'mov_text', '-metadata:s:s:0', 'language=chi');
  }
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output);
  await runFfmpeg(args);
}

/** 截一帧做封面。 */
export async function extractPoster(input, output, { at = 0.4, width = 640 } = {}) {
  await runFfmpeg(['-y', '-ss', String(at), '-i', input, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', '4', output]);
}

/**
 * 并排对比视频：2 个左右排，3–4 个田字格。时长取最短的一条，音轨用第一条。
 * inputs: [{ path, hasAudio, duration }]
 */
export async function stackVideos(inputs, output, { tileWidth = 480, tileHeight = 270, fps = 24 } = {}) {
  const n = inputs.length;
  if (n < 2 || n > 4) throw new FfmpegError('对比视频需要 2–4 条');
  const minDuration = Math.min(...inputs.map((i) => i.duration || 5));
  const args = ['-y'];
  for (const input of inputs) args.push('-i', input.path);
  const filters = inputs.map(
    (_, i) =>
      `[${i}:v]scale=${tileWidth}:${tileHeight}:force_original_aspect_ratio=decrease,` +
      `pad=${tileWidth}:${tileHeight}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},trim=0:${minDuration.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`,
  );
  if (n === 2) {
    filters.push('[v0][v1]hstack=inputs=2[v]');
  } else {
    if (n === 3) filters.push(`color=c=black:s=${tileWidth}x${tileHeight}:r=${fps}:d=${minDuration.toFixed(3)}[v3]`);
    filters.push('[v0][v1][v2][v3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[v]');
  }
  args.push('-filter_complex', filters.join(';'), '-map', '[v]');
  if (inputs[0].hasAudio) args.push('-map', '0:a', '-c:a', 'aac', '-b:a', '128k');
  else args.push('-an');
  args.push('-t', minDuration.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output);
  await runFfmpeg(args);
}

const MOCK_PALETTES = [
  ['0x1b1f3b', '0xff7a59', '0xffd166'],
  ['0x0b3d2e', '0x3ddc97', '0xe0fbfc'],
  ['0x2b1055', '0x7597de', '0xf3c4fb'],
  ['0x3d0c11', '0xd4a373', '0xfefae0'],
  ['0x002b36', '0x2aa198', '0xb58900'],
  ['0x1a1a1a', '0xe63946', '0xf1faee'],
];

/** 演示模式用的占位视频：渐变动画 + 轻微音调，颜色由种子决定，每个镜头看起来不一样。 */
export async function renderMockClip({ output, duration = 5, width = 854, height = 480, seed = 0 }) {
  const [c0, c1, c2] = MOCK_PALETTES[Math.abs(seed) % MOCK_PALETTES.length];
  const types = ['radial', 'linear', 'circular', 'spiral'];
  const type = types[Math.abs(seed >> 3) % types.length];
  const freq = 196 + (Math.abs(seed) % 7) * 44;
  const d = Number(duration).toFixed(2);
  await runFfmpeg([
    '-y',
    '-f', 'lavfi',
    '-i', `gradients=s=${width}x${height}:r=24:d=${d}:speed=0.015:nb_colors=3:c0=${c0}:c1=${c1}:c2=${c2}:seed=${Math.abs(seed) % 1000}:type=${type}`,
    '-f', 'lavfi',
    '-i', `sine=frequency=${freq}:duration=${d}`,
    '-filter_complex', '[1:a]volume=0.04[a]',
    '-map', '0:v', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '48k', '-shortest', '-movflags', '+faststart',
    output,
  ]);
}
