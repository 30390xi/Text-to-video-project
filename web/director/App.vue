<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AppHeader from '@shared/components/AppHeader.vue';
import ProjectSidebar from '@shared/components/ProjectSidebar.vue';
import SettingsDrawer from '@shared/components/SettingsDrawer.vue';
import ToastHost from '@shared/components/ToastHost.vue';

const route = useRoute();
const activeId = computed(() => String(route.params.id ?? ''));
const countLabel = (p) => (p.versionCount ? `${p.versionCount} 条 Take` : '待开拍');
</script>

<template>
  <div class="app-shell">
    <AppHeader name="再来一条" subtitle="一分钟新手导演" icon="clapper" :sibling="{ href: '/style-lab/', label: '百变片场' }" />
    <div class="app-body">
      <ProjectSidebar app="director" :active-id="activeId" new-label="新的点子" list-title="我的片子" empty-hint="还没有片子，先写一个点子吧" :count-label="countLabel" />
      <main class="main">
        <RouterView :key="activeId || 'home'" />
      </main>
    </div>
    <SettingsDrawer />
    <ToastHost />
  </div>
</template>
