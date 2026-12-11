T-GO website
============
Quick start (Windows)
---------------------
1. Install Node.js 18 or newer (nodejs.org).
2. Double-click  start-server.bat   (no VS Code needed). Keep the window open (you can minimise it).
   To start it automatically when Windows starts: press Win+R, type  shell:startup , and put a
   shortcut to start-server.bat in that folder.
3. Website:  http://localhost:3000
4. Admin area (not linked for visitors):  http://localhost:3000/#admin   (or click the logo 3 times)
   - Register tab: create the admin account (only once, only on the server computer).
   - Login tab: log in with the same mobile number and password.
   - To reset the admin account: stop the server and delete  server/data/admin.json

Alerts (Telegram / WhatsApp)
----------------------------
Copy server/.env.example to server/.env and set PROVIDER (telegram / callmebot / meta).
If an alert cannot be delivered, the server keeps it and retries every minute.

Data
----
Bookings: server/data/bookings.json (+ daily backups in server/data/backups)
Documents: server/data/files          -> keep this folder private and back it up.

For alerts when your PC is OFF, the server must run on an always-on host: see DEPLOY.md.
