#!/usr/bin/env bash
set -e

REPO_URL="https://github.com/Aetherdz/atheer-bot.git"
READY_ZIP_FALLBACK="https://github.com/Aetherdz/atheer-bot/releases/download/v2.4.14/atheer-bot-v2.4.14-ready.zip"
READY_ZIP_URL="$READY_ZIP_FALLBACK"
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

# Resolve latest release tag via web redirect (zero api.github.com 403 rate limit on shared VPS IPs).
if command -v curl >/dev/null 2>&1; then
  LATEST_TAG=$(curl -fsSLI -o /dev/null --max-time 8 -w '%{url_effective}' \
    "https://github.com/Aetherdz/atheer-bot/releases/latest" 2>/dev/null \
    | sed -nE 's|.*/releases/tag/(v[0-9.]+).*|\1|p')
  if [ -n "$LATEST_TAG" ]; then
    READY_ZIP_URL="https://github.com/Aetherdz/atheer-bot/releases/download/${LATEST_TAG}/atheer-bot-${LATEST_TAG}-ready.zip"
  fi
fi

# Auto-detect terminal width (Termux portrait ~38-45 cols vs Linux >= 60 cols)
COLS=$(tput cols 2>/dev/null || echo "${COLUMNS:-42}")
case "$COLS" in ''|*[!0-9]*) COLS=42 ;; esac

clear 2>/dev/null || true
printf "\n"

if [ "$COLS" -ge 60 ]; then
  # Wide Desktop / Linux Banner (58 cols)
  printf "${C2}╭────────────────────────────────────────────────────────╮${R}\n"
  printf "${C3}│${R}   ${C1}${B}  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗ ${R}   ${C5}│${R}\n"
  printf "${C3}│${R}   ${C2}${B} ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗${R}   ${C5}│${R}\n"
  printf "${C3}│${R}   ${C3}${B} ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝${R}   ${C5}│${R}\n"
  printf "${C3}│${R}   ${C4}${B} ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗${R}   ${C5}│${R}\n"
  printf "${C3}│${R}   ${C5}${B} ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║${R}   ${C5}│${R}\n"
  printf "${C3}│${R}   ${C6}${B} ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝${R}   ${C5}│${R}\n"
  printf "${C4}├────────────────────────────────────────────────────────┤${R}\n"
  printf "${C3}│${R}       ${B}ATHEER BOT  ·  PRE-PACKAGED READY INSTALLER${R}      ${C5}│${R}\n"
  printf "${C6}╰────────────────────────────────────────────────────────╯${R}\n\n"
else
  # Compact Termux Portrait Banner (34 cols — fits without zooming!)
  printf "${C2}╭────────────────────────────────╮${R}\n"
  printf "${C3}│${R}   ${C1}${B}▄▀█ ▀█▀ █░█ █▀▀ █▀▀ █▀█${R}      ${C5}│${R}\n"
  printf "${C3}│${R}   ${C4}${B}█▀█ ░█░ █▀█ ██▄ ██▄ █▀▄${R}      ${C5}│${R}\n"
  printf "${C4}├────────────────────────────────┤${R}\n"
  printf "${C3}│${R}   ${B}ATHEER BOT · READY SETUP${R}     ${C5}│${R}\n"
  printf "${C6}╰────────────────────────────────╯${R}\n\n"
fi

# 12-slot ATHEER progress bar: ▰▰▰▱▱▱▱▱▱▱▱▱ 28% (fits 34 cols cleanly)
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
  printf "\r ${C2}${B}%s${DIM}%s${R} ${C1}${B}%3d%%${R} ${TXT}%s${R}\033[K" "$f_str" "$e_str" "$pct" "$label"
}

step() {
  printf "${C2}${B}[%s]${R} ${B}%s${R}\n" "$1" "$2"
}

# 1. Ensure Node.js & unzip/curl
if [ -n "$PREFIX" ] && command -v pkg >/dev/null 2>&1; then
  step "1/3" "Preparing Termux (Node + unzip)"
  draw_bar 20 "Updating..."
  pkg update -y >/dev/null 2>&1 || true
  draw_bar 55 "Installing..."
  pkg install -y nodejs-lts unzip curl git >/dev/null 2>&1
  draw_bar 100 "Ready!"
  printf "\n"
