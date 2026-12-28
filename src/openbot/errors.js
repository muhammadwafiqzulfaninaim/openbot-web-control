export class OpenBotError extends Error {
  /**
   * @param {string} message
   * @param {object} [options]
   * @param {number} [options.status]
   * @param {string} [options.code]
   * @param {boolean} [options.stale]
   */
  constructor(message, { status, code = 'openbot_error', stale = false } = {}) {
    super(message);
    this.name = 'OpenBotError';
    this.status = status;
    this.code = code;
    this.stale = stale;
  }
}

export class OpenBotNotConfiguredError extends OpenBotError {
  constructor(
    message = 'OpenBot is not connected. Enable "Local scripts" on an OpenBot agent, ' +
      'then set OPENBOT_API_URL and OPENBOT_API_TOKEN (or OPENBOT_AUTOMATION_DIR).',
  ) {
    super(message, { status: 503, code: 'openbot_not_configured' });
    this.name = 'OpenBotNotConfiguredError';
  }
}

export class OpenBotTimeoutError extends OpenBotError {
  constructor(message = 'OpenBot did not respond in time.') {
    super(message, { status: 504, code: 'openbot_timeout' });
    this.name = 'OpenBotTimeoutError';
  }
}
