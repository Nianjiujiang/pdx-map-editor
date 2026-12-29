/**
 * 版本检查与地图包下载相关的界面辅助。
 * 只做静态资源定位与下载触发，不碰编辑器状态。
 */
const byId = (id) => document.getElementById(id);

/* 检查更新：入口在启动页版本号旁。点击后查询 GitHub 最新 release 的 tag：
 *   比当前 `<meta name="pdx-version">` 新 → 下载对应的 .html 资源
 *   相同 → 「已是最新」；请求失败 → 「检查失败」（不弹窗、不阻塞）
 *
 * 只下载、不自动替换的原因：
 *   ① release 资源位于 release-assets.githubusercontent.com，响应无 CORS 头（ACAO 为空），
 *      JS 无法取回字节，也无法校验
 *   ② 单文件以 file:// 打开，浏览器不允许页面写入自身所在文件
 *   因此采用 <a download>：下载由浏览器接管，由使用者替换旧文件；
 *   全自动更新需要改为 https 部署。
 *
 * 接口使用 releases/latest（带 `Access-Control-Allow-Origin: *`，file:// 下可读）；
 * 限额 60 次/小时/IP，只在点击后请求一次，不做后台轮询。
 */
export const UPDATE = {
  repo: 'Nianjiujiang/pdx-map-editor',
  version: metaOf('pdx-version'),
};

/** 读一个 <meta name/content>（读不到就给空串）*/
function metaOf(name) {
  try {
    const m = document.querySelector && document.querySelector('meta[name="' + name + '"]');
    return m && m.content ? String(m.content).trim() : '';
  } catch (e) { return ''; }
}

/** "v1.10.2" → [1,10,2]（非数字当 0 后缀 -beta 之类直接忽略）*/
function verParts(s) {
  const m = String(s || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  return m ? [+m[1] || 0, +m[2] || 0, +m[3] || 0] : [0, 0, 0];
}

/*  remote 版本是否高于 local */
function verNewer(remote, local) {
  const a = verParts(remote), b = verParts(local);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/**
 * 点「检查更新」→ 查 → 有新的就点一下下载
 * @param {HTMLButtonElement} btn
 */
async function checkUpdate(btn) {
  const label = btn.textContent;
  const restore = (text, ms) => {
    setTimeout(() => {
      btn.textContent = label;
      btn.disabled = false;
      btn.classList.remove('is-new');
    }, ms);
  };
  btn.disabled = true;
  btn.classList.remove('is-new');
  btn.textContent = '检查中…';

  let rel = null;
  try {
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const t = setTimeout(() => { try { ac && ac.abort(); } catch (e) {} }, 12000);
    const r = await fetch('https://api.github.com/repos/' + UPDATE.repo + '/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
      signal: ac ? ac.signal : undefined,
      cache: 'no-store',
    });
    clearTimeout(t);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    rel = await r.json();
  } catch (e) {
    btn.textContent = '检查失败，点击重试';
    restore('', 4000);
    try { PDXLOG.event('update', '检查更新失败：' + (e && e.message)); } catch (_) {}
    return;
  }

  const tag = String(rel && rel.tag_name || '');
  const latest = tag.replace(/^v/i, '');
  if (!latest || !verNewer(latest, UPDATE.version)) {
    btn.textContent = '已是最新 v' + (UPDATE.version || '?');
    restore('', 4000);
    return;
  }

  /* 挑对应那一份资源：手机版跑的就拿手机版 （data-mobile 由 mobile/patch.py 打上）*/
  const wantMobile = document.documentElement.hasAttribute('data-mobile');
  const wantName = wantMobile ? 'pdx-map-editor-mobile.html' : 'pdx-map-editor.html';
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  /* 兜底同样按平台区分
 *   兜底不能接受任意 .html：release 缺少手机版时，手机版会下载到电脑版，安装后界面布局错误。
 *   手机版只在名称含 mobile 的资源中兜底；电脑版只在名称不含 mobile 的资源中兜底。
 */
  const hit = assets.find(a => a && a.name === wantName)
    || assets.find(a => a && /\.html$/i.test(a.name)
      && (wantMobile ? /mobile/i.test(a.name) : !/mobile/i.test(a.name)));

  btn.classList.add('is-new');
  btn.textContent = '发现 v' + latest + '，正在下载…';
  try { PDXLOG.event('update', '发现新版本 ' + latest + '（本地 v' + UPDATE.version + '）'); } catch (_) {}

  if (!hit || !hit.browser_download_url) {
    btn.textContent = '未找到 .html，正在打开发布页';
    btn.disabled = false;   // 不放开的话 onclick 永远不触发（disabled 的按钮不派发事件）
    btn.onclick = () => window.open(rel.html_url || ('https://github.com/' + UPDATE.repo + '/releases/latest'), '_blank', 'noopener');
    return;
  }

  /* 直接抓下载链接：跨域时 `download` 属性会被忽略，靠 GitHub 自己的
     Content-Disposition: attachment 落地 所以文件名会是资源名*/
  const a = document.createElement('a');
  a.href = hit.browser_download_url;
  a.download = hit.name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { try { a.remove(); } catch (e) {} }, 800);

  btn.textContent = 'v' + latest + ' 已开始下载，用它换掉旧文件';
  setTimeout(() => {
    btn.textContent = '重新下载 v' + latest;
    btn.disabled = false;
  }, 6000);
}

