/**
 * scraper/email.js
 * Email extractor — visits a website's homepage, /contact, and /about pages
 * to find email addresses using regex matching.
 */

require('dotenv').config();
const { createStealthPage, randomDelay } = require('../utils/browser');
const logger = require('../utils/logger');

// Email regex — matches standard email formats
const EMAIL_REGEX = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;

// Pages to check for emails (in order of likelihood)
const EMAIL_PAGES = ['', '/contact', '/about', '/contact-us', '/about-us'];

// Domains to skip (common false positives)
const SKIP_DOMAINS = [
  'example.com', 'domain.com', 'email.com', 'yoursite.com',
  'sentry.io', 'wixpress.com', 'schema.org', 'w3.org',
  'wordpress.org', 'jquery.com', 'googleapis.com',
];

/**
 * Check if an email is likely valid (not a false positive)
 */
function isValidEmail(email) {
  const lower = email.toLowerCase();

  // Skip image file extensions mistaken as emails
  if (/\.(png|jpg|jpeg|gif|svg|webp|css|js|php|html)$/i.test(lower)) return false;

  // Skip known false-positive domains
  if (SKIP_DOMAINS.some((d) => lower.includes(d))) return false;

  // Skip auto-generated/placeholder patterns
  if (/noreply|no-reply|donotreply|test@|admin@example|info@example/.test(lower)) return false;

  // Must have at least one dot in domain
  const parts = lower.split('@');
  if (parts.length !== 2 || !parts[1].includes('.')) return false;

  return true;
}

/**
 * Normalize a URL — ensure it has a protocol
 */
function normalizeUrl(url) {
  if (!url) return null;
  url = url.trim();
  if (!url.startsWith('http')) url = `https://${url}`;
  // Remove trailing slashes
  return url.replace(/\/+$/, '');
}

/**
 * Extract emails from a single URL using a shared browser page.
 * Returns null if page fails to load or no emails found.
 */
async function extractEmailsFromUrl(page, url, timeoutMs = 15000) {
  try {
    await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs,
    });

    // Extract all text content + mailto links from DOM
    const emails = await page.evaluate((regex) => {
      const found = new Set();

      // Check all visible text
      const bodyText = document.body?.innerText || '';
      const matches = bodyText.match(new RegExp(regex)) || [];
      matches.forEach((e) => found.add(e.toLowerCase().trim()));

      // Check mailto: links specifically
      document.querySelectorAll('a[href^="mailto:"]').forEach((el) => {
        const href = el.getAttribute('href') || '';
        const email = href.replace('mailto:', '').split('?')[0].trim();
        if (email) found.add(email.toLowerCase());
      });

      // Check meta tags (some sites put contact email in meta)
      document.querySelectorAll('meta[content]').forEach((el) => {
        const content = el.getAttribute('content') || '';
        const m = content.match(new RegExp(regex));
        if (m) m.forEach((e) => found.add(e.toLowerCase().trim()));
      });

      return [...found];
    }, EMAIL_REGEX.source);

    return emails.filter(isValidEmail);
  } catch (err) {
    logger.debug(`Email page failed [${url}]: ${err.message}`);
    return [];
  }
}

/**
 * Main email extraction function.
 * Given a website URL and a browser instance, scrapes multiple pages
 * and returns the first valid email found (deduplicated).
 *
 * @param {object} browser - Puppeteer browser instance
 * @param {string} websiteUrl - The business website URL
 * @returns {string|null} - First valid email or null
 */
async function extractEmailFromWebsite(browser, websiteUrl) {
  if (!websiteUrl) return null;

  const base = normalizeUrl(websiteUrl);
  if (!base) return null;

  let page = null;
  try {
    page = await browser.newPage();

    // Lightweight page setup for email scraping
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
    );

    // Block images and media for speed
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (['image', 'media', 'font'].includes(req.resourceType())) {
        req.abort();
      } else {
        req.continue();
      }
    });

    const allEmails = new Set();

    for (const path of EMAIL_PAGES) {
      const url = `${base}${path}`;
      logger.debug(`Checking email page: ${url}`);

      const emails = await extractEmailsFromUrl(page, url);
      emails.forEach((e) => allEmails.add(e));

      // If we found emails on homepage, skip subpages
      if (path === '' && allEmails.size > 0) break;

      // Small delay between page visits
      await randomDelay(500, 1200);
    }

    const emailList = [...allEmails];

    if (emailList.length > 0) {
      logger.debug(`Found ${emailList.length} email(s) at ${base}: ${emailList.join(', ')}`);
      // Prefer non-generic emails (not info@, contact@)
      const preferred = emailList.find(
        (e) => !e.startsWith('info@') && !e.startsWith('contact@') && !e.startsWith('support@')
      );
      return preferred || emailList[0];
    }

    return null;
  } catch (err) {
    logger.warn(`Email extraction failed for ${websiteUrl}: ${err.message}`);
    return null;
  } finally {
    if (page) {
      try { await page.close(); } catch (_) {}
    }
  }
}

module.exports = { extractEmailFromWebsite };
