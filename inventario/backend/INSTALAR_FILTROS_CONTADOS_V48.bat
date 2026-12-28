@echo off
setlocal
set "DESTINO=C:\api-dados"
if not "%~1"=="" set "DESTINO=%~1"
echo ====================================================
echo     BRASTORNO - FILTROS E ORDENACAO CONTADOS V48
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
python -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V48'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:usar_py
py -3 -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V48'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:sem_python
echo ERRO: Python 3.10 ou superior nao encontrado.
set "RC=1"
:fim
echo Codigo de retorno: %RC%
pause
exit /b %RC%
# PYTHON_EMBEDDED_V48
# Atualizacao aditiva, sem acesso ao banco. Instala V47 se ainda ausente.
import ast
import os
import shutil
import socket
import sys
import tempfile
from pathlib import Path
from datetime import datetime

MARK47 = "# BRASTORNO_V47_PAINEL_CONTADOS"
MARK48 = "# BRASTORNO_V48_FILTROS_CONTADOS"
APPEND47 = '# BRASTORNO_V47_PAINEL_CONTADOS\n# Consolida todos os resultados do mesmo filtro, antes de paginar.\ndef _br47_resumo_contados(materiais):\n    from decimal import Decimal, InvalidOperation\n    eps = Decimal("0.000001")\n\n    def numero(valor):\n        if valor is None or isinstance(valor, bool):\n            return None\n        try:\n            n = Decimal(str(valor))\n            return n if n.is_finite() else None\n        except (InvalidOperation, ValueError, TypeError):\n            return None\n\n    recontagens = sem_ajuste = com_recontagem = 0\n    sem_base = sem_quantidade = sem_custo = base_desvio = 0\n    soma_desvio = positivo = negativo = Decimal(0)\n    for mat in materiais:\n        n = max(0, int(mat.get("quantidade_recontagens") or 0))\n        recontagens += n\n        com_recontagem += int(n > 0)\n        # A mesma classificacao "Nao necessario" da lista Contados V3.9.\n        if (mat.get("status_ultima_contagem") == "APLICADA"\n                and mat.get("ajuste_ja_feito_cps") is False):\n            sem_ajuste += 1\n        ultimo = next(iter(mat.get("historico") or []), {})\n        original = numero(mat.get("saldo_cps_contagem"))\n        if original is None:\n            original = numero(ultimo.get("saldo_na_contagem"))\n        contado = numero(mat.get("ultima_quantidade_contada"))\n        if contado is None:\n            contado = numero(ultimo.get("contado"))\n        if original is None or contado is None:\n            sem_quantidade += 1\n            continue\n        diferenca = contado - original\n        if abs(diferenca) < eps:\n            base_desvio += 1\n        elif abs(original) < eps:\n            sem_base += 1\n        else:\n            soma_desvio += abs(diferenca) / abs(original) * 100\n            base_desvio += 1\n        # Impacto da ultima contagem, usando custo atual da consulta de valores.\n        # Diferenca zero nao precisa de custo para ter impacto zero.\n        if abs(diferenca) < eps:\n            continue\n        custo = numero(mat.get("preco_custo_atual"))\n        if custo is None or custo <= 0:\n            sem_custo += 1\n            continue\n        valor = diferenca * custo\n        if valor > 0:\n            positivo += valor\n        elif valor < 0:\n            negativo += valor\n    return {\n        "contados": len(materiais),\n        "recontagens": recontagens,\n        "materiais_com_recontagem": com_recontagem,\n        "sem_ajuste_cps": sem_ajuste,\n        "desvio_medio": float(soma_desvio / base_desvio) if base_desvio else None,\n        "base_desvio": base_desvio,\n        "sem_base_desvio": sem_base,\n        "sem_quantidade": sem_quantidade,\n        "sem_custo": sem_custo,\n        "impacto_geral": float(positivo + negativo),\n        "impacto_positivo": float(positivo),\n        "impacto_negativo": float(negativo),\n    }\n\n\ndef _br47_contados_painel(e, pagina, limite, busca, status, filtros, metodo_reposicao):\n    # A API ja carrega e filtra todos os materiais antes da paginacao em\n    # _br32_lista. Reutilizar isso uma unica vez e consultar custos em lote.\n    import sys\n    resultado = _br38_contados_valores(e, 1, sys.maxsize, busca, status, filtros, metodo_reposicao)\n    materiais = resultado.get("materiais") or []\n    total = resultado.get("total")\n    if total != len(materiais) or resultado.get("tem_mais"):\n        raise HTTPException(503, "Painel incompleto: atualize a API de contagens.")\n    painel = _br47_resumo_contados(materiais)\n    inicio = (pagina - 1) * limite\n    return {**resultado, "pagina": pagina, "limite": limite,\n            "tem_mais": inicio + limite < total,\n            "materiais": materiais[inicio:inicio + limite], "painel": painel}\n\n\n@router.get(\'/brastorno/inventario/contados/painel\')\nasync def br47_contados_painel(\n        cod_empresa: int=Query(...), pagina: int=Query(1, ge=1),\n        limite: int=Query(80, ge=1, le=200), status: str=\'TODOS\',\n        busca: str=Query(\'\', max_length=120),\n        familia: str=\'\', grupo: str=\'\', subgrupo1: str=\'\', subgrupo2: str=\'\',\n        subgrupo3: str=\'\', subgrupo4: str=\'\', subgrupo5: str=\'\',\n        subgrupo6: str=\'\', subgrupo7: str=\'\',\n        local_estoque: str=\'\', local_parte1: str=\'\', local_parte2: str=\'\',\n        metodo_reposicao: int | None=Query(None,ge=0,le=2),\n        usuario: str=Depends(obter_usuario_logado)):\n    await run_in_threadpool(_autorizado, usuario, True)\n    if status not in (\'TODOS\',\'PENDENTE\',\'APLICADA\',\'REJEITADA\',\'RECONTAGEM_SOLICITADA\'):\n        raise HTTPException(422,\'Status de contagem invalido.\')\n    valores = locals().copy()\n    filtros = {k: valores[k] for k in FILTROS}\n    if any(len(str(v))>250 for v in filtros.values()):\n        raise HTTPException(422,\'Filtro muito longo.\')\n    return await run_in_threadpool(_br47_contados_painel, _empresa(cod_empresa),\n                                   pagina, limite, busca.strip(), status, filtros, metodo_reposicao)\n'
APPEND48 = '# BRASTORNO_V48_FILTROS_CONTADOS\n# Filtros da tabela, ordenacao global e painel antes da paginacao.\n_BR48_COLUNAS = {\n    \'codigo\': \'texto\', \'produto\':\'texto\', \'unidade\':\'texto\', \'contador\':\'texto\',\n    \'saldo\':\'numero\', \'contado\':\'numero\', \'diferenca\':\'numero\', \'desvio\':\'numero\',\n    \'custo\':\'numero\',\'impacto\':\'numero\',\'status\':\'status\',\'contagens\':\'numero\',\'ajuste\':\'ajuste\'\n}\n_BR48_OP_TEXTO = {\'contem\',\'nao_contem\',\'igual\',\'diferente\',\'vazio\',\'nao_vazio\'}\n_BR48_OP_NUMERO = {\'igual\',\'diferente\',\'maior\',\'maior_igual\',\'menor\',\'menor_igual\',\'entre\',\'vazio\',\'nao_vazio\'}\n_BR48_STATUS = {\'APLICADA\':\'CONCLUIDA\',\'PENDENTE\':\'PENDENTE\',\'REJEITADA\':\'REJEITADA\',\n                \'RECONTAGEM_SOLICITADA\':\'RECONTAGEM SOLICITADA\'}\n\ndef _br48_texto(valor):\n    import unicodedata\n    return \'\'.join(c for c in unicodedata.normalize(\'NFD\',str(valor or \'\'))\n                   if unicodedata.category(c)!=\'Mn\').strip().casefold()\n\ndef _br48_numero(valor):\n    from decimal import Decimal, InvalidOperation\n    if valor is None or isinstance(valor,bool):\n        return None\n    try:\n        s=str(valor).strip()\n        if \',\' in s:s=s.replace(\'.\',\'\').replace(\',\',\'.\')\n        n=Decimal(s)\n        return n if n.is_finite() and abs(n)<=Decimal(\'1e100\') else None\n    except (InvalidOperation, ValueError, TypeError):\n        return None\n\ndef _br48_valores(p):\n    from decimal import Decimal\n    original=_br48_numero(p.get(\'saldo_cps_contagem\'))\n    contado=_br48_numero(p.get(\'ultima_quantidade_contada\'))\n    ultimo=next(iter(p.get(\'historico\') or []),{})\n    if original is None:original=_br48_numero(ultimo.get(\'saldo_na_contagem\'))\n    if contado is None:contado=_br48_numero(ultimo.get(\'contado\'))\n    dif=contado-original if contado is not None and original is not None else None\n    custo=_br48_numero(p.get(\'preco_custo_atual\'))\n    eps=Decimal(\'0.000001\')\n    sem_base=dif is not None and abs(dif)>=eps and abs(original)<eps\n    desvio=None if dif is None or sem_base else (Decimal(0) if abs(dif)<eps else abs(dif)/abs(original)*100)\n    status=str(p.get(\'status_ultima_contagem\') or \'\')\n    ajuste=\'SIM\' if p.get(\'ajuste_ja_feito_cps\') else \'NAO_NECESSARIO\' if status==\'APLICADA\' else \'NAO\'\n    return {\'codigo\':str(p.get(\'codigo_interno\') or p.get(\'cod_produto\') or \'\'),\n            \'codigo_id\':str(p.get(\'cod_produto\') or \'\'),\n            \'produto\':str(p.get(\'produto\') or \'\'),\'unidade\':str(p.get(\'unidade\') or \'\'),\n            \'contador\':str(p.get(\'ultimo_usuario\') or \'\'),\'saldo\':original,\'contado\':contado,\n            \'diferenca\':dif,\'desvio\':desvio,\'sem_base\':sem_base,\'custo\':custo,\n            \'impacto\':dif*custo if dif is not None and custo is not None else None,\n            \'status\':status,\'contagens\':_br48_numero(p.get(\'quantidade_contagens\')),\'ajuste\':ajuste}\n\ndef _br48_config(colunas, ordem, direcao):\n    import json\n    if ordem not in _BR48_COLUNAS or direcao not in (\'asc\',\'desc\'):\n        raise HTTPException(422,\'Ordenacao invalida.\')\n    try: bruto=json.loads(colunas)\n    except (ValueError, TypeError): raise HTTPException(422,\'Filtros de coluna invalidos.\')\n    if not isinstance(bruto,dict) or len(bruto)>len(_BR48_COLUNAS):\n        raise HTTPException(422,\'Filtros de coluna invalidos.\')\n    regras=[]\n    for chave,filtro in bruto.items():\n        if chave not in _BR48_COLUNAS or not isinstance(filtro,dict):\n            raise HTTPException(422,\'Coluna de filtro invalida.\')\n        tipo=_BR48_COLUNAS[chave]\n        op=filtro.get(\'op\')\n        if not isinstance(op,str):raise HTTPException(422,\'Operador invalido.\')\n        valor=filtro.get(\'valor\',\'\')\n        valor2=filtro.get(\'valor2\',\'\')\n        if not isinstance(valor,str) or not isinstance(valor2,str) or len(valor)>120 or len(valor2)>120:\n            raise HTTPException(422,\'Valor de filtro invalido.\')\n        if tipo in (\'status\',\'ajuste\'):\n            possibilidades=set(_BR48_STATUS) if tipo==\'status\' else {\'SIM\',\'NAO\',\'NAO_NECESSARIO\'}\n            if op!=\'igual\' or valor not in possibilidades:\n                raise HTTPException(422,\'Status/ajuste invalido.\')\n        elif tipo==\'texto\':\n            if op not in _BR48_OP_TEXTO or (op not in (\'vazio\',\'nao_vazio\') and not valor.strip()):\n                raise HTTPException(422,\'Filtro de texto invalido.\')\n            valor=_br48_texto(valor)\n        else:\n            permitidos=_BR48_OP_NUMERO|({\'sem_base\'} if chave==\'desvio\' else set())\n            if op not in permitidos:raise HTTPException(422,\'Operador numerico invalido.\')\n            if op not in (\'vazio\',\'nao_vazio\',\'sem_base\'):\n                valor=_br48_numero(valor)\n                if valor is None:raise HTTPException(422,\'Numero invalido.\')\n                if op==\'entre\':\n                    valor2=_br48_numero(valor2)\n                    if valor2 is None or valor>valor2:\n                        raise HTTPException(422,\'Intervalo invalido: informe inicio e fim.\')\n        regras.append((chave,tipo,op,valor,valor2))\n    return regras\n\ndef _br48_compara(v, regra):\n    chave,tipo,op,a,b=regra\n    atual=v[chave]\n    if op==\'sem_base\':return v[\'sem_base\']\n    if tipo==\'texto\':\n        atual=_br48_texto(atual)\n        if op==\'vazio\':return not atual\n        if op==\'nao_vazio\':return bool(atual)\n        valores=[atual]\n        if chave==\'codigo\':valores.append(_br48_texto(v[\'codigo_id\']))\n        if op==\'contem\':return any(a in x for x in valores)\n        if op==\'nao_contem\':return all(a not in x for x in valores)\n        if op==\'igual\':return a in valores\n        if op==\'diferente\':return a not in valores\n    if op==\'vazio\':return atual is None and not (chave==\'desvio\' and v[\'sem_base\'])\n    if op==\'nao_vazio\':return atual is not None\n    if atual is None:return False\n    if op==\'igual\':return atual==a\n    if op==\'diferente\':return atual!=a\n    if op==\'maior\':return atual>a\n    if op==\'maior_igual\':return atual>=a\n    if op==\'menor\':return atual<a\n    if op==\'menor_igual\':return atual<=a\n    if op==\'entre\':return a<=atual<=b\n    return False\n\ndef _br48_aplicar(materiais, regras, ordem, direcao):\n    linhas=[]\n    sem_valor=[]\n    for p in materiais:\n        v=_br48_valores(p)\n        if not all(_br48_compara(v,regra) for regra in regras):continue\n        x=v[ordem]\n        if ordem==\'status\':x=_BR48_STATUS.get(x,x)\n        if ordem==\'ajuste\':x={\'SIM\':\'SIM\',\'NAO\':\'NAO\',\'NAO_NECESSARIO\':\'NAO NECESSARIO\'}.get(x,x)\n        if _BR48_COLUNAS[ordem]!=\'numero\':x=_br48_texto(x)\n        if x is None or x==\'\':sem_valor.append(p)\n        else:linhas.append((x,p))\n    # Desempate estavel pelo codigo original; valores ausentes sempre ao fim.\n    linhas.sort(key=lambda pair:pair[0],reverse=direcao==\'desc\')\n    return [p for _,p in linhas]+sem_valor\n\ndef _br48_consultar(e, busca, status, filtros, metodo_reposicao, colunas, ordem, direcao):\n    import sys\n    regras=_br48_config(colunas,ordem,direcao)\n    resultado=_br38_contados_valores(e,1,sys.maxsize,busca,status,filtros,metodo_reposicao)\n    materiais=resultado.get(\'materiais\') or []\n    if resultado.get(\'total\')!=len(materiais) or resultado.get(\'tem_mais\'):\n        raise HTTPException(503,\'Listagem global incompleta. Atualize a API.\')\n    return resultado,_br48_aplicar(materiais,regras,ordem,direcao)\n\ndef _br48_painel(e,pagina,limite,busca,status,filtros,metodo_reposicao,colunas,ordem,direcao):\n    resultado,materiais=_br48_consultar(e,busca,status,filtros,metodo_reposicao,colunas,ordem,direcao)\n    total=len(materiais)\n    inicio=(pagina-1)*limite\n    return {**resultado,\'total\':total,\'pagina\':pagina,\'limite\':limite,\n            \'tem_mais\':inicio+limite<total,\'materiais\':materiais[inicio:inicio+limite],\n            \'painel\':_br47_resumo_contados(materiais)}\n\ndef _br48_exportar(e,busca,status,filtros,metodo_reposicao,colunas,ordem,direcao):\n    _,materiais=_br48_consultar(e,busca,status,filtros,metodo_reposicao,colunas,ordem,direcao)\n    if len(materiais)>50000:\n        raise HTTPException(422,\'Mais de 50.000 materiais. Refine os filtros para exportar.\')\n    con=_br32_db()\n    try:\n        tolerancias={str(t[\'unidade\'] or \'\').strip().upper():float(t[\'percentual\'])\n                    for t in con.execute(\'SELECT unidade, percentual FROM tolerancias_contagem WHERE cod_empresa=?\',(e,))}\n    finally:con.close()\n    linhas=[]\n    for p in materiais:\n        v=_br48_valores(p)\n        un=v[\'unidade\'].strip().upper()\n        tolerancia=tolerancias.get(un)\n        perc=float(v[\'desvio\'])/100 if v[\'desvio\'] is not None else None\n        classe=(\'NAO CONFIGURADA\' if tolerancia is None else\n                \'SEM BASE PARA PERCENTUAL\' if perc is None else\n                \'DENTRO DA TOLERANCIA\' if perc<=tolerancia/100.0+0.00000001 else \'FORA DA TOLERANCIA\')\n        def f(n):return float(n) if n is not None else None\n        linhas.append([p.get(\'ultima_data\') or \'\',v[\'codigo\'],v[\'produto\'],v[\'contador\'],un,\n                     f(v[\'saldo\']),max(0.0,float(p.get(\'qtde_reservada\') or 0)),f(v[\'contado\']),\n                     f(v[\'diferenca\']),perc,tolerancia/100 if tolerancia is not None else None,classe,\n                     f(v[\'custo\']),f(_br48_numero(p.get(\'preco_custo_fiscal_atual\'))),f(v[\'impacto\']),\n                     v[\'status\'],int(v[\'contagens\'] or 0),\n                     {\'SIM\':\'SIM\',\'NAO\':\'NAO\',\'NAO_NECESSARIO\':\'NAO NECESSARIO\'}[v[\'ajuste\']],\n                     p.get(\'local_estoque\') or \'\'])\n    return _br33_criar_xlsx(e,linhas)\n\ndef _br48_filtros(v):\n    status=v[\'status\']\n    if status not in (\'TODOS\',\'PENDENTE\',\'APLICADA\',\'REJEITADA\',\'RECONTAGEM_SOLICITADA\'):\n        raise HTTPException(422,\'Status de contagem invalido.\')\n    filtros={k:v[k] for k in FILTROS}\n    if any(len(str(x))>250 for x in filtros.values()):\n        raise HTTPException(422,\'Filtro muito longo.\')\n    return filtros\n\n@router.get(\'/brastorno/inventario/contados/filtrados\')\nasync def br48_contados_filtrados(\n        cod_empresa:int=Query(...), pagina:int=Query(1,ge=1), limite:int=Query(80,ge=1,le=200),\n        status:str=\'TODOS\', busca:str=Query(\'\',max_length=120),\n        familia:str=\'\', grupo:str=\'\', subgrupo1:str=\'\', subgrupo2:str=\'\', subgrupo3:str=\'\',\n        subgrupo4:str=\'\', subgrupo5:str=\'\', subgrupo6:str=\'\', subgrupo7:str=\'\',\n        local_estoque:str=\'\', local_parte1:str=\'\', local_parte2:str=\'\',\n        metodo_reposicao:int|None=Query(None,ge=0,le=2),\n        colunas:str=Query(\'{}\',max_length=8000), ordem:str=\'codigo\', direcao:str=\'asc\',\n        usuario:str=Depends(obter_usuario_logado)):\n    await run_in_threadpool(_autorizado,usuario,True)\n    filtros=_br48_filtros(locals())\n    return await run_in_threadpool(_br48_painel,_empresa(cod_empresa),pagina,limite,\n           busca.strip(),status,filtros,metodo_reposicao,colunas,ordem,direcao)\n\n@router.get(\'/brastorno/inventario/contados/exportar-filtrados\')\nasync def br48_contados_exportar(\n        cod_empresa:int=Query(...), status:str=\'TODOS\', busca:str=Query(\'\',max_length=120),\n        familia:str=\'\', grupo:str=\'\', subgrupo1:str=\'\', subgrupo2:str=\'\', subgrupo3:str=\'\',\n        subgrupo4:str=\'\', subgrupo5:str=\'\', subgrupo6:str=\'\', subgrupo7:str=\'\',\n        local_estoque:str=\'\', local_parte1:str=\'\', local_parte2:str=\'\',\n        metodo_reposicao:int|None=Query(None,ge=0,le=2),\n        colunas:str=Query(\'{}\',max_length=8000), ordem:str=\'codigo\', direcao:str=\'asc\',\n        usuario:str=Depends(obter_usuario_logado)):\n    from fastapi.responses import Response as Resposta\n    await run_in_threadpool(_autorizado,usuario,True)\n    filtros=_br48_filtros(locals())\n    e=_empresa(cod_empresa)\n    xlsx=await run_in_threadpool(_br48_exportar,e,busca.strip(),status,filtros,metodo_reposicao,colunas,ordem,direcao)\n    nome=f\'BRASTORNO_CONTADOS_EMPRESA_{e}_{datetime.now():%Y%m%d_%H%M}.xlsx\'\n    return Resposta(content=xlsx,media_type=\'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\',\n                    headers={\'Content-Disposition\':f\'attachment; filename="{nome}"\',\n                             \'Cache-Control\':\'private, no-store\',\'X-Content-Type-Options\':\'nosniff\'})\n'
ROTAS48 = ('/brastorno/inventario/contados/filtrados','/brastorno/inventario/contados/exportar-filtrados')
ROTA47 = '/brastorno/inventario/contados/painel'
NOMES47 = {'_br47_resumo_contados','_br47_contados_painel','br47_contados_painel'}
NOMES48 = {n.name for n in ast.parse(APPEND48).body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef))}

