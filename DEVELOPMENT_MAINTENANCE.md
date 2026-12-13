# Glaudex 开发维护手册（原名 Codex Menu Meter）

## 1. 文档信息

- 当前基线版本：`3.2.0`
- 应用名称：Glaudex（3.0.0 起；之前叫 Codex Menu Meter，GitHub 仓库从 `WZR0821/Codex-Menu-Meter` 改名为 `WZR0821/Glaudex`）
- Bundle ID：`local.glaudex`（3.0.0 之前是 `local.codex-menu-meter`）
- 技术栈：Electron 43、Node.js、原生 Swift Touch Bar helper、Objective-C++ 面板窗口模块（Node-API）
- 支持架构：Intel (`x86_64`) 与 Apple Silicon (`arm64`)
- 当前开发机：Intel Mac，macOS 26
- 项目目录：仓库根目录（下文命令都在这里执行）
- 已安装应用：`/Applications/Glaudex.app`

本手册用于后续开发、排错、打包和跨窗口交接。任何新任务开始前，建议先阅读
`NEW_SESSION_HANDOFF.md`，再按本手册的检查清单确认环境。

## 2. 快速开始

```bash
npm ci
npm run lint
npm test
npm start
```

开发运行前建议退出已安装的 Glaudex，避免两个实例同时占用菜单栏、
Touch Bar 和手机端口：

```bash
osascript -e 'tell application "Glaudex" to quit'
```

需要保留已安装版本继续运行时，可给开发实例使用独立数据目录，并暂时关闭
Touch Bar helper：

```bash
CMM_USER_DATA_DIR=/tmp/cmm-dev-data CMM_DISABLE_TOUCHBAR=1 npm start
```

这样启动没有全局点击和前台应用事件（两者都由 helper 发出）：点面板外部只能靠失焦收起，前台自动切换也不会
触发。测这两项时要开着 helper。

## 3. 项目目录

| 路径 | 用途 |
| --- | --- |
| `src/main.js` | Electron 主进程、托盘、窗口、数据抓取、设置、Touch Bar、手机服务 |
| `src/index.html` | 桌面面板结构 |
| `src/renderer.js` | 桌面面板渲染、切换、动效和交互 |
| `src/styles.css` | 桌面面板基础样式 |
| `src/apple.css` | 桌面面板的 Apple 外观层：最后加载，覆盖配色、字体、圆角和控件，含深色 |
| `src/theme.js` | 桌面面板和设置窗口的深浅色切换 |
| `src/settings.*` | 设置窗口结构、样式和行为；`settings-apple.css` 是设置窗口的 Apple 外观层 |
| `src/mobile/*` | 手机端 PWA 页面、样式（`app.css`）和渲染；文案在 `mobile.js` 的 `TEXT`，不读 `i18n.js` |
| `src/mobile/cards.js`、`token-week.js`、`usage-pace.js` | 桌面面板也加载：Token 活动卡（7 天柱状图、1 年折线、周报、单日按小时分布）和额度去向、直方图分段、用量节奏 |
| `src/mobile/minimal.css`、`light.css` | 桌面在用：`minimal.css` 只有面板加载，`light.css` 面板和设置窗口都加载；手机页面不用 |
| `src/mobile-server.js` | 只读手机端 HTTP/SSE 服务、鉴权和数据脱敏 |
| `cloud/*` | 端到端加密快照 Worker、Durable Object 与 Wrangler 配置 |
| `src/provider-config.js` | GPT、Claude、Google（Antigravity）、Kimi、GLM、Qwen 的统一配置；`defaultEnabled` 的平台在设置里没选过时默认开启 |
| `src/foreground-provider.js` | 前台应用识别和手动覆盖状态机 |
| `src/panel-window.js`、`native/panel-window.mm` | 面板窗口的呈现和全屏空间属性，原生部分编译成 `native/panel-window.node`（第 8 节） |
| `src/claude-credentials.js`、`src/claude-usage.js` | Claude 凭据判断、官方额度接口返回值解析 |
| `src/codex-four-results.js` | Codex 雷达智力页（四题众测榜）解析 |
| `src/model-catalog.js` | Codex 型号目录合并和型号版本排序 |
| `src/service-status.js` | 官方状态页解析，只看和本应用相关的组件 |
| `src/push-webhook.js` | 提醒推送的请求格式（Bark、ntfy、通用 JSON） |
| `src/activity-windows.js` | 5 小时/周周期 Token 汇总及滚动窗口降级 |
| `src/codex-token-activity.js` | Codex rollout token 事件解析 |
| `src/claude-token-activity.js` | Claude 会话记录解析、去重键和 token 口径 |
| `src/antigravity.js` | Google（Antigravity）：本机语言服务的额度读取与卡片映射、会话库（SQLite + protobuf）的 Token 解析（2.1.0，第 6.7 节） |
| `src/transcript-reader.js` | 大型会话文件的增量读取和缓存，含 `.jsonl.zst` 解压 |
| `src/daily-store.js` | 按天存档 `token-daily.json`（2.0.0） |
| `src/usage-recap.js` | 周报（上一个完整的自然周）和 5 小时窗口的纯计算，主进程调用（2.0.0） |
| `src/model-pricing.js` | 内置价格、LiteLLM 价格表筛选和费用计算（2.0.0） |
| `src/i18n.js` | 桌面面板和设置窗口的中文、English、日本語文案 |
| `src/preload.js` | 受限 IPC 接口 |
| `native/touchbar-helper.swift` | Touch Bar 原生实现，以及全局点击和前台应用事件监听 |
| `native/touchbar-helper` | 已编译的双架构 helper |
| `scripts/build-*.sh` | Touch Bar helper、面板原生模块、Intel/Apple Silicon DMG 构建；`build-icons.sh` 生成图标 |
| `scripts/after-pack.js` | electron-builder 打包后的处理 |
| `scripts/qa-*.js` | 桌面、手机、设置窗口截图 QA，云同步端到端（`qa-cloud-sync.js`），面板窗口原生属性检查（`qa-panel-window.js`） |
| `scripts/smoke-test.sh` | 打包后的冒烟测试（2.0.0，第 13.1 节） |
| `scripts/make-demo-state.js` | 生成 README 截图用的合成演示数据（2.0.0） |
| `scripts/create-handoff-zip.sh` | 生成开发交接包（`npm run package:handoff`） |
| `.github/workflows/ci.yml` | GitHub Actions（2.0.0，第 13.1 节） |
| `docs/` | 各版发布说明、开发历史、README 截图 |
| `test/*` | Node 单元测试与 QA 固定状态 |
| `assets/icon.icns` | 应用图标 |
| `package.json` | 版本、脚本和 electron-builder 配置 |

`node_modules`、`dist` 和 `backups` 都不是源码。它们体积很大，不能放进开发交接包。

## 4. 运行时架构

主要数据流如下：

```text
Codex/Claude 本机凭证与会话文件
             |
             v
      Electron 主进程 main.js
       |        |         |
       |        |         +--> 手机 HTTP/SSE 服务
       |        |         +--> AES-GCM 密文 --> Cloudflare Worker
       |        +------------> touchbar-state.json
       |                           |
       v                           v
  桌面面板 renderer.js      Swift Touch Bar helper
       |
       +--> 菜单栏标题、设置窗口、系统通知
```

主进程是唯一可以接触凭证和本机记录的部分。渲染进程、手机端和 Touch Bar 只接收
已经整理、脱敏后的显示数据。

## 5. 核心状态与刷新周期

`src/main.js` 中的 `state` 是桌面、菜单栏、Touch Bar 和手机端的共同状态源。
设置变化通过 `saveSettings()` 同步到 `state`，然后调用：

- `updateTrayTitle()`：更新菜单栏标题。
- `sendState()`：把 24ms 内的多次变化合并成一次（`SEND_STATE_COALESCE_MS`），由 `flushState()` 一起写 Touch Bar
  状态文件（`queueTouchBarStateWrite()`）、排队推送云同步、向已认证的手机 SSE 客户端广播脱敏状态，并更新桌面面板。
- `sendSettings()`：把设置推给设置窗口。

数据刷新完成后也走 `sendState()`，所以面板、Touch Bar、手机和云同步拿到的是同一份状态。

当前刷新周期：

| 数据 | 周期 |
| --- | --- |
| Codex 额度 | 120 秒 |
| Claude 额度 | 5 分钟 |
| Kimi/GLM 等额外平台 | 5 分钟 |
| Codex/Claude 雷达 | 5 分钟 |
| Token 活动 | 5 分钟 |
| 服务状态页 | 5 分钟 |
| Codex 型号目录（读本机文件） | 60 秒 |
| Claude 断连时检查本机凭据（不联网） | 8 秒 |
| 云同步（开着时；内容没变也至少每 5 分钟上传一次，当作心跳） | 5 分钟 |
| 价格表 | 24 小时，失败 3 小时后重试 |
| 新版本检查 | 12 小时，失败 1 小时后重试 |
| Touch Bar 本地状态读取 | 0.5 秒 |

另有几次补刷：最早的一个额度重置时间过后 20 秒，刷新那个平台（接口要十几秒才切到新窗口）；Mac 唤醒或解锁后
等 4 秒全部刷新一遍，30 秒后再重试失败的额度。接口回 429 时按 `retry-after` 退避，没给就至少等 10 分钟，最长
1 小时。

不要在渲染循环、鼠标移动或窗口跟随逻辑中增加网络请求或全量会话扫描。

## 6. 数据来源

### 6.1 Codex/GPT

- 凭证：`~/.codex/auth.json`
- 额度接口：
  - `https://chatgpt.com/backend-api/wham/usage`
  - `https://chatgpt.com/backend-api/wham/rate-limit-reset-credits`
- 雷达：
  - 智力页：`https://codexradar.com/data/codex-four-task-results.json`（`src/codex-four-results.js`；四题都判完才有总分，带 ETag，原站 304 回应不带 ETag，读取器只在 200 时更新）
  - 额度页：`https://codexradar.com/current.json`
  - 2026-11-20 前智力页读的 RadarBench（`radar-bench-binding.json` + `/api/radar-bench-score`）在原站返回 502，已停用，`src/radar-bench.js` 已删
- 型号目录：`~/.codex/models_cache.json`（`src/model-catalog.js`；雷达智力页和 Touch Bar 的型号列表据此补上雷达还没收录的型号）
- 服务状态：`https://status.openai.com/api/v2/summary.json`（`src/service-status.js`，只看 Codex、Responses、Login 组件）
- Token：
  - `~/.codex/sessions`
  - `~/.codex/archived_sessions`

两个目录里的 `.jsonl` 和 `.jsonl.zst` 都读（2.0.0 起）。Codex 会把闲置一段时间的会话压成 zstd、删掉原文件，
1.1.1 及以前不读压缩文件，开发者本机近 30 天的 Codex 用量少算了约八成。压缩文件由 `src/transcript-reader.js`
用 Node 自带的 zstd 分块边读边解压，不会整个读进内存。压缩文件不会再变，解析出的、落在统计窗口内的记录存进
`codex-archive-cache.json`，下次启动不用再解压；改了 Codex 记录的解析口径时，把 `CODEX_ARCHIVE_CACHE_VERSION`
加 1，旧缓存就会作废。

Token 活动读取 `token_count` 事件，并排除子代理继承的父任务历史。主数字只用本机
精确 token，本机没有记录时也不用后台百分比代替，不能把百分比伪装成 token 数量。
缓存命中率为 `cached_input_tokens / input_tokens`，必须保留每日的
`inputTokens` 和 `cachedInputTokens`；缺少输入数据时显示 `--`，不得显示为 0%。
着色分界为：`≥97%` 绿色，`93–97%` 黄色，`<93%` 红色（2.0.0 起；此前是 99 / 95）；无数据保持中性灰。判色必须
基于四舍五入到一位小数后的显示值，避免出现「显示 97.0% 却是黄色」。分界写在三处，要一起改：
`src/renderer.js`、`src/mobile/mobile.js`、`src/mobile/cards.js` 的 `cacheHitTone`，说明文字在
`src/i18n.js` 和 `src/mobile/mobile.js` 的 `cacheHitHint`。

会话数以 `session_meta.payload.session_id` 计。子代理有各自的 rollout 文件，但
`session_id` 指向父线程，所以子代理会并入发起它的会话，与 Claude 侧
`record.sessionId` 的口径一致；只有解析不出 id 时才回退到文件名。

额度卡下方的 Token 汇总由 `src/activity-windows.js` 生成。官方额度返回有效
`resetAt` 时，必须按当前 5 小时/7 天额度周期边界统计；缺少重置时间时才降级为
滚动 5 小时/7 天。这里的总量、读写量和缓存命中率都来自相同的一组本地会话记录。

### 6.2 Claude Code

- 凭证：
  - `~/.claude/.credentials.json`
  - 钥匙串服务 `Claude Code-credentials`
- 额度接口：`https://api.anthropic.com/api/oauth/usage?cedar_ember=1`
- 套餐：`https://api.anthropic.com/api/oauth/profile`（钥匙串里的 `subscriptionType` 只在登录时写一次，升降级后
  不变，所以以这个接口为准；读不到时沿用上次结果，从没读到过才用钥匙串里的值）
- 刷新 token：`https://platform.claude.com/v1/oauth/token`
- 雷达：`https://claudecoderadar.com/data/claude-code-radar.json`（原站已改作他用，取不到时界面按中性状态处理，
  错误码 `radar-source-unavailable`）
- 服务状态：`https://status.claude.com/api/v2/summary.json`（只看 Claude Code、Claude API 组件）
- Token：`~/.claude/projects`，以及 Claude 桌面端 Cowork 模式的
  `~/Library/Application Support/Claude/local-agent-mode-sessions/<账号>/<组织>/local_<会话>/.claude/projects/*/*.jsonl`
  （3.0.2 起，`listCoworkProjectDirs`；`skills-plugin` 目录不读；项目名统一记成「Cowork」）。续接 / fork 会话时 Claude
  把旧记录抄进新文件：记录时间比文件创建时间早 5 秒以上的算抄来的（`labelClaudeEntries` 的 `copied`），不进存档；
  现扫视图里按 `message.id:requestId` 去重，文件按创建时间排序。

