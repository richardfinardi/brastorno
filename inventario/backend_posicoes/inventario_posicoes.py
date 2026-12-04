"""Posicoes de estoque Brastorno. Router separado; PostgreSQL; nenhuma alteracao de saldo."""
from contextlib import contextmanager
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from hashlib import sha256
import secrets
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from auth import obter_usuario_logado
from conexao import get_conn

router = APIRouter(prefix="/brastorno/inventario/posicoes", tags=["Inventario - posicoes"])

@contextmanager
def transacao():
    conn = get_conn()
    try:
        cur = conn.cursor()
        try:
            yield cur
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
    finally:
        conn.close()

def habilitado(v):
    return str(v or "").strip().upper() in ("1", "TRUE", "T", "S", "SIM", "Y", "YES")

def permissao(cur, usuario, gestor=False):
    cur.execute("""SELECT nome, u_invent, u_invent_gestor FROM csenha
                   WHERE cod_empresa=1 AND COALESCE(inativo,0)=0
                     AND UPPER(TRIM(nome))=UPPER(TRIM(%s))""", (str(usuario),))
    linhas = cur.fetchall()
    if len(linhas) != 1 or not habilitado(linhas[0][2 if gestor else 1]):
        raise HTTPException(403, "Usuario sem permissao " + ("U_INVENT_GESTOR." if gestor else "U_INVENT."))
    return str(linhas[0][0])

def hash_token(token):
    return sha256(token.encode("utf-8")).hexdigest()

def acesso(cur, usuario, token):
    nome = permissao(cur, usuario)
    if not token or len(token) > 200:
        raise HTTPException(403, "Link invalido.")
    cur.execute("""SELECT id, cod_empresa FROM br_inv_posicao_link
                   WHERE token_hash=%s AND revogado_em IS NULL AND expira_em>NOW()
                   FOR SHARE""", (hash_token(token),))
    linha = cur.fetchone()
    if not linha:
        raise HTTPException(403, "Link expirado, revogado ou invalido.")
    return nome, str(linha[0]), linha[1]

class CriarLink(BaseModel):
    cod_empresa: int = Field(ge=1, le=6)
    dias: int

class Item(BaseModel):
    cod_produto: int = Field(gt=0)
    local_anterior: str = Field(max_length=255)
    local_novo: str = Field(max_length=255)
    u_local_anterior: str = Field(max_length=255)
    u_local_novo: str = Field(max_length=255)

class Envio(BaseModel):
    itens: list[Item] = Field(min_length=1, max_length=200)

@router.post("/links")
def criar_link(body: CriarLink, usuario=Depends(obter_usuario_logado)):
    if body.dias not in (1,3,7,14):
        raise HTTPException(422, "Validade invalida.")
    token = secrets.token_urlsafe(32)
    expira = datetime.now(ZoneInfo("America/Sao_Paulo")).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=body.dias)
    with transacao() as cur:
        nome = permissao(cur, usuario, True)
        cur.execute("""INSERT INTO br_inv_posicao_link
                       (id,cod_empresa,token_hash,criado_por,expira_em)
                       VALUES (%s,%s,%s,%s,%s)""", (str(uuid.uuid4()),body.cod_empresa,hash_token(token),nome,expira))
    return {"token":token,"expira_em":expira}

