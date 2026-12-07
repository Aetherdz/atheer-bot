#!/usr/bin/env bash
set -e

REPO_URL="https://github.com/Aetherdz/atheer-bot.git"
READY_ZIP_URL="https://github.com/Aetherdz/atheer-bot/releases/latest/download/atheer-bot-v2.1.0-ready.zip"
TARGET_DIR="atheer-bot"

R="\033[0m"
B="\033[1m"
C1="\033[38;2;0;245;212m"
C2="\033[38;2;0;229;255m"
C3="\033[38;2;0;187;249m"
C4="\033[38;2;78;168;222m"
C5="\033[38;2;123;97;255m"
C6="\033[38;2;155;93;229m"
GRN="\033[38;2;52;211;153m"
RED="\033[38;2;248;113;113m"
DIM="\033[38;2;100;116;139m"
TXT="\033[38;2;226;232;240m"

clear 2>/dev/null || true

printf "\n"
printf "${C2}╭────────────────────────────────────────────────────────╮${R}\n"
printf "${C3}│${R}   ${C1}${B}  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗ ${R}   ${C5}│${R}\n"
printf "${C3}│${R}   ${C2}${B} ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗${R}   ${C5}│${R}\n"
printf "${C3}│${R}   ${C3}${B} ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝${R}   ${C5}│${R}\n"
printf "${C3}│${R}   ${C4}${B} ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗${R}   ${C5}│${R}\n"
printf "${C3}│${R}   ${C5}${B} ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║${R}   ${C5}│${R}\n"
printf "${C3}│${R}   ${C6}${B} ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝${R}   ${C5}│${R}\n"
printf "${C4}├────────────────────────────────────────────────────────┤${R}\n"
printf "${C3}│${R}      ${B}ATHEER BOT  ·  PRE-PACKAGED READY INSTALLER${R}       ${C5}│${R}\n"
printf "${C6}╰────────────────────────────────────────────────────────╯${R}\n\n"

# شريط التحميل المعتمد لـ ATHEER: ▰▰▰▱▱▱▱▱▱▱▱▱ 28%
draw_bar() {
  local pct=$1
  local label="$2"
  local slots=12
  [ "$pct" -lt 0 ] && pct=0
  [ "$pct" -gt 100 ] && pct=100
  local filled=$(( (pct * slots + 50) / 100 ))
  [ "$filled" -gt "$slots" ] && filled=$slots
  local empty=$(( slots - filled ))
  local f_str="" e_str="" i=0
  while [ "$i" -lt "$filled" ]; do f_str="${f_str}▰"; i=$((i + 1)); done
  i=0
  while [ "$i" -lt "$empty" ]; do e_str="${e_str}▱"; i=$((i + 1)); done
  printf "\r    ${C2}${B}%s${DIM}%s${R} ${C1}${B}%3d%%${R}  ${TXT}%s${R}   " "$f_str" "$e_str" "$pct" "$label"
}

step() {
  printf "${C2}${B}[%s]${R} ${B}%s${R}\n" "$1" "$2"
}

ok() {
  printf "    ${GRN}${B}✓${R} ${TXT}%s${R}\n" "$1"
}

# 1. Ensure Node.js & unzip/curl
if [ -n "$PREFIX" ] && command -v pkg >/dev/null 2>&1; then
  step "1/3" "تهيئة Termux وتثبيت Node.js و unzip..."
  draw_bar 18 "جاري تجهيز الحزم..."
  pkg update -y >/dev/null 2>&1 || true
  draw_bar 55 "تثبيت Node.js و unzip..."
  pkg install -y nodejs-lts unzip curl git >/dev/null 2>&1
  draw_bar 100 "تم التجهيز!"
  printf "\n"
  ok "Node $(node -v 2>/dev/null || echo 'ready') جاهز"
else
  step "1/3" "التحقق من Node.js..."
  if ! command -v node >/dev/null 2>&1; then
    printf "    ${RED}✗ Node.js (>=20) غير مثبت. قم بتثبيته أولاً.${R}\n"
    exit 1
  fi
  draw_bar 100 "Node $(node -v) جاهز"
  printf "\n"
fi

