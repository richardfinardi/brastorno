@echo off
setlocal
set "DESTINO=C:\api-dados"
if not "%~1"=="" set "DESTINO=%~1"
echo ====================================================
echo     BRASTORNO - PAINEL GERENCIAL CONTADOS V47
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
python -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V47'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:usar_py
py -3 -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V47'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:sem_python
echo ERRO: Python 3.10 ou superior nao encontrado.
set "RC=1"
:fim
echo Codigo de retorno: %RC%
pause
exit /b %RC%
# PYTHON_EMBEDDED_V47
# Instalador aditivo: apenas inventario_web_brastorno.py. Sem SQL.
import ast
import os
import shutil
import socket
import sys
import tempfile
from pathlib import Path
from datetime import datetime

MARK = "# BRASTORNO_V47_PAINEL_CONTADOS"
APPEND = '# BRASTORNO_V47_PAINEL_CONTADOS\n# Consolida todos os resultados do mesmo filtro, antes de paginar.\ndef _br47_resumo_contados(materiais):\n    from decimal import Decimal, InvalidOperation\n    eps = Decimal("0.000001")\n\n    def numero(valor):\n        if valor is None or isinstance(valor, bool):\n            return None\n        try:\n            n = Decimal(str(valor))\n            return n if n.is_finite() else None\n        except (InvalidOperation, ValueError, TypeError):\n            return None\n\n    recontagens = sem_ajuste = com_recontagem = 0\n    sem_base = sem_quantidade = sem_custo = base_desvio = 0\n    soma_desvio = positivo = negativo = Decimal(0)\n    for mat in materiais:\n        n = max(0, int(mat.get("quantidade_recontagens") or 0))\n        recontagens += n\n        com_recontagem += int(n > 0)\n        # A mesma classificacao "Nao necessario" da lista Contados V3.9.\n        if (mat.get("status_ultima_contagem") == "APLICADA"\n                and mat.get("ajuste_ja_feito_cps") is False):\n            sem_ajuste += 1\n        ultimo = next(iter(mat.get("historico") or []), {})\n        original = numero(mat.get("saldo_cps_contagem"))\n        if original is None:\n            original = numero(ultimo.get("saldo_na_contagem"))\n        contado = numero(mat.get("ultima_quantidade_contada"))\n        if contado is None:\n            contado = numero(ultimo.get("contado"))\n        if original is None or contado is None:\n            sem_quantidade += 1\n            continue\n        diferenca = contado - original\n        if abs(diferenca) < eps:\n            base_desvio += 1\n        elif abs(original) < eps:\n            sem_base += 1\n        else:\n            soma_desvio += abs(diferenca) / abs(original) * 100\n            base_desvio += 1\n        # Impacto da ultima contagem, usando custo atual da consulta de valores.\n        # Diferenca zero nao precisa de custo para ter impacto zero.\n        if abs(diferenca) < eps:\n            continue\n        custo = numero(mat.get("preco_custo_atual"))\n        if custo is None or custo <= 0:\n            sem_custo += 1\n            continue\n        valor = diferenca * custo\n        if valor > 0:\n            positivo += valor\n        elif valor < 0:\n            negativo += valor\n    return {\n        "contados": len(materiais),\n        "recontagens": recontagens,\n        "materiais_com_recontagem": com_recontagem,\n        "sem_ajuste_cps": sem_ajuste,\n        "desvio_medio": float(soma_desvio / base_desvio) if base_desvio else None,\n        "base_desvio": base_desvio,\n        "sem_base_desvio": sem_base,\n        "sem_quantidade": sem_quantidade,\n        "sem_custo": sem_custo,\n        "impacto_geral": float(positivo + negativo),\n        "impacto_positivo": float(positivo),\n        "impacto_negativo": float(negativo),\n    }\n\n\ndef _br47_contados_painel(e, pagina, limite, busca, status, filtros, metodo_reposicao):\n    # A API ja carrega e filtra todos os materiais antes da paginacao em\n    # _br32_lista. Reutilizar isso uma unica vez e consultar custos em lote.\n    import sys\n    resultado = _br38_contados_valores(e, 1, sys.maxsize, busca, status, filtros, metodo_reposicao)\n    materiais = resultado.get("materiais") or []\n    total = resultado.get("total")\n    if total != len(materiais) or resultado.get("tem_mais"):\n        raise HTTPException(503, "Painel incompleto: atualize a API de contagens.")\n    painel = _br47_resumo_contados(materiais)\n    inicio = (pagina - 1) * limite\n    return {**resultado, "pagina": pagina, "limite": limite,\n            "tem_mais": inicio + limite < total,\n            "materiais": materiais[inicio:inicio + limite], "painel": painel}\n\n\n@router.get(\'/brastorno/inventario/contados/painel\')\nasync def br47_contados_painel(\n        cod_empresa: int=Query(...), pagina: int=Query(1, ge=1),\n        limite: int=Query(80, ge=1, le=200), status: str=\'TODOS\',\n        busca: str=Query(\'\', max_length=120),\n        familia: str=\'\', grupo: str=\'\', subgrupo1: str=\'\', subgrupo2: str=\'\',\n        subgrupo3: str=\'\', subgrupo4: str=\'\', subgrupo5: str=\'\',\n        subgrupo6: str=\'\', subgrupo7: str=\'\',\n        local_estoque: str=\'\', local_parte1: str=\'\', local_parte2: str=\'\',\n        metodo_reposicao: int | None=Query(None,ge=0,le=2),\n        usuario: str=Depends(obter_usuario_logado)):\n    await run_in_threadpool(_autorizado, usuario, True)\n    if status not in (\'TODOS\',\'PENDENTE\',\'APLICADA\',\'REJEITADA\',\'RECONTAGEM_SOLICITADA\'):\n        raise HTTPException(422,\'Status de contagem invalido.\')\n    valores = locals().copy()\n    filtros = {k: valores[k] for k in FILTROS}\n    if any(len(str(v))>250 for v in filtros.values()):\n        raise HTTPException(422,\'Filtro muito longo.\')\n    return await run_in_threadpool(_br47_contados_painel, _empresa(cod_empresa),\n                                   pagina, limite, busca.strip(), status, filtros, metodo_reposicao)\n'
ROTA = '/brastorno/inventario/contados/painel'
NOMES = {'_br47_resumo_contados', '_br47_contados_painel', 'br47_contados_painel'}

