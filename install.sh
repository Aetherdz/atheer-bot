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
DIM="\033[38;2;148;163;184m"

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

step() {
  printf "${C2}${B}[%s]${R} ${B}%s${R}\n" "$1" "$2"
}

ok() {
  printf "    ${GRN}${B}✓${R} ${DIM}%s${R}\n" "$1"
}

# 1. Ensure Node.js & unzip/curl
if [ -n "$PREFIX" ] && command -v pkg >/dev/null 2>&1; then
  step "1/3" "تهيئة Termux وتثبيت Node.js و unzip..."
  pkg update -y >/dev/null 2>&1 || true
  pkg install -y nodejs-lts unzip curl git >/dev/null 2>&1
  ok "Node $(node -v 2>/dev/null || echo 'ready') جاهز"
else
  step "1/3" "التحقق من Node.js..."
  if ! command -v node >/dev/null 2>&1; then
    printf "    ${RED}✗ Node.js (>=20) غير مثبت. قم بتثبيته أولاً.${R}\n"
    exit 1
  fi
  ok "Node $(node -v) جاهز"
fi

# 2. Download pre-installed ready bundle (skips slow npm install!)
USE_READY=0
if command -v unzip >/dev/null 2>&1 && command -v curl >/dev/null 2>&1; then
  step "2/3" "تحميل النسخة الجاهزة بالمكتبات (بدون انتظار npm install)..."
  TMP_ZIP="/tmp/atheer-ready-$$.zip"
  if [ -n "$PREFIX" ] && [ -d "$PREFIX/tmp" ]; then
    TMP_ZIP="$PREFIX/tmp/atheer-ready-$$.zip"
  fi
  if curl -fL --progress-bar "$READY_ZIP_URL" -o "$TMP_ZIP"; then
    # Preserve existing session folder if updating in-place
    if [ -d "$TARGET_DIR/ملف_الاتصال" ]; then
      mv "$TARGET_DIR/ملف_الاتصال" "/tmp/atheer_sess_bak_$$" 2>/dev/null || true
    fi
    rm -rf "$TARGET_DIR"
    unzip -q -o "$TMP_ZIP"
    rm -f "$TMP_ZIP"
    if [ -d "/tmp/atheer_sess_bak_$$" ]; then
      mv "/tmp/atheer_sess_bak_$$" "$TARGET_DIR/ملف_الاتصال" 2>/dev/null || true
    fi
    USE_READY=1
    ok "تم فك الضغط — جميع المكتبات جاهزة مسبقاً!"
  else
    rm -f "$TMP_ZIP"
  fi
fi

# Fallback to git clone + npm install if ready zip unavailable
if [ "$USE_READY" -eq 0 ]; then
  step "2/3" "تحميل الملفات وتثبيت المكتبات..."
  if [ -d "$TARGET_DIR/.git" ]; then
    cd "$TARGET_DIR" && git pull --ff-only >/dev/null 2>&1 || true
  else
    git clone --depth 1 "$REPO_URL" "$TARGET_DIR" >/dev/null 2>&1
    cd "$TARGET_DIR"
  fi
  npm install --omit=dev --no-audit --no-fund --loglevel=error
  ok "تم تثبيت جميع المكتبات بنجاح"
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
