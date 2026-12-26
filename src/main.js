const { readQuotaEndpoints, normalizeBalance, monthlyBudget, normalizeMiniMax, normalizeGlmUsage, normalizeKimiUsage } = require('./providers/usage');
const { discoverKey, detectLocal, claudeGlmKey } = require('./providers/credentials');
const { createScanner } = require('./providers/local-activity');
const { routeEntries } = require('./core/harness-router');
const { writeFileAtomic, writeFileAtomicSync } = require('./core/storage');
const { toFiniteNumber, stableUser } = require('./core/utils');
const { writeKeychainSecret } = require('./core/keychain');
const { app, BrowserWindow, Tray, ipcMain, nativeImage, nativeTheme, screen, shell, globalShortcut, Notification, clipboard, systemPreferences, net, session, powerMonitor } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const { readModelCatalog, mergeCatalogItems, latestFamilyItem, compareModelVersions } = require('./model-catalog');
const { createCodexFourReader } = require('./codex-four-results');
const qrcode = require('qrcode-generator');
const { mobileRoute } = require('./tailscale');
const i18n = require('./i18n');
const { normalizeManualCredits, changeManualCredits } = require('./manual-credits');
const { createHash } = require('node:crypto');
const { accountKey, chatSince, readChatActivity, mergeChatActivity } = require('./chat-activity');
const { CHAT_WORK, updateEstimates, createReportReader, weeklyBreakdown, estimateChatWork, mergeChatWorkDays } = require('./codex-breakdown');
const { parseCodexRolloutLines } = require('./codex-token-activity');
const { parseClaudeTranscriptLines } = require('./claude-token-activity');
const { createAntigravityUsageReader, quotaFromSample, dropPlaceholderSamples, createAntigravityActivityReader } = require('./antigravity');
const { packLastUsage, restoreSlice, keepsRestored, normalizeArchive, swapSamples } = require('./usage-memory');
const { isCredentialUsable, isRefreshTokenExpired, mergeRefreshedOAuth } = require('./claude-credentials');
const { parseClaudeTimestamp, normalizeClaudeOfficialUsage, resolveClaudePlan } = require('./claude-usage');
const { backfillFiles, settleDedupe, fileSignature, historyScanNeeded } = require('./history-backfill');
const {
  cloudObservation,
  cloudUsageByDay: coworkCloudUsageByDay,
  estimateSample: estimateCoworkSample,
  findCycleRestart: findCoworkCycleRestart,
  mergeIntoDays: mergeCoworkIntoDays,
  pendingCycleDrop: pendingCoworkCycleDrop,
  segmentStartOf: coworkSegmentStartOf,
  normalizeStore: normalizeCoworkStore,
  recordSample: recordCoworkSample,
  summarizeLocal: summarizeCoworkLocal
} = require('./cowork-estimate');
const { buildActivityWindows } = require('./activity-windows');
const { buildWeeklyReport, fiveHourWindows } = require('./usage-recap');
const pace = require('./mobile/usage-pace');
const { normalizeWebhookUrl, buildWebhookRequest } = require('./push-webhook');
const {
  entryCostUsd,
  normalizeLiteLlmTable,
  setDynamicPrices,
  pricingInfo
} = require('./model-pricing');
const {
  ingestEntries, sourceKeyOf, scopedCoworkHistory,
  mergeStores: mergeDailyStores,
  DAILY_STORE_MAX_DAYS,
  DAILY_STORE_VERSION,
  normalizeStore: normalizeDailyStore,
  pruneStore: pruneDailyStore,
  serializeStore: serializeDailyStore,
  summarizeDayRecord
} = require('./daily-store');
const {
  createModelColorStore,
  candidatesFromDayRecords,
  candidatesFromActivityDays
} = require('./model-colors');
const { STATUS_PAGES, normalizeStatusSummary } = require('./service-status');
const { ForegroundProviderTracker } = require('./foreground-provider');
const {
  readTranscriptFile,
  readTranscriptOnce,
  isCompressedTranscript,
  exportCompressedCache,
  importCompressedCache
} = require('./transcript-reader');
const { loadPanelBridge, createPanelPresenter } = require('./panel-window');
const { createMigrator: createLegacyMigrator } = require('./legacy-migration');
const { normalizeUsage: normalizeCodexUsage } = require('./codex-usage');
const {
  createAccessToken,
  createMobilePayload,
  createMobileServer,
  mobilePayloadSignature,
  foldPayloadModels
} = require('./mobile-server');
const {
  createCredentials: createCloudSyncCredentials,
  createPairingUrl: createCloudSyncPairingUrl,
  createRecoveryCode: createCloudSyncRecoveryCode,
  deriveMaterial: deriveCloudSyncMaterial,
  encryptPayload: encryptCloudSyncPayload,
  normalizeServerUrl: normalizeCloudSyncServerUrl,
  validateCredentials: validateCloudSyncCredentials
} = require('./mobile/cloud-sync-crypto');
const {
  PROVIDER_BY_ID,
  PROVIDER_IDS,
  OPTIONAL_PROVIDER_IDS,
  HARNESS_IDS, ACTIVITY_PROVIDER_IDS, hasCapability, sliceFor,
  defaultProviderSettings,
  enabledProviderIds,
  isProviderEnabled,
  normalizeProviderId,
  normalizeProviderSettings
} = require('./provider-config');

const execFileAsync = promisify(execFile);

// 3.0.0 改名 Glaudex：数据目录跟着 package.json 的 name，从 ~/Library/Application Support/codex-menu-meter
// 变成 …/glaudex。新名字第一次启动时把旧目录里的东西整个搬过来（设置、额度历史、Token 存档、手机配对、
// 面板里记住的切换状态都在里面），新目录里已有设置就不动。旧版还开着（旧目录的单实例锁指向活着的进程）时不搬。
// 必须在第一次 app.getPath('userData') 取路径、建文件之前跑完，所以放在最前面、用同步 fs。
const LEGACY_USER_DATA_NAME = 'codex-menu-meter';
let migratedLegacyUserData = false;

function legacyInstanceRunning(legacyDir) {
  try {
    const target = require('fs').readlinkSync(path.join(legacyDir, 'SingletonLock'));
    const pid = Number(String(target).split('-').pop());
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// 改名迁移（修复手册第 03 项，细节见 src/legacy-migration.js）：在 app ready 之前同步做。
// 旧版还开着时只登记「待迁移」，运行中发现它退出了就重启一次自己来完成迁移。
let legacyMigrationPending = false;
function migrateLegacyUserData() {
  try {
    const result = createLegacyMigrator().migrate({
      targetDir: app.getPath('userData'),
      legacyDir: path.join(app.getPath('appData'), LEGACY_USER_DATA_NAME),
      isLegacyRunning: legacyInstanceRunning
    });
    legacyMigrationPending = result.status === 'pending';
    if (result.status === 'done' && result.moved?.includes('settings.json')) migratedLegacyUserData = true;
    if (result.status === 'done') console.info('[userData] migrated pre-3.0.0 data:', JSON.stringify({ moved: result.moved, merged: result.merged, skipped: result.skipped }));
  } catch (error) {
    // 迁移到一半出错：进度记在新目录的 .legacy-migration.json，旧目录原样留着，下次启动接着做。
    console.warn('[userData] could not migrate the pre-3.0.0 data folder:', error?.message || error);
  }
}

function watchPendingLegacyMigration() {
  if (!legacyMigrationPending) return;
  const legacyDir = path.join(app.getPath('appData'), LEGACY_USER_DATA_NAME);
  const timer = setInterval(() => {
    if (legacyInstanceRunning(legacyDir)) return;
    clearInterval(timer);
    // 旧版已经退出：重启一次，在启动最早的时候完成迁移（这时还没读设置和存档）。
    // app.exit 不走 before-quit，先把排着队的每日存档写下去（3.0.3 修）。
    flushDailyStoreSync();
    flushUsageHistorySync();
    app.relaunch();
    app.exit(0);
  }, 60_000);
  timer.unref?.();
}

if (process.env.CMM_USER_DATA_DIR) app.setPath('userData', process.env.CMM_USER_DATA_DIR);

// 先拿单实例锁再迁移（3.0.3 修）：已经开着一个 Glaudex 时再启动一次，第二个进程不能先把旧目录的存档并进
// 正在用的新目录、改掉旧目录的名字，再因为拿不到锁退出——开着的那个之后会把内存里的存档写回去，并进来的就丢了。
// 锁文件放在新目录里，迁移按文件逐项搬，多出来的锁文件不影响。
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

if (!process.env.CMM_USER_DATA_DIR) migrateLegacyUserData();

const CHATGPT_BASE_URL = 'https://chatgpt.com/backend-api';
const CODEX_USAGE_URL = `${CHATGPT_BASE_URL}/wham/usage`;
const RESET_CREDITS_URL = `${CHATGPT_BASE_URL}/wham/rate-limit-reset-credits`;
const RADAR_URL = 'https://codexradar.com/current.json';
const RADAR_HOME = 'https://codexradar.com/';
const AUTH_PATH = path.join(os.homedir(), '.codex', 'auth.json');
const MODEL_CATALOG_PATH = path.join(os.homedir(), '.codex', 'models_cache.json');
const RADAR_CACHE_PATH = path.join(app.getPath('userData'), 'radar-cache.json');
const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const CLAUDE_PROFILE_URL = 'https://api.anthropic.com/api/oauth/profile';
// 与本机 Claude CLI 的现行刷新地址保持一致，旧 console 域名可能返回网页重定向。
const CLAUDE_OAUTH_TOKEN_URL = 'https://platform.claude.com/v1/oauth/token';
const CLAUDE_OAUTH_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const CLAUDE_RADAR_URL = 'https://claudecoderadar.com/data/claude-code-radar.json';
const CLAUDE_RADAR_HOME = 'https://claudecoderadar.com/';
const CLAUDE_CREDS_PATH = path.join(os.homedir(), '.claude', '.credentials.json');
const CLAUDE_KEYCHAIN_SERVICE = 'Claude Code-credentials';
const CLAUDE_PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');
// Claude 桌面端的 Cowork（3.0.2 起统计）：每个任务在这里有自己的 .claude/projects，记录格式和 Claude Code 一样，
// 路径是 <账号>/<组织>/local_<任务>/.claude/projects/<目录>/<会话>.jsonl。额度走同一个账号的官方接口，本来就算在里面。
const COWORK_SESSIONS_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'local-agent-mode-sessions');
const COWORK_PROJECT_LABEL = 'Cowork';
// Claude Code 续接、分叉会话时把旧记录原样抄进新文件（时间戳不变、sessionId 改成新的）。
// 早于文件创建时间这么多的记录算抄来的：近 30 天里由 id 去重，存档里不归这个文件，原文件删了也不会重复计数。
const CLAUDE_COPY_SLACK_MS = 5_000;
const CODEX_SESSIONS_DIRS = [
  path.join(os.homedir(), '.codex', 'sessions'),
  path.join(os.homedir(), '.codex', 'archived_sessions')
];
const KIMI_USAGE_BASE = 'https://api.kimi.com/coding/v1';
const GLM_QUOTA_URLS = [
  'https://open.bigmodel.cn/api/monitor/usage/quota/limit',
  'https://api.z.ai/api/monitor/usage/quota/limit'
];
const EXTRA_PROVIDER_META = Object.fromEntries(HARNESS_IDS.map((id) => [id, {
  name: PROVIDER_BY_ID[id].label,
  tag: PROVIDER_BY_ID[id].tag,
  envKeys: PROVIDER_BY_ID[id].envKeys || []
}]));
const CLAUDE_ENTRY_CACHE_MS = 30_000;
const SETTINGS_PATH = path.join(app.getPath('userData'), 'settings.json');
const USAGE_HISTORY_PATH = path.join(app.getPath('userData'), 'usage-history.json');
const LAST_USAGE_PATH = path.join(app.getPath('userData'), 'last-usage.json');
const USAGE_HISTORY_RETENTION_MS = 30 * 24 * 3600_000;
// 最近 24 小时保留原始样本，更早的压成 15 分钟一个。
const USAGE_HISTORY_RAW_MS = 24 * 3600_000;
const USAGE_HISTORY_COMPACT_BUCKET_MS = 15 * 60_000;
const USAGE_HISTORY_VIEW_MS = 24 * 3600_000;
const USAGE_HISTORY_WEEK_VIEW_MS = 7 * 24 * 3600_000;
const USAGE_HISTORY_VIEW_POINTS = 200;
const PANEL_HOTKEY = 'Alt+Command+U';
// 剩余百分比阈值的预设（降序）；'0' 表示只在用尽时提醒。
const ALERT_THRESHOLD_PRESETS = ['20,5', '30,10', '50,20,5', '0'];
// 同一个额度窗口的 resetAt 每次拉取都会小幅抖动（Claude 接口每次的毫秒数不同，GPT 周窗常差 1 秒），
// 判断「是不是同一个窗口」时在这个范围内都算同一个。
const ALERT_SAME_WINDOW_MS = 10 * 60_000;
// standard：5h + 最紧的周限额；full：全部窗口；compact：只有数字；tightest：只显示最紧的一个；icon：只显示图标。
const APPEARANCES = ['light', 'system', 'dark'];
// 暂停公网同步。旧设置保留配对信息，禁止自动恢复上传。手机只通过 Tailscale Serve 访问。
const CLOUD_SYNC_AVAILABLE = false;
const MOBILE_LISTEN_SCOPES = ['tailscale', 'local'];
const ALERT_STATE_PATH = path.join(app.getPath('userData'), 'alert-state.json');
const WEBHOOK_TIMEOUT_MS = 8_000;
const TOUCHBAR_STATE_PATH = path.join(app.getPath('userData'), 'touchbar-state.json');
const TOUCHBAR_LOG_PATH = path.join(app.getPath('userData'), 'touchbar-helper.log');
const MOBILE_ASSETS_DIR = path.join(__dirname, 'mobile');
const MOBILE_LOOPBACK_HOST = '127.0.0.1';
const MOBILE_PORT = 43821;
const TAILSCALE_DOWNLOAD_URL = 'https://tailscale.com/download/mac';
// Public builds require an explicitly configured service. Existing saved settings
// still take precedence, so upgrading does not disconnect paired devices.
const DEFAULT_CLOUD_SYNC_SERVER_URL = '';
// 钥匙串条目名沿用改名前的写法（3.0.0 改名 Glaudex 时有意不动）：改了就读不到已经存好的同步密钥和 API Key。
const CLOUD_SYNC_KEYCHAIN_SERVICE = 'Codex Menu Meter Cloud Sync';
const CLOUD_SYNC_PUSH_DELAY_MS = 1800;
const CLOUD_SYNC_RETRY_MS = 5 * 60_000;
// 内容没变时不重复上传；但至少每隔这么久上传一次，让手机知道 Mac 还在线（同时带上最新的曲线）。
const CLOUD_SYNC_HEARTBEAT_MS = CLOUD_SYNC_RETRY_MS;
// 云端一份快照的上限（cloud/sync-account-core.mjs 的 MAX_BODY_BYTES），留 8 KiB 余量。
const CLOUD_SYNC_MAX_BODY_BYTES = 1024 * 1024 - 8 * 1024;

const USAGE_REFRESH_MS = 120_000;
const CLAUDE_USAGE_REFRESH_MS = 5 * 60_000;
// 断连期间只读本机凭据（不发请求），发现重新登录后立刻恢复。
const CLAUDE_RECONNECT_POLL_MS = 8_000;
const CLAUDE_RECONNECT_CODES = new Set(['claude-auth-expired', 'claude-no-creds']);
const CLAUDE_LOGIN_COMMAND = 'claude auth login --claudeai';
const EXTRA_USAGE_REFRESH_MS = 5 * 60_000;
// Antigravity 的额度从本机语言服务读，便宜，和 GPT 一样两分钟一次。
const ANTIGRAVITY_USAGE_REFRESH_MS = 2 * 60_000;
// 超过这么久没有成功刷新就标记「数据截至」：约为刷新间隔的 3 倍，偶尔一次失败不打扰。
const STALE_AFTER_MS = {
  usage: 3 * USAGE_REFRESH_MS,
  claudeUsage: 3 * CLAUDE_USAGE_REFRESH_MS,
  antigravityUsage: 3 * ANTIGRAVITY_USAGE_REFRESH_MS,
  deepseekUsage: 3 * EXTRA_USAGE_REFRESH_MS,
  minimaxUsage: 3 * EXTRA_USAGE_REFRESH_MS,
  kimiUsage: 3 * EXTRA_USAGE_REFRESH_MS,
  glmUsage: 3 * EXTRA_USAGE_REFRESH_MS,
  qwenUsage: 3 * EXTRA_USAGE_REFRESH_MS
};
// 接口回 429 时按 retry-after 退避；没给就至少等这么久，并且不短于该接口的正常刷新间隔。
const RATE_LIMIT_BACKOFF_MS = 10 * 60_000;
const RATE_LIMIT_BACKOFF_MAX_MS = 60 * 60_000;
// 睡眠唤醒或解锁后，网络往往要几秒才恢复；先等一下再刷新，失败的再补一次。
const WAKE_REFRESH_DELAY_MS = 4_000;
const WAKE_RETRY_DELAY_MS = 30_000;
// 窗口到 resetAt 后接口通常要十几秒才切到新窗口。
const RESET_REFRESH_DELAY_MS = 20_000;
const RADAR_REFRESH_MS = 5 * 60_000;
const SERVICE_STATUS_REFRESH_MS = 5 * 60_000;
const MODEL_CATALOG_REFRESH_MS = 60_000;
const TOKEN_ACTIVITY_REFRESH_MS = 5 * 60_000;
const PANEL_FOLLOW_MS = 500;
const REQUEST_TIMEOUT_MS = 15_000;
const PANEL_WIDTH = 406;
// 新界面面板固定 584px 高；屏幕很矮时 positionPanel 仍按 workArea 高度封顶。
const PANEL_HEIGHT = 584;
const PANEL_CONTENT_MIN_HEIGHT = 300;
// 2.0.0 从 780 提到 840：单日明细加了按小时分布，展开「统计详情」后约 830，不用滚动；屏幕矮时仍按屏幕高度封顶。
const PANEL_CONTENT_MAX_HEIGHT = 840;
// 切换平台时内容高度会短暂抖动（刷新态和稳定态差十几像素）。变高立刻生效免得内容被裁，
// 变矮则要先稳住一段时间再收，避免一次切换里连着两次 setBounds 压在动画上造成卡顿；
// 不超过这么多的变矮直接不收（变高不受它限制）。
const PANEL_HEIGHT_EPSILON = 6;
const PANEL_HEIGHT_SHRINK_DELAY_MS = 50;
const PANEL_HEIGHT_ANIMATION_MS = 180;
const PANEL_HEIGHT_ANIMATION_FRAME_MS = 16;
const SEND_STATE_COALESCE_MS = 24;
const TRANSCRIPT_PREWARM_DELAY_MS = 5_000;
const PANEL_MIN_WIDTH = 330;
const PANEL_MIN_HEIGHT = 260;
const PANEL_VISIBLE_INSET = 6;
const PANEL_CLOSE_MS = 130;
// macOS 自动隐藏菜单栏在全屏 Space 中会延迟派发同一次点击的 mouse-up/click；
// 合并整次手势，避免一次点击先打开面板、随后又被第二个事件关掉。
const TRAY_EVENT_COALESCE_MS = 1200;
const POINTER_OPEN_GRACE_MS = 350;
const AUTO_HIDE_GRACE_MS = 850;
const MENU_BAR_HOVER_HEIGHT = 44;
const PANEL_HOVER_PADDING = 8;

function idleSlice() {
  return { status: 'idle', data: null, error: null, fetchedAt: null };
}

const state = {
  provider: 'codex',
  language: 'zh-CN',
  enabledProviders: ['codex'],
  usageHistory: Object.fromEntries(PROVIDER_IDS.map((id) => [id, []])),
  usageHistoryWeek: Object.fromEntries(PROVIDER_IDS.map((id) => [id, []])),
  usage: idleSlice(),
  radar: idleSlice(),
  tokenActivity: idleSlice(),
  claudeUsage: idleSlice(),
  claudeRadar: idleSlice(),
  claudeActivity: idleSlice(),
  codexStatus: idleSlice(),
  claudeStatus: idleSlice(),
  antigravityUsage: idleSlice(),
  antigravityActivity: idleSlice(),
  ...Object.fromEntries(HARNESS_IDS.flatMap(id => ['Usage', 'Activity', 'Status'].map(kind => [id + kind, idleSlice()])))
};

const defaultSettings = {
  language: 'zh-CN',
  openAtLogin: false,
  autoHideWithMenuBar: true,
  autoSwitchProvider: true,
  notificationsEnabled: true,
  alertThresholds: '20,5',
  paceAlertsEnabled: true,
  creditExpiryAlerts: true,
  weeklyResetReminder: true,
  updateCheckEnabled: true,
  priceAutoUpdate: true,
  webhookUrl: '',
  appearance: 'light',
  hotkeyEnabled: true,
  mobileEnabled: false,
  mobileListenScope: 'tailscale',
  mobileAccessToken: createAccessToken(),
  cloudSyncEnabled: false,
  cloudSyncServerUrl: process.env.CMM_SYNC_SERVER_URL || DEFAULT_CLOUD_SYNC_SERVER_URL,
  cloudSyncAccountId: '',
  provider: 'codex',
  providerSettings: defaultProviderSettings()
};

app.on('second-instance', () => {
  if (!panel || panel.isDestroyed()) createPanel();
  // 即使 Electron 仍把另一个 Space 上的窗口视为 visible，也强制在当前 Space 重新呈现。
  showPanelAnimated();
});

let tray = null;
let panel = null;
let panelPresenter = null;
let settingsWindow = null;
let settings = { ...defaultSettings };
let usageTimer = null;
let claudeUsageTimer = null;
let antigravityUsageTimer = null;
let claudeReconnectTimer = null;
let radarTimer = null;
let serviceStatusTimer = null;
let tokenActivityTimer = null;
let extraUsageTimer = null;
let panelFollowTimer = null;
let lastTrayActivationAt = 0;
let panelShownAt = 0;
let cursorOutsideSince = 0;
let panelAnimationTimer = null;
let panelClosing = false;
let panelBlurTimer = null;
let panelOpenedFromTopEdge = false;
let panelRendererReady = false;
let pendingPanelShow = false;
let panelContentHeight = 0;
let panelHeightShrinkTimer = null;
let panelBoundsAnimationTimer = null;
let panelBoundsAnimationToken = 0;
let panelBoundsTarget = null;
let sendStateTimer = null;
let modelCatalogTimer = null;
let codexModelCatalog = readModelCatalog(null);
let touchBarHelper = null;
let touchBarPresentPending = false;
let touchBarStateTimer = null;
let touchBarHelperOutput = '';
const foregroundProviderTracker = new ForegroundProviderTracker();
let mobileServer = null;
let mobileRuntime = {
  running: false,
  port: null,
  localBaseUrl: null,
  remoteBaseUrl: null,
  tailscaleInstalled: false,
  tailscaleState: 'not-installed',
  error: null
};
let cloudSyncRuntime = {
  status: 'disabled',
  lastSyncedAt: null,
  lastAttemptAt: null,
  error: null
};
let cloudSyncSecretCache = null;
let cloudSyncPushTimer = null;
let cloudSyncRetryTimer = null;
let cloudSyncInFlight = null;
let cloudSyncPushPending = false;
let lastCloudSyncSignature = null;
let lastCloudSyncUploadAt = 0;
const refreshJobs = new Map();
// 被 429 限流的刷新任务：jobKey → 解除时间。期间定时刷新直接跳过，手动刷新也不绕过。
const refreshBackoff = new Map();
let wakeRefreshTimer = null;
let wakeRetryTimer = null;
let resetRefreshTimer = null;

function runRefreshOnce(key, task) {
  if (refreshJobs.has(key)) return refreshJobs.get(key);
  const job = Promise.resolve()
    .then(task)
    .finally(() => refreshJobs.delete(key));
  refreshJobs.set(key, job);
  return job;
}

function refreshStateSlice(jobKey, stateKey, loadData, { formatError, onSettled } = {}) {
  const blockedUntil = refreshBackoff.get(jobKey) || 0;
  if (blockedUntil > Date.now()) return Promise.resolve(state[stateKey]);
  return runRefreshOnce(jobKey, async () => {
    const current = state[stateKey];
    state[stateKey] = {
      ...current,
      status: current.data ? 'refreshing' : 'loading',
      error: null
    };
    sendState();
    const loading = state[stateKey];
    const superseded = () => state[stateKey] !== loading && (jobKey.startsWith('extra-')
      || (jobKey.endsWith('-activity') && !isProviderEnabled(jobKey.slice(0, -9), settings.providerSettings)));

    try {
      const data = await loadData();
      if (superseded()) return state[stateKey];
      state[stateKey] = {
        status: 'ok',
        data,
        error: null,
        errorCode: null,
        // 沿用的读数（Antigravity 没开）写它当初读到的时间。
        fetchedAt: Number(data?.heldAt) || Date.now(),
        staleAfterMs: STALE_AFTER_MS[stateKey] || null,
        retryAt: null
      };
      refreshBackoff.delete(jobKey);
    } catch (error) {
      if (superseded()) return state[stateKey];
      const retryAt = error?.status === 429 ? noteRateLimited(jobKey, error) : null;
      state[stateKey] = {
        ...state[stateKey],
        ...(state[stateKey].restored && !keepsRestored(error) ? { data: null, fetchedAt: null } : {}),
        status: 'error',
        error: formatError ? formatError(error) : error.message,
        // 渲染层按错误码决定展示形态（例如 Claude 断连时给出「重新连接」）。
        errorCode: error?.code || (error?.status ? `http-${error.status}` : null),
        staleAfterMs: STALE_AFTER_MS[stateKey] || null,
        retryAt
      };
    }

    const settled = onSettled?.();
    sendState();
    await settled;
    return state[stateKey];
  });
}

function noteRateLimited(jobKey, error) {
  const requested = Number(error?.retryAfterMs);
  const delay = Math.min(
    RATE_LIMIT_BACKOFF_MAX_MS,
    Math.max(RATE_LIMIT_BACKOFF_MS, Number.isFinite(requested) ? requested : 0)
  );
  const retryAt = Date.now() + delay;
  refreshBackoff.set(jobKey, retryAt);
  return retryAt;
}

// 唤醒 / 解锁：定时器在睡眠期间不走，醒来后菜单栏还挂着几小时前的数字。
function scheduleWakeRefresh(reason) {
  if (wakeRefreshTimer) clearTimeout(wakeRefreshTimer);
  if (wakeRetryTimer) clearTimeout(wakeRetryTimer);
  wakeRefreshTimer = setTimeout(() => {
    wakeRefreshTimer = null;
    // 唤醒后只有过了 resetAt 的窗口还在显示旧数据，先刷一遍界面再去取新数据。
    updateTrayTitle();
    sendState();
    refreshMobileRoute();
    refreshAll().catch(() => {});
    scheduleResetRefresh();
    wakeRetryTimer = setTimeout(() => {
      wakeRetryTimer = null;
      retryFailedUsageSlices();
      if (!mobileRuntime.remoteBaseUrl) refreshMobileRoute();
    }, WAKE_RETRY_DELAY_MS);
    wakeRetryTimer.unref?.();
  }, WAKE_REFRESH_DELAY_MS);
  wakeRefreshTimer.unref?.();
  logUsageEvent(`wake:${reason}`);
}

function retryFailedUsageSlices() {
  if (state.usage.status === 'error') refreshUsage();
  if (isProviderEnabled('claude', settings.providerSettings) && state.claudeUsage.status === 'error' && !claudeNeedsReconnect()) {
    refreshClaudeUsage();
  }
  if (isProviderEnabled('antigravity', settings.providerSettings) && state.antigravityUsage.status === 'error') {
    refreshAntigravityUsage();
  }
  for (const id of enabledExtraIds()) {
    if (state[`${id}Usage`].status === 'error') refreshExtraUsage(id);
  }
}

// 在最早的一个 resetAt 之后补一次刷新：及时拿到新窗口、发出「已恢复」提醒，
// 不用等下一轮定时刷新（Claude 是 5 分钟一轮）。
function scheduleResetRefresh() {
  if (resetRefreshTimer) clearTimeout(resetRefreshTimer);
  resetRefreshTimer = null;
  const now = Date.now();
  let earliest = null;
  for (const provider of PROVIDER_IDS) {
    if (!isProviderEnabled(provider, settings.providerSettings)) continue;
    const usage = usageSliceFor(provider)?.data;
    for (const entry of pace.listWindows(usage, { provider, now })) {
      const resetAt = Number(entry.window.resetAt);
      if (!resetAt || resetAt <= now) continue;
      if (!earliest || resetAt < earliest.resetAt) earliest = { provider, resetAt };
    }
  }
  if (!earliest) return;
  const delay = Math.min(earliest.resetAt - now + RESET_REFRESH_DELAY_MS, 24 * 3600_000);
  resetRefreshTimer = setTimeout(() => {
    resetRefreshTimer = null;
    refreshUsageFor(earliest.provider);
  }, delay);
  resetRefreshTimer.unref?.();
}

function usageSliceFor(provider) {
  return sliceFor(state, provider, 'usage');
}

function refreshUsageFor(provider) {
  if (provider === 'codex') return refreshUsage();
  if (provider === 'claude') return refreshClaudeUsage();
  if (provider === 'antigravity') return refreshAntigravityUsage();
  if (HARNESS_IDS.includes(provider)) return refreshExtraUsage(provider);
  return Promise.resolve(null);
}

function logUsageEvent(message) {
  if (!process.env.CMM_DEBUG_EVENTS) return;
  console.log(`[cmm] ${new Date().toISOString()} ${message}`);
}

function createTray() {
  tray = new Tray(createTransparentTrayImage());
  tray.setTitle('GPT 5h：--  周：--');
  tray.setToolTip('Glaudex');
  tray.setIgnoreDoubleClickEvents(true);
  tray.on('mouse-down', (event) => handleTrayActivation(event, { pointerDown: true }));
  tray.on('click', handleTrayActivation);
  tray.on('mouse-up', handleTrayActivation);
  tray.on('right-click', openSettingsWindow);
  updateTrayTitle();
}

function createPanel() {
  if (panel && !panel.isDestroyed()) return;
  panelRendererReady = false;
  panel = new BrowserWindow({
    width: PANEL_WIDTH,
    height: PANEL_HEIGHT,
    acceptFirstMouse: true,
    show: false,
    frame: false,
    resizable: false,
    fullscreenable: false,
    movable: true,
    type: 'panel',
    alwaysOnTop: true,
    // 系统原生投影：透明窗口的投影按内容形状缓存，开合与改高度后要手动刷新（见 refreshPanelShadow）。
    hasShadow: true,
    skipTaskbar: true,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });

  panelPresenter = createPanelPresenter(panel, { bridge: loadPanelBridge() });
  preparePanelForFullScreen();
  panel.loadFile(path.join(__dirname, 'index.html'));
  panel.on('blur', handlePanelBlur);
  panel.on('closed', () => {
    panelPresenter?.cancel();
    panelPresenter = null;
    stopPanelBoundsAnimation();
    clearPanelShadowTimers();
    panel = null;
    panelClosing = false;
    panelRendererReady = false;
    pendingPanelShow = false;
  });
}

function preparePanelForFullScreen({ presenting = false } = {}) {
  panelPresenter?.prepare(presenting);
}

function handleTrayActivation(event, { pointerDown = false } = {}) {
  if (event?.button === 2 || event?.button === 'right') return;
  const now = Date.now();
  // 新的一次按下立即响应，只合并同一次手势尾随的 mouse-up/click。
  if (!pointerDown && now - lastTrayActivationAt < TRAY_EVENT_COALESCE_MS) return;
  lastTrayActivationAt = now;
  togglePanel();
}

function togglePanel() {
  if (!panel) createPanel();
  // 全局鼠标监听可能比托盘事件先到，先启动了关闭动画；托盘点击应撤销关闭并打开。
  if (panelClosing) {
    showPanelAnimated();
    return;
  }
  if (panel.isVisible() && panelPresenter.isOnActiveSpace()) {
    // 面板可能“看似可见”但遗留在别的显示器/全屏空间上——
    // 这时点击托盘应该把它拉到当前托盘处重新显示，而不是关掉（表现为“点了没反应”）。
    const trayBounds = tray?.getBounds();
    const anchor = trayBounds && (trayBounds.width || trayBounds.height)
      ? { x: trayBounds.x + trayBounds.width / 2, y: trayBounds.y + trayBounds.height / 2 }
      : screen.getCursorScreenPoint();
    const trayDisplay = screen.getDisplayNearestPoint(anchor);
    const bounds = panel.getBounds();
    const panelDisplay = screen.getDisplayNearestPoint({
      x: bounds.x + Math.round(bounds.width / 2),
      y: bounds.y + Math.round(bounds.height / 2)
    });
    if (panelDisplay.id !== trayDisplay.id) {
      showPanelAnimated();
      return;
    }
    hidePanelAnimated();
    return;
  }

  showPanelAnimated();
}

// 透明窗口的原生投影是按「当时的内容形状」缓存的：渲染层淡入期间多刷几次，
// 投影就跟着内容一起浮现，而不是停在第一帧（几乎透明）的样子。
const PANEL_SHADOW_REFRESH_DELAYS_MS = [70, 140, 230];
let panelShadowTimers = [];

function clearPanelShadowTimers() {
  panelShadowTimers.forEach((timer) => clearTimeout(timer));
  panelShadowTimers = [];
}

function refreshPanelShadow() {
  if (process.platform !== 'darwin' || !panel || panel.isDestroyed() || !panel.isVisible() || panelClosing) return;
  panel.invalidateShadow();
}

function presentPanelShadow() {
  if (process.platform !== 'darwin' || !panel || panel.isDestroyed()) return;
  clearPanelShadowTimers();
  panel.setHasShadow(true);
  panelShadowTimers = PANEL_SHADOW_REFRESH_DELAYS_MS.map((delay) => setTimeout(refreshPanelShadow, delay));
}

function dismissPanelShadow() {
  clearPanelShadowTimers();
  // 关闭时内容在渲染层淡出，投影不会跟着变淡，先撤掉避免留下一圈残影。
  if (process.platform === 'darwin' && panel && !panel.isDestroyed()) panel.setHasShadow(false);
}

function showPanelAnimated() {
  if (!panel || panel.isDestroyed()) return;
  if (!panelRendererReady) {
    pendingPanelShow = true;
    return;
  }
  pendingPanelShow = false;
  clearPanelBlurTimer();
  const targetBounds = positionPanel();
  if (!targetBounds) return;
  stopPanelAnimation();
  panelClosing = false;
  preparePanelForFullScreen({ presenting: true });
  panel.setOpacity(0);
  panel.setBounds(targetBounds);
  panelShownAt = Date.now();
  cursorOutsideSince = 0;
  panelOpenedFromTopEdge = isCursorInTopMenuArea();
  // 不强制激活应用；通过公开 AppKit collectionBehavior 加入其他应用的全屏空间，
  // 并在 show/focus 后重申瞬态悬浮窗属性，防止被当成普通桌面窗口。
  panelPresenter.show();
  presentPanelShadow();
  requestTouchBarPresentation();
  panel.webContents.send('panel:motion', 'opening');
  startPanelFollowMonitor();
  // Let the renderer own the visual transition. Native opacity is only used to
  // avoid a fully rendered frame before the opening IPC reaches the page.
  panelAnimationTimer = setTimeout(() => {
    panelAnimationTimer = null;
    if (panel && !panel.isDestroyed() && panelPresenter?.isRequested()) panel.setOpacity(1);
  }, 16);
}

function hidePanelAnimated() {
  if (!panel || (!panel.isVisible() && !panelPresenter?.isRequested()) || panelClosing) return;
  panelPresenter?.cancel();
  clearPanelBlurTimer();
  clearPanelHeightShrinkTimer();
  stopPanelBoundsAnimation();
  panelOpenedFromTopEdge = false;
  panel.webContents.send('panel:motion', 'closing');
  stopPanelFollowMonitor();
  stopPanelAnimation();
  dismissPanelShadow();
  panelClosing = true;
  panel.setOpacity(1);
  panelAnimationTimer = setTimeout(() => {
    panelAnimationTimer = null;
    if (!panel || panel.isDestroyed()) return;
    panel.hide();
    panel.setOpacity(1);
    preparePanelForFullScreen();
    panelClosing = false;
    handFrontmostBack();
  }, systemPreferences.getAnimationSettings().prefersReducedMotion ? 0 : PANEL_CLOSE_MS);
}

// 面板收起、设置窗口关闭后，把前台交还给原来的应用（1.0.0，2026-11-17）。
// type: 'panel' 在 Electron 43 里并不是真正的不激活面板（启动日志：NSWindow does not support
// nonactivating panel styleMask），在面板里点一下，系统就把本应用切到前台；打开设置窗口也会激活本应用。
// 之后本应用没有可见窗口却还占着前台，键盘输入落空，全屏应用要再点一下才能打字——收起面板、
// 关掉设置窗口时系统都不会自动交还。app.hide() 让系统把前台交给下一个应用（全屏时就是那个全屏应用），
// 不切换空间；本应用不在前台时调用也不改变前台，下次 showInactive() 会自动取消隐藏，同样不激活本应用。
// 试过 Menu.sendActionToFirstResponder('deactivate')：前台不变，无效。
function handFrontmostBack() {
  if (process.platform !== 'darwin') return;
  // 设置窗口开着或正在打开（openSettingsWindow 会先收起面板）时，本应用本来就该在前台。
  if (settingsWindow && !settingsWindow.isDestroyed()) return;
  // 面板开着或正在收起时不交还；正在收起的话，收起结束时会再调用这里。
  if (panel && !panel.isDestroyed() && (panel.isVisible() || panelClosing)) return;
  app.hide();
}

function stopPanelAnimation() {
  if (!panelAnimationTimer) return;
  clearTimeout(panelAnimationTimer);
  panelAnimationTimer = null;
}

function handlePanelBlur() {
  clearPanelBlurTimer();
  // 刚打开的一小段时间内，前台（尤其是全屏）应用可能把键盘焦点抢回去，面板随即失焦；
  // 这不是用户点到了别处，不能马上收起——否则表现为「面板闪一下就没了」。
  // 真正点到别处由全局点击监听（handleGlobalPointerDown）负责。
  if (Date.now() - panelShownAt < POINTER_OPEN_GRACE_MS) return;
  panelBlurTimer = setTimeout(() => {
    panelBlurTimer = null;
    if (!panel || panel.isDestroyed() || !panel.isVisible()) return;
    const cursor = screen.getCursorScreenPoint();
    if (isPointInsideBounds(cursor, panel.getBounds(), PANEL_HOVER_PADDING)) return;
    if (panelOpenedFromTopEdge && isCursorInTopMenuArea()) return;
    hidePanelAnimated();
  }, 90);
}

function clearPanelBlurTimer() {
  if (!panelBlurTimer) return;
  clearTimeout(panelBlurTimer);
  panelBlurTimer = null;
}

function startPanelFollowMonitor() {
  stopPanelFollowMonitor();
  panelFollowTimer = setInterval(syncPanelWithMenuBar, PANEL_FOLLOW_MS);
}

function stopPanelFollowMonitor() {
  if (!panelFollowTimer) return;
  clearInterval(panelFollowTimer);
  panelFollowTimer = null;
}

// 不再限定“从菜单栏顶部打开”才自动收起：只要光标离开面板和菜单栏区域
// 并持续一小段时间，就收起面板（受“跟随菜单栏收起”开关控制）。
function syncPanelWithMenuBar() {
  if (!panel || !panel.isVisible()) return;
  if (!settings.autoHideWithMenuBar) return;
  if (Date.now() - panelShownAt < AUTO_HIDE_GRACE_MS) {
    cursorOutsideSince = 0;
    return;
  }

  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const cursorInsidePanel = isPointInsideBounds(cursor, panel.getBounds(), PANEL_HOVER_PADDING);
  const cursorInMenuBar = cursor.y <= display.bounds.y + MENU_BAR_HOVER_HEIGHT;
  if (cursorInsidePanel || cursorInMenuBar) {
    cursorOutsideSince = 0;
    return;
  }
  if (!cursorOutsideSince) {
    cursorOutsideSince = Date.now();
    return;
  }
  if (Date.now() - cursorOutsideSince >= 700) {
    cursorOutsideSince = 0;
    hidePanelAnimated();
  }
}

function isCursorInTopMenuArea() {
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  return cursor.y <= display.bounds.y + MENU_BAR_HOVER_HEIGHT;
}

function desiredPanelHeight() {
  const requested = Number(panelContentHeight) > 0 ? Number(panelContentHeight) : PANEL_HEIGHT;
  return clamp(Math.round(requested), PANEL_CONTENT_MIN_HEIGHT, PANEL_CONTENT_MAX_HEIGHT);
}

function clearPanelHeightShrinkTimer() {
  if (!panelHeightShrinkTimer) return;
  clearTimeout(panelHeightShrinkTimer);
  panelHeightShrinkTimer = null;
}

function stopPanelBoundsAnimation() {
  panelBoundsAnimationToken += 1;
  panelBoundsTarget = null;
  if (!panelBoundsAnimationTimer) return;
  clearTimeout(panelBoundsAnimationTimer);
  panelBoundsAnimationTimer = null;
}

function animatePanelBounds(targetBounds) {
  if (!panel || panel.isDestroyed() || !panel.isVisible()) return;
  const sameBounds = (left, right) => left && right && ['x', 'y', 'width', 'height'].every((key) => left[key] === right[key]);
  if (sameBounds(panelBoundsTarget, targetBounds)) return;
  const fromBounds = panel.getBounds();
  const heightDelta = Math.abs(targetBounds.height - fromBounds.height);
  const widthDelta = Math.abs(targetBounds.width - fromBounds.width);
  const positionDelta = Math.abs(targetBounds.x - fromBounds.x) + Math.abs(targetBounds.y - fromBounds.y);
  if (heightDelta <= 1 && widthDelta <= 1 && positionDelta <= 1) return;

  stopPanelBoundsAnimation();
  if (systemPreferences.getAnimationSettings().prefersReducedMotion) {
    panel.setBounds(targetBounds);
    refreshPanelShadow();
    return;
  }
  panelBoundsTarget = { ...targetBounds };
  const animationToken = panelBoundsAnimationToken;
  const startedAt = performance.now();
  const duration = Math.min(260, Math.max(PANEL_HEIGHT_ANIMATION_MS, Math.round(heightDelta * 0.5)));
  let lastBounds = fromBounds;

  const tick = () => {
    if (animationToken !== panelBoundsAnimationToken || !panel || panel.isDestroyed() || !panel.isVisible()) {
      panelBoundsAnimationTimer = null;
      return;
    }
    const progress = Math.min(1, (performance.now() - startedAt) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const nextBounds = {
      x: Math.round(fromBounds.x + (targetBounds.x - fromBounds.x) * eased),
      y: Math.round(fromBounds.y + (targetBounds.y - fromBounds.y) * eased),
      width: targetBounds.width,
      height: Math.round(fromBounds.height + (targetBounds.height - fromBounds.height) * eased)
    };
    if (!sameBounds(lastBounds, nextBounds)) panel.setBounds(nextBounds);
    lastBounds = nextBounds;
    if (progress >= 1) {
      panelBoundsAnimationTimer = null;
      panelBoundsTarget = null;
      refreshPanelShadow();
      return;
    }
    panelBoundsAnimationTimer = setTimeout(tick, PANEL_HEIGHT_ANIMATION_FRAME_MS);
  };

  tick();
}

function applyPanelContentHeight() {
  if (!panel || panel.isDestroyed() || !panel.isVisible()) return;
  const current = panel.getBounds();
  const positioned = positionPanel();
  if (!positioned) return;
  // 内容高度变化时只调整高度，保持面板顶部锚点不动；否则 Codex/Claude
  // 内容高度不同，positionPanel 会按底部边界重新计算 y，造成整窗轻微位移。
  const bounds = { ...positioned, x: current.x, y: current.y };
  if (bounds.height === current.height && bounds.x === current.x && bounds.y === current.y) {
    stopPanelBoundsAnimation();
    return;
  }
  animatePanelBounds(bounds);
}

function positionPanel() {
  if (!tray || !panel) return null;
  const trayBounds = tray.getBounds();
  const trayHasBounds = Boolean(trayBounds.width || trayBounds.height);
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(trayHasBounds
    ? {
        x: trayBounds.x + trayBounds.width / 2,
        y: trayBounds.y + trayBounds.height / 2
      }
    : cursor);
  const workArea = display.workArea;
  const width = Math.min(PANEL_WIDTH, Math.max(PANEL_MIN_WIDTH, workArea.width - 16));
  const height = Math.min(desiredPanelHeight(), Math.max(PANEL_MIN_HEIGHT, workArea.height - 24));
  const anchorX = trayHasBounds ? trayBounds.x + trayBounds.width / 2 : cursor.x;
  const anchorY = trayHasBounds ? trayBounds.y + trayBounds.height : display.bounds.y + MENU_BAR_HOVER_HEIGHT;
  const x = clamp(
    Math.round(anchorX - width / 2),
    workArea.x + 8,
    workArea.x + workArea.width - width - 8
  );
  const targetVisibleY = trayHasBounds ? anchorY + 1 : anchorY;
  const y = clamp(
    Math.round(targetVisibleY - PANEL_VISIBLE_INSET),
    display.bounds.y,
    workArea.y + workArea.height - height - 8
  );
  return { x, y, width, height };
}

function clamp(value, min, max) {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function isPointInsideBounds(point, bounds, padding = 0) {
  if (!bounds || (!bounds.width && !bounds.height)) return false;
  return point.x >= bounds.x - padding
    && point.x <= bounds.x + bounds.width + padding
    && point.y >= bounds.y - padding
    && point.y <= bounds.y + bounds.height + padding;
}

function createSettingsWindow() {
  settingsWindow = new BrowserWindow({
    width: 406,
    height: 584,
    acceptFirstMouse: true,
    show: false,
    frame: true,
    titleBarStyle: 'hiddenInset',
    resizable: false,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    title: tr('settingsTitle', { name: app.getName() }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#3a3a42' : '#2a2a32',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true
    }
  });

  // 普通窗口在别的应用全屏时只能放在桌面空间，show() 激活本应用会把屏幕切回桌面。
  // 允许它进入全屏空间、并在当前空间打开（打开期间切换空间时会跟着走）。
  settingsWindow.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true
  });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
  settingsWindow.on('show', refreshMobileRoute);
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    handFrontmostBack();
  });
}

