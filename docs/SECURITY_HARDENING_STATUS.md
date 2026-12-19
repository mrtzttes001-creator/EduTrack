# EduTrack security hardening status

**Review date:** 2026-12-19  
**Scope:** GitHub repository, active Firebase Authentication and Firestore rules, and the Supabase project used by EduTrack.

This document distinguishes controls verified in the repository from controls that still require provider-side setup. A code change is not considered deployed or secure merely because it is committed.

## Controls verified

- Firestore rules use explicit per-collection access rules and a final deny-all rule. Sensitive student records are scoped to the authenticated UID; parent access is constrained by active links and scopes.
- Firebase Storage is not used: its access requires the Firebase Blaze plan. Student PDFs now use the private Supabase `student-library` bucket (50 MB per object, PDF MIME only). The bucket has no client-facing RLS policies; RLS is enabled on `storage.objects`. Signed upload/download URLs are minted only by `student-library-storage` after the Edge Function verifies the Firebase ID token and derives the object path from the token UID. The endpoint also applies a 300-operation daily limit per verified UID.
- The EduTrack Supabase project was identified by its feedback table and migrations (project ref `rrryzffoarcplzoczgqo`). Its `public.feedback_reports` table has RLS enabled, a deny-client-access policy, and no SELECT grant to `anon` or `authenticated`. The Supabase security advisor returned no findings for that project during this review.
- The Supabase feedback Edge Function intentionally has platform `verify_jwt=false` because clients authenticate with Firebase ID tokens, not Supabase Auth JWTs. The handler independently verifies the Firebase RS256 JWT issuer, audience, signature and verified-email claim; it also applies an origin allowlist, bounded request parsing, validation and a daily quota. Do not turn the Supabase gateway JWT check on without migrating the client authentication contract.
- The browser CSP now limits connection and frame destinations to the platform's Firebase, Supabase, GitHub update and authentication endpoints.
- GitHub Actions no longer runs `npm audit fix` during builds or deployments. Dependency auditing is a separate, non-mutating CI check for the web app.
- Android Debug builds remain available as CI test artifacts but are no longer published by the normal Android build workflow. The legacy public `android-latest` Debug assets are retired by the next main-branch Android workflow run when the old `app-debug.apk` marker is found. The manual Release workflow verifies the APK signature and rejects a debuggable package before publishing a versioned release.

## Controls that still require provider setup

### Firebase App Check

Firebase Cloud Functions were removed from the Spark deployment path because the client had only one callable usage (student feedback), now handled by the existing Supabase Edge Function. No Cloud Function is configured, built or deployed from this repository. Firebase App Check for Auth/Firestore remains a separate hardening task; it does not require enabling paid Cloud Functions. Register reCAPTCHA for web and Play Integrity for Android, initialize App Check in both clients, then test enforcement without enabling Blaze.

### Free-tier architecture

The connected Supabase organization is on the Free tier. The `feedback` and `student-library-storage` Edge Functions are active. Firebase remains on Spark for Authentication and Firestore only. Firebase Storage and Firebase Cloud Functions were removed from the deployment path because they require Blaze. Free-tier services have quota limits; no plan upgrade or billing enablement is included in this change.

### Signed OTA manifests

OTA bundles currently use SHA-256 integrity checks, but the checksum is fetched from the same manifest as the URL. This detects accidental corruption; it does not independently authenticate the publisher if the manifest itself is replaced.

A secure rollout requires an Ed25519 keypair: the private key must be stored only as a protected GitHub Actions secret, while the public key is pinned in every verifier (foreground web client, Android update manager and background runner). The publishing workflow must sign a canonical manifest payload; all clients must reject absent or invalid signatures. Do not switch clients to fail-closed verification until the private secret and all verifier paths are deployed together, otherwise legitimate updates may stop.

### Administrative roles

The manager identity is still bootstrapped through a verified, fixed email address in Firestore rules and the Supabase feedback function. The email is an identifier, not a password, but this arrangement is less maintainable than Firebase Custom Claims.

A safe migration requires:
1. A trusted one-time Admin SDK operation that assigns `role=admin` to the correct Firebase UID.
2. Refreshing the manager's ID token and verifying the claim in the backend.
3. Updating Firestore rules and the Supabase Edge Functions in a coordinated release.
4. Removing the legacy email fallback only after the claim has been confirmed in every service.

Do not change authorization rules to require a claim until the current manager account has successfully received it.

## Dependency lockfiles

The current repository does not contain a root `package-lock.json`. Therefore, switching the web workflow to `npm ci` immediately would fail. Automatic `npm audit fix` has been removed because it mutates the resolved dependency tree during CI. Commit the generated root lockfile before moving the web workflow to strict `npm ci` installs.

## Android signing continuity

The historical public Android asset was generated by `assembleDebug`, not by the signed Release workflow. A signed Release APK may not install over an already installed Debug-signed APK because Android requires matching signing certificates for in-place updates. The Release workflow now records the signing certificate fingerprint in `EduTrack.apk.signing.txt`; compare it with the installed app's signer before attempting an in-place upgrade. If the signer differs, back up any local-only data and plan a controlled reinstall.

## Operational rule

Never publish a change that enables a security control before its corresponding clients, keys, provider configuration, tests and rollback path are ready. For App Check, OTA signatures and Custom Claims, a coordinated deployment is required.
