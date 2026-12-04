## dsh-nai-imagegen v1.0.9

紧急修复版：**彻底解决通过 ZIP 分享包安装的客户端（含 Android DSH Go）在一键更新时因 `zip archive has too many entries (107 > 64)` 失败的问题**。

### 关键修复

- **分离出图 ZIP 与更新包 ZIP 的条目数上限**：
  - `lib/nai.js` 中的 `unzip(buf, options)` 新增可选 `maxEntries` / `maxMemberBytes` / `maxTotalBytes` 参数；NovelAI 出图返回包的默认上限仍严格保持 `64` 条目（防解压炸弹能力不变）。
  - `lib/updater.js` 中的 `extractReleaseZip()` 解压 GitHub Release 发布包时单独传入 `maxEntries: 4096`（保留单文件 64 MiB、总解压量 128 MiB 防护），彻底杜绝后续版本文件数增加导致更新器自锁。

> **旧版 ZIP 客户端升级说明**：如果你当前仍停留在 `v1.0.0–v1.0.8` 且通过 ZIP 方式安装，因旧进程内存里仍带 `64` 条目硬上限，建议直接从本 Release 下载 `dsh-nai-imagegen-friend-v1.0.9.zip` 覆盖一次插件代码（保留个人配置与图库）并重启 DSH；升级到 `v1.0.9` 后即可恢复一键在线更新。Git 克隆安装方式不受此限制，直接一键更新或 `git pull --ff-only` 即可。

### 包含的近期重点功能（v1.0.8）

- **Google Antigravity 原生插件与 MCP App 独立工作室面板**：根目录保持零外部依赖、内置预构建 `antigravity/dist/studio-app.html`、单进程 256-bit `SESSION_TOKEN` 本地回环鉴权、`${PLUGIN_DATA}` 持久化与明暗主题同步。

### 分享版（附件）

- `dsh-nai-imagegen-friend-v1.0.9.zip`：包含插件本体、Antigravity 预构建面板与安装说明，不含任何个人 token、画师串或作品预览。
- `SHA256SUMS.txt`：发布包 SHA-256 校验文件，供自动更新器与手工核验使用。

### 验证

- **114 项离线测试**（`npm run verify`，新增 `unzip` 默认 64 上限与 `extractReleaseZip` 120 条目发布包解压回归测试）与 `npm run check:client` 全过。
- 零外部运行时依赖，Node.js 22+
- 许可证：MIT
