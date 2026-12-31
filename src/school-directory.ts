export type SchoolSubject = {
  id: string;
  name: string;
  educationSystem?: 'academic' | 'vocational_technical';
  specialization?: string;
};
export type SchoolTeacher = { id: string; name: string; subjectId: string };
export type SchoolRecord = { id: string; name: string; governorate: string; active: boolean };
export type SchoolDirectory = {
  subjects: SchoolSubject[];
  teachers: SchoolTeacher[];
  schools: SchoolRecord[];
  specializations: string[];
  sections: string[];
};

export const DEFAULT_SCHOOL_DIRECTORY: SchoolDirectory = {
  subjects: [
    { id: 'arabic', name: 'اللغة العربية', educationSystem: 'academic' },
    { id: 'english', name: 'اللغة الإنجليزية', educationSystem: 'academic' },
    { id: 'functional-english', name: 'اللغة الإنجليزية الوظيفية', educationSystem: 'academic' },
    { id: 'business-exploration', name: 'استكشاف الأعمال', educationSystem: 'vocational_technical', specialization: 'إدارة الأعمال' },
    { id: 'jordan-history', name: 'تاريخ الأردن', educationSystem: 'academic' },
    { id: 'islamic-education', name: 'التربية الإسلامية', educationSystem: 'academic' },
    { id: 'business-finance', name: 'تمويل الأعمال', educationSystem: 'vocational_technical', specialization: 'إدارة الأعمال' },
    { id: 'computer', name: 'الحاسوب', educationSystem: 'academic' },
    { id: 'general-study', name: 'مذاكرة عامة', educationSystem: 'academic' },
  ],
  teachers: [
    { id: 'teacher-yazid', name: 'الأستاذ يزيد البلاونة', subjectId: 'business-exploration' },
    { id: 'teacher-walid', name: 'الأستاذ وليد', subjectId: 'islamic-education' },
    { id: 'teacher-mohammad', name: 'الأستاذ محمد الشطي', subjectId: 'arabic' },
    { id: 'teacher-marwan', name: 'الأستاذ مروان', subjectId: 'computer' },
    { id: 'teacher-mousa', name: 'الأستاذ موسى', subjectId: 'english' },
    { id: 'teacher-amer', name: 'الأستاذ عامر', subjectId: 'business-finance' },
  ],
  schools: [],
  specializations: ['إدارة الأعمال', 'تكنولوجيا المعلومات'],
  sections: ['أ', 'ب', 'ج', 'د', 'هـ', 'و'],
};

const SHARED_CORE_SUBJECT_NAMES = new Set([
  'التربية الإسلامية',
  'اللغة العربية',
  'اللغة الإنجليزية',
  'اللغة الإنجليزية الوظيفية',
  'الحاسوب',
  'تاريخ الأردن',
]);

const SHARED_CORE_SUBJECT_IDS = new Set([
  'islamic-education',
  'arabic',
  'english',
  'functional-english',
  'computer',
  'jordan-history',
]);

function normalizeSubjectLabel(value: string): string {
  return value.trim().replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ');
}

export function isSharedCoreSubject(subject: Pick<SchoolSubject, 'id' | 'name'>): boolean {
  if (SHARED_CORE_SUBJECT_IDS.has(subject.id)) return true;
  const label = normalizeSubjectLabel(subject.name);
  return [...SHARED_CORE_SUBJECT_NAMES].some(name => normalizeSubjectLabel(name) === label)
    || ['عربي', 'انجليزي', 'إنجليزي', 'انجليزي وظيفي', 'إنجليزي وظيفي', 'حاسوب'].some(
      alias => normalizeSubjectLabel(alias) === label,
    );
}

export function normalizeSchoolDirectory(value: unknown): SchoolDirectory {
  if (!value || typeof value !== 'object') return DEFAULT_SCHOOL_DIRECTORY;
  const data = value as Partial<SchoolDirectory>;
  const subjects = Array.isArray(data.subjects)
    ? data.subjects
      .filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim())
      .map(item => {
        const inferredBtec = ['business-exploration', 'business-finance'].includes(item.id);
        const educationSystem = item.educationSystem === 'academic' || item.educationSystem === 'vocational_technical'
          ? item.educationSystem
          : inferredBtec ? 'vocational_technical' as const : 'academic' as const;
        const legacySpecialization = typeof item.specialization === 'string' ? item.specialization.trim() : '';
        const specialization = educationSystem === 'vocational_technical'
          ? (['الأعمال', 'إدارة الاعمال', 'ادارة الأعمال', 'ادارة الاعمال'].includes(legacySpecialization)
            ? 'إدارة الأعمال'
            : legacySpecialization || (inferredBtec ? 'إدارة الأعمال' : ''))
          : '';
        return { id: item.id, name: item.name.trim(), educationSystem, specialization };
      })
    : DEFAULT_SCHOOL_DIRECTORY.subjects;
  const sharedSubjects = DEFAULT_SCHOOL_DIRECTORY.subjects.filter(isSharedCoreSubject);
  for (const sharedSubject of sharedSubjects) {
    if (!subjects.some(subject => isSharedCoreSubject(subject)
      && normalizeSubjectLabel(subject.name) === normalizeSubjectLabel(sharedSubject.name))) {
      subjects.push(sharedSubject);
    }
  }
  const subjectIds = new Set(subjects.map(item => item.id));
  const teachers = Array.isArray(data.teachers)
    ? data.teachers.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim())
      .map(item => ({ ...item, subjectId: subjectIds.has(item.subjectId) ? item.subjectId : '' }))
    : DEFAULT_SCHOOL_DIRECTORY.teachers;
  const schools = Array.isArray(data.schools)
    ? data.schools.filter(item => item && typeof item.id === 'string'
      && typeof item.name === 'string' && item.name.trim())
      .map(item => ({
        id: item.id,
        name: item.name.trim(),
        governorate: typeof item.governorate === 'string' ? item.governorate.trim() : '',
        active: item.active !== false,
      }))
    : DEFAULT_SCHOOL_DIRECTORY.schools;
  const cleanOptions = (value: unknown, fallback: string[]) => Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string')
      .map(item => item.trim()).filter(Boolean))]
    : fallback;
  const specializations = cleanOptions(data.specializations, DEFAULT_SCHOOL_DIRECTORY.specializations)
    .map(value => ['الأعمال', 'إدارة الاعمال', 'ادارة الأعمال', 'ادارة الاعمال'].includes(value) ? 'إدارة الأعمال' : value);
  const sections = cleanOptions(data.sections, DEFAULT_SCHOOL_DIRECTORY.sections);
  return { subjects, teachers, schools, specializations, sections };
}

const LEGACY_SUBJECT_IDS: Record<string, string> = {
  'اللغة العربية': 'arabic',
  'اللغة الإنجليزية': 'english',
  'اللغة الإنجليزية الوظيفية': 'functional-english',
  'إنجليزي وظيفي': 'functional-english',
  'انجليزي وظيفي': 'functional-english',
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
