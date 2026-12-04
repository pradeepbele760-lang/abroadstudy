# WhatsApp Marketing Pro

QR se WhatsApp link karo (max 3 numbers), contacts import karo, templates + campaigns bhejo,
replies inbox me dekho, auto-reply / STOP opt-out / leads / reports sab real chalta hai.

## Sabse aasaan: double-click
Windows: `start.bat`  |  Mac/Linux: `./start.sh` (Node.js chahiye). Browser apne aap khulta hai.

## Chalane ka tarika (manual)
```bash
npm install
cp .env.example .env      # APP_TOKEN zaroor set karo (app ka password)
npm start                 # http://localhost:3000
```
Phir app kholo -> Home -> Connect -> "Connect via QR" -> phone me WhatsApp > Linked devices > Link a device.

`npm run demo` = bina WhatsApp ke test mode (nakli QR, nakli sending), sirf UI check karne ke liye.

## Deploy (Docker / Render / Railway / Fly / VPS)
- Node.js server chahiye jo **hamesha chalu** rahe. Vercel / Netlify / GitHub Pages par **nahi** chalega.
- `/data` (ya `DATA_DIR`) par **persistent disk** lagao. Isme WhatsApp session + inbox + campaigns save hote hain.
  Bina disk ke har redeploy par dobara QR scan karna padega.
- Env: `APP_TOKEN` (password), `DEFAULT_COUNTRY_CODE` (default 91), `MIN_DELAY_SEC`, `DAILY_LIMIT`.
- Docker: `docker build -t wmp . && docker run -d -p 3000:3000 -v wmp-data:/data -e APP_TOKEN=yourpass wmp`
- Internet par chalate waqt HTTPS (Caddy / Nginx / platform ka SSL) lagao.

## Kya real hai, kya limit hai
- Sending: personalised {name} {phone} {date} {company}, image / PDF / video attach, random delay, typing simulation,
  invalid number detect, blocklist skip, 5 errors par auto-pause, daily limit, scheduled campaigns (browser band ho tab bhi).
- Buttons: personal WhatsApp par interactive buttons support nahi hote, isliye button text me link/phone line ban kar jaati hai.
- Data: contacts / leads / templates browser me, WhatsApp session + inbox + campaigns server par.
- **Ban risk:** yeh unofficial WhatsApp Web protocol (Baileys) use karta hai. WhatsApp ki policy bulk/unsolicited messaging
  allow nahi karti, number ban ho sakta hai. Sirf unhe bhejo jinhone allow kiya ho, naye number par kam volume + zyada delay rakho.
  100% safe/official route chahiye to WhatsApp Business Cloud API use karna padega.

## Test
`MOCK=1 PORT=3111 node server.js` chalao, fir `node test/e2e.js` (Playwright chahiye).

## QR nahi aa raha?
Server logs me `[slot 0] connection closed. code=...` dhundo. `405` = WhatsApp ne purana client version reject kiya: `npm install` se latest Baileys lo aur redeploy karo (ab live version lookup lagaya hai). Node 20+ zaroori hai. App ke Connect screen par bhi error ka karan dikhta hai.
