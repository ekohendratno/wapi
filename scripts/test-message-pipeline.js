const assert = require("node:assert/strict");
const CronManager = require("../lib/CronManager");
const MessageManager = require("../lib/MessageManager");

process.env.FEATURE_OPT_IN = "1";
process.env.WA_ACCOUNT_DAILY_LIMIT = "250";

class MessagePool {
  constructor() {
    this.messages = [];
    this.nextId = 1;
    this.optInStatus = "approved";
    this.accountUsageOverride = null;
  }

  async getConnection() {
    return {
      query: (sql, params) => this.query(sql, params),
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    };
  }

  async query(sql, params = []) {
    const query = String(sql).replace(/\s+/g, " ").trim().toLowerCase();

    if (query.includes("from users where api_key = ?")) {
      return [[{ uid: 7 }]];
    }
    if (query.includes("from devices d") && query.includes("device_key = ?")) {
      return [[{ id: 11, limit_daily: 0, owner_uid: 7, access_type: "owner" }]];
    }
    if (query.startsWith("select id, uid, device_key, session_parent from devices")) {
      return [[{ id: 11, uid: 7, device_key: "test-device", session_parent: null }]];
    }
    if (query.startsWith("select id, device_key from devices")) {
      return [[{ id: 11, device_key: "test-device" }]];
    }
    if (query.startsWith("select id from devices where id = ? for update")) {
      return [[{ id: 11 }]];
    }
    if (query.includes("join devices d on d.id = m.device_id")) {
      const total =
        this.accountUsageOverride ??
        this.messages.reduce((sum, message) => sum + message.recipient_count, 0);
      return [[{ total }]];
    }
    if (query.includes("as senttoday")) {
      const sentToday = this.messages
        .filter((message) => ["sent", "processing"].includes(message.status))
        .reduce((sum, message) => sum + message.recipient_count, 0);
      return [[{ sentToday }]];
    }
    if (query.includes("as total")) {
      const total = this.messages.reduce(
        (sum, message) => sum + message.recipient_count,
        0,
      );
      return [[{ total }]];
    }
    if (query.startsWith("select jid, phone from contacts")) return [[]];
    if (query.startsWith("select status from opt_ins")) {
      return [[{ status: this.optInStatus }]];
    }
    if (query.startsWith("insert into messages")) {
      if (query.includes("'direct send in progress'")) {
        const [uid, device_id, type, number, message, tags] = params;
        const id = this.nextId++;
        this.messages.push({
          id,
          uid,
          device_id,
          type,
          number,
          message,
          recipient_count: 1,
          tags,
          status: "processing",
          response: "Direct send in progress",
        });
        return [{ insertId: id }];
      }
      const [uid, deviceId, type, number, message, recipient_count, tags] = params;
      const id = this.nextId++;
      this.messages.push({
        id,
        uid,
        device_id: deviceId,
        type,
        number,
        message,
        recipient_count,
        tags,
        status: "pending",
        response: "",
      });
      return [{ insertId: id }];
    }
    if (query.startsWith("select opt_in_required")) {
      return [[{ opt_in_required: 0 }]];
    }
    if (query.startsWith("select limit_daily from devices")) {
      return [[{ limit_daily: 0 }]];
    }
    if (query.startsWith("update messages set status='processing'")) {
      for (const message of this.messages) {
        if (
          message.status === "pending" &&
          message.type === params[1] &&
          message.uid === params[2] &&
          message.device_id === params[3]
        ) {
          message.status = "processing";
        }
      }
      return [{ affectedRows: 1 }];
    }
    if (query.startsWith("select * from messages")) {
      return [
        this.messages.filter(
          (message) =>
            message.status === "processing" &&
            message.type === params[0] &&
            message.uid === params[1] &&
            message.device_id === params[2],
        ),
      ];
    }
    if (
      query.startsWith("select 1 from inbox_messages") ||
      query.startsWith("select 1 from messages")
    ) {
      return [[]];
    }
    if (query.startsWith("insert into contacts")) return [{ affectedRows: 1 }];
    if (
      query.startsWith("update messages set status=?") ||
      query.startsWith("update messages set status = ?")
    ) {
      const [status, response, , id] = params;
      const message = this.messages.find((item) => item.id === id);
      if (message) Object.assign(message, { status, response });
      return [{ affectedRows: message ? 1 : 0 }];
    }
    if (query.startsWith("update messages set status='pending'")) {
      const [response, , id] = params;
      const message = this.messages.find((item) => item.id === id);
      if (message) Object.assign(message, { status: "pending", response });
      return [{ affectedRows: message ? 1 : 0 }];
    }
    if (query.startsWith("update messages set status = 'pending'")) {
      const [, id] = params;
      const message = this.messages.find((item) => item.id === id);
      if (message) Object.assign(message, { status: "pending" });
      return [{ affectedRows: message ? 1 : 0 }];
    }
    if (query.startsWith("update messages set status='unknown'")) {
      const [response, , id] = params;
      const message = this.messages.find((item) => item.id === id);
      if (message) Object.assign(message, { status: "unknown", response });
      return [{ affectedRows: message ? 1 : 0 }];
    }
    if (query.startsWith("update messages set status = 'unknown'")) {
      let affectedRows = 0;
      for (const message of this.messages) {
        if (message.status === "processing") {
          message.status = "unknown";
          affectedRows++;
        }
      }
      return [{ affectedRows }];
    }
    if (query.includes("from (") && query.includes("active_sessions")) {
      if (params[1] > 0) return [[]];
      return [[{
        uid: 7,
        api_key: "test-api-key",
        device_key: "test-device",
        device_id: 11,
        access_type: "owner",
      }]];
    }

    throw new Error(`Unexpected SQL in message pipeline test: ${query}`);
  }
}

