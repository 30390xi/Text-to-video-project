import { computed, reactive } from 'vue';
import { api } from './api.js';

/** 全局状态：设置（视频模型、大模型）和预设（情绪、镜头、风格等）。 */
export const store = reactive({
  settings: null,
  presets: null,
  settingsOpen: false,
});

export async function loadSettings() {
  store.settings = await api.get('/settings');
  return store.settings;
}

export async function saveSettings(patch) {
  store.settings = await api.put('/settings', patch);
  return store.settings;
}

let presetsPromise;
export function loadPresets() {
  presetsPromise ??= api.get('/presets').then((p) => {
    store.presets = p;
    return p;
  });
  return presetsPromise;
}

export const activeProvider = computed(() => store.settings?.providers?.find((p) => p.active) ?? null);

/** 按当前模型估算一段视频的消耗。 */
export function estimate(seconds) {
  const p = activeProvider.value;
  if (!p) return { seconds, tokens: null, unit: 'Token' };
  const tokens = p.costPerSecond == null ? null : Math.round(seconds * p.costPerSecond * 10) / 10;
  return { seconds, tokens, unit: p.costUnit ?? 'Token' };
}

export function openSettings() {
  store.settingsOpen = true;
}