Claude OAuth 失效（401）时允许刷新一次，并写回原凭证来源；刷新后仍是 401，再换另一份凭据（文件和钥匙串里
不同的那份）试一次。凭据失效或缺失时面板显示「重新连接」卡片（第 16 节）。官方额度失败时保留最近一次
精确结果，不使用本地 token 推算百分比。

`cedar_ember=1` 让额度接口顺带返回重置卡。接口按客户端类型放行，本应用拿到的是 `eligible: false`、
`ineligible_reason: "surface"`，界面显示「官方未提供」。不要改 User-Agent 冒充 Claude CLI 去取，
也不调用兑换重置卡的接口，应用只读。

### 6.3 其他平台

- Kimi Code：`https://api.kimi.com/coding/v1/usages`，返回 404 时改试 `/usage`
- GLM：`https://open.bigmodel.cn/api/monitor/usage/quota/limit`，并自动尝试国际站
- Qwen：当前无官方额度查询接口，只显示说明

Kimi / GLM 的 API Key 存在 macOS 钥匙串（2.0.0 起），服务名 `Codex Menu Meter API Key`，账户名是平台 id
（`kimi`、`glm`），`settings.json` 里不再有 Key。1.x 存在 `settings.json` 里的 Key 由启动时的 `loadExtraApiKeys`
迁移：写进钥匙串成功后才从设置文件删掉，写不进去就留在原处照常使用。读取顺序是钥匙串、设置文件、环境变量
（见第 11 节）。设置页的 Key 输入框留空表示不修改，另有清除按钮。Key 不能进入源码、截图或交接包。

### 6.4 按天存档、1 年视图、周报和按小时分布（2.0.0）

- `src/daily-store.js` 把每天的用量存进 `token-daily.json`。每天按「模型 × 速度档 × 提示长度档」记 token 分量
  （未缓存输入、5 分钟缓存写、1 小时缓存写、缓存读、输出、请求数）和会话数，不记费用。费用每次按当前价格表
  重算，价格表更新后旧日子的费用也跟着变。最多保留 800 天（`DAILY_STORE_MAX_DAYS`）。
- 统计窗口（30 天）内的天每次由日志现算，同时写回存档；窗口之前的天只从存档取（`attachHistory`），最多给
  渲染层 366 天（`HISTORY_VIEW_DAYS`）。Claude Code 默认只留 30 天日志，30 天以前的 Claude 用量只能靠存档。
- 回填：启动约 20 秒后（`HISTORY_BACKFILL_DELAY_MS`），后台把窗口之前的全部旧日志读一遍，两个平台排队依次做，
  做完把该平台的 `backfilled` 记成 true，之后只增量更新。回填完成前 `history.status` 是 `pending`，完成后是
  `ready`；`coverageStart` 是存档里最早有记录的一天。开发者本机首次回填约 86 秒，主进程内存最高约 430 MB。
- 存档版本 `DAILY_STORE_VERSION` 变了（改了汇总口径）时，已存的天先保留，回填重跑一遍，能从日志重算的天以新算的为准。
- **3.0.2 起存档是 v2（按来源记账）**，细节见 6.9：每天按日志来源（`sourceKeyOf`，`codex:<会话 id>` / `claude:<文件路径>`
  的哈希）各记一份分量，同一来源取逐项最大值，日汇总由各来源相加；v1 的天整体作为基线 `lb` 保留。回填按文件记
  `scanned[来源] = {g: "大小:修改时间", c: 当时的窗口起点}`，只补扫没扫过、或变过且窗口起点挪过的文件；读失败
  不记账，`backfilled` 留 false（界面「待补全」），每 10 分钟再试（`HISTORY_RESCAN_MS`）。
- Token 活动的四种范围：7 天（按天的分色柱状图）、30 天（格子）、1 年、周报。本机记着的范围是发布前用过的
  `quarter`（90 天，发布前按用户要求删掉）时按 30 天显示。
- 1 年视图是 12 个自然月（本月算到今天），画成一条折线：平台主色、2px，下面一层很淡的面积；本地记录开始之前
  的月份不画线。每月一列透明的点击区，和柱状图的列同一套类名和 `data-bucket`，悬停出提示、点击选中；选中和悬停
  的月份在线上标一个圆点，悬停另画一条竖线，背后都不铺底色。最高的月份画在 84% 高（`LINE_TOP`）。
- 周报（`src/usage-recap.js` 的 `buildWeeklyReport`）：上一个完整的自然周（本地时区周一 0 点到本周一 0 点），
  主进程每次刷新 Token 活动时按本机会话记录现算（`attachRecap`），挂在 `activity.weeklyReport`：总量、读写、
  命中、费用、会话数、有用量的天数、最忙的一天和时段、前三个模型和项目（其余并成「其他 N 个」）、前一周的总量、
  这一周周额度采样里的最高已用百分比（即剩余最低点）。额度采样（`usageHistory`）只在应用开着时记，存 30 天。
  界面上五行（最忙的一天、模型、项目、额度最低、费用）平分 30 天格子区的高度，日期写在「统计详情」那一行。
- 单日按小时分布：`buildLocalActivity` 给近 30 天有用量的每一天记 `hours`（本地时间 24 个小时的 token）；没有
  记录的那天渲染层按全 0 画，每一天、两个平台这一块一样高。5 小时窗口（`fiveHourWindows`）从额度采样的
  `fiveReset` 还原：resetAt 相差 10 分钟以内算同一个窗口，落在窗口之外的旧采样不算，用量为 0 的窗口不要，
  起点取 resetAt 往前 5 小时。GPT 不限 5 小时额度时 `fiveHourUnlimited` 为 true，界面写「不限」。手机页的数据经
  `mobile-server.js` 脱敏后带上这三样（`hours`、`weeklyReport`、`fiveHourWindows` / `fiveHourUnlimited`）。
- 环比（`src/mobile/cards.js`）：近 N 天（含今天）和前 N 天比，周报和前一周比；只有 `coverageStart` 不晚于
  前一段的第一天、前一段有用量时才显示。1 年视图不比。

### 6.5 价格表与额度去向（2.0.0）

- 内置价格在 `src/model-pricing.js`。设置 `priceAutoUpdate` 打开时（默认），主进程每 24 小时从 LiteLLM 的公开
  价格表（`PRICE_TABLE_URL`）取一次，失败 3 小时后重试，带 ETag。只留 OpenAI / Anthropic 的 chat、responses
  型号（名字以 claude、gpt、o+数字、codex、chatgpt 开头），存进 `model-prices.json`。同一型号以在线价格为准，
  内置表里的快速档倍率和提示长度分档在在线价格缺这些字段时补上；在线表没有的型号用内置价格。关掉这项立即
  回到只用内置价格。设置页显示当前价格的来源、日期和型号数。
- 额度去向：`buildWindowsWithAttribution` 把本周额度周期内的本机用量按项目汇总，只给渲染层前 2 个项目
  （`ATTRIBUTION_PROJECTS`）和「其他 N 个」的合计。项目按会话的工作目录归并：子目录并入同一批记录里出现过的
  上级目录，主目录和 Documents、Desktop 这类容器目录不算项目。`src/mobile/cards.js` 按「项目费用 ÷ 本周总费用
  × 已用百分比」估算每个项目约占几个百分点；已用不到 1%（`ATTRIBUTION_MIN_USED`）或本周没有可计价的用量时，
  只显示一句说明。这是按本机日志的 API 等价费用折算的估算，不含网页版和其他设备。

### 6.6 提醒、新版本检查和诊断信息（2.0.0）

- 提醒都要设置里的通知总开关打开（`alertsActive`），提醒过的记录存在 `alert-state.json`。
- 重置卡到期（`creditExpiryAlerts`，默认开）：可用的重置卡（Claude 还包括 pending 状态的）到期前 72 小时和
  24 小时各提醒一次（`CREDIT_EXPIRY_LEADS_MS`）。
- 周额度重置前（`weeklyResetReminder`，默认开）：离周额度重置不到 12 小时、剩余不少于 20% 时，每个周期提醒一次
  （`WEEKLY_RESET_LEAD_MS`、`WEEKLY_RESET_MIN_REMAINING`）。
- 新版本检查（`updateCheckEnabled`，默认开）：启动 45 秒后查一次，之后每小时看是否到期；距上次检查满 12 小时
  （上次失败则 1 小时）才请求 GitHub Releases 的 latest 接口，带 ETag。只认 `x.y.z` 正式版，草稿和预发布不算。
  有新版本时每个版本只通知一次（`alert-state.json` 里的 `update.notifiedVersion`），不走推送 webhook，点通知打开
  Release 页面；应用不下载也不安装。设置页「更新」一栏可以立即检查。价格表和新版本检查共用这个每小时的定时器。
- 复制诊断信息：带版本、架构、系统、语言和外观、各开关状态、`DIAGNOSTIC_SLICES` 里各数据源的状态和报错、
  本机日志文件数、存档天数、价格表来源、Key 存在哪里（只写 keychain / file / none）。家目录换成 `~`，URL 参数里的
  token、key 等打码。不带用量数字、费用、Key、推送地址、手机访问密钥和云同步账号。新增数据源时要加进
  `DIAGNOSTIC_SLICES`，并确认它的报错文案里不会带出敏感内容。

### 6.7 Google（Antigravity，2.1.0）

界面名一律「Google」，菜单栏和 Touch Bar 简写 `GA`，主题色绿（GPT 蓝、Claude 橙）。面板默认三栏 GPT、Claude、Google：
`provider-config.js` 里 `claude`、`antigravity` 带 `defaultEnabled: true`，设置文件里没写过 `enabled` 就算开启。
Google 没有雷达，`renderer.js` 的 `hasRadar()` 只对 codex / claude 返回 true（桌面 `.panel.no-radar`、手机
`body[data-radar="off"]` 把切换藏起来）。

额度（`readAntigravityUsage`，2 分钟一次）：

- Antigravity 运行时在 `~/.gemini/antigravity/daemon/hub_<port>.json` 写下 pid、端口和 `csrfToken`，进程活着才用。
- 向 `127.0.0.1:<port>/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary` 发 Connect JSON 的 POST
  （头 `X-Codeium-Csrf-Token`、`Connect-Protocol-Version: 1`），`GetUserStatus` 只取 `userTier.name` 当套餐名，失败也不影响额度。
  `GetUserStatus` 的返回里有账号邮箱和姓名，不进状态；`csrfToken` 不落盘、不进诊断信息。
- 返回 `groups[].buckets[]`（`window` 为 `5h` / `weekly`，`remainingFraction`、`resetTime`）。proto3 省略 0：有 `resetTime`
  没 `remainingFraction` 表示用完；剩 1 且没 `resetTime` 表示还没开始计时（`inactive`）。
- 卡片映射：主组是 Gemini。「一周」卡默认是 Gemini 一周，别组的一周放在 `extraWindows`（`fold: 'week'`）；
  「5 小时」卡优先 Gemini 5h，没有就用别组的 5h。窗口对象带 `group`、`label`、`shortLabel`（手机窄屏用）、
  `fold` 和唯一键 `name`（一周是组名，5 小时是 `<组名> · 5h`，额度采样和提醒按它区分）。免费档（Starter）和付费档
  （Google AI Pro）都用真实数据验过。界面上 Gemini 组写「Antigravity」，Claude/GPT 组写「GPT/Claude」
  （`renderer.js` 的 `displayQuotaGroup`、`mobile.js` 的 `displayGroupName`、`main.js` 的 `antigravityGroupLabel`）。
- 本机有几个活着的 hub 时按写入时间从新到旧依次试（`findLanguageServers`）。
- 后台读取（2.2.0）：本机服务都读不到时，`readAntigravityUsageFromCloud` 用 `security find-generic-password -s gemini -a antigravity -w`
  读 Antigravity 存的登录信息（`go-keyring-base64:` 前缀的 JSON，`token.refresh_token` / `access_token` / `expiry`），
  向 `oauth2.googleapis.com/token` 换短期访问令牌，再请求 `daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary`
  （返回结构和本机服务一样）与 `v1internal:loadCodeAssist`（`paidTier` / `currentTier` 当套餐名）。
  - 换令牌要用 Antigravity 自己的「已安装应用」OAuth 客户端：`discoverOAuthClients` 运行时在
    `/Applications/Antigravity.app/Contents/Resources/bin/language_server` 里按正则找客户端 ID 和 `GOCSPX-` 密钥（分块读、按文件大小和
    修改时间缓存），逐对试，记住试通的那对。**不要把它们写进源码**（GitHub 推送保护会拦，也不该公开）。
  - 所有组合都被拒后，同一个刷新令牌 10 分钟内不再重试（`OAUTH_FAILURE_BACKOFF_MS`）。
  - 访问令牌只在内存里缓存（`cloudTokenCache`），不写盘、不写回钥匙串、不进状态和诊断信息。
  - 单元测试里传了自定义 `root` 而没传云端依赖时不会碰宿主机钥匙串（`allowCloudFallback`）。
- 两条路都读不到时报 `antigravity-not-running`，保留上一次的额度。

Token 活动（`createAntigravityActivityReader`，30 秒快照）：

- 读 `~/.gemini/antigravity/conversations/*.db`（SQLite）。为了不在原目录生成 `-shm` / `-wal`，先把 db 和 `-wal` 复制到
  临时目录，再用 Node 自带的 `node:sqlite` 打开副本；原文件只读不写，按文件签名缓存解析结果。
- `gen_metadata.data` 是 protobuf：1 chat_model、2 step_indices；ChatModelMetadata 的 4 usage、19 / 22 型号、20 custom_metadata
  （含 last_step_index）；ModelUsageStats 的 2 input（不含缓存）、3 output（含思考）、4 cache_write、5 cache_read、11 response_id
  （去重键 `ag:<responseId>`）。时间取 `steps.metadata` 的字段 1，工作目录取 `conversation_summaries.db` 的 `workspace_uris`。
  字段含义是对照真实数据推出来的，没有官方文档，Antigravity 升级后先跑 `test/antigravity.test.js` 和真实数据核对。
- 口径和 Claude 一致：总量 = 输入 + 缓存写 + 缓存读 + 输出，读写 = 输入 + 缓存写 + 输出，命中率 = 缓存读 / 全部输入。
  Gemini 型号不在价格表里，费用写「未定价」（额度去向显示 `attrUnpriced`），命中率不分色。
