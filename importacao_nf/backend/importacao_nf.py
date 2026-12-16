"""Importacao de itens NF-e Brastorno. Nao calcula tributos nem altera cabecalho."""
from contextlib import contextmanager
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from hashlib import sha256
from io import BytesIO
import json
import logging
import re
import zipfile

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from auth import obter_usuario_logado
from conexao import get_conn

router = APIRouter(prefix="/brastorno/importacao_nf", tags=["Importacao NF"])
MAX_ROWS = 100
VERSAO = 8
KEY = "cod_empresa=%s AND modelo=%s AND serie=%s AND sub_serie=%s AND numero=%s"
ITEM_KEY = KEY.replace("numero=", "numero_nf=")
ELIGIBLE = """modelo='55' AND cancelada=0
 AND COALESCE(gerado_duplicata,0)=0
 AND (COALESCE(cod_cliente,0)>0 OR COALESCE(cod_fornecedor,0)>0)
 AND COALESCE(TRIM(nfe_cod_status),'')=''
 AND COALESCE(TRIM(nfe_protocolo),'')=''
 AND COALESCE(TRIM(nfe_recibo_lote),'')=''
 AND COALESCE(TRIM(nfe_numero_lote),'')=''
 AND COALESCE(TRIM(nfe_dt_autorizacao),'')=''
 AND COALESCE(TRIM(nfe_chave_formatada),'')=''
 AND COALESCE(TRIM(chv_nfe),'')=''
 AND COALESCE(OCTET_LENGTH(nfe_arquivo_xml),0)=0
 AND COALESCE(OCTET_LENGTH(arquivo_tx2_nfe),0)=0"""
NF_COLS = "cod_empresa,modelo,serie,sub_serie,numero,dt_emissao,razao_social,cliente,cod_cliente,cod_fornecedor,cfop,vl_total_nf"
PROD_COLS = "codigo,codigo_interno,nome,unidade,cod_classificacao_fiscal,classificacao_fiscal,tipo_controle,cod_deposito_padrao,fator_unid_conversao,cean_i03"
INSERT_COLS = """cod_empresa,modelo,serie,sub_serie,numero_nf,aut_,codigo,cod_produto,produto,
 classificacao_fiscal,cf_numero,unidade,qtde,vl_unitario,vl_total,tipo_controle,cod_deposito,
 fator_unid_conversao,unid_comercial,qtde_comercial,vl_unitario_comercial,utrib_i13,qtrib_i14,
 vuntrib_i14a,cean_i03,imprimir,movimenta_estoque,estoque_movimentado,estoque_terceiro"""
HEADERS = ("CODIGO_INTERNO","QUANTIDADE","VALOR_UNITARIO")

@contextmanager
def transacao():
    conn = get_conn()
    try:
        if getattr(conn,"autocommit",False):
            conn.autocommit=False
        cur = conn.cursor()
        try:
            cur.execute("SET LOCAL lock_timeout='3s'")
            cur.execute("SET LOCAL statement_timeout='30s'")
            yield cur
            conn.commit()
        except HTTPException:
            conn.rollback()
            raise
        except Exception as exc:
            conn.rollback()
            if getattr(exc,"pgcode",None) in ("55P03","40P01","40001","57014"):
                raise HTTPException(409,"Banco ocupado. Nenhum item deste lote foi gravado. Consulte novamente.") from exc
            logging.exception("Falha importacao NF")
            raise HTTPException(500,"Falha no banco. Nenhum item deste lote foi gravado. Consulte o log da API.") from exc
        finally:
            cur.close()
    finally:
        conn.close()

def habilitado(v):
    return str(v or "").strip().upper() in ("1","TRUE","T","S","SIM","Y","YES")

def permissao(cur, usuario):
    cur.execute("""SELECT nome,u_imp_nf,u_gestor FROM public.csenha
        WHERE cod_empresa=1 AND COALESCE(inativo,0)=0 AND UPPER(TRIM(nome))=UPPER(TRIM(%s))""",(str(usuario),))
    rows=cur.fetchall()
    if len(rows)!=1 or not any(habilitado(x) for x in rows[0][1:]):
        raise HTTPException(403,"Usuario sem permissao U_IMP_NF.")
    return str(rows[0][0])

def dictrows(cur):
    names=[d[0] for d in cur.description]
    return [dict(zip(names,r)) for r in cur.fetchall()]

class Nota(BaseModel):
    cod_empresa: int = Field(ge=1,le=6)
    modelo: str = Field(default="55",min_length=1,max_length=3)
    serie: str = Field(min_length=1,max_length=5)
    sub_serie: str = Field(max_length=5)
    numero: int = Field(gt=0,le=2147483647)

    def chave(self):
        if self.modelo!="55":
            raise HTTPException(422,"Somente modelo 55 nesta versao.")
        return (self.cod_empresa,self.modelo,self.serie,self.sub_serie,self.numero)

class Linha(BaseModel):
    codigo_interno: str = Field(min_length=1,max_length=60)
    quantidade: str = Field(min_length=1,max_length=40)
    valor_unitario: str = Field(min_length=1,max_length=40)

class Lote(BaseModel):
    nota: Nota
    itens: list[Linha] = Field(min_length=1,max_length=MAX_ROWS)

class Gravar(Lote):
    revisao: str = Field(min_length=64,max_length=64)
    cps_fechado: bool = False

def decimal(v, minimo, maximo, casas):
    s=str(v).strip()
    if "," in s:
        if "." in s:
            raise ValueError("Use decimal sem separador de milhar.")
        s=s.replace(",",".")
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?",s):
        raise ValueError("Numero invalido.")
    try:
        d=Decimal(s)
        if d<minimo or d>maximo or d!=d.quantize(Decimal(1).scaleb(-casas)):
            raise ValueError("Valor fora do limite ou casas decimais excedidas.")
        return d
    except InvalidOperation as exc:
        raise ValueError("Numero invalido.") from exc

def norm(d):
    return format(d.normalize(),"f") if d else "0"

def digest(obj):
    return sha256(json.dumps(obj,ensure_ascii=True,sort_keys=True,default=str,separators=(",",":")).encode()).hexdigest()

