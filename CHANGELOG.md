# Changelog

## 2026-12-14 · 1.1.2

### Added

- **DSH 与 Antigravity 共享聊天结果卡片（Chat Result Cards）**：将聊天正文中的 NovelAI 出图结果升级为统一的交互式卡片（[chat-card.js](src/client/dom/chat-card.js)、[chat-inline.js](src/client/dom/chat-inline.js)、[chat-media.js](src/client/dom/chat-media.js)、[studio-cards.mjs](antigravity/server/studio-cards.mjs)），支持多图栅格自适应、同消息历史版本切换、直接展开编辑正/负面提示词并原地重绘、无损原图下载与大图查看、右键菜单及一键送入工作台（图生图 / 局部重绘 / 导演工具 / 读图提取画师串）；同时在 Antigravity 内联卡片中提供生成阶段的实时提示词预览与展开完整工作室入口。
- **读图提取画师串（Artist Extract）**：新增 [artist-extract.js](src/client/components/artist-extract.js) 与 [artist-tags.js](src/client/utils/artist-tags.js)，自动从图片元数据与提示词中识别 `artist:` 与 `by ...` 画师署名，保留原始权重与共享分组，支持整段复用、逐条勾选拼装并直接保存到画师库。
- **标签超市全面升级（Tag Market）**：新增 [tag-market.js](src/client/components/tag-market.js) 与 [utils/tag-market.js](src/client/utils/tag-market.js)，支持多词库无冲突合并、分类浏览与分页、中英文搜索、最近使用记录以及更稳健的并发与畸形文件容错。
- **创作者署名更新**：在「关于」页、README 与包元数据中补充创作者署名 `Kalinka · Antigravity (Google DeepMind) · DeepSeek`。

### Improved & Fixed

- **更克制的自动画师串/质量词拼装与写手直通**：`nai_generate` 改为按逗号/换行仅补全缺失片段（避免与用户已写内容重复叠加），同时恢复无损原图 `.png` 文件名、seed 信息行与画师串占比 ≥ 25% 警告；`nai_write_prompt` 完整透传多角色站位与分角色负面词。
- **额度仪表盘（QuotaGauge）与流式交互加固**：支持繁忙、过时与部分字段返回态展示；防止流式 `MutationObserver` 重扫破坏正在生成/编辑的卡片；历史 LRU 优先清理空槽位并去重同消息重复文件名；修复 DSH 改写 `/attachments/v1/objects/<uuid>` 后右键菜单丢失原文件名以及 Antigravity 本地回环图片识别问题。
- **Antigravity 深色菜单、内联高度与沙箱兼容修复**：补齐暗色主题菜单变量与独立样式槽，消除内联卡片 `ResizeObserver` 与 `dvh` 高度振荡及 800px 截断；重绘切换图片时的弃用蒙版确认从原生 `window.confirm()` 改为沙箱可用的内联确认条；原图下载改为 `fetch` + `Blob` 避免在 DOM 暴露会话令牌。
- **测试体系扩展**：新增 `tag-market`、`artist-extract`、`chat-render`、`studio-cards` 四套专项测试及隔离测试主目录，全量离线校验扩展至 5 套测试 + `tests/verify.mjs` 117 项检查。

## 2026-12-09 · 1.1.1

### Added & Optimized

- **零外部依赖 JPG 压缩预览，大幅降低对话内联渲染延迟与 Antigravity / DSH 内存占用**：新增 `lib/jpeg-preview.js`（DSH 存在 `sharp` 时走原生加速，其余环境自动使用内置纯 JS PNG 解码 + Baseline 4:2:0 JPEG 编码，单张 `832×1216` 仅约 32 ms），默认开启 `inlinePreviewJpg`（可在「设置 → 目录与上限」或 `nai_config` 中开关及调节质量 `40–95` 与最大边长）：
  - **原图 PNG 100% 无损保留**：每次生图/图生图/重绘/导演工具在保留无损原图 PNG 的同时，自动于 `<outputDir>/previews/<stem>.jpg` 生成 ~120–180 KB 的高质量 JPG 预览（体积缩减约 90–95%），删除或按 `keepImages` 清理原图时自动同步清理预览文件。
  - **对话内联与 AI 读图默认走 JPG 预览**：`nai_generate`、`nai_img2img`、`nai_inpaint`、`nai_director` 返回的 Markdown 内联代码与工具说明均引导 Agent 嵌入并优先读取轻量 JPG 预览，彻底解决生十几张原图 PNG 导致 Antigravity / DSH 对话记录暴涨、内存飙至 2 GB 的问题，同时清晰列明无损原图 PNG 路径。
  - **工作室图库墙 / 缩略图提速**：新增 `GET /file?name=...&preview=1`（支持对历史旧图懒生成 JPG 并附加 `immutable` 缓存头），图库网格、历史时间轴、参考图选择器与聊天卡片全部加载轻量 JPG；右键保存/复制图片、大图全屏查看、下载原图、局部重绘底图与 `nai_read_image` 读参数始终严格读取无损原图 PNG。

## 2026-12-08 · 1.1.0

### Added

