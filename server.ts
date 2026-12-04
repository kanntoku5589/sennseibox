import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import type { AuthUser, GradingCriterion, Submission } from './src/types.ts';
import { gradeSubmissionWithAi } from './server/aiGrading.ts';
import {
  type AuthedRequest,
  hashPassword,
  requireAuth,
  requireStudent,
  requireTeacher,
  signToken,
  verifyPassword,
} from './server/auth.ts';
import {
  bootstrapEnvTeacherIfConfigured,
  calculateRelativeGrades,
  db,
  getAssignmentById,
  getEffectiveDeadline,
  getExtensionsForStudentAssignment,
  getHighestScore,
  getStoredGradeManagement,
  getStudentAssignmentsView,
  getStudentById,
  getStudentGradeSummary,
  getSubmissionById,
  getTeacherCount,
  getTeacherSubmissionMatrix,
  isStudentAssigned,
  listAssignments,
  listClasses,
  listStudents,
  needsInitialSetup,
  seedInitialClassData,
  UPLOADS_DIR,
} from './server/db.ts';
import { buildAssignmentExcelBuffer, buildClassExcelBuffer, buildStudentExcelBuffer } from './server/excelExport.ts';

bootstrapEnvTeacherIfConfigured();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '5mb' }));

const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
      const safeExt = ext && ext.length <= 8 ? ext : '';
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 15 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_UPLOAD_MIMES.has(file.mimetype)) {
      cb(new Error('PDF または画像ファイル（PNG/JPEG/WebP/GIF）のみアップロードできます。'));
      return;
    }
    cb(null, true);
  },
});

function decodeUploadedFilename(raw: string): string {
  try {
    const converted = Buffer.from(raw, 'latin1').toString('utf8');
    // If latin1->utf8 produces replacement char, stick to raw
    if (converted.includes('\uFFFD')) return raw;
    return converted;
  } catch {
    return raw;
  }
}

// ============================================================
// Auth & Setup Routes
// ============================================================

app.get('/api/auth/status', (_req, res) => {
  res.json({
    needsSetup: needsInitialSetup(),
    classes: listClasses(),
  });
});

app.post('/api/auth/setup', (req, res) => {
  if (!needsInitialSetup()) {
    res.status(409).json({ error: '初期セットアップはすでに完了しています。' });
    return;
  }

  const { teacherId, teacherName, teacherPassword, studentDemoPassword } = req.body as {
    teacherId?: string;
    teacherName?: string;
    teacherPassword?: string;
    studentDemoPassword?: string;
  };

  const cleanTeacherId = String(teacherId ?? '').trim();
  const cleanTeacherName = String(teacherName ?? '').trim();
  const cleanTeacherPw = String(teacherPassword ?? '');
  const cleanStudentPw = String(studentDemoPassword ?? '');

  if (!cleanTeacherId || !cleanTeacherName || cleanTeacherPw.length < 4) {
    res.status(400).json({ error: '教員ID、氏名、および4文字以上のパスワードを入力してください。' });
    return;
  }
  if (cleanStudentPw.length < 4) {
    res.status(400).json({ error: 'サンプル生徒用の初期パスワード（4文字以上）を設定してください。' });
    return;
  }

  try {
    const now = new Date().toISOString();
    const info = db
      .prepare('INSERT INTO teachers (teacher_id, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(cleanTeacherId, cleanTeacherName, hashPassword(cleanTeacherPw), now);

    seedInitialClassData(cleanStudentPw);

    const user: AuthUser = {
      id: Number(info.lastInsertRowid),
      role: 'teacher',
      name: cleanTeacherName,
      teacherId: cleanTeacherId,
    };

    const token = signToken(user);
    res.status(201).json({ token, user });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'セットアップに失敗しました。' });
  }
});

app.post('/api/auth/login/teacher', (req, res) => {
  const { teacherId, password } = req.body as { teacherId?: string; password?: string };
  const cleanId = String(teacherId ?? '').trim();
  const rawPassword = String(password ?? '');

  if (!cleanId || !rawPassword) {
    res.status(400).json({ error: '教員IDとパスワードを入力してください。' });
    return;
  }

  // Ensure env teacher override is synced if configured
  bootstrapEnvTeacherIfConfigured();

  const row = db
    .prepare('SELECT id, teacher_id, name, password_hash FROM teachers WHERE teacher_id = ?')
    .get(cleanId) as { id: number; teacher_id: string; name: string; password_hash: string } | undefined;

  if (!row || !verifyPassword(rawPassword, row.password_hash)) {
    res.status(401).json({ error: '教員IDまたはパスワードが正しくありません。' });
    return;
  }

  const user: AuthUser = {
    id: row.id,
    role: 'teacher',
    name: row.name,
    teacherId: row.teacher_id,
  };
  const token = signToken(user);
  res.json({ token, user });
});

