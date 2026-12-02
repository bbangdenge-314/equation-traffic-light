/*! 수식 신호등 v2 — app.js
 *  화면·상태 머신·솔로/봇(난이도 3단계)/온라인(1:1 출제 대결, 친구 레이스)
 */
(function () {
  'use strict';

  var E = window.EQTL;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var VERSION = 'v2';

  /* ═══════════════════════════ 상태 ═══════════════════════════ */
  var G = {
    mode: null,            // solo | bot | duel | race
    phase: 'idle',         // set | guess | over
    cells: new Array(9).fill(''),
    cursor: 0,
    lastColors: null,
    answer: null,          // 솔로/봇/레이스의 정답, 대결에서는 내가 낸 정답
    myGuesses: [],
    keyColors: {},
    attempts: 0,
    submittedRound: 0,
    pendingGid: null,
    pendingCells: null,
    solved: false,
    startedAt: 0,
    bot: null,
    gidSeq: 0,
    busy: false
  };

  var R = null;            // 온라인 방
  var net = null;
  var screenName = 'home';
  var tickTimer = null;
  var joinTimer = null;
  var lastTickRendered = -1;

  var STORE_KEY = 'eqtl_v1';

  /* ═══════════════════════════ AI 난이도 ═══════════════════════════ */
  var DIFFS = {
    easy: {
      id: 'easy', name: '쉬움', ico: '🌱',
      gap: [18000, 26000], turns: [9, 13],
      desc: '봇이 18~26초에 한 번 추리 · 정답까지 9~13턴 — 천천히 추리할 수 있습니다'
    },
    normal: {
      id: 'normal', name: '보통', ico: '⚖️',
      gap: [13000, 19000], turns: [6, 9],
      desc: '봇이 13~19초에 한 번 추리 · 정답까지 6~9턴 — 적당한 긴장감'
    },
    hard: {
      id: 'hard', name: '어려움', ico: '🔥',
      gap: [7500, 12500], turns: [4, 7],
      desc: '봇이 7.5~12.5초에 한 번 추리 · 정답까지 4~7턴 — 기존 난이도'
    }
  };
  function diffPick(key) { return DIFFS[key] || DIFFS[G.botDiff] || DIFFS.normal; }

  function store() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch (e) { return {}; }
  }
  function saveStore(o) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(o)); } catch (e) {}
  }

  /* ═══════════════════════════ 유틸 ═══════════════════════════ */
  function toast(msg, ms) {
    var t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, ms || 1900);
  }
  function vibrate(p) { if (navigator.vibrate) { try { navigator.vibrate(p); } catch (e) {} } }
  function fmtClock(sec) {
    if (sec < 0) sec = 0;
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function pad4(n) { return ('0000' + n).slice(-4); }
  function randCode() { return String(1000 + Math.floor(Math.random() * 9000)); }
  var NICKS_A = ['빠른', '새벽', '고요한', '민트', '은빛', '붉은', '초록', '느린', '용감한', '수상한'];
  var NICKS_B = ['고래', '여우', '수달', '매', '늑대', '부엉이', '호랑이', '문어', '판다', '까치'];
  function randomNick() {
    return NICKS_A[Math.floor(Math.random() * NICKS_A.length)] + NICKS_B[Math.floor(Math.random() * NICKS_B.length)];
  }
  function myNick() {
    var s = store();
    if (!s.nick) { s.nick = randomNick(); saveStore(s); }
    return s.nick;
  }
  function setNick(n) {
    n = (n || '').trim().slice(0, 10);
    if (!n) return;
    var s = store(); s.nick = n; saveStore(s);
  }

  /* ═══════════════════════════ 화면 ═══════════════════════════ */
  function go(name) {
    screenName = name;
    $$('.screen').forEach(function (sec) { sec.classList.remove('active'); });
    var el = $('#screen-' + name);
    if (el) { el.classList.add('active'); el.scrollTop = 0; }
    updateConnBadges();
    render();
  }

  function updateConnBadges() {
    var st = net ? net.mode : 'idle';
    var label = '오프라인', cls = '';
    if (st === 'connecting') { label = '🟡 연결 중…'; cls = 'mid'; }
    else if (st === 'online') { label = '🟢 온라인 연결됨'; cls = 'on'; }
    else if (st === 'reconnecting') { label = '🟡 재연결 중…'; cls = 'mid'; }
    else if (st === 'local') { label = '🟣 로컬 탭 모드'; cls = 'mid'; }
    else if (st === 'offline') { label = '🔴 오프라인'; cls = 'off'; }
    ['#connHome', '#connLobby', '#connGame'].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.textContent = label;
      el.className = 'conn ' + cls;
    });
    var note = $('#netNote');
    if (note) {
      var u = net && net.url ? net.url : (st === 'local' ? 'BroadcastChannel (같은 기기 탭끼리)' : '-');
      note.textContent = '통신: ' + u;
    }
  }

  /* ═══════════════════════════ 보드 ═══════════════════════════ */
  var boardBuilt = false;
  function buildBoard() {
    if (boardBuilt) return;
    var b = $('#board');
    if (!b) return;
    for (var i = 0; i < 9; i++) {
      var t = document.createElement('button');
      t.className = 'tile';
      t.type = 'button';
      t.dataset.i = String(i);
      t.setAttribute('aria-label', (i + 1) + '번 칸');
      b.appendChild(t);
    }
    b.addEventListener('click', function (ev) {
      var t = ev.target.closest('.tile');
      if (!t) return;
      if (G.lastColors || G.phase === 'over') return;
      G.cursor = parseInt(t.dataset.i, 10);
      renderBoard();
    });
    boardBuilt = true;
  }

  function renderInput() {
    renderBoard();
    renderPad();
    renderSubpanel();
    renderActions();
    updateHint();
  }

  function renderBoard() {
    buildBoard();
    var tiles = $$('#board .tile');
    for (var i = 0; i < 9; i++) {
      var t = tiles[i];
      if (!t) continue;
      var ch = G.cells[i] || '';
      t.textContent = ch === '-' ? '−' : (ch || '');
      t.className = 'tile';
      if (G.lastColors && G.lastColors[i]) t.classList.add(G.lastColors[i]);
      if (i === G.cursor && !G.lastColors && G.phase !== 'over') t.classList.add('sel');
    }
  }

  function renderPad() {
    $$('#pad .key').forEach(function (k) {
      var key = k.dataset.key;
      var col = G.keyColors[key];
      if (col) k.dataset.col = col; else delete k.dataset.col;
    });
    var sub = $('#keySubmit');
    if (sub) sub.disabled = G.phase === 'over' || G.phase === 'set' || G.pendingGid != null;
  }

  function filledCount() { return G.cells.filter(Boolean).length; }
  function currentStr() { return G.cells.map(function (c) { return c || ' '; }).join(''); }

  function startNewBoard() {
    G.cells = new Array(9).fill('');
    G.cursor = 0;
    G.lastColors = null;
  }

  function pressKey(k) {
    if (!k) return;
    if (G.phase === 'over') return;
    if (k === 'clear') { startNewBoard(); renderInput(); return; }
    if (k === 'back') {
      if (G.lastColors) { startNewBoard(); renderInput(); return; }
      var i = G.cursor;
      if (G.cells[i]) { G.cells[i] = ''; }
      else if (i > 0) { G.cursor = i - 1; G.cells[G.cursor] = ''; }
      renderInput();
      return;
    }
    if (k === 'submit') { submit(); return; }
    if (G.lastColors) { startNewBoard(); }
    G.cells[G.cursor] = k;
    if (G.cursor < 8) G.cursor++;
    renderInput();
  }

  function updateHint() {
    var h = $('#boardHint');
    if (!h) return;
    if (G.lastColors) { h.textContent = '새로 입력하면 다음 추리가 시작됩니다'; return; }
    var n = filledCount();
    if (G.phase === 'set') {
      h.textContent = n === 9 ? '확정하면 상대에게는 색만 보입니다' : (9 - n) + '칸 남았습니다';
    } else {
      h.textContent = n === 0 ? '칸을 눌러 커서를 옮기세요' : n === 9 ? '제출할 수 있습니다' : (9 - n) + '칸 남았습니다';
    }
  }

  /* ═══════════════════════════ 제출/기록 ═══════════════════════════ */
  function submit() {
    if (filledCount() !== 9) { toast('9칸을 모두 채워주세요'); return; }
    var mode = (R && R.code) ? R.mode : G.mode;
    if (mode === 'duel') { submitDuelGuess(); return; }
    submitLocalGuess();
  }

  function submitLocalGuess() {
    if (G.pendingGid) return;
    if (R && R.code && R.mode === 'duel') { submitDuelGuess(); return; }
    if (G.solved) { toast('이미 완주했습니다'); return; }
    if (R && R.code) {
      var lim2 = R.settings.maxAttempts;
      if (lim2 && G.attempts >= lim2) { toast('시도 횟수를 모두 썼습니다'); return; }
    }
    var cells = G.cells.slice();
    var colors = E.judge(G.answer, cells.join(''));
    recordGuess(cells, colors);
    if (G.mode === 'race' && R) {
      var meRace = R.players.get(R.pid);
      if (meRace) {
        meRace.attempts = G.attempts;
        meRace.greens = colors.filter(function (c) { return c === 'green'; }).length;
        meRace.colors = colors;
        meRace.solved = isAllGreen(colors);
      }
      net.publish(roomTopic(), {
        t: 'prog', room: R.code, pid: R.pid, attempts: G.attempts,
        greens: colors.filter(function (c) { return c === 'green'; }).length,
        colors: colors, solved: isAllGreen(colors)
      });
      if (isAllGreen(colors)) {
        net.publish(roomTopic(), { t: 'finish', room: R.code, pid: R.pid, attempts: G.attempts });
        if (R.isHost) hostRecordFinish({ pid: R.pid, attempts: G.attempts });
      }
    }
  }

  function recordGuess(cells, colors) {
    G.myGuesses.push({ cells: cells, colors: colors });
    G.attempts = G.myGuesses.length;
    G.lastColors = colors;
    var best = E.bestKeyColors(G.myGuesses);
    G.keyColors = best;
    vibrate(isAllGreen(colors) ? [18, 60, 18] : 12);

    if (isAllGreen(colors)) {
      G.solved = true;
      if (G.mode === 'duel') {
        toast('9칸 초록! 상대의 같은 라운드 정답을 확인합니다', 2600);
      } else if (G.mode === 'race') { /* 결과는 방장 정산 */ }
      else { endLocal(true); }
    }
    render();
  }

  function isAllGreen(colors) {
    return colors.length === 9 && colors.every(function (c) { return c === 'green'; });
  }

  /* ═══════════════════════════ 솔로 / 봇 ═══════════════════════════ */
  function startSolo() {
    resetGame('solo');
    G.answer = E.generate(Math.random);
    G.phase = 'guess';
    G.startedAt = Date.now();
    go('game');
    toast('9칸 등식을 추리해 보세요');
  }

  function startBot(diffKey) {
    var d = diffPick(diffKey);
    var s = store();
    if (s.diff !== d.id) { s.diff = d.id; saveStore(s); }
    resetGame('bot');
    G.botDiff = d.id;
    G.answer = E.generate(Math.random);
    G.phase = 'guess';
    G.startedAt = Date.now();
    G.bot = {
      diff: d.id,
      diffName: d.name,
      attempts: 0,
      plan: d.turns[0] + Math.floor(Math.random() * (d.turns[1] - d.turns[0] + 1)),
      pool: E.generateMany(200, Math.random),
      lastColors: null,
      history: [],
      timer: null
    };
    go('game');
    toast('AI 봇 · ' + d.name + ' 난이도로 시작합니다');
    scheduleBot();
  }

  function scheduleBot() {
    if (!G.bot) return;
    clearTimeout(G.bot.timer);
    var d = DIFFS[G.bot.diff] || DIFFS.normal;
    var delay = d.gap[0] + Math.random() * (d.gap[1] - d.gap[0]);
    G.bot.timer = setTimeout(botTurn, delay);
  }

  function botTurn() {
    if (!G.bot || G.mode !== 'bot' || G.phase !== 'guess') return;
    var b = G.bot;
    b.attempts++;
    var guess;
    if (b.attempts >= b.plan) {
      guess = G.answer;
    } else {
      var cands = b.pool.filter(function (x) {
        if (x === G.answer) return false;
        if (b.history.some(function (h) { return h.guess === x; })) return false;
        if (b.lastColors) {
          var c = E.judge(G.answer, x);
          var g = 0, y = 0;
          for (var i = 0; i < 9; i++) { if (b.lastColors[i] === 'green' && c[i] === 'green') g++; else if (b.lastColors[i] !== 'red' && c[i] !== 'red') y++; }
          if (g < 1 && y < 2) return false;
        }
        return true;
      });
      if (!cands.length) cands = b.pool.slice();
      guess = cands[Math.floor(Math.random() * cands.length)] || G.answer;
    }
    var colors = E.judge(G.answer, guess);
    b.history.push({ guess: guess, colors: colors });
    b.lastColors = colors;
    if (isAllGreen(colors)) {
      G.phase = 'over';
      render();
      showResult({
        title: '패배',
        sub: '봇이 ' + b.attempts + '번 만에 먼저 맞혔습니다 · ' + b.diffName,
        rows: [{ label: '정답', value: G.answer }],
        bot: true
      });
      return;
    }
    vibrate(8);
    render();
    scheduleBot();
  }

  function resetGame(mode) {
    G.mode = mode;
    G.phase = 'idle';
    G.cells = new Array(9).fill('');
    G.cursor = 0;
    G.lastColors = null;
    G.answer = null;
    G.myGuesses = [];
    G.keyColors = {};
    G.attempts = 0;
    G.submittedRound = 0;
    G.pendingGid = null;
    G.pendingCells = null;
    G.solved = false;
    G.gidSeq = 0;
    G.busy = false;
    if (G.bot && G.bot.timer) clearTimeout(G.bot.timer);
    G.bot = null;
    lastTickRendered = -1;
  }

  function endLocal(win) {
    G.phase = 'over';
    var secs = Math.max(1, Math.round((Date.now() - G.startedAt) / 1000));
    var isBot = G.mode === 'bot' && G.bot;
    var sub = '시도 ' + G.attempts + '회 · ' + fmtClock(secs);
    if (isBot) sub += ' · 봇 ' + G.bot.attempts + '회 · ' + G.bot.diffName;
    showResult({
      title: win ? '정답!' : '종료',
      sub: sub,
      rows: [{ label: '정답', value: G.answer }],
      bot: !!isBot
    });
  }

  /* ═══════════════════════════ 온라인 방 ═══════════════════════════ */
  function roomTopic() { return 'bd314/eqtl/1/' + (R ? R.code : '0000'); }

  function ensureNet() {
    if (net) return net;
    net = window.Net.createNet();
    net.on('status', function (s) {
      updateConnBadges();
      if (s.state === 'online' && s.info && s.info.reconnected && R) {
        publishRoom({ t: 'hello', room: R.code, pid: R.pid, name: R.name, host: R.isHost, mode: R.mode });
        toast('연결이 복구됐습니다');
      }
      if (s.state === 'local') toast('브로커 대신 로컬 탭 모드로 연결합니다');
    });
    return net;
  }

  function startOnline(mode) {
    resetGame(mode);
    R = {
      code: '', pid: 'p' + Math.random().toString(36).slice(2, 8), hostId: '', name: myNick(),
      isHost: false, mode: mode,
      settings: { time: 180, maxAttempts: 12, maxPlayers: 4 },
      phase: 'lobby', round: 0, deadlineAt: 0, seed: null, startedAt: 0,
      players: new Map(), oppGuesses: [], myAnswer: null, oppAnswer: null,
      roundDone: {}, result: null, rematch: {}, hostSeen: Date.now()
    };
    ensureNet();
    go('lobby');
    renderLobby();
    net.connect({ override: brokerOverride() }).then(function () {
      updateConnBadges();
      if (roomFromUrl()) tryJoin(roomFromUrl(), true);
    });
  }

  function brokerOverride() {
    try {
      var q = new URLSearchParams(location.search).get('broker');
      if (q) return q;
    } catch (e) {}
    return null;
  }

  function roomFromUrl() {
    try { return (new URLSearchParams(location.search).get('room') || '').replace(/\D/g, '').slice(0, 4); } catch (e) { return ''; }
  }

  function createRoom() {
    if (!R) return;
    R.code = randCode();
    R.isHost = true;
    R.hostId = R.pid;
    R.players.set(R.pid, { id: R.pid, name: R.name, host: true, ready: true, ansReady: false, lastSeen: Date.now(), attempts: 0 });
    R.phase = 'lobby';
    subscribeRoom();
    publishRoom({ t: 'hello', room: R.code, pid: R.pid, name: R.name, host: true, mode: R.mode });
    broadcastSnapshot();
    renderLobby();
    toast('방 ' + R.code + ' 을 만들었습니다');
    if (history.replaceState) {
      try { history.replaceState(null, '', '?room=' + R.code); } catch (e) {}
    }
  }

  function tryJoin(code, silent) {
    if (!R) startOnline('duel');
    if (!code) return;
    R.code = code;
    R.isHost = false;
    subscribeRoom();
    publishRoom({ t: 'hello', room: R.code, pid: R.pid, name: R.name, host: false, mode: R.mode });
    clearTimeout(joinTimer);
    joinTimer = setTimeout(function () {
      if (R && R.phase === 'lobby' && R.players.size === 0) {
        toast(silent ? '방 ' + code + ' 을 찾지 못했어요' : '방을 찾지 못했습니다 (코드 확인)');
        R.code = '';
        go('lobby'); renderLobby();
      }
    }, 4000);
    renderLobby();
    if (!silent) toast('방 ' + code + ' 에 참가 중…');
  }

  function subscribeRoom() {
    if (!net || !R) return;
    if (R.subscribed) return;
    R.subscribed = true;
    net.subscribe(roomTopic(), function (m) { onRoomMessage(m); });
  }

  function publishRoom(msg) {
    if (!net || !R) return;
    msg.room = R.code;
    msg.pid = msg.pid || R.pid;
    net.publish(roomTopic(), msg);
  }

  function broadcastSnapshot() {
    if (!R || !R.isHost) return;
    publishRoom({ t: 'room', state: snapshot() });
  }

  function snapshot() {
    return {
      code: R.code, mode: R.mode, host: R.hostId, phase: R.phase, round: R.round,
      settings: R.settings, seed: R.seed, startedAt: R.startedAt,
      deadlineIn: R.deadlineAt ? Math.max(0, Math.round((R.deadlineAt - Date.now()) / 1000)) : 0,
      players: Array.from(R.players.values()).map(function (p) {
        return { id: p.id, name: p.name, host: p.host, ready: p.ready, ansReady: p.ansReady, finished: p.finished, order: p.order, attempts: p.attempts };
      }),
      result: R.result || null
    };
  }

  function opponent() {
    if (!R) return null;
    var list = Array.from(R.players.values()).filter(function (p) { return p.id !== R.pid; });
    return list[0] || null;
  }

  /* ─────────── 메시지 처리 ─────────── */
  function onRoomMessage(m) {
    if (!m || !R || m.room !== R.code) return;
    if (m.pid === R.pid) return;

    var p = R.players.get(m.pid);
    switch (m.t) {
      case 'hello':
        if (p) { p.lastSeen = Date.now(); p.name = m.name || p.name; }
        else if (R.isHost) {
          var cap = R.mode === 'race' ? (R.settings.maxPlayers || 4) : 2;
          if (R.players.size >= cap) {
            publishRoom({ t: 'full', to: m.pid });
            break;
          }
          R.players.set(m.pid, { id: m.pid, name: m.name || '플레이어', host: false, ready: false, ansReady: false, lastSeen: Date.now(), attempts: 0 });
          broadcastSnapshot();
          renderLobby();
          toast((m.name || '플레이어') + ' 님이 입장했습니다');
        }
        if (m.host) { R.hostId = m.pid; R.hostSeen = Date.now(); }
        if (!R.isHost && R.hostId) publishRoom({ t: 'hi', pid: R.pid, name: R.name });
        break;

      case 'hi':
        if (R.isHost && !R.players.has(m.pid)) {
          R.players.set(m.pid, { id: m.pid, name: m.name || '플레이어', host: false, ready: false, ansReady: false, lastSeen: Date.now(), attempts: 0 });
          broadcastSnapshot(); renderLobby();
        }
        break;

      case 'ping':
      case 'prog':
        if (p) p.lastSeen = Date.now();
        if (m.t === 'prog' && p) { p.attempts = m.attempts; p.greens = m.greens; p.colors = m.colors; p.solved = m.solved; }
        if (m.t === 'ping') {
          if (!p && R.isHost) {
            R.players.set(m.pid, { id: m.pid, name: m.name || '플레이어', host: false, ready: false, ansReady: false, lastSeen: Date.now(), attempts: 0 });
            broadcastSnapshot(); renderLobby();
          }
          if (!R.isHost) R.hostSeen = Date.now();
          if (R.isHost) broadcastSnapshotLight();
        }
        render();
        break;

      case 'full':
        if (m.to === R.pid) {
          toast('방이 가득 찼습니다', 2600);
          R.code = '';
          go('lobby'); renderLobby();
        }
        break;

      case 'bye':
        if (R.isHost && R.players.has(m.pid)) {
          R.players.delete(m.pid);
          broadcastSnapshot(); renderLobby(); render();
          toast((m.name || '참가자') + ' 님이 나갔습니다');
        }
        break;

      case 'room':
        applySnapshot(m.state);
        break;

      case 'ready':
        if (p) p.ready = !!m.ready;
        if (R.isHost) broadcastSnapshot();
        renderLobby();
        break;

      case 'setok':
        if (p) p.ansReady = true;
        if (R.isHost) { broadcastSnapshot(); maybeStartBattle(); }
        renderLobby(); render();
        break;

      case 'guess':
        if (m.to === R.pid) handleOpponentGuess(m);
        break;

      case 'signal':
        if (m.to === R.pid) handleSignal(m);
        break;

      case 'done':
        if (R.isHost) handleDone(m);
        break;

      case 'reveal':
        if (m.pid !== R.pid) { R.oppAnswer = m.answer; render(); refreshResultModal(); }
        break;

      case 'finish':
        if (R.isHost) hostRecordFinish(m);
        render();
        break;

      case 'rematch':
        R.rematch[m.pid] = true;
        if (R.isHost) {
          var need = Array.from(R.players.keys());
          if (need.every(function (id) { return R.rematch[id]; })) startRematch();
          else toast('상대의 재경기 요청');
        }
        render();
        break;

      case 'start':
        applySnapshot(m.state);
        break;
    }
  }

  function hostRecordFinish(m) {
    var pl = R && R.players.get(m.pid);
    if (!pl || pl.finished) return;
    pl.finished = true;
    pl.order = (R.finishCount = (R.finishCount || 0) + 1);
    pl.attempts = m.attempts;
    broadcastSnapshot();
    checkRaceEnd();
  }

  function broadcastSnapshotLight() {
    if (!R || !R.isHost) return;
    broadcastSnapshot();
  }

  function applySnapshot(st) {
    if (!st || !R) return;
    var wasPhase = R.phase;
    R.mode = st.mode || R.mode;
    if (st.mode && st.mode !== G.mode && (st.mode === 'race' || st.mode === 'duel')) G.mode = st.mode;
    R.hostId = st.host || R.hostId;
    R.settings = st.settings || R.settings;
    R.phase = st.phase || R.phase;
    R.round = st.round || 0;
    R.seed = st.seed || null;
    R.startedAt = st.startedAt || R.startedAt;
    R.result = st.result || null;
    R.hostSeen = Date.now();
    if (st.deadlineIn) R.deadlineAt = Date.now() + st.deadlineIn * 1000;
    else if (R.phase === 'battle' && R.settings.time === 0) R.deadlineAt = 0;

    var seen = {};
    (st.players || []).forEach(function (pp) {
      seen[pp.id] = true;
      var cur = R.players.get(pp.id) || { id: pp.id, lastSeen: Date.now() };
      cur.name = pp.name; cur.host = pp.host; cur.ready = pp.ready; cur.ansReady = pp.ansReady;
      cur.finished = pp.finished; cur.order = pp.order; cur.attempts = pp.attempts;
      cur.lastSeen = Date.now();
      R.players.set(pp.id, cur);
    });
    Array.from(R.players.keys()).forEach(function (id) {
      if (!seen[id] && id !== R.pid) R.players.delete(id);
    });

    if (R.round > G.submittedRound) { G.pendingGid = null; G.pendingCells = null; }
    if (wasPhase !== R.phase) onPhaseChange(wasPhase, R.phase);
    else render();
    renderLobby();
  }

  function onPhaseChange(from, to) {
    if (to === 'set' && G.mode === 'duel') {
      G.phase = 'set';
      G.answer = null;
      startNewBoard();
      go('game');
      toast('출제 단계 — 9칸 등식을 만들고 확정하세요');
    } else if (to === 'battle') {
      G.phase = 'guess';
      G.startedAt = R.startedAt || Date.now();
      if (R.mode === 'race') {
        G.answer = R.seed ? E.generateSeeded(R.seed) : E.generate(Math.random);
        startNewBoard();
      }
      if (G.mode === 'duel') {
        if (!R.myAnswer) {
          // 아직 확정하지 못한 경우(타임아웃) 안전장치
          R.myAnswer = null;
        }
        startNewBoard();
      }
      go('game');
      toast(R.mode === 'race' ? '레이스 시작!' : '대결 시작!');
      vibrate([12, 40, 12]);
    } else if (to === 'over') {
      G.phase = 'over';
      if (R.myAnswer) publishRoom({ t: 'reveal', answer: R.myAnswer });
      if (R.result) showOnlineResult();
    }
    render();
  }

  /* ─────────── 대결: 추리/신호 ─────────── */
  function submitDuelGuess() {
    if (!R || R.phase !== 'battle') { toast('아직 대결 단계가 아닙니다'); return; }
    if (G.pendingGid) return;
    if (G.submittedRound === R.round) { toast('이번 라운드에는 이미 제출했습니다'); return; }
    var lim = R.settings.maxAttempts;
    if (lim && G.myGuesses.length >= lim) { toast('시도 횟수를 모두 썼습니다'); return; }
    var opp = opponent();
    if (!opp) { toast('상대를 기다리는 중입니다'); return; }
    var gid = R.pid + '-' + (++G.gidSeq);
    G.pendingGid = gid;
    G.pendingCells = G.cells.slice();
    G.submittedRound = R.round;
    publishRoom({ t: 'guess', to: opp.id, gid: gid, cells: G.pendingCells, round: R.round });
    vibrate(10);
    render();
  }

  function handleOpponentGuess(m) {
    if (!R.myAnswer) return;
    var cells = m.cells || [];
    if (cells.length !== 9) return;
    var colors = E.judge(R.myAnswer, cells.join(''));
    R.oppGuesses.push({ colors: colors });
    publishRoom({ t: 'signal', to: m.pid, gid: m.gid, colors: colors });
    vibrate(6);
    render();
  }

  function handleSignal(m) {
    if (m.gid !== G.pendingGid) return;
    var cells = G.pendingCells || new Array(9).fill('');
    G.pendingGid = null;
    G.pendingCells = null;
    recordGuess(cells.slice(), m.colors);
    publishRoom({ t: 'done', round: R.round, solved: G.solved, attempts: G.attempts });
    if (R.isHost) handleDone({ pid: R.pid, solved: G.solved, attempts: G.attempts, round: R.round });
  }

  function handleDone(m) {
    if (!R || !R.isHost) return;
    R.roundDone[m.pid] = { solved: !!m.solved, attempts: m.attempts };
    var p = R.players.get(m.pid);
    if (p) p.attempts = m.attempts;
    var ids = Array.from(R.players.keys());
    var allDone = ids.every(function (id) { return R.roundDone[id]; });
    var anySolved = ids.some(function (id) { return R.roundDone[id] && R.roundDone[id].solved; });

    if (allDone) { hostFinalizeRound(false); return; }
    if (anySolved) {
      // 한 명이 9칸 초록: 같은 라운드에 상대도 맞히면 재경기 → 잠깐 유예
      if (!R.graceTimer) {
        R.graceTimer = setTimeout(function () { R.graceTimer = null; hostFinalizeRound(false); }, 9000);
        broadcastSnapshot();
        render();
      }
      return;
    }
    if (!R.deadlineAt) {
      clearTimeout(R.softTimer);
      R.softTimer = setTimeout(function () { hostFinalizeRound(true); }, 45000);
    }
  }

  function hostFinalizeRound(timeUp) {
    if (!R || !R.isHost || R.phase !== 'battle') return;
    clearTimeout(R.softTimer);
    clearTimeout(R.graceTimer);
    R.graceTimer = null;
    var ids = Array.from(R.players.keys());
    var solved = ids.filter(function (id) { return R.roundDone[id] && R.roundDone[id].solved; });
    var lim = R.settings.maxAttempts;
    var maxed = lim > 0 && ids.every(function (id) {
      var p = R.players.get(id);
      return (R.roundDone[id] && R.roundDone[id].attempts >= lim);
    });

    if (solved.length >= 2) {
      R.result = { draw: true, reason: '동시 정답 — 재경기', round: R.round };
      R.phase = 'over';
    } else if (solved.length === 1) {
      R.result = { winner: solved[0], reason: 'win', round: R.round };
      R.phase = 'over';
    } else if (timeUp || maxed) {
      R.result = { draw: true, reason: timeUp ? '시간 종료' : '시도 소진', round: R.round };
      R.phase = 'over';
    } else {
      R.round += 1;
      R.roundDone = {};
      G.pendingGid = null;
      G.pendingCells = null;
      R.deadlineAt = R.settings.time ? Date.now() + R.settings.time * 1000 : 0;
    }
    broadcastSnapshot();
    if (R.phase === 'over') {
      publishRoom({ t: 'reveal', answer: R.myAnswer });
      G.phase = 'over';
      showOnlineResult();
    }
    render();
  }

  function showOnlineResult() {
    if (!R || !R.result) return;
    var res = R.result, me = R.pid;
    var title, sub;
    if (res.draw) { title = '무승부'; sub = res.reason || '재경기'; }
    else if (res.winner === me) { title = '승리!'; sub = '먼저 9칸 초록을 완성했습니다'; }
    else { title = '패배'; sub = '상대가 먼저 9칸 초록을 완성했습니다'; }
    var rows = [];
    if (res.winner === me) {
      rows.push({ label: '내 정답', value: R.myAnswer || '-', mine: true });
      rows.push({ label: '상대 정답', value: R.oppAnswer || '공개 대기 중…' });
    } else {
      rows.push({ label: '내 정답', value: R.myAnswer || '-', mine: true });
      rows.push({ label: '상대 정답', value: R.oppAnswer || '공개 대기 중…' });
    }
    showResult({ title: title, sub: sub, rows: rows, online: true });
  }

  function refreshResultModal() {
    var m = $('#resultModal');
    if (m && !m.classList.contains('hidden') && R && R.result) showOnlineResult();
  }

  /* ─────────── 레이스 ─────────── */
  function checkRaceEnd() {
    if (!R || !R.isHost || R.mode !== 'race') return;
    var ids = Array.from(R.players.keys());
    var all = ids.every(function (id) { var p = R.players.get(id); return p && p.finished; });
    if (all) {
      R.phase = 'over';
      R.result = { race: true, order: ids.slice() };
      broadcastSnapshot();
      publishRoom({ t: 'reveal', answer: R.myAnswer });
      G.phase = 'over';
      showRaceResult();
    }
  }

  function showRaceResult() {
    if (!R) return;
    var list = Array.from(R.players.values()).sort(function (a, b) {
      if (a.finished && b.finished) return (a.order || 99) - (b.order || 99);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return (a.attempts || 99) - (b.attempts || 99);
    });
    var lines = list.map(function (p, i) {
      return (i + 1) + '. ' + p.name + (p.id === R.pid ? ' (나)' : '') + ' — ' + (p.finished ? '완주 ' + (p.attempts || 0) + '회' : '미완주');
    }).join('\n');
    showResult({
      title: '레이스 종료',
      sub: lines,
      rows: [{ label: '정답', value: G.answer || '-' }],
      online: true
    });
  }

  /* ═══════════════════════════ 방 UI ═══════════════════════════ */
  function renderLobby() {
    if (!R) {
      $('#lobbyGuest').classList.remove('hidden');
      $('#lobbyRoom').classList.add('hidden');
      $('#lobbyTitle').textContent = currentModeName(pendingMode || 'duel');
      return;
    }
    var inRoom = !!R.code && (R.players.size > 0 || R.isHost);
    $('#lobbyGuest').classList.toggle('hidden', inRoom);
    $('#lobbyRoom').classList.toggle('hidden', !inRoom);
    $('#lobbyTitle').textContent = currentModeName(R.mode);
    $('#lobbyModeBadge').textContent = '방 ' + R.code;
    $('#lobbyModeBadge').classList.toggle('hidden', !inRoom);
    if (!inRoom) return;

    $('#roomCodeText').textContent = R.code;
    var max = R.mode === 'race' ? (R.settings.maxPlayers || 4) : 2;
    $('#playerCount').textContent = R.players.size + ' / ' + max;

    var ul = $('#playerList');
    ul.innerHTML = '';
    var ids = Array.from(R.players.keys());
    // 방장 먼저
    ids.sort(function (a, b) { return (R.players.get(b).host ? 1 : 0) - (R.players.get(a).host ? 1 : 0); });
    ids.forEach(function (id) {
      var p = R.players.get(id);
      var li = document.createElement('li');
      var tags = '';
      if (p.host) tags += '<span class="ptag host">방장</span>';
      if (id === R.pid) tags += '<span class="ptag me">나</span>';
      var readyTxt = p.host ? '진행' : (p.ready ? '준비' : '대기');
      tags += '<span class="ptag ' + (p.ready || p.host ? 'ready' : 'wait') + '">' + readyTxt + '</span>';
      li.innerHTML = '<span class="pname">' + escapeHtml(p.name) + '</span>' + tags;
      ul.appendChild(li);
    });
    for (var i = ids.length; i < max; i++) {
      var li2 = document.createElement('li');
      li2.className = 'empty';
      li2.textContent = '자리 비어 있음 · 초대 링크를 보내세요';
      ul.appendChild(li2);
    }

    var isHost = R.isHost;
    var everyoneReady = Array.from(R.players.values()).every(function (p) { return p.ready || p.host; });
    var enough = R.players.size >= (R.mode === 'race' ? 2 : 2);
    var btnReady = $('#btnReady'), btnStart = $('#btnStart');
    var me = R.players.get(R.pid);
    if (isHost) {
      btnReady.classList.add('hidden');
      btnStart.classList.remove('hidden');
      btnStart.disabled = !(enough && everyoneReady);
      btnStart.textContent = R.mode === 'race' ? '레이스 시작 (' + R.players.size + '명)' : '대결 시작';
      $('#readyNote').textContent = enough ? (everyoneReady ? '모두 준비되었습니다. 시작하세요!' : '참가자 준비를 기다리는 중…') : '친구가 입장하면 시작할 수 있습니다.';
    } else {
      btnReady.classList.remove('hidden');
      btnStart.classList.add('hidden');
      btnReady.textContent = me && me.ready ? '준비 취소' : '준비 완료';
      $('#readyNote').textContent = '방장이 시작하면 출제 단계가 열립니다.';
    }

    // 설정 칩 (호스트만 조작)
    renderChips($('#chipsTime2'), R.settings.time, [['180', '3분'], ['300', '5분'], ['0', '무제한']], isHost, function (v) {
      R.settings.time = parseInt(v, 10);
      broadcastSnapshot(); renderLobby();
    });
    renderChips($('#chipsTries2'), R.settings.maxAttempts, [['12', '12회'], ['0', '무제한']], isHost, function (v) {
      R.settings.maxAttempts = parseInt(v, 10);
      broadcastSnapshot(); renderLobby();
    });
    $('#roomSetNote').textContent = R.phase === 'lobby' ? (isHost ? '설정은 시작 전에만 바꿀 수 있습니다.' : '방장이 설정합니다.') : '대결이 진행 중입니다.';
  }

  function renderChips(host, value, pairs, enabled, cb) {
    host.innerHTML = '';
    pairs.forEach(function (pr) {
      var b = document.createElement('button');
      b.className = 'chip' + (String(value) === pr[0] ? ' on' : '');
      b.textContent = pr[1];
      b.disabled = !enabled;
      b.onclick = function () { if (enabled) cb(pr[0]); };
      host.appendChild(b);
    });
  }

  function currentModeName(m) {
    return m === 'race' ? '친구 레이스' : m === 'duel' ? '1:1 출제 대결' : m === 'bot' ? 'AI 봇 대결' : m === 'solo' ? '솔로 연습' : '수식 신호등';
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ═══════════════════════════ 게임 렌더 ═══════════════════════════ */
  function render() {
    if (screenName === 'lobby') renderLobby();
    if (screenName !== 'game') { renderPad(); return; }

    $('#gameModeBadge').textContent = (G.mode === 'bot' && G.bot)
      ? 'AI 봇 · ' + G.bot.diffName : currentModeName(G.mode);
    $('#gameTitle').textContent = R && R.code && G.mode !== 'solo' && G.mode !== 'bot'
      ? '방 ' + R.code : '수식 신호등';

    var phaseTxt = '';
    if (G.phase === 'set') phaseTxt = '출제 단계 · 내 정답 만들기';
    else if (G.phase === 'guess') phaseTxt = G.mode === 'duel' ? '추리 단계 · 신호를 받아 정답 추리' : '추리 중';
    else if (G.phase === 'over') phaseTxt = '게임 종료';
    else phaseTxt = '준비 중';
    $('#gamePhase').textContent = phaseTxt;

    var lim = R && G.mode === 'duel' ? R.settings.maxAttempts : 0;
    $('#gameTries').textContent = '시도 ' + G.attempts + (lim ? ' / ' + lim : '');
    $('#gameRound').textContent = (G.mode === 'duel' || G.mode === 'race') && R && R.round
      ? '라운드 ' + R.round : '';

    renderBoard();
    renderPad();
    renderSubpanel();
    renderHistory();
    renderTimer();
    renderActions();
    updateHint();
  }

  function renderActions() {
    var act = $('#actions');
    if (!act) return;
    var isSet = G.phase === 'set';
    act.classList.toggle('show', isSet);
    $('#btnSetConfirm').disabled = !isSet || filledCount() !== 9;
  }

  function renderTimer() {
    var el = $('#gameTimer');
    if (!el) return;
    var deadline = R && R.deadlineAt ? R.deadlineAt : 0;
    if (!deadline) {
      el.classList.remove('urgent');
      if ((G.mode === 'solo' || G.mode === 'bot') && G.startedAt && G.phase !== 'over') {
        el.textContent = fmtClock(Math.round((Date.now() - G.startedAt) / 1000));
      } else el.textContent = '--:--';
      return;
    }
    if (G.phase === 'over') { el.textContent = '--:--'; el.classList.remove('urgent'); return; }
    var left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    el.textContent = fmtClock(left);
    el.classList.toggle('urgent', left <= 30);
  }

  function minirow(colors, extraCls) {
    var d = document.createElement('div');
    d.className = 'minirow ' + (extraCls || '');
    for (var i = 0; i < 9; i++) {
      var s = document.createElement('i');
      var c = colors && colors[i];
      s.className = c === 'green' ? 'g' : c === 'yellow' ? 'y' : c === 'red' ? 'r' : '';
      d.appendChild(s);
    }
    return d;
  }

  function renderSubpanel() {
    var wrap = $('#oppwrap');
    var valid = $('#validline');
    var race = $('#raceline');
    wrap.innerHTML = '';
    race.innerHTML = '';
    valid.classList.add('hidden');
    valid.className = 'validline hidden';

    if (G.phase === 'set') {
      valid.classList.remove('hidden');
      var res = E.evaluateEquation(G.cells.join(''));
      if (filledCount() < 9) {
        valid.innerHTML = '<span class="vtext">9칸을 모두 채우면 유효성을 검사합니다 · ' + filledCount() + '/9</span>';
      } else if (res.ok) {
        valid.classList.add('ok');
        valid.innerHTML = '<span>OK</span><span class="vtext">유효한 등식입니다 · 확정하세요</span>';
      } else {
        valid.classList.add('bad');
        valid.innerHTML = '<span>!</span><span class="vtext">' + escapeHtml(res.reason || '유효하지 않습니다') + '</span>';
      }
      var opp = opponent();
      if (opp) {
        var row = document.createElement('div');
        row.className = 'opp-row';
        row.innerHTML = '<span class="opp-name">' + escapeHtml(opp.name) + '</span>' +
          '<span class="opp-stats">' + (opp.ansReady ? '출제 완료' : '출제 중…') + '</span>';
        wrap.appendChild(row);
      }
      return;
    }

    if (G.mode === 'duel') {
      var o = opponent();
      var row2 = document.createElement('div');
      row2.className = 'opp-row';
      var name = o ? o.name : '상대';
      var rows = document.createElement('div');
      rows.className = 'opp-rows';
      var shown = R && R.oppGuesses ? R.oppGuesses.slice(-2) : [];
      if (!shown.length) {
        var e = document.createElement('span');
        e.className = 'opp-stats';
        e.textContent = '아직 추리 기록이 없습니다';
        rows.appendChild(e);
      } else {
        shown.forEach(function (g) { rows.appendChild(minirow(g.colors)); });
      }
      var stats = R && R.oppGuesses ? R.oppGuesses.length : 0;
      row2.innerHTML = '<span class="opp-name">' + escapeHtml(name) + '</span>' +
        '<span class="opp-stats">추리 ' + stats + '회 · 색만 공개</span>';
      row2.appendChild(rows);
      wrap.appendChild(row2);
      if (G.pendingGid) {
        var w = document.createElement('div');
        w.className = 'opp-stats';
        w.textContent = '상대 브라우저가 신호를 계산하는 중…';
        wrap.appendChild(w);
      }
      return;
    }

    if (G.mode === 'race' && R) {
      Array.from(R.players.values()).forEach(function (p) {
        var line = document.createElement('div');
        line.className = 'opp-row';
        var g = p.greens != null ? p.greens : 0;
        var isMe = p.id === R.pid;
        line.innerHTML = '<span class="opp-name">' + escapeHtml(p.name) + (isMe ? ' (나)' : '') + '</span>' +
          '<span class="opp-stats">' + (p.finished ? '완주 ' + (p.order || '') + '위' : '시도 ' + (p.attempts || 0) + ' · 초록 ' + g + '/9') + '</span>';
        if (!isMe && p.colors) {
          var rr = document.createElement('div');
          rr.className = 'opp-rows';
          rr.appendChild(minirow(p.colors));
          line.appendChild(rr);
        }
        race.appendChild(line);
      });
      return;
    }

    if (G.mode === 'bot' && G.bot) {
      var b = G.bot;
      var lineb = document.createElement('div');
      lineb.className = 'opp-row';
      lineb.innerHTML = '<span class="opp-name">🤖 AI 봇 <em class="diffchip d-' + b.diff + '">' + b.diffName + '</em></span>' +
        '<span class="opp-stats">시도 ' + b.attempts + '회 · 색만 공개</span>';
      var rowsb = document.createElement('div');
      rowsb.className = 'opp-rows';
      b.history.slice(-2).forEach(function (h) { rowsb.appendChild(minirow(h.colors)); });
      lineb.appendChild(rowsb);
      wrap.appendChild(lineb);
      return;
    }
  }

  function guideCard() {
    var d = document.createElement('div');
    d.className = 'guide';
    var guess = '3+2+1=0+6';
    var colors = E.judge('1+2+3=6+0', guess);
    var sample = '<span class="sample">';
    for (var i = 0; i < 9; i++) {
      var c = colors[i] === 'green' ? 'g' : colors[i] === 'yellow' ? 'y' : 'r';
      sample += '<i class="' + c + '">' + escapeHtml(guess[i]) + '</i>';
    }
    sample += '</span>';
    d.innerHTML = '<b>신호 읽는 법 · 예시</b>' +
      '<div class="grow">' + sample + '</div>' +
      '<div class="grow">초록 = 자리·문자 일치 · 노랑 = 문자는 있지만 자리가 다름 · 빨강 = 정답에 남은 개수 없음</div>';
    return d;
  }

  function renderHistory() {
    var box = $('#histRows');
    var count = $('#histCount');
    if (!box) return;
    box.innerHTML = '';
    count.textContent = String(G.myGuesses.length);
    if (!G.myGuesses.length) {
      var p = document.createElement('div');
      p.className = 'hist-empty';
      p.textContent = '아직 추리 기록이 없습니다. 9칸을 채우고 제출해 보세요.';
      box.appendChild(p);
      box.appendChild(guideCard());
      return;
    }
    G.myGuesses.forEach(function (g, idx) {
      var row = document.createElement('div');
      row.className = 'hrow';
      for (var i = 0; i < 9; i++) {
        var s = document.createElement('i');
        var c = g.colors[i];
        s.className = c === 'green' ? 'g' : c === 'yellow' ? 'y' : 'r';
        s.textContent = g.cells[i] === '-' ? '−' : (g.cells[i] || '');
        row.appendChild(s);
      }
      box.appendChild(row);
    });
    box.scrollTop = box.scrollHeight;
  }

  /* ═══════════════════════════ 결과 모달 ═══════════════════════════ */
  function showResult(opt) {
    var tb = $('#toast');
    if (tb) tb.classList.remove('show');
    var t = $('#resultTitle');
    t.textContent = opt.title || '결과';
    t.className = 'result-title ' + (opt.title === '승리!' || opt.title === '정답!' ? 'win' : opt.title === '패배' ? 'lose' : 'draw');
    $('#resultSub').textContent = opt.sub || '';
    var box = $('#resultAnswers');
    box.innerHTML = '';
    (opt.rows || []).forEach(function (r) {
      var d = document.createElement('div');
      d.className = 'answer-row' + (r.mine ? ' mine' : '');
      d.innerHTML = '<div class="alabel">' + escapeHtml(r.label) + '</div><div class="aval">' + escapeHtml(r.value) + '</div>';
      box.appendChild(d);
    });
    var again = '한 번 더';
    if (opt.online) again = '재경기 요청';
    $('#btnResultAgain').textContent = again;
    var alt = $('#btnResultLobby');
    alt.textContent = opt.bot ? '난이도 변경' : '방으로';
    alt.classList.toggle('hidden', !opt.online && !opt.bot);
    $('#resultModal').classList.remove('hidden');
  }
  function hideResult() { $('#resultModal').classList.add('hidden'); }

  /* ═══════════════════════════ 액션 ═══════════════════════════ */
  var pendingMode = null;

  function openDiffSheet() {
    var cur = (G.botDiff || (store().diff) || 'normal');
    $$('#diffList .diff-card').forEach(function (c) {
      c.classList.toggle('on', c.dataset.diff === cur);
    });
    $('#diffModal').classList.remove('hidden');
  }
  function closeDiffSheet() { $('#diffModal').classList.add('hidden'); }

  function openMode(mode) {
    if (mode === 'solo') { startSolo(); return; }
    if (mode === 'bot') { openDiffSheet(); return; }
    pendingMode = mode;
    var fp = $('#fieldPlayers');
    if (fp) fp.classList.toggle('hidden', mode !== 'race');
    startOnline(mode);
  }

  function bindUI() {
    $('#modeList').addEventListener('click', function (ev) {
      var card = ev.target.closest('.mode-card');
      if (!card) return;
      openMode(card.dataset.mode);
    });
    // AI 난이도 선택
    $('#diffList').addEventListener('click', function (ev) {
      var card = ev.target.closest('.diff-card');
      if (!card) return;
      closeDiffSheet();
      startBot(card.dataset.diff);
    });
    $('#btnDiffClose').onclick = closeDiffSheet;
    $('#diffModal').addEventListener('click', function (ev) {
      if (ev.target === this) closeDiffSheet();
    });
    $('#btnRules').onclick = function () { $('#rulesModal').classList.remove('hidden'); };
    $('#btnRulesClose').onclick = function () { $('#rulesModal').classList.add('hidden'); };
    $('#btnLobbyBack').onclick = function () {
      if (R && R.code) leaveRoom(true);
      go('home');
    };
    $('#btnGameBack').onclick = function () {
      if (G.mode === 'solo' || G.mode === 'bot') { go('home'); resetGame(null); return; }
      if (R && R.code) { leaveRoom(true); }
      go('home');
    };
    $('#nickInput').value = myNick();
    $('#nickInput').onchange = function () {
      setNick($('#nickInput').value);
      if (R) { R.name = myNick(); publishRoom({ t: 'hello', room: R.code, pid: R.pid, name: R.name, host: R.isHost }); }
    };
    ['#chipsTime', '#chipsTries', '#chipsPlayers'].forEach(function (sel) {
      var box = $(sel);
      if (!box) return;
      box.addEventListener('click', function (ev) {
        var c = ev.target.closest('.chip');
        if (!c) return;
        $$('.chip', box).forEach(function (x) { x.classList.remove('on'); });
        c.classList.add('on');
      });
    });
    // 기본값
    var t3 = $('#chipsTime .chip[data-v="180"]'); if (t3) t3.classList.add('on');
    var t12 = $('#chipsTries .chip[data-v="12"]'); if (t12) t12.classList.add('on');
    var p4 = $('#chipsPlayers .chip[data-v="4"]'); if (p4) p4.classList.add('on');

    function chipVal(sel, dflt) {
      var on = $(sel + ' .chip.on');
      return on ? parseInt(on.dataset.v, 10) : dflt;
    }

    $('#btnCreate').onclick = function () {
      setNick($('#nickInput').value);
      if (!R) { startOnline(pendingMode || 'duel'); }
      R.name = myNick();
      R.mode = pendingMode || 'duel';
      R.settings.time = chipVal('#chipsTime', 180);
      R.settings.maxAttempts = chipVal('#chipsTries', 12);
      R.settings.maxPlayers = chipVal('#chipsPlayers', 4);
      createRoom();
    };
    $('#btnJoin').onclick = function () {
      var code = ($('#codeInput').value || '').replace(/\D/g, '').slice(0, 4);
      if (code.length !== 4) { toast('4자리 코드를 입력하세요'); return; }
      setNick($('#nickInput').value);
      if (!R) startOnline(pendingMode || 'duel');
      R.name = myNick();
      tryJoin(code, false);
    };
    $('#codeInput').addEventListener('input', function () {
      this.value = this.value.replace(/\D/g, '').slice(0, 4);
    });
    $('#btnCopyLink').onclick = function () {
      var url = location.origin + location.pathname + '?room=' + R.code;
      copyText(url).then(function () { toast('초대 링크를 복사했습니다'); }).catch(function () { toast(url, 4000); });
    };
    $('#btnLeave').onclick = function () { leaveRoom(true); go('home'); };
    $('#btnReady').onclick = function () {
      var me = R && R.players.get(R.pid);
      if (!R || !me) return;
      me.ready = !me.ready;
      publishRoom({ t: 'ready', room: R.code, pid: R.pid, ready: me.ready });
      renderLobby();
    };
    $('#btnStart').onclick = function () { hostStart(); };

    // 게임 조작
    $('#pad').addEventListener('click', function (ev) {
      var k = ev.target.closest('.key');
      if (!k) return;
      pressKey(k.dataset.key);
    });
    $('#btnSetRandom').onclick = function () {
      if (G.phase !== 'set') return;
      var eq = E.generate(Math.random);
      G.cells = eq.split('');
      G.cursor = 8;
      G.lastColors = null;
      render(); toast('랜덤 수식: ' + eq, 2600);
    };
    $('#btnSetConfirm').onclick = function () {
      if (G.phase !== 'set') return;
      var s = G.cells.join('');
      var r = E.evaluateEquation(s);
      if (!r.ok) { toast('출제 불가: ' + (r.reason || '유효하지 않습니다')); return; }
      R.myAnswer = s;
      var meP = R.players.get(R.pid);
      if (meP) meP.ansReady = true;
      publishRoom({ t: 'setok', room: R.code, pid: R.pid });
      if (R.isHost) { broadcastSnapshot(); maybeStartBattle(); }
      G.phase = 'wait';
      toast('출제 확정 — 상대를 기다립니다', 2400);
      render();
    };
    $('#btnClear').onclick = function () { pressKey('clear'); };
    $('#btnRecall').onclick = function () {
      if (!G.myGuesses.length || G.lastColors) return;
      var last = G.myGuesses[G.myGuesses.length - 1];
      G.cells = last.cells.slice();
      G.cursor = 8;
      G.lastColors = null;
      renderInput();
    };

    $('#btnResultHome').onclick = function () { hideResult(); if (R) leaveRoom(false); resetGame(null); go('home'); };
    $('#btnResultLobby').onclick = function () {
      hideResult();
      if (G.mode === 'bot') { resetGame(null); go('home'); openDiffSheet(); return; }
      go('lobby'); renderLobby();
    };
    $('#btnResultAgain').onclick = function () {
      hideResult();
      if (G.mode === 'solo') { startSolo(); return; }
      if (G.mode === 'bot') { startBot(G.botDiff); return; }
      if (G.mode === 'duel' || G.mode === 'race') {
        if (R) {
          R.rematch[R.pid] = true;
          publishRoom({ t: 'rematch', room: R.code, pid: R.pid });
          toast('재경기를 요청했습니다');
          if (R.isHost) {
            var ids = Array.from(R.players.keys());
            if (ids.every(function (id) { return R.rematch[id] || id === R.pid; })) startRematch();
          }
        }
      }
    };

    // 키보드(데스크톱)
    document.addEventListener('keydown', function (ev) {
      if (screenName !== 'game') return;
      var k = ev.key;
      if (k === 'Backspace') { ev.preventDefault(); pressKey('back'); return; }
      if (k === 'Enter') { ev.preventDefault(); pressKey('submit'); return; }
      if (k === 'ArrowLeft') { G.cursor = Math.max(0, G.cursor - 1); renderBoard(); return; }
      if (k === 'ArrowRight') { G.cursor = Math.min(8, G.cursor + 1); renderBoard(); return; }
      var map = { '*': '×', '/': '÷', 'x': '×', 'X': '×', '−': '-', '＋': '+', '×': '×', '÷': '÷' };
      var ch = map[k] || k;
      if ('0123456789+-='.indexOf(ch) >= 0 || ch === '^' || ch === '×' || ch === '÷') {
        ev.preventDefault();
        pressKey(ch);
      }
    });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (res, rej) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        res();
      } catch (e) { rej(e); }
    });
  }

  /* ═══════════════════════════ 방 시작/리매치/나가기 ═══════════════════════════ */
  function hostStart() {
    if (!R || !R.isHost) return;
    if (R.mode === 'race') {
      R.seed = 'race-' + Math.random().toString(36).slice(2, 10);
      R.phase = 'battle';
      R.round = 1;
      R.startedAt = Date.now();
      R.deadlineAt = R.settings.time ? Date.now() + R.settings.time * 1000 : 0;
      R.result = null;
      R.finishCount = 0;
      R.players.forEach(function (p) { p.finished = false; p.order = 0; p.attempts = 0; p.greens = 0; });
      broadcastSnapshot();
    } else {
      R.phase = 'set';
      R.round = 0;
      R.result = null;
      R.roundDone = {};
      R.players.forEach(function (p) { p.ansReady = false; p.attempts = 0; });
      broadcastSnapshot();
    }
    onPhaseChange('lobby', R.phase);
  }

  function maybeStartBattle() {
    if (!R || !R.isHost || R.phase !== 'set') return;
    var ids = Array.from(R.players.keys());
    var all = ids.length >= 2 && ids.every(function (id) { var p = R.players.get(id); return p && p.ansReady; });
    if (!all) return;
    R.phase = 'battle';
    R.round = 1;
    R.roundDone = {};
    R.startedAt = Date.now();
    R.deadlineAt = R.settings.time ? Date.now() + R.settings.time * 1000 : 0;
    R.result = null;
    broadcastSnapshot();
    onPhaseChange('set', 'battle');
  }

  function startRematch() {
    if (!R || !R.isHost) return;
    R.rematch = {};
    G.myGuesses = [];
    G.keyColors = {};
    G.attempts = 0;
    G.submittedRound = 0;
    G.solved = false;
    G.pendingGid = null;
    G.phase = 'idle';
    startNewBoard();
    R.oppGuesses = [];
    R.oppAnswer = null;
    clearTimeout(R.graceTimer); R.graceTimer = null;
    clearTimeout(R.softTimer); R.softTimer = null;
    R.myAnswer = null;
    R.result = null;
    R.roundDone = {};
    R.players.forEach(function (p) { p.ansReady = false; p.ready = p.host; p.attempts = 0; p.finished = false; p.order = 0; p.colors = null; });
    R.finishCount = 0;
    if (R.mode === 'race') {
      R.seed = 'race-' + Math.random().toString(36).slice(2, 10);
      R.phase = 'battle';
      R.round = 1;
      R.startedAt = Date.now();
      R.deadlineAt = R.settings.time ? Date.now() + R.settings.time * 1000 : 0;
      broadcastSnapshot();
      onPhaseChange('over', 'battle');
    } else {
      R.phase = 'set';
      R.round = 0;
      broadcastSnapshot();
      onPhaseChange('over', 'set');
    }
  }

  function leaveRoom(notify) {
    if (R && R.code && net) {
      publishRoom({ t: 'bye', room: R.code, pid: R.pid, name: R.name });
    }
    if (R) {
      R.players.delete(R.pid);
      if (R.isHost) broadcastSnapshot();
    }
    R = null;
    G.mode = null;
    G.phase = 'idle';
    if (history.replaceState) {
      try { history.replaceState(null, '', location.pathname); } catch (e) {}
    }
  }

  /* ═══════════════════════════ 틱(타이머/프레즌스) ═══════════════════════════ */
  function tick() {
    renderTimer();
    if (!R) return;
    var now = Date.now();

    if (R.phase === 'battle' && R.deadlineAt && now >= R.deadlineAt) {
      if (R.isHost) {
        if (R.mode === 'race') {
          R.phase = 'over';
          R.result = { race: true };
          broadcastSnapshot();
          publishRoom({ t: 'reveal', answer: R.myAnswer });
          G.phase = 'over';
          showRaceResult();
        } else {
          hostFinalizeRound(true);
        }
      }
    }
    if (G.mode === 'race' && G.phase === 'guess' && R.deadlineAt && now >= R.deadlineAt) {
      G.phase = 'over';
      if (!R.isHost) { render(); }
    }

    // 프레즌스
    if (net && net.isOnline && R.code && now - (tick.lastPing || 0) > 5000) {
      tick.lastPing = now;
      publishRoom({ t: 'ping', room: R.code, pid: R.pid, name: R.name });
    }
    if (R.isHost) {
      var removed = false;
      R.players.forEach(function (p, id) {
        if (id === R.pid) return;
        if (now - (p.lastSeen || 0) > 22000) { R.players.delete(id); removed = true; }
      });
      if (removed) { broadcastSnapshot(); renderLobby(); toast('연결이 끊긴 참가자를 정리했습니다'); }
    } else if (R.hostId && now - (R.hostSeen || 0) > 25000) {
      // 방장과의 연결이 끊김
      if (!tick.hostWarned) { tick.hostWarned = true; toast('방장과의 연결이 끊어졌습니다', 3000); }
    } else {
      tick.hostWarned = false;
    }
  }

  /* ═══════════════════════════ 부팅 ═══════════════════════════ */
  function boot() {
    buildBoard();
    bindUI();
    E.warmUp();
    setInterval(tick, 400);

    var mode = null, code = '', wanted = '';
    try {
      var q = new URLSearchParams(location.search);
      mode = q.get('mode');
      code = (q.get('room') || '').replace(/\D/g, '').slice(0, 4);
      wanted = q.get('name') || '';
    } catch (e) {}
    if (wanted) setNick(wanted);
    var s = store();
    if ($('#nickInput')) $('#nickInput').value = s.nick || myNick();
    updateConnBadges();

    if (code) {
      pendingMode = 'duel';
      startOnline('duel');
      return;
    }
    if (mode === 'bot') {
      // URL로 바로 들어온 경우엔 난이도 시트 없이 선택값(없으면 보통)으로 시작
      var dq = '';
      try { dq = (new URLSearchParams(location.search).get('diff') || ''); } catch (e) {}
      startBot(DIFFS[dq] ? dq : 'normal');
      return;
    }
    if (mode === 'solo' || mode === 'duel' || mode === 'race') {
      openMode(mode);
      return;
    }
    go('home');
  }

  window.addEventListener('pagehide', function () {
    if (R && R.code && net) {
      try { publishRoom({ t: 'bye', room: R.code, pid: R.pid, name: R.name }); } catch (e) {}
    }
  });

  /* E2E/디버그용 최소 노출 */
  window.EQTL_APP = {
    G: G,
    get net() { return net; },
    get R() { return R; },
    startSolo: startSolo,
    startBot: startBot,
    DIFFS: DIFFS,
    botDiff: function () { return G.botDiff; },
    openDiffSheet: openDiffSheet,
    openMode: openMode,
    go: go,
    screen: function () { return screenName; },
    version: VERSION
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
