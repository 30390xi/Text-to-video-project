<script setup>
import { computed, reactive, ref, watch } from 'vue';
import Icon from '@shared/components/Icon.vue';
import { api } from '@shared/api.js';
import { store } from '@shared/state.js';
import { toastError, toastSuccess } from '@shared/toast.js';
import { buildDirectorPrompt } from '@server/engine/compose.js';

/** 分镜编辑器：整体设定 + 逐镜卡片。所有字段都可以改，改完保存后再开拍。 */
const props = defineProps({
  project: { type: Object, required: true },
  lockable: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
});
const emit = defineEmits(['saved']);

const SIZES = ['远景', '全景', '中景', '近景', '特写'];
const PURPOSES = ['开场', '铺垫', '转折', '高潮', '结尾'];

const clone = (x) => JSON.parse(JSON.stringify(x ?? null));
const draft = ref(clone(props.project.story));
const dirty = ref(false);
const saving = ref(false);
const showGlobal = ref(!props.compact);
const expanded = reactive({});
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
const totalOk = computed(() => total.value >= limits.value.minTotal && total.value <= limits.value.maxTotal);
const locked = computed(() => new Set(props.project.lockedSlots ?? []));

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

function move(i, dir) {
  const list = draft.value.shots;
  const j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  touch();
}

function removeShot(i) {
  if (draft.value.shots.length <= 2) return toastError('至少保留 2 个镜头');
  draft.value.shots.splice(i, 1);
  touch();
}

function nextShotId() {
  const ids = [...draft.value.shots, ...props.project.versions.flatMap((v) => v.story.shots)].map((s) => Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0));
  return `s${Math.max(0, ...ids) + 1}`;
}

function addShot() {
  if (draft.value.shots.length >= 6) return toastError('最多 6 个镜头');
  const id = nextShotId();
  draft.value.shots.push({ id, title: '新镜头', purpose: '', duration: 5, shotSize: '中景', camera: '固定机位', action: '', characters: [], mood: '', sound: '', caption: '', transition: '' });
  expanded[id] = true;
  touch();
}

function toggleChar(shot, name) {
  const list = shot.characters ?? (shot.characters = []);
  const i = list.indexOf(name);
  if (i >= 0) list.splice(i, 1);
  else list.push(name);
  touch();
}