app.post('/api/auth/login/student', (req, res) => {
  const { grade, className, attendanceNo, name, password } = req.body as {
    grade?: number | string;
    className?: string;
    attendanceNo?: number | string;
    name?: string;
    password?: string;
  };

  const numGrade = Number(grade);
  const cleanClass = String(className ?? '').trim();
  const numAttendance = Number(attendanceNo);
  const cleanName = String(name ?? '').trim();
  const rawPassword = String(password ?? '');

  if (!Number.isInteger(numGrade) || !cleanClass || !Number.isInteger(numAttendance) || !cleanName || !rawPassword) {
    res.status(400).json({ error: '学年・クラス・出席番号・氏名・パスワードをすべて入力してください。' });
    return;
  }

  const row = db
    .prepare(
      'SELECT id, grade, class_name, attendance_no, name, password_hash FROM students WHERE grade = ? AND class_name = ? AND attendance_no = ?'
    )
    .get(numGrade, cleanClass, numAttendance) as
    | {
        id: number;
        grade: number;
        class_name: string;
        attendance_no: number;
        name: string;
        password_hash: string;
      }
    | undefined;

  // Normalize spaces when matching Japanese full names
  const normalizeName = (s: string) => s.replace(/[\s\u3000]+/g, '');

  if (!row || normalizeName(row.name) !== normalizeName(cleanName) || !verifyPassword(rawPassword, row.password_hash)) {
    res.status(401).json({ error: 'クラス・出席番号・氏名またはパスワードが一致しません。' });
    return;
  }

  const user: AuthUser = {
    id: row.id,
    role: 'student',
    name: row.name,
    grade: row.grade,
    className: row.class_name,
    attendanceNo: row.attendance_no,
  };
  const token = signToken(user);
  res.json({ token, user });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.authUser });
});

// ============================================================
// Protected Material File Download / View
// ============================================================

