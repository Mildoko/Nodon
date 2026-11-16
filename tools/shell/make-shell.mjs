// 生成产品外壳页 out/index.html：方块像素风的主页（模板 + 作品库 + 生成入口 + 预览）
// 用法：node tools/shell/make-shell.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { ISO_SOURCE } from './iso.mjs';
import { LIBRARY_CLIENT } from './library-client.mjs';

const templates = JSON.parse(readFileSync('config/templates.json', 'utf8'));
const skills = JSON.parse(readFileSync('config/skills.json', 'utf8'));
const skillById = new Map(skills.skills.map(skill => [skill.id, skill]));
const groupLabel = skills.groups;
/** 某张卡"训练什么"——数据缺失就直接炸，不允许卡片上出现空标签 */
function trainLine(template) {
  const skill = skillById.get(template.trains);
  if (skill === undefined) throw new Error(`模板 ${template.id} 的 trains 不存在：${template.trains}`);
  return skill;
}
const aiLessons = JSON.parse(readFileSync('config/ai-lessons.json', 'utf8')).lessons;
const course = JSON.parse(readFileSync('config/course.json', 'utf8'));
const graduation = JSON.parse(readFileSync('config/graduation.json', 'utf8'));
// 第二题的选项在构建期算好（同一份实现，页面只用数据）
const { buildGraduationQuiz } = await import('../../dist-m0/src/m1/graduation.js');
const gradQuiz = buildGraduationQuiz(graduation.tasks.find(task => task.id === 'C2'));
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
  'breakout@1': '打砖块', 'maze@1': '迷宫', 'sequence@1': '顺序链', 'typing@1': '打字',
  'unknown': '未知',
};

const learnTemplates = templates.templates.filter(t => typeof t.subject === 'string');
const funTemplates = templates.templates.filter(t => typeof t.subject !== 'string');

/**
 * 卡片上最重要的一行不是"玩法"，是"这一关在训练什么"。
 * 孩子不知道"协议""对称推箱"这些词存在，所以要让他从 34 张卡里**看见**可选项。
 */
function templateCard(t, extraClass) {
  const skill = trainLine(t);
  return `
  <button class="card tpl${extraClass}" data-phrase="${t.phrase.replace(/"/g, '&quot;')}" data-mode="${t.mode}"
          data-group="${skill.group}" data-skill="${skill.id}" title="${skill.why}">
    <canvas class="icon" width="96" height="96" data-icon="${t.icon}" data-color="${t.color}"></canvas>
    <span class="name">${t.name}</span>
    <span class="blurb">${t.blurb}</span>
    <span class="tag train">${skill.line}</span>
    <span class="tag ${t.subject === undefined ? 'mode' : 'subject'}">${t.subject ?? runtimeLabel[t.mode + '@1'] ?? t.mode}</span>
  </button>`;
}
const templateHtml = learnTemplates.map(t => templateCard(t, ' learn')).join('') + funTemplates.map(t => templateCard(t, '')).join('');

