<script setup>
import { computed, onMounted } from 'vue';
import Icon from './Icon.vue';
import { activeProvider, loadSettings, openSettings, store } from '../state.js';
import { toastError } from '../toast.js';

defineProps({
  name: { type: String, required: true },
  subtitle: { type: String, default: '' },
  icon: { type: String, default: 'clapper' },
  homeTo: { type: String, default: '/' },
  sibling: { type: Object, default: null }, // { href, label }
});

onMounted(() => loadSettings().catch(toastError));

const provider = computed(() => activeProvider.value);
const llm = computed(() => store.settings?.llm);
</script>

<template>
  <header class="app-header">
    <RouterLink :to="homeTo" class="brand">
      <span class="brand-mark"><Icon :name="icon" :size="20" /></span>
      <span class="brand-text">
        <span class="brand-name">{{ name }}</span>
        <span v-if="subtitle" class="brand-sub">{{ subtitle }}</span>
      </span>
    </RouterLink>
    <slot />
    <span class="spacer" />
    <button v-if="provider" class="status-pill" :class="{ warn: !provider.configured, demo: provider.id === 'mock' }" title="切换视频模型" @click="openSettings">
      <span class="dot" />
      <span class="ellipsis">{{ provider.id === 'mock' ? '演示模式' : provider.label }}</span>
      <span v-if="!provider.configured" class="tiny">· 未配置 Key</span>
    </button>
    <button v-if="llm" class="status-pill subtle" title="编排大模型" @click="openSettings">
      <Icon name="sparkles" :size="14" />
      <span class="ellipsis">{{ llm.mode === 'live' ? llm.model : '内置模板编排' }}</span>
    </button>
    <a v-if="sibling" :href="sibling.href" class="btn btn-ghost btn-sm" :title="`打开 ${sibling.label}`"><Icon name="external" :size="14" />{{ sibling.label }}</a>
    <button class="btn btn-ghost btn-icon" aria-label="设置" title="设置" @click="openSettings"><Icon name="sliders" /></button>
  </header>
</template>

<style scoped>
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  color: var(--text);
  flex: none;
}
.brand-mark {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: var(--brand-mark-bg, var(--accent));
  color: var(--brand-mark-ink, var(--accent-ink));
  box-shadow: var(--accent-glow, none);
}
.brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}
.brand-name {
  font-family: var(--font-display);
  font-weight: 750;
  font-size: 16.5px;
  letter-spacing: 0.04em;
}
.brand-sub {
  font-size: 11.5px;
  color: var(--text-3);
  letter-spacing: 0.06em;
}
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: 260px;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--panel);
  color: var(--text-2);
  font-size: 12.5px;
  cursor: pointer;
}
.status-pill .dot {
  color: var(--ok);
}
.status-pill.warn .dot {
  color: var(--warn);
}
.status-pill.demo .dot {
  color: var(--info);
}
.status-pill.subtle {
  border-color: transparent;
  background: var(--panel-2);
}
@media (max-width: 760px) {
  .status-pill.subtle,
  .brand-sub {
    display: none;
  }
}
</style>
