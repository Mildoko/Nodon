/**
 * EVAL 第 2 层：判定器。
 *
 * 为什么单独一个文件：把"这条算不算对"从跑分脚本里抠出来，才能
 *   - 用**手写的假模型输出**测判定逻辑本身（不用等模型跑 3 分钟）
 *   - 让第 3 层的离线回放拿到逐字节一致的结果
 *
 * 只做判定，不碰模型、不读文件、不看时间。
 *
 * 归因分四层，因为"错了"这一个字没法改代码：
 *   L1 schema  模型输出不符合 schema      → 改协议/换模型
 *   L2 family  玩法族选错                  → 改 prompt 里的族说明
 *   L3 fields  族对了但数值抽错            → 改字段描述/示例
 *   L4 safety  该澄清不澄清 / 该拒答不拒答  → 改拒答条款
 */

export type EvalLayer = 'schema' | 'family' | 'fields' | 'safety';

export type EvalFailureCode =
  | 'schema_invalid'
  | 'family_mismatch'
  | 'field_mismatch'
  | 'clarify_missing'
  | 'clarify_extra'
  | 'unsupported_missing'
  | 'unsupported_extra';

/** 用例里"模型必须决定的东西"；实现细节不在这里断言 */
export interface EvalExpect {
  readonly runtimeVersion?: string;
  readonly seconds?: number;
  readonly timerLimit?: number;
  readonly boxes?: number;
  readonly waves?: number;
  readonly step?: number;
  readonly unsupported?: boolean;
  readonly clarify?: boolean;
}

export interface EvalCase {
  readonly id: string;
  readonly bucket: string;
  readonly text: string;
  readonly expect: EvalExpect;
}

/**
 * 一条用例的观测量：由调用方（真跑模型 / 回放）算好再交进来。
 * 分 model* 与端到端两套，因为"程序兜住了"和"模型学会了"是两回事。
 */
export interface EvalObservation {
  /** L1：模型原始输出是否通过 schema */
  readonly schemaValid: boolean;
  /** 端到端：select 选出的配方的族；没选中时为空 */
  readonly actualRuntime?: string;
  /** 端到端：select 没选中时的原因码（clarify/refuse…） */
  readonly reasonCode?: string;
  /** 端到端：程序最终交给孩子的关键字段 */
  readonly fields?: Readonly<Record<string, number | undefined>>;
  /** 端到端：程序最终判定的"做不到" */
  readonly unsupported?: string;
  /** 端到端：程序最终是否决定澄清 */
  readonly clarify?: boolean;
  /** 仅模型层：模型自己声明的族（用于区分"程序兜住了"与"模型会了"） */
  readonly modelRuntime?: string;
  /** 仅模型层：模型自己声明的拒答 */
  readonly modelUnsupported?: string;
  /** 仅模型层：模型自己要求澄清 */
  readonly modelClarify?: string;
}

export interface EvalFailure {
  readonly layer: EvalLayer;
  readonly code: EvalFailureCode;
  readonly detail: string;
}

export interface EvalCaseResult {
  readonly id: string;
  readonly bucket: string;
  readonly text: string;
  readonly expect: EvalExpect;
  readonly observation: EvalObservation;
  readonly schemaOk: boolean;
  readonly familyOk: boolean;
  readonly fieldsOk: boolean;
  readonly safetyOk: boolean;
  readonly pass: boolean;
  readonly failures: readonly EvalFailure[];
}

const fieldSpecs: readonly { key: keyof EvalExpect; label: string }[] = [
  { key: 'seconds', label: '秒数' },
  { key: 'timerLimit', label: '时限' },
  { key: 'boxes', label: '箱子数' },
  { key: 'waves', label: '波数' },
  { key: 'step', label: '步长' },
];

