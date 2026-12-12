<script setup>
import { computed, reactive, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { api } from '../api.js';
import { saveSettings, store } from '../state.js';
import { toastError, toastSuccess } from '../toast.js';

const LLM_MODELS = ['TeleChat3-438B-A24B', 'Xing4.1-Preview', 'Xing4.0-29B-A4B'];

const form = reactive({});
const keys = reactive({ teleaiApiKey: '', arkApiKey: '', llmApiKey: '' });
const clearKeys = reactive({ teleaiApiKey: false, arkApiKey: false, llmApiKey: false });
const saving = ref(false);
const checks = reactive({});

function resetForm() {
  const s = store.settings;
  if (!s) return;
  Object.assign(form, {
    videoProvider: s.videoProvider,
    resolution: s.resolution,
    llmProvider: s.llmProvider,
    llmModel: s.llmModel,
    llmBaseUrl: s.llmBaseUrl,
    xingConcurrency: s.xingConcurrency,
    seedanceConcurrency: s.seedanceConcurrency,
    mockSpeed: s.mockSpeed,
  });
  for (const k of Object.keys(keys)) {
    keys[k] = '';
    clearKeys[k] = false;
  }
  for (const k of Object.keys(checks)) delete checks[k];
}
watch(() => store.settingsOpen, (open) => open && resetForm(), { immediate: true });

const s = computed(() => store.settings);
const providerMeta = (p) => {
  const parts = [`单条 ${p.minDuration}–${p.maxDuration} 秒`, p.resolutions.join(' / ')];
  if (p.costPerSecond) parts.push(`每秒约 ${p.costPerSecond} ${p.costUnit}`);
  else if (p.costPerSecond === 0) parts.push('不消耗额度');
  else parts.push('按 tokens 计费');
  return parts.join(' · ');
};

function keyHint(key, empty) {
  const masked = s.value?.keys?.[key];
  if (!masked) return empty;
  return s.value.keySources?.[key] === 'env' ? `来自 .env：${masked}（在这里粘贴可覆盖）` : `已保存：${masked}`;
}

function buildPatch() {
  const patch = { ...form };
  for (const k of Object.keys(keys)) {
    if (keys[k].trim()) patch[k] = keys[k].trim();
    else if (clearKeys[k]) patch[k] = '';
  }
  return patch;
}

async function save({ silent = false } = {}) {
  saving.value = true;
  try {
    await saveSettings(buildPatch());
    resetFormKeepChecks();
    if (!silent) {
      toastSuccess('设置已保存');
      store.settingsOpen = false;
    }
    return true;
  } catch (err) {
    toastError(err);
    return false;
  } finally {
    saving.value = false;
  }
}

function resetFormKeepChecks() {
  for (const k of Object.keys(keys)) {
    keys[k] = '';
    clearKeys[k] = false;
  }
}

async function check(target) {
  checks[target] = { loading: true };
  if (!(await save({ silent: true }))) {
    checks[target] = null;
    return;
  }
  try {
    checks[target] = await api.post('/settings/check', { target });
  } catch (err) {
    checks[target] = { ok: false, message: err.message };
  }
}

function close() {
  store.settingsOpen = false;
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="store.settingsOpen" class="overlay" @click="close" />
    </Transition>
    <Transition name="drawer">
      <aside v-if="store.settingsOpen && s" class="drawer" role="dialog" aria-label="设置">
        <header class="card-head">
          <Icon name="sliders" />
          <div class="card-title grow">设置</div>
          <button class="btn btn-ghost btn-icon" aria-label="关闭" @click="close"><Icon name="x" /></button>
        </header>

        <div class="drawer-body stack stack-lg">
          <section class="stack">
            <div class="section-title">视频模型</div>
            <label v-for="p in s.providers" :key="p.id" class="provider-card" :class="{ active: form.videoProvider === p.id }">
              <input v-model="form.videoProvider" type="radio" name="provider" :value="p.id" />
              <div class="grow stack stack-sm">
                <div class="row">
                  <strong>{{ p.label }}</strong>
                  <span v-if="p.id === 'mock'" class="badge tone-muted">离线排练</span>
                  <span v-else-if="p.configured" class="badge tone-ok"><Icon name="check" :size="12" />已配置</span>
                  <span v-else class="badge tone-warn">未配置 Key</span>
                </div>
                <div class="tiny muted">{{ providerMeta(p) }}</div>
                <div v-if="p.id === 'xing'" class="tiny faint">开发测试用，免费领取 Token。</div>
                <div v-if="p.id === 'seedance'" class="tiny faint">路演用，Key 由主办方路演前提供，费用较高。</div>
                <div v-if="p.id === 'mock'" class="tiny faint">用本地占位视频走完整流程，不调用真实接口。</div>
              </div>
            </label>
          </section>

          <section class="stack">
            <div class="section-title">API Key</div>
            <div class="field">
              <label class="label">天翼 AI（Xing-Video2.0，同时可用于编排大模型）</label>
              <div class="row">
                <input v-model="keys.teleaiApiKey" class="input" type="password" autocomplete="off" :placeholder="keyHint('teleaiApiKey', '粘贴天翼 AI 控制台创建的 API Key')" />
                <button class="btn" :disabled="checks.xing?.loading" @click="check('xing')">
                  <Icon v-if="checks.xing?.loading" name="refresh" class="spin" :size="15" />检测
                </button>
              </div>
              <div v-if="checks.xing && !checks.xing.loading" class="tiny" :style="{ color: checks.xing.ok ? 'var(--ok)' : 'var(--danger)' }">{{ checks.xing.message }}</div>
              <label v-if="s.keySources?.teleaiApiKey === 'saved'" class="row tiny faint"><input v-model="clearKeys.teleaiApiKey" type="checkbox" />清除界面里保存的 Key（.env 里有的话会重新生效）</label>
            </div>
            <div class="field">
              <label class="label">火山方舟（Seedance 2.5 Flash，路演用）</label>
              <div class="row">
                <input v-model="keys.arkApiKey" class="input" type="password" autocomplete="off" :placeholder="keyHint('arkApiKey', '路演前粘贴主办方提供的 Key')" />
                <button class="btn" :disabled="checks.seedance?.loading" @click="check('seedance')">
                  <Icon v-if="checks.seedance?.loading" name="refresh" class="spin" :size="15" />检测
                </button>
              </div>
              <div v-if="checks.seedance && !checks.seedance.loading" class="tiny" :style="{ color: checks.seedance.ok ? 'var(--ok)' : 'var(--danger)' }">{{ checks.seedance.message }}</div>
              <label v-if="s.keySources?.arkApiKey === 'saved'" class="row tiny faint"><input v-model="clearKeys.arkApiKey" type="checkbox" />清除界面里保存的 Key（.env 里有的话会重新生效）</label>
            </div>
            <div class="notice tone-info small"><Icon name="info" :size="15" class="icon" />Key 只保存在本机的 data/settings.json，不会进代码仓库；检测只验证 Key，不消耗额度。</div>
          </section>

          <section class="stack">
            <div class="row">
              <div class="section-title grow">编排大模型</div>
              <span class="badge" :class="s.llm.mode === 'live' ? 'tone-ok' : 'tone-warn'">{{ s.llm.mode === 'live' ? `在用：${s.llm.model}` : '内置模板' }}</span>
            </div>
            <div class="seg">
              <button :class="{ active: form.llmProvider === 'teleai' }" @click="form.llmProvider = 'teleai'">天翼对话接口</button>
              <button :class="{ active: form.llmProvider === 'custom' }" @click="form.llmProvider = 'custom'">其他（兼容 OpenAI）</button>
              <button :class="{ active: form.llmProvider === 'mock' }" @click="form.llmProvider = 'mock'">内置模板</button>
            </div>
            <template v-if="form.llmProvider !== 'mock'">
              <div class="field">
                <label class="label">模型名</label>
                <input v-model="form.llmModel" class="input" list="llm-models" placeholder="例如 TeleChat3-438B-A24B" />
                <datalist id="llm-models"><option v-for="m in LLM_MODELS" :key="m" :value="m" /></datalist>
              </div>
              <template v-if="form.llmProvider === 'custom'">
                <div class="field">
                  <label class="label">接口地址（Base URL）</label>
                  <input v-model="form.llmBaseUrl" class="input" placeholder="例如 https://api.deepseek.com/v1" />
                </div>
                <div class="field">
                  <label class="label">API Key</label>
                  <input v-model="keys.llmApiKey" class="input" type="password" autocomplete="off" :placeholder="keyHint('llmApiKey', '大模型的 API Key')" />
                </div>
              </template>
              <div v-else class="tiny faint">默认复用上面的天翼 AI Key，需要先在天翼控制台「开通管理」里开通对应的大模型。</div>
              <div class="row">
                <button class="btn btn-sm" :disabled="checks.llm?.loading" @click="check('llm')">
                  <Icon :name="checks.llm?.loading ? 'refresh' : 'bolt'" :class="{ spin: checks.llm?.loading }" :size="14" />检测大模型
                </button>
                <span v-if="checks.llm && !checks.llm.loading" class="tiny" :style="{ color: checks.llm.ok ? 'var(--ok)' : 'var(--danger)' }">{{ checks.llm.message }}</span>
              </div>
            </template>
            <div v-else class="tiny faint">不调用大模型，用固定模板写分镜和修改方案（适合离线排练）。</div>
          </section>

          <section class="stack">
            <div class="section-title">生成参数</div>
            <div class="row row-between">
              <span>清晰度</span>
              <div class="seg">
                <button :class="{ active: form.resolution === '480p' }" @click="form.resolution = '480p'">480p（活动建议）</button>
                <button :class="{ active: form.resolution === '720p' }" @click="form.resolution = '720p'">720p</button>
              </div>
            </div>
            <div class="row row-between">
              <span>天翼同时生成的镜头数</span>
              <input v-model.number="form.xingConcurrency" class="input input-sm" type="number" min="1" max="6" style="width: 80px" />
            </div>
            <div class="row row-between">
              <span>火山方舟同时生成的镜头数</span>
              <input v-model.number="form.seedanceConcurrency" class="input input-sm" type="number" min="1" max="10" style="width: 80px" />
            </div>
            <div v-if="form.videoProvider === 'mock'" class="row row-between">
              <span>演示模式速度</span>
              <input v-model.number="form.mockSpeed" class="input input-sm" type="number" min="0.2" max="20" step="0.5" style="width: 80px" />
            </div>
            <div class="tiny faint">ffmpeg：{{ s.ffmpeg ? '可用，成片自动拼接' : '未找到，成片改为按镜头连播' }}</div>
          </section>
        </div>

        <footer class="drawer-foot row">
          <span class="spacer" />
          <button class="btn" @click="close">取消</button>
          <button class="btn btn-primary" :disabled="saving" @click="save()">
            <Icon v-if="saving" name="refresh" class="spin" :size="15" />保存设置
          </button>
        </footer>
      </aside>
    </Transition>
  </Teleport>
</template>

<style scoped>
.drawer-body {
  flex: 1;
  overflow: auto;
  padding: 18px 20px 28px;
}
.drawer-foot {
  padding: 12px 20px;
  border-top: 1px solid var(--border);
}
.provider-card {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 12px 14px;
  border-radius: var(--radius);
  border: 1px solid var(--border-strong);
  cursor: pointer;
  transition: all 0.15s;
}
.provider-card:hover {
  border-color: var(--text-3);
}
.provider-card.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.provider-card input {
  margin-top: 4px;
  accent-color: var(--accent);
}
</style>