def nota_aberta(cur,nota):
    cur.execute("SELECT "+NF_COLS+" FROM public.tnota_fiscal WHERE "+KEY+" AND "+ELIGIBLE,nota.chave())
    rows=dictrows(cur)
    if len(rows)!=1:
        raise HTTPException(409,"NF nao localizada ou indisponivel para importacao.")
    cur.execute("SELECT aut_,codigo,cod_produto,produto,qtde,vl_unitario,vl_total,estoque_movimentado FROM public.tnota_fiscal_item WHERE "+ITEM_KEY+" ORDER BY aut_",nota.chave())
    itens=dictrows(cur)
    if any(str(i["estoque_movimentado"] or 0)!="0" for i in itens):
        raise HTTPException(409,"NF ja possui item com estoque movimentado.")
    return rows[0],itens

def conferir(cur,body):
    nf,existentes=nota_aberta(cur,body.nota)
    if len(existentes)+len(body.itens)>MAX_ROWS:
        raise HTTPException(422, f'Limite de 100 itens por NF. Ja existem {len(existentes)}; restam {max(0,MAX_ROWS-len(existentes))} vagas.')
    cur.execute("SELECT id FROM public.br_inv_nf_lote WHERE "+KEY,body.nota.chave())
    vinculo=cur.fetchone()
    if vinculo:
        l,rows=lote_fiscal(cur,vinculo[0])
        try:
            esperado=Counter((r["codigo"],Decimal(r["quantidade"]),Decimal(r["custo"])) for r in rows)
            informado=Counter((r.codigo_interno.strip(),decimal(r.quantidade,Decimal(".000001"),Decimal("999999999"),6),decimal(r.valor_unitario,Decimal(0),Decimal("999999999"),6)) for r in body.itens)
        except ValueError as ex:raise HTTPException(422,str(ex))
        if existentes or esperado!=informado:raise HTTPException(409,"Importacao deve corresponder integralmente ao lote fiscal vinculado, em NF vazia.")
    validos=[]; saida=[]; total=Decimal(0); lookup={}
    for idx,l in enumerate(body.itens,1):
        c=l.codigo_interno.strip()
        row={"linha":idx,"codigo_interno":c,"quantidade":l.quantidade,"valor_unitario":l.valor_unitario}
        try:
            if not c or any(ord(ch)<32 for ch in c):
                raise ValueError("Codigo invalido.")
            q=decimal(l.quantidade,Decimal("0.000001"),Decimal("999999999"),6)
            v=decimal(l.valor_unitario,Decimal(0),Decimal("999999999"),6)
            if c not in lookup:
                cur.execute("SELECT "+PROD_COLS+" FROM public.tproduto WHERE cod_empresa=%s AND codigo_interno=%s AND COALESCE(inativo,0)=0",(body.nota.cod_empresa,c))
                lookup[c]=dictrows(cur)
            pp=lookup[c]
            if len(pp)!=1:
                raise ValueError("Produto inexistente, inativo ou codigo ambiguo.")
            p=pp[0]
            if not p["nome"] or not p["unidade"]:
                raise ValueError("Cadastro sem descricao ou unidade.")
            if p["fator_unid_conversao"]!=1:
                raise ValueError("Fator de conversao diferente de 1. Inclua pelo CPS.")
            ncm=str(p["classificacao_fiscal"] or "").strip()
            cf=str(p["cod_classificacao_fiscal"] or "").strip()
            if ncm and (not re.fullmatch(r"[0-9]{8}",ncm) or not cf):
                raise ValueError("Classificacao fiscal inconsistente no cadastro.")
            t=(q*v).quantize(Decimal("0.01"),rounding=ROUND_HALF_UP)
            total+=t
            row.update(quantidade=norm(q),valor_unitario=norm(v),produto=p["nome"],unidade=p["unidade"],ncm=ncm,total=format(t,"f"),aviso="" if ncm else "Sem NCM no cadastro",erro="")
            validos.append((p,q,v,t))
        except ValueError as exc:
            row["erro"]=str(exc)
        saida.append(row)
    ok=len(validos)==len(body.itens)
    if ok and vinculo:
        if Counter((p["codigo"],q,v) for p,q,v,t in validos)!=Counter((r["cod_produto"],Decimal(r["quantidade"]),Decimal(r["custo"])) for r in rows):
            raise HTTPException(409,"Codigo do produto atual diverge do cadastro congelado no lote fiscal.")
    # Inclui cadastro e estado atual para detectar alteracoes entre previa e envio.
    revisao=digest([nf,existentes,[(p,norm(q),norm(v)) for p,q,v,t in validos]]) if ok else ""
    return {"nota":nf,"existentes":existentes,"itens":saida,"validos":len(validos),"total":format(total,"f"),"revisao":revisao},validos

@router.get("/versao")
def versao(response: Response):
    response.headers["Cache-Control"]="no-store, no-cache, must-revalidate"
    return {"modulo":"importacao_nf","versao":VERSAO}

@router.get("/perfil")
def perfil(response: Response,usuario=Depends(obter_usuario_logado)):
    response.headers["Cache-Control"]="no-store"
    with transacao() as cur:
        nome=permissao(cur,usuario)
        cur.execute("SELECT u_invent_gestor,u_gestor FROM public.csenha WHERE cod_empresa=1 AND COALESCE(inativo,0)=0 AND UPPER(TRIM(nome))=UPPER(TRIM(%s))",(nome,))
        rows=cur.fetchall()
        regularizacao=len(rows)==1 and any(habilitado(v) for v in rows[0])
        return {"usuario":nome,"importacao_nf":True,"regularizacao_fiscal":regularizacao,"versao":VERSAO}

@router.get("/notas")
def notas(response: Response,cod_empresa:int=Query(ge=1,le=6),numero:int=Query(default=0,ge=0),usuario=Depends(obter_usuario_logado)):
    response.headers["Cache-Control"]="no-store"
    with transacao() as cur:
        permissao(cur,usuario)
        cur.execute("SELECT "+NF_COLS+" FROM public.tnota_fiscal WHERE cod_empresa=%s AND "+ELIGIBLE+" AND (%s=0 OR numero=%s) ORDER BY dt_emissao DESC NULLS LAST,numero DESC LIMIT 100",(cod_empresa,numero,numero))
        return {"notas":dictrows(cur)}

