// Story room: chapters → scenes → lines. Edit speakers, expressions, order, and preview the dialogue box.
import { h, toast, loading, errorBox, confirmBox, modal, closeModal, hoverZoom, hideHoverZoom } from '../ui.js';
import { requestPanel, newId } from './requests.js';
import { makeDraggable, moveInArray } from '../drag.js';
import { loadRegistry, updateRegistry, viewImage } from '../assets.js';
import { portraitLayer, loadDialogueLayout, layoutStage, choiceOverlay } from '../portrait.js';

// 장(파일) 선택: 프롤로그 + 작가 제안에서 편입된 장들 (data/story/*.json)
let FILE = localStorage.getItem('pyle.storyFile') || 'data/story/prologue.json';
const CHARS = 'data/characters.json';
const STATUSES = ['확정', '초안', '수정필요', '작성필요'];
const statusClass = { 확정: 'ok', 초안: 'info', 수정필요: 'warn', 작성필요: 'danger' };
const CATEGORIES = { event: '이벤트', npc: 'NPC 대화', battle_start: '전투 시작', battle_after: '전투 후', field: '필드 조사', travel: '이동' };
const OPS = {
  set_flag: '플래그 설정', give_item: '아이템 지급', remove_item: '아이템 회수', show_cg: '일러스트 표시', hide_cg: '일러스트 숨김',
  show_illustration: '일러스트 표시', hide_illustration: '일러스트 닫기',
  fade_out: '화면 암전', fade_in: '암전 해제', camera_pan: '카메라 이동', start_battle: '전투 시작', add_party: '동료 합류', play_se: '효과음', play_bgm: '배경음악', wait: '잠시 대기',
  title_motion: '타이틀 연출', flash: '화면 번쩍임', shake: '화면 흔들림',
  // 필드 위 인물 연출 (RV-076): id=player(파일)·맵 인물·세운 인물, 자리=[x,y] 칸 또는 인물 id
  actor_show: '인물 세우기', actor_move: '인물 걷기', actor_face: '인물 방향', actor_hide: '인물 치우기', prop_rustle: '풀숲 흔들기',
  open_shop: '상점 열기', give_money: '돈 주기', go_map: '맵 옮기기', caption: '때 알림 (가운데 작은 창)', chapter_title: '장 제목 화면 (예: 제1장 끝)',
};
const REPEAT = { none: '전체 대화를 다시 (기본)', tail: '끝부분만 반복 (긴 대화용)', separate: '다시 말 걸면 따로 쓴 대사' };

// Kept between route changes so unsaved edits survive moving between scenes.
let S = null;

async function load(ctx) {
  const [st, ch, reg] = await Promise.all([ctx.store.getJSON(FILE), ctx.store.getJSON(CHARS, { characters: [] }), loadRegistry(ctx.store).catch(() => []), loadDialogueLayout(ctx.store)]);
  if (!st.data) { if (FILE !== 'data/story/prologue.json') { FILE = 'data/story/prologue.json'; localStorage.removeItem('pyle.storyFile'); return load(ctx); } throw new Error('스토리 데이터(data/story/prologue.json)가 없어요.'); }
  S = { story: st.data, sha: st.sha, chars: ch.data, assets: reg, dirty: new Set(), flowDirty: false, checked: new Set(), openGroups: new Set(), groupOpen: new Map(), store: ctx.store };
}

