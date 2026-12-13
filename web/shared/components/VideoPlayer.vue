<script setup>
import { computed, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { clock } from '../format.js';

/**
 * 播放器：有成片（src）就播成片；没有成片时按 clips 顺序无缝连播。
 * 下方时间轴按镜头分段，颜色表示"保留 / 重拍 / 新增"，点击可跳到对应镜头。
 * 字幕用叠加层显示（两种模式表现一致）。
 */
const props = defineProps({
  src: { type: String, default: '' },
  poster: { type: String, default: '' },
  clips: { type: Array, default: () => [] }, // [{ url, poster, duration, label, caption, tone }]
  aspect: { type: String, default: '16:9' },
  muted: { type: Boolean, default: false },
  download: { type: String, default: '' },
  downloadName: { type: String, default: '' },
  compact: { type: Boolean, default: false },
  timeline: { type: Boolean, default: true },
  captions: { type: Boolean, default: true },
});
const emit = defineEmits(['play', 'pause', 'ended', 'seeked']);

const root = ref(null);
const video = ref(null);
const timelineEl = ref(null);
const playing = ref(false);
const started = ref(false);
const isMuted = ref(props.muted);
const clipIndex = ref(0);
const localTime = ref(0);
const mediaDuration = ref(0);
let pendingSeek = null;
let resumeAfterLoad = false;

const filmMode = computed(() => Boolean(props.src));
const segments = computed(() => props.clips.map((c) => ({ ...c, duration: Number(c.duration) || 5 })));
const starts = computed(() => {
  let t = 0;
  return segments.value.map((s) => {
    const start = t;
    t += s.duration;
    return start;
  });
});
const planned = computed(() => segments.value.reduce((n, s) => n + s.duration, 0));
const scale = computed(() => (filmMode.value && mediaDuration.value && planned.value ? mediaDuration.value / planned.value : 1));
const total = computed(() => (filmMode.value ? mediaDuration.value || planned.value : planned.value));
const globalTime = computed(() => (filmMode.value ? localTime.value : (starts.value[clipIndex.value] ?? 0) + localTime.value));
const currentIndex = computed(() => {
  if (!filmMode.value) return clipIndex.value;
  const t = globalTime.value / scale.value;
  let idx = 0;
  starts.value.forEach((s, i) => {
    if (t >= s - 0.01) idx = i;
  });
  return idx;
});
const caption = computed(() => (props.captions ? (segments.value[currentIndex.value]?.caption ?? '') : ''));
const currentSrc = computed(() => (filmMode.value ? props.src : (segments.value[clipIndex.value]?.url ?? '')));
const currentPoster = computed(() => (filmMode.value ? props.poster : segments.value[clipIndex.value]?.poster || props.poster));
const progress = computed(() => (total.value ? Math.min(1, globalTime.value / total.value) : 0));
const ratio = computed(() => {
  const [w, h] = String(props.aspect).split(':').map(Number);
  return w && h ? { css: `${w} / ${h}`, portrait: h > w } : { css: '16 / 9', portrait: false };
});
const hasMedia = computed(() => Boolean(currentSrc.value));

function firstPlayable(from = 0) {
  for (let i = from; i < segments.value.length; i += 1) if (segments.value[i].url) return i;
  return -1;
}

function reset() {
  playing.value = false;
  started.value = false;
  localTime.value = 0;
  mediaDuration.value = 0;
  pendingSeek = null;
  resumeAfterLoad = false;
  clipIndex.value = Math.max(0, firstPlayable());
}
watch(
  () => [props.src, props.clips.map((c) => c.url).join('|')],
  () => reset(),
  { immediate: true },
);

function onLoaded() {
  if (filmMode.value) mediaDuration.value = video.value?.duration || 0;
  if (pendingSeek != null && video.value) {
    video.value.currentTime = pendingSeek;
    pendingSeek = null;
  }
  if (resumeAfterLoad) {
    resumeAfterLoad = false;
    video.value?.play().catch(() => {});
  }
}

function onTime() {
  localTime.value = video.value?.currentTime ?? 0;
}

function onEnded() {
  if (!filmMode.value) {
    const next = firstPlayable(clipIndex.value + 1);
    if (next >= 0) {
      clipIndex.value = next;
      localTime.value = 0;
      resumeAfterLoad = true;
      return;
    }
    clipIndex.value = Math.max(0, firstPlayable());
    localTime.value = 0;
  }
  playing.value = false;
  emit('ended');
}

async function play() {
  if (!video.value || !currentSrc.value) return;
  started.value = true;
  try {
    await video.value.play();
  } catch {
    // 浏览器可能阻止自动播放，忽略
  }
}
function pause() {
  video.value?.pause();
}
function toggle() {
  if (playing.value) pause();
  else play();
}

/** 跳到全片的第 t 秒。 */
function seek(t) {
  const target = Math.max(0, Math.min(t, Math.max(0, total.value - 0.05)));
  if (filmMode.value) {
    if (video.value) video.value.currentTime = target;
    localTime.value = target;
  } else {
    let idx = 0;
    starts.value.forEach((s, i) => {
      if (target >= s) idx = i;
    });
    if (!segments.value[idx]?.url) idx = firstPlayable(idx);
    if (idx < 0) return;
    const offset = Math.max(0, target - starts.value[idx]);
    if (idx !== clipIndex.value) {
      resumeAfterLoad = playing.value;
      pendingSeek = offset;
      clipIndex.value = idx;
      localTime.value = offset;
    } else if (video.value) {
      video.value.currentTime = offset;
    }
  }
  emit('seeked', target);
}

function seekSegment(i) {
  seek(starts.value[i] * scale.value + 0.02);
}

function onTimelineClick(e) {
  const rect = timelineEl.value.getBoundingClientRect();
  seek(((e.clientX - rect.left) / rect.width) * total.value);
}

function toggleMute() {
  isMuted.value = !isMuted.value;
  if (video.value) video.value.muted = isMuted.value;
}

function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else root.value?.requestFullscreen?.();
}