async function redetectHarnesses() {
  const dirs = settings.harnessDirs;
  const found = await detectLocal(os.homedir(), process.env, dirs);
  if (dirs === settings.harnessDirs) { localDetection = found; sendSettings(); }
}

function openSettingsWindow() {
  redetectHarnesses().catch(() => {});
  if (panel?.isVisible()) hidePanelAnimated();
  if (!settingsWindow || settingsWindow.isDestroyed()) createSettingsWindow();

  const reveal = () => {
    if (!settingsWindow || settingsWindow.isDestroyed()) return;
    if (settingsWindow.isMinimized()) settingsWindow.restore();
    settingsWindow.show();
    settingsWindow.focus();
    settingsWindow.moveTop();
    sendSettings();
  };

  if (settingsWindow.webContents.isLoading()) {
    settingsWindow.webContents.once('did-finish-load', reveal);
    return;
  }

  reveal();
}

function tr(key, params) {
  return i18n.t(settings.language, key, params);
}

function syncStateWithSettings() {
  state.provider = settings.provider;
  state.language = settings.language;
  state.manualCredits = settings.manualCredits;
  state.enabledProviders = enabledProviderIds(settings.providerSettings);
}

async function loadSettings() {
  try {
    const raw = await fs.readFile(SETTINGS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    settings = normalizeSettings(parsed);
    if (parsed.cloudSyncEnabled !== settings.cloudSyncEnabled || parsed.mobileListenScope !== settings.mobileListenScope) {
      await writeSettingsFile().catch(() => {});
    }
    // 旧版本写出的设置文件是 644，启动时顺手收紧。
    fs.chmod(SETTINGS_PATH, 0o600).catch(() => {});
  } catch (error) {
    // 文件在但读不懂：原样挪到一边留着（里面有配对标识），再用默认值，免得下一次保存把它盖掉。
    if (error?.code !== 'ENOENT') {
      await fs.rename(SETTINGS_PATH, `${SETTINGS_PATH}.unreadable-${Date.now()}`).catch(() => {});
    }
    settings = normalizeSettings(defaultSettings);
  }
  syncStateWithSettings();
}

function alertThresholdList() {
  return String(settings.alertThresholds || defaultSettings.alertThresholds)
    .split(',')
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value >= 0 && value < 100)
    .sort((a, b) => b - a);
}

function applyAppearance() {
  nativeTheme.themeSource = settings.appearance || 'light';
}

let settingsWrites = Promise.resolve();
function enqueueSettingsWrite(task) {
  const job = settingsWrites.then(task);
  settingsWrites = job.catch(() => {});
  return job;
}
function saveSettings(patch) {
  return enqueueSettingsWrite(() => commitSettings(patch));
}
async function commitSettings(nextSettings) {
  const previous = settings;
  const providerSettings = { ...previous.providerSettings };
  for (const id of OPTIONAL_PROVIDER_IDS) {
    const patch = nextSettings.providerSettings?.[id];
    if (patch && typeof patch.enabled === 'boolean') providerSettings[id] = { ...providerSettings[id], enabled: patch.enabled };
  }
  const next = normalizeSettings({ ...previous, ...nextSettings, providerSettings, harnessDirs: { ...previous.harnessDirs, ...nextSettings.harnessDirs } });
  await writeSettingsFile(next);
  settings = next;
  if (nextSettings.harnessDirs) redetectHarnesses().catch(() => {});
  syncStateWithSettings();
  if (previous.appearance !== settings.appearance) applyAppearance();
  if (previous.openAtLogin !== settings.openAtLogin) applySystemSettings();
  if (previous.hotkeyEnabled !== settings.hotkeyEnabled) applyPanelHotkey();
  if (previous.priceAutoUpdate !== settings.priceAutoUpdate) applyPriceTableSetting();
  if (previous.updateCheckEnabled !== settings.updateCheckEnabled && settings.updateCheckEnabled) {
    checkForUpdate({ force: true }).catch(() => {});
  }
  if (previous.mobileEnabled !== settings.mobileEnabled || previous.mobileListenScope !== settings.mobileListenScope) {
    await syncMobileServer({ restart: previous.mobileListenScope !== settings.mobileListenScope });
  }
  if (previous.mobileAccessToken !== settings.mobileAccessToken) mobileServer?.disconnectClients();
  const cloudSyncChanged = previous.cloudSyncEnabled !== settings.cloudSyncEnabled
    || previous.cloudSyncServerUrl !== settings.cloudSyncServerUrl
    || previous.cloudSyncAccountId !== settings.cloudSyncAccountId;
  if (cloudSyncChanged) {
    if (settings.cloudSyncEnabled) queueCloudSyncPush(0);
    else disableCloudSyncRuntime();
  }
  // 刚打开云同步时，桌面没选中的平台还没采过 Token 活动，先补齐再让防抖推送带上去。
  if (!previous.cloudSyncEnabled && settings.cloudSyncEnabled) {
    refreshAllForRemote().catch(() => {});
  }
  if (previous.language !== settings.language && settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.setTitle(tr('settingsTitle', { name: app.getName() }));
  }
  for (const id of OPTIONAL_PROVIDER_IDS) {
    const wasEnabled = Boolean(previous.providerSettings?.[id]?.enabled);
    const nowEnabled = Boolean(settings.providerSettings[id]?.enabled);
    if (nowEnabled && id === 'deepseek' && (previous.monthlyBudget !== settings.monthlyBudget || previous.budgetCurrency !== settings.budgetCurrency)) {
      applyBudget(id);
      if (previous.budgetCurrency !== settings.budgetCurrency) refreshExtraUsage(id).catch(() => {});
      else recordUsageSample(id);
    }
    if (nowEnabled && (!wasEnabled || previous.harnessDirs?.[id] !== settings.harnessDirs?.[id])) {
      if (!wasEnabled && hasCapability(id, 'serviceStatus')) refreshServiceStatus(id).catch(() => {});
      historyScanAt.delete(id);
      refreshProvider(id, { force: true }).catch(() => {});
    } else if (!nowEnabled && wasEnabled) {
      clearProviderState(id);
    }
  }
  updateTrayTitle();
  sendState();
  sendSettings();
  if (!previous.autoSwitchProvider && settings.autoSwitchProvider) {
    foregroundProviderTracker.clearManualOverride();
    setImmediate(applyForegroundProvider);
  }
  return getSettingsSnapshot();
}

function normalizeSettings(value) {
  const allowedLanguages = new Set(['zh-CN', 'en-US', 'ja-JP']);
  const providerSettings = normalizeProviderSettings(value);
  return {
    monthlyBudget: Math.max(0, toFiniteNumber(value?.monthlyBudget) || 0),
    budgetCurrency: value?.budgetCurrency === 'USD' ? 'USD' : 'CNY',
    harnessDirs: Object.fromEntries(HARNESS_IDS.map(id => [id, typeof value?.harnessDirs?.[id] === 'string' ? value.harnessDirs[id].trim() : ''])),
    language: allowedLanguages.has(value?.language) ? value.language : defaultSettings.language,
    openAtLogin: Boolean(value?.openAtLogin),
    autoHideWithMenuBar: value?.autoHideWithMenuBar === undefined
      ? defaultSettings.autoHideWithMenuBar
      : Boolean(value.autoHideWithMenuBar),
    autoSwitchProvider: value?.autoSwitchProvider === undefined
      ? defaultSettings.autoSwitchProvider
      : Boolean(value.autoSwitchProvider),
    notificationsEnabled: value?.notificationsEnabled === undefined
      ? defaultSettings.notificationsEnabled
      : Boolean(value.notificationsEnabled),
    alertThresholds: ALERT_THRESHOLD_PRESETS.includes(String(value?.alertThresholds))
      ? String(value.alertThresholds)
      : defaultSettings.alertThresholds,
    paceAlertsEnabled: value?.paceAlertsEnabled === undefined
      ? defaultSettings.paceAlertsEnabled
      : Boolean(value.paceAlertsEnabled),
    manualCredits: normalizeManualCredits(value?.manualCredits),
    creditExpiryAlerts: value?.creditExpiryAlerts === undefined
      ? defaultSettings.creditExpiryAlerts
      : Boolean(value.creditExpiryAlerts),
    weeklyResetReminder: value?.weeklyResetReminder === undefined
      ? defaultSettings.weeklyResetReminder
      : Boolean(value.weeklyResetReminder),
    updateCheckEnabled: value?.updateCheckEnabled === undefined
      ? defaultSettings.updateCheckEnabled
      : Boolean(value.updateCheckEnabled),
    priceAutoUpdate: value?.priceAutoUpdate === undefined
      ? defaultSettings.priceAutoUpdate
      : Boolean(value.priceAutoUpdate),
    webhookUrl: normalizeWebhookUrl(value?.webhookUrl),
    appearance: APPEARANCES.includes(value?.appearance) ? value.appearance : defaultSettings.appearance,
    hotkeyEnabled: value?.hotkeyEnabled === undefined
      ? defaultSettings.hotkeyEnabled
      : Boolean(value.hotkeyEnabled),
    mobileEnabled: value?.mobileEnabled === undefined
      ? defaultSettings.mobileEnabled
      : Boolean(value.mobileEnabled),
    mobileListenScope: MOBILE_LISTEN_SCOPES.includes(value?.mobileListenScope)
      ? value.mobileListenScope
      : defaultSettings.mobileListenScope,
    mobileAccessToken: /^[A-Za-z0-9_-]{24,128}$/.test(String(value?.mobileAccessToken || ''))
      ? String(value.mobileAccessToken)
      : defaultSettings.mobileAccessToken,
    cloudSyncEnabled: CLOUD_SYNC_AVAILABLE && Boolean(value?.cloudSyncEnabled),
    cloudSyncServerUrl: typeof value?.cloudSyncServerUrl === 'string'
      ? value.cloudSyncServerUrl.trim().slice(0, 2048)
      : defaultSettings.cloudSyncServerUrl,
    cloudSyncAccountId: /^[A-Za-z0-9_-]{20,64}$/.test(String(value?.cloudSyncAccountId || ''))
      ? String(value.cloudSyncAccountId)
      : '',
    provider: normalizeProviderId(value?.provider, providerSettings),
    providerSettings
  };
}

function clearProviderState(provider) {
  if (provider === 'claude') {
    state.claudeUsage = idleSlice();
    state.claudeRadar = idleSlice();
    state.claudeActivity = idleSlice();
    state.claudeStatus = idleSlice();
    return;
  }
  if (provider === 'antigravity') {
    state.antigravityUsage = idleSlice();
    state.antigravityActivity = idleSlice();
    return;
  }
  if (HARNESS_IDS.includes(provider)) for (const key of ['Usage', 'Activity', 'Status']) state[provider + key] = idleSlice();
}

function applySystemSettings() {
  if (!app.isPackaged || process.execPath.startsWith('/Volumes/')) return;
  app.setLoginItemSettings({
    openAtLogin: Boolean(settings.openAtLogin),
    openAsHidden: true
  });
}

let localDetection = {};
// 设置只展示面板已有的读取结果，不发送用量、原始错误、账号或历史。
function settingsReadings() {
  return Object.fromEntries(PROVIDER_IDS.map((id) => {
    const usage = sliceFor(state, id, 'usage');
    const activity = sliceFor(state, id, 'activity');
    const source = PROVIDER_BY_ID[id].capabilities.quota === 'none' ? activity : usage;
    let status = source?.status;
    if ((usage?.status === 'error' && usage.errorCode === 'no-api-key')
      || (id === 'deepseek' && usage?.status === 'ok' && usage.data?.localOnly)) status = 'missing-key';
    else if (usage?.status === 'error' && (CLAUDE_RECONNECT_CODES.has(usage.errorCode)
      || (id === 'codex' && usage.errorCode === 'http-401'))) status = 'signed-out';
    else if (activity?.status === 'error' || usage?.data?.heldAt) status = 'error';
    return [id, { status, fetchedAt: source?.fetchedAt }];
  }));
}

function getSettingsSnapshot() {
  const localAccessUrl = mobileRuntime.localBaseUrl
    ? createMobileAccessUrl(mobileRuntime.localBaseUrl)
    : null;
  const remoteAccessUrl = mobileRuntime.running && mobileRuntime.remoteBaseUrl && settings.mobileListenScope !== 'local'
    ? createMobileAccessUrl(mobileRuntime.remoteBaseUrl)
    : null;
  return {
    ...settings,
    providerReadings: settingsReadings(),
    // 密钥只在主进程里用：设置页只知道存没存，不拿明文。
    providerSettings: Object.fromEntries(Object.entries(settings.providerSettings || {}).map(([id, entry]) => [id, {
      enabled: Boolean(entry?.enabled),
      detected: localDetection[id] || {},
      apiKeyStored: Boolean(extraKeyStore.get(id) || entry?.apiKey)
    }])),
    priceTable: priceTableSnapshot(),
    update: updateSnapshot(),
    loginItemOpenAtLogin: app.getLoginItemSettings().openAtLogin,
    mobileRuntime: {
      ...mobileRuntime,
      localAccessUrl,
      remoteAccessUrl,
      preferredAccessUrl: remoteAccessUrl || localAccessUrl
    },
    cloudSyncAvailable: CLOUD_SYNC_AVAILABLE,
    cloudSyncRuntime: {
      ...cloudSyncRuntime,
      configured: Boolean(settings.cloudSyncServerUrl && settings.cloudSyncAccountId),
      serverUrl: settings.cloudSyncServerUrl || null,
      accountId: settings.cloudSyncAccountId || null
    }
  };
}

function sendSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('settings:update', getSettingsSnapshot());
  }
}

function createMobileAccessUrl(baseUrl) {
  if (!baseUrl || !settings.mobileAccessToken) return null;
  return `${String(baseUrl).replace(/\/+$/, '')}/mobile/?token=${encodeURIComponent(settings.mobileAccessToken)}`;
}

function getPreferredMobileAccessUrl(mode) {
  if (!mobileRuntime.running || mode === 'lan') return null;
  const remote = settings.mobileListenScope === 'tailscale' && mobileRuntime.remoteBaseUrl;
  return createMobileAccessUrl(mode === 'local' ? mobileRuntime.localBaseUrl : remote || (mode !== 'tailscale' && mobileRuntime.localBaseUrl));
}

let mobileServerScope = null;

async function syncMobileServer({ restart = false } = {}) {
  const scope = settings.mobileListenScope;
  if (mobileServer && (restart || mobileServerScope !== scope)) {
    await mobileServer.stop();
    mobileServer = null;
    mobileServerScope = null;
  }
  if (!settings.mobileEnabled) {
    if (mobileServer) await mobileServer.stop();
    routeGeneration++;
    mobileServer = mobileServerScope = null;
    mobileRuntime = {
      ...mobileRuntime,
      running: false,
      remoteBaseUrl: null, tailscaleState: 'stopped',
      port: null,
      localBaseUrl: null,
      error: null
    };
    sendSettings();
    return mobileRuntime;
  }

  if (!mobileServer) {
    mobileServer = createMobileServer({
      assetsDir: MOBILE_ASSETS_DIR,
      getAccessToken: () => settings.mobileAccessToken,
      getState: () => state,
      onRefresh: refreshAllForRemote,
      host: MOBILE_LOOPBACK_HOST,
      rejectProxied: scope === 'local',
      port: MOBILE_PORT
    });
    mobileServerScope = scope;
  }

  try {
    const address = await mobileServer.start();
    const activePort = typeof address === 'object' && address ? address.port : MOBILE_PORT;
    mobileRuntime = {
      ...mobileRuntime,
      running: true,
      port: activePort,
      localBaseUrl: `http://${MOBILE_LOOPBACK_HOST}:${activePort}`,
      error: null
    };
    refreshAllForRemote().catch(() => {});
  } catch (error) {
    mobileServer = mobileServerScope = null;
    mobileRuntime = {
      ...mobileRuntime,
      running: false,
      remoteBaseUrl: null, tailscaleState: 'stopped',
      port: null,
      localBaseUrl: null,
      error: error.code === 'EADDRINUSE'
        ? `端口 ${MOBILE_PORT} 已被其他程序占用`
        : error.message
    };
  }
  mobileRuntime.remoteBaseUrl = null;
  refreshMobileRoute();
  sendSettings();
  return mobileRuntime;
}

