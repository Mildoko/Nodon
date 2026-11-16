/**
 * T53 真机测试清单页。
 *
 * 为什么这条也要测：真机测试最容易的问题不是"没发现 bug"，而是**记录不下来**。
 * 清单页一旦某项缺失（比如少了打印检查），测完也等于没测。
 * 另外这条页必须在**手机视口**下可用：清单项要能点、按钮要能点、结果要能复制。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('T53-01 清单覆盖五类：网络 / 触屏 / 中文输入 / 课程与结业 / 打印', () => {
  execFileSync(process.execPath, ['tools/shell/make-device-check.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/device-check.html', 'utf8');
  for (const keyword of ['能不能打开', '触屏能不能玩', '中文与输入法', '课程与结业', '打印']) {
    assert.ok(html.includes(keyword), `清单缺少「${keyword}」这一类`);
  }
  // 至少 20 项，且编号唯一
  const ids = [...html.matchAll(/data-id="([A-E]\d+)"/g)].map(match => match[1]!);
  assert.ok(ids.length >= 20, `清单项太少：${ids.length}`);
  assert.equal(new Set(ids).size, ids.length, '清单项编号重复');
  // 触屏与打印这两类必须各有 >=5 项（历史上最没验证过）
  for (const prefix of ['B', 'E']) {
    const count = ids.filter(id => id.startsWith(prefix)).length;
    assert.ok(count >= 5, `${prefix} 类只有 ${count} 项`);
  }
});

test('T53-02 手机上能真的填：勾选计数、结果生成、零外链', () => {
  const html = readFileSync('out/device-check.html', 'utf8');
  assert.equal(/https?:\/\//.test(html), false, '清单页有外链（真机可能断网）');
  assert.equal(html.includes("document.createElement('script')"), false, '不应动态加载脚本');
  // 计数与结果生成的关键逻辑要在
  assert.ok(html.includes("document.getElementById('count')"), '缺少勾选计数');
  assert.ok(html.includes('navigator.userAgent'), '结果里要带设备信息（否则说不清是哪台机器）');
  assert.ok(html.includes('window.innerWidth'), '结果里要带视口尺寸');
  assert.ok(html.includes('省掉 cross-env') === false, '测试页不该出现构建说明');
  // 复制失败也要能拿到文本（老 WebView 没有 clipboard API）
  assert.ok(html.includes("if (navigator.clipboard && navigator.clipboard.writeText)"), '复制失败时应有兜底（文本框）');
  // 清单页必须能横屏用（手机测试大多横屏）
  assert.ok(html.includes('viewport-fit=cover'), '缺少 viewport-fit=cover（刘海屏会裁掉内容）');
});

test('T53-03 真机入口真的绑 0.0.0.0（否则手机连不上）', () => {
  const lan = readFileSync('tools/shell/serve-lan.mjs', 'utf8');
  assert.match(lan, /NODON_HOST = '0\.0\.0\.0'/, '真机入口没有绑 0.0.0.0');
  const serve = readFileSync('tools/shell/serve.mjs', 'utf8');
  assert.match(serve, /NODON_HOST \?\? '127\.0\.0\.1'/, '服务默认应该只听本机');
  assert.match(serve, /networkInterfaces/, '启动时要打印手机能打开的地址（不打印就得自己找 IP）');
  assert.match(serve, /device-check\.html/, '启动提示里要给清单页地址');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts['shell:lan'] !== undefined, true, '缺少 npm run shell:lan');
});
