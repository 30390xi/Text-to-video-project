<script setup>
import { computed, reactive, ref, watch } from 'vue';
import Icon from '@shared/components/Icon.vue';
import { api } from '@shared/api.js';
import { estimate, store } from '@shared/state.js';
import { costText, num } from '@shared/format.js';
import { toastError, toastSuccess } from '@shared/toast.js';

/** 导演意见 → AI 修改方案（保留哪些、重拍哪些）→ 确认后开拍下一条。 */
const props = defineProps({
  project: { type: Object, required: true },
  baseVersionId: { type: String, default: '' },
});
const emit = defineEmits(['replace', 'applied']);

const FIELD = {
  title: '镜头名',
  purpose: '作用',
  duration: '时长',
  shotSize: '景别',
  camera: '运镜',
  action: '画面',
  characters: '出场人物',
  mood: '氛围',
  sound: '声音',
  caption: '字幕',
  transition: '转场',
  global: '整体设定',
  cast: '人物外观',
  visualStyle: '视觉风格',
  setting: '场景',
  tone: '情绪',
};

const note = ref('');
const proposing = ref(false);
const applying = ref(false);
const overrides = reactive({});

const proposed = computed(() => [...props.project.revisions].reverse().find((r) => r.status === 'proposed'));
watch(
  () => proposed.value?.id,
  () => {
    for (const k of Object.keys(overrides)) delete overrides[k];
  },
);
const history = computed(() =>
  props.project.revisions
    .filter((r) => r.status === 'applied' || r.status === 'discarded')
    .slice()
    .reverse(),
);
const base = computed(() => props.project.versions.find((v) => v.id === props.baseVersionId) ?? props.project.versions.at(-1));
const lockedCount = computed(() => (props.project.lockedSlots ?? []).length);
const suggestions = computed(() => store.presets?.noteSuggestions ?? []);
const nextTake = computed(() => props.project.versions.length + 1);

function effective(d) {
  const o = overrides[d.shotId];
  if (d.status === 'keep') return o === 'regenerate' ? 'redo' : 'keep';
  if (d.status === 'update') return o === 'keep' ? 'keep' : 'redo';
  if (d.status === 'add') return 'redo';
  return 'remove';
}

const plan = computed(() => {
  const r = proposed.value;
  if (!r) return null;
  const byId = Object.fromEntries(r.story.shots.map((s) => [s.id, s]));
  const rows = r.diff.map((d) => ({ ...d, shot: byId[d.shotId], eff: effective(d) }));
  const redo = rows.filter((x) => x.eff === 'redo');
  const redoSeconds = redo.reduce((n, x) => n + (x.shot?.duration ?? 0), 0);
  const allSeconds = r.story.shots.reduce((n, s) => n + (s.duration ?? 0), 0);
  return { rows, redoSeconds, allSeconds, redoCount: redo.length, keepCount: rows.filter((x) => x.eff === 'keep').length };
});
const planCost = computed(() => (plan.value ? estimate(plan.value.redoSeconds) : null));
const fullCost = computed(() => (plan.value ? estimate(plan.value.allSeconds) : null));
const sourceText = computed(() => {
  const src = proposed.value?.source;
  if (!src) return '';
  return src.mode === 'llm' ? `由 ${src.model} 理解意见` : '内置规则理解（未配置大模型）';
});

const BADGE = {
  keep: { text: '沿用', cls: 'tone-ok' },
  redo: { text: '重拍', cls: 'tone-accent' },
  remove: { text: '删除', cls: 'tone-muted' },
};
function badge(row) {
  if (row.status === 'add') return { text: '新增', cls: 'tone-new' };
  return BADGE[row.eff];
}
function toggleText(row) {
  if (row.status === 'keep') return overrides[row.shotId] === 'regenerate' ? '改回沿用' : '这镜也重拍';
  return overrides[row.shotId] === 'keep' ? '按方案重拍' : '保持原样';
}
function toggle(row) {
  if (row.status === 'keep') overrides[row.shotId] = overrides[row.shotId] === 'regenerate' ? undefined : 'regenerate';
  else if (row.status === 'update') overrides[row.shotId] = overrides[row.shotId] === 'keep' ? undefined : 'keep';
}
const fmt = (v) => (Array.isArray(v) ? v.join('、') || '（无）' : v === '' || v == null ? '（空）' : String(v));

