import fs from 'node:fs';
import { concatClips, extractPoster, findFfmpeg, frameSize, probe, stackVideos } from '../media/ffmpeg.js';
import { versionStatus } from './generations.js';

function srtTime(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = String(Math.floor(ms / 3_600_000)).padStart(2, '0');
  const m = String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, '0');
  const s = String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0');
  const rest = String(ms % 1000).padStart(3, '0');
  return { srt: `${h}:${m}:${s},${rest}`, vtt: `${h}:${m}:${s}.${rest}` };
}

/** 由每个镜头的字幕生成 SRT（嵌进 mp4）和 VTT（网页播放器用）。 */
export function buildSubtitles(cues) {
  const srt = [];
  const vtt = ['WEBVTT', ''];
  cues.forEach((cue, i) => {
    const a = srtTime(cue.start);
    const b = srtTime(cue.end);
    srt.push(String(i + 1), `${a.srt} --> ${b.srt}`, cue.text, '');
    vtt.push(`${a.vtt} --> ${b.vtt}`, cue.text, '');
  });
  return { srt: srt.join('\n'), vtt: vtt.join('\n') };
}

/**
 * 成片拼接：版本里的镜头全部生成完，就用 ffmpeg 拼成一条带字幕的 mp4。
 * 没有 ffmpeg 或拼接失败时，版本照样可看——前端按镜头顺序连播。
 */
export class Assembler {
  constructor({ store, log = console }) {
    this.store = store;
    this.log = log;
    this.inflight = new Map();
  }

  /** 某个镜头状态变化后，刷新引用它的所有版本。 */
  async refreshProject(projectId) {
    const project = this.store.get(projectId);
    if (!project) return;
    const tasks = project.versions.map((v) => this.refreshVersion(projectId, v.id));
    await Promise.allSettled(tasks);
  }

  async refreshVersion(projectId, versionId) {
    const project = this.store.get(projectId);
    const version = project?.versions.find((v) => v.id === versionId);
    if (!version) return;
    const status = versionStatus(project, version);
    if (status !== version.status) {
      await this.store.update(projectId, (p) => {
        const v = p.versions.find((x) => x.id === versionId);
        if (v) v.status = status;
      });
    }
    if (status === 'assembling') await this.assemble(projectId, versionId);
  }

  assemble(projectId, versionId, { force = false } = {}) {
    const key = `${projectId}:${versionId}`;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const job = this.#assemble(projectId, versionId, force).finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  async #assemble(projectId, versionId, force) {
    const project = this.store.get(projectId);
    const version = project?.versions.find((v) => v.id === versionId);
    if (!version) return;
    const shots = version.slots.map((slot) => project.shots[slot.shotId]);
    if (!shots.every((g) => g?.status === 'succeeded' && g.clip)) return;
    if (version.film && !force) return;

    const patch = (fn) =>
      this.store.update(projectId, (p) => {
        const v = p.versions.find((x) => x.id === versionId);
        if (v) fn(v);
      });

    if (!(await findFfmpeg())) {
      await patch((v) => {
        v.playlist = true;
        v.status = 'ready';
        v.assembleError = '没有找到 ffmpeg，成片以"按镜头连播"的方式播放';
      });
      return;
    }

    await patch((v) => {
      v.status = 'assembling';
      v.assembleError = null;
    });
    try {
      const clips = [];
      for (const g of shots) {
        const file = this.store.file(projectId, g.clip.file);
        const meta = g.clip.duration ? g.clip : await probe(file);
        clips.push({ path: file, duration: meta.duration ?? g.request.duration, hasAudio: meta.hasAudio !== false, width: meta.width, height: meta.height });
      }
      const size =
        clips[0].width && clips[0].height
          ? { width: clips[0].width - (clips[0].width % 2), height: clips[0].height - (clips[0].height % 2) }
          : frameSize(version.ratio, version.resolution);

      // 字幕：按实际镜头时长累计时间轴
      const cues = [];
      let t = 0;
      version.slots.forEach((slot, i) => {
        const storyShot = version.story?.shots?.find((s) => s.id === slot.slotId);
        const caption = storyShot?.caption?.trim();
        if (caption) cues.push({ start: t + 0.2, end: t + clips[i].duration - 0.2, text: caption });
        t += clips[i].duration;
      });

      await fs.promises.mkdir(this.store.file(projectId, 'films'), { recursive: true });
      let subtitlesFile;
      let vttUrl = null;
      if (cues.length) {
        const subs = buildSubtitles(cues);
        subtitlesFile = this.store.file(projectId, 'films', `${versionId}.srt`);
        await fs.promises.writeFile(subtitlesFile, subs.srt);
        await fs.promises.writeFile(this.store.file(projectId, 'films', `${versionId}.vtt`), subs.vtt);
        vttUrl = this.store.url(projectId, 'films', `${versionId}.vtt`);
      }

      const filmFile = this.store.file(projectId, 'films', `${versionId}.mp4`);
      await concatClips(clips, filmFile, { ...size, subtitlesFile });
      const posterFile = this.store.file(projectId, 'films', `${versionId}.jpg`);
      await extractPoster(filmFile, posterFile, { at: Math.min(1.5, t / 4) }).catch(() => {});
      const meta = await probe(filmFile);
      await patch((v) => {
        v.film = {
          file: `films/${versionId}.mp4`,
          url: this.store.url(projectId, 'films', `${versionId}.mp4`),
          posterUrl: fs.existsSync(posterFile) ? this.store.url(projectId, 'films', `${versionId}.jpg`) : null,
          vttUrl,
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          assembledAt: new Date().toISOString(),
        };
        v.playlist = false;
        v.status = 'ready';
      });
    } catch (err) {
      this.log.warn(`[assembler] 拼接失败：${err.message}`);
      await patch((v) => {
        v.playlist = true;
        v.status = 'ready';
        v.assembleError = `成片拼接失败，已改为按镜头连播：${err.message.split('\n')[0]}`;
      });
    }
  }

  /** 「百变片场」对比墙导出：2–4 个风格版本并排成一条视频。 */
  async buildCompare(projectId, compareId) {
    const project = this.store.get(projectId);
    const compare = project?.compares.find((c) => c.id === compareId);
    if (!compare) return;
    const patch = (fn) =>
      this.store.update(projectId, (p) => {
        const c = p.compares.find((x) => x.id === compareId);
        if (c) fn(c);
      });
    try {
      if (!(await findFfmpeg())) throw new Error('没有找到 ffmpeg，无法导出对比视频');
      const inputs = [];
      for (const vid of compare.versionIds) {
        const v = project.versions.find((x) => x.id === vid);
        if (!v?.film) throw new Error(`「${v?.label ?? vid}」还没有成片`);
        const file = this.store.file(projectId, v.film.file);
        const meta = await probe(file);
        inputs.push({ path: file, duration: meta.duration, hasAudio: meta.hasAudio });
      }
      const portrait = (project.input?.ratio ?? '16:9') === '9:16';
      const tile = portrait ? { tileWidth: 270, tileHeight: 480 } : { tileWidth: 480, tileHeight: 270 };
      await fs.promises.mkdir(this.store.file(projectId, 'compares'), { recursive: true });
      const out = this.store.file(projectId, 'compares', `${compareId}.mp4`);
      await stackVideos(inputs, out, tile);
      await patch((c) => {
        c.status = 'ready';
        c.url = this.store.url(projectId, 'compares', `${compareId}.mp4`);
        c.finishedAt = new Date().toISOString();
      });
    } catch (err) {
      await patch((c) => {
        c.status = 'failed';
        c.error = err.message.split('\n')[0];
      });
    }
  }
}
