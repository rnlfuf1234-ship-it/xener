/* XENER 공용 모듈 — 서버 동기화 + AI 호출
   [서버 모드]  구글 Apps Script 서버 주소를 등록하면: 저장마다 서버로 올리고(1.2초 모아서) 3초마다 내려받아 모든 기기가 같은 데이터를 봅니다.
   [직접 AI 모드] 서버 없이 Claude API 키만 등록하면: 이 브라우저에서 바로 AI가 답합니다(내부 테스트 전용 — 키가 브라우저에 저장되므로 외부 배포 금지).
   [둘 다 없으면] 기존 데모(시나리오 답변, 이 브라우저에만 저장) 그대로. */
(function () {
  var LS = 'xener_demo_v1', API_KEY = 'xener_api', REV_KEY = 'xener_rev', AIKEY = 'xener_key';
  var AI_MODEL = 'claude-haiku-5-5';
  var api = function () { return localStorage.getItem(API_KEY) || ''; };
  var aikey = function () { return localStorage.getItem(AIKEY) || ''; };
  var rev = parseInt(localStorage.getItem(REV_KEY) || '0', 10);
  var pushing = false, dirty = false, timer = null, lastErr = '';

  /* E단계 금지표현 (설계서 02 §6) — 서버판(Code.gs)과 동일 목록 */
  var BANNED = [/100\s*%/, /완치/, /부작용\s*없/, /보장/, /최고\s*의\s*효과/, /无副作用/, /保证/, /根治/];

  function setRev(r) { rev = r; try { localStorage.setItem(REV_KEY, String(r)); } catch (e) { } }
  function tm() { return new Date().toTimeString().slice(0, 5); }

  /* 기존 save()를 감싸서, 저장할 때마다 서버로도 보냄 */
  var save0 = window.save;
  if (typeof save0 === 'function') {
    window.save = function () {
      save0.apply(this, arguments);
      if (api()) { dirty = true; clearTimeout(timer); timer = setTimeout(push, 1200); }
    };
  }

  function push() {
    if (!api() || pushing) return Promise.resolve();
    pushing = true; dirty = false;
    return fetch(api(), {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'push', state: localStorage.getItem(LS) })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.ok) { setRev(j.rev); setDot(true); } else { setDot(false, j.reason); }
    }).catch(function (e) { setDot(false, '연결 실패'); })
      .then(function () { pushing = false; if (dirty) push(); });
  }

  function pull(force) {
    if (!api() || pushing || (dirty && !force)) return Promise.resolve(false);
    return fetch(api() + '?action=pull&since=' + (force ? 0 : rev))
      .then(function (r) { return r.json(); }).then(function (j) {
        if (!j.ok) { setDot(false, j.reason); return false; }
        setDot(true);
        if (j.rev > 0 && j.state && (force || j.rev > rev)) {
          setRev(j.rev);
          localStorage.setItem(LS, j.state);
          if (typeof window.load === 'function') window.load();
          if (typeof window.render === 'function') window.render();
          return true;
        }
        return false;
      }).catch(function (e) { setDot(false, '연결 실패'); return false; });
  }
  setInterval(function () { pull(false); }, 3000);

  function setDot(on, why) {
    lastErr = on ? '' : (why || '');
    var d = document.getElementById('syncdot');
    if (d) { d.style.background = on ? '#10B981' : '#F59E0B'; d.title = on ? '서버 연결됨' : '서버 안 됨: ' + lastErr; }
    var t = document.getElementById('synctxt');
    if (t) t.textContent = on ? '서버 연결됨 — 모든 기기 공유 중' : (api() ? '서버 응답 없음 (' + lastErr + ') — 이 브라우저에만 저장 중' : (aikey() ? '서버 미연결 · 직접 AI 모드(이 브라우저에서 Claude 호출)' : '서버 미연결 — 이 브라우저에만 저장'));
  }

  /* ---------- AI (설계서 02 파이프라인 — 서버/직접 공용 프롬프트) ---------- */
  function buildPrompt(S, convId, lang) {
    var c = (S.convs || []).filter(function (x) { return x.id === convId; })[0];
    if (!c) return null;
    if (c.st === 'human' || c.st === 'review') return { human: true };
    var kb = (S.hospitals || []).filter(function (h) { return h.sign === '유효'; }).map(function (h) {
      return { name: h.nm, area: h.area, langs: h.langs, procedures: h.procs, info_signed: h.signD };
    });
    var terms = (S.terms || []).map(function (t) { return { ko: t[0], zh: t[1], tw: t[2], ja: t[3], en: t[4] }; });
    var hist = (c.msgs || []).filter(function (m) { return m.w === 'p' || m.w === 'ai' || m.w === 'me'; })
      .slice(-12).map(function (m) {
        return { role: m.w === 'p' ? 'user' : 'assistant', content: m.w === 'p' ? (m.orig || m.ko || '') : (m.zh || m.txt || '') };
      });
    if (!hist.length || hist[hist.length - 1].role !== 'user') return null;
    var sys = [
      '당신은 한국 의료관광 유치업체 XENER의 다국어 상담 AI입니다.',
      '철칙(위반 시 답변 거부하고 needs_review=true):',
      '1) 아래 knowledge에 있는, 서명이 유효한 병원 정보만 안내한다. 지식에 없으면 "확인 후 안내" 템플릿으로 답한다.',
      '2) 의료적 판단(진단·치료효과 판정·증상 평가)을 하지 않는다. 통증·부작용·불만·환불은 needs_review=true.',
      '3) 예약은 "제안"까지만. 병원이 확인하기 전에 확정이라고 말하지 않는다.',
      '4) 치료효과 보장·100%·부작용 없음 등 의료광고 금지표현을 쓰지 않는다.',
      '5) 개인정보(연락처·여권 등)를 되묻지 않는다. 필요하면 needs_review=true.',
      '',
      '출력: JSON 한 개만. {"reply_native":"환자 언어(' + lang + ') 답변","reply_ko":"한국어 번역","basis":"근거(지식 항목명)","needs_review":false,"review_reason":""}',
      '말투: 존중·간결·2~4문장. 가격은 "약/대"로 범위 표현, 피부 상태에 따라 달라질 수 있음을 덧붙인다.',
      '',
      'knowledge(hospitals, 서명 유효만): ' + JSON.stringify(kb),
      'glossary: ' + JSON.stringify(terms)
    ].join('\n');
    return { sys: sys, hist: hist };
  }

  /* AI 결과를 상태에 반영 (검수 라우팅 포함 — Code.gs aiReply와 동일 규칙) */
  function applyAi(convId, j, via) {
    var S = JSON.parse(localStorage.getItem(LS));
    var c = (S.convs || []).filter(function (x) { return x.id === convId; })[0];
    if (!c) return null;
    var u = (S.customers || []).filter(function (x) { return x.id === c.cust; })[0];
    var nm = u ? u.nm : convId;
    var banned = BANNED.some(function (r) { return r.test(j.reply_native || '') || r.test(j.reply_ko || ''); });
    if (j.needs_review || banned) {
      c.st = 'review';
      c.risk = banned ? '금지표현 감지' : (j.review_reason || 'AI 판단 보류');
      c.slaStart = Date.now();
      c.draft = j.reply_ko || '';
      c.basis = 'AI 초안 — 검수 필요';
      c.msgs.push({ w: 'sys', t: 'AI 검수 요청 — ' + c.risk + ' (' + via + ')' });
      if (S.notis) { S.notis.unshift(['red', nm + ' AI 검수 요청 — ' + c.risk, '방금', '#/review']); S.notiNew = (S.notiNew || 0) + 1; }
    } else {
      c.msgs.push({ w: 'ai', txt: j.reply_ko || j.reply_native, zh: j.reply_native, basis: (j.basis || 'AI') + ' · ' + via, sec: '실제 AI', tm: tm() });
      if (S.cnt) S.cnt.auto = (S.cnt.auto || 0) + 1;
      c.last = '방금';
    }
    localStorage.setItem(LS, JSON.stringify(S));
    if (typeof window.load === 'function') window.load();
    if (typeof window.render === 'function') window.render();
    if (typeof window.save === 'function') window.save(); // 서버에도 반영
    return { ok: true, review: !!(j.needs_review || banned) };
  }

  function aiDirect(convId, lang) {
    var key = aikey();
    if (!key) return Promise.resolve(null);
    var S;
    try { S = JSON.parse(localStorage.getItem(LS)); } catch (e) { return Promise.resolve(null); }
    var p = buildPrompt(S, convId, lang);
    if (!p) return Promise.resolve(null);
    if (p.human) return Promise.resolve({ ok: false, human: true });
    return fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json'
      },
      body: JSON.stringify({ model: AI_MODEL, max_tokens: 600, system: p.sys, messages: p.hist })
    }).then(function (r) { return r.json(); }).then(function (d) {
      var txt = d && d.content && d.content[0] && d.content[0].text;
      if (!txt) return null;
      var j;
      try { j = JSON.parse(txt.replace(/^[\s\S]*?\{/, '{').replace(/\}[\s\S]*$/, '}')); } catch (e) { return null; }
      return applyAi(convId, j, 'Claude 직접');
    }).catch(function () { return null; });
  }

  window.XSYNC = {
    connected: function () { return !!api(); },
    url: api,
    lastErr: function () { return lastErr; },
    /* AI를 쓸 수 있는가(서버 또는 직접 키) */
    aiAvailable: function () { return !!api() || !!aikey(); },
    hasKey: function () { return !!aikey(); },
    setKey: function (k) { k = (k || '').trim(); if (k) localStorage.setItem(AIKEY, k); else localStorage.removeItem(AIKEY); },
    /* 서버 연결: 서버에 데이터가 있으면 그걸 받아오고, 비어 있으면 지금 데이터를 올림 */
    connect: function (url) {
      url = (url || '').trim();
      if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return Promise.resolve({ ok: false, reason: '주소가 script.google.com 웹 앱 URL(…/exec)이 아닙니다' });
      localStorage.setItem(API_KEY, url); setRev(0);
      return pull(true).then(function (adopted) {
        if (adopted) return { ok: true, mode: '서버 데이터를 받아왔습니다' };
        return push().then(function () { return { ok: true, mode: '이 기기의 데이터를 서버에 올렸습니다' }; });
      });
    },
    disconnect: function () { localStorage.removeItem(API_KEY); setDot(false); },
    /* AI 답 요청: 서버가 있으면 서버 AI → 없으면 직접 키 → 둘 다 없으면 null(화면이 시나리오로 대체) */
    ai: function (convId, lang) {
      if (api()) {
        var p = dirty ? push() : Promise.resolve();
        return p.then(function () {
          return fetch(api(), {
            method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'ai', convId: convId, lang: lang || 'zh' })
          });
        }).then(function (r) { return r.json(); }).then(function (j) {
          if (j && j.ok) return pull(true).then(function () { return j; });
          if (j && j.reason === 'human') return { ok: false, human: true };
          if (j && j.reason === 'nokey') return aiDirect(convId, lang); // 서버에 키 없으면 직접 키로 재시도
          return null;
        }).catch(function () { return aiDirect(convId, lang); });
      }
      return aiDirect(convId, lang);
    },
    pullNow: function () { return pull(true); },
    /* D-1 리마인드 즉시 발송 (예약 상세의 시뮬 버튼) — 발송했으면 true */
    remindNow: function (bid) {
      try {
        var S = JSON.parse(localStorage.getItem(LS));
        var b = (S.bookings || []).filter(function (x) { return x.id === bid; })[0];
        if (!b || b.st !== '확정' || b.remindSent) return false;
        sendRemind_(S, b);
        localStorage.setItem(LS, JSON.stringify(S));
        if (typeof window.load === 'function') window.load();
        if (typeof window.render === 'function') window.render();
        if (typeof window.save === 'function') window.save();
        return true;
      } catch (e) { return false; }
    },
    /* 사후 팔로업(M-10) 즉시 발송 (방문 완료 건, 시뮬 버튼) */
    followNow: function (bid) {
      try {
        var S = JSON.parse(localStorage.getItem(LS));
        var b = (S.bookings || []).filter(function (x) { return x.id === bid; })[0];
        if (!b || b.st !== '방문 완료' || b.followSent) return false;
        sendFollow_(S, b);
        localStorage.setItem(LS, JSON.stringify(S));
        if (typeof window.load === 'function') window.load();
        if (typeof window.render === 'function') window.render();
        if (typeof window.save === 'function') window.save();
        return true;
      } catch (e) { return false; }
    }
  };

  /* ---------- D-1 리마인드 엔진 ----------
     어느 화면이든 켜져 있으면 20초마다: 확정 예약 중 "예약 24시간 전"이 지난 건에 리마인드 카드 자동 발송.
     한계(1단계): 모든 화면이 꺼져 있으면 발송 시점이 다음 접속으로 밀림 — 상시 발송은 2단계 서버 크론. */
  function sendRemind_(S, b) {
    b.remindSent = true; b.remindAt = Date.now();
    var c = (S.convs || []).filter(function (x) { return x.cust === b.cust; })[0];
    if (c) {
      c.msgs.push({ w: 'remind', bid: b.id, hosp: b.hosp, proc: b.proc, when: b.when || '', dateTxt: b.date, tm: tm() });
      c.last = '방금'; c.unread = (c.unread || 0) + 1;
    }
    var u = (S.customers || []).filter(function (x) { return x.id === b.cust; })[0];
    if (S.notis) { S.notis.unshift(['green', 'D-1 리마인드 발송 — ' + (u ? u.nm : b.cust) + ' · ' + b.hosp, '방금', '#/booking']); S.notiNew = (S.notiNew || 0) + 1; }
    if (u && u.tl) u.tl.push([new Date().toISOString().slice(5, 10).replace('-', '/'), 'grn', 'D-1 리마인드 발송 — ' + b.hosp]);
  }
  /* 사후 팔로업(M-10): 방문 완료 + 3일 경과 시 자동 */
  function sendFollow_(S, b) {
    b.followSent = true; b.followAt = Date.now();
    var c = (S.convs || []).filter(function (x) { return x.cust === b.cust; })[0];
    if (c) {
      c.msgs.push({ w: 'follow', bid: b.id, hosp: b.hosp, proc: b.proc, tm: tm() });
      c.last = '방금'; c.unread = (c.unread || 0) + 1;
    }
    var u = (S.customers || []).filter(function (x) { return x.id === b.cust; })[0];
    if (S.notis) { S.notis.unshift(['blue', '사후 팔로업 발송 — ' + (u ? u.nm : b.cust) + ' · ' + b.hosp, '방금', '#/inbox']); S.notiNew = (S.notiNew || 0) + 1; }
    if (u && u.tl) u.tl.push([new Date().toISOString().slice(5, 10).replace('-', '/'), 'blu', '사후 팔로업 발송 (M-10) — ' + b.hosp]);
  }
  function remindScan() {
    try {
      var raw = localStorage.getItem(LS); if (!raw) return;
      var S = JSON.parse(raw); var changed = false;
      (S.bookings || []).forEach(function (b) {
        if (b.st === '방문 완료' && !b.followSent && b.doneAt && Date.now() >= b.doneAt + 3 * 24 * 3600 * 1000) {
          sendFollow_(S, b); changed = true; return;
        }
        if (b.st !== '확정' || b.remindSent || !b.when) return;
        var due = new Date(b.when).getTime() - 24 * 3600 * 1000;
        if (isNaN(due) || Date.now() < due) return;
        sendRemind_(S, b); changed = true;
      });
      if (changed) {
        localStorage.setItem(LS, JSON.stringify(S));
        if (typeof window.load === 'function') window.load();
        if (typeof window.render === 'function') window.render();
        if (typeof window.save === 'function') window.save();
      }
    } catch (e) { }
  }
  setInterval(remindScan, 20000);
  setTimeout(remindScan, 2500);

  if (api()) { setDot(false, '확인 중'); pull(false); }
})();
