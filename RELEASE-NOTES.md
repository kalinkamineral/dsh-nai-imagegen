## dsh-nai-imagegen v1.0.10

协议修正与 Antigravity Studio 面板修复版：**对齐 NovelAI Diffusion V5 精准参考官方接口字段（合并 PR #2）**，并**彻底修复 Antigravity 中打开 NovelAI Studio 面板时显示 `Forbidden: invalid or missing session token` 的问题**。

### 修复与改进

- **对齐 NovelAI Diffusion V5 精准参考官方协议（PR #2，感谢 `@ITSUKI0712`）**：
  - 服装参考（Outfit Reference，兼容 `outfit` / `costume`）统一发送官方 `base_caption: "costume"`。
  - 角色参考开启「保持原服装（Prefer same outfit）」发送 `"character_mainoutfit"`，关闭时为 `"character"`。
  - 角色+画风参考关闭「保持原服装」发送 `"character&style_anyoutfit"`，开启时为 `"character&style"`。
  - V5 模式下将 `director_reference_secondary_strength_values` 固定为 `0`（对齐 V5 隐藏 Fidelity 滑块行为），显著减少参考图原画风与固定站姿对画师串和动态构图的干扰。
- **修复 Antigravity 面板 `Forbidden: invalid or missing session token`**：
  - 修复 `antigravity/server/mcp-server.mjs` 替换占位符时误把 `studio-entry.mjs` 中的占位符校验一起替换导致会话令牌被清空的缺陷，改为精准单次替换并重新预构建 `antigravity/dist/studio-app.html`。

### 安装与升级

- **DSH 桌面端 / DSH Go**：`v1.0.9` 及以上版本可直接在「关于」页一键更新；Git 安装可执行 `git pull --ff-only`。
- **Google Antigravity**：在插件目录执行 `git pull --ff-only`（或在自定义插件管理页重新加载 `nai-imagegen_nai` MCP 服务），打开 **NovelAI Studio** 即可正常加载。

### 分享版（附件）

- `dsh-nai-imagegen-friend-v1.0.10.zip`：包含插件本体、Antigravity 预构建面板与安装说明，不含任何个人 token、画师串或作品预览。
- `SHA256SUMS.txt`：发布包 SHA-256 校验文件，供自动更新器与手工核验使用。

### 验证

- **114 项离线测试**（`npm run verify`，含 V5 精准参考协议校验与 Antigravity Studio 真实脚本 VM 会话鉴权回归测试）与 `npm run check:client` 全过。
- 零外部运行时依赖，Node.js 22+
- 许可证：MIT
