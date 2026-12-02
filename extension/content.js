// Outlook Stay Signed In: runs on Microsoft sign-in pages only.
// Watches the page, works out which step of the sign-in it is on, and does
// that one step: pick your account, type your email, type your password,
// or answer "Yes" to "Stay signed in?". It never touches MFA prompts and
// stops after a wrong-password error so it can't lock your account.

(() => {
  if (window.__ossLoaded) return;
  window.__ossLoaded = true;

  const TAG = "[Outlook Stay Signed In]";
  const POLL_MS = 600;
  const GIVE_UP_AFTER_MS = 3 * 60 * 1000;
  const MAX_PASSWORD_TRIES = 2; // per 10 minutes, per tab
  const TRY_WINDOW_MS = 10 * 60 * 1000;

  let creds = null;
  let lastActionKey = "";
  let lastActionAt = 0;
  let stopped = false;
  const startedAt = Date.now();

  // ---------- helpers ----------

  const $all = (sel) => Array.from(document.querySelectorAll(sel));

  function visible(el) {
    if (!el || el.closest("[aria-hidden='true']")) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  }

  const firstVisible = (sel) => $all(sel).find(visible) || null;
  const textOf = (el) => (el?.innerText || el?.value || el?.textContent || "").trim();

  function headingText() {
    return $all("h1, [role='heading'], #loginHeader, .title")
      .filter(visible)
      .map(textOf)
      .join(" | ")
      .toLowerCase();
  }

  function setValue(input, value) {
    input.focus();
    const proto = Object.getPrototypeOf(input);
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    for (const type of ["input", "change", "keyup"]) {
      input.dispatchEvent(new Event(type, { bubbles: true }));
    }
  }

  function primaryButton(preferTexts = []) {
    const candidates = $all(
      "#idSIButton9, button[data-testid='primaryButton'], button[type='submit'], input[type='submit']"
    ).filter((b) => visible(b) && !b.disabled);
    if (preferTexts.length) {
      const byText = candidates.find((b) =>
        preferTexts.some((t) => textOf(b).toLowerCase() === t)
      );
      if (byText) return byText;
    }
    return candidates[0] || null;
  }

  function banner(text, tone = "info") {
    let el = document.getElementById("__oss_banner");
    if (!el) {
      el = document.createElement("div");
      el.id = "__oss_banner";
      el.style.cssText =
        "position:fixed;top:12px;right:12px;z-index:2147483647;max-width:340px;" +
        "font:13px/1.4 'Segoe UI',system-ui,sans-serif;padding:10px 14px;border-radius:8px;" +
        "box-shadow:0 4px 16px rgba(0,0,0,.18);color:#fff;cursor:pointer";
      el.title = "Click to hide";
      el.addEventListener("click", () => el.remove());
      document.documentElement.appendChild(el);
    }
    const bg = tone === "warn" ? "#b45309" : tone === "error" ? "#b91c1c" : "#0f6cbd";
    const msg = "Outlook Stay Signed In: " + text;
    // Only touch the DOM when something changed, or the page watcher would loop.
    if (el.textContent !== msg) el.textContent = msg;
    if (el.dataset.tone !== tone) {
      el.dataset.tone = tone;
      el.style.background = bg;
    }
  }

  function log(text) {
    console.info(TAG, text);
    try {
      chrome.runtime.sendMessage({ type: "log", text });
    } catch {}
  }

  let reportedState = "";
  function report(state) {
    if (reportedState === state) return;
    reportedState = state;
    try {
      chrome.runtime.sendMessage({ type: "state", state });
    } catch {}
  }

  // In the extension's own sign-in popup, block your typing while it fills in
  // your details, so stray keystrokes can't end up in the password box.
  let guarding = false;
  function startTypingGuard() {
    guarding = true;
    const block = (e) => {
      if (!guarding || !e.isTrusted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    for (const type of ["keydown", "keypress", "keyup", "beforeinput", "paste", "drop"]) {
      window.addEventListener(type, block, true);
    }
  }

  function stop(text, tone) {
    guarding = false; // let you act on the page (wrong password, other account…)
    stopped = true;
    banner(text, tone);
    log(text);
    report("stopped");
  }

  // Remember password attempts per tab so a wrong password can't loop.
  function passwordTriesRecent() {
    try {
      const arr = JSON.parse(sessionStorage.getItem("__oss_pw_tries") || "[]");
      return arr.filter((t) => Date.now() - t < TRY_WINDOW_MS);
    } catch {
      return [];
    }
  }
  function notePasswordTry() {
    const arr = passwordTriesRecent();
    arr.push(Date.now());
    try {
      sessionStorage.setItem("__oss_pw_tries", JSON.stringify(arr));
    } catch {}
  }

  // Do each step once; if the page hasn't moved on after 6s, allow a retry.
  function once(key, fn) {
    if (key === lastActionKey && Date.now() - lastActionAt < 6000) return;
    lastActionKey = key;
    lastActionAt = Date.now();
    report("acting:" + key + ":" + lastActionAt); // tells the background it's progressing
    fn();
  }

  // ---------- hidden tabs ----------
  // Between steps, Microsoft's page fades a "working…" overlay in and out and
  // waits for that animation to end. A tab that isn't on screen never plays
  // animations, so the page would wait forever (first seen in Brave; any
  // Chromium browser can do this). When the tab is hidden, jump each animation
  // to its end and send the "ended" event the page is waiting for. Tabs on screen are left alone.
  function finishAnimationsIfHidden() {
    if (!document.hidden || typeof document.getAnimations !== "function") return;
    for (const a of document.getAnimations()) {
      try {
        if (a.playState !== "running" && a.playState !== "paused") continue;
        const timing = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
        if (!timing || timing.iterations === Infinity) continue; // spinners loop forever
        const target = a.effect.target;
        a.finish();
        if (!target) continue;
        const elapsedTime = (Number(timing.activeDuration) || 0) / 1000;
        if (typeof CSSTransition !== "undefined" && a instanceof CSSTransition) {
          target.dispatchEvent(
            new TransitionEvent("transitionend", { bubbles: true, propertyName: a.transitionProperty, elapsedTime })
          );
        } else if (typeof CSSAnimation !== "undefined" && a instanceof CSSAnimation) {
          target.dispatchEvent(
            new AnimationEvent("animationend", { bubbles: true, animationName: a.animationName, elapsedTime })
          );
        }
      } catch {}
    }
  }

  // ---------- step detection ----------

  function findError() {
    const el = $all(
      "#passwordError, #usernameError, #idTD_Error, .alert-error, [id$='Error'], [role='alert']"
    ).find((e) => visible(e) && textOf(e).length > 3);
    return el ? textOf(el) : "";
  }

  function isMfa() {
    if (
      firstVisible(
        "input[name='otc'], #idDiv_SAOTCAS_Title, #idDiv_SAOTCC_Title, #idDiv_SAOTCS_Title, #idRichContext_DisplaySign"
      )
    )
      return true;
    const h = headingText();
    return /approve sign.?in|enter code|verify your identity|more information required|authenticator|security key|passkey/.test(
      h
    );
  }

  function isKmsi() {
    if (firstVisible("#KmsiDescription, #KmsiCheckboxField")) return true;
    return /stay signed in/.test(headingText());
  }

  function isAccountPicker() {
    if (firstVisible("#tilesHolder, [data-test-id][role='button'] , .tile-container")) return true;
    return /pick an account|choose an account/.test(headingText());
  }

  const emailInput = () =>
    firstVisible("input[name='loginfmt'], input#i0116, input[type='email'], input#usernameEntry");
  const passwordInput = () =>
    firstVisible("input[name='passwd'], input#i0118, input[type='password']");

  function shownIdentity() {
    const el = firstVisible(
      "#displayName, .identity, [data-testid='identityBanner'], #userDisplayName, [data-testid='identity']"
    );
    return el ? textOf(el).toLowerCase() : "";
  }

  // ---------- main loop ----------

  function tick() {
    if (stopped || !creds) return;
    finishAnimationsIfHidden();
    if (Date.now() - startedAt > GIVE_UP_AFTER_MS) return stop("gave up after 3 minutes on this page.", "warn");

    const email = creds.email.toLowerCase();

    const err = findError();
    if (err && (lastActionKey || passwordTriesRecent().length > 0)) {
      return stop("Microsoft showed an error, so auto sign-in paused: “" + err.slice(0, 120) + "”", "error");
    }

    if (isMfa()) {
      guarding = false; // you may need to type a code here
      banner("waiting for you to approve the sign-in (MFA). I don't touch this step.", "warn");
      report("mfa");
      return;
    }

    if (isKmsi()) {
      if (!creds.staySignedIn) return;
      return once("kmsi", () => {
        const yes = primaryButton(["yes"]);
        if (yes) {
          log('answered "Yes" to "Stay signed in?"');
          banner('clicked "Yes" on "Stay signed in?"');
          yes.click();
        }
      });
    }

    const pw = passwordInput();
    if (pw) {
      const who = shownIdentity();
      if (who && !who.includes(email)) {
        return stop("this sign-in is for a different account (" + who + "), so I left it alone.", "warn");
      }
      if (passwordTriesRecent().length >= MAX_PASSWORD_TRIES) {
        return stop("already tried the password twice. Check it in the extension settings.", "error");
      }
      return once("password", () => {
        setValue(pw, creds.password);
        notePasswordTry();
        log("filled password");
        banner("signing you in…");
        setTimeout(() => primaryButton(["sign in", "next"])?.click(), 400);
      });
    }

    const em = emailInput();
    if (em) {
      const current = (em.value || "").trim().toLowerCase();
      if (current && current !== email) {
        return stop("the email box already has a different address, so I left it alone.", "warn");
      }
      return once("email", () => {
        if (!current) setValue(em, creds.email);
        log("filled email");
        banner("entering your email…");
        setTimeout(() => primaryButton(["next"])?.click(), 400);
      });
    }

    if (isAccountPicker()) {
      const tiles = $all(
        "#tilesHolder [role='button'], #tilesHolder .table, [data-test-id], .tile-container [role='button'], [role='listitem'] [role='button'], [role='button']"
      ).filter(visible);
      const mine =
        tiles.find((t) => (t.getAttribute("data-test-id") || "").toLowerCase() === email) ||
        tiles.find((t) => textOf(t).toLowerCase().includes(email));
      if (mine) {
        return once("picker", () => {
          log("picked saved account");
          banner("picking your account…");
          mine.click();
        });
      }
      const other = firstVisible("#otherTile, [data-test-id='otherTile']");
      if (other) {
        return once("picker-other", () => {
          log('chose "Use another account"');
          other.click();
        });
      }
    }
  }

  chrome.runtime.sendMessage({ type: "getCredentials" }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) return; // not set up or switched off
    creds = res;
    if (res.guardTyping) startTypingGuard();
    tick();
    const timer = setInterval(() => {
      if (stopped) return clearInterval(timer);
      tick();
    }, POLL_MS);
    new MutationObserver((records) => {
      // Ignore changes to our own banner.
      if (records.every((r) => r.target.id === "__oss_banner" || r.target.parentElement?.id === "__oss_banner")) return;
      tick();
    }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["style", "class", "aria-hidden"],
    });
  });
})();
