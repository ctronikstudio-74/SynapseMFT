@echo off
echo Avvio Proxy Server LDP...
start "LDP Proxy Server" cmd /k "npm run proxy"

timeout /t 2 /nobreak >nul

echo Proxy Server avviato su http://localhost:3001
echo.
echo Premi un tasto per avviare il desktop...
pause >nul

start "LDP Desktop" cmd /k "npm run dev"

echo.
echo Desktop avviato su http://localhost:5173
echo.
echo Premi CTRL+C per fermare tutti i servizi

