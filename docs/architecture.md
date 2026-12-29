# 代码结构与维护说明

这份文档只回答三件事：模块怎么分、状态怎么流、改动时该看哪里。构建和打包命令见 `构建与开发说明.md`。

## 运行形态

- 网页端是纯静态应用：没有运行时后端。开发时由 `server.py` 提供静态文件；发布时是 `pdx-map-editor.html` 单文件 + 浏览器 IndexedDB + 可选的 `.pdxmap` 地图包。
- `web/index.html` 在开发模式下加载 `js/log.js`（普通脚本）、`js/tutorial.js`（普通脚本）和 `js/app.js`（ES module）。`app.js` 用到的模块在文件顶部显式 import。
- 单文件版由 `build_standalone.py` 按 `MODULES` 的顺序拍平：去掉 import/export 行后拼成一个普通脚本。`MODULES` 是模块顺序的唯一事实源；`tools/lib/browser_stub.js` 直接读它，测试和基准也走同一份顺序。
- 手机版不是第二套源码。`mobile/build.py` 把 `mobile/*.txt` 补丁打进 `web/` 三个源文件，构建后按字节还原；补丁只依赖 `app.js` 里的锚点 `function bindEvents() {`、`    bindEvents();` 和 `index.html` 的 `<footer class="statusbar">`。

## 模块分工

| 模块 | 职责 | 是否依赖应用状态 |
|---|---|---|
| `web/js/config.js` | 游戏术语、地图清单、工具表、设置出厂值、名称策略、类别色表 | 否，纯常量 |
| `web/js/update.js` | 版本检查、release 资源定位、地图包下载与显示名 | 否，只读 DOM |
| `web/js/log.js` | 诊断报告：启动轨迹、环境信息、事件记录、日志下载 | 独立普通脚本，挂在 `window.PDXLOG` |
| `web/js/tutorial.js` | 首次使用的引导卡片 | 独立普通脚本 |
| `web/js/data.js` | 数据源抽象：服务器目录 / 单文件内嵌 / 导入地图包；读取并解压 `.bin` | 否 |
| `web/js/pack.js` | 地图包校验器（manifest、结构、长度公式、哈希） | 否 |
| `web/js/zip.js` | zip 读取与写入（store / deflate-raw） | 否 |
| `web/js/packstore.js` | IndexedDB：地图包文件与命名存档（`packs` / `files` / `saved_maps`） | 否 |
| `web/js/tilemap.js` | 分块省份图按需取块与 LRU 缓存 | 否 |
| `web/js/render-scale.js` | 画布像素预算与统一的有效 DPR 计算 | 否 |
| `web/js/shader.js` | GLSL 顶点/片元着色器源码与降级变体切块 | 否，纯文本与纯函数 |
| `web/js/gl.js` | WebGL2 渲染器：纹理、uniform 缓存、渲染、降级档位、上下文恢复 | 只通过构造参数拿数据 |
| `web/js/maplabels.js` | 贴合版图的名字排版算法 | 否 |
| `web/js/labels.js` | Canvas2D 标注层：贴图缓存、字号分桶、排版缓存、绘制 | 只通过方法与参数拿数据 |
| `web/js/fonts.js` / `bitmapfont.js` | 导入字体与位图字体的存取和解码 | 否 |
| `web/js/bmp.js` | BMP 读写 | 否 |
| `web/js/brewer.js` | ColorBrewer 色标 | 否 |
| `web/js/app.js` | 应用状态、相机、涂色账本、工具、界面事件、搜索、导出、启动流程 | 是，状态的唯一所有者 |

依赖方向是单向的：`config.js` / `shader.js` / `render-scale.js` / `brewer.js` 不依赖任何应用代码；渲染和标注模块只接收数据与参数；`app.js` 负责把它们接起来。新增模块时保持这个方向，不要把 `state` 或 DOM 查询塞进纯模块。

## 状态与渲染调度

`app.js` 顶部的 `state` 是唯一状态对象。几个高频路径各自只改自己那一份：