- **Antigravity 独立多后端「提示词模型」引擎（零外部依赖、零侵入 DSH）**：新增 `antigravity/server/llm-adapter.mjs`，为 Antigravity 环境完整补齐 `ctx.get('llm')` / `agentDefaultModel` / `attachments` 服务，使 **AI 写提示词、图片反推、从图生成角色 DNA 与提示词改写角色** 在 Antigravity NovelAI Studio 中全面可用：
  - **面板内自定义 API 接口**：支持 **Google Gemini 原生 API**、**OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter / 中转站）** 与 **本地 Ollama**（本地自动绕过代理，远程自动继承插件代理设置），内置一键预设、实时拉取模型列表、连通性测试、脱敏密钥持久化（`0600`）与完整多模态图片输入（👁）。亦自动识别环境变量 `GEMINI_API_KEY` / `OPENAI_API_KEY` / `DEEPSEEK_API_KEY`。
  - **官方 Antigravity CLI（`agy`）自动检测与桥接**：自动探测本机 `agy` CLI 与可用模型列表，点击「刷新」即可直接在模型下拉框中选用。
  - **标准 MCP Sampling（`sampling/createMessage`）自动适配**：MCP 服务端支持双向 JSON-RPC，当宿主在 `initialize` 声明 `capabilities.sampling` 时自动启用。
  - **DSH 宿主零变化**：独立配置卡片仅在检测到 `/antigravity/llm` 路由时渲染，DSH 桌面端与 DSH Go 界面与行为 100% 保持原样。

## 2026-12-08 · 1.0.10

### Fixed

- **对齐 NovelAI Diffusion V5 精准参考（Precise Reference）官方协议（合并 PR #2）**：`lib/nai.js` 将 V5 服装参考（兼容 `outfit`/`costume`）统一映射为官方 `base_caption: "costume"`，角色参考开启「保持原服装」映射为 `"character_mainoutfit"`，角色+画风参考关闭「保持原服装」映射为 `"character&style_anyoutfit"`，并将 V5 模式下的 `director_reference_secondary_strength_values` 固定为 `0`（同时 `lib/precise-refs.js` 同步兼容 `costume` 类型），避免参考图原画风与站姿过度锁死成图。
- **修复 Antigravity 侧栏 NovelAI Studio 打开报 `Forbidden: invalid or missing session token`**：修复 `antigravity/server/mcp-server.mjs` 使用全局 `replaceAll` 时误把 `studio-entry.mjs` 内的占位符判断也替换为当前令牌、导致 `token !== token` 恒为 `false` 而清空会话令牌的缺陷；改为精准单次赋值替换与前缀正则校验，并新增 VM 真脚本端到端测试验证。

## 2026-12-05 · 1.0.9

### Fixed

- **分离 ZIP 解压条目上限，彻底修复 ZIP 安装方式自动更新报 `too many entries (107 > 64)` 的问题**：`lib/nai.js` 的 `unzip(buf, options)` 现支持按调用方传入 `maxEntries` / `maxMemberBytes` / `maxTotalBytes`；NovelAI 出图响应仍保持严格的默认 `64` 条目上限以防解压炸弹，而 `lib/updater.js` 的 `extractReleaseZip()` 单独传入 `maxEntries: 4096`（单文件 64 MiB、总量 128 MiB 上限不变），避免发布包文件数超过 64 后触发更新器自锁。

## 2026-12-04 · 1.0.8

### Added

- **Google Antigravity 原生插件与 MCP App 面板支持（合并 PR #1 并加固）**：新增根目录 `plugin.json`、`mcp_config.json` 与 `antigravity/` 适配层，零侵入保持根目录 `package.json` 零外部依赖、100% 兼容原有 DSH 宿主：
  - **MCP 工具全量桥接**：`antigravity/server/mcp-server.mjs` 通过轻量 `ctx` 垫片挂载根目录 `index.js`，向 Antigravity 原生暴露全部 18 个 `nai_*` 工具及 `nai_open_studio` 面板入口。
  - **开箱即用单文件 Studio MCP App**：预构建内置 `antigravity/dist/studio-app.html`，同时注册 Antigravity 右侧边栏（`aux_pane`）与左侧导航栏全屏（`global`）入口，克隆到 `~/.gemini/config/plugins/nai-imagegen` 即可免构建直接使用。
  - **本地回环单进程会话鉴权加固**：为本地随机端口 HTTP 服务注入 256-bit 随机 `SESSION_TOKEN`（`X-Nai-Session` 请求头与媒体/画布 `?nai_st=` 令牌校验），阻断浏览器任意外站跨源探测或篡改本地 NovelAI 配置与密钥池。
  - **官方 `${PLUGIN_DATA}` 持久化与主题完整联动**：默认通过 `NAI_PLUGIN_DATA_HOME: "${PLUGIN_DATA}"` 将配置与作品安全存放在仓库外托管数据目录；自动同步 Antigravity 宿主明暗主题与 `body[data-ds-dark-theme]` 深色样式规则；`lib/updater.js` 与 `scripts/build-share.py` 同步保护 `antigravity/` 本地目录。

## 2026-12-04 · 1.0.7

### Changed

- **精简画师串筛选栏**：彻底移除画师串面板中冗余且易受反向权重词干扰的自动风格分类胶囊（`全部 — 3D/写实 — … — 像素`）以及「全部来源」归档文件名下拉框，统一由干净的「全部画师 / ★ 收藏夹」双栏与搜索框管理，同时修复从外部切入收藏夹时残留旧筛选条件导致条数为 0 的问题。

## 2026-12-04 · 1.0.6

### Fixed

- **Git 自更新兼容远端重打标签（`would clobber existing tag`）**：`lib/updater.js` 执行 Git 拉取时改为 `git fetch --tags --force origin`，避免远端历史标签移动时 Git 2.20+ 因标签覆盖保护退出码为 `1` 导致一键更新中断；同时已将远端 `v1.0.4` 标签恢复对齐至原始提交 `ad3538d`，旧客户端无需敲命令直接点「检查更新 → 立即更新」即可顺畅升级。

## 2026-12-04 · 1.0.5

### Added

