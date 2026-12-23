import { GitHubStore, LocalStore } from './store.js';
import { h, toast, errorBox, loading } from './ui.js';
import * as outbox from './outbox.js';
export const ROOMS = [
  // 주 메뉴 (사이드바에 늘 보이는 룸)
  { id: 'requests', name: '요청함', ico: '📮', load: () => import('./rooms/requests.js') },
  { id: 'report', name: '보고', ico: '🗳', load: () => import('./rooms/report.js?v=20261223a') },
  { id: 'story', name: '스토리', ico: '🎬', load: () => import('./rooms/story.js') },
  // 자료실 (#/library 에서만 열림 — 처음 열 때 이 룸들의 자료는 불러오지 않음)
  { id: 'home', name: '홈', ico: '🏠', lib: true, desc: '요청·결정 현황과 최근 변경', load: () => import('./rooms/home.js') },
  { id: 'scenario', name: '시나리오', ico: '📜', lib: true, desc: '줄거리·장 구성', load: () => import('./rooms/scenario.js') },
  { id: 'system', name: '시스템', ico: '⚔️', lib: true, desc: '전투·성장 수치', load: () => import('./rooms/system.js') },
  { id: 'character', name: '캐릭터', ico: '🧑', lib: true, desc: '인물 설정·초상화', load: () => import('./rooms/character.js') },
  { id: 'art', name: '그림', ico: '🗂', lib: true, desc: '그림 보관함(등록·검수·수정 요청)', load: () => import('./rooms/art.js') },
  { id: 'writer', name: '작가 제안', ico: '✍️', lib: true, desc: '스토리 작가가 올린 제안', load: () => import('./rooms/writer.js') },
  { id: 'map', name: '맵', ico: '🗺️', lib: true, desc: '맵 편집·3D 배치', load: () => import('./rooms/map.js') },
  { id: 'ui', name: 'UI', ico: '🎨', lib: true, desc: '화면·메뉴 구성', load: () => import('./rooms/ui.js') },
  { id: 'codex', name: '코덱스', ico: '🤝', lib: true, desc: 'Codex 작업 지시서 (Codex 전용)', load: () => import('./rooms/codex.js') },
];
// 예전 주소(#/decide, #/review)는 보고 룸으로
const ALIAS = { decide: 'report', review: 'report' };
export const roomName = id => id === 'general' ? '일반' : id === 'library' ? '자료실' : ROOMS.find(r => r.id === (ALIAS[id] || id))?.name || id;

const DEFAULT_REPO = 'jamggureogi/pyle_claude';
const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

function makeStore() {
  if (params.has('local')) return new LocalStore();
  const token = localStorage.getItem('pyle.token');
  if (!token) return null;
  const [owner, repo] = (localStorage.getItem('pyle.repo') || DEFAULT_REPO).split('/');
  return new GitHubStore({ token, owner, repo });
}

let store = makeStore();
const ctx = {
  get store() { return store; },
  go: hash => { location.hash = hash; },
  refreshBadges: () => updateBadges(),
  setBadge: (id, n) => { const b = navLinks[id]?.querySelector('.badge'); if (b) { b.textContent = n; b.style.display = n ? '' : 'none'; } },
  logout() {
    localStorage.removeItem('pyle.token');
    store = null;
    render();
  },
};

async function connectWith(token, repoStr) {
  const [owner, repo] = repoStr.split('/');
  const s = new GitHubStore({ token, owner, repo });
  await s.check();
  localStorage.setItem('pyle.token', token);
  localStorage.setItem('pyle.repo', `${owner}/${repo}`);
  store = s;
}

// Let the browser's password manager keep the key, so other computers signed into
// the same browser account can fill it in with one click. Nothing is stored online by the studio.
async function rememberInBrowser(token) {
  try {
    if ('PasswordCredential' in window) {
      await navigator.credentials.store(new PasswordCredential({ id: 'pyle-studio', password: token, name: '신광전승 편집실' }));
    }
  } catch { /* the browser may refuse; the normal form save prompt still works */ }
}

async function autoFillFromBrowser() {
  try {
    if (!('PasswordCredential' in window)) return null;
    const c = await navigator.credentials.get({ password: true, mediation: 'optional' });
    return c?.password || null;
  } catch { return null; }
}

