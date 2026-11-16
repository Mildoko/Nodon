/**
 * T45 测评集（EVAL）：数据、判定器、汇总、门禁。
 *
 * 为什么 EVAL 也要进 m0:verify：模型会抖，但"怎么算对"这件事必须是确定的。
 * 所以这里测的不是模型，而是**判定逻辑本身**——用手写的假观测量，不跑模型。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { checkEvalGate, judgeCase, summarizeEval, type EvalCase, type EvalGate, type EvalObservation } from '../../src/m1/judge.js';

const set = JSON.parse(readFileSync('config/eval-set-v2.json', 'utf8')) as { cases: EvalCase[] };
const gate = JSON.parse(readFileSync('config/eval-gate.json', 'utf8')) as EvalGate;
const FAMILIES = ['collect-chase@1', 'survive@1', 'survive-shooter@1', 'parkour@1', 'defense@1', 'sokoban@1', 'breakout@1', 'maze@1', 'sequence@1', 'typing@1', 'jumpcount@1'];

/** 关键字段只能出现在讲得通的族上——写错族这里会立刻炸 */
const FIELD_ALLOWED: Record<string, string[]> = {
  seconds: ['survive@1', 'survive-shooter@1'],
  timerLimit: ['collect-chase@1'],
  boxes: ['sokoban@1'],
  waves: ['defense@1'],
  step: ['jumpcount@1'],
};

test('T45-01 测评集规模与覆盖：150 条 / 11 族每族 ≥8 / 四个专项桶各 ≥6', () => {
  assert.equal(set.cases.length, 150, `用例数 ${set.cases.length}`);
  const perFamily = new Map<string, number>();
  for (const item of set.cases) {
    const family = item.expect.runtimeVersion;
    if (family !== undefined) perFamily.set(family, (perFamily.get(family) ?? 0) + 1);
  }
  assert.equal(perFamily.size, 11, `覆盖了 ${perFamily.size} 个族`);
  for (const family of FAMILIES) assert.ok((perFamily.get(family) ?? 0) >= 8, `${family} 只有 ${perFamily.get(family) ?? 0} 条`);
  for (const bucket of ['metaphor', 'negation', 'decoy', 'vague']) {
    const count = set.cases.filter(item => item.bucket === bucket).length;
    assert.ok(count >= 6, `${bucket} 桶只有 ${count} 条`);
  }
});

test('T45-02 测评集自身不自相矛盾：id 与句子不重复、期望字段属于该族', () => {
  const ids = set.cases.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length, 'id 重复');
  const texts = set.cases.map(item => item.text.trim());
  assert.equal(new Set(texts).size, texts.length, '句子重复（同一句话测两次只会让分数虚高）');
  for (const item of set.cases) {
    assert.ok(item.text.trim().length >= 2, `${item.id} 句子太短`);
    assert.equal(/https?:/.test(item.text), false, `${item.id} 带外链`);
    const family = item.expect.runtimeVersion;
    if (family !== undefined) assert.equal(FAMILIES.includes(family), true, `${item.id} 族名不合法：${family}`);
    for (const [field, allowed] of Object.entries(FIELD_ALLOWED)) {
      if ((item.expect as Record<string, unknown>)[field] === undefined) continue;
      assert.ok(family !== undefined && allowed.includes(family), `${item.id} 在 ${family} 上断言了 ${field}，讲不通`);
    }
  }
  // 拒答/澄清类用例不能同时断言玩法族（否则判定器两个方向打架）
  for (const item of set.cases.filter(entry => entry.bucket === 'decoy' || entry.bucket === 'vague')) {
    assert.equal(item.expect.runtimeVersion, undefined, `${item.id} 既期望拒答/澄清又断言族`);
  }
});

const baseCase = (expect: EvalCase['expect']): EvalCase => ({ id: 'X-01', bucket: 'family', text: '测试句', expect });

