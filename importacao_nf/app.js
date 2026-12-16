"use strict";
const $=id=>document.getElementById(id), token=localStorage.getItem("brastorno_token");
const base="https://brastorno.consultoriarf.net/brastorno/importacao_nf";
const money=v=>Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const pure=v=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"");
let notas=[],nota=null,linhas=[],validacao=null,busy=false,fiscal=null,loteFiscal=null;
function message(t,kind=""){ $("msg").textContent=pure(t);$("msg").className="status "+kind; }
function sync(){ $("gravar").disabled=busy||!nota||!validacao?.revisao||!$("fechado").checked; for(const id of ["carregar","adicionar","limpar","arquivo"])$(id).disabled=busy||!!loteFiscal; $("manualExcel").hidden=!!loteFiscal; $("loteOrigem").hidden=!loteFiscal; $("desabilitarEstoque").disabled=busy||!nota||!fiscal?.pode_desabilitar||!$("confirmarEstoque").checked||$("operacaoFiscal").value!==fiscal.operacao; }
async function api(path,options={}){
 const headers={Authorization:"Bearer "+token,...options.headers};
 const r=await fetch(base+path,{...options,headers,cache:"no-store"});
 if(r.status===401){location.replace("../login.html");throw Error("Sessao expirada.");}
 if(!r.ok){let d;try{d=(await r.json()).detail}catch{}throw Error(typeof d==="string"?d:"Falha HTTP "+r.status);}
 return r;
}
async function post(path,data){return (await api(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)})).json();}
async function run(fn){
 if(busy)return;busy=true;document.body.dataset.busy="1";sync();
 const controls=[...$("app").querySelectorAll("input,select,button")].filter(x=>x.id!=="gravar");
 const previous=controls.map(x=>x.disabled);controls.forEach(x=>x.disabled=true);
 try{await fn()}catch(e){message(e.message,"err")}finally{controls.forEach((x,i)=>x.disabled=previous[i]);busy=false;delete document.body.dataset.busy;sync()}
}
function td(tr,val,cls=""){const d=tr.insertCell();d.textContent=pure(val);d.className=cls;return d}
function key(n){return {cod_empresa:n.cod_empresa,modelo:n.modelo,serie:n.serie,sub_serie:n.sub_serie,numero:n.numero}}
function invalidar(){validacao=null;$("fechado").checked=false;metrics();sync()}
function metrics(){
 $("m1").textContent=linhas.length;$("m2").textContent=validacao?.validos??0;$("m3").textContent=linhas.length-(validacao?.validos??0);$("m4").textContent=money(validacao?.total??0);
}
function render(){
 const body=$("previa");body.replaceChildren();
 const f=pure($("filtro").value).toLowerCase();
 linhas.forEach((l,i)=>{
  const v=validacao?.itens[i]||{};
  if(f&&!pure([l.codigo_interno,v.produto,v.ncm,v.erro,v.aviso].join(" ")).toLowerCase().includes(f))return;
  const tr=body.insertRow();td(tr,i+1);
  const edit=(field,cls="")=>{if(loteFiscal){td(tr,l[field],cls);return}const cell=tr.insertCell(),inp=document.createElement("input");inp.value=l[field];inp.className=cls;inp.setAttribute("aria-label",field+" linha "+(i+1));inp.addEventListener("input",()=>{l[field]=inp.value;invalidar();for(const d of body.querySelectorAll("[data-status]"))d.textContent="Validar novamente";for(const d of body.querySelectorAll("[data-derived]"))d.textContent="";});cell.append(inp)};
  edit("codigo_interno","code");td(tr,v.produto||"","desc").dataset.derived="1";td(tr,v.unidade||"").dataset.derived="1";td(tr,v.ncm||"").dataset.derived="1";
  edit("quantidade");edit("valor_unitario");td(tr,v.total===undefined?"":money(v.total),"num").dataset.derived="1";
  const st=td(tr,v.erro||v.aviso||(validacao?"OK":"A validar"),v.erro?"error":v.aviso?"warn":"");st.dataset.status="1";
  const ac=tr.insertCell();if(!loteFiscal){const b=document.createElement("button");b.textContent="Remover";b.onclick=()=>{linhas.splice(i,1);invalidar();render()};ac.append(b)}
 });metrics();sync()
}
function renderExistentes(items){
 $("existingCount").textContent=items.length; $("vagas").textContent=Math.max(0,100-items.length)+" de 100 vagas disponiveis";$("existing").replaceChildren();
 for(const i of items){const tr=$("existing").insertRow();td(tr,i.aut_);td(tr,i.codigo);td(tr,i.produto,"desc");td(tr,i.qtde,"num");td(tr,money(i.vl_unitario),"num");td(tr,money(i.vl_total),"num")}
}
async function listar(){
 if(loteFiscal)linhas=[];loteFiscal=null;nota=null;limparFiscal();invalidar();render();renderExistentes([]);$("nfinfo").textContent="";$("historico").replaceChildren();
 const empresa=$("empresa").value,numero=$("numero").value||0;
 const d=await (await api("/notas?cod_empresa="+encodeURIComponent(empresa)+"&numero="+encodeURIComponent(numero))).json();
 notas=d.notas;$("notas").replaceChildren(new Option("Selecione", ""));
 notas.forEach((n,i)=>$("notas").add(new Option(pure(n.numero+" | "+n.modelo+"/"+n.serie+"/"+n.sub_serie+" | "+(n.razao_social||n.cliente||("PN "+(n.cod_cliente||n.cod_fornecedor)))+" | "+String(n.dt_emissao||"").slice(0,10)),String(i))));
 message(notas.length+" nota(s) encontrada(s).");
}
async function selecionar(){
 if(loteFiscal)linhas=[];loteFiscal=null;nota=null;limparFiscal();invalidar();render();renderExistentes([]);$("nfinfo").textContent="";$("historico").replaceChildren();
 if($("notas").value==="")return;
 const n=key(notas[Number($("notas").value)]);
 const d=await post("/detalhe",n);nota=n;
 $("nfinfo").textContent=pure("NF "+n.numero+" | Empresa "+n.cod_empresa+" | "+(d.nota.razao_social||d.nota.cliente||"PN "+(d.nota.cod_cliente||d.nota.cod_fornecedor))+" | Total atual CPS: "+money(d.nota.vl_total_nf));
 renderExistentes(d.existentes);loteFiscal=d.lote_fiscal||null;
 if(loteFiscal){
  linhas=[];$("arquivo").value="";$("filtro").value="";
  $("loteOrigem").textContent=pure("LOTE "+loteFiscal.id.slice(0,8)+" | "+loteFiscal.operacao+" | "+loteFiscal.qtde_itens+" itens | "+money(loteFiscal.valor_total)+" | "+(loteFiscal.ja_importado?"Itens ja gravados; confira o espelho fiscal.":loteFiscal.nf_com_itens?"NF contem itens divergentes; revise no CPS.":"Itens carregados diretamente do inventario."));
  invalidar();render();
  if(!loteFiscal.nf_com_itens){linhas=loteFiscal.itens.map(x=>({...x}));render();await validar()}
  else {message(loteFiscal.ja_importado?"Lote ja importado. Consulte o espelho fiscal.":"NF contem itens divergentes do lote. Corrija no CPS.",loteFiscal.ja_importado?"ok":"err")}
 }else{message("Nota selecionada.")}
 await historico();
}
async function historico(){
 if(!nota)return;const d=await post("/historico",nota);$("historico").replaceChildren();
 for(const i of d.historico){const tr=$("historico").insertRow();td(tr,new Date(i.criado_em).toLocaleString("pt-BR"));td(tr,i.usuario);td(tr,i.qtde_itens);td(tr,money(i.valor_total));td(tr,i.aut_inicio);td(tr,i.aut_fim)}
}
async function validar(){
 if(!nota||!linhas.length)throw Error("Selecione a NF e informe os itens.");
 invalidar();
 validacao=await post("/validar",{nota,itens:linhas});render();renderExistentes(validacao.existentes);
 message(validacao.validos===linhas.length?(loteFiscal?"Itens do lote carregados e validados. Confirme a janela exclusiva e grave no CPS.":"Previa validada. Confira os dados e a janela exclusiva do CPS.") :"Corrija as linhas com erro e valide novamente.",validacao.validos===linhas.length?"ok":"err")
}
$("sair").onclick=()=>{localStorage.removeItem("brastorno_token");localStorage.removeItem("brastorno_usuario_nome");location.replace("../login.html")};
$("buscar").onclick=()=>run(listar);$("empresa").onchange=()=>run(listar);$("notas").onchange=()=>run(selecionar);$("hist").onclick=()=>run(historico);
$("modelo").onclick=()=>run(async()=>{const r=await api("/modelo");const u=URL.createObjectURL(await r.blob());const a=document.createElement("a");a.href=u;a.download="modelo_importacao_nf.xlsx";a.click();setTimeout(()=>URL.revokeObjectURL(u),5000)});
$("carregar").onclick=()=>run(async()=>{const f=$("arquivo").files[0];if(!f||!f.name.toLowerCase().endsWith(".xlsx"))throw Error("Selecione um arquivo XLSX.");if(f.size>2000000)throw Error("Limite de 2 MB.");if(linhas.length&&!confirm("Substituir a previa atual?"))return;const novas=(await (await api("/excel",{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:f})).json()).itens;if(novas.length>100)throw Error("Maximo de 100 itens por NF.");linhas=novas;invalidar();render();if(nota)await validar();else message("Planilha carregada. Selecione a NF e valide.");});
$("adicionar").onclick=()=>{if(linhas.length>=100){message("Maximo de 100 itens por NF.","err");return}linhas.push({codigo_interno:"",quantidade:"1",valor_unitario:"0"});invalidar();render()};
$("limpar").onclick=()=>{if(linhas.length&&!confirm("Limpar a previa?"))return;linhas=[];$("arquivo").value="";invalidar();render()};
$("filtro").oninput=render;$("fechado").onchange=sync;$("validar").onclick=()=>run(validar);
$("gravar").onclick=()=>run(async()=>{if(!nota||!validacao?.revisao||!$("fechado").checked)throw Error("Valide e confirme antes de gravar.");if(!confirm("Incluir "+linhas.length+" itens na NF "+nota.numero+" ("+money(validacao.total)+")?"))return;
 const body={nota,itens:linhas,revisao:validacao.revisao,cps_fechado:true};
 try{const d=await post("/gravar",body);limparFiscal();linhas=[];invalidar();render();$("arquivo").value="";message(d.mensagem,"ok");try{const atual=await post("/detalhe",nota);renderExistentes(atual.existentes);if(atual.lote_fiscal){loteFiscal=atual.lote_fiscal;$("loteOrigem").textContent="Lote "+loteFiscal.id.slice(0,8)+" | "+loteFiscal.operacao+" | Itens gravados. Aplique a mascara no CPS e consulte o espelho."}await historico()}catch(e){message(d.mensagem+" Atualize a consulta manualmente.","ok")}}
 catch(e){invalidar();render();throw e}
});

