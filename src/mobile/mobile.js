'use strict';

// ============================================================================
// Glaudex 手机网页端（只读 · 复用 ui.css / charts.js / cards.js / token-week.js / usage-pace.js）
// 连接、事件流、鉴权、云同步与本地缓存逻辑原样保留，仅升级展示与交互层。
// ============================================================================

const APP_VERSION = '5.1.0';

const PROVIDER_META = {
  codex: { id: 'codex', label: 'GPT', switchLabel: 'GPT', colorFamily: 'gpt', resetTab: true, radar: true, noQuota: false, lightHero: '#0a58ca', darkHero: '#133478' },
  claude: { id: 'claude', label: 'Claude', switchLabel: 'Claude', colorFamily: 'claude', resetTab: true, radar: false, noQuota: false, lightHero: '#9a4722', darkHero: '#5b2814' },
  antigravity: { id: 'antigravity', label: 'Google', switchLabel: 'Google', colorFamily: 'google', resetTab: true, radar: false, noQuota: false, lightHero: '#256c3b', darkHero: '#164526' },
  kimi: { id: 'kimi', label: 'Kimi', switchLabel: 'Kimi', colorFamily: 'kimi', resetTab: true, radar: false, noQuota: false, lightHero: '#5b2fc9', darkHero: '#341e73' },
  deepseek: { id: 'deepseek', label: 'DeepSeek', switchLabel: 'DeepSeek', colorFamily: 'deepseek', resetTab: true, radar: false, noQuota: true, lightHero: '#0369a1', darkHero: '#0c3e5e' },
  glm: { id: 'glm', label: 'GLM', switchLabel: 'GLM', colorFamily: 'glm', resetTab: true, radar: false, noQuota: false, lightHero: '#0f766e', darkHero: '#114440' },
  qwen: { id: 'qwen', label: 'Qwen', switchLabel: 'Qwen', colorFamily: 'qwen', resetTab: true, radar: false, noQuota: true, lightHero: '#4338ca', darkHero: '#272070' },
  minimax: { id: 'minimax', label: 'MiniMax', switchLabel: 'MiniMax', colorFamily: 'minimax', resetTab: true, radar: false, noQuota: false, lightHero: '#be123c', darkHero: '#6b1029' }
};

const TEXT = {
  'zh-CN': {
    appTitle: 'Glaudex',
    providerNav: '模型平台',
    viewNav: '视图',
    connecting: '正在连接 Mac',
    live: 'Mac 在线 · 实时同步',
    offline: 'Mac 已离线',
    cloudConnecting: '正在读取加密快照',
    cloudLive: '加密同步 · {time}',
    cloudOffline: '云端暂不可用 · 上次 {time}',
    cloudMacStale: 'Mac 暂未上传 · 上次 {time}',
    keyInvalid: '访问密钥已失效',
    unauthorized: '访问密钥无效，请从电脑端重新复制链接',
    refreshing: '正在让 Mac 刷新数据',
    refreshFailed: '刷新请求失败',
    pairingKicker: '端到端加密',
    pairingTitle: '连接用量面板',
    pairingCopy: '扫描电脑设置中的二维码，或输入恢复码。',
    pairingInput: '恢复码',
    pairingSubmit: '连接',
    pairingNote: '密钥只保存在这个浏览器中',
    pairingInvalid: '恢复码无效，请从电脑端重新复制',
    pairingMemoryOnly: '此浏览器无法保存配对，关闭后请重新扫码',
    pairingFailed: '连接失败，请稍后重试',
    unpair: '解除此设备',
    unpairFailed: '无法清除配对，请在浏览器设置中清除此网站的数据。',
    unpairConfirm: '解除后需要重新扫描二维码才能查看。确定继续吗？',

    navUsage: '用量',
    navReset: '重置',
    navRadar: '雷达',
    refresh: '刷新',
    close: '关闭',
    retry: '重试',
    details: '明细',
    fiveHourLeft: '5 小时剩余',
    weekLeft: '一周剩余',
    unlimited: '无限制',
    codexNo5hLimit: 'Codex 已取消 5 小时限制',
    notStarted: '未开始',
    notStartedHint: '发第一条消息后开始计时',
    exhausted: '已用完',
    noQuotaTitle: '按量计费',
    balanceTitle: '账户余额',
    todayTokens: '今天',
    recent7d: '近 7 天',
    recent30d: '近 30 天',
    recent1y: '近 1 年',
    lastWeek: '上周',
    thisMonthToDate: '{m} 月（到今天）',
    tabQuota: '额度',
    tab7d: '7 天',
    tab30d: '30 天',
    tab1y: '1 年',
    tabRecap: '周报',
    barUnit: '柱顶单位 {u}',
    todayShort: '今天',
    weekShort: '本周',
    otherShort: '其余',
    otherModels: '其余 {n} 个',
    noUsage: '暂无用量',
    noDataDay: '这一天没有用量',
    noDataMonth: '这个月没有用量',
    less: '少',
    more: '多',
    busiestDay: '用得最多',
    activeDays: '有用量',
    longestStreak: '最长连续',
    daysCount: '{n} 天',
    activeDaysRatio: '{n}/{total} 天',
    activeDaysShort: '{n} 天有用量',
    busiestWeekLine: '最高一周 {range} · {total}',
    hitSummary: '命中 {hit}',
    sessionsShort: '{n} 个会话',
    fullRecap: '完整周报',
    recapBusiest: '最忙',
    recapPeak: '高峰',
    recapModel: '型号',
    recapProject: '项目',
    recapLow: '周额度最低',
    recapLowVal: '剩 {left}%',
    vsPace: '周额度和匀速比',
    aheadPace: '多剩 {n}',
    behindPace: '少剩 {n}',
    pointsUnit: '个点',
    atThisPace: '照这个速度',
    wontRunOut: '重置前用不完',
    runOutOn: '{date} 用完',
    runOutSoon: '照这样 {t}后用完',
    weekRunOutSoon: '{t}后用完',
    weekExhaustedBack: '{time} 恢复',
    justStarted: '窗口刚开始',
    quotaNeedHistory: '刚开窗，再等几分钟看趋势',
    every5hWindow: '每个 5 小时窗口',
    nowLabel: '现在',
    resetAxis: '{date} 重置',
    resetIn: '{t}后重置',
    resetAt: '{date} {weekday} {time} 重置',
    resetAtShort: '{date} {time} 重置',
    resetToday: '今天 {time} 重置',
    resetTomorrow: '明天 {time} 重置',
    remainingShort: '剩 {n}%',
    inTime: '{t}后',
    nowShort: '现在',

    // 离线与特殊情况提示条
    offlineBanner: '连不上 Mac，显示 {time} 的数',
    offlineBannerNoTime: '连不上 Mac',
    staleBanner: '额度暂时没读到，显示 {time} 的数',
    heldBanner: 'Antigravity 没开，显示 {time} 的数',
    authExpiredBanner: 'Claude 登录已过期，请在电脑端重新登录',
    serviceIssueBanner: '{name} 官方服务异常：{desc}',
    serviceIssueNoDetail: '{name} 官方服务{level}',
    serviceLevel_minor: '局部异常',
    serviceLevel_major: '大范围故障',
    serviceLevel_critical: '严重故障',
    serviceLevel_maintenance: '维护中',
    statusPageShort: '状态页',
    scanningBanner: '正在扫描本机日志（{done}/{total}）',
    firstScanHint: '首次启动正在整理本机记录，几秒后自动更新',
    noQuotaAvailableBanner: '当前还没有读到额度数据',
    loadingShort: '正在读取…',
    loadingQuotaHint: '正在获取额度数据，稍后自动更新',
    loadingActivityHint: '正在读取本机用量日志…',
    activityErrorTitle: '没读到本机用量',
    balanceToppedUp: '充值 {v}',
    balanceGranted: '赠金 {v}',
    statusPaused: '已暂停',
    statusUnavailable: '暂不可用',
    statusPending: '待生效',
    noExpiryShort: '无到期日',
    fiveHourScoped: '5 小时额度 · {scope}',

    // 明细页
    quotaDetailTitle: '额度明细',
    planPrefix: '套餐 {plan}',
    colTotal: '总量',
    colIo: '读写',
    colHit: '命中',
    colSession: '会话',
    colEstCost: '折算费用',
    row5h: '5 小时',
    rowWeek: '本周',
    whereWeekWent: '这周的额度去了哪',
    fromWhichSurface: '从哪个入口用的',
    pctOfWeek: '占周额度',
    byHour: '按小时',
    peakRange: '高峰 {a}–{b} 点',
    byModel: '按型号',
    byProject: '按项目',
    normalChatsNote: '普通对话 {n} 个，OpenAI 不提供用量。',
    priceEstimateNote: '费用按 {date} 的公开牌价估算，订阅已经包含，不会另外扣。',
    recapFootnote: '只算本机日志，周一到周日。额度最低点只看应用开着时的记录。',
    mobileReadOnlyFoot: '{time} 从 Mac 读到 · Glaudex {version} · 只读',
    monthLabel: '{m} 月',
    prevDay: '前一天',
    nextDay: '后一天',
    prevMonth: '前一月',
    nextMonth: '后一月',
    vsPrevWeekMore: '比前一周多 {n}%',
    vsPrevWeekLess: '比前一周少 {n}%',
    chatCowork: '对话 · Cowork',
    claudeCode: 'Claude Code',

    // 重置页（只读）
    resetCountdown5h: '5 小时额度还有',
    resetCountdownWeek: '周额度还有',
    resetCardsHead: '重置卡',
    cardsUnit: '张',
    earliestExpire: '最早 {date} 到期',
    noResetCardsShort: '暂无重置卡',
    noAutoResetTitle: '额度窗口',
    noAutoResetWord: '没有',
    noAutoResetHint: '{name} 没有会自动重置的额度',
    addOnMac: '在 Mac 上添加',
    officialResetFull: '完全重置',
    officialReset5h: '5 小时重置',
    officialResetWeek: '一周重置',
    manualRecord: '手动记录',
    cardExpireIn: '{date} 到期 · 还有 {t}',
    cardExpired: '{date} 已过期',
    withheldClaude: '官方接口没把重置卡给到 Glaudex，这里只列你手动记的。',
    withheldGoogle: 'Google 还没开放重置卡接口，这里只列你手动记的。',
    upcomingHead: '接下来',
    officialUsagePage: '官方用量页',
    cardExpireEvent: '{n} 张重置卡到期',
    fiveHourQuotaName: '5 小时额度',
    weekQuotaName: '周额度',
    weekQuotaScoped: '周额度 · {scope}',
    dayUnit: '天',
    hourUnit: '时',
    minUnit: '分',

    // 雷达页
    goalSmart: '最聪明',
    goalValue: '最划算',
    goalFast: '最快',
    quotaWorth: '额度折算',
    perTaskMeta: '每题 {cost} · {time}',
    costVsScore: '费用和分数',
    topLeftBest: '越靠左上越好',
    allModelsBtn: '全部型号',
    recommendLine: '125 分以上才推荐',
    byTaskBtn: '四题得分',
    detailBtn: '明细',
    tryCheaper: '换成 <b>{effort}</b>，只低 {pts} 分，费用省 {pct}%',
    noCheaperHint: '同型号里没有更省又差不多的档位',
    scoreTab: '分数',
    costTab: '费用',
    timeTab: '耗时',
    matrixHintScore: '满分 150，越醒目分越高',
    matrixHintCost: '每题平均费用（美元），越醒目越省',
    matrixHintTime: '每题平均耗时（分钟），越醒目越快',
    showOlderModels: '再看 {n} 个旧型号',
    hideOlderModels: '收起旧型号',
    openRadarSite: '打开 Codex Radar（第三方评测）',
    totalScore: '总分',
    costPerTask: '每题费用',
    timePerTask: '每题耗时',
    fourTasksHead: '四道题',
    taskCombined: '秦始皇',
    taskPompeii: '庞贝',
    taskPelican: '鹈鹕',
    taskCandy: '糖果',
    radarBatchNote: '雷达站 {date} 批次，每档只测 4 题，差几分不算数。费用按 API 价估算，不是订阅实扣。',
    worthTitle: '一周额度折合多少 API 费用',
    worthNote: '方块面积就是金额。{date} 的估算，Plus 和 5x Pro 按 20x Pro 推算。',
    todayModelsHead: '今天各型号',
    radarStaleBanner: '雷达分数停在 {date}，不是最新的',
    radarPartialBanner: '这一批判完了 {n}/{total} 档，其余先不列',
    radarDropBanner: '{model} 下降 {delta} 分，请留意',
    radarErrBanner: '雷达暂时没读到，显示上次的分数',
    radarNoDataTitle: '雷达暂时没有数据',
    radarNoDataBody: '雷达站下线或停更了，恢复后会自动接上。用量和额度不受影响。',
    openRadarShort: '打开雷达站',
    cent1: '1 美分',
    cent10: '10 美分',
    dollar1: '1 美元',
    minUnitFull: '分钟',
    secUnitFull: '秒',
    hourUnitFull: '小时',
    weekdays: ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  },
  'en-US': {
    appTitle: 'Glaudex',
    providerNav: 'Providers',
    viewNav: 'Views',
    connecting: 'Connecting to Mac',
    live: 'Mac online · Live',
    offline: 'Mac offline',
    cloudConnecting: 'Loading encrypted snapshot',
    cloudLive: 'Encrypted sync · {time}',
    cloudOffline: 'Cloud unavailable · Last {time}',
    cloudMacStale: 'Mac paused · Last {time}',
    keyInvalid: 'Access key invalid',
    unauthorized: 'Access key is invalid. Copy a fresh link from Mac settings.',
    refreshing: 'Refreshing from Mac',
    refreshFailed: 'Refresh failed',
    pairingKicker: 'End-to-end encrypted',
    pairingTitle: 'Connect Usage Panel',
    pairingCopy: 'Scan the QR code in Mac settings, or paste your recovery code.',
    pairingInput: 'Recovery code',
    pairingSubmit: 'Connect',
    pairingNote: 'Key stays only in this browser',
    pairingInvalid: 'Invalid recovery code. Copy it again from Mac.',
    pairingMemoryOnly: 'Browser storage unavailable; rescan after closing.',
    pairingFailed: 'Connection failed. Try again later.',
    unpair: 'Unpair device',
    unpairFailed: 'Could not clear pairing. Clear site data in browser settings.',
    unpairConfirm: 'Unpair this device? You will need to scan the QR code again.',

    navUsage: 'Usage',
    navReset: 'Reset',
    navRadar: 'Radar',
    refresh: 'Refresh',
    close: 'Close',
    retry: 'Retry',
    details: 'Details',
    fiveHourLeft: '5-hour left',
    weekLeft: 'Weekly left',
    unlimited: 'Unlimited',
    codexNo5hLimit: 'Codex removed 5-hour limit',
    notStarted: 'Not started',
    notStartedHint: 'Timer starts on your first message',
    exhausted: 'Used up',
    noQuotaTitle: 'Pay as you go',
    balanceTitle: 'Balance',
    todayTokens: 'Today',
    recent7d: 'Last 7 days',
    recent30d: 'Last 30 days',
    recent1y: 'Last year',
    lastWeek: 'Last week',
    thisMonthToDate: '{monthEn} (to date)',
    tabQuota: 'Quota',
    tab7d: '7 days',
    tab30d: '30 days',
    tab1y: '1 year',
    tabRecap: 'Weekly',
    barUnit: 'Top labels in {u}',
    todayShort: 'Today',
    weekShort: 'Week',
    otherShort: 'Other',
    otherModels: '{n} more',
    noUsage: 'No usage',
    noDataDay: 'No usage on this day',
    noDataMonth: 'No usage in this month',
    less: 'Less',
    more: 'More',
    busiestDay: 'Busiest day',
    activeDays: 'Active',
    longestStreak: 'Longest streak',
    daysCount: '{n} days',
    activeDaysRatio: '{n}/{total} days',
    activeDaysShort: '{n} active days',
    busiestWeekLine: 'Peak week {range} · {total}',
    hitSummary: 'Hits {hit}',
    sessionsShort: '{n} sessions',
    fullRecap: 'Full report',
    recapBusiest: 'Busiest',
    recapPeak: 'Peak',
    recapModel: 'Top model',
    recapProject: 'Project',
    recapLow: 'Weekly low',
    recapLowVal: '{left}% left',
    vsPace: 'Vs. steady pace',
    aheadPace: '+{n}',
    behindPace: '−{n}',
    pointsUnit: ' pts',
    atThisPace: 'At this pace',
    wontRunOut: 'Lasts to reset',
    runOutOn: 'Empty {date}',
    runOutSoon: 'Empty in {t}',
    weekRunOutSoon: 'Empty in {t}',
    weekExhaustedBack: 'Back {time}',
    justStarted: 'Window just started',
    quotaNeedHistory: 'Just started, waiting for samples',
    every5hWindow: 'Each 5h window',
    nowLabel: 'Now',
    resetAxis: 'Resets {date}',
    resetIn: 'Resets in {t}',
    resetAt: 'Resets {date} {weekday} {time}',
    resetAtShort: 'Resets {date} {time}',
    resetToday: 'Resets today {time}',
    resetTomorrow: 'Resets tomorrow {time}',
    remainingShort: '{n}% left',
    inTime: 'in {t}',
    nowShort: 'now',

    offlineBanner: 'Can’t reach Mac · showing {time}',
    offlineBannerNoTime: 'Can’t reach Mac',
    staleBanner: 'Quota unreachable · showing {time}',
    heldBanner: 'Antigravity closed · showing {time}',
    authExpiredBanner: 'Claude sign-in expired · re-sign on Mac',
    serviceIssueBanner: '{name} service issue: {desc}',
    serviceIssueNoDetail: '{name} status: {level}',
    serviceLevel_minor: 'degraded',
    serviceLevel_major: 'major outage',
    serviceLevel_critical: 'critical outage',
    serviceLevel_maintenance: 'maintenance',
    statusPageShort: 'Status',
    scanningBanner: 'Scanning local logs ({done}/{total})',
    firstScanHint: 'Indexing local logs, updating shortly',
    noQuotaAvailableBanner: 'Waiting for quota data',
    loadingShort: 'Loading…',
    loadingQuotaHint: 'Fetching quota data, updating shortly',
    loadingActivityHint: 'Reading local usage logs…',
    activityErrorTitle: 'Could not read local usage',
    balanceToppedUp: 'Top-up {v}',
    balanceGranted: 'Bonus {v}',
    statusPaused: 'Paused',
    statusUnavailable: 'Unavailable',
    statusPending: 'Pending',
    noExpiryShort: 'No expiry',
    fiveHourScoped: '5-hour · {scope}',

    quotaDetailTitle: 'Quota details',
    planPrefix: 'Plan {plan}',
    colTotal: 'Total',
    colIo: 'I/O',
    colHit: 'Hit',
    colSession: 'Sessions',
    colEstCost: 'Est. cost',
    row5h: '5-hour',
    rowWeek: 'This week',
    whereWeekWent: 'Where this week’s quota went',
    fromWhichSurface: 'By surface',
    pctOfWeek: 'of week',
    byHour: 'By hour',
    peakRange: 'peak {a}–{b}h',
    byModel: 'By model',
    byProject: 'By project',
    normalChatsNote: '{n} regular chats (OpenAI doesn’t report tokens).',
    priceEstimateNote: 'Estimated from {date} public API pricing; included in your plan.',
    recapFootnote: 'Local logs only, Mon–Sun. Weekly low only tracks while app runs.',
    mobileReadOnlyFoot: 'Read from Mac at {time} · Glaudex {version} · read-only',
    monthLabel: '{monthEn}',
    prevDay: 'Previous day',
    nextDay: 'Next day',
    prevMonth: 'Previous month',
    nextMonth: 'Next month',
    vsPrevWeekMore: '+{n}% vs. prior week',
    vsPrevWeekLess: '−{n}% vs. prior week',
    chatCowork: 'Chats · Cowork',
    claudeCode: 'Claude Code',

    resetCountdown5h: '5-hour resets in',
    resetCountdownWeek: 'Weekly resets in',
    resetCardsHead: 'Reset cards',
    cardsUnit: '',
    earliestExpire: 'Next exp {date}',
    noResetCardsShort: 'No reset cards',
    noAutoResetTitle: 'Quota window',
    noAutoResetWord: 'None',
    noAutoResetHint: '{name} has no auto-resetting quota',
    addOnMac: 'Add on Mac',
    officialResetFull: 'Full reset',
    officialReset5h: '5-hour reset',
    officialResetWeek: 'Weekly reset',
    manualRecord: 'Manual note',
    cardExpireIn: 'Exp {date} · {t} left',
    cardExpired: 'Expired {date}',
    withheldClaude: 'Claude doesn’t expose reset cards to Glaudex; manual notes only.',
    withheldGoogle: 'Google hasn’t opened reset cards yet; manual notes only.',
    upcomingHead: 'Upcoming',
    officialUsagePage: 'Official usage',
    cardExpireEvent: '{n} reset card(s) expire',
    fiveHourQuotaName: '5-hour quota',
    weekQuotaName: 'Weekly quota',
    weekQuotaScoped: 'Weekly · {scope}',
    dayUnit: 'd',
    hourUnit: 'h',
    minUnit: 'm',

    goalSmart: 'Smartest',
    goalValue: 'Best value',
    goalFast: 'Fastest',
    quotaWorth: 'Quota value',
    perTaskMeta: '{cost} · {time} per task',
    costVsScore: 'Cost vs. score',
    topLeftBest: 'top left is best',
    allModelsBtn: 'All models',
    recommendLine: 'Recommended: 125+',
    byTaskBtn: 'By task',
    detailBtn: 'Details',
    tryCheaper: 'Try <b>{effort}</b>: {pts} pts lower, {pct}% cheaper',
    noCheaperHint: 'No cheaper tier with similar score',
    scoreTab: 'Score',
    costTab: 'Cost',
    timeTab: 'Time',
    matrixHintScore: 'Out of 150, brighter is higher',
    matrixHintCost: 'Avg USD per task, brighter is cheaper',
    matrixHintTime: 'Avg minutes per task, brighter is faster',
    showOlderModels: 'Show {n} older',
    hideOlderModels: 'Hide older',
    openRadarSite: 'Open Codex Radar (third-party)',
    totalScore: 'Score',
    costPerTask: 'Cost / task',
    timePerTask: 'Time / task',
    fourTasksHead: 'Four tasks',
    taskCombined: 'Qin',
    taskPompeii: 'Pompeii',
    taskPelican: 'Pelican',
    taskCandy: 'Candy',
    radarBatchNote: 'Radar {date} batch, 4 tasks per tier; small gaps are noise. API estimate, not billed.',
    worthTitle: 'Weekly quota API value',
    worthNote: 'Square area = value. {date} estimate; Plus & 5x scaled from 20x Pro.',
    todayModelsHead: 'Today by model',
    radarStaleBanner: 'Radar scores stopped on {date}',
    radarPartialBanner: 'Graded {n}/{total} tiers; rest omitted',
    radarDropBanner: '{model} dropped {delta} pts',
    radarErrBanner: 'Radar unreachable · showing last scores',
    radarNoDataTitle: 'Radar temporarily unavailable',
    radarNoDataBody: 'Codex Radar is offline or paused. Usage and quotas are unaffected.',
    openRadarShort: 'Open Radar',
    cent1: '1¢',
    cent10: '10¢',
    dollar1: '$1',
    minUnitFull: 'min',
    secUnitFull: 's',
    hourUnitFull: 'h',
    weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  },
  'ja-JP': {
    appTitle: 'Glaudex',
    providerNav: 'プラットフォーム',
    viewNav: '表示',
    connecting: 'Mac に接続中',
    live: 'Mac 接続中 · ライブ',
    offline: 'Mac オフライン',
    cloudConnecting: '暗号化スナップショット読込中',
    cloudLive: '暗号化同期 · {time}',
    cloudOffline: 'クラウド未接続 · 前回 {time}',
    cloudMacStale: 'Mac 停止中 · 前回 {time}',
    keyInvalid: 'アクセスキーが無効です',
    unauthorized: 'キーが無効です。Mac の設定からリンクをコピーしてください。',
    refreshing: 'Mac のデータを更新中',
    refreshFailed: '更新に失敗しました',
    pairingKicker: 'エンドツーエンド暗号化',
    pairingTitle: '使用量パネルに接続',
    pairingCopy: 'Mac 設定の QR コードをスキャンするか、復元コードを入力してください。',
    pairingInput: '復元コード',
    pairingSubmit: '接続',
    pairingNote: 'キーはこのブラウザにのみ保存されます',
    pairingInvalid: '復元コードが無効です。Mac から再コピーしてください。',
    pairingMemoryOnly: '保存不可のため、閉じると再スキャンが必要です。',
    pairingFailed: '接続できませんでした。しばらくして再試行してください。',
    unpair: 'この端末を解除',
    unpairFailed: '解除できません。ブラウザ設定でサイトデータを消去してください。',
    unpairConfirm: '解除すると再スキャンが必要です。続けますか？',

    navUsage: '使用量',
    navReset: 'リセット',
    navRadar: 'レーダー',
    refresh: '更新',
    close: '閉じる',
    retry: '再試行',
    details: '詳細',
    fiveHourLeft: '5時間 残り',
    weekLeft: '週間 残り',
    unlimited: '無制限',
    codexNo5hLimit: 'Codex は 5 時間制限なし',
    notStarted: '未開始',
    notStartedHint: '最初の送信からカウント開始',
    exhausted: '使い切り',
    noQuotaTitle: '従量課金',
    balanceTitle: '残高',
    todayTokens: '今日',
    recent7d: '直近7日',
    recent30d: '直近30日',
    recent1y: '直近1年',
    lastWeek: '先週',
    thisMonthToDate: '{m}月（今日まで）',
    tabQuota: '枠',
    tab7d: '7日',
    tab30d: '30日',
    tab1y: '1年',
    tabRecap: '週報',
    barUnit: '棒上単位 {u}',
    todayShort: '今日',
    weekShort: '今週',
    otherShort: 'その他',
    otherModels: '他 {n} 件',
    noUsage: '使用なし',
    noDataDay: 'この日の使用量はありません',
    noDataMonth: 'この月の使用量はありません',
    less: '少',
    more: '多',
    busiestDay: '最多の日',
    activeDays: '使用日',
    longestStreak: '最長連続',
    daysCount: '{n}日',
    activeDaysRatio: '{n}/{total}日',
    activeDaysShort: '使用 {n}日',
    busiestWeekLine: '最多の週 {range} · {total}',
    hitSummary: 'ヒット {hit}',
    sessionsShort: '{n} 件',
    fullRecap: '週報の詳細',
    recapBusiest: '最多',
    recapPeak: 'ピーク',
    recapModel: 'モデル',
    recapProject: 'プロジェクト',
    recapLow: '週間枠の最低',
    recapLowVal: '残り {left}%',
    vsPace: '一定ペースとの差',
    aheadPace: '+{n}',
    behindPace: '−{n}',
    pointsUnit: 'pt',
    atThisPace: 'このペースだと',
    wontRunOut: 'リセットまで持つ',
    runOutOn: '{date} に枯渇',
    runOutSoon: 'あと {t} で枯渇',
    weekRunOutSoon: '{t}で終了',
    weekExhaustedBack: '{time} に回復',
    justStarted: '開始直後',
    quotaNeedHistory: '開始直後のため集計中',
    every5hWindow: '5時間枠ごと',
    nowLabel: '現在',
    resetAxis: '{date} リセット',
    resetIn: '{t}後にリセット',
    resetAt: '{date} {weekday} {time} リセット',
    resetAtShort: '{date} {time} リセット',
    resetToday: '今日 {time} リセット',
    resetTomorrow: '明日 {time} リセット',
    remainingShort: '残り {n}%',
    inTime: '{t}後',
    nowShort: '今',

    offlineBanner: 'Mac に接続できず {time} の数値を表示',
    offlineBannerNoTime: 'Mac に接続できません',
    staleBanner: '枠を取得できず {time} の数値を表示',
    heldBanner: 'Antigravity 未起動 · {time} 時点',
    authExpiredBanner: 'Claude のログイン期限切れ · Mac で再ログイン',
    serviceIssueBanner: '{name} 公式障害：{desc}',
    serviceIssueNoDetail: '{name} 公式ステータス：{level}',
    serviceLevel_minor: '一部障害',
    serviceLevel_major: '大規模障害',
    serviceLevel_critical: '重大障害',
    serviceLevel_maintenance: 'メンテナンス中',
    statusPageShort: '状況',
    scanningBanner: 'ローカルログ走査中（{done}/{total}）',
    firstScanHint: '初回ログを整理中、数秒後に自動更新',
    noQuotaAvailableBanner: '枠データを待機中',
    loadingShort: '読み込み中…',
    loadingQuotaHint: '枠データを取得中、まもなく更新されます',
    loadingActivityHint: 'ローカル使用量ログを読み込み中…',
    activityErrorTitle: 'ローカル使用量を読めませんでした',
    balanceToppedUp: 'チャージ {v}',
    balanceGranted: '付与 {v}',
    statusPaused: '一時停止',
    statusUnavailable: '利用不可',
    statusPending: '有効化待ち',
    noExpiryShort: '期限なし',
    fiveHourScoped: '5時間枠 · {scope}',

    quotaDetailTitle: '枠の詳細',
    planPrefix: 'プラン {plan}',
    colTotal: '合計',
    colIo: '入出力',
    colHit: 'ヒット',
    colSession: '会話',
    colEstCost: '換算費用',
    row5h: '5時間',
    rowWeek: '今週',
    whereWeekWent: '今週の枠の内訳',
    fromWhichSurface: '利用元別',
    pctOfWeek: '週間枠比',
    byHour: '時間帯別',
    peakRange: 'ピーク {a}–{b}時',
    byModel: 'モデル別',
    byProject: 'プロジェクト別',
    normalChatsNote: '通常チャット {n} 件（OpenAI は使用量非公開）。',
    priceEstimateNote: '{date} の公開 API 価格で換算。サブスクに含まれ追加課金なし。',
    recapFootnote: 'ローカルログのみ（月〜日）。週間枠の最低値はアプリ起動中のみ記録。',
    mobileReadOnlyFoot: '{time} に Mac から取得 · Glaudex {version} · 閲覧のみ',
    monthLabel: '{m}月',
    prevDay: '前の日',
    nextDay: '次の日',
    prevMonth: '前の月',
    nextMonth: '次の月',
    vsPrevWeekMore: '前週比 +{n}%',
    vsPrevWeekLess: '前週比 −{n}%',
    chatCowork: 'チャット · Cowork',
    claudeCode: 'Claude Code',

    resetCountdown5h: '5時間枠リセットまで',
    resetCountdownWeek: '週間枠リセットまで',
    resetCardsHead: 'リセットカード',
    cardsUnit: '枚',
    earliestExpire: '最短 {date} 期限',
    noResetCardsShort: 'カードなし',
    noAutoResetTitle: 'リセット枠',
    noAutoResetWord: 'なし',
    noAutoResetHint: '{name} には自動リセット枠がありません',
    addOnMac: 'Mac で追加',
    officialResetFull: '完全リセット',
    officialReset5h: '5時間リセット',
    officialResetWeek: '週間リセット',
    manualRecord: '手動メモ',
    cardExpireIn: '{date} 期限 · 残り {t}',
    cardExpired: '{date} 期限切れ',
    withheldClaude: '公式 API がカード情報を返さないため、手動メモのみ表示。',
    withheldGoogle: 'Google はリセットカード API 未公開のため、手動メモのみ表示。',
    upcomingHead: '予定',
    officialUsagePage: '公式使用量',
    cardExpireEvent: 'カード {n} 枚の期限',
    fiveHourQuotaName: '5時間枠',
    weekQuotaName: '週間枠',
    weekQuotaScoped: '週間枠 · {scope}',
    dayUnit: '日',
    hourUnit: '時間',
    minUnit: '分',

    goalSmart: '最高性能',
    goalValue: 'コスパ',
    goalFast: '最速',
    quotaWorth: '枠の換算',
    perTaskMeta: '1問 {cost} · {time}',
    costVsScore: '費用と点数',
    topLeftBest: '左上ほど良い',
    allModelsBtn: '全モデル',
    recommendLine: '125点以上を推薦',
    byTaskBtn: '4問の得点',
    detailBtn: '詳細',
    tryCheaper: '<b>{effort}</b> なら {pts} 点差で {pct}% 安い',
    noCheaperHint: '同モデルにさらに安い近い設定なし',
    scoreTab: '点数',
    costTab: '費用',
    timeTab: '時間',
    matrixHintScore: '150点満点、濃いほど高得点',
    matrixHintCost: '1問平均費用（USD）、濃いほど安い',
    matrixHintTime: '1問平均時間（分）、濃いほど速い',
    showOlderModels: '旧モデル {n} 件を表示',
    hideOlderModels: '旧モデルを隠す',
    openRadarSite: 'Codex Radar を開く（外部評価）',
    totalScore: '合計点',
    costPerTask: '1問費用',
    timePerTask: '1問時間',
    fourTasksHead: '4問の内訳',
    taskCombined: '始皇帝',
    taskPompeii: 'ポンペイ',
    taskPelican: 'ペリカン',
    taskCandy: 'キャンディ',
    radarBatchNote: 'レーダー {date} 回、各4問のみ。数点差は誤差。API換算で実課金なし。',
    worthTitle: '週間枠の API 費用換算',
    worthNote: '面積が金額。{date} 推計。Plus と 5x は 20x Pro から換算。',
    todayModelsHead: '今日のモデル別',
    radarStaleBanner: 'レーダー点数は {date} で停止中',
    radarPartialBanner: '{n}/{total} 設定のみ採点済、他は省略',
    radarDropBanner: '{model} が {delta} 点低下',
    radarErrBanner: 'レーダー取得失敗 · 前回の点数を表示',
    radarNoDataTitle: 'レーダーデータなし',
    radarNoDataBody: 'レーダーサイトが停止中です。使用量と枠は通常通り表示されます。',
    openRadarShort: 'レーダーを開く',
    cent1: '1¢',
    cent10: '10¢',
    dollar1: '$1',
    minUnitFull: '分',
    secUnitFull: '秒',
    hourUnitFull: '時間',
    weekdays: ['日', '月', '火', '水', '木', '金', '土']
  }
};

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ICONS = {
  go: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4"/></svg>',
  x: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  bk: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5"/></svg>',
  fw: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>',
  sw: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4h8M7.5 1.8L10 4 7.5 6.2M10 8H2M4.5 5.8L2 8l2.5 2.2"/></svg>'
};

