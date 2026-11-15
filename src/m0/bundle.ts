/**
 * M0 浏览器包：把编译后的 runtime 内联成一个自包含脚本。
 *
 * 设计取舍（必须显式记录）：
 * - 浏览器里跑的是**同一份**编译产物 dist-m0/src/runtime/{runtime,geometry,immutable}.js，
 *   不是重写的第二个引擎；这样 tick 语义、事件形状、终局判定与 Node 完全一致（T4 的 parity 测试会证明）。
 * - `../domain/index.js` 在浏览器侧被替换为最小 shim：`ENTITY_RADII` + `assertDocument` 原样返回，
 *   `validatePlayability` 直接抛错；`DomainError` / `canonicalJson` 由真实 `types.js`、`json.js` 提供。
 *   理由：Document 的校验（Ajv/间距/数量）已在 Node 侧完成，浏览器只做渲染与输入，
 *   不能也不应该再引入一份校验实现（否则就有两份事实）。
 * - 打包不做通用解析：只处理这三个文件的实际 import/export 形态，并在缺失符号时立刻失败。
 */
import { readFileSync } from 'node:fs';
import type { RuntimeVersion } from '../domain/types.js';
import { createHash } from 'node:crypto';

export interface BrowserBundle {
  readonly script: string;
  readonly sourceFiles: readonly { readonly path: string; readonly sha256: string }[];
}
export interface BundleInput {
  /** dist-m0 根目录（含 src/runtime/*.js） */
  readonly distRoot?: string;
  /** 只内联这个玩法族需要的引擎。省略 = 全部内联（预览/画板等与玩法无关的页面用） */
  readonly runtimeVersion?: RuntimeVersion;
}

/**
 * 引擎依赖表：一个文档只需要它自己的那个引擎。
 *
 * 为什么值得裁：8 个引擎全内联时单文件 196KB，而每个游戏只用到其中一个（约 12-20KB）。
 * 裁剪后单文件降到 100KB 以内，同时文件里不再躺着 7 个用不到的引擎。
 * 依赖关系必须显式写下来，不能靠推断——漏一个引擎在浏览器里就是 ReferenceError。
 */
const MODULE_ORDER = ['domainTypes', 'domainJson', 'immutable', 'geometry', 'snapshot', 'save', 'runtime', 'survive', 'parkour', 'defense', 'sokoban', 'breakout', 'maze', 'sequence', 'typing', 'jumpcount'] as const;
type ModuleName = typeof MODULE_ORDER[number];
/** 所有玩法都要的最小集（Document 形状、冻结容器、几何工具） */
// snapshot 必须永远在里面：播放器每次存档/重置都要 snapshotRun，
// 而它原来住在 runtime.js（collect-chase 的引擎）里，裁剪后就跟着没了（T17-06 抓到）。
const ALWAYS_INCLUDED: readonly ModuleName[] = ['domainTypes', 'domainJson', 'immutable', 'geometry', 'snapshot', 'save'];
const ENGINE_MODULES: Readonly<Record<RuntimeVersion, readonly ModuleName[]>> = {
  'collect-chase@1': ['runtime'],
  'survive@1': ['survive'],
  'survive-shooter@1': ['survive'],
  'parkour@1': ['parkour'],
  'defense@1': ['defense'],
  'sokoban@1': ['sokoban'],
  // 迷宫 / 顺序链都复用推箱子的 cellCenter/cellOf：必须一起内联
  'maze@1': ['sokoban', 'maze'],
  'sequence@1': ['sokoban', 'sequence'],
  'typing@1': ['typing'],
  'jumpcount@1': ['jumpcount'],
  'breakout@1': ['breakout'],
};
/** 每个模块必须真的提供了这些符号，否则打包立刻失败（防止"裁掉了却被引用"） */
const REQUIRED_SYMBOLS: Readonly<Record<ModuleName, readonly string[]>> = {
  domainTypes: ['ENTITY_RADII'],
  domainJson: ['canonicalJson'],
  immutable: ['FrozenMap', 'FrozenSet', 'deepFreeze', 'asciiCompare'],
  geometry: ['RuntimeFault', 'relativeSegmentContact', 'finite'],
  snapshot: ['snapshotRun', 'positionsRecord'],
  save: ['encodeSaveCode', 'decodeSaveCode', 'compareScores', 'crc32', 'gameIdOf'],
  runtime: ['createRun', 'stepRun'],
  survive: ['createSurviveRun', 'stepSurvive'],
  parkour: ['createParkourRun', 'stepParkour'],
  defense: ['createDefenseRun', 'stepDefense'],
  sokoban: ['createSokobanRun', 'stepSokoban', 'cellCenter', 'cellOf'],
  breakout: ['createBreakoutRun', 'stepBreakout'],
  maze: ['createMazeRun', 'stepMaze'],
  sequence: ['createSequenceRun', 'stepSequence'],
  typing: ['createTypingRun', 'stepTyping', 'typingKeyOf'],
  jumpcount: ['createJumpcountRun', 'stepJumpcount'],
};
/** 某个玩法族需要的模块列表（按固定顺序，保证字节可复现） */
export function bundleModules(runtimeVersion?: RuntimeVersion): readonly ModuleName[] {
  const needed = new Set<ModuleName>(ALWAYS_INCLUDED);
  const engines = runtimeVersion === undefined ? MODULE_ORDER : ENGINE_MODULES[runtimeVersion];
  if (runtimeVersion !== undefined && engines === undefined) {
    throw new Error(`E_BUNDLE_UNKNOWN_RUNTIME ${String(runtimeVersion)}`);
  }
  for (const name of engines) needed.add(name);
  return MODULE_ORDER.filter(name => needed.has(name));
}

