import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  LogOut,
  RefreshCw,
  Send,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import type {
  AuthUser,
  ReferenceMaterial,
  StudentAssignmentView,
  StudentGradeSummary,
  Submission,
} from '../types.ts';
import { MaterialPreviewModal } from './MaterialPreviewModal.tsx';

interface StudentDashboardProps {
  user: AuthUser;
  onLogout: () => void;
}

type StudentTab = 'assignments' | 'grades';
type AssignmentFilter = 'all' | 'pending' | 'submitted' | 'extended';

function formatDateTimeJa(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getSubmissionStatusLabel(sub: Submission | null): { text: string; tone: 'emerald' | 'amber' | 'slate' } {
  if (!sub) return { text: '未提出', tone: 'slate' };
  if (sub.status === 'ungradable') return { text: '採点不可（要確認）', tone: 'amber' };
  if (sub.status === 'teacher_edited') return { text: '先生確認済', tone: 'emerald' };
  if (sub.status === 'graded') return { text: 'AI採点済', tone: 'emerald' };
  return { text: '採点待ち', tone: 'slate' };
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({ user, onLogout }) => {
  const [activeTab, setActiveTab] = useState<StudentTab>('assignments');
  const [filter, setFilter] = useState<AssignmentFilter>('all');
  const [assignments, setAssignments] = useState<StudentAssignmentView[]>([]);
  const [gradeSummary, setGradeSummary] = useState<StudentGradeSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [selectedAssignmentId, setSelectedAssignmentId] = useState<number | null>(null);
  const [draftText, setDraftText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(
    null
  );
  const [previewMaterial, setPreviewMaterial] = useState<ReferenceMaterial | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await apiFetch<{
        assignments: StudentAssignmentView[];
        gradeSummary: StudentGradeSummary;
      }>('/api/student/assignments');
      setAssignments(data.assignments);
      setGradeSummary(data.gradeSummary);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'データの取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedView = useMemo(
    () => assignments.find((a) => a.assignment.id === selectedAssignmentId) ?? null,
    [assignments, selectedAssignmentId]
  );

  const openAssignment = (view: StudentAssignmentView) => {
    setSelectedAssignmentId(view.assignment.id);
    setDraftText(view.latestSubmission?.content ?? '');
    setSubmitMessage(null);
  };

  const filteredAssignments = useMemo(() => {
    return assignments.filter((v) => {
      if (filter === 'pending') return v.submissionCount === 0;
      if (filter === 'submitted') return v.submissionCount > 0;
      if (filter === 'extended') return v.isExtended;
      return true;
    });
  }, [assignments, filter]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedView) return;
    if (!draftText.trim()) {
      setSubmitMessage({ type: 'error', text: '回答文章を入力してから提出してください。' });
      return;
    }

    setSubmitting(true);
    setSubmitMessage(null);
    try {
      const res = await apiFetch<{
        submission: Submission;
        aiError?: string;
        gradeSummary: StudentGradeSummary;
      }>(`/api/student/assignments/${selectedView.assignment.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ content: draftText }),
      });

      await loadData();

      if (res.aiError) {
        setSubmitMessage({
          type: 'warning',
          text: `回答を保存しましたが、AI採点でエラーが発生しました: ${res.aiError}`,
        });
      } else if (res.submission.status === 'ungradable') {
        setSubmitMessage({
          type: 'warning',
          text: '提出を受理しましたが、AIが採点不可と判定しました。下の理由を確認し、書き直して再提出するか先生の確認をお待ちください。',
        });
      } else {
        setSubmitMessage({
          type: 'success',
          text: `${res.submission.attemptNumber}回目の提出とAI採点が完了しました（評価: ${res.submission.score} / 5）。`,
        });
      }
    } catch (err) {
      setSubmitMessage({
        type: 'error',
        text: err instanceof Error ? err.message : '提出に失敗しました。',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col pb-20 sm:pb-8">
      {/* Compact Sticky Mobile/Desktop Header (56px) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6">
        <div className="max-w-5xl mx-auto h-full flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-5 h-5 text-[#1D4ED8] shrink-0" />
            <span className="text-base font-bold text-slate-900 whitespace-nowrap shrink-0">まなびワークス</span>
            <span className="hidden sm:inline text-slate-300" aria-hidden="true">
              |
            </span>
            <span className="hidden sm:inline text-xs font-medium text-slate-600 truncate">
              {user.grade}年{user.className} {user.attendanceNo}番 {user.name}
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-6">
            <button
              type="button"
              onClick={() => {
                setActiveTab('assignments');
                setSelectedAssignmentId(null);
              }}
              className={`text-sm font-medium whitespace-nowrap cursor-pointer pb-0.5 border-b-2 transition-colors ${
                activeTab === 'assignments'
                  ? 'border-[#1D4ED8] text-[#1D4ED8]'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              課題一覧
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('grades');
                setSelectedAssignmentId(null);
              }}
              className={`text-sm font-medium whitespace-nowrap cursor-pointer pb-0.5 border-b-2 transition-colors ${
                activeTab === 'grades'
                  ? 'border-[#1D4ED8] text-[#1D4ED8]'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              成績・評価
            </button>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>ログアウト</span>
          </button>
        </div>
      </header>

      {/* Mobile Student Identity Strip */}
      <div className="sm:hidden bg-white border-b border-slate-200 px-4 py-2 text-xs text-slate-600 flex items-center justify-between">
        <span className="font-medium text-slate-800">
          {user.grade}年{user.className} {user.attendanceNo}番 · {user.name}
        </span>
        <span className="font-mono-num text-slate-500">
          年間平均 {gradeSummary?.annualAverage !== null && gradeSummary ? gradeSummary.annualAverage.toFixed(2) : '-'}
        </span>
      </div>

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8">
        {loadError && (
          <div className="mb-4 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-center justify-between gap-4">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={loadData}
              className="px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-semibold text-red-700 shrink-0 cursor-pointer"
            >
              再読込
            </button>
          </div>
        )}

        {loading && assignments.length === 0 ? (
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-24 rounded-2xl bg-white border border-slate-200 animate-pulse" />
            ))}
          </div>
        ) : activeTab === 'assignments' ? (
          selectedView ? (
            /* ======================== ASSIGNMENT DETAIL & SUBMISSION ======================== */
            <div className="space-y-6">
              <button
                type="button"
                onClick={() => setSelectedAssignmentId(null)}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>課題一覧に戻る</span>
              </button>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left / Top: Prompt + Public Materials + Input Form */}
                <div className="lg:col-span-7 space-y-5">
                  <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1.5">
                        <span>提出期限: {formatDateTimeJa(selectedView.effectiveDeadline)}</span>
                        {selectedView.isExtended && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-[#1D4ED8]">
                              +{selectedView.totalExtendedDays}日延長中
                            </span>
                          </>
                        )}
                        {selectedView.assignment.isTranscription && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-slate-700">書き写し課題</span>
                          </>
                        )}
                      </div>
                      <h1 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug">
                        {selectedView.assignment.title}
                      </h1>
                    </div>

                    <div className="pt-3 border-t border-slate-100">
                      <h2 className="text-xs font-semibold text-slate-500 mb-2">出題内容</h2>
                      <p className="text-sm sm:text-base text-slate-800 whitespace-pre-wrap leading-relaxed">
                        {selectedView.assignment.prompt}
                      </p>
                    </div>

                    {selectedView.assignment.criteria.length > 0 && (
                      <div className="pt-3 border-t border-slate-100">
                        <h2 className="text-xs font-semibold text-slate-500 mb-2">採点基準</h2>
                        <ul className="space-y-1.5 text-sm text-slate-700">
                          {selectedView.assignment.criteria.map((c) => (
                            <li key={c.id} className="flex items-start justify-between gap-3">
                              <span>
                                <strong className="font-semibold text-slate-900">{c.name}</strong>
                                {c.description ? ` — ${c.description}` : ''}
                              </span>
                              <span className="font-mono-num text-xs text-slate-500 shrink-0">{c.weight}%</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {selectedView.assignment.materials.length > 0 && (
                      <div className="pt-3 border-t border-slate-100">
                        <h2 className="text-xs font-semibold text-slate-500 mb-2">公開されている参考資料</h2>
                        <div className="space-y-2">
                          {selectedView.assignment.materials.map((mat) => (
                            <button
                              key={mat.id}
                              type="button"
                              onClick={() => setPreviewMaterial(mat)}
                              className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-3 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <FileText className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                                <span className="text-sm font-medium text-slate-800 truncate">{mat.originalName}</span>
                              </div>
                              <span className="text-xs font-semibold text-[#1D4ED8] shrink-0">開く</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Submission Input Area */}
                  <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <h2 className="text-base font-bold text-slate-900">
                        {selectedView.submissionCount > 0 ? '回答の修正・再提出' : '回答を入力して提出'}
                      </h2>
                      <span className="text-xs font-mono-num text-slate-500">{draftText.length}文字</span>
                    </div>

                    {submitMessage && (
                      <div
                        className={`mb-4 p-3.5 rounded-xl border text-sm leading-relaxed ${
                          submitMessage.type === 'success'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : submitMessage.type === 'warning'
                              ? 'bg-amber-50 border-amber-200 text-amber-800'
                              : 'bg-red-50 border-red-200 text-red-700'
                        }`}
                      >
                        {submitMessage.text}
                      </div>
                    )}

                    {selectedView.isPastDeadline ? (
                      <div className="p-4 rounded-xl bg-slate-100 border border-slate-200 text-sm text-slate-700">
                        提出期限（{formatDateTimeJa(selectedView.effectiveDeadline)}）を過ぎているため、新たな提出・再提出はできません。
                      </div>
                    ) : (
                      <form onSubmit={handleSubmit} className="space-y-4">
                        <textarea
                          value={draftText}
                          onChange={(e) => setDraftText(e.target.value)}
                          rows={9}
                          placeholder="ここに回答文章を直接入力してください..."
                          className="w-full min-h-[220px] p-4 rounded-xl border border-slate-300 text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-transparent resize-y"
                        />

                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full min-h-[52px] px-5 py-3.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] active:scale-[0.99] text-white font-bold text-base flex items-center justify-center gap-2 transition-all disabled:opacity-60 cursor-pointer"
                        >
                          {submitting ? (
                            <>
                              <RefreshCw className="w-5 h-5 animate-spin" />
                              <span>提出とAI採点を実行中...</span>
                            </>
                          ) : (
                            <>
                              <Send className="w-5 h-5" />
                              <span>
                                {selectedView.submissionCount > 0
                                  ? `再提出してAI採点を受ける（${selectedView.submissionCount + 1}回目）`
                                  : '回答を提出してAI採点を受ける'}
                              </span>
                            </>
                          )}
                        </button>
                      </form>
                    )}
                  </section>
                </div>

                {/* Right / Bottom: Highest Score & Attempt History */}
                <div className="lg:col-span-5 space-y-5">
                  <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
                    <h2 className="text-sm font-bold text-slate-900 mb-3">この課題の成績</h2>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-xs text-slate-500">採用点数（最高点）</p>
                        <p className="mt-1 text-3xl font-bold font-mono-num text-slate-900">
                          {selectedView.highestScore !== null ? `${selectedView.highestScore}` : '-'}
                          <span className="text-sm font-normal text-slate-400 ml-1">/ 5</span>
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">提出回数</p>
                        <p className="mt-1 text-3xl font-bold font-mono-num text-slate-900">
                          {selectedView.submissionCount}
                          <span className="text-sm font-normal text-slate-400 ml-1">回</span>
                        </p>
                      </div>
                    </div>
                  </section>

                  <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
                    <h2 className="text-sm font-bold text-slate-900">提出履歴とAI採点・講評</h2>

                    {selectedView.submissions.length === 0 ? (
                      <p className="text-sm text-slate-500 py-4 text-center">まだ提出履歴がありません。</p>
                    ) : (
                      <div className="space-y-5 divide-y divide-slate-100">
                        {selectedView.submissions.map((sub, idx) => {
                          const isHighest =
                            selectedView.highestScore !== null &&
                            sub.score === selectedView.highestScore &&
                            (sub.status === 'graded' || sub.status === 'teacher_edited');
                          const st = getSubmissionStatusLabel(sub);

                          return (
                            <div key={sub.id} className={idx > 0 ? 'pt-5' : ''}>
                              <div className="flex items-center justify-between gap-2 mb-2">
                                <div className="flex items-center gap-2 text-xs text-slate-500">
                                  <span className="font-bold text-slate-900 font-mono-num">
                                    {sub.attemptNumber}回目
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatDateTimeJa(sub.submittedAt)}</span>
                                  {isHighest && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-semibold text-[#1D4ED8]">最高点採用</span>
                                    </>
                                  )}
                                </div>
                                <span
                                  className={`text-sm font-bold font-mono-num ${
                                    sub.status === 'ungradable'
                                      ? 'text-amber-700'
                                      : sub.score !== null
                                        ? 'text-emerald-700'
                                        : 'text-slate-600'
                                  }`}
                                >
                                  {sub.score !== null ? `${sub.score} / 5` : st.text}
                                </span>
                              </div>

                              {sub.status === 'ungradable' ? (
                                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900 space-y-1">
                                  <div className="flex items-center gap-1.5 font-semibold">
                                    <AlertTriangle className="w-4 h-4 shrink-0" />
                                    <span>採点不可（理由）</span>
                                  </div>
                                  <p className="leading-relaxed">{sub.ungradableReason}</p>
                                </div>
                              ) : (
                                <div className="space-y-3 text-sm">
                                  {sub.strengths && (
                                    <div>
                                      <p className="text-xs font-semibold text-emerald-700 mb-0.5">良い点</p>
                                      <p className="text-slate-700 leading-relaxed">{sub.strengths}</p>
                                    </div>
                                  )}
                                  {sub.improvements && (
                                    <div>
                                      <p className="text-xs font-semibold text-slate-600 mb-0.5">改善点・アドバイス</p>
                                      <p className="text-slate-700 leading-relaxed">{sub.improvements}</p>
                                    </div>
                                  )}
                                  {sub.teacherNote && (
                                    <div>
                                      <p className="text-xs font-semibold text-[#1E3A5F] mb-0.5">先生からのコメント</p>
                                      <p className="text-slate-800 leading-relaxed">{sub.teacherNote}</p>
                                    </div>
                                  )}
                                  {sub.criteriaEvaluations.length > 0 && (
                                    <div className="pt-2 space-y-1.5">
                                      <p className="text-xs font-semibold text-slate-500">基準別の評価</p>
                                      {sub.criteriaEvaluations.map((ce, cIdx) => (
                                        <div
                                          key={`${sub.id}-${ce.criterionId}-${cIdx}`}
                                          className="flex items-start justify-between gap-2 text-xs bg-slate-50 rounded-lg px-3 py-2"
                                        >
                                          <div>
                                            <span className="font-semibold text-slate-800">{ce.criterionName}</span>
                                            <p className="text-slate-600 mt-0.5">{ce.comment}</p>
                                          </div>
                                          <span className="font-mono-num font-bold text-slate-900 shrink-0">
                                            {ce.score}/5
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}

                              <details className="mt-2.5">
                                <summary className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer select-none">
                                  提出した文章を表示
                                </summary>
                                <p className="mt-2 p-3 rounded-xl bg-slate-50 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                                  {sub.content}
                                </p>
                              </details>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            </div>
          ) : (
            /* ======================== ASSIGNMENT LIST VIEW ======================== */
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900">あなたへの課題</h1>
                  <p className="text-sm text-slate-600 mt-0.5">
                    期限内であれば何度でも再提出でき、最高点が成績に採用されます。
                  </p>
                </div>
              </div>

              {/* Filter Segmented Control */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
                {(
                  [
                    { key: 'all', label: 'すべて' },
                    { key: 'pending', label: '未提出' },
                    { key: 'submitted', label: '提出済' },
                    { key: 'extended', label: '期限延長' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setFilter(item.key)}
                    className={`min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      filter === item.key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {filteredAssignments.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
                  該当する課題はありません。
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredAssignments.map((view) => {
                    const st = getSubmissionStatusLabel(view.latestSubmission);
                    return (
                      <button
                        key={view.assignment.id}
                        type="button"
                        onClick={() => openAssignment(view)}
                        className="w-full min-h-[72px] text-left bg-white border border-slate-200 hover:border-[#1D4ED8]/50 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              {view.submissionCount > 0 ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Clock className="w-3.5 h-3.5 text-slate-400" />
                              )}
                              <span
                                className={
                                  view.latestSubmission?.status === 'ungradable'
                                    ? 'font-semibold text-amber-700'
                                    : view.submissionCount > 0
                                      ? 'font-semibold text-emerald-700'
                                      : 'font-medium text-slate-600'
                                }
                              >
                                {st.text}
                              </span>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <CalendarClock className="w-3.5 h-3.5 text-slate-400" />
                              <span>期限: {formatDateTimeJa(view.effectiveDeadline)}</span>
                            </span>
                            {view.isExtended && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-semibold text-[#1D4ED8]">
                                  +{view.totalExtendedDays}日延長
                                </span>
                              </>
                            )}
                            {view.isPastDeadline && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-red-600 font-medium">締切済</span>
                              </>
                            )}
                          </div>
                          <h2 className="text-base font-bold text-slate-900 truncate">{view.assignment.title}</h2>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <p className="text-[11px] text-slate-500">最高点</p>
                            <p className="text-lg font-bold font-mono-num text-slate-900">
                              {view.highestScore !== null ? `${view.highestScore}/5` : '-'}
                            </p>
                          </div>
                          <ChevronRight className="w-5 h-5 text-slate-400" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )
        ) : (
          /* ======================== GRADES & EVALUATION TAB ======================== */
          <div className="space-y-6">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">成績・評価の確認</h1>
              <p className="text-sm text-slate-600 mt-0.5">
                年間平均点と、先生から公開された相対評価（A・B・C）を確認できます。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
                <p className="text-xs font-semibold text-slate-500">年間平均点（最高点ベース）</p>
                <p className="mt-2 text-4xl font-bold font-mono-num text-slate-900">
                  {gradeSummary?.annualAverage !== null && gradeSummary ? gradeSummary.annualAverage.toFixed(2) : '-'}
                  <span className="text-base font-normal text-slate-400 ml-1.5">/ 5.00</span>
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  採点済みの課題: {gradeSummary?.gradedAssignmentCount ?? 0} / {gradeSummary?.totalAssignedCount ?? 0} 件
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
                <p className="text-xs font-semibold text-slate-500">年間相対評価（公開後表示）</p>
                {gradeSummary?.publishedAnnualGrade ? (
                  <div className="mt-2 flex items-baseline gap-3">
                    <span className="text-4xl font-bold text-[#1D4ED8] font-mono-num">
                      {gradeSummary.publishedAnnualGrade.rankLetter}
                    </span>
                    <span className="text-sm text-slate-600">
                      評価（平均 {gradeSummary.publishedAnnualGrade.metricScore?.toFixed(2) ?? '-'}）
                    </span>
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-slate-500">
                    まだ先生から年間相対評価が公開されていません。
                  </p>
                )}
              </div>
            </div>

            {gradeSummary && gradeSummary.publishedAssignmentGrades.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3">
                <div className="flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#1D4ED8]" />
                  <h2 className="text-base font-bold text-slate-900">公開済みの課題別相対評価</h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {gradeSummary.publishedAssignmentGrades.map((g) => (
                    <div key={g.assignmentId} className="py-3 flex items-center justify-between gap-4">
                      <span className="text-sm font-medium text-slate-800">{g.assignmentTitle}</span>
                      <div className="flex items-center gap-4 shrink-0 font-mono-num">
                        <span className="text-xs text-slate-500">得点 {g.metricScore ?? '-'}/5</span>
                        <span className="text-lg font-bold text-[#1D4ED8]">{g.rankLetter}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3">
              <h2 className="text-base font-bold text-slate-900">課題ごとの最高点一覧</h2>
              <div className="divide-y divide-slate-100">
                {assignments.map((v) => (
                  <div key={v.assignment.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{v.assignment.title}</p>
                      <p className="text-xs text-slate-500">提出回数: {v.submissionCount}回</p>
                    </div>
                    <span className="text-base font-bold font-mono-num text-slate-900 shrink-0">
                      {v.highestScore !== null ? `${v.highestScore} / 5` : '未採点'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Tab Bar (64px) */}
      <nav className="sm:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-2">
        <button
          type="button"
          onClick={() => {
            setActiveTab('assignments');
            setSelectedAssignmentId(null);
          }}
          className={`flex flex-col items-center justify-center gap-1 cursor-pointer ${
            activeTab === 'assignments' ? 'text-[#1D4ED8] font-bold' : 'text-slate-500'
          }`}
        >
          <BookOpen className="w-5 h-5" />
          <span className="text-[11px]">課題一覧</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('grades');
            setSelectedAssignmentId(null);
          }}
          className={`flex flex-col items-center justify-center gap-1 cursor-pointer ${
            activeTab === 'grades' ? 'text-[#1D4ED8] font-bold' : 'text-slate-500'
          }`}
        >
          <Award className="w-5 h-5" />
          <span className="text-[11px]">成績・評価</span>
        </button>
      </nav>

      <MaterialPreviewModal material={previewMaterial} onClose={() => setPreviewMaterial(null)} />
    </div>
  );
};
