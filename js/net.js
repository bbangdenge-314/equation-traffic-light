/*! 수식 신호등 v1 — net.js
 *  온라인 통신: Public MQTT over WebSocket (mqtt.js CDN + 로컬 폴백 사본)
 *  브로커 1순위 wss://broker.emqx.io:8084/mqtt, 2순위 wss://broker.hivemq.com:8884/mqtt
 *  두 브로커 모두 닿지 않으면 같은 기기 탭끼리 BroadcastChannel 로 플레이한다.
 */
(function (global) {
  'use strict';

  var BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ];

  function createNet() {
    var handlers = { message: [], status: [] };
    var client = null, url = null, mode = 'idle';
    var subs = Object.create(null);     // topic -> [fn]
    var ch = null;
    var retryTimer = null, closedByUser = false;
    var connecting = false;

    function emit(ev, d) {
      (handlers[ev] || []).slice().forEach(function (f) {
        try { f(d); } catch (e) { console.error('[net handler]', e); }
      });
    }
    function setMode(m, info) {
      mode = m;
      emit('status', {
        state: m,
        broker: url,
        transport: client ? 'mqtt' : (ch ? 'local' : 'none'),
        info: info || null
      });
    }
    function dispatch(topic, payload) {
      (subs[topic] || []).slice().forEach(function (fn) {
        try { fn(payload); } catch (e) { console.error('[net dispatch]', e); }
      });
    }

    function mqttReady() {
      if (global.mqtt) return Promise.resolve(true);
      if (global.__mqttReady) return global.__mqttReady;
      return Promise.resolve(false);
    }

    function tryConnect(u) {
      return new Promise(function (resolve) {
        var done = false;
        var c;
        try {
          c = global.mqtt.connect(u, {
            protocolVersion: 4,
            clean: true,
            connectTimeout: 6000,
            reconnectPeriod: 0,
            keepalive: 30,
            clientId: 'eqtl_' + Math.random().toString(36).slice(2, 10)
          });
        } catch (e) {
          resolve(false);
          return;
        }
        var to = setTimeout(function () {
          if (done) return;
          done = true;
          try { c.end(true); } catch (e) {}
          resolve(false);
        }, 8500);
        c.on('connect', function () {
          if (done) return;
          done = true;
          clearTimeout(to);
          client = c;
          url = u;
          resolve(true);
        });
        c.on('error', function () {
          if (done) return;
          done = true;
          clearTimeout(to);
          try { c.end(true); } catch (e) {}
          resolve(false);
        });
      });
    }

    function hook(c) {
      c.on('message', function (topic, buf) {
        var obj = null;
        try { obj = JSON.parse(buf.toString()); } catch (e) { return; }
        dispatch(topic, obj);
      });
      c.on('close', function () {
        if (closedByUser) return;
        client = null;
        setMode('reconnecting');
        scheduleRetry();
      });
      c.on('error', function () { /* close 이벤트가 재연결을 맡는다 */ });
    }

    function scheduleRetry() {
      if (closedByUser || retryTimer) return;
      retryTimer = setTimeout(function () {
        retryTimer = null;
        reconnect();
      }, 2500);
    }

    function resubscribeAll() {
      if (!client) return;
      Object.keys(subs).forEach(function (t) {
        if (subs[t].length) client.subscribe(t, { qos: 0 });
      });
    }

    function reconnect() {
      if (!url) return;
      tryConnect(url).then(function (ok) {
        if (ok) {
          hook(client);
          resubscribeAll();
          setMode('online', { reconnected: true });
          emit('status', { state: 'online', broker: url, transport: 'mqtt', info: { reconnected: true } });
        } else {
          scheduleRetry();
        }
      });
    }

    function startLocal(reason) {
      if (ch) { setMode('local', { reason: reason }); return; }
      try {
        ch = new BroadcastChannel('eqtl_v1');
        ch.onmessage = function (ev) {
          var d = ev.data;
          if (!d || !d.topic) return;
          dispatch(d.topic, d.payload);
        };
      } catch (e) {
        ch = null;
      }
      setMode(ch ? 'local' : 'offline', { reason: reason });
    }

    function connect(opts) {
      opts = opts || {};
      closedByUser = false;
      setMode('connecting');
      var list = opts.override ? [opts.override].concat(BROKERS) : BROKERS.slice();
      return mqttReady().then(function (ready) {
        if (!ready) { startLocal('mqtt 라이브러리를 불러오지 못했습니다'); return null; }
        function next(i) {
          if (i >= list.length) { startLocal('브로커에 연결하지 못했습니다'); return null; }
          if (opts.override && i === 1) { url = null; }
          return tryConnect(list[i]).then(function (ok) {
            if (ok) {
              hook(client);
              resubscribeAll();
              setMode('online');
              return url;
            }
            return next(i + 1);
          });
        }
        return next(0);
      });
    }

    function publish(topic, obj) {
      if (client && mode !== 'offline') {
        try {
          client.publish(topic, JSON.stringify(obj), { qos: 0, retain: false });
          return true;
        } catch (e) {
          console.error('[publish]', e);
        }
      }
      if (ch) {
        try { ch.postMessage({ topic: topic, payload: obj }); return true; } catch (e) {}
      }
      return false;
    }

    function subscribe(topic, fn) {
      if (!subs[topic]) {
        subs[topic] = [];
        if (client) client.subscribe(topic, { qos: 0 });
      }
      if (fn) subs[topic].push(fn);
      return function () {
        subs[topic] = (subs[topic] || []).filter(function (f) { return f !== fn; });
      };
    }

    function close() {
      closedByUser = true;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      if (client) { try { client.end(true); } catch (e) {} client = null; }
      if (ch) { try { ch.close(); } catch (e) {} ch = null; }
      setMode('idle');
    }

    return {
      on: function (ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return this; },
      connect: connect,
      publish: publish,
      subscribe: subscribe,
      close: close,
      get mode() { return mode; },
      get url() { return url; },
      get isOnline() { return mode === 'online' || mode === 'local'; },
      BROKERS: BROKERS
    };
  }

  global.Net = { createNet: createNet, BROKERS: BROKERS };
})(typeof window !== 'undefined' ? window : globalThis);
