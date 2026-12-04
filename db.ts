import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type {
  Assignment,
  ClassGradeSummary,
  CriterionEvaluation,
  DeadlineExtension,
  GradeManagementData,
  GradingCriterion,
  ReferenceMaterial,
  RelativeGradeRow,
  StudentAssignmentView,
  StudentGradeSummary,
  StudentRecord,
  Submission,
  SubmissionStatus,
  TeacherSubmissionRow,
} from '../src/types.ts';
import { hashPassword } from './auth.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, 'school.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    grade INTEGER NOT NULL,
    class_name TEXT NOT NULL,
    attendance_no INTEGER NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(grade, class_name, attendance_no)
  );

  CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    deadline TEXT NOT NULL,
    target_type TEXT NOT NULL CHECK(target_type IN ('all', 'specific')),
    is_transcription INTEGER NOT NULL DEFAULT 0,
    criteria_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assignment_targets (
    assignment_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    PRIMARY KEY (assignment_id, student_id),
    FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    is_public INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS deadline_extensions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    extended_days INTEGER NOT NULL DEFAULT 3,
    previous_deadline TEXT NOT NULL,
    new_deadline TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    extended_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    attempt_number INTEGER NOT NULL,
    content TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('graded', 'ungradable', 'teacher_edited', 'pending')),
    score INTEGER,
    strengths TEXT NOT NULL DEFAULT '',
    improvements TEXT NOT NULL DEFAULT '',
    ungradable_reason TEXT NOT NULL DEFAULT '',
    criteria_evaluations_json TEXT NOT NULL DEFAULT '[]',
    teacher_note TEXT NOT NULL DEFAULT '',
    graded_by TEXT,
    submitted_at TEXT NOT NULL,
    graded_at TEXT,
    FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS grade_publications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope_type TEXT NOT NULL CHECK(scope_type IN ('annual', 'assignment')),
    assignment_id INTEGER,
    a_pct INTEGER NOT NULL DEFAULT 25,
    b_pct INTEGER NOT NULL DEFAULT 50,
    c_pct INTEGER NOT NULL DEFAULT 25,
    is_published INTEGER NOT NULL DEFAULT 0,
    published_at TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE(scope_type, assignment_id),
    FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS student_relative_grades (
    publication_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    metric_score REAL,
    rank_letter TEXT CHECK(rank_letter IN ('A', 'B', 'C')),
    PRIMARY KEY (publication_id, student_id),
    FOREIGN KEY (publication_id) REFERENCES grade_publications(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  );
`);

export function getTeacherCount(): number {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM teachers').get() as { cnt: number };
  return row.cnt;
}

export function getStudentCount(): number {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number };
  return row.cnt;
}

export function needsInitialSetup(): boolean {
  const envPass = (process.env.TEACHER_PASSCODE || '').trim();
  return getTeacherCount() === 0 && !envPass;
}

export function bootstrapEnvTeacherIfConfigured(): void {
  const envPass = (process.env.TEACHER_PASSCODE || '').trim();
  if (!envPass) return;
  const existing = db.prepare('SELECT id FROM teachers WHERE teacher_id = ?').get('teacher01') as { id: number } | undefined;
  const hash = hashPassword(envPass);
  const now = new Date().toISOString();
  if (!existing) {
    db.prepare('INSERT INTO teachers (teacher_id, name, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
      'teacher01',
      '担当教員',
      hash,
      now
    );
  } else {
    db.prepare('UPDATE teachers SET password_hash = ? WHERE id = ?').run(hash, existing.id);
  }
}

export function seedInitialClassData(studentPassword: string): void {
  const count = getStudentCount();
  if (count > 0) return;

  const now = new Date();
  const isoNow = now.toISOString();
  const studentHash = hashPassword(studentPassword);

  const sampleStudents = [
    { grade: 1, className: '1組', attendanceNo: 1, name: '佐藤 陽菜' },
    { grade: 1, className: '1組', attendanceNo: 2, name: '鈴木 蓮' },
    { grade: 1, className: '1組', attendanceNo: 3, name: '高橋 葵' },
    { grade: 1, className: '1組', attendanceNo: 4, name: '田中 陽翔' },
    { grade: 1, className: '1組', attendanceNo: 5, name: '伊藤 凛' },
    { grade: 1, className: '1組', attendanceNo: 6, name: '渡辺 湊' },
    { grade: 1, className: '1組', attendanceNo: 7, name: '山本 結衣' },
    { grade: 1, className: '1組', attendanceNo: 8, name: '中村 大翔' },
    { grade: 1, className: '1組', attendanceNo: 9, name: '小林 美咲' },
    { grade: 1, className: '1組', attendanceNo: 10, name: '加藤 悠真' },
  ];

  const insertStudent = db.prepare(
    'INSERT INTO students (grade, class_name, attendance_no, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );

  const insertAll = db.transaction(() => {
    const studentIds: number[] = [];
    for (const s of sampleStudents) {
      const info = insertStudent.run(s.grade, s.className, s.attendanceNo, s.name, studentHash, isoNow);
      studentIds.push(Number(info.lastInsertRowid));
    }

    const pastDeadline = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const futureDeadline1 = new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000).toISOString();
    const futureDeadline2 = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const criteria1: GradingCriterion[] = [
      { id: 'c1', name: '心情変化の読み取り', description: 'メロスの葛藤や信頼への変化を本文に沿って説明できているか', weight: 40 },
      { id: 'c2', name: '本文の根拠の引用', description: '主張を支える具体的な場面やセリフに触れているか', weight: 30 },
      { id: 'c3', name: '文章構成・表記', description: '主語と述語が対応し、誤字脱字なくまとめられているか', weight: 30 },
    ];

    const criteria2: GradingCriterion[] = [
      { id: 't1', name: '漢字・仮名遣いの一致', description: '原文の歴史的仮名遣いや漢字を正確に書き写せているか', weight: 60 },
      { id: 't2', name: '句読点・表記の正確さ', description: '読点（、）や句点（。）の位置に抜けや誤りがないか', weight: 40 },
    ];

    const criteria3: GradingCriterion[] = [
      { id: 's1', name: '実験結果からの推論', description: '葉の表裏にワセリンを塗った実験の数値差から理由を考察できているか', weight: 50 },
      { id: 's2', name: '対照実験の意義', description: '何も塗らない葉を用意する理由を論理的に述べているか', weight: 50 },
    ];

    const insertAssignment = db.prepare(
      'INSERT INTO assignments (title, prompt, deadline, target_type, is_transcription, criteria_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );

    const a1Id = Number(
      insertAssignment.run(
        '国語：『走れメロス』心情変化と信頼の考察',
        '『走れメロス』を読み、メロスが途中で挫けそうになりながらも再び走り出した理由と、王ディオニスの心の変化について、本文の具体的な場面を挙げながら200字〜400字程度でまとめなさい。',
        pastDeadline,
        'all',
        0,
        JSON.stringify(criteria1),
        isoNow,
        isoNow
      ).lastInsertRowid
    );

    const a2Id = Number(
      insertAssignment.run(
        '古文書き写し：『竹取物語』冒頭',
        '次の『竹取物語』冒頭の一節を、漢字・歴史的仮名遣い・句読点まで一字一句正確に書き写しなさい。\n\n「今は昔、竹取の翁といふものありけり。野山にまじりて竹を取りつつ、よろづのことに使ひけり。名をば、さぬきの造となむいひける。」',
        futureDeadline1,
        'all',
        1,
        JSON.stringify(criteria2),
        isoNow,
        isoNow
      ).lastInsertRowid
    );

    const a3Id = Number(
      insertAssignment.run(
        '理科発展：植物の蒸散実験 考察まとめ',
        '葉の表側・裏側・茎それぞれにワセリンを塗った3つの条件と、何も塗らない対照実験を比較し、気孔の分布と蒸散量の関係について自分の言葉で考察を記述しなさい。',
        futureDeadline2,
        'specific',
        0,
        JSON.stringify(criteria3),
        isoNow,
        isoNow
      ).lastInsertRowid
    );

    const insertTarget = db.prepare('INSERT INTO assignment_targets (assignment_id, student_id) VALUES (?, ?)');
    for (const idx of [0, 1, 3, 6]) {
      if (studentIds[idx]) {
        insertTarget.run(a3Id, studentIds[idx]);
      }
    }

    // Add 1 sample deadline extension (+3 days) for student 10 (index 9) on Assignment 1
    const extendedDeadline = new Date(new Date(pastDeadline).getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO deadline_extensions (assignment_id, student_id, extended_days, previous_deadline, new_deadline, reason, extended_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(a1Id, studentIds[9], 3, pastDeadline, extendedDeadline, '体調不良による公欠のため', '担当教員', isoNow);

    const insertSubmission = db.prepare(`
      INSERT INTO submissions (
        assignment_id, student_id, attempt_number, content, status, score,
        strengths, improvements, ungradable_reason, criteria_evaluations_json,
        teacher_note, graded_by, submitted_at, graded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const subTime1 = new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000).toISOString();
    const subTime2 = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();

    // Student 1: 2 attempts (score 3 -> 5)
    insertSubmission.run(
      a1Id,
      studentIds[0],
      1,
      'メロスはセリヌンティウスの信頼に応えるために走り続け、最後には王様も人を信じる気持ちを取り戻しました。',
      'graded',
      3,
      '物語の主題である「信頼」を簡潔に捉えています。',
      '途中で挫けそうになった具体的な場面や本文の引用を加えるとさらに説得力が増します。',
      '',
      JSON.stringify([
        { criterionId: 'c1', criterionName: '心情変化の読み取り', score: 3, comment: '結論は合っていますが過程の説明が短いです。' },
        { criterionId: 'c2', criterionName: '本文の根拠の引用', score: 2, comment: '具体的な場面の引用が不足しています。' },
        { criterionId: 'c3', criterionName: '文章構成・表記', score: 4, comment: '読みやすく誤字もありません。' },
      ]),
      '',
      'ai',
      subTime1,
      subTime1
    );

    insertSubmission.run(
      a1Id,
      studentIds[0],
      2,
      'メロスは濁流や山賊に阻まれ「もう駄目だ」と一度は諦めかけましたが、友であるセリヌンティウスが自分を信じて待っていることを思い出し、再び立ち上がりました。また、最後まで約束を守り抜いたメロスの姿を見て、人を疑い続けていた王ディオニスも「わしも仲間にいれてくれ」と心を動かされ、人を信じる喜びを取り戻しました。',
      'graded',
      5,
      'メロスが挫折から立ち直る契機と、王の改心の場面を本文の言葉を引用しながら的確に説明できています。',
      '非常に完成度の高い回答です。段落分けや接続詞の使い方も自然で、論理的にまとまっています。',
      '',
      JSON.stringify([
        { criterionId: 'c1', criterionName: '心情変化の読み取り', score: 5, comment: '両者の心情変化を対比して深く捉えています。' },
        { criterionId: 'c2', criterionName: '本文の根拠の引用', score: 5, comment: 'セリフや場面を効果的に引用できています。' },
        { criterionId: 'c3', criterionName: '文章構成・表記', score: 5, comment: '誤字脱字がなく、構成も明確です。' },
      ]),
      '',
      'ai',
      subTime2,
      subTime2
    );

    // Students 2..7: graded submissions
    const sampleData: Array<[number, string, number, string, string]> = [
      [
        1,
        'メロスは体力も尽きかけた時、友人の信頼を裏切らないために走り切りました。王は二人の友情を見て考えを改めました。',
        4,
        'メロスの責任感と王の変化がわかりやすく述べられています。',
        '王がなぜ考えを改めたのか、本文のセリフに触れると5点に近づきます。',
      ],
      [
        2,
        'メロスは途中で水を飲んで元気を取り戻し、王様のところまで間に合いました。最後にお互いを殴り合ったのが印象的でした。',
        3,
        '印象的な場面を挙げて自分の言葉で書けています。',
        '内面の心情変化や「信頼」というテーマへの考察を深めましょう。',
      ],
      [
        3,
        '川が氾濫し山賊に襲われて絶望したメロスでしたが、フィロストラトスの言葉や泉の水によって友への信実を思い出し、太陽の沈む前に刑場へ到達しました。王はその真実の姿に打たれ、孤独な不信から解放されました。',
        5,
        '物語の転換点を押さえ、主題である「信実」と王の解放を的確に論じています。',
        '特になし。非常に優れた考察です。',
      ],
      [
        4,
        'メロスは友との約束を守るため必死に走りました。王も最後には許してくれました。',
        2,
        '大まかなあらすじは把握できています。',
        '文章量が不足しています。指定字数（200字以上）を意識して根拠を書き足しましょう。',
      ],
      [
        5,
        'メロスが走り直したのは、妹の結婚式を済ませた後の責任感と、自分を待っている親友を裏切れないという強い思いからです。王は処刑場での二人の姿を見て、人の心は信じられるものだと気づきました。',
        4,
        '行動の背景にある責任感と王の気づきがよく整理されています。',
        '本文中の具体的な表現を一つ引用できるとさらに良くなります。',
      ],
      [
        6,
        '友情が大切だと思いました。メロスはすごいと思いました。',
        2,
        '感想の方向性は課題に沿っています。',
        '感想文ではなく、本文の根拠を示した説明文として200字以上でまとめ直してください。',
      ],
    ];

    for (const [idx, text, score, str, imp] of sampleData) {
      insertSubmission.run(
        a1Id,
        studentIds[idx],
        1,
        text,
        'graded',
        score,
        str,
        imp,
        '',
        JSON.stringify([
          { criterionId: 'c1', criterionName: '心情変化の読み取り', score, comment: str },
          { criterionId: 'c2', criterionName: '本文の根拠の引用', score: Math.max(1, score - 1), comment: imp },
          { criterionId: 'c3', criterionName: '文章構成・表記', score, comment: '文末表現が統一されています。' },
        ]),
        '',
        'ai',
        subTime2,
        subTime2
      );
    }

    // Student 8 (index 7): ungradable example so teacher review alert is immediately visible!
    insertSubmission.run(
      a1Id,
      studentIds[7],
      1,
      'あああテスト未入力',
      'ungradable',
      null,
      '',
      '',
      '提出文章がテスト文字列であり、課題に対する回答としての内容が読み取れないため採点できません。',
      JSON.stringify([]),
      '',
      'ai',
      subTime2,
      subTime2
    );

    // Assignment 2 (transcription): 3 submissions
    insertSubmission.run(
      a2Id,
      studentIds[0],
      1,
      '今は昔、竹取の翁といふものありけり。野山にまじりて竹を取りつつ、よろづのことに使ひけり。名をば、さぬきの造となむいひける。',
      'graded',
      5,
      '漢字、歴史的仮名遣い、句読点まで一字一句正確に書き写せています。',
      '誤りはありません。完璧な書き写しです。',
      '',
      JSON.stringify([
        { criterionId: 't1', criterionName: '漢字・仮名遣いの一致', score: 5, comment: '歴史的仮名遣い（といふ、使ひ、なむ）まで完全一致しています。' },
        { criterionId: 't2', criterionName: '句読点・表記の正確さ', score: 5, comment: '句読点の位置も正確です。' },
      ]),
      '',
      'ai',
      subTime2,
      subTime2
    );

    insertSubmission.run(
      a2Id,
      studentIds[1],
      1,
      '今は昔、竹取の翁という者ありけり。野山にまじりて竹を取りつつ、よろづのことに使いけり。名をば、さぬきの造となむいひける。',
      'graded',
      3,
      '全体の文脈と多くの表記は正しく書き写せています。',
      '「といふ」「使ひけり」の歴史的仮名遣いが現代仮名遣い（「という」「使いけり」）になっており、「もの」が漢字「者」になっています。',
      '',
      JSON.stringify([
        { criterionId: 't1', criterionName: '漢字・仮名遣いの一致', score: 3, comment: '3箇所の表記揺れ・仮名遣いの誤りがあります。' },
        { criterionId: 't2', criterionName: '句読点・表記の正確さ', score: 4, comment: '句読点は正しく打てています。' },
      ]),
      '',
      'ai',
      subTime2,
      subTime2
    );

    insertSubmission.run(
      a2Id,
      studentIds[3],
      1,
      '今は昔、竹取の翁といふものありけり。野山にまじりて竹を取りつつ、よろづのことに使ひけり。名をば、さぬきの造となんいひける。',
      'graded',
      4,
      'ほぼ正確に書き写せており、句読点も適切です。',
      '末尾の「となむ」が「となん」になっています。原文通りに修正すると満点になります。',
      '',
      JSON.stringify([
        { criterionId: 't1', criterionName: '漢字・仮名遣いの一致', score: 4, comment: '1箇所のみ「なむ」が「なん」になっています。' },
        { criterionId: 't2', criterionName: '句読点・表記の正確さ', score: 5, comment: '句読点は完全一致です。' },
      ]),
      '',
      'ai',
      subTime2,
      subTime2
    );
  });

  insertAll();
}

