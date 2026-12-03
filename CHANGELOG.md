# Changelog

Releases (v0.x) and the extension's own version (in `extension/manifest.json`) are numbered
separately. Each release names the extension version it ships.

## v0.2.1 (extension 1.7.1) - 2026-12-03
- Fills in a password only when the sign-in page shows exactly the saved address. Before, a
  longer address that contained the saved one (extra letters in front, or an extra domain
  part) also got the saved password. Each piece of text on the page is also checked on its
  own, so a label read out to screen readers just before the address does not stop a sign-in.
- After Microsoft says the saved password is incorrect, sign-in pauses in every tab and at
  every browser start until you save the new password. Before, each new sign-in page and each
  browser start sent the rejected password again. Only Microsoft's wrong-password message, on
  the password step, right after the extension sent the password, starts a pause; any other
  error stops that one tab, as before ("Something went wrong" never counts). A pause is shown on the extension's icon (a red "!"),
  on every Microsoft sign-in page, in Last activity at browser start, and on the settings page.
  A notice that was already on the page before the password was typed (for example "Your
  password expires in 5 days") never starts a pause, however slowly Microsoft answers. A
  sign-in page that is already open stops as soon as another tab starts a pause.
- When the saved password can no longer be read (the browser's extension data was cleared or
  moved), the sign-in page and Last activity say so, instead of doing nothing without a word.
  A very long password now saves instead of leaving Save without an answer.
- Waits the full 5 minutes for a phone approval (MFA) and answers "Stay signed in?" after it.
- Start-up sign-in counts any Outlook address as done (Microsoft forwards some addresses to
  another), so its tab closes at once instead of after a minute plus a corner window.
- The start-up sign-in now says in Last activity that it ran.
- "Open Outlook now" says so when nothing will sign in (auto sign-in off, sign-in paused, or no
  password saved), and reminds you when what you typed is not saved yet. It still uses the
  saved settings, as before.
- The settings page shows a hint when a personal address is paired with the work Outlook
  address.
- The stuck-page check leaves Outlook alone when it shows an email or a new message that says
  "hang on"; before, it pressed Back and a draft could be lost. It no longer reads the whole
  mail page four times a second.
- The corner window falls back to a browser-placed window when the corner is off-screen, and
  a start-up error is written to Last activity.
- test-tab-flipper: shows "Not run" when fewer than two tabs were open at start.
- New end-to-end tests in `tests/e2e/` (made-up sign-in pages, real Chromium), release checks
  in `tools/test_release.py`, and a GitHub Actions workflow that runs the Python tests. Its
  jobs run only in a public repository, never in the private one.
- README: the release zip, Windows and macOS, "Sign in with Microsoft" on other websites, and
  the new wrong-password pause.
- Publish tool: the shared publish_public.py v2. `--check-public` scans the live public repo's
  history, tags and releases; a publish refuses while the old history holds a blocked item;
  personal folder paths are scanned; stand-in rules that match nothing fail.
- Release zip (`tools/build_release_zip.py`): the extension folder plus LICENSE and README.md,
  LF line endings, built from the public copy.

## v0.2.0 - 2026-12-02
- Works and reads the same in any Chromium browser (Chrome, Edge, Brave); install steps for each.
- Extension version 1.7.0: browser-neutral wording, generic email example, a pick-list for the
  work/school or personal Outlook address. No change to how it signs in.
- README rewritten for new users: requirements, what it does, an honest note on what the
  password encryption does and does not protect, permissions, updating, removing,
  troubleshooting, and a screenshot of the settings page.
- "Open Outlook now" now confirms on the settings page and records the step in Last activity,
  and Last activity updates by itself while the settings page is open.
- README covers the Microsoft welcome page that personal accounts may see first, what success
  looks like after "Open Outlook now", and step-by-step use of test-tab-flipper.
- test-tab-flipper: its result page now says "No result yet" instead of showing "undefined".

## v0.1.0 - 2026-12-02
- First repository release of the Brave extension (extension version 1.6.2).
- Signs in to Outlook on Brave start in a hidden tab, with a corner-popup fallback.
- Fills the sign-in page for the saved account; never touches MFA prompts; stops after a wrong password.
- Password stored encrypted (AES-GCM) inside the extension.
- Watchdog for stuck "Trying to sign you in" pages (Back once, then reload, then stop).
- Settings page (account, Outlook address, switches, last activity).
- Includes the test-tab-flipper test helper.
