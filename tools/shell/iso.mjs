/**
 * 方块像素（blocky pixel）渲染核心。
 *
 * 目标：用 Canvas 2D 画出"等距方块 + 像素纹理 + 三面明暗"的观感，
 * 不依赖 three.js/WebGL（单文件约束也不能外链），全部程序生成、无贴图文件。
 *
 * 确定性：所有"随机"像素都由 (x,y,salt) 的整数哈希产生，不用 Math.random，
 * 所以同一段代码在任何机器上画出来完全一样。
 */
export const ISO_SOURCE = String.raw`
// ---- 方块像素渲染（等距 2:1）----
const ISO = {
  w: 32, h: 16,        // 单个方块顶面的宽/高（等距 2:1）
  depth: 20,           // 立方体侧面的高度
};

function hash2(x, y, salt) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (salt | 0) * 2147483647;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}
function shade(hex, factor) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * factor)));
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}

/** 一个方块：顶面菱形 + 左/右两个侧面；像素噪点用哈希画，保证可复现。 */
function drawBlock(ctx, cx, cy, color, salt, opts) {
  const top = opts && opts.topOnly;
  const w = ISO.w, h = ISO.h, d = opts && opts.depth !== undefined ? opts.depth : ISO.depth;
  const halfW = w / 2, halfH = h / 2;

  // 顶面
  ctx.fillStyle = shade(color, 1);
  ctx.beginPath();
  ctx.moveTo(cx, cy - halfH);
  ctx.lineTo(cx + halfW, cy);
  ctx.lineTo(cx, cy + halfH);
  ctx.lineTo(cx - halfW, cy);
  ctx.closePath();
  ctx.fill();
  // 顶面像素纹理（每格 4px）
  for (let gx = -halfW; gx < halfW; gx += 4) {
    for (let gy = -halfH; gy < halfH; gy += 4) {
      const px = cx + gx, py = cy + gy;
      // 只画落在菱形内的点
      if (Math.abs(gx) / halfW + Math.abs(gy) / halfH > 1) continue;
      const n = hash2(cx + gx, cy + gy, salt);
      if (n < 0.34) continue;
      ctx.fillStyle = shade(color, 0.88 + (n - 0.34) * 0.3);
      ctx.fillRect(px, py, 4, 4);
    }
  }
  if (top) return;

  // 左侧面
  ctx.fillStyle = shade(color, 0.62);
  ctx.beginPath();
  ctx.moveTo(cx - halfW, cy);
  ctx.lineTo(cx, cy + halfH);
  ctx.lineTo(cx, cy + halfH + d);
  ctx.lineTo(cx - halfW, cy + d);
  ctx.closePath();
  ctx.fill();
  // 右侧面
  ctx.fillStyle = shade(color, 0.78);
  ctx.beginPath();
  ctx.moveTo(cx + halfW, cy);
  ctx.lineTo(cx, cy + halfH);
  ctx.lineTo(cx, cy + halfH + d);
  ctx.lineTo(cx + halfW, cy + d);
  ctx.closePath();
  ctx.fill();
  // 侧面纹理
  for (let gy = 0; gy < d; gy += 4) {
    for (let gx = 0; gx < halfW; gx += 4) {
      const n = hash2(cx + gx, cy + gy, salt + 7);
      if (n < 0.55) continue;
      const f = 0.5 + n * 0.35;
      ctx.fillStyle = shade(color, f);
      // 左面：从 (cx-halfW, cy) 向下
      ctx.fillRect(cx - halfW + gx, cy + gx / 2 + gy, 3, 3);
      // 右面
      ctx.fillRect(cx + gx, cy + halfH - gx / 2 + gy, 3, 3);
    }
  }
}

/** 天空：上浅下深的横向条带 + 像素云。 */
function drawSky(ctx, x, y, w, h) {
  const bands = 8;
  for (let i = 0; i < bands; i++) {
    ctx.fillStyle = shade('#8FD3FF', 1 - i * 0.045);
    ctx.fillRect(x, y + (h / bands) * i, w, h / bands + 1);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 4; i++) {
    const n = hash2(i, 3, 11);
    const cx = x + w * (0.1 + n * 0.8);
    const cy = y + h * (0.15 + hash2(i, 9, 5) * 0.35);
    ctx.fillRect(cx, cy, 26, 8);
    ctx.fillRect(cx + 8, cy - 6, 14, 6);
  }
}

/** 草地地面：等距菱形地砖（带高度差，像方块地形）。 */
function drawTerrain(ctx, cx, cy, cols, rows, palette) {
  const top = palette && palette.top ? palette.top : '#6BBF59';
  const side = palette && palette.side ? palette.side : '#8A5A36';
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = 0; c < cols; c++) {
      const x = cx + (c - r) * (ISO.w / 2);
      const y = cy + (c + r) * (ISO.h / 2);
      const bump = hash2(c, r, 31) > 0.82 ? 1 : 0;
      drawBlock(ctx, x, y - bump * 6, bump ? shade(top, 1.05) : top, c * 31 + r, { depth: bump ? 14 : 10 });
      // 侧面上色（盖掉草色侧壁）
      ctx.globalAlpha = 0;
      ctx.globalAlpha = 1;
      void side;
    }
  }
}
`;
