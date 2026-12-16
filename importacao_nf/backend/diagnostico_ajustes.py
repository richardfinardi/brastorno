"""Somente leitura. Nao altera o SQLite, o CPS ou a API."""
import sqlite3
import json
import re
from pathlib import Path
from contextlib import closing

def ident(n):
    return '"' + str(n).replace('"','""') + '"'

def shape(v,depth=0):
    if depth>5:return "..."
    if isinstance(v,dict):return {k:shape(x,depth+1) for k,x in list(v.items())[:50]}
    if isinstance(v,list):return [shape(v[0],depth+1)] if v else []
    return type(v).__name__

def selected(v,depth=0):
    if depth>8:return {}
    if isinstance(v,dict):
        out={}
        for k,x in v.items():
            if re.search(r"saldo|estoque|quantidade|qtde|diferenca|alterado|cardex|codigo_inventario|status|referencia|cod_produto|custo",k,re.I) and not isinstance(x,(dict,list)):
                if isinstance(x,(int,float,bool)) or x is None or (isinstance(x,str) and len(x)<120 and re.fullmatch(r"[-\w .:/]+",x)):
                    out[k]=x
            if isinstance(x,(dict,list)):
                sub=selected(x,depth+1)
                if sub:out[k]=sub
        return out
    if isinstance(v,list):
        return [selected(x,depth+1) for x in v[:3] if isinstance(x,(dict,list))] or (v[:5] if all(isinstance(x,(int,float)) for x in v) else [])
    return {}

root=Path.cwd()
print("DIAGNOSTICO REGULARIZACAO FISCAL - SOMENTE LEITURA")
for path in sorted(root.glob("*inventario*.sqlite*")):
    if path.suffix.lower() not in (".sqlite",".sqlite3",".db"):continue
    print("\nSQLITE",path.name)
    try:
        with closing(sqlite3.connect(path.resolve().as_uri()+"?mode=ro",uri=True)) as con:
            con.row_factory=sqlite3.Row
            for row in con.execute("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"):
                name=row["name"]
                print("\n",row["sql"])
                cols=[x["name"] for x in con.execute("PRAGMA table_info("+ident(name)+")")]
                status=next((x for x in cols if x.lower() in ("status","situacao")),None)
                if status:
                    sql="SELECT * FROM "+ident(name)+" WHERE UPPER(CAST("+ident(status)+" AS TEXT)) IN ('APLICADA','APLICADO') LIMIT 3"
                    for sample in con.execute(sql):
                        raw=dict(sample)
                        print("Campos selecionados:",json.dumps(selected(raw),ensure_ascii=True,default=str))
                        for k,v in raw.items():
                            if isinstance(v,str) and v.lstrip().startswith(("{","[")):
                                try:
                                    val=json.loads(v)
                                    print("JSON",k,"estrutura:",json.dumps(shape(val),ensure_ascii=True))
                                    print("JSON",k,"campos ajuste:",json.dumps(selected(val),ensure_ascii=True,default=str))
                                except Exception:pass
    except Exception as e:print("Erro SQLite:",type(e).__name__,str(e))
try:
    from conexao import get_conn
    conn=get_conn()
    try:
        cur=conn.cursor()
        cur.execute("""SELECT table_name,column_name,data_type FROM information_schema.columns
          WHERE table_schema='public' AND (table_name ILIKE '%invent%' OR table_name IN ('tproduto_cardex','tproduto_cardex_loteserie'))
          ORDER BY table_name,ordinal_position""")
        print("\nPOSTGRESQL - ESTRUTURA")
        for row in cur.fetchall():print(*row,sep="\t")
        conn.rollback()
    finally:conn.close()
except Exception as e:print("Erro PostgreSQL:",type(e).__name__,str(e))
# Exibe somente linhas do codigo relacionadas ao resultado da aplicacao, sem copiar o arquivo.
for path in sorted(root.glob("*inventario*.py")):
    print("\nCODIGO",path.name)
    for i,line in enumerate(path.read_text(encoding="utf-8",errors="replace").splitlines(),1):
        if re.search(r"ids_cardex|codigo_inventario|estoque_atual|resultado_aplic|resposta_aplic|estoque_esperado|status.{0,50}APLICADA|APLICADA.{0,50}status|inventario_api_requisicao|inventario_api_execucao",line,re.I) and not re.search(r"senha|password|secret|token|api_key|dsn",line,re.I):
            print(f"{i}: {line.strip()[:350]}")
