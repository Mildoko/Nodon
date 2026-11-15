// 生成产品外壳页 out/index.html：方块像素风的主页（模板 + 作品库 + 生成入口 + 预览）
// 用法：node tools/shell/make-shell.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { ISO_SOURCE } from './iso.mjs';

const templates = JSON.parse(readFileSync('config/templates.json', 'utf8'));
mkdirSync('out', { recursive: true });

/** 扫描 out/*.html，读出玩法族/主题，作为作品卡。 */
function scanGallery() {
  const skip = new Set(['index.html', 'draw.html', 'preview.html']);
  const cards = [];
  for (const name of readdirSync('out').filter(file => file.endsWith('.html') && !skip.has(file)).sort()) {
    const body = readFileSync('out/' + name, 'utf8');
    const runtime = /"runtimeVersion":"([a-z-]+@\d)"/.exec(body)?.[1] ?? 'unknown';
    const title = /<title>([^<]*)<\/title>/.exec(body)?.[1] ?? name;
    const blocks = (body.match(/KIND_DRAW_ORDER/g) ?? []).length;
    cards.push({ file: name, title: title.replace('Nodon M0 · ', ''), runtime, bytes: Buffer.byteLength(body), blocks });
  }
  return cards;
}

const cards = scanGallery();
const runtimeLabel = {
  'collect-chase@1': '收集', 'survive@1': '生存', 'survive-shooter@1': '开枪',
  'parkour@1': '跑酷', 'defense@1': '守卫战', 'sokoban@1': '推箱子',
  'breakout@1': '打砖块', 'maze@1': '迷宫', 'unknown': '未知',
};

const templateHtml = templates.templates.map(t => `
  <button class="card tpl" data-phrase="${t.phrase.replace(/"/g, '&quot;')}" data-mode="${t.mode}">
    <canvas class="icon" width="96" height="96" data-icon="${t.icon}" data-color="${t.color}"></canvas>
    <span class="name">${t.name}</span>
    <span class="blurb">${t.blurb}</span>
    <span class="tag">${runtimeLabel[t.mode + '@1'] ?? t.mode}</span>
  </button>`).join('');

const cardHtml = cards.map(c => `
  <a class="card game" href="${encodeURI(c.file)}" target="_blank" rel="noopener">
    <canvas class="thumb" width="200" height="132" data-thumb="${c.runtime}"></canvas>
    <span class="name">${c.title}</span>
    <span class="blurb">${c.file} · ${(c.bytes / 1024).toFixed(0)} KB</span>
    <span class="tag">${runtimeLabel[c.runtime] ?? c.runtime}</span>
  </a>`).join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nodon · 说一句话，做一个游戏</title>