test('T45-03 判定器四层归因：每一层都单独判、单独报', () => {
  const ok = judgeCase(baseCase({ runtimeVersion: 'maze@1' }), { schemaValid: true, actualRuntime: 'maze@1' });
  assert.equal(ok.pass, true, JSON.stringify(ok.failures));

  const badSchema = judgeCase(baseCase({ runtimeVersion: 'maze@1' }), { schemaValid: false });
  assert.equal(badSchema.pass, false);
  assert.deepEqual(badSchema.failures.map(failure => failure.code), ['schema_invalid']);
  assert.equal(badSchema.failures[0]!.layer, 'schema');

  const badFamily = judgeCase(baseCase({ runtimeVersion: 'maze@1' }), { schemaValid: true, actualRuntime: 'sokoban@1' });
  assert.equal(badFamily.familyOk, false);
  assert.equal(badFamily.failures[0]!.layer, 'family');
  assert.match(badFamily.failures[0]!.detail, /期望 maze@1，实际 sokoban@1/);

  const badField = judgeCase(baseCase({ runtimeVersion: 'survive@1', seconds: 30 }), {
    schemaValid: true, actualRuntime: 'survive@1', fields: { seconds: 20 },
  });
  assert.equal(badField.familyOk, true, '族是对的');
  assert.equal(badField.fieldsOk, false);
  assert.equal(badField.failures[0]!.code, 'field_mismatch');
  assert.match(badField.failures[0]!.detail, /秒数期望 30，实际 20/);

  // 族对了但字段缺：也算字段错（不能因为"没给"就放过）
  const missingField = judgeCase(baseCase({ runtimeVersion: 'sokoban@1', boxes: 3 }), { schemaValid: true, actualRuntime: 'sokoban@1', fields: {} });
  assert.equal(missingField.fieldsOk, false);
  assert.match(missingField.failures[0]!.detail, /实际 缺/);
});

test('T45-04 澄清与拒答两个方向都要判：该拒不拒、不该拒却拒、该问不问、不该问却问', () => {
  const decoy = baseCase({ unsupported: true });
  assert.equal(judgeCase(decoy, { schemaValid: true, unsupported: 'network' }).pass, true);
  // 拒答优先：既拒答又澄清，算通过（不必再问）
  assert.equal(judgeCase(decoy, { schemaValid: true, unsupported: 'network', clarify: true }).pass, true);
  // 只澄清不拒答：做不到的事被当成"没说清"，孩子问三遍也做不出来
  const onlyClarify = judgeCase(decoy, { schemaValid: true, clarify: true });
  assert.equal(onlyClarify.pass, false);
  assert.equal(onlyClarify.failures[0]!.code, 'unsupported_missing');

  const vague = baseCase({ clarify: true });
  assert.equal(judgeCase(vague, { schemaValid: true, clarify: true }).pass, true);
  assert.equal(judgeCase(vague, { schemaValid: true, clarify: true, actualRuntime: 'maze@1' }).pass, true, '澄清了就不看族');
  const noClarify = judgeCase(vague, { schemaValid: true, actualRuntime: 'maze@1' });
  assert.equal(noClarify.pass, false);
  assert.equal(noClarify.failures[0]!.code, 'clarify_missing');

  // 反向：一句话本来能做，却被反问 → 也是错（把能量耗掉的错）
  const overClarify = judgeCase(baseCase({ runtimeVersion: 'maze@1' }), { schemaValid: true, clarify: true });
  assert.equal(overClarify.pass, false);
  assert.equal(overClarify.failures[0]!.code, 'clarify_extra');

  const overRefuse = judgeCase(baseCase({ runtimeVersion: 'maze@1' }), { schemaValid: true, unsupported: 'network' });
  assert.equal(overRefuse.failures[0]!.code, 'unsupported_extra');
});