- `buildWindowsWithAttribution` 对 Antigravity 按窗口所属的组筛记录（`antigravityEntriesForGroup`：Gemini 组只算 Gemini 型号，
  Claude/GPT 合组算其余型号，单独的 Claude 组或 GPT 组只算这一家）。按天存档、1 年视图、周报、按小时分布和 5 小时窗口还原都走第 6.4 节的同一套代码。
- Antigravity 里删掉或回滚一段对话时，`gen_metadata` 里那段的用量会被一起删掉（11-29 实测：先用 Opus、再换 Gemini 重发同一句，
  Opus 那段的 gen_metadata 全没了，steps 表被重写）。所以按天存档按「型号 × 分档」取较大值合并（`daily-store.js` 的
  `mergeModelDayRecord`，加权值按 `WEIGHT_COEFFICIENTS` 各平台自己的系数重算），近 30 天的视图也用存档补回
  现扫少掉的型号（`main.js` 的 `mergeArchivedDaysIntoActivity`，只对 Antigravity）。

专项额度切换（2.2.0，桌面 `renderer.js`、手机 `mobile.js` 两份同样的逻辑）：

- Claude 的一周卡（Claude ↔ Fable 等专项周限额）和 Antigravity 的两张卡（Antigravity ↔ GPT/Claude）右上角是切换按钮
  （`buildQuotaCardOptions` / `buildMobileQuotaOptions`）。取代了 1.1.0–2.1.0 的「一周卡里第二道进度条」。
- 选择存在 localStorage（桌面 `cmm.quotaCardMode`，手机 `cmm.mobile.quotaCardMode`）：Claude 按 `claude:<卡>` 存选项 id，
  Antigravity 两张卡共用一个键、存分组名，两张卡各找同组的那一项；旧版存的 `primary` / `secondary` 照样认。
- 切过去后卡片明细和额度去向用主进程按窗口名算好的那份（`activity.windows.extras[<窗口名>]`，`extraActivityWindow`）：
  Antigravity 按分组筛型号，Claude 按名字里的型号家族（`claudeEntriesForScope`，Fable → 型号含 fable）。
  按入口划分的限额（OAuth 应用等）本机日志分不出来，不给数据，卡片就不显示本机明细。手机端由 `sanitizeExtraActivityWindows` 转发。
- 没显示的那一项剩余 ≤10% 时，按钮上有红点（`.quota-toggle-alert`）；卡片本身剩余 ≤10% 时照旧整张变红（`.critical`）。

Touch Bar（2.2.0）：Antigravity 固定三栏 `5h | 7d | GPT/Claude`（`buildAntigravityTouchBarUsage`），不翻页；Swift 端标签在
百分比和倒计时前截断（`drawTruncatedText`），栏宽小于 145pt 时收紧边距和字号。

额度曲线（2.2.0）：Antigravity 最多四条线（两组各 5h / 一周，`trendSeriesFor` / `miniTrendSeries`）；30 秒内完全相同的
采样（含重置时间）只记一次；近 24 小时视图超过 200 点时按 8 分钟桶压缩（`pace.compactSamples`）。按小时分布里，
另一组的 5 小时窗口带 `group` 和 `alt`，文字注明分组、色块换色（`cards.js` 的 `hoursHtml`）。

### 6.8 3.0.0 / 3.0.1：改名、三段页签、型号配色、Google 重置卡

- **改名 Glaudex**：`package.json` 的 `name` 是 `glaudex`、`build.productName` 是 `Glaudex`、`appId` 是 `local.glaudex`。
  数据目录跟着 `name` 走，所以 `main.js` 最前面的 `migrateLegacyUserData` 在第一次启动时把
  `~/Library/Application Support/codex-menu-meter` 搬到 `…/glaudex`（新目录里已有 `settings.json` 就不搬；旧版还开着、
  旧目录的 `SingletonLock` 指向活着的进程也不搬）；搬过之后若开了开机启动，就按新应用重新登记（`applySystemSettings`）。
  **钥匙串条目名有意不改**：`Codex Menu Meter Cloud Sync`、`Codex Menu Meter API Key` 改了就读不到已存的密钥。
  云同步 Worker 的名字（`cloud/wrangler.jsonc` 的 `name`）也没改：改了下次部署会变成另一个 Worker、换一个地址，已配对的手机就连不上。
- **页签「用量 / 重置 / 雷达」**：重置从雷达子页拆成顶层页签（桌面 `#resetPanel`，手机 `#resetView`）。
  `hasRadar` 只有 codex（Claude 雷达站已停更，主进程也不再调 `refreshClaudeRadar`），`hasReset` 是 codex / claude / antigravity，
  附加平台两者都没有。桌面页签栏三段 216pt、两段 156pt；手机滑块按可见按钮数摆（`syncViewThumb`）。
  Google 的重置页（3.0.1 起）：最上面和 GPT、Claude 一样是「重置卡」，Google 还没开放这个接口，`antigravity.js` 的 `resetCreditsOf`
  固定返回 `unavailableReason: 'not_released'`，界面写「暂未开放」（Antigravity 1.x 的额度接口 bucket 只有剩余比例、剩余量、重置时间，
  套餐信息里也没有重置卡；开放后在 `resetCreditsOf` 接上，字段照 Codex 的 `resetCredits` 归一）。3.0.0 在这个位置放过 Google One 的
  AI 点数（`availableCredits`），那不是重置卡，3.0.1 去掉了。下面是四个窗口的重置时间（`antigravityResetRows`，按 Antigravity 5h、一周、GPT/Claude 5h、一周排）。
- **7 天直方图配色**（3.0.1 起「家族色系」，用户从三个方案里选的方案 C；之前的按名字换算、莫兰迪调色板都被否了）：
  每个型号一个全局固定的颜色，所有面板里同一型号同一色、型号之间不重复。
  - **登记表** `src/model-colors.js`（存 `userData/model-colors.json`）：主进程在 `attachHistory` 里把这一家存档里和现扫到的型号都登记一遍
    （`attachModelColors`），型号名先过 `colorKey`（去掉日期和 `-high` 等思考档后缀，所以 Antigravity 的 `claude-opus-5-5-high`
    和 Claude 面板的 Opus 同色）。每家（gpt / claude / google）登记过的最强型号用代表色（`mains`，不占号）；其余型号发这一家最小的空号，
    发了不改、不回收；同一批新型号按近 30 天用量、最后使用日期、名字排先后。出现更强的新型号时它接过代表色，旧的那个改发一个号。
    认不出是哪家的（Kimi 等）归 `misc`（紫色系），没有代表色。整张表挂在三份活动数据的 `modelColors` 上（`mobile-server.js`
    的 `sanitizeModelColors` 转给手机），表变了会顺手换掉另外两家活动数据里的表。
  - **画图** `token-week.js` 的 `weekSeries(days, book)`：slot 是代表色 `gpt` / `claude` / `google`，或 `<家族>-<号>`（如 `claude-0`）；
    同一 colorKey 的几个原始名字并成图例里的一项。登记表里没有的型号临时挑这一家没被登记表、也没被这张图占用的最小号
    （这一家在登记表里还没有代表色时，图里最强的那个先用代表色）。没记型号的用量是 `other`（灰，图例写「未知型号」）。
  - **颜色** `shadeColor(family, shade, dark)`：OKLCH 换 sRGB，色相 GPT 257、Claude 39、Google 147、misc 300；
    `LIGHT_STEPS` 是给用户看过的方案 C 预览那 6 档 [明度, 彩度]，`DARK_STEPS` 是深色另配的 6 档（照浅色平移的话 Claude 1 号会和代表色撞成一样），
    同一家里两两 CIEDE2000 浅色约 7.8 起、深色约 9.2 起；第 7 个号起色相依次偏 +10、−10、+20、−20 度再循环。
    色值不写在样式表里：`cards.js` 的 `ensureSeriesStyles` 用到哪个号就插一条 `.series-<slot>` 规则（浅色，加桌面
    `html[data-appearance="dark"]` 和手机 `prefers-color-scheme: dark` 两条深色）。样式表里只剩代表色和灰色（`apple.css`、`mobile/app.css`）。
  - **柱子**（3.0.1）：每段四角 2px 圆角，段间 3px（以前 2px、方角），两端一样。
  谁最强看 `modelStrength`：先比档位（Claude：Fable > Opus > Sonnet > Haiku；GPT：Astra > Sol > 无档位 > Terra > Luna，gpt-oss 最低；
  Gemini：Neon > Carbon > Argon > Hydrogen > Flash，照 Antigravity 型号列表的顺序），再比版本。
  图例可换行、不截断；7 天图和 30 天格子叠在同一格，图例多一行柱区就矮一行，卡片尺寸不变。
- **30 天格子深浅**：两端共用 `heatLevels`，按窗口内有用量的天排名分五档（以前按占最高那天的比例，一两天特别忙时其余全挤在最浅档）。
- **额度曲线图例在右**（只改了桌面）：`.trend-section > .disclosure-content` 是两列网格，`#usageTrend` 和 `.trend-card` 用 `display: contents`
  把 SVG 和节奏文字直接排进网格；`TREND_W` 232、`TREND_H` 100，SVG 宽度 100%、高度按比例。手机的迷你曲线没动。

### 6.9 3.0.2：修复手册 14 项与 Cowork

依据是 `docs/AUDIT-3.0.1.html` 和桌面上的《Glaudex 3.0.1 修复手册》（基线 bbce956）。按编号：

- **01 截图输出**：`scripts/qa-output.js` 统一解析 `--output` / `--output-dir` / 位置参数，只写 `.png`、拒绝写进 `src`、`scripts`、`test` 等
  源码目录，没给路径时写到新建的临时目录。`qa-render`、`qa-settings`、`qa-mobile`、`qa-cloud-sync` 都用它。
  注意 zsh 不按空格拆未加引号的变量，循环里拼参数时要写全，不然会把几个参数当成一个、截图落进临时目录。
- **02 手机 QA**：`qa-mobile.js` 按 `PLATFORM_TABS` 走真实控件，失败时报步骤、选择器和页面报错；`--quick` 是 CI 用的短流程
  （`.github/workflows/ci.yml`），要三个主平台都有数据，先 `node scripts/make-demo-state.js > state.json`。
  默认的 `test/fixtures/qa-state.json` 没有近 24 小时的额度采样，小屏的「额度曲线」入口用它测不到，要用演示数据。
- **03 迁移**：`src/legacy-migration.js` 的 `createMigrator().migrate()`。标记文件 `.legacy-migration.json`（pending / migrating / done，
  `committed` 记已提交的项），先复制到 `.legacy-migration-staging` 校验再逐项提交；冲突时设置以新目录为准、补上旧目录的云同步配对，
  `token-daily.json` 用 `mergeStores` 合并，`usage-history.json` 按时间戳并集，其余以新目录为准；合并前的新目录文件进
  `legacy-migration-backup-<时间>/`，旧目录最后改名 `codex-menu-meter.migrated-<时间>`。旧版在跑时只登记 pending，
  `watchPendingLegacyMigration` 每分钟看一次，旧版退出后重启一次完成迁移。设了 `CMM_USER_DATA_DIR` 时不迁移。
- **04 / 05 存档 v2**：`src/daily-store.js`。内存里每天 `{src: {来源: {i: 会话哈希, m: {型号: {分档: [未缓存, 5m 写, 1h 写, 读, 输出, 请求]}}}}, lb?}`，
  派生字段由 `recomputeDay` 现算；文件里每天只存 `src` 和 `lb`。v1 的天转成基线 `lb`：按型号比较，基线比各来源合计多出来的部分
  记进这个型号最大的那一档；来源把基线全部盖住、会话数也不少于基线时去掉 `lb`，没盖住又有重叠时这天标 `estimated`。
  第一次启动转换时原文件另存 `token-daily.json.v1.bak`。3.0.1 读 v2 存档会把每一天都丢掉（找不到 `t`），所以退回 3.0.1 要用这个备份。
  开发者本机真实数据（12-02，在数据副本上跑）：转换并补扫后 Codex 73 天（扫 100 个文件）、Claude 43 天（扫 35 个）、Google 6 天，
  没有哪天变少，Codex 和 Google 每天都和旧存档一样；Claude 7-09 到 8-05 多出约 5,000 万 token，是 Cowork 的 7 个会话日志
  （7 个都进了扫描索引）；11-24 到 11-26 三天标估算（旧存档那几天比日志现算的多，拆不开，保留较大的旧数）；文件从 37 KB 变成 121 KB。
- **06 额度判读**：`src/codex-usage.js` 的 `normalizeUsage(raw, resetCredits, previous)`：百分比读不出来时沿用上次的窗口并标
  `stale` 和 `asOf`，没有上次就是 null；`recordUsageSample`、`checkUsageAlerts`、`usage-pace.js` 的 `computePace` 都跳过 stale。
  `fiveHourUnlimited` 只在只有一个窗口、它是周窗口（长度至少 1 天）时为 true。
- **07 费用**：费用存原值，只在显示时取两位（`cards.js` 的 `formatUsd`）。提示长度分档改成 `model-pricing.js` 的 `promptBucketOf`：
  边界取 `PROMPT_CLASSES` 和价格表里所有 `above` 阈值的并集，档位键 `s<lo>~<hi>`；价格表新出现的阈值落在旧档中间时，
  这一档按两种价分别算出下限和上限，日汇总带 `costUsdHigh` / `costEstimated`，界面显示范围（`formatCostRange`）。
- **08 设置**：渲染层 `settings.js` 只发这次改的字段（平台开关按 id），在途的改动叠在已保存值上显示；主进程 `enqueueSettingsWrite`
  排队合并、`writeFileAtomic` 先写临时文件再改名（权限 0600），写成功才更新内存并广播。失败时 `#saveState` 变成可点的「保存失败 · 点此重试」。
- **09 手机快照**：`mobile-server.js` 不再截型号（日明细、1 年历史都保留全部型号）。云同步加密后超过
  `CLOUD_SYNC_MAX_BODY_BYTES`（1 MiB 减 8 KiB）时，按 12、6、3 依次只留用量最大的几个型号，其余并成
  `glaudex:folded-models`（界面「其他型号（已折叠）」），和真正没记型号的 `other`（「未知型号」）分开。