function limparFiscal(){
 fiscal=null;$("confirmarEstoque").checked=false;$("operacaoFiscal").value="";
 $("espelhoItens").replaceChildren();$("fiscalKpis").replaceChildren();$("fiscalAviso").textContent="";sync();
}
function mostrarFiscal(d){
 fiscal=d;$("confirmarEstoque").checked=false; $("operacaoFiscal").value=["ENTRADA","SAIDA"].includes(d.operacao)?d.operacao:"";
 $("fiscalAviso").textContent=pure((d.estoque_bloqueado?"TP_MOVIMENTO_DEPOSITO = 0 em todos os itens; estoque nao movimentado. ":"")+(d.alertas||[]).join(" | ")+" Financeiro: ainda nao validado.");
 const n=d.nota, moneyOrDash=v=>v==null?"-":money(v);
 $("fiscalKpis").replaceChildren();
 const kpis=[["NF",n.numero],["Operacao (CFOP)",d.operacao],["Itens",d.itens.length],["Produtos",moneyOrDash(n.vl_total)],["Total NF",moneyOrDash(n.vl_total_nf)],["ICMS",moneyOrDash(n.vl_icms)],["ICMS ST",moneyOrDash(n.vl_icms_sub)],["IPI",moneyOrDash(n.vl_total_ipi)],["PIS",moneyOrDash(n.vpis_w13)],["COFINS",moneyOrDash(n.vcofins_w14)],["IBS",moneyOrDash(n.vibs_w47)],["CBS",moneyOrDash(n.vcbs_w56)]];
 for(const [label,value] of kpis){const el=document.createElement("div");el.className="metric";const a=document.createElement("small"),b=document.createElement("b");a.textContent=label;b.textContent=pure(value);el.append(a,b);$("fiscalKpis").append(el)}
 $("espelhoItens").replaceChildren();
 const flag=v=>v===0?"NAO":v===1?"SIM":"INDEFINIDO";
 for(const i of d.itens){const tr=$("espelhoItens").insertRow();for(const v of [i.aut_,i.codigo,i.produto,i.cfop,i.cf_numero,i.qtde,moneyOrDash(i.vl_unitario),moneyOrDash(i.vl_total),moneyOrDash(i.vl_icms),moneyOrDash(i.vl_ipi),moneyOrDash(i.vl_reais_pis),moneyOrDash(i.vl_reais_cofins),moneyOrDash(i.vibs_ub54a),moneyOrDash(i.vcbs_ub115),i.tp_movimento_deposito??"INDEFINIDO",(Number.isInteger(i.tp_movimento_deposito)?(i.tp_movimento_deposito===0?"NAO":"SIM"):"INDEFINIDO"),flag(i.estoque_movimentado),i.tipo_financeiro??"-"])td(tr,v)}
 sync();
}
$("espelho").onclick=()=>run(async()=>{if(!nota)throw Error("Selecione a NF.");limparFiscal();mostrarFiscal(await post("/espelho-fiscal",nota));message("Espelho consultado no CPS.")});
$("operacaoFiscal").onchange=sync;$("confirmarEstoque").onchange=sync;
$("desabilitarEstoque").onclick=()=>run(async()=>{
 if(!nota||!fiscal?.pode_desabilitar||!$("confirmarEstoque").checked||$("operacaoFiscal").value!==fiscal.operacao)throw Error("Confira o espelho e confirme a operacao.");
 const texto=prompt("NF "+nota.numero+" | "+fiscal.operacao+"\nConfirme: inventario ja ajustado e NF fechada apos gravar a mascara. Digite REGULARIZACAO SEM ESTOQUE");
 if(texto!=="REGULARIZACAO SEM ESTOQUE")return;
 try{const d=await post("/desabilitar-estoque",{nota,revisao:fiscal.revisao,operacao:$("operacaoFiscal").value,confirmacao:texto,cps_fechado:true});mostrarFiscal(d.espelho);message(d.mensagem,"ok")}catch(e){limparFiscal();throw e}
});

