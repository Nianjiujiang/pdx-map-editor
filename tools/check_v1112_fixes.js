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

  /* ================================================================ */
  console.log('\n===== ⑤ 载入别张底图的存档不毁当前涂色 =====');
  {
    const { ex } = await bootOnce({ pack });
    const pid = paintablePid(ex);
    if (pid > 0) {
      ex.setBrushLabel('KEEP');
      ex.paintPidsAsOne([pid], [9, 9, 9]);
      ex.recomputePainted();
    }
    const before = ex.state.changed.size;
    /* 造一条"底图不同"的存档：mapKey 换掉，内容照旧 */
    const rec = {
      id: 'sm_test_mismatch', name: '别张底图', game: (ex.state.meta && ex.state.meta.game) || 'ck3',
      mapKey: 'some|other|map|key', project: ex.projectData(),
    };
    ex.loadStoreRec ? ex.loadStoreRec(rec) : null;
    if (!ex.loadStoreRec) {
      console.log('  （loadStoreRec 未导出，跳过）');
    } else {
      /* 有内容会先弹 confirm：桩里 window.confirm 默认 true */
      const after = ex.state.changed.size;
      ok('底图对不上 → 当前涂色原样保留', after === before, `${before} → ${after}`);
      const pd = ex.renderer.paintData;
      ok('那一格仍是有色的', !!pd && pd[pid * 4 + 3] > 0,
         pd ? `alpha=${pd[pid * 4 + 3]}` : '没有 paintData');
    }
  }

  /* ================================================================ */
  console.log('\n===== ⑥ 点外部收起调色器不会顺带涂一笔 =====');
  {
    const { env } = await bootOnce({ pack });
    const html = fs.readFileSync(LOADER, 'utf8');
    /* 行为在真浏览器里验；这里钉住实现要点：pointerdown 之后要补拦 mousedown / touchstart */
    ok('调色器外部收起补拦了 mousedown', /addEventListener\('mousedown',\s*swallow/.test(html),
       /addEventListener\('mousedown',\s*swallow/.test(html) ? '在 ✓' : '没有（点地图会涂一笔）✗');
    ok('调色器外部收起补拦了 touchstart', /addEventListener\('touchstart',\s*swallow/.test(html),
       /addEventListener\('touchstart',\s*swallow/.test(html) ? '在 ✓' : '没有（手机点一下就涂）✗');
  }

  /* ================================================================ */
  console.log('\n===== ⑦ 整图导出期间不动相机 =====');
  {
    const html = fs.readFileSync(LOADER, 'utf8');
    const guards = [
      ['invalidate', /function invalidate\(\) \{\s*\n\s*\/\*[\s\S]{0,400}?_exportDlg\.busy/],
      ['panBy', /function panBy\([\s\S]{0,200}?_exportDlg\.busy\) return/],
      ['zoomBy', /function zoomBy\([\s\S]{0,200}?_exportDlg\.busy\) return/],
      ['fitView', /function fitView\([\s\S]{0,200}?_exportDlg\.busy\) return/],
    ];
    for (const [name, re] of guards) {
      ok(`${name} 在导出期间让开`, re.test(html), re.test(html) ? '在 ✓' : '没有 ✗');
    }
    /* 每跑一次搜索都推进序号（过期的跨包结果一律作废） */
    const okSeq = /const _seqNow = \+\+_xgSeq;/.test(html) &&
      !/\+\+_xgSeq, _shown/.test(html) && !/const _xseq = \+\+_xgSeq;/.test(html);
    ok('搜索每次都推进 _xgSeq', okSeq, okSeq ? '在 ✓' : '还有路径没推进 ✗');
  }

  /* ================================================================ */
  console.log('\n===== ⑧ 载入抛错时当前涂色也保得住 =====');
  {
    const { ex } = await bootOnce({ pack });
    const pid = paintablePid(ex);
    if (pid > 0) {
      ex.setBrushLabel('KEEP2');
      ex.paintPidsAsOne([pid], [7, 7, 7]);
      ex.recomputePainted();
    }
    const before = ex.state.changed.size;
    /* 同底图、但 project 里塞一个会抛的字段：applyProject 内部对 entries 做解构 */
    const bad = { get titles() { throw new Error('坏存档'); }, labels: {} };
    ex.loadStoreRec({
      id: 'sm_bad', name: '坏的', mapKey: '', project: bad,
    });
    const after = ex.state.changed.size;
    ok('applyProject 抛错 → 涂色照旧', after === before, `${before} → ${after}`);
    const pd = ex.renderer.paintData;
    ok('那一格颜色还在', !!pd && pd[pid * 4 + 3] > 0, pd ? `alpha=${pd[pid * 4 + 3]}` : '无');
  }

  /* ================================================================ */
  console.log('\n===== ⑨ 覆盖按钮同步底图信息 =====');
  {
    const html = fs.readFileSync(LOADER, 'utf8');
    ok('覆盖时重算 mapKey', /rec\.mapKey = nextKey/.test(html),
       /rec\.mapKey = nextKey/.test(html) ? '在 ✓' : '没有（旧底图键留住，载入会被误拦）✗');
    ok('覆盖时也置 _exported', /rec\.build = appBuild\(\)[\s\S]{0,120}_exported = true/.test(html),
       '在 ✓');
    /* 保存后继续动笔要恢复"未保存"提醒 */
    ok('markPaint 清掉 _exported',
       /function markPaint\(\)[\s\S]{0,400}_exported = false/.test(html),
       /function markPaint\(\)[\s\S]{0,400}_exported = false/.test(html) ? '在 ✓' : '没有（保存一次就不再提醒）✗');
  }

  /* ================================================================ */
  console.log('\n===== ⑩ 其余口径 =====');
  {
    const html = fs.readFileSync(LOADER, 'utf8');
    /* 运用剧本涂色：仅上色时标记走画笔名 */
    ok('运用剧本涂色遵守仅上色', /const brushNm = String\(state\.brushLabel/.test(html)
       && /colorOnly \? brushNm/.test(html), '在 ✓');
    /* ?motion=1 连标签节流一起关掉 */
    ok('MOTION_SCALE>=1 时整个运动收敛早退', /if \(MOTION_SCALE >= 1\) return;/.test(html),
       /if \(MOTION_SCALE >= 1\) return;/.test(html) ? '在 ✓' : '没有（只关了一半）✗');
    ok('?motion=0 当作关闭', /v <= 0 \? 1 :/.test(html), '在 ✓');
    /* 手机双指平移也降分辨率 */
    const mob = fs.existsSync(MOBILE) ? fs.readFileSync(MOBILE, 'utf8') : '';
    if (mob) {
      const at = mob.indexOf('双指只平移不缩放时也要走运动收敛');
      ok('手机双指平移调 noteViewMotion', at >= 0, at >= 0 ? '在 ✓' : '没有 ✗');
    }
    /* 旗帜触摸分支在框选期间让开 */
    ok('旗帜触摸分支有框选闸', /state\.tool !== 'flag'[\s\S]{0,400}_exportDlg\.picking/.test(html),
       '在 ✓');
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
