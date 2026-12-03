# Outlook Stay Signed In

[![Tests](https://github.com/chirag9849/outlook-stay-signed-in-public/actions/workflows/test.yml/badge.svg)](https://github.com/chirag9849/outlook-stay-signed-in-public/actions/workflows/test.yml)

Useful when Outlook on the web keeps asking you to sign in again.

A small browser extension that keeps you signed in to Outlook on the web. When Microsoft
shows its sign-in page, the extension picks your account, types your email and password, and
answers "Yes" to "Stay signed in?". When the browser starts, it signs you in quietly in a
hidden tab, so Outlook is ready when you open it.

It works in Chromium-based browsers: Google Chrome, Microsoft Edge, Brave and others built on
Chromium. It is not in any extension store; you load it yourself from this folder.

![The extension's settings page](docs/settings.png)

![Quick start: save the account, click Open Outlook now, the sign-in fills itself in, then the inbox](docs/demo.gif)

The animation above runs on made-up local test pages, not Microsoft's. An automated test
drives the same full sign-in in Chromium (see `tests/e2e/`).

## Before you start

- **A Chromium-based browser**, recent version (Chrome, Edge or Brave).
- **A Microsoft account that signs in with a password**: a work or school account (Microsoft
  365) or a personal outlook.com / hotmail.com account.
- **Multi-factor authentication (MFA)** means a second check such as a phone approval or a
  code. The extension never answers these. If your organisation asks for one, you still
  approve it yourself; the extension waits and then carries on.
- **Windows or macOS** (Linux works too). It is a browser extension in plain JavaScript, so
  the same folder works the same way on every system; there is nothing to install for your
  operating system.
- Tried by the author on Windows only (with Brave, against real Microsoft sign-in pages). An
  automated test also runs it in Chromium on Linux against made-up local pages (see
  `tests/e2e/`). macOS should work the same way but has not been tried yet.

## Install (about 2 minutes)

1. Download the file `outlook-stay-signed-in-extension-<version>.zip` from the latest
   release (**Releases**, on the right side of the project page) and unzip it. It holds the
   `extension` folder plus LICENSE and this README, and the same file works on Windows and macOS. Or click
   **Code → Download ZIP** and unzip it, or use `git clone`. Keep the folder somewhere
   permanent; the browser loads the extension from it.
2. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Turn on **Developer mode**. This switch (top-right in Chrome and Brave, left side in Edge)
   lets you load an extension from a folder.
4. Click **Load unpacked** and choose the `extension` folder.
5. The settings page opens by itself. (If it doesn't, open the puzzle-piece **Extensions**
   menu in the toolbar and click **Outlook Stay Signed In**.) Enter your email and password.
   Leave the Outlook address as it is for a work or school account; for a personal account,
   change it as shown in the table below. Click **Save**; "Saved." appears next to the
   buttons.
6. Click **Open Outlook now**. It uses what you saved, so click Save first if you changed
   something (the settings page reminds you). A new tab opens on Outlook. Within a few seconds you should see Microsoft's
   sign-in page fill itself in and then your inbox. If nothing will sign in (auto sign-in is
   off, or no password is saved), the settings page says so in orange. The **Last activity**
   box on the settings page shows the latest step, so you can check what happened.

To reach the settings later, click the extension's icon. Pin it first from the
puzzle-piece menu if you don't see it.

### Which Outlook address?

| Account | Address |
| --- | --- |
| Work or school (Microsoft 365) | `https://outlook.cloud.microsoft/mail/` (the default) |
| Personal (outlook.com, hotmail.com, live.com) | `https://outlook.live.com/mail/` |

You can type the address, or click in the box and pick it from the suggestions. If your
email is a personal address and the work address is still set, the settings page shows a
short hint; it never changes the address by itself.

For a personal account that has never signed in on this browser, Outlook may first show
Microsoft's welcome page instead of a sign-in page. Click **Sign in** there once; the
extension fills in the rest. After that, Microsoft normally sends you straight to the
sign-in page. (This path has not yet been tested with a real personal account.)

## What it does

- **When the browser starts:** after about 1 second it opens Outlook in a hidden background
  tab, signs in, and closes the tab. Your own tabs are never switched. Last activity then
  says "Signed in when the browser started". If it finds no internet yet (common on
  laptops), it waits up to 2 minutes for a connection. Any tab that was left on Microsoft's
  sign-in page is reloaded afterwards.
- **If the hidden tab gets stuck:** Microsoft's page waits for fade animations between
  steps, and browsers don't play animations in hidden tabs. The extension finishes those
  animations itself, in hidden tabs only. If the tab still makes no progress for 8 seconds,
  it signs in in a small corner window that doesn't take focus, then closes it.
- **On any Microsoft sign-in page:** it fills in the saved account and signs in. If the page
  is for a different email, it leaves it alone. The address must match exactly, so it never
  fills in for a longer address that merely contains yours. This includes "Sign in with
  Microsoft" on other websites, not only Outlook. Microsoft normally asks you before a
  website you haven't used gets access to your account.
- **"Hang on… / Trying to sign you in" page stuck:** if that page sits still for 3 seconds,
  the extension presses Back once, because the page before it can usually sign you in. If
  Back leads nowhere, or nothing changes within 1.5 seconds, it reloads Outlook. If the same
  tab gets stuck a second time within 2 minutes, it reloads Outlook; a third time, it stops,
  so it can never loop. Sign-out pages are never touched. On Outlook itself it only reacts to
  a short page with nothing to type in, so an email that says "hang on" is left alone.
- **"Stay signed in?":** it answers "Yes". If you untick that setting, it leaves that question
  for you to answer.
- **Wrong password:** when Microsoft says the saved password is incorrect, it stops and
  pauses in every tab and at every browser start, so the rejected password is never sent
  again and cannot lock your account. You are told in four places: the sign-in tab comes to
  the front with a red note, the extension's icon shows a red **!**, every Microsoft sign-in
  page shows a red note saying it is paused, and the settings page says "Paused". Saving the
  new password (or clicking Forget password) ends the pause. Any other error from Microsoft
  ("something went wrong", a locked account) only stops that one tab, and the next sign-in
  tries again.
- **Phone approval or code (MFA):** it never touches these. The tab is brought to the front
  and a small orange note says it is waiting for you. It waits up to 5 minutes; once you
  approve, it answers "Stay signed in?" as usual.

The **Last activity** box on the settings page shows what the extension did most recently.
For a stuck page it records the page's first words and its address. It stays in your
browser profile like everything else the extension stores.

## Your password and privacy

- **What is stored:** your email, your settings, and your password in encrypted form
  (AES-256-GCM), all inside this browser profile. The encryption key is created by the
  extension and cannot be read out by web pages or other extensions.
- **What this protects against, and what it doesn't:** the password is never stored as plain
  text, so it doesn't show up if someone browses the extension's storage. But the key lives in
  the same browser profile. Anyone who can use your computer account, or who copies your
  browser profile, could still get signed in. Treat it like any password saved in your browser.
- **Where it goes:** the password is handed only to Microsoft's sign-in pages
  (`login.microsoftonline.com`, `login.microsoft.com`, `login.live.com`). The extension has no
  server, no analytics and sends nothing anywhere else.
- **Forget password** on the settings page deletes the saved password at once.

### Permissions it asks for

| Permission | Why |
| --- | --- |
| Storage | To keep your settings and the encrypted password. |
| Tabs | To open the hidden sign-in tab, see which tab is on a sign-in page, and close it again. |
| Microsoft sign-in and Outlook sites | To fill in the sign-in form and spot stuck sign-in pages. It runs on no other sites. |

## Updating and removing

- **Update:** download the new version into the same folder (or run `git pull`), then open
  the extensions page and click the reload arrow on the extension's card. Restarting the
  browser alone keeps the old version.
- **Remove:** click **Remove** on the extension's card. This deletes its saved settings and
  password. You can then delete the folder.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Outlook opens Microsoft's welcome page, not a sign-in page | Click **Sign in** on it once (see "Which Outlook address?"). |
| Nothing happens on a sign-in page | Check that **Auto sign-in is on** is ticked, the email matches the account on the page, and the password was saved. |
| It stopped after one attempt | Look at **Last activity**. A wrong password or a page it doesn't recognise stops it on purpose. After a wrong password, save the new one; that ends the pause. Then reload the page. |
| It keeps asking for phone approval | That is your organisation's MFA policy. The extension cannot and will not answer it. |
| Your organisation uses its own sign-in page | Only Microsoft's own sign-in pages are supported. Company sign-in pages (for example, a custom single sign-on page) are left alone. |
| A change to the code has no effect | Click the reload arrow on the extension's card. |

## Other folders

- `test-tab-flipper/`: a throwaway test extension that checks this extension never switches
  your tabs. To use it: set the browser to reopen your tabs at start (Settings, **On startup**,
  **Continue where you left off**), load the `test-tab-flipper` folder with **Load unpacked**,
  open at least two ordinary tabs, then quit and restart the browser. For 20 seconds it switches
  between two tabs four times a second; don't touch anything. A results page then opens by
  itself and says PASS or FAIL. Remove the test extension afterwards.
- `tests/e2e/`: end-to-end tests that run the extension in a real Chromium against made-up
  sign-in and Outlook pages on your own computer. See its
  [README](tests/e2e/README.md). You don't need them to use the extension.
- `tools/`: the maintainer's script that publishes this public copy. You don't need it to use
  the extension.

## Licence

MIT. See [LICENSE](LICENSE). This project is not made by or affiliated with Microsoft.
