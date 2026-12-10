import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { classifyUpdateSeverity, isAllowedUpstreamUrl } from './src/utils/semverCompare.ts';
import { buildQuizTypePromptInstructions } from './src/utils/quizTypes.ts';
import type {
  BuildArtifactFile,
  MigrationPlanResponse,
  QuizGenerationConfig,
  TrackedDependencyResult,
  UpdateScanReport,
} from './src/types/quizzedlet.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname);
const PORT = Number(process.env.PORT) || 3000;

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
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

function safeReadWorkspaceFile(relativePath: string): Promise<string> {
  const resolved = path.resolve(ROOT_DIR, relativePath);
  if (!resolved.startsWith(ROOT_DIR + path.sep)) {
    throw new Error('Invalid file path outside workspace boundary.');
  }
  return fs.readFile(resolved, 'utf-8');
}

async function readPinnedVersions(): Promise<{
  npm: Record<string, string>;
  cargo: Record<string, string>;
}> {
  const npm: Record<string, string> = {};
  const cargo: Record<string, string> = {};

  try {
    const pkgRaw = await safeReadWorkspaceFile('package.json');
    const pkg = JSON.parse(pkgRaw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    for (const [key, value] of Object.entries(allDeps)) {
      npm[key] = value.replace(/^[\^~]/, '');
    }
  } catch {
    // Fallback handled per item
  }

  try {
    const cargoRaw = await safeReadWorkspaceFile('src-tauri/Cargo.toml');
    const patterns: Array<[string, RegExp]> = [
      ['tauri', /^tauri\s*=\s*\{[^}]*version\s*=\s*"([^"]+)"/m],
      ['tauri-plugin-updater', /^tauri-plugin-updater\s*=\s*"([^"]+)"/m],
      ['reqwest', /^reqwest\s*=\s*\{[^}]*version\s*=\s*"([^"]+)"/m],
      ['tokio', /^tokio\s*=\s*\{[^}]*version\s*=\s*"([^"]+)"/m],
    ];
    for (const [name, regex] of patterns) {
      const match = cargoRaw.match(regex);
      if (match?.[1]) {
        cargo[name] = match[1];
      }
    }
  } catch {
    // Fallback handled per item
  }

  return { npm, cargo };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 5000): Promise<Record<string, unknown> | null> {
  if (!isAllowedUpstreamUrl(url)) {
    throw new Error(`Blocked upstream URL outside allowlist: ${url}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Quizzedlet-SelfUpdater/2.6.0 (https://quizzedlet.app)',
        Accept: 'application/json',
      },
    });
    if (!resp.ok) return null;
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface ScanDefinition {
  id: string;
  name: string;
  category: TrackedDependencyResult['category'];
  ecosystem: TrackedDependencyResult['ecosystem'];
  currentVersion: string;
  registryUrl: string;
  sourceLabel: string;
  sourceUrl: string;
  apiCompatibilityNote: string;
  parseLatest: (json: Record<string, unknown>) => {
    latestVersion: string | null;
    publishedAt: string | null;
    releaseNotes: string;
  };
}

function sanitizeReleaseNotes(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

async function runThirdPartyUpdateScan(): Promise<UpdateScanReport> {
  const pinned = await readPinnedVersions();

  const definitions: ScanDefinition[] = [
    {
      id: 'ollama',
      name: 'Ollama Local Daemon & API',
      category: 'AI Runtime',
      ecosystem: 'github',
      currentVersion: '0.40.18',
      registryUrl: 'https://api.github.com/repos/ollama/ollama/releases/latest',
      sourceLabel: 'GitHub Releases (ollama/ollama)',
      sourceUrl: 'https://github.com/ollama/ollama/releases/latest',
      apiCompatibilityNote: 'Verifies /api/tags, /api/pull NDJSON streaming, /api/generate keep_alive: 0 VRAM flush, and Gemma 4 JSON Schema format support.',
      parseLatest: (json) => ({
        latestVersion: typeof json.tag_name === 'string' ? json.tag_name.replace(/^v/, '') : null,
        publishedAt: typeof json.published_at === 'string' ? json.published_at : null,
        releaseNotes:
          typeof json.body === 'string' && sanitizeReleaseNotes(json.body).length > 0
            ? sanitizeReleaseNotes(json.body)
            : 'Latest Ollama runtime release for Windows, macOS, and Linux.',
      }),
    },
    {
      id: 'google-genai',
      name: '@google/genai (Gemini 4 SDK)',
      category: 'AI SDK & API',
      ecosystem: 'npm',
      currentVersion: pinned.npm['@google/genai'] ?? '3.8.0',
      registryUrl: 'https://registry.npmjs.org/@google/genai/latest',
      sourceLabel: 'npm Registry (@google/genai)',
      sourceUrl: 'https://www.npmjs.com/package/@google/genai',
      apiCompatibilityNote: 'Supports gemini-4-hydrogen, gemini-4-neon, ThinkingLevel.XHIGH, responseSchema Type enums, and gemini-decision-1.',
      parseLatest: (json) => ({
        latestVersion: typeof json.version === 'string' ? json.version : null,
        publishedAt: null,
        releaseNotes:
          typeof json.description === 'string'
            ? json.description
            : 'Official Google GenAI TypeScript SDK for Gemini 4 models.',
      }),
    },
    {
      id: 'tauri-core',
      name: 'Tauri v2 Core (EXE & APK)',
      category: 'Desktop & Mobile Shell',
      ecosystem: 'crates',
      currentVersion: pinned.cargo['tauri'] === '2' ? '2.0.0' : (pinned.cargo['tauri'] ?? '2.0.0'),
      registryUrl: 'https://crates.io/api/v1/crates/tauri',
      sourceLabel: 'crates.io (tauri)',
      sourceUrl: 'https://crates.io/crates/tauri',
      apiCompatibilityNote: 'Broad v2 semver range compiles on Rust 1.77+ through newest toolchains for Windows NSIS/MSI and Android APK.',
      parseLatest: (json) => {
        const crate = (json.crate ?? {}) as Record<string, unknown>;
        return {
          latestVersion:
            typeof crate.max_stable_version === 'string'
              ? crate.max_stable_version
              : typeof crate.newest_version === 'string'
                ? crate.newest_version
                : null,
          publishedAt: typeof crate.updated_at === 'string' ? crate.updated_at : null,
          releaseNotes:
            typeof crate.description === 'string'
              ? crate.description
              : 'Cross-platform Rust desktop & mobile application framework.',
        };
      },
    },
    {
      id: 'tauri-updater',
      name: 'tauri-plugin-updater',
      category: 'Desktop & Mobile Shell',
      ecosystem: 'crates',
      currentVersion:
        pinned.cargo['tauri-plugin-updater'] === '2'
          ? '2.0.0'
          : (pinned.cargo['tauri-plugin-updater'] ?? '2.0.0'),
      registryUrl: 'https://crates.io/api/v1/crates/tauri-plugin-updater',
      sourceLabel: 'crates.io (tauri-plugin-updater)',
      sourceUrl: 'https://crates.io/crates/tauri-plugin-updater',
      apiCompatibilityNote: 'Handles signed Ed25519 self-update delta verification for Windows EXE installs.',
      parseLatest: (json) => {
        const crate = (json.crate ?? {}) as Record<string, unknown>;
        return {
          latestVersion:
            typeof crate.max_stable_version === 'string'
              ? crate.max_stable_version
              : typeof crate.newest_version === 'string'
                ? crate.newest_version
                : null,
          publishedAt: typeof crate.updated_at === 'string' ? crate.updated_at : null,
          releaseNotes: 'Signed in-app auto-updater plugin for Tauri v2 desktop targets.',
        };
      },
    },
    {
      id: 'reqwest',
      name: 'reqwest (rustls-tls HTTP)',
      category: 'Desktop & Mobile Shell',
      ecosystem: 'crates',
      currentVersion: pinned.cargo['reqwest'] ?? '0.12.0',
      registryUrl: 'https://crates.io/api/v1/crates/reqwest',
      sourceLabel: 'crates.io (reqwest)',
      sourceUrl: 'https://crates.io/crates/reqwest',
      apiCompatibilityNote: 'Pinned to mainstream 0.12 (rustls-tls) for Rust 1.77+ & Android NDK compatibility; note 0.13 renamed rustls-tls to rustls.',
      parseLatest: (json) => {
        const crate = (json.crate ?? {}) as Record<string, unknown>;
        return {
          latestVersion:
            typeof crate.max_stable_version === 'string' ? crate.max_stable_version : null,
          publishedAt: typeof crate.updated_at === 'string' ? crate.updated_at : null,
          releaseNotes: 'Async Rust HTTP client used for Ollama probing, pull streaming, and registry scans.',
        };
      },
    },
    {
      id: 'react',
      name: 'React Runtime',
      category: 'Frontend Runtime',
      ecosystem: 'npm',
      currentVersion: pinned.npm['react'] ?? '19.0.1',
      registryUrl: 'https://registry.npmjs.org/react/latest',
      sourceLabel: 'npm Registry (react)',
      sourceUrl: 'https://www.npmjs.com/package/react',
      apiCompatibilityNote: 'React 19 concurrent rendering and compiler-ready component architecture.',
      parseLatest: (json) => ({
        latestVersion: typeof json.version === 'string' ? json.version : null,
        publishedAt: null,
        releaseNotes: 'React UI library powering Web, Windows WebView2, and Android WebView shells.',
      }),
    },
    {
      id: 'vite',
      name: 'Vite Bundler',
      category: 'Frontend Runtime',
      ecosystem: 'npm',
      currentVersion: pinned.npm['vite'] ?? '8.3.0',
      registryUrl: 'https://registry.npmjs.org/vite/latest',
      sourceLabel: 'npm Registry (vite)',
      sourceUrl: 'https://www.npmjs.com/package/vite',
      apiCompatibilityNote: 'Vite 8 Rolldown production bundle pipeline feeding Tauri frontendDist.',
      parseLatest: (json) => ({
        latestVersion: typeof json.version === 'string' ? json.version : null,
        publishedAt: null,
        releaseNotes: 'Next-generation frontend build tool with fast production bundling.',
      }),
    },
    {
      id: 'tailwindcss',
      name: 'Tailwind CSS v4',
      category: 'Frontend Runtime',
      ecosystem: 'npm',
      currentVersion: pinned.npm['tailwindcss'] ?? '4.3.3',
      registryUrl: 'https://registry.npmjs.org/tailwindcss/latest',
      sourceLabel: 'npm Registry (tailwindcss)',
      sourceUrl: 'https://www.npmjs.com/package/tailwindcss',
      apiCompatibilityNote: 'CSS-first @import "tailwindcss" engine with @custom-variant dark support.',
      parseLatest: (json) => ({
        latestVersion: typeof json.version === 'string' ? json.version : null,
        publishedAt: null,
        releaseNotes: 'Utility-first CSS framework v4.',
      }),
    },
  ];

  const items: TrackedDependencyResult[] = await Promise.all(
    definitions.map(async (def) => {
      const json = await fetchJsonWithTimeout(def.registryUrl, 5000);
      if (!json) {
        return {
          id: def.id,
          name: def.name,
          category: def.category,
          ecosystem: def.ecosystem,
          currentVersion: def.currentVersion,
          latestVersion: null,
          severity: 'unknown',
          sourceLabel: def.sourceLabel,
          sourceUrl: def.sourceUrl,
          reachable: false,
          publishedAt: null,
          releaseNotes: 'Upstream registry temporarily unreachable or rate-limited. Retry scan when connected.',
          apiCompatibilityNote: def.apiCompatibilityNote,
          suggestedAction: 'Retry upstream check or continue on pinned Dec 2026 baseline.',
        };
      }

      const parsed = def.parseLatest(json);
      const severity = classifyUpdateSeverity(def.currentVersion, parsed.latestVersion);
      let suggestedAction = 'No action required — aligned with latest upstream.';
      if (severity === 'patch') {
        suggestedAction = `Safe patch upgrade to ${parsed.latestVersion}; update manifest and run unit tests.`;
      } else if (severity === 'minor') {
        suggestedAction = `Minor release ${parsed.latestVersion} available; review changelog and bump version.`;
      } else if (severity === 'major') {
        suggestedAction = `Major release ${parsed.latestVersion} detected; generate AI migration plan before upgrading.`;
      }

      return {
        id: def.id,
        name: def.name,
        category: def.category,
        ecosystem: def.ecosystem,
        currentVersion: def.currentVersion,
        latestVersion: parsed.latestVersion,
        severity,
        sourceLabel: def.sourceLabel,
        sourceUrl: def.sourceUrl,
        reachable: true,
        publishedAt: parsed.publishedAt,
        releaseNotes: parsed.releaseNotes,
        apiCompatibilityNote: def.apiCompatibilityNote,
        suggestedAction,
      };
    })
  );

  const updatesAvailable = items.filter(
    (i) => i.severity === 'patch' || i.severity === 'minor' || i.severity === 'major'
  ).length;
  const majorMigrations = items.filter((i) => i.severity === 'major').length;
  const reachableSources = items.filter((i) => i.reachable).length;

  return {
    scannedAt: new Date().toISOString(),
    standardsEpoch: 'December 2026',
    totalTracked: items.length,
    updatesAvailable,
    majorMigrations,
    reachableSources,
    items,
  };
}

const BUILD_ARTIFACT_MANIFEST: Array<{
  id: string;
  path: string;
  target: BuildArtifactFile['target'];
  language: string;
  description: string;
}> = [
  {
    id: 'tauri-conf',
    path: 'src-tauri/tauri.conf.json',
    target: 'shared',
    language: 'json',
    description: 'Tauri v2 bundler config for Windows NSIS/MSI (.exe), Android minSdkVersion 24 (.apk), and signed updater.',
  },
  {
    id: 'cargo-toml',
    path: 'src-tauri/Cargo.toml',
    target: 'shared',
    language: 'toml',
    description: 'Mainstream Rust 1.77+ / Edition 2021 manifest using reqwest 0.12 rustls-tls for Windows & Android builds.',
  },
  {
    id: 'build-rs',
    path: 'src-tauri/build.rs',
    target: 'shared',
    language: 'rust',
    description: 'Required Tauri v2 Cargo build script that populates OUT_DIR and compiles Windows icon resources.',
  },
  {
    id: 'main-rs',
    path: 'src-tauri/src/main.rs',
    target: 'windows-exe',
    language: 'rust',
    description: 'Windows release entrypoint suppressing console windows via windows_subsystem attribute.',
  },
  {
    id: 'ollama-rs',
    path: 'src-tauri/src/ollama.rs',
    target: 'windows-exe',
    language: 'rust',
    description: 'Cross-platform Ollama orchestrator with Win32 CREATE_NO_WINDOW & taskkill cfg gates plus async VRAM flush.',
  },
  {
    id: 'updater-rs',
    path: 'src-tauri/src/updater.rs',
    target: 'shared',
    language: 'rust',
    description: 'Native Rust registry scanner checking Ollama GitHub, npm @google/genai, and crates.io Tauri releases.',
  },
  {
    id: 'lib-rs',
    path: 'src-tauri/src/lib.rs',
    target: 'android-apk',
    language: 'rust',
    description: 'Unified Tauri v2 desktop + #[tauri::mobile_entry_point] Android runtime entry point.',
  },
  {
    id: 'capabilities',
    path: 'src-tauri/capabilities/default.json',
    target: 'shared',
    language: 'json',
    description: 'Tauri v2 least-privilege HTTP and process capabilities for localhost Ollama and update registries.',
  },
  {
    id: 'script-exe',
    path: 'scripts/build-exe.ps1',
    target: 'windows-exe',
    language: 'powershell',
    description: 'Windows PowerShell script to build NSIS .exe and .msi installers locally.',
  },
  {
    id: 'script-apk',
    path: 'scripts/build-apk.sh',
    target: 'android-apk',
    language: 'bash',
    description: 'Android shell script to initialize Tauri Android Gradle project and build universal release .apk.',
  },
  {
    id: 'gh-workflow',
    path: '.github/workflows/build-release.yml',
    target: 'ci-cd',
    language: 'yaml',
    description: 'Automated GitHub Actions CI/CD matrix that compiles Windows .exe and Android .apk on every git tag.',
  },
];

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'Quizzedlet',
      version: '2.6.0',
      standards: 'Mainstream Compatible + Dec 2026 Ready',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
    });
  });

  // Cloud Gemini 4 study deck batch generator (supports chunked multi-batch runs up to 100 cards + 100 quiz questions)
  app.post('/api/study/generate', async (req, res) => {
    try {
      const {
        title,
        notes,
        workload = 'workhorse',
        cardCount = 10,
        quizCount = 10,
        includeConcepts = true,
        batchIndex = 0,
        totalBatches = 1,
        avoidPrompts = [],
        existingCoverage,
        quizConfig,
      } = req.body as {
        title?: string;
        notes?: string;
        workload?: 'workhorse' | 'reasoning';
        cardCount?: number;
        quizCount?: number;
        includeConcepts?: boolean;
        batchIndex?: number;
        totalBatches?: number;
        avoidPrompts?: string[];
        existingCoverage?: {
          coveredTopics?: string[];
          existingFlashcardPrompts?: string[];
          existingQuizPrompts?: string[];
          existingSourceFiles?: string[];
          existingCardCount?: number;
          existingQuizCount?: number;
        };
        quizConfig?: Partial<QuizGenerationConfig>;
      };

      if (!title || typeof title !== 'string' || !title.trim()) {
        res.status(400).json({ error: 'A valid deck title is required.' });
        return;
      }
      if (!notes || typeof notes !== 'string' || notes.trim().length < 40) {
        res.status(400).json({ error: 'Provide at least 40 characters of study notes or uploaded document text.' });
        return;
      }
      if (notes.length > 250000) {
        res.status(400).json({ error: 'Source text exceeds the 250,000-character limit.' });
        return;
      }

      const safeCards = Math.min(25, Math.max(0, Math.floor(Number(cardCount) || 0)));
      const safeQuiz = Math.min(25, Math.max(0, Math.floor(Number(quizCount) || 0)));
      if (safeCards + safeQuiz < 1) {
        res.status(400).json({ error: 'Each generation batch must request at least 1 flashcard or quiz item.' });
        return;
      }

      const safeAvoid = Array.isArray(avoidPrompts)
        ? avoidPrompts.filter((p): p is string => typeof p === 'string').slice(-120)
        : [];

      const ai = createGeminiClient();
      const thinkingLevel = workload === 'reasoning' ? ThinkingLevel.HIGH : ThinkingLevel.LOW;

      const batchInstruction =
        totalBatches > 1
          ? `This is batch ${Number(batchIndex) + 1} of ${Number(totalBatches)}. Cover distinct sections and details from the source material that have NOT been covered yet.`
          : '';

      const coverageBlocks: string[] = [];
      if (existingCoverage) {
        const topics = Array.isArray(existingCoverage.coveredTopics)
          ? existingCoverage.coveredTopics.filter((t): t is string => typeof t === 'string').slice(0, 30)
          : [];
        const priorFiles = Array.isArray(existingCoverage.existingSourceFiles)
          ? existingCoverage.existingSourceFiles.filter((f): f is string => typeof f === 'string').slice(0, 20)
          : [];
        coverageBlocks.push(
          `\nEXPANSION MODE — NON-REDUNDANT BREADTH & DEPTH ANALYSIS:`,
          `You are expanding an existing deck that already contains ${existingCoverage.existingCardCount ?? 0} flashcards and ${existingCoverage.existingQuizCount ?? 0} quiz questions.`,
          priorFiles.length > 0 ? `Already ingested source files: ${priorFiles.join(', ')}.` : '',
          topics.length > 0 ? `Already covered topics/concepts:\n- ${topics.join('\n- ')}` : '',
          `Carefully analyze what is ALREADY covered above versus the newly provided material below. Generate ONLY fresh, non-redundant questions that expand both BREADTH (new topics, definitions, mechanisms not yet covered) and DEPTH (edge cases, trade-offs, multi-step reasoning, and synthesis linking new material with prior concepts). Do NOT repeat or trivially reword existing questions.`
        );
      }
      const expansionInstruction = coverageBlocks.filter(Boolean).join('\n');

      const avoidInstruction =
        safeAvoid.length > 0
          ? `\nDo NOT repeat or closely paraphrase any of these already-existing or already-generated prompts:\n- ${safeAvoid.join('\n- ')}`
          : '';

      const conceptInstruction = includeConcepts
        ? existingCoverage
          ? 'Also generate 2-5 NEW prerequisite concept nodes (and directed edges) for newly introduced topics not already in the existing concept list.'
          : 'Also generate 4-6 prerequisite concept graph nodes with directed edges.'
        : 'Return empty arrays for concepts and edges (already generated in batch 1), and assign conceptId as "c1".';

      const quizTypeInstruction = buildQuizTypePromptInstructions(safeQuiz, quizConfig);

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Create study material for "${title.trim()}". ${batchInstruction}${expansionInstruction}
CRITICAL COUNT REQUIREMENT: Generate EXACTLY ${safeCards} unique, concise, high-retention flashcards (count from 1 to ${safeCards} — never return fewer) and EXACTLY ${safeQuiz} unique quiz questions (count from 1 to ${safeQuiz} — never return fewer).
Quiz Requirements: ${quizTypeInstruction}
${conceptInstruction}
Whenever the source material includes "=== Source File: <fileName> [fileId: <id>] ===" headers or "--- Page N ---" / "--- Slide N ---" markers, populate each flashcard and quiz item's "source" object with the exact fileId, fileName, integer pageOrSlideNumber (when present), and concise sectionLabel.${avoidInstruction}

Source Material:
${notes.trim()}`,
        config: {
          systemInstruction:
            'You are Quizzedlet, an academic study-deck synthesizer. Return strictly structured JSON matching the schema. Ground every card, quiz question, and concept solely in the provided notes, strictly follow the requested quiz question types and MCQ option counts, avoid any redundancy with already-covered topics/questions, and cite exact source fileId, fileName, and page/slide number whenever source headers appear.',
          thinkingConfig: { thinkingLevel },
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
            required: ['subject', 'sourceSummary', 'concepts', 'edges', 'flashcards', 'quiz'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({
        modelUsed: `gemini-4-hydrogen (${workload === 'reasoning' ? 'HIGH' : 'LOW'} thinking)`,
        deck: parsed,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate study deck.';
      res.status(500).json({ error: message });
    }
  });

  // Cloud Gemini 4 free-response rubric grader
  app.post('/api/study/grade', async (req, res) => {
    try {
      const { prompt, rubric, answer } = req.body as {
        prompt?: string;
        rubric?: string;
        answer?: string;
      };

      if (!prompt || !rubric || !answer || answer.trim().length < 3) {
        res.status(400).json({ error: 'Question prompt, rubric, and student answer are required.' });
        return;
      }

      const ai = createGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Question: ${prompt}\nExpected Rubric: ${rubric}\nStudent Answer: ${answer.trim()}`,
        config: {
          systemInstruction:
            'Grade the student answer fairly against the expected rubric. Return a score from 0 to 100, concise constructive feedback, and any missing key concepts.',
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

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({
        modelUsed: 'gemini-4-hydrogen',
        ...parsed,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to grade response.';
      res.status(500).json({ error: message });
    }
  });

  // Live 3rd-party codebase, SDK, and API self-update scanner
  app.post('/api/updates/scan', async (_req, res) => {
    try {
      const report = await runThirdPartyUpdateScan();
      res.json(report);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Update scan failed.';
      res.status(500).json({ error: message });
    }
  });

  // AI-assisted migration plan generator for flagged 3rd-party updates
  app.post('/api/updates/migration-plan', async (req, res) => {
    try {
      const { items } = req.body as { items?: TrackedDependencyResult[] };
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Provide at least one scanned dependency item.' });
        return;
      }

      const compactList = items.slice(0, 12).map((i) => ({
        name: i.name,
        ecosystem: i.ecosystem,
        current: i.currentVersion,
        latest: i.latestVersion ?? 'unreachable',
        severity: i.severity,
        apiNote: i.apiCompatibilityNote,
      }));

      const ai = createGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Analyze these scanned 3rd-party dependencies and APIs for Quizzedlet (a December 2026 Tauri v2 Windows EXE + Android APK study app using Gemini 4 and Zero-Touch Ollama) and produce an actionable self-update migration plan:\n${JSON.stringify(compactList, null, 2)}`,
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

      const plan: MigrationPlanResponse = {
        generatedAt: new Date().toISOString(),
        modelUsed: 'gemini-4-hydrogen',
        summary: parsed.summary ?? 'Migration analysis complete.',
        steps: Array.isArray(parsed.steps) ? parsed.steps : [],
        updatedManifestSnippet: parsed.updatedManifestSnippet ?? '',
      };

      res.json(plan);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to generate migration plan.';
      res.status(500).json({ error: message });
    }
  });

  // Read live workspace Tauri v2 EXE & APK config/script files safely
  app.get('/api/build-artifacts', async (_req, res) => {
    try {
      const files: BuildArtifactFile[] = await Promise.all(
        BUILD_ARTIFACT_MANIFEST.map(async (entry) => {
          let content = '';
          try {
            content = await safeReadWorkspaceFile(entry.path);
          } catch {
            content = '// File not found in workspace.';
          }
          return {
            ...entry,
            content,
          };
        })
      );
      res.json({
        appVersion: '2.6.0',
        tauriVersion: '2.9',
        files,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load build artifacts.';
      res.status(500).json({ error: message });
    }
  });

  // Serve Vite middleware in dev or static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Quizzedlet server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
