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
module=root/"importacao_nf.py"
sys.path.insert(0,str(root))
raw=api.read_bytes()
import tokenize
from io import BytesIO
enc=tokenize.detect_encoding(BytesIO(raw).readline)[0]
text=raw.decode(enc)
tree=ast.parse(text)
name="importacao_nf_router"
importline="from importacao_nf import router as importacao_nf_router"
includeline="app.include_router(importacao_nf_router)"
if any(isinstance(n,ast.ImportFrom) and n.module=="importacao_nf" for n in tree.body):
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
newmodule=(src/"importacao_nf.py").read_bytes()
compile(newmodule,str(module),"exec")
# Verificar dependencias e conexao reais antes de alterar arquivos.
from conexao import get_conn
from auth import obter_usuario_logado
# Carregar candidato sem gravar na pasta da API.
import importlib.util
spec=importlib.util.spec_from_file_location("_imp_nf_instalacao",src/"importacao_nf.py")
candidate_module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(candidate_module)
if getattr(candidate_module,"VERSAO",0)!=8:
    raise RuntimeError("Arquivo de backend desatualizado. Esperada V8; nenhuma alteracao feita.")
conn=get_conn()
try:
    cur=conn.cursor()
    candidate_module.verificar_instalacao(cur)
    cur.execute((src/"importacao_nf_setup.sql").read_text(encoding="utf-8"))
    conn.commit()
except BaseException:
    conn.rollback()
    raise
finally:
    conn.close()
backup=root/("backup_importacao_nf_"+datetime.now().strftime("%Y%m%d_%H%M%S_%f"))
backup.mkdir()
shutil.copy2(api,backup/api.name)
if module.exists():
    shutil.copy2(module,backup/module.name)
def atomic(path,data):
    fd,tmp=tempfile.mkstemp(dir=root,prefix=".importacao_nf_")
    try:
        with os.fdopen(fd,"wb") as f:f.write(data)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
try:
    atomic(module,newmodule)
    importlib.invalidate_caches()
    mod=importlib.import_module("importacao_nf")
    assert mod.router.prefix=="/brastorno/importacao_nf"
    assert mod.VERSAO==8
    assert module.read_bytes()==newmodule
    atomic(api,candidate.encode(enc))
except BaseException:
    atomic(api,raw)
    if (backup/module.name).exists():atomic(module,(backup/module.name).read_bytes())
    elif module.exists():module.unlink()
    raise
print("Backup:",backup)
print("API de importacao NF V8 instalada. Reinicie o Uvicorn.")
