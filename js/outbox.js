// 보낼 편지함: 보고 룸의 답·의견은 누르는 즉시 화면에 반영하고, GitHub 저장은 뒤에서 차례로 해요.
// (결정 파일이 2MB가 넘어 저장에 3~6초가 걸리는데, 그동안 화면이 멈춰 있던 문제)
// 저장이 끝날 때까지 이 브라우저(localStorage)에 남겨 두어, 실패하거나 창을 닫아도 글이 사라지지 않고 다음에 열 때 이어서 보내요.
import { h } from './ui.js';

const KEY = 'pyle.outbox';
const CLOSED = ['결정됨', '회수', '반영됨', '지난 내용'];
const KINDS = {
  answer: { path: 'data/decisions.json', list: 'decisions', at: x => x.answer?.answeredAt, apply: (x, v) => { x.answer = v; x.status = '답변됨'; } },
  feedback: {
    path: 'data/review.json', list: 'items', at: x => x.feedback?.at,
    apply: (x, v) => {
      if (x.feedback?.at && x.feedback.at !== v.at) (x.feedbackHistory ||= []).push(x.feedback);
      x.feedback = v; x.status = '피드백';
    },
  },
};
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const write = l => localStorage.setItem(KEY, JSON.stringify(l));

let ctx = null, busy = false, timer = null, bar = null;
let sent = [];          // 방금 저장한 것 — GitHub가 잠깐 옛 내용을 돌려줘도 화면이 되돌아가지 않게 1분 동안 덧씌움
let reuse = 0;

export function start(c) {
  ctx = c;
  window.addEventListener('online', flush);
  flush();
}

// 답 하나 보내기. 화면은 기다리지 않아요.
export function send(kind, id, value, message) {
  const at = value.answeredAt || value.at;
  write([...read().filter(e => !(e.kind === kind && e.id === id)), { kind, id, value, at, message }]);
  reuse = Date.now();
  flush();
}

// 방금 낸 답 때문에 다시 그리는 것이면 큰 파일을 다시 받지 않아도 됨
export function takeReuse() { const r = Date.now() - reuse < 3000; reuse = 0; return r; }

// 불러온 자료에 아직 저장 중이거나 방금 저장한 답을 덧씌움
export function overlay(path, data) {
  sent = sent.filter(e => Date.now() - e.doneAt < 60000);
  for (const e of [...sent, ...read()]) {
    const k = KINDS[e.kind];
    if (k?.path !== path) continue;
    const x = (data[k.list] || []).find(y => y.id === e.id);
    if (x && !CLOSED.includes(x.status) && (k.at(x) || '') < e.at) k.apply(x, e.value);
  }
  return data;
}

function show(text, { error = false, hideAfter = 0 } = {}) {
  bar ||= document.body.appendChild(h('div', { id: 'outbox-bar' }));
  clearTimeout(bar.t);
  bar.className = error ? 'err' : '';
  bar.replaceChildren(h('span', {}, text), ...(error ? [h('button', { class: 'btn small', onclick: flush }, '다시 보내기')] : []));
  bar.style.display = '';
  if (hideAfter) bar.t = setTimeout(() => { bar.style.display = 'none'; }, hideAfter);
}

export async function flush() {
  if (busy || !ctx?.store) return;
  busy = true;
  clearTimeout(timer);
  try {
    let any = false;
    for (let list = read(); list.length; list = read()) {
      any = true;
      const path = KINDS[list[0].kind].path;
      const batch = list.filter(e => KINDS[e.kind].path === path);     // 같은 파일 것은 한 번에
      show(`저장하는 중… (${list.length})`);
      await ctx.store.updateJSON(path, d => {
        if (!d[KINDS[batch[0].kind].list]) throw new Error('자료 파일을 찾지 못했어요.');
        for (const e of batch) {
          const k = KINDS[e.kind];
          const x = (d[k.list] || []).find(y => y.id === e.id);
          if (x) k.apply(x, structuredClone(e.value));
        }
        return d;
      }, batch.map(e => e.message).join(' · '), {});
      sent.push(...batch.map(e => ({ ...e, doneAt: Date.now() })));
      const done = new Set(batch.map(e => `${e.kind}/${e.id}/${e.at}`));
      write(read().filter(e => !done.has(`${e.kind}/${e.id}/${e.at}`)));   // 저장하는 사이 고쳐 낸 것은 남김
    }
    if (any) show('✓ 저장됐어요', { hideAfter: 2500 });
  } catch (e) {
    show(`아직 저장하지 못했어요 (${read().length}건). 글은 그대로 있어요. ${e.message}`, { error: true });
    timer = setTimeout(flush, 20000);
  } finally { busy = false; }
}
