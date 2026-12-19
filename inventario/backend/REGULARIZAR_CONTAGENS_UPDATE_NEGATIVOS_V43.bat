@echo off
setlocal
set "DESTINO=C:\api-dados"
if not "%~1"=="" set "DESTINO=%~1"
echo ====================================================
echo     BRASTORNO - RECUPERACAO EM LOTE DE CONTAGENS V43
echo ====================================================
where py >nul 2>&1
if not errorlevel 1 (
    py -3 -c "import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)" >nul 2>&1
    if not errorlevel 1 goto usar_py
)
where python >nul 2>&1
if errorlevel 1 goto sem_python
python -c "import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)" >nul 2>&1
if errorlevel 1 goto sem_python
python -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_RECUPERAR_V43'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:usar_py
py -3 -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_RECUPERAR_V43'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:sem_python
echo ERRO: Python 3.10 ou superior nao encontrado.
set "RC=1"
:fim
echo Codigo de retorno: %RC%
pause
exit /b %RC%
# PYTHON_EMBEDDED_RECUPERAR_V43
"""One-time recovery of pending inventory versions after the two SQL updates.
CPS read only. Changes strictly limited to the stored version of eligible pending
counts. SQLite backup and per-count audit before/within the atomic transaction.
"""
import copy
import csv
import getpass
import json
import os
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from datetime import datetime
from decimal import Decimal
from pathlib import Path

EPS = Decimal('0.000001')
HASH = re.compile(r'^[a-f0-9]{64}$')
FIELDS = ('qtde_solicitada','qtde_solicitada_reservada')
PRODUCT_KEYS = ('cod_produto','codigo_interno','tipo_controle','tipo_do_produto',
                'tipo_item','materia_prima','classificacao_de_item','estoque_produto',
                'inativo','metodo_reposicao','possui_cadastro_deposito','qtde_total',
                'qtde_reservada','qtde_disponivel',*FIELDS)
AUDIT = 'historico_regularizacao_versao_v43'


def dec(v):
    q=Decimal(str(v))
    if not q.is_finite(): raise ValueError('Quantidade invalida')
    return q


def perto(a,b):
    return abs(dec(a)-dec(b))<=EPS


def dt(v):
    d=v if isinstance(v,datetime) else datetime.fromisoformat(str(v))
    return d.astimezone().replace(tzinfo=None) if d.tzinfo else d


def data_v42(base):
    # The first real V42 transition backup has the V41 marker but no V42 marker.
    ts=[]
    for f in base.glob('inventario_brastorno.py.*.bak'):
        m=re.fullmatch(r'inventario_brastorno\.py\.(\d{8}_\d{6}_\d{6})\.bak', f.name)
        if not m: continue
        s=f.read_text(encoding='utf-8-sig')
        if 'BRASTORNO_RESERVA_REAL_V41' in s and 'BRASTORNO_VERSAO_ESTOQUE_V42' not in s:
            ts.append(datetime.strptime(m.group(1),'%Y%m%d_%H%M%S_%f'))
    return min(ts) if ts else None


def state_from_product(api,p,e,d):
    def aux(name):
        return sorted((api._serial(r) for r in p[name]),
            key=lambda x:json.dumps(x,sort_keys=True,default=str))
    state={'empresa':e,'deposito':d,
           'produto':{k:p[k] for k in PRODUCT_KEYS},
           'lotes':aux('_lotes_full'),'reservas':aux('_reservas_full'),'nfs':aux('_nfs_full')}
    # Verify exact state serialization against both hashes of the installed V42.
    if api._hash_state(state)!=p['_versao_legada_v42']:
        raise RuntimeError('Formato do hash legado diferente do esperado.')
    normal=copy.deepcopy(state)
    for k in FIELDS: normal['produto'].pop(k)
    if api._hash_state(normal)!=p['versao']:
        raise RuntimeError('Formato do hash V42 diferente do esperado.')
    return state


def prova_hash(api,p,original,e,d,pares):
    if not pares: return False
    estado=state_from_product(api,p,e,d)
    atuais=tuple(float(dec(p[k])) for k in FIELDS)
    candidates=set()
    for a,b in pares:
        if a is None or b is None: continue
        par=(float(dec(a)),float(dec(b)))
        candidates.update((par,(par[0],atuais[1]),(atuais[0],par[1])))
    for antigo in candidates:
        # Exact reconstruction of the user's two UPDATEs.
        if not any(x<0 for x in antigo): continue
        if tuple(max(0.0,x) for x in antigo)!=atuais: continue
        for k,v in zip(FIELDS,antigo): estado['produto'][k]=v
        if api._hash_state(estado)==original: return True
    return False


