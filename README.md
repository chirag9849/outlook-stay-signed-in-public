# Outlook Stay Signed In

A small browser extension that keeps you signed in to Outlook on the web. When Microsoft
shows its sign-in page, the extension picks your account, types your email and password, and
answers "Yes" to "Stay signed in?". When the browser starts, it signs you in quietly in a
hidden tab, so Outlook is ready when you open it.

It works in Chromium-based browsers: Google Chrome, Microsoft Edge, Brave and others built on
Chromium. It is not in any extension store; you load it yourself from this folder.

![The extension's settings page](docs/settings.png)

## Before you start

- **A Chromium-based browser**, recent version (Chrome, Edge or Brave).
- **A Microsoft account that signs in with a password**: a work or school account (Microsoft
  365) or a personal outlook.com / hotmail.com account.
- **Multi-factor authentication (MFA)** means a second check such as a phone approval or a
  code. The extension never answers these. If your organisation asks for one, you still
  approve it yourself; the extension waits and then carries on.
- Tested by the author on Windows with Brave, and loaded in Chromium on Linux for this
  release. Other combinations should work but have not been tried against real Microsoft
  sign-in pages.

## Install (about 2 minutes)

1. Download this project: click **Code → Download ZIP** on GitHub and unzip it, or use
   `git clone`. Keep the folder somewhere permanent; the browser loads the extension from it.
2. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Turn on **Developer mode**. This switch (top-right in Chrome and Brave, left side in Edge)
   lets you load an extension from a folder.
4. Click **Load unpacked** and choose the `extension` folder inside this project.
5. The settings page opens by itself. (If it doesn't, click the extension's icon in the
   toolbar.) Enter your email and password. Leave the Outlook address as it is for a work or
   school account; for a personal account, change it as shown in the table below. Click
   **Save**; "Saved." appears next to the buttons.
6. Click **Open Outlook now**. A new tab opens on Outlook. Within a few seconds you should
   see Microsoft's sign-in page fill itself in and then your inbox. The **Last activity** box
   on the settings page records each step, so you can check what happened.

To reach the settings later, click the extension's icon. Pin it first from the
puzzle-piece menu if you don't see it.

### Which Outlook address?

| Account | Address |
| --- | --- |
| Work or school (Microsoft 365) | `https://outlook.cloud.microsoft/mail/` (the default) |
| Personal (outlook.com, hotmail.com, live.com) | `https://outlook.live.com/mail/` |

You can type the address, or click in the box and pick it from the suggestions.

For a personal account that has never signed in on this browser, Outlook may first show
Microsoft's welcome page instead of a sign-in page. Click **Sign in** there once; the
extension fills in the rest. After that, Microsoft normally sends you straight to the
sign-in page. (This path has not yet been tested with a real personal account.)

## What it does

- **When the browser starts:** after about 1 second it opens Outlook in a hidden background
  tab, signs in, and closes the tab. Your own tabs are never switched. If it finds no
  internet yet (common on laptops), it waits up to 2 minutes for a connection. Any tab that
  was left on Microsoft's sign-in page is reloaded afterwards.
- **If the hidden tab gets stuck:** Microsoft's page waits for fade animations between
  steps, and browsers don't play animations in hidden tabs. The extension finishes those
  animations itself, in hidden tabs only. If the tab still makes no progress for 8 seconds,
  it signs in in a small corner window that doesn't take focus, then closes it.
- **On any Microsoft sign-in page:** it fills in the saved account and signs in. If the page
  is for a different email, it leaves it alone.
- **"Hang on… / Trying to sign you in" page stuck:** if that page sits still for 3 seconds,
  the extension presses Back once, because the page before it can usually sign you in. If
  Back leads nowhere, or nothing changes within 1.5 seconds, it reloads Outlook. If the same
  tab gets stuck a second time within 2 minutes, it reloads Outlook; a third time, it stops,
  so it can never loop. Sign-out pages are never touched.
- **Wrong password:** it stops after Microsoft shows the error and never retries, so it
  cannot lock your account. The sign-in tab is brought to the front so you can see it.
- **Phone approval or code (MFA):** it never touches these. The tab is brought to the front
  and a small orange note says it is waiting for you.

The **Last activity** box on the settings page shows what the extension did most recently,
including the wording and address of any page it got stuck on.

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
| It stopped after one attempt | Look at **Last activity**. A wrong password or a page it doesn't recognise stops it on purpose; fix the cause, then reload the page. |
| It keeps asking for phone approval | That is your organisation's MFA policy. The extension cannot and will not answer it. |
| Your organisation uses its own sign-in page | Only Microsoft's own sign-in pages are supported. Company sign-in pages (for example, a custom single sign-on page) are left alone. |
| A change to the code has no effect | Click the reload arrow on the extension's card. |

## Other folders

- `test-tab-flipper/`: a throwaway test extension that checks this extension never switches
  your tabs. To use it: load the `test-tab-flipper` folder with **Load unpacked**, open at
  least two ordinary tabs, then quit and restart the browser. For 20 seconds it switches
  between two tabs four times a second; don't touch anything. A results page then opens by
  itself and says PASS or FAIL. Remove the test extension afterwards.
- `tools/`: the maintainer's script that publishes this public copy. You don't need it to use
  the extension.

## Licence

MIT. See [LICENSE](LICENSE). This project is not made by or affiliated with Microsoft.