async function findTailscaleBinary() {
  try {
    const { stdout } = await execFileAsync('/usr/bin/which', ['tailscale'], { timeout: 3000 });
    const binary = stdout.trim();
    if (binary) return binary;
  } catch {
    // 继续检查常见安装位置。
  }

  const candidates = [
    '/opt/homebrew/bin/tailscale',
    '/usr/local/bin/tailscale',
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // 检查下一个候选位置。
    }
  }
  return null;
}

let routeGeneration = 0;

async function readMobileRoute(binary) {
  const run = async (args) => {
    const { stdout } = await execFileAsync(binary, args, { timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
    return JSON.parse(stdout);
  };
  const status = await run(['status', '--json']);
  if (status.BackendState !== 'Running' || status.Self?.Online === false) return { state: 'disconnected' };
  return mobileRoute(status, await run(['serve', 'status', '--json']) ?? {}, MOBILE_PORT);
}

async function refreshTailscaleRuntime() {
  const generation = ++routeGeneration;
  const binary = await findTailscaleBinary();
  let route = { state: !mobileRuntime.running ? 'stopped' : settings.mobileListenScope === 'local' ? 'local' : 'not-installed' };
  if (binary && settings.mobileListenScope !== 'local' && mobileRuntime.running) {
    try {
      route = await readMobileRoute(binary);
      if (route.url) {
        // 仅检查无密钥的健康端点，避免把错误地址写进二维码。
        const response = await net.fetch(route.url + '/health', {
          credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)
        });
        const health = response.ok && await response.json();
        if (!health?.ok || health.service !== 'Glaudex Mobile') route = { state: 'unreachable' };
      }
    } catch {
      route = { state: route.url ? 'unreachable' : 'error' };
    }
  }
  if (generation === routeGeneration) {
    mobileRuntime = { ...mobileRuntime, remoteBaseUrl: route.url || null,
      tailscaleInstalled: Boolean(binary), tailscaleState: route.state };
  }
  return mobileRuntime;
}

function refreshMobileRoute() {
  if (settings.mobileEnabled) refreshTailscaleRuntime().then(sendSettings).catch(() => {});
}

async function configureTailscaleServe() {
  if (!settings.mobileEnabled || !mobileRuntime.running || settings.mobileListenScope === 'local') {
    return { ok: false, error: '请先启用手机联动' };
  }
  const binary = await findTailscaleBinary();
  if (!binary) {
    shell.openExternal(TAILSCALE_DOWNLOAD_URL);
    return { ok: false, error: 'Tailscale 尚未安装', openedDownload: true };
  }

  try {
    const route = await readMobileRoute(binary);
    if (route.freePort) {
      await execFileAsync(
        binary,
        ['serve', '--bg', '--yes', `--https=${route.freePort}`, `http://${MOBILE_LOOPBACK_HOST}:${MOBILE_PORT}`],
        { timeout: 30_000 }
      );
    }
    await refreshTailscaleRuntime();
    sendSettings();
    return {
      ok: mobileRuntime.tailscaleState === 'ready',
      settings: getSettingsSnapshot(),
      error: mobileRuntime.tailscaleState === 'ready' ? null : 'Tailscale Serve 尚未就绪'
    };
  } catch (error) {
    const output = [error.stdout, error.stderr, error.message].filter(Boolean).join('\n');
    const consentUrl = output.match(/https:\/\/login\.tailscale\.com\/[^\s]+/)?.[0]?.replace(/[.,);]+$/, '');
    routeGeneration++;
    if (consentUrl) shell.openExternal(consentUrl);
    mobileRuntime = {
      ...mobileRuntime,
      tailscaleInstalled: true,
      tailscaleState: consentUrl ? 'needs-consent' : 'error',
      remoteBaseUrl: null
    };
    sendSettings();
    return { ok: false, settings: getSettingsSnapshot(), openedConsent: Boolean(consentUrl) };
  }
}

function createMobileQrDataUrl(mode) {
  const accessUrl = getPreferredMobileAccessUrl(mode);
  if (accessUrl && accessUrl === createMobileAccessUrl(mobileRuntime.localBaseUrl)) return null;
  if (!accessUrl) return null;
  const qr = qrcode(0, 'M');
  qr.addData(accessUrl);
  qr.make();
  return qr.createDataURL(5, 4);
}

function cloudSyncErrorMessage(error) {
  const code = String(error?.message || error || 'sync_failed');
  const known = {
    invalid_server_url: '同步服务器地址无效',
    insecure_server_url: '同步服务器必须使用 HTTPS',
    keychain_missing: '同步密钥在钥匙串中不存在',
    unauthorized: '同步凭证已失效，请重置配对',
    snapshot_not_found: '云端尚无同步数据',
    stale_snapshot: '云端已有更新的数据',
    request_timeout: '连接同步服务器超时'
  };
  if (known[code]) return known[code];
  if (/^http_\d+$/.test(code)) return `同步服务器请求失败（${code.slice(5)}）`;
  return code;
}

function disableCloudSyncRuntime() {
  if (cloudSyncPushTimer) clearTimeout(cloudSyncPushTimer);
  cloudSyncPushTimer = null;
  cloudSyncPushPending = false;
  lastCloudSyncSignature = null;
  lastCloudSyncUploadAt = 0;
  cloudSyncRuntime = {
    ...cloudSyncRuntime,
    status: 'disabled',
    error: null
  };
}

async function readCloudSyncSecret(accountId) {
  if (!accountId) throw new Error('keychain_missing');
  if (cloudSyncSecretCache?.accountId === accountId) return cloudSyncSecretCache.secret;
  try {
    const { stdout } = await execFileAsync('/usr/bin/security', [
      'find-generic-password',
      '-s', CLOUD_SYNC_KEYCHAIN_SERVICE,
      '-a', accountId,
      '-w'
    ], { timeout: 5000, maxBuffer: 1024 * 1024 });
    const secret = stdout.trim();
    validateCloudSyncCredentials({ accountId, secret });
    cloudSyncSecretCache = { accountId, secret };
    return secret;
  } catch {
    throw new Error('keychain_missing');
  }
}

async function writeCloudSyncSecret(credentials) {
  validateCloudSyncCredentials(credentials);
  await writeKeychainSecret(CLOUD_SYNC_KEYCHAIN_SERVICE, credentials.accountId, credentials.secret);
  cloudSyncSecretCache = {
    accountId: credentials.accountId,
    secret: credentials.secret
  };
}

async function deleteCloudSyncSecret(accountId) {
  if (!accountId) return;
  try {
    await execFileAsync('/usr/bin/security', [
      'delete-generic-password',
      '-s', CLOUD_SYNC_KEYCHAIN_SERVICE,
      '-a', accountId
    ], { timeout: 5000, maxBuffer: 1024 * 1024 });
  } catch {
    // The key may already be gone; resetting should still continue.
  }
  if (cloudSyncSecretCache?.accountId === accountId) cloudSyncSecretCache = null;
}

async function getCloudSyncCredentials() {
  const accountId = settings.cloudSyncAccountId;
  const secret = await readCloudSyncSecret(accountId);
  return validateCloudSyncCredentials({ accountId, secret });
}

async function createAndStoreCloudSyncCredentials() {
  const credentials = createCloudSyncCredentials();
  await writeCloudSyncSecret(credentials);
  return credentials;
}

async function cloudSyncFetch(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await net.fetch(url, { ...options, credentials: 'omit', signal: controller.signal });
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('request_timeout');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function cloudSyncSnapshotUrl(serverUrl, accountId) {
  return `${normalizeCloudSyncServerUrl(serverUrl)}/v1/snapshots/${encodeURIComponent(accountId)}`;
}

async function uploadCloudSyncSnapshot({ force = false } = {}) {
  if (!settings.cloudSyncEnabled) return null;
  if (cloudSyncInFlight) {
    if (force) {
      // 改地址、重置配对要按新的地址和密钥重传；在途那次可能还是旧账号、旧地址，不能拿它充数。
      await cloudSyncInFlight.catch(() => null);
      return uploadCloudSyncSnapshot({ force: true });
    }
    cloudSyncPushPending = true;
    return cloudSyncInFlight;
  }
  const payload = createMobilePayload(state);
  const signature = mobilePayloadSignature(payload);
  if (
    !force
    && signature === lastCloudSyncSignature
    && cloudSyncRuntime.status === 'ready'
    && Date.now() - lastCloudSyncUploadAt < CLOUD_SYNC_HEARTBEAT_MS - 5_000
  ) {
    return null;
  }
  cloudSyncInFlight = (async () => {
    cloudSyncRuntime = {
      ...cloudSyncRuntime,
      status: 'syncing',
      lastAttemptAt: Date.now(),
      error: null
    };
    sendSettings();
    try {
      const serverUrl = normalizeCloudSyncServerUrl(settings.cloudSyncServerUrl);
      const credentials = await getCloudSyncCredentials();
      payload.sync = {
        source: 'mac',
        generatedAt: Date.now(),
        heartbeatMs: CLOUD_SYNC_HEARTBEAT_MS
      };
      // 第 09 项：加密、编码后的整份请求体超过云端上限（1 MiB）时，先把每天排名靠后的型号折叠再试，
      // 折叠的部分在手机上显示为「其他型号（已折叠）」，不会算成未知型号。还放不下就照常报错。
      let envelope = await encryptCloudSyncPayload(payload, credentials, payload.sync.generatedAt);
      for (const keep of [12, 6, 3]) {
        if (Buffer.byteLength(JSON.stringify(envelope)) <= CLOUD_SYNC_MAX_BODY_BYTES) break;
        const folded = foldPayloadModels(payload, keep);
        envelope = await encryptCloudSyncPayload(folded, credentials, payload.sync.generatedAt);
      }
      const { authToken } = await deriveCloudSyncMaterial(credentials);
      const response = await cloudSyncFetch(cloudSyncSnapshotUrl(serverUrl, credentials.accountId), {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(envelope)
      });
      if (!response.ok) {
        let code = `http_${response.status}`;
        try {
          code = (await response.json()).error || code;
        } catch {
          // Keep the HTTP fallback code.
        }
        throw new Error(code);
      }
      lastCloudSyncSignature = signature;
      lastCloudSyncUploadAt = Date.now();
      cloudSyncRuntime = {
        status: 'ready',
        lastSyncedAt: envelope.updatedAt,
        lastAttemptAt: Date.now(),
        error: null
      };
      return envelope;
    } catch (error) {
      cloudSyncRuntime = {
        ...cloudSyncRuntime,
        status: 'error',
        lastAttemptAt: Date.now(),
        error: cloudSyncErrorMessage(error)
      };
      if (force) throw error;
      return null;
    } finally {
      sendSettings();
    }
  })();
  try {
    return await cloudSyncInFlight;
  } finally {
    cloudSyncInFlight = null;
    if (cloudSyncPushPending) {
      cloudSyncPushPending = false;
      queueCloudSyncPush(CLOUD_SYNC_PUSH_DELAY_MS);
    }
  }
}

function queueCloudSyncPush(delay = CLOUD_SYNC_PUSH_DELAY_MS) {
  if (!settings.cloudSyncEnabled) return;
  if (cloudSyncPushTimer) clearTimeout(cloudSyncPushTimer);
  cloudSyncPushTimer = setTimeout(() => {
    cloudSyncPushTimer = null;
    uploadCloudSyncSnapshot().catch(() => {});
  }, delay);
  cloudSyncPushTimer.unref?.();
}

async function configureCloudSync({ enabled, serverUrl } = {}) {
  if (!enabled) {
    await saveSettings({ cloudSyncEnabled: false });
    return getSettingsSnapshot();
  }
  const normalizedServerUrl = normalizeCloudSyncServerUrl(serverUrl || settings.cloudSyncServerUrl);
  let credentials;
  try {
    credentials = await getCloudSyncCredentials();
  } catch {
    credentials = await createAndStoreCloudSyncCredentials();
  }
  await saveSettings({
    cloudSyncEnabled: true,
    cloudSyncServerUrl: normalizedServerUrl,
    cloudSyncAccountId: credentials.accountId
  });
  await uploadCloudSyncSnapshot({ force: true });
  return getSettingsSnapshot();
}

async function getCloudSyncPairingInfo() {
  if (!settings.cloudSyncEnabled) return null;
  const credentials = await getCloudSyncCredentials();
  const pairingUrl = createCloudSyncPairingUrl(settings.cloudSyncServerUrl, credentials);
  return {
    pairingUrl,
    recoveryCode: createCloudSyncRecoveryCode(credentials),
    accountId: credentials.accountId
  };
}

async function createCloudSyncQrDataUrl() {
  try {
    const info = await getCloudSyncPairingInfo();
    if (!info) return null;
    const qr = qrcode(0, 'M');
    qr.addData(info.pairingUrl);
    qr.make();
    return qr.createDataURL(5, 4);
  } catch {
    return null;
  }
}

async function deleteCloudSnapshot(credentials, serverUrl) {
  if (!credentials || !serverUrl) return;
  try {
    const { authToken } = await deriveCloudSyncMaterial(credentials);
    await cloudSyncFetch(cloudSyncSnapshotUrl(serverUrl, credentials.accountId), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
  } catch {
    // Rotation must work even when the old server is unavailable.
  }
}

async function resetCloudSyncPairing() {
  let previousCredentials = null;
  try {
    previousCredentials = await getCloudSyncCredentials();
  } catch {
    // A missing old key is one of the reasons to reset.
  }
  // 先等在途的上传结束：它若晚于 DELETE 到达，会把旧快照写回旧账号，已撤销的手机还能读到。
  await cloudSyncInFlight?.catch(() => null);
  await deleteCloudSnapshot(previousCredentials, settings.cloudSyncServerUrl);
  await deleteCloudSyncSecret(settings.cloudSyncAccountId);
  const credentials = await createAndStoreCloudSyncCredentials();
  await saveSettings({ cloudSyncAccountId: credentials.accountId });
  await uploadCloudSyncSnapshot({ force: true });
  return getSettingsSnapshot();
}

async function getCodexRequestHeaders() {
  let raw;
  try {
    raw = await fs.readFile(AUTH_PATH, 'utf8');
  } catch {
    throw new Error(tr('errCodexAuthMissing'));
  }

  let auth;
  try {
    auth = JSON.parse(raw);
  } catch {
    throw new Error(tr('errCodexAuthInvalid'));
  }

  const token = auth?.tokens?.access_token;
  if (!token) throw new Error(tr('errCodexAuthNoToken'));
  return {
    Authorization: `Bearer ${token}`,
    ...(auth.tokens.account_id ? { 'ChatGPT-Account-Id': auth.tokens.account_id } : {})
  };
}

async function fetchJson(url, options = {}) {
  const { requestTimeoutMs = REQUEST_TIMEOUT_MS, allowNotModified = false, onResponse, ...requestOptions } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    // Chromium 的网络栈读取 macOS 系统代理；Node fetch 会绕过它，直连被拦域名。
    const response = await net.fetch(url, {
      ...requestOptions,
      credentials: 'omit',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': `Glaudex/${app.getVersion()}`,
        ...(options.headers || {})
      }
    });
    onResponse?.(response);
    // 只有调用方带了 If-None-Match 才会收到 304，这时返回 null，由调用方沿用上次的内容。
    if (allowNotModified && response.status === 304) return null;
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      error.status = response.status;
      error.url = url;
      const retryAfter = response.headers.get('retry-after');
      if (retryAfter) error.retryAfterMs = /^\d+(?:\.\d+)?$/.test(retryAfter)
        ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - Date.now());
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch {
      const error = new Error(tr('errInvalidJsonResponse'));
      error.code = 'invalid-json-response';
      throw error;
    }
  } finally {
    clearTimeout(timer);
  }
}

function requestErrorMessage(error, provider) {
  if (error?.status === 401) return tr('errExpired', { provider });
  const detail = `${error?.code || ''} ${error?.message || ''} ${error?.cause?.code || ''}`;
  if (error?.name === 'AbortError' || /TIMED?_?OUT|TIMEOUT/i.test(detail)) return tr('errTimeout', { provider });
  if (/ERR_(PROXY|TUNNEL)/i.test(detail)) return tr('errSystemProxy');
  if (/fetch failed|ERR_(NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|CONNECTION|NETWORK)/i.test(detail)) return tr('errNetwork', { provider });
  if (error?.status) return tr('errHttp', { status: error.status });
  return error?.message || tr('errFetch', { provider });
}

// 独立的日报可能比共享额度晚到。先更新额度，日报就绪后再刷新活动，不阻塞刷新与提醒。
const readCodexReport = createReportReader((query, headers) =>
  fetchJson(`${CODEX_USAGE_URL}/daily-token-usage-breakdown?${query}`, { headers, cache: 'no-store' }));
let codexReport = null;

function codexIdentity(headers, raw = {}) {
  let claims;
  try { claims = JSON.parse(Buffer.from(headers.Authorization.split('.')[1], 'base64url'))['https://api.openai.com/auth']; } catch {}
  const accountId = raw.account_id || headers['ChatGPT-Account-Id'] || claims?.chatgpt_account_id;
  const userId = claims?.chatgpt_user_id;
  return { accountId, userId, account: accountKey(accountId, userId || stableUser(headers.Authorization)) };
}

function requestCodexReport(raw, headers) {
  const identity = codexIdentity(headers, raw);
  const { account } = identity;
  if (!account) return;
  selectSampleAccount('codex', account);
  const request = readCodexReport(account, headers);
  if (codexReport?.request === request) return;
  const previous = codexReport?.account === account ? codexReport : null;
  const report = { ...identity, authKey: codexIdentity(headers).account, request, days: previous?.days };
  codexReport = report;
  request.then(async days => {
    if (codexReport !== report) return;
    report.stale = days == null;
    report.days = days ?? previous?.days;
    await refreshJobs.get('codex-activity');
    if (codexReport === report) await refreshTokenActivity();
  }).catch(() => {});
}

function refreshUsage() {
  return refreshStateSlice('codex-usage', 'usage', async () => {
    const headers = await getCodexRequestHeaders();
    const [usage, resetCredits] = await Promise.all([
      fetchJson(CODEX_USAGE_URL, { headers }),
      fetchJson(RESET_CREDITS_URL, { headers })
        .catch((error) => ({ error: requestErrorMessage(error, 'Codex') }))
    ]);
    // 上一次的值只在同一个账号里沿用。
    const { account } = codexIdentity(headers);
    const normalized = normalizeUsage(usage, resetCredits, account && account === usageAccounts.codex ? state.usage?.data : null);
    usageAccounts.codex = account;
    requestCodexReport(usage, headers);
    return normalized;
  }, {
    formatError: (error) => requestErrorMessage(error, 'Codex'),
    onSettled: () => {
      recordUsageSample('codex');
      syncActivityWindows('codex');
      updateTrayTitle();
      scheduleResetRefresh();
    }
  });
}

function normalizeUsage(raw, resetCredits, previous = null) {
  return normalizeCodexUsage(raw, resetCredits, previous, { invalidMessage: tr('errUsageResponseInvalid') });
}

const readCodexFourResults = createCodexFourReader(fetchJson);

function refreshRadar() {
  return refreshStateSlice('codex-radar', 'radar', async () => {
    const previous = state.radar.data;
    // 旧 current.json 仅保留额度参考；IQ 改读原站首页的四题众测正式分榜
    // （原来的 RadarBench 打分接口 2026-11 起在原站自己的页面上也是 502）。
    const quotaRead = fetchJson(RADAR_URL, { headers: { Referer: RADAR_HOME } })
      .then((raw) => raw?.model_iq?.quota_radar).catch(() => null);
    const modelIq = await readCodexFourResults();
    const normalized = {
      sourceUrl: RADAR_HOME, monitoredAt: modelIq.updatedAt,
      modelIq: { ...modelIq, items: mergeCatalogItems(modelIq.items, codexModelCatalog) },
      quotaRadar: previous?.quotaRadar || { updatedAt: null, rows: [] }
    };
    const quota = await quotaRead;
    if (Array.isArray(quota?.rows)) normalized.quotaRadar = { updatedAt: quota.updated_at || null, rows: quota.rows };
    await cacheRadarData('codex', normalized);
    return normalized;
  }, {
    formatError: (error) => error?.code === 'radar-format-changed'
      ? tr('errRadarFormatChanged')
      : requestErrorMessage(error, 'Codex Radar')
  });
}

// 仅保存公开雷达快照；短暂断网或上游停供时保留最后一次有效测评，不包含登录凭据。
const radarCache = {};
let radarCacheWrite = Promise.resolve();

function cacheRadarData(provider, data) {
  radarCache[provider] = { data, fetchedAt: Date.now() };
  const serialized = JSON.stringify({ version: 1, providers: radarCache });
  radarCacheWrite = radarCacheWrite.then(() => writeFileAtomic(RADAR_CACHE_PATH, serialized)).catch(() => {});
  return radarCacheWrite;
}

async function loadRadarCache() {
  try {
    const cached = JSON.parse(await fs.readFile(RADAR_CACHE_PATH, 'utf8'));
    if (cached.version !== 1) return;
    for (const [provider, key] of [['codex', 'radar'], ['claude', 'claudeRadar']]) {
      const snapshot = cached.providers?.[provider];
      const items = provider === 'codex' ? snapshot?.data?.modelIq?.items : snapshot?.data?.items;
      if (!Array.isArray(items) || !items.some((item) => !item.catalogOnly && finiteNumber(item.score) !== null)) continue;
      radarCache[provider] = snapshot;
      state[key] = { ...state[key], ...snapshot, status: 'refreshing', error: null };
      if (provider === 'codex') state[key].data.modelIq.items = mergeCatalogItems(items, codexModelCatalog);
    }
  } catch {
    // 首次启动或缓存损坏时使用在线源，不影响其他数据源刷新。
  }
}

function refreshTokenActivity() {
  return refreshStateSlice('codex-activity', 'tokenActivity', readTokenActivity, {
    formatError: (error) => requestErrorMessage(error, 'Codex')
  });
}

async function readTokenActivity() {
  return readCodexLocalActivity();
}

async function readCodexLocalActivity() {
  const entries = await collectCodexEntries();
  const activity = await attachHistory('codex', buildLocalActivity(entries, 'codex_local', state.usage?.data), entries);
  await attachChatWork(activity, entries);
  activity.windows = buildWindowsWithAttribution(entries, state.usage?.data, 'codex');
  return attachRecap('codex', activity, entries, state.usage?.data);
}

async function readLocalJson(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
}

async function attachChatWork(activity, entries) {
  const headers = await getCodexRequestHeaders().catch(async () => {
    const tokens = (await readLocalJson(AUTH_PATH))?.tokens;
    return tokens?.account_id ? { 'ChatGPT-Account-Id': tokens.account_id, Authorization: tokens.id_token || '' } : null;
  });
  if (!headers) return;
  const identity = codexIdentity(headers);
  if (codexReport && codexReport.authKey !== identity.account) codexReport = null;
  const report = codexReport || identity;
  const { account, accountId, userId } = report;
  if (!account) return;
  selectSampleAccount('codex', account);
  const now = Date.now();
  const dir = app.getPath('userData');
  const chatFile = path.join(dir, `chat-activity-${account}.json`);
  const file = path.join(dir, `codex-chat-work-${account}.json`);
  const [old, saved] = await Promise.all([readLocalJson(chatFile), readLocalJson(file)]);
  const events = readChatActivity(path.join(os.homedir(), '.codex/sqlite/codex.db'), chatSince(now), { accountId, userId, nowMs: now });
  const chat = mergeChatActivity(old, events, now);
  activity.chatDays = chat.counts;
  if (events && JSON.stringify(old) !== JSON.stringify(chat.store)) {
    await writeFileAtomic(chatFile, JSON.stringify(chat.store)).catch(() => {});
  }
  const days = report.days || {};
  const cutoff = activityWindowStartTs();
  const recent = estimateChatWork(days, entries, entryCostUsd, cutoff, now, usageHistory.codex, events?.filter(event => !event.bulk));
  const view = new Date(now);
  view.setDate(view.getDate() - (HISTORY_VIEW_DAYS - 1));
  const fromDay = formatLocalIsoDate(view);
  const prior = saved?.version === 2 ? saved.days || {} : {};
  const estimates = updateEstimates(prior, recent, days, fromDay, formatLocalIsoDate(new Date(now)));
  if (saved?.version !== 2 || JSON.stringify(estimates) !== JSON.stringify(prior)) {
    await writeFileAtomic(file, JSON.stringify({ version: 2, days: estimates })).catch(() => {});
  }
  if (!Object.keys(estimates).length) return;
  const split = formatLocalIsoDate(new Date(cutoff));
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  activity.days = mergeChatWorkDays(activity.days, estimates, split, formatLocalIsoDate(tomorrow));
  activity.history.days = mergeChatWorkDays(activity.history.days, estimates, fromDay, split);
  attachModelColors(activity, { days: {} }, activity.history.days);
}

// 周报（第 27 条）和单日明细里的 5 小时窗口（第 28 条）：会话记录来自本机日志，额度最低点和窗口来自额度采样。
// fiveHourUnlimited 让单日明细在 GPT 不限 5 小时额度时写「不限」，和 Claude 那一行同样高。
function attachRecap(provider, activity, entries, usage) {
  const samples = usageHistory[provider] || [];
  const since = activityWindowStartTs();
  const durationMs = pace.windowDurationMs('five', provider) || undefined;
  activity.weeklyReport = buildWeeklyReport(entries, { now: Date.now(), costOf: entryCostUsd, createProjectResolver, samples, mergedDays: activity.days, chatDays: activity.chatDays });
  let windows = fiveHourWindows(samples, { since, durationMs });
  // Antigravity 付费档的 Claude/GPT 5 小时窗口存在 sample.ex['... · 5h'] 里：
  // 一并还原出来，单日按小时直方图下方也能看到 Claude/GPT 的 5 小时额度峰值。
  if (provider === 'antigravity') {
    const extraKeys = new Set();
    for (const sample of samples) {
      for (const key of Object.keys(sample?.ex || {})) {
        if (/·\s*5h$/.test(key)) extraKeys.add(key);
      }
    }
    // 两组的窗口会同时出现：每个窗口标上分组名（另组的另标 alt，界面换一种颜色），文字里写清是哪一组。
    if (extraKeys.size) {
      const mainGroup = antigravityGroupLabel(usage?.primaryWindow?.group);
      windows = windows.map((item) => (mainGroup ? { ...item, group: mainGroup } : item));
    }
    for (const key of extraKeys) {
      const projected = samples
        .filter((sample) => Number.isFinite(Number(sample?.ex?.[key])) && Number(sample?.exr?.[key]) > 0)
        .map((sample) => ({ t: sample.t, five: sample.ex[key], fiveReset: sample.exr[key] }));
      if (projected.length) {
        const group = antigravityGroupLabel(key.replace(/\s*·\s*5h$/, ''));
        windows = windows.concat(fiveHourWindows(projected, { since, durationMs }).map((item) => ({ ...item, group, alt: true })));
      }
    }
    windows.sort((a, b) => a.startAt - b.startAt || b.peak - a.peak);
  }
  activity.fiveHourWindows = windows;
  activity.fiveHourUnlimited = Boolean(usage?.fiveHourUnlimited);
  return activity;
}

function normalizeRadar(raw) {
  const modelIq = raw?.model_iq || {};
  const comparisons = modelIq.comparisons || {};
  const items = [];
  const seenModels = new Set();

  if (modelIq.latest) {
    appendIqItem(items, seenModels, null, modelIq.latest, modelIq.recent_days);
  }

  Object.values(comparisons).forEach((value) => {
    if (value?.latest) appendIqItem(items, seenModels, value.label, value.latest, value.recent_days);
  });
  if (raw !== null && !items.length) throw new Error(tr('errRadarNoMetrics'));

  return {
    monitoredAt: raw?.monitored_at || null,
    modelIq: {
      latestDate: modelIq.latest?.date || null,
      updatedAt: modelIq.latest?.updated_at || modelIq.updated_at || null,
      items: mergeCatalogItems(items, codexModelCatalog)
    },
    quotaRadar: {
      updatedAt: modelIq.quota_radar?.updated_at || null,
      rows: Array.isArray(modelIq.quota_radar?.rows) ? modelIq.quota_radar.rows : []
    },
    sourceUrl: raw?.links?.html || RADAR_HOME
  };
}

async function refreshModelCatalog() {
  try {
    const cached = JSON.parse(await fs.readFile(MODEL_CATALOG_PATH, 'utf8'));
    const next = readModelCatalog(cached);
    if (JSON.stringify(next) === JSON.stringify(codexModelCatalog)) return;
    codexModelCatalog = next;
    if (state.radar.data?.modelIq) {
      state.radar.data.modelIq.items = mergeCatalogItems(state.radar.data.modelIq.items || [], codexModelCatalog);
      sendState();
    }
  } catch {
    // Codex 缓存暂不可读或正在替换时保留已知目录，下次自动重试。
  }
}

