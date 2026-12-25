(function initProviderConfig(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CMM_PROVIDERS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createProviderConfig() {
  function platform(id, label, switchLabel, tag, colorFamily, accentLight, accentDark, options = {}) {
    const {
      quota = 'window', defaultEnabled = false, serviceStatus = false, envKeys,
      deepLight = accentLight, deepDark = accentDark, textDark = accentDark
    } = options;
    return Object.freeze({
      id, label, switchLabel, tag, colorFamily, accentLight, accentDark,
      deepLight, deepDark, textDark, defaultEnabled,
      optional: id !== 'codex', apiKey: options.apiKey ?? Boolean(envKeys), envKeys, hintKey: id + 'Hint',
      capabilities: Object.freeze({
        quota, serviceStatus, usageHistory: quota !== 'none', localActivity: true,
        manualCredits: true, resetTab: true, radar: id === 'codex'
      })
    });
  }

  const PROVIDERS = Object.freeze([
    platform('codex', 'GPT', 'GPT', 'GPT', 'gpt', '#007aff', '#0a84ff', {
      defaultEnabled: true, serviceStatus: true,
      deepLight: '#0b57c9', deepDark: '#0b3f8f', textDark: '#7db8ff'
    }),
    platform('claude', 'Claude', 'Claude', 'CC', 'claude', '#c85b2c', '#e07a4f', {
      defaultEnabled: true, serviceStatus: true,
      deepLight: '#a8461f', deepDark: '#7d3519', textDark: '#ffab8e'
    }),
    platform('antigravity', 'Google', 'Google', 'GA', 'google', '#1c8c4e', '#30d158', {
      defaultEnabled: true,
      deepLight: '#176c32', deepDark: '#14582a', textDark: '#62dd83'
    }),
    platform('kimi', 'Kimi Code', 'Kimi', 'KM', 'kimi', '#7c3aed', '#a78bfa', {
      envKeys: ['KIMI_CODING_API_KEY', 'KIMI_API_KEY'],
      deepLight: '#5b21b6', deepDark: '#43188a', textDark: '#c4b5fd'
    }),
    platform('deepseek', 'DeepSeek', 'DeepSeek', 'DS', 'deepseek', '#0284c7', '#38bdf8', {
      quota: 'hybrid', serviceStatus: true, envKeys: ['DEEPSEEK_API_KEY'],
      deepLight: '#0b5c86', deepDark: '#084661', textDark: '#7dd3fc'
    }),
    platform('glm', 'GLM Coding', 'GLM', 'GLM', 'glm', '#0d9488', '#2dd4bf', {
      envKeys: ['GLM_API_KEY', 'ZHIPU_API_KEY'],
      deepLight: '#0f625b', deepDark: '#0c4a45', textDark: '#5eead4'
    }),
    platform('qwen', 'Qwen Code', 'Qwen', 'QW', 'qwen', '#4f46e5', '#818cf8', {
      quota: 'none', apiKey: false, envKeys: ['DASHSCOPE_API_KEY', 'QWEN_API_KEY'],
      deepLight: '#3f37b8', deepDark: '#2f2a8c', textDark: '#a5b4fc'
    }),
    platform('minimax', 'MiniMax', 'MiniMax', 'MM', 'minimax', '#e11d48', '#fb7185', {
      envKeys: ['MINIMAX_API_KEY'],
      deepLight: '#a3143c', deepDark: '#780f2d', textDark: '#fda4af'
    })
  ]);

  const PROVIDER_BY_ID = Object.freeze(Object.fromEntries(PROVIDERS.map((provider) => [provider.id, provider])));
  const PROVIDER_IDS = Object.freeze(PROVIDERS.map((provider) => provider.id));
  const OPTIONAL_PROVIDER_IDS = Object.freeze(PROVIDERS.filter((provider) => provider.optional).map((provider) => provider.id));
  const hasCapability = (id, key) => Boolean(PROVIDER_BY_ID[id]?.capabilities?.[key]);
  const withCapability = key => Object.freeze(PROVIDER_IDS.filter(id => hasCapability(id, key)));
  const ACTIVITY_PROVIDER_IDS = withCapability('localActivity');
  const MANUAL_CREDIT_PROVIDER_IDS = withCapability('manualCredits');
  const HARNESS_IDS = Object.freeze(PROVIDER_IDS.filter(id => PROVIDER_BY_ID[id].envKeys));

  function sliceFor(state, id, kind) {
    const legacy = { usage: 'usage', activity: 'tokenActivity', radar: 'radar' };
    return state?.[id === 'codex' && legacy[kind] ? legacy[kind] : id + kind[0].toUpperCase() + kind.slice(1)];
  }

  function defaultProviderSettings() {
    return Object.fromEntries(OPTIONAL_PROVIDER_IDS.map((id) => [id, { enabled: Boolean(PROVIDER_BY_ID[id].defaultEnabled), apiKey: '' }]));
  }

  function normalizeProviderSettings(value) {
    const explicit = value?.providerSettings && typeof value.providerSettings === 'object'
      ? value.providerSettings
      : null;
    const legacyExtras = value?.extraProviders && typeof value.extraProviders === 'object'
      ? value.extraProviders
      : {};

    return Object.fromEntries(OPTIONAL_PROVIDER_IDS.map((id) => {
      const provider = PROVIDER_BY_ID[id];
      const legacyEntry = id === 'claude' ? null : legacyExtras[id];
      const entry = explicit?.[id] || legacyEntry || {};
      // Claude was always visible before providerSettings existed, and since 2.1.0 the
      // default layout is GPT / Claude / Google: defaultEnabled providers start on
      // unless the user switched them off.
      const hasChoice = typeof entry.enabled === 'boolean';
      const enabled = provider.defaultEnabled && !hasChoice
        ? true
        : explicit
          ? Boolean(entry.enabled)
          : id === 'claude'
            ? true
            : Boolean(entry.enabled);
      return [id, {
        enabled,
        apiKey: provider.envKeys && typeof entry.apiKey === 'string' ? entry.apiKey.trim() : ''
      }];
    }));
  }

  function enabledProviderIds(providerSettings) {
    return PROVIDER_IDS.filter((id) => id === 'codex' || Boolean(providerSettings?.[id]?.enabled));
  }

  function normalizeProviderId(provider, providerSettings) {
    return enabledProviderIds(providerSettings).includes(provider) ? provider : 'codex';
  }

  function isProviderEnabled(provider, providerSettings) {
    return enabledProviderIds(providerSettings).includes(provider);
  }

  return {
    PROVIDERS,
    PROVIDER_BY_ID,
    PROVIDER_IDS,
    OPTIONAL_PROVIDER_IDS,
    ACTIVITY_PROVIDER_IDS, MANUAL_CREDIT_PROVIDER_IDS, HARNESS_IDS, hasCapability, sliceFor,
    defaultProviderSettings,
    normalizeProviderSettings,
    enabledProviderIds,
    normalizeProviderId,
    isProviderEnabled
  };
});
