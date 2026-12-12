# Antigravity 插件适配说明

本目录提供 `dsh-nai-imagegen` 的 **Google Antigravity** 原生插件适配层，零侵入仓库核心代码：

- 根目录的 `plugin.json` 与 `mcp_config.json` 让整个仓库可直接作为 Antigravity 插件安装，同时保持根目录 `package.json` 零依赖，不影响 DSH 宿主使用。
- `antigravity/server/mcp-server.mjs` 通过轻量 `ctx` 垫片挂载根目录 `index.js`，暴露全部 18 个 `nai_*` 工具 + `nai_open_studio` 入口，并在本地回环随机端口（`127.0.0.1:0`）提供带单进程随机 `SESSION_TOKEN` 鉴权保护的 `/nai-imagegen/api/*` 与浏览器兜底页。
- `antigravity/dist/studio-app.html` 已随仓库预构建提供（由 `studio-entry.mjs` 与 `build-studio.mjs` 将 `client.js`、`src/client/styles/side.css` 和 `@modelcontextprotocol/ext-apps` 打包为单文件 MCP App），支持 Antigravity 右侧栏（`aux_pane`）和左侧栏全屏（`global`）入口，并自动同步宿主明暗主题（`html[data-theme]` + `body[data-ds-dark-theme]`）。

## 一键安装（免构建）

由于仓库已内置预构建的 `antigravity/dist/studio-app.html` 且运行时无任何外部 npm 依赖，直接克隆到 Antigravity 全局插件目录即可开箱即用：

```bash
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git ~/.gemini/config/plugins/nai-imagegen
```

Windows PowerShell：

```powershell
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git "$HOME\.gemini\config\plugins\nai-imagegen"
```

随后在 Antigravity 的 **Customizations → Plugins** 中启用 **NovelAI ImageGen**，即可直接使用全部 `nai_*` 工具，并在右侧栏 `+` 菜单或左侧栏打开 **NovelAI Studio** 面板。

## 对话卡片与兼容范围

- 支持 MCP Apps 工具视图的宿主可以在 `nai_write_prompt`、`nai_generate`、`nai_img2img`、`nai_inpaint` 和 `nai_director` 的结果中打开 `ui://nai-imagegen/chat-card.html`。工具原有的文字或 Markdown 回执仍保留。写词只展示草稿，收到工具结果不会再次出图。
- 如果聊天区没有显示内联卡片，打开 **NovelAI Studio → 出图 → 对话卡片**，粘贴 `nai` 提示词、写词工具的完整返回或末行 JSON，再点「预览卡片」。点「打开最近一组」可加载当前图库最近一次生成的作品。两种操作均不调用生图接口。
- 卡片支持正负面、角色位置、画师串、画幅、张数、缩略图历史、收藏和保存原图。只有普通文生图提供「再来一张」，避免忽略参考图、蒙版或精确复现参数。卡片历史仅存在当前页面内存中，原图保存在图库。
- 反重力的 Studio 在独立 iframe 中运行，不能像 DSH 那样把聊天正文中的普通代码块自动替换成按钮；因此这里隐藏了只适用于 DSH 的代码块扫描和自动出图开关。是否直接展示工具卡片由宿主决定。

## 数据目录与持久化

`mcp_config.json` 默认传入 `"NAI_PLUGIN_DATA_HOME": "${PLUGIN_DATA}"`，将数据持久化保存在 Antigravity 官方托管的插件数据目录中（插件升级或重装不丢配置与图库）。整体优先级为：

1. `NAI_PLUGIN_DATA_HOME`（默认由 `mcp_config.json` 注入 `${PLUGIN_DATA}`）
2. `DSH_HOME`
3. 兜底 `<pluginRoot>/antigravity/data`

如果希望与本地 DSH 客户端共享同一套 Token、密钥池、画师串、角色库与图库，可将 `mcp_config.json` 中的 `NAI_PLUGIN_DATA_HOME` 改为你的 `.dsh` 目录路径（例如 `C:\Users\<你>\.dsh` 或 `~/.dsh`）。

## 二次开发重新构建前端面板

修改 `src/client/**`、`client.js` 或 `antigravity/server/studio-entry.mjs` 后，重新构建单页 MCP App：

```bash
npm run build:client
cd antigravity
npm install
npm run build:studio
```

## 提示词模型（AI 写词 / 图片反推 / 从图生成角色 DNA）

由于 Antigravity 桌面端暂不向 MCP 插件暴露内置账号的模型推理接口，本适配器内置零依赖的多后端 LLM 桥接层（`antigravity/server/llm-adapter.mjs`），在「设置 → 提示词模型」中同时支持三种官方合规模式：

1. **自定义模型接口（推荐，支持视觉反推）**：直接在面板内配置 **Google Gemini 原生 API**、**OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter / 中转站）** 或 **本地 Ollama**，支持一键预设、拉取模型列表、连通性测试与图片反推 / DNA 生成（密钥以 `0600` 权限持久化保存在插件数据目录，不进 Git）；也支持通过环境变量 `GEMINI_API_KEY` / `OPENAI_API_KEY` / `DEEPSEEK_API_KEY` 注入。
2. **官方 Antigravity CLI（`agy`）自动发现**：本机若已安装并登录官方 `agy` CLI，点击「刷新」即自动识别 `agy models`，可直接选用反重力 CLI 账号模型。
3. **标准 MCP Sampling（`sampling/createMessage`）**：若未来宿主或其它 MCP 客户端在握手时声明 `capabilities.sampling`，适配器将自动启用宿主采样而无需额外配置。