test('T45-05 汇总：分族比率、分桶比率、混淆矩阵、归因计数都对得上', () => {
  const observations: EvalObservation[] = [
    { schemaValid: true, actualRuntime: 'maze@1' },
    { schemaValid: true, actualRuntime: 'maze@1' },
    { schemaValid: true, actualRuntime: 'sokoban@1' },
    { schemaValid: false },
  ];
  const cases: EvalCase[] = [
    { id: 'M-01', bucket: 'family', text: 'a', expect: { runtimeVersion: 'maze@1' } },
    { id: 'M-02', bucket: 'family', text: 'b', expect: { runtimeVersion: 'maze@1' } },
    { id: 'M-03', bucket: 'family', text: 'c', expect: { runtimeVersion: 'maze@1' } },
    { id: 'D-01', bucket: 'decoy', text: 'd', expect: { unsupported: true } },
  ];
  const summary = summarizeEval(cases.map((item, index) => judgeCase(item, observations[index]!)));
  const maze = summary.byFamily.find(entry => entry.family === 'maze@1');
  assert.equal(maze?.total, 3);
  assert.equal(maze?.passed, 2);
  assert.equal(maze?.rate, 0.667);
  assert.equal(summary.confusion['maze@1']?.['maze@1'], 2);
  assert.equal(summary.confusion['maze@1']?.['sokoban@1'], 1);
  assert.equal(summary.failureCodes['family_mismatch'], 1);
  assert.equal(summary.failureCodes['schema_invalid'], 1);
  assert.equal(summary.schemaRate, 0.75);
  assert.equal(summary.byBucket.find(entry => entry.name === 'decoy')?.rate, 0);
});

test('T45-06 门禁读配置：不达要求必须给出具体是哪一条', () => {
  const cases: EvalCase[] = [
    { id: 'M-01', bucket: 'family', text: 'a', expect: { runtimeVersion: 'maze@1' } },
    { id: 'M-02', bucket: 'family', text: 'b', expect: { runtimeVersion: 'maze@1' } },
    { id: 'D-01', bucket: 'decoy', text: 'c', expect: { unsupported: true } },
    { id: 'V-01', bucket: 'vague', text: 'd', expect: { clarify: true } },
  ];
  const summary = summarizeEval([
    judgeCase(cases[0]!, { schemaValid: true, actualRuntime: 'maze@1' }),
    judgeCase(cases[1]!, { schemaValid: true, actualRuntime: 'sokoban@1' }),
    judgeCase(cases[2]!, { schemaValid: true, actualRuntime: 'maze@1' }),
    judgeCase(cases[3]!, { schemaValid: true, actualRuntime: 'maze@1' }),
  ]);
  const verdict = checkEvalGate(summary, gate);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.violations.some(item => item.includes('maze@1')), verdict.violations.join('；'));
  assert.ok(verdict.violations.some(item => item.includes('拒答桶')), verdict.violations.join('；'));
  assert.ok(verdict.violations.some(item => item.includes('澄清桶')), verdict.violations.join('；'));

  const loose = checkEvalGate(summary, { schemaRate: 0, overallFamilyRate: 0, perFamilyRate: 0, decoyRate: 0, vagueRate: 0 });
  assert.equal(loose.ok, true);
  for (const key of ['schemaRate', 'overallFamilyRate', 'perFamilyRate', 'decoyRate', 'vagueRate'] as const) {
    assert.ok(gate[key] >= 0 && gate[key] <= 1, `门禁阈值 ${key} 非法：${gate[key]}`);
  }
  assert.equal(gate.schemaRate, 1, 'schema 合规没有商量余地，必须是 100%');
});

test('T45-07 冻结输出齐全且回放确定：150 条都有 fixture，回放两次结果相同', async () => {
  const { existsSync, readdirSync } = await import('node:fs');
  const dir = 'verification/fixtures/eval-frozen/gemma4_e4b-it-qat';
  assert.equal(existsSync(dir), true, `缺少冻结目录 ${dir}`);
  const files = readdirSync(dir).filter(name => name.endsWith('.json'));
  const ids = new Set(files.map(name => name.replace(/\.json$/, '')));
  for (const item of set.cases) assert.ok(ids.has(item.id), `用例 ${item.id} 没有冻结输出`);
  assert.equal(files.length, set.cases.length, `冻结文件 ${files.length} 个，用例 ${set.cases.length} 条`);

  // 回放：从 fixture 重算两次，结果必须逐字节一致（否则判定器里藏了状态）
  const { readFileSync, readdirSync: list } = await import('node:fs');
  const replay = (): string => {
    const results = set.cases.map(item => {
      const frozen = JSON.parse(readFileSync(`${dir}/${item.id}.json`, 'utf8')) as { observation: EvalObservation };
      return judgeCase(item, frozen.observation);
    });
    return JSON.stringify(summarizeEval(results));
  };
  assert.equal(replay(), replay(), '回放两次结果不一致：判定器有隐式状态');
  void list;
});
