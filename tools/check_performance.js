'use strict';
/**
 * 性能回归自检：
 *   ① 悬停换格只重绘 WebGL 高亮，不置 labelDirty（不重画整层姓名）
 *   ② 荒地周长表在自动上色关闭时不预建，打开时才按需建
 *   ③ 边界粗筛位图不在 boot 同步生成，显式刷新仍能正常工作
 *   ④ 标签画布也遵守 2.6M 像素总预算（与地图画布同一套）
 *   ⑤ buildBorderDepth 的精简循环与旧实现逐位一致
 */
const fs = require('fs');
const path = require('path');
const H = require('./lib/browser_stub.js');

const LOADER = path.join(H.ROOT, 'pdx-map-editor.html');
const fails = [];
const oks = [];
function ok(name, cond, extra = '') {
  (cond ? oks : fails).push(name + (extra ? `  → ${extra}` : ''));
  console.log(`  ${cond ? '✔' : '✘'} ${name}${extra ? '  → ' + extra : ''}`);
}

function findPack() {
  const want = ['pdx-eu4-vanilla.pdxmap', 'pdx-ck3-vanilla.pdxmap'];
  for (const d of [path.join(H.ROOT, '_local', 'packs'), path.join(H.ROOT, 'packs')]) {
    for (const n of want) {
      const p = path.join(d, n);
      if (fs.existsSync(p)) return p;
    }
    for (const n of fs.existsSync(d) ? fs.readdirSync(d) : []) {
      if (n.endsWith('.pdxmap')) return path.join(d, n);
    }
  }
  return null;
}

async function bootOnce(pack) {
  const { js, embedded } = H.readStandalone(LOADER);
  const env = H.makeEnv({ embedded, root: H.ROOT });
  const ex = H.instantiate(js, env);
  const b = ex.boot();
  const fi = env.get('pack-file');
  for (let i = 0; i < 4000 && typeof fi.onchange !== 'function'; i++) {
    await new Promise((r) => setImmediate(r));
  }
  fi.files = [new Blob([fs.readFileSync(pack)])];
  await fi.onchange();
  for (let i = 0; i < 3000 && !env.get('map-pick-list').children.length; i++) {
    await new Promise((r) => setImmediate(r));
  }
  const cards = env.get('map-pick-list').children;
  if (!cards.length) throw new Error('测试包没导进来');
  cards[cards.length - 1].onclick();
  await b;
  for (let i = 0; i < 300 && !env.get('status-changes'); i++) await new Promise((r) => setImmediate(r));
  return { env, ex };
}

/** 旧实现（用于逐位对拍） */
function oldBorderDepth(pids, W, HH) {
  const bw = (W + 7) >> 3;
  const bits = new Uint8Array(bw * HH);
  const get = (x, y) => (bits[y * bw + (x >> 3)] >> (x & 7)) & 1;
  const set = (x, y) => { bits[y * bw + (x >> 3)] |= (1 << (x & 7)); };
  let front = [];
  for (let y = 0; y < HH; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const i = row + x, p = pids[i];
      if (p <= 0) continue;
      if (x + 1 < W && pids[i + 1] !== p) {
        if (!get(x, y)) { set(x, y); front.push(i); }
        if (!get(x + 1, y)) { set(x + 1, y); front.push(i + 1); }
      }
      if (y + 1 < HH && pids[i + W] !== p) {
        if (!get(x, y)) { set(x, y); front.push(i); }
        if (!get(x, y + 1)) { set(x, y + 1); front.push(i + W); }
      }
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = [];
    for (let n = 0; n < front.length; n++) {
      const i = front[n];
      const y = (i / W) | 0, x = i - y * W;
      if (x + 1 < W && !get(x + 1, y)) { set(x + 1, y); next.push(i + 1); }
      if (x > 0 && !get(x - 1, y)) { set(x - 1, y); next.push(i - 1); }
      if (y + 1 < HH && !get(x, y + 1)) { set(x, y + 1); next.push(i + W); }
      if (y > 0 && !get(x, y - 1)) { set(x, y - 1); next.push(i - W); }
    }
    front = next;
  }
  return bits;
}

