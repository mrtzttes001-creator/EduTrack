# EduTrack Live Updates (GitHub-only)

EduTrack live web updates are hosted entirely on the existing GitHub Pages site. No Capgo account, API key, or external update service account is required.

## How it works

On every deployment to `main`, GitHub Actions:
1. Builds the public website using the normal GitHub Pages base path.
2. Builds a second Capacitor-compatible web bundle using relative asset paths.
3. Packages that mobile bundle as a versioned ZIP file under `/updates/`.
4. Publishes the ZIP and `updates/latest.json` alongside the website.
5. Points the manifest directly to the ZIP on GitHub Pages, avoiding GitHub Release redirects and secondary asset-host downloads. A backup copy is also retained as a GitHub Release asset.

The installed Android app checks:

`https://mrtzttes001-creator.github.io/EduTrack/updates/latest.json`

If the manifest version differs from the version embedded in the installed bundle, the app shows an Arabic update prompt. The Capgo Capacitor Updater plugin is used only as a local native ZIP installer; no Capgo cloud service is contacted.

## What can be updated live

React/HTML/CSS/JavaScript pages, web-only features, and web-layer bug fixes.

## What requires a new APK

Android permissions, native Java/Kotlin code, native Capacitor plugins, app identity, or native SDK changes.

## First installation

The first APK that includes the native updater plugin must be installed once. Older APKs cannot gain a native updater through a website update.

## Publishing

Push changes to `main`. The Pages workflow builds and publishes both the website and the mobile update bundle. No secrets need to be added to GitHub.
