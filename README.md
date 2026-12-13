# Glaudex

> [!IMPORTANT]
> **[最新版 3.2.0](https://github.com/WZR0821/Glaudex/releases/tag/v3.2.0) 由 Codex 完成。3.1.0 由 GPT-Astra 完成；3.0.8 由 Claude Fable 5.2 完成；3.0.6 由 Claude Fable 5.2 + Claude Opus 5.5 完成；2.2.0 由 Gemini Neon + Claude Opus 5.5 完成。**
>
> **3.0.0 起改名 Glaudex（原名 Codex Menu Meter）**：G 取自 GPT 和 Google，laude 取自 Claude，ex 取自 Codex。仓库地址也从 `WZR0821/Codex-Menu-Meter` 改成了 `WZR0821/Glaudex`，旧链接会自动跳转。

<img src="assets/icon-source.png" width="128" alt="融合 Codex 终端与 Claude 星芒的图标">

Glaudex 是一款 macOS 菜单栏小工具：查看 GPT（Codex）、Claude Code 与 Google（Antigravity）的剩余额度、重置时间和本地 Token 活动，以及 GPT 的模型雷达，支持 Touch Bar、手机查看和加密云同步。还可按需启用 Kimi / GLM Coding Plan 额度查询；Qwen 在当前版本中仅提供说明入口。

> [!TIP]
> **[3.2.0 更新](docs/RELEASE-3.2.0.md)**
> - GPT 支持显示 Pro 100、Pro 200、Pro 500。Google 优先显示 Antigravity 付费套餐。
> - 「重置」页可按张数与到期时间添加、修改和删除手动记录，支持到期提醒，和官方卡分开统计。
> - Claude 对话与 Cowork 的估算结合入口份额的取整区间、周额度增长和本机日志，展开明细可以同时看到额度点数与折算 token。
> - 手机上可点 7 天柱子、30 天格子、1 年节点查看桌面同款明细。局域网随应用更新，自建云同步需重新部署 Worker。
> - 优化面板、进度条、图表和设置页动效，支持减少动态效果。
>
> **3.1.0 更新**
> - 本机 Cowork 只从官方 Cowork 一行扣重。Chat 的额度独立保留，入口明细延迟返回时按观测日期记账。
> - 份额取整造成的小幅波动会等下一次可确认的涨幅一起入账。没有本机换算依据时，桌面和手机版先显示已记录的周额度点数。
>
> **3.0.8 的变化：**
> - **对话的用量也算进来了**：Claude 官方把「对话（Chats）」和「Cowork」分成两行统计。以前只把 Cowork 那一行折进 Token 活动，在对话里用掉的额度一直不显示、也不更新。现在 Claude Code 以外的入口（对话、Cowork、Claude Duet 等，本机都没有日志）全部算上。
> - **合成一项，不再分型号**：图例里只有一项「对话 · Cowork」。3.0.3–3.0.7 把 Cowork 拆成 Fable / Opus 两段，分法改了四版仍然不稳，这一版去掉。以前记下的日子数字不变，显示时并成一项，颜色沿用原来的紫色。
> - 升级后第一次读到官方数据，会把本周以前没算的部分按各天的云端用量补回去；更早的周官方不再提供，补不了。
>
> **3.0.6 的变化：**
> - **用过重置卡以后 Cowork 照样记**：重置卡会让 Claude 的周额度在同一周里归零，重置时间却不变。3.0.5 认不出这种归零，归零后的 Cowork 要先涨回原来的高度才会再记，换算比例也被带偏。现在从额度采样里认出周中归零，之后从 0 记起，本机用量也从归零那一刻算；补记跨了几天时按各天的云端用量摊回去。升级后会自动把本周漏记的补上。
> - **Cowork 的 Fable / Opus 按天分**：每周 Opus 一共多少仍按官方读数算，但只分给「周额度涨了、Fable 周限额没跟着涨」的那几天（差 1.5 个点以内看作读数误差），不再每天切同样的比例；看不出来时照旧按周。
>
> **3.0.5 的变化：**
> - **切换平台时面板不再变高变矮**：3.0.4 里型号多的平台（例如 Claude 有六个型号、两个 Cowork 各占两行），7 天图例比图表区高，把这一格撑高 8px，切到它或从 7 天切到 30 天时窗口跟着变。现在这一格只按 30 天格子的高度排，型号再多也只是图例收紧行距，还放不下就在图例栏里上下滚动。
> - **Cowork 只写「Cowork · Fable」「Cowork · Opus」**：图例、悬停提示里不再带「云端·估算」，图例一项一行；展开「统计详情」时，按模型的拆分里有 Cowork 就在下面注一句它是按官方各入口用量估算的。
> - **云端 Cowork 估算更准**：刚启动、本机日志还没读完时不再先记一笔（以前本机虚拟机里的 Cowork 和本机用的 Fable 都扣不掉，记下的偏大而且改不回来）；官方各入口的份额是整数百分比，判断云端是不是全用 Fable 时按这个误差算；云端的 Fable 先算给 Cowork，不再按占比分给 Cowork 以外的小入口（如 claude_duet）；Opus 只算超出读数误差的部分；本周的 Cowork 按本周最新的 Fable 占比整周一起分、周末才定下来，单次读数抖一下不再把那次的涨幅永久记成 Opus。这几处以前都会让全是 Fable 的 Cowork 多出一小段「Cowork · Opus」。
> - **两处统计修复**：Claude 历史的一次性去重重读要整轮读全才算完成；3.0.2 因价格表新增分档而翻倍的记录，再读到时会修回来。
>
> **3.0.4 的变化：**
> - **7 天直方图的图例挪到右边**：和下面额度曲线一样竖排在柱区右边，左边缘对齐；柱区不再被图例占掉两行，Token 活动这一格也略微调高了 20px，柱子约高了一倍。长型号名在自己那一项里折行，Cowork 写成「Cowork · Fable」加一行小字「云端·估算」。
> - **手机页面同步**：414 宽及以上的手机（大屏 iPhone）同样把图例放在右边；更窄的手机放不下日期，图例照旧在上面。
>
> **3.0.3 的变化：**
> - **云端 Cowork 的估算按型号分开**：Cowork 可以用 Fable 或 Opus。3.0.3 用官方的 Fable 周限额分出 Cowork 用了多少 Fable、多少 Opus，各按自己的比例折成等价费用和 token，在 Token 活动里分成「Cowork · Fable（云端·估算）」和「Cowork · Opus（云端·估算）」两段。3.0.2 一律按 Claude Code（主要是 Opus）的比例折算，Fable 的 token 数高估了好几倍。
> - **30 天和 7 天同一套颜色**：30 天格子的悬停提示和所选那天的明细里，每个型号的颜色和 7 天直方图一样；Cowork 的几段固定用紫色。
> - **设置改成两级展开**：七组默认全部收起、一屏放完，每组标题右边写着当前状态；不常用的项收在组里的「更多提醒」「其他平台」等二级里。
> - **修了几处统计和保存的问题**：价格表多出一道分档门槛时当天用量不再翻倍；Claude 历史里续接、分叉出来的会话不再重复计数（升级后自动重读一次）；设置保存失败后重试不会把旧值写回去；GPT 额度读不到时不再沿用上一个周期的数字。
>
> **3.0.2 的变化（维护版本）：**
> - **Claude Cowork 的用量计入统计**：本机跑的 Cowork 会话和 Claude Code 一起算；在云端跑的 Cowork 本机没有记录，额度「明细」里加了官方的「各入口用量」（Cowork 占周额度多少），并按它折算成「Cowork（云端·估算）」画进 Token 活动，让直方图和额度对得上；续接会话时抄过来的旧记录不再重复计数。
> - **设置里的旧叫法改掉了**：开机启动和退出写 Glaudex，跟随前台应用写 GPT / Claude / Google，「打开 GPT 雷达」不再打开已停用的 Claude 雷达站。
> - **历史统计更稳**：每日存档改成按会话来源记账，日志删掉了已统计的用量照样保留，新会话正常累加；Glaudex 关着那些天的日志下次打开会补进来。升级时旧存档自动转换并留备份。
> - **额度读不到时不再当成 0%**：沿用上一次的值并注明时间，不拿它记曲线和发提醒；费用不再提前四舍五入；连续改设置不会互相改回，保存失败可以点一下重试。
> - **界面**：额度「明细」入口常显；30 天格子并列的天同一档、最多的一天一定最深，月初标出月份，可以只用键盘选日期；小屏手机上额度曲线收成一个按钮；GPT 重置页标明数据来自 Codex 官方用量，第三方雷达链接放到雷达页。
>
> **3.0.1 的变化：**
> - **每个型号一个固定的颜色**：各家最强的型号用这一家的代表色（GPT 蓝、Claude 橙、Google 绿），同一家的其他型号用这一家颜色的深浅。颜色分好就不再变，同一个型号在 GPT、Claude、Google 三个面板里、每次刷新都是同一个颜色，型号之间也不重复。
> - **7 天直方图的柱子**：每一段改成小圆角，段与段之间稍微拉开。
> - **Google 的重置页最上面改成「重置卡」**：Google 还没开放这个接口，先写「暂未开放」；3.0.0 放在这里的 AI 点数去掉了。
>
> **3.0.0 的变化：** 改名 Glaudex（升级时设置、额度历史、Token 存档和手机配对自动搬过来）；页签改成「用量 / 重置 / 雷达」，雷达只剩 GPT 有；7 天直方图写出每个型号的全名、不再有「其他」；30 天格子按用量排名分五档深浅；额度曲线的图例移到右边。
>
> 2.2.0 加强了 Google Antigravity 支持（Antigravity 关着也能读额度、额度卡在 Antigravity 和 GPT/Claude 两组之间切换、Antigravity 里用的 Claude / GPT 计入 Token 活动、Touch Bar 三栏），2.1.0 起 Google（Antigravity）和 GPT、Claude 并列为完整平台。

| 平台 | 当前版本 | 开发者 | 许可 |
|---|---|---|---|
| macOS（Intel / Apple Silicon） | 3.2.0 | Jerry Wong | [MIT](LICENSE) |

## 主要功能

- 菜单栏实时显示当前平台的 5 小时 / 周剩余额度；切到 Claude 时标题带 `CC` 前缀，切到 Google 时带 `GA` 前缀。
- 点开面板分「用量 / 重置 / 雷达」三页：用量页有额度卡（含同周期 Token 总量、读写量、缓存命中率）、Token 活动与折算 API 成本、近 24 小时 / 7 天额度曲线与触顶预估（图例在曲线右边）；重置页有重置卡（Google 的接口还没开放，写「暂未开放」），以及每个额度窗口的重置时刻和倒计时；雷达页是 GPT 的模型 IQ 和额度雷达。
- **Google Antigravity（2.1.0 新增，2.2.0 加强）**：额度卡按 Antigravity 自己的分组显示，默认是 Antigravity（Gemini）组，点卡片右上角切到 GPT/Claude 组，两张卡一起切；Antigravity 没开时在后台读取额度；套餐名、重置倒计时、额度曲线（两组最多四条线）、Token 活动（7 天 / 30 天 / 1 年 / 周报，含在 Antigravity 里用的 Claude / GPT 型号）、单日按小时分布、额度提醒、Touch Bar（三栏：Antigravity 5h / 7d、GPT/Claude 7d）和手机页面都和 GPT / Claude 一样。面板默认三栏：GPT（蓝）、Claude（橙）、Google（绿）。
- 专项额度切换：Claude 的「一周」卡在 Claude 和 Fable 两个周限额之间切换，Google 的两张卡在 Antigravity 和 GPT/Claude 之间切换；切过去后明细里的 Token 和额度去向只算这一项对应的型号。没显示的那一项剩余不到 10% 时，切换按钮上有红点。
- Token 活动：7 天（按模型分色的直方图：每个型号一个固定的颜色，各家最强的型号用代表色，同一家的其他型号用这一家颜色的深浅）/ 30 天（日历格子，按排名分五档深浅）/ 1 年（每月用量连成的折线）/ 周报 一键切换，并显示和前一段同样长的时间相比的变化。周报列出上周一到周日最忙的一天、最常用的模型和项目、周额度最低剩多少和折算费用。单日明细里有按小时的用量分布，Claude 还标出当天每个 5 小时窗口用到了多少。用量按天存在本机，首次启动会在后台读一遍旧日志，补回以前的记录；Codex 压缩过的旧会话（`.jsonl.zst`）也计入统计。
- 额度去向：展开额度明细后，可以看本周额度大致花在了哪几个项目上（按 API 等价费用估算）。
- 别的应用全屏时也能浮在最上层打开，不会把屏幕切回桌面。
- 全局快捷键 ⌥⌘U 呼出 / 收起面板（设置中可关）；点击面板外部自动收起。
- 额度提醒：剩余到阈值（默认 20% / 5%）、按当前速度会在重置前用尽、窗口重置时发系统通知；点通知直接打开面板。可同时推送到 Bark 或 ntfy。另有重置卡到期提醒（过期前 3 天和 1 天），以及周额度重置前 12 小时、还剩 20% 以上时的提醒。
- 新版本提示：定时查询 GitHub Releases，有新版本时通知，只提示、不自动安装。设置里可以复制脱敏后的诊断信息，方便反馈问题。
- 「跟随前台应用」：Codex（ChatGPT 桌面端）、Claude 桌面端或 Antigravity 进入前台时，菜单栏和 Touch Bar 静默切到对应平台。
- 手机查看：同一局域网 / Tailscale 下的实时只读页面，或端到端加密的云同步（Mac 离线时也能看最后一次数据）。
- 界面语言：中文 / English / 日本語；外观：浅色 / 深色 / 跟随系统。

<img src="docs/screenshots/google-usage.png" width="260" alt="Google（Antigravity）用量面板：近 7 天每个型号一个固定颜色，图例竖排在柱子右边，Gemini 4 Neon 用 Google 绿，Hydrogen 是浅绿，Opus 5.5 和 Sonnet 5.5 是 Claude 橙色系的深浅，GPT-OSS 是 GPT 蓝色系"><img src="docs/screenshots/codex-usage.png" width="260" alt="GPT 用量面板：近 30 天日历，按排名分五档深浅"><img src="docs/screenshots/claude-usage.png" width="260" alt="Claude 用量面板：近 7 天按模型分色，Fable 5.2 用 Claude 橙，其他型号是橙色系的深浅，图例在右边">

<img src="docs/screenshots/google-reset.png" width="260" alt="Google 的重置页：重置卡暂未开放，下面是两组额度窗口的重置时间"><img src="docs/screenshots/claude-trend.png" width="260" alt="Claude 近 7 天直方图和额度曲线：两处图例都竖排在右边、左边缘对齐"><img src="docs/screenshots/google-switch.png" width="260" alt="Google 面板切到 GPT/Claude 组：两张卡、明细和本周额度去向都换成这一组的">

<img src="docs/screenshots/codex-year.png" width="260" alt="GPT 近 1 年每月用量的折线，展开本周额度去向"><img src="docs/screenshots/claude-recap.png" width="260" alt="Claude 上周的周报，展开本周额度去向">

以上截图使用合成演示数据（`node scripts/make-demo-state.js` 生成），项目名、用量和费用都是编的。

## 下载与安装

从 [GitHub Releases](https://github.com/WZR0821/Glaudex/releases/latest) 下载与你的 Mac 芯片对应的 DMG，打开后将应用拖入 Applications。已有用户覆盖安装会保留本机设置。

从 Codex Menu Meter（2.2.0 及以前）升级：先退出旧版，把 Glaudex 拖进 Applications，再删掉旧的 `Codex Menu Meter.app`。Glaudex 第一次启动时会把旧的数据目录 `~/Library/Application Support/codex-menu-meter` 搬到 `…/glaudex`，设置、额度历史、Token 存档和手机配对都保留；钥匙串里存的同步密钥和 API Key 照常读得到。开了开机启动的会自动换成新应用。因为应用标识变了，macOS 会重新询问一次通知和本地网络（手机查看用）权限。

安装包是 ad-hoc 签名，没有经过 Apple 公证，首次打开需在「系统设置 → 隐私与安全性」里放行。

### 开始使用

1. 完成本机 Codex / Claude Code CLI 登录；要看 Google 额度，在这台 Mac 上打开 Antigravity 登录一次（之后不开 Antigravity 也能读到额度）。
2. 右键菜单栏图标打开设置，开启需要的平台。
3. 左键查看面板；按需配置手机查看、通知和云同步。

完整功能介绍见 [首发说明](docs/RELEASE-1.0.0.md)。

## 数据与隐私

所有凭证只在本机主进程中使用，不会写入项目、不会传给界面层，也不会上传到云同步服务。

### 数据来源

- **Codex 用量**：读取本机 `~/.codex/auth.json` 的登录凭证，只读请求 `chatgpt.com/backend-api/wham/usage` 与 `wham/rate-limit-reset-credits`。窗口按 `limit_window_seconds` 归类；只返回周窗口时，5 小时卡显示「无限制 ∞」。
- **Codex Token 活动**：离线统计 `~/.codex/sessions` 与 `~/.codex/archived_sessions` 里的 `token_count` 事件（覆盖 CLI / VS Code / 桌面版），排除子代理日志中继承的父任务历史。Codex 压缩成 `.jsonl.zst` 的闲置会话也会读取（分块边读边解压，解析结果缓存在本机）。
- **Claude 用量**：读取 Claude Code CLI 的登录凭证（钥匙串 `Claude Code-credentials` 或 `~/.claude/.credentials.json`），请求 `api.anthropic.com/api/oauth/usage`。令牌临近过期或返回 401 时刷新一次，并把新令牌写回原来的凭证来源。官方请求失败时保留上一次结果并显示错误，不用本地记录推算额度。
- **Claude Token 活动**：离线统计 `~/.claude/projects` 里的会话记录，以及 Claude 桌面端 Cowork 模式的会话记录（`~/Library/Application Support/Claude/local-agent-mode-sessions/` 下各会话的 `.claude/projects`，3.0.2 起）。续接会话时 Claude 抄进新文件的旧记录不重复计数（3.0.3 起补扫历史时也跨文件去重）。
- **云端入口（对话、Cowork 等，估算）**：对话、Cowork 这些在云端跑的入口本机没有记录。官方用量接口给出本周各入口（Claude Code、对话、Cowork…）各占周额度多少（`seven_day_breakdown`）。Glaudex 每次读到时记下 Claude Code 以外各入口合起来的点数涨了多少，按本机 Claude Code 这一周「每点多少 token、多少美元」折算，记在当天，合成一项「对话 · Cowork」、不分型号，存在本机 `cowork-estimate.json`。本机 Cowork 只从官方 Cowork 一行扣重。尚无换算依据时，活动页先显示记下的周额度点数。各入口份额取整，小幅用量可能要等下次读数超出舍入误差才反映在图上。3.0.2–3.0.7 只算了 Cowork 一行，对话从 3.0.8 装上的那一周起才有记录。
- **Google（Antigravity）额度**：
  - Antigravity 运行时会在本机起一个语言服务，并把端口和本机鉴权令牌写在 `~/.gemini/antigravity/daemon/` 里。应用读这个文件，向 `127.0.0.1` 上的这个服务请求额度汇总（`RetrieveUserQuotaSummary`）和套餐名（`GetUserStatus`）。
  - Antigravity 没开、本机服务读不到或需要补查付费套餐时：读取 Antigravity 存在 macOS 钥匙串里的登录信息（服务名 `gemini`、账户 `antigravity`），向 `oauth2.googleapis.com` 换一个短期访问令牌，再只读请求 `daily-cloudcode-pa.googleapis.com` 的 `v1internal:retrieveUserQuotaSummary`（额度）和 `v1internal:loadCodeAssist`（套餐名）。换令牌用的客户端标识是运行时从本机安装的 Antigravity 程序里读出来的，源码里不含任何密钥。
  - 所有令牌只在内存里使用，不写进任何文件，也不改动 Antigravity 的钥匙串条目；返回内容里的账号邮箱和姓名既不使用也不保存。两条路都读不到时提示「Antigravity 没在运行」，面板保留上一次读到的额度。
- **Google（Antigravity）Token 活动**：离线读取 `~/.gemini/antigravity/conversations` 里的会话库（SQLite，先复制到临时目录再读，不改动原文件），按每次回复去重，统计输入、缓存读写和输出。在 Antigravity 里用的 Claude / GPT 型号一起统计，有公开价格的照常折算；Gemini 型号目前不在价格表里，费用显示「未定价」，缓存命中率也不分色。
- **按天存档**：近 30 天每次刷新都从日志重新统计；更早的日子从本机 `token-daily.json` 读取（最多保留 800 天），等价费用按当前价格表重新计算。3.0.2 起存档按会话来源分别记账：某个日志被删掉，当天已经统计的用量照样保留，别的会话照常累加；读过哪些日志也记在存档里，迟到的旧日志下次补进来。
- **型号配色**：每个型号分到的颜色记在本机 `model-colors.json`，只有型号名和颜色编号，不含用量。
- **雷达**（只有 GPT）：智力页读 `codexradar.com/data/codex-four-task-results.json`（四题众测正式分榜，满分 150），额度页读 `codexradar.com/current.json`。界面保留来源标注。Claude 的雷达站已停更，3.0.0 起不再请求。
- **重置页**：GPT 的重置卡来自 `wham/rate-limit-reset-credits`，Claude 的来自官方用量接口；Google 的重置卡接口还没开放，先显示「暂未开放」。各额度窗口的重置时刻和用量页是同一份数据。手动卡另存于本机设置，启用手机或加密同步后会同步张数和到期时间。
- **Kimi Code**：`api.kimi.com/coding/v1/usages`（Coding Plan 专用 Key）。
- **GLM Coding Plan**：`open.bigmodel.cn/api/monitor/usage/quota/limit`（国际站 `api.z.ai` 同路径，自动探测）。
- **Qwen Coding Plan**：官方暂无额度查询接口，开启后只显示说明。
- **价格表**：每天从 LiteLLM 的公开价格表（`raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`）取一次，缓存在本机 `model-prices.json`，取不到时用内置价格。可在设置里关闭。
- **新版本检查**：每 12 小时请求一次 `api.github.com/repos/WZR0821/Glaudex/releases/latest`，只读取最新版本号和下载页地址。可在设置里关闭。

Kimi / GLM 的 API Key 存在 macOS 钥匙串（服务名 `Codex Menu Meter API Key`，改名后沿用旧名字，免得读不到已存的 Key；旧版本存在设置文件里的 Key，升级后首次启动时会自动搬进钥匙串），也可用环境变量 `KIMI_API_KEY`、`GLM_API_KEY` / `ZHIPU_API_KEY` 提供。额度曲线的采样存在本机 `usage-history.json`，保留 30 天。

### 加密云同步

Mac 生成 256 位主密钥，用 HKDF-SHA256 派生出 AES-GCM 加密密钥和服务鉴权令牌。主密钥只存于 macOS 钥匙串和已配对手机的 IndexedDB；配对链接把密钥放在 URL fragment 里，浏览器读取后立即清除。同步服务（Cloudflare Worker + Durable Object）只收到鉴权令牌和密文，读不到任何用量数据。

部署自己的同步服务：

```bash
npx wrangler login
npm run sync:deploy
```

然后在设置的「加密云同步」里填入你的 Worker 地址（也可以用环境变量 `CMM_SYNC_SERVER_URL`）。公开版本不内置同步服务器地址，新用户需要自行部署和配置；升级会保留已保存的本机地址与配对。

## 开发与构建

运行环境：

- macOS（Intel 与 Apple Silicon 均可）
- Node.js 与 npm；Electron 43 由 `npm ci` 安装
- 编译 Touch Bar 助手需要 Xcode 或命令行工具里的 Swift 编译器

从源码运行与打包：

```bash
npm ci
npm run build:native   # 编译 Touch Bar 助手和双架构 AppKit 悬浮窗模块
npm start
```

```bash
npm run build:mac                  # 本机架构，输出 .app 目录（dist/mac*）
npm run build:intel-dmg            # Intel DMG
npm run build:apple-silicon-dmg    # Apple Silicon DMG
```

测试：

```bash
npm run lint
npm test
npm run qa:render     # 面板视觉 QA 截图
npm run qa:settings   # 设置窗口视觉 QA
npm run qa:panel      # 真正的 Electron / AppKit 窗口属性、重复开关与取消恢复检查
bash scripts/smoke-test.sh "dist/mac/Glaudex.app"            # 冒烟测试：用单独的数据目录启动打包好的应用
node scripts/make-demo-state.js > /tmp/cmm-demo.json         # 生成截图用的合成演示数据
```

推送到 GitHub 后，GitHub Actions 会在 Ubuntu 上跑语法检查和单元测试，再在 macOS 上打包 Apple Silicon 版应用并跑冒烟测试（见 `.github/workflows/ci.yml`）。

本地验证云同步 Worker 与完整配对链路：

```bash
npm run sync:dev -- --port 8787 --local
npm run qa:cloud
```

维护细节见 [DEVELOPMENT_MAINTENANCE.md](DEVELOPMENT_MAINTENANCE.md)。

## 项目结构

| 目录 | 用途 |
|---|---|
| `src/` | Electron 主进程、面板、设置页 |
| `src/mobile/` | 手机端页面（本地服务与云同步共用） |
| `native/` | Touch Bar 助手（Swift）与悬浮窗模块（Objective-C++ / Node-API） |
| `cloud/` | 云同步 Worker 与 Durable Object |
| `scripts/` | 打包、冒烟测试与视觉 QA 脚本 |
| `.github/workflows/` | GitHub Actions：语法检查、单元测试、打包与冒烟测试 |
| `test/` | 单元测试 |
| `docs/` | 发布记录、开发时间线、图标来源和截图 |

版本号在 `package.json` 里维护。

## 版本记录

- **3.2.0**　显示 Codex 和 Google 的套餐，改进对话 · Cowork 估算，支持手动重置卡、手机图表点选，调整桌面与手机动效。[发布记录](docs/RELEASE-3.2.0.md)
- **3.1.1**（本地版本，并入 3.2.0）：额度明细里「额度去向」把官方的对话 · Cowork 单列一行，本机项目只分 Claude Code 那一部分（以前三行合起来等于整个周已用，把对话的份额也摊给了项目）；「各入口用量」把对话、Cowork 等 Claude Code 以外的入口合成一行。[记录](docs/RELEASE-3.1.1.md)
- **3.1.0**：修复 Claude Chat 与本机 Cowork 的扣重、延迟采样和无本机日志时的显示，桌面与手机版同步。[发布记录](docs/RELEASE-3.1.0.md)
- **3.0.8**（本地版本，并入 3.1.0）：云端用量改成对话、Cowork 等 Claude Code 以外的入口全算（以前只算 Cowork 一行，对话里的用量不显示）；合成一项「对话 · Cowork」，不再分 Fable / Opus；本机日志的快照过旧时先重扫再记。[发布记录](docs/RELEASE-3.0.8.md)
- **3.0.7**（没有单独发布，并入 3.0.8）：额度采样另记官方的一位小数；只有整数时按整数跳变重建每天的涨幅。按天分 Fable / Opus 的部分已被 3.0.8 取代。[当时的记录](docs/RELEASE-3.0.7.md)
- **3.0.6**：周中用了重置卡（周额度同一周里归零、重置时间不变）以后 Cowork 照样记：从额度采样认出归零，之后从 0 记起、本机用量从归零时算起，补记跨天时按各天云端用量摊回；Cowork 的 Fable / Opus 改成按天分，每周 Opus 总数不变、只分给周额度涨了而 Fable 周限额没跟着涨的日子。[发布记录](docs/RELEASE-3.0.6.md)
- **3.0.5**：切换平台或 7 天 / 30 天时面板不再变高（Token 活动那一格只按 30 天格子的高度排，型号多时图例收紧或在栏内滚动）；Cowork 的名称去掉「云端·估算」，改在展开的统计详情里注明是估算；云端 Cowork 估算在本机日志读完前不记、按份额的取整误差判断是否全是 Fable、云端的 Fable 先算给 Cowork、Opus 只算超出误差的部分、本周按最新占比整周一起分；Claude 历史去重重读要整轮读全才算完成；3.0.2 翻倍的分档记录再读到时修回来。[发布记录](docs/RELEASE-3.0.5.md)
- **3.0.4**：7 天直方图的型号图例改成竖排在柱区右边（和额度曲线一样、左边缘对齐），Token 活动区域调高 20px，柱子约高一倍；长型号名折行，Cowork 的「云端·估算」写成第二行小字。手机页面 414 宽及以上同样排，更窄的手机图例仍在上面。[发布记录](docs/RELEASE-3.0.4.md)
- **3.0.3**：云端 Cowork 的估算按 Fable / Opus 分开换算（3.0.2 按 Opus 的比例算，Fable 的 token 高估好几倍）；30 天视图的型号颜色和 7 天一致；设置改成两级展开、默认一屏放完；修了价格表新增分档时当天用量翻倍、Claude 历史跨文件重复计数、设置保存失败后重试写回旧值、改名迁移先于单实例检查、GPT 额度沿用上一周期数字等问题。[发布记录](docs/RELEASE-3.0.3.md)
- **3.0.2**：维护版本，按 3.0.1 的审查修复手册修了 14 处：Claude Cowork 的用量计入统计；每日存档改成按会话来源记账（删掉的日志用量保留、新会话正常累加、迟到的旧日志能补进来，升级时自动转换并留备份）；从 Codex Menu Meter 迁移可以中断后继续；额度百分比读不到时不再当成 0%；费用显示前不再四舍五入，分档计价改了价格后历史照新价重算；连续改设置不再互相改回、保存失败可重试；手机快照保留全部型号名、小屏额度曲线收成按钮；30 天格子并列排名、标月份、可键盘操作；额度「明细」入口常显；GPT 重置页标官方来源。[发布记录](docs/RELEASE-3.0.2.md)
- **3.0.1**：7 天直方图按「家族色系」配色：各家最强的型号用代表色，其他型号用这一家颜色的深浅，每个型号的颜色分好就不再变，三个面板里同一型号同色、型号之间不重复；柱子每段改成小圆角、段间稍微拉开；Google 重置页最上面改成重置卡（接口还没开放，写「暂未开放」），去掉 AI 点数。[发布记录](docs/RELEASE-3.0.1.md)
- **3.0.0**：**改名 Glaudex**（原名 Codex Menu Meter，仓库也改名为 `WZR0821/Glaudex`），升级时自动搬运旧数据目录；页签改成「用量 / 重置 / 雷达」，重置页 GPT、Claude、Google 都有（Google 显示四个额度窗口的重置时间和 AI 点数），雷达只剩 GPT；7 天直方图每个型号一种颜色、图例写全名不截断、去掉「其他」，各家最强型号用代表色；30 天格子按排名分五档深浅；额度曲线图例移到右边、折线图变窄。手机页面同步改了前三项。[发布记录](docs/RELEASE-3.0.0.md)
- **2.2.0**：**Google Antigravity 支持加强**（由 Gemini Neon + Claude Opus 5.5 完成）：Antigravity 关着也能在后台读额度；额度卡在 Antigravity 和 GPT/Claude 两组之间一键切换（Claude 的一周卡同样可切到 Fable），切换后明细和额度去向只算对应型号；Antigravity 里用的 Claude / GPT 型号计入 Token 活动，删掉或重来的对话不再抹掉当天存档；Touch Bar 改为三栏；额度曲线最多四条线、不再断断续续，按小时分布标出两组的 5 小时窗口。发布前修了手机页面切换按钮点了报错、切到 Fable 后额度去向算错等多处问题。[发布记录](docs/RELEASE-2.2.0.md)
- **2.1.0**：**新增 Google Antigravity 支持**：额度（Gemini 一周，Claude/GPT 组的 5 小时和一周）、重置倒计时、额度曲线、Token 活动（7 天 / 30 天 / 1 年 / 周报）、提醒、Touch Bar 和手机页面都和 GPT / Claude 一样，数据只从本机读取；面板默认三栏 GPT、Claude、Google，主题色分别为蓝、橙、绿，菜单栏简写 `GA`。另修了手机页面的五个问题：并入专项额度后「偏快」标记被挤没、英文和日文下 Token 活动标题被截断、换了访问密钥后只显示离线、型号名和金额写法与桌面不一致、页面标题不跟语言变。[发布记录](docs/RELEASE-2.1.0.md)
- **2.0.0**：Codex 压缩会话计入统计；用量按天存档，新增 1 年折线、周报和环比，单日明细加按小时分布和 5 小时窗口；新增本周额度去向、重置卡到期提醒、周额度重置前提醒、新版本提示、LiteLLM 价格表自动更新和复制诊断信息；Kimi / GLM 的 API Key 改存钥匙串；缓存命中率改为 97% / 93% 分色；明细按钮悬停才显示，展开明细后面板宽度不变，GPT 和 Claude 一样高。[发布记录](docs/RELEASE-2.0.0.md)
- **1.1.1**：进度条加粗到和 Claude「一周」卡的双道条一样；5 小时卡和一周卡的明细由一个按钮一起展开；7 天 / 30 天切换加动效，直方图柱子去圆角并加高。[发布记录](docs/RELEASE-1.1.1.md)
- **1.1.0**：Token 活动新增 7 天 / 30 天切换，7 天为按模型分色的直方图；Claude 的 Fable 周限额并进「一周」卡。[发布记录](docs/RELEASE-1.1.0.md)
- **1.0.1**：修复全屏应用遮挡用量面板的问题。[发布记录](docs/RELEASE-1.0.1.md)
- **1.0.0**：首次公开发布。[首发说明](docs/RELEASE-1.0.0.md)
- **0.8.3 – 1.0.0 的开发历史**：已根据确认的本机快照补录 **2026 年 7 月 20 日至 11 月 17 日**的开发历史，共 **26 条提交、22 个版本**。日期采用日本时间，每条提交注明历史补录来源。详见 [开发时间线](docs/DEVELOPMENT-HISTORY.md) 与 [历史提交](https://github.com/WZR0821/Glaudex/commits/history/v1.0.0-20261117-225656/)。

安装包见 [Releases](https://github.com/WZR0821/Glaudex/releases)。

## 已知限制

- 安装包是 ad-hoc 签名，没有经过 Apple 公证。
- Qwen Coding Plan 官方暂无额度查询接口，只显示说明；Kimi / GLM 不提供本地 Token 活动和模型 IQ。
- 公开版本不内置同步服务器地址，云同步需要自行部署。
- 1 年视图和周报只能统计本机还留着的日志，在别的电脑上用的、或已经删掉的会话补不回来。额度去向按本机日志的 API 等价费用估算，不含网页版和其他设备上的用量。周报里的周额度最低点和单日的 5 小时窗口来自应用开着时的额度采样，应用没开的时段没有记录。
- Google（Antigravity）读的是 Antigravity 本机的内部接口、Google 的内部额度接口和会话库格式，都没有官方文档，Antigravity 或 Google 调整后可能读不到。免费档（Starter）和付费档（Google AI Pro）的真实数据都验证过。Antigravity 里删掉或重来的对话，用量记录会被 Antigravity 一起删掉，应用存档之前就被删的部分补不回来。Google 和 Claude 没有模型雷达。
- 「跟随前台应用」不识别 Terminal / iTerm 内的具体标签页。
- Apple Silicon 实机与多显示器组合还没有实机验证；真实手机 Safari、Touch Bar 硬件和开机启动没有做完整的实机回归。
- 外部用量接口与雷达服务的可用性取决于对应服务。

## 许可与致谢

Glaudex（原名 Codex Menu Meter）自身的代码以 [MIT 许可证](LICENSE) 开源。本项目为独立第三方工具，与 OpenAI、Anthropic、Google 无隶属关系。图标融合 Codex 终端与 Claude 星芒元素，由内置图像生成工具制作，见 [图标来源](docs/ICON.md)。
