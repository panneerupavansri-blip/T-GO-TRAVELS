# Put T-GO online (works even when your PC is off)

Your PC only runs the server while it is switched on. To receive bookings and Telegram alerts 24/7, the same
server must run on a hosting service. This project is ready for that (Dockerfile + render.yaml).

## What you need
- A GitHub account (free) and a Render account (render.com).
- Render's FREE plan is not suitable: it goes to sleep after 15 minutes without visitors and cannot keep files
  (bookings and Aadhaar / licence uploads would be lost). Use the paid "Starter" plan with a 1 GB disk.
  As of 2026 this is roughly 7 USD + 0.25 USD per month - check render.com/pricing before you pay.

## Steps
1. Extract tgo-website.zip into a NEW folder (this copy has no passwords inside).
   Do not upload your working folder: it contains server/.env (your Telegram token) and server/data (real bookings).
2. On github.com create a NEW PRIVATE repository, choose "uploading an existing file" and upload everything from
   the new folder (all files and the server folder). Check that there is no ".env" file in the repository.
3. On render.com choose New > Blueprint, connect that repository and apply. Render reads render.yaml and creates
   the web service and the 1 GB disk.
4. When Render asks for TELEGRAM_TOKEN and TELEGRAM_CHAT_ID, enter your values (use your NEW token).
5. When the deploy is "Live", open the address Render gives you (https://something.onrender.com).
6. Register the admin: open  https://YOUR-ADDRESS/#admin  > Register. In Render > your service > Environment,
   copy the value of ADMIN_SETUP_CODE and type it in the "Setup code" box. Do this straight away.
7. Make a test booking from your phone (mobile data, not your Wi-Fi). The alert must arrive on Telegram and the
   booking must appear in the admin page. Your PC can be switched off for this test.
8. Delete the test bookings from the admin page.

## Your own domain (later)
Buy the domain, then in Render > your service > Settings > Custom Domains add it and copy the DNS records
Render shows into your domain provider. HTTPS is added automatically.

## Good to know
- If Telegram / WhatsApp is down, the server keeps the alert and retries every minute until it is delivered.
  The admin page shows Sent / Pending (with a Resend button) for every booking.
- Bookings are saved in /data/bookings.json on the disk, with one dated backup per day in /data/backups.
  Use "Export CSV" in the admin page now and then to keep your own copy.
- Aadhaar / licence files are stored on the disk without encryption. Keep the admin password strong and private.
- To change settings later, edit the Environment values in Render (no code change needed).

## Make people find "T-GO Travels" on Google (after the site is live on your domain)
The site is already prepared: page title, description, icon, sitemap.xml and robots.txt are built in.
Google only shows a site that is on the internet with its own address, so do this after the steps above:
1. In Render > Environment add  SITE_URL = https://YOUR-DOMAIN  (for example https://www.tgotravels.in).
2. Open Google Search Console (search.google.com/search-console), add your domain as a property and verify it.
   Then open "Sitemaps" and submit:  https://YOUR-DOMAIN/sitemap.xml
3. Create a free Google Business Profile for "T-GO Travels" (business.google.com). This is what shows your
   business on Google Search and Maps when people search the name on their phone.
4. Put your domain on your visiting cards, WhatsApp status and social pages. Links to your site help Google trust it.
5. Be patient: a new site usually needs from a few days to a few weeks to appear. Nobody can guarantee the first
   position. A unique domain name (for example tgotravels.in) makes it much easier for people to find you.
Typing the domain itself (for example tgotravels.in) in the Chrome address bar opens the site right away,
as soon as the domain is connected.
