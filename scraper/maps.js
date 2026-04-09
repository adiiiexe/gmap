/**
 * scraper/maps.js
 * Core Google Maps scraper.
 * Searches Google Maps, scrolls results, extracts listing details.
 * Uses flexible selectors + multiple fallback strategies.
 */

require('dotenv').config();
const pRetry = require('p-retry');
const pLimit = require('p-limit');
const { launchBrowser, createStealthPage, randomDelay } = require('../utils/browser');
const { extractEmailFromWebsite } = require('./email');
const logger = require('../utils/logger');

const MAX_RESULTS = parseInt(process.env.MAX_RESULTS) || 20;
const PAGE_TIMEOUT = parseInt(process.env.PAGE_TIMEOUT_MS) || 30000;
const SCROLL_DELAY = parseInt(process.env.SCROLL_DELAY_MS) || 2000;
const DETAIL_CONCURRENCY = parseInt(process.env.DETAIL_CONCURRENCY) || 3;
const EMAIL_CONCURRENCY = parseInt(process.env.EMAIL_CONCURRENCY) || 2;

// ─── Selector Strategies ────────────────────────────────────────────────────
// Google Maps changes its selectors frequently.
// We try multiple approaches for resilience.

const SELECTORS = {
  // Result panel container (left sidebar)
  resultContainer: [
    'div[role="feed"]',
    'div.m6QErb[aria-label]',
    'div.section-layout-root',
  ],

  // Individual listing cards
  listingCard: [
    'div.Nv2PK',
    'div[jsaction*="mouseover:pane"]',
    'a[href*="/maps/place/"]',
    'div.lI9IFe',
  ],

  // Business name inside detail panel
  businessName: [
    'h1.DUwDvf',
    'h1[data-attrid="title"]',
    'div.tAiQdd h1',
    'h1.fontHeadlineLarge',
    '.SPZz6b h1',
  ],

  // Phone number in detail panel
  phone: [
    'button[data-tooltip*="phone"] div.fontBodyMedium',
    'button[aria-label*="phone"] .Io6YTe',
    'span[aria-label*="phone"]',
    '[data-item-id*="phone"] .fontBodyMedium',
    'button[data-tooltip*="Phone"] .Io6YTe',
  ],

  // Website link
  website: [
    'a[data-tooltip*="website"]',
    'a[aria-label*="website"]',
    'a[data-item-id*="authority"]',
    'a[href]:not([href*="google"]):not([href*="maps"])[aria-label]',
  ],

  // Address
  address: [
    'button[data-tooltip*="address"] div.fontBodyMedium',
    'button[aria-label*="address"] .Io6YTe',
    '[data-item-id*="address"] .fontBodyMedium',
    'div.rogA2c .Io6YTe',
  ],
};

/**
 * Try multiple CSS selectors until one returns a result.
 * @returns {string|null}
 */
async function trySelectors(page, selectorList, attribute = null) {
  for (const selector of selectorList) {
    try {
      await page.waitForSelector(selector, { timeout: 3000 });
      const value = await page.evaluate(
        (sel, attr) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          if (attr) return el.getAttribute(attr) || el.textContent?.trim() || null;
          return el.textContent?.trim() || el.getAttribute('href') || null;
        },
        selector,
        attribute
      );
      if (value) return value;
    } catch (_) {
      // Selector not found, try next
    }
  }
  return null;
}

/**
 * Scroll the results panel to load more listings.
 * Google Maps uses virtual scroll (infinite scroll).
 */
async function scrollResultsPanel(page, targetCount) {
  logger.debug(`Scrolling to load ${targetCount} results...`);

  // Find the scrollable container
  const containerSelector = SELECTORS.resultContainer.join(', ');

  for (let attempt = 0; attempt < 15; attempt++) {
    // Count current listings
    const currentCount = await page.evaluate((selectors) => {
      for (const sel of selectors) {
        const items = document.querySelectorAll(sel);
        if (items.length > 0) return items.length;
      }
      return 0;
    }, SELECTORS.listingCard);

    logger.debug(`Scroll attempt ${attempt + 1}: ${currentCount} listings loaded`);

    if (currentCount >= targetCount) break;

    // Check for "end of results" message
    const isEnd = await page.evaluate(() => {
      const body = document.body.innerText;
      return body.includes("You've reached the end") || body.includes('No more results');
    });

    if (isEnd) {
      logger.debug('Reached end of results');
      break;
    }

    // Scroll the results container
    await page.evaluate((selectors) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el) {
          el.scrollTop += 1200;
          return;
        }
      }
      // Fallback: scroll window
      window.scrollBy(0, 1200);
    }, SELECTORS.resultContainer);

    await randomDelay(SCROLL_DELAY - 500, SCROLL_DELAY + 500);
  }
}

