<script setup>
import { computed, reactive, ref } from 'vue';
import Icon from '@shared/components/Icon.vue';
import VideoPlayer from '@shared/components/VideoPlayer.vue';
import ShotTile from '@shared/components/ShotTile.vue';
import StyleSwatch from './StyleSwatch.vue';
import { api } from '@shared/api.js';
import { VERSION_STATUS, since } from '@shared/format.js';
import { toastError, toastSuccess } from '@shared/toast.js';

/** 对比墙：多个风格的整片同步播放、逐镜对齐、导出并排对比视频，并展示一致性保障。 */
const props = defineProps({
  project: { type: Object, required: true },
  now: { type: Number, default: () => Date.now() },
});
const emit = defineEmits(['retry', 'replace']);

const view = ref('films');
const players = ref({});
const selected = reactive({});
const exporting = ref(false);

const films = computed(() => props.project.versions.filter((v) => v.kind === 'style-film'));
const storyShots = computed(() => props.project.story?.shots ?? []);
const readyFilms = computed(() => films.value.filter((v) => v.status === 'ready'));
const selectedIds = computed(() => readyFilms.value.filter((v) => selected[v.id] && v.film).map((v) => v.id));
const compares = computed(() => [...(props.project.compares ?? [])].reverse());

function slots(v) {
  return v.slots.map((slot) => ({
    slot,
    shot: props.project.shots[slot.shotId],
    storyShot: v.story.shots.find((s) => s.id === slot.slotId) ?? {},
  }));
}

function clips(v) {
  return slots(v).map((x) => ({
    url: x.shot?.status === 'succeeded' ? x.shot.clip?.url : '',
    poster: x.shot?.clip?.posterUrl ?? '',
    duration: x.shot?.clip?.duration ?? x.storyShot.duration,
    label: x.storyShot.event || x.storyShot.title,
    tone: x.slot.reused ? 'keep' : '',
  }));
}

/** 一致性保障（提示词层面）：风格描述、角色特征、事件顺序是否原样带进了每个镜头。 */
function checks(v) {
  const list = slots(v);
  const stylePrompt = v.style?.prompt ?? '';
  const styleOk = list.filter((x) => x.shot?.prompt?.includes(stylePrompt)).length;
  let castNeed = 0;
  let castOk = 0;
  for (const x of list) {
    for (const name of x.storyShot.characters ?? []) {
      const c = v.story.characters.find((ch) => ch.name === name);
      if (!c?.traits) continue;
      castNeed += 1;
      if (x.shot?.prompt?.includes(c.traits)) castOk += 1;
    }
  }
  const orderOk = v.slots.map((s) => s.slotId).join() === v.story.shots.map((s) => s.id).join();
  return [
    { ok: styleOk === list.length, text: `风格描述 ${styleOk}/${list.length} 镜` },
    { ok: castOk === castNeed, text: castNeed ? `角色特征 ${castOk}/${castNeed} 处` : '无固定角色' },
    { ok: orderOk, text: '事件顺序一致' },
  ];
}

const progress = (v) => {
  const list = slots(v);
  return { done: list.filter((x) => x.shot?.status === 'succeeded').length, total: list.length };
};
const statusMeta = (v) => VERSION_STATUS[v.status] ?? VERSION_STATUS.generating;

function playAll() {
  for (const v of films.value) {
    const p = players.value[v.id];
    p?.seek(0);
    p?.play();
  }
}
function pauseAll() {
  for (const p of Object.values(players.value)) p?.pause();
}

async function exportCompare() {
  exporting.value = true;
  try {
    emit('replace', await api.post(`/projects/${props.project.id}/compares`, { versionIds: selectedIds.value }));
    toastSuccess('正在导出并排对比视频…');
  } catch (err) {
    toastError(err);
  } finally {
    exporting.value = false;
  }
}

const styleObj = (v) => ({ ...v.style, palette: v.style?.palette ?? [] });
const labelsOf = (c) => c.versionIds.map((id) => props.project.versions.find((v) => v.id === id)?.label).join(' ｜ ');
</script>

