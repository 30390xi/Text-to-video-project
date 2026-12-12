<script setup>
import { computed, ref } from 'vue';
import Icon from '@shared/components/Icon.vue';
import VideoPlayer from '@shared/components/VideoPlayer.vue';
import ShotTile from '@shared/components/ShotTile.vue';
import { VERSION_STATUS, elapsed, since } from '@shared/format.js';

/** 放映室：版本切换、成片播放、生成进度、镜头条、与上一版对比。 */
const props = defineProps({
  project: { type: Object, required: true },
  selectedId: { type: String, default: '' },
  now: { type: Number, default: () => Date.now() },
});
const emit = defineEmits(['update:selectedId', 'retry', 'reroll']);

const compare = ref(false);
const leftPlayer = ref(null);
const rightPlayer = ref(null);

const versions = computed(() => props.project.versions);
const version = computed(() => versions.value.find((v) => v.id === props.selectedId) ?? versions.value.at(-1));
const parent = computed(() => versions.value.find((v) => v.id === version.value?.parentId) ?? null);

function slotInfo(v, base) {
  if (!v) return [];
  return v.slots.map((slot) => {
    const shot = props.project.shots[slot.shotId];
    const storyShot = v.story.shots.find((s) => s.id === slot.slotId) ?? {};
    let tag = '';
    if (base) tag = slot.reused ? 'keep' : base.slots.some((b) => b.slotId === slot.slotId) ? 'new' : 'add';
    return { slot, shot, storyShot, tag };
  });
}

const slots = computed(() => slotInfo(version.value, parent.value));
const parentSlots = computed(() => slotInfo(parent.value, null));
const done = computed(() => slots.value.filter((x) => x.shot?.status === 'succeeded').length);
const failed = computed(() => slots.value.filter((x) => x.shot?.status === 'failed').length);
const generating = computed(() => ['generating', 'assembling'].includes(version.value?.status));
const startedAt = computed(() => version.value?.createdAt);
const redoCount = computed(() => slots.value.filter((x) => x.tag === 'new' || x.tag === 'add').length);
const keepCount = computed(() => slots.value.filter((x) => x.tag === 'keep').length);

const toClips = (list) =>
  list.map((x) => ({
    url: x.shot?.status === 'succeeded' ? x.shot.clip?.url : '',
    poster: x.shot?.clip?.posterUrl ?? '',
    duration: x.shot?.clip?.duration ?? x.storyShot.duration,
    label: x.storyShot.title,
    caption: x.storyShot.caption,
    tone: x.tag === 'keep' ? 'keep' : x.tag === 'new' ? 'new' : x.tag === 'add' ? 'add' : '',
  }));
const clips = computed(() => toClips(slots.value));
const hasClip = computed(() => clips.value.some((c) => c.url));
const filmUrl = computed(() => (version.value?.status === 'ready' && version.value.film?.url) || '');
const parentFilm = computed(() => (parent.value?.film?.url && parent.value.status === 'ready' ? parent.value.film.url : ''));
const canCompare = computed(() => parent.value && parentSlots.value.some((x) => x.shot?.status === 'succeeded') && hasClip.value);

const TIPS = [
  '镜头会同时生成，一般 1–3 分钟出片；可以先在右边写下一条导演意见。',
  '提意见时说清楚"改哪一镜、改成什么样"，AI 会只重拍那一镜，其余原样保留。',
  '在「分镜」里锁定满意的镜头，之后无论怎么改戏，AI 都不会动它。',
  '完全相同的镜头不会重复生成：改回原样、或换个版本对比，都不额外花额度。',
  '某一镜不满意又说不出哪里不好？点它下面的「再来一条」，只重拍这一镜。',
];
const tip = computed(() => TIPS[Math.floor(props.now / 7000) % TIPS.length]);

function select(id) {
  compare.value = false;
  emit('update:selectedId', id);
}

function playBoth() {
  leftPlayer.value?.seek(0);
  rightPlayer.value?.seek(0);
  leftPlayer.value?.play();
  rightPlayer.value?.play();
}

const statusMeta = (v) => VERSION_STATUS[v.status] ?? VERSION_STATUS.generating;
</script>

