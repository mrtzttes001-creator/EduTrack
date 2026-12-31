import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { createClient } from "npm:@supabase/supabase-js@2.120.1";

const FIREBASE_PROJECT_ID = "edutrack-13bae";
const ADMIN_EMAIL = "hsamalsmwr0@gmail.com";
const BUCKET = "student-library";
const MAX_BOOK_ID_LENGTH = 128;
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const ALLOWED_ORIGINS = new Set([
  "https://mrtzttes001-creator.github.io",
  "https://edu-track-rose.vercel.app",
  "https://edutrack-13bae.web.app",
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

type VerifiedUser = { uid: string; email: string; idToken: string };

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function respond(status: number, body: Record<string, unknown>, origin: string | null): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) });
}

function pdfDownloadHeaders(origin: string | null, filename: string, contentLength: string | null): Headers {
  const headers = corsHeaders(origin);
  const safeAsciiName = filename
    .split(String.fromCharCode(92)).join("_")
    .split("/").join("_")
    .split(String.fromCharCode(13)).join("_")
    .split(String.fromCharCode(10)).join("_")
    .replace(/"/g, "_")
    .replace(/[^\x20-\x7E]/g, "_")
    .slice(0, 140) || "book.pdf";
  const encodedName = encodeURIComponent(filename).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase());
  headers.set("Content-Type", "application/pdf");
  headers.set("Content-Disposition", 'attachment; filename="' + safeAsciiName + '"; filename*=UTF-8\'\'' + encodedName);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  headers.set("Access-Control-Expose-Headers", "Content-Disposition, Content-Length");
  if (contentLength && /^\d+$/.test(contentLength)) headers.set("Content-Length", contentLength);
  return headers;
}

async function streamPrivatePdf(
  signedUrl: string,
  filename: string,
  origin: string | null,
): Promise<Response> {
  const fileResponse = await fetch(signedUrl, { cache: "no-store" });
  if (!fileResponse.ok || !fileResponse.body) {
    console.error("Private PDF fetch failed.", fileResponse.status);
    return respond(404, { error: "BOOK_FILE_NOT_FOUND" }, origin);
  }
  const contentType = (fileResponse.headers.get("content-type") || "").toLowerCase();
  if (contentType && !contentType.includes("application/pdf") && !contentType.includes("application/octet-stream")) {
    console.error("Private PDF has an unexpected content type.", contentType);
    return respond(415, { error: "BOOK_FILE_NOT_PDF" }, origin);
  }
  return new Response(fileResponse.body, {
    status: 200,
    headers: pdfDownloadHeaders(origin, filename, fileResponse.headers.get("content-length")),
  });
}

function getServiceKey(): string {
  const managedKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (managedKeys) {
    try {
      const parsed = JSON.parse(managedKeys);
      if (typeof parsed.default === "string" && parsed.default) return parsed.default;
    } catch {
      console.error("Could not read managed Supabase server key configuration.");
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
}

async function verifyFirebaseUser(request: Request): Promise<VerifiedUser> {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new Error("AUTH_REQUIRED");

  const verified = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: "https://securetoken.google.com/" + FIREBASE_PROJECT_ID,
    audience: FIREBASE_PROJECT_ID,
    algorithms: ["RS256"],
  });

  const claims = verified.payload;
  if (
    typeof claims.sub !== "string"
    || !/^[A-Za-z0-9_-]{1,128}$/.test(claims.sub)
    || claims.email_verified !== true
    || typeof claims.email !== "string"
  ) {
    throw new Error("VERIFIED_USER_REQUIRED");
  }
  return { uid: claims.sub, email: claims.email.trim().toLowerCase(), idToken: token };
}

