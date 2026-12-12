<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import Icon from './Icon.vue';
import { api } from '../api.js';
import { since } from '../format.js';
import { toastError } from '../toast.js';

const props = defineProps({
  app: { type: String, required: true },
  activeId: { type: String, default: '' },
  newLabel: { type: String, default: '新建' },
  listTitle: { type: String, default: '我的作品' },
  emptyHint: { type: String, default: '还没有作品' },
  countLabel: { type: Function, default: (p) => (p.versionCount ? `${p.versionCount} 个版本` : '待开拍') },
});

const router = useRouter();
const list = ref([]);
const loaded = ref(false);
let timer;

async function refresh() {
  try {
    list.value = await api.get(`/projects?app=${props.app}`);
  } catch {
    // 静默：侧栏刷新失败不打扰用户
  } finally {
    loaded.value = true;
  }
}

async function remove(p) {
  if (!window.confirm(`删除「${p.title}」？生成的视频也会一起删除。`)) return;
  try {
    await api.del(`/projects/${p.id}`);
    if (p.id === props.activeId) router.push('/');
    refresh();
  } catch (err) {
    toastError(err);
  }
}

onMounted(() => {
  refresh();
  timer = setInterval(refresh, 8000);
});
onBeforeUnmount(() => clearInterval(timer));
watch(() => props.activeId, refresh);
defineExpose({ refresh });
</script>

<template>
  <nav class="sidebar">
    <RouterLink to="/" class="btn btn-primary btn-block"><Icon name="plus" :size="16" />{{ newLabel }}</RouterLink>
    <div class="side-title">{{ listTitle }}</div>
    <div v-if="loaded && !list.length" class="tiny faint" style="padding: 4px 8px">{{ emptyHint }}</div>
    <div v-for="p in list" :key="p.id" class="proj-row">
      <RouterLink :to="`/p/${p.id}`" class="proj-item" :class="{ active: p.id === activeId }">
        <span class="proj-cover" :style="p.cover ? { backgroundImage: `url(${p.cover})` } : {}">
          <Icon v-if="!p.cover" :name="app === 'director' ? 'clapper' : 'palette'" :size="16" />
        </span>
        <span class="proj-meta">
          <span class="proj-name ellipsis" style="display: block">{{ p.title }}</span>
          <span class="proj-sub">
            <span v-if="p.stats.shotsActive" class="gen-dot"><span class="dot pulse" />生成中 · </span>{{ countLabel(p) }} · {{ since(p.updatedAt) }}
          </span>
        </span>
      </RouterLink>
      <button class="proj-del btn btn-ghost btn-sm btn-icon" aria-label="删除" title="删除" @click="remove(p)"><Icon name="trash" :size="14" /></button>
    </div>
  </nav>
</template>

<style scoped>
.proj-row {
  position: relative;
}
.proj-del {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  opacity: 0;
  color: var(--text-3);
}
.proj-row:hover .proj-del {
  opacity: 1;
}
.proj-del:hover {
  color: var(--danger);
}
.gen-dot {
  color: var(--accent-text);
}
.gen-dot .dot {
  width: 6px;
  height: 6px;
  margin-right: 3px;
  vertical-align: middle;
}
</style>