<template>
  <section v-if="version" class="room">
    <div class="room-head">
      <div class="takes">
        <button v-for="v in versions" :key="v.id" class="take" :class="{ active: v.id === version.id }" @click="select(v.id)">
          <span class="dot" :class="[`tone-${statusMeta(v).tone}`, { pulse: ['generating', 'assembling'].includes(v.status) }]" />
          {{ v.label }}
        </button>
      </div>
      <span class="spacer" />
      <button v-if="canCompare" class="btn btn-sm" :class="{ 'btn-soft': compare }" @click="compare = !compare"><Icon name="split" :size="14" />{{ compare ? '退出对比' : `对比 ${parent.label}` }}</button>
    </div>

    <div class="room-sub small muted">
      <span class="badge" :class="`tone-${statusMeta(version).tone}`">{{ statusMeta(version).label }}</span>
      <span v-if="version.note" class="ellipsis">「{{ version.note }}」</span>
      <span v-if="parent" class="tiny">重拍 {{ redoCount }} 镜 · 沿用 {{ keepCount }} 镜</span>
      <span class="spacer" />
      <span class="tiny faint">{{ since(version.createdAt, now) }}</span>
    </div>

    <div v-if="compare && parent" class="compare">
      <div class="stack stack-sm">
        <div class="row small"><span class="badge tone-muted">{{ parent.label }}</span><span class="muted ellipsis">{{ parent.note }}</span></div>
        <VideoPlayer ref="leftPlayer" :src="parentFilm" :poster="parent.film?.posterUrl" :clips="toClips(parentSlots)" :aspect="project.input.ratio" />
      </div>
      <div class="stack stack-sm">
        <div class="row small"><span class="badge tone-accent">{{ version.label }}</span><span class="muted ellipsis">{{ version.note }}</span></div>
        <VideoPlayer ref="rightPlayer" :src="filmUrl" :poster="version.film?.posterUrl" :clips="clips" :aspect="project.input.ratio" />
      </div>
      <div class="compare-bar row">
        <button class="btn btn-primary btn-sm" @click="playBoth"><Icon name="play" :size="13" />两版同时从头播放</button>
        <span class="tiny muted">时间轴上青色为沿用的镜头，琥珀色为重拍的镜头。</span>
      </div>
    </div>

    <template v-else>
      <VideoPlayer
        v-if="hasClip"
        :src="filmUrl"
        :poster="version.film?.posterUrl"
        :clips="clips"
        :aspect="project.input.ratio"
        :download="version.film?.url"
        :download-name="`${project.title}-${version.label}.mp4`"
      >
        <div v-if="generating" class="live-badge"><span class="dot pulse" />{{ version.status === 'assembling' ? '正在拼接成片' : `生成中 ${done}/${slots.length}` }}</div>
      </VideoPlayer>
      <div v-else class="stage-wait" :style="{ aspectRatio: project.input.ratio.replace(':', ' / ') }">
        <div class="clapper-anim"><Icon name="clapper" :size="40" /></div>
        <div class="strong">片场开工中：{{ slots.length }} 个镜头同时生成</div>
        <div class="small muted">已用时 <span class="mono">{{ elapsed(now - Date.parse(startedAt)) }}</span> · 完成 {{ done }}/{{ slots.length }}</div>
        <div class="tip small"><Icon name="info" :size="14" />{{ tip }}</div>
      </div>
    </template>

    <div v-if="generating" class="progress">
      <div class="progress-track"><span :style="{ width: `${(done / Math.max(1, slots.length)) * 100}%` }" /></div>
      <span class="tiny muted mono">{{ done }}/{{ slots.length }}</span>
    </div>
    <div v-if="failed && !generating" class="notice tone-warn small">
      <Icon name="alert" :size="15" class="icon" />有 {{ failed }} 个镜头生成失败，可以在下面单独重试；其余镜头已经可以播放。
    </div>
    <div v-if="version.assembleError" class="notice tone-info small"><Icon name="info" :size="15" class="icon" />{{ version.assembleError }}</div>

    <div class="strip">
      <div v-for="(x, i) in slots" :key="x.slot.slotId" class="strip-item">
        <ShotTile
          :shot="x.shot"
          :index="i + 1"
          :title="x.storyShot.title"
          :duration="x.storyShot.duration"
          :tag="x.tag"
          :now="now"
          :aspect="project.input.ratio"
          :position="project.queuePositions?.[x.slot.shotId] ?? 0"
          @retry="emit('retry', $event)"
        />
        <button v-if="x.shot?.status === 'succeeded' && !generating" class="btn btn-ghost btn-sm reroll" title="不改分镜，只把这一镜重新拍一条" @click="emit('reroll', { versionId: version.id, slotId: x.slot.slotId })">
          <Icon name="refresh" :size="13" />再来一条
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.room {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.room-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.takes {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.take {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 13px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--panel);
  color: var(--text-2);
  cursor: pointer;
  font-family: var(--font-mono);
  font-size: 12.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}
.take.active {
  background: var(--accent);
  color: var(--accent-ink);
  border-color: var(--accent);
}
.take .dot {
  background: currentColor;
}
.take .dot.tone-ok {
  color: var(--ok);
}
.take .dot.tone-accent,
.take .dot.tone-info {
  color: var(--accent);
}
.take .dot.tone-warn {
  color: var(--warn);
}
.take .dot.tone-danger {
  color: var(--danger);
}
.take.active .dot {
  color: var(--accent-ink);
}
.room-sub {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.live-badge {
  position: absolute;
  top: 12px;
  left: 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font-size: 12px;
}
.live-badge .dot {
  color: var(--accent);
}
.stage-wait {
  width: 100%;
  max-height: 68vh;
  border-radius: var(--radius-lg);
  border: 1px dashed var(--border-strong);
  background:
    radial-gradient(60% 60% at 50% 40%, rgba(245, 165, 36, 0.08), transparent 70%),
    repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.015) 0 2px, transparent 2px 9px),
    var(--tile-bg);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  text-align: center;
  padding: 24px;
}
.clapper-anim {
  color: var(--accent);
  animation: clap 1.8s ease-in-out infinite;
  transform-origin: 30% 70%;
}
@keyframes clap {
  0%,
  70%,
  100% {
    transform: rotate(0);
  }
  80% {
    transform: rotate(-12deg);
  }
  90% {
    transform: rotate(0);
  }
}
.tip {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 520px;
  margin-top: 6px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--panel-2);
  color: var(--text-2);
}
.progress {
  display: flex;
  align-items: center;
  gap: 10px;
}
.progress-track {
  flex: 1;
  height: 5px;
  border-radius: 5px;
  background: var(--panel-2);
  overflow: hidden;
}
.progress-track span {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--accent), var(--accent-hover));
  border-radius: 5px;
  transition: width 0.5s var(--ease);
}
.strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 12px;
}
.strip-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.reroll {
  align-self: flex-start;
  color: var(--text-2);
}
.compare {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}
.compare-bar {
  grid-column: 1 / -1;
}
@media (max-width: 900px) {
  .compare {
    grid-template-columns: 1fr;
  }
}
</style>
