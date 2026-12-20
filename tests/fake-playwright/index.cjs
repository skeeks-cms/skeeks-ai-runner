/**
 * A test double of the playwright module for the browser checks (tests/executor-scenarios.mjs): chromium.launch()
 * behaves as SKEEKS_FAKE_PLAYWRIGHT says — "ok", "sandbox" (the sandbox refused, as under AppArmor on Ubuntu 24.04),
 * "missing" (no browser program in PLAYWRIGHT_BROWSERS_PATH). The texts are the ones Playwright prints. Records
 * every launch's options in SKEEKS_FAKE_PLAYWRIGHT_LOG, so a scenario sees that the sandbox is always requested.
 */
const {appendFileSync} = require("node:fs");
const chromium = {
  async launch(options = {}) {
    if (process.env.SKEEKS_FAKE_PLAYWRIGHT_LOG) appendFileSync(process.env.SKEEKS_FAKE_PLAYWRIGHT_LOG, JSON.stringify(options) + "\n");
    const mode = process.env.SKEEKS_FAKE_PLAYWRIGHT || "ok";
    if (mode === "sandbox") throw new Error("browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n[FATAL:zygote_host_impl_linux.cc] No usable sandbox! If you are running on Ubuntu 23.10+ or another Linux distro that has disabled unprivileged user namespaces with AppArmor, see https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md");
    if (mode === "missing") throw new Error("browserType.launch: Executable doesn't exist at /opt/browsers/chromium_headless_shell-1200/chrome-headless-shell-linux64/chrome-headless-shell\nLooks like Playwright Test or Playwright was just installed or updated.");
    return {
      version: () => "999.0.0.0-fake",
      async newPage() { return {async setContent() {}}; },
      async close() {},
    };
  },
};
module.exports = {chromium};
