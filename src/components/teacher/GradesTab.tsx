import React, { useCallback, useEffect, useState } from 'react';
import { Calculator, Download, EyeOff, Globe } from 'lucide-react';
import { apiDownloadBlob, apiFetch } from '../../api.ts';
import type { Assignment, GradeManagementData } from '../../types.ts';

interface GradesTabProps {
  assignments: Assignment[];
}

export const GradesTab: React.FC<GradesTabProps> = ({ assignments }) => {
  const [scopeType, setScopeType] = useState<'annual' | 'assignment'>('annual');
  const [assignmentId, setAssignmentId] = useState<number | null>(assignments[0]?.id ?? null);
  const [aPct, setAPct] = useState<number>(25);
  const [bPct, setBPct] = useState<number>(50);
  const [cPct, setCPct] = useState<number>(25);

  const [data, setData] = useState<GradeManagementData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadGrades = useCallback(async () => {
    if (scopeType === 'assignment' && !assignmentId) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ scopeType });
      if (scopeType === 'assignment' && assignmentId) {
        params.set('assignmentId', String(assignmentId));
      }
      const res = await apiFetch<GradeManagementData>(`/api/teacher/grades?${params.toString()}`);
      setData(res);
      setAPct(res.aPct);
      setBPct(res.bPct);
      setCPct(res.cPct);
    } catch (err) {
      setError(err instanceof Error ? err.message : '成績データの取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [scopeType, assignmentId]);

  useEffect(() => {
    loadGrades();
  }, [loadGrades]);

  const totalPct = aPct + bPct + cPct;

  const handleCalculate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (totalPct !== 100) {
      setError('A・B・Cの割合は合計100%になるように設定してください。');
      return;
    }
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<GradeManagementData>('/api/teacher/grades/calculate', {
        method: 'POST',
        body: JSON.stringify({
          scopeType,
          assignmentId: scopeType === 'assignment' ? assignmentId : null,
          aPct,
          bPct,
          cPct,
        }),
      });
      setData(res);
      setMessage('指定した割合で相対評価を再計算しました。内容を確認し、公開ボタンで生徒へ表示できます。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '再計算に失敗しました。');
    } finally {
      setLoading(false);
    }
  };

  const handlePublishToggle = async (publish: boolean) => {
    if (totalPct !== 100) {
      setError('A・B・Cの割合が合計100%であることを確認してください。');
      return;
    }
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<GradeManagementData>('/api/teacher/grades/publish', {
        method: 'POST',
        body: JSON.stringify({
          scopeType,
          assignmentId: scopeType === 'assignment' ? assignmentId : null,
          aPct,
          bPct,
          cPct,
          publish,
        }),
      });
      setData(res);
      setMessage(publish ? '相対評価を生徒画面へ公開しました。' : '相対評価を非公開に戻しました。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '公開設定の更新に失敗しました。');
    } finally {
      setLoading(false);
    }
  };

  const handleExportClassExcel = async () => {
    try {
      await apiDownloadBlob('/api/teacher/export/excel?type=class', '全体成績・クラス別集計.xlsx');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel出力に失敗しました。');
    }
  };

  return (
    <div className="space-y-6">
      {/* Control Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">成績集計・A・B・C相対評価設定</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              最高点ベースの年間平均点または課題別得点をもとにA・B・Cの割合を設定し、教員確認後に生徒へ公開します。
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportClassExcel}
            className="h-10 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>クラス別成績Excel出力</span>
          </button>
        </div>

        <form onSubmit={handleCalculate} className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end pt-2 border-t border-slate-100">
          <div className="lg:col-span-4 space-y-2">
            <label className="block text-xs font-semibold text-slate-700">評価対象</label>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setScopeType('annual')}
                className={`flex-1 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                  scopeType === 'annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                年間総合成績（平均点）
              </button>
              <button
                type="button"
                onClick={() => {
                  setScopeType('assignment');
                  if (!assignmentId && assignments[0]) setAssignmentId(assignments[0].id);
                }}
                className={`flex-1 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                  scopeType === 'assignment' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                課題別評価
              </button>
            </div>
            {scopeType === 'assignment' && (
              <select
                value={assignmentId ?? ''}
                onChange={(e) => setAssignmentId(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium"
              >
                {assignments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="lg:col-span-5 grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">A評価 割合 (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={aPct}
                onChange={(e) => setAPct(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num text-right"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">B評価 割合 (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={bPct}
                onChange={(e) => setBPct(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num text-right"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">C評価 割合 (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={cPct}
                onChange={(e) => setCPct(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num text-right"
              />
            </div>
            <div className="col-span-3 text-xs flex justify-between">
              <span className={totalPct === 100 ? 'text-slate-500' : 'text-red-600 font-semibold'}>
                合計: <span className="font-mono-num">{totalPct}%</span> {totalPct !== 100 && '（100%にしてください）'}
              </span>
            </div>
          </div>

          <div className="lg:col-span-3 flex flex-wrap items-center justify-end gap-2">
            <button
              type="submit"
              disabled={loading || totalPct !== 100}
              className="h-10 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>再計算</span>
            </button>

            {data?.isPublished ? (
              <button
                type="button"
                disabled={loading}
                onClick={() => handlePublishToggle(false)}
                className="h-10 px-3.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>非公開に戻す</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={loading || totalPct !== 100}
                onClick={() => handlePublishToggle(true)}
                className="h-10 px-4 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>確認して生徒へ公開</span>
              </button>
            )}
          </div>
        </form>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}
      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">{message}</div>
      )}

      {data && (
        <>
          {/* Class Summaries Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">クラス別集計（平均点・ABC人数）</h3>
              <span className={`text-xs font-semibold ${data.isPublished ? 'text-emerald-700' : 'text-slate-500'}`}>
                {data.isPublished && data.publishedAt
                  ? `生徒へ公開済 (${new Date(data.publishedAt).toLocaleString('ja-JP')})`
                  : '未公開（教員確認中）'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-4">クラス</th>
                    <th className="py-2.5 px-4 text-right">対象人数</th>
                    <th className="py-2.5 px-4 text-right">採点済人数</th>
                    <th className="py-2.5 px-4 text-right">クラス平均点</th>
                    <th className="py-2.5 px-4 text-right">A評価</th>
                    <th className="py-2.5 px-4 text-right">B評価</th>
                    <th className="py-2.5 px-4 text-right">C評価</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm font-mono-num">
                  {data.classSummaries.map((cs) => (
                    <tr key={`${cs.grade}-${cs.className}`}>
                      <td className="py-2.5 px-4 font-sans font-semibold text-slate-900">
                        {cs.grade}年{cs.className}
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-700">{cs.studentCount}名</td>
                      <td className="py-2.5 px-4 text-right text-slate-700">{cs.gradedCount}名</td>
                      <td className="py-2.5 px-4 text-right font-bold text-slate-900">
                        {cs.averageScore !== null ? cs.averageScore.toFixed(2) : '-'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-semibold text-[#1D4ED8]">{cs.countA}名</td>
                      <td className="py-2.5 px-4 text-right font-semibold text-slate-800">{cs.countB}名</td>
                      <td className="py-2.5 px-4 text-right font-semibold text-slate-600">{cs.countC}名</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Individual Student Relative Grades Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">生徒別 相対評価プレビュー</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-4">クラス</th>
                    <th className="py-2.5 px-4 text-right">番号</th>
                    <th className="py-2.5 px-4">氏名</th>
                    <th className="py-2.5 px-4 text-right">
                      {scopeType === 'annual' ? '年間平均点' : '課題最高点'}
                    </th>
                    <th className="py-2.5 px-4 text-center">算出評価</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {data.rows.map((r) => (
                    <tr key={r.studentId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 text-slate-600">
                        {r.grade}年{r.className}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-num text-slate-600">{r.attendanceNo}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{r.name}</td>
                      <td className="py-2.5 px-4 text-right font-mono-num text-slate-800">
                        {r.metricScore !== null ? r.metricScore.toFixed(2) : '-'}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono-num font-bold">
                        {r.rankLetter ? (
                          <span
                            className={
                              r.rankLetter === 'A'
                                ? 'text-[#1D4ED8]'
                                : r.rankLetter === 'B'
                                  ? 'text-slate-900'
                                  : 'text-slate-500'
                            }
                          >
                            {r.rankLetter}
                          </span>
                        ) : (
                          <span className="text-slate-400 font-normal">対象外</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