const els = {
  app: document.getElementById('mobileApp'),
  pairingGate: document.getElementById('pairingGate'),
  pairingKicker: document.getElementById('pairingKicker'),
  pairingTitle: document.getElementById('pairingTitle'),
  pairingCopy: document.getElementById('pairingCopy'),
  pairingInputLabel: document.getElementById('pairingInputLabel'),
  pairingInput: document.getElementById('pairingInput'),
  pairingSubmit: document.getElementById('pairingSubmit'),
  pairingNote: document.getElementById('pairingNote'),
  providerSwitch: document.getElementById('providerSwitch'),
  syncDeviceButton: document.getElementById('syncDeviceButton'),
  refreshButton: document.getElementById('refreshButton'),
  connectionLabel: document.getElementById('connectionLabel'),
  usageHero: document.getElementById('usageHero'),
  quotaGrid: document.getElementById('quotaGrid'),
  resetHero: document.getElementById('resetHero'),
  radarHero: document.getElementById('radarHero'),
  usageView: document.getElementById('usageView'),
  usageBanner: document.getElementById('usageBanner'),
  tokenRange: document.getElementById('tokenRange'),
  tokenCard: document.getElementById('tokenCard'),
  resetView: document.getElementById('resetView'),
  resetCards: document.getElementById('resetCards'),
  radarView: document.getElementById('radarView'),
  radarBanner: document.getElementById('radarBanner'),
  radarBody: document.getElementById('radarBody'),
  viewSwitch: document.getElementById('viewSwitch'),
  sheetOverlay: document.getElementById('sheetOverlay'),
  chartTooltip: document.getElementById('chartTooltip'),
  toast: document.getElementById('toast')
};

const TOKEN_WEEK = window.CMM_TOKEN_WEEK;
const CARDS = window.CMM_CARDS;
const CHARTS = window.CMM_CHARTS;
const chartInteractions = window.CMM_CHART_INTERACTIONS.bind({
  root: els.tokenCard, meters: els.quotaGrid, phone: true
});
const PACE = window.CMM_PACE || null;

// ---- 连接与同步状态（保持原语义） ----
const SYNC_DATABASE = 'cmm-mobile-sync';
const SYNC_STORE = 'private';
const SYNC_CREDENTIAL_KEY = 'credentials';
const SYNC_ENVELOPE_KEY = 'last-envelope';
const CLOUD_POLL_MS = 30_000;
const TOKEN_RANGE_KEY = 'cmm-mobile-token-range';
const MOBILE_QUOTA_MODE_KEY = 'cmm.mobile.quotaCardMode';

let connectionMode = 'local';
let accessToken = '';
let eventSource = null;
let reconnectTimer = null;
let reconnecting = null;
let lastStreamEvent = 0;
let connectionAlive = false;
let syncCredentials = null;
let syncEtag = '';
let syncUpdatedAt = null;
let syncPollTimer = null;
let pairingFragmentInvalid = false;
let pendingSync = null;
let persistPairing = false;
let lastGoodStateAt = 0;

// ---- UI 视图状态 ----
let currentState = null;
let lang = 'zh-CN';
let provider = 'codex';
let activeView = 'usage';
let activeOverlay = null; // null | 'day' | 'month' | 'quota' | 'report' | 'status' | 'models' | 'model' | 'worth'
let lastOverlayHtml = '';
let renderFrame = null;
let renderDeferred = false;
let toastTimer = null;

const selectedDayByProvider = {};
const selectedMonthByProvider = {};
const selectedWeekByProvider = {};
const radarGoalByProvider = {};
const radarSelectedByProvider = {};
const radarAxisByProvider = {};
const radarShowAllByProvider = {};

let tokenRange = (() => {
  try {
    return CARDS.normalizeRange(localStorage.getItem(TOKEN_RANGE_KEY) || 'week');
  } catch {
    return 'week';
  }
})();

const mobileQuotaMode = (() => {
  try {
    return JSON.parse(localStorage.getItem(MOBILE_QUOTA_MODE_KEY) || '{}');
  } catch {
    return {};
  }
})();

function saveQuotaMode() {
  try { localStorage.setItem(MOBILE_QUOTA_MODE_KEY, JSON.stringify(mobileQuotaMode)); } catch { /* ignore */ }
}

function saveTokenRange(range) {
  tokenRange = range;
  try { localStorage.setItem(TOKEN_RANGE_KEY, range); } catch { /* ignore */ }
}

// ---- 深浅色 & 矮屏自适应 ----
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function isDarkMode() {
  return Boolean(darkQuery.matches);
}

function syncAppearanceAndViewport() {
  const dark = isDarkMode();
  document.documentElement.classList.toggle('dark', dark);
  const short = window.innerHeight <= 780;
  els.app?.classList.toggle('short', short);
  syncThemeColorMeta();
}

function syncThemeColorMeta() {
  const meta = PROVIDER_META[provider] || PROVIDER_META.codex;
  const color = isDarkMode() ? meta.darkHero : meta.lightHero;
  document.querySelectorAll('meta[name="theme-color"]').forEach((tag) => {
    tag.setAttribute('content', color);
  });
}

darkQuery.addEventListener?.('change', () => {
  syncAppearanceAndViewport();
  if (currentState) render();
});
syncAppearanceAndViewport();

// ---- 工具函数 ----
function T(key, params = {}) {
  const dict = TEXT[lang] || TEXT['zh-CN'];
  let text = dict[key] ?? TEXT['zh-CN'][key] ?? key;
  for (const [k, v] of Object.entries(params)) {
    text = text.replaceAll(`{${k}}`, String(v));
  }
  return text;
}

function langCode() {
  return lang === 'en-US' ? 'en' : lang === 'ja-JP' ? 'ja' : 'zh';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message) {
  if (!els.toast) return;
  els.toast.textContent = String(message || '');
  els.toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('visible'), 2200);
}

function formatClock(ts) {
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '--';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatMonthDay(tsOrIso) {
  const d = typeof tsOrIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tsOrIso)
    ? new Date(`${tsOrIso}T00:00:00`)
    : new Date(Number(tsOrIso));
  if (Number.isNaN(d.getTime())) return '--';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function weekdayLabel(tsOrIso) {
  const d = typeof tsOrIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tsOrIso)
    ? new Date(`${tsOrIso}T00:00:00`)
    : new Date(Number(tsOrIso));
  if (Number.isNaN(d.getTime())) return '';
  return (TEXT[lang]?.weekdays || TEXT['zh-CN'].weekdays)[d.getDay()];
}

function formatDurationShort(ms, compact = false) {
  const mins = Math.max(0, Math.round(Number(ms) / 60_000));
  if (!Number.isFinite(mins)) return '--';
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (lang === 'en-US') {
    if (d > 0) return h ? `${d}d ${h}h` : `${d}d`;
    if (h > 0) return m ? `${h}h ${m}m` : `${h}h`;
    return `${Math.max(1, m)}m`;
  }
  if (lang === 'ja-JP') {
    if (d > 0) return h ? `${d}日${h}時間` : `${d}日`;
    if (h > 0) return m ? `${h}時間${m}分` : `${h}時間`;
    return `${Math.max(1, m)}分`;
  }
  if (d > 0) return h ? `${d} 天 ${h} 小时` : `${d} 天`;
  if (h > 0) return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
  return compact ? `${Math.max(1, m)} 分` : `${Math.max(1, m)} 分钟`;
}

