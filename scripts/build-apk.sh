#!/usr/bin/env bash
# Quizzedlet Android Mobile (.apk) Build Script — December 2026 Standards
set -euo pipefail

echo "Verifying Android SDK, NDK, Java 21, and Rust Android targets..."
: "${ANDROID_HOME:?Set ANDROID_HOME to your Android SDK path}"
: "${NDK_HOME:?Set NDK_HOME to your Android NDK r27+ path}"

rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android

npm ci
npm run build

# Initialize Android Gradle wrapper if first run
if [ ! -d "src-tauri/gen/android" ]; then
  npx @tauri-apps/cli@latest android init
fi

echo "Building universal release APK..."
npx @tauri-apps/cli@latest android build --apk

echo "APK generated under src-tauri/gen/android/app/build/outputs/apk/universal/release/"
