<script setup>
import { onMounted, ref } from 'vue';
import Icon from '@shared/components/Icon.vue';
import { api } from '@shared/api.js';

const settings = ref(null);
onMounted(async () => {
  try {
    settings.value = await api.get('/settings');
  } catch {
    // 后端没起来时只显示入口
  }
});
const provider = () => settings.value?.providers.find((p) => p.active);
</script>

<template>
  <div class="portal">
    <header class="top">
      <div class="logo">万物试镜</div>
      <div class="tag">昇腾 AI 应用黑客松 · 文生视频</div>
    </header>

    <main class="apps">
      <a class="app app-director" href="/director/">
        <div class="app-icon"><Icon name="clapper" :size="26" /></div>
        <div class="app-kicker">方向 02 · 一分钟新手导演</div>
        <h2>再来一条</h2>
        <p>一个点子，先试拍一版；一句导演意见，再改一版。AI 写分镜、逐镜生成、自动成片，改戏时只重拍受影响的镜头。</p>
        <span class="go">进入片场 <Icon name="arrow-right" :size="16" /></span>
      </a>
      <a class="app app-lab" href="/style-lab/">
        <div class="app-icon"><Icon name="palette" :size="26" /></div>
        <div class="app-kicker">方向 05 · 风格变装实验室</div>
        <h2>百变片场</h2>
        <p>同一个场景，试试不同拍法。剪纸、黏土、水墨……风格换了，角色、关键动作和事件顺序都还认得出来。</p>
        <span class="go">进入实验室 <Icon name="arrow-right" :size="16" /></span>
      </a>
    </main>

    <footer class="foot">
      <span v-if="provider()">当前视频模型：{{ provider().id === 'mock' ? '演示模式' : provider().label }}{{ provider().configured ? '' : '（未配置 Key）' }}</span>
      <span v-if="settings">编排：{{ settings.llm.mode === 'live' ? settings.llm.model : '内置模板' }}</span>
    </footer>
  </div>
</template>

<style>
body.theme-portal {
  --bg: #111214;
  --text: #f1efe9;
  --text-2: #b4b2ac;
  --text-3: #7c7a75;
  background: #111214;
}
</style>

<style scoped>
.portal {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  padding: 40px clamp(20px, 6vw, 80px);
  gap: 36px;
}
.logo {
  font-size: 30px;
  font-weight: 800;
  letter-spacing: 0.2em;
}
.tag {
  color: var(--text-3);
  letter-spacing: 0.12em;
  font-size: 13px;
  margin-top: 4px;
}
.apps {
  flex: 1;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 22px;
}
.app {
  position: relative;
  border-radius: 22px;
  padding: 36px;
  text-decoration: none;
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow: hidden;
  min-height: 380px;
  transition:
    transform 0.25s cubic-bezier(0.2, 0.7, 0.2, 1),
    box-shadow 0.25s;
}
.app:hover {
  transform: translateY(-4px);
}
.app h2 {
  font-size: 40px;
  letter-spacing: 0.08em;
  font-weight: 800;
}
.app p {
  font-size: 15px;
  line-height: 1.75;
  max-width: 440px;
}
.app-kicker {
  font-size: 12.5px;
  letter-spacing: 0.14em;
  font-weight: 650;
}
.app-icon {
  width: 52px;
  height: 52px;
  border-radius: 15px;
  display: grid;
  place-items: center;
}
.go {
  margin-top: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
}
.app-director {
  color: #ecebe7;
  background:
    radial-gradient(500px 300px at 85% 0%, rgba(245, 165, 36, 0.28), transparent 70%),
    linear-gradient(160deg, #1a1c22, #0b0c0f);
  border: 1px solid #2a2d35;
  box-shadow: 0 30px 80px -30px rgba(245, 165, 36, 0.35);
}
.app-director .app-icon {
  background: #f5a524;
  color: #1b1203;
}
.app-director .app-kicker,
.app-director .go {
  color: #ffbe50;
}
.app-director p {
  color: #b9bbc2;
}
.app-lab {
  color: #1d1b18;
  background:
    radial-gradient(420px 280px at 90% 10%, rgba(209, 70, 47, 0.18), transparent 70%),
    radial-gradient(380px 260px at 10% 100%, rgba(43, 76, 126, 0.16), transparent 70%),
    #f4efe4;
  border: 1px solid #e3dccb;
  box-shadow: 0 30px 80px -30px rgba(209, 70, 47, 0.35);
}
.app-lab .app-icon {
  background: #d1462f;
  color: #fff;
}
.app-lab .app-kicker,
.app-lab .go {
  color: #b23a26;
}
.app-lab p {
  color: #5b554b;
}
.app-lab h2 {
  font-family: 'Songti SC', 'STSong', 'Noto Serif SC', 'Source Han Serif SC', serif;
}
.foot {
  display: flex;
  gap: 24px;
  color: var(--text-3);
  font-size: 12.5px;
}
@media (max-width: 860px) {
  .apps {
    grid-template-columns: 1fr;
  }
}
</style>
