@echo off
setlocal
set "DESTINO=C:\api-dados"
if not "%~1"=="" set "DESTINO=%~1"
echo ====================================================
echo     BRASTORNO - MENSAGENS DE CONFERENCIA V40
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
python -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V40'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:usar_py
py -3 -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V40'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:sem_python
echo ERRO: Python 3.10 ou superior nao encontrado.
set "RC=1"
:fim
echo Codigo de retorno: %RC%
pause
exit /b %RC%
# PYTHON_EMBEDDED_V40
import os, sys, shutil, tempfile
from pathlib import Path
from datetime import datetime

MARK = 'BRASTORNO_MENSAGENS_CONFERENCIA_V40'
helper = '''# BRASTORNO_MENSAGENS_CONFERENCIA_V40
def _br40_num(v, sinal=False):
    n=Decimal(str(v))
    if n==0:n=Decimal(0)
    txt=format(n, '+,f' if sinal and n!=0 else ',f')
    if '.' in txt:txt=txt.rstrip('0').rstrip('.')
    return txt.replace(',','@').replace('.',',').replace('@','.')


def _br40_conflito(item, produto):
    codigo=str(produto.get('codigo_interno') or item.get('cod_produto'))
    anterior=Decimal(str(item['estoque_esperado']))
    atual=Decimal(str(produto['qtde_total']))
    contado=Decimal(str(item['qtde_inventariada']))
    if anterior!=atual:
        msg=('Saldo CPS mudou apos a contagem. Saldo anterior: '+_br40_num(anterior)+
             '; atual: '+_br40_num(atual)+'; variacao: '+_br40_num(atual-anterior,True)+
             '; contado: '+_br40_num(contado)+'; diferenca original: '+_br40_num(contado-anterior,True)+
             '. Solicite recontagem.')
    else:
        msg=('Saldo CPS permanece '+_br40_num(atual)+', mas os dados de estoque mudaram (versao). '+
             'Contado: '+_br40_num(contado)+'. Confira reservas/lotes e solicite recontagem.')
    return 'Material '+codigo+': '+msg


def _decidir(e,rid,usuario,aplicar):'''
old = '''            _simular(rem)
            from inventario_escrita_v22 import aplicar_inventario_v22
            result=aplicar_inventario_v22(rem)  # exige flag de escrita V2.2 no servidor.'''
new = '''            try:
                _simular(rem)
                from inventario_escrita_v22 import aplicar_inventario_v22
                result=aplicar_inventario_v22(rem)  # exige flag de escrita V2.2 no servidor.
            except HTTPException as exc:
                detalhe=str(exc.detail).lower()
                if exc.status_code==409 and ('estoque/versao desatualizados' in detalhe or
                        'estoque/versão desatualizados' in detalhe):
                    # Releitura somente para informar. Nunca atualiza a versao do payload.
                    _, recente=_read_products(e,1,1,0,cod_produtos=[int(row['cod_produto'])])
                    raise HTTPException(409,_br40_conflito(item,recente[0] if recente else atual[0])) from exc
                raise'''
repls=[
    ('def _decidir(e,rid,usuario,aplicar):',helper),
    ("raise HTTPException(409,'Saldo CPS alterado apos a contagem. Solicite recontagem.')",
     "raise HTTPException(409,_br40_conflito(item,atual[0]))"),
    ("raise HTTPException(409,'Estoque CPS alterado apos a contagem. Solicite recontagem.')",
     "raise HTTPException(409,_br40_conflito(item,atual[0]))"),
    (old,new),
    ("'erro':str(exc.detail)[:240]", "'erro':str(exc.detail)[:500]")
]

def main():
    pasta=Path(sys.argv[1]) if len(sys.argv)>1 else Path(r'C:\api-dados')
    alvo=pasta/'inventario_web_brastorno.py'
    bruto=alvo.read_bytes()
    enc='utf-8-sig' if bruto.startswith(b'\xef\xbb\xbf') else 'utf-8'
    texto=bruto.decode(enc).replace('\r\n','\n')
    if MARK in texto:
        if any(b not in texto for a,b in repls):
            raise RuntimeError('Patch parcial ou versao modificada. Nenhum arquivo alterado.')
        compile(texto,str(alvo),'exec')
        print('OK: V40 ja instalada.')
        return
    if 'BRASTORNO_CONCLUIR_SEM_DIFERENCA_V39' not in texto:
        raise RuntimeError('V39 nao localizada. Nenhum arquivo alterado.')
    for a,b in repls:
        if texto.count(a)!=1:
            raise RuntimeError('Versao diferente da esperada: '+a.splitlines()[0])
        texto=texto.replace(a,b,1)
    compile(texto,str(alvo),'exec')
    if b'\r\n' in bruto: texto=texto.replace('\n','\r\n')
    backup=alvo.with_name(alvo.name+'.'+datetime.now().strftime('%Y%m%d_%H%M%S_%f')+'.bak')
    shutil.copy2(alvo,backup)
    fd,tmp=tempfile.mkstemp(prefix='inventario_v40_',suffix='.tmp',dir=str(pasta))
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(texto.encode(enc)); f.flush(); os.fsync(f.fileno())
        if alvo.read_bytes()!=bruto:
            raise RuntimeError('Arquivo alterado durante instalacao. Operacao cancelada.')
        os.replace(tmp,alvo)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    print('OK: Atualizacao V40 instalada.')
    print('Backup: '+str(backup))
    print('Travas, estoque, SQLite e .env preservados. Reinicie a API.')

if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        print('ERRO: '+str(exc))
        sys.exit(1)
