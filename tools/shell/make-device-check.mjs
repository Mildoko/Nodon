/**
 * 真机测试清单 out/device-check.html。
 *
 * 为什么要做这一页：真机测试最容易出问题的不是"发现 bug"，而是**记录不下来**——
 * 拿手机点完之后，回到电脑前已经说不清第几步、什么现象、哪个机型。
 * 所以这一页把清单、勾选、结果复制放在同一个页面上，勾完一键复制回填。
 *
 * 零外链、零网络请求：手机上打不开外网也能用（测试的正是离线能力）。
 */
import { writeFileSync } from 'node:fs';

const groups = [
  {
    title: 'A · 能不能打开（网络与静态资源）',
    items: [
      ['A1', '用手机浏览器（微信/QQ 里打开也行）能进首页', '打不开 = 服务没绑 0.0.0.0 或防火墙拦了'],
      ['A2', '首页的方块像素图、卡片刻度都正常显示', '图片是 canvas 现画的，显示不出来说明 JS 报错'],
      ['A3', '断网（关 Wi-Fi 用流量）之后刷新，页面仍能加载', '服务在本机，手机走的是局域网，不该依赖外网'],
      ['A4', '页面没有弹出"是否允许通知/定位/安装"之类', '有弹窗说明混进了外部脚本'],
    ],
  },
  {
    title: 'B · 触屏能不能玩（这是最没验证过的一段）',
    items: [
      ['B1', '横屏打开一个推箱子/迷宫，右下角出现方向手柄', '手柄不见了 = 媒体查询或 z-index 出问题'],
      ['B2', '轻点「→」走一格，长按连续走', '轻点不动 = bufferedDirection 没生效'],
      ['B3', '手柄不挡住棋盘（尤其是最后一列格子）', '挡住了 = 布局在小屏上要再收'],
      ['B4', '打字族（打字母/打拼音）点了输入框能弹出键盘', '不弹键盘 = 需要用户手势才能 focus'],
      ['B5', '键盘弹出后，屏幕没有被顶到看不见题目', '100vh 在手机上会被地址栏坑'],
      ['B6', '玩到结算，手柄自动消失，点「再玩一次」能重开', ''],
      ['B7', '手指滑动不会把整页滚走（玩的时候页面不动）', 'touch-action 没设好会滚页'],
    ],
  },
  {
    title: 'C · 中文与输入法',
    items: [
      ['C1', '输入框里用拼音打中文，候选词正常出现', ''],
      ['C2', '打「用钢笔画一个收集游戏」这种长句，字不会重复/乱序', 'IME 合成的老问题'],
      ['C3', '点「生成游戏」之后，中文在卡片上显示正常（不是方块）', '字体回退：手机没有冬青黑/微软雅黑'],
      ['C4', '竖屏时页面不横向溢出（不出现左右滚动条）', ''],
    ],
  },
  {
    title: 'D · 课程与结业（老师会看的部分）',
    items: [
      ['D1', '课程页能一路点到第二课那一步，进度不丢', 'localStorage 在隐私模式下会被清'],
      ['D2', '结业三题答错后输入框仍可编辑，答对才出现凭证', ''],
      ['D3', '凭证上的印章画出来了（不是空白方块）', 'canvas 在小屏可能被缩成 0 宽'],
      ['D4', '凭证的 8 位短码能看清、能抄到任务单上', ''],
      ['D5', '点「教师排课表」能打开学期总表、单元页、课时包', ''],
    ],
  },
  {
    title: 'E · 打印（真打印机，不是打印预览）',
    items: [
      ['E1', '课时包点「打印任务单」→ 只出任务单，不出教案', ''],
      ['E2', 'A4 实际打印，四周没有被裁掉内容（页边距 ≥10mm）', '浏览器默认边距可能吃掉右侧'],
      ['E3', '用黑白打印：表格线、●（覆盖矩阵）、红底空格仍能分辨', '红底在黑白下会变灰，可能看不出'],
      ['E4', '结业凭证打印在一页内，印章没被切掉', ''],
      ['E5', '学年排期表打印后，周次/日期/课名三列都完整', ''],
    ],
  },
];

const rows = groups.map(group => `
  <section class="card">
    <h2>${group.title}</h2>
    <ol>
      ${group.items.map(([id, text, note]) => `
        <li>
          <label>
            <input type="checkbox" data-id="${id}" data-text="${text.replace(/"/g, '&quot;')}">
            <span class="id">${id}</span>
            <span class="txt">${text}</span>
          </label>
          ${note === '' ? '' : `<span class="note">${note}</span>`}
        </li>`).join('')}
    </ol>
  </section>`).join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Nodon 真机测试清单</title>