/**
 * Extract all listing links from the current results panel.
 * Returns array of { link, name } objects.
 */
async function extractListingLinks(page, maxCount) {
  return await page.evaluate(
    (cardSelectors, max) => {
      const links = [];
      const seen = new Set();

      // Strategy 1: Find clickable cards
      for (const selector of cardSelectors) {
        const elements = document.querySelectorAll(selector);
        for (const el of elements) {
          // Try to find the href
          const anchor = el.querySelector('a[href*="/maps/place/"]') || el.closest('a[href*="/maps/place/"]') || (el.tagName === 'A' ? el : null);

          const href = anchor?.href || '';
          if (!href || seen.has(href)) continue;

          // Extract name from card
          const nameEl = el.querySelector('.qBF1Pd, .fontHeadlineSmall, .NrDZNb, span[jstcache]');
          const name = nameEl?.textContent?.trim() || '';

          seen.add(href);
          links.push({ link: href, name });

          if (links.length >= max) break;
        }
        if (links.length >= max) break;
      }

      return links;
    },
    SELECTORS.listingCard,
    maxCount
  );
}

/**
 * Extract detailed info from an open business detail panel.
 * Called after clicking a listing.
 */
async function extractBusinessDetails(page, mapsLink) {
  // Wait for the detail panel to appear
  await page.waitForFunction(
    () => {
      const h1 = document.querySelector('h1');
      return h1 && h1.textContent.trim().length > 0;
    },
    { timeout: PAGE_TIMEOUT }
  ).catch(() => {});

  await randomDelay(800, 1500);

  // Extract all details in one evaluate call for efficiency
  const details = await page.evaluate((selectors) => {
    const getText = (selectorList) => {
      for (const sel of selectorList) {
        const el = document.querySelector(sel);
        const text = el?.textContent?.trim();
        if (text) return text;
      }
      return null;
    };

    const getHref = (selectorList) => {
      for (const sel of selectorList) {
        const el = document.querySelector(sel);
        const href = el?.href || el?.getAttribute('href');
        if (href && !href.includes('google.com/maps')) return href;
      }
      return null;
    };

    // Phone: look for tel: links and button labels
    const phoneFromTel = document.querySelector('a[href^="tel:"]')?.href?.replace('tel:', '') || null;
    const phoneFromButton = getText(selectors.phone);

    // Website: look for external link buttons
    const websiteLink = getHref(selectors.website) || (() => {
      const anchors = document.querySelectorAll('a[href]');
      for (const a of anchors) {
        const href = a.href || '';
        const label = a.getAttribute('aria-label') || '';
        if (href && !href.includes('google') && !href.includes('goo.gl') &&
            (label.toLowerCase().includes('website') || label.toLowerCase().includes('web'))) {
          return href;
        }
      }
      return null;
    })();

    return {
      name: getText(selectors.businessName),
      phone: phoneFromTel || phoneFromButton,
      website: websiteLink,
      address: getText(selectors.address),
    };
  }, SELECTORS);

  return {
    ...details,
    map_link: mapsLink || page.url(),
  };
}

/**
 * Scrape a single Google Maps listing by navigating to its URL.
 * Uses retry logic for resilience.
 */
async function scrapeBusinessListing(browser, listingUrl, listingName) {
  return pRetry(
    async () => {
      const page = await createStealthPage(browser);
      try {
        logger.debug(`Scraping: ${listingName || listingUrl}`);

        await page.goto(listingUrl, {
          waitUntil: 'networkidle2',
          timeout: PAGE_TIMEOUT,
        });

        await randomDelay();

        const details = await extractBusinessDetails(page, listingUrl);
        details.name = details.name || listingName || 'Unknown';

        logger.debug(`✓ Extracted: ${details.name} | Phone: ${details.phone || 'N/A'}`);
        return details;
      } finally {
        await page.close().catch(() => {});
      }
    },
    {
      retries: 2,
      onFailedAttempt: (err) => {
        logger.warn(`Retry ${err.attemptNumber}/3 for ${listingName}: ${err.message}`);
      },
    }
  ).catch((err) => {
    logger.error(`Failed to scrape ${listingName}: ${err.message}`);
    return null;
  });
}

