import type { UpdateSeverity } from '../types/quizzedlet.ts';

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

export const ALLOWED_UPSTREAM_HOSTS = new Set<string>([
  'registry.npmjs.org',
  'crates.io',
  'api.github.com',
]);

/**
 * Parses loose version strings like "^3.8.0", "v0.14.2", "tauri-v2.9.1", "2.1.0-rc.1"
 * into comparable major.minor.patch tuples.
 */
export function parseSemver(input: string | null | undefined): ParsedSemver | null {
  if (!input) return null;
  const match = input.match(/(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: match[3] ? Number.parseInt(match[3], 10) : 0,
    prerelease: match[4] ?? null,
  };
}

/**
 * Compares two semver strings: returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareSemver(a: string, b: string): number | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  if (pa.prerelease && !pb.prerelease) return -1;
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && pb.prerelease) {
    return pa.prerelease.localeCompare(pb.prerelease);
  }
  return 0;
}

/**
 * Classifies how far behind a pinned version is relative to latest upstream.
 */
export function classifyUpdateSeverity(current: string, latest: string | null): UpdateSeverity {
  if (!latest) return 'unknown';
  const cur = parseSemver(current);
  const lat = parseSemver(latest);
  if (!cur || !lat) return 'unknown';

  const cmp = compareSemver(current, latest);
  if (cmp === null) return 'unknown';
  if (cmp >= 0) return 'current';

  if (lat.major > cur.major) return 'major';
  if (lat.minor > cur.minor) return 'minor';
  return 'patch';
}

/**
 * Strictly validates an external upstream registry URL against an explicit HTTPS allowlist
 * to prevent SSRF or loopback/private network access.
 */
export function isAllowedUpstreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.')
    ) {
      return false;
    }
    return ALLOWED_UPSTREAM_HOSTS.has(host);
  } catch {
    return false;
  }
}
