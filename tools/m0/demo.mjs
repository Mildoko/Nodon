// M0 端到端演示：node tools/m0/demo.mjs "一句话需求" [输出路径]
// 打印「你的要求 → 采用配方 → 平台补全」，并写出一份单文件可玩游戏。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { dirname, resolve } from 'node:path';
import { DemoRefused, runDemo } from '../../dist-m0/src/m0/demo.js';

if (!existsSync('config/recipe-catalogue.json') || !existsSync('dist-m0/src/m0/demo.js')) {
  console.error('请在仓库根目录执行（需要 config/ 与 dist-m0/）：先 npm run m0:build');
  process.exit(2);
}
const text = process.argv[2];
if (text === undefined) {
  console.error('用法: node tools/m0/demo.mjs "<一句话需求>" [输出路径]');
  process.exit(2);
}
const target = resolve(process.argv[3] ?? 'out/demo.html');
try {
  const result = runDemo(text);
  for (const line of result.summary) console.log(line);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, result.html, 'utf8');
  console.log(`已写出 ${target}（${Buffer.byteLength(result.html, 'utf8')} 字节，单文件、离线可玩）`);
} catch (error) {
  if (error instanceof DemoRefused) {
    console.error(`未能生成：${error.message}`);
    process.exit(1);
  }
  throw error;
}
