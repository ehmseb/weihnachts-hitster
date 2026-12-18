const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const songs = require('../public/songs.json');
const secret = 'test-key-only-for-local-test-123456';
const hostA = 'eea7a9c1-812c-4a57-9872-555555555551';
const hostB = 'eea7a9c1-812c-4a57-9872-555555555552';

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
      ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(route.startsWith('/api/host') ? { 'X-Host-Session': hostA } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  }
  const teacher = (route, body) => request('/api/host/' + route, body, secret);
  try {
    assert.equal(songs.length, 40);
    const chosen = songs.slice(0, 12);
    assert.equal((await teacher('create', { songs: [chosen[0], { ...chosen[1], year: chosen[0].year }] })).status, 400);
    const created = await teacher('create', { songs: chosen });
    assert.equal(created.status, 201);
    const spotifyScript = await fetch(base + '/spotify.js');
    assert.equal(spotifyScript.status, 200);
    assert.match(spotifyScript.headers.get('content-security-policy'), /https:\/\/api\.spotify\.com/);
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
    const answerEventsAbort = new AbortController();
    const answerEvents = await fetch(base + '/api/events?room=' + room, { signal: answerEventsAbort.signal });
    const answerReader = answerEvents.body.getReader();
    await answerReader.read();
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
      if (round === 0) {
        assert.match(new TextDecoder().decode((await answerReader.read()).value), /event: change/);
        answerEventsAbort.abort();
      }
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
    await teacher('finalize', { room, awards: [
      { teamId: a.data.state.joined.id, placement: true, recognition: true },
      { teamId: b.data.state.joined.id, placement: false, recognition: false }
    ] });
    const continued = await teacher('create', { songs: chosen, keepTeams: true });
    assert.equal(continued.status, 201);
    assert.equal(continued.data.game.room, room);
    assert.equal(continued.data.game.roundNumber, 2);
    assert.equal(continued.data.game.total, 4);
    assert.equal(continued.data.game.phase, 'lobby');
    assert.deepEqual(continued.data.game.teams.map(t => [t.id, t.points, t.tokens]), [
      [a.data.state.joined.id, 0, 0], [b.data.state.joined.id, 0, 0]
    ]);
    assert.equal((await request('/api/state?room=' + room, null, a.data.teamToken)).data.joined.name, 'Schneeflocken');
    assert.equal((await teacher('create', { songs: chosen, keepTeams: true })).status, 409);
    await teacher('start', { room });
    const newSong = lookup.get((await request('/api/host', null, secret)).data.game.spotifyUrl);
    assert.equal((await request('/api/submit', { room, year: newSong.year, title: '', artist: '' }, a.data.teamToken)).status, 200);
  } finally { await stop(child); fs.rmSync(temp, { recursive: true, force: true }); }
});

