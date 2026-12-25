class SendBlockedError extends Error {
  constructor(reason, retryAfterMs = 0) {
    super(`Send blocked: ${reason}`);
    this.name = "SendBlockedError";
    this.code = "WA_SEND_BLOCKED";
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

module.exports = SendBlockedError;
