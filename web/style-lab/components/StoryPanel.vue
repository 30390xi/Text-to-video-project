<script setup>
import { computed, reactive, ref, watch } from 'vue';
import Icon from '@shared/components/Icon.vue';
import { api } from '@shared/api.js';
import { store } from '@shared/state.js';
import { toastError, toastSuccess } from '@shared/toast.js';
import { buildStylePrompt } from '@server/engine/compose.js';

/**
 * 「不变量 + 分镜」面板：角色的辨识特征、事件顺序在所有风格里都保持不变。
 * 这里写的内容会原样进入每个风格、每个镜头的提示词。
 */
const props = defineProps({
  project: { type: Object, required: true },
  previewStyle: { type: Object, default: null },
});
const emit = defineEmits(['saved']);

const SIZES = ['远景', '全景', '中景', '近景', '特写'];
const clone = (x) => JSON.parse(JSON.stringify(x ?? null));
const draft = ref(clone(props.project.story));
const dirty = ref(false);
const saving = ref(false);
const openShot = reactive({});
const showPrompt = reactive({});

watch(
  () => props.project.story,
  (story) => {
    if (!dirty.value) draft.value = clone(story);
  },
  { deep: true },
);

const limits = computed(() => store.presets?.limits ?? { minShot: 5, maxShot: 15, minTotal: 15, maxTotal: 30 });
const total = computed(() => draft.value?.shots.reduce((n, s) => n + (Number(s.duration) || 0), 0) ?? 0);
const touch = () => {
  dirty.value = true;
};

function setDuration(shot, delta) {
  const next = Math.min(limits.value.maxShot, Math.max(limits.value.minShot, (Number(shot.duration) || 5) + delta));
  if (next !== shot.duration) {
    shot.duration = next;
    touch();
  }
}
function setKey(id) {
  draft.value.keyShotId = id;
  touch();
}
function toggleChar(shot, name) {
  const list = shot.characters ?? (shot.characters = []);
  const i = list.indexOf(name);
  if (i >= 0) list.splice(i, 1);
  else list.push(name);
  touch();
}
function move(i, dir) {
  const list = draft.value.shots;
  const j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  touch();
}
function removeShot(i) {
  if (draft.value.shots.length <= 2) return toastError('至少保留 2 个镜头');
  const [s] = draft.value.shots.splice(i, 1);
  if (draft.value.keyShotId === s.id) draft.value.keyShotId = draft.value.shots[0].id;
  touch();
}
function addShot() {
  if (draft.value.shots.length >= 6) return toastError('最多 6 个镜头');
  const ids = draft.value.shots.map((s) => Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0));
  const id = `s${Math.max(0, ...ids) + 1}`;
  draft.value.shots.push({ id, title: '新镜头', duration: 5, shotSize: '中景', camera: '固定机位', action: '', event: '', characters: [], sound: '' });
  openShot[id] = true;
  touch();
}
function addCharacter() {
  if (draft.value.characters.length >= 4) return toastError('最多 4 个角色');
  draft.value.characters.push({ name: `角色${draft.value.characters.length + 1}`, identity: '', traits: '' });
  touch();
}
function removeCharacter(i) {
  const [c] = draft.value.characters.splice(i, 1);
  for (const s of draft.value.shots) s.characters = (s.characters ?? []).filter((n) => n !== c.name);
  touch();
}

async function save() {
  if (draft.value.shots.some((s) => !s.action?.trim())) {
    toastError('每个镜头都要写"画面"内容');
    throw new Error('invalid');
  }
  saving.value = true;
  try {
    const project = await api.put(`/projects/${props.project.id}/storyboard`, { story: draft.value });
    dirty.value = false;
    draft.value = clone(project.story);
    emit('saved', project);
    return project;
  } catch (err) {
    toastError(err);
    throw err;
  } finally {
    saving.value = false;
  }
}
async function saveClick() {
  try {
    await save();
    toastSuccess('分镜已保存');
  } catch {
    // 已提示
  }
}
function discard() {
  draft.value = clone(props.project.story);
  dirty.value = false;
}

const promptOf = (shot) => (props.previewStyle ? buildStylePrompt(draft.value, shot, props.previewStyle) : '');
defineExpose({ save, dirty });
</script>