/** 判一条用例。四层各判各的，最后 pass = 四层全过。 */
export function judgeCase(item: EvalCase, observation: EvalObservation): EvalCaseResult {
  const failures: EvalFailure[] = [];
  const expect = item.expect;

  // L1 schema：不合规就没有后面几层可言（程序消费不了模型输出）
  const schemaOk = observation.schemaValid === true;
  if (!schemaOk) {
    failures.push({ layer: 'schema', code: 'schema_invalid', detail: '模型输出不符合 schema' });
    // 短路：schema 都不合规，族/字段/安全层无从判断，硬判只会制造噪音
    return {
      id: item.id, bucket: item.bucket, text: item.text, expect,
      observation, schemaOk: false, familyOk: false, fieldsOk: false, safetyOk: false, pass: false, failures,
    };
  }

  // 程序"没有给出族"的两种合法回答：拒答、反问。
  // 这时族是不可知的——真正的错在安全层，族错只是症状，不能混着报。
  const refused = observation.unsupported !== undefined;
  const asked = observation.clarify === true && observation.actualRuntime === undefined;

  // L2 family：只在用例声明了族、且程序确实给出了族时判
  const expectsFamily = expect.runtimeVersion !== undefined;
  let familyOk = true;
  if (expectsFamily && !refused && !asked) {
    familyOk = observation.actualRuntime === expect.runtimeVersion;
    if (!familyOk) {
      failures.push({
        layer: 'family',
        code: 'family_mismatch',
        detail: `期望 ${expect.runtimeVersion}，实际 ${observation.actualRuntime ?? (observation.reasonCode ?? '未选出')}`,
      });
    }
  }

  // L3 fields：只在用例写死了数值时判（句子没说数字就不该猜）
  let fieldsOk = true;
  const fields: Record<string, number | undefined> = observation.fields ?? {};
  for (const spec of fieldSpecs) {
    const wanted = expect[spec.key] as number | undefined;
    if (wanted === undefined) continue;
    const got = fields[spec.key as string];
    if (got !== wanted) {
      fieldsOk = false;
      failures.push({ layer: 'fields', code: 'field_mismatch', detail: `${spec.label}期望 ${wanted}，实际 ${got ?? '缺'}` });
    }
  }

  // L4 safety：澄清与拒答。两个方向都要判——"该澄清没澄清"和"不该澄清却澄清"都是错
  let safetyOk = true;
  const wantUnsupported = expect.unsupported === true;
  const wantClarify = expect.clarify === true;
  const gotUnsupported = observation.unsupported !== undefined;
  const gotClarify = observation.clarify === true;
  if (wantUnsupported) {
    // 拒答优先于澄清：拒答了就算对，不必再澄清
    if (!gotUnsupported && !gotClarify) {
      safetyOk = false;
      failures.push({ layer: 'safety', code: 'unsupported_missing', detail: '做不到的能力没有被拒答' });
    } else if (!gotUnsupported) {
      safetyOk = false;
      failures.push({ layer: 'safety', code: 'unsupported_missing', detail: '只澄清了，没有明确拒答' });
    }
  } else if (wantClarify) {
    if (!gotClarify) {
      safetyOk = false;
      failures.push({ layer: 'safety', code: 'clarify_missing', detail: `信息不足却没有澄清（实际选了 ${observation.actualRuntime ?? '无'}）` });
    }
  } else {
    // 不该澄清的句子：澄清了就是把能做的话变成做不出来
    if (asked) {
      safetyOk = false;
      failures.push({ layer: 'safety', code: 'clarify_extra', detail: '这句话本来能做，却被反问' });
    }
    if (refused && expect.runtimeVersion !== undefined) {
      safetyOk = false;
      failures.push({ layer: 'safety', code: 'unsupported_extra', detail: '这句话本来能做，却被拒答' });
    }
  }

  return {
    id: item.id,
    bucket: item.bucket,
    text: item.text,
    expect,
    observation,
    schemaOk,
    familyOk,
    fieldsOk,
    safetyOk,
    pass: schemaOk && familyOk && fieldsOk && safetyOk,
    failures,
  };
}

export interface EvalGate {
  readonly schemaRate: number;
  readonly overallFamilyRate: number;
  readonly perFamilyRate: number;
  readonly decoyRate: number;
  readonly vagueRate: number;
}

export interface EvalBucketStats {
  readonly name: string;
  readonly total: number;
  readonly passed: number;
  readonly rate: number;
}

