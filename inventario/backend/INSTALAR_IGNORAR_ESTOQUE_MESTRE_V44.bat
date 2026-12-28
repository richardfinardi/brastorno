@echo off
setlocal
set "DESTINO=C:\api-dados"
if not "%~1"=="" set "DESTINO=%~1"
echo ====================================================
echo     BRASTORNO - IGNORAR ESTOQUE MESTRE V44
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
python -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V44'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:usar_py
py -3 -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V44'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:sem_python
echo ERRO: Python 3.10 ou superior nao encontrado.
set "RC=1"
:fim
echo Codigo de retorno: %RC%
pause
exit /b %RC%
# PYTHON_EMBEDDED_V44
"""BRASTORNO V44 - patch local restrito ao estoque mestre.
Nao conecta ao CPS, nao altera .env, SQLite, reservas, versao ou contagens.
"""
import ast
import os
import re
import shutil
import socket
import sys
import tempfile
import textwrap
from datetime import datetime
from pathlib import Path

MARK = "BRASTORNO_IGNORAR_ESTOQUE_MESTRE_V44"
RULES = {'inventario_brastorno.py': {'_validar_linha': ['    mestre = p["estoque_produto"]', '    if mudou and mestre is not None and abs(_decimal(mestre) - p["_total_todos_depositos"]) > EPS:\n        raise HTTPException(409, f"Produto {item.cod_produto}: soma dos depositos difere do mestre.")', "    if mudou and mestre is not None:\n        raise HTTPException(409, f'Produto {item.cod_produto}: estoque mestre nao nulo exige homologacao especifica.')"]}, 'inventario_escrita_v22.py': {'_persistir_saldo': ['    if p[\'estoque_produto\'] is not None:\n        cur.execute("""UPDATE tproduto SET estoque=estoque+%s\n                       WHERE cod_empresa=%s AND codigo=%s""",\n                    (_f(d),empresa,item.cod_produto))\n        if cur.rowcount != 1:\n            raise HTTPException(409, f"Produto {item.cod_produto}: mestre nao atualizado.")'], '_verificar_depois': ['    if p[\'estoque_produto\'] is not None:\n        cur.execute(\'SELECT estoque FROM tproduto WHERE cod_empresa=%s AND codigo=%s\',\n                    (empresa,codigo))\n        if not _perto(cur.fetchone()[0],_decimal(p[\'estoque_produto\'])+item.qtde_inventariada-_decimal(p[\'qtde_total\'])):\n            raise HTTPException(409, f"Produto {codigo}: estoque mestre alterado inesperadamente.")'], 'aplicar_inventario_v22': ["                if etapa['alterado'] and p['estoque_produto'] is not None:\n                    # TPRODUTO tem trigger de sincronismo. Alteracao deste campo\n                    # em producao ainda nao foi homologada fora do produto teste.\n                    # Protecao: jamais propagar estoque entre empresas por engano.\n                    raise HTTPException(409, f'Produto {it.cod_produto}: estoque mestre nao nulo requer homologacao especifica.')"]}}
def shape(node):
    return ast.dump(node, include_attributes=False)

def get_function(tree, name):
    found = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name]
    if len(found) != 1:
        raise RuntimeError("Funcao esperada nao encontrada de forma unica: " + name)
    return found[0]

def verify(src, name):
    tree = ast.parse(src)
    compile(tree, name, "exec")
    for fn in RULES[name]:
        f = get_function(tree, fn)
        for n in ast.walk(f):
            if isinstance(n, ast.Name) and n.id == "mestre":
                raise RuntimeError("Referencias ao mestre ainda presentes: " + fn)
            if isinstance(n, ast.Constant) and isinstance(n.value, str):
                if "estoque_produto" in n.value or "estoque mestre" in n.value.lower() or "difere do mestre" in n.value.lower():
                    raise RuntimeError("Referencia inesperada ao estoque mestre: " + fn)
    if name == "inventario_escrita_v22.py":
        # Nenhuma escrita direta no cadastro mestre deve sobreviver.
        for n in ast.walk(tree):
            if isinstance(n, ast.Constant) and isinstance(n.value, str):
                if re.search(r"(?i)\bUPDATE\s+(?:public\.)?tproduto\s+SET\b", n.value):
                    raise RuntimeError("UPDATE de TPRODUTO ainda presente.")
    return tree

