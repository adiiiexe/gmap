/**
 * utils/browser.js
 * Stealth Puppeteer browser factory with anti-detection measures.
 * Handles proxy, user-agent rotation, and fingerprint spoofing.
 */

require('dotenv').config();
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const logger = require('./logger');

// Apply all stealth evasions
puppeteer.use(StealthPlugin());

// ─── User Agent Pool ────────────────────────────────────────────────────────
const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36 Edg/118.0.0.0',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 13_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/121.0',
];

/**
 * Returns a random user agent from the pool
 */
function getRandomUserAgent() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

/**
 * Random delay between min and max ms (human simulation)
 */
function randomDelay(
  min = parseInt(process.env.MIN_DELAY_MS) || 1000,
  max = parseInt(process.env.MAX_DELAY_MS) || 3000
) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Launch a stealth Puppeteer browser instance.
 * Optionally uses proxy from environment variables.
 */
async function launchBrowser() {
  const args = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-accelerated-2d-canvas',
    '--disable-gpu',
    '--window-size=1366,768',
    '--disable-blink-features=AutomationControlled',
    '--disable-infobars',
    '--lang=en-US,en',
  ];

  // Proxy support
  if (process.env.PROXY_HOST && process.env.PROXY_PORT) {
    args.push(`--proxy-server=${process.env.PROXY_HOST}:${process.env.PROXY_PORT}`);
    logger.info(`Using proxy: ${process.env.PROXY_HOST}:${process.env.PROXY_PORT}`);
  }

  const browser = await puppeteer.launch({
    headless: process.env.HEADLESS !== 'false',
    args,
    ignoreHTTPSErrors: true,
    defaultViewport: { width: 1366, height: 768 },
  });

  logger.debug('Browser launched successfully');
  return browser;
}

/**
 * Create a new stealth page with hardened settings.
 */
async function createStealthPage(browser) {
  const page = await browser.newPage();
  const userAgent = getRandomUserAgent();

  await page.setUserAgent(userAgent);
  await page.setExtraHTTPHeaders({
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  });

  // Proxy authentication if credentials provided
  if (process.env.PROXY_USER && process.env.PROXY_PASS) {
    await page.authenticate({
      username: process.env.PROXY_USER,
      password: process.env.PROXY_PASS,
    });
  }

  // Block heavy resources to speed up scraping
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const type = req.resourceType();
    const blockedTypes = ['image', 'font', 'media'];
    const blockedDomains = ['doubleclick.net', 'googlesyndication.com', 'google-analytics.com'];

    const url = req.url();
    const isBlockedDomain = blockedDomains.some((d) => url.includes(d));

    if (blockedTypes.includes(type) || isBlockedDomain) {
      req.abort();
    } else {
      req.continue();
    }
  });

  // Override navigator properties to avoid detection
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
  });

  return page;
}

module.exports = { launchBrowser, createStealthPage, randomDelay, getRandomUserAgent };
