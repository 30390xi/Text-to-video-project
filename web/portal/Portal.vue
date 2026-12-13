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
      <div class="brand-row">
        <span class="brand-dot" aria-hidden="true"></span>
        <h1 class="logo">万物试镜</h1>
      </div>
      <div class="tag">昇腾 AI 应用黑客松 · 文生视频创作工坊</div>
    </header>

    <main class="apps">
      <a class="app app-director" href="/director/">
        <div class="app-top">
          <div class="app-icon"><Icon name="clapper" :size="24" /></div>
          <span class="app-badge">方向 02 · 一分钟新手导演</span>
        </div>
        <h2>再来一条</h2>
        <p>一个点子，先试拍一版；一句导演意见，再改一版。AI 写分镜、逐镜生成、自动成片，改戏时只重拍受影响的镜头。</p>
        <span class="go">进入片场 <Icon name="arrow-right" :size="16" /></span>
      </a>
      <a class="app app-lab" href="/style-lab/">
        <div class="app-top">
          <div class="app-icon"><Icon name="palette" :size="24" /></div>
          <span class="app-badge">方向 05 · 风格变装实验室</span>
        </div>
        <h2>百变片场</h2>
        <p>同一个场景，试试不同拍法。剪纸、黏土、水墨……风格换了，角色、关键动作和事件顺序都还认得出来。</p>
        <span class="go">进入实验室 <Icon name="arrow-right" :size="16" /></span>
      </a>
    </main>

    <footer class="foot">
      <span v-if="provider()" class="foot-pill">
        <span class="foot-dot" :class="{ ok: provider().configured }"></span>
        当前视频模型：{{ provider().id === 'mock' ? '演示模式' : provider().label }}{{ provider().configured ? '' : '（未配置 Key）' }}
      </span>
      <span v-if="settings" class="foot-pill">
        编排：{{ settings.llm.mode === 'live' ? settings.llm.model : '内置模板' }}
      </span>
    </footer>
  </div>
</template>

<style>
body.theme-portal {
  --bg: #f8f9fb;
  --panel: #ffffff;
  --border: #e4e7ec;
  --text: #101828;
  --text-2: #475467;
  --text-3: #667085;
  color-scheme: light;
  background:
    radial-gradient(900px 520px at 12% -8%, rgba(217, 119, 6, 0.08), transparent 62%),
    radial-gradient(900px 520px at 92% 108%, rgba(200, 64, 42, 0.07), transparent 62%),
    var(--bg);
}
</style>

<style scoped>
.portal {
  min-height: 100vh;
  max-width: 1240px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  padding: 48px clamp(20px, 6vw, 64px) 36px;
  gap: 36px;
}
.top {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.brand-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.brand-dot {
  width: 12px;
  height: 12px;
  border-radius: 4px;
  background: linear-gradient(135deg, #d97706, #c8402a);
  box-shadow: 0 2px 8px rgba(217, 119, 6, 0.35);
}
.logo {
  font-size: 30px;
  font-weight: 800;
  letter-spacing: 0.16em;
  color: var(--text);
}
.tag {
  color: var(--text-2);
  letter-spacing: 0.08em;
  font-size: 13.5px;
}
.apps {
  flex: 1;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 24px;
  align-content: center;
}
.app {
  position: relative;
  border-radius: 22px;
  padding: 36px;
  text-decoration: none;
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow: hidden;
  min-height: 360px;
  cursor: pointer;
  transition:
    transform 0.22s cubic-bezier(0.2, 0.7, 0.2, 1),
    box-shadow 0.22s cubic-bezier(0.2, 0.7, 0.2, 1),
    border-color 0.22s;
}
.app:hover {
  transform: translateY(-4px);
}
.app-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.app h2 {
  font-size: 36px;
  letter-spacing: 0.06em;
  font-weight: 800;
  margin-top: 4px;
}
.app p {
  font-size: 15px;
  line-height: 1.75;
  max-width: 440px;
}
.app-badge {
  display: inline-flex;
  align-items: center;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  letter-spacing: 0.08em;
  font-weight: 650;
}
.app-icon {
  width: 50px;
  height: 50px;
  border-radius: 14px;
  display: grid;
  place-items: center;
}
.go {
  margin-top: auto;
  padding-top: 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  font-size: 15px;
  transition: gap 0.18s ease;
}
.app:hover .go {
  gap: 12px;
}
.app-director {
  color: #101828;
  background:
    radial-gradient(460px 280px at 92% 4%, rgba(217, 119, 6, 0.11), transparent 68%),
    radial-gradient(360px 240px at 8% 100%, rgba(15, 118, 110, 0.06), transparent 68%),
    #ffffff;
  border: 1px solid #e4e7ec;
  box-shadow:
    0 1px 3px rgba(16, 24, 40, 0.05),
    0 18px 40px -24px rgba(180, 83, 9, 0.25);
}
.app-director:hover {
  border-color: rgba(217, 119, 6, 0.45);
  box-shadow:
    0 4px 12px rgba(16, 24, 40, 0.06),
    0 24px 48px -22px rgba(180, 83, 9, 0.32);
}
.app-director .app-icon {
  background: #d97706;
  color: #ffffff;
  box-shadow: 0 6px 16px -6px rgba(217, 119, 6, 0.55);
}
.app-director .app-badge {
  background: rgba(217, 119, 6, 0.1);
  color: #b45309;
}
.app-director .go {
  color: #b45309;
}
.app-director p {
  color: #475467;
}
.app-lab {
  color: #1f1c17;
  background:
    radial-gradient(440px 280px at 92% 6%, rgba(200, 64, 42, 0.1), transparent 68%),
    radial-gradient(380px 260px at 8% 100%, rgba(43, 76, 126, 0.08), transparent 68%),
    #fffdf9;
  border: 1px solid #e8e1d5;
  box-shadow:
    0 1px 3px rgba(60, 45, 20, 0.05),
    0 18px 40px -24px rgba(200, 64, 42, 0.22);
}
.app-lab:hover {
  border-color: rgba(200, 64, 42, 0.42);
  box-shadow:
    0 4px 12px rgba(60, 45, 20, 0.06),
    0 24px 48px -22px rgba(200, 64, 42, 0.28);
}
.app-lab .app-icon {
  background: #c8402a;
  color: #ffffff;
  box-shadow: 0 6px 16px -6px rgba(200, 64, 42, 0.55);
}
.app-lab .app-badge {
  background: rgba(200, 64, 42, 0.09);
  color: #b23522;
}
.app-lab .go {
  color: #b23522;
}
.app-lab p {
  color: #575045;
}
.app-lab h2 {
  font-family: 'Songti SC', 'STSong', 'Noto Serif SC', 'Source Han Serif SC', serif;
}
.foot {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  color: var(--text-3);
  font-size: 12.5px;
}
.foot-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 12px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid var(--border);
  color: var(--text-2);
}
.foot-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d97706;
}
.foot-dot.ok {
  background: #0f766e;
}
@media (max-width: 860px) {
  .apps {
    grid-template-columns: 1fr;
  }
  .app {
    min-height: 300px;
    padding: 28px;
  }
}
</style>
