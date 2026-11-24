@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 goto :besoin_node
node -e "const v=process.versions.node.split('.').map(Number);process.exit(v[0]>22||(v[0]===22&&v[1]>=13)?0:1)"
if errorlevel 1 goto :besoin_node
node scripts\dev.mjs --open
if errorlevel 1 pause
exit /b
:besoin_node
echo Installe Node.js LTS 22.13 ou une version plus recente sur https://nodejs.org/
echo Puis relance ce fichier depuis le dossier extrait.
pause
exit /b 1
