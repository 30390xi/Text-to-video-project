<script setup>
import { computed } from 'vue';

/** 用 CSS 画的风格色卡：调色板 + 该风格特有的纹理（不使用任何外部图片）。 */
const props = defineProps({
  style: { type: Object, required: true },
  size: { type: String, default: 'md' }, // sm | md | lg
});

const bg = computed(() => {
  const [a = '#999', b = '#bbb', c = '#ddd'] = props.style.palette ?? [];
  const id = props.style.custom ? 'custom' : props.style.id;
  const map = {
    'paper-cut': `radial-gradient(circle at 30% 35%, ${b} 0 9%, transparent 10%), radial-gradient(circle at 70% 60%, ${b} 0 7%, transparent 8%), repeating-conic-gradient(from 0deg at 50% 50%, ${a} 0 12deg, ${c} 12deg 24deg)`,
    clay: `radial-gradient(circle at 28% 40%, ${a} 0 22%, transparent 23%), radial-gradient(circle at 68% 58%, ${c} 0 26%, transparent 27%), radial-gradient(circle at 52% 30%, ${b} 0 16%, transparent 17%), ${b}`,
    ink: `radial-gradient(120% 70% at 30% 90%, ${a} 0 18%, transparent 46%), radial-gradient(80% 50% at 80% 70%, ${c === '#8d99ae' ? '#6b7280' : c} 0 10%, transparent 40%), linear-gradient(180deg, ${b}, ${b})`,
    'shadow-puppet': `radial-gradient(circle at 50% 45%, ${a} 0 30%, ${b} 60%, ${c} 100%)`,
    pixel: `conic-gradient(${a} 25%, ${b} 0 50%, ${a} 0 75%, ${c} 0) 0 0 / 16px 16px`,
    'cel-anime': `radial-gradient(ellipse at 30% 30%, #fff 0 12%, transparent 13%), radial-gradient(ellipse at 42% 32%, #fff 0 10%, transparent 11%), linear-gradient(180deg, ${a} 0 62%, ${b} 62% 74%, ${c} 74%)`,
    '3d-cartoon': `radial-gradient(circle at 35% 35%, #fff8 0 6%, transparent 7%), radial-gradient(circle at 40% 45%, ${a} 0 24%, transparent 25%), radial-gradient(circle at 66% 58%, ${c} 0 20%, transparent 21%), linear-gradient(160deg, ${b}, ${a})`,
    'film-doc': `repeating-linear-gradient(0deg, rgba(0,0,0,0.06) 0 1px, transparent 1px 3px), linear-gradient(160deg, ${b}, ${a} 60%, ${c})`,
    oil: `radial-gradient(40% 50% at 25% 30%, ${b}, transparent 70%), radial-gradient(45% 55% at 75% 65%, ${c}, transparent 70%), radial-gradient(30% 40% at 60% 25%, ${a}, transparent 70%), ${a}`,
    crayon: `repeating-linear-gradient(115deg, ${a} 0 3px, transparent 3px 7px), repeating-linear-gradient(25deg, ${b} 0 2px, transparent 2px 9px), ${c}`,
    'ukiyo-e': `repeating-radial-gradient(circle at 50% 120%, ${a} 0 6px, ${c} 6px 9px), ${b}`,
    'cyber-neon': `repeating-linear-gradient(90deg, ${c}55 0 2px, transparent 2px 14px), linear-gradient(180deg, ${a} 0 45%, ${b} 100%)`,
    custom: `linear-gradient(135deg, ${a}, ${b} 50%, ${c})`,
  };
  return map[id] ?? map.custom;
});
</script>

<template>
  <div class="swatch" :class="`sw-${size}`" :style="{ background: bg }" aria-hidden="true" />
</template>

<style scoped>
.swatch {
  border-radius: 10px;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.06);
}
.sw-sm {
  width: 28px;
  height: 28px;
  border-radius: 7px;
}
.sw-md {
  width: 100%;
  aspect-ratio: 16 / 9;
}
.sw-lg {
  width: 100%;
  aspect-ratio: 16 / 7;
}
</style>