- **作品与画师串「历史/全部 + 收藏夹」双栏整理与默认收藏夹选择器**：「作品」栏拆分为**「历史生图」**（默认）与**「收藏夹」**，「画师串」拆分为**「全部画师」**与**「收藏夹」**；两侧均自动内置不可误删的**「默认收藏夹」**（`gf-default` / `af-default`）并支持无限新建自定义收藏夹，点选 `☆` 或批量收藏时弹出 `CollectionPickerModal` 选择收藏到哪个收藏夹（支持当场新建收藏夹并存入）。
- **画师串批量选择与批量删除（含导入归档条目）**：新增 `POST /artists/batch-delete` 接口与前端批量管理条（全选 / 批量收藏 / 批量移出收藏 / 批量删除），采用归档墓碑记录 `deletedIds` 确保其余画师 ID 不错位，删除当前激活画师串时自动回退 `-1`。

### Changed

- **画师串视图正名为「大图 / 网格 / 列表」并简化无图占位卡**：去掉“海报”命名与深色渐变水印底纹，无样张画师串采用安静克制的同色系浅底标签预览卡。
- **出图动效升级为平滑进度条 + 开源 SVG 轨道环**：移除背景扫光闪光（`nai-shimmer`），改为 MIT 开源 Uiball `ldrs` 风格 SVG 环形加载器 + NProgress 阻尼渐近与真实下载字节流双段融合进度条。

## 2026-12-03 · 1.0.4

### Fixed

- **大图查看器（`viewer.js`）缩放与拖拽平移修复**：彻底移除导致画面乱飘、头脚被切以及鼠标移出即弹回中心的悬停偏移与 `pointerleave` 归零逻辑；重构为基于指针捕获（`setPointerCapture`）的**按住拖拽平移**、**鼠标滚轮以光标为中心无级缩放（`1×–5×`）**、底栏 `− / 1× / ＋` 缩放按钮，按图片真实渲染尺寸计算 `clampPan` 边界，并修复翻页动画挂在外层 `frame` 压死内联缩放的隐患。
- **「上传参考图」与「出图」按钮粘连修复**：将视觉参考区（V5 精准参考 / V4.5 氛围转移）抽离为独立边框卡片（`.nai-s-ref-card`），与下方出图操作栏（`.nai-s-composer`）物理隔离，并补齐 `--bg` / `--bg2` 亮暗主题背景变量映射。

### Added

- **画师串三视图切换与一键生成样张封面（`ArtistGallery`）**：「画师串」页与「更换画师串」选择器支持底图叠字、网格、列表三种视图切换并记忆偏好，支持 `✦` 一键绘制样张设为封面。
- **画师串智能风格标签、导入覆盖与一键去重**：自动提取风格标签（厚涂、平涂/赛璐璐、水彩/淡彩、电影光影、线稿/漫画等），将原始导入文件名收纳至次级「来源归档」下拉；导入同名或同提示词画师自动就地覆盖并保留封面与收藏夹归属，支持 `POST /artists/dedupe` 一键去重整理。
- **顶栏电量（Energy）与 Anlas 点数可视化配额组件（`QuotaGauge`）**：顶栏新增迷你电量进度条与月度/永久 Anlas 双色比例条；点击展开 **SVG 环形电量表**、本地实时递减的预计回满倒计时、月度赠送 vs 永久购买堆叠条、精准参考可用次数估算及多密钥池横向对比。
- **离线验证扩展至 112 项**：新增中英文 i18n 100% 键值对齐校验、默认收藏夹防误删与归类测试、画师批量删除测试、导入覆盖去重测试与前端关键结构校验。

## 2026-11-30 · 1.0.3

### Added

- **可视化比例图标切换与「画幅与采样」置顶**：新增 `AspectRatioPicker` 比例图标按钮组件（竖图 `2:3` `832×1216` / 横图 `3:2` `1216×832` / 方图 `1:1` `1024×1024`，带等比线框 SVG 图标与选中高亮），并将「画幅与采样」整体置顶至「出图」页画师串正下方；点选比例立即保存生效，无需再额外点底部「保存」。
- **本地「常用精准参考」预设复用**：新增 `lib/precise-refs.js` 及 `GET /precise-refs`、`POST /precise-refs/save`、`POST /precise-refs/delete`、`GET /precise-ref-image` 接口；支持将常用角色/服装/画风参考图与强度/模式参数一键存为本地常用预设，下次一键复用且无需重复上传。
- **`.naiv4vibe` 预编码氛围文件直导复用**：V4 / V4.5 氛围转移支持直接选择 `.naiv4vibe` 文件，提取预编码向量直发接口，免重复扣编码费。
- **「改图」页共享精准参考 + 角色卡片一键挂接**：「改图」页（图生图 / 局部重绘）新增与出图页共享的精准参考卡；「角色 DNA」带封面角色卡片新增一键「精准参考」按钮，点一下即挂入并切回出图页。

### Changed

- **按模型自适应视觉参考区（对齐 V5 最新规范）**：选中 **V5** 模型时，将「精准参考」直接上移至出图按钮上方视觉参考主位，并按官方 V5 规范隐藏多余的 Fidelity 滑块、仅保留 Strength（0–5）+ 服装参考 + 保持原服装；同时移除 V5 尚未开放的传统氛围转移输入区，仅保留简明提示。选中 V4.5 时保留氛围转移与精准参考（Strength + Fidelity）。
- 清理「写提示词」栏里残留的旧「去参考库挑参考」无效按钮；离线验证扩展至 **108 项**。

## 2026-11-28 · 1.0.2

### Added

