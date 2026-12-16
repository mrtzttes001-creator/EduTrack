import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { load } from "npm:cheerio@1.0.0";

const FIREBASE_PROJECT_ID = "edutrack-13bae";
const FIREBASE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));

const SOURCES = [
  { key: "moehrd", name: "وزارة التربية والتعليم وتنمية الموارد البشرية", page: "https://moehrd.gov.jo/ar/news", host: "moehrd.gov.jo" },
  { key: "moehrd_directorates", name: "وزارة التربية والتعليم – أخبار المديريات", page: "https://moehrd.gov.jo/directories-news", host: "moehrd.gov.jo" },
  { key: "petra_education", name: "وكالة الأنباء الأردنية – بترا", page: "https://petra.gov.jo/en/news/search/title/education", host: "petra.gov.jo" },
] as const;

const EDUCATION_KEYWORDS = [
  "التربية", "التعليم", "المدرس", "المدرسة", "المدارس", "الطلبة", "الطلاب",
  "الطالب", "المعلم", "المعلمين", "امتحان", "التوجيهي", "المناهج", "منهاج",
  "التعليم المهني", "التعليم التقني", "رياض الأطفال", "الجامعات", "جامعة",
  "مديرية التربية", "دوام الطلبة", "تعطيل", "تأخير الدوام",
  "school", "education", "teacher", "student", "exam", "curriculum",
];

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-edutrack-ingest-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

function respond(status: number, payload: Record<string, unknown>) {
  return new Response(JSON.stringify(payload), { status, headers: CORS_HEADERS });
}

function getServerKey(): string {
  const value = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (value) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed.default === "string" && parsed.default) return parsed.default;
    } catch (error) {
      console.error("Could not parse managed Supabase secret keys", error);
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
}

function adminHeaders() {
  return { apikey: getServerKey(), "Content-Type": "application/json", Prefer: "return=representation" };
}

async function verifyFirebaseUser(request: Request) {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new Error("AUTH_REQUIRED");
  const verified = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: "https://securetoken.google.com/" + FIREBASE_PROJECT_ID,
    audience: FIREBASE_PROJECT_ID,
    algorithms: ["RS256"],
  });
  const claims = verified.payload;
  if (typeof claims.sub !== "string" || !claims.sub || claims.email_verified !== true) throw new Error("VERIFIED_EMAIL_REQUIRED");
  return { uid: claims.sub };
}

async function verifyIngestRequest(request: Request, supabaseUrl: string): Promise<boolean> {
  const token = request.headers.get("x-edutrack-ingest-token") || "";
  if (token.length < 32 || !getServerKey()) return false;
  const result = await fetch(supabaseUrl + "/rest/v1/rpc/verify_school_news_ingest_token", {
    method: "POST",
    headers: adminHeaders(),
    body: JSON.stringify({ p_token: token }),
  });
  if (!result.ok) {
    console.error("Could not verify school news ingestion token", result.status);
    return false;
  }
  return await result.json().catch(() => false) === true;
}

function decodeHtml(value: string): string {
  const named: Record<string, string> = {
    nbsp: " ", amp: "&", quot: '"', apos: "'", "#39": "'", lt: "<", gt: ">",
  };
  return value.replace(/&(?:nbsp|amp|quot|apos|#39|lt|gt|#\d{1,7}|#x[0-9a-f]{1,6});/gi, entity => {
    const key = entity.slice(1, -1).toLowerCase();
    if (Object.prototype.hasOwnProperty.call(named, key)) return named[key];
    const codePoint = key.startsWith("#x")
      ? Number.parseInt(key.slice(2), 16)
      : Number.parseInt(key.slice(1), 10);
    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff
      || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return " ";
    return String.fromCodePoint(codePoint);
  });
}