async function propose() {
  const text = note.value.trim();
  if (!text || proposing.value) return;
  proposing.value = true;
  try {
    emit('replace', await api.post(`/projects/${props.project.id}/revisions`, { note: text, baseVersionId: base.value?.id }));
  } catch (err) {
    toastError(err);
  } finally {
    proposing.value = false;
  }
}

async function apply() {
  if (!proposed.value) return;
  applying.value = true;
  try {
    const clean = Object.fromEntries(Object.entries(overrides).filter(([, v]) => v));
    const project = await api.post(`/projects/${props.project.id}/revisions/${proposed.value.id}/apply`, { overrides: clean });
    note.value = '';
    emit('replace', project);
    emit('applied');
    toastSuccess(`${project.versions.at(-1).label} 开拍！只重拍需要改的镜头`);
  } catch (err) {
    toastError(err);
  } finally {
    applying.value = false;
  }
}

async function discard() {
  try {
    emit('replace', await api.post(`/projects/${props.project.id}/revisions/${proposed.value.id}/discard`));
  } catch (err) {
    toastError(err);
  }
}

const resultLabel = (r) => props.project.versions.find((v) => v.id === r.resultVersionId)?.label;
</script>

<template>
  <div class="notes stack">
    <div class="card card-pad stack">
      <div class="row">
        <Icon name="message" :size="17" style="color: var(--accent-text)" />
        <strong>导演意见</strong>
        <span class="spacer" />
        <span v-if="base" class="tiny faint">基于 {{ base.label }}</span>
      </div>
      <textarea
        v-model="note"
        class="textarea"
        rows="3"
        maxlength="200"
        placeholder="看完这一版，哪里想改？比如：只把结尾改得更悬疑"
        @keydown.enter.ctrl.prevent="propose"
        @keydown.enter.meta.prevent="propose"
      />
      <div class="chips">
        <button v-for="s in suggestions" :key="s" type="button" class="chip chip-sm" @click="note = s">{{ s }}</button>
      </div>
      <div class="row">
        <span v-if="lockedCount" class="tiny faint row" style="gap: 4px"><Icon name="lock" :size="12" />已锁定 {{ lockedCount }} 个镜头，AI 不会改动</span>
        <span class="spacer" />
        <button class="btn btn-primary" :disabled="!note.trim() || proposing" @click="propose">
          <Icon :name="proposing ? 'refresh' : 'sparkles'" :class="{ spin: proposing }" :size="15" />{{ proposing ? '正在理解…' : '生成修改方案' }}
        </button>
      </div>
    </div>

    <div v-if="proposing" class="card card-pad stack thinking">
      <div class="small muted">AI 正在理解你的意见，判断要动哪几个镜头……</div>
      <div class="skeleton" style="height: 14px; width: 80%" />
      <div class="skeleton" style="height: 14px; width: 60%" />
      <div class="skeleton" style="height: 14px; width: 70%" />
    </div>

    <Transition name="rise">
      <div v-if="proposed && plan && !proposing" class="card plan">
        <div class="plan-head row">
          <span class="badge tone-accent"><Icon name="wand" :size="12" />修改方案</span>
          <span class="small muted ellipsis">「{{ proposed.note }}」</span>
        </div>
        <p class="plan-summary">{{ proposed.summary }}</p>

        <div v-for="g in proposed.globalChanges" :key="g.field" class="change small">
          <span class="field">{{ FIELD[g.field] ?? g.field }}</span>
          <del v-if="g.before">{{ g.before }}</del><ins>{{ g.after }}</ins>
        </div>
        <div v-if="proposed.warnings.length" class="notice tone-warn small">
          <Icon name="alert" :size="15" class="icon" />
          <div>
            <div v-for="w in proposed.warnings" :key="w">{{ w }}</div>
          </div>
        </div>

        <ul class="rows">
          <li v-for="row in plan.rows" :key="row.shotId" :class="`eff-${row.eff}`">
            <div class="row">
              <span class="badge" :class="badge(row).cls">{{ badge(row).text }}</span>
              <span class="strong small ellipsis grow">{{ row.title }}</span>
              <Icon v-if="row.locked" name="lock" :size="13" class="faint" />
              <button v-if="row.status === 'keep' || row.status === 'update'" class="btn btn-ghost btn-sm" @click="toggle(row)">{{ toggleText(row) }}</button>
            </div>
            <div v-if="row.changes.length && row.eff === 'redo'" class="changes">
              <div v-for="(c, ci) in row.changes" :key="ci" class="change tiny">
                <span class="field">{{ FIELD[c.field] ?? c.field }}</span>
                <template v-if="c.field === 'global' || c.field === 'cast'">{{ c.after }}</template>
                <template v-else><del>{{ fmt(c.before) }}</del><ins>{{ fmt(c.after) }}</ins></template>
              </div>
            </div>
          </li>
        </ul>

        <div class="plan-cost small">
          <div>
            重拍 <strong>{{ plan.redoCount }}</strong> 镜 · 沿用 <strong>{{ plan.keepCount }}</strong> 镜 · {{ costText(planCost) }}
          </div>
          <div v-if="fullCost.tokens" class="tiny muted">
            直接调模型整条重来要 {{ costText(fullCost) }}，这次省下 <strong>{{ num(fullCost.tokens - planCost.tokens) }} {{ fullCost.unit }}</strong>
          </div>
          <div v-else class="tiny muted">直接调模型要整条 {{ plan.allSeconds }} 秒重来，这次只生成 {{ plan.redoSeconds }} 秒</div>
        </div>

        <div class="row plan-actions">
          <span class="tiny faint">{{ sourceText }}</span>
          <span class="spacer" />
          <button class="btn btn-sm" @click="discard">不要了</button>
          <button class="btn btn-primary" :disabled="applying || !plan.redoCount" @click="apply">
            <Icon :name="applying ? 'refresh' : 'clapper'" :class="{ spin: applying }" :size="15" />按方案开拍 Take {{ nextTake }}
          </button>
        </div>
      </div>
    </Transition>

    <div v-if="history.length" class="card card-pad stack stack-sm">
      <div class="section-title">改戏记录</div>
      <div v-for="r in history" :key="r.id" class="hist row small">
        <Icon name="history" :size="14" class="faint" />
        <span class="ellipsis grow">「{{ r.note }}」</span>
        <span v-if="r.status === 'applied'" class="badge tone-ok">→ {{ resultLabel(r) }}</span>
        <span v-else class="badge tone-muted">已放弃</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.plan {
  overflow: hidden;
  border-color: var(--accent-border);
}
.plan-head {
  padding: 12px 16px 0;
}
.plan-summary {
  padding: 8px 16px 10px;
  font-size: 14.5px;
  font-weight: 560;
}
.plan > .change,
.plan > .notice {
  margin: 0 16px 8px;
}
.rows {
  list-style: none;
  margin: 0;
  padding: 4px 8px;
  border-top: 1px solid var(--border);
}
.rows li {
  padding: 8px;
  border-radius: 8px;
}
.rows li + li {
  border-top: 1px dashed var(--border);
}
.rows li.eff-redo {
  background: linear-gradient(90deg, var(--accent-soft), transparent 70%);
}
.rows li.eff-remove {
  opacity: 0.55;
}
.changes {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 0 2px 4px;
}
.change {
  line-height: 1.55;
}
.change .field {
  display: inline-block;
  min-width: 3.2em;
  margin-right: 6px;
  color: var(--text-3);
  font-weight: 600;
}
del {
  color: var(--text-3);
  text-decoration-color: rgba(255, 107, 107, 0.7);
  margin-right: 6px;
}
ins {
  text-decoration: none;
  color: var(--accent-text);
}
.plan-cost {
  padding: 10px 16px;
  border-top: 1px solid var(--border);
  background: var(--panel-2);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.plan-actions {
  padding: 12px 16px;
}
.hist {
  gap: 8px;
}
</style>