function setupPage() {
  const user = h('input', { name: 'username', autocomplete: 'username', value: 'pyle-studio', readonly: true, class: 'hidden-user' });
  const tokenIn = h('input', { name: 'password', type: 'password', placeholder: 'github_pat_로 시작하는 열쇠', autocomplete: 'current-password' });
  const repoIn = h('input', { value: localStorage.getItem('pyle.repo') || DEFAULT_REPO });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, '연결하기');
  const connect = async token => {
    btn.disabled = true;
    try {
      await connectWith(token, repoIn.value.trim());
      await rememberInBrowser(token);
      toast('연결됐어요!');
      render();
    } catch (e) { toast(e.message, true); btn.disabled = false; }
  };
  const form = h('form', { method: 'post', action: '#', onsubmit: e => {
    e.preventDefault();
    const token = tokenIn.value.trim();
    if (!token) return toast('열쇠를 입력해 주세요.', true);
    connect(token);
  } },
    user,
    h('label', { class: 'field' }, h('span', {}, '열쇠 (GitHub 토큰)'), tokenIn),
    h('label', { class: 'field' }, h('span', {}, '게임 자료 저장소'), repoIn),
    h('div', { class: 'row' }, btn));
  // Ask the browser for a saved key right away (one tap on most browsers).
  autoFillFromBrowser().then(t => { if (t && !tokenIn.value) { tokenIn.value = t; toast('브라우저에 저장된 열쇠를 불러왔어요. "연결하기"를 눌러 주세요.'); } });
  return h('div', { class: 'setup' },
    h('div', { class: 'card' },
      h('h1', {}, '신광전승 편집실'),
      h('p', { class: 'muted' }, '열쇠(GitHub 토큰)로 연결해요. 연결할 때 브라우저가 "비밀번호를 저장할까요?"라고 물으면 ', h('b', {}, '저장'), '을 눌러 주세요. 같은 브라우저 계정(구글·마이크로소프트 등)으로 로그인한 다른 컴퓨터에서는 열쇠가 자동으로 채워져요.'),
      form),
    h('div', { class: 'card' },
      h('h2', {}, '열쇠 만드는 방법'),
      h('ol', {},
        h('li', {}, h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank' }, 'GitHub 토큰 만들기 페이지'), '를 여세요.'),
        h('li', {}, 'Token name: ', h('b', {}, '신광전승 편집실'), ' / Expiration: 원하는 기간'),
        h('li', {}, 'Repository access: ', h('b', {}, 'Only select repositories'), ' → ', h('b', {}, 'pyle_claude'), ' 선택'),
        h('li', {}, 'Permissions에서 ', h('b', {}, '+ Add permissions'), ' → ', h('b', {}, 'Contents'), ' 체크 → 권한을 ', h('b', {}, 'Read and write'), '로 변경 (Metadata는 자동으로 추가돼요)'),
        h('li', {}, '맨 아래 ', h('b', {}, 'Generate token'), ' → 나온 열쇠를 위 칸에 붙여넣기')),
      h('p', { class: 'muted' }, '⚠️ 열쇠는 채팅이나 다른 곳에 붙여넣지 마세요. 잃어버렸으면 같은 페이지에서 새로 만들면 돼요.')));
}

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const room = parts[0] || 'requests';
  return { room: ALIAS[room] || room, rest: parts.slice(1) };
}

let shellMain, navLinks = {};
function buildShell() {
  navLinks = {};
  const nav = h('nav', {}, [...ROOMS.filter(r => !r.lib), { id: 'library', name: '자료실', ico: '🗃' }].map(r => {
    const a = h('a', { href: `#/${r.id}` }, h('span', { class: 'ico' }, r.ico), h('span', {}, r.name), h('span', { class: 'badge warn', style: { display: 'none' } }));
    navLinks[r.id] = a;
    return a;
  }));
  // 휴대폰에서는 아래 메뉴만 보이고 옆 칸의 [로그아웃]이 숨겨져, 토큰을 바꿔 다시 들어올 수 없었음 (사용자 12/14) → 메뉴 끝에 휴대폰 전용 로그아웃
  nav.append(h('a', { href: '#', class: 'm-only', onclick: e => { e.preventDefault(); if (confirm('로그아웃할까요? 새 토큰으로 다시 들어올 수 있어요.')) ctx.logout(); } }, h('span', { class: 'ico' }, '🚪'), h('span', {}, '로그아웃')));
  shellMain = h('main', { class: 'main' });
  app.replaceChildren(h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('div', { class: 'brand' }, '신광전승', h('small', {}, '통합 편집실')),
      nav,
      h('div', { class: 'foot' }, store.label, h('br'), h('a', { href: '#', onclick: e => { e.preventDefault(); ctx.logout(); } }, '로그아웃')),
    ),
    shellMain));
}

