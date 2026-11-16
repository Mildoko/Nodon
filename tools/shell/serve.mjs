// 本机产品服务：静态托管 out/ + POST /generate（一句话 → 游戏文件）
// 用法：npm run shell      （自动选模型：本地 ollama 优先，否则用远端环境变量）
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { interpret, httpTransport, ollamaTransport } from '../../dist-m0/src/m1/interpret.js';
import { applyChipEditsSafe, buildIntentView, levelSnapshotOf } from '../../dist-m0/src/m1/intent-view.js';
import { buildAiCard } from '../../dist-m0/src/m1/ai-card.js';
import { buildAuditQuiz } from '../../dist-m0/src/m1/audit-quiz.js';
import { checkClearRequest, checkRemix, buildGraduationCard } from '../../dist-m0/src/m1/graduation.js';
import { suggestOptions } from '../../dist-m0/src/m1/suggest.js';
import { parseBrief } from '../../dist-m0/src/m0/brief.js';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { materialize } from '../../dist-m0/src/m0/materialize.js';
import { buildBrowserBundle } from '../../dist-m0/src/m0/bundle.js';
import { loadEmbeddedArt, preparePlayableRun, renderHtml } from '../../dist-m0/src/m0/render.js';

const ROOT = resolve('out');
const PORT = Number(process.env.NODON_PORT ?? 7788);
// 默认只听本机。真机测试要设 NODON_HOST=0.0.0.0（npm run shell:lan），
// 否则手机连不上——这是"怎么在手机上测"最先会卡住的地方。
const HOST = process.env.NODON_HOST ?? '127.0.0.1';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8' };

// ---- 选模型 ----
const localBase = process.env.NODON_MODEL_BASE_URL ?? 'http://127.0.0.1:11434';
const localModel = process.env.NODON_MODEL_ID ?? 'gemma4:e4b-it-qat';
let transport = null;
let modelLabel = '';
try {
  const probe = await fetch(localBase.replace(/\/$/, '') + '/api/tags', { signal: AbortSignal.timeout(2000) });
  if (probe.ok) {
    const tags = await probe.json();
    const names = (tags.models ?? []).map(m => m.name);
    if (names.includes(localModel)) { transport = ollamaTransport({ baseUrl: localBase, model: localModel }); modelLabel = `本地 ${localModel}`; }
  }
} catch { /* 本地没有就退到远端 */ }
if (transport === null && process.env.NODON_MODEL_API_KEY && process.env.NODON_MODEL_BASE_URL) {
  transport = httpTransport({});
  modelLabel = `远端 ${process.env.NODON_MODEL_ID ?? '(未指定)'}`;
}
// 没有模型也要把站点起来：课程、课时包、核验页都不需要模型；
// 只有"生成"这一个动作会报错。之前直接 process.exit(1)，等于模型没起来整站就死。
if (transport === null) {
  console.warn('没有可用模型：/generate 会返回 503。课程/课时包/核验页不受影响。');
  console.warn('要生成游戏：启动 ollama（gemma4:e4b-it-qat）或设置 NODON_MODEL_* 环境变量后重启。');
}

const catalogue = loadCatalogue('config/recipe-catalogue.json');

/**
 * 把孩子草稿画作并进这一次生成的素材包（只影响本次响应，不落盘、不改 config）。
 *
 * 素材包里的"孩子笔画"就是 kid 槽位的 path 零件，而贴花（12×12 网格）与笔触画风
 * 都是从这些零件算出来的——所以只要把笔画塞进去，两处都会自动带上。
 * 这里必须校验：点数/笔数/坐标都限死，否则一个坏请求就能让渲染炸掉。
 */