function createSessionManager(sendError = null) {
  const sent = [];
  const session = {
    connected: true,
    socket: {
      sendPresenceUpdate: async () => {},
      sendMessage: async (jid, payload) => {
        if (sendError) throw sendError;
        sent.push({ jid, payload });
        return { key: { remoteJid: jid, id: "baileys-message-id" } };
      },
    },
  };
  return {
    sent,
    manager: {
      MAX_NEW_CONTACTS_PER_REQUEST: 20,
      getSession: () => session,
      isNewContact: async () => false,
      assertCanSend: () => {},
      assertAccountCanSend: async () => {},
      throttleSend: async () => {},
      rememberSentMessage: () => {},
      handleSendError: async (_key, error) =>
        error?.message?.includes("temporary restriction")
          ? {
              code: "WA_SEND_BLOCKED",
              reason: "reachout_restricted",
              retryAfterMs: 1000,
            }
          : null,
    },
  };
}

async function runQueuedMessage(sendError = null) {
  const pool = new MessagePool();
  const { manager: sessionManager, sent } = createSessionManager(sendError);
  const messageManager = new MessageManager(pool, sessionManager);
  const cronManager = new CronManager(pool, messageManager, sessionManager, {});
  cronManager.delay = async () => {};
  cronManager.randomDelay = () => 0;

  const registered = await messageManager.registerMessage(
    "test-api-key",
    "test-device",
    { to: "6281234567890", text: "Hello {{phone}}" },
  );
  assert.equal(registered.status, true);
  assert.equal(pool.messages[0].status, "pending");

  await cronManager.processMessagesByType("personal");
  return { message: pool.messages[0], sent };
}

