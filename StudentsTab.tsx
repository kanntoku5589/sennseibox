import React, { useMemo, useState } from 'react';
import { Download, Pencil, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { apiDownloadBlob, apiFetch } from '../../api.ts';
import type { Assignment, StudentRecord } from '../../types.ts';

interface StudentsTabProps {
  students: StudentRecord[];
  classes: Array<{ grade: number; className: string }>;
  assignments: Assignment[];
  onRefresh: () => Promise<void>;
}

export const StudentsTab: React.FC<StudentsTabProps> = ({
  students,
  classes,
  assignments,
  onRefresh,
}) => {
  const [classFilter, setClassFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentRecord | null>(null);
  const [grade, setGrade] = useState<number>(1);
  const [className, setClassName] = useState<string>('1組');
  const [attendanceNo, setAttendanceNo] = useState<number>(11);
  const [name, setName] = useState<string>('');
  const [password, setPassword] = useState<string>('');

  const [sampleModalOpen, setSampleModalOpen] = useState(false);
  const [samplePassword, setSamplePassword] = useState('');

  const [exportAssignmentId, setExportAssignmentId] = useState<number>(assignments[0]?.id ?? 0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const filteredStudents = useMemo(() => {
    if (classFilter === 'all') return students;
    const [g, c] = classFilter.split('::');
    return students.filter((s) => s.grade === Number(g) && s.className === c);
  }, [students, classFilter]);

  const openAddModal = () => {
    setEditingStudent(null);
    setGrade(1);
    setClassName('1組');
    const maxNo = students
      .filter((s) => s.grade === 1 && s.className === '1組')
      .reduce((m, s) => Math.max(m, s.attendanceNo), 0);
    setAttendanceNo(maxNo + 1);
    setName('');
    setPassword('');
    setError('');
    setModalOpen(true);
  };

  const openEditModal = (s: StudentRecord) => {
    setEditingStudent(s);
    setGrade(s.grade);
    setClassName(s.className);
    setAttendanceNo(s.attendanceNo);
    setName(s.name);
    setPassword('');
    setError('');
    setModalOpen(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      if (editingStudent) {
        await apiFetch(`/api/teacher/students/${editingStudent.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            grade,
            className,
            attendanceNo,
            name,
            password: password || undefined,
          }),
        });
        setMessage(`${name}さんの情報を更新しました。`);
      } else {
        await apiFetch('/api/teacher/students', {
          method: 'POST',
          body: JSON.stringify({ grade, className, attendanceNo, name, password }),
        });
        setMessage(`${name}さんを登録しました。`);
      }
      await onRefresh();
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生徒情報の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteStudent = async (s: StudentRecord) => {
    setError('');
    setMessage('');
    try {
      await apiFetch(`/api/teacher/students/${s.id}`, { method: 'DELETE' });
      await onRefresh();
      setMessage(`${s.name}さんを削除しました。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  };

  const handleAddSampleClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await apiFetch('/api/teacher/students/sample-class', {
        method: 'POST',
        body: JSON.stringify({ password: samplePassword }),
      });
      await onRefresh();
      setSampleModalOpen(false);
      setSamplePassword('');
      setMessage('1年2組（5名）の生徒を追加しました。複数クラスでの課題配布・集計を試せます。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '追加に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const hasClass1_2 = classes.some((c) => c.grade === 1 && c.className === '2組');

  return (
    <div className="space-y-6">
      {/* Excel Export Center */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Excel形式での成績・提出状況出力</h2>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              const params = new URLSearchParams({ type: 'class' });
              if (classFilter !== 'all') {
                const [g, c] = classFilter.split('::');
                params.set('grade', g);
                params.set('className', c);
              }
              apiDownloadBlob(`/api/teacher/export/excel?${params.toString()}`, 'クラス別成績一覧.xlsx').catch((err) =>
                setError(err instanceof Error ? err.message : 'Excel出力に失敗しました。')
              );
            }}
            className="h-10 px-4 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>クラス別成績をExcel出力</span>
          </button>

          {assignments.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={exportAssignmentId || assignments[0].id}
                onChange={(e) => setExportAssignmentId(Number(e.target.value))}
                className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs max-w-[240px]"
              >
                {assignments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  const aid = exportAssignmentId || assignments[0].id;
                  apiDownloadBlob(
                    `/api/teacher/export/excel?type=assignment&assignmentId=${aid}`,
                    `課題別提出状況_${aid}.xlsx`
                  ).catch((err) => setError(err instanceof Error ? err.message : 'Excel出力に失敗しました。'));
                }}
                className="h-10 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>課題別Excel出力</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Student Roster Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm"
          >
            <option value="all">すべてのクラス ({students.length}名)</option>
            {classes.map((c) => (
              <option key={`${c.grade}::${c.className}`} value={`${c.grade}::${c.className}`}>
                {c.grade}年{c.className}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          {!hasClass1_2 && (
            <button
              type="button"
              onClick={() => {
                setError('');
                setSampleModalOpen(true);
              }}
              className="h-10 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>1年2組サンプル(5名)を追加</span>
            </button>
          )}
          <button
            type="button"
            onClick={openAddModal}
            className="h-10 px-4 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>生徒を登録</span>
          </button>
        </div>
      </div>

      {error && !modalOpen && !sampleModalOpen && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}
      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">{message}</div>
      )}

      {/* Roster Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">学年</th>
                <th className="py-3 px-4">クラス</th>
                <th className="py-3 px-4 text-right">出席番号</th>
                <th className="py-3 px-4">氏名</th>
                <th className="py-3 px-4">登録日</th>
                <th className="py-3 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredStudents.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono-num text-slate-700">{s.grade}年</td>
                  <td className="py-2.5 px-4 text-slate-700">{s.className}</td>
                  <td className="py-2.5 px-4 text-right font-mono-num text-slate-700">{s.attendanceNo}</td>
                  <td className="py-2.5 px-4 font-semibold text-slate-900">{s.name}</td>
                  <td className="py-2.5 px-4 font-mono-num text-xs text-slate-500">
                    {new Date(s.createdAt).toLocaleDateString('ja-JP')}
                  </td>
                  <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        apiDownloadBlob(
                          `/api/teacher/export/excel?type=student&studentId=${s.id}`,
                          `${s.grade}年${s.className}_${s.attendanceNo}_${s.name}.xlsx`
                        ).catch((err) => setError(err instanceof Error ? err.message : 'Excel出力に失敗しました。'))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>個人Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(s)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>編集・PW</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteStudent(s)}
                      className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-red-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>削除</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Student Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingStudent ? '生徒情報の編集・パスワード再設定' : '新規生徒の登録'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}

            <form onSubmit={handleSaveStudent} className="space-y-3.5">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">学年</label>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    required
                    value={grade}
                    onChange={(e) => setGrade(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">クラス</label>
                  <input
                    type="text"
                    required
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    placeholder="1組"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">出席番号</label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    required
                    value={attendanceNo}
                    onChange={(e) => setAttendanceNo(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">氏名</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例: 高橋 花子"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {editingStudent ? '新しいパスワード（変更する場合のみ4文字以上）' : '個別パスワード（4文字以上）'}
                </label>
                <input
                  type="password"
                  required={!editingStudent}
                  minLength={4}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={editingStudent ? '変更しない場合は空欄' : '初期パスワードを入力'}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[#1E3A5F] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {saving ? '保存中...' : '保存する'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Sample Class Modal */}
      {sampleModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">1年2組サンプル生徒（5名）の追加</h3>
              <button
                type="button"
                onClick={() => setSampleModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              複数クラスでの特定生徒指定やクラス別集計をテストするため、1年2組の生徒5名を追加します。初期パスワードを設定してください。
            </p>
            {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
            <form onSubmit={handleAddSampleClass} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">1年2組の初期パスワード（4文字以上）</label>
                <input
                  type="password"
                  required
                  minLength={4}
                  value={samplePassword}
                  onChange={(e) => setSamplePassword(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSampleModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[#1E3A5F] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {saving ? '追加中...' : '1年2組を追加'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
