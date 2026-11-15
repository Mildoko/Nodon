// 复用播放器脚本时必须一并提供它依赖的 DOM 元素，否则脚本第一行就抛错。
// 这里集中定义，避免每个工具页各写一份而漂移。
export const PLAYER_HOST_IDS = ['play-canvas', 'hud', 'status', 'start', 'reset', 'sound',
  'result', 'result-badge', 'result-title', 'result-line', 'again', 'dismiss'];

export const PLAYER_HOST = `<div id="player-host" hidden>
  <canvas id="play-canvas" width="960" height="540"></canvas>
  <p id="hud"></p>
  <p id="status"></p>
  <button id="start" type="button"></button>
  <button id="reset" type="button"></button>
  <button id="sound" type="button"></button>
  <div id="result" hidden><p id="result-badge"></p><h2 id="result-title"></h2><p id="result-line"></p>
    <button id="again" type="button"></button><button id="dismiss" type="button"></button></div>
</div>`;

/** 从渲染好的游戏页里取出 <script> 内容（含内联 runtime 与播放器）。 */
export function playerScriptOf(html) {
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  if (start < 0 || end <= start) throw new Error('E_HOST_SCRIPT not found');
  return html.slice(start + '<script>'.length, end);
}

/** 隐藏承载用的游戏 UI（只是不让它出现在工具页上）。 */
export const HIDE_PLAYER_HOST = `const host = document.getElementById('player-host');
if (host) host.hidden = true;`;
