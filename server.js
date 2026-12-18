// Weihnachts-Hitster: ein Dienst für Beamer und Team-Handys, ohne externe npm-Pakete.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const PORT = Number(process.env.PORT || 3000);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, '.data', 'game.json');
const ADMIN_KEY = process.env.GAME_ADMIN_KEY || '';
if (require.main === module && ADMIN_KEY.length < 16) {
  console.error('GAME_ADMIN_KEY fehlt oder ist kürzer als 16 Zeichen.');
  process.exit(1);
}

let stored = null;
try { stored = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
// Alte globale Spielstände sind keiner Lehrperson eindeutig zuzuordnen.
// Sie bleiben als Archiv erhalten, werden aber nicht an neue Browser verteilt.
const legacyGame = stored?.sessions ? stored.legacyGame || null : stored;
const sessions = new Map(Object.entries(stored?.sessions || {}).map(([id, game]) => [id, { id, game }]));
const context = new AsyncLocalStorage();
const streams = new Map();
const publicDir = path.join(__dirname, 'public');
function activeGame() { return context.getStore().game; }
function sessionForHost(req) {
  const id = req.headers['x-host-session'];
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) fail(400, 'Spielsitzung fehlt. Bitte die Lehrperson-Seite neu laden.');
  if (!sessions.has(id)) sessions.set(id, { id, game: null });
  return sessions.get(id);
}
function sessionForRoom(room) {
  const session = [...sessions.values()].find(item => item.game?.code === room);
  if (!session) fail(404, 'Spielrunde nicht gefunden. Bitte den aktuellen Beitrittscode verwenden.');
  return session;
}
function newRoomCode() {
  let code;
  do { code = crypto.randomBytes(5).toString('hex').toUpperCase(); }
  while ([...sessions.values()].some(item => item.game?.code === code));
  return code;
}

