(function(){
"use strict";
const API="https://brastorno.consultoriarf.net",BASE="/brastorno/inventario/posicoes";
const $=id=>document.getElementById(id),pure=v=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const invite=new URLSearchParams(location.hash.slice(1)).get("acesso")||new URLSearchParams(location.search).get("acesso")||"";
let token=localStorage.getItem("brastorno_token"),key="",drafts={},rows=[],page=1,more=false,pending=false,busy=false,serial=0,timer,profile;
const say=(s,bad=false)=>{$("msg").textContent=pure(s);$("msg").className=bad?"error":s?"ok":""};
async function request(path,method="GET",body){
 const h={Accept:"application/json",Authorization:"Bearer "+token,"X-Inventario-Link":invite};
 if(body!==undefined)h["Content-Type"]="application/json";
 const r=await fetch(API+BASE+path,{method,headers:h,cache:"no-store",body:body===undefined?undefined:JSON.stringify(body)});
 const d=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(typeof d.detail==="string"?d.detail:Array.isArray(d.detail)?d.detail.map(x=>x.msg).join("; "):"Erro HTTP "+r.status);e.status=r.status;throw e}return d;
}
function store(next){try{localStorage.setItem(key,JSON.stringify(next));drafts=next;counts();return true}catch(e){say("Nao foi possivel salvar no cache. A alteracao nao foi registrada.",true);return false}}
function counts(){const n=Object.keys(drafts).length;$("summary").textContent=n+" alteracao(oes) pendente(s) neste celular";$("togglePending").textContent="Pendentes ("+n+")";$("send").disabled=busy||!n}
function node(tag,txt,cls){const n=document.createElement(tag);if(txt!==undefined)n.textContent=pure(txt);if(cls)n.className=cls;return n}
function render(){
 const list=$("results");list.replaceChildren();
 const visible=pending?Object.values(drafts):rows;
 if(!visible.length)list.append(node("div",pending?"Nenhuma alteracao pendente.":"Nenhum material encontrado.","card"));
 visible.forEach(p=>{
  const id=String(p.cod_produto),d=drafts[id],card=node("article",undefined,"card"+(d?" pending":""));
  card.append(node("div",p.codigo_interno||"#"+id,"code"),node("h2",p.produto));
  const original=d?d.local_anterior:String(p.localizacao_estoque??"");
  const originalU=d?d.u_local_anterior:String(p.u_localizacao??"");
  const state=node("small",d?(d.revisar?"Rascunho anterior: confirme a localizacao unica":"Salvo no celular"):"Sem alteracao");
  const undo=node("button","Desfazer alteracao");undo.type="button";undo.disabled=busy;undo.hidden=!d;
  const label=node("label","Localizacao");label.htmlFor="upos_"+id;
  const field=node("input");field.id=label.htmlFor;field.maxLength=255;field.autocomplete="off";field.autocapitalize="characters";field.value=d?d.u_local_novo:originalU;field.disabled=busy;
  const review=node("button","Confirmar localizacao nos dois campos");review.type="button";review.hidden=!(d&&d.revisar);review.disabled=busy;
  function save(){
   const val=field.value.trim(),next={...drafts};
   if(val===original&&val===originalU){delete next[id]}
   else{next[id]={cod_produto:p.cod_produto,codigo_interno:p.codigo_interno,produto:p.produto,local_anterior:original,local_novo:val,u_local_anterior:originalU,u_local_novo:val}}
   if(store(next)){state.textContent=next[id]?"Salvo no celular":"Sem alteracao";card.classList.toggle("pending",!!next[id]);undo.hidden=!next[id];review.hidden=true}
   else{const previous=drafts[id];field.value=previous?previous.u_local_novo:originalU}
  }
  field.addEventListener("input",save);review.onclick=save;
  undo.onclick=()=>{const next={...drafts};delete next[id];if(store(next)){if(pending)render();else{field.value=originalU;state.textContent="Sem alteracao";undo.hidden=true;review.hidden=true;card.classList.remove("pending")}}};
  card.append(label,field,state,review,undo);
  list.append(card);
 });
 $("pages").hidden=pending;$("page").textContent="Pagina "+page;$("previous").disabled=page<=1||busy;$("next").disabled=!more||busy;
}
async function load(){
 if(!profile||pending)return;
 const seq=++serial,q=$("search").value.trim(),p=page;
 try{const d=await request("/itens?busca="+encodeURIComponent(q)+"&pagina="+p);if(seq!==serial||pending)return;rows=d.itens;more=d.tem_mais;render();say("")}
 catch(e){if(seq!==serial)return;say(e.status===401||e.status===403?"Acesso indisponivel: "+e.message:"Sem conexao ou erro de consulta. Os rascunhos continuam no celular. "+e.message,true);if(e.status===401||e.status===403){$("send").disabled=true}}
}
async function start(){
 if(!invite){say("Link invalido. Solicite um link ao gestor.",true);return}
 if(!token){$("login").hidden=false;return}
 try{
  profile=await request("/perfil");if(profile.versao_posicoes!==2)throw Error("Atualize a API de posicoes para a versao 2 antes de editar.");key="brastorno_posicoes_v1:"+encodeURIComponent(profile.usuario)+":"+profile.cod_empresa;
  try{drafts=JSON.parse(localStorage.getItem(key)||"{}")||{};Object.values(drafts).forEach(d=>{if(d.u_local_anterior===undefined)d.u_local_anterior=String(d.u_localizacao??"");if(d.u_local_novo===undefined)d.u_local_novo=d.u_local_anterior;if(d.local_novo!==d.u_local_novo){d.revisar=true;d.local_novo=d.u_local_novo=d.u_local_novo!==d.u_local_anterior?d.u_local_novo:d.local_novo}})}catch(e){say("Cache invalido. Nao envie antes de verificar os dados.",true);return}
  $("login").hidden=true;$("work").hidden=false;$("footer").hidden=false;
  $("who").textContent=pure(profile.usuario)+" | Empresa "+profile.cod_empresa;counts();await load();
 }catch(e){say(e.message,true);if(e.status===401){token=null;$("login").hidden=false}else if(e.status===403){$("login").hidden=false}}
}
$("loginForm").onsubmit=async e=>{
 e.preventDefault();$("enter").disabled=true;
 try{
  const r=await fetch(API+"/producao/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({usuario:$("user").value.trim().toUpperCase(),senha:$("password").value})});
  const d=await r.json();if(!r.ok||!d.access_token)throw Error(typeof d.detail==="string"?d.detail:"Login invalido");
  token=d.access_token;localStorage.setItem("brastorno_token",token);localStorage.setItem("brastorno_usuario_nome",d.usuario);$("password").value="";await start();
 }catch(err){say(err.message,true)}finally{$("enter").disabled=false}
};
$("eye").onclick=()=>{const p=$("password");p.type=p.type==="password"?"text":"password";$("eye").textContent=p.type==="password"?"Mostrar":"Ocultar"};
$("logout").onclick=()=>{localStorage.removeItem("brastorno_token");localStorage.removeItem("brastorno_usuario_nome");location.reload()};
$("search").oninput=()=>{if(busy)return;pending=false;$("togglePending").setAttribute("aria-pressed","false");page=1;clearTimeout(timer);timer=setTimeout(load,300)};
$("refresh").onclick=()=>{if(!busy)load()};
$("togglePending").onclick=()=>{if(busy)return;pending=!pending;++serial;$("togglePending").setAttribute("aria-pressed",String(pending));render();if(!pending)load()};
$("previous").onclick=()=>{if(page>1&&!busy){page--;load()}};
$("next").onclick=()=>{if(more&&!busy){page++;load()}};
$("send").onclick=async()=>{
 if(busy)return;document.activeElement.blur();const all=Object.values(drafts);if(!all.length)return;
 if(all.some(x=>x.revisar)){pending=true;++serial;$("togglePending").setAttribute("aria-pressed","true");render();say("Confirme os rascunhos anteriores antes de enviar.",true);return}
 if(!confirm("Enviar "+all.length+" alteracao(oes) diretamente ao CPS?"+(all.some(x=>(x.local_anterior!==x.local_novo&&!x.local_novo)||(x.u_local_anterior!==x.u_local_novo&&!x.u_local_novo))?" Existem posicoes que serao apagadas.":"")))return;
 busy=true;++serial;counts();render();$("search").disabled=true;
 let sent=0;
 try{
  for(let i=0;i<all.length;i+=200){
   const batch=all.slice(i,i+200);
   const r=await request("/enviar","POST",{itens:batch.map(({cod_produto,local_anterior,local_novo,u_local_anterior,u_local_novo})=>({cod_produto,local_anterior,local_novo,u_local_anterior,u_local_novo}))});
   const next={...drafts};batch.forEach(x=>delete next[String(x.cod_produto)]);
   sent+=r.confirmados;if(!store(next))throw Error("CPS confirmou o lote, mas o cache nao foi limpo. Reenvio e seguro.");
  }
  say(sent+" posicao(oes) confirmada(s) no CPS.");pending=false;$("togglePending").setAttribute("aria-pressed","false");
 }catch(e){say((sent?sent+" ja confirmadas. ":"")+e.message+" As pendencias nao confirmadas permanecem no celular.",true)}
 finally{busy=false;$("search").disabled=false;counts();render();if(!pending){const msg=$("msg").textContent,cls=$("msg").className;await load();if(msg){$("msg").textContent=msg;$("msg").className=cls}}}
};
start();
})();