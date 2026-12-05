import {Repository,MemoryRepository,saveChanges,paintPath,mapPath,libraryPath} from './storage.js';
import {blank,terrain,colors,apply,flood,point,rot,scale,setTransform,check} from './terrain.js';
const $=id=>document.getElementById(id), cv=$('map'), ctx=cv.getContext('2d');
const names={grass:'풀 · 지우기',path:'길',plaza:'광장',forest:'숲',wall:'축대',water:'물',up:'높이 ＋',down:'높이 −'};
const modes={brush:'붓',rect:'네모',fill:'채우기',select:'사물 선택',place:'사물 놓기',pan:'화면 이동'};
const lightDefs=[['sun','energy','밝기',.84,3],['sun','ambientEnergy','주변 빛',.62,3],['look','saturation','채도',.51,2],['look','exposure','노출',.9,3],['look','contrast','대비',1,2]];
let repo, id='', d, meta, basePaint,baseMeta,paintSha,metaSha,items=[],model,selection=new Set(),history=[],future=[];
let mode='brush',brush='path',size=1,gesture,zoom=15,ox=0,oy=0,frame=0,busy=false,libraryVersion=0;
const layers={ground:true,props:true,spots:true,grid:true},thumbs=new Map(), tokenKey='pyle.field-editor.token';
const status=s=>{$('status').textContent=s;};
const pack=()=>JSON.stringify([d,meta]), dirty=()=>!!d&&(JSON.stringify(d)!==basePaint||JSON.stringify(meta)!==baseMeta);
function remember(before){
  if(before===pack()) return;
  history.push(before);if(history.length>50)history.shift();future=[];sync();
}
function edit(fn){if(!d)return;const before=pack();fn();remember(before);draw();}
function restore(from,to){
  if(!from.length)return;
  to.push(pack());[d,meta]=JSON.parse(from.pop());selection.clear();sync();draw();
}
function action(fn){return async()=>{if(busy)return;busy=true;document.querySelector('main').inert=true;document.querySelector('header').inert=true;
  try{await fn();}catch(e){status(e.message);}finally{busy=false;document.querySelector('main').inert=false;document.querySelector('header').inert=false;sync();}};}
