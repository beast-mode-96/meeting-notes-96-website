import { summarizeLocal, extractActions, extractDecisions } from "./vault.mjs";
import { consentGate } from "./transcribe.mjs";
import { MSR96_API_BASE, SHARED_96_AUTH_ORIGIN } from "./config.mjs";
import { readSharedSession, clearSharedSession, sharedLoginUrl } from "./shared-96-auth.mjs";
import { createClient as createAuth96Client } from "./auth96.mjs";
import { sealAutosave, openAutosave, parseAutosave, getOrCreateDeviceKey } from "./autosave.mjs";

function refreshAuthState() {
  const session = readSharedSession(localStorage);
  $("authState").textContent = session
    ? "A local 96 session indicator is present. It does not yet authorize protected meeting actions."
    : "Shared 96 login is being connected. Local notes work without a login.";
  $("login96Btn").hidden = Boolean(session);
  $("signOut96Btn").hidden = !session;
}

// Sign out always works locally, even offline: clear the shared
// session record, then tell Auth96
// on a best-effort basis. Nothing here can trap the person signed in.
async function signOut96() {
  const session = readSharedSession(localStorage);
  clearSharedSession(localStorage);
  if (session?.userId) {
    try {
      const client = createAuth96Client({ app: "meeting-notes-96",
        apiBase: MSR96_API_BASE, username: session.userId,
        storage: localStorage });
      await client.signOut();
    } catch { /* local sign-out already done */ }
  }
  refreshAuthState();
  $("vaultState").textContent = "You are signed out.";
}

const $ = (id) => document.getElementById(id);
const LOCAL_KEY = "meeting-notes-96:current";

function currentMeeting() {
  return {
    title: $("title").value.trim(),
    notes: $("notes").value,
    transcript: $("transcript").value,
    summary: [...$("summary").children].map((li) => li.textContent),
    decisions: [...$("decisions").children].map((li) => li.textContent),
    actions: [...$("actions").children].map((li) => li.textContent),
    details: [...$("details").children].map((li) => li.textContent),
    updatedAt: new Date().toISOString(),
  };
}

function renderList(id, items) {
  $(id).replaceChildren();
  for (const item of items) {
    const li = document.createElement("li");
    li.textContent = item;
    $(id).appendChild(li);
  }
}

let autosaveKeyPromise = null;
let autosaveSeq = 0;
let loadedSnapshot = null;
let storageReady = false;
let blocked = false;
function autosaveKey() {
  if (!autosaveKeyPromise) autosaveKeyPromise = getOrCreateDeviceKey();
  return autosaveKeyPromise;
}
async function autoSave() {
  if (!storageReady || blocked) return;
  const meeting = currentMeeting();
  const seq = ++autosaveSeq;
  try {
    const sealed = await sealAutosave(meeting, await autosaveKey());
    const write = () => {
      if (seq !== autosaveSeq || blocked) return;
      if (localStorage.getItem(LOCAL_KEY) !== loadedSnapshot) {
        blocked = true;
        $("saveState").textContent = "Another tab changed the saved meeting. Current edits remain in memory; reload only when you are ready.";
        return;
      }
      localStorage.setItem(LOCAL_KEY, sealed);
      loadedSnapshot = sealed;
      $("saveState").textContent = "Auto-saved encrypted in this browser: " + new Date().toLocaleTimeString();
    };
    // Serialize cooperating tabs when Web Locks is supported. The fallback
    // also detects existing changes, but cannot guarantee cross-tab atomicity.
    if (navigator.locks?.request) await navigator.locks.request("meeting-notes-96:autosave",write);
    else write();
  } catch {
    autosaveKeyPromise = null;
    if (seq === autosaveSeq) $("saveState").textContent = "Auto-save failed. Your edits remain in memory; no plaintext fallback was written.";
  }
}

function fillMeeting(m) {
  $("title").value = m.title || "";
  $("notes").value = m.notes || "";
  $("transcript").value = m.transcript || "";
  renderList("summary", m.summary || []);
  renderList("decisions", m.decisions || []);
  renderList("actions", m.actions || []);
  renderList("details", m.details || []);
}

