/**
 * 渲染器着色器源码与降级变体。
 *
 * 这里只放 GLSL 字符串与「切掉某几条边界通道」的纯文本变换；
 * 编译、链接、纹理与状态都在 gl.js。改着色器时只需要看这一份。
 * 切块标记（@@LITE_CUT_BEGIN@@ / @@MID_CUT_*@@）与变体表必须和这里保持同步。
 */

export const VERT = `#version 300 es
in vec2 aPos;
uniform vec4 uView;
out vec2 vMap;
void main() {
  vMap = uView.xy + aPos * uView.zw;
  vec2 clip = vec2(aPos.x * 2.0 - 1.0, aPos.y * 2.0 - 1.0);
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

/* 整数纹理全部停用。
 *
 * HOI4 的报告与图形体检定位到根因（Adreno 616 · Chrome 132）：
 *    · 「整数纹理采样: 读回 0，应该是 156」    → R16UI + texelFetch 恒为 0
 *    · 「分块数组纹理: 读回 0 / 0 / 0」        → R16UI 数组纹理一层都采不出
 * 于是每个像素的省份 id 都是 0 → 全图按 0 号地块上色 → 纯白 255,255,255，
 * 而地名走 2D canvas，不受影响。
 * （报告里的 WEBGL2_UNAVAILABLE 属于 content:// 那条路径，与此无关。）
 *
 * 16 位值改用 RG8 归一化（低字节 R、高字节 G），仍是 2 字节/像素，
 * 显存不增加；8 位值改用 R8 归一化（与 uBorderDepth 同一套）。
 * 归一化纹理是所有驱动的最快路径，避开整型采样。
 * 代价：着色器里多一次解码（两次乘、一次移位，可忽略）。
 * 收益：不再有任何整数采样器，这一类驱动 bug 整体消失。
 */
export const FRAG = `#version 300 es
precision highp float;
precision highp int;
/* 采样器的精度必须单独声明。
 *
 * GLSL ES 3.00 中 sampler 类型没有默认精度，不声明会在部分驱动上编译失败：
 *      ERROR: 0:9:   'sampler2DArray' : No precision specified
 *      ERROR: 0:178: 'sampler2DArray' : No precision specified
 * （AMD Radeon 610M · ANGLE D3D11；ANGLE 校严格，桌面原生 GL 常常放过，
 *   因此本地怎么试都正常，一到 ANGLE 就白屏。）
 *
 * 整数纹理退役时，usampler 的两行精度声明被删除，却未补归一化版本的声明，
 * 会使采样器全部失去精度声明，构成全平台隐患。
 * sampler2DArray 与 sampler2D 是两个独立类型，各需声明一次。
 */
precision highp sampler2D;
precision highp sampler2DArray;

uniform sampler2D uProv;          // RG8    province id（低字节 R · 高字节 G）
// 分块路径（原尺寸 16384×8192 用）：每层一块
// uUseTiles == 0 时下面的 provAt() 退化为读 uProv，
// 与不分块时完全等价，半尺寸那套一点不受影响。
uniform sampler2DArray uProvArr;  // RG8    每层一块
uniform ivec2 uProvTiles;         // (tileW, tileH)
uniform int   uProvCols;          // 每行几块
uniform int   uUseTiles;          // 0 = 用 uProv（老路）, 1 = 用 uProvArr（分块）
/* 降采样倍数（只有"数组纹理都采不出"的设备才 >1）
 *   这类机器无法使用分块贴图，只能把 id 图缩小上传（一块 2D 贴图即可容纳）
 *   画面上的省界会粗一些，但地图仍可显示、涂色和悬停
 *   取整除法即可（最近邻，缩图后的省界会粗一格）*/
uniform int   uProvScale;
uniform sampler2D uTitleMap;    // RG8    (省份, 层级) → 头衔序号（拍平成一维存）
uniform sampler2D  uColorLut;   // RGBA8  头衔序号 -> 颜色
uniform sampler2D  uPaint;      // RGBA8  province -> 手绘色（alpha=0 表示没涂）
/* 边界粗筛位图：归一化 R8，每个字节存 8 个格子的 1 bit
 *   1 = 该格靠近省界，值得跑射线；0 = 该格不可能画到线
 *   与当前层、涂色无关，换层 / 涂色都不需要重算
 *   未接入该图时 _nearSeam 恒真 → 完全退回逐像素射线，不会画错
 *   采样用 texelFetch；归一化取样后需 ×255 还原
 *   纹理格式与着色器声明必须一致：纹理用 R8、声明写 usampler2D 会因
 *     uint 与 float 混算而编译失败，报错形如
 *     '*' : no operation exists that takes 'highp uint' and 'const float'
 */
uniform sampler2D  uBorderDepth;
uniform int        uBorderDepthOn;
uniform sampler2D  uPaintLabel; // RG8    province -> 标记编号（0 = 没涂）
uniform ivec2 uMapSize;
uniform int   uTitleMapW;       // 归属表纹理的宽度
uniform int   uNumProvinces;    // 省份总数（拍平索引要用）
uniform int   uPaintW;          // 手绘层纹理的宽度（同样是拍平的）
uniform int   uTier;           // 颜色取哪一层
uniform int   uEditTier;       // 边界和悬停看哪一层
uniform int   uFineTier;       // 最细层（荒地逐块节点住在这一层）
uniform int   uShowTitles;
uniform int   uShowPaint;
uniform float uMix;
uniform int   uBorderTitle;     // 画不画头衔之间的分界线
uniform int   uBorderPaint;     // 画不画手绘色块的分界线
uniform int   uPaintOnly;       // 1 = 当前没停在年份视图（CK3 那种没有年份层的也算）
                                //     JS 那边 = !(有年份层 && 视图停在年份层)
                                //     用途：没开年份视图时，未上色的地块之间不互相划界
uniform vec3  uUnpainted;       // 「未上色区域」的颜色
uniform float uBorderW;         // 分界线线宽，单位是设备像素
uniform int   uExtraCount;      // 链上还有几级（0~4）
uniform int   uExtraTier[4];    // 每一级看哪一层
uniform float uExtraW[4];       // 每一级的线宽（越往上越粗）
uniform int   uExtraShow[4];    // 每一级那个开关开没开
uniform float uExtraA[4];       // 每一级的浓度（本层之上：父级可半透明）
uniform float uBorderA;         // 分界线浓度
uniform float uPaintBorderW;    // 填色边界的宽度（默认取上两层）
                                // 注意别与上面的 uPaintW（手绘纹理宽度）重名
uniform float uPaintBorderA;    // 填色边界的浓度（实心）

uniform float uMapPerPx;        // 一个设备像素等于多少个地图像素
uniform int   uNoAA;            // 1 = 关掉抗锯齿（整图导出用：每个像素取精确颜色）
uniform int   uLutW;
uniform int   uRealTitles;      // 序号 >= 它的都是海/湖/河/山这类伪头衔
uniform uint  uHoverTid;        // != NONE 时按当前层那个头衔整片亮（新包：一片一个 tid）
uniform int   uHoverPaintOn;    // 1 = 高亮按涂色认族（只有剧本粒度 + 填色·边界时）
uniform vec3  uHoverPaint;      // 要高亮的那一族的涂色
uniform int   uHoverPid;        // >0 = 只高亮这一个地块（老包那种共享伪节点退回这一条）
/* 「同一片海」的编组号 —— 老包的退路
 *   每层一片的包里，同一片 = 同一个 tid，直接比较 uHoverTid 即可
 *   但每层一片之前打的包里，全世界的海共用一个 #sea（tid 相同）：
 *     按 tid 亮会让全世界的海一起亮，按 pid 又只能亮一格
 *   → 那批包由 CPU 侧按当前编辑层那张水域名表编号：同名 = 同一组
 *     （见 gl.js 的 rebuildHoverGroups / app.js 的悬停逻辑）
 *   组号每个 pid 一个（EU5 最细层有 3635 组，超过 8 位，按 16 位传入）
 *   uHoverGroupId == 0 表示未编组（新包），走 uHoverTid / uHoverPid 两条
 *   编组优先于后两条（新包传的就是 0，不会冲突）
 */