function appendIqItem(items, seenModels, label, latest, recentDays = []) {
  const identity = normalizeIqIdentity(label, latest);
  const identityKey = `${identity.modelLabel.toLowerCase()}|${identity.reasoningEffort.toLowerCase()}`;
  if (seenModels.has(identityKey)) return;
  seenModels.add(identityKey);
  const sampleSeries = normalizeIqSampleSeries(recentDays, latest);
  const validTasks = Number(latest.valid_tasks ?? latest.tasks);
  const averageCostUsd = finiteNumber(latest.average_cost_usd)
    ?? (finiteNumber(latest.cost_usd) !== null && Number.isFinite(validTasks) && validTasks > 0
      ? Number(latest.cost_usd) / validTasks
      : null);
  const averageTaskSeconds = finiteNumber(latest.average_task_seconds)
    ?? (finiteNumber(latest.wall_seconds) !== null && Number.isFinite(validTasks) && validTasks > 0
      ? Number(latest.wall_seconds) / validTasks
      : null);
  items.push({
    label: identity.label,
    modelLabel: identity.modelLabel,
    reasoningEffort: identity.reasoningEffort,
    score: latest.score,
    status: latest.status,
    passed: latest.passed,
    tasks: latest.tasks,
    costUsd: latest.cost_usd,
    wallTimeHuman: latest.wall_time_human,
    averageCostUsd,
    averageTaskSeconds,
    averageTaskTimeHuman: latest.average_task_time_human || null,
    sampleCount24h: sampleSeries.length || finiteNumber(latest.sample_count_24h),
    recentScores: sampleSeries
  });
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeIqSampleSeries(recentDays, latest) {
  const samples = Array.isArray(recentDays) ? recentDays : [];
  const latestDate = Date.parse(String(latest?.date || ''));
  const anchor = Number.isFinite(latestDate) ? latestDate : Date.now();
  const start = anchor - 24 * 60 * 60 * 1000;
  const byDate = new Map();

  [...samples, latest].forEach((sample) => {
    const score = finiteNumber(sample?.score);
    const date = Date.parse(String(sample?.date || ''));
    if (score === null || !Number.isFinite(date) || date < start || date > anchor + 60 * 60 * 1000) return;
    byDate.set(date, { date, score });
  });

  return [...byDate.values()].sort((left, right) => left.date - right.date);
}

function normalizeIqIdentity(label, latest) {
  const reasoningEffort = String(latest?.reasoning_effort || '').trim().toLowerCase();
  const modelLabel = formatIqModelName(latest?.model, label, reasoningEffort);
  return {
    modelLabel,
    reasoningEffort,
    label: [modelLabel, reasoningEffort].filter(Boolean).join(' ')
  };
}

function formatIqModelName(model, fallbackLabel, reasoningEffort) {
  const rawModel = String(model || '').trim();
  const modelMatch = rawModel.match(/^(gpt-\d+(?:\.\d+)*)(?:-(.+))?$/i);
  if (modelMatch) {
    const family = modelMatch[1].replace(/^gpt/i, 'GPT');
    const variant = String(modelMatch[2] || '')
      .split('-')
      .filter(Boolean)
      .map(titleCaseModelPart)
      .join(' ');
    return [family, variant].filter(Boolean).join(' ');
  }

  const fallback = String(fallbackLabel || rawModel || 'Model').trim();
  if (!reasoningEffort) return fallback;
  return fallback.replace(new RegExp(`\\s+${escapeRegex(reasoningEffort)}$`, 'i'), '').trim();
}

function titleCaseModelPart(value) {
  return value ? `${value.charAt(0).toUpperCase()}${value.slice(1).toLowerCase()}` : '';
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let claudeCredentialCache = null;
let claudeCredentialIssue = null;
let claudeCredentialRefreshError = null;

async function getClaudeCredentials({ force = false, excludeSource = null, excludeAccessToken = null } = {}) {
  if (!force && claudeCredentialCache && (!claudeCredentialCache.expiresAt || claudeCredentialCache.expiresAt - Date.now() > 60_000)) {
    claudeCredentialIssue = null;
    return claudeCredentialCache;
  }
  if (force) {
    claudeCredentialIssue = null;
    claudeCredentialRefreshError = null;
  }

  const sources = [
    { id: 'file', read: readClaudeCredentialsFile, write: writeClaudeCredentialsFile },
    { id: 'keychain', read: readClaudeCredentialsKeychain, write: writeClaudeCredentialsKeychain }
  ];

  for (const source of sources) {
    if (source.id === excludeSource) continue;
    let oauth;
    try {
      oauth = await source.read();
    } catch {
      continue;
    }
    if (!oauth?.accessToken || oauth.accessToken === excludeAccessToken) continue;

    let credentials = {
      accessToken: oauth.accessToken,
      refreshToken: oauth.refreshToken || null,
      expiresAt: Number(oauth.expiresAt) || null,
      subscriptionType: oauth.subscriptionType || null,
      source: source.id,
      raw: oauth,
      persist: source.write
    };

    const expiringSoon = credentials.expiresAt && credentials.expiresAt - Date.now() < 60_000;
    if (expiringSoon) {
      // 刷新令牌也过期时不必再打一次注定失败的请求，直接提示重新登录。
      if (!credentials.refreshToken || isRefreshTokenExpired(oauth)) {
        claudeCredentialIssue = 'expired';
        continue;
      }
      try {
        credentials = await refreshClaudeCredentials(credentials);
      } catch (error) {
        // 凭据确实存在，但已经过期且无法刷新；不要再误报成“未安装/未登录 CLI”。
        if ([400, 401].includes(error.status)) claudeCredentialIssue = 'expired';
        else claudeCredentialRefreshError = error;
        continue;
      }
    }

    claudeCredentialCache = credentials;
    claudeCredentialIssue = null;
    return credentials;
  }

  return null;
}

async function refreshClaudeCredentials(credentials) {
  if (!credentials?.refreshToken) return null;
  const refreshed = await refreshClaudeOAuth(credentials.refreshToken);
  const raw = mergeRefreshedOAuth(credentials.raw, refreshed);
  const next = { ...credentials, ...refreshed, raw };
  claudeCredentialCache = next;
  await credentials.persist?.(raw).catch(() => {});
  return next;
}

async function refreshClaudeOAuth(refreshToken) {
  const raw = await fetchJson(CLAUDE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: CLAUDE_OAUTH_CLIENT_ID
    })
  });
  if (!raw?.access_token) throw new Error(tr('errClaudeRefreshFailed'));
  const refreshed = {
    accessToken: raw.access_token,
    refreshToken: raw.refresh_token || refreshToken,
    expiresAt: Date.now() + (Number(raw.expires_in) || 3600) * 1000
  };
  const refreshTtl = Number(raw.refresh_token_expires_in);
  if (Number.isFinite(refreshTtl) && refreshTtl > 0) refreshed.refreshTokenExpiresAt = Date.now() + refreshTtl * 1000;
  return refreshed;
}

async function readClaudeCredentialsFile() {
  const raw = await fs.readFile(CLAUDE_CREDS_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  return parsed?.claudeAiOauth || parsed;
}

async function writeClaudeCredentialsFile(oauth) {
  let container = {};
  try {
    container = JSON.parse(await fs.readFile(CLAUDE_CREDS_PATH, 'utf8'));
  } catch {
    container = {};
  }
  if (container && typeof container === 'object' && container.claudeAiOauth) {
    container.claudeAiOauth = { ...container.claudeAiOauth, ...oauth };
  } else {
    container = { ...container, ...oauth };
  }
  await writeFileAtomic(CLAUDE_CREDS_PATH, JSON.stringify(container));
}

async function claudeKeychainItem() {
  const run = (...args) => execFileAsync('/usr/bin/security',
    ['find-generic-password', '-s', CLAUDE_KEYCHAIN_SERVICE, ...args], { timeout: 5000 });
  const metadata = await run();
  const account = /"acct"<blob>="([^"]+)"/.exec(metadata.stdout + metadata.stderr)?.[1];
  if (!account) throw new Error('Missing Claude account');
  const { stdout } = await run('-a', account, '-w');
  return { account, container: JSON.parse(stdout.trim()) };
}

async function readClaudeCredentialsKeychain() {
  if (process.platform !== 'darwin') return null;
  const { container } = await claudeKeychainItem();
  return container?.claudeAiOauth || container;
}

async function writeClaudeCredentialsKeychain(oauth) {
  if (process.platform !== 'darwin') return;
  const { account, container } = await claudeKeychainItem();
  const payload = container.claudeAiOauth
    ? { ...container, claudeAiOauth: { ...container.claudeAiOauth, ...oauth } }
    : { ...container, ...oauth };
  await writeKeychainSecret(CLAUDE_KEYCHAIN_SERVICE, account, JSON.stringify(payload));
}

function refreshClaudeUsage() {
  return refreshStateSlice('claude-usage', 'claudeUsage', readClaudeUsage, {
    formatError: claudeUsageErrorMessage,
    onSettled: () => {
      recordUsageSample('claude');
      syncActivityWindows('claude');
      updateTrayTitle();
      syncClaudeReconnectWatch();
      scheduleResetRefresh();
      return noteCoworkUsage().catch((error) => console.warn('[cowork-estimate]', error.message));
    }
  });
}

// ---- 云端用量估算（对话、Cowork 等；3.0.2 起，3.0.8 合成一项），算法见 src/cowork-estimate.js ----
// 对话、Cowork 这些在云端跑的入口不在本机留日志：每次读到官方额度，记下 Claude Code 以外各入口合起来占周额度的点数涨了多少，
// 按本机 Claude Code「每个点多少 token / 美元」折算，作为型号 glaudex:cowork-estimate（界面写「对话 · Cowork」，是估算注在统计详情里）并进 Token 活动。
// 3.0.7 以前只算 Cowork 一行、还分 Fable / Opus：用户的用量在「对话」那一行，一直不显示（12-11）。
const legacyCoworkPath = path.join(app.getPath('userData'), 'cowork-estimate.json');
let claudeIdentity = {};
function selectClaudeIdentity(account, org) {
  const key = accountKey(account, org);
  if (!key || key === claudeIdentity.key) return;
  claudeIdentity = { key, account, org, file: path.join(app.getPath('userData'), 'cowork-estimate-' + key + '.json') };
  selectSampleAccount('claude', key);
  claudePlanSnapshot = null;
  invalidateClaudeEntrySnapshot();
  coworkEstimateStore = coworkEstimateLoad = null;
  historyScanAt.delete('claude');
}
let coworkEstimateStore = null;
let coworkEstimateLoad = null;

async function ensureCoworkEstimate() {
  const identity = claudeIdentity;
  if (!identity.key) return normalizeCoworkStore(null);
  if (coworkEstimateStore) return coworkEstimateStore;
  if (!coworkEstimateLoad) coworkEstimateLoad = (async () => {
    // Migrate once. An existing account file always wins.
    const file = identity.file;
    if (!await fs.stat(file).catch(() => null)) {
      await fs.rename(legacyCoworkPath, file).catch(() => {});
    }
    const store = normalizeCoworkStore(await readLocalJson(file));
    if (identity === claudeIdentity) coworkEstimateStore = store;
    return store;
  })();
  return coworkEstimateLoad;
}

async function noteCoworkUsage() {
  const slice = state.claudeUsage;
  const usage = slice.status === 'ok' ? slice.data : null;
  const reading = cloudObservation(usage, slice.fetchedAt, usageHistory.claude);
  if (!reading) return;
  const { breakdown, weekly, windowStart, at: now, samples, resetAt } = reading;
  const identity = claudeIdentity;
  if (!identity.key) return;
  const saved = await ensureCoworkEstimate();
  if (saved.lastAt !== null && now <= saved.lastAt) return;
  // 只由成功的额度刷新触发。扫描晚于读数也只采用读数时刻之前的日志。
  const entries = await collectClaudeEntries({ force: true, requireComplete: true });
  if (!entries || identity !== claudeIdentity) return;
  const store = structuredClone(saved);
  // 周中用了重置卡（3.0.6）：周额度在同一个周期里归零、各入口份额从 0 重算，本机用量也要从归零时刻算起，
  // 不然每点合多少美元会被归零前的本机用量带偏。归零从额度采样里认（recordUsageSample 已先记下这次读数）。
  // 刚掉下来、还没有下一次读数确认的（也可能是读数抽风）：这次不记，等 5 分钟后的下一次。
  if (pendingCoworkCycleDrop(samples, { windowStart, resetAt, now })) return;
  const restartAt = findCoworkCycleRestart(samples, { windowStart, resetAt, now });
  const segmentStart = coworkSegmentStartOf(store, { windowStart, restartAt });
  const local = summarizeCoworkLocal(entries, {
    weekStart: segmentStart,
    weekEnd: now,
    mixFrom: activityWindowStartTs(),
    costOf: entryCostUsd,
    isLocalCowork: (entry) => typeof entry.source === 'string' && entry.source.startsWith(`claude:${COWORK_SESSIONS_DIR}${path.sep}`)
  });
  const sample = estimateCoworkSample({ breakdown, weekly, local, fableWeight: store.weight });
  if (!sample) return;
  const result = recordCoworkSample(store, {
    windowStart,
    segmentStart,
    ...sample,
    day: formatLocalIsoDate(new Date(now)),
    at: now,
    // 一次涨幅跨了几天（刚认出归零、应用关过、刚从旧存档升级）：按这几天周额度的涨幅减本机日志折出的点数分到各天。
    shapeFor: (since) => coworkCloudUsageByDay({
      samples,
      from: since,
      to: now,
      resetAt,
      entries,
      costOf: entryCostUsd,
      usdPerPoint: sample.calibration?.usdPerPoint,
      weight: sample.calibration?.fableWeight || store.weight
    })
  });
  if (!result.changed) return;
  if (identity !== claudeIdentity) return;
  await writeFileAtomic(identity.file, `${JSON.stringify(store)}\n`);
  if (identity !== claudeIdentity) return;
  coworkEstimateStore = store;
  if (result.daysChanged && isProviderEnabled('claude', settings.providerSettings)) {
    // 等使用旧存档构建的活动刷新结束，再公布包含这次读数的快照。
    await refreshJobs.get('claude-activity');
    await refreshClaudeActivity();
  }
}

// 把 Cowork 估算并进 Claude 的 Token 活动：近 30 天并进 days，更早的并进存档的 history.days。
async function attachCoworkEstimate(activity) {
  const store = await ensureCoworkEstimate();
  if (!Object.keys(store.days).length) return activity;
  const cutoffDay = formatLocalIsoDate(new Date(activityWindowStartTs()));
  activity.days = mergeCoworkIntoDays(activity.days, store, { fromDay: cutoffDay });
  if (activity.history && Array.isArray(activity.history.days)) {
    const viewStart = new Date();
    viewStart.setHours(0, 0, 0, 0);
    viewStart.setDate(viewStart.getDate() - (HISTORY_VIEW_DAYS - 1));
    activity.history.days = mergeCoworkIntoDays(activity.history.days, store, {
      fromDay: formatLocalIsoDate(viewStart),
      toDay: cutoffDay
    });
  }
  return activity;
}

function claudeNeedsReconnect() {
  return state.claudeUsage.status === 'error' && CLAUDE_RECONNECT_CODES.has(state.claudeUsage.errorCode);
}

// Claude 断连（未登录 / 登录过期）时，每隔几秒看一眼本机凭据有没有被重新登录刷新。
// 只读文件和钥匙串，不发网络请求；一旦发现可用凭据就走正常刷新并停掉轮询。
function syncClaudeReconnectWatch() {
  const wanted = claudeNeedsReconnect() && isProviderEnabled('claude', settings.providerSettings);
  if (!wanted) {
    if (claudeReconnectTimer) clearInterval(claudeReconnectTimer);
    claudeReconnectTimer = null;
    return;
  }
  if (claudeReconnectTimer) return;
  claudeReconnectTimer = setInterval(async () => {
    if (!claudeNeedsReconnect()) return syncClaudeReconnectWatch();
    if (await hasUsableClaudeCredentials()) refreshClaudeUsage();
  }, CLAUDE_RECONNECT_POLL_MS);
  claudeReconnectTimer.unref?.();
}

async function hasUsableClaudeCredentials() {
  for (const read of [readClaudeCredentialsFile, readClaudeCredentialsKeychain]) {
    try {
      if (isCredentialUsable(await read())) return true;
    } catch {
      // 该来源不存在或读不到，继续看下一个。
    }
  }
  return false;
}

// 在「终端」里打开 Claude Code 的登录流程。用 .command 文件交给系统打开，
// 不需要辅助功能/自动化授权；登录由用户自己在浏览器里完成，本应用不接触账号密码。
async function startClaudeReconnect() {
  const scriptPath = path.join(app.getPath('userData'), 'claude-reconnect.command');
  const script = [
    '#!/bin/zsh',
    'clear',
    `echo "Glaudex · ${tr('claudeReconnectShellTitle')}"`,
    'echo',
    'if ! command -v claude >/dev/null 2>&1; then',
    `  echo "${tr('claudeReconnectShellMissing')}"`,
    '  echo "  npm install -g @anthropic-ai/claude-code"',
    '  exit 1',
    'fi',
    CLAUDE_LOGIN_COMMAND,
    'echo',
    `echo "${tr('claudeReconnectShellDone')}"`,
    ''
  ].join('\n');
  await fs.writeFile(scriptPath, script, { mode: 0o755 });
  await fs.chmod(scriptPath, 0o755);
  const failure = await shell.openPath(scriptPath);
  if (failure) throw new Error(failure);
  syncClaudeReconnectWatch();
  return { ok: true, command: CLAUDE_LOGIN_COMMAND };
}

function claudeError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

async function readClaudeUsage() {
  let credentials = await getClaudeCredentials({ force: true });
  let officialError = null;

  if (credentials?.accessToken) {
    try {
      const official = await fetchClaudeOfficialUsage(credentials);
      if (official) return official;
      officialError = claudeError('claude-bad-data');
    } catch (error) {
      officialError = error;
      if (error?.status === 401 && credentials.refreshToken) {
        try {
          credentials = await refreshClaudeCredentials(credentials);
          const official = await fetchClaudeOfficialUsage(credentials);
          if (official) return official;
          officialError = claudeError('claude-bad-data');
        } catch (retryError) {
          officialError = retryError;
          claudeCredentialCache = null;
        }
      }
      if (error?.status === 401 || officialError?.status === 401) {
        const failedAccessToken = credentials.accessToken;
        claudeCredentialCache = null;
        const alternate = await getClaudeCredentials({ force: true, excludeAccessToken: failedAccessToken });
        if (alternate?.accessToken) {
          try {
            const official = await fetchClaudeOfficialUsage(alternate);
            if (official) return official;
          } catch (alternateError) {
            officialError = alternateError;
          }
        }
      }
    }
  } else {
    officialError = claudeCredentialRefreshError || claudeError(claudeCredentialIssue === 'expired'
      ? 'claude-auth-expired'
      : 'claude-no-creds');
  }

  throw officialError || claudeError('claude-unavailable');
}

// 套餐读账户接口：钥匙串里的 subscriptionType 只在登录时写一次，之后升级或降级都不会更新。
// 账户接口偶尔读不到时沿用上一次读到的套餐，从没读到过才退回钥匙串里的值。
let claudePlanSnapshot = null;

async function fetchClaudeOfficialUsage(credentials) {
  const headers = {
    Authorization: `Bearer ${credentials.accessToken}`,
    'anthropic-beta': 'oauth-2025-04-20'
  };
  const [raw, profile] = await Promise.all([
    // cedar_ember=1：让同一个请求顺带返回账号持有的「重置卡」（官方客户端 /limit-reset 的数据）。
    fetchJson(`${CLAUDE_USAGE_URL}?cedar_ember=1`, { headers }),
    // 套餐只是标题上的一个标注，读不到或太慢都不能拖住额度本身。
    fetchJson(CLAUDE_PROFILE_URL, { headers, requestTimeoutMs: 8_000 }).catch(() => null)
  ]);
  const priorIdentity = claudeIdentity;
  selectClaudeIdentity(profile?.account?.uuid, profile?.organization?.uuid);
  if (priorIdentity !== claudeIdentity) {
    Promise.resolve(refreshJobs.get('claude-activity')).then(() => refreshClaudeActivity()).catch(() => {});
  }
  const livePlan = resolveClaudePlan(profile);
  if (livePlan) claudePlanSnapshot = livePlan;
  usageAccounts.claude = claudeIdentity.key;
  return normalizeClaudeOfficialUsage(raw, {
    planType: livePlan || claudePlanSnapshot || resolveClaudePlan(null, credentials?.subscriptionType)
  });
}

function claudeUsageErrorMessage(error) {
  if (error?.status === 429) return tr('errClaude429');
  if (error?.name === 'AbortError') return tr('errClaudeTimeout');
  if (Number(error?.status) >= 500) return tr('errClaude5xx');
  if (error?.code === 'claude-auth-expired') return tr('errClaudeAuthExpired');
  if (error?.code === 'claude-no-creds') return tr('errClaudeNoCli');
  if (error?.code === 'claude-bad-data') return tr('errClaudeBadData');
  if (error?.code === 'claude-unavailable') return tr('errClaudeUnavailable');
  return requestErrorMessage(error, 'Claude');
}

const claudeTranscriptCache = new Map();
let claudeEntriesSnapshot = { entries: null, scannedAt: 0 };
let claudeEntriesInflight = null;

async function collectClaudeEntries({ force = false, requireComplete = false } = {}) {
  if (force || !claudeEntriesSnapshot.entries || Date.now() - claudeEntriesSnapshot.scannedAt >= CLAUDE_ENTRY_CACHE_MS) {
    claudeEntriesInflight ||= collectClaudeEntriesNow()
      .then((scan) => { claudeEntriesSnapshot = { ...scan, scannedAt: Date.now() }; })
      .finally(() => { claudeEntriesInflight = null; });
    await claudeEntriesInflight;
  }
  if (requireComplete && !claudeEntriesSnapshot.complete) return null;
  return claudeEntriesSnapshot.entries;
}

async function collectClaudeEntriesNow() {
  // mtime 早于统计窗口起点的日志不可能含窗口内的记录（记录先产生、后写盘），不必每次启动都整份重读。
  const cutoffTs = activityWindowStartTs();
  const scope = claudeIdentity;
  const files = [];
  let complete = true;
  let paths;
  try {
    paths = await listClaudeTranscripts({ strict: true });
  } catch {
    complete = false;
    paths = await listClaudeTranscripts();
  }
  for (const file of paths) {
    try {
      const stat = await fs.stat(file);
      if (stat.mtimeMs >= cutoffTs) files.push({ file, birthMs: claudeBirthMs(stat) });
    } catch (error) {
      if (error.code !== 'ENOENT') complete = false;
    }
  }
  const fileSet = new Set(files.map((item) => item.file));
  for (const cachedFile of claudeTranscriptCache.keys()) {
    if (!fileSet.has(cachedFile)) claudeTranscriptCache.delete(cachedFile);
  }
  // 先读创建得早的文件：同一条记录出现在原会话和续接出来的新会话里时，算在原会话上。
  files.sort((a, b) => a.birthMs - b.birthMs);

  const seen = new Set();
  const entries = [];
  for (const { file, birthMs } of files) {
    let fileEntries;
    try {
      fileEntries = await readClaudeTranscript(file);
    } catch {
      complete = false;
      fileEntries = claudeTranscriptCache.get(file)?.entries || [];
    }
    if (scope !== claudeIdentity) return collectClaudeEntriesNow();
    labelClaudeEntries(fileEntries, file, birthMs, seen);
    for (const entry of fileEntries) {
      if (entry.id) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
      }
      entries.push(entry);
    }
  }
  const buckets = routeEntries(entries, 'claude', 'claude-code');
  return { entries: buckets.get('claude') || [], buckets, complete };
}

function claudeBirthMs(stat) {
  const birth = Number(stat?.birthtimeMs);
  return Number.isFinite(birth) && birth > 0 ? birth : Number(stat?.mtimeMs) || 0;
}

function isCoworkTranscript(file) {
  return file.startsWith(`${COWORK_SESSIONS_DIR}${path.sep}`);
}

// 给一个文件读出来的条目标上来源、会话和「是否抄来的」。整份都早于创建时间的（从备份恢复、整盘迁移过来的）不算抄来的。
function labelClaudeEntries(fileEntries, file, birthMs, seen) {
  const source = `claude:${file.replace(/\.jsonl$/, '')}`;
  const fallbackSessionId = transcriptBaseName(file);
  const cowork = isCoworkTranscript(file);
  const copiedBefore = birthMs - CLAUDE_COPY_SLACK_MS;
  const ownSession = fileEntries.find(e => e.ts >= copiedBefore && e.sessionId)?.sessionId;
  for (const entry of fileEntries) {
    entry.source = source;
    if (!entry.sessionId) entry.sessionId = fallbackSessionId;
    entry.copied = Boolean(entry.id && seen?.has(entry.id) || ownSession && entry.sessionId !== ownSession && entry.ts < copiedBefore);
    if (cowork) {
      entry.cwd = COWORK_PROJECT_LABEL;
      entry.cowork = true;
      entry.coworkAccount = claudeIdentity.key;
    }
  }
  return fileEntries;
}

// Claude Code 的 ~/.claude/projects，加上 Cowork 各任务自己的 .claude/projects。
async function listClaudeTranscripts({ strict = false } = {}) {
  const files = await findTranscriptFiles(CLAUDE_PROJECTS_DIR, { strict });
  for (const dir of await listCoworkProjectDirs({ strict })) {
    files.push(...await findTranscriptFiles(dir, { strict }));
  }
  return files;
}

async function listCoworkProjectDirs({ strict = false } = {}) {
  const dirs = [];
  const readDirs = async (dir) => {
    try {
      return (await fs.readdir(dir, { withFileTypes: true })).filter((dirent) => dirent.isDirectory());
    } catch (error) {
      if (strict && error.code !== 'ENOENT') throw error;
      return [];
    }
  };
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  claudeIdentity.unverifiedDirs = false;
  for (const account of await readDirs(COWORK_SESSIONS_DIR)) {
    if (account.name === 'skills-plugin') continue;
    if (uuid.test(account.name) && account.name !== claudeIdentity.account) continue;
    for (const org of await readDirs(path.join(COWORK_SESSIONS_DIR, account.name))) {
      if (uuid.test(org.name) && org.name !== claudeIdentity.org) continue;
      if (!uuid.test(account.name) || !uuid.test(org.name)) claudeIdentity.unverifiedDirs = true;
      for (const task of await readDirs(path.join(COWORK_SESSIONS_DIR, account.name, org.name))) {
        if (!task.name.startsWith('local_')) continue;
        const projects = path.join(COWORK_SESSIONS_DIR, account.name, org.name, task.name, '.claude', 'projects');
        try {
          if ((await fs.stat(projects)).isDirectory()) dirs.push(projects);
        } catch (error) {
          if (strict && error.code !== 'ENOENT') throw error;
        }
      }
    }
  }
  return dirs;
}

// compressed：连 Codex 压成 .jsonl.zst 的旧会话一起收（2.0.0 起；此前只收 .jsonl，近 30 天漏了八成多）。
async function findTranscriptFiles(dir, { compressed = false, strict = false } = {}) {
  const files = [];
  let dirents;
  try {
    dirents = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (strict && error.code !== 'ENOENT') throw error;
    return files;
  }
  for (const dirent of dirents) {
    const full = path.join(dir, dirent.name);
    if (dirent.isDirectory()) {
      files.push(...await findTranscriptFiles(full, { compressed, strict }));
    } else if (dirent.isFile() && (dirent.name.endsWith('.jsonl') || (compressed && dirent.name.endsWith('.jsonl.zst')))) {
      files.push(full);
    }
  }
  return files;
}

function transcriptBaseName(file) {
  return path.basename(file).replace(/\.jsonl(\.zst)?$/, '');
}

// 同一个会话可能同时有明文和压缩档（刚压完、或 archived_sessions 里另有一份）：按去掉后缀的文件名只取一份，
// 明文优先（它可能还在追加），同类里先列出的目录优先。
async function listCodexTranscripts(strict = false) {
  const chosen = new Map();
  for (const dir of CODEX_SESSIONS_DIRS) {
    for (const file of await findTranscriptFiles(dir, { compressed: true, strict })) {
      const base = transcriptBaseName(file);
      const previous = chosen.get(base);
      if (!previous || (isCompressedTranscript(previous) && !isCompressedTranscript(file))) chosen.set(base, file);
    }
  }
  return [...chosen.values()];
}

async function readClaudeTranscript(file) {
  return readTranscriptFile(file, claudeTranscriptCache, parseClaudeTranscriptLines, {
    strict: true,
    retainFromTs: activityWindowStartTs()
  });
}

function invalidateClaudeEntrySnapshot() {
  claudeEntriesSnapshot.scannedAt = 0;
}

const { warmCodexCache } = require('./core/codex-scan');
const codexHistoryCache = new Map();
let preparingCodexHistory = null;
const codexTranscriptCache = new Map();
let codexEntriesSnapshot = { entries: null, scannedAt: 0 };
let codexEntriesInflight = null;

async function collectCodexEntries({ force = false } = {}) {
  if (!force && codexEntriesSnapshot.entries && Date.now() - codexEntriesSnapshot.scannedAt < CLAUDE_ENTRY_CACHE_MS) {
    return codexEntriesSnapshot.entries;
  }
  if (codexEntriesInflight) return codexEntriesInflight;

  codexEntriesInflight = collectCodexEntriesNow().then(entries => {
    const buckets = routeEntries(entries, 'codex', 'codex');
    codexEntriesSnapshot = { entries: buckets.get('codex') || [], buckets, scannedAt: Date.now() };
    return codexEntriesSnapshot.entries;
  });
  try {
    return await codexEntriesInflight;
  } finally {
    codexEntriesInflight = null;
  }
}

async function collectCodexEntriesNow() {
  const cutoffTs = activityWindowStartTs();
  await loadCodexArchiveCache();
  const files = await listCodexTranscripts();
  let nextPreview = Date.now() + 400;
  const prepareCold = () => {
    if (preparingCodexHistory || historyScanAt.has('codex')) return;
    preparingCodexHistory = (async () => {
      const { providers } = await ensureDailyStore();
      const cutoffDay = formatLocalIsoDate(new Date(cutoffTs));
      const cold = [];
      for (const file of files) {
        const key = sourceKeyOf('codex:' + transcriptBaseName(file));
        const info = await fs.stat(file).catch(() => null);
        if (info && info.mtimeMs < cutoffTs && historyScanNeeded(providers.codex.scanned[key], fileSignature(info), cutoffDay)) cold.push(file);
      }
      await warmCodexCache(cold, codexTranscriptCache, codexHistoryCache, cutoffTs, { historyOnly: true, maxWorkers: 2 });
    })().catch(() => {});
  };
  const initial = !state.tokenActivity.data;
  const warmed = await warmCodexCache(files, codexTranscriptCache, codexHistoryCache, cutoffTs, {
    onProgress(done, total) {
      if (initial && done >= total / 3) prepareCold();
      if (!initial || done === total || Date.now() < nextPreview) return;
      nextPreview = Date.now() + 3000;
      const recent = [];
      for (const record of codexTranscriptCache.values()) {
        for (const entry of record.entries) if (entry.ts >= cutoffTs) recent.push(entry);
      }
      const own = routeEntries(recent, 'codex', 'codex').get('codex');
      if (!own?.length) return;
      const data = buildLocalActivity(own, 'codex_local', state.usage?.data);
      data.history = { status: 'pending', days: [] };
      data.scanProgress = { done, total };
      state.tokenActivity = { ...state.tokenActivity, status: 'ok', data, fetchedAt: Date.now() };
      sendState();
    }
  });

  const fileSet = new Set(files);
  for (const cachedFile of codexTranscriptCache.keys()) {
    if (!fileSet.has(cachedFile)) codexTranscriptCache.delete(cachedFile);
  }

  const entries = [];
  let archiveChanged = warmed;
  for (const file of files) {
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      continue;
    }
    // mtime 早于统计窗口起点的文件不可能包含窗口内的事件，跳过以省掉大文件解析。
    if (stat.mtimeMs < cutoffTs) {
      if (codexTranscriptCache.delete(file) && isCompressedTranscript(file)) archiveChanged = true;
      continue;
    }
    // 文件名只是兜底：解析器能从 session_meta 拿到真正的线程 id 时优先用它，
    // 否则 subagent 的独立 rollout 文件会被算成一个额外会话。
    const fallbackSessionId = transcriptBaseName(file);
    const before = codexTranscriptCache.get(file);
    for (const entry of await readTranscriptFile(file, codexTranscriptCache, parseCodexRolloutLines, {
      retainFromTs: cutoffTs
    })) {
      // 来源按文件名（去掉压缩后缀）：搬进 archived_sessions、压成 .zst 后还是同一个来源，存档里不会算两次。
      entry.source = `codex:${fallbackSessionId}`;
      if (!entry.sessionId) entry.sessionId = fallbackSessionId;
      entries.push(entry);
    }
    if (isCompressedTranscript(file) && codexTranscriptCache.get(file) !== before) archiveChanged = true;
  }
  if (archiveChanged || codexArchiveCacheStale) saveCodexArchiveCache(cutoffTs);
  return entries;
}

// 压缩档解压一次要几秒到几十秒（近 30 天约 0.5 GB），解析结果落盘，重启后按文件身份直接复用。
const CODEX_ARCHIVE_CACHE_PATH = path.join(app.getPath('userData'), 'codex-archive-cache.json');
const CODEX_ARCHIVE_CACHE_VERSION = 3;
let codexArchiveCacheLoaded = false;
let codexArchiveCacheStale = false;

