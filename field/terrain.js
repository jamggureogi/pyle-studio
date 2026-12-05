export const colors={grass:'#829666',path:'#be9a71',plaza:'#a9afac',forest:'#446f50',wall:'#858483',water:'#528c9c'};
export function blank(ni,nj){
  const x0=-Math.floor(ni/2),z0=-Math.floor(nj/2);
  const d={ni,nj,x0,z0,ch:2.5,bounds:[x0,z0,x0+ni-1,z0+nj-1],houses:[],stairs:[],props:[],spots:{},kinds:{}};
  for(const k of ['high','wall','path','plaza','forest']) d[k]=Array.from({length:nj},()=>Array(ni).fill(0));
  return d;
}
export function terrain(d,i,j){
  if(d.water?.[j]?.[i] || d.high[j][i]<0) return 'water';
  for(const k of ['wall','forest','plaza','path']) if(d[k][j][i]) return k;
  return 'grass';
}
export function apply(d,i,j,brush){
  if(brush==='up'||brush==='down'){ d.high[j][i]+=brush==='up'?1:-1; return; }
  // 축대는 다른 바닥 칠과 공존할 수 있는 독립 층이다.
  if(brush==='wall'){d.wall[j][i]=1;return;}
  for(const k of ['path','plaza','forest','wall']) d[k][j][i]=Number(k===brush);
  if(d.water) d.water[j][i]=Number(brush==='water');
  if(brush==='water'&&!d.water) d.high[j][i]=-1;
  else if(d.high[j][i]<0 && brush!=='water') d.high[j][i]=0;
}
export function flood(d,i,j,brush){
  const target=terrain(d,i,j),height=d.high[j][i],seen=new Set(),queue=[[i,j]];
  for(let n=0;n<queue.length;n++){
    const [x,y]=queue[n],key=y*d.ni+x;
    if(x<0||y<0||x>=d.ni||y>=d.nj||seen.has(key)) continue;
    seen.add(key);
    if(terrain(d,x,y)!==target||d.high[y][x]!==height) continue;
    apply(d,x,y,brush);
    queue.push([x-1,y],[x+1,y],[x,y-1],[x,y+1]);
  }
}
export const point=s=>Array.isArray(s)?s:s.at;
export const rot=p=>typeof p[3]==='string'?(p[4]??0):(p[3]??0);
export const scale=p=>typeof p[3]==='string'?(p[5]??1):(p[4]??1);
export function setTransform(p,r,s){
  const k=typeof p[3]==='string'?4:3;
  p[k]=r; p[k+1]=s;
}
export function check(d){
  const notes=[], layer=(x,z)=>[Math.round(x-d.x0),Math.round(z-d.z0)];
  const inGrid=(i,j)=>i>=0&&j>=0&&i<d.ni&&j<d.nj;
  const spots=Object.entries(d.spots);
  for(const [name,x,z] of d.props){
    const [i,j]=layer(x,z);
    if(!inGrid(i,j)||terrain(d,i,j)==='water') notes.push(name+' · 지도 밖 또는 물 위');
    for(const [id,s] of spots){
      const [sx,sz]=point(s),a=s.area;
      if((a&&x>=a[0]&&x<=a[2]&&z>=a[1]&&z<=a[3])||Math.hypot(x-sx,z-sz)<.7) notes.push(name+' · 잠긴 자리 '+id+'와 겹침');
    }
  }
  const exits=spots.filter(([id])=>d.kinds[id]==='exit'), start=spots.find(([id])=>d.kinds[id]==='start')||exits[0];
  if(!start||!exits.length) return [...notes,'출발점 또는 출구가 없어 연결 검사를 생략했습니다.'];
  const [si,sj]=layer(...point(start[1])), visited=new Set(),queue=[];
  const walk=(i,j)=>{
    if(!inGrid(i,j)) return false;
    const x=i+d.x0,z=j+d.z0,b=d.bounds;
    if(b&&(x<b[0]||x>b[2]||z<b[1]||z>b[3])) return false;
    return !['forest','water'].includes(terrain(d,i,j))&&!d.houses.some(h=>h.rect&&x>h.rect[0]&&x<h.rect[2]&&z>h.rect[1]&&z<h.rect[3]);
  };
  const stair=(i,j)=>d.stairs.some(s=>Math.abs(i+d.x0-s.x)<=s.hw+.5&&j+d.z0>=Math.min(s.z0,s.z1)-1&&j+d.z0<=Math.max(s.z0,s.z1)+1);
  if(walk(si,sj)){queue.push([si,sj]);visited.add(sj*d.ni+si);}
  for(let n=0;n<queue.length;n++){
    const [x,y]=queue[n];
    for(const [i,j] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]){
      const k=j*d.ni+i;
      if(visited.has(k)||!walk(i,j)||(d.high[j][i]!==d.high[y][x]&&!stair(i,j)&&!stair(x,y))) continue;
      visited.add(k);queue.push([i,j]);
    }
  }
  for(const [id,s] of exits){const [i,j]=layer(...point(s));if(!inGrid(i,j)||!visited.has(j*d.ni+i))notes.push('출구까지 이어지는 길이 없습니다 · '+id);}
  return notes;
}
