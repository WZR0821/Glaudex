'use strict';

// Serve 可以同时代理多个应用。只认当前设备根路径上的私有 HTTPS 服务，
// 原有其他端口和独立的前台会话都不能用作本应用的二维码。
function mobileRoute(status, config, localPort) {
  const dns = String(status?.Self?.DNSName || '').trim().toLowerCase().replace(/\.$/, '');
  if (status?.BackendState !== 'Running' || status.Self?.Online === false
    || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(dns)) return { state: 'disconnected' };
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { state: 'error' };
  const active = [config, ...Object.values(config.Foreground || {}).filter(Boolean)];
  const occupied = new Set();
  for (const section of active) {
    for (const key of Object.keys(section.TCP || {})) occupied.add(Number(key));
    for (const key of Object.keys(section.Web || {})) occupied.add(Number(key.split(':').at(-1)));
    for (const [key, enabled] of Object.entries(section.AllowFunnel || {})) {
      if (enabled) occupied.add(Number(key.split(':').at(-1)));
    }
  }
  const targets = [`http://127.0.0.1:${localPort}`, `http://localhost:${localPort}`];
  for (const [endpoint, web] of Object.entries(config.Web || {}).sort(([a], [b]) => {
    return Number(b.endsWith(':443')) - Number(a.endsWith(':443'));
  })) {
    const port = Number(endpoint.split(':').at(-1));
    if (!Number.isInteger(port) || port < 1 || port > 65535 || endpoint.toLowerCase() !== `${dns}:${port}`) continue;
    if (config.TCP?.[port]?.HTTPS !== true || active.some((section) => Object.entries(section.AllowFunnel || {}).some(([key, enabled]) => enabled && key.toLowerCase() === endpoint.toLowerCase()))) continue;
    const handlers = web?.Handlers || {};
    if (!targets.includes(String(handlers['/']?.Proxy || '').replace(/\/$/, ''))) continue;
    if (Object.entries(handlers).some(([key, route]) => /^\/(?:mobile|api|health)(?:\/|$)/.test(key)
      && !targets.includes(String(route?.Proxy || '').replace(/\/$/, '')))) continue;
    return { state: 'ready', url: `https://${dns}${port === 443 ? '' : ':' + port}` };
  }
  const freePort = [443, 8443, 8444, 9443, 10443].find((port) => !occupied.has(port));
  return freePort ? { state: 'not-configured', freePort } : { state: 'busy' };
}

module.exports = { mobileRoute };