app.get('/api/materials/:id/file', requireAuth, (req: AuthedRequest, res) => {
  const matId = Number(req.params.id);
  if (!Number.isInteger(matId)) {
    res.status(400).json({ error: '不正な資料IDです。' });
    return;
  }

  const row = db
    .prepare('SELECT id, assignment_id, original_name, stored_name, mime_type, is_public FROM materials WHERE id = ?')
    .get(matId) as
    | {
        id: number;
        assignment_id: number;
        original_name: string;
        stored_name: string;
        mime_type: string;
        is_public: number;
      }
    | undefined;

  if (!row) {
    res.status(404).json({ error: '資料が見つかりません。' });
    return;
  }

  if (req.authUser?.role === 'student') {
    if (row.is_public !== 1) {
      res.status(403).json({ error: 'この資料は生徒には非公開に設定されています。' });
      return;
    }
    const assignment = getAssignmentById(row.assignment_id, false);
    if (!assignment || !isStudentAssigned(assignment, req.authUser.id)) {
      res.status(403).json({ error: 'この資料へのアクセス権がありません。' });
      return;
    }
  }

  const resolvedPath = path.resolve(UPLOADS_DIR, row.stored_name);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: 'ファイルがサーバー上に存在しません。' });
    return;
  }

  res.setHeader('Content-Type', row.mime_type);
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(row.original_name)}`
  );
  res.sendFile(resolvedPath);
});

// ============================================================
// Teacher Routes: Student Management
// ============================================================

app.get('/api/teacher/classes', requireTeacher, (_req, res) => {
  res.json({ classes: listClasses() });
});

app.get('/api/teacher/students', requireTeacher, (req, res) => {
  const grade = req.query.grade ? Number(req.query.grade) : undefined;
  const className = req.query.className ? String(req.query.className) : undefined;
  res.json({
    students: listStudents({
      grade: grade && Number.isInteger(grade) ? grade : undefined,
      className: className || undefined,
    }),
  });
});

app.post('/api/teacher/students', requireTeacher, (req, res) => {
  const { grade, className, attendanceNo, name, password } = req.body as {
    grade?: number;
    className?: string;
    attendanceNo?: number;
    name?: string;
    password?: string;
  };

  const numGrade = Number(grade);
  const cleanClass = String(className ?? '').trim();
  const numAttendance = Number(attendanceNo);
  const cleanName = String(name ?? '').trim();
  const rawPw = String(password ?? '');

  if (!Number.isInteger(numGrade) || numGrade < 1 || numGrade > 6) {
    res.status(400).json({ error: '学年は1〜6の整数で入力してください。' });
    return;
  }
  if (!cleanClass) {
    res.status(400).json({ error: 'クラスを入力してください（例: 1組）。' });
    return;
  }
  if (!Number.isInteger(numAttendance) || numAttendance < 1 || numAttendance > 99) {
    res.status(400).json({ error: '出席番号は1〜99の整数で入力してください。' });
    return;
  }
  if (!cleanName) {
    res.status(400).json({ error: '氏名を入力してください。' });
    return;
  }
  if (rawPw.length < 4) {
    res.status(400).json({ error: '個別パスワードは4文字以上で設定してください。' });
    return;
  }

  try {
    const info = db
      .prepare(
        'INSERT INTO students (grade, class_name, attendance_no, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(numGrade, cleanClass, numAttendance, cleanName, hashPassword(rawPw), new Date().toISOString());

    const created = getStudentById(Number(info.lastInsertRowid));
    res.status(201).json({ student: created });
  } catch {
    res.status(409).json({ error: '同じ学年・クラス・出席番号の生徒が既に登録されています。' });
  }
});

app.post('/api/teacher/students/sample-class', requireTeacher, (req, res) => {
  const { password } = req.body as { password?: string };
  const rawPw = String(password ?? '');
  if (rawPw.length < 4) {
    res.status(400).json({ error: '追加クラスの生徒用パスワード（4文字以上）を入力してください。' });
    return;
  }
  const existing = listStudents({ grade: 1, className: '2組' });
  if (existing.length > 0) {
    res.status(409).json({ error: '1年2組の生徒は既に登録されています。' });
    return;
  }

  const hash = hashPassword(rawPw);
  const now = new Date().toISOString();
  const names = ['斎藤 花音', '松本 翔太', '井上 結菜', '木村 陸', '林 さくら'];
  const insert = db.prepare(
    'INSERT INTO students (grade, class_name, attendance_no, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const tx = db.transaction(() => {
    names.forEach((n, idx) => {
      insert.run(1, '2組', idx + 1, n, hash, now);
    });
  });
  tx();
  res.status(201).json({ students: listStudents({ grade: 1, className: '2組' }) });
});

app.put('/api/teacher/students/:id', requireTeacher, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: '不正な生徒IDです。' });
    return;
  }
  const existing = getStudentById(id);
  if (!existing) {
    res.status(404).json({ error: '生徒が見つかりません。' });
    return;
  }

  const { grade, className, attendanceNo, name, password } = req.body as {
    grade?: number;
    className?: string;
    attendanceNo?: number;
    name?: string;
    password?: string;
  };

  const numGrade = Number(grade ?? existing.grade);
  const cleanClass = String(className ?? existing.className).trim();
  const numAttendance = Number(attendanceNo ?? existing.attendanceNo);
  const cleanName = String(name ?? existing.name).trim();
  const newPw = password ? String(password) : '';

  if (newPw && newPw.length < 4) {
    res.status(400).json({ error: 'パスワードを変更する場合は4文字以上を指定してください。' });
    return;
  }

  try {
    if (newPw) {
      db.prepare(
        'UPDATE students SET grade = ?, class_name = ?, attendance_no = ?, name = ?, password_hash = ? WHERE id = ?'
      ).run(numGrade, cleanClass, numAttendance, cleanName, hashPassword(newPw), id);
    } else {
      db.prepare(
        'UPDATE students SET grade = ?, class_name = ?, attendance_no = ?, name = ? WHERE id = ?'
      ).run(numGrade, cleanClass, numAttendance, cleanName, id);
    }
    res.json({ student: getStudentById(id) });
  } catch {
    res.status(409).json({ error: '同じ学年・クラス・出席番号の生徒と重複しています。' });
  }
});

app.delete('/api/teacher/students/:id', requireTeacher, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: '不正な生徒IDです。' });
    return;
  }
  db.prepare('DELETE FROM students WHERE id = ?').run(id);
  res.json({ ok: true });
});

// ============================================================
// Teacher Routes: Assignments & Materials
// ============================================================

app.get('/api/teacher/assignments', requireTeacher, (_req, res) => {
  const assignments = listAssignments(true);
  const withCounts = assignments.map((a) => {
    const matrix = getTeacherSubmissionMatrix(a.id);
    const submittedCount = matrix.filter((r) => r.submissionCount > 0).length;
    const ungradableCount = matrix.filter((r) => r.needsReview).length;
    return {
      ...a,
      targetCount: matrix.length,
      submittedCount,
      ungradableCount,
    };
  });
  res.json({ assignments: withCounts });
});

app.post('/api/teacher/assignments', requireTeacher, (req, res) => {
  const { title, prompt, deadline, targetType, targetStudentIds, isTranscription, criteria } = req.body as {
    title?: string;
    prompt?: string;
    deadline?: string;
    targetType?: 'all' | 'specific';
    targetStudentIds?: number[];
    isTranscription?: boolean;
    criteria?: GradingCriterion[];
  };

  const cleanTitle = String(title ?? '').trim();
  const cleanPrompt = String(prompt ?? '').trim();
  const cleanDeadline = String(deadline ?? '').trim();
  const cleanTargetType = targetType === 'specific' ? 'specific' : 'all';

  if (!cleanTitle || !cleanPrompt || !cleanDeadline || Number.isNaN(Date.parse(cleanDeadline))) {
    res.status(400).json({ error: '課題名、出題文、有効な提出期限を入力してください。' });
    return;
  }

  const cleanCriteria: GradingCriterion[] = Array.isArray(criteria) && criteria.length > 0
    ? criteria.map((c, idx) => ({
        id: String(c.id || `c${idx + 1}`),
        name: String(c.name || `基準${idx + 1}`).trim(),
        description: String(c.description || '').trim(),
        weight: Math.max(0, Math.min(100, Number(c.weight ?? 0))),
      }))
    : [{ id: 'c1', name: '課題への理解と正確さ', description: '出題文の指示を満たしているか', weight: 100 }];

  const targetIds = Array.isArray(targetStudentIds)
    ? targetStudentIds.map(Number).filter((n) => Number.isInteger(n))
    : [];

  if (cleanTargetType === 'specific' && targetIds.length === 0) {
    res.status(400).json({ error: '「特定の生徒」を選択した場合は対象生徒を1名以上選択してください。' });
    return;
  }

  const now = new Date().toISOString();
  const createTx = db.transaction(() => {
    const info = db
      .prepare(
        'INSERT INTO assignments (title, prompt, deadline, target_type, is_transcription, criteria_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        cleanTitle,
        cleanPrompt,
        new Date(cleanDeadline).toISOString(),
        cleanTargetType,
        isTranscription ? 1 : 0,
        JSON.stringify(cleanCriteria),
        now,
        now
      );
    const assignmentId = Number(info.lastInsertRowid);
    if (cleanTargetType === 'specific') {
      const ins = db.prepare('INSERT OR IGNORE INTO assignment_targets (assignment_id, student_id) VALUES (?, ?)');
      for (const sid of targetIds) {
        ins.run(assignmentId, sid);
      }
    }
    return assignmentId;
  });

  const assignmentId = createTx();
  res.status(201).json({ assignment: getAssignmentById(assignmentId, true) });
});

app.put('/api/teacher/assignments/:id', requireTeacher, (req, res) => {
  const id = Number(req.params.id);
  const existing = getAssignmentById(id, true);
  if (!existing) {
    res.status(404).json({ error: '課題が見つかりません。' });
    return;
  }

  const { title, prompt, deadline, targetType, targetStudentIds, isTranscription, criteria } = req.body as {
    title?: string;
    prompt?: string;
    deadline?: string;
    targetType?: 'all' | 'specific';
    targetStudentIds?: number[];
    isTranscription?: boolean;
    criteria?: GradingCriterion[];
  };

  const cleanTitle = String(title ?? existing.title).trim();
  const cleanPrompt = String(prompt ?? existing.prompt).trim();
  const cleanDeadline = deadline ? new Date(deadline).toISOString() : existing.deadline;
  const cleanTargetType = targetType === 'specific' ? 'specific' : targetType === 'all' ? 'all' : existing.targetType;
  const cleanCriteria = Array.isArray(criteria) ? criteria : existing.criteria;
  const targetIds = Array.isArray(targetStudentIds)
    ? targetStudentIds.map(Number).filter((n) => Number.isInteger(n))
    : existing.targetStudentIds;

  if (cleanTargetType === 'specific' && targetIds.length === 0) {
    res.status(400).json({ error: '対象生徒を1名以上選択してください。' });
    return;
  }

  const now = new Date().toISOString();
  const updateTx = db.transaction(() => {
    db.prepare(
      'UPDATE assignments SET title = ?, prompt = ?, deadline = ?, target_type = ?, is_transcription = ?, criteria_json = ?, updated_at = ? WHERE id = ?'
    ).run(
      cleanTitle,
      cleanPrompt,
      cleanDeadline,
      cleanTargetType,
      typeof isTranscription === 'boolean' ? (isTranscription ? 1 : 0) : existing.isTranscription ? 1 : 0,
      JSON.stringify(cleanCriteria),
      now,
      id
    );

    db.prepare('DELETE FROM assignment_targets WHERE assignment_id = ?').run(id);
    if (cleanTargetType === 'specific') {
      const ins = db.prepare('INSERT OR IGNORE INTO assignment_targets (assignment_id, student_id) VALUES (?, ?)');
      for (const sid of targetIds) {
        ins.run(id, sid);
      }
    }
  });

  updateTx();
  res.json({ assignment: getAssignmentById(id, true) });
});

app.delete('/api/teacher/assignments/:id', requireTeacher, (req, res) => {
  const id = Number(req.params.id);
  const mats = db.prepare('SELECT stored_name FROM materials WHERE assignment_id = ?').all(id) as Array<{
    stored_name: string;
  }>;
  for (const m of mats) {
    const p = path.resolve(UPLOADS_DIR, m.stored_name);
    if (p.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }
  db.prepare('DELETE FROM assignments WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.post('/api/teacher/assignments/:id/materials', requireTeacher, upload.single('file'), (req, res) => {
  const assignmentId = Number(req.params.id);
  const existing = getAssignmentById(assignmentId, true);
  if (!existing) {
    if (req.file) {
      fs.unlinkSync(req.file.path);
    }
    res.status(404).json({ error: '課題が見つかりません。' });
    return;
  }

  if (!req.file) {
    res.status(400).json({ error: 'ファイルが選択されていません。' });
    return;
  }

  const isPublic = req.body.isPublic === 'false' || req.body.isPublic === '0' ? 0 : 1;
  const originalName = decodeUploadedFilename(req.file.originalname);
  const now = new Date().toISOString();

  const info = db
    .prepare(
      'INSERT INTO materials (assignment_id, original_name, stored_name, mime_type, size_bytes, is_public, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(assignmentId, originalName, req.file.filename, req.file.mimetype, req.file.size, isPublic, now);

  res.status(201).json({
    material: {
      id: Number(info.lastInsertRowid),
      assignmentId,
      originalName,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      isPublic: isPublic === 1,
      createdAt: now,
    },
  });
});

app.patch('/api/teacher/materials/:id', requireTeacher, (req, res) => {
  const matId = Number(req.params.id);
  const { isPublic } = req.body as { isPublic?: boolean };
  db.prepare('UPDATE materials SET is_public = ? WHERE id = ?').run(isPublic ? 1 : 0, matId);
  res.json({ ok: true });
});

app.delete('/api/teacher/materials/:id', requireTeacher, (req, res) => {
  const matId = Number(req.params.id);
  const row = db.prepare('SELECT stored_name FROM materials WHERE id = ?').get(matId) as
    | { stored_name: string }
    | undefined;
  if (row) {
    const p = path.resolve(UPLOADS_DIR, row.stored_name);
    if (p.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
    db.prepare('DELETE FROM materials WHERE id = ?').run(matId);
  }
  res.json({ ok: true });
});

// ============================================================
// Teacher Routes: Submissions, Extensions, AI Grading & Re-grading
// ============================================================

app.get('/api/teacher/assignments/:id/submissions', requireTeacher, (req, res) => {
  const assignmentId = Number(req.params.id);
  const assignment = getAssignmentById(assignmentId, true);
  if (!assignment) {
    res.status(404).json({ error: '課題が見つかりません。' });
    return;
  }

  const grade = req.query.grade ? Number(req.query.grade) : undefined;
  const className = req.query.className ? String(req.query.className) : undefined;

  const rows = getTeacherSubmissionMatrix(assignmentId, {
    grade: grade && Number.isInteger(grade) ? grade : undefined,
    className: className || undefined,
  });

  res.json({ assignment, rows });
});

app.post('/api/teacher/assignments/:id/extend', requireTeacher, (req: AuthedRequest, res) => {
  const assignmentId = Number(req.params.id);
  const { studentId, reason } = req.body as { studentId?: number; reason?: string };
  const sid = Number(studentId);

  const assignment = getAssignmentById(assignmentId, true);
  const student = getStudentById(sid);
  if (!assignment || !student || !isStudentAssigned(assignment, sid)) {
    res.status(404).json({ error: '対象の課題または生徒が見つかりません。' });
    return;
  }

  const existingExtensions = getExtensionsForStudentAssignment(assignmentId, sid);
  const currentDeadline = getEffectiveDeadline(assignment.deadline, existingExtensions);
  const baseMs = Math.max(new Date(currentDeadline).getTime(), Date.now());
  // Wait: if currentDeadline is in the future or past, adding 3 days to currentDeadline (or now if past?)
  // "特別な事情がある生徒に限り「3日延長」ボタンを設置する。再度押せばさらに3日延長でき、履歴も保存する。"
  // If deadline is already past, extending from max(currentDeadline, now) or currentDeadline?
  // Wait: if assignment deadline was 5 days ago and teacher clicks "+3日延長" today for a sick student, adding 3 days to max(currentDeadline, now) ensures they actually get 3 days from now, OR if deadline is still upcoming, +3 days from currentDeadline! Let's check: in seed, Assignment 1 was 2 days ago and extension was +3 days from pastDeadline -> tomorrow. Using `new Date(currentDeadline).getTime() + 3 days` if future or within 2 days, or `Math.max(new Date(currentDeadline).getTime(), Date.now() - 1000)`? Let's make it: if `new Date(currentDeadline).getTime() < Date.now()`, extend 3 days from today (`Date.now() + 3 days`), otherwise +3 days from `currentDeadline`! And record exact previousDeadline -> newDeadline in history!
  const nextMs =
    new Date(currentDeadline).getTime() < Date.now()
      ? Date.now() + 3 * 24 * 60 * 60 * 1000
      : new Date(currentDeadline).getTime() + 3 * 24 * 60 * 60 * 1000;
  const newDeadline = new Date(nextMs).toISOString();
  const now = new Date().toISOString();

  db.prepare(
    'INSERT INTO deadline_extensions (assignment_id, student_id, extended_days, previous_deadline, new_deadline, reason, extended_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    assignmentId,
    sid,
    3,
    currentDeadline,
    newDeadline,
    String(reason ?? '').trim() || '特別な事情による期限延長',
    req.authUser?.name ?? '担当教員',
    now
  );

  res.status(201).json({
    extensions: getExtensionsForStudentAssignment(assignmentId, sid),
    effectiveDeadline: newDeadline,
  });
});

app.put('/api/teacher/submissions/:id', requireTeacher, (req, res) => {
  const subId = Number(req.params.id);
  const existing = getSubmissionById(subId);
  if (!existing) {
    res.status(404).json({ error: '提出記録が見つかりません。' });
    return;
  }

  const { score, strengths, improvements, teacherNote, criteriaEvaluations } = req.body as {
    score?: number | null;
    strengths?: string;
    improvements?: string;
    teacherNote?: string;
    criteriaEvaluations?: unknown;
  };

  if (score === null || score === undefined || !Number.isInteger(Number(score)) || Number(score) < 1 || Number(score) > 5) {
    res.status(400).json({ error: '点数は1〜5の整数で指定してください。' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE submissions
     SET status = 'teacher_edited', score = ?, strengths = ?, improvements = ?,
         ungradable_reason = '', teacher_note = ?, criteria_evaluations_json = ?,
         graded_by = 'teacher', graded_at = ?
     WHERE id = ?`
  ).run(
    Number(score),
    String(strengths ?? existing.strengths),
    String(improvements ?? existing.improvements),
    String(teacherNote ?? existing.teacherNote),
    JSON.stringify(Array.isArray(criteriaEvaluations) ? criteriaEvaluations : existing.criteriaEvaluations),
    now,
    subId
  );

  res.json({ submission: getSubmissionById(subId) });
});

