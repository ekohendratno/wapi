const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const SessionManager = require("../lib/SessionsManager");

function makeManager(folderSession) {
  const statuses = [];
  const logs = [];
  const manager = Object.create(SessionManager.prototype);
  manager.folderSession = folderSession;
  manager.logger = {
    info: (message) => logs.push(message),
    warn: (message) => logs.push(message),
    error: (message) => logs.push(message),
  };
  manager.deviceManager = {
    updateDeviceStatus: async (key, status) => statuses.push({ key, status }),
  };
  manager.createSession = async (key) => {
    if (key === "broken") throw new Error("socket creation failed");
  };
  return { manager, statuses, logs };
}

(async () => {
  const folderSession = fs.mkdtempSync(path.join(os.tmpdir(), "wapi-session-test-"));
  try {
    for (const key of ["restored", "broken", "missing"]) {
      fs.mkdirSync(path.join(folderSession, key));
    }
    fs.writeFileSync(path.join(folderSession, "restored", "creds.json"), "{}");
    fs.writeFileSync(path.join(folderSession, "broken", "creds.json"), "{}");

    const { manager, statuses, logs } = makeManager(folderSession);
    const summary = await manager.initSessions();

    assert.deepEqual(summary, { total: 3, initialized: 1, failed: 2 });
    assert.deepEqual(
      statuses.sort((a, b) => a.key.localeCompare(b.key)),
      [
        { key: "broken", status: "error" },
        { key: "missing", status: "error" },
      ],
    );
    assert.ok(logs.some((message) => message.includes("1/3 initialized; 2 failed")));
    console.log("PASS: session restore reports initialized and failed sessions");

    const { manager: missingFolderManager } = makeManager(
      path.join(folderSession, "does-not-exist"),
    );
    assert.deepEqual(
      await missingFolderManager.initSessions(),
      { total: 0, initialized: 0, failed: 1 },
    );
    console.log("PASS: session folder scan failures are visible in the summary");
  } finally {
    fs.rmSync(folderSession, { recursive: true, force: true });
  }
})();
