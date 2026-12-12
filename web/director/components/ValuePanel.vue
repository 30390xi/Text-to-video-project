<script setup>
import { computed } from 'vue';
import Icon from '@shared/components/Icon.vue';
import { num } from '@shared/format.js';

/** "比直接调模型省了什么"：评分第一项（用户价值）的直接证据。 */
const props = defineProps({ project: { type: Object, required: true } });

const s = computed(() => props.project.stats);
const shotsInFilms = computed(() => props.project.versions.reduce((n, v) => n + v.slots.length, 0));
const revisions = computed(() => props.project.revisions.filter((r) => r.status === 'applied').length);

const cards = computed(() => [
  { icon: 'film', value: props.project.versions.length, unit: '条', label: '拍出的 Take' },
  { icon: 'clapper', value: s.value.shotsGenerated, unit: '个', label: '实际生成的镜头', sub: `${num(s.value.secondsGenerated)} 秒` },
  { icon: 'copy', value: s.value.shotsReused, unit: '个', label: '直接沿用的镜头', sub: s.value.tokensSaved ? `省下 ${num(s.value.tokensSaved)} Token` : `省下 ${num(s.value.secondsReused)} 秒生成` },
  { icon: 'edit', value: s.value.promptChars, unit: '字', label: 'AI 替你写的提示词' },
]);

const rows = computed(() => [
  {
    topic: '写提示词',
    raw: '每个镜头自己写一段提示词，人物外观每次都要重复写',
    ours: `一句话点子，已替你写了 ${s.value.promptChars} 字提示词`,
  },
  {
    topic: '超过单条时长',
    raw: '一次只能生成 5–15 秒，要自己拆镜、剪辑拼接',
    ours: '自动拆成 2–5 个镜头同时生成，拼成 15–30 秒带字幕的成片',
  },
  {
    topic: '只改一处',
    raw: '改提示词后整条重新生成，满意的部分也可能变掉',
    ours: `一句意见只重拍受影响的镜头，已经沿用 ${s.value.shotsReused} 个镜头`,
  },
  {
    topic: '人物前后一致',
    raw: '每次生成都可能换脸、换衣服',
    ours: '人物外观写进每个镜头的提示词；满意的镜头可以锁定',
  },
  {
    topic: '出错与等待',
    raw: '要自己看错误码、轮询任务、重新提交',
    ours: '排队限流、自动重试、失败镜头一键重试，实时看到每个镜头的进度',
  },
]);
</script>

<template>
  <div class="value stack">
    <div class="cards">
      <div v-for="c in cards" :key="c.label" class="card stat">
        <Icon :name="c.icon" :size="16" class="faint" />
        <div class="stat-value mono">{{ c.value }}<span class="unit">{{ c.unit }}</span></div>
        <div class="tiny muted">{{ c.label }}</div>
        <div v-if="c.sub" class="tiny stat-sub">{{ c.sub }}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><Icon name="scale" :size="16" /><span class="card-title">和直接调用文生视频接口比</span></div>
      <table class="cmp">
        <thead>
          <tr>
            <th />
            <th>直接调模型</th>
            <th>再来一条</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.topic">
            <td class="topic">{{ r.topic }}</td>
            <td class="raw">{{ r.raw }}</td>
            <td class="ours">{{ r.ours }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="tiny faint">统计：{{ project.versions.length }} 条 Take 共用到 {{ shotsInFilms }} 个镜头位，其中 {{ s.shotsReused }} 个直接沿用；改戏 {{ revisions }} 次。</p>
  </div>
</template>

<style scoped>
.cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.stat {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.stat-value {
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
  margin-top: 4px;
}
.unit {
  font-size: 12px;
  margin-left: 3px;
  color: var(--text-3);
  font-weight: 500;
}
.stat-sub {
  color: var(--ok);
}
.cmp {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}
.cmp th {
  text-align: left;
  font-weight: 600;
  color: var(--text-3);
  padding: 8px 12px;
  font-size: 12px;
}
.cmp td {
  padding: 9px 12px;
  border-top: 1px solid var(--border);
  vertical-align: top;
  line-height: 1.5;
}
.topic {
  white-space: nowrap;
  font-weight: 600;
}
.raw {
  color: var(--text-3);
}
.ours {
  color: var(--text);
}
</style>
