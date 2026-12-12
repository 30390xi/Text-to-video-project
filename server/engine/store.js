import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
    this.status = 404;
  }
}

export function newId(prefix) {
  return `${prefix}${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * 项目存储：每个项目一个目录 data/projects/<id>/，里面是 project.json 和生成的视频。
 * 内存里保留一份，所有修改走 update()，修改后发出 'change' 事件（SSE 推给前端）。
 */
export class ProjectStore extends EventEmitter {
  constructor(dataDir) {
    super();
    this.setMaxListeners(200);
    this.root = path.join(dataDir, 'projects');
    this.projects = new Map();
    this.writes = new Map();
  }

  async init() {
    await fs.promises.mkdir(this.root, { recursive: true });
    for (const entry of await fs.promises.readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const raw = await fs.promises.readFile(path.join(this.root, entry.name, 'project.json'), 'utf8');
        const project = JSON.parse(raw);
        this.projects.set(project.id, project);
      } catch (err) {
        console.warn(`[store] 跳过无法读取的项目 ${entry.name}：${err.message}`);
      }
    }
    return this;
  }

  all() {
    return [...this.projects.values()];
  }

  list(app) {
    return this.all()
      .filter((p) => !app || p.app === app)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }

  get(id) {
    return this.projects.get(id);
  }

  require(id) {
    const project = this.projects.get(id);
    if (!project) throw new NotFoundError('项目不存在或已删除');
    return project;
  }

  async create(fields) {
    const now = new Date().toISOString();
    const project = {
      id: newId('p'),
      createdAt: now,
      updatedAt: now,
      story: null,
      storyStatus: 'idle',
      shots: {},
      versions: [],
      revisions: [],
      compares: [],
      stats: { shotsGenerated: 0, shotsReused: 0, secondsGenerated: 0, tokensEstimated: 0 },
      ...fields,
    };
    this.projects.set(project.id, project);
    await fs.promises.mkdir(this.dir(project.id), { recursive: true });
    await this.#persist(project);
    this.emit('change', project.id);
    return project;
  }

  /** 修改项目：mutate 同步地改 project 对象，返回值会原样返回。 */
  async update(id, mutate) {
    const project = this.require(id);
    const result = mutate(project);
    project.updatedAt = new Date().toISOString();
    this.emit('change', id);
    await this.#persist(project);
    return result;
  }

  async remove(id) {
    this.require(id);
    this.projects.delete(id);
    await (this.writes.get(id) ?? Promise.resolve());
    await fs.promises.rm(this.dir(id), { recursive: true, force: true });
    this.emit('removed', id);
  }

  dir(id) {
    return path.join(this.root, id);
  }

  /** 项目目录下的文件绝对路径，例如 file(id, 'clips', 'g123.mp4')。 */
  file(id, ...parts) {
    return path.join(this.dir(id), ...parts);
  }

  /** 前端访问用的地址：/media/<id>/clips/g123.mp4 */
  url(id, ...parts) {
    return `/media/${id}/${parts.map(encodeURIComponent).join('/')}`;
  }

  #persist(project) {
    const id = project.id;
    const previous = this.writes.get(id) ?? Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(async () => {
        if (!this.projects.has(id)) return;
        const file = this.file(id, 'project.json');
        const tmp = `${file}.tmp`;
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(tmp, JSON.stringify(project, null, 2));
        await fs.promises.rename(tmp, file);
      });
    this.writes.set(id, next);
    return next;
  }
}
