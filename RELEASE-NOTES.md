## dsh-nai-imagegen v1.1.1

性能优化与内存减负版：**新增零外部依赖的 JPG 压缩预览机制**，在不损失任何无损原图 PNG 的前提下，将对话内联渲染、AI 读图上下文与工作室图库墙的图片体积和内存占用直降约 **90–95%**，彻底解决连续生图十几张导致 Antigravity / DSH 内存飙涨与内联加载卡顿的问题。

### 核心改进

- **原图 PNG 无损保留 + 自动生成轻量 JPG 预览（零外部依赖）**：
  - 新增 `lib/jpeg-preview.js`（有宿主 `sharp` 走原生，无 `sharp` 走内置纯 JS PNG→Baseline 4:2:0 JPEG 编码，`832×1216` 约 32 ms，单张 PNG 2–4 MB 压缩至 ~120–180 KB）。
  - 每次生图自动在 `<outputDir>/previews/<stem>.jpg` 生成预览图，删除作品或触发 `keepImages` 自动清理时一并清理；可在「设置 → 目录与上限」或 `nai_config` 中随时开关 `inlinePreviewJpg` 并调整质量（默认 `82`）与最大边长（默认 `1280`）。
- **对话内联 & AI 视觉读图减负**：
  - `nai_generate`、`nai_img2img`、`nai_inpaint`、`nai_director` 输出中同时提供无损原图路径与压缩 JPG 预览路径，内联 Markdown 与工具说明默认引导内联与读图使用 JPG 预览，避免多轮生图把原图 PNG 塞进消息记录导致内存暴涨。
- **工作室图库墙全面加速**：
  - `GET /file?name=...&preview=1` 支持按需返回 JPG 预览并开启长效缓存；图库墙、时间轴、弹窗选择器与侧栏预览统一走 JPG，而**下载原图、右键复制/另存为 PNG、大图查看、局部重绘与 `nai_read_image` 读参数仍 100% 读取无损原图 PNG**。

### 安装与升级

- **DSH 桌面端 / DSH Go**：在「关于」页一键更新，或执行 `git pull --ff-only`。
- **Google Antigravity**：在插件目录执行 `git pull --ff-only` 后重启 `nai-imagegen_nai` MCP 服务即可生效。

### 分享版（附件）

- `dsh-nai-imagegen-friend-v1.1.1.zip`：包含插件本体、Antigravity 预构建面板与安装说明，不含任何个人 token、画师串或作品预览。
- `SHA256SUMS.txt`：发布包 SHA-256 校验文件，供自动更新器与手工核验使用。

### 验证

- **116 项离线测试**（`npm run verify`，含纯 JS PNG→JPEG 编码、按边长缩放、`/file?preview=1` 与原图隔离及删除联清回归测试）与 `npm run check:client` 全过，中英文 i18n 键值 100% 对齐。
- 零外部运行时依赖，Node.js 22+
- 许可证：MIT