function cleanText(value: string, max = 500): string {
  return decodeHtml(value.replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ").trim().slice(0, max);
}

function normalizeDigits(value: string): string {
  const arabicIndic = "٠١٢٣٤٥٦٧٨٩";
  const easternArabicIndic = "۰۱۲۳۴۵۶۷۸۹";
  return value.replace(/[٠-٩۰-۹]/g, char => {
    const index = arabicIndic.indexOf(char);
    return String(index >= 0 ? index : easternArabicIndic.indexOf(char));
  });
}

const ARABIC_MONTHS: Record<string, number> = {
  "كانون الثاني": 1, "يناير": 1, "شباط": 2, "فبراير": 2,
  "آذار": 3, "مارس": 3, "نيسان": 4, "أبريل": 4,
  "أيار": 5, "مايو": 5, "حزيران": 6, "يونيو": 6,
  "تموز": 7, "يوليو": 7, "آب": 8, "أغسطس": 8,
  "أيلول": 9, "سبتمبر": 9, "تشرين الأول": 10, "أكتوبر": 10,
  "تشرين الثاني": 11, "نوفمبر": 11, "كانون الأول": 12, "ديسمبر": 12,
};

type ParsedPublication = { iso: string; precision: "date" | "minute" | "second" };

function parsePublishedAt(rawValue: string): ParsedPublication | null {
  const value = normalizeDigits(rawValue).replace(/[،]/g, " ").replace(/\s+/g, " ").trim();
  if (!value) return null;

  const isoMatch = value.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?/);
  if (isoMatch) {
    const y = isoMatch[1], m = isoMatch[2], d = isoMatch[3];
    const hh = isoMatch[4], mm = isoMatch[5], ss = isoMatch[6], zone = isoMatch[7];
    const precision = ss ? "second" : hh ? "minute" : "date";
    const timezone = zone ? (zone === "Z" ? "Z" : zone.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : "+03:00";
    const date = new Date(y + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0")
      + "T" + (hh || "00").padStart(2, "0") + ":" + (mm || "00").padStart(2, "0")
      + ":" + (ss || "00").padStart(2, "0") + timezone);
    return Number.isNaN(date.getTime()) ? null : { iso: date.toISOString(), precision };
  }

  const ymd = value.match(/\b(20\d{2})[\/.-](\d{1,2})[\/.-](\d{1,2})(?:\s*[|،,-]?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const dmy = value.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d{2})(?:\s*[|،,-]?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const numeric = ymd || dmy;
  if (numeric) {
    const year = ymd ? numeric[1] : numeric[3];
    const month = numeric[2];
    const day = ymd ? numeric[3] : numeric[1];
    const hh = numeric[4], mm = numeric[5], ss = numeric[6];
    const date = new Date(year + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0")
      + "T" + (hh || "00").padStart(2, "0") + ":" + (mm || "00").padStart(2, "0")
      + ":" + (ss || "00").padStart(2, "0") + "+03:00");
    const precision = ss ? "second" : hh ? "minute" : "date";
    return Number.isNaN(date.getTime()) ? null : { iso: date.toISOString(), precision };
  }

  for (const [monthName, month] of Object.entries(ARABIC_MONTHS)) {
    const pattern = new RegExp("(?:^|\\s)(\\d{1,2})\\s+" + monthName
      + "\\s+(20\\d{2})(?:\\s+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?)?");
    const match = value.match(pattern);
    if (match) {
      const day = match[1], year = match[2], hh = match[3], mm = match[4], ss = match[5];
      const date = new Date(year + "-" + String(month).padStart(2, "0") + "-" + day.padStart(2, "0")
        + "T" + (hh || "00").padStart(2, "0") + ":" + (mm || "00").padStart(2, "0")
        + ":" + (ss || "00").padStart(2, "0") + "+03:00");
      const precision = ss ? "second" : hh ? "minute" : "date";
      return Number.isNaN(date.getTime()) ? null : { iso: date.toISOString(), precision };
    }
  }
  return null;
}

function isAllowedArticleUrl(rawUrl: string, expectedHost: string, baseUrl: string): string | null {
  try {
    const url = new URL(rawUrl, baseUrl);
    if (url.protocol !== "https:" || (url.hostname !== expectedHost && url.hostname !== "www." + expectedHost)) return null;
    if (url.pathname === new URL(baseUrl).pathname || url.pathname === "/" || url.pathname === "/ar/news" || url.pathname === "/ar/news/"
      || url.pathname.endsWith("/directories-news")) return null;
    if (url.pathname.includes("/search/category/") || url.searchParams.has("page")) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

type Candidate = {
  sourceKey: string;
  sourceName: string;
  sourcePageUrl: string;
  articleUrl: string;
  title: string;
  cardText: string;
  cardPublished: ParsedPublication | null;
};

function extractCandidates(html: string, source: typeof SOURCES[number]): Candidate[] {
  const $ = load(html);
  const found = new Map<string, Candidate>();

  $("a[href]").each((_index, element) => {
    const anchor = $(element);
    const articleUrl = isAllowedArticleUrl(anchor.attr("href") || "", source.host, source.page);
    if (!articleUrl || found.has(articleUrl)) return;

    const text = cleanText(anchor.text(), 260);
    const card = anchor.closest("article, .views-row, .node, .card, .news-item, li");
    const cardText = cleanText(card.length ? card.text() : anchor.parent().parent().text(), 1600);
    const heading = cleanText(card.find("h1, h2, h3, h4, .views-field-title, .field--name-title, .title").first().text(), 260);
    const title = heading.length >= 5 ? heading : text;
    if (title.length < 5 || /^(اقرأ المزيد|التفاصيل|المزيد|عرض المزيد|read more)$/i.test(title)) return;
    if (source.key === "petra_education" && !EDUCATION_KEYWORDS.some(word =>
      (title + " " + cardText).toLowerCase().includes(word.toLowerCase()))) return;

    found.set(articleUrl, {
      sourceKey: source.key,
      sourceName: source.name,
      sourcePageUrl: source.page,
      articleUrl,
      title,
      cardText,
      cardPublished: parsePublishedAt(cardText),
    });
  });
  return [...found.values()].slice(0, 14);
}

function metaContent($: ReturnType<typeof load>, selectors: string[]): string {
  for (const selector of selectors) {
    const value = $(selector).first().attr("content") || $(selector).first().attr("datetime") || "";
    if (value.trim()) return value.trim();
  }
  return "";
}

function findJsonLdPublishedAt(value: unknown): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findJsonLdPublishedAt(item);
      if (found) return found;
    }
    return "";
  }
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  if (typeof record.datePublished === "string" && record.datePublished.trim()) {
    return record.datePublished.trim();
  }
  for (const child of Object.values(record)) {
    const found = findJsonLdPublishedAt(child);
    if (found) return found;
  }
  return "";
}

function jsonLdPublishedAt($: ReturnType<typeof load>): string {
  let published = "";
  $("script[type='application/ld+json']").each((_index, element) => {
    if (published) return;
    const source = $(element).text().trim();
    if (!source) return;
    try {
      published = findJsonLdPublishedAt(JSON.parse(source));
    } catch {
      // Ignore malformed JSON-LD and continue with other page metadata.
    }
  });
  return published;
}

function parseArticle(html: string, candidate: Candidate) {
  const $ = load(html);
  const title = cleanText(
    metaContent($, ["meta[property='og:title']", "meta[name='twitter:title']"])
      || $("h1").first().text() || candidate.title, 240,
  );
  const rawDate = metaContent($, [
    "meta[property='article:published_time']", "meta[property='og:published_time']",
    "meta[itemprop='datePublished']", "time[itemprop='datePublished'][datetime]",
    "[itemprop='datePublished']",
  ]) || jsonLdPublishedAt($);
  const published = (rawDate ? parsePublishedAt(rawDate) : null) || candidate.cardPublished;
  if (!published) return null;

  const description = metaContent($, [
    "meta[property='og:description']", "meta[name='description']", "meta[name='twitter:description']",
  ]);
  const bodyText = cleanText($("article").first().text() || $(".field--name-body").first().text()
    || $("main").first().text(), 1100);
  return { title, published, excerpt: cleanText(description || bodyText || candidate.cardText, 360) };
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "ar-JO,ar;q=0.9,en-US;q=0.8,en;q=0.7",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      console.warn("Official news source returned HTTP", response.status, url);
      return null;
    }
    return await response.text();
  } catch (error) {
    console.warn("Official news source fetch failed", url, error);
    return null;
  }
}

