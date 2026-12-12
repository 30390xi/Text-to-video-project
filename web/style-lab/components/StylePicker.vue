<script setup>
import { computed, reactive, ref } from 'vue';
import Icon from '@shared/components/Icon.vue';
import StyleSwatch from './StyleSwatch.vue';
import { api } from '@shared/api.js';
import { toastError } from '@shared/toast.js';

/** 风格选择：最多 4 种（预设 + 项目里的自定义风格）。 */
const props = defineProps({
  project: { type: Object, required: true },
  styles: { type: Array, default: () => [] },
  modelValue: { type: Array, default: () => [] },
  max: { type: Number, default: 4 },
});
const emit = defineEmits(['update:modelValue', 'replace']);

const adding = ref(false);
const saving = ref(false);
const custom = reactive({ name: '', description: '' });
const all = computed(() => [...props.styles, ...(props.project.customStyles ?? [])]);

function toggle(id) {
  const list = [...props.modelValue];
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1);
  else if (list.length >= props.max) return toastError(`一次最多选 ${props.max} 种风格`);
  else list.push(id);
  emit('update:modelValue', list);
}

async function addCustom() {
  if (!custom.description.trim()) return;
  saving.value = true;
  try {
    const project = await api.post(`/projects/${props.project.id}/custom-styles`, { ...custom });
    emit('replace', project);
    const added = project.customStyles.at(-1);
    if (added && !props.modelValue.includes(added.id) && props.modelValue.length < props.max) emit('update:modelValue', [...props.modelValue, added.id]);
    custom.name = '';
    custom.description = '';
    adding.value = false;
  } catch (err) {
    toastError(err);
  } finally {
    saving.value = false;
  }
}

async function removeCustom(style) {
  try {
    const project = await api.del(`/projects/${props.project.id}/custom-styles/${style.id}`);
    if (project) emit('replace', project);
    emit(
      'update:modelValue',
      props.modelValue.filter((id) => id !== style.id),
    );
  } catch (err) {
    toastError(err);
  }
}
</script>

<template>
  <div class="picker">
    <button
      v-for="s in all"
      :key="s.id"
      type="button"
      class="sty"
      :class="{ on: modelValue.includes(s.id) }"
      :title="s.prompt"
      @click="toggle(s.id)"
    >
      <StyleSwatch :style="s" />
      <span v-if="modelValue.includes(s.id)" class="order">{{ modelValue.indexOf(s.id) + 1 }}</span>
      <span class="sty-name">{{ s.name }}</span>
      <span class="sty-tag tiny">{{ s.tagline }}</span>
      <span v-if="s.custom" class="del" title="删除这个自定义风格" @click.stop="removeCustom(s)"><Icon name="x" :size="11" /></span>
    </button>

    <div v-if="adding" class="sty custom-form" @click.stop>
      <input v-model="custom.name" class="input input-sm" maxlength="8" placeholder="风格名，如：敦煌壁画" />
      <textarea v-model="custom.description" class="textarea" rows="3" maxlength="120" placeholder="一句画风描述：材质、色彩、笔触……" />
      <div class="row">
        <button type="button" class="btn btn-sm" @click="adding = false">取消</button>
        <button type="button" class="btn btn-sm btn-primary" :disabled="!custom.description.trim() || saving" @click="addCustom">添加</button>
      </div>
    </div>
    <button v-else type="button" class="sty add" @click="adding = true">
      <Icon name="plus" :size="22" />
      <span class="sty-name">自定义风格</span>
      <span class="sty-tag tiny">写一句画风描述</span>
    </button>
  </div>
</template>

<style scoped>
.picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 10px;
}
.sty {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 7px 7px 9px;
  border-radius: 12px;
  border: 1.5px solid var(--border);
  background: var(--panel);
  cursor: pointer;
  text-align: left;
  transition:
    border-color 0.15s,
    transform 0.15s,
    box-shadow 0.15s;
}
.sty:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-sm);
}
.sty.on {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.sty-name {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 14px;
  margin-top: 4px;
}
.sty-tag {
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.order {
  position: absolute;
  top: 12px;
  left: 12px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  display: grid;
  place-items: center;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.25);
}
.del {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
}
.add {
  align-items: center;
  justify-content: center;
  border-style: dashed;
  color: var(--text-2);
  min-height: 120px;
  text-align: center;
}
.custom-form {
  cursor: default;
  gap: 6px;
  grid-column: span 2;
}
</style>