async function loadCodexArchiveCache() {
  if (codexArchiveCacheLoaded) return;
  codexArchiveCacheLoaded = true;
  try {
    const raw = JSON.parse(await fs.readFile(CODEX_ARCHIVE_CACHE_PATH, 'utf8'));
    if (raw?.version !== CODEX_ARCHIVE_CACHE_VERSION) {
      codexArchiveCacheStale = true;
      return;
    }
    importCompressedCache(codexTranscriptCache, raw.files);
  } catch {
    // 第一次运行或缓存损坏：照常解压，读完再写。
  }
}

function saveCodexArchiveCache(retainFromTs) {
  codexArchiveCacheStale = false;
  const payload = JSON.stringify({
    version: CODEX_ARCHIVE_CACHE_VERSION,
    savedAt: Date.now(),
    files: exportCompressedCache(codexTranscriptCache, retainFromTs)
  });
  writeFileAtomic(CODEX_ARCHIVE_CACHE_PATH, payload).catch(() => {});
}

function invalidateCodexEntrySnapshot() {
  codexEntriesSnapshot.scannedAt = 0;
}

function refreshClaudeActivity() {
  return refreshStateSlice('claude-activity', 'claudeActivity', readClaudeActivity);
}

const ACTIVITY_WINDOW_DAYS = 30;

function activityWindowStartTs() {
  const cutoff = new Date();
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - (ACTIVITY_WINDOW_DAYS - 1));
  return cutoff.getTime();
}

async function readClaudeActivity() {
  const identity = claudeIdentity;
  const entries = await collectClaudeEntries();
  if (identity !== claudeIdentity) { invalidateClaudeEntrySnapshot(); return readClaudeActivity(); }
  const activity = await attachHistory('claude', buildLocalActivity(entries, 'claude_local', state.claudeUsage?.data), entries);
  const merged = await attachCoworkEstimate(activity);
  if (identity !== claudeIdentity) return readClaudeActivity();
  if (claudeIdentity.unverifiedDirs) merged.coworkScopeUnverified = true;
  attachRecap('claude', merged, entries, state.claudeUsage?.data);
  if (!entries.length && !merged.days.length && !merged.history?.days?.length) throw new Error(tr('errNoLocalClaude'));
  // Cowork 估算的几段也登记进配色表：7 天、30 天、1 年里同一段永远同一个颜色（不登记的话每张图临时挑号，会对不上）。
  if (merged.days.some((day) => day.coworkEstimate) || merged.history?.days?.some((day) => day.coworkEstimate)) {
    attachModelColors(merged, { days: {} }, merged.history?.days);
  }
  return merged;
}

// ---- Google Antigravity（2.1.0）：额度读本机语言服务，Token 活动读本机会话库，细节见 src/antigravity.js ----
const antigravityReader = createAntigravityActivityReader({
  tmpDir: path.join(app.getPath('temp'), 'glaudex-antigravity')
});
let antigravityEntriesSnapshot = { entries: null, scannedAt: 0 };
let antigravityEntriesInflight = null;

const readAntigravityUsage = createAntigravityUsageReader({
  file: path.join(app.getPath('userData'), 'antigravity-quota.json'),
  seed: () => quotaFromSample(usageHistory.antigravity)
});

function refreshAntigravityUsage() {
  return refreshStateSlice('antigravity-usage', 'antigravityUsage', readAntigravityUsage, {
    formatError: antigravityErrorMessage,
    onSettled: () => {
      recordUsageSample('antigravity');
      syncActivityWindows('antigravity');
      updateTrayTitle();
      scheduleResetRefresh();
    }
  });
}

function antigravityErrorMessage(error) {
  if (error?.code === 'antigravity-not-running') return tr('errAntigravityNotRunning');
  if (error?.code === 'antigravity-bad-data') return tr('errAntigravityBadData');
  if (error?.code === 'antigravity-sqlite-unavailable') return tr('errAntigravitySqlite');
  if (error?.status === 401 || error?.status === 403) return tr('errAntigravityAuth');
  return requestErrorMessage(error, 'Antigravity');
}

// 会话库按文件签名缓存在 reader 里；这里再挡一层 30 秒，免得一次刷新里额度和活动各扫一遍。
async function collectAntigravityEntries({ force = false } = {}) {
  if (!force && antigravityEntriesSnapshot.entries && Date.now() - antigravityEntriesSnapshot.scannedAt < CLAUDE_ENTRY_CACHE_MS) {
    return antigravityEntriesSnapshot.entries;
  }
  if (antigravityEntriesInflight) return antigravityEntriesInflight;
  antigravityEntriesInflight = antigravityReader.collect({ sinceTs: activityWindowStartTs() });
  try {
    const entries = await antigravityEntriesInflight;
    antigravityEntriesSnapshot = { entries, scannedAt: Date.now() };
    return entries;
  } finally {
    antigravityEntriesInflight = null;
  }
}

function refreshAntigravityActivity() {
  return refreshStateSlice('antigravity-activity', 'antigravityActivity', readAntigravityActivity, {
    formatError: (error) => (error?.code ? antigravityErrorMessage(error) : error?.message || tr('errNoLocalAntigravity'))
  });
}

async function readAntigravityActivity() {
  const entries = await collectAntigravityEntries();

  const usage = state.antigravityUsage?.data;
  const activity = await attachHistory('antigravity', buildLocalActivity(entries, 'antigravity_local', usage), entries);
  if (!entries.length && !activity.history?.days?.length) throw new Error(tr('errNoLocalAntigravity'));
  return attachRecap('antigravity', activity, entries, usage);
}

// Antigravity 两张额度卡可能属于不同分组（免费档：5 小时是 Claude/GPT 组，一周是 Gemini 组），
// 卡片明细里的「本窗口本机用量」和额度去向只算这一组模型的记录。
function antigravityEntriesForGroup(entries, group) {
  if (!group) return entries;
  const text = String(group);
  if (/^gemini$/i.test(text)) return (entries || []).filter((entry) => /gemini/i.test(String(entry.model || '')));
  // 分组名只有一家（单独的 Claude 组或 GPT 组）时只算这一家，Claude/GPT 合组算全部非 Gemini 型号。
  const claude = /claude/i.test(text);
  const gpt = /gpt/i.test(text);
  return (entries || []).filter((entry) => {
    const model = String(entry.model || '');
    if (/gemini/i.test(model)) return false;
    if (claude && !gpt) return /claude/i.test(model);
    if (gpt && !claude) return /gpt/i.test(model);
    return true;
  });
}

// Claude 的专项周限额（Fable、Opus 等按型号划分的）：只算名字对得上的型号。按入口划分的（如 OAuth 应用）
// 本机日志分不出来，返回 null，卡片切过去时就不显示本机明细和额度去向，免得把全部型号的用量算到它头上。
function claudeEntriesForScope(entries, name) {
  const word = String(name || '').trim().toLowerCase().split(/[\s/·-]+/)[0];
  if (!word || word.length < 3) return null;
  const matched = (entries || []).filter((entry) => String(entry.model || '').toLowerCase().includes(word));
  if (matched.length) return matched;
  return /^(fable|opus|sonnet|haiku|mythos)/.test(word) ? matched : null;
}

