@echo off
if not exist node_modules call npm install
if not exist .setup-done (node setup-db.js && echo done> .setup-done)
start http://localhost:3000
node server.js
pause
