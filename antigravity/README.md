# Antigravity 插件适配说明

本目录提供 `dsh-nai-imagegen` 的 **Google Antigravity** 原生插件适配层，零侵入仓库核心代码：

- 根目录的 `plugin.json` 与 `mcp_config.json` 让整个仓库可直接作为 Antigravity 插件安装，同时保持根目录 `package.json` 零依赖，不影响 DSH 宿主使用。
- `antigravity/server/mcp-server.mjs` 通过轻量 `ctx` 垫片挂载根目录 `index.js`，暴露全部 18 个 `nai_*` MCP 工具，并在本地回环随机端口（`127.0.0.1:0`）提供 `/nai-imagegen/api/*` 与浏览器兜底页。
- `antigravity/server/studio-entry.mjs` 与 `build-studio.mjs` 将 `client.js`、`src/client/styles/side.css` 和 `@modelcontextprotocol/ext-apps` 打包为单文件 MCP App（`antigravity/dist/studio-app.html`），支持 Antigravity 右侧栏（`aux_pane`）和左侧栏全屏（`global`）入口，并自动跟随宿主明暗主题。

## 安装与构建

将仓库克隆到 Antigravity 全局插件目录后构建 Studio 面板：

```bash
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git ~/.gemini/config/plugins/nai-imagegen
cd ~/.gemini/config/plugins/nai-imagegen/antigravity
npm install
npm run build:studio
```

Windows PowerShell 示例：

```powershell
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git "$HOME\.gemini\config\plugins\nai-imagegen"
Set-Location "$HOME\.gemini\config\plugins\nai-imagegen\antigravity"
npm install
npm run build:studio
```

随后在 Antigravity 插件管理中启用 **NovelAI ImageGen** 即可使用全部 `nai_*` 工具与侧栏 **NovelAI Studio** 面板。

## 数据目录与隔离

数据目录优先级为：

1. `NAI_PLUGIN_DATA_HOME`
2. `DSH_HOME`
3. 默认 `<pluginRoot>/antigravity/data`（与旧 `~/.dsh` 隔离，互不影响）

如果希望与 DSH 共享同一套配置、画师串与角色库，可在 `mcp_config.json` 中为 `nai` 服务添加环境变量 `"DSH_HOME": "/path/to/.dsh"`（或设置 `NAI_PLUGIN_DATA_HOME`）。

## 更新前端面板

上游 `client.js` 或 `src/client/styles/side.css` 更新后，重新执行：

```bash
cd antigravity
npm run build:studio
```

## 已知差异（相较 DSH 宿主）

- Antigravity MCP 环境中不存在 DSH 内部服务 `ctx.get('llm')`、`agentDefaultModel` 与 `attachments`，因此依赖 DSH 宿主模型的功能（`nai_write_prompt`、`nai_character_edit` 以及面板内 AI 写词/反推）会显示模型服务不可用；在 Antigravity 对话中可直接由主 Agent 撰写提示词并调用 `nai_generate`。
