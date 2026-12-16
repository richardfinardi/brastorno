@echo off
setlocal
cd /d C:\api-dados || exit /b 1
curl.exe -fLsS "https://raw.githubusercontent.com/richardfinardi/brastorno/main/importacao_nf/backend/diagnostico_ajustes.py" -o diagnostico_ajustes.py || exit /b 1
python diagnostico_ajustes.py > DIAGNOSTICO_REGULARIZACAO.txt 2>&1
echo Resultado: C:\api-dados\DIAGNOSTICO_REGULARIZACAO.txt
