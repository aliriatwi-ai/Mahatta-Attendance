# Mahatta Attendance

Expo Router attendance app + a small backend (`server/`) that talks to BioTime.

```
Phone app  ──►  server/  ──►  BioTime
 login, punch    keeps the BioTime token, checks app passwords, sends punches
```

The BioTime token lives only in `server/.env`. It is not inside the app.

## 1. Start the backend
```
cd server
copy .env.example .env
notepad .env
```
Fill in `BIOTIME_URL`, `BIOTIME_TOKEN`, `BIOTIME_TERMINAL_SN` and a random `SESSION_SECRET`
(generate one: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
```
npm start
```
Check: open `http://<your-pc-ip>:3000/health`. You should see `{"ok":true}`.

If PowerShell blocks npm: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or use `npm.cmd`.

## 2. Add employees (HR)
One-time, create the HR login on the server PC:
```
cd server
node tools\create-admin.js hr.manager
```
Then, for every new employee:
1. In BioTime create the employee (employee code, name, department...).
2. Open `http://<server-pc-ip>:3000/admin`, log in, find the employee, click **Create password**.
3. Give the employee their code and the password shown (it is shown only once).

Forgot password: if the employee has an email in BioTime, the app emails them a 6-digit code and they reset it themselves. Otherwise the request appears at the top of the HR page; click **Reset password**.
For email, fill `SMTP_*` in `server/.env` and put the employee's email in BioTime.
Command-line alternative: `node tools\set-password.js 5432 --generate`.

## 3. Start the app
In the project folder (the one with `package.json`), edit `.env`:
```
EXPO_PUBLIC_API_BASE_URL=http://<your-pc-ip>:3000
EXPO_PUBLIC_USE_MOCK_API=false
```
```
npm install
npx.cmd expo start -c --lan --port 8082
```
Scan the QR code with Expo Go. Phone and PC must be on the same Wi-Fi, and Windows Firewall must allow ports 3000 and 8082.

## Offline demo
Set `EXPO_PUBLIC_USE_MOCK_API=true`. Login: code `4321`, password `123456`.

## Login problems
| Message | Fix |
|---|---|
| Cannot reach the server | Wrong IP in `.env`, server not running, or firewall blocks port 3000. |
| Cannot reach BioTime | Server cannot open `BIOTIME_URL`, or the token is wrong. |
| No app password has been set | HR must create one on the /admin page. |
| Invalid employee code or password | Wrong code/password, or the code is not in BioTime. |
| Too many attempts | 5 wrong tries lock that code for 10 minutes. |

## Without the ZKTeco machine
Punches are sent under the serial number in `BIOTIME_TERMINAL_SN`. Do not delete that device from BioTime's Device list.
Location: punches are accepted only inside the workplace radius (`GEOFENCE_*` in `server/.env`). The app asks for location permission and offers to turn location on.
First time: run `npx expo install expo-location` in the project folder.

Today's status and history are read from BioTime, so they survive closing the app.
The person flips a switch to choose **IN** or **OUT**, then presses the punch button. Nothing is refused: every confirmed press is recorded in BioTime, and only the chosen value changes on the card (IN changes Punch In, OUT changes Punch Out). The button stays disabled until location is on.
History: choose 1 week, 2 weeks, 1 month or 3 months.

## Server tests
```
cd server
npm test
```

## Version with extra security (read this once)
1. On the developer PC run:  `npx expo install expo-application expo-device`   (the app uses them to identify the phone)
2. Delete the old unused screen if it is still there:  `Remove-Item app\profile.tsx`
3. Copy the new `server` files to the server laptop (keep its `.env` and `data` folder), restart the server.
4. Employees must install the new app version. Older versions are told to update.
5. The first phone each employee logs in on becomes their phone. Moving between Expo Go and a built app counts as a new phone: reset it on the HR page.
See `SECURITY.md` for everything that is protected and how.