// 방 아이콘의 알림 숫자가 무엇인지 (요청 req_mwdt1e7334r9: "어디서 찾아야 할지를 모르겠습니다… 안내해 줄 수 있는 표시")
let badgeInfo = { waiting: [] };
const NOTICE_SKIP = ['home', 'requests', 'report', 'library', 'codex'];

function roomNotice(roomId, el, rest) {
  if (NOTICE_SKIP.includes(roomId)) return;
  const list = badgeInfo.waiting.filter(r => r.room === roomId);
  const tab = el.querySelector(`.tabs a[href$="/requests"]`);
  if (tab && list.length) tab.append(h('span', { class: 'badge warn', style: { marginLeft: '6px' } }, String(list.length)));
  if (!list.length || rest?.[0] === 'requests') return;
  const box = h('div', { class: 'card room-notice' },
    h('div', { class: 'row' },
      h('b', {}, `🔔 알림 ${list.length}건 — 이 방의 [요청함] 탭에 있는 요청이에요`),
      h('span', { class: 'spacer' }),
      h('a', { class: 'btn small primary', href: `#/${roomId}/requests` }, '요청함 탭 열기')),
    h('ul', {}, list.map(r => h('li', {}, h('span', { class: `badge ${r.status === '대기' ? 'warn' : 'info'}` }, r.status), ' ', r.title || '(제목 없음)'))));
  const anchor = el.querySelector('.tabs') || el.querySelector('.sub') || el.querySelector('h1');
  if (anchor) anchor.after(box); else el.prepend(box);
}

async function updateBadges() {
  try {
    const safe = (path, fb) => store.getJSON(path, fb).catch(() => ({ data: fb }));
    // 코덱스 작업(7MB)·그림 보관함은 여기서 읽지 않음 — 주 메뉴에는 요청함·보고·스토리만 있어서 필요 없음
    const [{ data }, dec, rev] = await Promise.all([safe('data/requests.json', { requests: [] }), safe('data/decisions.json', { decisions: [] }), safe('data/review.json', { items: [] })]);
    outbox.overlay('data/decisions.json', dec.data);
    outbox.overlay('data/review.json', rev.data);
    const special = {
      report: (dec.data.decisions || []).filter(d => d.status === '대기').length + (rev.data.items || []).filter(x => x.status === '확인 대기').length,
    };
    const waiting = (data.requests || []).filter(r => r.status === '대기' || r.status === '진행중');
    badgeInfo = { waiting };
    const drafts = (data.requests || []).filter(r => r.status === '임시저장').length;   // 감독 초안은 요청함에만 표시
    const count = room => waiting.filter(r => room === 'requests' || r.room === room).length + (room === 'requests' ? drafts : 0);
    for (const r of [...ROOMS, { id: 'library' }]) {
      const b = navLinks[r.id]?.querySelector('.badge');
      if (!b) continue;
      const n = r.id === 'library' ? 0 : r.id in special ? special[r.id] : count(r.id);
      b.textContent = n;
      b.style.display = n ? '' : 'none';
    }
  } catch { /* badges are optional */ }
}

let renderToken = 0;
async function render() {
  if (!store) { app.replaceChildren(setupPage()); return; }
  if (!shellMain || !document.body.contains(shellMain)) { buildShell(); updateBadges(); outbox.flush(); }
  const { room, rest } = parseHash();
  const def = room === 'library' ? { id: 'library', name: '자료실', load: () => import('./rooms/library.js') } : ROOMS.find(r => r.id === room) || ROOMS[0];
  const navId = def.lib ? 'library' : def.id;
  for (const [id, a] of Object.entries(navLinks)) a.classList.toggle('on', id === navId);
  const my = ++renderToken;
  shellMain.replaceChildren(h('div', { class: 'page' }, loading()));
  try {
    const mod = await def.load();
    const el = await mod.render(ctx, rest, def);
    if (my !== renderToken) return;
    shellMain.replaceChildren(el);
    if (def.lib && el.prepend) el.prepend(h('p', { class: 'muted', style: { fontSize: '13px', margin: '0 0 6px' } }, h('a', { href: '#/library' }, '← 자료실')));
    shellMain.scrollTop = 0;
    try { roomNotice(def.id, el, rest); } catch { /* 안내는 없어도 됨 */ }
  } catch (e) {
    if (my !== renderToken) return;
    shellMain.replaceChildren(h('div', { class: 'page' }, errorBox(e)));
  }
}

window.addEventListener('hashchange', render);
outbox.start(ctx);
render();
