#!/usr/bin/env bash
set -e

REPO_URL="https://github.com/Aetherdz/atheer-bot.git"
TARGET_DIR="atheer-bot"

echo ""
echo "╭────────────────────────────────────────────────────────╮"
echo "│          ATHEER BOT v2.0 — ONE-LINE INSTALLER          │"
echo "╰────────────────────────────────────────────────────────╯"
echo ""

# Detect Termux vs Linux
if [ -n "$PREFIX" ] && command -v pkg >/dev/null 2>&1; then
  echo "[1/4] Termux detected — installing Node.js & Git..."
  pkg update -y >/dev/null 2>&1 || true
  pkg install -y nodejs-lts git
else
  echo "[1/4] Checking Node.js & Git..."
  if ! command -v git >/dev/null 2>&1; then
    echo "Error: git is required. Install git and retry."
    exit 1
  fi
  if ! command -v node >/dev/null 2>&1; then
    echo "Error: Node.js (>=20) is required. Install Node.js and retry."
    exit 1
  fi
fi

if [ -d "$TARGET_DIR/.git" ]; then
  echo "[2/4] Updating existing $TARGET_DIR..."
  cd "$TARGET_DIR"
  git pull --ff-only || true
else
  echo "[2/4] Cloning Atheer Bot..."
  git clone --depth 1 "$REPO_URL" "$TARGET_DIR"
  cd "$TARGET_DIR"
fi

echo "[3/4] Installing dependencies (6 lightweight packages)..."
npm install --omit=dev --no-audit --no-fund

echo "[4/4] Ready!"
echo ""
echo "Next steps:"
echo "  cd $TARGET_DIR"
echo "  npm run setup   # إعداد رقمك وثيمك في 15 ثانية"
echo "  npm start       # تشغيل البوت"
echo ""
