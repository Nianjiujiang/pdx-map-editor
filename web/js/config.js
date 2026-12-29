/**
 * 静态配置：游戏术语、地图清单、工具栏、设置出厂值、名称策略与类别色表。
 * 这里只放不会在运行时被改写的常量；状态、计算与界面交互都在 app.js。
 */

/**
 * 每个游戏的术语、存档键与显示名
 *
 * 渲染层由两个游戏共用：EU4 的「省份 / 地区 / 区域 / 大洲」同为五级，与 titlemap 的 5 行一一对应，差异仅在叫法。
 *
 * 仅保留实际读取的字段：`modName` / `exportKind` / `exportTip` / `brushTip` 已删除，全仓库无消费者（编辑器未实现「导出 mod」），保留会误导。
 */
export const GAMES = {
  /* CK2 是独立模式，并非「CK3 加别名」。渲染层与 CK3 共用（同为五级头衔界面），但规则各自定义：
 * · 四级而非五级：帝国 / 王国 / 公爵领 / 伯爵领，无男爵领；CK2 的男爵领是伯爵领内的地产，不占地图像素（层名与层数一律读 `meta.tiers`，前端不得硬编码，见 build_ck2.py 开头）。
 * · 名称含中文：走汉化 mod 的「自造三字节」编码（`parsers/ck2/hanhua.py` 回退链：汉化中文 → 原版英文 → 键名），搜索支持中英文。
 * · 剧本层为 1066（日期读游戏书签，见 `meta.bookmark`），另有「空白剧本」一层，构造与其他游戏相同。
 */
  ck2: {
    id: 'ck2',
    name: 'CK2',
    brand: 'CK', brandSmall: 'II',
    title: 'CK2 · 悖论制图',
    entity: '头衔',
    saveKey: 'ck2-map-editor/v1',
    filePrefix: 'ck2',
    searchHint: '支持中文名、英文名，以及 c_/d_/k_/e_ 开头的 key',
    searchPlaceholder: '',
    pickHint: '这个颜色在数据里归好几个头衔，挑一个当标记',
    colorTip: '显示头衔自带的颜色',
    borderTip: '给头衔区域描边（和「填色·边界」二选一）',
    labelsTip: '在地图上标出头衔名字',
    notInMap: '这块地不在 CK2 的地图范围内。',
  },
  ck3: {
    id: 'ck3',
    name: 'CK3',
    brand: 'CK', brandSmall: 'III',
    title: 'CK3 · 悖论制图',
    entity: '头衔',
    saveKey: 'ck3-map-editor/v1',
    filePrefix: 'ck3',
    searchHint: '支持中文名、英文名、c_/d_/k_/e_ 开头的 key',
    searchPlaceholder: '',
    pickHint: '这个颜色在数据里归好几个头衔，挑一个当标记',
    colorTip: '显示头衔自带的颜色',
    borderTip: '给头衔区域描边（和「填色·边界」二选一）',
    labelsTip: '在地图上标出头衔名字',
    notInMap: '这块地不在 CK3 的地图范围内。',
  },
  eu4: {
    id: 'eu4',
    name: 'EU4',
    brand: 'EU', brandSmall: 'IV',
    title: 'EU4 · 悖论制图',
    entity: '省份',
    saveKey: 'eu4-map-editor/v1',
    filePrefix: 'eu4',
    searchHint: '支持 TAG 与势力名、区域名、地区名、省份名；key 形如 SWE / p_118 / brittany_area。',
    searchPlaceholder: '',
    pickHint: '这个颜色在数据里归好几个省份，挑一个当标记',
    colorTip: '显示省份 / 地区自带的颜色',
    borderTip: '给省份区域描边（和「填色·边界」二选一）',
    labelsTip: '在地图上标出地名',
    notInMap: '这块地不在 EU4 的地图范围内。',
  },
  hoi4: {
    id: 'hoi4',
    name: 'HOI4',
    brand: 'HOI', brandSmall: 'IV',
    title: 'HOI4 · 悖论制图',
    entity: '省份',
    saveKey: 'hoi4-map-editor/v1',
    filePrefix: 'hoi4',
    searchHint: '支持 TAG 与势力名、州名、战略区名、城市名；key 形如 GER / STATE_118 / STRATEGICREGION_1。',
    searchPlaceholder: '',
    pickHint: '这个颜色在数据里归好几个省份，挑一个当标记',
    colorTip: '显示国家 / 州自带的颜色',
    borderTip: '给省份区域描边（和「填色·边界」二选一）',
    labelsTip: '在地图上标出地名',
    notInMap: '这块地不在 HOI4 的地图范围内。',
  },
  eu5: {
    id: 'eu5',
    name: 'EU5',
    brand: 'EU', brandSmall: 'V',
    title: 'EU5 · 悖论制图',
    entity: '地点',
    saveKey: 'eu5-map-editor/v1',
    filePrefix: 'eu5',
    searchHint: '支持 TAG 与势力名，以及 国家 / 区域 / 地区 / 省份 / 地点的名字。',
    searchPlaceholder: '',
    pickHint: '这个颜色在数据里归好几个地块，挑一个当标记：',
    colorTip: '显示地块自带的颜色',
    borderTip: '给地块描边（和「填色·边界」二选一）',
    labelsTip: '在地图上标出地名',
    notInMap: '这块地不在 EU5 的地图范围内。',
  },
  vic3: {
    id: 'vic3',
    /* 显示名统一为「VIC3」
 *   只改对外显示名，以下字段保持不变：
 *     · `id: 'vic3'` / `game: 'vic3'`（数据 meta、存档键、测试均在用）
 *     · `dir: '/data_vic3'`（缓存目录）
 *     · `saveKey` / `filePrefix`（存档与导出文件名，变更会导致旧存档无法衔接）
 *     · `brand` / `brandSmall`（图形化标识：VIC + 上标 3，不是文字名）
 *   该改动不涉及任何数据 / 存档 / 路径，仅调整显示名。
 */
    name: 'VIC3',
    brand: 'VIC', brandSmall: '3',
    title: '维多利亚3 · 悖论制图',
    entity: '省份',
    saveKey: 'vic3-map-editor/v1',
    filePrefix: 'vic3',
    searchHint: '支持 TAG 与势力名、州名、战略区名；key 形如 SWE / STATE_SVEALAND / p_118。',
    searchPlaceholder: '',
    pickHint: '这个颜色在数据里归好几个省份，挑一个当标记',
    colorTip: '显示国家 / 州自带的颜色',
    borderTip: '给省份区域描边（和「填色·边界」二选一）',
    labelsTip: '在地图上标出地名',
    notInMap: '这块地不在维多利亚3 的地图范围内。',
  },
};