const DOMAIN_SHIM = [
  '// ---- domain shim（浏览器不跑 Ajv：Document 已在 Node 侧校验）----',
  '// canonicalJson 来自真实编译产物，播放器用它比对内嵌文档是否被改动。',
  'const ENTITY_RADII = Object.freeze({ player: 12, guard: 14, normal: 10, high: 10 });',
  'function assertDocument(document) { return document; }',
  'function validatePlayability() { throw new Error("E_BROWSER_VALIDATION"); }',
].join('\n');

function stripModuleSyntax(source: string, file: string): string {
  const output: string[] = [];
  for (const line of source.split('\n')) {
    // 所有文件在同一个闭包里按依赖顺序拼接，import 一律剥掉
    if (/^import\s/.test(line)) continue;
    output.push(line.replace(/^\/\/# sourceMappingURL=.*$/, '')
      .replace(/^export\s+(const|let|function|class|async function)/, '$1')
      .replace(/^export\s+\{[^}]*\}(\s*from\s*'[^']*')?;?\s*$/, '')
      .replace(/^export\s+default\s+/, ''));
  }
  const result = output.join('\n');
  if (/^import\s/m.test(result) || /^export\s/m.test(result)) {
    throw new Error(`E_BUNDLE_MODULE_SYNTAX ${file}: 未处理的 import/export`);
  }
  return result;
}
function sha256(text: string): string { return createHash('sha256').update(text, 'utf8').digest('hex'); }

/** 生成浏览器脚本：只内联目标玩法族需要的引擎（顺序固定，保证字节级确定性）。 */
export function buildBrowserBundle(input: BundleInput = {}): BrowserBundle {
  const distRoot = input.distRoot ?? 'dist-m0';
  const read = (relative: string): { path: string; text: string; sha256: string } => {
    const path = `${distRoot}/src/runtime/${relative}`;
    const text = readFileSync(path, 'utf8');
    return { path, text, sha256: sha256(text) };
  };
  const modules = bundleModules(input.runtimeVersion);
  const files: Record<ModuleName, { path: string; text: string; sha256: string }> = {
    domainTypes: { path: `${distRoot}/src/domain/types.js`, text: readFileSync(`${distRoot}/src/domain/types.js`, 'utf8'), sha256: '' },
    domainJson: { path: `${distRoot}/src/domain/json.js`, text: readFileSync(`${distRoot}/src/domain/json.js`, 'utf8'), sha256: '' },
    immutable: read('immutable.js'),
    geometry: read('geometry.js'),
    snapshot: read('snapshot.js'),
    save: read('save.js'),
    runtime: read('runtime.js'),
    survive: read('survive.js'),
    parkour: read('parkour.js'),
    defense: read('defense.js'),
    sokoban: read('sokoban.js'),
    breakout: read('breakout.js'),
    maze: read('maze.js'),
    sequence: read('sequence.js'),
    typing: read('typing.js'),
    jumpcount: read('jumpcount.js'),
  };
  const parts: string[] = [
    `// Nodon M0 单文件播放器：运行时为同一份编译产物（本次内联 ${modules.join(' + ')}）`,
    "'use strict';",
  ];
  for (const name of modules) {
    if (name === 'domainTypes') { parts.push(stripModuleSyntax(files.domainTypes.text, files.domainTypes.path)); continue; }
    if (name === 'domainJson') { parts.push(stripModuleSyntax(files.domainJson.text, files.domainJson.path), DOMAIN_SHIM); continue; }
    parts.push(stripModuleSyntax(files[name].text, files[name].path));
  }
  const joined = parts.join(String.fromCharCode(10));
  for (const name of modules) {
    for (const symbol of REQUIRED_SYMBOLS[name]) {
      if (!new RegExp('(function|class|const)\\s+' + symbol + '\\b').test(joined)) {
        throw new Error(`E_BUNDLE_SYMBOL ${name}.${symbol}`);
      }
    }
  }
  return {
    script: joined,
    // 只列出**真正内联**的文件：T4-14 用它核对裁剪结果，漏列/多列都会红
    sourceFiles: modules.map(name => ({ path: files[name].path, sha256: `sha256:${sha256(files[name].text)}` })),
  };
}

export function bundleHash(bundle: BrowserBundle): string { return `sha256:${sha256(bundle.script)}`; }
