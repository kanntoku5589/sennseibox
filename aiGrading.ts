import { GoogleGenAI, Type } from '@google/genai';
import fs from 'fs';
import path from 'path';
import type { Assignment, CriterionEvaluation } from '../src/types.ts';
import { db, UPLOADS_DIR } from './db.ts';

export interface AiGradingOutcome {
  isGradable: boolean;
  score: number | null;
  strengths: string;
  improvements: string;
  ungradableReason: string;
  criteriaEvaluations: CriterionEvaluation[];
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY が設定されていません。Settings > Secrets パネルで API キーを確認してください。');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const SUPPORTED_INLINE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

export async function gradeSubmissionWithAi(assignment: Assignment, studentText: string): Promise<AiGradingOutcome> {
  const ai = getGeminiClient();

  const materialRows = db
    .prepare('SELECT id, original_name, stored_name, mime_type FROM materials WHERE assignment_id = ? ORDER BY id ASC')
    .all(assignment.id) as Array<{
      id: number;
      original_name: string;
      stored_name: string;
      mime_type: string;
    }>;

  const parts: Array<
    | { text: string }
    | {
        inlineData: {
          mimeType: string;
          data: string;
        };
      }
  > = [];

  const materialDescriptions: string[] = [];

  for (const mat of materialRows) {
    const resolvedPath = path.resolve(UPLOADS_DIR, mat.stored_name);
    if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
      continue;
    }
    if (!fs.existsSync(resolvedPath)) {
      materialDescriptions.push(`- ${mat.original_name} (ファイルが見つかりません)`);
      continue;
    }
    if (SUPPORTED_INLINE_MIMES.has(mat.mime_type)) {
      const fileBuf = fs.readFileSync(resolvedPath);
      parts.push({
        inlineData: {
          mimeType: mat.mime_type,
          data: fileBuf.toString('base64'),
        },
      });
      materialDescriptions.push(`- ${mat.original_name} (${mat.mime_type}, 添付済み)`);
    } else {
      materialDescriptions.push(`- ${mat.original_name} (${mat.mime_type}, プレビュー非対応形式)`);
    }
  }

  const criteriaText =
    assignment.criteria.length > 0
      ? assignment.criteria
          .map(
            (c, idx) =>
              `${idx + 1}. [ID: ${c.id}] ${c.name}（比重 ${c.weight}%）: ${c.description || '基準に沿って評価'}`
          )
          .join('\n')
      : '1. [ID: default] 課題内容への適合と正確さ（比重 100%）: 出題文の指示を満たしているか';

  const transcriptionGuidance = assignment.isTranscription
    ? `
【重要：教科書書き写し課題モード】
この課題は「教科書の文章を正確に書き写す課題」です。
出題文または添付された参考資料（PDF・写真・画像）の本文と生徒の提出文章を一字一句照合してください。
漢字・送り仮名・歴史的仮名遣い・句読点・改行の誤りや抜け・重複を厳密に確認し、具体的な誤り箇所を「改善点」で指摘してください。
もし参考資料の画像・PDFが不鮮明・文字が潰れている・切れている等で原文を正確に読み取れない場合は、推測で仮採点せず必ず isGradable: false（採点不可）として理由を述べてください。`
    : '';

  const promptText = `
以下の課題に対する生徒の提出文章を採点してください。

【課題名】
${assignment.title}

【出題文・課題指示】
${assignment.prompt}

【採点基準】
${criteriaText}

【登録されている参考資料】
${materialDescriptions.length > 0 ? materialDescriptions.join('\n') : 'なし'}
${transcriptionGuidance}

【生徒の提出文章】
"""
${studentText}
"""
`.trim();

  parts.push({ text: promptText });

  const systemInstruction = `
あなたは日本の学校で指導する公平で丁寧な教員です。生徒の提出文章を、設定された採点基準および参考資料（PDFや写真・画像）に基づいて5段階（1〜5の整数）で評価してください。

採点ルール:
1. 【採点不可の判定（最優先）】
   以下のいずれかに該当する場合は、無理に仮採点（1〜5の点数付け）を行わず、必ず isGradable = false、score = null としてください:
   - 添付された参考資料（PDF・写真・画像）が不鮮明・文字が読めない・破損している等で照合や判断ができない場合
   - 生徒の提出文章が意味不明な文字列（「あああ」「テスト」等の無意味入力）や課題と全く無関係で評価不能な場合
   - 採点基準が曖昧・矛盾しており客観的な採点基準を適用できない場合
   isGradable = false の場合、ungradableReason に「なぜ採点できないのか」「生徒・教員に確認してほしいこと」を具体的に日本語で記述してください。
2. 【採点可能な場合】
   isGradable = true とし、score に 1〜5 の整数（5: 大変優秀、4: 良好、3: 標準、2: 要改善、1: 不十分）を設定してください。
   strengths に「良い点」、improvements に「改善点・次へのアドバイス」を生徒が読んで前向きに改善できるよう丁寧に記述してください。
   criteriaEvaluations には、設定されたすべての採点基準について criterionId, criterionName, score (1〜5), comment を必ず含めてください。
3. 出力は指定された JSON スキーマに厳密に従ってください。
`.trim();

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isGradable: {
            type: Type.BOOLEAN,
            description: '採点可能なら true、資料不鮮明や判断不能で採点不可なら false',
          },
          score: {
            type: Type.INTEGER,
            nullable: true,
            description: 'isGradable が true の場合は 1〜5 の整数。false の場合は null。',
          },
          strengths: {
            type: Type.STRING,
            description: '提出文章の良い点（採点不可の場合は空文字可）',
          },
          improvements: {
            type: Type.STRING,
            description: '改善点や書き直しのヒント（採点不可の場合は空文字可）',
          },
          ungradableReason: {
            type: Type.STRING,
            description: 'isGradable が false の場合の具体的な理由（true の場合は空文字）',
          },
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
        required: ['isGradable', 'strengths', 'improvements', 'ungradableReason', 'criteriaEvaluations'],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('AI採点エンジンから空の応答が返されました。');
  }

  const parsed = JSON.parse(rawText) as {
    isGradable?: boolean;
    score?: number | null;
    strengths?: string;
    improvements?: string;
    ungradableReason?: string;
    criteriaEvaluations?: CriterionEvaluation[];
  };

  const isGradable = Boolean(parsed.isGradable);
  if (!isGradable) {
    return {
      isGradable: false,
      score: null,
      strengths: parsed.strengths ?? '',
      improvements: parsed.improvements ?? '',
      ungradableReason:
        parsed.ungradableReason?.trim() || 'AIが基準や資料から正確な判断を行えなかったため採点不可としました。',
      criteriaEvaluations: [],
    };
  }

  const clampedScore = Math.min(5, Math.max(1, Math.round(Number(parsed.score ?? 3))));
  const cleanCriteria = (parsed.criteriaEvaluations ?? []).map((ce) => ({
    criterionId: String(ce.criterionId ?? ''),
    criterionName: String(ce.criterionName ?? ''),
    score: Math.min(5, Math.max(1, Math.round(Number(ce.score ?? clampedScore)))),
    comment: String(ce.comment ?? ''),
  }));

  return {
    isGradable: true,
    score: clampedScore,
    strengths: String(parsed.strengths ?? ''),
    improvements: String(parsed.improvements ?? ''),
    ungradableReason: '',
    criteriaEvaluations: cleanCriteria,
  };
}
