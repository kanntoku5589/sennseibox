import ExcelJS from 'exceljs';
import type { GradeManagementSettings } from '../src/types.ts';
import { getSupabase } from './db.ts';

const DEFAULT_GRADE_SETTINGS: GradeManagementSettings = {
  classId: 0,
  relativeWeights: {
    knowledge: 34,
    thinking: 33,
    attitude: 33,
  },
  gradeThresholds: {
    A: 80,
    B: 60,
    C: 40,
  },
};

export async function getGradeManagementForClass(
  classId: number
): Promise<GradeManagementSettings> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('grade_management')
    .select('settings_json')
    .eq('class_id', classId)
    .maybeSingle();

  if (error || !data?.settings_json) {
    return { ...DEFAULT_GRADE_SETTINGS, classId };
  }

  try {
    const parsed =
      typeof data.settings_json === 'string'
        ? JSON.parse(data.settings_json)
        : data.settings_json;
    return {
      ...DEFAULT_GRADE_SETTINGS,
      ...parsed,
      classId,
      relativeWeights: {
        ...DEFAULT_GRADE_SETTINGS.relativeWeights,
        ...(parsed?.relativeWeights ?? {}),
      },
      gradeThresholds: {
        ...DEFAULT_GRADE_SETTINGS.gradeThresholds,
        ...(parsed?.gradeThresholds ?? {}),
      },
    };
  } catch {
    return { ...DEFAULT_GRADE_SETTINGS, classId };
  }
}

export async function buildClassGradebookWorkbook(classId: number): Promise<Buffer> {
  const supabase = getSupabase();

  const [{ data: classRow }, { data: students }, { data: assignments }, { data: submissions }] =
    await Promise.all([
      supabase.from('classes').select('id, name').eq('id', classId).maybeSingle(),
      supabase
        .from('students')
        .select('id, student_number, name')
        .eq('class_id', classId)
        .order('student_number', { ascending: true }),
      supabase
        .from('assignments')
        .select('id, title, max_score')
        .eq('class_id', classId)
        .order('id', { ascending: true }),
      supabase
        .from('submissions')
        .select('id, student_id, assignment_id, score, ai_score, status')
        .order('id', { ascending: true }),
    ]);

  const settings = await getGradeManagementForClass(classId);

  const workbook = new ExcelJS.Workbook();
  const sheetTitle = String(classRow?.name || `Class_${classId}`).slice(0, 31);
  const sheet = workbook.addWorksheet(sheetTitle);

  const assignmentList = assignments ?? [];
  const studentList = students ?? [];
  const submissionList = submissions ?? [];

  const scoreMap = new Map<string, number | null>();
  for (const sub of submissionList) {
    const key = `${sub.student_id}:${sub.assignment_id}`;
    const finalScore =
      typeof sub.score === 'number'
        ? sub.score
        : typeof sub.ai_score === 'number'
          ? sub.ai_score
          : null;
    scoreMap.set(key, finalScore);
  }

  const headers = [
    '出席番号',
    '氏名',
    ...assignmentList.map((a) => `${a.title} (${a.max_score ?? 100}点)`),
    '平均点',
    '評定目安',
  ];
  sheet.addRow(headers);

  for (const st of studentList) {
    const scores: number[] = [];
    const assignmentCells = assignmentList.map((a) => {
      const val = scoreMap.get(`${st.id}:${a.id}`);
      if (typeof val === 'number' && Number.isFinite(val)) {
        scores.push(val);
        return val;
      }
      return '';
    });

    const avg =
      scores.length > 0
        ? Math.round((scores.reduce((acc, n) => acc + n, 0) / scores.length) * 10) / 10
        : null;

    let rank = '-';
    if (avg !== null) {
      if (avg >= settings.gradeThresholds.A) rank = 'A';
      else if (avg >= settings.gradeThresholds.B) rank = 'B';
      else if (avg >= settings.gradeThresholds.C) rank = 'C';
      else rank = 'D';
    }

    sheet.addRow([st.student_number ?? '', st.name ?? '', ...assignmentCells, avg ?? '', rank]);
  }

  sheet.columns.forEach((col) => {
    col.width = 18;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
