const $ = (id) => document.getElementById(id);
const BOOLS = ["enabled", "signInOnStartup", "staySignedIn"];
const PAUSED = "Paused: Microsoft rejected the saved password. Enter the new one and click Save.";

function setStatus(text, tone = "ok") {
  $("status").textContent = text;
  $("status").className = tone;
}

function send(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
}

async function load() {
  const res = await send({ type: "getSettings" });
  if (!res?.ok) {
    setStatus("Couldn't load settings.", "warn");
    return null;
  }
  const s = res.settings;
  $("email").value = s.email;
  $("outlookUrl").value = s.outlookUrl;
  for (const k of BOOLS) $(k).checked = !!s[k];
  personalHint();
  $("password").placeholder = res.hasPassword ? "•••••••• (saved, leave blank to keep)" : "Enter your password";
  $("password").required = !res.hasPassword;
  if (res.rejected) setStatus(PAUSED, "warn");
  if (res.lastEvent) {
    $("last").textContent = new Date(res.lastEvent.at).toLocaleString() + ": " + res.lastEvent.text;
  }
  return res;
}

// A personal address (outlook.com, hotmail, live, msn) with the work Outlook address:
// show a hint. Never change the address by itself.
const WORK_DEFAULT = "https://outlook.cloud.microsoft/mail/";
const PERSONAL = /@(outlook\.com|hotmail\.[a-z.]+|live\.[a-z.]+|msn\.com)$/i;
function personalHint() {
  $("personalHint").hidden = !(PERSONAL.test($("email").value.trim()) && $("outlookUrl").value.trim() === WORK_DEFAULT);
}
for (const id of ["email", "outlookUrl"]) $(id).addEventListener("input", personalHint);

// Typed into the form but not saved yet.
let dirty = false;
$("form").addEventListener("input", () => (dirty = true));

let lastError = "";
// Saves the form. Returns the reloaded settings, or null if saving failed.
async function save() {
  const settings = { email: $("email").value.trim(), outlookUrl: $("outlookUrl").value.trim() };
  for (const k of BOOLS) settings[k] = $(k).checked;
  const res = await send({ type: "saveSettings", settings, password: $("password").value });
  lastError = res?.error || "";
  if (!res?.ok) return null;
  $("password").value = "";
  dirty = false;
  return (await load()) || {};
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await save();
  if (!res) setStatus("Save failed." + (lastError ? " " + lastError : ""), "warn");
  else if (res.rejected) setStatus(PAUSED, "warn");
  else setStatus("Saved.");
});

$("forget").addEventListener("click", async () => {
  await send({ type: "forgetPassword" });
  setStatus("Password removed.", "warn");
  load();
});

$("test").addEventListener("click", async () => {
  // Opens Outlook with the SAVED settings, as it always has. Anything typed but not
  // saved is not used: say so, so the test is never a surprise.
  const res = await send({ type: "openOutlookNow" });
  const unsaved = dirty ? " (What you typed is not saved yet: click Save to use it.)" : "";
  if (!res?.ok) setStatus("Couldn't open Outlook.", "warn");
  else if (res.notReady) setStatus("Opened Outlook, but it won't sign in by itself: " + res.notReady + unsaved, "warn");
  else if (unsaved) setStatus("Opened Outlook with your saved settings." + unsaved, "warn");
  else setStatus("Opened Outlook in a new tab. You should end up in your inbox; Last activity shows what happened.");
});

// Keep "Last activity" current while this page is open.
chrome.storage.onChanged.addListener((changes, area) => {
  const ev = area === "local" && changes.lastEvent?.newValue;
  if (ev) $("last").textContent = new Date(ev.at).toLocaleString() + ": " + ev.text;
});

load();