def funcoes(tree):
    return {n.name:n for n in tree.body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef))}

def rota_count(tree,url):
    return sum(1 for n in ast.walk(tree) if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute)
               and n.func.attr=='get' and any(isinstance(x,ast.Constant) and x.value==url for x in n.args))

def atualizar(src):
    tree=ast.parse(src);fs=funcoes(tree)
    if not {'_br38_contados_valores','_br32_db','_br33_criar_xlsx'} <= fs.keys():
        raise RuntimeError("API Contados/Valores ou exportacao nao localizada.")
    if rota_count(tree,'/brastorno/inventario/contados/valores')!=1:
        raise RuntimeError("Rota Contados/Valores nao localizada.")
    if [a.arg for a in fs['_br38_contados_valores'].args.args]!=['e','pagina','limite','busca','status','filtros','metodo_reposicao']:
        raise RuntimeError("Assinatura Contados/Valores diferente da esperada.")
    if MARK47 not in src:
        if NOMES47 & fs.keys() or rota_count(tree,ROTA47):
            raise RuntimeError("Conflito com painel V47.")
        src=src.rstrip()+"\n\n"+APPEND47
        tree=ast.parse(src);fs=funcoes(tree)
    if not NOMES47 <= fs.keys() or rota_count(tree,ROTA47)!=1:
        raise RuntimeError("Painel V47 incompleto.")
    if MARK48 in src:
        if not NOMES48 <= fs.keys() or any(rota_count(tree,r)!=1 for r in ROTAS48):
            raise RuntimeError("Instalacao V48 incompleta.")
        compile(src,'inventario_web_brastorno.py','exec')
        return src
    if NOMES48 & fs.keys() or any(rota_count(tree,r) for r in ROTAS48):
        raise RuntimeError("Conflito com rota ou funcao V48.")
    nova=src.rstrip()+"\n\n"+APPEND48
    tree=ast.parse(nova)
    if any(rota_count(tree,r)!=1 for r in ROTAS48):
        raise RuntimeError("Validacao V48 falhou.")
    compile(nova,'inventario_web_brastorno.py','exec')
    return nova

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
        print("V48 JA INSTALADA. Nenhuma alteracao necessaria.")
        return
    data=novo.replace('\n',newline).encode(enc)
    backup=base/('inventario_web_brastorno_BACKUP_V48_'+datetime.now().strftime('%Y%m%d_%H%M%S_%f')+'.py')
    shutil.copy2(p,backup)
    if backup.read_bytes()!=raw:raise RuntimeError("Falha ao validar backup.")
    fd,tmp=tempfile.mkstemp(prefix='.br48_',suffix='.tmp',dir=base)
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
    print("V48 INSTALADA COM SUCESSO.")
    print("Contados: painel, filtros por coluna e ordenacao geral.")
    print("Backup:",backup)
    print("Nenhum estoque, contagem ou configuracao alterado.")
    print("Reinicie a API e atualize a pagina Contados.")

if __name__=='__main__':
    try:
        instalar(sys.argv[1] if len(sys.argv)>1 else r"C:\api-dados")
    except Exception as exc:
        print("ERRO:",str(exc))
        raise SystemExit(1)