export function listClasses(): Array<{ grade: number; className: string }> {
  const rows = db
    .prepare('SELECT DISTINCT grade, class_name as className FROM students ORDER BY grade ASC, class_name ASC')
    .all() as Array<{ grade: number; className: string }>;
  return rows;
}

export function listStudents(filters?: { grade?: number; className?: string }): StudentRecord[] {
  let sql = 'SELECT id, grade, class_name as className, attendance_no as attendanceNo, name, created_at as createdAt FROM students WHERE 1=1';
  const params: Array<string | number> = [];
  if (filters?.grade) {
    sql += ' AND grade = ?';
    params.push(filters.grade);
  }
  if (filters?.className) {
    sql += ' AND class_name = ?';
    params.push(filters.className);
  }
  sql += ' ORDER BY grade ASC, class_name ASC, attendance_no ASC';
  return db.prepare(sql).all(...params) as StudentRecord[];
}

export function getStudentById(studentId: number): StudentRecord | null {
  const row = db
    .prepare('SELECT id, grade, class_name as className, attendance_no as attendanceNo, name, created_at as createdAt FROM students WHERE id = ?')
    .get(studentId) as StudentRecord | undefined;
  return row ?? null;
}

function mapAssignmentRow(row: {
  id: number;
  title: string;
  prompt: string;
  deadline: string;
  target_type: 'all' | 'specific';
  is_transcription: number;
  criteria_json: string;
  created_at: string;
  updated_at: string;
}, includePrivateMaterials: boolean): Assignment {
  const targetRows = db
    .prepare('SELECT student_id FROM assignment_targets WHERE assignment_id = ?')
    .all(row.id) as Array<{ student_id: number }>;

  const matSql = includePrivateMaterials
    ? 'SELECT id, assignment_id as assignmentId, original_name as originalName, mime_type as mimeType, size_bytes as sizeBytes, is_public as isPublicInt, created_at as createdAt FROM materials WHERE assignment_id = ? ORDER BY id ASC'
    : 'SELECT id, assignment_id as assignmentId, original_name as originalName, mime_type as mimeType, size_bytes as sizeBytes, is_public as isPublicInt, created_at as createdAt FROM materials WHERE assignment_id = ? AND is_public = 1 ORDER BY id ASC';

  const matRows = db.prepare(matSql).all(row.id) as Array<{
    id: number;
    assignmentId: number;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    isPublicInt: number;
    createdAt: string;
  }>;

  const materials: ReferenceMaterial[] = matRows.map((m) => ({
    id: m.id,
    assignmentId: m.assignmentId,
    originalName: m.originalName,
    mimeType: m.mimeType,
    sizeBytes: m.sizeBytes,
    isPublic: m.isPublicInt === 1,
    createdAt: m.createdAt,
  }));

  let criteria: GradingCriterion[] = [];
  try {
    criteria = JSON.parse(row.criteria_json) as GradingCriterion[];
  } catch {
    criteria = [];
  }

  return {
    id: row.id,
    title: row.title,
    prompt: row.prompt,
    deadline: row.deadline,
    targetType: row.target_type,
    targetStudentIds: targetRows.map((t) => t.student_id),
    isTranscription: row.is_transcription === 1,
    criteria,
    materials,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listAssignments(includePrivateMaterials: boolean): Assignment[] {
  const rows = db
    .prepare('SELECT * FROM assignments ORDER BY created_at DESC, id DESC')
    .all() as Array<{
      id: number;
      title: string;
      prompt: string;
      deadline: string;
      target_type: 'all' | 'specific';
      is_transcription: number;
      criteria_json: string;
      created_at: string;
      updated_at: string;
    }>;
  return rows.map((r) => mapAssignmentRow(r, includePrivateMaterials));
}

export function getAssignmentById(id: number, includePrivateMaterials: boolean): Assignment | null {
  const row = db.prepare('SELECT * FROM assignments WHERE id = ?').get(id) as
    | {
        id: number;
        title: string;
        prompt: string;
        deadline: string;
        target_type: 'all' | 'specific';
        is_transcription: number;
        criteria_json: string;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return mapAssignmentRow(row, includePrivateMaterials);
}

export function isStudentAssigned(assignment: Assignment, studentId: number): boolean {
  if (assignment.targetType === 'all') return true;
  return assignment.targetStudentIds.includes(studentId);
}

function mapSubmissionRow(row: {
  id: number;
  assignment_id: number;
  student_id: number;
  attempt_number: number;
  content: string;
  status: SubmissionStatus;
  score: number | null;
  strengths: string;
  improvements: string;
  ungradable_reason: string;
  criteria_evaluations_json: string;
  teacher_note: string;
  graded_by: 'ai' | 'teacher' | null;
  submitted_at: string;
  graded_at: string | null;
}): Submission {
  let criteriaEvaluations: CriterionEvaluation[] = [];
  try {
    criteriaEvaluations = JSON.parse(row.criteria_evaluations_json) as CriterionEvaluation[];
  } catch {
    criteriaEvaluations = [];
  }
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    studentId: row.student_id,
    attemptNumber: row.attempt_number,
    content: row.content,
    status: row.status,
    score: row.score,
    strengths: row.strengths,
    improvements: row.improvements,
    ungradableReason: row.ungradable_reason,
    criteriaEvaluations,
    teacherNote: row.teacher_note,
    gradedBy: row.graded_by,
    submittedAt: row.submitted_at,
    gradedAt: row.graded_at,
  };
}

export function getExtensionsForStudentAssignment(assignmentId: number, studentId: number): DeadlineExtension[] {
  return db
    .prepare(
      `SELECT id, assignment_id as assignmentId, student_id as studentId, extended_days as extendedDays,
              previous_deadline as previousDeadline, new_deadline as newDeadline, reason,
              extended_by_name as extendedByName, created_at as createdAt
       FROM deadline_extensions
       WHERE assignment_id = ? AND student_id = ?
       ORDER BY id ASC`
    )
    .all(assignmentId, studentId) as DeadlineExtension[];
}

export function getEffectiveDeadline(baseDeadline: string, extensions: DeadlineExtension[]): string {
  if (extensions.length === 0) return baseDeadline;
  return extensions[extensions.length - 1].newDeadline;
}

export function getSubmissionsForStudentAssignment(assignmentId: number, studentId: number): Submission[] {
  const rows = db
    .prepare('SELECT * FROM submissions WHERE assignment_id = ? AND student_id = ? ORDER BY attempt_number DESC')
    .all(assignmentId, studentId) as Array<Parameters<typeof mapSubmissionRow>[0]>;
  return rows.map(mapSubmissionRow);
}

export function getSubmissionById(submissionId: number): Submission | null {
  const row = db.prepare('SELECT * FROM submissions WHERE id = ?').get(submissionId) as
    | Parameters<typeof mapSubmissionRow>[0]
    | undefined;
  return row ? mapSubmissionRow(row) : null;
}

export function getHighestScore(submissions: Submission[]): number | null {
  const validScores = submissions
    .filter((s) => (s.status === 'graded' || s.status === 'teacher_edited') && typeof s.score === 'number')
    .map((s) => s.score as number);
  if (validScores.length === 0) return null;
  return Math.max(...validScores);
}

export function getTeacherSubmissionMatrix(
  assignmentId: number,
  filters?: { grade?: number; className?: string }
): TeacherSubmissionRow[] {
  const assignment = getAssignmentById(assignmentId, true);
  if (!assignment) return [];

  const students = listStudents(filters);
  const results: TeacherSubmissionRow[] = [];

  for (const student of students) {
    const assigned = isStudentAssigned(assignment, student.id);
    if (!assigned) continue;

    const extensions = getExtensionsForStudentAssignment(assignmentId, student.id);
    const effectiveDeadline = getEffectiveDeadline(assignment.deadline, extensions);
    const totalExtendedDays = extensions.reduce((acc, e) => acc + e.extendedDays, 0);
    const allSubmissions = getSubmissionsForStudentAssignment(assignmentId, student.id);
    const latestSubmission = allSubmissions[0] ?? null;
    const highestScore = getHighestScore(allSubmissions);
    const needsReview = latestSubmission?.status === 'ungradable';

    results.push({
      student,
      isAssigned: assigned,
      effectiveDeadline,
      extensionCount: extensions.length,
      totalExtendedDays,
      extensions,
      submissionCount: allSubmissions.length,
      highestScore,
      latestSubmission,
      allSubmissions,
      needsReview,
    });
  }

  return results;
}

export function getStudentAssignmentsView(studentId: number): StudentAssignmentView[] {
  const assignments = listAssignments(false);
  const nowMs = Date.now();
  const views: StudentAssignmentView[] = [];

  for (const assignment of assignments) {
    if (!isStudentAssigned(assignment, studentId)) continue;
    const extensions = getExtensionsForStudentAssignment(assignment.id, studentId);
    const effectiveDeadline = getEffectiveDeadline(assignment.deadline, extensions);
    const totalExtendedDays = extensions.reduce((acc, e) => acc + e.extendedDays, 0);
    const submissions = getSubmissionsForStudentAssignment(assignment.id, studentId);
    const latestSubmission = submissions[0] ?? null;
    const highestScore = getHighestScore(submissions);
    const isPastDeadline = new Date(effectiveDeadline).getTime() < nowMs;

    views.push({
      assignment,
      effectiveDeadline,
      isExtended: extensions.length > 0,
      totalExtendedDays,
      extensions,
      isPastDeadline,
      submissionCount: submissions.length,
      highestScore,
      latestSubmission,
      submissions,
    });
  }

  return views;
}

export function computeStudentAnnualAverage(studentId: number): {
  annualAverage: number | null;
  gradedAssignmentCount: number;
  totalAssignedCount: number;
} {
  const views = getStudentAssignmentsView(studentId);
  const gradedScores = views.map((v) => v.highestScore).filter((s): s is number => s !== null);
  if (gradedScores.length === 0) {
    return {
      annualAverage: null,
      gradedAssignmentCount: 0,
      totalAssignedCount: views.length,
    };
  }
  const sum = gradedScores.reduce((a, b) => a + b, 0);
  const avg = Math.round((sum / gradedScores.length) * 100) / 100;
  return {
    annualAverage: avg,
    gradedAssignmentCount: gradedScores.length,
    totalAssignedCount: views.length,
  };
}

export function calculateRelativeGrades(params: {
  scopeType: 'annual' | 'assignment';
  assignmentId: number | null;
  aPct: number;
  bPct: number;
  cPct: number;
  publish?: boolean;
}): GradeManagementData {
  const { scopeType, assignmentId, aPct, bPct, cPct } = params;
  const nowIso = new Date().toISOString();

  const allStudents = listStudents();
  const assignment = scopeType === 'assignment' && assignmentId ? getAssignmentById(assignmentId, true) : null;

  const eligibleRows: Array<{
    student: StudentRecord;
    metricScore: number | null;
  }> = [];

  for (const student of allStudents) {
    if (scopeType === 'assignment') {
      if (!assignment || !isStudentAssigned(assignment, student.id)) continue;
      const subs = getSubmissionsForStudentAssignment(assignment.id, student.id);
      const hi = getHighestScore(subs);
      eligibleRows.push({ student, metricScore: hi });
    } else {
      const { annualAverage } = computeStudentAnnualAverage(student.id);
      eligibleRows.push({ student, metricScore: annualAverage });
    }
  }

  // Sort scored students descending
  const scored = eligibleRows
    .filter((r) => r.metricScore !== null)
    .sort((x, y) => {
      const diff = (y.metricScore as number) - (x.metricScore as number);
      if (diff !== 0) return diff;
      if (x.student.grade !== y.student.grade) return x.student.grade - y.student.grade;
      if (x.student.className !== y.student.className) return x.student.className.localeCompare(y.student.className);
      return x.student.attendanceNo - y.student.attendanceNo;
    });

  const totalScored = scored.length;
  const countA = Math.round((totalScored * aPct) / 100);
  const countB = Math.round((totalScored * bPct) / 100);
  const rankMap = new Map<number, 'A' | 'B' | 'C'>();

  scored.forEach((item, idx) => {
    let rank: 'A' | 'B' | 'C' = 'C';
    if (idx < countA) {
      rank = 'A';
    } else if (idx < countA + countB) {
      rank = 'B';
    }
    rankMap.set(item.student.id, rank);
  });

  // Upsert grade_publications & student_relative_grades
  const existingPub = (
    scopeType === 'annual'
      ? db.prepare("SELECT * FROM grade_publications WHERE scope_type = 'annual' AND assignment_id IS NULL").get()
      : db.prepare("SELECT * FROM grade_publications WHERE scope_type = 'assignment' AND assignment_id = ?").get(assignmentId)
  ) as { id: number; is_published: number; published_at: string | null } | undefined;

  let pubId: number;
  let isPublished = existingPub ? existingPub.is_published === 1 : false;
  let publishedAt = existingPub?.published_at ?? null;

  if (typeof params.publish === 'boolean') {
    isPublished = params.publish;
    publishedAt = params.publish ? nowIso : null;
  }

  if (!existingPub) {
    const info = db
      .prepare(
        'INSERT INTO grade_publications (scope_type, assignment_id, a_pct, b_pct, c_pct, is_published, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        scopeType,
        scopeType === 'assignment' ? assignmentId : null,
        aPct,
        bPct,
        cPct,
        isPublished ? 1 : 0,
        publishedAt,
        nowIso
      );
    pubId = Number(info.lastInsertRowid);
  } else {
    pubId = existingPub.id;
    db.prepare(
      'UPDATE grade_publications SET a_pct = ?, b_pct = ?, c_pct = ?, is_published = ?, published_at = ?, updated_at = ? WHERE id = ?'
    ).run(aPct, bPct, cPct, isPublished ? 1 : 0, publishedAt, nowIso, pubId);
  }

  const replaceGrades = db.transaction(() => {
    db.prepare('DELETE FROM student_relative_grades WHERE publication_id = ?').run(pubId);
    const ins = db.prepare(
      'INSERT INTO student_relative_grades (publication_id, student_id, metric_score, rank_letter) VALUES (?, ?, ?, ?)'
    );
    for (const r of eligibleRows) {
      const rank = r.metricScore !== null ? (rankMap.get(r.student.id) ?? 'C') : null;
      ins.run(pubId, r.student.id, r.metricScore, rank);
    }
  });
  replaceGrades();

  const rows: RelativeGradeRow[] = eligibleRows.map((r) => ({
    studentId: r.student.id,
    grade: r.student.grade,
    className: r.student.className,
    attendanceNo: r.student.attendanceNo,
    name: r.student.name,
    metricScore: r.metricScore,
    rankLetter: r.metricScore !== null ? (rankMap.get(r.student.id) ?? 'C') : null,
  }));

  const classMap = new Map<string, { grade: number; className: string; items: RelativeGradeRow[] }>();
  for (const row of rows) {
    const key = `${row.grade}-${row.className}`;
    if (!classMap.has(key)) {
      classMap.set(key, { grade: row.grade, className: row.className, items: [] });
    }
    classMap.get(key)!.items.push(row);
  }

  const classSummaries: ClassGradeSummary[] = Array.from(classMap.values()).map((grp) => {
    const graded = grp.items.filter((i) => i.metricScore !== null);
    const avg =
      graded.length > 0
        ? Math.round((graded.reduce((acc, i) => acc + (i.metricScore as number), 0) / graded.length) * 100) / 100
        : null;
    return {
      grade: grp.grade,
      className: grp.className,
      studentCount: grp.items.length,
      gradedCount: graded.length,
      averageScore: avg,
      countA: graded.filter((i) => i.rankLetter === 'A').length,
      countB: graded.filter((i) => i.rankLetter === 'B').length,
      countC: graded.filter((i) => i.rankLetter === 'C').length,
    };
  });

  return {
    scopeType,
    assignmentId: scopeType === 'assignment' ? assignmentId : null,
    aPct,
    bPct,
    cPct,
    isPublished,
    publishedAt,
    rows,
    classSummaries,
  };
}

export function getStoredGradeManagement(scopeType: 'annual' | 'assignment', assignmentId: number | null): GradeManagementData {
  const existingPub = (
    scopeType === 'annual'
      ? db.prepare("SELECT * FROM grade_publications WHERE scope_type = 'annual' AND assignment_id IS NULL").get()
      : db.prepare("SELECT * FROM grade_publications WHERE scope_type = 'assignment' AND assignment_id = ?").get(assignmentId)
  ) as { id: number; a_pct: number; b_pct: number; c_pct: number } | undefined;

  return calculateRelativeGrades({
    scopeType,
    assignmentId,
    aPct: existingPub?.a_pct ?? 25,
    bPct: existingPub?.b_pct ?? 50,
    cPct: existingPub?.c_pct ?? 25,
  });
}

export function getStudentGradeSummary(studentId: number): StudentGradeSummary {
  const { annualAverage, gradedAssignmentCount, totalAssignedCount } = computeStudentAnnualAverage(studentId);

  const pubAnnual = db
    .prepare(
      `SELECT g.rank_letter as rankLetter, g.metric_score as metricScore, p.published_at as publishedAt
       FROM grade_publications p
       JOIN student_relative_grades g ON g.publication_id = p.id
       WHERE p.scope_type = 'annual' AND p.is_published = 1 AND g.student_id = ? AND g.rank_letter IS NOT NULL`
    )
    .get(studentId) as { rankLetter: 'A' | 'B' | 'C'; metricScore: number | null; publishedAt: string | null } | undefined;

  const pubAssignments = db
    .prepare(
      `SELECT p.assignment_id as assignmentId, a.title as assignmentTitle, g.rank_letter as rankLetter,
              g.metric_score as metricScore, p.published_at as publishedAt
       FROM grade_publications p
       JOIN student_relative_grades g ON g.publication_id = p.id
       JOIN assignments a ON a.id = p.assignment_id
       WHERE p.scope_type = 'assignment' AND p.is_published = 1 AND g.student_id = ? AND g.rank_letter IS NOT NULL
       ORDER BY a.created_at DESC`
    )
    .all(studentId) as Array<{
    assignmentId: number;
    assignmentTitle: string;
    rankLetter: 'A' | 'B' | 'C';
    metricScore: number | null;
    publishedAt: string | null;
  }>;

  return {
    annualAverage,
    gradedAssignmentCount,
    totalAssignedCount,
    publishedAnnualGrade: pubAnnual ?? null,
    publishedAssignmentGrades: pubAssignments,
  };
}
