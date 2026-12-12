<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import Icon from '@shared/components/Icon.vue';
import StoryPanel from '../components/StoryPanel.vue';
import StylePicker from '../components/StylePicker.vue';
import StyleTests from '../components/StyleTests.vue';
import FilmWall from '../components/FilmWall.vue';
import { api } from '@shared/api.js';
import { useNow, useProject } from '@shared/useProject.js';
import { activeProvider, estimate, loadPresets, openSettings, store } from '@shared/state.js';
import { costText } from '@shared/format.js';
import { toastError, toastSuccess } from '@shared/toast.js';

const props = defineProps({ id: { type: String, required: true } });
const router = useRouter();
const { project, notFound, replace } = useProject(computed(() => props.id));
const now = useNow();
const storyPanel = ref(null);
const tab = ref('test');
const selected = ref([]);
const busy = reactive({ story: false, test: false, film: false });
const editingTitle = ref(false);
const titleDraft = ref('');

onMounted(() => loadPresets().catch(() => {}));

const p = computed(() => project.value);
const styles = computed(() => store.presets?.styles ?? []);
const allStyles = computed(() => [...styles.value, ...(p.value?.customStyles ?? [])]);
const selectedStyles = computed(() => selected.value.map((id) => allStyles.value.find((s) => s.id === id)).filter(Boolean));
const previewStyle = computed(() => selectedStyles.value[0] ?? styles.value[0] ?? null);
const films = computed(() => p.value?.versions.filter((v) => v.kind === 'style-film') ?? []);
const keyShot = computed(() => p.value?.story?.shots.find((s) => s.id === p.value.story.keyShotId) ?? p.value?.story?.shots[0]);
const storyTotal = computed(() => p.value?.story?.shots.reduce((n, s) => n + s.duration, 0) ?? 0);
const testCost = computed(() => estimate((keyShot.value?.duration ?? 5) * selected.value.length));
const filmCost = computed(() => estimate(storyTotal.value * selected.value.length));
const sourceText = computed(() => {
  const src = p.value?.storySource;
  if (!src) return '';
  return src.mode === 'llm' ? `分镜由 ${src.model} 编排` : '分镜由内置模板生成';
});

// 首次加载：已经有整片就打开对比墙；之后新建整片时自动切过去
let initialized = false;
watch(
  () => films.value.length,
  (n, old) => {
    if (!p.value) return;
    if (!initialized) {
      initialized = true;
      if (n) tab.value = 'wall';
      return;
    }
    if (n > (old ?? 0)) tab.value = 'wall';
  },
  { immediate: true },
);

function ensureProvider() {
  if (activeProvider.value?.configured) return true;
  toastError('当前视频模型还没配置 Key，请先在设置里填写，或切换到演示模式');
  openSettings();
  return false;
}

async function saveIfDirty() {
  if (storyPanel.value?.dirty) await storyPanel.value.save();
}

async function startTest() {
  if (!ensureProvider()) return;
  busy.test = true;
  try {
    await saveIfDirty();
    replace(await api.post(`/projects/${props.id}/style-tests`, { styleIds: selected.value }));
    toastSuccess(`试镜开拍：${selectedStyles.value.map((s) => s.name).join('、')}`);
  } catch (err) {
    if (err?.message !== 'invalid') toastError(err);
  } finally {
    busy.test = false;
  }
}

async function startFilms(ids = selected.value) {
  if (!ensureProvider()) return;
  busy.film = true;
  try {
    await saveIfDirty();
    replace(await api.post(`/projects/${props.id}/style-films`, { styleIds: ids }));
    tab.value = 'wall';
    toastSuccess('整片开拍！试镜过的镜头会直接沿用');
  } catch (err) {
    if (err?.message !== 'invalid') toastError(err);
  } finally {
    busy.film = false;
  }
}

async function retry(shotId) {
  try {
    replace(await api.post(`/projects/${props.id}/shots/${shotId}/retry`));
  } catch (err) {
    toastError(err);
  }
}

