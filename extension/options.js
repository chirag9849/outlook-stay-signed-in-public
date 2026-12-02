const $ = (id) => document.getElementById(id);
const BOOLS = ["enabled", "signInOnStartup", "staySignedIn"];

function setStatus(text, tone = "ok") {
  $("status").textContent = text;
  $("status").className = tone;
}

function send(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
}

async function load() {
  const res = await send({ type: "getSettings" });
  if (!res?.ok) return setStatus("Couldn't load settings.", "warn");
  const s = res.settings;
  $("email").value = s.email;
  $("outlookUrl").value = s.outlookUrl;
  for (const k of BOOLS) $(k).checked = !!s[k];
  $("password").placeholder = res.hasPassword ? "•••••••• (saved, leave blank to keep)" : "Enter your password";
  $("password").required = !res.hasPassword;
  if (res.lastEvent) {
    $("last").textContent = new Date(res.lastEvent.at).toLocaleString() + ": " + res.lastEvent.text;
  }
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const settings = { email: $("email").value.trim(), outlookUrl: $("outlookUrl").value.trim() };
  for (const k of BOOLS) settings[k] = $(k).checked;
  const res = await send({ type: "saveSettings", settings, password: $("password").value });
  $("password").value = "";
  if (res?.ok) {
    setStatus("Saved.");
    load();
  } else setStatus("Save failed.", "warn");
});

$("forget").addEventListener("click", async () => {
  await send({ type: "forgetPassword" });
  setStatus("Password removed.", "warn");
  load();
});

$("test").addEventListener("click", async () => {
  const res = await send({ type: "openOutlookNow" });
  if (res?.ok) setStatus("Opened Outlook in a new tab. You should end up in your inbox; Last activity shows what happened.");
  else setStatus("Couldn't open Outlook.", "warn");
});

// Keep "Last activity" current while this page is open.
chrome.storage.onChanged.addListener((changes, area) => {
  const ev = area === "local" && changes.lastEvent?.newValue;
  if (ev) $("last").textContent = new Date(ev.at).toLocaleString() + ": " + ev.text;
});

load();
