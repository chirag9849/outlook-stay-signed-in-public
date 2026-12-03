// Tab Flipper (test only).
// When the browser starts, acts like someone frantically clicking between two tabs:
// switches between them every 250 ms for 20 seconds. Records whenever any OTHER
// tab becomes the active tab (that would mean something stole focus), then opens
// a results page. Remove this extension after testing.

const FLIP_EVERY_MS = 250;
const RUN_FOR_MS = 20000;

chrome.runtime.onStartup.addListener(() => setTimeout(run, 500));

async function run() {
  const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"], populate: true });
  const tabs = win.tabs || [];
  const active = tabs.find((t) => t.active);
  if (!active || tabs.length < 2) {
    // Say so instead of doing nothing: most browsers open one new tab at start by default.
    const skipped =
      `Not run: ${tabs.length} tab(s) were open when the browser started; the test needs two. ` +
      "Set the browser to reopen your tabs at start (Settings, On startup, Continue where you left off), " +
      "open two ordinary tabs, then restart the browser.";
    await chrome.tabs.create({
      url: chrome.runtime.getURL("result.html") + "#" + encodeURIComponent(JSON.stringify({ skipped })),
      active: true,
    });
    return;
  }
  const i = tabs.indexOf(active);
  const other = tabs[i > 0 ? i - 1 : i + 1];
  const pair = new Set([active.id, other.id]);

  const started = Date.now();
  const intrusions = [];
  let flips = 0;
  let expecting = active.id;

  const onActivated = async ({ tabId, windowId }) => {
    if (pair.has(tabId)) return;
    let url = "";
    try {
      url = (await chrome.tabs.get(tabId)).url || "";
    } catch {}
    intrusions.push({ atMs: Date.now() - started, tabId, windowId, url: url.slice(0, 80) });
  };
  chrome.tabs.onActivated.addListener(onActivated);

  // Track windows gaining focus too (e.g. a popup taking focus).
  const focusChanges = [];
  const onFocus = (windowId) => {
    if (windowId !== win.id && windowId !== chrome.windows.WINDOW_ID_NONE) {
      focusChanges.push({ atMs: Date.now() - started, windowId });
    }
  };
  chrome.windows.onFocusChanged.addListener(onFocus);

  // Watch for tabs the sign-in extension opens and closes, for the report.
  const opened = [];
  const onCreated = (t) => opened.push({ atMs: Date.now() - started, tabId: t.id, active: t.active });
  const closed = [];
  const onRemoved = (tabId) => closed.push({ atMs: Date.now() - started, tabId });
  chrome.tabs.onCreated.addListener(onCreated);
  chrome.tabs.onRemoved.addListener(onRemoved);

  while (Date.now() - started < RUN_FOR_MS) {
    expecting = expecting === active.id ? other.id : active.id;
    try {
      await chrome.tabs.update(expecting, { active: true });
      flips++;
    } catch {
      break; // one of the two tabs was closed
    }
    await new Promise((r) => setTimeout(r, FLIP_EVERY_MS));
  }

  chrome.tabs.onActivated.removeListener(onActivated);
  chrome.windows.onFocusChanged.removeListener(onFocus);
  chrome.tabs.onCreated.removeListener(onCreated);
  chrome.tabs.onRemoved.removeListener(onRemoved);

  const result = {
    flips,
    seconds: Math.round((Date.now() - started) / 1000),
    otherTabGotFocus: intrusions,
    otherWindowGotFocus: focusChanges,
    tabsOpened: opened,
    tabsClosed: closed.filter((c) => opened.some((o) => o.tabId === c.tabId)),
  };
  await chrome.tabs.create({
    url: chrome.runtime.getURL("result.html") + "#" + encodeURIComponent(JSON.stringify(result)),
    active: true,
  });
}