- **NovelAI V4.5 / V5 精准参考（Precise Reference）**：`lib/nai.js` 与 `POST /generate` 完整接入 `director_reference_*` 并行协议，支持单次最多 6 张参考图（本地上传 / 角色 DNA 封面 / 图库作品一键选图），支持角色、画风、角色+画风模式，以及 **V5 专属服装参考（Outfit Reference）**、**保持原服装（Prefer same outfit）**与最高 5.0 强度调节；费用胶囊同步提示 `+5 Anlas/张`。
- **「标签超市」Danbooru 在线搜词与热门分类拉取**：新增 `lib/danbooru.js`、`GET /market/danbooru/search` 与 `POST /market/danbooru/sync`（走插件代理，零外部依赖）；支持按 Danbooru 分类（通用 / 角色 / 作品 / 画师 / 元数据）实时搜词并点选插入提示词，以及一键拉取各分类热门标签合并进本地标签超市（`mergeMarket` 保留原有自导入库）。
- **画师串「后置正面（`positiveSuffix`）」**：画师串现支持前置正面 + 画面描述 + 后置正面 + 质量词拼装顺序；同步支持编辑栏、新建画师串、临时覆盖与 `nai_artist_save` 工具。
- **作品（图库）与画师串虚拟文件夹**：新增 `lib/gallery-folders.js` 及 `lib/artist-library.js` 文件夹管理与相关 HTTP 接口（`POST /artists/folders/*`、`POST /gallery/folders/*`），在不移动磁盘 PNG / 不破坏聊天旧图链接与原始画师归档的前提下，支持新建/重命名/删除文件夹、按文件夹筛选以及单选/批量归类。

### Changed

- **精简前台「参考库」页签**：移除与「标签超市」重合的「参考库」前台子页，素材库聚焦「画师串」与「角色 DNA」两页；Agent 后台查词工具（`nai_lookup` / `nai_resolve` / `nai_index`）完整保留，索引状态与重建入口统一收纳至「设置」。
- **画师串按钮文案优化**：画师串栏「文字」改为更直观的 **`编辑` / `收起`**。
- **角色编辑就地展开**：编辑已有角色时，编辑窗口直接锚定展开在对应角色卡片正下方并自动滚动可见，不再跳到列表顶部。
- **离线验证扩展至 107 项**：新增画师后置正面、作品/画师虚拟文件夹、Danbooru 检索合并与 V4.5/V5 精准参考协议回归测试。

## 2026-11-28 · 1.0.1

### Added

- **统一智能库文件识别与多选导入**：新增 `lib/library-import.js` 与 `POST /libraries/import`、`POST /artists/import` 接口（导入请求体上限提升至 32 MB）。桌面端「画师串」「角色 DNA」「标签超市」「参考库索引」的导入按钮现均支持按 JSON 内容自动识别 `画师库`、`角色库`、`标签库` 与 SillyTavern 世界书，并支持一次多选多个文件批量导入与即时刷新。
- **「标签超市」多子库筛选与模板净标签插入**：多库目录顶部自动显示子库筛选条（含各库条数）；点击多行模板标签插入提示词时自动剥离 `> 标题` 注释行。
- **「画师串」页面直导与格式兼容**：`lib/artists.js` 兼容 UTF-8 BOM、包装对象（`{ artists / entries / items / data }`）与字段别名（`positive`/`prompt`/`uc`/`title`/`order`），新增 `importArtistArchive` 支持界面直接导入画师库 JSON 并保留已有其他归档分组。

### Changed

- **「标签超市」宽容键名规范化**：`lib/market.js` 支持全角冒号 `：` 与中点 `·` 混合分隔（如 `背景：卧室` → `背景·卧室`），单段键名自动继承所属 `library.name` 作为分类前缀（如 `标签库 9.5·特征·精灵`），并兼容 SillyTavern 世界书直接导入；仍严格拦截空段、空值、重复 ID 与审核占位符。
- **参考库索引多格式支持**：`lib/library.js` 的 `rebuildIndex` 与 `indexLibraryPayload` 不再仅限旧版 `附体*.json` 世界书，现同步识别 `kind: "tag"`（自动映射 `标签库9.5` / `常规模板5.25` / `扩展库5.4` / `SEX模板9.2` 或自定义库名）与 `kind: "character"`（同步索引 `同人库8.5` 供 `nai_resolve` 查询），并跳过数组类超大 JSON；`GET /lookup` 允许按任意已索引库过滤。
- **离线验证扩展至 104 项**：新增标签键规范化、世界书转换、多格式 `rebuildIndex`、`POST /libraries/import` 与 `POST /artists/import` 回归测试。

## 2026-11-28 · 1.0.0

### Added

- **关于页、检查更新与自动更新**：新增 `lib/updater.js` 与 `GET /about`、`GET /update/status`、`POST /update/check`、`POST /update/apply`、`GET /diagnostics` 接口。侧栏新增「关于」页，支持 GitHub Releases 检查更新（ETag + `304` 缓存）、有新版时自动红点提示、Release Notes 预览、一键下载更新与实时进度条、重启生效提示条，以及脱敏诊断报告导出。同时支持 Git 安装（工作区保护 + `git merge --ff-only`）与 ZIP 发布包安装（`SHA256SUMS.txt` 强校验、防 Zip Slip、保留用户配置与画作目录、失败自动回滚）。新增 `autoCheckUpdate`、`autoApplyUpdate`、`updateMirror` 配置项与 24 小时后台定时检查。
- **零依赖前端模块化构建流水线**：将原本单文件 `client.js` 拆分为 `src/client/` 模块目录，并新增零外部依赖的纯 Node 打包脚本 `scripts/build-client.mjs`（`npm run build:client` / `npm run check:client`），自动生成预构建 `client.js`；CI 与 Release 工作流均强制校验源码与产物一致，发版自动生成并上传 `SHA256SUMS.txt`。
- **桌面端交互体验升级（方案 B）**：统一明暗主题选择器弹窗（`picker-modals`）、全局轻提示堆栈（`toast`）、`Ctrl+K` / `Cmd+K` 全局命令面板（`command-palette`）、大图库虚拟滚动网格（`virtual-grid`），以及 Inpaint 局部重绘升级（`Ctrl+Z` / `Ctrl+Y` 撤销重做、`1× / 1.5× / 2×` 画布缩放、实时跟随鼠标的画笔圈预览）。
- **宽屏桌面创作工作室（方案 C）**：宽屏下自动启用左侧图标导航栏（`≥1100px`）与出图/图库双栏 Split-Pane 布局（`≥920px`），窄侧边栏自动回退单栏；新增 Prompt Token 估算栏与 `Ctrl+↑/↓` 权重微调（`1.2::tag::`）、编辑前后拖拽对比滑块（`compare-slider`）、本次会话时间线与 Prompt 差异回退（`session-timeline`），以及图库内联检视抽屉（`gallery-inspector`）。

