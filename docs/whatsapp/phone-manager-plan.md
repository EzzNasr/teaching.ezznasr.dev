# WhatsApp phone manager (Quiz Maker app) — plan, agreed 2026-12-14

Goal: set up, run, back up and move the WhatsApp sender phone with as few steps on the phone and in Apps Script as possible.
The phone (a Samsung) runs the existing sender (`tools/wa-sender`); the **Quiz Maker desktop app** drives it over SSH from the PC
and talks to the backend with its existing admin token. The sending code is unchanged.

## On the phone (once)
1. F-Droid, then Termux, Termux:Boot, Termux:API. Samsung battery settings (`new-phone-setup.md`).
2. One line in Termux:
   `sh -c "$(curl -fsSL https://raw.githubusercontent.com/EzzNasr/teaching.ezznasr.dev/main/tools/wa-sender/termux/setup.sh)"`
   It installs Node, git, SSH; downloads the code; sets up start-on-boot, the 15-minute watchdog and SSH; asks for an SSH
   password once; prints the user name. The sender waits ("hold") until the app sends its settings.

## In the app: tab "WhatsApp phone"
- **Phone:** address, port 8022, user. **Let this PC in** opens a window where the owner types the SSH password once; from then
  on the app uses a key (`%USERPROFILE%\.handasa\wa_phone_key`). **Test connection.**
- **Numbers:** name, phone number, teacher (their account phone), mode send / receive / both, daily cap, hours, inbox chats.
  **Save to phone** writes `config.json` on the phone (the phone token comes from the backend, `admin_fu2_wa_setup_device`),
  points each teacher at their number (`admin_fu2_wa_set_teacher_session`) and restarts the sender.
- **Link** a number: stops the sender cleanly, runs `npm run pair`, shows the pairing code, restarts.
- **Status:** the end of the sender log, which numbers are linked, hold on/off.

## Backups (Google Drive, the owner's account, not encrypted)
- **Nightly**, made by the phone itself (the PC may be off): at 03:10 phone time the sender stops its WhatsApp connections,
  packs `config.json` + `sessions/` (logins, sent journals, inbox queues), uploads it (`admin_fu2_wa_backup`, phone token) and
  restarts (about a minute). The backend saves it in a private Drive folder and keeps 14 nightly, 3 prepared, 5 manual.
- **Only the admin token can list or download a backup** (`admin_fu2_wa_backup_list` / `_get`): a stolen phone token can upload
  but never read the logins.
- Telegram warns when no backup has arrived for 2 days while the phone is alive.

## Migration (two buttons)
- **Prepare migration:** clean stop (the message being sent is finished and reported), hold (no restart), then a fresh backup
  marked "prepared". The numbers are offline; queued messages wait on the server. **Cancel** lifts the hold.
- **Migrate:** new phone address and user (setup line already run, PC let in). The app downloads the newest prepared backup
  (or, if the old phone died, the newest nightly one, with a warning that some numbers may need linking again), checks its
  checksum, copies it to the new phone, unpacks, starts the sender and waits until every number says "connected". Then, if the
  old phone is still reachable, it deletes the logins there and leaves it on hold. The app's phone address becomes the new one.
- Same phone token and settings: the backend needs no change for a move.

## Rules
- Never two phones with the same login: Prepare holds the old phone before anything is copied; Migrate wipes it after.
- Placeholder tokens are allowed until the backend is deployed; the owner rotates them (`rotate` in `admin_fu2_wa_setup_device`).
- Deploys and pushes: only with the owner's OK.
