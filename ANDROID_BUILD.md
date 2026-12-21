# Sky Burner — Android Install & APK Build Guide

Sky Burner is ready for Android in two ways:

## Option 1: Direct Install on Android (Instant Fullscreen Landscape App)
1. Open the published Sky Burner URL in **Chrome on Android**.
2. Tap **INSTALL ANDROID APP** in the Main Menu (or Settings), or open Chrome's menu (`⋮`) and tap **Install app** / **Add to Home screen**.
3. Launch **Sky Burner** from your Android Home Screen — it opens in fullscreen landscape mode with offline audio caching.

## Option 2: Build a Native `.apk` File (Capacitor + Gradle)

### A. Automatic APK Build via GitHub Actions (No Android Studio needed)
1. Push this project to a GitHub repository.
2. Open the **Actions** tab -> select **Build Android APK** -> click **Run workflow**.
3. Once finished, download **SkyBurner-Android-APK** (`app-debug.apk`) from the workflow Artifacts section and install it on your Android device.

### B. Local Build with Android Studio / Gradle
Requires **Node.js 20+**, **JDK 21**, and **Android SDK**.

```bash
npm install --legacy-peer-deps
npm run build
npm install --no-save --legacy-peer-deps @capacitor/core@7 @capacitor/cli@7 @capacitor/android@7
npx cap add android
npx cap sync android
cd android
./gradlew assembleDebug
```

The generated APK will be at:
`android/app/build/outputs/apk/debug/app-debug.apk`
