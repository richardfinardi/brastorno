@echo off
setlocal
set "DESTINO=C:\api-dados"
if not "%~1"=="" set "DESTINO=%~1"
echo ====================================================
echo     BRASTORNO - INVENTARIO VERSAO DE ESTOQUE V42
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
python -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V42'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:usar_py
py -3 -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V42'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:sem_python
echo ERRO: Python 3.10 ou superior nao encontrado.
set "RC=1"
:fim
echo Codigo de retorno: %RC%
pause
exit /b %RC%
# PYTHON_EMBEDDED_V42
import ast
import hashlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path
from datetime import datetime

MARK = 'BRASTORNO_VERSAO_ESTOQUE_V42'
G = '_versao_legada_v42'
HASH_OLD = '        p["versao"] = _hash_state(state)'
HASH_NEW = '''        # BRASTORNO_VERSAO_ESTOQUE_V42
        p["_versao_legada_v42"] = _hash_state(state)
        state["produto"].pop("qtde_solicitada")
        state["produto"].pop("qtde_solicitada_reservada")
        p["versao"] = _hash_state(state)'''
CHECK_OLD = 'p["versao"] != item.versao'
CHECK_NEW = 'item.versao not in (p["versao"], p.get("_versao_legada_v42"))'
WEB_OLD = "item['versao'] != atual[0].get('versao')"
WEB_NEW = "item['versao'] not in (atual[0].get('versao'), atual[0].get('_versao_legada_v42'))"


def read(path):
    raw = path.read_bytes()
    enc = 'utf-8-sig' if raw.startswith(b'\xef\xbb\xbf') else 'utf-8'
    return raw, enc, raw.decode(enc).replace('\r\n','\n')


def replace_once(src, old, new):
    if src.count(old) != 1:
        raise RuntimeError('Trecho esperado nao localizado de forma unica: ' + old.strip().splitlines()[0])
    return src.replace(old, new, 1)


def astshape(x):
    return ast.dump(x, include_attributes=False)


def function(tree, name):
    found = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name]
    if len(found) != 1:
        raise RuntimeError('Funcao nao localizada: ' + name)
    return found[0]


def verify_core(src):
    tree = ast.parse(src)
    f = function(tree, '_produtos_pagina')
    # Confirm that the five quantities remain available for CPS and that
    # the historical full hash is computed before the two keys are removed.
    matching = [n for n in ast.walk(f) if isinstance(n, ast.For)
                and any(isinstance(z, ast.Assign) and any(
                    isinstance(t, ast.Subscript) and isinstance(t.value, ast.Name) and
                    t.value.id == 'p' and isinstance(t.slice, ast.Constant) and t.slice.value == G
                    for t in z.targets) for z in n.body)]
    if len(matching) != 1:
        raise RuntimeError('Hash de compatibilidade nao localizado.')
    statements = ast.parse(__import__('textwrap').dedent(HASH_NEW)).body
    seq = [astshape(x) for x in statements]
    body = [astshape(x) for x in matching[0].body]
    if sum(body[i:i+len(seq)] == seq for i in range(len(body))) != 1:
        raise RuntimeError('Ordem dos hashes diferente do esperado.')
    validator = function(tree, '_validar_linha')
    expected = astshape(ast.parse(CHECK_NEW, mode='eval').body)
    if sum(astshape(n)==expected for n in ast.walk(validator)) != 1:
        raise RuntimeError('Comparacao de versao nao confirmada.')
    # V41 remains mandatory: only physical stock reservation protects quantity.
    real = astshape(ast.parse('max(Decimal(0), _decimal(p["qtde_reservada"]))', mode='eval').body)
    if not any(isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='minimo' for t in n.targets)
               and astshape(n.value)==real for n in ast.walk(validator)):
        raise RuntimeError('Instale a correcao de reserva real V41 antes da V42.')
    return tree


def patch_core(src):
    if MARK in src:
        verify_core(src)
        return src
    src = replace_once(src, HASH_OLD, HASH_NEW)
    src = replace_once(src, CHECK_OLD, CHECK_NEW)
    verify_core(src)
    return src


def patch_web(src):
    if WEB_NEW in src:
        if src.count(WEB_NEW) != 1 or WEB_OLD in src:
            raise RuntimeError('Patch WEB parcial ou duplicado.')
        return src
    if WEB_OLD in src:
        return replace_once(src, WEB_OLD, WEB_NEW)
    if 'BRASTORNO_CONCLUIR_SEM_DIFERENCA_V39' in src:
        raise RuntimeError('V39 WEB possui comparacao diferente da esperada.')
    # Before V39, both paths called _simular. No direct version check.
    return src


