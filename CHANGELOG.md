# Changelog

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
