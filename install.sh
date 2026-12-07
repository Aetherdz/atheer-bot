#!/usr/bin/env bash
set -e

REPO_URL="https://github.com/Aetherdz/atheer-bot.git"
TARGET_DIR="atheer-bot"

# ANSI TrueColor / 256-color palette (Atheer Cyber)
R="\033[0m"
B="\033[1m"
C1="\033[38;2;0;245;212m"
C2="\033[38;2;0;229;255m"
C3="\033[38;2;0;187;249m"
C4="\033[38;2;78;168;222m"
C5="\033[38;2;123;97;255m"
C6="\033[38;2;155;93;229m"
GRN="\033[38;2;52;211;153m"
YLW="\033[38;2;251;191;36m"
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
printf "${C3}│${R}    ${B}ATHEER BOT v2.1  ·  AUTO INSTALLER  ·  READY${R}        ${C5}│${R}\n"
printf "${C6}╰────────────────────────────────────────────────────────╯${R}\n\n"

step() {
  printf "${C2}${B}[%s]${R} ${B}%s${R}\n" "$1" "$2"
}

ok() {
  printf "    ${GRN}${B}✓${R} ${DIM}%s${R}\n" "$1"
}

# 1. Check / Install Node.js & Git
if [ -n "$PREFIX" ] && command -v pkg >/dev/null 2>&1; then
  step "1/4" "تهيئة بيئة Termux وتثبيت Node.js و Git..."
  pkg update -y >/dev/null 2>&1 || true
  pkg install -y nodejs-lts git >/dev/null 2>&1
  ok "Node $(node -v 2>/dev/null || echo 'ready') · Git ready"
else
  step "1/4" "التحقق من Node.js و Git..."
  if ! command -v git >/dev/null 2>&1; then
    printf "    ${RED}✗ git غير مثبت. قم بتثبيته أولاً.${R}\n"
    exit 1
  fi
  if ! command -v node >/dev/null 2>&1; then
    printf "    ${RED}✗ Node.js (>=20) غير مثبت. قم بتثبيته أولاً.${R}\n"
    exit 1
  fi
  ok "Node $(node -v) · Git $(git --version | awk '{print $3}')"
fi

# 2. Clone or update repo
if [ -d "$TARGET_DIR/.git" ]; then
  step "2/4" "تحديث ملفات بوت أثير..."
  cd "$TARGET_DIR"
  git pull --ff-only >/dev/null 2>&1 || true
  ok "تم تحديث المستودع إلى آخر إصدار"
else
  step "2/4" "تحميل بوت أثير من GitHub..."
  git clone --depth 1 "$REPO_URL" "$TARGET_DIR" >/dev/null 2>&1
  cd "$TARGET_DIR"
  ok "تم تحميل جميع ملفات المشروع"
fi

# 3. Install dependencies cleanly
step "3/4" "تثبيت المكتبات الأساسية (6 مكتبات خفيفة فقط)..."
npm install --omit=dev --no-audit --no-fund --loglevel=error
ok "تم تثبيت وتجهيز جميع المكتبات بنجاح"

# 4. Final ready banner
step "4/4" "البوت جاهز تماماً للتشغيل!"
printf "\n"
printf "${GRN}╭────────────────────────────────────────────────────────╮${R}\n"
printf "${GRN}│${R}  ${B}كل شيء جاهز! شغّل البوت مباشرة بهذا الأمر:${R}             ${GRN}│${R}\n"
printf "${GRN}│${R}                                                        ${GRN}│${R}\n"
printf "${GRN}│${R}    ${C1}${B}cd %s && node .${R}                              ${GRN}│${R}\n" "$TARGET_DIR"
printf "${GRN}│${R}                                                        ${GRN}│${R}\n"
printf "${GRN}│${R}  ${DIM}عند التشغيل سيطلب منك رقمك ثم كود الربط (8 أرقام).${R}     ${GRN}│${R}\n"
printf "${GRN}╰────────────────────────────────────────────────────────╯${R}\n\n"
