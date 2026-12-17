@echo off
setlocal
set "DESTINO=C:\api-dados"
if not "%~1"=="" set "DESTINO=%~1"
echo ====================================================
echo     BRASTORNO - INVENTARIO SEM DIFERENCA V39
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
python -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V39'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:usar_py
py -3 -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V39'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:sem_python
echo ERRO: Python 3.10 ou superior nao encontrado.
set "RC=1"
:fim
echo Codigo de retorno: %RC%
pause
exit /b %RC%
# PYTHON_EMBEDDED_V39
import os, sys, shutil, tempfile
from pathlib import Path
from datetime import datetime

MARK = 'BRASTORNO_CONCLUIR_SEM_DIFERENCA_V39'
helper = '''def _br39_lotes_iguais(item, atual):
    """Conservador: so ignora escrita se nao houver mudanca de lotes."""
    contados=item.get('lotes')
    existentes=atual.get('lotes')
    if contados is None:
        return str(atual.get('tipo_controle')) == '0' and not existentes
    if not isinstance(contados,list) or not isinstance(existentes,list):
        return False
    def mapa(lotes):
        dados={}
        for lote in lotes:
            nome=str(lote['nome']).strip().casefold()
            qtd=Decimal(str(lote['qtde']))
            if not nome or nome in dados or not qtd.is_finite() or qtd<0:
                raise ValueError('Lote ambiguo')
            dados[nome]=qtd
        return {nome:qtd for nome,qtd in dados.items() if qtd!=0}
    try:
        return mapa(contados)==mapa(existentes)
    except (KeyError,TypeError,ValueError,InvalidOperation):
        return False


def _br39_ajustou_cps(row):
    if row['status']!='APLICADA':
        return False
    try:
        resultado=json.loads(row['resultado'] or '{}')
        return not (isinstance(resultado,dict) and resultado.get('concluido_sem_ajuste') is True)
    except (ValueError,TypeError):
        return True


def _decidir(e,rid,usuario,aplicar):'''
old = '''        # O operador original e mantido no historico CPS; gestor autoriza o processamento.
        rem=RemessaInventario(**doc)
        _simular(rem)
        from inventario_escrita_v22 import aplicar_inventario_v22
        result=aplicar_inventario_v22(rem)  # exige flag de escrita V2.2 no servidor.'''
new = '''        # BRASTORNO_CONCLUIR_SEM_DIFERENCA_V39
        rem=RemessaInventario(**doc)
        item=doc['itens'][0]
        saldo_original=Decimal(str(item['estoque_esperado']))
        saldo_atual=Decimal(str(atual[0]['qtde_total']))
        if qtde_contada == saldo_original and qtde_contada != saldo_atual:
            raise HTTPException(409,'Saldo CPS alterado apos a contagem. Solicite recontagem.')
        if (qtde_contada == saldo_original == saldo_atual and
                _br39_lotes_iguais(item,atual[0])):
            if not item.get('versao') or item['versao'] != atual[0].get('versao'):
                raise HTTPException(409,'Estoque CPS alterado apos a contagem. Solicite recontagem.')
            if not _v36_env_atual().get('habilitado'):
                raise HTTPException(403,'Aplicacao no CPS bloqueada no servidor / Regras.')
            result={'status':'APLICADO','alterado':False,'ids_cardex':[],
                    'concluido_sem_ajuste':True,'nenhuma_alteracao_cps':True,
                    'cod_produto':int(row['cod_produto']),
                    'saldo_cps':str(saldo_atual),'qtde_contada':str(qtde_contada),
                    'mensagem':'Contagem concluida sem diferenca e sem movimentacao no CPS.'}
        else:
            _simular(rem)
            from inventario_escrita_v22 import aplicar_inventario_v22
            result=aplicar_inventario_v22(rem)  # exige flag de escrita V2.2 no servidor.'''
repls = [
    ('def _decidir(e,rid,usuario,aplicar):',helper),
    (old,new),
    ("                  'ajustou_cps':r['status']=='APLICADA'}", "                  'ajustou_cps':_br39_ajustou_cps(r)}"),
    ("                'ajuste_ja_feito_cps':bool(c and c['aplicadas']),", "                'ajuste_ja_feito_cps':bool(c and any(h['ajustou_cps'] for h in c['historico'])),"),
    ("SELECT id,cod_produto,status FROM contagens\n           WHERE cod_empresa=? AND cod_produto IN (", "SELECT id,cod_produto,status,resultado FROM contagens\n           WHERE cod_empresa=? AND cod_produto IN ("),
    ("aplicados=[r for r in rows if r['status']=='APLICADA']", "aplicados=[r for r in rows if _br39_ajustou_cps(r)]"),
    ("(e,int(r['cod_produto']),r['id'],r['status'],int(r['status']=='APLICADA'),", "(e,int(r['cod_produto']),r['id'],r['status'],int(_br39_ajustou_cps(r)),")
]

def main():
    pasta=Path(sys.argv[1]) if len(sys.argv)>1 else Path(r'C:\api-dados')
    alvo=pasta/'inventario_web_brastorno.py'
    print('Arquivo: '+str(alvo))
    if not alvo.is_file():
        raise RuntimeError('Arquivo nao encontrado.')
    bruto=alvo.read_bytes()
    encoding='utf-8-sig' if bruto.startswith(b'\xef\xbb\xbf') else 'utf-8'
    texto=bruto.decode(encoding).replace('\r\n','\n')
    if MARK in texto:
        for trecho in ('def _br39_lotes_iguais(', 'def _br39_ajustou_cps(', "'concluido_sem_ajuste':True", *[b for a,b in repls[2:]]):
            if trecho not in texto:
                raise RuntimeError('Patch parcial detectado. Nenhum arquivo alterado.')
        compile(texto,str(alvo),'exec')
        print('OK: V39 ja instalada. Reinicie a API se ainda nao reiniciou.')
        return
    for a,b in repls:
        if texto.count(a)!=1:
            raise RuntimeError('Versao diferente da esperada. Nenhum arquivo alterado. Trecho: '+a.splitlines()[0])
        texto=texto.replace(a,b,1)
    compile(texto,str(alvo),'exec')
    if b'\r\n' in bruto:
        texto=texto.replace('\n','\r\n')
    backup=alvo.with_name(alvo.name+'.'+datetime.now().strftime('%Y%m%d_%H%M%S_%f')+'.bak')
    shutil.copy2(alvo,backup)
    fd,tmp=tempfile.mkstemp(prefix='inventario_v39_',suffix='.tmp',dir=str(pasta))
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(texto.encode(encoding)); f.flush(); os.fsync(f.fileno())
        if alvo.read_bytes()!=bruto:
            raise RuntimeError('Arquivo alterado durante instalacao. Operacao cancelada.')
        os.replace(tmp,alvo)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)
    print('OK: Atualizacao V39 instalada.')
    print('Backup: '+str(backup))
    print('Nenhum banco de dados ou arquivo .env foi alterado.')
    print('Reinicie a API Brastorno pelo procedimento habitual.')

if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        print('ERRO: '+str(exc))
        sys.exit(1)
