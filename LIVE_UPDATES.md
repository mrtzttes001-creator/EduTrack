# EduTrack Live Updates

EduTrack uses Capgo Live Updates to deliver compatible web-layer changes to installed Android apps without asking users to reinstall the APK.

## What is updated without a new APK

- React pages and components in `src/`
- HTML, CSS, JavaScript and web assets
- Web-only bug fixes and features

## What still requires a new APK

- Adding, removing or changing native Capacitor plugins
- Android permissions, native code, Gradle configuration or app identity
- Changes to native SDKs or other Android shell behavior

The live updater is native code, so the first APK containing the updater must be installed once. APKs already installed before this integration cannot gain native update capability from a website-only change.

## One-time Capgo configuration

1. Create a Capgo account and register an app with this exact application ID: `com.mohammedaziz.edutrack`.
2. Create or use the channel named `production`.
3. Generate a Capgo API key.
4. In this GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret**.
5. Set the secret name to `CAPGO_TOKEN` and paste the API key as its value. Do not put the key in source files or commit it.
6. Open **Actions → Publish EduTrack Live Updates → Run workflow** once to publish the current web bundle.

## Normal publishing process

After the secret is configured, pushes to `main` that change `src/**`, `index.html`, `public/**` or `vite.config.ts` automatically build and publish a new bundle to the `production` channel.

The installed app checks for updates on launch and when it returns to the foreground. It displays an Arabic update notice; the user can apply the bundle from inside the app. The updater verifies the downloaded bundle and retains rollback protection.

The Android APK workflow is now limited to native-shell/dependency changes, manual runs, and the listed Android workflow/configuration paths.

## Important operational notes

- The first APK containing `@capgo/capacitor-updater` must be built and installed once.
- The current Android APK workflow creates a debug APK. For an installed release APK, future native APK replacements must be signed with the same signing key as the installed app.
- A failed network check does not block normal app use; the last installed bundle remains available.
- Do not upload API keys, signing credentials, or private configuration into the repository.