async function regradeSubmissionRecord(sub: Submission): Promise<Submission> {
  const assignment = getAssignmentById(sub.assignmentId, true);
  if (!assignment) {
    throw new Error('課題が見つかりません。');
  }
  const outcome = await gradeSubmissionWithAi(assignment, sub.content);
  const now = new Date().toISOString();
  const status = outcome.isGradable ? 'graded' : 'ungradable';

  db.prepare(
    `UPDATE submissions
     SET status = ?, score = ?, strengths = ?, improvements = ?, ungradable_reason = ?,
         criteria_evaluations_json = ?, graded_by = 'ai', graded_at = ?
     WHERE id = ?`
  ).run(
    status,
    outcome.score,
    outcome.strengths,
    outcome.improvements,
    outcome.ungradableReason,
    JSON.stringify(outcome.criteriaEvaluations),
    now,
    sub.id
  );

  return getSubmissionById(sub.id)!;
}

app.post('/api/teacher/submissions/:id/regrade', requireTeacher, async (req, res) => {
  const subId = Number(req.params.id);
  const sub = getSubmissionById(subId);
  if (!sub) {
    res.status(404).json({ error: '提出記録が見つかりません。' });
    return;
  }
  try {
    const updated = await regradeSubmissionRecord(sub);
    res.json({ submission: updated });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'AI再採点に失敗しました。' });
  }
});

