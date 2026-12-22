#!/usr/bin/env bash
# Drives the debug build on the one device or emulator adb sees and prints what docs/ANDROID.md states: run.sh <item>...
#   core worker sign procs origins windows approval policy store lock links backup
# Install app/build/outputs/apk/debug/app-debug.apk first; it is emptied at the start. For an emulator with a root shell: `store`
# kills the emulator (its pid in EMU_PID, the command that boots it again in EMU_START) and `lock` sets its clock.
set -uo pipefail
P=com.cairnsubstrate.wallet; HERE=$(cd "$(dirname "$0")" && pwd)
adb() { timeout 150 adb "$@" < /dev/null; }
sh_() { adb shell "$@"; }
do_() { sh_ am broadcast -a $P.MEASURE -p $P --es do "$1" --es item "$ITEM" --es arg "$(printf %s "${2:--}" | base64 -w0)" > /dev/null; }
clear_() { adb logcat -c; }
lines() { adb logcat -d -v time -s MEASURE:V CONSOLE:V AndroidRuntime:E | grep -aE "$1" | sed -E 's/^([0-9: .-]+) .\/(MEASURE|AndroidRuntime|CONSOLE) *\([ 0-9]+\): /\1 /' | cut -c1-${2:-400}; }
until_() { local end=$((SECONDS + ${2:-60})); while [ $SECONDS -lt $end ]; do lines "$1" | grep -a . | tail -1 && return 0; sleep 1; done; echo "no line like: $1"; return 1; }
quiet() { "$@" > /dev/null 2>&1; }
start() { sh_ am force-stop $P; clear_; quiet sh_ am start -W -n $P/.measure.MeasureActivity; quiet until_ "the Worker runs"; }
icon() { quiet sh_ monkey -p $P -c android.intent.category.LAUNCHER 1; }
wallet() { do_ wallet; until_ "wallet (made|opened)"; }
unlocked() { do_ call '["status"]'; sleep 2; lines "answer status" 4000 | tail -1 | grep -oE '"unlocked":(true|false)'; }
top() { sh_ dumpsys activity activities | grep -m1 topResumedActivity | grep -oE '\.[A-Za-z.]*Activity' | tail -1; }
procs() { sh_ ps -A -o PID,NAME | grep -E "$P|webview:sandboxed" | awk '{print $1}' | tr '\n' ' '; }
ask() { clear_; do_ site "https://site-a.test/"; sleep 3; do_ js "ask('${1:-signIn}', ${2:-cairn.signInWithCsd({nonce:'abcdefgh1234',newKey:true\})}); 1"; quiet until_ "approve on" 30; sleep 1; }
said() { lines "FATAL|Exception|answer signIn|approve.html.*(loaded|tap)|queued" 4000 | sed -E 's/message.*(answer signIn .{0,60}).*/\1/'; }
approve() { do_ ajs "document.getElementById('btn-approve').getBoundingClientRect().toJSON()"; sleep 1; local at; at=$(lines "ajs" | tail -1 | python3 -I -c "import json,sys; r=json.loads(sys.stdin.read().split('ajs ',1)[1]); print(r['x']+r['width']/2, r['y']+r['height']/2)")
  local d h; d=$(sh_ wm density | grep -oE '[0-9]+' | tail -1); h=$(sh_ wm size | grep -oE '[0-9]+$' | tail -1); sh_ input tap $(python3 -I -c "x,y=map(float,'$at'.split()); print(round(x*$d/160), round($h-$h*9//10+y*$d/160))"); }

core() { ITEM=1; start; lines "Worker runs|FATAL"; }
worker() { ITEM=1; start; wallet; do_ screens popup.html; do_ site "https://site-a.test/heavy.html"; local third=$((20 * ${MINUTES:-30})) # the second third with an approval in front
  sleep $third; do_ js "cairn.signInWithCsd({nonce:'abcdefgh1234',newKey:true}); 1"; sleep $third; sh_ input keyevent BACK; sleep $third; lines "ticks=|queued"; uptime; }