function persist() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const temp = DATA_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ sessions: Object.fromEntries([...sessions].filter(([, item]) => item.game).map(([id, item]) => [id, item.game])), legacyGame }));
  fs.renameSync(temp, DATA_FILE);
  for (const [response, id] of streams) {
    if (id !== context.getStore().id) continue;
    try { response.write('event: change\ndata: {}\n\n'); } catch { streams.delete(response); }
  }
}
function fail(status, message) { const error = new Error(message); error.status = status; throw error; }
function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function admin(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const first = Buffer.from(token), second = Buffer.from(ADMIN_KEY);
  if (!first.length || first.length !== second.length || !crypto.timingSafeEqual(first, second)) fail(401, 'Lehrperson-Schlüssel ungültig.');
}
function requireRoom(room) {
  const game = activeGame();
  if (!game || game.code !== room) fail(404, 'Spielrunde nicht gefunden. Bitte den aktuellen Beitrittscode verwenden.');
  return game;
}
function teamFor(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const game = activeGame();
  return game?.teams.find(team => team.token === token) || null;
}
function clean(value, max = 90) { return String(value ?? '').trim().slice(0, max); }
function normalize(value) { return clean(value, 120).toLocaleLowerCase('de').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' und ').replace(/[^a-z0-9]+/g, ' ').trim(); }
function nameRight(guess, expected) {
  const a = normalize(guess), b = normalize(expected);
  return !!a && (a === b || (a.length >= 4 && b.split(' und ').includes(a)));
}
function currentSong() { const game = activeGame(); return game.songs[game.index]; }
function songMarks(song) { return ['title:' + normalize(song.title), 'url:' + song.url]; }
function playedMarks() {
  const game = activeGame();
  const marks = new Set(game?.usedSongMarks || []);
  for (const song of game?.songs.slice(0, game.index) || []) for (const mark of songMarks(song)) marks.add(mark);
  // Auch ein gerade laufender Song wurde den Teams bereits gezeigt.
  if (['playing', 'review'].includes(game?.phase) && currentSong())
    for (const mark of songMarks(currentSong())) marks.add(mark);
  return [...marks];
}
function sortedHistory() { const game = activeGame(); return [...game.history].sort((a, b) => a.year - b.year); }
function correctSlot(song) { return sortedHistory().filter(item => item.year <= song.year).length; }
function scoreSuggestion(team, song) {
  const game = activeGame();
  const answer = game.submissions[team.id];
  if (!answer) return { placement: false, recognition: false };
  return {
    placement: game.history.length ? answer.slot === correctSlot(song) : answer.year === song.year,
    recognition: nameRight(answer.title, song.title) || nameRight(answer.artist, song.artist)
  };
}
function publicState(team) {
  const game = activeGame();
  if (!game) return null;
  return {
    room: game.code, phase: game.phase, goal: 10, roundNumber: game.roundNumber || 1, index: game.index,
    total: game.songs.length, timeline: sortedHistory().map(({ title, artist, year }) => ({ title, artist, year })),
    teams: game.teams.map(({ id, name, points, tokens }) => ({ id, name, points, tokens, submitted: !!game.submissions[id] })),
    joined: team ? { id: team.id, name: team.name } : null,
    ownSubmission: team ? game.submissions[team.id] || null : null,
    answer: game.phase === 'review' ? (({ title, artist, year }) => ({ title, artist, year }))(currentSong()) : null
  };
}
function hostState() {
  const game = activeGame();
  if (!game) return { game: null };
  const result = publicState(null);
  result.spotifyUrl = game.phase === 'playing' ? currentSong()?.url : null;
  result.submissions = game.phase === 'review' ? game.teams.map(team => ({
    teamId: team.id, name: team.name, answer: game.submissions[team.id] || null,
    suggestion: scoreSuggestion(team, currentSong())
  })) : [];
  result.canUndo = game.past.length > 0;
  result.playedSongMarks = playedMarks();
  return { game: result };
}
function snapshot() {
  const game = activeGame();
  const { past, ...before } = game;
  game.past.push(structuredClone(before));
  if (game.past.length > 50) game.past.shift();
}
function nextOrFinish() {
  const game = activeGame();
  game.index++;
  game.submissions = {};
  game.phase = game.index >= game.songs.length || game.teams.some(t => t.points >= 10) ? 'finished' : 'playing';
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 65536) { reject(Object.assign(new Error('Anfrage zu gross.'), { status: 413 })); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); }
      catch { reject(Object.assign(new Error('Ungültige Daten.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
const staticFiles = {
  '/': ['index.html', 'text/html'], '/host': ['index.html', 'text/html'], '/join': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'], '/qr.js': ['qr.js', 'text/javascript'], '/spotify.js': ['spotify.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'], '/songs.json': ['songs.json', 'application/json']
};
async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://accounts.spotify.com https://api.spotify.com; frame-ancestors 'none'; base-uri 'none'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });
    if (req.method === 'GET' && staticFiles[url.pathname]) {
      const [file, mime] = staticFiles[url.pathname];
      res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(path.join(publicDir, file)).pipe(res);
    }
    if (req.method !== 'GET' && req.method !== 'POST') fail(404, 'Seite nicht gefunden.');
    const body = req.method === 'POST' ? await readBody(req) : {};
    const isHost = url.pathname === '/api/host' || url.pathname.startsWith('/api/host/');
    if (isHost) admin(req);
    const session = isHost ? sessionForHost(req) : sessionForRoom(req.method === 'GET' ? url.searchParams.get('room') : body.room);
    return context.run(session, () => handleGameRequest(req, res, url, body, session));
  } catch (error) {
    if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : 'Serverfehler. Bitte erneut versuchen.' });
    if (!error.status) console.error(error);
  }
}
function handleGameRequest(req, res, url, body, session) {
  let game = session.game;
  try {
    if (req.method === 'GET' && url.pathname === '/api/host') return send(res, 200, hostState());
    if (req.method === 'GET' && url.pathname === '/api/state') {
      requireRoom(url.searchParams.get('room'));
      return send(res, 200, publicState(teamFor(req)));
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      requireRoom(url.searchParams.get('room'));
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(': connected\n\n'); streams.set(res, session.id);
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 20000);
      res.on('close', () => { clearInterval(keepAlive); streams.delete(res); });
      return;
    }
    if (req.method !== 'POST') fail(404, 'Seite nicht gefunden.');
    if (url.pathname === '/api/host/create') {
      const songs = body.songs;
      if (!Array.isArray(songs) || !songs.length || songs.length > 80) fail(400, 'Bitte 1 bis 80 Songs auswählen.');
      const cleaned = songs.map(song => ({ title: clean(song.title), artist: clean(song.artist), year: Number(song.year), url: clean(song.url, 200) }));
      if (cleaned.some(song => !song.title || !song.artist || !Number.isInteger(song.year) || song.year < 1900 || song.year > 2100 || !/^https:\/\/open\.spotify\.com\/(intl-[\w-]+\/)?track\/[A-Za-z0-9]{22}\/?$/.test(song.url))) fail(400, 'Eine Songkarte hat ungültige Angaben oder einen ungültigen Spotify-Link.');
      if (new Set(cleaned.map(song => song.year)).size !== cleaned.length) fail(400, 'Für dieses Zeitleisten-Spiel müssen alle ausgewählten Songs verschiedene Erscheinungsjahre haben.');
      const alreadyPlayed = new Set(body.resetPlayed === true ? [] : playedMarks());
      const available = cleaned.filter(song => !songMarks(song).some(mark => alreadyPlayed.has(mark)));
      if (!available.length) fail(409, 'Keine neuen Songs mehr übrig. Starte ausdrücklich eine neue Serie oder ergänze neue Titel.');
      const keepTeams = body.keepTeams === true;
      if (keepTeams && game?.phase !== 'finished') fail(409, 'Dieselben Teams können erst nach einer beendeten Runde übernommen werden.');
      // Jede Lehrperson hat einen eigenen Vorrat und einen eigenen Spielstand.
      const code = keepTeams ? game.code : newRoomCode();
      const teams = keepTeams ? game.teams.map(({ id, token, name }) => ({ id, token, name, points: 0, tokens: 0 })) : [];
      game = { code, phase: 'lobby', roundNumber: body.resetPlayed === true ? 1 : (game?.roundNumber || 0) + 1,
        usedSongMarks: [...alreadyPlayed], songs: available, index: 0, teams, submissions: {}, history: [], past: [] };
      session.game = game;
      // Fisher-Yates für eine gleichmässige Zufallsreihenfolge.
      for (let i = game.songs.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [game.songs[i], game.songs[j]] = [game.songs[j], game.songs[i]]; }
      persist(); return send(res, 201, hostState());
    }
    if (url.pathname === '/api/host/reset-round') {
      if (!game) fail(409, 'Es gibt noch keine Runde.');
      game.phase = 'lobby'; game.index = 0; game.history = []; game.submissions = {}; game.past = [];
      for (const team of game.teams) { team.points = 0; team.tokens = 0; }
      persist(); return send(res, 200, hostState());
    }
    if (url.pathname === '/api/host/reset-all') {
      session.game = null;
      persist(); return send(res, 200, hostState());
    }
    if (url.pathname === '/api/join') {
      requireRoom(body.room);
      if (game.phase === 'finished') fail(409, 'Diese Runde ist bereits beendet.');
      const name = clean(body.name, 32);
      if (name.length < 2 || name.length > 32) fail(400, 'Gruppenname: 2 bis 32 Zeichen.');
      if (game.teams.length >= 12) fail(409, 'Es sind bereits 12 Teams angemeldet.');
      if (game.teams.some(t => normalize(t.name) === normalize(name))) fail(409, 'Dieser Gruppenname ist schon vergeben.');
      const team = { id: crypto.randomUUID(), token: crypto.randomBytes(24).toString('hex'), name, points: 0, tokens: 0 };
      game.teams.push(team); persist(); return send(res, 201, { teamToken: team.token, state: publicState(team) });
    }
    if (url.pathname === '/api/submit') {
      requireRoom(body.room); const team = teamFor(req);
      if (!team) fail(401, 'Bitte erneut dem Spiel beitreten.');
      if (game.phase !== 'playing') fail(409, 'Antworten sind in dieser Phase geschlossen.');
      const first = game.history.length === 0;
      const year = Number(body.year), slot = Number(body.slot);
      if (first && (!Number.isInteger(year) || year < 1900 || year > 2100)) fail(400, 'Bitte ein gültiges Jahr eintragen.');
      if (!first && (!Number.isInteger(slot) || slot < 0 || slot > game.history.length)) fail(400, 'Bitte eine Stelle in der Zeitleiste wählen.');
      game.submissions[team.id] = { year: first ? year : null, slot: first ? null : slot, title: clean(body.title), artist: clean(body.artist) };
      persist(); return send(res, 200, publicState(team));
    }
    if (url.pathname === '/api/host/start') {
      requireRoom(body.room); if (game.phase !== 'lobby') fail(409, 'Diese Runde läuft bereits.');
      if (!game.teams.length) fail(409, 'Bitte zuerst mindestens ein Team anmelden.');
      snapshot(); game.phase = 'playing'; persist(); return send(res, 200, hostState());
    }
    if (url.pathname === '/api/host/remove') {
      requireRoom(body.room); if (game.phase !== 'lobby') fail(409, 'Teams lassen sich nur vor Spielbeginn entfernen.');
      if (!game.teams.some(team => team.id === body.teamId)) fail(404, 'Team nicht gefunden.');
      game.teams = game.teams.filter(team => team.id !== body.teamId);
      persist(); return send(res, 200, hostState());
    }
    if (url.pathname === '/api/host/reveal') {
      requireRoom(body.room); if (game.phase !== 'playing') fail(409, 'Der Song ist bereits aufgedeckt.');
      snapshot(); game.phase = 'review'; persist(); return send(res, 200, hostState());
    }
    if (url.pathname === '/api/host/finalize') {
      requireRoom(body.room); if (game.phase !== 'review') fail(409, 'Zuerst den Song aufdecken.');
      if (!Array.isArray(body.awards)) fail(400, 'Wertung fehlt.');
      snapshot();
      const song = currentSong();
      for (const team of game.teams) {
        const award = body.awards.find(a => a.teamId === team.id);
        if (!game.submissions[team.id] || !award) continue;
        if (award.placement === true) team.points++;
        if (award.recognition === true) {
          team.tokens++;
          if (team.tokens >= 3) { team.tokens -= 3; team.points++; }
        }
      }
      game.history.push({ title: song.title, artist: song.artist, year: song.year });
      nextOrFinish(); persist(); return send(res, 200, hostState());
    }
    if (url.pathname === '/api/host/skip') {
      requireRoom(body.room); if (!['playing', 'review'].includes(game.phase)) fail(409, 'Jetzt gibt es keinen Song zum Überspringen.');
      snapshot(); nextOrFinish(); persist(); return send(res, 200, hostState());
    }
    if (url.pathname === '/api/host/undo') {
      requireRoom(body.room); if (!game.past.length) fail(409, 'Es gibt keine Aktion zum Rückgängigmachen.');
      const before = game.past.pop(), past = game.past;
      game = { ...before, past }; session.game = game; persist(); return send(res, 200, hostState());
    }
    fail(404, 'Aktion nicht gefunden.');
  } catch (error) {
    if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : 'Serverfehler. Bitte erneut versuchen.' });
    if (!error.status) console.error(error);
  }
}

if (require.main === module) http.createServer(handler).listen(PORT, '0.0.0.0', () => console.log('Weihnachts-Hitster auf Port ' + PORT));
module.exports = { handler, normalize, nameRight };
