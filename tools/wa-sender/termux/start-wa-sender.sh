#!/data/data/com.termux/files/usr/bin/sh
# Runs the WhatsApp sender and restarts it if it ever stops. Started by wa-up.sh (boot, opening Termux, the 15-min watchdog).
# Install: see wa-up.sh. data/hold (made by the app or termux/setup.sh) keeps it from starting until the file is gone. Writes its own PID to data/loop.pid so wa-up.sh can tell whether it is already running.
termux-wake-lock 2>/dev/null           # keep the CPU awake while the screen is off
cd "$HOME/teaching.ezznasr.dev/tools/wa-sender" || exit 1
mkdir -p data
echo $$ > data/loop.pid
[ -n "$TZ" ] || export TZ="$(getprop persist.sys.timezone 2>/dev/null)"   # Termux has no TZ: node read the clock as UTC, so 9-21 meant 11-23 in Egypt
while true; do
  if [ -f data/hold ]; then sleep 10; continue; fi   # held by the Quiz Maker app (setup, linking, migration): do not start
  node sender.js >> data/sender.log 2>&1
  echo "$(date '+%F %T')  sender stopped (exit $?), restarting in 30 s" >> data/sender.log
  sleep 30
done
