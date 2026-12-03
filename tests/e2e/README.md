# End-to-end tests

These tests load the real extension into a real Chromium browser and sign in to fake
Microsoft and Outlook pages. They check what a person would see: which password is typed
where, what is answered, which tabs and windows open and close.

Nothing reaches Microsoft. The browser sends every web address to a small local server
(`fake_microsoft.js`) on 127.0.0.1, which uses a throwaway certificate made at start. All
accounts and passwords are made up.

## What you need

- Node.js 18 or newer, and `openssl` on the PATH.
- Playwright and its Chromium. In an empty folder outside this project:
  `npm install playwright` then `npx playwright install chromium`.

## Run

From the project folder:

```
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright node tests/e2e/run.js
```

`PLAYWRIGHT_MODULE` is only needed when Playwright is not installed where Node finds it.
Each line says PASS or FAIL. The run takes about two minutes.

- `--slow` adds the long test (a phone approval after 3 minutes 20 seconds).
- Give case names to run only those, for example `node tests/e2e/run.js mfa_is_left_to_you`.
- `HEADED=1` shows the browser windows.
- `--demo` records the quick start on the made-up pages into `docs/demo.gif` instead of
  running the tests. It needs `ffmpeg` on the PATH.
- `OSS_E2E_PORT` changes the local server's port (default 8443).
- `OSS_EXT_DIR=/path/to/extension` tests another copy of the extension (for example an
  older version, to compare what changed).
- `OSS_BASELINE_DIR=/path/to/older/extension` turns on `update_in_place_keeps_password_and_settings`:
  it loads the older version, saves an account and signs in, then swaps the files in the
  same folder for this version (as a `git pull` and a reload would) and checks that the saved
  password, the settings and the start-up sign-in all carry over. For example:
  `git archive v0.2.0 extension | tar -x -C /tmp/prev` and then
  `OSS_BASELINE_DIR=/tmp/prev/extension`. The GitHub Actions workflow does this with the
  previous release.

## Limits

- Chromium does not fire its start-up event for an extension loaded this way, so the tests
  use a temporary copy of the extension with one line added that lets them start the
  start-up sign-in directly. The `extension` folder is never changed.
- The fake pages copy the parts of Microsoft's pages that the extension reads. Microsoft's
  real pages change; a pass here does not prove the real sign-in still works.
