import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  Download,
  Eye,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import { apiDownloadBlob, apiFetch } from '../../api.ts';
import type {
  Assignment,
  CriterionEvaluation,
  Submission,
  TeacherSubmissionRow,
} from '../../types.ts';

interface SubmissionsReviewTabProps {
  assignments: Assignment[];
  classes: Array<{ grade: number; className: string }>;
  onRefreshParent: () => Promise<void>;
}

function formatDateTimeJa(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SubmissionsReviewTab: React.FC<SubmissionsReviewTabProps> = ({
  assignments,
  classes,
  onRefreshParent,
}) => {
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<number | null>(
    assignments[0]?.id ?? null
  );
  const [classFilter, setClassFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'submitted' | 'unsubmitted' | 'ungradable'>('all');

  const [rows, setRows] = useState<TeacherSubmissionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [regradingAll, setRegradingAll] = useState(false);

  // Extension Modal state
  const [extRow, setExtRow] = useState<TeacherSubmissionRow | null>(null);
  const [extReason, setExtReason] = useState('');
  const [extSubmitting, setExtSubmitting] = useState(false);

  // Detail & Review Modal state
  const [reviewRow, setReviewRow] = useState<TeacherSubmissionRow | null>(null);
  const [selectedSubId, setSelectedSubId] = useState<number | null>(null);
  const [editScore, setEditScore] = useState<number>(3);
  const [editStrengths, setEditStrengths] = useState('');
  const [editImprovements, setEditImprovements] = useState('');
  const [editTeacherNote, setEditTeacherNote] = useState('');
  const [editCriteria, setEditCriteria] = useState<CriterionEvaluation[]>([]);
  const [savingReview, setSavingReview] = useState(false);
  const [regradingSingle, setRegradingSingle] = useState(false);

  useEffect(() => {
    if (assignments.length > 0 && (!selectedAssignmentId || !assignments.some((a) => a.id === selectedAssignmentId))) {
      setSelectedAssignmentId(assignments[0].id);
    }
  }, [assignments, selectedAssignmentId]);

  const loadMatrix = useCallback(async () => {
    if (!selectedAssignmentId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (classFilter !== 'all') {
        const [g, c] = classFilter.split('::');
        params.set('grade', g);
        params.set('className', c);
      }
      const data = await apiFetch<{ assignment: Assignment; rows: TeacherSubmissionRow[] }>(
        `/api/teacher/assignments/${selectedAssignmentId}/submissions?${params.toString()}`
      );
      setRows(data.rows);
      if (reviewRow) {
        const updated = data.rows.find((r) => r.student.id === reviewRow.student.id) ?? null;
        setReviewRow(updated);
      }
      if (extRow) {
        const updatedExt = data.rows.find((r) => r.student.id === extRow.student.id) ?? null;
        setExtRow(updatedExt);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '提出状況の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [selectedAssignmentId, classFilter]);

  useEffect(() => {
    loadMatrix();
  }, [loadMatrix]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (statusFilter === 'submitted') return r.submissionCount > 0;
      if (statusFilter === 'unsubmitted') return r.submissionCount === 0;
      if (statusFilter === 'ungradable') return r.needsReview;
      return true;
    });
  }, [rows, statusFilter]);

  const ungradableCount = useMemo(() => rows.filter((r) => r.needsReview).length, [rows]);

  const syncReviewFields = (sub: Submission | null) => {
    if (!sub) return;
    setSelectedSubId(sub.id);
    setEditScore(sub.score ?? 3);
    setEditStrengths(sub.strengths);
    setEditImprovements(sub.improvements);
    setEditTeacherNote(sub.teacherNote);
    setEditCriteria(sub.criteriaEvaluations);
  };

  const openReviewModal = (row: TeacherSubmissionRow) => {
    setReviewRow(row);
    const targetSub = row.latestSubmission ?? row.allSubmissions[0] ?? null;
    syncReviewFields(targetSub);
  };

  const selectedSubmission = useMemo(() => {
    if (!reviewRow) return null;
    return reviewRow.allSubmissions.find((s) => s.id === selectedSubId) ?? reviewRow.latestSubmission;
  }, [reviewRow, selectedSubId]);

  const handleExtend3Days = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extRow || !selectedAssignmentId) return;
    setExtSubmitting(true);
    setActionMsg('');
    try {
      await apiFetch(`/api/teacher/assignments/${selectedAssignmentId}/extend`, {
        method: 'POST',
        body: JSON.stringify({ studentId: extRow.student.id, reason: extReason }),
      });
      setExtReason('');
      await loadMatrix();
      setActionMsg(`${extRow.student.name}さんの提出期限を3日延長しました。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '期限延長に失敗しました。');
    } finally {
      setExtSubmitting(false);
    }
  };

  const handleSaveManualGrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSubmission) return;
    setSavingReview(true);
    setError('');
    try {
      const res = await apiFetch<{ submission: Submission }>(`/api/teacher/submissions/${selectedSubmission.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          score: editScore,
          strengths: editStrengths,
          improvements: editImprovements,
          teacherNote: editTeacherNote,
          criteriaEvaluations: editCriteria,
        }),
      });
      await loadMatrix();
      await onRefreshParent();
      syncReviewFields(res.submission);
      setActionMsg('採点結果を保存しました。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '採点結果の保存に失敗しました。');
    } finally {
      setSavingReview(false);
    }
  };

  const handleRegradeSingle = async () => {
    if (!selectedSubmission) return;
    setRegradingSingle(true);
    setError('');
    try {
      const res = await apiFetch<{ submission: Submission }>(
        `/api/teacher/submissions/${selectedSubmission.id}/regrade`,
        { method: 'POST' }
      );
      await loadMatrix();
      await onRefreshParent();
      syncReviewFields(res.submission);
      setActionMsg('AI再採点が完了しました。');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI再採点に失敗しました。');
    } finally {
      setRegradingSingle(false);
    }
  };

  const handleRegradeAll = async () => {
    if (!selectedAssignmentId) return;
    setRegradingAll(true);
    setError('');
    setActionMsg('');
    try {
      const res = await apiFetch<{ regradedCount: number; errors: string[] }>(
        `/api/teacher/assignments/${selectedAssignmentId}/regrade-all`,
        { method: 'POST' }
      );
      await loadMatrix();
      await onRefreshParent();
      setActionMsg(`${res.regradedCount}名の提出をAIで再採点しました。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '一括再採点に失敗しました。');
    } finally {
      setRegradingAll(false);
    }
  };

  const handleExportAssignmentExcel = async () => {
    if (!selectedAssignmentId) return;
    try {
      const params = new URLSearchParams({
        type: 'assignment',
        assignmentId: String(selectedAssignmentId),
      });
      if (classFilter !== 'all') {
        const [g, c] = classFilter.split('::');
        params.set('grade', g);
        params.set('className', c);
      }
      await apiDownloadBlob(`/api/teacher/export/excel?${params.toString()}`, `課題別提出状況.xlsx`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel出力に失敗しました。');
    }
  };

  if (assignments.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
        まだ課題が登録されていません。「課題登録・資料管理」タブから課題を作成してください。
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">課題を選択</label>
            <select
              value={selectedAssignmentId ?? ''}
              onChange={(e) => setSelectedAssignmentId(Number(e.target.value))}
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 min-w-[260px] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
            >
              {assignments.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">クラス</label>
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
            >
              <option value="all">すべてのクラス</option>
              {classes.map((c) => (
                <option key={`${c.grade}::${c.className}`} value={`${c.grade}::${c.className}`}>
                  {c.grade}年{c.className}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">絞り込み</label>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { k: 'all', l: '全員' },
                  { k: 'submitted', l: '提出済' },
                  { k: 'unsubmitted', l: '未提出' },
                  { k: 'ungradable', l: '要確認' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.k}
                  type="button"
                  onClick={() => setStatusFilter(tab.k)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    statusFilter === tab.k
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.l}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleRegradeAll}
            disabled={regradingAll || rows.every((r) => r.submissionCount === 0)}
            className="h-10 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${regradingAll ? 'animate-spin' : ''}`} />
            <span>{regradingAll ? '全員AI再採点中...' : '全員をAI再採点'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportAssignmentExcel}
            className="h-10 px-3.5 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>課題別Excel出力</span>
          </button>
        </div>
      </div>

      {ungradableCount > 0 && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              AIが「採点不可」と判定した提出が <strong className="font-mono-num">{ungradableCount}件</strong> あります。確認または基準修正後に再採点してください。
            </span>
          </div>
          <button
            type="button"
            onClick={() => setStatusFilter('ungradable')}
            className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
          >
            要確認のみ表示
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}
      {actionMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          {actionMsg}
        </div>
      )}

      {/* Main Submission Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">クラス</th>
                <th className="py-3 px-3 whitespace-nowrap text-right">番号</th>
                <th className="py-3 px-4 whitespace-nowrap">氏名</th>
                <th className="py-3 px-4 whitespace-nowrap text-center">提出</th>
                <th className="py-3 px-3 whitespace-nowrap text-right">再提出回数</th>
                <th className="py-3 px-4 whitespace-nowrap">締切延長</th>
                <th className="py-3 px-3 whitespace-nowrap text-right">採用点数</th>
                <th className="py-3 px-4 whitespace-nowrap">採点状態</th>
                <th className="py-3 px-4 whitespace-nowrap text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    読み込み中...
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    該当する生徒がいません。
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const latest = row.latestSubmission;
                  const submitted = row.submissionCount > 0;
                  return (
                    <tr key={row.student.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-4 whitespace-nowrap text-slate-600">
                        {row.student.grade}年{row.student.className}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-right font-mono-num text-slate-600">
                        {row.student.attendanceNo}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap font-semibold text-slate-900">
                        {row.student.name}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-center">
                        {submitted ? (
                          <span
                            className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-50 text-emerald-700"
                            title="提出済み"
                          >
                            <Check className="w-4 h-4 stroke-[2.5]" />
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">未提出</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-right font-mono-num text-slate-700">
                        {row.submissionCount > 0 ? `${Math.max(0, row.submissionCount - 1)}回 (計${row.submissionCount})` : '0'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono-num text-slate-600">
                            {row.totalExtendedDays > 0 ? `+${row.totalExtendedDays}日` : 'なし'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setExtRow(row)}
                            className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                          >
                            <CalendarPlus className="w-3.5 h-3.5" />
                            <span>3日延長</span>
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-right font-mono-num font-bold text-slate-900">
                        {row.highestScore !== null ? `${row.highestScore} / 5` : '-'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-xs">
                        {!latest ? (
                          <span className="text-slate-400">未提出</span>
                        ) : latest.status === 'ungradable' ? (
                          <span className="font-semibold text-amber-700 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>採点不可（要確認）</span>
                          </span>
                        ) : latest.status === 'teacher_edited' ? (
                          <span className="font-semibold text-[#1E3A5F]">教員確認/修正済</span>
                        ) : latest.status === 'graded' ? (
                          <span className="font-semibold text-emerald-700">AI採点済</span>
                        ) : (
                          <span className="text-slate-500">採点待ち</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-right">
                        <button
                          type="button"
                          disabled={!submitted}
                          onClick={() => openReviewModal(row)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>詳細・採点</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Deadline Extension Modal */}
      {extRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                提出期限の延長（{extRow.student.grade}年{extRow.student.className} {extRow.student.attendanceNo}番 {extRow.student.name}）
              </h3>
              <button
                type="button"
                onClick={() => setExtRow(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
              <p className="text-slate-600">
                現在の有効期限: <strong className="text-slate-900 font-mono-num">{formatDateTimeJa(extRow.effectiveDeadline)}</strong>
              </p>
              <p className="text-slate-600">
                累計延長日数: <strong className="text-slate-900 font-mono-num">+{extRow.totalExtendedDays}日</strong>（延長回数: {extRow.extensionCount}回）
              </p>
            </div>

            {extRow.extensions.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-700">延長履歴</p>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {extRow.extensions.map((ext) => (
                    <div key={ext.id} className="p-2.5 text-xs text-slate-600 space-y-0.5">
                      <div className="flex justify-between font-mono-num text-slate-800">
                        <span>+{ext.extendedDays}日延長 ({formatDateTimeJa(ext.newDeadline)})</span>
                        <span>{formatDateTimeJa(ext.createdAt)}</span>
                      </div>
                      <p className="text-slate-500">理由: {ext.reason}（{ext.extendedByName}）</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleExtend3Days} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">延長理由（任意・履歴に保存）</label>
                <input
                  type="text"
                  value={extReason}
                  onChange={(e) => setExtReason(e.target.value)}
                  placeholder="例: 病気欠席・特別な事情のため"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setExtRow(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  閉じる
                </button>
                <button
                  type="submit"
                  disabled={extSubmitting}
                  className="px-4 py-2 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {extSubmitting ? '処理中...' : 'さらに3日延長を実行'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Submission Detail & Grading Review Modal */}
      {reviewRow && selectedSubmission && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {reviewRow.student.grade}年{reviewRow.student.className} {reviewRow.student.attendanceNo}番 {reviewRow.student.name} — 採点確認・修正
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  採用最高点: <strong className="font-mono-num text-slate-800">{reviewRow.highestScore ?? '-'} / 5</strong> · 提出回数: {reviewRow.submissionCount}回
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewRow(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left: Attempt selector & Student Submitted Text */}
              <div className="lg:col-span-6 space-y-4">
                <div className="flex flex-wrap items-center gap-1.5">
                  {reviewRow.allSubmissions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => syncReviewFields(s)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold font-mono-num border cursor-pointer ${
                        s.id === selectedSubmission.id
                          ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {s.attemptNumber}回目 ({s.score !== null ? `${s.score}点` : '採点不可'})
                    </button>
                  ))}
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>提出日時: {formatDateTimeJa(selectedSubmission.submittedAt)}</span>
                    <span className="font-mono-num">{selectedSubmission.content.length}文字</span>
                  </div>
                  <p className="text-sm text-slate-900 whitespace-pre-wrap leading-relaxed">
                    {selectedSubmission.content}
                  </p>
                </div>

                {selectedSubmission.status === 'ungradable' && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="w-4 h-4" />
                      <span>AI採点不可の理由</span>
                    </div>
                    <p>{selectedSubmission.ungradableReason}</p>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleRegradeSingle}
                    disabled={regradingSingle}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${regradingSingle ? 'animate-spin' : ''}`} />
                    <span>{regradingSingle ? 'AI再採点中...' : 'この提出をAI再採点する'}</span>
                  </button>
                </div>
              </div>

              {/* Right: Criteria & Teacher Edit Form */}
              <form onSubmit={handleSaveManualGrade} className="lg:col-span-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">5段階評価（1〜5）</label>
                  <div className="flex items-center gap-2">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setEditScore(n)}
                        className={`w-11 h-10 rounded-lg font-mono-num font-bold text-sm border cursor-pointer ${
                          editScore === n
                            ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">良い点</label>
                  <textarea
                    rows={3}
                    value={editStrengths}
                    onChange={(e) => setEditStrengths(e.target.value)}
                    className="w-full p-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">改善点・講評</label>
                  <textarea
                    rows={3}
                    value={editImprovements}
                    onChange={(e) => setEditImprovements(e.target.value)}
                    className="w-full p-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">教員からの補足メモ（任意）</label>
                  <input
                    type="text"
                    value={editTeacherNote}
                    onChange={(e) => setEditTeacherNote(e.target.value)}
                    placeholder="生徒に表示される教員コメント"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>

                {editCriteria.length > 0 && (
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">採点基準ごとの評価</label>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {editCriteria.map((ce, idx) => (
                        <div key={`${ce.criterionId}-${idx}`} className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800">{ce.criterionName}</span>
                            <select
                              value={ce.score}
                              onChange={(e) => {
                                const next = [...editCriteria];
                                next[idx] = { ...ce, score: Number(e.target.value) };
                                setEditCriteria(next);
                              }}
                              className="h-7 px-2 rounded border border-slate-300 bg-white text-xs font-mono-num"
                            >
                              {[1, 2, 3, 4, 5].map((v) => (
                                <option key={v} value={v}>
                                  {v}点
                                </option>
                              ))}
                            </select>
                          </div>
                          <input
                            type="text"
                            value={ce.comment}
                            onChange={(e) => {
                              const next = [...editCriteria];
                              next[idx] = { ...ce, comment: e.target.value };
                              setEditCriteria(next);
                            }}
                            className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setReviewRow(null)}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    閉じる
                  </button>
                  <button
                    type="submit"
                    disabled={savingReview}
                    className="px-4 py-2 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingReview ? '保存中...' : '採点結果を確定・保存'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
