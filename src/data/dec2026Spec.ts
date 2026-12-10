export interface SpecDeltaItem {
  id: string;
  section: string;
  status: 'Upgraded' | 'Added' | 'Fixed Bug';
  originalSpec: string;
  dec2026Standard: string;
  rationale: string;
}

export const SPEC_DELTAS: SpecDeltaItem[] = [
  {
    id: 'delta-gemini-sdk',
    section: 'Cloud Backend & Gemini 4 API',
    status: 'Upgraded',
    originalSpec: 'Routed Gemini solely through OpenAI-compatible shim (v1beta/openai) with only Gemini 4 Hydrogen & Argon noted.',
    dec2026Standard: 'Uses official @google/genai v3.x server-side SDK with ThinkingLevel (LOW/MEDIUM/HIGH/XHIGH), native responseSchema, full Gemini 4 family (Hydrogen, Neon, Argon, Carbon), Gemini 3.5 Flash Lite, gemini-embedding-2, and gemini-decision-1.',
    rationale: 'Eliminates OpenAI-shim feature lag, unlocks structured schema guarantees and adaptive thinking levels, and removes deprecated sampling fields (temperature/topP/topK/thinkingBudget).',
  },
  {
    id: 'delta-local-gemma4',
    section: 'Local Backend (Ollama + Gemma 4)',
    status: 'Upgraded',
    originalSpec: 'Targeted gemma3:4b and gemma3:12b on localhost:11434/v1 with manual schema retry.',
    dec2026Standard: 'Upgrades defaults to gemma4:e4b (workhorse) and gemma4:12b (complex reasoning) with native Ollama JSON Schema format enforcement, NDJSON pull progress, and client-side JSON repair fallback.',
    rationale: 'Gemma 4 edge-quantized checkpoints deliver higher structured-output fidelity within 8 GB VRAM while preserving offline zero-cost execution.',
  },
  {
    id: 'delta-rust-cross-compile',
    section: 'Rust Orchestrator Cross-Compilation (EXE + APK)',
    status: 'Fixed Bug',
    originalSpec: 'Imported std::os::windows::process::CommandExt unconditionally and used reqwest::blocking inside shutdown_ollama.',
    dec2026Standard: 'Gates Win32 CREATE_NO_WINDOW & taskkill behind #[cfg(target_os = "windows")], switches to async reqwest with rustls-tls (no OpenSSL NDK dependency), and adds mobile entrypoint #[tauri::mobile_entry_point].',
    rationale: 'Original Rust reference code fails to compile on Android/macOS/Linux targets and risks panicking a Tokio runtime on exit with reqwest::blocking.',
  },
  {
    id: 'delta-android-apk',
    section: 'Android APK Local Inference Path',
    status: 'Added',
    originalSpec: 'Windows desktop only; no mobile packaging or Android local inference architecture.',
    dec2026Standard: 'Adds Tauri v2 Android APK target (arm64-v8a / armeabi-v7a) with three selectable Android modes: LAN Ollama Bridge (Wi-Fi), On-Device LiteRT Gemma 4 E2B/E4B, or Cloud Gemini 4 fallback.',
    rationale: 'Android sandboxes prevent spawning background ollama.exe daemons; a dedicated mobile strategy keeps Quizzedlet responsive on phones and tablets.',
  },
  {
    id: 'delta-self-updater',
    section: 'Self-Update & 3rd-Party Codebase/API Scanner',
    status: 'Added',
    originalSpec: 'Not present in original specification.',
    dec2026Standard: 'Built-in scanner querying allowlisted upstream registries (GitHub Releases for Ollama & Tauri, npm for @google/genai/React/Vite/Tailwind, crates.io for Rust crates) + signed tauri-plugin-updater delta delivery + Gemini-assisted migration planner.',
    rationale: 'LLM APIs, Ollama endpoints, and Tauri v2 mobile toolchains evolve rapidly; automated scanning catches breaking API shifts before builds regress.',
  },
  {
    id: 'delta-tauri-v2-caps',
    section: 'Mainstream Toolchain Compatibility (EXE & APK)',
    status: 'Upgraded',
    originalSpec: 'Targeted narrow bleeding-edge pins (Rust 1.85 / Edition 2024, Node 22+, Android minSdk 26, reqwest 0.13) requiring heavy local upgrades.',
    dec2026Standard: 'Broadens minimum baselines to mainstream LTS toolchains (Node 20.19 LTS+, Rust 1.77+ / Edition 2021, Tauri v2.x, reqwest 0.12 rustls-tls, Android API 24+) while remaining 100% forward-compatible with Node 26 and the newest Rust/Ollama releases.',
    rationale: 'Ensures broad system compatibility without forcing unnecessary upgrades, while compiling cleanly on machines already running the latest December 2026 backend tools.',
  },
  {
    id: 'delta-doc-ingestion',
    section: 'Offline Document Parsing & 100-Question Batching',
    status: 'Added',
    originalSpec: 'Mentioned PDF/slide parsing conceptually with small local chunks only.',
    dec2026Standard: 'Adds client/offline extraction for PDF (pdfjs-dist), PowerPoint (.pptx slides + speaker notes), Word (.docx), RTF, MD, and TXT (up to 250k chars), plus automated multi-batch chunking supporting up to 100 flashcards and 100 quiz questions.',
    rationale: 'Works identically in web preview and standalone compiled Windows .exe / Android .apk bundles without needing an external parsing server.',
  },
];