(async()=>{try{if(!token){location.replace("../login.html");return;}const p=await (await api("/perfil")).json();if(p.versao!==8)throw Error("Backend desatualizado. Instale API V8 e reinicie.");$("usuario").textContent=pure(p.usuario)+" | API V"+p.versao;$("linkRegularizacaoFiscal").hidden=p.regularizacao_fiscal!==true;for(let i=1;i<=6;i++)$("empresa").add(new Option("Empresa "+i,i));$("app").hidden=false;const qs=new URLSearchParams(location.search);if(/^[1-6]$/.test(qs.get("empresa")||""))$("empresa").value=qs.get("empresa");if(/^\d+$/.test(qs.get("numero")||""))$("numero").value=qs.get("numero");render();await run(listar);if(qs.get("numero")){const completa=qs.has("serie")&&qs.has("sub_serie")&&qs.has("modelo");const idx=completa?notas.findIndex(n=>String(n.numero)===qs.get("numero")&&String(n.serie)===qs.get("serie")&&String(n.sub_serie)===qs.get("sub_serie")&&String(n.modelo)===qs.get("modelo")):(notas.length===1?0:-1);if(idx>=0){$("notas").value=String(idx);await run(selecionar)}else if(completa){message("NF vinculada nao disponivel para importacao. Confira a situacao no CPS.","err")}}}catch(e){$("fatal").hidden=false;$("fatal").textContent=pure(e.message)}})();
