#!/bin/bash

echo "Avvio Proxy Server LDP..."
npm run proxy &
PROXY_PID=$!

sleep 2

echo "Proxy Server avviato su http://localhost:3001"
echo ""
echo "Avvio Desktop..."
npm run dev &
DESKTOP_PID=$!

echo "Desktop avviato su http://localhost:5173"
echo ""
echo "Premi CTRL+C per fermare tutti i servizi"

trap "kill $PROXY_PID $DESKTOP_PID 2>/dev/null; exit" INT TERM

wait

