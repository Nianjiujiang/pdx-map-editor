'use strict';
/**
 * v1.11.2 回归自检 —— 在 Node 里跑**真的 app.js**（轻量版加载器 + 测试包）。
 *
 *   node tools/check_v1112_fixes.js
 *
 * 盯的是 v1.11.2 那批新功能里查实的四个问题：
 *   ① 「仅上色」把已有标记重写成占位符（发布说明写的是"已有标记保持不动"）
 *   ② 本次会话导入的地图包进不了跨包搜索（AVAILABLE_MAPS 只在 boot 取一次）
 *   ③ 手机版单指拖动不调 noteViewMotion（拖动降分辨率只在桌面上生效）
 *   ④ 保存 / 载入地图等新流程只走 toast，而 toast 全局关闭 → 按了没有任何反馈
 *
 * 每条都是一"旧代码必响、新代码必绿"的尺子。
 */
const fs = require('fs');
const path = require('path');
const H = require('./lib/browser_stub.js');

const fails = [];
const oks = [];
function ok(name, cond, extra = '') {
  (cond ? oks : fails).push(name + (extra ? `  → ${extra}` : ''));
  console.log(`  ${cond ? '✔' : '✘'} ${name}${extra ? '  → ' + extra : ''}`);
}

const LOADER = path.join(H.ROOT, 'pdx-map-editor.html');
const MOBILE = path.join(H.ROOT, 'pdx-map-editor-mobile.html');

function findPack() {
  const names = ['eu4-vanilla.pdxmap', 'probe-ck3.pdxmap'];
  for (const d of [path.join(H.ROOT, '_local', 'packs'), path.join(H.ROOT, 'packs')]) {
    for (const n of names) {
      const p = path.join(d, n);
      if (fs.existsSync(p)) return p;
    }
    for (const n of fs.existsSync(d) ? fs.readdirSync(d) : []) {
      if (n.endsWith('.pdxmap')) return path.join(d, n);
    }
  }
  return null;
}

/** 起一个最小环境并把测试包导进去，返回 { env, ex, pack } */
async function bootOnce(opt = {}) {
  const { js, embedded } = H.readStandalone(opt.loader || LOADER);
  const env = H.makeEnv({ embedded, root: H.ROOT });
  const ex = H.instantiate(js, env);
  const b = ex.boot();
  const fi = env.get('pack-file');
  for (let i = 0; i < 4000 && typeof fi.onchange !== 'function'; i++) {
    await new Promise((r) => setImmediate(r));
  }
  fi.files = [new Blob([fs.readFileSync(opt.pack)])];
  await fi.onchange();
  for (let i = 0; i < 3000 && !env.get('map-pick-list').children.length; i++) {
    await new Promise((r) => setImmediate(r));
  }
  const cards = env.get('map-pick-list').children;
  if (!cards.length) throw new Error('测试包没导进来');
  const pick = opt.pickCard ? opt.pickCard(cards) : cards[0];
  pick.onclick();
  await b;
  for (let i = 0; i < 300 && !env.get('status-changes'); i++) await new Promise((r) => setImmediate(r));
  return { env, ex, pack: opt.pack };
}

/** 找一个真的能涂的地块 */
function paintablePid(ex) {
  const n = ex.state.meta.numProvinces;
  for (let q = 1; q < n; q++) {
    const tid = ex.titleAt(q, ex.editTier());
    if (tid == null || tid === ex.NO_TITLE) continue;
    if (!ex.isPaintable(q)) continue;
    return q;
  }
  return 0;
}