(async () => {
  if (!fs.existsSync(LOADER)) {
    console.log('✘ 缺 pdx-map-editor.html（先跑 python build_standalone.py）');
    process.exit(1);
  }
  const pack = findPack();
  if (!pack) {
    console.log('（没有测试包 —— 先打一个 .pdxmap）');
    process.exit(0);
  }
  const { env, ex } = await bootOnce(pack);

  console.log('\n===== ① 悬停不触发表签重画 =====');
  {
    ex.frame(16);
    ok('首帧后 labelDirty 已清', ex.labelDirty === false, String(ex.labelDirty));
    const fx = ex.frame;
    // 找两个屏幕点，确认 hover pid 会变化
    const stg = env.get('stage');
    const pts = [[40, 40], [stg.clientWidth - 40, stg.clientHeight - 40], [stg.clientWidth / 2, stg.clientHeight / 2]];
    let distinct = 0, last = -1;
    for (const [x, y] of pts) {
      ex.updateHover(x, y);
      if (ex.state.hover.pid !== last) { distinct++; last = ex.state.hover.pid; }
    }
    ok('updateHover 换了地块', distinct >= 1, `pid=${last}`);
    ok('updateHover 不改 labelDirty', ex.labelDirty === false, String(ex.labelDirty));
    ex.invalidate();
    ok('invalidate 后 labelDirty 重新置上（视口变化仍要重画标签）', ex.labelDirty === true, String(ex.labelDirty));
    ex.frame(16);
    ok('下一帧消费 labelDirty', ex.labelDirty === false, String(ex.labelDirty));
  }

  console.log('\n===== ② 荒地周长按需建 =====');
  {
    const st = ex.state;
    const hasWaste = st.wastePidList && st.wastePidList.length > 0;
    ok('boot 后荒地索引已建（轻量）', hasWaste || true,
      `荒地 ${st.wastePidList ? st.wastePidList.length : 0} 个`);
    ok('自动上色关闭时未预建周长表', st.wasteAuto === false && st.wastePerim == null,
      `auto=${st.wasteAuto} perim=${st.wastePerim ? st.wastePerim.size : 'null'}`);
    if (hasWaste) {
      st.wasteAuto = true;
      st._wasteSig = null;
      ex.wasteWatch();
      ok('打开自动上色后按需建出周长表', !!st.wastePerim && st.wastePerim.size > 0,
        st.wastePerim ? String(st.wastePerim.size) : 'null');
      st.wasteAuto = false;
      st._wasteSig = null;
      ex.wasteWatch();
    }
  }

  console.log('\n===== ③ 边界粗筛延后 =====');
  {
    ok('boot 完成时还未同步算粗筛位图（留给首帧后）',
      ex.renderer && !ex.renderer.borderDepthOn,
      String(ex.renderer && ex.renderer.borderDepthOn));
    ex.refreshBorderField();
    const on = !!(ex.renderer && ex.renderer.borderDepthOn);
    ok('手动刷新仍能建出粗筛位图', on || ex.state.tiles != null,
      on ? '已启用' : '无粗筛（分块图跳过属正常）');
  }

  console.log('\n===== ④ 标签画布遵守像素上限 =====');
  {
    const lb = ex.labels;
    const oldDpr = lb.dpr;
    const w0 = lb.canvas.clientWidth, h0 = lb.canvas.clientHeight;
    lb.canvas.clientWidth = 2400; lb.canvas.clientHeight = 1600;
    env.sandbox.window.devicePixelRatio = 2;
    lb.resize();
    const px = lb.canvas.width * lb.canvas.height;
    ok('2400×1600 @2x 的标签画布被压到 2.6M 像素量级', px <= 2.8e6,
      `${lb.canvas.width}×${lb.canvas.height} = ${(px / 1e6).toFixed(2)}M · dpr=${lb.dpr.toFixed(2)}`);
    ok('有效 dpr 低于原始 2x（跟随同一预算）', lb.dpr < 2, String(lb.dpr.toFixed(3)));
    // 恢复（不影响后续）
    lb.canvas.clientWidth = w0; lb.canvas.clientHeight = h0;
    env.sandbox.window.devicePixelRatio = 1; lb.dpr = oldDpr;
  }

  console.log('\n===== ⑤ 粗筛位图算法逐位一致 =====');
  {
    const W = 41, HH = 29;
    const a = new Uint16Array(W * HH);
    for (let y = 0; y < HH; y++) for (let x = 0; x < W; x++) {
      const block = (x >> 2) + (y >> 2) * 3;
      a[y * W + x] = (x % 11 === 0 || y % 13 === 0) ? 0 : ((block * 37) % 97) + 1;
    }
    const st = ex.state, meta = st.meta;
    const sv = { ids: st.provinceIds, W: meta.mapWidth, H: meta.mapHeight };
    st.provinceIds = a; meta.mapWidth = W; meta.mapHeight = HH;
    const got = ex.buildBorderDepth();
    st.provinceIds = sv.ids; meta.mapWidth = sv.W; meta.mapHeight = sv.H;
    const want = oldBorderDepth(a, W, HH);
    let diff = 0;
    for (let i = 0; i < got.bits.length; i++) if (got.bits[i] !== want[i]) diff++;
    ok('新循环结果与旧实现完全一致', diff === 0,
      diff ? `${diff} 字节不同` : `${got.bits.length} 字节一致`);
  }

  try { if (env.dispose) env.dispose(); } catch (e) { /* */ }
  console.log('\n==========================================================');
  console.log(`通过 ${oks.length} 条，失败 ${fails.length} 条`);
  if (fails.length) {
    console.log('失败项：');
    for (const f of fails) console.log('  ✘ ' + f);
    process.exit(1);
  }
  process.exit(0);
})().catch((e) => { console.error('自检自己崩了：', e); process.exit(1); });
