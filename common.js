// 프롬프터 공통 — 낭독본 해석(P.parse) · 음성 위치 맞추기(P.Matcher) · 창 사이 다리(Bridge)
// 조작 창 · 프롬프터 창 · 노드 시험이 같은 파일을 쓴다.
(function (root) {
  'use strict';
  const P = {};

  // ── 글자 정규화: 한글 · 영문 · 숫자만 남긴다(띄어쓰기 · 문장부호 무시) ──
  P.norm = (s) => String(s).toLowerCase().replace(/[^0-9a-z가-힣]/g, '');

  // 씬 번호 같은 «꼬리표» — **S01** · **S12-2** · **3-1**
  const LABEL_RE = /^(?:[A-Za-z]{1,3}\d+[\w\-.]*|\d+(?:-\d+)+)$/;

  // ── 한 줄 안의 조각 나누기 ──
  // 돌려주는 것: [{k:'w', text, b, i}] 말할 낱말 · {k:'dir', text} 지시문 · {k:'pause', text} 쉼 · {k:'slot', text} 그때 채워 읽는 자리
  P.inline = function (src) {
    let s = src
      .replace(/!\[\[[^\]]*\]\]/g, '')                       // 옵시디언 그림 넣기
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')                  // 마크다운 그림
      .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')          // [[문서|보이는 글]]
      .replace(/\[\[([^\]]*)\]\]/g, (m, a) => a.split('/').pop().replace(/#.*/, ''))
      .replace(/\[([^\]]+)\]\((?:https?:|\.|\/)[^)]*\)/g, '$1') // [글](주소)
      .replace(/==/g, '')
      .replace(/`/g, '');
    const out = [];
    let b = false, i = false;
    const RE = /(⏸\s*\d*(?:\.\d+)?\s*초?)|(🔈\s*(?:소리만)?)|(\([^)]*\)|（[^）]*）|\[[^\]]*\])|(〔[^〕]*〕)|(\*\*|__)|(\*)/g;
    let last = 0, m;
    const pushText = (t) => {
      for (const part of t.split(/\s+/)) if (part) out.push({ k: 'w', text: part, b, i });
    };
    while ((m = RE.exec(s))) {
      pushText(s.slice(last, m.index));
      last = RE.lastIndex;
      if (m[1]) out.push({ k: 'pause', text: m[1].replace(/\s+/g, '') });
      else if (m[2]) out.push({ k: 'dir', text: m[2].trim() });
      else if (m[3]) out.push({ k: 'dir', text: m[3] });
      else if (m[4]) out.push({ k: 'slot', text: m[4] });
      else if (m[5]) b = !b;
      else if (m[6]) i = !i;
    }
    pushText(s.slice(last));
    return out;
  };

  // ── 낭독본 전체 해석 ──
  // blocks: [{type:'para', lines:[[조각…]…]} | {type:'heading', text, level} | {type:'rule'} | {type:'note', text}]
  // words: 말할 낱말만 순서대로 [{text, norm, block, line}] — 낱말 조각에 id(=words 번호)가 붙는다
  P.parse = function (raw) {
    let text = String(raw || '').replace(/\r\n?/g, '\n');
    text = text.replace(/^﻿?---\n[\s\S]*?\n---\n/, '');           // 머리말(frontmatter)
    text = text.replace(/%%[\s\S]*?%%/g, '').replace(/<!--[\s\S]*?-->/g, ''); // 숨은 메모
    const blocks = [];
    const words = [];
    let para = null, inCode = false, inQuote = false;
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (/^(```|~~~)/.test(t)) { inCode = !inCode; para = null; continue; }
      if (inCode) continue;
      if (!t) { para = null; inQuote = false; continue; }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { blocks.push({ type: 'rule' }); para = null; continue; }
      if (/^>/.test(t) || inQuote) {                                   // 인용 · 콜아웃 = 메모
        inQuote = /^>/.test(t) || inQuote;
        blocks.push({ type: 'note', text: t.replace(/^>+\s?/, '') }); para = null; continue;
      }
      if (/^[-*+]\s+\[.\]/.test(t) || /^\/\//.test(t)) {               // 확인 목록 · // 메모
        blocks.push({ type: 'note', text: t.replace(/^\/\/\s?/, '') }); para = null; continue;
      }
      const h = t.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        blocks.push({ type: 'heading', level: h[1].length, text: h[2].replace(/[*_=`]/g, '') });
        para = null; continue;
      }
      const body = t.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '');
      const items = P.inline(body);
      // 굵은 씬 번호 → 꼬리표
      const ws = items.filter((x) => x.k === 'w');
      for (const x of ws) {
        const core = x.text.replace(/[.:·]+$/, '');
        if (x.b && LABEL_RE.test(core) && (ws.length === 1 || /^[A-Za-z]/.test(core))) { x.k = 'label'; }
      }
      if (!items.length) continue;
      if (!para) { para = { type: 'para', lines: [] }; blocks.push(para); }
      para.lines.push(items);
    }
    // 낱말 번호 매기기
    blocks.forEach((bl, bi) => {
      if (bl.type !== 'para') return;
      bl.lines.forEach((ln, li) => {
        for (const x of ln) {
          if (x.k !== 'w') continue;
          const n = P.norm(x.text);
          if (!n) { x.k = 'punct'; continue; }
          x.id = words.length;
          words.push({ text: x.text, norm: n, block: bi, line: li });
        }
      });
    });
    return { blocks, words };
  };

  // ── 음성 위치 맞추기 ──
  // 인식된 말의 꼬리(마지막 몇 글자)를 대본의 «지금 자리 근처»에서 근사 일치로 찾는다.
  // 지시문 · 꼬리표 · 쉼은 words에 없으니 저절로 건너뛴다. 애드리브 · 건너뛴 문장은 앞쪽 탐색으로,
  // 다시 읽기(NG)는 강하게 맞을 때만 뒤로 돌아간다.
  P.Matcher = class {
    constructor(words) {
      this.chars = []; this.charWord = []; this.wordStart = [];
      words.forEach((w, i) => {
        this.wordStart.push(this.chars.length);
        for (const c of w.norm) { this.chars.push(c); this.charWord.push(i); }
      });
      this.cursor = 0; // 지금까지 읽은 글자 수(다음에 읽을 글자 자리)
      this.opt = { tail: 14, back: 120, ahead: 320 };
    }
    get word() { return this.cursor > 0 ? this.charWord[this.cursor - 1] : -1; } // 마지막으로 읽은 낱말
    setWord(i) { // i번 낱말부터 읽을 차례로
      if (i <= 0) { this.cursor = 0; return; }
      if (i >= this.wordStart.length) { this.cursor = this.chars.length; return; }
      this.cursor = this.wordStart[i];
    }
    // 인식된 글을 받아 새 자리를 정한다. 움직였으면 {word, from, to, dist, m} 아니면 null
    feed(text) {
      const q = P.norm(text);
      const N = this.chars.length;
      if (q.length < 3 || !N) return null;
      const m = Math.min(q.length, this.opt.tail);
      const query = q.slice(-m);
      const lo = Math.max(0, this.cursor - this.opt.back);
      const hi = Math.min(N, this.cursor + this.opt.ahead);
      const n = hi - lo;
      let prev = new Array(n + 1).fill(0), cur = new Array(n + 1);
      for (let i = 1; i <= m; i++) {
        cur[0] = i;
        const qc = query[i - 1];
        for (let j = 1; j <= n; j++) {
          const c = qc === this.chars[lo + j - 1] ? 0 : 1;
          let v = prev[j - 1] + c;
          if (prev[j] + 1 < v) v = prev[j] + 1;
          if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
          cur[j] = v;
        }
        [prev, cur] = [cur, prev];
      }
      // prev[j] = 대본 (lo+j) 자리에서 끝나는 최소 편집 거리
      let best = null;
      for (let j = 1; j <= n; j++) {
        const d = prev[j];
        const end = lo + j;
        const delta = end - this.cursor;
        const r = d / m;
        let ok;
        if (delta >= -6 && delta <= 70) ok = m >= 6 ? r <= 0.34 : d === 0 && delta <= 30;
        else if (delta > 70) ok = m >= 9 && r <= 0.22;
        else ok = m >= 10 && r <= 0.15; // 뒤로(다시 읽기)
        if (!ok) continue;
        const pen = d + (delta >= 0 ? delta * 0.006 : -delta * 0.03);
        if (!best || pen < best.pen) best = { end, d, pen, delta };
      }
      if (!best) return null;
      if (best.delta <= 0 && best.delta > -8) return null; // 인식 고침에 따른 잔떨림은 무시
      if (best.delta === 0) return null;
      const from = this.word;
      this.cursor = best.end;
      return { word: this.word, from, to: this.word, dist: best.d, m, delta: best.delta };
    }
  };

  // ── 창 사이 다리 ──
  // 앱 안: 스위프트로 보낸다. 브라우저 시험(dev.html): 부모 창으로 보낸다.
  const Bridge = {
    send(msg) {
      try {
        if (root.webkit && root.webkit.messageHandlers && root.webkit.messageHandlers.bridge) {
          root.webkit.messageHandlers.bridge.postMessage(msg); return;
        }
      } catch (e) { /* 아래로 */ }
      if (root.parent && root.parent !== root) root.parent.postMessage({ __bridge: msg }, '*');
    },
    inApp() { return !!(root.webkit && root.webkit.messageHandlers && root.webkit.messageHandlers.bridge); },
  };

  P.escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // 대본을 HTML로 — 두 창이 같은 모양으로 그린다
  P.render = function (parsed, opt = {}) {
    const E = P.escape;
    const html = [];
    parsed.blocks.forEach((bl) => {
      if (bl.type === 'heading') { if (opt.headings !== false) html.push(`<div class="hd h${bl.level}">${E(bl.text)}</div>`); return; }
      if (bl.type === 'rule') { html.push('<div class="rule"></div>'); return; }
      if (bl.type === 'note') { if (opt.notes) html.push(`<div class="note">${E(bl.text)}</div>`); return; }
      const lines = bl.lines.map((ln) => {
        const parts = ln.map((x) => {
          if (x.k === 'w') return `<span class="w${x.b ? ' b' : ''}${x.i ? ' i' : ''}" data-i="${x.id}">${E(x.text)}</span>`;
          if (x.k === 'punct') return `<span class="p">${E(x.text)}</span>`;
          if (x.k === 'label') return opt.labels === false ? '' : `<span class="lb">${E(x.text)}</span>`;
          if (x.k === 'pause') return `<span class="ps">${E(x.text)}</span>`;
          if (x.k === 'slot') return `<span class="sl">${E(x.text)}</span>`;
          if (x.k === 'dir') return opt.dirs === false ? '' : `<span class="dr">${E(x.text)}</span>`;
          return '';
        }).filter(Boolean);
        return `<div class="ln">${parts.join(' ')}</div>`;
      });
      html.push(`<div class="pa">${lines.join('')}</div>`);
    });
    return html.join('');
  };

  root.P = P;
  root.Bridge = Bridge;
  if (typeof module !== 'undefined') module.exports = { P, Bridge };
})(typeof window !== 'undefined' ? window : globalThis);
