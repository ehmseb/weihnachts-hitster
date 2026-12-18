'use strict';
// Spotify Connect steuert ein bereits geöffnetes Wiedergabegerät; diese Seite streamt keine Musik.
const SpotifyControl = (() => {
  const CLIENT_KEY = 'hitster-spotify-client-id';
  const DEFAULT_CLIENT_ID = 'ab1c204bdeea43b49dc1f17ab37df24d';
  const AUTH_KEY = 'hitster-spotify-auth';
  const PENDING_KEY = 'hitster-spotify-pending';
  const DEVICE_KEY = 'hitster-spotify-device';
  const apiBase = 'https://api.spotify.com/v1/me/player';
  const redirectUri = location.origin + '/host';
  let clientId = localStorage.getItem(CLIENT_KEY) || DEFAULT_CLIENT_ID;
  let auth = readAuth();
  let deviceId = sessionStorage.getItem(DEVICE_KEY) || '';

  function readAuth() {
    try { return JSON.parse(sessionStorage.getItem(AUTH_KEY) || 'null'); } catch { return null; }
  }
  function saveAuth(value) {
    auth = value;
    if (value) sessionStorage.setItem(AUTH_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(AUTH_KEY);
  }
  function setClientId(value) {
    const id = String(value || '').trim();
    if (!/^[a-zA-Z0-9]{32}$/.test(id)) throw Error('Bitte die 32-stellige Spotify-Client-ID eingeben.');
    if (id !== clientId) { saveAuth(null); setDeviceId(''); }
    clientId = id; localStorage.setItem(CLIENT_KEY, id);
  }
  function setDeviceId(value) {
    deviceId = value || '';
    if (deviceId) sessionStorage.setItem(DEVICE_KEY, deviceId);
    else sessionStorage.removeItem(DEVICE_KEY);
  }
  function randomBase64url(count) {
    const bytes = crypto.getRandomValues(new Uint8Array(count));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  async function connect() {
    if (!clientId) throw Error('Zuerst die Spotify-Client-ID speichern.');
    const verifier = randomBase64url(64), state = randomBase64url(24);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, clientId }));
    const url = new URL('https://accounts.spotify.com/authorize');
    url.search = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri,
      state, scope: 'user-read-playback-state user-modify-playback-state', code_challenge_method: 'S256', code_challenge: challenge }).toString();
    location.assign(url.toString());
  }
  async function tokenRequest(fields) {
    const response = await fetch('https://accounts.spotify.com/api/token', { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });
    if (!response.ok) throw Error('Spotify-Anmeldung fehlgeschlagen. Bitte erneut verbinden.');
    const result = await response.json();
    saveAuth({ accessToken: result.access_token, refreshToken: result.refresh_token || auth?.refreshToken,
      expiresAt: Date.now() + result.expires_in * 1000 });
    return auth.accessToken;
  }
  async function handleCallback() {
    const params = new URLSearchParams(location.search);
    if (!params.has('code') && !params.has('error')) return false;
    history.replaceState(null, '', '/host');
    const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
    sessionStorage.removeItem(PENDING_KEY);
    if (params.has('error')) throw Error('Spotify-Freigabe wurde abgebrochen.');
    if (!pending || pending.state !== params.get('state') || pending.clientId !== clientId)
      throw Error('Spotify-Anmeldung abgelaufen. Bitte erneut verbinden.');
    await tokenRequest({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: redirectUri,
      client_id: clientId, code_verifier: pending.verifier });
    return true;
  }
  async function accessToken(forceRefresh = false) {
    if (!auth) throw Error('Bitte zuerst mit Spotify verbinden.');
    if (!forceRefresh && auth.accessToken && Date.now() < auth.expiresAt - 60000) return auth.accessToken;
    if (!auth.refreshToken) { saveAuth(null); throw Error('Spotify-Anmeldung abgelaufen. Bitte erneut verbinden.'); }
    try { return await tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refreshToken, client_id: clientId }); }
    catch (error) { saveAuth(null); throw error; }
  }
  async function request(path, method = 'GET', payload) {
    async function send(token) {
      return fetch(apiBase + path, { method, headers: { Authorization: 'Bearer ' + token,
        ...(payload ? { 'Content-Type': 'application/json' } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
    }
    let response = await send(await accessToken());
    if (response.status === 401) response = await send(await accessToken(true));
    if (response.status === 404) throw Error('Spotify auf dem Laptop öffnen und dort kurz einen Song starten oder pausieren. Danach Geräte neu laden.');
    if (response.status === 403) throw Error('Spotify erlaubt die Steuerung nicht. Premium, Freigabe und gewähltes Gerät prüfen.');
    if (!response.ok) throw Error('Spotify konnte den Befehl nicht ausführen (HTTP ' + response.status + ').');
    return response.status === 204 ? null : response.json();
  }
  async function devices() {
    const result = await request('/devices');
    return (result.devices || []).filter(device => device.id && !device.is_restricted);
  }
  async function play(trackUrl) {
    if (!deviceId) throw Error('Bitte zuerst den Laptop als Spotify-Gerät auswählen.');
    const id = /^https:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?track\/([A-Za-z0-9]{22})\/?$/.exec(trackUrl)?.[1];
    if (!id) throw Error('Ungültiger Spotify-Songlink.');
    await request('/play?device_id=' + encodeURIComponent(deviceId), 'PUT', { uris: ['spotify:track:' + id] });
  }
  async function pause() {
    if (auth && deviceId) await request('/pause?device_id=' + encodeURIComponent(deviceId), 'PUT');
  }
  function disconnect() { saveAuth(null); setDeviceId(''); }
  return { get clientId() { return clientId; }, get deviceId() { return deviceId; },
    get connected() { return !!auth; }, redirectUri, setClientId, setDeviceId, connect, handleCallback, devices, play, pause, disconnect };
})();
