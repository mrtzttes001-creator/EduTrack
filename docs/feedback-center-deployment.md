# EduTrack feedback center deployment

The feedback center runs through the existing Supabase Edge Function `feedback` and the existing Supabase Free project. It does **not** use Firebase Cloud Functions.

## Production configuration

The GitHub Pages build requires these GitHub Actions **Variables** (not Secrets):

- `VITE_SUPABASE_URL`: the URL of the EduTrack Supabase project.
- `VITE_SUPABASE_ANON_KEY`: the Supabase publishable/anon key for that project.

The deploy workflow checks that both values are present before publishing. These are public client configuration values. Never put a Supabase `service_role` key in GitHub Variables or browser code.

The existing `feedback` Edge Function validates the Firebase ID token itself, including the Firebase project issuer, audience, signature and verified-email claim. Its Supabase gateway setting `verify_jwt=false` is intentional: the app's identity token is issued by Firebase Auth, not Supabase Auth. The function uses its server-side Supabase key to write the protected `feedback_reports` table. The table remains protected by row-level security; clients do not receive direct table read access.

## Deployment

The `feedback` Edge Function is already deployed and active in the connected Supabase Free project. The website release workflow only builds and publishes the client. When the Edge Function code itself changes, deploy it to the same Supabase project using the connected Supabase deployment workflow/tool.

## Firebase Spark compatibility

Firebase is retained for Authentication, Firestore, Storage and their security rules. The repository no longer configures, builds or deploys Firebase Cloud Functions. The unused callable Functions implementation was removed because it was not called by the current client; the student-feedback interface now uses Supabase exclusively and does not silently fall back to a billable Firebase callable.

This allows the feedback center to continue working without upgrading the Firebase project to Blaze. Supabase Free has usage limits; monitor the project quota, and do not add paid add-ons or upgrade plans without explicit approval.

## Student feedback flow

1. The signed-in user submits the form.
2. The client obtains a current Firebase ID token.
3. The client sends the request to Supabase Edge Function `feedback`.
4. The Edge Function verifies the Firebase token and verified-email claim.
5. The function enforces the per-user daily limit and writes the report through its server-side key.
6. Only the manager identity can list reports or change report status.

The manager panel and student form remain in their existing EduTrack sections. No Firebase Cloud Functions deployment is required.
