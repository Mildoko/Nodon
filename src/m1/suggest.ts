/**
 * 澄清时给 2–3 个"能做的选项"。
 *
 * 为什么需要：现在的澄清只是把孩子挡在外面（"没能生成：clarify/low_information"）。
 * 对 8 岁孩子来说，那不是提问，是死路。改成给出几条**点一下就能做出来**的句子。
 *
 * 三条不能破的规矩：
 *   1. 选项来自**程序**（配方库），不是模型自由发挥——模型碰不到作品
 *   2. 每个选项都必须真的能生成（T46 用 toBrief+select 逐条验证，不跑模型）
 *   3. 同样的输入给同样的选项（用文本哈希轮转，不用 Math.random）
 *
 * 用法边界（很重要）：选项是**兜底**，不是**代替**。
 * "打字母游戏"根本不模糊——我们有打字游戏，只是以前模型说不出这个族。
 * 那种情况要修表达（协议里加族），不能引导孩子去玩打砖块。
 * 选项只用于"真的没说清"（vague / low_information / contradiction）。
 */

export interface Suggestion {
  /** 按钮上的中文名（玩法族） */
  readonly label: string;
  /** 点一下填进输入框的完整句子——必须是能生成的一句话 */
  readonly text: string;
  /** 这句句子对应的玩法族（供测试验证"不是空头支票"） */
  readonly mode: string;
}

interface SuggestionSeed extends Suggestion {
  /** 这句话里出现的词；孩子已经说了这个词就不再推荐（避免推荐"你已经说过的东西"） */
  readonly hint: RegExp;
}

const SEEDS: readonly SuggestionSeed[] = [
  { label: '收集得分', text: '收集十颗糖果就过关', mode: 'collect', hint: /收集|糖果|金币|宝石/ },
  { label: '躲开追兵', text: '躲开守卫，坚持三十秒', mode: 'survive', hint: /躲|生存|追/ },
  { label: '跳跃闯关', text: '跳过障碍到达终点', mode: 'parkour', hint: /跳|跑酷|平台/ },
  { label: '迷宫找路', text: '在迷宫里找到出口', mode: 'maze', hint: /迷宫|走迷/ },
  { label: '推箱子', text: '推箱子，把箱子推到目标点', mode: 'sokoban', hint: /推箱|箱子/ },
  { label: '打砖块', text: '打砖块，用小球打掉所有砖', mode: 'breakout', hint: /砖|弹球/ },
  { label: '躲子弹反击', text: '躲避子弹，坚持四十五秒', mode: 'shooter', hint: /枪|子弹|射击/ },
  { label: '守基地', text: '守住基地，别让敌人进来', mode: 'defense', hint: /守|基地|保卫/ },
  { label: '打字', text: '打字母游戏', mode: 'typing', hint: /打字|拼音|字母|单词/ },
  { label: '按顺序走', text: '按顺序踩格子', mode: 'sequence', hint: /顺序|依次/ },
  { label: '数轴跳', text: '数轴上跳格子做加法', mode: 'jumpcount', hint: /数轴|加法|除法/ },
];

/** 文本哈希（FNV-1a）：只用于"从哪个选项开始轮转"，不是安全哈希 */
function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * 给 2–3 个选项。
 * 优先推荐"孩子没提过的族"——他刚说了"糖果"，就不该再推荐收集。
 */
export function suggestOptions(text: string, limit = 3): readonly Suggestion[] {
  const said = String(text ?? '');
  const fresh = SEEDS.filter(seed => !seed.hint.test(said));
  const pool = fresh.length >= limit ? fresh : SEEDS;
  const start = pool.length === 0 ? 0 : hashOf(said) % pool.length;
  const picked: Suggestion[] = [];
  for (let offset = 0; offset < pool.length && picked.length < limit; offset += 1) {
    const seed = pool[(start + offset) % pool.length]!;
    picked.push({ label: seed.label, text: seed.text, mode: seed.mode });
  }
  return picked;
}
