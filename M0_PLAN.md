# Nodon M0：可执行可验收的最小开发计划

> 依据：设计库 `AI游戏创作平台-Nodon` 的 `19_生成定位审查` / `20-21 v3.1生成主线` / `22 玩法配方库`。
> 唯一原则：**验收人必须是脚本，不是评审文档。** 本计划不产出任何新的评审包。
> 时间盒：10 个工作日。版本：M0-rev.1。

---

## 0. M0 唯一目标（一句话，可判定）

> 输入一句中文需求，输出**一个单文件 HTML**，双击能玩到终局；同一输入永远产出同一份文件（字节级可复现）。

验收判据（脚本判，人工不参与）：

```bash
npm run m0:verify        # 退出码 0 = 通过（= m0:build + 全部 verification/m0/*.test.ts）
```

通过的机器判据 = 下面 5 个 gate 全绿。任一红 → 停在原任务，不进下一张卡。

---

## 1. 非目标（M0 明确不做，做了就是失败）

- 不做语音 / ASR（文字输入即可）
- 不接 LLM（brief 用规则解析；模型接口留空槽，M1 再接）
- 不做持久化 / SQLite / 账号 / 成人认证
- 不做 10 页 UI（只 1 个生成入口 + 1 个画布）
- 不做证据包 / 构建 manifest / 毛孔级指纹体系
- 不修 `src/evidence/`（M0 完全不 import host 层，绕开它）
- 不新增玩法引擎（全部复用 `src/runtime` 的 `collect-chase@1`）
- **不写新的评审文档**

---

## 2. 技术边界（为什么 M0 绕得开现有残骸）

`src/host/*`、`src/trial/*`、`tools/*` 全部依赖缺失的 `src/evidence/run-evidence.ts`，M0 不碰它们：

```
复用（已验证）：src/domain/{schema,document,json,hash,operations}.ts   Ajv + canonicalSHA256
                src/runtime/{runtime,geometry,immutable,types}.ts      stepRun 纯函数
新增（M0 全部增量）：src/m0/{catalogue,materialize,select,brief,render,play}.ts
新增：config/recipe-catalogue.json      ← 从 P03 §2 反向生成
新增：verification/m0/*.test.ts
新增：m0.tsconfig.json                  ← 只编译 domain+runtime+m0+(m0 tests)
```

---

## 3. 任务卡（每张卡 = 一个分支 + 一个 gate + 一个脚本判据）

### T1 配方目录重建 · 分支 `m0/t1-catalogue`

**做什么**：把 P03 §2/§5/§7 的五配方、七 modifier、四布局、53 条选择预期写成 `config/recipe-catalogue.json`。

**验收**（`npm run m0:t1`）：
- 文件通过 JSON Schema 自校验
- 断言 `recipes.length === 5`、`modifiers.length === 7`、`layouts.length === 4`、`cases.length === 53`
- 每个 recipe 的默认值 materialize 后能通过**现有的** `assertDocument` + `validatePlayability`（不是新写的校验器）
- 每 recipe 含完整 `counts/rules/presentation/world/runtimeVersion/entities/layoutStrategyId`
- **无 `actual` 字段被写成非 null**（53 条全 null，这是设计预期而不是实测）

**Gate G1**：以上全绿。红 → 停。

### T2 brief 解析 + 配方选择 · 分支 `m0/t2-select`

**做什么**：`brief(text|choice[]) → {hard, softTags, primaryExperience, degreeModifiers, requiredActiveKinds}` → **先硬过滤、再手算 soft 加权排序**（P03 §3–§4）。