<template>
  <div v-if="draft" class="sp stack" @input="touch">
    <section class="card inv">
      <div class="inv-head">
        <span class="seal">恒</span>
        <div class="grow">
          <div class="strong">不变量</div>
          <div class="tiny muted">换任何风格都保持不变，原样写进每个镜头</div>
        </div>
      </div>

      <div class="inv-block">
        <div class="label">角色与辨识特征</div>
        <div v-for="(c, i) in draft.characters" :key="i" class="char">
          <div class="row">
            <input v-model="c.name" class="input input-sm char-name" maxlength="12" placeholder="称呼" />
            <input v-model="c.identity" class="input input-sm grow" maxlength="40" placeholder="身份 / 物种" />
            <button type="button" class="btn btn-ghost btn-sm btn-icon" aria-label="删除角色" @click="removeCharacter(i)"><Icon name="x" :size="13" /></button>
          </div>
          <textarea v-model="c.traits" class="textarea traits" rows="2" maxlength="140" placeholder="不随风格改变的特征：体型、主色、标志性服饰或道具" />
        </div>
        <button type="button" class="btn btn-ghost btn-sm add" @click="addCharacter"><Icon name="plus" :size="13" />加一个角色</button>
      </div>

      <div class="inv-block">
        <div class="label">事件顺序</div>
        <ol class="events">
          <li v-for="(s, i) in draft.shots" :key="s.id">
            <span class="ev-no">{{ i + 1 }}</span>
            <input v-model="s.event" class="ev-input" maxlength="30" :placeholder="s.title" />
            <Icon v-if="s.id === draft.keyShotId" name="target" :size="13" class="key-ico" title="试镜镜头" />
          </li>
        </ol>
      </div>

      <div class="inv-block">
        <div class="label">场景</div>
        <textarea v-model="draft.setting" class="textarea" rows="2" maxlength="160" placeholder="时间、地点、环境（不写画风）" />
      </div>
    </section>

    <section class="stack shots">
      <div class="row">
        <div class="strong">分镜</div>
        <span class="tiny faint">{{ draft.shots.length }} 镜 · {{ total }} 秒 · <Icon name="target" :size="11" /> 为试镜镜头</span>
        <span class="spacer" />
        <button type="button" class="btn btn-ghost btn-sm" @click="addShot"><Icon name="plus" :size="13" />加镜头</button>
      </div>
      <article v-for="(shot, i) in draft.shots" :key="shot.id" class="card shot" :class="{ key: shot.id === draft.keyShotId }">
        <header class="shot-head" @click="openShot[shot.id] = !openShot[shot.id]">
          <span class="mono shot-no">{{ i + 1 }}</span>
          <span class="strong small ellipsis grow">{{ shot.title }}</span>
          <span class="tiny faint">{{ shot.shotSize }}</span>
          <div class="dur" @click.stop>
            <button type="button" aria-label="缩短" @click="setDuration(shot, -1)"><Icon name="minus" :size="12" /></button>
            <span class="mono">{{ shot.duration }}s</span>
            <button type="button" aria-label="加长" @click="setDuration(shot, 1)"><Icon name="plus" :size="12" /></button>
          </div>
          <button type="button" class="btn btn-ghost btn-sm btn-icon" :class="{ on: shot.id === draft.keyShotId }" title="设为试镜镜头" @click.stop="setKey(shot.id)"><Icon name="target" :size="14" /></button>
          <Icon :name="openShot[shot.id] ? 'chevron-up' : 'chevron-down'" :size="14" class="faint" />
        </header>
        <p v-if="!openShot[shot.id]" class="shot-preview small muted clamp-2">{{ shot.action }}</p>
        <div v-else class="shot-body stack stack-sm">
          <input v-model="shot.title" class="input input-sm" maxlength="12" placeholder="镜头名" />
          <div class="row">
            <select v-model="shot.shotSize" class="select input-sm" style="width: 84px" @change="touch">
              <option v-for="s in SIZES" :key="s" :value="s">{{ s }}</option>
            </select>
            <input v-model="shot.camera" class="input input-sm grow" maxlength="40" placeholder="运镜" />
          </div>
          <textarea v-model="shot.action" class="textarea" rows="3" maxlength="240" placeholder="画面：谁、在哪、做什么（不写画风）" />
          <div v-if="draft.characters.length" class="row row-wrap">
            <span class="label">出场</span>
            <button v-for="c in draft.characters" :key="c.name" type="button" class="chip chip-sm" :class="{ active: shot.characters?.includes(c.name) }" @click="toggleChar(shot, c.name)">{{ c.name }}</button>
          </div>
          <input v-model="shot.sound" class="input input-sm" maxlength="80" placeholder="声音：环境音 / 音效" />
          <div class="row">
            <button v-if="previewStyle" type="button" class="btn btn-ghost btn-sm" @click="showPrompt[shot.id] = !showPrompt[shot.id]"><Icon name="eye" :size="13" />{{ previewStyle.name }}版提示词</button>
            <span class="spacer" />
            <button type="button" class="btn btn-ghost btn-sm btn-icon" :disabled="i === 0" aria-label="上移" @click="move(i, -1)"><Icon name="arrow-up" :size="13" /></button>
            <button type="button" class="btn btn-ghost btn-sm btn-icon" :disabled="i === draft.shots.length - 1" aria-label="下移" @click="move(i, 1)"><Icon name="arrow-down" :size="13" /></button>
            <button type="button" class="btn btn-ghost btn-sm btn-icon btn-danger" aria-label="删除镜头" @click="removeShot(i)"><Icon name="trash" :size="13" /></button>
          </div>
          <pre v-if="showPrompt[shot.id]" class="prompt">{{ promptOf(shot) }}</pre>
        </div>
      </article>
    </section>

    <footer v-if="dirty" class="save-bar row">
      <span class="tiny">分镜有改动</span>
      <span class="spacer" />
      <button type="button" class="btn btn-sm" @click="discard">放弃</button>
      <button type="button" class="btn btn-sm btn-primary" :disabled="saving" @click="saveClick"><Icon name="check" :size="13" />保存</button>
    </footer>
  </div>
