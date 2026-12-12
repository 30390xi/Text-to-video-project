<script setup>
import Icon from './Icon.vue';
import { dismissToast, toasts } from '../toast.js';

const ICON = { error: 'alert', success: 'check', info: 'info' };
</script>

<template>
  <div class="toasts" role="status" aria-live="polite">
    <TransitionGroup name="toast">
      <div v-for="t in toasts" :key="t.id" class="toast" :class="`toast-${t.type}`">
        <Icon :name="ICON[t.type] ?? 'info'" :size="17" class="icon" :style="{ color: t.type === 'error' ? 'var(--danger)' : t.type === 'success' ? 'var(--ok)' : 'var(--info)' }" />
        <div class="grow">{{ t.message }}</div>
        <button v-if="t.action" class="btn btn-sm btn-soft" @click="t.action.run(); dismissToast(t.id)">{{ t.action.label }}</button>
        <button class="btn btn-ghost btn-sm btn-icon" aria-label="关闭" @click="dismissToast(t.id)"><Icon name="x" :size="14" /></button>
      </div>
    </TransitionGroup>
  </div>
</template>
