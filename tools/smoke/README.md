# 真实浏览器冒烟（Playwright）

`npm run m0:verify` 全部跑在 `node:vm` + 桩 DOM 里。**焦点、键盘事件冒泡、真实渲染**
这些只在真浏览器里存在——"这一局卡死"就是这类问题，251 条断言一条都没抓到。

## 用法

```bash
npm run smoke        # 跑一遍（13 个用例，约 16 秒）
npm run smoke:10     # 跑十遍（查偶发/抖动，约 2 分 40 秒）
node tools/smoke/browser-smoke.mjs --headed   # 看着它跑
```

## 每个用例检查什么

1. **不点画布、不点按钮**，直接按真键盘 → 游戏必须推进（`tick` 增长）
2. 该推进的指标必须推进：打字看 `score`，推箱子看 `moves`
3. 画布像素非空，且按键后指纹变化
4. 控制台零 error、零未捕获异常
5. **零外部请求**（只允许 `file://` 与 `data:`）
6. 画布真的渲染出尺寸（`boundingBox` 不为空）

## 依赖安装（Node 版本不受限时）

仓库 `package.json` 的 `engines` 钉在 Node 24，本地 Node 22 会被拒。用这两条：

```bash
npx playwright install chromium
npm install --no-save --engine-strict=false --force playwright@1.65.1
```

`--no-save` 保证不改 `package.json`；Playwright 只是验证工具，不是产品依赖。

## 这套东西的价值证明（变异测试）

把键盘绑定临时改回"只绑画布"（也就是"卡死"的那个 bug），冒烟立刻报：

```
sokoban: 按了 30 次键，tick 没有增长（0 → 0）：键盘没进游戏 | 角色没动：moves 0 → 0
typing:  按了 20 次键，tick 没有增长（0 → 0）：键盘没进游戏 | 打字没进展：score 0 → 0
```

改回去就全绿。**能抓到，不是橡皮图章。**