**验收**（`npm run m0:t2`）：
- 53 条 cases **逐条**比对 `expected`：`{recipe}` / `{modifier}` / `{action:'unsupported'}` / `{action:'clarify'}`；**53/53**，允许 0 条豁免
- 三条必测手算（P03 §4 算例）：
  - `"想冒险拿高分，不要限时"` → `RISK`（8+5=13 > DODGE 3+1=4）
  - `"无守卫30秒收集"` → `TIMED`（硬过滤唯一）
  - `"想冒险，但别太难，不要限时"` → `RISK + MOD-RELAXED-GUARDS`（gentle 不重复给 EXPLORE 计 relaxed 8）
- `"只躲避坚持30秒就赢"` → `unsupported`，**且不得偷换成 TIMED**（这是 P03 §3 明写的反例）
- 选择器为纯函数：同输入两次调用 `canonicalSHA256` 相等

**Gate G2**：53/53 + 三条算例 + 反例 + 纯函数 + **契约三清单（`verification/m0/t2-robustness.test.ts`）**。红 → 停（选择器错，后面材料化再完美也是错的游戏）。

**T2 契约边界（防止验收无底洞）**：M0 的确定性解析器只承诺三件事，全部脚本可判：
- **C‑1 不许过度澄清**：明确可执行请求必须直接出结果（含顿号分句、空格坐标、中文数字、分钟/小数分钟、双重否定）。
- **C‑2 不许猜方向**：含混/冲突请求必须 `clarify` 且原因码固定（`ambiguous_input` / `contradiction` / `degree_only` / `low_information`）。
- **C‑3 不许静默反转**：被否定的数量/守卫不得变成肯定——对**全部**已声明否定词（不要/不需要/不想要/别要/不用/没有）成立。
- **C‑4 写路径不得重叠**：T2 必须输出 `writeSet`（声明写路径收窄为本次实际写路径），供 T3 直接使用。

三张清单的权威版本是 `verification/m0/t2-robustness.test.ts` 的 `MUST_PROCEED` / `MUST_CLARIFY` / `MUST_NOT_INVERT` 常量；本页只描述承诺，不重复计数。

边界之外的自由口语归 **M1 的模型 phase**（P03 §8：一次 phase 输出 `interpretedBrief`，程序只做过滤/排序/材料化与字段校验）。扩大 M0 承诺必须同时改这三张清单，不接受”再找三条新句子就判失败”。

### T3 材料化（brief → 可玩 Document）· 分支 `m0/t3-materialize`

**做什么**：base 默认 → 应用 modifier 写集 → goal 可达性补足 → 布局（显式锁优先，锚点池，再网格最小距离补位）→ 输出完整 `Document`。

**验收**（`npm run m0:t3`）：
- **K-G01 复现**：1 守卫 / 8 普通 / 2 特别 / goal 6 / normal 1 / high 5 / speed 100 / detect 180 / timer 关 limit 45；实体坐标与 P03 §2 列出的完全一致（p 80,270 · g1 700,270 · h1 660,220 · h2 750,320 …）
- **RM-CASE-50 布局退让**：作者锁 n1=700,270 → 默认 g1 必须退到 `680,250`，**不是挪 n1**
- goal 补足三个算例：EXPLORE goal20 → normal 12 + high 3 = 21；highValue 锁 2 时 goal19 → 不可达（`clarify/locked_unreachable`）；highValue 锁 3 且 normalValue 锁 2 时 goal34 → 不可达（同码）
- `E_MODIFIER_WRITE_CONFLICT`：两模块写同一路径 → 拒绝 draft，不后写覆盖
- 每份产出物 `assertDocument` + `validatePlayability` 必须通过；`semanticHash` 由 Node 重算而非写入

**Gate G3**：全部断言绿。红 → 停。

### T4 单文件可玩 HTML · 分支 `m0/t4-playable`

**做什么**：把 `Document` + 编译后的 `runtime` 内联成一个自包含 HTML（无 CDN、无外链、无 fetch），canvas 渲染 + 键盘输入 + 三终局。