@router.get("/links")
def listar_links(cod_empresa: int=Query(ge=1,le=6), usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        permissao(cur, usuario, True)
        cur.execute("""SELECT id,criado_por,criado_em,expira_em,
                       revogado_em IS NULL AND expira_em>NOW()
                       FROM br_inv_posicao_link WHERE cod_empresa=%s ORDER BY criado_em DESC""", (cod_empresa,))
        links=[dict(zip(("id","criado_por","criado_em","expira_em","ativo"),row)) for row in cur.fetchall()]
    return {"links":links}

@router.post("/links/{id}/revogar")
def revogar(id: uuid.UUID, cod_empresa: int=Query(ge=1,le=6), usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        nome=permissao(cur,usuario,True)
        cur.execute("""UPDATE br_inv_posicao_link SET revogado_em=NOW(),revogado_por=%s
                       WHERE id=%s AND cod_empresa=%s AND revogado_em IS NULL""",(nome,str(id),cod_empresa))
        if cur.rowcount != 1:
            raise HTTPException(404,"Link nao encontrado ou ja revogado.")
    return {"revogado":True}

@router.get("/perfil")
def perfil(x_inventario_link: str=Header(default=""), usuario=Depends(obter_usuario_logado)):
    with transacao() as cur:
        nome,_,empresa=acesso(cur,usuario,x_inventario_link)
    return {"usuario":nome,"cod_empresa":empresa,"versao_posicoes":2}

@router.get("/itens")
def itens(busca: str=Query(default="",max_length=250), pagina: int=Query(default=1,ge=1,le=100000),
          x_inventario_link: str=Header(default=""), usuario=Depends(obter_usuario_logado)):
    termo=busca.strip()
    with transacao() as cur:
        _,_,empresa=acesso(cur,usuario,x_inventario_link)
        cur.execute("""SELECT codigo,COALESCE(codigo_interno::text,''),COALESCE(nome,''),
                       COALESCE(u_localizacao::text,''),COALESCE(localizacao_estoque::text,'')
                       FROM tproduto WHERE cod_empresa=%s AND codigo>0 AND COALESCE(inativo,0)=0
                       AND (%s='' OR strpos(lower(concat_ws(' ',codigo::text,codigo_interno::text,nome,
                       u_localizacao::text,localizacao_estoque::text)),lower(%s))>0)
                       ORDER BY codigo_interno,codigo LIMIT 51 OFFSET %s""",(empresa,termo,termo,(pagina-1)*50))
        rows=cur.fetchall()
    return {"itens":[dict(zip(("cod_produto","codigo_interno","produto","u_localizacao","localizacao_estoque"),r)) for r in rows[:50]],"tem_mais":len(rows)>50}

@router.post("/enviar")
def enviar(body: Envio, x_inventario_link: str=Header(default=""), usuario=Depends(obter_usuario_logado)):
    if len({i.cod_produto for i in body.itens}) != len(body.itens):
        raise HTTPException(422,"Produto duplicado no envio.")
    confirmados=0
    with transacao() as cur:
        nome,link_id,empresa=acesso(cur,usuario,x_inventario_link)
        for i in sorted(body.itens,key=lambda x:x.cod_produto):
            novo=i.local_novo.strip()
            novo_u=i.u_local_novo.strip()
            if any(ord(c)<32 or ord(c)==127 for c in novo+novo_u):
                raise HTTPException(422,"Posicao contem caracteres invalidos.")
            cur.execute("""SELECT COALESCE(localizacao_estoque::text,''), COALESCE(u_localizacao::text,'')
                           FROM tproduto WHERE cod_empresa=%s AND codigo=%s
                           AND COALESCE(inativo,0)=0 FOR UPDATE""",(empresa,i.cod_produto))
            rows=cur.fetchall()
            if len(rows)!=1:
                raise HTTPException(409,"Produto "+str(i.cod_produto)+" indisponivel.")
            atual,atual_u=rows[0]
            # Nao sobrescreve campo que o operador nao editou.
            final=atual if i.local_anterior==novo else novo
            final_u=atual_u if i.u_local_anterior==novo_u else novo_u
            if (i.local_anterior!=novo and atual not in (i.local_anterior,novo)) or (i.u_local_anterior!=novo_u and atual_u not in (i.u_local_anterior,novo_u)):
                raise HTTPException(409,"Produto "+str(i.cod_produto)+": localizacao alterada no CPS. Desfaca o rascunho e consulte novamente. Nenhuma alteracao deste lote foi gravada.")
            if atual==final and atual_u==final_u:
                confirmados+=1
                continue
            cur.execute("""UPDATE tproduto SET
                           localizacao_estoque=CASE WHEN %s THEN %s ELSE localizacao_estoque END,
                           u_localizacao=CASE WHEN %s THEN %s ELSE u_localizacao END
                           WHERE cod_empresa=%s AND codigo=%s""",
                        (atual!=final,final,atual_u!=final_u,final_u,empresa,i.cod_produto))
            if cur.rowcount!=1:
                raise HTTPException(409,"Falha na atualizacao do produto.")
            cur.execute("""INSERT INTO br_inv_posicao_log
                           (link_id,cod_empresa,cod_produto,usuario,local_anterior,local_novo,u_local_anterior,u_local_novo)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",(link_id,empresa,i.cod_produto,nome,atual,final,atual_u,final_u))
            confirmados+=1
    return {"confirmados":confirmados}