def avaliar(api,row,p,pares,ultimo_mov,cardex_ok,execucoes,tipos,cutoff):
    doc=json.loads(row['payload'])
    items=doc['itens']
    e,d,c=int(row['cod_empresa']),int(row['cod_deposito']),int(row['cod_produto'])
    if e not in range(1,7) or d!=1 or len(items)!=1:
        return 'ESCOPO_NAO_SUPORTADO',None
    item=items[0]
    if (int(doc['cod_empresa']),int(doc['cod_deposito']),int(item['cod_produto']))!=(e,d,c):
        return 'IDENTIFICACAO_DIVERGENTE',None
    if dt(row['criada_em'])>cutoff: return 'POSTERIOR_A_CORRECAO',None
    if not p: return 'PRODUTO_NAO_LOCALIZADO',None
    original=str(item['versao']).lower()
    if not HASH.fullmatch(original): return 'VERSAO_INVALIDA',None
    if original in (p['versao'],p['_versao_legada_v42']):
        return 'VERSAO_JA_VALIDA',None
    if not HASH.fullmatch(p['versao']): return 'VERSAO_CPS_INVALIDA',None
    if doc['referencia'] in execucoes: return 'REFERENCIA_JA_EXECUTADA_CPS',None
    if not perto(item['estoque_esperado'],p['qtde_total']): return 'SALDO_FISICO_MUDOU',None
    if 'qtde_reservada_no_envio' not in item: return 'SEM_RESERVA_ORIGINAL',None
    reserva=dec(p['qtde_reservada'])
    if reserva<0 or not perto(item['qtde_reservada_no_envio'],reserva):
        return 'RESERVA_REAL_MUDOU',None
    if dec(item['qtde_inventariada'])+EPS<reserva: return 'CONTADO_ABAIXO_RESERVA',None
    atuais=[dec(p[k]) for k in FIELDS]
    if any(q<0 for q in atuais) or not any(q==0 for q in atuais):
        return 'FORA_PERFIL_UPDATE_NEGATIVOS',None
    # First try to prove the original SHA256 with quantities recorded in Kardex.
    if prova_hash(api,p,original,e,d,pares):
        metodo='HASH_ORIGINAL_COMPROVADO'
    else:
        # Explicit one-time operator revalidation, never a general hash bypass.
        # No lot modification is allowed without cryptographic proof.
        if not cardex_ok: return 'SEM_HISTORICO_CARDEX',None
        if str(p.get('tipo_controle'))!='0' or item.get('lotes') is not None or p['_lotes_full']:
            return 'LOTE_SEM_PROVA_HISTORICA',None
        if p['_nfs_full'] or p['tem_nf_com_saldo']: return 'VINCULO_FISCAL',None
        if not p['possui_cadastro_deposito']: return 'SEM_DEPOSITO',None
        if not item.get('unidade_contagem') or str(item['unidade_contagem']).strip().upper()!=str(p['unidade']).strip().upper():
            return 'UNIDADE_SEM_CONFIRMACAO',None
        if ultimo_mov is not None and dt(ultimo_mov)>=dt(row['criada_em']):
            return 'MOVIMENTO_CARDEX_APOS_CONTAGEM',None
        if not perto(p['qtde_disponivel'],dec(p['qtde_total'])-reserva):
            return 'DISPONIBILIDADE_DIVERGENTE',None
        metodo='REVALIDACAO_CONTROLADA_SEM_LOTES'
    # Preserve the operator, reference, quantity, status, original stock,
    # physical-reserve snapshot and all other fields. Run existing API validation.
    novo=copy.deepcopy(doc)
    novo['itens'][0]['versao']=p['versao']
    rem=api.RemessaInventario(**novo)
    api._validar_linha(rem.itens[0],p,tipos)
    return metodo,json.dumps(novo,ensure_ascii=True)


def connect_sqlite(path,mode):
    con=sqlite3.connect(path.as_uri()+'?mode='+mode,uri=True,timeout=20)
    con.row_factory=sqlite3.Row
    con.execute('PRAGMA busy_timeout=20000')
    return con


def pendentes(path,cutoff):
    con=connect_sqlite(path,'ro')
    try:
        cols={r[1] for r in con.execute('PRAGMA table_info(contagens)')}
        required={'id','cod_empresa','cod_deposito','cod_produto','criada_em','status',
                  'payload','desconsiderada_teste'}
        if not required.issubset(cols): raise RuntimeError('Schema SQLite diferente do esperado.')
        prior=set()
        if con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(AUDIT,)).fetchone():
            prior={r[0] for r in con.execute('SELECT contagem_id FROM '+AUDIT)}
        rows=con.execute("""SELECT * FROM contagens WHERE status='PENDENTE'
          AND cod_deposito=1 AND COALESCE(desconsiderada_teste,0)=0
          ORDER BY cod_empresa,cod_produto,criada_em""").fetchall()
        return [dict(r) for r in rows if r['id'] not in prior and dt(r['criada_em'])<=cutoff]
    finally: con.close()


