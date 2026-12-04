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

## 已知差异（相较 DSH 宿主）

- Antigravity MCP 环境中不存在 DSH 宿主内部服务 `ctx.get('llm')`、`agentDefaultModel` 与 `attachments`，因此依赖 DSH 宿主模型侧接口的 `nai_write_prompt`、`nai_character_edit` 以及面板内「AI 写词 / 反推」按钮会提示宿主模型服务不可用；在 Antigravity 对话中可直接让当前主 Agent 构思提示词并调用 `nai_generate` / `nai_character_save` 等全部工具。
