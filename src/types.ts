export type UserRole = 'teacher' | 'student';

export interface AuthUser {
  id: number;
  role: UserRole;
  name: string;
  teacherId?: string;
  grade?: number;
  className?: string;
  attendanceNo?: number;
}

export interface StudentRecord {
  id: number;
  grade: number;
  className: string;
  attendanceNo: number;
  name: string;
  createdAt: string;
}

export interface GradingCriterion {
  id: string;
  name: string;
  description: string;
  weight: number;
}

export interface ReferenceMaterial {
  id: number;
  assignmentId: number;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  isPublic: boolean;
  createdAt: string;
}

export interface Assignment {
  id: number;
  title: string;
  prompt: string;
  deadline: string;
  targetType: 'all' | 'specific';
  targetStudentIds: number[];
  isTranscription: boolean;
  criteria: GradingCriterion[];
  materials: ReferenceMaterial[];
  createdAt: string;
  updatedAt: string;
}

export interface CriterionEvaluation {
  criterionId: string;
  criterionName: string;
  score: number; // 1 to 5
  comment: string;
}

export type SubmissionStatus = 'graded' | 'ungradable' | 'teacher_edited' | 'pending';

export interface Submission {
  id: number;
  assignmentId: number;
  studentId: number;
  attemptNumber: number;
  content: string;
  status: SubmissionStatus;
  score: number | null;
  strengths: string;
  improvements: string;
  ungradableReason: string;
  criteriaEvaluations: CriterionEvaluation[];
  teacherNote: string;
  gradedBy: 'ai' | 'teacher' | null;
  submittedAt: string;
  gradedAt: string | null;
}

export interface DeadlineExtension {
  id: number;
  assignmentId: number;
  studentId: number;
  extendedDays: number;
  previousDeadline: string;
  newDeadline: string;
  reason: string;
  extendedByName: string;
  createdAt: string;
}

export interface TeacherSubmissionRow {
  student: StudentRecord;
  isAssigned: boolean;
  effectiveDeadline: string;
  extensionCount: number;
  totalExtendedDays: number;
  extensions: DeadlineExtension[];
  submissionCount: number;
  highestScore: number | null;
  latestSubmission: Submission | null;
  allSubmissions: Submission[];
  needsReview: boolean;
}

export interface StudentAssignmentView {
  assignment: Assignment;
  effectiveDeadline: string;
  isExtended: boolean;
  totalExtendedDays: number;
  extensions: DeadlineExtension[];
  isPastDeadline: boolean;
  submissionCount: number;
  highestScore: number | null;
  latestSubmission: Submission | null;
  submissions: Submission[];
}

export interface RelativeGradeRow {
  studentId: number;
  grade: number;
  className: string;
  attendanceNo: number;
  name: string;
  metricScore: number | null;
  rankLetter: 'A' | 'B' | 'C' | null;
}

export interface ClassGradeSummary {
  grade: number;
  className: string;
  studentCount: number;
  gradedCount: number;
  averageScore: number | null;
  countA: number;
  countB: number;
  countC: number;
}

export interface GradeManagementData {
  scopeType: 'annual' | 'assignment';
  assignmentId: number | null;
  aPct: number;
  bPct: number;
  cPct: number;
  isPublished: boolean;
  publishedAt: string | null;
  rows: RelativeGradeRow[];
  classSummaries: ClassGradeSummary[];
}

export interface StudentGradeSummary {
  annualAverage: number | null;
  gradedAssignmentCount: number;
  totalAssignedCount: number;
  publishedAnnualGrade: {
    rankLetter: 'A' | 'B' | 'C';
    metricScore: number | null;
    publishedAt: string | null;
  } | null;
  publishedAssignmentGrades: Array<{
    assignmentId: number;
    assignmentTitle: string;
    rankLetter: 'A' | 'B' | 'C';
    metricScore: number | null;
    publishedAt: string | null;
  }>;
}
