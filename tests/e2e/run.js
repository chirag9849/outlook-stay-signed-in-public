// End-to-end tests: the real extension in a real Chromium, against fake Microsoft pages.
// Usage: node tests/e2e/run.js [--slow] [case names...]   or   node tests/e2e/run.js --demo
// Needs Node 18+, openssl, and Playwright with its Chromium (see README.md here).
// Nothing reaches Microsoft: every address goes to 127.0.0.1.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const fake = require("./fake_microsoft");

const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const PORT = Number(process.env.OSS_E2E_PORT || 8443);
const REPO = path.resolve(__dirname, "..", "..");
const AT = fake.AT;
const SAVED = "jo" + AT + "contoso.example";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The extension under test: this project's `extension` folder, or OSS_EXT_DIR (for
// example an older version checked out elsewhere, to compare behaviour).
const EXT_SRC = path.resolve(process.env.OSS_EXT_DIR || path.join(REPO, "extension"));
// An older version to update FROM in the update test (OSS_BASELINE_DIR; skipped without it).
const BASELINE_SRC = process.env.OSS_BASELINE_DIR ? path.resolve(process.env.OSS_BASELINE_DIR) : null;

// Chromium does not fire onStartup for an extension loaded from the command line, so the
// tests use a copy of the extension with one line added that lets them call the
// start-up sign-in directly. The extension folder itself is never changed.
function fillCopy(src, dir) {
  fs.cpSync(src, dir, { recursive: true });
  fs.appendFileSync(path.join(dir, "background.js"), "\nglobalThis.__ossTest = { signInOnStartup };\n");
  return dir;
}
const extensionCopy = (src = EXT_SRC) =>
  fillCopy(src, fs.mkdtempSync(path.join(os.tmpdir(), "oss e2e ext "))); // a path with spaces, on purpose

async function launch(ext, profile = fs.mkdtempSync(path.join(os.tmpdir(), "oss-e2e-profile-"))) {
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: !process.env.HEADED,
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      `--host-resolver-rules=MAP * 127.0.0.1:${PORT}, EXCLUDE localhost`,
      "--no-proxy-server",
      "--ignore-certificate-errors",
    ],
  });
  let sw = ctx.serviceWorkers().find((w) => w.url().endsWith("/background.js"));
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().endsWith("/background.js") });
  return { ctx, sw, id: sw.url().split("/")[2], profile };
}

async function openOptions(ctx, id) {
  const p = await ctx.newPage();
  for (let i = 0; ; i++) {
    try {
      await p.goto(`chrome-extension://${id}/options.html`);
      break;
    } catch (e) {
      if (i > 4) throw e; // the extension opens its own settings tab on install
      await sleep(500);
    }
  }
  await p.waitForFunction(() => document.getElementById("outlookUrl").value !== "");
  return p;
}

async function saveSettings(ctx, id, s) {
  const p = await openOptions(ctx, id);
  await p.fill("#email", s.email ?? SAVED);
  await p.fill("#password", s.password ?? "correct-horse");
  if (s.outlookUrl) await p.fill("#outlookUrl", s.outlookUrl);
  for (const k of ["enabled", "signInOnStartup", "staySignedIn"]) {
    const want = s[k] ?? true;
    if ((await p.isChecked("#" + k)) !== want) await p.click("#" + k);
  }
  await p.click("button[type=submit]");
  await p.waitForFunction(() => document.getElementById("status").textContent === "Saved.");
  await p.close();
}

const stored = (sw, key) => sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
const badge = (sw) => sw.evaluate(() => chrome.action.getBadgeText({}));
const events = (kind) => fake.state.events.filter((e) => e.kind === kind);
const banner = (p) => p.evaluate(() => document.getElementById("__oss_banner")?.textContent || "");
const lastEvent = async (sw) => (await sw.evaluate(() => chrome.storage.local.get("lastEvent"))).lastEvent?.text || "";
const windows = (sw) =>
  sw.evaluate(async () => (await chrome.windows.getAll({ populate: true })).map((w) => ({ type: w.type, urls: w.tabs.map((t) => t.url) })));

