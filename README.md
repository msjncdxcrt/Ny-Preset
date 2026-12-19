# Ny Preset 0.6.0

一个酒馆（SillyTavern）扩展。装好后独立运行，不依赖 Tavern Helper / 小白盒 / Ny-bagu-remover；附件只作为可选数据写进预设。

## 安装（独立运行）

1. 解压到 `SillyTavern/public/scripts/extensions/third-party/`，确认下一层是 `Ny-Preset/manifest.json`。
2. 刷新酒馆，选择聊天补全（Chat Completion）接口。
3. 打开「扩展」里的 Ny Preset 面板（扩展菜单按钮 `Ny Preset 面板`）。
4. 点「添加内置双预设」直接从扩展内读入两份 Ny（Gemini 1.4.5 / Claude 1.6.8），或「导入 Ny JSON」用你自己的文件。
5. 在左侧选预设 → 调人称、字数、文风、任务开关 → 点底部「应用到酒馆」。

点左侧预设卡只切换编辑中的草稿，不会保存到酒馆；点「应用到酒馆」才合成并保存、选中 `Ny · <文件名>`，成功后本次即选中，不需要点第二次。失败原因（同名冲突、未选中、非聊天补全接口）显示在面板状态栏。

## 两份 Ny 的用法

| | 手选式 | AP 式 |
|---|---|---|
| 入口 | 面板左侧预设库点选后调整；`应用到酒馆` 落盘 | 勾选分组选项即草稿，应用时一次编译 |
| 保存 | 每个预设独立草稿（`extensionSettings.nyPreset.presets[]`） | 同左，互不覆盖 |
| 任务 | 面板「Ny 任务」逐项开关 sigon / sogon / archive 与按钮任务 | 同左，周期取自预设原件（Gemini 10/11/25，Claude 20/20/25） |

任务开关写入该预设草稿的 `tasks` 覆盖（不改原件 `prompt_order` 的 `scheduledTasks`）。独立模式（默认）下宿主副本会移除 `scheduledTasks`，任务由本插件自带 runtime 执行；关掉「独立上下文」的兼容模式下，覆盖写回副本的 `disabled`/`interval`，原件仍不动。

两份预设各自独立：切换预设不会串草稿、不会串聊天状态。

## 面板能力

- **预设库**：内置双预设、导入自有 JSON、按预设勾选附件。
- **分组选项**：10 组单选/多选（人称、字数、段落、文风、扩写/续写、平行故事、双语输出、时间框、总结、代写控制）+ 第 11 组「辅助开关」收纳未命中任何分组模式的提示词（Gemini 74 条、Claude 58 条）；两份预设各有 8 条休眠条目，分布在「辅助开关」7 条与「时间框」1 条；点「关闭」可清空该组。
- **回复长度**：约等于 / 不小于 / 不大于 + 字数，写入原预设的 `word_count` 区间并追加「正文长度」注记，重复应用不叠加。
- **任务运行时**：按消息事件驱动，同楼层幂等；禁用角色时该槽位输出空字符串。任务由本插件自带 runtime 执行（不依赖小白盒）；只读取并解释原件 LittleWhiteBox 的声明式配置：`tpl.scaffold`、`specialIndex/specialRoleType/historyDepth`、`clean`（锚点截断/blockTags/注释）、`extractRegex`（按预设正则抽标签）、`gen`/`api`（采样参数与模型，0 值保留）、`userPref`（启用且有正文才注入）、`archive.outputWhitelist`（额外归档字段）。
- **与小白盒原版的已知差异**：不执行预设里的 `commands` 脚本（预设中的原生任务 commands 不会运行）；不写世界书（`archiveCall` 只读取进状态，不自动同步世界书）；`autoEnabled` 只记录，是否自动运行由面板开关控制；`includeWorldInfo` 只读取，不向消息里注入世界书文本；模板里的字面量 `{$worldInfo}`/`{$historyN}` 占位不走字符串替换（历史段由 `specialIndex` 插入）；没有小白盒的流式回调、取消信号、手动运行 15s 窗口、`/setvar` 与 `xb:task:executed` 事件。Gemini 的 `Ny-Gemini-小白x` 任务未匹配任何角色，面板显示为「未接入本插件运行时」。
- **语境织机（本地回退）**：勾选后按段落/块生成三级摘要，覆盖不足或缓存为空时**原文一字不改**，只把补生成排到后台；摘要缓存在 `library.loomStore`，再次装配时合并进单例（只补缺失的聊天缓存，不覆盖内存里更新的条目），可在同一页面会话内跨预设/聊天切换恢复并注入。
- **卡片**：AI 回复里的四选项、平行故事、状态栏、围栏 HTML 渲染成可点击卡片，前端在 sandbox iframe 中运行；对应的 4 条原生渲染正则会自动置 disabled，避免双渲染。
- **撤销应用**：回到上一次选中的酒馆预设（只回选，不删除已保存预设，不恢复 `applied` 记录）；上一次选择只保存在页面内存中，刷新页面后不可撤销。

