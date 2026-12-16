@echo off
setlocal
cd /d "%~dp0" || exit /b 1
chcp 65001 >nul
node site2\scripts\hermes-search.mjs --bridge
if errorlevel 1 pause