function formatCountdownTwoUnits(ms) {
  const mins = Math.max(0, Math.round(Number(ms) / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) {
    return `${d}<span class="u">${escapeHtml(T('dayUnit'))}</span>${h}<span class="u">${escapeHtml(T('hourUnit'))}</span>`;
  }
  if (h > 0) {
    return `${h}<span class="u">${escapeHtml(T('hourUnit'))}</span>${m}<span class="u">${escapeHtml(T('minUnit'))}</span>`;
  }
  return `${Math.max(1, m)}<span class="u">${escapeHtml(T('minUnit'))}</span>`;
}

function daysInCalendarMonth(ym) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!match) return 30;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const now = new Date();
  if (year === now.getFullYear() && month === now.getMonth() + 1) {
    return now.getDate();
  }
  return new Date(year, month, 0).getDate();
}

function splitAmount(tokens) {
  const v = Number(tokens) || 0;
  const scaled = (unit, digits) => {
    const text = (v / unit).toFixed(digits);
    return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
  };
  if (lang === 'en-US') {
    if (v >= 1e9) return [scaled(1e9, 2), 'B'];
    if (v >= 1e6) return [scaled(1e6, v >= 1e8 ? 0 : 1), 'M'];
    if (v >= 1e3) return [scaled(1e3, v >= 1e5 ? 0 : 1), 'K'];
    return [String(Math.round(v)), ''];
  }
  if (v >= 1e8) return [scaled(1e8, v >= 1e10 ? 0 : 2), lang === 'ja-JP' ? '億' : '亿'];
  if (v >= 1e4) return [scaled(1e4, v >= 1e6 ? 0 : 1), '万'];
  return [String(Math.round(v)), ''];
}

function formatTokensText(tokens) {
  const [n, u] = splitAmount(tokens);
  if (lang === 'en-US') return `${n}${u}`;
  return u ? `${n} ${u}` : n;
}

function formatTokensBigHtml(tokens, withTokenWord = false) {
  const [n, u] = splitAmount(tokens);
  const suffix = withTokenWord ? (lang === 'en-US' ? (u ? `${u} tokens` : ' tokens') : `${u} token`) : u;
  return `${escapeHtml(n)}${suffix ? `<span class="u">${escapeHtml(suffix)}</span>` : ''}`;
}