/**
 * 可选地图。key 为单文件版内嵌数据的键，dir 为走服务时的目录。
 *
 * 仅收录游戏自带地图：创意工坊模组地图未取得作者授权，不进入对外发布的单文件（本地烘焙数据并加回条目即可使用）。
 */
export const MAP_CHOICES = [
  { key: 'vanilla', emb: 'vanilla', dir: '/data',        game: 'ck3', label: 'CK3 原版',     note: '9216 × 4608' },
  { key: 'eu4',     emb: 'eu4',     dir: '/data_eu4',    game: 'eu4', label: 'EU4 原版',     note: '5632 × 2048' },
  { key: 'eu5full', emb: 'eu5full', dir: '/data_eu5_full', game: 'eu5', label: 'EU5 原版', note: '16384 × 8192' },
  { key: 'vic3',    emb: 'vic3',    dir: '/data_vic3',   game: 'vic3', label: 'VIC3 原版',  note: '8192 × 3616' },
  { key: 'hoi4',    emb: 'hoi4',    dir: '/data_hoi4',   game: 'hoi4', label: 'HOI4 原版',   note: '5632 × 2048' },
  { key: 'hoi4alt', emb: 'hoi4alt', dir: '/data_hoi4_alt', game: 'hoi4', label: 'HOI4 修改边界', note: '5632 × 2048' },
];


/* 工具栏不使用图标（桌面端仅文字，移动端底部固定一支笔图标 + 当前工具名）
 *   emoji 为彩色，与黑白界面冲突；自绘单色 SVG 观感不佳，故不采用图标方案。
 *   后续如需增加图标，桌面端与移动端需同时处理，避免风格割裂。
 */