async function loadLocal() {
  try {
    const stored = localStorage.getItem(LOCAL_KEY);
    loadedSnapshot = stored;
    const parsed = parseAutosave(stored);
    if (parsed.kind === "empty") { storageReady = true; return; }
    if (parsed.kind === "invalid") throw new Error("Invalid saved meeting");
    const m = parsed.kind === "legacy" ? parsed.meeting : await openAutosave(stored, await autosaveKey());
    // A cross-tab update or edit while decrypting must not be overwritten.
    if (localStorage.getItem(LOCAL_KEY) !== stored) throw new Error("Saved meeting changed");
    fillMeeting(m);
    storageReady = true;
    if (parsed.kind === "legacy") await autoSave();
    else $("saveState").textContent = "Restored encrypted meeting from this browser.";
  } catch {
    blocked = true;
    $("saveState").textContent = "Existing saved meeting could not be opened and will not be overwritten. New edits remain in memory only.";
  } finally {
    for (const id of ["title", "notes", "transcript", "summaryBtn", "transcribeBtn"]) $(id).disabled = false;
  }
}
for (const id of ["title", "notes", "transcript", "summaryBtn", "transcribeBtn"]) $(id).disabled = true;
for (const id of ["title", "notes", "transcript"]) $(id).addEventListener("input", autoSave);
window.addEventListener("storage", event => {
  if ((event.key === LOCAL_KEY || event.key === null) && localStorage.getItem(LOCAL_KEY) !== loadedSnapshot) {
    blocked = true;
    ++autosaveSeq;
    $("saveState").textContent = "Saved data changed in another tab. Auto-save paused to preserve both versions.";
  }
});

$("summaryBtn").addEventListener("click", () => {
  const text = $("notes").value + "\n" + $("transcript").value;
  if (!text.trim()) { $("recState").textContent = "Write notes or add a transcript first, then make the summary."; return; }
  renderList("summary", summarizeLocal(text));
  renderList("decisions", extractDecisions(text));
  renderList("actions", extractActions(text));
  const used = new Set([...summarizeLocal(text), ...extractDecisions(text), ...extractActions(text)]);
  const details = text.split(/[.!?\n]+/).map((x) => x.trim()).filter((x) => x.length > 25 && !used.has(x)).slice(0, 8);
  renderList("details", details);
  autoSave();
});

// Live writing where the browser supports it. Honest limit: quality varies,
// Urdu needs a supported browser/voice model; paste transcript always works.
let recognition = null;
$("consent").addEventListener("change", () => {
  if (!$("consent").checked && recognition) {
    recognition.abort(); recognition = null;
    $("transcribeBtn").textContent = "Start live notes";
    $("recState").textContent = "Live notes stopped because consent was withdrawn.";
  }
});
$("transcribeBtn").addEventListener("click", () => {
  const gate = consentGate($("consent").checked);
  if (!gate.ok && !recognition) { $("recState").textContent = gate.reason; return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    $("recState").textContent = "Live notes are not supported in this browser. Paste the transcript instead, or open this page in Chrome.";
    return;
  }
  if (recognition) {
    recognition.stop();
    recognition = null;
    $("transcribeBtn").textContent = "Start live notes";
    $("recState").textContent = "Live notes stopped.";
    return;
  }
  recognition = new SR();
  const active = recognition;
  recognition.lang = $("lang").value;
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.onresult = (e) => {
    if (recognition !== active || !$("consent").checked) return;
    for (let i = e.resultIndex; i < e.results.length; i++) { const result = e.results[i];
      if (result.isFinal) $("transcript").value += result[0].transcript.trim() + "\n";
    }
    autoSave();
  };
  recognition.onerror = (e) => { $("recState").textContent = e.error === "not-allowed" ? "Microphone blocked. Allow microphone permission, then start live notes again." : "Live notes error: " + e.error; };
  recognition.onend = () => { if(recognition===active){recognition = null; $("transcribeBtn").textContent = "Start live notes";} };
  try { recognition.start(); } catch (e) { recognition = null; $("recState").textContent = "Live notes could not start: " + e.message; return; }
  $("transcribeBtn").textContent = "Stop live notes";
  $("recState").textContent = "Live notes on (" + ($("lang").value === "ur-PK" ? "Urdu" : "English") + "). Speak now. Browser speech service may process audio; no bot joins the call.";
});

// Protected actions stay unavailable until the private device wrapping
// provider and backend's atomic approval-consumption path are connected.
// No old identity-derived backup queue is uploaded or deleted.
for (const id of ["driveAuto","driveBtn","exportBtn","importFile","deleteBtn","shareBtn","restoreBtn"]) $(id).disabled = true;
$("vaultState").textContent = "Protected Drive, export, share, restore and delete actions are awaiting verified device integration. Older backups are preserved but must not be treated as securely encrypted.";

$("login96Btn").addEventListener("click", () => {
  const url = sharedLoginUrl(SHARED_96_AUTH_ORIGIN, location.href);
  if (!url) {
    $("authState").textContent = "Shared 96 login is being connected. No separate signup or passphrase will be asked here.";
    return;
  }
  location.href = url;
});
$("signOut96Btn").addEventListener("click", signOut96);
refreshAuthState();
loadLocal();

// Installable app shell. Meeting data is never cached by the service worker.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  $("installBtn").hidden = false;
});
$("installBtn").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $("installBtn").hidden = true;
});