/* 接入「检查更新」（与署名一同初始化，启动页加载后即可点击） */
export function bindUpdateCheck() {
  UPDATE.version = metaOf('pdx-version');
  const btn = byId('btn-check-update');
  if (!btn) return;
  btn.addEventListener('click', () => { checkUpdate(btn); });
}

/* 「下载地图包」使用的两个底层工具
 * 选图页按下「下载地图包」后，卡片区切换为可下载卡片：点击即下载对应地图包，下载完成移除该卡，
 * 全部完成后恢复正常界面（流程见 bindPackDownload）。
 * 本段只负责两个底层函数。
 */
let PACK_ASSETS_CACHE = null;

/** 问 GitHub 最新 release 要 .pdxmap 清单 （问过一次就缓存，接口一小时只给 60 次）*/
export async function fetchReleaseAssets() {
  if (PACK_ASSETS_CACHE) return PACK_ASSETS_CACHE;
  const r = await fetch('https://api.github.com/repos/' + UPDATE.repo + '/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const rel = await r.json();
  PACK_ASSETS_CACHE = {
    assets: (Array.isArray(rel.assets) ? rel.assets : [])
      .filter(a => a && /\.pdxmap$/i.test(a.name))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
    htmlUrl: rel.html_url || ('https://github.com/' + UPDATE.repo + '/releases/latest'),
  };
  return PACK_ASSETS_CACHE;
}

/* 将资源交由浏览器下载（跨域无法读取字节，只能由浏览器落盘；同「检查更新」） */
export function downloadAsset(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { try { a.remove(); } catch (e) {} }, 800);
}

/**
 * 地图包的显示名
 *   pdx-hoi4-vanilla.pdxmap → 「HOI4 原版」；pdx-hoi4-alt.pdxmap → 「HOI4 修改边界」
 *   卡片上不显示版本号：名称右侧不放其他内容 无法识别的包原样显示文件名，不做猜测
 */
const PACK_DISPLAY_NAMES = {
  'ck3-vanilla': 'CK3 原版',
  'eu4-vanilla': 'EU4 原版',
  'eu5-full': 'EU5 原版',
  'vic3-vanilla': 'VIC3 原版',
  'hoi4-vanilla': 'HOI4 原版',
  'hoi4-alt': 'HOI4 修改边界',
};
const PACK_GAME_NAMES = { ck3: 'CK3', eu4: 'EU4', hoi4: 'HOI4', vic3: 'VIC3', eu5: 'EU5' };
const PACK_VARIANT_NAMES = { vanilla: '原版', alt: '改版', full: '完整' };

export function prettyPackName(file) {
  const base = String(file).replace(/\.pdxmap$/i, '').replace(/^pdx-/i, '');
  if (PACK_DISPLAY_NAMES[base.toLowerCase()]) return PACK_DISPLAY_NAMES[base.toLowerCase()];
  const m = /^([a-z0-9]+)-(.+)$/i.exec(base);
  if (!m) return base;
  const g = PACK_GAME_NAMES[m[1].toLowerCase()];
  if (!g) return base;
  return g + ' ' + m[2].split('-').map((w) => PACK_VARIANT_NAMES[w] || w).join(' ');
}
