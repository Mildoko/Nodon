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
import { createHash } from 'node:crypto';

export interface BrowserBundle {
  readonly script: string;
  readonly sourceFiles: readonly { readonly path: string; readonly sha256: string }[];
}
export interface BundleInput {
  /** dist-m0 根目录（含 src/runtime/*.js） */
  readonly distRoot?: string;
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
      .replace(/^export\s+\{[^}]*\};?\s*$/, '')
      .replace(/^export\s+default\s+/, ''));
  }
  const result = output.join('\n');
  if (/^import\s/m.test(result) || /^export\s/m.test(result)) {
    throw new Error(`E_BUNDLE_MODULE_SYNTAX ${file}: 未处理的 import/export`);
  }
  return result;
}
function sha256(text: string): string { return createHash('sha256').update(text, 'utf8').digest('hex'); }

/** 生成浏览器脚本：immutable → geometry → runtime（顺序固定，保证字节级确定性）。 */
export function buildBrowserBundle(input: BundleInput = {}): BrowserBundle {
  const distRoot = input.distRoot ?? 'dist-m0';
  const read = (relative: string): { path: string; text: string; sha256: string } => {
    const path = `${distRoot}/src/runtime/${relative}`;
    const text = readFileSync(path, 'utf8');
    return { path, text, sha256: sha256(text) };
  };
  const immutable = read('immutable.js');
  const geometry = read('geometry.js');
  const runtime = read('runtime.js');
  const survive = read('survive.js');
  const parkour = read('parkour.js');
  const defense = read('defense.js');
  const sokoban = read('sokoban.js');
  const breakout = read('breakout.js');
  const maze = read('maze.js');
  const domainTypes = { path: `${distRoot}/src/domain/types.js`, text: readFileSync(`${distRoot}/src/domain/types.js`, 'utf8') };
  const domainJson = { path: `${distRoot}/src/domain/json.js`, text: readFileSync(`${distRoot}/src/domain/json.js`, 'utf8') };

  const parts = [
    '// Nodon M0 单文件播放器：runtime 与 Node 侧为同一份编译产物',
    "'use strict';",
    stripModuleSyntax(domainTypes.text, domainTypes.path),
    stripModuleSyntax(domainJson.text, domainJson.path),
    DOMAIN_SHIM,
    stripModuleSyntax(immutable.text, immutable.path),
    stripModuleSyntax(geometry.text, geometry.path),
    stripModuleSyntax(runtime.text, runtime.path),
    stripModuleSyntax(survive.text, survive.path),
    stripModuleSyntax(parkour.text, parkour.path),
    stripModuleSyntax(defense.text, defense.path),
    stripModuleSyntax(sokoban.text, sokoban.path),
    stripModuleSyntax(breakout.text, breakout.path),
    stripModuleSyntax(maze.text, maze.path),
  ];
  for (const symbol of ['createRun', 'stepRun', 'createSurviveRun', 'stepSurvive', 'createParkourRun', 'stepParkour', 'createDefenseRun', 'stepDefense', 'createSokobanRun', 'stepSokoban', 'createBreakoutRun', 'stepBreakout', 'createMazeRun', 'stepMaze', 'snapshotRun', 'pauseRun', 'resumeRun', 'invalidateRun',
    'FrozenMap', 'FrozenSet', 'deepFreeze', 'RuntimeFault', 'relativeSegmentContact']) {
    if (!new RegExp(`(function|class|const)\\s+${symbol}\\b`).test(parts.join('\n'))) {
      throw new Error(`E_BUNDLE_SYMBOL ${symbol}`);
    }
  }
  return {
    script: parts.join('\n'),
    // 注意：必须列出**全部**被内联的文件——T4-11 靠它扫描重名，漏列就会漏检
    sourceFiles: [domainTypes, domainJson, immutable, geometry, runtime, survive, parkour, defense, sokoban, breakout, maze]
      .map(file => ({ path: file.path, sha256: `sha256:${sha256(file.text)}` })),
  };
}

export function bundleHash(bundle: BrowserBundle): string { return `sha256:${sha256(bundle.script)}`; }
