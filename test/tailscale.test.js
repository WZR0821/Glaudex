const test = require('node:test');
const assert = require('node:assert/strict');
const { mobileRoute } = require('../src/tailscale');

const host = 'mac.example.ts.net';
const status = { BackendState: 'Running', Self: { Online: true, DNSName: host + '.' } };
const proxy = 'http://127.0.0.1:43821';
const web = (Proxy) => ({ Handlers: { '/': { Proxy } } });
const config = {
  TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } },
  Web: { [host + ':443']: web('http://127.0.0.1:8787'), [host + ':8443']: web(proxy) }
};
const route = (serve) => mobileRoute(status, serve, 43821);

test('selects only the actual private HTTPS port for the mobile application', () => {
  assert.deepEqual(route(config), { state: 'ready', url: 'https://' + host + ':8443' });
  const other = structuredClone(config);
  other.Web[host + ':443'] = web('http://localhost:43821/');
  assert.equal(route(other).url, 'https://' + host);
  other.AllowFunnel = { [host + ':443']: true };
  assert.equal(route(other).url, 'https://' + host + ':8443');
});

test('does not reuse a public, occupied, path-only or unrelated endpoint', () => {
  for (const bad of [web(proxy + '0'), web(proxy + '/other'), { Handlers: { '/app': { Proxy: proxy } } },
    { Handlers: { '/': { Proxy: proxy }, '/api/': { Proxy: 'http://localhost:1234' } } }]) {
    const serve = structuredClone(config);
    serve.Web[host + ':8443'] = bad;
    serve.Foreground = { session: { TCP: { 8444: { HTTPS: true } }, Web: { [host + ':8444']: web(proxy) } } };
    assert.deepEqual(route(serve), { state: 'not-configured', freePort: 9443 });
  }
  assert.equal(route({ ...config, AllowFunnel: { [host + ':8443']: true } }).url, undefined);
  assert.equal(route({ ...config, TCP: { 8443: { HTTP: true } } }).url, undefined);
  assert.equal(route({ ...config, Web: { 'other.example.ts.net:8443': web(proxy) } }).url, undefined);
});

test('offline devices cannot offer a stale QR, an empty Serve configuration can use 443', () => {
  assert.equal(mobileRoute({ ...status, Self: { ...status.Self, Online: false } }, config, 43821).state, 'disconnected');
  assert.equal(mobileRoute({ BackendState: 'Stopped' }, config, 43821).state, 'disconnected');
  assert.deepEqual(route({}), { state: 'not-configured', freePort: 443 });
  assert.equal(route({ TCP: Object.fromEntries([443,8443,8444,9443,10443].map((n) => [n, {}])) }).state, 'busy');
});
