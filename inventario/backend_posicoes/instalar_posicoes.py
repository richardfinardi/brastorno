import ast
import importlib
import os
from pathlib import Path
import shutil
import sys
import tempfile
from datetime import datetime

root=Path.cwd()
src=Path(sys.argv[1])
api=root/"api.py"
module=root/"inventario_posicoes.py"
sys.path.insert(0,str(root))
raw=api.read_bytes()
import tokenize
from io import BytesIO
enc=tokenize.detect_encoding(BytesIO(raw).readline)[0]
text=raw.decode(enc)
tree=ast.parse(text)
name="inventario_posicoes_router"
importline="from inventario_posicoes import router as inventario_posicoes_router"
includeline="app.include_router(inventario_posicoes_router)"
if any(isinstance(n,ast.ImportFrom) and n.module=="inventario_posicoes" for n in tree.body):
    if not any(isinstance(n,ast.Expr) and isinstance(n.value,ast.Call) and ast.unparse(n.value.func)=="app.include_router" and any(isinstance(a,ast.Name) and a.id==name for a in n.value.args) for n in tree.body):
        raise RuntimeError("Registro existente diferente do esperado. Confira api.py.")
    candidate=text
else:
    apps=[n for n in tree.body if isinstance(n,(ast.Assign,ast.AnnAssign)) and any(isinstance(t,ast.Name) and t.id=="app" for t in (n.targets if isinstance(n,ast.Assign) else [n.target]))]
    if len(apps)!=1:
        raise RuntimeError("Nao foi encontrada uma unica atribuicao app no api.py. Nenhuma alteracao feita.")
    # Registrar apos definicoes existentes e antes de eventual bloco __main__.
    main=[n for n in tree.body if isinstance(n,ast.If) and "__name__" in ast.unparse(n.test) and "__main__" in ast.unparse(n.test)]
    pos=main[0].lineno-1 if main else len(text.splitlines(keepends=True))
    lines=text.splitlines(keepends=True)
    if pos<apps[0].end_lineno:
        raise RuntimeError("Estrutura de api.py inesperada.")
    nl="\r\n" if "\r\n" in text else "\n"
    lines.insert(pos,nl+importline+nl+includeline+nl+nl)
    candidate="".join(lines)
compile(candidate,str(api),"exec")
newmodule=(src/"inventario_posicoes.py").read_bytes()
compile(newmodule,str(module),"exec")
# Verificar dependencias e conexao reais antes de alterar arquivos.
from conexao import get_conn
from auth import obter_usuario_logado
from zoneinfo import ZoneInfo
try:
    ZoneInfo("America/Sao_Paulo")
except Exception:
    raise RuntimeError("Instale tzdata: python -m pip install tzdata")
conn=get_conn()
try:
    cur=conn.cursor()
    cur.execute("SELECT codigo,cod_empresa,codigo_interno,nome,inativo,localizacao_estoque,u_localizacao FROM tproduto WHERE 1=0")
    cur.execute("SELECT nome,cod_empresa,inativo,u_invent,u_invent_gestor FROM csenha WHERE 1=0")
    cur.execute((src/"posicoes_setup.sql").read_text(encoding="utf-8"))
    conn.commit()
finally:
    conn.close()
backup=root/("backup_posicoes_"+datetime.now().strftime("%Y%m%d_%H%M%S_%f"))
backup.mkdir()
shutil.copy2(api,backup/api.name)
if module.exists():
    shutil.copy2(module,backup/module.name)
def atomic(path,data):
    fd,tmp=tempfile.mkstemp(dir=root,prefix=".posicoes_")
    try:
        with os.fdopen(fd,"wb") as f:f.write(data)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
try:
    atomic(module,newmodule)
    importlib.invalidate_caches()
    mod=importlib.import_module("inventario_posicoes")
    assert mod.router.prefix=="/brastorno/inventario/posicoes"
    atomic(api,candidate.encode(enc))
except BaseException:
    atomic(api,raw)
    if (backup/module.name).exists():atomic(module,(backup/module.name).read_bytes())
    elif module.exists():module.unlink()
    raise
print("Backup:",backup)
print("API de posicoes V2 instalada. Reinicie o Uvicorn.")