app.post('/api/teacher/assignments/:id/regrade-all', requireTeacher, async (req, res) => {
  const assignmentId = Number(req.params.id);
  const assignment = getAssignmentById(assignmentId, true);
  if (!assignment) {
    res.status(404).json({ error: '課題が見つかりません。' });
    return;
  }

  // Re-grade latest submission for each student (or all submissions? Usually latest submission per student, or all non-teacher-edited)
  const matrix = getTeacherSubmissionMatrix(assignmentId);
  const targets = matrix
    .map((r) => r.latestSubmission)
    .filter((s): s is Submission => s !== null);

  if (targets.length === 0) {
    res.json({ regradedCount: 0, errors: [] });
    return;
  }

  let regradedCount = 0;
  const errors: string[] = [];
  for (const sub of targets) {
    try {
      await regradeSubmissionRecord(sub);
      regradedCount += 1;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'AI再採点エラー');
      if (errors.length >= 1 && regradedCount === 0) {
        // Fail fast if API key missing or upstream unavailable
        res.status(502).json({ error: errors[0], regradedCount });
        return;
      }
    }
  }

  res.json({ regradedCount, errors });
});

// ============================================================
// Teacher Routes: Relative Grading & Publishing & Excel Export
// ============================================================

app.get('/api/teacher/grades', requireTeacher, (req, res) => {
  const scopeType = req.query.scopeType === 'assignment' ? 'assignment' : 'annual';
  const assignmentId = req.query.assignmentId ? Number(req.query.assignmentId) : null;
  if (scopeType === 'assignment' && (!assignmentId || !getAssignmentById(assignmentId, true))) {
    res.status(400).json({ error: '有効な課題を指定してください。' });
    return;
  }
  const data = getStoredGradeManagement(scopeType, assignmentId);
  res.json(data);
});

