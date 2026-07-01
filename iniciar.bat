@echo off
REM ============================================================
REM  GeoEscola Planimetria - Iniciador do servidor
REM  Duplo clique aqui inicia o servidor e abre o navegador
REM  no endereco correto.
REM
REM  Para usar outra porta, defina GEOPORT antes de rodar, ex.:
REM     set GEOPORT=8080
REM ============================================================
chcp 65001 >nul
cd /d "%~dp0"

REM Usa GEOPORT se definida; caso contrario, padrao 8000 (mesmo default do app.py)
if "%GEOPORT%"=="" set GEOPORT=8000

echo ============================================================
echo   GEOESCOLA PLANIMETRIA - Iniciando servidor...
echo ============================================================
echo.
echo   Nao feche esta janela enquanto estiver usando o sistema.
echo   Acesse sempre por:  http://localhost:%GEOPORT%
echo.

REM Abre o navegador 3 segundos apos iniciar o servidor
start "" cmd /c "timeout /t 3 >nul && start http://localhost:%GEOPORT%/"

REM Inicia o servidor (mantem a janela aberta)
python app.py

echo.
echo Servidor encerrado. Pressione qualquer tecla para fechar.
pause >nul