async function getStudentLibraryTarget(
  user: VerifiedUser,
): Promise<{ educationSystem: "academic" | "vocational_technical"; grade: string }> {
  const profileUrl = "https://firestore.googleapis.com/v1/projects/"
    + FIREBASE_PROJECT_ID
    + "/databases/(default)/documents/studentProfiles/"
    + encodeURIComponent(user.uid);
  const response = await fetch(profileUrl, {
    headers: { Authorization: "Bearer " + user.idToken },
    cache: "no-store",
  });
  if (response.status === 404) throw new Error("STUDENT_PROFILE_REQUIRED");
  if (!response.ok) {
    console.error("Could not read the authenticated student's own academic profile.", response.status);
    throw new Error("STUDENT_PROFILE_LOOKUP_FAILED");
  }

  const profile = await response.json() as {
    fields?: {
      educationSystem?: { stringValue?: unknown };
      gradeLevel?: { stringValue?: unknown };
    };
  };
  const educationSystem = profile.fields?.educationSystem?.stringValue;
  const grade = profile.fields?.gradeLevel?.stringValue;
  const academicGrades = ["7", "8", "9", "10", "11", "12"];
  const vocationalGrades = ["10", "11", "12"];

  if (educationSystem === "academic" && typeof grade === "string" && academicGrades.includes(grade)) {
    return { educationSystem, grade };
  }
  if (educationSystem === "vocational_technical" && typeof grade === "string" && vocationalGrades.includes(grade)) {
    return { educationSystem, grade };
  }
  throw new Error("STUDENT_PROFILE_INCOMPLETE");
}

async function readBoundedJson(request: Request, maxBytes = 4096): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("REQUEST_TOO_LARGE");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof Error && error.message === "REQUEST_TOO_LARGE") throw error;
    return null;
  }
}

function cleanText(value: unknown, max: number, required = true): string {
  if (typeof value !== "string") throw new Error("INVALID_BOOK_METADATA");
  const cleaned = value.trim();
  if ((required && !cleaned) || cleaned.length > max) throw new Error("INVALID_BOOK_METADATA");
  return cleaned;
}

function validateBookId(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_BOOK_ID_LENGTH
    || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("INVALID_BOOK_ID");
  return value;
}

const BTEC_LIBRARY_SUBJECTS = new Set([
  "التربية الإسلامية",
  "اللغة العربية",
  "اللغة الإنجليزية",
  "اللغة الإنجليزية الوظيفية",
  "الحاسوب",
  "تاريخ الأردن",
]);

const ACADEMIC_LIBRARY_SUBJECTS: Record<string, readonly string[]> = {
  "7": ["التربية الإسلامية", "اللغة العربية", "الدراسات الاجتماعية", "الرياضيات", "العلوم", "اللغة الإنجليزية", "المهارات الرقمية", "الثقافة المالية", "التربية المهنية", "التربية الفنية والموسيقية والمسرحية", "التربية الرياضية"],
  "8": ["التربية الإسلامية", "اللغة العربية", "الدراسات الاجتماعية", "الرياضيات", "العلوم", "اللغة الإنجليزية", "المهارات الرقمية", "الثقافة المالية", "التربية المهنية", "التربية الفنية والموسيقية والمسرحية", "التربية الرياضية"],
  "9": ["التربية الإسلامية", "اللغة العربية", "اللغة الإنجليزية", "الرياضيات", "العلوم الحياتية", "الفيزياء", "الكيمياء", "علوم الأرض والبيئة", "التاريخ", "الجغرافيا", "التربية الوطنية والمدنية", "المهارات الرقمية", "الثقافة المالية", "التربية المهنية", "التربية الرياضية"],
  "10": ["التربية الإسلامية", "اللغة العربية", "اللغة الإنجليزية", "الرياضيات", "العلوم الحياتية", "الفيزياء", "الكيمياء", "علوم الأرض والبيئة", "التاريخ", "الجغرافيا", "التربية الوطنية والمدنية", "المهارات الرقمية", "الثقافة المالية", "التربية المهنية", "التربية الفنية والموسيقية والمسرحية", "التربية الرياضية"],
  "11": ["التربية الإسلامية", "اللغة العربية", "اللغة الإنجليزية", "الرياضيات", "الفيزياء", "الكيمياء", "العلوم الحياتية", "علوم الأرض والبيئة", "تاريخ الأردن", "الثقافة المالية"],
  "12": ["التربية الإسلامية", "اللغة العربية - الأدب", "اللغة العربية - النحو والصرف وموسيقا الشعر", "اللغة الإنجليزية", "الرياضيات", "رياضيات الأعمال", "الفيزياء", "الكيمياء", "العلوم الحياتية", "علوم الأرض والبيئة", "الجغرافيا", "التاريخ", "الفلسفة", "علوم النفس والاجتماع", "المهارات الرقمية", "الثقافة المالية"],
};

