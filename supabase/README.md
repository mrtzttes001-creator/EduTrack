# Supabase feedback migration

This migration moves only student feedback reports. Firebase Authentication remains the identity provider, and the rest of EduTrack continues using Firebase.

## Security model

- The browser sends the signed-in Firebase ID token to the `feedback` Edge Function.
- The Edge Function verifies the token signature against Google's Firebase Secure Token public keys, checks the EduTrack Firebase project audience/issuer, and requires `email_verified=true`.
- Only the verified manager email configured in the function can list reports or change their status.
- The Supabase service-role key is used only inside the Edge Function. It must never be added to Vite variables, browser code, or a public repository.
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

## Official education news

The official-news service reads only these allowlisted Jordanian publishers:

- Ministry of Education and Human Resources Development: \`https://moehrd.gov.jo/ar/news\`
- Ministry directorates news: \`https://moehrd.gov.jo/directories-news\`
- Petra's education and higher-learning category: \`https://petra.gov.jo/ar/news/search/category/education-higher-learning\`

The collector runs through Supabase Cron once every minute. It follows links only on the allowlisted official domains, extracts the article's published date from the source page, and skips an item if no trustworthy publication date is available. It stores the title, a short excerpt, publication date, source name, and original article link; it does not republish full articles. Petra is filtered to education-related stories.

Each item expires exactly 24 hours after its recorded publication timestamp. A date-only source is marked as date-only in the UI; EduTrack does not invent an exact publication time. Expired items are removed by the scheduled collector. Students read and dismiss news independently using their Firebase account ID; dismissing a story hides its alert only for that student and does not hide it from other students.

### Deployment

1. Apply \`migrations/202612150001_school_news.sql\` to the existing Supabase project. It creates the news and per-student read tables, enables RLS, revokes direct browser table access, stores the scheduler URL/key/token in Supabase Vault, and schedules the minute collector.
2. Deploy \`functions/school-news/index.ts\` as the Supabase Edge Function \`school-news\` with JWT verification disabled. The function verifies student Firebase ID tokens itself; the scheduled collector uses a separate Vault-backed token that is never placed in the browser or repository.
3. The website and Android workflows already inject \`VITE_SUPABASE_URL\` and \`VITE_SUPABASE_ANON_KEY\` from GitHub Actions Variables. Redeploy both web and Android bundles after merging the UI changes.
4. Verify \`cron.job\` contains \`edutrack-school-news-every-minute\`, inspect \`net._http_response\` for the latest function response, and confirm active records have \`expires_at = published_at + interval '24 hours'\`.

The public browser key is not a service-role key. News table access is only performed inside the Edge Function using Supabase's server-side secret key. Never add the ingestion token or server key to Vite variables, GitHub source, or client code.

