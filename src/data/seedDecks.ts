import type { BackendSettings, StudyDeck, StudyFolder } from '../types/quizzedlet.ts';

export const DEFAULT_BACKEND_SETTINGS: BackendSettings = {
  provider: 'cloud',
  workload: 'workhorse',
  cloudWorkhorseModel: 'gemini-4-hydrogen',
  cloudReasoningModel: 'gemini-4-neon',
  localEndpoint: 'http://localhost:11434',
  localWorkhorseModel: 'gemma4:e4b',
  localReasoningModel: 'gemma4:12b',
  keepOllamaRunningOnExit: false,
  localBatchSize: 12,
  androidInferenceMode: 'lan-ollama',
  autoScanUpdates: true,
  scanIntervalHours: 24,
};

export const SEED_FOLDERS: StudyFolder[] = [
  {
    id: 'folder-cs-systems',
    name: 'CS 340 — Distributed & Systems Engineering',
    code: 'CS 340',
    createdAt: '2026-12-01',
  },
  {
    id: 'folder-biochem',
    name: 'BIO 210 — Cellular Biochemistry',
    code: 'BIO 210',
    createdAt: '2026-12-01',
  },
];

export const SEED_DECKS: StudyDeck[] = [
  {
    id: 'deck-raft-consensus',
    title: 'Distributed Systems & Raft Consensus',
    subject: 'Computer Science',
    updatedAt: '2026-12-08',
    folderId: 'folder-cs-systems',
    parentDeckId: null,
    sourceSummary: 'Lecture 07–09: State machine replication, leader election, log matching, and split-brain prevention.',
    generatedBy: 'Gemini 4 Hydrogen',
    sourceFiles: [
      {
        fileId: 'seed-raft-pdf',
        fileName: '07-Raft-Consensus.pdf',
        format: 'PDF',
        mimeType: 'application/pdf',
        unitLabel: 'pages',
        unitCount: 18,
        fallbackExcerpt: `--- Page 6 ---
Leader Election & Randomized Timeouts
Raft divides time into monotonically increasing terms. When a follower receives no heartbeat before its election timeout (randomized across 150–300 ms), it increments currentTerm, transitions to Candidate, votes for itself, and broadcasts RequestVote RPCs. Randomization ensures split votes resolve quickly.

--- Page 11 ---
Log Matching Property & AppendEntries
If two entries in different logs have the same index and term, then they store the same command, and the logs are identical in all preceding entries. Leaders include prevLogIndex and prevLogTerm in every AppendEntries RPC to enforce consistency inductively.

--- Page 14 ---
Safety & Figure 8 Commit Rule
A leader must never commit log entries from previous terms solely by counting replicas. Only log entries from the leader's current term are committed by counting replicas on a majority quorum; once an entry from the current term commits, all prior entries commit indirectly via Log Matching.

--- Page 15 ---
Election Restriction & Quorum Intersection
Voters deny RequestVote if their own log is more up-to-date than the candidate's log (comparing last log term first, then last log index). Because both election and commitment require a strict majority floor(N/2) + 1, any two quorums intersect at least one server carrying every committed entry.`,
      },
    ],
    concepts: [
      {
        id: 'c-smr',
        label: 'State Machine Replication',
        summary: 'Deterministic replicas executing the same ordered log arrive at identical states.',
        tier: 0,
        x: 340,
        y: 70,
      },
      {
        id: 'c-terms',
        label: 'Monotonic Terms',
        summary: 'Logical clocks dividing time into election epochs; stale leaders step down immediately.',
        tier: 0,
        x: 110,
        y: 70,
      },
      {
        id: 'c-election',
        label: 'Leader Election',
        summary: 'Randomized election timeouts prevent split votes; candidates require a strict majority quorum.',
        tier: 1,
        x: 110,
        y: 190,
      },
      {
        id: 'c-append',
        label: 'Log Replication',
        summary: 'Leader broadcasts AppendEntries RPCs; entries commit once replicated on a majority of servers.',
        tier: 1,
        x: 340,
        y: 190,
      },
      {
        id: 'c-safety',
        label: 'Election Restriction',
        summary: 'Voters deny RequestVote to candidates whose log is less up-to-date, preserving committed entries.',
        tier: 2,
        x: 225,
        y: 310,
      },
    ],
    edges: [
      { from: 'c-smr', to: 'c-append', relation: 'requires ordered log' },
      { from: 'c-terms', to: 'c-election', relation: 'scopes ballots' },
      { from: 'c-election', to: 'c-safety', relation: 'enforces up-to-date log' },
      { from: 'c-append', to: 'c-safety', relation: 'commits via quorum' },
    ],
    flashcards: [
      {
        id: 'fc-raft-1',
        front: 'Why does Raft use randomized election timeouts (e.g. 150–300 ms)?',
        back: 'Randomized timeouts stagger when followers become candidates, ensuring one server usually requests votes and wins a majority before others time out, preventing repeated split votes.',
        conceptId: 'c-election',
        easeFactor: 2.5,
        intervalDays: 6,
        repetitions: 2,
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 6,
          sectionLabel: 'Leader Election',
          unitType: 'page',
        },
      },
      {
        id: 'fc-raft-2',
        front: 'What two properties define the Raft Log Matching Property?',
        back: '1) If two entries in different logs share the same index and term, they store the same command. 2) If they share the same index and term, all preceding entries in both logs are identical.',
        conceptId: 'c-append',
        easeFactor: 2.5,
        intervalDays: 1,
        repetitions: 1,
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 11,
          sectionLabel: 'Log Matching Property',
          unitType: 'page',
        },
      },
      {
        id: 'fc-raft-3',
        front: 'Why may a Raft leader never commit a log entry from a previous term solely by counting replicas?',
        back: 'A future leader could overwrite an uncommitted entry from an older term even if it was present on a majority (Figure 8 anomaly). A leader only commits by counting replicas for entries from its current term.',
        conceptId: 'c-safety',
        easeFactor: 2.4,
        intervalDays: 0,
        repetitions: 0,
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 14,
          sectionLabel: 'Figure 8 Commit Rule',
          unitType: 'page',
        },
      },
      {
        id: 'fc-raft-4',
        front: 'How does Raft determine which of two logs is more up-to-date during RequestVote?',
        back: 'Compare the term of the last log entry first (higher term wins). If the last terms are equal, the longer log (higher last index) is more up-to-date.',
        conceptId: 'c-safety',
        easeFactor: 2.5,
        intervalDays: 6,
        repetitions: 2,
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 15,
          sectionLabel: 'Election Restriction',
          unitType: 'page',
        },
      },
    ],
    quiz: [
      {
        id: 'q-raft-1',
        type: 'mcq',
        prompt: 'In a 5-node Raft cluster, what is the minimum number of nodes required to elect a leader and commit new entries?',
        options: ['2 nodes', '3 nodes', '4 nodes', '5 nodes'],
        correctIndex: 1,
        explanation: 'Raft requires a strict majority quorum floor(N/2) + 1. For N = 5, quorum is 3 nodes, tolerating up to 2 crash failures.',
        conceptId: 'c-election',
        starred: true,
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 15,
          sectionLabel: 'Quorum Intersection',
          unitType: 'page',
        },
      },
      {
        id: 'q-raft-2',
        type: 'true-false',
        prompt: 'A Raft leader may directly commit a log entry from a previous term solely by counting that it is stored on a majority of servers.',
        correctBoolean: false,
        explanation: 'False — because of the Figure 8 anomaly, a leader only commits entries from its own current term by counting replicas; older entries commit indirectly via Log Matching.',
        conceptId: 'c-safety',
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 14,
          sectionLabel: 'Figure 8 Commit Rule',
          unitType: 'page',
        },
      },
      {
        id: 'q-raft-3',
        type: 'matching',
        prompt: 'Match each Raft mechanism to the safety or liveness problem it solves:',
        matchingPairs: [
          { prompt: 'Randomized election timeouts', match: 'Resolves repeated split votes quickly' },
          { prompt: 'Monotonic term numbers', match: 'Forces stale leaders to step down to Follower' },
          { prompt: 'prevLogIndex & prevLogTerm', match: 'Enforces inductive Log Matching consistency' },
        ],
        explanation: 'Each mechanism maps directly to a core Raft invariant across election, authority, and log replication.',
        conceptId: 'c-append',
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 11,
          sectionLabel: 'Log Matching Property',
          unitType: 'page',
        },
      },
      {
        id: 'q-raft-4',
        type: 'fill-blank',
        prompt: 'When a leader discovers an RPC with a higher term than its currentTerm, it immediately reverts to ____ state.',
        acceptedAnswers: ['Follower', 'follower'],
        explanation: 'Any server discovering a higher monotonic term recognizes its authority as stale and immediately transitions to Follower.',
        conceptId: 'c-terms',
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 6,
          sectionLabel: 'Monotonic Terms',
          unitType: 'page',
        },
      },
      {
        id: 'q-raft-5',
        type: 'long-answer',
        prompt: 'Explain how the Election Restriction prevents a candidate with stale state from overwriting committed log entries.',
        rubric: 'Voter checks candidate last log term and index against its own log, rejecting RequestVote if candidate log is less up-to-date; because committed entries exist on a majority quorum and elections require a majority quorum, the two quorums intersect at least one server holding every committed entry.',
        explanation: 'Quorum intersection guarantees at least one voter in any winning election holds every previously committed entry, and the up-to-date log check prevents that voter from electing a candidate missing those entries.',
        conceptId: 'c-safety',
        source: {
          fileId: 'seed-raft-pdf',
          fileName: '07-Raft-Consensus.pdf',
          pageOrSlideNumber: 15,
          sectionLabel: 'Election Restriction',
          unitType: 'page',
        },
      },
    ],
  },
  {
    id: 'deck-cellular-bioenergetics',
    title: 'Cellular Respiration & Chemiosmosis',
    subject: 'Biochemistry',
    updatedAt: '2026-12-06',
    folderId: 'folder-biochem',
    parentDeckId: null,
    sourceSummary: 'Glycolysis regulation, pyruvate dehydrogenase complex, citric acid cycle yield, and mitochondrial ATP synthase.',
    generatedBy: 'Ollama gemma4:e4b (Local)',
    sourceFiles: [
      {
        fileId: 'seed-bio-pptx',
        fileName: '04-Cellular-Bioenergetics.pptx',
        format: 'PPTX',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        unitLabel: 'slides',
        unitCount: 16,
        fallbackExcerpt: `--- Slide 5 ---
Committed Step of Glycolysis: PFK-1
Phosphofructokinase-1 converts fructose-6-phosphate to fructose-1,6-bisphosphate. High cytosolic ATP and citrate inhibit PFK-1 allosterically; AMP and fructose-2,6-bisphosphate potently activate it.

--- Slide 11 ---
Complex I vs. Complex II Entry Points
NADH donates electrons to Complex I (pumping 4 H+), whereas FADH2 enters at Complex II (succinate dehydrogenase), which does not translocate protons across the inner mitochondrial membrane.

--- Slide 14 ---
Complex IV & Uncoupling Proteins (UCP1)
Cytochrome c oxidase (Complex IV) reduces O2 to H2O. Thermogenin (UCP1) creates a proton leak channel back into the matrix, dissipating the proton-motive force as heat while accelerating O2 consumption.`,
      },
    ],
    concepts: [
      {
        id: 'c-glyc',
        label: 'Glycolysis',
        summary: 'Cytosolic oxidation of glucose to 2 pyruvate with net 2 ATP and 2 NADH; PFK-1 is the committed step.',
        tier: 0,
        x: 110,
        y: 75,
      },
      {
        id: 'c-tca',
        label: 'Citric Acid Cycle',
        summary: 'Mitochondrial matrix oxidation of acetyl-CoA generating NADH, FADH2, and GTP.',
        tier: 1,
        x: 110,
        y: 195,
      },
      {
        id: 'c-etc',
        label: 'Electron Transport Chain',
        summary: 'Complexes I–IV transfer electrons to O2 while pumping protons into the intermembrane space.',
        tier: 1,
        x: 340,
        y: 195,
      },
      {
        id: 'c-pmf',
        label: 'Proton-Motive Force',
        summary: 'Electrochemical H+ gradient driving rotary catalysis in F0F1 ATP synthase.',
        tier: 2,
        x: 225,
        y: 310,
      },
    ],
    edges: [
      { from: 'c-glyc', to: 'c-tca', relation: 'supplies pyruvate' },
      { from: 'c-tca', to: 'c-etc', relation: 'donates NADH / FADH2' },
      { from: 'c-etc', to: 'c-pmf', relation: 'pumps H+ gradient' },
    ],
    flashcards: [
      {
        id: 'fc-bio-1',
        front: 'Which enzyme catalyzes the primary committed, allosterically regulated step of glycolysis?',
        back: 'Phosphofructokinase-1 (PFK-1), which converts fructose-6-phosphate to fructose-1,6-bisphosphate. It is inhibited by high ATP and citrate, and activated by AMP and fructose-2,6-bisphosphate.',
        conceptId: 'c-glyc',
        easeFactor: 2.5,
        intervalDays: 6,
        repetitions: 2,
        source: {
          fileId: 'seed-bio-pptx',
          fileName: '04-Cellular-Bioenergetics.pptx',
          pageOrSlideNumber: 5,
          sectionLabel: 'PFK-1 Regulation',
          unitType: 'slide',
        },
      },
      {
        id: 'fc-bio-2',
        front: 'Why does FADH2 yield fewer ATP molecules than NADH during oxidative phosphorylation?',
        back: 'FADH2 delivers electrons to Complex II (succinate dehydrogenase), which does not pump protons across the inner mitochondrial membrane, bypassing the proton pumping of Complex I.',
        conceptId: 'c-etc',
        easeFactor: 2.5,
        intervalDays: 1,
        repetitions: 1,
        source: {
          fileId: 'seed-bio-pptx',
          fileName: '04-Cellular-Bioenergetics.pptx',
          pageOrSlideNumber: 11,
          sectionLabel: 'Complex II Entry',
          unitType: 'slide',
        },
      },
      {
        id: 'fc-bio-3',
        front: 'How do uncoupling proteins (like UCP1 / thermogenin) affect oxygen consumption and ATP synthesis?',
        back: 'They allow protons to flow back into the mitochondrial matrix bypassing ATP synthase, dissipating the proton-motive force as heat. ATP synthesis drops while electron transport and O2 consumption accelerate.',
        conceptId: 'c-pmf',
        easeFactor: 2.5,
        intervalDays: 0,
        repetitions: 0,
        source: {
          fileId: 'seed-bio-pptx',
          fileName: '04-Cellular-Bioenergetics.pptx',
          pageOrSlideNumber: 14,
          sectionLabel: 'Uncoupling Proteins',
          unitType: 'slide',
        },
      },
    ],
    quiz: [
      {
        id: 'q-bio-1',
        type: 'mcq',
        prompt: 'Which mitochondrial electron transport complex directly reduces molecular oxygen (O2) to water?',
        options: ['Complex I (NADH dehydrogenase)', 'Complex II (Succinate dehydrogenase)', 'Complex III (Cytochrome bc1)', 'Complex IV (Cytochrome c oxidase)'],
        correctIndex: 3,
        explanation: 'Complex IV (cytochrome c oxidase) transfers electrons from cytochrome c to O2, reducing it to H2O while translocating protons.',
        conceptId: 'c-etc',
        source: {
          fileId: 'seed-bio-pptx',
          fileName: '04-Cellular-Bioenergetics.pptx',
          pageOrSlideNumber: 14,
          sectionLabel: 'Complex IV',
          unitType: 'slide',
        },
      },
      {
        id: 'q-bio-2',
        type: 'free-response',
        prompt: 'Explain how high cytosolic ATP and citrate regulate glycolytic flux through PFK-1.',
        rubric: 'ATP binds an allosteric inhibitory site on PFK-1 lowering its affinity for fructose-6-phosphate; citrate reinforces ATP inhibition signaling abundant biosynthetic precursors from the citric acid cycle.',
        explanation: 'Both ATP and citrate act as negative allosteric effectors on PFK-1, slowing glycolysis when cellular energy and TCA intermediates are abundant.',
        conceptId: 'c-glyc',
        source: {
          fileId: 'seed-bio-pptx',
          fileName: '04-Cellular-Bioenergetics.pptx',
          pageOrSlideNumber: 5,
          sectionLabel: 'PFK-1 Regulation',
          unitType: 'slide',
        },
      },
    ],
  },
  {
    id: 'deck-tauri-v2-systems',
    title: 'Tauri v2 Cross-Platform Desktop & Mobile',
    subject: 'Systems Engineering',
    updatedAt: '2026-12-09',
    folderId: 'folder-cs-systems',
    parentDeckId: 'deck-raft-consensus',
    sourceSummary: 'Week 10 Subdeck: Conditional compilation for Windows EXE and Android APK, rustls TLS, and zero-touch Ollama lifecycle.',
    generatedBy: 'Gemini 4 Hydrogen',
    concepts: [
      {
        id: 'c-cfg',
        label: 'Platform cfg Gates',
        summary: 'Gating win32 CommandExt and taskkill behind #[cfg(target_os = "windows")] so Android builds compile cleanly.',
        tier: 0,
        x: 110,
        y: 75,
      },
      {
        id: 'c-caps',
        label: 'Tauri v2 Capabilities',
        summary: 'Fine-grained JSON capability files replacing legacy v1 allowlists for window and mobile permissions.',
        tier: 0,
        x: 340,
        y: 75,
      },
      {
        id: 'c-rustls',
        label: 'rustls Networking',
        summary: 'Pure-Rust TLS via reqwest rustls-tls avoids cross-compiling OpenSSL for Android NDK targets.',
        tier: 1,
        x: 225,
        y: 195,
      },
    ],
    edges: [
      { from: 'c-cfg', to: 'c-rustls', relation: 'enables unified Cargo crate' },
      { from: 'c-caps', to: 'c-rustls', relation: 'scopes outbound HTTP' },
    ],
    flashcards: [
      {
        id: 'fc-tauri-1',
        front: 'Why must std::os::windows::process::CommandExt be gated with #[cfg(target_os = "windows")]?',
        back: 'The std::os::windows module only exists on Windows targets. An unconditional import causes Rust compilation to fail immediately when building the Android APK or macOS/Linux binaries.',
        conceptId: 'c-cfg',
        easeFactor: 2.5,
        intervalDays: 6,
        repetitions: 2,
      },
      {
        id: 'fc-tauri-2',
        front: 'Why does the Dec 2026 Quizzedlet spec specify reqwest with rustls-tls instead of default native-tls?',
        back: 'default native-tls links against system OpenSSL on Linux/Android, complicating Android NDK cross-compilation. rustls-tls is pure Rust and builds deterministically for both Windows EXE and Android APK.',
        conceptId: 'c-rustls',
        easeFactor: 2.5,
        intervalDays: 1,
        repetitions: 1,
      },
    ],
    quiz: [
      {
        id: 'q-tauri-1',
        type: 'mcq',
        prompt: 'What Windows process creation flag suppresses the flashing cmd.exe console window when spawning ollama serve?',
        options: ['0x00000010 (CREATE_NEW_CONSOLE)', '0x08000000 (CREATE_NO_WINDOW)', '0x00000200 (CREATE_NEW_PROCESS_GROUP)', '0x00000008 (DETACHED_PROCESS)'],
        correctIndex: 1,
        explanation: 'CREATE_NO_WINDOW (0x08000000) runs console applications silently without allocating or flashing a visible terminal window on Windows.',
        conceptId: 'c-cfg',
      },
    ],
  },
];