def patch(src, name):
    tree = ast.parse(src)
    if MARK in src:
        verify(src, name)
        if src.count(MARK) != sum(len(v) for v in RULES[name].values()):
            raise RuntimeError("Marcadores V44 incompletos em " + name)
        return src
    replacements = []
    for fn, snippets in RULES[name].items():
        f = get_function(tree, fn)
        for snippet in snippets:
            target = ast.parse("if True:\n" + snippet).body[0].body[0]
            hits = [n for n in ast.walk(f) if isinstance(n, ast.stmt) and shape(n) == shape(target)]
            if len(hits) != 1:
                raise RuntimeError(name + ": trecho esperado nao identificado de forma unica em " + fn)
            n = hits[0]
            start = n.lineno - 1
            # Retira apenas os dois comentarios originais do UPDATE mestre.
            if fn == "_persistir_saldo":
                lines=src.splitlines()
                if start >= 2 and "Produto mestre NAO pode ficar divergente" in lines[start-2] and "efetivamente preenchido" in lines[start-1]:
                    start -= 2
            indent = " " * n.col_offset
            replacements.append((start, n.end_lineno, indent + "# " + MARK + ": TPRODUTO.ESTOQUE ignorado."))
    lines = src.splitlines(keepends=True)
    for start, end, comment in sorted(replacements, reverse=True):
        lines[start:end] = [comment + "\n"]
    result = "".join(lines)
    verify(result, name)
    return result

def atomic_write(path, data):
    fd, temp_name = tempfile.mkstemp(prefix=".v44_", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp_name, path)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)

def install(base):
    base = Path(base).resolve()
    with socket.socket() as sock:
        sock.settimeout(0.5)
        if sock.connect_ex(("127.0.0.1",8000)) == 0:
            raise RuntimeError("PARE A API (porta 8000 ativa) antes de instalar.")
    originals = {}
    updates = {}
    for name in RULES:
        p = base / name
        raw = p.read_bytes()
        enc = "utf-8-sig" if raw.startswith(b"\xef\xbb\xbf") else "utf-8"
        newline = "\r\n" if b"\r\n" in raw else "\n"
        src = raw.decode(enc).replace("\r\n", "\n")
        novo = patch(src, name)
        originals[p] = raw
        updates[p] = novo.replace("\n", newline).encode(enc)
    changed = [p for p in originals if originals[p] != updates[p]]
    if not changed:
        print("V44 JA INSTALADA. Nenhuma alteracao necessaria.")
        return
    backup = base / ("BACKUP_INVENTARIO_V44_" + datetime.now().strftime("%Y%m%d_%H%M%S_%f"))
    backup.mkdir()
    for p in originals:
        shutil.copy2(p, backup / p.name)
        if (backup / p.name).read_bytes() != originals[p]:
            raise RuntimeError("Falha na verificacao do backup.")
    written = []
    try:
        for p in changed:
            if p.read_bytes() != originals[p]:
                raise RuntimeError("Arquivo mudou durante validacao: " + p.name)
        for p in changed:
            atomic_write(p, updates[p])
            written.append(p)
        for p in changed:
            if p.read_bytes() != updates[p]:
                raise RuntimeError("Falha na verificacao de escrita: " + p.name)
    except Exception:
        for p in written:
            atomic_write(p, originals[p])
        raise
    print("V44 INSTALADA COM SUCESSO.")
    print("TPRODUTO.ESTOQUE: sem bloqueio de mestre e sem UPDATE direto.")
    print("Reservas, Kardex, lotes, NF, versoes e contagens preservados.")
    print("Backup:", backup)
    print("Inicie a API novamente e reaplique as contagens pendentes.")

if __name__ == "__main__":
    try:
        install(sys.argv[1] if len(sys.argv) > 1 else r"C:\api-dados")
    except Exception as exc:
        print("ERRO:", str(exc))
        raise SystemExit(1)