**验收**（`npm run m0:t4`）：
- `createRun(document, catalog_machine)` 在固定输入向量（P03/CC-SMOKE-01：tick1–30 idle，31–90 →x，91–150 →y，151–180 ←x）下，**180 tick 内事件序列 sha256 等于冻结向量**（`verification/m0/frozen-event-vector.json` 的 `smoke` 向量，由 `npm run m0:frozen` 生成）
- 除 smoke 外另冻结三种真终局（win / caught / timeout），且每条带**独立语义锚点**：timeout tick = limit×60、caught tick = ⌈(间距−26)/(speed/60)⌉、win score ≥ 目标分
- 导出 HTML：`grep -c 'http(s)://' === 0`；`<script src=` 计数为 0；用 `node:vm` 加载不抛异常
- 同一 Document 生成两次，**文件字节 sha256 相同**（无时间戳、无随机 ID）
- 键位：Arrow/WASD 轴向合并；失焦暂停；不把 `clientSentAt` 当模拟时间

**Gate G4**：确定性 + 自包含 + 可复现。红 → 停。

### T5 端到端 demo · 分支 `m0/t5-demo`

**做什么**：`npm run m0:demo -- "无守卫30秒收集"` → 打印选中的 recipe/brief 差异 → 写 `out/demo.html`。

**验收**（`npm run m0:t5`）：3 条句子各自命中预期，并各自产出一个可玩文件：

| 输入 | 期望 |
|---|---|
| `无守卫30秒收集` | `TIMED`，limit 30 |
| `想冒险拿高分，不要限时` | `RISK` |
| `躲避、轻松、不限时` | `DODGE` + `MOD-RELAXED-GUARDS`（speed 60 / detect 100） |

**Gate G5**：三条全对且三个 HTML 都能通过 T4 的确定性检查。

---

## 4. 依赖与停点

```
G1 ──> G2 ──> G3 ──> G4 ──> G5
```

- **串行，不许跳**。T2 未过不做 T3。
- 任一 gate 失败：修 **1 轮**；仍红 → 停，写一段 10 行 `BLOCKED.md`（现象/复现命令/已排除项），**不改范围、不加任务卡**。
- M0 全部完成后才允许讨论 M1（接 LLM / Patch 链 / 语音 / 持久化）。

## 5. 多 Agent 分工（只用 3 个角色）

| 角色 | 工具白名单 | 硬约束 |
|---|---|---|
| `worker` | 全部 | **唯一写者**；一次只领一张任务卡；分支 `m0/<id>`；不碰 `src/domain`、`src/runtime` 既有代码（只读复用） |
| `verifier` | `read, grep, find, ls, bash` | **禁 edit/write**；只跑 `npm run m0:*`，输出 `PASS/FAIL + 证据行`；不看 worker 的解释，只看脚本结果 |
| `critic` | `read, grep, find, ls` | 只读；对照 vault `P03/P01` 查规格忠实度；产物是 issue 列表，不是新文档 |

禁止：两个 worker 同时写同一工作树（要并行就 `git worktree`）；verifier 与 worker 共用未提交工作树（先 commit 再验）。

## 6. 运行环境（本机现状）

```bash
cd G:/piagent/nodon
npm ci --ignore-scripts --engine-strict=false   # 本机 Node 22（基线是 Node 24.21.0）
# 注意：Windows 默认 core.autocrlf=true 会让 fixture 字节哈希失败，
#       跑 M0 前先确认 fixture 为 LF，或加 .gitattributes（T1 顺带补）
```

## 7. M0 交付物

1. `config/recipe-catalogue.json`（= vault 里缺失的那个"唯一真源"）
2. `src/m0/*`（选择器 + 材料化 + 渲染，约 800–1200 行）
3. `verification/m0/*.test.ts`（5 组脚本验收）
4. `out/*.html`（3 个真正可玩的游戏）
5. `RESULT.md`（**1 页**：5 个 gate 的实际输出、耗时、未覆盖项。不许超过 1 页）

**明确不交付**：评审包、指纹清单、复审报告、证据目录。