else
  step "1/3" "Checking Node.js"
  if ! command -v node >/dev/null 2>&1; then
    printf " ${RED}✗ Node.js (>=20) required.${R}\n"
    exit 1
  fi
  draw_bar 100 "Node $(node -v)"
  printf "\n"
fi

# 2. Download pre-packaged ready ZIP (no npm install wait!)
USE_READY=0
if command -v unzip >/dev/null 2>&1 && command -v curl >/dev/null 2>&1; then
  step "2/3" "Downloading Ready Bundle"
  TMP_ZIP="/tmp/atheer-ready-$$.zip"
  if [ -n "$PREFIX" ] && [ -d "$PREFIX/tmp" ]; then
    TMP_ZIP="$PREFIX/tmp/atheer-ready-$$.zip"
  fi

  TOTAL_BYTES=$(curl -fsSLI "$READY_ZIP_URL" 2>/dev/null | tr -d '\r' | awk 'tolower($1)=="content-length:" {val=$2} END {print val+0}')
  [ -z "$TOTAL_BYTES" ] || [ "$TOTAL_BYTES" -lt 100000 ] && TOTAL_BYTES=31730000

  curl -fLs "$READY_ZIP_URL" -o "$TMP_ZIP" &
  CURL_PID=$!

  draw_bar 5 "Downloading..."
  while kill -0 "$CURL_PID" 2>/dev/null; do
    if [ -f "$TMP_ZIP" ]; then
      CUR_BYTES=$(wc -c < "$TMP_ZIP" 2>/dev/null || echo 0)
      PCT=$(( CUR_BYTES * 95 / TOTAL_BYTES ))
      [ "$PCT" -lt 5 ] && PCT=5
      [ "$PCT" -gt 95 ] && PCT=95
      draw_bar "$PCT" "Downloading..."
    fi
    sleep 0.25
  done

  if wait "$CURL_PID"; then
    draw_bar 100 "Downloaded!"
    printf "\n"

    draw_bar 50 "Extracting..."
    if [ -d "$TARGET_DIR/ملف_الاتصال" ]; then
      mv "$TARGET_DIR/ملف_الاتصال" "/tmp/atheer_sess_bak_$$" 2>/dev/null || true
    fi
    rm -rf "$TARGET_DIR"
    unzip -q -o "$TMP_ZIP"
    rm -f "$TMP_ZIP"
    if [ -d "/tmp/atheer_sess_bak_$$" ]; then
      mv "/tmp/atheer_sess_bak_$$" "$TARGET_DIR/ملف_الاتصال" 2>/dev/null || true
    fi
    draw_bar 100 "Modules Ready!"
    printf "\n"
    USE_READY=1
  else
    printf "\n"
    rm -f "$TMP_ZIP"
  fi
fi

# Fallback to git clone + npm install
if [ "$USE_READY" -eq 0 ]; then
  step "2/3" "Cloning & Installing"
  draw_bar 28 "Cloning..."
  if [ -d "$TARGET_DIR/.git" ]; then
    cd "$TARGET_DIR" && git pull --ff-only >/dev/null 2>&1 || true
  else
    git clone --depth 1 "$REPO_URL" "$TARGET_DIR" >/dev/null 2>&1
    cd "$TARGET_DIR"
  fi
  draw_bar 65 "npm install..."
  npm install --omit=dev --no-audit --no-fund --loglevel=error
  draw_bar 100 "Installed!"
  printf "\n"
fi

# 3. Ready Box (responsive width)
step "3/3" "All Done!"
printf "\n"
if [ "$COLS" -ge 60 ]; then
  printf "${GRN}╭────────────────────────────────────────────────────────╮${R}\n"
  printf "${GRN}│${R}  ${B}Run Atheer Bot now:${R}                                   ${GRN}│${R}\n"
  printf "${GRN}│${R}    ${C1}${B}cd %s && node .${R}                              ${GRN}│${R}\n" "$TARGET_DIR"
  printf "${GRN}╰────────────────────────────────────────────────────────╯${R}\n\n"
else
  printf "${GRN}╭────────────────────────────────╮${R}\n"
  printf "${GRN}│${R}  ${B}Start Atheer Bot:${R}             ${GRN}│${R}\n"
  printf "${GRN}│${R}  ${C1}${B}cd %s && node .${R}       ${GRN}│${R}\n" "$TARGET_DIR"
  printf "${GRN}╰────────────────────────────────╯${R}\n\n"
fi
