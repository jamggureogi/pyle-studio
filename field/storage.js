const directory = 'data/maps3d/fields';
export const paintPath = id => directory + '/' + id + '_paint.json';
export const mapPath = id => 'data/maps/' + id + '.json';
export const libraryPath = 'data/maps3d/object_library.json';
const api = 'https://api.github.com/repos/jamggureogi/pyle_claude/contents/';
const conflict = () => new Error('원격 파일이 바뀌었습니다. 현재 편집본은 유지했습니다. 불러오기로 최신본을 확인하세요.');
function encode(text) {
  const bytes = new TextEncoder().encode(text);
  let raw = '';
  for (let i=0; i<bytes.length; i+=8192) raw += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}
export class Repository {
  constructor(token) { this.token = token; }
  async request(path, options={}, optional=false) {
    const response = await fetch(api+path.split('/').map(encodeURIComponent).join('/')+(options.method?'':'?ref=main'), {
      cache:'no-store',credentials:'omit',redirect:'error',...options,
      headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+this.token,...options.headers}
    });
    if(optional && response.status===404) return null;
    if([409,422].includes(response.status)) throw conflict();
    if(!response.ok) throw new Error('GitHub 요청 실패 ('+response.status+'). 토큰 권한과 네트워크를 확인하세요.');
    return response.json();
  }
  async list() {
    return (await this.request(directory)).map(f=>f.name).filter(n=>n.endsWith('_paint.json')).map(n=>n.slice(0,-11)).sort();
  }
  async read(path) {
    const file = await this.request(path,{},true);
    if(!file) return {sha:null,value:null};
    const bytes=Uint8Array.from(atob(file.content),c=>c.charCodeAt(0));
    return {sha:file.sha,value:JSON.parse(new TextDecoder().decode(bytes))};
  }
  async thumbnail(path) {
    if(!/^assets\/[\w./-]+\.(png|webp|jpg|jpeg)$/i.test(path) || path.includes('..')) return '';
    const f=await this.request(path,{},true);
    return f?.content ? 'data:image/'+(path.endsWith('.webp')?'webp':path.endsWith('.png')?'png':'jpeg')+';base64,'+f.content.replace(/\s/g,'') : '';
  }
  async write(path,value,sha,id) {
    const body={branch:'main',message:'필드 편집기: '+id+' (사용자)',content:encode(JSON.stringify(value,null,1)+'\n')};
    if(sha) body.sha=sha;
    return (await this.request(path,{method:'PUT',body:JSON.stringify(body)})).content.sha;
  }
}
// 시험 모드는 읽기 전용 견본을 불러오며 변경 사항은 인스턴스 안에서만 유지한다.
export class MemoryRepository {
  constructor() { this.files=new Map(); this.version=0; }
  async list() {
    const names=['cabin_clearing','dream_lake','forest_path_1','forest_path_2','south_road_1','south_road_2'];
    for(const path of this.files.keys()) if(path.startsWith(directory+'/')) names.push(path.split('/').pop().slice(0,-11));
    return [...new Set(names)].sort();
  }
  async read(path) {
    if(!this.files.has(path)){
      let value=null;
      for(const url of ['../../'+path,'https://raw.githubusercontent.com/jamggureogi/pyle_claude/main/'+path]){
        const r=await fetch(url);
        if(r.ok){ try { value=await r.json(); break; } catch { continue; } }
        if(r.status!==404) throw new Error('견본을 읽지 못했습니다 ('+r.status+').');
      }
      this.files.set(path,{value,sha:value?'sample':null});
    }
    return structuredClone(this.files.get(path));
  }
  async thumbnail(path){ return /^assets\/[\w./-]+\.(png|webp|jpe?g)$/i.test(path)&&!path.includes('..')?'../../'+path:''; }
  async write(path,value,sha) {
    if((await this.read(path)).sha!==sha) throw conflict();
    const next=String(++this.version);
    this.files.set(path,{value:structuredClone(value),sha:next});
    return next;
  }
}
export async function saveChanges(repo,id,changes,onSaved) {
  for(const item of changes) if((await repo.read(item.path)).sha!==item.sha) throw conflict();
  for(const item of changes) {
    const sha=await repo.write(item.path,item.value,item.sha,id);
    onSaved(item,sha); // 두 번째 파일에서 충돌하면 첫 파일의 성공을 유지한다.
  }
}
