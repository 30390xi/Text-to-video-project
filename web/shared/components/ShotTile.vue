<script setup>
import { computed, ref } from 'vue';
import Icon from './Icon.vue';
import { ACTIVE, SHOT_STATUS, elapsed } from '../format.js';

/** 一个镜头的卡片：完成后可悬停预览，生成中显示进度，失败可重试。 */
const props = defineProps({
  shot: { type: Object, default: null },
  index: { type: Number, default: 0 },
  title: { type: String, default: '' },
  duration: { type: Number, default: 0 },
  tag: { type: String, default: '' }, // keep | new | add
  position: { type: Number, default: 0 },
  now: { type: Number, default: () => Date.now() },
  aspect: { type: String, default: '16:9' },
  selected: { type: Boolean, default: false },
  showTitle: { type: Boolean, default: true },
  label: { type: String, default: '' },
});
const emit = defineEmits(['retry', 'select']);

const video = ref(null);
const status = computed(() => props.shot?.status ?? 'waiting');
const meta = computed(() => SHOT_STATUS[status.value] ?? SHOT_STATUS.waiting);
const active = computed(() => ACTIVE.has(status.value));
const ratioCss = computed(() => {
  const [w, h] = String(props.aspect).split(':').map(Number);
  return w && h ? `${w} / ${h}` : '16 / 9';
});
const waitedMs = computed(() => {
  const s = props.shot;
  if (!s) return 0;
  const from = s.startedAt ?? s.submittedAt ?? s.createdAt;
  return from ? props.now - Date.parse(from) : 0;
});
const tagMeta = computed(
  () =>
    ({
      keep: { text: '沿用', tone: 'tone-ok', icon: 'copy' },
      new: { text: '新拍', tone: 'tone-accent', icon: 'clapper' },
      add: { text: '新增', tone: 'tone-new', icon: 'plus' },
    })[props.tag],
);

function hover(on) {
  const v = video.value;
  if (!v) return;
  if (on) {
    v.currentTime = 0;
    v.play().catch(() => {});
  } else {
    v.pause();
  }
}
</script>

<template>
  <div class="tile" :class="[`st-${status}`, { selected }]" @mouseenter="hover(true)" @mouseleave="hover(false)" @click="emit('select')">
    <div class="tile-media" :style="{ aspectRatio: ratioCss }">
      <video
        v-if="status === 'succeeded' && shot?.clip?.url"
        ref="video"
        :src="shot.clip.url"
        :poster="shot.clip.posterUrl || undefined"
        muted
        loop
        playsinline
        preload="metadata"
      />
      <div v-else class="tile-state">
        <template v-if="status === 'failed'">
          <Icon name="alert" :size="20" style="color: var(--danger)" />
          <div class="tile-err clamp-2" :title="shot?.error?.message">{{ shot?.error?.message ?? '生成失败' }}</div>
          <button class="btn btn-sm" @click.stop="emit('retry', shot.id)"><Icon name="refresh" :size="13" />重试</button>
        </template>
        <template v-else>
          <div class="tile-progress"><span :class="{ run: status === 'running' || status === 'downloading' }" /></div>
          <div class="tile-status">
            <span class="dot" :class="{ pulse: active }" />{{ meta.label }}<template v-if="status === 'waiting' && position"> · 第 {{ position }} 位</template>
          </div>
          <div v-if="active && waitedMs > 1500" class="tiny mono faint">{{ elapsed(waitedMs) }}</div>
          <div v-if="shot?.phaseNote" class="tiny tile-note">{{ shot.phaseNote }}</div>
        </template>
      </div>
      <span v-if="index" class="tile-index mono">{{ String(index).padStart(2, '0') }}</span>
      <span v-if="tagMeta" class="badge tile-tag" :class="tagMeta.tone"><Icon :name="tagMeta.icon" :size="11" />{{ tagMeta.text }}</span>
      <span v-if="label" class="badge tile-label">{{ label }}</span>
    </div>
    <div v-if="showTitle" class="tile-foot">
      <span class="ellipsis strong small">{{ title || shot?.title }}</span>
      <span class="spacer" />
      <span v-if="duration" class="tiny mono faint">{{ duration }}s</span>
    </div>
  </div>
</template>

<style scoped>
.tile {
  border-radius: var(--radius);
  background: var(--panel);
  border: 1px solid var(--border);
  overflow: hidden;
  transition:
    border-color 0.15s,
    box-shadow 0.15s,
    transform 0.15s;
}
.tile:hover {
  border-color: var(--border-hover, var(--text-3));
}
.tile.selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.tile-media {
  position: relative;
  background: var(--tile-bg, #111);
  display: grid;
  place-items: center;
  overflow: hidden;
}
.tile-media video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.tile-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 10px;
  text-align: center;
  color: var(--tile-text, var(--text-2));
  font-size: 12.5px;
  width: 100%;
}
.st-waiting .tile-media,
.st-queued .tile-media,
.st-submitting .tile-media,
.st-running .tile-media,
.st-downloading .tile-media {
  background:
    radial-gradient(120% 80% at 20% 0%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 60%),
    var(--tile-bg, var(--panel-2));
}
.tile-progress {
  width: 62%;
  height: 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--text) 12%, transparent);
  overflow: hidden;
}
.tile-progress span {
  display: block;
  height: 100%;
  width: 30%;
  border-radius: 4px;
  background: color-mix(in srgb, var(--text) 32%, transparent);
}
.tile-progress span.run {
  background: var(--accent);
  animation: slide 1.3s ease-in-out infinite;
}
@keyframes slide {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(340%);
  }
}
.tile-status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}
.tile-status .dot {
  color: var(--accent);
}
.tile-err {
  color: var(--tile-text, #fff);
  font-size: 12px;
  max-width: 92%;
}
.tile-note {
  color: var(--warn);
}
.tile-index {
  position: absolute;
  top: 7px;
  left: 8px;
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  background: rgba(0, 0, 0, 0.55);
  padding: 1px 6px;
  border-radius: 5px;
}
.tile-tag {
  position: absolute;
  top: 7px;
  right: 7px;
  height: 20px;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
}
.tile-label {
  position: absolute;
  bottom: 7px;
  left: 7px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
}
.tile-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
}
</style>
