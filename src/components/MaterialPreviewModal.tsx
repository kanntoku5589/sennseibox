import React, { useEffect, useState } from 'react';
import { Download, FileText, X } from 'lucide-react';
import { apiFetchMaterialObjectUrl } from '../api.ts';
import type { ReferenceMaterial } from '../types.ts';

interface MaterialPreviewModalProps {
  material: ReferenceMaterial | null;
  onClose: () => void;
}

export const MaterialPreviewModal: React.FC<MaterialPreviewModalProps> = ({ material, onClose }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!material) return;
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setError('');
    setBlobUrl(null);

    apiFetchMaterialObjectUrl(material.id)
      .then((res) => {
        if (!active) {
          URL.revokeObjectURL(res.url);
          return;
        }
        createdUrl = res.url;
        setBlobUrl(res.url);
        setMimeType(res.mimeType || material.mimeType);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : '資料の読み込みに失敗しました。');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [material]);

  if (!material) return null;

  const isImage = mimeType.startsWith('image/');
  const isPdf = mimeType === 'application/pdf';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-lg">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-slate-500 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 truncate">{material.originalName}</h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {blobUrl && (
              <a
                href={blobUrl}
                download={material.originalName}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>保存</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-50 p-4 flex items-center justify-center min-h-[320px]">
          {loading && <p className="text-sm text-slate-500">資料を読み込んでいます...</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}
          {!loading && !error && blobUrl && isImage && (
            <img
              src={blobUrl}
              alt={material.originalName}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[72vh] object-contain rounded-lg border border-slate-200 bg-white"
            />
          )}
          {!loading && !error && blobUrl && isPdf && (
            <iframe
              src={blobUrl}
              title={material.originalName}
              className="w-full h-[72vh] rounded-lg border border-slate-200 bg-white"
            />
          )}
          {!loading && !error && blobUrl && !isImage && !isPdf && (
            <div className="text-center space-y-3">
              <p className="text-sm text-slate-600">この形式はプレビューに対応していません。</p>
              <a
                href={blobUrl}
                download={material.originalName}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1E3A5F] text-white text-sm font-medium"
              >
                <Download className="w-4 h-4" />
                <span>ファイルをダウンロード</span>
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
