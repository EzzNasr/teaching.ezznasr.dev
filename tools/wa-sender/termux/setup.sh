#!/data/data/com.termux/files/usr/bin/sh
# One-line setup of the WhatsApp sender phone (docs/whatsapp/phone-manager-plan.md). In Termux:
#   sh -c "$(curl -fsSL https://raw.githubusercontent.com/EzzNasr/teaching.ezznasr.dev/main/tools/wa-sender/termux/setup.sh)"
# Safe to run again (it updates the code and keeps config.json, the logins and the journals).
# Installs Node, git, SSH; downloads the code; sets up start-on-boot, opening-Termux and the 15-minute watchdog; asks for an SSH
# password once; then the sender waits ("hold") until the Quiz Maker app sends its settings (tab "WhatsApp phone").
REPO="https://github.com/EzzNasr/teaching.ezznasr.dev.git"
ROOT="$HOME/teaching.ezznasr.dev"
DIR="$ROOT/tools/wa-sender"
say() { printf '\n\033[1;32m==> %s\033[0m\n' "$1"; }
fail() { printf '\n\033[1;31mSTOPPED: %s\033[0m\n' "$1"; exit 1; }

say "1/6 Packages (Node, git, SSH, Termux:API tools). This takes a few minutes."
yes | pkg update >/dev/null 2>&1
# a fresh Termux has old libraries: without the upgrade, git fails with "CANNOT LINK EXECUTABLE ... needed by main executable"
yes | pkg upgrade -y -o Dpkg::Options::=--force-confnew || fail "pkg upgrade failed: check the internet connection and run the line again"
pkg install -y -o Dpkg::Options::=--force-confnew nodejs-lts git openssh termux-api tar procps || fail "pkg install failed: check the internet connection and run the line again"

say "2/6 The code"
if [ -d "$ROOT/.git" ]; then
  git -C "$ROOT" pull --ff-only || fail "git pull failed (local changes?): cd $ROOT && git status"
else
  git clone --depth 1 "$REPO" "$ROOT" || fail "git clone failed"
fi
cd "$DIR" || fail "no $DIR"
echo "allow-git=all" > .npmrc      # Baileys pulls libsignal from GitHub (npm EALLOWGIT otherwise)
npm install --omit=optional --no-audit --no-fund || fail "npm install failed: run the line again"
mkdir -p data sessions
if [ ! -f config.json ]; then
  cp config.example.json config.json
  touch data/hold                  # wait for the app's settings (it lifts the hold after "Save to phone")
fi

say "3/6 Start by itself (boot, opening Termux, every 15 minutes)"
mkdir -p "$HOME/.termux/boot"
cp termux/wa-up.sh termux/start-wa-sender.sh "$HOME/.termux/" && chmod +x "$HOME/.termux/"*.sh
printf '#!/data/data/com.termux/files/usr/bin/sh\nsh ~/.termux/wa-up.sh boot\n' > "$HOME/.termux/boot/00-wa-up.sh"
chmod +x "$HOME/.termux/boot/00-wa-up.sh"
grep -q "wa-up.sh" "$HOME/.bashrc" 2>/dev/null || echo 'sh ~/.termux/wa-up.sh opened >/dev/null 2>&1' >> "$HOME/.bashrc"
if command -v termux-job-scheduler >/dev/null 2>&1; then
  termux-job-scheduler --job-id 1 --period-ms 900000 --persisted true --script "$HOME/.termux/wa-up.sh" >/dev/null 2>&1 \
    || echo "   (watchdog not set: install the Termux:API app from F-Droid, then run the line again)"
fi

say "4/6 SSH password (the PC asks for it once, in the app's 'Let this PC in')"
if [ ! -f "$HOME/.ssh/.wa-password-set" ]; then
  passwd && mkdir -p "$HOME/.ssh" && touch "$HOME/.ssh/.wa-password-set"
else
  echo "   already set (to change it: passwd)"
fi

say "5/6 Starting SSH and the sender"
ls "$PREFIX"/etc/ssh/ssh_host_*_key >/dev/null 2>&1 || ssh-keygen -A   # some installs skip this: sshd then says "no hostkeys available"
sh "$HOME/.termux/wa-up.sh" setup

say "6/6 Done. Type these into the Quiz Maker app, tab 'WhatsApp phone':"
echo "   User:    $(whoami)"
echo "   Port:    8022"
IP=$(timeout 10 termux-wifi-connectioninfo 2>/dev/null | grep '"ip"' | sed 's/.*"ip": *"\([^"]*\)".*/\1/')
[ -n "$IP" ] && echo "   Address: $IP" || echo "   Address: Settings > Connections > Wi-Fi > (your network) > IP address"
[ -f data/hold ] && echo "   The sender is on hold until the app sends its settings."
