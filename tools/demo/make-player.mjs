/**
 * 把录像做成一个单文件播放页：视频 + 中文字幕 + 章节跳转 + 逐段讲解。
 *
 * 为什么要这一步：Playwright 自带的是精简版 ffmpeg，只有 VP9/PNG 编码器，
 * 转不出 mp4/gif。所以不硬转格式，而是给 webm 配一个能直接双击打开的播放页，
 * 顺带把每一步"在做什么"写成字，发给不看视频的人也读得懂。
 *
 * 零外链、零外部请求：视频与字幕都是同目录相对路径。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const stepsPath = 'out/demo/steps.json';
if (!existsSync(stepsPath)) {
  console.error('缺少 out/demo/steps.json：先跑 node tools/demo/video-flow.mjs');
  process.exit(1);
}
const data = JSON.parse(readFileSync(stepsPath, 'utf8'));
const vtt = existsSync('out/demo/flow.vtt') ? readFileSync('out/demo/flow.vtt', 'utf8') : 'WEBVTT\n';
const steps = data.steps;

const escape = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const stamp = seconds => {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const chapters = steps.map((step, index) => `
      <li><button type="button" class="chapter" data-at="${step.at.toFixed(2)}">
        <span class="no">${index + 1}</span>
        <span class="title">${escape(step.title)}</span>
        <span class="at">${stamp(step.at)}</span>
      </button></li>`).join('');

const script = steps.map((step, index) => `
      <li class="beat">
        <div class="head"><b>${index + 1}. ${escape(step.title)}</b><span>${stamp(step.at)} · ${Math.round(step.seconds)}s</span></div>
        <p>${escape(step.detail)}</p>
        ${step.note === '' ? '' : `<p class="note">注：${escape(step.note)}</p>`}
      </li>`).join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Nodon 全流程示范（${steps.length} 步 · ${stamp(data.endedAt)}）</title>
<style>
  :root{ --ink:#3B2A1A; --paper:#FFF9EC; --sky:#0EA5E9; --sun:#F5B400; --leaf:#3FA34D; }
  *{ box-sizing:border-box; }
  body{ margin:0; font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif; color:var(--ink);
        background:#F4EEE2; line-height:1.6; }
  header{ padding:16px 20px; background:var(--ink); color:#FFF9EC; }
  header h1{ margin:0 0 4px; font-size:20px; }
  header p{ margin:0; font-size:13px; opacity:.85; }
  .wrap{ display:grid; grid-template-columns:minmax(0,1.55fr) minmax(260px,.95fr); gap:16px; padding:16px; align-items:start; }
  @media (max-width:900px){ .wrap{ grid-template-columns:1fr; } }
  .card{ background:var(--paper); border:3px solid var(--ink); border-radius:14px; padding:12px; box-shadow:5px 5px 0 var(--ink); }
  video{ width:100%; display:block; border-radius:8px; background:#000; }
  video::cue{ font-size:15px; background:rgba(20,16,12,.82); color:#FFF9EC; }
  .bar{ display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; font-size:13px; align-items:center; }
  .bar label{ display:flex; gap:6px; align-items:center; }
  .pill{ background:var(--sun); border:2px solid var(--ink); border-radius:999px; padding:1px 10px; font-size:12px; font-weight:700; }
  .pill.ok{ background:#CFEFD6; }
  ol.chapters{ list-style:none; margin:0; padding:0; max-height:520px; overflow:auto; }
  .chapter{ width:100%; display:flex; gap:8px; align-items:baseline; text-align:left; background:#FFF; color:inherit;
            border:2px solid transparent; border-radius:8px; padding:6px 8px; margin-bottom:4px; font:inherit; font-size:13px; cursor:pointer; }
  .chapter:hover{ border-color:var(--ink); }
  .chapter.on{ background:#EAF6FF; border-color:var(--sky); }
  .chapter .no{ min-width:20px; font-weight:700; color:var(--sky); }
  .chapter .title{ flex:1; }
  .chapter .at{ font-size:12px; opacity:.7; font-variant-numeric:tabular-nums; }
  h2{ font-size:16px; margin:4px 0 10px; }
  ol.script{ margin:0; padding-left:0; list-style:none; }
  .beat{ border-bottom:1px dashed rgba(59,42,26,.3); padding:8px 0; font-size:13px; }
  .beat:last-child{ border-bottom:none; }
  .beat .head{ display:flex; justify-content:space-between; gap:8px; }
  .beat .head span{ font-size:12px; opacity:.65; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .beat p{ margin:4px 0 0; }
  .beat .note{ color:#8A6D3B; font-size:12px; }
  footer{ padding:0 20px 28px; font-size:12px; opacity:.7; }
</style>
</head>
<body>
<header>
  <h1>Nodon 全流程示范</h1>
  <p>${steps.length} 步 · 约 ${stamp(data.endedAt)} · 真浏览器真点击，每一步都有断言（不是摆拍）</p>
</header>
<main class="wrap">
  <section class="card">
    <video id="film" controls preload="metadata" playsinline>
      <source src="demo/flow.webm" type="video/webm">
      <track id="caps" kind="subtitles" srclang="zh" label="中文" default>
    </video>
    <div class="bar">
      <span class="pill ok">${steps.filter(step => step.ok).length}/${steps.length} 步通过</span>
      <label><input type="checkbox" id="autocap" checked> 显示字幕</label>
      <label><input type="checkbox" id="autoloop"> 循环</label>
      <button type="button" id="restart" class="chapter" style="width:auto;border:2px solid var(--ink);margin:0">从头再看</button>
      <span id="hint" style="opacity:.7">点右边任意一节可直接跳到那一步</span>
    </div>
  </section>
  <section class="card">
    <h2>发生了什么</h2>
    <ol class="chapters" id="chapters">${chapters}
    </ol>
  </section>
  <section class="card" style="grid-column:1/-1">
    <h2>逐段讲解（当成讲解稿读也行）</h2>
    <ol class="script">${script}
    </ol>
  </section>
</main>
<footer>
  学生段：课程 → 生成 → AI 的理解 / 知识卡 / 审核挑战 → 画风 → 玩 → 结业三题 → 凭证。教师段：学期总表（周历）→ 课时包 → 任务单打印视图 → 核验短码。<br>
  小学生也能看懂的前提：全程中文、没有一步需要联网、没有一步需要账号。
</footer>
<script>
const film = document.getElementById('film');
const caps = document.getElementById('caps');
caps.src = 'data:text/vtt;charset=utf-8,' + encodeURIComponent(${JSON.stringify(vtt)});
const buttons = [...document.querySelectorAll('.chapter[data-at]')];
function mark() {
  const now = film.currentTime;
  let active = -1;
  buttons.forEach((button, index) => { if (Number(button.dataset.at) <= now + 0.2) active = index; });
  buttons.forEach((button, index) => button.classList.toggle('on', index === active));
}
film.addEventListener('timeupdate', mark);
buttons.forEach(button => button.addEventListener('click', () => {
  film.currentTime = Number(button.dataset.at);
  film.play().catch(() => {});
  mark();
}));
document.getElementById('restart').addEventListener('click', () => { film.currentTime = 0; film.play().catch(() => {}); });
const autocap = document.getElementById('autocap');
autocap.addEventListener('change', () => {
  caps.track.mode = autocap.checked ? 'showing' : 'hidden';
});
document.getElementById('autoloop').addEventListener('change', event => { film.loop = event.target.checked; });
caps.track.mode = 'showing';
// Playwright 录出的 webm 没有时长元数据，浏览器会显示 Infinity；
// 用"跳到一个极大的时间点再回来"让它把真实时长读出来
if (!Number.isFinite(film.duration)) {
  film.currentTime = 1e101;
  film.addEventListener('timeupdate', function fix() {
    if (Number.isFinite(film.duration)) {
      film.removeEventListener('timeupdate', fix);
      film.currentTime = 0;
    }
  });
}
</script>
</body>
</html>
`;

writeFileSync('out/demo-flow.html', html, 'utf8');
console.log(`已写出 out/demo-flow.html（${Buffer.byteLength(html)} 字节 · ${steps.length} 步）`);
