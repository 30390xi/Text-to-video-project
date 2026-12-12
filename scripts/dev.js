#!/usr/bin/env node
/**
 * 开发模式：同时启动后端（改代码自动重启）和前端开发服务器（热更新）。
 *   npm run dev  →  http://localhost:5173/director/  和  http://localhost:5173/style-lab/
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.PORT || '3000';
const children = [];

function run(name, args, color) {
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (stream, out) =>
    stream.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) out.write(prefix + line + '\n');
    });
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`${prefix}退出（${code}）`);
  });
  children.push(child);
}

run('后端', ['--watch-path=server', '--watch-preserve-output', 'server/index.js'], '33');
run('前端', [path.join('node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1'], '36');

console.log('\n开发模式已启动：');
console.log('  再来一条  http://localhost:5173/director/');
console.log('  百变片场  http://localhost:5173/style-lab/');
console.log('  （前端改动热更新，后端改动自动重启；按 Ctrl+C 退出）\n');

function stop() {
  for (const child of children) child.kill();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
