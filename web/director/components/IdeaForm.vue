<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import Icon from '@shared/components/Icon.vue';
import { loadPresets, store } from '@shared/state.js';

const props = defineProps({
  initial: { type: Object, default: null },
  submitLabel: { type: String, default: '让 AI 写分镜' },
  busy: { type: Boolean, default: false },
});
const emit = defineEmits(['submit']);

const form = reactive({
  idea: props.initial?.idea ?? '',
  mood: props.initial?.mood ?? 'warm',
  camera: props.initial?.camera ?? 'auto',
  ratio: props.initial?.ratio ?? '16:9',
  duration: props.initial?.duration ?? 20,
  extra: props.initial?.extra ?? '',
});
const showExtra = ref(Boolean(form.extra));
const presets = computed(() => store.presets);
const ideaInput = ref(null);

onMounted(async () => {
  await loadPresets();
  if (!props.initial) ideaInput.value?.focus();
});

function dice() {
  const list = presets.value?.ideaExamples ?? [];
  const pool = list.filter((x) => x !== form.idea);
  form.idea = pool[Math.floor(Math.random() * pool.length)] ?? form.idea;
  const moods = presets.value?.moods ?? [];
  if (moods.length) form.mood = moods[Math.floor(Math.random() * moods.length)].id;
}

function submit() {
  if (!form.idea.trim() || props.busy) return;
  emit('submit', { ...form, idea: form.idea.trim(), extra: form.extra.trim() });
}
</script>

<template>
  <form class="idea card" @submit.prevent="submit">
    <div class="idea-top">
      <textarea
        ref="ideaInput"
        v-model="form.idea"
        class="idea-text"
        maxlength="300"
        rows="3"
        placeholder="一句话说说你想拍什么。比如：雨夜，外卖小哥在便利店门口捡到一只湿透的小猫"
        @keydown.enter.ctrl.prevent="submit"
        @keydown.enter.meta.prevent="submit"
      />
      <div class="idea-tools row">
        <button type="button" class="btn btn-ghost btn-sm" title="随机一个点子" @click="dice"><Icon name="dice" :size="15" />来点灵感</button>
        <span class="spacer" />
        <span class="tiny faint mono">{{ form.idea.length }}/300</span>
      </div>
    </div>

    <div v-if="presets" class="idea-opts">
      <div class="opt">
        <div class="label">情绪</div>
        <div class="chips">
          <button v-for="m in presets.moods" :key="m.id" type="button" class="chip" :class="{ active: form.mood === m.id }" :title="m.guide" @click="form.mood = m.id">
            <span>{{ m.emoji }}</span>{{ m.name }}
          </button>
        </div>
      </div>
      <div class="opt">
        <div class="label">镜头</div>
        <div class="chips">
          <button v-for="c in presets.cameraStyles" :key="c.id" type="button" class="chip" :class="{ active: form.camera === c.id }" :title="c.guide" @click="form.camera = c.id">
            {{ c.name }}
          </button>
        </div>
      </div>
      <div class="opt-row">
        <div class="opt">
          <div class="label">画幅</div>
          <div class="seg">
            <button v-for="r in presets.ratios" :key="r.id" type="button" :class="{ active: form.ratio === r.id }" @click="form.ratio = r.id">{{ r.name }}</button>
          </div>
        </div>
        <div class="opt">
          <div class="label">时长</div>
          <div class="seg">
            <button v-for="d in presets.durations" :key="d" type="button" :class="{ active: form.duration === d }" @click="form.duration = d">{{ d }} 秒</button>
          </div>
        </div>
      </div>
      <div class="opt">
        <button v-if="!showExtra" type="button" class="btn btn-ghost btn-sm extra-toggle" @click="showExtra = true"><Icon name="plus" :size="14" />补充要求（可选）</button>
        <template v-else>
          <div class="label">补充要求</div>
          <input v-model="form.extra" class="input" maxlength="200" placeholder="比如：结尾要有反转；不要出现人脸特写；整体偏冷色调" />
        </template>
      </div>
    </div>
    <div v-else class="idea-opts">
      <div class="skeleton" style="height: 32px" />
      <div class="skeleton" style="height: 32px; width: 70%" />
    </div>

    <div class="idea-foot row">
      <span class="tiny faint">AI 会拆成 2–5 个镜头，你可以逐镜修改后再开拍。<span class="kbd">Ctrl</span> + <span class="kbd">Enter</span> 提交</span>
      <span class="spacer" />
      <button class="btn btn-primary btn-lg" type="submit" :disabled="!form.idea.trim() || busy">
        <Icon :name="busy ? 'refresh' : 'sparkles'" :class="{ spin: busy }" :size="17" />{{ submitLabel }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.idea {
  overflow: hidden;
}
.idea-top {
  padding: 18px 20px 8px;
  border-bottom: 1px solid var(--border);
  background: linear-gradient(180deg, rgba(245, 165, 36, 0.05), transparent);
}
.idea-text {
  width: 100%;
  border: 0;
  outline: none;
  background: transparent;
  resize: none;
  font-size: 18px;
  line-height: 1.6;
  color: var(--text);
  min-height: 84px;
}
.idea-text::placeholder {
  color: var(--text-3);
}
.idea-tools {
  padding-top: 4px;
}
.idea-opts {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 18px 20px;
}
.opt {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.opt-row {
  display: flex;
  gap: 28px;
  flex-wrap: wrap;
}
.extra-toggle {
  align-self: flex-start;
  margin-left: -8px;
}
.idea-foot {
  padding: 14px 20px;
  border-top: 1px solid var(--border);
  background: var(--panel-2);
  gap: 16px;
}
.kbd {
  display: inline-block;
  padding: 0 5px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  font-size: 11px;
  font-family: var(--font-mono);
}
</style>