(async () => {
  if (!fs.existsSync(LOADER)) {
    console.log('✘ 缺 pdx-map-editor.html（先跑 python build_standalone.py）');
    process.exit(1);
  }
  const pack = findPack();
  if (!pack) {
    console.log('（没有 _local/packs/ 里的测试包 —— 先打一个 .pdxmap）');
    process.exit(0);
  }

  /* ================================================================ */
  console.log('\n===== ① 仅上色保留已有标记 =====');
  {
    const { ex } = await bootOnce({ pack });
    const pid = paintablePid(ex);
    ok('找到可涂地块', pid > 0, `pid=${pid}`);
    if (pid > 0) {
      ex.state.set.paintLimit = 'both';
      ex.setBrushLabel('AAA');
      ex.paintPidsAsOne([pid], [200, 30, 40]);
      const labA = ex.state.provLabel[pid] | 0;
      const nameA = labA >= 0 ? String(ex.state.labelNames[labA] || '') : '';
      ok('上色+标记写入 AAA', nameA === 'AAA', nameA || '(空)');

      /* 切「仅上色」，换个画笔标记再涂同一块 */
      ex.state.set.paintLimit = 'color';
      ex.setBrushLabel('BBB');
      ex.paintPidsAsOne([pid], [10, 120, 60]);
      const labB = ex.state.provLabel[pid] | 0;
      const nameB = labB >= 0 ? String(ex.state.labelNames[labB] || '') : '';
      ok('仅上色不动已有标记（仍是 AAA）', nameB === 'AAA',
         nameB === 'AAA' ? 'AAA' : `变成了「${nameB.replace(/[\u2060]/g, '(占位)')}」`);
      ok('仅上色确实改了颜色', (() => {
        const pd = ex.renderer.paintData;
        return pd[pid * 4] === 10 && pd[pid * 4 + 1] === 120 && pd[pid * 4 + 2] === 60;
      })(), (() => { const pd = ex.renderer.paintData; return `${pd[pid * 4]},${pd[pid * 4 + 1]},${pd[pid * 4 + 2]}`; })());

      /* 擦掉再涂：这次是"从未标记过"，应补画笔名 BBB */
      ex.paintPidsAsOne([pid], null);
      ok('擦除把标记位清回 -1', (ex.state.provLabel[pid] | 0) === -1, String(ex.state.provLabel[pid]));
      ex.paintPidsAsOne([pid], [10, 120, 60]);
      const labC = ex.state.provLabel[pid] | 0;
      const nameC = labC >= 0 ? String(ex.state.labelNames[labC] || '') : '';
      ok('仅上色给从未标记的格子补画笔名', nameC === 'BBB', nameC || '(空)');
    }
  }

  /* ================================================================ */
  console.log('\n===== ② 本页导入的包进入跨包搜索清单 =====');
  {
    const { env, ex } = await bootOnce({ pack });
    /* 起环境时只 import 了一个包；再导第二个不同游戏的包，验"导入即同步" */
    const extra = (() => {
      for (const d of [path.join(H.ROOT, '_local', 'packs'), path.join(H.ROOT, 'packs')]) {
        for (const n of fs.existsSync(d) ? fs.readdirSync(d) : []) {
          if (!n.endsWith('.pdxmap')) continue;
          const p = path.join(d, n);
          if (p === pack) continue;
          return p;
        }
      }
      return null;
    })();
    if (!extra) {
      console.log('  （只有一个测试包，跳过"导入后同步"这条）');
    } else {
      const before = ex.AVAILABLE_MAPS ? ex.AVAILABLE_MAPS.length : -1;
      const fi = env.get('pack-file');
      fi.files = [new Blob([fs.readFileSync(extra)])];
      await fi.onchange();
      for (let i = 0; i < 3000; i++) {
        const now = ex.AVAILABLE_MAPS ? ex.AVAILABLE_MAPS.length : 0;
        if (now > before) break;
        await new Promise((r) => setImmediate(r));
      }
      ok('import 后 AVAILABLE_MAPS 多了这一份',
         !!ex.AVAILABLE_MAPS && ex.AVAILABLE_MAPS.length > before,
         `${before} → ${ex.AVAILABLE_MAPS ? ex.AVAILABLE_MAPS.length : '?'}`);
      const hasPacks = !!ex.AVAILABLE_MAPS && ex.AVAILABLE_MAPS.filter((m) => m && m.pack).length > 1;
      ok('清单里不止一张导入的包（跨包搜索能借到别家的 meta）', hasPacks,
         String(ex.AVAILABLE_MAPS ? ex.AVAILABLE_MAPS.filter((m) => m && m.pack).length : 0));
    }
  }

  /* ================================================================ */
  console.log('\n===== ③ 手机版单指拖动接入 noteViewMotion =====');
  {
    if (!fs.existsSync(MOBILE)) {
      console.log('  （没有 pdx-map-editor-mobile.html，跳过；先跑 python mobile/build.py）');
    } else {
      const html = fs.readFileSync(MOBILE, 'utf8');
      /* 只看产物里"查看模式单指平移"那一小段：有 noteViewMotion 才算接上 */
      const at = html.indexOf('查看：拖到哪跟到哪');
      const seg = at >= 0 ? html.slice(at, at + 400) : '';
      ok('手机版平移那一段调了 noteViewMotion', /noteViewMotion\s*\(/.test(seg),
         /noteViewMotion\s*\(/.test(seg) ? '在 ✓' : '没有（手机上永远是全分辨率重绘）✗');
      ok('平移仍在（invalidate 没被替换掉）', /invalidate\s*\(/.test(seg),
         /invalidate\s*\(/.test(seg) ? '在 ✓' : '丢了 ✗');
    }
  }

  /* ================================================================ */
  console.log('\n===== ④ 保存 / 载入地图给出可见反馈 =====');
  {
    const { ex, env } = await bootOnce({ pack });
    const pid = paintablePid(ex);
    if (pid > 0) {
      ex.setBrushLabel('SAVED');
      ex.paintPidsAsOne([pid], [1, 2, 3]);
    }
    const toastEl = env.get('toast');
    const shown = () => !!(toastEl && toastEl.hidden === false);

    /* 没有内容时保存 → 应给提示（这条老代码就是静默） */
    ex.paintPids(ex.renderer.paintData ? (() => {
      const n = ex.state.meta.numProvinces, pd = ex.renderer.paintData, out = [];
      for (let q = 1; q < n; q++) if (pd[q * 4 + 3] > 0) out.push(q);
      return out;
    })() : [], null);
    ex.recomputePainted();
    await ex.openSaveMapDialog('save');
    /* 直接把输入清空后点保存，验证"先起个名字"那条能看到 */
    env.get('save-map-name').value = '';
    if (env.get('save-map-ok') && env.get('save-map-ok').onclick) env.get('save-map-ok').onclick();
    for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r));
    ok('空名字保存 → 浮条给出提示', shown(), shown() ? (toastEl.textContent || '') : '什么都没显示 ✗');

    /* 重新涂一笔，真正保存一份 → 应给"已存入"提示 */
    if (pid > 0) {
      ex.setBrushLabel('SAVED2');
      ex.paintPidsAsOne([pid], [4, 5, 6]);
      ex.recomputePainted();
    }
    if (toastEl) { toastEl.hidden = true; toastEl.textContent = ''; }
    env.get('save-map-name').value = '回归自检';
    if (env.get('save-map-ok') && env.get('save-map-ok').onclick) env.get('save-map-ok').onclick();
    for (let i = 0; i < 400; i++) await new Promise((r) => setImmediate(r));
    const msg = String(toastEl && toastEl.textContent || '');
    ok('保存成功 → 浮条写出存档名', shown() && /回归自检/.test(msg), msg || '什么都没显示 ✗');
  }

  console.log('\n==========================================================');
  console.log(`通过 ${oks.length} 条，失败 ${fails.length} 条`);
  if (fails.length) {
    console.log('失败项：');
    for (const f of fails) console.log('  ✘ ' + f);
    process.exit(1);
  }
  process.exit(0);
})().catch((e) => { console.error('自检自己崩了：', e); process.exit(1); });