function withDraftDrawing(art, drawing) {
  if (drawing === null || typeof drawing !== 'object') return art;
  const rawStrokes = Array.isArray(drawing.strokes) ? drawing.strokes : [];
  const parts = [];
  for (const stroke of rawStrokes.slice(0, 60)) {
    if (stroke === null || typeof stroke !== 'object') continue;
    const points = (Array.isArray(stroke.points) ? stroke.points : [])
      .filter(point => Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]))
      .slice(0, 240)
      .map(point => [Math.max(0, Math.min(100, Number(point[0]))), Math.max(0, Math.min(100, Number(point[1])))]);
    if (points.length < 2) continue;
    const width = Math.max(1, Math.min(8, Number(stroke.width ?? 2)));
    const color = typeof stroke.color === 'string' && stroke.color in art.palette ? stroke.color : 'body';
    parts.push({ op: 'path', points, width, fill: color });
  }
  if (parts.length === 0) return art;
  const name = String(drawing.name ?? '草稿').slice(0, 20);
  return { ...art, accessories: { ...art.accessories, 'kid-draft': { slot: 'kid', name, parts } } };
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');

  if (request.method === 'POST' && url.pathname === '/generate') {
    // 必须先把 Buffer 收齐再按 utf8 解码：逐个 chunk 拼字符串会把跨块的中文字符切坏
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      chunks.push(chunk);
      size += chunk.length;
      if (size > 8192) break;
    }
    console.log('[body]', size, JSON.stringify(Buffer.concat(chunks).toString('utf8').slice(0,120)));
    let body = null;
    const rawBody = Buffer.concat(chunks).toString('utf8');
    try { body = JSON.parse(rawBody); } catch { body = null; }
    let text = '';
    try { text = String((body && body.text) ?? '').trim(); } catch { /* ignore */ }
    const reply = (code, payload) => { response.writeHead(code, { 'Content-Type': MIME['.json'] }); response.end(JSON.stringify(payload)); };
    if (text === '') return reply(400, { ok: false, error: 'empty' });
    try {
      if (transport === null) {
        return reply(503, { ok: false, error: 'no_model', reason: '本机没有可用的模型：这只影响「生成游戏」，课程与核验页面照常可用。' });
      }
      const { brief, model, dropped, droppedDetails, restated, raw } = await interpret(transport, text);
      console.log('[raw]', raw.slice(0, 200));
      const decision = select(catalogue, brief);
      // 意图视图一律返回：即使这版没生成，也要让孩子看到"AI 理解成了什么、为什么没成"
      const intent = buildIntentView(catalogue, brief, decision, droppedDetails ?? [], restated ?? []);
      const aiCard = buildAiCard({ brief, decision, model, dropped: droppedDetails ?? [], restated: restated ?? [], catalogue });
      // 审核挑战：只有当程序真的丢掉了一条"模型编的"东西时才出题
      const audit = buildAuditQuiz({
        brief, model, dropped: droppedDetails ?? [], catalogue,
        ...(decision.recipeId === undefined ? {} : { recipeId: decision.recipeId }),
      });
      if (decision.action !== 'proceed') {
        // 澄清不是"死路"：给 2–3 个点一下就能做出来的句子。
        // 选项来自程序（配方库），不是模型自由发挥——模型碰不到作品。
        const suggestions = decision.action === 'clarify' ? suggestOptions(text) : [];
        if (suggestions.length > 0) console.log(`[generate] ${decision.reasonCode} → 给出 ${suggestions.length} 个选项`);
        return reply(200, {
          ok: false,
          reason: `${decision.action}/${decision.reasonCode ?? ''}（模型判定：${model.mode}）`,
          intent, brief, aiCard, audit, suggestions,
        });
      }
      const { document, record } = materialize(catalogue, brief, decision);
      const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
      const art = withDraftDrawing(loadEmbeddedArt(), body && body.drawing);
      const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle), art });
      const slug = 'gen-' + Date.now().toString(36) + '-' + Math.abs(hash(text)).toString(36);
      writeFileSync(join(ROOT, slug + '.html'), html, 'utf8');
      const summary = `${record.recipeId}（${document.runtimeVersion}）`;
      console.log(`[generate] ${text} → ${summary}${dropped.length ? ' 丢弃:' + dropped.join(',') : ''}`);
      // 把"AI 的理解"一起返回：标签 + 程序给出的理由 + 被忽略的字段
      return reply(200, {
        ok: true, file: slug + '.html', summary, model: model.mode, dropped, intent, brief, aiCard, audit,
        recipeId: record.recipeId, semanticHash: document.project.semanticHash,
      });
    } catch (error) {
      console.error('[generate] 失败', error);
      return reply(500, { ok: false, error: String(error.code ?? error.message).slice(0, 160) });
    }
  }

  if (request.method === 'POST' && url.pathname === '/remix') {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) { chunks.push(chunk); size += chunk.length; if (size > 16384) break; }
    let payload = {};
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
    const reply = (code, body) => { response.writeHead(code, { 'Content-Type': MIME['.json'] }); response.end(JSON.stringify(body)); };
    const text = String(payload.text ?? '').trim();
    const edits = payload.edits ?? {};
    if (text === '') return reply(400, { ok: false, error: 'empty' });
    try {
      // 规则解析器（不是模型）先给出基础 brief，再叠加孩子的修改：
      // 改标签这件事必须是纯程序的，否则"我自己改的"就成了"AI 又猜了一次"
      const base = parseBrief(text);
      // 只认这个玩法族真的能改的键（界面不会给出别的，但请求可以手写）。
      // 关卡参数的值优先取原文，其次取当前配方——所以要先选一次拿到当前配方。
      const baseDecision = select(catalogue, base);
      const levelNow = levelSnapshotOf(catalogue, baseDecision.recipeId);
      const normalized = { ...edits };
      // 题组可能以多行文本提交：切成数组（每行一个，或逗号/顿号分隔）
      if (typeof normalized.words === 'string') {
        normalized.words = String(normalized.words)
          .split(/[\s、,，;；]+/).map(token => token.trim()).filter(Boolean);
      }
      const { brief, ignored: ignoredEdits } = applyChipEditsSafe(base, normalized, levelNow);
      if (ignoredEdits.length > 0) console.log('[remix] 忽略不可改的键', ignoredEdits.join(','));
      const decision = select(catalogue, brief);
      const intent = buildIntentView(catalogue, brief, decision, [], []);
      // 这一步没有模型参与 —— 本身就是一课：改动是你做的，结果是确定的
      const aiCard = {
        lessonId: 'AI-04',
        title: '同一句话，同一个游戏',
        concept: '确定性：同样的输入必须得到同样的结果，否则不能被信任',
        evidence: '这一次没有经过 AI：你改的标签直接由程序算出了游戏（返回里 model 是 "none"）。同样的标签，永远得到同一个结果。',
        task: '把同样的改动再做一次，比较两次生成的文件是否一致。',
      };
      if (decision.action !== 'proceed') {
        return reply(200, { ok: false, reason: `${decision.action}/${decision.reasonCode ?? ''}`, intent, aiCard });
      }
      const { document, record } = materialize(catalogue, brief, decision);
      const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
      const art = withDraftDrawing(loadEmbeddedArt(), payload.drawing);
      const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle), art });
      const slug = 'remix-' + Date.now().toString(36) + '-' + Math.abs(hash(text + JSON.stringify(edits))).toString(36);
      writeFileSync(join(ROOT, slug + '.html'), html, 'utf8');
      console.log(`[remix] ${text} + ${JSON.stringify(edits)} → ${record.recipeId}`);
      return reply(200, {
        ok: true, file: slug + '.html', summary: `${record.recipeId}（${document.runtimeVersion}）`,
        model: 'none', dropped: [], intent, brief, ignoredEdits, aiCard, recipeId: record.recipeId,
      });
    } catch (error) {
      console.error('[remix] 失败', error);
      return reply(500, { ok: false, error: String(error.code ?? error.message).slice(0, 200) });
    }
  }

  // 结业挑战判定与结业卡：逻辑只在 Node 侧有一份（页面不复制规则）
  if (request.method === 'POST' && url.pathname === '/grade') {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) { chunks.push(chunk); size += chunk.length; if (size > 16384) break; }
    let payload = {};
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
    const reply = (code, body) => { response.writeHead(code, { 'Content-Type': MIME['.json'] }); response.end(JSON.stringify(body)); };
    try {
      if (payload.kind === 'clear') {
        return reply(200, checkClearRequest(String(payload.text ?? ''), String(payload.expected ?? '')));
      }
      if (payload.kind === 'remix') {
        return reply(200, checkRemix(String(payload.text ?? ''), payload.edits ?? {}, String(payload.expected ?? '')));
      }
      if (payload.kind === 'card') {
        const card = buildGraduationCard({
          ...(typeof payload.scopeGroup === 'string' && payload.scopeGroup.length > 0 ? { scopeGroup: payload.scopeGroup } : {}),
          unitsDone: Number(payload.unitsDone ?? 0), unitsTotal: Number(payload.unitsTotal ?? 0),
          auditCaught: Number(payload.auditCaught ?? 0), auditTried: Number(payload.auditTried ?? 0),
          graduated: payload.graduated === true,
          scoreMoves: Number(payload.scoreMoves ?? 0), scoreTicks: Number(payload.scoreTicks ?? 0),
          gameSemanticHash: String(payload.gameSemanticHash ?? `sha256:${'0'.repeat(64)}`),
        });
        return reply(200, card);
      }
      return reply(400, { pass: false, reason: 'unknown grade kind' });
    } catch (error) {
      return reply(500, { pass: false, reason: String(error.code ?? error.message).slice(0, 160) });
    }
  }

  // 静态文件
  const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const target = join(ROOT, normalize(pathname).replace(/^([/\\])+/, ''));
  if (!target.startsWith(ROOT) || !existsSync(target) || !statSync(target).isFile()) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('404');
    return;
  }
  response.writeHead(200, { 'Content-Type': MIME[extname(target)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  response.end(readFileSync(target));
});

function hash(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) { h = (h * 31 + text.charCodeAt(i)) | 0; }
  return h;
}

server.listen(PORT, HOST, async () => {
  console.log(`Nodon 外壳已启动：http://127.0.0.1:${PORT}/`);
  if (HOST === '0.0.0.0') {
    const { networkInterfaces } = await import('node:os');
    const addresses = Object.values(networkInterfaces()).flat()
      .filter(item => item !== undefined && item.family === 'IPv4' && item.internal === false)
      .map(item => item.address)
      .filter(address => !address.startsWith('198.18.'));
    console.log('真机（同一 Wi-Fi）打开下面任意一个地址：');
    for (const address of addresses) console.log(`  http://${address}:${PORT}/`);
    console.log(`  http://${addresses[0] ?? '<本机IP>'}:${PORT}/device-check.html   ← 测试清单（勾完可复制结果）`);
    console.log('如果手机打不开：检查电脑防火墙是否放行 Node（Windows 会弹窗，选「专用网络」）。');
  }
  console.log(`模型：${modelLabel}`);
});