- **10 小屏曲线**：`mobile.js` 的 `fitPaceCard`：整页放不下曲线时显示 `#paceToggle`（「额度曲线」+ 一行摘要），点开展开、再点收起。
- **11 键盘**：30 天格子用 roving tabindex（`moveTokenDayFocus`），方向键按 `--token-cols` 的行列走、越界不动，Home / End，
  Enter / 空格选中（`aria-pressed`）；重画后按日期把焦点放回去。
- **12 热力图**：`heatLevels` 用「不大于当前值的天数」排名，最大值恒为 5 档；月初格写「月/1」；图例和 `aria-label` 带「按本期用量排名」，
  30 天明细下有一句说明（`heatmapRankTip`）。
- **13 明细入口**：`.quota-details-toggle` 常显（22px 高的胶囊，带焦点环）。
- **14 名称与来源**：设置窗口标题、版本行用 `app.getName()`（IPC `app:name`）；GPT 重置页来源写「Codex 官方用量」，
  第三方雷达链接 `#openRadarSite` 放在雷达页的「筛选与数据说明」里。钥匙串服务名照旧不改。
  设置页（用户 12-02 指出「还有几处没改为新名字」）：`openAtLoginHint` / `quitAppHint` 带 `{name}`（`settings.js` 的
  `applyLanguage` 给所有 `data-i18n` 传 `{ name: appName }`）；「跟随前台应用」写 GPT / Claude / Google；Google 行去掉「要开着才能读」；
  「打开 GPT 雷达」（IPC `app:open-radar`）只开 `RADAR_HOME`，不再按当前平台开 Claude 雷达站；「平台显示」；英文通知 the meter → Glaudex。
- **04 的补扫规则**抽成 `src/history-backfill.js` 的 `backfillFiles`（文件读写由 `main.js` 传进去），`test/history-backfill.test.js` 覆盖
  先空扫后放入 60 天前 100 token、读失败待补全再补齐、空文件算扫过、移动压缩只算一次、窗口内交给现扫。
- **Cowork**（用户原话「Claude的work模式用量无法读取」，12-02 又说「cowork使用了10%左右的周Fable的额度」「下面直方图里面要加入统计啊，不然额度对不上」）：
  - 本机虚拟机里跑的 Cowork：日志在 `local-agent-mode-sessions/.../local_<id>/.claude/projects`，见 6.2。虚拟机会话盘是
    `~/Library/Application Support/Claude/vm_bundles/claudevm.bundle/sessiondata.img`，它的修改时间能看出最近有没有在本机跑过。
  - 云端跑的 Cowork 本机不留日志。官方 `/api/oauth/usage` 有 `seven_day_breakdown`（`as_of`、`window_started_at`、
    `rows[{key: claude_code|chat|cowork|other, display_name, percent（占本周用量）, percent_of_limit（占周额度，整数）}]`）和
    `weekly_scoped_shares`。`claude-usage.js` 解析成 `surfaceBreakdown`，`cards.js` 的 `surfaceBreakdownHtml` 在额度明细里画「各入口用量 · 本周」。
    周窗口另存 `usedPrecise`（`utilization_precise`）。
  - 估算 `src/cowork-estimate.js`：点数 = 份额 × `usedPrecise`；同一周（开始时间相差 10 分钟内算同一周，接口每次的小数秒不同）点数涨了多少记到当天；
    换算比例 = 本机 `windows.week` 的 token / 费用 ÷ Claude Code 的点数（点数不到 0.5 不校准），今天这一项跟着最新比例走，旧日子不变。
    `main.js` 的 `noteCoworkUsage` 在 Claude 额度和 Claude 活动刷新后各调一次，存 `userData/cowork-estimate.json`；
    `attachCoworkEstimate` 把估算作为型号 `glaudex:cowork-estimate`（3.0.2–3.0.4 界面写「Cowork（云端·估算）」，之后只写「Cowork」，见 6.11 末尾；紫色 misc 系）并进 `days` 和 `history.days`，
    日汇总带 `coworkEstimate`。周报和额度卡明细里的本机 token 不含它。

### 6.10 3.0.3：Cowork 按型号估算、30 天配色、设置折叠、复查修的 bug

用户 12-03 原话：「云端估算的数据要尽量精确一点」「cowork有opus也有fable……你要保留接口和可能性」「cowork这个颜色挺好的……不用改，
但是三十天那边图例要和七天这边对应起来」「再检查一下bug，设置界面可以精简一点，做一二级展开这种」。

- **Cowork 按型号估算**（`src/cowork-estimate.js`，存档 `cowork-estimate.json` 升到 version 2）：
  - 依据：官方 `limits[]` 里 Fable 的周限额（`percent_precise`）和 `weekly_scoped_shares[{limit_index, allowance_percent_of_weekly}]`
    （本机是 50%：Fable 限额是周额度的一半；`limit_index` 是 `limits[]` 的下标），`claude-usage.js` 把它记成 Fable 那个 extra 窗口的 `allowancePercent`。
  - 实测（12-02 晚、12-03 早两次读数，本机日志）：其他型号（Opus）每点 13.94～14.03 美元，三次都一样；Fable 每点约 7.1～7.4 美元，
    即同样的等价费用 Fable 扣的额度约是 Opus 的 1.9～2.0 倍。3.0.2 两类一个比例，两次读数解出来就对不上（13.90 / 12.68）。
  - 算法（`estimateSample`）：未知数是 x、y（Fable、其他型号每美元扣几点）和云端用了多少 Fable。
    按 x = y 算出的云端 Fable 点数不少于云端总点数时，云端全是 Fable，两条等式解出 x、y，记下倍数 r = x / y（`store.weight`，跨周保留）；
    否则 x = r·y（r 用学到的，没有就 1），按 Fable 限额算出云端的 Fable，分给 Cowork 的 Fable / Opus 两部分（3.0.5 起先算给 Cowork，见 6.12）。
    本机 Cowork（虚拟机）的用量按同样的比例折成点数，从官方 Cowork 点数里扣掉（它已经在本机日志里）。
    「本周」的本机用量从周期开始算；本周期里用过重置卡（周额度归零）时从归零那一刻算（3.0.6，见 6.13）。
  - token：等价费用 ÷ 本机近 30 天同一类型号「每个 token 多少美元」（`summarizeLocal` 的 `mix`；Fable 约 1.18 美元 / 百万、Opus 约 0.45）。
    一类没用过时借另一类的比例。
  - 型号键：`glaudex:cowork-estimate:fable`（「Cowork · Fable」）、`…:opus`（「Cowork · Opus」）、
    型号未定时 `glaudex:cowork-estimate`（「Cowork」）。3.0.3、3.0.4 的界面名后面还带「（云端·估算）」，之后去掉了（见 6.11 末尾）。3.0.2 存下的天记成「型号未定」（`unsplit`），按最新的 Fable 占比分。
  - 每天按「当天记下的比例」折算，今天这一项跟着最新比例；`seen.fable` 是 Fable 点数的最高水位，涨了多少记到当天的 `fable`。
  - 结果（开发者本机）：12-02 从约 2.19 亿 token / 82 美元降到约 3500 万 / 42 美元，12-03 同样。额度上 Cowork 占 41%～46%，
    但 Fable 每个 token 扣的额度约是 Opus 的 5 倍（费用 2.6 倍 × 额度 2 倍），所以直方图里 Cowork 这一段比 Claude Code 短得多，这是对的。
- **配色**：Cowork 的几段在 `readClaudeActivity` 里登记进配色表（`attachModelColors(merged, …, history.days)`），不再每张图临时挑号；
  Fable 那段拿到 misc-0，就是 3.0.2 的那个紫色（用户说保持）。30 天视图也算一套 series（`cards.js` 的 `seriesFor` 对 month 按 30 天合计），
  格子的悬停提示用 `dayTooltipModels` 带上 slot（3.0.2 按顺序轮换蓝 / 琥珀 / 紫 / 灰四个固定色，和 7 天对不上），
  所选那天的明细多一份按型号拆分（桌面 `tokenDayDetailHtml`、手机 `tokenDetailHtml`，7 天和 30 天都有）。
- **设置一二级折叠**：`settings.html` 每张卡片是 `<details class="settings-section settings-group" data-group>`，标题行右边
  `#<组>GroupStatus` 一行状态（收起时显示）；二级是卡片里的 `<details class="settings-sub">`（面板与快捷键、更多提醒、手机推送、其他平台）。
  默认全部收起、一屏放完（`qa:settings` 检查），展开状态存 `localStorage['glaudex.settings.groups']`。「退出 Glaudex」单独一张卡，不折叠。
  所有控件的 id 不变。`qa:settings` 多一张 `-collapsed`，截图窗口的 userData 放临时目录。
- **复查修的 bug**（子代理审查 698fc34 后逐条复现再修）：
  1. 价格表多一道分档门槛（或关掉自动更新回到内置表）时，`ingestEntries` 逐键取大，新旧两套分档键各算一遍、合计翻倍
     （复现：151,010 → 302,020）。现在分档方式变了（区间重叠、边界不同）就整份比合计，留大的那份。
  2. Claude 历史补扫只在单个文件内按消息 id 去重，整份都是抄来的会话文件（续接 / 分叉）再算一遍；开发者本机 7-09 多约 320 万 token。
     现在按创建时间排序、整轮跨文件去重；存档 `providers.claude.dedupe` 没到 1 时清掉扫描索引整份重读，读到的文件先 `removeSource` 再记（只做一次）。
  3. 3.0.1 的旧汇总没算 Cowork，3.0.2 判断「新来源盖没盖过旧汇总」时把 Cowork 也算进去，日志删了的天可能把 Claude Code 的旧数丢掉。
     现在来源带 `c: 1`（Cowork），比较时不算它，Cowork 叠在上面。
  4. 设置保存失败后，主进程推来新状态时 `applyLanguage` 把「保存失败 · 点此重试」改回「已同步」，下一次保存又清掉失败状态、
     `failedPatch` 却还留着，之后重试会把旧值写回去。现在重画时保留失败 / 保存中的文字；存好的字段从 `failedPatch` 里去掉，还有没存上的就一直可点重试。
  5. 改名迁移在拿单实例锁之前跑：已经开着时再启动一次，第二个进程会先把旧目录并进正在用的目录。现在先拿锁再迁移；
     `watchPendingLegacyMigration` 重启前先 `flushDailyStoreSync()`（`app.exit` 不走 before-quit）。
  6. Codex 百分比读不到时沿用上次的窗口，但不看周期：重置后还显示上个周期的「已用 92%」。现在只在上次的重置时间还没到、
     且和这次给的相差 5 分钟以内时沿用。

### 6.11 3.0.4：7 天图例放到右边、区域调高

用户 12-03 原话：「你这个直方图区域太小了，一大半还被图例占住了，我建议可以略微调高区域，然后跟下面的折线一样，把图例放到右边，
这样整体看起来更协调」。

- **桌面**（`apple.css` 里 3.0.4 那段）：
  - `.token-range-stage > .token-heatmap-wrap` 上下各 10px：这一格高 20px（Intel 本机 103 → 123px），30 天格子在里面居中；
    7 天、1 年、周报都按这一格的高度排，所以切换视图仍然不变高。
  - `.token-week:not(.is-line)` 改成两栏网格：左边柱区，右边图例栏固定 96px（左边缘 283px，额度曲线图例 282px），列间 12px。
    柱区两边内边距 6 / 2px、列间不留空（柱子只占列宽六成），每列约 34px，「11/27」（约 29px）放得下。柱子从约 59px 高到约 113px。
  - 图例项竖排、间距 5px，长名字在本项里折行（`overflow-wrap: anywhere`），圆点对齐第一行。1 年折线上面那行是说明和最高值，照旧在上面。
- **图例文字**（`cards.js`）：3.0.4 发布版把 Cowork 拆成「Cowork · Fable」和一行小字「云端·估算」。
  发布后用户说：「那cowork的opus额度不就没办法显示了吗，你把云端估算字样去掉不就好了，我反正知道，再别的地方展开的地方注释一下」。
  现在型号名只写 `Cowork · Fable` / `Cowork · Opus` / `Cowork`（`modelCowork*`），图例、悬停提示、明细都一样，图例一项一行；
  是估算这件事由 `modelsHtml`（两端所有展开的统计详情里的按模型拆分：单日、1 年某月、周报）在列表下面注一句 `coworkNote`
  （`p.detail-note.cowork-note`，拆分里有 Cowork 才出现）。`legendParts`、`coworkLegendNote` 和 `*-key-note` 样式已删。
- **手机**（`mobile/app.css` 末尾那段）：414 宽及以上和桌面一样排（图例栏 96px）。更窄的手机每列不到 34px、日期会挤在一起，
  图例照旧在上面；屏高 720 以下（小屏一屏放完的两档）不加那 20px。
- **检查**：`qa:render` 在 `CMM_QA_TOKEN_RANGE=week` 时核对图例在柱区右边、左边缘和额度曲线图例相差不超过 4px、日期不挤不截断；
  `qa:mobile` 多两张 430×932 的 `*-week-wide`（每种语言 47 张），7 天的窄屏、小屏、大屏截图前都核对图例位置和日期间距。

### 6.12 3.0.5：各平台面板等高、Cowork 名称、复查修的 bug

用户 12-03 下午原话：「那cowork的opus额度不就没办法显示了吗，你把云端估算字样去掉不就好了，我反正知道，再别的地方展开的地方注释一下」；
之后「你这样做完会导致几个agent的窗口长度不一样，会导致切换的时候窗口变化，请你修复，然后整体找一遍新版本存在的问题并修复，最后打包并推送，一次性完成」。