const uid = p => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const isDirty = () => S && (S.dirty.size || S.flowDirty);
window.addEventListener('beforeunload', e => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

function speakers() {
  return [...S.chars.characters.map(c => ({ id: c.id, name: c.displayName || c.name })), ...(S.chars.extraSpeakers || [])];
}
const charOf = id => S.chars.characters.find(c => c.id === id);
const firstSpeaker = () => S?.chars?.characters?.[0]?.id || 'system';
const speakerName = st => st.name || speakers().find(s => s.id === st.speaker)?.name || st.speaker;
const emotionLabel = e => S.chars.emotions?.[e] || e;

async function portraitUrl(speaker, emotion) {
  const c = charOf(speaker);
  const file = c?.portraits?.[emotion] || c?.portraits?.normal;
  if (!file) return null;
  try { return await S.store.blobUrl(file); } catch { return null; }
}

function markDirty(sceneId) { S.dirty.add(sceneId); updateSaveBar(); }

let saveBar;
// 화면에 실제로 붙어 있는 저장 막대를 씀 (사용자 12/3 "다른 장면으로 넘어갔다 와야 저장 버튼이 활성화" — 그리기가 겹치면 변수가 화면에 없는 옛 막대를 가리켰음)
const liveBar = () => (saveBar && saveBar.isConnected ? saveBar : document.querySelector('.savebar')) || saveBar;
function updateSaveBar() {
  saveBar = liveBar();
  if (!saveBar) return;
  const n = S.dirty.size + (S.flowDirty ? 1 : 0);
  saveBar.querySelector('.msg').textContent = n ? `저장 안 한 변경 ${n}건` : '모두 저장됨';
  saveBar.querySelector('button.save').disabled = !n || saving;
  saveBar.classList.toggle('dirty', !!n);
}

let saving = false;
async function save(ctx) {
  if (saving) return;
  saving = true;
  saveBar = liveBar();
  const btn = saveBar.querySelector('button.save');
  btn.disabled = true;
  // 저장 중임을 보이게 (사용자 req_mwqg5ry0bfvh "지웠는데 저장 입력이 안 됨" — 다른 팀이 같은 파일을 막 고쳤으면 몇 번 다시 시도하느라 시간이 걸림)
  saveBar.querySelector('.msg').textContent = '저장하는 중… (다른 팀이 같은 파일을 고쳤으면 몇 초 더 걸려요)';
  btn.textContent = '저장 중…';
  try {
    const dirty = [...S.dirty], flowDirty = S.flowDirty, deleted = S.deleted || new Set();
    // Merge only what changed here into the latest file, so Claude's edits to other scenes are kept.
    const next = await ctx.store.updateJSON(FILE, latest => {
      for (const id of dirty) {
        if (deleted.has(id)) delete latest.scenes[id];
        else if (S.story.scenes[id]) latest.scenes[id] = S.story.scenes[id];
      }
      if (flowDirty) latest.flow = S.story.flow;
      return latest;
    }, `스토리 수정: ${dirty.map(id => S.story.scenes[id]?.title || id).slice(0, 3).join(', ')}${dirty.length > 3 ? ' 외' : ''}`);
    S.story = next;
    S.dirty.clear(); S.flowDirty = false; S.deleted = new Set();
    toast('저장했어요.');
    saving = false; btn.textContent = '저장';
    updateSaveBar();
  } catch (e) {
    saving = false; btn.textContent = '저장';
    updateSaveBar();
    saveBar.querySelector('.msg').textContent = `저장하지 못했어요 (${e.message}) — 고친 내용은 그대로 있어요. [저장]을 다시 눌러 주세요.`;
    toast(`저장하지 못했어요: ${e.message}`, true);
  }
}

export async function render(ctx, rest) {
  const tab = rest[0] === 'requests' ? 'requests' : rest[0] === 'changes' ? 'changes' : rest[0] === 'gallery' ? 'gallery' : 'edit';
  const page = h('div', { class: 'page wide' },
    h('h1', {}, '🎬 스토리룸'),
    h('p', { class: 'sub' }, '장면 순서, 대사, 화자와 표정, 연출을 편집해요. 저장하면 Claude와 게임이 같은 내용을 봐요.'),
    h('div', { class: 'tabs' },
      h('a', { href: '#/story/edit', class: tab === 'edit' ? 'on' : '' }, '장면 편집'),
      h('a', { href: '#/story/changes', class: tab === 'changes' ? 'on' : '' }, '고친 대사 모아 보기'),
      h('a', { href: '#/story/gallery', class: tab === 'gallery' ? 'on' : '' }, '일러스트 모아보기'),
      h('a', { href: '#/story/requests', class: tab === 'requests' ? 'on' : '' }, '요청함')));
  if (tab === 'requests') { page.append(requestPanel(ctx, 'story')); return page; }
  if (tab === 'changes') { page.append(await changesPanel(ctx)); return page; }
  if (tab === 'gallery') { page.append(await cgGalleryPanel(ctx)); return page; }
  if (!S || S.store !== ctx.store || S.file !== FILE) await load(ctx);
  S.file = FILE;
  const sel = rest[1] && S.story.scenes[rest[1]] ? rest[1] : S.story.flow[0]?.id;
  const files = (await ctx.store.list('data/story').catch(() => [])).filter(f => f.name.endsWith('.json'));
  if (files.length > 1) {
    const fs = h('select', {}, files.map(f => h('option', { value: f.path, selected: f.path === FILE }, f.name === 'prologue.json' ? '프롤로그' : f.name.replace('.json', ''))));
    fs.onchange = async () => {
      if (isDirty() && !await confirmBox('저장 안 한 변경이 있어요. 버리고 다른 장으로 갈까요?', '이동')) { fs.value = FILE; return; }
      FILE = fs.value; localStorage.setItem('pyle.storyFile', FILE); S = null; ctx.go('#/story/edit');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    };
    page.append(h('div', { class: 'row', style: { marginBottom: '8px' } }, h('b', {}, '장'), fs));
  }
  saveBar = h('div', { class: 'savebar' },
    h('span', { class: 'msg' }),
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn small', onclick: async () => { if (!isDirty() || await confirmBox('저장 안 한 변경을 버리고 최신 내용을 불러올까요?', '불러오기')) { await load(ctx); window.dispatchEvent(new HashChangeEvent('hashchange')); } } }, '최신 불러오기'),
    h('button', { class: 'btn small primary save', onclick: () => save(ctx) }, '저장'));
  updateSaveBar();
  const editor = sceneEditor(ctx, sel);
  // 대사 칸에서 무엇이든 하나 바뀌면 바로 저장 버튼이 켜지게 (사용자 12/3 "대사 하나만 바껴도 저장 버튼이 활성화") — 칸마다 붙은 처리와 별도로 한 번 더
  const anyEdit = e => { if (sel && S.story.scenes[sel] && !e.target.closest('.search')) markDirty(sel); };
  editor.addEventListener('input', anyEdit);
  editor.addEventListener('change', anyEdit);
  page.append(saveBar, h('div', { class: 'story' }, flowTree(ctx, sel), editor));
  return page;
}

// ---------- left: flow tree ----------
function flowTree(ctx, sel) {
  const q = h('input', { class: 'search', placeholder: '대사·장면 검색' });
  const list = h('div', {});
  const counts = Object.values(S.story.scenes).reduce((a, s) => (a[s.status] = (a[s.status] || 0) + 1, a), {});
  const sceneLink = (id, indent, dropAttrs = {}) => {
    const s = S.story.scenes[id];
    if (!s) return null;
    const a = h('a', { href: `#/story/edit/${id}`, class: `${id === sel ? 'on' : ''} ${indent ? 'indent' : ''}`, ...dropAttrs },
      h('span', { class: 'grip' }, '⠿'),
      h('span', { class: `dot ${statusClass[s.status] || ''}`, title: s.status }),
      h('span', { class: 'name' }, s.title || id),
      s.claudeNote && h('span', { title: 'Claude가 새로 쓰거나 고친 대사 — 확인해 주세요' }, ' 🤖'),
      S.dirty.has(id) && h('span', { class: 'muted' }, ' •'));
    return a;
  };
  // Every row says where it lives: a top-level flow slot or a member slot inside a group.
  const wireDrag = (rowEl, src) => {
    const grip = rowEl.querySelector('.grip') || rowEl;
    makeDraggable(grip, rowEl, {
      accept: t => src.kind === 'flow' && S.story.flow[src.fi].kind === 'group' ? t.dataset.drop === 'flow' : true,
      onDrop: (t, before) => { moveFlow(src, t.dataset, before); S.flowDirty = true; rerender(ctx, sel); },
    });
  };
  // 묶음 안이 12개를 넘으면 장소(없으면 '마을 사람들')로 나눔. 작으면 나누지 않음.
  const subGroups = (f, ids) => {
    if (f.members.length <= 12) return [[null, ids]];
    const order = [], by = new Map();
    for (const id of ids) {
      const sc = S.story.scenes[id] || {};
      const label = (sc.location || '').trim() || '장소 적지 않은 대화';
      if (!by.has(label)) { by.set(label, []); order.push(label); }
      by.get(label).push(id);
    }
    return order.map(l => [l, by.get(l)]);
  };
  const draw = () => {
    const term = q.value.trim();
    const match = id => {
      const s = S.story.scenes[id];
      if (!term || !s) return true;
      return (s.title || '').includes(term) || flatSteps(s.steps).some(st => (st.text || '').includes(term) || (st.name || '').includes(term));
    };
    list.replaceChildren(...S.story.flow.map((f, i) => {
      if (f.kind === 'scene') {
        if (!match(f.id)) return null;
        const row = h('div', { class: 'flow-item', 'data-drop': 'flow', 'data-fi': i }, sceneLink(f.id), flowTools(ctx, i));
        wireDrag(row, { kind: 'flow', fi: i });
        return row;
      }
      const members = f.members.filter(match);
      if (term && !members.length) return null;
      // 접힘 상태: 사용자가 누른 대로 기억 (처음에는 고른 장면이 든 묶음만 펼침) — 사용자 12/9 '펼치면 다시 접히지 않음'
      const isOpen = (key, hasSel) => S.groupOpen.has(key) ? S.groupOpen.get(key) : hasSel;
      const toggle = (key, hasSel) => { S.groupOpen.set(key, !isOpen(key, hasSel)); draw(); };
      const open = !!term || isOpen(f.id, f.members.includes(sel));
      const head = h('div', { class: 'group-head', onclick: e => { if (e.target.closest('.grip') || e.target.closest('.flow-tools')) return; toggle(f.id, f.members.includes(sel)); } },
        h('span', { class: 'grip' }, '⠿'), h('span', {}, open ? '▾' : '▸'), h('span', { class: 'name' }, f.title), h('span', { class: 'badge' }, f.members.length), flowTools(ctx, i));
      const box = h('div', { class: 'flow-item group', 'data-drop': 'flow', 'data-fi': i }, head,
        open && h('div', {}, subGroups(f, members).map(([label, ids]) => {
          const rows = ids.map(id => {
            const mi = f.members.indexOf(id);
            const link = sceneLink(id, true, { 'data-drop': 'member', 'data-gid': f.id, 'data-mi': mi });
            if (link) wireDrag(link, { kind: 'member', gid: f.id, mi });
            return link;
          });
          if (label === null) return rows;
          // 큰 묶음은 장소별 작은 묶음으로 한 번 더 나눔 (사용자 12/9 '장면이 너무 잘게 쪼개져 고르기 불편')
          const key = f.id + '|' + label, hasSel = ids.includes(sel);
          const subOpen = !!term || isOpen(key, hasSel);
          return h('div', { class: 'sub-group' },
            h('div', { class: 'sub-group-head', onclick: () => toggle(key, hasSel) },
              h('span', {}, subOpen ? '▾' : '▸'), h('span', { class: 'name' }, label), h('span', { class: 'badge' }, ids.length)),
            subOpen && h('div', {}, rows));
        }),
          h('a', { href: '#', class: 'indent add', onclick: e => { e.preventDefault(); addScene(ctx, { group: f }); } }, '+ 이 묶음에 NPC 대화 추가')));
      makeDraggable(head.querySelector('.grip'), box, {
        accept: t => t.dataset.drop === 'flow',
        onDrop: (t, before) => { moveFlow({ kind: 'flow', fi: i }, t.dataset, before); S.flowDirty = true; rerender(ctx, sel); },
      });
      return box;
    }), loose());
  };
  // 흐름(장면 순서)에 안 든 장면 — 예전엔 목록에 아예 안 보였음 (사용자 12/9 대사 전체 다듬기). 자료는 그대로, 보여 주기만 장소별로.
  const loose = () => {
    const inFlow = new Set();
    for (const f of S.story.flow) { if (f.kind === 'scene') inFlow.add(f.id); else f.members.forEach(m => inFlow.add(m)); }
    const term = q.value.trim();
    const ids = Object.keys(S.story.scenes).filter(id => !inFlow.has(id) && (!term || (S.story.scenes[id].title || '').includes(term) || flatSteps(S.story.scenes[id].steps).some(st => (st.text || '').includes(term) || (st.name || '').includes(term))));
    if (!ids.length) return null;
    const fake = { id: '__loose', members: ids };
    const hasSel = ids.includes(sel);
    const open = !!term || (S.groupOpen.has('__loose') ? S.groupOpen.get('__loose') : hasSel);
    const isOpen = (key, hs) => S.groupOpen.has(key) ? S.groupOpen.get(key) : hs;
    const toggle = (key, hs) => { S.groupOpen.set(key, !isOpen(key, hs)); draw(); };
    const groups = fake.members.length <= 12 ? [[null, ids]] : subGroups(fake, ids);
    return h('div', { class: 'flow-item group loose' },
      h('div', { class: 'group-head', onclick: () => toggle('__loose', hasSel) },
        h('span', {}, open ? '▾' : '▸'), h('span', { class: 'name' }, '순서에 안 든 NPC 대화 (다시 말 걸기·숨은 대화 등)'), h('span', { class: 'badge' }, ids.length)),
      open && h('div', {}, groups.map(([label, gids]) => {
        const rows = gids.map(id => sceneLink(id, true));
        if (label === null) return rows;
        const key = '__loose|' + label, hs = gids.includes(sel), so = !!term || isOpen(key, hs);
        return h('div', { class: 'sub-group' },
          h('div', { class: 'sub-group-head', onclick: () => toggle(key, hs) }, h('span', {}, so ? '▾' : '▸'), h('span', { class: 'name' }, label), h('span', { class: 'badge' }, gids.length)),
          so && h('div', {}, rows));
      })));
  };
  q.addEventListener('input', draw);
  draw();
  const byClaude = Object.values(S.story.scenes).filter(x => x.claudeNote);
  const notice = byClaude.length > 0 && h('details', { class: 'claude-notice' },
    h('summary', {}, h('b', {}, `🤖 Claude가 새로 쓴 대사 ${byClaude.length}개`), ' — 눌러서 보기'),
    h('div', { class: 'row', style: { margin: '4px 0', gap: '8px', alignItems: 'center' } },
      h('span', { class: 'muted' }, '읽어 보고 장면마다 [확인했어요]를 누르거나, 이미 다 보셨으면 오른쪽 버튼으로 한 번에. 목록에도 🤖가 붙어 있어요.'),
      h('span', { class: 'spacer' }),
      // 사용자 req_mwkhz07vld3v (11/17): 하나씩 누르기 힘들다 → 한 번에 확인
      h('button', { class: 'btn small primary', onclick: async () => {
        if (!await confirmBox(`🤖 Claude가 새로 쓴 대사 ${byClaude.length}개를 모두 확인한 것으로 표시할까요?`, '모두 확인')) return;
        for (const x of byClaude) { delete x.claudeNote; markDirty(x.id); }
        ackStoryLines(ctx, FILE, null);          // 고친 대사 모아 보기에서도 이 장 대사를 뺌 (사용자 req_mwm6dq3uj3y8)
        rerender(ctx, sel);
        toast(`${byClaude.length}개 모두 확인 표시를 했어요. [저장]을 누르면 반영돼요.`);
      } }, '모두 확인했어요')),
    h('div', { class: 'links' }, byClaude.map(x => h('a', { href: `#/story/edit/${x.id}` }, x.title || x.id))));
  return h('div', { class: 'card tree story-tree' },
    notice,
    h('div', { class: 'row', style: { marginBottom: '8px', fontSize: '12px' } }, STATUSES.map(s => h('span', { class: `badge ${statusClass[s]}` }, `${s} ${counts[s] || 0}`))),
    h('div', { class: 'row', style: { gap: '6px', margin: '6px 0', fontSize: '12px' } },
      h('button', { class: 'btn small', onclick: () => { for (const k of [...S.groupOpen.keys()]) S.groupOpen.set(k, false); S.story.flow.forEach(f => { if (f.kind === 'group') S.groupOpen.set(f.id, false); }); S.groupOpen.set('__loose', false); draw(); } }, '▸ 묶음 모두 접기'),
      h('button', { class: 'btn small', onclick: () => { S.story.flow.forEach(f => { if (f.kind === 'group') S.groupOpen.set(f.id, true); }); draw(); } }, '▾ 모두 펼치기')),
    q, list,
    h('div', { class: 'row', style: { marginTop: '10px' } },
      h('button', { class: 'btn small', onclick: () => addScene(ctx, { after: sel }) }, '+ 장면'),
      h('button', { class: 'btn small', onclick: () => addGroup(ctx, sel) }, '+ NPC 묶음')));
}

// Move a scene/group between top-level flow slots and NPC group member slots.
function moveFlow(src, dst, before) {
  const flow = S.story.flow;
  const groupOf = id => flow.find(f => f.kind === 'group' && f.id === id);
  // take the item out
  let item;
  if (src.kind === 'flow') item = flow[src.fi];
  else item = { kind: 'scene', id: groupOf(src.gid).members[src.mi] };
  // remember the target object before indices shift
  const dstFlowItem = dst.drop === 'flow' ? flow[Number(dst.fi)] : null;
  const dstGroup = dst.drop === 'member' ? groupOf(dst.gid) : null;
  const dstMemberId = dstGroup ? dstGroup.members[Number(dst.mi)] : null;
  if (src.kind === 'flow') flow.splice(src.fi, 1);
  else groupOf(src.gid).members.splice(src.mi, 1);
  if (dstGroup) {
    if (item.kind === 'group') { flow.splice(src.fi, 0, item); return; }
    const at = dstGroup.members.indexOf(dstMemberId);
    dstGroup.members.splice(before ? at : at + 1, 0, item.id);
  } else {
    const at = flow.indexOf(dstFlowItem);
    flow.splice(before ? at : at + 1, 0, item);
  }
}

function flowTools(ctx, i) {
  const move = (e, d) => {
    e.preventDefault(); e.stopPropagation();
    const j = i + d;
    if (j < 0 || j >= S.story.flow.length) return;
    const f = S.story.flow;
    [f[i], f[j]] = [f[j], f[i]];
    S.flowDirty = true;
    rerender(ctx);
  };
  return h('span', { class: 'flow-tools' },
    h('button', { title: '위로', onclick: e => move(e, -1) }, '↑'),
    h('button', { title: '아래로', onclick: e => move(e, 1) }, '↓'));
}

function rerender(ctx, sceneId) {
  const cur = sceneId || location.hash.split('/')[3];
  const target = `#/story/edit/${cur || ''}`;
  if (location.hash === target) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else ctx.go(target);
}

function newScene(category = 'event') {
  return { id: uid('scene'), title: category === 'npc' ? '새 NPC 대화' : '새 장면', category, location: '', note: '', status: '초안', steps: [] };
}

function addScene(ctx, { after, group }) {
  const s = newScene(group ? 'npc' : 'event');
  S.story.scenes[s.id] = s;
  if (group) group.members.push(s.id);
  else {
    const idx = S.story.flow.findIndex(f => f.id === after || f.members?.includes(after));
    S.story.flow.splice(idx + 1, 0, { kind: 'scene', id: s.id });
  }
  S.flowDirty = true;
  markDirty(s.id);
  rerender(ctx, s.id);
}

async function addGroup(ctx, after) {
  const name = h('input', { placeholder: '예) 사건 뒤 · 마을 대화' });
  const ok = await modal('새 NPC 대화 묶음', h('label', { class: 'field' }, h('span', {}, '묶음 이름 (언제의 대화인지)'), name), [{ label: '취소', value: false }, { label: '만들기', value: true, primary: true }]);
  if (!ok || !name.value.trim()) return;
  const idx = S.story.flow.findIndex(f => f.id === after || f.members?.includes(after));
  const g = { kind: 'group', id: uid('group'), title: name.value.trim(), members: [] };
  S.story.flow.splice(idx + 1, 0, g);
  S.openGroups.add(g.id); S.groupOpen.set(g.id, true);
  S.flowDirty = true;
  addScene(ctx, { group: g });
}

// ---------- right: scene editor ----------
function sceneEditor(ctx, id) {
  const s = S.story.scenes[id];
  if (!s) return h('div', { class: 'card empty' }, '장면을 골라 주세요.');
  const change = () => markDirty(id);
  const input = (key, attrs = {}) => {
    const el = h(attrs.tag || 'input', { ...attrs, tag: null });
    el.value = s[key] || '';
    el.addEventListener('input', () => { s[key] = el.value; change(); });
    return el;
  };
  const statusSel = h('select', {}, STATUSES.map(v => h('option', { value: v, selected: s.status === v }, v)));
  statusSel.onchange = () => { s.status = statusSel.value; change(); };
  const catSel = h('select', {}, Object.entries(CATEGORIES).map(([v, l]) => h('option', { value: v, selected: s.category === v }, l)));
  catSel.onchange = () => { s.category = catSel.value; change(); rerender(ctx, id); };

  const stepsBox = h('div', { class: 'steps' });
  const drawSteps = () => stepsBox.replaceChildren(...stepList(ctx, s, s.steps, drawSteps, change));
  drawSteps();

  const del = async () => {
    if (!await confirmBox(`"${s.title}" 장면을 지울까요? 저장하기 전에는 되돌릴 수 있어요(최신 불러오기).`, '지우기')) return;
    S.story.flow = S.story.flow.filter(f => f.id !== id);
    for (const f of S.story.flow) if (f.members) f.members = f.members.filter(m => m !== id);
    delete S.story.scenes[id];
    (S.deleted ||= new Set()).add(id);
    S.flowDirty = true;
    markDirty(id);
    rerender(ctx, S.story.flow[0]?.id);
  };

  const ack = () => { delete s.claudeNote; ackStoryLines(ctx, FILE, [s.id]); change(); rerender(ctx, id); toast('확인 표시를 했어요. [저장]을 누르면 반영돼요.'); };
  const claudeBox = s.claudeNote && h('div', { class: 'card claude-note' },
    h('div', { class: 'row' }, h('b', {}, '🤖 Claude가 새로 쓴 대사예요'), h('span', { class: 'spacer' }), h('button', { class: 'btn small primary', onclick: ack }, '확인했어요')),
    h('p', { style: { margin: '6px 0 0', fontSize: '14px' } }, s.claudeNote.text || ''),
    h('p', { class: 'muted', style: { margin: '4px 0 0', fontSize: '12px' } }, '마음에 안 들면 바로 고치시거나 지워도 돼요.'));
  return h('div', { class: 'scene-ed' },
    claudeBox,
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('span', { class: `badge ${statusClass[s.status] || ''}` }, s.status),
        h('span', { class: 'muted', style: { fontSize: '12px' } }, `${CATEGORIES[s.category] || s.category} · id: ${s.id}`),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn small primary', onclick: () => preview(s) }, '▶ 미리보기'),
        h('button', { class: 'btn small', onclick: () => askReview(ctx, s) }, '💬 Claude 검토 요청'),
        h('button', { class: 'btn small danger', onclick: del }, '장면 삭제')),
      h('div', { class: 'scene-fields' },
        h('label', { class: 'field wide' }, h('span', {}, '장면 이름'), input('title')),
        h('label', { class: 'field' }, h('span', {}, '상태'), statusSel),
        h('label', { class: 'field' }, h('span', {}, '종류'), catSel),
        h('label', { class: 'field' }, h('span', {}, '장소'), input('location')),
        s.category === 'npc' && h('label', { class: 'field' }, h('span', {}, '대화 대상 (NPC 키)'), input('npc', { placeholder: '예) 인물 id 또는 resident_03' })),
        h('label', { class: 'field wide only-full' }, h('span', {}, '연출 메모 (클로드 작업 기록 · 게임에 안 나옴)'), input('note', { tag: 'textarea', rows: 2 }))),
      conditionsInfo(s)),
    h('div', { class: 'card' },
      h('div', { class: 'row', style: { marginBottom: '8px' } }, h('h2', { style: { margin: 0 } }, '대사와 연출'), h('span', { style: { width: '12px' } }), viewSwitch(drawSteps), h('span', { class: 'spacer' }), clipboardTools(s, s.steps, drawSteps, change)),
      stepsBox,
      addButtons(s.steps, drawSteps, change)),
    s.category === 'npc' && repeatEditor(ctx, s, change));
}

