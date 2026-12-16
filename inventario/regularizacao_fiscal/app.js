"use strict";
const $=id=>document.getElementById(id),apiBase="https://brastorno.consultoriarf.net",token=localStorage.getItem("brastorno_token"),pure=v=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"");
let dados=[],busy=false;
async function api(path){const r=await fetch(apiBase+path,{headers:{Authorization:"Bearer "+token},cache:"no-store"});if(r.status===401){location.replace("../../login.html");throw Error("Sessao expirada.");}if(!r.ok)throw Error("Falha HTTP "+r.status+" na consulta do inventario.");return r.json()}
const numeric=v=>v===null||v===undefined||v===""?null:Number(v),fmt=v=>v===null||!Number.isFinite(v)?"-":v.toLocaleString("pt-BR",{maximumFractionDigits:6}),money=v=>v===null||!Number.isFinite(v)?"-":v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
function dateIso(s){const v=String(s||"");if(/^\d{4}-\d{2}-\d{2}/.test(v))return v.slice(0,10);const m=v.match(/^(\d{2})\/(\d{2})\/(\d{4})/);return m?m[3]+"-"+m[2]+"-"+m[1]:""}
function make(r){const i=(r.payload?.itens||[])[0]||{},saldo=numeric(i.estoque_esperado),qtd=numeric(i.qtde_inventariada),custo=numeric(r.preco_custo),dif=saldo!==null&&qtd!==null&&Number.isFinite(saldo)&&Number.isFinite(qtd)?Math.round((qtd-saldo)*1e6)/1e6:null;
 const op=dif===null||custo===null||!Number.isFinite(custo)||custo<0?"PENDENCIA":dif>0?"ENTRADA":dif<0?"SAIDA":"SEM AJUSTE";
 return {id:r.id,data:r.criada_em,iso:dateIso(r.criada_em),codigo:r.codigo_interno||i.codigo_interno||"",produto:r.produto||"",op,saldo,qtd,dif,custo,impacto:op==="PENDENCIA"?null:Math.round(dif*custo*100)/100}
}
function render(){
 const f=pure($("filtro").value).toLowerCase(),op=$("operacao").value;
 const rows=dados.filter(r=>(!op||r.op===op)&&(!f||pure(r.codigo+" "+r.produto).toLowerCase().includes(f)));
 $("resumo").textContent=rows.length+" registro(s) aplicado(s) no recorte. Valores estimados.";
 const tbody=$("linhas");tbody.replaceChildren();
 for(const r of rows){const tr=tbody.insertRow();for(const v of [r.data,r.codigo,r.produto,r.op,fmt(r.saldo),fmt(r.qtd),fmt(r.dif),money(r.custo),money(r.impacto)]){const c=tr.insertCell();c.textContent=pure(v)}tr.cells[3].className=r.op==="ENTRADA"?"positive":r.op==="SAIDA"?"negative":""}
 const e=dados.filter(r=>r.op==="ENTRADA"),s=dados.filter(r=>r.op==="SAIDA"),p=dados.filter(r=>r.op==="PENDENCIA"),z=dados.filter(r=>r.op==="SEM AJUSTE"),sum=a=>a.reduce((x,r)=>x+r.impacto,0);
 const metrics=[["Entradas",e.length,"ENTRADA"],["Saidas",s.length,"SAIDA"],["Valor entradas",money(sum(e)),"ENTRADA"],["Valor saidas",money(-sum(s)),"SAIDA"],["Impacto liquido",money(sum(e)+sum(s)),""],["NFs estimadas (entrada)",Math.ceil(e.length/100),"ENTRADA"],["NFs estimadas (saida)",Math.ceil(s.length/100),"SAIDA"],["Sem diferenca",z.length,"SEM AJUSTE"],["Pendencias",p.length,"PENDENCIA"]];
 $("kpis").replaceChildren();for(const [label,v,o] of metrics){const btn=document.createElement("button");btn.className="metric"+(op&&op===o?" active":"");const a=document.createElement("small"),b=document.createElement("b");a.textContent=label;b.textContent=v;btn.append(a,b);btn.onclick=()=>{$("operacao").value=o;render()};$("kpis").append(btn)}
}
async function carregar(){
 if(busy)return;busy=true;$("buscar").disabled=true;$("empresa").disabled=true;$("inicio").disabled=true;$("fim").disabled=true;dados=[];render();
 const emp=$("empresa").value,ini=$("inicio").value,fim=$("fim").value;
 try{if(ini&&fim&&ini>fim)throw Error("Periodo invalido.");const rows=[],seen=new Set();let pg=1;
 while(true){$("msg").textContent="Consultando pagina "+pg+"...";const d=await api("/brastorno/inventario/analise-conferencia?cod_empresa="+emp+"&status=APLICADA&pagina="+pg+"&limite=250&desvio_op=todos&ordem=data&direcao=asc");
 if(!Array.isArray(d.contagens)||typeof d.tem_mais!=="boolean")throw Error("Formato da API de conferencia nao confirmado.");
 for(const r of d.contagens){if(r.status!=="APLICADA")continue;if(r.id==null)throw Error("Contagem aplicada sem identificador.");const id=String(r.id);if(seen.has(id))continue;seen.add(id);const row=make(r);if((ini||fim)&&!row.iso)throw Error("Data da contagem nao reconhecida.");if((ini&&row.iso<ini)||(fim&&row.iso>fim))continue;rows.push(row)}
 if(!d.tem_mais)break;if(pg++>=250)throw Error("Recorte muito amplo.");}
 dados=rows;render();$("msg").textContent="Previa atualizada. Geracao fiscal permanece bloqueada ate conciliacao dos ajustes reais.";
 }catch(e){dados=[];render();$("msg").textContent=pure(e.message)}finally{busy=false;["buscar","empresa","inicio","fim"].forEach(x=>$(x).disabled=false)}
}
$("buscar").onclick=carregar;$("empresa").onchange=carregar;$("operacao").onchange=render;$("filtro").oninput=render;
(async()=>{try{if(!token){location.replace("../../login.html");return;}const p=await api("/brastorno/inventario/perfil");if(!p.inventario_gestor)throw Error("Acesso exclusivo de gestor de inventario.");for(let n=1;n<=6;n++)$("empresa").add(new Option("Empresa "+n,n));$("empresa").value=localStorage.getItem("br_invent_empresa")||"1";$("app").hidden=false;await carregar()}catch(e){$("fatal").hidden=false;$("fatal").textContent=pure(e.message)}})();