(async () => {
  const success = await runQueuedMessage();
  assert.equal(success.message.status, "sent");
  assert.equal(success.sent.length, 1);
  assert.deepEqual(success.sent[0], {
    jid: "6281234567890@s.whatsapp.net",
    payload: { text: "Hello 6281234567890" },
  });
  console.log("PASS: queued message is processed by cron and sent through the Baileys socket");

  const deferred = await runQueuedMessage(new Error("temporary restriction"));
  assert.equal(deferred.message.status, "pending");
  assert.equal(deferred.sent.length, 0);
  console.log("PASS: deferred Baileys send remains pending for a later cron retry");

  const uncertain = await runQueuedMessage(new Error("socket disconnected after send"));
  assert.equal(uncertain.message.status, "unknown");
  assert.equal(uncertain.sent.length, 0);
  console.log("PASS: ambiguous send outcome is marked unknown and not retried");

  const directPool = new MessagePool();
  const directSession = createSessionManager(new Error("socket disconnected"));
  const directManager = new MessageManager(directPool, directSession.manager);
  const directResult = await directManager.sendMessage(
    "test-api-key",
    "test-device",
    "6281234567890",
    "Hello",
    0,
    "",
    { recordDirect: true },
  );
  assert.equal(directResult.data.results[0].unknown, true);
  assert.equal(directPool.messages[0].status, "unknown");
  console.log("PASS: direct API sends persist reserved messages as unknown on ambiguous outcome");

  const interruptedBatchPool = new MessagePool();
  const interruptedSession = createSessionManager(new Error("socket disconnected"));
  const interruptedManager = new MessageManager(
    interruptedBatchPool,
    interruptedSession.manager,
  );
  const interruptedCron = new CronManager(
    interruptedBatchPool,
    interruptedManager,
    interruptedSession.manager,
    {},
  );
  interruptedCron.delay = async () => {};
  interruptedCron.randomDelay = () => 0;
  for (let i = 0; i < 2; i++) {
    const queued = await interruptedManager.registerMessage(
      "test-api-key",
      "test-device",
      { to: `628123456789${i}`, text: "Hello" },
    );
    assert.equal(queued.status, true);
  }
  await interruptedCron.processMessagesByType("personal");
  assert.equal(interruptedBatchPool.messages[0].status, "unknown");
  assert.equal(interruptedBatchPool.messages[1].status, "pending");
  console.log("PASS: ambiguous send stops the device batch and releases later messages");

  const pendingPool = new MessagePool();
  pendingPool.optInStatus = "pending";
  const pendingManager = new MessageManager(pendingPool, createSessionManager().manager);
  const blockedByConsent = await pendingManager.registerMessage(
    "test-api-key",
    "test-device",
    { to: "6281234567890", text: "Hello" },
  );
  assert.equal(blockedByConsent.status, false);
  assert.equal(pendingPool.messages.length, 0);
  const consentRequest = await pendingManager.registerMessage(
    "test-api-key",
    "test-device",
    { to: "6281234567890", text: "Please confirm", tags: "opt-in" },
  );
  assert.equal(consentRequest.status, false);
  assert.equal(
    (await pendingManager.checkOptInStatus(7, "6281234567890", "opt-in")).allowed,
    true,
  );
  console.log("PASS: public sends are gated; only internal consent requests may reach pending recipients");

  const previousFeatureOptIn = process.env.FEATURE_OPT_IN;
  process.env.FEATURE_OPT_IN = "0";
  const optOutPool = new MessagePool();
  optOutPool.optInStatus = "blocked";
  const optOutManager = new MessageManager(optOutPool, createSessionManager().manager);
  const noSendAfterOptOut = await optOutManager.registerMessage(
    "test-api-key",
    "test-device",
    { to: "6281234567890", text: "Hello" },
  );
  assert.equal(noSendAfterOptOut.status, false);
  process.env.FEATURE_OPT_IN = previousFeatureOptIn;
  console.log("PASS: explicit opt-out remains enforced even when the opt-in gate is disabled");

  const optedOutPool = new MessagePool();
  optedOutPool.optInStatus = "blocked";
  const optedOutManager = new MessageManager(optedOutPool, createSessionManager().manager);
  const blockedInvitation = await optedOutManager.registerMessage(
    "test-api-key",
    "test-device",
    { to: "6281234567890", text: "Please confirm", tags: "opt-in" },
  );
  assert.equal(blockedInvitation.status, false);
  assert.equal(
    (await optedOutManager.checkOptInStatus(7, "6281234567890", "opt-in")).allowed,
    false,
  );
  console.log("PASS: opt-in invitation tag cannot override opt-out");

  const cappedPool = new MessagePool();
  cappedPool.messages.push({
    id: 89,
    device_id: 12,
    recipient_count: 225,
    status: "sent",
  });
  const cappedManager = new MessageManager(cappedPool, createSessionManager().manager);
  const oldLimit = cappedManager.accountDailyLimit;
  cappedManager.accountDailyLimit = 250;
  const capped = await cappedManager.registerMessage(
    "test-api-key",
    "test-device",
    { to: "6281234567890", text: "Hello" },
  );
  assert.equal(capped.status, false);
  assert.match(capped.message, /Batas aman harian akun WhatsApp/);
  cappedManager.accountDailyLimit = oldLimit;
  console.log("PASS: family-wide account quota blocks requests at the safe cap");

  const recoveryPool = new MessagePool();
  recoveryPool.messages.push({ id: 90, status: "processing", recipient_count: 1 });
  const recoveryManager = new CronManager(
    recoveryPool,
    new MessageManager(recoveryPool, createSessionManager().manager),
    createSessionManager().manager,
    {},
  );
  assert.equal(await recoveryManager.recoverProcessingMessages(), 1);
  assert.equal(recoveryPool.messages[0].status, "unknown");
  console.log("PASS: interrupted processing messages recover as unknown, not retryable");
})();