function conditionsInfo(s) {
  const parts = [];
  if (s.conditions && Object.keys(s.conditions).length) parts.push(`발생 조건: ${Object.entries(s.conditions).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  if (s.onceFlag) parts.push(`한 번만: ${s.onceFlag}`);
  return parts.length ? h('p', { class: 'muted only-full', style: { fontSize: '12px', margin: '4px 0 0' } }, parts.join(' · ')) : null;
}

function stepList(ctx, s, steps, redraw, change) {
  if (!steps.length) return [h('div', { class: 'empty' }, '아직 대사가 없어요. 아래 버튼으로 추가하세요.')];
  const mode = viewMode();
  if (mode === 'full') return steps.map((st, i) => stepRow(ctx, s, steps, st, i, redraw, change));
  // 이어진 명령을 띠 하나로
  const out = [];
  for (let i = 0; i < steps.length;) {
    if (steps[i].kind !== 'cmd') { out.push(stepRow(ctx, s, steps, steps[i], i, redraw, change)); i++; continue; }
    let j = i; while (j < steps.length && steps[j].kind === 'cmd') j++;
    out.push(stageBand(ctx, s, steps, i, j, redraw, change, mode));
    i = j;
  }
  return out;
}
function stageBand(ctx, s, steps, from, to, redraw, change, mode) {
  // 기본 화면: 연출 명령은 읽기 전용 회색 한 줄 (고치고 싶으면 그 자리에 지문으로 부탁 — 클로드가 바꿈)
  const items = steps.slice(from, to);
  return h('div', { class: 'band', title: '연출 요약 (클로드가 지문을 보고 짠 것). 고치고 싶으면 이 아래에 지문으로 적어 주세요.' },
    h('span', { class: 'band-ic' }, '🎬'),
    h('span', { class: 'band-txt' }, items.map(x => cmdText(x, steps)).join('  →  ')));
}

function stepRow(ctx, s, steps, st, i, redraw, change) {
  const row = h('div', { class: `step ${st.kind} ${S.checked.has(st.id) ? 'checked' : ''}`, 'data-drop': 'step', 'data-index': i });
  const grip = h('span', { class: 'grip' }, '⠿');
  makeDraggable(grip, row, {
    accept: t => t.dataset.drop === 'step' && t.parentElement === row.parentElement,
    onDrop: (t, before) => { moveInArray(steps, i, Number(t.dataset.index), before); change(); redraw(); },
  });
  const check = h('input', { type: 'checkbox', checked: S.checked.has(st.id), title: '복사할 대사 선택' });
  check.onchange = () => { check.checked ? S.checked.add(st.id) : S.checked.delete(st.id); row.classList.toggle('checked', check.checked); };
  const tools = h('div', { class: 'step-tools' },
    h('button', { title: '위로', onclick: () => { if (i > 0) { [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; change(); redraw(); } } }, '↑'),
    h('button', { title: '아래로', onclick: () => { if (i < steps.length - 1) { [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]]; change(); redraw(); } } }, '↓'),
    h('button', { title: '복제', onclick: () => { steps.splice(i + 1, 0, reId(st)); change(); redraw(); } }, '⧉'),
    h('button', { title: '아래에 대사 추가', onclick: () => { steps.splice(i + 1, 0, newLine(st.kind === 'line' ? st.speaker : firstSpeaker())); change(); redraw(); } }, '+'),
    h('button', { title: '삭제', class: 'del', onclick: () => { steps.splice(i, 1); change(); redraw(); } }, '✕'));

  let body;
  if (st.kind === 'line') {
    const pic = h('div', { class: 'pic' });
    const loadPic = () => portraitUrl(st.speaker, st.emotion).then(u => pic.replaceChildren(u ? h('img', { src: u }) : h('span', {}, speakerName(st).slice(0, 2))));
    loadPic();
    const spk = h('select', {}, speakers().map(sp => h('option', { value: sp.id, selected: sp.id === st.speaker }, sp.name)));
    const emoSel = h('select');
    const fillEmo = () => {
      const avail = Object.keys(charOf(st.speaker)?.portraits || {});
      const list = avail.length ? avail : ['normal'];
      if (!list.includes(st.emotion)) list.push(st.emotion || 'normal');
      emoSel.replaceChildren(...list.map(e => h('option', { value: e, selected: e === st.emotion }, emotionLabel(e) + (avail.length && !avail.includes(e) ? ' (그림 없음)' : ''))));
    };
    fillEmo();
    spk.onchange = () => { st.speaker = spk.value; change(); fillEmo(); loadPic(); nameIn.placeholder = `이름표: ${defName()}`; };
    emoSel.onchange = () => { st.emotion = emoSel.value; change(); loadPic(); };
    const defName = () => speakers().find(sp => sp.id === st.speaker)?.name || '';
    const nameIn = h('input', { class: 'name-in', placeholder: `이름표: ${defName()}`, value: st.name || '', title: '대사창에 뜨는 이름을 이 대사만 바꿔요. 비워 두면 기본 이름. 예) ???, 낯선 목소리, 풍차 관리인' });
    nameIn.oninput = () => { st.name = nameIn.value || undefined; if (!st.name) delete st.name; change(); };
    const text = h('textarea', { rows: 2, placeholder: '대사를 입력하세요' });
    text.value = st.text || '';
    text.oninput = () => { st.text = text.value; change(); };
    body = h('div', { class: 'line' }, pic,
      h('div', { class: 'line-main' },
        h('div', { class: 'row line-head' }, spk, emoSel, nameIn, viewMode() === 'full' && camPicker(st, steps, change), h('span', { class: 'sid' }, st.id)),
        text));
  } else if (st.kind === 'choice') {
    body = choiceEditor(ctx, s, steps, st, i, redraw, change);
  } else if (st.kind === 'direction') {
    // 지문 = 사용자가 말로 적는 연출 부탁. 클로드가 명령으로 바꾸면 staged=true (글을 고치면 다시 대기)
    const text = h('textarea', { rows: 2, placeholder: '원하는 연출을 말로 적어 주세요. 예) 멧돼지가 갑자기 튀어나오고 화면이 흔들린다 / 여기서 일러스트를 띄워 줘 / 카메라 더 천천히' });
    text.value = st.text || '';
    const badge = h('span', { class: `dir-badge ${st.staged ? 'done' : 'wait'}` }, st.staged ? '✓ 연출 반영됨' : '⏳ 클로드가 연출로 바꿀 예정');
    text.oninput = () => { st.text = text.value; if (st.staged) { delete st.staged; badge.className = 'dir-badge wait'; badge.textContent = '⏳ 클로드가 연출로 바꿀 예정'; } change(); };
    body = h('div', { class: 'dir' }, h('div', { class: 'dir-head' }, h('span', { class: 'tag' }, '지문'), badge), text);
  } else {
    const opSel = opSelect(st);
    opSel.addEventListener('change', () => { if (isShowCg(opSel.value)) st.args = { key: '', duration: 0.9 }; });
    // 명령 종류를 바꾸면 그 종류의 기본값으로 (예전 칸 값은 안 맞으니 비움 — 같은 이름 칸은 남김)
    opSel.onchange = () => { const keep = new Set((CMD_FIELDS[opSel.value] || []).map(f => f.k)); const old = st.args || {}; st.op = opSel.value; st.args = {}; for (const k of keep) if (k in old) st.args[k] = old[k]; change(); };
    body = h('div', { class: 'cmd' }, h('span', { class: 'tag' }, '명령'), opSel, isShowCg(st.op) ? cgPicker(ctx, st, change, redraw) : cmdForm(st, steps, change, redraw));
    opSel.addEventListener('change', redraw);
  }
  row.append(grip, check, body, tools);
  return row;
}

// ---------- 카메라: 누구를 비출지 (사용자 11/19 "카메라를 내가 조정할 수도 있는 거지? 누굴 비추라고") ----------
// 게임: 대사 줄 camOn=<인물 id> → 그 대사 전에 그 인물을 비춤 · camStay=true → 카메라 그대로 · 둘 다 없으면 자동(말하는 사람이 화면 밖일 때만 비춤)
function stageCast(steps) {
  const out = new Map([['player', '파일(주인공)'], ['mirette', nameOf('mirette')], ['fenel', nameOf('fenel')]]);
  for (const x of steps) {
    if (x.kind === 'cmd' && x.op === 'actor_show' && x.args?.id) {
      const who = x.args.npc || x.args.monster || x.args.id;
      if (!out.has(x.args.id)) out.set(x.args.id, `${nameOf(who) || nameOf(x.args.id) || who} (${x.args.id})`);
    }
    if (x.kind === 'line' && x.speaker && !['system', 'resident', 'narration', 'pyle', 'player'].includes(x.speaker) && !out.has(x.speaker)) out.set(x.speaker, nameOf(x.speaker) || x.speaker);
  }
  return out;
}
function nameOf(id) { return speakers().find(sp => sp.id === id)?.name || ''; }
function camPicker(st, steps, change) {
  const cast = stageCast(steps);
  if (st.camOn === 'pyle') st.camOn = 'player';
  if (st.camOn && !cast.has(st.camOn)) cast.set(st.camOn, st.camOn);
  const cur = st.camOn ? 'on:' + st.camOn : st.camStay ? 'stay' : 'auto';
  const sel = h('select', { class: 'cam-sel', title: '이 대사 동안 카메라가 누구를 비출지. 자동 = 말하는 사람이 화면 밖일 때만 그 사람을 비춤 · 그대로 = 카메라를 움직이지 않음(멀리서 들리는 목소리 등)' },
    h('option', { value: 'auto', selected: cur === 'auto' }, '📷 자동'),
    h('option', { value: 'stay', selected: cur === 'stay' }, '📷 그대로'),
    ...[...cast].map(([id, nm]) => h('option', { value: 'on:' + id, selected: cur === 'on:' + id }, `📷 ${nm} 비추기`)));
  sel.onchange = () => {
    delete st.camOn; delete st.camStay;
    if (sel.value === 'stay') st.camStay = true;
    else if (sel.value.startsWith('on:')) st.camOn = sel.value.slice(3);
    change();
  };
  return sel;
}
function panPicker(st, steps, change, rawInput) {
  st.args ||= {};
  const cast = stageCast(steps);
  const t = st.args.target;
  if (t && !cast.has(t)) cast.set(t, t);
  const who = h('select', { title: '비출 인물' }, [...cast].map(([id, nm]) => h('option', { value: id, selected: id === t }, `${nm} 비추기`)));
  who.onchange = () => { st.args.target = who.value; change(); };
  const dur = h('input', { type: 'number', step: 0.1, min: 0, value: st.args.duration ?? 0.8, class: 'dur', title: '카메라가 옮겨 가는 시간(초). 0이면 바로 컷' });
  dur.oninput = () => { st.args.duration = Number(dur.value); change(); };
  const fol = h('input', { type: 'checkbox', checked: !!st.args.follow, title: '그 인물이 걸어가면 카메라가 따라감' });
  fol.onchange = () => { if (fol.checked) st.args.follow = true; else delete st.args.follow; change(); };
  const raw = h('button', { class: 'btn small', title: '칸 자리([x, y])로 비추기 등 직접 적기' }, '직접 적기');
  const box = h('span', { class: 'row' }, who, h('span', {}, ' 시간'), dur, h('span', {}, '초 '), h('label', {}, fol, ' 따라가기'), raw);
  raw.onclick = () => box.replaceWith(rawInput);
  return box;
}

// ---------- 명령 고르기 칸 (사용자 12/9 "코드처럼 적힌 것을 드롭다운으로 골라 고치게") ----------
// 자료 모양(op·args)은 그대로 — 화면만 고르기 칸으로. 칸에 없는 값은 아래 '그 밖의 값' 줄에 그대로 남아 지워지지 않음.
const OP_GROUPS = [
  ['화면', ['fade_out', 'fade_in', 'whiteout', 'flash', 'shake', 'tint', 'fog', 'show_cg', 'hide_cg', 'caption', 'chapter_title', 'title_motion']],
  ['카메라', ['camera_pan']],
  ['인물', ['actor_show', 'actor_move', 'actor_face', 'actor_emote', 'actor_pose', 'actor_hide', 'actor_glow', 'actor_stop', 'party_at']],
  ['사물', ['prop_anim', 'prop_move', 'prop_image', 'prop_rustle']],
  ['진행', ['wait', 'go_map', 'start_battle', 'ask_save', 'set_flag', 'give_item', 'remove_item', 'replace_item', 'give_money', 'add_party', 'open_shop']],
  ['소리', ['play_se', 'play_bgm']],
];
const OP_NAMES = {
  ...OPS, whiteout: '화면 하얗게', tint: '화면 색 입히기', fog: '안개', actor_emote: '인물 머리 위 표시 (! ? …)', actor_pose: '인물 자세',
  actor_glow: '인물 빛나기', actor_stop: '인물 멈추기', party_at: '일행 자리 잡기', prop_anim: '사물 움직임', prop_move: '사물 옮기기',
  prop_image: '사물 그림 바꾸기', ask_save: '저장 물어보기', replace_item: '아이템 바꾸기',
};
const DUR = [[0, '바로 (컷)'], [0.4, '빠르게 0.4초'], [0.6, '조금 빠르게 0.6초'], [0.8, '보통 0.8초'], [1.2, '천천히 1.2초'], [2.2, '아주 천천히 2.2초']];
const WAIT = [[0.3, '아주 잠깐 0.3초'], [0.5, '잠깐 0.5초'], [0.8, '보통 0.8초'], [1.2, '조금 길게 1.2초'], [2, '길게 2초']];
const SPEED = [[1.7, '천천히 걷기'], [2.4, '보통 걷기'], [3, '서둘러 걷기'], [4.2, '뛰기']];
const DIRS = [['down', '아래 (화면 쪽)'], ['up', '위 (안쪽)'], ['left', '왼쪽'], ['right', '오른쪽']];
const F = (k, label, type, extra = {}) => ({ k, label, type, ...extra });
const CMD_FIELDS = {
  fade_out: [F('duration', '걸리는 시간', 'dur')], fade_in: [F('duration', '걸리는 시간', 'dur')],
  whiteout: [F('duration', '걸리는 시간', 'dur'), F('hold', '하얀 채로', 'wait')],
  flash: [F('duration', '길이', 'dur')], shake: [F('duration', '흔드는 시간', 'dur')],
  tint: [F('color', '색', 'color'), F('duration', '바뀌는 시간', 'dur')],
  fog: [F('strength', '짙기 (0 = 없앰)', 'num'), F('color', '색', 'color')],
  hide_cg: [F('duration', '사라지는 시간', 'dur')],
  caption: [F('text', '글', 'text'), F('hold', '보여 주는 시간', 'wait'), F('duration', '나타나는 시간', 'dur')],
  chapter_title: [F('chapter', '몇 장', 'num'), F('hold', '보여 주는 시간', 'wait')],
  camera_pan: [F('target', '비출 대상', 'actor'), F('duration', '옮겨 가는 시간', 'dur'), F('follow', '그 인물이 걸으면 따라가기', 'bool')],
  actor_show: [F('id', '이 장면에서 부를 이름(id)', 'idnew'), F('npc', '누구 (인물)', 'npc'), F('monster', '또는 마물', 'used'), F('at', '서는 자리', 'pos'), F('face', '보는 방향', 'dir'), F('fade', '나타나는 시간', 'dur')],
  actor_move: [F('id', '누가', 'actor'), F('to', '어디로', 'pos'), F('speed', '빠르기', 'speed'), F('faceEnd', '도착해서 볼 방향', 'dir'), F('wait', '다 걸을 때까지 다음으로 안 넘어감', 'bool', { def: true }), F('direct', '곧게 가기 (길 찾기 안 함)', 'bool'), F('through', '사람·사물 뚫고 지나가기', 'bool')],
  actor_face: [F('id', '누가', 'actor'), F('dir', '방향', 'dir'), F('to', '또는 이 사람 쪽 보기', 'actor')],
  actor_emote: [F('id', '누가', 'actor'), F('icon', '표시', 'pick', { opts: [['!', '! 놀람'], ['?', '? 궁금'], ['…', '… 말없음']] })],
  actor_pose: [F('id', '누가', 'actor'), F('pose', '자세', 'used')],
  actor_hide: [F('id', '누구를', 'actor'), F('fade', '사라지는 시간', 'dur')],
  actor_glow: [F('id', '누가', 'actor'), F('color', '빛 색', 'color'), F('duration', '시간', 'dur')],
  wait: [F('duration', '기다리는 시간', 'wait')],
  go_map: [F('map', '맵', 'used'), F('start', '들어서는 자리', 'used'), F('label', '때 알림 글 (예: 다음 날 아침)', 'text'), F('keepDark', '어두운 채로 옮기기', 'bool')],
  start_battle: [F('key', '전투', 'used')],
  set_flag: [F('key', '플래그 이름', 'used'), F('value', '켜기', 'bool')],
  give_item: [F('key', '아이템', 'used'), F('amount', '개수', 'num')], remove_item: [F('key', '아이템', 'used'), F('amount', '개수', 'num')],
  give_money: [F('amount', '금액', 'num')], add_party: [F('key', '동료', 'npc')], open_shop: [F('key', '상점', 'used')],
  play_se: [F('key', '효과음', 'used')], play_bgm: [F('key', '배경음악', 'used')],
};
// 이 장 자료에서 이 명령·칸에 이미 쓴 값들 (고르기 후보)
function usedValues(op, k) {
  const out = new Set();
  const walk = steps => { for (const x of steps || []) { if (x.kind === 'cmd' && x.op === op && x.args && typeof x.args[k] === 'string' && x.args[k]) out.add(x.args[k]); if (x.kind === 'choice') for (const o of x.options || []) walk(o.steps); } };
  for (const sc of Object.values(S.story.scenes)) walk(sc.steps);
  return [...out].sort();
}
function cmdForm(st, steps, change, redraw) {
  st.args ||= {};
  const fields = CMD_FIELDS[st.op] || [];
  const a = st.args;
  const set = (k, v) => { if (v === undefined || v === '' || v === null) delete a[k]; else a[k] = v; change(); };
  const wrap = (label, ...el) => h('label', { class: 'cf' }, h('span', { class: 'cf-l' }, label), ...el);
  const presetNum = (k, list, unit = '초') => {
    const cur = a[k];
    const known = list.some(([v]) => v === cur);
    const sel = h('select', {}, h('option', { value: '', selected: cur === undefined }, '— 기본'),
      ...list.map(([v, l]) => h('option', { value: String(v), selected: v === cur }, l)),
      h('option', { value: 'x', selected: cur !== undefined && !known }, '직접 정하기…'));
    const num = h('input', { type: 'number', step: 0.1, min: 0, class: 'dur', value: cur ?? '', style: { display: cur !== undefined && !known ? '' : 'none' } });
    sel.onchange = () => { if (sel.value === 'x') { num.style.display = ''; num.focus(); return; } num.style.display = 'none'; set(k, sel.value === '' ? undefined : Number(sel.value)); };
    num.oninput = () => set(k, num.value === '' ? undefined : Number(num.value));
    return [sel, num, num.style.display === '' ? h('span', { class: 'muted' }, unit) : null];
  };
  const cast = () => { const c = stageCast(steps); for (const f of fields) if (f.type === 'actor' && typeof a[f.k] === 'string' && a[f.k] && !c.has(a[f.k])) c.set(a[f.k], a[f.k]); return c; };
  const actorSel = (k, allowNone) => {
    const sel = h('select', {}, h('option', { value: '', selected: !a[k] }, allowNone ? '— 없음' : '— 고르기'), ...[...cast()].map(([id, nm]) => h('option', { value: id, selected: a[k] === id }, nm)));
    sel.onchange = () => set(k, sel.value || undefined);
    return sel;
  };
  const datalistInput = (k, values, ph = '') => {
    const id = uid('dl');
    const inp = h('input', { value: a[k] ?? '', list: id, placeholder: ph || '고르거나 적기' });
    inp.oninput = () => set(k, inp.value.trim() || undefined);
    return [inp, h('datalist', { id }, values.map(v => h('option', { value: v })))];
  };
  const posField = k => {
    const v = a[k];
    const isXY = Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number');
    const mode = h('select', {}, h('option', { value: 'xy', selected: isXY || v == null }, '칸 자리 (x, y)'), h('option', { value: 'actor', selected: typeof v === 'string' }, '인물 곁으로'),
      !isXY && v != null && typeof v !== 'string' ? h('option', { value: 'raw', selected: true }, '직접 적은 값') : null);
    const x = h('input', { type: 'number', step: 0.5, class: 'dur', value: isXY ? v[0] : '', placeholder: 'x' });
    const y = h('input', { type: 'number', step: 0.5, class: 'dur', value: isXY ? v[1] : '', placeholder: 'y' });
    const xy = () => { if (x.value !== '' && y.value !== '') set(k, [Number(x.value), Number(y.value)]); };
    x.oninput = xy; y.oninput = xy;
    const who = actorSel(k);
    const box = h('span', { class: 'row cf-pos' });
    const draw = () => box.replaceChildren(mode, ...(mode.value === 'xy' ? [x, y] : mode.value === 'actor' ? [who] : [h('span', { class: 'muted' }, JSON.stringify(v))]));
    mode.onchange = () => { if (mode.value === 'xy') xy(); draw(); };
    draw();
    return box;
  };
  const npcSel = k => {
    const chars = speakers().filter(sp => !['system', 'narration'].includes(sp.id));
    const known = chars.some(c => c.id === a[k]);
    const [inp, dl] = datalistInput(k, chars.map(c => c.id));
    const sel = h('select', {}, h('option', { value: '', selected: !a[k] }, '— 없음'), ...chars.map(c => h('option', { value: c.id, selected: a[k] === c.id }, `${c.name} (${c.id})`)),
      h('option', { value: 'x', selected: !!a[k] && !known }, '직접 적기…'));
    inp.style.display = a[k] && !known ? '' : 'none';
    sel.onchange = () => { if (sel.value === 'x') { inp.style.display = ''; inp.focus(); return; } inp.style.display = 'none'; set(k, sel.value || undefined); };
    return [sel, inp, dl];
  };
  const rows = fields.map(f => {
    switch (f.type) {
      case 'dur': return wrap(f.label, ...presetNum(f.k, DUR));
      case 'wait': return wrap(f.label, ...presetNum(f.k, WAIT));
      case 'speed': return wrap(f.label, ...presetNum(f.k, SPEED, ''));
      case 'dir': { const s2 = h('select', {}, h('option', { value: '', selected: !a[f.k] }, '— 그대로'), ...DIRS.map(([v, l]) => h('option', { value: v, selected: a[f.k] === v }, l))); s2.onchange = () => set(f.k, s2.value || undefined); return wrap(f.label, s2); }
      case 'pick': { const has = f.opts.some(([v]) => v === (a[f.k] ?? '')); const s2 = h('select', {}, ...f.opts.map(([v, l]) => h('option', { value: v, selected: (a[f.k] ?? '') === v }, l)), !has ? h('option', { value: a[f.k], selected: true }, String(a[f.k])) : null); s2.onchange = () => set(f.k, s2.value || undefined); return wrap(f.label, s2); }
      case 'bool': { const def = !!f.def; const c = h('input', { type: 'checkbox', checked: a[f.k] === undefined ? def : !!a[f.k] }); c.onchange = () => set(f.k, c.checked === def ? undefined : c.checked); return h('label', { class: 'cf cf-b' }, c, ' ', f.label); }
      case 'actor': return wrap(f.label, actorSel(f.k, f.k !== 'id' && f.k !== 'target'));
      case 'idnew': { const [inp, dl] = datalistInput(f.k, [...stageCast(steps).keys()], '예) helper'); return wrap(f.label, inp, dl); }
      case 'pos': return wrap(f.label, posField(f.k));
      case 'npc': return wrap(f.label, ...npcSel(f.k));
      case 'used': return wrap(f.label, ...datalistInput(f.k, usedValues(st.op, f.k)));
      case 'color': { const c = h('input', { type: 'color', value: typeof a[f.k] === 'string' && a[f.k].startsWith('#') ? a[f.k] : '#000000' }); c.oninput = () => set(f.k, c.value); return wrap(f.label, c); }
      case 'num': { const n = h('input', { type: 'number', class: 'dur', value: a[f.k] ?? '' }); n.oninput = () => set(f.k, n.value === '' ? undefined : Number(n.value)); return wrap(f.label, n); }
      default: { const t = h('input', { value: a[f.k] ?? '' }); t.oninput = () => set(f.k, t.value || undefined); return wrap(f.label, t); }
    }
  });
  // 칸에 없는 값 (드물게 쓰는 세부값) — 지우지 않고 그대로 보여 주고 고칠 수 있게
  const known = new Set(fields.map(f => f.k));
  const extraKeys = Object.keys(a).filter(k => !known.has(k));
  const fmt = v => Array.isArray(v) ? `[${v.join(', ')}]` : v;
  let extra = null;
  if (extraKeys.length || !fields.length) {
    const inp = h('input', { value: extraKeys.map(k => `${k}=${fmt(a[k])}`).join(', '), placeholder: fields.length ? '그 밖의 값 (드물게 씀)' : '예) key=dinner · to=[16, 29]' });
    inp.oninput = () => {
      for (const k of extraKeys) delete a[k];
      const parts = []; let cur = '', depth = 0;
      for (const ch of inp.value) { if (ch === '[') depth++; else if (ch === ']') depth = Math.max(0, depth - 1); if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch; }
      parts.push(cur);
      extraKeys.length = 0;
      for (const part of parts) {
        const [k, ...v] = part.split('='); if (!k.trim()) continue;
        let val = v.join('=').trim();
        if (val === 'true') val = true; else if (val === 'false') val = false;
        else if (val.startsWith('[') && val.endsWith(']')) val = val.slice(1, -1).split(',').map(x => x.trim()).filter(Boolean).map(x => isNaN(x) ? x : Number(x));
        else if (val !== '' && !isNaN(val)) val = Number(val);
        a[k.trim()] = val; extraKeys.push(k.trim());
      }
      change();
    };
    extra = wrap(fields.length ? '그 밖의 값' : '값', inp);
  }
  return h('div', { class: 'cmd-form' }, ...rows, extra);
}
function opSelect(st) {
  const inGroups = new Set(OP_GROUPS.flatMap(g => g[1]));
  const sel = h('select', { class: 'op-sel' },
    ...OP_GROUPS.map(([g, ops]) => h('optgroup', { label: g }, ops.map(o => h('option', { value: o, selected: o === st.op }, OP_NAMES[o] || o)))),
    h('optgroup', { label: '그 밖' }, Object.keys(OPS).filter(o => !inGroups.has(o)).map(o => h('option', { value: o, selected: o === st.op }, OPS[o]))),
    !OP_NAMES[st.op] ? h('option', { value: st.op, selected: true }, st.op) : null);
  return sel;
}

// ---------- 연출 띠 (사용자 12/9 "연출 부분이 너무 복잡") ----------
// 대사 사이에 이어진 명령들을 한 줄 요약 띠로 접어 보여 줌. 누르면 그때만 고르기 칸이 열림. 자료는 그대로.
const VIEW_KEY = 'pyle.story.view';
const viewMode = () => { try { return localStorage.getItem(VIEW_KEY) === 'full' ? 'full' : 'simple'; } catch { return 'simple'; } };
const secs = v => v === undefined ? '' : v <= 0.05 ? '바로' : `${v}초`;
const DIR_KO = { down: '아래', up: '위', left: '왼쪽', right: '오른쪽' };
function whoName(id, steps) {
  if (!id) return '누군가';
  if (id === 'player' || id === 'pyle') return '파일';
  if (/^mk_/.test(id)) return '표시 자리';
  const c = stageCast(steps).get(id);
  const bare = id.replace(/^(ev|npc|act)_/, '');
  const named = c || (nameOf(id) !== id && nameOf(id)) || (nameOf(bare) !== bare && nameOf(bare));
  if (named) return named.replace(/ \(.*\)$/, '');
  const WORDS = { boar: '멧돼지', monster: '', minion: '졸개', wolf: '늑대', guard: '경비', child: '아이', priest: '사제', merchant: '상인', soldier: '병사', old: '노인' };
  const ko = bare.split('_').map(w => WORDS[w] ?? null);
  return ko.every(w => w !== null) ? ko.filter(Boolean).join(' ') || bare : bare;
}
function placeText(v, steps) { return Array.isArray(v) ? `(${v.join(', ')}) 자리` : typeof v === 'string' ? `${whoName(v, steps)} 쪽` : ''; }
function cmdText(st, steps) {
  const a = st.args || {};
  const W = id => whoName(id, steps);
  switch (st.op) {
    case 'fade_out': return `⬛ 화면이 어두워짐${a.duration !== undefined ? ` (${secs(a.duration)})` : ''}`;
    case 'fade_in': return `🔆 화면이 밝아짐${a.duration !== undefined ? ` (${secs(a.duration)})` : ''}`;
    case 'whiteout': return '⬜ 화면이 하얘짐';
    case 'flash': return '⚡ 번쩍';
    case 'shake': return '〰 화면 흔들림';
    case 'tint': return '🎨 화면 색 바꿈';
    case 'fog': return a.strength ? '🌫 안개 낌' : '🌫 안개 걷힘';
    case 'show_cg': case 'show_illustration': return '🖼 일러스트 띄움';
    case 'hide_cg': case 'hide_illustration': return '🖼 일러스트 닫음';
    case 'caption': return `💬 「${a.text || ''}」 알림`;
    case 'chapter_title': return `📖 ${a.chapter ?? ''}장 제목 화면`;
    case 'camera_pan': return `📷 ${typeof a.target === 'string' ? W(a.target) : '자리'} 쪽으로${a.duration !== undefined ? ` ${secs(a.duration)}` : ''}${a.follow ? ' (따라감)' : ''}`;
    case 'actor_show': return `👤 ${a.npc || a.monster ? W(a.npc || a.monster) : W(a.id)} 등장${a.at ? ' ' + placeText(a.at, steps) : ''}`;
    case 'actor_move': return `🚶 ${W(a.id)} ${placeText(a.to, steps) ? placeText(a.to, steps) + '으로 ' : ''}${a.speed >= 4 ? '뜀' : a.speed >= 3 ? '서둘러 감' : a.speed && a.speed <= 1.8 ? '천천히 감' : '걸어감'}`;
    case 'actor_face': return `↪ ${W(a.id)} ${a.to ? W(a.to) + ' 쪽' : DIR_KO[a.dir] || ''} 봄`;
    case 'actor_emote': return `${a.icon || '!'} ${W(a.id)}`;
    case 'actor_pose': return `🧍 ${W(a.id)} 자세${a.pose ? ' ' + a.pose : ' 원래대로'}`;
    case 'actor_hide': return `👋 ${W(a.id)} 사라짐`;
    case 'actor_glow': return `✨ ${W(a.id)} 빛남`;
    case 'party_at': return '👥 일행 자리 잡음';
    case 'wait': return `⏸ ${secs(a.duration) || '잠깐'} 쉼`;
    case 'go_map': return `🗺 ${a.map || '맵'} 으로${a.label ? ` · ${a.label}` : ''}`;
    case 'start_battle': return `⚔ 전투 시작 ${a.key || ''}`;
    case 'set_flag': return `🚩 ${a.key || '플래그'} ${a.value === false ? '끔' : '켬'}`;
    case 'give_item': return `🎁 ${a.key || '아이템'} 받음`;
    case 'remove_item': return `📦 ${a.key || '아이템'} 건넴`;
    case 'give_money': return `💰 ${a.amount ?? ''} 받음`;
    case 'add_party': return `🤝 ${W(a.key)} 합류`;
    case 'open_shop': return '🏪 상점 열림';
    case 'play_se': return '🔊 효과음';
    case 'play_bgm': return '🎵 음악';
    case 'ask_save': return '💾 저장 물어봄';
    default: return OP_NAMES[st.op] || st.op;
  }
}
// 자주 쓰는 연출 묶음 — 한 번에 여러 명령을 넣음
const PRESETS = [
  ['장면 시작 (밝아짐)', () => [{ op: 'fade_in', args: { duration: 0.8 } }]],
  ['장면 끝 (어두워짐)', () => [{ op: 'fade_out', args: { duration: 0.8 } }]],
  ['놀람 (! + 흔들림)', () => [{ op: 'actor_emote', args: { id: 'player', icon: '!' } }, { op: 'shake', args: { duration: 0.3 } }]],
  ['이 사람 비추기', () => [{ op: 'camera_pan', args: { target: 'player', duration: 0.8 } }]],
  ['잠깐 쉬기', () => [{ op: 'wait', args: { duration: 0.5 } }]],
  ['인물 등장', () => [{ op: 'actor_show', args: { id: '', at: [0, 0], face: 'down', fade: 0.3 } }]],
  ['인물 걸어가기', () => [{ op: 'actor_move', args: { id: 'player', to: [0, 0], speed: 2.4 } }]],
  ['인물 퇴장', () => [{ op: 'actor_hide', args: { id: '', fade: 0.3 } }]],
  ['일러스트 띄우기', () => [{ op: 'show_cg', args: { key: '', duration: 0.9 } }]],
  ['일러스트 닫기', () => [{ op: 'hide_cg', args: { duration: 0.6 } }]],
  ['다른 맵으로 (어둡게 옮김)', () => [{ op: 'fade_out', args: { duration: 0.8 } }, { op: 'go_map', args: { map: '', start: '', keepDark: true } }, { op: 'fade_in', args: { duration: 0.8 } }]],
  ['빈 명령 (직접 고르기)', () => [{ op: 'wait', args: { duration: 0.5 } }]],
];
function presetMenu(onPick, label = '+ 🎬 연출 넣기') {
  const sel = h('select', { class: 'preset-sel', title: '자주 쓰는 연출을 한 번에 넣어요' }, h('option', { value: '' }, label), ...PRESETS.map(([n], i) => h('option', { value: String(i) }, n)));
  sel.onchange = () => { if (sel.value === '') return; const made = PRESETS[Number(sel.value)][1]().map(x => ({ id: uid('C'), kind: 'cmd', ...x })); sel.value = ''; onPick(made); };
  return sel;
}
function viewSwitch(redraw) {
  const full = viewMode() === 'full';
  document.body.classList.toggle('story-full', full);
  return h('label', { class: 'view-switch', title: '평소엔 끄고 쓰세요. 켜면 연출 명령을 직접 고를 수 있어요.' },
    h('input', { type: 'checkbox', checked: full, onchange: e => { try { localStorage.setItem(VIEW_KEY, e.target.checked ? 'full' : 'simple'); } catch {} document.body.classList.toggle('story-full', e.target.checked); redraw(); } }),
    ' 연출 명령 직접 고치기');
}

function newLine(speaker = firstSpeaker()) { return { id: uid('L'), kind: 'line', speaker, emotion: 'normal', text: '' }; }

// ---------- 대사 선택지 (kind "choice") ----------
// { id, kind: 'choice', speaker, name?, options: [{ id, text, emotion, steps: [따라오는 대사…] }] }
// 게임: 보기를 고르면 speaker 가 그 글을 말한 대사로 나오고(초상화·표정 그대로), 그 보기의 steps 가 이어진 뒤 다음 줄로 돌아옴.
// 보기 안 steps 에는 대사·연출·명령(플래그 설정 등) 무엇이든 넣을 수 있다.
const PLAYER_SPEAKER = () => (charOf('pyle') ? 'pyle' : firstSpeaker());
function newOption(emotion = 'normal') { return { id: uid('L'), text: '', emotion, steps: [] }; }
function newChoice() { return { id: uid('CH'), kind: 'choice', speaker: PLAYER_SPEAKER(), options: [newOption(), newOption()] }; }

// 장면 줄 전부 (선택지 보기 글은 그 사람이 말한 대사처럼, 보기 안 대사까지)
function flatSteps(steps, out = []) {
  for (const st of steps || []) {
    out.push(st);
    if (st.kind === 'choice') for (const o of st.options || []) { out.push({ kind: 'line', speaker: st.speaker, text: o.text, name: o.name || st.name }); flatSteps(o.steps, out); }
  }
  return out;
}

// 복제·붙여넣기: 안쪽 보기·대사까지 새 id
function reId(st) {
  const c = structuredClone(st);
  const walk = x => {
    x.id = uid(x.kind === 'line' ? 'L' : x.kind === 'choice' ? 'CH' : x.kind === 'direction' ? 'D' : 'C');
    if (x.kind === 'choice') for (const o of x.options || []) { o.id = uid('L'); (o.steps || []).forEach(walk); }
  };
  walk(c);
  return c;
}

function choiceEditor(ctx, s, steps, st, i, redraw, change) {
  st.options ||= [];
  if (!st.speaker) st.speaker = PLAYER_SPEAKER();
  const box = h('div', { class: 'choice-ed' });
  const emoList = () => {
    const avail = Object.keys(charOf(st.speaker)?.portraits || {});
    return avail.length ? avail : ['normal'];
  };
  const draw = () => {
    const spk = h('select', { title: '대답하는 사람 (보통 주인공)' }, speakers().map(sp => h('option', { value: sp.id, selected: sp.id === st.speaker }, sp.name)));
    spk.onchange = () => { st.speaker = spk.value; change(); draw(); };
    const defName = () => speakers().find(sp => sp.id === st.speaker)?.name || '';
    const nameIn = h('input', { class: 'name-in', placeholder: `이름표: ${defName()}`, value: st.name || '', title: '고른 대답이 대화창에 나올 때의 이름. 비워 두면 기본 이름' });
    nameIn.oninput = () => { if (nameIn.value) st.name = nameIn.value; else delete st.name; change(); };
    const unpack = h('button', { class: 'btn small', title: '선택지를 풀어 보통 대사 줄로 되돌려요 (대답 줄들 → 따라오는 대사들 차례로)' }, '풀기');
    unpack.onclick = async () => {
      if (!await confirmBox('이 선택지를 풀어서 보통 대사 줄로 되돌릴까요? (보기 글은 대사 줄이 되고, 따라오는 대사는 그 뒤에 차례로 놓여요)', '풀기')) return;
      const answers = st.options.map(o => ({ id: o.id || uid('L'), kind: 'line', speaker: st.speaker, emotion: o.emotion || 'normal', text: o.text || '', ...(o.name || st.name ? { name: o.name || st.name } : {}) }));
      const follows = st.options.flatMap(o => o.steps || []);
      steps.splice(steps.indexOf(st), 1, ...answers, ...follows);
      change(); redraw();
    };
    const opts = st.options.map((o, k) => optionCard(o, k));
    const addOpt = h('button', { class: 'btn small', onclick: () => { st.options.push(newOption(st.options.at(-1)?.emotion || 'normal')); change(); draw(); } }, '+ 보기 추가');
    box.replaceChildren(
      h('div', { class: 'row choice-head' }, h('span', { class: 'tag' }, '💬 선택지'), h('span', { class: 'muted', style: { fontSize: '12px' } }, '대답하는 사람'), spk, nameIn, unpack, h('span', { class: 'sid' }, st.id)),
      h('p', { class: 'muted', style: { fontSize: '12px', margin: 0 } }, '플레이어가 아래 보기 중 하나를 골라요. 고른 보기는 이 사람이 말한 대사로 대화창에 나오고, 그 보기의 "따라오는 대사"가 이어진 뒤 이 칸 다음 줄로 돌아와요. 따라오는 대사에는 연출·명령(플래그 설정 등)도 넣을 수 있어요.'),
      ...opts, h('div', { class: 'row' }, addOpt));
  };
  const optionCard = (o, k) => {
    o.steps ||= [];
    const pic = h('div', { class: 'pic' });
    portraitUrl(st.speaker, o.emotion).then(u => pic.replaceChildren(u ? h('img', { src: u }) : h('span', {}, (speakers().find(sp => sp.id === st.speaker)?.name || '').slice(0, 2))));
    const list = emoList();
    if (!list.includes(o.emotion)) list.push(o.emotion || 'normal');
    const emoSel = h('select', { title: '고른 대답이 나올 때의 표정' }, list.map(e => h('option', { value: e, selected: e === o.emotion }, emotionLabel(e))));
    emoSel.onchange = () => { o.emotion = emoSel.value; change(); portraitUrl(st.speaker, o.emotion).then(u => pic.replaceChildren(u ? h('img', { src: u }) : '')); };
    const text = h('textarea', { rows: 2, class: 'opt-text', placeholder: '보기 글 (고르면 이 사람이 이 말을 해요)' });
    text.value = o.text || '';
    text.oninput = () => { o.text = text.value; change(); };
    const move = d => { const j = k + d; if (j < 0 || j >= st.options.length) return; [st.options[k], st.options[j]] = [st.options[j], st.options[k]]; change(); draw(); };
    const del = async () => {
      if (st.options.length <= 1) return toast('보기는 하나 이상 있어야 해요. 선택지 칸을 지우려면 오른쪽 ✕를 누르세요.', true);
      if ((o.text || o.steps.length) && !await confirmBox(`보기 ${k + 1}${o.steps.length ? `와 따라오는 대사 ${o.steps.length}줄` : ''}을 지울까요?`, '지우기')) return;
      st.options.splice(k, 1); change(); draw();
    };
    const follow = h('div', { class: 'steps' });
    const redrawF = () => follow.replaceChildren(...stepList(ctx, s, o.steps, redrawF, change));
    redrawF();
    return h('div', { class: 'choice-opt', 'data-opt': k },
      h('div', { class: 'opt-head' }, h('span', { class: 'opt-no' }, `보기 ${k + 1}`), pic, emoSel,
        h('span', { class: 'spacer' }), h('span', { class: 'sid' }, o.id || ''),
        h('span', { class: 'step-tools' },
          h('button', { title: '보기 위로', onclick: () => move(-1) }, '↑'),
          h('button', { title: '보기 아래로', onclick: () => move(1) }, '↓'),
          h('button', { title: '보기 지우기', class: 'del', onclick: del }, '✕'))),
      text,
      h('div', { class: 'choice-follow' }, h('div', { class: 'muted' }, `이 보기를 고르면 따라오는 대사 (${o.steps.length}줄)`), follow, addButtons(o.steps, redrawF, change)));
  };
  draw();
  return box;
}

// 체크한 대사 줄을 선택지 하나로: 맨 앞부터 같은 사람이 이어서 하는 줄 = 보기, 나머지 = 보기마다 차례로 같은 수만큼 따라오는 대사
async function groupIntoChoice(steps, redraw, change) {
  const sel = steps.filter(st => S.checked.has(st.id));
  if (sel.length < 2 || sel.some(x => x.kind !== 'line')) return toast('선택지로 묶을 대사 줄(2줄 이상)의 체크박스를 먼저 고르세요. 대답 줄들을 앞에, 그 뒤에 따라오는 대사를 보기 차례대로 두고 고르면 짝지어 묶어요.', true);
  const who = sel[0].speaker;
  let n = 0;
  while (n < sel.length && sel[n].speaker === who) n++;
  if (n < 2) return toast(`맨 앞에 같은 사람(${speakerName(sel[0])})의 대답 줄이 2줄 이상 이어져야 해요.`, true);
  const rest = sel.slice(n);
  if (rest.length % n) return toast(`대답 ${n}줄 뒤에 따라오는 대사가 ${rest.length}줄이라 보기마다 똑같이 나눌 수 없어요. 따라오는 대사를 보기 수(${n})의 배수로 고르거나, 묶은 뒤 보기 안에서 고쳐 주세요.`, true);
  const per = rest.length / n;
  const msg = `${speakerName(sel[0])}의 대답 ${n}줄을 보기 ${n}개로 묶고` + (per ? `, 뒤의 대사 ${rest.length}줄을 보기마다 ${per}줄씩 차례로 붙여요 (보기 1 ← 첫 ${per}줄 …).` : '요. 따라오는 대사는 묶은 뒤 보기 안에 추가하세요.');
  if (!await confirmBox(msg, '선택지로 묶기')) return;
  const ch = {
    id: uid('CH'), kind: 'choice', speaker: who,
    options: sel.slice(0, n).map((a, k) => ({ id: a.id, text: a.text || '', emotion: a.emotion || 'normal', ...(a.name ? { name: a.name } : {}), ...(a.camOn ? { camOn: a.camOn } : {}), steps: rest.slice(k * per, (k + 1) * per) })),
  };
  const at = steps.indexOf(sel[0]);
  for (const x of sel) steps.splice(steps.indexOf(x), 1);
  steps.splice(at, 0, ch);
  S.checked.clear();
  change(); redraw();
  toast(`선택지로 묶었어요 (보기 ${n}개). [저장]을 누르면 반영돼요.`);
}

function addButtons(steps, redraw, change) {
  const add = st => { steps.push(st); change(); redraw(); };
  const full = viewMode() === 'full';
  return h('div', { class: 'row', style: { marginTop: '10px' } },
    h('button', { class: 'btn small', onclick: () => add(newLine(steps.filter(x => x.kind === 'line').at(-2)?.speaker || firstSpeaker())) }, '+ 대사'),
    h('button', { class: 'btn small', title: '플레이어가 대답을 고르는 칸. 보기마다 따라오는 대사를 따로 적어요.', onclick: () => add(newChoice()) }, '+ 💬 선택지'),
    h('button', { class: 'btn small', title: '원하는 연출을 말로 적어 두면 클로드가 카메라·암전·움직임 명령으로 바꿔요.', onclick: () => add({ id: uid('D'), kind: 'direction', text: '' }) }, '+ 🎬 지문 (연출 부탁)'),
    full && presetMenu(made => { steps.push(...made); change(); redraw(); }, '+ 명령 넣기'));
}

const CLIP = 'pyle.story.clipboard';
function clipboardTools(s, steps, redraw, change) {
  const copy = () => {
    const sel = steps.filter(st => S.checked.has(st.id));
    if (!sel.length) return toast('복사할 대사의 체크박스를 먼저 선택하세요.', true);
    localStorage.setItem(CLIP, JSON.stringify(sel));
    S.checked.clear();
    toast(`${sel.length}개를 복사했어요. 다른 장면에서도 붙여넣을 수 있어요.`);
    redraw();
  };
  const cut = () => {
    const sel = steps.filter(st => S.checked.has(st.id));
    if (!sel.length) return toast('잘라낼 대사의 체크박스를 먼저 선택하세요.', true);
    localStorage.setItem(CLIP, JSON.stringify(sel));
    for (const st of sel) steps.splice(steps.indexOf(st), 1);
    S.checked.clear();
    change(); redraw();
    toast(`${sel.length}개를 잘라냈어요. 옮길 장면에서 붙여넣으세요.`);
  };
  const paste = () => {
    const items = JSON.parse(localStorage.getItem(CLIP) || '[]');
    if (!items.length) return toast('복사한 대사가 없어요.', true);
    const at = steps.findIndex(st => S.checked.has(st.id));
    const copies = items.map(st => reId(st));
    steps.splice(at >= 0 ? at + 1 : steps.length, 0, ...copies);
    S.checked.clear();
    change(); redraw();
    toast(`${copies.length}개를 붙여넣었어요.`);
  };
  return h('span', { class: 'row' },
    h('button', { class: 'btn small', onclick: copy }, '복사'),
    h('button', { class: 'btn small', onclick: cut }, '잘라내기'),
    h('button', { class: 'btn small', onclick: paste, title: '체크한 대사 아래(없으면 맨 끝)에 붙여넣기' }, '붙여넣기'),
    h('button', { class: 'btn small', onclick: () => groupIntoChoice(steps, redraw, change), title: '체크한 대사를 선택지 하나로 묶어요: 같은 사람이 하는 대답 줄들이 보기가 되고, 그 뒤에 체크한 대사가 보기마다 차례로 따라오는 대사가 돼요.' }, '💬 선택지로 묶기'));
}

function repeatEditor(ctx, s, change) {
  s.repeat ||= { mode: 'none', count: 1 };
  const r = s.repeat;
  const box = h('div');
  const draw = () => {
    const modeSel = h('select', {}, Object.entries(REPEAT).map(([v, l]) => h('option', { value: v, selected: r.mode === v }, l)));
    modeSel.onchange = () => { r.mode = modeSel.value; if (r.mode === 'separate') r.steps ||= []; change(); draw(); };
    const count = h('input', { type: 'number', min: 1, value: r.count || 1, style: { width: '70px' } });
    count.oninput = () => { r.count = Number(count.value) || 1; change(); };
    const parts = [h('div', { class: 'row' }, modeSel, r.mode === 'tail' && [count, h('span', { class: 'muted' }, '줄을 반복')])];
    if (r.mode === 'separate') {
      const list = h('div', { class: 'steps' });
      const redraw = () => list.replaceChildren(...stepList(ctx, s, r.steps, redraw, change));
      redraw();
      parts.push(list, addButtons(r.steps, redraw, change));
    }
    box.replaceChildren(...parts);
  };
  draw();
  return h('div', { class: 'card' }, h('h2', {}, '다시 말 걸었을 때'), box);
}

async function askReview(ctx, s) {
  const what = h('textarea', { rows: 3, placeholder: '예) 이 인물 말투가 더 명랑했으면 좋겠어 / 맞춤법만 봐줘 (비워 두면 전체 검토)' });
  const ok = await modal(`"${s.title}" 검토 요청`, h('label', { class: 'field' }, h('span', {}, '무엇을 봐 줄까요?'), what), [{ label: '취소', value: false }, { label: '요청 남기기', value: true, primary: true }]);
  if (!ok) return;
  const now = new Date().toISOString();
  try {
    await ctx.store.updateJSON('data/requests.json', d => {
      (d.requests ||= []).unshift({ id: newId(), room: 'story', title: `장면 검토: ${s.title}`, body: `장면 id: ${s.id}\n${what.value.trim() || '대사 흐름, 말투, 맞춤법, 설정과 맞는지 전체 검토'}`, status: '대기', createdAt: now, updatedAt: now, createdBy: '사용자', response: '' });
      return d;
    }, `요청 추가: 장면 검토 ${s.title}`, { requests: [] });
    ctx.refreshBadges();
    toast('요청을 남겼어요. Claude에게 "요청함 처리해줘"라고 말해 주세요.');
  } catch (e) { toast(e.message, true); }
}

// ---------- illustration picker (show_cg) ----------
// 게임은 show_cg 와 show_illustration 을 똑같이 일러스트 표시로 쓴다 (사용자 req_mwkxs31j5t59 — 스토리 룸에서 show_illustration 칸이 그림 없이 명령으로만 보였음)
function isShowCg(op) { return op === 'show_cg' || op === 'show_illustration'; }
function isHideCg(op) { return op === 'hide_cg' || op === 'hide_illustration'; }
const MAX_CG = 3;
let hoverBox = null;
function hoverPreview(url, e) {
  if (!hoverBox) { hoverBox = h('div', { class: 'hover-preview' }); document.body.append(hoverBox); }
  if (!url) { hoverBox.style.display = 'none'; return; }
  hoverBox.replaceChildren(h('img', { src: url }));
  const w = Math.min(520, window.innerWidth * 0.5);
  const x = e.clientX + 20 + w > window.innerWidth ? e.clientX - w - 20 : e.clientX + 20;
  Object.assign(hoverBox.style, { display: 'block', width: `${w}px`, left: `${x}px`, top: `${Math.max(10, Math.min(e.clientY - 120, window.innerHeight - w * 0.62 - 10))}px` });
}

// 이 장면(칸)용으로 만들어진 그림 전부: 지금 고른 그림, 직접 연결한 그림, 이 칸 id로 등록된 이벤트 그림(보관 포함), 새것부터 (요청 req_mwdb484exvie)
function cgAllForKey(key) {
  const ill = S.story.illustrations?.[key] || {};
  const reg = S.assets.filter(a => a.kind === 'event' && a.illustrationKey === key)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const files = [];
  const add = f => { if (f && !files.includes(f)) files.push(f); };
  add(ill.file);
  for (const a of reg) add(a.file);
  for (const f of ill.candidates || []) add(f);
  return files;
}

async function saveIllustrations(ctx, message) {
  await ctx.store.updateJSON(FILE, latest => { latest.illustrations = S.story.illustrations; return latest; }, message);
}

function cgPicker(ctx, st, change, redraw) {
  st.args ||= {};
  S.story.illustrations ||= {};
  const ills = S.story.illustrations;
  const keySel = h('select', {}, h('option', { value: '' }, '(일러스트 고르기)'),
    Object.entries(ills).map(([k, v]) => h('option', { value: k, selected: k === st.args.key }, `${v.title || k}${v.file ? '' : ' · 준비 중'}`)),
    h('option', { value: '__new' }, '+ 새 일러스트 칸 만들기'));
  // 다른 장(파일)에 있는 일러스트 칸을 쓰는 경우 (예: 1장 석실에서 프롤로그 꿈 그림) — 비어 보이지 않게 표시
  if (st.args.key && !ills[st.args.key]) keySel.append(h('option', { value: st.args.key, selected: true }, `🔗 ${st.args.key} (다른 장의 일러스트 — 그 장에서 바꿔요)`));
  keySel.onchange = async () => {
    if (keySel.value === '__new') {
      const title = h('input', { placeholder: '예) 비 오는 밤의 다리' });
      const want = h('textarea', { rows: 5, placeholder: '어떤 그림인지 자유롭게 적어 주세요. 예) 비 오는 밤, 돌다리 위에서 파일이 등을 돌린 채 서 있고, 멀리 마을 불빛이 흐리게 보인다. 쓸쓸한 분위기.' });
      const ok = await modal('새 일러스트 요청', h('div', {},
        h('label', { class: 'field' }, h('span', {}, '이름'), title),
        h('label', { class: 'field' }, h('span', {}, '원하는 그림 내용'), want),
        h('p', { class: 'muted', style: { fontSize: '12px', margin: 0 } }, '저장하면 Claude가 확인해서 Codex에게 그림을 요청해요. 그림이 오면 이 칸에 후보로 나타나요.')),
        [{ label: '취소', value: false }, { label: '요청하기', value: true, primary: true }]);
      if (!ok || !title.value.trim()) { if (ok) toast('이름을 적어 주세요.', true); keySel.value = st.args.key || ''; return; }
      const k = newIllustrationKey(ills);
      ills[k] = { title: title.value.trim(), file: null, status: '제작필요', candidates: [] };
      if (want.value.trim()) ills[k].request = { text: want.value.trim(), status: '대기', at: new Date().toISOString() };
      st.args.key = k;
      await saveIllustrations(ctx, `일러스트 칸 추가: ${ills[k].title}`).catch(e => toast(e.message, true));
      toast(want.value.trim() ? '요청을 남겼어요. Claude가 확인해서 Codex에게 맡겨요.' : '칸을 만들었어요. 아래에 원하는 그림 내용을 적어 주세요.');
    } else st.args.key = keySel.value;
    change(); redraw();
  };
  const dur = h('input', { type: 'number', step: 0.1, min: 0, value: st.args.duration ?? 0.9, class: 'dur', title: '나타나는 데 걸리는 시간(초)' });
  dur.oninput = () => { st.args.duration = Number(dur.value); change(); };
  // 들어가는 방식 (요청 req_mwejpz1oroqf): 스르륵(앞 그림이 있으면 겹쳐 바뀜) · 암전 거쳐 · 화이트아웃 거쳐 · 바로
  const TR = { fade: '스르륵', black: '암전 거쳐', white: '화이트아웃 거쳐', cut: '바로' };
  const trSel = h('select', { title: '일러스트가 들어오는 방식' }, Object.entries(TR).map(([v, l]) => h('option', { value: v, selected: v === (st.args.transition || 'fade') }, l)));
  trSel.onchange = () => { if (trSel.value === 'fade') delete st.args.transition; else st.args.transition = trSel.value; change(); };

  const key = st.args.key;
  const strip = h('div', { class: 'cg-strip' });
  if (key && ills[key]) {
    const ill = ills[key];
    const all = cgAllForKey(key);
    const pick = async file => {
      ill.file = file; ill.status = '선택됨';
      try {
        await saveIllustrations(ctx, `일러스트 선택: ${key}`);
        await updateRegistry(ctx.store, list => { for (const a of list) if (a.file === file) a.status = '사용중'; else if (a.kind === 'event' && a.illustrationKey === key && a.status === '사용중') a.status = '보관'; }, `일러스트 교체: ${key}`);
        toast(`"${ill.title}" 일러스트를 바꿨어요.`);
      } catch (e) { toast(e.message, true); }
      hoverPreview(null); redraw();
    };
    // 지금 쓰는 그림 한 장 + [교체] (후보 3칸 대신, 이 장면용 그림 전부에서 고르기)
    const slot = h('button', { class: `cg-slot big ${ill.file ? 'on' : 'empty'}`, title: ill.file ? '마우스를 올리면 크게 보여요' : '' }, ill.file ? h('span', { class: 'muted' }, '…') : '아직 없음');
    if (ill.file) S.store.blobUrl(ill.file).then(u => {
      slot.replaceChildren(h('img', { src: u }));
      slot.onmouseenter = e => hoverPreview(u, e);
      slot.onmousemove = e => hoverPreview(u, e);
      slot.onmouseleave = () => hoverPreview(null);
      slot.onclick = () => viewImage(ctx.store, ill.file, ill.title);
    }).catch(() => slot.replaceChildren(h('span', { class: 'muted' }, '그림 없음')));
    strip.append(slot,
      h('button', { class: 'btn small', onclick: () => swapIllustration(ctx, key, all, pick) }, all.length ? `🔄 교체 (이 장면용 ${all.length}장)` : '🔄 교체'),
      h('span', { class: 'muted cg-note' }, ill.file ? '✓ 쓰는 중' : all.length ? '[교체]를 눌러 골라 주세요' : '이 장면용 그림이 아직 없어요'));
  }
  const hint = !key && h('p', { class: 'muted cg-hint' }, '아직 일러스트를 고르지 않았어요. 목록에서 고르거나, 마음에 드는 게 없으면 "+ 새 일러스트 칸 만들기"로 원하는 그림을 요청하세요.');
  return h('div', { class: 'cg-picker' }, h('div', { class: 'row' }, keySel, trSel, h('span', { class: 'muted', style: { fontSize: '12px' } }, '나타나는 시간'), dur, h('span', { class: 'muted', style: { fontSize: '12px' } }, '초')), strip, hint, key && ills[key] && requestBox(ctx, key, redraw));
}

// 일러스트 칸 id: 사용자는 신경 쓰지 않아도 되게 자동으로 짓는다.
function newIllustrationKey(ills) {
  let n = Object.keys(ills).length + 1, k;
  do { k = `cg_${String(n++).padStart(3, '0')}`; } while (ills[k]);
  return k;
}

const REQ_STATE = {
  '대기': '📨 Claude가 확인해서 Codex에게 그림을 맡길 예정이에요.',
  'Claude 초안': '✍️ Claude가 장면을 보고 적은 초안이에요. 원하는 대로 고친 뒤 [요청하기]를 눌러 주세요.',
  '감독 초안': '🔍 감독이 빈 칸을 찾아 장면을 보고 적은 초안이에요. 원하는 대로 고친 뒤 [요청하기]를 눌러 주세요.',
  '요청됨': '🤝 Codex에게 맡겼어요. 그림이 오면 위 칸에 후보로 나타나요.',
};

// 원하는 그림 내용 적기 → Claude가 data/codex_tasks.json에 Codex 작업으로 옮긴다.
function requestBox(ctx, key, redraw) {
  const ill = S.story.illustrations[key];
  const r = ill.request || {};
  const ta = h('textarea', { rows: 3, placeholder: '원하는 그림 내용 (장면, 인물, 구도, 분위기, 시간대 등)' });
  ta.value = r.text || '';
  const save = async () => {
    if (!ta.value.trim()) return toast('원하는 그림 내용을 적어 주세요.', true);
    ill.request = { text: ta.value.trim(), status: '대기', at: new Date().toISOString() };
    try { await saveIllustrations(ctx, `일러스트 요청: ${ill.title}`); toast('요청을 남겼어요. Claude가 확인해서 Codex에게 맡겨요.'); } catch (e) { toast(e.message, true); }
    redraw();
  };
  const open = !ill.file || ['대기', 'Claude 초안', '감독 초안'].includes(r.status);
  return h('details', { class: 'cg-request', open },
    h('summary', {}, ill.file ? '다른 그림으로 다시 요청하기' : '원하는 그림 요청하기', r.status && h('span', { class: 'badge info', style: { marginLeft: '6px' } }, r.codexTask ? `${r.status} · ${r.codexTask}` : r.status)),
    r.status && h('p', { class: 'muted', style: { fontSize: '12px', margin: '6px 0' } }, REQ_STATE[r.status] || ''),
    ta,
    h('div', { class: 'row' }, h('button', { class: 'btn small primary', onclick: save }, r.status === '요청됨' ? '내용 고쳐서 다시 요청' : '요청하기')));
}

async function linkCandidate(ctx, key, redraw) {
  const events = S.assets.filter(a => a.kind === 'event' && a.status !== '보관');
  if (!events.length) return toast('이벤트 일러스트로 등록된 그림이 없어요. 캐릭터룸 → 그림 올리기에서 종류를 "이벤트 일러스트"로 올려 주세요.', true);
  const grid = h('div', { class: 'thumb-grid' });
  const choice = await new Promise(resolve => {
    for (const a of events) {
      let url = null;
      const card = h('div', { class: 'thumb-card', onclick: () => { hideHoverZoom(); resolve(a.file); closeModal(); } }, h('div', { class: 'thumb' }, '…'), h('div', { class: 'cap' }, a.id),
        h('button', { class: 'zoom-btn', title: '크게 보기', onclick: e => { e.stopPropagation(); hideHoverZoom(); viewImage(S.store, a.file, a.id); } }, '🔍'));
      S.store.blobUrl(a.file).then(u => { url = u; card.firstChild.replaceChildren(h('img', { src: u })); });
      hoverZoom(card, () => url);
      grid.append(card);
    }
    modal('후보로 연결할 그림 고르기', grid, [{ label: '취소', value: null }]).then(() => { hideHoverZoom(); resolve(null); });
  });
  if (!choice) return;
  const ill = S.story.illustrations[key];
  ill.candidates ||= [];
  if (!ill.candidates.includes(choice)) ill.candidates.push(choice);
  try { await saveIllustrations(ctx, `일러스트 후보 연결: ${key}`); } catch (e) { toast(e.message, true); }
  redraw();
}

// [교체]: 이 장면용으로 만든 그림 전부를 보여 주고 하나를 고르면 바로 바꿈. 다른 장면용 그림을 가져오려면 아래 [다른 그림 연결]
async function swapIllustration(ctx, key, files, pick) {
  const ill = S.story.illustrations[key];
  const grid = h('div', { class: 'thumb-grid big' });
  const choice = await new Promise(resolve => {
    if (!files.length) grid.append(h('div', { class: 'empty' }, '이 장면용 그림이 아직 없어요. 아래 "원하는 그림 요청하기"로 요청하거나 [다른 그림 연결]을 눌러 주세요.'));
    for (const f of files) {
      let url = null;
      const card = h('div', { class: `thumb-card ${f === ill.file ? 'on' : ''}`, onclick: () => { hideHoverZoom(); resolve(f); closeModal(); } }, h('div', { class: 'thumb' }, '…'),
        h('div', { class: 'cap' }, f === ill.file ? '✓ 지금 쓰는 그림' : f.split('/').slice(-2).join('/')),
        h('button', { class: 'zoom-btn', title: '크게 보기', onclick: e => { e.stopPropagation(); hideHoverZoom(); viewImage(S.store, f, f.split('/').pop()); } }, '🔍'));
      S.store.blobUrl(f).then(u => { url = u; card.firstChild.replaceChildren(h('img', { src: u })); });
      hoverZoom(card, () => url);
      grid.append(card);
    }
    modal(`「${ill.title || key}」 그림 교체 — 마우스를 올리면 크게 보이고, 고르면 바로 바뀌어요`, grid, [{ label: '다른 그림 연결', value: 'link' }, { label: '닫기', value: null }]).then(v => { hideHoverZoom(); resolve(v); });
  });
  if (choice === 'link') return linkCandidate(ctx, key, () => window.dispatchEvent(new HashChangeEvent('hashchange')));
  if (choice) pick(choice);
}

// ---------- preview ----------
const PV_OPS = ['show_cg', 'hide_cg', 'show_illustration', 'hide_illustration', 'fade_out', 'give_item', 'add_party', 'start_battle', 'flash', 'shake', 'title_motion'];
const pvKeep = st => st.kind !== 'cmd' || PV_OPS.includes(st.op);
async function preview(s) {
  const steps = s.steps.filter(pvKeep);
  if (!steps.length) return toast('미리볼 대사가 없어요.', true);
  let i = 0, cg = null, missing = null, lastLine = null, choosing = null;
  const inserted = new Map();          // 선택지 → 고른 뒤 끼워 넣은 줄 수 (◀ 이전으로 돌아와 다시 고를 때 지움)
  const stage = h('div', { class: 'pv-stage' });
  const bg = h('div', { class: 'modal-bg pv', onclick: e => { if (e.target === bg) close(); } }, stage);
  const close = () => { bg.remove(); document.removeEventListener('keydown', key); };
  const key = e => {
    if (e.key === 'Escape') return close();
    if (choosing) {
      e.preventDefault();
      const n = choosing.st.options.length;
      if (e.key === 'ArrowUp') choosing.mark((choosing.sel + n - 1) % n);
      else if (e.key === 'ArrowDown') choosing.mark((choosing.sel + 1) % n);
      else if ([' ', 'Enter'].includes(e.key)) choosing.pick(choosing.sel);
      else if (/^[1-9]$/.test(e.key) && Number(e.key) <= n) choosing.pick(Number(e.key) - 1);
      else if (e.key === 'ArrowLeft') { choosing = null; i = Math.max(0, i - 2); next(); }
      return;
    }
    if ([' ', 'Enter', 'ArrowRight'].includes(e.key)) { e.preventDefault(); next(); } else if (e.key === 'ArrowLeft') { i = Math.max(0, i - 2); next(); }
  };
  document.addEventListener('keydown', key);
  document.body.append(bg);
  const lineBox = async st => {
    const url = await portraitUrl(st.speaker, st.emotion);
    const layer = url ? portraitLayer(url, charOf(st.speaker), st.emotion) : null;
    const box = h('div', { class: `pv-box ${url ? '' : 'noportrait'}` },
      h('div', { class: 'pv-name' }, speakerName(st)),
      h('div', { class: 'pv-text' }, st.text || '(빈 대사)'));
    return { box, layer };
  };
  const bar = () => h('div', { class: 'pv-bar' }, h('span', {}, `${i} / ${steps.length}`), h('span', { class: 'spacer' }),
    h('button', { class: 'btn small', onclick: e => { e.stopPropagation(); choosing = null; i = Math.max(0, i - 2); next(); } }, '◀ 이전'),
    h('button', { class: 'btn small primary', onclick: e => { e.stopPropagation(); if (!choosing) next(); } }, '다음 ▶'),
    h('button', { class: 'btn small', onclick: e => { e.stopPropagation(); close(); } }, '닫기'));
  const next = async () => {
    if (i >= steps.length) return close();
    const st = steps[i++];
    if (st.kind === 'cmd') {
      if (isShowCg(st.op)) {
        const ill = S.story.illustrations?.[st.args?.key];
        cg = ill?.file ? await S.store.blobUrl(ill.file).catch(() => null) : null;
        missing = ill && !ill.file ? ill.title : null;
      } else if (isHideCg(st.op)) { cg = null; missing = null; }
      if (isShowCg(st.op) || isHideCg(st.op)) return next();
    }
    const scene = h('div', { class: `pv-scene ${missing ? 'pv-missing' : ''}`, style: cg ? { backgroundImage: `url(${cg})` } : {} }, missing && `🖼 일러스트 준비 중: ${missing}`);
    if (st.kind === 'cmd' && st.op === 'flash') { stage.classList.remove('pv-flash'); void stage.offsetWidth; stage.classList.add('pv-flash'); }
    if (st.kind === 'cmd' && st.op === 'shake') { stage.classList.remove('pv-shake'); void stage.offsetWidth; stage.classList.add('pv-shake'); }
    let box = null, layer = null, over = null;
    if (st.kind === 'choice') {
      // 게임처럼: 바로 앞 대사를 대화창에 둔 채 보기를 띄움. 누르거나 위아래+Enter, 숫자키로 고름
      const at = i;
      const opts = st.options || [];
      if (lastLine) ({ box, layer } = await lineBox(lastLine));
      const pick = k => {
        const o = opts[k];
        if (!o) return;
        choosing = null;
        steps.splice(at, inserted.get(st) || 0);
        const add = [{ kind: 'line', speaker: st.speaker, emotion: o.emotion || 'normal', text: o.text, ...(o.name || st.name ? { name: o.name || st.name } : {}) }, ...(o.steps || []).filter(pvKeep)];
        steps.splice(at, 0, ...add);
        inserted.set(st, add.length);
        next();
      };
      over = choiceOverlay(opts.map(o => o.text), 0, pick);
      choosing = { st, sel: 0, pick, mark: k => { choosing.sel = k; over.querySelectorAll('.pv-opt').forEach((b, j) => b.classList.toggle('on', j === k)); layoutStage(stage); } };
      over.querySelectorAll('.pv-opt').forEach((b, j) => b.addEventListener('mouseenter', () => choosing?.mark(j)));
    } else if (st.kind === 'line') {
      ({ box, layer } = await lineBox(st));
      lastLine = st;
    } else if (st.kind === 'direction') {
      box = h('div', { class: 'pv-box dir' }, h('div', { class: 'pv-text' }, `[연출] ${st.text}`));
    } else {
      box = h('div', { class: 'pv-box dir' }, h('div', { class: 'pv-text' }, `[${OPS[st.op] || st.op}] ${Object.values(st.args || {}).join(' ')}`));
    }
    if (st.kind !== 'choice') choosing = null;
    requestAnimationFrame(() => layoutStage(stage));
    stage.replaceChildren(...[scene, box, layer, over].filter(Boolean), bar());
  };
  stage.addEventListener('click', e => { if (!e.target.closest('button') && !choosing) next(); });
  next();
}


// ---------- 일러스트 모아보기 (사용자 req_mwlbj6edtyb4) ----------
// 게임에 나오는 일러스트 장면만, 게임 순서(장 → 장면 흐름 → 대사 순)대로 '일러스트 + 그 위 대화창' 모습으로 쭉 늘어놓는다.
// 화풍의 통일감과 이야기 흐름을 한눈에 검토하는 용도. 대화창에는 그 일러스트가 떠 있는 동안 처음 나오는 대사를 보여 준다.
const chapterRank = f => f.endsWith('prologue.json') ? 0 : (parseInt((f.match(/chapter(\d+)/) || [])[1], 10) || 99);
const chapterName = f => f.endsWith('prologue.json') ? '프롤로그' : (f.match(/chapter(\d+)/) ? `${f.match(/chapter(\d+)/)[1]}장` : f.split('/').pop().replace('.json', ''));
// 모아보기 카드가 다른 장(파일)의 일러스트 칸을 고칠 때: 그 장을 불러와 지금 편집 대상으로 (스토리 룸 일러스트 칸과 같은 저장 방식)
async function useStoryFile(ctx, file) {
  if (S && S.file === file && S.store === ctx.store) return true;
  if (isDirty() && !await confirmBox('장면 편집에서 저장 안 한 변경이 있어요. 버리고 이 일러스트를 고칠까요?', '버리고 계속')) return false;
  FILE = file; localStorage.setItem('pyle.storyFile', FILE);
  await load(ctx); S.file = FILE;
  return true;
}
async function cgGalleryPanel(ctx) {
  if (!S || S.store !== ctx.store) await load(ctx);      // 초상화·화자 이름용 (인물 자료)
  const box = h('div', {});
  const files = (await ctx.store.list('data/story').catch(() => [])).filter(f => f.name.endsWith('.json')).map(f => f.path)
    .sort((a, b) => chapterRank(a) - chapterRank(b));
  const stories = await Promise.all(files.map(f => ctx.store.getJSON(f).then(r => [f, r.data]).catch(() => [f, null])));
  const allIll = {}, owner = {};
  for (const [f, st] of stories) for (const [k, v] of Object.entries(st?.illustrations || {})) { allIll[k] = v; owner[k] = f; }   // 다른 장의 일러스트 칸도 찾게
  const items = [];
  for (const [file, st] of stories) {
    if (!st?.scenes) continue;
    const flowIds = (st.flow || []).map(f => f.id).filter(id => st.scenes[id]);
    const order = [...flowIds, ...Object.keys(st.scenes).filter(id => !flowIds.includes(id))];
    for (const sid of order) {
      const steps = st.scenes[sid].steps || [];
      steps.forEach((x, i) => {
        if (x.kind !== 'cmd' || !isShowCg(x.op) || !x.args?.key) return;
        let line = null;
        for (let j = i + 1; j < steps.length; j++) {
          const y = steps[j];
          if (y.kind === 'cmd' && (isHideCg(y.op) || isShowCg(y.op))) break;
          if (y.kind === 'line') { line = y; break; }
        }
        items.push({ file, sid, sceneTitle: st.scenes[sid].title || sid, inFlow: flowIds.includes(sid), key: x.args.key, ill: allIll[x.args.key], line });
      });
    }
  }
  if (!items.length) { box.append(h('p', { class: 'muted' }, '아직 일러스트가 나오는 장면이 없어요.')); return box; }
  const fileSel = h('select', {}, [['all', '모든 장'], ...files.map(f => [f, chapterName(f)])].map(([v, t]) => h('option', { value: v }, t)));
  const onlyFlow = h('input', { type: 'checkbox', checked: true });
  const list = h('div', { class: 'cg-gallery' });
  const io = new IntersectionObserver(ents => {
    for (const en of ents) {
      if (!en.isIntersecting || en.target.dataset.loaded) continue;
      en.target.dataset.loaded = '1'; io.unobserve(en.target);
      en.target._fill?.();
    }
  }, { rootMargin: '400px' });
  const draw = () => {
    list.innerHTML = '';
    const shown = items.filter(e => (fileSel.value === 'all' || e.file === fileSel.value) && (!onlyFlow.checked || e.inFlow));
    count.textContent = `${shown.length}장`;
    shown.forEach((e, n) => {
      const stage = h('div', { class: 'pv-stage mock cg-stage' });
      stage._fill = async () => {
        const url = e.ill?.file ? await S.store.blobUrl(e.ill.file).catch(() => null) : null;
        const scene = h('div', { class: `pv-scene ${url ? '' : 'pv-missing'}`, style: url ? { backgroundImage: `url(${url})` } : {} }, url ? null : `🖼 일러스트 준비 중: ${e.ill?.title || e.key}`);
        let pbox = null, layer = null;
        if (e.line) {
          const purl = await portraitUrl(e.line.speaker, e.line.emotion);
          if (purl) layer = portraitLayer(purl, charOf(e.line.speaker), e.line.emotion);
          pbox = h('div', { class: `pv-box ${purl ? '' : 'noportrait'}` }, h('div', { class: 'pv-name' }, speakerName(e.line)), h('div', { class: 'pv-text' }, e.line.text || ''));
        }
        stage.replaceChildren(...[scene, pbox, layer].filter(Boolean));
        requestAnimationFrame(() => layoutStage(stage));
      };
      const open = h('a', { href: `#/story/edit/${e.sid}`, onclick: () => { localStorage.setItem('pyle.storyFile', e.file); FILE = e.file; S = null; } }, '장면 열기 →');
      // 스토리 룸 일러스트 칸과 같은 기능 (사용자 req_mwlecott43rn): 그림을 누르면 이 장면용 그림 전부(후보)에서 교체, 의견을 적어 다시 맡기기
      const refresh = () => { e.ill = S.story.illustrations[e.key]; stage.dataset.loaded = '1'; stage._fill(); headTitle.textContent = `${n + 1}. ${e.ill?.title || e.key}`; };
      const swap = async () => {
        if (!await useStoryFile(ctx, owner[e.key])) return;
        const ill = S.story.illustrations[e.key];
        if (!ill) return toast('이 일러스트 칸을 찾지 못했어요.', true);
        const files = cgAllForKey(e.key);
        if (!files.length) return toast('이 장면용 그림이 아직 없어요. [의견·다시 요청]으로 맡겨 주세요.', true);
        await swapIllustration(ctx, e.key, files, async file => {
          ill.file = file; ill.status = '선택됨';
          try {
            await saveIllustrations(ctx, `일러스트 선택: ${e.key}`);
            await updateRegistry(ctx.store, l => { for (const a of l) if (a.file === file) a.status = '사용중'; else if (a.kind === 'event' && a.illustrationKey === e.key && a.status === '사용중') a.status = '보관'; }, `일러스트 교체: ${e.key}`);
            toast(`"${ill.title}" 일러스트를 바꿨어요.`);
          } catch (err) { toast(err.message, true); }
          hoverPreview(null); refresh();
        });
      };
      const ask = async () => {
        if (!await useStoryFile(ctx, owner[e.key])) return;
        if (!S.story.illustrations[e.key]) return toast('이 일러스트 칸을 찾지 못했어요.', true);
        const box = requestBox(ctx, e.key, () => { closeModal(); refresh(); });
        box.open = true;
        await modal(`의견 · 다시 요청 — ${S.story.illustrations[e.key].title || e.key}`, h('div', {},
          h('p', { class: 'muted', style: { fontSize: '13px', margin: '0 0 8px' } }, '고칠 점이나 원하는 그림을 적어 [요청하기]를 누르면 Claude가 확인해서 다시 그리게 맡겨요.'), box), [{ label: '닫기', value: null }]);
      };
      stage.style.cursor = 'pointer'; stage.title = '눌러서 이 장면용 그림 전부(후보) 보기 · 교체';
      stage.addEventListener('click', swap);
      const headTitle = h('b', {}, `${n + 1}. ${e.ill?.title || e.key}`);
      const nCand = h('span', { class: 'muted cg-note' });
      list.append(h('div', { class: 'cg-item' },
        h('div', { class: 'cg-head' }, headTitle, h('span', { class: 'muted' }, ` · ${chapterName(e.file)} · ${e.sceneTitle}`), h('span', { class: 'spacer' }), open),
        stage,
        h('div', { class: 'row cg-tools' },
          h('button', { class: 'btn small', onclick: swap }, '🔄 교체 · 후보 보기'),
          h('button', { class: 'btn small', onclick: ask }, '✍ 의견 · 다시 요청'),
          e.ill?.request?.status ? h('span', { class: 'badge info' }, e.ill.request.codexTask ? `${e.ill.request.status} · ${e.ill.request.codexTask}` : e.ill.request.status) : nCand)));
      io.observe(stage);
    });
  };
  const count = h('span', { class: 'muted' });
  fileSel.onchange = draw; onlyFlow.onchange = draw;
  box.append(h('p', { class: 'muted' }, '게임에 나오는 일러스트만 게임 순서대로 늘어놓았어요 — 스토리 룸 일러스트 칸만 모아 크게 보는 곳이에요. 그림을 누르면 이 장면용 그림 전부(후보)에서 교체할 수 있고, [의견 · 다시 요청]으로 고칠 점을 적어 다시 맡길 수 있어요. 대화창에는 그 일러스트가 떠 있을 때 처음 나오는 대사를 보여 줘요.'),
    h('div', { class: 'row', style: { gap: '10px', alignItems: 'center', margin: '8px 0 14px' } }, fileSel,
      h('label', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, onlyFlow, '이야기 흐름에 들어간 장면만'), count),
    list);
  draw();
  return box;
}


