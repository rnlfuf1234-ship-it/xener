/* XENER 금지 표현 — 한 목록, 한 검사 함수.
   콘솔(사람 답변)·직원 앱·AI 답변(sync.js)이 모두 이 함수로 검사하고, 목록은 지식 관리 > 금지 표현(S.banned) 하나만 쓴다.
   서버(Code.gs)도 같은 기본 목록·같은 규칙을 갖고, 상태에 S.banned 가 있으면 그것을 쓴다.
   규칙: 띄어쓰기·대소문자 무시, 전각 ％ = %. 문구가 글 안에 들어 있으면 걸린다. */
(function () {
  var DEFAULT = ['100%', '보장', '완치', '부작용 없', '최고의 효과', '최저가', '완벽히 안전', '연예인', '지금 결정하면', '无副作用', '保证', '根治'];
  function norm(s) { return String(s == null ? '' : s).replace(/％/g, '%').replace(/\s+/g, '').toLowerCase(); }
  function hit(txt, list) {
    var t = norm(txt), L = (list && list.length) ? list : DEFAULT;
    for (var i = 0; i < L.length; i++) { var b = norm(L[i]); if (b && t.indexOf(b) >= 0) return L[i]; }
    return null;
  }
  /* 예전 저장분의 목록에 기본 문구를 더함 (같은 문구는 한 번만) */
  function merge(list) {
    var out = (list || []).slice();
    DEFAULT.forEach(function (d) { if (!out.some(function (x) { return norm(x) === norm(d); })) out.push(d); });
    return out;
  }
  window.XBAN = { DEFAULT: DEFAULT, hit: hit, merge: merge, norm: norm };
})();