export const TOOLS = [
  { id: 'view', label: '查看', key: 'Q', tip: '' },
  { id: 'pick', label: '吸管', key: 'W', tip: '' },
  // 填色：与涂抹共用同一套范围算法，差别仅在于「按住拖动是否连发」
  // 填色为单次操作（点一次应用一次），涂抹支持按住拖动连续应用。
  { id: 'fill', label: '填色', key: 'F', tip: '' },
  { id: 'paint', label: '涂抹', key: 'E', tip: '' },
  { id: 'erase', label: '橡皮', key: 'R', tip: '' },
  { id: 'rename', label: '改名', key: 'N', tip: '' },
  /* 旗帜（剪贴蒙版） 选中后点击地块：无旗则选图贴上，有旗则选中并弹出悬浮窗
 */
  { id: 'flag', label: '旗帜', key: 'T', tip: '' },
];

/** 设置页的出厂值（点「恢复默认」就回到这里）*/
export const SET_DEFAULTS = {
  /* 背景色 / 未上色色：两项分开 bg        = 「背景颜色」默认 180,180,180
 *   unpainted = 「未上色区域」默认 150,150,150（中性灰）
 */
  bg: null, unpainted: null,
  /* 七行颜色：空白区域 / 无归属区域 + 海 / 不可通行海域 / 湖 / 河 / 不可通行
 *   null = 用 `NATURE_RGB`（前三行另在 `_now()` 里给了 180 / 150）
 */
  impass: null, sea: null, isea: null, lake: null, river: null,
  // 线宽五档 / 浓度四档（默认都取标准那一档，见 W_STEPS / PW_STEPS / CONC_STEPS）
  /* 宽度默认一律 1.0 浓度（pa/ra/ca）不变；宽度统一为 1.0。
 * 「地方边界宽度」拆成两条：
 *   · wRegion = 「地区边界宽度」，管父级边界（多级链上层那些线）
 *   · wProv   = 「省份边界宽度」，管子级边界（本层那条线）
 *   两者默认均为 1，与单条设置相等，观感不变。
 *   旧设置键 `w` 保留：旧存档只有它，两条宽度均从它继承（见 syncParentBorder）；
 *   删除后旧存档的这两根滑条会回到默认值。
 */
  wRegion: 1, wProv: 1, w: null,
  pa: 50, ra: 75, ca: 100, pw: 1,
  /* 字号拆成两块：
 *   · `fontPlace` = 地块名（含海 / 湖 / 河 / 荒地名）
 *   · `fontPower` = 势力名（剧本 / 年份那几层 + 涂出来的色块名）
 *   旧的 `font` 保留但不再读取（旧存档只有它）
 *   迁移集中在 `fontSizes()` 一处，不在各处重复实现
 */
  fontPlace: 1, fontPower: 1,
  /* 导入的字体：存的是族名（PDX-Font-xxx） 空串 = 用默认栈；库里的字体被删掉时，此处留着的族名匹配不上，
 *   开机时自动退回默认（见 bindFontPicker）
 */
  fontFacePlace: '', fontFacePower: '',
  /* 水域边界那一对
 *   不沿用省份 / 地区那一档
 *   宽度 1（六档表里那一档，与其他档位同一口径）
 *   不透明度默认 25%
 *   与「默认关闭水域边界」配合：该档默认是很淡的辅助线，
 *   界面勾选后可见，但不抢占视觉
 *   荒地那一对（wasteW / wasteA）不恢复：只点名了水域，
 *   荒地仍然没有专属边界（见 check_wiring 的退役名单）
 */
  waterW: 1, waterA: 25,
  /* 荒地边界那一对
 *   宽度与水域那对一致，为 1
 *   不透明度默认 100%（实心）
 *   与水域那条出厂值不同：水域 25%（很淡的辅助线），荒地 100%（实心），不可改成一致
 *   两者仍为独立一档，不沿用省份 / 地区那一档
 */
  wasteW: 1, wasteA: 100,
  // 背景那两条线各有一套宽度 + 浓度（可调；显示开关已去掉）
  //   宽度跟「势力线宽」一个口径（格数 直接就是粗细）；浓度是百分比
  // （水域 / 荒地的专属宽浓出厂值已随开关一起退役，水走普通头衔边界）
  // 名字显示上限：按连通域面积从大到小取前 N 个
  // 自从"一个连通域一个名字"之后，全图能有几千坨（EU4 的 1444 有 1863 坨）
  // 标签层每帧遍历，故设上限防卡顿；数量范围 1~20。
  // 滑杆最右那一格（21）= 无上限（省掉单独的勾选框）
  //
  // 默认值不可压得过低（否则国名大量不显示）：
  // 真正决定「画面上能看见几个」的是字号门槛（√面积 × 缩放 × 0.18 ≥ 4px），
  // 全图视图下 EU4 只放行 62 个、EU5 42 个
  // 默认若为 12，会把门槛放出来的那些再砍掉一半，看起来「到处都没名字」
  // 默认 12：每个国家最多留 12 个名字（本土 + 11 块殖民地）
  labelMax: 12,
  /* 地名上限：与「势力名称上限」同一套档位
 *   （1~21，`21` = 无上限，默认 12），也是按组各留 N 个：
 *   势力的「一组」是一个国家；地名的「一组」是一个头衔 设此上限的原因：地名改为「每个连通域一个标」之后，
 *   一个头衔底下可能有很多碎块（CK3 的飞地 / EU4 的岛群 / 群岛伯爵领）；
 *   不封顶时细层会碎成一片
 */
  /* 地名上限
 *   （1~21，`21` = 无上限）
 *   默认从 12 改为 1：每个头衔 / 连通域只留最大的那一个标，想多显示可自行拉高
 *   `placeCapV1` 是一次性迁移标记：旧存档里仍为旧默认 12 的迁到 1，
 *   之后自行改过的值不再被覆盖
 */
  labelPlaceMax: 1,
  placeCapV1: 1,
  /* 两种名称的不透明度（%）：势力名称 = 剧本 / 年份层，地名 = 地区 / 省份 / 地点层。
 *   界面称「势力名称」；其覆盖剧本 / 年份层的势力名，称「国名」会缩小范围。
 *   变量名 labelAC / alphaCountry 为历史命名，保持不变（改动面过大）。
 *   半透明可保留下方填色与边界（档位：25 / 50 / 75 / 100）。
 */
  labelAC: 50,
  labelAP: 50,
  /* P 社式排版 国名 / 大地名贴着版图排（在版图里找基线 → 逐字弯曲，见 maplabels.js）
 *   `both` = 国名 + 地名 / `power` = 只排国名 / `off` = 横排
 *   旧存档没有这个键，取 `both`（新功能默认开启）
 */
  mapNameFit: 'both',
  // 排版调试：把基线 / 字框 / 包围盒 / 质心画出来（默认关）
  mapNameDebug: false,
  // 取完色切到哪个画图工具（涂抹 / 填色，可在设置里选）
  pickTool: 'paint',
  /* 涂色限制 `both`  = 上色 + 标记（颜色和标记名一起写）
 *   `color` = 仅上色：只改颜色，不改动已有标记（画笔框里的「标记」不生效）
 *   仅作用于「上色」；擦除仍四样一起清（否则标记会留在没有颜色的地上）
 */
  paintLimit: 'both',
  /* 跨剧本搜国家开启后，搜索框除当前地图外，还会按 TAG / 国名检索本机其他剧本（其他游戏地图）的 countryTags。
 *   仅搜国家（tag），不跨剧本搜地区 / 省份：地区划分因图而异。
 *   默认关闭，保持与原有搜索结果一致。
 */
  searchCross: false,
  // 图例（预览 + 导出共用同一套排版）
  legend: false, legendTitle: '', legendTitleOnly: false,
  legendPos: 'tl', legendSize: 'm', legendScale: 1, legendFont: '',
  legendCols: 1, legendBg: '#ffffff', legendBgAlpha: 90,
  legendBorder: '#000000', legendFg: '#111111', legendFgAuto: false,
  legendBox: 'square', legendX: 0.04, legendY: 0.04,
};