- **面板等高**（用户说的「窗口长度不一样」）：
  - 复现：用本机真实数据的副本（隔离数据目录跑一遍，三家都读出来再合成一份状态）按 3.0.4 的代码截图，Claude 7 天视图的面板报 550px，
    30 天和 GPT、Google 都是 542px。原因：Claude 近 7 天六个型号，两个 Cowork 各占两行，图例 135px，比这一格（123px）高，
    `.token-range-stage` 是按最高的孩子排的网格，被撑高 8px。
  - 修法：`.token-range-stage > :not(.token-heatmap-wrap) { contain: size; }`（手机 `.token-stage > :not(.heatmap)`），
    这一格只按 30 天格子的高度排（格子区每个视图都参与排版）。图例放不下时 `cards.js` 的 `fitLegends` 先加 `is-dense`（行距收紧），
    还放不下加 `is-scroll`（字号 10.5px、栏内滚动、不显示滚动条、底边淡出）。两端每次重画 Token 卡片后调用；面板当时藏着的，
    由 `ResizeObserver` 等它有了尺寸再量。
  - 核对：真实数据三家 × 7 天 / 30 天 / 1 年 / 周报都是 542px；人为加到 8 个型号收紧、10 个型号滚动，仍是 542px。
    `qa:render` 每次都核对这一格和 30 天格子一样高、图例没被截掉；`qa:mobile` 的 7 天截图前也核对。
- **Cowork 名称**：见 6.11 末尾（名称只写型号，展开的按模型拆分下面注 `coworkNote`）。
- **复查修的 bug**（子代理审查 `git diff 698fc34` 后逐条用脚本复现再修）：
  1. 云端 Cowork：本机日志还没扫过时（`claudeEntriesSnapshot.entries` 为空，启动后第一次读额度通常比扫日志早）`estimateSample` 照样出数，
     本机虚拟机 Cowork 没扣、本机 Claude Code 用的 Fable 也没从 Fable 限额里扣，点数和 Fable 占比偏大，存档只记高出最高水位的部分，改不回来。
     现在 `local` 为空就不记（`noteCoworkUsage` 在日志没扫过时触发一次 Claude 活动刷新，刷新完会再调它）；
     本机有虚拟机 Cowork、但 Claude Code 这周用得太少折不出比例时也不记。
  2. 判断云端是否全是 Fable 的容差从 0.05 点改成 `0.005 × 周额度 + 0.05`（各入口份额是整数百分比，Claude Code 点数的取整误差）。
     本机 12-03 下午的读数按旧容差算成 98.1% Fable，图例里多出一个几乎看不见的「Cowork · Opus」；新容差下是 100%。
     份额变化超过 0.5%（以前 2%）就存盘，不然 98.1% → 100% 存不下来。
  2b. 云端不全是 Fable 时，以前按 Cowork 在云端各入口里的占比摊云端的 Fable（`cloudFable / all`）。只要有别的云端入口，
     Cowork 就必然被分走一点。装好 3.0.5 后本机实时读数里有个占 1% 的 `claude_duet`：云端 Fable 11.46 点、Cowork 11.47 点，
     按占比却算成 96% Fable。现在先算给 Cowork（`cloudFable >= Cowork 云端点数 − 容差` 就是 1，否则 `cloudFable / Cowork 云端点数`），
     剩下的才算别的入口。代价：别的入口用了不少 Fable、而 Cowork 用 Opus 时，会把 Cowork 的 Fable 算多。
     学 Fable 倍数仍只在整个云端都是 Fable 时做（两条等式要求这样）。
     Opus 只算超出误差的部分：`fableShare = min(1, (cloudFable + noise) / Cowork 云端点数)`，
     `noise = 1% × 周已用 + 5% × 本机 Fable 折出的点数 + 0.05`（两个入口的份额各差 0.5% × 周额度；本机 12-03 先后学到的倍数 2.105、1.991 差 5%）。
     代价：Cowork 里真用了的 Opus 不到这个误差（周额度 45% 时约 0.75 点）就看不出来。
  2c. 型号按周分：3.0.3、3.0.4 每次涨幅按 `fableNow − seen.fable`（这次的 Fable 点数比见过的最高值多多少）记进当天的 `fable`，
     读数一抖到最高值以下，那次的涨幅就整段记成 Opus，改不回来（装好 3.0.5 后第一次读数就记下 0.008 点）。
     现在 `recordSample` 把本周的涨幅都记进 `unsplit`，`estimateForDay` 按 `latest.fableShare`（本周最新读数）分；
     换周时 `freezeWeek` 按上一周最后的占比把 `unsplit` 定成 `fable`。存档多一个 `weekSplit`：没有它（3.0.4 的存档）时，
     第一次读数把周期开始那天及以后的天改回 `unsplit = points`，以前各周不动。`seen.fable` 只留作参考，不再用来分型号。
  3. Claude 历史的一次性去重重读（3.0.3）：以前不管这一轮读没读全都记成做完；没读成的文件以后单独补读去不了重（它抄的那些文件已经读过、跳过了）。
     现在 `history-backfill.js` 的 `settleDedupe` 整轮读全才记 `dedupe`，读不全记 `dedupeTries`、下一轮再整份重读，连着 3 轮读不全就算了。
  4. 3.0.2 因价格表新增门槛翻倍的记录（同一条里新旧两套分档键都在），再读到时所有键都已存着，`tierSchemeChanged` 看不出来。
     现在存着的键自己重叠时（`tierKeysOverlap`），把和这次某个键区间重叠、又不是同一个键的旧键删掉，再逐键取大。本机真实存档里没有这种记录。

### 6.13 3.0.6：周中用了重置卡，Cowork 估算从归零处重新记

用户 12-08 问「为什么又不显示cowork用量了？」，看过排查结论后选「切到 Opus 修」。

- **原因**：用户 12-04 23:45–23:58 用了重置卡，周额度 100% → 0、Fable 限额 46% → 0，但 `resets_at` 和 `seven_day_breakdown.window_started_at`
  都没变（仍是 12-02 21:00 起的那一周）。各入口的份额也跟着从 0 重算（12-08 上午 Claude Code 62 + Cowork 13 + Duet 1 ≈ 周已用 75.7）。
  3.0.5 只按周期开始时间认「新的一周」，认不出这次归零：
  1. `recordSample` 只记比 `seen.total`（归零前的 13.83 点）多出来的部分，归零后 Cowork 从 0 涨到 12 点一点没记，7 天图 12-05 起没有 Cowork 段；
  2. `noteCoworkUsage` 的本机用量从周期开始（12-02）算，官方点数却只从归零后算：每点美元从约 14 算成 33.9，
     Fable 倍数从约 2.0 学成 2.63（存进 `weight`），12-02 那天（没有自己的倍数）的 Cowork 从约 3,670 万 token 缩成 2,642 万。
- **认出归零**：`findCycleRestart(samples, { windowStart, resetAt, now })` 在额度采样（`usageHistory.claude`，`recordUsageSample` 已先记下这次读数）里找
  同一周期（`weekReset` 相差 1 小时以内）中一次掉了 ≥ 10 点、而且下一次读数没弹回去的地方（单次读数抽风掉到 0 不算；刚掉下来、还没有下一次读数的等下次再认），
  返回归零前最后一次读数的时间（那时多半已经用满停着）。采样压缩（24 小时前的压成 15 分钟一个）会保留归零前的峰值，时间不变。
  最新一次读数刚掉了一大截、还没确认（`pendingCycleDrop`）时这次不记：官方份额已经从 0 重算，本机用量的起点却还是旧的，换算会把比例带偏。
- **从归零处重新记**：`segmentStartOf(store, { windowStart, restartAt })` 取周期开始、这次认出的归零、存档里记着的本周期归零三者最晚的（采样历史丢了也不会退回周期开始）。
  `noteCoworkUsage` 用它作本机用量的起点（`summarizeLocal` 的 `weekStart`），再传给 `recordSample` 的 `segmentStart`：
  比存档的 `segment` 晚 1 小时以上就是一次新的归零——归零前的天按那时的 `latest.fableShare` 用 `freezeWeek` 定下来，`seen` 清零，`segment` 记下。换周时 `segment` 清空。
- **补记摊回各天**：一次涨幅从上一次读数（`lastAt`，挪了 15 分钟以上才存）或这次从 0 记起的时间算起跨了几天（刚认出归零、应用关过几天、第一次看到某个周期），
  `recordSample` 调 `shapeFor(since)` 拿各天的形状，按比例分到 `since` 那天到今天，都是 0 或算不出来就全记今天。
  `cloudUsageByDay` 给形状：每天周额度涨了几点（整数百分比；归零处从 0 重涨，抖一下、抽风弹回不算），减去本机日志那天折出的点数（Fable 乘倍数）。总数仍以官方份额为准，形状只定分配。
  补的天用这次的比例，已有自己比例的天不动。
- **从 3.0.5 升级**：旧版认不出归零时，归零后 Cowork 涨过旧最高值的那一点已经记在归零之后的日子里（开发者本机 12-08 记了约 1.1 点，比例也是歪的）。
  新版认出归零时先把归零那天之后的 `unsplit` 去掉，再按新读数整个重记，不会记两遍（测试 `upgrading from 3.0.5 after a mid-week reset`）。
  自动修不了的：旧版归零后算出的 `latest.fableShare` 和 `weight` 是按偏了的比例算的，认出归零时归零前的日子按这个占比定下来，可能多一小段 Opus；
  `weight` 下一次云端全是 Fable 时会重新学。开发者本机装机前手动把这两项改回了归零前（12-04）记下的值。
- **真实数据核对**（隔离数据目录跑新代码）：认出 12-04 23:45:52 归零；每点 13.23 美元；12-02 回到 3,450 万 token；
  归零后 14.04 点按天分成 12-05 0.42、12-06 0.09、12-07 4.35、12-08 9.19；下一次读数不重复认归零、新涨幅只记今天。
  独立脚本按 3 小时分段对照：本机只用 Fable 的时段每美元扣的点数约是 Opus 的 2 倍（倍数 2.0 没错）；归零后云端 15.6 点里 Fable 约 11.5 点，
  差的集中在 12-06 夜里、12-07 上午（周额度在涨、Fable 限额不动）。所以这周 Cowork 约 85% Fable、15% Opus（`fableShare` 0.85）；第一版按周分，今天也带 Opus 段，后来改成按天分（下一条）。
- **型号按天分**（用户看过上面的核对后说「少量我用fable多一些，大量的一般用opus」，选了「按天分」）：
  按周一个比例分，12-07 那次大任务（云端 5.13 点只有 0.29 点扣了 Fable 限额）被画成大半 Fable，12-08 上午全扣在 Fable 上的却带着 15% 的 Opus。
  现在 Opus 一共多少仍按 `latest.fableShare` 算（总数不变），但 `splitDays(store, cloud)` 把它分给「周额度涨了、Fable 限额没跟着涨」超出误差的那几天：
  `cloudByDay` 给每天 `all`（周额度涨幅 − 本机折出的点数）、`fable`（Fable 限额涨幅 × 它占周额度的比例 − 本机 Fable 折出的点数）、
  `noise`（1.5 点 + 本机点数的 5%：周额度一天两头各差 0.5 点、Fable 限额折成周额度两头各差 0.25 点；第一版按 1 点，装机后 12-08 上午取整就冒出 0.25 点 Opus），Opus 按 `all − fable − noise` 的比例分，
  每天最多分到它自己型号未定的点数，放不下的、或者哪天都看不出来的，按各天剩下的点数平摊（等于按周分）。
  结果记在每天的 `share`（这一天型号未定的点数里 Fable 占多少）；`estimateForDay` 和换周 / 归零时的 `freezeWeek` 都先看它，没有才用 `latest.fableShare`。
  `noteCoworkUsage` 每次读数后从本周期（或本次归零）开始重算一遍，比例变了 0.5% 以上才写存档、重画。
  本机真实数据（隔离实例）：12-07 Fable 48% / Opus 52%（Opus 约 2.29 点、7,750 万 token），12-05、12-06、12-08 只有 Fable；下一次读数比例不跳。
  Opus 每点折出的 token 约是 Fable 的 6 倍（每点美元高一倍、每个 token 便宜约三倍），所以 12-07 的 Opus 段看起来比点数显得大。
- **没改的**：提醒（`checkUsageAlerts` 早就按「回落 ≥ 30」认新窗口）、额度曲线、周报。周报、节奏预测里按「本周」算的部分没查是否受周中归零影响。

### 6.14 3.0.7：Cowork 按天分型号改准——记官方的小数、整数按跳变重建、一周的 Opus 不再留余量

用户 12-08 16 点说「问题是我今天使用了cowork的opus啊」，3.0.6 却把 12-08 整天画成 Fable；第一版 3.0.7（只记小数）装上后，
用户 17 点发来截图（Cowork 里用 Opus 5.5「超高」做教案第三章，约 11 点结束）问「为什么这个一大块还是没有显示用opus」，选「一起改」。

- **核对**（官方接口 + 本机日志，按读数切段）：09:24–10:27 本机没用 Fable，周额度 +8 点、Fable 限额 26% → 43%（折 +8.5 点），
  云端那一小时全是 Fable。云端不是 Fable 的是 10:27–11:20 约 1.5 点，对得上教案任务（它 10:49 还改过 kyoan 插件的说明，约 11 点结束）。
  1.5 点 Opus 折约 5,000 万 token，和当天 Fable 那段差不多大。Cowork 的逐条记录不在本机：`~/Library/Application Support/Claude/local-agent-mode-sessions`
  只有 7–8 月本机虚拟机跑的会话；Claude 应用 Local Storage 里的 `epitaxy-session-result:*` 是 Code 会话的费用；IndexedDB 里的对话列表缓存有对话级的 `model`，
  但没有逐条回复的型号。
- **3.0.6 为什么看不到**（两处都偏向 Fable）：
  1. 按天：直接拿整数相减，误差按 1.5 点算。接口的整数是向上取整的（`utilization` 86 对 `utilization_precise` 85.3、88 对 87.2），
     一天两头周额度最多各差 1 点、Fable 限额折成周额度各差 0.5 点。12-08 前一小时取整「−0.7」又抵掉一截，整天只剩约 1 点。
  2. 一周：`estimateSample` 的 Fable 占比留了约 1.6 点余量（0.01 × 周已用 + 本机 Fable 的 5% + 0.05，3.0.5 为了不冒出假的一小段 Opus），
     这周 Opus 只算出 2.4 点（不留余量约 4 点），按天分时又先减 1.5 点误差，全给了 12-07。
- **采样记小数**：`recordUsageSample` 另存 `wp`（周额度的小数，`secondaryWindow.usedPrecise`）和 `exp`（`extraWindows` 里各限额的小数，如 `{ Fable: 50.4 }`），
  保留两位，没有就不写。`week`、`ex` 仍是官方的整数，额度曲线、节奏、提醒都照旧；压缩（`compactSamples`）留整个读数，小数跟着留。