export const MODEL_ROUTING_DEC_2026 = [
  {
    workload: 'Ultra-Fast Triage & Flashcard Formatting',
    cloudModel: 'gemini-3.5-flash-lite',
    thinking: 'MINIMAL',
    localDesktop: 'gemma4:e2b (Q4_K_M)',
    androidLocal: 'LiteRT Gemma 4 E2B',
    vramBudget: '3–4 GB',
  },
  {
    workload: 'Default Workhorse (Notes, Flashcards, Standard MCQs)',
    cloudModel: 'gemini-4-hydrogen',
    thinking: 'LOW / MEDIUM',
    localDesktop: 'gemma4:e4b (Q4_K_M)',
    androidLocal: 'LAN Ollama / LiteRT E4B',
    vramBudget: '6–8 GB',
  },
  {
    workload: 'Complex Reasoning (Dependency Graphs, STEM Debugging)',
    cloudModel: 'gemini-4-neon / gemini-4-argon',
    thinking: 'HIGH',
    localDesktop: 'gemma4:12b (Q4_K_M)',
    androidLocal: 'LAN Ollama (Desktop GPU)',
    vramBudget: '10–12 GB',
  },
  {
    workload: 'Deep Synthesis & Cross-Lecture Audits',
    cloudModel: 'gemini-4-carbon',
    thinking: 'HIGH',
    localDesktop: 'gemma4:27b (FP8 / Q4)',
    androidLocal: 'Cloud Step-Up',
    vramBudget: '18–24 GB',
  },
  {
    workload: 'Free-Response Rubric Grading & Semantic Retrieval',
    cloudModel: 'gemini-decision-1 / gemini-embedding-2',
    thinking: 'Calibrated',
    localDesktop: 'nomic-embed-text + gemma4:e4b',
    androidLocal: 'Cloud / LAN Ollama',
    vramBudget: '4–6 GB',
  },
];

