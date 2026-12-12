import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let envLoaded = false;

/** 读取项目根目录的 .env（已经存在的环境变量优先）。 */
export function loadEnv() {
  if (envLoaded) return;
  envLoaded = true;
  const file = path.join(PROJECT_ROOT, '.env');
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

/** 运行时数据目录：项目记录、生成的视频、本地设置。默认 <项目>/data，已在 .gitignore 中。 */
export function resolveDataDir(env = process.env) {
  return path.resolve(env.DATA_DIR || path.join(PROJECT_ROOT, 'data'));
}
