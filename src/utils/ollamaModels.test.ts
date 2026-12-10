import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSelectableModelOptions,
  findInstalledModel,
  formatBytesHuman,
  hasAnyGemmaModel,
  normalizeInstalledModels,
  resolveAvailableLocalModel,
} from './ollamaModels.ts';

test('formatBytesHuman formats GB and MB cleanly', () => {
  assert.equal(formatBytesHuman(5_261_334_937), '4.9 GB');
  assert.equal(formatBytesHuman(287_309_824), '274 MB');
  assert.equal(formatBytesHuman(undefined), undefined);
});

test('resolveAvailableLocalModel falls back from missing gemma4:12b to installed gemma4:e4b to prevent HTTP 404', () => {
  const installed = normalizeInstalledModels([
    { name: 'gemma3:270m', size: 287_309_824 },
    { name: 'gemma3:4b', size: 3_300_000_000 },
    { name: 'gemma4:e4b', size: 5_261_334_937 },
  ]);

  assert.equal(hasAnyGemmaModel(installed), true);
  assert.equal(findInstalledModel(installed, 'gemma4:e4b')?.sizeLabel, '4.9 GB');
  assert.equal(findInstalledModel(installed, 'gemma4:12b'), null);

  const resolution = resolveAvailableLocalModel('gemma4:12b', installed);
  assert.equal(resolution.resolvedModel, 'gemma4:e4b');
  assert.equal(resolution.fellBack, true);
  assert.match(resolution.reason ?? '', /HTTP 404/);

  // When requested model IS installed, no fallback occurs
  const exact = resolveAvailableLocalModel('gemma4:e4b', installed);
  assert.equal(exact.resolvedModel, 'gemma4:e4b');
  assert.equal(exact.fellBack, false);
});

test('buildSelectableModelOptions allows gemma4:e4b and gemma3:4b in reasoning dropdown and appends dynamic tags', () => {
  const installed = normalizeInstalledModels([
    { name: 'gemma4:e4b', size: 5_261_334_937 },
    { name: 'gemma3:270m', size: 287_309_824 },
  ]);

  const reasoningOpts = buildSelectableModelOptions(installed, 'reasoning');
  const values = reasoningOpts.map((o) => o.value);
  assert.ok(values.includes('gemma4:e4b'));
  assert.ok(values.includes('gemma3:4b'));
  assert.ok(values.includes('gemma3:270m'));

  const e4bOpt = reasoningOpts.find((o) => o.value === 'gemma4:e4b');
  assert.equal(e4bOpt?.installed, true);
  assert.equal(e4bOpt?.sizeLabel, '4.9 GB');
});