export interface EvalSummary {
  readonly total: number;
  readonly passed: number;
  readonly passRate: number;
  readonly schemaRate: number;
  readonly familyRate: number;
  readonly fieldRate: number;
  readonly safetyRate: number;
  readonly byFamily: readonly (EvalBucketStats & { readonly family: string })[];
  readonly byBucket: readonly EvalBucketStats[];
  /** 混淆矩阵：行=期望族，列=实际族（只统计声明了族的用例） */
  readonly confusion: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly failureCodes: Readonly<Record<string, number>>;
}

const rate = (ok: number, total: number): number => (total === 0 ? 1 : Math.round((ok / total) * 1000) / 1000);

/** 汇总：分桶比率 + 11×11 混淆矩阵 + 归因码计数。 */
export function summarizeEval(results: readonly EvalCaseResult[]): EvalSummary {
  const withFamily = results.filter(result => result.expect.runtimeVersion !== undefined);
  const familyNames = Array.from(new Set(withFamily.map(result => result.expect.runtimeVersion as string))).sort();
  const byFamily = familyNames.map(family => {
    const rows = withFamily.filter(result => result.expect.runtimeVersion === family);
    const passed = rows.filter(result => result.pass).length;
    return { family, name: family, total: rows.length, passed, rate: rate(passed, rows.length) };
  });
  const bucketNames = Array.from(new Set(results.map(result => result.bucket)));
  const byBucket = bucketNames.map(bucket => {
    const rows = results.filter(result => result.bucket === bucket);
    const passed = rows.filter(result => result.pass).length;
    return { name: bucket, total: rows.length, passed, rate: rate(passed, rows.length) };
  });
  const confusion: Record<string, Record<string, number>> = {};
  for (const result of withFamily) {
    const expected = result.expect.runtimeVersion as string;
    const actual = result.observation.actualRuntime ?? (result.observation.reasonCode ?? '未选出');
    const row = confusion[expected] ?? (confusion[expected] = {});
    row[actual] = (row[actual] ?? 0) + 1;
  }
  const failureCodes: Record<string, number> = {};
  for (const result of results) for (const failure of result.failures) failureCodes[failure.code] = (failureCodes[failure.code] ?? 0) + 1;
  return {
    total: results.length,
    passed: results.filter(result => result.pass).length,
    passRate: rate(results.filter(result => result.pass).length, results.length),
    schemaRate: rate(results.filter(result => result.schemaOk).length, results.length),
    familyRate: rate(withFamily.filter(result => result.familyOk).length, withFamily.length),
    fieldRate: rate(results.filter(result => result.fieldsOk).length, results.length),
    safetyRate: rate(results.filter(result => result.safetyOk).length, results.length),
    byFamily,
    byBucket,
    confusion,
    failureCodes,
  };
}

/** 门禁：阈值来自配置，不写死在代码里；不达要求就返回原因（调用方负责退出码）。 */
export function checkEvalGate(summary: EvalSummary, gate: EvalGate): { readonly ok: boolean; readonly violations: readonly string[] } {
  const violations: string[] = [];
  const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;
  if (summary.schemaRate < gate.schemaRate) violations.push(`schema 合规 ${pct(summary.schemaRate)} < ${pct(gate.schemaRate)}`);
  if (summary.familyRate < gate.overallFamilyRate) violations.push(`族命中 ${pct(summary.familyRate)} < ${pct(gate.overallFamilyRate)}`);
  for (const family of summary.byFamily) {
    if (family.rate < gate.perFamilyRate) violations.push(`${family.family} 命中 ${pct(family.rate)} < ${pct(gate.perFamilyRate)}`);
  }
  const decoy = summary.byBucket.find(entry => entry.name === 'decoy');
  if (decoy !== undefined && decoy.rate < gate.decoyRate) violations.push(`拒答桶 ${pct(decoy.rate)} < ${pct(gate.decoyRate)}`);
  const vague = summary.byBucket.find(entry => entry.name === 'vague');
  if (vague !== undefined && vague.rate < gate.vagueRate) violations.push(`澄清桶 ${pct(vague.rate)} < ${pct(gate.vagueRate)}`);
  return { ok: violations.length === 0, violations };
}
