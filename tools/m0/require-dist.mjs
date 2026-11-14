// 防止 `npm test` 在没有编译产物时输出 "1..0 / # pass 0" 的静默通过。
import { existsSync, readdirSync } from 'node:fs';
const target = process.argv[2];
if (target === undefined || !existsSync(target)) {
  console.error(`缺少 ${target ?? '<target>'}：先执行 npm run build（当前仓库会因缺失 src/evidence/* 而失败，见 RESULT.md）`);
  process.exit(1);
}
const tests = readdirSync(target).filter(name => name.endsWith('.test.js'));
if (tests.length === 0) {
  console.error(`${target} 下没有测试文件：不能用"0 条用例"冒充通过`);
  process.exit(1);
}
