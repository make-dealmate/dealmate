@echo off
setlocal
cd /d "%~dp0" || exit /b 1
chcp 65001 >nul
if /i "%~1"=="--check" goto check
node site2\scripts\hermes-search.mjs
pause
exit /b
:check
node site2\scripts\hermes-search.mjs --check
exit /b %errorlevel%
