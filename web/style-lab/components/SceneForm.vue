<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import Icon from '@shared/components/Icon.vue';
import { loadPresets, store } from '@shared/state.js';

const props = defineProps({ busy: { type: Boolean, default: false } });
const emit = defineEmits(['submit']);

const form = reactive({ scene: '', ratio: '16:9', duration: 15, extra: '' });
const presets = computed(() => store.presets);
const input = ref(null);

onMounted(async () => {
  await loadPresets();
  input.value?.focus();
});

function submit() {
  if (!form.scene.trim() || props.busy) return;
  emit('submit', { ...form, scene: form.scene.trim(), extra: form.extra.trim() });
}
</script>

<template>
  <form class="scene card" @submit.prevent="submit">
    <div class="scene-top">
      <div class="label row"><span class="seal">景</span>一个场景或小故事</div>
      <textarea
        ref="input"
        v-model="form.scene"
        class="scene-text"
        rows="3"
        maxlength="300"
        placeholder="比如：小狐狸在雪夜里提着灯笼，给迷路的小兔子引路回家"
        @keydown.enter.ctrl.prevent="submit"
        @keydown.enter.meta.prevent="submit"
      />
      <div v-if="presets" class="chips">
        <button v-for="s in presets.sceneExamples" :key="s" type="button" class="chip chip-sm" @click="form.scene = s">{{ s.slice(0, 14) }}…</button>
      </div>
    </div>
    <div class="scene-opts">
      <div class="field">
        <span class="label">画幅</span>
        <div class="seg">
          <button v-for="r in presets?.ratios ?? []" :key="r.id" type="button" :class="{ active: form.ratio === r.id }" @click="form.ratio = r.id">{{ r.name }}</button>
        </div>
      </div>
      <div class="field">
        <span class="label">时长</span>
        <div class="seg">
          <button v-for="d in presets?.durations ?? []" :key="d" type="button" :class="{ active: form.duration === d }" @click="form.duration = d">{{ d }} 秒</button>
        </div>
      </div>
      <div class="field grow">
        <span class="label">补充要求（可选）</span>
        <input v-model="form.extra" class="input" maxlength="200" placeholder="比如：主角是一只戴红围巾的小狐狸" />
      </div>
    </div>
    <div class="scene-foot row">
      <span class="tiny faint">每多一种风格就多生成一份视频，建议先用 15 秒试试。</span>
      <span class="spacer" />
      <button class="btn btn-primary btn-lg" type="submit" :disabled="!form.scene.trim() || busy">
        <Icon :name="busy ? 'refresh' : 'layers'" :class="{ spin: busy }" :size="17" />生成分镜
      </button>
    </div>
  </form>
</template>

<style scoped>
.scene {
  overflow: hidden;
}
.scene-top {
  padding: 18px 20px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-bottom: 1px solid var(--border);
}
.scene-text {
  width: 100%;
  border: 0;
  outline: none;
  background: transparent;
  resize: none;
  font-size: 19px;
  line-height: 1.6;
  font-family: var(--font-display);
  color: var(--text);
}
.scene-text::placeholder {
  color: var(--text-3);
}
.scene-opts {
  display: flex;
  gap: 22px;
  padding: 16px 20px;
  flex-wrap: wrap;
  align-items: flex-end;
}
.scene-foot {
  padding: 14px 20px;
  border-top: 1px solid var(--border);
  background: var(--panel-2);
}
</style>
