# Courtside Android scorekeeper

Open this directory as a project in Android Studio. Install Android SDK Platform 35 and the Android SDK Build Tools using SDK Manager. Build with a JDK 17+ Gradle runtime.

On Windows run `gradlew.bat :app:assembleDebug`. On macOS or Linux run `sh gradlew :app:assembleDebug`. Install `app/build/outputs/apk/debug/app-debug.apk` on an Android 8.0+ device or run the app from Android Studio.

Start the Go service first. On the standard Android emulator the default server URL, `http://10.0.2.2:8080`, reaches port 8080 on the host. For a physical device enter the reachable server origin. Debug builds support HTTP for local testing. Use a server with HTTPS for a release build.

Enter team names and create the game while online. Open the spectator dashboard using the game ID shown on the scorer. Disconnect the device, add baskets, then close and reopen the app. The score and pending count are saved to app-private storage after each tap. Reconnect with the app open. It retries every five seconds until the server acknowledges all queued baskets. Retries use the same event ID, including after a process restart. Leaving a game requires an empty queue and forfeits the device's scoring key.

End or reopen a game in the web scorer. When the game is final, Android displays the confirmed totals and disables scoring. Unsynced baskets stay on the device until the game reopens.

For distribution, configure your own signing key through **Build → Generate Signed App Bundle or APK** in Android Studio. The repository does not include signing keys.
