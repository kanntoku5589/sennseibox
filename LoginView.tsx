import React, { useEffect, useState } from 'react';
import { BookOpen, GraduationCap, KeyRound, ShieldCheck, UserCheck } from 'lucide-react';
import { apiFetch, setAuthToken } from '../api.ts';
import type { AuthUser } from '../types.ts';

interface LoginViewProps {
  onLoginSuccess: (user: AuthUser) => void;
}

interface AuthStatusResponse {
  needsSetup: boolean;
  classes: Array<{ grade: number; className: string }>;
}

export const LoginView: React.FC<LoginViewProps> = ({ onLoginSuccess }) => {
  const [statusLoading, setStatusLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [classes, setClasses] = useState<Array<{ grade: number; className: string }>>([]);
  const [loginMode, setLoginMode] = useState<'student' | 'teacher'>('student');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // First-run setup form
  const [setupTeacherId, setSetupTeacherId] = useState('teacher01');
  const [setupTeacherName, setSetupTeacherName] = useState('山田 太郎');
  const [setupTeacherPw, setSetupTeacherPw] = useState('');
  const [setupStudentPw, setSetupStudentPw] = useState('');

  // Teacher login form
  const [teacherId, setTeacherId] = useState('');
  const [teacherPassword, setTeacherPassword] = useState('');

  // Student login form
  const [grade, setGrade] = useState<number>(1);
  const [className, setClassName] = useState<string>('1組');
  const [attendanceNo, setAttendanceNo] = useState<string>('1');
  const [studentName, setStudentName] = useState<string>('');
  const [studentPassword, setStudentPassword] = useState<string>('');

  useEffect(() => {
    let active = true;
    apiFetch<AuthStatusResponse>('/api/auth/status')
      .then((data) => {
        if (!active) return;
        setNeedsSetup(data.needsSetup);
        setClasses(data.classes);
        if (data.classes.length > 0) {
          setGrade(data.classes[0].grade);
          setClassName(data.classes[0].className);
        }
      })
      .catch(() => {
        if (active) setError('サーバー状態の取得に失敗しました。');
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          teacherId: setupTeacherId,
          teacherName: setupTeacherName,
          teacherPassword: setupTeacherPw,
          studentDemoPassword: setupStudentPw,
        }),
      });
      setAuthToken(res.token);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'セットアップに失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTeacherLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login/teacher', {
        method: 'POST',
        body: JSON.stringify({
          teacherId,
          password: teacherPassword,
        }),
      });
      setAuthToken(res.token);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ログインに失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStudentLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login/student', {
        method: 'POST',
        body: JSON.stringify({
          grade,
          className,
          attendanceNo: Number(attendanceNo),
          name: studentName,
          password: studentPassword,
        }),
      });
      setAuthToken(res.token);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ログインに失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const availableGrades = Array.from(new Set(classes.map((c) => c.grade))).sort((a, b) => a - b);
  const availableClasses = classes.filter((c) => c.grade === grade).map((c) => c.className);

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <BookOpen className="w-5 h-5 text-[#1E3A5F]" />
            <span className="text-lg font-bold tracking-tight text-slate-900">まなびワークス</span>
          </div>
          <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
            学校課題提出・AI採点・成績管理
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          {statusLoading ? (
            <div className="py-12 text-center text-sm text-slate-500">読み込み中...</div>
          ) : needsSetup ? (
            <div>
              <div className="mb-6">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E3A5F] mb-2">
                  <ShieldCheck className="w-4 h-4" />
                  <span>初回システムセットアップ</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">教員アカウントとサンプルクラスの作成</h1>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  はじめに管理者となる教員アカウントと、試用用の1年1組（生徒10名・課題3件）の初期パスワードを設定してください。
                </p>
              </div>

              {error && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700" role="alert">
                  {error}
                </div>
              )}

              <form onSubmit={handleSetupSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">教員ID</label>
                    <input
                      type="text"
                      required
                      value={setupTeacherId}
                      onChange={(e) => setSetupTeacherId(e.target.value)}
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-transparent"
                      placeholder="例: teacher01"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">教員氏名</label>
                    <input
                      type="text"
                      required
                      value={setupTeacherName}
                      onChange={(e) => setSetupTeacherName(e.target.value)}
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-transparent"
                      placeholder="例: 山田 太郎"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">教員パスワード（4文字以上）</label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={setupTeacherPw}
                    onChange={(e) => setSetupTeacherPw(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-transparent"
                    placeholder="教員用パスワードを設定"
                  />
                </div>

                <div className="pt-2 border-t border-slate-100">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    1年1組サンプル生徒（10名）の初期パスワード（4文字以上）
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={setupStudentPw}
                    onChange={(e) => setSetupStudentPw(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-transparent"
                    placeholder="テスト生徒ログイン用パスワード"
                  />
                  <p className="mt-1.5 text-xs text-slate-500">
                    作成後、生徒管理画面から生徒ごとの個別パスワードへいつでも変更できます。
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#1E3A5F] hover:bg-[#162C49] text-white font-semibold text-sm transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? '登録中...' : '初期設定を完了して開始する'}
                </button>
              </form>
            </div>
          ) : (
            <div>
              <div className="mb-6">
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">ログイン</h1>
                <p className="mt-1 text-sm text-slate-600">
                  生徒または教員のアカウントを選択してサインインしてください。
                </p>
              </div>

              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={loginMode === 'student'}
                  onClick={() => {
                    setLoginMode('student');
                    setError('');
                  }}
                  className={`min-h-[44px] flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    loginMode === 'student'
                      ? 'bg-white text-[#1E3A5F] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <GraduationCap className="w-4 h-4" />
                  <span>生徒ログイン</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={loginMode === 'teacher'}
                  onClick={() => {
                    setLoginMode('teacher');
                    setError('');
                  }}
                  className={`min-h-[44px] flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    loginMode === 'teacher'
                      ? 'bg-white text-[#1E3A5F] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserCheck className="w-4 h-4" />
                  <span>教員ログイン</span>
                </button>
              </div>

              {error && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700" role="alert">
                  {error}
                </div>
              )}

              {loginMode === 'student' ? (
                <form onSubmit={handleStudentLogin} className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">学年</label>
                      {availableGrades.length > 0 ? (
                        <select
                          value={grade}
                          onChange={(e) => {
                            const g = Number(e.target.value);
                            setGrade(g);
                            const matching = classes.filter((c) => c.grade === g);
                            if (matching.length > 0) setClassName(matching[0].className);
                          }}
                          className="w-full h-12 px-3 rounded-xl border border-slate-300 bg-white text-base focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        >
                          {availableGrades.map((g) => (
                            <option key={g} value={g}>
                              {g}年
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          min={1}
                          max={6}
                          value={grade}
                          onChange={(e) => setGrade(Number(e.target.value))}
                          className="w-full h-12 px-3 rounded-xl border border-slate-300 text-base focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">クラス</label>
                      {availableClasses.length > 0 ? (
                        <select
                          value={className}
                          onChange={(e) => setClassName(e.target.value)}
                          className="w-full h-12 px-3 rounded-xl border border-slate-300 bg-white text-base focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        >
                          {availableClasses.map((cn) => (
                            <option key={cn} value={cn}>
                              {cn}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={className}
                          onChange={(e) => setClassName(e.target.value)}
                          placeholder="1組"
                          className="w-full h-12 px-3 rounded-xl border border-slate-300 text-base focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">出席番号</label>
                      <input
                        type="number"
                        min={1}
                        max={99}
                        required
                        value={attendanceNo}
                        onChange={(e) => setAttendanceNo(e.target.value)}
                        className="w-full h-12 px-3 rounded-xl border border-slate-300 text-base font-mono-num focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">氏名</label>
                    <input
                      type="text"
                      required
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      placeholder="例: 佐藤 陽菜"
                      className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-base focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">個別パスワード</label>
                    <input
                      type="password"
                      required
                      value={studentPassword}
                      onChange={(e) => setStudentPassword(e.target.value)}
                      placeholder="先生から案内されたパスワード"
                      className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-base focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold text-base transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'ログイン中...' : '生徒としてログイン'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleTeacherLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">教員ID</label>
                    <input
                      type="text"
                      required
                      value={teacherId}
                      onChange={(e) => setTeacherId(e.target.value)}
                      placeholder="例: teacher01"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">パスワード</label>
                    <input
                      type="password"
                      required
                      value={teacherPassword}
                      onChange={(e) => setTeacherPassword(e.target.value)}
                      placeholder="パスワードを入力"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#1E3A5F] hover:bg-[#162C49] text-white font-semibold text-sm transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{submitting ? 'ログイン中...' : '教員としてログイン'}</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </main>

      <footer className="py-4 px-6 text-center text-xs text-slate-500">
        まなびワークス · 校内学習支援システム
      </footer>
    </div>
  );
};