uniform sampler2D  uHoverGroup; // RG8    province -> 组号（1..N 海 · N+1.. 荒地 · 0 = 不属于任何一片）
uniform int   uHoverGroupW;     // 那张表的宽度（与手绘层同一套拍平写法）
uniform uint  uHoverGroupId;    // != 0 = 亮这一组（同一片海的所有地块，不是全世界的海）
uniform uint  uHoverLabel;      // 要高亮那一族的标记编号（0 = 没涂），同色不同标记 = 两块
uniform vec3  uBackdrop;
/* 底层身份标（meta.kindMask 传成一张每 pid 一格的表）
 *   0 = 空位（0 号不用）/ 1 陆地 / 2 海洋 / 3 湖泊 / 4 河流 /
 *   5 不可通行海域 / 6 不可通行区域
 *   用途：每一格按它最底层那个 pid 的身份上色 ——
 *     归属、当前层有没有片，都不参与
 *   uKindOn == 0（老包没有这枚标）→ 整条让开，行为不变
 */
uniform sampler2D uKindTex;     // R8     0..6（归一化，取样后 ×255 还原）
uniform int   uKindOn;
uniform int   uKindW;           // 拍平宽度（与 hoverGroup 同一套写法）
uniform vec3  uNature[5];       // 2..6 → 海 / 湖 / 河 / 不可通行海域 / 不可通行

/* 「水域 · 边界」那条线
 *   只负责水域之间（海洋 / 湖泊 / 河流 / 不可通行海域，身份码 2..5）的缝
 *   海岸线（水 ↔ 陆）仍归本层头衔线，不归它
 *   同一条缝只有一个出处：旧通道（本层线 / 填色 / 多级链）在这一条上让开
 *     （见 main 里的射线）
 *   独立通道：地区 / 势力 / 填色三个开关都不管它，
 *     因此"边界全关"也不影响它，只认自己的开关
 *   走编辑层（uEditTier），与本层头衔线同一层，换层即换粒度
 */
uniform int   uWaterBorderOn;
uniform float uWaterBorderW;    // 粗细（格数，与其它边界同一个单位）
uniform float uWaterBorderA;    // 浓度（0~1）
uniform sampler2D uWaterKind;   // R8    每 pid 一格：0 = 不是水 / 2..5 = 那四类
uniform int   uWaterKindW;      // 拍平宽度（与 kindTex 同一套）

/* 国旗（剪贴蒙版）
 *
 *   每个省份记录一个旗号（0 = 没旗），渲染时按旗号取旗面颜色
 *   → 旗子被国土形状裁掉（不在这个旗号里的省不会走到这张表）
 *   → 头衔线 / 国名照旧压在上面，因为它们画在颜色之后
 *
 *   旗子按色块分组，不按头衔 —— 一个色块能跨好几个头衔
 *     （涂色层 A 色 A 名，见 app.js 的 rebuildPaintBlocks）→ 只能按 pid 记录
 */
uniform sampler2D uFlagIdx;     // RG8     pid → 旗号（低字节 + 高字节×256，0 = 没旗）
uniform int   uFlagIdxW;        // 拍平宽度（与 kindTex 同一套）
uniform sampler2D uFlagSlots;   // RGBA32F 每面旗两格：矩形(x0,y0,x1,y1) / 图集uv(u0,v0,u1,v1)
uniform int   uFlagSlotW;
uniform sampler2DArray uFlagTex; // 一层一面旗的数组纹理（层数按需增长）
                                  //   每面旗各占一层，不再受图集格数限制
uniform int   uFlagOn;          // 0 = 整条让开（没贴任何旗时开销为零）

/* 「荒地 · 边界」那条线
 *   与水域那条同构：只管"荒地 ↔ 荒地"的缝
 *   荒地挨着陆地 / 水的外缘不归它，仍归本层头衔线
 *   没有自己的纹理 —— 读的是 uKindTex（身份标原样，6 = 不可通行）
 *     那张本来就是每 pid 一格的 usampler2D，而且一直绑着
 *     （水域那条读 uWaterKind，因为"认不认得出是水"需要另算一遍；
 *       荒地不用算：kindMask 里 6 就是 6）
 *   独立通道：地区 / 势力 / 填色三个开关都不管它，
 *     "边界全关"也不影响它，只认自己的开关
 *   走编辑层（uEditTier），与别的边界同一层
 */
uniform int   uWasteBorderOn;
uniform float uWasteBorderW;    // 粗细（格数）
uniform float uWasteBorderA;    // 浓度（0~1）

in vec2 vMap;
out vec4 outColor;

const uint NONE = 65535u;

// 地图矩形之外：只铺一层底色。
// 否则视口越界时，采样会被 CLAMP_TO_EDGE 沿边缘拉成横向色带。
const vec3 OUTSIDE = vec3(0.035, 0.043, 0.052);

/* ============ 归一化解码：16 位值读回来是两个通道 ============
 *
 *  不再使用整数纹理（HOI4 报告 + 图形体检定位）
 *
 *     Adreno 616 + Chrome 132 上实测：
 *       「整数纹理采样: 读回 0，应该是 156」        ← R16UI + texelFetch 恒给 0
 *       「分块数组纹理: 读回 0 / 0 / 0」            ← R16UI 数组纹理一层都采不出
 *     于是每个像素的省份 id 都是 0 → 整张图按 0 号地块上色 → 纯白 255,255,255，
 *     而地名走 2D canvas，不受影响。
 *
 *     这是驱动 / ANGLE 翻译层的问题，换写法绕开：16 位值拆成
 *     R = 低字节 · G = 高字节，用归一化 RG8 传（仍是 2 字节/像素，
 *     显存不增加），着色器里 r×255 + g×255×256 还原；
 *     8 位值用归一化 R8（与 uBorderDepth 同一套，各家最快路径）。
 *
 *  采样一律 NEAREST + texelFetch —— 这些格子是枚举值，插值无意义。
 *  取整用加 0.5 再取整（不是直接 int()）：归一化反算有 ~1e-5 误差，
 *    int() 朝零截断，168/255*255 稍有偏小就变成 167，整张图会逐渐错位。
 */

/** R8 归一化取样 → 0..255 的整数 */
int u8At(sampler2D t, ivec2 xy) {
  return int(texelFetch(t, xy, 0).r * 255.0 + 0.5);
}

/** RG8 归一化取样 → 0..65535 的整数（R = 低字节 · G = 高字节） */
uint u16At(sampler2D t, ivec2 xy) {
  vec4 c = texelFetch(t, xy, 0);
  uint lo = uint(c.r * 255.0 + 0.5);
  uint hi = uint(c.g * 255.0 + 0.5);
  return lo + hi * 256u;
}

/** 数组纹理同理（分块路径） */
uint u16AtArr(sampler2DArray t, ivec3 xy) {
  vec4 c = texelFetch(t, xy, 0);
  uint lo = uint(c.r * 255.0 + 0.5);
  uint hi = uint(c.g * 255.0 + 0.5);
  return lo + hi * 256u;
}

/** (省份, 层级) → 头衔序号。
 *
 *  归属表拍平成一维存（索引 = 层级 × 省份数 + 省份），不是二维的：
 *  维多利亚3 有 4 万多个省份，拿「省份数 × 层级数」当纹理宽度会超掉显卡的
 *  MAX_TEXTURE_SIZE（常见是 16384），二维存根本传不上去。
 */
uint titleAt(uint pid, int tier) {
  int idx = tier * uNumProvinces + int(pid);
  return u16At(uTitleMap, ivec2(idx % uTitleMapW, idx / uTitleMapW));
}

/** 手绘层也是拍平存的（索引 = 省份，宽度压在 uPaintW 以内） */
vec4 paintOf(uint pid) {
  int i = int(pid);
  return texelFetch(uPaint, ivec2(i % uPaintW, i / uPaintW), 0);
}