defineExpose({ play, pause, seek, toggle, playing, globalTime, total });
</script>

<template>
  <div ref="root" class="vp" :class="{ compact, portrait: ratio.portrait }">
    <div class="vp-stage" :style="{ aspectRatio: ratio.css }" @click="hasMedia && toggle()">
      <video
        v-if="hasMedia"
        ref="video"
        :src="currentSrc"
        :poster="currentPoster || undefined"
        :muted="isMuted"
        playsinline
        preload="metadata"
        @loadedmetadata="onLoaded"
        @timeupdate="onTime"
        @play="
          playing = true;
          emit('play');
        "
        @pause="
          playing = false;
          emit('pause');
        "
        @ended="onEnded"
      />
      <div v-else class="vp-empty"><slot name="empty">还没有可播放的画面</slot></div>
      <Transition name="fade">
        <div v-if="caption && started" class="vp-caption">{{ caption }}</div>
      </Transition>
      <Transition name="fade">
        <button v-if="hasMedia && !playing" class="vp-big" aria-label="播放" @click.stop="play">
          <Icon name="play" :size="compact ? 20 : 30" />
        </button>
      </Transition>
      <div class="vp-overlay"><slot /></div>
    </div>

    <div v-if="hasMedia" class="vp-bar">
      <button class="vp-btn" :aria-label="playing ? '暂停' : '播放'" @click="toggle"><Icon :name="playing ? 'pause' : 'play'" :size="15" /></button>
      <div v-if="timeline" ref="timelineEl" class="vp-timeline" @click="onTimelineClick">
        <div
          v-for="(seg, i) in segments"
          :key="i"
          class="vp-seg"
          :class="[seg.tone ? `tone-${seg.tone}` : '', { active: i === currentIndex, missing: !filmMode && !seg.url }]"
          :style="{ flexGrow: seg.duration }"
          :title="seg.label"
          @click.stop="seekSegment(i)"
        >
          <span v-if="!compact" class="vp-seg-label">{{ seg.label }}</span>
        </div>
        <div class="vp-head" :style="{ left: `${progress * 100}%` }" />
      </div>
      <div v-else class="spacer" />
      <span class="vp-time mono">{{ clock(globalTime) }}<template v-if="!compact"> / {{ clock(total) }}</template></span>
      <button class="vp-btn" :aria-label="isMuted ? '取消静音' : '静音'" @click="toggleMute"><Icon :name="isMuted ? 'mute' : 'volume'" :size="15" /></button>
      <a v-if="download && !compact" class="vp-btn" :href="download" :download="downloadName || ''" aria-label="下载" title="下载 mp4"><Icon name="download" :size="15" /></a>
      <button v-if="!compact" class="vp-btn" aria-label="全屏" @click="fullscreen"><Icon name="maximize" :size="15" /></button>
    </div>
  </div>