async function regenerateStory(useTemplate = false) {
  if (p.value?.story && !window.confirm('重新生成会替换当前分镜（已拍的版本不受影响），确定吗？')) return;
  busy.story = true;
  try {
    replace(await api.post(`/projects/${props.id}/storyboard`, { useTemplate }));
  } catch (err) {
    toastError(err);
  } finally {
    busy.story = false;
  }
}

function editTitle() {
  titleDraft.value = p.value.title;
  editingTitle.value = true;
}
async function saveTitle() {
  editingTitle.value = false;
  if (!titleDraft.value.trim() || titleDraft.value === p.value.title) return;
  try {
    replace(await api.patch(`/projects/${props.id}`, { title: titleDraft.value }));
  } catch (err) {
    toastError(err);
  }
}
</script>

<template>
  <div v-if="notFound" class="page empty">
    <Icon name="alert" :size="28" />
    <div>这个实验不存在或已经删除。</div>
    <button class="btn" @click="router.push('/')">回到首页</button>
  </div>

  <div v-else-if="!p" class="page stack">
    <div class="skeleton" style="height: 34px; width: 40%" />
    <div class="skeleton" style="height: 360px" />
  </div>

  <div v-else class="page">
    <header class="proj-head stack stack-sm">
      <div class="eyebrow"><span class="seal">变</span>风格变装实验</div>
      <input v-if="editingTitle" v-model="titleDraft" class="input title-input" maxlength="24" autofocus @keydown.enter="saveTitle" @blur="saveTitle" />
      <h1 v-else class="title" title="点击改名" @click="editTitle">{{ p.title }}</h1>
      <div class="row row-wrap small muted">
        <span class="scene-line">{{ p.input.scene }}</span>
        <span class="badge mono">{{ p.input.ratio }}</span>
        <span class="badge mono">{{ p.input.duration }}s</span>
        <span v-if="sourceText" class="tiny faint">{{ sourceText }}</span>
      </div>
    </header>

    <section v-if="!p.story" class="story-wait card card-pad">
      <template v-if="p.storyStatus === 'failed'">
        <Icon name="alert" :size="26" style="color: var(--danger)" />
        <div class="strong">分镜没写出来</div>
        <div class="small muted">{{ p.storyError }}</div>
        <div class="row">
          <button class="btn btn-primary" :disabled="busy.story" @click="regenerateStory(false)"><Icon name="refresh" :size="15" />再试一次</button>
          <button class="btn" :disabled="busy.story" @click="regenerateStory(true)">先用内置模板</button>
          <button class="btn btn-ghost" @click="openSettings">检查大模型设置</button>
        </div>
      </template>
      <template v-else-if="p.storyStatus === 'generating' || busy.story">
        <Icon name="layers" :size="26" class="pulse-ico" />
        <div class="strong">AI 正在写"与画风无关"的分镜</div>
        <div class="small muted">提炼角色的辨识特征、理清事件顺序、挑一个最适合试镜的镜头……</div>
        <div class="ghosts">
          <div v-for="i in 3" :key="i" class="skeleton" style="height: 70px" />
        </div>
      </template>
      <template v-else>
        <div class="strong">还没有分镜</div>
        <button class="btn btn-primary" @click="regenerateStory(false)"><Icon name="layers" :size="15" />生成分镜</button>
      </template>
    </section>

    <section v-else class="lab">
      <aside class="lab-left stack">
        <StoryPanel ref="storyPanel" :project="p" :preview-style="previewStyle" @saved="replace" />
        <button class="btn btn-ghost btn-sm" :disabled="busy.story || p.storyStatus === 'generating'" @click="regenerateStory(false)"><Icon name="refresh" :size="13" />重新写分镜</button>
      </aside>

      <div class="lab-main stack stack-lg">
        <div class="steps">
          <button :class="{ active: tab === 'test' }" @click="tab = 'test'">
            <span class="step-n">一</span>选风格 · 试镜
            <span v-if="p.styleTests.length" class="badge">{{ p.styleTests.length }}</span>
          </button>
          <button :class="{ active: tab === 'wall' }" @click="tab = 'wall'">
            <span class="step-n">二</span>整片 · 对比墙
            <span v-if="films.length" class="badge">{{ films.length }}</span>
          </button>
        </div>

        <template v-if="tab === 'test'">
          <div class="card card-pad stack">
            <div class="row">
              <strong>选 1–4 种风格</strong>
              <span class="tiny faint">已选 {{ selected.length }}/4</span>
              <span class="spacer" />
              <button v-if="selected.length" class="btn btn-ghost btn-sm" @click="selected = []">清空</button>
            </div>
            <StylePicker v-model="selected" :project="p" :styles="styles" @replace="replace" />
            <div class="action-bar">
              <div class="stack stack-sm grow">
                <div class="small">
                  <Icon name="target" :size="13" style="color: var(--accent); vertical-align: -2px" />
                  试镜：用「<strong>{{ keyShot?.title }}</strong>」这一镜，每种风格各拍一条（{{ keyShot?.duration }} 秒 × {{ selected.length || 0 }}）
                </div>
                <div class="tiny muted">试镜 {{ costText(testCost) }}；之后拍整片时这一镜直接沿用，不重复花额度。</div>
              </div>
              <button class="btn" :disabled="!selected.length || busy.film" :title="`整片 ${costText(filmCost)}`" @click="startFilms()"><Icon name="film" :size="14" />直接拍整片</button>
              <button class="btn btn-primary" :disabled="!selected.length || busy.test" @click="startTest">
                <Icon :name="busy.test ? 'refresh' : 'palette'" :class="{ spin: busy.test }" :size="15" />开始试镜
              </button>
            </div>
          </div>
          <StyleTests v-if="p.styleTests.length" :project="p" :styles="styles" :now="now" @retry="retry" @film="startFilms" />
          <div v-else class="empty card">
            <Icon name="palette" :size="26" />
            <div>还没有试镜。挑几种风格，先用关键镜头试一试。</div>
          </div>
        </template>

        <template v-else>
          <FilmWall v-if="films.length" :project="p" :now="now" @retry="retry" @replace="replace" />
          <div v-else class="empty card">
            <Icon name="film" :size="26" />
            <div>还没有整片。先在「选风格 · 试镜」里挑好风格。</div>
            <button class="btn btn-sm" @click="tab = 'test'">去选风格</button>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.proj-head {
  margin-bottom: 22px;
}
.title {
  font-size: 28px;
  font-weight: 800;
  letter-spacing: 0.05em;
  cursor: text;
}
.title-input {
  font-size: 22px;
  height: 42px;
  max-width: 420px;
}
.scene-line {
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--text);
}
.story-wait {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  text-align: center;
  padding: 40px 20px;
}
.pulse-ico {
  color: var(--accent);
  animation: pulse 1.4s infinite;
}
.ghosts {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  width: min(720px, 100%);
}
.lab {
  display: grid;
  grid-template-columns: 360px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}
.lab-left {
  position: sticky;
  top: 0;
  max-height: calc(100vh - var(--header-h) - 40px);
  overflow: auto;
  padding-bottom: 10px;
}
.steps {
  display: flex;
  gap: 8px;
  border-bottom: 1px solid var(--border);
}
.steps button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border: 0;
  background: transparent;
  cursor: pointer;
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 700;
  color: var(--text-3);
  border-bottom: 2.5px solid transparent;
  margin-bottom: -1px;
}
.steps button.active {
  color: var(--text);
  border-bottom-color: var(--accent);
}
.step-n {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1.5px solid currentColor;
  display: grid;
  place-items: center;
  font-size: 12px;
}
.steps button.active .step-n {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}
.action-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--radius);
  background: var(--panel-2);
  flex-wrap: wrap;
}
@media (max-width: 1100px) {
  .lab {
    grid-template-columns: minmax(0, 1fr);
  }
  .lab-left {
    position: static;
    max-height: none;
  }
}
</style>