function buildLocalActivity(entries, source, usage) {
  const cutoffTs = activityWindowStartTs();
  const pricing = pricingInfo();
  const dayMap = new Map();
  const windowEntries = entries.filter((entry) => entry.ts >= cutoffTs);
  const projectOf = createProjectResolver(windowEntries.map((entry) => entry.cwd));
  for (const entry of windowEntries) {
    const day = formatLocalIsoDate(new Date(entry.ts));
    let bucket = dayMap.get(day);
    if (!bucket) {
      bucket = {
        day,
        weighted: 0,
        tokens: 0,
        ioTokens: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        costUsd: 0,
        unpricedTokens: 0,
        unpricedModels: new Set(),
        sessions: new Set(),
        models: new Map(),
        projects: new Map(),
        // 按本地时间每小时的用量（2.0.0，第 28 条）：单日明细里画按小时分布
        hours: new Array(24).fill(0)
      };
      dayMap.set(day, bucket);
    }
    const cost = entryCostUsd(entry);
    bucket.weighted += entry.weighted;
    bucket.tokens += entry.tokens;
    bucket.hours[new Date(entry.ts).getHours()] += entry.tokens;
    bucket.ioTokens += entry.ioTokens;
    bucket.inputTokens += Number(entry.inputTokens) || 0;
    bucket.cachedInputTokens += Number(entry.cachedInputTokens) || 0;
    if (cost === null) {
      bucket.unpricedTokens += entry.tokens;
      bucket.unpricedModels.add(entry.model || '?');
    } else {
      bucket.costUsd += cost;
    }
    if (entry.sessionId) bucket.sessions.add(entry.sessionId);
    const displayModel = entry.chatWork ? CHAT_WORK : entry.model;
    if (displayModel) {
      const model = bucket.models.get(displayModel) || { weighted: 0, tokens: 0, costUsd: 0, priced: true };
      model.weighted += entry.weighted;
      model.tokens += entry.tokens;
      if (cost !== null) model.costUsd += cost;
      else model.priced = false;
      bucket.models.set(displayModel, model);
    }
    const project = projectOf(entry.cwd);
    const projectTotals = bucket.projects.get(project.key) || {
      name: project.name,
      tokens: 0,
      ioTokens: 0,
      costUsd: 0,
      sessions: new Set()
    };
    projectTotals.tokens += entry.tokens;
    projectTotals.ioTokens += entry.ioTokens;
    if (cost !== null) projectTotals.costUsd += cost;
    if (entry.sessionId) projectTotals.sessions.add(entry.sessionId);
    bucket.projects.set(project.key, projectTotals);
  }

  const days = [...dayMap.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((bucket) => ({
      day: bucket.day,
      // value 是计费加权口径，只用来驱动热力图深浅；展示数字用 tokens / ioTokens。
      value: Math.round(bucket.weighted),
      tokens: bucket.tokens,
      ioTokens: bucket.ioTokens,
      inputTokens: bucket.inputTokens,
      cachedInputTokens: bucket.cachedInputTokens,
      costUsd: bucket.costUsd,
      // 没有官方价的型号不计入费用，单独列出 token 数，界面标「未定价」。
      unpricedTokens: bucket.unpricedTokens,
      unpricedModels: [...bucket.unpricedModels],
      threads: bucket.sessions.size,
      models: [...bucket.models.entries()]
        .sort((a, b) => b[1].weighted - a[1].weighted)
        .map(([model, totals]) => ({
          model,
          value: totals.tokens,
          costUsd: totals.priced ? totals.costUsd : null
        })),
      projects: summarizeProjects(bucket.projects),
      hours: bucket.hours
    }));

  return {
    source,
    units: 'tokens',
    windowDays: ACTIVITY_WINDOW_DAYS,
    pricingAsOf: pricing.asOf,
    pricingSource: pricing.source,
    windows: source === 'codex_local' ? null : buildWindowsWithAttribution(entries, usage, source.replace(/_local$/, '')),
    days
  };
}

function roundCents(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

// 额度去向（2.0.0）：把周额度窗口内本机记录的等价费用按项目拆开。界面据此估算「1% ≈ 多少」「各项目占了几个点」。
// 只有本机日志：网页、手机和别的电脑也在用同一份额度，所以界面上一律标「估算」。
// 界面固定三行（前两个项目 + 其他），两个平台切换时这一块一样高。
const ATTRIBUTION_PROJECTS = 2;

function buildWindowsWithAttribution(entries, usage, provider = null) {
  if (provider === 'antigravity') {
    const fiveHour = buildActivityWindows(antigravityEntriesForGroup(entries, usage?.primaryWindow?.group), usage).fiveHour;
    const weekEntries = antigravityEntriesForGroup(entries, usage?.secondaryWindow?.group);
    const week = buildActivityWindows(weekEntries, usage).week;
    week.attribution = attributeWindow(weekEntries, week);
    const result = { fiveHour, week };
    // 卡片切换到另一组（GPT/Claude）时，使用明细和额度去向也跟过去看该组的数据。按窗口名（唯一键）各算一份，
    // 不止一个另组时（例如 Claude 组和 GPT 组分开）也各是各的。
    const extras = {};
    for (const extra of usage?.extraWindows || []) {
      const name = String(extra?.name || '').trim();
      if (!name || extras[name]) continue;
      const extraEntries = antigravityEntriesForGroup(entries, extra.group || extra.label || name);
      extras[name] = extraActivityWindow(extraEntries, extra);
    }
    if (Object.keys(extras).length) result.extras = extras;
    return result;
  }
  const windows = buildActivityWindows(entries, provider === 'deepseek' ? null : usage);
  if (provider === 'codex') {
    windows.week.codexBreakdown = weeklyBreakdown(entries, windows.week, usage?.secondaryWindow, usageHistory.codex, codexReport?.days);
    const startAt = windows.week.codexBreakdown?.startAt || windows.week.startAt;
    if (startAt > windows.week.startAt) Object.assign(windows.week, buildActivityWindows(entries.filter(e => e.ts >= startAt), usage).week, { startAt });
    windows.week.attribution = attributeWindow(entries.filter(entry => !entry.chatWork), { ...windows.week, startAt });
  } else if (windows.week) {
    const local = provider === 'claude' && usage?.surfaceBreakdown ? entries.filter(entry => !entry.cowork) : entries;
    windows.week.attribution = attributeWindow(local, windows.week);
  }
  if (provider === 'claude') {
    const extras = {};
    for (const extra of usage?.extraWindows || []) {
      const name = String(extra?.name || '').trim();
      if (!name || extras[name]) continue;
      const scoped = claudeEntriesForScope(entries, name);
      if (scoped) extras[name] = extraActivityWindow(scoped, extra);
    }
    if (Object.keys(extras).length) windows.extras = extras;
  }
  return windows;
}

// 专项窗口的本机用量：5 小时的按 5 小时窗口算，其余按一周算；一周的带额度去向。
function extraActivityWindow(entries, windowValue) {
  if (windowValue?.fold === 'five') {
    return buildActivityWindows(entries, { primaryWindow: windowValue }).fiveHour;
  }
  const week = buildActivityWindows(entries, { secondaryWindow: windowValue }).week;
  week.attribution = attributeWindow(entries, week);
  return week;
}

function attributeWindow(entries, windowSummary) {
  const inWindow = (entries || []).filter((entry) => entry.ts >= windowSummary.startAt && entry.ts <= windowSummary.endAt);
  const projectOf = createProjectResolver(inWindow.map((entry) => entry.cwd));
  const projects = new Map();
  let costUsd = 0;
  let pricedTokens = 0;
  let unpricedTokens = 0;
  for (const entry of inWindow) {
    const cost = entryCostUsd(entry);
    if (cost === null) unpricedTokens += Number(entry.tokens) || 0;
    else {
      costUsd += cost;
      pricedTokens += Number(entry.tokens) || 0;
    }
    const project = projectOf(entry.cwd);
    const item = projects.get(project.key) || { name: project.name, costUsd: 0, tokens: 0 };
    item.costUsd += cost || 0;
    item.tokens += Number(entry.tokens) || 0;
    projects.set(project.key, item);
  }
  const sorted = [...projects.values()].sort((a, b) => b.costUsd - a.costUsd);
  const rows = sorted.slice(0, ATTRIBUTION_PROJECTS).map((item) => ({
    name: item.name,
    costUsd: Math.round(item.costUsd * 10_000) / 10_000,
    tokens: item.tokens
  }));
  const rest = sorted.slice(ATTRIBUTION_PROJECTS);
  if (rest.length) {
    rows.push({
      name: null,
      other: rest.length,
      costUsd: Math.round(rest.reduce((sum, item) => sum + item.costUsd, 0) * 10_000) / 10_000,
      tokens: rest.reduce((sum, item) => sum + item.tokens, 0)
    });
  }
  return {
    costUsd: Math.round(costUsd * 10_000) / 10_000,
    pricedTokens,
    unpricedTokens,
    projects: rows
  };
}

// ---- 每日汇总落盘与历史回填（2.0.0） ----

const DAILY_STORE_PATH = path.join(app.getPath('userData'), 'token-daily.json');
// 界面最多看近一年：一年视图从 11 个月前的 1 号起，366 天足够。
const HISTORY_VIEW_DAYS = 366;
// 回填（把窗口之前的全部日志过一遍）放在启动后一会儿、后台慢慢做，先让当前数据出来。
const HISTORY_BACKFILL_DELAY_MS = 800;
let dailyStore = null;
let dailyStoreLoading = null;
// 型号配色登记表（3.0.1，方案 C）：每个型号一个固定的配色号，三家面板共用，细节见 src/model-colors.js。
const modelColorStore = createModelColorStore({
  filePath: path.join(app.getPath('userData'), 'model-colors.json'),
  writeFile: (file, contents) => writeFileAtomic(file, contents)
});
let dailyStoreSaveTimer = null;
// 历史补扫（3.0.2）：启动后一会儿跑一遍，之后每 10 分钟最多一遍，只读新增、变动或上次没读成的文件。
const HISTORY_RESCAN_MS = 10 * 60_000;
const historyScanAt = new Map();
const historyBackfill = { active: false, running: null, queued: new Set() };

async function ensureDailyStore() {
  if (dailyStore) return dailyStore;
  if (!dailyStoreLoading) {
    dailyStoreLoading = (async () => {
      let raw = null;
      try {
        raw = JSON.parse(await fs.readFile(DAILY_STORE_PATH, 'utf8'));
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          // 读不了或不是 JSON：原样挪到一边留着，从空开始，补扫会从日志补回能补的部分。
          await fs.rename(DAILY_STORE_PATH, `${DAILY_STORE_PATH}.unreadable-${Date.now()}`).catch(() => {});
        }
        raw = null;
      }
      if (raw && Number(raw.version) !== DAILY_STORE_VERSION) {
        // 升级前的整份存档留一份（只在第一次升级时写）。
        await fs.copyFile(DAILY_STORE_PATH, `${DAILY_STORE_PATH}.v${Number(raw.version) || 0}.bak`, require('fs').constants.COPYFILE_EXCL)
          .catch(() => {});
      }
      dailyStore = pruneDailyStore(normalizeDailyStore(raw));
      if (dailyStore.migrated || raw && Number(raw.version) !== DAILY_STORE_VERSION) queueDailyStoreSave(0);
      return dailyStore;
    })().finally(() => {
      dailyStoreLoading = null;
    });
  }
  return dailyStoreLoading;
}

function queueDailyStoreSave(delayMs = 30_000) {
  if (dailyStoreSaveTimer) {
    if (delayMs > 0) return;
    clearTimeout(dailyStoreSaveTimer);
  }
  dailyStoreSaveTimer = setTimeout(() => {
    dailyStoreSaveTimer = null;
    if (!dailyStore) return;
    writeFileAtomic(DAILY_STORE_PATH, serializeDailyStore(pruneDailyStore(dailyStore))).catch(() => {});
  }, delayMs);
}

function flushDailyStoreSync() {
  if (!dailyStore) return;
  clearTimeout(dailyStoreSaveTimer);
  dailyStoreSaveTimer = null;
  try {
    writeFileAtomicSync(DAILY_STORE_PATH, serializeDailyStore(pruneDailyStore(dailyStore)));
  } catch { /* 保留上一次完整存档 */ }
}

// 近 30 天里，存档比现扫多的天（源日志或会话已被删掉）用存档的数：
// 3.0.2 起三家都这样（以前只有 Antigravity）。项目拆分和按小时分布仍用现扫的。
function mergeArchivedDaysIntoActivity(activity, providerStore, cutoffDay) {
  if (!Array.isArray(activity?.days) || !providerStore?.days) return;
  const byDay = new Map(activity.days.map((day) => [day.day, day]));
  for (const [dayKey, record] of Object.entries(providerStore.days)) {
    if (dayKey < cutoffDay || !record || !(Number(record.t) > 0)) continue;
    const live = byDay.get(dayKey);
    if (live && Number(record.t) <= Number(live.tokens || 0)) continue;
    const archived = summarizeDayRecord(dayKey, record);
    byDay.set(dayKey, {
      ...(live || {}),
      ...archived,
      projects: live?.projects || [],
      hours: live?.hours || new Array(24).fill(0)
    });
  }
  activity.days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

// 统计窗口（30 天）内的天由日志现算，同时写进存储；窗口之前的天从存储里取，费用按当前价格表重算。
async function attachHistory(provider, activity, entries) {
  const store = await ensureDailyStore();
  const archive = store.providers[provider];
  const cutoffTs = activityWindowStartTs();
  // 抄来的记录（续接会话时复制的旧记录）不进存档，见 labelClaudeEntries。
  const own = (entries || []).filter((entry) => !entry.copied);
  if (ingestEntries(archive, own, { fromTs: cutoffTs, provider })) queueDailyStoreSave();
  const providerStore = provider === 'claude' || HARNESS_IDS.includes(provider)
    ? scopedCoworkHistory(archive, claudeIdentity.key, provider) : archive;
  const cutoffDay = formatLocalIsoDate(new Date(cutoffTs));
  mergeArchivedDaysIntoActivity(activity, providerStore, cutoffDay);
  const viewStart = new Date();
  viewStart.setHours(0, 0, 0, 0);
  viewStart.setDate(viewStart.getDate() - (HISTORY_VIEW_DAYS - 1));
  const viewStartDay = formatLocalIsoDate(viewStart);
  activity.history = {
    status: providerStore.backfilled ? 'ready' : 'pending',
    coverageStart: providerStore.coverageStart || activity.days[0]?.day || null,
    days: Object.keys(providerStore.days)
      .filter((day) => day >= viewStartDay && day < cutoffDay)
      .sort()
      .map((day) => summarizeDayRecord(day, providerStore.days[day]))
  };
  attachModelColors(activity, providerStore);
  if (HARNESS_IDS.includes(provider)) {
    scheduleHistoryBackfill('claude');
    scheduleHistoryBackfill('codex');
  }
  scheduleHistoryBackfill(provider);
  return activity;
}

// 把这一家存档里和现扫到的型号都登记进配色表，再把整张表挂到活动数据上（两端画图时按它查颜色）。
// 新登记的型号接过代表色时，旧的那个会改号，所以表有变化就顺手换掉另外两家活动数据里的表。
function attachModelColors(activity, providerStore, extraDays = null) {
  let result;
  try {
    result = modelColorStore.sync([
      ...candidatesFromDayRecords(providerStore?.days),
      ...candidatesFromActivityDays(activity?.days),
      ...candidatesFromActivityDays(extraDays)
    ]);
  } catch {
    return;
  }
  activity.modelColors = result.book;
  if (!result.changed) return;
  for (const slice of ACTIVITY_PROVIDER_IDS.map(id => sliceFor(state, id, 'activity'))) {
    if (slice?.data && slice.data !== activity) slice.data.modelColors = result.book;
  }
}

function scheduleHistoryBackfill(provider) {
  if (!dailyStore?.providers?.[provider]) return;
  const lastScan = historyScanAt.get(provider);
  if (lastScan && Date.now() - lastScan < HISTORY_RESCAN_MS) return;
  if (historyBackfill.queued.has(provider) || historyBackfill.running === provider) return;
  historyBackfill.queued.add(provider);
  setTimeout(() => {
    runHistoryBackfills().catch(() => {});
  }, lastScan ? 0 : HISTORY_BACKFILL_DELAY_MS).unref?.();
}

async function runHistoryBackfills() {
  if (historyBackfill.active) return;
  historyBackfill.active = true;
  try {
    while (historyBackfill.queued.size) {
      const provider = historyBackfill.queued.values().next().value;
      historyBackfill.queued.delete(provider);
      historyBackfill.running = provider;
      historyScanAt.set(provider, Date.now());
      let changed = false;
      try {
        changed = await backfillProviderHistory(provider);
      } catch {
        if (dailyStore?.providers?.[provider]) {
          dailyStore.providers[provider].backfilled = false;
          queueDailyStoreSave(0);
        }
      }
      historyBackfill.running = null;
      // 新增用量或补扫状态变化都要通知界面，包括空日志完成首次扫描。
      if (!changed || !isProviderEnabled(provider, settings.providerSettings)) continue;
      refreshActivity(provider).catch(() => {});
    }
  } finally {
    historyBackfill.active = false;
    historyBackfill.running = null;
  }
}

const CLAUDE_HISTORY_DEDUPE = 2;

// 按创建时间排（先读原会话、后读续接出来的），读不到时间的排最后、保持原顺序。
async function sortByBirth(files) {
  const withBirth = await Promise.all(files.map(async (file, index) => {
    try {
      return { file, index, birth: claudeBirthMs(await fs.stat(file)) };
    } catch {
      return { file, index, birth: Infinity };
    }
  }));
  return withBirth.sort((a, b) => a.birth - b.birth || a.index - b.index).map((item) => item.file);
}

// Codex 的 rollout 文件名带创建时间；创建在窗口起点之后的文件不会有更早的记录，回填时跳过。
function codexRolloutStartTs(file) {
  const match = /rollout-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(path.basename(file));
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match.map(Number);
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

// 按来源文件补扫历史（3.0.2，修复手册第 04 项）：逐文件的规则在 src/history-backfill.js（有单测）。
// 只补读新增、变动或上次没读成的文件；读失败的不记进度，这一轮标成「待补全」，下一轮再试。
// 返回这一轮是否需要重新生成活动数据。
async function backfillProviderHistory(provider) {
  const store = await ensureDailyStore();
  const providerStore = store.providers[provider];
  const cutoffTs = activityWindowStartTs();
  const cutoffDay = formatLocalIsoDate(new Date(cutoffTs));
  const oldest = new Date();
  oldest.setHours(0, 0, 0, 0);
  oldest.setDate(oldest.getDate() - DAILY_STORE_MAX_DAYS);
  const options = { provider, fromTs: oldest.getTime() };
  let complete = true;
  let changed = false;
  let progressed = false;
  if (HARNESS_IDS.includes(provider)) {
    const buckets = await scanHarnessHistory(enabledExtraIds(), options.fromTs, settings.harnessDirs,
      { owner: provider, scanned: providerStore.scanned });
    if (!buckets.failures.size && !buckets.sharedFailures.size) {
      progressed = JSON.stringify(providerStore.scanned) !== JSON.stringify(buckets.scanned);
      providerStore.scanned = buckets.scanned;
    }
    complete = !buckets.failures?.has(provider);
    changed = ingestEntries(providerStore, buckets.get(provider) || [], options);
  } else if (provider === 'antigravity') {
    // 会话库本身就是全部记录，读取器按文件签名缓存，没变的库不会重读。
    const entries = await antigravityReader.collect({ onReadError: () => { complete = false; } });
    changed = ingestEntries(providerStore, entries, options);
  } else {
    const isClaude = provider === 'claude';
    const scope = claudeIdentity;
    let files;
    let listComplete = true;
    try {
      files = isClaude ? await listClaudeTranscripts({ strict: true }) : await listCodexTranscripts(true);
    } catch {
      files = isClaude ? await listClaudeTranscripts() : await listCodexTranscripts();
      listComplete = false;
    }
    const parser = isClaude ? parseClaudeTranscriptLines : parseCodexRolloutLines;
    const sourceOf = (file) => (isClaude ? `claude:${file.replace(/\.jsonl$/, '')}` : `codex:${transcriptBaseName(file)}`);
    // Claude：续接、分叉出来的会话会把旧记录整段抄进新文件，现扫按消息 id 跨文件去重（先读创建得早的），
    // 补扫也要这样，不然整份都是抄来的文件会再算一遍（3.0.2 的存档里 7 月 9 日因此多了约 320 万 token）。
    // 3.0.2 存下的 Claude 历史没这样去过重：整份重读一遍，读到的文件先清掉它以前记的再记（dedupe 记下版本，只做一次）。
    const rebuild = isClaude && providerStore.dedupe !== CLAUDE_HISTORY_DEDUPE && Object.keys(providerStore.days).length > 0;
    if (rebuild) providerStore.scanned = {};
    if (isClaude) files = await sortByBirth(files);
    if (!isClaude) {
      await preparingCodexHistory;
      preparingCodexHistory = null;
      const coldFiles = [];
      for (const file of files) {
        if (codexRolloutStartTs(file) >= cutoffTs) continue;
        const info = await fs.stat(file).catch(() => null);
        const prior = providerStore.scanned[sourceKeyOf(sourceOf(file))];
        if (info && historyScanNeeded(prior, fileSignature(info), cutoffDay)) coldFiles.push(file);
      }
      await warmCodexCache(coldFiles, codexTranscriptCache, codexHistoryCache, cutoffTs, { historyOnly: true });
    }
    const routed = new Set();
    const seenIds = new Set();
    let scanned = 0;
    const result = await backfillFiles(providerStore, files, {
      rebuild,
      cutoffDay,
      ingest: options,
      listComplete,
      stat: (file) => fs.stat(file),
      read: async (file, info) => {
        const cold = codexHistoryCache.get(file);
        if (cold && cold.fileSize === info.size && cold.mtimeMs === info.mtimeMs) return cold.entries;
        const recent = (isClaude ? claudeTranscriptCache : codexTranscriptCache).get(file);
        const start = isClaude ? null : codexRolloutStartTs(file);
        if (recent && start && start >= cutoffTs) return recent.entries;
        return readTranscriptOnce(file, parser, { strict: true });
      },
      sourceOf,
      // 整个文件都在窗口内的，交给现扫：Codex 看文件名里的创建时间，Claude 看文件的创建时间。
      inWindow: (file, info) => !rebuild && (isClaude ? claudeBirthMs(info) >= cutoffTs : (codexRolloutStartTs(file) ?? 0) >= cutoffTs),
      prepare: (raw, file, info) => {
        if (isClaude && scope !== claudeIdentity) throw new Error('Changed Claude account during history scan');
        if (isClaude) labelClaudeEntries(raw, file, claudeBirthMs(info), seenIds);
        const seen = isClaude ? seenIds : new Set();
        const entries = [];
        for (const entry of raw) {
          if (entry.copied) continue;
          if (entry.id) {
            if (seen.has(entry.id)) continue;
            seen.add(entry.id);
          }
          if (!isClaude) {
            entry.source = sourceOf(file);
            entry.sessionId ||= transcriptBaseName(file);
          }
          entries.push(entry);
        }
        const buckets = routeEntries(entries, provider, isClaude ? 'claude-code' : 'codex');
        for (const [id, rows] of buckets) {
          if (id === provider) continue;
          if (ingestEntries(store.providers[id], rows, { ...options, provider: id })) {
            queueDailyStoreSave();
            routed.add(id);
          }
        }
        return buckets.get(provider) || [];
      },
      tick: () => {
        if (++scanned % 10 === 0) queueDailyStoreSave(1000);
        return new Promise((resolve) => setImmediate(resolve));
      }
    });
    if (!isClaude) codexHistoryCache.clear();
    for (const id of routed) if (enabledExtraIds().includes(id)) refreshActivity(id).catch(() => {});
    complete = result.complete;
    changed = result.changed;
    progressed = result.progressed;
    // 整轮都读成了才算去完重（3.0.5，见 history-backfill.js 的 settleDedupe）。
    if (isClaude && providerStore.dedupe !== CLAUDE_HISTORY_DEDUPE) {
      settleDedupe(providerStore, { complete, version: CLAUDE_HISTORY_DEDUPE });
      progressed = true;
    }
  }
  const refresh = changed || providerStore.backfilled !== complete;
  if (refresh || progressed) {
    providerStore.backfilled = complete;
    queueDailyStoreSave(0);
  }
  return refresh;
}

// ---- 价格表自动更新（2.0.0，第 33 条） ----

const PRICE_TABLE_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const PRICE_CACHE_PATH = path.join(app.getPath('userData'), 'model-prices.json');
const PRICE_REFRESH_MS = 24 * 3600_000;
const PRICE_RETRY_MS = 3 * 3600_000;
let priceTable = { etag: null, fetchedAt: null, checkedAt: 0, error: null, entries: null };
let priceTableTimer = null;

async function loadCachedPriceTable() {
  try {
    const raw = JSON.parse(await fs.readFile(PRICE_CACHE_PATH, 'utf8'));
    const table = normalizeLiteLlmTable(raw?.entries);
    if (!table) return;
    priceTable = {
      etag: typeof raw.etag === 'string' ? raw.etag : null,
      fetchedAt: Number(raw.fetchedAt) || null,
      checkedAt: Number(raw.checkedAt) || 0,
      error: null,
      entries: table.entries
    };
    if (settings.priceAutoUpdate) setDynamicPrices({ models: table.models, fetchedAt: priceTable.fetchedAt });
  } catch {
    // 没有缓存：等第一次拉取，期间用内置表。
  }
}

function savePriceTableCache() {
  if (!priceTable.entries) return;
  writeFileAtomic(PRICE_CACHE_PATH, JSON.stringify({
    etag: priceTable.etag,
    fetchedAt: priceTable.fetchedAt,
    checkedAt: priceTable.checkedAt,
    source: PRICE_TABLE_URL,
    entries: priceTable.entries
  })).catch(() => {});
}

// 每天最多拉一次（带 ETag，没变化时服务器回 304、不传正文）；失败时 3 小时后再试，期间沿用上次的或内置表。
async function refreshPriceTable({ force = false } = {}) {
  if (!settings.priceAutoUpdate) return;
  const now = Date.now();
  const waitMs = priceTable.error ? PRICE_RETRY_MS : PRICE_REFRESH_MS;
  if (!force && now - priceTable.checkedAt < waitMs) return;
  let etag = null;
  try {
    const raw = await fetchJson(PRICE_TABLE_URL, {
      requestTimeoutMs: 30_000,
      allowNotModified: Boolean(priceTable.entries && priceTable.etag),
      headers: priceTable.entries && priceTable.etag ? { 'If-None-Match': priceTable.etag } : {},
      onResponse: (response) => {
        etag = response.headers.get('etag');
      }
    });
    priceTable.checkedAt = Date.now();
    priceTable.error = null;
    if (raw === null) {
      savePriceTableCache();
      return;
    }
    const table = normalizeLiteLlmTable(raw);
    if (!table) throw new Error(tr('errPriceTableInvalid'));
    priceTable = { etag, fetchedAt: priceTable.checkedAt, checkedAt: priceTable.checkedAt, error: null, entries: table.entries };
    setDynamicPrices({ models: table.models, fetchedAt: priceTable.fetchedAt });
    savePriceTableCache();
    rebuildActivityCosts();
  } catch (error) {
    priceTable.checkedAt = Date.now();
    priceTable.error = error?.message === tr('errPriceTableInvalid') ? error.message : requestErrorMessage(error, 'LiteLLM');
  } finally {
    sendSettings();
  }
}

// 价格变了：重建两边的活动数据，费用（包括存下来的旧日子）按新价重算。
function rebuildActivityCosts() {
  for (const id of enabledProviderIds(settings.providerSettings)) refreshActivity(id).catch(() => {});
}

function applyPriceTableSetting() {
  if (settings.priceAutoUpdate) {
    loadCachedPriceTable()
      .then(() => {
        rebuildActivityCosts();
        return refreshPriceTable();
      })
      .catch(() => {});
  } else {
    setDynamicPrices(null);
    rebuildActivityCosts();
  }
}

function priceTableSnapshot() {
  const info = pricingInfo();
  return {
    enabled: Boolean(settings.priceAutoUpdate),
    source: info.source,
    asOf: info.asOf,
    models: info.models,
    checkedAt: priceTable.checkedAt || null,
    error: priceTable.error
  };
}

// 每天最多列 5 个项目，其余并成「其他」。只给目录名，不给完整路径（手机端和云同步也会带上）。
const PROJECTS_PER_DAY = 5;

function summarizeProjects(projects) {
  const list = [...projects.values()].sort((a, b) => b.tokens - a.tokens);
  const head = list.slice(0, PROJECTS_PER_DAY);
  const rest = list.slice(PROJECTS_PER_DAY);
  const rows = head.map((item) => ({
    name: item.name,
    tokens: item.tokens,
    ioTokens: item.ioTokens,
    costUsd: roundCents(item.costUsd),
    sessions: item.sessions.size
  }));
  if (rest.length) {
    rows.push({
      name: null,
      other: rest.length,
      tokens: rest.reduce((sum, item) => sum + item.tokens, 0),
      ioTokens: rest.reduce((sum, item) => sum + item.ioTokens, 0),
      costUsd: roundCents(rest.reduce((sum, item) => sum + item.costUsd, 0)),
      sessions: rest.reduce((sum, item) => sum + item.sessions.size, 0)
    });
  }
  return rows;
}

// 把会话的工作目录归到项目：子目录并入同一批记录里出现过的上级目录
// （…/JerreaderUnified/iosApp → JerreaderUnified），但主目录和 Documents / Desktop 这类容器目录不当项目。
function createProjectResolver(cwds) {
  const home = os.homedir();
  const containers = new Set([home, ...['Documents', 'Desktop', 'Downloads', 'Developer', 'Projects', 'code']
    .map((name) => path.join(home, name)), '/']);
  const known = [...new Set(cwds.filter((cwd) => typeof cwd === 'string' && cwd))]
    .map((cwd) => cwd.replace(/\/+$/, '') || '/')
    .sort((a, b) => a.length - b.length);
  const cache = new Map();
  return (cwd) => {
    const raw = typeof cwd === 'string' && cwd ? cwd.replace(/\/+$/, '') || '/' : '';
    if (cache.has(raw)) return cache.get(raw);
    let result;
    if (!raw) {
      result = { key: '', name: null };
    } else {
      const root = known.find((candidate) => !containers.has(candidate)
        && candidate !== raw
        && raw.startsWith(`${candidate}/`)) || raw;
      result = { key: root, name: root === home ? '~' : path.basename(root) || root };
    }
    cache.set(raw, result);
    return result;
  };
}

function syncActivityWindows(provider) {
  const sources = {
    codex: () => [codexEntriesSnapshot.entries, state.tokenActivity, state.usage?.data],
    claude: () => [claudeEntriesSnapshot.entries, state.claudeActivity, state.claudeUsage?.data],
    antigravity: () => [antigravityEntriesSnapshot.entries, state.antigravityActivity, state.antigravityUsage?.data]
  };
  const [entries, activity, usage] = sources[provider]?.() || [harnessEntries.get(provider), sliceFor(state, provider, 'activity'), usageSliceFor(provider)?.data];
  if (!Array.isArray(entries) || !activity?.data) return;
  activity.data = {
    ...activity.data,
    fiveHourUnlimited: Boolean(usage?.fiveHourUnlimited),
    windows: buildWindowsWithAttribution(entries, usage, provider)
  };
}

function formatLocalIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function refreshClaudeRadar() {
  return refreshStateSlice('claude-radar', 'claudeRadar', async () => {
    try {
      const raw = await fetchJson(CLAUDE_RADAR_URL, { headers: { Referer: CLAUDE_RADAR_HOME } });
      const normalized = normalizeClaudeRadar(raw);
      await cacheRadarData('claude', normalized);
      return normalized;
    } catch (error) {
      if (error.code === 'invalid-json-response' || [404, 410].includes(error.status)) {
        // 数据源下线不是本机故障：带上错误码，渲染层据此显示成「暂不可用」而不是红色报错。
        const unavailable = new Error(tr('errClaudeRadarSourceUnavailable'));
        unavailable.code = 'radar-source-unavailable';
        throw unavailable;
      }
      throw error;
    }
  }, { formatError: (error) => requestErrorMessage(error, 'Claude Radar') });
}

// 官方状态页：只取相关组件；从正常变成部分/严重故障时提醒一次。
function refreshServiceStatus(provider) {
  const page = STATUS_PAGES[provider];
  if (!page) return Promise.resolve(null);
  return refreshStateSlice(`status-${provider}`, `${provider}Status`, async () => {
    const summary = normalizeStatusSummary(await fetchJson(page.url, { requestTimeoutMs: 10_000 }), provider);
    if (!summary) throw new Error(tr('errStatusInvalid'));
    return summary;
  }, {
    formatError: (error) => requestErrorMessage(error, PROVIDER_BY_ID[provider].label + ' Status'),
    onSettled: () => checkServiceStatusAlert(provider)
  });
}

function refreshServiceStatuses() {
  const jobs = enabledProviderIds(settings.providerSettings).filter(id => hasCapability(id, 'serviceStatus')).map(refreshServiceStatus);
  return Promise.all(jobs);
}

function checkServiceStatusAlert(provider) {
  const summary = state[`${provider}Status`]?.data;
  if (!summary || state[`${provider}Status`].status !== 'ok') return;
  const previous = alertState.status?.[provider] || 'none';
  alertState.status = { ...(alertState.status || {}), [provider]: summary.level };
  queueAlertStateSave();
  const serious = ['major', 'critical'].includes(summary.level);
  if (!serious || ['major', 'critical'].includes(previous) || !alertsActive()) return;
  const name = PROVIDER_BY_ID[provider]?.label || provider;
  const affected = summary.components.filter((item) => item.level !== 'none').map((item) => item.name);
  const detail = summary.incidents[0]?.name || affected.join(' / ') || summary.pageDescription;
  notify(tr('notifyStatusTitle', { name }), tr('notifyStatusBody', { detail }));
}

function normalizeClaudeRadar(raw) {
  const models = Array.isArray(raw?.iq?.models) ? raw.iq.models : [];
  const items = sortClaudeIqItems(models
    .map((model) => normalizeClaudeIqItem(model))
    .filter(Boolean));
  if (!items.length) throw new Error(tr('errRadarNoMetrics'));
  const quota = raw?.quota || {};

  return {
    updatedAt: raw?.updated_at || null,
    iqUpdatedAt: raw?.iq?.updated_at || null,
    items,
    quota: {
      updatedAt: quota.updated_at || null,
      baseH5: Number.isFinite(Number(quota.base_h5)) ? Number(quota.base_h5) : null,
      baseD7: Number.isFinite(Number(quota.base_d7)) ? Number(quota.base_d7) : null,
      usage: Array.isArray(quota.usage)
        ? quota.usage.map((row) => ({
            key: row?.key || '',
            usedPercent: clamp(Math.round(Number(row?.used_pct) || 0), 0, 100),
            resetText: row?.reset_text_zh || row?.reset_text_en || ''
          }))
        : [],
      chartLabel: quota?.chart?.label_zh || quota?.chart?.label_en || null,
      note: quota?.cal?.note || null
    },
    sourceUrl: CLAUDE_RADAR_HOME
  };
}

function normalizeClaudeIqItem(model) {
  if (!model) return null;
  const name = String(model.name || model.key || '').trim();
  if (!name) return null;
  const effortMatch = name.match(/\s+(xhigh|high|medium|low|minimal|max|ultra)$/i);
  const reasoningEffort = effortMatch ? effortMatch[1].toLowerCase() : '';
  const modelLabel = effortMatch ? name.slice(0, effortMatch.index).trim() : name;
  const iqSeries = Array.isArray(model.iq) ? model.iq : [];
  const passSeries = Array.isArray(model.pass) ? model.pass : [];
  const validSeries = Array.isArray(model.valid) ? model.valid : [];
  const invalidSeries = Array.isArray(model.invalid) ? model.invalid : [];
  const costSeries = Array.isArray(model.cost) ? model.cost : [];
  const timeSeries = Array.isArray(model.time) ? model.time : [];
  let latestIndex = -1;
  for (let index = iqSeries.length - 1; index >= 0; index -= 1) {
    if (iqSeries[index] !== null && iqSeries[index] !== undefined) {
      latestIndex = index;
      break;
    }
  }
  const score = Number(model.score ?? (latestIndex >= 0 ? iqSeries[latestIndex] : NaN));
  const passed = latestIndex >= 0 && Number.isFinite(Number(passSeries[latestIndex]))
    ? Number(passSeries[latestIndex])
    : null;
  const tasks = latestIndex >= 0 && Number.isFinite(Number(validSeries[latestIndex]))
    ? Number(validSeries[latestIndex])
    : null;
  const invalid = latestIndex >= 0 && Number.isFinite(Number(invalidSeries[latestIndex]))
    ? Number(invalidSeries[latestIndex])
    : 0;
  const costUsd = latestIndex >= 0 && Number.isFinite(Number(costSeries[latestIndex]))
    ? Number(costSeries[latestIndex])
    : null;
  const wallHours = latestIndex >= 0 && Number.isFinite(Number(timeSeries[latestIndex]))
    ? Number(timeSeries[latestIndex])
    : null;

  return {
    label: name,
    modelLabel,
    reasoningEffort,
    score: Number.isFinite(score) ? score : null,
    passed,
    tasks,
    invalid,
    costUsd,
    wallHours,
    averageCostUsd: costUsd,
    averageTaskSeconds: Number.isFinite(wallHours) ? wallHours * 3600 : null,
    averageTaskTimeHuman: null,
    sampleCount24h: iqSeries.filter((value) => value !== null && value !== undefined).length || null,
    latestAt: model.latest_at || null,
    status: invalid > 0 ? 'invalid' : claudeIqStatus(score)
  };
}

function sortClaudeIqItems(items) {
  return items.slice().sort((left, right) => {
    const capabilityOrder = claudeModelCapabilityRank(right.modelLabel) - claudeModelCapabilityRank(left.modelLabel);
    if (capabilityOrder !== 0) return capabilityOrder;

    const versionOrder = compareVersionParts(modelVersionParts(right.modelLabel), modelVersionParts(left.modelLabel));
    if (versionOrder !== 0) return versionOrder;

    const effortOrder = reasoningEffortRank(right.reasoningEffort) - reasoningEffortRank(left.reasoningEffort);
    if (effortOrder !== 0) return effortOrder;

    const modelOrder = left.modelLabel.localeCompare(right.modelLabel, 'en', { sensitivity: 'base' });
    if (modelOrder !== 0) return modelOrder;
    return (Date.parse(right.latestAt || '') || 0) - (Date.parse(left.latestAt || '') || 0);
  });
}

function claudeModelCapabilityRank(label) {
  const family = String(label || '').toLowerCase();
  if (family.includes('fable')) return 500;
  if (family.includes('mythos')) return 450;
  if (family.includes('opus')) return 400;
  if (family.includes('sonnet')) return 300;
  if (family.includes('haiku')) return 200;
  return 0;
}

function modelVersionParts(label) {
  const match = String(label || '').match(/\d+(?:\.\d+)*/);
  return match ? match[0].split('.').map((part) => Number(part) || 0) : [];
}

function compareVersionParts(left, right) {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function reasoningEffortRank(value) {
  const ranks = { ultra: 7, max: 6, xhigh: 5, high: 4, medium: 3, low: 2, minimal: 1 };
  return ranks[String(value || '').toLowerCase()] || 0;
}

function claudeIqStatus(score) {
  if (!Number.isFinite(score)) return 'unknown';
  // 阈值对齐 codexradar 的配色口径（105→绿、90→黄、75→红），两边同一把尺子。
  if (score >= 100) return 'green';
  if (score >= 85) return 'yellow';
  return 'red';
}

// ---- 额度采样：燃烧率预测 / 24h 曲线 / 阈值通知的共同底层 ----

const usageHistory = Object.fromEntries(PROVIDER_IDS.map((id) => [id, []]));
let usageHistorySaveTimer = null;
let usageHistoryCompactedAt = 0;
// 提醒状态落盘：重启后不会对同一个窗口重复提醒。provider → 窗口键 → 记录。
let alertState = { windows: {}, credentials: {}, status: {}, credits: {}, update: {} };
let alertStateSaveTimer = null;

const sampleAccounts = {};
const sampleArchive = {};
function selectSampleAccount(provider, key) {
  if (!key || key === sampleAccounts[provider]) return;
  const { archive, samples } = swapSamples(sampleArchive[provider], usageHistory[provider], sampleAccounts[provider], key, Date.now() - USAGE_HISTORY_RETENTION_MS);
  if (sampleAccounts[provider]) {
    // 渲染器只需知道两次读数是否属于同一账号。序号仅在内存里，不传账号标识。
    state.usageGeneration ??= {};
    state.usageGeneration[provider] = (state.usageGeneration[provider] || 0) + 1;
    sampleArchive[provider] = archive;
    usageHistory[provider] = samples;
    refreshUsageHistoryView(provider);
  }
  sampleAccounts[provider] = key;
  queueUsageHistorySave();
}
async function loadUsageHistory() {
  try {
    const raw = JSON.parse(await fs.readFile(USAGE_HISTORY_PATH, 'utf8'));
    for (const id of ['claude','codex']) if (raw.accounts?.[id]) sampleAccounts[id] = raw.accounts[id];
    const cutoff = Date.now() - USAGE_HISTORY_RETENTION_MS;
    for (const id of ['claude','codex']) sampleArchive[id] = normalizeArchive(raw.archived?.[id], cutoff);
    for (const provider of PROVIDER_IDS) {
      if (Array.isArray(raw?.[provider])) {
        usageHistory[provider] = raw[provider]
          .filter((s) => Number(s?.t) > cutoff)
          .sort((a, b) => a.t - b.t);
      }
    }
    usageHistory.antigravity = dropPlaceholderSamples(usageHistory.antigravity);
    compactUsageHistory();
  } catch {
    // 首次运行没有历史文件，正常。
  }
  for (const provider of PROVIDER_IDS) refreshUsageHistoryView(provider);
}

function queueUsageHistorySave() {
  if (usageHistorySaveTimer) return;
  usageHistorySaveTimer = setTimeout(() => {
    usageHistorySaveTimer = null;
    writeFileAtomic(USAGE_HISTORY_PATH, serializeUsageHistory()).catch(() => {});
    writeFileAtomic(LAST_USAGE_PATH, JSON.stringify(packUsageSlices())).catch(() => {});
  }, 30_000);
}

function serializeUsageHistory() {
  return JSON.stringify({ ...usageHistory, accounts: sampleAccounts, archived: sampleArchive });
}

// 最后一次成功读到的额度（4.1.0）。Antigravity 按分组另存一份，见 src/antigravity.js。
const LAST_USAGE_IDS = ['codex', 'claude', 'kimi', 'glm', 'minimax'];
const usageAccounts = {};
const usageKeyOf = (id) => (id === 'codex' ? 'usage' : `${id}Usage`);
const keyAccount = (key) => (key ? createHash('sha256').update(`usage:${key}`).digest('hex').slice(0, 24) : null);

function packUsageSlices() {
  return packLastUsage(LAST_USAGE_IDS.map((id) => ({ id, account: usageAccounts[id], slice: state[usageKeyOf(id)] })));
}

async function restoreLastUsage() {
  const raw = await readLocalJson(LAST_USAGE_PATH);
  if (!raw) return;
  for (const id of LAST_USAGE_IDS) {
    if (!isProviderEnabled(id, settings.providerSettings)) continue;
    const account = id === 'claude' ? claudeIdentity.key
      : id === 'codex' ? await getCodexRequestHeaders().then((headers) => codexIdentity(headers).account).catch(() => null)
        : keyAccount(await Promise.resolve(extraApiKey(id)).catch(() => null));
    const key = usageKeyOf(id);
    const slice = restoreSlice(raw, id, account, { staleAfterMs: STALE_AFTER_MS[key] || null });
    if (!slice) continue;
    usageAccounts[id] = account;
    state[key] = slice;
  }
}

// 退出前把排着队的采样和额度写下去，不丢最后半分钟。
function flushUsageHistorySync() {
  if (!usageHistorySaveTimer) return;
  clearTimeout(usageHistorySaveTimer);
  usageHistorySaveTimer = null;
  try {
    writeFileAtomicSync(USAGE_HISTORY_PATH, serializeUsageHistory());
    writeFileAtomicSync(LAST_USAGE_PATH, JSON.stringify(packUsageSlices()));
  } catch { /* 保留上一次完整的文件 */ }
}

// 超过 24 小时的样本压成 15 分钟一个（保留重置前的峰值），这样能留 30 天而文件不膨胀。
function compactUsageHistory(now = Date.now()) {
  usageHistoryCompactedAt = now;
  const boundary = now - USAGE_HISTORY_RAW_MS;
  for (const provider of PROVIDER_IDS) {
    const list = usageHistory[provider];
    const splitAt = list.findIndex((sample) => sample.t >= boundary);
    const older = splitAt === -1 ? list : list.slice(0, splitAt);
    if (older.length < 2) continue;
    const recent = splitAt === -1 ? [] : list.slice(splitAt);
    usageHistory[provider] = [...pace.compactSamples(older, USAGE_HISTORY_COMPACT_BUCKET_MS, ['five', 'week']), ...recent];
  }
}

// 官方给的小数（Claude 的 utilization_precise / percent_precise，一位小数）：留两位，没有就不记（3.0.7）。
function preciseValue(window) {
  const value = Number(window?.usedPrecise);
  return window && window.usedPrecise !== undefined && window.usedPrecise !== null && Number.isFinite(value)
    ? Math.round(value * 100) / 100
    : null;
}

function extraSampleValues(usage) {
  const used = {};
  const resets = {};
  const precise = {};
  for (const extra of Array.isArray(usage?.extraWindows) ? usage.extraWindows : []) {
    if (!extra?.name || extra.inactive || !Number.isFinite(extra.usedPercent)) continue;
    used[extra.name] = extra.usedPercent;
    if (extra.resetAt) resets[extra.name] = extra.resetAt;
    const value = preciseValue(extra);
    if (value !== null) precise[extra.name] = value;
  }
  if (!Object.keys(used).length) return {};
  return Object.keys(precise).length ? { ex: used, exr: resets, exp: precise } : { ex: used, exr: resets };
}

function recordUsageSample(provider) {
  const slice = provider === 'codex' ? state.usage : state[`${provider}Usage`];
  checkCredentialAlerts(provider, slice);
  if (slice.status !== 'ok' || !slice.data) return;
  const usage = slice.data;
  // 沿用的读数不是新的观察：不进曲线，也不触发提醒（4.1.0）。
  if (usage.heldAt) return;
  if (!hasCapability(provider, 'usageHistory') || (provider === 'deepseek' && !usage.secondaryWindow)) return;
  const now = Date.now();
  const week = Number.isFinite(usage.secondaryWindow?.usedPercent) && !usage.secondaryWindow.stale ? usage.secondaryWindow.usedPercent : null;
  // 周额度的小数另存在 wp（3.0.7）：week 仍是官方的整数，曲线、节奏、提醒都照旧用它；Cowork 按天分型号时用小数。
  const weekPrecise = week === null ? null : preciseValue(usage.secondaryWindow);
  const sample = {
    t: now,
    five: Number.isFinite(usage.primaryWindow?.usedPercent) && !usage.primaryWindow.stale ? usage.primaryWindow.usedPercent : null,
    week,
    ...(weekPrecise === null ? {} : { wp: weekPrecise }),
    fiveReset: usage.primaryWindow?.resetAt || null,
    weekReset: usage.secondaryWindow?.resetAt || null,
    ...extraSampleValues(usage)
  };
  const list = usageHistory[provider];
  const prev = list[list.length - 1];
  // 防止短时间连续刷新（如重启/手动连点）塞入大量重复点，导致 24h 曲线抽稀步长被拉大而误断线。
  const sameSample = ['antigravity', 'deepseek'].includes(provider)
    && prev
    && now - Number(prev.t) < 30_000
    && prev.five === sample.five
    && prev.week === sample.week
    && prev.wp === sample.wp
    && prev.fiveReset === sample.fiveReset
    && prev.weekReset === sample.weekReset
    && JSON.stringify(prev.ex || null) === JSON.stringify(sample.ex || null)
    && JSON.stringify(prev.exr || null) === JSON.stringify(sample.exr || null)
    && JSON.stringify(prev.exp || null) === JSON.stringify(sample.exp || null);
  if (!sameSample) {
    list.push(sample);
  }
  const cutoff = now - USAGE_HISTORY_RETENTION_MS;
  while (list.length && list[0].t < cutoff) list.shift();
  if (now - usageHistoryCompactedAt > 3600_000) compactUsageHistory(now);
  refreshUsageHistoryView(provider);
  checkUsageAlerts(provider, usage);
  if (provider !== 'deepseek') checkScheduleReminders(provider, usage);
  queueUsageHistorySave();
}

function historyPoint(sample) {
  const point = { t: sample.t, five: sample.five, week: sample.week };
  if (sample.ex) point.ex = sample.ex;
  return point;
}

function refreshUsageHistoryView(provider) {
  const now = Date.now();
  const cutoff = now - USAGE_HISTORY_VIEW_MS;
  const all = usageHistory[provider] || [];
  const recent = all.filter((s) => s.t >= cutoff);
  // IPC 只发近 24 小时并抽稀到 ≤200 个点，别把整份历史塞给渲染层。
  let view;
  if (provider === 'antigravity' && recent.length > USAGE_HISTORY_VIEW_POINTS) {
    // 按 8 分钟时间桶均匀压缩（保留重置前峰值），不会因为某段高密度刷点把其余时段跳抽断线。
    view = pace.compactSamples(recent, 8 * 60_000, ['five', 'week']);
  } else {
    const step = Math.max(1, Math.ceil(recent.length / USAGE_HISTORY_VIEW_POINTS));
    view = recent.filter((_, index) => index % step === 0 || index === recent.length - 1);
  }
  state.usageHistory[provider] = view.map(historyPoint);
  // 7 天视图：按小时压缩（重置前峰值保留），约 170–200 个点。
  const weekCutoff = now - USAGE_HISTORY_WEEK_VIEW_MS;
  const weekSamples = all.filter((s) => s.t >= weekCutoff);
  state.usageHistoryWeek[provider] = pace.compactSamples(weekSamples, 3600_000, ['five', 'week']).map(historyPoint);
}

async function loadAlertState() {
  try {
    const raw = JSON.parse(await fs.readFile(ALERT_STATE_PATH, 'utf8'));
    alertState = {
      windows: raw?.windows && typeof raw.windows === 'object' ? raw.windows : {},
      credentials: raw?.credentials && typeof raw.credentials === 'object' ? raw.credentials : {},
      status: raw?.status && typeof raw.status === 'object' ? raw.status : {},
      credits: raw?.credits && typeof raw.credits === 'object' ? raw.credits : {},
      update: raw?.update && typeof raw.update === 'object' ? raw.update : {}
    };
  } catch {
    alertState = { windows: {}, credentials: {}, status: {}, credits: {}, update: {} };
  }
}

function queueAlertStateSave() {
  if (alertStateSaveTimer) return;
  alertStateSaveTimer = setTimeout(() => {
    alertStateSaveTimer = null;
    writeFileAtomic(ALERT_STATE_PATH, JSON.stringify(alertState)).catch(() => {});
  }, 2_000);
}

function isSameAlertWindow(a, b) {
  return Boolean(a && b && Math.abs(a - b) <= ALERT_SAME_WINDOW_MS);
}

function alertTracker(provider, key) {
  const byProvider = alertState.windows[provider] || (alertState.windows[provider] = {});
  return byProvider[key] || (byProvider[key] = { resetAt: null, lastUsed: null, fired: [], paceFor: null, nearCap: false });
}

function alertWindowLabel(entry) {
  const group = entry.window?.group ? `${entry.window.group} ` : '';
  if (entry.key === 'five') return `${group}${tr('windowName5h')}`;
  if (entry.key === 'week') return `${group}${tr('windowNameWeek')}`;
  if (entry.window?.fold === 'five') return tr('windowNameScopedFive', { name: entry.window.label || entry.name || '' });
  return tr('windowNameScoped', { name: entry.window?.label || entry.name || '' });
}

function alertsActive() {
  return settings.notificationsEnabled && (Notification.isSupported() || Boolean(settings.webhookUrl));
}

function checkUsageAlerts(provider, usage) {
  const now = Date.now();
  const name = PROVIDER_BY_ID[provider]?.label || provider;
  const thresholds = alertThresholdList();
  const active = alertsActive();
  for (const entry of pace.listWindows(usage, { provider, now })) {
    // 沿用上次值的窗口（这次没读出来）不提醒。
    if (entry.window?.stale) continue;
    const tracker = alertTracker(provider, entry.key);
    const used = Number(entry.window.usedPercent);
    if (!Number.isFinite(used)) continue;
    const resetAt = Number(entry.window.resetAt) || null;
    const label = provider === 'deepseek' ? tr('budgetLabel') : alertWindowLabel(entry);

    // 新窗口：resetAt 明显往后挪了，或用量大幅回落。
    const movedOn = tracker.resetAt && resetAt && resetAt - tracker.resetAt > ALERT_SAME_WINDOW_MS;
    const dropped = Number.isFinite(tracker.lastUsed) && tracker.lastUsed - used >= 30;
    if (movedOn || dropped) {
      if (tracker.nearCap && active) {
        notify(tr('notifyResetTitle', { name }), tr('notifyResetBody', { name, window: label }));
      }
      tracker.fired = [];
      tracker.paceFor = null;
      tracker.nearCap = false;
    }
    if (resetAt) tracker.resetAt = resetAt;
    tracker.lastUsed = used;
    if (used >= 85) tracker.nearCap = true;

    const remaining = Math.max(0, 100 - used);
    const crossed = thresholds.filter((threshold) => remaining <= threshold);
    if (crossed.length) {
      const lowest = crossed[crossed.length - 1];
      if (!tracker.fired.includes(lowest)) {
        if (active) {
          const resetText = resetAt ? formatAlertTime(resetAt) : '--';
          if (remaining <= 0) {
            notify(
              tr('notifyExhaustedTitle', { name, window: label }),
              tr('notifyExhaustedBody', { window: label, time: resetText })
            );
          } else {
            notify(
              tr('notifyLowTitle', { name, window: label }),
              tr('notifyLowBody', { name, window: label, remaining })
            );
          }
        }
        tracker.fired = crossed;
      }
    } else if (tracker.fired.length && remaining > (thresholds[0] ?? 0) + 5) {
      tracker.fired = [];
    }

    // 预测型：按窗口内平均速度会在重置前用尽，而且提前量不小（≥ 窗口的 10%）。每个窗口只提醒一次。
    const p = entry.pace;
    if (
      settings.paceAlertsEnabled
      && p?.ready
      && p.tier === 'serious'
      && p.lastsUntilReset === false
      && p.elapsedPercent >= 15
      && used >= 25
      && remaining > (thresholds[0] ?? 0)
      && p.earlyByMs >= (entry.durationMs || 0) * 0.1
      // 不能用 !== 比较：resetAt 每次拉取都有抖动，全等判断会让条件持续满足时每次拉取都再提醒一次。
      && resetAt
      && !isSameAlertWindow(tracker.paceFor, resetAt)
    ) {
      tracker.paceFor = resetAt;
      if (active) {
        notify(
          tr('notifyPaceTitle', { name, window: label }),
          tr('notifyPaceBody', {
            window: label,
            used: Math.round(used),
            elapsed: Math.round(p.elapsedPercent),
            time: formatAlertTime(p.runOutAt),
            early: formatAlertDuration(p.earlyByMs)
          })
        );
      }
    }
  }
  queueAlertStateSave();
}

// 到点提醒（2.0.0，第 26 条）：重置卡快过期（提前 3 天、1 天各一次），周额度快重置而还剩不少（提前 12 小时一次）。
const CREDIT_EXPIRY_LEADS_MS = [72 * 3600_000, 24 * 3600_000];
const WEEKLY_RESET_LEAD_MS = 12 * 3600_000;
const WEEKLY_RESET_MIN_REMAINING = 20;

function checkManualReminders() {
  if (!settings.creditExpiryAlerts || !alertsActive()) return;
  for (const [provider, credits] of Object.entries(settings.manualCredits)) {
    if (credits.length && state.enabledProviders.includes(provider)) {
      checkScheduleReminders(provider, { resetCredits: { credits } }, Date.now(), true);
    }
  }
}

function checkScheduleReminders(provider, usage, now = Date.now(), manual = false) {
  if (!manual && provider !== 'codex' && provider !== 'claude') return;
  if (!usage || !alertsActive()) return;
  const name = PROVIDER_BY_ID[provider]?.label || provider;
  let changed = false;

  if (settings.creditExpiryAlerts) {
    for (const credit of usage.resetCredits?.credits || []) {
      // Codex 给 ISO 字符串，Claude 那边已经整理成毫秒数。
      const expiresAt = typeof credit?.expiresAt === 'number' ? credit.expiresAt : Date.parse(credit?.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= now) continue;
      // available 是现在就能用的；Claude 的 pending 是留着、到上限才能用的，过期了一样作废，也提醒。
      if (credit.status && credit.status !== 'available' && credit.status !== 'pending') continue;
      const key = manual ? `manual:${provider}:${expiresAt}` : `${provider}:${credit.expiresAt}:${credit.title || ''}`;
      const record = alertState.credits[key] || (alertState.credits[key] = { expiresAt, fired: [] });
      const due = CREDIT_EXPIRY_LEADS_MS.filter((lead) => expiresAt - now <= lead);
      if (!due.length || due.every((lead) => record.fired.includes(lead))) continue;
      record.fired = due;
      changed = true;
      notify(
        tr('notifyCreditExpiryTitle', { name }),
        tr('notifyCreditExpiryBody', {
          title: manual ? tr('manualCreditCount', { n: credit.count }) : credit.title || tr('resetCreditFallback'),
          time: formatAlertTime(expiresAt),
          left: formatAlertDuration(expiresAt - now)
        })
      );
    }
    for (const [key, record] of Object.entries(alertState.credits)) {
      if (!(Number(record?.expiresAt) > now - 7 * 86_400_000)) {
        delete alertState.credits[key];
        changed = true;
      }
    }
  }

  if (!manual && settings.weeklyResetReminder) {
    const week = usage.secondaryWindow;
    const resetAt = Number(week?.resetAt);
    const used = Number(week?.usedPercent);
    const remaining = 100 - used;
    if (
      Number.isFinite(resetAt) && resetAt > now && resetAt - now <= WEEKLY_RESET_LEAD_MS
      && Number.isFinite(used) && remaining >= WEEKLY_RESET_MIN_REMAINING
    ) {
      const tracker = alertTracker(provider, 'week');
      if (!isSameAlertWindow(tracker.resetReminderFor, resetAt)) {
        tracker.resetReminderFor = resetAt;
        changed = true;
        notify(
          tr('notifyWeekResetTitle', { name }),
          tr('notifyWeekResetBody', {
            remaining: Math.round(remaining),
            time: formatAlertTime(resetAt),
            left: formatAlertDuration(resetAt - now)
          })
        );
      }
    }
  }
  if (changed) queueAlertStateSave();
}

// 凭据失效（Claude CLI 登录过期 / Codex 401）只提醒一次，恢复后清掉标记。
function checkCredentialAlerts(provider, slice) {
  if (provider !== 'codex' && provider !== 'claude') return;
  const expired = provider === 'claude'
    ? slice.status === 'error' && CLAUDE_RECONNECT_CODES.has(slice.errorCode)
    : slice.status === 'error' && slice.errorCode === 'http-401';
  if (slice.status === 'ok') {
    if (alertState.credentials[provider]) {
      alertState.credentials[provider] = false;
      queueAlertStateSave();
    }
    return;
  }
  if (!expired || alertState.credentials[provider]) return;
  alertState.credentials[provider] = true;
  queueAlertStateSave();
  if (!alertsActive()) return;
  const name = PROVIDER_BY_ID[provider]?.label || provider;
  notify(
    tr('notifyCredentialTitle', { name }),
    provider === 'claude' ? tr('notifyCredentialBodyClaude', { command: CLAUDE_LOGIN_COMMAND }) : tr('notifyCredentialBodyCodex')
  );
}

function formatAlertTime(value) {
  const date = new Date(Number(value));
  if (Number.isNaN(date.getTime())) return '--';
  const sameDay = new Date().toDateString() === date.toDateString();
  return new Intl.DateTimeFormat(settings.language, sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
}

function formatAlertDuration(ms) {
  const minutes = Math.max(1, Math.round(Number(ms) / 60_000));
  if (minutes < 60) return tr('durationMinutes', { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return tr('durationHours', { n: hours });
  return tr('durationDays', { n: Math.round(hours / 24) });
}

// 通知对象被回收后点击就没反应了，显示期间保留引用。
const activeNotifications = new Set();

function notify(title, body, { webhook = true, onClick = null } = {}) {
  try {
    if (Notification.isSupported()) {
      const notification = new Notification({ title, body, silent: false });
      const release = () => activeNotifications.delete(notification);
      activeNotifications.add(notification);
      notification.on('click', () => {
        release();
        if (onClick) onClick();
        else revealPanel();
      });
      notification.on('close', release);
      notification.on('failed', release);
      notification.show();
      // 通知中心里留存的通知可能很久之后才被点，兜底释放避免一直累积。
      setTimeout(release, 6 * 60 * 60 * 1000).unref?.();
    }
  } catch {
    // 通知失败不影响主流程。
  }
  if (webhook && settings.webhookUrl) {
    sendWebhook(settings.webhookUrl, title, body).catch(() => {});
  }
}

async function sendWebhook(rawUrl, title, body) {
  const request = buildWebhookRequest(rawUrl, title, body);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    const response = await net.fetch(request.url, {
      method: 'POST',
      credentials: 'omit',
      signal: controller.signal,
      headers: {
        ...request.headers,
        'Content-Type': 'application/json; charset=utf-8',
        'User-Agent': `Glaudex/${app.getVersion()}`
      },
      body: request.body
    });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return { ok: true, kind: request.kind };
  } finally {
    clearTimeout(timer);
  }
}

async function testWebhook(rawUrl) {
  const url = normalizeWebhookUrl(rawUrl ?? settings.webhookUrl);
  if (!url) throw new Error(tr('webhookInvalid'));
  try {
    return await sendWebhook(url, tr('webhookTestTitle'), tr('webhookTestBody'));
  } catch (error) {
    throw new Error(requestErrorMessage(error, 'Webhook'));
  }
}

// ---- 全局快捷键 ----

function applyPanelHotkey() {
  globalShortcut.unregister(PANEL_HOTKEY);
  if (!settings.hotkeyEnabled) return;
  try {
    globalShortcut.register(PANEL_HOTKEY, togglePanel);
  } catch {
    // 快捷键被占用时静默失败。
  }
}

function enabledExtraIds() {
  return HARNESS_IDS.filter((id) => settings.providerSettings[id]?.enabled);
}

// ---- Kimi / GLM 的 API Key 存钥匙串（2.0.0，第 35 条） ----
// 和云同步密钥一样经 /usr/bin/security 读写：条目的访问控制信任的是 security 本身，
// 应用每次更新签名都会变，走这条路才不会每次升级都弹钥匙串授权框。
const API_KEY_PROVIDER_IDS = OPTIONAL_PROVIDER_IDS.filter((id) => PROVIDER_BY_ID[id]?.apiKey);
// 和 CLOUD_SYNC_KEYCHAIN_SERVICE 一样，改名后仍用旧名字，已存的 Kimi / GLM / Qwen Key 照常读得到。
const API_KEY_KEYCHAIN_SERVICE = 'Codex Menu Meter API Key';
const extraKeyStore = new Map();

async function readExtraKeychain(id) {
  try {
    const { stdout } = await execFileAsync('/usr/bin/security', [
      'find-generic-password', '-s', API_KEY_KEYCHAIN_SERVICE, '-a', id, '-w'
    ], { timeout: 5000, maxBuffer: 1024 * 1024 });
    return stdout.trim();
  } catch {
    return '';
  }
}

function writeExtraKeychain(id, key) {
  return writeKeychainSecret(API_KEY_KEYCHAIN_SERVICE, id, key);
}

async function deleteExtraKeychain(id) {
  try {
    await execFileAsync('/usr/bin/security', [
      'delete-generic-password', '-s', API_KEY_KEYCHAIN_SERVICE, '-a', id
    ], { timeout: 5000, maxBuffer: 1024 * 1024 });
  } catch {
    // 本来就没有。
  }
}

// 设置里有手机访问密钥，只给当前用户读写；先写临时文件再改名，写到一半退出也不会留下半截 JSON。
async function writeSettingsFile(value = settings) {
  await writeFileAtomic(SETTINGS_PATH, `${JSON.stringify(value, null, 2)}\n`);
}

// 启动时：旧版本存在设置文件里的明文密钥搬进钥匙串，搬成功才从文件里删；搬不动就先照旧用文件里的。
async function loadExtraApiKeys() {
  let migrated = false;
  for (const id of [...API_KEY_PROVIDER_IDS, 'qwen']) {
    const legacy = settings.providerSettings[id]?.apiKey || '';
    if (legacy) {
      try {
        await writeExtraKeychain(id, legacy);
        extraKeyStore.set(id, legacy);
        settings.providerSettings[id].apiKey = '';
        migrated = true;
      } catch {
        extraKeyStore.set(id, legacy);
      }
      continue;
    }
    extraKeyStore.set(id, await readExtraKeychain(id));
  }
  if (migrated) await writeSettingsFile().catch(() => {});
}

async function setExtraApiKey(id, rawKey) {
  if (!API_KEY_PROVIDER_IDS.includes(id) && !(id === 'qwen' && rawKey === '')) return { ok: false, error: 'unknown provider', settings: getSettingsSnapshot() };
  const key = typeof rawKey === 'string' ? rawKey.trim() : '';
  try {
    if (key) await writeExtraKeychain(id, key);
    else await deleteExtraKeychain(id);
  } catch {
    return { ok: false, error: tr('errKeychainWrite'), settings: getSettingsSnapshot() };
  }
  extraKeyStore.set(id, key);
  state[id + 'Usage'] = idleSlice();
  refreshBackoff.delete('extra-' + id);
  sendState();
  if (settings.providerSettings[id]?.apiKey) {
    settings.providerSettings[id].apiKey = '';
    await writeSettingsFile().catch(() => {});
  }
  await refreshJobs.get('extra-' + id);
  refreshBackoff.delete('extra-' + id);
  if (isProviderEnabled(id, settings.providerSettings)) refreshProvider(id).catch(() => {});
  sendSettings();
  return { ok: true, settings: getSettingsSnapshot() };
}

// ---- 新版本提示（2.0.0，第 30 条）：查 GitHub Releases，只提示、不下载不安装 ----
// 3.0.0 起仓库改名 WZR0821/Glaudex；旧地址 GitHub 会自动跳转，所以旧版本的更新检查也还能用。
const UPDATE_RELEASES_URL = 'https://api.github.com/repos/WZR0821/Glaudex/releases/latest';
const UPDATE_PAGE_PREFIX = 'https://github.com/WZR0821/Glaudex/';
const UPDATE_CHECK_MS = 12 * 3600_000;
const UPDATE_RETRY_MS = 3600_000;
const STARTUP_CHECK_DELAY_MS = 45_000;
const PERIODIC_CHECK_MS = 3600_000;
const updateRuntime = { status: 'idle', error: null };

function compareSemver(a, b) {
  const pa = String(a || '').split('.').map((part) => Number.parseInt(part, 10) || 0);
  const pb = String(b || '').split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

function normalizeRelease(raw) {
  const tag = String(raw?.tag_name || '').trim();
  const version = tag.replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || raw?.draft || raw?.prerelease) return null;
  const url = typeof raw.html_url === 'string' && raw.html_url.startsWith(UPDATE_PAGE_PREFIX)
    ? raw.html_url
    : `${UPDATE_PAGE_PREFIX}releases/latest`;
  return { version, url, publishedAt: Date.parse(raw.published_at) || null };
}

function openReleasePage() {
  const url = alertState.update?.latest?.url;
  shell.openExternal(typeof url === 'string' && url.startsWith(UPDATE_PAGE_PREFIX) ? url : `${UPDATE_PAGE_PREFIX}releases/latest`);
}

async function checkForUpdate({ force = false } = {}) {
  if ((!force && !settings.updateCheckEnabled) || updateRuntime.status === 'checking') return;
  const record = alertState.update || (alertState.update = {});
  const now = Date.now();
  const waitMs = updateRuntime.status === 'error' ? UPDATE_RETRY_MS : UPDATE_CHECK_MS;
  if (!force && now - (Number(record.checkedAt) || 0) < waitMs) return;
  updateRuntime.status = 'checking';
  updateRuntime.error = null;
  sendSettings();
  let etag = null;
  try {
    const conditional = Boolean(record.etag && record.latest);
    const raw = await fetchJson(UPDATE_RELEASES_URL, {
      requestTimeoutMs: 15_000,
      allowNotModified: conditional,
      headers: {
        Accept: 'application/vnd.github+json',
        ...(conditional ? { 'If-None-Match': record.etag } : {})
      },
      onResponse: (response) => {
        etag = response.headers.get('etag');
      }
    });
    if (raw !== null) {
      const latest = normalizeRelease(raw);
      if (!latest) throw new Error(tr('errInvalidJsonResponse'));
      record.latest = latest;
      record.etag = etag;
    }
    record.checkedAt = Date.now();
    updateRuntime.status = 'ready';
    const latest = record.latest;
    if (
      latest && compareSemver(latest.version, app.getVersion()) > 0
      && record.notifiedVersion !== latest.version && settings.notificationsEnabled
    ) {
      record.notifiedVersion = latest.version;
      notify(
        tr('notifyUpdateTitle', { version: latest.version }),
        tr('notifyUpdateBody', { current: app.getVersion() }),
        { webhook: false, onClick: openReleasePage }
      );
    }
  } catch (error) {
    record.checkedAt = Date.now();
    updateRuntime.status = 'error';
    updateRuntime.error = requestErrorMessage(error, 'GitHub');
  } finally {
    queueAlertStateSave();
    sendSettings();
  }
}

function updateSnapshot() {
  const record = alertState.update || {};
  const latest = record.latest || null;
  return {
    enabled: Boolean(settings.updateCheckEnabled),
    current: app.getVersion(),
    status: updateRuntime.status,
    error: updateRuntime.error,
    checkedAt: Number(record.checkedAt) || null,
    latest,
    available: Boolean(latest && compareSemver(latest.version, app.getVersion()) > 0)
  };
}

// ---- 一键复制诊断信息（2.0.0，第 31 条） ----
// 只放版本、开关、各数据源的状态和报错、文件数量；不放 token 数字、费用、密钥、推送地址、手机访问密钥和云同步账号。
const DIAGNOSTIC_SLICES = [
  'usage', 'tokenActivity', 'radar', 'codexStatus',
  'claudeUsage', 'claudeActivity', 'claudeRadar', 'claudeStatus',
  'antigravityUsage', 'antigravityActivity',
  ...HARNESS_IDS.flatMap(id => [id + 'Usage', id + 'Activity', id + 'Status'])
];

function redactDiagnostic(value) {
  const home = os.homedir();
  return String(value ?? '')
    .split(home).join('~')
    .replace(/(token|key|secret|password|authorization)=([^&\s]+)/gi, '$1=…')
    .replace(/\b(sk-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g, '$1…');
}

function diagnosticTime(ms) {
  return Number.isFinite(Number(ms)) && Number(ms) > 0 ? new Date(Number(ms)).toISOString() : '-';
}

async function buildDiagnostics() {
  const lines = [];
  const push = (text) => lines.push(redactDiagnostic(text));
  push(`Glaudex ${app.getVersion()} · ${process.arch} · ${app.isPackaged ? 'packaged' : 'dev'}`);
  push(`Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`);
  push(`macOS ${typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : '?'} · Darwin ${os.release()}`);
  push(`Generated ${new Date().toISOString()} · language ${settings.language} · appearance ${settings.appearance}`);
  push(`Providers: ${state.enabledProviders.join(', ')} (showing ${state.provider})`);
  push('');
  push('Data sources:');
  for (const key of DIAGNOSTIC_SLICES) {
    const slice = state[key];
    if (!slice || slice.status === 'idle') continue;
    push(`  ${key}: ${slice.status} · fetched ${diagnosticTime(slice.fetchedAt)}${slice.error ? ` · ${slice.error}` : ''}`);
  }
  push('');
  push('Local logs:');
  try {
    const claudeFiles = await listClaudeTranscripts();
    const coworkFiles = claudeFiles.filter((file) => isCoworkTranscript(file)).length;
    push(`  Claude transcripts: ${claudeFiles.length} files, ${coworkFiles} from Cowork (${claudeTranscriptCache.size} cached)`);
  } catch (error) {
    push(`  Claude transcripts: ${error?.message || error}`);
  }
  try {
    const codexFiles = await listCodexTranscripts();
    const compressed = codexFiles.filter((file) => isCompressedTranscript(file)).length;
    push(`  Codex rollouts: ${codexFiles.length} files, ${compressed} compressed (${codexTranscriptCache.size} cached)`);
  } catch (error) {
    push(`  Codex rollouts: ${error?.message || error}`);
  }
  try {
    const conversations = (await fs.readdir(path.join(antigravityReader.root, 'conversations'))).filter((name) => name.endsWith('.db'));
    push(`  Antigravity conversations: ${conversations.length} files (${antigravityReader.cacheSize()} cached)`);
  } catch {
    push('  Antigravity conversations: none');
  }
  const store = dailyStore;
  for (const provider of ACTIVITY_PROVIDER_IDS) {
    const providerStore = store?.providers?.[provider];
    if (!providerStore) continue;
    push(`  History ${provider}: ${Object.keys(providerStore.days).length} days from ${providerStore.coverageStart || '-'} · backfilled ${providerStore.backfilled ? 'yes' : 'no'}${historyBackfill.running === provider ? ' (running)' : ''}`);
  }
  push('');
  const prices = priceTableSnapshot();
  push(`Prices: ${prices.source} · ${prices.asOf} · ${prices.models} models · auto-update ${prices.enabled ? 'on' : 'off'} · checked ${diagnosticTime(prices.checkedAt)}${prices.error ? ` · ${prices.error}` : ''}`);
  push(`Alerts: notifications ${settings.notificationsEnabled ? 'on' : 'off'} (system ${Notification.isSupported() ? 'supported' : 'unsupported'}) · thresholds ${settings.alertThresholds} · pace ${settings.paceAlertsEnabled ? 'on' : 'off'} · credit expiry ${settings.creditExpiryAlerts ? 'on' : 'off'} · weekly reset ${settings.weeklyResetReminder ? 'on' : 'off'} · webhook ${settings.webhookUrl ? 'set' : 'none'}`);
  push(`Mobile: ${settings.mobileEnabled ? 'on' : 'off'} · scope ${settings.mobileListenScope} · server ${mobileRuntime.running ? 'running' : 'stopped'} · cloud sync ${settings.cloudSyncEnabled ? cloudSyncRuntime.status || 'on' : 'off'}`);
  push(`API keys: ${API_KEY_PROVIDER_IDS.map((id) => `${id} ${extraKeyStore.get(id) ? 'keychain' : settings.providerSettings[id]?.apiKey ? 'file' : 'none'}`).join(' · ')}`);
  const update = updateSnapshot();
  push(`Update check: ${update.enabled ? 'on' : 'off'} · ${update.status} · latest ${update.latest?.version || '-'}${update.error ? ` · ${update.error}` : ''}`);
  return lines.join('\n');
}

function extraApiKey(id) {
  return extraKeyStore.get(id) || settings.providerSettings[id]?.apiKey || discoverKey(id);
}

function extraError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

const scanHarnesses = createScanner();
const scanHarnessHistory = createScanner();
const harnessEntries = new Map();

function applyBudget(id) {
  if (id !== 'deepseek') return;
  const slice = state.deepseekUsage;
  const activity = state.deepseekActivity.data;
  if (!activity) return;
  const budget = monthlyBudget([...(activity.history?.days || []), ...activity.days],
    settings.monthlyBudget, settings.budgetCurrency);
  if (budget && (activity.incomplete || activity.history?.status !== 'ready' && new Date().getDate() > ACTIVITY_WINDOW_DAYS)) budget.partial = true;
  if (!slice.data && !budget) return;
  slice.data ||= { localOnly: true, extraWindows: [] };
  slice.data.secondaryWindow = budget;
}

function refreshActivity(id, { force = false } = {}) {
  if (id === 'codex') return refreshTokenActivity();
  if (id === 'claude') return refreshClaudeActivity();
  if (id === 'antigravity') return refreshAntigravityActivity();
  return refreshStateSlice(id + '-activity', id + 'Activity', async () => {
    const [native] = await Promise.all([
      scanHarnesses(enabledExtraIds(), activityWindowStartTs(), settings.harnessDirs, { force }),
      collectClaudeEntries(), collectCodexEntries()
    ]);
    const entries = [native, claudeEntriesSnapshot.buckets, codexEntriesSnapshot.buckets]
      .flatMap(buckets => buckets?.get(id) || []);
    harnessEntries.set(id, entries);
    const usage = usageSliceFor(id)?.data;
    const activity = await attachHistory(id, buildLocalActivity(entries, id + '_local', usage), entries);
    activity.harnesses = [...new Set(entries.map(entry => entry.harness))];
    activity.incomplete = native.failures.has(id) || native.sharedFailures.size > 0;
    if (native.failures?.has(id)) activity.history.status = 'pending';
    return attachRecap(id, activity, entries, usage);
  }, {
    onSettled() {
      applyBudget(id);
      if (id === 'deepseek') recordUsageSample(id);
      updateTrayTitle();
    },
    formatError: () => tr('errLocalHarness')
  });
}

function refreshExtraUsage(id) {
  return refreshStateSlice(`extra-${id}`, `${id}Usage`, () => readExtraUsage(id), {
    formatError: (error) => extraUsageErrorMessage(id, error),
    onSettled: () => {
      applyBudget(id);
      recordUsageSample(id);
      syncActivityWindows(id);
      updateTrayTitle();
      scheduleResetRefresh();
    }
  });
}

function refreshEnabledExtras(options) {
  return Promise.all(enabledExtraIds().map(id => refreshProvider(id, options)));
}

async function readExtraUsage(id) {
  if (id === 'kimi') return readKimiUsage();
  if (id === 'glm') return readGlmUsage();
  if (id === 'qwen') return { localOnly: true, extraWindows: [] };
  const key = await extraApiKey(id);
  usageAccounts[id] = keyAccount(key);
  if (!key && id === 'deepseek') return { localOnly: true, extraWindows: [] };
  if (!key) throw extraError('no-api-key');
  const headers = { Authorization: 'Bearer ' + key };
  if (id === 'deepseek') {
    const raw = await fetchJson('https://api.deepseek.com/user/balance', { headers });
    const usage = normalizeBalance(raw, settings.budgetCurrency);
    if (!usage) throw extraError('bad-data');
    return usage;
  }
  if (id === 'minimax') {
    return readRegionalUsage('minimax', ['https://api.minimax.io/v1/token_plan/remains',
      'https://api.minimaxi.com/v1/token_plan/remains'], headers, normalizeMiniMax);
  }
  throw extraError('bad-data');
}

function extraUsageErrorMessage(id, error) {
  if (error?.code === 'no-api-key') return tr('errNoApiKey');
  if (error?.code === 'qwen-no-api') return tr('errQwenNoApi');
  return requestErrorMessage(error, EXTRA_PROVIDER_META[id].name);
}

async function readKimiUsage() {
  const apiKey = await extraApiKey('kimi');
  usageAccounts.kimi = keyAccount(apiKey);
  if (!apiKey) throw extraError('no-api-key');
  const headers = { Authorization: `Bearer ${apiKey}`, 'User-Agent': 'KimiCLI/1.6' };
  let raw;
  try {
    raw = await fetchJson(`${KIMI_USAGE_BASE}/usages`, { headers });
  } catch (error) {
    if (error?.status !== 404) throw error;
    raw = await fetchJson(`${KIMI_USAGE_BASE}/usage`, { headers });
  }
  const usage = normalizeKimiUsage(raw);
  if (!usage) throw extraError('bad-data');
  return usage;
}

const regionalEndpoints = new Map();
async function readRegionalUsage(id, urls, headers, normalize) {
  const file = path.join(app.getPath('userData'), id + '-endpoint.json');
  const first = regionalEndpoints.get(id) ?? ((await readLocalJson(file))?.index === 1 ? 1 : 0);
  const { usage, index } = await readQuotaEndpoints(urls, first, url => fetchJson(url, { headers }), normalize);
  regionalEndpoints.set(id, index);
  if (first !== index) await writeFileAtomic(file, JSON.stringify({ index })).catch(() => {});
  return usage;
}

async function readGlmUsage() {
  const apiKey = await extraApiKey('glm');
  usageAccounts.glm = keyAccount(apiKey);
  if (!apiKey) throw extraError('no-api-key');
  return readRegionalUsage('glm', GLM_QUOTA_URLS, { Authorization: apiKey }, normalizeGlmUsage);
}

function formatBalance(balance) {
  return (balance.total < 0 ? '-' : '') + (balance.currency === 'USD' ? '$' : '¥') + Math.abs(balance.total).toFixed(2);
}

function updateTrayTitle() {
  if (!tray) return;
  if (HARNESS_IDS.includes(state.provider)) {
    const meta = EXTRA_PROVIDER_META[state.provider];
    const usage = state[`${state.provider}Usage`].data;
    const parts = [];
    const balance = usage?.balance;
    if (balance) parts.push(formatBalance(balance));
    const primary = usage?.primaryWindow?.remainingPercent;
    const secondary = usage?.secondaryWindow?.remainingPercent;
    if (Number.isFinite(primary)) parts.push(tr('trayFive', { p: `${primary}%` }));
    if (Number.isFinite(secondary)) parts.push(tr(state.provider === 'deepseek' ? 'trayBudget' : 'trayWeek', { p: `${secondary}%` }));
    const today = sliceFor(state, state.provider, 'activity')?.data?.days?.find(day => day.day === formatLocalIsoDate(new Date()));
    if (!parts.length && today) parts.push(Intl.NumberFormat('en', { notation: 'compact' }).format(today.tokens) + ' tok');
    const title = parts.length ? `${meta.tag} ${parts.join('  ')}` : `${meta.tag} --`;
    tray.setTitle(title);
    tray.setToolTip(title);
    return;
  }
  const provider = state.provider === 'claude' || state.provider === 'antigravity' ? state.provider : 'codex';
  const usage = usageSliceFor(provider)?.data;
  const primary = usage?.primaryWindow?.remainingPercent;
  const secondary = usage?.secondaryWindow?.remainingPercent;
  const primaryText = usage?.fiveHourUnlimited ? '∞' : Number.isFinite(primary) ? `${primary}%` : '--';
  const secondaryText = Number.isFinite(secondary) ? `${secondary}%` : '--';
  tray.setTitle(tr(TRAY_KEYS[provider].title, { p: primaryText, s: secondaryText }));
  tray.setToolTip(createTrayTooltip(usage, provider));
}

const TRAY_KEYS = {
  codex: { title: 'trayCodex', loading: 'trayTipLoadingCodex', tip: 'trayTipCodex' },
  claude: { title: 'trayClaude', loading: 'trayTipLoadingClaude', tip: 'trayTipClaude' },
  antigravity: { title: 'trayAntigravity', loading: 'trayTipLoadingAntigravity', tip: 'trayTipAntigravity' }
};

function createTrayTooltip(usage, provider) {
  const keys = TRAY_KEYS[provider] || TRAY_KEYS.codex;
  const limit = usage?.limitReached ? tr('trayTipLimit') : '';
  if (usage?.fiveHourUnlimited) {
    return tr('trayTipCodexUnlimited', { s: usage.secondaryWindow?.remainingPercent ?? '--', limit });
  }
  if (!usage?.primaryWindow) return tr(keys.loading);
  return tr(keys.tip, {
    p: usage.primaryWindow.remainingPercent,
    s: usage.secondaryWindow?.remainingPercent ?? '--',
    limit
  });
}

async function getTouchBarHelperPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'touchbar-helper'),
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'native', 'touchbar-helper'),
    path.join(__dirname, '..', 'native', 'touchbar-helper')
  ];

  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try the next known packaging layout.
    }
  }

  return null;
}

async function ensureTouchBarHelper() {
  if (process.platform !== 'darwin') return;
  if (process.env.CMM_DISABLE_TOUCHBAR === '1') return;
  if (touchBarHelper && !touchBarHelper.killed) return;

  const helperPath = await getTouchBarHelperPath();
  if (!helperPath) {
    touchBarLog('helper not found');
    return;
  }

  touchBarHelper = spawn(helperPath, [TOUCHBAR_STATE_PATH, String(process.pid)], {
    stdio: ['pipe', 'pipe', 'ignore'],
    detached: false
  });
  touchBarHelperOutput = '';
  touchBarHelper.stdout?.setEncoding('utf8');
  touchBarHelper.stdout?.on('data', handleTouchBarHelperOutput);
  touchBarLog(`started ${helperPath} pid=${touchBarHelper.pid || 'unknown'}`);
  touchBarHelper.on('error', (error) => {
    touchBarLog(`spawn error: ${error.message}`);
    touchBarHelper = null;
  });
  touchBarHelper.on('exit', () => {
    touchBarLog('helper exited');
    touchBarHelperOutput = '';
    touchBarHelper = null;
  });
  touchBarHelper.unref();
}

async function requestTouchBarPresentation() {
  if (process.platform !== 'darwin' || process.env.CMM_DISABLE_TOUCHBAR === '1') return;
  touchBarPresentPending = true;
  try {
    await ensureTouchBarHelper();
    const helper = touchBarHelper;
    if (!touchBarPresentPending || !helper?.stdin?.writable) return;
    helper.stdin.write('present\n');
    touchBarPresentPending = false;
  } catch {
    // Touch Bar support is optional; retry on the next panel opening.
  }
}

function handleTouchBarHelperOutput(chunk) {
  touchBarHelperOutput += String(chunk || '');
  const lines = touchBarHelperOutput.split('\n');
  touchBarHelperOutput = lines.pop() || '';
  for (const line of lines) {
    const message = line.trim();
    if (message === 'pointer-down') handleGlobalPointerDown();
    // 点 Touch Bar 上的额度块：打开面板（已经开着就不动）并刷新当前平台，和面板里的刷新按钮走同一条路。
    if (message === 'touchbar-open-panel') {
      touchBarLog(message);
      revealPanel();
      refreshProvider(state.provider, { force: true }).catch((error) => touchBarLog(`refresh failed: ${error.message}`));
    }
    if (message.startsWith('touchbar-provider:')) {
      touchBarLog(message);
      selectProvider(message.slice('touchbar-provider:'.length), { source: 'manual' }).catch((error) => {
        touchBarLog(`provider sync failed: ${error.message}`);
      });
    }
    if (message.startsWith('foreground-app:')) {
      const [bundleId = '', name = '', bundlePath = '', pid = ''] = message
        .slice('foreground-app:'.length)
        .split('\t');
      handleForegroundApplication({ bundleId, name, bundlePath, pid });
    }
  }
}

// Touch Bar、通知点击等「打开面板」入口：已经开着就不动，正在关闭则撤销关闭。
function revealPanel() {
  if (!panel || panel.isDestroyed()) createPanel();
  if (panelClosing || !panel.isVisible()) showPanelAnimated();
}

function handleForegroundApplication(identity) {
  foregroundProviderTracker.update(identity);
  applyForegroundProvider();
}

function applyForegroundProvider() {
  if (!settings.autoSwitchProvider) return;
  const provider = foregroundProviderTracker.recommendedProvider();
  if (!provider || !isProviderEnabled(provider, settings.providerSettings)) return;
  if (provider === state.provider) return;
  touchBarLog(`foreground-provider:${provider}`);
  selectProvider(provider, { source: 'foreground' }).catch((error) => {
    touchBarLog(`foreground sync failed: ${error.message}`);
  });
}

function handleGlobalPointerDown() {
  if (!panel || panel.isDestroyed() || !panel.isVisible()) return;
  if (Date.now() - panelShownAt < POINTER_OPEN_GRACE_MS) return;
  const cursor = screen.getCursorScreenPoint();
  if (isPointInsideBounds(cursor, panel.getBounds(), PANEL_HOVER_PADDING)) return;
  const trayBounds = tray?.getBounds();
  if (trayBounds && isPointInsideBounds(cursor, trayBounds, 2)) return;
  hidePanelAnimated();
}

function stopTouchBarHelper() {
  touchBarPresentPending = false;
  if (!touchBarHelper || touchBarHelper.killed) return;
  touchBarHelper.kill();
  touchBarHelper = null;
}

function queueTouchBarStateWrite() {
  if (process.platform !== 'darwin') return;
  if (touchBarStateTimer) clearTimeout(touchBarStateTimer);
  touchBarStateTimer = setTimeout(() => {
    touchBarStateTimer = null;
    writeTouchBarState();
  }, 80);
}

function touchBarLog(message) {
  const line = `${new Date().toISOString()} ${message}\n`;
  fs.mkdir(path.dirname(TOUCHBAR_LOG_PATH), { recursive: true })
    .then(async () => {
      const stat = await fs.stat(TOUCHBAR_LOG_PATH).catch(() => null);
      if (stat?.size > 1024 * 1024) await fs.rename(TOUCHBAR_LOG_PATH, TOUCHBAR_LOG_PATH + '.1');
    })
    .then(() => fs.appendFile(TOUCHBAR_LOG_PATH, line, 'utf8'))
    .catch(() => {});
}

let lastTouchBarSignature = null;

async function writeTouchBarState() {
  try {
    const payload = createTouchBarPayload();
    // updatedAt 每次都变，比较时剔除，内容没变就不写盘，减少无谓的磁盘唤醒。
    const signature = JSON.stringify({ ...payload, updatedAt: null });
    if (signature !== lastTouchBarSignature) {
      lastTouchBarSignature = signature;
      await writeFileAtomic(TOUCHBAR_STATE_PATH, `${JSON.stringify(payload, null, 2)}\n`);
    }
    await ensureTouchBarHelper();
  } catch {
    // Touch Bar support is optional; the menu-bar app should keep running if this fails.
  }
}

function createTouchBarPayload() {
  const providers = Object.fromEntries(state.enabledProviders.map((provider) => {
    const meta = PROVIDER_BY_ID[provider];
    if (provider === 'codex') {
      return [provider, createTouchBarProviderPayload(
        meta.tag,
        state.usage.data,
        state.radar.data?.modelIq?.items || [],
        provider
      )];
    }
    if (provider === 'claude') {
      return [provider, createTouchBarProviderPayload(
        meta.tag,
        state.claudeUsage.data,
        state.claudeRadar.data?.items || [],
        provider
      )];
    }
    return [provider, createTouchBarProviderPayload(
      meta.tag,
      state[`${provider}Usage`]?.data,
      [],
      provider
    )];
  }));

  return {
    updatedAt: Date.now(),
    preferredProvider: state.provider,
    providerOrder: state.enabledProviders,
    providerColors: Object.fromEntries(state.enabledProviders.map(id => [id, PROVIDER_BY_ID[id].accentDark])),
    providers
  };
}

// 界面上的分组名：Gemini 组写 Antigravity，Claude/GPT 合组写 GPT/Claude（和卡片右上角一致）。
function antigravityGroupLabel(group) {
  const text = String(group || '').trim();
  if (!text) return '';
  if (/^gemini$/i.test(text)) return 'Antigravity';
  if (/claude/i.test(text) && /gpt/i.test(text)) return 'GPT/Claude';
  return text.slice(0, 24);
}

function touchBarAntigravityGroup(group) {
  const text = String(group || '').trim();
  if (!text) return '';
  if (/^gemini$/i.test(text)) return '';
  if (/claude/i.test(text) && /gpt/i.test(text)) return 'GPT/Claude';
  if (/claude/i.test(text)) return 'Claude';
  if (/gpt/i.test(text)) return 'GPT';
  return text.slice(0, 12);
}

function buildAntigravityTouchBarUsage(usage) {
  const primary = usage?.primaryWindow || null;
  const secondary = usage?.secondaryWindow || null;
  // 和 Claude 的三栏布局统一（5h | 7d | GPT/Claude）：
  // 主平台（Antigravity/Gemini）显示 5h 和 7d，第三栏只放 GPT/Claude 的 7d，不再分页。
  const primaryGroup = touchBarAntigravityGroup(primary?.group);
  const weekExtra = (usage?.extraWindows || []).find((item) => item && item.fold === 'week' && String(item.name || '').trim())
    || (usage?.extraWindows || []).find((item) => item && item.fold !== 'five' && String(item.name || '').trim())
    || null;
  const extra = weekExtra
    ? [touchBarQuota(
        touchBarAntigravityGroup(weekExtra.group || weekExtra.label || weekExtra.name) || 'GPT/Claude',
        weekExtra,
        { key: `extra:${String(weekExtra.name).trim()}`, provider: 'antigravity' }
      )]
    : [];
  return {
    five: touchBarQuota(primaryGroup ? `${primaryGroup} 5h` : '5h', primary, { key: 'five', provider: 'antigravity' }),
    week: touchBarQuota('7d', secondary, { key: 'week', provider: 'antigravity' }),
    extra
  };
}

function createTouchBarProviderPayload(label, usage, iqItems, provider) {
  const latestItems = provider === 'codex' ? mergeCatalogItems(iqItems, codexModelCatalog) : [];
  const newestModels = [...new Set(latestItems.filter((item) => item.isLatest).map((item) => item.modelLabel))]
    .sort(compareModelVersions).slice(0, 3);
  const firstPage = newestModels.map((modelLabel) => latestItems.find((item) => item.modelLabel === modelLabel && item.reasoningEffort === 'max')
    || latestItems.find((item) => item.modelLabel === modelLabel)).filter(Boolean);
  const secondPage = [['sol', 'medium'], ['terra', 'max'], ['luna', 'max']]
    .map(([family, effort]) => latestFamilyItem(latestItems, family, effort)).filter(Boolean);
  const displayItems = provider === 'codex'
    ? [...firstPage, ...secondPage]
    : iqItems.slice().sort((a, b) => compareModelVersions(a.modelLabel, b.modelLabel)).slice(0, 6);

  if (provider === 'qwen' || provider === 'deepseek' || (HARNESS_IDS.includes(provider) && !usage)) {
    const windows = sliceFor(state, provider, 'activity')?.data?.windows;
    const tokenBlock = (name, w) => ({ label: name, display: w ? Intl.NumberFormat('en', { notation: 'compact' }).format(w.tokens) + ' tok' : '--' });
    return { label, iq: [], usage: {
      five: usage?.balance ? { label: 'DS', display: formatBalance(usage.balance) } : tokenBlock('5h', windows?.fiveHour),
      week: usage?.secondaryWindow ? touchBarQuota('1m', usage.secondaryWindow, { key: 'week', provider }) : tokenBlock('7d', windows?.week)
    } };
  }
  if (provider === 'antigravity') {
    return {
      label,
      usage: buildAntigravityTouchBarUsage(usage),
      iq: []
    };
  }

  return {
    label,
    usage: {
      five: usage?.fiveHourUnlimited
        ? { label: '5h', remainingPercent: null, resetAt: null, unlimited: true }
        : touchBarQuota('5h', usage?.primaryWindow, { key: 'five', provider }),
      week: touchBarQuota('7d', usage?.secondaryWindow, { key: 'week', provider }),
      // 带名称的附加限额（Claude 的 Fable 周限额、GLM 的 MCP 等）。没有 IQ 数据时 Touch Bar 给它们各画一块。
      extra: (usage?.extraWindows || [])
        .filter((item) => String(item?.name || '').trim())
        .slice(0, 2)
        .map((item) => touchBarQuota(String(item.fold === 'five' ? `5h ${item.label || item.name}` : item.label || item.name).trim().slice(0, 12), item, { key: `extra:${String(item.name).trim()}`, provider }))
    },
    iq: displayItems.map((item) => ({
      label: item.label,
      compactLabel: compactTouchLabel(item.modelLabel || item.label, item.reasoningEffort, provider),
      score: finiteNumber(item.score),
      status: item.status || 'unknown'
    }))
  };
}

// tier / status 来自 usage-pace.js，Touch Bar 按 tier 上色；匀速刻度的位置随时间走，
// 由 helper 用 resetAt 和 windowMs 每半分钟自己算（状态文件只在数据变化时才重写）。
// 节奏只给 GPT / Claude：附加平台的窗口长度不固定。
function touchBarQuota(label, windowValue, { key = null, provider = '' } = {}) {
  const remaining = Number(windowValue?.remainingPercent);
  const quota = {
    label,
    remainingPercent: Number.isFinite(remaining) ? clamp(Math.round(remaining), 0, 100) : null,
    resetAt: Number.isFinite(Number(windowValue?.resetAt)) ? Number(windowValue.resetAt) : null
  };
  if (key && windowValue && !windowValue.inactive && hasCapability(provider, 'usageHistory')) {
    const windowMs = pace.windowDurationMs(key, provider);
    const info = pace.computePace(windowValue, { durationMs: windowMs });
    if (info) {
      // 刚开窗时节奏还算不出来（tier 只是占位的 good），重置 / 未知状态也没有节奏：这些情况不给 tier，
      // Touch Bar 就按剩余百分比的老规则上色，免得新一周头几个小时用掉一大半还显示绿色。
      if (info.ready || info.tier === 'critical') quota.tier = info.tier;
      quota.status = info.status;
      if (windowMs) quota.windowMs = windowMs;
    }
  }
  return quota;
}

function compactTouchLabel(modelLabel, reasoningEffort, provider = 'codex') {
  const label = String(modelLabel || 'Model').trim();
  const effort = compactReasoningEffort(reasoningEffort);
  if (provider === 'claude') {
    const match = label.match(/^(Fable|Mythos|Opus|Sonnet|Haiku)\s*(\d+(?:\.\d+)*)?/i);
    if (!match) return [label.slice(0, 7), effort].filter(Boolean).join('·');
    const family = {
      fable: 'Fab',
      mythos: 'Myt',
      opus: 'Op',
      sonnet: 'Son',
      haiku: 'Hai'
    }[match[1].toLowerCase()] || match[1].slice(0, 3);
    return [family, match[2], effort].filter(Boolean).join('·');
  }

  const match = label.match(/^GPT-(\d+(?:\.\d+)*)(?:\s+(.+))?$/i);
  if (!match) return [label.slice(0, 7), effort].filter(Boolean).join('·');

  const version = match[1];
  const variant = String(match[2] || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.length > 3 ? part.slice(0, 3) : part)
    .join('');
  return [version, variant, effort].filter(Boolean).join('·');
}

function compactReasoningEffort(value) {
  const effort = String(value || '').toLowerCase();
  const known = { ultra: 'U', max: 'MA', xhigh: 'XH', high: 'H', medium: 'M', low: 'L', minimal: 'MIN' };
  return known[effort] || effort.slice(0, 2).toUpperCase();
}

function createTransparentTrayImage() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="18"><rect width="1" height="18" fill="#000" opacity="0.001"/></svg>';
  return nativeImage.createFromDataURL(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
}

// 一次平台切换会连着触发 7 次 sendState（保存设置 + 三个 slice 各进出一次）。
// 合并成一帧一次，渲染层就不会在切换动画里被连续重绘七遍。
function sendState() {
  if (sendStateTimer) return;
  sendStateTimer = setTimeout(flushState, SEND_STATE_COALESCE_MS);
  sendStateTimer.unref?.();
}

function flushState() {
  if (sendStateTimer) {
    clearTimeout(sendStateTimer);
    sendStateTimer = null;
  }
  queueTouchBarStateWrite();
  if (settings.cloudSyncEnabled) queueCloudSyncPush();
  mobileServer?.broadcast(state);
  if (panel && !panel.isDestroyed()) {
    panel.webContents.send('state:update', state);
  }
  if (settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.isVisible()) {
    settingsWindow.webContents.send('state:update', { providerReadings: settingsReadings() });
  }
}

function refreshProvider(provider, { force = false } = {}) {
  if (HARNESS_IDS.includes(provider)) {
    if (force) { invalidateCodexEntrySnapshot(); invalidateClaudeEntrySnapshot(); }
    return Promise.all([refreshExtraUsage(provider), refreshActivity(provider, { force })]);
  }
  if (provider === 'claude') {
    // 3.0.0 起雷达只有 GPT 有：Claude 雷达站已停更，不再请求（refreshClaudeRadar 留着，站点恢复时可以接回来）。
    return Promise.all([refreshClaudeUsage(), refreshClaudeActivity()]);
  }
  if (provider === 'antigravity') {
    return Promise.all([refreshAntigravityUsage(), refreshAntigravityActivity()]);
  }
  return Promise.all([refreshUsage(), refreshRadar(), refreshTokenActivity()]);
}

async function selectProvider(provider, { source = 'manual' } = {}) {
  if (source === 'manual') foregroundProviderTracker.markManualOverride();
  if (!isProviderEnabled(provider, settings.providerSettings)) return state;
  if (provider === state.provider) return state;

  await saveSettings({ provider });
  if (provider === 'claude') invalidateClaudeEntrySnapshot();
  if (provider === 'codex') invalidateCodexEntrySnapshot();
  if (provider === 'antigravity') antigravityEntriesSnapshot.scannedAt = 0;
  refreshProvider(provider, { force: true }).catch(() => {});
  return state;
}

// 手机端和云同步快照里始终带着所有已启用平台的数据，所以只要开了其中之一，
// 就不能只刷新桌面当前选中的那个平台的 Token 活动，否则远端会一直看到空数据。
function mirrorsAllProviders() {
  return Boolean(settings.mobileEnabled || settings.cloudSyncEnabled);
}

function refreshActivities() {
  const mirrorAll = mirrorsAllProviders();
  const jobs = [];
  if (isProviderEnabled('claude', settings.providerSettings) && (mirrorAll || state.provider === 'claude')) {
    jobs.push(refreshClaudeActivity());
  }
  if (isProviderEnabled('antigravity', settings.providerSettings) && (mirrorAll || state.provider === 'antigravity')) {
    jobs.push(refreshAntigravityActivity());
  }
  for (const id of enabledExtraIds()) if (mirrorAll || state.provider === id) jobs.push(refreshActivity(id));
  if (mirrorAll || state.provider === 'codex') {
    jobs.push(refreshTokenActivity());
  }
  return jobs;
}

function refreshAll() {
  const jobs = [refreshUsage(), refreshRadar(), refreshEnabledExtras(), refreshServiceStatuses()];
  if (isProviderEnabled('claude', settings.providerSettings)) {
    jobs.push(refreshClaudeUsage());
  }
  if (isProviderEnabled('antigravity', settings.providerSettings)) jobs.push(refreshAntigravityUsage());
  jobs.push(...refreshActivities());
  return Promise.all(jobs);
}

function refreshAllForRemote() {
  invalidateCodexEntrySnapshot();
  invalidateClaudeEntrySnapshot();
  const jobs = [
    refreshServiceStatuses(),
    refreshUsage(),
    refreshRadar(),
    refreshTokenActivity(),
    refreshEnabledExtras({ force: true })
  ];
  if (isProviderEnabled('claude', settings.providerSettings)) {
    jobs.push(refreshClaudeUsage(), refreshClaudeActivity());
  }
  if (isProviderEnabled('antigravity', settings.providerSettings)) {
    jobs.push(refreshAntigravityUsage(), refreshAntigravityActivity());
  }
  return Promise.all(jobs);
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'light';
  await session.defaultSession.setProxy({ mode: 'system' });
  await loadSettings();
  redetectHarnesses().catch(() => {});
  // 改名后第一次启动：开机启动项要按新的应用重新登记（旧的那项指向已经不在的 Codex Menu Meter.app）。
  if (migratedLegacyUserData && settings.openAtLogin) applySystemSettings();
  watchPendingLegacyMigration();
  await loadExtraApiKeys();
  applyAppearance();
  await loadAlertState();
  checkManualReminders();
  setInterval(checkManualReminders, 60_000).unref?.();
  if (settings.priceAutoUpdate) await loadCachedPriceTable();
  await loadUsageHistory();
  const oauth = (await readLocalJson(path.join(os.homedir(), '.claude.json')))?.oauthAccount;
  selectClaudeIdentity(oauth?.accountUuid, oauth?.organizationUuid);
  await restoreLastUsage();
  await refreshModelCatalog();
  await loadRadarCache();
  if (!state.radar.data) state.radar.data = normalizeRadar(null);
  modelCatalogTimer = setInterval(refreshModelCatalog, MODEL_CATALOG_REFRESH_MS);
  modelCatalogTimer.unref?.();
  applyPanelHotkey();
  if (process.env.CMM_DEBUG_STATE_PATH) {
    setInterval(() => {
      writeFileAtomic(process.env.CMM_DEBUG_STATE_PATH, JSON.stringify(state)).catch(() => {});
    }, 500);
  }
  app.dock?.hide();
  createTray();
  // 提前完成 Chromium、页面和首帧数据的冷启动，第一次点击只负责显示窗口。
  createPanel();
  await syncMobileServer();
  if (CLOUD_SYNC_AVAILABLE) {
    if (settings.cloudSyncEnabled) queueCloudSyncPush(0);
    cloudSyncRetryTimer = setInterval(() => {
      if (settings.cloudSyncEnabled && cloudSyncRuntime.status !== 'syncing') queueCloudSyncPush(0);
    }, CLOUD_SYNC_RETRY_MS);
    cloudSyncRetryTimer.unref?.();
  }
  queueTouchBarStateWrite();
  setTimeout(() => {
    queueTouchBarStateWrite();
    ensureTouchBarHelper();
  }, 1200);
  refreshAll().catch(() => {});
  // 本机 Claude 记录约 134MB，冷扫要接近 1 秒。不预热的话这一秒会砸在
  // 第一次 GPT→Claude 切换的动画上；启动后台先读进缓存，之后切换都是增量。
  setTimeout(() => {
    if (isProviderEnabled('claude', settings.providerSettings)) collectClaudeEntries().catch(() => {});
    collectCodexEntries().catch(() => {});
  }, TRANSCRIPT_PREWARM_DELAY_MS).unref?.();
  usageTimer = setInterval(refreshUsage, USAGE_REFRESH_MS);
  claudeUsageTimer = setInterval(() => {
    if (isProviderEnabled('claude', settings.providerSettings)) refreshClaudeUsage();
  }, CLAUDE_USAGE_REFRESH_MS);
  antigravityUsageTimer = setInterval(() => {
    if (isProviderEnabled('antigravity', settings.providerSettings)) refreshAntigravityUsage();
  }, ANTIGRAVITY_USAGE_REFRESH_MS);
  radarTimer = setInterval(() => {
    refreshRadar();
  }, RADAR_REFRESH_MS);
  serviceStatusTimer = setInterval(() => {
    refreshServiceStatuses().catch(() => {});
  }, SERVICE_STATUS_REFRESH_MS);
  tokenActivityTimer = setInterval(() => {
    Promise.all(refreshActivities()).catch(() => {});
  }, TOKEN_ACTIVITY_REFRESH_MS);
  extraUsageTimer = setInterval(() => {
    refreshEnabledExtras().catch(() => {});
  }, EXTRA_USAGE_REFRESH_MS);
  powerMonitor.on('resume', () => scheduleWakeRefresh('resume'));
  powerMonitor.on('unlock-screen', () => scheduleWakeRefresh('unlock'));
  // 价格表和新版本都是低频的联网检查：启动一会儿后各查一次，之后每小时看一眼是否到期（各自按上次检查时间判断）。
  setTimeout(runPeriodicChecks, STARTUP_CHECK_DELAY_MS).unref?.();
  priceTableTimer = setInterval(runPeriodicChecks, PERIODIC_CHECK_MS);
  priceTableTimer.unref?.();
});

