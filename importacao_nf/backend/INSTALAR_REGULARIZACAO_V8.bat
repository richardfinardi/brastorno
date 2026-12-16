@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Instalar Importacao NF V8 - BRASTORNO
cd /d C:\api-dados || (echo Pasta C:\api-dados nao encontrada. & exit /b 1)
if not exist api.py (echo api.py nao encontrado. & exit /b 1)
if not exist conexao.py (echo conexao.py nao encontrado. & exit /b 1)
if not exist auth.py (echo auth.py nao encontrado. & exit /b 1)
set "BASE=https://raw.githubusercontent.com/richardfinardi/brastorno/2d2d0c4c6e5b316193bb2c130b478b2abcf64fd5/importacao_nf/backend"
set "TMPDIR=%TEMP%\brastorno_imp_nf_%RANDOM%_%RANDOM%"
mkdir "%TMPDIR%" || exit /b 1
echo [1/3] Baixando arquivos fixados na V8...
curl.exe -fLsS "%BASE%/importacao_nf.py" -o "%TMPDIR%\importacao_nf.py" || goto :erro
curl.exe -fLsS "%BASE%/importacao_nf_setup.sql" -o "%TMPDIR%\importacao_nf_setup.sql" || goto :erro
curl.exe -fLsS "%BASE%/instalar_importacao_nf.py" -o "%TMPDIR%\instalar_importacao_nf.py" || goto :erro
echo [2/3] Validando dependencia...
python -s -c "import openpyxl" 2>nul
if errorlevel 1 (
    echo Instalando dependencia global para o agente. Execute como administrador.
    python -s -m pip install --no-user "openpyxl>=3.1,<4" || goto :erro
)
python -s -c "import openpyxl; print(openpyxl.__file__)" || goto :erro
echo [3/3] Instalando e validando estrutura...
python "%TMPDIR%\instalar_importacao_nf.py" "%TMPDIR%" || goto :erro
python -s -c "import importacao_nf; assert importacao_nf.VERSAO==8; print(importacao_nf.__file__, importacao_nf.VERSAO)" || goto :erro
rmdir /s /q "%TMPDIR%"
echo V8 confirmada no disco. Reinicie a API pelo painel remoto.
echo Depois execute: curl.exe http://127.0.0.1:8000/brastorno/importacao_nf/versao
exit /b 0
:erro
echo FALHA. Verifique a mensagem acima.
echo Arquivos temporarios: %TMPDIR%
exit /b 1
