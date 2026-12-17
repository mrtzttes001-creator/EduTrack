# Supabase feedback migration

This migration moves only student feedback reports. Firebase Authentication remains the identity provider, and the rest of EduTrack continues using Firebase.

## Security model

- The browser sends the signed-in Firebase ID token to the `feedback` Edge Function.
- The Edge Function verifies the token signature against Google's Firebase Secure Token public keys, checks the EduTrack Firebase project audience/issuer, and requires `email_verified=true`.
- Only the verified manager email configured in the function can list reports or change their status.
- The Supabase service-role key is used only inside the Edge Function. It must never be added to Vite variables, browser code, or a public repository.
- Browser CORS is restricted to the EduTrack GitHub Pages origin and the local Capacitor origins used by the Android/WebView and development builds; responses are marked `no-store`.
- Daily quotas use an internal transactionally updated counter table with restrictive deny policies and no API-role grants; the database trigger enforces the limit under concurrent requests.
- The feedback endpoint rejects non-object or oversized JSON bodies (8 KiB maximum) and limits each verified Firebase UID to 10 submissions per UTC day. The Firebase callable fallback applies the same daily quota transactionally.
- Row Level Security is enabled on `feedback_reports`, and direct browser access is revoked. All access goes through the authenticated Edge Function.

## Provision the Supabase project

1. Create a Supabase project and keep its database password private.
2. Open **SQL Editor** and run the complete file `migrations/202612130001_feedback_reports.sql`.
3. Deploy the Edge Function named `feedback` from `functions/feedback/index.ts`. The function must be deployed with JWT verification disabled because it validates Firebase ID tokens itself:
   `supabase functions deploy feedback --project-ref YOUR_PROJECT_REF --no-verify-jwt`
4. In **Edge Functions → Secrets**, add `SUPABASE_SERVICE_ROLE_KEY` using the project's service-role key. Do not share this key in chat or put it in GitHub Variables.
5. In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables** and add:
   - `VITE_SUPABASE_URL`: the Supabase project URL.
   - `VITE_SUPABASE_ANON_KEY`: the project's publishable/anon key (safe for browser use when RLS is configured).
6. Re-run the GitHub Pages deployment workflow so the web bundle receives those two public configuration values.

The normal website and Android release workflows read these two values from GitHub Actions Variables. If they are absent, the feedback interface intentionally continues using its existing Firebase path.

## Cutover and verification

1. Submit a test report from a verified student account.
2. Confirm the row appears in Supabase Table Editor → `feedback_reports`.
3. Sign in with the verified manager account and confirm the report list loads and its status can be changed.
4. Test with a non-manager account: listing and updating must return a manager-only error.
5. Only after those checks pass should new submissions be considered cut over. Existing historical reports remain in Firestore and are not deleted or copied by this migration.

## Rollback

Remove the two GitHub Actions Variables and redeploy the Pages workflow. The client automatically returns to the existing Firebase callable function and Firestore admin listener. The Supabase table and Edge Function can remain in place during rollback; do not delete historical data.
