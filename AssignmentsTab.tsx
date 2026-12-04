import React, { useMemo, useState } from 'react';
import {
  Eye,
  EyeOff,
  FileText,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../../api.ts';
import type {
  Assignment,
  GradingCriterion,
  ReferenceMaterial,
  StudentRecord,
} from '../../types.ts';
import { MaterialPreviewModal } from '../MaterialPreviewModal.tsx';

interface AssignmentsTabProps {
  assignments: Array<Assignment & { targetCount?: number; submittedCount?: number; ungradableCount?: number }>;
  students: StudentRecord[];
  classes: Array<{ grade: number; className: string }>;
  onRefresh: () => Promise<void>;
}

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const AssignmentsTab: React.FC<AssignmentsTabProps> = ({
  assignments,
  students,
  classes,
  onRefresh,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [deadline, setDeadline] = useState('');
  const [targetType, setTargetType] = useState<'all' | 'specific'>('all');
  const [targetStudentIds, setTargetStudentIds] = useState<number[]>([]);
  const [isTranscription, setIsTranscription] = useState(false);
  const [criteria, setCriteria] = useState<GradingCriterion[]>([
    { id: 'c1', name: '内容の理解と正確さ', description: '課題の趣旨に沿って正確に記述できているか', weight: 60 },
    { id: 'c2', name: '表現・表記の正確さ', description: '誤字脱字がなく分かりやすい構成か', weight: 40 },
  ]);
  const [materials, setMaterials] = useState<ReferenceMaterial[]>([]);
  const [queuedFiles, setQueuedFiles] = useState<Array<{ file: File; isPublic: boolean }>>([]);
  const [targetClassFilter, setTargetClassFilter] = useState<string>('all');

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [previewMaterial, setPreviewMaterial] = useState<ReferenceMaterial | null>(null);

  const openNewModal = () => {
    setEditingId(null);
    setTitle('');
    setPrompt('');
    const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    nextWeek.setHours(17, 0, 0, 0);
    setDeadline(toDatetimeLocalValue(nextWeek.toISOString()));
    setTargetType('all');
    setTargetStudentIds([]);
    setIsTranscription(false);
    setCriteria([
      { id: 'c1', name: '内容の理解と正確さ', description: '課題の趣旨に沿って正確に記述できているか', weight: 60 },
      { id: 'c2', name: '表現・表記の正確さ', description: '誤字脱字がなく分かりやすい構成か', weight: 40 },
    ]);
    setMaterials([]);
    setQueuedFiles([]);
    setError('');
    setModalOpen(true);
  };

  const openEditModal = (a: Assignment) => {
    setEditingId(a.id);
    setTitle(a.title);
    setPrompt(a.prompt);
    setDeadline(toDatetimeLocalValue(a.deadline));
    setTargetType(a.targetType);
    setTargetStudentIds(a.targetStudentIds);
    setIsTranscription(a.isTranscription);
    setCriteria(a.criteria.length > 0 ? a.criteria : []);
    setMaterials(a.materials);
    setQueuedFiles([]);
    setError('');
    setModalOpen(true);
  };

  const filteredTargetStudents = useMemo(() => {
    if (targetClassFilter === 'all') return students;
    const [g, c] = targetClassFilter.split('::');
    return students.filter((s) => s.grade === Number(g) && s.className === c);
  }, [students, targetClassFilter]);

  const toggleStudentTarget = (sid: number) => {
    setTargetStudentIds((prev) => (prev.includes(sid) ? prev.filter((id) => id !== sid) : [...prev, sid]));
  };

  const selectAllFilteredStudents = () => {
    const ids = filteredTargetStudents.map((s) => s.id);
    setTargetStudentIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const handleAddCriterion = () => {
    setCriteria((prev) => [
      ...prev,
      { id: `c${Date.now()}`, name: '', description: '', weight: 20 },
    ]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');

    try {
      const payload = {
        title,
        prompt,
        deadline: new Date(deadline).toISOString(),
        targetType,
        targetStudentIds,
        isTranscription,
        criteria,
      };

      let savedId = editingId;
      if (editingId) {
        await apiFetch(`/api/teacher/assignments/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        const res = await apiFetch<{ assignment: Assignment }>('/api/teacher/assignments', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        savedId = res.assignment.id;
      }

      if (savedId && queuedFiles.length > 0) {
        for (const item of queuedFiles) {
          const fd = new FormData();
          fd.append('file', item.file);
          fd.append('isPublic', String(item.isPublic));
          await apiFetch(`/api/teacher/assignments/${savedId}/materials`, {
            method: 'POST',
            body: fd,
          });
        }
      }

      await onRefresh();
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '課題の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadMaterialImmediate = async (file: File, isPublic: boolean) => {
    if (!editingId) {
      setQueuedFiles((prev) => [...prev, { file, isPublic }]);
      return;
    }
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('isPublic', String(isPublic));
      const res = await apiFetch<{ material: ReferenceMaterial }>(
        `/api/teacher/assignments/${editingId}/materials`,
        { method: 'POST', body: fd }
      );
      setMaterials((prev) => [...prev, res.material]);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '資料のアップロードに失敗しました。');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleMaterialPublic = async (mat: ReferenceMaterial) => {
    try {
      await apiFetch(`/api/teacher/materials/${mat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPublic: !mat.isPublic }),
      });
      setMaterials((prev) => prev.map((m) => (m.id === mat.id ? { ...m, isPublic: !m.isPublic } : m)));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '公開設定の更新に失敗しました。');
    }
  };

  const handleDeleteMaterial = async (matId: number) => {
    try {
      await apiFetch(`/api/teacher/materials/${matId}`, { method: 'DELETE' });
      setMaterials((prev) => prev.filter((m) => m.id !== matId));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '資料の削除に失敗しました。');
    }
  };

  const handleDeleteAssignment = async (id: number) => {
    try {
      await apiFetch(`/api/teacher/assignments/${id}`, { method: 'DELETE' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '課題の削除に失敗しました。');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">登録済みの課題一覧</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            課題ごとの採点基準、出題対象（全員または複数クラスからの特定生徒）、公開/非公開の参考資料を管理します。
          </p>
        </div>
        <button
          type="button"
          onClick={openNewModal}
          className="h-10 px-4 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>新規課題を登録</span>
        </button>
      </div>

      {error && !modalOpen && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">課題名</th>
                <th className="py-3 px-4 whitespace-nowrap">提出期限</th>
                <th className="py-3 px-4 whitespace-nowrap">対象</th>
                <th className="py-3 px-4 whitespace-nowrap text-right">提出状況</th>
                <th className="py-3 px-4 whitespace-nowrap text-right">資料数</th>
                <th className="py-3 px-4 whitespace-nowrap text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {assignments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    課題が登録されていません。
                  </td>
                </tr>
              ) : (
                assignments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{a.title}</p>
                      <p className="text-xs text-slate-500 line-clamp-1 mt-0.5">
                        {a.isTranscription ? '教科書書き写しモード · ' : ''}
                        採点基準 {a.criteria.length}項目
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono-num text-xs text-slate-700">
                      {new Date(a.deadline).toLocaleString('ja-JP')}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-700">
                      {a.targetType === 'all' ? '全員' : `特定生徒 (${a.targetStudentIds.length}名)`}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right font-mono-num text-xs text-slate-800">
                      {a.submittedCount ?? 0} / {a.targetCount ?? 0}名
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right font-mono-num text-xs text-slate-700">
                      {a.materials.length}件
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(a)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>編集・資料</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteAssignment(a.id)}
                        className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-red-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>削除</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Assignment Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingId ? '課題の編集・採点基準・参考資料' : '新規課題の登録'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-6">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">課題名</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="例: 国語：『走れメロス』読解レポート"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">提出期限</label>
                  <input
                    type="datetime-local"
                    required
                    value={deadline}
                    onChange={(e) => setDeadline(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>

                <div className="flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isTranscription}
                      onChange={(e) => setIsTranscription(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-[#1E3A5F]"
                    />
                    <span>教科書の文章を書き写す課題として照合採点する</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">出題文</label>
                <textarea
                  rows={4}
                  required
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="生徒に表示される問題文・字数条件・書き写す本文などを入力してください"
                  className="w-full p-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>

              {/* Grading Criteria */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">採点基準（AI採点・教員確認用）</label>
                  <button
                    type="button"
                    onClick={handleAddCriterion}
                    className="px-2.5 py-1 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>基準を追加</span>
                  </button>
                </div>
                <div className="space-y-2">
                  {criteria.map((c, idx) => (
                    <div key={c.id} className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <input
                        type="text"
                        required
                        value={c.name}
                        onChange={(e) => {
                          const next = [...criteria];
                          next[idx] = { ...c, name: e.target.value };
                          setCriteria(next);
                        }}
                        placeholder="基準名"
                        className="col-span-4 h-9 px-2.5 rounded border border-slate-300 bg-white text-xs font-medium"
                      />
                      <input
                        type="text"
                        value={c.description}
                        onChange={(e) => {
                          const next = [...criteria];
                          next[idx] = { ...c, description: e.target.value };
                          setCriteria(next);
                        }}
                        placeholder="評価のポイント"
                        className="col-span-5 h-9 px-2.5 rounded border border-slate-300 bg-white text-xs"
                      />
                      <div className="col-span-2 flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={c.weight}
                          onChange={(e) => {
                            const next = [...criteria];
                            next[idx] = { ...c, weight: Number(e.target.value) };
                            setCriteria(next);
                          }}
                          className="w-full h-9 px-2 rounded border border-slate-300 bg-white text-xs font-mono-num text-right"
                        />
                        <span className="text-xs text-slate-500">%</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCriteria((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 h-9 flex items-center justify-center text-slate-400 hover:text-red-600 cursor-pointer"
                        title="削除"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Target Audience */}
              <div className="space-y-3">
                <label className="block text-xs font-semibold text-slate-700">出題対象</label>
                <div className="flex items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="radio"
                      checked={targetType === 'all'}
                      onChange={() => setTargetType('all')}
                    />
                    <span>全員（登録されている全生徒）</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="radio"
                      checked={targetType === 'specific'}
                      onChange={() => setTargetType('specific')}
                    />
                    <span>特定の生徒（複数クラスから選択可）</span>
                  </label>
                </div>

                {targetType === 'specific' && (
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        value={targetClassFilter}
                        onChange={(e) => setTargetClassFilter(e.target.value)}
                        className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
                      >
                        <option value="all">全クラス表示</option>
                        {classes.map((c) => (
                          <option key={`${c.grade}::${c.className}`} value={`${c.grade}::${c.className}`}>
                            {c.grade}年{c.className}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-slate-600 font-mono-num">選択中: {targetStudentIds.length}名</span>
                        <button
                          type="button"
                          onClick={selectAllFilteredStudents}
                          className="px-2.5 py-1 rounded bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          表示中を全選択
                        </button>
                        <button
                          type="button"
                          onClick={() => setTargetStudentIds([])}
                          className="px-2.5 py-1 rounded bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          選択解除
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                      {filteredTargetStudents.map((s) => {
                        const checked = targetStudentIds.includes(s.id);
                        return (
                          <label
                            key={s.id}
                            className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer ${
                              checked
                                ? 'bg-blue-50 border-blue-300 text-slate-900 font-semibold'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleStudentTarget(s.id)}
                            />
                            <span className="truncate">
                              {s.grade}-{s.className} {s.attendanceNo} {s.name}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Reference Materials */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      参考資料（PDF・写真・画像）
                    </label>
                    <p className="text-[11px] text-slate-500">
                      登録した資料はAI採点時の照合に自動利用されます。資料ごとに生徒への公開・非公開を設定できます。
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploading ? 'アップロード中...' : '公開資料を追加'}</span>
                      <input
                        type="file"
                        accept="application/pdf,image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleUploadMaterialImmediate(file, true);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <label className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer">
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>非公開資料を追加</span>
                      <input
                        type="file"
                        accept="application/pdf,image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleUploadMaterialImmediate(file, false);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>

                {materials.length > 0 && (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                    {materials.map((m) => (
                      <div key={m.id} className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                          <button
                            type="button"
                            onClick={() => setPreviewMaterial(m)}
                            className="font-medium text-[#1D4ED8] hover:underline truncate cursor-pointer"
                          >
                            {m.originalName}
                          </button>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleMaterialPublic(m)}
                            className={`px-2.5 py-1 rounded border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                              m.isPublic
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-slate-100 border-slate-300 text-slate-700'
                            }`}
                          >
                            {m.isPublic ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            <span>{m.isPublic ? '生徒へ公開' : '非公開(AI/教員のみ)'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMaterial(m.id)}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {queuedFiles.length > 0 && (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                    {queuedFiles.map((q, idx) => (
                      <div key={idx} className="px-3.5 py-2 bg-slate-50 flex items-center justify-between text-xs">
                        <span className="text-slate-700 truncate">
                          [保存時アップロード] {q.file.name} ({q.isPublic ? '公開' : '非公開'})
                        </span>
                        <button
                          type="button"
                          onClick={() => setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {saving ? '保存中...' : editingId ? '変更を保存' : '課題を登録する'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <MaterialPreviewModal material={previewMaterial} onClose={() => setPreviewMaterial(null)} />
    </div>
  );
};