def historico(api,e,d,codigos,refs):
    # Postgres reads explicitly read-only, never any UPDATE/INSERT in CPS.
    con=api._db_conn()
    pares=defaultdict(list)
    ultimo={}
    try:
        api._begin_readonly(con)
        with con.cursor() as cur:
            cur.execute("""SELECT referencia FROM inventario_api_execucao
              WHERE cod_empresa=%s AND cod_deposito=%s AND referencia=ANY(%s)""",(e,d,refs))
            execucoes={x[0] for x in cur.fetchall()}
            cur.execute("""SELECT x.codigo,h.qtde_solicitada,h.qtde_solicitada_reservada
              FROM unnest(%s::integer[]) AS x(codigo)
              CROSS JOIN LATERAL (
                SELECT qtde_solicitada,qtde_solicitada_reservada
                  FROM tproduto_cardex
                 WHERE cod_empresa=%s AND cod_deposito=%s AND cod_produto=x.codigo
                 ORDER BY dt_hora_movimentacao DESC,id DESC LIMIT 60
              ) h""",(codigos,e,d))
            for k,a,b in cur.fetchall(): pares[int(k)].append((a,b))
            cur.execute("""SELECT x.codigo,h.dt_hora_movimentacao
              FROM unnest(%s::integer[]) AS x(codigo)
              CROSS JOIN LATERAL (
                SELECT dt_hora_movimentacao
                  FROM tproduto_cardex
                 WHERE cod_empresa=%s AND cod_deposito=%s AND cod_produto=x.codigo
                   AND ABS(COALESCE(qtde_movimentada,0)) > 0.000001
                 ORDER BY dt_hora_movimentacao DESC,id DESC LIMIT 1
              ) h""",(codigos,e,d))
            ultimo={int(k):v for k,v in cur.fetchall()}
        return pares,ultimo,execucoes
    finally: con.rollback();con.close()


def gravar(path,changes,backup):
    # API must be stopped while this is run. CAS and transaction prevent
    # stale or already-approved counts from being changed.
    ro=connect_sqlite(path,'ro')
    try:
        dest=sqlite3.connect(str(backup))
        try: ro.backup(dest)
        finally: dest.close()
    finally: ro.close()
    con=connect_sqlite(path,'rw')
    try:
        con.execute('BEGIN IMMEDIATE')
        con.execute('''CREATE TABLE IF NOT EXISTS historico_regularizacao_versao_v43 (
          contagem_id TEXT PRIMARY KEY, cod_empresa INTEGER NOT NULL,
          cod_produto INTEGER NOT NULL, criado_em TEXT NOT NULL,
          operador_servidor TEXT NOT NULL, motivo TEXT NOT NULL,
          metodo TEXT NOT NULL, versao_anterior TEXT NOT NULL,
          versao_nova TEXT NOT NULL, payload_anterior TEXT NOT NULL)''')
        for r,payload,metodo in changes:
            old=json.loads(r['payload'])['itens'][0]['versao']
            new=json.loads(payload)['itens'][0]['versao']
            u=con.execute("""UPDATE contagens SET payload=? WHERE id=? AND cod_empresa=?
             AND cod_produto=? AND status='PENDENTE'
             AND COALESCE(desconsiderada_teste,0)=0 AND payload=?""",
              (payload,r['id'],r['cod_empresa'],r['cod_produto'],r['payload']))
            if u.rowcount!=1: raise RuntimeError('Contagem alterada durante a operacao: '+r['id'])
            con.execute('INSERT INTO '+AUDIT+' VALUES (?,?,?,?,?,?,?,?,?,?)',
              (r['id'],r['cod_empresa'],r['cod_produto'],datetime.now().isoformat(),
               getpass.getuser(),'SQL: QTDE_SOLICITADA E QTDE_SOLICITADA_RESERVADA NEGATIVAS -> ZERO',
               metodo,old,new,r['payload']))
        con.commit()
    except Exception: con.rollback();raise
    finally: con.close()


