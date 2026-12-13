@echo off
title RugSniper PC
cd /d "%~dp0rugsniper"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js n'est pas installe.
  echo  Installe la version LTS depuis https://nodejs.org puis relance ce fichier.
  echo.
  start https://nodejs.org/fr/download
  pause
  exit /b 1
)
if not exist node_modules\@solana\web3.js (
  echo Premiere installation des composants, patiente 1 a 2 minutes...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo Installation impossible : verifie ta connexion internet.
    pause
    exit /b 1
  )
)
start "" http://localhost:7777
node desktop\server.js
pause
