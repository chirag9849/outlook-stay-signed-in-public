// Fake Microsoft sign-in and Outlook pages for the end-to-end tests.
// It never talks to Microsoft: the test browser sends every address to this server
// on 127.0.0.1, which answers with a throwaway self-signed certificate made at start.
// All accounts are made up. Addresses are built at run time (see AT below).
"use strict";
const https = require("https");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const AT = "@"; // kept apart so this file holds no email-like text
const LOGIN = new Set(["login.microsoftonline.com", "login.microsoft.com", "login.live.com"]);
const OUTLOOK = new Set(["outlook.cloud.microsoft", "outlook.office.com", "outlook.office365.com", "outlook.live.com"]);

const state = {};
function reset() {
  Object.assign(state, {
    password: "correct-horse",
    afterPassword: "kmsi", // after a right password: "kmsi" | "mfa"
    start: "email", // first sign-in step: "email" | "picker" | "password" | "stuck" | anything else = unknown page
    pickerTiles: [], // [{ email, testId }]
    identity: null, // address shown on the password step, if forced
    identityLabel: "", // screen-reader-only text right before the address, with no space (like a "Back" label)
    inboxText: "Inbox Focused Other",
    inboxRows: 0, // made-up message rows in the inbox (a large page, like the real mail app)
    outlookRedirect: {}, // Outlook host -> the Outlook host it forwards to
    mfaApproved: false,
    pwError: "Your account or password is incorrect.", // shown after a wrong password
    pwResult: null, // forces the answer to any password: null = check it | "error" = show pwError anyway
    pwDelayMs: 0, // a slow Microsoft: wait this long before answering a password
    notice: "", // a tenant notice shown on the password step from the start (role="alert")
    events: [],
  });
}
reset();

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const js = (v) => JSON.stringify(v);

function page(title, body, script = "") {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:15px system-ui;margin:40px} input{display:block;width:300px;margin:8px 0;padding:6px}
.tile{border:1px solid #ccc;padding:10px;margin:6px 0;cursor:pointer}</style>
</head><body><div class="box">${body}</div><script>${script}</script></body></html>`;
}

const KMSI_HTML =
  '<div role="heading" id="loginHeader">Stay signed in?</div>' +
  '<div id="KmsiDescription">Do this to reduce the number of times you are asked to sign in.</div>' +
  '<input type="button" id="idBtn_Back" value="No"><input type="submit" id="idSIButton9" value="Yes">';

function kmsiScript(ret) {
  const back = js(ret + (ret.includes("?") ? "&" : "?") + "token=ok");
  return `for (const [id, answer] of [['idSIButton9', 'yes'], ['idBtn_Back', 'no']])
    document.getElementById(id).addEventListener('click', () =>
      fetch('/__kmsi', { method: 'POST', body: answer }).then(() => { location.href = ${back}; }));`;
}

function loginPage(u) {
  const q = Object.fromEntries(u.searchParams.entries());
  const ret = q.ret || "https://outlook.cloud.microsoft/mail/";
  const step = q.step || state.start;
  const to = (params) => {
    const n = new URL(u.href);
    for (const [k, v] of Object.entries(params)) n.searchParams.set(k, v);
    return n.pathname + n.search;
  };
  if (step === "email") {
    return page(
      "Sign in to your account",
      `<div role="heading" id="loginHeader">Sign in</div>
       <input type="email" name="loginfmt" id="i0116" placeholder="Email, phone, or Skype">
       <input type="submit" id="idSIButton9" value="Next">`,
      `document.getElementById('idSIButton9').addEventListener('click', () => {
         location.href = ${js(to({ step: "password" }))} + '&who=' + encodeURIComponent(document.getElementById('i0116').value);
       });`
    );
  }
  if (step === "picker") {
    const tiles = state.pickerTiles
      .map((t) => `<div class="tile" role="button" ${t.testId ? `data-test-id="${esc(t.email)}"` : ""} data-email="${esc(t.email)}"><div>${esc(t.email)}</div><div>Signed in</div></div>`)
      .join("");
    return page(
      "Sign in to your account",
      `<div role="heading" id="loginHeader">Pick an account</div>
       <div id="tilesHolder">${tiles}<div class="tile" role="button" id="otherTile">Use another account</div></div>`,
      `for (const t of document.querySelectorAll('.tile')) t.addEventListener('click', () => {
         location.href = t.id === 'otherTile' ? ${js(to({ step: "email" }))}
           : ${js(to({ step: "password" }))} + '&who=' + encodeURIComponent(t.dataset.email);
       });`
    );
  }
  if (step === "password") {
    const who = state.identity || q.who || "";
    const err = q.err ? `<div id="passwordError" role="alert">${esc(state.pwError)}</div>` : "";
    const notice = state.notice ? `<div class="notice" role="alert">${esc(state.notice)}</div>` : "";
    return page(
      "Sign in to your account",
      `<div id="displayName" class="identity">${
         state.identityLabel
           ? `<span style="clip-path:inset(50%);white-space:nowrap">${esc(state.identityLabel)}</span>`
           : ""
       }<span>${esc(who)}</span></div>
       ${notice}<div role="heading" id="loginHeader">Enter password</div>${err}
       <input type="password" name="passwd" id="i0118" placeholder="Password">
       <input type="submit" id="idSIButton9" value="Sign in">`,
      `document.getElementById('idSIButton9').addEventListener('click', () => {
         fetch('/__pw', { method: 'POST', body: JSON.stringify({ who: ${js(who)}, pw: document.getElementById('i0118').value }) })
           .then((r) => r.json()).then((j) => { location.href = j.next; });
       });`
    );
  }
  if (step === "kmsi") return page("Sign in to your account", KMSI_HTML, kmsiScript(ret));
  if (step === "mfa") {
    // Like Microsoft's single-page sign-in, the same page turns into "Stay signed in?"
    // once the test marks the phone approval as done.
    return page(
      "Sign in to your account",
      `<div role="heading" id="idDiv_SAOTCAS_Title">Approve sign in request</div>
       <div>Open your Authenticator app and approve the request to sign in.</div>`,
      `const t = setInterval(async () => {
         if (!(await (await fetch('/__mfa')).json()).approved) return;
         clearInterval(t);
         document.querySelector('.box').innerHTML = ${js(KMSI_HTML)};
         ${kmsiScript(ret)}
       }, 1000);`
    );
  }
  if (step === "stuck") return page("Sign in to your account", `<div role="heading">Trying to sign you in</div>`);
  return page("Sign in to your account", `<div role="heading">Something new from Microsoft</div><div>A step the extension does not know.</div>`);
}

function outlookPage(u, req, res) {
  const host = u.host;
  const html = (title, body) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(page(title, body));
  };
  if (state.outlookRedirect[host]) {
    const next = new URL(u.href);
    next.host = state.outlookRedirect[host];
    res.writeHead(302, { Location: next.href });
    return res.end();
  }
  if (u.searchParams.get("token") === "ok") {
    u.searchParams.delete("token");
    res.writeHead(302, { "Set-Cookie": "sess=ok; Path=/; Secure", Location: u.pathname + u.search });
    return res.end();
  }
  if (!/sess=ok/.test(req.headers.cookie || "")) {
    const ret = `https://${host}${u.pathname}`;
    res.writeHead(302, { Location: `https://login.microsoftonline.com/common/login?ret=${encodeURIComponent(ret)}` });
    return res.end();
  }
  if (u.pathname.startsWith("/mail/deeplink/compose")) {
    return html("New message - Outlook",
      `<div>Send Discard Attach Insert</div><div>To: ${esc("a.colleague" + AT + "contoso.example")}</div>
       <div id="body" contenteditable="true" role="textbox" style="min-height:120px;border:1px solid #ccc"></div>`);
  }
  if (u.pathname === "/mail/interstitial") {
    return html("Outlook", `<div>Hang on, we're signing you in as ${esc("a.colleague" + AT + "contoso.example")}.</div>`);
  }
  state.events.push({ t: Date.now(), kind: "inbox", host });
  let rows = "";
  for (let i = 0; i < state.inboxRows; i++) rows += `<div><span>Sender ${i}</span> <b>Subject ${i}</b> <i>preview text</i></div>`;
  // A clock that changes the page all the time, as the real mail app does.
  const clock = state.inboxRows ? `<div id="clock"></div><script>setInterval(() => { clock.textContent = Date.now(); }, 200);</script>` : "";
  return html("Mail - Outlook", `<div>${esc(state.inboxText)}</div><div>Message list</div>${clock}${rows}`);
}

