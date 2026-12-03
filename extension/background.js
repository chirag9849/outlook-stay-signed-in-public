// Outlook Stay Signed In: background service worker.
// Holds the saved settings, encrypts the password at rest, hands credentials
// only to Microsoft sign-in pages, and signs you in when the browser starts.

const LOGIN_HOSTS = new Set([
  "login.microsoftonline.com",
  "login.microsoft.com",
  "login.live.com",
]);

const DEFAULTS = {
  enabled: true,
  email: "",
  outlookUrl: "https://outlook.cloud.microsoft/mail/",
  signInOnStartup: true,
  staySignedIn: true,
};

// ---------- password encryption (AES-GCM, key never leaves the browser) ----------
// The key is a non-extractable CryptoKey kept in this extension's IndexedDB,
// so the password is never written to disk as plain text.

function openKeyDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("oss-keys", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getKey() {
  const db = await openKeyDb();
  const existing = await new Promise((resolve, reject) => {
    const r = db.transaction("keys").objectStore("keys").get("main");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  await new Promise((resolve, reject) => {
    const tx = db.transaction("keys", "readwrite");
    tx.objectStore("keys").put(key, "main");
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  return key;
}

// Built in pieces: spreading a very long password into one call would overflow the stack.
function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function encrypt(text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await getKey(),
    new TextEncoder().encode(text)
  );
  return { iv: toB64(iv), data: toB64(data) };
}

async function decrypt(blob) {
  if (!blob) return "";
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(blob.iv) },
    await getKey(),
    fromB64(blob.data)
  );
  return new TextDecoder().decode(plain);
}

// ---------- settings ----------

// One line for the "Last activity" box on the settings page.
const note = (text) => chrome.storage.local.set({ lastEvent: { at: new Date().toISOString(), text } });

// While sign-in is paused after a rejected password, the toolbar icon shows "!" and
// its tooltip says why, so the pause is never silent. Nothing shows otherwise.
async function showPause() {
  const { rejected } = await chrome.storage.local.get("rejected");
  await chrome.action.setBadgeText({ text: rejected ? "!" : "" });
  if (rejected) await chrome.action.setBadgeBackgroundColor({ color: "#b91c1c" });
  await chrome.action.setTitle({
    title: rejected
      ? "Outlook Stay Signed In: paused, Microsoft rejected the saved password. Click to open settings and save the new one."
      : "Outlook Stay Signed In: settings",
  });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "rejected" in changes) showPause().catch(() => {});
});

async function loadSettings() {
  const stored = await chrome.storage.local.get(["settings", "secret", "rejected"]);
  return {
    settings: { ...DEFAULTS, ...(stored.settings || {}) },
    // After Microsoft rejects the saved password, act as if none is saved until a new
    // one is saved (or it is forgotten), so the rejected one is never sent again.
    secret: stored.rejected ? null : stored.secret || null,
    rejected: stored.rejected || null,
  };
}

// ---------- sign in when the browser starts ----------
//
// About a second after the browser starts:
// 1. Sign in in a hidden background tab, then close it. Nothing appears on
//    screen and your tabs are never switched. (Microsoft's page normally stalls
//    in hidden tabs because it waits for animations that hidden tabs never play;
//    the sign-in page script finishes those animations for it.)
// 2. Only if that hidden tab still gets stuck, fall back to a small corner
//    popup that doesn't take focus.
// Afterwards, any tab that was sitting on Microsoft's sign-in page (e.g. one
// the browser restored) is reloaded so it finishes with the new session.
// If Microsoft needs you (phone approval, wrong password), the tab is shown.

const hostOf = (t) => {
  try {
    return new URL(t.url || t.pendingUrl || "").host;
  } catch {
    return "";
  }
};
const isSignOutPage = (t) => /logout|logoff|signout/i.test(t.url || t.pendingUrl || "");

