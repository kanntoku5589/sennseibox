import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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

export const MATERIALS_BUCKET = 'materials';

let supabaseInstance: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (supabaseInstance) return supabaseInstance;
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) {
    throw new Error('SUPABASE_URL または SUPABASE_SERVICE_ROLE_KEY が設定されていません。');
  }
  supabaseInstance = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return supabaseInstance;
}

export async function getTeacherCount(): Promise<number> {
  const supabase = getSupabase();
  const { count, error } = await supabase
    .from('teachers')
    .select('*', { count: 'exact', head: true });
  if (error) throw error;
  return count ?? 0;
}

export async function getStudentCount(): Promise<number> {
  const supabase = getSupabase();
  const { count, error } = await supabase
    .from('students')
    .select('*', { count: 'exact', head: true });
  if (error) throw error;
  return count ?? 0;
}

export async function needsInitialSetup(): Promise<boolean> {
  const envPass = (process.env.TEACHER_PASSCODE || '').trim();
  const teacherCnt = await getTeacherCount();
  return teacherCnt === 0 && !envPass;
}

export async function bootstrapEnvTeacherIfConfigured(): Promise<void> {
  const envPass = (process.env.TEACHER_PASSCODE || '').trim();
  if (!envPass) return;
  const supabase = getSupabase();
  const hash = hashPassword(envPass);
  const now = new Date().toISOString();

  const { data: existing, error: selErr } = await supabase
    .from('teachers')
    .select('id')
    .eq('teacher_id', 'teacher01')
    .maybeSingle();
  if (selErr) throw selErr;

  if (!existing) {
    const { error: insErr } = await supabase.from('teachers').insert({
      teacher_id: 'teacher01',
      name: '担当教員',
      password_hash: hash,
      created_at: now,
    });
    if (insErr) throw insErr;
  } else {
    const { error: updErr } = await supabase
      .from('teachers')
      .update({ password_hash: hash })
      .eq('id', existing.id);
    if (updErr) throw updErr;
  }
}