/**
 * MAIN SCRAPER — Entry point.
 * Search Google Maps for a query, scrape up to MAX_RESULTS listings,
 * and optionally extract emails from business websites.
 *
 * @param {string} query - Search query e.g. "dentists in Mumbai"
 * @param {object} options - { maxResults, extractEmails }
 * @returns {Array} leads - Array of lead objects
 */
async function scrapeGoogleMaps(query, options = {}) {
  const maxResults = options.maxResults || MAX_RESULTS;
  const extractEmails = options.extractEmails !== false;

  logger.info(`Starting scrape: "${query}" | Max: ${maxResults} results`);
  logger.stats.reset();

  let browser = null;

  try {
    browser = await launchBrowser();
    const page = await createStealthPage(browser);

    // ── Step 1: Open Google Maps search ──────────────────────────────────
    const encodedQuery = encodeURIComponent(query);
    const mapsUrl = `https://www.google.com/maps/search/${encodedQuery}`;

    logger.info(`Navigating to: ${mapsUrl}`);
    await page.goto(mapsUrl, {
      waitUntil: 'networkidle2',
      timeout: PAGE_TIMEOUT,
    });

    await randomDelay(2000, 3500);

    // Accept cookies if prompted (EU/UK)
    try {
      const acceptBtn = await page.$('button[aria-label*="Accept"], form[action*="consent"] button');
      if (acceptBtn) {
        await acceptBtn.click();
        await randomDelay(1000, 2000);
      }
    } catch (_) {}

    // Wait for results to appear
    await page.waitForFunction(
      (selectors) => {
        for (const sel of selectors) {
          if (document.querySelector(sel)) return true;
        }
        return false;
      },
      { timeout: PAGE_TIMEOUT },
      SELECTORS.resultContainer
    ).catch(() => logger.warn('Result container not found — proceeding anyway'));

    // ── Step 2: Scroll to load more results ──────────────────────────────
    await scrollResultsPanel(page, maxResults);

    // ── Step 3: Collect listing links ────────────────────────────────────
    const listingLinks = await extractListingLinks(page, maxResults);
    logger.info(`Found ${listingLinks.length} listing links`);

    await page.close().catch(() => {});

    if (listingLinks.length === 0) {
      logger.warn('No listings found. Google Maps UI may have changed.');
      return [];
    }

    // ── Step 4: Scrape each listing (with concurrency control) ───────────
    const detailLimit = pLimit(DETAIL_CONCURRENCY);

    const detailResults = await Promise.all(
      listingLinks.map(({ link, name }) =>
        detailLimit(() => scrapeBusinessListing(browser, link, name))
      )
    );

    const validLeads = detailResults.filter(Boolean);
    logger.info(`Extracted details for ${validLeads.length} businesses`);

    // ── Step 5: Extract emails from websites (optional) ──────────────────
    if (extractEmails) {
      const emailLimit = pLimit(EMAIL_CONCURRENCY);

      await Promise.all(
        validLeads.map((lead) =>
          emailLimit(async () => {
            if (lead.website) {
              lead.email = await extractEmailFromWebsite(browser, lead.website);
            } else {
              lead.email = null;
            }
          })
        )
      );

      const withEmail = validLeads.filter((l) => l.email).length;
      logger.info(`Email extraction complete: ${withEmail}/${validLeads.length} found emails`);
    }

    // ── Step 6: Record stats ─────────────────────────────────────────────
    validLeads.forEach((lead) => logger.stats.record(lead));
    logger.info('Scrape stats:', logger.stats.summary());

    return validLeads;
  } catch (err) {
    logger.error(`Scraper error: ${err.message}`);
    throw err;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
      logger.debug('Browser closed');
    }
  }
}

module.exports = { scrapeGoogleMaps };