- **按重建的曲线算每天**（`growthByDay(list, start, valueOf, exactOf)`，`cloudByDay` 里周额度取 `wp ?? week`、Fable 取 `exp ?? ex`）：
  - 锚点：小数读数；整数「刚跳上去」的读数（比上一次读数高 1、相隔不超过 15 分钟 `TICK_GAP_MS`）取 n − 1；隔得久或一次跳了不止 1 的取 n − 0.5；
    最后一个锚点以后又有整数读数、没再跳的，取那一格的中间（n − 0.5）。整数推出的锚点不高于它后面的小数（小数为准），再从前往后取不减。
  - 锚点之间按时间线性插，再夹在前后读数给的范围里（整数 n 说明在 (n − 1, n]）；一天的涨幅 = 当天结束时的值 − 开始时的值。
    读数隔了几个小时（应用关着）时，中间的涨幅按时间摊到两边——3.0.6 是哪天读到就算哪天。
  - 归零（`restartIndexes`）处分段，新的一段从归零前那次读数的时间、值 0 起算。夹在两次小数读数中间、偶尔缺小数的读数跳过。
  - 误差：每天头尾各一份，看离它最近的锚点——两边都是小数 0.05（`EXACT_ERROR`）；15 分钟内有跳变 0.15（`TICK_ERROR`）；再远 0.5（`LOOSE_ERROR`）。
    周额度和 Fable 限额（乘它占周额度的比例）各算，合起来至少 0.2（`MIN_DAY_NOISE`），再加本机点数的 5%，就是 `noise`。
    有小数的一天约 0.2 点，读数密的一天 0.45–1.2 点（Fable 一直没跳时两头各 0.5），读数稀的一天 1.5 点（和 3.0.6 一样）。
- **一周的 Opus**（`splitDays`）：`estimateSample` 另给 `fablePointsRaw`（云端 Fable 不加余量），`recordSample` 记成 `latest.fableShareRaw`。
  某天「all − fable」超过它 `noise` 的一半（`noise` 是按最坏情况加起来的，一般差不到一半）就算明显用了 Opus：
  这时一周的 Opus 按不留余量的占比算，按各天 all − fable 的比例分给这些天（不再先减 `noise`）；哪天都看不出来时仍用留了余量的 `fableShare`，
  一周全是 Fable 时不会冒出 Opus。3.0.6 的存档没有 `fableShareRaw`，下一次读数就有了。
- **真实数据**（隔离实例，用户本机 12-08 17:5x 的存档副本）：不留余量的占比 0.764（留余量 0.871）；12-07 Opus 2.85 点（约 9,600 万 token）、Fable 1.59 点；
  12-08 Opus 0.88 点（约 3,000 万 token）、Fable 9.71 点（约 5,400 万 token）；12-05、12-06 只有 Fable（12-06 差 0.62 点、误差一半约 0.84）。
  下一次读数 12-08 的 Fable 占比 0.917 → 0.909、12-07 0.358 → 0.363，不来回跳。
- **局限**：今天以前只有整数，12-08 的 Opus 还是比按读数切段估的 1.5 点少（整天看，凌晨本机折算偏多 0.4 点又抵掉一截）；
  从 3.0.7 装上起记小数，之后每天误差约 0.2 点。按天看的 `all` 里也有 Cowork 以外的云端（Claude Duet 约 1–2%），按比例分时会让有它的日子多分一点 Opus。

### 6.15 3.0.8：云端用量改成「对话 + Cowork 等」合成一项，不分型号

用户 12-11 说「cowork 用量显示还是有问题，每次修一点就加一点，不修就不显示不自动更新」「要不干脆只显示综合的用量，不分模型了」，
排查中又补了一句：「其实我一直在说的都是 chat，但是 chat 和 cowork 应该是一个东西吧」。

- **原因**：官方 `seven_day_breakdown` 把「对话（`chat`）」和「Cowork（`cowork`）」分成两行。3.0.2–3.0.7 只把 `cowork` 那一行折进 Token 活动。
  12-11 中午的原始返回：Claude Code 87%、对话 12%（约 10 点）、Cowork 0%、Claude Duet 1%。用户的用量在对话那一行，应用一点没记。
  按时段核对（官方周额度的小数涨幅 − 本机日志折出的点数）：这约 10 点几乎都在 12-11 08:00–11:50，Fable 周限额同期没动。
  以前几次「修完就多出一点」是每次改算法时把当时 Cowork 那一行重算了一遍，之后对话里的用量照样不记。
- **现在算什么**（`cloudSurfacePoints`）：`claude_code` 以外的每一行（对话、Cowork、Claude Duet、其他，以后多出来的也算）份额 × 周已用的小数，加起来，
  再减本机虚拟机 Cowork（本机有日志）折出的点数。本机有日志的只有 Claude Code，所以两边加起来就是官方的周用量。
- **不分型号**：`estimateSample` 只回 `{ points, calibration }`；`splitDays`、`cloudByDay`、Fable 占比（`fableShare` / `fableShareRaw`）、
  学 Fable 倍数都删了。Fable 倍数用存档里以前学到的 `weight`，没有就按 2（`DEFAULT_FABLE_WEIGHT`），只用来解「其他型号每点多少美元」和扣本机用量。
  新记的点数：token = 点数 × 本机 Claude Code 这一周每点多少 token（`tokensPerPoint`），费用 = 点数 × `usdPerPoint`。
  这一段在图里的高度大致就是它占周额度的比例，和本机的柱子能直接比。
- **存档 version 3**（`cowork-estimate.json`）：每天 `{ points, fable, opus, 换算比例 }`，`fable` / `opus` 是旧版分好型号的那部分，
  照旧按各自每个 token 的费用折（旧日子的数字不变），其余不分型号。`normalizeStore` 读 version 2 时把型号未定的点数按当时的占比
  （那天自己的 `share`，没有就 `latest.fableShare`）定下来，并把 `lastAt` 清掉：下一次读数里多出来的点数（对话等以前没算的）
  从本周期（或最近一次归零）开始按 `cloudUsageByDay` 摊回各天，不全记在今天。更早的周官方不再给各入口的份额，补不了。
- **显示**：`estimateForDay` 的 `parts` 只有一项 `glaudex:cowork-estimate`，界面写「对话 · Cowork」（`modelCoworkEstimate`），
  旧快照里的 `:fable` / `:opus` 也写成同一项。配色：`colorKey` 把三个名字归成一个；`normalizeRegistry` 把旧登记表里 `:fable` / `:opus`
  里小的那个号让给合起来的这一项（用户说过那个紫色不要改），旧名字丢掉。统计详情里的说明（`coworkNote`）改成对话、Cowork 等合在一起、不分型号。
- **自动更新**：`noteCoworkUsage` 用的本机日志快照超过 10 分钟（没开手机页和云同步、Claude 又没选中时活动不刷新）就先催一次重扫再记，
  10 分钟内只催一次。周中归零（6.13）、补记摊回各天、采样记小数和按跳变重建每天涨幅（6.14 的 `growthByDay`，去掉了误差估计）都留着。
- **精度**：各入口份额是整数百分比，云端点数每次读数有 ±0.5% × 周已用 的误差（周已用 80% 时约 0.4 点、折 1,400 万 token 上下）；
  只记比见过的最高值多出来的部分，所以小额用量要等份额跨过一个整数才跳出来。
- **真实数据**（12-11 12:04 的采样和本机日志，仓库函数干跑）：云端 10.89 点；本周以前只记了 Cowork 0.32 点，多出来的 10.57 点
  摊成 12-10 +0.21、12-11 +10.36（约 3.6 亿 token、121 美元）；12-02 到 12-09 各天点数、token、费用和 3.0.7 一样。

### 6.16 3.1.1：额度明细里对话 · Cowork 单列，各入口用量合成一项

此版本并入 3.2.0。排查时请核对正在运行的应用版本，发布到 GitHub 后旧应用仍会继续运行。

- `attributionModel` 的 `surfaces` 只在查看完整周额度时传入。官方非 Code 入口单列，剩余部分才按项目成本分配。本机少于 1 点时不显示每点折算。专项限额沿用原来的分配方法。
- `surfaceBreakdownHtml` 合并 Claude Code 之外的行。悬停可查看合并前各行，合计为零也保留一行。
- 此版本只改额度明细。3.1.0 已用取整区间下界拦截仅由本机活动引起的虚涨。

### 6.17 3.2.0 套餐识别、云端估算、手动卡与图表交互