uint paintLabelOf(uint pid) {
  int i = int(pid);
  return u16At(uPaintLabel, ivec2(i % uPaintW, i / uPaintW));
}

/** 这个地块属于哪一片海 / 荒地（0 = 不属于任何一片）
 *
 *  与 paintLabelOf 同一套拍平索引（宽度另给一个 uniform，两者可能不同）
 *  这些表一律 texelFetch，不能用 sampler 的插值采样
 */
uint hoverGroupAt(uint pid) {
  int i = int(pid);
  return u16At(uHoverGroup, ivec2(i % uHoverGroupW, i / uHoverGroupW));
}

/** 这个地块最底层那个 pid 的身份（1 陆地 / 2 海 / 3 湖 / 4 河 / 5 不可通行海域 / 6 不可通行）
 *
 *  uKindOn == 0（老包没有 kindMask）→ 一律返回 1（陆地），调用方的覆盖逻辑让开
 *  归一化 R8 + texelFetch（与 hoverGroupAt 同一规矩，不能靠采样器插值）
 */
int kindOf(uint pid) {
  if (uKindOn == 0) return 1;
  int i = int(pid);
  return u8At(uKindTex, ivec2(i % uKindW, i / uKindW));
}

/** 身份 → 类色（调色板里 2..6 那五行，由 JS 侧 applySettings() 传入） */
vec3 natureColor(int k) {
  return uNature[clamp(k - 2, 0, 4)];
}

/** 一个省份此刻该显示成什么颜色。 */
vec4 colorOfPid(uint pid) {
  uint tid = titleAt(pid, uTier);
  vec4 lc = texelFetch(uColorLut, ivec2(int(tid) % uLutW, int(tid) / uLutW), 0);
  // 手绘在最上层：涂过的地直接返回它的颜色；uMix 只作用在头衔色上
  // 与它无关 —— 不论这一层此刻是伪头衔还是没有归属。
  if (uShowPaint == 1) {
    vec4 pc = paintOf(pid);
    if (pc.a > 0.5) return vec4(pc.rgb, 1.0);
  }

  /* 荒地：读最细层那个 wl_ 节点的 LUT
   *
   *   荒地自动上色算出的颜色写在每块荒地自己的最细节点上（wl_<pid>）——
   *   粗层的荒地块是同名几块共用的（#impassable_c_3 之类），颜色会互相覆盖
   *   → 按 uFineTier 查，与当前视图 / 粒度无关
   *
   *   必须排在 kind >= 2 的类色判断之前：
   *     CK3 的荒地底层身份是 kind = 6（不可通行山地），先判 kind 会直接
   *     返回"不可通行区域"的灰色，自动色永远露不出来。
   *
   *   判断"这一格是荒地"：JS 侧 setWasteFixed() 把标记打在 LUT 的 alpha 通道
   *     （荒地 = 255，其余 = 0，该通道别处不用）→ 一次取样即可，不用多传纹理
   *   也必须在 tid == NONE 的早退之前查 —— 剧本层荒地本来就没有归属
   *   手绘层在上面已经先返回（直接涂的荒地仍以涂色为准）
   *   水不会误命中：水的 LUT alpha 是 0，查完继续走 kind 那条
   *   关掉「荒地自动上色」时 JS 会把这份 LUT 写回"不可通行区域"的色，
   *     着色器这边不用再判开关
   */
  {
    uint _fw = titleAt(pid, uFineTier);
    if (_fw != NONE) {
      vec4 _fc = texelFetch(uColorLut, ivec2(int(_fw) % uLutW, int(_fw) / uLutW), 0);
      if (_fc.a > 0.5) return vec4(_fc.rgb, 1.0);
    }
  }

  /* 按底层身份上色
   *   这一格的底层 pid 只要是水 / 不可通行那几类（kind >= 2），直接给类色：
   *     与它在哪一层、有没有片、有没有归属都无关
   *     （EU5 的脚本层海域本来无主 → 未上色灰，正是要解决的问题）
   *   顺序：手绘层在上面（涂过的地已经返回，涂色不受影响）
   *   荒地（alpha 标记）已经在上一步返回，这里只剩真正的水 / 老荒地
   *   kind == 1（陆地）一律往下走原逻辑：
   *     无片（无主）→ uBackdrop / uUnpainted；有片 → LUT 头衔色 + 浓度
   *     脚本层有主地、地理层陆地头衔、国名色、边界都不受影响
   *   老包（uKindOn == 0 → kindOf 恒为 1）→ 这一段永不命中，行为不变
   */
  int _kind = kindOf(pid);
  if (_kind >= 2) return vec4(natureColor(_kind), 1.0);

  /* 没有归属的地块（NONE）—— 两种情形给两种色：
   *   · 没开剧本（uPaintOnly == 1，见它声明处）→ 显示背景色
   *     整张图就是"还没上色的底"，与背景一致
   *   · 开着剧本 → 显示设置里的「未上色区域」
   *     它与背景色是两项（分开配置）—— 默认背景 220、未上色 150
   *   不是透明：透明露出来的是深色底，与海、空地都分不清
   */
  if (tid == NONE) {
    return vec4(uPaintOnly == 1 ? uBackdrop : uUnpainted, 1.0);
  }
  int t = int(tid);
  vec4 c = lc;                      // 上面已经取过这张 LUT 了，不取第二遍

  // 头衔色在这里按「浓度」淡掉 —— 手绘在上面那一步已经返回，不受浓度影响。
  // 浓度不能在最外面统一 mix，否则手绘会一起被淡掉。
  return vec4(mix(uBackdrop, c.rgb, uMix), uShowTitles == 1 || t >= uRealTitles ? 1.0 : 0.0);
}

/** 地图像素 → 省份 id：老路一张整图，新路按块取（两者结果一致）
 *
 *  两条路都是归一化纹理 + texelFetch + 手写解码（见 u16At 那段说明）
 *  uProvScale > 1 时（只有"数组纹理都采不出"的机器才 >1）：
 *     id 图是缩小上传的，坐标要先除回去；取整除法 = 最近邻
 *     省界会粗一点，但地图仍可显示、涂色、悬停
 */
uint provAt(ivec2 ip) {
  if (uProvScale > 1) ip = ip / uProvScale;
  if (uUseTiles == 0) return u16At(uProv, ip);
  ivec2 t = ivec2(ip.x / uProvTiles.x, ip.y / uProvTiles.y);
  ivec2 l = ivec2(ip.x % uProvTiles.x, ip.y % uProvTiles.y);
  return u16AtArr(uProvArr, ivec3(l, t.y * uProvCols + t.x));
}

/** 这一格如果是国旗地盘，取旗面颜色（不是 → alpha = 0）
 *
 *  必须在 colorOfPid 之后定义（它要用 provAt / colorOfPid）
 *  矩形用地图像素写，不做归一化 —— 归一化在 16384 的图上精度不够
 */
vec4 flagAt(uint pid, vec2 pos) {
  int i = int(pid);
  /* 🔴 **旗号用 RG8 两个字节**（2026-11-09）—— 以前只有 R8，255 面以上会回绕：
   *   第 256 面写 256 → 低字节 0（不显示）；第 257 面写 257 → 1，跟第一面串号 ✓
   *   现在低字节 + 高字节 × 256，最多 65535 面 ✓（app 侧有上限提示 ✓）*/
  vec2 fv = texelFetch(uFlagIdx, ivec2(i % uFlagIdxW, i / uFlagIdxW), 0).rg;
  int f = int(fv.r * 255.0 + 0.5) + int(fv.g * 255.0 + 0.5) * 256;
  if (f <= 0) return vec4(0.0);
  /* 每面旗占三格：矩形 / uv / 层号 */
  int b = (f - 1) * 3;
  vec4 rc = texelFetch(uFlagSlots, ivec2(b % uFlagSlotW, b / uFlagSlotW), 0);
  vec4 uv = texelFetch(uFlagSlots, ivec2((b + 1) % uFlagSlotW, (b + 1) / uFlagSlotW), 0);
  float lay = texelFetch(uFlagSlots, ivec2((b + 2) % uFlagSlotW, (b + 2) / uFlagSlotW), 0).r;
  vec2 sz = rc.zw - rc.xy;
  if (sz.x <= 0.5 || sz.y <= 0.5) return vec4(0.0);
  /* uv 必须用连续坐标 pos，不能用格心（ip + 0.5）
   *   用格心 → 每个地图像素里旗面是一块纯色，放大后呈马赛克
   *   用连续坐标 → 一个地图像素内部旗面仍渐变，屏幕分辨率越高旗越细
   *   （遮罩仍按地图像素算，旗子仍被国土形状裁掉）
   */
  vec2 t = (pos - rc.xy) / sz;
  if (t.x < 0.0 || t.y < 0.0 || t.x > 1.0 || t.y > 1.0) return vec4(0.0);
  return vec4(texture(uFlagTex, vec3(mix(uv.xy, uv.zw, t), lay)).rgb, 1.0);
}

