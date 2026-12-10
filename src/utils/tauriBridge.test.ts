import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isTauriRuntime,
  tauriListen,
  tauriOllamaProxy,
  tauriScanThirdPartyRegistries,
  tauriSpawnOllama,
} from './tauriBridge.ts';
import { isLoopbackEndpoint } from './ollamaClient.ts';

test('isTauriRuntime returns false when __TAURI_INTERNALS__ is absent', () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  try {
    (globalThis as Record<string, unknown>).window = {};
    assert.equal(isTauriRuntime(), false);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('isTauriRuntime returns true and invokes Rust commands when __TAURI_INTERNALS__ is present', async () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];

  try {
    (globalThis as Record<string, unknown>).window = {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          calls.push({ cmd, args });
          if (cmd === 'spawn_ollama') {
            return {
              status: 'ready',
              managedByUs: true,
              endpoint: 'http://127.0.0.1:11434',
              models: ['gemma4:e4b'],
            };
          }
          if (cmd === 'ollama_proxy_request') {
            return {
              status: 200,
              ok: true,
              body: JSON.stringify({ choices: [{ message: { content: '{}' } }] }),
            };
          }
          if (cmd === 'scan_third_party_registries') {
            return [
              {
                id: 'ollama',
                name: 'Ollama Local Daemon & API',
                category: 'AI Runtime',
                ecosystem: 'github',
                currentVersion: '0.40.18',
                latestVersion: '0.40.21',
                sourceLabel: 'GitHub Releases (ollama/ollama)',
                sourceUrl: 'https://github.com/ollama/ollama/releases/latest',
                reachable: true,
                publishedAt: '2026-12-08T00:00:00Z',
                releaseNotes: 'Gemma 4 improvements',
                apiCompatibilityNote: 'Verifies /api/tags and /api/generate.',
              },
            ];
          }
          return null;
        },
      },
    };

    assert.equal(isTauriRuntime(), true);

    const spawned = await tauriSpawnOllama('http://127.0.0.1:11434');
    assert.equal(spawned.managedByUs, true);
    assert.deepEqual(spawned.models, ['gemma4:e4b']);

    const proxied = await tauriOllamaProxy({
      endpoint: 'http://127.0.0.1:11434',
      path: '/v1/chat/completions',
      method: 'POST',
      body: { model: 'gemma4:e4b' },
    });
    assert.equal(proxied.ok, true);
    assert.equal(proxied.status, 200);

    const report = await tauriScanThirdPartyRegistries();
    assert.equal(report.totalTracked, 1);
    assert.equal(report.updatesAvailable, 1);
    assert.equal(report.items[0].severity, 'patch');

    assert.deepEqual(
      calls.map((c) => c.cmd),
      ['spawn_ollama', 'ollama_proxy_request', 'scan_third_party_registries']
    );
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('tauriListen subscribes to ollama-pull-progress and isLoopbackEndpoint distinguishes LAN hosts', async () => {
  assert.equal(isLoopbackEndpoint('http://localhost:11434'), true);
  assert.equal(isLoopbackEndpoint('http://127.0.0.1:11434'), true);
  assert.equal(isLoopbackEndpoint('http://192.168.1.42:11434'), false);

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const received: string[] = [];
  const callbacks: Array<(ev: { payload: string }) => void> = [];
  let unlistened = false;

  try {
    (globalThis as Record<string, unknown>).window = {
      __TAURI_INTERNALS__: {
        transformCallback: (cb: (ev: { payload: string }) => void) => {
          callbacks.push(cb);
          return 42;
        },
        invoke: async (cmd: string) => {
          if (cmd === 'plugin:event|listen') return 7;
          if (cmd === 'plugin:event|unlisten') {
            unlistened = true;
            return null;
          }
          return null;
        },
      },
    };

    const unlisten = await tauriListen<string>('ollama-pull-progress', (p) => received.push(p));
    assert.equal(callbacks.length, 1);
    callbacks[0]({ payload: '{"status":"pulling","completed":500,"total":1000}' });
    assert.deepEqual(received, ['{"status":"pulling","completed":500,"total":1000}']);
    await unlisten();
    assert.equal(unlistened, true);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});
