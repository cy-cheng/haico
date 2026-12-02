# Build the phone apps (Android and iPhone)

This builds Waymark for phones that talk to the hosted server. The builds run on Expo's cloud (EAS Build), so Android Studio and Xcode are not needed, and a Mac is not needed for iPhone either. The `preview` profile in `eas.json` makes a signed Android APK and an ad hoc iPhone build. Both use the ID `org.waymark.trip` and keep **Connect to test server** under Manage (`EXPO_PUBLIC_ALLOW_TEST_SESSION=1`).

The hosted server is `https://52-65-81-10.sslip.io` for now (AWS Lightsail, see `../../deploy/README.md`). It will move to `https://waymark.csie.org` once that DNS record is published. The server address is built into the app, and so is the domain whose https links open the app. **After the move, build both apps again** with the new address. Old builds keep working because the old address forwards to the new one, but their https trip links open the browser instead of the app.

All commands run in `milestone3/apps/mobile`.

## 1. One-time setup

1. Make an Expo account at https://expo.dev/signup if the team does not have one. Add teammates to the same Expo account or organization so they can start builds.
2. Sign in and link this app to an Expo project. `init` writes `extra.eas.projectId` (and `owner`) into `app.json`; commit that change.
   ```sh
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```
3. Save the server address in the EAS `preview` environment. A cloud build does not read your shell or `.env`, only these variables. They are public, so plain text is fine.
   ```sh
   npx eas-cli@latest env:create --name EXPO_PUBLIC_API_URL --value https://52-65-81-10.sslip.io --environment preview --visibility plaintext
   npx eas-cli@latest env:create --name EXPO_PUBLIC_WAYMARK_URL --value https://52-65-81-10.sslip.io --environment preview --visibility plaintext
   ```
   Newer eas-cli versions call the command `env:set`. Use `--help` to see what yours supports. To change a value later (for example, to `https://waymark.csie.org`), use `env:update` or delete and create it again. Then check it with `npx eas-cli@latest env:list --environment preview`.
4. Check what a build will contain:
   ```sh
   EXPO_PUBLIC_WAYMARK_URL=https://52-65-81-10.sslip.io npx expo config --json | grep -oE 'applinks:[^"]+|"host":"[^"]+"'
   ```
   It should print `applinks:52-65-81-10.sslip.io` (iOS) and `"host":"52-65-81-10.sslip.io"` (Android).

## 2. Android

1. Start the build:
   ```sh
   npx eas-cli@latest build --platform android --profile preview
   ```
   On the first build, answer **Yes** to "Generate a new Android Keystore?". EAS keeps the keystore, and every later build is signed with it. Use the same Expo project for all builds; otherwise the next APK cannot install over the old one.
2. When the build finishes, the terminal prints a build page link and a QR code. On the phone, open the link, download the APK and tap it. Allow "Install unknown apps" for the browser if Android asks. Send the same link to testers.
3. Make https trip links open the app (only needed once per keystore). Get the keystore's SHA-256 fingerprint:
   ```sh
   npx eas-cli@latest credentials --platform android
   ```
   Choose the `preview` profile, then **Keystore**. Copy the `SHA256 Fingerprint` (`AA:BB:…`). Put it on the server, together with the build page link as the download link shown on trip pages:
   ```sh
   ssh -i ~/.ssh/waymark_lightsail ubuntu@52.65.81.10
   cd /opt/waymark
   nano .env      # add or edit:
                  # WAYMARK_ANDROID_SHA256_FINGERPRINTS=AA:BB:...
                  # WAYMARK_ANDROID_INSTALL_URL=https://expo.dev/accounts/.../builds/...
   docker compose up -d
   ```
   Check it with `curl https://52-65-81-10.sslip.io/.well-known/assetlinks.json`. The fingerprint must be there, with no `REPLACE_WITH` placeholder. Android checks this file when the app is installed. If the app was installed before the file was right, reinstall it.

## 3. iPhone

An iPhone build that installs outside the App Store needs a paid **Apple Developer Program** membership (US$99 a year), on an Apple account that is a member of the team. A free Apple account cannot make an ad hoc build. It also cannot use associated domains (https links opening the app).

1. Register each tester's iPhone. Run this, choose **Website**, and send the link (or QR code) to the tester. They open it in Safari on the iPhone and install the profile it offers.
   ```sh
   npx eas-cli@latest device:create
   ```
2. Start the build. Sign in to Apple when asked, and let EAS create the certificate and the ad hoc provisioning profile. Select all registered iPhones when it lists devices.
   ```sh
   npx eas-cli@latest build --platform ios --profile preview
   ```
3. Open the build page link on a registered iPhone and tap **Install**. On iOS 16 or later, turn on **Settings → Privacy & Security → Developer Mode** (the phone restarts) before the app will open.
4. Make https trip links open the app (once). Get the 10-character Team ID from https://developer.apple.com/account → **Membership details**. Add it on the server the same way as the Android fingerprint:
   ```sh
   # in /opt/waymark/.env on the instance:
   APPLE_TEAM_ID=ABCDE12345
   WAYMARK_IOS_INSTALL_URL=https://expo.dev/accounts/.../builds/...
   # then: docker compose up -d
   ```
   Check it with `curl https://52-65-81-10.sslip.io/.well-known/apple-app-site-association`: `appIDs` must read `ABCDE12345.org.waymark.trip`. iOS reads this file when the app is installed, through Apple's cache, so reinstall the app after the first change.
5. **A new tester's iPhone:** register it with step 1, run `npx eas-cli@latest build --platform ios --profile preview` again, and choose to update the provisioning profile so it includes the new device. Ad hoc builds only install on the devices they were signed for.

## 4. After it is installed

- Open the app and tap **Sign in with Discord**. The browser goes to Discord and comes back to the app signed in. If the app shows the offline demo instead of a sign-in page, the build was made without `EXPO_PUBLIC_API_URL`/`EXPO_PUBLIC_WAYMARK_URL` (step 1.3).
- Tap a trip link such as `https://52-65-81-10.sslip.io/trips/<id>` in Discord or Notes. It should open the app. If it opens the browser, check the `/.well-known/` file for that platform and reinstall.
- Rebuild only when the app's code or the server address changes. Changes made only on the server need no new build.

## Moving to waymark.csie.org

Once the server runs on `https://waymark.csie.org` (see `../../deploy/README.md`, "Switching to waymark.csie.org"):

1. Set both `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WAYMARK_URL` in the EAS `preview` environment to `https://waymark.csie.org` (step 1.3).
2. Build both apps again (sections 2 and 3) and send testers the new build links. Update `WAYMARK_ANDROID_INSTALL_URL` and `WAYMARK_IOS_INSTALL_URL` on the server.
3. The keystore, the Team ID and the registered iPhones stay the same, so the `/.well-known/` settings need no change.