app.post('/api/teacher/grades/calculate', requireTeacher, (req, res) => {
  const { scopeType, assignmentId, aPct, bPct, cPct } = req.body as {
    scopeType?: 'annual' | 'assignment';
    assignmentId?: number | null;
    aPct?: number;
    bPct?: number;
    cPct?: number;
  };

  const cleanScope = scopeType === 'assignment' ? 'assignment' : 'annual';
  const numA = Math.round(Number(aPct ?? 0));
  const numB = Math.round(Number(bPct ?? 0));
  const numC = Math.round(Number(cPct ?? 0));

  if (numA < 0 || numB < 0 || numC < 0 || numA + numB + numC !== 100) {
    res.status(400).json({ error: 'A・B・Cの割合は合計100%になるように設定してください。' });
    return;
  }

  const data = calculateRelativeGrades({
    scopeType: cleanScope,
    assignmentId: cleanScope === 'assignment' ? Number(assignmentId) : null,
    aPct: numA,
    bPct: numB,
    cPct: numC,
  });
  res.json(data);
});

app.post('/api/teacher/grades/publish', requireTeacher, (req, res) => {
  const { scopeType, assignmentId, aPct, bPct, cPct, publish } = req.body as {
    scopeType?: 'annual' | 'assignment';
    assignmentId?: number | null;
    aPct?: number;
    bPct?: number;
    cPct?: number;
    publish?: boolean;
  };

  const cleanScope = scopeType === 'assignment' ? 'assignment' : 'annual';
  const numA = Math.round(Number(aPct ?? 25));
  const numB = Math.round(Number(bPct ?? 50));
  const numC = Math.round(Number(cPct ?? 25));

  if (numA < 0 || numB < 0 || numC < 0 || numA + numB + numC !== 100) {
    res.status(400).json({ error: 'A・B・Cの割合は合計100%になるように設定してください。' });
    return;
  }

  const data = calculateRelativeGrades({
    scopeType: cleanScope,
    assignmentId: cleanScope === 'assignment' ? Number(assignmentId) : null,
    aPct: numA,
    bPct: numB,
    cPct: numC,
    publish: Boolean(publish),
  });
  res.json(data);
});

