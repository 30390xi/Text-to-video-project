import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PROVIDER_IDS, isProviderConfigured, PROVIDER_CAPABILITIES } from './providers/index.js';

/**
 * 运行时设置：
 *   默认值 ← .env / 环境变量 ← 界面里保存的设置（data/settings.json，不进仓库）
 * 路演时拿到火山方舟的 Key，可以直接在界面「设置」里粘贴并切换，不用改文件、不用重启。
 */
export const TELEAI_LLM_BASE_URL = 'https://api-maas.teleai.com.cn/v1';

const DEFAULTS = {
  videoProvider: 'xing',
  resolution: '480p',
  teleaiApiKey: '',
  teleaiVideoModel: 'Xing-Video2.1',
  arkApiKey: '',
  arkVideoModel: 'doubao-seedance-2-5-flash-261115',
  // 编排用的大模型：teleai = 天翼对话接口（默认复用天翼 Key）；custom = 任意兼容 OpenAI 的接口；mock = 内置模板
  llmProvider: 'teleai',
  llmBaseUrl: '',
  llmApiKey: '',
  llmModel: 'TeleChat3-438B-A24B',
  xingConcurrency: 2,
  seedanceConcurrency: 3,
  mockSpeed: 1,
};

const ENV_KEYS = {
  videoProvider: 'VIDEO_PROVIDER',
  resolution: 'VIDEO_RESOLUTION',
  teleaiApiKey: 'TELEAI_API_KEY',
  teleaiVideoModel: 'TELEAI_VIDEO_MODEL',
  arkApiKey: 'ARK_API_KEY',
  arkVideoModel: 'ARK_VIDEO_MODEL',
  llmProvider: 'LLM_PROVIDER',
  llmBaseUrl: 'LLM_BASE_URL',
  llmApiKey: 'LLM_API_KEY',
  llmModel: 'LLM_MODEL',
  xingConcurrency: 'XING_CONCURRENCY',
  seedanceConcurrency: 'SEEDANCE_CONCURRENCY',
  mockSpeed: 'MOCK_SPEED',
};

const SECRET_KEYS = new Set(['teleaiApiKey', 'arkApiKey', 'llmApiKey']);
const NUMBER_KEYS = new Set(['xingConcurrency', 'seedanceConcurrency', 'mockSpeed']);
const LLM_PROVIDERS = ['teleai', 'custom', 'mock'];

export function maskSecret(value) {
  if (!value) return '';
  if (value.length <= 10) return '••••';
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

function coerce(key, raw) {
  if (NUMBER_KEYS.has(key)) {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : DEFAULTS[key];
  }
  return String(raw).trim();
}

export class Settings extends EventEmitter {
  constructor({ file, env = process.env } = {}) {
    super();
    this.file = file;
    this.base = { ...DEFAULTS };
    for (const [key, envName] of Object.entries(ENV_KEYS)) {
      const raw = env[envName];
      if (raw !== undefined && String(raw).trim() !== '') this.base[key] = coerce(key, raw);
    }
    this.overrides = {};
  }

  async load() {
    if (!this.file) return this;
    try {
      const saved = JSON.parse(await fs.promises.readFile(this.file, 'utf8'));
      for (const [key, value] of Object.entries(saved)) {
        if (key in DEFAULTS) this.overrides[key] = coerce(key, value);
      }
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('[settings] 读取设置失败，使用默认值：', err.message);
    }
    return this;
  }

  get values() {
    return { ...this.base, ...this.overrides };
  }

  get(key) {
    return this.values[key];
  }

  /** 编排大模型的实际配置；没有 Key 时自动退回内置模板。 */
  llmConfig() {
    const v = this.values;
    if (v.llmProvider === 'mock') return { mode: 'mock', reason: 'manual' };
    const apiKey = v.llmApiKey || (v.llmProvider === 'teleai' ? v.teleaiApiKey : '');
    const baseUrl = v.llmBaseUrl || (v.llmProvider === 'teleai' ? TELEAI_LLM_BASE_URL : '');
    if (!apiKey || !baseUrl) return { mode: 'mock', reason: 'not-configured' };
    return { mode: 'live', provider: v.llmProvider, baseUrl, apiKey, model: v.llmModel };
  }

  /** 给前端看的设置：密钥只显示掩码。 */
  publicView() {
    const v = this.values;
    const llm = this.llmConfig();
    return {
      videoProvider: v.videoProvider,
      resolution: v.resolution,
      teleaiVideoModel: v.teleaiVideoModel,
      arkVideoModel: v.arkVideoModel,
      llmProvider: v.llmProvider,
      llmBaseUrl: v.llmBaseUrl,
      llmModel: v.llmModel,
      xingConcurrency: v.xingConcurrency,
      seedanceConcurrency: v.seedanceConcurrency,
      mockSpeed: v.mockSpeed,
      keys: {
        teleaiApiKey: maskSecret(v.teleaiApiKey),
        arkApiKey: maskSecret(v.arkApiKey),
        llmApiKey: maskSecret(v.llmApiKey),
      },
      // Key 从哪来：saved = 界面里保存的；env = .env / 环境变量；'' = 没有
      keySources: Object.fromEntries(
        [...SECRET_KEYS].map((k) => [k, this.overrides[k] ? 'saved' : this.base[k] ? 'env' : '']),
      ),
      providers: PROVIDER_IDS.map((id) => ({
        ...PROVIDER_CAPABILITIES[id],
        configured: isProviderConfigured(id, v),
        active: id === v.videoProvider,
      })),
      llm: { mode: llm.mode, reason: llm.reason, model: llm.mode === 'live' ? llm.model : null, provider: v.llmProvider },
    };
  }

  /**
   * 更新设置。不传（undefined）表示不变；传空字符串或 null 表示删掉界面里保存的值，
   * 回到 .env / 默认值（所以清除界面保存的 Key 后，.env 里的 Key 会重新生效）。
   */
  async update(patch = {}) {
    const next = { ...this.overrides };
    for (const [key, raw] of Object.entries(patch)) {
      if (!(key in DEFAULTS) || raw === undefined) continue;
      const value = raw === null ? '' : raw;
      if (key === 'videoProvider' && !PROVIDER_IDS.includes(value)) throw new Error(`未知的视频模型：${value}`);
      if (key === 'llmProvider' && !LLM_PROVIDERS.includes(value)) throw new Error(`未知的大模型来源：${value}`);
      if (key === 'resolution' && !['480p', '720p'].includes(value)) throw new Error('清晰度只能是 480p 或 720p');
      if (typeof value === 'string' && value.trim() === '') {
        delete next[key];
        continue;
      }
      next[key] = coerce(key, value);
    }
    this.overrides = next;
    if (this.file) {
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(this.overrides, null, 2), { mode: 0o600 });
      await fs.promises.rename(tmp, this.file);
    }
    this.emit('change', this.values);
    return this.values;
  }
}
