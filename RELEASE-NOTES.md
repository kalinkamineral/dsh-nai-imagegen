## dsh-nai-imagegen v1.0.8

双宿主原生支持版：在 100% 保持 **DSH 宿主零依赖体验不变** 的基础上，正式合并并安全加固 **Google Antigravity 原生插件与 MCP App 独立工作室面板支持（PR #1）**，克隆即用、免手动构建。

### 新增：Google Antigravity 原生插件与 Studio 面板

- **双宿主一套核心**：根目录新增 `plugin.json`、`mcp_config.json` 与 `antigravity/` 适配层，根目录 `package.json` 依然保持**零外部依赖**，DSH 桌面端与 CLI 用户无感平滑升级。
- **18 个 `nai_*` 工具 + 独立 Studio 侧栏/全屏应用**：在 Antigravity 中启用插件后，Agent 可直接调用出图、图生图、局部重绘、精准参考、画师串、角色 DNA、标签检索等全部工具；用户可从右侧栏 `+` 菜单或左侧栏一键打开 **NovelAI Studio** 完整可视化面板，自动跟随宿主深浅色主题。
- **开箱即用免构建 & `${PLUGIN_DATA}` 安全持久化**：仓库与发布包已内置预构建 `antigravity/dist/studio-app.html`，无需安装额外依赖即可直接运行；配置、密钥池与图库默认持久化在 Antigravity 托管的 `${PLUGIN_DATA}` 目录（也可配置 `DSH_HOME` 与 DSH 客户端共享同一套数据）。
- **本地回环会话令牌加固**：MCP 本地回环 API 内置每进程 256-bit 随机 `SESSION_TOKEN` 鉴权（覆盖 `fetch`、图库缩略图与局部重绘 `<canvas>` 跨域图片加载），防止浏览器任意第三方网页探测本地端口或窃取 Token。

### 近期体验更新汇总（v1.0.4 – v1.0.7）

- **精简画师串筛选栏（v1.0.7）**：移除易误判的自动风格标签胶囊与「全部来源」下拉，统一为干净的「全部画师 / ★ 收藏夹」双栏与搜索框。
- **Git 自更新强健化（v1.0.6）**：`git fetch --tags --force origin` 彻底免疫远端重打标签报错。
- **「历史生图 / 收藏夹」双栏整理、默认收藏夹选择器与画师批量删除（v1.0.5）**。
- **指针捕获大图查看器无级缩放拖拽、顶栏电量/Anlas 可视化配额环与平滑进度条（v1.0.4）**。

### 安装与升级

**DSH 宿主：**
```sh
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git
dsh plugin --profile desktop add "<克隆后的绝对路径>"
```
已有安装可直接在桌面端侧栏「关于」页一键检查并更新。

**Google Antigravity：**
```sh
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git ~/.gemini/config/plugins/nai-imagegen
```
随后在 Antigravity 的 **Customizations → Plugins** 中启用 **NovelAI ImageGen** 即可。

### 分享版（附件）

- `dsh-nai-imagegen-friend-v1.0.8.zip`：包含插件本体、Antigravity 预构建面板与安装说明，不含任何个人 token、画师串或作品预览。
- `SHA256SUMS.txt`：发布包 SHA-256 校验文件，供自动更新器与手工核验使用。

### 验证

- **113 项离线测试**（`npm run verify`，含 Antigravity MCP 协议与回环会话鉴权端到端回归）与 `npm run check:client` 全过，中英文 i18n 键值 100% 对齐。
- 零外部运行时依赖，Node.js 22+
- 许可证：MIT