app.get('/api/teacher/export/excel', requireTeacher, async (req, res) => {
  const type = String(req.query.type ?? 'class');
  const grade = req.query.grade ? Number(req.query.grade) : undefined;
  const className = req.query.className ? String(req.query.className) : undefined;
  const assignmentId = req.query.assignmentId ? Number(req.query.assignmentId) : undefined;
  const studentId = req.query.studentId ? Number(req.query.studentId) : undefined;

  try {
    let buffer: Buffer;
    let filename = 'export.xlsx';

    if (type === 'assignment') {
      if (!assignmentId) {
        res.status(400).json({ error: '課題IDが必要です。' });
        return;
      }
      buffer = await buildAssignmentExcelBuffer(assignmentId, {
        grade: grade && Number.isInteger(grade) ? grade : undefined,
        className: className || undefined,
      });
      filename = `課題別提出状況_${assignmentId}.xlsx`;
    } else if (type === 'student') {
      if (!studentId) {
        res.status(400).json({ error: '生徒IDが必要です。' });
        return;
      }
      buffer = await buildStudentExcelBuffer(studentId);
      filename = `生徒別成績_${studentId}.xlsx`;
    } else {
      buffer = await buildClassExcelBuffer({
        grade: grade && Number.isInteger(grade) ? grade : undefined,
        className: className || undefined,
      });
      filename = className ? `クラス別成績_${grade ?? ''}年${className}.xlsx` : '全体成績一覧.xlsx';
    }

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(buffer);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Excel出力に失敗しました。' });
  }
});