// ---------- 고친 대사 모아 보기 (사용자 요청 「스토리 룸 대화 관련」) ----------
// data/story_changes.json (pyle_claude tools/story_changes.py 가 git 기록에서 만든다): 고치기 전 → 지금 문장, 장면별
async function changesPanel(ctx) {
  const box = h('div', {});
  const [res, ch, ackRes] = await Promise.all([ctx.store.getJSON('data/story_changes.json', null), ctx.store.getJSON(CHARS, { characters: [] }), ctx.store.getJSON(ACK_FILE, { acked: {} })]);
  const data = res && res.data;
  if (!data || !Array.isArray(data.items)) {
    box.append(h('p', { class: 'muted' }, '아직 모아 둔 자료가 없어요. (Claude가 tools/story_changes.py 를 돌리면 생겨요)'));
    return box;
  }
  const acked = (ackRes.data && ackRes.data.acked) || {};
  const names = {};
  for (const c of (ch.data?.characters || [])) names[c.id] = c.name || c.id;
  // 사용자 req_mwm6dq3uj3y8: Claude(작가·감독 포함)가 새로 쓰거나 고친 대사만, 확인한 것은 목록에서 빠짐 (그 뒤 다시 바뀌면 다시 나옴)
  const lastWho = e => (e.history[e.history.length - 1] || {}).who;
  const who = h('select', {}, [['claude', 'Claude가 쓰거나 고친 것 (확인 안 한 것만)'], ['Claude', 'Claude(메인·맵)'], ['작가', '작가'], ['감독', '감독'], ['done', '이미 확인한 것']].map(([v, t]) => h('option', { value: v }, t)));
  const kind = h('select', {}, [['all', '새 대사 + 고친 대사'], ['edit', '고친 대사만'], ['new', '새로 쓴 대사만']].map(([v, t]) => h('option', { value: v }, t)));
  const fileSel = h('select', {}, [['all', '모든 장'], ['data/story/prologue.json', '프롤로그'], ['data/story/chapter1.json', '1장'], ['data/story/chapter2.json', '2장']].map(([v, t]) => h('option', { value: v }, t)));
  const q = h('input', { class: 'search', placeholder: '대사 검색' });
  const list = h('div', {});
  const isAcked = e => acked[e.id] === e.text;
  const ackItems = async (items, label) => {
    if (!items.length) return;
    try {
      await ctx.store.updateJSON(ACK_FILE, d => { d.acked ||= {}; for (const e of items) d.acked[e.id] = e.text; return d; }, `고친 대사 확인: ${label} ${items.length}줄`, { acked: {} });
      for (const e of items) acked[e.id] = e.text;
      toast(`${items.length}줄 확인했어요. 목록에서 빠졌어요.`);
      draw();
    } catch (err) { toast(`저장하지 못했어요 (${err.message})`, true); }
  };
  let shown = [];
  const draw = () => {
    list.innerHTML = '';
    const term = q.value.trim();
    shown = data.items.filter(e =>
      lastWho(e) !== '사용자' &&
      (who.value === 'done' ? isAcked(e) : !isAcked(e)) &&
      (fileSel.value === 'all' || e.file === fileSel.value) &&
      (['claude', 'done'].includes(who.value) || e.history.some(x => x.who === who.value)) &&
      (kind.value === 'all' || (kind.value === 'new' ? e.original == null : e.original != null)) &&
      (!term || (e.text || '').includes(term) || (e.original || '').includes(term)));
    list.append(h('div', { class: 'row', style: { alignItems: 'center', gap: '8px' } },
      h('p', { class: 'muted', style: { margin: 0 } }, who.value === 'done' ? `이미 확인한 대사 ${shown.length}줄` : `확인할 대사 ${shown.length}줄 · 최근 ${data.days}일 동안 Claude가 새로 쓰거나 고친 대사`),
      h('span', { class: 'spacer' }),
      who.value !== 'done' && shown.length > 0 && h('button', { class: 'btn small primary', onclick: async () => {
        if (!await confirmBox(`지금 보이는 ${shown.length}줄을 모두 확인한 것으로 할까요? 목록에서 빠져요.`, '모두 확인')) return;
        ackItems([...shown], '모두');
      } }, `보이는 ${shown.length}줄 모두 확인했어요`)));
    let curScene = null;
    for (const e of shown) {
      if (e.scene !== curScene) {
        curScene = e.scene;
        const sceneItems = shown.filter(x => x.scene === e.scene);
        const go = h('a', { href: `#/story/edit/${e.scene}`, onclick: () => { localStorage.setItem('pyle.storyFile', e.file); FILE = e.file; S = null; } }, '장면 열기 →');
        list.append(h('h3', { style: { marginTop: '18px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, `${e.title || e.scene} `, h('span', { class: 'muted', style: { fontSize: '13px', fontWeight: 'normal' } }, e.scene, ' · '), go,
          who.value !== 'done' && h('button', { class: 'btn small', onclick: () => ackItems(sceneItems, e.scene) }, `이 장면 확인했어요 (${sceneItems.length})`)));
      }
      const spk = e.name || names[e.speaker] || e.speaker || '';
      const last = e.history[e.history.length - 1] || {};
      const row = h('div', { class: 'card', style: { padding: '10px 12px', margin: '6px 0' } },
        h('div', { class: 'row muted', style: { fontSize: '12px', marginBottom: '4px' } },
          h('span', {}, `${spk} · ${e.original == null ? '새 대사' : '고친 대사'} · ${last.at || ''} ${last.who || ''}${e.history.length > 1 ? ` (${e.history.length}번 바뀜)` : ''}`),
          h('span', { class: 'spacer' }),
          who.value !== 'done' && h('button', { class: 'btn small', onclick: () => ackItems([e], e.id) }, '확인')),
        e.original != null && h('div', { style: { textDecoration: 'line-through', color: '#9a8f80', marginBottom: '4px' } }, e.original),
        h('div', {}, e.text));
      if (e.history.length > 1) {
        const det = h('details', { style: { marginTop: '6px', fontSize: '12px' } }, h('summary', { class: 'muted' }, '바뀐 차례 보기'));
        for (const x of e.history) det.append(h('div', { style: { margin: '4px 0' } }, h('b', {}, `${x.at} ${x.who}`), ' — ', h('span', { class: 'muted' }, x.msg), h('div', {}, x.before == null ? '(새로 씀)' : x.before, ' → ', x.after)));
        row.append(det);
      }
      list.append(row);
    }
  };
  for (const el of [who, kind, fileSel]) el.onchange = draw;
  q.oninput = draw;
  box.append(h('p', { class: 'sub' }, 'Claude가 새로 쓰거나 고친 대사 중 아직 확인하지 않은 것만 모았어요. 줄 그은 글이 고치기 전, 아래가 지금 대사예요. 읽은 것은 [확인]을 누르면 목록에서 빠져요(다시 고쳐지면 다시 나와요). 스토리 목록의 🤖 [모두 확인했어요]를 눌러도 그 장의 대사가 여기서 빠져요.'),
    h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '8px' } }, fileSel, who, kind, q), list);
  draw();
  return box;
}

// 확인한 대사 기록 (data/story_ack.json {acked: {대사 id: 확인할 때의 글}}) — 스토리 목록의 '모두 확인했어요'·장면 '확인했어요'도 여기에 함께 적음
const ACK_FILE = 'data/story_ack.json';
async function ackStoryLines(ctx, file, sceneIds) {
  try {
    const res = await ctx.store.getJSON('data/story_changes.json', null);
    const items = (res?.data?.items || []).filter(e => e.file === file && (!sceneIds || sceneIds.includes(e.scene)));
    if (!items.length) return;
    await ctx.store.updateJSON(ACK_FILE, d => { d.acked ||= {}; for (const e of items) d.acked[e.id] = e.text; return d; }, `고친 대사 확인: ${sceneIds ? sceneIds.join(',') : file} ${items.length}줄`, { acked: {} });
  } catch (e) { /* 모아 보기 기록만 못 남긴 것 — 대본 확인 표시는 그대로 */ }
}