function formatUsd(cost) {
  const n = Number(cost);
  if (!Number.isFinite(n) || n <= 0) return '$0';
  if (n >= 1000) return `$${Math.round(n).toLocaleString('en-US')}`;
  if (n >= 100) return `$${n.toFixed(0)}`;
  if (n >= 10) return `$${n.toFixed(1)}`;
  if (n >= 0.1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(3)}`;
}

function formatHitRate(hit) {
  const n = Number(hit);
  if (!Number.isFinite(n) || n < 0) return '—';
  const pct = n <= 1 ? n * 100 : n;
  return `${pct.toFixed(1).replace(/\.0$/, '')}%`;
}

function hitClass(hit) {
  const n = Number(hit);
  if (!Number.isFinite(n)) return '';
  const pct = n <= 1 ? n * 100 : n;
  if (pct >= 97) return 'ok';
  if (pct >= 93) return 'warn';
  return 'bad';
}

function computeCacheHit(row) {
  if (Number.isFinite(row?.cacheHitRate)) return row.cacheHitRate;
  const cached = Number(row?.cachedInputTokens);
  const input = Number(row?.inputTokens);
  if (Number.isFinite(cached) && Number.isFinite(input) && input > 0) return (cached / input) * 100;
  return null;
}

function formatRadarUsd(c) {
  if (!Number.isFinite(c)) return '—';
  if (c >= 1) return `$${c.toFixed(2)}`;
  if (c >= 0.01) return `$${c.toFixed(2)}`;
  return `$${c.toFixed(3)}`;
}

function formatRadarDuration(sec) {
  if (!Number.isFinite(sec)) return '—';
  if (sec < 90) return `${Math.round(sec)} ${T('secUnitFull')}`;
  const mins = sec / 60;
  if (mins >= 60) return `${(mins / 60).toFixed(1)} ${T('hourUnitFull')}`;
  const v = mins < 10 ? mins.toFixed(1).replace(/\.0$/, '') : String(Math.round(mins));
  return lang === 'ja-JP' ? `${v}${T('minUnitFull')}` : `${v} ${T('minUnitFull')}`;
}

function formatMonthLabel(monthKey) {
  const m = Number(String(monthKey || '').slice(5, 7));
  if (!m) return String(monthKey || '');
  return T('monthLabel', { m, monthEn: EN_MONTHS[m - 1] || String(m) });
}

function parseTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) return n > 1e12 ? n : n * 1000;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

// ============================================================================
// 连接、事件流、鉴权、云同步与本地缓存（保持原有逻辑与安全边界）
// ============================================================================

function openSyncDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error('no_idb'));
    const request = indexedDB.open(SYNC_DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(SYNC_STORE)) {
        request.result.createObjectStore(SYNC_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('idb_open_failed'));
  });
}

async function readPrivateValue(key) {
  const db = await openSyncDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_STORE, 'readonly');
    const req = tx.objectStore(SYNC_STORE).get(key);
    let settled = false;
    let value = null;
    req.onsuccess = () => { value = req.result ?? null; };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      db.close();
      reject(req.error);
    };
    tx.oncomplete = () => {
      db.close();
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    tx.onerror = () => {
      db.close();
      if (!settled) {
        settled = true;
        reject(tx.error);
      }
    };
    tx.onabort = () => {
      db.close();
      if (!settled) {
        settled = true;
        reject(tx.error || new Error('idb_aborted'));
      }
    };
  });
}

async function writePrivateValue(key, value) {
  const db = await openSyncDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_STORE, 'readwrite');
    tx.objectStore(SYNC_STORE).put(value, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error || new Error('idb_aborted'));
    };
  });
}

async function clearPrivateValues() {
  const db = await openSyncDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_STORE, 'readwrite');
    tx.objectStore(SYNC_STORE).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error || new Error('idb_aborted'));
    };
  });
}

function pairingCodeFromHash() {
  const hash = location.hash.startsWith('#') ? location.hash.slice(1) : '';
  if (!hash) return '';
  const params = new URLSearchParams(hash);
  return params.get('pair') || '';
}

function clearPairingFragment() {
  if (!location.hash) return;
  history.replaceState(null, '', `${location.pathname}${location.search}`);
}

function readAccessToken() {
  const queryToken = new URLSearchParams(location.search).get('token') || '';
  const rawHash = location.hash.startsWith('#') ? location.hash.slice(1) : '';
  const hashToken = rawHash && !rawHash.includes('=') ? rawHash : '';
  const urlToken = queryToken || hashToken;
  if (urlToken) {
    try { localStorage.setItem('cmm-mobile-token', urlToken); } catch { /* ignore */ }
    const manifest = document.querySelector('link[rel="manifest"]');
    if (manifest) manifest.href = `/mobile/manifest.webmanifest?token=${encodeURIComponent(urlToken)}`;
  }
  if (urlToken) return urlToken;
  try { return localStorage.getItem('cmm-mobile-token') || ''; } catch { return ''; }
}

function renderPairingText(messageKey = 'pairingNote', error = false) {
  els.pairingKicker.textContent = T('pairingKicker');
  els.pairingTitle.textContent = T('pairingTitle');
  els.pairingCopy.textContent = T('pairingCopy');
  els.pairingInputLabel.textContent = T('pairingInput');
  els.pairingSubmit.textContent = T('pairingSubmit');
  els.pairingNote.textContent = T(messageKey);
  els.pairingNote.classList.toggle('error', error);
}

function showPairingGate(messageKey = 'pairingNote', error = false) {
  clearInterval(syncPollTimer);
  syncPollTimer = null;
  document.body.classList.add('unpaired');
  document.body.classList.remove('ready');
  els.pairingGate.hidden = false;
  renderPairingText(messageKey, error);
}

function hidePairingGate() {
  document.body.classList.remove('unpaired');
  els.pairingGate.hidden = true;
  els.pairingNote.classList.remove('error');
}

async function requestMobile(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(path, { ...options, cache: 'no-store', signal: controller.signal });
    if (response.status === 401) throw new Error('unauthorized');
    if (response.status === 204 || response.status === 304) return { response };
    if (!response.ok) throw new Error(`http_${response.status}`);
    return { response, data: await response.json() };
  } finally {
    clearTimeout(timer);
  }
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  return (await requestMobile(path, { ...options, headers })).data;
}

function cloudSnapshotStale() {
  const heartbeat = Number(currentState?.sync?.heartbeatMs) || 0;
  return Boolean(syncUpdatedAt && heartbeat && Date.now() - syncUpdatedAt > heartbeat * 3);
}

function setConnection(connected) {
  const prev = connectionAlive;
  connectionAlive = connected;
  const macStale = connectionMode === 'cloud' && connected && cloudSnapshotStale();
  document.body.classList.toggle('offline', !connected || macStale);
  if (connectionMode === 'cloud') {
    const time = syncUpdatedAt ? formatClock(syncUpdatedAt) : '--';
    els.connectionLabel.textContent = !connected
      ? T('cloudOffline', { time })
      : macStale ? T('cloudMacStale', { time }) : T('cloudLive', { time });
  } else {
    els.connectionLabel.textContent = connected ? T('live') : T('offline');
  }
  if (currentState && prev !== connected) scheduleRender();
}

function closeEvents() {
  clearTimeout(reconnectTimer);
  eventSource?.close();
  eventSource = null;
}

function retryLocal() {
  closeEvents();
  if (!document.hidden) reconnectTimer = window.setTimeout(reconnectEvents, 5000);
}

function connectEvents() {
  closeEvents();
  const stream = new EventSource('/api/events');
  eventSource = stream;
  lastStreamEvent = Date.now();
  stream.addEventListener('heartbeat', () => {
    if (stream === eventSource) lastStreamEvent = Date.now();
  });
  stream.addEventListener('state', (event) => {
    if (stream !== eventSource) return;
    try {
      applyState(JSON.parse(event.data));
      lastStreamEvent = Date.now();
      setConnection(true);
    } catch {
      setConnection(false);
      retryLocal();
    }
  });
  stream.onerror = () => {
    if (stream !== eventSource) return;
    setConnection(false);
    retryLocal();
  };
}

function reconnectEvents() {
  if (reconnecting) return reconnecting;
  closeEvents();
  reconnecting = (async () => {
    try {
      if (accessToken) {
        await api('/api/session', { method: 'POST' });
        const url = new URL(location.href);
        url.searchParams.delete('token');
        history.replaceState(null, '', url);
      }
      applyState(await api('/api/state'));
      setConnection(true);
      if (!document.hidden) connectEvents();
    } catch (error) {
      setConnection(false);
      const revoked = error.message === 'unauthorized';
      if (!currentState) {
        renderEmptyOffline(revoked);
      }
      if (revoked) {
        els.connectionLabel.textContent = T('keyInvalid');
        showToast(T('unauthorized'));
      } else {
        retryLocal();
      }
    } finally {
      reconnecting = null;
    }
  })();
  return reconnecting;
}

function refreshCloudState() {
  const credentials = syncCredentials;
  if (!credentials) return Promise.reject(new Error('unpaired'));
  if (pendingSync?.credentials === credentials) return pendingSync.promise;
  const promise = fetchCloudState(credentials).finally(() => {
    if (pendingSync?.promise === promise) pendingSync = null;
  });
  pendingSync = { credentials, promise };
  return promise;
}

async function fetchCloudState(credentials, pairing = false) {
  const { authToken } = await window.CMM_SYNC_CRYPTO.deriveMaterial(credentials);
  const headers = new Headers({ Authorization: `Bearer ${authToken}` });
  if (!pairing && syncEtag) headers.set('If-None-Match', syncEtag);
  const { response, data: envelope } = await requestMobile(
    `/v1/snapshots/${encodeURIComponent(credentials.accountId)}`, { headers }
  );
  if (!pairing && syncCredentials !== credentials) return null;
  if (!pairing && response.status === 304) {
    setConnection(true);
    return currentState;
  }
  const payload = await window.CMM_SYNC_CRYPTO.decryptPayload(envelope, credentials);
  if (Number(payload?.version) !== 1 || !payload?.providers) throw new Error('invalid_snapshot');
  if (pairing) {
    syncCredentials = credentials;
    persistPairing = true;
    syncUpdatedAt = null;
  }
  if (syncCredentials !== credentials || Number(envelope.updatedAt) < syncUpdatedAt) return null;
  if (persistPairing) {
    try {
      await writePrivateValue(SYNC_CREDENTIAL_KEY, credentials);
      if (syncCredentials !== credentials) return null;
      persistPairing = false;
    } catch { showToast(T('pairingMemoryOnly')); }
  }
  if (syncCredentials !== credentials) return null;
  syncEtag = response.headers.get('etag') || '';
  syncUpdatedAt = Number(envelope.updatedAt) || null;
  applyState(payload);
  hidePairingGate();
  setConnection(true);
  if (!persistPairing) writePrivateValue(SYNC_ENVELOPE_KEY, envelope).catch(() => {});
  return payload;
}

async function applyCachedCloudState() {
  const envelope = await readPrivateValue(SYNC_ENVELOPE_KEY).catch(() => null);
  if (!envelope || !syncCredentials) return false;
  try {
    const payload = await window.CMM_SYNC_CRYPTO.decryptPayload(envelope, syncCredentials);
    syncUpdatedAt = Number(envelope.updatedAt) || null;
    applyState(payload);
    setConnection(false);
    return true;
  } catch {
    return false;
  }
}

function scheduleCloudPolling() {
  clearInterval(syncPollTimer);
  syncPollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') refreshCloudState().catch(() => setConnection(false));
  }, CLOUD_POLL_MS);
}

async function loadCloudCredentials() {
  const fragmentCode = pairingCodeFromHash();
  if (fragmentCode) {
    try {
      const credentials = window.CMM_SYNC_CRYPTO.parsePairingCode(fragmentCode);
      persistPairing = true;
      clearPairingFragment();
      return credentials;
    } catch {
      pairingFragmentInvalid = true;
      clearPairingFragment();
      return null;
    }
  }
  return readPrivateValue(SYNC_CREDENTIAL_KEY).catch(() => null);
}

async function startCloudMode() {
  connectionMode = 'cloud';
  document.body.classList.add('cloud-mode');
  els.syncDeviceButton.hidden = false;
  els.connectionLabel.textContent = T('cloudConnecting');
  selectView(activeView);
  syncCredentials = await loadCloudCredentials();
  if (!syncCredentials) {
    showPairingGate(pairingFragmentInvalid ? 'pairingInvalid' : 'pairingNote', pairingFragmentInvalid);
    return;
  }
  hidePairingGate();
  const cached = await applyCachedCloudState();
  scheduleCloudPolling();
  try {
    await refreshCloudState();
  } catch {
    if (!cached) showPairingGate('pairingFailed', true);
    else setConnection(false);
  }
}

async function submitPairingCode() {
  const value = els.pairingInput.value.trim();
  try {
    const credentials = window.CMM_SYNC_CRYPTO.parsePairingCode(value);
    await fetchCloudState(credentials, true);
    els.pairingInput.value = '';
    scheduleCloudPolling();
  } catch (error) {
    showPairingGate(
      error.message === 'invalid_pairing_code' ? 'pairingInvalid' : 'pairingFailed',
      true
    );
  }
}

async function unpairCloudDevice() {
  if (!window.confirm(T('unpairConfirm'))) return;
  clearInterval(syncPollTimer);
  syncPollTimer = null;
  syncCredentials = null;
  persistPairing = false;
  syncEtag = '';
  syncUpdatedAt = null;
  currentState = null;
  try {
    await clearPrivateValues();
    showPairingGate();
  } catch {
    showPairingGate('unpairFailed', true);
  }
}

// ============================================================================
// 状态提取与辅助计算
// ============================================================================

function providerIdsFromState(state = currentState) {
  const list = Object.keys(state?.providers || {});
  return list.length ? list : ['codex'];
}

function providerSlice(id = provider) {
  return currentState?.providers?.[id] || {};
}

function metaOf(id = provider) {
  return PROVIDER_META[id] || PROVIDER_META.codex;
}

function providerHasQuota(id = provider) {
  return !metaOf(id).noQuota;
}

function providerHasReset(id = provider) {
  return Boolean(metaOf(id).resetTab);
}

function providerHasRadar(id = provider) {
  return Boolean(metaOf(id).radar);
}

function remainingPercentOf(win) {
  if (!win || typeof win !== 'object') return null;
  if (Number.isFinite(win.remainingPercent)) return Math.max(0, Math.min(100, Math.round(win.remainingPercent)));
  if (Number.isFinite(win.usedPercent)) return Math.max(0, Math.min(100, Math.round(100 - win.usedPercent)));
  return null;
}

function displayGroupName(raw, id = provider) {
  const name = String(raw || '').trim();
  if (!name) {
    if (id === 'claude') return 'Claude';
    if (id === 'antigravity') return 'Antigravity';
    return metaOf(id).switchLabel;
  }
  if (/gpt|claude/i.test(name) && id === 'antigravity') return 'GPT/Claude';
  if (/gemini|antigravity/i.test(name) && id === 'antigravity') return 'Antigravity';
  if (/fable/i.test(name)) return 'Fable';
  if (/sonnet/i.test(name)) return 'Sonnet';
  return name;
}

function buildQuotaOptions(usage, id, kind) {
  const data = usage?.data;
  if (!data) return [];
  const list = [];
  if (kind === 'five') {
    if (data.primaryWindow) {
      const raw = data.primaryWindow.group || data.primaryWindow.shortLabel || data.primaryWindow.label || data.primaryWindow.name || data.primaryWindow.groupName;
      list.push({
        key: 'primary',
        label: displayGroupName(raw, id),
        rawKey: data.primaryWindow.name || data.primaryWindow.group || null,
        window: data.primaryWindow,
        paceKey: 'five'
      });
    }
    for (const extra of data.extraWindows || []) {
      const dur = Number(extra?.durationSeconds) || 0;
      const isFive = extra?.fold === 'five' || extra?.windowKind === 'fiveHour' || (dur > 0 && dur <= 24 * 3600);
      if (!isFive) continue;
      const raw = extra.group || extra.shortLabel || extra.label || extra.name || extra.groupName || extra.key;
      const name = displayGroupName(raw, id);
      const rawKey = extra.name || extra.group || extra.label || name;
      list.push({ key: `extra:${name}`, label: name, rawKey, window: extra, paceKey: `extra:${name} · 5h` });
    }
  } else {
    if (data.secondaryWindow) {
      const raw = data.secondaryWindow.group || data.secondaryWindow.shortLabel || data.secondaryWindow.label || data.secondaryWindow.name || data.secondaryWindow.groupName;
      list.push({
        key: 'secondary',
        label: displayGroupName(raw, id),
        rawKey: data.secondaryWindow.name || data.secondaryWindow.group || null,
        window: data.secondaryWindow,
        paceKey: 'week'
      });
    }
    for (const extra of data.extraWindows || []) {
      const dur = Number(extra?.durationSeconds) || 0;
      const isFive = extra?.fold === 'five' || extra?.windowKind === 'fiveHour' || (dur > 0 && dur <= 24 * 3600);
      const isWeek = !isFive && (extra?.fold === 'week' || extra?.windowKind === 'weekly' || !extra?.fold || dur > 24 * 3600);
      if (!isWeek) continue;
      const raw = extra.group || extra.shortLabel || extra.label || extra.name || extra.groupName || extra.key;
      const name = displayGroupName(raw, id);
      const rawKey = extra.name || extra.group || extra.label || name;
      list.push({ key: `extra:${name}`, label: name, rawKey, window: extra, paceKey: `extra:${name}` });
    }
  }
  return list;
}

function resolveQuotaOption(options, id, kind) {
  if (!options.length) return { current: null, index: 0, hiddenLow: false };
  const savedKey = mobileQuotaMode[`${id}:${kind}`] ?? mobileQuotaMode[`${id}:group`];
  let idx = options.findIndex((o) => o.key === savedKey);
  if (idx < 0) idx = 0;
  const hiddenLow = options.some((o, i) => i !== idx && (remainingPercentOf(o.window) ?? 100) <= 10);
  return { current: options[idx], index: idx, hiddenLow };
}

function cycleQuotaGroup(id) {
  const slice = providerSlice(id);
  const usage = slice.usage;
  const fOpts = buildQuotaOptions(usage, id, 'five');
  const wOpts = buildQuotaOptions(usage, id, 'week');
  if (wOpts.length > 1) {
    const cur = resolveQuotaOption(wOpts, id, 'week');
    const nextIdx = (cur.index + 1) % wOpts.length;
    mobileQuotaMode[`${id}:week`] = wOpts[nextIdx].key;
    if (fOpts.length > 1) {
      mobileQuotaMode[`${id}:five`] = fOpts[nextIdx % fOpts.length].key;
    }
    saveQuotaMode();
    render();
  }
}

function quotaWindowPace(win, paceKey, id = provider) {
  if (!PACE || !win) return null;
  try {
    const durationMs = PACE.windowDurationMs?.(paceKey, id)
      || (String(paceKey).includes('five') || String(paceKey).includes('5h') ? 5 * 3600_000 : 7 * 86_400_000);
    return PACE.computePace(win, { durationMs });
  } catch {
    return null;
  }
}

function normalizedDays(activity) {
  const data = activity?.data;
  if (!data) return [];
  const raw = Array.isArray(data.days) ? data.days : [];
  const rawMap = new Map();
  for (const d of raw) {
    if (d?.day) rawMap.set(d.day, d);
  }
  const collected = CARDS.collectDays(data);
  return [...collected.values()]
    .sort((a, b) => String(a.day).localeCompare(String(b.day)))
    .map((d) => {
      const orig = rawMap.get(d.day);
      return {
        ...d,
        hours: orig?.hours || d.hours || null,
        projects: orig?.projects || d.projects || null
      };
    });
}

// 按日历生成最近 count 天（含今天），缺天补 0；保证中间停用或今天无记录时口径与桌面一致。
function buildCalendarDays(activity, count = 30, now = new Date()) {
  const data = activity?.data || null;
  const raw = Array.isArray(data?.days) ? data.days : [];
  const rawMap = new Map();
  for (const d of raw) {
    if (d?.day) rawMap.set(d.day, d);
  }
  const collected = data ? CARDS.collectDays(data) : new Map();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const dt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = CARDS.isoDate(dt);
    const found = collected.get(key);
    const orig = rawMap.get(key);
    if (found) {
      out.push({
        ...found,
        day: key,
        hours: orig?.hours || found.hours || null,
        projects: orig?.projects || found.projects || null
      });
    } else {
      out.push({
        day: key,
        tokens: 0,
        ioTokens: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        sessions: 0,
        threads: 0,
        costUsd: 0,
        models: [],
        hours: orig?.hours || null,
        projects: orig?.projects || null
      });
    }
  }
  return out;
}

function modelSeriesOf(activity) {
  const days = normalizedDays(activity);
  return CARDS.makeSeries(days, activity?.data?.modelColors || null);
}

function dayModelsList(dayObj, activity) {
  if (!dayObj) return [];
  const series = modelSeriesOf(activity);
  const items = CARDS.dayModelsForChart(dayObj, series, lang, isDarkMode()) || [];
  return items.map((m) => ({
    ...m,
    name: m.label || m.id,
    className: m.slot ? `series-${m.slot}` : '',
    styleColor: m.color || ''
  }));
}

function todayActivityModels(activity) {
  const cal = buildCalendarDays(activity, 1);
  const today = cal[0];
  if (!today || !today.tokens) return { total: 0, cost: 0, rows: [] };
  const items = dayModelsList(today, activity);
  return {
    total: today.tokens,
    cost: Number(today.costUsd) || 0,
    rows: items.map((m) => ({
      name: m.label || m.name,
      tokens: m.tokens || 0,
      share: today.tokens ? (m.tokens || 0) / today.tokens : 0,
      className: m.className || '',
      styleColor: m.styleColor || ''
    }))
  };
}

// ---- 响应式图表宽高计算 ----
function getChartWidth() {
  const pad = window.innerWidth <= 350 ? 28 : 40;
  const measured = els.tokenCard?.clientWidth || (window.innerWidth - pad);
  return Math.max(240, window.innerHeight < 480 ? measured : Math.min(390, measured));
}

// 顶部安全区、标签、提示、统计和底行都用实际占高。hero 和图共享其余高度。
// offsetHeight 不含切换和按压过程的 transform，避免测量跟着手指漂移。
function fitMobileChart(body, hero, draw) {
  const previous = body.querySelector('.ch')?.offsetHeight || 180;
  draw(previous);
  const ch = body.querySelector('.ch');
  const row = body.querySelector('.dy');
  const meter = hero.querySelector('.q, .rd, .cn');
  if (!ch || !row || !meter) return;
  const spacing = (el) => {
    const style = getComputedStyle(el);
    return parseFloat(style.marginTop) + parseFloat(style.marginBottom);
  };
  const fixed = [...body.children].reduce((sum, el) => {
    if (el === row) return sum + row.offsetHeight + 10;
    return sum + spacing(el) + (el === ch ? 0 : el.offsetHeight);
  }, 0);
  const pool = body.clientHeight + meter.offsetHeight - fixed;
  const minMeter = hero === els.radarHero ? 100 : 108;
  const height = Math.max(120, Math.min(340, Math.round(pool * .6), pool - minMeter));
  hero.style.setProperty('--meter-h', Math.max(0, pool - height) + 'px');
  if (height !== previous) draw(height);
}

function computeMobileKiteOptions(code) {
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (H <= 690) {
    const w = W <= 350 ? 128 : W <= 384 ? 148 : 162;
    const r = code === 'ja'
      ? (W <= 350 ? 19 : 23)
      : code === 'en'
        ? (W <= 350 ? 23 : 27)
        : (W <= 350 ? 27 : W <= 384 ? 32 : 35);
    return { lang: code, phone: true, width: w, height: 120, radius: r };
  }
  if (W <= 384) {
    const w = W <= 364 ? 150 : 164;
    const r = code === 'ja'
      ? (W <= 364 ? 21 : 24)
      : code === 'en'
        ? (W <= 364 ? 29 : 33)
        : (W <= 364 ? 35 : 40);
    return { lang: code, phone: true, width: w, height: 158, radius: r };
  }
  if (W <= 405) {
    const h = H <= 780 ? 162 : 172;
    const w = code === 'zh' ? 178 : 182;
    const r = code === 'ja' ? 29 : code === 'en' ? 38 : 46;
    return { lang: code, phone: true, width: w, height: h, radius: r };
  }
  const h = H <= 780 ? 162 : 174;
  const w = code === 'zh' ? 184 : 188;
  const r = code === 'ja' ? 31 : code === 'en' ? 40 : 48;
  return { lang: code, phone: true, width: w, height: h, radius: r };
}

// ============================================================================
// 渲染核心
// ============================================================================

function applyState(state) {
  const nextLanguage = TEXT[state?.language] ? state.language : 'zh-CN';
  currentState = state;
  lastGoodStateAt = Date.now();
  lang = nextLanguage;
  document.documentElement.lang = lang;
  els.app.dataset.lang = langCode();
  const providerIds = providerIdsFromState(state);
  if (!providerIds.includes(provider)) provider = providerIds[0];
  renderStaticText();
  scheduleRender();
  if (!document.body.classList.contains('ready')) {
    window.requestAnimationFrame(() => document.body.classList.add('ready'));
  }
}

function scheduleRender() {
  if (!renderFrame) {
    renderFrame = window.requestAnimationFrame(() => {
      renderFrame = null;
      render();
    });
  }
}

function renderStaticText() {
  document.title = T('appTitle');
  els.providerSwitch?.setAttribute('aria-label', T('providerNav'));
  els.viewSwitch?.setAttribute('aria-label', T('viewNav'));
  els.refreshButton?.setAttribute('aria-label', T('refresh'));
  els.refreshButton?.setAttribute('title', T('refresh'));
  els.syncDeviceButton?.setAttribute('aria-label', T('unpair'));
  els.syncDeviceButton?.setAttribute('title', T('unpair'));
  const navMap = { usage: T('navUsage'), reset: T('navReset'), radar: T('navRadar') };
  for (const [k, label] of Object.entries(navMap)) {
    const node = document.querySelector(`[data-nav-label="${k}"]`);
    if (node) node.textContent = label;
  }
}

function selectView(view) {
  if (activeView === 'usage' && view !== 'usage') chartInteractions.leave();
  let target = ['usage', 'reset', 'radar'].includes(view) ? view : 'usage';
  if (target === 'radar' && !providerHasRadar(provider)) target = 'usage';
  if (target === 'reset' && !providerHasReset(provider)) target = 'usage';
  activeView = target;
  document.body.dataset.view = target;
  els.app.dataset.page = target === 'reset' ? 'reset' : target === 'radar' ? 'radar' : 'use';

  els.usageHero.hidden = target !== 'usage';
  els.resetHero.hidden = target !== 'reset';
  els.radarHero.hidden = target !== 'radar';

  els.usageView.hidden = target !== 'usage';
  els.usageView.classList.toggle('active', target === 'usage');
  els.resetView.hidden = target !== 'reset';
  els.resetView.classList.toggle('active', target === 'reset');
  els.radarView.hidden = target !== 'radar';
  els.radarView.classList.toggle('active', target === 'radar');

  for (const btn of els.viewSwitch.querySelectorAll('[data-view]')) {
    const v = btn.dataset.view;
    if (v === 'radar') btn.hidden = !providerHasRadar(provider);
    if (v === 'reset') btn.hidden = !providerHasReset(provider);
    btn.classList.toggle('on', v === target);
    btn.setAttribute('aria-current', v === target ? 'page' : 'false');
  }
  const views = [...els.viewSwitch.querySelectorAll('button:not([hidden])')];
  els.viewSwitch.style.setProperty('--views', views.length);
  els.viewSwitch.style.setProperty('--view-index', views.findIndex((b) => b.dataset.view === target));
}

function renderProviders() {
  const ids = providerIdsFromState();
  const many = ids.length > 3;
  els.providerSwitch.classList.toggle('many', many);
  els.providerSwitch.innerHTML = ids.map((id) => {
    const meta = metaOf(id);
    const on = id === provider;
    let sub = '';
    if (!on && !many && !meta.noQuota) {
      const slice = providerSlice(id);
      const wLeft = remainingPercentOf(slice.usage?.data?.secondaryWindow);
      if (wLeft != null) sub = `<small>${wLeft}%</small>`;
    }
    return `<button type="button" class="p${on ? ' on' : ''}" data-provider="${escapeHtml(id)}">${escapeHtml(meta.switchLabel)}${sub}</button>`;
  }).join('');
  // 选中项横向居中
  if (many) {
    const onBtn = els.providerSwitch.querySelector('.on');
    if (onBtn) {
      els.providerSwitch.scrollLeft = Math.max(0, onBtn.offsetLeft - (els.providerSwitch.clientWidth - onBtn.offsetWidth) / 2);
    }
  }
}

function renderEmptyOffline(revoked) {
  els.app.dataset.p = provider;
  els.usageHero.hidden = false;
  els.quotaGrid.innerHTML = `<div class="cn"><h3>${escapeHtml(revoked ? T('keyInvalid') : T('offline'))}</h3><p>${escapeHtml(revoked ? T('unauthorized') : T('offlineBannerNoTime'))}</p>${revoked ? '' : `<button type="button" data-retry-conn>${escapeHtml(T('retry'))}</button>`}</div>`;
  els.tokenRange.innerHTML = '';
  els.tokenCard.innerHTML = '';
}

function render() {
  if (!currentState) return;
  if (gestures.busy()) {
    renderDeferred = true;
    return;
  }
  renderDeferred = false;
  syncAppearanceAndViewport();
  document.body.dataset.provider = provider;
  els.app.dataset.p = provider;
  els.app.dataset.lang = langCode();
  syncThemeColorMeta();

  // 确保系列色 CSS 注入
  const slice = providerSlice(provider);
  modelSeriesOf(slice.activity);

  renderProviders();
  selectView(activeView);

  if (activeView === 'usage') renderUsageView(slice);
  else if (activeView === 'reset') renderResetView(slice);
  else if (activeView === 'radar') renderRadarView(slice);

  if (activeOverlay) renderOverlay(false);
}

// ============================================================================
// 1. 用量页（色块 + 提示条 + 5 标签 + 5 张图 + 底部摘要行）
// ============================================================================

function quotaBarHtml(win, paceKey, id) {
  const left = remainingPercentOf(win);
  const pct = left == null ? 0 : left;
  const pace = quotaWindowPace(win, paceKey, id);
  const elapsed = pace && Number.isFinite(pace.elapsedPercent) ? Math.max(0, Math.min(100, 100 - pace.elapsedPercent)) : null;
  return `<div class="bar"><i style="width:${pct}%"></i>${elapsed != null && elapsed > 2 && elapsed < 98 ? `<b style="left:${elapsed.toFixed(1)}%"></b>` : ''}</div>`;
}

function resetFooterText(win, isWeek) {
  if (!win) return T('notStarted');
  const resetAt = parseTimestamp(win.resetsAt || win.resetAt);
  if (!resetAt) return T('notStarted');
  const leftMs = resetAt - Date.now();
  if (leftMs <= 0) return T('nowShort');
  if (isWeek) {
    const keepWeekday = lang === 'zh-CN' ? window.innerWidth >= 375 : window.innerWidth >= 412;
    if (keepWeekday) {
      return T('resetAt', { date: formatMonthDay(resetAt), weekday: weekdayLabel(resetAt), time: formatClock(resetAt) });
    }
    return T('resetAtShort', { date: formatMonthDay(resetAt), time: formatClock(resetAt) });
  }
  return T('resetIn', { t: formatDurationShort(leftMs) });
}

function usageHeroHtml(slice, provider) {
  const meta = metaOf(provider);
  const usage = slice.usage;
  const activity = slice.activity;

  if (meta.noQuota) {
    // DeepSeek / Qwen 无官方额度平台：左边今日 Token，右边余额或本月用量
    const calToday = buildCalendarDays(activity, 1)[0];
    const monthView = CARDS.buildView('month', activity?.data || null);
    const monthSum = Number(monthView?.totals?.tokens) || 0;
    const bal = usage?.data?.balance;
    const balTotal = bal ? Number(bal.total ?? bal.amount) : NaN;
    const hasBalance = Boolean(bal && Number.isFinite(balTotal));
    const curSym = bal?.currency === 'CNY' ? '¥' : '$';
    const rightVal = hasBalance
      ? `${escapeHtml(curSym)}${escapeHtml(balTotal.toFixed(2))}`
      : formatTokensBigHtml(monthSum);
    const rightTitle = hasBalance ? T('balanceTitle') : T('recent30d');
    let rightFoot = '';
    if (hasBalance) {
      const parts = [];
      if (Number.isFinite(Number(bal.toppedUp)) && Number(bal.toppedUp) > 0) {
        parts.push(T('balanceToppedUp', { v: `${curSym}${Number(bal.toppedUp).toFixed(2)}` }));
      }
      if (Number.isFinite(Number(bal.granted)) && Number(bal.granted) > 0) {
        parts.push(T('balanceGranted', { v: `${curSym}${Number(bal.granted).toFixed(2)}` }));
      }
      rightFoot = parts.length ? parts.join(' · ') : (bal.note || T('noQuotaTitle'));
    } else {
      rightFoot = calToday.costUsd ? `≈${formatUsd(calToday.costUsd)}` : T('noQuotaTitle');
    }
    return `<div class="q">
      <div>
        <div class="l"><span>${escapeHtml(T('todayTokens'))}</span></div>
        <div class="n num big">${formatTokensBigHtml(calToday.tokens)}</div>
        <div class="r"><span class="rt">${escapeHtml(calToday.costUsd ? `≈${formatUsd(calToday.costUsd)}` : T('noQuotaTitle'))}</span></div>
      </div>
      <div>
        <div class="l"><span>${escapeHtml(rightTitle)}</span></div>
        <div class="n num sm">${rightVal}</div>
        <div class="r"><span class="rt">${escapeHtml(rightFoot)}</span></div>
      </div>
    </div>`;
  }

  const data = usage?.data;
  if (!data) {
    const status = String(usage?.status || 'idle');
    if (status === 'loading' || status === 'idle' || status === 'refreshing') {
      return `<div class="cn"><h3>${escapeHtml(T('loadingShort'))}</h3><p>${escapeHtml(T('loadingQuotaHint'))}</p></div>`;
    }
    const errText = usage?.error || T('noQuotaAvailableBanner');
    return `<div class="cn"><h3>${escapeHtml(meta.label)}</h3><p>${escapeHtml(errText)}</p><button type="button" data-retry-conn>${escapeHtml(T('retry'))}</button></div>`;
  }

  const fOpts = buildQuotaOptions(usage, provider, 'five');
  const wOpts = buildQuotaOptions(usage, provider, 'week');
  const fRes = resolveQuotaOption(fOpts, provider, 'five');
  const wRes = resolveQuotaOption(wOpts, provider, 'week');
  const fWin = fRes.current?.window || data.primaryWindow;
  const wWin = wRes.current?.window || data.secondaryWindow;

  const isCodexUnl = provider === 'codex' && (data.fiveHourUnlimited || activity?.data?.fiveHourUnlimited);
  const fLeft = remainingPercentOf(fWin);
  const wLeft = remainingPercentOf(wWin);
  const fLow = !isCodexUnl && fLeft != null && fLeft <= 10;
  const wLow = wLeft != null && wLeft <= 10;
  const fPace = !isCodexUnl && fWin ? quotaWindowPace(fWin, fRes.current?.paceKey || 'five', provider) : null;
  const wPace = wWin ? quotaWindowPace(wWin, wRes.current?.paceKey || 'week', provider) : null;

  let fiveMain;
  let fiveFoot;
  if (isCodexUnl) {
    fiveMain = `<div class="n txt">${escapeHtml(T('unlimited'))}</div>`;
    fiveFoot = T('codexNo5hLimit');
  } else if (fLeft == null) {
    fiveMain = `<div class="n txt">${escapeHtml(T('notStarted'))}</div>`;
    fiveFoot = T('notStartedHint');
  } else {
    fiveMain = `<div class="n big">${fLeft}<span class="u">%</span></div>`;
    if (fLeft === 0) fiveFoot = `${T('exhausted')} · ${resetFooterText(fWin, false)}`;
    else if (fLow && fPace?.runOutAt && fPace.runOutAt > Date.now()) fiveFoot = T('runOutSoon', { t: formatDurationShort(fPace.runOutAt - Date.now()) });
    else fiveFoot = resetFooterText(fWin, false);
  }

  // Google 5 小时若只有一个独立分组名（mobile-server 字段为 group）则静默显示小标签
  const fiveGroupRaw = fWin?.group || fWin?.groupName;
  const fiveChip = !isCodexUnl && fRes.current && fiveGroupRaw && provider === 'antigravity' && fOpts.length <= 1
    ? `<span class="chip">${escapeHtml(fRes.current.label)}</span>`
    : '';

  const wMain = wLeft == null
    ? `<div class="n txt">${escapeHtml(T('notStarted'))}</div>`
    : `<div class="n sm">${wLeft}<span class="u">%</span></div>`;

  const wResetAt = parseTimestamp(wWin?.resetsAt || wWin?.resetAt);
  let weekPaceText = '';
  if (wLeft === 0) {
    weekPaceText = wResetAt
      ? T('weekExhaustedBack', { time: `${formatMonthDay(wResetAt)} ${formatClock(wResetAt)}` })
      : T('exhausted');
  } else if (wLow && wPace?.runOutAt && wPace.runOutAt > Date.now()) {
    weekPaceText = T('weekRunOutSoon', { t: formatDurationShort(wPace.runOutAt - Date.now(), true) });
  }

  // 唯一 ⇄ 切换按钮放右格底行（隐藏项 ≤10% 显示红点）；有切换按钮时照桌面只留按钮避免撑宽右格。
  const hasToggle = wOpts.length > 1;
  const hiddenLow = fRes.hiddenLow || wRes.hiddenLow;
  const wFoot = hasToggle
    ? `<button type="button" class="chip" data-quota-toggle>${escapeHtml(wRes.current.label)} ⇄${hiddenLow ? '<i class="al" aria-hidden="true"></i>' : ''}</button>`
    : `<span class="rt">${escapeHtml(weekPaceText || resetFooterText(wWin, true))}</span>`;

  return `<div class="q">
    <div class="${fLow ? 'crit' : ''}">
      <div class="l"><span>${escapeHtml(T('fiveHourLeft'))}</span>${fiveChip}</div>
      ${fiveMain}
      ${isCodexUnl || fLeft == null ? '<div class="bar"><i style="width:100%"></i></div>' : quotaBarHtml(fWin, fRes.current?.paceKey || 'five', provider)}
      <div class="r"><span class="rt">${escapeHtml(fiveFoot)}</span></div>
    </div>
    <div class="${wLow ? 'crit' : ''}">
      <div class="l"><span>${escapeHtml(T('weekLeft'))}</span><button type="button" class="lk" data-go="quota">${escapeHtml(T('details'))}${ICONS.go}</button></div>
      ${wMain}
      ${wLeft == null ? '<div class="bar"><i style="width:0%"></i></div>' : quotaBarHtml(wWin, wRes.current?.paceKey || 'week', provider)}
      <div class="r">${wFoot}</div>
    </div>
  </div>`;
}

function buildUsageBanner(slice) {
  // 优先级 1：连不上 Mac（或云同步停更）
  const macOffline = !connectionAlive || (connectionMode === 'cloud' && cloudSnapshotStale());
  if (macOffline) {
    const ts = connectionMode === 'cloud' ? syncUpdatedAt : (slice.usage?.fetchedAt || lastGoodStateAt);
    const text = ts ? T('offlineBanner', { time: formatClock(ts) }) : T('offlineBannerNoTime');
    return { tone: 'bad', text, retry: true };
  }
  const usage = slice.usage;
  if (usage?.status === 'error' && usage?.data) {
    const ts = usage.fetchedAt || usage.data?.heldAt;
    if (/auth|login|401|expired|token/i.test(String(usage.error || '')) && provider === 'claude') {
      return { tone: 'bad', text: T('authExpiredBanner'), retry: false };
    }
    return { tone: 'bad', text: T('staleBanner', { time: formatClock(ts || Date.now()) }), retry: true };
  }
  if (usage?.data?.heldAt && provider === 'antigravity') {
    return { tone: 'off', text: T('heldBanner', { time: formatClock(usage.data.heldAt) }), retry: false };
  }
  const svc = slice.serviceStatus;
  if (svc && ['minor', 'major', 'critical', 'maintenance'].includes(svc.level)) {
    const affected = (Array.isArray(svc.components) ? svc.components : [])
      .filter((c) => c?.level && c.level !== 'none')
      .map((c) => c.name)
      .filter(Boolean);
    const detail = svc.incidents?.[0]?.name || affected.join(' / ') || svc.description || '';
    const svcName = provider === 'codex' ? 'OpenAI' : metaOf(provider).label;
    const text = detail
      ? T('serviceIssueBanner', { name: svcName, desc: detail })
      : T('serviceIssueNoDetail', { name: svcName, level: T(`serviceLevel_${svc.level}`) });
    const home = typeof svc.home === 'string' && /^https:\/\//.test(svc.home) ? svc.home : '';
    return {
      tone: svc.level === 'critical' || svc.level === 'major' ? 'bad' : 'warn',
      text,
      retry: false,
      link: home ? { url: home, label: T('statusPageShort') } : null
    };
  }
  const sp = slice.activity?.data?.scanProgress;
  if (sp && sp.total > 0 && sp.done < sp.total) {
    return { tone: 'off', text: T('scanningBanner', { done: sp.done, total: sp.total }), retry: false };
  }
  return null;
}

function renderBannerHtml(banner) {
  if (!banner) return '';
  const cls = banner.tone === 'bad' ? 'nb bad' : banner.tone === 'warn' ? 'nb warn' : 'nb';
  const dotCls = banner.tone === 'bad' ? 'dot bad' : banner.tone === 'warn' ? 'dot warn' : 'dot off';
  const btn = banner.retry ? `<button type="button" data-retry-conn>${escapeHtml(T('retry'))}</button>` : '';
  const link = banner.link
    ? `<a href="${escapeHtml(banner.link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(banner.link.label)}</a>`
    : '';
  return `<div class="${cls}"><i class="${dotCls}"></i><span>${escapeHtml(banner.text)}</span>${link}${btn}</div>`;
}

