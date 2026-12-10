import type { InstalledOllamaModel } from '../types/quizzedlet.ts';

export interface SelectableModelOption {
  value: string;
  label: string;
  installed: boolean;
  sizeLabel?: string;
}

export interface ModelResolutionResult {
  resolvedModel: string;
  fellBack: boolean;
  reason?: string;
}

export const KNOWN_WORKHORSE_MODELS: Array<{ value: string; label: string }> = [
  { value: 'gemma4:e4b', label: 'gemma4:e4b (Recommended Default)' },
  { value: 'gemma4:e2b', label: 'gemma4:e2b (Low VRAM / Laptop)' },
  { value: 'gemma3:4b', label: 'gemma3:4b (Gemma 3 Fast)' },
  { value: 'gemma3:12b', label: 'gemma3:12b (Gemma 3 Balanced)' },
  { value: 'gemma4:12b', label: 'gemma4:12b (12 GB VRAM)' },
];

export const KNOWN_REASONING_MODELS: Array<{ value: string; label: string }> = [
  { value: 'gemma4:12b', label: 'gemma4:12b (12 GB VRAM)' },
  { value: 'gemma4:e4b', label: 'gemma4:e4b (Fast / 4–8 GB VRAM)' },
  { value: 'gemma4:27b', label: 'gemma4:27b (24 GB VRAM)' },
  { value: 'gemma3:12b', label: 'gemma3:12b (Gemma 3 12B)' },
  { value: 'gemma3:4b', label: 'gemma3:4b (Gemma 3 4B Fallback)' },
];

const FALLBACK_PRIORITY = [
  'gemma4:e4b',
  'gemma4:12b',
  'gemma3:12b',
  'gemma3:4b',
  'gemma4:e2b',
  'gemma4:27b',
  'gemma3:270m',
];

export function formatBytesHuman(bytes?: number): string | undefined {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return undefined;
  }
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return `${gb.toFixed(1)} GB`;
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${Math.round(mb)} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

export function normalizeInstalledModels(
  rawModels: Array<{ name: string; size?: number; sizeBytes?: number }>
): InstalledOllamaModel[] {
  const seen = new Set<string>();
  const out: InstalledOllamaModel[] = [];

  for (const m of rawModels) {
    const name = (m.name ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const sizeBytes = typeof m.sizeBytes === 'number' ? m.sizeBytes : m.size;
    out.push({
      name,
      sizeBytes,
      sizeLabel: formatBytesHuman(sizeBytes),
    });
  }
  return out;
}

/**
 * Matches an installed Ollama tag (e.g. "gemma4:e4b" or "gemma4:e4b-q4_K_M" or "gemma4:latest")
 * against a requested target tag.
 */
export function matchesModelTag(installedName: string, targetTag: string): boolean {
  const inst = installedName.trim().toLowerCase();
  const target = targetTag.trim().toLowerCase();
  if (!inst || !target) return false;
  if (inst === target) return true;
  if (!target.includes(':') && inst === `${target}:latest`) return true;
  if (inst.startsWith(`${target}-`)) return true;
  return false;
}

export function findInstalledModel(
  installed: InstalledOllamaModel[],
  targetTag: string
): InstalledOllamaModel | null {
  return installed.find((m) => matchesModelTag(m.name, targetTag)) ?? null;
}

export function hasAnyGemmaModel(installed: InstalledOllamaModel[]): boolean {
  return installed.some((m) => {
    const lower = m.name.toLowerCase();
    return lower.startsWith('gemma4') || lower.startsWith('gemma3');
  });
}

/**
 * Resolves the best installed local Ollama model to avoid HTTP 404 errors when a
 * configured reasoning model (e.g. gemma4:12b) is not downloaded locally.
 */
export function resolveAvailableLocalModel(
  requestedModel: string,
  installed: InstalledOllamaModel[]
): ModelResolutionResult {
  if (installed.length === 0) {
    return {
      resolvedModel: requestedModel,
      fellBack: false,
    };
  }

  const exact = findInstalledModel(installed, requestedModel);
  if (exact) {
    return {
      resolvedModel: exact.name,
      fellBack: false,
    };
  }

  for (const preferred of FALLBACK_PRIORITY) {
    const match = findInstalledModel(installed, preferred);
    if (match) {
      return {
        resolvedModel: match.name,
        fellBack: true,
        reason: `Configured model "${requestedModel}" is not downloaded locally; automatically using installed "${match.name}" to avoid HTTP 404.`,
      };
    }
  }

  const first = installed[0];
  return {
    resolvedModel: first.name,
    fellBack: true,
    reason: `Configured model "${requestedModel}" is not downloaded locally; automatically using installed "${first.name}".`,
  };
}

/**
 * Builds dropdown options for Workhorse or Reasoning model selectors, combining curated
 * Gemma 4 / Gemma 3 presets with any dynamically detected installed tags from /api/tags.
 */
export function buildSelectableModelOptions(
  installed: InstalledOllamaModel[],
  role: 'workhorse' | 'reasoning'
): SelectableModelOption[] {
  const baseList = role === 'workhorse' ? KNOWN_WORKHORSE_MODELS : KNOWN_REASONING_MODELS;
  const seen = new Set<string>();
  const options: SelectableModelOption[] = [];

  for (const item of baseList) {
    seen.add(item.value.toLowerCase());
    const found = findInstalledModel(installed, item.value);
    options.push({
      value: item.value,
      label: found
        ? `${item.value} — Installed${found.sizeLabel ? ` (${found.sizeLabel})` : ''}`
        : item.label,
      installed: Boolean(found),
      sizeLabel: found?.sizeLabel,
    });
  }

  for (const inst of installed) {
    if (!seen.has(inst.name.toLowerCase())) {
      seen.add(inst.name.toLowerCase());
      options.push({
        value: inst.name,
        label: `${inst.name} — Installed${inst.sizeLabel ? ` (${inst.sizeLabel})` : ''}`,
        installed: true,
        sizeLabel: inst.sizeLabel,
      });
    }
  }

  return options;
}
