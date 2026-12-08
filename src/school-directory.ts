export type SchoolSubject = { id: string; name: string };
export type SchoolTeacher = { id: string; name: string; subjectId: string };
export type SchoolDirectory = { subjects: SchoolSubject[]; teachers: SchoolTeacher[] };

export const DEFAULT_SCHOOL_DIRECTORY: SchoolDirectory = {
  subjects: [
    { id: 'arabic', name: 'اللغة العربية' },
    { id: 'english', name: 'اللغة الإنجليزية' },
    { id: 'business-exploration', name: 'استكشاف الأعمال' },
    { id: 'jordan-history', name: 'تاريخ الأردن' },
    { id: 'islamic-education', name: 'التربية الإسلامية' },
    { id: 'business-finance', name: 'تمويل الأعمال' },
    { id: 'computer', name: 'الحاسوب' },
    { id: 'general-study', name: 'مذاكرة عامة' },
  ],
  teachers: [
    { id: 'teacher-yazid', name: 'الأستاذ يزيد البلاونة', subjectId: 'business-exploration' },
    { id: 'teacher-walid', name: 'الأستاذ وليد', subjectId: 'islamic-education' },
    { id: 'teacher-mohammad', name: 'الأستاذ محمد الشطي', subjectId: 'arabic' },
    { id: 'teacher-marwan', name: 'الأستاذ مروان', subjectId: 'computer' },
    { id: 'teacher-mousa', name: 'الأستاذ موسى', subjectId: 'english' },
    { id: 'teacher-amer', name: 'الأستاذ عامر', subjectId: 'business-finance' },
  ],
};

export function normalizeSchoolDirectory(value: unknown): SchoolDirectory {
  if (!value || typeof value !== 'object') return DEFAULT_SCHOOL_DIRECTORY;
  const data = value as Partial<SchoolDirectory>;
  const subjects = Array.isArray(data.subjects)
    ? data.subjects.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim())
    : DEFAULT_SCHOOL_DIRECTORY.subjects;
  const subjectIds = new Set(subjects.map(item => item.id));
  const teachers = Array.isArray(data.teachers)
    ? data.teachers.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim())
      .map(item => ({ ...item, subjectId: subjectIds.has(item.subjectId) ? item.subjectId : '' }))
    : DEFAULT_SCHOOL_DIRECTORY.teachers;
  return { subjects, teachers };
}

const LEGACY_SUBJECT_IDS: Record<string, string> = {
  'اللغة العربية': 'arabic',
  'اللغة الإنجليزية': 'english',
  'استكشاف الأعمال': 'business-exploration',
  'تاريخ الأردن': 'jordan-history',
  'التربية الإسلامية': 'islamic-education',
  'تمويل الأعمال': 'business-finance',
  'الحاسوب': 'computer',
  'مذاكرة عامة': 'general-study',
};

export function resolveSubjectName(legacyName: string, subjects: SchoolSubject[]): string {
  const subjectId = LEGACY_SUBJECT_IDS[legacyName];
  return subjectId ? (subjects.find(subject => subject.id === subjectId)?.name || legacyName) : legacyName;
}