export const UPDATED_DEC_2026_SPEC_MARKDOWN = `# Quizzedlet — Dual-Backend LLM, Self-Updater & Cross-Platform (EXE + APK) Specification
**Revision:** December 2026 Standards (v2.6)
**Targets:** Windows Desktop (\`.exe\` NSIS / \`.msi\`) & Android Mobile (\`.apk\` / \`.aab\`) via Tauri v2 + React 19 + Vite 8

---

## 1. Overview
Quizzedlet is a cross-platform study application built with **Tauri v2**, **React 19**, **Vite 8**, and **Tailwind CSS v4** that delivers low idle memory overhead and interchangeable AI backends:
1. **Cloud Backend (Gemini 4 API via \`@google/genai\` v3.x):** Native structured JSON schema generation, adaptive \`ThinkingLevel\`, calibrated rubric grading (\`gemini-decision-1\`), and multimodal embeddings (\`gemini-embedding-2\`).
2. **Local Backend (Zero-Touch Ollama + Gemma 4 / Android LAN & LiteRT):** Zero-cost, offline, privacy-first inference running locally on desktop GPUs without terminal interaction, plus Android LAN Ollama bridging and on-device LiteRT Gemma 4 support.
3. **Self-Update & 3rd-Party Codebase/API Scanner:** Automated scanner that checks live upstream releases for Ollama, Tauri v2, \`@google/genai\`, Rust crates, and frontend packages, flags API compatibility shifts, and delivers signed app updates via \`tauri-plugin-updater\`.

---

## 2. Unified Routing & December 2026 Model Matrix

### Native Cloud Adapter + OpenAI-Compatible Local Adapter
* **Gemini Cloud (Server/Proxy):** Uses official \`@google/genai\` (\`>= 3.x\`) with \`responseMimeType: "application/json"\`, strict \`responseSchema\` (\`Type\`), and \`thinkingConfig.thinkingLevel\`. Deprecated parameters (\`temperature\`, \`topP\`, \`topK\`, \`thinkingBudget\`) are omitted on Gemini 4 models.
* **Local Ollama:** Connects to \`http://localhost:11434/api/*\` (or LAN host on Android) using native structured output (\`format: <json_schema>\`) and OpenAI-compatible \`/v1/chat/completions\`.

| Workload | Cloud Model (Gemini API) | Local Desktop (Ollama) | Android APK Local Path |
| :--- | :--- | :--- | :--- |
| **Ultra-Fast Triage** | \`gemini-3.5-flash-lite\` | \`gemma4:e2b\` | On-Device LiteRT Gemma 4 E2B |
| **Default Workhorse** | \`gemini-4-hydrogen\` | \`gemma4:e4b\` | LAN Ollama / LiteRT Gemma 4 E4B |
| **Complex Reasoning** | \`gemini-4-neon\` / \`gemini-4-argon\` | \`gemma4:12b\` (Q4_K_M) | LAN Ollama Host |
| **Deep Synthesis** | \`gemini-4-carbon\` | \`gemma4:27b\` (Q4/FP8) | Cloud Step-Up |
| **Rubric Grading & Search** | \`gemini-decision-1\` / \`gemini-embedding-2\` | \`gemma4:e4b\` + \`nomic-embed-text\` | Cloud / LAN Ollama |

### Structured Output Reliability (Local 4B Models)
* Keep schemas flat (max depth 2) when targeting \`gemma4:e4b\` / \`gemma3:4b\`.
* Chunk quiz generations into **10–15 questions per batch**.
* Apply deterministic client-side JSON fence stripping and trailing-comma repair before failing over to a retry.

---

## 3. Cross-Platform Zero-Touch Ollama Lifecycle (Windows EXE & Android APK)

### 3.1 Desktop Windows (\`#[cfg(target_os = "windows")]\`)
1. **Health Probe:** \`GET http://localhost:11434/api/tags\` (500ms timeout). If \`200 OK\`, attach with \`managed_by_us = false\`.
2. **Silent Spawn:** Locate \`%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe\` (fallback to \`PATH\`), spawn \`ollama serve\` with \`CREATE_NO_WINDOW (0x08000000)\`, set \`managed_by_us = true\`, poll every 250ms up to 6s.
3. **Auto-Pull & Progress:** Stream \`POST /api/pull\` NDJSON chunks (\`completed / total\`) to the UI via \`app.emit("ollama-pull-progress", ...)\`.
4. **VRAM Pre-Warm & Clean Exit:** Pre-warm with \`keep_alive: "15m"\`. On \`RunEvent::ExitRequested\`, if \`managed_by_us && auto_stop\`, flush VRAM asynchronously (\`keep_alive: 0\`, 2s timeout) and terminate process tree via \`taskkill /F /T /PID <pid>\` with \`CREATE_NO_WINDOW\`.

### 3.2 Android Mobile (\`#[cfg(target_os = "android")]\`)
* Windows daemon spawning is compiled out cleanly.
* Supports configurable **LAN Ollama Host** (e.g., desktop GPU over local Wi-Fi), **LiteRT on-device Gemma 4** inference bridge, or seamless **Cloud Gemini 4** fallback.
* Uses \`reqwest\` compiled with \`rustls-tls\` (no OpenSSL NDK linking failures).

---

## 4. Self-Update & 3rd-Party Dependency / API Scanner
1. **Upstream Registry Allowlist:** Periodically (or on demand) queries only verified HTTPS endpoints:
   * \`https://api.github.com/repos/ollama/ollama/releases/latest\` (Ollama daemon & API changes)
   * \`https://api.github.com/repos/tauri-apps/tauri/releases/latest\` & \`crates.io\` (Tauri v2, \`tauri-plugin-updater\`, \`reqwest\`, \`tokio\`)
   * \`https://registry.npmjs.org/@google/genai/latest\` (Gemini SDK & model schema updates)
   * \`https://registry.npmjs.org/{react,vite,tailwindcss}/latest\` (Frontend stack)
2. **Semver Classification & API Diff:** Compares live upstream versions against workspace \`package.json\` and \`src-tauri/Cargo.toml\`, classifying drift as \`current\`, \`patch\`, \`minor\`, or \`major\`.
3. **AI-Assisted Migration Planner:** Uses \`gemini-4-hydrogen\` to summarize breaking changes and output copyable manifest upgrades.
4. **Binary Self-Update:** Windows \`.exe\` receives signed Ed25519 delta updates via \`tauri-plugin-updater\`; Android \`.apk\` verifies release SHA-256 checksums and triggers package installer intent from GitHub Releases.

---

## 5. Build Pipelines (EXE & APK)
* **Windows \`.exe\`:** \`npm run tauri:exe\` (\`tauri build --target x86_64-pc-windows-msvc --bundles nsis,msi\`)
* **Android \`.apk\`:** \`npm run tauri:apk\` (\`tauri android build --apk\`)
* **Automated CI/CD:** \`.github/workflows/build-release.yml\` compiles both signed Windows \`.exe\` and Android \`.apk\` artifacts on every tagged release.
`;
