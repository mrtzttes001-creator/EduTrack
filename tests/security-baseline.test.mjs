import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const html = readFileSync("index.html", "utf8");
const androidCi = readFileSync(".github/workflows/android-apk.yml", "utf8");
const androidRelease = readFileSync(".github/workflows/android-release.yml", "utf8");

function directive(name) {
  const match = html.match(/Content-Security-Policy" content="([^"]+)"/i);
  assert.ok(match, "Content-Security-Policy meta tag must exist");
  const value = match[1].split(";").map(item => item.trim()).find(item => item.startsWith(name + " "));
  assert.ok(value, "CSP directive " + name + " must exist");
  return value;
}

test("CSP connection and frame destinations are explicit allowlists", () => {
  const connect = directive("connect-src").split(/\s+/);
  const frames = directive("frame-src").split(/\s+/);

  assert.equal(connect.includes("https:"), false, "connect-src must not allow every HTTPS host");
  assert.equal(connect.includes("wss:"), false, "connect-src must not allow every secure WebSocket host");
  assert.equal(frames.includes("https:"), false, "frame-src must not allow every HTTPS host");

  for (const host of [
    "https://*.googleapis.com",
    "https://*.supabase.co",
    "wss://*.supabase.co",
    "https://mrtzttes001-creator.github.io",
    "https://github.com",
  ]) assert.ok(connect.includes(host), "connect-src must allow " + host);

  for (const host of [
    "https://accounts.google.com",
    "https://www.google.com",
    "https://recaptcha.google.com",
  ]) assert.ok(frames.includes(host), "frame-src must allow " + host);
});

test("Debug Android builds are CI artifacts, never public releases", () => {
  assert.ok(androidCi.includes("assembleDebug"));
  assert.ok(androidCi.includes("edutrack-android-debug-qa"));
  assert.equal(androidCi.includes("softprops/action-gh-release"), false);
  assert.equal(androidCi.includes("Publish standalone APK for everyone"), false);
  assert.ok(androidCi.includes("retire-legacy-debug-release"));
});

test("the public Android release workflow signs and verifies a non-debug APK", () => {
  assert.ok(androidRelease.includes("assembleRelease"));
  assert.ok(androidRelease.includes("apksigner"));
  assert.ok(androidRelease.includes("verify --verbose --print-certs"));
  assert.ok(androidRelease.includes("application-debuggable"));
});

test("CI workflows never auto-repair dependencies during deployment", () => {
  const paths = readdirSync(".github/workflows").filter(path => path.endsWith(".yml"));
  for (const path of paths) {
    const workflow = readFileSync(".github/workflows/" + path, "utf8");
    assert.equal(workflow.includes("npm audit fix"), false, path + " must not mutate dependencies with npm audit fix");
  }
});

test("legacy Android Debug cleanup is scoped to this repo and fails closed", () => {
  const start = androidCi.indexOf("  retire-legacy-debug-release:");
  assert.ok(start >= 0, "legacy cleanup job must exist");
  const cleanup = androidCi.slice(start);
  assert.ok(cleanup.includes('gh release view android-latest --repo "$GITHUB_REPOSITORY"'));
  assert.ok(cleanup.includes('gh release delete-asset android-latest EduTrack.apk --repo "$GITHUB_REPOSITORY" --yes'));
  assert.ok(cleanup.includes('gh release delete-asset android-latest app-debug.apk --repo "$GITHUB_REPOSITORY" --yes'));
  assert.equal(cleanup.includes("if ! gh release view"), false, "GitHub errors must not be mistaken for a missing release");
});

const feedbackClient = readFileSync("src/components/FeedbackCenter.tsx", "utf8");
const firebaseConfig = JSON.parse(readFileSync("firebase.json", "utf8"));
const pagesWorkflow = readFileSync(".github/workflows/deploy-pages.yml", "utf8");
const androidBuildWorkflow = readFileSync(".github/workflows/android-apk.yml", "utf8");
const androidReleaseWorkflow = readFileSync(".github/workflows/android-release.yml", "utf8");
const alarmInstaller = readFileSync("scripts/install_android_study_alarm.py", "utf8");
const appSource = readFileSync("src/App.tsx", "utf8");
const settingsSource = readFileSync("src/components/SettingsCenter.tsx", "utf8");
const firestoreRules = readFileSync("firestore.rules", "utf8");


test("feedback uses Supabase only and has no Firebase callable fallback", () => {
  assert.ok(feedbackClient.includes("/functions/v1/feedback"));
  assert.equal(feedbackClient.includes("firebase/functions"), false);
  assert.equal(feedbackClient.includes("httpsCallable"), false);
  assert.equal(feedbackClient.includes("submitStudentFeedback"), false);
});

test("Spark deployment config contains no Firebase Cloud Functions target", () => {
  assert.equal(Object.hasOwn(firebaseConfig, "functions"), false);
  const workflowFiles = readdirSync(".github/workflows").filter(path => path.endsWith(".yml"));
  for (const path of workflowFiles) {
    const workflow = readFileSync(".github/workflows/" + path, "utf8");
    assert.equal(workflow.includes("firebase deploy --only functions"), false, path + " must not deploy billable Firebase Functions");
  }
});

test("production publishing refuses to deploy without Supabase feedback settings", () => {
  assert.ok(pagesWorkflow.includes("VITE_SUPABASE_URL"));
  assert.ok(pagesWorkflow.includes("VITE_SUPABASE_ANON_KEY"));
  assert.ok(pagesWorkflow.includes("Verify free Supabase feedback configuration"));
  assert.match(pagesWorkflow, /VITE_SUPABASE_URL:\s*https:\/\/rrryzffoarcplzoczgqo\.supabase\.co(?:\s|$)/);
  assert.ok(pagesWorkflow.includes("sb_publishable_"));
  assert.equal(pagesWorkflow.includes("${{ vars.VITE_SUPABASE_URL }}"), false);
  assert.equal(pagesWorkflow.includes("${{ vars.VITE_SUPABASE_ANON_KEY }}"), false);
  for (const workflow of [androidBuildWorkflow, androidReleaseWorkflow]) {
    assert.match(workflow, /VITE_SUPABASE_URL:\s*https:\/\/rrryzffoarcplzoczgqo\.supabase\.co(?:\s|$)/);
    assert.ok(workflow.includes("sb_publishable_ecG4q7khpj5-nl2Lq7SWpg_Se-I8DHX"));
    assert.equal(workflow.includes("${{ vars.VITE_SUPABASE_URL }}"), false);
    assert.equal(workflow.includes("${{ vars.VITE_SUPABASE_ANON_KEY }}"), false);
  }
});

const libraryClient = readFileSync("src/components/Library.tsx", "utf8");
const libraryStorageFunction = readFileSync("supabase/functions/student-library-storage/index.ts", "utf8");
const firebaseClient = readFileSync("src/firebase.ts", "utf8");
const packageJson = JSON.parse(readFileSync("package.json", "utf8"));

test("student PDF library no longer calls Firebase Storage", () => {
  assert.equal(libraryClient.includes("firebase/storage"), false);
  assert.equal(libraryClient.includes("getStorage("), false);
  assert.ok(libraryClient.includes("uploadToSignedUrl"));
  assert.ok(libraryClient.includes("student-library"));
  assert.equal(firebaseClient.includes("VITE_FIREBASE_STORAGE_BUCKET"), false);
  assert.equal(packageJson.dependencies["@supabase/supabase-js"], "2.120.1");
});

test("private library storage API verifies Firebase identity and derives the object owner server-side", () => {
  assert.ok(libraryStorageFunction.includes('issuer: "https://securetoken.google.com/" + FIREBASE_PROJECT_ID'));
  assert.ok(libraryStorageFunction.includes("audience: FIREBASE_PROJECT_ID"));
  assert.ok(libraryStorageFunction.includes("claims.email_verified !== true"));
  assert.ok(libraryStorageFunction.includes("const objectPath = user.uid + \"/\" + bookId + \".pdf\""));
  assert.ok(libraryStorageFunction.includes('const BUCKET = "student-library"'));
  assert.ok(libraryStorageFunction.includes("createSignedUploadUrl"));
  assert.ok(libraryStorageFunction.includes("createSignedUrl(objectPath, 120)"));
  assert.ok(libraryStorageFunction.includes("storage.remove([objectPath])"));
  assert.ok(libraryStorageFunction.includes("readBoundedJson(request, 4096)"));
  assert.ok(libraryStorageFunction.includes("consume_student_library_api_limit"));
  assert.ok(libraryStorageFunction.includes("p_daily_limit: 300"));
  assert.equal(libraryStorageFunction.includes("request.json().then"), false);
});

const sharedLibraryFunction = readFileSync("supabase/functions/student-library-storage/index.ts", "utf8");
const sharedLibraryMigration = readFileSync("supabase/migrations/20261219111932_create_shared_school_library.sql", "utf8");

test("shared school library is manager-controlled and private by default", () => {
  assert.ok(sharedLibraryFunction.includes('const ADMIN_EMAIL = "hsamalsmwr0@gmail.com"'));
  assert.ok(sharedLibraryFunction.includes("function isAdmin(user: VerifiedUser)"));
  assert.ok(sharedLibraryFunction.includes('action === "student-list" || action === "admin-list"'));
  assert.ok(sharedLibraryFunction.includes('async function getStudentLibraryTarget('));
  assert.ok(sharedLibraryFunction.includes('Authorization: "Bearer " + user.idToken'));
  assert.ok(sharedLibraryFunction.includes('.eq("education_system", target.educationSystem)'));
  assert.ok(sharedLibraryFunction.includes('const matchingGrades = [target.grade]'));
  assert.ok(sharedLibraryFunction.includes('matchingGrades.push("الحادي عشر")'));
  assert.ok(sharedLibraryFunction.includes('book.education_system !== target.educationSystem'));
  assert.ok(sharedLibraryFunction.includes('!gradeMatches'));
  assert.ok(sharedLibraryFunction.includes('isLibrarySubjectAllowed(target.educationSystem, target.grade, book.subject)'));
  assert.ok(sharedLibraryFunction.includes('action === "create-shared-upload-url"'));
  assert.ok(sharedLibraryFunction.includes('action === "publish-shared-book"'));
  assert.ok(sharedLibraryFunction.includes('action === "update-shared-book"'));
  assert.ok(sharedLibraryFunction.includes('action === "delete-shared-book"'));
  assert.ok(sharedLibraryFunction.includes('action === "create-shared-download-url"'));
  assert.ok(sharedLibraryFunction.includes('!book.published && !isAdmin(user)'));
  assert.ok(sharedLibraryMigration.includes("enable row level security"));
  assert.ok(sharedLibraryMigration.includes("revoke all privileges on table public.shared_library_books from public, anon, authenticated"));
  assert.ok(sharedLibraryMigration.includes("grant all privileges on table public.shared_library_books to service_role"));
  assert.ok(sharedLibraryMigration.includes("52428800"));
});

test("Firebase Spark configuration does not configure or deploy Firebase Storage", () => {
  assert.equal(firebaseConfig.storage, undefined);
  assert.equal(firebaseClient.includes("storageBucket:"), false);
  assert.equal(readdirSync(".github/workflows").some(path => {
    const workflow = readFileSync(".github/workflows/" + path, "utf8");
    return workflow.includes("firebase deploy --only storage") || workflow.includes("VITE_FIREBASE_STORAGE_BUCKET");
  }), false);
});

const libraryQuotaMigration = readFileSync("supabase/migrations/202612190001_student_library_api_quota.sql", "utf8");

test("private Supabase PDF bucket has strict upload and request limits", () => {
  assert.ok(libraryStorageFunction.includes('const BUCKET = "student-library"'));
  assert.ok(libraryQuotaMigration.includes("enable row level security"));
  assert.ok(libraryQuotaMigration.includes("revoke all privileges on table public.student_library_api_usage from public, anon, authenticated"));
  assert.ok(libraryQuotaMigration.includes("grant execute on function public.consume_student_library_api_limit(text, date, integer) to service_role"));
  assert.ok(libraryStorageFunction.includes("p_daily_limit: 300"));
  assert.ok(libraryClient.includes("legacyFilesNeedingReimport"));
  assert.ok(libraryClient.includes("أعد إضافة ملفات PDF الأصلية"));
});


const subjectLibrary = readFileSync("src/components/Library.tsx", "utf8");
const adminSharedLibrary = readFileSync("src/components/AdminSharedLibrary.tsx", "utf8");
const sharedLibraryApi = readFileSync("supabase/functions/student-library-storage/index.ts", "utf8");
const sharedLibraryTargetingMigration = readFileSync("supabase/migrations/20261231081726_shared_library_academic_targeting.sql", "utf8");

test("admin-published books are rendered only inside their matching subject shelf", () => {
  assert.equal(subjectLibrary.includes('className="library-shared-section"'), false,
    "shared books must not render in a standalone section above the subject shelves");
  assert.ok(subjectLibrary.includes('className="library-shared-subject-section"'));
  assert.ok(subjectLibrary.includes('sharedBooks.filter(book => book.subject === selectedSubject)'));
  assert.ok(subjectLibrary.includes('library-official-book-card'));
  assert.ok(subjectLibrary.includes('onClick={() => void openSharedBook(book)}'));
  assert.ok(subjectLibrary.includes('onClick={() => void downloadSharedBook(book)}'));
});

test("students can edit only their own private files, not official shared books", () => {
  assert.ok(subjectLibrary.includes('setEditingBook({ id: book.id, title: book.title, subject: book.subject })'));
  assert.ok(subjectLibrary.includes("async function savePersonalBookDetails"));
  assert.ok(subjectLibrary.includes("updateDoc(doc(db, 'studentWorkspace', userId, 'libraryBooks', book.id)"));
  assert.ok(subjectLibrary.includes("async function removeBook(book: LocalBook)"));
  const officialSection = subjectLibrary.slice(
    subjectLibrary.indexOf('className="library-shared-subject-section"'),
    subjectLibrary.indexOf('library-personal-heading')
  );
  assert.equal(officialSection.includes('removeBook('), false);
  assert.equal(officialSection.includes('savePersonalBookDetails'), false);
  assert.ok(subjectLibrary.includes("if (!opened.id.startsWith('shared-'))"),
    "shared book reading progress must not be written into a student's private library");
});

test("official book subjects and grades are selected from the exact student target", () => {
  assert.ok(adminSharedLibrary.includes("SCHOOL_ACADEMIC_GRADE_OPTIONS"));
  assert.ok(adminSharedLibrary.includes("getLibrarySubjectNames(draft.educationSystem, draft.grade)"));
  assert.ok(adminSharedLibrary.includes("isLibrarySubjectAllowed(draft.educationSystem, draft.grade, draft.subject)"));
  assert.equal(adminSharedLibrary.includes('value="جميع الصفوف"'), false);
  assert.ok(sharedLibraryApi.includes('const academicGrades = ["7", "8", "9", "10", "11", "12"]'));
  assert.ok(sharedLibraryApi.includes('const vocationalGrades = ["10", "11", "12"]'));
  assert.ok(sharedLibraryApi.includes('if (!validGrades.includes(normalizedGrade)) throw new Error("INVALID_BOOK_GRADE")'));
  assert.ok(sharedLibraryApi.includes('isLibrarySubjectAllowed(educationSystem, normalizedGrade, subject)'));
  assert.ok(sharedLibraryApi.includes('const matchingGrades = [target.grade]'));
  assert.equal(sharedLibraryApi.includes('const matchingGrades = [target.grade, "جميع الصفوف"]'), false);
  assert.ok(adminSharedLibrary.includes("teacherId: book.teacher_id ||"));
  assert.ok(adminSharedLibrary.includes("availableTeachers.map(teacher => <option"));
  assert.ok(sharedLibraryApi.includes("if (Boolean(teacherId) !== Boolean(teacherName))"));
  assert.ok(sharedLibraryApi.includes("teacher_id: teacherId"));
  assert.ok(sharedLibraryTargetingMigration.includes("add column if not exists education_system"));
  assert.ok(sharedLibraryTargetingMigration.includes("add column if not exists teacher_id"));
  assert.ok(sharedLibraryTargetingMigration.includes("add column if not exists teacher_name"));
});

test("official shared-book modification and deletion remain administrator-only", () => {
  assert.ok(sharedLibraryApi.includes('if (!isAdmin(user)) return respond(403, { error: "ADMIN_REQUIRED" }, origin);'));
  assert.ok(sharedLibraryApi.includes('if (action === "update-shared-book")'));
  assert.ok(sharedLibraryApi.includes('if (action === "delete-shared-book")'));
  assert.ok(sharedLibraryApi.includes('(!book.published && !isAdmin(user))'));
  assert.ok(sharedLibraryApi.includes('action === "create-shared-download-url"'));
});

test("PDF reader fallback remains embedded and never launches an external viewer", () => {
  assert.ok(subjectLibrary.includes("const [nativeFallbackUrl, setNativeFallbackUrl] = useState('')"));
  assert.ok(subjectLibrary.includes("<iframe title={'عارض PDF: ' + title}"));
  assert.equal(subjectLibrary.includes('target="_blank"'), false);
  assert.equal(subjectLibrary.includes("فتح PDF في عارض الجهاز"), false);
  assert.ok(subjectLibrary.includes("URL.revokeObjectURL(url)"));
});


const viteConfiguration = readFileSync("vite.config.ts", "utf8");

test("Vercel builds use root-relative assets while GitHub Pages keeps its project subpath", () => {
  assert.ok(viteConfiguration.includes("loadEnv(mode, '.', '')"));
  assert.ok(viteConfiguration.includes("runtimeEnvironment?.VERCEL === '1'"));
  assert.ok(viteConfiguration.includes("runtimeEnvironment?.FIREBASE_BUILD === '1'"));
  assert.ok(viteConfiguration.includes("environment.VERCEL === '1'"));
  assert.ok(viteConfiguration.includes("base: isRootHosted ? '/' : '/EduTrack/'"));
});

test("Supabase library API explicitly allows only the configured Vercel production origin", () => {
  assert.ok(sharedLibraryFunction.includes('"https://edu-track-rose.vercel.app"'));
  assert.ok(sharedLibraryFunction.includes('"https://edutrack-13bae.web.app"'));
  assert.ok(sharedLibraryFunction.includes('if (origin && !ALLOWED_ORIGINS.has(origin))'));
  assert.ok(sharedLibraryFunction.includes('headers.set("Access-Control-Allow-Origin", origin)'));
  assert.equal(sharedLibraryFunction.includes('Access-Control-Allow-Origin", "*"'), false);
});

test("Android shared PDF actions use the authenticated streaming reader and download path", () => {
  const openHandler = libraryClient.slice(libraryClient.indexOf("async function openSharedBook"), libraryClient.indexOf("async function downloadSharedBook"));
  const downloadHandler = libraryClient.slice(libraryClient.indexOf("async function downloadSharedBook"), libraryClient.indexOf("const selectedSubjectDetails"));
  assert.ok(openHandler.includes("books.find(item => item.id === 'shared-' + book.id"));
  assert.ok(openHandler.includes("create-shared-download-url"));
  assert.ok(downloadHandler.includes("fetchSharedBookBlob(book)"));
  assert.equal(openHandler.includes("Capacitor.isNativePlatform()"), false);
  assert.equal(downloadHandler.includes("Capacitor.isNativePlatform()"), false);
  assert.equal(openHandler.includes("window.location.assign"), false);
  assert.equal(downloadHandler.includes("window.location.assign"), false);
  assert.ok(sharedLibraryFunction.includes('action === "download-shared-book"'));
  assert.ok(sharedLibraryFunction.includes('action === "create-shared-download-url"'));
});

test("shared and student PDF downloads stream through the authenticated Edge Function", () => {
  assert.ok(sharedLibraryFunction.includes('action === "download-shared-book"'));
  assert.ok(sharedLibraryFunction.includes('action === "download-student-book"'));
  assert.ok(sharedLibraryFunction.includes("async function streamPrivatePdf("));
  assert.ok(sharedLibraryFunction.includes('headers.set("Content-Type", "application/pdf")'));
  assert.ok(sharedLibraryFunction.includes('headers.set("Cache-Control", "private, no-store, max-age=0")'));
  assert.ok(sharedLibraryFunction.includes("const objectPath = user.uid + \"/\" + bookId + \".pdf\""));
  assert.ok(libraryClient.includes("async function fetchPrivateLibraryPdf("));
  assert.ok(libraryClient.includes("fetchPrivateLibraryPdf('download-shared-book'"));
  assert.ok(libraryClient.includes("fetchPrivateLibraryPdf('download-student-book'"));
  assert.ok(libraryClient.includes("create-shared-download-url"));
  assert.ok(libraryClient.includes("rangeChunkSize: 64 * 1024"));
  assert.ok(libraryClient.includes("disableRange: false"));
  assert.ok(libraryClient.includes("disableStream: true"));
  assert.ok(libraryClient.includes("disableAutoFetch: true"));
});

test("official shared books use the authenticated PDF stream on web and Android", () => {
  const openHandler = subjectLibrary.slice(subjectLibrary.indexOf("async function openSharedBook"), subjectLibrary.indexOf("async function downloadSharedBook"));
  const downloadHandler = subjectLibrary.slice(subjectLibrary.indexOf("async function downloadSharedBook"), subjectLibrary.indexOf("const selectedSubjectDetails"));
  assert.ok(openHandler.includes("books.find(item => item.id === 'shared-' + book.id"));
  assert.ok(openHandler.includes("create-shared-download-url"));
  assert.ok(downloadHandler.includes("fetchSharedBookBlob(book)"));
  assert.equal(openHandler.includes("Capacitor.isNativePlatform()"), false);
  assert.equal(downloadHandler.includes("Capacitor.isNativePlatform()"), false);
  assert.equal(openHandler.includes("window.location.assign"), false);
  assert.equal(downloadHandler.includes("window.location.assign"), false);
});

test("shared textbook downloads stay inside EduTrack and persist for offline reading", () => {
  const downloadHandler = subjectLibrary.slice(subjectLibrary.indexOf("async function downloadSharedBook"), subjectLibrary.indexOf("const selectedSubjectDetails"));
  assert.ok(downloadHandler.includes("await saveLocalBook(localCopy)"));
  assert.ok(downloadHandler.includes("await refreshBooks()"));
  assert.ok(downloadHandler.includes("id: 'shared-' + book.id"));
  assert.ok(downloadHandler.includes("source: 'shared'"));
  assert.equal(downloadHandler.includes("document.createElement('a')"), false);
  assert.equal(downloadHandler.includes("window.location.assign"), false);
  assert.equal(downloadHandler.includes("URL.createObjectURL"), false);
});

test("shared textbooks use local-first opening and range-based remote reading without personal cloud migration", () => {
  assert.ok(subjectLibrary.includes("rangeChunkSize: 64 * 1024"));
  assert.ok(subjectLibrary.includes("disableRange: false"));
  assert.ok(subjectLibrary.includes("const cachedBook = books.find(item => item.id === 'shared-' + book.id"));
  assert.ok(subjectLibrary.includes("if (book.source === 'shared' || book.id.startsWith('shared-')) continue"));
  assert.ok(subjectLibrary.includes("source: 'shared'"));
});

const feedbackCors = readFileSync("supabase/functions/feedback/security-utils.mjs", "utf8");


test("GitHub Pages is the production website deployment workflow", () => {
  assert.ok(pagesWorkflow.includes("npm run build"));
  assert.ok(pagesWorkflow.includes("actions/configure-pages@v5"));
  assert.ok(pagesWorkflow.includes("actions/upload-pages-artifact@v3"));
  assert.ok(pagesWorkflow.includes("actions/deploy-pages@v5"));
  assert.ok(pagesWorkflow.includes("PAGES_BASE: https://${{ github.repository_owner }}.github.io/${{ github.event.repository.name }}"));
  assert.equal(
    readdirSync(".github/workflows").includes("deploy-firebase-hosting.yml"),
    false,
    "the inactive Firebase Hosting workflow must be removed"
  );
});

test("the GitHub Pages production origin is allowed by both authenticated Supabase edge services", () => {
  assert.ok(feedbackCors.includes('"https://mrtzttes001-creator.github.io"'));
  assert.ok(sharedLibraryFunction.includes('"https://mrtzttes001-creator.github.io"'));
  assert.equal(feedbackCors.includes('Access-Control-Allow-Origin", "*"'), false);
  assert.equal(sharedLibraryFunction.includes('Access-Control-Allow-Origin", "*"'), false);
});

test("public canonical URLs identify GitHub Pages as the primary website", () => {
  assert.ok(html.includes('rel="canonical" href="https://mrtzttes001-creator.github.io/EduTrack/"'));
  assert.ok(html.includes('property="og:url" content="https://mrtzttes001-creator.github.io/EduTrack/"'));
  assert.ok(html.includes('mrtzttes001-creator.github.io/EduTrack/'));
});


const vercelConfig = JSON.parse(readFileSync("vercel.json", "utf8"));
const adminGradesSource = readFileSync("src/components/AdminGrades.tsx", "utf8");
const firebaseSource = readFileSync("src/firebase.ts", "utf8");
const indexHtml = readFileSync("index.html", "utf8");
const mainStartup = readFileSync("src/main.tsx", "utf8");
const startupBoundary = readFileSync("src/AppStartupBoundary.tsx", "utf8");
const securityHardeningMigration = readFileSync(
  "supabase/migrations/20261220135924_tighten_server_only_library_rls_and_function_path.sql",
  "utf8",
);

test("Firebase Hosting config applies defensive HTTP security headers", () => {
  const configured = firebaseConfig.hosting.headers.find(item => item.source === "**")?.headers || [];
  const header = name => configured.find(item => item.key.toLowerCase() === name.toLowerCase())?.value;
  assert.equal(header("X-Content-Type-Options"), "nosniff");
  assert.equal(header("X-Frame-Options"), "DENY");
  assert.equal(header("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(header("Strict-Transport-Security") || "", /max-age=31536000/);
  const csp = header("Content-Security-Policy") || "";
  assert.ok(csp.includes("default-src 'self'"));
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(csp.includes("upgrade-insecure-requests"));
  assert.equal(csp.includes("connect-src https:"), false);
});

test("production startup failures do not reveal raw exceptions or stack traces", () => {
  assert.ok(mainStartup.includes("if (import.meta.env.DEV)"));
  assert.ok(mainStartup.includes("setFailure('حدث خطأ داخلي أثناء تشغيل EduTrack."));
  assert.ok(startupBoundary.includes("error: import.meta.env.DEV"));
  assert.ok(startupBoundary.includes("import.meta.env.DEV && ("));
  assert.ok(startupBoundary.includes("if (import.meta.env.DEV)"));
});

test("server-only library tables remain explicitly inaccessible to browser roles", () => {
  assert.ok(securityHardeningMigration.includes("SET search_path = ''"));
  assert.ok(securityHardeningMigration.includes("student_library_api_usage_deny_client_access"));
  assert.ok(securityHardeningMigration.includes("shared_library_books_deny_client_access"));
  assert.ok(securityHardeningMigration.includes("USING (false)"));
  assert.ok(securityHardeningMigration.includes("WITH CHECK (false)"));
});


test("Vercel applies the same defensive response headers to every route", () => {
  const configured = vercelConfig.headers.find(item => item.source === "/(.*)")?.headers || [];
  const header = name => configured.find(item => item.key.toLowerCase() === name.toLowerCase())?.value;
  assert.equal(header("X-Content-Type-Options"), "nosniff");
  assert.equal(header("X-Frame-Options"), "DENY");
  assert.equal(header("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(header("Strict-Transport-Security") || "", /max-age=31536000/);
  const csp = header("Content-Security-Policy") || "";
  assert.ok(csp.includes("default-src 'self'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(csp.includes("upgrade-insecure-requests"));
});


test("saved-account cleanup persists deduplication and preserves known display names", () => {
  assert.ok(firebaseSource.includes("if (deduplicated.length !== valid.length) writeAccounts(deduplicated)"));
  assert.ok(firebaseSource.includes("user.displayName?.trim() || existingAccount?.displayName || ''"));
  assert.ok(firebaseSource.includes("const sameEmail = email.length > 0"));
  assert.ok(firebaseSource.includes("item.uid !== user.uid && item.appName !== activeAppName"));
});


test("GitHub Pages main site keeps the supported HTML security policies", () => {
  assert.ok(indexHtml.includes('name="referrer" content="strict-origin-when-cross-origin"'));
  assert.match(indexHtml, /http-equiv="Content-Security-Policy"/);
  assert.ok(indexHtml.includes("default-src 'self'"));
  assert.ok(indexHtml.includes("object-src 'none'"));
  assert.ok(indexHtml.includes("form-action 'self'"));
});


test("admin roster archives only incomplete legacy profiles duplicated by a complete same-email profile", () => {
  assert.ok(adminGradesSource.includes("function findLegacyDuplicateProfiles(rows: StudentProfile[])"));
  assert.ok(adminGradesSource.includes("completeByEmail.has(email)"));
  assert.ok(adminGradesSource.includes("student.archived !== true"));
  assert.ok(adminGradesSource.includes("archivedBy: adminUid"));
  assert.ok(adminGradesSource.includes("legacyArchiveStartedRef"));
});


test("admin student identity metadata is displayed in separate responsive rows", () => {
  assert.ok(adminGradesSource.includes('className="admin-student-meta"'));
  assert.ok(adminGradesSource.includes('className="admin-student-meta-row"'));
  assert.ok(adminGradesSource.includes('البريد الإلكتروني'));
  assert.ok(adminGradesSource.includes('اسم المستخدم'));
  assert.ok(adminGradesSource.includes('المعرّف الفريد'));
  assert.ok(adminGradesSource.includes('admin-student-meta-value is-ltr'));
});


test("topbar avatar opens the editable student profile", () => {
  assert.ok(appSource.includes("avatar-profile-trigger"));
  assert.ok(appSource.includes("onClick={openProfile}"));
  assert.ok(appSource.includes("profileOpenRequest={profileOpenRequest}"));
  assert.ok(settingsSource.includes("profileOpenRequest > 0"));
  assert.ok(settingsSource.includes("phoneNumber: cleanPhone"));
  assert.ok(settingsSource.includes("verifyBeforeUpdateEmail(user, nextEmail)"));
  assert.ok(settingsSource.includes("getGradeLabel(academicProfile.gradeLevel)"));
  assert.ok(firestoreRules.includes("'phoneNumber'"));
});


test("Android alarms use one sound source and a compact full-screen layout in both APK pipelines", () => {
  assert.ok(androidBuildWorkflow.includes("python3 scripts/install_android_study_alarm.py"));
  assert.ok(androidReleaseWorkflow.includes("python3 scripts/install_android_study_alarm.py"));
  assert.ok(alarmInstaller.includes('edutrack_alarm_v2_'), "new silent channel IDs must avoid previously-created audible channels");
  assert.ok(alarmInstaller.includes("ch.setSound(null, null)"), "the full-screen activity must be the only alarm sound source");
  assert.ok(alarmInstaller.includes(".setDefaults(0).setSound(null)"), "pre-Android 8 notifications must not add another sound");
  assert.equal(alarmInstaller.includes("ch.setSound(resolveSound(c,soundUri)"), false);
  assert.ok(alarmInstaller.includes("ringtone.play()"), "the full-screen alarm activity keeps its looping ringtone");
  assert.ok(alarmInstaller.includes("screenHeightDp<=820"), "the alarm layout must adapt to compact screens");
  assert.ok(alarmInstaller.includes("Gravity.CENTER_HORIZONTAL|Gravity.TOP"), "alarm content must remain scrollable from the top");
  assert.ok(alarmInstaller.includes("b.setPadding(12,5,12,5)"), "alarm buttons must leave enough room for Arabic text");
});
