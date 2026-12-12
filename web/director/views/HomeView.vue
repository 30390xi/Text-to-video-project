<script setup>
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import Icon from '@shared/components/Icon.vue';
import IdeaForm from '../components/IdeaForm.vue';
import { api } from '@shared/api.js';
import { toastError } from '@shared/toast.js';

const router = useRouter();
const busy = ref(false);

async function create(input) {
  busy.value = true;
  try {
    const project = await api.post('/projects', { app: 'director', ...input });
    // 先进入项目页，分镜在后台生成（页面会实时显示进度）
    api.post(`/projects/${project.id}/storyboard`).catch(toastError);
    router.push(`/p/${project.id}`);
  } catch (err) {
    toastError(err);
  } finally {
    busy.value = false;
  }
}

const steps = [
  { icon: 'sparkles', title: '写下点子', text: '选好情绪和镜头偏好，AI 导演拆成 2–5 个镜头：景别、运镜、动作、人物外观都写清楚，你可以逐镜修改。' },
  { icon: 'clapper', title: '开拍 Take 1', text: '每个镜头自动写好提示词、同时生成，失败会提示并可重试，完成后自动拼成带字幕的成片。' },
  { icon: 'message', title: '一句意见，再来一条', text: '"只把结尾改得更悬疑"——AI 只重拍受影响的镜头，已经满意的原样保留，两版并排对比。' },
];
</script>

<template>
  <div class="page page-narrow home">
    <section class="hero">
      <div class="eyebrow"><Icon name="clapper" :size="14" />TAKE ONE · 一分钟新手导演</div>
      <h1>一个点子，先试拍一版。<br /><span>一句导演意见，再改一版。</span></h1>
      <p class="muted">你只管说想拍什么、哪里不满意。分镜、提示词、逐镜生成、拼接成片、只重拍需要改的镜头——都交给 AI 片场。</p>
    </section>

    <IdeaForm :busy="busy" @submit="create" />

    <section class="steps">
      <div v-for="(s, i) in steps" :key="s.title" class="step card card-pad">
        <div class="row">
          <span class="step-no mono">0{{ i + 1 }}</span>
          <Icon :name="s.icon" :size="18" style="color: var(--accent-text)" />
          <h3>{{ s.title }}</h3>
        </div>
        <p class="small muted">{{ s.text }}</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home {
  padding-top: 44px;
  display: flex;
  flex-direction: column;
  gap: 28px;
}
.hero {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.hero h1 {
  font-size: clamp(28px, 4vw, 42px);
  letter-spacing: 0.02em;
  line-height: 1.25;
  font-weight: 760;
}
.hero h1 span {
  color: var(--accent-text);
}
.hero p {
  max-width: 640px;
  font-size: 15px;
}
.steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}
.step {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.step h3 {
  font-size: 15px;
}
.step-no {
  font-size: 12px;
  color: var(--text-3);
}
@media (max-width: 860px) {
  .steps {
    grid-template-columns: 1fr;
  }
}
</style>
