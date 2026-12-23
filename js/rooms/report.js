// 보고 룸: 예전 '결정 룸'(data/decisions.json)과 '확인 룸'(data/review.json)을 한 화면에 모은 곳.
//  - 확인 = 작업 결과 보고 (👍 좋아요 / ✏️ 고쳐 주세요 + 의견)   → data/review.json 에 저장
//  - 결정 = 보기 중에서 고르기 (+ 의견)                          → data/decisions.json 에 저장
// 저장 위치·형식은 예전 그대로라서 Claude 쪽 도구는 바뀌지 않아요. 2주 지난 끝난 항목은 data/_archive/ 로 옮겨 이 화면에 안 나와요.
import { h, paged } from '../ui.js';
import { card as decisionCard } from './decide.js?v=20261223a';
import { card as reviewCard } from './review.js?v=20261223a';
import * as outbox from '../outbox.js';

const KINDS = { all: '전체', check: '확인', decide: '결정' };
const TABS = { open: '처리할 것', sent: '보냄 · 반영 대기', done: '끝난 것' };
const GROUP = {
  open: x => ['확인 대기', '대기'].includes(x.status),
  sent: x => ['피드백', '답변됨'].includes(x.status),
  done: x => ['반영됨', '지난 내용', '결정됨', '회수'].includes(x.status),
};
const tt = x => { const n = Date.parse(x.createdAt || ''); return isNaN(n) ? 0 : n; };

let last = null;      // 마지막으로 불러온 자료 — 답을 낸 직후에는 다시 받지 않고 이것으로 그림

export async function render(ctx, rest) {
  const tab = TABS[rest[0]] ? rest[0] : 'open';
  const kind = KINDS[rest[1]] ? rest[1] : 'all';
  const [dec, rev] = last = (outbox.takeReuse() && last) || await Promise.all([
    ctx.store.getJSON('data/decisions.json', { decisions: [] }),
    ctx.store.getJSON('data/review.json', { items: [] }),
  ]);
  outbox.overlay('data/decisions.json', dec.data);
  outbox.overlay('data/review.json', rev.data);
  const all = [
    ...(dec.data.decisions || []).map(x => ({ x, kind: 'decide', t: tt(x) })),
    ...(rev.data.items || []).map(x => ({ x, kind: 'check', t: tt(x) })),
  ].sort((a, b) => b.t - a.t);
  const count = (tb, k) => all.filter(e => GROUP[tb](e.x) && (k === 'all' || e.kind === k)).length;
  ctx.setBadge('report', count('open', 'all'));
  const shown = all.filter(e => GROUP[tab](e.x) && (kind === 'all' || e.kind === kind));
  const href = (tb, k) => `#/report/${tb}/${k}`;
  const list = h('div', { class: 'review-list' });
  if (!shown.length) list.append(h('div', { class: 'card empty' }, tab === 'open' ? '지금 처리할 것이 없어요. 👍' : tab === 'sent' ? '보냈지만 아직 반영되지 않은 항목이 없어요.' : '최근 2주 안에 끝난 항목이 없어요.'));
  else list.append(pagedItems(ctx, shown, tab));
  return h('div', { class: 'page' },
    h('h1', {}, '🗳 보고'),
    h('p', { class: 'sub' }, 'Claude가 보고하고 묻는 곳이에요. [확인]은 결과를 보고 👍 좋아요 / ✏️ 고쳐 주세요로 답하고, [결정]은 보기를 골라 의견과 함께 제출해 주세요. 제출한 것은 Claude가 다음 작업 때 반영해요. 2주가 지난 끝난 항목은 이 화면에서 치워져 있어요.'),
    h('div', { class: 'tabs' }, Object.entries(TABS).map(([k, label]) => h('a', { href: href(k, kind), class: tab === k ? 'on' : '' }, `${label} (${count(k, kind)})`))),
    h('div', { class: 'rep-filter' }, Object.entries(KINDS).map(([k, label]) => h('a', { href: href(tab, k), class: `btn small ${kind === k ? 'primary' : ''}` }, `${label} ${count(tab, k)}`))),
    list);
}

function pagedItems(ctx, shown, tab) {
  return paged(shown, e => h('div', { class: 'rep-item' },
    h('span', { class: `rep-kind ${e.kind === 'check' ? 'k-check' : 'k-decide'}` }, e.kind === 'check' ? '확인' : '결정'),
    e.kind === 'check' ? reviewCard(ctx, e.x, tab) : decisionCard(ctx, e.x, tab)), { key: `report-${tab}`, size: 8 });
}