const HIDDEN_STALL_MS = 8000; // hidden tab: no progress this long = try the popup
const POPUP_STALL_MS = 3000; // popup: no progress this long while unfocused = focus it
const GIVE_UP_MS = 8000; // no progress this long even when shown = give up
const OVERALL_MS = 60000; // normal cap; extended while waiting for MFA
const MFA_MS = 5 * 60 * 1000;

let startupRunning = false;
// Tab used for the automatic sign-in; the sign-in page there blocks typing
// while it fills in your details.
let autoTabId = null;
// Per tab: what the sign-in page last reported.
const tabStates = new Map(); // tabId -> "mfa" | "stopped" | "acting:<step>"

async function signInOnStartup() {
  if (startupRunning) return;
  startupRunning = true;
  try {
    const { settings, secret, rejected } = await loadSettings();
    if (settings.enabled && settings.signInOnStartup && rejected) {
      await note("Start-up sign-in skipped: paused because Microsoft rejected the saved password. Save the new one here.");
      return;
    }
    if (!settings.enabled || !settings.signInOnStartup || !settings.email || !secret) return;

    let target;
    try {
      target = new URL(settings.outlookUrl);
    } catch {
      return;
    }

    // On a laptop the browser can open before Wi-Fi connects: wait (up to 2 minutes)
    // for the internet instead of signing in to a "no internet" page.
    if (!(await waitForInternet(2 * 60 * 1000))) return;

    // Tabs already stuck on Microsoft's sign-in page; reloaded once we're signed in.
    const waiting = (await chrome.tabs.query({})).filter(
      (t) => LOGIN_HOSTS.has(hostOf(t)) && !isSignOutPage(t)
    );
    const done = () => {
      for (const t of waiting) chrome.tabs.reload(t.id).catch(() => {});
    };

    // 1. Hidden background tab.
    let win;
    try {
      win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    } catch {}
    const hidden = await chrome.tabs.create({
      url: target.href,
      active: false,
      ...(win?.id != null ? { windowId: win.id } : {}),
    });
    autoTabId = hidden.id;
    let returnTo = null; // your tab, if we had to show ours (MFA)
    const r1 = await watchSignIn(hidden.id, target.host, {
      stallMs: HIDDEN_STALL_MS,
      onStall: "return",
      show: async () => {
        const [current] = await chrome.tabs.query({ active: true, windowId: hidden.windowId });
        if (current && current.id !== hidden.id) returnTo = current.id;
        await chrome.tabs.update(hidden.id, { active: true }).catch(() => {});
        await chrome.windows.update(hidden.windowId, { focused: true }).catch(() => {});
      },
    });
    if (r1 === "ok") {
      if (returnTo != null) await chrome.tabs.update(returnTo, { active: true }).catch(() => {});
      await chrome.tabs.remove(hidden.id).catch(() => {});
      await note("Signed in when the browser started (hidden tab, now closed).");
      return done();
    }
    if (r1 === "failed") return; // shown on screen with Microsoft's message
    await chrome.tabs.remove(hidden.id).catch(() => {}); // stalled: try the popup

    // 2. Fallback: small corner popup that doesn't take focus.
    const popupOptions = { url: target.href, type: "popup", focused: false };
    let popup;
    try {
      popup = await chrome.windows.create({ ...popupOptions, ...(await cornerOfScreen(460, 560)) });
    } catch {
      // The corner was off the screen (browser window partly off-screen): let the browser place it.
      popup = await chrome.windows.create({ ...popupOptions, width: 460, height: 560 });
    }
    const tabId = popup.tabs?.[0]?.id;
    if (tabId == null) return;
    autoTabId = tabId;
    const r2 = await watchSignIn(tabId, target.host, {
      stallMs: POPUP_STALL_MS,
      onStall: "show",
      show: () => chrome.windows.update(popup.id, { focused: true }).catch(() => {}),
    });
    if (r2 === "ok") {
      await chrome.windows.remove(popup.id).catch(() => {});
      await note("Signed in when the browser started (corner window, now closed).");
      done();
    }
    // If it failed, the popup stays open and focused so Microsoft's message is visible.
  } catch (e) {
    await note("Start-up sign-in stopped: " + String(e?.message || e).slice(0, 150)).catch(() => {});
  } finally {
    autoTabId = null;
    startupRunning = false;
  }
}