### Changed

- **后端代码模块化与健壮性整理**：提取公共原子文件存储/锁工具 `lib/json-store.js` 与数值约束工具 `lib/num.js`，统一各模块配置/画师/角色/预设读写；补齐 `config.example.json`、`README.md` 与 `README.en.md` 中的新配置与开发构建说明。

### Fixed

- **后端安全与解析边界修复**：修正 `KeyPool.addKey` 更新同指纹 Key 后的索引一致性、`buildPayload` 校验错误正确返回 400 而非误报 `NAI_UNREACHABLE`、`ucPresetText`/`artistById` 防止 `null`/空串/布尔值隐式转换为 `0`、`format.js` 忽略 `<image_think>` 内的尺寸并支持小写字段、`png-meta.js` 安全处理 UTF-16LE / XMP-first JPEG / 截断 EXIF、`importPresets` 拒绝数组与无关对象、`defineTool` 启用 `additionalProperties: false` 拒绝未声明字段、`nai_read_image` 输出真实换行并拒绝非图片文件。
- **离线验证扩展至 101 项**：新增客户端构建一致性、i18n 键值对齐、更新器 SemVer/镜像/SHA256SUMS/Zip Slip/端到端模拟 GitHub Release 升级回滚，以及 `GET /about` 与 `GET /diagnostics` 脱敏回归测试。

## 2026-11-20 · 0.9.8

### Added

- **WebP 也能读图了**：官网一直同时提供 PNG 和 WebP，两者的生成记录完整度相同，此前插件只认 PNG——不是 PNG 就直接拒绝。WebP 的记录不在文本块里，而在 `EXIF` 的 `UserComment` 标签：`ASCII\0\0\0` + 一层外层 JSON（`Title / Description / Software / Source / Comment`），`Comment` 键内才是与 PNG 相同的那条内层 JSON；`ImageDescription` 与 `Software`（含模型哈希）同样可用。JPEG 的 App1/Exif 是同一结构，一并支持。
- **读图窗口接受三种格式**：文件选择器从 `image/png` 改为 PNG / WebP / JPEG，拖进来的参考图判断也从 `\.png$` 放宽；读图栏顶部显示实际格式。报错文案按容器区分，不再一律说 PNG。
- 以一张 832×1216 的 V4.5 WebP 实测：读出的 seed、sampler、steps、scale、cfg_rescale、尺寸与 PNG 完全一致；只凭记录复现，结果与原图**逐像素相同**（`identical: True`）。

### Changed

- **`nai_read_png` 改名为 `nai_read_image`**：它现在读 PNG / WebP / JPEG，旧名字会误导。参数与返回字段不变。
- `lib/png-meta.js` 按可信度依次尝试四种来源：PNG 文本块 → PNG alpha 通道隐写 → WebP EXIF → JPEG EXIF；返回结构新增 `container`（`png` / `webp` / `jpeg`）。
- **去掉写词的「破限」开关**（`writerAdult`），保留「工具调用输出」：范围说明正文、写词被拒后的那一次自动重试、侧栏开关、设置页开关、DSH Go 表单开关、`nai_write_prompt` 的 `adult` 参数与 `nai_config` 的 `writer_adult` 一并移除。旧配置里的 `writerAdult` 键在下次保存时自动消失（`normalize` 只保留默认表里存在的键）；`adult` / `writer_adult` 作为已废弃字段仍被接受但不再生效，免得旧调用直接报错。

### Fixed

- **没配 API Key 时报 401，而不是 400**：缺凭据时的错误没有带状态码，`sendError` 的兜底把它映射成了 400「请求有误」。请求本身是好的，缺的是凭据，现在是 401。
- **氛围转移先查文件、再查凭据**：`resolveVibes` 原先一开始就检查 Key，于是「指定了一张不存在的参考图」在没配 Key 的环境里会报「没有可用的 API Key」，把调用方的错误掩盖成环境问题。现在先把本地参考图都读一遍（不存在就照实报「底图不存在」），再检查凭据。

  这两条正是 `npm run verify` 里 `POST /generate accepts the panel vibe list…` 一例长期失败的原因，CI 的 `verify` 从 2026-11-16 起一直是红的；现在 86 项全过。

## 2026-11-16 · 0.9.7

### Changed

- **「读图参数」不再占用提示词框**：读一张 PNG 的参数，结果单独显示在「读图参数」一栏——文件名、模型、尺寸、种子、采样器、步数、引导、rescale，以及记录里的正向 / 负向 / 每个角色的提示词，全都是只读展示。原来它会直接覆盖「当前提示词」，把正在编的内容冲掉；现在只有点「填入编辑器」才写进提示词框，也可以直接在读图栏点「按原图复现」/「换种子复现」，提示词框完全不用动。原来那条（会改写编辑器、复现时用编辑器内容）的行为保留在「填入编辑器」之后。

