import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyUpdateSeverity,
  compareSemver,
  isAllowedUpstreamUrl,
  parseSemver,
} from './semverCompare.ts';

test('parseSemver extracts clean semver from caret, tagged, and 2-part Cargo versions', () => {
  assert.deepEqual(parseSemver('^3.8.0'), { major: 3, minor: 8, patch: 0, prerelease: null });
  assert.deepEqual(parseSemver('tauri-v2.9.4'), { major: 2, minor: 9, patch: 4, prerelease: null });
  assert.deepEqual(parseSemver('2.9'), { major: 2, minor: 9, patch: 0, prerelease: null });
  assert.deepEqual(parseSemver('0.12'), { major: 0, minor: 12, patch: 0, prerelease: null });
  assert.deepEqual(parseSemver('v0.14.2-rc.1'), { major: 0, minor: 14, patch: 2, prerelease: 'rc.1' });
  assert.equal(parseSemver('invalid'), null);
});

test('compareSemver and classifyUpdateSeverity distinguish current, patch, minor, and major', () => {
  assert.equal(compareSemver('2.4.0', '3.8.0'), -1);
  assert.equal(compareSemver('3.8.0', '3.8.0'), 0);
  assert.equal(compareSemver('3.8.1', '3.8.0'), 1);

  assert.equal(classifyUpdateSeverity('^2.4.0', '3.8.0'), 'major');
  assert.equal(classifyUpdateSeverity('0.12.0', '0.14.1'), 'minor');
  assert.equal(classifyUpdateSeverity('19.0.1', '19.0.4'), 'patch');
  assert.equal(classifyUpdateSeverity('8.3.0', '8.3.0'), 'current');
  assert.equal(classifyUpdateSeverity('1.0.0', null), 'unknown');
});

test('isAllowedUpstreamUrl permits allowlisted registries and blocks SSRF targets', () => {
  assert.equal(isAllowedUpstreamUrl('https://registry.npmjs.org/@google/genai/latest'), true);
  assert.equal(isAllowedUpstreamUrl('https://crates.io/api/v1/crates/tauri'), true);
  assert.equal(isAllowedUpstreamUrl('https://api.github.com/repos/ollama/ollama/releases/latest'), true);

  assert.equal(isAllowedUpstreamUrl('http://registry.npmjs.org/@google/genai/latest'), false);
  assert.equal(isAllowedUpstreamUrl('https://localhost:11434/api/tags'), false);
  assert.equal(isAllowedUpstreamUrl('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAllowedUpstreamUrl('https://evil.example.com/payload'), false);
});
