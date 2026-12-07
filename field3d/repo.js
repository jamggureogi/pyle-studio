"use strict";
(() => {
  const repo = "https://api.github.com/repos/jamggureogi/pyle_claude";
  const fields = "data/maps3d/fields";
  const catalog = "tools/field_editor3d/catalog.json";
  const $ = id => document.getElementById(id);
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const engine = new Engine({executable:"field", canvas:$("canvas"), canvasResizePolicy:2,
    focusCanvas:true, persistentPaths:["/userfs"], onExit:() => notice("편집실을 종료했습니다.")});
  let auth="", revision="", running=false, receive, pendingSave, next=0;
  const jobs=new Map(), resident=new Set(), pending=new Map();
  const urlPath = path => path.split("/").map(encodeURIComponent).join("/");
  const notice = msg => { $("status").textContent=msg; };
  const assetPaths = ["CX-671/tex_grass","CX-955/dirt_path_v2","CX-987/tex_floor_cobble","CX-986/tex_wall_cut_stone","CX-677/tex_cliff_face","CX-677/tex_mossy_bank","CX-677/tex_wet_sand","CX-986/tex_wall_fieldstone"].map(x=>"assets/_inbox/codex/"+x+".png");
  const db = new Promise((resolve,reject)=>{
    const request=indexedDB.open("pyle-field3d-assets",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("files");
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  async function cache(mode, key, value) {
    const database=await db;
    return new Promise((resolve,reject)=>{
      const tx=database.transaction("files",mode);
      const store=tx.objectStore("files");
      const req=mode==="readonly"?store.get(key):store.put(value,key);
      tx.oncomplete=()=>resolve(req.result);
      tx.onerror=()=>reject(tx.error);
    });
  }
  async function api(path,options={},raw=false) {
    const res=await fetch(repo+path,{...options,cache:"no-store",headers:{
      Accept:raw?"application/vnd.github.raw+json":"application/vnd.github+json",
      Authorization:"Bearer "+auth,...(options.headers||{})}});
    if(!res.ok){
      const err=new Error([409,422].includes(res.status)?"원격 파일이 바뀌었습니다. 다시 열어 변경 내용을 확인하세요.":"저장소 요청 실패 ("+res.status+")");
      err.status=res.status; throw err;
    }
    return raw?res.arrayBuffer():res.json();
  }
  const contents=(path,ref,raw=false)=>api("/contents/"+urlPath(path)+"?ref="+encodeURIComponent(ref),{},raw);
  function validPath(p){
    return typeof p==="string" && !p.split("/").some(s=>!s||s==="."||s==="..") &&
      (p.startsWith("assets/")||p.startsWith("tools/field_editor3d/cards/")||p===catalog||/^data\/maps\/[\w-]+\.json$/.test(p));
  }
  async function load(path) {
    if(!validPath(path))throw Error("허용되지 않은 자료 경로입니다.");
    if(resident.has(path))return;
    if(pending.has(path))return pending.get(path);
    const task=(async()=>{
      const key=revision+"/"+path;
      let bytes=await cache("readonly",key).catch(()=>null);
      if(!bytes){
        bytes=await contents(path,revision,true);
        try {await cache("readwrite",key,bytes);}catch{/* available for this session */}
      }
      if(running)engine.copyToFS("/repo/"+path,new Uint8Array(bytes));
      else await engine.preloadFile(bytes,"/repo/"+path);
      resident.add(path);
      return bytes;
    })();
    pending.set(path,task);
    try{return await task;}finally{pending.delete(path);}
  }
  async function many(paths,optional=false,progress=()=>{}){
    const list=[...new Set(paths)];
    const total=list.length; let done=0;
    progress(done,total);
    await Promise.all(Array.from({length:Math.min(4,list.length)},async()=>{
      while(list.length){
        const path=list.shift();
        try{await load(path);}catch(e){if(!optional||e.status!==404)throw Error(path+" · "+e.message);}
        progress(++done,total);
      }
    }));
  }
  function close(id){$(id).close();$("canvas").focus();}
  for(const b of document.querySelectorAll("[data-close]"))b.onclick=()=>close(b.dataset.close);
  async function openMaps(){
    $("openStatus").textContent="목록을 읽는 중…";
    $("files").showModal();
    try{
      const entries=await contents(fields,"main");
      $("mapList").replaceChildren(...entries.filter(f=>f.name.endsWith("_paint.json")).map(f=>{
        const id=f.name.slice(0,-11);return new Option(id,id);
      }));
      $("openStatus").textContent="";
    }catch(e){$("openStatus").textContent=e.message;}
  }
  $("open").onclick=async()=>{
    const id=$("mapList").value;
    if(!id)return;
    $("open").disabled=true;
    try{
      $("openStatus").textContent="칠하기 파일을 읽는 중…";
      const path=fields+"/"+id+"_paint.json";
      // Read metadata and body from the same immutable revision.
      const commit=await api("/commits/main");
      const meta=await contents(path,commit.sha);
      const bytes=await contents(path,commit.sha,true);
      try{await load("data/maps/"+id+".json");}catch(e){if(e.status!==404)throw e;}
      close("files");
      receive("open",id,meta.sha,decoder.decode(bytes));
    }catch(e){$("openStatus").textContent=e.message;}finally{$("open").disabled=false;}
  };
  function saveMap(id,sha,body,summary){
    pendingSave={id,sha,body};$("mapId").value=id;$("summary").textContent=summary;
    $("saveStatus").textContent="";$("save").showModal();
  }
  $("commit").onclick=async()=>{
    const id=$("mapId").value.trim();
    if(!/^[\p{L}\p{N}_-]{1,80}$/u.test(id)){ $("saveStatus").textContent="이름에는 글자·숫자·밑줄·붙임표를 쓰세요.";return; }
    $("commit").disabled=true;
    try{
      const {id:original,sha,body}=pendingSave;
      const path=fields+"/"+id+"_paint.json";
      let live=null;
      try {live=await contents(path,"main");}catch(e){if(e.status!==404)throw e;}
      const expected=id===original?sha:"";
      if((live?.sha||"")!==expected)throw Error("원격 파일이 바뀌었거나 같은 이름이 있습니다. 다시 열거나 다른 이름으로 저장하세요.");
      const bytes=encoder.encode(body);let encoded="";
      for(let i=0;i<bytes.length;i+=8192)encoded+=String.fromCharCode(...bytes.subarray(i,i+8192));
      const result=await api("/contents/"+urlPath(path),{method:"PUT",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({message:"필드 편집기: "+id+" (사용자)",branch:"main",content:btoa(encoded),...(expected?{sha:expected}:{})})});
      close("save");receive("saved",result.content.sha,id,body);
    }catch(e){$("saveStatus").textContent=e.message;}finally{$("commit").disabled=false;}
  };
  window.fieldRepo={
    revision:()=>revision,
    ready(cb){receive=cb;notice("");},
    fetchFiles(json){const id=++next;jobs.set(id,null);many(JSON.parse(json)).then(()=>jobs.set(id,""),e=>jobs.set(id,e.message));return id;},
    jobState(id){return jobs.get(id)===null?"pending":"done";},
    finish(id){const msg=jobs.get(id);jobs.delete(id);return msg;},openMaps,saveMap
  };
  $("login").onsubmit=async ev=>{
    ev.preventDefault();auth=$("token").value.trim();$("token").value="";
    const b=ev.target.querySelector("button");b.disabled=true;
    try{
      $("loginStatus").textContent="저장소 확인 중…";revision=(await api("/commits/main")).sha;
      const bytes=await load(catalog)||await cache("readonly",revision+"/"+catalog);
      const items=JSON.parse(decoder.decode(bytes)).items;
      $("loginStatus").textContent="땅 무늬와 사물 견본을 준비하는 중…";
      const failed=[];
      const terrainProgress=(n,m)=>$("loginStatus").textContent="땅 무늬 불러오는 중 "+n+"/"+m;
      let count=0;
      for(const path of assetPaths){
        terrainProgress(count,assetPaths.length);
        try{await load(path);}catch{failed.push(path);}
        count++;
      }
      await many(items.map(i=>i.thumb).filter(Boolean),true,(n,m)=>$("loginStatus").textContent="사물 견본 불러오는 중 "+n+"/"+m);
      await engine.startGame({onProgress:(done,total)=>notice(total?"편집실 "+Math.round(100*done/total)+"%":"편집실 실행 중…")});
      running=true;close("connect");
      if(failed.length){
        $("failed").textContent="단색 땅으로 열었습니다. 불러오지 못한 무늬 · "+failed.map(p=>p.split("/").pop()).join(", ");
        $("retryDialog").showModal();
      }
    }catch(e){b.textContent="다시 시도";$("loginStatus").textContent=e.message;notice("");}finally{b.disabled=false;}
  };
  $("connect").addEventListener("cancel",ev=>ev.preventDefault());
  $("retry").onclick=async()=>{try{await many(assetPaths);receive("textures");close("retryDialog");}catch(e){$("failed").textContent=e.message;}};
  $("connect").showModal();
})();
