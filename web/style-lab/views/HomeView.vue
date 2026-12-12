<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Icon from '@shared/components/Icon.vue';
import SceneForm from '../components/SceneForm.vue';
import StyleSwatch from '../components/StyleSwatch.vue';
import { api } from '@shared/api.js';
import { loadPresets, store } from '@shared/state.js';
import { toastError } from '@shared/toast.js';

const router = useRouter();
const busy = ref(false);
const styles = computed(() => store.presets?.styles ?? []);
onMounted(() => loadPresets().catch(toastError));

async function create(input) {
  busy.value = true;
  try {
    const project = await api.post('/projects', { app: 'style-lab', ...input });
    api.post(`/projects/${project.id}/storyboard`).catch(toastError);
    router.push(`/p/${project.id}`);
  } catch (err) {
    toastError(err);
  } finally {
    busy.value = false;
  }
}

const steps = [
  { n: '一', title: '写场景', text: 'AI 写一份"与画风无关"的分镜：角色的辨识特征、关键动作、事件顺序是不变量。' },
  { n: '二', title: '风格试镜', text: '同一个关键镜头，剪纸、黏土、水墨……各拍一条，并排比较，先看效果再花额度。' },
  { n: '三', title: '拍整片', text: '选中的风格拍完整片，试镜镜头直接复用；每个镜头都写入同一段风格描述，风格不跑偏。' },
  { n: '四', title: '对比墙', text: '多个版本同步播放、逐镜对齐，一键导出并排对比视频。' },
];
</script>

<template>
  <div class="page page-narrow home">
    <section class="hero">
      <div class="eyebrow"><span class="seal">变</span>STYLE LAB · 风格变装实验室</div>
      <h1>同一个场景，换一种拍法。<br /><span>风格换了，故事还认得出来。</span></h1>
    </section>

    <div v-if="styles.length" class="gallery">
      <div v-for="s in styles" :key="s.id" class="g-item" :title="s.tagline">
        <StyleSwatch :style="s" />
        <span class="g-name">{{ s.name }}</span>
      </div>
    </div>

    <SceneForm :busy="busy" @submit="create" />

    <section class="steps">
      <div v-for="s in steps" :key="s.n" class="step">
        <span class="step-n">{{ s.n }}</span>
        <div class="stack stack-sm">
          <h3>{{ s.title }}</h3>
          <p class="small muted">{{ s.text }}</p>
        </div>
      </div>
    </section>
    <p class="tiny faint row"><Icon name="info" :size="13" />没有配置大模型时，会用内置模板写分镜，流程完全一样。</p>
  </div>
</template>

<style scoped>
.home {
  padding-top: 40px;
  display: flex;
  flex-direction: column;
  gap: 26px;
}
.hero h1 {
  margin-top: 12px;
  font-size: clamp(28px, 4vw, 42px);
  line-height: 1.3;
  font-weight: 800;
  letter-spacing: 0.04em;
}
.hero h1 span {
  color: var(--accent);
}
.gallery {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;
}
.g-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.g-name {
  font-size: 12px;
  color: var(--text-2);
  font-family: var(--font-display);
  text-align: center;
}
.steps {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.step {
  display: flex;
  gap: 12px;
}
.step-n {
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1.5px solid var(--accent);
  color: var(--accent);
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-weight: 700;
}
.step h3 {
  font-size: 15px;
}
@media (max-width: 860px) {
  .gallery {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .steps {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
