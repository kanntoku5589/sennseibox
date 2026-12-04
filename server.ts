import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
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
  getAssignmentById,
  getEffectiveDeadline,
  getExtensionsForStudentAssignment,
  getHighestScore,
  getStoredGradeManagement,
  getStudentAssignmentsView,
  getStudentById,
  getStudentGradeSummary,
  getSubmissionById,
  getSupabase,
  getTeacherCount,
  getTeacherSubmissionMatrix,
  isStudentAssigned,
  listAssignments,
  listClasses,
  listStudents,
  MATERIALS_BUCKET,
  needsInitialSetup,
  seedInitialClassData,
} from './server/db.ts';
import {
  buildAssignmentExcelBuffer,
  buildClassExcelBuffer,
  buildStudentExcelBuffer,
} from './server/excelExport.ts';

bootstrapEnvTeacherIfConfigured().catch((err) => {
  console.error('bootstrapEnvTeacherIfConfigured error:', err);
});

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
  storage: multer.memoryStorage(),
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
    if (converted.includes('\uFFFD')) return raw;
    return converted;
  } catch {
    return raw;
  }
}

// ============================================================
// Auth & Setup Routes
// ============================================================

app.get('/api/auth/status', async (_req, res) => {
  try {
    const [needsSetup, classes] = await Promise.all([needsInitialSetup(), listClasses()]);
    res.json({
      needsSetup,
      classes,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'ステータス取得に失敗しました。' });
  }
});

app.post('/api/auth/setup', async (req, res) => {
  try {
    if (!(await needsInitialSetup())) {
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

    const supabase = getSupabase();
    const now = new Date().toISOString();
    const { data: insertedTeacher, error: insErr } = await supabase
      .from('teachers')
      .insert({
        teacher_id: cleanTeacherId,
        name: cleanTeacherName,
        password_hash: hashPassword(cleanTeacherPw),
        created_at: now,
      })
      .select('id')
      .single();
    if (insErr) throw insErr;

    await seedInitialClassData(cleanStudentPw);

    const user: AuthUser = {
      id: Number(insertedTeacher.id),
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

app.post('/api/auth/login/teacher', async (req, res) => {
  try {
    const { teacherId, password } = req.body as { teacherId?: string; password?: string };
    const cleanId = String(teacherId ?? '').trim();
    const rawPassword = String(password ?? '');

    if (!cleanId || !rawPassword) {
      res.status(400).json({ error: '教員IDとパスワードを入力してください。' });
      return;
    }

    await bootstrapEnvTeacherIfConfigured();

    const supabase = getSupabase();
    const { data: row, error } = await supabase
      .from('teachers')
      .select('id, teacher_id, name, password_hash')
      .eq('teacher_id', cleanId)
      .maybeSingle();
    if (error) throw error;

    if (!row || !verifyPassword(rawPassword, String(row.password_hash))) {
      res.status(401).json({ error: '教員IDまたはパスワードが正しくありません。' });
      return;
    }

    const user: AuthUser = {
      id: Number(row.id),
      role: 'teacher',
      name: String(row.name),
      teacherId: String(row.teacher_id),
    };
    const token = signToken(user);
    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'ログイン処理に失敗しました。' });
  }
});

app.post('/api/auth/login/student', async (req, res) => {
  try {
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

    const supabase = getSupabase();
    const { data: row, error } = await supabase
      .from('students')
      .select('id, grade, class_name, attendance_no, name, password_hash')
      .eq('grade', numGrade)
      .eq('class_name', cleanClass)
      .eq('attendance_no', numAttendance)
      .maybeSingle();
    if (error) throw error;

    const normalizeName = (s: string) => s.replace(/[\s\u3000]+/g, '');

    if (
      !row ||
      normalizeName(String(row.name)) !== normalizeName(cleanName) ||
      !verifyPassword(rawPassword, String(row.password_hash))
    ) {
      res.status(401).json({ error: 'クラス・出席番号・氏名またはパスワードが一致しません。' });
      return;
    }

    const user: AuthUser = {
      id: Number(row.id),
      role: 'student',
      name: String(row.name),
      grade: Number(row.grade),
      className: String(row.class_name),
      attendanceNo: Number(row.attendance_no),
    };
    const token = signToken(user);
    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'ログイン処理に失敗しました。' });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.authUser });
});

// ============================================================
// Protected Material File Download / View (Supabase Storage)
// ============================================================

