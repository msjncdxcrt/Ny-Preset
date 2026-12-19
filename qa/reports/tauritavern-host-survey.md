# TauriTavern 宿主只读调查（2026-12-19）

## 结论
- 本机 `F:\TauriTavern` 是 TauriTavern 桌面版，`tauritavern.exe` 版本 **2.5.1**（ProductName=TauriTavern）。它是 SillyTavern 兼容宿主（带 `default/` 服务端内容、`frontend-templates/` EJS 模板、`default/config.yaml`）。
- 用户数据目录 `F:\TauriTavern-Date`：`default-user/`（settings.json 6.4MB、tauritavern-settings.json）、`extensions/third-party/`、`_tauritavern/`（extension-store、extension-sources、mcp、prompt-cache、skills）、`_cache/`、`_css/`、`_errors/`、`content.log`。
- 扩展安装位置：**`F:\TauriTavern-Date\default-user\extensions\<扩展名>\`**，由宿主按 manifest.json（display_name/loading_order/js/css/version）加载。
- 当前无 tauritavern/tavern/silly 进程在运行；未启动 exe，未修改任何文件。

## 已安装扩展
advanced-preset、JS-Slash-Runner（酒馆助手）、LittleWhiteBox 3.4.2（`dist/host/plugin.js`，generate_interceptor=xiaobaixGenerateInterceptor，hooks.activate）、Ny-bagu-remover、**Ny-Preset 0.5.0**（15629B index.js，2026-12-17 21:09 安装——仍是旧版，不是 0.6.0 候选/发布版）、RUBY、SillyTavern-CustomModels、sillytavern-theme-manager、ST-Prompt-Template、story-oracle、tauritavern-card-sync、Time-Awareness、tt-card-inspector、tt-control-bridge。

## 对 0.6.0 实机验证的含义
1. 真实宿主就在本机，可以作为 `realHost:true` 的验证目标，替代 headless Edge + mock SillyTavern。
2. 风险：宿主数据目录里是用户的真实 settings.json / 聊天。直接启动会把旧版 Ny-Preset 0.5.0 载入；不得直接改 `F:\TauriTavern-Date`。
3. 隔离方案（待用户确认）：复制 `F:\TauriTavern-Date` 到 F 盘临时目录（如 `F:\project\.tmp-tt-e2e-data`，settings.json 6.4MB 可接受），把 0.6.0 候选（或其副本）装进隔离目录的 `default-user/extensions/Ny-Preset`，用迁移/用户数据目录参数（如 `--data-dir`/`--user-data-dir`，需先只读跑 `tauritavern.exe --help` 确认 CLI 参数）以隔离数据启动，禁用或替换真实 LLM（用本地 mock 端点/空 key），只跑 UI 与事件链验证；结束后删除临时目录。
4. 未确认项：TauriTavern 的 CLI 参数、是否允许指定 data dir 与端口；`JS-Slash-Runner` / `LittleWhiteBox` 与 Ny-Preset 同开时钩子（generate_interceptor、正则禁用、/sendas）的真实执行顺序；真实 iframe 内 STscript 是否受 CSP/sandbox 限制；织机 `ctx.generate` 在 Tauri 侧是否可用。

## 下一步建议
- 第一步（低风险）：在隔离数据副本上启动 TauriTavern 2.5.1，装 0.6.0 候选，跑 qa 中 17 场景的实机版（面板打开/应用/双预设切换/卡片 4 按钮/织机注入/任务触发）。
- 第二步：按实机结果修 `resolveManager`/卡片宿主回退/任务开关等已知差距，再按旧版保留规则发 0.6.1（或 0.7.0），保留 v0.4.0/v0.5.0/v0.6.0 标签。
- 原 0.6.0 标签不可覆盖；如需回滚，旧标签仍可检出。
