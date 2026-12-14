## dsh-nai-imagegen v1.1.2

体验与功能升级版：**DSH 与 Google Antigravity 全面共享交互式聊天结果卡片**，并新增**读图提取画师串**、**标签超市多库搜索与最近使用**，同时对 Antigravity 内联渲染、深色右键菜单、多角色提示词编辑与沙箱兼容性进行了全面加固。

### 核心新功能

- **DSH + Antigravity 共享聊天结果卡片**：
  - 对话内直接展示自适应多图栅格、支持同一条消息内的历史版本切换、直接展开编辑正/负面提示词并原地重绘、无损原图下载、大图查看以及一键送入工作台（图生图 / 局部重绘 / 导演工具 / 读图）。
  - Antigravity 内联卡片支持出图过程提示词实时预览、自适应容器高度防截断，并可一键原地展开完整 NovelAI Studio。
- **读图提取画师串（Artist Extract）**：
  - 自动从图片元数据与提示词中识别 `artist:` 与 `by ...` 画师署名（兼容权重语法、嵌套括号与非画师短语过滤），支持整段复用、逐条勾选组合并直接存入画师库。
- **标签超市升级（Tag Market）**：
  - 支持多词库合并、分类分页浏览、实时搜索、最近使用记录与更稳健的导入校验。
- **提示词自动拼装与写手直通优化**：
  - `nai_generate` 按片段查缺补漏式追加自动画师串与质量词，避免重复叠加，并保留无损 `.png` 文件名、seed 与画师串权重过高提示；`nai_write_prompt` 完整透传多角色坐标与分角色负面词。
- **创作者署名**：关于页与文档补充 `Kalinka · Antigravity (Google DeepMind) · DeepSeek` 署名。

### 稳定性与兼容性修复

- 修复 Antigravity 深色模式下图片右键菜单白底白字，以及内联卡片 `ResizeObserver` / `dvh` 高度抖动与 800px 截断。
- 将重绘切换图片时的蒙版弃用确认改为沙箱友好的面板内确认条，移除被 iframe 拦截的 `window.confirm()`。
- 修复多角色卡片负面词编辑叠拼、流式输出打断编辑卡片、原图下载链接暴露会话令牌以及 DSH 改写附件路径后右键菜单丢失原文件名等问题。

### 安装与升级

- **DSH 桌面端 / DSH Go**：在「关于」页一键更新，或执行 `git pull --ff-only`。
- **Google Antigravity**：在插件目录执行 `git pull --ff-only` 后重启 `nai-imagegen_nai` MCP 服务即可生效。

### 分享版（附件）

- `dsh-nai-imagegen-friend-v1.1.2.zip`：包含插件本体、Antigravity 预构建面板与安装说明，不含任何个人 token、画师串或作品预览。
- `SHA256SUMS.txt`：发布包 SHA-256 校验文件，供自动更新器与手工核验使用。

### 验证

- **5 套离线测试套件 + 117 项核心校验**（`npm run verify`：含 `tag-market`、`artist-extract`、`chat-render`、`studio-cards`、`verify`）与 `npm run check:client` 全部通过，中英文 i18n 键值 100% 对齐。
- 零外部运行时依赖，Node.js 22+
- 许可证：MIT