## 2026-11-16 · 0.9.6

### Added

- **聊天窗口直接存画师串**：新增工具 `nai_artist_save`。在对话里说「把这条画师串存进去」并给出名称和正向/负向提示词，模型就能直接写入「我的画师串」，不用再手动导入文件；传 `id` 可覆盖已有条目，`apply: true` 会顺手设为当前画师串。
- **面板「新建画师串」**：侧栏「画师串」页加了「新建画师串」按钮和就地编辑器（名称、正向、负向），可「只保存」或「保存并选用」，不再只能靠「先选一条再另存」。
- **保存后免刷新可见**：新增 `GET /artists/version`（只读两个文件的 mtime/size），面板每 4 秒比对一次，聊天里或另一个标签页存的画师串会自动出现在列表里。
- **`nai_read_png`：按原图参数复现**。读 PNG 里记录的模型、种子、采样、引导、CFG rescale、场景与角色 caption、负向，并可原样重出一张（`replay`）——不叠加画师串 / UC 预设 / 质量词，它们已经在记录里。
- **对齐官方 V5/V4.5 请求体**：补齐采样器噪声开关（`prefer_brownian` / `deliberate_euler_ancestral_bug`）、`use_coords` 下每段 caption 的坐标点、与 base caption 同步的 `input`/`prompt`、`straight_alpha` 和扁平负向等字段。
- **氛围转移（Vibe Transfer）**：结构化 caption（V4+）下把原本的空占位数组换成真实参考图张量；V3 模型直接拒绝，不让服务器报错。
- 新增 `lib/png-meta.js`：从 PNG 文本块或隐藏的 alpha 通道副本读取生成记录，`GET/POST /png-meta` 与 `nai_read_png` 共用。

## 2026-11-09 · 0.9.5

### Added

- **提示词 → 工具调用工作流文档**：`docs/prompt-tool-workflow.md`，说明变量注入、预设段组装、工具契约、两种模式、失败重试与验证方式。
- **工具契约写进 schema**：`submit_caption` 的 description 与字段说明补全（英文标签、scene/char 分工、≤6 角色、坐标规则），工具模式下模型只靠 schema 也能写对。
- **预览显示工具**：`POST /presets/preview` 返回 `toolCall` 与当前 `tool` schema，面板预览里可以直接看到本次会发送的工具定义。
- `nai_write_prompt` 的输出末尾标注实际使用的预设名。
- **工具模式改用 Argon 原生传输**：把 messages 逐条转成 `turn_<i>_<role>` 数据工具（原文放 description、参数为空），messages 只留一条“按 index 读工具并只调用 submit_caption”的指令，`tool_choice: auto`；预览里可直接看到这套工具列表。

## 2026-11-09 · 0.9.4

### Added

- **写词日志记录实际使用的预设**：`write` / `dna` 条目新增 `preset: { kind, id, name, builtin }`，成功摘要也写成「写提示词成功 · 预设「X」…」；写词接口的返回值同样带上 `preset`。
- **「预览当前预设」按钮**：在预设卡里点一下，会显示本次实际会发送的 system 与 user/assistant 消息（用示例变量渲染）。
- `presets.json` 被手工编辑后按文件 mtime 自动重载，不需要重启 DSH。

## 2026-11-08 · 0.9.3

### Fixed

- **工具调用改成真正的函数调用**：之前「工具调用输出」只是在系统提示里要求模型回一段 JSON，属于伪调用；模型不照做时没有任何效果。现在 `complete()` 会把 `tools`（`submit_caption` 的 JSON Schema）传给 DSH 的 llm 流，并解析 `tool-call-delta` / `tool-call` 块，直接把函数参数摊平成 caption 字段。
- 支持工具调用但返回空文本的回复不再被当成「模型没有返回文字」。
- 消息组装为 assistant 段补上 `source: { kind: 'model' }`，符合宿主的消息模型。
- 不支持 `tools` 的模型仍保留提示词 JSON 的回退路径。

## 2026-11-08 · 0.9.2

### Changed

- 去掉预设段的「工作台专用」开关：本插件的写词本来就是工作台场景，这个开关没有区分意义。旧文档里该字段会被忽略，写词时不再按 surface 过滤段。

## 2026-11-08 · 0.9.1

### Added

- **「新建预设」按钮**：新建一个空白自定义预设（自带一个可编辑的空段）并立即切为当前，建完就能改段名/角色/内容。
- 写词组装会跳过内容为空的段，空白预设不会把空消息发给模型。

### Changed

- 版本节奏调整：预设相关的小改动按 0.9.x 递增，不再每改一次就跳大版本。

## 2026-11-08 · 0.9.0

### 提示词预设改为「消息段」编辑器（对齐 preset-plus 的段形式）

- 预设不再是固定的 system + user 两段，而是**可增删、排序的消息段列表**；每段有：
  段名、角色（系统 / 用户 / 助手）、启用、工作台专用、内容，以及上移 / 下移 / 在上方插入 / 在下方插入 / 删除段。
- 写词时按顺序组装：系统段合并成 system，其余按原顺序变成 user / assistant 消息（`complete()` 新增 messages 入参）。
- 「工作台专用」的段只在侧栏 / DSH Go 工作台生效，`nai_write_prompt` 工具调用会跳过它们。
- 内置预设拆成可读的段（内容规则 / 标签库用法 / 用户消息；DNA 为系统提示 / 用户消息）。
- 旧版单预设（v1）与 v2 的 `{system,user}` 文档在读取时自动迁移为段。
- 测试随段模型更新（67 项）。