function renderTokenTabByRange(slice, W, H, calDays, chatDays, modelColors, compact = false, range = tokenRange) {
  const activity = slice.activity;
  if (range !== 'quota') {
    const actStatus = String(activity?.status || 'idle');
    const hasRecords = normalizedDays(activity).length > 0 || Boolean(activity?.data?.weeklyReport);
    if (!activity?.data && (actStatus === 'loading' || actStatus === 'idle' || actStatus === 'refreshing')) {
      return `<div class="em" style="min-height:${H}px"><span>${escapeHtml(T('loadingActivityHint'))}</span></div>`;
    }
    if (actStatus === 'error' && !hasRecords) {
      const reason = activity?.error ? `<small style="display:block;margin-top:6px;color:var(--ink2);font-size:12px">${escapeHtml(activity.error)}</small>` : '';
      return `<div class="em" style="min-height:${H}px;flex-direction:column;text-align:center;padding:0 12px"><b>${escapeHtml(T('activityErrorTitle'))}</b>${reason}</div>`;
    }
  }
  if (range === 'quota') {
    return renderQuotaTab(slice, W, H, calDays, compact);
  } else if (range === 'week') {
    return renderWeekTab(slice, W, H, calDays, chatDays, modelColors, compact);
  } else if (range === 'month') {
    return renderMonthTab(slice, W, H, calDays, chatDays, compact);
  } else if (range === 'year') {
    return renderYearTab(slice, W, H, activity, compact);
  } else {
    return renderRecapTab(slice, W, H, activity, calDays, compact);
  }
}

function renderUsageView(slice) {
  const heroHtml = usageHeroHtml(slice, provider);
  if (els.quotaGrid._markup !== heroHtml || !els.quotaGrid.querySelector('.q')) {
    els.quotaGrid.innerHTML = heroHtml;
    els.quotaGrid._markup = heroHtml;
  }

  const banner = buildUsageBanner(slice);
  els.usageBanner.innerHTML = renderBannerHtml(banner);

  // 5 标签（无额度平台自动藏掉「额度」标签）
  const showQuota = providerHasQuota(provider);
  const ranges = showQuota ? CARDS.RANGES : CARDS.RANGES.filter((r) => r !== 'quota');
  if (!ranges.includes(tokenRange)) tokenRange = 'week';
  const labels = { quota: T('tabQuota'), week: T('tab7d'), month: T('tab30d'), year: T('tab1y'), recap: T('tabRecap') };
  els.tokenRange.innerHTML = ranges.map((r) =>
    `<button type="button" role="tab" data-token-range="${r}" class="${r === tokenRange ? 'on' : ''}" aria-selected="${r === tokenRange}" aria-pressed="${r === tokenRange}">${escapeHtml(labels[r])}</button>`
  ).join('');

  const W = getChartWidth();
  const activity = slice.activity;
  const calDays = buildCalendarDays(activity, 30);
  const chatDays = activity?.data?.chatDays || {};
  const modelColors = activity?.data?.modelColors || null;

  fitMobileChart(els.tokenCard, els.usageHero, (height) => {
    els.tokenCard.innerHTML = renderTokenTabByRange(slice, W, height, calDays, chatDays, modelColors, height < 196);
  });
  fitSummary(els.tokenCard);
  chartInteractions.refresh(provider, lang, [mobileQuotaMode, slice.usageGeneration], slice.usage);
}

function summaryHtml(label, sessions, cost) {
  const parts = [
    label && `<span>${escapeHtml(label)}</span>`,
    sessions > 0 && `<span class="sessions">${escapeHtml(T('sessionsShort', { n: sessions }))}</span>`,
    cost > 0 && `<span class="cost">≈${escapeHtml(formatUsd(cost))}</span>`
  ].filter(Boolean);
  return `<span class="sp metrics">${parts.join('') || escapeHtml(T('noUsage'))}</span>`;
}

// 色条先由 flex 缩短。若仍不够，按实际文字宽度整段取舍，金额不截断。
function fitSummary(body) {
  const metrics = body.querySelector('.dy .metrics');
  const last = metrics?.lastElementChild;
  if (!last) return;
  for (const field of metrics.querySelectorAll('.sessions, .cost')) {
    // scrollWidth 会取整，差不到一个像素时仍可能出现省略号。
    if (last.getBoundingClientRect().right <= metrics.getBoundingClientRect().right) break;
    field.hidden = true;
  }
}

function daySummaryFooterHtml(dayObj, chatDays, activity, clickGo = 'day') {
  if (!dayObj) {
    return `<button type="button" class="dy" data-go="${clickGo}"><b>${escapeHtml(T('todayShort'))}</b><span class="sp">${escapeHtml(T('noUsage'))}</span>${ICONS.go}</button>`;
  }
  const md = formatMonthDay(dayObj.day);
  const hit = computeCacheHit(dayObj);
  const models = dayModelsList(dayObj, activity);
  const total = dayObj.tokens || 0;
  const segBar = models.length && total > 0
    ? `<span class="mx">${models.slice(0, 4).map((m) => `<i class="${escapeHtml(m.className || '')}" style="flex:${Math.max(0.04, (m.tokens || 0) / total)};background:${escapeHtml(m.styleColor || 'var(--a)')}"></i>`).join('')}</span>`
    : '';
  const hitText = hit == null ? '' : T('hitSummary', { hit: formatHitRate(hit) });
  const chatCount = Number(chatDays?.[dayObj.day]) || 0;
  const summary = total > 0
    ? summaryHtml(hitText, dayObj.sessions ?? dayObj.threads, dayObj.costUsd)
    : summaryHtml(chatCount > 0 ? T('normalChatsNote', { n: chatCount }).replace(/[，,].*$/, '') : T('noUsage'));
  return `<button type="button" class="dy" data-go="${clickGo}"><b>${escapeHtml(md)}</b>${segBar}${summary}${ICONS.go}</button>`;
}

function renderQuotaTab(slice, W, H, calDays, compact = false) {
  const usage = slice.usage;
  const data = usage?.data;
  const wOpts = buildQuotaOptions(usage, provider, 'week');
  const wRes = resolveQuotaOption(wOpts, provider, 'week');
  const wWin = wRes.current?.window || data?.secondaryWindow;
  const wLeft = remainingPercentOf(wWin);
  const pace = wWin ? quotaWindowPace(wWin, wRes.current?.paceKey || 'week', provider) : null;
  const resetAt = parseTimestamp(wWin?.resetsAt || wWin?.resetAt);
  const spanMs = (PACE?.windowDurationMs?.(wRes.current?.paceKey || 'week', provider)) || (7 * 86_400_000);
  const startAt = resetAt ? resetAt - spanMs : Date.now() - spanMs;

  let statHtml;
  if (!wWin || wLeft == null || !pace || !Number.isFinite(pace.elapsedPercent)) {
    statHtml = `<div class="st"><div><small>${escapeHtml(T('vsPace'))}</small><strong>—</strong></div><div><small>${escapeHtml(T('atThisPace'))}</small><strong>${escapeHtml(T('justStarted'))}</strong></div></div>`;
  } else {
    const gap = Math.round(wLeft - (100 - pace.elapsedPercent));
    const gapHtml = gap >= 0
      ? `${escapeHtml(T('aheadPace', { n: Math.abs(gap) }))}<span class="u">${escapeHtml(T('pointsUnit'))}</span>`
      : `${escapeHtml(T('behindPace', { n: Math.abs(gap) }))}<span class="u">${escapeHtml(T('pointsUnit'))}</span>`;
    const runOut = pace.runOutAt && resetAt && pace.runOutAt < resetAt
      ? T('runOutOn', { date: formatMonthDay(pace.runOutAt) })
      : T('wontRunOut');
    statHtml = `<div class="st"><div><small>${escapeHtml(T('vsPace'))}</small><strong>${gapHtml}</strong></div><div><small>${escapeHtml(T('atThisPace'))}</small><strong>${escapeHtml(runOut)}</strong></div></div>`;
  }

  // 提取周燃尽曲线历史点（手机快照存于 slice.history.week / .day，每项为 { t, five, week, ex }，字段值为已用百分比）
  // 额外分组（如 Fable）只读 p.ex 对应键，绝不借用主周曲线 p.week；无独立采样时由 charts.quotaChart 展示「积累中」。
  const rawHist = slice.history?.week || slice.history?.day || [];
  const isExtraGroup = Boolean(wRes.current?.key?.startsWith('extra:'));
  const extraKeys = isExtraGroup
    ? [...new Set([wRes.current.rawKey, wWin?.name, wWin?.group, wWin?.label, wRes.current.label].filter(Boolean))]
    : [];
  const samples = (Array.isArray(rawHist) ? rawHist : [])
    .map((p) => {
      const t = parseTimestamp(p?.t ?? p?.at ?? p?.ts);
      let used = null;
      if (isExtraGroup) {
        if (p?.ex && typeof p.ex === 'object') {
          for (const k of extraKeys) {
            if (Number.isFinite(p.ex[k])) {
              used = p.ex[k];
              break;
            }
          }
        }
      } else {
        used = Number.isFinite(p?.week) ? p.week
          : Number.isFinite(p?.usedPercent) ? p.usedPercent
            : Number.isFinite(p?.used) ? p.used
              : null;
      }
      if (!t || used == null || t < startAt - 3600_000) return null;
      const clampedUsed = Math.max(0, Math.min(100, used));
      return { t, remainingPercent: 100 - clampedUsed, usedPercent: clampedUsed };
    })
    .filter(Boolean)
    .sort((a, b) => a.t - b.t);

  // mobile-server.js 导出的 5 小时窗口字段为 { startAt, endAt, peak }
  const fiveBars = (slice.activity?.data?.fiveHourWindows || []).map((w) => {
    const peak = Number(w.peak ?? w.maxUsedPercent ?? w.usedPercent) || 0;
    return {
      startAt: parseTimestamp(w.startAt),
      endAt: parseTimestamp(w.endAt),
      peak,
      maxUsedPercent: peak,
      usedPercent: peak
    };
  }).filter((w) => w.startAt);

  const svg = CHARTS.quotaChart({
    samples,
    resetAt: resetAt || (startAt + spanMs),
    now: Date.now(),
    remainingPercent: wLeft,
    fiveHourWindows: fiveBars,
    pace,
    durationMs: spanMs,
    provider,
    paceKey: wRes.current?.paceKey || 'week'
  }, {
    disablePreview: Boolean(!resetAt || wLeft == null || wWin?.inactive || wWin?.stale || data?.heldAt
      || usage?.status === 'error' || PACE.isStale(usage?.fetchedAt, usage?.staleAfterMs)),
    width: W,
    height: H,
    lang: langCode(),
    dark: isDarkMode(),
    phone: true,
    short: window.innerHeight <= 780
  });

  const lastDay = calDays[calDays.length - 1] || null;
  return `${statHtml}<div class="ch${compact ? ' compact' : ''}" data-chart="quota" style="height:${H}px">${svg}</div>${daySummaryFooterHtml(lastDay, slice.activity?.data?.chatDays, slice.activity, 'day')}`;
}

function renderWeekTab(slice, W, H, calDays, chatDays, modelColors, compact = false) {
  const weekView = CARDS.buildView('week', slice.activity?.data || null);
  const last7 = calDays.slice(-7);
  const todayKey = last7[last7.length - 1]?.day || '';
  const selKey = selectedDayByProvider[provider] && last7.some((d) => d.day === selectedDayByProvider[provider])
    ? selectedDayByProvider[provider]
    : todayKey;
  const selDay = last7.find((d) => d.day === selKey) || last7[last7.length - 1] || null;
  const sum7 = Number(weekView?.totals?.tokens) || last7.reduce((s, d) => s + (d.tokens || 0), 0);
  const change = CARDS.changeInfo(weekView, lang);
  const deltaTag = change ? ` ${change.short}` : '';

  const selTitle = selDay && selDay.day === todayKey ? T('todayTokens') : formatMonthDay(selDay?.day);
  const statHtml = `<div class="st">
    <div><small>${escapeHtml(selTitle)}</small><strong>${formatTokensBigHtml(selDay?.tokens || 0)}</strong></div>
    <div><small>${escapeHtml(`${T('recent7d')}${deltaTag}`)}</small><strong>${formatTokensBigHtml(sum7, true)}</strong></div>
  </div>`;

  const chartDays = last7.map((d) => ({
    day: d.day,
    tokens: d.tokens || 0,
    models: dayModelsList(d, slice.activity)
  }));
  const chartHtml = CHARTS.weekChart({ days: chartDays }, {
    width: W,
    height: H,
    phone: true,
    dark: isDarkMode(),
    lang: langCode(),
    selectedDay: selDay?.day || '',
    chatDays,
    modelColors
  });

  return `${statHtml}<div class="ch${compact ? ' compact' : ''}" data-chart="week" style="height:${H}px">${chartHtml}</div>${daySummaryFooterHtml(selDay, chatDays, slice.activity, 'day')}`;
}

function renderMonthTab(slice, W, H, calDays, chatDays, compact = false) {
  const monthView = CARDS.buildView('month', slice.activity?.data || null);
  const last30 = calDays.slice(-30);
  const todayKey = last30[last30.length - 1]?.day || '';
  const selKey = selectedDayByProvider[provider] && last30.some((d) => d.day === selectedDayByProvider[provider])
    ? selectedDayByProvider[provider]
    : todayKey;
  const selDay = last30.find((d) => d.day === selKey) || last30[last30.length - 1] || null;
  const sum30 = Number(monthView?.totals?.tokens) || last30.reduce((s, d) => s + (d.tokens || 0), 0);
  const change = CARDS.changeInfo(monthView, lang);
  const deltaTag = change ? ` ${change.short}` : '';

  const selTitle = selDay && selDay.day === todayKey ? T('todayTokens') : formatMonthDay(selDay?.day);
  const statHtml = `<div class="st">
    <div><small>${escapeHtml(selTitle)}</small><strong>${formatTokensBigHtml(selDay?.tokens || 0)}</strong></div>
    <div><small>${escapeHtml(`${T('recent30d')}${deltaTag}`)}</small><strong>${formatTokensBigHtml(sum30, true)}</strong></div>
  </div>`;

  // monthChart 按可用高度选择格阵行列数，同时保留摘要。
  const gridHtml = CHARTS.monthChart({ days: last30 }, {
    width: W,
    height: H,
    phone: true,
    lang: langCode(),
    dark: isDarkMode(),
    selectedDay: selDay?.day || ''
  });

  const tight = H < 155;
  return `${statHtml}<div class="ch${compact ? ' compact' : ''}${tight ? ' tight' : ''}" data-chart="month" style="height:${H}px">${gridHtml}</div>${daySummaryFooterHtml(selDay, chatDays, slice.activity, 'day')}`;
}

function buildYearContext(activity) {
  const view = CARDS.buildView('year', activity?.data || null);
  return {
    buckets: view?.buckets || [],
    weeks: view?.weeks || [],
    view
  };
}

function renderYearTab(slice, W, H, activity, compact = false) {
  const { buckets, weeks } = buildYearContext(activity);
  const ymOf = (b) => String(b?.start || b?.key || '').slice(0, 7);
  const lastBucket = buckets[buckets.length - 1] || null;
  const savedYm = String(selectedMonthByProvider[provider] || '').slice(0, 7);
  const selYm = savedYm && buckets.some((b) => ymOf(b) === savedYm)
    ? savedYm
    : ymOf(lastBucket);
  const selectedWeek = weeks.find((w) => w.end === selectedWeekByProvider[provider]);
  const selBucket = buckets.find((b) => ymOf(b) === selYm) || lastBucket;
  const sumYear = buckets.reduce((s, b) => s + (b.totals?.tokens || 0), 0);

  const selMonthNum = Number(selYm.slice(5, 7));
  const isCurrentMonth = selBucket && lastBucket && ymOf(selBucket) === ymOf(lastBucket);
  const interval = selectedWeek && `${formatMonthDay(selectedWeek.start)}–${formatMonthDay(selectedWeek.end)}`;
  const leftLabel = interval || (isCurrentMonth && selMonthNum
    ? T('thisMonthToDate', { m: selMonthNum, monthEn: EN_MONTHS[selMonthNum - 1] })
    : formatMonthLabel(selYm));

  const statHtml = `<div class="st">
    <div><small>${escapeHtml(leftLabel)}</small><strong>${formatTokensBigHtml(selectedWeek?.tokens ?? selBucket?.totals?.tokens ?? 0)}</strong></div>
    <div><small>${escapeHtml(T('recent1y'))}</small><strong>${formatTokensBigHtml(sumYear, true)}</strong></div>
  </div>`;

  const svg = CHARTS.yearChart({ weeks }, {
    width: W,
    height: H,
    lang: langCode(),
    dark: isDarkMode(),
    phone: true, selectedWeek: selectedWeek?.end, selectedMonth: selYm
  });

  // 底部摘要行（选中月）
  const tot = selBucket?.totals || {};
  const hit = computeCacheHit(tot);
  const actDays = Number(tot.activeDays) || 0;
  const parts = [];
  if (hit != null && tot.tokens > 0) parts.push(T('hitSummary', { hit: formatHitRate(hit) }));
  if (actDays > 0) parts.push(T('activeDaysShort', { n: actDays }));
  if (selectedWeek) parts.splice(0, parts.length, interval, formatTokensText(selectedWeek.tokens));
  const foot = `<button type="button" class="dy" data-go="month"><b>${escapeHtml(formatMonthLabel(selYm))}</b><span class="sp">${escapeHtml(parts.join(' · ') || T('noUsage'))}</span>${ICONS.go}</button>`;

  return `${statHtml}<div class="ch${compact ? ' compact' : ''}" data-chart="year" style="height:${H}px">${svg}</div>${foot}`;
}

