# Mahatta server

## Who talks to whom
```
Phone app ──┐
            ├──►  this server  ──►  BioTime
HR web page ┘     (holds the BioTime token, the app passwords, the HR logins)
```
Nobody except this server talks to BioTime.

| Action | Server asks BioTime |
|---|---|
| Employee logs in | `GET /personnel/api/employees/?emp_code=...` (does the employee exist? name, department) |
| HR page lists employees | `GET /personnel/api/employees/?page_size=500` (cached 60 s) |
| App shows today / history | `GET /iclock/api/transactions/?emp_code=...&start_time=...&end_time=...` |
| Employee punches | `POST /iclock/cdata?SN=<terminal>&table=ATTLOG` (same message the ZKTeco machine sent) |

Passwords are NOT in BioTime. They are stored hashed in `data/credentials.json`.

## One-time: create the HR login
```
node tools\create-admin.js hr.manager
```
Then open `http://<server-pc-ip>:3000/admin` and log in.

## HR forgot the HR page login
On the HR login page click **Forgot username or password?** > **E-mail me a reset code**.
An 8-digit code is e-mailed to the fixed address in `HR_RESET_EMAIL` (default `hr@mahatta.net`); the e-mail also lists the HR usernames.
Enter the username, the code and a new password (10+ characters). The code works once and expires in 15 minutes.
A password change signs HR out of any other open sessions. If the e-mail cannot be sent, run `node tools\create-admin.js <username>` on the server PC to set a new password directly.

## New employee (HR routine)
1. BioTime: Personnel > Employee > Add (employee code, name, department).
2. HR page: find the employee, click **Create password**, keep "Generate", click **Set password**.
3. Copy the password shown (only once) and give the employee their code + password.

## Forgot password
1. The employee taps **Forgot password** in the app and enters their code.
2. If the employee has an **email address on their BioTime profile** and SMTP is set up in `server/.env`, the server emails a 6-digit code (valid 15 minutes, 5 tries, one email per minute).
3. The employee types the code and a new password in the app (**I have the code**). Done, no HR needed.
4. If there is no email on the profile, or the email could not be sent, the request appears at the top of the HR page and HR clicks **Reset password**.

So: fill in the **Email** field when you create an employee in BioTime.

## Check the BioTime connection
```
node tools\check-biotime.js 5432
```
Prints whether the server can read employees and punch records (status codes and field names only).

## Files created at runtime
- `data/credentials.json` employee app passwords (hashed). Back up.
- `data/admins.json` HR logins (hashed). Back up.
- `data/audit.log` who set whose password and when (never the password).
- `data/reset-codes.json` pending email codes (stored hashed, expire after 15 minutes).
- `reset-requests.log` "forgot password" taps.

## Notes
- The server PC's clock/time zone must match BioTime's (punch times use the server's local time).
- Do NOT delete the terminal from BioTime's Device list; punches are sent under its serial number.
- Use the HR page only on the company network. It uses plain HTTP; set `ADMIN_ALLOWED_IPS` to limit who can open it.

## Workplace location check
Every punch must come from inside the workplace radius. The app sends the phone's GPS reading with each punch and the **server** decides:

| Refused when | Message the employee sees |
|---|---|
| No location sent (old app, location off) | Turn on location and allow the app to use it |
| Farther than `GEOFENCE_RADIUS_METERS` | You are about N m from the workplace... |
| GPS accuracy worse than `MAX_LOCATION_ACCURACY_METERS` | Your GPS signal is too weak... |
| Android reports a fake-GPS app | A fake location was detected... |
| Reading older than `LOCATION_MAX_AGE_SECONDS` | Your location reading is out of date |

Settings are in `server/.env` (`GEOFENCE_*`). Get the coordinates from Google Maps: long-press the entrance and copy the two numbers. Blocked attempts are written to `data/audit.log` (employee code and distance only).
The server will not start if the check is ON and the coordinates are missing.

### Several workplaces
Put all places on one line in `server/.env`, then restart the server:
```
GEOFENCE_SITES=Head Office,28.998111,48.090702,100; Warehouse,29.101000,48.002000,150
```
Format: `Name,latitude,longitude,radius` (radius in meters, optional). A punch is accepted inside **any** place. The audit log records where each punch was made (`punch-in-at`, `punch-out-at`). When someone is outside, the message names the nearest place.

## Phones and sessions (new)
* Each account works on ONE phone. HR page > **Reset phone** (or `node tools\reset-device.js <code>`) unlinks it. `DEVICE_POLICY=lock|replace` chooses what happens when another phone logs in.
* Sessions end after `SESSION_IDLE_MINUTES` (15) without activity, and after `SESSION_MAX_HOURS` (12) at most.
* The phone's clock may differ from the server's by `CLOCK_SKEW_SECONDS` (120) at most, otherwise the punch is refused. The recorded time is always the server's.
* `data/devices.json` holds the phone links (hashes only). Back it up with the rest of `data`.