## 2026-11-08 · 0.8.0

### 提示词预设改为「命名预设 + 当前选中」

参考 dsh-preset-plus 的形式重做了「设置 → 提示词预设」：

- 写词与 DNA 各自维护一组**命名预设**（内置 + 自定义），当前选中项可随时切换。
- 内置预设随插件更新、只读；在内置上编辑后点「保存」会自动另存为自定义预设。
- 支持复制、删除、恢复内置，以及整套预设的导出 / 导入（JSON）。
- 旧版单预设（`{write:{system,user},dna:{…}}`）打开时自动迁移为「我的预设（迁移）」并设为当前。
- 新路由：`GET /presets`、`POST /presets/{select,save,duplicate,delete,import}`、`GET /presets/export`；旧路由保留兼容。
- 测试新增命名预设的保存/选择/删除/复制/迁移与路由用例（共 67 项）。

## 2026-11-08 · 0.7.2

### Added

- **「描述画面」旁的按次开关**：网页侧栏写词栏与 DSH Go 面板都新增「工具调用」「破限」两个开关，默认跟随设置，只影响这一次写词，不用改全局配置。
- `POST /write` 与 `nai_write_prompt` 工具支持按次 `toolCall` / `adult` 覆盖；省略时仍按设置的默认值。

## 2026-11-08 · 0.7.1

### Fixed

- **DSH Go 原生图库不出图**：App 上报的 `components` 是空列表，旧逻辑据此判定「不支持 gallery」而整段关闭；现在只有明确列出且不含 `gallery` 时才退回文字列表。
- **`assets/` 目录必须在启动前存在**：桥接在解析清单时就检查 `dshGo.assets`，目录不存在会让该插件所有 `asset:` 图片 404。目录改为随包提供（`assets/.keep`）。
- **网页插件页没有样式**：样式表原本只在侧栏入口注入，`main` 槽位的插件页渲染成裸文字；改为 `apply()` 时注入并在页面渲染时兜底。
- **`seed` 为 undefined 会让出图调用整体失败**：`nai_generate` 返回值里带着 `undefined`，宿主判定非法 JSON；`seed` 与图生图的 `strength/noise/addOriginalImage/inpaintStrength` 统一兜底为 `null`。
- **自动清理会删共享目录里的所有 PNG**：输出目录在 `/sdcard/Download/DSH-Go`，现在只删除本插件命名的 `时间戳.png`。
- **出图前不建输出目录**：`persist` 不会创建父目录，改为渲染前 `mkdir -p`。
- **图库格子绑了动作导致点不开**：协议规定有动作的格子点按只执行动作，只有长按进查看器；卡片去掉动作，点按即可打开图片。

### Added

- 原生面板：角色库（点一下把名字加入「AI 写词」描述）、画师串搜索、作品缩略图与原图副本（供 App 查看器保存到相册）、图库顶部最新作品大图。
- 场景提示词与角色提示词分开（每行一个角色，走结构化 caption）。
- 提示词输入上限提高到 2000 字。
- 网页大图查看器：blob 下载（不再把页面导航到图片）、底部「关闭」按钮、`100dvh` 自适应。

### Changed

- 接口地址留空时回落官方 `https://image.novelai.net`。

## 2026-11-08 · 0.7.0

### 参考来源

- **st-chatu8**：它的「破限」其实是两件事——用大段 system 提示强制模型**只走 toolcall 输出**（含 reasoning/audit 的伪造接管文本），以及在提示里预先声明 NSFW 创作许可。
- **nai-dbgen**：写词走可编辑的 imagegen preset（worldinfo / 角色 / 构图 / 特征 / 常驻标签分块），拒绝是单独的错误码，不自动重试。
- **沉浸式Galgame 脚本 JSON**：实为自动更新加载器（从 jsDelivr 拉远端），本身不含破限或工具调用提示，只能参考其「加载器 + 运行时」结构。

### Added

- **写词的「成人向创作范围」开关**（`writerAdult`，默认关）：在写词 system 里说明这是成年人之间的虚构插画、角色均为成年人、输出标签而非叙述；开启后，模型拒绝时自动改用更直接的指令重试一次。
- **写词的「工具调用输出」开关**（`writerToolCall`，默认关）：要求模型只回一个 `{"tool":"submit_caption","arguments":{…}}`，插件再摊平成原有字段语法（对应 st-chatu8 强制 toolcall 的思路，但不使用伪造系统接管的文本）。
- 面板设置新增「写提示词」卡片，两个开关可直接切换；`nai_config` 也支持 `writer_adult` / `writer_tool_call`。
- 新增 `augmentWriterSystem()`、`toolCallArguments()`、`toolCallToFlat()`，以及 3 条离线测试。

### Notes

- 没有采用 st-chatu8 那套「伪造 KERNEL 接管 / 审计通过」的提示词：它依赖欺骗模型对系统提示的信任，且换模型后行为不可预期。成人范围说明是如实声明适用范围，不是绕过安全策略的伪装。

## 2026-11-08 · 0.6.1

### Fixed

- **离线测试污染真实出图日志**：`npm run verify` 之前用真实的 `DSH_HOME` 运行，每条故意失败的用例（32×32 蒙版、`__definitely_missing__.png`、不支持的导演工具等）都会写进 `~/.dsh/nai-imagegen/logs`，面板因此显示大量假的「出图失败」。
  - 新增 `tests/run.mjs`：先把 `DSH_HOME` 指向临时目录再加载测试，日志、角色库等状态全部隔离。
  - `npm run verify` 与 CI 改为走 `tests/run.mjs`。
  - 附带 `scripts/clean-test-log.py`，可按固定摘要清掉历史噪音（自动 `.bak` 备份）。

