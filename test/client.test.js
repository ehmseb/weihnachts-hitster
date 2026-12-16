const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Verspätete anonyme Aktualisierung löscht eine erfolgreiche Team-Anmeldung nicht', async () => {
  class Element {
    constructor(tag) { this.tag = tag; this.tagName = tag.toUpperCase(); this.children = []; this.textContent = ''; this.value = ''; }
    append(...children) { this.children.push(...children); return this; }
    prepend(child) { this.children.unshift(child); }
    replaceChildren(...children) { this.children = children; }
    contains(node) { return this === node || this.children.some(child => child.contains(node)); }
    remove() {}
    setAttribute() {}
  }
  const app = new Element('main'), fullscreen = new Element('button'), status = new Element('span');
  const storage = new Map();
  const anonymous = { room: 'ABC123', phase: 'lobby', timeline: [], teams: [], joined: null };
  const joined = { ...anonymous, teams: [{ id: 'team-1', name: 'Rentier', points: 0, tokens: 0 }],
    joined: { id: 'team-1', name: 'Rentier' } };
  let currentState = joined;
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
        return Promise.resolve(response(currentState));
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

  currentState = { ...joined, phase: 'playing', index: 0, total: 12, ownSubmission: null };
  await vm.runInContext('refresh()', browser);
  const yearInput = elements(app).find(element => element.tag === 'input' && element.type === 'number');
  yearInput.value = '1984';
  browser.document.activeElement = yearInput;
  currentState = { ...currentState, teams: [{ ...joined.teams[0], submitted: true }] };
  await vm.runInContext('refresh()', browser);
  assert.equal(app.contains(yearInput), true, 'Eingabefeld bleibt bei einer Teamaktualisierung erhalten');
  assert.equal(yearInput.value, '1984');
  currentState = { ...currentState, phase: 'review', answer: { year: 1984, title: 'Test', artist: 'Test' } };
  await vm.runInContext('refresh()', browser);
  assert.equal(app.contains(yearInput), false, 'Beim Aufdecken wechselt die Ansicht weiterhin');
});