<template>
  <div class="wall stack stack-lg">
    <div class="toolbar row">
      <div class="seg">
        <button :class="{ active: view === 'films' }" @click="view = 'films'"><Icon name="grid" :size="13" />整片</button>
        <button :class="{ active: view === 'align' }" @click="view = 'align'"><Icon name="layers" :size="13" />逐镜对齐</button>
      </div>
      <span class="spacer" />
      <template v-if="view === 'films'">
        <button class="btn btn-sm" :disabled="!films.length" @click="playAll"><Icon name="play" :size="12" />全部从头播放</button>
        <button class="btn btn-sm btn-ghost" @click="pauseAll"><Icon name="pause" :size="12" />暂停</button>
      </template>
    </div>

    <div v-if="view === 'films'" class="films" :class="`n${Math.min(films.length, 4)}`">
      <article v-for="v in films" :key="v.id" class="film card">
        <header class="film-head row">
          <StyleSwatch :style="styleObj(v)" size="sm" />
          <div class="grow" style="min-width: 0">
            <div class="film-name">{{ v.label }}</div>
            <div class="tiny faint">{{ since(v.createdAt, now) }}</div>
          </div>
          <span class="badge" :class="`tone-${statusMeta(v).tone}`">{{ statusMeta(v).label }}<template v-if="v.status === 'generating'"> {{ progress(v).done }}/{{ progress(v).total }}</template></span>
          <label v-if="v.status === 'ready' && v.film" class="pick tiny" title="选进并排对比"><input v-model="selected[v.id]" type="checkbox" />对比</label>
        </header>
        <VideoPlayer
          v-if="clips(v).some((c) => c.url)"
          :ref="(el) => (players[v.id] = el)"
          :src="v.status === 'ready' ? v.film?.url || '' : ''"
          :poster="v.film?.posterUrl"
          :clips="clips(v)"
          :aspect="project.input.ratio"
          :download="v.film?.url"
          :download-name="`${project.title}-${v.label}.mp4`"
          compact
        />
        <div v-else class="mini-grid">
          <ShotTile
            v-for="(x, i) in slots(v)"
            :key="x.slot.slotId"
            :shot="x.shot"
            :index="i + 1"
            :aspect="project.input.ratio"
            :now="now"
            :show-title="false"
            :position="project.queuePositions?.[x.slot.shotId] ?? 0"
            @retry="emit('retry', $event)"
          />
        </div>
        <div v-if="slots(v).some((x) => x.shot?.status === 'failed')" class="fail-row row tiny">
          <Icon name="alert" :size="13" style="color: var(--danger)" />有镜头失败
          <button v-for="x in slots(v).filter((y) => y.shot?.status === 'failed')" :key="x.slot.shotId" class="btn btn-sm" @click="emit('retry', x.slot.shotId)">重试「{{ x.storyShot.title }}」</button>
        </div>
        <footer class="checks">
          <span v-for="c in checks(v)" :key="c.text" class="check" :class="{ ok: c.ok }"><Icon :name="c.ok ? 'check' : 'alert'" :size="12" />{{ c.text }}</span>
        </footer>
      </article>
    </div>

    <div v-else class="align card">
      <div class="align-scroll">
        <table>
          <thead>
            <tr>
              <th class="ev-col">事件</th>
              <th v-for="v in films" :key="v.id">
                <div class="row th-style"><StyleSwatch :style="styleObj(v)" size="sm" />{{ v.style?.name }}</div>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(s, i) in storyShots" :key="s.id">
              <td class="ev-col">
                <div class="ev-no">{{ i + 1 }}</div>
                <div class="strong small">{{ s.event || s.title }}</div>
                <div class="tiny faint">{{ s.shotSize }} · {{ s.duration }}s</div>
              </td>
              <td v-for="v in films" :key="v.id">
                <ShotTile
                  v-if="v.slots.find((x) => x.slotId === s.id)"
                  :shot="project.shots[v.slots.find((x) => x.slotId === s.id).shotId]"
                  :aspect="project.input.ratio"
                  :now="now"
                  :show-title="false"
                  @retry="emit('retry', $event)"
                />
                <div v-else class="tiny faint">（这个版本拍摄时还没有这一镜）</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="tiny muted align-note">同一行是同一个事件：风格变了，角色、动作和顺序保持一致。鼠标悬停可预览。</p>
    </div>

    <section class="card export">
      <div class="card-head">
        <Icon name="split" :size="16" />
        <span class="card-title grow">导出并排对比视频</span>
        <span class="tiny faint">在上面勾选 2–4 个已出片的版本</span>
        <button class="btn btn-primary btn-sm" :disabled="selectedIds.length < 2 || selectedIds.length > 4 || exporting" @click="exportCompare">
          <Icon name="download" :size="13" />导出（已选 {{ selectedIds.length }}）
        </button>
      </div>
      <div v-if="compares.length" class="compares">
        <div v-for="c in compares" :key="c.id" class="cmp-item">
          <div class="row small">
            <span class="strong ellipsis grow">{{ labelsOf(c) }}</span>
            <span v-if="c.status === 'rendering'" class="badge tone-info"><span class="dot pulse" />导出中</span>
            <span v-else-if="c.status === 'failed'" class="badge tone-danger">失败</span>
            <a v-else :href="c.url" download class="btn btn-sm"><Icon name="download" :size="13" />下载</a>
          </div>
          <VideoPlayer v-if="c.status === 'ready'" :src="c.url" :aspect="project.input.ratio === '9:16' ? (c.versionIds.length === 2 ? '9:8' : '9:16') : c.versionIds.length === 2 ? '32:9' : '16:9'" :timeline="false" compact />
          <div v-else-if="c.status === 'failed'" class="tiny" style="color: var(--danger)">{{ c.error }}</div>
        </div>
      </div>
      <div v-else class="tiny faint" style="padding: 12px 18px">两条以上整片出片后，可以把它们并排导出成一条视频，方便路演展示。</div>
    </section>
  </div>
</template>

<style scoped>
.toolbar .seg button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.films {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.films.n1 {
  grid-template-columns: minmax(0, 720px);
}
.film {
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.film-head {
  gap: 10px;
}
.film-name {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 16px;
}
.pick {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  cursor: pointer;
}
.pick input {
  accent-color: var(--accent);
}
.mini-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.fail-row {
  flex-wrap: wrap;
  gap: 6px;
}
.checks {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--warn-soft);
  color: var(--warn);
}
.check.ok {
  background: var(--ok-soft);
  color: var(--ok);
}
.align {
  overflow: hidden;
}
.align-scroll {
  overflow: auto;
}
table {
  border-collapse: separate;
  border-spacing: 10px;
  min-width: 100%;
}
th {
  text-align: left;
  font-weight: 650;
  font-family: var(--font-display);
  min-width: 200px;
}
.th-style {
  gap: 8px;
}
td {
  vertical-align: top;
}
.ev-col {
  min-width: 130px;
  width: 130px;
}
.ev-no {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1.5px solid var(--accent);
  color: var(--accent);
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  margin-bottom: 4px;
}
.align-note {
  padding: 0 16px 12px;
}
.compares {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 18px;
}
.cmp-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
@media (max-width: 900px) {
  .films {
    grid-template-columns: 1fr;
  }
}
</style>
