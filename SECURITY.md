# Security notes

## What protects what

| Risk | What the app and server do |
|---|---|
| **SQL injection** | The Mahatta server has **no SQL database** (data is in small files) and talks to BioTime only through its web API. So there is no SQL for an attacker to inject into on our side. Everything a person types is still checked: an employee code may only contain letters, digits, `_` and `-` (max 32). Anything else (`' OR 1=1 --`, `; DROP TABLE`, `../`, `&is_superuser=1`, `<script>`, objects/arrays instead of text, `__proto__`) is refused **before** it reaches BioTime or a file lookup. `biotime.js` checks the code again before every call. Passwords are length-limited and never put in a URL. |
| Guessing passwords | 5 wrong tries per code and address in 10 minutes; 20 wrong tries per code from ALL addresses in 15 minutes. Unknown codes take as long to answer as real ones. |
| Stolen password | The account works on ONE phone (see below), so the password alone is not enough. |
| Stolen session | The session token is useless without the phone's id, ends after 15 minutes of inactivity, and after 12 hours at most. |
| Changing the phone's date/time | The recorded time is ALWAYS the server's clock. The app also sends its own time; if it differs by more than 2 minutes the punch is refused ("Set automatically"). Location readings older than 3 minutes are refused too. |
| Fake GPS | Android's mock-location flag, GPS accuracy, and freshness are checked on the server. (A rooted phone can still cheat; that needs device attestation, a later step.) |
| Reading data from other websites | No CORS headers: only the app can use the API. |
| Slow-connection attacks, huge requests | Header timeout 15 s, request timeout 30 s, body limit 20 KB (answered with 413). |
| Forged log lines | Control characters are removed from everything written to `data/audit.log`. |
| Weak passwords | 8-100 characters, at least one letter and one number, not equal to the employee code. |
| HR page | Never served through Cloudflare; cookie login, anti-forgery header, strict browser security policy; HR sessions end when the HR password changes. |

## One account = one phone
* The first phone that logs in is linked to the account (only a hash of its id is stored).
* `DEVICE_POLICY=lock` (default): any other phone is refused with "linked to another phone". HR clicks **Reset phone** on the HR page (or runs `node tools\reset-device.js 5432`) when someone gets a new phone.
* `DEVICE_POLICY=replace`: the newest phone takes over and the old phone is logged out on its next action.
* The phone id = Android ID / iOS vendor id + brand + model. A factory reset, or switching between Expo Go, a test build and the store build, makes a "new" phone, so HR must reset it once.

## Sessions
* The app logs out after **15 minutes without touching the screen** (`SESSION_IDLE_MINUTES`). The server enforces it too, because the token it hands out only lives that long after the last request.
* "Remember me" now remembers only the **employee code**, never the password or the session.

## What is NOT covered (be honest about this)
* A rooted or jailbroken phone, an emulator, or a modified app can still fake GPS or a phone id. Google Play Integrity / Apple App Attest would be the next step.
* `.env` holds secrets in plain text: keep the server laptop locked down and back it up safely.
* One server, one laptop: no failover, no offline queue.
* Telling someone "no valid email on the BioTime profile" confirms that the code has no email (unknown codes get the same message). It is limited to 10 requests per hour per address.

## Run the tests
```
cd server
npm test
```
`test/security.js` contains the injection payloads, the phone-linking, inactivity, clock and lock-out tests.