vec4 colorAt(ivec2 ip, vec2 pos) {
  ip = clamp(ip, ivec2(0), uMapSize - 1);
  uint pid = provAt(ip);
  vec4 c = colorOfPid(pid);
  /* 国旗盖住颜色（旗面完全盖住）——
   * 但只盖填色，不盖边界线和名字，那些在这之后画
   * pos 是连续坐标（不是格心），旗面清晰度全靠它
   */
  if (uFlagOn == 1) {
    vec4 f = flagAt(pid, pos);
    if (f.a > 0.5) c = f;
  }
  return c;
}

uint pidAt(ivec2 ip) {
  ip = clamp(ip, ivec2(0), uMapSize - 1);
  return provAt(ip);
}

uint tidAt(ivec2 ip) {
  return titleAt(pidAt(ip), uEditTier);
}

vec4 paintAt(ivec2 ip) {
  return paintOf(pidAt(ip));
}

/** 这个像素的标记编号（0 = 没涂） */
uint paintLabelAt(ivec2 ip) {
  return paintLabelOf(pidAt(ip));
}

/** 这个地块是不是水、是哪一类水（0 = 不是水；2 海 / 3 湖 / 4 河 / 5 不可通行海域）
 *
 *  算不出水陆的包（没有 kindMask、也没有 #sea_ 那几把键，老包）：
 *     那张表全 0、app 侧给的 waterBorderOn 也是 false → 一律返回 0
 *     → 水域通道整条退化，行为不变
 *     （GLSL ES 3.0 的 uniform 在非一致控制流里照样能读，
 *       所以这个提前返回是纯优化，不是必须的）
 *  整数纹理一律 texelFetch（与 kindOf / hoverGroupAt 同一规矩）
 *  位置要求：它调 pidAt，必须排在 pidAt 后面
 *     （放错会报"缺前置声明: pidAt"，运行起来是着色器编译失败 → 白屏）
 *     → 与 paintLabelAt 那几个同处一段（都在 pidAt 之后）
 */
uint waterAt(ivec2 q) {
  uint pid = pidAt(q);
  if (pid == 0u) return 0u;
  int i = int(pid);
  return uint(u8At(uWaterKind, ivec2(i % uWaterKindW, i / uWaterKindW)));
}

/** 这一格是水（且算得出水陆）—— 判据收在一处
 *  表全 0 时恒 false → 老包上所有跟水有关的让位都不生效，观感不变
 */
bool waterIs(ivec2 q) {
  return waterAt(q) != 0u;
}

/** 这一格是不是荒地（不可通行区域，身份码 6）
 *
 *  荒地边界与水域边界读的纹理不同：
 *    水域那条读 uWaterKind（app 侧算的"认不认得出是水" 2..5）
 *    荒地这条读 uKindTex（身份标原样 2..6），6 就在里面
 *    → 不用新开纹理、不用新加 uniform（uKindTex 一直绑着）
 *  判据收在这一处，别在别处写 kindOf == 6
 *  uKindOn == 0（老包没有这枚标）→ 恒 false → 荒地通道整条不生效，观感不变
 */
bool wasteIs(ivec2 q) {
  if (uKindOn == 0) return false;
  uint pid = pidAt(q);
  if (pid == 0u) return false;
  int i = int(pid);
  return u8At(uKindTex, ivec2(i % uKindW, i / uKindW)) == 6;
}

/** 手绘层上两个像素算不算不同的块。
 *
 *  一个涂了一个没涂、涂的色不同 —— 都算不同块。
 *  同色但标记不同也算 —— 这与 JS 那边切手绘色块的规则必须一致
 *  （rebuildPaintBlocks 也是"同色 + 同标记"才算一块），
 *  否则两块明明是两个标记、中间却没有线。
 */
bool paintDiffers(ivec2 a, ivec2 b) {
  vec4 pa = paintAt(a);
  vec4 pb = paintAt(b);
  bool ta = pa.a > 0.5;
  bool tb = pb.a > 0.5;
  if (ta != tb) return true;
  if (!ta) return false;
  if (any(notEqual(pa.rgb, pb.rgb))) return true;
  return paintLabelAt(a) != paintLabelAt(b);
}

/* 沿一个方向最多找多少格。
 *
 * 这个数直接决定性能：
 *   每个像素四个方向各走 R 步找边界，而 R 随缩放增大 ——
 *   缩到全图时 uMapPerPx 能有几十，R 就顶到这个上限
 *   一帧采样次数 ≈ 像素 × 4 × R；144 万像素、R = 48 时约 2.7 亿次采样，
 *   边界开销主要在这里
 *
 * 12 足够：屏幕上一条线的半宽最多就是这个数（像素）。
 *   更粗的线只出现在"缩得很小、线糊成一片"的视图里，
 *   那时多走几十步在画面上分辨不出，用这点精度换 4 倍速度。
 */
const int MAXR = 12;

/** 两点的原版色（LUT 里那个头衔的颜色） */
vec3 lutColour(ivec2 ip) {
  uint tid = titleAt(pidAt(ip), uTier);
  if (tid == NONE) return vec3(-1.0);
  return texelFetch(uColorLut, ivec2(int(tid) % uLutW, int(tid) / uLutW), 0).rgb;
}

/* ============================================================================
 * 一趟射线：所有边界通道共用一次采样
 *
 * 原先每条通道各跑一趟 —— 本层头衔、填色、链上每一级、水域、荒地，
 * 各有一套 rayDist*，各走 4 方向 × 最多 12 步：同一条缝最多被算五遍，
 * 同一个邻居格被采十几遍，通道之间还会抢同一条缝，只能靠"让开"补丁维持秩序。
 *
 * 正确结构：
 *   · 所有延伸边界都是最底层边界（例如 province）的子集
 *   · 同一个边界分成不同的段，开关只决定段的不透明度、粗细度和是否显示
 * → "这条缝归谁"是一张分类表，不是五套并列的射线
 *
 * 现在只有一趟：每步只采一次，边采边把这条缝分进它挂着的每一段，
 * 每段各自记"这个方向上最近的一条"，四方向取最小（见 main 里那段）
 *
 * 三条让开规则，一个都不能丢：
 *   ① 水 ↔ 水那条缝任何层都归「水域 · 边界」
 *      理由：不存在一个水域能被涂色成为势力
 *      → 本层线 / 填色 / 多级链在这一条上一律让开
 *   ② 荒地 ↔ 荒地同理 → 归「荒地 · 边界」
 *   ③ 只让开"两边同类"那一条 —— 海岸线（水↔陆）、荒地外缘（荒地↔陆）
 *      仍归本层线
 * "让开"是这一条缝不算、继续往外走，不是"这个方向没了"
 *   （跳过这条之后，外面可能还有一条真正归本段的缝）
 *
 * 两件故意不做的事：
 *   · 「跳一步预筛」（先只采 ip+dir*R 那一点，头衔相同就说"这一向没缝"）
 *     是近似：比 R 格还窄的地块会被整段漏掉，
 *     表现为涂色 / 还原之后边界不更新
 *     一趟射线之后每步本来就要采样，预筛省下的两三步不值这个风险
 *   · 「每段各截自己的半径」—— 现在按最粗那一段走到底，
 *     细的各自在混色那步跟自己的半宽比（超出半宽算出来本来就是 0）
 * ========================================================================== */

