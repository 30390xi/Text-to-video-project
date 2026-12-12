import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { loadEnv, PROJECT_ROOT, resolveDataDir } from './config.js';
import { Settings } from './settings.js';
import { ProjectStore } from './engine/store.js';
import { GenerationQueue } from './engine/queue.js';
import { Assembler } from './engine/assembler.js';
import { Orchestrator } from './llm/index.js';
import { DirectorService } from './apps/director.js';
import { StyleLabService } from './apps/stylelab.js';
import { createApiRouter } from './routes.js';
import { findFfmpeg } from './media/ffmpeg.js';

const MEDIA_EXT = /\.(mp4|jpg|vtt|srt)$/i;

/** 组装整个后端（测试里也用它，传入假的 fetch 和临时数据目录）。 */
export async function createServer({ dataDir = resolveDataDir(), env = process.env, fetch, pollIntervalMs, sleepFn, log = console } = {}) {
  await fs.promises.mkdir(dataDir, { recursive: true });
  const settings = await new Settings({ file: path.join(dataDir, 'settings.json'), env }).load();
  const store = await new ProjectStore(dataDir).init();
  const assembler = new Assembler({ store, log });
  const queue = new GenerationQueue({
    store,
    settings,
    dataDir,
    fetch,
    pollIntervalMs,
    sleepFn,
    log,
    onSettled: (projectId) => assembler.refreshProject(projectId).catch((err) => log.error('[assembler]', err)),
  });
  const orchestrator = new Orchestrator({ settings, fetch });
  const services = { store, orchestrator, queue, assembler, settings };
  const ctx = {
    ...services,
    director: new DirectorService(services),
    styleLab: new StyleLabService(services),
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createApiRouter(ctx));
  app.use(
    '/media',
    (req, res, next) => (MEDIA_EXT.test(req.path) ? next() : res.status(404).end()),
    express.static(path.join(dataDir, 'projects'), { maxAge: '1h', fallthrough: false }),
  );

  const dist = path.join(PROJECT_ROOT, 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { maxAge: '1h', index: 'index.html' }));
  } else {
    app.get('/', (req, res) =>
      res
        .type('html')
        .send('<meta charset="utf-8"><p style="font:16px system-ui;padding:2em">前端还没有构建：请用 <code>npm start</code>（会自动构建）启动，开发时用 <code>npm run dev</code>。</p>'),
    );
  }

  const resumed = queue.resumePending();
  if (resumed) log.log(`[queue] 接着处理上次没完成的 ${resumed} 个镜头`);
  for (const project of store.all()) assembler.refreshProject(project.id).catch(() => {});

  return { app, ctx };
}

async function main() {
  loadEnv();
  const { app, ctx } = await createServer();
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const server = app.listen(port, host, async () => {
    const base = `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`;
    const view = ctx.settings.publicView();
    const provider = view.providers.find((p) => p.active);
    const ffmpeg = await findFfmpeg();
    console.log('');
    console.log('  🎬 万物试镜 · 文生视频应用已启动');
    console.log('');
    console.log(`  再来一条（一分钟新手导演）   ${base}/director/`);
    console.log(`  百变片场（风格变装实验室）   ${base}/style-lab/`);
    console.log('');
    console.log(`  视频模型：${provider?.label ?? view.videoProvider}${provider?.configured ? '' : '（还没配置 Key，可在页面右上角「设置」里填写）'}`);
    console.log(`  编排模型：${view.llm.mode === 'live' ? view.llm.model : '内置模板（未配置大模型）'}`);
    console.log(`  ffmpeg：${ffmpeg ? '可用，成片会自动拼接' : '未找到，成片改为按镜头连播'}`);
    console.log('');
  });
  const shutdown = () => {
    console.log('\n正在退出……没生成完的镜头下次启动会自动接上。');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('启动失败：', err);
    process.exit(1);
  });
}
