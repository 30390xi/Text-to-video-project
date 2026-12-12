<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AppHeader from '@shared/components/AppHeader.vue';
import ProjectSidebar from '@shared/components/ProjectSidebar.vue';
import SettingsDrawer from '@shared/components/SettingsDrawer.vue';
import ToastHost from '@shared/components/ToastHost.vue';

const route = useRoute();
const activeId = computed(() => String(route.params.id ?? ''));
const countLabel = (p) => (p.versionCount ? `${p.versionCount} 个风格版本` : p.storyStatus === 'ready' ? '待试镜' : '分镜中');
</script>

<template>
  <div class="app-shell">
    <AppHeader name="百变片场" subtitle="风格变装实验室" icon="palette" :sibling="{ href: '/director/', label: '再来一条' }" />
    <div class="app-body">
      <ProjectSidebar app="style-lab" :active-id="activeId" new-label="新的场景" list-title="我的实验" empty-hint="还没有实验，先写一个场景吧" :count-label="countLabel" />
      <main class="main">
        <RouterView :key="activeId || 'home'" />
      </main>
    </div>
    <SettingsDrawer />
    <ToastHost />
  </div>
</template>
