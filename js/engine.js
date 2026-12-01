/*! 수식 신호등 v1 — engine.js
 *  9칸 수식 파서 · 신호(색) 판정기 · 출제 생성기 · 추리 해결기
 *  방송 「데블스 플랜 3: 데드 어게인」 결승 3회전 룰 구현.
 *  외부 의존성 없음. 브라우저 전역 EQTL 로 노출.
 */
(function (global) {
  'use strict';

  /* ───────────────────────── 문자 집합 ───────────────────────── */
  var DIGITS = '0123456789';
  var OPS = '+-×÷^';
  var ALL = DIGITS + OPS + '=';

  function isDigit(c) { return c >= '0' && c <= '9'; }
  function isOp(c) { return OPS.indexOf(c) >= 0; }
  function inAll(c) { return ALL.indexOf(c) >= 0; }

  /* ─────────────────────── 유리수 (BigInt) ───────────────────────
   * 부동소수점 오차를 없애기 위해 분자/분모를 BigInt 로 유지한다.
   * 너무 커지는 값(9^9^9 등)은 '값 범위 초과'로 무효 처리.
   */
  var LIMIT = 1000000000000000n; // 1e15

  function bgcd(a, b) {
    if (a < 0n) a = -a;
    if (b < 0n) b = -b;
    while (b) { var t = a % b; a = b; b = t; }
    return a || 1n;
  }

  function rat(n, d) {
    if (d === 0n) throw new Error('0으로 나누기');
    if (d < 0n) { n = -n; d = -d; }
    var g = bgcd(n, d);
    n /= g; d /= g;
    if ((n < 0n ? -n : n) > LIMIT || d > LIMIT) throw new Error('값 범위 초과');
    return { n: n, d: d };
  }
  function qadd(a, b) { return rat(a.n * b.d + b.n * a.d, a.d * b.d); }
  function qsub(a, b) { return rat(a.n * b.d - b.n * a.d, a.d * b.d); }
  function qmul(a, b) { return rat(a.n * b.n, a.d * b.d); }
  function qdiv(a, b) {
    if (b.n === 0n) throw new Error('0으로 나누기');
    return rat(a.n * b.d, a.d * b.n);
  }
  function qpow(a, b) {
    if (b.d !== 1n) throw new Error('지수는 정수여야 합니다');
    var e = b.n;
    if (e === 0n) return { n: 1n, d: 1n };
    var neg = e < 0n;
    if (neg) e = -e;
    if (e > 64n) throw new Error('지수가 너무 큽니다');
    var res = { n: 1n, d: 1n }, base = a, k = e;
    while (k > 0n) {
      if (k & 1n) res = qmul(res, base);
      base = qmul(base, base);
      k >>= 1n;
    }
    if (neg) res = qdiv({ n: 1n, d: 1n }, res);
    return res;
  }
  function qeq(a, b) { return a.n * b.d === b.n * a.d; }
  function qkey(v) { return v.n.toString() + '/' + v.d.toString(); }
  function qtext(v) { return v.d === 1n ? v.n.toString() : v.n.toString() + '/' + v.d.toString(); }

  /* ───────────────────────── 형식 검사 ───────────────────────── */
  /* 한 변(등호로 나눈 조각)의 문법 검사. 문제 없으면 null, 있으면 사유 문자열. */
  function checkForm(s) {
    if (!s || !s.length) return '빈 칸이 있습니다';
    if (!isDigit(s[0])) return '기호로 시작할 수 없습니다';
    if (!isDigit(s[s.length - 1])) return '기호로 끝날 수 없습니다';
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (!inAll(c) || c === '=') return '허용되지 않는 문자: ' + c;
      if (isOp(c) && i > 0 && isOp(s[i - 1])) return '기호를 연속으로 쓸 수 없습니다';
    }
    var num = '';
    for (var j = 0; j < s.length; j++) {
      if (isDigit(s[j])) { num += s[j]; }
      else {
        if (num.length > 1 && num[0] === '0') return '0으로 시작하는 수는 쓸 수 없습니다';
        num = '';
      }
    }
    if (num.length > 1 && num[0] === '0') return '0으로 시작하는 수는 쓸 수 없습니다';
    return null;
  }

  /* ───────────────────────── 수식 계산 ─────────────────────────
   * 우선순위: ^ (우결합) > × ÷ (좌결합) > + - (좌결합)
   */
  function evalExpr(str) {
    var toks = [], i, c;
    for (i = 0; i < str.length; i++) {
      c = str[i];
      if (isDigit(c)) {
        var j = i;
        while (j < str.length && isDigit(str[j])) j++;
        toks.push({ k: 'n', v: BigInt(str.slice(i, j)) });
        i = j - 1;
      } else if (isOp(c)) {
        toks.push({ k: 'o', v: c });
      } else {
        return { ok: false, reason: '허용되지 않는 문자: ' + c };
      }
    }
    var p = 0;
    function peekOp() { return (p < toks.length && toks[p].k === 'o') ? toks[p].v : null; }
    function atom() {
      var t = toks[p];
      if (!t || t.k !== 'n') throw new Error('수식이 올바르지 않습니다');
      p++;
      return { n: t.v, d: 1n };
    }
    function power() {
      var base = atom();
      if (peekOp() === '^') { p++; var ex = power(); return qpow(base, ex); }
      return base;
    }
    function term() {
      var v = power();
      for (;;) {
        var o = peekOp();
        if (o === '×' || o === '÷') { p++; var r = power(); v = (o === '×') ? qmul(v, r) : qdiv(v, r); }
        else return v;
      }
    }
    function expr() {
      var v = term();
      for (;;) {
        var o = peekOp();
        if (o === '+' || o === '-') { p++; var r = term(); v = (o === '+') ? qadd(v, r) : qsub(v, r); }
        else return v;
      }
    }
    try {
      var val = expr();
      if (p < toks.length) throw new Error('수식이 올바르지 않습니다');
      return { ok: true, value: val };
    } catch (e) {
      return { ok: false, reason: e && e.message ? e.message : '계산 오류' };
    }
  }

  /* 9칸 정답 수식 검사 */
  function evaluateEquation(s) {
    if (typeof s !== 'string') return { ok: false, reason: '수식이 아닙니다' };
    if (s.length !== 9) return { ok: false, reason: '9칸이 아닙니다 (' + s.length + '칸)' };
    for (var i = 0; i < s.length; i++) {
      if (!inAll(s[i])) return { ok: false, reason: '허용되지 않는 문자: ' + s[i] };
    }
    var parts = s.split('=');
    if (parts.length < 2) return { ok: false, reason: '등호(=)가 필요합니다' };
    for (var k = 0; k < parts.length; k++) {
      var bad = checkForm(parts[k]);
      if (bad) return { ok: false, reason: bad };
    }
    var v = null;
    for (var m = 0; m < parts.length; m++) {
      var r = evalExpr(parts[m]);
      if (!r.ok) return r;
      if (v === null) v = r.value;
      else if (!qeq(v, r.value)) return { ok: false, reason: '양변의 값이 다릅니다' };
    }
    return { ok: true, value: v, parts: parts };
  }

  /* ─────────────────────── 신호(색) 판정기 ───────────────────────
   * 1차: 자리·문자 모두 일치 → 초록, 정답 문자 카운트 차감
   * 2차: 남은 칸을 왼쪽부터 → 남은 개수 있으면 노랑(차감), 없으면 빨강
   */
  function judge(answer, guess) {
    var a = String(answer), g = String(guess);
    var n = Math.min(a.length, g.length);
    var counts = Object.create(null);
    for (var i = 0; i < a.length; i++) counts[a[i]] = (counts[a[i]] || 0) + 1;
    var res = new Array(n).fill('red');
    for (var j = 0; j < n; j++) {
      if (g[j] === a[j]) { res[j] = 'green'; counts[g[j]]--; }
    }
    for (var q = 0; q < n; q++) {
      if (res[q] === 'green') continue;
      var c = counts[g[q]] || 0;
      if (c > 0) { res[q] = 'yellow'; counts[g[q]] = c - 1; }
      else res[q] = 'red';
    }
    return res;
  }

  function countColors(colors) {
    var c = { green: 0, yellow: 0, red: 0 };
    for (var i = 0; i < colors.length; i++) c[colors[i]]++;
    return c;
  }

  /* 추리 기록에서 문자별 '최고 신호' (초록 > 노랑 > 빨강) */
  function bestKeyColors(guesses) {
    var rank = { green: 3, yellow: 2, red: 1 };
    var out = Object.create(null);
    for (var i = 0; i < guesses.length; i++) {
      var g = guesses[i];
      for (var k = 0; k < g.cells.length; k++) {
        var ch = g.cells[k], col = g.colors[k];
        if (!ch || !col) continue;
        if (!out[ch] || rank[col] > rank[out[ch]]) out[ch] = col;
      }
    }
    return out;
  }

  /* ───────────────────────── 난수 ───────────────────────── */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /* ─────────────────── 출제(정답 수식) 생성기 ───────────────────
   * 길이 1~7 의 '유효한 한 변' 표현을 값별로 모아 두고(고정 시드 → 모든
   * 브라우저에서 동일), 값이 같은 조각들을 '='로 이어 9칸 수식을 만든다.
   */
  var POOL_TARGET = 520, POOL_TRIES = 26000;
  var pools = null;

  function sampleExpr(len, rng) {
    var s = '';
    for (var i = 0; i < len; i++) {
      var canOp = i > 0 && i < len - 1 && !isOp(s[i - 1]);
      if (canOp && rng() < 0.40) s += OPS[Math.floor(rng() * OPS.length)];
      else s += DIGITS[Math.floor(rng() * DIGITS.length)];
    }
    return s;
  }

  /* 생성기 풀에 넣을 표현의 최소 품질: 장식용 연산(×1, ÷1, ^0, ^1)과
   * 세 자리 수, 0을 만드는 곱셈을 걸러 낸다. */
  function exprOk(s) {
    if (/[×÷^]1(?![0-9])/.test(s)) return false;
    if (/(^|[+\-×÷^])1[×÷]/.test(s)) return false;
    if (/[01]\^(?![0-9])/.test(s) || /\^[01](?![0-9])/.test(s)) return false;
    if (/\d{3,}/.test(s)) return false;
    if (/(^|[^0-9])0(?![0-9])/.test(s)) return false;   // 0을 피연산자로 쓰지 않음
    return true;
  }

  function buildPools() {
    var rng = mulberry32(0xC0FFEE ^ 0x9E3779B9);
    var out = {};
    for (var L = 1; L <= 7; L++) {
      var map = new Map();
      var accepted = 0, tries = 0;
      while (accepted < POOL_TARGET && tries < POOL_TRIES) {
        tries++;
        var s = sampleExpr(L, rng);
        if (checkForm(s)) continue;
        if (L > 1 && !exprOk(s)) continue;
        var r = evalExpr(s);
        if (!r.ok) continue;
        if (L > 1 && r.value.n === 0n) continue;
        var key = qkey(r.value);
        var arr = map.get(key);
        if (!arr) { arr = []; map.set(key, arr); }
        if (arr.length >= 24) continue;
        if (arr.indexOf(s) >= 0) continue;
        arr.push(s);
        accepted++;
      }
      out[L] = map;
    }
    return out;
  }

  function ensurePools() {
    if (!pools) pools = buildPools();
    return pools;
  }

  var compCache = Object.create(null);

  function comps2() { return [[1, 7], [2, 6], [3, 5], [4, 4], [5, 3], [6, 2], [7, 1]]; }
  function comps3() {
    var out = [];
    for (var a = 1; a <= 5; a++) for (var b = 1; b <= 5; b++) {
      var c = 7 - a - b;
      if (c >= 1) out.push([a, b, c]);
    }
    return out;
  }

  /* 해당 분할(길이 조합)에서 세 조각이 공유하는 값 키 목록 */
  function keysFor(comp) {
    var id = comp.join(',');
    if (compCache[id]) return compCache[id];
    var P = ensurePools();
    var keys = [];
    var first = P[comp[0]];
    if (first) {
      first.forEach(function (arr, key) {
        if (!arr.length) return;
        for (var i = 1; i < comp.length; i++) {
          var m = P[comp[i]];
          if (!m || !m.get(key) || !m.get(key).length) return;
        }
        keys.push(key);
      });
    }
    compCache[id] = keys;
    return keys;
  }

  /* 출제 품질: 계산은 맞지만 사람이 풀기엔 이상한 수식(양변 중복, 큰 수,
   * 0^ 같은 장식)을 감점해 방송에 어울리는 수식을 고른다. */
  function qualityOk(eq) {
    var sides = eq.split('=');
    for (var i = 0; i < sides.length; i++) {
      if (sides[i].length > 7) return false;
      if (sides.indexOf(sides[i]) !== i) return false;      // 같은 변 반복 금지
      var nums = sides[i].match(/\d+/g) || [];
      for (var j = 0; j < nums.length; j++) if (nums[j].length > 2) return false; // 세 자리 수 금지
    }
    return true;
  }

  function scoreEquation(eq, rng, value) {
    var ops = 0, kinds = {}, i;
    for (i = 0; i < eq.length; i++) {
      if (isOp(eq[i])) { ops++; kinds[eq[i]] = 1; }
    }
    var s = ops * 1.0 + Object.keys(kinds).length * 1.4;
    if (kinds['×']) s += 1.6;
    if (kinds['÷']) s += 2.0;
    if (kinds['^']) s += 2.2;
    if (eq.indexOf('=') !== eq.lastIndexOf('=')) s += 1.2;   // 다중 등호 보너스
    if (/(.)\1{3,}/.test(eq)) s -= 1.2;                       // 같은 문자 4연속 감점
    s -= ((eq.match(/[×÷^]1(?![0-9])/g) || []).length) * 1.4; // ×1 ÷1 ^1 채우기 감점
    if (/[01]\^|\^[01](?![0-9])/.test(eq)) s -= 3.2;         // 0^, 1^ 같은 장식 거듭제곱
    if (/0\^|\^0/.test(eq)) s -= 1.0;
    if (/=0\+|\+-0/.test(eq)) s -= 0.6;
    var zeros = (eq.match(/0/g) || []).length;
    if (zeros > 1) s -= (zeros - 1) * 0.7;
    var nums = eq.match(/\d+/g) || [], nsum = 0, big = 0;
    for (var n = 0; n < nums.length; n++) { var vv = parseInt(nums[n], 10); nsum += vv; if (vv > 30) big++; }
    s -= Math.min(3, nsum / 70) + big * 0.5;
    if (value) {
      var mag = value.n < 0n ? -value.n : value.n;
      if (value.d !== 1n) s -= 1.8;                 // 분수 결과는 조금 어렵게
      if (value.n < 0n) s -= 3.0;                   // 음수 결과는 피한다
      if (mag > 200n) s -= 3.0;
      else if (mag > 99n) s -= 1.4;
      if (mag === 0n) s -= 2.5;
    }
    s += rng() * 1.8;
    return s;
  }

  var recent = [];
  function pushRecent(e) { recent.push(e); if (recent.length > 60) recent.shift(); }

  /* 9칸 정답 수식 1개 생성
   * opts.ignoreRecent: 시드 기반 결정론 (모든 클라이언트가 같은 결과를 얻어야 할 때) */
  function generate(rng, opts) {
    rng = rng || Math.random;
    opts = opts || {};
    ensurePools();
    var last = null;
    for (var round = 0; round < 6; round++) {
      var cands = [];
      for (var t = 0; t < 14; t++) {
        var three = rng() < 0.14;
        var comps = three ? comps3() : comps2();
        var comp = comps[Math.floor(rng() * comps.length)];
        var keys = keysFor(comp);
        if (!keys.length) continue;
        var key = keys[Math.floor(rng() * keys.length)];
        var segs = [], ok = true;
        for (var i = 0; i < comp.length; i++) {
          var arr = ensurePools()[comp[i]].get(key);
          if (!arr || !arr.length) { ok = false; break; }
          segs.push(arr[Math.floor(rng() * arr.length)]);
        }
        if (!ok) continue;
        var eq = segs.join('=');
        if (eq.length !== 9) continue;
        if (!qualityOk(eq)) continue;
        var ev = evaluateEquation(eq);
        if (!ev.ok) continue;
        cands.push({ eq: eq, sc: scoreEquation(eq, rng, ev.value) });
      }
      if (!cands.length) continue;
      cands.sort(function (a, b) { return b.sc - a.sc; });
      last = cands[0].eq;
      var pick = cands[Math.floor(rng() * Math.min(5, cands.length))].eq;
      if (!opts.ignoreRecent && recent.indexOf(pick) >= 0) continue;
      pushRecent(pick);
      return pick;
    }
    return last;
  }

  function generateSeeded(seed) {
    return generate(mulberry32(hashStr(String(seed))), { ignoreRecent: true });
  }

  function generateMany(n, rng) {
    rng = rng || Math.random;
    var out = [], guard = 0;
    while (out.length < n && guard < n * 4) {
      guard++;
      var e = generate(rng);
      if (e && out.indexOf(e) < 0) out.push(e);
    }
    return out;
  }

  /* ─────────────────────── 추리 해결기 (봇) ───────────────────────
   * 후보 풀을 신호로 걸러 가며, 가장 많은 정보를 주는 후보를 고른다.
   */
  function sameColors(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /* 마지막 추리를 기억해 신호로 후보를 걸러 내는 해결기 */
  function createSolver(answer, rng, size) {
    rng = rng || Math.random;
    var pool = generateMany(size || 420, rng);
    if (pool.indexOf(answer) < 0) pool.push(answer);
    var used = Object.create(null);
    var last = null;
    var attempts = 0;

    function pick() {
      var cands = pool.filter(function (e) { return e !== answer || pool.length <= 2; });
      if (!cands.length) { pool = generateMany(size || 420, rng); pool.push(answer); cands = pool.slice(); }
      if (cands.length === 1) return cands[0];
      var samplePool = pool.slice(0, 220);
      var sample = cands.slice(0, 120);
      var bestG = sample[0], bestScore = -1e9;
      for (var i = 0; i < sample.length; i++) {
        var g = sample[i], buckets = Object.create(null), distinct = 0, maxB = 0;
        for (var j = 0; j < samplePool.length; j++) {
          var sig = judge(samplePool[j], g).join('');
          var c = buckets[sig] = (buckets[sig] || 0) + 1;
          if (c === 1) distinct++;
          if (c > maxB) maxB = c;
        }
        var sc = distinct * 4 - maxB * 3 - (used[g] ? 5 : 0) + rng() * 0.8;
        if (sc > bestScore) { bestScore = sc; bestG = g; }
      }
      return bestG;
    }

    return {
      attempts: function () { return attempts; },
      poolSize: function () { return pool.length; },
      next: function () {
        var g = pick();
        last = g;
        attempts++;
        used[g] = 1;
        return g;
      },
      feed: function (colors) {
        if (last == null) return;
        var lg = last;
        pool = pool.filter(function (e) { return sameColors(judge(e, lg), colors); });
        if (!pool.length) { pool = generateMany(size || 420, rng); pool.push(answer); }
      },
      solved: function (colors) { return colors.every(function (c) { return c === 'green'; }); }
    };
  }

  /* ───────────────────────── 공개 API ───────────────────────── */
  global.EQTL = {
    ALL_CHARS: ALL,
    LETTERS: ALL,
    DIGITS: DIGITS,
    OPS: OPS,
    evaluateEquation: evaluateEquation,
    checkForm: checkForm,
    judge: judge,
    countColors: countColors,
    bestKeyColors: bestKeyColors,
    generate: generate,
    generateSeeded: generateSeeded,
    generateMany: generateMany,
    createSolver: createSolver,
    mulberry32: mulberry32,
    hashStr: hashStr,
    sameColors: sameColors,
    warmUp: function () { ensurePools(); },
    _pools: function () { return pools; },
    _qtext: qtext
  };
})(typeof window !== 'undefined' ? window : globalThis);