/** 屏幕上那一格显示的颜色 = LUT 原色（没涂时） */
vec3 shownColour(ivec2 ip) {
  return lutColour(ip);
}

/** 一格在屏幕上的样子：颜色 + 涂没涂 + 标记
 *
 *  先算一次再比的结构：
 *   射线循环里起点那一侧从头到尾都没变，不能每步重算 ——
 *   paintAt + shownColour（内含 pidAt / titleAt）+ paintLabelAt
 *   一趟下来约 10 次纹理采样，而 4 方向 × R 步都在重复同一件事；
 *   缩放时 R 增大，这笔开销是卡顿的主要来源
 *   → 起点算一次（cellViewOf(ip)），循环里每步只算对面那一格，省一半
 */
struct CellView {
  vec3 col;       // 屏幕上的颜色（x < -0.5 = 这一格没颜色）
  bool painted;   // 玩家涂过没有
  uint tid;       // 编辑层的头衔序号（本层线 / 水域 / 荒地都用它）
  uint label;     // 标记编号
  uint pid;       // 省份号（取 tid 时要用  见 cellViewOf）
};

CellView cellViewOf(ivec2 ip) {
  CellView v;
  vec4 p = paintAt(ip);
  v.painted = p.a > 0.5;
  v.col = v.painted ? p.rgb : shownColour(ip);
  v.pid = pidAt(ip);
  v.tid = titleAt(v.pid, uEditTier);
  v.label = paintLabelAt(ip);
  return v;
}

/* @@MID_CUT_PAINTRAY_BEGIN@@ */
  /** 两格在画面上算不算"两种东西"（沿用原 shownDiffers 的判断，逻辑未改） */
bool viewsDiffer(CellView A, CellView B) {
  /* 年份视图没开 → 未上色的省份之间，一律不划国家级边界
   *   （不管颜色 —— 两个都没涂就是没线）
   *   这一行必须在最前面：
   *     放到颜色比较后面的话，颜色不同的两个没涂省份照样会划一条 */
  if (uPaintOnly == 1 && !A.painted && !B.painted) return false;
  vec3 ca = A.col, cb = B.col;
  if (ca.x < -0.5 && cb.x < -0.5) return false;  // 两边都没颜色（无主地）→ 不划
  if (ca.x < -0.5 || cb.x < -0.5) return true;   // 一边有一边没有 → 划

  if (distance(ca, cb) > 0.02) return true;      // 颜色不同 → 划（国家之间）
  /* 颜色相同 → 一律比标记（三种情况都要覆盖）
   *
   * 这里只有一套编号 —— JS 那边 syncAllPaintLabels 给每一块地都写了标记：
   *     涂过的地 = 填的那个名
   *     没涂的地 = 它自己原版的国名（不是 0 —— 没涂过的地方也有标记）
   *   所以"原版那块地"和"涂出来的那块地"名字一样就是同一个编号
   *   → 用自己的色 + 自己的名涂自己那块 → 两边同号 → 不划
   */
  return A.label != B.label;
}
/* @@MID_CUT_PAINTRAY_END@@ */

/** 一条线在某一格里的距离（b 是那 4 个边标记位：1 左 · 2 右 · 4 上 · 8 下）
 *  f 是片元在格内的小数，所以 f.x 天然就是"到左边那条边的距离"
 *  → 亚格精度是天然的，不需要插值、也不需要距离场
 */
float edgeDist(uint b, vec2 f) {
  float d = 1e9;
  if ((b & 1u) != 0u) d = min(d, f.x);
  if ((b & 2u) != 0u) d = min(d, 1.0 - f.x);
  if ((b & 4u) != 0u) d = min(d, f.y);
  if ((b & 8u) != 0u) d = min(d, 1.0 - f.y);
  return d;
}