</template>

<style scoped>
.inv {
  overflow: hidden;
  border-top: 3px solid var(--accent);
}
.inv-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
}
.inv-block {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.inv-block + .inv-block {
  border-top: 1px dashed var(--border);
}
.char {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 6px;
}
.char-name {
  width: 84px;
  flex: none;
  font-weight: 600;
}
.traits {
  min-height: 52px;
  font-size: 13px;
}
.add {
  align-self: flex-start;
  margin-left: -8px;
}
.events {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.events li {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ev-no {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--panel-2);
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  color: var(--text-2);
  flex: none;
}
.ev-input {
  flex: 1;
  border: 0;
  border-bottom: 1px dashed var(--border-strong);
  background: transparent;
  padding: 3px 2px;
  font-size: 13px;
  outline: none;
  min-width: 0;
}
.ev-input:focus {
  border-bottom-color: var(--accent);
}
.key-ico {
  color: var(--accent);
}
.shot {
  overflow: hidden;
}
.shot.key {
  border-color: var(--accent-border);
}
.shot-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  cursor: pointer;
}
.shot-no {
  font-weight: 700;
  color: var(--accent-text);
  width: 16px;
}
.shot-preview {
  padding: 0 12px 10px 34px;
}
.shot-body {
  padding: 4px 12px 12px;
}
.dur {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
}
.dur button {
  width: 20px;
  height: 20px;
  border: 0;
  background: transparent;
  cursor: pointer;
  display: grid;
  place-items: center;
  color: var(--text-2);
  border-radius: 50%;
}
.dur span {
  font-size: 12px;
  min-width: 26px;
  text-align: center;
  font-weight: 650;
}
.on {
  color: var(--accent);
}
.prompt {
  margin: 0;
  white-space: pre-wrap;
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.6;
  background: var(--panel-2);
  border-radius: var(--radius-sm);
  padding: 9px 11px;
  color: var(--text-2);
}
.save-bar {
  position: sticky;
  bottom: 0;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--text);
  color: var(--bg);
  box-shadow: var(--shadow);
}
.save-bar .btn:not(.btn-primary) {
  background: transparent;
  color: var(--bg);
  border-color: rgba(255, 255, 255, 0.3);
}
</style>
