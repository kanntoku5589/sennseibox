import ExcelJS from 'exceljs';
import {
  computeStudentAnnualAverage,
  getAssignmentById,
  getStoredGradeManagement,
  getStudentAssignmentsView,
  getStudentById,
  getTeacherSubmissionMatrix,
  isStudentAssigned,
  listAssignments,
  listStudents,
} from './db.ts';

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E3A5F' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  row.height = 24;
}

export async function buildClassExcelBuffer(filters?: { grade?: number; className?: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'まなびワークス';
  wb.created = new Date();

  const students = await listStudents(filters);
  const assignments = await listAssignments(true);
  const annualGradeData = await getStoredGradeManagement('annual', null);
  const rankMap = new Map(annualGradeData.rows.map((r) => [r.studentId, r]));

  // Sheet 1: 生徒別一覧・課題別得点
  const ws = wb.addWorksheet('クラス別成績一覧');
  const headers = [
    '学年',
    'クラス',
    '出席番号',
    '氏名',
    ...assignments.map((a) => `${a.title} (最高点)`),
    '年間平均点',
    `相対評価 (${annualGradeData.isPublished ? '公開済' : '未公開'})`,
  ];
  ws.addRow(headers);
  styleHeaderRow(ws.getRow(1));

  for (const s of students) {
    const views = await getStudentAssignmentsView(s.id);
    const viewMap = new Map(views.map((v) => [v.assignment.id, v]));
    const { annualAverage } = await computeStudentAnnualAverage(s.id);
    const rel = rankMap.get(s.id);

    const rowValues: Array<string | number | null> = [
      s.grade,
      s.className,
      s.attendanceNo,
      s.name,
      ...assignments.map((a) => {
        if (!isStudentAssigned(a, s.id)) return '対象外';
        const v = viewMap.get(a.id);
        if (!v || v.submissionCount === 0) return '未提出';
        if (v.highestScore !== null) return v.highestScore;
        return v.latestSubmission?.status === 'ungradable' ? '採点不可' : '未採点';
      }),
      annualAverage ?? '-',
      rel?.rankLetter ?? '-',
    ];
    ws.addRow(rowValues);
  }

  ws.columns.forEach((col, i) => {
    col.width = i === 3 ? 16 : i >= 4 && i < 4 + assignments.length ? 22 : 13;
  });

  // Sheet 2: クラス別集計
  const wsSum = wb.addWorksheet('クラス別集計');
  wsSum.addRow(['学年', 'クラス', '在籍数', '採点対象人数', 'クラス平均点', 'A評価人数', 'B評価人数', 'C評価人数']);
  styleHeaderRow(wsSum.getRow(1));

  const targetSummaries = annualGradeData.classSummaries.filter((c) => {
    if (filters?.grade && c.grade !== filters.grade) return false;
    if (filters?.className && c.className !== filters.className) return false;
    return true;
  });

  for (const cs of targetSummaries) {
    wsSum.addRow([
      cs.grade,
      cs.className,
      cs.studentCount,
      cs.gradedCount,
      cs.averageScore ?? '-',
      cs.countA,
      cs.countB,
      cs.countC,
    ]);
  }
  wsSum.columns.forEach((col) => {
    col.width = 15;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function buildAssignmentExcelBuffer(
  assignmentId: number,
  filters?: { grade?: number; className?: string }
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'まなびワークス';
  wb.created = new Date();

  const assignment = await getAssignmentById(assignmentId, true);
  if (!assignment) {
    throw new Error('課題が見つかりません。');
  }

  const rows = await getTeacherSubmissionMatrix(assignmentId, filters);
  const relData = await getStoredGradeManagement('assignment', assignmentId);
  const rankMap = new Map(relData.rows.map((r) => [r.studentId, r.rankLetter]));

  const ws = wb.addWorksheet('課題別提出状況');
  ws.addRow([
    '学年',
    'クラス',
    '出席番号',
    '氏名',
    '提出状況',
    '提出回数',
    '締切延長(日)',
    '有効提出期限',
    '採用点数(最高点)',
    '相対評価',
    '最新採点状態',
    '良い点',
    '改善点・採点不可理由',
  ]);
  styleHeaderRow(ws.getRow(1));

  const statusLabel = (s?: string) => {
    if (!s) return '未提出';
    if (s === 'graded') return 'AI採点済';
    if (s === 'teacher_edited') return '教員確認/修正済';
    if (s === 'ungradable') return '採点不可(要確認)';
    return '処理中';
  };

  for (const r of rows) {
    const latest = r.latestSubmission;
    ws.addRow([
      r.student.grade,
      r.student.className,
      r.student.attendanceNo,
      r.student.name,
      r.submissionCount > 0 ? '提出済' : '未提出',
      r.submissionCount,
      r.totalExtendedDays > 0 ? `+${r.totalExtendedDays}日` : 'なし',
      new Date(r.effectiveDeadline).toLocaleString('ja-JP'),
      r.highestScore ?? '-',
      rankMap.get(r.student.id) ?? '-',
      statusLabel(latest?.status),
      latest?.strengths ?? '',
      latest?.status === 'ungradable' ? latest.ungradableReason : (latest?.improvements ?? ''),
    ]);
  }

  ws.columns.forEach((col, idx) => {
    if (idx === 11 || idx === 12) col.width = 36;
    else if (idx === 7) col.width = 20;
    else if (idx === 3 || idx === 10) col.width = 16;
    else col.width = 13;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function buildStudentExcelBuffer(studentId: number): Promise<Buffer> {
  const student = await getStudentById(studentId);
  if (!student) {
    throw new Error('生徒が見つかりません。');
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = 'まなびワークス';
  wb.created = new Date();

  const { annualAverage, gradedAssignmentCount, totalAssignedCount } = await computeStudentAnnualAverage(studentId);
  const annualRel = await getStoredGradeManagement('annual', null);
  const relRow = annualRel.rows.find((r) => r.studentId === studentId);

  const wsSummary = wb.addWorksheet('生徒サマリー');
  wsSummary.addRow(['項目', '内容']);
  styleHeaderRow(wsSummary.getRow(1));
  wsSummary.addRow(['学年・クラス', `${student.grade}年${student.className}`]);
  wsSummary.addRow(['出席番号', student.attendanceNo]);
  wsSummary.addRow(['氏名', student.name]);
  wsSummary.addRow(['対象課題数', totalAssignedCount]);
  wsSummary.addRow(['採点済み課題数', gradedAssignmentCount]);
  wsSummary.addRow(['年間平均点', annualAverage ?? '-']);
  wsSummary.addRow(['年間相対評価', relRow?.rankLetter ?? '-']);
  wsSummary.columns.forEach((col, idx) => {
    col.width = idx === 0 ? 22 : 28;
  });

  const wsDetail = wb.addWorksheet('課題・再提出履歴');
  wsDetail.addRow([
    '課題名',
    '提出回数',
    '提出日時',
    '状態',
    '点数(1〜5)',
    '良い点',
    '改善点・採点不可理由',
    '提出文章',
  ]);
  styleHeaderRow(wsDetail.getRow(1));

  const views = await getStudentAssignmentsView(studentId);
  for (const v of views) {
    if (v.submissions.length === 0) {
      wsDetail.addRow([v.assignment.title, 0, '-', '未提出', '-', '', '', '']);
    } else {
      for (const sub of v.submissions) {
        const st =
          sub.status === 'graded'
            ? 'AI採点済'
            : sub.status === 'teacher_edited'
              ? '教員修正済'
              : sub.status === 'ungradable'
                ? '採点不可'
                : '保留';
        wsDetail.addRow([
          v.assignment.title,
          `${sub.attemptNumber}回目`,
          new Date(sub.submittedAt).toLocaleString('ja-JP'),
          st,
          sub.score ?? '-',
          sub.strengths,
          sub.status === 'ungradable' ? sub.ungradableReason : sub.improvements,
          sub.content,
        ]);
      }
    }
  }

  wsDetail.columns.forEach((col, idx) => {
    if (idx === 0) col.width = 28;
    else if (idx === 5 || idx === 6 || idx === 7) col.width = 36;
    else if (idx === 2) col.width = 20;
    else col.width = 14;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
