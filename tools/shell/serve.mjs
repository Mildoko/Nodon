// 本机产品服务：静态托管 out/ + POST /generate（一句话 → 游戏文件）
// 用法：npm run shell      （自动选模型：本地 ollama 优先，否则用远端环境变量）
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { interpret, httpTransport, ollamaTransport } from '../../dist-m0/src/m1/interpret.js';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { materialize } from '../../dist-m0/src/m0/materialize.js';
import { buildBrowserBundle } from '../../dist-m0/src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../dist-m0/src/m0/render.js';

const ROOT = resolve('out');
const PORT = Number(process.env.NODON_PORT ?? 7788);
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
if (transport === null) {
  console.error('没有可用模型：启动 ollama（gemma4:e4b-it-qat）或设置 NODON_MODEL_* 环境变量');
  process.exit(1);
}

const catalogue = loadCatalogue('config/recipe-catalogue.json');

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
    let text = '';
    try { text = String(JSON.parse(Buffer.concat(chunks).toString('utf8')).text ?? '').trim(); } catch { /* ignore */ }
    const reply = (code, payload) => { response.writeHead(code, { 'Content-Type': MIME['.json'] }); response.end(JSON.stringify(payload)); };
    if (text === '') return reply(400, { ok: false, error: 'empty' });
    try {
      const { brief, model, dropped, raw } = await interpret(transport, text);
      console.log("[raw]", raw.slice(0, 200));
      const decision = select(catalogue, brief);
      if (decision.action !== 'proceed') {
        return reply(200, { ok: false, reason: `${decision.action}/${decision.reasonCode ?? ''}（模型判定：${model.mode}）` });
      }
      const { document, record } = materialize(catalogue, brief, decision);
      const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
      const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
      const slug = 'gen-' + Date.now().toString(36) + '-' + Math.abs(hash(text)).toString(36);
      writeFileSync(join(ROOT, slug + '.html'), html, 'utf8');
      const summary = `${record.recipeId}（${document.runtimeVersion}）`;
      console.log(`[generate] ${text} → ${summary}${dropped.length ? ' 丢弃:' + dropped.join(',') : ''}`);
      return reply(200, { ok: true, file: slug + '.html', summary, model: model.mode, dropped });
    } catch (error) {
      console.error('[generate] 失败', error);
      return reply(500, { ok: false, error: String(error.code ?? error.message).slice(0, 160) });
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

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Nodon 外壳已启动：http://127.0.0.1:${PORT}/`);
  console.log(`模型：${modelLabel}`);
});
