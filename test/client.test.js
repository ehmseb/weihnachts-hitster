const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Verspätete anonyme Aktualisierung löscht eine erfolgreiche Team-Anmeldung nicht', async () => {
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.textContent = ''; this.value = ''; }
    append(...children) { this.children.push(...children); return this; }
    prepend(child) { this.children.unshift(child); }
    replaceChildren(...children) { this.children = children; }
    remove() {}
    setAttribute() {}
  }
  const app = new Element('main'), fullscreen = new Element('button'), status = new Element('span');
  const storage = new Map();
  const anonymous = { room: 'ABC123', phase: 'lobby', timeline: [], teams: [], joined: null };
  const joined = { ...anonymous, teams: [{ id: 'team-1', name: 'Rentier', points: 0, tokens: 0 }],
    joined: { id: 'team-1', name: 'Rentier' } };
  let stateCalls = 0, finishOldRequest;
  const response = data => ({ ok: true, json: async () => data });
  const browser = {
    document: { createElement: tag => new Element(tag), getElementById: id =>
      ({ app, fullscreen, status }[id] || null) },
    location: { pathname: '/join', search: '?room=ABC123', origin: 'https://example.test' },
    sessionStorage: { getItem: () => null },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    URLSearchParams, encodeURIComponent, setInterval: () => 1,
    EventSource: class { addEventListener() {} close() {} },
    fetch: (url, options) => {
      if (url.startsWith('/api/state')) {
        stateCalls++;
        if (stateCalls === 1) return Promise.resolve(response(anonymous));
        if (stateCalls === 2) return new Promise(resolve => { finishOldRequest = () => resolve(response(anonymous)); });
        assert.equal(options.headers.Authorization, 'Bearer token-1');
        return Promise.resolve(response(joined));
      }
      if (url === '/api/join') return Promise.resolve(response({ teamToken: 'token-1', state: joined }));
      throw Error('Unerwartete Anfrage: ' + url);
    }
  };
  const code = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  vm.createContext(browser);
  vm.runInContext(code, browser);
  await new Promise(resolve => setImmediate(resolve));
  const oldRefresh = vm.runInContext('refresh()', browser);
  assert.equal(stateCalls, 2);
  const elements = node => [node, ...node.children.flatMap(elements)];
  const input = elements(app).find(element => element.tag === 'input');
  const joinButton = elements(app).find(element => element.tag === 'button' && element.textContent.includes('beitreten'));
  input.value = 'Rentier';
  await joinButton.onclick();
  assert.equal(storage.get('hitster-team-ABC123'), 'token-1');
  finishOldRequest();
  await oldRefresh;
  assert.equal(storage.get('hitster-team-ABC123'), 'token-1');
  assert.ok(elements(app).some(element => element.textContent === 'Ihr seid dabei!'));
  await vm.runInContext('refresh()', browser);
  assert.ok(elements(app).some(element => element.textContent === 'Ihr seid dabei!'));
});