sign() { ITEM=1; start; wallet; do_ sign "5 hidden"; quiet until_ "signed hidden" 180; do_ attach; sleep 1; do_ sign "5 visible"; quiet until_ "signed visible" 180; lines "sign (hidden|visible)"; uptime; }
procs_() { ITEM=3; start; wallet; do_ site "https://site-a.test/"; sleep 4; do_ procs; sleep 1; lines "procs "; echo "app and renderers: $(procs)"
  for which in sites wallet; do clear_; [ $which = wallet ] && ask; do_ kill $which; sleep 5; lines "gone|restarted|page .* ended|answer signIn|FATAL" 300; echo "after the $which' process ended: $(procs) $(unlocked)"; done; }
origins() { ITEM=4; start; for u in "site-a.test:8443/?frames" "xn--bcher-kva.test/" "site-a.test:443/" "site-a.test/?sandbox"; do clear_; do_ site "https://$u"; sleep 4; echo "https://$u"; lines "message origin" 260 | sed -E 's/^.*message/  /'; done
  clear_; do_ site "https://site-a.test/?race=${1:-60}"; until_ "RACE over" 180 > /dev/null; adb logcat -d -v raw -s MEASURE:V | python3 -I -c '
import re,sys
n=bad=got=0
for l in sys.stdin:
    m=re.search(r"origin=\[(.*?)\].*text=RACE (\S+)",l)
    if m: n+=1; bad+=m[1]!=m[2]
    if " GOT a" in l: got+=1
print(f"race: {n} messages, {bad} under another origin; {got} answers reached a later page")'; }
windows() { ITEM=5; for own in ${1:-select date color file full alert confirm prompt}; do for at in ${2:--700 0 1500}; do start; quiet wallet; clear_; do_ site "https://site-a.test/?own=$own&at=$at"; quiet until_ "onPageFinished"; sleep 1
    do_ js "document.getElementById('go').getBoundingClientRect().toJSON()"; quiet sh_ input tap 80 462; quiet until_ "approve on" 30; sleep 4; mkdir -p "$HERE/shots"; adb exec-out screencap -p > "$HERE/shots/$own$at.png"; echo "$own at $at ms: on top $(top), $(sh_ dumpsys window windows | grep -E '^ *Window #' | grep -c "$P") windows of the app"; done; done; echo "pictures in $HERE/shots"; }
approval() { ITEM=5; start; wallet
  echo "- one tap on Approve"; ask; approve; sleep 6; said
  echo "- taps 100, 400 and 650 ms after its floor began, and one after 2500"; clear_; do_ floor "100 400 650 2500"; ask connect "cairn.requestPermissions()"; sleep 5; lines "tap|approve (on|off)"
  echo "- Back"; ask; sh_ input keyevent BACK; sleep 2; said; top
  echo "- left, and opened by its icon; then a tap"; ask; sh_ input keyevent HOME; sleep 2; icon; sleep 5; top; approve; sleep 6; said
  echo "- left just before the page asks, and opened by its icon; then a tap"; clear_; do_ site "https://site-a.test/"; sleep 3; do_ js "setTimeout(() => ask('signIn', cairn.signInWithCsd({nonce:'abcdefgh1234',newKey:true})), 300); 1"; sh_ input keyevent HOME; sleep 5; said; icon; sleep 5; top; approve; sleep 6; said
  echo "- a link opened from elsewhere; then a tap"; ask; quiet sh_ "am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d web+csd:alice $P"; sleep 5; top; approve; sleep 6; said
  echo "- the same where Android keeps no activity that is left"; sh_ settings put global always_finish_activities 1; ask; sh_ input keyevent HOME; sleep 3; icon; sleep 6; top; said; sh_ settings put global always_finish_activities 0; }
policy() { ITEM=6; start; for how in with parent without; do do_ policy $how; quiet until_ "MEASURE 6 $how violations"; done; lines "MEASURE 6 " 900; }
store() { ITEM=7; : "${EMU_PID:?} ${EMU_START:?}"; start
  cut_() { kill -9 "$(cat "$EMU_PID")"; sleep 2; timeout 20 adb kill-server < /dev/null; quiet $EMU_START; quiet timeout 420 adb wait-for-device < /dev/null; local end=$((SECONDS + 420)); until [ "$(sh_ getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] || [ $SECONDS -ge $end ]; do sleep 5; done; sleep 5; ready; start; }
  got() { clear_; do_ store "$1"; until_ "MEASURE 7 (get|plain) " | sed 's/.*MEASURE 7 //'; }
  put() { clear_; do_ store "$1"; quiet until_ "$2"; }
  for step in ${1:-begun written forced read_back renamed folder_forced}; do put "set k A" "set k A answered"; sh_ sync; put "set k B $step" "held at"; cut_; echo "cut at $step: $(got 'get k')"; done
  put "set k C" "set k C answered"; cut_; echo "cut right after the answer: $(got 'get k')"
  put "plain k P" "plain P written"; sh_ sync; put "plain k Q" "plain Q written"; cut_; echo "a plain write of Q over P, cut right after: $(got plainget)"
  clear_; do_ store "times 20"; quiet until_ "time 19"; lines "time [0-9]"; uptime; }
lock() { ITEM=8; start; wallet; do_ screens popup.html; sleep 2
  left() { do_ wallet; sleep 3; clear_; sh_ "$2"; sleep 4; echo "$1: $(lines 'onSt(op|art)' | awk '{print $1, $2, $NF}' | tr '\n' ' ') $(unlocked)"; }
  local I="monkey -p $P -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1" H="input keyevent HOME" OFF="svc power stayon false; input keyevent SLEEP" ON="input keyevent WAKEUP; sleep 1; wm dismiss-keyguard; sleep 2"
  sh_ settings put system screen_off_timeout 1800000; sh_ settings put global auto_time 0
  left "away 58.6 s" "$H; sleep 58.6; $I"; left "away 61 s" "$H; sleep 61; $I"; left "screen off for 20 s" "$OFF; sleep 20; $ON"; left "screen off for 65 s" "$OFF; sleep 65; $ON"
  left "away 65 s, the clock set back a day" "$H; sleep 5; date @$(($(date +%s) - 86400)) > /dev/null; sleep 60; $I"; sh_ "date @$(date +%s)" > /dev/null; sh_ settings put global auto_time 1; }
links() { ITEM=9; start; sh_ pm set-app-links --package $P 1 cairn-substrate.com
  for u in web+csd:alice "web+csd:alice/deeper?x=1" "https://cairn-substrate.com/app/trade?x=1" "https://cairn-substrate.com/trade" csd:0xabc; do clear_; sh_ "am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '$u'" 2>&1 | grep -E "Activity:|Error:" | sed "s#^#$u  #"; sleep 2; lines " link " | sed -E 's/.*(link .*)/  \1/'; done; }
backup() { ITEM=10; local T=com.android.localtransport/.LocalTransport was; was=$(sh_ bmgr list transports | grep '\*' | awk '{print $2}'); sh_ bmgr enable true; quiet sh_ bmgr transport $T
  held() { sh_ "find /data/data/$P -type f 2>/dev/null | wc -l"; }
  for kind in is_encrypted is_device_transfer; do sh_ settings put secure backup_local_transport_parameters "$kind=true"; quiet sh_ bmgr init $T; start; quiet wallet; sh_ input keyevent HOME; sleep 1 # a stopped app is refused whatever its rules
    echo "$kind: $(held) files; $(sh_ bmgr backupnow $P | grep "Package $P with result")"; quiet sh_ pm clear $P; quiet sh_ bmgr restore 1 $P; echo "  cleared and restored: $(held) files"; done
  sh_ settings delete secure backup_local_transport_parameters > /dev/null; quiet sh_ bmgr transport "$was"; }

[ $# -gt 0 ] || { sed -n 2,6p "$0"; exit 1; }
ready() { quiet adb root; adb wait-for-device; sh_ "input keyevent WAKEUP; wm dismiss-keyguard; svc power stayon true; settings put global hide_error_dialogs 1"; }
ready; quiet sh_ pm clear $P
for item in "$@"; do echo "== $item"; case $item in procs) procs_;; core|worker|sign|origins|windows|approval|policy|store|lock|links|backup) $item;; *) echo "no item $item"; exit 1;; esac; done