<style>
  :root{ --ink:#3B2A1A; --paper:#FFF9EC; --line:#B08968; }
  *{ box-sizing:border-box; }
  body{ margin:0; padding:12px 12px 40px; font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;
        color:var(--ink); background:#F4EEE2; line-height:1.5; }
  header{ position:sticky; top:0; z-index:2; background:var(--ink); color:#FFF9EC; padding:10px 12px; border-radius:12px; }
  header h1{ margin:0 0 4px; font-size:17px; }
  header p{ margin:0; font-size:12px; opacity:.85; }
  .bar{ display:flex; gap:8px; flex-wrap:wrap; margin:10px 0 0; font-size:13px; align-items:center; }
  .card{ background:var(--paper); border:3px solid var(--ink); border-radius:12px; padding:10px 12px; margin:10px 0; }
  .card h2{ font-size:15px; margin:2px 0 8px; }
  ol{ margin:0; padding-left:0; list-style:none; }
  li{ padding:7px 0; border-bottom:1px dashed rgba(59,42,26,.25); }
  li:last-child{ border-bottom:none; }
  label{ display:flex; gap:8px; align-items:flex-start; font-size:14px; }
  input[type=checkbox]{ width:22px; height:22px; margin-top:1px; flex:0 0 auto; }
  .id{ font-weight:700; color:#0EA5E9; min-width:26px; }
  .note{ display:block; margin:2px 0 0 56px; font-size:12px; color:#8A6D3B; }
  .bar button{ font:inherit; font-size:13px; padding:6px 12px; border:3px solid var(--ink); border-radius:999px; background:#F5B400; cursor:pointer; }
  .bar button.ghost{ background:#FFF9EC; }
  textarea{ width:100%; min-height:120px; font:12px/1.5 ui-monospace,Consolas,monospace; border:2px solid var(--line);
            border-radius:8px; padding:8px; background:#fff; }
  .hint{ font-size:12px; opacity:.75; }
  .count{ font-weight:700; }
</style>
</head>
<body>
<header>
  <h1>Nodon 真机测试清单</h1>
  <p>勾选通过的项目；没通过的项目在下面一行写下现象即可。</p>
  <div class="bar">
    <span class="count" id="count">0 / 0</span>
    <button type="button" id="report">生成结果并复制</button>
    <button type="button" class="ghost" id="reset">清空</button>
  </div>
</header>
${rows}
<section class="card">
  <h2>没通过的项 · 写现象</h2>
  <p class="hint">格式随意，能写清「编号 + 机型 + 现象」就够（例：B2 iPhone 12 mini 轻点方向键不动，长按能动）</p>
  <textarea id="fails" placeholder="例：B2 iPhone 12 mini 轻点方向键不动，长按能动"></textarea>
</section>
<section class="card">
  <h2>结果（生成后会自动复制）</h2>
  <textarea id="out" placeholder="点上面的「生成结果并复制」"></textarea>
</section>
<script>
var boxes = Array.prototype.slice.call(document.querySelectorAll('input[type=checkbox]'));
var countEl = document.getElementById('count');
var outEl = document.getElementById('out');
function refresh() {
  var done = boxes.filter(function (box) { return box.checked; }).length;
  countEl.textContent = done + ' / ' + boxes.length;
}
boxes.forEach(function (box) { box.addEventListener('change', refresh); });
document.getElementById('reset').addEventListener('click', function () {
  boxes.forEach(function (box) { box.checked = false; });
  document.getElementById('fails').value = '';
  outEl.value = '';
  refresh();
});
document.getElementById('report').addEventListener('click', function () {
  var failIds = boxes.filter(function (box) { return !box.checked; }).map(function (box) { return box.dataset.id; });
  var lines = [];
  lines.push('Nodon 真机测试结果');
  lines.push('时间：' + new Date().toLocaleString());
  lines.push('设备：' + navigator.userAgent);
  lines.push('视口：' + window.innerWidth + '×' + window.innerHeight + '　DPR：' + (window.devicePixelRatio || 1));
  lines.push('通过：' + (boxes.length - failIds.length) + ' / ' + boxes.length);
  lines.push('');
  lines.push('未通过：' + (failIds.length === 0 ? '无' : failIds.join('、')));
  boxes.forEach(function (box) {
    lines.push((box.checked ? '[x] ' : '[ ] ') + box.dataset.id + ' ' + box.dataset.text);
  });
  var fails = document.getElementById('fails').value.trim();
  lines.push('');
  lines.push('现象记录：');
  lines.push(fails === '' ? '（无）' : fails);
  var text = lines.join(String.fromCharCode(10));
  outEl.value = text;
  // 能复制就复制；复制不了也没关系，文本框里的内容可以长按全选
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () {
      document.getElementById('report').textContent = '已复制';
      setTimeout(function () { document.getElementById('report').textContent = '生成结果并复制'; }, 1600);
    }, function () {});
  }
});
refresh();
</script>
</body>
</html>
`;

writeFileSync('out/device-check.html', html, 'utf8');
const total = groups.reduce((sum, group) => sum + group.items.length, 0);
console.log(`已写出 out/device-check.html（${groups.length} 组 · ${total} 项）`);