function addCharacter() {
  if (draft.value.characters.length >= 4) return toastError('最多 4 个人物');
  draft.value.characters.push({ name: `角色${draft.value.characters.length + 1}`, look: '' });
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

async function toggleLock(id) {
  const next = new Set(locked.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  try {
    emit('saved', await api.put(`/projects/${props.project.id}/locks`, { slotIds: [...next] }));
  } catch (err) {
    toastError(err);
  }
}

const promptOf = (shot) => buildDirectorPrompt(draft.value, shot);

defineExpose({ save, discard, dirty });
</script>

<template>
  <div v-if="draft" class="sb" @input="touch">
    <section class="card sb-global">
      <button type="button" class="sb-global-head" @click="showGlobal = !showGlobal">
        <Icon name="layers" :size="16" />
        <span class="strong">整体设定</span>
        <span class="muted small ellipsis grow">{{ draft.title }} · {{ draft.characters.length }} 个人物 · 每个镜头都会带上这些设定</span>
        <Icon :name="showGlobal ? 'chevron-up' : 'chevron-down'" :size="16" />
      </button>
      <div v-if="showGlobal" class="sb-global-body">
        <div class="g2">
          <label class="field"><span class="label">片名</span><input v-model="draft.title" class="input" maxlength="16" /></label>
          <label class="field"><span class="label">一句话故事</span><input v-model="draft.logline" class="input" maxlength="80" /></label>
        </div>
        <label class="field"><span class="label">视觉风格（色调、光线、质感，加在每个镜头最前面）</span><textarea v-model="draft.visualStyle" class="textarea" rows="2" maxlength="160" /></label>
        <label class="field"><span class="label">场景（时间、地点、天气）</span><textarea v-model="draft.setting" class="textarea" rows="2" maxlength="160" /></label>
        <div class="field">
          <span class="label">人物（外观写得越具体，各镜头越一致）</span>
          <div v-for="(c, i) in draft.characters" :key="i" class="char-row">
            <input v-model="c.name" class="input input-sm char-name" maxlength="12" placeholder="称呼" />
            <input v-model="c.look" class="input input-sm grow" maxlength="140" placeholder="年龄、发型、服装颜色、显著特征" />
            <button type="button" class="btn btn-ghost btn-sm btn-icon" aria-label="删除人物" @click="removeCharacter(i)"><Icon name="x" :size="14" /></button>
          </div>
          <button type="button" class="btn btn-ghost btn-sm add-char" @click="addCharacter"><Icon name="plus" :size="14" />加一个人物</button>
        </div>
      </div>
    </section>

    <TransitionGroup tag="div" name="rise" class="sb-shots">
      <article v-for="(shot, i) in draft.shots" :key="shot.id" class="card shot" :class="{ locked: locked.has(shot.id) }">
        <header class="shot-head">
          <span class="shot-no mono">{{ String(i + 1).padStart(2, '0') }}</span>
          <input v-model="shot.title" class="shot-title" maxlength="12" aria-label="镜头名" />
          <select v-model="shot.purpose" class="purpose" aria-label="叙事作用" @change="touch">
            <option value="">作用</option>
            <option v-for="p in PURPOSES" :key="p" :value="p">{{ p }}</option>
          </select>
          <span class="spacer" />
          <div class="dur" title="镜头时长">
            <button type="button" aria-label="缩短" @click="setDuration(shot, -1)"><Icon name="minus" :size="13" /></button>
            <span class="mono">{{ shot.duration }}s</span>
            <button type="button" aria-label="加长" @click="setDuration(shot, 1)"><Icon name="plus" :size="13" /></button>
          </div>
          <button v-if="lockable" type="button" class="btn btn-ghost btn-sm btn-icon" :class="{ 'lock-on': locked.has(shot.id) }" :title="locked.has(shot.id) ? '已锁定：AI 改戏时不会动它' : '锁定这个镜头'" @click="toggleLock(shot.id)">
            <Icon :name="locked.has(shot.id) ? 'lock' : 'unlock'" :size="15" />
          </button>
        </header>

        <div class="shot-body">
          <div class="shot-line">
            <select v-model="shot.shotSize" class="select input-sm size" aria-label="景别" @change="touch">
              <option v-for="s in SIZES" :key="s" :value="s">{{ s }}</option>
            </select>
            <input v-model="shot.camera" class="input input-sm grow" maxlength="40" placeholder="运镜：缓慢推近 / 手持跟拍 / 固定机位…" />
          </div>
          <textarea v-model="shot.action" class="textarea action" rows="2" maxlength="240" placeholder="画面：谁、在哪、做什么、怎么动（要看得见）" />

          <div v-if="!compact || expanded[shot.id]" class="shot-more">
            <div v-if="draft.characters.length" class="row row-wrap">
              <span class="label">出场</span>
              <button v-for="c in draft.characters" :key="c.name" type="button" class="chip chip-sm" :class="{ active: shot.characters?.includes(c.name) }" @click="toggleChar(shot, c.name)">{{ c.name }}</button>
            </div>
            <div class="g2">
              <input v-model="shot.mood" class="input input-sm" maxlength="80" placeholder="氛围 / 光线" />
              <input v-model="shot.sound" class="input input-sm" maxlength="80" placeholder="声音：环境音 / 音效 / 短台词" />
            </div>
            <div class="g2">
              <input v-model="shot.caption" class="input input-sm" maxlength="30" placeholder="字幕（可空，会显示在成片上）" />
              <input v-model="shot.transition" class="input input-sm" maxlength="24" placeholder="转场：硬切 / 动作匹配…" />
            </div>
          </div>

          <div class="shot-tools row">
            <button v-if="compact" type="button" class="btn btn-ghost btn-sm" @click="expanded[shot.id] = !expanded[shot.id]">
              <Icon :name="expanded[shot.id] ? 'chevron-up' : 'chevron-down'" :size="14" />{{ expanded[shot.id] ? '收起' : '更多' }}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" @click="showPrompt[shot.id] = !showPrompt[shot.id]"><Icon name="eye" :size="14" />{{ showPrompt[shot.id] ? '收起提示词' : '提示词' }}</button>
            <span class="spacer" />
            <button type="button" class="btn btn-ghost btn-sm btn-icon" :disabled="i === 0" aria-label="上移" @click="move(i, -1)"><Icon name="arrow-up" :size="14" /></button>
            <button type="button" class="btn btn-ghost btn-sm btn-icon" :disabled="i === draft.shots.length - 1" aria-label="下移" @click="move(i, 1)"><Icon name="arrow-down" :size="14" /></button>
            <button type="button" class="btn btn-ghost btn-sm btn-icon btn-danger" aria-label="删除镜头" @click="removeShot(i)"><Icon name="trash" :size="14" /></button>
          </div>
          <pre v-if="showPrompt[shot.id]" class="prompt">{{ promptOf(shot) }}</pre>
        </div>
      </article>
    </TransitionGroup>

    <footer class="sb-foot">
      <span class="small">共 {{ draft.shots.length }} 个镜头 · 总长 <strong class="mono" :class="{ bad: !totalOk }">{{ total }} 秒</strong></span>
      <span v-if="!totalOk" class="tiny" style="color: var(--warn)">活动建议 {{ limits.minTotal }}–{{ limits.maxTotal }} 秒</span>
      <button type="button" class="btn btn-ghost btn-sm" @click="addShot"><Icon name="plus" :size="14" />加一个镜头</button>
      <span class="spacer" />
      <template v-if="dirty">
        <button type="button" class="btn btn-sm" @click="discard">放弃修改</button>
        <button type="button" class="btn btn-sm btn-primary" :disabled="saving" @click="saveClick"><Icon name="check" :size="14" />保存分镜</button>
      </template>
      <span v-else class="tiny faint row"><Icon name="check" :size="13" />已保存</span>
    </footer>
  </div>
</template>

<style scoped>
.sb {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.sb-global {
  overflow: hidden;
}
.sb-global-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 16px;
  border: 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
}
.sb-global-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 2px 16px 16px;
}
.g2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.char-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.char-name {
  width: 110px;
  flex: none;
}
.add-char {
  align-self: flex-start;
  margin-left: -8px;
}
.sb-shots {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.shot {
  overflow: hidden;
  border-left: 3px solid var(--accent-border);
}
.shot.locked {
  border-left-color: var(--ok);
}
.shot-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px 9px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--panel-2);
}
.shot-no {
  font-weight: 700;
  color: var(--accent-text);
  font-size: 13px;
}
.shot-title {
  border: 0;
  background: transparent;
  font-weight: 650;
  font-size: 14.5px;
  outline: none;
  width: 9em;
  min-width: 0;
  padding: 2px 4px;
  border-radius: 4px;
}
.shot-title:focus {
  background: var(--input-bg, var(--panel));
}
.purpose {
  border: 1px solid var(--border-strong);
  background: transparent;
  border-radius: 999px;
  font-size: 11.5px;
  padding: 1px 8px;
  color: var(--text-2);
}
.dur {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  padding: 1px;
}
.dur button {
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  display: grid;
  place-items: center;
  color: var(--text-2);
}
.dur button:hover {
  background: var(--panel);
  color: var(--text);
}
.dur span {
  min-width: 30px;
  text-align: center;
  font-size: 12.5px;
  font-weight: 650;
}
.lock-on {
  color: var(--ok);
}
.shot-body {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 12px 14px 10px;
}
.shot-line {
  display: flex;
  gap: 8px;
}
.size {
  width: 86px;
  flex: none;
  height: 30px;
}
.action {
  min-height: 58px;
}
.shot-more {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.shot-tools {
  gap: 2px;
  margin: 0 -6px -4px;
}
.prompt {
  margin: 0;
  white-space: pre-wrap;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  background: var(--input-bg, var(--panel-2));
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  color: var(--text-2);
}
.sb-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 4px 2px;
}
.sb-foot .bad {
  color: var(--warn);
}
@media (max-width: 720px) {
  .g2 {
    grid-template-columns: 1fr;
  }
}
</style>