async function fetchVerifiedOfficialArticle(
  rawUrl: string,
  expectedHost: string,
): Promise<{ url: string; html: string } | null> {
  let requested: URL;
  try {
    requested = new URL(rawUrl);
  } catch {
    return null;
  }

  const trustedInput = requested.protocol === "https:" && (
    requested.hostname === expectedHost
    || (requested.hostname === "news.google.com" && requested.pathname.startsWith("/rss/articles/"))
  );
  if (!trustedInput) return null;

  try {
    const response = await fetch(requested.toString(), {
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; EduTrackNewsVerifier/1.0)",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "ar-JO,ar;q=0.9,en;q=0.8",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;

    const finalUrl = new URL(response.url);
    if (finalUrl.protocol !== "https:" || (finalUrl.hostname !== expectedHost && finalUrl.hostname !== "www." + expectedHost)) {
      console.warn("Rejected news redirect outside the verified official domain", finalUrl.hostname);
      return null;
    }
    const articleUrl = isAllowedArticleUrl(finalUrl.toString(), expectedHost, "https://" + expectedHost + "/");
    if (!articleUrl) return null;

    const contentType = response.headers.get("content-type") || "";
    if (contentType && !contentType.toLowerCase().includes("text/html")) return null;
    const html = await response.text();
    if (!html || html.length > 3_000_000) return null;
    return { url: articleUrl, html };
  } catch (error) {
    console.warn("Could not verify official article destination", expectedHost, error);
    return null;
  }
}

async function postgrest(supabaseUrl: string, path: string, method = "GET", body?: unknown, prefer?: string) {
  const headers: Record<string, string> = { ...adminHeaders(), Accept: "application/json" };
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(supabaseUrl + "/rest/v1/" + path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const responseText = await response.text();
  if (!response.ok) {
    console.error("School news database request failed", method, path, response.status, responseText.slice(0, 400));
    throw new Error("SCHOOL_NEWS_DATABASE_ERROR");
  }
  if (!responseText) return null;
  try { return JSON.parse(responseText); } catch { return null; }
}

async function ingestOfficialNews(supabaseUrl: string) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  await postgrest(supabaseUrl, "school_news?expires_at=lte." + encodeURIComponent(nowIso), "DELETE", undefined, "return=minimal");

  const knownRows = await postgrest(
    supabaseUrl,
    "school_news?select=article_url&expires_at=gt." + encodeURIComponent(nowIso) + "&limit=500",
  ) as Array<{ article_url: string }> | null;
  const known = new Set((knownRows || []).map(row => row.article_url));

  let sourcesRead = 0;
  let articlesAdded = 0;
  let articlesSkipped = 0;
  const sourceErrors: string[] = [];

  for (const source of SOURCES) {
    const listingHtml = await fetchText(source.page);
    if (!listingHtml) {
      sourceErrors.push(source.key);
      continue;
    }
    sourcesRead += 1;
    const candidates = extractCandidates(listingHtml, source).filter(candidate => !known.has(candidate.articleUrl)).slice(0, 10);

    for (const candidate of candidates) {
      const articlePage = await fetchVerifiedOfficialArticle(candidate.articleUrl, source.host);
      if (!articlePage) {
        articlesSkipped += 1;
        continue;
      }
      const verifiedCandidate: Candidate = {
        ...candidate,
        articleUrl: articlePage.url,
        // Never trust a list-card date when verifying the actual article.
        cardPublished: null,
      };
      const article = parseArticle(articlePage.html, verifiedCandidate);
      if (!article) {
        articlesSkipped += 1;
        continue;
      }

      const publishedMs = Date.parse(article.published.iso);
      if (!Number.isFinite(publishedMs) || publishedMs > now + 5 * 60 * 1000 || now - publishedMs > 24 * 60 * 60 * 1000) {
        articlesSkipped += 1;
        continue;
      }
      if (!article.title || !candidate.articleUrl.startsWith("https://")) {
        articlesSkipped += 1;
        continue;
      }

      await postgrest(
        supabaseUrl,
        "school_news?on_conflict=article_url",
        "POST",
        {
          source_key: candidate.sourceKey,
          source_name: candidate.sourceName,
          source_page_url: candidate.sourcePageUrl,
          article_url: articlePage.url,
          title: article.title,
          excerpt: article.excerpt,
          published_at: article.published.iso,
          published_precision: article.published.precision,
          fetched_at: nowIso,
          expires_at: new Date(publishedMs + 24 * 60 * 60 * 1000).toISOString(),
        },
        "resolution=ignore-duplicates,return=minimal",
      );
      known.add(candidate.articleUrl);
      articlesAdded += 1;
    }
  }
  return { sourcesRead, articlesAdded, articlesSkipped, sourceErrors, checkedAt: nowIso };
}

const TRUSTED_NEWS_SOURCES: Record<string, { name: string; page: string; host: string }> = {
  moehrd: { name: "وزارة التربية والتعليم وتنمية الموارد البشرية", page: "https://moehrd.gov.jo/", host: "moehrd.gov.jo" },
  petra_education: { name: "وكالة الأنباء الأردنية - بترا", page: "https://petra.gov.jo/", host: "petra.gov.jo" },
};

async function verifyGitHubCollector(request: Request, dryRun: boolean): Promise<boolean> {
  const token = request.headers.get("x-github-token") || "";
  const runId = request.headers.get("x-github-run-id") || "";
  const repository = request.headers.get("x-github-repository") || "";
  const workflowRef = request.headers.get("x-github-workflow-ref") || "";
  const event = request.headers.get("x-github-event") || "";
  if (!token || !/^\d{5,}$/.test(runId) || repository !== "mrtzttes001-creator/EduTrack") return false;
  if (!workflowRef.includes(".github/workflows/school-news-source-probe.yml@")) return false;
  if (event !== "schedule" && event !== "workflow_dispatch" && event !== "pull_request" && event !== "push") return false;
  if (event === "pull_request" && !dryRun) return false;

  try {
    const response = await fetch("https://api.github.com/repos/" + repository + "/actions/runs/" + runId, {
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const run = await response.json();
    if (run.repository?.full_name !== repository || run.workflow_id !== 455109068 || run.status !== "in_progress") return false;
    const workflowBranch = workflowRef.split("@").pop()?.replace(/^refs\/heads\//, "") || "";
    if (run.event !== event) return false;
    if ((event === "schedule" || event === "push") && (run.head_branch !== "main" || workflowBranch !== "main")) return false;
    if (event === "workflow_dispatch" && (run.head_branch !== "main" || workflowBranch !== "main")) return false;
    if (event === "pull_request") {
      const approvedTestPr = Array.isArray(run.pull_requests)
        && run.pull_requests.some((pr: Record<string, unknown>) => pr.number === 49);
      if (!approvedTestPr || run.head_branch !== "feature/official-school-news") return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function ingestExternalNews(supabaseUrl: string, body: Record<string, unknown>) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const minimumAge = now - 24 * 60 * 60 * 1000;
  const maximumFuture = now + 5 * 60 * 1000;
  const input = Array.isArray(body.articles) ? body.articles.slice(0, 40) : [];
  const dryRun = body.dryRun === true;
  let accepted = 0;
  let rejected = 0;
  let rejectedOldArticle = 0;
  let rejectedUnverifiedDestination = 0;
  const prepared: Array<Record<string, unknown>> = [];

  for (const item of input) {
    if (!item || typeof item !== "object") { rejected++; continue; }
    const article = item as Record<string, unknown>;
    const source = typeof article.source_key === "string" ? TRUSTED_NEWS_SOURCES[article.source_key] : undefined;
    const incomingTitle = typeof article.title === "string" ? article.title.trim().slice(0, 240) : "";
    const articleUrl = typeof article.article_url === "string" ? article.article_url : "";
    const sourcePageUrl = typeof article.source_page_url === "string" ? article.source_page_url.trim().replace(/\/+$/, "") + "/" : "";
    const feedPublishedAt = typeof article.published_at === "string" ? article.published_at : "";
    const feedPublishedMs = Date.parse(feedPublishedAt);
    let parsedUrl: URL | null = null;
    try { parsedUrl = new URL(articleUrl); } catch { parsedUrl = null; }

    const trustedInputUrl = parsedUrl?.protocol === "https:" && (
      (parsedUrl.hostname === source?.host || parsedUrl.hostname === "www." + source?.host)
      || (parsedUrl.hostname === "news.google.com" && parsedUrl.pathname.startsWith("/rss/articles/"))
    );
    if (!source || !parsedUrl || !trustedInputUrl || sourcePageUrl !== source.page
      || incomingTitle.length < 5 || !Number.isFinite(feedPublishedMs)
      || feedPublishedMs > maximumFuture || feedPublishedMs < minimumAge) {
      rejected++;
      continue;
    }

    // Google News RSS dates are not sufficient: resolve the link to the real
    // ministry/Petra article and verify its own publication metadata.
    const resolved = await fetchVerifiedOfficialArticle(articleUrl, source.host);
    if (!resolved) {
      rejected++;
      rejectedUnverifiedDestination++;
      continue;
    }

    const candidate: Candidate = {
      sourceKey: article.source_key as string,
      sourceName: source.name,
      sourcePageUrl: source.page,
      articleUrl: resolved.url,
      title: incomingTitle,
      cardText: "",
      // Never fall back to the aggregator's date. Only the official article
      // page's publication metadata can authorize an external news item.
      cardPublished: null,
    };
    const verifiedArticle = parseArticle(resolved.html, candidate);
    if (!verifiedArticle || verifiedArticle.title.length < 5) {
      rejected++;
      rejectedUnverifiedDestination++;
      continue;
    }

    const publishedMs = Date.parse(verifiedArticle.published.iso);
    if (!Number.isFinite(publishedMs) || publishedMs > maximumFuture || publishedMs < minimumAge) {
      rejected++;
      rejectedOldArticle++;
      continue;
    }

    const excerpt = verifiedArticle.excerpt.slice(0, 360);
    prepared.push({
      source_key: article.source_key,
      source_name: source.name,
      source_page_url: source.page,
      article_url: resolved.url,
      title: verifiedArticle.title.slice(0, 240),
      excerpt,
      published_at: new Date(publishedMs).toISOString(),
      published_precision: verifiedArticle.published.precision,
      fetched_at: nowIso,
      expires_at: new Date(publishedMs + 24 * 60 * 60 * 1000).toISOString(),
    });
    accepted++;
  }

  if (!dryRun) {
    await postgrest(supabaseUrl, "school_news?expires_at=lte." + encodeURIComponent(nowIso), "DELETE", undefined, "return=minimal");
    if (prepared.length) {
      await postgrest(supabaseUrl, "school_news?on_conflict=article_url", "POST", prepared,
        "resolution=ignore-duplicates,return=minimal");
    }
  }
  return {
    received: input.length,
    accepted,
    rejected,
    rejectedOldArticle,
    rejectedUnverifiedDestination,
    saved: dryRun ? 0 : prepared.length,
    dryRun,
    checkedAt: nowIso,
  };
}

async function listNews(supabaseUrl: string, uid: string) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const query = new URLSearchParams({
    select: "id,source_key,source_name,source_page_url,article_url,title,excerpt,published_at,published_precision,expires_at",
    expires_at: "gt." + nowIso,
    published_at: "gte." + new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    order: "published_at.desc",
    limit: "60",
  });
  query.set("and", "(published_at.lte." + new Date(now + 5 * 60 * 1000).toISOString() + ")");
  const [news, reads] = await Promise.all([
    postgrest(supabaseUrl, "school_news?" + query.toString()),
    postgrest(supabaseUrl, "school_news_reads?select=news_id,read_at,dismissed_at&firebase_uid=eq."
      + encodeURIComponent(uid) + "&limit=500"),
  ]);
  return {
    news: (news || []).map((item: Record<string, unknown>) => ({
      id: item.id, sourceKey: item.source_key, sourceName: item.source_name,
      sourcePageUrl: item.source_page_url, articleUrl: item.article_url, title: item.title,
      excerpt: item.excerpt, publishedAt: item.published_at,
      publishedPrecision: item.published_precision, expiresAt: item.expires_at,
    })),
    reads: (reads || []).map((item: Record<string, unknown>) => ({
      newsId: item.news_id, readAt: item.read_at, dismissedAt: item.dismissed_at,
    })),
  };
}

async function markNews(supabaseUrl: string, uid: string, newsId: string, dismissed: boolean) {
  if (!/^[0-9a-f-]{36}$/i.test(newsId)) throw new Error("INVALID_NEWS_ID");
  const matches = await postgrest(
    supabaseUrl,
    "school_news?select=id&id=eq." + encodeURIComponent(newsId) + "&expires_at=gt." + encodeURIComponent(new Date().toISOString()) + "&limit=1",
  ) as Array<{ id: string }> | null;
  if (!matches?.length) throw new Error("NEWS_NOT_AVAILABLE");

  const now = new Date().toISOString();
  await postgrest(
    supabaseUrl,
    "school_news_reads?on_conflict=news_id,firebase_uid",
    "POST",
    { news_id: newsId, firebase_uid: uid, read_at: now, dismissed_at: dismissed ? now : null },
    "resolution=merge-duplicates,return=minimal",
  );
  return { success: true, readAt: now, dismissedAt: dismissed ? now : null };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return respond(405, { error: "METHOD_NOT_ALLOWED" });

  try {
    const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
    if (!supabaseUrl || !getServerKey()) return respond(503, { error: "SUPABASE_SERVER_CONFIG_MISSING" });
    const body = await request.json().catch(() => ({}));

    if (body?.action === "ingest-external") {
      if (!await verifyGitHubCollector(request, body?.dryRun === true)) return respond(401, { error: "GITHUB_COLLECTOR_AUTH_FAILED" });
      return respond(200, await ingestExternalNews(supabaseUrl, body));
    }
    if (body?.action === "ingest") {
      if (!await verifyIngestRequest(request, supabaseUrl)) return respond(401, { error: "INGEST_AUTH_FAILED" });
      return respond(200, await ingestOfficialNews(supabaseUrl));
    }

    const user = await verifyFirebaseUser(request);
    if (body?.action === "list") return respond(200, await listNews(supabaseUrl, user.uid));
    if (body?.action === "mark-read" || body?.action === "dismiss") {
      const newsId = typeof body.newsId === "string" ? body.newsId : "";
      return respond(200, await markNews(supabaseUrl, user.uid, newsId, body.action === "dismiss"));
    }
    return respond(400, { error: "UNKNOWN_ACTION" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    if (message === "AUTH_REQUIRED") return respond(401, { error: "AUTHENTICATION_FAILED" });
    if (message === "VERIFIED_EMAIL_REQUIRED") return respond(403, { error: "VERIFIED_EMAIL_REQUIRED" });
    if (message === "INVALID_NEWS_ID" || message === "NEWS_NOT_AVAILABLE") return respond(404, { error: message });
    console.error("Official school news request failed", error);
    return respond(500, { error: "SCHOOL_NEWS_REQUEST_FAILED" });
  }
});