// Resolves true once the computer is online (checks every 2s), false on timeout.
async function waitForInternet(maxMs) {
  const deadline = Date.now() + maxMs;
  while (!navigator.onLine) {
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 2000));
    await chrome.runtime.getPlatformInfo().catch(() => {}); // keeps the worker awake
  }
  return true;
}

// Bottom-right corner of the browser window you're using (or a safe default).
async function cornerOfScreen(width, height) {
  try {
    const w = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    if (w && w.width && w.height) {
      return {
        width,
        height,
        left: Math.max(0, w.left + w.width - width - 16),
        top: Math.max(0, w.top + w.height - height - 16),
      };
    }
  } catch {}
  return { width, height };
}

// Watches a sign-in. Returns "ok" once it has landed on Outlook, "stalled" if
// it stopped making progress (only with onStall: "return"), or "failed".
//  show():  puts the sign-in on screen (for MFA, errors, or onStall: "show").
async function watchSignIn(tabId, outlookHost, { stallMs, onStall, show }) {
  const start = Date.now();
  let deadline = start + OVERALL_MS;
  let mfaExtended = false;
  let sawLogin = false;
  let settled = 0;
  let shown = false;
  let lastUrl = "";
  let lastState = "";
  let lastProgress = start;
  tabStates.delete(tabId);

  const showOnce = async () => {
    if (shown) return;
    shown = true;
    await show();
  };

  try {
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500));
      let t;
      try {
        t = await chrome.tabs.get(tabId);
      } catch {
        return "failed"; // closed
      }

      const url = t.url || t.pendingUrl || "";
      const state = tabStates.get(tabId) || "";
      if (url !== lastUrl || state !== lastState) {
        lastUrl = url;
        lastState = state;
        lastProgress = Date.now();
      }

      if (state === "stopped") {
        await showOnce(); // wrong password etc.: show it
        return "failed";
      }
      if (state === "mfa") {
        await showOnce(); // needs your phone approval: show it and wait
        if (!mfaExtended) {
          deadline = Math.max(deadline, Date.now() + MFA_MS);
          mfaExtended = true;
        }
      }

      const host = hostOf(t);
      if (LOGIN_HOSTS.has(host)) {
        sawLogin = true;
        settled = 0;
      } else if ((host === outlookHost || OUTLOOK_HOSTS.has(host)) && t.status === "complete") {
        // Any Outlook address counts: Microsoft forwards some of them to another
        // (for example outlook.office.com to outlook.cloud.microsoft).
        settled++;
        // Outlook can bounce to sign-in shortly after loading, so wait a bit
        // longer if we haven't seen the sign-in page yet. (Ticks are 0.5s.)
        if (settled >= (sawLogin ? 3 : 8)) return "ok";
      } else {
        settled = 0;
      }

      const idle = Date.now() - lastProgress;
      // Only Microsoft's sign-in page stalls; a tab already on Outlook is fine.
      if (!shown && idle > stallMs && LOGIN_HOSTS.has(host)) {
        if (onStall === "return") return "stalled";
        await showOnce();
        lastProgress = Date.now();
      } else if (shown && state !== "mfa" && idle > GIVE_UP_MS) {
        return "failed";
      }
    }
    return shown ? "failed" : "stalled";
  } finally {
    tabStates.delete(tabId);
  }
}

