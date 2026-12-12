import { XingVideoProvider, XING_CAPABILITIES } from './xing.js';
import { SeedanceProvider, SEEDANCE_CAPABILITIES } from './seedance.js';
import { MockVideoProvider, MOCK_CAPABILITIES } from './mock.js';

export { VideoApiError } from './errors.js';

export const PROVIDER_CAPABILITIES = {
  xing: XING_CAPABILITIES,
  seedance: SEEDANCE_CAPABILITIES,
  mock: MOCK_CAPABILITIES,
};

export const PROVIDER_IDS = Object.keys(PROVIDER_CAPABILITIES);

/**
 * 按设置创建视频模型适配器。
 * settings: { teleaiApiKey, teleaiVideoModel, arkApiKey, arkVideoModel, mockSpeed }
 */
export function createVideoProvider(id, settings, { fetch, workDir } = {}) {
  switch (id) {
    case 'xing':
      return new XingVideoProvider({ apiKey: settings.teleaiApiKey, model: settings.teleaiVideoModel, fetch });
    case 'seedance':
      return new SeedanceProvider({ apiKey: settings.arkApiKey, model: settings.arkVideoModel, fetch });
    case 'mock':
      return new MockVideoProvider({ speed: settings.mockSpeed, workDir });
    default:
      throw new Error(`未知的视频模型：${id}（可选 ${PROVIDER_IDS.join(' / ')}）`);
  }
}

/** 某个模型是否已经可以使用（配置了 Key）。 */
export function isProviderConfigured(id, settings) {
  if (id === 'xing') return Boolean(settings.teleaiApiKey);
  if (id === 'seedance') return Boolean(settings.arkApiKey);
  return id === 'mock';
}