void main() {
  if (vMap.x < 0.0 || vMap.y < 0.0 ||
      vMap.x >= float(uMapSize.x) || vMap.y >= float(uMapSize.y)) {
    outColor = vec4(OUTSIDE, 1.0);
    return;
  }

  // 4 点超采样。偏移必须按屏幕算（uMapPerPx = 一个屏幕像素占多少地图像素），
  // 不能写成固定的地图像素 —— 否则放大到 18 倍时 0.25 个地图像素 = 4.5 个屏幕像素，
  // 四个点摊开跨 9 个像素，两个色块之间会被平均出一条 9 像素宽的纯色混色带。
  // 锁在一个屏幕像素以内，接缝就永远只有一格过渡。
  //
  // 位置用 4 点旋转网格（RGSS）而不是正方形四角：斜边上过渡层次更多，
  // 不会出现"要么纯色要么 50%"的硬台阶。最大偏移 0.5 个屏幕像素。
  // 导出整图时关掉抗锯齿 —— 那时一个屏幕像素正好等于一个地图像素，
  // 四点超采样会把相邻两个色块的颜色平均出一条混色带，放大看就是"糊的区域"。
  // 屏幕上不动（uNoAA=0），观感保持原样。
  /* 四个采样点落在同一个地图像素上时，只采一次
   *
   *  两种时候四个点完全重合：
   *    · uNoAA=1（pu 是 0）—— 整图 / 高清导出、降分辨率那条路
   *    · 放大编辑（地图一格 ≫ 屏幕一格）—— 平时绝大多数像素
   *  否则每种都跑四遍 colorAt（每遍十来次纹理取样），白烧三遍
   *
   *  只把同一个颜色抄给 c1..c3，下面那段合并算式不改
   *    → 结果与四遍采样逐位相同
   *    → 边界上那几圈仍走四采样，抗锯齿效果不变 */
  float pu = uNoAA == 1 ? 0.0 : uMapPerPx;
  vec2 f0 = vMap + vec2( 0.5,      0.16667) * pu;
  vec2 f1 = vMap + vec2(-0.16667,  0.5    ) * pu;
  vec2 f2 = vMap + vec2( 0.16667, -0.5    ) * pu;
  vec2 f3 = vMap + vec2(-0.5,     -0.16667) * pu;
  ivec2 q0 = ivec2(floor(f0));
  ivec2 q1 = ivec2(floor(f1));
  ivec2 q2 = ivec2(floor(f2));
  ivec2 q3 = ivec2(floor(f3));
  vec4 c0, c1, c2, c3;
  if (q0 == q1 && q1 == q2 && q2 == q3) {
    c0 = colorAt(q0, f0);
    c1 = c0;
    c2 = c0;
    c3 = c0;
  } else {
    c0 = colorAt(q0, f0);
    c1 = colorAt(q1, f1);
    c2 = colorAt(q2, f2);
    c3 = colorAt(q3, f3);
  }

  vec3  acc = c0.rgb * c0.a + c1.rgb * c1.a + c2.rgb * c2.a + c3.rgb * c3.a;
  float cov = (c0.a + c1.a + c2.a + c3.a) * 0.25;
  vec3  tc  = cov > 0.002 ? acc / max(c0.a + c1.a + c2.a + c3.a, 0.001) : vec3(0.0);

  vec3 col = mix(uBackdrop, tc, cov);

  ivec2 ip = ivec2(floor(vMap));
  vec2  f  = vMap - vec2(ip);      // 落在这一格里的哪个位置，0..1

  // 边界分两套，各自开关：
  //   头衔边界 —— 不同头衔之间画线（跟颜色开关无关，关掉头衔色时线还在）
  //   手绘边界 —— 涂了/没涂之间、或者涂的色不一样之间画线
  //
  // 不能写成"这个像素跟四邻不一样就涂黑" —— 分界线两侧的像素各自都满足条件，
  // 于是线变成两个地图像素宽、两边各占一格的一条半透明带子，放大了就是糊的。
  //
  // 改成算到分界线的距离，再套一条宽度锁在设备像素上的抗锯齿斜坡：
  // 屏幕上永远是同一条细实线，缩放多少都不变粗细。
  // 无主地块也是一块地 —— 这道闸不能写成「本格在编辑层有头衔」，
  // 而"无主地"在编辑层拿到的正是 NONE，于是它的整段边界计算全被跳过：
  //   · 国家 ↔ 无主地：只有国家那一半画得出线，另一半整段没有 →
  //     看着就是"国家跟无主地之间没画边界"
  //   · 无主地 ↔ 海、无主地 ↔ 荒地：同理只有半边
  // 该跳过的是根本没有省份的地图底（provAt = 0），无主地照样要算。
  /* 精简版从这里切（见下面 makeLiteFragment）
   *
   *  软件渲染（SwiftShader）会在这一段边界射线上链接失败 ——
   *  报告里「上传到显卡 → 失败」花了 92 秒，即 CPU 在硬啃这一坨循环
   *  这段整块拿掉之后：颜色 / 涂色 / 悬停都还在，只少了边界线
   *  → 画面能用，比"打开就是一张报错屏"好得多
   *
   *  两个标记必须各占一行、周围不能多写别的 —— 切法是
   *     「前半段 + 后半段」直接拼接，依赖这两行的位置
   *  切掉的是一个完整的 if 块（连同大括号），所以切完语法仍然完整
   *     切完会少掉 R / dTitle / ramp 这些只在块里用的变量 —— 它们本来就没出过块 */
  /* @@LITE_CUT_BEGIN@@ */
  if (pidAt(ip) != 0u) {    /* 精简版把整个 if 块切掉（从 @@LITE_CUT_BEGIN@@ 到 @@LITE_CUT_END@@）
     *  块里那几个变量（R / dTitle / dPaint / ramp）都没出过块，切完不留孤儿 */
    /* ---- 半径：按所有通道里最粗的那一条算 ----
     *  每段各算各的（R / Re / Rw / Rw2）；一趟射线之后只能有一个半径
     *  → 取最粗的那条，保证没有一条线被裁掉；细的各自在混色那步判
     *  线宽大于半径的线会被裁掉，所以必须取 max */
    float _bMax = 0.0;
    if (uBorderTitle == 1) _bMax = max(_bMax, uBorderW);
    if (uBorderPaint == 1) _bMax = max(_bMax, uPaintBorderW);
    if (uWaterBorderOn == 1 && uWaterBorderA > 0.0) _bMax = max(_bMax, uWaterBorderW);
    if (uWasteBorderOn == 1 && uWasteBorderA > 0.0) _bMax = max(_bMax, uWasteBorderW);
    for (int i = 0; i < 4; i++) {
      if (i >= uExtraCount) break;
      if (uExtraShow[i] == 0 || uExtraTier[i] < 0) continue;
      _bMax = max(_bMax, uExtraW[i]);
    }
    int R = int(clamp(ceil(0.5 * uMapPerPx * (_bMax + 1.0)),
                           1.0, float(MAXR)));

    /* 每一段各自记"这个方向上最近的一条缝"，没找到就是 1e9 */
    float dTitle = 1e9;
    float dPaint = 1e9;
    float dWater = 1e9;
    float dWaste = 1e9;
    float dEx[4];
    for (int i = 0; i < 4; i++) dEx[i] = 1e9;

    /* 粗筛：一位定生死（加载时算好的"省界 ±2 格"轮廓位图）
     *   bit 1 ⇒ 值得跑射线 · bit 0 ⇒ 不可能画到线，直接跳过
     *   与当前层 / 涂色无关，换层、涂色都不用重算这张图
     *   未接入该图时 _nearSeam 恒真 → 完全退回逐像素射线，不会画错 */
    bool _nearSeam = true;
    if (uBorderDepthOn == 1) {
      uint _cb = uint(texelFetch(uBorderDepth, ivec2(ip.x >> 3, ip.y), 0).r * 255.0 + 0.5);
      _nearSeam = ((_cb >> uint(ip.x & 7)) & 1u) != 0u;
    }

    /* 所有通道都关着时这一趟射线一次都不用跑
     *   （五条全关时 R 仍会被算成至少 1 → 每格照样 4 方向采 pid / title；
     *    旧版是每段各一个 if，全关时一段都不跑，这里补回总闸，行为与旧版一致）*/
    bool _anyBorder = uBorderTitle == 1 || uBorderPaint == 1
      || (uWaterBorderOn == 1 && uWaterBorderA > 0.0)
      || (uWasteBorderOn == 1 && uWasteBorderA > 0.0);
    if (!_anyBorder) {
      for (int i = 0; i < 4; i++) {
        if (i >= uExtraCount) break;
        if (uExtraShow[i] == 1 && uExtraTier[i] >= 0) { _anyBorder = true; break; }
      }
    }

    if (_nearSeam && _anyBorder) {
      /* 起点那一侧只算一次（否则每步重算，一趟要十几次采样）*/
      CellView _A = cellViewOf(ip);
      uint tSelf = _A.tid;          // 编辑层的头衔（本层线 / 水域 / 荒地共用）
      bool _ipW = waterIs(ip);
      bool _ipX = wasteIs(ip);
      /* 链上每一环自身一侧的头衔 —— 同样只算一次 */
      uint tEx[4];
      for (int i = 0; i < 4; i++) {
        tEx[i] = 0u;
        if (i >= uExtraCount) break;
        if (uExtraShow[i] == 0 || uExtraTier[i] < 0) continue;
        tEx[i] = titleAt(_A.pid, uExtraTier[i]);
      }
      int _st = max(1, int(uMapPerPx * 0.5));

      for (int di = 0; di < 4; di++) {
        ivec2 dir = di == 0 ? ivec2( 1, 0)
                  : di == 1 ? ivec2(-1, 0)
                  : di == 2 ? ivec2( 0, 1)
                            : ivec2( 0,-1);
        for (int k = 1; k <= MAXR; k++) {
          int _d = k * _st;                    // 这一趟实际跨了多少格
          if (_d > R) break;
          ivec2 q = ip + ivec2(dir.x * _d, dir.y * _d);
          /* 垂距：缝是横平竖直的，必定落在它那一格的跨度之内，不用开方 */
          float dl = dir.x != 0 ? (dir.x > 0 ? float(_d) - f.x : f.x + float(_d) - 1.0)
                                : (dir.y > 0 ? float(_d) - f.y : f.y + float(_d) - 1.0);
          /* ---- 这里是唯一一次采样，下面每一段都从它取信息 ---- */
          uint qpid = pidAt(q);
          uint qtid = titleAt(qpid, uEditTier);
          /* 这两个 && 是性能开关，不要为了好读改成先算后判
           *   「让开」只在自己这侧就是水/荒地时才有意义（pairW = _ipW && qW），
           *   所以陆地像素（绝大多数）这里一次采样都不做
           *   —— 一趟射线不等于"每个像素都多采四次"，见下面 ④⑤ 各自的闸 */
          bool qW = _ipW && waterIs(q);
          bool qX = _ipX && wasteIs(q);
          bool pairW = qW;     // 水 ↔ 水：归「水域 · 边界」
          bool pairX = qX;     // 荒地 ↔ 荒地：归「荒地 · 边界」

          /* ① 本层头衔线 —— 海岸线、荒地外缘、国界、无主地边界都是它
           *   这里不能加"涂过就跳过"的闸 ——
           *     地区边界不看涂色内容，加了闸会把地区边界一起吃没 */
          if (uBorderTitle == 1 && !pairW && !pairX && qtid != tSelf)
            dTitle = min(dTitle, dl);

          /* @@MID_CUT_PAINTRAY_BEGIN@@ */
          /* ② 填色边界：颜色 / 标记有一个不同就划，判据全在 viewsDiffer 里
           *   不要在这儿重复实现；填色边界关闭时这条 pass 根本不跑 */
          if (uBorderPaint == 1 && !pairW && !pairX) {
            vec4 _pp = paintAt(q);
            CellView _B;
            _B.pid = qpid;
            _B.tid = qtid;
            _B.painted = _pp.a > 0.5;
            _B.col = _B.painted ? _pp.rgb : shownColour(q);
            _B.label = paintLabelAt(q);
            if (viewsDiffer(_A, _B)) dPaint = min(dPaint, dl);
          }
          /* @@MID_CUT_PAINTRAY_END@@ */

          /* @@MID_CUT_EXTRA_BEGIN@@ */
          /* ③ 多级链：这条缝同时挂在哪几级上（不是二选一）
           *   上界必须是常量 4，用 break 收 —— 见下面混色那段的长注释 */
          for (int ex = 0; ex < 4; ex++) {
            if (ex >= uExtraCount) break;
            if (uExtraShow[ex] == 0) continue;
            if (uExtraTier[ex] < 0) continue;
            if (pairW || pairX) continue;
            int Re = int(clamp(ceil(0.5 * uMapPerPx * (uExtraW[ex] + 1.0)), 1.0, float(MAXR)));
            if (dl > float(Re)) continue;      // 超出这一环的半径就不必采了
            if (titleAt(qpid, uExtraTier[ex]) != tEx[ex]) dEx[ex] = min(dEx[ex], dl);
          }
          /* @@MID_CUT_EXTRA_END@@ */

          /* @@MID_CUT_WATER_BEGIN@@ */
          /* ④ 水域边界：两侧都得是水 且 编辑层 tid 不同
           *   以前只判对面（waterIs(q)），陆侧贴水时也会画一条 ——
           *   水域边界只负责水域之间的边界；水岸线归本层头衔线 */
          if (uWaterBorderOn == 1 && uWaterBorderA > 0.0 && pairW && qtid != tSelf)
            dWater = min(dWater, dl);
          /* @@MID_CUT_WATER_END@@ */

          /* @@MID_CUT_WASTE_BEGIN@@ */
          /* ⑤ 荒地边界（与水域那条同构，只换了身份判据；同样要求两侧都是荒地）*/
          if (uWasteBorderOn == 1 && uWasteBorderA > 0.0 && pairX && qtid != tSelf)
            dWaste = min(dWaste, dl);
          /* @@MID_CUT_WASTE_END@@ */
        }
      }
    }

    // 过渡带 ≈ 一个设备像素（要提到外面：下面多级边界那几圈也要用）
    float ramp = 0.5 * uMapPerPx;
    if (dTitle < 1e8) {
      float bw = 0.5 * uBorderW * uMapPerPx;     // 半宽
      float b  = 1.0 - smoothstep(bw - ramp, bw + ramp, dTitle);
      col = mix(col, vec3(0.035, 0.045, 0.06), b * uBorderA);
    }
    /* 多级边界：粒度那层之上，一层比一层粗（地区 → 国家）——
     * 中间那些"年份"层跳过（不然 1618 + 省份 会冒出 1789 那条）。
     *
     * 上界必须是常量 4，用 break 收 —— 不要改成 uniform
     *   规范上 GLSL ES 3.0 允许运行时上界，但手机驱动不认
     *   → 着色器编译失败 → 整屏黑
     *   取舍：兼容性 > 编译速度 */
    /* @@MID_CUT_EXTRA_BEGIN@@ */
    for (int ex = 0; ex < 4; ex++) {
      if (ex >= uExtraCount) break;
      if (uExtraShow[ex] == 0) continue;
      if (dEx[ex] >= 1e8) continue;
      float bwe = 0.5 * uExtraW[ex] * uMapPerPx;
      float be  = 1.0 - smoothstep(bwe - ramp, bwe + ramp, dEx[ex]);
      col = mix(col, vec3(0.035, 0.045, 0.06), be * uExtraA[ex]);
    }
    /* @@MID_CUT_EXTRA_END@@ */
    /* @@MID_CUT_PAINTRAY_BEGIN@@ */
    /* ============ 涂色边界（手绘色块之间）============
     *  压在所有政治边界之上，显示优先级为：
     *    涂色 + 剧本 ＞ 父级 ＞ 其他；开启父级时，所选粒度的上位边界居中。
     *  → 底 → 顶：本层头衔（所选粒度）→ 父级 → 剧本 → 涂色
     *  剧本那一圈也在 uExtra* 里（app.js 把父级排在前、剧本排在后），
     *  所以这里只要排在多级链之后，就是"涂色高过它们全部"
     *
     *  永远用自己那套浓度/粗细（uPaintBorderW / uPaintBorderA）
     *    不跟着本层那条走 —— 色块边界是画出来的线，不是行政区划 */
    if (dPaint < 1e8) {
      float bwp = 0.5 * uPaintBorderW * uMapPerPx;
      float bp  = 1.0 - smoothstep(bwp - ramp, bwp + ramp, dPaint);
      col = mix(col, vec3(0.035, 0.045, 0.06), bp * uPaintBorderA);
    }
    /* @@MID_CUT_PAINTRAY_END@@ */
    /* ============ 水域边界（水域 ↔ 水域）============
     *  水域边界开关负责且仅负责「水域之间（海洋 / 湖泊 / 河流 /
     *    不可通行海域）的边界」
     *  海岸线（水 ↔ 陆）不归它 —— 那条仍由本层头衔线画
     *
     *  三级闸，一个都不能少：
     *    ① uWaterBorderOn —— 开关（app 侧已把"勾了 + 这张图算得出水陆"AND 好）
     *       它不看 地区 / 势力 / 填色 那三个开关（要的就是独立，
     *       所以"边界全关"时水域线照样在，想关就关自己那个勾）
     *    ② uWaterBorderA > 0 —— 浓度拉到 0% 即完全不画
     *    ③ 射线要真找得到那条缝（下面 dWater < 1e8）
     *
     *  旧那两条通道在水水缝上已经让开（见上面一趟射线里 pairW）
     *    → 同一条缝只有一个出处，不会"后画的赢" */
    /* @@MID_CUT_WATER_BEGIN@@ */
    if (uWaterBorderOn == 1 && uWaterBorderA > 0.0 && dWater < 1e8) {
      float bww = 0.5 * uWaterBorderW * uMapPerPx;
      float bw2 = 1.0 - smoothstep(bww - ramp, bww + ramp, dWater);
      col = mix(col, vec3(0.035, 0.045, 0.06), bw2 * uWaterBorderA);
    }
    /* @@MID_CUT_WATER_END@@ */
    /* ============ 荒地边界（荒地 ↔ 荒地）============
     *  与水域那段同构，只有三处不同：
     *    ① uniform 名（uWasteBorder*）
     *    ② 判据（wasteIs —— 读的是 uKindTex 那张一直绑着的身份标，
     *       没有新纹理；水域要算过一遍才知道是不是水，荒地不用）
     *    ③ 让位那一句（一趟射线里 pairX）
     *  三级闸照样一个都不能少（On / A > 0 / 射线真找得到）*/
    /* @@MID_CUT_WASTE_BEGIN@@ */
    if (uWasteBorderOn == 1 && uWasteBorderA > 0.0 && dWaste < 1e8) {
      float bwq = 0.5 * uWasteBorderW * uMapPerPx;
      float bq2 = 1.0 - smoothstep(bwq - ramp, bwq + ramp, dWaste);
      col = mix(col, vec3(0.035, 0.045, 0.06), bq2 * uWasteBorderA);
    }
    /* @@MID_CUT_WASTE_END@@ */
  }
  /* @@LITE_CUT_END@@ */
  /* 这个右花括号属于上面那个 if (pidAt(ip) != 0u)。
   *   上移会提前闭合 if，使射线整段跑到块外 —— 连地图底色（provAt = 0）
   *   也会去跑边界射线，并且会迫使下面重复声明 R / dTitle 等变量。
   *   位置由缩进标明，不要再把它往上挪。
   *   注意：这段里不许出现反引号 —— 整段着色器是 JS 模板字符串，
   *     一个反引号就会截断文件。*/

  // 悬停提亮：整个头衔一起提亮（高亮 → 更高亮）
  // 亮起来的是 uEditTier 那一级
  // 提亮的那块必须正好是"点下去会涂到的那块"，否则不知道会改到谁。
  // 注意：不看 uShowTitles。关掉原版颜色之后图上是底色，
  // 但悬停仍然要提亮 —— 否则不知道会涂到哪一块。
  if (uHoverGroupId != 0u) {
    /* 同一片海（或同一片荒地）整片一起亮
     *   这一条只有老包走 —— 那批包里全世界的海共用一个 #sea
     *     （tid 相同，按 tid 亮会把全世界的海一起点亮），所以 CPU 侧
     *     按真名表编了组号（组号跟着编辑层那张水域名表走，见 rebuildHoverGroups）
     *   新包（每层一片）走下面 uHoverTid 那条：同一个 tid = 同一片
     *   排在 uHoverPid 前面：有编组就按编组亮，没编组才退回"只亮一格" */
    if (hoverGroupAt(pidAt(ip)) == uHoverGroupId) col = mix(col, vec3(1.0), 0.30);
  } else if (uHoverPid > 0) {
    // 海/湖/荒地：只提亮光标底下这一块（老包那种共享伪节点退回这一条）
    // 现在是退路 —— 有编组表 / 有每层一片的包都走上面那两条
    /* 悬停一律提亮（就是字面意思）
     *   不要自适应：按底色深浅决定压暗或提亮会让行为不稳定，统一提亮
     *   浅色地也不是问题：各省的色基本是中低亮度的饱和色，
     *     往白里混 0.30 一眼就看得出来 */
    if (int(pidAt(ip)) == uHoverPid) col = mix(col, vec3(1.0), 0.30);
  } else if (uHoverPaintOn == 1) {
    // 整族提亮：按显示色 + 标记认 —— 涂过的用手绘色，没涂的用原版色。
    // 这样"取大清的颜色涂俄罗斯"之后，大清和俄罗斯会一起提亮
    // 但同色不同标记是两块 → 标记也得对上（0 = 没涂，跟没涂的一起）
    vec4 hp = paintAt(ip);
    vec3 hc = hp.a > 0.5 ? hp.rgb : lutColour(ip);
    // 颜色对上之后：
    //   · 没涂过的同色地 → 算同一族（它的名字来自原版，比如开局那块瓦窑堡）
    //   · 涂过的 → 必须同一标记（同色不同标记是两块）
    bool sameLabel = (paintLabelAt(ip) == uHoverLabel);
    if (hc.x > -0.5 && distance(hc, uHoverPaint) < 0.01 && sameLabel) {
      col = mix(col, vec3(1.0), 0.30);              // 同样是提亮
    }
  } else if (uHoverTid != NONE) {
    uint h = pidAt(ip);
    if (h != 0u && titleAt(h, uEditTier) == uHoverTid) {
      col = mix(col, vec3(1.0), 0.32);              // 整片稍微再亮一点，好认
    }
  }

  outColor = vec4(col, 1.0);
}`;

/* ============ 精简版片元着色器（链接失败时的保底）============
 *
 *  软件渲染（SwiftShader）上这个着色器可能链接失败，光链接就烧了 92 秒；
 *  真显卡几毫秒。
 *  能画出来永远比"看得懂报错"强。
 *
 *  做法：把主着色器里唯一那个巨型段落（逐像素跑边界射线，4 方向 × MAXR 步
 *  × 最多 6 条通道）整块切掉，其余不动。
 *  切完剩下的：颜色 / 涂色 / 荒地 / 身份色 / 悬停高亮 —— 全都在
 *  少掉的就是边界线（那些线本来也要在放大时才好看）
 *
 *  切法靠两个标记行的位置（见 FRAG 里的 @@LITE_CUT_BEGIN/END@@）
 *  切完还是同一份 uniform 名单 —— 少用的那几个照样要 getUniformLocation
 *    并每个都传值：GLSL 会把没用的 uniform 优化掉，位置是 null，
 *    传 null 在 WebGL 里是静默 no-op，不会报错
 */
export function makeLiteFragment(src) {
  const a = src.indexOf('/* @@LITE_CUT_BEGIN@@ */');
  const b = src.indexOf('/* @@LITE_CUT_END@@ */');
  if (a < 0 || b < 0 || b <= a) return null;      // 标记被人动过 → 宁可不给精简版
  return src.slice(0, a) + src.slice(b);
}

/* ==========================================================================
 * 中间档着色器（Adreno 613 + vivo 浏览器）
 *
 *  诊断报告：「完整着色器链接失败，已退到精简版（少了边界线）」
 *  即不是开关 / 涂色 / 数据的问题 —— 完整着色器在这台机器上根本链接不过
 *
 *  精简版为了保命把整个边界块都切了（连本层地区线也没了）
 *  但 Adreno 613 并非一点边界都算不了：它是被完整版那一大坨
 *    「4 方向 × 12 步 × 最多 6 条通道」的射线循环拖垮的
 *  → 做两档逐步减负的中间版，按"能链上、画质尽量高"的顺序试：
 *
 *    ① mid：保留本层头衔 / 填色 / 多级链，只砍「水域」「荒地」两条独立通道
 *    ② border：再砍多级链，只留本层头衔 + 填色（地区边界就是这条）
 *    ③ lite：边界整块不要（最后保底）
 *
 *  三个版本都还是同一份 uniform 名单，少用的由 GLSL 自己优化掉
 *  切块靠 @@MID_CUT_*@@ 标记；标记被动了就返回 null，宁可不给
 * ========================================================================== */

/** 切掉 @@MID_CUT_<name>_BEGIN/END@@ 之间的整段（同名可以有好几对）
 *  一趟射线之后，一条通道的代码分成两处（循环里的判据 + 循环后的混色）
 *  → 同名标记各写一对，这里把所有出现的都切掉
 *  一对都找不到就是标记被人动过 → 返回 null，宁可不给这个变体 */
export function cutAuxBlock(src, name) {
  const bMark = '/* @@MID_CUT_' + name + '_BEGIN@@ */';
  const eMark = '/* @@MID_CUT_' + name + '_END@@ */';
  let out = src;
  let hit = false;
  for (;;) {
    const a = out.indexOf(bMark);
    if (a < 0) break;
    const b = out.indexOf(eMark, a + bMark.length);
    if (b <= a) return null;
    out = out.slice(0, a) + out.slice(b + eMark.length);
    hit = true;
  }
  return hit ? out : null;
}

/** 中等着色器：多级边界还在，只砍水域 / 荒地两条独立通道
 *  一趟射线之后，通道不再各有"射线函数"，只是同一趟循环里的几个判据块，
 *  切的就是那几个块 */
export function makeMidFragment(src) {
  let out = cutAuxBlock(src, 'WATER');
  if (out == null) return null;
  out = cutAuxBlock(out, 'WASTE');
  return out;
}

/** 边界着色器：只留本层头衔 + 填色边界（地区 / 省份线就是这条） */
export function makeBorderOnlyFragment(src) {
  let out = cutAuxBlock(src, 'EXTRA');
  if (out == null) return null;
  out = cutAuxBlock(out, 'WATER');
  if (out == null) return null;
  out = cutAuxBlock(out, 'WASTE');
  return out;
}

/** 最简边界版：只留本层头衔线，连填色那一小段判据也砍掉
 *  —— 万一 border 档还链不上，至少地区 / 省份边界要能看见 */
export function makeTitleOnlyFragment(src) {
  let out = makeBorderOnlyFragment(src);
  if (out == null) return null;
  out = cutAuxBlock(out, 'PAINTRAY');
  return out;
}

/* 每个降级档明确省掉了哪几条边界通道（诊断报告据此列出「降级省略」）
 *   通道名跟着 app 那边的显示名走：title / paint / extra / water / waste */
export const TIER_CUTS = {
  full: [],
  mid: ['water', 'waste'],
  border: ['extra', 'water', 'waste'],
  title: ['extra', 'water', 'waste', 'paint'],
  lite: ['title', 'extra', 'paint', 'water', 'waste'],
};
export function cutsForTier(tier) {
  return (TIER_CUTS[tier] || []).slice();
}
