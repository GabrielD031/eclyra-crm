@echo off
rem Instala ou atualiza o CRM (duplo clique).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1"
echo.
pause
