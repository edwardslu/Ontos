import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  MigrationPlanResponse,
  QuizGenerationConfig,
  TrackedDependencyResult,
} from '../types/quizzedlet.ts';
import {
  MAX_SOURCE_CHARS,
  type ExistingDeckCoverage,
  type RawGeneratedDeckPayload,
} from './studyEngine.ts';
import { buildQuizTypePromptInstructions } from './quizTypes.ts';

export interface DirectDeckBatchParams {
  apiKey: string;
  title: string;
  notes: string;
  workload: 'workhorse' | 'reasoning';
  cardCount: number;
  quizCount: number;
  includeConcepts: boolean;
  batchIndex: number;
  totalBatches: number;
  avoidPrompts: string[];
  existingCoverage?: ExistingDeckCoverage;
  quizConfig?: Partial<QuizGenerationConfig>;
}

/**
 * Direct client-side @google/genai invocation used EXCLUSIVELY inside compiled
 * standalone Tauri desktop/mobile builds (where no Express /api server exists).
 */
export async function generateDeckBatchDirect(
  params: DirectDeckBatchParams
): Promise<{ deck: RawGeneratedDeckPayload; modelUsed: string }> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });

  const safeCardCount = Math.min(25, Math.max(0, Math.round(params.cardCount)));
  const safeQuizCount = Math.min(25, Math.max(0, Math.round(params.quizCount)));
  const modelName =
    params.workload === 'reasoning' ? 'gemini-4-helium' : 'gemini-4-hydrogen';

  const avoidClause =
    params.avoidPrompts.length > 0
      ? `\nDo NOT repeat or closely paraphrase any of these already-existing or already-generated prompts:\n- ${params.avoidPrompts.slice(-120).join('\n- ')}`
      : '';

  const expansionClause = params.existingCoverage
    ? [
        `\nEXPANSION MODE — NON-REDUNDANT BREADTH & DEPTH ANALYSIS:`,
        `You are expanding an existing deck that already has ${params.existingCoverage.existingCardCount} flashcards and ${params.existingCoverage.existingQuizCount} quiz questions.`,
        params.existingCoverage.existingSourceFiles.length > 0
          ? `Already ingested source files: ${params.existingCoverage.existingSourceFiles.join(', ')}.`
          : '',
        params.existingCoverage.coveredTopics.length > 0
          ? `Already covered topics/concepts:\n- ${params.existingCoverage.coveredTopics.join('\n- ')}`
          : '',
        `Analyze what is already covered above vs. the newly added files below. Generate ONLY fresh, non-redundant questions that expand both BREADTH (uncovered topics/definitions) and DEPTH (edge cases, trade-offs, synthesis across new and existing topics).`,
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const conceptDirective = params.includeConcepts
    ? params.existingCoverage
      ? '- 2 to 5 NEW prerequisite concept nodes (and directed edges) for newly introduced topics not already in the existing deck'
      : '- 3 to 5 prerequisite concept nodes (tier 0 = foundational, tier 1 = intermediate, tier 2 = synthesis) and directed prerequisite edges connecting them'
    : '- Return empty arrays [] for concepts and edges (already generated in batch 1)';

  const batchContext =
    params.totalBatches > 1
      ? `\nThis is batch ${params.batchIndex + 1} of ${params.totalBatches}. Cover distinct topics and deeper details from different sections of the source material.`
      : '';

  const quizTypeInstruction = buildQuizTypePromptInstructions(
    safeQuizCount,
    params.quizConfig
  );

  const response = await ai.models.generateContent({
    model: modelName,
    contents: `Generate a rigorous, accurate study deck titled "${params.title.trim()}" from the source notes below.${batchContext}${expansionClause}
CRITICAL COUNT REQUIREMENT — count carefully and never return fewer items than requested:
- A 1-2 sentence subject label and sourceSummary
${conceptDirective}
- EXACTLY ${safeCardCount} unique high-yield flashcards (front + back + conceptId + source)
- EXACTLY ${safeQuizCount} unique quiz items. ${quizTypeInstruction}
Whenever "=== Source File: <fileName> [fileId: <id>] ===" headers or "--- Page N ---" / "--- Slide N ---" markers appear, populate each item's "source" with the exact fileId, fileName, integer pageOrSlideNumber, and concise sectionLabel.${avoidClause}

Source Notes:
${params.notes.slice(0, MAX_SOURCE_CHARS)}`,
    config: {
      systemInstruction:
        'You are Quizzedlet, an academic study synthesizer. Output clean, accurate, well-structured JSON adhering strictly to the schema. Ensure every conceptId references one of your generated concepts (or "c1" if concepts are omitted in continuation batches), strictly honor the requested quiz types and MCQ option counts, avoid repeating already-covered topics/questions, and include accurate source fileId, fileName, and page/slide numbers whenever source headers are present.',
      thinkingConfig: {
        thinkingLevel:
          params.workload === 'reasoning' ? ThinkingLevel.HIGH : ThinkingLevel.LOW,
      },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          subject: { type: Type.STRING },
          sourceSummary: { type: Type.STRING },
          concepts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                label: { type: Type.STRING },
                summary: { type: Type.STRING },
                tier: { type: Type.INTEGER },
              },
              required: ['id', 'label', 'summary', 'tier'],
            },
          },
          edges: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                from: { type: Type.STRING },
                to: { type: Type.STRING },
                relation: { type: Type.STRING },
              },
              required: ['from', 'to', 'relation'],
            },
          },
          flashcards: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                front: { type: Type.STRING },
                back: { type: Type.STRING },
                conceptId: { type: Type.STRING },
                source: {
                  type: Type.OBJECT,
                  properties: {
                    fileId: { type: Type.STRING },
                    fileName: { type: Type.STRING },
                    pageOrSlideNumber: { type: Type.INTEGER },
                    sectionLabel: { type: Type.STRING },
                  },
                },
              },
              required: ['front', 'back', 'conceptId'],
            },
          },
          quiz: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING },
                prompt: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctIndex: { type: Type.INTEGER },
                correctBoolean: { type: Type.BOOLEAN },
                matchingPairs: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      prompt: { type: Type.STRING },
                      match: { type: Type.STRING },
                    },
                    required: ['prompt', 'match'],
                  },
                },
                acceptedAnswers: { type: Type.ARRAY, items: { type: Type.STRING } },
                rubric: { type: Type.STRING },
                explanation: { type: Type.STRING },
                conceptId: { type: Type.STRING },
                source: {
                  type: Type.OBJECT,
                  properties: {
                    fileId: { type: Type.STRING },
                    fileName: { type: Type.STRING },
                    pageOrSlideNumber: { type: Type.INTEGER },
                    sectionLabel: { type: Type.STRING },
                  },
                },
              },
              required: ['type', 'prompt', 'explanation', 'conceptId'],
            },
          },
        },
        required: [
          'subject',
          'sourceSummary',
          'concepts',
          'edges',
          'flashcards',
          'quiz',
        ],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  const parsed = JSON.parse(rawText) as RawGeneratedDeckPayload;
  return {
    deck: parsed,
    modelUsed:
      params.workload === 'reasoning' ? 'Gemini 4 Helium' : 'Gemini 4 Hydrogen',
  };
}