function isLibrarySubjectAllowed(educationSystem: string, grade: string, subject: string): boolean {
  if (educationSystem === "vocational_technical") {
    return ["10", "11", "12"].includes(grade) && BTEC_LIBRARY_SUBJECTS.has(subject);
  }
  return (ACADEMIC_LIBRARY_SUBJECTS[grade] || []).includes(subject);
}

function metadata(body: Record<string, unknown>, _requireTeacher = false) {
  const id = validateBookId(body.bookId);
  const title = cleanText(body.title, 180);
  const subject = cleanText(body.subject, 80);
  const educationSystem = body.educationSystem === undefined ? "academic" : body.educationSystem;
  if (educationSystem !== "academic" && educationSystem !== "vocational_technical") throw new Error("INVALID_BOOK_EDUCATION_SYSTEM");
  const grade = cleanText(body.grade, 40);
  const academicGrades = ["7", "8", "9", "10", "11", "12"];
  const vocationalGrades = ["10", "11", "12"];
  const validGrades = educationSystem === "academic" ? academicGrades : vocationalGrades;
  const legacyAcademicGrade = educationSystem === "academic" && grade === "الحادي عشر";
  const normalizedGrade = legacyAcademicGrade ? "11" : grade;
  if (!validGrades.includes(normalizedGrade)) throw new Error("INVALID_BOOK_GRADE");
  if (!isLibrarySubjectAllowed(educationSystem, normalizedGrade, subject)) throw new Error("INVALID_BOOK_SUBJECT");
  const teacherId = cleanText(body.teacherId ?? "", 128, false);
  const teacherName = cleanText(body.teacherName ?? "", 100, false);
  if (Boolean(teacherId) !== Boolean(teacherName)) throw new Error("INVALID_BOOK_TEACHER");
  const description = cleanText(body.description ?? "", 500, false);
  return { id, title, subject, grade, description, education_system: educationSystem, teacher_id: teacherId, teacher_name: teacherName, storage_path: "shared/" + id + ".pdf" };
}

