@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "ADDRESS=http://localhost:4174/#workspace"
node -e "const id=require('fs').readFileSync('output/buyer-search/owner.sha256','utf8').trim();process.exit(/^[0-9a-f]{64}$/.test(id)?0:1)" 2>nul
if errorlevel 1 (
  echo Node.js or local account settings are missing.
  if /i not "%~1"=="--check" pause
  exit /b 1
)
node -e "fetch('http://localhost:4174/auth.js',{signal:AbortSignal.timeout(2500),redirect:'error'}).then(async r=>process.exit(r.ok && (await r.text()).includes('open-workspace')?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  if /i "%~1"=="--check" exit /b 0
  start "" "%ADDRESS%"
  exit /b 0
)
if /i "%~1"=="--check" exit /b 2
echo Keep this window open while using Dealmate. %ADDRESS%
node site2\scripts\preview.mjs 4174 --open-workspace
if errorlevel 1 pause