- `renderer` 脏标记：`setView` / 涂色 / 开关变化 / 悬停高亮等设置 `renderer.dirty = true`，下一帧 `renderer.render()` 重绘 WebGL 画面。
- `labelDirty`：只表示标注层需要重画。触发条件严格限定为视口变化（`invalidate()`）、层级/粒度、名称开关、字体/字号、涂色块分组、数据加载和尺寸变化。悬停只改 WebGL 高亮，不碰 `labelDirty`；`frameBody` 里 `drawLabels()` 只看 `labelDirty`，不看 `renderer.render()` 是否画了。
- `blocksDirty`：涂色变化后重算连通色块，拖动涂色期间按节流策略延后，松手时强制补算。
- `wasteWatch()`：用签名字符串比较影响荒地自动色的输入，只在变化时调用 `refreshWasteAuto()`。

截图或排查卡顿时，地址后加 `#perf` 打开 HUD，看 `帧耗时 / WebGL 渲染 / 画名字 / 凑名单` 四段；`#diag` 打开启动里程标记。

## 启动顺序与延后任务

`boot()` 的骨架：

1. 读取可用地图清单 → 等玩家选图 → 读取 `meta.json` / `titles.json` / 省份数据。
2. 建索引与掩码：`buildWaterKindMask()`、`buildWastePidIndex()`、`buildCrossSeamTids()` 等只做线性扫且结果小的工作。
3. 创建渲染器并上传纹理（`uploadMapToGpu()`）。
4. `applyGameText()` / `bindEvents()` / `setTier()` / `fitView()` 进入可交互状态。
5. 首帧之后 `scheduleBorderField()` 在空闲时间生成边界粗筛位图。没有它着色器仍能正确画边界，只是射线路径慢一点；建好后 `setBorderDepth()` 自动标脏重绘。
6. `wasteAuto` 默认关闭时只建荒地索引，不扫整张省图。用户打开自动上色或调用 `refreshWasteAuto()` 时才通过 `ensureWastePerimeter()` 按需生成周长表；分块图会先给邻接近似表，再后台补精确值。
7. `prewarmMapNameLayouts()` 按 12ms 时间片在后台预热当前层的名字排版缓存。

地图切换是整页重新加载，因此 `state` 不需要做跨图清理；上下文丢失恢复走 `restoreGpuAfterContextLoss()`，按同一套上传路径重喂数据并重传缓存瓦片。

## 数据与持久化

- 地图包（`.pdxmap`）是 zip：`manifest.json` + `meta.json` + `titles.json` + 二进制文件；`.bin` 内层已经是 zlib 压缩，zip 层用 store。导入时 `pack.js` 校验结构、长度与 sha256，`packstore.js` 原样存入 IndexedDB。
- 单文件版内嵌地图放在 `window.__CK3_EMBEDDED__`；走服务时 `DATA` 目录从 `meta.json` 读取。三个来源由 `data.js` 的 `setDataDir` / `setEmbeddedMap` / `setPackMap` 互斥切换。
- 涂色与设置：设置和最近颜色按游戏（`prefsKeyOf`）存 localStorage；涂色工程按地图存 localStorage 暂存或 IndexedDB 的 `saved_maps`。切换地图前只保留当前图的暂存。

## 构建、测试与新增模块

```bash
python build_standalone.py     # 桌面版单文件
python mobile/build.py         # 手机版单文件（自动还原源码）
node tools/check_modules.js    # 模块清单 + 拍平自检
node tools/check_performance.js
node tools/check_standalone.js
node tools/check_mobile.js
node tools/test_modes.js EU4
for f in tools/check_*.js; do node "$f" || exit 1; done
```

新增 `web/js/*.js` 时：

1. 在 `build_standalone.py` 的 `MODULES` 里按依赖顺序登记（测试桩会自动同步）。
2. 在 `app.js`（或消费方）用行首单行静态 `import`；不要写动态 import，也不要写跨行 import（拍平只剥行首 import 行）。
3. 模块内部 export 只导出真正对外的符号；纯模块不要引用 `state`、`document`、`window`。
4. 提 PR 前跑一遍 `tools/check_*.js`、`test_modes.js`、`check_standalone.js`、`check_mobile.js`。

`tools/check_performance.js` 守住四条性能不变量：悬停不置 `labelDirty`、荒地周长按需建、边界粗筛不在 boot 同步扫、标签画布与地图画布共用像素预算。