@router.post("/detalhe")
def detalhe(nota:Nota,usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        permissao(cur,usuario)
        nf,itens=nota_aberta(cur,nota)
        cur.execute("SELECT id FROM public.br_inv_nf_lote WHERE "+KEY,nota.chave())
        vinculo=cur.fetchone()
        lote=None
        if vinculo:
            l,rows=lote_fiscal(cur,vinculo[0])
            if not 0<len(rows)<=MAX_ROWS or len(rows)!=l["qtde_itens"]:
                raise HTTPException(409,"Lote fiscal inconsistente. Confira a regularizacao.")
            linhas=[{"codigo_interno":r["codigo"],"quantidade":r["quantidade"],"valor_unitario":r["custo"]} for r in rows]
            confere=False
            if itens:
                try:
                    confere=Counter((r["cod_produto"],d6(r["qtde"]),d6(r["vl_unitario"])) for r in itens)==Counter((r["cod_produto"],Decimal(r["quantidade"]),Decimal(r["custo"])) for r in rows)
                except (ValueError,InvalidOperation,TypeError,KeyError):
                    confere=False
            lote={"id":l["id"],"operacao":l["operacao"],"qtde_itens":l["qtde_itens"],"valor_total":str(l["valor_total"]),"itens":linhas,"ja_importado":bool(itens) and confere,"nf_com_itens":bool(itens)}
        return {"nota":nf,"existentes":itens,"lote_fiscal":lote}

@router.get("/modelo")
def modelo(usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        permissao(cur,usuario)
    wb=Workbook()
    ws=wb.active; ws.title="Itens"
    ws.append(HEADERS)
    for c in ws[1]:
        c.font=Font(bold=True,color="FFFFFF")
        c.fill=PatternFill("solid",fgColor="142446")
    for col,w in zip("ABC",(32,20,24)):
        ws.column_dimensions[col].width=w
    for n in range(2,MAX_ROWS+2):
        ws.cell(n,1).number_format="@"
        ws.cell(n,2).number_format="0.######"
        ws.cell(n,3).number_format="0.00####"
    ws.freeze_panes="A2"
    stream=BytesIO();wb.save(stream)
    return Response(stream.getvalue(),media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers={"Content-Disposition":'attachment; filename="modelo_importacao_nf.xlsx"',"Cache-Control":"no-store"})

def ler_excel(data):
    wb=None
    try:
        with zipfile.ZipFile(BytesIO(data)) as z:
            if len(z.infolist())>200 or sum(x.file_size for x in z.infolist())>20_000_000:
                raise ValueError("Planilha muito grande.")
        wb=load_workbook(BytesIO(data),read_only=True,data_only=False,keep_links=False)
        ws=wb["Itens"] if "Itens" in wb.sheetnames else wb.active
        if (ws.max_row or 0)>10001 or (ws.max_column or 0)>100:
            raise ValueError("Planilha fora dos limites.")
        rows=ws.iter_rows(min_col=1,max_col=3)
        header=next(rows,None)
        if not header or tuple(str(c.value or "").strip().upper() for c in header)!=HEADERS:
            raise ValueError("Cabecalho esperado: CODIGO_INTERNO, QUANTIDADE, VALOR_UNITARIO.")
        itens=[]
        for n,r in enumerate(rows,2):
            vals=[c.value for c in r]
            if all(v is None or v=="" for v in vals):
                continue
            if any(c.data_type=="f" for c in r):
                raise ValueError("Linha %s: formulas nao permitidas. Cole os valores."%n)
            if not isinstance(vals[0],str):
                raise ValueError("Linha %s: codigo interno deve estar em formato texto."%n)
            if any(v is None or v=="" for v in vals):
                raise ValueError("Linha %s: preencha as tres colunas."%n)
            itens.append({"codigo_interno":vals[0],"quantidade":str(vals[1]),"valor_unitario":str(vals[2])})
            if len(itens)>MAX_ROWS:
                raise ValueError("Maximo de 100 itens por nota fiscal.")
        if not itens:
            raise ValueError("Planilha sem itens.")
        return {"itens":itens}
    except ValueError as exc:
        raise HTTPException(422,str(exc)) from exc
    except Exception as exc:
        raise HTTPException(422,"Arquivo XLSX invalido.") from exc
    finally:
        if wb: wb.close()

def autorizar(usuario):
    with transacao() as cur:
        permissao(cur,usuario)

@router.post("/excel")
async def excel(request:Request,usuario=Depends(obter_usuario_logado)):
    await run_in_threadpool(autorizar,usuario)
    data=bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data)>2_000_000:
            raise HTTPException(413,"Limite de 2 MB.")
    return await run_in_threadpool(ler_excel,bytes(data))

@router.post("/validar")
def validar(body:Lote,usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        permissao(cur,usuario)
        previa,_=conferir(cur,body)
        return previa

@router.post("/gravar")
def gravar(body:Gravar,usuario=Depends(obter_usuario_logado)):
    if not body.cps_fechado:
        raise HTTPException(422,"Confirme a janela exclusiva de inclusao de NF no CPS.")
    with transacao() as cur:
        nome=permissao(cur,usuario)
        # Sem esperar por transacoes do ERP. Bloqueia inclusive leituras novas do contador
        # durante o lote. Nao protege numeros previamente reservados no cliente CPS.
        cur.execute("LOCK TABLE public.tgenerat,public.tnota_fiscal,public.tnota_fiscal_item IN ACCESS EXCLUSIVE MODE NOWAIT")
        previa,validos=conferir(cur,body)
        if not previa["revisao"] or previa["revisao"]!=body.revisao:
            raise HTTPException(409,"Nota, itens ou cadastro alterados. Valide novamente.")
        chave=body.nota.chave()
        fingerprint=digest([chave,sorted((p["codigo"],norm(q),norm(v)) for p,q,v,t in validos)])
        cur.execute("SELECT 1 FROM public.br_imp_nf_log WHERE lote_hash=%s",(fingerprint,))
        if cur.fetchone():
            raise HTTPException(409,"Lote identico ja importado nesta nota. Consulte o historico.")
        cur.execute("SELECT valor FROM public.tgenerat WHERE cod_empresa=%s AND tabela='TNOTA_FISCAL_ITEM' FOR UPDATE",(chave[0],))
        contador=cur.fetchall()
        cur.execute("SELECT COALESCE(MAX(aut_),0) FROM public.tnota_fiscal_item WHERE cod_empresa=%s",(chave[0],))
        maior=cur.fetchone()[0]
        if len(contador)!=1 or contador[0][0] is None or contador[0][0]<maior:
            raise HTTPException(409,"TGENERAT inconsistente. Nenhuma gravacao efetuada.")
        inicio=contador[0][0]+1
        fim=inicio+len(validos)-1
        if fim>2147483647:
            raise HTTPException(409,"Limite do sequencial atingido.")
        cur.execute("UPDATE public.tgenerat SET valor=%s WHERE cod_empresa=%s AND tabela='TNOTA_FISCAL_ITEM'",(fim,chave[0]))
        if cur.rowcount!=1:
            raise HTTPException(409,"Falha no sequencial.")
        sql="INSERT INTO public.tnota_fiscal_item ("+INSERT_COLS+") VALUES ("+",".join(["%s"]*29)+")"
        for aut,(p,q,v,t) in enumerate(validos,inicio):
            u=p["unidade"]
            cur.execute(sql,(*chave,aut,p["codigo_interno"],p["codigo"],p["nome"],p["cod_classificacao_fiscal"],p["classificacao_fiscal"],u,q,v,t,p["tipo_controle"],p["cod_deposito_padrao"],p["fator_unid_conversao"],u,q,v,u,q,v,str(p["cean_i03"] or "").strip() or "SEM GTIN",1,0,0,0))
        cur.execute("""INSERT INTO public.br_imp_nf_log
           (lote_hash,cod_empresa,modelo,serie,sub_serie,numero,usuario,qtde_itens,valor_total,aut_inicio,aut_fim,itens)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb)""",
           (fingerprint,*chave,nome,len(validos),Decimal(previa["total"]),inicio,fim,json.dumps(previa["itens"],ensure_ascii=True)))
    return {"gravados":len(validos),"aut_inicio":inicio,"aut_fim":fim,"total":previa["total"],"mensagem":"Itens gravados. Abra a NF no CPS, aplique a mascara de impostos e grave."}

@router.post("/historico")
def historico(nota:Nota,usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        permissao(cur,usuario)
        cur.execute("""SELECT criado_em,usuario,qtde_itens,valor_total,aut_inicio,aut_fim FROM public.br_imp_nf_log WHERE """+KEY+" ORDER BY criado_em DESC LIMIT 100",nota.chave())
        return {"historico":dictrows(cur)}


class ExportarInventario(BaseModel):
    cod_empresa: int = Field(ge=1,le=6)
    itens: list[Linha] = Field(min_length=1,max_length=10000)

def planilha_itens(rows):
    wb=Workbook()
    ws=wb.active; ws.title="Itens"
    ws.append(HEADERS)
    for c in ws[1]:
        c.font=Font(bold=True,color="FFFFFF")
        c.fill=PatternFill("solid",fgColor="142446")
    for col,w in zip("ABC",(32,20,24)):
        ws.column_dimensions[col].width=w
    for idx,(codigo,q,v) in enumerate(rows,2):
        c=ws.cell(idx,1,codigo)
        c.data_type="s"
        c.number_format="@"
        ws.cell(idx,2,q).number_format="0.######"
        ws.cell(idx,3,v).number_format="0.00####"
    ws.freeze_panes="A2"
    out=BytesIO(); wb.save(out); wb.close()
    return out.getvalue()

@router.post("/exportar-inventario")
def exportar_inventario(body:ExportarInventario,usuario=Depends(obter_usuario_logado)):
    # Exportacao antiga usava quantidade contada, nao a diferenca realmente aplicada.
    with transacao() as cur:
        cur.execute("SELECT u_invent_gestor FROM public.csenha WHERE cod_empresa=1 AND COALESCE(inativo,0)=0 AND UPPER(TRIM(nome))=UPPER(TRIM(%s))",(str(usuario),))
        rows=cur.fetchall()
        if len(rows)!=1 or not habilitado(rows[0][0]):
            raise HTTPException(403,"Acesso exclusivo do gestor de inventario.")
    raise HTTPException(409,"Exportacao anterior desativada. Use Regularizacao Fiscal; a fonte dos ajustes reais precisa ser validada.")



# Espelho da NF: valores gravados pelo CPS, sem recalculo de impostos.
FISCAL_NF_COLS = NF_COLS + ",entrada,saida,natureza_op,vl_total,base_cal_icms,vl_icms,vl_icms_sub,vl_total_ipi,vpis_w13,vcofins_w14,vibs_w47,vcbs_w56,gerado_duplicata,cod_tp_movimento,nfe_cod_status,nfe_protocolo,cancelada"
FISCAL_ITEM_COLS = "aut_,codigo,cod_produto,produto,unidade,cf_numero,cfop,qtde,vl_unitario,vl_total,icms,vl_icms,vl_ipi,vl_reais_pis,vl_reais_cofins,vibs_ub54a,vcbs_ub115,movimenta_estoque,estoque_movimentado,tipo_financeiro,tp_movimento_deposito"

class BloquearEstoque(BaseModel):
    nota: Nota
    revisao: str = Field(min_length=64,max_length=64)
    operacao: str
    confirmacao: str
    cps_fechado: bool = False

def espelho_fiscal(cur, nota):
    chave=nota.chave()
    cur.execute("SELECT "+FISCAL_NF_COLS+" FROM public.tnota_fiscal WHERE "+KEY,chave)
    rows=dictrows(cur)
    if len(rows)!=1:
        raise HTTPException(404,"NF nao localizada.")
    nf=rows[0]
    cur.execute("SELECT "+FISCAL_ITEM_COLS+" FROM public.tnota_fiscal_item WHERE "+ITEM_KEY+" ORDER BY aut_",chave)
    itens=dictrows(cur)
    cur.execute("SELECT 1 FROM public.tnota_fiscal WHERE "+KEY+" AND "+ELIGIBLE,chave)
    elegivel=cur.fetchone() is not None
    tipos=set()
    for i in itens:
        cfop=re.sub(r"[.\s]","",str(i["cfop"] or ""))
        tipos.add("ENTRADA" if re.fullmatch(r"[123][0-9]{3}",cfop) else "SAIDA" if re.fullmatch(r"[567][0-9]{3}",cfop) else "INDEFINIDA")
    operacao=next(iter(tipos)) if len(tipos)==1 else "INDEFINIDA"
    nenhum_movimentado=bool(itens) and all(i["estoque_movimentado"]==0 for i in itens)
    flags_validos=bool(itens) and all(isinstance(i["tp_movimento_deposito"],int) for i in itens)
    bloqueado=bool(itens) and all(i["tp_movimento_deposito"]==0 for i in itens) and nenhum_movimentado
    alertas=[]
    if not elegivel: alertas.append("NF fora da condicao de digitacao ou com sinal de processamento fiscal/financeiro.")
    if not itens or len(itens)>MAX_ROWS: alertas.append("NF sem itens ou acima do limite de 100.")
    if not nenhum_movimentado: alertas.append("Estoque ja movimentado ou indicador de movimentacao nao confirmado.")
    if not flags_validos: alertas.append("TP_MOVIMENTO_DEPOSITO indefinido em um ou mais itens.")
    if operacao=="INDEFINIDA": alertas.append("CFOP ausente, invalido ou operacoes misturadas.")
    if not bloqueado: alertas.append("TP_MOVIMENTO_DEPOSITO ainda diferente de zero ou estoque ja movimentado.")
    # Nao interpretar tipo_financeiro sem validar os codigos do CPS.
    return {"nota":nf,"itens":itens,"operacao":operacao,"estoque_bloqueado":bloqueado,
        "pode_desabilitar":elegivel and 0<len(itens)<=MAX_ROWS and nenhum_movimentado and flags_validos and not bloqueado and operacao!="INDEFINIDA",
        "alertas":alertas,"revisao":digest([nf,itens]),"financeiro_validado":False}

@router.post("/espelho-fiscal")
def consultar_espelho_fiscal(nota:Nota,usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        permissao(cur,usuario)
        return espelho_fiscal(cur,nota)

@router.post("/desabilitar-estoque")
def desabilitar_estoque(body:BloquearEstoque,usuario=Depends(obter_usuario_logado)):
    if body.confirmacao!="REGULARIZACAO SEM ESTOQUE" or not body.cps_fechado or body.operacao not in ("ENTRADA","SAIDA"):
        raise HTTPException(422,"Confirme que a NF e exclusiva de regularizacao, o inventario ja foi aplicado, a mascara foi gravada e a NF esta fechada no CPS.")
    with transacao() as cur:
        nome=permissao(cur,usuario)
        cur.execute("LOCK TABLE public.tnota_fiscal,public.tnota_fiscal_item IN ACCESS EXCLUSIVE MODE NOWAIT")
        antes=espelho_fiscal(cur,body.nota)
        cur.execute("SELECT id FROM public.br_inv_nf_lote WHERE "+KEY,body.nota.chave())
        vinculo=cur.fetchone()
        if not vinculo:raise HTTPException(409,"Vincule a NF a um lote fiscal antes de desabilitar estoque.")
        l,itens=lote_fiscal(cur,vinculo[0])
        if l["operacao"]!=body.operacao or not comparar_lote(cur,l,itens)["itens_conferem"]:raise HTTPException(409,"NF diverge do lote fiscal.")
        if antes["revisao"]!=body.revisao:
            raise HTTPException(409,"NF alterada. Consulte o espelho novamente.")
        if not antes["pode_desabilitar"] or antes["operacao"]!=body.operacao:
            raise HTTPException(409,"NF nao atende as condicoes de seguranca ou CFOP nao corresponde a operacao.")
        chave=body.nota.chave()
        cur.execute("UPDATE public.tnota_fiscal_item SET tp_movimento_deposito=0 WHERE "+ITEM_KEY+" AND tp_movimento_deposito<>0 AND estoque_movimentado=0",chave)
        alterados=cur.rowcount
        depois=espelho_fiscal(cur,body.nota)
        if not depois["estoque_bloqueado"]:
            raise HTTPException(409,"Nao foi possivel confirmar a desabilitacao de todos os itens.")
        cur.execute("""INSERT INTO public.br_imp_nf_estoque_log
            (cod_empresa,modelo,serie,sub_serie,numero,usuario,operacao,alterados,antes,depois)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb)""",
            (*chave,nome,body.operacao,alterados,json.dumps(antes,default=str),json.dumps(depois,default=str)))
        return {"alterados":alterados,"espelho":depois,"mensagem":"TP_MOVIMENTO_DEPOSITO=0 confirmado em todos os itens. Financeiro e comportamento na transmissao ainda exigem validacao no CPS."}


# Regularizacao fiscal baseada no resultado persistido da execucao, nao no saldo atual.
from datetime import date
from pathlib import Path
from uuid import uuid4
import sqlite3
from collections import defaultdict, Counter

class RecorteFiscal(BaseModel):
    cod_empresa: int = Field(ge=1,le=6)
    inicio: date
    fim: date
    valores: dict[str,str] = Field(default_factory=dict,max_length=20000)

class GerarFiscal(RecorteFiscal):
    revisao: str = Field(min_length=64,max_length=64)
    confirmacao: str

class VincularFiscal(BaseModel):
    nota: Nota
    confirmacao: str

def acesso_fiscal(cur,usuario):
    nome=permissao(cur,usuario)
    cur.execute("SELECT u_invent_gestor,u_gestor FROM public.csenha WHERE cod_empresa=1 AND COALESCE(inativo,0)=0 AND UPPER(TRIM(nome))=UPPER(TRIM(%s))",(nome,))
    rows=cur.fetchall()
    if len(rows)!=1 or not any(habilitado(v) for v in rows[0]):
        raise HTTPException(403,"Necessaria tambem permissao de gestor de inventario.")
    return nome

def d6(v):
    if v is None or str(v).strip()=="":raise ValueError("Valor nao informado.")
    try:
        d=Decimal(str(v).strip().replace(",","."))
        if not d.is_finite():raise ValueError("Valor nao finito.")
        q=d.quantize(Decimal(".000001"),rounding=ROUND_HALF_UP)
    except InvalidOperation as ex:raise ValueError("Valor numerico invalido.") from ex
    if abs(q-d)>Decimal(".000000001"):raise ValueError("Precisao superior a seis casas.")
    return q

def custo_positivo(v):
    try:
        d=Decimal(str(v))
        if not d.is_finite() or d<=0:return None
        d=d.quantize(Decimal(".000001"),rounding=ROUND_HALF_UP)
        return d if Decimal(0)<d<=Decimal("999999999") else None
    except (InvalidOperation,ValueError,TypeError):return None

def custo_cardex(cards,ids,campo):
    valores=[custo_positivo(cards[k][0][campo]) for k in ids]
    return valores[0] if valores and valores[0] is not None and all(v==valores[0] for v in valores) else None

def web_ajustes(e):
    path=Path(__file__).resolve().parent/"inventario_web_brastorno.sqlite3"
    if not path.is_file():raise HTTPException(503,"SQLite do inventario nao encontrado.")
    con=sqlite3.connect(path.as_uri()+"?mode=ro",uri=True,timeout=5)
    con.row_factory=sqlite3.Row
    try:
        con.execute("BEGIN")
        descartados={r[0] for r in con.execute("SELECT contagem_id FROM historico_testes_desconsiderados WHERE cod_empresa=?",(e,))}
        mapa=defaultdict(list)
        for r in con.execute("SELECT id,cod_deposito,cod_produto,payload,resultado,desconsiderada_teste FROM contagens WHERE cod_empresa=?",(e,)):
            try:
                payload=json.loads(r["payload"]);res=json.loads(r["resultado"] or "{}")
                ref=payload.get("referencia")
                if ref:mapa[ref].append((dict(r),res,r["id"] in descartados or bool(r["desconsiderada_teste"])))
            except (ValueError,TypeError,AttributeError):continue
        return mapa
    finally:con.close()

def previa_regularizacao(cur,body):
    e=body.cod_empresa
    if body.inicio>body.fim or (body.fim-body.inicio).days>366:raise HTTPException(422,"Periodo invalido ou superior a 367 dias.")
    web=web_ajustes(e)
    cur.execute("""SELECT cod_deposito,referencia,resposta,data_execucao FROM public.inventario_api_execucao
        WHERE cod_empresa=%s AND data_execucao >= %s::date AND data_execucao < %s::date+INTERVAL '1 day'
        AND referencia LIKE 'BR-WEB-%%' ORDER BY data_execucao,referencia LIMIT 20001""",(e,body.inicio,body.fim))
    execs=dictrows(cur)
    if len(execs)>20000:raise HTTPException(422,"Reduza o periodo.")
    cur.execute("SELECT cod_deposito,referencia,cod_produto FROM public.br_inv_nf_item WHERE cod_empresa=%s",(e,))
    usados=set(tuple(r) for r in cur.fetchall())
    dados=[];erros=[];validos=[];inv_ids=set();card_ids=set();testes=sem=ja=0
    for x in execs:
        ref=x["referencia"];dep=x["cod_deposito"];w=web.get(ref,[])
        if len(w)==1 and w[0][2]:testes+=1;continue
        etapa="historico web"
        try:
            if len(w)!=1:raise ValueError("Sem correspondencia unica no historico web.")
            r,wr,_=w[0];res=x["resposta"] if isinstance(x["resposta"],dict) else json.loads(x["resposta"])
            for s in (res,wr):
                if s.get("status")!="APLICADO" or s.get("referencia")!=ref or int(s["cod_empresa"])!=e or int(s["cod_deposito"])!=dep or len(s["itens"])!=1:raise ValueError("Resultado de aplicacao inconsistente.")
            i=res["itens"][0];j=wr["itens"][0];p=int(i["cod_produto"])
            if p!=int(r["cod_produto"]) or p!=int(j["cod_produto"]) or dep!=int(r["cod_deposito"]):raise ValueError("Produto ou deposito divergente.")
            if (dep,ref,p) in usados:ja+=1;continue
            etapa="quantidades do resultado CPS"
            ant,novo,dif=[d6(i[k]) for k in ("estoque_atual","qtde_inventariada","diferenca")]
            if ant+dif!=novo or [d6(j[k]) for k in ("estoque_atual","qtde_inventariada","diferenca")]!=[ant,novo,dif]:raise ValueError("Diferenca nao conciliada.")
            if not dif:sem+=1;continue
            if i.get("alterado") is not True or j.get("alterado") is not True:raise ValueError("Movimentacao nao confirmada.")
            etapa="identificadores do inventario"
            inv=int(i["codigo_inventario"]);ids=i["ids_cardex"]
            if inv!=int(j["codigo_inventario"]) or not isinstance(ids,list) or not ids or len(set(ids))!=len(ids) or set(ids)!=set(j["ids_cardex"]):raise ValueError("Identificadores nativos divergentes.")
            inv_ids.add(inv);card_ids.update(ids);validos.append((x,p,ant,novo,dif,inv,ids))
        except (ValueError,TypeError,KeyError,InvalidOperation,AttributeError) as ex:erros.append({"referencia":ref,"motivo":etapa+": "+str(ex)})
    nativos=defaultdict(list);cards=defaultdict(list)
    if inv_ids:
        cur.execute("""SELECT h.codigo,h.processado AS cab_processado,i.cod_produto,i.cod_deposito,i.cod_interno,i.produto,i.processado,i.vl_un_fiscal
            FROM public.tinvent_dep h JOIN public.tinvent_dep_itens i ON i.cod_empresa=h.cod_empresa AND i.cod_invent_dep=h.codigo
            WHERE h.cod_empresa=%s AND h.codigo=ANY(%s)""",(e,list(inv_ids)))
        for n in dictrows(cur):nativos[(n["codigo"],n["cod_produto"],n["cod_deposito"])].append(n)
    if card_ids:
        cur.execute("SELECT id,cod_produto,cod_deposito,vl_custo_fiscal,vl_custo FROM public.tproduto_cardex WHERE cod_empresa=%s AND id=ANY(%s)",(e,list(card_ids)))
        for c in dictrows(cur):cards[c["id"]].append(c)
    valores_usados=set()
    for x,p,ant,novo,dif,inv,ids in validos:
        dep=x["cod_deposito"];ref=x["referencia"]
        etapa="conciliacao inventario e Cardex"
        try:
            ns=nativos[(inv,p,dep)]
            if len(ns)!=1 or ns[0]["cab_processado"]!=1 or ns[0]["processado"]!=1:raise ValueError("Inventario nativo nao localizado/processado de forma unica.")
            if any(len(cards[k])!=1 or cards[k][0]["cod_produto"]!=p or cards[k][0]["cod_deposito"]!=dep for k in ids):raise ValueError("Cardex nao conciliado.")
            n=ns[0];codigo=str(n["cod_interno"] or "").strip()
            if not codigo:raise ValueError("Codigo interno ausente.")
            etapa="valor unitario fiscal"
            custo=custo_positivo(n["vl_un_fiscal"]);fonte="INVENTARIO FISCAL"
            if custo is None:
                custo=custo_cardex(cards,ids,"vl_custo_fiscal");fonte="CARDEX FISCAL"
            if custo is None:
                custo=custo_cardex(cards,ids,"vl_custo");fonte="CARDEX CUSTO"
            original=custo;fonte_original=fonte if custo is not None else "SEM VALOR"
            if ref in body.valores:
                valores_usados.add(ref)
                try:
                    custo=decimal(body.valores[ref],Decimal(".000001"),Decimal("999999999"),6)
                    fonte="INFORMADO MANUALMENTE"
                except ValueError:
                    custo=None;fonte="VALOR MANUAL INVALIDO"
            if custo is None:
                fonte="SEM VALOR" if ref not in body.valores else fonte
                erros.append({"referencia":ref,"codigo":codigo,"motivo":"Informe valor unitario fiscal positivo e confirme a previa."})
            q=abs(dif);total=(q*custo).quantize(Decimal(".01"),rounding=ROUND_HALF_UP) if custo is not None else None
            dados.append({"referencia":ref,"cod_deposito":dep,"cod_produto":p,"codigo_inventario":inv,"ids_cardex":ids,"data":str(x["data_execucao"]),"codigo":codigo,"produto":n["produto"],"saldo":norm(ant),"contado":norm(novo),"diferenca":norm(dif),"quantidade":norm(q),"custo":norm(custo) if custo is not None else None,"custo_original":norm(original) if original is not None else None,"fonte_original":fonte_original,"fonte_custo":fonte,"total":format(total,"f") if total is not None else None,"operacao":"ENTRADA" if dif>0 else "SAIDA"})
        except (ValueError,TypeError,KeyError,InvalidOperation) as ex:erros.append({"referencia":ref,"motivo":etapa+": "+str(ex)})
    if set(body.valores)-valores_usados:raise HTTPException(409,"Existem valores manuais fora do recorte atual. Limpe os valores e atualize.")
    dados.sort(key=lambda r:(r["operacao"],r["codigo"],r["referencia"]))
    resumo={}
    for op in ("ENTRADA","SAIDA"):
        rows=[r for r in dados if r["operacao"]==op]
        resumo[op]={"itens":len(rows),"notas":(len(rows)+99)//100,"valor":str(sum((Decimal(r["total"]) for r in rows if r["total"] is not None),Decimal(0)))}
    return {"itens":dados,"pendencias":erros,"testes":testes,"sem_diferenca":sem,"ja_em_lote":ja,"resumo":resumo,"revisao":digest([e,str(body.inicio),str(body.fim),dados,erros]),"fonte_custo":"INVENTARIO / CARDEX / MANUAL","versao":VERSAO}

@router.post("/regularizacao/previa")
def regularizacao_previa(body:RecorteFiscal,usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        acesso_fiscal(cur,usuario)
        return previa_regularizacao(cur,body)

@router.post("/regularizacao/gerar")
def regularizacao_gerar(body:GerarFiscal,usuario=Depends(obter_usuario_logado)):
    if body.confirmacao!="GERAR LOTES FISCAIS":raise HTTPException(422,"Confirmacao obrigatoria.")
    with transacao() as cur:
        nome=acesso_fiscal(cur,usuario)
        cur.execute("SELECT pg_advisory_xact_lock(%s,%s)",(917042,body.cod_empresa))
        d=previa_regularizacao(cur,body)
        if d["revisao"]!=body.revisao:raise HTTPException(409,"Previa mudou. Atualize antes de gerar.")
        if d["pendencias"]:raise HTTPException(409,"Existem ajustes nao conciliados. Resolva antes de gerar.")
        if not d["itens"]:raise HTTPException(422,"Nenhum ajuste disponivel.")
        lotes=[]
        for op in ("ENTRADA","SAIDA"):
            rows=[r for r in d["itens"] if r["operacao"]==op]
            for start in range(0,len(rows),MAX_ROWS):
                lote=uuid4().hex;grupo=rows[start:start+MAX_ROWS]
                total=sum((Decimal(r["total"]) for r in grupo),Decimal(0))
                cur.execute("""INSERT INTO public.br_inv_nf_lote(id,cod_empresa,operacao,usuario,inicio,fim,qtde_itens,valor_total)
                    VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",(lote,body.cod_empresa,op,nome,body.inicio,body.fim,len(grupo),total))
                for r in grupo:
                    cur.execute("""INSERT INTO public.br_inv_nf_item(lote_id,cod_empresa,cod_deposito,referencia,cod_produto,dados)
                       VALUES(%s,%s,%s,%s,%s,%s::jsonb)""",(lote,body.cod_empresa,r["cod_deposito"],r["referencia"],r["cod_produto"],json.dumps(r,ensure_ascii=True)))
                lotes.append(lote)
        return {"lotes":lotes,"resumo":d["resumo"]}

def lote_fiscal(cur,lote):
    cur.execute("SELECT * FROM public.br_inv_nf_lote WHERE id=%s",(lote,))
    rows=dictrows(cur)
    if len(rows)!=1:raise HTTPException(404,"Lote nao localizado.")
    l=rows[0]
    cur.execute("SELECT dados FROM public.br_inv_nf_item WHERE lote_id=%s ORDER BY cod_produto,referencia",(lote,))
    itens=[r[0] if isinstance(r[0],dict) else json.loads(r[0]) for r in cur.fetchall()]
    return l,itens

def chave_lote(l):
    return Nota(cod_empresa=l["cod_empresa"],modelo=l["modelo"],serie=l["serie"],sub_serie=l["sub_serie"],numero=l["numero"])

def comparar_lote(cur,l,itens):
    d=espelho_fiscal(cur,chave_lote(l))
    esperado=Counter((r["cod_produto"],Decimal(r["quantidade"]),Decimal(r["custo"])) for r in itens)
    real=Counter((r["cod_produto"],d6(r["qtde"]),d6(r["vl_unitario"])) for r in d["itens"])
    igual=esperado==real
    n=d["nota"]
    autorizado=str(n["nfe_cod_status"] or "").strip() in ("100","150") and bool(str(n["nfe_protocolo"] or "").strip()) and n["cancelada"]==0
    situacao="DIVERGENCIA" if not igual or (d["operacao"] not in (l["operacao"],"INDEFINIDA")) else "CANCELADA" if n["cancelada"] else "AUTORIZADA - CONFERIR" if autorizado else "ESTOQUE DESABILITADO" if d["estoque_bloqueado"] and d["operacao"]==l["operacao"] else "AGUARDANDO MASCARA / ESTOQUE"
    return {"espelho":d,"itens_conferem":igual,"situacao":situacao}

@router.get("/regularizacao/lotes")
def regularizacao_lotes(cod_empresa:int=Query(ge=1,le=6),usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        acesso_fiscal(cur,usuario)
        cur.execute("SELECT * FROM public.br_inv_nf_lote WHERE cod_empresa=%s ORDER BY criado_em DESC,id",(cod_empresa,))
        return {"lotes":dictrows(cur)}

@router.get("/regularizacao/lotes/{lote}/excel")
def regularizacao_excel(lote:str,usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        acesso_fiscal(cur,usuario);l,itens=lote_fiscal(cur,lote)
    data=planilha_itens([(r["codigo"],Decimal(r["quantidade"]),Decimal(r["custo"])) for r in itens])
    return Response(data,media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers={"Content-Disposition":f'attachment; filename="{l["operacao"]}_{lote[:8]}.xlsx"',"Cache-Control":"no-store"})

@router.post("/regularizacao/lotes/{lote}/vincular")
def regularizacao_vincular(lote:str,body:VincularFiscal,usuario=Depends(obter_usuario_logado)):
    if body.confirmacao!="VINCULAR NF":raise HTTPException(422,"Confirmacao obrigatoria.")
    with transacao() as cur:
        acesso_fiscal(cur,usuario)
        cur.execute("SELECT pg_advisory_xact_lock(%s,%s)",(917042,body.nota.cod_empresa))
        l,itens=lote_fiscal(cur,lote)
        if l["cod_empresa"]!=body.nota.cod_empresa or l["numero"] is not None:raise HTTPException(409,"Empresa divergente ou lote ja vinculado.")
        nf,existentes=nota_aberta(cur,body.nota)
        if existentes:raise HTTPException(409,"Vincule uma NF vazia, antes da importacao.")
        cur.execute("SELECT 1 FROM public.br_inv_nf_lote WHERE "+KEY,body.nota.chave())
        if cur.fetchone():raise HTTPException(409,"NF ja vinculada.")
        cur.execute("UPDATE public.br_inv_nf_lote SET modelo=%s,serie=%s,sub_serie=%s,numero=%s WHERE id=%s",(*body.nota.chave()[1:],lote))
        return {"mensagem":"NF vinculada. Confira e grave os itens carregados diretamente do lote.","nota":body.nota.model_dump(),"lote_id":lote}

@router.get("/regularizacao/lotes/{lote}/conferir")
def regularizacao_conferir(lote:str,usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        acesso_fiscal(cur,usuario);l,itens=lote_fiscal(cur,lote)
        if l["numero"] is None:raise HTTPException(409,"Vincule a NF primeiro.")
        return comparar_lote(cur,l,itens)


def verificar_instalacao(cur):
    cur.execute("SELECT nome,cod_empresa,inativo,u_imp_nf,u_gestor,u_invent_gestor FROM public.csenha WHERE false")
    cur.execute("SELECT "+NF_COLS+" FROM public.tnota_fiscal WHERE false AND "+ELIGIBLE)
    cur.execute("SELECT "+PROD_COLS+",inativo,cod_empresa FROM public.tproduto WHERE false")
    cur.execute("SELECT "+INSERT_COLS+",estoque_movimentado FROM public.tnota_fiscal_item WHERE false")
    cur.execute("SELECT "+FISCAL_NF_COLS+" FROM public.tnota_fiscal WHERE false")
    cur.execute("SELECT "+FISCAL_ITEM_COLS+" FROM public.tnota_fiscal_item WHERE false")
    cur.execute("SELECT cod_empresa,tabela,valor FROM public.tgenerat WHERE false")
    cur.execute("SELECT cod_empresa,cod_deposito,referencia,resposta,data_execucao FROM public.inventario_api_execucao WHERE false")
    cur.execute("SELECT cod_empresa,codigo,processado FROM public.tinvent_dep WHERE false")
    cur.execute("SELECT cod_empresa,cod_invent_dep,cod_produto,cod_deposito,cod_interno,produto,processado,vl_un_fiscal FROM public.tinvent_dep_itens WHERE false")
    cur.execute("SELECT cod_empresa,id,cod_produto,cod_deposito,vl_custo_fiscal,vl_custo FROM public.tproduto_cardex WHERE false")