function renderRecapTab(slice, W, H, activity, calDays, compact = false) {
  const recapView = CARDS.buildView('recap', activity?.data || null);
  const rep = recapView?.report || activity?.data?.weeklyReport;
  const today = (calDays && calDays[calDays.length - 1]) || buildCalendarDays(activity, 1)[0];
  const total = Number(rep?.tokens ?? recapView?.totals?.tokens) || 0;
  const change = CARDS.changeInfo(recapView, lang);
  const deltaTag = change ? ` ${change.short}` : '';

  const statHtml = `<div class="st">
    <div><small>${escapeHtml(T('todayTokens'))}</small><strong>${formatTokensBigHtml(today.tokens)}</strong></div>
    <div><small>${escapeHtml(`${T('lastWeek')}${deltaTag}`)}</small><strong>${formatTokensBigHtml(total, true)}</strong></div>
  </div>`;

  const chartHtml = CARDS.recapHtml(recapView, { lang, dark: isDarkMode() });

  const startDay = rep?.start || rep?.startDay;
  const endDay = rep?.end || rep?.endDay;
  const rangeText = startDay && endDay ? `${formatMonthDay(startDay)}–${formatMonthDay(endDay)}` : '';
  const summary = summaryHtml(rangeText, rep?.sessions, rep?.costUsd);
  const foot = `<button type="button" class="dy" data-go="report"><b>${escapeHtml(T('lastWeek'))}</b>${summary}<span>${escapeHtml(T('fullRecap'))}</span>${ICONS.go}</button>`;

  return `${statHtml}<div class="ch${compact ? ' compact' : ''}" data-chart="recap" style="height:${H}px">${chartHtml}</div>${foot}`;
}

// ============================================================================
// 2. 重置页（只读：色块倒计时 + 票根式重置卡 + 接下来时间线）
// ============================================================================

function collectResetCards(slice) {
  const now = Date.now();
  const cards = [];
  // mobile-server.js 把官方重置卡放在 slice.usage.data.resetCredits（保留旧路径兼容）
  const rc = slice.usage?.data?.resetCredits || slice.resetCredits?.data || null;
  const officialList = Array.isArray(rc?.credits) ? rc.credits : Array.isArray(rc?.cards) ? rc.cards : [];
  for (const c of officialList) {
    if (!c || c.status === 'redeemed') continue;
    const rawCount = c.resetsLeft ?? c.remaining ?? c.count;
    const count = rawCount !== null && rawCount !== undefined && Number.isFinite(Number(rawCount))
      ? Math.max(0, Number(rawCount))
      : 1;
    const exp = parseTimestamp(c.expiresAt || c.expireAt);
    const status = String(c.status || 'available');
    const expired = Boolean((exp && exp <= now) || status === 'expired');
    // 只有状态为 available 或 pending、未过期且剩余次数 > 0 的卡才计入可用张数；
    // paused / unavailable / 0 次 / 已过期的卡仍列出，但置灰并写明状态。
    const usable = !expired && count > 0 && (status === 'available' || status === 'pending');
    const kind = c.title
      || (/5|session/i.test(String(c.kind || c.type || ''))
        ? T('officialReset5h')
        : /week/i.test(String(c.kind || c.type || ''))
          ? T('officialResetWeek')
          : T('officialResetFull'));
    cards.push({
      official: true,
      count,
      status,
      usable,
      kind,
      expiresAt: exp,
      expired,
      soon: Boolean(usable && exp && exp > now && exp - now < 3 * 86_400_000)
    });
  }
  const manual = Array.isArray(slice.manualCredits) ? slice.manualCredits : [];
  for (const m of manual) {
    const exp = parseTimestamp(m?.expiresAt);
    const count = Math.max(1, Number(m?.count) || 1);
    const expired = Boolean(exp && exp <= now);
    cards.push({
      official: false,
      count,
      status: expired ? 'expired' : 'available',
      usable: !expired,
      kind: T('manualRecord'),
      expiresAt: exp,
      expired,
      soon: Boolean(!expired && exp && exp > now && exp - now < 3 * 86_400_000)
    });
  }
  cards.sort((a, b) => {
    if (a.usable !== b.usable) return a.usable ? -1 : 1;
    if (a.expired !== b.expired) return a.expired ? 1 : -1;
    return (a.expiresAt || Infinity) - (b.expiresAt || Infinity);
  });
  return { cards, meta: rc };
}

function renderResetView(slice, provider = els.app.dataset.p, preview = false) {
  const now = Date.now();
  const usage = slice.usage?.data;
  const isCodexUnl = provider === 'codex' && (usage?.fiveHourUnlimited || slice.activity?.data?.fiveHourUnlimited);
  const fWin = !isCodexUnl ? usage?.primaryWindow : null;
  const wWin = usage?.secondaryWindow;
  const fReset = parseTimestamp(fWin?.resetsAt || fWin?.resetAt);
  const wReset = parseTimestamp(wWin?.resetsAt || wWin?.resetAt);

  const useFive = Boolean(fReset && fReset > now);
  const firstReset = useFive ? fReset : (wReset && wReset > now ? wReset : null);
  const firstSpan = useFive ? 5 * 3600_000 : 7 * 86_400_000;
  const leftMs = firstReset ? Math.max(0, firstReset - now) : 0;
  const progressPct = firstReset ? Math.max(4, Math.min(100, ((firstSpan - leftMs) / firstSpan) * 100)) : 0;

  const { cards, meta: rcMeta } = collectResetCards(slice);
  const activeCards = cards.filter((c) => c.usable);
  const totalCount = activeCards.reduce((s, c) => s + c.count, 0);
  const earliest = activeCards.find((c) => c.expiresAt)?.expiresAt || null;

  const leftHero = firstReset
    ? `<div>
        <div class="l"><span>${escapeHtml(useFive ? T('resetCountdown5h') : T('resetCountdownWeek'))}</span></div>
        <div class="n big two">${formatCountdownTwoUnits(leftMs)}</div>
        <div class="bar"><i style="width:${progressPct.toFixed(1)}%"></i></div>
        <div class="r">${escapeHtml(T('resetAt', { date: formatMonthDay(firstReset), weekday: weekdayLabel(firstReset), time: formatClock(firstReset) }))}</div>
      </div>`
    : `<div>
        <div class="l"><span>${escapeHtml(T('noAutoResetTitle'))}</span></div>
        <div class="n txt">${escapeHtml(T('noAutoResetWord'))}</div>
        <div class="bar"><i style="width:0%"></i></div>
        <div class="r">${escapeHtml(T('noAutoResetHint', { name: metaOf(provider).label }))}</div>
      </div>`;

  const pips = activeCards.slice(0, 6).map((c) => `<i class="${c.official ? 'on' : ''}"></i>`).join('');
  const rightHero = `<div>
    <div class="l"><span>${escapeHtml(T('resetCardsHead'))}</span></div>
    <div class="n sm">${totalCount}${T('cardsUnit') ? `<span class="u">${escapeHtml(T('cardsUnit'))}</span>` : ''}</div>
    <div class="pips">${pips}</div>
    <div class="r">${escapeHtml(earliest ? T('earliestExpire', { date: formatMonthDay(earliest) }) : T('noResetCardsShort'))}</div>
  </div>`;

  const hero = `<div class="q">${leftHero}${rightHero}</div>`;
  if (preview) return hero;
  els.resetHero.innerHTML = hero;

  // 白页：重置卡票根（只读）+ 接下来时间线
  const ticketsHtml = cards.length
    ? `<div class="tks">${cards.map((c) => {
      const cls = `tk1${c.official ? ' of' : ''}${!c.usable ? ' exp' : c.soon ? ' w' : ''}`;
      let sub = '';
      if (c.expired) {
        sub = c.expiresAt ? T('cardExpired', { date: formatMonthDay(c.expiresAt) }) : T('statusUnavailable');
      } else if (!c.usable) {
        const st = c.status === 'paused' ? T('statusPaused') : T('statusUnavailable');
        sub = c.expiresAt ? `${st} · ${formatMonthDay(c.expiresAt)}` : st;
      } else if (c.status === 'pending') {
        sub = c.expiresAt
          ? `${T('cardExpireIn', { date: formatMonthDay(c.expiresAt), t: formatDurationShort(c.expiresAt - now) })} · ${T('statusPending')}`
          : T('statusPending');
      } else {
        sub = c.expiresAt
          ? T('cardExpireIn', { date: formatMonthDay(c.expiresAt), t: formatDurationShort(c.expiresAt - now) })
          : T('noExpiryShort');
      }
      return `<div class="${cls}"><div class="no">${c.count}${T('cardsUnit') ? `<small>${escapeHtml(T('cardsUnit'))}</small>` : ''}</div><div class="tx"><b>${escapeHtml(c.kind)}</b><small>${escapeHtml(sub)}</small></div></div>`;
    }).join('')}</div>`
    : `<p class="nt">${escapeHtml(T('noResetCardsShort'))}</p>`;

  const hasOfficial = cards.some((c) => c.official);
  let withheldNote = '';
  if (!hasOfficial && rcMeta?.error) {
    withheldNote = `<p class="nt">${escapeHtml(rcMeta.error)}</p>`;
  } else if (provider === 'claude') {
    withheldNote = `<p class="nt">${escapeHtml(T('withheldClaude'))}</p>`;
  } else if (provider === 'antigravity') {
    withheldNote = `<p class="nt">${escapeHtml(T('withheldGoogle'))}</p>`;
  }

  // 接下来时间线（使用语义化 <time> / <i> / <span> / <em> 匹配 ui.css .phone .tl，避免折行）
  const events = [];
  if (fReset && fReset > now) {
    const fl = remainingPercentOf(fWin);
    const fGrp = fWin?.group || fWin?.groupName;
    const fTitle = fGrp && provider === 'antigravity'
      ? T('fiveHourScoped', { scope: displayGroupName(fGrp, provider) })
      : T('fiveHourQuotaName');
    events.push({ t: fReset, title: fTitle, sub: fl != null ? T('remainingShort', { n: fl }) : '', kind: 'r' });
  }
  if (wReset && wReset > now) {
    const wl = remainingPercentOf(wWin);
    const wGrp = wWin?.group || wWin?.groupName;
    const scope = wGrp ? T('weekQuotaScoped', { scope: displayGroupName(wGrp, provider) }) : T('weekQuotaName');
    events.push({ t: wReset, title: scope, sub: wl != null ? T('remainingShort', { n: wl }) : '', kind: 'r' });
  }
  for (const ex of usage?.extraWindows || []) {
    const er = parseTimestamp(ex?.resetsAt || ex?.resetAt);
    if (!er || er <= now) continue;
    const el = remainingPercentOf(ex);
    const exName = displayGroupName(ex.group || ex.shortLabel || ex.label || ex.name || ex.groupName || ex.key, provider);
    const isFiveEx = ex.fold === 'five' || ex.windowKind === 'fiveHour';
    events.push({
      t: er,
      title: isFiveEx ? T('fiveHourScoped', { scope: exName }) : T('weekQuotaScoped', { scope: exName }),
      sub: el != null ? T('remainingShort', { n: el }) : '',
      kind: 'r'
    });
  }
  for (const c of activeCards) {
    if (!c.expiresAt) continue;
    events.push({ t: c.expiresAt, title: T('cardExpireEvent', { n: c.count }), sub: c.kind, kind: c.soon ? 'w' : 'c' });
  }
  events.sort((a, b) => a.t - b.t);

  const claudeLink = provider === 'claude'
    ? `<a class="lk" href="https://claude.ai/settings/usage" target="_blank" rel="noopener noreferrer">${escapeHtml(T('officialUsagePage'))}${ICONS.go}</a>`
    : '';

  const timelineHtml = events.length
    ? `<ul class="tl">${events.map((ev) => {
      const dt = formatMonthDay(ev.t);
      const subTime = `${weekdayLabel(ev.t)} ${formatClock(ev.t)}`;
      const right = T('inTime', { t: formatDurationShort(ev.t - now) });
      return `<li class="${ev.kind}"><time>${escapeHtml(dt)}<small>${escapeHtml(subTime)}</small></time><i></i><span>${escapeHtml(ev.title)}<small>${escapeHtml(ev.sub)}</small></span><em>${escapeHtml(right)}</em></li>`;
    }).join('')}</ul>`
    : `<p class="nt">${escapeHtml(T('noDataDay'))}</p>`;

  els.resetCards.innerHTML = `
    ${!connectionAlive ? renderBannerHtml(buildUsageBanner(slice)) : ''}
    <div class="sh"><b>${escapeHtml(T('resetCardsHead'))}</b><span class="ro-hint">${escapeHtml(T('addOnMac'))}</span></div>
    ${ticketsHtml}
    ${withheldNote}
    <div class="sh"><b>${escapeHtml(T('upcomingHead'))}</b>${claudeLink}</div>
    ${timelineHtml}
  `;
}

// ============================================================================
// 3. 雷达页（色块三目标 + 风筝图 + 选型图 + 六档强度 + 省钱提示 + 三明细页）
// ============================================================================

function radarItemsOf(slice) {
  const iq = slice.radar?.data?.modelIq;
  const raw = Array.isArray(iq?.items) ? iq.items : Array.isArray(slice.radar?.data?.items) ? slice.radar.data.items : [];
  return raw.filter((it) => Number.isFinite(Number(it?.score ?? it?.s)));
}

function radarSelectionContext(slice) {
  const radar = slice.radar?.data || null;
  const scoreMode = radar?.modelIq?.scoreMode || null;
  const items = radarItemsOf(slice);
  const goal = radarGoalByProvider[provider] || 'smart';
  const manual = radarSelectedByProvider[provider] || null;
  let selected = null;
  if (manual) {
    selected = items.find((x) => (x.modelLabel || x.n) === manual.n && (x.reasoningEffort || x.e) === manual.e) || null;
  }
  if (!selected && items.length) {
    selected = CHARTS.recommendRadarItem(items, goal, { scoreMode }) || items[0];
  }
  const allFamilies = CHARTS.radarFamilies(items, selected, { scoreMode, all: true });
  const currentFamily = selected ? allFamilies.find((f) => f.n === (selected.modelLabel || selected.n)) : null;
  return { radar, scoreMode, items, goal, selected, allFamilies, currentFamily };
}

function buildRadarBanner(slice, items) {
  if (!connectionAlive) {
    const ts = slice.radar?.fetchedAt || lastGoodStateAt;
    return { tone: 'bad', text: ts ? T('offlineBanner', { time: formatClock(ts) }) : T('offlineBannerNoTime'), retry: true };
  }
  if (slice.radar?.status === 'error' && items.length) {
    return { tone: 'bad', text: T('radarErrBanner'), retry: true };
  }
  const iq = slice.radar?.data?.modelIq;
  const updatedAt = parseTimestamp(iq?.updatedAt || slice.radar?.data?.updatedAt);
  if (updatedAt && Date.now() - updatedAt > 72 * 3600_000) {
    return { tone: 'warn', text: T('radarStaleBanner', { date: formatMonthDay(updatedAt) }), retry: false };
  }
  if (iq?.partial && Number(iq.receivedCount) < Number(iq.requestedCount)) {
    return { tone: 'off', text: T('radarPartialBanner', { n: iq.receivedCount, total: iq.requestedCount }), retry: false };
  }
  // 掉分 >= 2 分检查
  for (const it of items) {
    const rs = it.recentScores;
    if (Array.isArray(rs) && rs.length >= 2) {
      const prev = Number(rs[rs.length - 2]?.score);
      const curr = Number(rs[rs.length - 1]?.score);
      if (Number.isFinite(prev) && Number.isFinite(curr) && prev - curr >= 2) {
        return { tone: 'warn', text: T('radarDropBanner', { model: it.modelLabel || it.n, delta: (prev - curr).toFixed(1) }), retry: false };
      }
    }
  }
  return null;
}

function renderRadarView(slice) {
  const ctx = radarSelectionContext(slice);
  const { items, goal, selected, scoreMode, currentFamily } = ctx;

  if (!selected) {
    const sourceUrl = slice.radar?.data?.sourceUrl || 'https://codexradar.com/';
    els.radarHero.innerHTML = `<div class="cn">
      <h3>${escapeHtml(T('radarNoDataTitle'))}</h3>
      <p>${escapeHtml(T('radarNoDataBody'))}</p>
      <a class="btn-like" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(T('openRadarShort'))}</a>
    </div>`;
    els.radarBanner.innerHTML = '';
    const todayM = todayActivityModels(slice.activity);
    els.radarBody.innerHTML = `
      <div class="sh"><b>${escapeHtml(T('todayModelsHead'))}</b><small>${escapeHtml(todayM.total ? `${formatTokensText(todayM.total)}${todayM.cost ? ` · ≈${formatUsd(todayM.cost)}` : ''}` : T('noUsage'))}</small></div>
      ${todayM.rows.length ? `<div class="rw2">${todayM.rows.map((r) => `<div><span>${escapeHtml(r.name)}</span><u><i class="${escapeHtml(r.className)}" style="width:${Math.max(4, Math.round(r.share * 100))}%;background:${escapeHtml(r.styleColor || 'var(--a)')}"></i></u><small>${Math.round(r.share * 100)}%</small><b>${escapeHtml(formatTokensText(r.tokens))}</b></div>`).join('')}</div>` : `<p class="nt">${escapeHtml(T('noUsage'))}</p>`}
    `;
    return;
  }

  const goals = [['smart', T('goalSmart')], ['value', T('goalValue')], ['fast', T('goalFast')]];
  const score = Math.round(Number(selected.score ?? selected.s));
  const avgCost = CHARTS.radarAverageCost(selected);
  const avgSec = CHARTS.radarAverageSeconds(selected);
  const kiteSvg = CHARTS.kiteChart(selected, computeMobileKiteOptions(langCode()));
  const hasTasks = Boolean(kiteSvg);

  let rightVisual = kiteSvg;
  if (!rightVisual) {
    const passText = Number.isFinite(selected.passed) && Number.isFinite(selected.tasks)
      ? `${selected.passed}/${selected.tasks}`
      : '—';
    const timeText = selected.wallTimeHuman || formatRadarDuration(avgSec);
    rightVisual = `<div class="rl" style="align-items:flex-end;justify-content:center;font-size:12px;color:rgba(255,255,255,.88)"><span>${escapeHtml(passText)}</span><small>${escapeHtml(timeText)}</small></div>`;
  }

  els.radarHero.innerHTML = `
    <div class="gl">
      ${goals.map(([k, label]) => `<button type="button" data-goal="${k}" class="${k === goal ? 'on' : ''}">${escapeHtml(label)}</button>`).join('')}
      <span class="sp"></span>
      <button type="button" class="lk" data-go="worth">${escapeHtml(T('quotaWorth'))}${ICONS.go}</button>
    </div>
    <div class="rd">
      <div class="rl">
        <div class="rn"><b>${escapeHtml(selected.modelLabel || selected.n)}</b>${selected.reasoningEffort || selected.e ? `<span class="chip">${escapeHtml(selected.reasoningEffort || selected.e)}</span>` : ''}</div>
        <div class="n big">${score}<span class="u">/150</span></div>
        <div class="r">${escapeHtml(T('perTaskMeta', { cost: formatRadarUsd(avgCost), time: formatRadarDuration(avgSec) }))}</div>
      </div>
      ${rightVisual}
    </div>
  `;

  // 提示条
  const banner = buildRadarBanner(slice, items);
  els.radarBanner.innerHTML = renderBannerHtml(banner);

  // 选型图（radarMapChart 已自带外层 .ch 容器）
  const W = getChartWidth();

  // 同型号六档强度
  const selName = selected.modelLabel || selected.n;
  const selEff = selected.reasoningEffort || selected.e;
  const famItems = currentFamily?.it || items.filter((x) => (x.modelLabel || x.n) === selName);
  const effortsHtml = CHARTS.RADAR_EFFORTS.map((ef) => {
    const it = famItems.find((x) => (x.reasoningEffort || x.e) === ef);
    if (!it) return '';
    const sc = Number(it.score ?? it.s) || 0;
    const barPct = Math.max(12, Math.min(100, ((sc - 60) / 90) * 100));
    const isSel = ef === selEff;
    return `<button type="button" data-it="${escapeHtml(`${selName}|${ef}`)}" class="${isSel ? 'on' : ''}"><span><i style="height:${barPct.toFixed(1)}%"></i></span><b>${Math.round(sc)}</b><small>${escapeHtml(ef)}</small></button>`;
  }).filter(Boolean).join('');

  // 省钱换档建议（复用 CHARTS.radarSavingsTip）
  const tipData = CHARTS.radarSavingsTip(famItems, selected);
  const tipHtml = tipData
    ? T('tryCheaper', { effort: escapeHtml(tipData.effort), pts: tipData.scoreDiff.toFixed(1), pct: tipData.savePct })
    : escapeHtml(T('noCheaperHint'));

  const footLabel = hasTasks ? T('byTaskBtn') : T('detailBtn');
  const drawRadarBody = (scatterH, compact) => {
    els.radarBody.classList.toggle('radar-compact', compact);
    const mapHtml = CHARTS.radarMapChart({ items, scoreMode }, {
      width: W,
      height: scatterH,
      lang: langCode(),
      goal,
      selected,
      scoreMode
    });
    els.radarBody.innerHTML = `
      <div class="sh"><span><b>${escapeHtml(T('costVsScore'))}</b> <small style="margin-left:6px">${escapeHtml(T('topLeftBest'))}</small></span><button type="button" class="lk" data-go="models">${escapeHtml(T('allModelsBtn'))}${ICONS.go}</button></div>
      ${mapHtml}
      <div class="ef">${effortsHtml}</div>
      <button type="button" class="dy" data-go="model"><span class="sp">${tipHtml}</span><span>${escapeHtml(footLabel)}</span>${ICONS.go}</button>
    `;
  };

  fitMobileChart(els.radarBody, els.radarHero, (height) => drawRadarBody(height, innerHeight <= 690));

}

