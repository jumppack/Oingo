import pino from 'pino';

/**
 * Structured JSON logger using pino.
 * - Log level controlled by LOG_LEVEL env var (default: info)
 * - No PII (emails, exact coordinates) in log lines — only user IDs
 * - Outputs to stdout (CloudWatch picks it up)
 */
export const logger = pino({
  level: process.env['LOG_LEVEL'] ?? 'info',
  // Rename pino's 'msg' field to 'message' for CloudWatch Logs Insights compatibility
  messageKey: 'message',
  // Timestamp in ISO format
  timestamp: pino.stdTimeFunctions.isoTime,
  // Redact sensitive fields if they ever leak into log calls
  redact: {
    paths: [
      'email',
      'password',
      'token',
      '*.email',
      '*.password',
      '*.token',
      // Never log raw coordinates
      'lat',
      'lng',
      'latitude',
      'longitude',
      '*.lat',
      '*.lng',
      '*.latitude',
      '*.longitude',
    ],
    censor: '[REDACTED]',
  },
  // Base fields on every log line
  base: {
    service: 'proximity-social-api',
    env: process.env['NODE_ENV'] ?? 'unknown',
  },
  formatters: {
    level: (label) => ({ level: label }),
  },
});

export type Logger = typeof logger;
