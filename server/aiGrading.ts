import { GoogleGenAI, Type } from '@google/genai';
import type { Assignment, CriterionEvaluation, GradingCriterion } from '../src/types.ts';
import { getSupabase, MATERIALS_BUCKET } from './db.ts';

export interface AiGradingOutcome {
  isGradable: boolean;
  score: number | null;
  strengths: string;
  improvements: string;
  ungradableReason: string;
  criteriaEvaluations: CriterionEvaluation[];
}

function getAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY が設定されていません。');
  }
  return new GoogleGenAI({ apiKey });
}

async function buildMaterialParts(assignmentId: number) {
  const supabase = getSupabase();
  const { data: mats, error } = await supabase
    .from('materials')
    .select('original_name, stored_name, mime_type')
    .eq('assignment_id', assignmentId)
    .order('id', { ascending: true });
  if (error) throw error;

  const parts: Array<{ inlineData: { data: string; mimeType: string } } | { text: string }> = [];

  for (const m of mats ?? []) {
    const storedName = String(m.stored_name || '');
    const mimeType = String(m.mime_type || '');
    const originalName = String(m.original_name || '資料');
    if (!storedName || !mimeType) continue;

    const { data: blob, error: dlErr } = await supabase.storage
      .from(MATERIALS_BUCKET)
      .download(storedName);
    if (dlErr || !blob) continue;

    const buf = Buffer.from(await blob.arrayBuffer());
    parts.push({ text: `【参考資料: ${originalName}】` });
    parts.push({
      inlineData: {
        data: buf.toString('base64'),
        mimeType,
      },
    });
  }

  return parts;
}

function normalizeCriteriaEvaluations(
  rawEvals: unknown,
  criteria: GradingCriterion[],
  fallbackScore: number,
  isGradable: boolean
): CriterionEvaluation[] {
  if (!isGradable || criteria.length === 0) {
    return [];
  }

  const list = Array.isArray(rawEvals) ? rawEvals : [];
  return criteria.map((c, idx) => {
    const matched =
      (list.find(
        (item) =>
          item &&
          typeof item === 'object' &&
          String((item as Record<string, unknown>).criterionId ?? '') === c.id
      ) as Record<string, unknown> | undefined) ??
      (list[idx] as Record<string, unknown> | undefined);

    const rawScore = Number(matched?.score ?? fallbackScore);
    const score = Number.isFinite(rawScore)
      ? Math.max(1, Math.min(5, Math.round(rawScore)))
      : Math.max(1, Math.min(5, Math.round(fallbackScore)));

    const comment =
      String(matched?.comment ?? '').trim() ||
      `${c.name}の観点について評価しました。`;

    return {
      criterionId: c.id,
      criterionName: c.name,
      score,
      comment,
    };
  });
}

export async function gradeSubmissionWithAi(
  assignment: Assignment,
  submissionContent: string
): Promise<AiGradingOutcome> {
  const ai = getAiClient();
  const materialParts = await buildMaterialParts(assignment.id);

  const criteriaText =
    assignment.criteria.length > 0
      ? assignment.criteria
          .map(
            (c, i) =>
              `${i + 1}. [${c.id}] ${c.name}（配点比率: ${c.weight}%）: ${c.description || '観点に沿って評価'}`
          )
          .join('\n')
      : '1. [c1] 課題への理解と正確さ（配点比率: 100%）: 出題文の指示に沿って回答できているか';

  const modeInstruction = assignment.isTranscription
    ? 'この課題は「書き写し課題」です。漢字・仮名遣い・句読点・表記の一致度を厳密に確認し、誤字や脱字、仮名遣いの違いがあれば具体的に指摘してください。'
    : 'この課題は「記述・考察課題」です。出題文の問いに対する論理構成、根拠の示し方、表現の適切さを評価してください。';

  const systemInstruction = [
    'あなたは教育現場の優秀な採点補助AIです。生徒の提出物を公平・丁寧・建設的に採点してください。',
    '点数は1〜5の整数（1: 要努力, 2: やや不足, 3: 標準, 4: 良好, 5: 非常に優秀）で評価してください。',
    '提出物が空白・意味不明な文字列・課題と無関係なテスト入力などで採点不能な場合は、isGradable を false、score を null にし、ungradableReason に理由を簡潔に書いてください。',
    '採点可能な場合は、isGradable を true、score を 1〜5 の整数にし、strengths（良い点）、improvements（改善点・アドバイス）、criteriaEvaluations（各評価基準ごとの評価）を出力してください。',
    modeInstruction,
  ].join('\n');

  const promptText = [
    `【課題名】${assignment.title}`,
    `【出題文】\n${assignment.prompt}`,
    `【評価基準】\n${criteriaText}`,
    `【生徒の提出内容】\n${submissionContent}`,
  ].join('\n\n');

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [
      ...materialParts,
      { text: promptText },
    ],
    config: {
      systemInstruction,
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isGradable: { type: Type.BOOLEAN },
          score: { type: Type.INTEGER, nullable: true },
          strengths: { type: Type.STRING },
          improvements: { type: Type.STRING },
          ungradableReason: { type: Type.STRING },
          criteriaEvaluations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                criterionId: { type: Type.STRING },
                criterionName: { type: Type.STRING },
                score: { type: Type.INTEGER },
                comment: { type: Type.STRING },
              },
              required: ['criterionId', 'criterionName', 'score', 'comment'],
            },
          },
        },
        required: ['isGradable', 'score', 'strengths', 'improvements', 'ungradableReason', 'criteriaEvaluations'],
      },
    },
  });

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('AIからの応答が空でした。');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('AI採点結果のJSON解析に失敗しました。');
  }

  const isGradable = Boolean(parsed.isGradable);
  if (!isGradable) {
    return {
      isGradable: false,
      score: null,
      strengths: '',
      improvements: '',
      ungradableReason: String(parsed.ungradableReason ?? '').trim() || '提出内容から採点対象となる回答を確認できませんでした。',
      criteriaEvaluations: [],
    };
  }

  const rawScore = Number(parsed.score);
  const score = Number.isFinite(rawScore)
    ? Math.max(1, Math.min(5, Math.round(rawScore)))
    : 3;

  const strengths = String(parsed.strengths ?? '').trim() || '課題の意図に沿って回答できています。';
  const improvements = String(parsed.improvements ?? '').trim() || 'さらに具体的な根拠や説明を加えるとより良くなります。';
  const criteriaEvaluations = normalizeCriteriaEvaluations(
    parsed.criteriaEvaluations,
    assignment.criteria,
    score,
    true
  );

  return {
    isGradable: true,
    score,
    strengths,
    improvements,
    ungradableReason: '',
    criteriaEvaluations,
  };
}
