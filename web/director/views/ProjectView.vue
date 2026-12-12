<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import Icon from '@shared/components/Icon.vue';
import StoryboardEditor from '../components/StoryboardEditor.vue';
import ScreeningRoom from '../components/ScreeningRoom.vue';
import NotesPanel from '../components/NotesPanel.vue';
import ValuePanel from '../components/ValuePanel.vue';
import { api } from '@shared/api.js';
import { useNow, useProject } from '@shared/useProject.js';
import { activeProvider, estimate, loadPresets, openSettings, store } from '@shared/state.js';
import { costText } from '@shared/format.js';
import { toastError, toastSuccess } from '@shared/toast.js';

const props = defineProps({ id: { type: String, required: true } });
const router = useRouter();
const { project, notFound, replace } = useProject(computed(() => props.id));
const now = useNow();
const editor = ref(null);
const selectedVersionId = ref('');
const sideTab = ref('notes');
const busy = reactive({ story: false, take: false });
const editingTitle = ref(false);
const titleDraft = ref('');

onMounted(() => loadPresets().catch(() => {}));

watch(
  () => project.value?.versions.length,
  (n, old) => {
    if (n && n !== old) selectedVersionId.value = project.value.versions.at(-1).id;
  },
);

const p = computed(() => project.value);
const hasTakes = computed(() => (p.value?.versions.length ?? 0) > 0);
const mood = computed(() => store.presets?.moods.find((m) => m.id === p.value?.input.mood));
const camera = computed(() => store.presets?.cameraStyles.find((c) => c.id === p.value?.input.camera));
const storyTotal = computed(() => p.value?.story?.shots.reduce((n, s) => n + s.duration, 0) ?? 0);
const takeCost = computed(() => estimate(storyTotal.value));
const sourceText = computed(() => {
  const src = p.value?.storySource;
  if (!src) return '';
  return src.mode === 'llm' ? `分镜由 ${src.model} 编排` : '分镜由内置模板生成（未配置大模型）';
});
const providerReady = computed(() => activeProvider.value?.configured);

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

async function startTake() {
  if (!providerReady.value) {
    toastError('当前视频模型还没配置 Key，请先在设置里填写，或切换到演示模式');
    openSettings();
    return;
  }
  busy.take = true;
  try {
    if (editor.value?.dirty) await editor.value.save();
    const project = await api.post(`/projects/${props.id}/takes`);
    replace(project);
    toastSuccess(`${project.versions.at(-1).label} 开拍！`);
    sideTab.value = 'notes';
  } catch (err) {
    if (err?.message !== 'invalid') toastError(err);
  } finally {
    busy.take = false;
  }
}

async function retry(shotId) {
  try {
    replace(await api.post(`/projects/${props.id}/shots/${shotId}/retry`));
  } catch (err) {
    toastError(err);
  }
}

