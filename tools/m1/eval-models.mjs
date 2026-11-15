// M1 评测：同一批中文需求跑不同模型（远端 / 本地 ollama / llama.cpp），比较
//   schema 合规率 · 玩法族命中率 · 关键字段正确率 · 延迟中位数
//
// 用法：
//   node tools/m1/eval-models.mjs --base https://api.commandcode.ai/provider/v1 --model deepseek/deepseek-v4.1-flash --key $KEY
//   node tools/m1/eval-models.mjs --base http://127.0.0.1:11434/v1 --model gemma4:e4b-it-q4 --key ollama
//   （ollama 需要先：ollama pull gemma4:e4b-it-q4，并确保服务在本机）
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { interpret, httpTransport, ollamaTransport } from '../../dist-m0/src/m1/interpret.js';
import { ModelBriefError } from '../../dist-m0/src/m1/brief-protocol.js';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf('--' + name);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback;
};
const base = flag('base', process.env.NODON_MODEL_BASE_URL ?? '');
const model = flag('model', process.env.NODON_MODEL_ID ?? '');
const key = flag('key', process.env.NODON_MODEL_API_KEY ?? '');
const outPath = flag('out', 'out/m1-eval.json');
const budgetMs = Number(flag('timeout', '120000'));
// provider 决定用哪个传输层：ollama 走原生 /api/chat（能开约束解码 + 关 thinking）
const provider = flag('provider', base.includes(':11434') ? 'ollama' : 'openai');

if (!existsSync('dist-m0/src/m1/interpret.js')) {
  console.error('缺少编译产物，请先执行：npm run m0:build');
  process.exit(2);
}
if (base === '' || model === '' || key === '') {
  console.error('需要 --base / --model / --key（或 NODON_MODEL_* 环境变量）');
  process.exit(2);
}
const suite = JSON.parse(readFileSync('config/m1-eval-cases.json', 'utf8'));
const transport = provider === 'ollama'
  ? ollamaTransport({ baseUrl: base.replace(/\/v1$/, ''), model, timeoutMs: budgetMs })
  : httpTransport({ baseUrl: base, apiKey: key, model, timeoutMs: budgetMs });

const results = [];
for (const item of suite.cases) {
  const started = Date.now();
  let record = { id: item.id, text: item.text, schemaValid: false, modeOk: false, fieldOk: false, clarifyOk: true, unsupportedOk: true, latencyMs: 0, error: null, model: null };
  try {
    // 比较「归一化后的 brief」——这才是程序真正消费的合同（如 survive 的 seconds 可由 timerLimit 归一）
    const { model: parsed, brief } = await interpret(transport, item.text);
    record.schemaValid = true;
    record.model = parsed;
    // 拒答场景不要求玩法族正确：「拒答」本身就是正确答案
    record.modeOk = (item.expect.unsupported !== undefined || item.expect.clarify === true)
      ? true
      : parsed.mode === item.expect.mode;
    // 模糊输入：模型直接说 clarify，或给 unknown（程序侧会澄清）都算对
    if (item.expect.clarify === true) record.clarifyOk = parsed.clarify !== undefined || parsed.mode === 'unknown';
    else record.clarifyOk = parsed.clarify === undefined; // 不该澄清时澄清了也算错
    if (item.expect.unsupported !== undefined) record.unsupportedOk = parsed.unsupported === item.expect.unsupported;
    else record.unsupportedOk = parsed.unsupported === undefined;
    const checks = [];
    if (item.expect.goal !== undefined) checks.push(brief.goal === item.expect.goal);
    if (item.expect.seconds !== undefined) checks.push(brief.surviveSeconds === item.expect.seconds);
    if (item.expect.waves !== undefined) checks.push(brief.waves === item.expect.waves);
    if (item.expect.timerLimit !== undefined) checks.push(brief.timerLimit === item.expect.timerLimit);
    if (item.expect.timerEnabled !== undefined) checks.push(brief.timerEnabled === item.expect.timerEnabled);
    if (item.expect.counts?.guard !== undefined) checks.push(brief.counts.guard === item.expect.counts.guard);
    record.fieldOk = checks.length === 0 ? true : checks.every(Boolean);
  } catch (error) {
    record.error = error instanceof ModelBriefError ? `${error.code} ${error.detail}`.slice(0, 120) : String(error.message).slice(0, 120);
  }
  record.latencyMs = Date.now() - started;
  results.push(record);
  const mark = record.schemaValid && record.modeOk && record.fieldOk && record.clarifyOk && record.unsupportedOk ? 'ok  ' : 'FAIL';
  console.log(`${mark} ${item.id} ${String(record.latencyMs).padStart(6)}ms  ${record.model ? record.model.mode : '-'}  ${record.error ?? ''}`);
}

const pct = (n, d) => d === 0 ? '0%' : `${(n / d * 100).toFixed(0)}%`;
const lat = results.map(r => r.latencyMs).sort((a, b) => a - b);
const p50 = lat[Math.floor(lat.length / 2)] ?? 0;
const summary = {
  model, base, provider,
  cases: results.length,
  schemaValid: results.filter(r => r.schemaValid).length,
  modeOk: results.filter(r => r.schemaValid && r.modeOk).length,
  fieldOk: results.filter(r => r.schemaValid && r.modeOk && r.fieldOk && r.clarifyOk && r.unsupportedOk).length,
  p50LatencyMs: p50,
  failures: results.filter(r => !(r.schemaValid && r.modeOk && r.fieldOk && r.clarifyOk && r.unsupportedOk)).map(r => r.id),
};
console.log('\n== 汇总');
console.log(`  模型: ${model}  (provider=${provider})`);
console.log(`  schema 合规: ${summary.schemaValid}/${summary.cases} (${pct(summary.schemaValid, summary.cases)})`);
console.log(`  玩法族命中: ${summary.modeOk}/${summary.cases} (${pct(summary.modeOk, summary.cases)})`);
console.log(`  全项正确:   ${summary.fieldOk}/${summary.cases} (${pct(summary.fieldOk, summary.cases)})`);
console.log(`  延迟中位数: ${p50} ms`);
if (summary.failures.length > 0) console.log(`  未通过: ${summary.failures.join(', ')}`);
mkdirSync('out', { recursive: true });
writeFileSync(outPath, JSON.stringify({ summary, results }, null, 2) + '\n', 'utf8');
console.log(`  明细已写入 ${outPath}`);
