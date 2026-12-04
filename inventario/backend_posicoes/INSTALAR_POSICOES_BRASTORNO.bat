@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Instalar posicoes de estoque - BRASTORNO
cd /d C:\api-dados || (echo Pasta C:\api-dados nao encontrada. & exit /b 1)
if not exist api.py (echo api.py nao encontrado. & exit /b 1)
if not exist conexao.py (echo conexao.py nao encontrado. & exit /b 1)
if not exist auth.py (echo auth.py nao encontrado. & exit /b 1)
set "BASE=https://raw.githubusercontent.com/richardfinardi/brastorno/main/inventario/backend_posicoes"
set "TMPDIR=%TEMP%\brastorno_posicoes_%RANDOM%_%RANDOM%"
mkdir "%TMPDIR%" || exit /b 1
echo [1/3] Baixando arquivos...
curl.exe -fLsS "%BASE%/inventario_posicoes.py" -o "%TMPDIR%\inventario_posicoes.py" || goto :erro
curl.exe -fLsS "%BASE%/posicoes_setup.sql" -o "%TMPDIR%\posicoes_setup.sql" || goto :erro
curl.exe -fLsS "%BASE%/instalar_posicoes.py" -o "%TMPDIR%\instalar_posicoes.py" || goto :erro
echo [2/3] Instalando e validando...
python "%TMPDIR%\instalar_posicoes.py" "%TMPDIR%" || goto :erro
echo [3/3] Instalacao concluida.
rmdir /s /q "%TMPDIR%"
echo Reinicie a API pelo BAT habitual.
exit /b 0
:erro
echo FALHA NA INSTALACAO. Verifique a mensagem acima.
echo Arquivos temporarios: %TMPDIR%
exit /b 1