async function reroll({ versionId, slotId }) {
  try {
    const project = await api.post(`/projects/${props.id}/versions/${versionId}/reroll`, { slotId });
    replace(project);
    toastSuccess(`${project.versions.at(-1).label}：只重拍这一镜，其余沿用`);
  } catch (err) {
    toastError(err);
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
    <div>这个项目不存在或已经删除。</div>
    <button class="btn" @click="router.push('/')">回到首页</button>
  </div>

  <div v-else-if="!p" class="page stack">
    <div class="skeleton" style="height: 34px; width: 40%" />
    <div class="skeleton" style="height: 360px" />
  </div>

  <div v-else class="page">
    <header class="proj-head">
      <div class="stack stack-sm grow" style="min-width: 0">
        <div class="eyebrow"><Icon name="clapper" :size="13" />{{ hasTakes ? '放映室' : '分镜台' }}</div>
        <div class="row" style="min-width: 0">
          <input v-if="editingTitle" v-model="titleDraft" class="input title-input" maxlength="24" autofocus @keydown.enter="saveTitle" @blur="saveTitle" />
          <h1 v-else class="title ellipsis" title="点击改名" @click="editTitle">{{ p.title }}</h1>
        </div>
        <div class="meta row row-wrap small muted">
          <span class="ellipsis idea" :title="p.input.idea">{{ p.input.idea }}</span>
          <span v-if="mood" class="badge">{{ mood.emoji }} {{ mood.name }}</span>
          <span v-if="camera" class="badge">{{ camera.name }}</span>
          <span class="badge mono">{{ p.input.ratio }}</span>
          <span class="badge mono">{{ p.input.duration }}s</span>
        </div>
      </div>
    </header>

    <!-- 分镜还没出来 -->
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
        <div class="writing">
          <Icon name="sparkles" :size="22" class="spin-slow" />
          <div class="strong">AI 导演正在写分镜</div>
          <div class="small muted">拆镜头、定景别和运镜、写清每个人物的外观……一般需要 10–40 秒</div>
        </div>
        <div class="ghost-shots">
          <div v-for="i in 3" :key="i" class="card ghost">
            <div class="skeleton" style="height: 14px; width: 30%" />
            <div class="skeleton" style="height: 12px; width: 90%" />
            <div class="skeleton" style="height: 12px; width: 70%" />
          </div>
        </div>
      </template>
      <template v-else>
        <div class="strong">还没有分镜</div>
        <button class="btn btn-primary" @click="regenerateStory(false)"><Icon name="sparkles" :size="15" />让 AI 写分镜</button>
      </template>
    </section>

    <!-- 有分镜、还没开拍 -->
    <section v-else-if="!hasTakes" class="workspace">
      <div class="stack" style="min-width: 0">
        <div class="row">
          <h2 class="h2">分镜</h2>
          <span class="tiny faint">{{ sourceText }}</span>
          <span class="spacer" />
          <button class="btn btn-ghost btn-sm" :disabled="busy.story || p.storyStatus === 'generating'" @click="regenerateStory(false)"><Icon name="refresh" :size="14" />重新写分镜</button>
        </div>
        <div v-if="p.storyStatus === 'generating'" class="notice tone-info small"><Icon name="sparkles" :size="15" class="icon spin-slow" />AI 正在重写分镜……</div>
        <StoryboardEditor ref="editor" :project="p" @saved="replace" />
      </div>
      <aside class="shoot card">
        <div class="shoot-head">
          <div class="eyebrow">READY</div>
          <h3>准备开拍 Take 1</h3>
        </div>
        <dl class="facts">
          <div><dt>镜头</dt><dd>{{ p.story.shots.length }} 个</dd></div>
          <div><dt>总时长</dt><dd class="mono">{{ storyTotal }} 秒</dd></div>
          <div><dt>画幅</dt><dd class="mono">{{ p.input.ratio }}</dd></div>
          <div><dt>视频模型</dt><dd>{{ activeProvider?.id === 'mock' ? '演示模式' : activeProvider?.label }}</dd></div>
          <div><dt>预计消耗</dt><dd>{{ costText(takeCost) }}</dd></div>
          <div><dt>预计等待</dt><dd>1–3 分钟（镜头同时生成）</dd></div>
        </dl>
        <div v-if="!providerReady" class="notice tone-warn small">
          <Icon name="key" :size="15" class="icon" />
          <div>当前视频模型还没配置 Key。<a href="#" @click.prevent="openSettings">去设置</a></div>
        </div>
        <button class="btn btn-primary btn-lg btn-block" :disabled="busy.take" @click="startTake">
          <Icon :name="busy.take ? 'refresh' : 'clapper'" :class="{ spin: busy.take }" :size="18" />开拍
        </button>
        <ul class="hints tiny muted">
          <li>左边任何文字都可以直接改，开拍前会自动保存。</li>
          <li>每个镜头都会带上人物外观和整体风格，保证前后一致。</li>
          <li>点「提示词」可以看到真正发给视频模型的内容。</li>
        </ul>
      </aside>
    </section>

    <!-- 已开拍：放映室 + 导演意见 -->
    <section v-else class="studio">
      <ScreeningRoom v-model:selected-id="selectedVersionId" :project="p" :now="now" @retry="retry" @reroll="reroll" />
      <aside class="side">
        <div class="seg side-tabs">
          <button :class="{ active: sideTab === 'notes' }" @click="sideTab = 'notes'"><Icon name="message" :size="14" />导演意见</button>
          <button :class="{ active: sideTab === 'story' }" @click="sideTab = 'story'"><Icon name="layers" :size="14" />分镜</button>
          <button :class="{ active: sideTab === 'value' }" @click="sideTab = 'value'"><Icon name="scale" :size="14" />省了什么</button>
        </div>
        <NotesPanel v-if="sideTab === 'notes'" :project="p" :base-version-id="selectedVersionId" @replace="replace" />
        <div v-else-if="sideTab === 'story'" class="stack">
          <div class="notice tone-info small"><Icon name="info" :size="15" class="icon" />锁定满意的镜头，AI 改戏时不会动它；也可以直接改分镜，再按当前分镜重拍——没改的镜头会自动沿用。</div>
          <StoryboardEditor ref="editor" :project="p" lockable compact @saved="replace" />
          <button class="btn btn-primary btn-block" :disabled="busy.take" @click="startTake"><Icon name="clapper" :size="15" />按当前分镜拍下一条</button>
        </div>
        <ValuePanel v-else :project="p" />
      </aside>
    </section>
  </div>
</template>

<style scoped>
.proj-head {
  display: flex;
  align-items: flex-end;
  gap: 16px;
  margin-bottom: 22px;
}
.title {
  font-size: 26px;
  font-weight: 760;
  letter-spacing: 0.02em;
  cursor: text;
}
.title-input {
  font-size: 22px;
  height: 42px;
  max-width: 420px;
}
.meta .idea {
  max-width: 520px;
}
.h2 {
  font-size: 17px;
}
.story-wait {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  text-align: center;
  padding: 40px 20px;
}
.writing {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
.writing .icon {
  color: var(--accent);
}
.spin-slow {
  animation: spin 3s linear infinite;
}
.ghost-shots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
  max-width: 820px;
  margin-top: 10px;
}
.ghost {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 330px;
  gap: 22px;
  align-items: start;
}
.shoot {
  position: sticky;
  top: 0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  border-color: var(--accent-border);
  background:
    linear-gradient(180deg, rgba(245, 165, 36, 0.07), transparent 40%),
    var(--panel);
}
.shoot-head h3 {
  font-size: 19px;
  margin-top: 4px;
}
.facts {
  margin: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 14px;
}
.facts dt {
  font-size: 11.5px;
  color: var(--text-3);
}
.facts dd {
  margin: 0;
  font-weight: 600;
  font-size: 13px;
}
.hints {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.studio {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(330px, 1fr);
  gap: 24px;
  align-items: start;
}
.side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  position: sticky;
  top: 0;
  max-height: calc(100vh - var(--header-h) - 40px);
  overflow: auto;
  padding-bottom: 8px;
}
.side-tabs {
  align-self: stretch;
}
.side-tabs button {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
@media (max-width: 1180px) {
  .studio,
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .side,
  .shoot {
    position: static;
    max-height: none;
  }
}
</style>
