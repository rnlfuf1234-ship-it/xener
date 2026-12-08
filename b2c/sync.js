/* XENER 공용 모듈 — 서버 동기화 + AI 호출 + 공용 규칙(분류·근거·개인정보 토큰·번역·재검)
   [서버 모드]  구글 Apps Script 서버 주소와 API 토큰을 등록하면: 저장마다 서버로 올리고(1.2초 모아서) 3초마다 내려받아 모든 기기가 같은 데이터를 봅니다.
                토큰은 localStorage 'xener_api_token' (콘솔 설정에서 입력 → XSYNC.setToken). 모든 요청 본문에 token 으로 실립니다.
   [직접 AI 모드] 서버 없이 Claude API 키만 등록하면: 이 브라우저에서 바로 AI가 답합니다(내부 테스트 전용 — 키가 브라우저에 저장되므로 외부 배포 금지).
   [둘 다 없으면] 기존 데모(시나리오 답변, 이 브라우저에만 저장) 그대로. 번역은 하지 않습니다(가짜 번역 금지 — null). */
(function () {
  var LS = 'xener_demo_v1', API_KEY = 'xener_api', REV_KEY = 'xener_rev', AIKEY = 'xener_key', TOKEN_KEY = 'xener_api_token';
  var AI_MODEL = 'claude-haiku-5-5';
  var api = function () { return localStorage.getItem(API_KEY) || ''; };
  var aikey = function () { return localStorage.getItem(AIKEY) || ''; };
  var token = function () { return localStorage.getItem(TOKEN_KEY) || ''; };
  var rev = parseInt(localStorage.getItem(REV_KEY) || '0', 10);
  var pushing = false, dirty = false, timer = null, lastErr = '';
  var H = 3600 * 1000;

  /* E단계 금지표현 (설계서 02 §6) — ban.js 의 XBAN 한 목록(S.banned)으로 검사. ban.js 가 없으면 아래 기본 정규식 */
  var BANNED = [/100\s*%/, /완치/, /부작용\s*없/, /보장/, /최고\s*의\s*효과/, /无副作用/, /保证/, /根治/];
  function banHit(S, t) {
    if (!t) return null;
    if (window.XBAN) { var L = S.banVer ? S.banned : window.XBAN.merge(S.banned); return window.XBAN.hit(t, L); }
    for (var i = 0; i < BANNED.length; i++) if (BANNED[i].test(t || '')) return String(BANNED[i]);
    return null;
  }
  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase(); }

  function setRev(r) { rev = r; try { localStorage.setItem(REV_KEY, String(r)); } catch (e) { } }
  function tm() { return new Date().toTimeString().slice(0, 5); }
  function mmdd() { return new Date().toISOString().slice(5, 10).replace('-', '/'); }

  /* 알림 한 형식: [cls, text, time, hash, type, ts, count] (앞 4칸은 예전과 같음) */
  function noti(S, cls, text, hash, type) {
    if (!S.notis) S.notis = [];
    S.notis.unshift([cls, text, '방금', hash, type || '', Date.now(), 1]);
    if (S.notis.length > 50) S.notis = S.notis.slice(0, 50);
    S.notiNew = (S.notiNew || 0) + 1;
  }
  function custOf(S, id) { return (S.customers || []).filter(function (x) { return x.id === id; })[0]; }

  /* ---------- 저장 후 화면 갱신 ---------- */
  function commit(S) {
    localStorage.setItem(LS, JSON.stringify(S));
    if (typeof window.load === 'function') window.load();
    if (typeof window.render === 'function') window.render();
    if (typeof window.save === 'function') window.save(); // 서버에도 반영
  }

  /* 기존 save()를 감싸서, 저장할 때마다 서버로도 보냄 */
  var save0 = window.save;
  if (typeof save0 === 'function') {
    window.save = function () {
      save0.apply(this, arguments);
      if (api()) { dirty = true; clearTimeout(timer); timer = setTimeout(push, 1200); }
    };
  }

  function post(body) {
    body.token = token();
    return fetch(api(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }
  function why(j) { return j && j.reason === 'auth' ? '인증 실패 — API 토큰 확인' : (j && j.reason) || '오류'; }

  function push() {
    if (!api() || pushing) return Promise.resolve();
    pushing = true; dirty = false;
    return post({ action: 'push', state: localStorage.getItem(LS) }).then(function (j) {
      if (j.ok) { setRev(j.rev); setDot(true); } else { setDot(false, why(j)); }
    }).catch(function (e) { setDot(false, '연결 실패'); })
      .then(function () { pushing = false; if (dirty) push(); });
  }

  /* 내려받기도 POST(토큰을 주소에 싣지 않기 위해) */
  function pull(force) {
    if (!api() || pushing || (dirty && !force)) return Promise.resolve(false);
    return post({ action: 'pull', since: force ? 0 : rev }).then(function (j) {
      if (!j.ok) { setDot(false, why(j)); return j.reason === 'auth' ? 'auth' : false; }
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

  function setDot(on, w) {
    lastErr = on ? '' : (w || '');
    var d = document.getElementById('syncdot');
    if (d) { d.style.background = on ? '#10B981' : '#F59E0B'; d.title = on ? '서버 연결됨' : '서버 안 됨: ' + lastErr; }
    var t = document.getElementById('synctxt');
    if (t) t.textContent = on ? '서버 연결됨 — 모든 기기 공유 중' : (api() ? '서버 응답 없음 (' + lastErr + ') — 이 브라우저에만 저장 중' : (aikey() ? '서버 미연결 · 직접 AI 모드(이 브라우저에서 Claude 호출)' : '서버 미연결 — 이 브라우저에만 저장'));
  }

  /* ---------- F-011 개인정보 토큰화 (AI로 보내기 전 → 답이 오면 되돌림, 표는 메모리에만) ---------- */
  var PII_RX = [
    ['EMAIL', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
    ['PASSPORT', /\b[A-Z]{1,2}\d{7,8}\b/g],
    ['PHONE', /(?:\+\d{1,3}[\s-]?)?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{4}\b/g]
  ];
  function newTable() { return { tok: {}, val: {}, n: {} }; }
  function tokOf(T, kind, v) {
    if (T.val[v]) return T.val[v];
    T.n[kind] = (T.n[kind] || 0) + 1;
    var t = '[' + kind + '_' + T.n[kind] + ']';
    T.val[v] = t; T.tok[t] = v; return t;
  }
  function tokenize(text, names, T) {
    T = T || newTable();
    var s = String(text == null ? '' : text);
    PII_RX.forEach(function (p) { s = s.replace(p[1], function (m) { return tokOf(T, p[0], m); }); });
    (names || []).filter(function (n) { return n && String(n).length >= 2; })
      .sort(function (a, b) { return String(b).length - String(a).length; })
      .forEach(function (n) { n = String(n); if (s.indexOf(n) >= 0) s = s.split(n).join(tokOf(T, 'NAME', n)); });
    return { text: s, table: T };
  }
  function detokenize(text, T) {
    if (text == null || !T) return text;
    return String(text).replace(/\[(EMAIL|PASSPORT|PHONE|NAME)_\d+\]/g, function (m) { return T.tok[m] != null ? T.tok[m] : m; });
  }
  /* 고객 이름 중 개인정보로 볼 것: 실명·마스킹명 (웹 방문자 자동 이름은 제외) */
  function piiNames(u) {
    if (!u || !u.nm || /\*\*\*/.test(u.nm) || /^(新客户|新客戶|新規のお客様|New Visitor|웹 방문자)/.test(u.nm)) return [];
    return [u.nm];
  }

  /* ---------- F-012 규칙 기반 의도 분류 (AI 없이도 동작, 4개 언어 + 한국어) ---------- */
  var INTENT_KW = {
    '위험': ['疼', '痛', '不满', '不滿', '退款', '退钱', '退錢', '投诉', '投訴', '感染', '流血', '化脓', '化膿', 'ヒリヒリ', '痛い', '痛み', '副作用', '不満', '返金', '苦情', '出血',
      'pain', 'hurt', 'sting', 'refund', 'side effect', 'complain', 'infection', 'bleeding', '통증', '아파', '아프', '부작용', '환불', '불만', '염증', '출혈', '따끔'],
    '가격': ['多少钱', '价格', '价钱', '费用', '多少錢', '價格', '費用', '價錢', 'いくら', '価格', '料金', '値段', 'how much', 'price', 'cost', ' fee', '얼마', '가격', '비용'],
    '예약': ['预约', '預約', '预订', '預訂', '予約', 'キャンセル', '日程', 'book', 'appointment', 'reserve', 'reschedul', 'cancel', '예약', '일정', '취소', '날짜'],
    '시술': ['超声刀', '音波拉提', 'ウルセラ', 'ulthera', '肉毒', 'ボトックス', 'botox', '线雕', '埋線', '糸リフト', 'thread', 'lift', '拉提', '术后', '術後', '恢复', '恢復',
      'ダウンタイム', 'downtime', 'swell', 'recovery', '肿', '腫', '울쎄라', '보톡스', '리프팅', '시술', '회복', '붓기']
  };
  function classify(text, S) {
    var t = String(text || '').toLowerCase(), hits = {}, why = [];
    Object.keys(INTENT_KW).forEach(function (k) {
      hits[k] = 0;
      var kws = INTENT_KW[k].slice();
      if (k === '시술' && S && S.terms) S.terms.forEach(function (r) { r.forEach(function (x) { if (x && !/비어 있음/.test(x)) kws.push(String(x).toLowerCase()); }); });
      kws.forEach(function (w) { w = String(w).toLowerCase(); if (w.trim() && t.indexOf(w.trim()) >= 0) { hits[k]++; why.push(w.trim()); } });
    });
    if (/\d{1,2}\s*(月|월)|\b(jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|下周|下週|来週|다음\s*주|next week/i.test(t)) { hits['예약']++; why.push('날짜'); }
    var r;
    if (hits['위험']) r = { intent: '위험', conf: Math.min(0.95, 0.8 + 0.05 * hits['위험']) };
    else if (hits['가격'] && hits['예약']) r = { intent: hits['예약'] > hits['가격'] ? '예약' : '가격', conf: 0.7 };
    else if (hits['가격'] || hits['예약']) { var k = hits['가격'] ? '가격' : '예약'; r = { intent: k, conf: Math.min(0.95, 0.85 + 0.05 * (hits[k] - 1)) }; }
    else if (hits['시술']) r = { intent: '시술', conf: Math.min(0.95, 0.85 + 0.05 * (hits['시술'] - 1)) };
    else r = { intent: '기타', conf: 0.3 };
    r.conf = Math.round(r.conf * 100) / 100;
    r.why = why.length ? '키워드: ' + why.filter(function (x, i) { return why.indexOf(x) === i; }).slice(0, 5).join(', ') : '맞는 키워드 없음';
    return r;
  }
  /* 검수함으로 보낼지: 위험이거나 신뢰도 0.8 미만 */
  function needsReview(cl) { return !cl || cl.intent === '위험' || cl.conf < 0.8; }

  /* ---------- F-013 근거 확인: basis 가 지식 항목(서명 유효 병원·시술·용어·빠른답변)과 맞아야 발송 ---------- */
  function basisOk(S, basis) {
    var b = norm(basis); if (!b) return false;
    var keys = ['확인 후 안내'];
    (S.hospitals || []).filter(function (h) { return h.sign === '유효'; }).forEach(function (h) {
      keys.push(h.nm); Object.keys(h.procs || {}).forEach(function (p) { keys.push(p); });
    });
    (S.terms || []).forEach(function (r) { r.forEach(function (x) { if (x && !/비어 있음/.test(x)) keys.push(x); }); });
    (S.templates || []).forEach(function (t) { keys.push(t[0]); });
    return keys.some(function (k) { k = norm(k); return k.length >= 2 && b.indexOf(k) >= 0; });
  }

  /* ---------- F-061 용어집: 해당 언어 번역이 빈 용어는 빼고 "쓰지 말 것" 지시 ---------- */
  var LANG_COL = { zh: 1, tw: 2, ja: 3, en: 4 };
  var LANG_NAME = { ko: '한국어', zh: '중국어 간체', tw: '중국어 번체', ja: '일본어', en: '영어' };
  function langCode(x) {
    x = String(x || '');
    if (LANG_NAME[x]) return x;
    if (/번체|繁/.test(x)) return 'tw'; if (/간체|중국/.test(x)) return 'zh';
    if (/일본|일어/.test(x)) return 'ja'; if (/영어|영/.test(x)) return 'en'; if (/한국/.test(x)) return 'ko';
    return 'zh';
  }
  function glossary(S, lang) {
    var col = LANG_COL[lang], use = [], missing = [];
    (S.terms || []).forEach(function (r) {
      if (!col) { use.push({ ko: r[0] }); return; }
      var v = r[col];
      if (!v || /비어 있음/.test(v)) missing.push(r[0]);
      else { var o = { ko: r[0] }; o[lang] = v; use.push(o); }
    });
    var lines = ['glossary(이 번역만 쓴다): ' + JSON.stringify(use)];
    if (missing.length) lines.push('다음 용어는 ' + (LANG_NAME[lang] || lang) + ' 번역이 용어집에 없으니 쓰지 말 것(꼭 필요하면 needs_review=true): ' + missing.join(', '));
    return lines;
  }

  /* ---------- AI (설계서 02 파이프라인 — 서버/직접 공용 프롬프트) ---------- */
  function buildPrompt(S, convId, lang) {
    var c = (S.convs || []).filter(function (x) { return x.id === convId; })[0];
    if (!c) return null;
    if (c.st === 'human' || c.st === 'review') return { human: true };
    var kb = (S.hospitals || []).filter(function (h) { return h.sign === '유효'; }).map(function (h) {
      return { name: h.nm, area: h.area, langs: h.langs, procedures: h.procs, info_signed: h.signD };
    });
    var T = newTable(), names = piiNames(custOf(S, c.cust));
    var hist = (c.msgs || []).filter(function (m) { return m.w === 'p' || m.w === 'ai' || m.w === 'me'; })
      .slice(-12).map(function (m) {
        var raw = m.w === 'p' ? (m.orig || m.ko || '') : (m.tr || m.zh || m.txt || '');
        return { role: m.w === 'p' ? 'user' : 'assistant', content: tokenize(raw, names, T).text };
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
      '6) [PHONE_1]·[NAME_1] 같은 꺾쇠 토큰은 개인정보 자리표시다. 그대로 두고 풀거나 지어내지 않는다.',
      '',
      '출력: JSON 한 개만. {"intent":"가격|시술|예약|위험|기타","conf":0~1 사이 숫자(의도 분류 확신도),"reply_native":"환자 언어(' + lang + ') 답변","reply_ko":"한국어 번역","basis":"근거(knowledge 의 병원명·시술명 또는 빠른답변 이름 그대로)","needs_review":false,"review_reason":""}',
      'basis 를 지식 항목 이름으로 대지 못하면 needs_review=true.',
      '말투: 존중·간결·2~4문장. 가격은 "약/대"로 범위 표현, 피부 상태에 따라 달라질 수 있음을 덧붙인다.',
      '',
      'knowledge(hospitals, 서명 유효만): ' + JSON.stringify(kb)
    ].concat(glossary(S, lang)).join('\n');
    return { sys: sys, hist: hist, table: T };
  }

  /* AI 결과를 상태에 반영 (검수 라우팅 포함 — Code.gs aiReply와 동일 규칙) */
  function applyAi(convId, j, via) {
    var S = JSON.parse(localStorage.getItem(LS));
    var c = (S.convs || []).filter(function (x) { return x.id === convId; })[0];
    if (!c) return null;
    var u = custOf(S, c.cust);
    var nm = u ? u.nm : convId;
    var lastP = (c.msgs || []).filter(function (m) { return m.w === 'p'; }).pop();
    var rule = classify(lastP ? (lastP.orig || lastP.ko) : '', S);
    var intent = j.intent || rule.intent;
    var conf = typeof j.conf === 'number' ? (j.conf > 1 ? j.conf / 100 : j.conf) : rule.conf;
    c.intent = intent; c.conf = Math.round(conf * 100); c.intentWhy = (j.intent ? 'AI' : '규칙') + ' · ' + rule.why;
    var banned = banHit(S, j.reply_native) || banHit(S, j.reply_ko);
    var reason = null;
    if (banned) reason = '금지 표현 "' + banned + '" (AI 답변)';
    else if (j.needs_review) reason = j.review_reason || 'AI 판단 보류';
    else if (intent === '위험' || rule.intent === '위험') reason = '위험 문의 (' + rule.why + ')';
    else if (conf < 0.8) reason = '의도 불확실 (' + Math.round(conf * 100) + '%)';
    else if (!basisOk(S, j.basis)) reason = '근거 없음';
    if (reason) {
      if (banned && S.cnt) S.cnt.blocked = (S.cnt.blocked || 0) + 1;
      c.st = 'review';
      c.risk = reason;
      c.slaStart = Date.now();
      c.draft = j.reply_ko || '';
      c.draftNative = j.reply_native || '';
      c.basis = j.basis ? 'AI 근거 "' + j.basis + '" — 검수 필요' : 'AI 초안 — 근거 없음';
      c.msgs.push({ w: 'sys', t: 'AI 검수 요청 — ' + c.risk + ' (' + via + ')' });
      noti(S, 'red', nm + ' AI 검수 요청 — ' + c.risk, '#/review?c=' + c.id, 'risk');
    } else {
      c.msgs.push({ w: 'ai', txt: j.reply_ko || j.reply_native, zh: j.reply_native, tr: j.reply_native, basis: j.basis + ' · ' + via, sec: '실제 AI', tm: tm(), at: Date.now() });
      if (S.cnt) S.cnt.auto = (S.cnt.auto || 0) + 1;
      c.last = '방금';
    }
    commit(S);
    return { ok: true, review: !!reason };
  }

  function claude(sys, msgs, maxTok) {
    return fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': aikey(), 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json'
      },
      body: JSON.stringify({ model: AI_MODEL, max_tokens: maxTok || 600, system: sys, messages: msgs })
    }).then(function (r) { return r.json(); }).then(function (d) {
      var txt = d && d.content && d.content[0] && d.content[0].text;
      if (!txt) return null;
      try { return JSON.parse(txt.replace(/^[\s\S]*?\{/, '{').replace(/\}[\s\S]*$/, '}')); } catch (e) { return null; }
    });
  }

  function aiDirect(convId, lang) {
    if (!aikey()) return Promise.resolve(null);
    var S;
    try { S = JSON.parse(localStorage.getItem(LS)); } catch (e) { return Promise.resolve(null); }
    var p = buildPrompt(S, convId, lang);
    if (!p) return Promise.resolve(null);
    if (p.human) return Promise.resolve({ ok: false, human: true });
    return claude(p.sys, p.hist, 600).then(function (j) {
      if (!j) return null;
      ['reply_native', 'reply_ko', 'basis', 'review_reason'].forEach(function (k) { if (j[k] != null) j[k] = detokenize(j[k], p.table); });
      return applyAi(convId, j, 'Claude 직접');
    }).catch(function () { return null; });
  }

  /* ---------- F-015 번역: 서버 → 직접 키 → 없으면 null (가짜 번역 금지) ---------- */
  function translateDirect(text, to) {
    if (!aikey()) return Promise.resolve(null);
    var S = {}; try { S = JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { }
    var tk = tokenize(text, [], null);
    var sys = ['한국 의료관광 상담 메시지 번역기. 받은 글을 ' + (LANG_NAME[to] || to) + '로 옮긴다.',
      '뜻을 더하거나 빼지 않는다. 의료 효과를 과장하지 않는다. [PHONE_1] 같은 토큰은 그대로 둔다.',
      '출력: JSON 한 개만. {"text":"번역문","conf":0~1 사이 숫자(번역 확신도)}'].concat(to === 'ko' ? [] : glossary(S, to)).join('\n');
    return claude(sys, [{ role: 'user', content: tk.text }], 800).then(function (j) {
      if (!j || !j.text) return null;
      return { text: detokenize(j.text, tk.table), conf: typeof j.conf === 'number' ? j.conf : 0, via: 'Claude 직접' };
    }).catch(function () { return null; });
  }
  function translate(text, toLang) {
    var to = langCode(toLang);
    if (!text) return Promise.resolve(null);
    var done = function (r) {
      if (!r || !r.text) return null;
      if (r.conf < 0.8) return { ok: false, reason: 'low', text: r.text, conf: r.conf, via: r.via };
      return { ok: true, text: r.text, conf: r.conf, via: r.via };
    };
    if (api()) {
      return post({ action: 'translate', text: text, to: to }).then(function (j) {
        if (j && j.ok) return done({ text: j.text, conf: j.conf, via: '서버' });
        if (j && j.reason === 'nokey') return translateDirect(text, to).then(done);
        return null;
      }).catch(function () { return translateDirect(text, to).then(done); });
    }
    return translateDirect(text, to).then(done);
  }

  /* ---------- F-014 발신 후 전수 재검 ---------- */
  function recheck(S) {
    var out = [];
    (S.convs || []).forEach(function (c) {
      (c.msgs || []).forEach(function (m, i) {
        if (m.w !== 'ai' && m.w !== 'me') return;
        var w = banHit(S, m.txt) || banHit(S, m.zh) || banHit(S, m.tr);
        if (w) out.push({ conv: c.id, idx: i, word: w });
      });
    });
    return out;
  }

  /* ---------- F-082 당번 (S.duty 월~일 7칸, 야간 22:00~08:00 — 새벽은 전날 밤 당번) ---------- */
  function dutyInfo(S, now) {
    var d = new Date(now || Date.now()), h = d.getHours();
    var idx = (d.getDay() + 6) % 7; if (h < 8) idx = (idx + 6) % 7;
    var L = S.duty || [], tonight = L[idx] || '';
    var next = ''; for (var k = 1; k <= 7; k++) { var n = L[(idx + k) % 7]; if (n && n !== tonight) { next = n; break; } }
    var ops = (S.staff || []).filter(function (r) { return /운영/.test(r[2] || '') && /^활성/.test(r[4] || ''); }).map(function (r) { return r[0]; });
    return { idx: idx, tonight: tonight, next: next, ops: ops, quiet: h >= 22 || h < 8 };
  }
  function holdOn(c, now) { return !!(c.hold && (now || Date.now()) < c.hold.until); }

  window.XSYNC = {
    connected: function () { return !!api(); },
    url: api,
    lastErr: function () { return lastErr; },
    /* AI를 쓸 수 있는가(서버 또는 직접 키) */
    aiAvailable: function () { return !!api() || !!aikey(); },
    hasKey: function () { return !!aikey(); },
    setKey: function (k) { k = (k || '').trim(); if (k) localStorage.setItem(AIKEY, k); else localStorage.removeItem(AIKEY); },
    /* 서버 API 토큰 (Code.gs 스크립트 속성 API_TOKEN 과 같은 값) */
    hasToken: function () { return !!token(); },
    setToken: function (t) { t = (t || '').trim(); if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); },
    /* 서버 연결: 서버에 데이터가 있으면 그걸 받아오고, 비어 있으면 지금 데이터를 올림 */
    connect: function (url) {
      url = (url || '').trim();
      if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return Promise.resolve({ ok: false, reason: '주소가 script.google.com 웹 앱 URL(…/exec)이 아닙니다' });
      if (!token()) return Promise.resolve({ ok: false, reason: 'API 토큰을 먼저 입력해 주세요 (서버 스크립트 속성 API_TOKEN 과 같은 값)' });
      localStorage.setItem(API_KEY, url); setRev(0);
      return pull(true).then(function (adopted) {
        if (adopted === 'auth') { localStorage.removeItem(API_KEY); return { ok: false, reason: 'API 토큰이 서버와 다릅니다' }; }
        if (adopted) return { ok: true, mode: '서버 데이터를 받아왔습니다' };
        return push().then(function () { return { ok: true, mode: '이 기기의 데이터를 서버에 올렸습니다' }; });
      });
    },
    disconnect: function () { localStorage.removeItem(API_KEY); setDot(false); },
    /* AI 답 요청: 서버가 있으면 서버 AI → 없으면 직접 키 → 둘 다 없으면 null(화면이 시나리오로 대체) */
    ai: function (convId, lang) {
      if (api()) {
        var p = dirty ? push() : Promise.resolve();
        return p.then(function () { return post({ action: 'ai', convId: convId, lang: lang || 'zh' }); })
          .then(function (j) {
            if (j && j.ok) return pull(true).then(function () { return j; });
            if (j && j.reason === 'human') return { ok: false, human: true };
            if (j && j.reason === 'nokey') return aiDirect(convId, lang); // 서버에 키 없으면 직접 키로 재시도
            return null;
          }).catch(function () { return aiDirect(convId, lang); });
      }
      return aiDirect(convId, lang);
    },
    pullNow: function () { return pull(true); },
    /* F-012 규칙 분류: classify(text[, S]) → {intent, conf(0~1), why}. needsReview(cl) → 위험이거나 conf<0.8 */
    classify: classify,
    needsReview: needsReview,
    /* F-013 근거 확인: basisOk(S, basis) → 지식 항목과 맞으면 true */
    basisOk: basisOk,
    /* F-011 개인정보 토큰: pii.tokenize(text, [이름...], table?) → {text, table} / pii.detokenize(text, table) */
    pii: { tokenize: tokenize, detokenize: detokenize, table: newTable },
    /* F-015 번역: translate(text, 'zh'|'tw'|'ja'|'en'|'ko'|'중국어(간체)'…) → Promise<null | {ok:true,text,conf} | {ok:false,reason:'low',text,conf}> */
    translate: translate,
    langCode: langCode,
    /* F-014 전수 재검: recheck(S) → [{conv, idx, word}] */
    recheck: recheck,
    /* F-082 당번: duty(S[, now]) → {tonight, next, ops:[이름], quiet} */
    duty: dutyInfo,
    holdOn: holdOn,
    /* 알림 한 형식으로 넣기 (콘솔 밖 화면용 — 콘솔은 notify() 를 쓴다) */
    noti: noti,
    /* D-1 리마인드 즉시 발송 (예약 상세의 시뮬 버튼) — 발송했으면 true */
    remindNow: function (bid) {
      try {
        var S = JSON.parse(localStorage.getItem(LS));
        var b = (S.bookings || []).filter(function (x) { return x.id === bid; })[0];
        if (!b || b.st !== '확정' || b.remindSent) return false;
        sendRemind_(S, b); commit(S); return true;
      } catch (e) { return false; }
    },
    /* 사후 팔로업(M-10) 즉시 발송 (방문 완료 건, 시뮬 버튼) */
    followNow: function (bid) {
      try {
        var S = JSON.parse(localStorage.getItem(LS));
        var b = (S.bookings || []).filter(function (x) { return x.id === bid; })[0];
        if (!b || b.st !== '방문 완료' || b.followSent) return false;
        sendFollow_(S, b); commit(S); return true;
      } catch (e) { return false; }
    },
    scanNow: function () { scan(); }
  };

  /* ---------- 화면이 켜져 있을 때의 예약 엔진 (상시 발송은 서버 Code.gs cronTick — 5분 트리거) ----------
     같은 건은 remindSent/followSent 표시로 한 번만 — 서버와 화면이 같이 돌아도 겹치지 않음. */
  function sendRemind_(S, b) {
    b.remindSent = true; b.remindAt = Date.now();
    var c = (S.convs || []).filter(function (x) { return x.cust === b.cust; })[0];
    if (c) {
      c.msgs.push({ w: 'remind', bid: b.id, hosp: b.hosp, proc: b.proc, when: b.when || '', dateTxt: b.date, tm: tm(), at: Date.now() });
      c.last = '방금'; c.unread = (c.unread || 0) + 1;
    }
    var u = custOf(S, b.cust);
    noti(S, 'green', 'D-1 리마인드 발송 — ' + (u ? u.nm : b.cust) + ' · ' + b.hosp, '#/booking?b=' + b.id, 'remind');
    if (u && u.tl) u.tl.push([mmdd(), 'grn', 'D-1 리마인드 발송 — ' + b.hosp]);
  }
  /* 사후 팔로업(M-10): 방문 후 24시간 뒤 1회 (기능정의서 F-017) */
  function sendFollow_(S, b) {
    b.followSent = true; b.followAt = Date.now();
    var c = (S.convs || []).filter(function (x) { return x.cust === b.cust; })[0];
    if (c) {
      c.msgs.push({ w: 'follow', bid: b.id, hosp: b.hosp, proc: b.proc, tm: tm(), at: Date.now() });
      c.last = '방금'; c.unread = (c.unread || 0) + 1;
    }
    var u = custOf(S, b.cust);
    noti(S, 'blue', '사후 팔로업 발송 — ' + (u ? u.nm : b.cust) + ' · ' + b.hosp, '#/inbox?c=' + (c ? c.id : ''), 'follow');
    if (u && u.tl) u.tl.push([mmdd(), 'blu', '사후 팔로업 발송 (M-10) — ' + b.hosp]);
  }
  function visitTime(b) {
    if (typeof b.visitAt === 'number') return b.visitAt;
    if (b.when) { var t = new Date(b.when).getTime(); if (!isNaN(t)) return t; }
    return NaN;
  }
  function scan() {
    try {
      var raw = localStorage.getItem(LS); if (!raw) return;
      var S = JSON.parse(raw), changed = false, now = Date.now();
      (S.bookings || []).forEach(function (b) {
        if (b.st === '방문 완료' && !b.followSent) {
          var base = !isNaN(visitTime(b)) ? visitTime(b) : b.doneAt;
          if (base && now >= base + 24 * H) { sendFollow_(S, b); changed = true; }
          return;
        }
        if (b.st !== '확정' || b.remindSent) return;
        var t = visitTime(b); if (isNaN(t)) return;
        if (now >= t - 24 * H && now < t) { sendRemind_(S, b); changed = true; }
      });
      var D = dutyInfo(S, now);
      (S.convs || []).forEach(function (c) {
        /* 보류 24시간 → 검수함 다시 올림 (F-081) */
        if (c.hold && now >= c.hold.until) {
          var u = custOf(S, c.cust);
          c.msgs.push({ w: 'sys', t: '보류 24시간 경과 — 검수함 다시 올림 (사유: ' + c.hold.reason + ' · ' + c.hold.by + ')' });
          c.holdLog = (c.holdLog || []).concat([c.hold]); c.hold = null; c.slaStart = now;
          noti(S, 'amber', '보류 해제 — ' + (u ? u.nm : c.id) + ' 건이 검수함에 다시 올라왔습니다', '#/review?c=' + c.id, 'hold');
          changed = true;
        }
        /* 위험 알림 10분 무반응 → 다음 당번·운영 관리자 이관 알림 (F-082) */
        if (c.st === 'review' && !holdOn(c, now) && c.slaStart && now - c.slaStart >= 10 * 60000 &&
          !(c.seen && c.seen.at >= c.slaStart) && !(c.esc && c.esc.for === c.slaStart)) {
          var to = [D.next].concat(D.ops).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
          c.esc = { for: c.slaStart, to: to, at: now };
          var u2 = custOf(S, c.cust);
          noti(S, 'red', (u2 ? u2.nm : c.id) + ' 위험 문의 10분 무반응 — ' + to.join('·') + '에게 이관 알림', '#/review?c=' + c.id, 'escalate');
          changed = true;
        }
      });
      if (changed) commit(S);
    } catch (e) { }
  }
  setInterval(scan, 20000);
  setTimeout(scan, 2500);

  if (api()) { setDot(false, '확인 중'); pull(false); }
})();