app.get('/api/materials/:id/file', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const matId = Number(req.params.id);
    if (!Number.isInteger(matId)) {
      res.status(400).json({ error: '不正な資料IDです。' });
      return;
    }

    const supabase = getSupabase();
    const { data: row, error } = await supabase
      .from('materials')
      .select('id, assignment_id, original_name, stored_name, mime_type, is_public')
      .eq('id', matId)
      .maybeSingle();
    if (error) throw error;

    if (!row) {
      res.status(404).json({ error: '資料が見つかりません。' });
      return;
    }

    if (req.authUser?.role === 'student') {
      if (Number(row.is_public) !== 1) {
        res.status(403).json({ error: 'この資料は生徒には非公開に設定されています。' });
        return;
      }
      const assignment = await getAssignmentById(Number(row.assignment_id), false);
      if (!assignment || !isStudentAssigned(assignment, req.authUser.id)) {
        res.status(403).json({ error: 'この資料へのアクセス権がありません。' });
        return;
      }
    }

    const { data: blob, error: dlErr } = await supabase.storage
      .from(MATERIALS_BUCKET)
      .download(String(row.stored_name));

    if (dlErr || !blob) {
      res.status(404).json({ error: 'ファイルがストレージ上に存在しません。' });
      return;
    }

    const arrayBuffer = await blob.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    res.setHeader('Content-Type', String(row.mime_type));
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(String(row.original_name))}`
    );
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'ファイルの取得に失敗しました。' });
  }
});

// ============================================================
// Teacher Routes: Student Management
// ============================================================

app.get('/api/teacher/classes', requireTeacher, async (_req, res) => {
  try {
    res.json({ classes: await listClasses() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'クラス一覧の取得に失敗しました。' });
  }
});

app.get('/api/teacher/students', requireTeacher, async (req, res) => {
  try {
    const grade = req.query.grade ? Number(req.query.grade) : undefined;
    const className = req.query.className ? String(req.query.className) : undefined;
    res.json({
      students: await listStudents({
        grade: grade && Number.isInteger(grade) ? grade : undefined,
        className: className || undefined,
      }),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '生徒一覧の取得に失敗しました。' });
  }
});

app.post('/api/teacher/students', requireTeacher, async (req, res) => {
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
    const supabase = getSupabase();
    const { data: ins, error } = await supabase
      .from('students')
      .insert({
        grade: numGrade,
        class_name: cleanClass,
        attendance_no: numAttendance,
        name: cleanName,
        password_hash: hashPassword(rawPw),
        created_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (error) throw error;

    const created = await getStudentById(Number(ins.id));
    res.status(201).json({ student: created });
  } catch {
    res.status(409).json({ error: '同じ学年・クラス・出席番号の生徒が既に登録されています。' });
  }
});

app.post('/api/teacher/students/sample-class', requireTeacher, async (req, res) => {
  try {
    const { password } = req.body as { password?: string };
    const rawPw = String(password ?? '');
    if (rawPw.length < 4) {
      res.status(400).json({ error: '追加クラスの生徒用パスワード（4文字以上）を入力してください。' });
      return;
    }
    const existing = await listStudents({ grade: 1, className: '2組' });
    if (existing.length > 0) {
      res.status(409).json({ error: '1年2組の生徒は既に登録されています。' });
      return;
    }

    const hash = hashPassword(rawPw);
    const now = new Date().toISOString();
    const names = ['斎藤 花音', '松本 翔太', '井上 結菜', '木村 陸', '林 さくら'];
    const supabase = getSupabase();
    const rows = names.map((n, idx) => ({
      grade: 1,
      class_name: '2組',
      attendance_no: idx + 1,
      name: n,
      password_hash: hash,
      created_at: now,
    }));

    const { error } = await supabase.from('students').insert(rows);
    if (error) throw error;

    res.status(201).json({ students: await listStudents({ grade: 1, className: '2組' }) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'サンプルクラスの追加に失敗しました。' });
  }
});

app.put('/api/teacher/students/:id', requireTeacher, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: '不正な生徒IDです。' });
    return;
  }
  const existing = await getStudentById(id);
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
    const supabase = getSupabase();
    const updatePayload: Record<string, unknown> = {
      grade: numGrade,
      class_name: cleanClass,
      attendance_no: numAttendance,
      name: cleanName,
    };
    if (newPw) {
      updatePayload.password_hash = hashPassword(newPw);
    }
    const { error } = await supabase.from('students').update(updatePayload).eq('id', id);
    if (error) throw error;

    res.json({ student: await getStudentById(id) });
  } catch {
    res.status(409).json({ error: '同じ学年・クラス・出席番号の生徒と重複しています。' });
  }
});

app.delete('/api/teacher/students/:id', requireTeacher, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: '不正な生徒IDです。' });
      return;
    }
    const supabase = getSupabase();
    const { error } = await supabase.from('students').delete().eq('id', id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '生徒の削除に失敗しました。' });
  }
});

// ============================================================
// Teacher Routes: Assignments & Materials
// ============================================================

app.get('/api/teacher/assignments', requireTeacher, async (_req, res) => {
  try {
    const assignments = await listAssignments(true);
    const withCounts = await Promise.all(
      assignments.map(async (a) => {
        const matrix = await getTeacherSubmissionMatrix(a.id);
        const submittedCount = matrix.filter((r) => r.submissionCount > 0).length;
        const ungradableCount = matrix.filter((r) => r.needsReview).length;
        return {
          ...a,
          targetCount: matrix.length,
          submittedCount,
          ungradableCount,
        };
      })
    );
    res.json({ assignments: withCounts });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '課題一覧の取得に失敗しました。' });
  }
});

app.post('/api/teacher/assignments', requireTeacher, async (req, res) => {
  try {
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

    const cleanCriteria: GradingCriterion[] =
      Array.isArray(criteria) && criteria.length > 0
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

    const supabase = getSupabase();
    const now = new Date().toISOString();
    const { data: ins, error } = await supabase
      .from('assignments')
      .insert({
        title: cleanTitle,
        prompt: cleanPrompt,
        deadline: new Date(cleanDeadline).toISOString(),
        target_type: cleanTargetType,
        is_transcription: isTranscription ? 1 : 0,
        criteria_json: JSON.stringify(cleanCriteria),
        created_at: now,
        updated_at: now,
      })
      .select('id')
      .single();
    if (error) throw error;

    const assignmentId = Number(ins.id);
    if (cleanTargetType === 'specific' && targetIds.length > 0) {
      const uniqueIds = Array.from(new Set(targetIds));
      const { error: tgtErr } = await supabase
        .from('assignment_targets')
        .insert(uniqueIds.map((sid) => ({ assignment_id: assignmentId, student_id: sid })));
      if (tgtErr) throw tgtErr;
    }

    res.status(201).json({ assignment: await getAssignmentById(assignmentId, true) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '課題の作成に失敗しました。' });
  }
});

app.put('/api/teacher/assignments/:id', requireTeacher, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = await getAssignmentById(id, true);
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

    const supabase = getSupabase();
    const now = new Date().toISOString();
    const { error: updErr } = await supabase
      .from('assignments')
      .update({
        title: cleanTitle,
        prompt: cleanPrompt,
        deadline: cleanDeadline,
        target_type: cleanTargetType,
        is_transcription: typeof isTranscription === 'boolean' ? (isTranscription ? 1 : 0) : existing.isTranscription ? 1 : 0,
        criteria_json: JSON.stringify(cleanCriteria),
        updated_at: now,
      })
      .eq('id', id);
    if (updErr) throw updErr;

    const { error: delTgtErr } = await supabase.from('assignment_targets').delete().eq('assignment_id', id);
    if (delTgtErr) throw delTgtErr;

    if (cleanTargetType === 'specific' && targetIds.length > 0) {
      const uniqueIds = Array.from(new Set(targetIds));
      const { error: insTgtErr } = await supabase
        .from('assignment_targets')
        .insert(uniqueIds.map((sid) => ({ assignment_id: id, student_id: sid })));
      if (insTgtErr) throw insTgtErr;
    }

    res.json({ assignment: await getAssignmentById(id, true) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '課題の更新に失敗しました。' });
  }
});

app.delete('/api/teacher/assignments/:id', requireTeacher, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const supabase = getSupabase();
    const { data: mats } = await supabase
      .from('materials')
      .select('stored_name')
      .eq('assignment_id', id);

    const pathsToRemove = (mats ?? []).map((m) => String(m.stored_name)).filter(Boolean);
    if (pathsToRemove.length > 0) {
      await supabase.storage.from(MATERIALS_BUCKET).remove(pathsToRemove);
    }

    const { error } = await supabase.from('assignments').delete().eq('id', id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '課題の削除に失敗しました。' });
  }
});

app.post('/api/teacher/assignments/:id/materials', requireTeacher, upload.single('file'), async (req, res) => {
  try {
    const assignmentId = Number(req.params.id);
    const existing = await getAssignmentById(assignmentId, true);
    if (!existing) {
      res.status(404).json({ error: '課題が見つかりません。' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'ファイルが選択されていません。' });
      return;
    }

    const isPublic = req.body.isPublic === 'false' || req.body.isPublic === '0' ? 0 : 1;
    const originalName = decodeUploadedFilename(req.file.originalname);
    const ext = path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '');
    const safeExt = ext && ext.length <= 8 ? ext : '';
    const storedName = `${assignmentId}/${crypto.randomUUID()}${safeExt}`;
    const now = new Date().toISOString();

    const supabase = getSupabase();
    const { error: upErr } = await supabase.storage
      .from(MATERIALS_BUCKET)
      .upload(storedName, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: false,
      });
    if (upErr) throw upErr;

    const { data: ins, error: dbErr } = await supabase
      .from('materials')
      .insert({
        assignment_id: assignmentId,
        original_name: originalName,
        stored_name: storedName,
        mime_type: req.file.mimetype,
        size_bytes: req.file.size,
        is_public: isPublic,
        created_at: now,
      })
      .select('id')
      .single();
    if (dbErr) throw dbErr;

    res.status(201).json({
      material: {
        id: Number(ins.id),
        assignmentId,
        originalName,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        isPublic: isPublic === 1,
        createdAt: now,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '資料のアップロードに失敗しました。' });
  }
});

app.patch('/api/teacher/materials/:id', requireTeacher, async (req, res) => {
  try {
    const matId = Number(req.params.id);
    const { isPublic } = req.body as { isPublic?: boolean };
    const supabase = getSupabase();
    const { error } = await supabase
      .from('materials')
      .update({ is_public: isPublic ? 1 : 0 })
      .eq('id', matId);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '公開設定の更新に失敗しました。' });
  }
});

app.delete('/api/teacher/materials/:id', requireTeacher, async (req, res) => {
  try {
    const matId = Number(req.params.id);
    const supabase = getSupabase();
    const { data: row } = await supabase
      .from('materials')
      .select('stored_name')
      .eq('id', matId)
      .maybeSingle();

    if (row?.stored_name) {
      await supabase.storage.from(MATERIALS_BUCKET).remove([String(row.stored_name)]);
    }
    const { error } = await supabase.from('materials').delete().eq('id', matId);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '資料の削除に失敗しました。' });
  }
});

// ============================================================
// Teacher Routes: Submissions, Extensions, AI Grading & Re-grading
// ============================================================

app.get('/api/teacher/assignments/:id/submissions', requireTeacher, async (req, res) => {
  try {
    const assignmentId = Number(req.params.id);
    const assignment = await getAssignmentById(assignmentId, true);
    if (!assignment) {
      res.status(404).json({ error: '課題が見つかりません。' });
      return;
    }

    const grade = req.query.grade ? Number(req.query.grade) : undefined;
    const className = req.query.className ? String(req.query.className) : undefined;

    const rows = await getTeacherSubmissionMatrix(assignmentId, {
      grade: grade && Number.isInteger(grade) ? grade : undefined,
      className: className || undefined,
    });

    res.json({ assignment, rows });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '提出状況の取得に失敗しました。' });
  }
});

app.post('/api/teacher/assignments/:id/extend', requireTeacher, async (req: AuthedRequest, res) => {
  try {
    const assignmentId = Number(req.params.id);
    const { studentId, reason } = req.body as { studentId?: number; reason?: string };
    const sid = Number(studentId);

    const assignment = await getAssignmentById(assignmentId, true);
    const student = await getStudentById(sid);
    if (!assignment || !student || !isStudentAssigned(assignment, sid)) {
      res.status(404).json({ error: '対象の課題または生徒が見つかりません。' });
      return;
    }

    const existingExtensions = await getExtensionsForStudentAssignment(assignmentId, sid);
    const currentDeadline = getEffectiveDeadline(assignment.deadline, existingExtensions);
    const nextMs =
      new Date(currentDeadline).getTime() < Date.now()
        ? Date.now() + 3 * 24 * 60 * 60 * 1000
        : new Date(currentDeadline).getTime() + 3 * 24 * 60 * 60 * 1000;
    const newDeadline = new Date(nextMs).toISOString();
    const now = new Date().toISOString();

    const supabase = getSupabase();
    const { error } = await supabase.from('deadline_extensions').insert({
      assignment_id: assignmentId,
      student_id: sid,
      extended_days: 3,
      previous_deadline: currentDeadline,
      new_deadline: newDeadline,
      reason: String(reason ?? '').trim() || '特別な事情による期限延長',
      extended_by_name: req.authUser?.name ?? '担当教員',
      created_at: now,
    });
    if (error) throw error;

    res.status(201).json({
      extensions: await getExtensionsForStudentAssignment(assignmentId, sid),
      effectiveDeadline: newDeadline,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '期限延長に失敗しました。' });
  }
});

app.put('/api/teacher/submissions/:id', requireTeacher, async (req, res) => {
  try {
    const subId = Number(req.params.id);
    const existing = await getSubmissionById(subId);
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

    if (
      score === null ||
      score === undefined ||
      !Number.isInteger(Number(score)) ||
      Number(score) < 1 ||
      Number(score) > 5
    ) {
      res.status(400).json({ error: '点数は1〜5の整数で指定してください。' });
      return;
    }

    const now = new Date().toISOString();
    const supabase = getSupabase();
    const { error } = await supabase
      .from('submissions')
      .update({
        status: 'teacher_edited',
        score: Number(score),
        strengths: String(strengths ?? existing.strengths),
        improvements: String(improvements ?? existing.improvements),
        ungradable_reason: '',
        teacher_note: String(teacherNote ?? existing.teacherNote),
        criteria_evaluations_json: JSON.stringify(
          Array.isArray(criteriaEvaluations) ? criteriaEvaluations : existing.criteriaEvaluations
        ),
        graded_by: 'teacher',
        graded_at: now,
      })
      .eq('id', subId);
    if (error) throw error;

    res.json({ submission: await getSubmissionById(subId) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '採点結果の保存に失敗しました。' });
  }
});

async function regradeSubmissionRecord(sub: Submission): Promise<Submission> {
  const assignment = await getAssignmentById(sub.assignmentId, true);
  if (!assignment) {
    throw new Error('課題が見つかりません。');
  }
  const outcome = await gradeSubmissionWithAi(assignment, sub.content);
  const now = new Date().toISOString();
  const status = outcome.isGradable ? 'graded' : 'ungradable';

  const supabase = getSupabase();
  const { error } = await supabase
    .from('submissions')
    .update({
      status,
      score: outcome.score,
      strengths: outcome.strengths,
      improvements: outcome.improvements,
      ungradable_reason: outcome.ungradableReason,
      criteria_evaluations_json: JSON.stringify(outcome.criteriaEvaluations),
      graded_by: 'ai',
      graded_at: now,
    })
    .eq('id', sub.id);
  if (error) throw error;

  return (await getSubmissionById(sub.id))!;
}

app.post('/api/teacher/submissions/:id/regrade', requireTeacher, async (req, res) => {
  const subId = Number(req.params.id);
  const sub = await getSubmissionById(subId);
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
  const assignment = await getAssignmentById(assignmentId, true);
  if (!assignment) {
    res.status(404).json({ error: '課題が見つかりません。' });
    return;
  }

  const matrix = await getTeacherSubmissionMatrix(assignmentId);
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

app.get('/api/teacher/grades', requireTeacher, async (req, res) => {
  try {
    const scopeType = req.query.scopeType === 'assignment' ? 'assignment' : 'annual';
    const assignmentId = req.query.assignmentId ? Number(req.query.assignmentId) : null;
    if (scopeType === 'assignment' && (!assignmentId || !(await getAssignmentById(assignmentId, true)))) {
      res.status(400).json({ error: '有効な課題を指定してください。' });
      return;
    }
    const data = await getStoredGradeManagement(scopeType, assignmentId);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '成績データの取得に失敗しました。' });
  }
});

app.post('/api/teacher/grades/calculate', requireTeacher, async (req, res) => {
  try {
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

    const data = await calculateRelativeGrades({
      scopeType: cleanScope,
      assignmentId: cleanScope === 'assignment' ? Number(assignmentId) : null,
      aPct: numA,
      bPct: numB,
      cPct: numC,
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '相対評価の計算に失敗しました。' });
  }
});

app.post('/api/teacher/grades/publish', requireTeacher, async (req, res) => {
  try {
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

    const data = await calculateRelativeGrades({
      scopeType: cleanScope,
      assignmentId: cleanScope === 'assignment' ? Number(assignmentId) : null,
      aPct: numA,
      bPct: numB,
      cPct: numC,
      publish: Boolean(publish),
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '成績の公開設定に失敗しました。' });
  }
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

app.get('/api/student/assignments', requireStudent, async (req: AuthedRequest, res) => {
  try {
    const studentId = req.authUser!.id;
    const [views, gradeSummary] = await Promise.all([
      getStudentAssignmentsView(studentId),
      getStudentGradeSummary(studentId),
    ]);
    res.json({ assignments: views, gradeSummary });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '課題情報の取得に失敗しました。' });
  }
});

app.post('/api/student/assignments/:id/submit', requireStudent, async (req: AuthedRequest, res) => {
  try {
    const studentId = req.authUser!.id;
    const assignmentId = Number(req.params.id);
    const { content } = req.body as { content?: string };
    const cleanContent = String(content ?? '').trim();

    if (!cleanContent) {
      res.status(400).json({ error: '回答文章を入力してください。' });
      return;
    }

    const assignment = await getAssignmentById(assignmentId, true);
    if (!assignment || !isStudentAssigned(assignment, studentId)) {
      res.status(403).json({ error: 'この課題への提出権限がありません。' });
      return;
    }

    const extensions = await getExtensionsForStudentAssignment(assignmentId, studentId);
    const effectiveDeadline = getEffectiveDeadline(assignment.deadline, extensions);
    if (Date.now() > new Date(effectiveDeadline).getTime()) {
      res.status(403).json({ error: '提出期限を過ぎているため提出できません。必要な場合は先生に相談してください。' });
      return;
    }

    const supabase = getSupabase();
    const { data: latestAttemptRows, error: attErr } = await supabase
      .from('submissions')
      .select('attempt_number')
      .eq('assignment_id', assignmentId)
      .eq('student_id', studentId)
      .order('attempt_number', { ascending: false })
      .limit(1);
    if (attErr) throw attErr;

    const maxAttempt = latestAttemptRows && latestAttemptRows.length > 0 ? Number(latestAttemptRows[0].attempt_number) : 0;
    const attemptNumber = maxAttempt + 1;
    const now = new Date().toISOString();

    const { data: insertedSub, error: insErr } = await supabase
      .from('submissions')
      .insert({
        assignment_id: assignmentId,
        student_id: studentId,
        attempt_number: attemptNumber,
        content: cleanContent,
        status: 'pending',
        score: null,
        strengths: '',
        improvements: '',
        ungradable_reason: '',
        criteria_evaluations_json: '[]',
        teacher_note: '',
        graded_by: null,
        submitted_at: now,
        graded_at: null,
      })
      .select('id')
      .single();
    if (insErr) throw insErr;

    const subId = Number(insertedSub.id);

    try {
      const outcome = await gradeSubmissionWithAi(assignment, cleanContent);
      const gradedAt = new Date().toISOString();
      const status = outcome.isGradable ? 'graded' : 'ungradable';

      const { error: updErr } = await supabase
        .from('submissions')
        .update({
          status,
          score: outcome.score,
          strengths: outcome.strengths,
          improvements: outcome.improvements,
          ungradable_reason: outcome.ungradableReason,
          criteria_evaluations_json: JSON.stringify(outcome.criteriaEvaluations),
          graded_by: 'ai',
          graded_at: gradedAt,
        })
        .eq('id', subId);
      if (updErr) throw updErr;

      const saved = (await getSubmissionById(subId))!;
      const views = await getStudentAssignmentsView(studentId);
      const currentView = views.find((v) => v.assignment.id === assignmentId);
      const gradeSummary = await getStudentGradeSummary(studentId);

      res.status(201).json({
        submission: saved,
        highestScore: currentView ? getHighestScore(currentView.submissions) : saved.score,
        gradeSummary,
      });
    } catch (err) {
      const saved = (await getSubmissionById(subId))!;
      const errMsg = err instanceof Error ? err.message : 'AI自動採点中にエラーが発生しました。';
      res.status(201).json({
        submission: saved,
        aiError: errMsg,
        gradeSummary: await getStudentGradeSummary(studentId),
      });
    }
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '提出処理に失敗しました。' });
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
  } else if (!process.env.VERCEL) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  if (!process.env.VERCEL) {
    app.listen(PORT, '0.0.0.0', async () => {
      console.log(`Server listening on http://localhost:${PORT}`);
      try {
        console.log(`Registered teachers: ${await getTeacherCount()}`);
      } catch {
        // ignore startup log error
      }
    });
  }
}

startServer();

export default app;