function runPeriodicChecks() {
  refreshPriceTable().catch(() => {});
  checkForUpdate().catch(() => {});
}

app.on('before-quit', () => {
  panelPresenter?.cancel();
  flushDailyStoreSync();
  flushUsageHistorySync();
  if (priceTableTimer) clearInterval(priceTableTimer);
  if (modelCatalogTimer) clearInterval(modelCatalogTimer);
  if (sendStateTimer) clearTimeout(sendStateTimer);
  sendStateTimer = null;
  clearPanelHeightShrinkTimer();
  stopPanelBoundsAnimation();
  if (usageTimer) clearInterval(usageTimer);
  if (claudeUsageTimer) clearInterval(claudeUsageTimer);
  if (antigravityUsageTimer) clearInterval(antigravityUsageTimer);
  if (claudeReconnectTimer) clearInterval(claudeReconnectTimer);
  if (radarTimer) clearInterval(radarTimer);
  if (serviceStatusTimer) clearInterval(serviceStatusTimer);
  if (tokenActivityTimer) clearInterval(tokenActivityTimer);
  if (extraUsageTimer) clearInterval(extraUsageTimer);
  if (wakeRefreshTimer) clearTimeout(wakeRefreshTimer);
  if (wakeRetryTimer) clearTimeout(wakeRetryTimer);
  if (resetRefreshTimer) clearTimeout(resetRefreshTimer);
  if (cloudSyncPushTimer) clearTimeout(cloudSyncPushTimer);
  if (cloudSyncRetryTimer) clearInterval(cloudSyncRetryTimer);
  stopPanelFollowMonitor();
  stopPanelAnimation();
  clearPanelBlurTimer();
  if (touchBarStateTimer) clearTimeout(touchBarStateTimer);
  if (alertStateSaveTimer) {
    clearTimeout(alertStateSaveTimer);
    alertStateSaveTimer = null;
    try {
      writeFileAtomicSync(ALERT_STATE_PATH, JSON.stringify(alertState));
    } catch {
      // 退出时保存失败可以接受。
    }
  }
  if (usageHistorySaveTimer) {
    clearTimeout(usageHistorySaveTimer);
    usageHistorySaveTimer = null;
    try {
      writeFileAtomicSync(USAGE_HISTORY_PATH, JSON.stringify({ ...usageHistory, accounts: sampleAccounts }));
    } catch {
      // 退出时保存失败可以接受，下次会重新采样。
    }
  }
  globalShortcut.unregisterAll();
  stopTouchBarHelper();
  if (mobileServer) mobileServer.stop().catch(() => {});
});

