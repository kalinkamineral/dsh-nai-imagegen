## dsh-nai-imagegen v1.1.0

Antigravity 提示词模型全功能补齐版：**在 Antigravity NovelAI Studio 面板中完整解锁 AI 写词、图片反推、从图生成角色 DNA 与提示词改角色功能**，同时保持根目录零外部依赖、DSH 宿主零侵入。

### 新增：Antigravity 多后端提示词模型适配

- **面板内直连自定义模型 API（支持图片反推 👁）**：在「设置 → 提示词模型」新增独立接口配置区（仅 Antigravity 环境可见，DSH 端保持原样），支持 **Google Gemini 原生 API**、**OpenAI 兼容接口（OpenAI / DeepSeek / 中转站）** 与 **本地 Ollama**，提供一键预设、拉取模型列表、实时连通性测试与脱敏密钥保存；远端请求自动继承插件代理，本地 Ollama 自动直连。
- **自动检测官方 Antigravity CLI（`agy`）**：若本机已安装并登录 `agy` CLI，点击「刷新」自动加载反重力 CLI 模型列表。
- **自动兼容标准 MCP Sampling（`sampling/createMessage`）**：支持 MCP 双向请求，未来宿主开放 Sampling 后零配置即用；同时支持通过环境变量 `GEMINI_API_KEY` / `OPENAI_API_KEY` / `DEEPSEEK_API_KEY` 注入。

### 安装与升级

- **DSH 桌面端 / DSH Go**：`v1.0.9` 及以上版本可直接在「关于」页一键更新；Git 安装可执行 `git pull --ff-only`。
- **Google Antigravity**：在插件目录执行 `git pull --ff-only` 后重启 `nai-imagegen_nai` MCP 服务并刷新 **NovelAI Studio** 面板即可在「设置 → 提示词模型」中配置使用。

### 分享版（附件）

- `dsh-nai-imagegen-friend-v1.1.0.zip`：包含插件本体、Antigravity 预构建面板与安装说明，不含任何个人 token、画师串或作品预览。
- `SHA256SUMS.txt`：发布包 SHA-256 校验文件，供自动更新器与手工核验使用。

### 验证

- **115 项离线测试**（`npm run verify`，含自定义 OpenAI/Gemini 接口、模型拉取、连通性测试、密钥脱敏与 MCP Sampling 端到端回归测试）与 `npm run check:client` 全过，中英文 i18n 键值 100% 对齐。
- 零外部运行时依赖，Node.js 22+
- 许可证：MIT
