<script setup>
import { computed, reactive, ref } from 'vue';
import Icon from '@shared/components/Icon.vue';
import VideoPlayer from '@shared/components/VideoPlayer.vue';
import ShotTile from '@shared/components/ShotTile.vue';
import StyleSwatch from './StyleSwatch.vue';
import { since } from '@shared/format.js';

/** 风格试镜结果：同一个关键镜头，多种风格并排；勾选满意的风格去拍整片。 */
const props = defineProps({
  project: { type: Object, required: true },
  styles: { type: Array, default: () => [] },
  now: { type: Number, default: () => Date.now() },
});
const emit = defineEmits(['retry', 'film']);

const picked = reactive({});
const players = ref({});

const tests = computed(() => [...(props.project.styleTests ?? [])].reverse());
const styleOf = (id) => props.styles.find((s) => s.id === id) ?? props.project.customStyles?.find((s) => s.id === id) ?? { id, name: id, palette: [] };
const filmed = computed(() => new Set(props.project.versions.map((v) => v.styleId)));

function pickedIds(test) {
  return test.entries.filter((e) => picked[`${test.id}:${e.styleId}`]).map((e) => e.styleId);
}

function playAll(test) {
  for (const e of test.entries) {
    const p = players.value[`${test.id}:${e.styleId}`];
    p?.seek(0);
    p?.play();
  }
}

const clipOf = (shot, title) => [{ url: shot?.clip?.url ?? '', poster: shot?.clip?.posterUrl ?? '', duration: shot?.clip?.duration ?? shot?.request.duration, label: title }];
</script>

<template>
  <div class="tests stack stack-lg">
    <section v-for="(test, ti) in tests" :key="test.id" class="test card">
      <header class="test-head row">
        <span class="badge" :class="ti === 0 ? 'tone-accent' : 'tone-muted'">{{ ti === 0 ? '最新试镜' : '试镜' }}</span>
        <span class="small">镜头「<strong>{{ test.slotTitle }}</strong>」× {{ test.entries.length }} 种风格</span>
        <span class="tiny faint">{{ since(test.createdAt, now) }}</span>
        <span class="spacer" />
        <button class="btn btn-sm" :disabled="!test.entries.some((e) => project.shots[e.shotId]?.status === 'succeeded')" @click="playAll(test)"><Icon name="play" :size="12" />同时播放</button>
      </header>
      <div class="entries" :class="`n${test.entries.length}`">
        <div v-for="e in test.entries" :key="e.styleId" class="entry" :class="{ picked: picked[`${test.id}:${e.styleId}`] }">
          <div class="entry-top row">
            <StyleSwatch :style="styleOf(e.styleId)" size="sm" />
            <span class="strong entry-name">{{ e.styleName }}</span>
            <span v-if="e.reused" class="badge tone-ok tiny">沿用</span>
            <span class="spacer" />
            <label class="pick tiny" :title="filmed.has(e.styleId) ? '这个风格已经拍过整片' : '勾选后拍整片'">
              <input v-model="picked[`${test.id}:${e.styleId}`]" type="checkbox" :disabled="project.shots[e.shotId]?.status !== 'succeeded'" />选它
            </label>
          </div>
          <VideoPlayer
            v-if="project.shots[e.shotId]?.status === 'succeeded'"
            :ref="(el) => (players[`${test.id}:${e.styleId}`] = el)"
            :clips="clipOf(project.shots[e.shotId], test.slotTitle)"
            :aspect="project.input.ratio"
            compact
            :timeline="false"
            muted
          />
          <ShotTile
            v-else
            :shot="project.shots[e.shotId]"
            :aspect="project.input.ratio"
            :now="now"
            :show-title="false"
            :position="project.queuePositions?.[e.shotId] ?? 0"
            @retry="emit('retry', $event)"
          />
        </div>
      </div>
      <footer class="test-foot row">
        <span class="tiny muted">满意的风格勾上「选它」，整片里这个镜头会直接沿用，不重复花额度。</span>
        <span class="spacer" />
        <button class="btn btn-primary btn-sm" :disabled="!pickedIds(test).length" @click="emit('film', pickedIds(test))">
          <Icon name="film" :size="14" />用选中的 {{ pickedIds(test).length || '' }} 种风格拍整片
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.test {
  overflow: hidden;
}
.test-head {
  padding: 11px 14px;
  border-bottom: 1px solid var(--border);
}
.entries {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding: 14px;
}
.entries.n1 {
  grid-template-columns: minmax(0, 560px);
}
.entries.n3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.entry {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 8px;
  border-radius: 12px;
  border: 1.5px solid transparent;
  transition: border-color 0.15s;
}
.entry.picked {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.entry-name {
  font-family: var(--font-display);
}
.pick {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  color: var(--text-2);
}
.pick input {
  accent-color: var(--accent);
}
.test-foot {
  padding: 10px 14px;
  border-top: 1px solid var(--border);
  background: var(--panel-2);
}
@media (max-width: 900px) {
  .entries,
  .entries.n3 {
    grid-template-columns: 1fr;
  }
}
</style>