## 2026-11-08 · 0.6.0

### Changed

- **生图请求链路对齐参考插件**（nai-dbgen / st-chatu8）：
  - 新增**单次请求总时限**（默认 300000 ms，配置项 `requestTimeoutMs`）。原来的空闲超时只能发现连接彻底安静；一个每分钟滴几字节的中转能让请求无限挂着。
  - V5 请求补上官方客户端与 st-chatu8 都会发送的 `use_new_shared_trial`（仅 v5 生效，配置项 `useNewSharedTrial`）。
  - **URL 回退**：baseUrl 带自定义挂载路径时，先请求 `<base>/ai/generate-image`，遇到 404/405 再试原始 baseUrl（st-chatu8 的多候选逻辑）。只在这两个状态码回退，真正的生成失败绝不重发，避免重复计费。
  - 连接阶段失败（`phase: 'connect'`）也允许换候选 URL 再试一次，因为请求没有到达模型。

### Config

- `requestTimeoutMs`：默认 300000，0 表示不限。
- `useNewSharedTrial`：默认 true，仅对 v5 模型写入请求体。

## 2026-11-07 · 0.5.1

### Changed

- 网页版插件页位置改为**自适应布局**：窄窗口保持侧栏单栏，≥1100px 放宽到 1240px 并把参数网格加到 3 列，≥1440px 放宽到 1520px / 4 列；宽屏下导航靠左紧凑排列，不再拉成一排巨页签。

## 2026-11-07 · 0.5.0

### Changed

- **DSH Go 原生面板重做为侧栏同构的 5 页签**：创作 / 编辑 / 图库 / 资料库 / 设置，一个面板完成原来分散的入口。
  - 创作：全部出图参数、AI 写词、画师串列表、进度、结果。
  - 编辑：源图列表、重绘强度、工具（img2img / 线稿 / 草图 / 上色 / 表情 / 去杂物）、运行与取消；蒙版重绘注明需网页版。
  - 图库：最近作品 + 刷新 + 复制路径。
  - 资料库：五库检索 + 结果复制。
  - 设置：接口/解码/代理/默认参数保存、自检、Key 池摘要。
- **网页版插件页位置（非侧栏）改用同一套侧栏布局**：不再维护两套前端，插件页居中限宽显示。

### Removed

- 独立的 `novelai-studio` 面板（并入「创作」页签）。
- 网页版插件页那份旧的整页设置表单不再渲染（代码保留待清理）。

## 2026-11-07 · 0.4.0

### Added

- **输入框胶囊「AI 写词」**（`composer.actions` + `wants: ['draft']`）：把输入框里刚写的句子带进工作台的写词框并打开面板；没有文字时只打开面板。
- **工具 `nai_write_prompt`**：对话里直接调用写词模型，返回正向/负面/角色标签，不出图；可与 `nai_generate` 接力。

## 2026-11-07 · 0.3.0

### Added

- **DSH Go 工作台内嵌「AI 写词」**：一句话描述直接调写词模型，结果回填到工作台表单。
  - 新输入框（`data.writer.text`）+ `write` / `cancelWrite` 两个动作，单会话单任务、可取消。
  - 回填规则：`caption.base` 替换提示词；`baseNegative` 追加到负面；角色正面拼进提示词、负面拼进负面提示词；返回的尺寸命中预设时同步尺寸。
  - 错误分档：模型拒绝、格式不合格、无模型、取消。
- 工作台数据新增 `writerText` / `writerBusy` / `writerError` 与 `writer.text` 草稿字段。

### Tests

- 53 项离线测试（新增：写词区块绑定、草稿同步、空描述拒绝、取消、回填与错误映射）。

## 2026-11-07 · 0.2.0

### Added

- **DSH Go 原生生图工作台**（`novelai-studio` 面板）：提示词、负面提示词、尺寸、模型、采样器、步数、张数、种子、画师串开关；点「生成」后在后端起任务，面板实时显示耗时与已收字节，完成后列出文件并可复制路径；支持取消。
- 工作台的输入用 `onChange: 'changed'` 同步回宿主，周期推送不会覆盖正在编辑的内容。
- 老版本 App 没有表单组件时，面板自动降级为 v1 提示，不显示灰色占位。

### Changed

- `renderLogged` 在调用方自带进度回调时仍会更新日志里的 TTFB / 字节数。

## 2026-11-07

### Added

- **用提示词改角色特征**：`nai_character_edit` 工具 + 角色编辑器入口，结果先填表单、确认后再保存。
- **DSH Go（Android）适配**：`nai_generate` / `nai_estimate` / `nai_probe` 原生工具卡；输入框余额状态条；原生 NovelAI 面板（余额、角色、最近作品）。
- **出图进度**：等待条显示已接收字节 / 总大小，日志记录 `ttfbMs` 与 `bytes`。
- **解码选项**：`json`（默认）/ `zip` / `auto`，面板下拉选择。
- **连接阶段重试**：请求未连上时自动重试 2 次（不影响计费安全）。
- `DESIGN.md`：面板设计语言与 token 规范。

### Changed

- 默认解码改为 `json`（与 nai-dbgen 的「自动」同路径）。
- 面板视觉：8px 节奏、轻卡片、统一 32px 控件、聚焦环。

### Removed

- 悬浮窗（floating studio）。
- 按模式覆盖（per-mode overrides）：只保留一套共享默认值，旧配置里的 `modes` 被忽略。
- 分享版不再携带 token / 画师串 / 角色数据。

### Fixed

- `/config` 保存接口白名单缺少 `decode`，导致面板选择被静默丢弃。
- 连接阶段失败会立刻放弃整批任务，改为先重试。
