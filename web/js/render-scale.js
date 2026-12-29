/**
 * 画布像素预算与有效 DPR（地图渲染器与标签层共用）。
 *
 * 2.6e6 的取值依据：手机（390×844、dpr 2）约 260 万像素，即以手机上流畅的
 * 量级为标准。1080p 屏（1920×1080×1 ≈ 200 万）在限额内，不受影响。
 * 会被降的是 4K 屏，以及 Windows 缩放 125%/150% 的高 dpr 场合。
 */
export const MAX_CANVAS_PX = 2.6e6;

/**
 * 给一张全屏画布算有效 DPR。
 * @param {number} cssW   CSS 像素宽
 * @param {number} cssH   CSS 像素高
 * @param {number} deviceDpr  window.devicePixelRatio（先按 2 封顶）
 * @returns {number} 应用后的 DPR（不高于 min(deviceDpr, 2)；超总像素上限时按比例降）
 */
export function fitCanvasDpr(cssW, cssH, deviceDpr) {
  let dpr = Math.min(Number(deviceDpr) || 1, 2);
  const px = cssW * cssH * dpr * dpr;
  if (px > MAX_CANVAS_PX) {
    dpr = Math.max(0.75, Math.sqrt(MAX_CANVAS_PX / (cssW * cssH)));
  }
  return dpr;
}