</template>

<style scoped>
.vp {
  position: relative;
  border-radius: var(--radius-lg);
  overflow: hidden;
  background: var(--panel);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
}
.vp:fullscreen {
  border-radius: 0;
  border: 0;
  background: #14171d;
  justify-content: center;
}
.vp-stage {
  position: relative;
  width: 100%;
  max-height: 68vh;
  background: #1c2028;
  cursor: pointer;
  display: grid;
  place-items: center;
}
.portrait .vp-stage {
  width: auto;
  height: min(68vh, 720px);
  margin: 0 auto;
}
.compact .vp-stage {
  max-height: none;
}
.compact.portrait .vp-stage {
  height: auto;
  width: 100%;
}
.vp:fullscreen .vp-stage {
  max-height: calc(100vh - 48px);
  height: calc(100vh - 48px);
  width: 100%;
  aspect-ratio: auto !important;
}
video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.vp-empty {
  color: rgba(255, 255, 255, 0.55);
  font-size: 13px;
  padding: 20px;
  text-align: center;
}
.vp-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.vp-overlay > :deep(*) {
  pointer-events: auto;
}
.vp-caption {
  position: absolute;
  left: 50%;
  bottom: 7%;
  transform: translateX(-50%);
  max-width: 86%;
  padding: 5px 14px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.62);
  color: #fff;
  font-size: clamp(13px, 2.1vw, 19px);
  line-height: 1.45;
  text-align: center;
  letter-spacing: 0.04em;
  pointer-events: none;
}
.compact .vp-caption {
  font-size: 11.5px;
  bottom: 5%;
}
.vp-big {
  position: absolute;
  width: 68px;
  height: 68px;
  border-radius: 50%;
  border: 0;
  display: grid;
  place-items: center;
  color: #111;
  background: rgba(255, 255, 255, 0.92);
  cursor: pointer;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.35);
  padding-left: 5px;
  transition: transform 0.15s;
}
.vp-big:hover {
  transform: scale(1.06);
}
.compact .vp-big {
  width: 44px;
  height: 44px;
  padding-left: 3px;
}
.vp-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--panel);
  border-top: 1px solid var(--border);
  color: var(--text);
}
.compact .vp-bar {
  padding: 5px 8px;
  gap: 5px;
}
.vp-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 0;
  background: transparent;
  color: var(--text-2);
  cursor: pointer;
  flex: none;
  transition: background 0.15s, color 0.15s;
}
.vp-btn:hover {
  background: var(--panel-2);
  color: var(--text);
}
.vp-timeline {
  position: relative;
  flex: 1;
  display: flex;
  gap: 3px;
  height: 24px;
  cursor: pointer;
  align-items: stretch;
}
.compact .vp-timeline {
  height: 14px;
}
.vp-seg {
  flex-basis: 0;
  min-width: 6px;
  border-radius: 4px;
  background: var(--panel-2);
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  padding: 0 6px;
  color: var(--text-2);
  transition: background 0.15s;
}
.vp-seg:hover {
  background: var(--border-strong);
}
.vp-seg.tone-keep {
  background: color-mix(in srgb, var(--keep, #0f766e) 22%, var(--panel-2));
  color: var(--keep, #0f766e);
}
.vp-seg.tone-new {
  background: color-mix(in srgb, var(--accent) 24%, var(--panel-2));
  color: var(--accent-text);
}
.vp-seg.tone-add {
  background: color-mix(in srgb, var(--new, #7c3aed) 22%, var(--panel-2));
  color: var(--new, #7c3aed);
}
.vp-seg.active {
  outline: 1.5px solid var(--accent);
  outline-offset: -1.5px;
}
.vp-seg.missing {
  background: repeating-linear-gradient(45deg, color-mix(in srgb, var(--text) 7%, transparent) 0 6px, transparent 6px 12px);
}
.vp-seg-label {
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0.92;
  pointer-events: none;
}
.vp-head {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 2px;
  margin-left: -1px;
  background: var(--accent);
  border-radius: 2px;
  pointer-events: none;
  box-shadow: 0 0 6px color-mix(in srgb, var(--accent) 50%, transparent);
}
.vp-time {
  font-size: 12px;
  color: var(--text-2);
  min-width: 36px;
  text-align: right;
}
</style>
