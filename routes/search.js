/**
 * routes/search.js
 * Express router for the /search endpoint.
 * Handles query validation, scraping orchestration, and CSV export.
 */

const express = require('express');
const router = express.Router();
const { Parser } = require('json2csv');
const { scrapeGoogleMaps } = require('../scraper/maps');
const logger = require('../utils/logger');

// In-memory cache to avoid redundant scrapes (keyed by query+options)
const cache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getCacheKey(query, options) {
  return `${query.toLowerCase().trim()}::${JSON.stringify(options)}`;
}

/**
 * GET /search
 * Query params:
 *   q         - Search query (required)
 *   max       - Max results (default: 20, max: 50)
 *   emails    - Whether to extract emails (default: true)
 *   format    - Response format: 'json' (default) or 'csv'
 *   nocache   - Skip cache (default: false)
 */
router.get('/', async (req, res) => {
  const { q, max, emails, format, nocache } = req.query;

  // ── Validation ────────────────────────────────────────────────────────
  if (!q || typeof q !== 'string' || q.trim().length < 2) {
    return res.status(400).json({
      error: 'Invalid query',
      message: 'Parameter "q" is required and must be at least 2 characters',
    });
  }

  const query = q.trim();
  const maxResults = Math.min(parseInt(max) || 20, 50);
  const extractEmails = emails !== 'false';

  const options = { maxResults, extractEmails };
  const cacheKey = getCacheKey(query, options);

  // ── Cache Check ───────────────────────────────────────────────────────
  if (!nocache && cache.has(cacheKey)) {
    const cached = cache.get(cacheKey);
    if (Date.now() - cached.timestamp < CACHE_TTL_MS) {
      logger.info(`Cache hit for: "${query}"`);
      return formatResponse(res, cached.data, format, query);
    } else {
      cache.delete(cacheKey);
    }
  }

  logger.info(`New scrape request: "${query}" | max=${maxResults} | emails=${extractEmails}`);

  // ── Scrape ────────────────────────────────────────────────────────────
  try {
    const leads = await scrapeGoogleMaps(query, options);

    // Normalize output fields
    const normalized = leads.map((lead) => ({
      name: lead.name || '',
      phone: lead.phone || '',
      email: lead.email || '',
      website: lead.website || '',
      address: lead.address || '',
      map_link: lead.map_link || '',
    }));

    // Cache successful result
    cache.set(cacheKey, { data: normalized, timestamp: Date.now() });

    // Auto-clean old cache entries
    if (cache.size > 50) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].timestamp - b[1].timestamp)[0];
      cache.delete(oldest[0]);
    }

    return formatResponse(res, normalized, format, query);
  } catch (err) {
    logger.error(`Search route error: ${err.message}`);
    return res.status(500).json({
      error: 'Scraping failed',
      message: err.message,
      query,
    });
  }
});

/**
 * POST /search/export
 * Export previously cached results as CSV
 * Body: { query, data }
 */
router.post('/export', (req, res) => {
  const { data } = req.body;

  if (!data || !Array.isArray(data) || data.length === 0) {
    return res.status(400).json({ error: 'No data provided for export' });
  }

  try {
    const parser = new Parser({
      fields: ['name', 'phone', 'email', 'website', 'address', 'map_link'],
    });
    const csv = parser.parse(data);
    const filename = `leads_${Date.now()}.csv`;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (err) {
    return res.status(500).json({ error: 'CSV export failed', message: err.message });
  }
});

/**
 * GET /search/stats
 * Returns the current scrape session stats
 */
router.get('/stats', (req, res) => {
  res.json(logger.stats.summary());
});

/**
 * Format and send the response as JSON or CSV
 */
function formatResponse(res, data, format, query) {
  if (format === 'csv') {
    try {
      const parser = new Parser({
        fields: ['name', 'phone', 'email', 'website', 'address', 'map_link'],
      });
      const csv = parser.parse(data);
      const filename = `leads_${query.replace(/\s+/g, '_')}_${Date.now()}.csv`;
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(csv);
    } catch (err) {
      return res.status(500).json({ error: 'CSV conversion failed' });
    }
  }

  return res.json({
    query,
    count: data.length,
    timestamp: new Date().toISOString(),
    stats: logger.stats.summary(),
    data,
  });
}

module.exports = router;
