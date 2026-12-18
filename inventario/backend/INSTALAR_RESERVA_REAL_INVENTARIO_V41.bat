@echo off
setlocal
set "DESTINO=C:\api-dados"
if not "%~1"=="" set "DESTINO=%~1"
echo ====================================================
echo     BRASTORNO - INVENTARIO RESERVA REAL V41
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
python -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V41'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:usar_py
py -3 -c "import sys; p=sys.argv.pop(1); exec(compile(open(p,encoding='utf-8').read().split(chr(10)+'# PYTHON_EMBEDDED_V41'+chr(10),1)[1],p,'exec'))" "%~f0" "%DESTINO%"
set "RC=%ERRORLEVEL%"
goto fim
:sem_python
echo ERRO: Python 3.10 ou superior nao encontrado.
set "RC=1"
:fim
echo Codigo de retorno: %RC%
pause
exit /b %RC%
# PYTHON_EMBEDDED_V41
import ast
import os
import shutil
import sys
import tempfile
from datetime import datetime
from decimal import Decimal
from pathlib import Path

OLD = '''max(Decimal(0), _decimal(p["qtde_reservada"]),
                 _decimal(p["qtde_reserva_detalhada"])) + max(Decimal(0), _decimal(p["qtde_solicitada_reservada"]))'''
NEW = 'max(Decimal(0), _decimal(p["qtde_reservada"]))'
CHECK = 'novo + EPS < minimo'
MARK = 'BRASTORNO_RESERVA_REAL_V41'


def shape(node):
    return ast.dump(node, include_attributes=False)


def expression(s):
    return shape(ast.parse(s, mode='eval').body)


def target(tree):
    fun = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == '_validar_linha']
    if len(fun) != 1:
        raise RuntimeError('Funcao _validar_linha nao localizada de forma unica.')
    assigns = [n for n in ast.walk(fun[0]) if isinstance(n, ast.Assign) and
               any(isinstance(t, ast.Name) and t.id == 'minimo' for t in n.targets)]
    if len(assigns) != 1 or assigns[0] not in fun[0].body or len(assigns[0].targets) != 1:
        raise RuntimeError('Calculo de reservas diferente da versao esperada.')
    guards = [n for n in ast.walk(fun[0]) if isinstance(n, ast.If) and
              shape(n.test) == expression(CHECK) and
              any(isinstance(x, ast.Constant) and isinstance(x.value, str) and
                  'saldo menor que reservas protegidas' in x.value for x in ast.walk(n))]
    if len(guards) != 1 or guards[0] not in fun[0].body:
        raise RuntimeError('Trava de reserva original nao localizada.')
    return assigns[0], guards[0]


def verify_paths(tree, writer):
    # Both the dry run and the transactional writer must use this validator.
    sim = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == '_simular']
    def calls_validator(n):
        return any(isinstance(x, ast.Call) and isinstance(x.func, ast.Name) and
                   x.func.id == '_validar_linha' for x in ast.walk(n))
    imports = any(isinstance(n, ast.ImportFrom) and n.module == 'inventario_brastorno' and
                  any(a.name == '_validar_linha' and a.asname is None for a in n.names)
                  for n in writer.body)
    apply = [n for n in writer.body if isinstance(n, ast.FunctionDef) and n.name == 'aplicar_inventario_v22']
    if len(sim) != 1 or not calls_validator(sim[0]) or not imports or len(apply) != 1 or not calls_validator(apply[0]):
        raise RuntimeError('Simulacao/gravacao nao usam o validador esperado. Cancelado.')