export async function seedInitialClassData(studentPassword: string): Promise<void> {
  const count = await getStudentCount();
  if (count > 0) return;

  const supabase = getSupabase();
  const now = new Date();
  const isoNow = now.toISOString();
  const studentHash = hashPassword(studentPassword);

  const sampleStudents = [
    { grade: 1, class_name: '1組', attendance_no: 1, name: '佐藤 陽菜', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 2, name: '鈴木 蓮', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 3, name: '高橋 葵', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 4, name: '田中 陽翔', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 5, name: '伊藤 凛', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 6, name: '渡辺 湊', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 7, name: '山本 結衣', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 8, name: '中村 大翔', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 9, name: '小林 美咲', password_hash: studentHash, created_at: isoNow },
    { grade: 1, class_name: '1組', attendance_no: 10, name: '加藤 悠真', password_hash: studentHash, created_at: isoNow },
  ];

  const { data: insertedStudents, error: stuErr } = await supabase
    .from('students')
    .insert(sampleStudents)
    .select('id')
    .order('id', { ascending: true });
  if (stuErr) throw stuErr;

  const studentIds = (insertedStudents ?? []).map((r) => Number(r.id));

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

  const { data: insertedAssignments, error: asgErr } = await supabase
    .from('assignments')
    .insert([
      {
        title: '国語：『走れメロス』心情変化と信頼の考察',
        prompt: '『走れメロス』を読み、メロスが途中で挫けそうになりながらも再び走り出した理由と、王ディオニスの心の変化について、本文の具体的な場面を挙げながら200字〜400字程度でまとめなさい。',
        deadline: pastDeadline,
        target_type: 'all',
        is_transcription: 0,
        criteria_json: JSON.stringify(criteria1),
        created_at: isoNow,
        updated_at: isoNow,
      },
      {
        title: '古文書き写し：『竹取物語』冒頭',
        prompt: '次の『竹取物語』冒頭の一節を、漢字・歴史的仮名遣い・句読点まで一字一句正確に書き写しなさい。\n\n「今は昔、竹取の翁といふものありけり。野山にまじりて竹を取りつつ、よろづのことに使ひけり。名をば、さぬきの造となむいひける。」',
        deadline: futureDeadline1,
        target_type: 'all',
        is_transcription: 1,
        criteria_json: JSON.stringify(criteria2),
        created_at: isoNow,
        updated_at: isoNow,
      },
      {
        title: '理科発展：植物の蒸散実験 考察まとめ',
        prompt: '葉の表側・裏側・茎それぞれにワセリンを塗った3つの条件と、何も塗らない対照実験を比較し、気孔の分布と蒸散量の関係について自分の言葉で考察を記述しなさい。',
        deadline: futureDeadline2,
        target_type: 'specific',
        is_transcription: 0,
        criteria_json: JSON.stringify(criteria3),
        created_at: isoNow,
        updated_at: isoNow,
      },
    ])
    .select('id')
    .order('id', { ascending: true });
  if (asgErr) throw asgErr;

  const a1Id = Number(insertedAssignments![0].id);
  const a2Id = Number(insertedAssignments![1].id);
  const a3Id = Number(insertedAssignments![2].id);

  const targetsToInsert: Array<{ assignment_id: number; student_id: number }> = [];
  for (const idx of [0, 1, 3, 6]) {
    if (studentIds[idx]) {
      targetsToInsert.push({ assignment_id: a3Id, student_id: studentIds[idx] });
    }
  }
  if (targetsToInsert.length > 0) {
    const { error: tgtErr } = await supabase.from('assignment_targets').insert(targetsToInsert);
    if (tgtErr) throw tgtErr;
  }

  const extendedDeadline = new Date(new Date(pastDeadline).getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const { error: extErr } = await supabase.from('deadline_extensions').insert({
    assignment_id: a1Id,
    student_id: studentIds[9],
    extended_days: 3,
    previous_deadline: pastDeadline,
    new_deadline: extendedDeadline,
    reason: '体調不良による公欠のため',
    extended_by_name: '担当教員',
    created_at: isoNow,
  });
  if (extErr) throw extErr;

  const subTime1 = new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000).toISOString();
  const subTime2 = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();

  const submissionsToInsert = [
    {
      assignment_id: a1Id,
      student_id: studentIds[0],
      attempt_number: 1,
      content: 'メロスはセリヌンティウスの信頼に応えるために走り続け、最後には王様も人を信じる気持ちを取り戻しました。',
      status: 'graded',
      score: 3,
      strengths: '物語の主題である「信頼」を簡潔に捉えています。',
      improvements: '途中で挫けそうになった具体的な場面や本文の引用を加えるとさらに説得力が増します。',
      ungradable_reason: '',
      criteria_evaluations_json: JSON.stringify([
        { criterionId: 'c1', criterionName: '心情変化の読み取り', score: 3, comment: '結論は合っていますが過程の説明が短いです。' },
        { criterionId: 'c2', criterionName: '本文の根拠の引用', score: 2, comment: '具体的な場面の引用が不足しています。' },
        { criterionId: 'c3', criterionName: '文章構成・表記', score: 4, comment: '読みやすく誤字もありません。' },
      ]),
      teacher_note: '',
      graded_by: 'ai',
      submitted_at: subTime1,
      graded_at: subTime1,
    },
    {
      assignment_id: a1Id,
      student_id: studentIds[0],
      attempt_number: 2,
      content: 'メロスは濁流や山賊に阻まれ「もう駄目だ」と一度は諦めかけましたが、友であるセリヌンティウスが自分を信じて待っていることを思い出し、再び立ち上がりました。また、最後まで約束を守り抜いたメロスの姿を見て、人を疑い続けていた王ディオニスも「わしも仲間にいれてくれ」と心を動かされ、人を信じる喜びを取り戻しました。',
      status: 'graded',
      score: 5,
      strengths: 'メロスが挫折から立ち直る契機と、王の改心の場面を本文の言葉を引用しながら的確に説明できています。',
      improvements: '非常に完成度の高い回答です。段落分けや接続詞の使い方も自然で、論理的にまとまっています。',
      ungradable_reason: '',
      criteria_evaluations_json: JSON.stringify([
        { criterionId: 'c1', criterionName: '心情変化の読み取り', score: 5, comment: '両者の心情変化を対比して深く捉えています。' },
        { criterionId: 'c2', criterionName: '本文の根拠の引用', score: 5, comment: 'セリフや場面を効果的に引用できています。' },
        { criterionId: 'c3', criterionName: '文章構成・表記', score: 5, comment: '誤字脱字がなく、構成も明確です。' },
      ]),
      teacher_note: '',
      graded_by: 'ai',
      submitted_at: subTime2,
      graded_at: subTime2,
    },
    ...(
      [
        [1, 'メロスは体力も尽きかけた時、友人の信頼を裏切らないために走り切りました。王は二人の友情を見て考えを改めました。', 4, 'メロスの責任感と王の変化がわかりやすく述べられています。', '王がなぜ考えを改めたのか、本文のセリフに触れると5点に近づきます。'],
        [2, 'メロスは途中で水を飲んで元気を取り戻し、王様のところまで間に合いました。最後にお互いを殴り合ったのが印象的でした。', 3, '印象的な場面を挙げて自分の言葉で書けています。', '内面の心情変化や「信頼」というテーマへの考察を深めましょう。'],
        [3, '川が氾濫し山賊に襲われて絶望したメロスでしたが、フィロストラトスの言葉や泉の水によって友への信実を思い出し、太陽の沈む前に刑場へ到達しました。王はその真実の姿に打たれ、孤独な不信から解放されました。', 5, '物語の転換点を押さえ、主題である「信実」と王の解放を的確に論じています。', '特になし。非常に優れた考察です。'],
        [4, 'メロスは友との約束を守るため必死に走りました。王も最後には許してくれました。', 2, '大まかなあらすじは把握できています。', '文章量が不足しています。指定字数（200字以上）を意識して根拠を書き足しましょう。'],
        [5, 'メロスが走り直したのは、妹の結婚式を済ませた後の責任感と、自分を待っている親友を裏切れないという強い思いからです。王は処刑場での二人の姿を見て、人の心は信じられるものだと気づきました。', 4, '行動の背景にある責任感と王の気づきがよく整理されています。', '本文中の具体的な表現を一つ引用できるとさらに良くなります。'],
        [6, '友情が大切だと思いました。メロスはすごいと思いました。', 2, '感想の方向性は課題に沿っています。', '感想文ではなく、本文の根拠を示した説明文として200字以上でまとめ直してください。'],
      ] as Array<[number, string, number, string, string]>
    ).map(([idx, text, score, str, imp]) => ({
      assignment_id: a1Id,
      student_id: studentIds[idx],
      attempt_number: 1,
      content: text,
      status: 'graded',
      score,
      strengths: str,
      improvements: imp,
      ungradable_reason: '',
      criteria_evaluations_json: JSON.stringify([
        { criterionId: 'c1', criterionName: '心情変化の読み取り', score, comment: str },
        { criterionId: 'c2', criterionName: '本文の根拠の引用', score: Math.max(1, score - 1), comment: imp },
        { criterionId: 'c3', criterionName: '文章構成・表記', score, comment: '文末表現が統一されています。' },
      ]),
      teacher_note: '',
      graded_by: 'ai',
      submitted_at: subTime2,
      graded_at: subTime2,
    })),
    {
      assignment_id: a1Id,
      student_id: studentIds[7],
      attempt_number: 1,
      content: 'あああテスト未入力',
      status: 'ungradable',
      score: null,
      strengths: '',
      improvements: '',
      ungradable_reason: '提出文章がテスト文字列であり、課題に対する回答としての内容が読み取れないため採点できません。',
      criteria_evaluations_json: JSON.stringify([]),
      teacher_note: '',
      graded_by: 'ai',
      submitted_at: subTime2,
      graded_at: subTime2,
    },
    {
      assignment_id: a2Id,
      student_id: studentIds[0],
      attempt_number: 1,
      content: '今は昔、竹取の翁といふものありけり。野山にまじりて竹を取りつつ、よろづのことに使ひけり。名をば、さぬきの造となむいひける。',
      status: 'graded',
      score: 5,
      strengths: '漢字、歴史的仮名遣い、句読点まで一字一句正確に書き写せています。',
      improvements: '誤りはありません。完璧な書き写しです。',
      ungradable_reason: '',
      criteria_evaluations_json: JSON.stringify([
        { criterionId: 't1', criterionName: '漢字・仮名遣いの一致', score: 5, comment: '歴史的仮名遣い（といふ、使ひ、なむ）まで完全一致しています。' },
        { criterionId: 't2', criterionName: '句読点・表記の正確さ', score: 5, comment: '句読点の位置も正確です。' },
      ]),
      teacher_note: '',
      graded_by: 'ai',
      submitted_at: subTime2,
      graded_at: subTime2,
    },
    {
      assignment_id: a2Id,
      student_id: studentIds[1],
      attempt_number: 1,
      content: '今は昔、竹取の翁という者ありけり。野山にまじりて竹を取りつつ、よろづのことに使いけり。名をば、さぬきの造となむいひける。',
      status: 'graded',
      score: 3,
      strengths: '全体の文脈と多くの表記は正しく書き写せています。',
      improvements: '「といふ」「使ひけり」の歴史的仮名遣いが現代仮名遣い（「という」「使いけり」）になっており、「もの」が漢字「者」になっています。',
      ungradable_reason: '',
      criteria_evaluations_json: JSON.stringify([
        { criterionId: 't1', criterionName: '漢字・仮名遣いの一致', score: 3, comment: '3箇所の表記揺れ・仮名遣いの誤りがあります。' },
        { criterionId: 't2', criterionName: '句読点・表記の正確さ', score: 4, comment: '句読点は正しく打てています。' },
      ]),
      teacher_note: '',
      graded_by: 'ai',
      submitted_at: subTime2,
      graded_at: subTime2,
    },
    {
      assignment_id: a2Id,
      student_id: studentIds[3],
      attempt_number: 1,
      content: '今は昔、竹取の翁といふものありけり。野山にまじりて竹を取りつつ、よろづのことに使ひけり。名をば、さぬきの造となんいひける。',
      status: 'graded',
      score: 4,
      strengths: 'ほぼ正確に書き写せており、句読点も適切です。',
      improvements: '末尾の「となむ」が「となん」になっています。原文通りに修正すると満点になります。',
      ungradable_reason: '',
      criteria_evaluations_json: JSON.stringify([
        { criterionId: 't1', criterionName: '漢字・仮名遣いの一致', score: 4, comment: '1箇所のみ「なむ」が「なん」になっています。' },
        { criterionId: 't2', criterionName: '句読点・表記の正確さ', score: 5, comment: '句読点は完全一致です。' },
      ]),
      teacher_note: '',
      graded_by: 'ai',
      submitted_at: subTime2,
      graded_at: subTime2,
    },
  ];

  const { error: subErr } = await supabase.from('submissions').insert(submissionsToInsert);
  if (subErr) throw subErr;
}

