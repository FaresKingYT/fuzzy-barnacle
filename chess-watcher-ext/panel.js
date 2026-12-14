const ENGINE_WORKER_FILE = "engine/stockfish-19-lite-single.js";
const EST_LOAD_SECONDS = 3;
const LOAD_TIMEOUT_MS = 20000;
const STORAGE_KEY = "cw_accuracy_setting_v1";
const UPDATE_CHECK_URL =
  "https://raw.githubusercontent.com/FaresKingYT/fuzzy-barnacle/refs/heads/main/chess-watcher-ext/version.json";
const RELEASES_FALLBACK_URL =
  "https://github.com/FaresKingYT/fuzzy-barnacle/releases/latest";
const UPDATE_POLL_MS = 60000;

const forceLock = document.getElementById("forceLock");
const forceTitle = document.getElementById("forceTitle");
const forceNotes = document.getElementById("forceNotes");
const forceLink = document.getElementById("forceLink");
const recheckBtn = document.getElementById("recheckBtn");

const updateBanner = document.getElementById("updateBanner");
const updateTitle = document.getElementById("updateTitle");
const updateNotes = document.getElementById("updateNotes");
const updateLink = document.getElementById("updateLink");
const versionBadge = document.getElementById("versionBadge");

const statusEl = document.getElementById("status");
const engineBoxEl = document.getElementById("engineBox");
const engineStatusEl = document.getElementById("engineStatus");
const livePillEl = document.getElementById("livePill");
const liveTextEl = document.getElementById("liveText");
const loadBtn = document.getElementById("loadBtn");
const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const copyBtn = document.getElementById("copyBtn");
const bestEl = document.getElementById("best");
const movesEl = document.getElementById("moves");

const settingsToggle = document.getElementById("settingsToggle");
const settingsBody = document.getElementById("settingsBody");
const accuracyBadge = document.getElementById("accuracyBadge");
const accuracySlider = document.getElementById("accuracySlider");
const eloReadout = document.getElementById("eloReadout");
const levelDesc = document.getElementById("levelDesc");
const savedToast = document.getElementById("savedToast");
const presetBtns = Array.from(document.querySelectorAll(".preset-btn"));

let engineWorker = null;
let engineReady = false;
let engineLoading = false;
let isWatching = false;
let updateRequired = false;
let uciSent = false;
let readySent = false;

let loadStartTime = 0;
let timerTickId = null;
let loadTimeoutId = null;
let saveToastTimeoutId = null;

let latestFen = "";
let lastEvaluatedFen = "";
let latestBestUci = "";

let targetAccuracy = 85;

function normalizeVersion(v) {
  return String(v || "").trim().replace(/^v/i, "");
}