<style>
  :root{ --grass:#6BBF59; --dirt:#8A5A36; --stone:#9AA0A6; --sky:#8FD3FF; --ink:#1F2937; }
  *{ box-sizing:border-box; }
  body{ margin:0; font-family:"Segoe UI",system-ui,-apple-system,sans-serif; color:var(--ink);
        background-color:#BFE8FF;
        background-image:repeating-linear-gradient(0deg,#BFE8FF 0 4px,#CBEFFF 4px 8px),
                         repeating-linear-gradient(90deg,#BFE8FF 0 4px,#CBEFFF 4px 8px); }
  /* 像素风：无圆角、硬阴影、粗边框 */
  .pixel{ border:4px solid #3B2A1A; box-shadow:0 4px 0 #3B2A1A; }
  header{ position:relative; height:236px; overflow:hidden; border-bottom:6px solid #3B2A1A; }
  header canvas{ position:absolute; inset:0; width:100%; height:100%; image-rendering:pixelated; }
  .hero{ position:relative; max-width:1100px; margin:0 auto; padding:26px 20px; }
  h1{ font-size:30px; margin:0 0 4px; color:#fff; text-shadow:3px 3px 0 #3B2A1A; letter-spacing:1px; }
  .sub{ color:#0B3B5A; background:rgba(255,255,255,.78); display:inline-block; padding:4px 10px; font-size:13px;
        border:3px solid #3B2A1A; }
  main{ max-width:1100px; margin:0 auto; padding:22px 20px 60px; }
  h2{ font-size:16px; margin:26px 0 12px; color:#3B2A1A; text-transform:uppercase; letter-spacing:1px; }
  .grid{ display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:14px; }
  .card{ display:flex; flex-direction:column; align-items:stretch; gap:6px; padding:10px; text-decoration:none;
         background:#FFF8E7; border:4px solid #3B2A1A; box-shadow:0 4px 0 #3B2A1A; color:var(--ink);
         cursor:pointer; font:inherit; text-align:left; transition:transform .06s; }
  .card:hover{ transform:translate(-1px,-2px); box-shadow:0 6px 0 #3B2A1A; }
  .card:active{ transform:translate(0,2px); box-shadow:0 2px 0 #3B2A1A; }
  .card canvas{ width:100%; height:auto; image-rendering:pixelated; background:var(--sky); border:3px solid #3B2A1A; }
  .card .name{ font-weight:700; font-size:15px; }
  .card .blurb{ font-size:12px; color:#5B4636; min-height:30px; }
  .card .tag{ align-self:flex-start; font-size:11px; padding:2px 7px; background:var(--stone); color:#fff;
              border:2px solid #3B2A1A; }
  .maker{ display:grid; grid-template-columns:1fr auto; gap:10px; margin-top:8px; }
  .maker input{ font-size:17px; padding:14px 14px; border:4px solid #3B2A1A; background:#FFF8E7; color:var(--ink); }
  .maker button{ font-size:16px; font-weight:700; padding:14px 22px; border:4px solid #3B2A1A; background:var(--grass);
                 color:#123; box-shadow:0 4px 0 #3B2A1A; cursor:pointer; }
  .maker button:disabled{ background:var(--stone); cursor:progress; }
  .status{ font-size:13px; margin-top:10px; min-height:20px; color:#0B3B5A; background:rgba(255,255,255,.7);
           padding:8px 10px; border:3px solid #3B2A1A; display:none; }
  .status.on{ display:block; }
  .hint{ font-size:12px; color:#5B4636; margin-top:8px; }
  footer{ text-align:center; font-size:12px; color:#3B2A1A; opacity:.7; padding:30px 0 50px; }
</style></head><body>
<header><canvas id="hero" width="1200" height="472"></canvas>
  <div class="hero">
    <h1>Nodon</h1>
    <div class="sub">说一句话，得到一个能玩的游戏 · 本地运行 · 不联网也能玩</div>
  </div>
</header>
<main>
  <h2>① 选一个模板开始</h2>
  <div class="grid" id="templates">${templateHtml}</div>

  <h2>② 或者直接说你要什么</h2>
  <div class="maker">
    <input id="ask" placeholder="例如：做一个猫追老鼠的游戏，别太难" maxlength="120">
    <button id="go">生成游戏</button>
  </div>
  <div class="status" id="status"></div>
  <div class="hint">点模板会把句子填进输入框；点「生成游戏」由本机模型解析 → 程序校验 → 生成单文件游戏。</div>

  <h2>③ 作品库（${cards.length} 个）</h2>
  <div class="grid" id="gallery">${cardHtml}</div>
</main>
<footer>方块像素风格由程序生成 · 无外部素材 · 全部离线可玩</footer>
<script>
${ISO_SOURCE}

// ---- 主页绘制 ----
const hero = document.getElementById('hero');
const heroCtx = hero.getContext('2d');
function drawHero() {
  const w = hero.width, h = hero.height;
  drawSky(heroCtx, 0, 0, w, h);
  // 草地地形
  drawTerrain(heroCtx, w * 0.5, h * 0.52, 22, 7, { top: '#6BBF59', side: '#8A5A36' });
  // 几个"角色"方块
  const blocks = [
    [w * 0.36, h * 0.5, '#2563EB'], [w * 0.5, h * 0.46, '#D94848'],
    [w * 0.62, h * 0.55, '#ECA424'], [w * 0.72, h * 0.44, '#8B5CF6'],
  ];
  for (const [x, y, color] of blocks) drawBlock(heroCtx, x, y, color, x + y);
}
drawHero();

// 模板图标：一个方块 + 一个装饰
for (const canvas of document.querySelectorAll('canvas[data-icon]')) {
  const ctx = canvas.getContext('2d');
  const color = canvas.dataset.color;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawSky(ctx, 0, 0, canvas.width, canvas.height);
  drawBlock(ctx, canvas.width / 2, canvas.height * 0.55, color, 3);
  const kind = canvas.dataset.icon;
  ctx.fillStyle = '#FFFFFF';
  if (kind === 'clock') { ctx.fillRect(canvas.width / 2 - 3, canvas.height * 0.42, 6, 14); }
  if (kind === 'shield') { ctx.fillRect(canvas.width / 2 - 10, canvas.height * 0.42, 20, 6); }
  if (kind === 'stairs') { ctx.fillRect(canvas.width / 2 + 6, canvas.height * 0.34, 16, 8); }
  if (kind === 'tower') { ctx.fillRect(canvas.width / 2 - 4, canvas.height * 0.3, 8, 18); }
  if (kind === 'bullet') { ctx.fillRect(canvas.width / 2 + 8, canvas.height * 0.4, 12, 5); }
  if (kind === 'gem') { ctx.fillRect(canvas.width / 2 - 5, canvas.height * 0.38, 12, 12); }
  if (kind === 'crate') { ctx.fillRect(canvas.width / 2 - 12, canvas.height * 0.42, 24, 6); ctx.fillRect(canvas.width / 2 - 3, canvas.height * 0.34, 6, 22); }
  if (kind === 'brick') { ctx.fillRect(canvas.width / 2 - 16, canvas.height * 0.3, 14, 8); ctx.fillRect(canvas.width / 2 + 2, canvas.height * 0.3, 14, 8); }
  if (kind === 'maze') { ctx.fillRect(canvas.width / 2 - 14, canvas.height * 0.3, 28, 4); ctx.fillRect(canvas.width / 2 + 10, canvas.height * 0.3, 4, 16); }
}

// 作品缩略图：按玩法族画不同的小场景
for (const canvas of document.querySelectorAll('canvas[data-thumb]')) {
  const ctx = canvas.getContext('2d');
  const runtime = canvas.dataset.thumb;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawSky(ctx, 0, 0, canvas.width, canvas.height);
  const ground = runtime === 'parkour@1' ? '#9AA0A6'
    : (runtime === 'sokoban@1' || runtime === 'maze@1') ? '#E3D5B4' : '#6BBF59';
  drawTerrain(ctx, canvas.width / 2, canvas.height * 0.42, 9, 4, { top: ground, side: '#8A5A36' });
  const pick = {
    'collect-chase@1': ['#2563EB', '#D94848', '#ECA424', '#8B5CF6'],
    'survive@1': ['#2563EB', '#D94848'],
    'survive-shooter@1': ['#2563EB', '#D94848', '#1F2937'],
    'parkour@1': ['#2563EB', '#9AA0A6', '#F59E0B'],
    'defense@1': ['#2563EB', '#F87171', '#CBD5E1'],
    'sokoban@1': ['#2563EB', '#C98A3E', '#22C55E', '#8A5A36'],
    'breakout@1': ['#EF4444', '#F59E0B', '#22C55E', '#2563EB'],
    'maze@1': ['#2563EB', '#8A5A36', '#22C55E', '#FBBF24'],
  }[runtime] || ['#2563EB', '#D94848'];
  pick.forEach((color, index) => {
    drawBlock(ctx, canvas.width * (0.35 + index * 0.12), canvas.height * (0.5 - (index % 2) * 0.08), color, index * 17);
  });
}

// 模板点击 → 填输入框
const ask = document.getElementById('ask');
for (const button of document.querySelectorAll('.tpl')) {
  button.addEventListener('click', () => {
    ask.value = button.dataset.phrase;
    ask.focus();
    window.scrollTo({ top: ask.getBoundingClientRect().top + window.scrollY - 160, behavior: 'smooth' });
  });
}

// 生成
const go = document.getElementById('go');
const status = document.getElementById('status');
go.addEventListener('click', async () => {
  const text = ask.value.trim();
  if (text === '') { status.className = 'status on'; status.textContent = '先写一句你想要什么。'; return; }
  go.disabled = true;
  status.className = 'status on';
  status.textContent = '正在让本机模型解析（约 1–3 秒）…';
  try {
    const response = await fetch('/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
    });
    const payload = await response.json();
    if (!response.ok || payload.ok !== true) {
      status.textContent = '没能生成：' + (payload.reason ?? payload.error ?? '未知原因');
      go.disabled = false;
      return;
    }
    status.textContent = '完成：' + payload.summary + ' → 正在打开…';
    window.open(encodeURI(payload.file), '_blank', 'noopener');
    setTimeout(() => window.location.reload(), 1200);
  } catch (error) {
    status.textContent = '请求失败：' + error.message + '（需要用 npm run shell 启动本机服务）';
    go.disabled = false;
  }
});
</script>
</body></html>
`;

writeFileSync('out/index.html', html, 'utf8');
console.log(`已写出 out/index.html（${Buffer.byteLength(html)} 字节）`);
console.log(`模板 ${templates.templates.length} 个 · 作品 ${cards.length} 个`);