/* 线宽五档 / 浓度四档：档位较少，用下拉「选一档」比滑杆连续拖动更明确。
 *   这两张表须与 `index.html` 中五个 `<select>` 的 `value` 一致（测试中有断言校验）。
 *   浓度四档：25% / 50% / 75% / 100%。
 */
/* 0.5 这一档用于「看细节时不想被线压住」的场合 因此线宽从 1 起改为六档
 */
export const W_STEPS = [0.5, 1, 1.5, 2, 2.5, 3];    // 地方边界宽度六档（默认 1）
export const PW_STEPS = [0.5, 1, 1.5, 2, 2.5, 3];    // 势力边界宽度六档（该值即线粗，不是倍率）默认 1
/* 0% 这一档：那条线完全不画 等于单独关掉这一种边界而保留其余设置
 */
export const CONC_STEPS = [0, 25, 50, 75, 100];      // 边界浓度五档


/**
 * 四类类别名（河 / 湖 / 海 / 不可通行那几样） 既定口径：「没有名字的就说它是什么」
 */
export const TYPE_LABEL = { 2: '海洋', 3: '湖泊', 4: '河流', 5: '不可通行海域', 6: '不可通行区域' };


/**
 * 名字显示方案（管理地图上的名字，与悬停卡片是两件事）。
 *
 *   规则：
 *    陆地：照旧
 *    湖泊：EU4/EU5 显示，其他不显示
 *    河流：CK2/CK3 不显示，其他无此设定
 *    海域：CK2/EU4/EU5/VIC3 显示，CK3 不显示
 *          HOI4 只有战略区显示，state 与 prov 不显示
 *    不可通行区域：CK3 不显示，EU4/EU5 显示，其他无此设定
 *
 *   读法（「无此设定」= 该作没有这一类，故不显示）：
 *    · 湖：EU4 / EU5 / CK2（CK2 的湖泊与河流有名字）。
 *      CK2 数据中的「湖」由构建期算出（四邻全陆地，见 `build_ck2.find_enclosed_lakes`）；
 *      该档位缺失时湖会被并进 `#sea`，属分类错误而非规则。
 *    · 河：CK2 显示；CK3 不显示；其他无此设定 → 按海处理
 *      （「无此设定」= 该作不分河这一类别，属水但落到 `kind=2`，见 `labelZoneOf`）。
 *    · 荒地（不可通行）：仅 EU4 / EU5。
 *    · 海：CK2 / EU4 / EU5 / VIC3。
 *
 *   HOI4 无需此处特判：「只有战略区显示」由数据决定：
 *   该作海名只挂在 `#sea_sr_*` / `#lake_sr_*` 上，
 *   state / prov 两层为 `#<地块号>` 占位，真名表亦无，
 *   `drawLabels` 的「占位名不出标」规则会自动拦截。
 *   VIC3 三层均有真名，照常出标。
 */