- `src/codex-usage.js` 按 [Codex 的套餐映射](https://github.com/openai/codex/blob/main/codex-rs/tui/src/subscription.rs) 处理 `prolite`、`pro`、`promax`。Google 的 `paidTier` 优先于 `currentTier`。本机缺少套餐或仅有 Starter 时再补查，失败可复用同一登录下 30 分钟内的查询结果。
- `cloudRange` 在明细完整时把非 Code 入口的份额区间和周已用减 Code 的区间取交集。整数份额的单行误差按半个份额百分点处理。遇到 99% 或 101% 的合计取交集中点。精确值优先，本机 Cowork 只从 Cowork 扣除。
- `recordSample` 在 v3 存档的 `seen.anchor` 保存时间、周用量和加权本机成本。区间下界确认增长以后，若 6 小时内有同周期的可比基准，用周涨幅减本机费用折算的点数推算增量，并限制在当前区间内。日志回退、换周和用卡后不沿用旧增量。历史数据没有逐请求云端 token，不能按今天的比例重算过去的用量。
- `src/manual-credits.js` 统一验证平台、正整数张数、将来时间及同分钟合并。`credits:change` 通过设置队列更新。手机只读，每批仅传张数和到期时间。提醒键与官方卡隔离。
- `CARDS.tokenTooltipHtml` 由桌面和手机共用，点选年月视图后重新取得当前节点。`qa:mobile` 检查小屏命中位置、弹窗边界和再次点选。`qa:cloud` 检查配对后重新载入和三个范围的弹窗。部署前先核实 Wrangler 账号与已有 Worker 对应，保留配对和密文。
- 桌面添加、修改、删除和编辑期间刷新可用 `CMM_QA_CREDITS=1 npm run qa:render -- /tmp/demo.json codex reset` 验证。用 `node scripts/make-demo-state.js > /tmp/demo.json` 创建演示状态。

## 7. 前台应用自动切换

此功能由 `native/touchbar-helper.swift` 与 `src/foreground-provider.js` 共同实现。

### 7.1 事件路径

1. Swift helper 订阅 `NSWorkspace.didActivateApplicationNotification`。
2. helper 通过 stdout 发出：

```text
foreground-app:<bundleId>\t<name>\t<bundlePath>\t<pid>
```

3. `main.js` 的 `handleTouchBarHelperOutput()` 解析事件。
4. `ForegroundProviderTracker` 识别前台平台。
5. `selectProvider(provider, { source: "foreground" })` 静默更新平台。

这条路径只更新菜单栏和 Touch Bar，不调用 `togglePanel()`、`showPanelAnimated()` 或
`openSettingsWindow()`，因此不会自动展开面板，也不会抢占前台。

### 7.2 当前识别规则

| 平台 | Bundle ID |
| --- | --- |
| Codex/ChatGPT 桌面端 | `com.openai.codex` |
| Claude 桌面端 | `com.anthropic.claudefordesktop` |
| Antigravity | `com.google.antigravity`（2.1.0） |

名称和 `.app` 路径仅作为兼容回退。Safari、Finder、Terminal 等其他应用不会改变
当前选择。

当前实现识别桌面应用本身。若 Claude Code 运行在 Terminal/iTerm 的某个标签页中，
系统前台应用只会报告终端；要进一步识别 CLI，需要单独设计进程树或终端标签识别，
不能把所有 Terminal 前台事件直接判定为 Claude。

### 7.3 自动与手动优先级

- 设置项：`autoSwitchProvider`，默认开启。
- 切入 Codex 或 Claude 时自动选择对应平台。
- 切入其他应用时保持当前平台。
- 自动切换后，用户仍可通过面板或 Touch Bar 手动切换。
- 同一个前台应用未改变时，手动结果不会被自动逻辑抢回。
- 前台应用发生变化后，手动覆盖清除；下一次进入 Codex/Claude 时恢复自动判断。

修改此逻辑时必须保持 `test/foreground-provider.test.js` 中的覆盖测试通过。

## 8. 菜单栏与面板

1.0.1 起，窗口呈现由 `src/panel-window.js` 管理，`native/panel-window.mm` 使用公开 AppKit
API 设置瞬态窗口及跨应用全屏空间属性。macOS 13+ 明确加入 `CanJoinAllApplications`；
`setAlwaysOnTop` 和 `visibleOnFullScreen` 不能替代这个空间归属设置。应在显示、聚焦和
设置窗口层级之后再应用原生属性，避免 Chromium 重置窗口行为。不要用修改 Objective-C
继承关系或私有 WindowServer API 的方式代替。

窗口关闭、销毁和重新显示时必须取消旧的置顶恢复任务；恢复时不能要求窗口已经可见，
否则恰好被遮挡的窗口会跳过恢复。当前 Space 归属由原生窗口查询，不能仅通过显示器 ID 判断。

`npm run build:native` 会构建 Touch Bar helper 和双架构 `panel-window.node`。后者使用
Node-API 8，不依赖 Electron 的 V8 ABI；安装包通过 `extraResources` 带入该模块。
`npm run qa:panel` 在真正的 Electron/AppKit 窗口上验证原生属性与开关行为。发布前另外在
独立应用的全屏 Space 中检查菜单栏点击、快捷键、收起后重开和快速连续开关。

菜单栏标题由 `updateTrayTitle()` 生成，示例：

```text
GPT 5h：∞  周：89%
CC 5h：35%  周：51%
```

面板为透明、无边框 BrowserWindow，宽度固定 `406`，高度跟随当前页内容：渲染层在
`renderer.js` 量出「工具栏 + 状态行 + 活动页内容」的高度，通过 `panel:content-height`
报给主进程，主进程在 `PANEL_CONTENT_MIN_HEIGHT`~`PANEL_CONTENT_MAX_HEIGHT` 之间取值
并重新 `setBounds`。`PANEL_HEIGHT` 只是首帧的起点。这样明细都收起时用量页不需要滚动；附加平台虽然保留额度曲线，
但没有 Token 区，也不会留下大片空白。2.0.0 把上限从 780 提到 840：单日明细加了按小时分布，展开「统计详情」后
约 810–830。窗口高度同时受屏幕限制（工作区高度减 24），屏幕矮时（例如开发机可用高度 787）或几块明细同时展开时，
多出的部分在面板里滚动，滚动条位置固定，宽度不变。

- 渲染层每次上报当前可见内容的实际高度，不按页缓存；只有不到 3px 的变矮不报。切换平台、页面或雷达视图后
  先等 `PANEL_HEIGHT_SWITCH_HOLD_MS`（180ms）再报。
- 主进程：变高不论多少都立刻跟上；6px（`PANEL_HEIGHT_EPSILON`）以内的变矮不收，更大的变矮等
  `PANEL_HEIGHT_SHRINK_DELAY_MS`（80ms）再收，避免刷新中间态引起窗口抖动；尺寸变化用 180–260ms 的动画过渡。
  2.0.0 以前 6px 以内的变高也被略过，展开明细后内容溢出一点就冒出滚动条，整页变窄 8px。
- GPT 和 Claude 来回切时窗口尺寸不变，靠的是两边版式相同，不是缓存。改用量页版式时两边要一起改，并按第 14 节
  第 19 条截图核对两边高度一致。
- `apple.css` 给 `.tab-panel` 设了 `scrollbar-gutter: stable both-edges`，滚动条出现与否都不改变内容宽度。
- 额度标题行右侧的明细按钮 `#quotaDetailsToggle` 平时透明，指针移到额度区域或用键盘聚焦时才显示，隐藏时仍占位，
  标题行不跳。桌面写在 `apple.css` 的 `@media (hover: hover)` 里；手机写在 `app.css` 的
  `@media (hover: hover) and (pointer: fine)` 里，所以触屏上一直显示。

关键交互约束：

- 点击面板外部关闭（全局点击由 Touch Bar helper 发出，见第 9 节）。
- 「跟随菜单栏收起」（`autoHideWithMenuBar`，默认开）开着时，不论是否全屏，光标离开面板和屏幕顶部 44px 的
  菜单栏区域持续 0.7 秒就收起，在面板或菜单栏区域内则保持；每 500ms（`PANEL_FOLLOW_MS`）检查一次，刚打开的
  850ms（`AUTO_HIDE_GRACE_MS`）内不收。
- 自动平台切换不得打开面板。
- 面板首次点击前已预创建和预热，避免冷启动卡顿。
- 用量页应完整显示且不产生多余纵向滚动。
- 雷达页和设置页允许滚动，并保留底部余白与回弹效果。

改动窗口尺寸或用量页任何区块的间距后，跑 `npm run qa:render`：它会按渲染层上报的
高度调整窗口再截图，并在用量页仍需滚动时直接失败。

## 9. Touch Bar

Touch Bar 使用私有 `DFRFoundation` API，因此由单独的 Swift helper 负责。主应用通过
`touchbar-state.json` 输出状态，通过 helper stdout 接收点击和前台事件。

主要协议（helper 的 stdout，每行一条）：

```text
touchbar-provider:<provider>
touchbar-open-panel
pointer-down
foreground-app:<bundleId>\t<name>\t<bundlePath>\t<pid>
```

- `touchbar-provider:`：点平台按钮，按手动选择切换平台。
- `touchbar-open-panel`：点额度块，打开面板（已开着就不动）并刷新当前平台。
- `pointer-down`：全局鼠标按下，主进程据此判断是否点到了面板外部。
- `foreground-app:`：前台应用变化（第 7 节）。

反方向只有一条 stdin 命令 `present`：每次打开面板时主进程发给 helper，让它重新呈现 Touch Bar；Mac 唤醒后
helper 也会自己重新呈现。

当前 UI 规则：

- 显示 5h/7d 剩余额度、进度条和重置倒计时（0.10.16 起；每一块是整条高度的灰色圆角块）。
- 额度条颜色跟用量节奏走（`quotaColor`）：剩余 ≤10% 一律红色；有节奏档位（`tier`）时 critical 红、serious 橙、
  warning 黄、其余绿；没有档位时按剩余比例，≤20% 红、≤50% 黄、其余绿。主进程只在节奏算得出（刚开窗时还
  算不出）或已是 critical 时才给 `tier`；附加平台没有节奏，一直按剩余比例。
- 平台切换按钮用平台色：GPT 蓝、CC 橙、Kimi 粉、GLM 紫、Qwen 青；只启用一个平台时是灰色。
- 有 IQ 数据的平台显示六个 IQ，每页三个，点 IQ 区翻页。Codex 第一页取各系列最新型号里版本最新的三个
  （每个优先 max 档），第二页固定为 sol medium、terra max、luna max 的最新版；其他平台按型号版本从新到旧取
  前六个（`createTouchBarProviderPayload`）。
- 没有 IQ 数据的平台，额度块铺满整条，带名称的附加限额（状态文件的 `usage.extra`，如 Fable）各占一块。
- 折叠控制条显示“用量”。
- 平台切换会同步菜单栏和面板状态。

编译 helper：

```bash
npm run build:native
lipo -archs native/touchbar-helper
# 离屏渲染核对界面（不碰真实 Touch Bar）：
native/touchbar-helper --render <state.json> <out.png> [平台] [IQ 页]
```

默认工具链指向命令行工具时，构建脚本会自动改用完整的 Xcode（原因见 `NEW_SESSION_HANDOFF.md`）。

预期输出：

```text
x86_64 arm64
```

`DFRFoundation` 是私有框架，未来 macOS 更新可能改变行为。发布前必须在真实 Touch Bar
机器上测试展开、折叠、IQ 翻页和平台按钮。

## 10. 手机端、Tailscale 与云同步

手机端由 `src/mobile-server.js` 提供：

- 默认端口：`43821`
- 监听地址：随设置里的访问范围（`mobileListenScope`）变。局域网（默认）听 `0.0.0.0`；Tailscale 和仅本机
  都只听 `127.0.0.1`，Tailscale 由 `tailscale serve` 转发进来，仅本机还会拒绝经代理转来的请求。改范围会重建服务
- 页面路径：`/mobile/`
- 状态接口：`/api/state`
- 实时更新：SSE
- 鉴权：URL token 首次验证后写入 HttpOnly Cookie

PWA manifest 的 `start_url` 必须保留访问 token，否则从主屏幕启动会提示密钥无效。
更换密钥时，服务器会断开已有 SSE 客户端。

Tailscale 只负责远程网络可达性。应用会优先提供 Tailscale 地址，但不会把 Codex 或
Claude 凭证发送到手机；手机只收到 `createMobilePayload()` 生成的只读脱敏数据。

页面样式（0.10.17 起）：

- 手机页面只加载 `src/mobile/app.css`，配色与桌面的 `src/apple.css` 一致，深浅色跟随手机系统
  （0.11 起，`prefers-color-scheme`）。同目录下的 `minimal.css` 只有桌面面板（`src/index.html`）加载，
  `light.css` 由桌面面板和设置窗口（`src/settings.html`）加载，都不属于手机页面，不要删。
- 同目录的 `usage-pace.js`、`token-week.js`、`cards.js` 桌面面板也加载，改它们要同时核对桌面和手机。
- 手机页面的文案在 `mobile.js` 的 `TEXT` 里，不读 `src/i18n.js`；两边都有的文案要一起改。
- 新增静态文件要同时加进 `mobile-server.js` 的 `STATIC_FILES` 白名单，否则本地服务返回 404。
- 用量页必须单屏：390×844、375×667、320×568 三种尺寸下 GPT 和 Claude（含 Fable 行）都不能出现
  纵向滚动。`app.css` 末尾按屏高分三档收紧字号和间距，`npm run qa:mobile` 会逐项检查。
- 相对倒计时每 30 秒重画一次，算法与面板、Touch Bar 相同（四舍五入到分钟）。
- 云同步用的页面是另一份部署：`cloud/wrangler.jsonc` 把 `src/mobile` 当作静态资源目录，
  改完页面要 `npm run sync:deploy` 之后云端才更新；本地服务随应用安装更新。

### 10.1 加密云同步

云同步是本地手机服务之外的可选只读通道：

- `src/mobile/cloud-sync-crypto.js`：浏览器和 Node 共用的 HKDF/AES-GCM 协议。
- `cloud/worker.mjs`：静态 PWA、动态 cloud runtime 配置及 Durable Object 路由。
- `cloud/sync-account-core.mjs`：密文保存、鉴权、ETag、旧快照拒绝及 90 天回收。
- macOS 钥匙串服务：`Codex Menu Meter Cloud Sync`（3.0.0 改名后有意沿用）。
- `settings.json` 仅保存 Worker 地址和随机 account ID，不保存主密钥。
- 手机密钥保存在 IndexedDB；最近一次密文也缓存在本地，断网时可解密显示。

配对链接必须使用 `#pair=...` fragment。不要把恢复码放入 query、Cookie、日志或
Durable Object。服务端只能保存派生鉴权值、AES-GCM envelope 和接收时间。

部署：

```bash
npx wrangler login
npm run sync:deploy
```

部署配置绑定 Cloudflare SQLite Durable Object `SYNC_ACCOUNTS`。公开版不预填地址（`src/main.js` 的
`DEFAULT_CLOUD_SYNC_SERVER_URL` 为空）：部署后在设置里填 Worker 地址，或首次启动时用环境变量
`CMM_SYNC_SERVER_URL` 预填。已经填过地址的设置不受影响。

本地端到端 QA（先在一个终端启动 Worker）：

```bash
npm run sync:dev -- --port 8787 --local
npm run qa:cloud
```

`qa:cloud` 会创建临时账号、上传密文、验证配对页、浏览器解密、URL fragment 清理、
IndexedDB 重载和手机单屏布局，最后删除临时 Durable Object 数据。

8787 端口被别的服务占用时（这台开发机上是 SideStore 源），换一个端口并用环境变量告诉脚本：

```bash
npx wrangler dev --config cloud/wrangler.jsonc --port 8799 --ip 127.0.0.1 --local --persist-to /tmp/cmm-wrangler-state
CMM_SYNC_QA_URL=http://127.0.0.1:8799 npm run qa:cloud -- /tmp/cmm-cloud.png
```

部署前先 `npx wrangler whoami`：登录令牌会过期，过期后要在终端里重新 `npx wrangler login`（浏览器授权）。

## 11. 本机运行数据

默认应用数据目录：

```text
~/Library/Application Support/glaudex/
```

（3.0.0 之前是 `~/Library/Application Support/codex-menu-meter/`，新版第一次启动时自动搬过来，见 6.8。）

常见文件：

| 文件 | 内容 |
| --- | --- |
| `settings.json` | 语言、外观、开机启动、平台开关、提醒与更新开关、手机访问密钥（2.0.0 起不含 API Key） |
| `usage-history.json` | 最近 30 天额度采样（最近 1 天是原始采样，更早的按 15 分钟合并） |
| `token-daily.json` | 每天的 token 分量汇总，最多 800 天（2.0.0） |
| `codex-archive-cache.json` | Codex 压缩会话的解析缓存（2.0.0） |
| `model-prices.json` | LiteLLM 价格表缓存（2.0.0） |
| `model-colors.json` | 型号配色登记表：每个型号分到的家族和颜色编号、各家用代表色的型号（3.0.1，见 6.8） |
| `alert-state.json` | 已发过的提醒、重置卡到期提醒记录、新版本检查结果 |
| `radar-cache.json` | 雷达数据缓存 |
| `touchbar-state.json` | Touch Bar 脱敏显示状态 |
| `touchbar-helper.log` | helper 启停、点击和自动切换日志 |
| `claude-reconnect.command` | 「重新连接 Claude」时生成、交给「终端」打开的登录脚本 |

钥匙串里另有两类条目：`Codex Menu Meter Cloud Sync`（云同步密钥）和 `Codex Menu Meter API Key`（Kimi / GLM
的 Key，2.0.0 起）。

这些文件含本机设置或敏感字段，不能复制到源码仓库、开发交接 ZIP 或公开 issue。

调试环境变量：

| 变量 | 用途 |
| --- | --- |
| `CMM_USER_DATA_DIR` | 使用独立 Electron 数据目录 |
| `CMM_DISABLE_TOUCHBAR=1` | 不启动 Touch Bar helper |
| `CMM_DEBUG_STATE_PATH` | 每 2 秒输出一次主状态快照 |
| `CMM_SYNC_SERVER_URL` | 新安装时预填加密云同步 Worker 地址 |
| `CMM_DEBUG_EVENTS=1` | 在控制台打印前台切换、面板开关等事件 |
| `KIMI_API_KEY` / `KIMI_CODING_API_KEY` | 钥匙串和设置里都没有 Kimi Key 时使用 |
| `GLM_API_KEY` / `ZHIPU_API_KEY` | 钥匙串和设置里都没有 GLM Key 时使用 |

## 12. 测试与视觉 QA

基础检查：

```bash
npm run lint
npm test
```

当前基线为 136 项单元测试。重点覆盖：

- Codex token 解析和子代理去重
- 5 小时/周 Token 周期边界与滚动窗口降级
- 增量会话读取
- 前台应用识别、手动覆盖和恢复自动切换
- 手机鉴权、SSE 断开和数据脱敏
- 平台配置升级兼容
- Claude 会话记录解析、去重和 token 口径
- Claude 凭据判断与官方额度解析、状态页解析、推送请求格式
- 面板窗口呈现与开关、用量节奏、四题榜单解析
- 云同步密钥派生、加解密、错误密钥拒绝与 HTTPS 校验
- Durable Object 首次绑定、鉴权、旧快照拒绝和删除
- Token 活动 7 天直方图的分色、分段、柱高和型号写法
- Codex `.jsonl.zst` 压缩会话的读取和缓存（2.0.0）
- 按天存档的分量记录、增量构建、合并、版本变化后重建和裁剪（2.0.0）
- 7 天和 1 年的分段、1 年折线的画法、周报的整理和排版、单日按小时分布和 5 小时窗口、存档与实时数据的拼接、环比的显示条件、额度去向的折算（`test/cards.test.js`，2.0.0）
- 周报的统计（上一个完整的自然周、最忙的一天和时段、模型和项目排名、周额度最低点）和 5 小时窗口的还原（`test/usage-recap.test.js`，2.0.0）
- LiteLLM 价格表的筛选、校验和 272K 分档（2.0.0）

依赖审计基线：

```bash
npm audit --omit=dev
```

当前生产依赖为 0 个已知漏洞。完整 `npm audit` 会报告 3 个开发/打包工具链的传递
依赖问题（`brace-expansion`、`fast-uri`、`tar`）；它们不进入生产依赖。后续可在单独
版本中运行 `npm audit fix`、重新构建双架构 DMG 并完成全套回归，不要在发布途中
直接改锁文件。

桌面截图 QA：

```bash
npm run qa:render -- test/fixtures/qa-state.json codex usage /tmp/cmm-usage.png
npm run qa:render -- test/fixtures/qa-state.json claude radar /tmp/cmm-claude-radar.png
```

`qa-render.js` 的常用环境变量：`CMM_QA_TOKEN_RANGE=week|month|year|recap` 切 Token 活动的范围，
`CMM_QA_OPEN_QUOTA=1` 展开额度明细，`CMM_QA_OPEN_TOKEN=1` 展开「统计详情」，`CMM_QA_MEASURE=1` 打印尺寸，
`CMM_QA_EVAL='<表达式>'` 截图前在页面里求值，`CMM_QA_APPEARANCE=dark` 深色。展开好几块明细时内容会超过面板上限，
脚本默认报「需要滚动」，加 `CMM_QA_ALLOW_SCROLL=1` 只截图。`CMM_QA_TOGGLE_QUOTA=N` 截图前点 N 次卡片右上角的切换按钮。
2.2.0 起每次运行用一个全新的临时数据目录（切换状态等存在 localStorage，不会带到下一次），页面里出现的报错会让脚本失败。
README 截图用 `scripts/make-demo-state.js` 生成的合成数据拍（演示数据里 Claude 有 Fable、Google 有 GPT/Claude 组的专项用量）。

手机 QA：

```bash
npm run qa:mobile -- test/fixtures/qa-state.json /tmp/cmm-mobile-qa
```

云同步 QA（需要本地 Worker 在 `8787` 端口运行）：

```bash
npm run qa:cloud -- /tmp/cmm-cloud.png
```

设置窗口 QA：

```bash
npm run qa:settings -- /tmp/cmm-settings.png
```

QA 脚本不仅截图，也会检查横向溢出、手机用量页纵向滚动、隐藏标题和动效残留。
生成截图后仍需人工查看文字裁切、按钮状态、色彩和底部余白。

## 13. 构建与发布

构建 Intel：

```bash
npm run build:intel-dmg
```

构建 Apple Silicon：

```bash
npm run build:apple-silicon-dmg
```

输出文件：

```text
dist/Glaudex-macOS26-Intel-<version>.dmg
dist/Glaudex-macOS26-AppleSilicon-<version>.dmg
```

构建脚本会：

1. 跑 `npm run build:native`：Touch Bar helper 和 `panel-window.node` 比源码新、且已含双架构时直接复用，
   要强制重编加 `CMM_FORCE_NATIVE_REBUILD=1`。
2. 用 electron-builder 构建目标架构应用。
3. 清理 Finder 扩展属性。
4. 验证 ad-hoc 签名。
5. 用 ULMO/LZMA 生成体积更小的 DMG。

当前包是 ad-hoc 签名，没有 Apple Developer ID 公证。对外正式分发前，需要补充
Developer ID、hardened runtime、entitlements 和 notarization 流程。

版本升级时至少同步：

- `package.json`
- `package-lock.json` 顶部两个版本字段
- `README.md` 的版本表和版本历史
- `docs/RELEASE-<version>.md`（新版本的发布说明）
- 本手册第 1 节的当前基线版本

`scripts/qa-settings.js` 从 2.0.0 起直接读 `package.json` 的版本，不用再手改。

### 13.1 GitHub Actions（2.0.0）

`.github/workflows/ci.yml` 在推送到 `main`、提交 PR 和手动触发时运行：

- `test`（ubuntu-latest，Node 24）：`npm ci`（设 `ELECTRON_SKIP_BINARY_DOWNLOAD=1`，不下载 Electron）、
  `npm run lint`、`npm test`。
- `package-macos`（macos-15，和本机打包用的 Xcode 16 同一代工具链）：`npm run build:native`，用 electron-builder
  打 Apple Silicon 版 `.app`（`--dir`，不出 DMG）到 `$RUNNER_TEMP`，验证签名，再用 `scripts/smoke-test.sh` 冒烟测试。

`scripts/smoke-test.sh <应用路径>` 本机也能跑：它用一个临时数据目录启动应用，设置里关掉所有联网和提醒功能，
等应用写出 `provider`、`tokenActivity.status` 为 `ok`、`history.status` 为 `ready` 的状态快照才算通过。
超时默认 90 秒（`CMM_SMOKE_TIMEOUT`），`CMM_SMOKE_KEEP=1` 保留临时目录便于排查。

## 14. 发布前检查清单

1. `npm run lint` 通过。
2. `npm test` 全部通过。
3. 桌面用量、桌面雷达、手机和设置截图无裁切。
4. `npm run build:native` 后 helper 为 `x86_64 arm64`。
5. Intel 应用主程序为 `x86_64`。
6. Apple Silicon 应用主程序为 `arm64`。
7. 两个 `.app` 均通过 `codesign --verify --deep --strict`。
8. DMG 名称和应用版本一致。
9. 在真实机器验证菜单栏点击、外部关闭、全屏菜单栏、Touch Bar 和开机启动。
10. 激活 Codex 后菜单栏与 Touch Bar 切到 GPT，且面板不展开。
11. 激活 Claude 后菜单栏与 Touch Bar 切到 CC，且面板不展开。
12. 激活 Finder/Safari 后当前平台保持不变。
13. 自动切换后手动选择不会在同一前台应用内被抢回。
14. 手机 Safari、主屏幕 PWA 和 Tailscale 地址均可访问。
15. 云端 Worker `/health`、首次配对、断网缓存与恢复轮询均可用。
16. Worker 存储和日志中没有恢复码、主密钥或明文快照。
17. 交付包不含 `settings.json`、OAuth token、API Key 或本机访问密钥。
18. 版本号、README 版本表和版本历史、`docs/RELEASE-<version>.md`、本手册第 1 节都已同步。
19. 桌面 GPT/Claude × 四种时间范围（7 天 / 30 天 / 1 年 / 周报）× 额度明细收起/展开：同一状态下面板尺寸相同，切换不跳；手机三档屏高下四种范围都在一屏内。
20. `bash scripts/smoke-test.sh <应用路径>` 通过（把 `HOME` 指向空目录可模拟 CI）。
21. 安装包里 app.asar 的 `src/` 与仓库逐文件一致；`package.json` 只差 electron-builder 去掉的 `scripts`、`devDependencies`、`build`。
22. 从上一版覆盖安装后，首次启动的回填能走完（`token-daily.json` 里两个平台的 `backfilled` 都是 true），记下用时和主进程内存峰值。
23. 推送后 GitHub Actions 的两个任务都通过。

## 15. 安装开发构建

先退出旧版本：

```bash
osascript -e 'tell application "Glaudex" to quit'
```

Intel 开发机：

```bash
ditto --norsrc \
  "dist/mac/Glaudex.app" \
  "/Applications/Glaudex.app"
```

Apple Silicon 开发机：

```bash
ditto --norsrc \
  "dist/mac-arm64/Glaudex.app" \
  "/Applications/Glaudex.app"
```

验证并启动：

```bash
codesign --verify --deep --strict "/Applications/Glaudex.app"
open -a "Glaudex"
```

覆盖应用不会删除 `~/Library/Application Support/glaudex`，因此现有设置和
手机访问密钥会保留。从 Codex Menu Meter 升级时，装好 Glaudex 后删掉 `/Applications/Codex Menu Meter.app`
（别只挪到别处：开机启动项可能跟着找到挪走的旧应用），数据目录由新版自己搬。

## 16. 常见故障

### 菜单栏与 Touch Bar 不同步

1. 查看 `touchbar-helper.log`。
2. 确认 helper 正在运行。
3. 检查 `touchbar-state.json` 的 `preferredProvider`。
4. 确认 helper 架构包含当前 CPU。
5. 检查 `touchbar-provider:` stdout 是否被 `main.js` 解析。

### 自动前台切换无效

1. 设置中确认“跟随前台应用”开启。
2. 用 `osascript` 查看真正的前台应用名称。
3. 检查 bundle ID 是否仍为当前规则中的值。
4. 查看日志是否出现 `foreground-provider:codex` 或 `foreground-provider:claude`。
5. 不要用高频轮询替换 NSWorkspace 激活事件。

### 自动切换意外展开面板

检查自动路径是否调用了 `togglePanel()`、`showPanelAnimated()` 或模拟 Tray 点击。
正确实现只能调用 `selectProvider(..., { source: "foreground" })`。

### 面板点击外部不关闭

检查全局 `pointer-down`、`handleGlobalPointerDown()`、窗口 bounds 和打开宽限时间。
`pointer-down` 由 Touch Bar helper 发出；helper 没在跑（例如用了 `CMM_DISABLE_TOUCHBAR=1`）时，只能靠失焦收起。
「跟随菜单栏收起」开着时，光标离开面板和菜单栏区域 0.7 秒也会收起（第 8 节）。

### 首次打开或切换卡顿

1. 保持面板预创建。
2. 网络刷新使用 `runRefreshOnce()` 合并。
3. 不在切换事件中同步扫描全部会话。
4. 动效应为短时、单层，避免持续 blur、box-shadow 或无限动画。
5. 使用 DevTools/Activity Monitor 确认是主进程 I/O 还是 GPU 合成。

### 手机主屏幕提示密钥无效

检查动态 manifest 的 `start_url` 是否包含 token，以及 Cookie 是否因更换密钥失效。
从电脑设置页重新复制链接或旋转密钥后，需要重新添加主屏幕图标。

云同步模式不使用本地访问 token。若云同步主屏幕页要求配对，请在设置中复制恢复码，
输入一次后会保存到该 PWA 的 IndexedDB；不要把恢复码改放到 query 参数。

### 加密云同步失败

1. `npx wrangler whoami` 确认部署账号。
2. `curl https://<worker>/health` 检查 Worker。
3. 设置中确认 Worker 地址为 HTTPS，且没有额外路径。
4. 钥匙串中检查 `Codex Menu Meter Cloud Sync`。
5. 本地运行 `npm run sync:dev -- --port 8787 --local` 和 `npm run qa:cloud`。
6. 鉴权失效时使用“重置配对”，不要复用旧手机恢复码。

### Claude 额度无法读取

1. 检查 `~/.claude/.credentials.json`。
2. 检查钥匙串 `Claude Code-credentials`。
3. 检查 access token 过期时间和 refresh token。
4. 记录官方接口错误，不能用本地 token 伪造额度。
5. 凭据失效或缺失（`claude-auth-expired`、`claude-no-creds`）时，面板显示「重新连接」卡片。点它会生成
   `claude-reconnect.command` 交给「终端」运行 `claude auth login --claudeai`，登录由用户在浏览器里完成。
   断连期间每 8 秒读一次本机凭据（不联网），发现重新登录后自动恢复。

## 17. 包体维护

项目目录当前体积主要来自历史产物，而不是源码：

- `dist`：历代 DMG 和 QA 截图
- `backups`：历代完整 `.app`
- `node_modules`：可由 `npm ci` 重建

建议长期保留：

- 完整源码
- 当前版本 Intel/Apple Silicon DMG
- 上一个稳定版本 DMG
- 当前维护手册和校验文件

建议归档到外置存储或单独压缩：

- 更早的 DMG
- 旧 `.app` 备份
- 历史 QA 截图

不要在未确认用户已备份前直接删除 `dist` 或 `backups`。开发交接 ZIP 应始终排除
`node_modules`、`dist`、`backups`、`.DS_Store` 和本机应用数据。

## 18. 当前 2.0.0 验证状态

- JavaScript 语法检查：通过
- 单元测试：136/136 通过；另在 UTC、洛杉矶、基里蒂马蒂三个时区和模拟 Linux 平台下各跑过一遍
- 桌面面板（合成数据）：GPT/Claude × 四种时间范围（7 天 / 30 天 / 1 年 / 周报）× 额度明细收起/展开共 16 种组合，收起 522、展开 714，额度卡宽 185，Token 活动卡 378×214，无溢出；1 年折线的圆点和折线位置误差为 0，周报五行都没有截断；单日按小时分布两个平台都是 94px；深色外观、按钮悬停显示、强制出现滚动条时宽度不变都核对过
- 真实面板窗口：反复展开、收起，两个平台宽度不变；真实数据下展开后 GPT、Claude 一样高
- 手机页面：390×844、375×667、320×568 三档下四种范围都在一屏内，底边在各范围之间一致（725 / 548 / 472）；深色外观看过
- Touch Bar helper 和 `panel-window.node`：`x86_64 arm64`；Touch Bar helper 源码未变时会复用已校验的 universal 二进制，需强制重编译时设置 `CMM_FORCE_NATIVE_REBUILD=1`
- Intel 应用主程序 `x86_64`，Apple Silicon 应用主程序 `arm64`，两个都通过 `codesign --verify --deep --strict`
- 冒烟测试：打好的 Intel 版在空用户目录下 26 秒通过
- 本机从 1.1.1 覆盖安装：约 88 秒补完历史，主进程内存峰值约 400 MB，之后回落到约 190 MB；价格表取到 135 个型号；新版本检查正常
- API Key 钥匙串迁移：用测试 Key 验证过成功和失败两条路径
- 没验证：Apple Silicon 实机；真实 Kimi / GLM Key 的迁移；Apple 公证（安装包是 ad-hoc 签名）
- 前台自动切换、全屏菜单栏、Touch Bar 的实机检查：2.0.0 没有改 `foreground-provider.js`、`panel-window.js` 和 `native/`，本版没有重测，沿用 1.0.0 时的结论