function compareSemver(a, b) {
  const pa = normalizeVersion(a || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = normalizeVersion(b || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function lockForMandatoryUpdate(remoteVersion, notes, url) {
  updateRequired = true;
  if (isWatching) {
    isWatching = false;
    sendToActiveTab({ type: "STOP_WATCH" });
  }
  if (engineWorker && engineReady) {
    engineWorker.postMessage("stop");
  }
  forceTitle.textContent = `Update v${remoteVersion} Required`;
  forceNotes.textContent =
    notes || "A new required version is available. Update to continue using Chess Watcher.";
  forceLink.href = url || RELEASES_FALLBACK_URL;
  forceLock.classList.add("visible");
  updateBanner.classList.remove("visible");
  setEngineUiState(
    engineReady ? "ready" : engineLoading ? "loading" : "",
    engineStatusEl.textContent
  );
}

async function syncVersionFromGitHub() {
  const localVersion = normalizeVersion(chrome.runtime.getManifest().version || "1.1.0");
  versionBadge.textContent = `v${localVersion}`;

  if (!UPDATE_CHECK_URL) return;

  try {
    const res = await fetch(`${UPDATE_CHECK_URL}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    const remoteVersion = normalizeVersion(data && data.version);
    if (!remoteVersion) return;

    // Show the version published in GitHub's version.json
    versionBadge.textContent = `v${remoteVersion}`;

    const targetUrl = data.downloadUrl || RELEASES_FALLBACK_URL;
    const isBehindLocal = compareSemver(remoteVersion, localVersion) > 0;
    const shouldForce = Boolean(data.forceUpdate) && isBehindLocal;

    if (shouldForce) {
      lockForMandatoryUpdate(remoteVersion, data.notes, targetUrl);
    } else if (isBehindLocal) {
      updateRequired = false;
      forceLock.classList.remove("visible");
      updateTitle.textContent = `Update v${remoteVersion} Available!`;
      updateNotes.textContent =
        data.notes || "Download ZIP, extract over folder, and hit Reload.";
      updateLink.href = targetUrl;
      updateBanner.classList.add("visible");
    } else {
      updateRequired = false;
      forceLock.classList.remove("visible");
      updateBanner.classList.remove("visible");
    }
  } catch {
    // Keep local manifest badge if GitHub cannot be reached
  }
}

recheckBtn.addEventListener("click", () => {
  recheckBtn.textContent = "Checking...";
  syncVersionFromGitHub().finally(() => {
    recheckBtn.textContent = "Check Again";
  });
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    syncVersionFromGitHub();
  }
});

setInterval(syncVersionFromGitHub, UPDATE_POLL_MS);

function getStrengthProfile(acc) {
  const clamped = Math.max(60, Math.min(99, Number(acc) || 85));
  if (clamped >= 96) {
    return {
      accuracy: clamped,
      limitStrength: false,
      elo: 3190,
      skillLevel: 20,
      moveTimeMs: 260,
      label: "GM Level",
      desc: "Grandmaster strength (~95-99% accuracy)"
    };
  }
  const ratio = (clamped - 60) / 35;
  const elo = Math.round(800 + ratio * 1650);
  const skillLevel = Math.max(1, Math.min(19, Math.round(1 + ratio * 18)));
  const moveTimeMs = Math.round(60 + ratio * 150);

  let label = "Intermediate";
  let desc = "Human-like tactical mistakes (~80-88%)";
  if (clamped < 72) {
    label = "Beginner";
    desc = "Relaxed play with occasional blunders (~60-71%)";
  } else if (clamped < 81) {
    label = "Casual";
    desc = "Solid basics, misses deeper tactics (~72-80%)";
  } else if (clamped >= 90) {
    label = "Club Master";
    desc = "Strong positional & tactical play (~90-95%)";
  }

  return {
    accuracy: clamped,
    limitStrength: true,
    elo,
    skillLevel,
    moveTimeMs,
    label,
    desc
  };
}

function applyStrengthOptionsToWorker() {
  if (!engineWorker) return;
  const prof = getStrengthProfile(targetAccuracy);
  if (prof.limitStrength) {
    engineWorker.postMessage("setoption name UCI_LimitStrength value true");
    engineWorker.postMessage(`setoption name UCI_Elo value ${prof.elo}`);
    engineWorker.postMessage(`setoption name Skill Level value ${prof.skillLevel}`);
  } else {
    engineWorker.postMessage("setoption name UCI_LimitStrength value false");
    engineWorker.postMessage("setoption name Skill Level value 20");
  }
}

function updateSettingsUI(acc, showSaved = false) {
  const prof = getStrengthProfile(acc);
  targetAccuracy = prof.accuracy;
  accuracySlider.value = String(prof.accuracy);

  if (prof.limitStrength) {
    accuracyBadge.textContent = `~${prof.accuracy}% • ${prof.elo} Elo`;
    eloReadout.textContent = `~${prof.elo} Elo`;
  } else {
    accuracyBadge.textContent = `GM ~${prof.accuracy}%`;
    eloReadout.textContent = "GM Max";
  }
  levelDesc.textContent = prof.desc;

  presetBtns.forEach((btn) => {
    const btnAcc = Number(btn.getAttribute("data-acc"));
    btn.classList.toggle("active", Math.abs(btnAcc - prof.accuracy) <= 2);
  });

  if (showSaved) {
    savedToast.classList.add("show");
    clearTimeout(saveToastTimeoutId);
    saveToastTimeoutId = setTimeout(() => {
      savedToast.classList.remove("show");
    }, 1400);
  }
}

function saveAccuracySetting(acc) {
  updateSettingsUI(acc, true);
  applyStrengthOptionsToWorker();
  if (chrome.storage && chrome.storage.local) {
    chrome.storage.local.set({ [STORAGE_KEY]: targetAccuracy }).catch(() => {});
  }
  if (isWatching && engineReady && latestFen && !updateRequired) {
    lastEvaluatedFen = "";
    analyzeFen(latestFen);
  }
}

function loadSavedSettings() {
  if (!chrome.storage || !chrome.storage.local) {
    updateSettingsUI(targetAccuracy, false);
    return;
  }
  chrome.storage.local
    .get([STORAGE_KEY])
    .then((res) => {
      const saved = res && typeof res[STORAGE_KEY] === "number" ? res[STORAGE_KEY] : 85;
      updateSettingsUI(saved, false);
    })
    .catch(() => {
      updateSettingsUI(targetAccuracy, false);
    });
}

settingsToggle.addEventListener("click", () => {
  settingsBody.classList.toggle("hidden");
});

accuracySlider.addEventListener("input", (e) => {
  updateSettingsUI(Number(e.target.value), false);
});

accuracySlider.addEventListener("change", (e) => {
  saveAccuracySetting(Number(e.target.value));
});

presetBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const val = Number(btn.getAttribute("data-acc"));
    saveAccuracySetting(val);
  });
});

function setBestMoveText(text, animate = false) {
  bestEl.textContent = `Best move: ${text}`;
  if (animate) {
    bestEl.classList.remove("flash");
    void bestEl.offsetWidth;
    bestEl.classList.add("flash");
  }
}

function syncWatchBadge() {
  if (isWatching) {
    livePillEl.classList.add("watching");
    liveTextEl.textContent = "LIVE";
  } else {
    livePillEl.classList.remove("watching");
    liveTextEl.textContent = "IDLE";
  }
}

function setEngineUiState(state, text) {
  engineBoxEl.className = `card ${state === "ready" ? "ready" : state === "loading" ? "loading" : ""}`.trim();
  engineStatusEl.className = state === "ready" ? "ready" : state === "error" ? "error" : "";
  engineStatusEl.textContent = text;
  loadBtn.disabled = engineLoading || engineReady || updateRequired;
  startBtn.disabled = !engineReady || isWatching || updateRequired;
  stopBtn.disabled = !isWatching;
  syncWatchBadge();
}

function clearLoadTimers() {
  if (timerTickId) {
    clearInterval(timerTickId);
    timerTickId = null;
  }
  if (loadTimeoutId) {
    clearTimeout(loadTimeoutId);
    loadTimeoutId = null;
  }
}

function cleanupWorker() {
  if (engineWorker) {
    try {
      engineWorker.terminate();
    } catch {}
    engineWorker = null;
  }
}

function extractUciLine(raw) {
  if (typeof raw === "string") return raw.trim();
  if (!raw || typeof raw !== "object") return "";
  if (typeof raw.line === "string") return raw.line.trim();
  if (typeof raw.data === "string") return raw.data.trim();
  return "";
}

function markEngineReady() {
  if (engineReady) return;
  const tookSec = ((Date.now() - loadStartTime) / 1000).toFixed(1);
  clearLoadTimers();
  engineLoading = false;
  engineReady = true;
  applyStrengthOptionsToWorker();
  setEngineUiState("ready", `Stockfish ready (loaded in ${tookSec}s)`);
  if (isWatching && latestFen && latestFen !== lastEvaluatedFen && !updateRequired) {
    analyzeFen(latestFen);
  }
}

function attachWorker(workerUrl, workerType) {
  cleanupWorker();
  uciSent = false;
  readySent = false;

  const w = new Worker(workerUrl, { type: workerType });
  engineWorker = w;

  w.onmessage = (event) => {
    if (w !== engineWorker) return;
    const line = extractUciLine(event.data);
    if (!line) return;

    if (line === "uciok") {
      applyStrengthOptionsToWorker();
      if (!readySent) {
        readySent = true;
        w.postMessage("isready");
      }
    } else if (line === "readyok") {
      markEngineReady();
    } else if (line.startsWith("bestmove ")) {
      if (!engineReady) markEngineReady();
      if (updateRequired) return;
      const parts = line.trim().split(/\s+/);
      const uci = parts[1] && parts[1] !== "(none)" ? parts[1] : "";
      if (!uci) {
        latestBestUci = "";
        setBestMoveText("--");
        return;
      }
      const changed = uci !== latestBestUci;
      latestBestUci = uci;
      const fromSq = uci.slice(0, 2);
      const toSq = uci.slice(2, 4);
      const promo = uci.length > 4 ? `=${uci[4].toUpperCase()}` : "";
      const prof = getStrengthProfile(targetAccuracy);
      setBestMoveText(`${fromSq} -> ${toSq}${promo} (${uci}) • ~${prof.accuracy}%`, changed);
      if (isWatching) {
        sendToActiveTab({ type: "HIGHLIGHT_UCI", uci });
      }
    }
  };

  w.onerror = (err) => {
    if (w !== engineWorker) return;
    if (typeof err.preventDefault === "function") {
      err.preventDefault();
    }

    if (workerType === "classic" && engineLoading && !engineReady) {
      try {
        attachWorker(workerUrl, "module");
        return;
      } catch {}
    }

    clearLoadTimers();
    engineLoading = false;
    engineReady = false;
    cleanupWorker();
    setEngineUiState(
      "error",
      err.message
        ? `Worker error (${err.lineno || "?"}): ${err.message}`
        : `Failed to load ${ENGINE_WORKER_FILE}`
    );
  };

  if (!uciSent) {
    uciSent = true;
    w.postMessage("uci");
  }
  setTimeout(() => {
    if (w === engineWorker && !engineReady && !readySent) {
      readySent = true;
      w.postMessage("isready");
    }
  }, 600);
}

function loadStockfish() {
  if (engineReady || engineLoading || updateRequired) return;

  engineLoading = true;
  engineReady = false;
  loadStartTime = Date.now();
  setEngineUiState("loading", `Loading Stockfish... 0.0s / est. ~${EST_LOAD_SECONDS}s`);

  clearLoadTimers();
  timerTickId = setInterval(() => {
    const elapsed = ((Date.now() - loadStartTime) / 1000).toFixed(1);
    setEngineUiState(
      "loading",
      `Loading Stockfish... ${elapsed}s / est. ~${EST_LOAD_SECONDS}s`
    );
  }, 150);

  loadTimeoutId = setTimeout(() => {
    if (engineReady) return;
    clearLoadTimers();
    engineLoading = false;
    cleanupWorker();
    setEngineUiState(
      "error",
      `Timed out after ${LOAD_TIMEOUT_MS / 1000}s. Verify ${ENGINE_WORKER_FILE} & .wasm in engine/`
    );
  }, LOAD_TIMEOUT_MS);

  try {
    const workerUrl = chrome.runtime.getURL(ENGINE_WORKER_FILE);
    attachWorker(workerUrl, "classic");
  } catch {
    clearLoadTimers();
    engineLoading = false;
    engineReady = false;
    cleanupWorker();
    setEngineUiState("error", `Worker blocked or missing: ${ENGINE_WORKER_FILE}`);
  }
}

function analyzeFen(fen) {
  if (!fen || !engineReady || !engineWorker || !isWatching || updateRequired) return;
  const prof = getStrengthProfile(targetAccuracy);
  latestFen = fen;
  lastEvaluatedFen = fen;
  engineWorker.postMessage("stop");
  applyStrengthOptionsToWorker();
  engineWorker.postMessage(`position fen ${fen}`);
  engineWorker.postMessage(`go movetime ${prof.moveTimeMs}`);
}

async function sendToActiveTab(payload) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, payload);
  } catch {
    statusEl.textContent = "Reload the target tab first so the content script loads.";
  }
}

loadBtn.addEventListener("click", () => {
  loadStockfish();
});

startBtn.addEventListener("click", () => {
  if (updateRequired) return;
  if (!engineReady) {
    statusEl.textContent = "Load Stockfish first before pressing Start.";
    return;
  }
  isWatching = true;
  lastEvaluatedFen = "";
  setEngineUiState("ready", engineStatusEl.textContent);
  sendToActiveTab({ type: "START_WATCH" });
});

stopBtn.addEventListener("click", () => {
  isWatching = false;
  if (engineWorker && engineReady) {
    engineWorker.postMessage("stop");
  }
  latestBestUci = "";
  setBestMoveText("--");
  setEngineUiState("ready", engineStatusEl.textContent);
  sendToActiveTab({ type: "STOP_WATCH" });
});

copyBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(movesEl.value);
    statusEl.textContent = "Move list copied.";
  } catch {
    movesEl.select();
    document.execCommand("copy");
    statusEl.textContent = "Move list copied.";
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "WATCHER_STATE") {
    statusEl.textContent = msg.status;
    movesEl.value = msg.moves;
    isWatching = Boolean(msg.watching) && !updateRequired;
    setEngineUiState(
      engineReady ? "ready" : engineLoading ? "loading" : "",
      engineStatusEl.textContent
    );

    if (!isWatching || updateRequired) {
      setBestMoveText("--");
      return;
    }
    if (msg.fen) {
      latestFen = msg.fen;
      if (engineReady && (msg.positionChanged || msg.fen !== lastEvaluatedFen)) {
        analyzeFen(msg.fen);
      } else if (latestBestUci) {
        sendToActiveTab({ type: "HIGHLIGHT_UCI", uci: latestBestUci });
      }
    }
  }
});

chrome.tabs.onActivated.addListener(() => {
  lastEvaluatedFen = "";
  sendToActiveTab({ type: "GET_STATE" });
});

loadSavedSettings();
syncVersionFromGitHub();
setEngineUiState("", `Engine: Not loaded (Est. load: ~${EST_LOAD_SECONDS}s)`);
sendToActiveTab({ type: "GET_STATE" });