def verify_rule(tree):
    n, guard = target(tree)
    if shape(n.value) != expression(NEW):
        raise RuntimeError('Regra V41 nao confirmada.')
    eps = [a.value for a in tree.body if isinstance(a, ast.Assign) and
           len(a.targets) == 1 and isinstance(a.targets[0], ast.Name) and a.targets[0].id == 'EPS']
    if len(eps) != 1 or shape(eps[0]) != expression('Decimal("0.000001")'):
        raise RuntimeError('Tolerancia numerica diferente da versao esperada.')
    calc = compile(ast.Expression(n.value), '<reservas V41>', 'eval')
    cond = compile(ast.Expression(guard.test), '<bloqueio V41>', 'eval')
    # Pure calculations only, no import of API or connection to CPS.
    for real, detalhada, solicitada, contada, esperado in (
        ('0','0','54000','0',False),
        ('0','0','144000','100',False),
        ('0','54000','54000','10',False),
        ('10','10','100','9',True),
        ('10','10','100','10',False),
        ('10','10','100','11',False),
        ('10','0','0','0',True),
    ):
        p = dict(qtde_reservada=real, qtde_reserva_detalhada=detalhada,
                 qtde_solicitada_reservada=solicitada)
        env = {'Decimal': Decimal, '_decimal': lambda x: Decimal(str(x)), 'p': p,
               'EPS': Decimal('0.000001'), 'novo': Decimal(contada), 'max': max}
        env['minimo'] = eval(calc, {'__builtins__': {}}, env)
        if eval(cond, {'__builtins__': {}}, env) is not esperado:
            raise RuntimeError('Falha no autoteste de reserva. Nenhum arquivo alterado.')
    print('OK: 7 cenarios da trava de reserva conferidos (sem acessar CPS).')


def patch(text, writer):
    tree = ast.parse(text)
    verify_paths(tree, writer)
    n, _ = target(tree)
    if shape(n.value) == expression(NEW):
        verify_rule(tree)
        return text
    if shape(n.value) != expression(OLD):
        raise RuntimeError('Formula de reserva desconhecida. Nenhum arquivo alterado.')
    lines = text.splitlines(keepends=True)
    first, last = n.lineno-1, n.end_lineno
    indent = lines[first][:n.col_offset]
    if indent.strip() or lines[first].lstrip().split('=', 1)[0].strip() != 'minimo':
        raise RuntimeError('Formato do codigo diferente do esperado.')
    # Replace just this assignment, keeping every other operation and check.
    if first > 0 and lines[first-1].strip() == '# Preserva solicitacoes e reservas. Nunca usar saldo negativo como credito.':
        first -= 1
    lines[first:last] = [
        indent + '# ' + MARK + ': somente a reserva fisica do deposito protege saldo.\n',
        indent + 'minimo = ' + NEW + '\n',
    ]
    result = ''.join(lines)
    final_tree = ast.parse(result)
    verify_paths(final_tree, writer)
    verify_rule(final_tree)
    # The whole AST must be identical except for the intended assignment value.
    n.value = ast.parse(NEW, mode='eval').body
    if shape(tree) != shape(final_tree):
        raise RuntimeError('Alteracao inesperada na API. Nenhum arquivo alterado.')
    return result


def main():
    base = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(r'C:\api-dados')
    alvo = base / 'inventario_brastorno.py'
    writer = base / 'inventario_escrita_v22.py'
    print('Arquivo: ' + str(alvo))
    if not alvo.is_file() or not writer.is_file():
        raise RuntimeError('Modulos de inventario nao encontrados na pasta informada.')
    bruto = alvo.read_bytes()
    bruto_writer = writer.read_bytes()
    enc = 'utf-8-sig' if bruto.startswith(b'\xef\xbb\xbf') else 'utf-8'
    text = bruto.decode(enc).replace('\r\n','\n')
    novo = patch(text, ast.parse(bruto_writer.decode('utf-8-sig')))
    compile(novo, str(alvo), 'exec')
    if novo == text:
        print('OK: regra de reserva real ja instalada. Reinicie a API se necessario.')
        return
    if b'\r\n' in bruto:
        novo = novo.replace('\n','\r\n')
    backup = alvo.with_name(alvo.name + '.' + datetime.now().strftime('%Y%m%d_%H%M%S_%f') + '.bak')
    shutil.copy2(alvo, backup)
    fd,tmp = tempfile.mkstemp(prefix='inventario_v41_',suffix='.tmp',dir=str(base))
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(novo.encode(enc)); f.flush(); os.fsync(f.fileno())
        if alvo.read_bytes() != bruto or writer.read_bytes() != bruto_writer:
            raise RuntimeError('Modulos alterados durante instalacao. Operacao cancelada.')
        os.replace(tmp, alvo)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    print('OK: V41 INSTALADA. Solicitada reservada nao bloqueia mais por quantidade.')
    print('Backup: ' + str(backup))
    print('Nenhuma contagem, reserva, banco CPS, SQLite ou .env foi alterado.')
    print('Reinicie a API Brastorno pelo procedimento habitual.')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print('ERRO: ' + str(exc))
        sys.exit(1)