app.on('window-all-closed', () => {});

ipcMain.handle('settings:open', () => { openSettingsWindow(); });
ipcMain.handle('state:get', () => state);
ipcMain.on('panel:renderer-ready', (event, height) => {
  if (!panel || panel.isDestroyed() || event.sender !== panel.webContents) return;
  const measured = Math.round(Number(height));
  if (Number.isFinite(measured) && measured > 0) {
    clearPanelHeightShrinkTimer();
    panelContentHeight = clamp(measured, PANEL_CONTENT_MIN_HEIGHT, PANEL_CONTENT_MAX_HEIGHT);
  }
  panelRendererReady = true;
  if (pendingPanelShow) showPanelAnimated();
});
ipcMain.on('panel:content-height', (event, height) => {
  if (!panel || panel.isDestroyed() || event.sender !== panel.webContents) return;
  const next = Math.round(Number(height));
  if (!Number.isFinite(next) || next <= 0) return;
  // 先撤掉还没执行的收缩：内容又长回来时，不能让旧的收缩把它裁掉。
  clearPanelHeightShrinkTimer();
  // 变高一律立刻跟上（2.0.0：以前 6px 以内的变高也被略过，展开明细后内容溢出一点、冒出滚动条，整页变窄）。
  if (next > panelContentHeight) {
    panelContentHeight = next;
    applyPanelContentHeight();
    return;
  }
  // 很小的变矮不收，免得来回抖；多出的几像素只是底部留白。
  if (panelContentHeight - next <= PANEL_HEIGHT_EPSILON) return;
  panelHeightShrinkTimer = setTimeout(() => {
    panelHeightShrinkTimer = null;
    panelContentHeight = next;
    applyPanelContentHeight();
  }, PANEL_HEIGHT_SHRINK_DELAY_MS);
  panelHeightShrinkTimer.unref?.();
});
ipcMain.handle('state:refresh', async () => {
  if (state.provider === 'claude' || HARNESS_IDS.includes(state.provider)) invalidateClaudeEntrySnapshot();
  if (state.provider === 'codex' || HARNESS_IDS.includes(state.provider)) invalidateCodexEntrySnapshot();
  antigravityEntriesSnapshot.scannedAt = 0;
  for (const id of enabledProviderIds(settings.providerSettings)) if (id !== state.provider) refreshActivity(id).catch(() => {});
  await refreshModelCatalog();
  await refreshProvider(state.provider, { force: true });
  return state;
});
ipcMain.handle('claude:reconnect', async () => {
  try {
    return await startClaudeReconnect();
  } catch (error) {
    return { ok: false, command: CLAUDE_LOGIN_COMMAND, error: error?.message || String(error) };
  }
});
ipcMain.handle('provider:set', (_event, provider) => selectProvider(provider, { source: 'manual' }));
ipcMain.handle('credits:change', (_event, request) => enqueueSettingsWrite(async () => {
  const manualCredits = changeManualCredits(settings.manualCredits, request);
  await commitSettings({ manualCredits });
  checkManualReminders();
  return state.manualCredits;
}));
ipcMain.handle('settings:get', () => getSettingsSnapshot());
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('app:name', () => app.getName());
ipcMain.handle('settings:update', (_event, nextSettings) => saveSettings(nextSettings));
ipcMain.handle('alerts:test-webhook', async (_event, url) => {
  try {
    return await testWebhook(url);
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});
ipcMain.handle('mobile:open', (_event, mode) => {
  const url = getPreferredMobileAccessUrl(mode);
  if (url) shell.openExternal(url);
  return Boolean(url);
});
ipcMain.handle('mobile:copy-link', () => {
  const url = getPreferredMobileAccessUrl('tailscale');
  if (url) clipboard.writeText(url);
  return Boolean(url);
});
ipcMain.handle('mobile:rotate-token', async () => {
  await saveSettings({ mobileAccessToken: createAccessToken() });
  return getSettingsSnapshot();
});
ipcMain.handle('mobile:get-qr', (_event, mode) => createMobileQrDataUrl(mode));
ipcMain.handle('mobile:tailscale-status', async () => {
  await refreshTailscaleRuntime();
  sendSettings();
  return getSettingsSnapshot();
});
ipcMain.handle('mobile:tailscale-configure', () => configureTailscaleServe());
ipcMain.handle('mobile:tailscale-install', () => shell.openExternal(TAILSCALE_DOWNLOAD_URL));
if (CLOUD_SYNC_AVAILABLE) {
  ipcMain.handle('cloud-sync:configure', (_event, options) => configureCloudSync(options));
  ipcMain.handle('cloud-sync:push', async () => {
    await uploadCloudSyncSnapshot({ force: true });
    return getSettingsSnapshot();
  });
  ipcMain.handle('cloud-sync:get-qr', () => createCloudSyncQrDataUrl());
  ipcMain.handle('cloud-sync:copy-link', async () => {
    const info = await getCloudSyncPairingInfo();
    if (info?.pairingUrl) clipboard.writeText(info.pairingUrl);
    return Boolean(info?.pairingUrl);
  });
  ipcMain.handle('cloud-sync:copy-recovery', async () => {
    const info = await getCloudSyncPairingInfo();
    if (info?.recoveryCode) clipboard.writeText(info.recoveryCode);
    return Boolean(info?.recoveryCode);
  });
  ipcMain.handle('cloud-sync:open', async () => {
    const info = await getCloudSyncPairingInfo();
    if (info?.pairingUrl) shell.openExternal(info.pairingUrl);
    return Boolean(info?.pairingUrl);
  });
  ipcMain.handle('cloud-sync:reset', () => resetCloudSyncPairing());
} else {
  for (const action of ['configure', 'push', 'get-qr', 'copy-link', 'copy-recovery', 'open', 'reset']) {
    ipcMain.handle('cloud-sync:' + action, () => { throw new Error('Cloud sync unavailable'); });
  }
}
// 3.0.0 起雷达只有 GPT 有；Claude 的雷达站已改作他用，不再打开它（修复手册第 14 项的后续）。
ipcMain.handle('app:open-radar', () => shell.openExternal(RADAR_HOME));
ipcMain.handle('app:show-in-folder', () => shell.showItemInFolder(app.getPath('exe')));
ipcMain.handle('app:quit', () => app.quit());
ipcMain.handle('provider:import-glm', event => enqueueSettingsWrite(async () => {
  if (event.sender !== settingsWindow?.webContents || !settings.providerSettings?.glm?.enabled || extraKeyStore.get('glm')) {
    return { ok: false, error: tr('errKeychainWrite') };
  }
  const key = await claudeGlmKey();
  if (!key) return { ok: false, error: tr('glmImportMissing') };
  return setExtraApiKey('glm', key);
}));
ipcMain.handle('provider:set-key', (_event, id, key) => enqueueSettingsWrite(() => setExtraApiKey(id, key)));
ipcMain.handle('update:check', async () => {
  await checkForUpdate({ force: true });
  return getSettingsSnapshot();
});
ipcMain.handle('update:open', () => {
  openReleasePage();
  return true;
});
ipcMain.handle('diagnostics:copy', async () => {
  clipboard.writeText(await buildDiagnostics());
  return true;
});
ipcMain.handle('external:open', (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//.test(url)) {
    shell.openExternal(url);
  }
});
