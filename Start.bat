@echo off
pushd %~dp0
set NODE_ENV=production
call npm install --no-save --no-audit --no-fund --loglevel=error --no-progress --omit=dev --ignore-scripts
tasklist /FI "IMAGENAME eq koboldcpp.exe" | find /I "koboldcpp.exe" >nul || start "KoboldCpp" "C:\Users\yashi\Downloads\koboldcpp.exe" --config "%~dp0model\conf.kcpps"
node server.js %*
pause
popd
