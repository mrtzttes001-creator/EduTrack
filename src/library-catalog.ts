export type LibraryEducationSystem = 'academic' | 'vocational_technical';

export const BTEC_LIBRARY_SUBJECTS = [
  'التربية الإسلامية',
  'اللغة العربية',
  'اللغة الإنجليزية',
  'اللغة الإنجليزية الوظيفية',
  'الحاسوب',
  'تاريخ الأردن',
] as const;

/**
 * Jordanian academic school subjects, organized by the student's exact grade.
 * The lists follow the National Center for Curriculum Development textbook
 * catalog; Grade 12 contains the published academic subject choices.
 */
export const ACADEMIC_LIBRARY_SUBJECTS: Record<string, readonly string[]> = {
  '7': [
    'التربية الإسلامية',
    'اللغة العربية',
    'الدراسات الاجتماعية',
    'الرياضيات',
    'العلوم',
    'اللغة الإنجليزية',
    'المهارات الرقمية',
    'الثقافة المالية',
    'التربية المهنية',
    'التربية الفنية والموسيقية والمسرحية',
    'التربية الرياضية',
  ],
  '8': [
    'التربية الإسلامية',
    'اللغة العربية',
    'الدراسات الاجتماعية',
    'الرياضيات',
    'العلوم',
    'اللغة الإنجليزية',
    'المهارات الرقمية',
    'الثقافة المالية',
    'التربية المهنية',
    'التربية الفنية والموسيقية والمسرحية',
    'التربية الرياضية',
  ],
  '9': [
    'التربية الإسلامية',
    'اللغة العربية',
    'اللغة الإنجليزية',
    'الرياضيات',
    'العلوم الحياتية',
    'الفيزياء',
    'الكيمياء',
    'علوم الأرض والبيئة',
    'التاريخ',
    'الجغرافيا',
    'التربية الوطنية والمدنية',
    'المهارات الرقمية',
    'الثقافة المالية',
    'التربية المهنية',
    'التربية الرياضية',
  ],
  '10': [
    'التربية الإسلامية',
    'اللغة العربية',
    'اللغة الإنجليزية',
    'الرياضيات',
    'العلوم الحياتية',
    'الفيزياء',
    'الكيمياء',
    'علوم الأرض والبيئة',
    'التاريخ',
    'الجغرافيا',
    'التربية الوطنية والمدنية',
    'المهارات الرقمية',
    'الثقافة المالية',
    'التربية المهنية',
    'التربية الفنية والموسيقية والمسرحية',
    'التربية الرياضية',
  ],
  '11': [
    'التربية الإسلامية',
    'اللغة العربية',
    'اللغة الإنجليزية',
    'الرياضيات',
    'الفيزياء',
    'الكيمياء',
    'العلوم الحياتية',
    'علوم الأرض والبيئة',
    'تاريخ الأردن',
    'الثقافة المالية',
  ],
  '12': [
    'التربية الإسلامية',
    'اللغة العربية - الأدب',
    'اللغة العربية - النحو والصرف وموسيقا الشعر',
    'اللغة الإنجليزية',
    'الرياضيات',
    'رياضيات الأعمال',
    'الفيزياء',
    'الكيمياء',
    'العلوم الحياتية',
    'علوم الأرض والبيئة',
    'الجغرافيا',
    'التاريخ',
    'الفلسفة',
    'علوم النفس والاجتماع',
    'المهارات الرقمية',
    'الثقافة المالية',
  ],
};

export function getLibrarySubjectNames(
  educationSystem: LibraryEducationSystem,
  gradeLevel: string,
): string[] {
  if (educationSystem !== 'academic' && educationSystem !== 'vocational_technical') return [];
  if (educationSystem === 'vocational_technical') {
    return ['10', '11', '12'].includes(gradeLevel) ? [...BTEC_LIBRARY_SUBJECTS] : [];
  }
  return ['7', '8', '9', '10', '11', '12'].includes(gradeLevel)
    ? [...(ACADEMIC_LIBRARY_SUBJECTS[gradeLevel] || [])]
    : [];
}

export function isValidLibraryTarget(educationSystem: string, gradeLevel: string): boolean {
  return getLibrarySubjectNames(
    educationSystem as LibraryEducationSystem,
    gradeLevel,
  ).length > 0;
}

export function isLibrarySubjectAllowed(
  educationSystem: string,
  gradeLevel: string,
  subject: string,
): boolean {
  return getLibrarySubjectNames(
    educationSystem as LibraryEducationSystem,
    gradeLevel,
  ).includes(subject);
}