// ============================================================
// Student Routes (Strict Ownership Enforcement)
// ============================================================

app.get('/api/student/assignments', requireStudent, (req: AuthedRequest, res) => {
  const studentId = req.authUser!.id;
  const views = getStudentAssignmentsView(studentId);
  const gradeSummary = getStudentGradeSummary(studentId);
  res.json({ assignments: views, gradeSummary });
});

app.post('/api/student/assignments/:id/submit', requireStudent, async (req: AuthedRequest, res) => {
  const studentId = req.authUser!.id;
  const assignmentId = Number(req.params.id);
  const { content } = req.body as { content?: string };
  const cleanContent = String(content ?? '').trim();

  if (!cleanContent) {
    res.status(400).json({ error: '回答文章を入力してください。' });
    return;
  }

  const assignment = getAssignmentById(assignmentId, true);
  if (!assignment || !isStudentAssigned(assignment, studentId)) {
    res.status(403).json({ error: 'この課題への提出権限がありません。' });
    return;
  }

  const extensions = getExtensionsForStudentAssignment(assignmentId, studentId);
  const effectiveDeadline = getEffectiveDeadline(assignment.deadline, extensions);
  if (Date.now() > new Date(effectiveDeadline).getTime()) {
    res.status(403).json({ error: '提出期限を過ぎているため提出できません。必要な場合は先生に相談してください。' });
    return;
  }

  const maxAttemptRow = db
    .prepare('SELECT COALESCE(MAX(attempt_number), 0) as maxAttempt FROM submissions WHERE assignment_id = ? AND student_id = ?')
    .get(assignmentId, studentId) as { maxAttempt: number };

  const attemptNumber = maxAttemptRow.maxAttempt + 1;
  const now = new Date().toISOString();

  const insertInfo = db
    .prepare(
      `INSERT INTO submissions (
        assignment_id, student_id, attempt_number, content, status, score,
        strengths, improvements, ungradable_reason, criteria_evaluations_json,
        teacher_note, graded_by, submitted_at, graded_at
      ) VALUES (?, ?, ?, ?, 'pending', NULL, '', '', '', '[]', '', NULL, ?, NULL)`
    )
    .run(assignmentId, studentId, attemptNumber, cleanContent, now);

  const subId = Number(insertInfo.lastInsertRowid);

  try {
    const outcome = await gradeSubmissionWithAi(assignment, cleanContent);
    const gradedAt = new Date().toISOString();
    const status = outcome.isGradable ? 'graded' : 'ungradable';

    db.prepare(
      `UPDATE submissions
       SET status = ?, score = ?, strengths = ?, improvements = ?, ungradable_reason = ?,
           criteria_evaluations_json = ?, graded_by = 'ai', graded_at = ?
       WHERE id = ?`
    ).run(
      status,
      outcome.score,
      outcome.strengths,
      outcome.improvements,
      outcome.ungradableReason,
      JSON.stringify(outcome.criteriaEvaluations),
      gradedAt,
      subId
    );

    const saved = getSubmissionById(subId)!;
    const views = getStudentAssignmentsView(studentId);
    const currentView = views.find((v) => v.assignment.id === assignmentId);
    const gradeSummary = getStudentGradeSummary(studentId);

    res.status(201).json({
      submission: saved,
      highestScore: currentView ? getHighestScore(currentView.submissions) : saved.score,
      gradeSummary,
    });
  } catch (err) {
    const saved = getSubmissionById(subId)!;
    const errMsg = err instanceof Error ? err.message : 'AI自動採点中にエラーが発生しました。';
    res.status(201).json({
      submission: saved,
      aiError: errMsg,
      gradeSummary: getStudentGradeSummary(studentId),
    });
  }
});

// ============================================================
// Vite Middleware / Static Production Serving
// ============================================================

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
    console.log(`Registered teachers: ${getTeacherCount()}`);
  });
}

startServer();