## 独立运行的边界

- 宿主只要求：`getContext()`（也识别 `TT` / `TavernTalk` / `Tavern` / `tavern` 全局根）、`getPresetManager(kind)`（或 TT 的单管理器 / 无参调用）、`extensionSettings`、`eventSource`、`chatMetadata`、`generate`。管理器解析统一走 `src/host.js` 的 `resolveManager()`：按当前接口优先 `openai` / `textgenerationwebui`，回退无参 `getPresetManager()`；面板、上下文宏、任务运行时、织机均共用这条路；卡片执行器经 `host.st()` 取上下文（同样识别这些全局根）后执行 STscript。缺失时降级：无 `generate` → 任务不执行、织机不生成新摘要（已缓存的摘要仍可同步注入）；无 cards 模块 → 只做文本。
- 预设里原有的 `extensions.tavern_helper.scripts` 会被保留；导入的织机/助手脚本默认 `enabled:false`，由 Tavern Helper 自行管理。
- 不执行预设里的 `commands`、不 `eval`、不 `new Function`；任务只读声明式字段（名称、间隔、触发时机、scaffold 及 LittleWhiteBox 的 tpl/clean/extractRegex/gen/api/userPref/outputWhitelist/archiveCall）。
- 不覆盖外部同名预设：酒馆里已有 `Ny · X` 且不是本插件产物时直接报错，提示改名或删除。保存成功后若选中失败，会尝试回选原预设并抛出原始错误，已保存的副本保留。

## 数据位置

- `extensionSettings.nyPreset`：预设库、草稿（含 `tasks` 覆盖、回复长度、织机配置 `levels/keepLastAi/coverageMin/trim/mergeEvery/l2Every/budget`）、织机缓存、`applied` 记录（`{budget, mode, at}`）。
- `chatMetadata.nyRuntime`：按预设隔离的任务状态与变量（v2，兼容 v1）。
- 预设本体：写入酒馆的预设管理器，带 `extensions.nyPresetOwner` 标记。

## 开发与测试

```bash
node --test test/*.test.mjs            # 单元 + 集成（126 例）
node qa/e2e-verify.mjs                  # 无头 Edge + 模拟酒馆宿主 17 场景
```

集成用例覆盖：库迁移幂等与织机字段保留、双容器同序（100000/100001）、本地占位符转换、首次应用即选中、同名冲突拒绝、选中失败回滚报错、撤销回选、槽位填充优先级、织机关闭零改动、内置任务周期编译、任务覆盖不改原件、applied 合并保留 at、TT 管理器解析、织机缓存恢复、cards 钩子接线。

## 已知差距

- 真实 SillyTavern 宿主内的点击、保存、选中与生成尚未自动化；现有 e2e 是真实无头 Edge + 模拟宿主/模拟 generate（见 `qa/reports/verify-summary.json`，`realHost:false`），Node 侧用假宿主覆盖同一调用链。
- 任务生成与织机摘要使用宿主 `generate`，离线环境只验证降级路径；真实宿主事件链、采样参数是否被宿主接受未实测。
- 小白盒的选中按钮任务（`NY-Sigon`/`NY-Sogon`/`NY-档案馆` 的 commands）由本插件面板开关替代，不执行原命令。