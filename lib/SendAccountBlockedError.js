class SendAccountBlockedError extends Error {
  constructor(reason = "Account sending is blocked pending manual review.") {
    super(reason);
    this.name = "SendAccountBlockedError";
    this.code = "WA_SEND_ACCOUNT_BLOCKED";
  }
}

module.exports = SendAccountBlockedError;
