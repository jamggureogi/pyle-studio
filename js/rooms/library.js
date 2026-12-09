// 자료실: 평소 쓰지 않는 룸들의 입구. 여기서 눌러야 해당 룸의 자료를 불러온다.
import { h } from '../ui.js';
import { ROOMS } from '../app.js';

export async function render() {
  return h('div', { class: 'page' },
    h('h1', {}, '🗃 자료실'),
    h('p', { class: 'sub' }, '평소에는 쓰지 않는 룸들이에요. 누르면 그때 자료를 불러와요. (Codex 룸은 Codex가 쓰는 곳이라 사람은 거의 열 일이 없어요.)'),
    h('div', { class: 'grid' }, ROOMS.filter(r => r.lib).map(r =>
      h('a', { href: `#/${r.id}`, style: { textDecoration: 'none', color: 'inherit' } },
        h('div', { class: 'card', style: { margin: 0 } },
          h('h2', { style: { margin: '0 0 4px' } }, `${r.ico} ${r.name}`),
          h('div', { class: 'muted', style: { fontSize: '13px' } }, r.desc))))));
}