// 按"训练什么"的类别筛：孩子可以只看数学、只看思维
const groupsPresent = Array.from(new Set(templates.templates.map(t => trainLine(t).group)));
const filterHtml = ['all', ...groupsPresent].map(group => `
  <button class="chip-filter${group === 'all' ? ' on' : ''}" type="button" data-filter="${group}">${group === 'all' ? '全部' : groupLabel[group]}</button>`).join('');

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
  .card .tag.train{ background:#FFE9B0; border:2px solid #8A5A36; color:#3B2A1A; font-weight:700; }
  .filters{ display:flex; flex-wrap:wrap; gap:8px; margin:0 0 10px; }
  .chip-filter{ font:inherit; font-size:13px; padding:4px 12px; border:3px solid #1F2937; border-radius:999px;
                background:#FFF; color:#1F2937; cursor:pointer; }
  .chip-filter.on{ background:#F5B400; }
  .card .tag.subject{ background:#0EA5E9; }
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
  /* 意图面板：AI 的理解摊开给孩子看，还能改 */
  #auditbox{ background:#FFF4E5; }
  #auditbox .opt{ cursor:pointer; }
  #auditbox .opt.correct{ background:#DCFCE7; border-color:#16A34A; }
  #auditbox .opt.wrong{ background:#FEE2E2; border-color:#DC2626; }
  #auditbox .opt:disabled{ cursor:default; }
  .tabs{ display:flex; gap:10px; margin-bottom:14px; }
  .tab{ font:inherit; font-size:15px; font-weight:700; padding:10px 16px; border:4px solid #3B2A1A;
        background:#FFF8E7; cursor:pointer; box-shadow:0 4px 0 #3B2A1A; }
  .tab.active{ background:var(--grass); }
  .tab.teacher{ background:#FFF; text-decoration:none; color:inherit; display:inline-block; }
  .coursemap{ display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px; }
  .unit{ font:inherit; font-size:13px; padding:8px 10px; border:3px solid #3B2A1A; background:#FFF;
         cursor:pointer; box-shadow:0 3px 0 #3B2A1A; text-align:left; min-width:170px; }
  .unit .u-title{ display:block; font-weight:700; font-size:13px; }
  .unit .u-meta{ display:block; font-size:11px; color:#5B4636; margin-top:2px; }
  .unit.done{ background:#DCFCE7; }
  .unit.current{ background:#FEF9C3; outline:3px solid #EAB308; }
  .unit.unlocked{ background:#FFF; }
  .unit.locked{ opacity:.45; cursor:not-allowed; }
  #coursemap .group{ flex-basis:100%; font-size:12px; font-weight:700; color:#5B4636; letter-spacing:1px;
                     margin:6px 0 -2px; border-bottom:2px dashed #C9A227; padding-bottom:2px; }
  .gradbox{ border:4px solid #3B2A1A; background:#FFF4E5; padding:14px 16px; margin-top:12px; }
  .gradbox h3{ margin:0 0 8px; font-size:16px; }
  .gradtask{ border:3px solid #3B2A1A; background:#FFF; padding:10px 12px; margin:8px 0; }
  .gradtask .t-title{ font-weight:700; font-size:14px; }
  .gradtask .t-prompt{ font-size:13px; margin:4px 0 8px; }
  .gradtask input, .gradtask textarea{ font:inherit; font-size:13px; width:100%; box-sizing:border-box;
      border:2px solid #3B2A1A; padding:6px 8px; }
  .gradtask .t-opts{ display:flex; flex-wrap:wrap; gap:8px; }
  .gradtask .t-opts button{ font:inherit; font-size:13px; border:2px solid #3B2A1A; background:#fff; padding:5px 9px; cursor:pointer; }
  .gradtask .t-opts button.ok{ background:#DCFCE7; border-color:#16A34A; }
  .gradtask .t-opts button.no{ background:#FEE2E2; border-color:#DC2626; }
  .gradtask .t-result{ font-size:13px; margin-top:6px; }
  .gradtask.done{ border-color:#16A34A; background:#F0FDF4; }
  .gradcard{ margin-top:12px; }
  .gradcard pre{ white-space:pre-wrap; font:inherit; font-size:13px; margin:0 0 8px; }
  /* 结业证书：固定尺寸、纯 CSS 绘制，方便直接截图 */
  .certificate{ position:relative; width:640px; max-width:100%; box-sizing:border-box;
    border:6px solid #3B2A1A; background:#FFFDF6; box-shadow:0 8px 0 #3B2A1A; padding:20px 24px 16px; }
  .certificate::before{ content:''; position:absolute; inset:8px; border:2px dashed #C9A227; pointer-events:none; }
  .cert-head{ display:flex; align-items:baseline; gap:10px; border-bottom:3px solid #3B2A1A; padding-bottom:8px; }
  .cert-brand{ font-size:26px; font-weight:800; letter-spacing:2px; color:#1F6E3A; text-shadow:2px 2px 0 #C9E7D2; }
  .cert-kind{ font-size:13px; letter-spacing:3px; color:#5B4636; }
  .cert-seal{ position:absolute; right:22px; top:64px; image-rendering:pixelated; }
  .cert-body{ padding:16px 110px 8px 0; }
  .cert-to{ font-size:15px; margin:0 0 12px; color:#3B2A1A; }
  .cert-name{ font:inherit; font-size:17px; font-weight:700; border:none; border-bottom:2px solid #3B2A1A;
              background:transparent; color:#1F6E3A; width:8em; text-align:center; }
  .cert-line{ font-size:14px; margin:4px 0; color:#3B2A1A; line-height:1.6; }
  .cert-code-label{ font-size:11px; color:#5B4636; margin:12px 0 2px; letter-spacing:1px; }
  .cert-code{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:10px; word-break:break-all;
              background:#F3F4F6; border:2px solid #D1D5DB; padding:6px; margin:0; color:#374151; }
  .cert-short{ font-size:11px; color:#5B4636; margin:6px 0 0; }
  .cert-short b{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:14px; letter-spacing:2px; color:#1F6E3A; }
  .cert-slip{ width:640px; max-width:100%; box-sizing:border-box; margin-top:14px; border:3px dashed #3B2A1A;
              background:#fff; padding:12px 16px; font-size:12px; color:#3B2A1A; }
  .cert-slip .slip-title{ font-weight:700; font-size:13px; margin-bottom:8px; letter-spacing:1px; }
  .cert-slip .slip-row{ display:flex; align-items:baseline; gap:8px; margin:8px 0; flex-wrap:wrap; }
  .cert-slip .slip-row span{ color:#5B4636; }
  .cert-slip .slip-row i{ display:inline-block; border-bottom:1.5px solid #9CA3AF; height:14px; flex:1 1 90px; max-width:150px; }
  .cert-slip .slip-row i.long{ max-width:240px; }
  .cert-slip .slip-row b{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:15px;
                          letter-spacing:2px; color:#1F6E3A; }
  .cert-foot{ display:flex; justify-content:space-between; gap:10px; margin-top:10px; padding-top:8px;
              border-top:2px solid #3B2A1A; font-size:11px; color:#5B4636; }
  /* 打印时只留证书 + 作业栏（A4 纵向，一页纸搞定作业与凭证） */
  @page{ size:A4 portrait; margin:12mm; }
  @media print{
    header, .tabs, #tab-free, #tab-lib, .coursemap, .lesson-card, .lesson-tools, .aibox, .intent, main > h2{ display:none !important; }
    #gradbox{ border:0; padding:0; background:#fff; }
    #grad-tasks, #grad-status, .gradcard .row, .gradcard .hint, #grad-card-text{ display:none !important; }
    .certificate, .cert-slip{ box-shadow:none; margin:0 auto; page-break-inside:avoid; }
    .cert-slip{ margin-top:10mm; }
  }
  @media print{
    body{ background:#fff; }
    header, .tabs, #tab-free, .coursemap, .lesson-card, .lesson-tools, .aibox, .intent, main > h2{ display:none !important; }
    #gradbox{ border:0; padding:0; background:#fff; }
    #grad-tasks, #grad-status, .row, .gradcard .hint{ display:none !important; }
    .certificate{ box-shadow:none; margin:0 auto; }
  }
  .liblist{ display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:10px; margin-bottom:18px; }
  .libcard{ border:3px solid #3B2A1A; background:#FFFDF6; padding:10px 12px; box-shadow:0 3px 0 #3B2A1A; }
  .libcard .libname{ font-weight:700; font-size:14px; display:block; margin-bottom:4px; }
  .libcard .libmeta{ font-size:12px; color:#5B4636; margin-bottom:8px; word-break:break-all; }
  .libcard .librow{ display:flex; gap:8px; flex-wrap:wrap; }
  .libcard button{ font:inherit; font-size:12px; padding:4px 10px; border:2px solid #3B2A1A; background:#fff; cursor:pointer; }
  .libcard button.primary{ background:var(--grass); }
  .libcard button.danger{ color:#B91C1C; }
  .libempty{ font-size:13px; color:#6B7280; }
  .liblist{ display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:10px; margin-bottom:18px; }
  .libcard{ border:3px solid #3B2A1A; background:#FFFDF6; padding:10px 12px; box-shadow:0 3px 0 #3B2A1A; }
  .libcard .libname{ font-weight:700; font-size:14px; display:block; margin-bottom:4px; }
  .libcard .libmeta{ font-size:12px; color:#5B4636; margin-bottom:8px; word-break:break-all; }
  .libcard .librow{ display:flex; gap:8px; flex-wrap:wrap; }
  .libcard button{ font:inherit; font-size:12px; padding:4px 10px; border:2px solid #3B2A1A; background:#fff; cursor:pointer; }
  .libcard button.primary{ background:var(--grass); }
  .libcard button.danger{ color:#B91C1C; }
  .libempty{ font-size:13px; color:#6B7280; }
  .lesson-tools{ display:flex; gap:10px; align-items:center; margin-top:12px; flex-wrap:wrap; }
  .lesson-tools button{ font:inherit; font-size:13px; padding:6px 10px; border:3px solid #3B2A1A; background:#FFF; cursor:pointer; }
  .lesson-card{ border:4px solid #3B2A1A; background:#FFFDF6; box-shadow:0 6px 0 #3B2A1A; padding:18px 20px; }
  .lesson-head{ display:flex; flex-wrap:wrap; gap:10px; align-items:baseline; font-size:12px; color:#5B4636; margin-bottom:8px; }
  .lesson-unit{ font-weight:700; color:#3B2A1A; font-size:14px; }
  .lesson-progress{ margin-left:auto; background:var(--stone); color:#fff; padding:2px 8px; border:2px solid #3B2A1A; }
  .lesson-goal{ flex-basis:100%; }
  #step-title{ margin:6px 0 10px; font-size:20px; }
  .step-body{ font-size:15px; line-height:1.75; white-space:pre-line; }
  .step-prompt{ font-size:14px; background:#EAF6FF; border-left:4px solid #0EA5E9; padding:8px 10px; }
  .step-actions{ display:flex; gap:10px; margin-top:12px; }
  .step-actions button{ font:inherit; font-size:15px; font-weight:700; padding:12px 20px; border:4px solid #3B2A1A;
                        box-shadow:0 4px 0 #3B2A1A; cursor:pointer; background:var(--stone); color:#fff; }
  .step-actions button.primary{ background:var(--grass); color:#123; }
  .step-actions button:disabled{ opacity:.5; cursor:not-allowed; }
  .step-feedback{ font-size:14px; margin-top:12px; padding:10px; background:#DCFCE7; border:3px solid #16A34A; display:none; }
  .step-feedback.on{ display:block; }
  .course-done{ font-size:15px; font-weight:700; margin-top:12px; }
  .suggest{ margin-top:10px; border:3px dashed #B08968; border-radius:12px; background:#FFF7E8; padding:10px 12px; }
  .suggest[hidden]{ display:none; }
  .suggest p{ margin:0 0 8px; font-size:13px; }
  .suggest-opts{ display:flex; flex-wrap:wrap; gap:8px; }
  .suggest-opts button{ font:inherit; font-size:13px; padding:6px 12px; border:3px solid #3B2A1A; border-radius:999px;
    background:#FFF9EC; color:#3B2A1A; cursor:pointer; }
  .suggest-opts button:hover{ background:#F5B400; }
  .aibox{ margin-top:12px; border:3px solid #3B2A1A; background:#EAF6FF; padding:12px; display:none; }
  .aibox.on{ display:block; }
  .aibox h3{ margin:0 0 6px; font-size:15px; color:#0B3B5A; }
  .aibox #ai-concept{ font-size:12px; color:#0B3B5A; opacity:.85; margin-bottom:8px; }
  .aibox #ai-evidence{ font-size:13px; margin:6px 0; }
  .aibox #ai-task{ font-size:13px; margin:6px 0; padding:8px 10px; background:#FFF; border-left:4px solid #0EA5E9; }
  .intent{ margin-top:12px; border:3px solid #3B2A1A; background:#FFF8E7; padding:12px; display:none; }
  .intent.on{ display:block; }
  .intent h3{ margin:0 0 8px; font-size:13px; text-transform:uppercase; letter-spacing:1px; color:#3B2A1A; }
  .chips{ display:flex; flex-wrap:wrap; gap:8px; }
  .chip{ display:inline-flex; align-items:center; gap:6px; border:3px solid #3B2A1A; background:#FFF; padding:4px 8px; font-size:13px; }
  .chip b{ font-weight:700; }
  .chip input{ width:56px; font:inherit; font-size:13px; border:2px solid #3B2A1A; padding:1px 4px; }
  .chip select{ font:inherit; font-size:13px; border:2px solid #3B2A1A; padding:1px 2px; background:#FFF; }
  .chip textarea{ font:inherit; font-size:13px; border:2px solid #3B2A1A; padding:3px 4px; width:220px; resize:vertical; }
  .chip:has(textarea){ align-items:flex-start; }
  .chip button{ border:0; background:transparent; font-size:14px; cursor:pointer; color:#B91C1C; padding:0 2px; }
  .intent ul{ margin:8px 0 0; padding-left:18px; font-size:13px; color:#3B2A1A; }
  .intent .ignored{ color:#7C2D12; }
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
  <nav class="tabs">
    <button id="tab-course-btn" class="tab active" type="button">课程（按顺序学）</button>
    <button id="tab-free-btn" class="tab" type="button">自由创作</button>
    <button id="tab-lib-btn" class="tab" type="button">我的内容</button>
    <a class="tab teacher" href="curriculum.html" target="_blank" rel="noopener">教师排课表 ↗</a>
    <a class="tab teacher" href="verify.html" target="_blank" rel="noopener">核验结业卡 ↗</a>
  </nav>
  <section id="tab-course">
    <div class="coursemap" id="coursemap"></div>
    <div class="lesson-card">
      <div class="lesson-head">
        <span class="lesson-unit" id="lesson-unit"></span>
        <span class="lesson-goal" id="lesson-goal"></span>
        <span class="lesson-progress" id="lesson-progress"></span>
      </div>
      <h2 id="step-title"></h2>
      <div id="step-body" class="step-body"></div>
      <p id="step-prompt" class="step-prompt"></p>
      <div class="step-actions">
        <button id="step-do" class="primary" type="button"></button>
        <button id="step-next" class="primary" type="button" hidden>下一步</button>
      </div>
      <p id="step-feedback" class="step-feedback"></p>
      <p id="course-done" class="course-done" hidden>五课全部完成。去「自由创作」里自己玩吧。</p>
    </div>
    <div class="gradbox" id="gradbox" hidden>
      <h3>结业挑战 · 三题全对才算学完</h3>
      <div id="grad-tasks"></div>
      <p id="grad-status" class="hint"></p>
      <div id="grad-card" class="gradcard" hidden>
        <div id="certificate" class="certificate">
          <div class="cert-head">
            <span class="cert-brand">Nodon</span>
            <span class="cert-kind">AI 素养 · 结业证书</span>
          </div>
          <canvas id="cert-seal" class="cert-seal" width="96" height="96"></canvas>
          <div class="cert-body">
            <p class="cert-to">授予 <input id="cert-name" class="cert-name" type="text" maxlength="12" spellcheck="false" value="一位小小创作者" /></p>
            <p class="cert-line" id="cert-line-units">完成全部 5 课</p>
            <p class="cert-line" id="cert-line-audit">在审核挑战里抓到 0 次 AI 编造</p>
            <p class="cert-line" id="cert-line-grad">通过结业挑战 3 / 3</p>
            <p class="cert-code-label">成绩码（可粘贴核对）</p>
            <p class="cert-code" id="cert-code"></p>
            <p class="cert-short">把下面的校验短码抄到任务单上：<b id="cert-short"></b></p>
          </div>
          <div class="cert-foot">
            <span id="cert-date"></span>
            <span class="cert-note">课程统计为本地记录，成绩码绑定这一份作品</span>
          </div>
        </div>
        <div id="cert-slip" class="cert-slip">
          <div class="slip-title">作业栏（打印后手写）</div>
          <div class="slip-row"><span>姓名</span><i></i><span>班级</span><i></i><span>日期</span><i></i></div>
          <div class="slip-row"><span>教师核验短码</span><b id="slip-code">__________</b><span>（与证书上的短码一致）</span></div>
          <div class="slip-row"><span>三题</span><i></i><span>教师签收</span><i class="long"></i></div>
        </div>
        <pre id="grad-card-text" hidden></pre>
        <div class="row">
          <button id="grad-copy" type="button">复制文字</button>
          <button id="grad-print" type="button">打印结业凭证（A4）</button>
          <span class="hint">A4 一页：证书 + 作业栏（姓名/班级/短码/教师签收），不用再截图。</span>
        </div>
      </div>
    </div>
    <div class="lesson-tools">
      <button id="replay-unit" type="button">再学一遍这一课</button>
      <button id="start-graduation" type="button" hidden>开始结业挑战</button>
      <button id="reset-course" type="button">从头开始（清空进度）</button>
      <span id="course-tip" class="hint"></span>
    </div>
  </section>
  <section id="tab-lib" hidden>
    <h2>词表（用过一次的题组，下次直接用）</h2>
    <div class="liblist" id="lib-words"></div>
    <h2>关卡（存的是「原句 + 参数」，复用就是按同样输入再生成一次）</h2>
    <div class="liblist" id="lib-levels"></div>
    <h2>画作（在画板画的那几笔，可以带进游戏里）</h2>
    <div class="liblist" id="lib-drawings"></div>
    <p class="hint" id="lib-note">内容只存在这台设备上（localStorage），不上传、不需要账号。</p>
  </section>
  <section id="tab-free" hidden>
  <h2>① 学习向（按学科）· 每张卡都写了「这一关在训练什么」</h2>
  <div class="filters" id="filters">${filterHtml}</div>
  <div class="grid" id="templates">${templateHtml}</div>

  <h2>② AI 素养课：边玩边看懂 AI</h2>
  <div class="grid" id="lessons">${aiLessons.map(lesson => `
    <button class="card tpl lesson" data-phrase="${lesson.phrase.replace(/"/g, '&quot;')}">
      <span class="name">${lesson.title}</span>
      <span class="blurb">${lesson.concept}</span>
      <span class="tag subject">AI 素养</span>
    </button>`).join('')}</div>

  <h2>③ 或者直接说你要什么</h2>
  <div class="maker">
    <input id="ask" placeholder="例如：做一个猫追老鼠的游戏，别太难" maxlength="120">
    <button id="go">生成游戏</button>
  </div>
  <div class="status" id="status"></div>
  <div class="suggest" id="suggest" hidden>
    <p>选一个，我马上做（不用你再想句子）：</p>
    <div class="suggest-opts" id="suggest-opts"></div>
  </div>
  <div class="aibox" id="auditbox">
    <h3>审核挑战 · 找出 AI 编的那一条</h3>
    <p id="audit-question"></p>
    <div class="chips" id="audit-options"></div>
    <p id="audit-result"></p>
    <p class="hint" id="audit-score"></p>
  </div>
  <div class="aibox" id="aibox">
    <h3 id="ai-title">AI 知识卡</h3>
    <div id="ai-concept"></div>
    <p id="ai-evidence"></p>
    <p id="ai-task"></p>
  </div>
  <div class="intent" id="intent">
    <h3>AI 的理解（点 ✕ 删掉，改数字再生成）</h3>
    <div class="chips" id="chips"></div>
    <ul id="why"></ul>
    <ul class="ignored" id="ignored"></ul>
    <div class="maker" style="margin-top:10px">
      <button id="apply" type="button">按这些要求重新生成</button>
      <button id="save-words" type="button">存这份词表</button>
      <button id="save-level" type="button">存这一关</button>
    </div>
  </div>
  <div class="hint">点模板会把句子填进输入框；点「生成游戏」由本机模型解析 → 程序校验 → 生成单文件游戏。</div>

  <h2>④ 作品库（${cards.length} 个）</h2>
  <div class="grid" id="gallery">${cardHtml}</div>
  </section>
</main>
<footer>方块像素风格由程序生成 · 无外部素材 · 全部离线可玩</footer>
<script>
${ISO_SOURCE}

// ---- 课程引擎（逐步门控；门控规则与 src/m1/course.ts 一致）----
const COURSE = ${JSON.stringify(course)};
const COURSE_KEY = 'nodon.course.v1';
const tabs = {
  course: document.getElementById('tab-course'),
  free: document.getElementById('tab-free'),
  courseBtn: document.getElementById('tab-course-btn'),
  freeBtn: document.getElementById('tab-free-btn'),
  lib: document.getElementById('tab-lib'),
  libBtn: document.getElementById('tab-lib-btn'),
};
let courseState = loadCourseState();
let auditAnswered = false;
function loadCourseState() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(COURSE_KEY) || 'null');
    if (raw && typeof raw.unitIndex === 'number' && typeof raw.stepIndex === 'number' && Array.isArray(raw.done)) return raw;
  } catch (error) { /* 忽略 */ }
  return { unitIndex: 0, stepIndex: 0, done: [] };
}
function saveCourseState() {
  try { window.localStorage.setItem(COURSE_KEY, JSON.stringify(courseState)); } catch (error) { /* 忽略 */ }
}
function courseTotal() { return COURSE.units.reduce((sum, unit) => sum + unit.steps.length, 0); }
function unitStepIds(unit) { return unit.steps.map(step => step.id); }
function isUnitComplete(index) {
  const unit = COURSE.units[index];
  if (!unit) return false;
  const done = courseState.done;
  return unitStepIds(unit).every(id => done.includes(id));
}
function isUnitUnlocked(index) { return index === 0 ? true : isUnitComplete(index - 1); }
function courseMapEntries() {
  return COURSE.units.map((unit, index) => {
    const total = unit.steps.length;
    const done = unitStepIds(unit).filter(id => courseState.done.includes(id)).length;
    const status = isUnitComplete(index) ? 'done' : index === courseState.unitIndex ? 'current'
      : isUnitUnlocked(index) ? 'unlocked' : 'locked';
    return { id: unit.id, title: unit.title, group: unit.group || '', status: status, done: done, total: total };
  });
}
function renderCourseMap() {
  const box = document.getElementById('coursemap');
  if (!box) return;
  box.textContent = '';
  let lastGroup = null;
  for (const [index, entry] of courseMapEntries().entries()) {
    // 按单元分组显示：孩子能看出"这一单元学完了没有"
    const group = entry.group || '';
    if (group !== lastGroup) {
      const label = document.createElement('div');
      label.className = 'group';
      label.textContent = group;
      box.appendChild(label);
      lastGroup = group;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'unit ' + entry.status;
    const title = document.createElement('span');
    title.className = 'u-title';
    title.textContent = (entry.status === 'done' ? '✓ ' : entry.status === 'locked' ? '🔒 ' : '') + entry.title;
    const meta = document.createElement('span');
    meta.className = 'u-meta';
    meta.textContent = entry.status === 'locked' ? '完成上一课才解锁' : entry.done + ' / ' + entry.total + ' 步';
    button.appendChild(title); button.appendChild(meta);
    if (entry.status !== 'locked') {
      button.addEventListener('click', () => {
        courseState = goToUnitState(index);
        saveCourseState();
        renderStep();
      });
    }
    box.appendChild(button);
  }
}
function goToUnitState(index) {
  if (!isUnitUnlocked(index)) return courseState;
  if (isUnitComplete(index)) return { unitIndex: index, stepIndex: 0, done: courseState.done };
  const unit = COURSE.units[index];
  const firstUndone = unit.steps.findIndex(step => !courseState.done.includes(step.id));
  return { unitIndex: index, stepIndex: firstUndone < 0 ? 0 : firstUndone, done: courseState.done };
}
function replayUnitState(index) {
  const unit = COURSE.units[index];
  if (!unit) return courseState;
  const removed = unitStepIds(unit);
  // 复习第 N 课会清掉第 N 课，于是第 N+1 课重新变成"未解锁"——课程是顺序的，这是对的
  return { unitIndex: index, stepIndex: 0, done: courseState.done.filter(id => !removed.includes(id)) };
}
function currentStep() {
  const unit = COURSE.units[courseState.unitIndex];
  if (!unit) return null;
  const step = unit.steps[courseState.stepIndex];
  if (!step) return null;
  return { unit: unit, step: step };
}
function showTab(name) {
  tabs.course.hidden = name !== 'course';
  tabs.free.hidden = name !== 'free';
  if (tabs.lib) tabs.lib.hidden = name !== 'lib';
  tabs.courseBtn.className = name === 'course' ? 'tab active' : 'tab';
  tabs.freeBtn.className = name === 'free' ? 'tab active' : 'tab';
  if (tabs.libBtn) tabs.libBtn.className = name === 'lib' ? 'tab active' : 'tab';
  if (name === 'lib') renderLibrary();
}
tabs.courseBtn.addEventListener('click', () => showTab('course'));
tabs.freeBtn.addEventListener('click', () => showTab('free'));
if (tabs.libBtn) tabs.libBtn.addEventListener('click', () => showTab('lib'));

const stepTitle = document.getElementById('step-title');
const stepBody = document.getElementById('step-body');
const stepPrompt = document.getElementById('step-prompt');
const stepDo = document.getElementById('step-do');
const stepNext = document.getElementById('step-next');
const stepFeedback = document.getElementById('step-feedback');
const lessonUnit = document.getElementById('lesson-unit');
const lessonGoal = document.getElementById('lesson-goal');
const lessonProgress = document.getElementById('lesson-progress');
const courseDone = document.getElementById('course-done');

function renderStep() {
  renderCourseMap();
  refreshReplayLabel();
  refreshGraduationEntry();
  const current = currentStep();
  if (current === null) {
    courseDone.hidden = false;
    stepNext.hidden = true; stepDo.hidden = true;
    return;
  }
  const { unit, step } = current;
  // 当前课必须已解锁（防手改 localStorage 跳课）
  if (!isUnitUnlocked(courseState.unitIndex)) {
    courseState = { unitIndex: 0, stepIndex: 0, done: courseState.done };
    saveCourseState();
    renderStep();
    return;
  }
  lessonUnit.textContent = unit.title;
  lessonGoal.textContent = '本课目标：' + unit.goal;
  lessonProgress.textContent = (courseState.done.length + 1) + ' / ' + courseTotal();
  stepTitle.textContent = step.title || (step.type === 'do' ? '动手试试' : '');
  stepBody.textContent = step.body || '';
  stepPrompt.textContent = step.prompt || '';
  stepPrompt.hidden = !step.prompt;
  stepFeedback.className = 'step-feedback';
  stepFeedback.textContent = '';
  if (step.type === 'do') {
    stepDo.hidden = false;
    stepDo.textContent = step.button || '做这一步';
    stepDo.dataset.action = step.action || '';
    if (step.text) stepDo.dataset.text = step.text;
    stepDo.dataset.expectFailure = step.expectFailure ? '1' : '0';
    // 生成类步骤要去"自由创作"里执行（那里有输入框与标签）
    stepNext.hidden = false;
    stepNext.disabled = true;
  } else {
    stepDo.hidden = true;
    stepNext.hidden = false;
    stepNext.disabled = false;
    stepNext.textContent = '知道了';
  }
  courseDone.hidden = true;
}
function courseAdvance(event, context) {
  const current = currentStep();
  if (current === null) return;
  const step = current.step;
  const satisfied = (() => {
    if (step.type !== 'do') return event === 'click';
    if (step.action === 'generate') return event === 'generate' && (step.expectFailure ? context !== true : context === true);
    if (step.action === 'remix') return event === 'remix' && context === true;
    if (step.action === 'audit') return event === 'audit' && auditAnswered === true;
    if (step.action === 'play') return event === 'play';
    return false;
  })();
  if (!satisfied) return;
  const done = courseState.done.includes(step.id) ? courseState.done : courseState.done.concat([step.id]);
  stepFeedback.textContent = step.feedback;
  stepFeedback.className = 'step-feedback on';
  let nextStepIndex = courseState.stepIndex + 1;
  let nextUnitIndex = courseState.unitIndex;
  if (nextStepIndex >= current.unit.steps.length) { nextUnitIndex += 1; nextStepIndex = 0; }
  if (nextUnitIndex >= COURSE.units.length) {
    courseState = { unitIndex: courseState.unitIndex, stepIndex: courseState.stepIndex, done: done };
    saveCourseState();
    setTimeout(() => { courseDone.hidden = false; stepNext.hidden = true; stepDo.hidden = true; }, 400);
    return;
  }
  courseState = { unitIndex: nextUnitIndex, stepIndex: nextStepIndex, done: done };
  saveCourseState();
  // 让孩子看见反馈再进下一步
  setTimeout(renderStep, 650);
}
stepNext.addEventListener('click', () => courseAdvance('click'));
stepDo.addEventListener('click', () => {
  const action = stepDo.dataset.action;
  const current = currentStep();
  if (!current) return;
  if (action === 'generate') {
    // 去自由创作页把这句话填进输入框，并提示孩子按生成
    showTab('free');
    ask.value = stepDo.dataset.text || '';
    ask.focus();
    stepFeedback.textContent = '已填入「' + ask.value + '」。按下面的「生成游戏」，回到这里会自动继续。';
    stepFeedback.className = 'step-feedback on';
    awaitGenerate = true;
    return;
  }
  if (action === 'remix') {
    showTab('free');
    stepFeedback.textContent = '在「AI 的理解」里改一枚标签，然后按「按这些要求重新生成」。做完回来点下一步。';
    stepFeedback.className = 'step-feedback on';
    awaitRemix = true;
    return;
  }
  if (action === 'audit') {
    showTab('free');
    stepFeedback.textContent = '去「审核挑战」点出 AI 编的那一条，然后回来点「下一步」。';
    stepFeedback.className = 'step-feedback on';
    return;
  }
  if (action === 'play') {
    showTab('free');
    courseAdvance('play');
    return;
  }
});
const replayButton = document.getElementById('replay-unit');
function refreshReplayLabel() {
  if (!replayButton) return;
  const unit = COURSE.units[courseState.unitIndex];
  replayButton.textContent = unit ? '再学一遍「' + unit.title + '」' : '再学一遍这一课';
}
const resetButton2 = document.getElementById('reset-course');
if (replayButton) {
  replayButton.addEventListener('click', () => {
    courseState = replayUnitState(courseState.unitIndex);
    saveCourseState();
    renderStep();
  });
}
if (resetButton2) {
  resetButton2.addEventListener('click', () => {
    if (!window.confirm('清空全部课程进度，从头开始？')) return;
    courseState = { unitIndex: 0, stepIndex: 0, done: [] };
    saveCourseState();
    renderStep();
  });
}
// ---- 结业挑战（三题，全部程序判定）----
const GRADUATION = ${JSON.stringify(graduation)};
const GRAD_QUIZ = ${JSON.stringify(gradQuiz)};
const GRAD_KEY = 'nodon.graduation.v1';
const gradBox = document.getElementById('gradbox');
const gradTasks = document.getElementById('grad-tasks');
const gradStatus = document.getElementById('grad-status');
const gradCard = document.getElementById('grad-card');
const gradCardText = document.getElementById('grad-card-text');
const startGraduation = document.getElementById('start-graduation');
const gradCopy = document.getElementById('grad-copy');
let gradResults = loadGradResults();

function loadGradResults() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(GRAD_KEY) || 'null');
    if (raw && typeof raw === 'object') return raw;
  } catch (error) { /* 忽略 */ }
  return {};
}
function saveGradResults() {
  try { window.localStorage.setItem(GRAD_KEY, JSON.stringify(gradResults)); } catch (error) { /* 忽略 */ }
}
function auditStatsForCard() {
  try {
    const raw = JSON.parse(window.localStorage.getItem('nodon.audit.v1') || 'null');
    if (raw) return { caught: raw.caught || 0, tried: raw.tried || 0 };
  } catch (error) { /* 忽略 */ }
  return { caught: 0, tried: 0 };
}
function gradAllPassed() {
  return GRADUATION.tasks.every(task => gradResults[task.id] && gradResults[task.id].pass === true);
}
function renderGradResult(taskId, result) {
  const node = document.querySelector('[data-grad-result="' + taskId + '"]');
  if (node) node.textContent = (result.pass ? '✔ ' : '✘ ') + result.reason;
  if (result.pass) {
    const box = document.querySelector('[data-grad-task="' + taskId + '"]');
    if (box) box.classList.add('done');
  }
}
function renderGraduation() {
  if (gradBox === null) return;
  gradTasks.textContent = '';
  for (const task of GRADUATION.tasks) {
    const box = document.createElement('div');
    box.className = 'gradtask' + (gradResults[task.id] && gradResults[task.id].pass ? ' done' : '');
    box.dataset.gradTask = task.id;
    const title = document.createElement('div');
    title.className = 't-title'; title.textContent = task.title;
    const prompt = document.createElement('div');
    prompt.className = 't-prompt'; prompt.textContent = task.prompt;
    box.appendChild(title); box.appendChild(prompt);

    if (task.expect.kind === 'fabricatedField') {
      // 第二题：选项来自真实的 E4B 输出（fixture），由程序构造
      const opts = document.createElement('div');
      opts.className = 't-opts';
      if (GRAD_QUIZ) {
        const answer = GRAD_QUIZ.options.find(option => option.fabricated);
        for (const option of GRAD_QUIZ.options) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = option.text;
          button.addEventListener('click', () => {
            // 判定本身就在数据里：点中的是不是那条 fabricated（与 Node 侧同一份构造结果）
            const correct = option.fabricated === true;
            const result = correct
              ? { pass: true, reason: answer ? answer.explain : '答对了' }
              : { pass: false, reason: option.text + '：这条是真的（' + option.explain + '）' };
            gradResults[task.id] = result; saveGradResults();
            // 答错可以再点（界面上也这么说）；答对了才锁住
            if (correct) {
              for (const node of opts.children) node.disabled = true;
              button.classList.add('ok');
              if (answer) {
                for (const [index, other] of GRAD_QUIZ.options.entries()) {
                  if (other.fabricated && opts.children[index]) opts.children[index].classList.add('ok');
                }
              }
            } else {
              button.classList.add('no');
              button.disabled = true;
            }
            renderGradResult(task.id, result);
            maybeFinishGraduation();
          });
          opts.appendChild(button);
        }
      }
      box.appendChild(opts);
    } else if (task.expect.kind === 'recipe' && task.startText !== undefined) {
      // 第三题：改标签 → 用 /remix 判定（不经过模型）
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '把箱子改成 3 个，重新生成';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          // 判定走 /grade（Node 侧 checkRemix，与课程门控同一套规则）
          const response = await fetch('/grade', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'remix', text: task.startText, edits: { boxes: 3 }, expected: task.expect.recipeId }),
          });
          const result = await response.json();
          gradResults[task.id] = result; saveGradResults();
          if (result.pass !== true) button.disabled = false;
          renderGradResult(task.id, result);
          maybeFinishGraduation();
        } catch (error) {
          button.disabled = false;
        }
      });
      const opts = document.createElement('div');
      opts.className = 't-opts';
      opts.appendChild(button);
      box.appendChild(opts);
    } else {
      // 第一题：孩子自己写一句话
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = task.hint || '写一句话';
      const opts = document.createElement('div');
      opts.className = 't-opts';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '交卷';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const response = await fetch('/grade', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'clear', text: input.value, expected: task.expect.recipeId }),
          });
          const result = await response.json();
          gradResults[task.id] = result; saveGradResults();
          // 只有通过了才锁；没过必须能改（否则界面上写着"可以重试"却点不动）
          if (result.pass) { input.disabled = true; button.disabled = true; }
          else { button.disabled = false; }
          renderGradResult(task.id, result);
          maybeFinishGraduation();
        } catch (error) {
          button.disabled = false;
        }
      });
      opts.appendChild(button);
      box.appendChild(input);
      box.appendChild(opts);
    }

    const result = document.createElement('div');
    result.className = 't-result';
    result.dataset.gradResult = task.id;
    const saved = gradResults[task.id];
    if (saved) result.textContent = (saved.pass ? '✔ ' : '✘ ') + saved.reason;
    box.appendChild(result);
    gradTasks.appendChild(box);
  }
  gradStatus.textContent = gradAllPassed() ? '三题全部通过。' : '三题都要通过（可以改答案重试）。';
  gradBox.hidden = false;
  if (gradAllPassed()) showGraduationCard();
}
function maybeFinishGraduation() {
  const remaining = GRADUATION.tasks.filter(task => !(gradResults[task.id] && gradResults[task.id].pass)).length;
  gradStatus.textContent = gradAllPassed() ? '三题全部通过。' : '还有 ' + remaining + ' 题没过，改完再交一次就行。';
  if (gradAllPassed()) showGraduationCard();
}
let graduationCardText = '';
async function showGraduationCard() {
  if (gradCard.hidden === false) return;
  const stats = auditStatsForCard();
  // 结业范围内的课数（不是整门课程）：结业只要求某个单元学完
  const scopeGroup = (COURSE.graduation && COURSE.graduation.afterGroup) || '';
  const scopeIndexes = COURSE.units
    .map(function (unit, index) { return { unit: unit, index: index }; })
    .filter(function (entry) { return scopeGroup === '' || entry.unit.group === scopeGroup; });
  const unitsDone = scopeIndexes.filter(function (entry) { return isUnitComplete(entry.index); }).length;
  const unitsTotal = scopeIndexes.length;
  // 结业卡由 /grade 生成（同一份 buildGraduationCard，含可核对的挑战码）
  let semanticHash = 'sha256:' + '0'.repeat(64);
  try {
    const last = JSON.parse(window.localStorage.getItem('nodon.lastgame.v1') || 'null');
    if (last && typeof last.semanticHash === 'string') semanticHash = last.semanticHash;
  } catch (error) { /* 忽略 */ }
  try {
    const response = await fetch('/grade', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'card', scopeGroup: scopeGroup, unitsDone: unitsDone, unitsTotal: unitsTotal,
        auditCaught: stats.caught, auditTried: stats.tried, graduated: true,
        scoreMoves: 12, scoreTicks: 900, gameSemanticHash: semanticHash,
      }),
    });
    const card = await response.json();
    graduationCardText = String(card.text || '');
    gradCardText.textContent = graduationCardText;
    renderCertificate({
      unitsDone: unitsDone, unitsTotal: unitsTotal, scopeGroup: scopeGroup,
      caught: stats.caught, tried: stats.tried,
      code: String(card.code || ''), shortCheck: String(card.shortCheck || ''),
    });
    gradCard.hidden = false;
  } catch (error) {
    gradStatus.textContent = '结业卡生成失败：' + error.message;
  }
}
// ---- 结业证书：填内容、画印章、记住名字、打印 ----
const certName = document.getElementById('cert-name');
const certCode = document.getElementById('cert-code');
const certShort = document.getElementById('cert-short');
const slipCode = document.getElementById('slip-code');
const certSeal = document.getElementById('cert-seal');
const certDate = document.getElementById('cert-date');
const NAME_KEY = 'nodon.name.v1';

function certHash(x, y, salt) {
  let hash = (x | 0) * 374761393 + (y | 0) * 668265263 + (salt | 0) * 2147483647;
  hash = (hash ^ (hash >>> 13)) * 1274126177;
  hash = hash ^ (hash >>> 16);
  return (hash >>> 0) / 4294967296;
}
/**
 * 印章：用方块拼一个卡皮巴拉头像 + 一圈"像素齿"。
 * 全部 fillRect、噪点由 certHash 决定（不用随机数），所以每次打开长得一样。
 */
function drawSeal() {
  if (!certSeal || typeof certSeal.getContext !== 'function') return;
  const ctx = certSeal.getContext('2d');
  const size = certSeal.width;
  ctx.clearRect(0, 0, size, size);
  // 外圈：方块齿
  const cell = 8;
  for (let index = 0; index < size / cell; index += 1) {
    const on = certHash(index, 0, 7) > 0.5;
    ctx.fillStyle = on ? '#1F6E3A' : '#C9E7D2';
    ctx.fillRect(index * cell, 0, cell - 1, 4);
    ctx.fillRect(index * cell, size - 4, cell - 1, 4);
    ctx.fillRect(0, index * cell, 4, cell - 1);
    ctx.fillRect(size - 4, index * cell, 4, cell - 1);
  }
  // 中心：方块头像
  ctx.fillStyle = '#8A5A36';
  ctx.fillRect(24, 30, 48, 40);
  ctx.fillStyle = '#C08A5A';
  ctx.fillRect(28, 26, 40, 12);
  ctx.fillStyle = '#20180F';
  ctx.fillRect(36, 44, 6, 6);
  ctx.fillRect(54, 44, 6, 6);
  ctx.fillRect(44, 56, 8, 4);
  // 底部一句话（像素字块）
  ctx.fillStyle = '#1F6E3A';
  for (let index = 0; index < 10; index += 1) {
    if (certHash(index, 9, 3) > 0.35) ctx.fillRect(26 + index * 5, 76, 3, 3);
  }
}
function renderCertificate(data) {
  const units = document.getElementById('cert-line-units');
  const audit = document.getElementById('cert-line-audit');
  const gradLine = document.getElementById('cert-line-grad');
  // 写清"哪个单元学完了几课"——不能写成"完成全部 N 课（x / N）"（曾经自相矛盾）
  if (units) {
    const scope = data.scopeGroup ? data.scopeGroup + '：' : '';
    units.textContent = scope + '完成 ' + data.unitsDone + ' / ' + data.unitsTotal + ' 课' +
      (data.unitsDone >= data.unitsTotal ? '（全学完）' : '');
  }
  if (audit) audit.textContent = data.tried === 0
    ? '在审核挑战里还没遇到 AI 编造的内容'
    : '在审核挑战里抓到 ' + data.caught + ' / ' + data.tried + ' 次 AI 编造';
  if (gradLine) gradLine.textContent = '通过结业挑战 3 / 3：说清楚 · 抓幻觉 · 会改';
  if (certCode) certCode.textContent = data.code;
  if (certShort) certShort.textContent = String(data.shortCheck || '—');
  if (slipCode) slipCode.textContent = String(data.shortCheck || '__________');
  if (certDate) {
    const now = new Date();
    certDate.textContent = now.getFullYear() + ' 年 ' + (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日';
  }
  if (certName) {
    try {
      const saved = window.localStorage.getItem(NAME_KEY);
      if (saved) certName.value = saved;
    } catch (error) { /* 忽略 */ }
  }
  drawSeal();
}
if (certName) {
  certName.addEventListener('change', () => {
    try { window.localStorage.setItem(NAME_KEY, certName.value.slice(0, 12)); } catch (error) { /* 忽略 */ }
  });
}
const gradPrint = document.getElementById('grad-print');
if (gradPrint) gradPrint.addEventListener('click', () => { try { window.print(); } catch (error) { /* 忽略 */ } });

if (gradCopy) {
  gradCopy.addEventListener('click', () => {
    try { if (navigator.clipboard) navigator.clipboard.writeText(graduationCardText); } catch (error) { /* 忽略 */ }
  });
}
// 结业门槛：数据驱动（默认全部单元；课程里声明了 afterGroup 就只要求那个单元）
function graduationReady() {
  const after = COURSE.graduation && COURSE.graduation.afterGroup;
  if (!after) return COURSE.units.every((unit, index) => isUnitComplete(index));
  const targets = COURSE.units.map((unit, index) => ({ unit: unit, index: index })).filter(entry => entry.unit.group === after);
  if (targets.length === 0) return false;
  return targets.every(entry => isUnitComplete(entry.index));
}
function refreshGraduationEntry() {
  if (!startGraduation) return;
  const ready = graduationReady();
  // 已经通过三题：直接展示结业卡（证书是能留着的纪念，不该每次都要重新点开）
  if (ready && gradAllPassed()) {
    startGraduation.hidden = true;
    if (gradBox.hidden) renderGraduation();
    return;
  }
  startGraduation.hidden = !ready;
  startGraduation.textContent = '开始结业挑战（3 题）';
}
if (startGraduation) {
  startGraduation.addEventListener('click', () => { renderGraduation(); startGraduation.hidden = true; });
}

let awaitGenerate = false;
let awaitRemix = false;
showTab('course');
renderStep();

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

// 按"训练什么"筛选卡片
const filterButtons = [...document.querySelectorAll('.chip-filter')];
const templateCards = [...document.querySelectorAll('#templates .card.tpl')];
filterButtons.forEach(button => button.addEventListener('click', () => {
  const group = button.dataset.filter;
  filterButtons.forEach(other => other.classList.toggle('on', other === button));
  for (const card of templateCards) card.hidden = group !== 'all' && card.dataset.group !== group;
}));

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
  if (kind === 'keyboard') { ctx.fillRect(canvas.width / 2 - 18, canvas.height * 0.34, 36, 20); ctx.fillStyle = '#3B2A1A'; ctx.fillRect(canvas.width / 2 - 14, canvas.height * 0.38, 28, 4); }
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
    'sequence@1': ['#FACC15', '#94A3B8', '#22C55E', '#2563EB'],
    'typing@1': ['#F8FAFC', '#0EA5E9', '#16A34A', '#D1D5DB'],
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

// 意图面板：把 AI 的理解变成可改的东西（重物化不经过模型）
const aiBox = document.getElementById('aibox');
const aiTitle = document.getElementById('ai-title');
const aiConcept = document.getElementById('ai-concept');
const aiEvidence = document.getElementById('ai-evidence');
const aiTask = document.getElementById('ai-task');
${LIBRARY_CLIENT}
const saveWordsButton = document.getElementById('save-words');
const saveLevelButton = document.getElementById('save-level');
if (saveWordsButton) {
  saveWordsButton.addEventListener('click', () => {
    const words = lastGeneration && lastGeneration.words;
    if (!words || words.length === 0) { showTab('lib'); setLibNote('这一版没有词表。先做一个打字游戏（可以带「用这些词：…」）。'); return; }
    showTab('lib');
    libAddWords('', words);
  });
}
if (saveLevelButton) {
  saveLevelButton.addEventListener('click', () => {
    if (!lastGeneration || lastGeneration.recipeId === '') { showTab('lib'); setLibNote('还没有可存的关卡：先生成一个。'); return; }
    showTab('lib');
    libAddLevel({ text: lastGeneration.text, edits: lastGeneration.edits, recipeId: lastGeneration.recipeId, semanticHash: lastGeneration.semanticHash });
  });
}

// ---- 审核挑战：把"AI 会瞎说"变成一关 ----
const auditBox = document.getElementById('auditbox');
const auditQuestion = document.getElementById('audit-question');
const auditOptions = document.getElementById('audit-options');
const auditResult = document.getElementById('audit-result');
const auditScore = document.getElementById('audit-score');
const AUDIT_KEY = 'nodon.audit.v1';
function auditStats() {
  try { return JSON.parse(window.localStorage.getItem(AUDIT_KEY) || '{"caught":0,"tried":0}'); }
  catch (error) { return { caught: 0, tried: 0 }; }
}
function auditRecord(caught) {
  const stats = auditStats();
  stats.tried += 1;
  if (caught) stats.caught += 1;
  try { window.localStorage.setItem(AUDIT_KEY, JSON.stringify(stats)); } catch (error) { /* 忽略 */ }
  return stats;
}
function renderAudit(quiz) {
  if (!quiz) { auditBox.className = 'aibox'; return; }
  auditQuestion.textContent = quiz.question;
  auditResult.textContent = '';
  auditOptions.textContent = '';
  let answered = false;
  for (const option of quiz.options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip opt';
    button.textContent = option.text;
    button.addEventListener('click', () => {
      if (answered) return;
      answered = true;
      const correct = option.fabricated;
      button.classList.add(correct ? 'correct' : 'wrong');
      // 全选后把正确的那条标出来，并给出理由
      for (const [index, other] of quiz.options.entries()) {
        const node = auditOptions.children[index];
        if (node) {
          node.disabled = true;
          if (other.fabricated) node.classList.add('correct');
        }
      }
      const right = quiz.options.find(item => item.fabricated);
      auditResult.textContent = (correct ? '抓到了！' : '不是这条。') + (right ? ' 正确的那条是「' + right.text + '」：' + right.explain : '');
      auditAnswered = true;
      const stats = auditRecord(correct);
      auditScore.textContent = '你一共抓到 ' + stats.caught + ' / ' + stats.tried + ' 次。' + quiz.concept;
    });
    auditOptions.appendChild(button);
  }
  auditBox.className = 'aibox on';
}
function renderAiCard(card) {
  if (!card) { aiBox.className = 'aibox'; return; }
  aiTitle.textContent = 'AI 知识卡 · ' + card.title;
  aiConcept.textContent = card.concept;
  aiEvidence.textContent = '刚刚发生：' + card.evidence;
  aiTask.textContent = '你能试试：' + card.task;
  aiBox.className = 'aibox on';
}
const intentBox = document.getElementById('intent');
const chipsBox = document.getElementById('chips');
const whyBox = document.getElementById('why');
const ignoredBox = document.getElementById('ignored');
const applyButton = document.getElementById('apply');
let lastText = '';
let lastChips = [];

const MODE_READONLY = new Set(['玩法']);

function renderIntent(intent) {
  if (!intent) { intentBox.className = 'intent'; return; }
  lastChips = intent.chips || [];
  chipsBox.textContent = '';
  for (const chip of lastChips) {
    const node = document.createElement('span');
    node.className = 'chip';
    const label = document.createElement('b');
    label.textContent = chip.label;
    node.appendChild(label);
    if (chip.kind === 'number' || chip.kind === 'count') {
      const input = document.createElement('input');
      input.type = 'number';
      input.dataset.key = chip.key;
      input.value = String(chip.value);
      if (chip.minimum !== undefined) input.min = String(chip.minimum);
      if (chip.maximum !== undefined) input.max = String(chip.maximum);
      input.addEventListener('change', () => { input.dataset.dirty = '1'; });
      node.appendChild(input);
    } else if (chip.kind === 'list' || Array.isArray(chip.value)) {
      // 题组：多行文本，一行一个（汉字=拼音 也可以）
      const area = document.createElement('textarea');
      area.dataset.key = chip.key;
      area.rows = Math.min(6, Math.max(2, (chip.value || []).length));
      area.value = (chip.value || []).join(String.fromCharCode(10));
      node.appendChild(area);
    } else if (Array.isArray(chip.options) && chip.options.length > 0) {
      const select = document.createElement('select');
      select.dataset.key = chip.key;
      for (const option of chip.options) {
        const item = document.createElement('option');
        item.value = option.value;
        item.textContent = option.label;
        if (option.value === chip.value) item.selected = true;
        select.appendChild(item);
      }
      select.addEventListener('change', () => { select.dataset.dirty = '1'; });
      node.appendChild(select);
    } else {
      const value = document.createElement('span');
      value.textContent = String(chip.value);
      node.appendChild(value);
    }
    if (chip.removable) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '✕';
      remove.title = '删掉这条要求';
      remove.addEventListener('click', () => {
        node.dataset.removed = '1';
        node.style.opacity = '0.35';
        node.style.textDecoration = 'line-through';
      });
      node.appendChild(remove);
    }
    node.dataset.key = chip.key;
    node.dataset.removable = chip.removable ? '1' : '0';
    chipsBox.appendChild(node);
  }
  whyBox.textContent = '';
  for (const line of intent.why || []) {
    const item = document.createElement('li');
    item.textContent = line;
    whyBox.appendChild(item);
  }
  ignoredBox.textContent = '';
  for (const item of intent.ignored || []) {
    const line = document.createElement('li');
    line.textContent = item.text;
    ignoredBox.appendChild(line);
  }
  intentBox.className = 'intent on';
}

function collectEdits() {
  const edits = {};
  for (const node of chipsBox.children) {
    const key = node.dataset.key;
    if (node.dataset.removed === '1') { edits[key] = null; continue; }
    const input = node.querySelector('input');
    if (input && input.dataset.dirty === '1') edits[key] = Number(input.value);
    const select = node.querySelector('select');
    if (select && select.dataset.dirty === '1') edits[key] = select.value;
    const area = node.querySelector('textarea');
    if (area && area.dataset.dirty === '1') {
      edits[key] = area.value.split(/[\s、,，;；]+/).map(line => line.trim()).filter(Boolean);
    }
  }
  return edits;
}

if (applyButton) {
  applyButton.addEventListener('click', async () => {
    // 允许零改动：模型没听懂时，孩子点这一下就能用规则解析器 + 当前标签重新生成
    const edits = collectEdits();
    applyButton.disabled = true;
    status.className = 'status on';
    status.textContent = '按你的改动重新生成（这一步不用 AI，程序直接算）…';
    try {
      const response = await fetch('/remix', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: lastText, edits }),
      });
      const payload = await response.json();
      if (!response.ok || payload.ok !== true) {
        const FRIENDLY = {
          E_MODIFIER_WRITE_PATH: '这个玩法改不了这条要求，试着把它删掉',
          E_NOT_PLAYABLE: '这组要求做不出能玩的关卡（比如目标达不到、出口走不到）',
          E_NO_REWARD: '这个玩法必须有奖励，别把奖励都删掉',
          E_UNREACHABLE_GOAL: '目标分太高了，按现在的奖励拿不到',
          clarify: '这组要求互相冲突，删掉其中一条再试',
        };
        const raw = String(payload.reason ?? payload.error ?? '未知原因');
        const key = Object.keys(FRIENDLY).find(item => raw.includes(item));
        status.textContent = '这组要求生成不了：' + (key === undefined ? raw : FRIENDLY[key]);
        if (key === undefined) status.textContent += '（' + raw + '）';
        renderIntent(payload.intent);
        applyButton.disabled = false;
        return;
      }
      status.textContent = '完成：' + payload.summary + ' → 正在打开…';
      renderIntent(payload.intent);
      window.open(encodeURI(payload.file), '_blank', 'noopener');
      applyButton.disabled = false;
      finishStep('remix');
    } catch (error) {
      status.textContent = '请求失败：' + error.message;
      applyButton.disabled = false;
    }
  });
}

/**
 * 生成/重生成成功后推进课程步。
 * 关键：**不切走页面、不刷新**——孩子要留在原地读完 AI 的理解与知识卡。
 * 课程页的进度会在下次切过去时按 courseState 重画。
 */
function finishStep(kind) {
  const wasWaiting = kind === 'generate' ? awaitGenerate : awaitRemix;
  if (kind === 'generate') awaitGenerate = false; else awaitRemix = false;
  if (!wasWaiting) return;
  courseAdvance(kind, true);
  // courseAdvance 会在 650ms 后重画步骤并清掉反馈，所以这句晚一点再说
  setTimeout(() => {
    stepFeedback.textContent = '这一步做完了，可以继续。回「课程」页看下一步。';
    stepFeedback.className = 'step-feedback on';
  }, 750);
}

const suggestBox = document.getElementById('suggest');
const suggestOpts = document.getElementById('suggest-opts');

/**
 * 澄清时把 2–3 个"能做的玩法"渲染成按钮。
 * 点一下就把那句完整的话填进输入框并直接生成——8 岁孩子不该被要求"再想一句更好的"。
 */
function renderSuggestions(list) {
  suggestOpts.textContent = '';
  if (!Array.isArray(list) || list.length === 0) { suggestBox.hidden = true; return; }
  for (const option of list) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = option.label;
    button.title = option.text;
    button.addEventListener('click', () => {
      ask.value = option.text;
      suggestBox.hidden = true;
      go.click();
    });
    suggestOpts.appendChild(button);
  }
  suggestBox.hidden = false;
}

// 生成
const go = document.getElementById('go');
const status = document.getElementById('status');
go.addEventListener('click', async () => {
  const text = ask.value.trim();
  if (text === '') { status.className = 'status on'; status.textContent = '先写一句你想要什么。'; return; }
  lastText = text;
  go.disabled = true;
  status.className = 'status on';
  status.textContent = '正在让本机模型解析（约 1–3 秒）…';
  suggestBox.hidden = true;
  try {
    const response = await fetch('/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
    });
    const payload = await response.json();
    if (!response.ok || payload.ok !== true) {
      // 给孩子看的话里不能出现 reasonCode（"clarify/low_information"是给开发者看的）
      const raw = String(payload.reason ?? payload.error ?? '未知原因');
      const hasOptions = Array.isArray(payload.suggestions) && payload.suggestions.length > 0;
      if (hasOptions || raw.startsWith('clarify')) status.textContent = '这句话我没听清要哪种玩法（不是你的错，是我没懂）。';
      else if (raw.startsWith('unsupported')) status.textContent = '这个我做不了：' + (payload.brief?.unsupported === undefined ? '' : '（' + payload.brief.unsupported + '）');
      else status.textContent = '没能生成：' + raw;
      renderIntent(payload.intent);
      renderAiCard(payload.aiCard);
      renderAudit(payload.audit);
      renderSuggestions(payload.suggestions);
      go.disabled = false;
      return;
    }
    status.textContent = '完成：' + payload.summary + ' → 正在打开…';
    renderSuggestions([]);
    renderIntent(payload.intent);
    renderAiCard(payload.aiCard);
    renderAudit(payload.audit);
    window.open(encodeURI(payload.file), '_blank', 'noopener');
    // 请求期间禁用按钮；以前靠刷新把它"解锁"，不刷新就必须显式解锁
    go.disabled = false;
    // 以前这里是 window.location.reload()：整页刷新会把刚显示出来的
    // 「AI 的理解 / AI 知识卡 / 审核挑战」全部冲掉（孩子还没来得及读），
    // 而且刷新会把 awaitGenerate 重置为 false，课程里"动手生成"那一步永远无法完成。
    finishStep('generate');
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