def rota_count(tree, url):
    return sum(1 for n in ast.walk(tree) if isinstance(n, ast.Call)
               and isinstance(n.func, ast.Attribute) and n.func.attr == 'get'
               and any(isinstance(x, ast.Constant) and x.value == url for x in n.args))

def atualizar(src):
    tree = ast.parse(src)
    funcoes = {n.name:n for n in tree.body if isinstance(n, (ast.FunctionDef,ast.AsyncFunctionDef))}
    if MARK in src:
        if not NOMES <= funcoes.keys() or rota_count(tree,ROTA) != 1:
            raise RuntimeError("Instalacao V47 incompleta. Nenhuma alteracao efetuada.")
        compile(src,"inventario_web_brastorno.py","exec")
        return src
    if NOMES & funcoes.keys() or rota_count(tree,ROTA):
        raise RuntimeError("Conflito com rota ou funcao V47. Nenhuma alteracao efetuada.")
    if '_br38_contados_valores' not in funcoes or rota_count(tree,'/brastorno/inventario/contados/valores') != 1:
        raise RuntimeError("API Contados/Valores nao localizada. Confirme a versao instalada.")
    args = [a.arg for a in funcoes['_br38_contados_valores'].args.args]
    if args != ['e','pagina','limite','busca','status','filtros','metodo_reposicao']:
        raise RuntimeError("Assinatura de Contados/Valores diferente da esperada.")
    atualizado = src.rstrip() + "\n\n" + APPEND
    novo = ast.parse(atualizado)
    assert rota_count(novo,ROTA)==1
    compile(atualizado,"inventario_web_brastorno.py","exec")
    return atualizado

def instalar(base):
    base=Path(base).resolve()
    with socket.socket() as sock:
        sock.settimeout(.5)
        if sock.connect_ex(('127.0.0.1',8000))==0:
            raise RuntimeError("PARE A API (porta 8000 ativa) antes de instalar.")
    p=base/'inventario_web_brastorno.py'
    raw=p.read_bytes()
    enc='utf-8-sig' if raw.startswith(b'\xef\xbb\xbf') else 'utf-8'
    newline='\r\n' if b'\r\n' in raw else '\n'
    src=raw.decode(enc).replace('\r\n','\n')
    novo=atualizar(src)
    if novo==src:
        print("V47 JA INSTALADA. Nenhuma alteracao necessaria.")
        return
    data=novo.replace('\n',newline).encode(enc)
    backup=base/('inventario_web_brastorno_BACKUP_V47_'+datetime.now().strftime('%Y%m%d_%H%M%S_%f')+'.py')
    shutil.copy2(p,backup)
    if backup.read_bytes()!=raw:raise RuntimeError("Falha ao validar backup.")
    fd,tmp=tempfile.mkstemp(prefix='.br47_',suffix='.tmp',dir=base)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(data);f.flush();os.fsync(f.fileno())
        if p.read_bytes()!=raw:raise RuntimeError("Arquivo alterado durante instalacao. Tente novamente.")
        os.replace(tmp,p)
        if p.read_bytes()!=data:
            shutil.copy2(backup,p)
            raise RuntimeError("Falha na validacao. Backup restaurado.")
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    print("V47 INSTALADA COM SUCESSO.")
    print("Painel Contados: 7 indicadores para todos os materiais do filtro.")
    print("Backup:",backup)
    print("Nenhum estoque, contagem ou configuracao alterado.")
    print("Reinicie a API e atualize a pagina Contados.")

if __name__=='__main__':
    try:
        instalar(sys.argv[1] if len(sys.argv)>1 else r"C:\api-dados")
    except Exception as exc:
        print("ERRO:",str(exc))
        raise SystemExit(1)
