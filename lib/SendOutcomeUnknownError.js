class SendOutcomeUnknownError extends Error {
  constructor(cause) {
    super(
      "The message send outcome is unknown; it was not retried automatically.",
      { cause },
    );
    this.name = "SendOutcomeUnknownError";
    this.code = "WA_SEND_UNKNOWN";
  }
}

module.exports = SendOutcomeUnknownError;