function isAdmin(user: VerifiedUser): boolean {
  return user.email === ADMIN_EMAIL;
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return new Response("Forbidden", { status: 403, headers: corsHeaders(origin) });
  }
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (request.method !== "POST") return respond(405, { error: "METHOD_NOT_ALLOWED" }, origin);

  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > 4096) {
    return respond(413, { error: "REQUEST_TOO_LARGE" }, origin);
  }

  let body: Record<string, unknown> | null;
  try {
    body = await readBoundedJson(request, 4096);
  } catch (error) {
    if (error instanceof Error && error.message === "REQUEST_TOO_LARGE") return respond(413, { error: "REQUEST_TOO_LARGE" }, origin);
    return respond(400, { error: "INVALID_JSON" }, origin);
  }
  if (!body) return respond(400, { error: "INVALID_REQUEST" }, origin);

  try {
    const user = await verifyFirebaseUser(request);
    const action = typeof body.action === "string" ? body.action : "";
    const projectUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = getServiceKey();
    if (!projectUrl || !serviceKey) return respond(503, { error: "STORAGE_SERVER_CONFIG_MISSING" }, origin);

    const supabase = createClient(projectUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: withinDailyLimit, error: limitError } = await supabase.rpc(
      "consume_student_library_api_limit",
      { p_firebase_uid: user.uid, p_utc_day: new Date().toISOString().slice(0, 10), p_daily_limit: 300 },
    );
    if (limitError) {
      console.error("Could not enforce the shared-library daily limit.", limitError.message);
      return respond(503, { error: "STORAGE_RATE_LIMIT_CHECK_FAILED" }, origin);
    }
    if (withinDailyLimit !== true) return respond(429, { error: "STORAGE_DAILY_LIMIT_EXCEEDED" }, origin);

    const storage = supabase.storage.from(BUCKET);

    if (action === "student-list" || action === "admin-list") {
      if (action === "admin-list" && !isAdmin(user)) return respond(403, { error: "ADMIN_REQUIRED" }, origin);
      let query = supabase.from("shared_library_books").select(
        "id,title,subject,grade,description,education_system,teacher_id,teacher_name,file_size,published,created_at,updated_at",
      );
      let studentEducationSystem: string | null = null;
      let studentGrade: string | null = null;
      if (action === "student-list") {
        // The server derives the target from this authenticated user's Firestore
        // profile. Client-supplied filters are never trusted for book visibility.
        const target = await getStudentLibraryTarget(user);
        studentEducationSystem = target.educationSystem;
        studentGrade = target.grade;
        const matchingGrades = [target.grade];
        if (target.educationSystem === "academic" && target.grade === "11") matchingGrades.push("الحادي عشر");
        query = query.eq("published", true)
          .eq("education_system", target.educationSystem)
          .in("grade", matchingGrades);
      }
      const { data, error } = await query.order("subject", { ascending: true }).order("title", { ascending: true });
      if (error) {
        console.error("Shared-library listing failed.", error.message);
        return respond(503, { error: "LIBRARY_LIST_FAILED" }, origin);
      }
      const visibleBooks = (data || []).filter(book => action === "admin-list"
        || (studentEducationSystem !== null && studentGrade !== null
          && book.education_system === studentEducationSystem
          && (book.grade === studentGrade || (studentEducationSystem === "academic" && studentGrade === "11" && book.grade === "الحادي عشر"))
          && isLibrarySubjectAllowed(studentEducationSystem, studentGrade, book.subject)));
      return respond(200, { books: visibleBooks }, origin);
    }

    if (action === "create-shared-upload-url") {
      if (!isAdmin(user)) return respond(403, { error: "ADMIN_REQUIRED" }, origin);
      const book = metadata(body, true);
      const fileSize = Number(body.fileSize);
      if (!Number.isInteger(fileSize) || fileSize < 8 || fileSize > MAX_PDF_BYTES) {
        return respond(400, { error: "BOOK_FILE_SIZE_INVALID" }, origin);
      }
      const { data, error } = await storage.createSignedUploadUrl(book.storage_path, { upsert: false });
      if (error || !data?.token) {
        console.error("Could not create a shared-library upload URL.", error?.message);
        return respond(503, { error: "UPLOAD_URL_UNAVAILABLE" }, origin);
      }
      return respond(200, { path: book.storage_path, token: data.token }, origin);
    }

    if (action === "publish-shared-book") {
      if (!isAdmin(user)) return respond(403, { error: "ADMIN_REQUIRED" }, origin);
      const book = metadata(body, true);
      const fileSize = Number(body.fileSize);
      if (!Number.isInteger(fileSize) || fileSize < 8 || fileSize > MAX_PDF_BYTES) {
        return respond(400, { error: "BOOK_FILE_SIZE_INVALID" }, origin);
      }
      const { data: signed, error: fileError } = await storage.createSignedUrl(book.storage_path, 60);
      if (fileError || !signed?.signedUrl) return respond(400, { error: "BOOK_UPLOAD_NOT_FOUND" }, origin);
      const { data, error } = await supabase.from("shared_library_books").insert({
        ...book, file_size: fileSize, content_type: "application/pdf",
        published: true, created_by: user.uid, updated_at: new Date().toISOString(),
      }).select("id,title,subject,grade,description,education_system,teacher_id,teacher_name,file_size,published,created_at,updated_at").single();
      if (error) {
        console.error("Could not publish shared-library book.", error.message);
        return respond(409, { error: "BOOK_METADATA_SAVE_FAILED" }, origin);
      }
      return respond(200, { book: data }, origin);
    }

    if (action === "update-shared-book") {
      if (!isAdmin(user)) return respond(403, { error: "ADMIN_REQUIRED" }, origin);
      const book = metadata(body, false);
      if (typeof body.published !== "boolean") return respond(400, { error: "INVALID_PUBLISH_STATE" }, origin);
      const { data, error } = await supabase.from("shared_library_books").update({
        title: book.title, subject: book.subject, grade: book.grade, description: book.description,
        education_system: book.education_system, teacher_id: book.teacher_id, teacher_name: book.teacher_name,
        published: body.published, updated_at: new Date().toISOString(),
      }).eq("id", book.id).select("id,title,subject,grade,description,education_system,teacher_id,teacher_name,file_size,published,created_at,updated_at").single();
      if (error || !data) {
        console.error("Could not update shared-library book.", error?.message);
        return respond(404, { error: "BOOK_UPDATE_FAILED" }, origin);
      }
      return respond(200, { book: data }, origin);
    }

    if (action === "delete-shared-book") {
      if (!isAdmin(user)) return respond(403, { error: "ADMIN_REQUIRED" }, origin);
      const bookId = validateBookId(body.bookId);
      const objectPath = "shared/" + bookId + ".pdf";
      const { error: storageError } = await storage.remove([objectPath]);
      if (storageError) {
        console.error("Could not delete shared-library PDF.", storageError.message);
        return respond(503, { error: "BOOK_FILE_DELETE_FAILED" }, origin);
      }
      const { error } = await supabase.from("shared_library_books").delete().eq("id", bookId);
      if (error) {
        console.error("Could not delete shared-library metadata.", error.message);
        return respond(503, { error: "BOOK_METADATA_DELETE_FAILED" }, origin);
      }
      return respond(200, { success: true }, origin);
    }

    if (action === "download-shared-book" || action === "create-shared-download-url") {
      const bookId = validateBookId(body.bookId);
      const { data: book, error: lookupError } = await supabase
        .from("shared_library_books")
        .select("id,title,published,storage_path,education_system,grade,subject")
        .eq("id", bookId)
        .maybeSingle();
      if (lookupError || !book || (!book.published && !isAdmin(user))) {
        return respond(404, { error: "BOOK_NOT_AVAILABLE" }, origin);
      }
      if (!isAdmin(user)) {
        const target = await getStudentLibraryTarget(user);
        const gradeMatches = book.grade === target.grade
          || (target.educationSystem === "academic" && target.grade === "11" && book.grade === "الحادي عشر");
        if (book.education_system !== target.educationSystem
          || !gradeMatches
          || !isLibrarySubjectAllowed(target.educationSystem, target.grade, book.subject)) {
          return respond(404, { error: "BOOK_NOT_AVAILABLE" }, origin);
        }
      }
      const filename = book.title.toLowerCase().endsWith(".pdf") ? book.title : book.title + ".pdf";
      const { data, error } = await storage.createSignedUrl(book.storage_path, 1800);
      if (error || !data?.signedUrl) return respond(404, { error: "BOOK_FILE_NOT_FOUND" }, origin);
      if (action === "create-shared-download-url") {
        // Compatibility for installed clients; add Storage's documented download query only when requested.
        const signedUrl = new URL(data.signedUrl);
        if (body.download === true) signedUrl.searchParams.set("download", filename);
        return respond(200, { signedUrl: signedUrl.toString() }, origin);
      }
      return await streamPrivatePdf(data.signedUrl, filename, origin);
    }

    const bookId = validateBookId(body.bookId);
    const objectPath = user.uid + "/" + bookId + ".pdf";
    if (action === "create-upload-url") {
      const { data, error } = await storage.createSignedUploadUrl(objectPath, { upsert: true });
      if (error || !data?.token) {
        console.error("Could not create a private student-library upload URL.", error?.message);
        return respond(503, { error: "UPLOAD_URL_UNAVAILABLE" }, origin);
      }
      return respond(200, { path: objectPath, token: data.token }, origin);
    }
    if (action === "download-student-book") {
      const { data, error } = await storage.createSignedUrl(objectPath, 120);
      if (error || !data?.signedUrl) return respond(404, { error: "BOOK_FILE_NOT_FOUND" }, origin);
      return await streamPrivatePdf(data.signedUrl, bookId + ".pdf", origin);
    }
    if (action === "create-download-url") {
      const { data, error } = await storage.createSignedUrl(objectPath, 120);
      if (error || !data?.signedUrl) return respond(404, { error: "BOOK_FILE_NOT_FOUND" }, origin);
      return respond(200, { signedUrl: data.signedUrl }, origin);
    }
    if (action === "delete") {
      const { error } = await storage.remove([objectPath]);
      if (error) return respond(503, { error: "BOOK_DELETE_FAILED" }, origin);
      return respond(200, { success: true }, origin);
    }
    return respond(400, { error: "UNKNOWN_ACTION" }, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    const status = message === "AUTH_REQUIRED" ? 401
      : message === "VERIFIED_USER_REQUIRED" ? 403
      : message === "STUDENT_PROFILE_REQUIRED" || message === "STUDENT_PROFILE_INCOMPLETE" ? 409
      : message === "STUDENT_PROFILE_LOOKUP_FAILED" ? 503
      : message.startsWith("INVALID_BOOK_") ? 400
      : 401;
    return respond(status, { error: status === 401 ? "AUTHENTICATION_FAILED" : message }, origin);
  }
});
