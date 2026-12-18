const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { TextEncoder } = require('node:util');

test('Spotify PKCE-Anmeldung steuert nur das gewählte Laptop-Gerät, ohne einen Songlink zu öffnen', async () => {
  const local = new Map(), session = new Map(), calls = [], clock = { now: 1000000 };
  const storage = map => ({ getItem: key => map.get(key) || null,
    setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) });
  let authorizationUrl = '', currentSearch = '';
  const browser = {
    crypto: webcrypto, TextEncoder, Uint8Array, URL, URLSearchParams, encodeURIComponent, btoa,
    Date: class extends Date { static now() { return clock.now; } },
    localStorage: storage(local), sessionStorage: storage(session),
    location: { origin: 'https://weihnachts-hitster-production.up.railway.app',
      get search() { return currentSearch; }, assign(url) { authorizationUrl = url; } },
    history: { replaceState(_state, _title, url) { assert.equal(url, '/host'); } },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (url === 'https://accounts.spotify.com/api/token') {
        const grant = options.body.get('grant_type');
        if (grant === 'authorization_code') {
          assert.ok(options.body.get('code_verifier'));
          return { ok: true, json: async () => ({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 }) };
        }
        assert.equal(grant, 'refresh_token');
        assert.equal(options.body.get('refresh_token'), 'refresh-1');
        return { ok: true, json: async () => ({ access_token: 'access-2', expires_in: 3600 }) };
      }
      if (url.endsWith('/devices')) return { ok: true, status: 200, json: async () => ({ devices: [
        { id: 'laptop', name: 'Klassenzimmer', type: 'Computer', is_active: true },
        { id: 'phone', name: 'Handy', type: 'Smartphone', is_active: false }
      ] }) };
      if (url.includes('/play?device_id=')) {
        assert.equal(url.endsWith('device_id=laptop'), true);
        assert.equal(options.headers.Authorization, 'Bearer access-1');
        assert.equal(JSON.parse(options.body).uris[0], 'spotify:track:7vQbuQcyTflfCIOu3Uzzya');
        return { ok: true, status: 204 };
      }
      if (url.includes('/pause?device_id=')) return { ok: true, status: 204 };
      throw Error('Unerwartete Spotify-Anfrage: ' + url);
    }
  };
  vm.createContext(browser);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/spotify.js'), 'utf8'), browser);
  const spotify = vm.runInContext('SpotifyControl', browser);
  spotify.setClientId('a'.repeat(32));
  await spotify.connect();
  const login = new URL(authorizationUrl);
  assert.equal(login.origin, 'https://accounts.spotify.com');
  assert.equal(login.searchParams.get('redirect_uri'), browser.location.origin + '/host');
  assert.ok(login.searchParams.get('scope').includes('user-modify-playback-state'));
  currentSearch = '?code=one-time-code&state=' + login.searchParams.get('state');
  assert.equal(await spotify.handleCallback(), true);
  assert.equal(spotify.connected, true);
  const devices = await spotify.devices();
  assert.equal(devices.length, 2);
  spotify.setDeviceId('laptop');
  await spotify.play('https://open.spotify.com/track/7vQbuQcyTflfCIOu3Uzzya');
  assert.equal(new URL(authorizationUrl).origin, 'https://accounts.spotify.com', 'Beim Abspielen findet keine Navigation zum Titel statt');
  await spotify.pause();
  clock.now += 3700000;
  await spotify.devices();
  assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer access-2');
  assert.equal(session.get('hitster-spotify-auth').includes('refresh-1'), true);
});
