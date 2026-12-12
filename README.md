# dsh-nai-imagegen

[简体中文](README.md) · [English](README.en.md)

[![verify](https://github.com/kalinkamineral/dsh-nai-imagegen/actions/workflows/verify.yml/badge.svg)](https://github.com/kalinkamineral/dsh-nai-imagegen/actions/workflows/verify.yml) [![release](https://img.shields.io/github/v/release/kalinkamineral/dsh-nai-imagegen)](https://github.com/kalinkamineral/dsh-nai-imagegen/releases)

DeepSeek Harness（DSH）的 NovelAI 出图插件：右侧栏面板 + 一组 `nai_*` 工具，由 Agent 直接调用。

> 非官方项目。需要你自己准备 NovelAI 账号的 Persistent Token（或一个可用的中转站）。

## 功能

- **文生图**：Danbooru 标签 / `<image>` 结构化块 / `nai5-comic` 漫画页；尺寸、步数、模型、采样器、seed、多张
- **图生图 / 局部重绘**：底图限制在专用输入目录内，自动校验格式、尺寸、字节数
- **导演工具**：lineart / sketch / colorize / emotion / declutter（不消耗 Anlas）
- **角色库（DNA）**：固定特征、可选服装、关键字、参考图；「用提示词改特征」
- **画师串**：导入、搜索、预览和临时编辑。点「读图参数」后，在正面原文里划选，或点「提取画师串」逐个勾选标签。可直接编辑原文、命名，选择「只保存」或「保存并选用」。只保存会新建一条，不会切换画风或覆盖原提示词。
- **标签超市**：智能导入会合并不同标签库，同 ID 的库按新文件更新。可按库、分类和最近使用筛选，支持中英文多词搜索与翻页。「插入到」跟随上次编辑的正面、负面或角色框，也可手选。重复点击只移除目标框里的标签。
- **余额**：点击顶部点数，在弹窗里「刷新余额」。失败时标明上次成功时间；部分 Key 查询失败时只合计成功的 Key。
- **写提示词**：调用 DSH 配置的模型，把一句话 / 参考图写成结构化提示词；提示词预设支持新建、命名、切换、按段编辑、复制与导入导出。工作流见 [docs/prompt-tool-workflow.md](docs/prompt-tool-workflow.md)
- **Key 池**：多 Key 多并发出图，401/403 停用、429/5xx 冷却换 Key
- **桌面工作室界面**：支持窄侧栏紧凑模式与宽屏双栏工作室（左侧导航栏、创作/图库双栏、图库内联详情抽屉、虚拟滚动、Toast 通知、`Ctrl+K` 快捷命令面板、`Ctrl+↑/↓` 提示词权重微调、本次会话历史回滚、局部重绘撤销/重做/缩放/实时笔刷环、编辑结果前后对比滑块）
- **关于与自动更新**：「关于」页展示版本、安装方式（Git / 压缩包）、Release 日志与脱敏诊断导出；支持手动检查更新、一键更新（Git 快进合并 / 压缩包 SHA256 校验 + 自动备份与回滚）及后台自动更新开关
- **调试日志**：写词 / 出图 / 连接测试全部留痕（含 TTFB 与下载字节数）

### 对话生图

在桌面版「设置」开启代码块生图按钮。使用 `nai` 或 `novelai` 代码块，可在 `Prompt:` 和 `Negative prompt:` 前加可选的 `标题：` 和 `描述：`，这两行仅展示，不发送给模型。展开后可改正负面、画师串、画幅和张数，不会更改默认设置。自动生图是单独的开关。

生成后，点缩略图选中作品，点大图放大。点「再来一张」沿用选中图的参数、换随机种子，只出一张；「更多」可复制种子、固定种子重画，或发送到已打开的 NovelAI 面板。原图仍保存在图库。每条消息的缩略图历史最多保留 48 张，仅在当前页面内存中保存，刷新页面会清空追加的历史。取消会停止等待，已被上游处理的请求仍可能计费。

`nai_generate` 返回的 Markdown 应原样内联，保留图片说明中的 `NAI` 文件名。仅对能匹配本机生成记录的图片显示操作卡片。图生图、带参考图的作品及精确复现不支持直接抽卡，避免丢失参考条件。

## 下载

- **分享版**（不含 token / 画师串 / 角色数据）：[Releases](https://github.com/kalinkamineral/dsh-nai-imagegen/releases/latest) 里的 `dsh-nai-imagegen-friend-*.zip`
- 开发者直接克隆仓库安装即可（见下）。

## 安装

### 桌面版 DSH

```sh
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git
dsh plugin --profile desktop add "<克隆后的绝对路径>"
```

然后重启 DSH。详见 [README-install.md](README-install.md)。

### DSH Go（Android）

把仓库目录放到手机本机环境的 `/root/.dsh/dsh-go/plugins/`，再：

```sh
dsh plugin --profile web add /root/.dsh/dsh-go/plugins/dsh-nai-imagegen
```

### Google Antigravity

直接将仓库克隆到 Antigravity 全局插件目录（已内置预构建 Studio 面板，免安装依赖）：

```sh
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git ~/.gemini/config/plugins/nai-imagegen
```

随后在 Antigravity 的 **Customizations → Plugins** 中启用 **NovelAI ImageGen**。支持 MCP Apps 工具视图的宿主可显示交互式写词与出图结果；其他版本可在 **NovelAI Studio → 出图 → 对话卡片** 中粘贴提示词或打开最近一组作品。反重力不扫描聊天正文，也不会自动渲染普通代码块。详见 [反重力兼容说明](antigravity/README.md)。

## 配置

侧栏 NovelAI → 设置 → 连接：

| 字段 | 说明 |
| --- | --- |
| 接口地址 | 官方 `https://image.novelai.net`，或你的中转站地址 |
| Token | NovelAI Persistent Token（`pst-` 开头） |
| 解码 | `json`（默认） / `zip`（体积最小） / `auto`（跟随响应） |
| 代理 | 留空直连；`auto` 跟随系统代理；或填 `http://127.0.0.1:7890` |
| 请求总时限 | 单次出图的总时限，默认 300000 ms（5 分钟），`0` 关闭 |
| V5 共享试用 | 是否发送 `use_new_shared_trial`（仅 V5），默认开 |
| 工具调用输出 | 写词改走 JSON toolcall 再摊平成字段（默认关）；「描述画面」旁也可按次开关 |

也可以让 Agent 用 `nai_config` 修改，或直接编辑 `$DSH_HOME/nai-imagegen/config.json`。

## 工具

| 工具 | 用途 |
| --- | --- |
| `nai_generate` | 文生图 |
| `nai_img2img` | 图生图 |
| `nai_inpaint` | 局部重绘 |
| `nai_director` | 导演工具后处理 |
| `nai_estimate` | 出图前估算消耗 |
| `nai_lookup` / `nai_resolve` | 五库检索 / 同人角色解析 |
| `nai_index` | 重建五库索引 |
| `nai_status` | 插件状态 |
| `nai_probe` | 连通性与订阅检测（不花 Anlas） |
| `nai_keys` | Key 池管理 |
| `nai_artists` | 画师串（检索 / 选用） |
| `nai_artist_save` | 新建或更新画师串（聊天里直接存，不必导入文件） |
| `nai_read_image` | 读回 PNG / WebP 里的生成参数，并可原样复现 |
| `nai_character_edit` | 用提示词改写角色特征 |
| `nai_write_prompt` | 写词，不出图。最后一行 JSON 可直接交给 `nai_generate`，保留场景负面词、各角色的正负面词、位置及画幅 |
| `nai_doctor` | 能力自检 |
| `nai_config` | 修改配置 |

## 目录

```
index.js              宿主半侧：工具、HTTP API 与自动更新器
src/client/           浏览器半侧源码（模块化组件 / 样式 / 双语字典）
scripts/build-client.mjs  零依赖打包脚本（将 src/client/ 打包为 client.js）
client.js             浏览器半侧预构建产物（DSH 直接加载）
lib/                  网络、配置、更新器、角色、画师串等
tests/run.mjs         离线测试入口（隔离 DSH_HOME，不污染真实日志）
DESIGN.md             面板设计语言与 token
config.example.json
```

## 开发

```sh
npm run build:client   # 从 src/client/ 重新打包 client.js（零依赖，< 50ms）
npm run verify         # 离线验证套件
```

无外部运行时依赖，只需要 Node.js 22.19+。改动宿主代码后需重启 DSH；仅前端改动刷新页面即可。

## 创作者与致谢

- **Kalinka**（[@kalinkamineral](https://github.com/kalinkamineral)）— 项目发起与维护
- **Antigravity (Google DeepMind)** — 联合创作、工作室界面重构、Antigravity 插件适配与核心模块开发
- **DeepSeek** — DeepSeek Harness（DSH）生态与联合创作支持
- **社区贡献者**：[@Anyno001](https://github.com/Anyno001)（PR #1 Antigravity 插件与 MCP App 适配）、[@ITSUKI0712](https://github.com/ITSUKI0712)（PR #2 V5 精准参考协议对齐）

## 许可

[MIT](LICENSE)
