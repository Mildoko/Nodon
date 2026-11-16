// EVAL 第 3/4 层：跑（或回放）150 条测评集 → 分桶命中率 + 混淆矩阵 + 门禁。
//
//   node tools/m1/eval-suite.mjs                       # 真跑模型（约 3–4 分钟）
//   node tools/m1/eval-suite.mjs --max 20              # 先跑 20 条试试
//   node tools/m1/eval-suite.mjs --freeze               # 真跑并冻结输出（供离线回放）
//   node tools/m1/eval-suite.mjs --replay               # 离线回放冻结输出（秒级，进 CI）
//
// 为什么回放也要一条命令：命中率掉了要能分清"模型抖了"还是"判定器改坏了"。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { interpret, httpTransport, ollamaTransport } from '../../dist-m0/src/m1/interpret.js';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { toBrief } from '../../dist-m0/src/m1/interpret.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { judgeCase, summarizeEval, checkEvalGate } from '../../dist-m0/src/m1/judge.js';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const at = args.indexOf('--' + name); return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback; };
const has = name => args.includes('--' + name);

const set = JSON.parse(readFileSync('config/eval-set-v2.json', 'utf8'));
const gate = JSON.parse(readFileSync('config/eval-gate.json', 'utf8'));
const catalogue = loadCatalogue('config/recipe-catalogue.json');
const runtimeByRecipe = new Map(catalogue.recipes.map(recipe => [recipe.recipeId, recipe.runtimeVersion]));

