// Isolated logic test for the anti-ban send gate in SessionsManager.
// No network, no real WhatsApp. Uses a stub pool.
process.env.WA_SEND_MIN_GAP_MS = "0";
process.env.WA_SEND_JITTER_MS = "0";
process.env.WA_SEND_NEW_CONTACT_MIN_GAP_MS = "0";
process.env.WA_SEND_NEW_CONTACT_JITTER_MS = "0";
process.env.WA_BATCH_SIZE = "3";
process.env.WA_BATCH_PAUSE_MS = "10000";
process.env.WA_LOG_LEVEL = "error";

const SessionManager = require("../lib/SessionsManager.js");

let fail = 0;
function ok(name, cond) {
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}`);
  if (!cond) fail++;
}

function makeSM(inboxRows = []) {
  const accountState = {
    id: 1,
    send_blocked: 0,
    send_block_reason: null,
    send_paused_until: null,
    send_pause_reason: null,
    send_restricted_until: null,
    send_pause_remaining_ms: 0,
    send_restricted_remaining_ms: 0,
  };
  const pool = {
    accountState,
    query: async (sql, params = []) => {
      const query = String(sql).replace(/\s+/g, " ").trim().toLowerCase();
      if (query.includes("join devices root")) return [[accountState]];
      if (query.startsWith("update devices set send_blocked")) {
        [accountState.send_blocked, accountState.send_block_reason] = params;
        return [{ affectedRows: 1 }];
      }
      if (query.startsWith("update devices set send_paused_until")) {
        [accountState.send_paused_until, accountState.send_pause_reason] = params;
        return [{ affectedRows: 1 }];
      }
      if (query.startsWith("update devices set send_restricted_until")) {
        [accountState.send_restricted_until] = params;
        return [{ affectedRows: 1 }];
      }
      if (query.includes("inbox_messages")) return [inboxRows];
      if (query.includes("from messages")) return [[]];
      return [[]];
    },
  };
  const io = { emit: () => {} };
  const sm = new SessionManager(pool, io, null, "./.sessions");
  return sm;
}

(async () => {
  // --- Gate: reachout restriction only blocks NEW contacts ---
  let sm = makeSM();
  sm.sessions.dev1 = { connected: true, deviceId: 1, uid: 1 };
  sm.assertCanSend("dev1", true);
  ok("no flags -> new contact allowed", true);

  sm.sessions.dev1.restrictedUntil = Date.now() + 60000;
  let threwNew = false;
  try {
    sm.assertCanSend("dev1", true);
  } catch (e) {
    threwNew = e.code === "WA_SEND_BLOCKED" && e.reason === "reachout_restricted";
  }
  ok("463 restriction blocks NEW contact", threwNew);

  let threwExisting = false;
  try {
    sm.assertCanSend("dev1", false);
  } catch (e) {
    threwExisting = true;
  }
  ok("463 restriction does NOT block existing chat", !threwExisting);

  // --- Capping blocks everything ---
  sm.sessions.dev1.cappedUntil = Date.now() + 60000;
  let threwCap = false;
  try {
    sm.assertCanSend("dev1", false);
  } catch (e) {
    threwCap = e.reason === "message_capped";
  }
  ok("475 capping blocks existing chat too", threwCap);

  // --- Batch pause kicks in after BATCH_SIZE sends ---
  sm = makeSM();
  sm.sessions.dev2 = { connected: true, deviceId: 2, uid: 1 };
  sm.assertCanSend("dev2", false);
  await sm.throttleSend("dev2", { isNew: false });
  await sm.throttleSend("dev2", { isNew: false });
  await sm.throttleSend("dev2", { isNew: false }); // 3rd == BATCH_SIZE
  ok("batch pause set after 3 sends", sm.sessions.dev2.pauseUntil > Date.now());
  let threwBatch = false;
  try {
    sm.assertCanSend("dev2", false);
  } catch (e) {
    threwBatch = e.reason === "batch_pause";
  }
  ok("batch pause blocks next send", threwBatch);
  const state = await sm.getSendState("dev2");
  ok("getSendState reports pause", state.pauseRemainingMs > 0 && state.batchSize === 3);

  // --- handleSendError classifies 463 / 475 / 429 without tearing down ---
  sm = makeSM();
  sm.sessions.dev3 = { connected: true, deviceId: 3, uid: 1 };
  const e463 = await sm.handleSendError("dev3", new Error("ack error 463"));
  ok("handleSendError(463) -> reachout_restricted", e463?.reason === "reachout_restricted");
  ok("463 sets restrictedUntil", sm.sessions.dev3.restrictedUntil > Date.now());

  const e475 = await sm.handleSendError("dev3", new Error("message cap error 475"));
  ok("handleSendError(475) -> message_capped", e475?.reason === "message_capped");
  ok("475 sets cappedUntil", sm.sessions.dev3.cappedUntil > Date.now());

  const e429 = await sm.handleSendError("dev3", { output: { statusCode: 429 } });
  ok("handleSendError(429) -> rate_limited", e429?.reason === "rate_limited");
  ok("429 pause is stored at account-family level", sm.pool.accountState.send_pause_reason === "rate_limited");

  const e403 = await sm.handleSendError("dev3", { output: { statusCode: 403 } });
  ok("handleSendError(403) -> null (permanent, no defer)", e403 === null);
  ok("403 marks session error", sm.sessions.dev3.error === true);
  ok("403 opens persistent account-family circuit", sm.pool.accountState.send_blocked === 1);
  let blockedByCircuit = false;
  try {
    await sm.assertAccountCanSend("dev3", false);
  } catch (e) {
    blockedByCircuit = e.code === "WA_SEND_ACCOUNT_BLOCKED";
  }
  ok("persistent 403 circuit prevents sends", blockedByCircuit);
  await sm._markRestricted("dev3", "test restriction");
  ok("later cooldown updates do not clear a permanent 403 circuit", sm.pool.accountState.send_blocked === 1);

  sm = makeSM();
  let autoReplyAttempts = 0;
  sm.sessions.dev6 = {
    connected: true,
    deviceId: 6,
    socket: {
      sendMessage: async () => {
        autoReplyAttempts++;
        throw new Error("connection lost after write");
      },
    },
  };
  let unknownAutoReply = false;
  try {
    await sm.sendSessionMessage("dev6", "628123@s.whatsapp.net", { text: "Reply" });
  } catch (e) {
    unknownAutoReply = e.code === "WA_SEND_UNKNOWN";
  }
  ok("automatic reply with ambiguous outcome is not sent again", unknownAutoReply && autoReplyAttempts === 1);

  // --- isNewContact: inbound history => existing ---
  let sm2 = makeSM([{ 1: 1 }]);
  sm2.sessions.dev4 = { connected: true, deviceId: 4, uid: 1 };
  const isNewWithHistory = await sm2.isNewContact("dev4", "628123@s.whatsapp.net");
  ok("isNewContact=false when inbound exists", isNewWithHistory === false);

  let sm3 = makeSM([]);
  sm3.sessions.dev5 = { connected: true, deviceId: 5, uid: 1 };
  const isNewNoHistory = await sm3.isNewContact("dev5", "628999@s.whatsapp.net");
  ok("isNewContact=true with no history", isNewNoHistory === true);

  // cached second call
  const cached = await sm3.isNewContact("dev5", "628999@s.whatsapp.net");
  ok("isNewContact cached", cached === true);

  console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILED`);
  process.exit(fail === 0 ? 0 : 1);
})();