export async function listClasses(): Promise<Array<{ grade: number; className: string }>> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('students')
    .select('grade, class_name')
    .order('grade', { ascending: true })
    .order('class_name', { ascending: true });
  if (error) throw error;

  const seen = new Set<string>();
  const result: Array<{ grade: number; className: string }> = [];
  for (const row of data ?? []) {
    const key = `${row.grade}__${row.class_name}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ grade: Number(row.grade), className: String(row.class_name) });
    }
  }
  return result;
}

export async function listStudents(filters?: { grade?: number; className?: string }): Promise<StudentRecord[]> {
  const supabase = getSupabase();
  let query = supabase
    .from('students')
    .select('id, grade, class_name, attendance_no, name, created_at');

  if (filters?.grade) {
    query = query.eq('grade', filters.grade);
  }
  if (filters?.className) {
    query = query.eq('class_name', filters.className);
  }

  const { data, error } = await query
    .order('grade', { ascending: true })
    .order('class_name', { ascending: true })
    .order('attendance_no', { ascending: true });
  if (error) throw error;

  return (data ?? []).map((r) => ({
    id: Number(r.id),
    grade: Number(r.grade),
    className: String(r.class_name),
    attendanceNo: Number(r.attendance_no),
    name: String(r.name),
    createdAt: String(r.created_at),
  }));
}

export async function getStudentById(studentId: number): Promise<StudentRecord | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('students')
    .select('id, grade, class_name, attendance_no, name, created_at')
    .eq('id', studentId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: Number(data.id),
    grade: Number(data.grade),
    className: String(data.class_name),
    attendanceNo: Number(data.attendance_no),
    name: String(data.name),
    createdAt: String(data.created_at),
  };
}

async function mapAssignmentRows(
  rows: Array<{
    id: number;
    title: string;
    prompt: string;
    deadline: string;
    target_type: 'all' | 'specific';
    is_transcription: number;
    criteria_json: string;
    created_at: string;
    updated_at: string;
  }>,
  includePrivateMaterials: boolean
): Promise<Assignment[]> {
  if (rows.length === 0) return [];
  const supabase = getSupabase();
  const ids = rows.map((r) => Number(r.id));

  const { data: targetRows, error: tgtErr } = await supabase
    .from('assignment_targets')
    .select('assignment_id, student_id')
    .in('assignment_id', ids);
  if (tgtErr) throw tgtErr;

  let matQuery = supabase
    .from('materials')
    .select('id, assignment_id, original_name, mime_type, size_bytes, is_public, created_at')
    .in('assignment_id', ids)
    .order('id', { ascending: true });
  if (!includePrivateMaterials) {
    matQuery = matQuery.eq('is_public', 1);
  }
  const { data: matRows, error: matErr } = await matQuery;
  if (matErr) throw matErr;

  const targetMap = new Map<number, number[]>();
  for (const t of targetRows ?? []) {
    const aid = Number(t.assignment_id);
    if (!targetMap.has(aid)) targetMap.set(aid, []);
    targetMap.get(aid)!.push(Number(t.student_id));
  }

  const matMap = new Map<number, ReferenceMaterial[]>();
  for (const m of matRows ?? []) {
    const aid = Number(m.assignment_id);
    if (!matMap.has(aid)) matMap.set(aid, []);
    matMap.get(aid)!.push({
      id: Number(m.id),
      assignmentId: aid,
      originalName: String(m.original_name),
      mimeType: String(m.mime_type),
      sizeBytes: Number(m.size_bytes),
      isPublic: Number(m.is_public) === 1,
      createdAt: String(m.created_at),
    });
  }

  return rows.map((row) => {
    const aid = Number(row.id);
    let criteria: GradingCriterion[] = [];
    try {
      criteria = JSON.parse(row.criteria_json) as GradingCriterion[];
    } catch {
      criteria = [];
    }
    return {
      id: aid,
      title: String(row.title),
      prompt: String(row.prompt),
      deadline: String(row.deadline),
      targetType: row.target_type,
      targetStudentIds: targetMap.get(aid) ?? [],
      isTranscription: Number(row.is_transcription) === 1,
      criteria,
      materials: matMap.get(aid) ?? [],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  });
}

export async function listAssignments(includePrivateMaterials: boolean): Promise<Assignment[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('assignments')
    .select('*')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  if (error) throw error;
  return mapAssignmentRows((data ?? []) as Parameters<typeof mapAssignmentRows>[0], includePrivateMaterials);
}

export async function getAssignmentById(id: number, includePrivateMaterials: boolean): Promise<Assignment | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('assignments')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const list = await mapAssignmentRows([data as Parameters<typeof mapAssignmentRows>[0][0]], includePrivateMaterials);
  return list[0] ?? null;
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
    id: Number(row.id),
    assignmentId: Number(row.assignment_id),
    studentId: Number(row.student_id),
    attemptNumber: Number(row.attempt_number),
    content: String(row.content),
    status: row.status,
    score: row.score === null ? null : Number(row.score),
    strengths: String(row.strengths ?? ''),
    improvements: String(row.improvements ?? ''),
    ungradableReason: String(row.ungradable_reason ?? ''),
    criteriaEvaluations,
    teacherNote: String(row.teacher_note ?? ''),
    gradedBy: row.graded_by,
    submittedAt: String(row.submitted_at),
    gradedAt: row.graded_at ? String(row.graded_at) : null,
  };
}

export async function getExtensionsForStudentAssignment(
  assignmentId: number,
  studentId: number
): Promise<DeadlineExtension[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('deadline_extensions')
    .select('*')
    .eq('assignment_id', assignmentId)
    .eq('student_id', studentId)
    .order('id', { ascending: true });
  if (error) throw error;

  return (data ?? []).map((r) => ({
    id: Number(r.id),
    assignmentId: Number(r.assignment_id),
    studentId: Number(r.student_id),
    extendedDays: Number(r.extended_days),
    previousDeadline: String(r.previous_deadline),
    newDeadline: String(r.new_deadline),
    reason: String(r.reason ?? ''),
    extendedByName: String(r.extended_by_name),
    createdAt: String(r.created_at),
  }));
}

export function getEffectiveDeadline(baseDeadline: string, extensions: DeadlineExtension[]): string {
  if (extensions.length === 0) return baseDeadline;
  return extensions[extensions.length - 1].newDeadline;
}

export async function getSubmissionsForStudentAssignment(
  assignmentId: number,
  studentId: number
): Promise<Submission[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('submissions')
    .select('*')
    .eq('assignment_id', assignmentId)
    .eq('student_id', studentId)
    .order('attempt_number', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r) => mapSubmissionRow(r as Parameters<typeof mapSubmissionRow>[0]));
}

export async function getSubmissionById(submissionId: number): Promise<Submission | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('submissions')
    .select('*')
    .eq('id', submissionId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapSubmissionRow(data as Parameters<typeof mapSubmissionRow>[0]) : null;
}

export function getHighestScore(submissions: Submission[]): number | null {
  const validScores = submissions
    .filter((s) => (s.status === 'graded' || s.status === 'teacher_edited') && typeof s.score === 'number')
    .map((s) => s.score as number);
  if (validScores.length === 0) return null;
  return Math.max(...validScores);
}

export async function getTeacherSubmissionMatrix(
  assignmentId: number,
  filters?: { grade?: number; className?: string }
): Promise<TeacherSubmissionRow[]> {
  const assignment = await getAssignmentById(assignmentId, true);
  if (!assignment) return [];

  const students = await listStudents(filters);
  const results: TeacherSubmissionRow[] = [];

  for (const student of students) {
    const assigned = isStudentAssigned(assignment, student.id);
    if (!assigned) continue;

    const extensions = await getExtensionsForStudentAssignment(assignmentId, student.id);
    const effectiveDeadline = getEffectiveDeadline(assignment.deadline, extensions);
    const totalExtendedDays = extensions.reduce((acc, e) => acc + e.extendedDays, 0);
    const allSubmissions = await getSubmissionsForStudentAssignment(assignmentId, student.id);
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

export async function getStudentAssignmentsView(studentId: number): Promise<StudentAssignmentView[]> {
  const assignments = await listAssignments(false);
  const nowMs = Date.now();
  const views: StudentAssignmentView[] = [];

  for (const assignment of assignments) {
    if (!isStudentAssigned(assignment, studentId)) continue;
    const extensions = await getExtensionsForStudentAssignment(assignment.id, studentId);
    const effectiveDeadline = getEffectiveDeadline(assignment.deadline, extensions);
    const totalExtendedDays = extensions.reduce((acc, e) => acc + e.extendedDays, 0);
    const submissions = await getSubmissionsForStudentAssignment(assignment.id, studentId);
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

export async function computeStudentAnnualAverage(studentId: number): Promise<{
  annualAverage: number | null;
  gradedAssignmentCount: number;
  totalAssignedCount: number;
}> {
  const views = await getStudentAssignmentsView(studentId);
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

export async function calculateRelativeGrades(params: {
  scopeType: 'annual' | 'assignment';
  assignmentId: number | null;
  aPct: number;
  bPct: number;
  cPct: number;
  publish?: boolean;
}): Promise<GradeManagementData> {
  const { scopeType, assignmentId, aPct, bPct, cPct } = params;
  const nowIso = new Date().toISOString();
  const supabase = getSupabase();

  const allStudents = await listStudents();
  const assignment =
    scopeType === 'assignment' && assignmentId ? await getAssignmentById(assignmentId, true) : null;

  const eligibleRows: Array<{
    student: StudentRecord;
    metricScore: number | null;
  }> = [];

  for (const student of allStudents) {
    if (scopeType === 'assignment') {
      if (!assignment || !isStudentAssigned(assignment, student.id)) continue;
      const subs = await getSubmissionsForStudentAssignment(assignment.id, student.id);
      const hi = getHighestScore(subs);
      eligibleRows.push({ student, metricScore: hi });
    } else {
      const { annualAverage } = await computeStudentAnnualAverage(student.id);
      eligibleRows.push({ student, metricScore: annualAverage });
    }
  }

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

  const existingQuery =
    scopeType === 'annual'
      ? supabase
          .from('grade_publications')
          .select('*')
          .eq('scope_type', 'annual')
          .is('assignment_id', null)
          .maybeSingle()
      : supabase
          .from('grade_publications')
          .select('*')
          .eq('scope_type', 'assignment')
          .eq('assignment_id', assignmentId!)
          .maybeSingle();

  const { data: existingPub, error: pubSelErr } = await existingQuery;
  if (pubSelErr) throw pubSelErr;

  let pubId: number;
  let isPublished = existingPub ? Number(existingPub.is_published) === 1 : false;
  let publishedAt = existingPub?.published_at ? String(existingPub.published_at) : null;

  if (typeof params.publish === 'boolean') {
    isPublished = params.publish;
    publishedAt = params.publish ? nowIso : null;
  }

  if (!existingPub) {
    const { data: insPub, error: pubInsErr } = await supabase
      .from('grade_publications')
      .insert({
        scope_type: scopeType,
        assignment_id: scopeType === 'assignment' ? assignmentId : null,
        a_pct: aPct,
        b_pct: bPct,
        c_pct: cPct,
        is_published: isPublished ? 1 : 0,
        published_at: publishedAt,
        updated_at: nowIso,
      })
      .select('id')
      .single();
    if (pubInsErr) throw pubInsErr;
    pubId = Number(insPub.id);
  } else {
    pubId = Number(existingPub.id);
    const { error: pubUpdErr } = await supabase
      .from('grade_publications')
      .update({
        a_pct: aPct,
        b_pct: bPct,
        c_pct: cPct,
        is_published: isPublished ? 1 : 0,
        published_at: publishedAt,
        updated_at: nowIso,
      })
      .eq('id', pubId);
    if (pubUpdErr) throw pubUpdErr;
  }

  const { error: delRelErr } = await supabase
    .from('student_relative_grades')
    .delete()
    .eq('publication_id', pubId);
  if (delRelErr) throw delRelErr;

  const relRowsToInsert = eligibleRows.map((r) => ({
    publication_id: pubId,
    student_id: r.student.id,
    metric_score: r.metricScore,
    rank_letter: r.metricScore !== null ? (rankMap.get(r.student.id) ?? 'C') : null,
  }));

  if (relRowsToInsert.length > 0) {
    const { error: insRelErr } = await supabase.from('student_relative_grades').insert(relRowsToInsert);
    if (insRelErr) throw insRelErr;
  }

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
      countA: grp.items.filter((i) => i.rankLetter === 'A').length,
      countB: grp.items.filter((i) => i.rankLetter === 'B').length,
      countC: grp.items.filter((i) => i.rankLetter === 'C').length,
      ungradedCount: grp.items.filter((i) => i.metricScore === null).length,
    };
  });

  const gradedAll = rows.filter((r) => r.metricScore !== null);
  const overallAverage =
    gradedAll.length > 0
      ? Math.round((gradedAll.reduce((acc, i) => acc + (i.metricScore as number), 0) / gradedAll.length) * 100) / 100
      : null;

  return {
    scopeType,
    assignmentId: scopeType === 'assignment' ? assignmentId : null,
    assignmentTitle: assignment ? assignment.title : null,
    aPct,
    bPct,
    cPct,
    isPublished,
    publishedAt,
    updatedAt: nowIso,
    overallAverage,
    totalStudents: rows.length,
    gradedStudents: gradedAll.length,
    countA: rows.filter((r) => r.rankLetter === 'A').length,
    countB: rows.filter((r) => r.rankLetter === 'B').length,
    countC: rows.filter((r) => r.rankLetter === 'C').length,
    classSummaries,
    rows,
  };
}

export async function getStoredGradeManagement(
  scopeType: 'annual' | 'assignment',
  assignmentId: number | null
): Promise<GradeManagementData> {
  const supabase = getSupabase();
  const nowIso = new Date().toISOString();

  const existingQuery =
    scopeType === 'annual'
      ? supabase
          .from('grade_publications')
          .select('*')
          .eq('scope_type', 'annual')
          .is('assignment_id', null)
          .maybeSingle()
      : supabase
          .from('grade_publications')
          .select('*')
          .eq('scope_type', 'assignment')
          .eq('assignment_id', assignmentId!)
          .maybeSingle();

  const { data: pubRow, error: pubErr } = await existingQuery;
  if (pubErr) throw pubErr;

  if (!pubRow) {
    return calculateRelativeGrades({
      scopeType,
      assignmentId: scopeType === 'assignment' ? assignmentId : null,
      aPct: 25,
      bPct: 50,
      cPct: 25,
      publish: false,
    });
  }

  const pubId = Number(pubRow.id);
  const aPct = Number(pubRow.a_pct ?? 25);
  const bPct = Number(pubRow.b_pct ?? 50);
  const cPct = Number(pubRow.c_pct ?? 25);
  const isPublished = Number(pubRow.is_published) === 1;
  const publishedAt = pubRow.published_at ? String(pubRow.published_at) : null;
  const updatedAt = pubRow.updated_at ? String(pubRow.updated_at) : nowIso;

  const assignment =
    scopeType === 'assignment' && assignmentId ? await getAssignmentById(assignmentId, true) : null;

  const { data: relRows, error: relErr } = await supabase
    .from('student_relative_grades')
    .select('student_id, metric_score, rank_letter')
    .eq('publication_id', pubId);
  if (relErr) throw relErr;

  const allStudents = await listStudents();
  const studentMap = new Map<number, StudentRecord>();
  for (const s of allStudents) {
    studentMap.set(s.id, s);
  }

  const rows: RelativeGradeRow[] = [];
  for (const r of relRows ?? []) {
    const sid = Number(r.student_id);
    const st = studentMap.get(sid);
    if (!st) continue;
    rows.push({
      studentId: st.id,
      grade: st.grade,
      className: st.className,
      attendanceNo: st.attendanceNo,
      name: st.name,
      metricScore: r.metric_score === null ? null : Number(r.metric_score),
      rankLetter:
        r.rank_letter === 'A' || r.rank_letter === 'B' || r.rank_letter === 'C'
          ? r.rank_letter
          : null,
    });
  }

  rows.sort((a, b) => {
    if (a.grade !== b.grade) return a.grade - b.grade;
    if (a.className !== b.className) return a.className.localeCompare(b.className);
    return a.attendanceNo - b.attendanceNo;
  });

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
      countA: grp.items.filter((i) => i.rankLetter === 'A').length,
      countB: grp.items.filter((i) => i.rankLetter === 'B').length,
      countC: grp.items.filter((i) => i.rankLetter === 'C').length,
      ungradedCount: grp.items.filter((i) => i.metricScore === null).length,
    };
  });

  const gradedAll = rows.filter((r) => r.metricScore !== null);
  const overallAverage =
    gradedAll.length > 0
      ? Math.round((gradedAll.reduce((acc, i) => acc + (i.metricScore as number), 0) / gradedAll.length) * 100) / 100
      : null;

  return {
    scopeType,
    assignmentId: scopeType === 'assignment' ? assignmentId : null,
    assignmentTitle: assignment ? assignment.title : null,
    aPct,
    bPct,
    cPct,
    isPublished,
    publishedAt,
    updatedAt,
    overallAverage,
    totalStudents: rows.length,
    gradedStudents: gradedAll.length,
    countA: rows.filter((r) => r.rankLetter === 'A').length,
    countB: rows.filter((r) => r.rankLetter === 'B').length,
    countC: rows.filter((r) => r.rankLetter === 'C').length,
    classSummaries,
    rows,
  };
}

export async function getStudentGradeSummary(studentId: number): Promise<StudentGradeSummary> {
  const supabase = getSupabase();
  const views = await getStudentAssignmentsView(studentId);
  const { annualAverage, gradedAssignmentCount, totalAssignedCount } =
    await computeStudentAnnualAverage(studentId);

  const { data: annualPub, error: annErr } = await supabase
    .from('grade_publications')
    .select('id, is_published, published_at')
    .eq('scope_type', 'annual')
    .is('assignment_id', null)
    .maybeSingle();
  if (annErr) throw annErr;

  let annualRank: 'A' | 'B' | 'C' | null = null;
  const isAnnualPublished = annualPub ? Number(annualPub.is_published) === 1 : false;
  const annualPublishedAt = annualPub?.published_at ? String(annualPub.published_at) : null;

  if (annualPub && isAnnualPublished) {
    const { data: rel, error: relErr } = await supabase
      .from('student_relative_grades')
      .select('rank_letter')
      .eq('publication_id', Number(annualPub.id))
      .eq('student_id', studentId)
      .maybeSingle();
    if (relErr) throw relErr;
    if (rel?.rank_letter === 'A' || rel?.rank_letter === 'B' || rel?.rank_letter === 'C') {
      annualRank = rel.rank_letter;
    }
  }

  const { data: asgPubs, error: asgPubErr } = await supabase
    .from('grade_publications')
    .select('id, assignment_id, is_published, published_at')
    .eq('scope_type', 'assignment');
  if (asgPubErr) throw asgPubErr;

  const pubByAssignmentId = new Map<
    number,
    { pubId: number; isPublished: boolean; publishedAt: string | null }
  >();
  for (const p of asgPubs ?? []) {
    if (p.assignment_id !== null && p.assignment_id !== undefined) {
      pubByAssignmentId.set(Number(p.assignment_id), {
        pubId: Number(p.id),
        isPublished: Number(p.is_published) === 1,
        publishedAt: p.published_at ? String(p.published_at) : null,
      });
    }
  }

  const assignmentGrades = [];
  for (const v of views) {
    const pubInfo = pubByAssignmentId.get(v.assignment.id);
    let rankLetter: 'A' | 'B' | 'C' | null = null;
    if (pubInfo && pubInfo.isPublished) {
      const { data: rel, error: relErr } = await supabase
        .from('student_relative_grades')
        .select('rank_letter')
        .eq('publication_id', pubInfo.pubId)
        .eq('student_id', studentId)
        .maybeSingle();
      if (relErr) throw relErr;
      if (rel?.rank_letter === 'A' || rel?.rank_letter === 'B' || rel?.rank_letter === 'C') {
        rankLetter = rel.rank_letter;
      }
    }

    assignmentGrades.push({
      assignmentId: v.assignment.id,
      title: v.assignment.title,
      highestScore: v.highestScore,
      isPublished: pubInfo ? pubInfo.isPublished : false,
      publishedAt: pubInfo ? pubInfo.publishedAt : null,
      rankLetter,
    });
  }

  return {
    studentId,
    annualAverage,
    gradedAssignmentCount,
    totalAssignedCount,
    isAnnualPublished,
    annualPublishedAt,
    annualRank,
    assignmentGrades,
  };
}
