(function(){
"use strict";
var API="https://brastorno.consultoriarf.net";
var TOKEN=localStorage.getItem("brastorno_token");
if(!TOKEN){location.replace("../login.html");return;}
var perfil=null,aba="contagem",empresa=Number(localStorage.getItem("br_invent_empresa")||1),pagina=1,limite=75;
var itens=[],rascunhos={},temporizador=null,cabecalhoConsulta=null;
var camposFiltros=["familia","grupo","subgrupo1","subgrupo2","subgrupo3","subgrupo4","subgrupo5","subgrupo6","subgrupo7","local_estoque","local_parte1","local_parte2"];
var filtrosAtivos={};var consultaSerial=0;
// Origem do material: 0 = Compras, 1 = Producao propria, 2 = Producao terceiros.
var metodoReposicao=localStorage.getItem("br_inv_metodo_reposicao")||"";
if(!["","0","1","2"].includes(metodoReposicao))metodoReposicao="";
var equipes=[],usuariosInventario=[],etiquetasFuncionarios={};
var membrosEquipeMarcados=new Set();
function nomeFuncionarioVisivel(chave){return etiquetasFuncionarios[chave]||chave}
function guardarEtiquetasFuncionarios(resultado){
 (resultado.funcionarios||[]).forEach(function(f){
  var detalhe=[f.setor,f.cargo].filter(Boolean).join(" / ");
  etiquetasFuncionarios[f.chave]=f.nome+(detalhe?" | "+detalhe:"");
 });
}
var paramAbaAtual="distribuir",previewPagina=1,previewSelecionados=new Set(),previewMateriais=[];
var contadosPagina=1,contadosAtuais=[],contadosSelecionados=new Map(),serieContados=0;
var kpiIndicador="",kpiPagina=1,serieKPI=0;
var seriePreview=0,ultimoProgressoEmpresa=0;
var selecaoRecontagem=new Set();
var contagensRecontagem=[];
var selecaoAplicarCps=new Map();
var aplicacaoCpsEmAndamento=false,pararCpsAposLote=false,selecionandoFiltradosCps=false;
var consultaFiltrosSerial=0;var consultaAtribSerial=0;var selecaoAtrib=new Set(),listaAtribAtual=[];
var $=function(id){return document.getElementById(id)};
function esc(s){return String(s===null||s===undefined?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function puro(v){return String(v===null||v===undefined?"":v).normalize("NFD").replace(/[\u0300-\u036f]/g,"")}
function num(v){return Number(String(v===null||v===undefined?0:v).replace(",","."))||0}
function fmt(v){return num(v).toLocaleString("pt-BR",{maximumFractionDigits:4})}
function moeda(v){return num(v).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}
function aviso(s,erro){$("aviso").textContent=s;$("aviso").className="aviso"+(erro?" erro":"")}
function erroMsg(e){return (e&&e.message)||String(e)}
async function api(caminho,metodo,body){
 var t=localStorage.getItem("brastorno_token");
 if(!t){location.href="../login.html";throw Error("Sessao encerrada.")}
 var opt={method:metodo||"GET",headers:{"Authorization":"Bearer "+t,"Accept":"application/json"},cache:"no-store"};
 if(body!==undefined){opt.headers["Content-Type"]="application/json";opt.body=JSON.stringify(body)}
 var r=await fetch(API+caminho,opt),val=null;
 try{val=await r.json()}catch(e){}
 if(r.status===401){localStorage.removeItem("brastorno_token");location.href="../login.html";throw Error("Sessao expirada.")}
 if(!r.ok){
  var d=val&&val.detail;
  var mensagem=typeof d==="string"?d:(Array.isArray(d)?
   d.map(function(x){return (x.loc?x.loc.slice(1).join(".")+": ":"")+(x.msg||"Entrada invalida")}).join(" | "):
   (d&&d.message)||((val&&val.message)||"Erro HTTP "+r.status));
  var erro=Error(mensagem);erro.http=r.status;erro.detail=d;throw erro;
 }
 return val;
}
function isGestor(){return perfil&&perfil.inventario_gestor}
var aplicarCpsHabilitado=false,aplicarCpsConfigurado=false,aplicarCpsDisponivel=false,aplicacaoCpsErro="";
var consultaPermissaoCps=0;
function receberSituacaoCps(resposta){
 aplicarCpsConfigurado=(resposta.habilitado===true);
 aplicarCpsDisponivel=(typeof resposta.liberacao_efetiva==="boolean");
 aplicarCpsHabilitado=aplicarCpsDisponivel&&(resposta.liberacao_efetiva===true);
 aplicacaoCpsErro=!aplicarCpsDisponivel?
   "A API ainda nao tem a sincronizacao V3.6. Instale a atualizacao no servidor; nenhuma gravacao sera liberada.":
   aplicarCpsConfigurado&&!aplicarCpsHabilitado?
   "Liberado na aplicacao, mas BLOQUEADO no servidor V2.2. Clique em Sincronizar servidor.":
   (resposta.observacao_servidor||"");
 atualizarVisaoAplicarCps();
}
function atualizarVisaoAplicarCps(){
 var status=$("statusAplicarCps"),btn=$("btnAlterarAplicarCps"),descricao=$("descricaoAplicarCps");
 if(!status||!btn||!descricao)return;
 status.className="aplicar-cps-status "+(aplicarCpsHabilitado?"ativo":"inativo");
 status.textContent=aplicarCpsHabilitado?"ATIVADO NO SERVIDOR":
   (aplicarCpsConfigurado?"BLOQUEADO NO SERVIDOR":"DESATIVADO");
 btn.textContent=aplicarCpsHabilitado?"Desativar aplicacao no CPS":
   (aplicarCpsConfigurado?"Sincronizar servidor":"Ativar aplicacao no CPS");
 btn.className=aplicarCpsHabilitado?"botao-desativar-cps":"botao-ativar-cps";
 btn.disabled=!aplicarCpsDisponivel;
 descricao.textContent=aplicacaoCpsErro?aplicacaoCpsErro:
  (aplicarCpsHabilitado?"Conferencia pode solicitar ajustes reais no CPS para esta empresa; todas as travas de seguranca V2.2 continuam ativas.":
  "Os ajustes de estoque estao BLOQUEADOS. Rejeitar e Recontar continuam disponiveis.");
}
async function carregarPermissaoCps(){
 var eAtual=empresa,req=++consultaPermissaoCps,antes=aplicarCpsHabilitado;
 aplicarCpsHabilitado=false;aplicarCpsConfigurado=false;aplicarCpsDisponivel=false;
 aplicacaoCpsErro="Consultando permissao no servidor...";atualizarVisaoAplicarCps();
 try{
  var r=await api("/brastorno/inventario/aplicacao-cps?cod_empresa="+eAtual);
  if(eAtual!==empresa||req!==consultaPermissaoCps)return;
  receberSituacaoCps(r);
 }catch(e){
  if(eAtual!==empresa||req!==consultaPermissaoCps)return;
  aplicarCpsHabilitado=false;aplicarCpsDisponivel=false;
  aplicacaoCpsErro="API indisponivel; aplicar no CPS segue bloqueado. "+erroMsg(e);
  atualizarVisaoAplicarCps();
 }
 if(aba==="conferencia"&&(antes!==aplicarCpsHabilitado||aplicarCpsHabilitado))carregarConferencia();
}
async function alternarAplicarCps(){
 if(!isGestor()||!aplicarCpsDisponivel){
  aviso("O servidor ainda precisa ser atualizado para a V3.6.",true);return;
 }
 var habilitar=!aplicarCpsHabilitado,confirmar="";
 if(habilitar){
  confirmar=prompt("LIBERAR GRAVACAO REAL NO CPS, na empresa "+empresa+"?\nDigite exatamente LIBERAR APLICAR NO CPS:","");
  if(confirmar!=="LIBERAR APLICAR NO CPS"){aviso("Ativacao cancelada. Estoque protegido.",true);return}
 }else if(!confirm("DESATIVAR gravacao no CPS para a empresa "+empresa+"?"))return;
 var botao=$("btnAlterarAplicarCps"),eAtual=empresa;
 botao.disabled=true;
 try{
  var r=await api("/brastorno/inventario/aplicacao-cps","POST",
    {cod_empresa:eAtual,habilitado:habilitar,confirmacao:confirmar});
  if(eAtual!==empresa)return;
  receberSituacaoCps(r);
  if(habilitar&&!aplicarCpsHabilitado)throw Error("O servidor nao confirmou a liberacao de gravacao. Aplicacao segue bloqueada.");
  aviso(aplicarCpsHabilitado?"Servidor CPS liberado para empresa "+empresa+".":
    "Gravacao no CPS desativada para empresa "+empresa+".");
  if(aba==="conferencia")carregarConferencia();
 }catch(e){
  aviso("Nao foi possivel alterar a permissao: "+erroMsg(e),true);
  if(eAtual===empresa)await carregarPermissaoCps();
 }finally{if(eAtual===empresa)atualizarVisaoAplicarCps()}
}
window.BRAlternarAplicarCps=alternarAplicarCps;

function restaurarFiltrosPrincipais(){
 var filtro=$("filtros"),ancora=$("ancoraFiltros");
 if(filtro&&ancora&&ancora.parentNode&&filtro.parentNode!==ancora.parentNode){
  ancora.parentNode.insertBefore(filtro,ancora.nextSibling);
 }
}
function trocarAba(id){
 if(aplicacaoCpsEmAndamento){aviso("Conclua ou pare os lotes antes de trocar de aba.",true);return}
 if(selecionandoFiltradosCps){aviso("Conclua a selecao dos materiais antes de trocar de aba.",true);return}
 if(id==="contagem"&&isGestor())id="conferencia";
 if(id!=="contados")fecharFiltroColunaContados();
 if(aba==="conferencia"&&id!=="conferencia"){
   selecaoRecontagem.clear();selecaoAplicarCps.clear();
 }
 if(id!=="contagem"&&!isGestor())return;
 if(id!=="conferencia")restaurarFiltrosPrincipais();
 aba=id;pagina=1;localStorage.setItem("br_invent_aba",id);
 document.querySelectorAll("[data-aba]").forEach(function(x){x.classList.toggle("ativa",x.getAttribute("data-aba")===id)});
 $("lista").hidden=(id==="parametrizacoes"||id==="conferencia"||id==="contados");
 $("paginacao").hidden=(id==="parametrizacoes"||id==="conferencia"||id==="contados");
 $("acaoContagem").hidden=(id!=="contagem");
 ["reservados","contagem","parametrizacoes","conferencia","contados"].forEach(function(x){$(x).hidden=x!==id});
 $("tituloAba").textContent=({"reservados":"Itens reservados","contagem":"Contagem","parametrizacoes":"Parametrizacoes","conferencia":"Conferencia","contados":"Materiais contados"})[id];
 $("filtros").hidden=(id==="conferencia"); // Conf. usa barra no quadro Demais contagens
 $("filtrosDesvioConferencia").hidden=(id!=="conferencia");
 $("blocoFiltroOrigem").hidden=false;
 $("exportarInventario").hidden=(id!=="reservados");
 aviso("");
 if(id==="parametrizacoes"){carregarConfig();carregarEquipes();carregarFiltros("dist");paramAba(paramAbaAtual);}
 else if(id==="conferencia"){carregarDestinosRecontagem();carregarConferencia();carregarPermissaoCps();atualizarProgresso()}
 else if(id==="contados"){contadosPagina=1;carregarContados();carregarDestinosContados()}
 else carregarItens();
 carregarFiltros("main");
}
function setEmpresa(v){
 if(aplicacaoCpsEmAndamento||selecionandoFiltradosCps){
  $("empresa").value=String(empresa);
  aviso("Conclua ou interrompa o processamento antes de trocar de empresa.",true);return
 }
 selecaoRecontagem.clear();selecaoAplicarCps.clear();
 fecharFiltroColunaContados();filtrosColunasContados={};ordemContados="codigo";direcaoContados="asc";
 contadosSelecionados.clear();contadosAtuais=[];contadosPagina=1;serieContados++;empresa=Number(v)||1;pagina=1;rascunhos={};filtrosAtivos={};filtrosDist={};previewPagina=1;previewSelecionados.clear();
 aplicarCpsHabilitado=false;aplicarCpsConfigurado=false;aplicarCpsDisponivel=false;consultaPermissaoCps++;atualizarVisaoAplicarCps();
 localStorage.setItem("br_invent_empresa",empresa);
 camposFiltros.forEach(function(k){var el=$("filtro_"+k);if(el)el.value=""});
 trocarAba(aba)
}
var filtrosDist={},serieFiltrosDist=0;
function queryFiltros(escopo,selecionados){
 var modo=escopo==="dist"?"parametrizacoes":aba;
 var q="/brastorno/inventario/filtros?cod_empresa="+empresa+"&modo="+modo;
 var origem=escopo==="dist"?String(selecionados.metodo_reposicao||""):metodoReposicao;
 if(origem!=="")q+="&metodo_reposicao="+encodeURIComponent(origem);
 if(escopo==="main")q+="&busca="+encodeURIComponent($("pesquisa").value.trim());
 camposFiltros.forEach(function(k){
  if(selecionados[k])q+="&"+k+"="+encodeURIComponent(selecionados[k]);
 });
 return q;
}
function limparDescendentes(campo,selecionados,prefixo){
 // Trocar familia limpa grupo e subgrupos posteriores. O local permanece
 // como filtro independente e tambem restringe as demais opcoes.
 var idx=camposFiltros.indexOf(campo);
 if(idx<0||campo.startsWith("local_"))return;
 for(var i=idx+1;i<camposFiltros.indexOf("local_estoque");i++){
  selecionados[camposFiltros[i]]="";
  var el=$(prefixo+camposFiltros[i]);if(el)el.value="";
 }
}
async function carregarFiltros(escopo,tentativa){
 escopo=escopo||"main";
 var dist=escopo==="dist";
 var eAtual=empresa;
 var serial=dist?++serieFiltrosDist:++consultaFiltrosSerial;
 var selecionados=dist?filtrosDist:filtrosAtivos;
 var msg=dist?null:$("msgFiltros");
 if(msg)msg.textContent="Atualizando opcoes incrementais...";
 try{
  var resposta=await api(queryFiltros(escopo,selecionados));
  if(eAtual!==empresa||serial!==(dist?serieFiltrosDist:consultaFiltrosSerial))return;
  var selecionadoInvalido=false;
  camposFiltros.forEach(function(k){
   var el=$((dist?"dist_":"filtro_")+k);
   if(!el)return;
   var atual=String(selecionados[k]||"");
   var opcoes=(resposta.filtros&&resposta.filtros[k])||[];
   var frag=document.createDocumentFragment();
   var todos=document.createElement("option");todos.value="";todos.textContent="Todos";frag.appendChild(todos);
   opcoes.forEach(function(v){
    var opt=document.createElement("option");opt.value=v;opt.textContent=v==="__SEM_LOCAL__"?"Sem local de estoque":puro(v);frag.appendChild(opt);
   });
   el.replaceChildren(frag);
   if(atual&&opcoes.indexOf(atual)<0){
    selecionados[k]="";
    selecionadoInvalido=true;
   }
   el.value=selecionados[k]||"";
  });
  if(msg)msg.textContent="As opcoes acompanham os filtros selecionados.";
  if(selecionadoInvalido && !tentativa){
   if(!dist){
    var ativos=camposFiltros.filter(function(k){return !!filtrosAtivos[k]}).length;
    $("btnFiltro").textContent="Filtros"+(ativos?" ("+ativos+")":"");
    recarregarAba();
   }
   return carregarFiltros(escopo,true);
  }
 }catch(err){
  if(serial===(dist?serieFiltrosDist:consultaFiltrosSerial)){
   if(msg)msg.textContent="Erro nos filtros: "+erroMsg(err);
   else aviso("Filtros da distribuicao: "+erroMsg(err),true);
  }
 }
}
function aplicarFiltro(campo){
 camposFiltros.forEach(function(k){var x=$("filtro_"+k);filtrosAtivos[k]=x?x.value:""});
 limparDescendentes(campo,filtrosAtivos,"filtro_");
 var usados=camposFiltros.filter(function(k){return !!filtrosAtivos[k]}).length;
 $("btnFiltro").textContent="Filtros"+(usados?" ("+usados+")":"");
 pagina=1;
 recarregarAba();
 carregarFiltros("main");
}
function aplicarFiltroDist(campo){
 camposFiltros.forEach(function(k){var x=$("dist_"+k);filtrosDist[k]=x?x.value:""});
 filtrosDist.metodo_reposicao=$("distMetodoReposicao").value;
 limparDescendentes(campo,filtrosDist,"dist_");
 previewPagina=1;previewSelecionados.clear();carregarFiltros("dist");carregarDisponiveis();
}
function filtrarMetodoReposicao(){
 metodoReposicao=$("filtroMetodoReposicao").value;
 localStorage.setItem("br_inv_metodo_reposicao",metodoReposicao);
 pagina=1;
 recarregarAba();
 carregarFiltros("main");
}
function limparFiltros(){
 metodoReposicao="";
 $("filtroMetodoReposicao").value="";
 localStorage.removeItem("br_inv_metodo_reposicao");
 filtrosAtivos={};camposFiltros.forEach(function(k){var x=$("filtro_"+k);if(x)x.value=""});
 $("btnFiltro").textContent="Filtros";
 pagina=1;recarregarAba();carregarFiltros("main");
}
function recarregarAba(){
 if(aba==="conferencia"){
  if(aplicacaoCpsEmAndamento)return;
  limparRecontagem();paginaConferencia=1;carregarConferencia();
 }
 else if(aba==="contados"){contadosPagina=1;carregarContados()}
 else if(aba==="parametrizacoes"){
  if(paramAbaAtual==="distribuir")carregarDisponiveis();
  else if(paramAbaAtual==="distribuidos")carregarAtribuicoes();
 }
 else carregarItens();
}
function parametrosFiltros(){
 var q="&busca="+encodeURIComponent($("pesquisa").value.trim());
 if(metodoReposicao!=="")q+="&metodo_reposicao="+metodoReposicao;
 camposFiltros.forEach(function(k){if(filtrosAtivos[k])q+="&"+k+"="+encodeURIComponent(filtrosAtivos[k])});
 return q;
}
function togglePainelFiltros(){
 $("painelFiltros").hidden=!$("painelFiltros").hidden;
 $("btnFiltro").setAttribute("aria-expanded",String(!$("painelFiltros").hidden));
}

async function carregarItens(){
 var atual=aba;
 $("lista").innerHTML="<div class='carregando'>Carregando materiais...</div>";
 $("paginacao").innerHTML="";
 try{
  var serial=++consultaSerial;
  var q="/brastorno/inventario/itens?cod_empresa="+empresa+"&pagina="+pagina+"&limite="+limite+
   "&modo="+(aba==="reservados"?"reservados":"contagem")+parametrosFiltros();
  var d=await api(q);
  if(atual!==aba||serial!==consultaSerial)return;
  itens=d.produtos||[];cabecalhoConsulta=d;
  $("resumo").textContent=fmt(d.total)+" materiais | Empresa "+empresa+" | Deposito 1";
 $("resumoContagem").textContent=fmt(d.total)+" materiais | Empresa "+empresa+" | Deposito 1";
  if(aba==="reservados")montarReservados();
  else {
    montarContagem();
    $("resumoContagem").textContent=fmt(d.total)+" material(is) atribuido(s) a voce | Deposito 1";
  }
  $("exportarInventario").hidden=(aba==="contagem");
  $("paginacao").innerHTML="<span>Pagina "+pagina+" | "+fmt(d.total)+" registros</span>"+
   "<button "+(pagina<=1?"disabled":"")+" onclick='BRPagina(-1)'>Anterior</button>"+
   "<button "+(!d.tem_mais?"disabled":"")+" onclick='BRPagina(1)'>Proxima</button>";
 }catch(e){$("lista").innerHTML="<div class='erro-caixa'>"+esc(erroMsg(e))+"</div>";aviso(erroMsg(e),true)}
}
function local(p){
 var a=String(p.u_localizacao||"").trim(),b=String(p.localizacao_estoque||"").trim();
 return (a&&b&&a!==b)?a+" / "+b:(a||b||"");
}
function subgrupos(p){
 var partes=[];for(var i=1;i<=7;i++){var v=p["subgrupo"+i];if(v)partes.push("<small><b>"+i+":</b> "+esc(v)+"</small>")}
 return partes.join("")||"";
}
function rowsBase(p){return "<td><b>"+esc(p.codigo_interno||p.cod_produto)+"</b><small>#"+esc(p.cod_produto)+"</small></td>"+
 "<td class='produto'>"+esc(p.produto)+"</td><td>"+esc(p.familia||"")+"</td><td>"+esc(p.grupo||"")+"</td>"+
 "<td class='subgrupos'>"+subgrupos(p)+"</td><td>"+esc(p.unidade||"")+"</td><td>"+esc(local(p))+"</td>";
}
function osChips(p){
 var rr=p.reservas_os||[];
 if(num(p.qtde_reservada)<=0)return ""; if(!rr.length)return "<span class='chip alerta'>Reserva registrada, sem OS identificada</span>";
 return rr.map(function(r){return "<span class='chip'>"+(r.n_os?"OS "+esc(r.n_os):"OS nao identificada")+
  " | "+fmt(r.qtde)+(r.descricao?" | "+esc(r.descricao):"")+"</span>"}).join("");
}
function montarReservados(){
 $("acaoContagem").hidden=true;
 itens=itens.filter(function(p){return num(p.qtde_reservada)>0});
 var out="<div class='tabela'><table><thead><tr><th>Codigo</th><th>Material</th><th>Familia</th><th>Grupo</th><th>Subgrupos 1 a 7</th><th>Unid.</th><th>Local de estoque</th><th>Saldo CPS</th><th>Reservado</th><th>OS / Origem da reserva</th><th>Solicitada reservada</th></tr></thead><tbody>";
 itens.forEach(function(p){out+="<tr>"+rowsBase(p)+"<td class='direita'>"+fmt(p.qtde_total)+"</td>"+
  "<td class='direita'>"+fmt(p.qtde_reservada)+"</td><td>"+osChips(p)+"</td><td class='direita'>"+fmt(p.qtde_solicitada_reservada)+"</td></tr>"});
 $("lista").innerHTML=out+(itens.length?"":"<tr><td colspan='11'>Nenhuma reserva localizada.</td></tr>")+"</tbody></table></div>";
}
function mudaQuantidade(cod,v){
 if(v===""){delete rascunhos[cod];atualizaSelecionados();return}
 var n=Number(v);
 if(!Number.isFinite(n)||n<0){aviso("Informe quantidade valida.",true);return}
 rascunhos[cod]={qtde:n,lotes:null};atualizaSelecionados();
}
function atualizaSelecionados(){
 var c=Object.keys(rascunhos).length;
 $("quantidadeDigitada").textContent=c+" contagem(ns) preenchida(s) - enviar itens desta pagina";
}
function montarContagem(){
 $("acaoContagem").hidden=false;
 // Contagem cega: SEM saldo CPS, reservado, familia/grupo/subgrupos ou custo.
 // As classificacoes permanecem disponiveis APENAS nos filtros.
 var out="<div class='tabela contagem-wrap'><table class='contagem-tabela'>"+
  "<thead><tr><th>Codigo</th><th>Material</th><th>Unid.</th><th>Local de estoque</th><th>Contagem fisica</th><th>Lotes / Series</th></tr></thead><tbody>";
 itens.forEach(function(p){
  var cod=p.cod_produto,lote=[1,2,3].includes(Number(p.tipo_controle)),d=rascunhos[cod];
  var localTexto=local(p), nome=p.codigo_interno||p.cod_produto;
  out+="<tr class='contagem-linha'>"+
   "<td class='contagem-codigo'><strong>"+esc(nome)+"</strong><small>#"+esc(p.cod_produto)+"</small></td>"+
   "<td class='contagem-material'>"+esc(p.produto||"")+"</td>"+
   "<td class='contagem-unidade'>"+esc(p.unidade||"")+"</td>"+
   "<td class='contagem-local'>"+(localTexto?esc(localTexto):"<span class='sem-local'>Sem local informado</span>")+"</td>"+
   "<td class='contagem-input'>"+(lote?
      "<span class='contagem-valor'>"+(d?fmt(d.qtde):"Nao contada")+"</span>":
      "<input class='qtd' type='number' inputmode='decimal' step='any' min='0' placeholder='Contar...' value='"+(d?esc(d.qtde):"")+
      "' oninput='BRQtd("+cod+",this.value)' autocomplete='off' aria-label='Quantidade contada do material "+esc(nome)+"'>")+
   "</td>"+
   "<td class='contagem-lotes'>"+(lote?"<button class='mini' onclick='BRLotes("+cod+")'>Contar lotes</button>":"")+"</td></tr>";
 });
 $("lista").innerHTML=out+(itens.length?"":"<tr><td colspan='6'>Nenhum material atribuido neste filtro.</td></tr>")+
  "</tbody></table></div>";
 atualizaSelecionados();
}
function lotes(cod){
 var p=itens.find(function(x){return Number(x.cod_produto)===Number(cod)});
 if(!p)return;
 var d=rascunhos[cod]||{},lista=d.lotes||p.lotes||[];
 var out="<div class='modal-bloco'><h2>Lotes / Series</h2><p>"+esc(p.codigo_interno)+" | "+esc(p.produto)+"</p>"+
  "<p>Informe a quantidade fisica de cada lote, inclusive zero.</p>"+
  "<div id='linhasLote'>";
 lista.forEach(function(l){out+=linhaLote(l.nome,d.lotes?l.qtde:"")});
 out+="</div><button class='mini' onclick='BRAdicionarLote()'>+ Novo lote</button>"+
  "<div class='modal-botoes'><button onclick='BRFecharModal()'>Cancelar</button><button class='destaque' onclick='BRSalvarLotes("+cod+")'>Salvar contagem</button></div></div>";
 $("modal").innerHTML=out;$("modal").hidden=false;
}
function linhaLote(nome,qtd){return "<div class='linha-lote'><input class='nome-lote' placeholder='Lote / Serie' value='"+esc(nome)+"'>"+
 "<input class='qtd-lote' type='number' min='0' step='any' placeholder='Contagem...' value='"+esc(qtd===null||qtd===undefined?"":qtd)+"' autocomplete='off'></div>"}
function adicionarLote(){$("linhasLote").insertAdjacentHTML("beforeend",linhaLote("",""))}
function salvarLotes(cod){
 var rows=Array.from(document.querySelectorAll(".linha-lote")),ls=[],vistos={};
 for(var i=0;i<rows.length;i++){
  var nome=rows[i].querySelector(".nome-lote").value.trim(),textoQtd=rows[i].querySelector(".qtd-lote").value;
  var q=Number(textoQtd);
  if(!nome||textoQtd.trim()===""||!Number.isFinite(q)||q<0){aviso("Lote e quantidade invalidos.",true);return}
  if(vistos[nome.toUpperCase()]){aviso("Lote repetido.",true);return}
  vistos[nome.toUpperCase()]=1;ls.push({nome:nome,qtde:q});
 }
 if(!ls.length){aviso("Informe ao menos um lote.",true);return}
 rascunhos[cod]={qtde:ls.reduce(function(a,x){return a+x.qtde},0),lotes:ls};
 $("modal").hidden=true;montarContagem();aviso("Lotes registrados na contagem.");
}
async function enviarContagens(){
 var selecionados=itens.filter(function(p){return Object.prototype.hasOwnProperty.call(rascunhos,p.cod_produto)});
 if(!selecionados.length){aviso("Informe ao menos uma contagem na pagina.",true);return}
 var payload={cod_empresa:empresa,itens:selecionados.map(function(p){
  var d=rascunhos[p.cod_produto];
  return {cod_produto:p.cod_produto,qtde_inventariada:d.qtde,versao:p.versao,lotes:d.lotes};
 })};
 if(!confirm("Enviar "+payload.itens.length+" contagem(ns) para conferencia? O estoque nao sera alterado agora."))return;
 try{
  $("btnEnviar").disabled=true;
  var r=await api("/brastorno/inventario/contagens","POST",payload);
  selecionados.forEach(function(p){delete rascunhos[p.cod_produto]});
  aviso(r.quantidade+" contagem(ns) enviadas para conferencia.");
  await carregarItens();
 }catch(e){aviso(erroMsg(e),true)}
 finally{$("btnEnviar").disabled=false}
}
async function carregarConfig(){
 $("formConfig").innerHTML="<p>Carregando configuracoes...</p>";
 try{
  var c=await api("/brastorno/inventario/config?cod_empresa="+empresa);
  $("formConfig").innerHTML="<label class='check'><input id='cfgAtivos' type='checkbox' "+(c.somente_ativos?"checked":"")+"> Somente materiais ativos</label>"+
   "<label class='check'><input id='cfgMetodo' type='checkbox' "+(c.metodo_zero?"checked":"")+"> Somente metodo de reposicao 0</label>"+
   "<p>Desmarque o segundo filtro para incluir todos os metodos, inclusive produtos acabados.</p>"+
   "<button class='destaque' onclick='BRGravarConfig()'>Salvar parametrizacoes</button>";
 }catch(e){$("formConfig").textContent=erroMsg(e)}
}
async function gravarConfig(){
 try{
  await api("/brastorno/inventario/config","POST",{cod_empresa:empresa,somente_ativos:$("cfgAtivos").checked,metodo_zero:$("cfgMetodo").checked});
  carregarFiltros("main");carregarFiltros("dist");aviso("Parametrizacoes salvas para empresa "+empresa+".");
 }catch(e){aviso(erroMsg(e),true)}
}
/* Conferencia V3.7: filtros globais de desvio, ordenacao e aplicacao em massa */
var paginaConferencia=1,serieConferencia=0,conferenciaModoServidor=true;
function ordenarConferencia(campo){
 var select=$("ordenarConferencia");
 if(select.value===campo)$("direcaoConferencia").value=$("direcaoConferencia").value==="asc"?"desc":"asc";
 else {select.value=campo;$("direcaoConferencia").value="asc"}
 paginaConferencia=1;carregarConferencia();
}
function ordenarConferenciaSelect(){paginaConferencia=1;carregarConferencia()}
function limparDesvioConferencia(){
 $("opDesvioConferencia").value="todos";$("valorDesvioConferencia").value="10";
 $("ordenarConferencia").value="data";$("direcaoConferencia").value="desc";
 paginaConferencia=1;carregarConferencia();
}
function pontuacaoDesvioContagem(r){
 var i=(r.payload&&r.payload.itens||[])[0]||{};
 var saldo=Number(i.estoque_esperado||0),contado=Number(i.qtde_inventariada||0);
 var dif=Math.abs(contado-saldo);
 if(dif<0.000001)return 0;
 if(Math.abs(saldo)<0.000001)return Infinity;
 return dif/Math.abs(saldo)*100;
}
function aplicarFiltroDesvioLocal(todas){
 var operacao=$("opDesvioConferencia").value,valor=Number($("valorDesvioConferencia").value||0);
 if(operacao==="todos")return todas;
 return todas.filter(function(r){
  var percent=pontuacaoDesvioContagem(r);
  if(operacao==="sem_base")return percent===Infinity;
  if(operacao==="maior")return percent>valor;
  if(operacao==="menor")return percent<valor;
  if(operacao==="igual")return Number.isFinite(percent)&&Math.abs(percent-valor)<0.000001;
  return true;
 });
}
function ordenarConferenciaLocal(rows){
 var col=$("ordenarConferencia").value,desc=$("direcaoConferencia").value==="desc";
 function valor(r){
  var i=(r.payload&&r.payload.itens||[])[0]||{};
  var saldo=Number(i.estoque_esperado||0),qtd=Number(i.qtde_inventariada||0);
  switch(col){
   case "codigo":return String(r.codigo_interno||r.cod_produto||"");
   case "material":return String(r.produto||"");
   case "contador":return String(r.usuario||"");
   case "unidade":return String(r.unidade||"");
   case "saldo":return saldo;
   case "reservado":return Number(r.qtde_reservada_atual||0);
   case "contado":return qtd;
   case "diferenca":return qtd-saldo;
   case "desvio":return pontuacaoDesvioContagem(r);
   case "impacto":return (qtd-saldo)*Number(r.preco_custo||0);
   case "status":return String(r.status||"");
   default:return String(r.criada_em||"");
  }
 }
 return rows.slice().sort(function(a,b){
  var x=valor(a),y=valor(b),n;
  if(typeof x==="number"&&typeof y==="number")n=x===y?0:x<y?-1:1;
  else n=String(x).localeCompare(String(y),"pt-BR",{numeric:true,sensitivity:"base"});
  return desc?-n:n;
 });
}
function conferirQuery(){
 var q="/brastorno/inventario/analise-conferencia?cod_empresa="+empresa+
  "&status="+encodeURIComponent($("statusConferencia").value)+"&pagina="+paginaConferencia+
  "&limite=250"+parametrosFiltros();
 q+="&desvio_op="+encodeURIComponent($("opDesvioConferencia").value);
 if($("opDesvioConferencia").value!=="todos"&&$("opDesvioConferencia").value!=="sem_base"){
  q+="&desvio_valor="+encodeURIComponent($("valorDesvioConferencia").value||"0");
 }
 q+="&ordem="+encodeURIComponent($("ordenarConferencia").value)+
  "&direcao="+encodeURIComponent($("direcaoConferencia").value);
 return q;
}
async function carregarConferencia(){
 if(aba!=="conferencia")return;
 var requisicao=++serieConferencia,empresaAtual=empresa;
 // Mantem a barra original no lugar durante a busca, inclusive se o usuario digitar.
 var barraFiltros=$("filtros");
 $("resultadoFiltroConferencia").textContent="Atualizando contagens...";
 // Mantem a selecao entre paginas; filtros e empresa limpam explicitamente.
 $("paginacaoConferencia").innerHTML="";
 try{
  var d,server=true;
  try{d=await api(conferirQuery())}
  catch(e){
   if(e.http!==404)throw e;
   server=false;
   d=await api("/brastorno/inventario/contagens?cod_empresa="+empresaAtual+
    "&status="+encodeURIComponent($("statusConferencia").value)+"&pagina=1&limite=250"+parametrosFiltros());
   d.contagens=ordenarConferenciaLocal(aplicarFiltroDesvioLocal(d.contagens||[]));
   d.total_filtrado=d.contagens.length;
  }
  if(requisicao!==serieConferencia||empresa!==empresaAtual||aba!=="conferencia")return;
  conferenciaModoServidor=server;
  var todas=d.contagens||[];
  contagensRecontagem=todas;
  // Revalidar somente materiais visiveis; pendentes de outras paginas ficam selecionados.
  todas.forEach(function(row){
   if(!selecaoRecontagem.has(row.id))return;
   if(row.status==="PENDENTE"&&!row.segregado_reserva)selecaoAplicarCps.set(row.id,row);
   else selecaoAplicarCps.delete(row.id);
  });
  var bloqueados=todas.filter(function(r){return r.status==="PENDENTE"&&r.segregado_reserva});
  var regulares=todas.filter(function(r){return !(r.status==="PENDENTE"&&r.segregado_reserva)});
  var rotulos=[
   ["data","Data"],["codigo","Material"],["contador","Contador"],
   ["unidade","Unid."],["saldo","Saldo CPS"],["reservado","Reservado"],
   ["contado","Contado"],["diferenca","Diferenca"],["desvio","Desvio / tolerancia"],
   ["impacto","Impacto custo"],["status","Status"]];
  function titulo(codigo,texto){
   var atual=$("ordenarConferencia").value===codigo;
   return "<th class='ordenavel-conferencia' tabindex='0' role='button' "+
    "onclick='BRConferenciaOrdenar(\""+codigo+"\")' "+
    "onkeydown='if(event.key===\"Enter\"){BRConferenciaOrdenar(\""+codigo+"\")}' "+
    "title='Ordenar pela coluna'>"+esc(texto)+(atual?($("direcaoConferencia").value==="asc"?" ▲":" ▼"):"")+"</th>";
  }
  function tabela(rows){
   var out="<div class='tabela'><table><thead><tr><th>Selecionar</th>"+rotulos.map(function(k){return titulo(k[0],k[1])}).join("")+
    "<th>Acao</th></tr></thead><tbody>";
   rows.forEach(function(r){
    var i=(r.payload&&r.payload.itens||[])[0]||{};
    var qtd=num(i.qtde_inventariada),saldo=num(i.estoque_esperado),dif=qtd-saldo;
    var unidadeExibida=String(r.unidade||i.unidade_contagem||i.unidade||"").trim().toUpperCase();
    var abaixo=r.status==="PENDENTE"&&r.segregado_reserva;
    var tolerancia=r.tolerancia_percentual;
    var percentual=pontuacaoDesvioContagem(r);
    var tolText=(tolerancia===null||tolerancia===undefined?"Nao configurada":("±"+fmt(tolerancia)+"%"))+
      (percentual===Infinity?" | Sem base (saldo CPS 0)":(" | Desvio "+fmt(percentual)+"%"));
    var estiloTol=r.dentro_tolerancia?"ok-tolerancia":"fora-tolerancia";
    out+="<tr class='"+(abaixo?"linha-bloqueada":"")+"'>"+
      "<td>"+(["PENDENTE","APLICADA"].includes(r.status)?
      "<input type='checkbox' data-recontagem='"+esc(r.id)+"' "+(selecaoRecontagem.has(r.id)?"checked ":"")+
       "onchange='BRMarcarRecontagem(\""+esc(r.id)+"\",this.checked)' aria-label='Selecionar contagem'>":"")+"</td>"+
      "<td>"+esc(r.criada_em)+"</td>"+
      "<td><b>"+esc(r.codigo_interno||("#"+r.cod_produto))+"</b><small>"+esc(r.produto)+"</small></td>"+
      "<td>"+esc(r.usuario)+"</td><td>"+esc(unidadeExibida||"—")+"</td>"+
      "<td class='direita'>"+fmt(saldo)+"</td><td class='direita'>"+fmt(r.qtde_reservada_atual)+"</td>"+
      "<td class='direita'>"+fmt(qtd)+"</td><td class='direita "+(dif<0?"negativo":"")+"'>"+fmt(dif)+"</td>"+
      "<td class='"+estiloTol+"'>"+esc(tolText)+"</td>"+
      "<td class='direita'>"+moeda(dif*num(r.preco_custo))+"</td>"+
      "<td>"+(abaixo?"<span class='tag-bloqueio'>ABAIXO DA RESERVA</span>":esc(r.status==="APLICADA"?"CONCLUIDA":r.status))+"</td>"+
      "<td>"+(r.status==="PENDENTE"?(abaixo?
         "<span class='motivo-bloqueio'>Bloqueado pela reserva.</span>"+
         "<button class='mini' onclick='BRRecontarItem(\""+esc(r.id)+"\")'>Recontar</button>":
         (aplicarCpsHabilitado?"<button class='mini destaque' onclick='BRDecidir(\""+esc(r.id)+"\",true)'>Aplicar no CPS</button>":"")+
         "<button class='mini' onclick='BRDecidir(\""+esc(r.id)+"\",false)'>Rejeitar</button>"+
         "<button class='mini' onclick='BRRecontarItem(\""+esc(r.id)+"\")'>Recontar</button>"):
        (r.status==="APLICADA"?"<button class='mini' onclick='BRRecontarItem(\""+esc(r.id)+"\")'>Recontar</button>":""))+"</td></tr>";
   });
   return out+(rows.length?"":"<tr><td colspan='13'>Nenhuma contagem.</td></tr>")+"</tbody></table></div>";
  }
  // Reposiciona o MESMO campo Pesquisar, botao Filtros e Limpar busca, sem duplicar.
  var elementoFocado=barraFiltros&&barraFiltros.contains(document.activeElement)?document.activeElement:null;
  if(barraFiltros&&$("listaConferencia").contains(barraFiltros))restaurarFiltrosPrincipais();
  $("listaConferencia").innerHTML="<div class='segregacao-bloco'><div class='segregacao-titulo'><strong>ABAIXO DA QUANTIDADE RESERVADA</strong><span class='tag-bloqueio'>"+
    bloqueados.length+" item(ns)</span></div><p class='alerta-reserva'>Nao pode aplicar enquanto o saldo reservado superar a contagem.</p>"+
    tabela(bloqueados)+"</div>"+
    "<div class='segregacao-bloco'><div class='segregacao-titulo'><strong>DEMAIS CONTAGENS</strong><span>"+
    regulares.length+" item(ns)</span></div><div id='inserirFiltrosDemais'></div>"+tabela(regulares)+"</div>";
  if(barraFiltros&&$("inserirFiltrosDemais")){
   $("inserirFiltrosDemais").appendChild(barraFiltros);
   barraFiltros.hidden=false;
   if(elementoFocado&&elementoFocado.isConnected){
    try{elementoFocado.focus({preventScroll:true})}catch(ex){}
   }
  }
  var total=d.total_filtrado==null?d.total:d.total_filtrado;
  $("resultadoFiltroConferencia").textContent=fmt(total)+" contagem(ns) no filtro"+
     (server?"":" | Filtro parcial, API V3.7 nao instalada");
  $("paginacaoConferencia").innerHTML=server?"<span>Pagina "+paginaConferencia+" | "+fmt(total)+" contagem(ns)</span>"+
    "<button type='button' "+(paginaConferencia===1?"disabled":"")+" onclick='BRConferenciaPagina(-1)'>Anterior</button>"+
    "<button type='button' "+(!d.tem_mais?"disabled":"")+" onclick='BRConferenciaPagina(1)'>Proxima</button>":
    "<p class='info-suave'>Para filtrar todo o inventario, instale o servidor V3.7.</p>";
  atualizarSelecaoRecontagem();
 }catch(e){
  if(requisicao!==serieConferencia)return;
  $("resultadoFiltroConferencia").textContent="Falha ao atualizar: "+erroMsg(e);
  aviso(erroMsg(e),true);
 }
}
window.BRConferenciaOrdenar=ordenarConferencia;
window.BROrdenarConferenciaSelect=ordenarConferenciaSelect;
window.BRLimparDesvioConferencia=limparDesvioConferencia;
window.BRConferenciaPagina=function(delta){paginaConferencia=Math.max(1,paginaConferencia+delta);carregarConferencia()};

/* V4.0 - aplicacao automatica de ajustes em lotes sequenciais de ate 50.
   Nunca repete um lote apos erro de rede: pode haver commit parcial no CPS.
   A rotina de API valida permissao, saldo, reservas e versao em cada item. */
function cpsEmLotesStatus(texto,processados,total,aplicados,falhas){
 var painel=$("progressoAplicacaoCps");painel.hidden=false;
 $("textoProgressoCps").textContent=texto;
 $("barraProgressoCps").max=Math.max(1,total||1);
 $("barraProgressoCps").value=Math.min(total||1,processados||0);
 $("resumoProgressoCps").textContent=fmt(processados)+" / "+fmt(total)+" verificados | "+
  fmt(aplicados)+" concluidos | "+fmt(falhas)+" falha(s)";
}
function cpsExibirFalhas(erros){
 var p=$("detalhesFalhasCps"),caixa=$("listaFalhasCps");
 p.hidden=!erros.length;p.open=!!erros.length;
 caixa.innerHTML=erros.slice(0,300).map(function(row){
  var material=row.material||selecaoAplicarCps.get(row.id)||contagensRecontagem.find(function(x){return x.id===row.id});
  var codigo=material&&(material.codigo_interno||material.cod_produto);
  var titulo=codigo?String(codigo)+(material.produto?" | "+material.produto:""):
    (/^[a-f0-9]{32}$/i.test(String(row.id||""))?"Material":(row.id||"Lote"));
  var erro=String(row.erro||"Erro nao identificado");
  if(codigo&&erro.indexOf("Material "+codigo+": ")===0)erro=erro.slice(("Material "+codigo+": ").length);
  return "<div><b>"+esc(titulo)+"</b><br>"+esc(erro)+"</div>"
 }).join("")+(erros.length>300?"<p>Exibindo as primeiras 300 falhas.</p>":"");
}
function cpsPausar(){
 if(!aplicacaoCpsEmAndamento)return;
 pararCpsAposLote=true;
 $("btnPararAplicacaoCps").disabled=true;
 $("btnPararAplicacaoCps").textContent="Parada solicitada";
 aviso("Aguarde a conclusao do lote em execucao. Os proximos lotes nao serao enviados.");
}
window.BRPararAplicacaoCps=cpsPausar;

function consultaFiltradosCps(pagina){
 var url=new URL(conferirQuery(),API);
 url.searchParams.set("status","PENDENTE");
 url.searchParams.set("pagina",String(pagina));
 url.searchParams.set("limite","250");
 return url.pathname+"?"+url.searchParams.toString();
}
async function selecionarTodosFiltradosCps(){
 if(aplicacaoCpsEmAndamento||selecionandoFiltradosCps)return;
 if(!isGestor()||!aplicarCpsHabilitado||!conferenciaModoServidor){
  aviso("Aplicacao no CPS indisponivel ou API de conferencia desatualizada.",true);return
 }
 if($("statusConferencia").value!=="PENDENTE"){
  aviso("Selecione o status Pendentes antes de marcar todos os materiais filtrados.",true);return
 }
 var empresaAntes=empresa,urlInicial=consultaFiltradosCps(1);
 var encontrados=new Map(),totalGeral=0,pagina=1;
 selecionandoFiltradosCps=true;atualizarSelecaoRecontagem();
 $("btnSelecionarFiltradosCps").textContent="Consultando contagens...";
 try{
  while(true){
   if(empresa!==empresaAntes||consultaFiltradosCps(1)!==urlInicial){
    throw Error("Os filtros mudaram durante a selecao. Nenhum item foi selecionado.")
   }
   var endereco=new URL(urlInicial,API);
   endereco.searchParams.set("pagina",String(pagina));
   var d=await api(endereco.pathname+"?"+endereco.searchParams.toString());
   totalGeral=Number(d.total_filtrado==null?d.total:d.total_filtrado)||0;
   (d.contagens||[]).forEach(function(r){
    if(r.status==="PENDENTE"&&!r.segregado_reserva)encontrados.set(r.id,r)
   });
   $("quantidadeAplicarConferencia").textContent=
     fmt(encontrados.size)+" apto(s) localizados | "+fmt(totalGeral)+" no filtro";
   if(!d.tem_mais)break;
   pagina++;
   if(pagina>40)throw Error("A pesquisa excedeu 10.000 contagens. Restrinja os filtros.")
  }
  if(!encontrados.size){
   aviso("Nenhuma contagem pendente apta para aplicar neste filtro.",true);return
  }
  // Substitui a selecao anterior para nao misturar filtros/empresas diferentes.
  selecaoRecontagem.clear();selecaoAplicarCps.clear();
  encontrados.forEach(function(r,id){selecaoRecontagem.add(id);selecaoAplicarCps.set(id,r)});
  document.querySelectorAll("[data-recontagem]").forEach(function(el){
   el.checked=selecaoRecontagem.has(el.getAttribute("data-recontagem"));
  });
  aviso(fmt(encontrados.size)+" contagem(ns) apta(s) selecionada(s) de "+fmt(totalGeral)+
        ". Materiais abaixo da reserva foram excluidos. Confira e clique em Aplicar selecionados automaticamente.");
 }catch(e){aviso("Falha ao selecionar: "+erroMsg(e),true)}
 finally{
  selecionandoFiltradosCps=false;
  $("btnSelecionarFiltradosCps").textContent="Selecionar todos os pendentes filtrados";
  atualizarSelecaoRecontagem();
 }
}
window.BRSelecionarTodosFiltradosCps=selecionarTodosFiltradosCps;

async function aplicarLoteCps(){
 if(aplicacaoCpsEmAndamento||selecionandoFiltradosCps)return;
 if(!isGestor()||!aplicarCpsHabilitado){aviso("Aplicar no CPS esta bloqueado nas Regras ou no servidor.",true);return}
 if(!conferenciaModoServidor){aviso("Instale a API de conferencia V3.7 no servidor para a aplicacao em lotes.",true);return}
 var ids=[...selecaoAplicarCps.keys()],qtdTotal=ids.length,bloco=50;
 if(!qtdTotal){aviso("Selecione contagens PENDENTES e sem bloqueio de reserva.",true);return}
 if(new Set(ids).size!==ids.length){aviso("Existem contagens duplicadas na selecao.",true);return}
 var numeroLotes=Math.ceil(qtdTotal/bloco);
 if(!confirm("Aplicar "+fmt(qtdTotal)+" contagens em "+numeroLotes+
    " lote(s) automatico(s) de ate 50 itens?\nA aplicacao pode ser parcial. Itens aprovados nao sao desfeitos quando outro falha."))return;
 var frase="APLICAR "+qtdTotal;
 if(prompt("Confirme a conclusao das contagens e os ajustes de estoque quando necessarios. Digite exatamente "+frase,"")!==frase){
  aviso("Aplicacao cancelada. Nenhum ajuste foi enviado.",true);return
 }
 var empresaInicio=empresa,feitos=0,aplicados=0,falhas=[],parouPorErro=false;
 var b=$("btnAplicarLoteCps"),btnParar=$("btnPararAplicacaoCps");
 aplicacaoCpsEmAndamento=true;pararCpsAposLote=false;
 btnParar.hidden=false;btnParar.disabled=false;btnParar.textContent="Parar apos o lote atual";
 $("detalhesFalhasCps").hidden=true;$("listaFalhasCps").textContent="";
 b.disabled=true;b.textContent="Aplicando...";
 atualizarSelecaoRecontagem();
 var alertaNavegacao=function(event){event.preventDefault();event.returnValue=""};
 window.addEventListener("beforeunload",alertaNavegacao);
 cpsEmLotesStatus("Iniciando "+numeroLotes+" lote(s)...",0,qtdTotal,0,0);
 try{
  for(var pos=0;pos<ids.length;pos+=bloco){
   if(pararCpsAposLote)break;
   if(empresa!==empresaInicio){falhas.push({id:"Empresa",erro:"Empresa foi alterada; processamento interrompido."});break}
   var lote=ids.slice(pos,pos+bloco),atual=Math.floor(pos/bloco)+1;
   cpsEmLotesStatus("Aplicando lote "+atual+" de "+numeroLotes+"...",feitos,qtdTotal,aplicados,falhas.length);
   try{
    var r=await api("/brastorno/inventario/conferencias/aplicar-lote","POST",{
     cod_empresa:empresaInicio,ids:lote,confirmacao:"APLICAR "+lote.length
    });
    var retornos=r.resultados||[],falhasLote=r.falhas||[];
    aplicados+=Number(r.aplicados||retornos.length)||0;
    falhas.push(...falhasLote);
    retornos.forEach(function(x){selecaoRecontagem.delete(x.id);selecaoAplicarCps.delete(x.id)});
    feitos+=lote.length;
    cpsEmLotesStatus("Lote "+atual+" de "+numeroLotes+" concluido.",feitos,qtdTotal,aplicados,falhas.length);
    // Caso o servidor informe um numero aplicado sem IDs, atualizar antes de uma nova tentativa.
    if(Number(r.aplicados||0)>retornos.length){
     falhas.push({id:"Lote "+atual,erro:"Servidor nao identificou todos os IDs aplicados. Confira os ajustes antes de retomar."});
     parouPorErro=true;break;
    }
   }catch(e){
    // ERRO DE REDE = ESTADO INCERTO. Nunca reenviar o mesmo lote automaticamente.
    falhas.push({id:"Lote "+atual,erro:"Situacao incerta: "+erroMsg(e)+". Verifique no CPS antes de reenviar."});
    parouPorErro=true;break;
   }
  }
  var parou=pararCpsAposLote&&feitos<qtdTotal;
  cpsEmLotesStatus(parouPorErro?"PROCESSAMENTO INTERROMPIDO POR ERRO":
     parou?"PROCESSAMENTO INTERROMPIDO A PEDIDO":falhas.length?"PROCESSAMENTO CONCLUIDO COM FALHAS":"PROCESSAMENTO CONCLUIDO",
     feitos,qtdTotal,aplicados,falhas.length);
  cpsExibirFalhas(falhas);
  aviso(fmt(aplicados)+" contagem(ns) concluida(s) de "+fmt(qtdTotal)+
    " selecionado(s). "+fmt(falhas.length)+" falha(s)."+
    (feitos<qtdTotal?" "+fmt(qtdTotal-feitos)+" nao enviado(s).":"")+
    " Confira as pendencias na tela.",falhas.length>0||feitos<qtdTotal);
 }finally{
  aplicacaoCpsEmAndamento=false;
  window.removeEventListener("beforeunload",alertaNavegacao);
  b.textContent="Aplicar selecionados automaticamente";
  btnParar.disabled=true;btnParar.textContent="Parar apos o lote atual";
  atualizarSelecaoRecontagem();
  paginaConferencia=1;
  await carregarConferencia();
  atualizarProgresso();
 }
}
window.BRAplicarLoteCps=aplicarLoteCps;

function atualizarSelecaoRecontagem(){
 $("contadorRecontagem").textContent=selecaoRecontagem.size+" item(ns) selecionado(s) para recontagem";
 $("btnSolicitarRecontagem").disabled=aplicacaoCpsEmAndamento||selecaoRecontagem.size===0;
 $("acoesAplicarLoteCps").hidden=!aplicarCpsHabilitado;
 $("quantidadeAplicarConferencia").textContent=selecaoAplicarCps.size+" ajuste(s) pendente(s) apto(s) selecionado(s)";
 $("btnAplicarLoteCps").disabled=aplicacaoCpsEmAndamento||selecionandoFiltradosCps||!aplicarCpsHabilitado||selecaoAplicarCps.size===0;
 $("btnSelecionarFiltradosCps").disabled=aplicacaoCpsEmAndamento||selecionandoFiltradosCps||!aplicarCpsHabilitado;
}
function marcarRecontagem(id,marcado){
 if(aplicacaoCpsEmAndamento)return;
 var r=contagensRecontagem.find(function(x){return x.id===id});
 if(marcado){
   selecaoRecontagem.add(id);
   if(r&&r.status==="PENDENTE"&&!r.segregado_reserva)selecaoAplicarCps.set(id,r);
 }else{selecaoRecontagem.delete(id);selecaoAplicarCps.delete(id)}
 atualizarSelecaoRecontagem();
}
function selecionarTodasRecontagens(){
 if(aplicacaoCpsEmAndamento)return;
 document.querySelectorAll("[data-recontagem]").forEach(function(el){
  if(el.checked)return;
  el.checked=true;
  var id=el.getAttribute("data-recontagem");
  selecaoRecontagem.add(id);
  var r=contagensRecontagem.find(function(x){return x.id===id});
  if(r&&r.status==="PENDENTE"&&!r.segregado_reserva)selecaoAplicarCps.set(id,r);
 });
 atualizarSelecaoRecontagem();
}
function limparRecontagem(){
 if(aplicacaoCpsEmAndamento)return;
 selecaoRecontagem.clear();selecaoAplicarCps.clear();
 document.querySelectorAll("[data-recontagem]").forEach(function(el){el.checked=false});
 atualizarSelecaoRecontagem();
}
function recontarItem(id){
 limparRecontagem();
 marcarRecontagem(id,true);
 document.querySelectorAll("[data-recontagem]").forEach(function(el){
  el.checked=el.getAttribute("data-recontagem")===id;
 });
 $("tipoDestinoRecontagem").scrollIntoView({behavior:"smooth",block:"center"});
 $("tipoDestinoRecontagem").focus({preventScroll:true});
}
function erroRecontagem(texto){
 var painel=$("erroRecontagem");
 if(!painel){aviso(texto,true);return}
 painel.textContent=texto||"";
 painel.hidden=!texto;
 if(texto){aviso("Recontagem nao enviada: "+texto,true);painel.scrollIntoView({block:"nearest",behavior:"smooth"})}
}
function destinoRecontagem(){
 erroRecontagem("");
 var pessoa=$("tipoDestinoRecontagem").value==="usuario";
 $("pessoaRecontagemBloco").hidden=!pessoa;
 $("grupoRecontagemBloco").hidden=pessoa;
}
async function carregarDestinosRecontagem(){
 var eAgora=empresa;
 try{
  var [g,u]=await Promise.all([
   api("/brastorno/inventario/grupos?cod_empresa="+empresa),
   api("/brastorno/inventario/funcionarios")
  ]);
  if(eAgora!==empresa)return;
  equipes=g.grupos||[];usuariosInventario=u.usuarios||[];
  guardarEtiquetasFuncionarios(u);
  optionList($("pessoaRecontagem"),usuariosInventario.map(function(x){return {id:x,nome:nomeFuncionarioVisivel(x)}}),"","Selecione um usuario...");
  var destinoAnterior=$("grupoRecontagem").value;
  $("grupoRecontagem").innerHTML="<option value=''>Selecione um grupo...</option>";
  equipes.forEach(function(g){
   var membros=(g.integrantes||[]).length;
   var opt=document.createElement("option");
   opt.value=g.id;opt.textContent=puro(g.nome)+" ("+membros+" integrante"+(membros===1?"":"s")+")";
   opt.disabled=membros===0;
   if(!membros)opt.title="Adicione integrantes em Parametrizacoes";
   $("grupoRecontagem").add(opt);
  });
  if(destinoAnterior)$("grupoRecontagem").value=destinoAnterior;
 }catch(ex){aviso("Destinos de recontagem: "+erroMsg(ex),true)}
}
async function solicitarRecontagem(){
 erroRecontagem("");
 var ids=Array.from(selecaoRecontagem);
 if(ids.length<1||ids.length>100){erroRecontagem("Selecione de 1 a 100 contagens.");return}
 var porPessoa=$("tipoDestinoRecontagem").value==="usuario";
 var destino=porPessoa?$("pessoaRecontagem").value:$("grupoRecontagem").value;
 if(!destino){erroRecontagem("Escolha uma pessoa ou grupo para a recontagem.");return}
 var linhas=ids.map(function(id){return contagensRecontagem.find(function(x){return x.id===id})});
 if(linhas.some(function(x){return !x})){erroRecontagem("Atualize a Conferencia e selecione novamente.");return}
 var grupo=porPessoa?null:equipes.find(function(g){return g.id===destino});
 if(grupo&&!(grupo.integrantes||[]).length){
  erroRecontagem("O grupo "+grupo.nome+" nao tem integrantes. Adicione pessoas em Parametrizacoes antes de usar.");
  return;
 }
 for(var k=0;k<linhas.length;k++){
  var r=linhas[k],cod=r.codigo_interno||r.cod_produto;
  if(!porPessoa&&r.grupo_atribuido_atual&&r.grupo_atribuido_atual===destino){
   erroRecontagem("Material "+cod+": esse e o grupo atual. Selecione OUTRO grupo ou outra pessoa.");
   return;
  }
  if(porPessoa&&(
     String(r.usuario_atribuido_atual||"").toUpperCase()===destino.toUpperCase()||
     String(r.usuario||"").toUpperCase()===destino.toUpperCase())){
   erroRecontagem("Material "+cod+": "+destino+" ja foi responsavel pela contagem. Selecione outra pessoa.");
   return;
  }
 }
 var nomeDestino=porPessoa?destino:(grupo?grupo.nome:destino);
 if(!confirm("Solicitar recontagem de "+ids.length+" material(is) para "+nomeDestino+
  "?\nAs contagens anteriores permanecem no historico; nao altera o estoque CPS."))return;
 var body={cod_empresa:empresa,ids:ids,
  usuario:porPessoa?destino:"",
  grupo_id:porPessoa?"":destino,
  motivo:$("motivoRecontagem").value.trim()};
 try{
  $("btnSolicitarRecontagem").disabled=true;
  var resposta=await api("/brastorno/inventario/recontagens","POST",body);
  limparRecontagem();
  $("motivoRecontagem").value="";
  await carregarConferencia();atualizarProgresso();
  aviso(resposta.quantidade+" material(is) enviado(s) para recontagem de "+nomeDestino+".");
 }catch(ex){
  erroRecontagem(erroMsg(ex));
  atualizarSelecaoRecontagem();
 }
}
window.BRMarcarRecontagem=marcarRecontagem;
window.BRSelecionarTodasRecontagens=selecionarTodasRecontagens;
window.BRLimparRecontagem=limparRecontagem;
window.BRRecontarItem=recontarItem;
window.BRDestinoRecontagem=destinoRecontagem;
window.BRSolicitarRecontagem=solicitarRecontagem;

async function decidir(id,aplicar){
 if(aplicacaoCpsEmAndamento||selecionandoFiltradosCps){aviso("Ja existe um processamento em andamento.",true);return}
 if(aplicar&&!aplicarCpsHabilitado){aviso("Aplicar no CPS esta DESATIVADO em Parametrizacoes > 5. Regras.",true);return}
 if(!confirm(aplicar?"CONFIRMAR CONTAGEM? Se houver ajuste, o estoque sera atualizado no CPS e registrado no Kardex.":"Rejeitar esta contagem?"))return;
 var material=contagensRecontagem.find(function(x){return x.id===id})||selecaoAplicarCps.get(id);
 var codigo=material&&(material.codigo_interno||material.cod_produto);
 var titulo=codigo?String(codigo)+(material.produto?" | "+material.produto:""):"Material selecionado";
 var btnParar=$("btnPararAplicacaoCps");
 var alertaNavegacao=function(event){event.preventDefault();event.returnValue=""};
 if(aplicar){
  aplicacaoCpsEmAndamento=true;pararCpsAposLote=false;
  btnParar.disabled=true;btnParar.hidden=true;
  cpsExibirFalhas([]);
  atualizarSelecaoRecontagem();
  window.addEventListener("beforeunload",alertaNavegacao);
  cpsEmLotesStatus("Verificando "+titulo+"...",0,1,0,0);
  $("progressoAplicacaoCps").scrollIntoView({block:"nearest",behavior:"smooth"});
 }
 try{
  var acao=aplicar?"aplicar":"rejeitar";
  var retorno=await api("/brastorno/inventario/conferencias/"+encodeURIComponent(id)+"/"+acao+"?cod_empresa="+empresa,"POST",{});
  if(aplicar){
   var semAjuste=(retorno.resultado||{}).concluido_sem_ajuste===true;
   var mensagem=semAjuste?"Contagem concluida. Nenhum ajuste necessario no CPS.":"Contagem concluida no inventario.";
   cpsEmLotesStatus(titulo+" | "+mensagem,1,1,1,0);
   cpsExibirFalhas([]);
   selecaoRecontagem.delete(id);selecaoAplicarCps.delete(id);
   aviso(mensagem);
  }else{aviso("Contagem rejeitada.")}
 }catch(e){
  var mensagemErro=erroMsg(e);
  if(aplicar){
   var incerto=!e.http||e.http>=500;
   if(incerto)mensagemErro="Situacao incerta: "+mensagemErro+". Confira o CPS antes de tentar novamente.";
   cpsEmLotesStatus(incerto?"PROCESSAMENTO INTERROMPIDO":"CONTAGEM NAO CONCLUIDA",incerto?0:1,1,0,1);
   cpsExibirFalhas([{id:id,material:material,erro:mensagemErro}]);
   $("detalhesFalhasCps").open=true;
  }
  aviso(mensagemErro,true);
 }finally{
  if(aplicar){
   aplicacaoCpsEmAndamento=false;
   window.removeEventListener("beforeunload",alertaNavegacao);
   atualizarSelecaoRecontagem();
  }
  await carregarConferencia();
  atualizarProgresso();
 }
}
function csvExport(){
 var linhas=[["Empresa","Codigo","Produto","Unidade","Local","Saldo","Reservado","Preco Custo","Custo Fiscal","OS"]];
 itens.forEach(function(p){linhas.push([empresa,p.codigo_interno,p.produto,p.unidade,local(p),p.qtde_total,p.qtde_reservada,p.preco_custo,p.preco_custo_fiscal,
  (p.reservas_os||[]).map(function(r){return r.n_os||"SEM OS"}).join("; ")])});
 var csv="\ufeff"+linhas.map(function(row){return row.map(function(c){return '"'+String(c===null||c===undefined?"":c).replace(/"/g,'""')+'"'}).join(";")}).join("\r\n");
 var a=document.createElement("a"),url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8;"}));
 a.href=url;a.download="BRASTORNO_INVENTARIO_EMPRESA_"+empresa+".csv";document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
}
function logout(){localStorage.removeItem("brastorno_token");localStorage.removeItem("brastorno_usuario_nome");location.href="../login.html"}
window.BRFiltrar=aplicarFiltro;window.BRLimparFiltros=limparFiltros;window.BRToggleFiltros=togglePainelFiltros;

function optionList(sel,items,selected,placeholder){
 if(!sel)return;
 sel.innerHTML="<option value=''>"+esc(placeholder||"Selecione...")+"</option>";
 items.forEach(function(it){
  var obj=typeof it==="object"?it:{id:it,nome:it};
  var opt=document.createElement("option");
  opt.value=String(obj.id);opt.textContent=puro(obj.nome);
  sel.add(opt);
 });
 if(selected!==undefined)sel.value=selected;
}
async function carregarEquipes(){
 try{
  var res=await Promise.all([
    api("/brastorno/inventario/grupos?cod_empresa="+empresa),
    api("/brastorno/inventario/funcionarios"),
    api("/brastorno/inventario/tolerancias?cod_empresa="+empresa)
  ]);
  equipes=res[0].grupos||[];usuariosInventario=res[1].usuarios||[];
  guardarEtiquetasFuncionarios(res[1]);
  var grupoAntes=$("grupoEditar").value;
  optionList($("grupoEditar"),equipes,grupoAntes,"Selecione um grupo...");
  optionList($("destinoGrupo"),equipes,"","Selecione um grupo...");
  optionList($("destinoPessoa"),usuariosInventario.map(function(x){return {id:x,nome:nomeFuncionarioVisivel(x)}}),"","Selecione um usuario...");
  var grupoAtual=$("filtroGrupoAtribuido").value,usuarioAtual=$("filtroUsuarioAtribuido").value;
  optionList($("filtroGrupoAtribuido"),equipes,grupoAtual,"Todos os grupos");
  optionList($("filtroUsuarioAtribuido"),usuariosInventario.map(function(x){return {id:x,nome:nomeFuncionarioVisivel(x)}}),usuarioAtual,"Todos os usuarios");
  // Preserva a equipe selecionada ao recarregar a relacao de funcionarios.
  var grp=$("grupoEditar").value;
  if(grp){grupoEscolher()}else{
    membrosEquipeMarcados.clear();renderizarMembrosEquipe();
  }
  $("resumoGrupos").textContent=equipes.length+" grupo(s) configurado(s).";
  $("listaTolerancias").innerHTML=(res[2].tolerancias||[]).map(function(x){
   return "<span class='chip chip-tolerancia'>"+esc(x.unidade)+" | ±"+fmt(x.percentual)+"%</span>"
  }).join("")||"<p class='info-suave'>Nenhuma tolerancia salva.</p>";
  await carregarAtribuicoes();
 }catch(e){aviso("Configuracao de equipes: "+erroMsg(e),true)}
}
function grupoEscolher(){
 var g=equipes.find(function(x){return String(x.id)===String($("grupoEditar").value)});
 membrosEquipeMarcados=new Set((g&&g.integrantes)||[]);
 if($("buscarMembroEquipe"))$("buscarMembroEquipe").value="";
 renderizarMembrosEquipe();
}
function equipeMatch(u){
 var query=$("buscarMembroEquipe").value.trim().normalize("NFD")
   .replace(/[\u0300-\u036f]/g,"").toUpperCase();
 if(!query)return true;
 return nomeFuncionarioVisivel(u).normalize("NFD")
   .replace(/[\u0300-\u036f]/g,"").toUpperCase().includes(query);
}
function renderizarMembrosEquipe(){
 var escolhidos=Array.from(membrosEquipeMarcados).sort(function(a,b){
  return nomeFuncionarioVisivel(a).localeCompare(nomeFuncionarioVisivel(b),"pt-BR");
 });
 var filtrados=usuariosInventario.filter(equipeMatch);
 $("qtdMembrosFiltrados").textContent=filtrados.length+" encontrado(s)";
 $("qtdMembrosSelecionados").textContent=escolhidos.length+" selecionado(s)";
 $("usuariosGrupo").innerHTML=filtrados.map(function(u){
  return "<label class='equipe-membro"+(membrosEquipeMarcados.has(u)?" membro-marcado":"")+"'>"+
   "<input type='checkbox' data-grupo-usuario value='"+esc(u)+"' "+
   (membrosEquipeMarcados.has(u)?"checked":"")+
   " data-grupo-selecao='1'>"+
   "<span>"+esc(nomeFuncionarioVisivel(u))+"</span></label>";
 }).join("")||"<div class='equipe-sem-resultados'>Nenhum funcionario encontrado.</div>";
 // Remover chips pela posicao, evitando nomes e identificadores em JS inline.
 $("membrosSelecionados").innerHTML=escolhidos.map(function(u,i){
  return "<span class='equipe-chip'><span>"+esc(nomeFuncionarioVisivel(u))+"</span>"+
   "<button type='button' data-equipe-remover='"+i+"' aria-label='Remover integrante'>×</button></span>";
 }).join("")||"<div class='equipe-sem-resultados'>Nenhum integrante selecionado.</div>";
 $("usuariosGrupo").querySelectorAll("[data-grupo-selecao]").forEach(function(el){
   el.onchange=function(){grupoMarcar(el.value,el.checked)};
 });
 $("membrosSelecionados").querySelectorAll("[data-equipe-remover]").forEach(function(btn){
  btn.onclick=function(){
   var u=escolhidos[Number(btn.dataset.equipeRemover)];
   if(u!==undefined){membrosEquipeMarcados.delete(u);renderizarMembrosEquipe()}
  };
 });
}
function grupoMarcar(u,marcado){
 if(marcado)membrosEquipeMarcados.add(u);else membrosEquipeMarcados.delete(u);
 renderizarMembrosEquipe();
}
function filtrarMembrosEquipe(){renderizarMembrosEquipe()}
function marcarMembrosFiltrados(marcar){
 var filtro=usuariosInventario.filter(equipeMatch);
 if(marcar&&filtro.length>60&&!confirm("Selecionar "+filtro.length+" funcionarios encontrados?"))return;
 filtro.forEach(function(u){if(marcar)membrosEquipeMarcados.add(u);else membrosEquipeMarcados.delete(u)});
 renderizarMembrosEquipe();
}
window.BRGrupoMarcar=grupoMarcar;
window.BRFiltrarMembrosEquipe=filtrarMembrosEquipe;
window.BRMarcarMembrosFiltrados=marcarMembrosFiltrados;
async function grupoCriar(){
 var nome=$("nomeGrupo").value.trim();if(!nome){aviso("Informe o nome do grupo.",true);return}
 try{
  await api("/brastorno/inventario/grupos","POST",{cod_empresa:empresa,nome:nome});
  $("nomeGrupo").value="";
  aviso("Grupo criado. Inclua integrantes antes de distribuir materiais.");
  await carregarEquipes();
 }catch(e){aviso(erroMsg(e),true)}
}
async function membrosSalvar(){
 var gid=$("grupoEditar").value;
 if(!gid){aviso("Selecione um grupo.",true);return}
 var integrantes=Array.from(membrosEquipeMarcados);
 try{
  await api("/brastorno/inventario/grupos/"+encodeURIComponent(gid)+"/integrantes","POST",
   {cod_empresa:empresa,integrantes:integrantes});
  aviso("Integrantes salvos.");await carregarEquipes();$("grupoEditar").value=gid;grupoEscolher();
 }catch(e){aviso(erroMsg(e),true)}
}
function destinoTipo(){
 var grupo=$("destinoTipo").value==="grupo";
 $("destinoGrupoWrap").hidden=!grupo;
 $("destinoPessoaWrap").hidden=grupo;
}
async function distribuir(){
 var tipo=$("destinoTipo").value;
 var grupo=tipo==="grupo"?$("destinoGrupo").value:"";
 var usuario=tipo==="usuario"?$("destinoPessoa").value:"";
 if(!grupo&&!usuario){aviso("Selecione um grupo ou usuario.",true);return}
 var codes=$("codigosDistribuicao").value.trim();
 var vals=codes?codes.split(/[\s,;\n]+/).filter(Boolean).map(Number):[];
 if(vals.some(function(n){return !Number.isInteger(n)||n<=0})){aviso("Codigos de produtos invalidos.",true);return}
 var filtros={};
 camposFiltros.forEach(function(k){var x=$("dist_"+k);if(x&&x.value)filtros[k]=x.value});
 if($("distMetodoReposicao").value!=="")filtros.metodo_reposicao=$("distMetodoReposicao").value;
 var busca=$("buscaDistribuicao").value.trim();
 if(!codes&&!busca&&!Object.keys(filtros).length){aviso("Informe produtos ou filtros para distribuir.",true);return}
 if(!confirm("Atribuir materiais selecionados? Itens ja atribuidos serao ignorados."))return;
 try{
  var d=await api("/brastorno/inventario/atribuicoes","POST",
   {cod_empresa:empresa,usuario:usuario,grupo_id:grupo,cod_produtos:vals,filtros:filtros,busca:busca});
  aviso(d.atribuidos+" materiais atribuidos. "+d.ignorados+" ignorados.");
  $("codigosDistribuicao").value="";previewSelecionados.clear();await carregarDisponiveis();atualizarProgresso();
 }catch(e){aviso(erroMsg(e),true)}
}
function filtrosDistribuicao(){
 return {status:$("statusAtribuicao").value,
         grupo_id:$("filtroGrupoAtribuido").value,
         usuario:$("filtroUsuarioAtribuido").value};
}
function filtrosAtribuicaoAlterados(){
 selecaoAtrib.clear();carregarAtribuicoes();
}
function alternarSelecao(codigo,ativo){
 if(ativo)selecaoAtrib.add(Number(codigo));else selecaoAtrib.delete(Number(codigo));
 atualizarBarraRemocao();
}
function selecionarVisiveis(marcar){
 listaAtribAtual.filter(function(r){return r.status==="ATRIBUIDO"}).forEach(function(r){
  if(marcar)selecaoAtrib.add(Number(r.cod_produto));else selecaoAtrib.delete(Number(r.cod_produto));
 });
 document.querySelectorAll("[data-check-atribuicao]").forEach(function(c){c.checked=marcar});
 atualizarBarraRemocao();
}
function atualizarBarraRemocao(){
 var filtros=filtrosDistribuicao(),grupoOuUsuario=!!(filtros.grupo_id||filtros.usuario);
 $("contadorSelecaoAtrib").textContent=selecaoAtrib.size+" material(is) selecionado(s)";
 $("btnRemoverSelecionados").disabled=selecaoAtrib.size===0;
 $("btnRemoverFiltrados").disabled=!grupoOuUsuario||!(listaAtribAtual.length);
}
async function carregarAtribuicoes(){
 var serial=++consultaAtribSerial,eAtual=empresa;
 try{
  var filtros=filtrosDistribuicao();
  var query="/brastorno/inventario/atribuicoes?cod_empresa="+eAtual+
    "&status="+filtros.status+"&limite=120"+parametrosFiltros();
  if(filtros.grupo_id)query+="&grupo_atribuido="+encodeURIComponent(filtros.grupo_id);
  if(filtros.usuario)query+="&usuario_atribuido="+encodeURIComponent(filtros.usuario);
  var d=await api(query);
  if(serial!==consultaAtribSerial||eAtual!==empresa)return;
  listaAtribAtual=d.atribuicoes||[];
  selecaoAtrib.clear();
  var out="<div class='tabela'><table><thead><tr>"+
    "<th><input type='checkbox' aria-label='Selecionar exibidos para remocao' onchange='BRSelecionarVisiveis(this.checked)'></th>"+
    "<th>Codigo</th><th>Material</th><th>Usuario / Grupo</th><th>Status</th><th>Acao</th></tr></thead><tbody>";
  listaAtribAtual.forEach(function(r){
   var apto=r.status==="ATRIBUIDO";
   out+="<tr><td>"+(apto?"<input type='checkbox' data-check-atribuicao onchange='BRSelecionar("+r.cod_produto+",this.checked)' aria-label='Selecionar material'>":"")+"</td>"+
   "<td>"+esc(r.codigo_interno||r.cod_produto)+"</td><td>"+esc(r.produto)+"</td>"+
   "<td>"+esc(r.usuario||r.grupo_nome||"")+"</td><td>"+esc(r.status)+"</td>"+
   "<td>"+(apto?"<button class='mini' onclick='BRDesatribuir("+r.cod_produto+")'>Remover</button>":"")+"</td></tr>";
  });
  $("listaAtribuicoes").innerHTML=out+(listaAtribAtual.length?"":"<tr><td colspan='6'>Sem materiais neste filtro.</td></tr>")+
   "</tbody></table></div><p class='info-suave'>"+fmt(d.total)+" materiais. Exibindo ate 120. Removiveis: "+fmt(d.removiveis||0)+".</p>";
  $("limiteRemocao").textContent="Apenas atribuicoes nao contadas podem ser removidas. Ate 500 selecionados ou 2.000 filtrados.";
  atualizarBarraRemocao();
  $("btnRemoverFiltrados").disabled=!(d.removiveis>0)||!(filtros.grupo_id||filtros.usuario);
 }catch(e){if(serial===consultaAtribSerial)$("listaAtribuicoes").textContent=erroMsg(e)}
}
async function removerLote(todos){
 var filtros=filtrosDistribuicao(),itens=[...selecaoAtrib];
 if(todos&&!(filtros.grupo_id||filtros.usuario)){aviso("Selecione um grupo de contagem ou usuario para remover todos.",true);return}
 if(!todos&&!itens.length){aviso("Marque os materiais que deseja remover.",true);return}
 if(!todos&&itens.length>500){aviso("Maximo de 500 materiais selecionados por operacao.",true);return}
 var descricao=todos?"TODOS OS MATERIAIS AINDA NAO CONTADOS DO GRUPO/USUARIO FILTRADO":itens.length+" materiais selecionados";
 if(!confirm("REMOVER ATRIBUICOES: "+descricao+"?\nNao remove materiais ja contados.\nEsta acao NAO altera o estoque no CPS."))return;
 var payload={cod_empresa:empresa,cod_produtos:todos?[]:itens,
   grupo_id:filtros.grupo_id,usuario_atribuido:filtros.usuario,todos_filtrados:!!todos,
   busca:$("pesquisa").value.trim(),filtros:{}};
 camposFiltros.forEach(function(k){if(filtrosAtivos[k])payload.filtros[k]=filtrosAtivos[k]});
 if(metodoReposicao!=="")payload.filtros.metodo_reposicao=metodoReposicao;
 try{
  $("btnRemoverSelecionados").disabled=true;$("btnRemoverFiltrados").disabled=true;
  var r=await api("/brastorno/inventario/atribuicoes/remover-lote","POST",payload);
  aviso(r.removidos+" atribuicao(oes) removida(s). Nenhum estoque alterado.");
  await carregarAtribuicoes();
 }catch(e){aviso(erroMsg(e),true);atualizarBarraRemocao()}
}
window.BRFiltroAtribuicoes=filtrosAtribuicaoAlterados;
window.BRSelecionar=alternarSelecao;
window.BRSelecionarVisiveis=selecionarVisiveis;
window.BRRemoverLote=removerLote;

async function desatribuir(codigo){
 if(!confirm("Remover a atribuicao do produto "+codigo+"?"))return;
 try{
  await api("/brastorno/inventario/atribuicoes/remover","POST",{cod_empresa:empresa,cod_produto:codigo});
  aviso("Material removido da distribuicao.");carregarAtribuicoes();
 }catch(e){aviso(erroMsg(e),true)}
}
async function toleranciaSalvar(){
 var un=$("tolUnidade").value.trim().toUpperCase();
 var pct=$("tolPercentual").value;
 if(!un||pct===""||!Number.isFinite(Number(pct))){aviso("Informe unidade e percentual.",true);return}
 try{
  await api("/brastorno/inventario/tolerancias","POST",{cod_empresa:empresa,unidade:un,percentual:Number(pct)});
  $("tolUnidade").value="";$("tolPercentual").value="";
  aviso("Tolerancia salva.");await carregarEquipes();
 }catch(e){aviso(erroMsg(e),true)}
}
window.BRDistFiltrar=aplicarFiltroDist;

/* Parametrizacoes V3.1: cinco etapas independentes */
function paramAba(id){
 var validos=["distribuir","distribuidos","equipes","tolerancias","regras","posicoes"];
 if(validos.indexOf(id)<0)return;
 paramAbaAtual=id;
 validos.forEach(function(k){
  var node=$("param_"+k);if(node)node.hidden=(k!==id);
 });
 document.querySelectorAll("[data-param-aba]").forEach(function(x){
  var ativa=x.getAttribute("data-param-aba")===id;
  x.classList.toggle("ativa",ativa);x.setAttribute("aria-selected",String(ativa));
 });
 if(id==="distribuir")carregarDisponiveis();
 else if(id==="distribuidos")carregarAtribuicoes();
 else if(id==="regras"){carregarPermissaoCps();listarLinksContagem()}
 else if(id==="posicoes"){listarLinksPosicoes()}
}
function previewParams(){
 var q="/brastorno/inventario/disponiveis?cod_empresa="+empresa+
  "&pagina="+previewPagina+"&limite=50"+
  "&busca="+encodeURIComponent($("buscaDistribuicao").value.trim());
 camposFiltros.forEach(function(k){if(filtrosDist[k])q+="&"+k+"="+encodeURIComponent(filtrosDist[k])});
 if(filtrosDist.metodo_reposicao!==undefined&&filtrosDist.metodo_reposicao!=="")q+="&metodo_reposicao="+encodeURIComponent(filtrosDist.metodo_reposicao||"");
 return q;
}
function contarSelecionadosPreview(){
 $("previewSelecionados").textContent=previewSelecionados.size+" material(is) selecionado(s)";
 $("btnAtribuirSelecionados").disabled=previewSelecionados.size===0;
}
function escolherPreview(codigo,checked){
 if(checked)previewSelecionados.add(Number(codigo));else previewSelecionados.delete(Number(codigo));
 contarSelecionadosPreview();
}
function marcarPaginaPreview(){
 previewMateriais.forEach(function(x){previewSelecionados.add(Number(x.cod_produto))});
 document.querySelectorAll("[data-preview-cod]").forEach(function(x){x.checked=true});
 contarSelecionadosPreview();
}
function limparPreview(){
 previewSelecionados.clear();
 document.querySelectorAll("[data-preview-cod]").forEach(function(x){x.checked=false});
 contarSelecionadosPreview();
}
function trocarPaginaPreview(delta){
 previewPagina=Math.max(1,previewPagina+delta);
 carregarDisponiveis();
}
async function carregarDisponiveis(){
 var request=++seriePreview,eAtual=empresa;
 if(aba!=="parametrizacoes"||paramAbaAtual!=="distribuir")return;
 $("listaDisponiveis").innerHTML="<div class='carregando'>Buscando materiais disponiveis...</div>";
 try{
  var d=await api(previewParams());
  if(request!==seriePreview||eAtual!==empresa||paramAbaAtual!=="distribuir")return;
  previewMateriais=d.produtos||[];
  $("resumoDisponiveis").innerHTML="<strong>"+fmt(d.total)+" material(is) sem atribuicao</strong>"+
    "<span> | Deposito 1 | Pagina "+previewPagina+"</span>";
  var html="<div class='tabela preview-tabela'><table><thead><tr><th><input type='checkbox' aria-label='Marcar pagina' onchange='BRPreviewMarcarTodos()'></th>"+
   "<th>Codigo</th><th>Material</th><th>Unid.</th><th>Local</th><th>Origem</th></tr></thead><tbody>";
  previewMateriais.forEach(function(p){
    var cod=Number(p.cod_produto),origem=({"0":"Compras","1":"Producao propria","2":"Producao terceiros"})[String(p.metodo_reposicao)]||"Outro";
    html+="<tr><td><input type='checkbox' data-preview-cod='"+cod+"' "+
      (previewSelecionados.has(cod)?"checked":"")+
      " onchange='BRPreviewSelecionar("+cod+",this.checked)'></td>"+
      "<td><b>"+esc(p.codigo_interno||cod)+"</b></td>"+
      "<td class='produto'>"+esc(p.produto)+"</td>"+
      "<td>"+esc(p.unidade||"")+"</td>"+
      "<td>"+esc(p.local_estoque||"Sem local informado")+"</td>"+
      "<td>"+esc(origem)+"</td></tr>";
  });
  $("listaDisponiveis").innerHTML=html+(previewMateriais.length?"":"<tr><td colspan='6'>"+
    (d.total===0?"Nenhum material livre para atribuicao neste filtro. Consulte 'Distribuidos' ou limpe os filtros.":"Sem materiais nesta pagina.")+
    "</td></tr>")+"</tbody></table></div>";
  $("paginacaoDisponiveis").innerHTML="<span>Pagina "+previewPagina+" | "+fmt(d.total)+" materiais</span>"+
    "<button "+(previewPagina===1?"disabled":"")+" onclick='BRPreviewPagina(-1)'>Anterior</button>"+
    "<button "+(!d.tem_mais?"disabled":"")+" onclick='BRPreviewPagina(1)'>Proxima</button>";
  contarSelecionadosPreview();
 }catch(e){
  if(request!==seriePreview)return;
  $("resumoDisponiveis").textContent="Nao foi possivel consultar materiais livres.";
  $("listaDisponiveis").innerHTML="<div class='erro-caixa'>"+esc(erroMsg(e))+
   "<br>Confira se a API do inventario V3.1 esta instalada.</div>";
  $("paginacaoDisponiveis").innerHTML="";
 }
}
function destinoSelecionado(){
 var grupo=$("destinoTipo").value==="grupo";
 var grupoId=grupo?$("destinoGrupo").value:"";
 var usuario=grupo?"":$("destinoPessoa").value;
 if(!grupoId&&!usuario){aviso("Selecione o grupo ou a pessoa responsavel.",true);return null}
 return {grupo_id:grupoId,usuario:usuario};
}
async function distribuirSelecionados(){
 var dest=destinoSelecionado(),codigos=[...previewSelecionados];
 if(!dest||!codigos.length)return;
 if(codigos.length>2000){aviso("Maximo de 2000 materiais por envio.",true);return}
 if(!confirm("Atribuir "+codigos.length+" materiais selecionados?"))return;
 try{
  $("btnAtribuirSelecionados").disabled=true;
  var d=await api("/brastorno/inventario/atribuicoes","POST",
    {cod_empresa:empresa,...dest,cod_produtos:codigos,filtros:{},busca:""});
  previewSelecionados.clear();previewPagina=1;
  aviso(d.atribuidos+" materiais atribuidos. "+d.ignorados+" ja atribuidos.");
  await carregarDisponiveis();atualizarProgresso();
 }catch(e){aviso(erroMsg(e),true);contarSelecionadosPreview()}
}
async function distribuirFiltrados(){
 var dest=destinoSelecionado();if(!dest)return;
 var filtros={};
 camposFiltros.forEach(function(k){if(filtrosDist[k])filtros[k]=filtrosDist[k]});
 if(filtrosDist.metodo_reposicao!==undefined&&filtrosDist.metodo_reposicao!=="")filtros.metodo_reposicao=filtrosDist.metodo_reposicao;
 var busca=$("buscaDistribuicao").value.trim();
 if(!busca&&!Object.keys(filtros).length){
  aviso("Selecione um filtro ou pesquise antes de atribuir em lote.",true);return;
 }
 if(!confirm("Atribuir todos os materiais do filtro ate 2000? Materiais ja atribuidos serao ignorados."))return;
 try{
  var d=await api("/brastorno/inventario/atribuicoes","POST",
    {cod_empresa:empresa,...dest,cod_produtos:[],filtros:filtros,busca:busca});
  previewSelecionados.clear();previewPagina=1;
  aviso(d.atribuidos+" materiais atribuidos. "+d.ignorados+" ja atribuidos.");
  await carregarDisponiveis();atualizarProgresso();
 }catch(e){aviso(erroMsg(e),true)}
}
/* Indicadores consolidados da empresa, sem depender da paginacao */
async function atualizarProgresso(){
 var empresaInicio=empresa;
 $("progressoInfo").textContent="Atualizando indicadores...";
 try{
  var p=await api("/brastorno/inventario/progresso?cod_empresa="+empresaInicio);
  if(empresa!==empresaInicio)return;
  var keys={
   pTotal:"total_materiais",pReservados:"com_reserva",pSemReserva:"sem_reserva",
   pAtribuidos:"atribuidos",pSemAtribuir:"sem_atribuir",
   pContados:"contados",pInventariados:"inventariados",
   pConferencia:"em_conferencia",pRecontagens:"recontagens"
  };
  Object.keys(keys).forEach(function(k){$(k).textContent=fmt(p[keys[k]])});
  $("progressoSubtitulo").textContent="Empresa "+empresa+" | Deposito 1 | Totais completos";
  $("pctContados").textContent=fmt(p.pct_contado)+"%";
  $("pctInventariados").textContent=fmt(p.pct_inventariado)+"%";
  $("barraContados").style.width=Math.max(0,Math.min(100,p.pct_contado||0))+"%";
  $("barraInventariados").style.width=Math.max(0,Math.min(100,p.pct_inventariado||0))+"%";
  $("progressoInfo").textContent="Clique nos indicadores para ver os materiais. Contados inclui rejeitados e recontagens;"+
   " inventariados ja foram concluidos, com ajuste no CPS quando necessario; em conferencia significa pendente. Os indicadores se sobrepoem.";
 }catch(e){$("progressoInfo").textContent="Indicadores indisponiveis: "+erroMsg(e)+
   ". Instale o modulo V3.1 na API."}
}

/* Contagem V3.5: links publicos controlados por gestor */
var linkPublicoAtual="";
function horarioBrasiliaLink(valor,expira){
 if(!valor)return "";
 try{
  var instante=new Date(valor);
  if(!Number.isFinite(instante.getTime()))return String(valor);
  if(expira)instante=new Date(instante.getTime()-1000);
  return new Intl.DateTimeFormat("pt-BR",{
    timeZone:"America/Sao_Paulo",day:"2-digit",month:"2-digit",year:"numeric",
    hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"
  }).format(instante);
 }catch(e){return String(valor)}
}
async function listarLinksContagem(){
 if(!isGestor())return;
 var emp=empresa,el=$("listaLinksContagem");if(!el)return;
 el.textContent="Carregando links autorizados...";
 try{
  var d=await api("/brastorno/inventario/links-contagem?cod_empresa="+empresa);
  if(emp!==empresa)return;
  var lista=d.links||[];
  if(!lista.length){el.textContent="Nenhum link criado nesta empresa.";return}
  var out="<p class='info-suave'>Datas e horarios de Brasilia | Valido ate 23:59:59 da data informada.</p><div class='tabela'><table><thead><tr><th>Criado em (Brasilia)</th><th>Valido ate (Brasilia)</th><th>Responsavel</th><th>Status</th><th>Acao</th></tr></thead><tbody>";
  lista.forEach(function(r){
   out+="<tr><td>"+esc(r.criado_em_br||horarioBrasiliaLink(r.criado_em,false))+"</td><td>"+esc(r.expira_em_br||horarioBrasiliaLink(r.expira_em,true))+"</td>"+
    "<td>"+esc(r.criado_por)+"</td><td>"+(r.ativo?"<span class='link-ativo'>Ativo</span>":"Encerrado")+"</td>"+
    "<td>"+(r.ativo?"<button class='mini botao-perigo' type='button' onclick='BRRevogarLinkContagem(\""+esc(r.id)+"\")'>Revogar link</button>":"")+"</td></tr>";
  });
  el.innerHTML=out+"</tbody></table></div>";
 }catch(e){if(emp===empresa)el.textContent="Links indisponiveis: "+erroMsg(e)+". Instale a API V3.5."}
}
async function gerarLinkContagem(){
 if(!isGestor()){aviso("Acesso exclusivo do gestor.",true);return}
 var btn=$("btnGerarLinkContagem"),emp=empresa;
 btn.disabled=true;
 try{
  var res=await api("/brastorno/inventario/links-contagem","POST",
    {cod_empresa:empresa,dias:Number($("diasLinkContagem").value||7)});
  if(emp!==empresa)return;
  linkPublicoAtual="https://consultoriarf.net/brastorno/inventario/contagem/?acesso="+encodeURIComponent(res.token);
  $("linkGeradoContagem").hidden=false;
  $("campoLinkContagem").value=linkPublicoAtual;
  aviso("Link valido ate "+(res.expira_em_br||horarioBrasiliaLink(res.expira_em,true))+" (horario de Brasilia). Copie para enviar aos funcionarios.");
  await listarLinksContagem();
 }catch(e){aviso("Nao foi possivel gerar o link: "+erroMsg(e),true)}
 finally{btn.disabled=false}
}
async function copiarLinkContagem(){
 var link=$("campoLinkContagem").value;
 if(!link){aviso("Gere um link antes de copiar.",true);return}
 try{
  if(navigator.clipboard&&window.isSecureContext){
    await navigator.clipboard.writeText(link);
    aviso("Link copiado. Encaminhe somente aos funcionarios autorizados.");
  }else{
    $("campoLinkContagem").focus();$("campoLinkContagem").select();
    document.execCommand("copy");aviso("Link selecionado e copiado.");
  }
 }catch(e){aviso("Selecione o link e copie manualmente.",true)}
}
async function revogarLinkContagem(id){
 if(!confirm("Revogar este link? Todos os contadores que usarem ele perderao acesso, inclusive sessoes abertas."))return;
 try{
  await api("/brastorno/inventario/links-contagem/"+encodeURIComponent(id)+
       "/revogar?cod_empresa="+empresa,"POST",{});
  aviso("Link revogado.");
  await listarLinksContagem();
 }catch(e){aviso(erroMsg(e),true)}
}
window.BRGerarLinkContagem=gerarLinkContagem;
window.BRCopiarLinkContagem=copiarLinkContagem;
window.BRListarLinksContagem=listarLinksContagem;
window.BRRevogarLinkContagem=revogarLinkContagem;


var empresaLinkPosicoes=0;
async function listarLinksPosicoes(){
 if(!isGestor())return;
 var emp=empresa,el=$("listaLinksPosicoes");
 if(empresaLinkPosicoes!==emp){$("linkGeradoPosicoes").hidden=true;$("campoLinkPosicoes").value="";empresaLinkPosicoes=emp;}
 el.textContent="Carregando links...";
 try{
  var d=await api("/brastorno/inventario/posicoes/links?cod_empresa="+emp);
  if(emp!==empresa)return;
  el.replaceChildren();
  if(!d.links.length){el.textContent="Nenhum link criado.";return}
  d.links.forEach(function(r){
   var linha=document.createElement("div");linha.className="config-flex";
   var txt=document.createElement("span");txt.textContent="Criado por "+r.criado_por+" | Valido ate "+horarioBrasiliaLink(r.expira_em,false)+" | "+(r.ativo?"Ativo":"Encerrado");
   linha.append(txt);
   if(r.ativo){var btn=document.createElement("button");btn.type="button";btn.className="mini botao-perigo";btn.textContent="Revogar";btn.onclick=async function(){
    if(!confirm("Revogar este link de posicoes?"))return;
    try{await api("/brastorno/inventario/posicoes/links/"+encodeURIComponent(r.id)+"/revogar?cod_empresa="+emp,"POST",{});if(emp===empresa)listarLinksPosicoes()}catch(e){aviso(erroMsg(e),true)}
   };linha.append(btn)}
   el.append(linha);
  });
 }catch(e){if(emp===empresa)el.textContent="API de posicoes indisponivel. Instale o modulo de posicoes no servidor. "+erroMsg(e)}
}
window.BRListarLinksPosicoes=listarLinksPosicoes;
window.BRGerarLinkPosicoes=async function(){
 if(!isGestor())return;
 var emp=empresa,btn=$("btnGerarLinkPosicoes");btn.disabled=true;
 try{
  var r=await api("/brastorno/inventario/posicoes/links","POST",{cod_empresa:emp,dias:Number($("diasLinkPosicoes").value)});
  if(emp!==empresa)return;
  $("campoLinkPosicoes").value=new URL("./posicoes/#acesso="+encodeURIComponent(r.token),location.href).href;
  $("linkGeradoPosicoes").hidden=false;empresaLinkPosicoes=emp;
  aviso("Link de posicoes criado.");await listarLinksPosicoes();
 }catch(e){aviso(erroMsg(e),true)}finally{btn.disabled=false}
};
window.BRCopiarLinkPosicoes=async function(){
 var campo=$("campoLinkPosicoes");
 if(!campo.value)return;
 try{await navigator.clipboard.writeText(campo.value);aviso("Link copiado.")}catch(e){campo.select();aviso("Selecione e copie o link.")}
};
window.BRParamAba=paramAba;
window.BRPreviewRecarregar=function(){previewPagina=1;carregarDisponiveis()};
window.BRPreviewMarcarTodos=marcarPaginaPreview;
window.BRPreviewLimpar=limparPreview;
window.BRPreviewSelecionar=escolherPreview;
window.BRPreviewPagina=trocarPaginaPreview;
window.BRDistribuirSelecionados=distribuirSelecionados;
window.BRDistribuirFiltrados=distribuirFiltrados;
window.BRAtualizarProgresso=atualizarProgresso;


/* V3.2 - itens contados, detalhes de cada KPI e descartes de testes com auditoria */
function atualizarSelecionadosContados(){
 var total=contadosSelecionados.size;
 $("selecionadosContados").textContent=total+" material(is) selecionado(s)";
 $("btnRecontarContados").disabled=!total;
 $("btnLimparContados").disabled=!total;
}
function selecionarContado(codigo,marcar){
 var p=contadosAtuais.find(function(x){return Number(x.cod_produto)===Number(codigo)});
 if(marcar&&p)contadosSelecionados.set(Number(codigo),p);
 else contadosSelecionados.delete(Number(codigo));
 atualizarSelecionadosContados();
}
function marcarPaginaContados(){
 contadosAtuais.forEach(function(p){contadosSelecionados.set(Number(p.cod_produto),p)});
 document.querySelectorAll("[data-contado-check]").forEach(function(el){el.checked=true});
 atualizarSelecionadosContados();
}
function desmarcarContados(){
 contadosSelecionados.clear();
 document.querySelectorAll("[data-contado-check]").forEach(function(el){el.checked=false});
 atualizarSelecionadosContados();
}
var colunasContados=[
 ["codigo","Codigo","texto"],["produto","Material","texto"],["unidade","Unid.","texto"],
 ["contador","Contador","texto"],["saldo","Saldo CPS<br>na contagem","numero"],["contado","Contado","numero"],
 ["diferenca","Diferenca","numero"],["desvio","Desvio","numero"],["custo","Custo unit.","numero"],
 ["impacto","Impacto custo","numero"],["status","Status","status"],["contagens","Contagens","numero"],
 ["ajuste","Ja ajustou CPS?","ajuste"]
];
var filtrosColunasContados={},ordemContados="codigo",direcaoContados="asc",contadosApi48=false,colunaMenuContados="";
var opTextoContados=[["contem","Contem"],["nao_contem","Nao contem"],["igual","Igual a"],["diferente","Diferente de"],["vazio","Vazio"],["nao_vazio","Nao vazio"]];
var opNumeroContados=[["igual","Igual a"],["diferente","Diferente de"],["maior","Maior que"],["maior_igual","Maior ou igual"],["menor","Menor que"],["menor_igual","Menor ou igual"],["entre","Entre"],["vazio","Sem valor"],["nao_vazio","Com valor"]];
var enumContados={status:[["APLICADA","Concluida"],["PENDENTE","Pendente"],["REJEITADA","Rejeitada"],["RECONTAGEM_SOLICITADA","Recontagem solicitada"]],
 ajuste:[["SIM","Sim"],["NAO","Nao"],["NAO_NECESSARIO","Nao necessario"]]};
function colunaContados(chave){return colunasContados.find(function(c){return c[0]===chave})}
function nomeColunaContados(chave){var c=colunaContados(chave);return c?c[1].replace("<br>"," "):chave}
function colunasContadosAtivas(){return Object.keys(filtrosColunasContados).length>0||ordemContados!=="codigo"||direcaoContados!=="asc"}
function paramsColunasContados(){
 return "&colunas="+encodeURIComponent(JSON.stringify(filtrosColunasContados))+"&ordem="+encodeURIComponent(ordemContados)+"&direcao="+direcaoContados;
}
function atualizarResumoColunasContados(){
 var el=$("resumoFiltrosColunasContados");if(!el)return;
 var chaves=Object.keys(filtrosColunasContados);
 el.textContent=chaves.length?chaves.length+" filtro(s): "+chaves.map(nomeColunaContados).join(", "):"";
 $("limparFiltrosColunasContados").disabled=!colunasContadosAtivas();
 $("filtrosColunasContadosBarra").hidden=!contadosApi48;
 $("btnExportarContados").disabled=!contadosApi48&&colunasContadosAtivas();
}
function cabecalhosContados(){
 return "<th>Selecionar</th>"+colunasContados.map(function(c){
  var chave=c[0],ativa=ordemContados===chave,filtrado=!!filtrosColunasContados[chave];
  if(!contadosApi48)return "<th>"+c[1]+"</th>";
  var nome=nomeColunaContados(chave),sort=ativa?(direcaoContados==="asc"?"ascending":"descending"):"none";
  return "<th aria-sort='"+sort+"' class='contados-th-coluna"+(filtrado?" coluna-filtrada":"")+"'><div class='contados-th-flex'>"+
   "<button type='button' class='contados-ordenar"+(ativa?" ordenacao-ativa":"")+"' title='Ordenar por "+esc(nome)+"' onclick='BROrdenarColunaContados(\""+chave+"\")'>"+c[1]+
   "<span aria-hidden='true' class='seta-ordem-contados'>"+(ativa?(direcaoContados==="asc"?"&#9650;":"&#9660;"):"&#8597;")+"</span></button>"+
   "<button type='button' class='contados-btn-filtro"+(filtrado?" filtro-ativo":"")+"' data-filtro-coluna='"+chave+"' title='Filtrar "+esc(nome)+"' aria-label='Filtrar "+esc(nome)+"' aria-expanded='false' onclick='BRAbrirFiltroColunaContados(\""+chave+"\",this)'><span class='contados-funil' aria-hidden='true'></span></button></div></th>";
 }).join("")+"<th>Acoes</th>";
}
function fecharFiltroColunaContados(foco){
 var menu=$("menuFiltroColunaContados");
 if(!menu)return;
 if(colunaMenuContados){
  var btn=document.querySelector("[data-filtro-coluna='"+colunaMenuContados+"']");
  if(btn){btn.setAttribute("aria-expanded","false");if(foco)btn.focus()}
 }
 colunaMenuContados="";menu.hidden=true;
}
function ordenarColunaContados(chave){
 if(!contadosApi48||!colunaContados(chave))return;
 fecharFiltroColunaContados();
 if(ordemContados===chave)direcaoContados=direcaoContados==="asc"?"desc":"asc";
 else{ordemContados=chave;direcaoContados="asc"}
 contadosPagina=1;carregarContados()
}
function abrirFiltroColunaContados(chave,btn){
 var c=colunaContados(chave),menu=$("menuFiltroColunaContados");
 if(!c||!menu||!contadosApi48)return;
 if(colunaMenuContados===chave&&!menu.hidden){fecharFiltroColunaContados(true);return}
 fecharFiltroColunaContados();
 colunaMenuContados=chave;
 btn.setAttribute("aria-expanded","true");
 var anterior=filtrosColunasContados[chave]||{},tipo=c[2],html="<form id='formFiltroColunaContados'><div class='contados-menu-titulo'><strong>Filtrar "+esc(nomeColunaContados(chave))+"</strong><button type='button' class='contados-menu-fechar' aria-label='Fechar filtro' onclick='BRFecharFiltroColunaContados(true)'>&#10005;</button></div>";
 if(enumContados[tipo]){
  html+="<label for='valorFiltroColunaContados'>Valor</label><select id='valorFiltroColunaContados'><option value=''>Todos</option>"+
   enumContados[tipo].map(function(o){return "<option value='"+o[0]+"'>"+o[1]+"</option>"}).join("")+"</select>";
 }else{
  var opcoes=tipo==="texto"?opTextoContados:opNumeroContados.slice();
  if(chave==="desvio")opcoes.push(["sem_base","Sem base (CPS zero)"]);
  html+="<label for='opFiltroColunaContados'>Condicao</label><select id='opFiltroColunaContados'>"+
  opcoes.map(function(o){return "<option value='"+o[0]+"'>"+o[1]+"</option>"}).join("")+"</select>"+
  "<div id='valorFiltroColunaBloco'><label for='valorFiltroColunaContados'>Valor</label><input id='valorFiltroColunaContados' maxlength='120' placeholder='"+(tipo==="numero"?"Ex.: 10,50":"Digite para filtrar")+"' "+(tipo==="numero"?"inputmode='decimal'":"")+" autocomplete='off'></div>"+
  "<div id='valor2FiltroColunaBloco' hidden><label for='valor2FiltroColunaContados'>Ate</label><input id='valor2FiltroColunaContados' maxlength='120' inputmode='decimal' autocomplete='off'></div>";
 }
 html+="<p id='erroFiltroColunaContados' role='alert' hidden></p><div class='contados-menu-acoes'><button type='button' onclick='BRLimparFiltroColunaContados()'>Limpar</button><button class='destaque' type='submit'>Aplicar</button></div></form>";
 menu.innerHTML=html;
 if($("opFiltroColunaContados")){
  $("opFiltroColunaContados").value=anterior.op||(tipo==="texto"?"contem":"igual");
  $("opFiltroColunaContados").addEventListener("change",visaoFiltroColunaContados);
  $("valor2FiltroColunaContados").value=anterior.valor2||"";
 }
 $("valorFiltroColunaContados").value=anterior.valor||"";
 visaoFiltroColunaContados();
 $("formFiltroColunaContados").addEventListener("submit",function(e){e.preventDefault();aplicarFiltroColunaContados()});
 menu.hidden=false;
 var r=btn.getBoundingClientRect(),w=menu.offsetWidth,h=menu.offsetHeight;
 menu.style.left=Math.max(8,Math.min(r.right-w,window.innerWidth-w-8))+"px";
 menu.style.top=Math.max(8,Math.min(r.bottom+5,window.innerHeight-h-8))+"px";
 var primeiro=$("opFiltroColunaContados")||$("valorFiltroColunaContados");
 if(primeiro)primeiro.focus({preventScroll:true});
}
function visaoFiltroColunaContados(){
 var select=$("opFiltroColunaContados");if(!select)return;
 var op=select.value;
 $("valorFiltroColunaBloco").hidden=["vazio","nao_vazio","sem_base"].includes(op);
 $("valor2FiltroColunaBloco").hidden=op!=="entre";
}
function numeroFiltroContados(v){
 var s=v.trim();
 if(s.indexOf(",")>=0)s=s.replace(/\./g,"").replace(",",".");
 if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))return null;
 var n=Number(s);
 return Number.isFinite(n)&&Math.abs(n)<=1e100?n:null;
}
function erroFiltroColunaContados(msg){
 var el=$("erroFiltroColunaContados");el.textContent=msg;el.hidden=false;
}
function aplicarFiltroColunaContados(){
 var chave=colunaMenuContados,c=colunaContados(chave);if(!c)return;
 var tipo=c[2],valor=$("valorFiltroColunaContados").value.trim();
 var op=$("opFiltroColunaContados")?$("opFiltroColunaContados").value:"igual";
 var valor2=$("valor2FiltroColunaContados")?$("valor2FiltroColunaContados").value.trim():"";
 if(enumContados[tipo]&&!valor){limparFiltroColunaContados();return}
 if(!["vazio","nao_vazio","sem_base"].includes(op)){
  if(!valor){erroFiltroColunaContados("Informe um valor.");return}
  if(tipo==="numero"){
   var n=numeroFiltroContados(valor),n2=numeroFiltroContados(valor2);
   if(n===null){erroFiltroColunaContados("Informe um numero valido.");return}
   if(op==="entre"&&(n2===null||n>n2)){erroFiltroColunaContados("Informe um intervalo valido (inicio menor ou igual ao fim).");return}
  }
 }
 filtrosColunasContados[chave]={op:op,valor:["vazio","nao_vazio","sem_base"].includes(op)?"":valor,valor2:op==="entre"?valor2:""};
 fecharFiltroColunaContados();desmarcarContados();contadosPagina=1;carregarContados();
}
function limparFiltroColunaContados(){
 var chave=colunaMenuContados;if(!chave)return;
 delete filtrosColunasContados[chave];fecharFiltroColunaContados();desmarcarContados();contadosPagina=1;carregarContados();
}
function limparTodosFiltrosColunasContados(){
 filtrosColunasContados={};ordemContados="codigo";direcaoContados="asc";
 fecharFiltroColunaContados();desmarcarContados();contadosPagina=1;carregarContados();
}
window.BROrdenarColunaContados=ordenarColunaContados;
window.BRAbrirFiltroColunaContados=abrirFiltroColunaContados;
window.BRFecharFiltroColunaContados=fecharFiltroColunaContados;
window.BRLimparFiltroColunaContados=limparFiltroColunaContados;
window.BRLimparTodosFiltrosColunasContados=limparTodosFiltrosColunasContados;
document.addEventListener("click",function(e){
 var menu=$("menuFiltroColunaContados");
 if(menu&&!menu.hidden&&!menu.contains(e.target)&&!e.target.closest("[data-filtro-coluna]"))fecharFiltroColunaContados();
});
document.addEventListener("keydown",function(e){
 var menu=$("menuFiltroColunaContados");if(e.key==="Escape"&&menu&&!menu.hidden)fecharFiltroColunaContados(true);
});
document.addEventListener("scroll",function(e){
 var menu=$("menuFiltroColunaContados");if(menu&&!menu.hidden&&!menu.contains(e.target))fecharFiltroColunaContados();
},true);
window.addEventListener("resize",function(){fecharFiltroColunaContados()});

function contadosPaginaAlterar(n){
 contadosPagina=Math.max(1,contadosPagina+n);carregarContados();
}
function urlContados(exportar){
 var busca=($("buscaContados").value.trim()||$("pesquisa").value.trim());
 var q="/brastorno/inventario/contados"+(exportar?"/exportar":"")+
   "?cod_empresa="+empresa;
 if(!exportar)q+="&pagina="+contadosPagina+"&limite=80";
 q+="&status="+encodeURIComponent($("statusContados").value)+"&busca="+encodeURIComponent(busca);
 if(metodoReposicao!=="")q+="&metodo_reposicao="+encodeURIComponent(metodoReposicao);
 camposFiltros.forEach(function(k){if(filtrosAtivos[k])q+="&"+k+"="+encodeURIComponent(filtrosAtivos[k])});
 return q;
}
async function exportarContadosExcel(){
 if(!isGestor()){aviso("Acesso exclusivo de gestor.",true);return}
 var t=localStorage.getItem("brastorno_token");
 if(!t){location.replace("../login.html");return}
 var btn=$("btnExportarContados"),texto=btn.textContent;
 btn.disabled=true;btn.textContent="Gerando Excel...";
 try{
  // Exporta TODOS os itens do filtro, nao apenas a pagina atualmente exibida.
  var url=contadosApi48?urlContados(true).replace("/contados/exportar?","/contados/exportar-filtrados?")+paramsColunasContados():urlContados(true);
  if(!contadosApi48&&colunasContadosAtivas())throw Error("Instale a V48 para exportar os filtros de coluna.");
  var r=await fetch(API+url,{
   method:"GET",headers:{"Authorization":"Bearer "+t,
     "Accept":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},
   cache:"no-store"
  });
  if(r.status===401){
   localStorage.removeItem("brastorno_token");location.replace("../login.html");return
  }
  if(!r.ok){
   var msg="Erro HTTP "+r.status;
   try{
    var data=await r.json();
    msg=typeof data.detail==="string"?data.detail:
       Array.isArray(data.detail)?data.detail.map(function(x){return x.msg}).join("; "):msg;
   }catch(e){}
   throw new Error(msg);
  }
  var blob=await r.blob();
  if(!blob.size)throw new Error("O servidor retornou um arquivo vazio.");
  var url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;
  var dataNome=new Date().toLocaleDateString("en-CA").replace(/-/g,"");
  a.download="BRASTORNO_CONTADOS_EMPRESA_"+empresa+"_"+dataNome+".xlsx";
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(function(){URL.revokeObjectURL(url)},1000);
  aviso("Excel gerado. Incluidos saldo CPS, reservado, contado, diferenca, tolerancia, custo unitario e impacto.");
 }catch(e){aviso("Erro ao exportar contados: "+erroMsg(e),true)}
 finally{btn.disabled=false;btn.textContent=texto}
}
window.BRExportarContadosExcel=exportarContadosExcel;

async function exportarContadosCompleto(){
 if(!isGestor()){aviso("Acesso exclusivo do gestor.",true);return}
 var token=localStorage.getItem("brastorno_token");
 if(!token){location.replace("../login.html");return}
 var btn=$("btnExportarContadosCompleto");btn.disabled=true;btn.textContent="Gerando relatorio...";
 try{
  var r=await fetch(API+"/brastorno/inventario/contados/exportar-geral?cod_empresa="+empresa,{
   method:"GET",headers:{"Authorization":"Bearer "+token,
    "Accept":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},cache:"no-store"});
  if(!r.ok){
   var detalhe="HTTP "+r.status;
   try{var payload=await r.json();detalhe=typeof payload.detail==="string"?payload.detail:detalhe}catch(e){}
   throw Error(detalhe);
  }
  var blob=await r.blob();if(!blob.size)throw Error("Relatorio vazio.");
  var url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="BRASTORNO_RELATORIO_GERAL_CONTAGENS_EMPRESA_"+empresa+".xlsx";
  document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url)},2500);
  aviso("Relatorio geral exportado: todos os materiais contados, diferenca e impacto no custo.");
 }catch(e){aviso("Erro no relatorio geral: "+erroMsg(e),true)}
 finally{btn.disabled=false;btn.textContent="Excel geral (todos contados)"}
}
window.BRExportarContadosCompleto=exportarContadosCompleto;



// Exportacao antiga removida: regularizacao deve usar o ajuste real aplicado.

function saldoHistoricoContado(p){
 var r=(p.historico||[])[0]||{};
 if(p.saldo_cps_contagem!==undefined&&p.saldo_cps_contagem!==null)return Number(p.saldo_cps_contagem);
 return r.saldo_na_contagem==null?null:Number(r.saldo_na_contagem);
}
function qtdHistoricoContado(p){
 if(p.ultima_quantidade_contada!==undefined&&p.ultima_quantidade_contada!==null)
   return Number(p.ultima_quantidade_contada);
 var r=(p.historico||[])[0]||{};
 return r.contado==null?null:Number(r.contado);
}
var camposPainelContados={
 contados:"kpiContadosTotal",recontagens:"kpiContadosRecontagens",sem_ajuste_cps:"kpiContadosSemAjuste",
 desvio_medio:"kpiContadosDesvio",impacto_geral:"kpiContadosImpactoGeral",
 impacto_positivo:"kpiContadosImpactoPositivo",impacto_negativo:"kpiContadosImpactoNegativo"
};
function limparPainelContados(mensagem,carregando){
 var painel=$("painelGerencialContados");
 if(!painel)return;
 Object.values(camposPainelContados).forEach(function(id){
  var el=$(id);el.textContent="—";el.classList.remove("valor-positivo","valor-negativo");
 });
 $("kpiContadosRecontagensNota").textContent="Solicitacoes registradas";
 $("kpiContadosDesvioNota").textContent="Media absoluta";
 $("kpiContadosNota").textContent=mensagem;
 $("kpiContadosNota").classList.toggle("painel-contados-aviso",!carregando);
 painel.setAttribute("aria-busy",String(!!carregando));
}
function exibirPainelContados(painel){
 if(!$("painelGerencialContados"))return;
 if(!painel){limparPainelContados("Painel indisponivel. Atualize a API no servidor.",false);return}
 function valido(v){return typeof v==="number"&&Number.isFinite(v)}
 Object.keys(camposPainelContados).forEach(function(chave){
  var el=$(camposPainelContados[chave]),v=painel[chave];
  el.classList.remove("valor-positivo","valor-negativo");
  if(!valido(v)){el.textContent="—";return}
  if(chave.indexOf("impacto_")===0){
   el.textContent=(v>0?"+ ":"")+moeda(v);
   if(v>0)el.classList.add("valor-positivo");
   else if(v<0)el.classList.add("valor-negativo");
  }else if(chave==="desvio_medio"){
   el.textContent=v.toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})+"%";
  }else el.textContent=fmt(v);
 });
 $("kpiContadosRecontagensNota").textContent="Em "+fmt(painel.materiais_com_recontagem)+" material(is)";
 $("kpiContadosDesvioNota").textContent=fmt(painel.base_desvio)+" com base valida";
 var avisos=[];
 if(painel.sem_base_desvio)avisos.push(fmt(painel.sem_base_desvio)+" sem base percentual (CPS zero)");
 if(painel.sem_quantidade)avisos.push(fmt(painel.sem_quantidade)+" sem saldo/contagem");
 if(painel.sem_custo)avisos.push("Impacto parcial: "+fmt(painel.sem_custo)+" com diferenca e custo ausente/zerado/invalido");
 $("kpiContadosNota").textContent="Ultima contagem de cada material | Impacto = diferenca x custo atual"
   +(avisos.length?" | "+avisos.join(" | "):"");
 $("kpiContadosNota").classList.toggle("painel-contados-aviso",avisos.length>0);
 $("painelGerencialContados").setAttribute("aria-busy","false");
}
async function carregarContados(){
 if(aba!=="contados")return;
 var e=empresa,request=++serieContados;
 fecharFiltroColunaContados();
 var tabelaAnterior=document.querySelector("#listaContados .contados-tabela"),scrollX=tabelaAnterior?tabelaAnterior.scrollLeft:0;
 limparPainelContados("Consultando painel...",true);
 $("listaContados").innerHTML="<div class='carregando'>Consultando contagens...</div>";
 try{
  var q=urlContados(false),comValores=true,d,erroPainel="",v48=true;
  try{d=await api(q.replace("/contados?","/contados/filtrados?")+paramsColunasContados())}
  catch(ex){
   if(ex.http===401||ex.http===403||colunasContadosAtivas())throw ex;
   if(ex.http!==404)throw ex;
   v48=false;
   try{d=await api(q.replace("/contados?","/contados/painel?"))}
   catch(painel){
    if(painel.http===401||painel.http===403)throw painel;
    erroPainel=painel.http===404?"Painel indisponivel. Instale a V48 da API no servidor.":"Nao foi possivel consultar o painel. "+erroMsg(painel);
    try{d=await api(q.replace("/contados?","/contados/valores?"))}
    catch(antiga){
     if(antiga.http!==404)throw antiga;
     comValores=false;
     d=await api(q);
    }
   }
  }
  if(e!==empresa||request!==serieContados||aba!=="contados")return;
  contadosApi48=v48;
  atualizarResumoColunasContados();
  if(erroPainel)limparPainelContados(erroPainel,false);
  else exibirPainelContados(d.painel);
  contadosAtuais=d.materiais||[];
  contadosAtuais.forEach(function(p){var k=Number(p.cod_produto);if(contadosSelecionados.has(k))contadosSelecionados.set(k,p)});
  $("totalContadosListagem").textContent=fmt(d.total)+" material(is) com contagem registrada"+
    (comValores?"":" | Atualize a API para exibir o custo")+(v48?"":" | Instale a V48 para filtros por coluna");
  var t="<div class='tabela contados-tabela'><table><thead><tr>"+cabecalhosContados()+"</tr></thead><tbody>";
  contadosAtuais.forEach(function(p){
   var cod=Number(p.cod_produto);
   var status=p.status_ultima_contagem||"";
   var cor=status==="APLICADA"?"status-ok":status==="REJEITADA"?"status-alerta":status==="PENDENTE"?"status-aguardando":"status-neutro";
   var original=saldoHistoricoContado(p),qtd=qtdHistoricoContado(p);
   var dif=(original!==null&&qtd!==null)?qtd-original:null;
   var desvio=dif===null?"-":Math.abs(dif)<0.000001?"0%":
     Math.abs(original)<0.000001?"Sem base":fmt(Math.abs(dif)/Math.abs(original)*100)+"%";
   var custo=p.preco_custo_atual===null||p.preco_custo_atual===undefined?null:Number(p.preco_custo_atual);
   var impacto=dif!==null&&custo!==null?dif*custo:null;
   t+="<tr><td><input type='checkbox' data-contado-check='"+cod+"' "+(contadosSelecionados.has(cod)?"checked":"")+
      " onchange='BRSelecionarContado("+cod+",this.checked)' aria-label='Selecionar material'></td>"+
     "<td><b>"+esc(p.codigo_interno||cod)+"</b><small>#"+cod+"</small></td>"+
     "<td>"+esc(p.produto)+"</td><td>"+esc(p.unidade||"")+"</td><td>"+esc(p.ultimo_usuario||"")+"</td>"+
     "<td class='direita qtd-original'>"+(original===null?"-":fmt(original))+"</td>"+
     "<td class='direita qtd-contada'>"+(qtd===null?"-":fmt(qtd))+"</td>"+
     "<td class='direita "+(dif===null?"":dif<0?"negativo":"diferenca-positiva")+"'>"+(dif===null?"-":(dif>0?"+":"")+fmt(dif))+"</td>"+
     "<td class='direita'>"+esc(desvio)+"</td>"+
     "<td class='direita'>"+(custo===null?"-":moeda(custo))+"</td>"+
     "<td class='direita "+(impacto!==null&&impacto<0?"negativo":"")+"'>"+(impacto===null?"-":moeda(impacto))+"</td>"+
     "<td><span class='status-chip "+cor+"'>"+esc(status==="APLICADA"?"CONCLUIDA":status.replace(/_/g," "))+"</span></td>"+
     "<td class='direita'>"+fmt(p.quantidade_contagens)+"</td>"+
     "<td>"+(p.ajuste_ja_feito_cps?"<b class='texto-cps'>SIM</b>":status==="APLICADA"?"Nao necessario":"Nao")+"</td>"+
     "<td><div class='botoes-contados'><button type='button' class='mini' onclick='BRHistoricoContado("+cod+")'>Historico</button>"+
     "<button type='button' class='mini botao-teste' onclick='BRDesconsiderarItem("+cod+")'>Desconsiderar teste</button></div></td></tr>";
  });
  $("listaContados").innerHTML=t+(contadosAtuais.length?"":"<tr><td colspan='15'>Nenhum material contado neste filtro.</td></tr>")+"</tbody></table></div>";
  var tabelaNova=document.querySelector("#listaContados .contados-tabela");if(tabelaNova)tabelaNova.scrollLeft=scrollX;
  $("paginacaoContados").innerHTML="<span>Pagina "+contadosPagina+" | "+fmt(d.total)+" materiais</span>"+
   "<button type='button' "+(contadosPagina===1?"disabled":"")+" onclick='BRContadosPagina(-1)'>Anterior</button>"+
   "<button type='button' "+(!d.tem_mais?"disabled":"")+" onclick='BRContadosPagina(1)'>Proxima</button>";
  atualizarSelecionadosContados();
 }catch(err){
  if(e!==empresa||request!==serieContados||aba!=="contados")return;
  limparPainelContados("Falha ao consultar painel: "+erroMsg(err),false);
  atualizarResumoColunasContados();
  $("listaContados").innerHTML="<div class='erro-caixa'>"+esc(erroMsg(err))+"</div>";
  $("paginacaoContados").innerHTML="";
 }
}
function historicoContado(codigo){
 var p=contadosAtuais.find(function(x){return Number(x.cod_produto)===Number(codigo)});
 if(!p)return;
 var rows=p.historico||[];
 var html="<div class='modal-bloco modal-kpi'><h2>Historico | "+esc(p.codigo_interno||codigo)+"</h2><p>"+esc(p.produto)+"</p>"+
  "<div class='tabela'><table><thead><tr><th>Data</th><th>Responsavel</th><th>Contado</th><th>Saldo CPS no envio</th><th>Status</th></tr></thead><tbody>";
 rows.forEach(function(row){
  html+="<tr><td>"+esc(row.data)+"</td><td>"+esc(row.usuario)+"</td>"+
  "<td class='direita'>"+(row.contado===null?"-":fmt(row.contado))+"</td>"+
  "<td class='direita'>"+(row.saldo_na_contagem===null?"-":fmt(row.saldo_na_contagem))+"</td>"+
  "<td>"+esc(row.status==="APLICADA"?"CONCLUIDA":row.status)+"</td></tr>";
 });
 html+="</tbody></table></div>"+
  (p.ajuste_ja_feito_cps?"<p class='erro-caixa'>Atencao: este produto teve ajuste real no CPS. O historico de Kardex permanece.</p>":"")+
  "<div class='modal-botoes'><button type='button' class='destaque' onclick='BRFecharModal()'>Fechar</button></div></div>";
 $("modal").innerHTML=html;$("modal").hidden=false;
}
function destinoContados(){
 var pessoa=$("tipoDestinoContados").value==="usuario";
 $("blocoPessoaContados").hidden=!pessoa;$("blocoGrupoContados").hidden=pessoa;
}
async function carregarDestinosContados(){
 try{
  var emp=empresa;
  var [g,u]=await Promise.all([
   api("/brastorno/inventario/grupos?cod_empresa="+empresa),
   api("/brastorno/inventario/funcionarios")
  ]);
  if(emp!==empresa)return;
  guardarEtiquetasFuncionarios(u);
  optionList($("pessoaContados"),(u.usuarios||[]).map(function(x){return {id:x,nome:nomeFuncionarioVisivel(x)}}),"","Selecione...");
  var grupos=(g.grupos||[]).filter(function(x){return (x.integrantes||[]).length>0});
  optionList($("grupoContados"),grupos,"","Selecione grupo com integrantes...");
 }catch(err){aviso("Destinos de recontagem: "+erroMsg(err),true)}
}
async function recontarContados(){
 var lista=[...contadosSelecionados.values()];
 if(!lista.length||lista.length>100){aviso("Selecione de 1 a 100 materiais.",true);return}
 var impossiveis=lista.filter(function(x){return !["APLICADA","PENDENTE","REJEITADA"].includes(x.status_ultima_contagem)});
 if(impossiveis.length){aviso("Existe material ja em recontagem. Retire-o da selecao.",true);return}
 var porPessoa=$("tipoDestinoContados").value==="usuario";
 var dest=porPessoa?$("pessoaContados").value:$("grupoContados").value;
 if(!dest){aviso("Selecione a pessoa ou grupo de recontagem.",true);return}
 if(!confirm("Recontar "+lista.length+" material(is) para "+dest+"? Nao altera estoque CPS."))return;
 try{
  $("btnRecontarContados").disabled=true;
  var resposta=await api("/brastorno/inventario/recontagens/por-material","POST",{
   cod_empresa:empresa,cod_produtos:lista.map(function(x){return x.cod_produto}),
   usuario:porPessoa?dest:"",grupo_id:porPessoa?"":dest,
   motivo:$("motivoContados").value.trim()
  });
  desmarcarContados();$("motivoContados").value="";
  aviso(resposta.quantidade+" material(is) encaminhado(s) para recontagem.");
  await carregarContados();atualizarProgressoSeVisivel();
 }catch(err){aviso(erroMsg(err),true);atualizarSelecionadosContados()}
}
function atualizarProgressoSeVisivel(){
 if(isGestor())atualizarProgresso();
}
function erroContados(mensagem){
 var alerta=$("erroContados");
 if(alerta){alerta.textContent=mensagem||"";alerta.hidden=!mensagem}
 if(mensagem){aviso(mensagem,true);if(alerta)alerta.scrollIntoView({behavior:"smooth",block:"nearest"})}
}
async function desconsiderarUmContado(codigo){
 var p=contadosAtuais.find(function(x){return Number(x.cod_produto)===Number(codigo)});
 if(!p){erroContados("Material nao encontrado na lista. Atualize a tela.");return}
 await desconsiderarContadosLista([p]);
}
async function desconsiderarTestes(){
 var lista=[...contadosSelecionados.values()];
 await desconsiderarContadosLista(lista);
}
async function desconsiderarContadosLista(lista){
 erroContados("");
 if(!lista.length||lista.length>100){erroContados("Selecione de 1 a 100 materiais de teste.");return}
 var aplicados=lista.filter(function(x){return x.ajuste_ja_feito_cps});
 var um=lista.length===1;
 var material=um?lista[0]:null;
 var nome=um?(material.codigo_interno||material.cod_produto)+" | "+material.produto:lista.length+" materiais";
 var msg="Desconsiderar a(s) contagem(ns) de TESTE de "+nome+"?"+
  "\nO registro e o historico de auditoria serao preservados."+
  "\nO material sera liberado para uma nova distribuicao."+
  "\nO ESTOQUE e KARDEX do CPS NAO SERAO ALTERADOS.";
 if(aplicados.length)msg+="\nATENCAO: "+aplicados.length+" material(is) tiveram movimentacao REAL no CPS!";
 if(!confirm(msg))return;
 // Para contagem somente rejeitada, uma confirmacao explicita e suficiente.
 // Para produto com ajuste real, exigir texto e segunda confirmacao.
 if(aplicados.length){
  var digitado=prompt("Produto(s) com ajuste real no CPS. Digite DESCONSIDERAR TESTES para continuar.","");
  if(digitado!=="DESCONSIDERAR TESTES"){
   erroContados("Operacao cancelada. Nenhuma contagem foi desconsiderada.");return;
  }
  if(!confirm("CONFIRMACAO FINAL: os saldos e o Kardex do CPS NAO serao revertidos. Desconsiderar somente a contagem?"))return;
 }
 var payload={cod_empresa:empresa,cod_produtos:lista.map(function(x){return Number(x.cod_produto)}),
   confirmacao:"DESCONSIDERAR TESTES",motivo:"Contagem de teste desconsiderada pelo gestor",
   ciente_ajustes_cps:aplicados.length>0};
 try{
  $("btnLimparContados").disabled=true;
  var resultado=await api("/brastorno/inventario/contados/desconsiderar-testes","POST",payload);
  lista.forEach(function(x){contadosSelecionados.delete(Number(x.cod_produto))});
  contadosPagina=1;
  await carregarContados();
  atualizarProgressoSeVisivel();
  aviso(resultado.materiais+" material(is) desconsiderado(s). Liberado(s) para nova distribuicao. CPS preservado.");
 }catch(err){
  var mensagem=erroMsg(err);
  if(err.http===404)mensagem+=" (A contagem pode ter sido desconsiderada anteriormente. Atualize a tela.)";
  erroContados("Nao foi possivel desconsiderar "+nome+": "+mensagem);
  atualizarSelecionadosContados();
 }
}
var titulosKPI={
 total_materiais:"Total de materiais",com_reserva:"Materiais com reserva",sem_reserva:"Materiais sem reserva",
 atribuidos:"Materiais atribuidos",sem_atribuir:"Sem atribuicao",contados:"Materiais contados",
 inventariados:"Materiais inventariados no CPS",em_conferencia:"Em conferencia",
 recontagens:"Solicitacoes de recontagem"
};
async function detalharKPI(indicador){
 if(!Object.prototype.hasOwnProperty.call(titulosKPI,indicador))return;
 kpiIndicador=indicador;kpiPagina=1;
 await carregarDetalhesKPI();
}
async function carregarDetalhesKPI(){
 var indicador=kpiIndicador,request=++serieKPI,emp=empresa;
 $("modal").hidden=false;
 $("modal").innerHTML="<div class='modal-bloco modal-kpi'><h2>"+esc(titulosKPI[indicador]||indicador)+
  "</h2><p>Buscando materiais...</p><button onclick='BRFecharModal()'>Fechar</button></div>";
 try{
  var d=await api("/brastorno/inventario/progresso/detalhes?cod_empresa="+empresa+
    "&indicador="+encodeURIComponent(indicador)+"&pagina="+kpiPagina+"&limite=80");
  if(request!==serieKPI||emp!==empresa||$("modal").hidden)return;
  var html="<div class='modal-bloco modal-kpi'><div class='modal-titulo'><div><h2>"+esc(titulosKPI[indicador])+
   "</h2><p>"+fmt(d.total)+" material(is) | Empresa "+empresa+" | Deposito 1"+
   (indicador==="recontagens"?" | "+fmt(d.recontagens_eventos)+" solicitacao(oes)":"")+"</p></div>"+
   "<button type='button' onclick='BRFecharModal()'>Fechar</button></div><div class='tabela'>"+
   "<table><thead><tr><th>Codigo</th><th>Material</th><th>Unid.</th><th>Local</th><th>Reservado</th><th>Situacao</th><th>Contagens</th><th>Recontagens</th></tr></thead><tbody>";
  (d.materiais||[]).forEach(function(p){
   html+="<tr><td><b>"+esc(p.codigo_interno||p.cod_produto)+"</b></td>"+
   "<td>"+esc(p.produto)+"</td><td>"+esc(p.unidade)+"</td><td>"+esc(p.local_estoque||"")+"</td>"+
   "<td class='direita'>"+fmt(p.qtde_reservada)+"</td>"+
   "<td>"+esc(p.status_ultima_contagem==="APLICADA"?"CONCLUIDA":(p.status_ultima_contagem||"Nao contado").replace(/_/g," "))+"</td>"+
   "<td>"+fmt(p.quantidade_contagens)+"</td><td>"+fmt(p.quantidade_recontagens)+"</td></tr>";
  });
  html+="</tbody></table></div><div class='paginacao-disponiveis'><span>Pagina "+kpiPagina+"</span>"+
   "<button type='button' "+(kpiPagina===1?"disabled":"")+" onclick='BRKpiPagina(-1)'>Anterior</button>"+
   "<button type='button' "+(!d.tem_mais?"disabled":"")+" onclick='BRKpiPagina(1)'>Proxima</button></div>"+
   (indicador==="contados"?"<button class='destaque' type='button' onclick='BRIrContados()'>Abrir tela Contados</button>":"")+
   "<p class='info-suave'>Indicadores sobrepostos: um mesmo material pode ter contagem, recontagem e ajuste no CPS.</p></div>";
  $("modal").innerHTML=html;
 }catch(err){
  if(request!==serieKPI)return;
  $("modal").innerHTML="<div class='modal-bloco modal-kpi'><h2>Indicadores indisponiveis</h2><p class='erro-caixa'>"+
   esc(erroMsg(err))+"</p><button onclick='BRFecharModal()'>Fechar</button></div>";
 }
}
window.BRCarregarContados=function(){contadosPagina=1;carregarContados()};
window.BRSelecionarContado=selecionarContado;
window.BRMarcarPaginaContados=marcarPaginaContados;
window.BRDesmarcarContados=desmarcarContados;
window.BRContadosPagina=contadosPaginaAlterar;
window.BRHistoricoContado=historicoContado;
window.BRDestinoContados=destinoContados;
window.BRRecontarContados=recontarContados;
window.BRDesconsiderarTestes=desconsiderarTestes;
window.BRDesconsiderarItem=desconsiderarUmContado;
window.BRDetalharKPI=detalharKPI;
window.BRKpiPagina=function(delta){kpiPagina=Math.max(1,kpiPagina+delta);carregarDetalhesKPI()};
window.BRIrContados=function(){$("modal").hidden=true;trocarAba("contados")};

window.BRGrupoCriar=grupoCriar;
window.BRGrupoEscolher=grupoEscolher;
window.BRMembrosSalvar=membrosSalvar;
window.BRDestinoTipo=destinoTipo;
window.BRDistribuir=distribuir;
window.BRCargaAtribuicoes=carregarAtribuicoes;
window.BRDesatribuir=desatribuir;
window.BRToleranciaSalvar=toleranciaSalvar;
window.BRFiltrarMetodoReposicao=filtrarMetodoReposicao;
window.BRAba=trocarAba;window.BREmpresa=setEmpresa;window.BRPagina=function(delta){pagina=Math.max(1,pagina+delta);carregarItens()};
window.BRQtd=mudaQuantidade;window.BRLotes=lotes;window.BRAdicionarLote=adicionarLote;window.BRSalvarLotes=salvarLotes;
window.BRFecharModal=function(){$("modal").hidden=true};window.BREnviar=enviarContagens;window.BRGravarConfig=gravarConfig;
window.BRDecidir=decidir;window.BRCarregarConferencia=function(){
 if(aplicacaoCpsEmAndamento||selecionandoFiltradosCps){
  aviso("Conclua a operacao atual antes de alterar os filtros.",true);return
 }
 limparRecontagem();paginaConferencia=1;carregarConferencia()
};window.BRExportar=csvExport;window.BRLogout=logout;
$("buscaContados").addEventListener("input",function(){
 clearTimeout(temporizador);
 temporizador=setTimeout(function(){contadosPagina=1;carregarContados()},300);
});
$("buscaDistribuicao").addEventListener("input",function(){
 clearTimeout(temporizador);
 temporizador=setTimeout(function(){previewPagina=1;previewSelecionados.clear();carregarDisponiveis()},330);
});
setInterval(function(){if(aba==="conferencia"&&isGestor())atualizarProgresso()},120000);
$("pesquisa").addEventListener("input",function(){clearTimeout(temporizador);temporizador=setTimeout(function(){pagina=1;recarregarAba();carregarFiltros("main")},350)});
$("limparBusca").addEventListener("click",function(){$("pesquisa").value="";pagina=1;recarregarAba();carregarFiltros("main")});
$("empresa").value=empresa;
$("filtroMetodoReposicao").value=metodoReposicao;
(async function(){
 try{
  perfil=await api("/brastorno/inventario/perfil");
  if(!perfil.inventario)throw Error("Usuario sem liberacao de inventario.");
  $("usuario").textContent=puro(perfil.usuario);
  var gestor=!!perfil.inventario_gestor;
  $("abaContagemLegada").hidden=gestor;
  if(!gestor){
   document.querySelectorAll("[data-gestor]").forEach(function(x){x.hidden=true});
  }
  var inicial=localStorage.getItem("br_invent_aba")||(gestor?"conferencia":"contagem");
  if(!gestor)inicial="contagem";
  else if(inicial==="contagem")inicial="conferencia";
  trocarAba(inicial);
  if(gestor){
   fetch(API+"/brastorno/importacao_nf/perfil",{headers:{Authorization:"Bearer "+localStorage.getItem("brastorno_token")},cache:"no-store"})
    .then(function(r){return r.ok?r.json():null})
    .then(function(p){if(p&&p.regularizacao_fiscal===true)$("acessoRegularizacaoFiscal").hidden=false})
    .catch(function(){});
  }
 }catch(e){$("corpo").innerHTML="<div class='erro-caixa'>"+esc(erroMsg(e))+
  "<br>Verifique a instalacao da API WEB e as permissoes CSENHA U_INVENT / U_INVENT_GESTOR.</div>";}
})();
})();