const canLeave=()=>!dirty()||confirm('저장하지 않은 편집을 버리고 계속할까요?');
window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue='';}});
function button(parent,label,click){const b=document.createElement('button');b.textContent=label;b.onclick=click;parent.append(b);return b;}
function choices(node,entries,selected,choose){
  for(const [key,label] of Object.entries(entries)){
    const b=button($(node),label,()=>choose(key));b.dataset.key=key;
    if(colors[key]){const dot=document.createElement('i');dot.className='swatch';dot.style.background=colors[key];b.prepend(dot);}
    b.setAttribute('aria-pressed',String(selected===key));
  }
}
function setMode(key){mode=key;sync();draw();}
choices('modes',modes,mode,setMode);
choices('terrains',names,brush,k=>{brush=k;if(!['rect','fill','brush'].includes(mode))mode='brush';sync();});
choices('sizes',{1:'1칸',3:'3칸',5:'5칸'},'1',k=>{size=+k;sync();});
for(const [k,name] of Object.entries({grid:'격자',ground:'땅',props:'사물',spots:'잠긴 자리'})){
  const l=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.checked=true;c.onchange=()=>{layers[k]=c.checked;draw();};l.append(c,' '+name);$('layers').append(l);
}
function sync(){
  for(const [node,value] of [['modes',mode],['terrains',brush],['sizes',String(size)]])for(const b of $(node).children)b.setAttribute('aria-pressed',String(b.dataset.key===value));
  $('mapname').textContent=id||'지도';$('dirty').textContent=dirty()?'수정됨':'';$('count').textContent=selection.size;
  $('undo').disabled=!history.length;$('redo').disabled=!future.length;$('save').disabled=!d;
  for(const k of ['del','copy','turnL','turnR','scale'])$(k).disabled=!selection.size;
  $('scale').value=selection.size?scale(d.props[[...selection][0]]):1;
  $('hint').textContent={brush:'끌어서 칠하기',rect:'두 모서리를 끌어 네모 칠하기',fill:'같은 높이와 지형을 눌러 채우기',select:'사물을 누르고 끌어 이동',place:model?model.name+' · 놓을 곳을 누르세요':'목록에서 사물을 선택하세요',pan:'끌어서 지도 이동'}[mode];
  for(const [section,key,,def] of lightDefs){const el=$(key);if(!el)continue;el.disabled=!meta;el.value=meta?.view3d?.[section]?.[key]??def;$(key+'Val').textContent=Number(el.value).toFixed(2);}
  $('standard').disabled=!meta;$('lightInfo').textContent=meta?'조명은 저장할 때 게임 맵에 반영됩니다.':'연결된 게임 맵이 있어야 조명을 저장할 수 있습니다.';
}
function catalog(){
  const query=$('search').value.trim().toLowerCase(),groups=new Map(),version=++libraryVersion;
  $('catalog').replaceChildren();
  for(const item of items){
    if(![item.name,item.category,item.kind,item.id].join(' ').toLowerCase().includes(query))continue;
    if(!groups.has(item.category)){
      const g=document.createElement('details'),s=document.createElement('summary');s.textContent=item.category;g.open=!!query||!groups.size;
      g.append(s);$('catalog').append(g);groups.set(item.category,g);
    }
    const b=button(groups.get(item.category),item.name,()=>{model=item;setMode('place');catalog();});b.draggable=true;b.setAttribute('aria-pressed',String(model===item));
    b.ondragstart=e=>e.dataTransfer.setData('text/plain',item.id);
    if(item.thumb){
      if(!thumbs.has(item.thumb))thumbs.set(item.thumb,repo.thumbnail(item.thumb).then(url=>{if(!url)return null;const img=new Image();img.src=url;img.onload=draw;return img;}).catch(()=>null));
      thumbs.get(item.thumb).then(img=>{if(img&&version===libraryVersion){item.previewImage=img;b.prepend(img.cloneNode());draw();}});
    }
  }
}
$('search').oninput=catalog;
const icons=new Map();
function kindOf(p){const item=icons.get(p[0]); return item?.kind||p[3];}
function draw(){if(!frame)frame=requestAnimationFrame(render);}
function render(){
  frame=0;const w=cv.clientWidth,h=cv.clientHeight,ratio=devicePixelRatio||1;
  if(cv.width!==Math.round(w*ratio)||cv.height!==Math.round(h*ratio)){cv.width=Math.round(w*ratio);cv.height=Math.round(h*ratio);}
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);if(!d)return;
  const xx=i=>ox+i*zoom,yy=j=>oy+j*zoom,toX=x=>xx(x-d.x0),toY=z=>yy(z-d.z0);
  const i0=Math.max(0,Math.floor(-ox/zoom)),j0=Math.max(0,Math.floor(-oy/zoom)),i1=Math.min(d.ni,Math.ceil((w-ox)/zoom)+1),j1=Math.min(d.nj,Math.ceil((h-oy)/zoom)+1);
  for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++){
    const x=xx(i),y=yy(j),v=d.high[j][i];
    if(layers.ground){ctx.fillStyle=colors[terrain(d,i,j)];ctx.fillRect(x,y,zoom+.4,zoom+.4);
      if(v>0){ctx.fillStyle='rgba(15,26,24,'+Math.min(.65,.12*v)+')';ctx.fillRect(x,y,zoom+.4,zoom+.4);}
      if(v!==0&&zoom>=13){ctx.fillStyle='#eeeee0';ctx.font=Math.min(12,zoom*.5)+'px sans-serif';ctx.fillText(v,x+2,y+zoom-2);}
    }
    if(layers.grid){ctx.strokeStyle='rgba(31,43,34,.23)';ctx.lineWidth=.6;ctx.strokeRect(x,y,zoom,zoom);}
  }
  if(layers.ground){
    ctx.strokeStyle='#e1d3af';ctx.lineWidth=1.5;
    for(const {rect:r} of d.houses)if(r)ctx.strokeRect(toX(r[0])+.5*zoom,toY(r[1])+.5*zoom,(r[2]-r[0])*zoom,(r[3]-r[1])*zoom);
    for(const s of d.stairs)ctx.strokeRect(toX(s.x-s.hw)+.5*zoom,toY(s.z0)+.5*zoom,2*s.hw*zoom,(s.z1-s.z0)*zoom);
  }
  if(layers.props)d.props.forEach((p,n)=>{
    const x=toX(p[1])+zoom/2,y=toY(p[2])+zoom/2;if(x< -30||y< -30||x>w+30||y>h+30)return;
    const r=Math.max(3,Math.min(18,zoom*.34*scale(p))),kind=kindOf(p);
    ctx.save();ctx.translate(x,y);ctx.rotate(rot(p)*Math.PI/180);ctx.fillStyle=kind==='tree'||kind==='bush'?'#274f39':kind==='rock'?'#646f6b':'#925e39';
    ctx.strokeStyle=selection.has(n)?'#fff38c':'#e1e5c680';ctx.lineWidth=selection.has(n)?3:1;ctx.beginPath();
    if(kind==='tree'||kind==='bush')ctx.arc(0,0,r,0,Math.PI*2);else ctx.rect(-r,-r,r*2,r*2);ctx.fill();ctx.stroke();
    const img=icons.get(p[0])?.previewImage;if(img?.naturalWidth)ctx.drawImage(img,-r,-r,r*2,r*2);
    ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(0,-r-3);ctx.lineTo(-2,-r);ctx.stroke();ctx.restore();
  });
  const labels=[];
  if(layers.spots)for(const [id,s] of Object.entries(d.spots)){
    const [x,z]=point(s),X=toX(x)+zoom/2,Y=toY(z)+zoom/2;
    if(s.area){const a=s.area;ctx.strokeStyle='#ffe080';ctx.strokeRect(toX(a[0])+zoom/2,toY(a[1])+zoom/2,(a[2]-a[0])*zoom,(a[3]-a[1])*zoom);}
    ctx.fillStyle='#fff2aa';ctx.fillRect(X-2.5,Y-2.5,5,5);
    if(zoom>=7&&X>=-8&&Y>=-8&&X<w+8&&Y<h+8){
      ctx.font='10px monospace';
      const width=ctx.measureText(id).width,left=Math.max(2,Math.min(w-width-3,X+5));
      let top=Math.min(h-3,Math.max(12,Y-4));
      while(labels.some(r=>left<r.left+r.width+3&&left+width+3>r.left&&Math.abs(top-r.top)<12))top+=12;
      labels.push({left,top,width});ctx.lineWidth=3;ctx.strokeStyle='#203029';ctx.strokeText(id,left,top);ctx.fillText(id,left,top);
    }
  }
  if(gesture?.type==='rect'){
    const [a,b]=gesture.start,[i,j]=gesture.last;ctx.strokeStyle='#fff4ad';ctx.lineWidth=2;ctx.strokeRect(xx(Math.min(a,i)),yy(Math.min(b,j)),(Math.abs(i-a)+1)*zoom,(Math.abs(j-b)+1)*zoom);
  }
}
new ResizeObserver(draw).observe(cv);
function fit(){if(!d)return;zoom=Math.max(1,Math.min(40,(cv.clientWidth-24)/d.ni,(cv.clientHeight-24)/d.nj));ox=(cv.clientWidth-d.ni*zoom)/2;oy=(cv.clientHeight-d.nj*zoom)/2;draw();}
function magnify(f,x=cv.clientWidth/2,y=cv.clientHeight/2){const next=Math.max(1,Math.min(80,zoom*f));ox=x-(x-ox)*next/zoom;oy=y-(y-oy)*next/zoom;zoom=next;draw();}
$('fit').onclick=fit;$('plus').onclick=()=>magnify(1.3);$('minus').onclick=()=>magnify(1/1.3);
function pos(e){const r=cv.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];}
function cell(px,py){return [Math.floor((px-ox)/zoom),Math.floor((py-oy)/zoom)];}
function valid(i,j){return d&&i>=0&&j>=0&&i<d.ni&&j<d.nj;}
cv.onwheel=e=>{e.preventDefault();magnify(e.deltaY<0?1.15:1/1.15,...pos(e));};
function add(item,i,j){if(!item||!valid(i,j))return;edit(()=>{d.props.push([item.model,i+d.x0,j+d.z0,0,item.defaults?.scale??1]);selection=new Set([d.props.length-1]);});}
cv.ondragover=e=>e.preventDefault();cv.ondrop=e=>{e.preventDefault();add(items.find(o=>o.id===e.dataTransfer.getData('text/plain')),...cell(...pos(e)));};
function stamp(i,j){
  const r=(size-1)/2;
  for(let y=j-r;y<=j+r;y++)for(let x=i-r;x<=i+r;x++){const k=y*d.ni+x;if(valid(x,y)&&!gesture.seen.has(k)){gesture.seen.add(k);apply(d,x,y,brush);}}
}
cv.oncontextmenu=e=>e.preventDefault();
cv.onpointerdown=e=>{
  if(!d||gesture)return;
  const [x,y]=pos(e),[i,j]=cell(x,y);cv.setPointerCapture(e.pointerId);
  if(mode==='pan'||e.button===1||e.button===2){gesture={type:'pan',x,y,ox,oy,pid:e.pointerId};return;}
  if(!valid(i,j))return;
  if(mode==='place'){add(model,i,j);return;}
  if(mode==='fill'){edit(()=>flood(d,i,j,brush));return;}
  gesture={type:mode,start:[i,j],last:[i,j],before:pack(),seen:new Set(),pid:e.pointerId};
  if(mode==='brush')stamp(i,j);
  if(mode==='select'){
    const wx=(x-ox)/zoom+d.x0-.5,wz=(y-oy)/zoom+d.z0-.5;
    let hit=-1,best=Math.max(.65,5/zoom);
    if(layers.props)d.props.forEach((p,k)=>{const dist=Math.hypot(p[1]-wx,p[2]-wz);if(dist<=best){hit=k;best=dist;}});
    if(hit<0)selection.clear();
    else if(e.shiftKey||$('multi').checked){if(selection.has(hit))selection.delete(hit);else selection.add(hit);}
    else if(!selection.has(hit))selection=new Set([hit]);
    gesture.original=[...selection].map(k=>[k,d.props[k][1],d.props[k][2]]);sync();
  }
  draw();
};
cv.onpointermove=e=>{
  const [x,y]=pos(e),[i,j]=cell(x,y);if(d)$('coords').textContent=(i+d.x0)+' m, '+(j+d.z0)+' m';
  if(!gesture||gesture.pid!==e.pointerId)return;
  if(gesture.type==='pan'){ox=gesture.ox+x-gesture.x;oy=gesture.oy+y-gesture.y;}
  else if(valid(i,j)){
    if(gesture.type==='brush'){const [a,b]=gesture.last,steps=Math.max(1,Math.abs(i-a),Math.abs(j-b));for(let t=1;t<=steps;t++)stamp(Math.round(a+(i-a)*t/steps),Math.round(b+(j-b)*t/steps));}
    if(gesture.type==='select'){const dx=i-gesture.start[0],dz=j-gesture.start[1];if(gesture.original.every(([,a,b])=>valid(Math.round(a+dx-d.x0),Math.round(b+dz-d.z0))))for(const [k,a,b] of gesture.original){d.props[k][1]=a+dx;d.props[k][2]=b+dz;}}
    gesture.last=[i,j];
  }
  draw();
};
cv.onpointerup=e=>{
  if(!gesture||gesture.pid!==e.pointerId)return;
  if(gesture.type==='rect'){const [a,b]=gesture.start,[i,j]=gesture.last;for(let y=Math.min(b,j);y<=Math.max(b,j);y++)for(let x=Math.min(a,i);x<=Math.max(a,i);x++)apply(d,x,y,brush);}
  if(gesture.before)remember(gesture.before);gesture=null;draw();
};
cv.onpointercancel=e=>{if(gesture?.pid===e.pointerId){if(gesture.before)[d,meta]=JSON.parse(gesture.before);gesture=null;sync();draw();}};
function transform(fn){edit(()=>{for(const k of selection){const p=d.props[k];setTransform(p,...fn(rot(p),scale(p)));}});}
$('turnL').onclick=()=>transform((r,s)=>[(r+345)%360,s]);$('turnR').onclick=()=>transform((r,s)=>[(r+15)%360,s]);
$('scale').onchange=()=>{const s=$('scale').valueAsNumber;if(Number.isFinite(s)&&s>=.1&&s<=10)transform(r=>[r,s]);else sync();};
$('del').onclick=()=>edit(()=>{d.props=d.props.filter((_,k)=>!selection.has(k));selection.clear();});
$('copy').onclick=()=>edit(()=>{
  const copies=[...selection].map(k=>structuredClone(d.props[k]));selection.clear();
  for(const p of copies){p[1]=Math.min(d.x0+d.ni-1,p[1]+1);d.props.push(p);selection.add(d.props.length-1);}
});
$('undo').onclick=()=>restore(history,future);$('redo').onclick=()=>restore(future,history);
window.addEventListener('keydown',e=>{
  if(busy||gesture||document.querySelector('dialog[open]')||['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return;
  if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();(e.key.toLowerCase()==='y'||e.shiftKey?$('redo'):$('undo')).click();}
  if(e.key==='Delete'&&selection.size)$('del').click();
});
function tab(light){
  $('objects').hidden=light;$('lighting').hidden=!light;
  $('objectsTab').setAttribute('aria-pressed',String(!light));$('lightTab').setAttribute('aria-pressed',String(light));
}
$('objectsTab').onclick=()=>tab(false);$('lightTab').onclick=()=>tab(true);
function light(section,key,value){meta.view3d??={};meta.view3d[section]??={};meta.view3d[section][key]=value;}
for(const [section,key,label,def,max] of lightDefs){
  const l=document.createElement('label'),s=document.createElement('input'),out=document.createElement('output');
  s.type='range';s.id=key;s.min=0;s.max=max;s.step=.01;s.value=def;out.id=key+'Val';
  s.oninput=()=>{out.textContent=Number(s.value).toFixed(2);};
  s.onchange=()=>edit(()=>light(section,key,Number(s.value)));l.append(label,out,s);$('sliders').append(l);
}
$('standard').onclick=()=>edit(()=>{for(const [section,key,,def] of lightDefs)light(section,key,def);});
$('inspect').onclick=()=>{if(!d)return;const notes=check(d);$('results').textContent=notes.length?notes.join('\n'):'사물 배치와 출구 연결 검사에서 문제가 발견되지 않았습니다.';$('report').showModal();};
function validatePaint(p){
  if(!p||!Number.isInteger(p.ni)||!Number.isInteger(p.nj)||!['high','wall','path','forest','plaza'].every(k=>Array.isArray(p[k])&&p[k].length===p.nj&&p[k].every(row=>Array.isArray(row)&&row.length===p.ni))||!Array.isArray(p.props)||!p.spots||!p.kinds)throw new Error('칠하기 파일 형식을 확인하세요. 기존 편집본은 유지했습니다.');
}
function activate(name,paint,map){
  id=name;d=paint.value;meta=map.value;paintSha=paint.sha;metaSha=map.sha;
  basePaint=paint.sha===null?'':JSON.stringify(d);baseMeta=JSON.stringify(meta);
  selection.clear();history=[];future=[];gesture=null;model=null;fit();sync();catalog();
}
async function readMap(source,name){
  const [paint,map]=await Promise.all([source.read(paintPath(name)),source.read(mapPath(name))]);validatePaint(paint.value);
  return [paint,map];
}
function modeLabel(){return repo instanceof MemoryRepository?'시험 모드':'GitHub 저장소';}
async function connect(source){
  const [list,lib]=await Promise.all([source.list(),source.read(libraryPath)]);
  if(!Array.isArray(lib.value?.items))throw new Error('사물 목록을 읽을 수 없습니다.');
  const first=list.includes('cabin_clearing')?'cabin_clearing':list[0];
  const opened=first?await readMap(source,first):null;
  repo=source;items=lib.value.items;icons.clear();thumbs.clear();
  for(const item of items){icons.set(item.model,item);icons.set(item.id,item);if(item.model)icons.set(item.model.split('/').pop().replace(/\.glb$/,''),item);}
  $('maps').replaceChildren(...list.map(n=>new Option(n,n)));
  if(first){$('maps').value=first;activate(first,...opened);}
  else{id='';d=null;meta=null;selection.clear();history=[];future=[];catalog();draw();}
  $('demo').setAttribute('aria-pressed',String(source instanceof MemoryRepository));
  status(modeLabel()+' · '+(first?'지도를 불러왔습니다.':'새 맵을 만들어 주세요.'));
}
$('demo').onclick=action(async()=>{if(!canLeave())return;await connect(new MemoryRepository());});
$('account').onclick=()=>{$('token').value='';$('auth').showModal();};
$('auth').addEventListener('close',action(async()=>{
  const token=$('token').value.trim();$('token').value='';
  if($('auth').returnValue==='forget'){
    if(!canLeave())return;
    localStorage.removeItem(tokenKey);location.reload();return;
  }
  if($('auth').returnValue!=='ok'||!canLeave())return;
  if(!token)throw new Error('토큰을 입력하세요.');
  await connect(new Repository(token));localStorage.setItem(tokenKey,token);
}));
$('load').onclick=action(async()=>{if(!repo||!canLeave())return;const name=$('maps').value;activate(name,...await readMap(repo,name));status(modeLabel()+' · 최신 파일을 불러왔습니다.');});
$('fresh').onclick=()=>{if(!repo){status('먼저 저장소 연결 또는 시험 모드를 선택하세요.');return;}$('newDialog').showModal();};
$('newDialog').addEventListener('close',action(async()=>{
  if($('newDialog').returnValue!=='ok'||!canLeave())return;
  const name=$('newName').value.trim(),w=$('width').valueAsNumber,h=$('height').valueAsNumber;
  if(!/^[a-z0-9][a-z0-9_-]*$/.test(name)||![w,h].every(v=>Number.isInteger(v)&&v>=2&&v<=256)) throw new Error('이름은 영문 소문자·숫자·밑줄·붙임표, 크기는 2~256 정수로 입력하세요.');
  const [paint,map]=await Promise.all([repo.read(paintPath(name)),repo.read(mapPath(name))]);
  if(paint.sha!==null)throw new Error('같은 이름의 지도가 이미 있습니다.');
  activate(name,{value:blank(w,h),sha:null},map);status('새 맵을 만들었습니다. 저장하면 목록에 추가됩니다.');
}));
$('save').onclick=action(async()=>{
  const changes=[];
  if(JSON.stringify(d)!==basePaint)changes.push({path:paintPath(id),value:d,sha:paintSha});
  if(meta&&JSON.stringify(meta)!==baseMeta)changes.push({path:mapPath(id),value:meta,sha:metaSha});
  if(!changes.length){status('저장할 변경이 없습니다.');return;}
  let completed=0;
  try{
    await saveChanges(repo,id,changes,(item,sha)=>{
      completed++;
      if(item.path===paintPath(id)){
        paintSha=sha;basePaint=JSON.stringify(d);
        if(![...$('maps').options].some(o=>o.value===id))$('maps').add(new Option(id,id));$('maps').value=id;
      }else{metaSha=sha;baseMeta=JSON.stringify(meta);}
    });
  }catch(e){throw new Error((completed?'칠하기 파일 저장 완료. 조명 파일 저장 실패. ':'')+e.message);}
  status(modeLabel()+' · '+id+' 저장 완료');
});
sync();draw();
if(localStorage.getItem(tokenKey))action(()=>connect(new Repository(localStorage.getItem(tokenKey))))();
