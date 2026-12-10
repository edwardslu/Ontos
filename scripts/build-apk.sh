#!/usr/bin/env bash
# Quizzedlet Android Mobile (.apk) Build Script — Mainstream Compatible
set -euo pipefail

echo "Verifying Android SDK, NDK, Java 17/21+, Node 20.19 LTS+, and Rust Android targets..."
: "${ANDROID_HOME:?Set ANDROID_HOME to your Android SDK path}"
: "${NDK_HOME:?Set NDK_HOME to your Android NDK r25+ path}"

rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android

if [ -f "package-lock.json" ]; then
  npm ci || npm install
else
  npm install
fi

npm run build

# Initialize Android Gradle wrapper if first run
if [ ! -d "src-tauri/gen/android" ]; then
  npx --yes @tauri-apps/cli@^2 android init
fi

echo "Building universal release APK..."
npx --yes @tauri-apps/cli@^2 android build --apk

echo "APK generated under src-tauri/gen/android/app/build/outputs/apk/universal/release/"
