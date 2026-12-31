export type EducationSystem = 'academic' | 'vocational_technical';

export type AcademicProfile = {
  educationSystem?: EducationSystem | '';
  gradeLevel?: string;
  specialization?: string;
  section?: string;
  schoolId?: string;
};

export const EDUCATION_SYSTEM_OPTIONS: { value: EducationSystem; label: string; description: string }[] = [
  {
    value: 'academic',
    label: 'المسار الأكاديمي',
    description: 'التعليم العام من الصف الأول حتى الصف الثاني عشر.',
  },
  {
    value: 'vocational_technical',
    label: 'المسار المهني والتقني (BTEC)',
    description: 'التعليم المهني والتقني من الصف العاشر حتى الصف الثاني عشر، مع اختيار التخصص.',
  },
];

export const ACADEMIC_GRADE_OPTIONS = [
  { value: '1', label: 'الأول' },
  { value: '2', label: 'الثاني' },
  { value: '3', label: 'الثالث' },
  { value: '4', label: 'الرابع' },
  { value: '5', label: 'الخامس' },
  { value: '6', label: 'السادس' },
  { value: '7', label: 'السابع' },
  { value: '8', label: 'الثامن' },
  { value: '9', label: 'التاسع' },
  { value: '10', label: 'العاشر' },
  { value: '11', label: 'الحادي عشر' },
  { value: '12', label: 'الثاني عشر' },
] as const;

export const SCHOOL_ACADEMIC_GRADE_OPTIONS = ACADEMIC_GRADE_OPTIONS.filter(
  option => ['7', '8', '9', '10', '11', '12'].includes(option.value),
);

export const BTEC_GRADE_OPTIONS = ACADEMIC_GRADE_OPTIONS.filter(
  option => ['10', '11', '12'].includes(option.value),
);

// The current school implementation offers only these two BTEC pathways.
// Normalize the previous "الأعمال" label so existing student profiles keep working.
export const BTEC_SPECIALIZATION_OPTIONS = [
  'إدارة الأعمال',
  'تكنولوجيا المعلومات',
] as const;

export function normalizeBtecSpecialization(value?: string): string {
  const clean = (value || '').trim();
  if (['الأعمال', 'إدارة الأعمال', 'إدارة الاعمال', 'ادارة الأعمال', 'ادارة الاعمال'].includes(clean)) {
    return 'إدارة الأعمال';
  }
  if (['تكنولوجيا المعلومات', 'تقنية المعلومات'].includes(clean)) {
    return 'تكنولوجيا المعلومات';
  }
  return clean;
}

export function isBusinessBtecSpecialization(value?: string): boolean {
  return normalizeBtecSpecialization(value) === 'إدارة الأعمال';
}

export const ACADEMIC_SECTION_OPTIONS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'] as const;

export function getEducationSystemLabel(value?: string): string {
  return EDUCATION_SYSTEM_OPTIONS.find(option => option.value === value)?.label || 'لم يحدد بعد';
}

export function getGradeLabel(value?: string): string {
  const grade = ACADEMIC_GRADE_OPTIONS.find(option => option.value === value);
  return grade ? `الصف ${grade.label}` : 'لم يحدد بعد';
}

export function isAcademicProfileComplete(profile: AcademicProfile | null | undefined): boolean {
  if (!profile?.educationSystem || !profile.gradeLevel) return false;

  if (profile.educationSystem === 'academic') {
    return SCHOOL_ACADEMIC_GRADE_OPTIONS.some(option => option.value === profile.gradeLevel)
      && Boolean(profile.section?.trim());
  }

  return profile.educationSystem === 'vocational_technical'
    && BTEC_GRADE_OPTIONS.some(option => option.value === profile.gradeLevel)
    && BTEC_SPECIALIZATION_OPTIONS.includes(
      normalizeBtecSpecialization(profile.specialization) as typeof BTEC_SPECIALIZATION_OPTIONS[number],
    );
}
