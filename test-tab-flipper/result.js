const r = JSON.parse(decodeURIComponent(location.hash.slice(1) || "{}"));
const stolen = (r.otherTabGotFocus || []).length + (r.otherWindowGotFocus || []).length;
const v = document.getElementById("verdict");
if (r.skipped) {
  v.textContent = "Not run";
  document.getElementById("summary").textContent = r.skipped;
  throw new Error("test not run");
}
if (r.flips === undefined) {
  v.textContent = "No result yet";
  document.getElementById("summary").textContent =
    "This page shows a result after the test runs. It opens by itself about 20 seconds after the browser starts, if at least two tabs were open.";
  throw new Error("no result data");
}
v.textContent = stolen === 0 ? "PASS: nothing stole focus" : `FAIL: focus was taken ${stolen} time(s)`;
v.className = stolen === 0 ? "pass" : "fail";
document.getElementById("summary").textContent =
  `${r.flips} tab switches in ${r.seconds}s. Tabs opened during the test: ${(r.tabsOpened || []).length}, ` +
  `closed again: ${(r.tabsClosed || []).length}.`;
document.getElementById("raw").textContent = JSON.stringify(r, null, 2);