def verify_tests(src):
    verify_core(src)
    # Test the precise installed statements, without importing the API or CPS.
    statements = __import__('textwrap').dedent(HASH_NEW)
    compiled = compile(statements, '<hash v42>', 'exec')
    check = compile(CHECK_NEW, '<check v42>', 'eval')
    from types import SimpleNamespace
    def hash_state(s):
        return hashlib.sha256(json.dumps(s,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    def generate(a,b,**updates):
        prod = {'qtde_total':78792.3725,'qtde_reservada':0,'qtde_disponivel':78792.3725,
                'qtde_solicitada':a,'qtde_solicitada_reservada':b}
        state = {'produto':prod,'empresa':1,'deposito':1,'reservas':[],'lotes':[],'nfs':[]}
        for k,v in updates.items():
            if k in prod: prod[k]=v
            else: state[k]=v
        p = dict(prod)
        legacy = hash_state(state)
        exec(compiled, {'_hash_state':hash_state}, {'p':p,'state':state})
        if p[G]!=legacy or p['qtde_solicitada']!=a or p['qtde_solicitada_reservada']!=b:
            raise RuntimeError('Falha de compatibilidade ou preservacao dos campos.')
        return p
    def compatible(p, version):
        return not eval(check, {'p':p,'item':SimpleNamespace(versao=version)})
    before = generate(-10,-20)
    after = generate(0,0)
    if not compatible(after,before['versao']):
        raise RuntimeError('Falha ao ignorar mudancas de solicitacao.')
    if not compatible(after,after[G]) or compatible(after,before[G]):
        raise RuntimeError('Falha na verificacao de hash antigo.')
    for changes in ({'qtde_total':1},{'qtde_reservada':1},{'qtde_disponivel':1},
                    {'lotes':[{'nome':'A','qtde':1}]},{'reservas':[{'qtde':1}]},
                    {'nfs':[{'id':1}]},{'empresa':2},{'deposito':2}):
        if compatible(generate(0,0,**changes),before['versao']):
            raise RuntimeError('Trava de integridade nao preservada: '+str(changes))
    print('OK: solicitacoes ignoradas no hash novo; 8 alteracoes reais e hashes legados verificados.')


def main():
    base=Path(sys.argv[1]) if len(sys.argv)>1 else Path(r'C:\api-dados')
    paths=[base/'inventario_brastorno.py',base/'inventario_web_brastorno.py']
    if any(not path.is_file() for path in paths):
        raise RuntimeError('Modulos da API de inventario nao encontrados.')
    patches=[]
    for i,path in enumerate(paths):
        raw,enc,text=read(path)
        new=patch_core(text) if i==0 else patch_web(text)
        compile(new,str(path),'exec')
        if i==0: verify_tests(new)
        if new!=text:
            if b'\r\n' in raw: new=new.replace('\n','\r\n')
            patches.append((path,raw,new.encode(enc)))
    if not patches:
        print('OK: V42 ja instalada.')
        return
    backups=[]; temporary=[]; replaced=[]
    try:
        # Ensure both files can be backed up and staged before changing either.
        for path,raw,new in patches:
            backup=path.with_name(path.name+'.'+datetime.now().strftime('%Y%m%d_%H%M%S_%f')+'.bak')
            shutil.copy2(path,backup)
            backups.append((path,backup))
            fd,tmp=tempfile.mkstemp(prefix='inventario_v42_',suffix='.tmp',dir=str(base))
            temporary.append((path,Path(tmp)))
            with os.fdopen(fd,'wb') as f:
                f.write(new); f.flush(); os.fsync(f.fileno())
        if any(path.read_bytes()!=raw for path,raw,_ in patches):
            raise RuntimeError('Arquivos alterados durante instalacao.')
        for path,temp in temporary:
            os.replace(temp,path)
            replaced.append(path)
    except Exception:
        for path,backup in backups:
            if path in replaced: shutil.copy2(backup,path)
        raise
    finally:
        for _,temp in temporary:
            if temp.exists(): temp.unlink()
    for _,backup in backups: print('Backup: '+str(backup))
    print('OK: V42 INSTALADA. Reinicie a API Brastorno.')
    print('Somente arquivos Python alterados. Nenhum saldo, reserva ou contagem alterado.')
    print('Contagens com hash ANTIGO e alteracao anterior ainda precisam revalidacao.')


if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        print('ERRO: '+str(exc))
        sys.exit(1)
