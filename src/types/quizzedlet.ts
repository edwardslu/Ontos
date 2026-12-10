export type ActiveView = 'study' | 'backends' | 'updater' | 'spec' | 'builds';

export type BackendProvider = 'cloud' | 'local';

export type WorkloadMode = 'workhorse' | 'reasoning';

export type MasteryRating = 'again' | 'hard' | 'good' | 'easy';

export interface SourceCitation {
  fileId: string;
  fileName: string;
  pageOrSlideNumber?: number;
  sectionLabel?: string;
  unitType?: 'page' | 'slide' | 'section';
}

export interface DeckSourceFileRef {
  fileId: string;
  fileName: string;
  relativePath?: string;
  format: 'PDF' | 'PPTX' | 'DOCX' | 'TEXT';
  mimeType: string;
  unitLabel: string;
  unitCount: number;
  savedPath?: string;
  fallbackExcerpt?: string;
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  conceptId: string;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  lastReviewedAt?: string;
  source?: SourceCitation;
}

export type SelectableQuizType =
  | 'mcq'
  | 'true-false'
  | 'short-answer'
  | 'long-answer'
  | 'matching'
  | 'fill-blank';

export type QuizQuestionType = SelectableQuizType | 'free-response';

export interface QuizMatchingPair {
  prompt: string;
  match: string;
}

export interface QuizGenerationConfig {
  types: SelectableQuizType[];
  mcqOptionCount: number;
}

export interface QuizQuestion {
  id: string;
  type: QuizQuestionType;
  prompt: string;
  options?: string[];
  correctIndex?: number;
  correctBoolean?: boolean;
  matchingPairs?: QuizMatchingPair[];
  acceptedAnswers?: string[];
  rubric?: string;
  explanation: string;
  conceptId: string;
  source?: SourceCitation;
  starred?: boolean;
}

export interface ConceptNode {
  id: string;
  label: string;
  summary: string;
  tier: number;
  x: number;
  y: number;
}

export interface ConceptEdge {
  from: string;
  to: string;
  relation: string;
}

export interface StudyFolder {
  id: string;
  name: string;
  code?: string;
  createdAt: string;
}

export interface StudyDeck {
  id: string;
  title: string;
  subject: string;
  updatedAt: string;
  sourceSummary: string;
  generatedBy: string;
  folderId?: string | null;
  parentDeckId?: string | null;
  sourceFiles?: DeckSourceFileRef[];
  flashcards: Flashcard[];
  quiz: QuizQuestion[];
  concepts: ConceptNode[];
  edges: ConceptEdge[];
}

export interface BackendSettings {
  provider: BackendProvider;
  workload: WorkloadMode;
  cloudWorkhorseModel: string;
  cloudReasoningModel: string;
  localEndpoint: string;
  localWorkhorseModel: string;
  localReasoningModel: string;
  keepOllamaRunningOnExit: boolean;
  localBatchSize: number;
  androidInferenceMode: 'lan-ollama' | 'litert-gemma4' | 'cloud-fallback';
  autoScanUpdates: boolean;
  scanIntervalHours: number;
}

export type OllamaConnectionStatus =
  | 'idle'
  | 'probing'
  | 'ready'
  | 'pulling'
  | 'warming'
  | 'stopped'
  | 'unreachable';

export interface InstalledOllamaModel {
  name: string;
  sizeBytes?: number;
  sizeLabel?: string;
}

export interface OllamaRuntimeState {
  status: OllamaConnectionStatus;
  managedByApp: boolean;
  installedModels: string[];
  installedModelDetails?: InstalledOllamaModel[];
  activeModel: string;
  pullProgressPct: number;
  pullTransferDetail?: string;
  statusDetail: string;
  lastCheckedAt?: string;
}

export type UpdateSeverity = 'current' | 'patch' | 'minor' | 'major' | 'unknown';

export type DependencyEcosystem = 'npm' | 'crates' | 'github' | 'api-standard';

export interface TrackedDependencyResult {
  id: string;
  name: string;
  category: 'AI Runtime' | 'AI SDK & API' | 'Desktop & Mobile Shell' | 'Frontend Runtime';
  ecosystem: DependencyEcosystem;
  currentVersion: string;
  latestVersion: string | null;
  severity: UpdateSeverity;
  sourceLabel: string;
  sourceUrl: string;
  reachable: boolean;
  publishedAt: string | null;
  releaseNotes: string;
  apiCompatibilityNote: string;
  suggestedAction: string;
}

export interface UpdateScanReport {
  scannedAt: string;
  standardsEpoch: string;
  totalTracked: number;
  updatesAvailable: number;
  majorMigrations: number;
  reachableSources: number;
  items: TrackedDependencyResult[];
}

export interface MigrationPlanResponse {
  generatedAt: string;
  modelUsed: string;
  summary: string;
  steps: Array<{
    component: string;
    priority: 'high' | 'medium' | 'low';
    action: string;
    breakingChanges: string;
  }>;
  updatedManifestSnippet: string;
}

export interface BuildArtifactFile {
  id: string;
  path: string;
  target: 'windows-exe' | 'android-apk' | 'shared' | 'ci-cd';
  language: string;
  description: string;
  content: string;
}