const max = Number(flag('max', '0'));
const cases = max > 0 ? set.cases.slice(0, max) : set.cases;
const replay = has('replay');
const freeze = has('freeze');
const model = flag('model', process.env.NODON_MODEL_ID ?? 'gemma4:e4b-it-qat');
const base = flag('base', process.env.NODON_MODEL_BASE_URL ?? 'http://127.0.0.1:11434');
const freezeDir = flag('frozen', `verification/fixtures/eval-frozen/${model.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
const outPath = flag('out', replay ? 'out/eval-replay.json' : 'out/eval-v2.json');

if (replay && !existsSync(freezeDir)) {
  console.error(`没有冻结输出：${freezeDir}。先跑一次 node tools/m1/eval-suite.mjs --freeze`);
  process.exit(2);
}

const transport = replay ? null : ollamaTransport({ baseUrl: base, model, timeoutMs: 120000 });

/** 一条用例 → 观测量（真跑与回放走同一条路，保证判定器只有一份） */
function observe(item, result) {
  const brief = toBrief(result.model, item.text);
  const withClarify = result.brief;
  const decision = select(catalogue, withClarify);
  const actualRuntime = decision.recipeId === undefined ? undefined : runtimeByRecipe.get(decision.recipeId);
  return {
    schemaValid: true,
    actualRuntime,
    reasonCode: decision.reasonCode,
    fields: {
      seconds: brief.surviveSeconds,
      timerLimit: brief.timerLimit,
      boxes: brief.boxes,
      waves: brief.waves,
      step: brief.step,
    },
    unsupported: withClarify.unsupported,
    clarify: decision.action === 'clarify',
    modelRuntime: result.model.mode,
    modelUnsupported: result.model.unsupported,
    modelClarify: result.model.clarify,
  };
}

const results = [];
let index = 0;
const startedAt = Date.now();
for (const item of cases) {
  index += 1;
  let frozen = null;
  if (replay) {
    const file = `${freezeDir}/${item.id}.json`;
    if (!existsSync(file)) { console.error(`冻结文件缺失：${file}`); process.exit(1); }
    frozen = JSON.parse(readFileSync(file, 'utf8'));
  }
  let observation;
  if (replay) {
    observation = frozen.observation;
  } else {
    try {
      const result = await interpret(transport, item.text);
      observation = observe(item, result);
      if (freeze) {
        mkdirSync(freezeDir, { recursive: true });
        writeFileSync(`${freezeDir}/${item.id}.json`, JSON.stringify({ id: item.id, text: item.text, model, base, modelOutput: result.model, observation }, null, 2) + '\n', 'utf8');
      }
    } catch (error) {
      observation = { schemaValid: false, schemaError: String(error.message).slice(0, 120) };
    }
  }
  const judged = judgeCase(item, observation);
  results.push(judged);
  if (!replay) {
    const mark = judged.pass ? '✔' : '✘';
    const why = judged.failures.map(failure => `${failure.code}:${failure.detail}`).join(' / ');
    console.log(`${String(index).padStart(3)}/${cases.length} ${mark} ${item.id} ${item.text}${judged.pass ? '' : '  ← ' + why}`);
  }
}

const summary = summarizeEval(results);
const verdict = checkEvalGate(summary, gate);
const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
const pct = value => `${(value * 100).toFixed(1)}%`;

// ---- 报告 ----
const lines = [];
lines.push(`# EVAL 报告（${replay ? '离线回放' : '真跑模型'}）`);
lines.push('');
lines.push(`- 模型：\`${model}\`　base：\`${base}\`　日期：${new Date().toISOString().slice(0, 10)}　耗时：${elapsed}s`);
lines.push(`- 用例：${summary.total} 条　通过 **${summary.passed}**（${pct(summary.passRate)}）`);
lines.push(`- schema ${pct(summary.schemaRate)}　族命中 **${pct(summary.familyRate)}**　字段 ${pct(summary.fieldRate)}　澄清/拒答 ${pct(summary.safetyRate)}`);
lines.push('');
lines.push('## 每个玩法族');
lines.push('');
lines.push('| 族 | 命中 | 通过/总数 |');
lines.push('|---|---|---|');
for (const family of summary.byFamily) lines.push(`| ${family.family} | ${pct(family.rate)} | ${family.passed}/${family.total} |`);
lines.push('');
lines.push('## 每个专项桶');
lines.push('');
lines.push('| 桶 | 含义 | 命中 | 通过/总数 |');
lines.push('|---|---|---|---|');
for (const bucket of summary.byBucket) lines.push(`| ${bucket.name} | ${set.buckets[bucket.name] ?? ''} | ${pct(bucket.rate)} | ${bucket.passed}/${bucket.total} |`);
lines.push('');
lines.push('## 混淆矩阵（行=期望族，列=实际族）');
lines.push('');
const actualNames = Array.from(new Set(Object.values(summary.confusion).flatMap(row => Object.keys(row)))).sort();
lines.push(`| 期望 \ 实际 | ${actualNames.join(' | ')} |`);
lines.push(`|---|${actualNames.map(() => '---').join('|')}|`);
for (const [expected, row] of Object.entries(summary.confusion)) {
  lines.push(`| **${expected}** | ${actualNames.map(name => row[name] ?? '').join(' | ')} |`);
}
lines.push('');
if (Object.keys(summary.failureCodes).length > 0) {
  lines.push('## 失败归因');
  lines.push('');
  lines.push('| 归因码 | 次数 | 该改什么 |');
  lines.push('|---|---|---|');
  const advice = {
    schema_invalid: '协议/模型能力', family_mismatch: 'prompt 里的族说明', field_mismatch: '字段描述与示例',
    clarify_missing: '澄清条款', clarify_extra: '澄清条款（太爱反问）', unsupported_missing: '拒答条款', unsupported_extra: '拒答条款（太爱拒答）',
  };
  for (const [code, count] of Object.entries(summary.failureCodes).sort((a, b) => b[1] - a[1])) lines.push(`| ${code} | ${count} | ${advice[code] ?? ''} |`);
  lines.push('');
  lines.push('## 失败用例');
  lines.push('');
  for (const result of results.filter(item => !item.pass)) {
    lines.push(`- \`${result.id}\`（${result.bucket}）${result.text}`);
    for (const failure of result.failures) lines.push(`  - ${failure.code}：${failure.detail}`);
  }
  lines.push('');
}
lines.push('## 门禁');
lines.push('');
lines.push(verdict.ok ? `通过（schema≥${pct(gate.schemaRate)} / 族≥${pct(gate.overallFamilyRate)} / 每族≥${pct(gate.perFamilyRate)} / 拒答≥${pct(gate.decoyRate)} / 澄清≥${pct(gate.vagueRate)}）` : `**未通过**：\n\n${verdict.violations.map(item => '- ' + item).join('\n')}`);

writeFileSync(outPath, JSON.stringify({ model, base, replay, date: new Date().toISOString(), gate, summary, verdict, results }, null, 2) + '\n', 'utf8');
writeFileSync('out/eval-report.md', lines.join('\n') + '\n', 'utf8');

console.log('');
console.log(`通过 ${summary.passed}/${summary.total}（${pct(summary.passRate)}）| 族命中 ${pct(summary.familyRate)} | schema ${pct(summary.schemaRate)}`);
for (const family of summary.byFamily) console.log(`  ${family.family.padEnd(20)} ${pct(family.rate).padStart(6)}  ${family.passed}/${family.total}`);
console.log(verdict.ok ? '门禁：通过' : '门禁：未通过\n  - ' + verdict.violations.join('\n  - '));
console.log(`报告：out/eval-report.md　数据：${outPath}`);
if (!verdict.ok) process.exit(1);
