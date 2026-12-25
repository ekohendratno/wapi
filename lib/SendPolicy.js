const SendBlockedError = require("./SendBlockedError");
const SendAccountBlockedError = require("./SendAccountBlockedError");

class SendPolicy {
  constructor(sessionManager) {
    this.sessionManager = sessionManager;
  }

  async throttleSend(key, opts = {}) {
    const manager = this.sessionManager;
    const isNew = !!opts.isNew;
    const minGap = isNew
      ? manager.SEND_NEW_MIN_GAP_MS
      : manager.SEND_MIN_GAP_MS;
    const jitter = isNew
      ? manager.SEND_NEW_JITTER_MS
      : manager.SEND_JITTER_MS;

    const now = Date.now();
    const last = manager.sendThrottle.get(key) || 0;
    const wait = last + minGap + Math.floor(Math.random() * jitter) - now;
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    manager.sendThrottle.set(key, Date.now());

    const count = (manager.batchCounter.get(key) || 0) + 1;
    if (manager.BATCH_SIZE > 0 && count >= manager.BATCH_SIZE) {
      manager.batchCounter.set(key, 0);
      const session = manager.sessions[key];
      if (session) {
        session.pauseUntil = Date.now() + manager.BATCH_PAUSE_MS;
        manager.logger.warn(
          `Device ${key} reached batch of ${manager.BATCH_SIZE}. Pausing sends for ${Math.round(
            manager.BATCH_PAUSE_MS / 60000,
          )} min.`,
        );
      }
    } else {
      manager.batchCounter.set(key, count);
    }
  }

  async isNewContact(key, jid) {
    const manager = this.sessionManager;
    const session = manager.sessions[key];
    if (!session) return true;

    const cleanJid = String(jid || "").replace(/:[0-9]+@/, "@");
    const number = cleanJid.split("@")[0].replace(/\D/g, "");
    const cacheKey = `${key}:${cleanJid}`;

    const cached = manager.contactTierCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < manager.CONTACT_TIER_TTL_MS) {
      return cached.isNew;
    }

    let isNew = true;
    try {
      const [rows] = await manager.pool.query(
        `SELECT 1 FROM inbox_messages
           WHERE device_key = ? AND from_me = 0
             AND (remote_jid = ? OR remote_jid LIKE ?)
           LIMIT 1`,
        [key, cleanJid, `${number}@%`],
      );
      if (rows.length > 0) {
        isNew = false;
      } else if (number) {
        const [sent] = await manager.pool.query(
          `SELECT 1 FROM messages
             WHERE device_id = ? AND number LIKE ? AND status = 'sent'
           LIMIT 1`,
          [session.deviceId, `%${number}%`],
        );
        if (sent.length > 0) isNew = false;
      }
    } catch (error) {
      // Apply the slower first-contact pacing when history cannot be checked.
      isNew = true;
    }

