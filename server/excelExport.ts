import ExcelJS from 'exceljs';
import {
  getAssignmentById,
  getTeacherSubmissionMatrix,
} from './db.ts';

export async function buildAssignmentExcelBuffer(
  assignmentId: number,
  filters?: { grade?: number; className?: string }
): Promise<Buffer> {
  const assignment = await getAssignmentById(assignmentId, true);
  if (!assignment) {
    throw new Error('指定された課題が見つかりません。');
  }

  const matrix = await getTeacherSubmissionMatrix(assignmentId, filters);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('提出・採点一覧');

  const criteriaHeaders = assignment.criteria.map((c) => `${c.name}（1〜5）`);

  sheet.addRow([
    '学年',
    'クラス',
    '出席番号',
    '氏名',
    '提出状況',
    '提出回数',
    '最高点',
    '最新点',
    '期限延長日数',
    ...criteriaHeaders,
    'AI/教員 良い点',
    'AI/教員 改善点',
    '教員メモ',
  ]);

  for (const row of matrix) {
    const latest = row.latestSubmission;
    const statusLabel = !latest
      ? '未提出'
      : latest.status === 'ungradable'
        ? '要確認（採点不能）'
        : latest.status === 'teacher_edited'
          ? '教員修正済'
          : '採点済';

    const evalMap = new Map<string, number | null>();
    for (const ev of latest?.criteriaEvaluations ?? []) {
      evalMap.set(ev.criterionId, ev.score);
    }
    const criterionCells = assignment.criteria.map((c) => evalMap.get(c.id) ?? '');

    sheet.addRow([
      row.student.grade,
      row.student.className,
      row.student.attendanceNo,
      row.student.name,
      statusLabel,
      row.submissionCount,
      row.highestScore ?? '',
      latest?.score ?? '',
      row.totalExtendedDays,
      ...criterionCells,
      latest?.strengths ?? '',
      latest?.improvements ?? '',
      latest?.teacherNote ?? '',
    ]);
  }

  sheet.columns.forEach((col) => {
    col.width = 18;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
