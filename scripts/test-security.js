// Security-focused unit tests: session key validation + safe path containment.
const assert = require("assert");
const path = require("path");
const { isValidSessionKey, safeErrorMessage, isValidGroupId } = require("../lib/Utils.js");

let fail = 0;
function ok(name, cond) {
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}`);
  if (!cond) fail++;
}

// --- isValidSessionKey ---
ok("valid hex key", isValidSessionKey("678b1aa4"));
ok("valid with dash/underscore", isValidSessionKey("a-b_C-123"));
ok("rejects path traversal", !isValidSessionKey("../../etc/passwd"));
ok("rejects slash", !isValidSessionKey("a/b"));
ok("rejects backslash", !isValidSessionKey("a\\b"));
ok("rejects dot", !isValidSessionKey(".."));
ok("rejects empty", !isValidSessionKey(""));
ok("rejects non-string", !isValidSessionKey({}) && !isValidSessionKey(null));
ok("rejects too long", !isValidSessionKey("a".repeat(65)));

// --- isValidGroupId ---
ok("group id 18 digits valid", isValidGroupId("120363298490204179@g.us"));
ok("group id 15 digits valid", isValidGroupId("120363012345678@g.us"));
ok("group id 12 digits valid", isValidGroupId("120363012345@g.us"));
ok("group id 32 digits valid", isValidGroupId("1".repeat(32) + "@g.us"));
ok("rejects 11 digits group", !isValidGroupId("12036301234@g.us"));
ok("rejects 33 digits group", !isValidGroupId("1".repeat(33) + "@g.us"));
ok("rejects phone number as group", !isValidGroupId("6281234567890"));
ok("rejects non-g.us host", !isValidGroupId("120363012345678@g.us.evil"));
ok("rejects group without @g.us", !isValidGroupId("120363012345678"));
ok("rejects group key alias", !isValidGroupId("2ZCP46"));
ok("rejects empty group id", !isValidGroupId("") && !isValidGroupId(null));

// --- safe path containment (mirrors SessionsManager._safeSessionPath) ---
function safeSessionPath(folderSession, key) {
  if (!isValidSessionKey(key)) return null;
  const base = path.resolve(folderSession);
  const target = path.resolve(base, key);
  if (target !== base && !target.startsWith(base + path.sep)) return null;
  return target;
}
const base = "./.sessions";
const p1 = safeSessionPath(base, "678b1aa4");
ok("safe path inside base", !!p1 && p1.startsWith(path.resolve(base)));
ok("traversal via key returns null", safeSessionPath(base, "../../etc") === null);
ok("traversal via nested key returns null", safeSessionPath(base, "a/../../b") === null);

// --- safeErrorMessage hides internals in production ---
const oldEnv = process.env.NODE_ENV;
process.env.NODE_ENV = "production";
ok(
  "production hides internal error text",
  safeErrorMessage(new Error("ER_BAD_DB_ERROR: column x")) ===
    "Terjadi kesalahan pada server",
);
ok(
  "production hides 5xx Boom text",
  safeErrorMessage({ message: "DB exploded", output: { statusCode: 500 } }) ===
    "Terjadi kesalahan pada server",
);
ok(
  "production keeps 4xx validation text",
  safeErrorMessage(
    Object.assign(new Error("Aksi tidak valid."), { statusCode: 400 }),
  ) === "Aksi tidak valid.",
);
ok(
  "production keeps 4xx Boom text",
  safeErrorMessage({ message: "Not found", output: { statusCode: 404 } }) ===
    "Not found",
);
ok(
  "missing message falls back",
  safeErrorMessage(null, "fallback") === "fallback",
);
process.env.NODE_ENV = "development";
ok(
  "development exposes error text",
  safeErrorMessage(new Error("boom")) === "boom",
);
process.env.NODE_ENV = oldEnv;

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