export const NAME_POLICY = {
  land: { ck3: true, ck2: true, eu4: true, eu5: true, hoi4: true, vic3: true },
  sea: { ck3: false, ck2: true, eu4: true, eu5: true, hoi4: true, vic3: true },
  lake: { ck3: false, ck2: true, eu4: true, eu5: true, hoi4: false, vic3: false },
  river: { ck3: false, ck2: true, eu4: false, eu5: false, hoi4: false, vic3: false },
  waste: { ck3: false, ck2: false, eu4: true, eu5: true, hoi4: false, vic3: false },
};


/** 类别码 → 设置里那一行的键 （1 陆地没有颜色行：陆地照旧用它自己的颜色）*/
export const KIND_SETTING = { 1: null, 2: 'sea', 3: 'lake', 4: 'river', 5: 'isea', 6: 'impass' };


/** 七行的出厂色 （跟 `index.html` 那七行、跟 `build_data.py` 的类色一字不差）*/
export const NATURE_RGB = {
  impass: [94, 94, 94], sea: [32, 57, 92], isea: [26, 46, 71],
  lake: [47, 110, 150], river: [62, 136, 181],
};


/**
 * 类别名表（身份标码 → 中文类别名） 顺序为先不可通行海域（5）再不可通行区域（6）（既定规则）
 *    1 = 陆地：没有类别名 （陆地照旧显示自己的头衔名）
 */
export const CATEGORY_NAME = { 2: '海洋', 3: '湖泊', 4: '河流', 5: '不可通行海域', 6: '不可通行区域' };