// ============================================================================
// 4. 明细页浮层（单日 / 单月 / 额度 / 周报 / 全部型号 / 四题得分 / 额度折算）
// ============================================================================

function openOverlay(kind) {
  activeOverlay = kind;
  renderOverlay(true);
}

function closeOverlay() {
  activeOverlay = null;
  lastOverlayHtml = '';
  els.app.classList.remove('detail-open');
  els.sheetOverlay.hidden = true;
  els.sheetOverlay.innerHTML = '';
}

function overlayShell(title, bodyHtml, { cls = '', headHtml = '' } = {}) {
  const head = headHtml || `<b>${escapeHtml(title)}</b>`;
  // 生成确定性 HTML（不写死 rise 类），刷新重绘对比相同则跳过 DOM 重写以保留 .scr 滚动位置。
  return `<div class="over ${cls}"><i class="sheet-grip" aria-hidden="true"></i><div class="oh">${head}<span class="sp"></span><button type="button" class="ico" data-close aria-label="${escapeHtml(T('close'))}">${ICONS.x}</button></div><div class="scr">${bodyHtml}</div></div>`;
}

function factsHtml(items) {
  return `<dl class="fc">${items.map(([k, v, cls]) => `<div><dt>${escapeHtml(k)}</dt><dd class="${cls || ''}">${v}</dd></div>`).join('')}</dl>`;
}

function rowsBarHtml(items) {
  if (!items.length) return '';
  const maxBar = Math.max(0.0001, ...items.map((it) => Number(it[1]) || 0));
  return `<div class="rw2">${items.map(([name, ratio, right, colorCls, styleColor, displayRatio]) => {
    const barW = Math.max(4, Math.min(100, ((Number(ratio) || 0) / maxBar) * 100)).toFixed(1);
    const pct = Math.round((Number(displayRatio ?? ratio) || 0) * 100);
    return `<div><span>${escapeHtml(name)}</span><u><i class="${escapeHtml(colorCls || '')}" style="width:${barW}%;background:${escapeHtml(styleColor || 'var(--series-color, var(--a))')}"></i></u><small>${pct}%</small><b>${escapeHtml(right)}</b></div>`;
  }).join('')}</div>`;
}

function daySheetHtml(slice) {
  const activity = slice.activity;
  const days = buildCalendarDays(activity, 30);
  const selKey = selectedDayByProvider[provider] && days.some((d) => d.day === selectedDayByProvider[provider])
    ? selectedDayByProvider[provider]
    : (days[days.length - 1]?.day || '');
  const idx = Math.max(0, days.findIndex((d) => d.day === selKey));
  const d = days[idx];
  if (!d) return overlayShell(T('details'), `<p class="nt">${escapeHtml(T('noDataDay'))}</p>`);

  const headHtml = `<button type="button" class="ico" data-step="-1" ${idx > 0 ? '' : 'disabled'} aria-label="${escapeHtml(T('prevDay'))}">${ICONS.bk}</button><b>${escapeHtml(`${formatMonthDay(d.day)} ${weekdayLabel(d.day)}`)}</b><button type="button" class="ico" data-step="1" ${idx < days.length - 1 ? '' : 'disabled'} aria-label="${escapeHtml(T('nextDay'))}">${ICONS.fw}</button>`;
  if (!d.tokens) {
    return overlayShell('', `<p class="nt" style="margin-top:36px;text-align:center">${escapeHtml(T('noDataDay'))}</p>`, { headHtml });
  }

  const hit = computeCacheHit(d);
  const io = Number(d.ioTokens) || 0;
  const sess = Number(d.sessions ?? d.threads) || 0;
  const cost = Number(d.costUsd) || 0;
  const W = getChartWidth();

  const hoursArr = Array.isArray(d.hours) ? d.hours : [];
  const peakH = hoursArr.length ? hoursArr.indexOf(Math.max(...hoursArr)) : null;
  const hoursSvg = hoursArr.length
    ? `<div class="sh"><b>${escapeHtml(T('byHour'))}</b>${peakH != null && hoursArr[peakH] > 0 ? `<small>${escapeHtml(T('peakRange', { a: peakH, b: peakH + 1 }))}</small>` : ''}</div>${CHARTS.hoursChart({ hours: hoursArr, fiveHourWindows: slice.activity?.data?.fiveHourWindows || [], day: d.day }, { width: W, lang: langCode() })}`
    : '';

  const models = dayModelsList(d, activity);
  const mSum = models.reduce((s, m) => s + (m.tokens || 0), 0) || 1;
  const modelsHtml = models.length
    ? `<div class="sh"><b>${escapeHtml(T('byModel'))}</b></div>
       <div class="sbr">${models.map((m) => `<i class="${escapeHtml(m.className || '')}" style="flex:${(m.tokens || 0) / mSum};background:${escapeHtml(m.styleColor || 'var(--a)')}"></i>`).join('')}</div>
       <div class="ml">${models.map((m) => `<div><i class="${escapeHtml(m.className || '')}" style="background:${escapeHtml(m.styleColor || 'var(--a)')}"></i><span>${escapeHtml(m.label || m.name)}</span><small>${Math.round(((m.tokens || 0) / mSum) * 100)}%</small><b>${escapeHtml(formatTokensText(m.tokens))}</b></div>`).join('')}</div>`
    : '';

  const chatCount = Number(activity?.data?.chatDays?.[d.day]) || 0;
  const chatNote = chatCount > 0 ? `<p class="nt">${escapeHtml(T('normalChatsNote', { n: chatCount }))}</p>` : '';

  const projs = Array.isArray(d.projects) ? d.projects.filter((p) => p && (p.tokens > 0 || p.costUsd > 0)) : [];
  const pSum = projs.reduce((s, p) => s + (p.tokens || p.costUsd || 0), 0) || 1;
  const projHtml = projs.length
    ? `<div class="sh"><b>${escapeHtml(T('byProject'))}</b></div>${rowsBarHtml(projs.slice(0, 6).map((p) => [p.other > 0 || !p.name ? T('otherShort') : p.name, (p.tokens || p.costUsd || 0) / pSum, p.costUsd ? formatUsd(p.costUsd) : formatTokensText(p.tokens)]))}`
    : '';

  const priceDate = currentState?.priceTableDate || formatMonthDay(Date.now());
  const body = `<div class="hd1">${formatTokensBigHtml(d.tokens, true)}</div>
    ${factsHtml([[T('colIo'), escapeHtml(formatTokensText(io))], [T('colHit'), escapeHtml(formatHitRate(hit)), hitClass(hit)], [T('colSession'), escapeHtml(String(sess))], [T('colEstCost'), escapeHtml(`≈${formatUsd(cost)}`)]])}
    ${hoursSvg}${modelsHtml}${chatNote}${projHtml}
    <p class="nt">${escapeHtml(T('priceEstimateNote', { date: priceDate }))}</p>`;

  return overlayShell('', body, { headHtml });
}

function monthSheetHtml(slice) {
  const { buckets } = buildYearContext(slice.activity);
  const ymOf = (b) => String(b?.start || b?.key || '').slice(0, 7);
  const savedYm = String(selectedMonthByProvider[provider] || '').slice(0, 7);
  const selYm = savedYm && buckets.some((b) => ymOf(b) === savedYm)
    ? savedYm
    : ymOf(buckets[buckets.length - 1]);
  const idx = Math.max(0, buckets.findIndex((b) => ymOf(b) === selYm));
  const b = buckets[idx];
  if (!b) return overlayShell(T('details'), `<p class="nt">${escapeHtml(T('noDataMonth'))}</p>`);

  const headHtml = `<button type="button" class="ico" data-month="${escapeHtml(ymOf(buckets[idx - 1]))}" ${idx > 0 ? '' : 'disabled'} aria-label="${escapeHtml(T('prevMonth'))}">${ICONS.bk}</button><b>${escapeHtml(formatMonthLabel(ymOf(b)))}</b><button type="button" class="ico" data-month="${escapeHtml(ymOf(buckets[idx + 1]))}" ${idx < buckets.length - 1 ? '' : 'disabled'} aria-label="${escapeHtml(T('nextMonth'))}">${ICONS.fw}</button>`;
  const tot = b.totals || {};
  if (!tot.tokens) {
    return overlayShell('', `<p class="nt" style="margin-top:36px;text-align:center">${escapeHtml(T('noDataMonth'))}</p>`, { headHtml });
  }
  const hit = computeCacheHit(tot);
  const models = dayModelsList({ tokens: tot.tokens || 0, models: Array.isArray(tot.models) ? tot.models : [] }, slice.activity);
  const mSum = models.reduce((s, m) => s + (m.tokens || 0), 0) || 1;
  const modelsHtml = models.length
    ? `<div class="sh"><b>${escapeHtml(T('byModel'))}</b></div>
       <div class="sbr">${models.map((m) => `<i class="${escapeHtml(m.className || '')}" style="flex:${(m.tokens || 0) / mSum};background:${escapeHtml(m.styleColor || 'var(--a)')}"></i>`).join('')}</div>
       <div class="ml">${models.map((m) => `<div><i class="${escapeHtml(m.className || '')}" style="background:${escapeHtml(m.styleColor || 'var(--a)')}"></i><span>${escapeHtml(m.label || m.name)}</span><small>${Math.round(((m.tokens || 0) / mSum) * 100)}%</small><b>${escapeHtml(formatTokensText(m.tokens))}</b></div>`).join('')}</div>`
    : '';

  const monthDayTotal = Number(tot.dayCount) || daysInCalendarMonth(ymOf(b));
  const priceDate = currentState?.priceTableDate || formatMonthDay(Date.now());
  const body = `<div class="hd1">${formatTokensBigHtml(tot.tokens, true)}</div>
    ${factsHtml([[T('colIo'), escapeHtml(formatTokensText(tot.ioTokens || 0))], [T('colHit'), escapeHtml(formatHitRate(hit)), hitClass(hit)], [T('activeDays'), escapeHtml(T('activeDaysRatio', { n: tot.activeDays || 0, total: monthDayTotal }))], [T('colEstCost'), escapeHtml(`≈${formatUsd(tot.costUsd || 0)}`)]])}
    ${modelsHtml}
    <p class="nt">${escapeHtml(T('priceEstimateNote', { date: priceDate }))}</p>`;
  return overlayShell('', body, { headHtml });
}

function quotaSheetHtml(slice) {
  const usage = slice.usage?.data;
  const actWin = slice.activity?.data?.windows || {};
  const w5 = actWin.fiveHour;
  const w7 = actWin.week;
  const plan = usage?.planType ? `<p class="nt pl">${escapeHtml(T('planPrefix', { plan: usage.planType }))}</p>` : '';

  const row = (label, win) => {
    if (!win) return `<tr><th>${escapeHtml(label)}</th><td>—</td><td>—</td><td>—</td></tr>`;
    return `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(formatTokensText(win.tokens || 0))}</td><td>${escapeHtml(formatTokensText(win.ioTokens || 0))}</td><td>${escapeHtml(formatHitRate(computeCacheHit(win)))}</td></tr>`;
  };
  const table = `<table class="tb"><tr><th></th><th>${escapeHtml(T('colTotal'))}</th><th>${escapeHtml(T('colIo'))}</th><th>${escapeHtml(T('colHit'))}</th></tr>${row(T('row5h'), w5)}${row(T('rowWeek'), w7)}</table>`;

  let extraHtml = '';
  const sb = usage?.surfaceBreakdown;
  const wOpts = buildQuotaOptions(slice.usage, provider, 'week');
  const wRes = resolveQuotaOption(wOpts, provider, 'week');
  const activeWeekWin = wRes.current?.window || usage?.secondaryWindow;
  const isMainWeek = !wRes.current || wRes.current.key === 'secondary';
  const attr = activeWeekWin ? CARDS.attributionModel(activeWeekWin, w7, { surfaces: isMainWeek ? sb : null }) : null;
  if (attr?.ready && attr.rows.length) {
    const unitStr = attr.perPointUsd != null
      ? `1% ≈ ${formatUsd(attr.perPointUsd)}${attr.tokensPerPoint ? ` · ${formatTokensText(attr.tokensPerPoint)} token` : ''}`
      : '';
    const goRows = attr.rows.filter((r) => r.points > 0).map((r) => [
      r.cloud ? T('chatCowork') : r.other > 0 ? CARDS.text(lang, 'attrOther', { n: r.other }) : (r.name || T('otherShort')),
      r.points / Math.max(1, attr.usedPercent || 100),
      r.cloud ? CARDS.text(lang, 'surfOfficial') : (r.costUsd != null ? formatUsd(r.costUsd) : CARDS.formatPoints(r.points)),
      '',
      '',
      r.points / 100
    ]);
    if (goRows.length) {
      extraHtml += `<div class="sh"><b>${escapeHtml(T('whereWeekWent'))}</b>${unitStr ? `<small>${escapeHtml(unitStr)}</small>` : ''}</div>${rowsBarHtml(goRows)}`;
      extraHtml += `<p class="nt">${escapeHtml(CARDS.text(lang, attr.cloudPoints > 0 ? 'attrNoteCloud' : 'attrNote'))}</p>`;
    }
  } else if (attr && !attr.ready) {
    extraHtml += `<p class="nt">${escapeHtml(CARDS.text(lang, attr.unpricedOnly ? 'attrUnpriced' : 'attrTooLittle'))}</p>`;
  } else if (w7?.attribution?.projects?.length) {
    const sum = w7.attribution.projects.reduce((s, p) => s + (p.costUsd || p.tokens || 0), 0) || 1;
    extraHtml += `<div class="sh"><b>${escapeHtml(T('whereWeekWent'))}</b></div>${rowsBarHtml(w7.attribution.projects.map((p) => [p.name || T('otherShort'), (p.costUsd || p.tokens || 0) / sum, p.costUsd ? formatUsd(p.costUsd) : formatTokensText(p.tokens)]))}`;
  }

  // mobile-server.js 导出的入口拆分结构为 surfaceBreakdown.rows（每项含 key/label/sharePercent/limitPercent）
  if (sb?.rows?.length) {
    const localRow = sb.rows.find((r) => r.key === 'claude_code');
    const cloudParts = sb.rows.filter((r) => r.key !== 'claude_code');
    const cloudLimit = cloudParts.reduce((s, r) => s + (Number(r.limitPercent ?? r.sharePercent) || 0), 0);
    const rows = [];
    if (localRow && Number(localRow.limitPercent ?? localRow.sharePercent) > 0) {
      rows.push([T('claudeCode'), Number(localRow.limitPercent ?? localRow.sharePercent) / 100, T('pctOfWeek')]);
    }
    if (cloudLimit > 0) {
      rows.push([T('chatCowork'), cloudLimit / 100, T('pctOfWeek')]);
    }
    if (rows.length) {
      extraHtml += `<div class="sh"><b>${escapeHtml(T('fromWhichSurface'))}</b></div>${rowsBarHtml(rows)}`;
    }
  } else if (sb && (sb.claudeCodePoints || sb.cloudPoints)) {
    const tot = (sb.claudeCodePoints || 0) + (sb.cloudPoints || 0) || 1;
    const rows = [];
    if (sb.claudeCodePoints) rows.push([T('claudeCode'), sb.claudeCodePoints / tot, T('pctOfWeek')]);
    if (sb.cloudPoints) rows.push([T('chatCowork'), sb.cloudPoints / tot, T('pctOfWeek')]);
    extraHtml += `<div class="sh"><b>${escapeHtml(T('fromWhichSurface'))}</b></div>${rowsBarHtml(rows)}`;
  } else if (provider === 'codex' && w7?.codexBreakdown?.rows?.length) {
    const cbRows = w7.codexBreakdown.rows
      .filter((r) => Number(r.limitPercent ?? r.sharePercent) > 0)
      .map((r) => [r.label || r.key, Number(r.limitPercent ?? r.sharePercent) / 100, r.limitPercent != null ? T('pctOfWeek') : '']);
    if (cbRows.length) {
      extraHtml += `<div class="sh"><b>${escapeHtml(T('fromWhichSurface'))}</b></div>${rowsBarHtml(cbRows)}`;
    }
  }

  const readAt = formatClock(slice.usage?.fetchedAt || lastGoodStateAt || Date.now());
  const readOnlyNote = `<p class="nt">${escapeHtml(T('mobileReadOnlyFoot', { time: readAt, version: APP_VERSION }))}</p>`;
  return overlayShell(T('quotaDetailTitle'), `${plan}${table}${extraHtml}${readOnlyNote}`);
}

function reportSheetHtml(slice) {
  const rep = slice.activity?.data?.weeklyReport;
  if (!rep) return overlayShell(T('lastWeek'), `<p class="nt">${escapeHtml(T('noUsage'))}</p>`);
  const startDay = rep.start || rep.startDay;
  const endDay = rep.end || rep.endDay;
  const rangeTitle = startDay && endDay ? `${T('lastWeek')} ${formatMonthDay(startDay)}–${formatMonthDay(endDay)}` : T('lastWeek');
  const total = Number(rep.tokens) || 0;
  const prev = Number(rep.previousTokens);
  const deltaStr = Number.isFinite(prev) && prev > 0
    ? (total >= prev ? T('vsPrevWeekMore', { n: Math.round(((total - prev) / prev) * 100) }) : T('vsPrevWeekLess', { n: Math.round(((prev - total) / prev) * 100) }))
    : '';
  const hit = computeCacheHit(rep);

  const models = Array.isArray(rep.models) ? rep.models : [];
  const rawModelSum = models.reduce((s, m) => s + (Number(m.tokens) || 0), 0);
  // 分母取整周总量与列表和的较大值，避免未知/折叠型号未计入分母导致占比虚高
  const mDenom = Math.max(total, rawModelSum) || 1;
  const modelRows = models
    .filter((m) => m?.model && Number(m.tokens) > 0)
    .map((m) => ({ model: String(m.model), value: Number(m.tokens) || 0 }));
  const series = CARDS.makeSeries(
    [...normalizedDays(slice.activity), { models: modelRows }],
    slice.activity?.data?.modelColors || null
  );
  const dark = isDarkMode();
  const styledModels = models.map((m) => {
    const key = String(m.model || '');
    const isOther = !key || Number(m.other) > 0;
    const slot = isOther ? 'other' : ((series.slots instanceof Map ? series.slots.get(key) : null) || 'other');
    const color = CARDS.slotColor(slot, dark);
    const label = isOther
      ? (Number(m.other) > 0 ? T('otherModels', { n: m.other }) : T('otherShort'))
      : CARDS.modelLabel(key, lang);
    return { ...m, slot, color, label };
  });
  const modelsHtml = styledModels.length
    ? `<div class="sh"><b>${escapeHtml(T('byModel'))}</b></div>
       <div class="sbr">${styledModels.map((m) => `<i class="series-${m.slot}" style="flex:${(Number(m.tokens) || 0) / mDenom};background:${escapeHtml(m.color)}"></i>`).join('')}</div>
       <div class="ml">${styledModels.map((m) => `<div><i class="series-${m.slot}" style="background:${escapeHtml(m.color)}"></i><span>${escapeHtml(m.label)}</span><small>${Math.round(((Number(m.tokens) || 0) / mDenom) * 100)}%</small><b>${escapeHtml(formatTokensText(m.tokens))}</b></div>`).join('')}</div>`
    : '';

  const projs = Array.isArray(rep.projects) ? rep.projects : [];
  const pSum = projs.reduce((s, p) => s + (p.tokens || p.costUsd || 0), 0) || 1;
  const projHtml = projs.length
    ? `<div class="sh"><b>${escapeHtml(T('byProject'))}</b></div>${rowsBarHtml(projs.map((p) => [p.other > 0 || !p.name ? T('otherShort') : p.name, (p.tokens || p.costUsd || 0) / pSum, p.costUsd ? formatUsd(p.costUsd) : formatTokensText(p.tokens)]))}`
    : '';

  const body = `<div class="hd1">${formatTokensBigHtml(total, true)}${deltaStr ? ` <span class="u">${escapeHtml(deltaStr)}</span>` : ''}</div>
    ${factsHtml([[T('activeDays'), escapeHtml(T('activeDaysRatio', { n: rep.activeDays || 0, total: 7 }))], [T('colHit'), escapeHtml(formatHitRate(hit)), hitClass(hit)], [T('colSession'), escapeHtml(String(rep.sessions || 0))], [T('colEstCost'), escapeHtml(`≈${formatUsd(rep.costUsd || 0)}`)]])}
    ${modelsHtml}${projHtml}
    <p class="nt">${escapeHtml(T('recapFootnote'))}</p>`;
  return overlayShell(rangeTitle, body);
}