# 2. Download pre-installed ready bundle with live ▰▰▰▱▱▱▱▱▱▱▱▱ bar
USE_READY=0
if command -v unzip >/dev/null 2>&1 && command -v curl >/dev/null 2>&1; then
  step "2/3" "تحميل النسخة الجاهزة بالمكتبات (بدون انتظار npm install)..."
  TMP_ZIP="/tmp/atheer-ready-$$.zip"
  if [ -n "$PREFIX" ] && [ -d "$PREFIX/tmp" ]; then
    TMP_ZIP="$PREFIX/tmp/atheer-ready-$$.zip"
  fi

  TOTAL_BYTES=$(curl -fsSLI "$READY_ZIP_URL" 2>/dev/null | tr -d '\r' | awk 'tolower($1)=="content-length:" {val=$2} END {print val+0}')
  [ -z "$TOTAL_BYTES" ] || [ "$TOTAL_BYTES" -lt 100000 ] && TOTAL_BYTES=31730000

  curl -fLs "$READY_ZIP_URL" -o "$TMP_ZIP" &
  CURL_PID=$!

  draw_bar 5 "جاري التحميل..."
  while kill -0 "$CURL_PID" 2>/dev/null; do
    if [ -f "$TMP_ZIP" ]; then
      CUR_BYTES=$(wc -c < "$TMP_ZIP" 2>/dev/null || echo 0)
      PCT=$(( CUR_BYTES * 95 / TOTAL_BYTES ))
      [ "$PCT" -lt 5 ] && PCT=5
      [ "$PCT" -gt 95 ] && PCT=95
      draw_bar "$PCT" "جاري التحميل..."
    fi
    sleep 0.25
  done

  if wait "$CURL_PID"; then
    draw_bar 100 "تم التحميل بنجاح!"
    printf "\n"

    draw_bar 45 "جاري فك الضغط وتجهيز المكتبات..."
    if [ -d "$TARGET_DIR/ملف_الاتصال" ]; then
      mv "$TARGET_DIR/ملف_الاتصال" "/tmp/atheer_sess_bak_$$" 2>/dev/null || true
    fi
    rm -rf "$TARGET_DIR"
    unzip -q -o "$TMP_ZIP"
    rm -f "$TMP_ZIP"
    if [ -d "/tmp/atheer_sess_bak_$$" ]; then
      mv "/tmp/atheer_sess_bak_$$" "$TARGET_DIR/ملف_الاتصال" 2>/dev/null || true
    fi
    draw_bar 100 "المكتبات جاهزة مسبقاً!"
    printf "\n"
    USE_READY=1
  else
    printf "\n"
    rm -f "$TMP_ZIP"
  fi
fi

# Fallback to git clone + npm install if ready zip unavailable
if [ "$USE_READY" -eq 0 ]; then
  step "2/3" "تحميل الملفات وتثبيت المكتبات..."
  draw_bar 28 "تحميل ملفات أثير..."
  if [ -d "$TARGET_DIR/.git" ]; then
    cd "$TARGET_DIR" && git pull --ff-only >/dev/null 2>&1 || true
  else
    git clone --depth 1 "$REPO_URL" "$TARGET_DIR" >/dev/null 2>&1
    cd "$TARGET_DIR"
  fi
  draw_bar 65 "تثبيت المكتبات..."
  npm install --omit=dev --no-audit --no-fund --loglevel=error
  draw_bar 100 "تم التثبيت بنجاح!"
  printf "\n"
fi

# 3. Done!
step "3/3" "كل شيء جاهز للتشغيل الآن!"
printf "\n"
printf "${GRN}╭────────────────────────────────────────────────────────╮${R}\n"
printf "${GRN}│${R}  ${B}شغّل بوت أثير مباشرة بهذا الأمر:${R}                      ${GRN}│${R}\n"
printf "${GRN}│${R}                                                        ${GRN}│${R}\n"
printf "${GRN}│${R}    ${C1}${B}cd %s && node .${R}                              ${GRN}│${R}\n" "$TARGET_DIR"
printf "${GRN}│${R}                                                        ${GRN}│${R}\n"
printf "${GRN}│${R}  ${DIM}سيطلب منك رقمك ثم كود من 8 أرقام/أحرف لربط واتساب.${R}   ${GRN}│${R}\n"
printf "${GRN}╰────────────────────────────────────────────────────────╯${R}\n\n"