chrome.runtime.onStartup.addListener(() => {
  showPause().catch(() => {});
  // A short pause so the browser has restored its windows and tabs first.
  setTimeout(signInOnStartup, 1000);
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") chrome.runtime.openOptionsPage();
  showPause().catch(() => {});
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// ---------- messages ----------

const OUTLOOK_HOSTS = new Set([
  "outlook.cloud.microsoft",
  "outlook.office.com",
  "outlook.office365.com",
  "outlook.live.com",
]);

function senderIsWatchedPage(sender) {
  try {
    const u = new URL(sender.tab?.url || sender.url || "");
    return (
      u.protocol === "https:" &&
      (LOGIN_HOSTS.has(u.host) || OUTLOOK_HOSTS.has(u.host)) &&
      sender.id === chrome.runtime.id
    );
  } catch {
    return false;
  }
}

// ---------- stuck "Hang on… / Trying to sign you in" pages ----------
// 1st time a tab gets stuck: press Back once (the page before signs you in).
//   If that leads nowhere (dead end, or nothing happens for 1.5s), load Outlook fresh.
// 2nd time within 2 minutes: load Outlook fresh.
// 3rd time within 2 minutes: stop, so it can never loop.
const stuckTimes = new Map(); // tabId -> [timestamps]

async function handleStuck(msg, sender) {
  const tabId = sender.tab?.id;
  const { settings } = await loadSettings();
  if (tabId == null || !settings.enabled) return { ok: false };

  const now = Date.now();
  const recent = (stuckTimes.get(tabId) || []).filter((t) => now - t < 2 * 60 * 1000);
  recent.push(now);
  stuckTimes.set(tabId, recent);

  const action = recent.length === 1 ? "back" : recent.length === 2 ? "reload" : "none";
  const what =
    action === "back" ? "pressed Back" : action === "reload" ? "reloaded Outlook" : "stopped (stuck 3 times)";
  await chrome.storage.local.set({
    lastEvent: {
      at: new Date().toISOString(),
      text: `Stuck page for 3s, ${what}. Page said: "${String(msg.text).slice(0, 120)}" at ${String(msg.url).slice(0, 120)}`,
    },
  });

  if (action === "back") watchAfterBack(tabId, settings.outlookUrl);
  return { ok: true, action, url: settings.outlookUrl };
}

// After pressing Back, check the tab every half second (for up to 20s):
//  - reached Outlook                      -> done
//  - waiting for phone approval           -> leave it to you
//  - landed somewhere that isn't sign-in or Outlook (e.g. a blank tab)
//                                         -> reload Outlook straight away
//  - on the sign-in page and moving along -> let it finish
//  - nothing changed for 1.5 seconds      -> reload Outlook
async function watchAfterBack(tabId, outlookUrl) {
  const QUIET_MS = 1500;
  const start = Date.now();
  let lastSeen = "";
  let lastChange = start;
  await new Promise((r) => setTimeout(r, 800)); // let Back happen
  while (Date.now() - start < 20000) {
    if ((stuckTimes.get(tabId) || []).length !== 1) return; // stuck again: handled there
    let t;
    try {
      t = await chrome.tabs.get(tabId);
    } catch {
      return; // tab closed
    }
    const state = tabStates.get(tabId) || "";
    if (state === "mfa") return;
    const host = hostOf(t);
    if (OUTLOOK_HOSTS.has(host) && /outlook/i.test(t.title || "") && t.status === "complete") return;

    const seen = `${t.url}|${t.status}|${state}`;
    if (seen !== lastSeen) {
      lastSeen = seen;
      lastChange = Date.now();
    }
    const deadEnd = !LOGIN_HOSTS.has(host) && !OUTLOOK_HOSTS.has(host) && t.status === "complete";
    if (deadEnd || Date.now() - lastChange > QUIET_MS) {
      await chrome.tabs.update(tabId, { url: outlookUrl }).catch(() => {});
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

function senderIsLoginPage(sender) {
  try {
    const u = new URL(sender.tab?.url || sender.url || "");
    return u.protocol === "https:" && LOGIN_HOSTS.has(u.host) && sender.id === chrome.runtime.id;
  } catch {
    return false;
  }
}

function senderIsOptionsPage(sender) {
  return sender.id === chrome.runtime.id && (sender.url || "").startsWith(chrome.runtime.getURL(""));
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg?.type === "getCredentials") {
      if (!senderIsLoginPage(sender)) return sendResponse({ ok: false });
      const { settings, secret, rejected } = await loadSettings();
      if (settings.enabled && rejected) return sendResponse({ ok: false, paused: true });
      if (!settings.enabled || !settings.email || !secret) return sendResponse({ ok: false });
      let password;
      try {
        password = await decrypt(secret);
      } catch {
        // The key that encrypted it is gone (extension data cleared or the profile moved).
        await note("The saved password can't be read any more. Enter it again and click Save.");
        return sendResponse({ ok: false, unreadable: true });
      }
      return sendResponse({
        ok: true,
        email: settings.email,
        password,
        staySignedIn: settings.staySignedIn,
        guardTyping: sender.tab?.id != null && sender.tab.id === autoTabId,
      });
    }

    if (msg?.type === "getSettings") {
      if (!senderIsOptionsPage(sender)) return sendResponse({ ok: false });
      const { settings, secret, rejected } = await loadSettings();
      const { lastEvent } = await chrome.storage.local.get("lastEvent");
      return sendResponse({ ok: true, settings, hasPassword: !!secret, rejected, lastEvent: lastEvent || null });
    }

    if (msg?.type === "saveSettings") {
      if (!senderIsOptionsPage(sender)) return sendResponse({ ok: false });
      const next = { ...DEFAULTS };
      for (const k of Object.keys(DEFAULTS)) if (k in msg.settings) next[k] = msg.settings[k];
      next.email = String(next.email || "").trim();
      const update = { settings: next };
      if (typeof msg.password === "string" && msg.password.length) {
        update.secret = await encrypt(msg.password);
        await chrome.storage.local.remove("rejected"); // a new password ends the pause
      }
      await chrome.storage.local.set(update);
      return sendResponse({ ok: true });
    }

    if (msg?.type === "forgetPassword") {
      if (!senderIsOptionsPage(sender)) return sendResponse({ ok: false });
      await chrome.storage.local.remove(["secret", "rejected"]);
      return sendResponse({ ok: true });
    }

    if (msg?.type === "openOutlookNow") {
      if (!senderIsOptionsPage(sender)) return sendResponse({ ok: false });
      const { settings, secret, rejected } = await loadSettings();
      // Say so when nothing will sign in, instead of promising the inbox.
      const notReady = !settings.enabled
        ? "auto sign-in is off."
        : rejected
          ? "it is paused because Microsoft rejected the saved password. Enter the new one and click Save."
          : !settings.email || !secret
            ? "no email or password is saved yet."
            : "";
      await chrome.tabs.create({ url: settings.outlookUrl, active: true });
      await note(`Opened ${settings.outlookUrl} from settings.` + (notReady ? ` Not signing in: ${notReady}` : ""));
      return sendResponse({ ok: true, notReady });
    }

    if (msg?.type === "state") {
      if (!senderIsLoginPage(sender)) return sendResponse({ ok: false });
      const st = String(msg.state || "");
      if (sender.tab?.id != null && (st === "mfa" || st === "stopped" || st.startsWith("acting:"))) {
        tabStates.set(sender.tab.id, st);
      }
      return sendResponse({ ok: true });
    }

    if (msg?.type === "stuck") {
      if (!senderIsWatchedPage(sender)) return sendResponse({ ok: false });
      return sendResponse(await handleStuck(msg, sender));
    }

    if (msg?.type === "passwordRejected") {
      if (!senderIsLoginPage(sender)) return sendResponse({ ok: false });
      // The page's own note (sent as a "log" message) goes to Last activity.
      await chrome.storage.local.set({ rejected: { at: new Date().toISOString() } });
      return sendResponse({ ok: true });
    }

    if (msg?.type === "log") {
      if (!senderIsLoginPage(sender)) return sendResponse({ ok: false });
      await chrome.storage.local.set({
        lastEvent: { at: new Date().toISOString(), text: String(msg.text).slice(0, 200) },
      });
      return sendResponse({ ok: true });
    }

    sendResponse({ ok: false });
  })().catch((e) => {
    // Always answer, so a page never waits for ever; the settings page shows the reason.
    try {
      sendResponse({ ok: false, error: String(e?.message || e).slice(0, 150) });
    } catch {}
  });
  return true; // async response
});
