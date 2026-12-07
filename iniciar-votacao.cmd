@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0iniciar-votacao.ps1" -Background
if errorlevel 1 pause