def main():
    base=Path(sys.argv[1] if len(sys.argv)>1 else r'C:\api-dados').resolve()
    path=base/'inventario_web_brastorno.sqlite3'
    if not path.is_file(): raise RuntimeError('Banco SQLite do inventario nao encontrado.')
    src=(base/'inventario_brastorno.py').read_text(encoding='utf-8-sig')
    if 'BRASTORNO_VERSAO_ESTOQUE_V42' not in src or 'BRASTORNO_RESERVA_REAL_V41' not in src:
        raise RuntimeError('Instale V41 e V42 antes desta recuperacao.')
    os.chdir(base);sys.path.insert(0,str(base))
    from dotenv import load_dotenv
    load_dotenv(base/'.env')
    import inventario_brastorno as api
    print('CPS: SOMENTE LEITURA. SQLite: primeiro simulacao, depois confirmacao unica.')
    print('ATENCAO: execute com a API parada. Nenhum saldo sera aplicado no CPS.')
    inst=data_v42(base)
    default=inst.strftime('%Y-%m-%d %H:%M:%S') if inst else ''
    raw=input('Data/hora limite das contagens afetadas (AAAA-MM-DD HH:MM:SS)'+
              (' [Enter = instalacao V42: '+default+']' if default else '')+': ').strip()
    if not raw and default: raw=default
    if not raw: raise RuntimeError('Informe data/hora do UPDATE antes da instalacao V42.')
    cutoff=dt(raw)
    if inst and cutoff>inst: raise RuntimeError('Limite posterior a instalacao V42; nao pode abranger hashes novos.')
    if cutoff>datetime.now(): raise RuntimeError('Data limite futura.')
    rows=pendentes(path,cutoff)
    print('Contagens pendentes no periodo: '+str(len(rows)),flush=True)
    tipos=api._tipos_lote()
    grouped=defaultdict(list)
    for row in rows: grouped[int(row['cod_empresa'])].append(row)
    report=[];changes=[]
    for e,items in sorted(grouped.items()):
        for off in range(0,len(items),100):
            batch=items[off:off+100]
            codigos=sorted({int(r['cod_produto']) for r in batch})
            refs=[str(json.loads(r['payload'])['referencia']) for r in batch]
            _,products=api._read_products(e,1,len(codigos),0,for_sim=True,cod_produtos=codigos)
            by_code={int(p['cod_produto']):p for p in products}
            if len(by_code)!=len(products): raise RuntimeError('Produtos duplicados no CPS.')
            pares,ultimo,execucoes=historico(api,e,1,codigos,refs)
            for r in batch:
                c=int(r['cod_produto']);p=by_code.get(c)
                try:
                    motivo,new=avaliar(api,r,p,pares.get(c,[]),ultimo.get(c),True,execucoes,tipos,cutoff)
                    detalhe=''
                except Exception as exc:
                    motivo,new='VALIDACAO_API_BLOQUEOU',None
                    detalhe=str(getattr(exc,'detail',type(exc).__name__))[:300]
                if new is not None: changes.append((r,new,motivo))
                report.append({'empresa':e,'codigo_produto':c,
                  'codigo_interno':p['codigo_interno'] if p else '',
                  'contagem_id':r['id'],'resultado':motivo,'detalhe':detalhe})
            print('Empresa %s: %s/%s analisadas.'%(e,min(off+100,len(items)),len(items)),flush=True)
    stamp=datetime.now().strftime('%Y%m%d_%H%M%S_%f')
    output=base/('RELATORIO_REGULARIZACAO_V43_'+stamp+'.csv')
    with output.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=['empresa','codigo_produto','codigo_interno','contagem_id','resultado','detalhe'],delimiter=';')
        w.writeheader();w.writerows(report)
    print('\nRESUMO (SEM GRAVACAO):')
    for k,n in Counter(r['resultado'] for r in report).most_common(): print('  %s: %d'%(k,n))
    print('Relatorio: '+str(output))
    print('Elegiveis para recuperar em lote: '+str(len(changes)))
    if not changes: return
    print('HASH_ORIGINAL_COMPROVADO = prova exata do hash anterior com dados do Cardex.')
    print('REVALIDACAO_CONTROLADA_SEM_LOTES = operador confirma que o UPDATE foi apenas')
    print('nos dois campos solicitados; estoque, reserva, unidade e Cardex conferidos.')
    print('O hash antigo nao permite provar o valor anterior nessa segunda categoria.')
    phrase='REGULARIZAR '+str(len(changes))
    if input('Para atualizar SOMENTE os hashes no SQLite, digite '+phrase+': ').strip()!=phrase:
        print('Cancelado. Nenhuma contagem alterada.');return
    backup=base/('inventario_web_brastorno_ANTES_V43_'+stamp+'.sqlite3')
    gravar(path,changes,backup)
    print('OK: '+str(len(changes))+' contagens regularizadas, mantidas PENDENTES.')
    print('Backup: '+str(backup))
    print('Inicie a API e aplique as contagens pelo portal normalmente.')
    print('Nenhum estoque/solicitacao/reserva foi gravado no CPS.')


if __name__=='__main__':
    try: main()
    except Exception as exc:
        print('ERRO: '+str(exc))
        sys.exit(1)
