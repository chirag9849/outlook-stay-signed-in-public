// Outlook Stay Signed In: stuck-page watchdog.
// Runs on Microsoft sign-in pages and Outlook. If a "Hang on… / Trying to sign
// you in" page sits there for 3 seconds, asks the background what to do:
// usually press Back once, so the page before it can sign you in normally.
// Never acts on sign-OUT pages.

(() => {
  if (window.__ossWatchdog) return;
  window.__ossWatchdog = true;

  // A normal "Trying to sign you in" moment lasts 1-2 seconds. Anything still
  // there after 3 seconds is treated as stuck. (If a slow sign-in gets caught,
  // going back just makes the extension sign in again from the page before.)
  const STUCK_MS = 3000;
  const CHECK_EVERY_MS = 250;
  const STUCK_TEXT = /\bhang on\b|trying to sign you in|\bsigning you (in|on)\b|\bsign you (in|on)\b/i;
  const SIGN_OUT_TEXT = /sign(ing)? you out|signed out|signing out/i;

  let stuckSince = null;
  let asked = false;

  // A "Trying to sign you in" page is a small page with nothing to type in. Outlook
  // itself (an inbox, a message, a new email) is a large page or has a box you type
  // in, so on Outlook those words are just words in an email, never a stuck page.
  // The cheap checks come first: the mail app's text is never read, which keeps
  // this check from costing CPU on a tab that stays open all day.
  const MAX_ELEMENTS = 1500;
  const SHORT_PAGE_CHARS = 600;
  const ON_LOGIN_HOST = /^login\.(microsoftonline|microsoft|live)\.com$/.test(location.host);
  const hasTypingArea = () =>
    !!document.querySelector("[contenteditable]:not([contenteditable='false']), textarea, [role='textbox']");
  const couldBeStuckHere = () =>
    ON_LOGIN_HOST || (document.getElementsByTagName("*").length <= MAX_ELEMENTS && !hasTypingArea());

  function pageText() {
    const body = document.body;
    if (!body) return "";
    let text = body.innerText || "";
    // Ignore the extension's own "signing you in…" note.
    const banner = document.getElementById("__oss_banner");
    if (banner && banner.innerText) text = text.replace(banner.innerText, "");
    return text.replace(/\s+/g, " ").trim();
  }

  function check() {
    if (asked) return;
    if (/logout|logoff|signout/i.test(location.href) || !couldBeStuckHere()) {
      stuckSince = null;
      return;
    }
    const full = pageText();
    const text = full.slice(0, 300);
    const stuck =
      STUCK_TEXT.test(text) &&
      (ON_LOGIN_HOST || full.length <= SHORT_PAGE_CHARS) &&
      !SIGN_OUT_TEXT.test(text);
    if (!stuck) {
      stuckSince = null;
      return;
    }
    stuckSince ??= Date.now();
    if (Date.now() - stuckSince < STUCK_MS) return;

    asked = true;
    chrome.runtime.sendMessage(
      { type: "stuck", text: text.slice(0, 160), url: location.origin + location.pathname, canGoBack: history.length > 1 },
      (res) => {
        if (chrome.runtime.lastError || !res?.ok) return;
        if (res.action === "back") {
          if (history.length > 1) history.back();
          else if (res.url) location.href = res.url;
        } else if (res.action === "reload" && res.url) {
          location.href = res.url;
        }
      }
    );
  }

  setInterval(check, CHECK_EVERY_MS);
})();
