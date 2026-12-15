const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const songs = require('../public/songs.json');
const secret = 'test-key-only-for-local-test-123456';

async function freePort() {
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}
async function start(port, dataFile) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), GAME_ADMIN_KEY: secret, DATA_FILE: dataFile }, stdio: 'pipe'
  });
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw Error('Server wurde beendet.');
    try { const response = await fetch(`http://127.0.0.1:${port}/health`); if (response.ok) return child; } catch {}
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  child.kill(); throw Error('Server startet nicht.');
}
async function stop(child) {
  if (child.exitCode !== null) return;
  child.kill(); await new Promise(resolve => child.once('exit', resolve));
}

test('Beitritt, verdeckte Antworten, Wertung bis 10 Punkte, Rückgängig und Neustart', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hitster-test-'));
  const port = await freePort(), dataFile = path.join(temp, 'game.json');
  let child = await start(port, dataFile);
  const base = `http://127.0.0.1:${port}`;
  async function request(route, body, token) {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET', headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  }
  const teacher = (route, body) => request('/api/host/' + route, body, secret);
  try {
    assert.equal(songs.length, 30);
    const chosen = songs.slice(0, 12);
    assert.equal((await teacher('create', { songs: [chosen[0], { ...chosen[1], year: chosen[0].year }] })).status, 400);
    const created = await teacher('create', { songs: chosen });
    assert.equal(created.status, 201);
    const room = created.data.game.room;
    assert.match(room, /^[A-F0-9]{10}$/);
    const eventsAbort = new AbortController();
    const eventsResponse = await fetch(base + '/api/events?room=' + room, { signal: eventsAbort.signal });
    assert.equal(eventsResponse.headers.get('content-type'), 'text/event-stream');
    const eventsReader = eventsResponse.body.getReader();
    await eventsReader.read(); // SSE-Verbindung ist offen.
    const a = await request('/api/join', { room, name: 'Schneeflocken' });
    const liveMessage = new TextDecoder().decode((await eventsReader.read()).value);
    assert.match(liveMessage, /event: change/);
    eventsAbort.abort();
    const b = await request('/api/join', { room, name: 'Rentier-Team' });
    assert.equal(a.status, 201); assert.equal(b.status, 201);
    assert.notEqual(a.data.teamToken, b.data.teamToken);
    const accidental = await request('/api/join', { room, name: 'Versehen' });
    assert.equal((await teacher('remove', { room, teamId: accidental.data.state.joined.id })).data.game.teams.length, 2);
    assert.equal((await request('/api/join', { room, name: 'Schneeflocken' })).status, 409);
    assert.equal((await request('/api/host')).status, 401);
    assert.equal((await teacher('start', { room })).data.game.phase, 'playing');
    const withoutKey = (await request('/api/state?room=' + room)).data;
    assert.equal(withoutKey.answer, null);
    assert.equal(Object.hasOwn(withoutKey, 'spotifyUrl'), false);

    const lookup = new Map(chosen.map(song => [song.url, song]));
    let points = 0;
    for (let round = 0; round < 8; round++) {
      const host = (await request('/api/host', null, secret)).data.game;
      const song = lookup.get(host.spotifyUrl);
      assert.ok(song, 'Spotify-URL gehört zu einem ausgewählten Song');
      const slot = host.timeline.filter(card => card.year <= song.year).length;
      const response = await request('/api/submit', {
        room, year: round === 0 ? song.year : null, slot: round === 0 ? null : slot,
        title: song.title, artist: ''
      }, a.data.teamToken);
      assert.equal(response.status, 200);
      assert.equal(response.data.ownSubmission.title, song.title);
      assert.equal((await request('/api/state?room=' + room, null, b.data.teamToken)).data.ownSubmission, null);
      if (round === 0) {
        const wrong = await request('/api/submit', { room, year: 1950, title: '', artist: '' }, b.data.teamToken);
        assert.equal(wrong.status, 200);
      }
      const revealed = await teacher('reveal', { room });
      assert.equal(revealed.data.game.phase, 'review');
      assert.equal(revealed.data.game.answer.year, song.year);
      const check = revealed.data.game.submissions.find(s => s.name === 'Schneeflocken');
      assert.deepEqual(check.suggestion, { placement: true, recognition: true });
      assert.equal((await request('/api/submit', { room, year: song.year }, a.data.teamToken)).status, 409);
      const result = await teacher('finalize', { room, awards: [
        { teamId: a.data.state.joined.id, placement: true, recognition: true },
        { teamId: b.data.state.joined.id, placement: false, recognition: false }
      ] });
      points = round + 1 + Math.floor((round + 1) / 3);
      assert.equal(result.data.game.teams[0].points, points);
      assert.equal(result.data.game.teams[0].tokens, (round + 1) % 3);
      assert.equal(result.data.game.timeline.length, round + 1);
      assert.equal(result.data.game.phase, round === 7 ? 'finished' : 'playing');
      if (round === 2) {
        await stop(child); child = await start(port, dataFile);
        const restored = (await request('/api/host', null, secret)).data.game;
        assert.equal(restored.teams[0].points, points);
        assert.equal(restored.timeline.length, 3);
      }
    }
    assert.equal(points, 10);
    const undone = (await teacher('undo', { room })).data.game;
    assert.equal(undone.phase, 'review');
    assert.equal(undone.teams[0].points, 9);
    assert.equal(undone.timeline.length, 7);
  } finally { await stop(child); fs.rmSync(temp, { recursive: true, force: true }); }
});