export async function gradeFreeResponseDirect(params: {
  apiKey: string;
  prompt: string;
  rubric: string;
  answer: string;
}): Promise<{
  scorePct: number;
  feedback: string;
  missingPoints: string[];
  modelUsed: string;
}> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Question: ${params.prompt}\nRubric: ${params.rubric}\nStudent Answer: ${params.answer}`,
    config: {
      systemInstruction:
        'Grade the student answer fairly against the rubric. Return scorePct (0-100), concise constructive feedback, and missingPoints.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          scorePct: { type: Type.INTEGER },
          feedback: { type: Type.STRING },
          missingPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['scorePct', 'feedback', 'missingPoints'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    scorePct?: number;
    feedback?: string;
    missingPoints?: string[];
  };

  return {
    scorePct: Math.min(100, Math.max(0, Math.round(parsed.scorePct ?? 0))),
    feedback: parsed.feedback ?? 'Graded against rubric.',
    missingPoints: Array.isArray(parsed.missingPoints) ? parsed.missingPoints : [],
    modelUsed: 'Gemini 4 Hydrogen',
  };
}

export async function generateMigrationPlanDirect(
  apiKey: string,
  items: TrackedDependencyResult[]
): Promise<MigrationPlanResponse> {
  const compactList = items.slice(0, 12).map((i) => ({
    name: i.name,
    ecosystem: i.ecosystem,
    current: i.currentVersion,
    latest: i.latestVersion ?? 'unreachable',
    severity: i.severity,
    apiNote: i.apiCompatibilityNote,
  }));

  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Analyze these scanned 3rd-party dependencies and APIs for Quizzedlet (a Tauri v2 Windows EXE + Android APK study app using Gemini 4 and Zero-Touch Ollama) and produce an actionable self-update migration plan:\n${JSON.stringify(compactList, null, 2)}`,
    config: {
      systemInstruction:
        'You are a release engineer maintaining Quizzedlet (React 19 + Vite 8 + Tauri v2 + Ollama + @google/genai). Produce concise, factual upgrade steps and an updated manifest snippet.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                component: { type: Type.STRING },
                priority: { type: Type.STRING },
                action: { type: Type.STRING },
                breakingChanges: { type: Type.STRING },
              },
              required: ['component', 'priority', 'action', 'breakingChanges'],
            },
          },
          updatedManifestSnippet: { type: Type.STRING },
        },
        required: ['summary', 'steps', 'updatedManifestSnippet'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Omit<
    MigrationPlanResponse,
    'generatedAt' | 'modelUsed'
  >;

  return {
    generatedAt: new Date().toISOString(),
    modelUsed: 'gemini-4-hydrogen',
    summary: parsed.summary ?? 'Migration analysis complete.',
    steps: Array.isArray(parsed.steps) ? parsed.steps : [],
    updatedManifestSnippet: parsed.updatedManifestSnippet ?? '',
  };
}