function handler(req, res) {
  const host = (req.headers.host || "").split(":")[0];
  const u = new URL(req.url, `https://${host}`);
  if (u.pathname === "/__mfa") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(js({ approved: state.mfaApproved }));
  }
  if (req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (u.pathname === "/__pw") {
        const { who, pw } = JSON.parse(body);
        const ok = pw === state.password && state.pwResult !== "error";
        state.events.push({ t: Date.now(), kind: "password", who, pw, ok });
        const ref = new URL(req.headers.referer);
        if (ok) {
          ref.searchParams.set("step", state.afterPassword);
          ref.searchParams.delete("err");
        } else ref.searchParams.set("err", "1");
        return setTimeout(() => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(js({ next: ref.pathname + ref.search }));
        }, state.pwDelayMs);
      }
      if (u.pathname === "/__kmsi") state.events.push({ t: Date.now(), kind: "kmsi", answer: body });
      res.writeHead(200);
      res.end("ok");
    });
    return;
  }
  if (LOGIN.has(host)) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(loginPage(u));
  }
  if (OUTLOOK.has(host)) return outlookPage(u, req, res);
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(page("Another site", "An ordinary page on " + esc(host)));
}

// A throwaway certificate for the fake hosts, made with openssl in a temp folder.
function makeCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oss-e2e-cert-"));
  const key = path.join(dir, "k");
  const crt = path.join(dir, "c");
  const san = [...LOGIN, ...OUTLOOK, "example.test"].map((h) => "DNS:" + h).join(",");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", crt, "-days", "1",
    "-subj", "/CN=fake-microsoft-for-tests", "-addext", "subjectAltName=" + san], { stdio: "ignore" });
  const out = { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

function start(port) {
  const server = https.createServer(makeCert(), handler);
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

module.exports = { start, state, reset, AT };
