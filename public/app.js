'use strict';
const app = document.getElementById('app');
const hostMode = location.pathname === '/host' || location.pathname === '/';
const room = new URLSearchParams(location.search).get('room')?.toUpperCase() || '';
let adminKey = sessionStorage.getItem('hitster-admin') || '';
let hostId = hostMode ? localStorage.getItem('hitster-host-id') : null;
if (hostMode && !hostId) { hostId = crypto.randomUUID(); localStorage.setItem('hitster-host-id', hostId); }
let teamToken = room ? localStorage.getItem('hitster-team-' + room) || '' : '';
let host = null, publicGame = null, source = null, songs = [];
let formDraft = {}, formRound = '', awardDraft = {}, awardRound = '';
let teamRefreshSequence = 0, hostRefreshSequence = 0, joining = false, submitting = false;
let spotifyDevices = [], spotifyMessage = '', spotifyEditId = false, spotifyBusy = false, spotifySettingsOpen = false;

function h(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}
function append(parent, ...children) { children.forEach(child => parent.append(child)); return parent; }
function button(label, kind, action) {
  const element = h('button', 'button ' + kind, label);
  element.type = 'button'; element.onclick = action; return element;
}
function label(text, control) { return append(h('label', 'field'), h('span', null, text), control); }
function field(type, placeholder, value = '') {
  const control = h('input', 'input'); control.type = type; control.placeholder = placeholder; control.value = value; return control;
}
function err(error) {
  const old = document.getElementById('app-error'); old?.remove();
  const box = h('div', 'error', error.message || String(error)); box.id = 'app-error'; app.prepend(box);
}
async function api(url, method = 'GET', payload, token = '') {
  const response = await fetch(url, {
    method, headers: { ...(payload ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(hostMode && url.startsWith('/api/host') ? { 'X-Host-Session': hostId } : {}) },
    ...(payload ? { body: JSON.stringify(payload) } : {}), cache: 'no-store'
  });
  let result; try { result = await response.json(); } catch { throw Error('Keine Antwort vom Spielserver.'); }
  if (!response.ok) throw Error(result.error || 'Aktion fehlgeschlagen.');
  return result;
}
function status(message) { document.getElementById('status').textContent = message; }
function subscribe(code) {
  source?.close(); source = new EventSource('/api/events?room=' + encodeURIComponent(code));
  source.onopen = () => status('Live verbunden');
  source.onerror = () => status('Verbindung wird erneuert …');
  source.addEventListener('change', () => refresh().catch(err));
}
function qr(canvas, data) {
  const code = new QRCode(-1, QRErrorCorrectLevel.M); code.addData(data); code.make();
  const cells = code.getModuleCount(), margin = 4, size = 7;
  canvas.width = canvas.height = (cells + margin * 2) * size;
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#173d33';
  for (let row = 0; row < cells; row++) for (let col = 0; col < cells; col++)
    if (code.isDark(row, col)) ctx.fillRect((col + margin) * size, (row + margin) * size, size, size);
}
function joinUrl(code) { return location.origin + '/join?room=' + encodeURIComponent(code); }
function timeline(game) {
  const panel = h('section', 'panel timeline');
  append(panel, h('h2', null, 'Die Zeitleiste'));
  if (!game.timeline?.length) { panel.append(h('div', 'placeholder', 'Hier erscheinen die aufgedeckten Songkarten.')); return panel; }
  const cards = h('div', 'cards');
  for (const song of game.timeline) {
    const card = h('article', 'card');
    append(card, h('div', 'year', String(song.year)), append(h('section'), h('b', null, song.title), h('div', null, song.artist)));
    cards.append(card);
  }
  panel.append(cards); return panel;
}
function scoreboard(game) {
  const panel = h('aside', 'panel'); panel.append(h('h2', null, 'Punktestand'));
  for (const team of game.teams) {
    const line = h('div', 'team-row'), left = h('div');
    append(left, h('b', null, team.name), h('div', 'tokens', `Musik-Karten: ${team.tokens} / 3`));
    append(line, left, h('strong', 'score', String(team.points))); panel.append(line);
  }
  return panel;
}
function spotifyUrl(t) { return t.url; }
function validSpotify(url) { return /^https:\/\/open\.spotify\.com\/(intl-[\w-]+\/)?track\/[A-Za-z0-9]{22}\/?$/.test(url); }
function songMarks(song) {
  const title = song.title.toLocaleLowerCase('de').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' und ').replace(/[^a-z0-9]+/g, ' ').trim();
  return ['title:' + title, 'url:' + song.url];
}
function chosenSongs() { return songs.filter(song => song.enabled !== false).map(({ title, artist, year, url }) => ({ title, artist, year, url })); }
function editSong(index) {
  const previous = songs[index];
  const title = prompt('Songtitel:', previous?.title || ''); if (title === null) return;
  const artist = prompt('Interpret oder Interpretin:', previous?.artist || ''); if (artist === null) return;
  const year = prompt('Jahr der ersten Veröffentlichung:', previous?.year || ''); if (year === null) return;
  const url = prompt('Direkter Spotify-Songlink:', previous?.url || ''); if (url === null) return;
  const item = { title: title.trim(), artist: artist.trim(), year: Number(year), url: url.trim().split('?')[0], enabled: previous?.enabled !== false };
  if (!item.title || !item.artist || !Number.isInteger(item.year) || item.year < 1900 || item.year > 2100 || !validSpotify(item.url)) return err(Error('Bitte Titel, Interpret, Jahr und einen direkten Spotify-Songlink eingeben.'));
  if (previous) songs[index] = item; else songs.push(item);
  localStorage.setItem('hitster-songs', JSON.stringify(songs)); renderHost();
}
function heading(kicker, title) { return append(h('div'), h('div', 'eyebrow', kicker), h('h1', null, title)); }
function spotifyPanel(trackUrl = null) {
  const playing = !!trackUrl;
  const panel = h('section', playing ? 'spotify-panel spotify-playback' : 'spotify-panel');
  if (!playing) {
    append(panel, h('h3', null, 'Spotify am Laptop'),
      h('p', 'muted small', 'Die Spielseite zeigt den Titel nicht. Spotify vorher im Hintergrund öffnen und Systemmeldungen ausschalten.'));
    if (spotifyMessage) panel.append(h('p', 'hint', spotifyMessage));
  }
  if (!SpotifyControl.clientId || spotifyEditId) {
    const id = field('text', 'Spotify-Client-ID', SpotifyControl.clientId);
    id.autocomplete = 'off'; id.maxLength = 32;
    panel.append(label('Client-ID deiner Spotify Developer App', id));
    panel.append(button('Client-ID speichern', 'soft', () => {
      try { SpotifyControl.setClientId(id.value); spotifyEditId = false; spotifyMessage = 'Client-ID gespeichert. Jetzt mit Spotify verbinden.'; renderHost(); }
      catch (error) { err(error); }
    }));
    panel.append(h('p', 'hint', 'Als Redirect URI in der Spotify Developer App genau diese Adresse eintragen:'));
    panel.append(h('div', 'spotify-uri', SpotifyControl.redirectUri));
    const link = h('a', null, 'Spotify Developer Dashboard öffnen');
    link.href = 'https://developer.spotify.com/dashboard'; link.target = '_blank'; link.rel = 'noopener noreferrer';
    panel.append(append(h('p', 'hint'), link));
    return panel;
  }
  if (!SpotifyControl.connected) {
    panel.append(append(h('div', 'buttons'),
      button('Mit Spotify verbinden', 'primary', () => SpotifyControl.connect().catch(err)),
      ...(!playing ? [button('Client-ID ändern', 'soft', () => { spotifyEditId = true; renderHost(); })] : [])));
    return panel;
  }
  if (playing) {
    panel.append(append(h('div', 'buttons'),
      button('Song starten', 'primary', async () => {
        if (spotifyBusy) return;
        spotifyBusy = true;
        try { await SpotifyControl.play(trackUrl); spotifyMessage = 'Wiedergabe gestartet.'; renderHost(); }
        catch (error) { err(error); }
        finally { spotifyBusy = false; }
      }),
      button('Song pausieren', 'soft', async () => {
        try { await SpotifyControl.pause(); spotifyMessage = 'Wiedergabe pausiert.'; renderHost(); }
        catch (error) { err(error); }
      })));
    const settings = h('details', 'spotify-settings');
    settings.open = spotifySettingsOpen || !SpotifyControl.deviceId;
    settings.ontoggle = () => { spotifySettingsOpen = settings.open; };
    settings.append(h('summary', null, 'Wiedergabe-Einstellungen'));
    panel.append(settings);
    renderSpotifyDeviceSettings(settings);
    return panel;
  }
  renderSpotifyDeviceSettings(panel);
  return panel;
}
function renderSpotifyDeviceSettings(panel) {
  const device = h('select', 'input');
  const initial = h('option', null, SpotifyControl.deviceId ? 'Bisheriges Gerät (Geräte neu laden)' : 'Gerät auswählen');
  initial.value = SpotifyControl.deviceId && !spotifyDevices.some(item => item.id === SpotifyControl.deviceId) ? SpotifyControl.deviceId : '';
  device.append(initial);
  for (const item of spotifyDevices) {
    const option = h('option', null, `${item.name} · ${item.type}${item.is_active ? ' · aktiv' : ''}`);
    option.value = item.id; device.append(option);
  }
  device.value = SpotifyControl.deviceId || '';
  device.onchange = () => { SpotifyControl.setDeviceId(device.value); spotifyMessage = device.value ? 'Wiedergabegerät ausgewählt.' : ''; };
  panel.append(label('Wiedergabegerät', device));
  const controls = h('div', 'buttons');
  controls.append(button('Geräte laden', 'soft', async () => {
    try {
      spotifyDevices = await SpotifyControl.devices();
      if (!spotifyDevices.some(item => item.id === SpotifyControl.deviceId)) SpotifyControl.setDeviceId('');
      const computers = spotifyDevices.filter(item => item.type.toLowerCase() === 'computer');
      if (!SpotifyControl.deviceId && computers.length === 1) SpotifyControl.setDeviceId(computers[0].id);
      spotifyMessage = spotifyDevices.length ? 'Wähle den Laptop als Wiedergabegerät.' : 'Kein Gerät gefunden. Öffne Spotify auf dem Laptop und starte kurz einen Song.';
      renderHost();
    } catch (error) { err(error); }
  }));
  controls.append(button('Spotify trennen', 'soft', () => {
    SpotifyControl.disconnect(); spotifyDevices = []; spotifyMessage = ''; renderHost();
  }));
  panel.append(controls);
}
async function hostAction(path, data = {}) {
  try { await api('/api/host/' + path, 'POST', { ...data, room: host?.room }, adminKey); await refresh(); }
  catch (error) { err(error); }
}
function resetControls() {
  const controls = h('div', 'buttons');
  controls.append(button('Runde neu starten', 'soft', () => {
    if (confirm('Diese Runde neu starten? Teams bleiben angemeldet. Punkte und Zeitleiste werden gelöscht; Songs dieser Runde können erneut kommen.')) hostAction('reset-round');
  }));
  controls.append(button('Alles neu starten', 'soft', () => {
    if (confirm('Alles neu starten? Teams, Punkte und gespielte Songs dieser Serie werden gelöscht.')) hostAction('reset-all');
  }));
  return controls;
}
async function refresh() {
  if (hostMode) {
    if (!adminKey) return;
    const requestedKey = adminKey, sequence = ++hostRefreshSequence;
    try {
      const result = await api('/api/host', 'GET', null, requestedKey);
      if (sequence !== hostRefreshSequence || requestedKey !== adminKey) return;
      const editing = !host && !result.game && app.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT';
      host = result.game; if (!editing) renderHost();
    } catch (error) {
      if (sequence !== hostRefreshSequence || requestedKey !== adminKey) return;
      if (/Schlüssel/.test(error.message)) { adminKey = ''; sessionStorage.removeItem('hitster-admin'); renderHost(); } else err(error);
    }
  } else {
    if (joining) return;
    const requestedToken = teamToken, sequence = ++teamRefreshSequence;
    try {
      const state = await api('/api/state?room=' + encodeURIComponent(room), 'GET', null, requestedToken);
      if (joining || requestedToken !== teamToken || sequence !== teamRefreshSequence) return;
      const sameScreen = publicGame && publicGame.room === state.room && publicGame.phase === state.phase &&
        publicGame.index === state.index && publicGame.joined?.id === state.joined?.id;
      publicGame = state;
      if (requestedToken && !state.joined) { teamToken = ''; localStorage.removeItem('hitster-team-' + room); }
      // Bei Teambeitritt oder Phasenwechsel neu zeichnen, sonst das Formular samt Senden-Knopf stehen lassen.
      if (!sameScreen) renderTeam();
    } catch (error) { if (!joining && requestedToken === teamToken && sequence === teamRefreshSequence) err(error); }
  }
}
function login() {
  app.replaceChildren(); const box = h('section', 'panel center'), input = field('password', 'Lehrperson-Schlüssel'); input.autocomplete = 'current-password';
  append(box, heading('Lehrperson', 'Spielleitung anmelden'), h('p', 'muted', 'Den Schlüssel legst du einmal in Railway als GAME_ADMIN_KEY fest. Die Schülerteams brauchen keinen Schlüssel.'), label('Lehrperson-Schlüssel', input));
  const submit = async () => { adminKey = input.value.trim(); if (!adminKey) return; sessionStorage.setItem('hitster-admin', adminKey); await refresh(); };
  input.onkeydown = event => { if (event.key === 'Enter') submit(); };
  box.append(button('Spiel öffnen →', 'primary', submit)); app.append(box);
}
function hostSetup() {
  app.replaceChildren(); app.append(heading('Lehrperson · Vorbereitung', 'Weihnachts-Hitster starten'));
  const grid = h('div', 'cols'), listPanel = h('section', 'panel'), side = h('aside', 'panel');
  append(listPanel, h('h2', null, 'Songauswahl'), h('p', 'muted small', '40 Songs sind vorbereitet. Du kannst Titel abwählen und eigene ergänzen. Die Reihenfolge wird beim Start gemischt.'));
  const list = h('div', 'track-list');
  songs.forEach((song, i) => {
    const row = h('div', 'track'), check = h('input'), name = h('span', null, `${song.title} · ${song.artist} · ${song.year}`);
    check.type = 'checkbox'; check.checked = song.enabled !== false;
    check.onchange = () => { songs[i].enabled = check.checked; localStorage.setItem('hitster-songs', JSON.stringify(songs)); };
    append(row, append(h('label'), check, name), button('Ändern', 'soft', () => editSong(i))); list.append(row);
  });
  listPanel.append(list, append(h('div', 'buttons'), button('+ Song hinzufügen', 'soft', () => editSong(null))));
  append(side, h('h2', null, 'Ablauf'), h('p', null, '1. Spiel eröffnen und den Beitrittscode zeigen.'), h('p', null, '2. Ein Handy pro Team meldet sich mit einem Gruppennamen an.'), h('p', null, '3. Du startest Songs mit Spotify und deckst nach der Abgabe auf.'), h('p', 'notice small', 'Richtiges Jahr bzw. richtige Stelle: 1 Punkt. Titel oder Interpret: 1 Musik-Karte. Drei Karten: 1 Punkt. Bei 10 Punkten ist Schluss.'));
  side.append(button('Neue Spielrunde eröffnen →', 'primary', async () => {
    const chosen = songs.filter(song => song.enabled !== false);
    if (!chosen.length) return err(Error('Bitte mindestens einen Song auswählen.'));
    await hostAction('create', { songs: chosenSongs() });
  }), spotifyPanel()); append(grid, listPanel, side); app.append(grid);
}
function hostLobby(game) {
  app.replaceChildren(); app.append(heading(`Spielrunde ${game.roundNumber} · Beitritt · ${game.room}`, 'Teams anmelden'));
  const grid = h('div', 'cols'), join = h('section', 'panel split'), side = h('aside', 'panel');
  const frame = h('div', 'qr-frame'), canvas = h('canvas'); canvas.setAttribute('aria-label', 'Beitritts-QR-Code für die Teams'); frame.append(canvas);
  const info = h('div'); append(info, h('h2', null, 'QR-Code scannen'), h('p', null, 'Ein Handy pro Team. Gruppennamen wählen und auf die erste Runde warten.'), h('p', 'code', game.room), h('p', 'hint', joinUrl(game.room)), h('p', 'muted small', 'Dieser QR-Code ist für die Teams. Der Spotify-QR-Code erscheint erst während der Runde.'));
  append(join, frame, info); qr(canvas, joinUrl(game.room));
  append(side, h('h2', null, `Angemeldet: ${game.teams.length}`));
  const names = h('div', 'join-list'); for (const team of game.teams) {
    const chip = h('span', 'chip', team.name + ' '), remove = h('button', 'top-button', '×');
    remove.title = `${team.name} entfernen`; remove.setAttribute('aria-label', remove.title);
    remove.onclick = () => { if (confirm(`${team.name} aus der Lobby entfernen?`)) hostAction('remove', { teamId: team.id }); };
    chip.append(remove); names.append(chip);
  }
  side.append(names, append(h('div', 'buttons'), button('Spiel starten →', 'primary', () => hostAction('start'))), spotifyPanel(), resetControls());
  append(grid, join, side); app.append(grid);
}
function getSlotLabel(timeline, slot) {
  if (!timeline.length) return 'Jahreszahl';
  if (slot === 0) return `vor ${timeline[0].year}`;
  if (slot === timeline.length) return `nach ${timeline.at(-1).year}`;
  return `zwischen ${timeline[slot - 1].year} und ${timeline[slot].year}`;
}
function locationAnswer(game) {
  const song = game.answer, timeline = game.timeline;
  if (!timeline.length) return 'Erste Runde: genaues Jahr ' + song.year;
  const slot = timeline.filter(card => card.year <= song.year).length;
  return getSlotLabel(timeline, slot);
}
function hostReview(game) {
  const key = game.room + ':' + game.roundNumber + ':' + game.index;
  if (awardRound !== key) {
    awardRound = key; awardDraft = {};
    for (const submission of game.submissions) awardDraft[submission.teamId] = { ...submission.suggestion };
  }
  const panel = h('section', 'panel timeline'), answer = h('div', 'answer');
  append(answer, h('strong', null, String(game.answer.year)), h('b', null, game.answer.title), h('div', null, game.answer.artist));
  append(panel, h('h2', null, 'Antworten prüfen'), answer, h('p', 'muted', 'Richtige Stelle: ' + locationAnswer(game) + '. Die Häkchen sind Vorschläge; du kannst sie bei Schreibvarianten ändern.'));
  for (const submission of game.submissions) {
    const line = h('div', 'review-row'); append(line, h('b', null, submission.name));
    if (!submission.answer) { line.append(h('div', 'guess muted', 'Keine Antwort abgegeben.')); panel.append(line); continue; }
    const guess = submission.answer;
    append(line, h('div', 'guess', `${game.timeline.length ? getSlotLabel(game.timeline, guess.slot) : guess.year + ' · Jahr'} · ${guess.title || '–'} · ${guess.artist || '–'}`));
    for (const [key, text] of [['placement', 'Jahr / Stelle'], ['recognition', 'Titel / Interpret']]) {
      const check = h('input'); check.type = 'checkbox'; check.checked = !!awardDraft[submission.teamId]?.[key];
      check.onchange = () => { awardDraft[submission.teamId][key] = check.checked; };
      append(line, append(h('label'), check, h('span', null, text)));
    }
    panel.append(line);
  }
  panel.append(append(h('div', 'buttons'), button('Wertung übernehmen →', 'primary', () => hostAction('finalize', {
    awards: Object.entries(awardDraft).map(([teamId, flags]) => ({ teamId, placement: !!flags.placement, recognition: !!flags.recognition }))
  })))); return panel;
}
function hostPlaying(game) {
  app.replaceChildren(); app.append(heading(`Spielrunde ${game.roundNumber} · Song ${game.index + 1} von ${game.total} · Ziel: 10 Punkte`, game.phase === 'review' ? 'Song aufgedeckt' : 'Song anhören und raten'));
  const grid = h('div', 'cols'), stage = h('section', 'panel'), side = scoreboard(game);
  if (game.phase === 'playing') {
    const row = h('div', 'split'), frame = h('div', 'qr-frame'), canvas = h('canvas');
    canvas.setAttribute('aria-label', 'Spotify-QR-Code für die Lehrperson'); frame.append(canvas); qr(canvas, game.spotifyUrl);
    const info = h('div'); append(info, h('div', 'eyebrow', 'Geheime Songkarte'),
      spotifyPanel(game.spotifyUrl), h('p', 'muted small', 'Alternativ kannst du den QR-Code mit deinem Handy scannen.'),
      h('p', 'muted', game.timeline.length ? 'Die Teams wählen die Stelle zwischen den Jahreskarten.' : 'Erste Runde: Die Teams schätzen das genaue Erscheinungsjahr.'));
    const submitted = game.teams.filter(team => team.submitted).length;
    append(info, h('p', 'success', `${submitted} von ${game.teams.length} Teams haben abgegeben.`), append(h('div', 'buttons'), button('Antwort aufdecken', 'primary', () => hostAction('reveal'))));
    append(row, frame, info); stage.append(row);
  } else {
    stage.append(h('h2', null, 'Auflösung'), h('p', null, 'Prüfe die Teamantworten unten und bestätige die Punkte.'));
  }
  append(grid, stage, side); app.append(grid);
  if (game.phase === 'review') app.append(hostReview(game));
  app.append(timeline(game));
  const controls = h('div', 'buttons');
  if (game.canUndo) controls.append(button('Letzte Aktion zurück', 'soft', () => hostAction('undo')));
  controls.append(button('Song überspringen', 'soft', () => {
    if (confirm('Diesen Song ohne Wertung überspringen?')) hostAction('skip');
  })); app.append(controls, resetControls());
}
function hostFinished(game) {
  app.replaceChildren(); const winners = game.teams.filter(team => team.points >= 10);
  append(app, heading(`Spielrunde ${game.roundNumber} beendet`, winners.length ? winners.map(team => team.name).join(' & ') + ' gewinnt!' : 'Alle Songs gespielt'));
  const used = new Set(game.playedSongMarks);
  const available = chosenSongs().filter(song => !songMarks(song).some(mark => used.has(mark))).length;
  const panel = h('section', 'panel');
  append(panel, h('div', 'winner', winners.length ? '10 Punkte erreicht!' : 'Der Songstapel ist leer.'),
    h('p', 'muted', `Noch ${available} ungespielte Songs verfügbar. Wähle, ob die Teams bleiben. Punkte, Musikkarten und Zeitleiste beginnen neu.`));
  const controls = h('div', 'buttons');
  if (available) {
    controls.append(button('Nächste Runde mit denselben Teams', 'primary', () =>
      hostAction('create', { songs: chosenSongs(), keepTeams: true })));
    controls.append(button('Nächste Runde mit neuen Teams', 'soft', () =>
      hostAction('create', { songs: chosenSongs() })));
  } else {
    controls.append(button('Neue Serie mit denselben Teams', 'primary', () =>
      hostAction('create', { songs: chosenSongs(), resetPlayed: true, keepTeams: true })));
    controls.append(button('Neue Serie mit neuen Teams', 'soft', () =>
      hostAction('create', { songs: chosenSongs(), resetPlayed: true })));
  }
  controls.append(button('Letzte Aktion zurück', 'soft', () => hostAction('undo')));
  panel.append(controls, resetControls());
  app.append(panel, append(h('div', 'cols'), timeline(game), scoreboard(game)));
}
function renderHost() {
  if (!adminKey) return login();
  if (!host) { source?.close(); source = null; return hostSetup(); }
  if (host.room && (!source || source.room !== host.room)) { subscribe(host.room); source.room = host.room; }
  if (host.phase === 'lobby') hostLobby(host);
  else if (host.phase === 'finished') hostFinished(host);
  else hostPlaying(host);
}
function teamJoin(game) {
  app.replaceChildren(); const box = h('section', 'panel center'), input = field('text', 'z. B. Weihnachtssterne');
  input.maxLength = 32; input.autocomplete = 'off';
  append(box, heading('Beitrittscode ' + room, 'Als Team anmelden'), h('p', 'muted', 'Ein Handy pro Team reicht. Wählt einen Gruppennamen; persönliche Konten sind nicht nötig.'), label('Gruppenname', input));
  const submit = async () => {
    if (joining) return;
    joining = true; teamRefreshSequence++;
    try {
      const result = await api('/api/join', 'POST', { room, name: input.value });
      teamToken = result.teamToken; localStorage.setItem('hitster-team-' + room, teamToken);
      publicGame = result.state; renderTeam();
    } catch (error) { err(error); }
    finally { joining = false; }
  };
  input.onkeydown = event => { if (event.key === 'Enter') submit(); };
  box.append(button('Dem Spiel beitreten →', 'primary', submit)); app.append(box);
}
function teamForm(game) {
  const round = game.room + ':' + game.roundNumber + ':' + game.index;
  if (formRound !== round) { formRound = round; formDraft = { year: '', slot: '', title: '', artist: '', ...game.ownSubmission }; }
  const first = game.timeline.length === 0, box = h('section', 'panel center');
  append(box, heading(`Spielrunde ${game.roundNumber} · Song ${game.index + 1} · ${game.joined.name}`, first ? 'Welches Erscheinungsjahr?' : 'Wo liegt der neue Song?'));
  if (first) {
    const year = field('number', 'z. B. 1984', formDraft.year ?? ''); year.min = '1900'; year.max = '2100';
    year.oninput = () => { formDraft.year = year.value; }; box.append(label('Jahr', year));
  } else {
    const select = h('select', 'input');
    const blank = h('option', null, 'Bitte eine Stelle wählen'); blank.value = ''; select.append(blank);
    for (let i = 0; i <= game.timeline.length; i++) {
      const option = h('option', null, getSlotLabel(game.timeline, i)); option.value = String(i); select.append(option);
    }
    select.value = formDraft.slot === null || formDraft.slot === '' ? '' : String(formDraft.slot);
    select.onchange = () => { formDraft.slot = select.value; }; box.append(label('Stelle in der Zeitleiste', select));
  }
  const title = field('text', 'Wenn du ihn kennst', formDraft.title || ''), artist = field('text', 'Wenn du sie oder ihn kennst', formDraft.artist || '');
  title.maxLength = artist.maxLength = 90;
  title.oninput = () => { formDraft.title = title.value; }; artist.oninput = () => { formDraft.artist = artist.value; };
  append(box, label('Titel (freiwillig)', title), label('Interpret oder Interpretin (freiwillig)', artist));
  const submit = button(game.ownSubmission ? 'Antwort ändern' : 'Antwort abschicken →', 'primary', async () => {
    if (submitting) return;
    try {
      if (first && !/^\d{4}$/.test(String(formDraft.year))) return err(Error('Bitte ein vierstelliges Jahr eingeben.'));
      if (!first && (formDraft.slot === '' || formDraft.slot === null)) return err(Error('Bitte eine Stelle auswählen.'));
      submitting = true; submit.disabled = true; submit.textContent = 'Wird gespeichert …';
      publicGame = await api('/api/submit', 'POST', { room, year: first ? Number(formDraft.year) : null, slot: first ? null : Number(formDraft.slot), title: formDraft.title, artist: formDraft.artist }, teamToken);
      teamRefreshSequence++;
      renderTeam();
    } catch (error) { submit.disabled = false; submit.textContent = game.ownSubmission ? 'Antwort ändern' : 'Antwort abschicken →'; err(error); }
    finally { submitting = false; }
  });
  append(box, game.ownSubmission ? h('p', 'success', 'Antwort gespeichert. Bis zur Auflösung kannst du sie noch ändern.') : h('p', 'hint', 'Titel und Interpret sind freiwillig; die Einordnung muss ausgefüllt sein.'), submit);
  return box;
}
function renderTeam() {
  if (!room) { app.replaceChildren(append(h('section', 'panel center'), heading('Spielbeitritt', 'Beitrittscode fehlt'), h('p', null, 'Scanne den QR-Code am Beamer, um deiner Runde beizutreten.'))); return; }
  if (!publicGame) return;
  if (!publicGame.joined) return teamJoin(publicGame);
  app.replaceChildren();
  if (publicGame.phase === 'lobby') app.append(append(h('section', 'panel center'), heading('Team ' + publicGame.joined.name, 'Ihr seid dabei!'), h('p', 'muted', 'Wartet, bis die Lehrperson die Runde startet.')));
  if (publicGame.phase === 'playing') app.append(teamForm(publicGame));
  if (publicGame.phase === 'review') {
    const answer = publicGame.answer, box = h('section', 'panel center');
    append(box, heading('Auflösung', 'Der Song ist aufgedeckt'), append(h('div', 'answer'), h('strong', null, String(answer.year)), h('b', null, answer.title), h('div', null, answer.artist)), h('p', 'muted', 'Die Lehrperson prüft die Antworten und vergibt die Punkte.'));
    app.append(box);
  }
  if (publicGame.phase === 'finished') {
    const winners = publicGame.teams.filter(team => team.points >= 10);
    app.append(append(h('section', 'panel center'), heading('Spiel beendet', winners.length ? winners.map(t => t.name).join(' & ') + ' gewinnt!' : 'Alle Songs gespielt'), h('p', 'muted', 'Der Punktestand steht unten.')));
  }
  app.append(append(h('div', 'stack'), timeline(publicGame), scoreboard(publicGame)));
}
document.getElementById('fullscreen').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
async function init() {
  if (hostMode) {
    try { if (await SpotifyControl.handleCallback()) spotifyMessage = 'Spotify verbunden. Wähle jetzt den Laptop als Gerät.'; }
    catch (error) { spotifyMessage = error.message; }
    const presets = await (await fetch('/songs.json')).json();
    try {
      const saved = JSON.parse(localStorage.getItem('hitster-songs') || 'null');
      songs = Array.isArray(saved) ? saved : presets;
      const originals = new Set(songs.map(song => song.url));
      for (const song of presets) if (!originals.has(song.url)) songs.push(song);
    } catch { songs = presets; }
    renderHost(); if (adminKey) await refresh();
  } else { await refresh(); if (publicGame) subscribe(room); }
  setInterval(() => refresh().catch(() => {}), 15000);
}
init().catch(err);