test('40 unterschiedliche Jahre; drei Spielrunden ohne Wiederholungen, auch nach Neustart und Überspringen', async () => {
  assert.equal(songs.length, 40);
  assert.equal(new Set(songs.map(song => song.year)).size, 40);
  assert.equal(new Set(songs.map(song => song.url)).size, 40);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hitster-series-'));
  const port = await freePort(), dataFile = path.join(temp, 'game.json');
  let child = await start(port, dataFile);
  const base = `http://127.0.0.1:${port}`;
  async function request(route, body, token = secret) {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET', headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: 'Bearer ' + token,
      ...(route.startsWith('/api/host') ? { 'X-Host-Session': hostA } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  }
  const teacher = (route, body) => request('/api/host/' + route, body);
  const byUrl = new Map(songs.map(song => [song.url, song]));
  const heard = new Set();
  try {
    for (let number = 1; number <= 3; number++) {
      const created = await teacher('create', { songs });
      assert.equal(created.status, 201);
      const { room, total, roundNumber } = created.data.game;
      assert.equal(roundNumber, number);
      assert.equal(total, 40 - heard.size);
      assert.equal(created.data.game.playedSongMarks.length, heard.size * 2);
      const joined = await request('/api/join', { room, name: `Team ${number}` });
      assert.equal(joined.status, 201);
      const teamId = joined.data.state.joined.id;
      const teamToken = joined.data.teamToken;
      await teacher('start', { room });
      if (number === 1) {
        for (let i = 0; i < 2; i++) {
          const playing = (await request('/api/host')).data.game;
          assert.equal(heard.has(playing.spotifyUrl), false);
          heard.add(playing.spotifyUrl);
          await teacher('skip', { room });
        }
      }
      for (let i = 0; i < 10; i++) {
        const playing = (await request('/api/host')).data.game;
        const song = byUrl.get(playing.spotifyUrl);
        assert.ok(song);
        assert.equal(heard.has(song.url), false, 'Ein Song darf in späteren Runden nicht wiederkehren');
        heard.add(song.url);
        const slot = playing.timeline.filter(card => card.year <= song.year).length;
        const submitted = await request('/api/submit', { room, year: i === 0 ? song.year : null,
          slot: i === 0 ? null : slot, title: '', artist: '' }, teamToken);
        assert.equal(submitted.status, 200);
        await teacher('reveal', { room });
        const scored = await teacher('finalize', { room, awards: [{ teamId, placement: true, recognition: false }] });
        assert.equal(scored.data.game.teams[0].points, i + 1);
        assert.equal(scored.data.game.phase, i === 9 ? 'finished' : 'playing');
      }
      if (number === 1) {
        await stop(child); child = await start(port, dataFile);
        const restored = (await request('/api/host')).data.game;
        assert.equal(restored.roundNumber, 1);
        assert.equal(restored.playedSongMarks.length, 24);
      }
    }
    assert.equal(heard.size, 32);
    const fourth = await teacher('create', { songs });
    assert.equal(fourth.data.game.total, 8);
    assert.equal(fourth.data.game.roundNumber, 4);
    assert.equal((await teacher('create', { songs: songs.filter(song => heard.has(song.url)) })).status, 409);
    const fresh = await teacher('create', { songs, resetPlayed: true });
    assert.equal(fresh.status, 201);
    assert.equal(fresh.data.game.roundNumber, 1);
    assert.equal(fresh.data.game.total, 40);
  } finally { await stop(child); fs.rmSync(temp, { recursive: true, force: true }); }
});

test('Zwei Lehrpersonen haben getrennte Spiele und können unabhängig zurücksetzen', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hitster-hosts-'));
  const port = await freePort(), dataFile = path.join(temp, 'game.json');
  let child = await start(port, dataFile);
  const base = `http://127.0.0.1:${port}`;
  async function request(route, body, hostId = hostA, token = secret) {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET', headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(route.startsWith('/api/host') ? { 'X-Host-Session': hostId } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  }
  const teacher = (id, action, body) => request('/api/host' + (action ? '/' + action : ''), body, id);
  try {
    assert.equal((await teacher(hostA, '')).data.game, null);
    const first = (await teacher(hostA, 'create', { songs: songs.slice(0, 12) })).data.game;
    assert.equal((await teacher(hostB, '')).data.game, null, 'Kollegin sieht keinen fremden Spielstand');
    const second = (await teacher(hostB, 'create', { songs: songs.slice(12, 24) })).data.game;
    assert.notEqual(first.room, second.room);
    const joined = await request('/api/join', { room: first.room, name: 'Sterne' }, hostA, '');
    const teamId = joined.data.state.joined.id;
    const teamToken = joined.data.teamToken;
    await teacher(hostA, 'start', { room: first.room });
    const playing = (await teacher(hostA, '')).data.game;
    const song = songs.find(item => item.url === playing.spotifyUrl);
    await request('/api/submit', { room: first.room, year: song.year, title: '', artist: '' }, hostA, teamToken);
    await teacher(hostA, 'reveal', { room: first.room });
    await teacher(hostA, 'finalize', { room: first.room, awards: [{ teamId, placement: true, recognition: false }] });
    assert.equal((await teacher(hostA, '')).data.game.teams[0].points, 1);
    assert.equal((await teacher(hostB, '')).data.game.room, second.room);
    assert.equal((await teacher(hostB, 'reset-round', {})).data.game.teams.length, 0);
    const replay = (await teacher(hostA, 'reset-round', {})).data.game;
    assert.equal(replay.room, first.room);
    assert.equal(replay.phase, 'lobby');
    assert.equal(replay.teams[0].points, 0);
    assert.equal(replay.timeline.length, 0);
    assert.equal(replay.total, 12);
    assert.equal((await request('/api/state?room=' + first.room, null, hostA, teamToken)).data.joined.name, 'Sterne');
    await stop(child); child = await start(port, dataFile);
    assert.equal((await teacher(hostA, '')).data.game.room, first.room);
    assert.equal((await teacher(hostB, '')).data.game.room, second.room);
    assert.equal((await teacher(hostA, 'reset-all', {})).data.game, null);
    assert.equal((await teacher(hostB, '')).data.game.room, second.room);
    assert.equal((await request('/api/state?room=' + first.room, null, hostA, teamToken)).status, 404);
    const fresh = (await teacher(hostA, 'create', { songs })).data.game;
    assert.equal(fresh.roundNumber, 1);
    assert.equal(fresh.total, 40);
    assert.equal((await teacher(hostB, 'start', { room: first.room })).status, 404);
  } finally { await stop(child); fs.rmSync(temp, { recursive: true, force: true }); }
});
