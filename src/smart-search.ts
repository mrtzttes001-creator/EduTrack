export type SmartSearchEntry = {
  id: string;
  title: string;
  description: string;
  page: string;
  keywords: string[];
  subject?: string;
};

const INTENT_GROUPS = [
  ['المكتبة', 'كتاب', 'كتب', 'الكتب', 'الكتاب المدرسي', 'منهج', 'مقرر', 'مناهج', 'pdf', 'ملف دراسي'],
  ['الجدول', 'الجدول الدراسي', 'الحصص', 'حصة', 'دوام', 'مواعيد', 'درس', 'دروس', 'غدا', 'بكره'],
  ['العلامات', 'علامة', 'علاماتي', 'درجات', 'نتيجة', 'نتائجي', 'معدل', 'تحصيل', 'سجل الدرجات'],
  ['التقرير الدراسي', 'الأداء', 'مستواي', 'تقدمي', 'التقدم', 'الإنجاز', 'التحليل الدراسي'],
  ['التركيز', 'المذاكرة', 'الدراسة', 'مؤقت', 'جلسة', 'وقت الدراسة', 'تنظيم الوقت'],
  ['المعلمون', 'المعلمين', 'معلم', 'مدرس', 'مدرسين', 'أستاذ', 'دليل المعلمين'],
  ['الامتحانات', 'امتحان', 'امتحاني', 'اختبار', 'نهائي', 'النهائي', 'الاختبارات'],
  ['المنبه', 'منبه', 'تنبيه', 'تذكير', 'موعد', 'مواعيد التنبيه'],
  ['التقييم', 'الملاحظات', 'شكوى', 'مشكلة', 'عطل', 'اقتراح', 'لا يعمل', 'بطيء'],
  ['الإعدادات', 'الحساب', 'ملفي الشخصي', 'الملف الشخصي', 'تحديث', 'إصدار'],
];

const STOP_WORDS = new Set([
  'اريد', 'ابحث', 'عن', 'في', 'من', 'على', 'الى', 'الي', 'وين', 'اين',
  'كيف', 'متى', 'هل', 'ممكن', 'لو', 'سمحت', 'لي', 'انا', 'هذا', 'هذه',
  'ذلك', 'تلك', 'شي', 'شيء', 'الذي', 'اللي', 'بدي', 'احتاج', 'عايز',
  'مع', 'عندي', 'لو', 'شو', 'ايش', 'هو', 'هي', 'من فضلك',
]);

export function normalizeSearchText(value: string): string {
  return value
    .toLocaleLowerCase('ar')
    .normalize('NFKD')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost,
      );
    }
    previous = current;
  }
  return previous[b.length];
}

function tokenSimilarity(queryToken: string, targetToken: string): number {
  if (queryToken === targetToken) return 1;
  if (queryToken.length < 3 || targetToken.length < 3) return 0;
  if (targetToken.startsWith(queryToken) || queryToken.startsWith(targetToken)) return 0.94;
  if (targetToken.includes(queryToken) || queryToken.includes(targetToken)) return 0.88;

  const distance = editDistance(queryToken, targetToken);
  const longest = Math.max(queryToken.length, targetToken.length);
  const allowedDistance = longest >= 8 ? 2 : longest >= 5 ? 1 : 0;
  return distance <= allowedDistance ? 0.84 - distance * 0.16 : 0;
}

function relatedIntentScore(queryToken: string, itemText: string): number {
  for (const group of INTENT_GROUPS) {
    const queryBelongsToGroup = group.some(term => {
      const normalizedTerm = normalizeSearchText(term);
      return normalizedTerm.split(' ').some(part => tokenSimilarity(queryToken, part) >= 0.8);
    });
    if (!queryBelongsToGroup) continue;

    const matchingAlias = group.some(term => {
      const normalizedTerm = normalizeSearchText(term);
      return itemText.includes(normalizedTerm);
    });
    if (matchingAlias) return 0.9;
  }
  return 0;
}

export function searchEduTrack(
  query: string,
  entries: SmartSearchEntry[],
  limit = 7,
): SmartSearchEntry[] {
  const normalizedQuery = normalizeSearchText(query);
  const queryTokens = normalizedQuery
    .split(' ')
    .filter(token => token.length > 1 && !STOP_WORDS.has(token));
  if (!queryTokens.length) return [];

  return entries
    .map(entry => {
      const itemText = normalizeSearchText([
        entry.title,
        entry.description,
        ...entry.keywords,
        entry.subject || '',
      ].join(' '));
      const itemTokens = itemText.split(' ');
      let total = 0;
      let matched = 0;

      for (const queryToken of queryTokens) {
        const directMatch = itemTokens.reduce(
          (best, targetToken) => Math.max(best, tokenSimilarity(queryToken, targetToken)),
          0,
        );
        const intentMatch = relatedIntentScore(queryToken, itemText);
        const bestMatch = Math.max(directMatch, intentMatch);
        if (bestMatch >= 0.58) {
          matched += 1;
          total += bestMatch;
        }
      }

      const coverage = matched / queryTokens.length;
      if (coverage < 0.45) return null;

      const phraseBonus = itemText.includes(normalizedQuery) ? 24 : 0;
      const titleBonus = normalizeSearchText(entry.title).includes(normalizedQuery) ? 14 : 0;
      return {
        entry,
        score: coverage * 100 + total * 8 + phraseBonus + titleBonus,
      };
    })
    .filter((result): result is { entry: SmartSearchEntry; score: number } => result !== null)
    .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title, 'ar'))
    .slice(0, Math.max(1, limit))
    .map(result => result.entry);
}
