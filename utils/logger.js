/**
 * utils/logger.js
 * Centralized Winston logger with colored console + file output
 */

const { createLogger, format, transports } = require('winston');
const path = require('path');

const { combine, timestamp, printf, colorize, errors } = format;

// Custom log format
const logFormat = printf(({ level, message, timestamp, stack }) => {
  return `[${timestamp}] ${level}: ${stack || message}`;
});

const logger = createLogger({
  level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  format: combine(
    timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    errors({ stack: true }),
    logFormat
  ),
  transports: [
    // Console with colors
    new transports.Console({
      format: combine(
        colorize({ all: true }),
        timestamp({ format: 'HH:mm:ss' }),
        logFormat
      ),
    }),
    // File: all logs
    new transports.File({
      filename: path.join(__dirname, '../logs/combined.log'),
      maxsize: 5 * 1024 * 1024, // 5MB
      maxFiles: 3,
    }),
    // File: errors only
    new transports.File({
      filename: path.join(__dirname, '../logs/errors.log'),
      level: 'error',
      maxsize: 5 * 1024 * 1024,
      maxFiles: 3,
    }),
  ],
});

// Track scrape session stats
logger.stats = {
  total: 0,
  success: 0,
  failed: 0,
  withEmail: 0,
  withPhone: 0,
  withWebsite: 0,

  reset() {
    this.total = 0;
    this.success = 0;
    this.failed = 0;
    this.withEmail = 0;
    this.withPhone = 0;
    this.withWebsite = 0;
  },

  record(lead) {
    this.total++;
    if (lead.name) this.success++;
    else this.failed++;
    if (lead.email) this.withEmail++;
    if (lead.phone) this.withPhone++;
    if (lead.website) this.withWebsite++;
  },

  summary() {
    return {
      total: this.total,
      success: this.success,
      failed: this.failed,
      withEmail: this.withEmail,
      withPhone: this.withPhone,
      withWebsite: this.withWebsite,
      emailRate: this.total ? `${Math.round((this.withEmail / this.total) * 100)}%` : '0%',
    };
  },
};

module.exports = logger;