async function startUp(env) {
  for (const p of env.ctx.pages()) if (p.url().startsWith("chrome-extension://")) await p.close().catch(() => {});
  const mine = await env.ctx.newPage();
  await mine.goto("https://example.test/my-own-tab");
  env.sw.evaluate(() => {
    globalThis.__ossTest.signInOnStartup();
  });
  return mine;
}

const CASES = {
  async signs_in_with_unicode_password(env) {
    fake.state.password = "pä$$wörd 🔑 日本";
    await saveSettings(env.ctx, env.id, { email: "  Jo" + AT + "Contoso.example ", password: fake.state.password });
    const stored = JSON.stringify(await env.sw.evaluate(() => chrome.storage.local.get(null)));
    assert.ok(!stored.includes("wörd"), "password stored as plain text");
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await p.waitForURL(/outlook\.cloud\.microsoft\/mail\/$/, { timeout: 20000 });
    assert.deepStrictEqual(events("password").map((e) => e.ok), [true]);
    assert.deepStrictEqual(events("kmsi").map((e) => e.answer), ["yes"]);
  },

  async wrong_password_is_tried_once(env) {
    await saveSettings(env.ctx, env.id, { password: "not-it" });
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await sleep(8000);
    assert.strictEqual(events("password").length, 1);
    assert.match(await banner(p), /rejected/);
  },

  async rejected_password_is_never_sent_again(env) {
    await saveSettings(env.ctx, env.id, { password: "not-it" });
    for (let i = 0; i < 3; i++) {
      const p = await env.ctx.newPage();
      await p.goto("https://outlook.cloud.microsoft/mail/");
      await sleep(5000);
      await p.close();
    }
    assert.strictEqual(events("password").length, 1, "the rejected password was sent again");
    await startUp(env);
    await sleep(5000);
    assert.strictEqual(events("password").length, 1, "the start-up sign-in sent it again");
    const o = await openOptions(env.ctx, env.id);
    await o.waitForFunction(() => /^Paused/.test(document.getElementById("status").textContent));
    await o.close();
    await saveSettings(env.ctx, env.id, { password: "correct-horse" });
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await p.waitForURL(/outlook\.cloud\.microsoft\/mail\/$/, { timeout: 20000 });
    assert.deepStrictEqual(events("password").map((e) => e.ok), [false, true]);
  },

  async address_after_a_screen_reader_label_still_signs_in(env) {
    // Guard check 3 Dec: the whole text reads "Back" + the address with no space; as in
    // 1.6.2 the saved account still signs in, and another account is still left alone.
    await saveSettings(env.ctx, env.id, {});
    fake.state.start = "password";
    fake.state.identityLabel = "Back";
    fake.state.identity = "majo" + AT + "contoso.example";
    let p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await sleep(2500);
    assert.match(await banner(p), /different account/);
    await p.close();
    assert.deepStrictEqual(events("password"), []);
    fake.state.identity = SAVED;
    p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await p.waitForURL(/outlook\.cloud\.microsoft\/mail\/$/, { timeout: 20000 });
    assert.deepStrictEqual(events("password").map((e) => e.ok), [true]);
  },

  async never_types_into_another_accounts_password_page(env) {
    await saveSettings(env.ctx, env.id, {});
    for (const other of ["majo" + AT + "contoso.example", "jo" + AT + "contoso.example.org", "someone" + AT + "contoso.example"]) {
      fake.state.start = "password";
      fake.state.identity = other;
      const p = await env.ctx.newPage();
      await p.goto("https://login.microsoftonline.com/common/login");
      await sleep(2500);
      assert.match(await banner(p), /different account/, other);
      await p.close();
    }
    assert.deepStrictEqual(events("password"), []);
  },

  async picker_picks_the_exact_account(env) {
    await saveSettings(env.ctx, env.id, {});
    fake.state.start = "picker";
    fake.state.pickerTiles = [{ email: "majo" + AT + "contoso.example" }, { email: SAVED }];
    const p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await sleep(4000);
    assert.deepStrictEqual(events("password").map((e) => e.who), [SAVED]);
    assert.strictEqual(await stored(env.sw, "rejected"), undefined, "the account picker paused sign-in");
  },

  async address_with_an_apostrophe_and_invisible_marks_still_matches(env) {
    const mine = "o'brien" + AT + "contoso.example";
    await saveSettings(env.ctx, env.id, { email: mine });
    fake.state.start = "password";
    fake.state.identity = "‎" + mine + "‎"; // left-to-right marks around it
    const p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await sleep(3000);
    assert.strictEqual(events("password").length, 1, await banner(p));
  },

  async stay_signed_in_off_leaves_the_question_to_you(env) {
    // As in 1.6.2: with the setting off, "Stay signed in?" is left for you to answer.
    await saveSettings(env.ctx, env.id, { staySignedIn: false });
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await p.waitForSelector("#KmsiDescription", { timeout: 20000 });
    await sleep(4000);
    assert.deepStrictEqual(events("kmsi"), []);
    assert.deepStrictEqual(events("password").map((e) => e.ok), [true]);
  },

  async mfa_is_left_to_you(env) {
    await saveSettings(env.ctx, env.id, {});
    fake.state.afterPassword = "mfa";
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await sleep(5000);
    assert.match(await banner(p), /MFA/);
    assert.deepStrictEqual(events("kmsi"), []);
    assert.strictEqual(await stored(env.sw, "rejected"), undefined, "an MFA prompt paused sign-in");
  },

  async stuck_sign_in_page_goes_back(env) {
    await saveSettings(env.ctx, env.id, {});
    fake.state.start = "stuck";
    const p = await env.ctx.newPage();
    await p.goto("https://example.test/before");
    await p.goto("https://login.microsoftonline.com/common/login");
    await sleep(6000);
    assert.match(await lastEvent(env.sw), /pressed Back/);
  },

  async typing_hang_on_in_a_new_email_is_left_alone(env) {
    await saveSettings(env.ctx, env.id, {});
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/?token=ok");
    await p.goto("https://outlook.cloud.microsoft/mail/deeplink/compose");
    await p.click("#body");
    await p.keyboard.type("Hang on, I'll check with the team and come back to you.");
    await sleep(5000);
    assert.match(p.url(), /deeplink\/compose/);
    assert.match(await p.textContent("#body"), /Hang on/);
  },

  async inbox_mentioning_hang_on_is_left_alone(env) {
    await saveSettings(env.ctx, env.id, {});
    fake.state.inboxText = "Re: Hang on, I'll send the slides after lunch. " + "Another message preview. ".repeat(60);
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/?token=ok");
    await p.waitForURL(/\/mail\/$/);
    let moved = 0;
    p.on("framenavigated", (f) => f === p.mainFrame() && moved++);
    await sleep(5000);
    assert.strictEqual(moved, 0);
  },

  async short_hang_on_page_on_outlook_still_counts_as_stuck(env) {
    await saveSettings(env.ctx, env.id, {});
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/?token=ok");
    await p.goto("https://outlook.cloud.microsoft/mail/interstitial");
    await sleep(5000);
    assert.match(await lastEvent(env.sw), /pressed Back/);
  },

  async watchdog_does_not_read_a_large_mail_page(env) {
    // Reading the whole mail app's text 4 times a second cost up to a fifth of a core.
    await saveSettings(env.ctx, env.id, {});
    fake.state.inboxText = "Re: Hang on, more soon";
    fake.state.inboxRows = 5000;
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/?token=ok");
    await p.waitForURL(/\/mail\/$/);
    await sleep(1500);
    const cdp = await env.ctx.newCDPSession(p);
    await cdp.send("Performance.enable");
    const script = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "ScriptDuration").value;
    const a = await script();
    await sleep(5000);
    const used = (await script()) - a;
    assert.ok(used < 0.15, `script time on the mail page: ${used.toFixed(3)} s in 5 s`);
    assert.match(p.url(), /\/mail\/$/);
  },

  async start_up_signs_in_and_closes_its_tab(env) {
    await saveSettings(env.ctx, env.id, {});
    const mine = await startUp(env);
    await sleep(6000);
    assert.strictEqual(events("inbox").length > 0, true);
    assert.strictEqual((await windows(env.sw)).length, 1, "a popup was opened");
    assert.ok(await mine.evaluate(() => document.visibilityState === "visible"), "your tab is still in front");
    assert.ok(!(await windows(env.sw))[0].urls.some((u) => /login|outlook/.test(u)), "sign-in tab left open");
    assert.match(await lastEvent(env.sw), /Signed in when the browser started/);
  },

  async open_outlook_now_uses_the_saved_settings(env) {
    // As in 1.6.2: the button never saves by itself. It now says when typed changes are unsaved.
    await saveSettings(env.ctx, env.id, {});
    const o = await openOptions(env.ctx, env.id);
    await o.fill("#email", "someone.else" + AT + "contoso.example");
    const opened = env.ctx.waitForEvent("page");
    await o.click("#test"); // no Save first
    const p = await opened;
    await p.waitForURL(/outlook\.cloud\.microsoft\/mail\/$/, { timeout: 20000 });
    assert.deepStrictEqual(events("password").map((e) => e.who), [SAVED]);
    assert.match(await o.textContent("#status"), /not saved yet/);
    const s = await stored(env.sw, "settings");
    assert.strictEqual(s.email, SAVED, "the typed email was saved");
  },

  async personal_address_with_the_work_outlook_address_shows_a_hint(env) {
    const o = await openOptions(env.ctx, env.id);
    assert.ok(await o.isHidden("#personalHint"));
    await o.fill("#email", "demo.user" + AT + "hotmail.co.uk");
    assert.ok(await o.isVisible("#personalHint"), "no hint for a personal address");
    await o.fill("#outlookUrl", "https://outlook.live.com/mail/");
    assert.ok(await o.isHidden("#personalHint"), "hint stays after choosing the personal address");
    assert.strictEqual(await o.inputValue("#outlookUrl"), "https://outlook.live.com/mail/");
  },

  async open_outlook_now_warns_when_nothing_will_sign_in(env) {
    await saveSettings(env.ctx, env.id, { enabled: false });
    const o = await openOptions(env.ctx, env.id);
    await o.click("#test");
    await o.waitForFunction(() => /won't sign in by itself: auto sign-in is off/.test(document.getElementById("status").textContent));
    assert.match(await lastEvent(env.sw), /Not signing in/);
  },

  async start_up_with_an_address_microsoft_forwards(env) {
    await saveSettings(env.ctx, env.id, { outlookUrl: "https://outlook.office.com/mail/" });
    fake.state.outlookRedirect = { "outlook.office.com": "outlook.cloud.microsoft" };
    await startUp(env);
    await sleep(8000);
    const w = await windows(env.sw);
    assert.strictEqual(w.length, 1, "a popup was opened");
    assert.ok(!w[0].urls.some((u) => /outlook|login/.test(u)), "sign-in tab still open: " + w[0].urls);
  },

  async start_up_with_stay_signed_in_off(env) {
    // As in 1.6.2: nothing answers "Stay signed in?" for you.
    await saveSettings(env.ctx, env.id, { staySignedIn: false });
    await startUp(env);
    await sleep(15000);
    assert.deepStrictEqual(events("kmsi"), []);
  },

  // ---- the pause after a rejected password: only Microsoft's wrong-password message ----

  async other_errors_after_the_password_do_not_pause(env) {
    await saveSettings(env.ctx, env.id, {});
    fake.state.start = "password";
    fake.state.identity = SAVED;
    fake.state.pwResult = "error";
    for (const text of [
      "Something went wrong. Please try again later.",
      "Please enter the password for your Microsoft account.",
      "Your account has been temporarily locked to prevent unauthorized use. Try again later.",
      "Sorry, we're having trouble verifying your account. Please try again.",
      "We couldn't sign in to your account. Something went wrong. Please try again.",
    ]) {
      fake.state.pwError = text;
      const p = await env.ctx.newPage();
      await p.goto("https://login.microsoftonline.com/common/login");
      await sleep(3000);
      assert.match(await banner(p), /showed an error/, text);
      assert.strictEqual(await stored(env.sw, "rejected"), undefined, "paused by: " + text);
      await p.close();
    }
    // Sign-in still works afterwards, with no new password.
    fake.state.pwResult = null;
    const p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await p.waitForURL(/outlook\.cloud\.microsoft\/mail\/$/, { timeout: 20000 });
    assert.strictEqual(await badge(env.sw), "");
  },

  async a_tenant_notice_does_not_pause(env) {
    // A notice that is on the page from the start (an "alert" with the word password).
    // As in 1.6.2 it may stop this tab; it must never pause sign-in everywhere.
    await saveSettings(env.ctx, env.id, {});
    fake.state.start = "password";
    fake.state.identity = SAVED;
    fake.state.notice = "Your password expires in 5 days. Wrong links in emails? Report them to IT.";
    // Microsoft answers the RIGHT password slowly, so the page still shows the password box
    // and the notice for a few checks after the password was typed.
    fake.state.pwDelayMs = 3000;
    const p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await sleep(6000);
    assert.deepStrictEqual(events("password").map((e) => e.ok), [true]);
    assert.strictEqual(await stored(env.sw, "rejected"), undefined);
    assert.strictEqual(await badge(env.sw), "");
  },

  async a_wrong_password_next_to_a_notice_still_pauses(env) {
    // The notice was there before the password; Microsoft's wrong-password message came after.
    await saveSettings(env.ctx, env.id, { password: "not-it" });
    fake.state.start = "password";
    fake.state.identity = SAVED;
    fake.state.notice = "Your password expires in 5 days. Wrong links in emails? Report them to IT.";
    const p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await sleep(6000);
    assert.strictEqual(events("password").length, 1);
    assert.ok(await stored(env.sw, "rejected"), "not paused");
    assert.match(await banner(p), /account or password is incorrect/);
  },

  async a_pause_reaches_a_page_that_is_already_open(env) {
    // Microsoft's sign-in can change step without loading a new page. A page that read the
    // saved password before another tab found it rejected must not type it afterwards.
    await saveSettings(env.ctx, env.id, {});
    fake.state.start = "unknown";
    const p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await sleep(1500);
    await env.sw.evaluate(() => chrome.storage.local.set({ rejected: { at: new Date().toISOString() } }));
    await sleep(500);
    await p.evaluate((who) => {
      document.querySelector(".box").innerHTML =
        '<div id="displayName" class="identity"><span>' + who + "</span></div>" +
        '<div role="heading" id="loginHeader">Enter password</div>' +
        '<input type="password" name="passwd" id="i0118"><input type="submit" id="idSIButton9" value="Sign in">';
    }, SAVED);
    await sleep(2500);
    assert.strictEqual(await p.inputValue("#i0118"), "", "the password was typed after the pause");
    assert.match(await banner(p), /paused/);
  },

  async an_unreadable_saved_password_is_not_silent(env) {
    // The key that encrypted the password is gone (extension data cleared, profile moved).
    await saveSettings(env.ctx, env.id, {});
    await env.sw.evaluate(() =>
      chrome.storage.local.set({ secret: { iv: "AAAAAAAAAAAAAAAA", data: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" } })
    );
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await sleep(4000);
    assert.deepStrictEqual(events("password"), []);
    assert.match(await banner(p), /can't be read/);
    assert.match(await lastEvent(env.sw), /can't be read/);
  },

  async a_very_long_password_saves(env) {
    const o = await openOptions(env.ctx, env.id);
    await o.fill("#email", SAVED);
    await o.fill("#password", "x".repeat(200000));
    await o.click("button[type=submit]");
    await o.waitForFunction(() => /Saved|Save failed/.test(document.getElementById("status").textContent), null, { timeout: 15000 });
    assert.strictEqual(await o.textContent("#status"), "Saved.");
  },

  async a_slow_page_does_not_pause(env) {
    await saveSettings(env.ctx, env.id, {});
    fake.state.pwDelayMs = 9000; // longer than the 6 s after which a step may be tried again
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await p.waitForURL(/outlook\.cloud\.microsoft\/mail\/$/, { timeout: 40000 });
    assert.ok(events("password").every((e) => e.ok), "a password was refused");
    assert.strictEqual(await stored(env.sw, "rejected"), undefined);
  },

  async an_unknown_page_does_not_pause(env) {
    await saveSettings(env.ctx, env.id, {});
    fake.state.start = "unknown";
    const p = await env.ctx.newPage();
    await p.goto("https://login.microsoftonline.com/common/login");
    await sleep(4000);
    assert.strictEqual(await stored(env.sw, "rejected"), undefined);
    assert.deepStrictEqual(events("password"), []);
  },

  async personal_account_wording_also_pauses(env) {
    await saveSettings(env.ctx, env.id, { password: "not-it" });
    fake.state.pwError = "That password is incorrect for your Microsoft account.";
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await sleep(6000);
    assert.ok(await stored(env.sw, "rejected"), "not paused");
  },

  async a_pause_is_never_silent(env) {
    await saveSettings(env.ctx, env.id, { password: "not-it" });
    const p = await env.ctx.newPage();
    await p.goto("https://outlook.cloud.microsoft/mail/");
    await sleep(6000);
    await p.close();
    // 1. The toolbar icon says so.
    assert.strictEqual(await badge(env.sw), "!");
    // 2. Any Microsoft sign-in page says so, and where to fix it.
    const q = await env.ctx.newPage();
    await q.goto("https://outlook.cloud.microsoft/mail/");
    await sleep(3000);
    assert.match(await banner(q), /paused because Microsoft rejected the saved password.*settings/);
    // 3. A browser start says so in Last activity.
    await startUp(env);
    await sleep(3000);
    assert.match(await lastEvent(env.sw), /Start-up sign-in skipped: paused/);
    // 4. The settings page says so; saving the new password ends the pause.
    const o = await openOptions(env.ctx, env.id);
    await o.waitForFunction(() => /^Paused/.test(document.getElementById("status").textContent));
    await o.close();
    await saveSettings(env.ctx, env.id, { password: "correct-horse" });
    assert.strictEqual(await badge(env.sw), "");
    assert.strictEqual(events("password").length, 1);
  },

  // ---- an update in place: the way his browser sees a pull and a reload ----

  async update_in_place_keeps_password_and_settings(env) {
    if (!BASELINE_SRC) return console.log("  (skipped: set OSS_BASELINE_DIR to an older extension folder)");
    // Same folder path before and after, so the browser keeps the same extension id and data.
    await env.ctx.close();
    fs.rmSync(env.profile, { recursive: true, force: true });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oss e2e update "));
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "oss-e2e-profile-"));
    try {
      fillCopy(BASELINE_SRC, dir);
      let old = await launch(dir, profile);
      const oldVersion = await old.sw.evaluate(() => chrome.runtime.getManifest().version);
      await saveSettings(old.ctx, old.id, {}); // the defaults: work Outlook address, every switch on
      const p = await old.ctx.newPage();
      await p.goto("https://outlook.cloud.microsoft/mail/");
      await p.waitForURL(/outlook\.cloud\.microsoft\/mail\/$/, { timeout: 20000 });
      assert.deepStrictEqual(events("password").map((e) => e.ok), [true], "the old version did not sign in");
      const before = await old.sw.evaluate(() => chrome.storage.local.get(null));
      await old.ctx.close();

      // Replace the folder's files with this version (a "git pull"), same profile.
      for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
      fillCopy(EXT_SRC, dir);
      fake.reset();
      const now = await launch(dir, profile);
      Object.assign(env, now); // closed by the runner
      const newVersion = await now.sw.evaluate(() => chrome.runtime.getManifest().version);
      assert.notStrictEqual(newVersion, oldVersion, "the folder was not updated");
      assert.strictEqual(now.id, old.id, "the extension id changed");
      const after = await now.sw.evaluate(() => chrome.storage.local.get(null));
      assert.deepStrictEqual(after.settings, before.settings, "settings changed");
      assert.deepStrictEqual(after.secret, before.secret, "the saved password changed");
      assert.strictEqual(after.rejected, undefined);
      // The settings page shows the saved password, no re-entry asked.
      const o = await openOptions(now.ctx, now.id);
      assert.match(await o.getAttribute("#password", "placeholder"), /saved, leave blank to keep/);
      assert.strictEqual(await o.inputValue("#outlookUrl"), "https://outlook.cloud.microsoft/mail/");
      for (const k of ["enabled", "signInOnStartup", "staySignedIn"]) assert.ok(await o.isChecked("#" + k), k);
      await o.close();
      // The first browser start signs in exactly as before: hidden tab, password decrypted, "Yes", closed.
      await startUp(now);
      await sleep(8000);
      assert.deepStrictEqual(events("password").map((e) => [e.who, e.ok]), [[SAVED, true]]);
      assert.deepStrictEqual(events("kmsi").map((e) => e.answer), ["yes"]);
      assert.strictEqual((await windows(now.sw)).length, 1, "a popup was opened");
      assert.ok(!(await windows(now.sw))[0].urls.some((u) => /login|outlook/.test(u)), "sign-in tab left open");
      console.log(`  (updated ${oldVersion} -> ${newVersion}, same id ${now.id})`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },

  async start_up_waits_for_a_slow_phone_approval(env) {
    // 3 min 20 s: inside the 5-minute wait for a phone approval. Run with --slow.
    await saveSettings(env.ctx, env.id, {});
    fake.state.afterPassword = "mfa";
    await startUp(env);
    await sleep(200000);
    fake.state.mfaApproved = true;
    await sleep(10000);
    assert.deepStrictEqual(events("kmsi").map((e) => e.answer), ["yes"]);
  },
};
const SLOW = new Set(["start_up_waits_for_a_slow_phone_approval"]);

// --demo: records the quick start on the made-up pages into docs/demo.gif (needs ffmpeg).
async function recordDemo(env) {
  const { execFileSync } = require("child_process");
  const frames = fs.mkdtempSync(path.join(os.tmpdir(), "oss-demo-"));
  const list = [];
  const shot = async (p, seconds) => {
    await p.evaluate(() => {
      if (document.getElementById("__demo_caption")) return;
      const c = document.createElement("div");
      c.id = "__demo_caption";
      c.textContent = "Made-up local test pages, not Microsoft";
      c.style.cssText = "position:fixed;left:0;right:0;bottom:0;padding:6px;text-align:center;" +
        "font:12px system-ui,sans-serif;background:#333;color:#fff;z-index:2147483646";
      document.documentElement.appendChild(c);
    }).catch(() => {});
    const file = path.join(frames, `f${String(list.length).padStart(3, "0")}.png`);
    try {
      await p.screenshot({ path: file });
      list.push({ file, seconds });
    } catch {} // the page was moving on; skip this frame
  };
  const size = { width: 820, height: 520 };
  const o = await openOptions(env.ctx, env.id);
  await o.setViewportSize(size);
  await shot(o, 1.2);
  await o.fill("#email", "demo.user" + AT + "example.com");
  await o.fill("#password", "correct-horse");
  await shot(o, 1.5);
  const opened = env.ctx.waitForEvent("page");
  await o.click("#test");
  const p = await opened;
  await p.setViewportSize(size);
  const until = Date.now() + 15000;
  while (Date.now() < until && !/\/mail\/$/.test(p.url())) {
    await shot(p, 0.3);
    await sleep(30);
  }
  await p.waitForLoadState("load");
  await shot(p, 1.5);
  await o.bringToFront();
  await o.waitForFunction(() => /Stay signed in/.test(document.getElementById("last").textContent));
  await o.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await shot(o, 3.5);
  const concat = path.join(frames, "list.txt");
  fs.writeFileSync(concat, list.map((f) => `file '${f.file}'\nduration ${f.seconds}`).join("\n") + `\nfile '${list.at(-1).file}'\n`);
  const out = path.join(REPO, "docs", "demo.gif");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat,
    "-vf", "fps=8,scale=660:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=bayer",
    "-loop", "0", out]);
  fs.rmSync(frames, { recursive: true, force: true });
  console.log(`wrote ${out} from ${list.length} frames`);
}

(async () => {
  const args = process.argv.slice(2);
  const slow = args.includes("--slow");
  const only = args.filter((a) => !a.startsWith("--"));
  const server = await fake.start(PORT);
  const ext = extensionCopy();
  let failed = 0;
  if (args.includes("--demo")) {
    const env = await launch(ext);
    try {
      await recordDemo(env);
    } finally {
      await env.ctx.close();
      server.close();
      fs.rmSync(ext, { recursive: true, force: true });
      fs.rmSync(env.profile, { recursive: true, force: true });
    }
    return;
  }
  try {
    for (const [name, fn] of Object.entries(CASES)) {
      if (only.length ? !only.includes(name) : SLOW.has(name) && !slow) continue;
      fake.reset();
      const env = await launch(ext);
      const t0 = Date.now();
      try {
        await fn(env);
        console.log(`PASS ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
      } catch (e) {
        failed++;
        console.log(`FAIL ${name}: ${e.message.split("\n")[0]}`);
      } finally {
        await env.ctx.close().catch(() => {});
        fs.rmSync(env.profile, { recursive: true, force: true });
      }
    }
  } finally {
    server.close();
    fs.rmSync(ext, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
})();