function radarModelsSheetHtml(slice, animate) {
  const { radar, scoreMode, items, selected } = radarSelectionContext(slice);
  if (!items.length || !selected) return overlayShell(T('allModelsBtn'), `<p class="nt">${escapeHtml(T('radarNoDataTitle'))}</p>`, { animate });
  const axis = radarAxisByProvider[provider] || 's';
  const showAll = Boolean(radarShowAllByProvider[provider]);
  const allFamilies = CHARTS.radarFamilies(items, selected, { scoreMode, all: true });
  const shown = showAll ? allFamilies : CHARTS.radarFamilies(items, selected, { scoreMode, all: false });
  const rest = Math.max(0, allFamilies.length - shown.length);

  const cellVal = (it) => {
    if (axis === 'c') {
      const c = CHARTS.radarAverageCost(it);
      return c == null ? '—' : c.toFixed(c >= 0.01 ? 2 : 3);
    }
    if (axis === 't') {
      const t = CHARTS.radarAverageSeconds(it);
      return t == null ? '—' : (t / 60).toFixed(t < 600 ? 1 : 0);
    }
    return String(Math.round(Number(it.score ?? it.s)));
  };
  const cellDepth = (it) => {
    if (axis === 'c') {
      const c = CHARTS.radarAverageCost(it) ?? 99;
      return [1, 0.4, 0.12, 0.03].filter((k) => c <= k).length + 1;
    }
    if (axis === 't') {
      const t = CHARTS.radarAverageSeconds(it) ?? 9999;
      return [600, 300, 150, 80].filter((k) => t <= k).length + 1;
    }
    const s = Number(it.score ?? it.s) || 0;
    return [90, 110, 125, 140].filter((k) => s >= k).length + 1;
  };

  const selName = selected.modelLabel || selected.n;
  const selEff = selected.reasoningEffort || selected.e;
  const rowsHtml = shown.map((f) => {
    const shortN = f.n.replace(/^GPT-/, '');
    const cells = CHARTS.RADAR_EFFORTS.map((ef) => {
      const it = f.it.find((x) => (x.reasoningEffort || x.e) === ef);
      if (!it) return '<span class="na"></span>';
      const isSel = f.n === selName && ef === selEff;
      const v = cellVal(it);
      return `<button type="button" data-it="${escapeHtml(`${f.n}|${ef}`)}" data-v="${cellDepth(it)}" class="${isSel ? 'on' : ''}">${escapeHtml(v)}</button>`;
    }).join('');
    return `<b class="${f.n === selName ? 'on' : ''}">${escapeHtml(shortN)}</b>${cells}`;
  }).join('');

  const metrics = [['s', T('scoreTab')], ['c', T('costTab')], ['t', T('timeTab')]];
  const headHtml = `<b>${escapeHtml(T('allModelsBtn'))}</b><span class="sg">${metrics.map(([k, label]) => `<button type="button" data-axis="${k}" class="${axis === k ? 'on' : ''}">${escapeHtml(label)}</button>`).join('')}</span>`;
  const hint = axis === 'c' ? T('matrixHintCost') : axis === 't' ? T('matrixHintTime') : T('matrixHintScore');
  const toggleBtn = rest > 0 || showAll
    ? `<button type="button" data-radar-all>${escapeHtml(showAll ? T('hideOlderModels') : T('showOlderModels', { n: rest }))}</button>`
    : '';
  const sourceUrl = radar?.sourceUrl || 'https://codexradar.com/';

  const body = `<div class="mt"><span></span>${CHARTS.RADAR_EFFORTS.map((e) => `<small>${escapeHtml(e)}</small>`).join('')}${rowsHtml}</div>
    <div class="mf"><span>${escapeHtml(hint)}</span>${toggleBtn}</div>
    <a class="lk ex" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(T('openRadarSite'))}${ICONS.go}</a>`;
  return overlayShell('', body, { headHtml, animate });
}

function radarModelSheetHtml(slice, animate) {
  const { radar, selected } = radarSelectionContext(slice);
  if (!selected) return overlayShell(T('byTaskBtn'), `<p class="nt">${escapeHtml(T('radarNoDataTitle'))}</p>`, { cls: 'small', animate });
  const title = `${selected.modelLabel || selected.n} · ${selected.reasoningEffort || selected.e || ''}`;
  const scoreVal = Number(selected.score ?? selected.s);
  const topFacts = factsHtml([
    [T('totalScore'), escapeHtml(scoreVal.toFixed(1))],
    [T('costPerTask'), escapeHtml(formatRadarUsd(CHARTS.radarAverageCost(selected)))],
    [T('timePerTask'), escapeHtml(formatRadarDuration(CHARTS.radarAverageSeconds(selected)))]
  ]);
  const taskDefs = [
    { key: 'combined', label: T('taskCombined'), max: 60 },
    { key: 'pompeii', label: T('taskPompeii'), max: 45 },
    { key: 'pelican', label: T('taskPelican'), max: 22.5 },
    { key: 'candy', label: T('taskCandy'), max: 22.5 }
  ];
  const rawTasks = Array.isArray(selected.taskScores) ? selected.taskScores : [];
  const tasksHtml = rawTasks.length >= 4
    ? `<div class="sh"><b>${escapeHtml(T('fourTasksHead'))}</b></div>${taskDefs.map((td, i) => {
      const found = rawTasks.find((t) => String(t.key || '').toLowerCase() === td.key) || rawTasks[i];
      const max = Number(found?.max) || td.max;
      const pts = Math.max(0, Number(found?.points) || 0);
      const pct = Math.max(2, Math.min(100, (pts / max) * 100));
      return `<div class="wr1"><span>${escapeHtml(td.label)}</span><u><i style="width:${pct.toFixed(1)}%"></i></u><b>${escapeHtml(pts.toFixed(1).replace(/\.0$/, ''))}<small>/${max}</small></b></div>`;
    }).join('')}`
    : '';
  const batchDate = formatMonthDay(radar?.modelIq?.roundTestedAt || radar?.modelIq?.updatedAt || Date.now());
  return overlayShell(title, `${topFacts}${tasksHtml}<p class="nt">${escapeHtml(T('radarBatchNote', { date: batchDate }))}</p>`, { cls: 'small', animate });
}

function radarWorthSheetHtml(slice, animate) {
  const qr = slice.radar?.data?.quotaRadar;
  const rows = Array.isArray(qr?.rows) ? qr.rows : [];
  const maxVal = Math.max(1, ...rows.map((r) => Number(r.seven_d ?? r.weeklyUsd ?? r.value) || 0));
  const sqMax = window.innerWidth <= 350 ? 96 : 112;
  const squares = rows.length
    ? `<div class="wq">${rows.map((r) => {
      const val = Number(r.seven_d ?? r.weeklyUsd ?? r.value) || 0;
      const side = Math.max(18, Math.round(Math.sqrt(val / maxVal) * sqMax));
      return `<div><i style="width:${side}px;height:${side}px"></i><b>$${Math.round(val).toLocaleString('en-US')}</b><small>${escapeHtml(r.tier || r.label || '')}</small></div>`;
    }).join('')}</div>`
    : `<p class="nt">${escapeHtml(T('noUsage'))}</p>`;

  const updated = formatMonthDay(qr?.updatedAt || Date.now());
  const todayM = todayActivityModels(slice.activity);
  const todayHtml = `<div class="sh"><b>${escapeHtml(T('todayModelsHead'))}</b><small>${escapeHtml(todayM.total ? `${formatTokensText(todayM.total)}${todayM.cost ? ` · ≈${formatUsd(todayM.cost)}` : ''}` : T('noUsage'))}</small></div>
    ${todayM.rows.length ? rowsBarHtml(todayM.rows.map((r) => [r.name, r.share, formatTokensText(r.tokens), r.className, r.styleColor])) : `<p class="nt">${escapeHtml(T('noUsage'))}</p>`}`;

  return overlayShell(T('worthTitle'), `${squares}<p class="nt">${escapeHtml(T('worthNote', { date: updated }))}</p>${todayHtml}`, { animate });
}

function renderOverlay(animate) {
  if (!activeOverlay || !currentState) {
    lastOverlayHtml = '';
    els.app.classList.remove('detail-open');
    els.sheetOverlay.hidden = true;
    return;
  }
  const slice = providerSlice(provider);
  let html = '';
  if (activeOverlay === 'day') html = daySheetHtml(slice);
  else if (activeOverlay === 'month') html = monthSheetHtml(slice);
  else if (activeOverlay === 'quota') html = quotaSheetHtml(slice);
  else if (activeOverlay === 'report') html = reportSheetHtml(slice);
  else if (activeOverlay === 'models') html = radarModelsSheetHtml(slice);
  else if (activeOverlay === 'model') html = radarModelSheetHtml(slice);
  else if (activeOverlay === 'worth') html = radarWorthSheetHtml(slice);

  if (!animate && !els.sheetOverlay.hidden && html === lastOverlayHtml) {
    return;
  }
  const prevScr = els.sheetOverlay.querySelector('.scr');
  const prevScrollTop = !animate && prevScr ? prevScr.scrollTop : 0;
  els.sheetOverlay.innerHTML = html;
  lastOverlayHtml = html;
  els.sheetOverlay.hidden = !html;
  els.app.classList.toggle('detail-open', Boolean(html));
  const nextOver = els.sheetOverlay.querySelector('.over');
  if (animate && nextOver) {
    nextOver.classList.add('rise');
  } else if (!animate && prevScrollTop > 0) {
    const nextScr = els.sheetOverlay.querySelector('.scr');
    if (nextScr) nextScr.scrollTop = prevScrollTop;
  }
}

// ============================================================================
// 交互事件绑定
// ============================================================================

function changeProvider(next) {
  provider = next;
  closeOverlay();
  render();
}

function changeRange(next) {
  if (next !== tokenRange) chartInteractions.resetLegend();
  saveTokenRange(next);
  render();
}

function rangeHtml(range) {
  const slice = providerSlice();
  const activity = slice.activity;
  const height = els.tokenCard.querySelector('.ch')?.offsetHeight || 180;
  return renderTokenTabByRange(slice, getChartWidth(), height, buildCalendarDays(activity, 30),
    activity?.data?.chatDays || {}, activity?.data?.modelColors, height < 196, range);
}

function scrubDate(key, yearly) {
  if (yearly) {
    if (selectedWeekByProvider[provider] === key) return false;
    selectedWeekByProvider[provider] = key;
    selectedMonthByProvider[provider] = key.slice(0, 7);
  } else {
    if (selectedDayByProvider[provider] === key) return false;
    selectedDayByProvider[provider] = key;
  }
  chartInteractions.resetLegend();
  els.tokenCard.innerHTML = rangeHtml(tokenRange);
  fitSummary(els.tokenCard);
  return true;
}

const gestures = window.bindPhoneGestures(els, {
  cancelCharts: chartInteractions.cancel,
  rangeHtml, fitSummary, range: changeRange, provider: changeProvider, scrub: scrubDate,
  providerHtml: (id) => activeView === 'reset' && providerHasReset(id)
    ? renderResetView(providerSlice(id), id, true) : usageHeroHtml(providerSlice(id), id),
  close: closeOverlay,
  view(view) {
    closeOverlay();
    selectView(view);
    render();
  },
  resume() { if (renderDeferred) scheduleRender(); }
});

// 顶栏平台切换
els.providerSwitch.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-provider]');
  if (!btn) return;
  const next = btn.dataset.provider;
  if (!next || next === provider) return;
  gestures.cancel();
  changeProvider(next);
  gestures.haptic();
});

// 底栏视图切换
els.viewSwitch.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-view]');
  if (!btn || btn.hidden) return;
  gestures.slideNav(btn.dataset.view);
});

// 用量 5 标签切换
els.tokenRange.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-token-range]');
  if (!btn) return;
  const next = btn.dataset.tokenRange;
  if (!next || next === tokenRange) return;
  gestures.cancel();
  chartInteractions.switchRange(tokenRange, next, () => changeRange(next));
  gestures.haptic();
});

// 图表使用一个 Tab 停靠点，方向键移焦，回车/空格与点按共用相同选择逻辑。
els.tokenCard.addEventListener('keydown', (event) => {
  const attr = ['data-d', 'data-end', 'data-m'].find((a) => event.target.hasAttribute(a));
  if (!attr) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    event.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    els.tokenCard.querySelector(`[${attr}][aria-pressed=true]`)?.focus({ preventScroll: true });
    return;
  }
  const items = [...els.tokenCard.querySelectorAll(`[${attr}]`)];
  const index = items.indexOf(event.target);
  const cols = Number(event.target.closest('.sq')?.style.getPropertyValue('--cols')) || 1;
  const next = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowDown: index + cols,
    ArrowUp: index - cols, Home: 0, End: items.length - 1 }[event.key];
  if (next == null) return;
  event.preventDefault();
  if (items[next]) {
    items.forEach((item, i) => item.setAttribute('tabindex', i === next ? '0' : '-1'));
    items[next].focus({ preventScroll: true });
  }
});

// 色块内点击（⇄ 切组、明细入口、雷达三目标、离线重试）
els.app.addEventListener('click', (event) => {
  const retryBtn = event.target.closest('[data-retry-conn]');
  if (retryBtn) {
    event.preventDefault();
    if (connectionMode === 'cloud') refreshCloudState().catch(() => setConnection(false));
    else reconnectEvents();
    return;
  }
  const toggleBtn = event.target.closest('[data-quota-toggle]');
  if (toggleBtn) {
    event.preventDefault();
    cycleQuotaGroup(provider);
    return;
  }
  const goalBtn = event.target.closest('[data-goal]');
  if (goalBtn) {
    event.preventDefault();
    radarGoalByProvider[provider] = goalBtn.dataset.goal;
    radarSelectedByProvider[provider] = null;
    render();
    return;
  }
  const goBtn = event.target.closest('[data-go]');
  if (goBtn) {
    event.preventDefault();
    openOverlay(goBtn.dataset.go);
    return;
  }
  const closeBtn = event.target.closest('[data-close]');
  if (closeBtn) {
    event.preventDefault();
    closeOverlay();
    return;
  }
  // 7 天柱子 / 30 天格子点选
  const dayNode = event.target.closest('.ch [data-d]');
  if (dayNode && currentState) {
    if (selectedDayByProvider[provider] !== dayNode.dataset.d) gestures.haptic();
    selectedDayByProvider[provider] = dayNode.dataset.d;
    render();
    return;
  }
  // 透明月份热区在柱子上面。点到柱身选周，日期或空白处仍按月选择。
  const monNode = event.target.closest('.ch [data-m]');
  let week = event.target.closest('.hl [data-end]');
  if (monNode && event.detail) {
    week = [...els.tokenCard.querySelectorAll('.hl [data-end]')].find((line) => {
      const r = line.getBoundingClientRect();
      return Math.abs(event.clientX - r.left) <= 3 && event.clientY >= r.top && event.clientY <= r.bottom;
    });
  }
  if (week && currentState) {
    if (scrubDate(week.dataset.end, true)) gestures.haptic();
    return;
  }
  if (monNode && currentState) {
    if (selectedMonthByProvider[provider] !== monNode.dataset.m) gestures.haptic();
    delete selectedWeekByProvider[provider];
    selectedMonthByProvider[provider] = monNode.dataset.m;
    render();
    return;
  }
  // 雷达选型图/强度条/矩阵点选
  const itBtn = event.target.closest('[data-it]');
  if (itBtn && currentState) {
    event.preventDefault();
    const [n, e] = String(itBtn.dataset.it).split('|');
    radarSelectedByProvider[provider] = { n, e };
    if (activeOverlay === 'models') closeOverlay();
    render();
    return;
  }
  // 矩阵切维 / 展开旧型号
  const axisBtn = event.target.closest('[data-axis]');
  if (axisBtn && currentState) {
    event.preventDefault();
    radarAxisByProvider[provider] = axisBtn.dataset.axis;
    renderOverlay(false);
    return;
  }
  if (event.target.closest('[data-radar-all]') && currentState) {
    event.preventDefault();
    radarShowAllByProvider[provider] = !radarShowAllByProvider[provider];
    renderOverlay(false);
    return;
  }
  // 单日 / 单月明细切天/切月（按连续 30 个日历日切换，空天展示「这一天没有用量」）
  const stepBtn = event.target.closest('[data-step]');
  if (stepBtn && !stepBtn.disabled && currentState) {
    const slice = providerSlice(provider);
    const days = buildCalendarDays(slice.activity, 30);
    const idx = days.findIndex((d) => d.day === selectedDayByProvider[provider]);
    const base = idx >= 0 ? idx : days.length - 1;
    const next = days[base + Number(stepBtn.dataset.step)];
    if (next) {
      selectedDayByProvider[provider] = next.day;
      renderOverlay(false);
      renderUsageView(slice);
    }
    return;
  }
  const monStep = event.target.closest('[data-month]');
  if (monStep && !monStep.disabled && monStep.dataset.month && currentState) {
    delete selectedWeekByProvider[provider];
    selectedMonthByProvider[provider] = monStep.dataset.month;
    renderOverlay(false);
    renderUsageView(providerSlice(provider));
  }
});

// Esc 关闭明细浮层
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && activeOverlay) {
    event.preventDefault();
    closeOverlay();
  }
});

// 刷新按钮（保持原 /api/refresh POST 逻辑 + 旋转动效）
els.refreshButton.addEventListener('click', async () => {
  if (els.refreshButton.disabled) return;
  els.refreshButton.disabled = true;
  els.refreshButton.setAttribute('aria-busy', 'true');
  els.refreshButton.classList.remove('spinning');
  void els.refreshButton.offsetWidth;
  els.refreshButton.classList.add('spinning');
  showToast(connectionMode === 'cloud' ? T('cloudConnecting') : T('refreshing'));
  try {
    if (connectionMode === 'cloud') await refreshCloudState();
    else {
      if (!connectionAlive || !eventSource) await reconnectEvents();
      if (!connectionAlive) return;
      await api('/api/refresh', { method: 'POST' });
    }
  } catch (error) {
    showToast(error.message === 'unauthorized' ? T('unauthorized') : T('refreshFailed'));
  } finally {
    els.refreshButton.disabled = false;
    els.refreshButton.removeAttribute('aria-busy');
    setTimeout(() => els.refreshButton.classList.remove('spinning'), 600);
  }
});

els.pairingSubmit.addEventListener('click', submitPairingCode);
els.pairingInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') submitPairingCode();
});
els.syncDeviceButton.addEventListener('click', unpairCloudDevice);

// ---- 生命周期恢复与定时重绘（保持原逻辑） ----
function resumeMobile() {
  if (document.hidden) return;
  if (connectionMode === 'cloud') {
    if (syncCredentials) refreshCloudState().catch(() => setConnection(false));
  } else {
    reconnectEvents();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (connectionMode === 'local') closeEvents();
    return;
  }
  if (currentState) render();
  resumeMobile();
});
window.addEventListener('online', resumeMobile);
window.addEventListener('pageshow', (event) => { if (event.persisted) resumeMobile(); });
window.addEventListener('offline', () => {
  if (connectionMode === 'local') closeEvents();
  setConnection(false);
});
window.addEventListener('resize', () => {
  syncAppearanceAndViewport();
  if (currentState) scheduleRender();
});
window.setInterval(() => {
  if (!document.hidden && eventSource && Date.now() - lastStreamEvent > 65_000) reconnectEvents();
}, 15_000);
window.setInterval(() => {
  if (!currentState || document.visibilityState !== 'visible') return;
  render();
  if (connectionMode === 'cloud') setConnection(connectionAlive);
}, 30_000);

async function start() {
  if (window.CMM_MOBILE_MODE === 'cloud') {
    try {
      await startCloudMode();
    } catch {
      showPairingGate('pairingFailed', true);
    }
    return;
  }
  accessToken = readAccessToken();
  els.connectionLabel.textContent = T('connecting');
  selectView(activeView);
  await reconnectEvents();
}

window.__CMM_MOBILE_HELPERS__ = {
  buildCalendarDays,
  buildQuotaOptions,
  collectResetCards
};

start();