    manager.contactTierCache.set(cacheKey, { isNew, ts: Date.now() });
    return isNew;
  }

  assertCanSend(key, isNew = false) {
    const manager = this.sessionManager;
    const session = manager.sessions[key];
    if (!session) return;
    const now = Date.now();

    if (session.restrictedUntil && now < session.restrictedUntil && isNew) {
      throw new SendBlockedError(
        "reachout_restricted",
        session.restrictedUntil - now,
      );
    }
    if (session.cappedUntil && now < session.cappedUntil) {
      throw new SendBlockedError("message_capped", session.cappedUntil - now);
    }
    if (session.pauseUntil && now < session.pauseUntil) {
      throw new SendBlockedError("batch_pause", session.pauseUntil - now);
    }
  }

  async getAccountRoot(key) {
    const manager = this.sessionManager;
    const session = manager.sessions[key];
    if (!session) return null;
    if (!session.deviceId) {
      throw new Error(`Unable to resolve account send policy for device ${key}.`);
    }

    const [rows] = await manager.pool.query(
      `SELECT root.id, root.send_blocked, root.send_block_reason,
              root.send_pause_reason,
              GREATEST(0, TIMESTAMPDIFF(MICROSECOND, NOW(), root.send_paused_until) / 1000)
                AS send_pause_remaining_ms,
              GREATEST(0, TIMESTAMPDIFF(MICROSECOND, NOW(), root.send_restricted_until) / 1000)
                AS send_restricted_remaining_ms
       FROM devices d
       JOIN devices root
         ON root.uid = d.uid
        AND root.device_key = COALESCE(NULLIF(d.session_parent, ''), d.device_key)
       WHERE d.id = ?
       LIMIT 1`,
      [session.deviceId],
    );
    if (!rows.length) {
      throw new Error(`Unable to resolve account send policy for device ${key}.`);
    }
    return rows[0];
  }

  async assertAccountCanSend(key, isNew = false) {
    const root = await this.getAccountRoot(key);
    if (!root) return;

    if (Number(root.send_blocked) === 1) {
      throw new SendAccountBlockedError(
        root.send_block_reason || "Account sending is blocked pending manual review.",
      );
    }

    const pauseRemaining = Number(root.send_pause_remaining_ms || 0);
    if (pauseRemaining > 0) {
      throw new SendBlockedError(
        root.send_pause_reason || "account_paused",
        pauseRemaining,
      );
    }

    const restrictedRemaining = Number(root.send_restricted_remaining_ms || 0);
    if (isNew && restrictedRemaining > 0) {
      throw new SendBlockedError(
        "reachout_restricted",
        restrictedRemaining,
      );
    }
  }

  async updateAccountRoot(key, values) {
    const root = await this.getAccountRoot(key);
    if (!root) return;
    const assignments = [];
    const params = [];
    if (Object.hasOwn(values, "blocked")) {
      assignments.push("send_blocked = ?", "send_block_reason = ?");
      params.push(values.blocked ? 1 : 0, values.blockReason || null);
    }
    if (Object.hasOwn(values, "pausedUntil")) {
      assignments.push("send_paused_until = ?", "send_pause_reason = ?");
      params.push(values.pausedUntil, values.pauseReason || null);
    }
    if (Object.hasOwn(values, "restrictedUntil")) {
      assignments.push("send_restricted_until = ?");
      params.push(values.restrictedUntil);
    }
    if (!assignments.length) return;
    await this.sessionManager.pool.query(
      `UPDATE devices SET ${assignments.join(", ")} WHERE id = ?`,
      [...params, root.id],
    );
  }

  async setDeviceStatus(key, status) {
    const manager = this.sessionManager;
    try {
      if (typeof manager.deviceManager?.updateDeviceStatus === "function") {
        await manager.deviceManager.updateDeviceStatus(key, status);
      }
    } catch (error) {
      manager.logger.warn(
        `Failed to update device ${key} status to ${status}: ${error.message}`,
      );
    }
  }

  async markRestricted(key, source = "463") {
    const manager = this.sessionManager;
    const session = manager.sessions[key];
    const restrictedUntil = Date.now() + manager.REACHOUT_COOLDOWN_MS;
    if (session) {
      session.restrictedUntil = restrictedUntil;
    }
    await this.updateAccountRoot(key, {
      restrictedUntil: new Date(restrictedUntil),
    });
    manager.logger.error(
      `Device ${key} reachout-restricted (${source}). New-contact sends paused across the device family for ${Math.round(
        manager.REACHOUT_COOLDOWN_MS / 3600000,
      )}h; session stays connected.`,
    );
    await this.setDeviceStatus(key, "restricted");
  }

  async markCapped(key, source = "475") {
    const manager = this.sessionManager;
    const session = manager.sessions[key];
    const pausedUntil = Date.now() + manager.CAP_COOLDOWN_MS;
    if (session) session.cappedUntil = pausedUntil;
    await this.updateAccountRoot(key, {
      pausedUntil: new Date(pausedUntil),
      pauseReason: "message_capped",
    });
    manager.logger.error(
      `Device ${key} message-capped (${source}). Outbound sends paused ${Math.round(
        manager.CAP_COOLDOWN_MS / 60000,
      )} min across the device family; session stays connected.`,
    );
    await this.setDeviceStatus(key, "capped");
  }

  async handleSendError(key, error) {
    const manager = this.sessionManager;
    const msg = String((error && error.message) || error || "");
    const code = error?.output?.statusCode || error?.data?.statusCode || null;

    if (msg.includes("463") || /reachout|restricted/i.test(msg)) {
      await this.markRestricted(key, "send error 463");
      return new SendBlockedError(
        "reachout_restricted",
        manager.REACHOUT_COOLDOWN_MS,
      );
    }

    if (msg.includes("475") || /message cap/i.test(msg)) {
      await this.markCapped(key, "send error 475");
      return new SendBlockedError("message_capped", manager.CAP_COOLDOWN_MS);
    }

    if (code === 403 || msg.includes("403")) {
      const session = manager.sessions[key];
      if (session) {
        session.error = true;
        session.lastError = "Account blocked (403).";
      }
      await this.updateAccountRoot(key, {
        blocked: true,
        blockReason: "WhatsApp rejected sending (403); manual review is required.",
      });
      manager.logger.error(`Device ${key} blocked (403) during send.`);
      await this.setDeviceStatus(key, "blocked");
      return null;
    }

    if (code === 429 || msg.includes("429")) {
      const session = manager.sessions[key];
      const pausedUntil = Date.now() + 5 * 60 * 1000;
      if (session) session.pauseUntil = pausedUntil;
      await this.updateAccountRoot(key, {
        pausedUntil: new Date(pausedUntil),
        pauseReason: "rate_limited",
      });
      manager.logger.warn(`Device ${key} rate limited (429). Pausing 5 min.`);
      return new SendBlockedError("rate_limited", 5 * 60 * 1000);
    }

    return null;
  }

  async getSendState(key) {
    const manager = this.sessionManager;
    const session = manager.sessions[key];
    if (!session) return null;
    const now = Date.now();
    const account = await this.getAccountRoot(key);
    return {
      restrictedUntil: session.restrictedUntil || 0,
      cappedUntil: session.cappedUntil || 0,
      pauseUntil: session.pauseUntil || 0,
      restrictedRemainingMs: Math.max(0, (session.restrictedUntil || 0) - now),
      cappedRemainingMs: Math.max(0, (session.cappedUntil || 0) - now),
      pauseRemainingMs: Math.max(0, (session.pauseUntil || 0) - now),
      batchCount: manager.batchCounter.get(key) || 0,
      batchSize: manager.BATCH_SIZE,
      accountBlocked: Number(account?.send_blocked || 0) === 1,
      accountBlockReason: account?.send_block_reason || null,
      accountPauseReason: account?.send_pause_reason || null,
      accountPauseRemainingMs: Number(account?.send_pause_remaining_ms || 0),
      accountRestrictedRemainingMs: Number(
        account?.send_restricted_remaining_ms || 0,
      ),
    };
  }
}

module.exports = SendPolicy;
