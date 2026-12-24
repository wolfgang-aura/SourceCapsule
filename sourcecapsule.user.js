// ==UserScript==
// @name         SourceCapsule - Save X/Twitter Threads & Articles as Markdown for LLMs + Offline HTML
// @namespace    https://github.com/wolfgang-aura/SourceCapsule
// @version      1.7.3
// @description  One click saves an X (Twitter) thread, Article, or post as clean Markdown for LLM context (Claude, ChatGPT) plus a self-contained offline HTML archive - images, video, and quoted posts embedded, with honest completeness reporting. Local-first, with optional expiring AI readable links.
// @author       wolfgang-aura
// @license      MIT
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://mobile.x.com/*
// @match        https://mobile.twitter.com/*
// @icon         https://abs.twimg.com/favicons/twitter.3.ico
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @connect      abs.twimg.com
// @connect      cdn.syndication.twimg.com
// @connect      x.com
// @connect      twitter.com
// @connect      127.0.0.1
// @connect      localhost
// @connect      sourcecapsule-share.wolfgang-aura.workers.dev
// @run-at       document-start
// @downloadURL  https://raw.githubusercontent.com/wolfgang-aura/SourceCapsule/main/sourcecapsule.user.js
// @updateURL    https://raw.githubusercontent.com/wolfgang-aura/SourceCapsule/main/sourcecapsule.user.js
// ==/UserScript==

/*
 * SourceCapsule
 * -------------
 * Saves an X (Twitter) Article or single post as ONE self-contained .html file
 * that opens fully offline: every image and short video is base64-inlined, and
 * quoted tweets are rebuilt as real, styled, selectable HTML (not screenshots).
 *
 * ARCHITECTURE (read this before editing)
 * =======================================
 * The code is split into two layers with a deliberate seam between them:
 *
 *   1. FRAGILE LAYER  - anything that reads X's DOM. X reshuffles its markup
 *      often, so ALL of its selectors live in the CONFIG block below, and the
 *      extraction functions produce a plain-object "model". When X breaks the
 *      tool, the fix is almost always here, and almost always just a selector.
 *
 *   2. STABLE LAYER   - the durable engine: privileged fetch -> base64 ->
 *      assemble HTML -> download. It only ever touches the model, never X's DOM,
 *      so it rarely needs to change.
 *
 * The model is the contract between the two. See buildModel* (producers) and
 * assembleHtml (consumer).
 *
 * WHY A USERSCRIPT? CORS. Reading the raw bytes of pbs.twimg.com /
 * video.twimg.com media to base64-encode them is blocked from a normal page
 * context. GM_xmlhttpRequest (with the @connect grants above) is the privileged
 * fetch that makes inlining possible. That single constraint is why this is a
 * userscript and not a plain content script.
 */

(function () {
  'use strict';

  // ===========================================================================
  // CONFIG  -  *** EDIT HERE WHEN X CHANGES ***
  // ---------------------------------------------------------------------------
  // If the tool stops finding part of the page, a selector below is almost
  // certainly stale. Update it here; the rest of the code should not need to
  // change. Each selector lists fallbacks (tried in order).
  // ===========================================================================
  const CONFIG = {
    selectors: {
      // The main content column of a status / article page.
      // X's Nov 2026 client (Tailwind + Base UI, #110) dropped almost every data-testid.
      // Each list keeps the old selector first and the new markup after it.
      primaryColumn: ['div[data-testid="primaryColumn"]', 'main[role="main"]', 'main'],
      // A single tweet block (the primary post and any quoted/embedded tweets). The new
      // client renders a bare <article>, and a quote card holds its own nested <article>;
      // topLevelTweetEls already drops nested ones.
      tweet: ['article[data-testid="tweet"]', 'article[role="article"]', 'article'],
      // The rich text of a tweet. `div[lang]` is a fallback: X wraps tweet text
      // in a div carrying a `lang` attribute even if the testid changes.
      tweetText: ['div[data-testid="tweetText"]', 'div[lang]'],
      // Author name/handle block within a tweet.
      userName: ['div[data-testid="User-Name"]', 'div[data-anchor-to-hovered-child]'],
      // Profile links inside that block (`/<handle>`); the handle is read from their href.
      userProfileLink: ['a[href^="/"]'],
      // Avatar image within a tweet. `/profile_images/` with the slash, so the reply
      // composer's `default_profile_images` placeholder never wins.
      avatar: ['div[data-testid="Tweet-User-Avatar"] img', 'img[src*="/profile_images/"]'],
      // X's "..." menu in a post header, where the inline control is placed.
      caret: [
        '[data-testid="caret"]',
        'button[data-slot="xds-menu-trigger"][aria-label="More"]',
        'button[data-slot="xds-menu-trigger"]:not([data-engagement-action]):not([role="group"] *)',
      ],
      // Photos within a tweet.
      tweetPhoto: [
        'div[data-testid="tweetPhoto"] img',
        'a[href*="/photo/"] img',
        'img[src*="pbs.twimg.com/media/"]',
      ],
      // Video container within a tweet.
      // The new client renders a bare <video poster src="blob:..."> (HLS); its parent
      // div is the player. The MP4 itself comes from captured data or syndication.
      videoPlayer: [
        'div[data-testid="videoPlayer"]',
        'div[data-testid="videoComponent"]',
        'div:has(> video)',
      ],
      // External link-preview card within a tweet (the payload of a link post).
      // The Nov 2026 client renders a card as a bare t.co anchor around a card_img preview
      // and three lines: domain, title, description (#113).
      card: [
        'div[data-testid="card.wrapper"]',
        'a[data-testid="card.wrapper"]',
        'a[href^="https://t.co/"]:has(img[src*="/card_img/"])',
      ],
      // Clickable quoted-post wrapper. X has periodically added/removed the
      // tabindex attribute without changing the card semantics.
      quoteCard: [
        'div[data-slot="embedded-tweet-frame"]',
        'div[role="link"][tabindex="0"]',
        'div[role="link"]',
      ],
      // "Show more" link X renders on long-form (note) posts in timeline views;
      // its presence means the visible text is only a preview. The new client puts a
      // `button[lang]` inside the text div itself.
      showMore: ['[data-testid="tweet-text-show-more-link"]', 'div[lang] > button[lang]'],
      // X's inline dead-end box for a quoted post that is itself gone on X
      // (deleted, banned/suspended, or restricted account): "This Post is
      // unavailable." etc. Nothing is capturable, but the archive must say so.
      quoteTombstone: ['[data-testid="tombstone"]'],
      // Poll containers and observed fields. Results may be hidden until the poll closes;
      // extraction records only text/ARIA values X actually rendered.
      poll: [
        'div[data-testid="cardPoll"]',
        'div[role="radiogroup"]',
        '[data-testid*="poll" i]',
        '[aria-label*="poll" i]',
      ],
      pollChoice: [
        '[role="radio"]',
        '[role="progressbar"]',
        '[data-testid*="pollOption" i]',
        '[data-testid*="choice" i][aria-label]',
        '[aria-label*="%"]',
      ],
      pollQuestion: ['[data-testid="pollQuestion"]', '[role="heading"]'],
      pollMeta: ['[data-testid="pollMetadata"]', '[aria-label*="vote" i]'],
      // Time element (carries the canonical permalink).
      // The new client has no <time>: the timestamp is a bare status link with no
      // aria-label (media, analytics, quotes and the quote frame's hidden link all differ).
      // Callers take `.closest('a')`, which is the anchor itself here.
      timeLink: [
        'a[href*="/status/"] time',
        'a[href*="/status/"]:not([aria-label]):not([aria-hidden="true"]):not([href*="/photo/"]):not([href*="/video/"]):not([href*="/analytics"]):not([href*="/quotes"]):not([href*="/retweets"]):not([href*="/likes"]):not([href*="/history"])',
      ],
      // Section headings X inserts between a conversation and recommendation feeds
      // such as "Discover more". These are thread boundaries, never continuations.
      threadBoundaryHeading: ['[role="heading"]', 'h1', 'h2', 'h3'],
      // Long-form Article rich-text root.
      articleRoot: [
        'div[data-testid="twitterArticleReadView"]',
        'div[data-testid="twitterArticleRichTextView"]',
        'div[data-testid="twitterArticleReader"]',
        // Nov 2026 client: the body is split into several [data-article-body-html] chunks
        // with embedded posts between them, so the root is the part that holds them all.
        '[data-article-part="body"]',
      ],
      articleTextRoot: [
        'div[data-testid="longformRichTextComponent"]',
        '[data-article-part="body"]',
      ],
      // New client: each chunk holds plain semantic HTML (p, h3, ul > li, figure...). List
      // items are the blocks, not the list, so the walker's list grouping still applies.
      articleBlock: [
        '[data-block="true"]',
        '[data-article-body-html] > :not(ul):not(ol), [data-article-body-html] > ul > li, [data-article-body-html] > ol > li',
      ],
      // Long-form Article title.
      articleTitle: [
        'div[data-testid="twitter-article-title"]',
        'div[data-testid="twitterArticleTitle"]',
        '[data-article-part="title"]',
        'h1[role="heading"]',
        'h1',
      ],
    },

    video: {
      inlineEnabled: true,
      inlineCapBytes: Infinity, // Fetch any discovered MP4; fallback only after preservation fails.
      minPlayableBytes: 32 * 1024,
      // TweetDetail bodies for media-heavy threads can exceed 2 MB. Keep a
      // bounded but roomier window so quote refs near the end survive; any
      // remaining truncation is surfaced in diagnostics instead of hidden.
      networkCaptureMaxChars: 6_000_000,
    },

    image: {
      preferOriginal: true, // request the full-resolution pbs.twimg.com variant
    },

    fetchTimeoutMs: 30000,
    buttonId: 'sourcecapsule-btn',
    // Per-post Export buttons attached to each post on status/article pages, so the
    // user picks exactly which post to export instead of relying on one page-level
    // button (avoids accidentally exporting the wrong tweet). Set false to disable.
    perPostButtons: true,
    postControlClass: 'sourcecapsule-post-ctl',
    postControlFlag: 'data-sourcecapsule-ctl',
    toastId: 'sourcecapsule-toast',
    styleId: 'sourcecapsule-style',
    debug: true,
    // Page debug output (URL, text previews and raw HTML of every tweet in the column)
    // is embedded in each local export when true. Off by default; a share upload never
    // carries it regardless of this flag.
    debugEmbed: false,
    // Scroll the page top-to-bottom before extracting so X's lazy/virtualized
    // media loads into the DOM. The #1 suspected cause of missing tweet images.
    forceLoad: true,
    forceLoadMaxMs: 45000,
    forceLoadSettleMs: 2500,
    mediaFetchRetries: 4,
    mediaFetchRetryBaseMs: 650,
    // Parallel media downloads during the main inline pass. Small on purpose:
    // enough to cut big-thread export time ~3x, low enough to stay under X's
    // rate limits. The rescue/repair passes stay sequential - they are retrying
    // failures, and gentler pacing is what lets those succeed.
    mediaFetchConcurrency: 3,
    // Backoff multiplier applied when a fetch is rate-limited (HTTP 429): those
    // need substantially more room than transient socket errors to clear.
    rateLimitBackoffFactor: 4,
    // Retries for cdn.syndication.twimg.com fetches. Every quote-recovery layer
    // rides on this endpoint, so a single transient failure must not silently
    // degrade a quote card to its (possibly empty) DOM scrape.
    syndicationFetchRetries: 3,
    syndicationFetchRetryBaseMs: 700,
    // Pause before the strict-gate auto-repair round retries remaining blockers,
    // giving transient conditions (rate limits, dropped connections) time to clear.
    repairPauseMs: 1500,
    videoNudgeTimeoutMs: 700,
    // Fetch each embedded/quoted tweet by id from X's public syndication endpoint
    // to get its authoritative text + media, instead of scraping the fragile,
    // virtualized article DOM. This is what makes quote media reliably correct.
    useSyndication: true,
    // Quote levels below the main post that followQuoteChainsViaSyndication will fetch.
    // Each syndication payload carries one level of quoted_tweet, so every hop past the
    // second costs one request. A chain that goes deeper gets an honest note and makes
    // the receipt INCOMPLETE; it is never a strict-mode blocker.
    quoteChainMaxDepth: 8,
    // Posts above a reply that enrichReplyContextViaSyndication will fetch, one request each
    // (#92). Past it the export links onward to X. Ancestors are context the post does not
    // contain, so stopping here is a note, never a capture gap.
    replyContextMaxDepth: 8,
    // Posts the page never received are opened on X in a hidden same-origin frame, one at a
    // time (#121). Each limit ends in the same note as any other post that was not fetched.
    postFrame: {
      timeoutMs: 12000, // one post
      settleMs: 2500, // wait for late data once X has answered with the conversation
      detailMs: 1500, // wait for the conversation once the post itself is complete
      pollMs: 150,
      budgetMs: 60000, // one export
      maxSilent: 2, // frames in a row that delivered nothing before giving up
    },
    share: {
      // Hosted share service (Cloudflare Worker + R2). Point this at a local
      // `npm run dev:share` (http://127.0.0.1:8787) through the userscript-manager
      // menu when developing; new hosts also need an @connect grant above.
      defaultApiBase: 'https://sourcecapsule-share.wolfgang-aura.workers.dev',
      maxBytes: 25 * 1024 * 1024,
      expiryDays: [1, 7, 30],
      defaultExpiryDays: 7,
    },
    installUrl: 'https://github.com/wolfgang-aura/SourceCapsule#installation',
  };

  const APP = 'SourceCapsule';
  const VERSION = '1.7.3';

  // ===========================================================================
  // Small utilities
  // ===========================================================================
  const log = (...a) => CONFIG.debug && console.log(`[${APP}]`, ...a);
  const warn = (...a) => console.warn(`[${APP}]`, ...a);
  const errlog = (...a) => console.error(`[${APP}]`, ...a);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Run `worker(item)` over `items` with at most `limit` in flight. Each item is
   *  awaited exactly once; worker must handle its own errors (a throw aborts the run). */
  async function runWithConcurrency(items, limit, worker) {
    const queue = (items || []).slice();
    const width = Math.max(1, Math.min(Number(limit) || 1, queue.length));
    const runners = [];
    for (let i = 0; i < width; i++) {
      runners.push(
        (async () => {
          while (queue.length) {
            await worker(queue.shift());
          }
        })()
      );
    }
    await Promise.all(runners);
  }
  const withTimeout = (promise, ms) =>
    Promise.race([
      Promise.resolve(promise).catch((error) => ({ error })),
      sleep(ms).then(() => ({ timedOut: true })),
    ]);

  /** Return the first element matching any selector in the list, or null. */
  function pick(root, selectorList, { quiet = false } = {}) {
    const list = Array.isArray(selectorList) ? selectorList : [selectorList];
    for (const sel of list) {
      const el = (root || document).querySelector(sel);
      if (el) return el;
    }
    if (!quiet) warn('selector miss (none matched):', list.join('  ||  '));
    return null;
  }

  /** Return all elements matching the FIRST selector in the list that hits. */
  function pickAll(root, selectorList) {
    const list = Array.isArray(selectorList) ? selectorList : [selectorList];
    for (const sel of list) {
      const els = (root || document).querySelectorAll(sel);
      if (els.length) return Array.from(els);
    }
    return [];
  }

  /** The Article's rich-text root: the root itself on the new client, a descendant on the old. */
  function articleTextRootIn(root) {
    if (!root) return null;
    const own = CONFIG.selectors.articleTextRoot.find((sel) => root.matches && root.matches(sel));
    return own ? root : pick(root, CONFIG.selectors.articleTextRoot, { quiet: true });
  }

  /** Blocks of an Article's rich text root; warns when the root has text but no block matches. */
  function articleBlocks(richRoot) {
    const blocks = pickAll(richRoot, CONFIG.selectors.articleBlock);
    if (!blocks.length && richRoot && (richRoot.textContent || '').trim()) {
      warn('selector miss (none matched):', CONFIG.selectors.articleBlock.join('  ||  '));
    }
    return blocks;
  }

  /** Return matches for all selectors, including root, without stopping early. */
  function pickAllMatchesIncludingRoot(root, selectorList) {
    const list = Array.isArray(selectorList) ? selectorList : [selectorList];
    const seen = new Set();
    const els = [];
    const add = (el) => {
      if (el && !seen.has(el)) {
        seen.add(el);
        els.push(el);
      }
    };
    for (const sel of list) {
      if (root && root.matches && root.matches(sel)) add(root);
      (root || document).querySelectorAll(sel).forEach(add);
    }
    return els;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeJsonScript(s) {
    return escapeJsonForHtml(s);
  }

  function slugify(s) {
    const base = String(s || '')
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 80)
      .replace(/^-+|-+$/g, '');
    return base || 'x-export';
  }

  function nowStamp() {
    return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  }

  function humanBytes(n) {
    if (!n && n !== 0) return '?';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) {
      n /= 1024;
      i++;
    }
    return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
  }

  function formatDuration(seconds) {
    const n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0) return '';
    const total = Math.round(n);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function escapeAttr(s) {
    return escapeHtml(s);
  }

  // Only http(s)/mailto URLs may become an href in the EXPORTED file, which opens in a
  // file:// context. This neutralizes javascript:/data:/vbscript: schemes that would
  // otherwise survive escaping and execute when a reader clicks a link in the archive.
  // Returns '' for anything not on the scheme allowlist; callers must drop the link then.
  function safeUrl(u) {
    const s = String(u == null ? '' : u).trim();
    if (!s) return '';
    return /^(?:https?:|mailto:)/i.test(s) ? s : '';
  }

  // https://x.com/<handle> from a stored "@handle" or "handle". Empty when the handle
  // isn't a valid X username. Used as a last-resort link when a quoted post's exact
  // permalink couldn't be recovered - a working profile link is always preferable to
  // a dead-end "source unavailable" notice.
  function authorProfileUrl(handle) {
    const raw = String(handle || '')
      .trim()
      .replace(/^@/, '');
    return /^[A-Za-z0-9_]{1,15}$/.test(raw) ? `https://x.com/${raw}` : '';
  }

  // X's syndication API returns tweet text with &, <, > already HTML-encoded (the classic
  // Twitter behaviour). Decode those back to plain text before our own escaping, so we don't
  // double-encode and render a literal "&amp;" in the archive. Decode &amp; last so an
  // encoded "&lt;" doesn't get turned into a real "<".
  function decodeBasicEntities(s) {
    return String(s == null ? '' : s)
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  // An href read out of serialized HTML keeps the serializer's escaping ("&" -> "&amp;").
  // Links pulled that way must be decoded before they become plain URLs (#116).
  function decodeAttributeEntities(s) {
    return decodeBasicEntities(String(s == null ? '' : s).replace(/&quot;/g, '"'));
  }

  function countBlocks(blocks, predicate) {
    let count = 0;
    const walk = (items) => {
      (items || []).forEach((b) => {
        if (predicate(b)) count += 1;
        if (b.kind === 'quote' || b.kind === 'blockquote') walk(b.blocks);
      });
    };
    walk(blocks);
    return count;
  }

  function normalizeExternalLinks(html) {
    return String(html || '').replace(
      /<a\b([^>]*\bhref="(https?:\/\/[^"]+)"[^>]*)>/gi,
      (tag, attrs) => {
        let next = attrs;
        if (/\btarget\s*=/.test(next)) {
          next = next.replace(/\btarget\s*=\s*"[^"]*"/i, 'target="_blank"');
        } else {
          next += ' target="_blank"';
        }
        if (/\brel\s*=/.test(next)) {
          next = next.replace(/\brel\s*=\s*"([^"]*)"/i, (relTag, relValue) => {
            const rels = new Set(
              String(relValue || '')
                .split(/\s+/)
                .filter(Boolean)
            );
            rels.add('noopener');
            rels.add('noreferrer');
            return `rel="${Array.from(rels).join(' ')}"`;
          });
        } else {
          next += ' rel="noopener noreferrer"';
        }
        return `<a${next}>`;
      }
    );
  }

  function videoDimensionsFromUrl(url) {
    const match = String(url || '').match(/\/(\d{2,5})x(\d{2,5})(?:\/|[._-])/);
    if (!match) return {};
    const width = Number(match[1]);
    const height = Number(match[2]);
    return Number.isFinite(width) && Number.isFinite(height) ? { width, height } : {};
  }

  function applyVideoDimensions(block, dimensions) {
    const width = Number(dimensions && dimensions.width);
    const height = Number(dimensions && dimensions.height);
    if (Number.isFinite(width) && width > 0) block.width = Math.round(width);
    if (Number.isFinite(height) && height > 0) block.height = Math.round(height);
  }

  function escapeJsonForHtml(s) {
    return String(s)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/[\s\S]/g, (c) => {
        const code = c.charCodeAt(0);
        if (code <= 0x7f) return c;
        return `\\u${code.toString(16).padStart(4, '0')}`;
      });
  }

  function safeIsoTime(value) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }

  function readableUtcTime(value) {
    const iso = safeIsoTime(value);
    if (!iso) return 'Unknown time';
    return iso.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
  }

  function decodeHtmlCodePoint(match, code, radix = 10) {
    const n = parseInt(code, radix);
    try {
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    } catch {
      return match;
    }
  }

  /** Single-line text: every whitespace run, including newlines, becomes one space. */
  function textFromHtml(html) {
    return htmlToText(html).replace(/\s+/g, ' ').trim();
  }

  /** Text that keeps <br>, block-tag and literal newlines; collapses only spaces/tabs. */
  function textBlockFromHtml(html) {
    return htmlToText(html, true)
      .replace(/[ \t\f\v\u00a0]+/g, ' ')
      .replace(/ ?\n ?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function htmlToText(html, keepBreaks = false) {
    return (
      String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?(?:p|div|li|h[1-6])\b[^>]*>/gi, keepBreaks ? '\n' : ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#(\d+);/g, (match, code) => decodeHtmlCodePoint(match, code))
        .replace(/&#x([0-9a-f]+);/gi, (match, code) => decodeHtmlCodePoint(match, code, 16))
        // Last, so a literal "&lt;" (encoded as "&amp;lt;") stays text instead of becoming "<".
        .replace(/&amp;/g, '&')
    );
  }

  function blockTextForLanguage(block) {
    if (!block) return '';
    if (block.kind === 'heading') return block.text || '';
    if (block.kind === 'paragraph') return textFromHtml(block.html);
    if (block.kind === 'code') return block.text || '';
    if (block.kind === 'list') return (block.items || []).map(textFromHtml).join(' ');
    if (block.kind === 'quote' || block.kind === 'blockquote')
      return (block.blocks || []).map(blockTextForLanguage).join(' ');
    return '';
  }

  function inferDocumentLang(model) {
    const text = [model.title, model.heading, ...(model.blocks || []).map(blockTextForLanguage)]
      .join(' ')
      .slice(0, 12000);
    const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    if (cjk >= 12 && cjk >= latin * 0.25) return 'zh-CN';
    return 'en';
  }

  function statusIdFromSourceUrl(url) {
    const id = statusIdFromUrl(url);
    if (id) return id;
    const article = String(url || '').match(/\/article\/(\d+)/);
    return article ? article[1] : '';
  }

  // Reserved first-path segments on x.com/twitter.com that are NOT user handles.
  const NON_HANDLE_SEGMENTS = new Set([
    'i',
    'home',
    'search',
    'explore',
    'notifications',
    'messages',
    'settings',
    'compose',
    'hashtag',
    'intent',
    'share',
    'login',
    'signup',
    'about',
    'tos',
    'privacy',
  ]);

  /**
   * Best-effort author handle from a post/article URL (e.g. https://x.com/dingyi/status/123 ->
   * "@dingyi"). Used only as a fallback when the DOM author metadata is missing. Returns '' for
   * reserved paths (/i/, /home, ...) or anything that does not look like a handle.
   */
  function handleFromSourceUrl(url) {
    const m = String(url || '').match(
      /^https?:\/\/(?:[\w-]+\.)*(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})(?:[/?#]|$)/i
    );
    if (!m) return '';
    if (NON_HANDLE_SEGMENTS.has(m[1].toLowerCase())) return '';
    return `@${m[1]}`;
  }

  /** Creation time of an X status id (snowflake: ms since the 2010-11-04 epoch, << 22). */
  function snowflakeIsoTime(statusId) {
    const id = String(statusId || '');
    if (!/^\d{15,20}$/.test(id) || typeof BigInt !== 'function') return '';
    const ms = Number(BigInt(id) >> 22n) + 1288834974657;
    // Ids from before snowflakes (2010) carry no time; refuse anything implausible.
    if (ms < Date.UTC(2010, 10, 4) || ms > Date.now() + 86400000) return '';
    return new Date(ms).toISOString();
  }

  function publishedAtFromElement(root, expectedStatusId = '') {
    const times = Array.from(
      (root || document).querySelectorAll
        ? (root || document).querySelectorAll('time[datetime]')
        : []
    );
    // The Nov 2026 client renders no <time datetime> (#110). A status id is a snowflake
    // whose top bits are the creation time in ms, so it is exact, not an estimate.
    if (!times.length) return snowflakeIsoTime(expectedStatusId);
    const normalizedExpected = String(expectedStatusId || '');
    const matching = normalizedExpected
      ? times.find((time) => {
          const anchor = time.closest && time.closest('a[href*="/status/"]');
          return anchor && statusIdFromUrl(anchor.href) === normalizedExpected;
        })
      : null;
    const time = matching || times[0];
    return safeIsoTime(time.getAttribute('datetime') || '');
  }

  function normalizeVideoUrl(url) {
    if (!url) return '';
    let value = String(url).trim();
    if (!value || value.startsWith('blob:') || value.startsWith('data:')) return '';
    value = value
      .replace(/\\u0026/g, '&')
      .replace(/\\\//g, '/')
      .replace(/&amp;/g, '&');
    try {
      return new URL(value, typeof location !== 'undefined' ? location.href : undefined).toString();
    } catch {
      return /^https?:\/\//.test(value) ? value : '';
    }
  }

  function videoUrlKind(url) {
    const lower = String(url || '').toLowerCase();
    if (lower.includes('.mp4')) return 'mp4';
    if (lower.includes('.m3u8')) return 'hls';
    return '';
  }

  function isInterestingVideoUrl(url) {
    const lower = String(url || '').toLowerCase();
    return (
      lower.includes('video.twimg.com') ||
      lower.includes('.mp4') ||
      lower.includes('.m3u8') ||
      lower.includes('amplify_video') ||
      lower.includes('ext_tw_video') ||
      lower.includes('tweet_video')
    );
  }

  function videoCandidate(url, source = 'unknown', extra = {}) {
    const normalized = normalizeVideoUrl(url);
    if (!normalized || !isInterestingVideoUrl(normalized)) return null;
    return {
      url: normalized,
      kind: videoUrlKind(normalized),
      source,
      bitrate: Number(extra.bitrate) > 0 ? Number(extra.bitrate) : undefined,
      ...videoDimensionsFromUrl(normalized),
      ...extra,
    };
  }

  function addVideoCandidate(out, seen, candidate) {
    if (!candidate || !candidate.url || seen.has(candidate.url)) return;
    seen.add(candidate.url);
    out.push(candidate);
  }

  function videoCandidatesFromText(text, source = 'text') {
    const out = [];
    const seen = new Set();
    const raw = String(text || '');
    const patterns = [
      /https?:\\\/\\\/video\.twimg\.com\\\/[^"'<>\\\s]+/g,
      /https?:\/\/video\.twimg\.com\/[^"' <>\s]+/g,
    ];
    patterns.forEach((pattern) => {
      raw.replace(pattern, (url) => {
        addVideoCandidate(out, seen, videoCandidate(url, source));
        return url;
      });
    });
    return out;
  }

  function xVideoMediaKey(url) {
    const value = String(url || '');
    const match = value.match(
      /(?:amplify_video_thumb|amplify_video|ext_tw_video_thumb|ext_tw_video|tweet_video_thumb|tweet_video)\/(\d+)/i
    );
    if (match) return match[1];
    // Animated GIFs: the poster and MP4 share an alphanumeric key (#100).
    const gif = value.match(/\/tweet_video(?:_thumb)?\/([A-Za-z0-9_-]+)\.\w+(?:[?#]|$)/);
    return gif ? gif[1] : '';
  }

  function structuredPosterUrl(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (typeof value !== 'object') return '';
    return (
      value.original_img_url ||
      value.url ||
      value.media_url_https ||
      value.media_url ||
      value.preview_image_url ||
      value.thumbnail_url ||
      ''
    );
  }

  function sortVideoCandidates(candidates) {
    return (candidates || []).slice().sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'mp4' ? -1 : 1;
      const bitrateDelta = (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
      if (bitrateDelta) return bitrateDelta;
      const pixelsB = (Number(b.width) || 0) * (Number(b.height) || 0);
      const pixelsA = (Number(a.width) || 0) * (Number(a.height) || 0);
      return pixelsB - pixelsA;
    });
  }

  function videoCandidatesFromStructuredData(value, source = 'json') {
    const out = [];
    const seen = new Set();
    const add = (url, candidateSource, extra) =>
      addVideoCandidate(out, seen, videoCandidate(url, candidateSource, extra));
    const walk = (item, itemSource) => {
      if (!item) return;
      if (typeof item === 'string') {
        videoCandidatesFromText(item, itemSource).forEach((candidate) =>
          addVideoCandidate(out, seen, candidate)
        );
        return;
      }
      if (Array.isArray(item)) {
        item.forEach((child) => walk(child, itemSource));
        return;
      }
      if (typeof item !== 'object') return;

      const variants =
        item.video_info && Array.isArray(item.video_info.variants)
          ? item.video_info.variants
          : Array.isArray(item.variants)
            ? item.variants
            : [];
      const posterUrl =
        structuredPosterUrl(item.media_url_https) ||
        structuredPosterUrl(item.media_url) ||
        structuredPosterUrl(item.preview_image_url) ||
        structuredPosterUrl(item.preview_image) ||
        structuredPosterUrl(item.thumbnail_url);
      const mediaKey = item.media_key || item.id_str || item.id || xVideoMediaKey(posterUrl);
      variants.forEach((variant) => {
        if (!variant || !variant.url) return;
        add(variant.url, `${itemSource}:variant`, {
          bitrate: variant.bitrate,
          contentType: variant.content_type || variant.contentType || '',
          posterUrl,
          mediaKey,
        });
      });

      if (
        item.url &&
        (item.content_type === 'video/mp4' ||
          item.contentType === 'video/mp4' ||
          String(item.url).includes('.mp4') ||
          String(item.url).includes('.m3u8'))
      ) {
        add(item.url, itemSource, {
          bitrate: item.bitrate,
          contentType: item.content_type || item.contentType || '',
          posterUrl,
          mediaKey,
        });
      }
      Object.keys(item).forEach((key) => walk(item[key], itemSource));
    };
    walk(value, source);
    return sortVideoCandidates(out);
  }

  function videoCandidatesFromJsonText(text, source = 'json') {
    const raw = String(text || '').trim();
    if (!raw || (raw[0] !== '{' && raw[0] !== '[')) return [];
    try {
      return videoCandidatesFromStructuredData(JSON.parse(raw), source);
    } catch {
      return [];
    }
  }

  // ===========================================================================
  // STABLE LAYER - privileged fetch + base64 inlining
  // ===========================================================================

  /** Hosts the privileged byte fetch is allowed to hit. All inlineable X media lives on
   *  *.twimg.com; restricting here (in addition to the @connect grants) bounds SSRF so a
   *  crafted media URL in a post cannot make the script fetch an arbitrary origin. */
  function isAllowedMediaHost(url) {
    try {
      const host = new URL(url, location.href).hostname.toLowerCase();
      return host === 'twimg.com' || host.endsWith('.twimg.com');
    } catch {
      return false;
    }
  }

  /** Fetch raw bytes through the userscript manager (bypasses page CORS). */
  function gmFetchBytesOnce(url) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') {
        reject(new Error('GM_xmlhttpRequest unavailable - is the userscript manager granting it?'));
        return;
      }
      if (!isAllowedMediaHost(url)) {
        reject(new Error(`Refusing to fetch non-twimg media host: ${url}`));
        return;
      }
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers: {
          Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,video/*,*/*;q=0.8',
          'Cache-Control': 'no-cache',
        },
        referrer: 'https://x.com/',
        referrerPolicy: 'strict-origin-when-cross-origin',
        responseType: 'arraybuffer',
        timeout: CONFIG.fetchTimeoutMs,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300 && res.response) {
            const header = (res.responseHeaders || '').match(/content-type:\s*([^\r\n;]+)/i);
            const mime = (header && header[1] ? header[1] : guessMime(url)).trim();
            resolve({ bytes: new Uint8Array(res.response), mime });
          } else {
            const error = new Error(`HTTP ${res.status} for ${url}`);
            error.status = res.status;
            reject(error);
          }
        },
        onerror: (event) =>
          reject(
            new Error(`${(event && (event.error || event.message)) || 'Network error'} for ${url}`)
          ),
        ontimeout: () => reject(new Error(`Timeout (${CONFIG.fetchTimeoutMs}ms) for ${url}`)),
      });
    });
  }

  async function gmFetchBytes(url) {
    const attempts = Math.max(1, Number(CONFIG.mediaFetchRetries) || 1);
    let lastError = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const result = await gmFetchBytesOnce(url);
        if (!result.bytes || !result.bytes.length) throw new Error(`Empty response for ${url}`);
        return result;
      } catch (error) {
        lastError = error;
        // 404 is authoritative for this exact URL - stop burning retries here so
        // the caller can move on to its next size-variant candidate immediately.
        if (error.status === 404) break;
        if (attempt < attempts) {
          const factor = error.status === 429 ? CONFIG.rateLimitBackoffFactor : 1;
          await sleep(CONFIG.mediaFetchRetryBaseMs * attempt * factor);
        }
      }
    }
    throw lastError || new Error(`Fetch failed for ${url}`);
  }

  function guessMime(url) {
    const u = url.split('?')[0].toLowerCase();
    if (u.endsWith('.png')) return 'image/png';
    if (u.endsWith('.gif')) return 'image/gif';
    if (u.endsWith('.webp')) return 'image/webp';
    if (u.endsWith('.mp4')) return 'video/mp4';
    if (u.endsWith('.svg')) return 'image/svg+xml';
    return 'image/jpeg';
  }

  /** ArrayBuffer/Uint8Array -> base64 (chunked to avoid call-stack limits). */
  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  /** base64 string -> Uint8Array (inverse of bytesToBase64; atob exists in Node 18+). */
  function base64ToBytes(b64) {
    const binary = atob(String(b64 || ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  /** "data:<mime>[;base64],<payload>" -> { bytes, mime }. */
  function dataUriToBytes(dataUri) {
    const s = String(dataUri || '');
    const comma = s.indexOf(',');
    if (comma === -1 || !s.startsWith('data:')) return { bytes: new Uint8Array(0), mime: '' };
    const header = s.slice(5, comma);
    const mime = header.split(';')[0] || '';
    const payload = s.slice(comma + 1);
    const bytes = /;base64/i.test(header)
      ? base64ToBytes(payload)
      : new TextEncoder().encode(decodeURIComponent(payload));
    return { bytes, mime };
  }

  /** MIME -> a sensible file extension for sidecar media files. */
  function mimeToExt(mime) {
    switch (String(mime || '').toLowerCase()) {
      case 'image/jpeg':
      case 'image/jpg':
        return 'jpg';
      case 'image/png':
        return 'png';
      case 'image/gif':
        return 'gif';
      case 'image/webp':
        return 'webp';
      case 'image/avif':
        return 'avif';
      case 'image/svg+xml':
        return 'svg';
      case 'video/mp4':
        return 'mp4';
      default:
        return 'bin';
    }
  }

  /**
   * PURE: decide the on-disk folder names for one export, given the user's layout pref.
   * `date` is a pre-formatted "YYYY-MM-DD" string (caller supplies the local date). Returns the
   * directory segments from the chosen root down to the per-post folder. The post-folder name is
   * stable (handle + status id) so re-exporting the same post overwrites instead of duplicating.
   */
  function bundlePaths(model, prefs, date) {
    const layout = prefs && prefs.layout === 'flat' ? 'flat' : 'date';
    const handle = String((model.author && model.author.handle) || '').replace(/^@/, '');
    const statusId = statusIdFromSourceUrl(model.sourceUrl || '');
    let postName;
    if (handle && statusId) postName = `${slugify(handle)}-${statusId}`;
    else if (statusId) postName = `post-${statusId}`;
    else postName = slugify(model.title || model.heading || 'x-export');
    const dateFolder = String(date || '');
    if (layout === 'flat') {
      const folder = dateFolder ? `${dateFolder}_${postName}` : postName;
      return { layout, dateFolder, postName, postFolder: folder, segments: [folder] };
    }
    return {
      layout,
      dateFolder,
      postName,
      postFolder: postName,
      segments: dateFolder ? [dateFolder, postName] : [postName],
    };
  }

  /** Local "YYYY-MM-DD" for date-grouped folders (the user's day, not UTC). */
  function localDateStamp(d = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function normalizeTags(value) {
    const input = Array.isArray(value) ? value : String(value || '').split(',');
    const seen = new Set();
    return input
      .map((tag) =>
        String(tag || '')
          .trim()
          .replace(/^#+/, '')
          .replace(/\s+/g, '-')
      )
      .filter((tag) => {
        const key = tag.toLowerCase();
        if (!tag || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 20);
  }

  function applyCaptureMetadata(model, metadata = {}) {
    model.userNote = String(metadata.note || '')
      .trim()
      .slice(0, 2000);
    model.tags = normalizeTags(metadata.tags);
    return model;
  }

  function libraryIndexEntry(model, paths, stats) {
    const id = statusIdFromSourceUrl(model.sourceUrl) || slugify(model.title || 'capture');
    const relativePath = [...paths.segments, `${paths.postName}.llm.md`].join('/');
    return {
      id,
      title: markdownLineText(model.heading || model.title || 'X capture'),
      author: markdownLineText(
        [model.author && model.author.name, model.author && model.author.handle]
          .filter(Boolean)
          .join(' ')
      ),
      type: model.thread ? `thread (${model.thread.capturedPosts} posts)` : model.type || 'post',
      sourceUrl: model.sourceUrl || '',
      savedAt: safeIsoTime(model.exportedAt),
      path: relativePath,
      note: markdownLineText(model.userNote || ''),
      tags: normalizeTags(model.tags),
      capture: `${stats.images} image(s), ${stats.videos} video(s), ${stats.incompleteMedia} incomplete, ${stats.missingMedia} missing`,
    };
  }

  function renderLibraryIndexItem(entry) {
    const lines = [
      `<!-- sourcecapsule:item:${entry.id} -->`,
      `## ${entry.title || 'X capture'}`,
      '',
      `- ID: ${entry.id}`,
      `- Type: ${entry.type}`,
      `- Author: ${entry.author || 'Unknown'}`,
      `- Source: ${entry.sourceUrl}`,
      `- Saved: ${entry.savedAt}`,
      `- File: ${entry.path}`,
      `- Capture: ${entry.capture}`,
    ];
    if (entry.tags && entry.tags.length) lines.push(`- Tags: ${entry.tags.join(', ')}`);
    if (entry.note) lines.push(`- Saved because: ${entry.note}`);
    lines.push('', `<!-- /sourcecapsule:item:${entry.id} -->`);
    return lines.join('\n');
  }

  function updateLibraryIndexText(existing, entry) {
    const header = '# SourceCapsule Library Index\n\n<!-- sourcecapsule:index:v1 -->\n';
    const current = String(existing || '').trim() || header.trim();
    const escapedId = String(entry.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(
      `<!-- sourcecapsule:item:${escapedId} -->[\\s\\S]*?<!-- /sourcecapsule:item:${escapedId} -->`,
      'g'
    );
    const item = renderLibraryIndexItem(entry);
    // Function replacer: a string replacement expands $$ $& $' $` found in a note.
    if (pattern.test(current)) return `${current.replace(pattern, () => item).trim()}\n`;
    return `${current.trim()}\n\n${item}\n`;
  }

  // ---------------------------------------------------------------------------
  // Store-only ZIP writer (no dependency). Used only as the fallback delivery on
  // browsers without the File System Access API. Media is already compressed, so
  // we store (method 0) rather than deflate - simpler and effectively the same size.
  // ---------------------------------------------------------------------------
  const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  /**
   * Build a store-only ZIP from `[{ name, bytes }]` -> Uint8Array. Names use forward slashes
   * (e.g. "media/image-001.jpg") and must be ASCII. Every entry gets `date` as its DOS
   * timestamp (local time, 2-second resolution, clamped to the 1980 epoch).
   */
  function buildZip(entries, date = new Date()) {
    const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
    const dosTime =
      (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
    const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    const enc = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    const u16 = (n) => [n & 0xff, (n >>> 8) & 0xff];
    const u32 = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

    for (const entry of entries) {
      const nameBytes = enc.encode(entry.name);
      const data = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
      const crc = crc32(data);
      const local = [
        ...u32(0x04034b50), // local file header signature
        ...u16(20), // version needed
        ...u16(0), // flags
        ...u16(0), // method: store
        ...u16(dosTime), // mod time
        ...u16(dosDate), // mod date
        ...u32(crc),
        ...u32(data.length), // compressed size
        ...u32(data.length), // uncompressed size
        ...u16(nameBytes.length),
        ...u16(0), // extra length
      ];
      chunks.push(new Uint8Array(local), nameBytes, data);
      central.push({ nameBytes, crc, size: data.length, offset });
      offset += local.length + nameBytes.length + data.length;
    }

    const centralStart = offset;
    let centralSize = 0;
    for (const c of central) {
      const header = [
        ...u32(0x02014b50), // central directory header signature
        ...u16(20), // version made by
        ...u16(20), // version needed
        ...u16(0), // flags
        ...u16(0), // method: store
        ...u16(dosTime), // mod time
        ...u16(dosDate), // mod date
        ...u32(c.crc),
        ...u32(c.size),
        ...u32(c.size),
        ...u16(c.nameBytes.length),
        ...u16(0), // extra length
        ...u16(0), // comment length
        ...u16(0), // disk number start
        ...u16(0), // internal attrs
        ...u32(0), // external attrs
        ...u32(c.offset),
      ];
      chunks.push(new Uint8Array(header), c.nameBytes);
      centralSize += header.length + c.nameBytes.length;
    }

    const end = [
      ...u32(0x06054b50), // end of central directory signature
      ...u16(0), // disk number
      ...u16(0), // disk with central dir
      ...u16(central.length),
      ...u16(central.length),
      ...u32(centralSize),
      ...u32(centralStart),
      ...u16(0), // comment length
    ];
    chunks.push(new Uint8Array(end));

    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }

  async function sha256Hex(bytes) {
    if (typeof crypto === 'undefined' || !crypto.subtle) return '';
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  /** Fetch a URL and return it as a data: URI (plus size for the cap check). */
  async function fetchAsDataUri(url) {
    const { bytes, mime } = await gmFetchBytes(url);
    return withDataUri({ bytes, size: bytes.length, mime });
  }

  /** Add the hash and data: URI to fetched bytes. Run it once, after any validation. */
  async function withDataUri(fetched, mime = fetched.mime) {
    const sha256 = await sha256Hex(fetched.bytes);
    return {
      ...fetched,
      mime,
      dataUri: `data:${mime};base64,${bytesToBase64(fetched.bytes)}`,
      sha256: sha256 ? `sha256:${sha256}` : '',
    };
  }

  async function fetchBytesFromPage(url) {
    if (typeof fetch !== 'function') throw new Error('page fetch unavailable');
    if (!isAllowedMediaHost(url))
      throw new Error(`Refusing page fetch for non-twimg media: ${url}`);
    const response = await fetch(url, {
      credentials: 'include',
      referrer: typeof location !== 'undefined' ? location.href : 'https://x.com/',
      referrerPolicy: 'strict-origin-when-cross-origin',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const headers = response.headers && response.headers.get('content-type');
    const mime = (headers || guessMime(url)).trim();
    return { bytes, size: bytes.length, mime };
  }

  function bytesAscii(bytes, offset, length) {
    if (!bytes || bytes.length < offset + length) return '';
    let out = '';
    for (let i = offset; i < offset + length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  function mp4HasBox(bytes, boxType) {
    if (!bytes || !boxType) return false;
    const needle = String(boxType);
    for (let i = 4; i <= bytes.length - 4; i++) {
      if (bytesAscii(bytes, i, 4) === needle) return true;
    }
    return false;
  }

  function validateMp4Download({ bytes, size, mime, url }) {
    const actualSize = Number(size || (bytes && bytes.length) || 0);
    const isVideo = /^video\//i.test(mime || '') || /octet-stream/i.test(mime || '');
    if (!isVideo) throw new Error(`unexpected content-type ${mime || 'unknown'}`);
    if (actualSize < CONFIG.video.minPlayableBytes) {
      throw new Error(`video response too small (${humanBytes(actualSize)})`);
    }
    if (
      String(url || '')
        .toLowerCase()
        .includes('.mp4') &&
      !mp4HasBox(bytes, 'mdat')
    ) {
      throw new Error('mp4 response has no media data box');
    }
  }

  function detectedImageMime(bytes) {
    if (!bytes || bytes.length < 12) return '';
    const starts = (...values) => values.every((value, index) => bytes[index] === value);
    if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
    if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
    const head = bytesAscii(bytes, 0, 12);
    if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
    if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
    if (head.startsWith('BM')) return 'image/bmp';
    if (bytesAscii(bytes, 4, 4) === 'ftyp') {
      const brand = bytesAscii(bytes, 8, 4).toLowerCase();
      if (['avif', 'avis'].includes(brand)) return 'image/avif';
      if (['heic', 'heix', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
    }
    return '';
  }

  /** Reject HTTP-200 error pages masquerading as image downloads. */
  function validateImageDownload({ bytes, size, mime }) {
    const actualSize = Number(size || (bytes && bytes.length) || 0);
    if (actualSize < 12) throw new Error(`image response too small (${humanBytes(actualSize)})`);
    const declared = String(mime || '').toLowerCase();
    const detected = detectedImageMime(bytes);
    const prefix = bytesAscii(bytes, 0, Math.min(actualSize, 256)).trimStart().toLowerCase();
    if (/^(?:<!doctype\s+html|<html|<head|<body|\{\s*"(?:error|errors|message)")/.test(prefix)) {
      throw new Error('image response contained an HTML/JSON error document');
    }
    if (!detected && !/^image\//i.test(declared)) {
      throw new Error(`unexpected image content-type ${mime || 'unknown'}`);
    }
    return detected || declared;
  }

  function imageFetchCandidates(url) {
    const out = [];
    const add = (candidate) => {
      if (candidate && !out.includes(candidate)) out.push(candidate);
    };
    add(url);
    try {
      const u = new URL(url, typeof location !== 'undefined' ? location.href : undefined);
      // Photo AND video-thumbnail paths accept the same `name=` size variants;
      // the original URL stays first, so extra candidates only run on failure.
      if (
        u.hostname === 'pbs.twimg.com' &&
        /^\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(u.pathname)
      ) {
        const originalName = u.searchParams.get('name');
        ['orig', '4096x4096', 'large', 'medium', 'small'].forEach((name) => {
          const next = new URL(u.toString());
          next.searchParams.set('name', name);
          add(next.toString());
        });
        if (originalName) {
          const next = new URL(u.toString());
          next.searchParams.set('name', originalName);
          add(next.toString());
        }
      }
    } catch {
      // Keep the original candidate only.
    }
    return out;
  }

  async function fetchImageAsDataUri(url) {
    let lastError = null;
    for (const candidate of imageFetchCandidates(url)) {
      try {
        const { bytes, mime } = await gmFetchBytes(candidate);
        const fetched = { bytes, size: bytes.length, mime };
        return await withDataUri(fetched, validateImageDownload(fetched) || mime);
      } catch (e) {
        lastError = e;
      }
    }
    // MV3 service-worker responses can be HTTP-200 but still be unusable after
    // validation (for example a CDN challenge/error body). Give the page context
    // one chance with its normal X credentials before declaring the image missing.
    try {
      const fetched = await fetchBytesFromPage(url);
      return await withDataUri(fetched, validateImageDownload(fetched) || fetched.mime);
    } catch (e) {
      lastError = e;
    }
    throw lastError || new Error(`image fetch failed for ${url}`);
  }

  /** Rewrite a pbs.twimg.com image URL to its full-resolution variant. */
  function highResImageUrl(url) {
    try {
      const base = typeof location !== 'undefined' ? location.href : undefined;
      const u = new URL(url, base);
      if (u.hostname === 'pbs.twimg.com' && u.pathname.startsWith('/media/')) {
        if (CONFIG.image.preferOriginal) {
          const fmt = u.searchParams.get('format') || 'jpg';
          u.searchParams.set('format', fmt);
          u.searchParams.set('name', 'orig');
        }
        return u.toString();
      }
      // Bump avatar size where the URL uses the _normal/_bigger suffix convention.
      if (
        u.hostname === 'pbs.twimg.com' &&
        /_(normal|bigger|mini|x96|200x200)\./.test(u.pathname)
      ) {
        return u.toString().replace(/_(normal|bigger|mini|x96|200x200)\./, '_400x400.');
      }
      return url;
    } catch {
      return url;
    }
  }

  // ===========================================================================
  // FRAGILE LAYER - read X's DOM, produce the normalized model
  // ---------------------------------------------------------------------------
  // MODEL SHAPE
  // {
  //   type: 'article' | 'post',
  //   title, sourceUrl, exportedAt,
  //   author: { name, handle, avatarUrl, avatarDataUri? },
  //   blocks: Block[]
  // }
  // Block:
  //   { kind: 'heading', level, text }
  //   { kind: 'paragraph', html }              // sanitized inline html
  //   { kind: 'list', ordered, items: html[] }
  //   { kind: 'divider' }
  //   { kind: 'code', text }
  //   { kind: 'blockquote', blocks }
  //   { kind: 'image', url, alt, dataUri? }
  //   { kind: 'video', posterUrl, mp4Url?, sourceUrl, mode?, dataUri?, posterDataUri? }
  //   { kind: 'quote', author, blocks, sourceUrl } // a rebuilt quoted tweet
  // ===========================================================================

  function detectPageType() {
    const p = location.pathname;
    if (/\/i\/article\//.test(p) || /\/article\//.test(p)) return 'article';
    if (pick(document, CONFIG.selectors.articleTextRoot, { quiet: true })) return 'article';
    if (pick(document, CONFIG.selectors.articleRoot, { quiet: true })) return 'article';
    if (/\/status\/\d+/.test(p)) return 'post';
    return null;
  }

  function statusIdFromUrl(url) {
    const match = String(url || '').match(/\/status\/(\d+)/);
    return match ? match[1] : '';
  }

  function normalizeStatusUrl(url) {
    if (!url) return '';
    try {
      const u = new URL(url, location.origin);
      const match = u.pathname.match(/^(.*\/status\/\d+)/);
      return match ? `${u.origin}${match[1]}` : u.href.split('?')[0];
    } catch {
      return String(url).split('?')[0];
    }
  }

  function currentStatusId() {
    return statusIdFromUrl(location.pathname);
  }

  function canonicalUrl(root = document, expectedStatusId = currentStatusId()) {
    // Prefer the matching permalink carried by a <time> element in this context.
    const timeLinks = pickAll(root, CONFIG.selectors.timeLink)
      .map((t) => t.closest('a'))
      .filter((a) => a && a.href);
    const matchingTimeLink =
      expectedStatusId && timeLinks.find((a) => statusIdFromUrl(a.href) === expectedStatusId);
    const firstTimeLink = matchingTimeLink || timeLinks[0];
    if (firstTimeLink) return normalizeStatusUrl(firstTimeLink.href);
    return location.href.split('?')[0];
  }

  function findTweetForCurrentStatus(column) {
    const id = currentStatusId();
    const tweets = topLevelTweetEls(column);
    if (!id) return tweets[0] || null;
    return (
      tweets.find((tweet) => {
        const timeLinks = pickAll(tweet, CONFIG.selectors.timeLink);
        return timeLinks.some((t) => {
          const a = t.closest('a');
          return a && statusIdFromUrl(a.href) === id;
        });
      }) ||
      tweets.find((tweet) =>
        Array.from(tweet.querySelectorAll('a[href*="/status/"]')).some(
          (a) => statusIdFromUrl(a.href) === id
        )
      ) ||
      tweets[0] ||
      null
    );
  }

  function closestAny(el, selectors) {
    if (!el) return null;
    for (const selector of selectors) {
      const found = el.closest(selector);
      if (found) return found;
    }
    return null;
  }

  function topLevelTweetEls(root) {
    return pickAll(root, CONFIG.selectors.tweet).filter(
      (tweet) => !closestAny(tweet.parentElement, CONFIG.selectors.tweet)
    );
  }

  function compareDocumentOrder(a, b) {
    if (a === b) return 0;
    return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  }

  function tweetStatusId(tweetEl) {
    // A quoted card carries its own permalink inside the outer tweet. Taking the
    // first <time> therefore returns the quote id, which also breaks chronological
    // thread validation. Exclude quote cards and nested tweet articles first.
    const quoteEls = findQuotedTweetEls(tweetEl);
    const belongsToOuterTweet = (el) => {
      if (quoteEls.some((quote) => quote.contains(el))) return false;
      return closestAny(el, CONFIG.selectors.tweet) === tweetEl;
    };
    const timeLink = pickAll(tweetEl, CONFIG.selectors.timeLink).find(belongsToOuterTweet);
    const timeAnchor = timeLink && timeLink.closest('a');
    if (timeAnchor && timeAnchor.href) return statusIdFromUrl(timeAnchor.href);
    const statusAnchor = Array.from(tweetEl.querySelectorAll('a[href*="/status/"]')).find(
      belongsToOuterTweet
    );
    return statusAnchor ? statusIdFromUrl(statusAnchor.href) : '';
  }

  function elementTextPreview(el, max = 500) {
    return ((el && (el.innerText || el.textContent)) || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  function elementHtmlPreview(el, max = 30000) {
    return ((el && el.outerHTML) || '').slice(0, max);
  }

  function elementBox(el) {
    const r = el.getBoundingClientRect && el.getBoundingClientRect();
    if (!r) return null;
    return {
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  }

  function imageDimensions(img) {
    const width = Math.round(img.naturalWidth || img.width || 0);
    const height = Math.round(img.naturalHeight || img.height || 0);
    return {
      width: width > 0 ? width : undefined,
      height: height > 0 ? height : undefined,
    };
  }

  function findTweetImageEls(root) {
    return pickAllMatchesIncludingRoot(root, CONFIG.selectors.tweetPhoto).filter((img) => {
      const src = img.src || '';
      return src.includes('pbs.twimg.com/media/');
    });
  }

  function summarizeTweetEl(tweetEl, index) {
    const author = extractAuthor(tweetEl);
    const statusId = tweetStatusId(tweetEl);
    return {
      index,
      statusId,
      sourceUrl: canonicalUrl(tweetEl, statusId),
      author,
      textPreview: elementTextPreview(tweetEl),
      imageCandidateCount: findTweetImageEls(tweetEl).length,
      videoCandidateCount: pickAll(tweetEl, CONFIG.selectors.videoPlayer).length,
      quoteCandidateCount: findQuotedTweetEls(tweetEl).length,
      box: elementBox(tweetEl),
    };
  }

  function collectMediaDebug(tweetEl, quoteEls) {
    const quoteIndexFor = (el) => quoteEls.findIndex((quoteEl) => quoteEl.contains(el));
    const ownerStatusIdFor = (el) => {
      const ownerTweet = closestAny(el, CONFIG.selectors.tweet);
      return ownerTweet ? tweetStatusId(ownerTweet) : '';
    };
    return {
      images: findTweetImageEls(tweetEl).map((img, index) => ({
        index,
        src: img.src || '',
        highResUrl: img.src ? highResImageUrl(img.src) : '',
        alt: img.alt || '',
        quoteIndex: quoteIndexFor(img),
        ownerStatusId: ownerStatusIdFor(img),
        textPreview: elementTextPreview(img.closest('div, article') || img, 200),
        box: elementBox(img),
      })),
      videos: pickAll(tweetEl, CONFIG.selectors.videoPlayer).map((vp, index) => {
        const videoEl = vp.querySelector('video');
        const candidates = videoCandidatesFromPlayer(vp);
        return {
          index,
          posterUrl:
            (videoEl && videoEl.poster) ||
            (vp.querySelector('img') && vp.querySelector('img').src) ||
            '',
          mp4Url: (candidates.find((candidate) => candidate.kind === 'mp4') || {}).url || '',
          candidates,
          quoteIndex: quoteIndexFor(vp),
          ownerStatusId: ownerStatusIdFor(vp),
          textPreview: elementTextPreview(vp.closest('div, article') || vp, 200),
          box: elementBox(vp),
        };
      }),
    };
  }

  function collectPostDebug(column, focusedTweet, tweetEls, model) {
    const topTweets = topLevelTweetEls(column);
    return {
      app: APP,
      version: VERSION,
      pageUrl: location.href,
      currentStatusId: currentStatusId(),
      modelSummary: {
        title: model.title,
        sourceUrl: model.sourceUrl,
        blockKinds: model.blocks.map((b) => b.kind),
        paragraphCount: model.blocks.filter((b) => b.kind === 'paragraph').length,
        imageCount: model.blocks.filter((b) => b.kind === 'image').length,
        videoCount: model.blocks.filter((b) => b.kind === 'video').length,
        quoteCount: model.blocks.filter((b) => b.kind === 'quote').length,
      },
      focusedTweet: summarizeTweetEl(focusedTweet, topTweets.indexOf(focusedTweet)),
      selectedSequence: tweetEls.map((tweetEl) =>
        summarizeTweetEl(tweetEl, topTweets.indexOf(tweetEl))
      ),
      topLevelTweets: topTweets.map((tweetEl, index) => summarizeTweetEl(tweetEl, index)),
      selectedTweetDiagnostics: tweetEls.map((tweetEl, index) => {
        const quoteEls = findQuotedTweetEls(tweetEl);
        return {
          sequenceIndex: index,
          tweet: summarizeTweetEl(tweetEl, topTweets.indexOf(tweetEl)),
          quotes: quoteEls.map((quoteEl, quoteIndex) => ({
            quoteIndex,
            sourceUrl: normalizeStatusUrl(
              (quoteEl.querySelector('a[href*="/status/"]') || {}).href || ''
            ),
            author: extractAuthor(quoteEl),
            textPreview: elementTextPreview(quoteEl),
            media: collectMediaDebug(quoteEl, []),
            htmlPreview: elementHtmlPreview(quoteEl, 15000),
          })),
          media: collectMediaDebug(tweetEl, quoteEls),
          htmlPreview: elementHtmlPreview(tweetEl, 50000),
        };
      }),
    };
  }

  /**
   * Capture EVERY <img> and CSS background-image under a node, unfiltered by
   * host. The normal media path only accepts `pbs.twimg.com/media/` <img>s, so
   * this reveals whether embedded-tweet media is (a) absent from the DOM
   * entirely (lazy-load) or (b) present but in a shape the selector misses.
   */
  function rawImageSignals(node) {
    const imgs = Array.from(node.querySelectorAll('img')).map((im) => ({
      src: (im.currentSrc || im.src || im.getAttribute('src') || '').slice(0, 180),
      dataSrc: (im.getAttribute('data-src') || im.getAttribute('data-image-url') || '').slice(
        0,
        180
      ),
      alt: (im.alt || '').slice(0, 60),
      naturalWidth: im.naturalWidth || 0,
      complete: !!im.complete,
      isMedia: (im.currentSrc || im.src || '').includes('pbs.twimg.com/media/'),
    }));
    const backgrounds = [];
    node.querySelectorAll('[style*="background-image"]').forEach((el) => {
      const m = (el.getAttribute('style') || '').match(
        /background-image:\s*url\(["']?([^"')]+)["']?\)/i
      );
      if (m) backgrounds.push(m[1].slice(0, 180));
    });
    return { imgs, backgrounds };
  }

  function collectArticleDebug(root, quoteEls, model) {
    const richRoot = articleTextRootIn(root);
    const rootSig = rawImageSignals(root);
    return {
      app: APP,
      version: VERSION,
      pageUrl: location.href,
      articleRootTag: root.tagName ? root.tagName.toLowerCase() : '',
      richRootFound: !!richRoot,
      modelSummary: {
        title: model.title,
        blockKinds: model.blocks.map((b) => b.kind),
        imageCount: model.blocks.filter((b) => b.kind === 'image').length,
        videoCount: model.blocks.filter((b) => b.kind === 'video').length,
        quoteCount: model.blocks.filter((b) => b.kind === 'quote').length,
      },
      rootSignals: {
        totalImgs: rootSig.imgs.length,
        mediaImgs: rootSig.imgs.filter((i) => i.isMedia).length,
        backgroundImages: rootSig.backgrounds.length,
        embeddedTweetCount: quoteEls.length,
        harvestedMediaCount: harvestedMedia.size,
        capturedImageCount: capturedImageUrls.size,
      },
      embeddedTweets: quoteEls.map((q, index) => {
        const sig = rawImageSignals(q);
        return {
          index,
          statusId: tweetStatusId(q),
          textPreview: elementTextPreview(q, 140),
          imgCandidatesMediaFilter: findTweetImageEls(q).length, // what extraction would use
          allImgCount: sig.imgs.length, // every <img> under the quote
          imgs: sig.imgs.slice(0, 10),
          backgroundImages: sig.backgrounds.slice(0, 10),
          videoCount: pickAll(q, CONFIG.selectors.videoPlayer).length,
          box: elementBox(q),
          outerHtmlPreview: elementHtmlPreview(q, 1200),
        };
      }),
    };
  }

  function threadTweetCandidates(column) {
    const byId = new Map();
    topLevelTweetEls(column).forEach((tweet) => {
      const id = tweetStatusId(tweet);
      if (id) byId.set(id, { tweet, y: absY(tweet) });
    });
    harvestedTweets.forEach((snapshot, id) => {
      if (!byId.has(id)) byId.set(id, snapshot);
    });
    return Array.from(byId.values())
      .sort((a, b) => a.y - b.y)
      .map((item) => item.tweet);
  }

  const THREAD_BOUNDARY_FLAG = 'data-sourcecapsule-thread-boundary-before';
  const THREAD_BOUNDARY_TEXT =
    /\b(?:discover more|more posts|recommended|you might like)\b|发现更多|探索更多|更多帖子|更多貼文|さらに見つける|더 찾아보기|temui lebih banyak/i;

  /**
   * True when X placed a non-conversation section between this post and the
   * previous top-level post. Prefer semantic headings so this survives localized
   * UI text; keep a small text fallback because X sometimes renders the heading
   * as an unlabelled div. Harvested clones carry the result as a data attribute.
   */
  function hasThreadBoundaryBefore(tweet, column) {
    if (!tweet) return false;
    if (tweet.getAttribute && tweet.getAttribute(THREAD_BOUNDARY_FLAG) === '1') return true;
    if (!tweet.isConnected || !column || !document.createRange) return false;
    const tweets = topLevelTweetEls(column).sort(compareDocumentOrder);
    const index = tweets.indexOf(tweet);
    if (index <= 0) return false;
    try {
      const range = document.createRange();
      range.setStartAfter(tweets[index - 1]);
      range.setEndBefore(tweet);
      const between = range.cloneContents();
      const headingSelector = CONFIG.selectors.threadBoundaryHeading.join(',');
      if (
        Array.from(between.querySelectorAll(headingSelector)).some((heading) =>
          String(heading.textContent || '').trim()
        )
      ) {
        return true;
      }
      return THREAD_BOUNDARY_TEXT.test(String(between.textContent || '').replace(/\s+/g, ' '));
    } catch {
      return false;
    }
  }

  /** Twitter status IDs are time-ordered snowflakes; thread replies must be newer. */
  function statusIdIsAfter(candidateId, previousId) {
    const candidate = String(candidateId || '').replace(/^0+/, '');
    const previous = String(previousId || '').replace(/^0+/, '');
    if (!candidate || !previous || !/^\d+$/.test(candidate) || !/^\d+$/.test(previous)) return true;
    if (candidate.length !== previous.length) return candidate.length > previous.length;
    return candidate > previous;
  }

  function buildTweetSequence(column, focusedTweet) {
    const tweets = threadTweetCandidates(column);
    const focusedId = tweetStatusId(focusedTweet);
    const startIndex = tweets.findIndex(
      (tweet) => tweet === focusedTweet || (focusedId && tweetStatusId(tweet) === focusedId)
    );
    if (startIndex < 0) return [focusedTweet];

    const focusedAuthor = extractAuthor(focusedTweet);
    const focusedHandle = focusedAuthor.handle;
    const seenIds = new Set();
    const sequence = [];

    for (const tweet of tweets.slice(startIndex)) {
      const id = tweetStatusId(tweet);
      if (id && seenIds.has(id)) continue;

      const author = extractAuthor(tweet);
      const sameAuthor = focusedHandle && author.handle === focusedHandle;
      if (sequence.length > 0 && !sameAuthor) break;
      if (sequence.length > 0) {
        const previous = sequence[sequence.length - 1];
        if (
          hasThreadBoundaryBefore(tweet, column) ||
          !statusIdIsAfter(id, tweetStatusId(previous))
        ) {
          break;
        }
      }

      sequence.push(tweet);
      if (id) seenIds.add(id);
    }

    return sequence.length ? sequence : [focusedTweet];
  }

  /** Convert a text node tree into sanitized inline HTML (links/emoji). */
  function inlineHtmlFromNode(textEl, excludeEls = [], { preserveFormatting = false } = {}) {
    if (!textEl) return '';
    const excludes = Array.isArray(excludeEls) ? excludeEls : excludeEls ? [excludeEls] : [];
    const isExcluded = (el) =>
      excludes.some((excludeEl) => el === excludeEl || excludeEl.contains(el));
    const isUiElement = (el) => {
      const href = el.href || '';
      const aria = el.getAttribute('aria-label') || '';
      return Boolean(
        isExcluded(el) ||
        el.matches(
          [
            'div[data-testid="User-Name"]',
            'div[data-testid="Tweet-User-Avatar"]',
            'div[role="group"]',
            'time',
          ].join(',')
        ) ||
        el.closest('div[role="group"]') ||
        (el.tagName.toLowerCase() === 'a' && el.querySelector('time')) ||
        // The new client's "Show more" is a button inside the text div (#110).
        el.tagName.toLowerCase() === 'button' ||
        /\/analytics(?:$|[/?#])/.test(href) ||
        /\/photo\/\d+(?:$|[/?#])/.test(href) ||
        /\b(repl|repost|like|view|bookmark|share)\b/i.test(aria)
      );
    };
    const isBoldElement = (el) => {
      const style = (el.getAttribute('style') || '').toLowerCase();
      const weight = style.match(/font-weight:\s*([0-9]+)/);
      return (
        el.tagName.toLowerCase() === 'strong' ||
        el.tagName.toLowerCase() === 'b' ||
        /font-weight:\s*(bold|[6-9]00)/.test(style) ||
        (weight && Number(weight[1]) >= 600)
      );
    };
    const isItalicElement = (el) => {
      const style = (el.getAttribute('style') || '').toLowerCase();
      const tag = el.tagName.toLowerCase();
      return tag === 'em' || tag === 'i' || /font-style:\s*italic/.test(style);
    };
    const walk = (node) => {
      let out = '';
      node.childNodes.forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          if (child.textContent.trim() !== 'Show more') out += escapeHtml(child.textContent);
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          if (isUiElement(child)) return;
          const tag = child.tagName.toLowerCase();
          if (tag === 'img' && child.alt) {
            out += escapeHtml(child.alt); // X renders emoji as <img alt=":)">
          } else if (tag === 'a') {
            const href = safeUrl(child.href || '');
            const inner = walk(child) || escapeHtml(child.textContent);
            out += href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner;
          } else if (tag === 'br') {
            out += '<br>';
          } else if (preserveFormatting && (tag === 'code' || tag === 'kbd')) {
            const inner = walk(child);
            if (inner) out += `<code>${inner}</code>`;
          } else if (preserveFormatting && isBoldElement(child)) {
            const inner = walk(child);
            if (inner) out += `<strong>${inner}</strong>`;
          } else if (preserveFormatting && isItalicElement(child)) {
            const inner = walk(child);
            if (inner) out += `<em>${inner}</em>`;
          } else {
            out += walk(child);
          }
        }
      });
      return out;
    };
    const out = walk(textEl);
    return out.trim();
  }

  /** Convert a tweet's text node tree into sanitized inline HTML (links/emoji). */
  function inlineHtmlFromTweetText(textEl, excludeEls = []) {
    return inlineHtmlFromNode(textEl, excludeEls);
  }

  function inlineHtmlFromArticleBlock(el) {
    return inlineHtmlFromNode(el, [], { preserveFormatting: true });
  }

  function articleDividerText(text) {
    const t = String(text || '').trim();
    const compact = t.replace(/\s+/g, '');
    return /^[-_]{3,}$/.test(compact) || /^[\u2013\u2014\u2500\u2501]{2,}$/.test(compact);
  }

  function pxNumber(value) {
    const n = Number.parseFloat(String(value || '').replace('px', ''));
    return Number.isFinite(n) ? n : 0;
  }

  function articleDividerElement(el) {
    if (!el) return false;
    const text = normalizeArticleStructureText(el.innerText || el.textContent || '');
    if (articleDividerText(text)) return true;
    if (text) return false;

    const nodes = [el, ...Array.from(el.querySelectorAll ? el.querySelectorAll('*') : [])];
    return nodes.some((node) => {
      const tag = node.tagName ? node.tagName.toLowerCase() : '';
      if (tag === 'hr') return true;
      const attrs = [
        node.getAttribute && node.getAttribute('role'),
        node.getAttribute && node.getAttribute('class'),
        node.getAttribute && node.getAttribute('data-testid'),
        node.getAttribute && node.getAttribute('data-type'),
        node.getAttribute && node.getAttribute('aria-label'),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (/\b(separator|divider|horizontal-rule|horizontalrule|hr)\b/.test(attrs)) return true;

      const style = String((node.getAttribute && node.getAttribute('style')) || '').toLowerCase();
      if (/border-(top|bottom)\s*:/.test(style) && !/border-left\s*:/.test(style)) return true;
      if (/height\s*:\s*[12]px/.test(style) && /background/.test(style)) return true;

      if (typeof getComputedStyle === 'function' && node.nodeType === 1) {
        try {
          const cs = getComputedStyle(node);
          const hasRule = pxNumber(cs.borderTopWidth) >= 1 || pxNumber(cs.borderBottomWidth) >= 1;
          const box = node.getBoundingClientRect && node.getBoundingClientRect();
          const lineLike = box && box.width >= 40 && box.height <= 10;
          if (hasRule && lineLike) return true;
        } catch {
          // Best effort only; inline styles/attrs still cover static tests.
        }
      }
      return false;
    });
  }

  function articleShortTitleLikeText(text) {
    const t = normalizeArticleStructureText(text);
    if (!/[\u4e00-\u9fff]/.test(t)) return false;
    if (t.length < 2 || t.length > 24) return false;
    if (/[\u3002\uff0c,\u3001\uff1b;\uff01!]/.test(t)) return false;
    return /^[\u4e00-\u9fffA-Za-z0-9\s"'`/()\uff08\uff09-]+[\uff1f?]?$/.test(t);
  }

  function fontWeightValue(value) {
    const s = String(value || '').toLowerCase();
    if (s === 'bold' || s === 'bolder') return 700;
    const n = Number.parseInt(s, 10);
    return Number.isFinite(n) ? n : 400;
  }

  function articleHeadingVisualElement(el) {
    if (!el) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (/^h[1-6]$/.test(tag)) return true;

    const attrs = [
      el.getAttribute && el.getAttribute('role'),
      el.getAttribute && el.getAttribute('class'),
      el.getAttribute && el.getAttribute('data-testid'),
      el.getAttribute && el.getAttribute('data-type'),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (/\b(heading|title|subtitle|headline)\b/.test(attrs)) return true;

    const text = normalizeArticleStructureText(el.innerText || el.textContent || '');
    if (!articleShortTitleLikeText(text)) return false;

    const style = String((el.getAttribute && el.getAttribute('style')) || '').toLowerCase();
    if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style)) return true;
    if (/font-size\s*:\s*(?:1[9-9]|[2-9][0-9])px/.test(style)) return true;

    const strongText = Array.from(el.querySelectorAll ? el.querySelectorAll('strong,b') : [])
      .map((node) => normalizeArticleStructureText(node.innerText || node.textContent || ''))
      .join(' ');
    if (strongText && normalizeArticleStructureText(strongText) === text) return true;

    if (typeof getComputedStyle === 'function' && el.nodeType === 1) {
      try {
        const cs = getComputedStyle(el);
        if (fontWeightValue(cs.fontWeight) >= 600 || pxNumber(cs.fontSize) >= 19) return true;
      } catch {
        // Best effort only; attributes/inline styles/strong tags cover static tests.
      }
    }
    return false;
  }

  function normalizeArticleStructureText(text) {
    return String(text || '')
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function articleHeadingBlock(text) {
    const t = normalizeArticleStructureText(text);
    const compact = t.replace(/\s*([:\uff1a\u3001.-])\s*/g, '$1');
    if (!t) return null;
    const markdown = t.match(/^(#{1,6})\s+(.+)$/);
    if (markdown) {
      return {
        level: Math.min(4, markdown[1].length + 1),
        text: markdown[2].trim(),
      };
    }
    if (
      /^\u7b2c\s*[\u4e00-\u9fff0-9]+\s*[\u7ae0\u8282\u7bc7\u90e8\u8bb2\u8bfe][\s:\uff1a\u3001.-]*/.test(
        compact
      )
    ) {
      return { level: 2, text: t };
    }
    if (
      /^[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343\u4e07]+\u3001\S/.test(
        compact
      )
    ) {
      return { level: 2, text: t };
    }
    if (
      /^[(\uff08][\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343\u4e07]+[)\uff09]\S/.test(
        compact
      )
    ) {
      return { level: 3, text: t };
    }
    const section = compact.match(/^(\d+(?:\.\d+)+)\S/);
    if (section && !/[\u3002\uff0c,\uff1b;\uff01\uff1f!?]/.test(t)) {
      return { level: Math.min(4, section[1].split('.').length + 1), text: t };
    }
    if (
      /^\d+[.)\uff09]\S.{0,58}$/.test(compact) &&
      !/[\u3002\uff0c,\uff1b;\uff01\uff1f!?]/.test(t)
    ) {
      return { level: 3, text: t };
    }
    if (
      /[\u4e00-\u9fff]/.test(t) &&
      /^[^\u3002\uff0c,\u3001\uff1b;\uff01\uff1f!?]{2,60}[\uff1a:]$/.test(t) &&
      !/[\u662f\u4e3a][\uff1a:]$/.test(t)
    ) {
      return { level: 3, text: t };
    }
    if (/[\u4e00-\u9fff]/.test(t) && /^[^\u3002\uff0c,\u3001\uff1b;!]{4,28}[\uff1f?]$/.test(t)) {
      return { level: 3, text: t };
    }
    return null;
  }

  function articleCodeText(text) {
    const t = String(text || '').trim();
    return /^[A-Za-z_$][\w$.-]*\s*=\s*["'`][^"'`]+["'`]\s*;?$/.test(t) ? t : '';
  }

  function articleTextLines(el) {
    return (el.innerText || el.textContent || '')
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function articleListMarkerType(text) {
    const t = String(text || '').trim();
    if (/^(?:[-*]|\u2022)\s+\S/.test(t)) return 'unordered';
    if (/^\d+[.)\u3001]\s+\S/.test(t)) return 'ordered';
    return '';
  }

  function stripArticleListMarker(html) {
    return String(html || '')
      .replace(/^\s*(?:[-*]|\u2022)\s+/, '')
      .replace(/^\s*\d+[.)\u3001]\s+/, '');
  }

  // True when a list item already begins with its own ordinal - e.g. "2. ..." or, when the number
  // is bolded, "<strong>2. ..." / "**2. ...". X fragments manually-numbered article lists around
  // embedded posts, so each piece becomes a single-item <ol> that the renderer would re-number
  // "1.", doubling the author's number ("1. 2. ..."). When an item is self-numbered the renderers
  // keep the author's number and omit their own marker.
  function itemHasLeadingOrdinal(s) {
    return /^\s*(?:<(?:strong|em|b|i)>\s*|\*{1,2}|_{1,2})?\s*\d+[.)\u3001]\s+/.test(
      String(s || '')
    );
  }

  function articleListType(el) {
    if (!el) return '';
    const listEl = el.closest && el.closest('li,[role="listitem"],[data-list],[data-list-type]');
    const source = listEl || el;
    const attrs = [
      source.getAttribute && source.getAttribute('data-list'),
      source.getAttribute && source.getAttribute('data-list-type'),
      source.getAttribute && source.getAttribute('aria-label'),
      source.getAttribute && source.getAttribute('class'),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    // Check unordered FIRST, and anchor "ordered" on a word boundary: the substring "ordered"
    // lives inside "unordered", so a naive /ordered/ test mis-classifies every bulleted list
    // (class/aria like "unordered-list" / "Bulleted list") as numbered. \bordered does not match
    // the internal "ordered" in "unordered" (no boundary after the preceding "n").
    if (/\b(?:unordered|bullet|disc)/.test(attrs)) return 'unordered';
    if (/\b(?:ordered|decimal|number)/.test(attrs)) return 'ordered';
    if (source.tagName && source.tagName.toLowerCase() === 'li') {
      const parent = source.parentElement && source.parentElement.tagName.toLowerCase();
      if (parent === 'ol') return 'ordered';
      if (parent === 'ul') return 'unordered';
    }
    const lines = articleTextLines(el);
    if (lines.length > 1) {
      const lineTypes = lines.map(articleListMarkerType);
      const first = lineTypes[0];
      if (first && lineTypes.every((type) => type === first)) return first;
    }
    if (lines.length === 1) return articleListMarkerType(lines[0]);
    return '';
  }

  function articleListItemsFromElement(el) {
    const lines = articleTextLines(el);
    if (lines.length > 1 && lines.every((line) => articleListMarkerType(line))) {
      return lines.map((line) => escapeHtml(line.replace(/^(?:[-*]|\u2022|\d+[.)\u3001])\s+/, '')));
    }
    return [stripArticleListMarker(inlineHtmlFromArticleBlock(el))].filter(Boolean);
  }

  function articleBlockquoteElement(el) {
    let node = el;
    while (node && node !== document.body) {
      const tag = node.tagName ? node.tagName.toLowerCase() : '';
      const attrs = [
        tag,
        node.getAttribute && node.getAttribute('role'),
        node.getAttribute && node.getAttribute('class'),
        node.getAttribute && node.getAttribute('data-testid'),
        node.getAttribute && node.getAttribute('data-type'),
        node.getAttribute && node.getAttribute('style'),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (
        tag === 'blockquote' ||
        /\b(blockquote|pullquote|quote-block)\b/.test(attrs) ||
        /border-left/.test(attrs)
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  function articleBlockquoteInnerBlocks(el) {
    const lines = articleTextLines(el);
    const blocks = [];
    if (lines.length > 1) {
      const firstListAt = lines.findIndex((line) => articleListMarkerType(line));
      if (
        firstListAt > 0 &&
        lines.slice(firstListAt).every((line) => articleListMarkerType(line))
      ) {
        lines.slice(0, firstListAt).forEach((line) => {
          blocks.push({ kind: 'paragraph', html: escapeHtml(line) });
        });
        const ordered = articleListMarkerType(lines[firstListAt]) === 'ordered';
        blocks.push({
          kind: 'list',
          ordered,
          items: lines
            .slice(firstListAt)
            .map((line) => escapeHtml(line.replace(/^(?:[-*]|\u2022|\d+[.)\u3001])\s+/, ''))),
        });
        return blocks;
      }
    }
    const listType = articleListType(el);
    if (listType) {
      blocks.push({
        kind: 'list',
        ordered: listType === 'ordered',
        items: articleListItemsFromElement(el),
      });
    } else {
      const html = inlineHtmlFromArticleBlock(el);
      if (html) blocks.push({ kind: 'paragraph', html });
    }
    return blocks;
  }

  /** Find quoted/embedded tweets inside a tweet element, if present. */
  function findQuotedTweetEls(tweetEl) {
    // Quoted tweets are rendered as nested, clickable blocks that contain their
    // own author block + text/media. Capture all top-level quote cards; nested
    // cards are handled when each quote is processed recursively.
    const candidates = pickAllMatchesIncludingRoot(tweetEl, CONFIG.selectors.quoteCard).filter(
      (candidate) => candidate !== tweetEl
    );
    const quotes = [];
    for (const c of candidates) {
      if (quotes.some((q) => q.contains(c))) continue;
      const hasUser = pick(c, CONFIG.selectors.userName, { quiet: true });
      const hasText = pick(c, CONFIG.selectors.tweetText, { quiet: true });
      // The new client's embedded frame can still be an un-hydrated shell when the model is
      // built. Its status link is enough: syndication rebuilds the content by id (#112).
      const isFrameShell =
        c.matches('div[data-slot="embedded-tweet-frame"]') &&
        /\/status\/\d+/.test(
          c.getAttribute('data-href') ||
            (c.querySelector('a[href*="/status/"]') || { getAttribute: () => '' }).getAttribute(
              'href'
            ) ||
            ''
        );
      if (hasUser || hasText || isFrameShell) quotes.push(c);
    }
    return quotes;
  }

  function quoteSourceUrlFromElement(quoteEl, author = {}) {
    if (!quoteEl) return '';
    const nestedQuotes = findQuotedTweetEls(quoteEl);
    const belongsToQuote = (el) => !nestedQuotes.some((nested) => nested.contains(el));
    const directAnchor = Array.from(quoteEl.querySelectorAll('a[href*="/status/"]')).find(
      belongsToQuote
    );
    if (directAnchor && directAnchor.href) return normalizeStatusUrl(directAnchor.href);

    const handle = String(author.handle || '').replace(/^@/, '');
    const elements = [quoteEl, ...quoteEl.querySelectorAll('*')].filter(belongsToQuote);
    for (const element of elements) {
      for (const attr of Array.from(element.attributes || [])) {
        const value = decodeBasicEntities(String(attr.value || '')).replace(/\\\//g, '/');
        const absolute = value.match(
          /https?:\/\/(?:mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]+)\/status\/(\d+)/i
        );
        if (absolute) return `https://x.com/${absolute[1]}/status/${absolute[2]}`;
        const relative = value.match(/\/([A-Za-z0-9_]+)\/status\/(\d+)/);
        if (relative) return `https://x.com/${relative[1]}/status/${relative[2]}`;
        const statusOnly = value.match(/(?:status(?:Id)?[=:"'\s]+)(\d{10,})/i);
        if (statusOnly && handle) return `https://x.com/${handle}/status/${statusOnly[1]}`;
      }
    }
    return '';
  }

  function isTweetLikeBlock(el) {
    if (!el) return false;
    // A new-client Article paragraph that links to a post matches the bare status-link
    // timeLink fallback. Semantic text blocks are tweet-like only if they hold a post.
    if (/^(?:p|li|h[1-6]|blockquote|pre)$/i.test(el.tagName || '')) {
      return !!el.querySelector('article, div[data-slot="embedded-tweet-frame"]');
    }
    const hasActionGroup = Array.from(el.querySelectorAll('div[role="group"][aria-label]')).some(
      (group) =>
        /\b(repl|repost|like|view|bookmark|share)\b/i.test(group.getAttribute('aria-label') || '')
    );
    return Boolean(
      pick(el, CONFIG.selectors.userName, { quiet: true }) ||
      el.querySelector('div[data-testid="tweetText"]') ||
      pick(el, CONFIG.selectors.timeLink, { quiet: true }) ||
      hasActionGroup
    );
  }

  function findArticleEmbeddedTweetEls(root) {
    const quotes = [];
    const addQuote = (quote) => {
      if (!quote) return;
      if (quotes.some((existing) => existing.contains(quote))) return;
      for (let i = quotes.length - 1; i >= 0; i--) {
        if (quote.contains(quotes[i])) quotes.splice(i, 1);
      }
      quotes.push(quote);
    };
    findQuotedTweetEls(root).forEach(addQuote);
    const richRoot = articleTextRootIn(root);
    if (richRoot) {
      articleBlocks(richRoot).forEach((block) => {
        if (!isTweetLikeBlock(block)) return;
        addQuote(block);
      });
    }
    return quotes.sort(compareDocumentOrder);
  }

  /**
   * Display name out of one line of a User-Name block, without the trailing @handle.
   * X does not always separate the name from the handle with a newline: `innerText` can
   * come back as "Mark Zuckerberg@finkd", and `textContent` (jsdom, some userscript hosts)
   * never separates them at all. So slice at the first @token instead of trusting the split.
   */
  function displayNameFromLine(line) {
    const text = String(line || '');
    const handleMatch = text.match(/@[A-Za-z0-9_]+/);
    return (handleMatch ? text.slice(0, handleMatch.index) : text).replace(/[·•]\s*$/, '').trim();
  }

  /** Parse {name, handle} from a single User-Name block's text. */
  function authorFromNameBlock(nameBlock) {
    const out = { name: '', handle: '' };
    if (!nameBlock) return out;
    const text = nameBlock.innerText || nameBlock.textContent || '';
    // The profile link is authoritative: a display name can itself contain "@word"
    // ("Alice @alice.bsky.social", "Jane | @Acme"), so a text scan picks the wrong one.
    const profileLinks = pickAll(nameBlock, CONFIG.selectors.userProfileLink)
      .map((a) => {
        const m = (a.getAttribute('href') || '').match(/^\/([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/);
        return m ? { handle: `@${m[1]}`, text: (a.textContent || '').trim() } : null;
      })
      .filter(Boolean);
    if (profileLinks.length) {
      const isHandleText = (l) => l.text.toLowerCase() === l.handle.toLowerCase();
      out.handle = (profileLinks.find(isHandleText) || profileLinks[0]).handle;
      const nameLink = profileLinks.find((l) => l.text && !isHandleText(l));
      if (nameLink) {
        out.name = nameLink.text;
        return out;
      }
    } else {
      // No link: the handle follows the display name, so the LAST @word is the safer pick.
      const handles = text.match(/@[A-Za-z0-9_]+/g);
      out.handle = handles ? handles[handles.length - 1] : '';
    }
    // The display name is the first line, minus any @handle X glued onto it.
    out.name = displayNameFromLine(
      text
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)[0] || ''
    );
    return out;
  }

  /** Extract author {name, handle, avatarUrl} from a tweet element. */
  function extractAuthor(tweetEl) {
    const nameBlock = pick(tweetEl, CONFIG.selectors.userName, { quiet: true });
    const author = { ...authorFromNameBlock(nameBlock), avatarUrl: '' };
    const avatar = pick(tweetEl, CONFIG.selectors.avatar, { quiet: true });
    if (avatar && avatar.src) author.avatarUrl = highResImageUrl(avatar.src);
    return author;
  }

  /**
   * Resolve the author of an ARTICLE. X renders the article author header OUTSIDE the
   * read-view body, while embedded/quoted tweets live INSIDE it - so the first in-body
   * User-Name block belongs to a QUOTE, not the author (the cause of the misattribution
   * bug). The canonical page URL (x.com/<author>/status/<id>) is the authoritative
   * source for the handle; we trust it and use the DOM only to recover the matching
   * display name + avatar. Worst case is an honest @handle with no name, never a quote's
   * author. `quoteEls` are the embedded-tweet containers to skip.
   */
  function resolveArticleAuthor(scope, sourceUrl, quoteEls) {
    const urlHandle = handleFromSourceUrl(sourceUrl);
    const norm = (h) =>
      String(h || '')
        .replace(/^@/, '')
        .toLowerCase();
    const inQuote = (el) => quoteEls.some((q) => q.contains(el));
    const nameBlocks = pickAll(scope, CONFIG.selectors.userName).filter((b) => !inQuote(b));
    let block = null;
    if (urlHandle)
      block =
        nameBlocks.find((b) => norm(authorFromNameBlock(b).handle) === norm(urlHandle)) || null;
    if (!block) block = nameBlocks[0] || null; // no URL handle (reserved path) -> best-effort header
    const author = { ...authorFromNameBlock(block), avatarUrl: '' };
    if (urlHandle) author.handle = urlHandle; // the URL is authoritative for the handle
    const avatar =
      pickAll(scope, CONFIG.selectors.avatar).filter((img) => !inQuote(img))[0] || null;
    if (avatar && avatar.src) author.avatarUrl = highResImageUrl(avatar.src);
    return author;
  }

  /** Extract image/video blocks from a tweet element (excluding nested quotes). */
  function extractMediaBlocks(tweetEl, excludeEls, sourceUrl) {
    const blocks = [];
    const excludes = Array.isArray(excludeEls) ? excludeEls : excludeEls ? [excludeEls] : [];
    const isNestedTweetBleed = (el) => {
      const ownerTweet = closestAny(el, CONFIG.selectors.tweet);
      return ownerTweet && ownerTweet !== tweetEl && tweetEl.contains(ownerTweet);
    };
    const inExcluded = (el) =>
      !tweetEl.contains(el) ||
      excludes.some((excludeEl) => excludeEl.contains(el)) ||
      isNestedTweetBleed(el);

    const seenImageUrls = new Set();
    findTweetImageEls(tweetEl).forEach((img) => {
      if (inExcluded(img) || !img.src) return;
      const url = highResImageUrl(img.src);
      if (seenImageUrls.has(url)) return;
      seenImageUrls.add(url);
      markImageCaptured(url);
      blocks.push({
        kind: 'image',
        url,
        alt: img.alt || '',
        ...imageDimensions(img),
        sourceUrl,
      });
    });

    pickAll(tweetEl, CONFIG.selectors.videoPlayer).forEach((vp) => {
      if (inExcluded(vp)) return;
      blocks.push(videoBlockFromPlayer(vp, sourceUrl));
    });

    return blocks;
  }

  function videoCandidatesFromPlayer(vp) {
    const out = [];
    const seen = new Set();
    const add = (url, source, extra) =>
      addVideoCandidate(out, seen, videoCandidate(url, source, extra));
    const videoEl = vp && vp.querySelector ? vp.querySelector('video') : null;
    if (videoEl) {
      add(videoEl.currentSrc, 'dom:video.currentSrc');
      add(videoEl.src, 'dom:video.src');
      Array.from(videoEl.querySelectorAll('source[src]')).forEach((sourceEl) => {
        add(sourceEl.src || sourceEl.getAttribute('src'), 'dom:source', {
          contentType: sourceEl.type || '',
        });
      });
      ['src', 'data-src', 'data-url', 'data-mp4', 'data-hls'].forEach((attr) =>
        add(videoEl.getAttribute(attr), `dom:video[${attr}]`)
      );
    }
    if (vp && vp.querySelectorAll) {
      vp.querySelectorAll('[src],[data-src],[data-url],[data-mp4],[data-hls]').forEach((el) => {
        ['src', 'data-src', 'data-url', 'data-mp4', 'data-hls'].forEach((attr) =>
          add(el.getAttribute(attr), `dom:${attr}`)
        );
      });
      videoCandidatesFromText(vp.outerHTML || '', 'dom:player-html').forEach((candidate) =>
        addVideoCandidate(out, seen, candidate)
      );
    }
    return sortVideoCandidates(out);
  }

  function videoBlockFromPlayer(vp, sourceUrl) {
    const videoEl = vp.querySelector('video');
    const posterUrl =
      (videoEl && videoEl.poster) || (vp.querySelector('img') && vp.querySelector('img').src) || '';
    const candidates = videoCandidatesFromPlayer(vp);
    const mp4Url = (candidates.find((candidate) => candidate.kind === 'mp4') || {}).url || '';
    const block = {
      kind: 'video',
      posterUrl: posterUrl ? highResImageUrl(posterUrl) : '',
      mp4Url,
      videoCandidates: candidates,
      discoverySources: candidates.map((candidate) => candidate.source).filter(Boolean),
      width: videoEl && videoEl.videoWidth ? videoEl.videoWidth : undefined,
      height: videoEl && videoEl.videoHeight ? videoEl.videoHeight : undefined,
      duration: videoEl && Number.isFinite(videoEl.duration) ? videoEl.duration : undefined,
      sourceUrl,
    };
    if ((!block.width || !block.height) && mp4Url)
      applyVideoDimensions(block, videoDimensionsFromUrl(mp4Url));
    return block;
  }

  /** Build a partial model (author + content blocks) from one tweet element. */
  /**
   * Extract a link-preview card (X's rendering of an external link). For a link
   * post the card IS the payload - X strips the URL from the visible text, so
   * dropping the card loses the very link the post exists to share. The href is
   * often the t.co short form here; syndication enrichment upgrades it to the
   * expanded URL when available.
   */
  function extractLinkCard(tweetEl, quoteEls, sourceUrl) {
    const cardEl = pickAllMatchesIncludingRoot(tweetEl, CONFIG.selectors.card).find(
      (el) => !quoteEls.some((quoteEl) => quoteEl.contains(el))
    );
    if (!cardEl) return null;
    const anchor = cardEl.matches('a[href]') ? cardEl : cardEl.querySelector('a[href]');
    const url = anchor ? safeUrl(anchor.href) : '';
    if (!url) return null;
    // Leaf-element texts (innerText line splitting is unreliable across DOMs).
    const lines = Array.from(cardEl.querySelectorAll('span,div'))
      .filter((el) => !el.children.length)
      .map((el) => (el.textContent || '').trim())
      .filter(Boolean);
    const fromLine = lines.find((line) => /^from\s+\S/i.test(line)) || '';
    // New client: no "From" prefix; the first line is the bare domain, then the title,
    // then a longer description that must not win the title slot (#113).
    const bareDomain =
      !fromLine && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(lines[0] || '') ? lines[0] : '';
    const domainLine = fromLine || bareDomain;
    const title = bareDomain
      ? lines[1] || ''
      : lines.filter((line) => line !== domainLine).sort((a, b) => b.length - a.length)[0] || '';
    // Card preview image (X proxies these through pbs.twimg.com/card_img/...).
    // Decorative: a fetch failure never counts missing and never gates the export.
    const imageEl = Array.from(cardEl.querySelectorAll('img')).find((el) =>
      /twimg\.com/.test(el.src || '')
    );
    return {
      kind: 'link-card',
      url,
      title,
      domain: domainLine.replace(/^from\s+/i, ''),
      imageUrl: imageEl ? imageEl.src : '',
      sourceUrl,
    };
  }

  function observedPollText(el) {
    let value = el && el.innerText;
    if (!value && el && el.querySelectorAll) {
      const leaves = Array.from(el.querySelectorAll('*'))
        .filter((child) => !child.children.length)
        .map((child) => child.textContent || '')
        .filter((text) => text.trim());
      if (leaves.length) value = leaves.join(' ');
    }
    return String(value || (el && el.textContent) || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  function postVotePollRowFromPercent(percentEl, tweetEl) {
    let current = percentEl && percentEl.parentElement;
    while (current && current !== tweetEl) {
      const text = observedPollText(current);
      const withoutResult = text.replace(/\d{1,3}(?:[.,]\d+)?\s*%/g, '').trim();
      if (
        /\d{1,3}(?:[.,]\d+)?\s*%/.test(text) &&
        /[A-Za-z\p{L}]/u.test(withoutResult) &&
        !/\b(?:votes?|poll\s+closed|days?|hours?|minutes?|seconds?)\b/i.test(withoutResult) &&
        text.length < 300
      ) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  function observedPollChoiceEls(root, tweetEl = root) {
    const choices = pickAllMatchesIncludingRoot(root, CONFIG.selectors.pollChoice);
    root.querySelectorAll('span,div').forEach((element) => {
      if (element.children.length) return;
      if (!/^\s*\d{1,3}(?:[.,]\d+)?\s*%\s*$/.test(observedPollText(element))) return;
      const row = postVotePollRowFromPercent(element, tweetEl);
      if (row) choices.push(row);
    });
    return Array.from(new Set(choices)).filter(
      (choice, index, all) =>
        !all.some(
          (other, otherIndex) => otherIndex < index && other !== choice && other.contains(choice)
        )
    );
  }

  function inferredPostVotePollRoot(tweetEl, excludes) {
    const resultRows = observedPollChoiceEls(tweetEl, tweetEl).filter((row) => {
      if (excludes.some((quoteEl) => quoteEl.contains(row))) return false;
      const text = `${observedPollText(row)} ${row.getAttribute('aria-label') || ''}`;
      return /\d{1,3}(?:[.,]\d+)?\s*%/.test(text);
    });
    if (resultRows.length < 2) return null;
    let ancestor = resultRows[0].parentElement;
    while (ancestor && ancestor !== tweetEl) {
      if (
        resultRows.every((row) => ancestor.contains(row)) &&
        /\b(?:votes?|poll\s+closed|\d+\s+(?:days?|hours?|minutes?|seconds?)\s+left)\b/i.test(
          observedPollText(ancestor)
        )
      ) {
        return ancestor;
      }
      ancestor = ancestor.parentElement;
    }
    return null;
  }

  function extractPollBlock(tweetEl, quoteEls, sourceUrl) {
    const excludes = Array.isArray(quoteEls) ? quoteEls : [];
    const pollRoots = pickAllMatchesIncludingRoot(tweetEl, CONFIG.selectors.poll).filter(
      (candidate) => {
        if (excludes.some((quoteEl) => quoteEl.contains(candidate))) return false;
        const ownerTweet = closestAny(candidate, CONFIG.selectors.tweet);
        const tweetElIsArticle = closestAny(tweetEl, CONFIG.selectors.tweet) === tweetEl;
        return !ownerTweet || ownerTweet === tweetEl || !tweetElIsArticle;
      }
    );
    const inferred = inferredPostVotePollRoot(tweetEl, excludes);
    if (inferred && !pollRoots.includes(inferred)) pollRoots.push(inferred);
    const pollEl = pollRoots.find(
      (candidate) => observedPollChoiceEls(candidate, tweetEl).length >= 2
    );
    if (!pollEl) return null;

    const choiceEls = observedPollChoiceEls(pollEl, tweetEl);
    const choices = choiceEls
      .map((choice) => {
        const visible = observedPollText(choice);
        const aria = observedPollText({ textContent: choice.getAttribute('aria-label') || '' });
        const combined = [visible, aria].filter(Boolean).join(' ');
        const percentageMatch = combined.match(/(\d{1,3}(?:[.,]\d+)?)\s*%/);
        const votesMatch = combined.match(
          /([\d,.]+)\s+votes?(?=\s|poll|\d+\s+(?:days?|hours?|minutes?|seconds?)|$)/i
        );
        const label =
          visible
            .replace(/\d{1,3}(?:[.,]\d+)?\s*%/g, '')
            .replace(/[\d,.]+\s+votes?(?=\s|poll|\d+\s+(?:days?|hours?|minutes?|seconds?)|$)/gi, '')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(
              (line) =>
                line && !/^\d{1,3}(?:[.,]\d+)?\s*%$/.test(line) && !/^[\d,.]+\s+votes?$/i.test(line)
            ) ||
          combined
            .replace(/\b\d{1,3}(?:[.,]\d+)?\s*%(?=\s|$)/g, '')
            .replace(
              /\b[\d,.]+\s+votes?(?=\s|poll|\d+\s+(?:days?|hours?|minutes?|seconds?)|$)/gi,
              ''
            )
            .replace(/[,:\-\s]+$/g, '')
            .trim();
        if (!label) return null;
        return {
          label,
          ...(percentageMatch ? { percentage: `${percentageMatch[1].replace(',', '.')}%` } : {}),
          ...(votesMatch ? { votes: votesMatch[1] } : {}),
        };
      })
      .filter(Boolean);
    if (!choices.length) return null;

    // X can label only the list of choices as the poll, with the totals right after it (#121).
    const showsTotals = (text) => /\d\s+votes?\b|final results?|poll\s+closed/i.test(text);
    let metaEl = pollEl;
    while (metaEl !== tweetEl && !showsTotals(observedPollText(metaEl))) {
      const parent = metaEl.parentElement;
      const outside =
        !parent ||
        parent === tweetEl ||
        pickAllMatchesIncludingRoot(parent, CONFIG.selectors.tweetText).length ||
        excludes.some((quoteEl) => parent.contains(quoteEl));
      if (outside) break;
      metaEl = parent;
    }
    const fullText = observedPollText(showsTotals(observedPollText(metaEl)) ? metaEl : pollEl);
    const questionEl = pick(pollEl, CONFIG.selectors.pollQuestion, { quiet: true });
    const question = observedPollText(questionEl);
    const totalMatch = fullText.match(
      /([\d,.]+)\s+votes?(?=\s|poll|\d+\s+(?:days?|hours?|minutes?|seconds?)|$)/i
    );
    const statusMatch = fullText.match(
      /(?:poll\s+closed|final results?|\d+\s+(?:days?|hours?|minutes?|seconds?)\s+left)\b/i
    );
    const resultsUnavailable = !choices.some((choice) => choice.percentage || choice.votes);
    return {
      kind: 'poll',
      ...(question && !choices.some((choice) => choice.label === question) ? { question } : {}),
      choices,
      ...(totalMatch ? { totalVotes: totalMatch[1] } : {}),
      ...(statusMatch ? { status: statusMatch[0] } : {}),
      sourcePostId: statusIdFromUrl(sourceUrl),
      sourceUrl,
      resultsUnavailable,
    };
  }

  function buildTweetBlocks(tweetEl, { quoteDepth = 2 } = {}) {
    const quoteEls = quoteDepth > 0 ? findQuotedTweetEls(tweetEl) : [];
    const blocks = [];
    const sourceUrl = canonicalUrl(tweetEl, tweetStatusId(tweetEl));

    const textEl = (() => {
      // The primary tweet's text is the tweetText NOT inside quoted blocks.
      const all = pickAllMatchesIncludingRoot(tweetEl, CONFIG.selectors.tweetText);
      return all.find((t) => !quoteEls.some((quoteEl) => quoteEl.contains(t))) || null;
    })();

    const html = inlineHtmlFromTweetText(textEl, quoteEls);
    if (html) blocks.push({ kind: 'paragraph', html });

    extractMediaBlocks(tweetEl, quoteEls, sourceUrl).forEach((b) => blocks.push(b));
    // Merge media that lazy-loaded for THIS tweet during the scroll harvest but
    // was virtualized out of the DOM by extraction time.
    harvestedImagesForStatus(tweetStatusId(tweetEl)).forEach((b) => blocks.push(b));

    const card = extractLinkCard(tweetEl, quoteEls, sourceUrl);
    if (card) blocks.push(card);

    const poll = extractPollBlock(tweetEl, quoteEls, sourceUrl);
    if (poll) blocks.push(poll);

    // A "Show more" link on the post's own text means X is only showing a
    // long-form preview; the export must say so rather than pass it off as full.
    const textTruncated = pickAllMatchesIncludingRoot(tweetEl, CONFIG.selectors.showMore).some(
      (el) => !quoteEls.some((quoteEl) => quoteEl.contains(el))
    );

    quoteEls.forEach((quoteEl) => {
      const qAuthor = extractAuthor(quoteEl);
      const qBlocks = buildTweetBlocks(quoteEl, { quoteDepth: quoteDepth - 1 }).blocks;
      const quoteSourceUrl = quoteSourceUrlFromElement(quoteEl, qAuthor);
      blocks.push({
        kind: 'quote',
        author: qAuthor,
        blocks: qBlocks,
        sourceUrl: quoteSourceUrl,
        publishedAt: publishedAtFromElement(quoteEl, statusIdFromUrl(quoteSourceUrl)),
      });
    });

    // A tombstone where the quote card would be means the quoted post is gone
    // on X itself (deleted, banned, or restricted account). There is nothing to
    // capture - but the archive must SAY that instead of silently omitting the
    // reference the post text points at. Never a strict-gate blocker.
    pickAllMatchesIncludingRoot(tweetEl, CONFIG.selectors.quoteTombstone)
      .filter((el) => !quoteEls.some((quoteEl) => quoteEl.contains(el)))
      .forEach((el) => {
        blocks.push({
          kind: 'quote-tombstone',
          notice: elementTextPreview(el, 200),
          sourceUrl,
        });
      });

    return { author: extractAuthor(tweetEl), blocks, textTruncated };
  }

  /** Build the model for a single post page. */
  function collectQuoteImageUrls(blocks, set) {
    for (const b of blocks) {
      if (b.kind === 'image' && b.url) set.add(b.url);
      else if (b.kind === 'quote') collectQuoteImageUrls(b.blocks, set);
    }
  }

  /**
   * X sometimes renders the same embedded tweet in more than one nearby DOM spot,
   * so the same quote gets detected twice and its images are split across the two
   * cards. Collapse only near quote repeats; the same tweet can be intentionally
   * embedded twice in different article sections, and those positions must be kept.
   * Then drop any top-level image that is already shown inside a quote card.
   * Both steps run per thread post (a `thread-marker` starts a new segment), so one post
   * quoting what an earlier post quoted, or quoting that post itself, loses nothing.
   */
  function dedupeQuoteCards(blocks) {
    const segments = [];
    for (const b of blocks) {
      if (b.kind === 'thread-marker' || !segments.length) segments.push([]);
      segments[segments.length - 1].push(b);
    }
    return segments.flatMap(dedupeQuoteCardsInSegment);
  }

  function dedupeQuoteCardsInSegment(blocks) {
    const nearDuplicateWindow = 3;
    const out = [];
    for (const b of blocks) {
      if (b.kind === 'quote' && b.sourceUrl) {
        let existing = null;
        for (let i = out.length - 1; i >= 0 && out.length - i <= nearDuplicateWindow; i--) {
          if (out[i].kind === 'quote' && out[i].sourceUrl === b.sourceUrl) {
            existing = out[i];
            break;
          }
        }
        if (existing) {
          const have = new Set();
          collectQuoteImageUrls(existing.blocks, have);
          for (const inner of b.blocks) {
            if (inner.kind === 'image' && inner.url && !have.has(inner.url)) {
              have.add(inner.url);
              existing.blocks.push(inner);
            }
          }
          continue; // drop the duplicate card
        }
      }
      out.push(b);
    }
    // Only this post's own quote cards count: an article is one segment, where harvested
    // quote media can sit far from its card, so the filter must see the whole segment.
    const quoteImgUrls = new Set();
    for (const b of out) if (b.kind === 'quote') collectQuoteImageUrls(b.blocks, quoteImgUrls);
    return out.filter((b) => !(b.kind === 'image' && quoteImgUrls.has(b.url)));
  }

  // `targetTweetEl` lets a per-post Export button export exactly the post it sits on
  // (and that post's own nested quotes) instead of the page's focused status. Without it,
  // behavior is unchanged: find the focused status and include its same-author thread run.
  function buildModelForPost(targetTweetEl = null, { includeThread = !targetTweetEl } = {}) {
    capturedImageUrls = new Set();
    const column = pick(document, CONFIG.selectors.primaryColumn) || document.body;
    const targetStatusId = targetTweetEl ? tweetStatusId(targetTweetEl) : currentStatusId();
    const candidates = includeThread ? threadTweetCandidates(column) : [];
    const tweetEl =
      (targetStatusId && candidates.find((tweet) => tweetStatusId(tweet) === targetStatusId)) ||
      targetTweetEl ||
      findTweetForCurrentStatus(column);
    if (!tweetEl) {
      throw new Error('Could not find the post on this page (selector miss).');
    }
    const tweetEls = includeThread ? buildTweetSequence(column, tweetEl) : [tweetEl];
    const tweetParts = tweetEls.map((t) => buildTweetBlocks(t, { quoteDepth: 2 }));
    const author = tweetParts[0].author;
    const threadPosts = tweetEls.map((tweet, index) => {
      const statusId = tweetStatusId(tweet);
      return {
        index: index + 1,
        statusId,
        sourceUrl: canonicalUrl(tweet, statusId),
        publishedAt: publishedAtFromElement(tweet, statusId),
      };
    });
    const cutShort = includeThread
      ? threadCutShortInfo(
          lastForceLoadStop,
          threadPosts.map((post) => post.statusId),
          threadTweetCandidates(column).map(tweetStatusId)
        )
      : null;
    if (cutShort) warn('thread capture stopped at the scroll limit mid-thread', cutShort);
    const combinedBlocks = [];
    tweetParts.forEach((part, index) => {
      if (tweetParts.length > 1) {
        combinedBlocks.push({
          kind: 'thread-marker',
          ...threadPosts[index],
          total: tweetParts.length,
          ...(cutShort ? { totalAtLeast: true } : {}),
        });
      }
      combinedBlocks.push(...part.blocks);
      if (part.textTruncated) {
        combinedBlocks.push({
          kind: 'truncation-notice',
          sourceUrl: threadPosts[index].sourceUrl,
        });
      }
    });
    const blocks = dedupeQuoteCards(combinedBlocks);
    if (!blocks.some((b) => b.kind === 'paragraph')) {
      warn('post has no text paragraph - tweetText selector may be stale');
    }
    // For a post there is no document title; build a clean one for the browser
    // tab / filename from the author. The tweet text stays in the body, not the
    // heading. `heading` is left empty so assembleHtml omits the big <h1> and the
    // author block acts as the header.
    const namePart = author.name || 'X post';
    const handlePart = author.handle ? ` (${author.handle})` : '';

    // The exported post's OWN id, not the page's focused one: a reply that quotes the
    // focused post carries that post's permalink in its quote card, and the default
    // expected id would pick it.
    const ownStatusId = tweetStatusId(tweetEl) || currentStatusId();
    const ownSourceUrl = canonicalUrl(tweetEl, ownStatusId);
    const model = {
      type: 'post',
      title: `${namePart}${handlePart} on X`.trim(),
      heading: '',
      author,
      sourceUrl: ownSourceUrl,
      publishedAt: publishedAtFromElement(tweetEl, statusIdFromSourceUrl(ownSourceUrl)),
      exportedAt: new Date().toISOString(),
      blocks,
    };
    if (threadPosts.length > 1) {
      model.thread = {
        capturedPosts: threadPosts.length,
        sourcePostIds: threadPosts.map((post) => post.statusId).filter(Boolean),
        completeness: 'best-effort',
        ...(cutShort ? { cutShort } : {}),
      };
    }
    if (CONFIG.debugEmbed) {
      model._debug = collectPostDebug(column, tweetEl, tweetEls, model);
    }
    return model;
  }

  /**
   * Build the model for a long-form Article. X Articles are rich documents; we
   * walk the rich-text root and map known elements to model blocks. This is the
   * most DOM-fragile path - every branch logs on a miss instead of throwing.
   */
  function buildModelForArticle() {
    capturedImageUrls = new Set();
    const root = pick(document, CONFIG.selectors.articleRoot);
    if (!root) {
      throw new Error('Could not find the article body on this page (selector miss).');
    }
    const articleTweetEl = closestAny(root, CONFIG.selectors.tweet) || root;

    // X renders the title and cover beside the reader root, not inside it, and the body
    // can open with its own h1. Look in the whole article tweet so the title testids win.
    const titleEl = pick(articleTweetEl, CONFIG.selectors.articleTitle, { quiet: true });
    const title = titleEl
      ? (titleEl.innerText || titleEl.textContent || '').trim()
      : document.title.replace(/ \/ X.*$/, '');

    const blocks = [];
    const seenImg = new Set();
    const seenVideo = new Set();
    // Node identity (seenCandidateNodes) already stops a DOM double-read of one block. Text
    // equality is only checked against the PREVIOUS text block, so a repeated subheading such
    // as "Pros" or "Summary" elsewhere in the article survives.
    let lastTextKey = '';
    const richRoot = articleTextRootIn(root);
    const quoteEls = findArticleEmbeddedTweetEls(root);
    const insideQuote = (el) => quoteEls.some((quoteEl) => quoteEl !== el && quoteEl.contains(el));
    // Author: trust the canonical page URL for the handle; the article header lives
    // outside the read-view body, so the first in-body User-Name is a quoted tweet's,
    // not the author's. Recover display name + avatar from the matching DOM block.
    const author = resolveArticleAuthor(articleTweetEl, location.href.split('?')[0], quoteEls);

    const pushTextBlock = (el) => {
      const html = inlineHtmlFromArticleBlock(el);
      const key = html.replace(/\s+/g, ' ').trim();
      if (!key || key === lastTextKey) return;
      lastTextKey = key;
      const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (articleDividerText(text)) blocks.push({ kind: 'divider' });
      else {
        const tagLevel = /^h([1-6])$/i.exec(el.tagName || '');
        const heading =
          (tagLevel
            ? {
                level: Math.min(Math.max(Number(tagLevel[1]), 2), 4),
                text: normalizeArticleStructureText(text),
              }
            : null) ||
          articleHeadingBlock(text) ||
          (articleHeadingVisualElement(el)
            ? { level: 3, text: normalizeArticleStructureText(text) }
            : null);
        const code = articleCodeText(text);
        if (heading) blocks.push({ kind: 'heading', level: heading.level, text: heading.text });
        else if (code) blocks.push({ kind: 'code', text: code });
        else blocks.push({ kind: 'paragraph', html });
      }
    };

    const pushListBlock = (items, ordered) => {
      const cleanItems = items
        .flatMap((el) => articleListItemsFromElement(el))
        .map((html) => html.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      const key = `${ordered ? 'ol' : 'ul'}:${cleanItems.join('|')}`;
      if (cleanItems.length && key !== lastTextKey) {
        lastTextKey = key;
        blocks.push({ kind: 'list', ordered, items: cleanItems });
      }
    };

    const pushBlockquoteBlock = (el) => {
      const innerBlocks = articleBlockquoteInnerBlocks(el);
      const key = `blockquote:${innerBlocks
        .map((b) => b.text || b.html || (b.items || []).join('|'))
        .join('|')
        .replace(/\s+/g, ' ')
        .trim()}`;
      if (innerBlocks.length && key !== lastTextKey) {
        lastTextKey = key;
        blocks.push({ kind: 'blockquote', blocks: innerBlocks });
      }
    };

    const pushDividerBlock = () => {
      blocks.push({ kind: 'divider' });
    };

    const candidates = [];
    const seenCandidateNodes = new Set();
    const addCandidate = (kind, node) => {
      if (!node || seenCandidateNodes.has(node)) return;
      seenCandidateNodes.add(node);
      candidates.push({ kind, node, y: absY(node) });
    };
    if (richRoot) {
      articleBlocks(richRoot).forEach((node) => {
        if (
          !isTweetLikeBlock(node) &&
          !pick(node, CONFIG.selectors.tweetPhoto, { quiet: true }) &&
          !pick(node, CONFIG.selectors.videoPlayer, { quiet: true })
        ) {
          const blockquote = articleBlockquoteElement(node);
          if (articleDividerElement(node)) addCandidate('divider', node);
          else if (blockquote && richRoot.contains(blockquote))
            addCandidate('blockquote', blockquote);
          else addCandidate('text', node);
        }
      });
    }
    findTweetImageEls(articleTweetEl).forEach((node) => addCandidate('image', node));
    pickAll(root, CONFIG.selectors.videoPlayer).forEach((node) => addCandidate('video', node));
    quoteEls.forEach((node) => addCandidate('quote', node));
    // Article body images do not belong to a tweet id. X can virtualize those
    // images away after forceLoadMedia observed them, so merge the ownerless
    // progressive harvest back into the document at its approximate page
    // position. A currently-mounted copy is harmless: seenImg deduplicates it.
    for (const item of harvestedMedia.values()) {
      if (!item.ownerStatusId) {
        candidates.push({ kind: 'harvested-image', node: null, item, y: item.y });
      }
    }

    candidates.sort((a, b) => {
      const yDelta = (Number(a.y) || 0) - (Number(b.y) || 0);
      if (yDelta) return yDelta;
      if (a.node && b.node) return compareDocumentOrder(a.node, b.node);
      return a.node ? -1 : b.node ? 1 : 0;
    });
    for (let i = 0; i < candidates.length; i++) {
      const { kind, node, item } = candidates[i];
      if (kind !== 'quote' && node && insideQuote(node)) continue;
      if (kind !== 'text' && kind !== 'blockquote') lastTextKey = '';

      if (kind === 'text') {
        const listType = articleListType(node);
        if (listType) {
          const items = [node];
          while (
            candidates[i + 1] &&
            candidates[i + 1].kind === 'text' &&
            !insideQuote(candidates[i + 1].node) &&
            articleListType(candidates[i + 1].node) === listType
          ) {
            items.push(candidates[i + 1].node);
            i++;
          }
          pushListBlock(items, listType === 'ordered');
        } else {
          pushTextBlock(node);
        }
      } else if (kind === 'divider') {
        pushDividerBlock();
      } else if (kind === 'blockquote') {
        pushBlockquoteBlock(node);
      } else if (kind === 'image') {
        const url = node.src ? highResImageUrl(node.src) : '';
        if (url && !seenImg.has(url)) {
          seenImg.add(url);
          blocks.push({
            kind: 'image',
            url,
            alt: node.alt || '',
            ...imageDimensions(node),
            sourceUrl: location.href.split('?')[0],
          });
        }
      } else if (kind === 'harvested-image') {
        if (item.url && !seenImg.has(item.url)) {
          seenImg.add(item.url);
          blocks.push({
            kind: 'image',
            url: item.url,
            alt: item.alt || '',
            width: item.width,
            height: item.height,
            sourceUrl: location.href.split('?')[0],
          });
        }
      } else if (kind === 'video') {
        const block = videoBlockFromPlayer(node, location.href.split('?')[0]);
        const key = block.posterUrl || block.mp4Url || elementTextPreview(node);
        if (!seenVideo.has(key)) {
          seenVideo.add(key);
          blocks.push(block);
        }
      } else if (kind === 'quote') {
        const qAuthor = extractAuthor(node);
        const qBlocks = buildTweetBlocks(node, { quoteDepth: 2 }).blocks;
        const quoteSourceUrl = quoteSourceUrlFromElement(node, qAuthor);
        blocks.push({
          kind: 'quote',
          author: qAuthor,
          blocks: qBlocks,
          sourceUrl: quoteSourceUrl,
          publishedAt: publishedAtFromElement(node, statusIdFromUrl(quoteSourceUrl)),
        });
      }
    }

    const dedupedBlocks = dedupeQuoteCards(blocks);
    if (!dedupedBlocks.length)
      warn('article extraction produced no blocks - selectors likely stale');

    const resolvedTitle = title || 'X Article';
    const model = {
      type: 'article',
      title: resolvedTitle,
      heading: resolvedTitle, // articles get a real <h1>; posts do not
      author,
      sourceUrl: location.href.split('?')[0],
      publishedAt: publishedAtFromElement(articleTweetEl, currentStatusId()),
      exportedAt: new Date().toISOString(),
      blocks: dedupedBlocks,
    };
    if (CONFIG.debugEmbed) {
      model._debug = collectArticleDebug(root, quoteEls, model);
    }
    return model;
  }

  // ===========================================================================
  // STABLE LAYER - walk the model, inline all media in place
  // ===========================================================================

  /** Replace every media URL in the model with a data: URI. Reports progress. */
  async function inlineMedia(model, onProgress) {
    // Gather every media-bearing block (including those inside quotes).
    const tasks = [];
    const authors = new Set();
    const addAuthor = (author) => {
      if (author && author.avatarUrl && !authors.has(author)) {
        authors.add(author);
        tasks.push({ kind: 'avatar', _author: author });
      }
    };
    const collect = (blocks) => {
      for (const b of blocks) {
        if (b.kind === 'image') tasks.push(b);
        else if (b.kind === 'video') tasks.push(b);
        else if (b.kind === 'link-card') {
          if (b.imageUrl) tasks.push(b);
        } else if (b.kind === 'quote') {
          addAuthor(b.author);
          collect(b.blocks);
        } else if (b.kind === 'blockquote') collect(b.blocks);
      }
    };
    addAuthor(model.author);
    collect(model.blocks);

    let done = 0;
    const total = tasks.length;
    onProgress && onProgress(0, total);

    await runWithConcurrency(tasks, CONFIG.mediaFetchConcurrency, async (t) => {
      try {
        if (t.kind === 'avatar') {
          const { dataUri, size, mime, sha256 } = await fetchImageAsDataUri(t._author.avatarUrl);
          t._author.avatarDataUri = dataUri;
          t._author.avatarSize = size;
          t._author.avatarMime = mime;
          t._author.avatarSha256 = sha256;
        } else if (t.kind === 'image') {
          const { dataUri, size, mime, sha256 } = await fetchImageAsDataUri(t.url);
          t.dataUri = dataUri;
          t.size = size;
          t.mime = mime;
          t.sha256 = sha256;
        } else if (t.kind === 'link-card') {
          const { dataUri } = await fetchImageAsDataUri(t.imageUrl);
          t.imageDataUri = dataUri;
        } else if (t.kind === 'video') {
          await inlineVideoBlock(t);
        }
      } catch (e) {
        warn('media inline failed, skipping:', e.message);
        if (t.kind === 'avatar') t._author.avatarFailed = true;
        if (t.kind === 'image') t.failed = true;
        if (t.kind === 'link-card') t.imageFailed = true;
        if (t.kind === 'video') t.failed = true;
      }
      done++;
      onProgress && onProgress(done, total);
    });
    return model;
  }

  function collectMediaRescueTasks(model) {
    const tasks = [];
    const authors = new Set();
    // Any author whose avatar bytes are missing gets a retry - whether the first
    // attempt failed or the quote was rebuilt AFTER inlineMedia already ran (the
    // strict-gate repair round adds fresh quote blocks whose avatars were never
    // attempted, so requiring avatarFailed here would skip them).
    const addAuthor = (author) => {
      if (author && author.avatarUrl && !author.avatarDataUri && !authors.has(author)) {
        authors.add(author);
        tasks.push({ kind: 'avatar', _author: author });
      }
    };
    const collect = (blocks) => {
      for (const b of blocks || []) {
        if (b.kind === 'image' && !b.dataUri && b.url) tasks.push(b);
        else if (b.kind === 'link-card' && b.imageUrl && !b.imageDataUri) tasks.push(b);
        else if (
          b.kind === 'video' &&
          ((!b.dataUri && (b.mp4Url || (b.videoCandidates || []).some((c) => c.kind === 'mp4'))) ||
            (b.posterUrl && !b.posterDataUri))
        ) {
          tasks.push(b);
        } else if (b.kind === 'quote') {
          addAuthor(b.author);
          collect(b.blocks);
        } else if (b.kind === 'blockquote') collect(b.blocks);
      }
    };
    addAuthor(model.author);
    collect(model.blocks);
    return tasks;
  }

  async function rescueMissingMedia(model, onProgress) {
    const tasks = collectMediaRescueTasks(model);
    let done = 0;
    const total = tasks.length;
    if (!total) return { attempted: 0, recovered: 0 };
    onProgress && onProgress(0, total);
    let recovered = 0;
    for (const t of tasks) {
      try {
        if (t.kind === 'avatar') {
          const { dataUri, size, mime, sha256 } = await fetchImageAsDataUri(t._author.avatarUrl);
          t._author.avatarDataUri = dataUri;
          t._author.avatarSize = size;
          t._author.avatarMime = mime;
          t._author.avatarSha256 = sha256;
          t._author.avatarFailed = false;
          recovered += 1;
        } else if (t.kind === 'image') {
          const { dataUri, size, mime, sha256 } = await fetchImageAsDataUri(t.url);
          t.dataUri = dataUri;
          t.size = size;
          t.mime = mime;
          t.sha256 = sha256;
          t.failed = false;
          recovered += 1;
        } else if (t.kind === 'link-card') {
          const { dataUri } = await fetchImageAsDataUri(t.imageUrl);
          t.imageDataUri = dataUri;
          t.imageFailed = false;
          recovered += 1;
        } else if (t.kind === 'video') {
          const hadVideo = !!t.dataUri;
          const hadPoster = !!t.posterDataUri;
          await inlineVideoBlock(t);
          t.failed = !t.dataUri && !t.posterDataUri;
          if ((!hadVideo && t.dataUri) || (!hadPoster && t.posterDataUri)) recovered += 1;
        }
      } catch (e) {
        warn('media rescue failed:', e.message);
      }
      done++;
      onProgress && onProgress(done, total);
    }
    return { attempted: total, recovered };
  }

  function recoverableMediaFailures(stats) {
    const missing = (stats.missing || []).filter(
      (item) =>
        ['image', 'avatar', 'video-poster'].includes(item.type) && item.reason === 'download_failed'
    );
    const incomplete = (stats.incomplete || []).filter(
      (item) => item.type === 'video' && item.reason === 'video_download_failed'
    );
    return [...missing, ...incomplete];
  }

  function probeVideoMetadata(dataUri) {
    if (typeof document === 'undefined' || !dataUri) return Promise.resolve({});
    return new Promise((resolve) => {
      const video = document.createElement('video');
      let settled = false;
      const done = (metadata) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeAttribute('src');
        video.load();
        resolve(metadata || {});
      };
      const timer = setTimeout(() => done({}), 2500);
      video.preload = 'metadata';
      video.muted = true;
      video.addEventListener(
        'loadedmetadata',
        () =>
          done({
            width: video.videoWidth,
            height: video.videoHeight,
            duration: Number.isFinite(video.duration) ? video.duration : undefined,
          }),
        { once: true }
      );
      video.addEventListener('error', () => done({}), { once: true });
      video.src = dataUri;
    });
  }

  /** Decide inline-video vs poster fallback based on the size cap. */
  async function inlineVideoPoster(block) {
    if (!block.posterUrl) return;
    try {
      const { dataUri, size, mime, sha256 } = await fetchImageAsDataUri(block.posterUrl);
      block.posterDataUri = dataUri;
      block.posterSize = size;
      block.posterMime = mime;
      block.posterSha256 = sha256;
    } catch (e) {
      warn('poster inline failed:', e.message);
    }
  }

  async function inlineVideoBlock(block) {
    // The MP4 is already inlined and only the poster is missing (rescue queued us for
    // that). Retry the poster alone: re-downloading the MP4 could fail and downgrade a
    // captured video to poster-only while its bytes were still sitting on the block.
    if (block.dataUri && block.videoFileCaptured !== false) {
      await inlineVideoPoster(block);
      return;
    }
    addVideoCandidatesToBlock(block, [
      videoCandidate(block.mp4Url, 'model:mp4Url'),
      videoCandidate(block.hlsUrl, 'model:hlsUrl'),
    ]);
    if (block.mp4Url) applyVideoDimensions(block, videoDimensionsFromUrl(block.mp4Url));
    block.videoDownloadAttempts = [];
    // Always try to inline the poster image so there's something to show.
    await inlineVideoPoster(block);

    const candidates = sortVideoCandidates(block.videoCandidates || []).filter(
      (candidate) => candidate.kind === 'mp4'
    );
    if (CONFIG.video.inlineEnabled && candidates.length) {
      for (const candidate of candidates) {
        try {
          const fetched = await fetchAsDataUri(candidate.url);
          const { dataUri, bytes, size, mime, sha256 } = fetched;
          validateMp4Download({ bytes, size, mime, url: candidate.url });
          if (size > CONFIG.video.inlineCapBytes) {
            throw new Error(
              `video ${humanBytes(size)} exceeds cap ${humanBytes(CONFIG.video.inlineCapBytes)}`
            );
          }
          block.mode = 'offline-video';
          block.dataUri = dataUri;
          block.size = size;
          block.mime = mime || 'video/mp4';
          block.sha256 = sha256;
          block.mp4Url = candidate.url;
          block.selectedVideoUrl = candidate.url;
          block.videoFileCaptured = true;
          block.videoDownloadAttempts.push({
            url: candidate.url,
            source: candidate.source,
            ok: true,
            status: 'embedded',
            size,
            mime: block.mime,
            sha256,
          });
          const metadata = await probeVideoMetadata(dataUri);
          applyVideoDimensions(block, metadata);
          if (Number(metadata.duration) > 0) block.duration = metadata.duration;
          return;
        } catch (e) {
          block.videoDownloadAttempts.push({
            url: candidate.url,
            source: candidate.source,
            ok: false,
            error: e.message,
          });
          warn('video inline failed:', e.message);
        }
      }
    }
    if ((block.videoCandidates || []).some((candidate) => candidate.kind === 'hls')) {
      block.hlsUrl =
        block.hlsUrl ||
        (block.videoCandidates || []).find((candidate) => candidate.kind === 'hls').url;
    }
    block.mode = block.posterDataUri
      ? 'poster-only'
      : candidates.length
        ? 'download-failed'
        : 'discovery-failed';
    block.videoFileCaptured = false;
    block.videoFailureReason = candidates.length
      ? 'video_download_failed'
      : block.hlsUrl
        ? 'hls_only'
        : 'video_url_discovery_failed';
  }

  // ===========================================================================
  // STABLE LAYER - assemble the self-contained HTML document
  // ===========================================================================

  function renderAuthorLine(author) {
    author = author || {};
    const avatarAttrs = renderAttrs({
      'data-xa-sha256': author.avatarSha256,
      'data-xa-mime': author.avatarMime,
      'data-xa-size': author.avatarSize,
    });
    const avatar = author.avatarDataUri
      ? `<img class="xa-avatar" src="${author.avatarDataUri}" alt="" aria-hidden="true" width="40" height="40" decoding="async"${
          avatarAttrs ? ` ${avatarAttrs}` : ''
        }>`
      : '';
    const name = author.name ? `<span class="xa-name">${escapeHtml(author.name)}</span>` : '';
    const handle = author.handle
      ? `<span class="xa-handle">${escapeHtml(author.handle)}</span>`
      : '';
    if (!avatar && !name && !handle) return '';
    return `<div class="xa-author">${avatar}${name}${handle}</div>`;
  }

  function renderAttrs(attrs) {
    return Object.entries(attrs)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(([key, value]) => `${key}="${escapeAttr(value)}"`)
      .join(' ');
  }

  function createRenderContext(model) {
    return {
      model,
      counter: { media: 0, images: 0 },
      totalImages: countBlocks(model.blocks, (b) => b.kind === 'image'),
      sourceUrl: model.sourceUrl || '',
      sourcePostId: statusIdFromSourceUrl(model.sourceUrl),
      sourceAuthor: model.author || {},
      quoteDepth: 0,
    };
  }

  function childRenderContext(ctx, block) {
    const sourceUrl = block.sourceUrl || ctx.sourceUrl || '';
    return {
      ...ctx,
      sourceUrl,
      sourcePostId: statusIdFromSourceUrl(sourceUrl) || ctx.sourcePostId,
      sourceAuthor: block.author || ctx.sourceAuthor,
      quoteDepth: ctx.quoteDepth + 1,
    };
  }

  function nextMediaId(ctx, type) {
    ctx.counter.media += 1;
    return `${type}-${String(ctx.counter.media).padStart(3, '0')}`;
  }

  function assignArchiveMediaIds(model) {
    let media = 0;
    const walk = (blocks) => {
      (blocks || []).forEach((b) => {
        if (b.kind === 'image' || b.kind === 'video') {
          media += 1;
          b._xaMediaId = `${b.kind}-${String(media).padStart(3, '0')}`;
        } else if (b.kind === 'quote' || b.kind === 'blockquote') {
          walk(b.blocks);
        }
      });
    };
    walk(model.blocks);
  }

  function assignArchiveImageAlts(model) {
    const ctx = createRenderContext(model);
    const walk = (blocks, currentCtx) => {
      (blocks || []).forEach((b) => {
        if (b.kind === 'image') {
          currentCtx.counter.images += 1;
          b._xaExportAlt = fallbackImageAlt(b, currentCtx, currentCtx.counter.images);
        } else if (b.kind === 'quote') {
          walk(b.blocks, childRenderContext(currentCtx, b));
        } else if (b.kind === 'blockquote') {
          walk(b.blocks, currentCtx);
        }
      });
    };
    walk(model.blocks, ctx);
  }

  function prepareArchiveModel(model) {
    assignArchiveMediaIds(model);
    assignArchiveImageAlts(model);
  }

  function mediaRecord(block, type) {
    const sourceUrl = block.sourceUrl || '';
    const sourcePostId = statusIdFromSourceUrl(sourceUrl);
    const sha256 = block.sha256 || '';
    const mime = block.mime || '';
    const size = block.size || '';
    const record = {
      id: block._xaMediaId || '',
      type,
      sourceUrl,
      sourcePostId,
      originalUrl: type === 'image' ? block.url || '' : block.mp4Url || '',
      width: Number(block.width) > 0 ? Math.round(Number(block.width)) : undefined,
      height: Number(block.height) > 0 ? Math.round(Number(block.height)) : undefined,
      mime,
      size,
      sha256,
      embedded: type === 'image' ? !!block.dataUri : !!block.dataUri,
      missing: type === 'image' ? !block.dataUri : !block.dataUri && !block.posterDataUri,
    };
    if (type === 'image') {
      record.originalAlt = String(block.alt || '');
      record.exportAlt = String(block._xaExportAlt || block.alt || '');
      record.alt = record.exportAlt;
    } else {
      const offlinePlayable = !!block.dataUri;
      const posterCaptured = !!block.posterDataUri;
      const rawMode = block.mode || '';
      const preservationMode = offlinePlayable
        ? 'offline-video'
        : rawMode === 'poster' || rawMode === 'video-inline'
          ? 'poster-only'
          : rawMode || (posterCaptured ? 'poster-only' : 'discovery-failed');
      record.mode = preservationMode;
      record.status = offlinePlayable ? 'preserved offline' : 'not preserved offline';
      record.offlinePlayable = offlinePlayable;
      record.posterUrl = block.posterUrl || '';
      record.posterCaptured = posterCaptured;
      record.sourceLinkPreserved = !!block.sourceUrl;
      record.posterMime = block.posterMime || '';
      record.posterSize = block.posterSize || '';
      record.posterSha256 = block.posterSha256 || '';
      record.durationSeconds = Number(block.duration) > 0 ? Number(block.duration) : undefined;
      record.videoFileMime = offlinePlayable ? mime : '';
      record.videoFileSize = offlinePlayable ? size : '';
      record.videoFileSha256 = offlinePlayable ? sha256 : '';
      record.failureReason = offlinePlayable
        ? ''
        : block.videoFailureReason ||
          (block.mp4Url ? 'video_download_failed' : 'video_url_discovery_failed');
      record.downloadAttempts = block.videoDownloadAttempts || [];
      record.discoveredVideoUrls = (block.videoCandidates || []).map((candidate) => ({
        url: candidate.url,
        kind: candidate.kind,
        source: candidate.source,
        bitrate: candidate.bitrate,
        posterUrl: candidate.posterUrl,
        mediaKey: candidate.mediaKey,
      }));
      record.hlsUrl = block.hlsUrl || '';
      record.unsupported = block.unsupported ? true : undefined;
      record.unsupportedType = block.unsupportedType || '';
    }
    Object.keys(record).forEach((key) => record[key] === undefined && delete record[key]);
    return record;
  }

  function missingReason(block, fallback = 'unavailable') {
    if (block && block.unsupported) return 'unsupported_media';
    if (block && block.failed) return 'download_failed';
    return fallback;
  }

  // A thread the scroll stopped in the middle of has an unknown length (#101).
  function threadMarkerLabel(b) {
    return `Post ${b.index || '?'} of ${b.totalAtLeast ? 'at least ' : ''}${b.total || '?'}`;
  }

  function missingRecord(type, attrs = {}) {
    const record = { type, ...attrs };
    Object.keys(record).forEach((key) => {
      if (record[key] === undefined || record[key] === null || record[key] === '')
        delete record[key];
    });
    return record;
  }

  function collectMediaManifest(model) {
    const media = [];
    const walk = (blocks) => {
      (blocks || []).forEach((b) => {
        if (b.kind === 'image') media.push(mediaRecord(b, 'image'));
        else if (b.kind === 'video') media.push(mediaRecord(b, 'video'));
        else if (b.kind === 'quote' || b.kind === 'blockquote') walk(b.blocks);
      });
    };
    walk(model.blocks);
    return media;
  }

  /**
   * For the "Save to library" bundle: turn captured media into standalone files. Images become
   * `media/<id>.<ext>`; videos contribute only their poster still as `media/<id>.poster.<ext>`
   * (raw video bytes are intentionally never bundled). Missing/failed media is skipped (it stays
   * listed as missing in the markdown). Preparation happens here so every caller - including a
   * share-only export - gets the same media ids and files as a local library export.
   */
  function collectBundleMediaFiles(model) {
    prepareArchiveModel(model);
    const files = [];
    const pathById = new Map();
    const add = (id, dataUri, suffix) => {
      if (!id || !dataUri) return;
      const { bytes, mime } = dataUriToBytes(dataUri);
      if (!bytes.length) return;
      const name = `media/${id}${suffix}.${mimeToExt(mime)}`;
      files.push({ name, bytes, mime });
      pathById.set(id, name);
    };
    const walk = (blocks) => {
      (blocks || []).forEach((b) => {
        if (b.kind === 'image') add(b._xaMediaId, b.dataUri, '');
        else if (b.kind === 'video') add(b._xaMediaId, b.posterDataUri, '.poster');
        else if (b.kind === 'quote' || b.kind === 'blockquote') walk(b.blocks);
      });
    };
    walk(model.blocks);
    return { files, pathById };
  }

  function duplicateMediaReport(media) {
    const byHash = new Map();
    media.forEach((item) => {
      if (!item.sha256) return;
      if (!byHash.has(item.sha256)) byHash.set(item.sha256, []);
      byHash.get(item.sha256).push(item.id);
    });
    return Array.from(byHash.entries())
      .filter(([, ids]) => ids.length > 1)
      .map(([sha256, mediaIds]) => ({ sha256, count: mediaIds.length, mediaIds }));
  }

  function isGenericImageAlt(value) {
    return /^(image|photo|picture)$/i.test(String(value || '').trim());
  }

  function fallbackImageAlt(block, ctx, imageNumber) {
    const raw = String(block.alt || '').trim();
    if (raw && !isGenericImageAlt(raw)) return raw;
    const handle = ctx.sourceAuthor && ctx.sourceAuthor.handle;
    if (ctx.quoteDepth > 0 && handle) return `Image attached to quoted X post by ${handle}`;
    if (ctx.quoteDepth > 0) return 'Image attached to quoted X post';
    const mediaId = block._xaMediaId ? `, archive media ${block._xaMediaId}` : '';
    if (ctx.model.type === 'article' && handle)
      return `Image attached to main X article by ${handle}${mediaId}`;
    if (ctx.model.type === 'article') return `Image attached to main X article${mediaId}`;
    if (handle) return `Image attached to X post by ${handle}${mediaId}`;
    if (imageNumber && !mediaId) return `Image attached to X post, image ${imageNumber}`;
    return `Image attached to X post${mediaId}`;
  }

  function mediaAttrs(block, ctx, type) {
    const sourceUrl = block.sourceUrl || ctx.sourceUrl || '';
    const width = Number(block.width) > 0 ? Math.round(Number(block.width)) : '';
    const height = Number(block.height) > 0 ? Math.round(Number(block.height)) : '';
    const sha256 = block.sha256 || (type === 'video' ? block.posterSha256 : '') || '';
    const mime = block.mime || (type === 'video' ? block.posterMime : '') || '';
    const size = block.size || (type === 'video' ? block.posterSize : '') || '';
    return renderAttrs({
      'data-xa-media-id': block._xaMediaId || nextMediaId(ctx, type),
      'data-xa-source-post-id': statusIdFromSourceUrl(sourceUrl) || ctx.sourcePostId,
      'data-xa-source-url': sourceUrl,
      'data-xa-sha256': sha256,
      'data-xa-mime': mime,
      'data-xa-size': size,
      width,
      height,
    });
  }

  function videoElementAttrs(block) {
    return renderAttrs({
      'data-xa-media-id': block._xaMediaId || '',
      'data-xa-sha256': block.sha256 || '',
      'data-xa-width': Number(block.width) > 0 ? Math.round(Number(block.width)) : '',
      'data-xa-height': Number(block.height) > 0 ? Math.round(Number(block.height)) : '',
      'data-xa-duration': Number(block.duration) > 0 ? Number(block.duration) : '',
    });
  }

  function renderImageBlock(b, ctx, { galleryItem = false } = {}) {
    const attrs = mediaAttrs(b, ctx, 'image');
    ctx.counter.images += 1;
    const imageNumber = ctx.counter.images;
    b._xaExportAlt = fallbackImageAlt(b, ctx, imageNumber);
    if (!b.dataUri) {
      const source = safeUrl(b.sourceUrl || ctx.sourceUrl || '');
      const sourceLine = source
        ? `<a href="${escapeAttr(source)}" target="_blank" rel="noopener noreferrer">Open source on X</a>`
        : '<span>Source unavailable</span>';
      return galleryItem
        ? `<div class="xa-gallery-missing xa-missing-compact" ${attrs} data-xa-missing-type="image"><span>Image unavailable</span></div>`
        : `<figure class="xa-missing" ${attrs} data-xa-missing-type="image"><strong>Image unavailable at export time</strong><span>${sourceLine}</span></figure>`;
    }
    // NB: do NOT wrap in <a href="data:..."> - Chrome blocks top-level
    // navigation to data: URLs, so clicking would open a blank tab. Instead the
    // image is click-to-zoom via the inline lightbox script in assembleHtml.
    const img = `<img class="xa-zoomable" src="${b.dataUri}" alt="${escapeAttr(
      b._xaExportAlt
    )}" loading="lazy" decoding="async" ${attrs}>`;
    if (galleryItem) return `<div class="xa-image-link">${img}</div>`;
    return `<figure class="xa-media xa-media-single">${img}</figure>`;
  }

  function renderImageGroup(images, ctx) {
    if (images.length === 1) return renderImageBlock(images[0], ctx);
    const countClass = images.length > 4 ? 'xa-gallery-many' : `xa-gallery-count-${images.length}`;
    return `<figure class="xa-media xa-gallery-wrap ${countClass}"><div class="xa-gallery">${images
      .map((image) => renderImageBlock(image, ctx, { galleryItem: true }))
      .join('')}</div></figure>`;
  }

  function renderBlocks(
    blocks,
    ctx = createRenderContext({ type: 'post', sourceUrl: '', author: {} })
  ) {
    const out = [];
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      if (block.kind === 'image') {
        const images = [block];
        while (blocks[i + 1] && blocks[i + 1].kind === 'image') {
          images.push(blocks[i + 1]);
          i++;
        }
        out.push(renderImageGroup(images, ctx));
      } else {
        out.push(renderBlock(block, ctx));
      }
    }
    return out.join('\n');
  }

  function renderBlock(b, ctx = createRenderContext({ type: 'post', sourceUrl: '', author: {} })) {
    switch (b.kind) {
      case 'heading':
        return `<h${b.level}>${escapeHtml(b.text)}</h${b.level}>`;
      case 'paragraph': {
        const visibleText = textFromHtml(b.html);
        if (articleDividerText(visibleText)) return '<hr class="xa-divider">';
        const heading = articleHeadingBlock(visibleText);
        if (heading) return `<h${heading.level}>${escapeHtml(heading.text)}</h${heading.level}>`;
        return `<p>${b.html}</p>`;
      }
      case 'divider':
        return '<hr class="xa-divider">';
      case 'thread-marker': {
        const source = safeUrl(b.sourceUrl || '');
        const label = threadMarkerLabel(b);
        const published = safeIsoTime(b.publishedAt)
          ? `<time datetime="${escapeAttr(safeIsoTime(b.publishedAt))}">${escapeHtml(
              readableUtcTime(b.publishedAt)
            )}</time>`
          : '';
        return `<div class="xa-thread-marker"><strong>${escapeHtml(label)}</strong>${
          source
            ? `<a href="${escapeAttr(source)}" target="_blank" rel="noopener noreferrer">Open on X</a>`
            : ''
        }${published}</div>`;
      }
      case 'link-card': {
        const cardUrl = safeUrl(b.url);
        if (!cardUrl) return '';
        const domain = b.domain || urlHostname(cardUrl);
        const title = b.title && b.title !== domain ? b.title : '';
        // Thumbnail is decorative: rendered only when its bytes actually landed,
        // silently absent otherwise (never a placeholder, never a blocker).
        const thumb = b.imageDataUri
          ? `<img class="xa-card-img" src="${b.imageDataUri}" alt="" aria-hidden="true" loading="lazy" decoding="async">`
          : '';
        return `<a class="xa-card-link" href="${escapeAttr(cardUrl)}" target="_blank" rel="noopener noreferrer">${thumb}<span class="xa-card-title">${escapeHtml(
          title || domain || cardUrl
        )}</span><span class="xa-card-domain">${escapeHtml(domain || cardUrl)} &rarr;</span></a>`;
      }
      case 'poll': {
        const choices = (b.choices || [])
          .map((choice) => {
            const observed = [choice.percentage, choice.votes && `${choice.votes} votes`]
              .filter(Boolean)
              .join(' / ');
            return `<li><span>${escapeHtml(choice.label)}</span>${
              observed ? `<strong>${escapeHtml(observed)}</strong>` : '<em>Result unavailable</em>'
            }</li>`;
          })
          .join('');
        return `<section class="xa-poll" aria-label="Poll" ${renderAttrs({
          'data-xa-source-post-id': b.sourcePostId,
          'data-xa-source-url': b.sourceUrl,
          'data-xa-results-unavailable': b.resultsUnavailable ? 'true' : 'false',
        })}>${b.question ? `<h3>${escapeHtml(b.question)}</h3>` : ''}<ol>${choices}</ol><p>${[
          b.totalVotes && `${b.totalVotes} total votes`,
          b.status,
          b.resultsUnavailable && 'Results were unavailable at capture time',
        ]
          .filter(Boolean)
          .map(escapeHtml)
          .join(' / ')}</p></section>`;
      }
      case 'truncation-notice':
        return `<p class="xa-truncated" data-xa-truncated="1">&#9888; Long-form post &mdash; only the preview above was available at export; X did not expose the full text.${
          safeUrl(b.sourceUrl)
            ? ` <a href="${escapeHtml(safeUrl(b.sourceUrl))}" target="_blank" rel="noopener noreferrer">Read the full post on X &rarr;</a>`
            : ''
        }</p>`;
      case 'note-recovered':
        return `<p class="xa-note-recovered" data-xa-note-recovered="1">&#10003; Long-form post &mdash; the full text above was recovered from data X delivered to this browser while the page was open.</p>`;
      case 'quote-chain-note': {
        const href = safeUrl(b.nextId ? `https://x.com/i/status/${b.nextId}` : b.sourceUrl);
        return `<p class="xa-truncated xa-quote-chain-note" ${renderAttrs({
          'data-xa-quote-chain': b.reason,
          'data-xa-source-post-id': b.statusId,
        })}>&#9888; ${escapeHtml(quoteChainNoteText(b))}${
          href
            ? ` <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">Continue on X &rarr;</a>`
            : ''
        }</p>`;
      }
      case 'quote-tombstone': {
        if (b.chainEnd) {
          return `<p class="xa-truncated xa-quote-chain-end" data-xa-missing-type="quoted-post-tombstone">${escapeHtml(
            b.notice || ''
          )}</p>`;
        }
        if (b.replyContext && b.fetchFailed) {
          return `<article class="xa-missing xa-quote-missing" ${renderAttrs({
            'data-xa-missing-type': 'reply-context-unfetched',
            'data-xa-reply-context': '1',
          })}><strong>Earlier post not fetched</strong><span>${escapeHtml(
            b.notice || ''
          )}</span><span>X did not answer when this was saved. The post may still exist; open the reply on X to read the conversation.</span></article>`;
        }
        const label = b.replyContext
          ? 'Replied-to post unavailable on X'
          : 'Quoted post unavailable on X';
        const detail = b.replyContext
          ? escapeHtml(b.notice || 'The post being replied to is no longer available on X.')
          : `X showed: &ldquo;${escapeHtml(b.notice || 'This Post is unavailable.')}&rdquo;`;
        return `<article class="xa-missing xa-quote-missing" ${renderAttrs({
          'data-xa-missing-type': 'quoted-post-tombstone',
          'data-xa-reply-context': b.replyContext ? '1' : '',
        })}><strong>${label}</strong><span>${detail}</span><span>The post was already gone on X at capture time (deleted, suspended, or restricted account) &mdash; there was nothing to capture.</span></article>`;
      }
      case 'reply-context-note': {
        const href = safeUrl(b.statusId ? `https://x.com/i/status/${b.statusId}` : '');
        return `<p class="xa-truncated xa-reply-context-note"${
          b.replyContext === false ? '' : ' data-xa-reply-context="1"'
        }>${escapeHtml(replyContextNoteText(b))}${
          href
            ? ` <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${
                b.reason ? 'Open on X' : 'Continue on X'
              } &rarr;</a>`
            : ''
        }</p>`;
      }
      case 'code':
        return `<pre class="xa-code"><code>${escapeHtml(b.text)}</code></pre>`;
      case 'blockquote':
        return `<blockquote class="xa-prose-quote xa-blockquote">${
          b.blocks ? renderBlocks(b.blocks, ctx) : ''
        }</blockquote>`;
      case 'list': {
        const items = b.items.map((i) => `<li>${i}</li>`).join('');
        if (!b.ordered) return `<ul>${items}</ul>`;
        // If the author already numbered the items (kept as text, e.g. a list X split around an
        // embedded post), suppress the <ol> marker so we don't render "1." on top of their "2.".
        const selfNumbered = b.items.length > 0 && itemHasLeadingOrdinal(b.items[0]);
        return selfNumbered
          ? `<ol style="list-style:none;padding-inline-start:0">${items}</ol>`
          : `<ol>${items}</ol>`;
      }
      case 'image':
        return renderImageBlock(b, ctx);
      case 'video': {
        const duration = formatDuration(b.duration);
        const durationText = duration ? ` &middot; ${duration}` : '';
        const videoCaption = `Embedded video${durationText} &middot; preserved offline`;
        const fallbackCaption = `Embedded video${durationText} &middot; video file not preserved offline; poster/source link fallback`;
        if ((b.mode === 'offline-video' || b.mode === 'inline') && b.dataUri) {
          const poster = b.posterDataUri ? ` poster="${b.posterDataUri}"` : '';
          return `<figure class="xa-video" ${mediaAttrs(b, ctx, 'video')}><video controls playsinline preload="metadata" ${videoElementAttrs(b)}${poster}><source src="${b.dataUri}" type="${escapeAttr(b.mime || 'video/mp4')}"></video><figcaption>${videoCaption}</figcaption></figure>`;
        }
        return `<figure class="xa-video-fallback" ${mediaAttrs(
          b,
          ctx,
          'video'
        )} data-xa-missing-type="${b.posterDataUri ? 'video-inline' : 'video'}">${
          b.posterDataUri
            ? `<img src="${b.posterDataUri}" alt="" aria-hidden="true" loading="lazy" decoding="async">`
            : '<div class="xa-missing xa-missing-compact" data-xa-missing-type="video"><strong>Video unavailable</strong><span>This video was unavailable at export time.</span></div>'
        }${
          safeUrl(b.sourceUrl)
            ? `<a class="xa-watch" href="${escapeHtml(safeUrl(b.sourceUrl))}" target="_blank" rel="noopener noreferrer">&#9654; Watch video on X</a>`
            : ''
        }<figcaption>${fallbackCaption}</figcaption></figure>`;
      }
      case 'quote': {
        const qctx = childRenderContext(ctx, b);
        const sourcePostId = statusIdFromSourceUrl(b.sourceUrl);
        const quoteSourceHref = safeUrl(b.sourceUrl);
        const authorHref = authorProfileUrl(b.author && b.author.handle);
        // A quoted post always deserves a working link. Prefer the exact permalink; fall
        // back to the author's profile so the reader never sees a dead-end card.
        const quoteLinkHref = quoteSourceHref || authorHref;
        const quoteLinkLabel = quoteSourceHref
          ? 'View on X &nearr;'
          : b.author && b.author.handle
            ? `View ${escapeHtml(b.author.handle)} on X &nearr;`
            : '';
        if (!b.blocks || !b.blocks.length) {
          return `<article class="xa-missing xa-quote-missing" ${renderAttrs({
            'data-xa-missing-type': 'quoted-post',
            'data-xa-source-post-id': sourcePostId,
            'data-xa-source-url': b.sourceUrl,
          })}><strong>Quoted post unavailable</strong><span>This quoted post was private, deleted, or failed to load at export time.</span>${
            quoteLinkHref
              ? `<a href="${escapeHtml(quoteLinkHref)}" target="_blank" rel="noopener noreferrer">${
                  quoteSourceHref ? 'Open source on X' : 'Open author on X'
                }</a>`
              : ''
          }</article>`;
        }
        const className =
          (qctx.quoteDepth > 1
            ? 'xa-tweet-card xa-nested-tweet-card xa-quote'
            : 'xa-tweet-card xa-quote') + (b.replyContext ? ' xa-reply-context' : '');
        // Reply context reads top-down: label the card so the reader knows the
        // exported post ANSWERS this one (not the usual embedded-quote relation).
        // Only the direct parent is "In reply to"; older ancestors read as the thread above it.
        const replyLabel = b.replyContext
          ? `<p class="xa-reply-label">${
              b.replyDepth > 1 ? 'Earlier in the conversation' : 'In reply to'
            }</p>`
          : '';
        // The permalink and time sit under the author, above anything this post quotes
        // (#89). In a footer they rendered after the nested cards, so a chain ended in a
        // stack of "View on X" links that only indentation told apart.
        const quoteTime = safeIsoTime(b.publishedAt);
        const meta = [
          quoteLinkHref
            ? `<a class="xa-quote-link" href="${escapeHtml(quoteLinkHref)}" target="_blank" rel="noopener">${quoteLinkLabel}</a>`
            : '',
          quoteTime
            ? `<time class="xa-quote-time" datetime="${escapeAttr(quoteTime)}">${escapeHtml(
                readableUtcTime(b.publishedAt)
              )}</time>`
            : '',
        ].filter(Boolean);
        // The long-form notice describes this post's text, so it goes before a nested quote.
        const nestedAt = (b.blocks || []).findIndex(
          (child) => child.kind === 'quote' || child.kind === 'quote-tombstone'
        );
        const ownBlocks = nestedAt < 0 ? b.blocks || [] : b.blocks.slice(0, nestedAt);
        const nestedBlocks = nestedAt < 0 ? [] : b.blocks.slice(nestedAt);
        return `${replyLabel}<article class="${className}" ${renderAttrs({
          'data-xa-post-id': sourcePostId,
          'data-xa-source-url': b.sourceUrl,
          'data-xa-source-fallback': quoteSourceHref ? '' : authorHref ? 'author-profile' : '',
          'data-xa-published-at': quoteTime,
          'data-xa-reply-context': b.replyContext ? '1' : '',
        })}>${renderAuthorLine(b.author)}${
          meta.length
            ? `<p class="xa-quote-meta">${meta.join('<span aria-hidden="true">&middot;</span>')}</p>`
            : ''
        }<div class="xa-quote-body">${renderBlocks(ownBlocks, qctx)}${
          b.truncated
            ? `<p class="xa-truncated" data-xa-truncated="1">&#9888; Long-form post &mdash; only the preview above was available at export; X did not expose the full text.${
                quoteLinkHref
                  ? ` <a href="${escapeHtml(quoteLinkHref)}" target="_blank" rel="noopener noreferrer">${
                      quoteSourceHref ? 'Read the full post on X &rarr;' : 'Open author on X &rarr;'
                    }</a>`
                  : ''
              }</p>`
            : b.noteRecovered
              ? `<p class="xa-note-recovered" data-xa-note-recovered="1">&#10003; Long-form post &mdash; full text recovered from data X delivered to this browser.</p>`
              : ''
        }${renderBlocks(nestedBlocks, qctx)}</div></article>`;
      }
      default:
        return '';
    }
  }

  function hrefsFromHtml(html) {
    const hrefs = [];
    String(html || '').replace(/\shref="([^"]+)"/g, (match, href) => {
      hrefs.push(decodeAttributeEntities(href));
      return match;
    });
    return hrefs;
  }

  function archiveStats(model, media = collectMediaManifest(model)) {
    const duplicateMedia = duplicateMediaReport(media);
    const stats = {
      mainTextCaptured: false,
      headings: 0,
      paragraphs: 0,
      lists: 0,
      polls: 0,
      pollBlocks: [],
      recoveredNotes: 0,
      quoteCards: 0,
      quoteTombstones: 0,
      // Posts above a reply (#92) are context for it, not posts it embeds (#97).
      replyContextCards: 0,
      replyContextTombstones: 0,
      // Media, polls and embedded posts that belong to the exported post itself. A
      // caption-less photo or quote post has no main text to miss; a reply-context
      // card does not make a reply's missing text caption-less.
      ownContent: 0,
      quoteChainsUnfollowed: 0,
      unreadCards: 0,
      renderedTweetCards: 0,
      images: 0,
      videos: 0,
      videosPreservedOffline: 0,
      videoPostersCaptured: 0,
      videoSourceLinksPreserved: 0,
      incompleteMedia: 0,
      missingMedia: 0,
      media,
      hashedMedia: media.filter((item) => !!item.sha256).length,
      duplicateMedia,
      sourceLinks: new Set(model.sourceUrl ? [model.sourceUrl] : []),
      mediaUrls: new Map(),
      warnings: [],
      // Subset of warnings that describe the capture rather than a gap in it. They stay in
      // `warnings` (the manifest contract) and the .llm.md lists them separately.
      notes: [],
      missing: [],
      incomplete: [],
    };
    const addNote = (note) => {
      stats.warnings.push(note);
      stats.notes.push(note);
    };
    const addMissing = (record, warning) => {
      stats.missing.push(missingRecord(record.type, record));
      if (warning) stats.warnings.push(warning);
    };
    const markMediaUrl = (url) => {
      if (!url) return;
      stats.mediaUrls.set(url, (stats.mediaUrls.get(url) || 0) + 1);
    };
    // Main text is judged at depth 0 only: a quote card or reply-context card always
    // carries a paragraph, and counting it hid a main post whose own text was lost (#97).
    const walk = (blocks, depth = 0, inContext = false) => {
      (blocks || []).forEach((b) => {
        if (!inContext && ['image', 'video', 'poll'].includes(b.kind)) stats.ownContent += 1;
        if (b.kind === 'heading') {
          stats.headings += 1;
          if (depth === 0)
            stats.mainTextCaptured = stats.mainTextCaptured || !!String(b.text || '').trim();
        } else if (b.kind === 'thread-marker') {
          if (b.sourceUrl) stats.sourceLinks.add(b.sourceUrl);
        } else if (b.kind === 'paragraph') {
          stats.paragraphs += 1;
          if (depth === 0)
            stats.mainTextCaptured = stats.mainTextCaptured || !!textFromHtml(b.html);
          hrefsFromHtml(b.html).forEach((href) => stats.sourceLinks.add(href));
        } else if (b.kind === 'list') {
          stats.lists += 1;
          if (depth === 0)
            stats.mainTextCaptured =
              stats.mainTextCaptured || (b.items || []).some((item) => !!textFromHtml(item));
          (b.items || []).forEach((item) =>
            hrefsFromHtml(item).forEach((href) => stats.sourceLinks.add(href))
          );
        } else if (b.kind === 'poll') {
          stats.polls += 1;
          stats.pollBlocks.push({
            question: b.question || '',
            choices: (b.choices || []).map((choice) => ({ ...choice })),
            ...(b.totalVotes ? { totalVotes: b.totalVotes } : {}),
            ...(b.status ? { status: b.status } : {}),
            sourcePostId: b.sourcePostId || statusIdFromSourceUrl(b.sourceUrl),
            sourceUrl: b.sourceUrl || '',
            resultsUnavailable: b.resultsUnavailable === true,
          });
          if (b.sourceUrl) stats.sourceLinks.add(b.sourceUrl);
        } else if (b.kind === 'note-recovered') {
          stats.recoveredNotes += 1;
        } else if (b.kind === 'quote-tombstone' && b.fetchFailed) {
          // X did not answer, so nothing here may count the post as gone (#25).
          addNote(b.notice || 'A post in the conversation above could not be fetched.');
        } else if (b.kind === 'quote-tombstone') {
          // Informational, never missing/incomplete: the quoted post was gone on
          // X itself, so "complete" stays true - but the reader is told why.
          if (b.replyContext) stats.replyContextTombstones += 1;
          else stats.quoteTombstones += 1;
          addNote(
            b.replyContext
              ? b.replyDepth > 1
                ? `${b.notice} Nothing further up was capturable.`
                : 'The post this reply answers was already unavailable on X at capture time. Nothing was capturable.'
              : b.chainEnd
                ? `${b.notice} Nothing further was capturable.`
                : `A quoted post was already unavailable on X at capture time (${
                    b.notice || 'This Post is unavailable.'
                  }). Nothing was capturable.`
          );
        } else if (b.kind === 'reply-context-note' && b.reason === 'card' && !inContext) {
          stats.unreadCards += 1;
          stats.warnings.push(replyContextNoteText(b));
        } else if (b.kind === 'reply-context-note') {
          // Context the exported post does not hold: informational, never a gap.
          addNote(replyContextNoteText(b));
        } else if (b.kind === 'quote-chain-note' && inContext) {
          // Inside the conversation above a reply: context, not the exported post (#98).
          addNote(quoteChainNoteText(b));
        } else if (b.kind === 'quote-chain-note') {
          // A real gap: posts deeper in the chain exist (or may exist) and are not here.
          stats.quoteChainsUnfollowed += 1;
          stats.warnings.push(quoteChainNoteText(b));
          stats.incomplete.push(
            missingRecord('quote-chain', {
              sourcePostId: b.statusId || statusIdFromSourceUrl(b.sourceUrl) || undefined,
              sourceUrl: b.sourceUrl || undefined,
              reason: b.reason === 'cap' ? 'depth_limit' : 'fetch_failed',
            })
          );
        } else if (b.kind === 'image') {
          stats.images += 1;
          markMediaUrl(b.url);
          if (!b.dataUri) {
            addMissing(
              {
                type: 'image',
                mediaId: b._xaMediaId,
                sourcePostId: statusIdFromSourceUrl(b.sourceUrl) || undefined,
                sourceUrl: b.sourceUrl || undefined,
                originalUrl: b.url || undefined,
                reason: missingReason(b, 'download_failed'),
              },
              `Image ${b._xaMediaId || ''} was unavailable at export time.`.trim()
            );
          }
          if (b.sourceUrl) stats.sourceLinks.add(b.sourceUrl);
        } else if (b.kind === 'video') {
          stats.videos += 1;
          if (b.dataUri) stats.videosPreservedOffline += 1;
          if (b.posterDataUri) stats.videoPostersCaptured += 1;
          if (b.sourceUrl) stats.videoSourceLinksPreserved += 1;
          markMediaUrl(b.mp4Url || b.posterUrl || b.sourceUrl);
          if (!b.dataUri) {
            stats.incomplete.push(
              missingRecord('video', {
                mediaId: b._xaMediaId,
                sourcePostId: statusIdFromSourceUrl(b.sourceUrl) || undefined,
                sourceUrl: b.sourceUrl || undefined,
                originalUrl: b.mp4Url || b.hlsUrl || undefined,
                reason: b.videoFailureReason || 'video_file_not_captured',
                mode:
                  b.mode === 'poster' || b.mode === 'video-inline'
                    ? 'poster-only'
                    : b.mode || (b.posterDataUri ? 'poster-only' : 'discovery-failed'),
                posterCaptured: !!b.posterDataUri,
                sourceLinkPreserved: !!b.sourceUrl,
              })
            );
            // Poster + source link is an accepted outcome, not a gap (captureGaps), so it
            // is a note; only a video with no poster is a warning.
            (b.posterDataUri ? addNote : (warning) => stats.warnings.push(warning))(
              `Video ${b._xaMediaId || ''} was detected, but the video file was not preserved offline. ${
                b.posterDataUri ? 'Only the poster' : 'No poster'
              } and ${b.sourceUrl ? 'source link were' : 'no source link was'} preserved.`.trim()
            );
          }
          if (!b.dataUri && !b.posterDataUri) {
            addMissing(
              {
                type: 'video',
                mediaId: b._xaMediaId,
                sourcePostId: statusIdFromSourceUrl(b.sourceUrl) || undefined,
                sourceUrl: b.sourceUrl || undefined,
                originalUrl: b.mp4Url || b.posterUrl || undefined,
                reason: missingReason(b, b.unsupported ? 'unsupported_media' : 'download_failed'),
              },
              `Video ${b._xaMediaId || ''} was unavailable at export time.`.trim()
            );
          } else if (b.posterUrl && !b.posterDataUri) {
            addMissing(
              {
                type: 'video-poster',
                mediaId: b._xaMediaId,
                sourcePostId: statusIdFromSourceUrl(b.sourceUrl) || undefined,
                sourceUrl: b.sourceUrl || undefined,
                originalUrl: b.posterUrl,
                reason: 'download_failed',
              },
              `Video poster for ${b._xaMediaId || 'a video'} was unavailable at export time.`
            );
          }
          if (b.sourceUrl) stats.sourceLinks.add(b.sourceUrl);
        } else if (b.kind === 'quote') {
          if (b.replyContext) stats.replyContextCards += 1;
          else {
            stats.quoteCards += 1;
            if (!inContext) stats.ownContent += 1;
          }
          stats.renderedTweetCards += 1;
          if (b.noteRecovered) stats.recoveredNotes += 1;
          if (b.sourceUrl) stats.sourceLinks.add(b.sourceUrl);
          else if (b.blocks && b.blocks.length) {
            const profileHref = authorProfileUrl(b.author && b.author.handle);
            stats.warnings.push(
              profileHref
                ? `An embedded post was captured without a canonical source URL; the author profile (${profileHref}) is linked instead.`
                : 'An embedded post was captured, but X did not expose its canonical source URL.'
            );
          }
          if (!b.blocks || !b.blocks.length) {
            const postId = statusIdFromSourceUrl(b.sourceUrl);
            addMissing(
              {
                type: 'quoted-post',
                sourcePostId: postId || undefined,
                sourceUrl: b.sourceUrl || undefined,
                reason: 'private_or_deleted',
              },
              `Quoted post ${postId || b.sourceUrl || ''} was unavailable at export time.`.trim()
            );
          }
          walk(b.blocks, depth + 1, inContext || !!b.replyContext);
        } else if (b.kind === 'blockquote') {
          walk(b.blocks, depth, inContext);
        } else if (b.kind === 'link-card') {
          if (b.url) stats.sourceLinks.add(b.url);
        }
      });
    };
    walk(model.blocks);
    // Text gaps captureGaps counts are listed too, so the Status line's "Details are under
    // Missing / Incomplete Content" points at something, and the manifest warns (#97).
    (model.blocks || [])
      .filter((b) => b.kind === 'truncation-notice')
      .forEach((b) => {
        const postId = statusIdFromSourceUrl(b.sourceUrl || model.sourceUrl);
        stats.incomplete.push(
          missingRecord('post-text', {
            sourcePostId: postId || undefined,
            sourceUrl: b.sourceUrl || model.sourceUrl || undefined,
            reason: 'long_form_preview_only',
          })
        );
        stats.warnings.push(
          `${postId ? `Post ${postId}` : 'The exported post'} is a long-form post; only its preview text was available at export (full text not included).`
        );
      });
    const cutShort = model.thread && model.thread.cutShort;
    if (cutShort) {
      stats.incomplete.push(
        missingRecord('thread', {
          sourcePostId: cutShort.lastPostId || undefined,
          reason: cutShort.reason === 'steps' ? 'scroll_step_limit' : 'scroll_time_limit',
        })
      );
      stats.warnings.push(threadCutShortText(cutShort));
    }
    allLlmQuotes(model.blocks)
      .filter(
        (quote) => quote.truncated || (!quote.noteRecovered && isPossiblyTruncatedPost(quote))
      )
      .forEach((quote) =>
        stats.incomplete.push(
          missingRecord('quoted-post-text', {
            sourcePostId: statusIdFromSourceUrl(quote.sourceUrl) || undefined,
            sourceUrl: quote.sourceUrl || undefined,
            reason: quote.truncated ? 'long_form_preview_only' : 'possibly_truncated_preview',
          })
        )
      );
    llmTruncationWarnings(model).forEach((warning) => stats.warnings.push(warning));
    if (
      !(
        model.author &&
        (String(model.author.name || '').trim() ||
          String(model.author.handle || '').trim() ||
          model.author.avatarUrl ||
          model.author.avatarDataUri)
      )
    ) {
      stats.warnings.push('Main author metadata was not found.');
    }
    if (model.author && model.author.avatarFailed) {
      addMissing(
        {
          type: 'avatar',
          sourceUrl: model.author.avatarUrl || undefined,
          reason: 'download_failed',
        },
        undefined
      );
      // Not a gap (captureGaps): the post reads the same without it.
      addNote('Main author avatar was unavailable at export time.');
    }
    if (!stats.mainTextCaptured) stats.warnings.push('No main text content was captured.');
    // Media counters count media: a quoted post is not media, and text gaps share the
    // incomplete list only so the reader finds them in one place.
    stats.missingMedia = stats.missing.filter((record) => record.type !== 'quoted-post').length;
    stats.incompleteMedia = stats.incomplete.filter((record) => record.type === 'video').length;
    const unavailable = stats.missing.filter((record) => record.type !== 'avatar').length;
    if (unavailable) stats.warnings.push(`${unavailable} item(s) were unavailable at export time.`);
    (model.syndicationUnchecked || []).forEach((item) => addNote(syndicationUncheckedText(item)));
    if (media.some((item) => item.embedded && !item.sha256))
      addNote('Some embedded media could not be content-hashed in this browser.');
    if (duplicateMedia.length)
      addNote(`${duplicateMedia.length} duplicate media hash group(s) were detected.`);
    // The .md lists these and the HTML and manifest count them: one list, so the three
    // never disagree (#104).
    const sourceLinkUrls = Array.from(stats.sourceLinks).filter(
      (url) => url && !String(url).startsWith('data:')
    );
    return {
      ...stats,
      sourceLinks: sourceLinkUrls.length,
      sourceLinkUrls,
    };
  }

  /**
   * "Ship-blocker" gate for strict export mode. Walks the FULLY-recovered model and
   * returns a structured report of anything the export would silently render as a
   * dead-end (a "Source URL unavailable" card, a "Media unavailable" placeholder, or
   * a quoted post whose content couldn't be fetched). Pure - no DOM, no side effects.
   *
   * Verdict logic:
   *   - 'clean'      : nothing to warn the user about; ship without prompting.
   *   - 'incomplete' : one or more ship-blockers; strict mode should confirm.
   *
   * What is a ship-blocker (visible dead-end for the reader):
   *   - Quote card without a resolvable /status/ permalink (all recovery layers failed)
   *   - Quote card whose content couldn't be captured (private / deleted / fetch failed)
   *   - Image that was DETECTED but couldn't be inlined (renders as "Image unavailable")
   *   - Video with neither MP4 bytes nor a poster still (renders as "Video unavailable")
   *
   * Deliberately NOT ship-blockers (documented best-effort per AGENTS.md):
   *   - HLS-only videos with a poster (unsupported_media - can't fix without HLS reassembly)
   *   - Long-form posts that stayed truncated (X did not deliver the full text to the browser)
   *   - Quotes whose author-profile fallback link is in use (still a working link)
   */
  function assessExportCompleteness(model) {
    const blockers = [];
    // Kept off the blocker objects so post text never reaches the diagnostic bundle.
    const dedupeText = new WeakMap();
    const walk = (blocks) => {
      (blocks || []).forEach((b) => {
        if (b.kind === 'quote') {
          const hasBlocks = b.blocks && b.blocks.length > 0;
          const hasCanonicalUrl = !!statusIdFromUrl(b.sourceUrl);
          if (!hasBlocks) {
            blockers.push({
              kind: 'quote-content-missing',
              handle: (b.author && b.author.handle) || '',
              sourceUrl: b.sourceUrl || '',
              summary: `Embedded post ${
                (b.author && b.author.handle) || 'from an unknown author'
              } could not be captured (private, deleted, or fetch failed).`,
            });
          } else if (!hasCanonicalUrl) {
            const blocker = {
              kind: 'quote-permalink-missing',
              handle: (b.author && b.author.handle) || '',
              summary: `Embedded post ${
                (b.author && b.author.handle) || 'from an unknown author'
              } has no canonical permalink; only the author profile link is available.`,
            };
            dedupeText.set(blocker, b.blocks.map(blockTextForLanguage).join(' ').trim());
            blockers.push(blocker);
          }
          walk(b.blocks);
        } else if (b.kind === 'blockquote') {
          walk(b.blocks);
        } else if (b.kind === 'image') {
          const isDetected = !!(b.url || b.dataUri);
          if (isDetected && !b.dataUri) {
            blockers.push({
              kind: 'image-fetch-failed',
              mediaId: b._xaMediaId || '',
              url: b.url || '',
              sourceUrl: b.sourceUrl || '',
              summary: `Image ${b._xaMediaId || b.url || ''} was detected but its bytes couldn't be fetched.`,
            });
          }
        } else if (b.kind === 'video') {
          // Nothing at all captured (no MP4, no poster) is a hard failure regardless of
          // whether the format was unsupported - the reader sees a "Video unavailable" card.
          if (!b.dataUri && !b.posterDataUri) {
            blockers.push({
              kind: 'video-nothing-captured',
              mediaId: b._xaMediaId || '',
              sourceUrl: b.sourceUrl || '',
              unsupported: !!b.unsupported,
              summary:
                `Video ${b._xaMediaId || ''} has neither video bytes nor a poster still captured.`.trim(),
            });
          }
        }
      });
    };
    walk(model.blocks);
    // Deduplicate by (kind + key identifiers) to avoid a wall of duplicate rows when the
    // same quote or media appears in multiple thread posts. Keeps counts honest.
    const seen = new Set();
    const deduped = [];
    blockers.forEach((b) => {
      // `textKey` keeps two different permalink-less quotes by one author apart; the same
      // quote repeated across thread posts still collapses to one row.
      const key = `${b.kind}|${b.handle || ''}|${b.mediaId || ''}|${b.sourceUrl || ''}|${b.url || ''}|${dedupeText.get(b) || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      deduped.push(b);
    });
    const counts = {
      quotePermalinkMissing: deduped.filter((b) => b.kind === 'quote-permalink-missing').length,
      quoteContentMissing: deduped.filter((b) => b.kind === 'quote-content-missing').length,
      imageFetchFailed: deduped.filter((b) => b.kind === 'image-fetch-failed').length,
      videoNothingCaptured: deduped.filter((b) => b.kind === 'video-nothing-captured').length,
    };
    return {
      verdict: deduped.length ? 'incomplete' : 'clean',
      blockers: deduped,
      counts,
    };
  }

  /**
   * Compact, paste-able diagnostic bundle for when strict mode blocks an export.
   * Contains the metadata needed to reproduce (URL, version, capture diagnostics,
   * verdict, and a lightweight model skeleton) but NEVER media bytes - so it fits
   * in a chat message. The skeleton preserves block kinds and identifying fields
   * but strips `dataUri`, `posterDataUri`, and the debug JSON.
   */
  function buildDiagnosticBundle(model, assessment, extra = {}) {
    const stripBytes = (obj) => {
      if (!obj || typeof obj !== 'object') return obj;
      if (Array.isArray(obj)) return obj.map(stripBytes);
      const out = {};
      for (const key of Object.keys(obj)) {
        if (key === 'dataUri' || key === 'posterDataUri' || key === 'avatarDataUri') {
          out[key] = obj[key] ? `[stripped: ${String(obj[key]).length} bytes]` : '';
          continue;
        }
        if (key === '_debug') continue;
        out[key] = stripBytes(obj[key]);
      }
      return out;
    };
    const bundle = {
      generator: `${APP} v${VERSION}`,
      capturedAt: new Date().toISOString(),
      pageUrl:
        (typeof location !== 'undefined' && location && location.href) || model.sourceUrl || '',
      modelSourceUrl: model.sourceUrl || '',
      modelType: model.type || '',
      isThread: !!model.thread,
      threadPosts:
        model.thread && Number.isFinite(model.thread.capturedPosts)
          ? model.thread.capturedPosts
          : undefined,
      verdict: assessment.verdict,
      counts: assessment.counts,
      blockers: assessment.blockers,
      networkCapture:
        typeof networkCaptureDiagnostics === 'object'
          ? {
              mode: networkCaptureDiagnostics.mode,
              installed: networkCaptureDiagnostics.installed,
              responsesSeen: networkCaptureDiagnostics.responsesSeen,
              interestingResponses: networkCaptureDiagnostics.interestingResponses,
              noteTweets: networkCaptureDiagnostics.noteTweets,
              quotedRefs: networkCaptureDiagnostics.quotedRefs,
              truncatedResponses: networkCaptureDiagnostics.truncatedResponses,
              lastTruncatedUrl: networkCaptureDiagnostics.lastTruncatedUrl,
              errors: (networkCaptureDiagnostics.errors || []).slice(-3),
            }
          : undefined,
      modelSkeleton: stripBytes({
        title: model.title,
        heading: model.heading,
        author: model.author,
        publishedAt: model.publishedAt,
        thread: model.thread,
        blocks: model.blocks,
      }),
      ...extra,
    };
    return JSON.stringify(bundle, null, 2);
  }

  /** Quotes the strict gate flagged as dead BUT that still carry a canonical
   *  permalink - the one case a syndication re-fetch can actually fix. */
  function collectRepairableQuotes(blocks, out = []) {
    for (const b of blocks || []) {
      if (b.kind === 'quote') {
        if ((!b.blocks || !b.blocks.length) && statusIdFromUrl(b.sourceUrl)) out.push(b);
        collectRepairableQuotes(b.blocks, out);
      } else if (b.kind === 'blockquote') {
        collectRepairableQuotes(b.blocks, out);
      }
    }
    return out;
  }

  /**
   * One automatic repair round that runs BEFORE the strict-mode gate surfaces
   * anything to the user. Nearly every blocker the gate detects is transient
   * (rate limit, dropped connection, capture that arrived late), so each is
   * retried through the layer that owns it after a short pause:
   *   - quote permalinks: re-check the passive GraphQL capture (free - new refs
   *     may have arrived while media was downloading),
   *   - dead quote cards with a permalink: re-fetch from syndication and rebuild,
   *   - failed media (plus any media a quote rebuild just added): one more
   *     rescue pass.
   * Returns a fresh assessment; the modal only appears if this still comes back
   * incomplete.
   */
  async function repairExportBlockers(
    model,
    assessment,
    onProgress,
    {
      fetchTweet = fetchTweetSyndication,
      rescue = rescueMissingMedia,
      pauseMs = CONFIG.repairPauseMs,
    } = {}
  ) {
    if (!assessment || assessment.verdict === 'clean') return assessment;
    if (pauseMs) await sleep(pauseMs);
    resetPostFrames();
    recoverMissingQuoteSourcesFromCapture(model);
    // Permalink-missing quotes: retry the pool-based syndication matcher too -
    // the main pass may have lost it to a transient fetch failure.
    if (directQuotes(model.blocks).some((q) => !statusIdFromUrl(q.sourceUrl))) {
      await recoverMissingQuoteSourcesViaSyndication(model, null, fetchTweet);
    }
    for (const quote of collectRepairableQuotes(model.blocks)) {
      const id = statusIdFromUrl(quote.sourceUrl);
      try {
        const data = await lookupTweet(id, fetchTweet, capturedPostSettled);
        if (data && data.user && (data.__typename === 'Tweet' || data.text != null)) {
          const fresh = mergeQuoteAfterSyndication(quote, syndicationToQuoteBlock(data));
          quote.author = fresh.author;
          quote.blocks = fresh.blocks;
          // Keep the permalink we already verified unless the rebuild produced
          // an equally canonical one (payloads missing id_str yield a dead URL).
          if (statusIdFromUrl(fresh.sourceUrl)) quote.sourceUrl = fresh.sourceUrl;
          quote.truncated = fresh.truncated;
          quote.textComplete = !fresh.truncated;
          if (quote.truncated) recoverQuoteNoteText(quote, getCapturedNoteTweet(id));
        }
      } catch (e) {
        warn('strict-gate quote repair failed for', id, '-', e.message);
      }
    }
    // A rebuilt quote carries one nested level; follow the rest of its chain before
    // the rescue pass so the deeper cards' media is downloaded too.
    await followQuoteChainsViaSyndication(model, null, fetchTweet);
    await rescue(model, onProgress);
    return assessExportCompleteness(model);
  }

  function buildArchiveManifest(model, rawDebug, stats, documentLang) {
    let diagnostics;
    if (rawDebug) {
      try {
        diagnostics = typeof rawDebug === 'string' ? JSON.parse(rawDebug) : rawDebug;
      } catch {
        diagnostics = { raw: String(rawDebug) };
      }
    }
    diagnostics = diagnostics || {};
    // Counters only. The request URLs X's app fetched describe the reader's session (search
    // terms, bookmarks, other profiles), not this post, and a manifest can be published as an
    // AI link. They stay in memory for the opt-in Copy diagnostic bundle.
    const captureCounters = { ...networkCaptureDiagnostics };
    delete captureCounters.lastUrls;
    delete captureCounters.lastTruncatedUrl;
    diagnostics.networkCapture = {
      ...captureCounters,
      bufferedCandidates: capturedNetworkVideoCandidates.length,
    };
    const manifest = {
      schemaVersion: '1.0',
      exporter: { name: APP, version: VERSION },
      capture: {
        sourceUrl: model.sourceUrl || '',
        publishedAt: safeIsoTime(model.publishedAt),
        exportedAt: safeIsoTime(model.exportedAt),
        documentLang,
        mainTextCaptured: stats.mainTextCaptured,
        headings: stats.headings,
        paragraphs: stats.paragraphs,
        lists: stats.lists,
        polls: stats.polls,
        recoveredLongFormNotes: stats.recoveredNotes,
        quoteCards: stats.quoteCards,
        replyContextCards: stats.replyContextCards,
        quoteChainsUnfollowed: stats.quoteChainsUnfollowed,
        renderedTweetCards: stats.renderedTweetCards,
        images: stats.images,
        videos: stats.videos,
        videosPreservedOffline: stats.videosPreservedOffline,
        videoPostersCaptured: stats.videoPostersCaptured,
        videoSourceLinksPreserved: stats.videoSourceLinksPreserved,
        incompleteMedia: stats.incompleteMedia,
        missingMedia: stats.missingMedia,
        hashedMedia: stats.hashedMedia,
        duplicateMedia: stats.duplicateMedia.length,
        sourceLinks: stats.sourceLinks,
        threadPosts: model.thread ? model.thread.capturedPosts : 1,
        threadCompleteness: model.thread ? model.thread.completeness : 'single-post',
        note: String(model.userNote || ''),
        tags: Array.isArray(model.tags) ? model.tags : [],
      },
      completeness: (() => {
        const gaps = captureGaps(model, stats);
        return { status: gaps.complete ? 'complete' : 'incomplete', summary: gaps.summary };
      })(),
      media: stats.media,
      missing: stats.missing,
      incomplete: stats.incomplete,
      duplicates: stats.duplicateMedia,
      polls: stats.pollBlocks,
      warnings: stats.warnings,
    };
    manifest.diagnostics = diagnostics;
    return manifest;
  }

  /** A failed reply check is about the capture, so it is never rendered as post content (#120). */
  function isUncheckedReplyNote(b) {
    return b.kind === 'reply-context-note' && b.reason === 'unchecked';
  }

  /** Where the exported post starts: after any conversation shown above it. */
  function ownContentStart(blocks) {
    const index = blocks.findIndex((b) => !b.replyContext && b.kind !== 'reply-context-note');
    return index < 0 ? blocks.length : index;
  }

  /** Visible label in front of the exported post. Readers that flatten the page to text lose
   *  every class and tag, so the words themselves have to say where the content is (#120). */
  function contentLabel(model) {
    const kind = model.type === 'article' ? 'Article' : model.thread ? 'Thread' : 'Post';
    const handle = (model.author && model.author.handle) || handleFromSourceUrl(model.sourceUrl);
    return `${kind} content${handle ? ` by ${handle}` : ''}:`;
  }

  /** The exported post's own opening text for the page's description metadata. */
  function contentDescription(model) {
    const text = model.blocks
      .map((b) => {
        if (b.kind === 'heading') return textFromHtml(escapeHtml(b.text));
        if (b.kind === 'paragraph') return textFromHtml(b.html);
        return b.kind === 'list' ? (b.items || []).map(textFromHtml).join(' ') : '';
      })
      .filter(Boolean)
      .join(' ');
    const chars = Array.from(text);
    return chars.length > 300 ? `${chars.slice(0, 297).join('')}...` : text;
  }

  function renderCaptureSummary(stats) {
    const row = (label, value) =>
      `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
    return `<details class="xa-capture"><summary>Capture summary (added by ${APP}, not part of the post)</summary><dl>${[
      row('Main text', stats.mainTextCaptured ? 'Included above' : 'Not detected'),
      row('Embedded posts', stats.quoteCards),
      ...(stats.quoteTombstones ? [row('Quoted posts gone on X', stats.quoteTombstones)] : []),
      ...(stats.quoteChainsUnfollowed
        ? [row('Quote chains not followed to the end', stats.quoteChainsUnfollowed)]
        : []),
      row('Polls', stats.polls),
      row('Images', stats.images),
      row('Videos found', stats.videos),
      row('Videos preserved offline', stats.videosPreservedOffline),
      row('Video posters captured', stats.videoPostersCaptured),
      row('Incomplete media', stats.incompleteMedia),
      row('Hashed media', `${stats.hashedMedia}/${stats.media.length}`),
      row('Duplicate groups', stats.duplicateMedia.length),
      row('Missing media', stats.missingMedia),
      row('Source links', stats.sourceLinks),
    ].join('')}</dl></details>`;
  }

  /** Single-line Markdown text (alt, titles, metadata rows): newlines fold to spaces. */
  function markdownLineText(value) {
    return markdownEscapedText(value)
      .replace(/ ?\n[ \n]*/g, ' ')
      .trim();
  }

  /** Multi-line Markdown text: keeps line breaks, collapses spaces, escapes angle brackets. */
  function markdownEscapedText(value) {
    return String(value == null ? '' : value)
      .replace(/\r\n?/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .trim()
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function markdownPlainText(value) {
    return (
      markdownEscapedText(value)
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        // Post text must not open its own Markdown structure now that line breaks survive:
        // an ATX heading, a setext underline, or a code fence at a line start.
        .replace(/^(#{1,6})(?=\s|$)/gm, '\\$1')
        .replace(/^(-{3,}|={3,})[ \t]*$/gm, '\\$1')
        .replace(/^(```|~~~)/gm, '\\$1')
    );
  }

  function markdownHeading(level, text) {
    const clean = markdownLineText(text);
    if (!clean) return '';
    const depth = Math.min(Math.max(Number(level) || 2, 1), 6);
    return `${'#'.repeat(depth)} ${clean}`;
  }

  function markdownFence(text, language) {
    const body = String(text || '').replace(/\r\n?/g, '\n');
    const fence = body.includes('```') ? '~~~~' : '```';
    return `${fence}${language || ''}\n${body}\n${fence}`;
  }

  function markdownQuote(text) {
    const clean = markdownPlainText(text);
    if (!clean) return '> [No text captured]';
    return clean
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n');
  }

  function assignLlmQuoteNumbers(model) {
    let rootCounter = 0;
    const childCounters = new Map();
    const nextNumber = (prefix) => {
      if (!prefix) {
        rootCounter += 1;
        return String(rootCounter);
      }
      const next = (childCounters.get(prefix) || 0) + 1;
      childCounters.set(prefix, next);
      return `${prefix}.${next}`;
    };
    const walk = (blocks, prefix = '') => {
      (blocks || []).forEach((b) => {
        if (b.kind === 'quote') {
          b._xaLlmNumber = nextNumber(prefix);
          walk(b.blocks, b._xaLlmNumber);
        } else if (b.kind === 'blockquote') {
          walk(b.blocks, prefix);
        }
      });
    };
    walk(model.blocks);
  }

  function quoteLabel(block) {
    const number = block && block._xaLlmNumber ? block._xaLlmNumber : '?';
    if (number.includes('.')) return `Nested Quoted Post ${number}`;
    if (block && block.replyContext) return `Reply Context Post ${number}`;
    return `Embedded Post ${number}`;
  }

  function directQuotes(blocks) {
    const quotes = [];
    const walk = (items) => {
      (items || []).forEach((b) => {
        if (b.kind === 'quote') quotes.push(b);
        else if (b.kind === 'blockquote') walk(b.blocks);
      });
    };
    walk(blocks);
    return quotes;
  }

  function allLlmQuotes(blocks) {
    const quotes = [];
    const walk = (items) => {
      (items || []).forEach((b) => {
        if (b.kind === 'quote') {
          quotes.push(b);
          walk(b.blocks);
        } else if (b.kind === 'blockquote') {
          walk(b.blocks);
        }
      });
    };
    walk(blocks);
    return quotes;
  }

  function topLevelLlmQuotes(model) {
    return directQuotes(model.blocks).filter((q) => !String(q._xaLlmNumber || '').includes('.'));
  }

  // Reply-context cards and what they quote are the conversation above the post, not
  // posts it embeds (#97), so they are counted apart.
  function llmQuoteCounts(model) {
    let total = 0;
    let context = 0;
    const walk = (blocks) =>
      (blocks || []).forEach((b) => {
        if (b.kind === 'quote' && b.replyContext) context += 1;
        else if (b.kind === 'quote') {
          total += 1;
          walk(b.blocks);
        } else if (b.kind === 'blockquote') walk(b.blocks);
      });
    walk(model.blocks);
    const direct = topLevelLlmQuotes(model).filter((q) => !q.replyContext).length;
    return { total, direct, nested: total - direct, context };
  }

  function collectLlmMediaAttachments(model) {
    const attachments = new Map();
    const walk = (blocks, attachedTo) => {
      (blocks || []).forEach((b) => {
        if ((b.kind === 'image' || b.kind === 'video') && b._xaMediaId) {
          attachments.set(b._xaMediaId, attachedTo);
        } else if (b.kind === 'quote') {
          walk(b.blocks, quoteLabel(b).toLowerCase());
        } else if (b.kind === 'blockquote') {
          walk(b.blocks, attachedTo);
        }
      });
    };
    const rootLabel = model.type === 'article' ? 'main article' : 'main post';
    walk(model.blocks, rootLabel);
    return attachments;
  }

  function normalizedStatusKey(url) {
    const id = statusIdFromUrl(url);
    if (id) return `status:${id}`;
    return String(url || '').split(/[?#]/)[0];
  }

  function linksWithTextFromHtml(html) {
    const links = [];
    String(html || '').replace(
      /<a\b[^>]*\shref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      (match, href, inner) => {
        links.push({ href: decodeAttributeEntities(href), text: textFromHtml(inner) });
        return match;
      }
    );
    return links;
  }

  function originalPostLinksFromHtml(html) {
    return linksWithTextFromHtml(html)
      .filter((link) => /\u539f\u63a8/.test(link.text))
      .map((link) => link.href)
      .filter(Boolean);
  }

  function firstIsoDate(value) {
    const match = String(value || '').match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    return match ? match[1] : '';
  }

  function createOriginalPostResolver(model) {
    const quotes = topLevelLlmQuotes(model);
    const byStatus = new Map();
    const byDate = new Map();
    quotes.forEach((quote) => {
      const key = normalizedStatusKey(quote.sourceUrl);
      if (key) byStatus.set(key, quote);
      const date = safeIsoTime(quote.publishedAt).slice(0, 10);
      if (date) {
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(quote);
      }
    });
    let fallbackIndex = 0;
    const usedByDate = new Set();
    const describeQuote = (quote) =>
      quote && quote.sourceUrl
        ? `${quoteLabel(quote)} - ${quote.sourceUrl}`
        : quote
          ? `${quoteLabel(quote)} - source URL unavailable`
          : '';
    return {
      resolve(text, html) {
        const sourceUrls = originalPostLinksFromHtml(html);
        for (const sourceUrl of sourceUrls) {
          const quote = byStatus.get(normalizedStatusKey(sourceUrl));
          if (quote) return describeQuote(quote);
          return `Source link - ${sourceUrl}`;
        }

        const date = firstIsoDate(text);
        if (date && byDate.has(date)) {
          const quote = byDate.get(date).find((candidate) => !usedByDate.has(candidate));
          if (quote) {
            usedByDate.add(quote);
            return describeQuote(quote);
          }
        }

        const quote = quotes[fallbackIndex++];
        return describeQuote(quote) || 'original post source unavailable';
      },
    };
  }

  function replaceOriginalPostLabels(text, html, resolver) {
    return markdownPlainText(text).replace(/\u539f\u63a8/g, () => {
      if (!resolver || !resolver.resolve) return 'original post source unavailable';
      return resolver.resolve(text, html);
    });
  }

  function llmPostText(block) {
    return renderLlmBlocks(block.blocks, {
      includeMedia: false,
      includeQuoteRefs: false,
      linkOriginalPostLabels: false,
    });
  }

  function isTerminalPunctuation(value) {
    return /[.!?\u3002\uff01\uff1f\u2026\u300d\u300f\uff09)\]"']$/.test(String(value || '').trim());
  }

  function isPossiblyTruncatedPost(block) {
    if (!block || !block.blocks || !block.blocks.length) return false;
    // The post's own syndication payload had no note_tweet: its text is all there is, even
    // when it ends in a link or a word with no full stop (#107). The guess below is for
    // text that was never cross-checked.
    if (block.textComplete) return false;
    // Only the post's own words: a poll, link card or nested quote below them is not
    // where its text ends, and a poll's "counts as of … UTC" line read as cut off (#94).
    const own = block.blocks.filter((b) => ['paragraph', 'heading', 'list'].includes(b.kind));
    if (!own.length) return false;
    const text = markdownPlainText(llmPostText({ blocks: own }));
    const compact = text.replace(/\s+/g, ' ').trim();
    if (compact.length < 80) return false;
    if (/[0-9]+[.)\u3001]$/.test(compact)) return true;
    if (/[0-9]$/.test(compact) && compact.length >= 60) return true;
    if (/(?:^|\s)[1-9][0-9]*[.)]\s*[$@#A-Za-z\u3400-\u9fff][\w$@#\u3400-\u9fff-]*$/.test(compact))
      return true;
    if ((compact.match(/[(\uff08]/g) || []).length > (compact.match(/[)\uff09]/g) || []).length)
      return true;
    if (/\.\.\.|\u2026/.test(compact) && !isTerminalPunctuation(compact)) return true;
    if (compact.length >= 240 && !isTerminalPunctuation(compact)) return true;
    if (/[$@#A-Za-z\u3400-\u9fff]$/.test(compact) && compact.length >= 120) return true;
    return false;
  }

  function llmVideoWarnings(videoMedia) {
    const warnings = [];
    const notes = [];
    videoMedia.forEach((item) => {
      if (item.offlinePlayable) {
        const posterPath = llmMediaFiles && llmMediaFiles.get(item.id);
        notes.push(
          llmMediaFiles
            ? `Video ${item.id} full video is NOT included in this bundle (an LLM cannot watch video); ${posterPath ? `its poster frame is ${posterPath}` : 'no poster frame was captured'} and the source link is provided (no transcript or visual description).`
            : llmCompanionHtml
              ? `Video ${item.id} bytes are embedded in the companion file ${llmCompanionHtml}; this markdown holds only metadata (no video bytes, transcript, or visual description).`
              : llmPastedCopy
                ? `Video ${item.id} bytes are not in this pasted copy; only metadata is available here (no playable file, transcript, or visual description).`
                : `Video ${item.id} bytes were captured but not saved in this Markdown-only export; only metadata is available here (no playable file, transcript, or visual description).`
        );
      } else {
        // Poster + link is an accepted outcome (archiveStats notes it); only a video with
        // no poster is a warning. Same text either way, so it is listed once (#97).
        (item.posterCaptured ? notes : warnings).push(
          `Video ${item.id} was detected, but the video file was not preserved offline. ${
            item.posterCaptured ? 'Only the poster' : 'No poster'
          } and ${item.sourceLinkPreserved ? 'source link were' : 'no source link was'} preserved.`
        );
        notes.push(`Video ${item.id} has no transcript or visual description in llm.md.`);
      }
    });
    return { warnings, notes };
  }

  function llmTruncationWarnings(model) {
    return allLlmQuotes(model.blocks)
      .filter(
        (quote) => quote.truncated || (!quote.noteRecovered && isPossiblyTruncatedPost(quote))
      )
      .map((quote) =>
        quote.truncated
          ? `${quoteLabel(quote)} is a long-form post; only its preview text was available at export (full text not included).`
          : `${quoteLabel(quote)} text may be truncated because only preview text may have been available at export time.`
      );
  }

  // The reader-facing completeness verdict shared by the .llm.md and the HTML. Only real capture
  // gaps count: a video kept as poster + source link is not one (no export carries raw video for
  // an LLM, and shared capsules never upload it), quote tombstones are gone on X itself, and a
  // missing avatar does not change what the post says.
  function threadCutShortText(cut) {
    return `Thread cut short: the page scroll hit its ${
      cut.reason === 'steps' ? 'step' : 'time'
    } limit while the thread was still going, so posts after ${
      cut.lastPostId || 'the last one captured'
    } may be missing.`;
  }

  function captureGaps(model, stats) {
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const count = (type) => stats.missing.filter((record) => record.type === type).length;
    const missing = [];
    // A caption-less photo/video/poll/quote post has no text to miss.
    const hasOtherContent = stats.ownContent > 0;
    if (!stats.mainTextCaptured && !hasOtherContent) missing.push('the main text');
    const quotes = count('quoted-post');
    if (quotes) missing.push(plural(quotes, 'quoted post', 'quoted posts'));
    const images = count('image');
    if (images) missing.push(plural(images, 'image', 'images'));
    const videos = count('video');
    if (videos) missing.push(`${plural(videos, 'video', 'videos')} (no file or poster)`);
    const posters = count('video-poster');
    if (posters) missing.push(plural(posters, 'video poster', 'video posters'));
    if (stats.unreadCards)
      missing.push(plural(stats.unreadCards, 'poll or link card', 'polls or link cards'));
    const truncated = allLlmQuotes(model.blocks).filter(
      (quote) => quote.truncated || (!quote.noteRecovered && isPossiblyTruncatedPost(quote))
    ).length;
    // Top-level notices mark the exported post itself (one per thread post): its full
    // long-form text never reached the browser.
    const truncatedMain = (model.blocks || []).filter((b) => b.kind === 'truncation-notice').length;
    const parts = [];
    if (missing.length) parts.push(`Not captured: ${missing.join(', ')}.`);
    if (model.thread && model.thread.cutShort)
      parts.push(threadCutShortText(model.thread.cutShort));
    if (stats.quoteChainsUnfollowed)
      parts.push(
        `Quote chain cut short: ${plural(stats.quoteChainsUnfollowed, 'chain was', 'chains were')} not followed to the end, so deeper quoted posts may be missing.`
      );
    if (truncatedMain)
      parts.push(
        `Possibly truncated: ${plural(truncatedMain, 'main post', 'main posts')} (only preview text was available).`
      );
    if (truncated)
      parts.push(
        `Possibly truncated: ${plural(truncated, 'embedded post', 'embedded posts')} (only preview text was available).`
      );
    return { complete: !parts.length, summary: parts.join(' ') };
  }

  // The one completeness verdict (#91): what the capsule's `Status:` line says. The receipt
  // modal and the unattended result report this too, so neither can call a capsule complete
  // that calls itself incomplete. Strict assessment is the export gate, not this.
  function captureVerdict(model) {
    return captureGaps(model, archiveStats(model));
  }

  function renderCompletenessBanner(gaps) {
    if (gaps.complete) return '';
    return `<aside class="xa-completeness" role="note" aria-label="Incomplete capture"><strong>Incomplete capture</strong><p>${escapeHtml(
      gaps.summary
    )}</p><p>Anyone summarizing or quoting this page, person or AI, should say it is incomplete and name what is missing.</p></aside>`;
  }

  function renderDuplicateMediaSummary(duplicates) {
    if (!duplicates || !duplicates.length) return '- None';
    return duplicates
      .map((group) => {
        const ids = group.mediaIds || [];
        const joined =
          ids.length > 1
            ? `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}`
            : ids[0] || 'Unknown media';
        return `- ${joined} share SHA-256: ${group.sha256}`;
      })
      .join('\n');
  }

  function llmMediaDescription(block, type) {
    const id = block._xaMediaId || `${type}-unknown`;
    const bundlePath = llmMediaFiles ? llmMediaFiles.get(id) : '';
    if (type === 'image') {
      const alt = markdownLineText(block._xaExportAlt || block.alt || 'Image');
      if (!block.dataUri) return `[Missing image: ${id}${alt ? ` - ${alt}` : ''}]`;
      // Bundle: emit a real relative embed so markdown-aware readers render the actual file.
      if (bundlePath) return `![${alt.replace(/[[\]]/g, '\\$&')} (${id})](${bundlePath})`;
      return `[Image: ${id}${alt ? ` - ${alt}` : ''}]`;
    }
    const pieces = [];
    const duration = formatDuration(block.duration);
    if (duration) pieces.push(duration);
    if (Number(block.width) > 0 && Number(block.height) > 0) {
      pieces.push(`${Math.round(Number(block.width))}x${Math.round(Number(block.height))}`);
    }
    if (llmMediaFiles) {
      // Bundle: raw video bytes are never included; the poster still is the visual the LLM gets.
      pieces.push('full video not included in this bundle');
      pieces.push(bundlePath ? `poster frame ${bundlePath}` : 'poster unavailable');
      pieces.push(block.sourceUrl ? 'source link preserved' : 'source link unavailable');
      const tag = `[Video: ${id} - ${pieces.join(', ')}]`;
      return bundlePath ? `![Poster of ${id}](${bundlePath})\n${tag}` : tag;
    }
    if (block.dataUri)
      pieces.push(
        llmCompanionHtml
          ? `bytes embedded in companion file ${llmCompanionHtml}, not in this markdown`
          : llmPastedCopy
            ? 'bytes not in this pasted copy; metadata only'
            : 'bytes captured but not saved in this Markdown-only export; metadata only'
      );
    else {
      pieces.push(
        `video file not preserved offline; ${block.posterDataUri ? 'poster captured' : 'poster unavailable'}; ${
          block.sourceUrl ? 'source link preserved' : 'source link unavailable'
        }`
      );
    }
    const missing = !block.dataUri && !block.posterDataUri ? 'Missing video' : 'Video';
    return `[${missing}: ${id} - ${pieces.join(', ')}]`;
  }

  function renderLlmBlocks(blocks, options = {}) {
    const includeMedia = options.includeMedia !== false;
    const includeQuoteRefs = options.includeQuoteRefs !== false;
    const linkOriginalPostLabels = options.linkOriginalPostLabels === true;
    const originalPostResolver = options.originalPostResolver;
    const lines = [];
    (blocks || []).forEach((b) => {
      if (b.kind === 'heading') {
        lines.push(markdownHeading(b.level, b.text));
      } else if (b.kind === 'paragraph') {
        const text = textFromHtml(b.html);
        if (!text) return;
        if (articleDividerText(text)) lines.push('---');
        else {
          const heading = articleHeadingBlock(text);
          const blockText = textBlockFromHtml(b.html);
          lines.push(
            heading
              ? markdownHeading(heading.level, heading.text)
              : linkOriginalPostLabels
                ? replaceOriginalPostLabels(blockText, b.html, originalPostResolver)
                : markdownPlainText(blockText)
          );
        }
      } else if (b.kind === 'divider') {
        lines.push('---');
      } else if (b.kind === 'thread-marker') {
        lines.push(markdownHeading(3, threadMarkerLabel(b)));
        if (b.sourceUrl) lines.push(`Source: ${b.sourceUrl}`);
        if (safeIsoTime(b.publishedAt))
          lines.push(`Published at: ${readableUtcTime(b.publishedAt)}`);
      } else if (b.kind === 'code') {
        lines.push(markdownFence(b.text, b.language));
      } else if (b.kind === 'list') {
        const items = (b.items || [])
          .map((item) => {
            const text = textFromHtml(item);
            return linkOriginalPostLabels
              ? replaceOriginalPostLabels(text, item, originalPostResolver)
              : markdownPlainText(text);
          })
          .filter(Boolean);
        // Keep the author's own numbering when items are already numbered (X split a numbered list
        // around an embedded post), so we don't emit "1." on top of their "2.".
        const selfNumbered = items.length > 0 && itemHasLeadingOrdinal(items[0]);
        lines.push(
          items
            .map((item, index) => {
              if (!b.ordered) return `- ${item}`;
              return selfNumbered ? item : `${index + 1}. ${item}`;
            })
            .join('\n')
        );
      } else if (b.kind === 'link-card') {
        const label = b.title || b.domain || b.url;
        lines.push(`[Link card] ${markdownLineText(label)}: ${b.url}`);
      } else if (b.kind === 'poll') {
        const pollLines = [];
        if (b.question) pollLines.push(`**Poll: ${markdownLineText(b.question)}**`);
        else pollLines.push('**Poll**');
        (b.choices || []).forEach((choice) => {
          const result = [choice.percentage, choice.votes && `${choice.votes} votes`]
            .filter(Boolean)
            .join(', ');
          pollLines.push(
            `- ${markdownLineText(choice.label)}${result ? ` - ${result}` : ' - result unavailable'}`
          );
        });
        if (b.totalVotes) pollLines.push(`- Total votes: ${markdownLineText(b.totalVotes)}`);
        if (b.status) pollLines.push(`- Status: ${markdownLineText(b.status)}`);
        if (b.resultsUnavailable)
          pollLines.push('- Results were unavailable at capture time; no values were inferred.');
        if (b.sourceUrl) pollLines.push(`- Source: ${b.sourceUrl}`);
        lines.push(pollLines.join('\n'));
      } else if (b.kind === 'quote-chain-note') {
        lines.push(`Warning: ${quoteChainNoteText(b)}`);
      } else if (b.kind === 'quote-tombstone' && b.chainEnd) {
        lines.push(`Note: ${markdownLineText(b.notice || '')}`);
      } else if (b.kind === 'reply-context-note') {
        lines.push(`Note: ${replyContextNoteText(b)}`);
      } else if (
        b.kind === 'quote-tombstone' &&
        b.replyContext &&
        (b.fetchFailed || b.replyDepth > 1)
      ) {
        lines.push(
          `Note: ${markdownLineText(b.notice || '')}${
            b.fetchFailed
              ? ' X did not answer when this was saved, so the post may still exist; this is a fetch failure, not a deleted post.'
              : ' No content exists to include; this is not a capture failure.'
          }`
        );
      } else if (b.kind === 'quote-tombstone') {
        lines.push(
          b.replyContext
            ? `Note: This post is a reply, and the post it replied to was ALREADY unavailable on X at capture time (deleted, suspended, or restricted account). ${markdownLineText(
                b.notice || ''
              )} No content exists to include; this is not a capture failure.`.replace(
                /\s{2,}/g,
                ' '
              )
            : `Note: This post embeds a quoted post that was ALREADY unavailable on X at capture time (deleted, suspended, or restricted account). X showed: "${markdownLineText(
                b.notice || 'This Post is unavailable.'
              )}" No quoted content exists to include; this is not a capture failure.`
        );
      } else if (b.kind === 'truncation-notice') {
        lines.push(
          'Warning: This is a long-form post and only its preview text was available at export time. The full text is NOT included; open the post source URL above to read it in full.'
        );
      } else if (b.kind === 'note-recovered') {
        lines.push(
          'Note: This is a long-form post; its full text above was recovered from data X delivered to the browser while the page was open.'
        );
      } else if (b.kind === 'blockquote') {
        const inner = renderLlmBlocks(b.blocks, options);
        if (inner) lines.push(markdownQuote(inner));
      } else if (b.kind === 'image' && includeMedia) {
        lines.push(llmMediaDescription(b, 'image'));
      } else if (b.kind === 'video' && includeMedia) {
        lines.push(llmMediaDescription(b, 'video'));
      } else if (b.kind === 'quote' && includeQuoteRefs) {
        lines.push(`[${quoteLabel(b)} appears here. Full text below.]`);
      }
    });
    return lines.filter(Boolean).join('\n\n');
  }

  function directPostMedia(blocks) {
    const media = [];
    const walk = (items) => {
      (items || []).forEach((b) => {
        if (b.kind === 'image' || b.kind === 'video') media.push(b);
        else if (b.kind === 'blockquote') walk(b.blocks);
      });
    };
    walk(blocks);
    return media;
  }

  function renderLlmPost(block, level = 3) {
    const lines = [markdownHeading(level, quoteLabel(block))];
    if (block.replyContext) {
      lines.push(
        '',
        block.replyDepth > 1
          ? `This post is earlier in the conversation, ${block.replyDepth} replies above the exported post (conversation context).`
          : 'This is the post the exported post was replying to (conversation context).'
      );
    }
    const postId = statusIdFromSourceUrl(block.sourceUrl);
    const author = block.author || {};
    if (author.name) lines.push(`Author: ${markdownLineText(author.name)}`);
    if (author.handle) lines.push(`Handle: ${markdownLineText(author.handle)}`);
    if (postId) lines.push(`Post ID: ${postId}`);
    if (block.sourceUrl) lines.push(`URL: ${block.sourceUrl}`);
    else {
      const profileHref = authorProfileUrl(author.handle);
      lines.push(
        profileHref
          ? `URL: unavailable (exact permalink not exposed); Author profile: ${profileHref}`
          : 'URL: unavailable (X did not expose a canonical permalink at capture time)'
      );
    }
    if (safeIsoTime(block.publishedAt))
      lines.push(`Timestamp: ${readableUtcTime(block.publishedAt)}`);
    if (block.truncated) {
      // Definitive: X flagged this as a long-form (note) post whose full text the export
      // could not retrieve - only the preview below is present.
      lines.push(
        'Text status: truncated (long-form post)',
        'Warning: This is a long-form post and only its preview text was available at export time. The full text is NOT included; open the URL above to read it in full.'
      );
    } else if (block.noteRecovered) {
      lines.push(
        'Text status: full (long-form text recovered from data X delivered to the browser)'
      );
    } else if (isPossiblyTruncatedPost(block)) {
      lines.push(
        'Text status: possibly truncated',
        'Warning: This embedded post text may be truncated because only preview text was available at export time.'
      );
    }

    lines.push('', 'Text:', '');
    if (!block.blocks || !block.blocks.length) {
      lines.push('> [Quoted post unavailable]');
    } else {
      lines.push(markdownQuote(llmPostText(block) || '[No text captured]'));
    }

    const media = directPostMedia(block.blocks);
    if (media.length) {
      lines.push('', 'Media:');
      media.forEach((item) => {
        // Strip the brackets of the `[Video: ...]` tag only (the last line), not of a leading
        // `![Poster of ...](path)` embed, and keep the bullet on one line.
        const description = llmMediaDescription(item, item.kind)
          .split('\n')
          .map((line, i, all) =>
            i === all.length - 1 ? line.replace(/^\[([\s\S]*)\]$/, '$1') : line
          )
          .join(' ');
        lines.push(`- ${description}`);
      });
    }

    directQuotes(block.blocks).forEach((nested) => {
      lines.push('', renderLlmPost(nested, Math.min(level + 1, 6)));
    });
    return lines.join('\n');
  }

  function renderLlmMediaReference(item, attachments) {
    const title = `${item.type === 'video' ? 'Video' : 'Image'} ${item.id || 'unknown'}`;
    const lines = [`### ${title}`];
    const row = (label, value) => {
      if (value !== undefined && value !== null && value !== '') lines.push(`- ${label}: ${value}`);
    };
    row('Attached to', attachments.get(item.id) || 'unknown');
    if (item.type === 'image')
      row('Alt', markdownLineText(item.alt || item.exportAlt || item.originalAlt));
    row('Width', item.width);
    row('Height', item.height);
    if (item.type === 'video') {
      const offlinePlayable = !!item.offlinePlayable;
      row('Status', offlinePlayable ? 'preserved offline' : 'not preserved offline');
      row('Mode', item.mode || (offlinePlayable ? 'offline-video' : 'discovery-failed'));
      row('Offline playable', offlinePlayable ? 'yes' : 'no');
      row('Duration', Number(item.durationSeconds) > 0 ? formatDuration(item.durationSeconds) : '');
      if (offlinePlayable) row('MIME', item.mime);
      row('Poster captured', item.posterCaptured ? 'yes' : item.posterUrl ? 'no' : '');
      row('Source link preserved', item.sourceLinkPreserved ? 'yes' : 'no');
      if (llmMediaFiles) {
        // Bundle: the raw video is never included; the poster still is the visual the LLM gets.
        row(
          'Full video',
          'not included in this bundle (an LLM cannot watch video); see source link'
        );
        row(
          'Poster frame',
          llmMediaFiles.get(item.id) || (item.posterCaptured ? 'captured (no file)' : 'unavailable')
        );
        if (!offlinePlayable) {
          row('Original video URL', item.originalUrl || 'unavailable');
          row('Failure reason', item.failureReason || 'video_file_not_captured');
        }
      } else if (offlinePlayable) {
        row(
          'Bytes location',
          llmCompanionHtml
            ? `embedded in companion file ${llmCompanionHtml} (not in this markdown)`
            : llmNotSavedHere()
        );
      } else {
        row('Video file MIME', 'unavailable');
        row('Video file byte size', 'unavailable');
        row('Video file SHA-256', 'unavailable');
        row('Original video URL', item.originalUrl || 'unavailable');
        row('Failure reason', item.failureReason || 'video_file_not_captured');
      }
      row('Transcript', 'unavailable');
      row('Keyframe description', 'unavailable');
    } else {
      row('MIME', item.mime);
      if (!item.missing) {
        if (llmMediaFiles) row('File', llmMediaFiles.get(item.id) || 'unavailable');
        else
          row(
            'Pixels location',
            llmCompanionHtml
              ? `embedded in companion file ${llmCompanionHtml} (not in this markdown)`
              : llmNotSavedHere()
          );
      }
    }
    if (item.type !== 'video' || item.offlinePlayable) {
      row('Byte size', item.size);
      row('SHA-256', item.sha256);
    }
    row('Source post ID', item.sourcePostId);
    row('Source URL', item.sourceUrl);
    if (item.type !== 'video' || item.offlinePlayable) row('Original URL', item.originalUrl);
    if (item.missing) row('Missing', 'yes');
    return lines.join('\n');
  }

  // Set per render by renderLlmMarkdown. '' means a Markdown-only export: the media bytes were
  // captured in memory but never written to any file the reader keeps, so the markdown must say so
  // honestly instead of pointing at a companion that does not exist.
  let llmCompanionHtml = '';
  let llmCompanionArchive = '';
  // Set per render for the "Save to library" bundle: Map<mediaId, "media/...">. When present, the
  // markdown references the real sidecar files. Precedence: mediaFiles > companionHtmlFilename > md.
  let llmMediaFiles = null;
  // A clipboard copy (#104): no media/ folder or companion file travels with it, and the
  // capture may have saved files elsewhere, so it must not claim a Markdown-only export.
  let llmPastedCopy = false;

  function llmNotSavedHere() {
    return llmPastedCopy
      ? 'not in this pasted copy; metadata only'
      : 'captured but not saved (Markdown-only export); metadata only';
  }

  function renderLlmMarkdown(model, debugJson = '', options = {}) {
    llmCompanionHtml = options.companionHtmlFilename || '';
    llmCompanionArchive = options.companionArchiveFilename || '';
    llmMediaFiles = options.mediaFiles instanceof Map ? options.mediaFiles : null;
    llmPastedCopy = options.pastedCopy === true && !llmMediaFiles && !llmCompanionHtml;
    prepareArchiveModel(model);
    assignLlmQuoteNumbers(model);
    const documentLang = inferDocumentLang(model);
    const media = collectMediaManifest(model);
    const stats = archiveStats(model, media);
    const manifest = buildArchiveManifest(model, debugJson, stats, documentLang);
    const links = stats.sourceLinkUrls;
    const share = options.share || null;
    const attachments = collectLlmMediaAttachments(model);
    const title = markdownLineText(model.heading || model.title || 'X Export');
    const imageMedia = media.filter((item) => item.type === 'image');
    const videoMedia = media.filter((item) => item.type === 'video');
    const quoteCounts = llmQuoteCounts(model);
    const videoLines = llmVideoWarnings(videoMedia);
    // Gaps and informational notes used to share one list, with repeats, so a reader could not
    // tell "image-002 is missing" from "video-004 lives in the companion file".
    const llmWarnings = [
      ...new Set([
        ...stats.warnings.filter((warning) => !stats.notes.includes(warning)),
        ...videoLines.warnings,
        ...llmTruncationWarnings(model),
      ]),
    ];
    const llmNotes = [...new Set([...stats.notes, ...videoLines.notes])];
    const gaps = captureGaps(model, stats);
    const lines = [
      markdownHeading(1, title),
      '',
      `Source: ${model.sourceUrl || ''}`,
      `Exported at: ${readableUtcTime(model.exportedAt)}`,
      `Exporter: ${APP} v${VERSION}`,
      `Language: ${documentLang}`,
    ];
    if (safeIsoTime(model.publishedAt))
      lines.push(`Published at: ${readableUtcTime(model.publishedAt)}`);
    if (model.author && (model.author.name || model.author.handle)) {
      lines.push(
        `Author: ${[model.author.name, model.author.handle].filter(Boolean).map(markdownLineText).join(' ')}`
      );
    } else {
      // Author metadata was not captured from the DOM; fall back to the @handle in the source URL
      // so the reader at least knows who posted it. Flagged as derived to stay honest.
      const derived = handleFromSourceUrl(model.sourceUrl);
      if (derived)
        lines.push(
          `Author: ${derived} (handle derived from the source URL; display name not captured)`
        );
    }
    if (model.userNote) lines.push(`Saved because: ${markdownLineText(model.userNote)}`);
    if (Array.isArray(model.tags) && model.tags.length)
      lines.push(`Tags: ${model.tags.map(markdownLineText).join(', ')}`);
    if (share && share.viewUrl) {
      lines.push(`AI readable link: ${share.viewUrl}`);
      if (share.markdownUrl) lines.push(`AI readable Markdown link: ${share.markdownUrl}`);
      if (share.expiresAt)
        lines.push(`AI readable link expires: ${readableUtcTime(share.expiresAt)}`);
    }
    const mainContentHeading = model.thread
      ? '## Full Thread'
      : model.type === 'article'
        ? '## Main Article'
        : '## Main Post';
    const companionNote = options.sharedLink
      ? 'The images and video poster frames are hosted at the absolute media URLs referenced below. Full videos are NOT uploaded; each video provides its poster frame and original source link instead.'
      : llmMediaFiles && llmMediaFiles.size === 0
        ? 'No image or video poster files were saved with this markdown, so there is no media/ folder. The original source URLs below point at any media on X.'
        : llmMediaFiles
          ? 'The images and video poster frames are included as separate files in the media/ folder next to this markdown. Attach them to your LLM together with this file. Full videos are NOT included (an LLM cannot watch them); each video provides its poster frame and source link instead.'
          : llmCompanionHtml
            ? llmCompanionArchive
              ? `The media bytes are embedded (base64) inside the companion file ${llmCompanionHtml}, packaged together with this markdown inside ${llmCompanionArchive}. Extract both files before moving or sharing them so the pair stays together.`
              : `The media bytes are embedded (base64) inside the companion file ${llmCompanionHtml}, downloaded alongside this markdown. If you also have that file, the media is available there; if you only have this markdown, it is not.`
            : llmPastedCopy
              ? `This is a pasted copy of the capture's Markdown, so it holds no media bytes.${
                  options.savedLocation
                    ? ` Any media the capture saved is in its saved files (${markdownLineText(options.savedLocation)}).`
                    : ''
                } The original source URLs below point at the media on X.`
              : 'This was a Markdown-only export, so the media bytes were not saved to any file. Only the metadata and the original source URLs below remain; use those URLs to retrieve the media from the source.';
    lines.push(
      'Capture note: This file preserves content visible to the logged-in user at export time. It may not include unavailable, private, deleted, failed, or unloaded content.',
      '',
      '## Completeness',
      '',
      ...(gaps.complete
        ? ['Status: COMPLETE. No capture gaps were detected.']
        : [
            `Status: INCOMPLETE. ${gaps.summary}`,
            'If you are summarizing or answering questions from this file, tell the user it is incomplete and which items are missing. Details are under "Missing / Incomplete Content" below.',
          ]),
      '',
      '## What This File Is',
      '',
      'This is the text + metadata companion (a .llm.md file). Reading only this file, an agent or LLM has access to:',
      '- The full article/post text and embedded-post text (in the sections below).',
      '- A metadata-only inventory of every image and video: type, dimensions, duration, original source URL, byte size, and SHA-256.',
      '',
      'This file does NOT contain the media itself: no image pixels, no video or audio bytes, no transcripts, and no visual descriptions. From this file alone you cannot view the images or play/transcribe the videos.',
      companionNote,
      '',
      '## Capture Summary',
      '',
      `- Main text: ${
        stats.mainTextCaptured ? `included below, under "${mainContentHeading}"` : 'not detected'
      }`,
      `- Embedded posts: ${quoteCounts.total} total`,
      `  - Direct embedded posts: ${quoteCounts.direct}`,
      `  - Nested quoted posts: ${quoteCounts.nested}`,
      ...(quoteCounts.context ? [`- Conversation context posts: ${quoteCounts.context}`] : []),
      `- Polls: ${stats.polls}`,
      `- Images: ${imageMedia.filter((item) => item.embedded).length} captured, ${
        imageMedia.filter((item) => item.missing).length
      } missing`,
      `- Videos found: ${videoMedia.length}`,
      `- Videos preserved offline: ${videoMedia.filter((item) => item.offlinePlayable).length}`,
      `- Video posters captured: ${videoMedia.filter((item) => item.posterCaptured).length}`,
      `- Video source links preserved: ${
        videoMedia.filter((item) => item.sourceLinkPreserved).length
      }`,
      `- Incomplete media: ${stats.incompleteMedia}`,
      `- Source links: ${links.length}`,
      `- Duplicate media groups: ${stats.duplicateMedia.length}`,
      '- Warnings:'
    );
    if (llmWarnings.length) {
      llmWarnings.forEach((warning) => lines.push(`  - ${markdownLineText(warning)}`));
    } else {
      lines.push('  - None');
    }
    if (llmNotes.length) {
      lines.push('- Notes:');
      llmNotes.forEach((note) => lines.push(`  - ${markdownLineText(note)}`));
    }

    lines.push('', '---', '', mainContentHeading, '');
    // The failed reply check is already under Notes in the Capture Summary.
    const mainBlocks = model.blocks.filter((b) => !isUncheckedReplyNote(b));
    lines.push(
      renderLlmBlocks(mainBlocks, {
        includeMedia: true,
        includeQuoteRefs: true,
        linkOriginalPostLabels: true,
        originalPostResolver: createOriginalPostResolver(model),
      })
    );

    lines.push('', '---', '', '## Embedded / Quoted Posts', '');
    const quotes = topLevelLlmQuotes(model);
    if (quotes.length) quotes.forEach((quote) => lines.push(renderLlmPost(quote), ''));
    else lines.push('- None');

    lines.push('', '---', '', '## Duplicate Media', '');
    lines.push(renderDuplicateMediaSummary(stats.duplicateMedia));

    lines.push('', '---', '', '## Media References', '');
    if (media.length)
      media.forEach((item) => lines.push(renderLlmMediaReference(item, attachments), ''));
    else lines.push('- None');

    lines.push('', '---', '', '## Missing / Incomplete Content', '');
    if (manifest.missing.length || (manifest.incomplete || []).length) {
      manifest.missing.forEach((item) => {
        const label = item.mediaId || item.sourcePostId || item.sourceUrl || item.type;
        lines.push(`- ${item.type}: ${label}`);
        if (item.reason) lines.push(`  Reason: ${item.reason}`);
        if (item.sourcePostId) lines.push(`  Source post ID: ${item.sourcePostId}`);
        if (item.sourceUrl) lines.push(`  Source URL: ${item.sourceUrl}`);
      });
      (manifest.incomplete || []).forEach((item) => {
        const label = item.mediaId || item.sourcePostId || item.sourceUrl || item.type;
        if (item.type === 'post-text' || item.type === 'quoted-post-text') {
          lines.push(
            `- ${item.type === 'post-text' ? 'Post' : 'Embedded post'} ${label}: ${
              item.reason === 'long_form_preview_only'
                ? 'long-form post, only the preview text was captured'
                : 'text may be truncated (preview only)'
            }.`
          );
          if (item.sourceUrl) lines.push(`  Source URL: ${item.sourceUrl}`);
          return;
        }
        if (item.type === 'thread') {
          lines.push(
            `- Thread after post ${label}: not captured; the page scroll stopped before the thread ended.`
          );
          return;
        }
        if (item.type === 'quote-chain') {
          lines.push(`- Quote chain below post ${label}: not followed to the end.`);
          if (item.reason) lines.push(`  Reason: ${item.reason}`);
          return;
        }
        if (item.type === 'video') {
          lines.push(
            `- ${label}: video file not preserved offline; ${
              item.posterCaptured ? 'poster captured' : 'poster unavailable'
            }; ${item.sourceLinkPreserved ? 'source link preserved' : 'source link unavailable'}.`
          );
        } else {
          lines.push(`- ${item.type}: ${label}`);
        }
        if (item.reason) lines.push(`  Reason: ${item.reason}`);
        if (item.sourcePostId) lines.push(`  Source post ID: ${item.sourcePostId}`);
        if (item.sourceUrl) lines.push(`  Source URL: ${item.sourceUrl}`);
      });
    } else {
      lines.push('- None');
    }

    lines.push('', '---', '', '## Source Links', '');
    if (links.length) links.forEach((link, index) => lines.push(`${index + 1}. ${link}`));
    else lines.push('- None');

    return `${lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()}\n`;
  }

  function assembleHtml(model, debugJson = '', options = {}) {
    prepareArchiveModel(model);
    const share = options.share || null;
    const ctx = createRenderContext(model);
    const contentBlocks = model.blocks.filter((b) => !isUncheckedReplyNote(b));
    const contentStart = ownContentStart(contentBlocks);
    const body = [
      renderBlocks(contentBlocks.slice(0, contentStart), ctx),
      `<p class="xa-content-label">${escapeHtml(contentLabel(model))}</p>`,
      renderBlocks(contentBlocks.slice(contentStart), ctx),
    ]
      .filter(Boolean)
      .join('\n');
    const captureNotes = renderBlocks(model.blocks.filter(isUncheckedReplyNote), ctx);
    // Numeric entities keep the output ASCII, as elsewhere in the page.
    const description = escapeAttr(contentDescription(model)).replace(
      /[^ -~]/gu,
      (c) => `&#${c.codePointAt(0)};`
    );
    const documentLang = inferDocumentLang(model);
    const exportedIso = safeIsoTime(model.exportedAt);
    const exportedReadable = readableUtcTime(model.exportedAt);
    const stats = archiveStats(model);
    const manifest = buildArchiveManifest(model, debugJson, stats, documentLang);
    const debugScript = `<script id="sourcecapsule-debug" type="application/json">${escapeJsonScript(
      JSON.stringify(manifest, null, 2)
    )}</script>`;
    const installFooter =
      options.distribution === 'shared'
        ? `    <aside class="xa-install-cta"><strong>Captured with SourceCapsule</strong><span>Preserve complete X threads for AI and offline reading.</span><a href="${escapeAttr(CONFIG.installUrl)}" target="_blank" rel="noopener noreferrer">Install SourceCapsule</a></aside>`
        : '';
    const savedContextHtml =
      model.userNote || (Array.isArray(model.tags) && model.tags.length)
        ? `<div class="xa-saved-context">${
            model.userNote
              ? `<div><strong>Saved because</strong><p>${escapeHtml(model.userNote)}</p></div>`
              : ''
          }${
            Array.isArray(model.tags) && model.tags.length
              ? `<div><strong>Tags</strong><p>${model.tags.map(escapeHtml).join(', ')}</p></div>`
              : ''
          }</div>`
        : '';
    const shareContextHtml =
      share && share.viewUrl
        ? `<aside class="xa-ai-link" aria-label="AI readable link"><strong>AI readable link</strong><p><a href="${escapeAttr(
            safeUrl(share.viewUrl)
          )}" target="_blank" rel="noopener noreferrer">${escapeHtml(share.viewUrl)}</a>${
            share.markdownUrl
              ? `<br><a href="${escapeAttr(safeUrl(share.markdownUrl))}" target="_blank" rel="noopener noreferrer">Markdown endpoint</a>`
              : ''
          }${
            share.expiresAt ? `<br>Expires ${escapeHtml(readableUtcTime(share.expiresAt))}` : ''
          }</p></aside>`
        : '';

    const html = `<!doctype html>
<html lang="${documentLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${APP} v${VERSION}">
${description ? `<meta name="description" content="${description}">\n` : ''}<title>${escapeHtml(model.title)}</title>
<style>
${READER_CSS}
</style>
</head>
<body>
<main class="xa-doc">
  <header class="xa-header">
    <div class="xa-kicker">${
      model.type === 'article' ? 'X Article' : model.thread ? 'X Thread' : 'X Post'
    }</div>
    ${model.heading ? `<h1 class="xa-title">${escapeHtml(model.heading)}</h1>` : ''}
    ${renderAuthorLine(model.author)}
    <div class="xa-meta">
      ${(() => {
        const srcHref = safeUrl(model.sourceUrl);
        if (srcHref) {
          return `<a href="${escapeHtml(srcHref)}" target="_blank" rel="noopener">View original on X &#8599;</a>`;
        }
        const authorHref = authorProfileUrl(model.author && model.author.handle);
        return authorHref
          ? `<a href="${escapeHtml(authorHref)}" target="_blank" rel="noopener">View ${escapeHtml(model.author.handle)} on X &#8599;</a>`
          : '';
      })()}
      ${
        safeIsoTime(model.publishedAt)
          ? `<span>&middot; Published <time datetime="${escapeAttr(safeIsoTime(model.publishedAt))}">${escapeHtml(
              readableUtcTime(model.publishedAt)
            )}</time></span>`
          : ''
      }
      <span>&middot; Exported <time datetime="${escapeAttr(exportedIso)}">${escapeHtml(
        exportedReadable
      )}</time></span>
    </div>
${savedContextHtml ? `\n${savedContextHtml}` : ''}${shareContextHtml ? `\n${shareContextHtml}` : ''}
  </header>
  ${renderCompletenessBanner(captureGaps(model, stats))}
  <article class="xa-body">
${body}
  </article>
${
  captureNotes
    ? `  <aside class="xa-capture-notes" role="note"><strong>Note from ${APP}, not part of the post</strong>${captureNotes}</aside>\n`
    : ''
}  ${renderCaptureSummary(stats)}
  <footer class="xa-footer">
    <h2>Archive provenance</h2>
    <dl>
      <div><dt>Archived from</dt><dd>X</dd></div>
      <div><dt>Original URL</dt><dd>${
        safeUrl(model.sourceUrl)
          ? `<a href="${escapeHtml(safeUrl(model.sourceUrl))}" target="_blank" rel="noopener">${escapeHtml(model.sourceUrl)}</a>`
          : escapeHtml(model.sourceUrl || 'unavailable')
      }</dd></div>
      ${
        safeIsoTime(model.publishedAt)
          ? `<div><dt>Published at</dt><dd><time datetime="${escapeAttr(safeIsoTime(model.publishedAt))}">${escapeHtml(
              readableUtcTime(model.publishedAt)
            )}</time></dd></div>`
          : ''
      }
      <div><dt>Exported at</dt><dd><time datetime="${escapeAttr(exportedIso)}">${escapeHtml(
        exportedReadable
      )}</time></dd></div>
      <div><dt>Exporter</dt><dd>${APP} v${VERSION}</dd></div>
    </dl>
    <p class="xa-disclaimer">This archive preserves content visible to the logged-in user at export time. It may not include content that was unavailable, private, deleted, or failed to load during capture.</p>
${installFooter}
  </footer>
</main>
<div class="xa-lightbox" id="xa-lightbox" role="dialog" aria-modal="true" aria-label="Image preview" tabindex="-1"><button class="xa-lightbox-close" type="button" aria-label="Close image preview">&times;</button><img alt="" aria-hidden="true"></div>
<script>
(function () {
  var lb = document.getElementById('xa-lightbox');
  if (!lb) return;
  var big = lb.querySelector('img');
  var close = lb.querySelector('.xa-lightbox-close');
  var lastFocus = null;
  function hide() {
    lb.classList.remove('show');
    big.removeAttribute('src');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
    big.alt = '';
    big.setAttribute('aria-hidden', 'true');
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('xa-zoomable')) {
      lastFocus = t;
      big.src = t.src;
      big.alt = t.alt || '';
      big.setAttribute('aria-hidden', 'false');
      lb.classList.add('show');
      lb.focus();
    } else if (t === lb || t === close) {
      hide();
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && lb.classList.contains('show')) hide();
  });
})();
</script>
${debugScript}
</body>
</html>`;
    return normalizeExternalLinks(html);
  }

  // Embedded reader stylesheet (neutral, light/dark via prefers-color-scheme).
  const READER_CSS = `
:root{--bg:#fff;--fg:#0f1419;--muted:#536471;--line:#eff3f4;--card:#f7f9f9;--accent:#1d9bf0;--quoteline:#cfd9de}
@media (prefers-color-scheme: dark){:root{--bg:#15202b;--fg:#f7f9f9;--muted:#8b98a5;--line:#22303c;--card:#1c2732;--accent:#1d9bf0;--quoteline:#38444d}}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--fg)}
body{font:17px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.xa-doc{max-width:680px;margin:0 auto;padding:32px 20px 80px}
.xa-header{border-bottom:1px solid var(--line);padding-bottom:20px;margin-bottom:28px}
.xa-kicker{text-transform:uppercase;letter-spacing:.08em;font-size:12px;font-weight:700;color:var(--accent);margin-bottom:8px}
.xa-title{font-size:30px;line-height:1.25;margin:0 0 16px;font-weight:800}
.xa-author{display:flex;align-items:center;gap:10px;font-size:15px;margin-bottom:6px}
.xa-avatar{width:40px;height:40px;border-radius:50%;object-fit:cover;flex:none}
.xa-name{font-weight:700}
.xa-handle{color:var(--muted);margin-left:6px}
.xa-meta{font-size:14px;color:var(--muted);display:flex;gap:8px;flex-wrap:wrap}
.xa-meta a{color:var(--accent);text-decoration:none}
.xa-capture{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:10px 14px;margin:28px 0 0;font-size:14px;color:var(--muted)}
.xa-capture-notes{margin:28px 0 0;font-size:13px;color:var(--muted)}
.xa-content-label{font-size:13px;font-weight:700;color:var(--muted)}
.xa-capture summary{cursor:pointer;font-weight:700;color:var(--fg)}
.xa-capture dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 16px;margin:12px 0 2px}
.xa-capture dl div,.xa-footer dl div{min-width:0}
.xa-capture dt,.xa-footer dt{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.xa-capture dd,.xa-footer dd{margin:0;color:var(--fg);word-break:break-word}
.xa-body{font-size:18px}
.xa-body h1,.xa-body h2,.xa-body h3,.xa-body h4{line-height:1.3;margin:1.6em 0 .5em;font-weight:800}
.xa-body h2{font-size:24px}.xa-body h3{font-size:20px}.xa-body h4{font-size:18px}
.xa-body p{margin:0 0 1.1em;white-space:pre-wrap}
.xa-body p.xa-content-label{margin:0 0 .5em}
.xa-body a{color:var(--accent);text-decoration:none}
.xa-body a:hover{text-decoration:underline}
.xa-body ul,.xa-body ol{margin:0 0 1.1em 1.2em;padding:0}
.xa-body li{margin:.3em 0}
.xa-divider{border:0;border-top:1px solid var(--quoteline);margin:2em 0}
.xa-code{margin:1.1em 0;padding:.85em 1em;border-left:3px solid var(--quoteline);background:var(--card);overflow:auto}
.xa-code code{font:14px/1.55 ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",Menlo,monospace}
.xa-blockquote{margin:1.1em 0;padding:.05em 0 .05em 1.2em;border-left:3px solid var(--quoteline);color:var(--fg)}
.xa-blockquote p:last-child,.xa-blockquote ul:last-child,.xa-blockquote ol:last-child{margin-bottom:0}
.xa-poll{margin:1.2em 0;padding:14px 16px;border:1px solid var(--quoteline);border-radius:14px;background:var(--card)}
.xa-poll h3{margin:0 0 10px;font-size:17px}.xa-poll ol{list-style:none;margin:0;padding:0}
.xa-poll li{display:flex;justify-content:space-between;gap:14px;padding:8px 0;border-top:1px solid var(--line)}
.xa-poll li:first-child{border-top:0}.xa-poll li strong,.xa-poll li em{white-space:nowrap;font-size:14px;color:var(--muted)}
.xa-poll p{margin:8px 0 0;font-size:13px;color:var(--muted)}
figure{margin:1.4em 0}
figure video{display:block;width:100%;height:auto;border-radius:14px;border:1px solid var(--line)}
.xa-media{margin:1.1em 0}
.xa-image-link{display:block;line-height:0;text-decoration:none;cursor:zoom-in}
.xa-zoomable{cursor:zoom-in}
.xa-lightbox{position:fixed;inset:0;z-index:100000;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.9);cursor:zoom-out}
.xa-lightbox.show{display:flex}
.xa-lightbox:focus{outline:0}
.xa-lightbox img{max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;background:var(--card)}
.xa-lightbox-close{position:fixed;top:14px;right:14px;width:42px;height:42px;border:0;border-radius:999px;background:rgba(255,255,255,.16);color:#fff;font-size:30px;line-height:1;cursor:pointer}
.xa-lightbox-close:focus{outline:2px solid #fff;outline-offset:2px}
.xa-media-single img{display:block;width:100%;height:auto;border-radius:14px;border:1px solid var(--line);background:var(--card)}
.xa-gallery{display:grid;gap:2px;overflow:hidden;border:1px solid var(--line);border-radius:14px;background:var(--line)}
.xa-gallery .xa-image-link,.xa-gallery-missing{min-width:0;min-height:0;aspect-ratio:1/1;background:var(--card)}
.xa-gallery img{display:block;width:100%;height:100%;object-fit:cover;border:0;border-radius:0;background:var(--card)}
.xa-gallery-missing{display:flex;align-items:center;justify-content:center;color:var(--muted)}
.xa-gallery-count-2 .xa-gallery,.xa-gallery-count-4 .xa-gallery,.xa-gallery-many .xa-gallery{grid-template-columns:repeat(2,minmax(0,1fr))}
.xa-gallery-count-3 .xa-gallery{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr))}
.xa-gallery-count-3 .xa-gallery>.xa-image-link:first-child,.xa-gallery-count-3 .xa-gallery>.xa-gallery-missing:first-child{grid-row:1 / span 2;aspect-ratio:auto}
.xa-missing{display:flex;flex-direction:column;gap:6px;background:var(--card);border:1px dashed var(--quoteline);border-radius:14px;padding:24px;text-align:center;color:var(--muted)}
.xa-missing strong{color:var(--fg)}
.xa-missing a{color:var(--accent);text-decoration:none}
.xa-video-fallback{position:relative}
.xa-video-fallback img{display:block;width:100%;height:auto;border-radius:14px;filter:brightness(.7)}
.xa-watch{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;text-decoration:none;font-size:18px}
.xa-video figcaption,.xa-video-fallback figcaption{font-size:13px;color:var(--muted);margin-top:6px}
.xa-quote{border:1px solid var(--quoteline);border-radius:16px;padding:14px 16px;background:var(--card);margin:1.4em 0}
.xa-nested-tweet-card{margin-left:12px}
.xa-quote-body>.xa-quote:last-child{margin-bottom:0}
.xa-quote .xa-author{font-size:14px}
.xa-quote .xa-avatar{width:24px;height:24px}
.xa-quote-body{font-size:16px}
.xa-quote-body .xa-media{margin:.85em 0}
.xa-quote-body .xa-media-single img,.xa-quote-body .xa-gallery{border-radius:12px}
.xa-quote-body figure video{border-radius:12px}
.xa-quote-meta{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px;margin:-2px 0 10px;font-size:13px;color:var(--muted)}
.xa-quote-link{color:var(--accent);text-decoration:none}
.xa-truncated{margin:8px 0 0;padding:8px 10px;border-radius:8px;font-size:13px;line-height:1.4;
  background:rgba(255,180,0,.12);border:1px solid rgba(255,180,0,.35);color:var(--fg)}
.xa-truncated a{color:var(--accent);text-decoration:none}
.xa-note-recovered{margin:8px 0 0;padding:8px 10px;border-radius:8px;font-size:13px;line-height:1.4;
  background:rgba(0,186,124,.10);border:1px solid rgba(0,186,124,.35);color:var(--fg)}
.xa-quote-time{color:var(--muted)}
.xa-card-link{display:flex;flex-direction:column;gap:2px;margin:10px 0;padding:10px 14px;
  border:1px solid var(--quoteline);border-radius:12px;background:var(--card);text-decoration:none;color:var(--fg)}
.xa-card-link:hover{border-color:var(--accent)}
.xa-card-title{font-weight:600;font-size:14px;word-break:break-word}
.xa-card-domain{font-size:13px;color:var(--accent)}
.xa-card-img{width:100%;max-height:280px;object-fit:cover;border-radius:8px;margin-bottom:6px}
.xa-reply-label{margin:10px 0 -4px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}
.xa-thread-marker{display:flex;align-items:center;gap:12px;margin:28px 0 12px;padding-top:18px;
  border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
.xa-thread-marker:first-child{margin-top:8px;border-top:0;padding-top:0}
.xa-thread-marker a{color:var(--accent);text-decoration:none}.xa-thread-marker time{margin-left:auto}
.xa-saved-context{display:grid;gap:8px;margin-top:16px;padding:12px 14px;border:1px solid var(--line);
  border-radius:12px;background:var(--card);font-size:14px}.xa-saved-context p{margin:3px 0 0;color:var(--muted)}
.xa-ai-link{margin-top:16px;padding:14px 16px;border:1px solid var(--accent);border-left-width:4px;
  border-radius:12px;background:color-mix(in srgb,var(--accent) 10%,var(--bg));font-size:14px}
.xa-ai-link strong{display:block;font-size:15px}.xa-ai-link p{margin:5px 0 0;color:var(--muted)}
.xa-ai-link a{color:var(--accent);font-weight:700;word-break:break-all}
.xa-completeness{margin:0 0 16px;padding:12px 16px;border:1px solid #d97706;border-left-width:4px;
  border-radius:12px;background:color-mix(in srgb,#d97706 10%,var(--bg));font-size:14px}
.xa-completeness strong{display:block;font-size:15px}.xa-completeness p{margin:5px 0 0;color:var(--fg)}
.xa-footer{margin-top:48px;padding-top:20px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
.xa-footer h2{font-size:15px;line-height:1.3;margin:0 0 10px;color:var(--fg)}
.xa-footer dl{display:grid;gap:8px;margin:0 0 14px}
.xa-footer a{color:var(--accent);text-decoration:none;word-break:break-all}
.xa-disclaimer{font-size:12px;opacity:.85}
.xa-install-cta{display:flex;flex-direction:column;align-items:flex-start;gap:4px;margin-top:18px;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
.xa-install-cta strong{color:var(--fg)}.xa-install-cta a{margin-top:4px;font-weight:700}
@media (max-width:520px){.xa-doc{padding:24px 14px 64px}.xa-capture dl{grid-template-columns:1fr}.xa-body{font-size:17px}.xa-title{font-size:26px}
.xa-nested-tweet-card{margin:1em 0 0;padding:2px 0 2px 12px;border-width:0 0 0 2px;border-radius:0;background:transparent}}
@media print{
  :root{--bg:#fff;--fg:#000;--muted:#444;--line:#bbb;--card:#fff;--accent:#000;--quoteline:#999}
  body{background:#fff;color:#000}
  .xa-doc{max-width:none;padding:0}
  .xa-lightbox{display:none!important}
  .xa-capture{break-inside:avoid}
  .xa-quote,.xa-media,figure{break-inside:avoid}
  a[href]::after{content:" (" attr(href) ")";font-size:.9em;color:#444}
  img{max-width:100%!important}
}
`;

  // ===========================================================================
  // STABLE LAYER - download
  // ===========================================================================

  function downloadHtml(filename, html) {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    downloadBlob(filename, blob);
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1500);
  }

  // navigator.clipboard.writeText() does not always settle. When the browser window is
  // not OS-focused, Chromium can leave the promise pending forever instead of rejecting -
  // and an unbounded await there hung the whole export AFTER the capsule was published,
  // leaving the button stuck on "Exporting..." and the sticky toast lying about a link
  // that already existed. Bound the wait and fall through to the selection fallback.
  const CLIPBOARD_WRITE_TIMEOUT_MS = 2000;

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        let timer;
        await Promise.race([
          navigator.clipboard.writeText(text),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('clipboard write did not settle')),
              CLIPBOARD_WRITE_TIMEOUT_MS
            );
          }),
        ]).finally(() => clearTimeout(timer));
        return;
      } catch (error) {
        warn('navigator clipboard unavailable; trying selection fallback:', error.message);
      }
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('Clipboard access was denied.');
  }

  function renderArchiveManifestJson(model, debugJson = '') {
    prepareArchiveModel(model);
    const documentLang = inferDocumentLang(model);
    const stats = archiveStats(model);
    return `${JSON.stringify(buildArchiveManifest(model, debugJson, stats, documentLang), null, 2)}\n`;
  }

  function gmHttp({ method = 'GET', url, headers = {}, body = null, timeoutMs = 30000 }) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') {
        reject(new Error('Privileged request API unavailable.'));
        return;
      }
      const data =
        body instanceof Uint8Array
          ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
          : body;
      GM_xmlhttpRequest({
        method,
        url,
        headers,
        data,
        responseType: 'text',
        timeout: timeoutMs,
        onload: (response) => {
          if (response.status >= 200 && response.status < 300) {
            resolve(response.responseText || '');
          } else {
            let detail = '';
            try {
              const parsed = JSON.parse(response.responseText || '');
              if (parsed && typeof parsed.error === 'string') detail = parsed.error.trim();
            } catch {
              // Not JSON (for example a Cloudflare error page); the status alone will do.
            }
            const failure = new Error(
              `Share service returned HTTP ${response.status}.${detail ? ` ${detail}` : ''}`
            );
            failure.status = response.status;
            reject(failure);
          }
        },
        onerror: (event) =>
          reject(new Error((event && event.error) || 'Share service network error.')),
        ontimeout: () => reject(new Error(`Share service timed out after ${timeoutMs}ms.`)),
      });
    });
  }

  function encodeSharePath(path) {
    return String(path)
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
  }

  // Returns a copy of the model whose media point at the shared capsule's URLs. The
  // caller's model is left untouched: a local library save, or a retry after a failed
  // share, still needs the real bytes, and the share URLs expire.
  function applySharedMediaUrls(model, urlById) {
    const mapBlocks = (blocks) =>
      (blocks || []).map((source) => {
        const block = { ...source };
        const url = block._xaMediaId && urlById.get(block._xaMediaId);
        if (block.kind === 'image') {
          block.dataUri = url || '';
        } else if (block.kind === 'video') {
          block.dataUri = '';
          block.videoFileCaptured = false;
          block.mode = url ? 'poster-only' : block.mode;
          block.posterDataUri = url || '';
        } else if (block.kind === 'quote' || block.kind === 'blockquote') {
          block.blocks = mapBlocks(block.blocks);
        }
        return block;
      });
    return { ...model, blocks: mapBlocks(model.blocks) };
  }

  // Mirror of the Worker's `validFilePath` rule for media uploads. One rejected PUT aborts the
  // whole share, so a name the Worker would answer 400 to must never reach the upload loop;
  // that media is left out and the shared copy lists it as missing, like raw video (#80).
  const SHARE_MEDIA_NAME =
    /^media\/[A-Za-z0-9][A-Za-z0-9._-]{0,179}\.(?:jpe?g|png|gif|webp|avif)$/i;

  async function createShareLink(model, debugJson, expiryDays, onProgress) {
    const apiBase = getPrefs().shareApiBase.replace(/\/$/, '');
    // Share can be invoked from the receipt after a long/lazy Article capture. Do one
    // last owner-aware recovery pass here instead of assuming the earlier inline pass
    // saw every image. This is especially important for "Create AI readable link":
    // the user may never have created a local bundle, but the in-memory bytes still
    // need to be present before we can upload them to R2.
    let bundle = collectBundleMediaFiles(model);
    const expectedImages = countBlocks(
      model.blocks,
      (block) => block.kind === 'image' && block.url
    );
    const missingImages =
      expectedImages - bundle.files.filter((file) => file.mime.startsWith('image/')).length;
    if (missingImages > 0) {
      onProgress && onProgress(`Recovering ${missingImages} image(s) before upload...`, 0, 0);
      await rescueMissingMedia(model, (done, total) => {
        onProgress && onProgress('Recovering media downloads...', done, total);
      });
      bundle = collectBundleMediaFiles(model);
    }
    const { pathById } = bundle;
    const files = bundle.files.filter((file) => SHARE_MEDIA_NAME.test(file.name));
    const mediaFilesSkipped = bundle.files.length - files.length;
    if (mediaFilesSkipped) {
      const kept = new Set(files.map((file) => file.name));
      pathById.forEach((name, mediaId) => {
        if (!kept.has(name)) pathById.delete(mediaId);
      });
      warn(
        `${mediaFilesSkipped} media file(s) have a type the share service does not accept; the shared copy lists them as missing.`
      );
    }
    const mediaBytes = files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
    if (mediaBytes > CONFIG.share.maxBytes) {
      throw new Error(
        `Share media is ${humanBytes(mediaBytes)}; the current limit is ${humanBytes(CONFIG.share.maxBytes)}. Use the local archive for this capture.`
      );
    }
    onProgress && onProgress('Creating private upload session...', 0, files.length + 3);
    const created = JSON.parse(
      await gmHttp({
        method: 'POST',
        url: `${apiBase}/api/capsules`,
        headers: { 'Content-Type': 'application/json' },
        // The source permalink lets the Worker keep a back-link tombstone after the
        // capsule expires, so a recipient of a dead link can still reach the post.
        body: JSON.stringify({
          expiryDays,
          sourceUrl: model.sourceUrl || '',
          title: model.heading || model.title || '',
          handle: (model.author && model.author.handle) || '',
        }),
      })
    );
    if (!created.uploadUrl || !created.uploadToken || !created.viewUrl) {
      throw new Error('Share service returned an invalid upload session.');
    }
    const publicMedia = new Map();
    pathById.forEach((path, mediaId) => {
      publicMedia.set(mediaId, `${created.viewUrl}/${path}`);
    });
    const sharedModel = applySharedMediaUrls(model, publicMedia);
    // Never pass the page debug JSON to a share upload: it holds the page URL, previews of
    // every tweet in the column (other people's replies included) and raw HTML. The
    // manifest keeps only its non-page-content capture counters.
    const markdown = renderLlmMarkdown(sharedModel, '', {
      mediaFiles: publicMedia,
      sharedLink: true,
    });
    const html = assembleHtml(sharedModel, '', { distribution: 'shared' });
    const manifest = renderArchiveManifestJson(sharedModel, '');
    const uploads = [
      { name: 'content.html', data: html, type: 'text/html;charset=utf-8' },
      { name: 'content.md', data: markdown, type: 'text/markdown;charset=utf-8' },
      { name: 'manifest.json', data: manifest, type: 'application/json;charset=utf-8' },
      ...files.map((file) => ({
        name: file.name,
        data: file.bytes,
        type: file.mime || 'application/octet-stream',
      })),
    ];
    const totalBytes = uploads.reduce(
      (sum, upload) =>
        sum +
        (upload.data instanceof Uint8Array
          ? upload.data.byteLength
          : new TextEncoder().encode(upload.data).byteLength),
      0
    );
    if (totalBytes > CONFIG.share.maxBytes) {
      throw new Error(
        `Share package is ${humanBytes(totalBytes)}; the current limit is ${humanBytes(CONFIG.share.maxBytes)}.`
      );
    }
    let done = 0;
    for (const upload of uploads) {
      onProgress && onProgress(`Uploading ${upload.name}...`, done, uploads.length);
      await gmHttp({
        method: 'PUT',
        url: `${created.uploadUrl}/${encodeSharePath(upload.name)}`,
        headers: {
          Authorization: `Bearer ${created.uploadToken}`,
          'Content-Type': upload.type,
        },
        body: upload.data,
        timeoutMs: 60000,
      });
      done += 1;
    }
    onProgress && onProgress('Publishing link...', done, uploads.length);
    await gmHttp({
      method: 'POST',
      url: `${created.finalizeUrl}`,
      headers: { Authorization: `Bearer ${created.uploadToken}` },
    });
    created.mediaFilesUploaded = files.length;
    created.mediaFilesSkipped = mediaFilesSkipped;
    created.mediaBytesUploaded = mediaBytes;
    // The copy a recipient actually sees. Raw video is never uploaded, so a video whose
    // poster failed is missing there even though the local model has its bytes. Callers
    // that report completeness must assess this, not the local model. Non-enumerable so it
    // is never serialized with the link record.
    Object.defineProperty(created, 'sharedModel', { value: sharedModel, enumerable: false });
    Object.defineProperty(created, 'publicMedia', { value: publicMedia, enumerable: false });
    return created;
  }

  // ===========================================================================
  // Library settings + persistent root folder (browser-only)
  // ---------------------------------------------------------------------------
  // "Save to library" writes each export into a folder the user picks once. The
  // folder handle is persisted in IndexedDB (handles are structured-clonable;
  // localStorage cannot hold them). Two small prefs (layout, contents) live in
  // localStorage and are toggled from the userscript-manager menu - no in-app UI.
  // ===========================================================================
  const PREFS_KEY = 'sourcecapsule.prefs';
  const SHARES_KEY = 'sourcecapsule.shares';
  const IDB_NAME = 'sourcecapsule';
  const IDB_STORE = 'handles';
  const ROOT_HANDLE_KEY = 'rootDir';
  const FOLDER_PICKER_SOURCE = `${APP}:folder-picker`;
  const FOLDER_PICKER_REQUEST_EVENT = 'sourcecapsule:pick-directory';
  let lastFolderPickerError = '';
  let extensionFolderPickerSupport = null;

  function getPrefs() {
    try {
      const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      return {
        layout: parsed.layout === 'flat' ? 'flat' : 'date',
        contents: parsed.contents === 'lean' ? 'lean' : 'full',
        // The page-level draggable floating button is OFF by default; the inline per-post /
        // article-header Export buttons are the primary entry point.
        floatingButton: parsed.floatingButton === true,
        shareApiBase: String(parsed.shareApiBase || CONFIG.share.defaultApiBase).replace(/\/$/, ''),
        // Strict export is ON by default: if the finished model still has any dead-end
        // quote cards or failed media after all recovery layers, block the download and
        // prompt for explicit confirmation instead of silently shipping a broken export.
        // Explicit `false` disables; anything else (including missing / true) enables.
        strictExport: parsed.strictExport !== false,
        // Reply context is ON by default: a reply archived without the post it
        // answers often loses its meaning. Explicit `false` disables.
        replyContext: parsed.replyContext !== false,
      };
    } catch {
      return {
        layout: 'date',
        contents: 'full',
        floatingButton: false,
        shareApiBase: CONFIG.share.defaultApiBase,
        strictExport: true,
        replyContext: true,
      };
    }
  }

  function setPrefs(patch) {
    const next = { ...getPrefs(), ...patch };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch (e) {
      errlog(e);
    }
    return next;
  }

  // A one-post capsule is only suspicious when the root author's own follow-ups were on the
  // page. Replies from other accounts are top-level too, so `settled` alone over-warns (#50).
  function singlePostCaptureWarning(capturedPosts, conversation) {
    if (capturedPosts > 1) return '';
    // The wait never ran (an Article, or the column was missing): there is no stage to blame.
    if (conversation && conversation.ran === false) return '';
    const { settled = 0, sameAuthor = null, elapsedMs = 0, timedOut = false } = conversation || {};
    if (settled <= 1) {
      return `only the root post was captured; the conversation never mounted (settled on ${settled} post(s) after ${elapsedMs}ms${timedOut ? ', hit the wait ceiling' : ''})`;
    }
    if (sameAuthor === null) {
      return `only the root post was captured, though ${settled} top-level post(s) were on the page`;
    }
    if (sameAuthor > 1) {
      return `only the root post was captured, though ${sameAuthor} post(s) by the same author were on the page`;
    }
    return '';
  }

  // Unattended capture, driven by the CLI through the native messaging host. This is a
  // thin wrapper: it waits for the page and the passive capture layer, then hands off to
  // the same runExport('share') path a click would use. No parsing lives here.
  async function runAutomatedShareCapture({ expiryDays = 0, readyTimeoutMs = 60000 } = {}) {
    const started = Date.now();
    resetConversationWaitDiagnostics();
    // 1. The tab was created moments ago, so wait for X to render the post itself.
    let pageType = detectPageType();
    while (!pageType && Date.now() - started < readyTimeoutMs) {
      await sleep(500);
      pageType = detectPageType();
    }
    if (!pageType) {
      return {
        ok: false,
        error: 'page_not_ready',
        message: `No post or article rendered within ${Math.round(readyTimeoutMs / 1000)}s.`,
      };
    }
    // 2. Give the passive GraphQL capture layer a moment to tee the TweetDetail body.
    //    Without it, long-form text and quote permalinks arrive only as previews.
    const captureDeadline = Date.now() + 15000;
    while (
      networkCaptureDiagnostics.installed &&
      networkCaptureDiagnostics.interestingResponses === 0 &&
      Date.now() < captureDeadline
    ) {
      await sleep(500);
    }
    try {
      const result = await runExport('share', {
        automation: true,
        includeThread: true,
        expiryDays: Number(expiryDays) || 0,
      });
      if (!result || !result.created) {
        return { ok: false, error: 'no_capsule', message: 'The export produced no share link.' };
      }
      const { created, model } = result;
      const stats = archiveStats(created.sharedModel || model);
      // `complete` is the uploaded capsule's own Status line (#91), so it is judged on the
      // shared copy a recipient sees, not the richer local model. The strict assessment
      // already gated the export; it is not a verdict on what the capsule holds.
      const verdict = captureVerdict(created.sharedModel || model);
      const warnings = [];
      if (!verdict.complete) {
        warnings.push(`capsule status INCOMPLETE: ${verdict.summary}`);
        if (created.sharedModel && captureVerdict(model).complete) {
          warnings.push(
            'the shared copy is missing media the local capture holds (see shared .md)'
          );
        }
      }
      if (stats.incompleteMedia)
        warnings.push(`${stats.incompleteMedia} media item(s) incomplete (poster or link only)`);
      if (stats.quoteTombstones)
        warnings.push(
          `${stats.quoteTombstones} quoted post(s) unavailable on X (deleted, protected or suspended)`
        );
      if (stats.replyContextTombstones)
        warnings.push(
          `${stats.replyContextTombstones} post(s) above this reply unavailable on X (deleted, protected or suspended)`
        );
      if (networkCaptureDiagnostics.interestingResponses === 0)
        warnings.push('no passive GraphQL capture was observed for this page');
      // Thread scope was requested. Say plainly how much of the thread came back, and
      // name the stage when it is one post: a capsule that silently drops the follow-ups
      // is worse than a capsule that admits it did.
      const capturedPosts = model.blocks.filter((b) => b.kind === 'thread-marker').length || 1;
      const conversation = { ...conversationWaitDiagnostics };
      const scopeWarning = singlePostCaptureWarning(capturedPosts, conversation);
      if (scopeWarning) warnings.push(scopeWarning);
      return {
        ok: true,
        sourceUrl: model.sourceUrl || location.href,
        viewUrl: created.viewUrl,
        markdownUrl: created.markdownUrl,
        expiresAt: created.expiresAt,
        complete: verdict.complete,
        capturedPosts,
        conversation,
        warnings,
      };
    } catch (error) {
      if (error && error.code === 'needs_owner') {
        return {
          ok: false,
          error: 'needs_owner',
          message: error.message,
          blockers: (error.assessment && error.assessment.blockers) || [],
          counts: (error.assessment && error.assessment.counts) || {},
        };
      }
      if (error && error.code === 'busy') {
        return { ok: false, error: 'busy', message: error.message };
      }
      return { ok: false, error: 'capture_failed', message: error.message };
    }
  }

  function extensionControllerMessage(message) {
    if (
      !message ||
      typeof message !== 'object' ||
      message.type !== 'sourcecapsule:controller' ||
      message.version !== 1
    ) {
      return { ok: false, error: 'Invalid SourceCapsule extension message.' };
    }
    if (message.action === 'get-state') {
      return {
        ok: true,
        version: VERSION,
        prefs: getPrefs(),
        pageUrl: location.href,
        pageType: detectPageType() || 'x',
        recoveryReady: networkCaptureDiagnostics.installed,
        folderPickerSupported: folderPickerAvailable(),
        libraryDelivery: folderPickerAvailable() ? 'folder' : 'zip',
      };
    }
    if (message.action === 'set-preference') {
      const value = message.value || {};
      const valid =
        (value.key === 'layout' && ['date', 'flat'].includes(value.value)) ||
        (value.key === 'contents' && ['full', 'lean'].includes(value.value)) ||
        (value.key === 'floatingButton' && typeof value.value === 'boolean') ||
        (value.key === 'strictExport' && typeof value.value === 'boolean') ||
        (value.key === 'replyContext' && typeof value.value === 'boolean');
      if (!valid) return { ok: false, error: 'That preference value is not supported.' };
      const prefs = setPrefs({ [value.key]: value.value });
      registerSettingsMenu();
      ensureButton();
      return { ok: true, prefs };
    }
    if (message.action === 'pick-folder') {
      showFolderPickerPrompt();
      return { ok: true, requiresPageAction: true };
    }
    if (message.action === 'show-share-links') {
      // The userscript opens this list from a manager menu command, which the extension
      // stubs out; without this action an extension user had no way to delete a link.
      showRecentShareLinks();
      return { ok: true, count: getShareLinks().length };
    }
    if (message.action === 'capture-share') {
      return runAutomatedShareCapture(message.value || {});
    }
    return { ok: false, error: 'Unknown SourceCapsule extension action.' };
  }

  let extensionControllerRegistered = false;
  function registerExtensionController() {
    if (
      extensionControllerRegistered ||
      globalThis.__SOURCECAPSULE_EXTENSION__ !== true ||
      typeof chrome === 'undefined' ||
      !chrome.runtime ||
      !chrome.runtime.onMessage
    )
      return;
    extensionControllerRegistered = true;
    // Same-origin diagnostic relay. The service worker's console is unreadable outside
    // devtools, so a page (or an automated check driving one) can ask why the native
    // bridge is down and read the answer back off the window.
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== location.origin) return;
      const data = event.data;
      if (!data || data.type !== 'sourcecapsule:bridge-diagnose') return;
      // Opt-in only. Answering this probe makes the worker attempt a native connect,
      // which spawns a local process, so no ordinary page script gets to trigger it.
      let enabled = false;
      try {
        enabled = localStorage.getItem('sourcecapsule:bridge-debug') === '1';
      } catch {
        enabled = false;
      }
      if (!enabled) return;
      chrome.runtime.sendMessage({ type: 'sourcecapsule:bridge-status' }, (report) => {
        const error = chrome.runtime.lastError;
        window.postMessage(
          {
            type: 'sourcecapsule:bridge-diagnose-result',
            report: error ? { ok: false, message: error.message } : report,
          },
          location.origin
        );
      });
    });
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      const result = extensionControllerMessage(message);
      // capture-share runs a full export, so it answers with a promise. Returning true
      // keeps the message channel open until it settles.
      if (result && typeof result.then === 'function') {
        result
          .then(sendResponse)
          .catch((error) => sendResponse({ ok: false, error: 'internal', message: error.message }));
        return true;
      }
      sendResponse(result);
      return false;
    });
  }

  function getShareLinks() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SHARES_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  const SHARE_LINKS_SOFT_CAP = 50;

  // Keeps the list near SHARE_LINKS_SOFT_CAP by dropping the OLDEST EXPIRED records only.
  // A live record holds the delete token of a capsule that still exists, so it is never
  // dropped, even when that leaves the list over the cap. Returns the write outcome so a
  // full localStorage reaches the caller instead of silently losing the delete token.
  function setShareLinks(records) {
    let list = Array.isArray(records) ? records : [];
    if (list.length > SHARE_LINKS_SOFT_CAP) {
      const now = Date.now();
      let excess = list.length - SHARE_LINKS_SOFT_CAP;
      // Records are newest first, so walk from the tail to drop the oldest expired first.
      const dropIdx = new Set();
      for (let i = list.length - 1; i >= 0 && excess > 0; i -= 1) {
        if (shareLinkExpired(list[i], now)) {
          dropIdx.add(i);
          excess -= 1;
        }
      }
      list = list.filter((_, i) => !dropIdx.has(i));
    }
    try {
      localStorage.setItem(SHARES_KEY, JSON.stringify(list));
      return { ok: true, error: '' };
    } catch (e) {
      errlog(e);
      return { ok: false, error: String((e && e.message) || e || 'storage failed') };
    }
  }

  function shareLinkExpired(record, now = Date.now()) {
    const expires = Date.parse(record && record.expiresAt);
    return Number.isFinite(expires) && expires <= now;
  }

  // "in 6 days" / "2 hours ago" for the link list; the exact UTC time stays in a tooltip.
  function relativeTimeFromNow(value, now = Date.now()) {
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) return 'at an unknown time';
    const diff = ms - now;
    const abs = Math.abs(diff);
    const hours = Math.round(abs / 3600000);
    const days = Math.round(abs / 86400000);
    let span = 'less than an hour';
    if (hours >= 24) span = `${days} day${days === 1 ? '' : 's'}`;
    else if (abs >= 3600000) span = `${hours} hour${hours === 1 ? '' : 's'}`;
    return diff >= 0 ? `in ${span}` : `${span} ago`;
  }

  function shareSourceHandle(sourceUrl) {
    const m = /^https:\/\/(?:mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\//.exec(
      sourceUrl || ''
    );
    return m ? `@${m[1]}` : '';
  }

  function rememberShareLink(created, model) {
    const record = {
      id: created.id,
      viewUrl: created.viewUrl,
      markdownUrl: created.markdownUrl,
      deleteUrl: created.deleteUrl,
      deleteToken: created.deleteToken || created.uploadToken,
      createdAt: created.createdAt || new Date().toISOString(),
      expiresAt: created.expiresAt,
      title: model.heading || model.title || 'X capture',
      sourceUrl: model.sourceUrl || '',
    };
    const stored = setShareLinks([
      record,
      ...getShareLinks().filter((item) => item.id !== record.id),
    ]);
    // Set after the write, so it is never persisted. The caller must warn: without the
    // record the capsule cannot be deleted from the link list before it expires.
    if (!stored.ok) record.storageError = stored.error;
    return record;
  }

  function forgetShareLink(id) {
    setShareLinks(getShareLinks().filter((item) => item.id !== id));
  }

  async function deleteSharedCapsule(record) {
    if (!record || !record.deleteUrl || !record.deleteToken) {
      forgetShareLink(record && record.id);
      return { remoteDeleted: false };
    }
    try {
      await gmHttp({
        method: 'DELETE',
        url: record.deleteUrl,
        headers: { Authorization: `Bearer ${record.deleteToken}` },
      });
    } catch (error) {
      // 404/410 means the capsule is already gone (expired, swept, or deleted elsewhere).
      // Keeping the local record would leave a "Delete link" button that can never succeed.
      if (error && (error.status === 404 || error.status === 410)) {
        forgetShareLink(record.id);
        return { remoteDeleted: false, alreadyGone: true };
      }
      throw error;
    }
    forgetShareLink(record.id);
    return { remoteDeleted: true };
  }

  function aiLinkReceiptText(created, model) {
    const stats = archiveStats(model);
    const lines = [
      `${APP} AI readable link`,
      '',
      `Title: ${model.heading || model.title || 'X capture'}`,
      `Source: ${model.sourceUrl || 'unavailable'}`,
      `AI readable link: ${created.viewUrl || ''}`,
      `Markdown link: ${created.markdownUrl || ''}`,
      `Created at: ${readableUtcTime(created.createdAt || new Date().toISOString())}`,
      `Expires at: ${readableUtcTime(created.expiresAt)}`,
      '',
      'Privacy:',
      '- Anyone with the AI readable link can view this capsule until it expires or is deleted.',
      '- Full video files are not uploaded; images and video poster frames may be included.',
      '',
      'Capture status:',
      ...(created.status
        ? [
            `- Shared capsule status: ${
              created.status.complete ? 'COMPLETE' : `INCOMPLETE. ${created.status.summary}`
            }`,
          ]
        : []),
      `- Missing media: ${stats.missingMedia}`,
      `- Incomplete media: ${stats.incompleteMedia}`,
    ];
    if (stats.missingMedia || stats.incompleteMedia) {
      lines.push('- Re-export from X if you need a complete media capture.');
    }
    return `${lines.join('\n')}\n`;
  }

  function shareMetadataFromCreated(created) {
    if (!created) return null;
    return {
      viewUrl: created.viewUrl || '',
      markdownUrl: created.markdownUrl || '',
      createdAt: created.createdAt || new Date().toISOString(),
      expiresAt: created.expiresAt || '',
      // The published copy's own Status line, for AI_LINK.txt (the local bundle can hold
      // media the shared copy leaves out).
      ...(created.sharedModel ? { status: captureVerdict(created.sharedModel) } : {}),
    };
  }

  /**
   * The `sourcecapsule` database is SHARED: the library folder handle lives in `handles`
   * and the reply archive lives in `reply-archive`. Both openers must agree on the
   * version, because a fixed-version open fails with VersionError once the other store
   * has bumped it. So this opens at whatever version exists and upgrades (version + 1)
   * only when a needed store is missing, creating every missing store in one upgrade.
   * Installs already at version 2 or higher keep working untouched.
   */
  function openSharedIdb(factory) {
    const idb =
      factory ||
      (typeof indexedDB !== 'undefined' && indexedDB) ||
      (typeof window !== 'undefined' && window.indexedDB) ||
      null;
    if (!idb) return Promise.reject(new Error('indexedDB is not available'));
    const required = [IDB_STORE, REPLY_ARCHIVE_TABLE];
    const complete = (db) => required.every((name) => db.objectStoreNames.contains(name));
    const openAt = (version) =>
      new Promise((resolve, reject) => {
        let request;
        try {
          request = version ? idb.open(IDB_NAME, version) : idb.open(IDB_NAME);
        } catch (error) {
          reject(error);
          return;
        }
        request.onupgradeneeded = () => {
          const db = request.result;
          required.forEach((name) => {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
          });
        };
        request.onsuccess = () => {
          const db = request.result;
          // Let another tab's upgrade proceed instead of blocking behind this connection.
          db.onversionchange = () => db.close();
          resolve(db);
        };
        request.onerror = () => reject(request.error || new Error('indexedDB open failed'));
      });
    return (async () => {
      const db = await openAt();
      if (complete(db)) return db;
      const nextVersion = (Number(db.version) || 1) + 1;
      db.close();
      try {
        return await openAt(nextVersion);
      } catch (error) {
        // Another tab upgraded between our two opens; its version already has the stores.
        if (error && error.name === 'VersionError') {
          const retry = await openAt();
          if (complete(retry)) return retry;
          retry.close();
        }
        throw error;
      }
    })();
  }

  function idbOpen() {
    return openSharedIdb();
  }

  function idbRun(mode, fn) {
    return idbOpen().then(
      (db) =>
        new Promise((resolve, reject) => {
          let tx;
          let req;
          try {
            tx = db.transaction(IDB_STORE, mode);
            req = fn(tx.objectStore(IDB_STORE));
          } catch (error) {
            db.close();
            reject(error);
            return;
          }
          tx.oncomplete = () => {
            db.close();
            resolve(req && req.result);
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error || new Error('indexedDB transaction aborted'));
          };
        })
    );
  }

  const idbGet = (key) => idbRun('readonly', (s) => s.get(key));
  const idbSet = (key, val) => idbRun('readwrite', (s) => s.put(val, key));

  // showDirectoryPicker may live on the sandbox window, the page window (unsafeWindow), or
  // globalThis depending on the userscript manager. Firefox/Safari expose it nowhere (-> zip).
  function fsaWindow() {
    const candidates = [
      typeof window !== 'undefined' ? window : null,
      typeof unsafeWindow !== 'undefined' ? unsafeWindow : null,
      typeof globalThis !== 'undefined' ? globalThis : null,
    ];
    for (const c of candidates) {
      if (c && typeof c.showDirectoryPicker === 'function') return c;
    }
    return null;
  }

  function extensionFolderPickerAvailable() {
    return (
      globalThis.__SOURCECAPSULE_EXTENSION__ === true && extensionFolderPickerSupport !== false
    );
  }

  function folderPickerAvailable() {
    return !!fsaWindow() || extensionFolderPickerAvailable();
  }

  function pickDirectoryViaExtensionBridge({ timeoutMs = 65000 } = {}) {
    return new Promise((resolve, reject) => {
      const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
      let timer;
      const finish = (callback, value) => {
        window.removeEventListener('message', onMessage);
        clearTimeout(timer);
        callback(value);
      };
      const onMessage = (event) => {
        if (!event || event.source !== window) return;
        if (event.origin && event.origin !== location.origin) return;
        const data = event.data;
        if (
          !data ||
          typeof data !== 'object' ||
          data.source !== FOLDER_PICKER_SOURCE ||
          data.contractVersion !== 1 ||
          data.type !== 'result' ||
          data.requestId !== requestId
        )
          return;
        if (data.ok && data.handle && data.handle.kind === 'directory') {
          finish(resolve, data.handle);
          return;
        }
        const error = new Error(String(data.error || 'Folder selection failed.'));
        error.name = String(data.errorName || 'Error');
        if (error.name === 'NotSupportedError') extensionFolderPickerSupport = false;
        finish(reject, error);
      };
      window.addEventListener('message', onMessage);
      timer = setTimeout(
        () => finish(reject, new Error('Folder picker did not respond. Refresh X and try again.')),
        timeoutMs
      );
      window.dispatchEvent(
        new window.CustomEvent(FOLDER_PICKER_REQUEST_EVENT, {
          detail: { source: FOLDER_PICKER_SOURCE, contractVersion: 1, requestId },
        })
      );
    });
  }

  async function verifyPermission(handle) {
    if (!handle || typeof handle.queryPermission !== 'function') return true;
    const opts = { mode: 'readwrite' };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if ((await handle.requestPermission(opts)) === 'granted') return true;
    return false;
  }

  /**
   * Resolve the root export directory handle. Reuses the persisted one (re-confirming write
   * permission, which the browser may prompt for ~once per session) unless `forcePick`. Returns
   * null when the File System Access API is unavailable (caller falls back to a zip) or the user
   * cancels the picker.
   */
  async function getRootDir({ forcePick = false } = {}) {
    const win = fsaWindow();
    lastFolderPickerError = '';
    if (!forcePick) {
      try {
        const saved = await idbGet(ROOT_HANDLE_KEY);
        if (saved && (await verifyPermission(saved))) return saved;
      } catch (e) {
        errlog(e);
      }
    }
    let handle;
    try {
      if (win) {
        handle = await win.showDirectoryPicker({ id: 'sourcecapsule', mode: 'readwrite' });
      } else if (extensionFolderPickerAvailable()) {
        handle = await pickDirectoryViaExtensionBridge();
      } else {
        return null;
      }
    } catch (error) {
      lastFolderPickerError =
        error && error.name === 'AbortError'
          ? 'Folder selection was cancelled.'
          : `Could not open the folder picker: ${error.message || error}`;
      return null; // user cancelled the picker
    }
    if (!(await verifyPermission(handle))) return null;
    try {
      await idbSet(ROOT_HANDLE_KEY, handle);
    } catch (e) {
      errlog(e);
    }
    return handle;
  }

  let menuCommandIds = [];
  function registerSettingsMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (typeof GM_unregisterMenuCommand === 'function') {
      menuCommandIds.forEach((id) => {
        try {
          GM_unregisterMenuCommand(id);
        } catch {
          /* manager may not support re-labelling; harmless */
        }
      });
    }
    menuCommandIds = [];
    const prefs = getPrefs();
    const reg = (label, fn) => {
      const id = GM_registerMenuCommand(label, fn);
      if (id !== undefined && id !== null) menuCommandIds.push(id);
    };
    const layoutText = (p) => (p === 'flat' ? 'flat' : 'by date');
    const contentsText = (p) => (p === 'lean' ? 'lean (md + media)' : 'full (HTML + bundle)');
    reg(`${APP}: Layout - ${layoutText(prefs.layout)} (click to switch)`, () => {
      const next = setPrefs({ layout: prefs.layout === 'flat' ? 'date' : 'flat' });
      showToast(`Library layout: ${layoutText(next.layout)}`);
      registerSettingsMenu();
    });
    reg(`${APP}: Contents - ${contentsText(prefs.contents)} (click to switch)`, () => {
      const next = setPrefs({ contents: prefs.contents === 'lean' ? 'full' : 'lean' });
      showToast(`Library contents: ${contentsText(next.contents)}`);
      registerSettingsMenu();
    });
    reg(
      `${APP}: Floating button - ${prefs.floatingButton ? 'on' : 'off'} (click to switch)`,
      () => {
        const next = setPrefs({ floatingButton: !prefs.floatingButton });
        showToast(`Floating button: ${next.floatingButton ? 'on' : 'off'}`);
        registerSettingsMenu();
        ensureButton();
      }
    );
    reg(
      `${APP}: Strict export - ${prefs.strictExport ? 'on (block incomplete)' : 'off'} (click to switch)`,
      () => {
        const next = setPrefs({ strictExport: !prefs.strictExport });
        showToast(
          `Strict export: ${next.strictExport ? 'on - broken exports will be blocked' : 'off - exports ship regardless'}`
        );
        registerSettingsMenu();
      }
    );
    reg(
      `${APP}: Reply context - ${prefs.replyContext ? 'on (include replied-to post)' : 'off'} (click to switch)`,
      () => {
        const next = setPrefs({ replyContext: !prefs.replyContext });
        showToast(
          `Reply context: ${next.replyContext ? 'on - replies include the post they answer' : 'off'}`
        );
        registerSettingsMenu();
      }
    );
    reg(`${APP}: Change export folder...`, async () => {
      const handle = await getRootDir({ forcePick: true });
      showToast(handle ? `Export folder set: ${handle.name}` : 'Export folder unchanged');
    });
    reg(`${APP}: Recent AI readable links`, () => showRecentShareLinks());
    reg(`${APP}: Share service - ${prefs.shareApiBase} (click to change)`, () => {
      const value = window.prompt('SourceCapsule share service URL', prefs.shareApiBase);
      if (!value) return;
      try {
        const url = new URL(value);
        if (!/^https?:$/.test(url.protocol)) throw new Error('Use an http(s) URL.');
        const next = setPrefs({ shareApiBase: url.href.replace(/\/$/, '') });
        showToast(`Share service: ${next.shareApiBase}`);
        registerSettingsMenu();
      } catch (e) {
        showToast(`Invalid share service URL: ${e.message}`, { error: true });
      }
    });
  }

  // ===========================================================================
  // UI - floating button, progress toast, orchestration
  // ---------------------------------------------------------------------------
  // We use a floating button (not a toolbar-injected one) on purpose: it depends
  // only on the URL (very stable) rather than X's fragile action-bar markup.
  // ===========================================================================

  function ensureStyle() {
    if (document.getElementById(CONFIG.styleId)) return;
    const s = document.createElement('style');
    s.id = CONFIG.styleId;
    s.textContent = `
/* Default sits to the LEFT of X's bottom-right Grok/Messages cluster; the floating control
   is draggable and remembers where you put it. */
#${CONFIG.buttonId}{position:fixed;right:96px;bottom:20px;z-index:99999}
.xa-ctl{font:600 14px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.xa-ctl-trigger{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;padding:11px 16px;border:none;border-radius:9999px;
  background:#1d9bf0;color:#fff;font:inherit;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.25);
  user-select:none;transition:transform .08s ease,background .15s ease}
.xa-ctl-floating .xa-ctl-trigger{cursor:grab;touch-action:none}
.xa-ctl-floating .xa-ctl-trigger:active{cursor:grabbing}
.xa-ctl-trigger:hover{background:#1a8cd8}
.xa-ctl-trigger:active{transform:scale(.97)}
.xa-ctl-trigger[disabled]{opacity:.7;cursor:default}
.xa-ctl-options{margin-left:4px;padding:8px 9px;border:0;border-radius:999px;background:#1d9bf0;color:#fff;
  font:inherit;font-weight:700;font-size:12px;line-height:1;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.2)}
.xa-ctl-options:hover{background:#1a8cd8}.xa-ctl-options[disabled]{opacity:.7;cursor:default}
.xa-ctl-menu{position:fixed;display:flex;flex-direction:column;width:min(280px,calc(100vw - 24px));padding:8px;
  border:1px solid rgba(15,20,25,.12);border-radius:12px;background:#fff;box-shadow:0 14px 44px rgba(0,0,0,.34);z-index:2147483647}
.xa-ctl-menu[hidden]{display:none}
.xa-ctl-item{display:block;width:100%;min-height:36px;text-align:left;padding:9px 12px;border:none;border-radius:8px;
  background:transparent;color:#0f1419;font:600 13px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;cursor:pointer;white-space:normal}
.xa-ctl-item:hover{background:#e8f5fd;color:#1d9bf0}
.xa-ctl-sep{height:1px;margin:6px 10px;background:rgba(15,20,25,.12)}
.xa-ctl-floating .xa-ctl-menu{right:auto;bottom:auto}
/* Per-post control. Primary placement is inline in the header, beside X's "..." menu /
   Subscribe; it falls back to an absolute overlay only when that header anchor isn't found. */
.${CONFIG.postControlClass} .xa-ctl-trigger{padding:4px 11px;font-size:12px;
  box-shadow:0 2px 8px rgba(0,0,0,.2);transition:opacity .12s ease}
.${CONFIG.postControlClass} .xa-ctl-menu{right:auto;top:auto}
/* Inline-in-header: full opacity and sized to match X's header buttons (Subscribe/More);
   sits left of the "..." menu.
   The header row is 20px tall: X's own caret keeps only ~19px in flow and paints its 35px
   hover circle absolutely with -8px margins. Our 28px buttons would stretch that row to 33px,
   and since the control lands ~400ms after the post paints, every post below it jumped 13px -
   a fast scroller's click landed on the wrong post. Same trick as X: 28px tall, -4px block
   margins, so the control's layout height is the row's 20px and inserting it moves nothing. */
.${CONFIG.postControlClass}.xa-ctl-inline{position:static;display:inline-flex;align-items:center;
  height:28px;margin:-4px 8px -4px 0;align-self:center}
.${CONFIG.postControlClass}.xa-ctl-inline .xa-ctl-trigger{opacity:1;font-size:14px;padding:7px 16px}
.${CONFIG.postControlClass}.xa-ctl-inline .xa-ctl-options{padding:7px 8px}
/* The media viewer's side panel is narrow; a full-size control pushes the author name out. */
.${CONFIG.postControlClass}.xa-ctl-inline.xa-ctl-compact .xa-ctl-trigger{font-size:13px;padding:4px 10px}
.${CONFIG.postControlClass}.xa-ctl-inline.xa-ctl-compact .xa-ctl-options{padding:4px 6px}
/* Absolute fallback (no header caret found): visible overlay below the header row. */
.${CONFIG.postControlClass}:not(.xa-ctl-inline){position:absolute;top:52px;right:10px;z-index:50}
.${CONFIG.postControlClass}:not(.xa-ctl-inline) .xa-ctl-trigger{opacity:.96;pointer-events:auto}
article[data-testid="tweet"]:hover > .${CONFIG.postControlClass}:not(.xa-ctl-inline) .xa-ctl-trigger,
article[role="article"]:hover > .${CONFIG.postControlClass}:not(.xa-ctl-inline) .xa-ctl-trigger,
article:hover > .${CONFIG.postControlClass}:not(.xa-ctl-inline) .xa-ctl-trigger,
.${CONFIG.postControlClass}:not(.xa-ctl-inline) .xa-ctl-trigger[disabled]{opacity:1;pointer-events:auto}
@media (prefers-color-scheme:dark){
  .xa-ctl-menu{background:#0f1419;border-color:#2f3336}
  .xa-ctl-item{color:#e7e9ea}
  .xa-ctl-item:hover{background:#16202b;color:#1d9bf0}
  .xa-ctl-sep{background:rgba(231,233,234,.14)}
}
#${CONFIG.toastId}{position:fixed;right:20px;bottom:74px;z-index:99999;max-width:280px;
  padding:12px 14px;border-radius:12px;background:rgba(15,20,25,.95);color:#fff;
  font:500 13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  box-shadow:0 6px 24px rgba(0,0,0,.35);opacity:0;transform:translateY(8px);transition:opacity .2s,transform .2s}
#${CONFIG.toastId}.show{opacity:1;transform:none}
#${CONFIG.toastId}.error{background:#b00020}
.xa-modal-backdrop{position:fixed;inset:0;z-index:100001;display:flex;align-items:center;justify-content:center;
  padding:20px;overflow:auto;background:rgba(0,0,0,.62);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.xa-modal{width:min(480px,100%);padding:20px;border-radius:16px;background:#fff;color:#0f1419;
  box-sizing:border-box;max-height:calc(100vh - 40px);overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;
  box-shadow:0 20px 70px rgba(0,0,0,.45)}.xa-modal h2{margin:0 0 8px;font-size:20px}
.xa-modal p{margin:0 0 14px;color:#536471}.xa-modal label{display:block;margin:12px 0 5px;font-weight:650}
.xa-modal input,.xa-modal textarea,.xa-modal select{box-sizing:border-box;width:100%;padding:10px 11px;
  border:1px solid #cfd9de;border-radius:9px;background:#fff;color:#0f1419;font:inherit}
.xa-modal textarea{min-height:82px;resize:vertical}.xa-modal-actions{display:flex;justify-content:flex-end;gap:9px;margin-top:18px}
.xa-modal button{padding:9px 14px;border:0;border-radius:999px;font:inherit;font-weight:650;font-size:14px;line-height:1;cursor:pointer}
.xa-modal-cancel{background:#eff3f4;color:#0f1419}.xa-modal-submit,.xa-modal-open{background:#1d9bf0;color:#fff}
.xa-modal-open{display:inline-flex;align-items:center;padding:9px 14px;border-radius:999px;
  font:650 14px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;text-decoration:none}
.xa-share-url{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}.xa-share-status{min-height:20px}
.xa-recent-links{display:flex;flex-direction:column;gap:10px;margin-top:12px}.xa-recent-link{padding:12px;border:1px solid #cfd9de;border-radius:12px}
.xa-recent-link-title{font-weight:700;font-size:15px;overflow-wrap:anywhere}.xa-recent-link-meta{margin-top:2px;color:#536471;font-size:13px;overflow-wrap:anywhere}
.xa-recent-link-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px}.xa-recent-link-actions button,.xa-recent-link-actions a{padding:8px 12px;border:0;border-radius:999px;background:#eff3f4;color:#0f1419;font:inherit;font-weight:650;font-size:13px;line-height:1;text-decoration:none;cursor:pointer}
.xa-recent-link-actions button:disabled{opacity:.5;cursor:default}.xa-recent-link-actions .primary{background:#1d9bf0;color:#fff}
.xa-recent-link-actions .danger{margin-left:auto;background:transparent;color:#b00020}.xa-recent-link-actions .danger:hover{background:rgba(244,33,46,.1)}.xa-recent-link-actions .danger[data-armed]{background:#f4212e;color:#fff}
.xa-recent-expired{margin-top:4px}.xa-recent-expired>summary{padding:6px 2px;color:#536471;font-weight:650;cursor:pointer}
.xa-recent-expired-body{display:flex;flex-direction:column}.xa-recent-link.expired{display:flex;align-items:center;gap:12px;padding:9px 2px;border:0;border-top:1px solid #eff3f4;border-radius:0}
.xa-recent-link.expired .xa-recent-link-text{flex:1;min-width:0}.xa-recent-link.expired .xa-recent-link-title{font-size:14px;font-weight:600;color:#536471;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.xa-recent-link.expired .xa-recent-link-meta{font-size:12px}.xa-recent-link.expired .xa-recent-link-actions{flex-wrap:nowrap;margin-top:0}
.xa-recent-link-actions .xa-recent-remove,.xa-recent-link.expired .xa-recent-link-actions a{padding:6px 10px;background:transparent;color:#536471;font-size:12px}
.xa-recent-link.expired .xa-recent-link-actions a{color:#1d9bf0}.xa-recent-link-actions button:hover,.xa-recent-link-actions a:hover{filter:brightness(.95)}
.xa-recent-expired-body>.xa-recent-remove{align-self:flex-end;margin-top:6px;padding:6px 10px;background:transparent;color:#536471;font-size:12px}
.xa-receipt-grid{display:grid;grid-template-columns:1fr auto;gap:6px 14px;margin:14px 0}.xa-receipt-grid dt{color:#536471}.xa-receipt-grid dd{margin:0;font-weight:700;text-align:right}
.xa-receipt-location{padding:9px;border-radius:8px;background:#eff3f4;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere}
.xa-receipt-status{font-weight:700}.xa-receipt-status.warning,.xa-receipt-action-status.error{color:#b00020}.xa-receipt-action-status.warning{color:#b00020}.xa-receipt-details{margin-top:10px}.xa-receipt-details[open]{max-height:min(42vh,360px);overflow:auto;overscroll-behavior:contain}.xa-receipt-actions{flex-wrap:wrap}
.xa-strict-summary{margin:8px 0;padding-left:20px}.xa-strict-summary li{margin:4px 0}
.xa-strict-detail-list{margin:6px 0;padding-left:20px;font-size:13px}.xa-strict-detail-list li{margin:3px 0}
.xa-strict-ship{background:#f4212e;color:#fff}
.xa-strict-copy{background:#eff3f4;color:#0f1419}
@media (prefers-color-scheme:dark){.xa-modal{background:#15202b;color:#e7e9ea}.xa-modal p{color:#8b98a5}
  .xa-modal input,.xa-modal textarea,.xa-modal select{background:#1f2733;color:#e7e9ea;border-color:#536471}
  .xa-modal-cancel{background:#273340;color:#e7e9ea}.xa-receipt-location{background:#273340}.xa-receipt-grid dt{color:#8b98a5}
  .xa-recent-link{border-color:#38444d}.xa-recent-link-meta{color:#8b98a5}.xa-recent-link-actions button,.xa-recent-link-actions a{background:#273340;color:#e7e9ea}
  .xa-recent-link-actions .primary{background:#1d9bf0;color:#fff}.xa-recent-link-actions .danger{background:transparent;color:#f4212e}.xa-recent-link-actions .danger[data-armed]{background:#f4212e;color:#fff}
  .xa-recent-expired>summary,.xa-recent-link.expired .xa-recent-link-title{color:#8b98a5}.xa-recent-link.expired{border-top-color:#38444d}
  .xa-recent-link-actions .xa-recent-remove,.xa-recent-expired-body>.xa-recent-remove{background:transparent;color:#8b98a5}.xa-recent-link.expired .xa-recent-link-actions a{background:transparent;color:#1d9bf0}}
`;
    (document.head || document.documentElement).appendChild(s);
  }

  function showToast(msg, { error = false, sticky = false } = {}) {
    ensureStyle();
    let t = document.getElementById(CONFIG.toastId);
    if (!t) {
      t = document.createElement('div');
      t.id = CONFIG.toastId;
      t.setAttribute('role', 'status');
      t.setAttribute('aria-live', 'polite');
      t.setAttribute('aria-atomic', 'true');
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.toggle('error', error);
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (callback) => setTimeout(callback, 0);
    raf(() => t.classList.add('show'));
    if (t._timer) clearTimeout(t._timer);
    if (!sticky) {
      t._timer = setTimeout(() => t.classList.remove('show'), error ? 6000 : 3500);
    }
  }

  function hideToast() {
    const toast = document.getElementById(CONFIG.toastId);
    if (!toast) return;
    if (toast._timer) clearTimeout(toast._timer);
    toast.classList.remove('show');
  }

  function showShareResult(created, { copied = false } = {}) {
    const viewUrl = safeUrl(created && created.viewUrl);
    if (!viewUrl) throw new Error('Share service returned an invalid public link.');
    ensureStyle();
    // A recipient opens the shared copy (raw video and some local media are left out), so
    // its own verdict is the one to show here, not the local capture's.
    const sharedVerdict =
      created && created.sharedModel ? captureVerdict(created.sharedModel) : null;
    const incompleteText =
      sharedVerdict && !sharedVerdict.complete
        ? `Incomplete (shared capsule) — ${sharedVerdict.summary}`
        : '';
    const receipt = document.querySelector('.xa-capture-receipt');
    if (receipt) {
      // Copy for AI reads this, so a copy made after the share carries the link (#104).
      receipt._xaShare = created;
      const verdictEl = receipt.querySelector('.xa-receipt-status');
      if (incompleteText && verdictEl) {
        verdictEl.classList.add('warning');
        verdictEl.textContent = incompleteText;
      }
      const status = receipt.querySelector('.xa-receipt-action-status');
      status.classList.remove('error');
      status.textContent = copied
        ? 'AI readable link created and copied.'
        : 'AI readable link created. Automatic copy was blocked; use the link below.';
      let link = receipt.querySelector('.xa-receipt-share-link');
      if (!link) {
        link = document.createElement('a');
        link.className = 'xa-receipt-share-link';
        link.target = '_blank';
        link.rel = 'noopener';
        receipt.querySelector('.xa-receipt-details').after(link);
      }
      link.href = viewUrl;
      link.textContent = viewUrl;
      return;
    }
    const existing = document.querySelector('.xa-share-result');
    if (existing) existing.remove();

    const backdrop = document.createElement('div');
    backdrop.className = 'xa-modal-backdrop xa-share-result';
    const modal = document.createElement('div');
    modal.className = 'xa-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'xa-share-title');
    const title = document.createElement('h2');
    title.id = 'xa-share-title';
    title.textContent = 'AI readable link ready';
    const status = document.createElement('p');
    status.className = 'xa-share-status';
    status.textContent = copied
      ? 'Copied to your clipboard.'
      : 'Chrome could not copy automatically. Use Copy link below.';
    const verdict = document.createElement('p');
    verdict.className = 'xa-receipt-status warning';
    verdict.textContent = incompleteText;
    const label = document.createElement('label');
    label.setAttribute('for', 'xa-share-url');
    label.textContent = 'AI readable link';
    const input = document.createElement('input');
    input.id = 'xa-share-url';
    input.className = 'xa-share-url';
    input.type = 'text';
    input.readOnly = true;
    input.value = viewUrl;
    const actions = document.createElement('div');
    actions.className = 'xa-modal-actions';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'xa-modal-cancel';
    closeButton.textContent = 'Close';
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'xa-share-copy';
    copyButton.textContent = 'Copy link';
    const openLink = document.createElement('a');
    openLink.className = 'xa-modal-open';
    openLink.href = viewUrl;
    openLink.target = '_blank';
    openLink.rel = 'noopener';
    openLink.textContent = 'Open link';
    actions.append(closeButton, copyButton, openLink);
    modal.append(title, status, ...(incompleteText ? [verdict] : []), label, input, actions);
    backdrop.appendChild(modal);

    const close = () => backdrop.remove();
    closeButton.addEventListener('click', close);
    copyButton.addEventListener('click', async () => {
      try {
        await copyText(viewUrl);
        status.textContent = 'Copied to your clipboard.';
      } catch {
        input.focus();
        input.select();
        status.textContent = 'Copy was blocked. The link is selected; press Ctrl+C.';
      }
    });
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });
    document.body.appendChild(backdrop);
    input.focus();
    input.select();
  }

  function showRecentShareLinks() {
    ensureStyle();
    const existing = document.querySelector('.xa-recent-links-modal');
    if (existing) existing.remove();
    const records = getShareLinks();
    const backdrop = document.createElement('div');
    backdrop.className = 'xa-modal-backdrop xa-recent-links-modal';
    const modal = document.createElement('section');
    modal.className = 'xa-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'xa-recent-links-title');
    const title = document.createElement('h2');
    title.id = 'xa-recent-links-title';
    title.textContent = 'Recent AI readable links';
    const intro = document.createElement('p');
    intro.textContent = records.length
      ? 'Links are stored on this browser profile.'
      : 'No AI readable links have been created from this browser profile yet.';
    const list = document.createElement('div');
    list.className = 'xa-recent-links';
    let expiredOpen = false;

    const button = (label, className, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (className) b.className = className;
      b.addEventListener('click', onClick);
      return b;
    };

    const activeRow = (record) => {
      const viewUrl = safeUrl(record.viewUrl);
      const markdownUrl = safeUrl(record.markdownUrl);
      const item = document.createElement('article');
      item.className = 'xa-recent-link';
      const itemTitle = document.createElement('div');
      itemTitle.className = 'xa-recent-link-title';
      itemTitle.textContent = record.title || 'X capture';
      const meta = document.createElement('div');
      meta.className = 'xa-recent-link-meta';
      meta.textContent = [
        record.expiresAt ? `Expires ${relativeTimeFromNow(record.expiresAt)}` : 'Unknown expiry',
        shareSourceHandle(record.sourceUrl),
      ]
        .filter(Boolean)
        .join(' · ');
      if (record.expiresAt) meta.title = `Expires ${readableUtcTime(record.expiresAt)}`;
      const actions = document.createElement('div');
      actions.className = 'xa-recent-link-actions';
      const copy = button('Copy link', 'primary', async () => {
        try {
          await copyText(viewUrl);
          showToast('AI readable link copied.');
        } catch {
          showToast('Copy blocked. Open the link and copy from the address bar.', {
            error: true,
          });
        }
      });
      const open = document.createElement('a');
      open.href = viewUrl || '#';
      open.target = '_blank';
      open.rel = 'noopener';
      open.textContent = 'Open';
      const copyMd = button('Copy .md link', '', async () => {
        try {
          await copyText(markdownUrl);
          showToast('Markdown link copied.');
        } catch {
          showToast('Copy blocked.', { error: true });
        }
      });
      copyMd.disabled = !markdownUrl;
      let disarmTimer = null;
      const del = button('Delete', 'danger', async () => {
        // A second click confirms, not window.confirm: a native dialog raised from the
        // extension's isolated world blocks the whole tab and no automation can answer it.
        if (!del.dataset.armed) {
          del.dataset.armed = '1';
          del.textContent = 'Confirm delete';
          disarmTimer = setTimeout(disarm, 5000);
          return;
        }
        disarm();
        del.disabled = true;
        try {
          await deleteSharedCapsule(record);
          showToast('AI readable link deleted.');
          render();
        } catch (error) {
          del.disabled = false;
          showToast(`Delete failed: ${error.message}`, { error: true });
        }
      });
      del.title = 'Deletes the link on the share server. This cannot be undone.';
      const disarm = () => {
        clearTimeout(disarmTimer);
        delete del.dataset.armed;
        del.textContent = 'Delete';
      };
      actions.append(copy, open, copyMd, del);
      item.append(itemTitle, meta, actions);
      return item;
    };

    // An expired link's content is already gone from the share server, so its copy/open
    // actions only lead to a 410 notice. Offer the original post and a local remove instead.
    const expiredRow = (record) => {
      const item = document.createElement('article');
      item.className = 'xa-recent-link expired';
      const text = document.createElement('div');
      text.className = 'xa-recent-link-text';
      const itemTitle = document.createElement('div');
      itemTitle.className = 'xa-recent-link-title';
      itemTitle.textContent = record.title || 'X capture';
      const meta = document.createElement('div');
      meta.className = 'xa-recent-link-meta';
      meta.textContent = [
        `Expired ${relativeTimeFromNow(record.expiresAt)}`,
        shareSourceHandle(record.sourceUrl),
      ]
        .filter(Boolean)
        .join(' · ');
      meta.title = `Expired ${readableUtcTime(record.expiresAt)}`;
      text.append(itemTitle, meta);
      const actions = document.createElement('div');
      actions.className = 'xa-recent-link-actions';
      const sourceUrl = safeUrl(record.sourceUrl);
      if (sourceUrl) {
        const original = document.createElement('a');
        original.href = sourceUrl;
        original.target = '_blank';
        original.rel = 'noopener';
        original.textContent = 'Original post';
        actions.appendChild(original);
      }
      const remove = button('Remove', 'xa-recent-remove', () => {
        forgetShareLink(record.id);
        render();
      });
      remove.title = 'Removes it from this list. The share server already deleted the content.';
      actions.appendChild(remove);
      item.append(text, actions);
      return item;
    };

    const render = () => {
      list.textContent = '';
      const current = getShareLinks();
      if (!current.length) {
        const empty = document.createElement('p');
        empty.textContent =
          'Create an AI readable link from a SourceCapsule export to see it here.';
        list.appendChild(empty);
        return;
      }
      const active = current.filter((record) => !shareLinkExpired(record));
      const expired = current.filter((record) => shareLinkExpired(record));
      if (!active.length) {
        const none = document.createElement('p');
        none.textContent = 'No active links. Create one from any post.';
        list.appendChild(none);
      }
      active.forEach((record) => list.appendChild(activeRow(record)));
      if (!expired.length) return;
      const section = document.createElement('details');
      section.className = 'xa-recent-expired';
      section.open = expiredOpen || !active.length;
      section.addEventListener('toggle', () => {
        expiredOpen = section.open;
      });
      const summary = document.createElement('summary');
      summary.textContent = `Expired (${expired.length})`;
      const clear = button('Remove all expired', 'xa-recent-remove', () => {
        setShareLinks(getShareLinks().filter((record) => !shareLinkExpired(record)));
        render();
      });
      const body = document.createElement('div');
      body.className = 'xa-recent-expired-body';
      body.append(...expired.map(expiredRow), clear);
      section.append(summary, body);
      list.appendChild(section);
    };

    const actions = document.createElement('div');
    actions.className = 'xa-modal-actions';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'xa-modal-cancel';
    closeButton.textContent = 'Close';
    actions.appendChild(closeButton);
    modal.append(title, intro, list, actions);
    backdrop.appendChild(modal);
    const close = () => backdrop.remove();
    closeButton.addEventListener('click', close);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });
    render();
    document.body.appendChild(backdrop);
    closeButton.focus();
  }

  function setReceiptActionStatus(message, { error = false } = {}) {
    const status = document.querySelector('.xa-capture-receipt .xa-receipt-action-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('error', error);
  }

  /**
   * Ship-blocker modal: shown when strict export mode detects dead-ends in the
   * finished model. Blocks the download until the user either explicitly confirms
   * ("Ship it anyway") or cancels. Returns a Promise&lt;boolean&gt; - true = proceed,
   * false = cancel.
   *
   * The whole point of this modal is to make silent bad exports impossible. So it
   * lists exactly what would ship broken, in the categories the user actually
   * cares about (quotes + media), and offers a one-click "Copy diagnostic bundle"
   * button so users can paste a reproducible report when reporting the issue.
   */
  function confirmShipDespiteIncomplete({ model, assessment, debugJson = '', onRetry = null }) {
    if (typeof document === 'undefined') return Promise.resolve(true);
    ensureStyle();
    hideToast();
    document.querySelector('.xa-strict-gate')?.remove();
    const summaryRows = (a) => {
      const c = a.counts;
      const rows = [];
      if (c.quotePermalinkMissing)
        rows.push(
          `<li><strong>${c.quotePermalinkMissing}</strong> embedded post(s) with no canonical permalink (only the author profile link would be usable).</li>`
        );
      if (c.quoteContentMissing)
        rows.push(
          `<li><strong>${c.quoteContentMissing}</strong> embedded post(s) whose content couldn't be captured (private, deleted, or fetch failed).</li>`
        );
      if (c.imageFetchFailed)
        rows.push(
          `<li><strong>${c.imageFetchFailed}</strong> image(s) detected but not embedded (would render as "Image unavailable").</li>`
        );
      if (c.videoNothingCaptured)
        rows.push(
          `<li><strong>${c.videoNothingCaptured}</strong> video(s) with neither video bytes nor a poster still (would render as "Video unavailable").</li>`
        );
      return rows.join('');
    };
    const detailRows = (a) => {
      const details = a.blockers
        .slice(0, 20)
        .map((b) => `<li>${escapeHtml(b.summary)}</li>`)
        .join('');
      const moreCount = Math.max(0, a.blockers.length - 20);
      return details + (moreCount ? `<li>&hellip; and ${moreCount} more.</li>` : '');
    };
    const backdrop = document.createElement('div');
    backdrop.className = 'xa-modal-backdrop xa-strict-gate';
    backdrop.innerHTML = `<section class="xa-modal" role="dialog" aria-modal="true" aria-labelledby="xa-strict-title">
<h2 id="xa-strict-title">Export is incomplete</h2>
<p>Strict export mode detected dead-ends the reader would see in the exported file. Fix or accept before shipping.</p>
<ul class="xa-strict-summary">${summaryRows(assessment)}</ul>
<details class="xa-receipt-details" open><summary>What would ship broken (<span class="xa-strict-count">${assessment.blockers.length}</span>)</summary><ul class="xa-strict-detail-list">${detailRows(assessment)}</ul></details>
<p class="xa-receipt-action-status" aria-live="polite"></p>
<div class="xa-modal-actions">
  ${onRetry ? '<button type="button" class="xa-strict-retry">Retry recovery</button>' : ''}
  <button type="button" class="xa-strict-copy">Copy diagnostic bundle</button>
  <button type="button" class="xa-modal-cancel">Cancel export</button>
  <button type="button" class="xa-modal-submit xa-strict-ship">Ship it anyway</button>
</div>
</section>`;
    document.body.appendChild(backdrop);
    const status = backdrop.querySelector('.xa-receipt-action-status');
    const setStatus = (msg, isError) => {
      if (!status) return;
      status.textContent = msg;
      status.classList.toggle('warning', !!isError);
    };
    return new Promise((resolve) => {
      const close = (result) => {
        document.removeEventListener('keydown', onKeyDown, true);
        backdrop.remove();
        resolve(result);
      };
      const onKeyDown = (event) => {
        if (event.key === 'Escape') close(false);
      };
      backdrop.querySelector('.xa-modal-cancel').addEventListener('click', () => close(false));
      backdrop.querySelector('.xa-strict-ship').addEventListener('click', () => close(true));
      backdrop.querySelector('.xa-strict-copy').addEventListener('click', async () => {
        try {
          const bundle = buildDiagnosticBundle(model, assessment, {
            debugJsonLength: debugJson ? debugJson.length : 0,
          });
          await copyText(bundle);
          setStatus('Diagnostic bundle copied to clipboard.');
        } catch (error) {
          setStatus(`Copy failed: ${error.message}`, true);
        }
      });
      const retryBtn = backdrop.querySelector('.xa-strict-retry');
      if (retryBtn && onRetry) {
        retryBtn.addEventListener('click', async () => {
          const buttons = Array.from(backdrop.querySelectorAll('button'));
          buttons.forEach((b) => (b.disabled = true));
          setStatus('Retrying incomplete items...');
          try {
            const fresh = await onRetry((done, total) =>
              setStatus(
                total
                  ? `Retrying failed downloads... ${done}/${total}`
                  : 'Retrying incomplete items...'
              )
            );
            if (fresh) assessment = fresh;
            if (assessment.verdict === 'clean') {
              // Everything recovered - proceed with the export as a clean ship.
              close(true);
              return;
            }
            backdrop.querySelector('.xa-strict-summary').innerHTML = summaryRows(assessment);
            backdrop.querySelector('.xa-strict-detail-list').innerHTML = detailRows(assessment);
            const count = backdrop.querySelector('.xa-strict-count');
            if (count) count.textContent = String(assessment.blockers.length);
            setStatus(
              `Still incomplete: ${assessment.blockers.length} item(s) could not be recovered.`,
              true
            );
          } catch (error) {
            setStatus(`Retry failed: ${error.message}`, true);
          } finally {
            buttons.forEach((b) => (b.disabled = false));
          }
        });
      }
      document.addEventListener('keydown', onKeyDown, true);
      backdrop.querySelector('.xa-modal-cancel').focus();
    });
  }

  function showCaptureReceipt({
    model,
    debugJson = '',
    savedLocation = '',
    videosPreservedOffline,
    onShare,
  }) {
    ensureStyle();
    hideToast();
    document.querySelector('.xa-capture-receipt')?.remove();
    const stats = archiveStats(model);
    const imageMedia = stats.media.filter((item) => item.type === 'image');
    const imagesCaptured = imageMedia.filter((item) => item.embedded).length;
    const imagesMissing = imageMedia.filter((item) => item.missing).length;
    const posts = model.thread ? model.thread.capturedPosts : 1;
    const savedOfflineVideos = Number.isFinite(videosPreservedOffline)
      ? videosPreservedOffline
      : stats.videosPreservedOffline;
    // Same verdict as the capsule's Status line (#91). The media rows above stay as detail:
    // a poster-only video is listed there but is not a gap.
    const gaps = captureVerdict(model);
    const complete = gaps.complete;
    const clipboardMarkdown = () => {
      const created = backdrop._xaShare;
      if (created && created.sharedModel && created.publicMedia) {
        return renderLlmMarkdown(created.sharedModel, '', {
          mediaFiles: created.publicMedia,
          sharedLink: true,
          share: shareMetadataFromCreated(created),
        });
      }
      return renderLlmMarkdown(model, debugJson, {
        pastedCopy: true,
        savedLocation,
        share: created ? shareMetadataFromCreated(created) : null,
      });
    };
    const backdrop = document.createElement('div');
    backdrop.className = 'xa-modal-backdrop xa-capture-receipt';
    backdrop.innerHTML = `<section class="xa-modal" role="dialog" aria-modal="true" aria-labelledby="xa-receipt-title"><h2 id="xa-receipt-title">Capture saved</h2>${
      savedLocation
        ? `<p>Saved to</p><div class="xa-receipt-location">${escapeHtml(savedLocation)}</div>`
        : ''
    }<dl class="xa-receipt-grid"><dt>Posts captured</dt><dd>${escapeHtml(posts)}</dd><dt>Polls captured</dt><dd>${stats.polls}</dd><dt>Images</dt><dd>${imagesCaptured} captured · ${imagesMissing} missing</dd><dt>Videos preserved offline</dt><dd>${savedOfflineVideos}</dd><dt>Video posters captured</dt><dd>${stats.videoPostersCaptured}</dd><dt>Incomplete media</dt><dd>${stats.incompleteMedia}</dd><dt>Recovered long-form Notes</dt><dd>${stats.recoveredNotes}</dd>${
      stats.quoteTombstones
        ? `<dt>Quoted posts gone on X</dt><dd>${stats.quoteTombstones}</dd>`
        : ''
    }${
      stats.quoteChainsUnfollowed
        ? `<dt>Quote chains cut short</dt><dd>${stats.quoteChainsUnfollowed}</dd>`
        : ''
    }</dl><p class="xa-receipt-status ${complete ? '' : 'warning'}">${
      complete
        ? `Complete — no capture gaps detected${
            stats.quoteTombstones
              ? `; ${stats.quoteTombstones} quoted post(s) already gone on X`
              : ''
          }`
        : `Incomplete — ${escapeHtml(gaps.summary)}`
    }</p><details class="xa-receipt-details" ${complete ? '' : 'open'}><summary>Capture details</summary><ul>${
      stats.warnings.length
        ? stats.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')
        : '<li>No capture warnings.</li>'
    }</ul></details><p class="xa-receipt-action-status" aria-live="polite"></p><div class="xa-modal-actions xa-receipt-actions"><button type="button" class="xa-receipt-copy">Copy for AI</button>${
      typeof onShare === 'function'
        ? '<button type="button" class="xa-receipt-share">Create AI readable link</button>'
        : ''
    }<button type="button" class="xa-modal-cancel">Done</button></div></section>`;
    const done = backdrop.querySelector('.xa-modal-cancel');
    const close = () => {
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') close();
    };
    done.addEventListener('click', close);
    backdrop.querySelector('.xa-receipt-copy').addEventListener('click', async () => {
      try {
        await copyText(clipboardMarkdown());
        setReceiptActionStatus('Clean Markdown copied for AI.');
      } catch (error) {
        setReceiptActionStatus(`Copy failed: ${error.message}`, { error: true });
      }
    });
    const shareButton = backdrop.querySelector('.xa-receipt-share');
    if (shareButton) {
      shareButton.addEventListener('click', async () => {
        shareButton.disabled = true;
        setReceiptActionStatus('Preparing AI readable link confirmation...');
        try {
          await onShare();
        } catch (error) {
          setReceiptActionStatus(`Local save is safe. AI readable link failed: ${error.message}`, {
            error: true,
          });
        } finally {
          shareButton.disabled = false;
        }
      });
    }
    document.addEventListener('keydown', onKeyDown, true);
    document.body.appendChild(backdrop);
    done.focus();
    return backdrop;
  }

  function promptCaptureOptions({ share = false, saveLocal = false, initial = null } = {}) {
    ensureStyle();
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'xa-modal-backdrop';
      backdrop.innerHTML = `<form class="xa-modal" role="dialog" aria-modal="true" aria-labelledby="xa-modal-title">
        <h2 id="xa-modal-title">${
          share
            ? saveLocal
              ? 'Save + create AI readable link'
              : 'Create AI readable link'
            : 'Add context'
        }</h2>
        <p>${
          share
            ? `${saveLocal ? 'A local library copy is saved first. ' : ''}This creates an unlisted public AI-readable capsule. Anyone with the link can view it. Full video files are not uploaded.`
            : 'Optional: record why this source matters so you and your agents remember later.'
        }</p>
        <label for="xa-note">Why are you saving this?</label>
        <textarea id="xa-note" maxlength="2000" placeholder="Example: Compare this with our Malaysia pricing research"></textarea>
        <label for="xa-tags">Tags</label>
        <input id="xa-tags" maxlength="300" placeholder="fintech, malaysia, pricing">
        ${
          share
            ? `<label for="xa-expiry">Link expires after</label><select id="xa-expiry">${CONFIG.share.expiryDays
                .map(
                  (days) =>
                    `<option value="${days}" ${days === CONFIG.share.defaultExpiryDays ? 'selected' : ''}>${days} day${days === 1 ? '' : 's'}</option>`
                )
                .join('')}</select>`
            : ''
        }
        <div class="xa-modal-actions"><button type="button" class="xa-modal-cancel">Cancel</button><button type="submit" class="xa-modal-submit">${share ? (saveLocal ? 'Save + create link' : 'Create link') : 'Continue'}</button></div>
      </form>`;
      const form = backdrop.querySelector('form');
      const note = backdrop.querySelector('#xa-note');
      const tags = backdrop.querySelector('#xa-tags');
      // Prefill with what an earlier save already recorded, so choosing only an expiry
      // cannot overwrite the note and tags with empty values.
      if (initial) {
        note.value = String(initial.note || '');
        tags.value = normalizeTags(initial.tags).join(', ');
      }
      const finish = (value) => {
        document.removeEventListener('keydown', onKeyDown, true);
        backdrop.remove();
        resolve(value);
      };
      const onKeyDown = (event) => {
        if (event.key === 'Escape') finish(null);
      };
      backdrop.querySelector('.xa-modal-cancel').addEventListener('click', () => finish(null));
      backdrop.addEventListener('click', (event) => {
        if (event.target === backdrop) finish(null);
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const expiry = backdrop.querySelector('#xa-expiry');
        finish({
          note: note.value,
          tags: normalizeTags(tags.value),
          expiryDays: expiry ? Number(expiry.value) : undefined,
        });
      });
      document.addEventListener('keydown', onKeyDown, true);
      document.body.appendChild(backdrop);
      note.focus();
    });
  }

  function showFolderPickerPrompt() {
    ensureStyle();
    const old = document.querySelector('.xa-folder-picker-prompt');
    if (old) old.remove();
    const backdrop = document.createElement('div');
    backdrop.className = 'xa-modal-backdrop xa-folder-picker-prompt';
    backdrop.innerHTML = `<section class="xa-modal" role="dialog" aria-modal="true" aria-labelledby="xa-folder-title"><h2 id="xa-folder-title">Change export folder</h2><p>Chrome requires a click on this page before it can open the folder picker.</p><div class="xa-modal-actions"><button type="button" class="xa-modal-cancel">Cancel</button><button type="button" class="xa-modal-submit">Choose folder</button></div></section>`;
    const close = () => backdrop.remove();
    backdrop.querySelector('.xa-modal-cancel').addEventListener('click', close);
    backdrop.querySelector('.xa-modal-submit').addEventListener('click', async () => {
      const button = backdrop.querySelector('.xa-modal-submit');
      button.disabled = true;
      const handle = await getRootDir({ forcePick: true });
      close();
      showToast(
        handle
          ? `Export folder set: ${handle.name}`
          : lastFolderPickerError || 'Export folder unchanged',
        { error: !handle }
      );
    });
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });
    document.body.appendChild(backdrop);
    backdrop.querySelector('.xa-modal-submit').focus();
  }

  // ===========================================================================
  // PROGRESSIVE MEDIA HARVEST
  // ---------------------------------------------------------------------------
  // X lazy-loads and VIRTUALIZES long content: at any instant only a window of
  // tweet media exists in the DOM, and scrolling past it dumps it again. So a
  // single extraction at the end misses most media. Instead we scroll through
  // and snapshot every `pbs.twimg.com/media/` image as it appears, keyed by the
  // owning tweet's status id, then merge that harvest back into the model.
  // ===========================================================================
  const harvestedMedia = new Map(); // url -> { url, ownerStatusId, alt, y }
  const harvestedTweets = new Map(); // status id -> { tweet: detached clone, y }
  const harvestedVideoCandidates = [];
  const harvestedVideoUrls = new Set();
  const capturedNetworkVideoCandidates = [];
  const capturedNetworkVideoUrls = new Set();
  // Full long-form ("note") text passively captured from GraphQL responses X's own web
  // app already fetched (TweetDetail etc.). Keyed by immutable status id, so unlike video
  // candidate URLs (which expire and are page-scoped) this survives SPA navigations.
  const capturedNoteTweets = new Map(); // status id -> { id, text, urls: [entity urls] }
  const CAPTURED_NOTE_TWEETS_MAX = 300;
  // Passive index of parent-post -> quoted-post refs harvested from the same GraphQL
  // payloads X's own web app already downloaded to render the thread. This is what
  // lets us recover a quoted tweet's canonical permalink even when both the DOM and
  // syndication drop the reference (a periodic X regression, see the "Alex Prompter"
  // thread export that produced 3 dead quote cards). Keyed by parent status id ->
  // { quotedId, quotedHandle }. Survives SPA navigations, capped like note tweets.
  const capturedQuotedRefs = new Map();
  const CAPTURED_QUOTED_REFS_MAX = 600;
  // Whole posts read from the same payloads: text, author, media, links, and the ids of the
  // post each one answers and quotes. X refuses the by-id lookup with HTTP 403 since
  // December 2026, so this is what rebuilds a reply's parent (#121). Keyed by status id.
  const capturedTweets = new Map();
  const CAPTURED_TWEETS_MAX = 1000;
  // Reply ids passively inventoried from SearchTimeline responses X fetched for its own
  // Latest-search UI. These let the reply probe distinguish a DOM miss from a reply whose
  // identity X never delivered at all. Keyed by `<conversationId>:<statusId>`.
  const capturedSearchTimelineReplies = new Map();
  const CAPTURED_SEARCH_TIMELINE_REPLIES_MAX = 5000;
  const networkCaptureDiagnostics = {
    installed: false,
    mode: 'not-installed',
    unsafeWindowAvailable: false,
    directInstalled: false,
    injectedInstalled: false,
    responsesSeen: 0,
    interestingResponses: 0,
    messages: 0,
    candidates: 0,
    noteTweets: 0,
    quotedRefs: 0,
    tweets: 0,
    searchTimelineReplies: 0,
    truncatedResponses: 0,
    lastTruncatedUrl: '',
    // Responses the page-side tee shed over its rate cap (cumulative, reported by it).
    bridgeDropped: 0,
    // GraphQL responses read from X's streamed SSR scripts on a direct load (#110).
    ssrPayloads: 0,
    errors: [],
    lastUrls: [],
  };
  const networkCapturePayloadSignatures = new Set();
  let pageScriptVideoCandidatesScanned = false;
  let nudgedVideoPlayers = new WeakSet();
  let capturedImageUrls = new Set(); // urls already placed in the current model

  function resetMediaState() {
    // An export that never scrolls must not inherit the last one's stop (#101).
    lastForceLoadStop = null;
    harvestedMedia.clear();
    harvestedTweets.clear();
    harvestedVideoCandidates.length = 0;
    harvestedVideoUrls.clear();
    pageScriptVideoCandidatesScanned = false;
    nudgedVideoPlayers = new WeakSet();
    capturedImageUrls = new Set();
    // Per-export cache: a stale payload from a previous export must never leak
    // into this one (the same post can gain/lose media between exports).
    syndicationSuccessCache.clear();
    resetPostFrames();
    capturedNetworkVideoCandidates.forEach((candidate) => rememberVideoCandidate(candidate, 0));
  }

  function clearCapturedNetworkVideoCandidates() {
    capturedNetworkVideoCandidates.length = 0;
    capturedNetworkVideoUrls.clear();
    networkCaptureDiagnostics.responsesSeen = 0;
    networkCaptureDiagnostics.interestingResponses = 0;
    networkCaptureDiagnostics.messages = 0;
    networkCaptureDiagnostics.candidates = 0;
    networkCaptureDiagnostics.truncatedResponses = 0;
    networkCaptureDiagnostics.lastTruncatedUrl = '';
    networkCaptureDiagnostics.lastUrls = [];
    networkCapturePayloadSignatures.clear();
    // X may replaceState while hydrating a direct load, which lands here. The SSR stream
    // never repeats, so put back what it delivered for the page still showing.
    replaySsrStreamPayloads();
  }

  function rememberNetworkCaptureUrl(url) {
    if (!url) return;
    const value = String(url);
    const list = networkCaptureDiagnostics.lastUrls;
    if (list[list.length - 1] === value) return;
    list.push(value);
    if (list.length > 8) list.shift();
  }

  function recordNetworkCaptureError(error) {
    const message = error && error.message ? error.message : String(error || 'unknown error');
    networkCaptureDiagnostics.errors.push(message);
    if (networkCaptureDiagnostics.errors.length > 8) networkCaptureDiagnostics.errors.shift();
  }
  function markImageCaptured(url) {
    if (url) capturedImageUrls.add(url);
  }
  function absY(el) {
    const r = el.getBoundingClientRect && el.getBoundingClientRect();
    return r ? r.top + (window.scrollY || 0) : 0;
  }

  /** Snapshot all tweet-media images currently in the DOM into the harvest map. */
  /**
   * Decide which tweet (if any) an image's media belongs to. An image is a
   * tweet's own media ONLY if it is inside a tweetPhoto AND its nearest tweet is
   * either a genuine EMBEDDED tweet (wrapped in simpleTweet) or the page's
   * primary post. The Article's main wrapper is an article[data-testid="tweet"]
   * whose first status link is the FIRST embedded tweet's id, so attributing the
   * article's own infographics by nearest-tweet wrongly stuffs them into that
   * tweet's card. Returning '' keeps article images in the body instead.
   */
  function mediaOwnerStatusId(img) {
    // Old client: div[data-testid="tweetPhoto"]. Nov 2026 client (#110): the photo link
    // `a[href*="/photo/"]`, and an embedded post sits in an embedded-tweet-frame.
    if (!img.closest('div[data-testid="tweetPhoto"], a[href*="/photo/"]')) return '';
    const ownerTweet = closestAny(img, CONFIG.selectors.tweet);
    if (!ownerTweet) return '';
    const sid = tweetStatusId(ownerTweet);
    if (!sid) return '';
    const isEmbedded = !!ownerTweet.closest(
      'div[data-testid="simpleTweet"], div[data-slot="embedded-tweet-frame"]'
    );
    const isPrimaryPost = sid === currentStatusId();
    return isEmbedded || isPrimaryPost ? sid : '';
  }

  function harvestMediaNow() {
    const column = pick(document, CONFIG.selectors.primaryColumn, { quiet: true }) || document.body;
    topLevelTweetEls(document).forEach((tweet) => {
      const statusId = tweetStatusId(tweet);
      if (!statusId) return;
      const clone = tweet.cloneNode(true);
      if (hasThreadBoundaryBefore(tweet, column)) clone.setAttribute(THREAD_BOUNDARY_FLAG, '1');
      clone.querySelectorAll(`.${CONFIG.postControlClass}`).forEach((control) => control.remove());
      const y = absY(tweet);
      const existing = harvestedTweets.get(statusId);
      if (
        !existing ||
        elementTextPreview(clone).length >= elementTextPreview(existing.tweet).length
      ) {
        harvestedTweets.set(statusId, { tweet: clone, y: existing ? Math.min(existing.y, y) : y });
      }
    });
    document.querySelectorAll('img').forEach((img) => {
      const src = img.currentSrc || img.src || '';
      if (!src.includes('pbs.twimg.com/media/')) return;
      const url = highResImageUrl(src);
      const ownerStatusId = mediaOwnerStatusId(img);
      if (harvestedMedia.has(url)) {
        // Re-seen: backfill a better owner id if the first sighting (mid-load)
        // could not resolve one. Prevents images leaking out of their tweet.
        const existing = harvestedMedia.get(url);
        if (!existing.ownerStatusId && ownerStatusId) existing.ownerStatusId = ownerStatusId;
        return;
      }
      harvestedMedia.set(url, {
        url,
        ownerStatusId,
        alt: img.alt || '',
        y: absY(img),
        ...imageDimensions(img),
      });
    });
    harvestVideoCandidatesNow();
  }

  function rememberVideoCandidate(candidate, y = 0) {
    if (!candidate || !candidate.url || harvestedVideoUrls.has(candidate.url)) return;
    harvestedVideoUrls.add(candidate.url);
    harvestedVideoCandidates.push({ ...candidate, y: Math.round(Number(y) || 0) });
  }

  function rememberNetworkVideoCandidate(candidate, meta = {}) {
    if (!candidate || !candidate.url || capturedNetworkVideoUrls.has(candidate.url)) return;
    capturedNetworkVideoUrls.add(candidate.url);
    const record = {
      ...candidate,
      source: candidate.source || `network:${meta.transport || 'unknown'}`,
      captureUrl: meta.url || '',
      capturedAt: new Date().toISOString(),
    };
    capturedNetworkVideoCandidates.push(record);
    rememberVideoCandidate(record, 0);
  }

  /**
   * Pull full long-form ("note") tweet texts out of a captured GraphQL response body.
   * X's own web app receives the complete note text in TweetDetail/TweetResultByRestId
   * payloads (`result.note_tweet.note_tweet_results.result.text`) - data the browser
   * already downloaded for the user; we just stop throwing it away. Returns
   * [{ id, text, urls }] where `urls` are the note's t.co entity urls for linkification.
   */
  function noteTweetsFromCapturedBody(body) {
    const raw = String(body || '').trim();
    if (!raw || (raw[0] !== '{' && raw[0] !== '[') || !/note_tweet/.test(raw)) return [];
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return [];
    }
    const out = [];
    const seen = new Set();
    const walk = (item) => {
      if (!item || typeof item !== 'object') return;
      if (Array.isArray(item)) {
        item.forEach(walk);
        return;
      }
      if (item.note_tweet && typeof item.note_tweet === 'object') {
        // GraphQL shape; tolerate the note object carrying `text` directly too.
        const noteResult =
          (item.note_tweet.note_tweet_results && item.note_tweet.note_tweet_results.result) ||
          item.note_tweet;
        const id = String(item.rest_id || (item.legacy && item.legacy.id_str) || '');
        const text = noteResult && typeof noteResult.text === 'string' ? noteResult.text : '';
        if (id && text && !seen.has(id)) {
          seen.add(id);
          const urls =
            noteResult.entity_set && Array.isArray(noteResult.entity_set.urls)
              ? noteResult.entity_set.urls
              : [];
          out.push({ id, text, urls });
        }
      }
      Object.keys(item).forEach((key) => walk(item[key]));
    };
    walk(data);
    return out;
  }

  function rememberCapturedNoteTweet(note) {
    if (!note || !note.id || !note.text) return;
    const existing = capturedNoteTweets.get(note.id);
    if (existing && existing.text.length >= note.text.length) return;
    if (!existing && capturedNoteTweets.size >= CAPTURED_NOTE_TWEETS_MAX) {
      const oldest = capturedNoteTweets.keys().next().value;
      capturedNoteTweets.delete(oldest);
    }
    capturedNoteTweets.set(note.id, note);
    networkCaptureDiagnostics.noteTweets = capturedNoteTweets.size;
  }

  function getCapturedNoteTweet(statusId) {
    const id = String(statusId || '');
    const record = capturedTweets.get(id);
    return capturedNoteTweets.get(id) || (record && record.note) || null;
  }

  /**
   * Every readable post in a captured GraphQL body, as capturedTweets records (#121).
   * Reads X's December 2026 shape (`details`, `media_entities2`, `reply_to_results`) and the
   * older `legacy` one. Stubs with no text or author are skipped.
   *
   * X sends thinner copies of a post beside the whole one, and those drop links to other
   * posts. So a link that is present is always true, but a missing one only means "none" on
   * a whole copy (`full`), and for replies only on one that is not a quote inside another
   * post (`replyKnown`).
   */
  function tweetRecordsFromCapturedBody(body) {
    const raw = String(body || '').trim();
    if (!raw || (raw[0] !== '{' && raw[0] !== '[') || !/full_text/.test(raw)) return [];
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return [];
    }
    const out = [];
    const idOf = (results) => {
      const result = (results && results.result && (results.result.tweet || results.result)) || {};
      return String((results && results.rest_id) || result.rest_id || '');
    };
    const read = (item, nested) => {
      const legacy = item.legacy || {};
      const details = item.details || {};
      const id = String(item.rest_id || '');
      const text = String(details.full_text || legacy.full_text || '');
      const userResult = item.core && item.core.user_results && item.core.user_results.result;
      const handle = screenNameFromUserResult(userResult);
      if (!/^\d+$/.test(id) || !text || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) return;
      const user = userResult.user || userResult;
      // The signed-in reader may follow a protected account. The public lookup never returned
      // those posts, so they must not reach a shareable capsule through this path either.
      if ((user.privacy && user.privacy.protected) || (user.legacy && user.legacy.protected))
        return;
      const noteResult =
        item.note_tweet &&
        ((item.note_tweet.note_tweet_results && item.note_tweet.note_tweet_results.result) ||
          item.note_tweet);
      const noteText = noteResult && typeof noteResult.text === 'string' ? noteResult.text : '';
      const legacyMedia =
        (legacy.extended_entities && legacy.extended_entities.media) ||
        (legacy.entities && legacy.entities.media);
      const list = (...values) => values.find((v) => Array.isArray(v) && v.length) || [];
      const created = Number(details.created_at_ms);
      const full = item.__isTweetResult === 'Tweet' || !!legacy.full_text;
      out.push({
        id,
        full,
        replyKnown: full && !nested,
        text,
        name: (user.core && user.core.name) || (user.legacy && user.legacy.name) || '',
        handle,
        avatar:
          (user.avatar && user.avatar.image_url) ||
          (user.legacy && user.legacy.profile_image_url_https) ||
          '',
        createdAt: safeIsoTime(created > 0 ? created : legacy.created_at || ''),
        media: list(item.media_entities2, legacyMedia),
        urls: list(item.url_entities, legacy.entities && legacy.entities.urls),
        note: noteText
          ? { id, text: noteText, urls: list(noteResult.entity_set && noteResult.entity_set.urls) }
          : null,
        previewOnly: !!item.note_tweet && !noteText,
        replyId: String(
          legacy.in_reply_to_status_id_str ||
            (item.reply_to_results && item.reply_to_results.rest_id) ||
            ''
        ),
        replyHandle: String(
          legacy.in_reply_to_screen_name ||
            screenNameFromUserResult(
              item.reply_to_user_results && item.reply_to_user_results.result
            )
        ),
        quotedId:
          String(legacy.quoted_status_id_str || '') ||
          idOf(item.quoted_status_result || item.quoted_tweet_results),
        hasCard: !!item.card,
      });
    };
    const walk = (item, nested) => {
      if (!item || typeof item !== 'object') return;
      if (Array.isArray(item)) {
        item.forEach((child) => walk(child, nested));
        return;
      }
      if (item.rest_id && item.core) read(item, nested);
      Object.keys(item).forEach((key) => walk(item[key], nested || /quoted_/.test(key)));
    };
    walk(data, false);
    return out;
  }

  /** Content only accumulates: a thin or partial later copy never erases what is held. */
  function rememberCapturedTweet(record) {
    if (!record || !record.id) return;
    const old = capturedTweets.get(record.id);
    let merged = record;
    if (old) {
      const longer = (a, b) => ((b || '').length > (a || '').length ? b : a);
      merged = { ...old };
      ['text', 'media', 'urls'].forEach((key) => (merged[key] = longer(old[key], record[key])));
      ['name', 'avatar', 'createdAt', 'replyId', 'replyHandle', 'quotedId', 'card'].forEach(
        (key) => (merged[key] = old[key] || record[key])
      );
      ['full', 'replyKnown', 'hasCard', 'previewOnly'].forEach(
        (key) => (merged[key] = old[key] || record[key])
      );
      merged.note =
        old.note && record.note
          ? longer(old.note.text, record.note.text) === old.note.text
            ? old.note
            : record.note
          : old.note || record.note;
      if (merged.note) merged.previewOnly = false;
      // Re-inserting keeps a post that is still on screen away from the eviction end.
      capturedTweets.delete(record.id);
    } else if (capturedTweets.size >= CAPTURED_TWEETS_MAX) {
      capturedTweets.delete(capturedTweets.keys().next().value);
    }
    capturedTweets.set(record.id, merged);
    networkCaptureDiagnostics.tweets = capturedTweets.size;
  }

  /**
   * A captured post in the shape the by-id lookup returned, so every pass reads both alike.
   * Like that payload it carries ONE level of quoted_tweet; the chain pass takes it further.
   */
  function capturedTweetPayload(record, { withQuote = true } = {}) {
    let text = record.text;
    if (record.media.length) {
      // The link to a post's own media trails its text and is in no entity list.
      const known = new Set(record.urls.map((u) => u && u.url));
      for (;;) {
        const tail = /\s*(https:\/\/t\.co\/\w+)\s*$/.exec(text);
        if (!tail || known.has(tail[1])) break;
        text = text.slice(0, tail.index);
      }
    }
    const quoted = withQuote && record.quotedId ? capturedTweets.get(record.quotedId) : null;
    return {
      __typename: 'Tweet',
      id_str: record.id,
      text,
      created_at: record.createdAt,
      user: {
        name: record.name,
        screen_name: record.handle,
        profile_image_url_https: record.avatar,
      },
      entities: { urls: record.urls },
      mediaDetails: record.media,
      ...(record.note || record.previewOnly ? { note_tweet: { id: record.id } } : {}),
      capturedNote: record.note,
      cardUnread: capturedCardUnread(record),
      ...(record.card ? { capturedCard: JSON.parse(JSON.stringify(record.card)) } : {}),
      textComplete: record.full && !record.previewOnly,
      replyUnknown: !record.replyId && !record.replyKnown,
      in_reply_to_status_id_str: record.replyId,
      in_reply_to_screen_name: record.replyHandle,
      ...(quoted ? { quoted_tweet: capturedTweetPayload(quoted, { withQuote: false }) } : {}),
    };
  }

  /** A poll or card whose contents the page data omits, with no link in the text to stand in. */
  function capturedCardUnread(record) {
    return (
      record.hasCard &&
      !record.card &&
      !record.urls.some((u) => u && !isStatusPermalink(u.expanded_url))
    );
  }

  /**
   * Nothing left to read: no poll or link card, or its contents are held. X draws a poll's
   * choices before its votes line, so a poll with neither total nor status is not finished.
   */
  function capturedCardRead(record) {
    const card = record.card;
    if (!card) return !record.hasCard;
    return card.kind !== 'poll' || !!(card.totalVotes || card.status);
  }

  /** Whether the page data settles what this post quotes: the quoted post itself, or none. */
  function capturedQuoteSettled(record) {
    return record.quotedId ? capturedTweets.has(record.quotedId) : record.full;
  }

  /** Enough page data to cross-check a post: a whole copy, its quote held, no unread card. */
  function capturedPostSettled(record) {
    return record.full && capturedQuoteSettled(record) && !capturedCardUnread(record);
  }

  /**
   * One post by id: from the page's own data when that is complete, else from `fetchTweet`,
   * else from X's own page for the post in a hidden frame. If all fail, page data that
   * satisfies `enough` still answers, and otherwise the failure is thrown as before.
   * `wanted` is what makes the frame worth opening when `enough` would settle for less.
   * The page data names a poll or link card without its contents, so a post with one asks
   * the lookup first.
   */
  async function lookupTweet(id, fetchTweet, enough, wanted = enough) {
    const key = String(id || '');
    const usable = (record) => !!record && enough(record);
    const complete = (record) =>
      usable(record) && wanted(record) && !record.previewOnly && capturedPostSettled(record);
    let record = capturedTweets.get(key);
    if (complete(record) && capturedCardRead(record)) return capturedTweetPayload(record);
    try {
      return await fetchTweet(id);
    } catch (error) {
      // A 404 is X saying the post is gone, so there is no page to open.
      if (!complete(record) && !(error && error.status === 404)) {
        await openMissingPost(key, complete);
        record = capturedTweets.get(key);
      }
      if (usable(record)) return capturedTweetPayload(record);
      throw error;
    }
  }

  // --- Missing posts through X's own post page (#121) ---
  // X answers the public by-id lookup with 403 and sends a page only part of a conversation.
  // Its post page still works, so a hidden same-origin frame opens it and X's own app fetches
  // the post with whatever session the reader has. This script, running in that frame, passes
  // the responses up (relayFromPostFrame). A frame that stays empty means "not fetched",
  // never that the post is gone.
  const POST_FRAME_NAME = 'sourcecapsule-post-frame';
  const POST_FRAME_SOURCE = `${APP}:post-frame`;
  // Set by the browser bootstrap in the top window. Null in Node, where nothing can load.
  let loadMissingPost = null;
  let relayPostFrame = false;
  let postFrames = { tried: new Set(), startedAt: 0, silent: 0 };

  function resetPostFrames() {
    postFrames = { tried: new Set(), startedAt: 0, silent: 0 };
  }

  /** Open one missing post at most once per export. Never throws: the caller re-reads the map. */
  async function openMissingPost(id, satisfied) {
    const limits = CONFIG.postFrame;
    const state = postFrames;
    if (!loadMissingPost || !/^\d+$/.test(id) || state.tried.has(id)) return;
    if (state.silent >= limits.maxSilent) return;
    if (!state.startedAt) state.startedAt = Date.now();
    if (Date.now() - state.startedAt > limits.budgetMs) return;
    state.tried.add(id);
    try {
      const delivered = await loadMissingPost(id, () => satisfied(capturedTweets.get(id)));
      state.silent = delivered ? 0 : state.silent + 1;
      if (!delivered) warn('X showed nothing for post', id, 'in the hidden frame');
    } catch (error) {
      state.silent += 1;
      warn('could not open post', id, 'in the hidden frame -', error.message);
    }
  }

  /**
   * Keep only the posts a frame's response holds. tweetRecordsFromCapturedBody drops protected
   * accounts; the note and quote-ref readers do not, so they never see a frame's response.
   */
  function absorbPostFramePayload(payload) {
    if (!validateNetworkCapturePayload(payload) || payload.type !== 'response') return 0;
    const records = tweetRecordsFromCapturedBody(payload.body);
    records.forEach((record) => {
      rememberCapturedTweet(record);
      if (record.note) rememberCapturedNoteTweet(record.note);
    });
    return records.length;
  }

  /** A poll or link card the page data only names, read from the post as X rendered it. */
  function readRenderedCard(doc, id) {
    const record = capturedTweets.get(id);
    if (!record || capturedCardRead(record)) return;
    const article = pickAll(doc, CONFIG.selectors.tweet).find((el) => tweetStatusId(el) === id);
    if (!article) return;
    const quoteEls = findQuotedTweetEls(article);
    const url = `https://x.com/${record.handle}/status/${id}`;
    const card =
      extractPollBlock(article, quoteEls, url) || extractLinkCard(article, quoteEls, url);
    // A link the text already holds needs only the card's title, so wait until X draws it.
    // A poll read too early stays as a fallback and only a poll replaces it.
    if (card && (card.kind === 'poll' || card.title || capturedCardUnread(record))) {
      if (record.card && card.kind !== 'poll') return;
      record.card = card;
    }
  }

  /** Load X's page for one post in a hidden frame. Resolves to the number of posts delivered. */
  async function loadPostInFrame(id, satisfied, limits = CONFIG.postFrame) {
    const frame = document.createElement('iframe');
    frame.name = POST_FRAME_NAME;
    frame.src = `/i/status/${id}`;
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    // Inside the viewport and full size: X does not render a frame that is off screen.
    frame.style.cssText =
      'position:fixed;left:0;top:0;width:900px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1';
    let delivered = 0;
    let detailAt = 0;
    let doneAt = 0;
    const onMessage = (event) => {
      if (event.source !== frame.contentWindow || event.origin !== location.origin) return;
      const data = event.data;
      if (!data || data.source !== POST_FRAME_SOURCE) return;
      delivered += absorbPostFramePayload(data.payload);
      if (/TweetDetail/i.test((data.payload && data.payload.url) || '')) detailAt = Date.now();
    };
    window.addEventListener('message', onMessage);
    try {
      const startedAt = Date.now();
      document.body.appendChild(frame);
      while (Date.now() - startedAt < limits.timeoutMs) {
        await sleep(limits.pollMs);
        try {
          readRenderedCard(frame.contentDocument, id);
        } catch {
          /* the frame is between documents */
        }
        const now = Date.now();
        if (satisfied()) {
          // The conversation usually brings the next post up as well, which saves a frame.
          doneAt = doneAt || now;
          if (detailAt || now - doneAt >= limits.detailMs) break;
        } else if (detailAt && now - detailAt >= limits.settleMs) break;
      }
    } finally {
      window.removeEventListener('message', onMessage);
      frame.remove();
    }
    return delivered;
  }

  /** In the hidden frame: hand a response to the page that opened it instead of keeping it. */
  function relayFromPostFrame(payload) {
    window.parent.postMessage({ source: POST_FRAME_SOURCE, payload }, location.origin);
    return [];
  }

  /**
   * Walk a captured GraphQL body (TweetDetail, TweetResultByRestId, etc.) and pull out
   * every parent -> quoted-tweet relation the payload exposes. X's web app receives the
   * full quoted_status_result for every rendered post; when the DOM later virtualizes
   * away the quote's status anchor, this passive capture still has the ids we need to
   * rebuild a permalink. Returns [{ parentId, quotedId, quotedHandle }] triples.
   *
   * Handles both legacy REST-ish shapes (`t.quoted_status_id_str` +
   * `t.quoted_status.user.screen_name`) and the GraphQL result shape
   * (`t.quoted_status_result.result.core.user_results.result.legacy.screen_name`).
   */
  /**
   * The handle of a GraphQL `user_results.result`. X moved screen_name from the user's
   * `legacy` block to `result.core`; read the newest shape first and fall back.
   */
  function screenNameFromUserResult(userResult) {
    const user = (userResult && (userResult.user || userResult)) || {};
    return String(
      (user.core && user.core.screen_name) || (user.legacy && user.legacy.screen_name) || ''
    );
  }

  function quotedRefsFromCapturedBody(body) {
    const raw = String(body || '').trim();
    if (!raw || (raw[0] !== '{' && raw[0] !== '[')) return [];
    if (!/quoted_status/.test(raw)) return [];
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return [];
    }
    const out = [];
    const seen = new Set();
    const record = (parentId, quotedId, quotedHandle) => {
      const pid = String(parentId || '');
      const qid = String(quotedId || '');
      if (!/^\d+$/.test(pid) || !/^\d+$/.test(qid)) return;
      const handle = String(quotedHandle || '').replace(/^@/, '');
      if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) return;
      const key = `${pid}->${qid}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ parentId: pid, quotedId: qid, quotedHandle: handle });
    };
    const walk = (item) => {
      if (!item || typeof item !== 'object') return;
      if (Array.isArray(item)) {
        item.forEach(walk);
        return;
      }
      const legacy = item.legacy || item;
      const parentId =
        item.rest_id || legacy.id_str || (item.legacy && item.legacy.id_str) || item.id_str || '';
      // GraphQL shape: quoted_status_result.result carries its own rest_id + core.user_results.
      // X's Nov 2026 client names it quoted_tweet_results (#110).
      const quotedResults = item.quoted_status_result || item.quoted_tweet_results;
      const gqResult =
        quotedResults &&
        quotedResults.result &&
        (quotedResults.result.tweet || quotedResults.result);
      if (gqResult) {
        const qLegacy = gqResult.legacy || {};
        const qId = gqResult.rest_id || qLegacy.id_str || '';
        record(
          parentId,
          qId,
          screenNameFromUserResult(gqResult.core && gqResult.core.user_results?.result)
        );
      }
      // Legacy shape (syndication-ish): quoted_status_id_str + quoted_status.user.screen_name.
      if (legacy.quoted_status_id_str) {
        const quotedStatus = item.quoted_status;
        const qHandle =
          (quotedStatus && quotedStatus.user && quotedStatus.user.screen_name) ||
          screenNameFromUserResult(
            quotedStatus && quotedStatus.core && quotedStatus.core.user_results?.result
          );
        record(parentId, legacy.quoted_status_id_str, qHandle);
      }
      Object.keys(item).forEach((key) => walk(item[key]));
    };
    walk(data);
    return out;
  }

  function rememberCapturedQuotedRef(ref) {
    if (!ref || !ref.parentId || !ref.quotedId) return;
    const existing = capturedQuotedRefs.get(ref.parentId);
    // First one wins per parent; parent posts only quote a single tweet, so a later
    // sighting from a different payload should carry the same data anyway.
    if (existing) return;
    if (capturedQuotedRefs.size >= CAPTURED_QUOTED_REFS_MAX) {
      const oldest = capturedQuotedRefs.keys().next().value;
      capturedQuotedRefs.delete(oldest);
    }
    capturedQuotedRefs.set(ref.parentId, {
      quotedId: ref.quotedId,
      quotedHandle: ref.quotedHandle || '',
    });
    networkCaptureDiagnostics.quotedRefs = capturedQuotedRefs.size;
  }

  function getCapturedQuotedRef(parentStatusId) {
    return capturedQuotedRefs.get(String(parentStatusId || '')) || null;
  }

  /** Full long-form ("note") text hanging off a GraphQL tweet result, if X sent one. */
  function replyNoteTextFromResult(result) {
    const note = result && result.note_tweet;
    if (!note || typeof note !== 'object') return '';
    const inner = (note.note_tweet_results && note.note_tweet_results.result) || note;
    return String((inner && (inner.text || inner.full_text)) || '');
  }

  /**
   * Media LINKS for a reply out of a GraphQL `legacy` block. Unlike the DOM path this
   * can name the actual MP4, so a video reply keeps both a playable source and a poster.
   * Still links only - the archive never downloads reply media bytes.
   */
  function replyMediaLinksFromLegacy(legacy) {
    const media =
      (legacy && legacy.extended_entities && legacy.extended_entities.media) ||
      (legacy && legacy.entities && legacy.entities.media) ||
      [];
    if (!Array.isArray(media)) return [];
    const links = [];
    const seen = new Set();
    media.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const poster = safeUrl(item.media_url_https || item.media_url || '');
      const type = String(item.type || 'photo');
      if (type === 'photo') {
        const url = poster && highResImageUrl(poster);
        if (url && !seen.has(url)) {
          seen.add(url);
          links.push({ type: 'image', url, permalink: safeUrl(item.expanded_url || '') || '' });
        }
        return;
      }
      // Bitrate-sorted variants: the highest-bitrate MP4 is the archival one.
      const variants = (item.video_info && item.video_info.variants) || [];
      const best = (Array.isArray(variants) ? variants : [])
        .filter((variant) => variant && /mp4/i.test(String(variant.content_type || '')))
        .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0];
      const url = safeUrl((best && best.url) || '') || poster;
      if (!url || seen.has(url)) return;
      seen.add(url);
      links.push({
        type: type === 'animated_gif' ? 'gif' : 'video',
        url,
        poster: poster || '',
      });
    });
    return links;
  }

  function searchTimelineReplyRecordsFromCapturedBody(body) {
    const raw = String(body || '').trim();
    if (!raw || (raw[0] !== '{' && raw[0] !== '[') || !/conversation_id_str/.test(raw)) {
      return [];
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    const records = new Map();
    const seen = new Set();
    const visit = (value) => {
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      const legacy = value.legacy && typeof value.legacy === 'object' ? value.legacy : null;
      const id = String(value.rest_id || (legacy && legacy.id_str) || '');
      const conversationId = String((legacy && legacy.conversation_id_str) || '');
      if (/^\d+$/.test(id) && /^\d+$/.test(conversationId)) {
        const userResult =
          value.core &&
          value.core.user_results &&
          value.core.user_results.result &&
          (value.core.user_results.result.user || value.core.user_results.result);
        const userLegacy = (userResult && userResult.legacy) || {};
        // X moved screen_name/name out of the user's `legacy` block and into
        // `user_results.result.core`. Live capture returned empty handles for every
        // reply until this fallback existed; check both, newest shape first.
        const userCore = (userResult && userResult.core) || {};
        const handle = screenNameFromUserResult(userResult);
        const displayName = String(userCore.name || userLegacy.name || '');
        // GraphQL delivers reply bodies with &, <, > HTML-encoded, exactly like
        // syndication does. Live archive Markdown showed "-&gt;" inside real replies.
        // X's Nov 2026 client (#110) moved text and time into `details`, the parent into
        // `reply_to_results`, and media into `media_entities2`. Read both shapes.
        const details = value.details && typeof value.details === 'object' ? value.details : {};
        const previewText = decodeBasicEntities(
          (legacy && (legacy.full_text || legacy.text)) || details.full_text || ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        // A long reply arrives as a truncated `full_text` plus the real body in
        // `note_tweet`. The note always wins; otherwise the archive would store an
        // ellipsis where the reply's actual content should be.
        const noteText = decodeBasicEntities(replyNoteTextFromResult(value) || '')
          .replace(/\s+/g, ' ')
          .trim();
        const text = noteText || previewText;
        const unavailable = /Tombstone|Unavailable/i.test(String(value.__typename || ''));
        const existing = records.get(id);
        // Same rule as mergeReplyArchiveRecords: longer text wins, and a field that
        // already holds content is never replaced by an empty one.
        const textWins = !existing || text.length > String(existing.text || '').length;
        if (textWins || (!existing.handle && handle)) {
          const prior = existing || {};
          const bestHandle = handle || prior.handle || '';
          records.set(id, {
            ...prior,
            id,
            conversationId,
            handle: bestHandle,
            displayName: displayName || prior.displayName || '',
            url: bestHandle
              ? `https://x.com/${bestHandle}/status/${id}`
              : `https://x.com/i/web/status/${id}`,
            text: textWins ? text.slice(0, REPLY_ARCHIVE_TEXT_MAX) : prior.text,
            truncated: textWins ? !noteText && /[…]$/.test(previewText) : Boolean(prior.truncated),
            createdAt:
              safeIsoTime((legacy && legacy.created_at) || '') ||
              (Number(details.created_at_ms) > 0
                ? new Date(Number(details.created_at_ms)).toISOString()
                : '') ||
              prior.createdAt ||
              '',
            parentId:
              String(
                (legacy && legacy.in_reply_to_status_id_str) ||
                  (value.reply_to_results && value.reply_to_results.rest_id) ||
                  ''
              ) ||
              prior.parentId ||
              '',
            mediaLinks: mergeReplyMediaLinks(
              prior.mediaLinks,
              replyMediaLinksFromLegacy(
                Array.isArray(value.media_entities2) && value.media_entities2.length
                  ? { extended_entities: { media: value.media_entities2 } }
                  : legacy
              )
            ),
            unavailable,
            unavailableReason: unavailable ? String(value.__typename || 'unavailable') : '',
          });
        }
      }
      Object.values(value).forEach(visit);
    };
    visit(parsed);
    return Array.from(records.values());
  }

  function rememberCapturedSearchTimelineReply(record) {
    if (!record || !/^\d+$/.test(record.id) || !/^\d+$/.test(record.conversationId)) return;
    const key = `${record.conversationId}:${record.id}`;
    const existing = capturedSearchTimelineReplies.get(key) || {};
    if (
      !existing.id &&
      capturedSearchTimelineReplies.size >= CAPTURED_SEARCH_TIMELINE_REPLIES_MAX
    ) {
      capturedSearchTimelineReplies.delete(capturedSearchTimelineReplies.keys().next().value);
    }
    // Merge by the archive's own rule: longer text wins and a populated field is never
    // overwritten by an empty one (a later truncated preview must not clobber a note).
    const [merged] = mergeReplyArchiveRecords(existing.id ? [existing] : [], [record]);
    capturedSearchTimelineReplies.set(key, { ...merged, seenAt: new Date().toISOString() });
    networkCaptureDiagnostics.searchTimelineReplies = capturedSearchTimelineReplies.size;
  }

  function getCapturedSearchTimelineReplies(conversationId) {
    const root = String(conversationId || '');
    return Array.from(capturedSearchTimelineReplies.values()).filter(
      (record) => record.conversationId === root
    );
  }

  /** Full note text -> paragraph blocks (escaped, t.co urls linkified, \n-split). */
  function noteTweetParagraphBlocks(note) {
    let html = escapeHtml(decodeBasicEntities(String(note.text || '').trim()));
    (note.urls || []).forEach((u) => {
      if (!u || !u.url) return;
      const dest = safeUrl(u.expanded_url || u.url);
      const label = escapeHtml(u.display_url || u.expanded_url || u.url);
      const link = dest ? `<a href="${escapeHtml(dest)}">${label}</a>` : label;
      html = html.split(escapeHtml(u.url)).join(link);
    });
    return html
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => ({ kind: 'paragraph', html: line }));
  }

  /**
   * Swap a truncated quote's preview paragraphs for the captured full note text.
   * Non-paragraph blocks (media, nested quotes, cards) are kept; the full text is
   * inserted where the preview text sat. Returns true when the quote was upgraded.
   */
  function recoverQuoteNoteText(quote, note) {
    if (!quote || !quote.truncated || !note || !note.text) return false;
    const kept = (quote.blocks || []).filter((b) => b.kind !== 'paragraph');
    quote.blocks = [...noteTweetParagraphBlocks(note), ...kept];
    quote.truncated = false;
    quote.noteRecovered = true;
    return true;
  }

  function videoCandidatesFromCapturedBody(body, source = 'network') {
    const out = [];
    const seen = new Set();
    videoCandidatesFromJsonText(body, source).forEach((candidate) =>
      addVideoCandidate(out, seen, candidate)
    );
    videoCandidatesFromText(body, `${source}:text`).forEach((candidate) =>
      addVideoCandidate(out, seen, candidate)
    );
    return sortVideoCandidates(out);
  }

  function validateNetworkCapturePayload(payload) {
    if (!payload || typeof payload !== 'object' || payload.source !== `${APP}:network-capture`)
      return false;
    if (payload.contractVersion !== undefined && payload.contractVersion !== 1) return false;
    if (!['installed', 'response'].includes(payload.type)) return false;
    if (typeof payload.transport !== 'string' || payload.transport.length > 100) return false;
    if (payload.type === 'installed') return true;
    if (
      typeof payload.body !== 'string' ||
      payload.body.length > CONFIG.video.networkCaptureMaxChars
    )
      return false;
    if (typeof payload.url !== 'string' || payload.url.length > 4096) return false;
    return true;
  }

  function networkCaptureSignature(payload) {
    const body = payload.body || '';
    // GraphQL envelopes often have identical prefixes/suffixes and similar
    // lengths while differing in the middle. Hash the full bounded body so a
    // distinct quote/media response is never mistaken for a duplicate.
    let hash = 0x811c9dc5;
    for (let i = 0; i < body.length; i++) {
      hash ^= body.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return `${payload.url}|${body.length}|${(hash >>> 0).toString(16)}`;
  }

  function handleNetworkCapturePayload(payload) {
    if (!validateNetworkCapturePayload(payload)) return [];
    networkCaptureDiagnostics.messages += 1;
    if (payload.type === 'installed') {
      networkCaptureDiagnostics.installed = true;
      networkCaptureDiagnostics.injectedInstalled = true;
      const extensionBridge = payload.transport === 'extension-main';
      if (extensionBridge && typeof payload.folderPickerAvailable === 'boolean') {
        extensionFolderPickerSupport = payload.folderPickerAvailable;
      }
      networkCaptureDiagnostics.mode = extensionBridge
        ? 'extension-main'
        : networkCaptureDiagnostics.directInstalled
          ? 'unsafeWindow+injected'
          : 'injected';
      return [];
    }
    if (payload.type === 'response' && Number.isFinite(payload.dropped)) {
      networkCaptureDiagnostics.bridgeDropped = Math.max(
        networkCaptureDiagnostics.bridgeDropped,
        payload.dropped
      );
    }
    const signature = networkCaptureSignature(payload);
    if (networkCapturePayloadSignatures.has(signature)) return [];
    networkCapturePayloadSignatures.add(signature);
    if (networkCapturePayloadSignatures.size > 200) {
      networkCapturePayloadSignatures.delete(networkCapturePayloadSignatures.values().next().value);
    }
    if (payload.type !== 'response') return [];
    if (relayPostFrame) return relayFromPostFrame(payload);
    networkCaptureDiagnostics.responsesSeen += 1;
    rememberNetworkCaptureUrl(payload.url || '');
    if (payload.truncated === true) {
      networkCaptureDiagnostics.truncatedResponses += 1;
      networkCaptureDiagnostics.lastTruncatedUrl = payload.url || '';
    }
    const source = `network:${payload.transport || 'unknown'}`;
    const candidates = videoCandidatesFromCapturedBody(payload.body || '', source);
    if (candidates.length) networkCaptureDiagnostics.candidates += candidates.length;
    candidates.forEach((candidate) =>
      rememberNetworkVideoCandidate(candidate, {
        url: payload.url || '',
        transport: payload.transport || '',
      })
    );
    if (candidates.length) {
      log('captured video candidates from network response:', candidates.length, payload.url || '');
    }
    const notes = noteTweetsFromCapturedBody(payload.body || '');
    if (notes.length) {
      notes.forEach(rememberCapturedNoteTweet);
      log('captured full long-form text for', notes.length, 'post(s) from', payload.url || '');
    }
    const quotedRefs = quotedRefsFromCapturedBody(payload.body || '');
    if (quotedRefs.length) {
      quotedRefs.forEach(rememberCapturedQuotedRef);
      log('captured quoted-post refs for', quotedRefs.length, 'parent(s) from', payload.url || '');
    }
    tweetRecordsFromCapturedBody(payload.body || '').forEach(rememberCapturedTweet);
    // "Interesting" is the signal that passive capture saw X's own data for this page,
    // which the unattended wait and its warning rely on. A plain text post carries no
    // video, note or quote, so a TweetDetail / TweetResultByRestId body counts by itself.
    if (
      candidates.length ||
      notes.length ||
      quotedRefs.length ||
      /TweetDetail|TweetResultByRestId/i.test(payload.url || '')
    ) {
      networkCaptureDiagnostics.interestingResponses += 1;
    }
    if (/SearchTimeline|TweetDetail|TweetResult/i.test(payload.url || '')) {
      const replies = searchTimelineReplyRecordsFromCapturedBody(payload.body || '');
      replies.forEach(rememberCapturedSearchTimelineReply);
      if (replies.length) {
        log('inventoried conversation ids for', replies.length, 'network-delivered post(s)');
      }
    }
    return candidates;
  }

  function onNetworkCaptureMessage(event) {
    // Only accept messages this page posted to itself (the injected bridge targets
    // location.origin), and only our tagged payloads - not arbitrary postMessage traffic.
    if (!event || event.source !== window) return;
    if (event.origin && event.origin !== location.origin) return;
    const data = event.data;
    if (!validateNetworkCapturePayload(data)) return;
    handleNetworkCapturePayload(data);
  }

  function harvestVideoCandidatesNow() {
    document.querySelectorAll(CONFIG.selectors.videoPlayer.join(',')).forEach((vp) => {
      videoCandidatesFromPlayer(vp).forEach((candidate) =>
        rememberVideoCandidate(candidate, absY(vp))
      );
    });
    if (typeof performance !== 'undefined' && performance.getEntriesByType) {
      performance.getEntriesByType('resource').forEach((entry) => {
        const url = entry && entry.name;
        if (!url || !isInterestingVideoUrl(url)) return;
        const candidate = videoCandidate(url, 'performance');
        rememberVideoCandidate(candidate, 0);
      });
    }
    harvestPageScriptVideoCandidatesOnce();
  }

  function harvestPageScriptVideoCandidatesOnce() {
    if (pageScriptVideoCandidatesScanned) return;
    pageScriptVideoCandidatesScanned = true;
    videoCandidatesFromPageScripts().forEach((candidate) => rememberVideoCandidate(candidate, 0));
  }

  function videoCandidatesFromPageScripts() {
    const out = [];
    const seen = new Set();
    document.querySelectorAll('script').forEach((script, index) => {
      const text = script.textContent || '';
      if (!isInterestingVideoUrl(text)) return;
      videoCandidatesFromText(text, `script:${index}`).forEach((candidate) =>
        addVideoCandidate(out, seen, candidate)
      );
      videoCandidatesFromJsonText(text, `script-json:${index}`).forEach((candidate) =>
        addVideoCandidate(out, seen, candidate)
      );
    });
    return sortVideoCandidates(out);
  }

  function addVideoCandidatesToBlock(block, candidates) {
    const seen = new Set((block.videoCandidates || []).map((candidate) => candidate.url));
    block.videoCandidates = block.videoCandidates || [];
    (candidates || []).forEach((candidate) => {
      if (!candidate || !candidate.url || seen.has(candidate.url)) return;
      seen.add(candidate.url);
      block.videoCandidates.push(candidate);
    });
    block.videoCandidates = sortVideoCandidates(block.videoCandidates);
    const mp4 = block.videoCandidates.find((candidate) => candidate.kind === 'mp4');
    if (mp4) block.mp4Url = mp4.url;
    block.discoverySources = block.videoCandidates
      .map((candidate) => candidate.source)
      .filter(Boolean);
  }

  function videoCandidateMatchesBlock(candidate, block) {
    if (!candidate || !block) return false;
    const candidatePosterKey = xVideoMediaKey(candidate.posterUrl);
    const blockPosterKey = xVideoMediaKey(block.posterUrl);
    if (candidatePosterKey && blockPosterKey && candidatePosterKey === blockPosterKey) return true;
    const candidateMediaKey = candidate.mediaKey && String(candidate.mediaKey);
    if (candidateMediaKey && blockPosterKey && candidateMediaKey.includes(blockPosterKey)) {
      return true;
    }
    return false;
  }

  function unambiguousVideoFallbackCandidate(candidates, unresolvedBlockCount) {
    if (unresolvedBlockCount !== 1) return null;
    const mp4s = sortVideoCandidates(candidates || []).filter(
      (candidate) => candidate.kind === 'mp4'
    );
    if (!mp4s.length) return null;
    const identities = new Set(
      mp4s.map(
        (candidate) =>
          String(candidate.mediaKey || '') || xVideoMediaKey(candidate.url) || candidate.url
      )
    );
    return identities.size === 1 ? mp4s[0] : null;
  }

  function enrichVideoCandidates(model) {
    const videos = [];
    const walk = (blocks) => {
      (blocks || []).forEach((block) => {
        if (block.kind === 'video') videos.push(block);
        else if (block.kind === 'quote' || block.kind === 'blockquote') walk(block.blocks);
      });
    };
    walk(model.blocks);
    const ordered = sortVideoCandidates(harvestedVideoCandidates);
    const used = new Set();
    videos.forEach((block) => {
      addVideoCandidatesToBlock(block, block.videoCandidates || []);
      const matched = ordered.filter(
        (candidate) => !used.has(candidate.url) && videoCandidateMatchesBlock(candidate, block)
      );
      if (matched.length) {
        addVideoCandidatesToBlock(block, matched);
        matched.forEach((candidate) => used.add(candidate.url));
      } else {
        // Never pair multiple posts/videos by array index: candidates are
        // bitrate-sorted, not DOM-ownership sorted, so that can put another
        // post's MP4 into this block. A keyless fallback is safe only when one
        // unresolved block and one logical media id remain.
        const remaining = ordered.filter((candidate) => !used.has(candidate.url));
        const unresolved = videos.filter((candidateBlock) => !candidateBlock.mp4Url).length;
        const fallback = block.mp4Url
          ? null
          : unambiguousVideoFallbackCandidate(remaining, unresolved);
        if (fallback) {
          addVideoCandidatesToBlock(block, [fallback]);
          remaining
            .filter(
              (candidate) =>
                (candidate.mediaKey || xVideoMediaKey(candidate.url)) ===
                (fallback.mediaKey || xVideoMediaKey(fallback.url))
            )
            .forEach((candidate) => used.add(candidate.url));
        }
      }
      if (!block.mp4Url) {
        const hls = (block.videoCandidates || []).find((candidate) => candidate.kind === 'hls');
        if (hls) block.hlsUrl = hls.url;
      }
    });
  }

  /** Harvested images belonging to a given tweet, not already placed. */
  function harvestedImagesForStatus(statusId) {
    const out = [];
    if (!statusId) return out;
    for (const item of harvestedMedia.values()) {
      if (item.ownerStatusId !== statusId || capturedImageUrls.has(item.url)) continue;
      capturedImageUrls.add(item.url);
      out.push({
        kind: 'image',
        url: item.url,
        alt: item.alt,
        width: item.width,
        height: item.height,
        sourceUrl: `https://x.com/i/status/${statusId}`,
      });
    }
    return out;
  }

  // Set by forceLoadMedia when it gave up before the bottom of the column (#101).
  let lastForceLoadStop = null;

  // A thread may continue past the capture only when both hold: the scroll stopped before
  // the bottom of the column, and the thread ran to the last post the scroll saw. A reply
  // from someone else or a "Discover more" heading after it means the thread ended (#101).
  function threadCutShortInfo(scrollStop, sequenceIds, candidateIds) {
    if (!scrollStop || sequenceIds.length < 2 || !candidateIds.length) return null;
    const lastId = sequenceIds[sequenceIds.length - 1];
    if (!lastId || candidateIds[candidateIds.length - 1] !== lastId) return null;
    return { reason: scrollStop.reason, lastPostId: lastId };
  }

  /**
   * Scroll the content container top-to-bottom, harvesting media at each step so
   * virtualized/lazy images are captured before they're recycled. Bounded to the
   * content (article/column) so it does not drag into the replies/comments.
   * Best-effort; never throws.
   */
  async function forceLoadMedia(container, onTick, { fromTop = false } = {}) {
    lastForceLoadStop = null;
    try {
      const scroller = document.scrollingElement || document.documentElement;
      if (!scroller) return;
      const restoreY = scroller.scrollTop;
      const startY = fromTop && container ? Math.max(0, absY(container) - 80) : restoreY;
      const viewport = window.innerHeight || 800;
      const step = Math.max(viewport * 0.8, 400);
      const docMax = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const limit = () => {
        if (!container) return docMax();
        const bottomAbs = absY(container) + container.getBoundingClientRect().height;
        return Math.max(0, Math.min(docMax(), bottomAbs - viewport + 200));
      };
      let y = startY;
      let guard = 0;
      const deadline = Date.now() + CONFIG.forceLoadMaxMs;
      if (fromTop) {
        scroller.scrollTo(0, startY);
        await sleep(150);
      }
      harvestMediaNow();
      while (y < limit() && guard < 800 && Date.now() < deadline) {
        scroller.scrollTo(0, y);
        await sleep(110);
        await nudgeVisibleVideoPlayers();
        harvestMediaNow();
        y += step;
        guard++;
        if (onTick) onTick(Math.min(99, Math.round((y / (limit() || 1)) * 100)));
      }
      if (Date.now() >= deadline) {
        warn(`forceLoadMedia timed out after ${CONFIG.forceLoadMaxMs}ms; continuing export`);
      }
      // Below this point X never mounted the column, so a thread running into it may go on.
      if (y < limit()) {
        lastForceLoadStop = { reason: Date.now() >= deadline ? 'time' : 'steps' };
      }
      scroller.scrollTo(0, limit());
      await sleep(300);
      await nudgeVisibleVideoPlayers();
      const remainingMs = Math.max(0, deadline - Date.now());
      await waitForImagesToSettle(Math.min(CONFIG.forceLoadSettleMs, remainingMs));
      harvestMediaNow();
      scroller.scrollTo(0, restoreY);
      await sleep(150);
      harvestMediaNow();
      log('harvested media urls:', harvestedMedia.size);
    } catch (e) {
      warn('forceLoadMedia failed (continuing anyway):', e.message);
    }
  }

  /**
   * Load a single visible post's media without scrolling the page away from it. A full-page
   * forceLoad scroll can unmount the clicked post under X's virtualization, so per-post
   * exports use this lighter, in-place pass: center the post, nudge its video, let images
   * settle, harvest - all while the target node stays mounted.
   */
  async function loadMediaInPlace(tweetEl) {
    try {
      if (tweetEl && typeof tweetEl.scrollIntoView === 'function') {
        tweetEl.scrollIntoView({ block: 'center' });
        await sleep(150);
      }
      harvestMediaNow();
      await nudgeVisibleVideoPlayers();
      await waitForImagesToSettle(CONFIG.forceLoadSettleMs);
      harvestMediaNow();
    } catch (e) {
      warn('loadMediaInPlace failed (continuing anyway):', e.message);
    }
  }

  /** Wait until tweet-media images have finished loading, or until maxMs. */
  async function waitForImagesToSettle(maxMs) {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      const media = Array.from(document.images || []).filter((im) =>
        (im.currentSrc || im.src || '').includes('pbs.twimg.com/media/')
      );
      const pending = media.filter((im) => !im.complete || im.naturalWidth === 0);
      if (media.length && !pending.length) return;
      await sleep(150);
    }
  }

  async function nudgeVisibleVideoPlayers() {
    const viewport = window.innerHeight || 800;
    const players = pickAll(document, CONFIG.selectors.videoPlayer).filter((vp) => {
      const box = vp.getBoundingClientRect && vp.getBoundingClientRect();
      return box && box.bottom >= 0 && box.top <= viewport && !nudgedVideoPlayers.has(vp);
    });
    for (const vp of players.slice(0, 4)) {
      try {
        nudgedVideoPlayers.add(vp);
        vp.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        const video = vp.querySelector('video');
        if (video) {
          video.preload = 'auto';
          video.muted = true;
          if (video.load) video.load();
          if (video.play) {
            try {
              const result = await withTimeout(video.play(), CONFIG.videoNudgeTimeoutMs);
              if (result && result.timedOut) {
                warn(`video player nudge timed out after ${CONFIG.videoNudgeTimeoutMs}ms`);
              }
              video.pause();
            } catch {
              // Browser autoplay policy may block this; discovery continues via DOM/performance.
            }
          }
        }
      } catch {
        // Best-effort only.
      }
    }
  }

  // ===========================================================================
  // SYNDICATION - authoritative per-tweet content for embedded/quoted tweets
  // ---------------------------------------------------------------------------
  // X's public syndication endpoint returns a tweet's real text, author, and
  // media by id. Using it for embedded tweets sidesteps the whole DOM problem
  // (virtualization, duplicate cards, image misattribution) - each quote card
  // gets exactly its own content. Pure transforms (syndicationToQuoteBlock,
  // syndicationToken) are unit-tested; the network call falls back to the
  // DOM-extracted quote on any failure.
  // ===========================================================================

  /** Token X expects on the tweet-result endpoint, derived from the id. */
  function syndicationToken(id) {
    return ((Number(id) / 1e15) * Math.PI).toString(6 ** 2).replace(/(0+|\.)/g, '');
  }

  // Successful syndication payloads for the current export run. Several layers
  // ask for the same status id (pool recovery, quote/thread/focused enrichment,
  // reply context); one network fetch serves them all. Failures are NOT cached,
  // so the repair round and the modal retry always get a fresh attempt.
  const syndicationSuccessCache = new Map();

  function fetchTweetSyndicationOnce(id) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') {
        reject(new Error('GM_xmlhttpRequest unavailable'));
        return;
      }
      const url =
        'https://cdn.syndication.twimg.com/tweet-result?id=' +
        encodeURIComponent(id) +
        '&lang=en&token=' +
        encodeURIComponent(syndicationToken(id));
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'text',
        timeout: CONFIG.fetchTimeoutMs,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) {
            try {
              resolve(JSON.parse(res.responseText));
            } catch {
              reject(new Error('syndication: bad JSON'));
            }
          } else {
            const error = new Error('syndication: HTTP ' + res.status);
            error.status = res.status;
            reject(error);
          }
        },
        onerror: () => reject(new Error('syndication: network error')),
        ontimeout: () => reject(new Error('syndication: timeout')),
      });
    });
  }

  /**
   * Retrying wrapper - EVERY quote-recovery and thread-media layer depends on
   * this endpoint, so a transient failure here used to silently degrade a quote
   * card to whatever the DOM scrape produced (often nothing). 404 is
   * authoritative (deleted/protected post): retrying cannot succeed, stop early. A 403 is X
   * refusing the lookup itself (#121): also not worth a retry, but it says nothing about the post.
   */
  async function fetchTweetSyndication(id) {
    const key = String(id);
    if (syndicationSuccessCache.has(key)) return syndicationSuccessCache.get(key);
    const attempts = Math.max(1, Number(CONFIG.syndicationFetchRetries) || 1);
    let lastError = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const result = await fetchTweetSyndicationOnce(id);
        syndicationSuccessCache.set(key, result);
        return result;
      } catch (error) {
        lastError = error;
        if (error.status === 404 || error.status === 403) break;
        if (attempt < attempts) {
          const factor = error.status === 429 ? CONFIG.rateLimitBackoffFactor : 1;
          await sleep(CONFIG.syndicationFetchRetryBaseMs * attempt * factor);
        }
      }
    }
    throw lastError || new Error(`syndication fetch failed for ${id}`);
  }

  function syndicationAvatar(user) {
    const u = (user && user.profile_image_url_https) || '';
    return u ? highResImageUrl(u.replace(/_normal\./, '_400x400.')) : '';
  }

  /** Build a paragraph HTML string from syndication text + entities. */
  function syndicationTextHtml(t) {
    let text = t.text || '';
    const ents = t.entities || {};
    // Drop the trailing t.co links that just point at the tweet's own media.
    (ents.media || []).forEach((m) => {
      if (m.url) text = text.split(m.url).join('');
    });
    text = text.trim();
    let html = escapeHtml(decodeBasicEntities(text));
    // Linkify t.co urls to their human-readable expanded form.
    (ents.urls || []).forEach((u) => {
      if (!u.url) return;
      const dest = safeUrl(u.expanded_url || u.url);
      const label = escapeHtml(u.display_url || u.expanded_url || u.url);
      const link = dest ? `<a href="${escapeHtml(dest)}">${label}</a>` : label;
      html = html.split(escapeHtml(u.url)).join(link);
    });
    return html;
  }

  function syndicationMediaBlocks(t, sourceUrl) {
    const blocks = [];
    const details = t.mediaDetails || (t.photos || []).map((p) => ({ type: 'photo', ...p }));
    details.forEach((m) => {
      if (m.type === 'photo' && (m.media_url_https || m.url)) {
        blocks.push({
          kind: 'image',
          url: highResImageUrl(m.media_url_https || m.url),
          alt: m.ext_alt_text || '',
          width: (m.original_info && m.original_info.width) || m.width,
          height: (m.original_info && m.original_info.height) || m.height,
          sourceUrl,
        });
      } else if (m.type === 'video' || m.type === 'animated_gif') {
        const variants = ((m.video_info && m.video_info.variants) || []).filter(
          (v) => v.content_type === 'video/mp4' && v.url
        );
        // Highest bitrate first; fallback is allowed only after preservation attempts fail.
        variants.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        const mp4Url = variants.length ? variants[0].url : '';
        const encodedDimensions = videoDimensionsFromUrl(mp4Url);
        blocks.push({
          kind: 'video',
          posterUrl: m.media_url_https ? highResImageUrl(m.media_url_https) : '',
          mp4Url,
          videoCandidates: variants
            .map((variant) =>
              videoCandidate(variant.url, 'syndication:variant', {
                bitrate: variant.bitrate,
                contentType: variant.content_type,
              })
            )
            .filter(Boolean),
          discoverySources: ['syndication:variant'],
          width: encodedDimensions.width || (m.original_info && m.original_info.width) || m.width,
          height:
            encodedDimensions.height || (m.original_info && m.original_info.height) || m.height,
          duration:
            m.video_info && Number(m.video_info.duration_millis) > 0
              ? Number(m.video_info.duration_millis) / 1000
              : undefined,
          sourceUrl,
        });
      }
    });
    return blocks;
  }

  function syndicationLinkBlocks(t, sourceUrl) {
    const blocks = [];
    const seen = new Set();
    const urls = (t && t.entities && t.entities.urls) || [];
    urls.forEach((entity) => {
      const expanded = safeUrl(entity && (entity.expanded_url || entity.url));
      if (!expanded || isStatusPermalink(expanded) || seen.has(expanded)) return;
      seen.add(expanded);
      blocks.push({
        kind: 'link-card',
        url: expanded,
        shortUrl: safeUrl(entity.url),
        title: entity.display_url || '',
        domain: urlHostname(expanded),
        sourceUrl,
      });
    });
    return blocks;
  }

  /**
   * A poll from a syndication payload's `card` (#94). The public payload carries each
   * choice's label and raw count, so a post rebuilt from syndication keeps its poll
   * instead of silently losing it. Open-poll counts are a snapshot and say so.
   */
  function syndicationPollBlock(t, sourceUrl) {
    const card = t && t.card;
    if (!card || !/^poll\dchoice/.test(String(card.name || ''))) return null;
    const values = card.binding_values || {};
    const value = (key) => {
      const v = values[key];
      if (!v) return undefined;
      return v.string_value != null ? v.string_value : v.boolean_value;
    };
    const choices = [];
    for (let n = 1; n <= 4; n++) {
      const label = String(value(`choice${n}_label`) || '').trim();
      if (!label) continue;
      const raw = value(`choice${n}_count`);
      const count = raw == null || raw === '' ? NaN : Number(raw);
      choices.push({ label, count: Number.isFinite(count) ? count : null });
    }
    if (choices.length < 2) return null;
    const counted = choices.every((choice) => choice.count != null);
    const total = counted ? choices.reduce((sum, choice) => sum + choice.count, 0) : 0;
    const end = safeIsoTime(value('end_datetime_utc') || '');
    const asOf = safeIsoTime(value('last_updated_datetime_utc') || '');
    let status = '';
    if (value('counts_are_final') === true) status = 'Final results';
    else if (end && Date.parse(end) <= Date.now()) status = 'Poll closed';
    else if (end) status = `Open until ${readableUtcTime(end)}`;
    if (status && status !== 'Final results' && asOf) {
      status += `; counts as of ${readableUtcTime(asOf)}`;
    }
    return {
      kind: 'poll',
      choices: choices.map((choice) => ({
        label: choice.label,
        ...(counted ? { votes: choice.count.toLocaleString('en-US') } : {}),
        ...(counted && total > 0
          ? { percentage: `${((choice.count / total) * 100).toFixed(1).replace(/\.0$/, '')}%` }
          : {}),
      })),
      ...(counted ? { totalVotes: total.toLocaleString('en-US') } : {}),
      ...(status ? { status } : {}),
      sourcePostId: statusIdFromUrl(sourceUrl) || String(t.id_str || ''),
      sourceUrl,
      resultsUnavailable: !counted,
    };
  }

  /** Turn a syndication tweet object into a `quote` model block. */
  // A quoted_tweet with no author is a post gone on X (deleted, protected or suspended).
  // It renders as an honest tombstone; an empty quote with no URL is a strict-mode blocker
  // that no repair can clear (#102).
  function isSyndicationTombstone(t) {
    return !!t && (t.__typename === 'TweetTombstone' || !t.user);
  }

  function syndicationTombstoneBlock(t, sourceUrl) {
    const text = t && t.tombstone && t.tombstone.text && t.tombstone.text.text;
    return {
      kind: 'quote-tombstone',
      notice: text || 'This Post is unavailable.',
      sourceUrl: sourceUrl || '',
    };
  }

  /**
   * Add the poll or link card read from the rendered post. A link the payload already lists
   * only has a shortened address for a title, so the card names that block instead of
   * repeating the link (#121).
   */
  function addCapturedCard(blocks, data) {
    const card = data.capturedCard;
    if (!card) return;
    if (card.kind === 'poll') {
      if (!blocks.some((b) => b.kind === 'poll')) blocks.push(card);
      return;
    }
    const urls = (data.entities && data.entities.urls) || [];
    const entity = urls.find((u) => u && u.url === card.url);
    const expanded = safeUrl(entity && entity.expanded_url);
    const links = blocks.filter((b) => b.kind === 'link-card');
    const held = links.find(
      (b) => [b.url, b.shortUrl].includes(card.url) || (expanded && b.url === expanded)
    );
    if (held) {
      if (card.title && !/\s/.test(held.title || '')) held.title = card.title;
      if (!held.imageUrl && card.imageUrl) held.imageUrl = card.imageUrl;
    } else if (!links.length) {
      const url = expanded || card.url;
      blocks.push({ ...card, url, domain: card.domain || (expanded ? urlHostname(url) : '') });
    }
  }

  function syndicationToQuoteBlock(t) {
    const user = t.user || {};
    const sourceUrl = user.screen_name
      ? `https://x.com/${user.screen_name}/status/${t.id_str || ''}`
      : '';
    const blocks = [];
    const html = syndicationTextHtml(t);
    if (html) blocks.push({ kind: 'paragraph', html });
    syndicationMediaBlocks(t, sourceUrl).forEach((b) => blocks.push(b));
    syndicationLinkBlocks(t, sourceUrl).forEach((b) => blocks.push(b));
    const poll = syndicationPollBlock(t, sourceUrl);
    if (poll) blocks.push(poll);
    else addCapturedCard(blocks, t);
    if (t.quoted_tweet) {
      blocks.push(
        isSyndicationTombstone(t.quoted_tweet)
          ? syndicationTombstoneBlock(t.quoted_tweet, sourceUrl)
          : syndicationToQuoteBlock(t.quoted_tweet)
      );
    }
    const quote = {
      kind: 'quote',
      author: {
        name: user.name || '',
        handle: user.screen_name ? '@' + user.screen_name : '',
        avatarUrl: syndicationAvatar(user),
      },
      blocks,
      sourceUrl,
      publishedAt: safeIsoTime(t.created_at || t.createdAt || ''),
      // A `note_tweet` reference means this is a long-form post whose full text X's public
      // syndication endpoint does NOT return - we only have the preview in `text`. This is a
      // definitive truncation signal (not a guess), so mark it for honest reporting.
      truncated: !!t.note_tweet,
    };
    // Page data holds the full long-form text, so the preview above is replaced at once.
    recoverQuoteNoteText(quote, t.capturedNote);
    if (t.textComplete) quote.textComplete = true;
    if (t.cardUnread) quote.cardUnread = true;
    return quote;
  }

  /**
   * Syndication is authoritative for text/media but omits some UI-backed post
   * types (notably polls and rich card metadata). Keep those DOM blocks while
   * upgrading everything syndication did provide. Nested quote trees are
   * merged recursively so a poll inside a quote of a quote does not disappear.
   */
  function mergeQuoteAfterSyndication(existing, fresh, { nested = false } = {}) {
    if (!existing || !fresh) return fresh;
    const oldBlocks = existing.blocks || [];
    let nextBlocks = (fresh.blocks || []).slice();
    const extras = [];

    // A nested quoted_tweet never carries note_tweet, so a rebuild from it cannot tell a
    // preview from a full post. What this quote learned from its own payload stands:
    // recovered long-form text, or the flag that only a preview was available.
    if (nested && existing.noteRecovered && !fresh.noteRecovered) {
      const fullText = oldBlocks.filter((block) => block.kind === 'paragraph');
      if (fullText.length) {
        nextBlocks = [...fullText, ...nextBlocks.filter((block) => block.kind !== 'paragraph')];
        fresh.noteRecovered = true;
        fresh.truncated = false;
      }
    } else if (nested && existing.truncated && !fresh.truncated) {
      fresh.truncated = true;
    } else if (nested && existing.textComplete) {
      fresh.textComplete = true;
    }

    oldBlocks
      .filter((block) => block.kind === 'link-card')
      .forEach((oldCard) => {
        const match = nextBlocks.find(
          (block) => block.kind === 'link-card' && [block.url, block.shortUrl].includes(oldCard.url)
        );
        if (!match) {
          extras.push(oldCard);
          return;
        }
        // Keep the expanded syndication URL, but the DOM often has the richer
        // title and thumbnail that the public payload omits.
        if (oldCard.title) match.title = oldCard.title;
        if (oldCard.domain) match.domain = oldCard.domain;
        if (oldCard.imageUrl) match.imageUrl = oldCard.imageUrl;
        if (oldCard.imageDataUri) match.imageDataUri = oldCard.imageDataUri;
      });

    // A DOM poll that showed results is what the viewer saw, so it wins. One that showed
    // none (an open poll the viewer has not voted on) gives way to syndication's counts.
    oldBlocks
      .filter((block) => block.kind === 'poll')
      .forEach((poll) => {
        const freshAt = nextBlocks.findIndex((block) => block.kind === 'poll');
        if (freshAt < 0) extras.push(poll);
        else if (!poll.resultsUnavailable) nextBlocks[freshAt] = poll;
      });

    const oldQuotes = oldBlocks.filter((block) => block.kind === 'quote');
    const freshQuotes = nextBlocks.filter((block) => block.kind === 'quote');
    freshQuotes.forEach((freshQuote, index) => {
      const freshId = statusIdFromUrl(freshQuote.sourceUrl);
      const oldQuote =
        oldQuotes.find(
          (candidate) => freshId && statusIdFromUrl(candidate.sourceUrl) === freshId
        ) || oldQuotes[index];
      if (oldQuote) mergeQuoteAfterSyndication(oldQuote, freshQuote, { nested: true });
    });

    if (extras.length) {
      const nestedAt = nextBlocks.findIndex((block) => block.kind === 'quote');
      nextBlocks.splice(nestedAt < 0 ? nextBlocks.length : nestedAt, 0, ...extras);
    }
    // The payload is authoritative for what this post quotes only when it says something.
    // A protected or age-gated nested post, or one already gone, comes back with no
    // quoted_tweet at all, so keep what the DOM showed instead of dropping it (#102).
    const payloadNamesNested = nextBlocks.some((block) =>
      ['quote', 'quote-tombstone', 'quote-chain-note'].includes(block.kind)
    );
    if (!payloadNamesNested) {
      const ownId = statusIdFromUrl(fresh.sourceUrl);
      oldBlocks
        .filter((block) => {
          if (block.kind === 'quote-tombstone' || block.kind === 'quote-chain-note') return true;
          const nestedId = block.kind === 'quote' && statusIdFromUrl(block.sourceUrl);
          return !!nestedId && nestedId !== ownId;
        })
        .forEach((block) => nextBlocks.push(block));
    }
    fresh.blocks = nextBlocks;
    return fresh;
  }

  function normalizedPostText(value) {
    return decodeBasicEntities(String(value || ''))
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function quoteTextForMatching(quote) {
    const paragraphs = (quote.blocks || [])
      .filter((block) => block.kind === 'paragraph')
      .map((block) => textFromHtml(block.html));
    return normalizedPostText(paragraphs.join(' '));
  }

  function syndicationRelationCandidates(tweet) {
    const candidates = [];
    const legacy = (tweet && tweet.legacy) || tweet || {};
    const add = ({ id, handle, text, relation }) => {
      const statusId = String(id || '');
      if (!/^\d+$/.test(statusId)) return;
      candidates.push({
        id: statusId,
        handle: String(handle || '').replace(/^@/, ''),
        text: normalizedPostText(text),
        relation,
      });
    };
    const quoted = tweet && tweet.quoted_tweet;
    if (quoted) {
      add({
        id: quoted.id_str || quoted.rest_id || (quoted.legacy && quoted.legacy.id_str),
        handle:
          (quoted.user && quoted.user.screen_name) ||
          (quoted.core &&
            quoted.core.user_results &&
            quoted.core.user_results.result &&
            quoted.core.user_results.result.legacy &&
            quoted.core.user_results.result.legacy.screen_name),
        text: quoted.text || (quoted.legacy && quoted.legacy.full_text),
        relation: 'quote',
      });
    }
    add({
      id:
        legacy.in_reply_to_status_id_str ||
        legacy.in_reply_to_status_id ||
        (tweet && tweet.in_reply_to_status_id_str),
      handle: legacy.in_reply_to_screen_name || (tweet && tweet.in_reply_to_screen_name) || '',
      text: '',
      relation: 'reply',
    });
    return candidates;
  }

  function relationMatchesQuote(candidate, quote, candidateCount, missingQuoteCount) {
    const quoteHandle = String((quote.author && quote.author.handle) || '')
      .replace(/^@/, '')
      .toLowerCase();
    const candidateHandle = candidate.handle.toLowerCase();
    if (quoteHandle && candidateHandle) return quoteHandle === candidateHandle;
    const quoteText = quoteTextForMatching(quote);
    if (quoteText && candidate.text) {
      const sample = quoteText.slice(0, Math.min(120, quoteText.length));
      return (
        candidate.text.startsWith(sample) || quoteText.startsWith(candidate.text.slice(0, 120))
      );
    }
    return candidateCount === 1 && missingQuoteCount === 1;
  }

  /**
   * Free, offline recovery pass: for each thread post (or the main post), pair up
   * any embedded quote block whose sourceUrl went missing with the quoted-tweet ref
   * X's own web app already delivered to this browser (harvested passively into
   * `capturedQuotedRefs` from GraphQL responses).
   *
   * Runs BEFORE the syndication-based recovery so we skip network calls entirely
   * when the ids are already in hand. Returns the count of quotes patched, for
   * diagnostics/tests.
   *
   * `lookup` is DI'd for tests; production defaults to the module-scoped map.
   */
  function recoverMissingQuoteSourcesFromCapture(model, lookup = getCapturedQuotedRef) {
    if (!model || !Array.isArray(model.blocks)) return 0;
    // Group blocks by which parent post they belong to. In a thread export the
    // segments are delimited by 'thread-marker' entries; in a single-post export
    // everything belongs to the main post (model.sourceUrl).
    const segments = [];
    let currentParent = statusIdFromUrl(model.sourceUrl);
    let bucket = [];
    model.blocks.forEach((block) => {
      if (block.kind === 'thread-marker') {
        if (bucket.length) segments.push({ parentId: currentParent, blocks: bucket });
        currentParent = block.statusId || '';
        bucket = [];
        return;
      }
      bucket.push(block);
    });
    if (bucket.length) segments.push({ parentId: currentParent, blocks: bucket });

    let patched = 0;
    for (const segment of segments) {
      if (!segment.parentId) continue;
      const ref = lookup(segment.parentId);
      if (!ref || !ref.quotedId || !ref.quotedHandle) continue;
      // A post can only quote a single tweet, so at most one quote in the segment
      // is missing its source. If more than one is unresolved (unusual: nested
      // quotes rebuilt from syndication both losing anchors), only patch the one
      // whose author handle matches; otherwise fall back to the first.
      const missing = segment.blocks.filter(
        (b) => b.kind === 'quote' && !statusIdFromUrl(b.sourceUrl)
      );
      if (!missing.length) continue;
      const handleMatch = missing.find((b) => {
        const h = String((b.author && b.author.handle) || '')
          .replace(/^@/, '')
          .toLowerCase();
        return h && h === ref.quotedHandle.toLowerCase();
      });
      const target = handleMatch || (missing.length === 1 ? missing[0] : null);
      if (!target) continue;
      target.sourceUrl = `https://x.com/${ref.quotedHandle}/status/${ref.quotedId}`;
      patched += 1;
    }
    return patched;
  }

  async function recoverMissingQuoteSourcesViaSyndication(
    model,
    onProgress,
    fetchTweet = fetchTweetSyndication
  ) {
    const missingQuotes = directQuotes(model.blocks).filter(
      (quote) => !statusIdFromUrl(quote.sourceUrl)
    );
    if (!missingQuotes.length) return model;
    const statusIds = new Set([statusIdFromUrl(model.sourceUrl)]);
    (model.blocks || []).forEach((block) => {
      if (block.kind === 'thread-marker' && block.statusId) statusIds.add(block.statusId);
    });
    statusIds.delete('');
    const candidates = [];
    let done = 0;
    onProgress && onProgress(0, statusIds.size);
    for (const statusId of statusIds) {
      try {
        const data = await lookupTweet(statusId, fetchTweet, capturedQuoteSettled);
        syndicationRelationCandidates(data).forEach((candidate) => candidates.push(candidate));
      } catch (error) {
        warn('embedded-post source recovery failed for', statusId, '-', error.message);
      }
      done += 1;
      onProgress && onProgress(done, statusIds.size);
    }
    const unused = new Set(candidates);
    missingQuotes.forEach((quote) => {
      const matches = Array.from(unused).filter((candidate) =>
        relationMatchesQuote(candidate, quote, candidates.length, missingQuotes.length)
      );
      if (matches.length !== 1) return;
      const candidate = matches[0];
      const handle =
        candidate.handle || String((quote.author && quote.author.handle) || '').replace(/^@/, '');
      if (!handle) return;
      quote.sourceUrl = `https://x.com/${handle}/status/${candidate.id}`;
      quote.relation = candidate.relation;
      unused.delete(candidate);
    });
    return model;
  }

  /**
   * Replace each top-level quote block's content with authoritative data (by status id),
   * from the page's own data or the syndication lookup. On any failure the original DOM-extracted quote is kept.
   */
  async function enrichQuotesViaSyndication(model, onProgress, fetchTweet = fetchTweetSyndication) {
    const quotes = model.blocks.filter((b) => b.kind === 'quote' && b.sourceUrl);
    // An empty card (the new client's un-hydrated embed frame) whose post is gone on X is an
    // honest tombstone, never a blocker (#112). A card with DOM content keeps it.
    const tombstones = new Map();
    const isEmptyCard = (q) => !(q.blocks && q.blocks.length);
    let done = 0;
    onProgress && onProgress(0, quotes.length);
    for (const q of quotes) {
      const id = statusIdFromUrl(q.sourceUrl);
      if (id) {
        try {
          let data;
          try {
            data = await lookupTweet(id, fetchTweet, capturedPostSettled, capturedCardRead);
          } catch (error) {
            // Partial page data still holds media the card never mounted. Use it, and say
            // the post was not cross-checked.
            const record = error && error.status === 404 ? null : capturedTweets.get(id);
            if (!record) throw error;
            data = capturedTweetPayload(record);
            recordSyndicationUnchecked(model, id, error);
          }
          if (isSyndicationTombstone(data) && isEmptyCard(q)) {
            tombstones.set(q, syndicationTombstoneBlock(data, q.sourceUrl));
          } else if (isSyndicationTombstone(data) && q.blocks && q.blocks.length) {
            recordSyndicationUnchecked(model, id, { status: 404, message: 'tombstone' });
          } else if (data && data.user && (data.__typename === 'Tweet' || data.text != null)) {
            const fresh = mergeQuoteAfterSyndication(q, syndicationToQuoteBlock(data));
            q.author = fresh.author;
            q.blocks = fresh.blocks;
            // Only adopt the rebuilt permalink when it is canonical; a payload
            // missing id_str yields "https://x.com/<user>/status/" (dead link).
            if (statusIdFromUrl(fresh.sourceUrl)) q.sourceUrl = fresh.sourceUrl;
            q.truncated = fresh.truncated;
            // Its own payload, so no note_tweet means the text is the whole post (#107).
            // A thin page copy cannot vouch for that.
            q.textComplete = !fresh.truncated && data.textComplete !== false;
            // Long-form quote: syndication only has the preview, but the network capture
            // may hold the full text X's web app already delivered to this browser.
            if (q.truncated) recoverQuoteNoteText(q, getCapturedNoteTweet(id));
          }
        } catch (e) {
          warn('syndication enrich failed for', id, '-', e.message);
          // A 404 is authoritative: an empty card for a post gone on X is a tombstone.
          if (e && e.status === 404 && isEmptyCard(q)) {
            tombstones.set(q, syndicationTombstoneBlock(null, q.sourceUrl));
          }
          // An empty card is already a strict blocker; one that kept its DOM text would
          // otherwise ship with whatever media never loaded, and no note (#99).
          else if (q.blocks && q.blocks.length) recordSyndicationUnchecked(model, id, e);
        }
      }
      done++;
      onProgress && onProgress(done, quotes.length);
    }
    if (tombstones.size) model.blocks = model.blocks.map((b) => tombstones.get(b) || b);
    // Collapse any duplicates that now share the same canonical source url.
    model.blocks = dedupeQuoteCards(model.blocks);
    return model;
  }

  /** Canonical identity for an X media URL, tolerant of format/size/extension variants
   *  (DOM src `.../media/XXX?format=jpg&name=small` and syndication `.../media/XXX.jpg`
   *  are the same asset). */
  function mediaKeyFromUrl(url) {
    const value = String(url || '');
    let match = value.match(/\/media\/([A-Za-z0-9_-]+)/);
    if (match) return `media:${match[1]}`;
    match = value.match(/\/(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\/(\d+)\//);
    if (match) return `video:${match[1]}`;
    // An animated GIF's poster and MP4 share an alphanumeric key, not a numeric id (#100):
    // tweet_video_thumb/<key>.jpg and video.twimg.com/tweet_video/<key>.mp4.
    match = value.match(/\/tweet_video(?:_thumb)?\/([A-Za-z0-9_-]+)\.\w+(?:[?#]|$)/);
    if (match) return `gif:${match[1]}`;
    return '';
  }

  function blockMediaKey(block) {
    if (!block) return '';
    if (block.kind === 'image') return mediaKeyFromUrl(block.url);
    if (block.kind === 'video') return mediaKeyFromUrl(block.posterUrl || block.mp4Url);
    return '';
  }

  function urlHostname(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  /** True for x.com / twitter.com status permalinks (post references, not external links). */
  function isStatusPermalink(url) {
    return /^https?:\/\/(?:mobile\.)?(?:x|twitter)\.com\/[^/]+\/status\/\d+/i.test(
      String(url || '')
    );
  }

  /**
   * True when the DOM-captured text runs past the preview syndication returns for a
   * note post, i.e. X rendered the full text on the page. URLs are dropped from both
   * sides (syndication has t.co, the DOM has display URLs) along with whitespace and
   * ellipses, so only the prose is compared. Any doubt falls through to the notice.
   */
  function domTextExceedsSyndicationPreview(domText, data) {
    let preview = String((data && data.text) || '');
    const range = data && data.display_text_range;
    if (Array.isArray(range) && Number.isFinite(range[1])) {
      preview = [...preview].slice(0, range[1]).join('');
    }
    const prose = (s) =>
      [
        ...String(s || '')
          .replace(/https?:\/\/\S+/gi, '')
          .replace(/\S+\.[a-z]{2,}\/\S*/gi, '')
          .replace(/[…\s]/g, ''),
      ].length;
    const previewLen = prose(preview);
    return previewLen > 0 && prose(domText) > previewLen;
  }

  /**
   * Apply one post's syndication payload to its slice of the model: the blocks
   * between `index` (the post's thread-marker, or -1 for a focused single post)
   * and `end`, exclusive. Shared by the thread pass and the focused-post pass.
   * Mutates model.blocks; returns { recovered, truncatedPost, recoveredNote }.
   */
  function applySyndicationDataToSegment(model, marker, index, end, data, lookupNote) {
    const segment = model.blocks.slice(index + 1, end);
    const additions = [];
    let recoveredNote = false;
    let truncatedPost = false;
    let recoveredQuote = false;

    // Position-based quote-source recovery: this post's own syndication response
    // is the definitive source for its (single) quoted-tweet id. If any quote in
    // the segment still has an empty sourceUrl at this point (both the capture
    // recovery and the pool-based syndication recovery missed it), fix it now
    // AND rebuild the card from the quoted_tweet payload we already have -
    // saves a per-quote syndication round-trip and closes the "dead source link"
    // path entirely.
    const qt = data && data.quoted_tweet;
    if (qt && qt.id_str && qt.user && qt.user.screen_name) {
      const qHandle = String(qt.user.screen_name).toLowerCase();
      const missingInSegment = segment.filter(
        (b) => b.kind === 'quote' && !statusIdFromUrl(b.sourceUrl)
      );
      const target =
        missingInSegment.find((b) => {
          const h = String((b.author && b.author.handle) || '')
            .replace(/^@/, '')
            .toLowerCase();
          return h && h === qHandle;
        }) || (missingInSegment.length === 1 ? missingInSegment[0] : null);
      if (target) {
        const fresh = mergeQuoteAfterSyndication(target, syndicationToQuoteBlock(qt));
        target.sourceUrl =
          fresh.sourceUrl || `https://x.com/${qt.user.screen_name}/status/${qt.id_str}`;
        if (fresh.blocks && fresh.blocks.length) {
          target.author = fresh.author;
          target.blocks = fresh.blocks;
          target.truncated = fresh.truncated;
          target.publishedAt = fresh.publishedAt || target.publishedAt;
          if (target.truncated) {
            recoverQuoteNoteText(target, lookupNote(qt.id_str));
          }
        }
      } else if (!segment.some((b) => b.kind === 'quote')) {
        // The quote card itself never mounted (lazy loading / virtualization),
        // so there is no DOM block for the strict gate to flag. The parent
        // payload is authoritative: rebuild the missing quote in full.
        const fresh = syndicationToQuoteBlock(qt);
        if (fresh.truncated) recoverQuoteNoteText(fresh, lookupNote(qt.id_str));
        additions.push(fresh);
        recoveredQuote = true;
      }
    }

    const have = new Set(segment.map(blockMediaKey));
    // A video block whose player was still booting at capture time has no
    // poster or mp4 yet - no media key. Heal that block with the syndication
    // data instead of adding a twin and shipping a dead "Video unavailable"
    // card next to the working one. Only safe when the target is unambiguous.
    const keylessVideos = segment.filter((b) => b.kind === 'video' && !blockMediaKey(b));
    let merged = 0;
    syndicationMediaBlocks(data, marker.sourceUrl).forEach((candidate) => {
      const key = blockMediaKey(candidate);
      if (!key || have.has(key)) return;
      if (candidate.kind === 'video' && keylessVideos.length === 1) {
        const target = keylessVideos.pop();
        target.posterUrl = target.posterUrl || candidate.posterUrl;
        target.mp4Url = target.mp4Url || candidate.mp4Url;
        addVideoCandidatesToBlock(target, candidate.videoCandidates || []);
        if (!target.width) target.width = candidate.width;
        if (!target.height) target.height = candidate.height;
        if (!target.duration) target.duration = candidate.duration;
        have.add(key);
        merged += 1;
        return;
      }
      additions.push(candidate);
    });
    const recovered =
      additions.filter((block) => ['image', 'video'].includes(block.kind)).length + merged;
    if (!segment.some((b) => b.kind === 'link-card' || b.kind === 'poll')) {
      addCapturedCard(additions, data);
    }

    // External links: X strips a card's URL from the visible text, so a
    // lazily-lost card means the link exists ONLY in entities.urls.
    const segmentHrefs = new Set();
    segment.forEach((b) => {
      if (b.kind === 'paragraph') hrefsFromHtml(b.html).forEach((h) => segmentHrefs.add(h));
      else if (b.kind === 'link-card' && b.url) segmentHrefs.add(b.url);
    });
    (data.entities && data.entities.urls ? data.entities.urls : []).forEach((u) => {
      const expanded = safeUrl(u.expanded_url || u.url);
      if (!expanded || isStatusPermalink(expanded)) return;
      const card = segment.find(
        (b) => b.kind === 'link-card' && (b.url === u.url || b.url === expanded)
      );
      if (card) {
        // Upgrade a DOM-captured card that kept the opaque t.co form.
        card.url = expanded;
        if (!card.domain) card.domain = urlHostname(expanded);
        if (!card.title && u.display_url) card.title = u.display_url;
        return;
      }
      if (segmentHrefs.has(expanded) || (u.url && segmentHrefs.has(u.url))) return;
      if (additions.some((b) => b.kind === 'link-card' && b.url === expanded)) return;
      additions.push({
        kind: 'link-card',
        url: expanded,
        title: u.display_url || '',
        domain: urlHostname(expanded),
        sourceUrl: marker.sourceUrl,
      });
    });

    // A poll card virtualized away before capture exists only in the payload (#94). A DOM
    // poll that showed no results takes the payload's counts; one that did is kept.
    const payloadPoll = syndicationPollBlock(data, marker.sourceUrl);
    if (payloadPoll) {
      const domPoll = segment.find((b) => b.kind === 'poll');
      if (!domPoll) additions.push(payloadPoll);
      else if (domPoll.resultsUnavailable && !payloadPoll.resultsUnavailable) {
        const question = domPoll.question;
        Object.assign(domPoll, payloadPoll, question ? { question } : {});
      }
    }

    // Long-form (note) post: syndication only ever has the preview text, but the
    // network capture may hold the full text X's own web app already downloaded.
    let segEnd = end;
    if (data.note_tweet) {
      const note = lookupNote(marker.statusId);
      const fullText = note && note.text ? note.text.trim() : '';
      const previewText = segment
        .filter((b) => b.kind === 'paragraph')
        .map((b) => textFromHtml(b.html))
        .join('\n')
        .trim();
      if (fullText && fullText.length > previewText.length) {
        // Swap the preview paragraphs (and any stale truncation notice) for the
        // full text; media/link-card blocks in the segment are kept as-is.
        for (let j = segEnd - 1; j > index; j--) {
          const kind = model.blocks[j].kind;
          if (kind === 'paragraph' || kind === 'truncation-notice') {
            model.blocks.splice(j, 1);
            segEnd--;
          }
        }
        const paragraphs = noteTweetParagraphBlocks(note);
        model.blocks.splice(index + 1, 0, ...paragraphs);
        segEnd += paragraphs.length;
        additions.push({ kind: 'note-recovered', sourceUrl: marker.sourceUrl });
        recoveredNote = true;
      } else if (fullText && previewText.length >= fullText.length) {
        // The DOM already showed the complete note text - nothing to warn about.
      } else if (!fullText && domTextExceedsSyndicationPreview(previewText, data)) {
        // A focused status page renders the whole note even when its GraphQL body was
        // never teed to the capture layer. The DOM already holds more than the preview,
        // so there is nothing missing to warn about.
      } else if (!segment.some((b) => b.kind === 'truncation-notice')) {
        additions.push({ kind: 'truncation-notice', sourceUrl: marker.sourceUrl });
        truncatedPost = true;
      }
    }

    if (additions.length) {
      // Keep a DOM-detected truncation notice as the segment's last word.
      let insertAt = segEnd;
      while (insertAt > index + 1 && model.blocks[insertAt - 1].kind === 'truncation-notice') {
        insertAt--;
      }
      // X lays a post out as text, media, card, then the quoted post (#88). A rebuilt
      // quote card goes last; everything else goes above the post's first quote.
      const quoteAdditions = additions.filter((b) => b.kind === 'quote');
      const otherAdditions = additions.filter((b) => b.kind !== 'quote');
      model.blocks.splice(insertAt, 0, ...quoteAdditions);
      let firstQuote = insertAt;
      for (let j = index + 1; j < insertAt + quoteAdditions.length; j++) {
        if (model.blocks[j].kind === 'quote' || model.blocks[j].kind === 'quote-tombstone') {
          firstQuote = j;
          break;
        }
      }
      model.blocks.splice(firstQuote, 0, ...otherAdditions);
    }
    return { recovered, recoveredQuote, truncatedPost, recoveredNote };
  }

  /**
   * Thread capture races X's lazy loading: a post cloned before its image ever
   * loaded has no media in the DOM at all, so the miss is invisible to the
   * accounting (a real 36-post thread silently lost 7 of 27 photos this way).
   * Recover by asking the syndication endpoint - the same authoritative source
   * quote cards use - for each captured post's: media the DOM missed, external
   * links (upgrading t.co card hrefs to their expanded URLs), and the note_tweet
   * long-form signal, which gets an honest truncation notice. Must run before
   * inlineMedia so recovered blocks are downloaded and counted like any other
   * media. Per-post failures keep the DOM capture as-is.
   */
  async function enrichThreadViaSyndication(
    model,
    onProgress,
    fetchTweet = fetchTweetSyndication,
    lookupNote = getCapturedNoteTweet
  ) {
    const markers = [];
    model.blocks.forEach((block, index) => {
      if (block.kind === 'thread-marker' && block.statusId) markers.push({ block, index });
    });
    if (!markers.length) return model;
    let done = 0;
    let recovered = 0;
    let truncatedPosts = 0;
    let recoveredNotes = 0;
    let recoveredQuotes = 0;
    onProgress && onProgress(0, markers.length);
    // Walk backwards so insertions never shift the indices of unprocessed segments.
    for (let i = markers.length - 1; i >= 0; i--) {
      const { block: marker, index } = markers[i];
      const end = i + 1 < markers.length ? markers[i + 1].index : model.blocks.length;
      try {
        const data = await lookupTweet(marker.statusId, fetchTweet, capturedPostSettled);
        if (data && (data.__typename === 'Tweet' || data.text != null)) {
          const applied = applySyndicationDataToSegment(
            model,
            marker,
            index,
            end,
            data,
            lookupNote
          );
          recovered += applied.recovered;
          if (applied.truncatedPost) truncatedPosts++;
          if (applied.recoveredNote) recoveredNotes++;
          if (applied.recoveredQuote) recoveredQuotes++;
        }
      } catch (e) {
        warn('thread syndication check failed for post', marker.statusId, '-', e.message);
        recordSyndicationUnchecked(model, marker.statusId, e);
      }
      done++;
      onProgress && onProgress(done, markers.length);
    }
    if (model.thread) {
      // Count DOM-detected notices too, not only the ones this pass added.
      const totalTruncated = model.blocks.filter((b) => b.kind === 'truncation-notice').length;
      if (recovered) model.thread.mediaRecovered = recovered;
      if (totalTruncated) model.thread.truncatedPosts = totalTruncated;
      if (recoveredNotes) model.thread.recoveredNotes = recoveredNotes;
      if (recoveredQuotes) model.thread.quotesRecovered = recoveredQuotes;
      if (recovered || recoveredQuotes || truncatedPosts || recoveredNotes) {
        log(
          `syndication pass: recovered ${recovered} media item(s), ${recoveredQuotes} quote card(s), full text for ${recoveredNotes} long-form post(s), flagged ${truncatedPosts} as preview-only`
        );
      }
    }
    return model;
  }

  /**
   * Single-post counterpart of enrichThreadViaSyndication. A focused post whose
   * image never lazy-loaded has NO media block in the model at all, so the miss
   * is invisible even to the strict export gate - this pass asks syndication for
   * the post's authoritative media/links/note signal and adds anything the DOM
   * missed, exactly like the per-post checks inside a thread export. Articles
   * are skipped (their body has no tweet syndication payload); failures keep
   * the DOM capture as-is.
   */
  /**
   * The per-post syndication check is what recovers media, link cards and quotes that never
   * mounted in the DOM, and flags long-form previews. When it fails, the capture is
   * unverified, not known to be missing anything, so it is a note, never a gap or a strict
   * blocker: under a 429 every unattended capture would become needs_owner (#99).
   */
  function recordSyndicationUnchecked(model, statusId, error) {
    if (!model || !statusId) return;
    const list = model.syndicationUnchecked || (model.syndicationUnchecked = []);
    if (list.some((item) => item.statusId === String(statusId))) return;
    list.push({
      statusId: String(statusId),
      status: (error && error.status) || 0,
      error: String((error && error.message) || 'fetch failed'),
    });
  }

  function syndicationUncheckedText(item) {
    return item.status === 404
      ? `X's public copy of post ${item.statusId} is not available (protected or removed), so media or quotes that never loaded on the page could not be recovered from it.`
      : `Post ${item.statusId} could not be cross-checked: X did not answer (${item.error}), so media or quotes that never loaded on the page may be missing.`;
  }

  async function enrichFocusedPostViaSyndication(
    model,
    onProgress,
    fetchTweet = fetchTweetSyndication,
    lookupNote = getCapturedNoteTweet
  ) {
    if (!model || model.thread || model.type !== 'post') return model;
    if ((model.blocks || []).some((b) => b.kind === 'thread-marker')) return model;
    const statusId = statusIdFromUrl(model.sourceUrl);
    if (!statusId) return model;
    onProgress && onProgress(0, 1);
    try {
      const data = await lookupTweet(statusId, fetchTweet, capturedPostSettled);
      if (data && (data.__typename === 'Tweet' || data.text != null)) {
        const applied = applySyndicationDataToSegment(
          model,
          { statusId, sourceUrl: model.sourceUrl },
          -1,
          model.blocks.length,
          data,
          lookupNote
        );
        if (applied.recovered || applied.recoveredQuote) {
          log(
            `post syndication pass: recovered ${applied.recovered} media/link item(s) and ${applied.recoveredQuote ? 1 : 0} quote card(s) the DOM missed`
          );
        }
      }
    } catch (e) {
      warn('post syndication check failed for', statusId, '-', e.message);
      recordSyndicationUnchecked(model, statusId, e);
    }
    onProgress && onProgress(1, 1);
    return model;
  }

  /**
   * If the exported post is a reply, prepend the conversation above it as labelled context
   * cards, oldest first: a reply archived alone often loses its meaning. Each syndication
   * payload names only its own parent, so the walk costs one request per ancestor (#92).
   * Applies to the model's ROOT post only (thread continuations reply to their own previous
   * posts, which the thread capture already holds), and stops at an ancestor the thread
   * already captured. A post that is gone on X, or that could not be fetched, ends the walk
   * with an honest reply-context tombstone. Past `maxDepth` a `reply-context-note` links
   * onward to X. None of these is a capture gap or a strict-gate blocker: the ancestors are
   * context, not content the post holds. Controlled by the `replyContext` pref (default on).
   */
  async function enrichReplyContextViaSyndication(
    model,
    onProgress,
    fetchTweet = fetchTweetSyndication,
    { maxDepth = CONFIG.replyContextMaxDepth } = {}
  ) {
    if (!model || model.type !== 'post' || !Array.isArray(model.blocks)) return model;
    if (
      model.blocks.some(
        (b) =>
          (b.kind === 'quote' || b.kind === 'quote-tombstone' || b.kind === 'reply-context-note') &&
          b.replyContext
      )
    ) {
      return model;
    }
    const rootId = statusIdFromUrl(model.sourceUrl);
    if (!rootId) return model;
    // A same-author thread export may already contain an ancestor as a captured post;
    // prepending it again would duplicate content.
    const capturedIds = new Set(
      model.blocks.filter((b) => b.kind === 'thread-marker').map((b) => b.statusId)
    );
    const nextHop = (data) => {
      const inline = data && data.parent && data.parent.id_str ? data.parent : null;
      return {
        id: String((data && data.in_reply_to_status_id_str) || (inline && inline.id_str) || ''),
        handle:
          (data && data.in_reply_to_screen_name) ||
          (inline && inline.user && inline.user.screen_name) ||
          '',
        inline,
      };
    };
    const ancestors = []; // nearest first
    onProgress && onProgress(0, 1);
    try {
      let hop = nextHop(
        await lookupTweet(rootId, fetchTweet, (record) => !!record.replyId || record.replyKnown)
      );
      const seen = new Set([rootId]);
      while (hop.id && !seen.has(hop.id) && !capturedIds.has(hop.id)) {
        if (ancestors.length >= maxDepth) {
          ancestors.push({
            kind: 'reply-context-note',
            replyContext: true,
            statusId: hop.id,
            handle: hop.handle,
            limit: maxDepth,
          });
          break;
        }
        seen.add(hop.id);
        const depth = ancestors.length + 1;
        let parentData = null;
        // Only a 404 is X saying the post is gone. Any other failure (5xx, timeout,
        // network) says nothing about it, so it must not be reported as deleted.
        let fetchInconclusive = false;
        let fromInline = false;
        try {
          // Full fetch first: the inline `parent` payload is a slimmer shape that can lack
          // media; fall back to it only when the id fetch fails.
          parentData = await lookupTweet(
            hop.id,
            fetchTweet,
            () => true,
            (record) => (!!record.replyId || record.replyKnown) && capturedCardRead(record)
          );
        } catch (e) {
          warn('reply-context fetch failed for', hop.id, '-', e.message);
          parentData = hop.inline;
          fromInline = !!hop.inline;
          fetchInconclusive = !(e && e.status === 404);
        }
        if (
          parentData &&
          parentData.user &&
          (parentData.__typename === 'Tweet' || parentData.text != null)
        ) {
          const card = syndicationToQuoteBlock(parentData);
          card.replyContext = true;
          card.replyDepth = depth;
          if (!statusIdFromUrl(card.sourceUrl) && hop.handle) {
            card.sourceUrl = `https://x.com/${hop.handle}/status/${hop.id}`;
          }
          if (card.truncated) recoverQuoteNoteText(card, getCapturedNoteTweet(hop.id));
          // The slim copy carries text and the next hop but no mediaDetails (#98).
          if (fromInline) {
            card.blocks.push({
              kind: 'reply-context-note',
              replyContext: true,
              reason: 'partial',
              statusId: hop.id,
            });
          }
          noteUnreadCards([card]);
          ancestors.push(card);
          if (parentData.replyUnknown) {
            ancestors.push({
              kind: 'reply-context-note',
              replyContext: true,
              reason: 'above-unknown',
              statusId: hop.id,
            });
          }
          hop = nextHop(parentData);
        } else {
          // We KNOW there is a post here (X named it). Say "gone" only when X answered
          // 404; otherwise be honest that it just could not be fetched.
          const who = hop.handle ? `a post by @${hop.handle}` : 'a post';
          const subject =
            depth === 1 ? 'This post replies to' : 'The conversation above continues with';
          ancestors.push({
            kind: 'quote-tombstone',
            replyContext: true,
            replyDepth: depth,
            fetchFailed: fetchInconclusive,
            notice: fetchInconclusive
              ? `${subject} ${who}, but that post could not be fetched when this was saved.`
              : `${subject} ${who} that is no longer available on X.`,
            sourceUrl: model.sourceUrl,
          });
          break;
        }
      }
    } catch (e) {
      // Only the root fetch reaches here. The DOM has no reliable reply signal, so all the
      // export can say is that it could not check (#98).
      warn('reply-context check failed for', rootId, '-', e.message);
      ancestors.push({
        kind: 'reply-context-note',
        replyContext: true,
        reason: 'unchecked',
        error: String((e && e.message) || 'fetch failed'),
      });
    }
    if (ancestors.length) {
      // Directly above the exported post: inside a thread that is its own marker, so a
      // card never lands above an earlier thread post it replies to.
      const at = model.blocks.findIndex((b) => b.kind === 'thread-marker' && b.statusId === rootId);
      model.blocks.splice(Math.max(at, 0), 0, ...ancestors.reverse());
      log(`reply context: prepended ${ancestors.length} post(s) from the conversation above`);
    }
    onProgress && onProgress(1, 1);
    return model;
  }

  /**
   * Say so on every quote whose poll or link card the page data could not supply, unless one
   * was captured from the page itself. In the exported post's own quotes this is a gap; in the
   * conversation above a reply it is only a note. Safe to run twice.
   */
  function noteUnreadCards(blocks, inContext = false) {
    (blocks || []).forEach((b) => {
      if (b.kind === 'blockquote') noteUnreadCards(b.blocks, inContext);
      if (b.kind !== 'quote') return;
      const context = inContext || !!b.replyContext;
      noteUnreadCards(b.blocks, context);
      const unread = b.cardUnread;
      delete b.cardUnread;
      if (!unread || b.blocks.some((c) => c.kind === 'link-card' || c.kind === 'poll')) return;
      b.blocks.push({
        kind: 'reply-context-note',
        replyContext: context,
        reason: 'card',
        statusId: statusIdFromUrl(b.sourceUrl),
      });
    });
  }

  /** Reader-facing text for a conversation the reply-context walk stopped climbing. */
  function replyContextNoteText(b) {
    if (b.reason === 'unchecked') {
      return `Could not check whether this post replies to another: X did not answer when this was saved (${
        b.error || 'fetch failed'
      }).`;
    }
    if (b.reason === 'partial') {
      return `Post ${b.statusId || ''} could not be fetched in full, so it is shown from the reply's own copy of it: its text, without its media.`;
    }
    if (b.reason === 'card') {
      return `The poll or link card on post ${b.statusId || ''} could not be read, so it is not shown here.`;
    }
    if (b.reason === 'above-unknown') {
      return `Could not check whether post ${b.statusId || ''} replies to another, so any conversation above it is not shown.`;
    }
    return `Earlier conversation not included: this export keeps the ${
      b.limit || CONFIG.replyContextMaxDepth
    } posts directly above the reply. The conversation continues with ${
      b.handle ? `a post by @${b.handle}` : 'another post'
    }${b.statusId ? ` (${b.statusId})` : ''}.`;
  }

  /**
   * Follow quote chains past the two levels the DOM and one syndication payload give
   * us (#85). A payload carries exactly one level of quoted_tweet, and that nested object
   * has no id for the hop after it, so the only way down a chain is to fetch each leaf
   * quote by id. Walks every quote (top level, thread segments, blockquotes) and, for each
   * leaf with a canonical permalink, appends its payload's quoted_tweet as a nested quote
   * until a post quotes nothing.
   *
   * A leaf's own blocks are never replaced, so DOM-only polls and cards survive. Gaps are
   * honest but never strict-mode blockers: a deeper hop is only discoverable by fetching,
   * and a new blocker class would turn unattended captures into needs_owner.
   *   - past `maxDepth` levels below the main post, or a non-404 failure: a
   *     `quote-chain-note`, counted so the receipt stops saying COMPLETE;
   *   - a 404 on the leaf, or a tombstoned quoted_tweet: a `quote-tombstone`.
   * A cycle stops silently, since the post is already shown above it. Reply-context cards
   * are followed too (#98): they used to stop one level down with no note. A gap inside
   * one is context, so archiveStats reports it as a note, not a capture gap.
   * Must run before inlineMedia so the new cards' media and avatars are inlined.
   */
  async function followQuoteChainsViaSyndication(
    model,
    onProgress,
    fetchTweet = fetchTweetSyndication,
    { maxDepth = CONFIG.quoteChainMaxDepth, lookupNote = getCapturedNoteTweet } = {}
  ) {
    if (!model || !Array.isArray(model.blocks)) return model;
    const ends = new Set(['quote', 'quote-tombstone', 'quote-chain-note']);
    const rootId = statusIdFromUrl(model.sourceUrl);
    const leaves = [];
    let segmentId = rootId;
    const collect = (blocks, depth, path) => {
      (blocks || []).forEach((b) => {
        if (b.kind === 'thread-marker' && depth === 0) {
          segmentId = b.statusId || rootId;
        } else if (b.kind === 'blockquote') {
          collect(b.blocks, depth, path);
        } else if (b.kind === 'quote') {
          const id = statusIdFromUrl(b.sourceUrl);
          const chainPath = (depth === 0 ? [rootId, segmentId] : path).concat(id ? [id] : []);
          if ((b.blocks || []).some((child) => ends.has(child.kind))) {
            collect(b.blocks, depth + 1, chainPath);
          } else if (id && b.blocks && b.blocks.length) {
            leaves.push({ quote: b, depth: depth + 1, path: chainPath });
          }
        }
      });
    };
    collect(model.blocks, 0, []);

    let done = 0;
    let total = leaves.length;
    let followed = 0;
    onProgress && onProgress(0, total);
    while (leaves.length) {
      const { quote, depth, path } = leaves.shift();
      const id = statusIdFromUrl(quote.sourceUrl);
      try {
        const data = await lookupTweet(id, fetchTweet, capturedQuoteSettled, capturedCardRead);
        applyLeafPayloadToQuote(quote, data, lookupNote(id));
        const qt = data && data.quoted_tweet;
        const nextId = qt ? String(qt.id_str || data.quoted_status_id_str || '') : '';
        if (!qt || (nextId && path.includes(nextId))) {
          // The chain ends here, or loops back to a post already shown above.
        } else if (depth >= maxDepth) {
          quote.blocks.push({
            kind: 'quote-chain-note',
            reason: 'cap',
            statusId: id,
            nextId,
            limit: maxDepth,
            sourceUrl: quote.sourceUrl,
          });
        } else if (isSyndicationTombstone(qt)) {
          quote.blocks.push(syndicationTombstoneBlock(qt, quote.sourceUrl));
        } else {
          const child = syndicationToQuoteBlock(qt);
          if (!statusIdFromUrl(child.sourceUrl)) {
            child.sourceUrl =
              nextId && qt.user.screen_name
                ? `https://x.com/${qt.user.screen_name}/status/${nextId}`
                : '';
          }
          if (child.truncated) recoverQuoteNoteText(child, lookupNote(nextId));
          quote.blocks.push(child);
          followed += 1;
          if (statusIdFromUrl(child.sourceUrl)) {
            leaves.push({ quote: child, depth: depth + 1, path: path.concat([nextId]) });
            total += 1;
          }
        }
      } catch (e) {
        if (e && e.status === 404) {
          // X says this post is gone, so whatever it quotes cannot be reached through it.
          // Its text above came from the parent's payload and stays.
          quote.blocks.push({
            kind: 'quote-tombstone',
            chainEnd: true,
            notice: `Post ${id} is no longer available on X, so any post it quotes could not be followed.`,
            sourceUrl: quote.sourceUrl,
          });
        } else {
          warn('quote chain fetch failed for', id, '-', e && e.message);
          quote.blocks.push({
            kind: 'quote-chain-note',
            reason: 'error',
            statusId: id,
            error: String((e && e.message) || 'fetch failed'),
            sourceUrl: quote.sourceUrl,
          });
        }
      }
      done += 1;
      onProgress && onProgress(done, total);
    }
    noteUnreadCards(model.blocks);
    if (followed) log(`quote chain pass: followed ${followed} deeper quote level(s)`);
    return model;
  }

  /**
   * A quote built from its parent's nested quoted_tweet lacks `card` and `note_tweet`:
   * real payloads drop both at that level. The leaf's own by-id payload, already fetched
   * to find the next hop, supplies its poll and its long-form flag (#94).
   */
  function applyLeafPayloadToQuote(quote, data, note) {
    if (!quote || !data) return;
    const payloadPoll = syndicationPollBlock(data, quote.sourceUrl);
    if (payloadPoll) {
      const at = (quote.blocks || []).findIndex((b) => b.kind === 'poll');
      if (at < 0) quote.blocks.push(payloadPoll);
      else if (quote.blocks[at].resultsUnavailable && !payloadPoll.resultsUnavailable) {
        quote.blocks[at] = payloadPoll;
      }
    }
    if (data.note_tweet && !quote.truncated && !quote.noteRecovered) {
      quote.truncated = true;
      recoverQuoteNoteText(quote, note);
    }
    if (!data.note_tweet) quote.textComplete = true;
    if (data.cardUnread) quote.cardUnread = true;
    addCapturedCard(quote.blocks, data);
  }

  /** Reader-facing text for a quote chain the export stopped following. */
  function quoteChainNoteText(b) {
    return b.reason === 'cap'
      ? `Quote chain not followed past ${b.statusId}: this post quotes another post${
          b.nextId ? ` (${b.nextId})` : ''
        }, and the export stops after ${b.limit || CONFIG.quoteChainMaxDepth} levels of quotes.`
      : `Quote chain not followed past ${b.statusId}: X did not answer (${
          b.error || 'fetch failed'
        }), so it is unknown whether this post quotes another one.`;
  }

  // On-page UI strings — kept in sync with popup.js STRINGS (zh subset).
  const PAGE_STRINGS = {
    en: {
      saveToLibrary: 'Save to library',
      saveWithNote: 'Save with note / tags',
      copyMarkdown: 'Copy clean Markdown',
      copyMarkdownShort: 'Copy Markdown',
      createAiLink: 'Create AI link',
      aiLinkShort: 'AI link',
      createAiLinkThread: 'Create AI link (full thread)',
      saveFullThread: 'Save full thread',
      captureReplies: 'Capture replies (experimental)',
      downloadReplyArchive: 'Download reply archive',
      openPostFirst: 'Open post first',
      exporting: 'Exporting...',
    },
    zh: {
      saveToLibrary: '保存到资料库',
      saveWithNote: '附注保存 / 添加标签',
      copyMarkdown: '复制 Markdown',
      copyMarkdownShort: '复制 Markdown',
      createAiLink: '创建 AI 链接',
      aiLinkShort: 'AI 链接',
      createAiLinkThread: '创建 AI 链接（完整话题串）',
      saveFullThread: '保存完整话题串',
      captureReplies: '捕获回复（实验性功能）',
      downloadReplyArchive: '下载回复存档',
      openPostFirst: '请先打开帖子',
      exporting: '正在导出…',
    },
  };
  let pageLang = 'en';
  function pt(key) {
    return (PAGE_STRINGS[pageLang] || PAGE_STRINGS.en)[key] || key;
  }
  function refreshAllPageLabels() {
    document.querySelectorAll('.xa-ctl-item[data-i18n-key]').forEach((el) => {
      const label = pt(el.dataset.i18nKey);
      if (label) el.textContent = label;
    });
    document.querySelectorAll('.xa-ctl-trigger[data-i18n-key]').forEach((el) => {
      if (!el.disabled) el.textContent = pt(el.dataset.i18nKey);
    });
  }
  async function initPageLanguage() {
    try {
      if (
        globalThis.__SOURCECAPSULE_EXTENSION__ &&
        typeof chrome !== 'undefined' &&
        chrome.storage
      ) {
        const result = await chrome.storage.local.get('uiLang');
        pageLang = result.uiLang || 'en';
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'local' && changes.uiLang) {
            pageLang = changes.uiLang.newValue || 'en';
            refreshAllPageLabels();
          }
        });
      }
    } catch {
      pageLang = 'en';
    }
  }

  // The export choices offered by every Export control. The menu is deliberately
  // short: a ten-item drop-down made the common actions hard to find, so only the
  // ones worth a click of their own are listed.
  //
  // 'share' is NOT a menu item because it is the trigger button's own action - the
  // default click on every control creates the AI readable link. The menu holds the
  // alternatives to that default.
  //
  // Removed from the MENU, not from the engine: 'library-share' was just "save,
  // then share" - two items that are already here - and 'both' (the HTML + Markdown
  // ZIP) is a fallback for non-Chromium, which "Save to library" already falls back
  // to on its own. runExport still honours 'library-share', 'both', 'html' and 'md',
  // so the extension popup and any saved automation keep working.
  const EXPORT_TYPES = [
    { key: 'library', i18nKey: 'saveToLibrary' },
    { key: 'library-note', i18nKey: 'saveWithNote' },
    { divider: true },
    { key: 'copy', i18nKey: 'copyMarkdown' },
  ];
  const POST_EXPORT_TYPES = [
    { key: 'library', i18nKey: 'saveToLibrary' },
    { key: 'library-note', i18nKey: 'saveWithNote' },
    { key: 'copy', i18nKey: 'copyMarkdownShort' },
  ];
  // Which X surface the probe scrolls is an implementation detail of how X paginates
  // replies, not a choice a reader should have to make - and picking only one gives
  // up the coverage the others contribute. One item runs all three and merges.
  //
  // 'share-thread' is the AI-link twin of 'library-thread': the same escape hatch,
  // for the same reason. The trigger already links the whole thread when auto-
  // detection sees one, but detection reads the DOM once at render time, so a
  // focused post must always offer a way to force full-thread scope.
  const THREAD_EXPORT_TYPES = [
    { key: 'share-thread', i18nKey: 'createAiLinkThread' },
    { key: 'library-thread', i18nKey: 'saveFullThread' },
    ...POST_EXPORT_TYPES,
    { divider: true },
    { key: 'reply-probe', i18nKey: 'captureReplies' },
    { key: 'reply-archive-download', i18nKey: 'downloadReplyArchive' },
  ];

  function exportTypeNeedsCaptureOptions(exportType) {
    return exportType === 'library-note' || exportType === 'library-share';
  }

  function postExportRequest(exportType) {
    if (exportType === 'library-thread') return { exportType: 'library', includeThread: true };
    if (exportType === 'share-thread') return { exportType: 'share', includeThread: true };
    return { exportType, includeThread: false };
  }

  // Per-reply text cap. Generous enough for long-form replies, bounded so one abusive
  // reply cannot blow the archive's storage budget on its own.
  const REPLY_ARCHIVE_TEXT_MAX = 12000;
  const REPLY_PROBE_PENDING_KEY = 'sourcecapsule:reply-probe:pending';
  const REPLY_PROBE_LAST_KEY = 'sourcecapsule:reply-probe:last';
  const REPLY_PROBE_HISTORY_KEY = 'sourcecapsule:reply-probe:history';
  const REPLY_PROBE_HISTORY_ROOT_MAX = 10;

  function replyProbeSearchUrl(statusId, surface = 'latest') {
    const id = String(statusId || '');
    if (!/^\d+$/.test(id)) return '';
    const query = encodeURIComponent(`conversation_id:${id}`);
    const mode = surface === 'top' ? '' : '&f=live';
    return `${location.origin}/search?q=${query}&src=typed_query${mode}`;
  }

  function displayedReplyCount(tweetEl) {
    const button = Array.from((tweetEl && tweetEl.querySelectorAll('button')) || []).find((item) =>
      /\brepl(?:y|ies)\b/i.test(item.getAttribute('aria-label') || '')
    );
    const label = button && button.getAttribute('aria-label');
    const match = String(label || '').match(/([\d,]+)\s+repl(?:y|ies)/i);
    return match ? Number(match[1].replace(/,/g, '')) || 0 : 0;
  }

  /** Display name out of a User-Name block, without the trailing @handle. */
  function replyDisplayNameFromTweet(tweetEl) {
    return authorFromNameBlock(pick(tweetEl, CONFIG.selectors.userName, { quiet: true })).name;
  }

  /**
   * Media LINKS for one reply. Deliberately links, never bytes: a 1,000-reply archive
   * that inlined media would be gigabytes, so the archive records where the media lives
   * and lets the reader follow it. Videos contribute their poster still only - the DOM
   * never exposes an MP4 URL (that lives in the GraphQL payload; see the network path).
   */
  function replyMediaLinksFromTweet(tweetEl) {
    const links = [];
    const seen = new Set();
    const add = (type, url, extra = {}) => {
      const safe = safeUrl(url);
      if (!safe || seen.has(safe)) return;
      seen.add(safe);
      links.push({ type, url: safe, ...extra });
    };
    pickAll(tweetEl, CONFIG.selectors.tweetPhoto).forEach((img) => {
      if (img && img.src) add('image', highResImageUrl(img.src));
    });
    pickAll(tweetEl, CONFIG.selectors.videoPlayer).forEach((player) => {
      const video = player.querySelector('video[poster]') || player.querySelector('video');
      const poster = video && video.getAttribute('poster');
      if (poster) add('video-poster', poster);
    });
    return links;
  }

  function replyProbeTweetRecord(tweetEl) {
    if (!tweetEl) return null;
    // Promoted posts in timelines commonly have status/analytics links but no timestamp.
    // Requiring X's canonical time link prevents ads from inflating the probe count.
    const time = pick(tweetEl, CONFIG.selectors.timeLink, { quiet: true });
    const anchor = time && time.closest('a');
    const id = anchor && statusIdFromUrl(anchor.getAttribute('href') || anchor.href);
    if (!id) return null;
    let pathname = '';
    try {
      pathname = new URL(anchor.href, location.origin).pathname;
    } catch {
      pathname = anchor.getAttribute('href') || '';
    }
    const handleMatch = pathname.match(/^\/([^/]+)\/status\/\d+/);
    const textEl = pick(tweetEl, CONFIG.selectors.tweetText, { quiet: true });
    const text = String((textEl && textEl.textContent) || '')
      .replace(/\s+/g, ' ')
      .trim();
    const datetime = String(time.getAttribute('datetime') || '');
    const seenAt = new Date().toISOString();
    return {
      id,
      handle: handleMatch ? handleMatch[1] : '',
      displayName: replyDisplayNameFromTweet(tweetEl),
      url: normalizeStatusUrl(anchor.href),
      text: text.slice(0, REPLY_ARCHIVE_TEXT_MAX),
      // X truncates long replies in the timeline DOM; the GraphQL note text wins later.
      truncated: /[…]$/.test(text) || text.length > REPLY_ARCHIVE_TEXT_MAX,
      createdAt: datetime,
      mediaLinks: replyMediaLinksFromTweet(tweetEl),
      seenAt,
      firstSeenAt: seenAt,
      lastSeenAt: seenAt,
    };
  }

  function captureVisibleReplyProbeTweets(records, rootStatusId, options = {}) {
    let added = 0;
    const column =
      options.column || pick(document, CONFIG.selectors.primaryColumn, { quiet: true });
    const tweetEls = topLevelTweetEls(column || document).sort(compareDocumentOrder);
    for (const tweetEl of tweetEls) {
      if (options.surface === 'relevant' && column && hasThreadBoundaryBefore(tweetEl, column)) {
        break;
      }
      const record = replyProbeTweetRecord(tweetEl);
      if (!record || record.id === String(rootStatusId || '') || records.has(record.id)) continue;
      record.provenance = 'dom-observed';
      record.discoveredSurface = options.surface || replyProbeSurfaceFromUrl(location.href);
      record.discoveredSurfaces = [record.discoveredSurface];
      records.set(record.id, record);
      added += 1;
    }
    return added;
  }

  /**
   * Should the probe keep waiting instead of concluding "no-results"?
   *
   * Counted in REPLIES, never in tweets. The first version counted every rendered
   * tweet, which is 0 only on a search surface: on a focused post ("Relevant") the
   * root post always renders, so the count was 1 from the first tick and the grace
   * window could never apply to the surface that needs it most. Run live against a
   * ~1,000-reply conversation, that ended the probe after 13 seconds with zero DOM
   * replies captured.
   */
  function replyProbeStillWarmingUp(visibleReplies, elapsedMs, emptyGraceMs) {
    return Number(visibleReplies) === 0 && Number(elapsedMs) < Number(emptyGraceMs);
  }

  /**
   * Empty placeholder records for every reply id the audit knows about but the
   * archive has no body for.
   *
   * This is the difference between an id inventory and an archive. Measured live on
   * 2026-08-17: the audit held 1,094 ids (1,087 of them seen in the DOM, with handle
   * and permalink) while the archive held 79 bodies - because those ids were observed
   * in runs where the archive was broken or did not exist yet. The ids survived; the
   * content did not. Seeding them lets the syndication round fetch the bodies, which
   * is the only path from "we saw 1,087 replies" to "we have 1,087 replies".
   *
   * Prefers the full inventory and falls back to knownGaps for older audit payloads.
   */
  function replyArchiveGapSeeds(gapReport, rootStatusId, existingRecords = [], surface = '') {
    const root = String(rootStatusId || '');
    const withBody = new Set(
      (existingRecords || [])
        .filter((record) => record && String(record.text || '').trim())
        .map((record) => String(record.id))
    );
    const alreadySeeded = new Set(
      (existingRecords || []).map((record) => String(record && record.id))
    );
    const source =
      (gapReport && gapReport.inventory && gapReport.inventory.length && gapReport.inventory) ||
      (gapReport && gapReport.knownGaps) ||
      [];
    const seen = new Set();
    return source
      .map((entry) => (entry && typeof entry === 'object' ? entry : { id: entry }))
      .filter((entry) => {
        const id = String(entry.id || entry.replyId || '');
        if (!/^\d+$/.test(id) || id === root) return false;
        if (withBody.has(id) || alreadySeeded.has(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map((entry) => {
        const id = String(entry.id || entry.replyId);
        return {
          id,
          conversationId: root,
          // Keep whatever the audit already knows; recovery overwrites with the real body.
          handle: String(entry.handle || ''),
          url: String(entry.url || '') || `https://x.com/i/web/status/${id}`,
          text: '',
          provenance: entry.provenance || 'network-confirmed',
          discoveredSurfaces: entry.discoveredSurfaces || (surface ? [surface] : []),
        };
      });
  }

  function replyProbeConversationBoundaryVisible(root = document) {
    const selector = CONFIG.selectors.threadBoundaryHeading.join(',');
    return Array.from((root && root.querySelectorAll(selector)) || []).some((heading) =>
      THREAD_BOUNDARY_TEXT.test(String(heading.textContent || '').replace(/\s+/g, ' '))
    );
  }

  function readReplyProbePending() {
    try {
      const value = JSON.parse(sessionStorage.getItem(REPLY_PROBE_PENDING_KEY) || 'null');
      if (!value || !/^\d+$/.test(String(value.rootStatusId || ''))) return null;
      return value;
    } catch {
      return null;
    }
  }

  function readReplyProbeHistory() {
    try {
      const value = JSON.parse(localStorage.getItem(REPLY_PROBE_HISTORY_KEY) || '[]');
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function replyProbeSurfaceFromUrl(url) {
    try {
      const parsed = new URL(String(url || ''), location.origin);
      if (/\/status\/\d+/.test(parsed.pathname)) return 'relevant';
      return parsed.searchParams.get('f') === 'live' ? 'latest' : 'top';
    } catch {
      return 'latest';
    }
  }

  function compactReplyProbeHistoryEntry(result) {
    const surface = result.surface || replyProbeSurfaceFromUrl(result.sourceUrl);
    const compactRecord = (record, provenance) => {
      const discoveredSurfaces = Array.from(
        new Set(
          [
            ...(Array.isArray(record.discoveredSurfaces) ? record.discoveredSurfaces : []),
            record.discoveredSurface,
            surface,
          ].filter(Boolean)
        )
      ).sort();
      return {
        id: String(record.id || ''),
        handle: String(record.handle || ''),
        url: String(record.url || ''),
        provenance: String(record.provenance || provenance),
        discoveredSurface: discoveredSurfaces[0] || surface,
        discoveredSurfaces,
      };
    };
    return {
      contractVersion: 2,
      rootStatusId: result.rootStatusId,
      surface,
      runCount: 1,
      expectedDisplayedReplies: result.expectedDisplayedReplies,
      uniquePostsCaptured: result.uniquePostsCaptured,
      knownReplyIds: result.gapReport ? result.gapReport.knownReplyIds : 0,
      knownGapCount: result.gapReport ? result.gapReport.knownGaps.length : 0,
      unidentifiedResidual: result.gapReport ? result.gapReport.unidentifiedResidual : 0,
      startedAt: result.startedAt,
      finishedAt: result.finishedAt,
      elapsedMs: result.elapsedMs,
      stopReason: result.stopReason,
      sourceUrl: result.sourceUrl,
      records: (result.records || []).map((record) => compactRecord(record, 'dom-observed')),
      networkRecords: (result.networkRecords || []).map((record) =>
        compactRecord(record, 'network-confirmed')
      ),
    };
  }

  function mergeReplyProbeRecordLists(existing = [], incoming = []) {
    const byId = new Map();
    [...existing, ...incoming].forEach((record) => {
      const id = String((record && record.id) || '');
      if (!/^\d+$/.test(id)) return;
      const prior = byId.get(id) || {};
      const discoveredSurfaces = Array.from(
        new Set(
          [
            ...(Array.isArray(prior.discoveredSurfaces) ? prior.discoveredSurfaces : []),
            prior.discoveredSurface,
            ...(Array.isArray(record.discoveredSurfaces) ? record.discoveredSurfaces : []),
            record.discoveredSurface,
          ].filter(Boolean)
        )
      ).sort();
      byId.set(id, {
        ...prior,
        ...record,
        id,
        handle: record.handle || prior.handle || '',
        url: record.url || prior.url || '',
        provenance: record.provenance || prior.provenance || '',
        discoveredSurface: discoveredSurfaces[0] || '',
        discoveredSurfaces,
      });
    });
    return Array.from(byId.values()).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }

  function mergeReplyProbeHistory(history, incoming) {
    const byKey = new Map();
    [...(history || []), incoming].filter(Boolean).forEach((entry) => {
      const rootStatusId = String(entry.rootStatusId || '');
      const surface = entry.surface || replyProbeSurfaceFromUrl(entry.sourceUrl);
      if (!/^\d+$/.test(rootStatusId)) return;
      const key = `${rootStatusId}:${surface}`;
      const prior = byKey.get(key);
      if (!prior) {
        byKey.set(key, {
          ...entry,
          contractVersion: 2,
          rootStatusId,
          surface,
          runCount: Math.max(1, Number(entry.runCount) || 1),
          records: mergeReplyProbeRecordLists([], entry.records),
          networkRecords: mergeReplyProbeRecordLists([], entry.networkRecords),
        });
        return;
      }
      const records = mergeReplyProbeRecordLists(prior.records, entry.records);
      const networkRecords = mergeReplyProbeRecordLists(prior.networkRecords, entry.networkRecords);
      byKey.set(key, {
        ...prior,
        ...entry,
        contractVersion: 2,
        rootStatusId,
        surface,
        runCount: (Number(prior.runCount) || 1) + (Number(entry.runCount) || 1),
        startedAt:
          [prior.startedAt, entry.startedAt].filter(Boolean).sort()[0] || entry.startedAt || '',
        finishedAt:
          [prior.finishedAt, entry.finishedAt].filter(Boolean).sort().pop() ||
          entry.finishedAt ||
          '',
        records,
        networkRecords,
        uniquePostsCaptured: records.length,
        knownReplyIds: new Set([
          ...records.map((record) => record.id),
          ...networkRecords.map((record) => record.id),
        ]).size,
      });
    });
    const merged = Array.from(byKey.values()).sort((a, b) =>
      String(b.finishedAt || '').localeCompare(String(a.finishedAt || ''))
    );
    const retainedRoots = [];
    merged.forEach((entry) => {
      if (!retainedRoots.includes(entry.rootStatusId)) retainedRoots.push(entry.rootStatusId);
    });
    const allowedRoots = new Set(retainedRoots.slice(0, REPLY_PROBE_HISTORY_ROOT_MAX));
    return merged.filter((entry) => allowedRoots.has(entry.rootStatusId));
  }

  function writeReplyProbeResult(result) {
    try {
      localStorage.setItem(REPLY_PROBE_LAST_KEY, JSON.stringify(result));
      const history = readReplyProbeHistory();
      localStorage.setItem(
        REPLY_PROBE_HISTORY_KEY,
        JSON.stringify(mergeReplyProbeHistory(history, compactReplyProbeHistoryEntry(result)))
      );
    } catch (error) {
      result.storageError = String((error && error.message) || error || 'storage failed');
    }
  }

  function buildReplyGapReport({
    rootStatusId,
    expectedDisplayedReplies = 0,
    domRecords = new Map(),
    networkRecords = [],
    history = [],
    surface = 'latest',
  }) {
    const root = String(rootStatusId || '');
    const completeById = new Map();
    const mergeRecord = (prior = {}, record = {}, fallbackSurface = surface) => {
      const discoveredSurfaces = Array.from(
        new Set(
          [
            ...(Array.isArray(prior.discoveredSurfaces) ? prior.discoveredSurfaces : []),
            prior.discoveredSurface,
            ...(Array.isArray(record.discoveredSurfaces) ? record.discoveredSurfaces : []),
            record.discoveredSurface,
            fallbackSurface,
          ].filter(Boolean)
        )
      ).sort();
      return {
        ...prior,
        ...record,
        handle: record.handle || prior.handle || '',
        url: record.url || prior.url || '',
        discoveredSurface: discoveredSurfaces[0] || fallbackSurface,
        discoveredSurfaces,
      };
    };
    if (domRecords instanceof Map) {
      domRecords.forEach((record, id) =>
        completeById.set(String(id), mergeRecord(completeById.get(String(id)), record, surface))
      );
    }
    const surfaces = new Set([surface]);
    (history || []).forEach((entry) => {
      if (!entry || String(entry.rootStatusId || '') !== root) return;
      const entrySurface = entry.surface || replyProbeSurfaceFromUrl(entry.sourceUrl);
      surfaces.add(entrySurface);
      (entry.records || []).forEach((record) => {
        if (record && /^\d+$/.test(String(record.id || ''))) {
          const id = String(record.id);
          completeById.set(id, mergeRecord(completeById.get(id), record, entrySurface));
        }
      });
    });
    const completeIds = new Set(completeById.keys());
    completeIds.delete(root);
    const networkById = new Map();
    const addNetworkRecord = (record, discoveredSurface = surface) => {
      if (
        !record ||
        record.id === root ||
        (record.conversationId && String(record.conversationId) !== root) ||
        !/^\d+$/.test(String(record.id || ''))
      )
        return;
      const id = String(record.id);
      const existing = networkById.get(id) || {};
      const handle = record.handle || existing.handle || '';
      networkById.set(
        id,
        mergeRecord(
          existing,
          {
            ...existing,
            ...record,
            id,
            conversationId: root,
            handle,
            url:
              record.url ||
              existing.url ||
              (handle
                ? `https://x.com/${handle}/status/${id}`
                : `https://x.com/i/web/status/${id}`),
            discoveredSurface: record.discoveredSurface || discoveredSurface,
          },
          discoveredSurface
        )
      );
    };
    (networkRecords || []).forEach((record) => addNetworkRecord(record, surface));
    (history || []).forEach((entry) => {
      if (!entry || String(entry.rootStatusId || '') !== root) return;
      const entrySurface = entry.surface || replyProbeSurfaceFromUrl(entry.sourceUrl);
      (entry.networkRecords || []).forEach((record) => addNetworkRecord(record, entrySurface));
    });
    const knownIds = new Set([...completeIds, ...networkById.keys()]);
    const inventory = Array.from(knownIds)
      .map((id) => {
        const domRecord = completeById.get(id);
        const networkRecord = networkById.get(id);
        const record = mergeRecord(domRecord, networkRecord, surface);
        const captureStatus = domRecord ? 'captured' : 'network-only';
        const provenance = domRecord
          ? networkRecord
            ? 'network-confirmed+dom'
            : 'dom-only'
          : 'network-confirmed';
        return {
          ...record,
          id,
          conversationId: root,
          captureStatus,
          provenance,
          reason: domRecord
            ? 'seen-in-dom'
            : record.unavailable
              ? record.unavailableReason || 'unavailable'
              : record.text
                ? 'not-seen-in-dom'
                : 'missing-text',
        };
      })
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const knownGaps = inventory.filter((record) => record.captureStatus === 'network-only');
    const expected = Math.max(0, Number(expectedDisplayedReplies) || 0);
    return {
      contractVersion: 2,
      rootStatusId: root,
      surface,
      surfaces: Array.from(surfaces).sort(),
      expectedDisplayedReplies: expected,
      publicReplyCountReference: expected,
      publicReplyCountComparable: false,
      completeDomRecords: completeIds.size,
      domObservedUnion: completeIds.size,
      networkReplyIds: networkById.size,
      knownReplyIds: knownIds.size,
      knownConversationIds: knownIds.size,
      inventory,
      knownGaps,
      unidentifiedResidual: null,
    };
  }

  function csvCell(value) {
    let text = String(value == null ? '' : value);
    // Spreadsheet formula injection: a reply is attacker-controlled text, and a cell that
    // starts with = + - @ tab or CR runs as a formula when the archive is opened in Excel
    // or Sheets. A leading single quote makes it plain text (OWASP guidance). Numbers
    // (counts) are ours and never start with a sign we did not write.
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function replyGapReportCsv(report) {
    const columns = [
      'record_type',
      'reply_id',
      'url',
      'handle',
      'provenance',
      'surfaces',
      'capture_status',
      'reason',
      'conversation_id',
      'text_preview',
    ];
    const summary = [
      'summary',
      '',
      '',
      '',
      '',
      '',
      'summary',
      `surfaces=${(report.surfaces || []).join('+')}; x_public_reply_count_reference=${report.publicReplyCountReference || 0}; not_completeness_denominator=true; best_effort=true; cannot_detect=deleted+private+never-delivered; dom_observed_union=${report.domObservedUnion}; known_conversation_ids=${report.knownConversationIds}; network_only_gaps=${report.knownGaps.length}`,
      report.rootStatusId,
      '',
    ];
    const rows = (report.inventory || report.knownGaps || []).map((record) => [
      record.captureStatus === 'network-only' ? 'known-gap' : 'captured',
      record.id,
      record.url,
      record.handle,
      record.provenance,
      (record.discoveredSurfaces || [record.discoveredSurface]).filter(Boolean).join('+'),
      record.captureStatus,
      record.reason,
      record.conversationId,
      String(record.text || '').slice(0, 500),
    ]);
    return `\ufeff${[columns, summary, ...rows]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n')}\r\n`;
  }

  function downloadReplyGapReport(result) {
    const report = result && result.gapReport;
    if (!report) return false;
    const filename = `sourcecapsule-reply-gaps-${report.rootStatusId || 'unknown'}.csv`;
    downloadBlob(
      filename,
      new Blob([replyGapReportCsv(report)], { type: 'text/csv;charset=utf-8' })
    );
    return true;
  }

  function buildStoredReplyAudit(
    rootStatusId,
    publicReplyCountReference = 0,
    networkRecords = getCapturedSearchTimelineReplies(rootStatusId),
    history = readReplyProbeHistory()
  ) {
    const gapReport = buildReplyGapReport({
      rootStatusId,
      expectedDisplayedReplies: publicReplyCountReference,
      domRecords: new Map(),
      networkRecords,
      history,
      surface: 'relevant',
    });
    return {
      contractVersion: 2,
      rootStatusId: String(rootStatusId || ''),
      surface: 'combined',
      expectedDisplayedReplies: Number(publicReplyCountReference) || 0,
      gapReport,
    };
  }

  // NOTE: the standalone "download reply audit CSV" action was removed when the archive
  // shipped - the audit is now the receipt section inside the archive's Markdown, and
  // the gap rows are listed there by id. `buildStoredReplyAudit` stays as the shared
  // report builder (and remains covered by tests).

  // -------------------------------------------------------------------------
  // Reply ARCHIVE.
  //
  // The auditor above answers "which reply IDs exist?". This answers the thing
  // that actually ships: "what did they SAY?". Every reply keeps its full text,
  // author, timestamp, parent, and media links, merged across every surface and
  // every re-run so content can only ever accumulate - never be overwritten by a
  // later, thinner sighting of the same reply.
  // -------------------------------------------------------------------------

  const REPLY_ARCHIVE_KEY_PREFIX = 'sourcecapsule:reply-archive:';
  const REPLY_ARCHIVE_TABLE = 'reply-archive';

  /**
   * The identity of the underlying asset, not of the URL string that happens to name it.
   *
   * X serves one image under several interchangeable URLs: with and without a file
   * extension before the query (`/media/<id>?format=jpg` vs `/media/<id>.jpg?format=jpg`)
   * and at different `name=` renditions. The DOM and GraphQL layers each prefer a
   * different form, so keying on the raw string recorded every image both layers saw
   * twice - measured live at 311 image links covering 162 distinct images.
   *
   * Only the known twimg shapes are canonicalised; any other URL keeps its full string,
   * because dropping a query from an arbitrary host could merge genuinely distinct media.
   */
  function replyArchiveMediaIdentity(url) {
    const raw = String(url || '');
    const image = raw.match(/^https?:\/\/pbs\.twimg\.com\/([^?#]+?)(?:\.[A-Za-z0-9]+)?(?:[?#]|$)/);
    if (image) return `pbs:${image[1]}`;
    const video = raw.match(/^https?:\/\/video\.twimg\.com\/([^?#]+)/);
    if (video) return `video:${video[1]}`;
    return raw;
  }

  function replyArchiveMediaKey(media) {
    return `${media.type || ''}|${replyArchiveMediaIdentity(media.url)}`;
  }

  /** Prefer the full-size rendition when two URLs name the same asset. */
  function richerMediaUrl(existing, incoming) {
    if (!existing) return incoming;
    if (!incoming) return existing;
    const orig = (url) => /[?&]name=orig(?:&|$)/.test(String(url));
    if (orig(incoming) && !orig(existing)) return incoming;
    return existing;
  }

  function mergeReplyMediaLinks(prior = [], incoming = []) {
    const byKey = new Map();
    [...(Array.isArray(prior) ? prior : []), ...(Array.isArray(incoming) ? incoming : [])].forEach(
      (media) => {
        if (!media || !media.url) return;
        const key = replyArchiveMediaKey(media);
        const existing = byKey.get(key) || {};
        byKey.set(key, {
          ...existing,
          ...media,
          url: richerMediaUrl(existing.url, media.url),
          poster: media.poster || existing.poster || '',
          permalink: media.permalink || existing.permalink || '',
        });
      }
    );
    return Array.from(byKey.values());
  }

  /** Union the provenance atoms of two sightings without inventing a new vocabulary. */
  function mergeReplyProvenance(...values) {
    const atoms = values
      .filter(Boolean)
      .flatMap((value) => String(value).split('+'))
      .filter(Boolean);
    const hasDom = atoms.some((atom) => /dom/i.test(atom));
    const hasNetwork = atoms.some((atom) => /network/i.test(atom));
    const hasSyndication = atoms.some((atom) => /syndication/i.test(atom));
    const parts = [];
    if (hasNetwork) parts.push('network-confirmed');
    if (hasDom) parts.push(parts.length ? 'dom' : 'dom-observed');
    if (hasSyndication) parts.push('syndication');
    return parts.join('+') || atoms[0] || '';
  }

  /**
   * Merge reply records by id. The invariant that matters: a field that already holds
   * content is NEVER replaced by an empty one, and the LONGER text always wins (a
   * truncated timeline preview must lose to the full note text). This is the exact
   * defect that made the previous iteration an ID inventory instead of an archive.
   */
  function mergeReplyArchiveRecords(existing = [], incoming = []) {
    const byId = new Map();
    [...(existing || []), ...(incoming || [])].forEach((record) => {
      if (!record) return;
      const id = String(record.id || '');
      if (!/^\d+$/.test(id)) return;
      const prior = byId.get(id) || {};
      const priorText = String(prior.text || '');
      const nextText = String(record.text || '');
      const text = nextText.length > priorText.length ? nextText : priorText;
      const surfaces = Array.from(
        new Set(
          [
            ...(Array.isArray(prior.discoveredSurfaces) ? prior.discoveredSurfaces : []),
            prior.discoveredSurface,
            ...(Array.isArray(record.discoveredSurfaces) ? record.discoveredSurfaces : []),
            record.discoveredSurface,
          ].filter(Boolean)
        )
      ).sort();
      const seenTimes = [
        prior.firstSeenAt,
        prior.lastSeenAt,
        prior.seenAt,
        record.firstSeenAt,
        record.lastSeenAt,
        record.seenAt,
      ]
        .filter(Boolean)
        .sort();
      byId.set(id, {
        ...prior,
        ...record,
        id,
        handle: record.handle || prior.handle || '',
        displayName: record.displayName || prior.displayName || '',
        url:
          record.url ||
          prior.url ||
          (record.handle || prior.handle
            ? `https://x.com/${record.handle || prior.handle}/status/${id}`
            : `https://x.com/i/web/status/${id}`),
        text,
        // Truncation is only still true if the winning text is itself the truncated one.
        truncated: text === nextText ? Boolean(record.truncated) : Boolean(prior.truncated),
        createdAt: record.createdAt || prior.createdAt || '',
        parentId: record.parentId || prior.parentId || '',
        conversationId: record.conversationId || prior.conversationId || '',
        mediaLinks: mergeReplyMediaLinks(prior.mediaLinks, record.mediaLinks),
        unavailable: Boolean(record.unavailable || prior.unavailable),
        unavailableReason: record.unavailableReason || prior.unavailableReason || '',
        provenance: mergeReplyProvenance(prior.provenance, record.provenance),
        discoveredSurface: surfaces[0] || '',
        discoveredSurfaces: surfaces,
        firstSeenAt: seenTimes[0] || '',
        lastSeenAt: seenTimes[seenTimes.length - 1] || '',
      });
    });
    return Array.from(byId.values()).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }

  /**
   * IndexedDB-backed archive storage. Measured before choosing: a 1,000-reply
   * conversation runs to a few MB once full text and media links are kept, and the
   * history holds several roots - which overruns localStorage's ~5 MB origin quota and
   * would fail as a silent QuotaExceededError. IndexedDB is the primary; localStorage is
   * a last-resort fallback, and either way a write failure is RETURNED, never swallowed.
   */
  function indexedDbReplyArchiveBackend(factory) {
    const idb =
      factory ||
      (typeof indexedDB !== 'undefined' && indexedDB) ||
      (typeof window !== 'undefined' && window.indexedDB) ||
      null;
    if (!idb) return null;
    // Shared with the library's handle store: one opener, so neither can strand the other.
    const open = () => openSharedIdb(idb);
    const run = (mode, fn) =>
      open().then(
        (db) =>
          new Promise((resolve, reject) => {
            const tx = db.transaction(REPLY_ARCHIVE_TABLE, mode);
            const request = fn(tx.objectStore(REPLY_ARCHIVE_TABLE));
            tx.oncomplete = () => {
              db.close();
              resolve(request ? request.result : undefined);
            };
            tx.onabort = () => {
              db.close();
              reject(tx.error || new Error('indexedDB transaction aborted'));
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error || new Error('indexedDB transaction failed'));
            };
          })
      );
    return {
      name: 'indexeddb',
      get: (key) => run('readonly', (store) => store.get(key)),
      set: (key, value) => run('readwrite', (store) => store.put(value, key)).then(() => undefined),
    };
  }

  function localStorageReplyArchiveBackend() {
    return {
      name: 'localstorage',
      async get(key) {
        return localStorage.getItem(key);
      },
      async set(key, value) {
        localStorage.setItem(key, JSON.stringify(value));
      },
    };
  }

  function defaultReplyArchiveBackend() {
    return indexedDbReplyArchiveBackend() || localStorageReplyArchiveBackend();
  }

  function createReplyArchiveStore(adapter) {
    const backend = adapter || defaultReplyArchiveBackend();
    const keyFor = (rootStatusId) => `${REPLY_ARCHIVE_KEY_PREFIX}${String(rootStatusId || '')}`;
    const errorText = (error) => String((error && error.message) || error || 'storage failed');
    const store = {
      name: backend.name || 'unknown',
      async load(rootStatusId) {
        const root = String(rootStatusId || '');
        try {
          const raw = await backend.get(keyFor(root));
          const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
          const records = Array.isArray(value && value.records) ? value.records : [];
          return {
            rootStatusId: root,
            backend: store.name,
            updatedAt: String((value && value.updatedAt) || ''),
            records: mergeReplyArchiveRecords([], records),
            storageError: '',
          };
        } catch (error) {
          return {
            rootStatusId: root,
            backend: store.name,
            updatedAt: '',
            records: [],
            storageError: errorText(error),
          };
        }
      },
      async save(rootStatusId, records) {
        const root = String(rootStatusId || '');
        const prior = await store.load(root);
        const merged = mergeReplyArchiveRecords(prior.records, records || []);
        if (prior.storageError) {
          // load() answers an unreadable archive with `records: []`. Writing `merged` now
          // would replace everything stored with just this pass, so refuse and report.
          return {
            ok: false,
            backend: store.name,
            records: merged,
            replyCount: merged.length,
            approxBytes: 0,
            storageError: `existing archive could not be read, so nothing was overwritten: ${prior.storageError}`,
            updatedAt: '',
          };
        }
        const payload = {
          contractVersion: 3,
          rootStatusId: root,
          updatedAt: new Date().toISOString(),
          records: merged,
        };
        try {
          await backend.set(keyFor(root), payload);
          return {
            ok: true,
            backend: store.name,
            records: merged,
            replyCount: merged.length,
            approxBytes: JSON.stringify(payload).length,
            storageError: prior.storageError || '',
            updatedAt: payload.updatedAt,
          };
        } catch (error) {
          return {
            ok: false,
            backend: store.name,
            records: merged,
            replyCount: merged.length,
            approxBytes: JSON.stringify(payload).length,
            storageError: errorText(error),
            updatedAt: '',
          };
        }
      },
    };
    return store;
  }

  // One probe pass saves up to three times (capture, gap seeds, recovery). Each save reloads
  // the STORED archive, so a write that failed would be forgotten by the next one. This holds
  // the merged result in memory and re-sends it, so a failed write is retried rather than lost,
  // and keeps every storage error for the caller to report. Merging goes through
  // mergeReplyArchiveRecords, so content still only accumulates.
  function createReplyProbeArchiveWriter(store, rootStatusId) {
    let held = [];
    const errors = [];
    return {
      errors,
      async save(records) {
        const outcome = await store.save(
          rootStatusId,
          mergeReplyArchiveRecords(held, records || [])
        );
        held = outcome.records;
        if (!outcome.ok) errors.push(outcome.storageError);
        return outcome;
      },
    };
  }

  let replyArchiveStore = null;
  function getReplyArchiveStore() {
    if (!replyArchiveStore) replyArchiveStore = createReplyArchiveStore();
    return replyArchiveStore;
  }

  function buildReplyArchive({
    rootStatusId,
    rootPost = null,
    records = [],
    gapReport = null,
    updatedAt = '',
    backend = '',
    storageError = '',
  }) {
    // Defence in depth: archives written before the root post was filtered on input
    // still hold it, and it must never be rendered as one of its own replies.
    const merged = mergeReplyArchiveRecords([], records).filter(
      (record) => String(record.id) !== String(rootStatusId || '')
    );
    const surfaces = Array.from(
      new Set(merged.flatMap((record) => record.discoveredSurfaces || []))
    ).sort();
    return {
      contractVersion: 3,
      rootStatusId: String(rootStatusId || ''),
      rootPost: rootPost || null,
      generatedAt: new Date().toISOString(),
      updatedAt: String(updatedAt || ''),
      backend: String(backend || ''),
      storageError: String(storageError || ''),
      surfaces,
      records: merged,
      replyCount: merged.length,
      withTextCount: merged.filter((record) => String(record.text || '').trim()).length,
      truncatedCount: merged.filter((record) => record.truncated).length,
      mediaLinkCount: merged.reduce(
        (total, record) => total + ((record.mediaLinks || []).length || 0),
        0
      ),
      gapReport: gapReport || null,
    };
  }

  /**
   * Order replies as a conversation tree. Any reply whose parent is not itself in the
   * archive is treated as top-level, so a partially-captured conversation still renders
   * every reply it holds rather than hiding orphans.
   */
  function replyArchiveTree(archive) {
    const records = (archive && archive.records) || [];
    const byId = new Map(records.map((record) => [String(record.id), record]));
    const children = new Map();
    const roots = [];
    records.forEach((record) => {
      const parentId = String(record.parentId || '');
      if (parentId && parentId !== String(record.id) && byId.has(parentId)) {
        if (!children.has(parentId)) children.set(parentId, []);
        children.get(parentId).push(record);
      } else {
        roots.push(record);
      }
    });
    // Undated replies (usually tombstones) sort LAST, not first — an empty string would
    // otherwise float removed content to the top of the conversation.
    const byTime = (a, b) => {
      const at = String(a.createdAt || '');
      const bt = String(b.createdAt || '');
      if (Boolean(at) !== Boolean(bt)) return at ? -1 : 1;
      return at.localeCompare(bt) || String(a.id).localeCompare(String(b.id));
    };
    const out = [];
    const visited = new Set();
    const walk = (record, depth) => {
      const id = String(record.id);
      // Guard against a malformed parent cycle turning the render into a hang.
      if (visited.has(id)) return;
      visited.add(id);
      out.push({ record, depth });
      (children.get(id) || []).sort(byTime).forEach((child) => walk(child, depth + 1));
    };
    roots.sort(byTime).forEach((record) => walk(record, 0));
    // Anything trapped in a cycle still belongs in the archive.
    records
      .filter((record) => !visited.has(String(record.id)))
      .forEach((record) => {
        visited.add(String(record.id));
        out.push({ record, depth: 0 });
      });
    return out;
  }

  function replyArchiveReceiptLines(archive) {
    const gapReport = archive.gapReport || {};
    // The gap report is computed BEFORE the recovery round, so once recovery works the
    // raw list names replies whose bodies are in this very file. Listing a captured
    // reply as uncaptured is the archive lying about itself - keep only the ids that
    // genuinely still have no text.
    const bodyless = new Set(
      (archive.records || [])
        .filter((record) => !String((record && record.text) || '').trim())
        .map((record) => String(record.id))
    );
    const knownGaps = (gapReport.knownGaps || []).filter((gap) =>
      bodyless.has(String(gap && gap.id))
    );
    const gaps = knownGaps.length;
    return [
      '## Capture receipt',
      '',
      `- Replies archived with content: ${archive.withTextCount} of ${archive.replyCount}`,
      `- Media links recorded: ${archive.mediaLinkCount} (links only — reply media is not downloaded)`,
      `- Still truncated by X: ${archive.truncatedCount}`,
      `- Surfaces merged: ${(archive.surfaces.length ? archive.surfaces : ['none']).join(', ')}`,
      `- Conversation IDs known: ${gapReport.knownConversationIds || archive.replyCount}`,
      `- Known but uncaptured (network-only) replies: ${gaps}`,
      // `null` marks an omitted line; '' is a real blank line Markdown needs.
      archive.storageError ? `- **Storage error:** ${archive.storageError}` : null,
      archive.updatedAt ? `- Archive last written: ${archive.updatedAt}` : null,
      '',
      'This capture is **best effort**. X does not publish a complete reply list, and' +
        ' deleted, private, blocked, and never-delivered replies are undetectable. The' +
        ' X reply counter is a reference only, not a completeness denominator.',
      '',
      // Name the gaps rather than only counting them: these are replies X confirmed
      // exist but never handed over, and the reader is entitled to know which.
      ...(gaps
        ? [
            `### Known but uncaptured replies (${gaps})`,
            '',
            ...knownGaps.map(
              (gap) =>
                `- ${gap.id}${gap.handle ? ` · @${gap.handle}` : ''} · ${gap.reason || 'not-seen'} · <${gap.url || ''}>`
            ),
            '',
          ]
        : []),
    ].filter((line) => line !== null);
  }

  function renderReplyArchiveMarkdown(archive) {
    const rootPost = archive.rootPost || {};
    const rootUrl = rootPost.url || `https://x.com/i/web/status/${archive.rootStatusId}`;
    const lines = [
      // handleFromSourceUrl already returns "@name", so prepending another @ printed
      // "Replies to @@aleabitoreddit" in the live archive. Normalize either shape.
      `# Replies to ${rootPost.handle ? `@${String(rootPost.handle).replace(/^@+/, '')}` : 'post'} ${archive.rootStatusId}`,
      '',
      `Source: ${rootUrl}`,
      `Replies archived: ${archive.replyCount}`,
      `Generated: ${archive.generatedAt}`,
      '',
      ...replyArchiveReceiptLines(archive),
      '## Replies',
      '',
    ];
    const tree = replyArchiveTree(archive);
    if (!tree.length) lines.push('_No replies captured for this post yet._', '');
    tree.forEach(({ record, depth }) => {
      const pad = '  '.repeat(depth);
      const who = [record.displayName, record.handle ? `@${record.handle}` : '']
        .filter(Boolean)
        .join(' ');
      const when = record.createdAt || 'unknown time';
      lines.push(`${pad}- **${who || 'Unknown author'}** · ${when} · <${record.url || ''}>`);
      // Decode on the way OUT as well as on the way in: records captured before the
      // capture-side fix are already in the store, and the merge invariant will never
      // overwrite them, so a live archive still holds "-&gt;" in real reply bodies.
      const text = decodeBasicEntities(record.text || '').trim();
      if (text) {
        text.split('\n').forEach((line) => lines.push(`${pad}  ${line}`));
        if (record.truncated) lines.push(`${pad}  _(X delivered only a truncated preview.)_`);
      } else if (record.unavailable) {
        lines.push(`${pad}  _(Unavailable on X: ${record.unavailableReason || 'removed'}.)_`);
      } else {
        lines.push(`${pad}  _(No text content was ever delivered for this reply.)_`);
      }
      (record.mediaLinks || []).forEach((media) => {
        const poster = media.poster ? ` (poster: ${media.poster})` : '';
        lines.push(`${pad}  - ${media.type}: ${media.url}${poster}`);
      });
      lines.push('');
    });
    return lines.join('\n');
  }

  function replyArchiveCsv(archive) {
    const columns = [
      'reply_id',
      'parent_id',
      'conversation_id',
      'handle',
      'display_name',
      'created_at',
      'url',
      'text',
      'truncated',
      'media_count',
      'media_links',
      'surfaces',
      'provenance',
      'unavailable',
    ];
    const rows = replyArchiveTree(archive).map(({ record }) => [
      record.id,
      record.parentId || '',
      record.conversationId || archive.rootStatusId,
      record.handle || '',
      record.displayName || '',
      record.createdAt || '',
      record.url || '',
      // Full text on purpose: this file IS the archive, not a preview of one.
      decodeBasicEntities(record.text || ''),
      record.truncated ? 'true' : 'false',
      (record.mediaLinks || []).length,
      (record.mediaLinks || [])
        .map(
          (media) => `${media.type}:${media.url}${media.poster ? ` (poster: ${media.poster})` : ''}`
        )
        .join(' | '),
      (record.discoveredSurfaces || []).join('+'),
      record.provenance || '',
      record.unavailable ? record.unavailableReason || 'true' : 'false',
    ]);
    return `\ufeff${[columns, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
  }

  // Bound the recovery round: this is the only part of the archive that makes network
  // calls. The old bound of 250 was set before we knew the audit routinely holds ~1,100
  // ids for a 1,000-reply conversation - it silently capped coverage at a quarter of
  // what was recoverable. The cap now sits above a full conversation so the limiting
  // factor is what X will actually serve, not an arbitrary number; the run stays paced
  // by the concurrency limit and reports progress while it works.
  const REPLY_ARCHIVE_SYNDICATION_MAX = 2000;
  const REPLY_ARCHIVE_SYNDICATION_CONCURRENCY = 3;
  // X has refused this lookup since December 2026 (#129). After this many refusals in a
  // row, stop asking for the rest of the round instead of sending up to 2,000 more.
  const REPLY_ARCHIVE_MAX_REFUSALS = 3;

  /**
   * Fill in replies X CONFIRMED exist (they arrived in a GraphQL payload) but never
   * rendered, so no layer ever saw their text. Posts X already sent to the page are used
   * first, with no request. The rest are fetched by id through the same syndication
   * endpoint the quote-card layer uses, until X refuses REPLY_ARCHIVE_MAX_REFUSALS times
   * in a row; what is left is counted in `refused`, never reported as gone. A 404 is
   * authoritative - the reply is deleted or protected - and is recorded as an honest
   * tombstone rather than retried or hidden.
   */
  async function enrichReplyArchiveViaSyndication(
    records,
    fetchFn = fetchTweetSyndication,
    options = {}
  ) {
    const limit = Number(options.max) || REPLY_ARCHIVE_SYNDICATION_MAX;
    const all = Array.isArray(records) ? records : [];
    const pending = all
      .filter(
        (record) =>
          record &&
          /^\d+$/.test(String(record.id || '')) &&
          !String(record.text || '').trim() &&
          !record.unavailable
      )
      .slice(0, limit);
    const patches = [];
    let recovered = 0;
    let unavailable = 0;
    let attempted = 0;
    let refused = 0;
    let refusalsInARow = 0;
    const errors = [];
    // Recovering a full conversation is minutes of work, so it must never look hung:
    // report every completion to the caller, which surfaces it as a live toast.
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
    const tick = () => {
      attempted += 1;
      if (onProgress) onProgress({ attempted, total: pending.length, recovered, unavailable });
    };
    await runWithConcurrency(
      pending.map((record) => String(record.id)),
      Number(options.concurrency) || REPLY_ARCHIVE_SYNDICATION_CONCURRENCY,
      async (id) => {
        try {
          const held = capturedTweets.has(id) ? capturedTweetPayload(capturedTweets.get(id)) : null;
          const fromPage = !!held && !!(held.text || (held.mediaDetails || []).length);
          if (!fromPage && refusalsInARow >= REPLY_ARCHIVE_MAX_REFUSALS) {
            refused += 1;
            return;
          }
          const payload = fromPage ? held : await fetchFn(id);
          if (!fromPage) refusalsInARow = 0;
          const note = (fromPage && payload.capturedNote && payload.capturedNote.text) || '';
          const text = decodeBasicEntities(
            note || (payload && (payload.text || payload.full_text)) || ''
          )
            .replace(/\r\n?/g, '\n')
            .replace(/[^\S\n]+/g, ' ')
            .replace(/ ?\n ?/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          // A 200 whose payload is a tombstone is as authoritative as a 404: the post is
          // gone on X. Record it instead of leaving the reply "uncaptured" with no reason.
          const typename = String((payload && payload.__typename) || '');
          if (!text && /Tombstone|Unavailable/i.test(typename)) {
            patches.push({
              id,
              unavailable: true,
              unavailableReason: `syndication ${typename}`,
              provenance: 'syndication',
            });
            unavailable += 1;
            return;
          }
          if (!text && !(payload && payload.mediaDetails)) {
            errors.push(`${id}: syndication returned no text or media`);
            return;
          }
          const user = (payload && payload.user) || {};
          const handle = String(user.screen_name || '');
          patches.push({
            id,
            handle,
            displayName: String(user.name || ''),
            url: handle
              ? `https://x.com/${handle}/status/${id}`
              : `https://x.com/i/web/status/${id}`,
            text: text.slice(0, REPLY_ARCHIVE_TEXT_MAX),
            // Without the captured note, a long-form post is only a preview.
            truncated: !!payload.note_tweet && !note,
            createdAt: safeIsoTime(payload.created_at || ''),
            parentId: String(payload.in_reply_to_status_id_str || ''),
            mediaLinks: replyMediaLinksFromLegacy({
              extended_entities: {
                media:
                  payload.mediaDetails ||
                  (payload.photos || []).map((photo) => ({ type: 'photo', ...photo })),
              },
            }),
            provenance: fromPage ? 'network-confirmed' : 'syndication',
          });
          recovered += 1;
        } catch (error) {
          if (error && error.status === 404) {
            patches.push({
              id,
              unavailable: true,
              unavailableReason: 'syndication 404 (deleted, protected, or suspended)',
              provenance: 'syndication',
            });
            unavailable += 1;
            refusalsInARow = 0;
            return;
          }
          if (error && error.status === 403) {
            refused += 1;
            refusalsInARow += 1;
            return;
          }
          errors.push(`${id}: ${(error && error.message) || error}`);
        } finally {
          tick();
        }
      }
    );
    if (refused) {
      errors.push(`X refused the reply lookup (HTTP 403); ${refused} replies left without text`);
    }
    return {
      records: mergeReplyArchiveRecords(all, patches),
      attempted: pending.length,
      recovered,
      unavailable,
      refused,
      // Deliberately surfaced, not swallowed: a silent recovery failure would look
      // identical to "X simply never delivered this reply".
      errors,
      skippedOverLimit: Math.max(
        0,
        all.filter((record) => record && !String(record.text || '').trim() && !record.unavailable)
          .length - pending.length
      ),
    };
  }

  /** What gap recovery did, in words for the final toast. Empty when there was no gap. */
  function replyRecoverySummary(outcome) {
    const { recovered = 0, unavailable = 0, refused = 0, errors = [] } = outcome || {};
    const replies = (n) => `${n} ${n === 1 ? 'reply' : 'replies'}`;
    const failed = errors.length - (refused ? 1 : 0);
    const parts = [];
    if (recovered)
      parts.push(`Recovered ${recovered} missing reply ${recovered === 1 ? 'text' : 'texts'}.`);
    if (unavailable) parts.push(`${replies(unavailable)} no longer on X.`);
    if (refused) {
      parts.push(
        `${replies(refused)} ${refused === 1 ? 'has' : 'have'} no text: X refused the lookup.`
      );
    }
    if (failed > 0) parts.push(`${replies(failed)} could not be fetched.`);
    return parts.join(' ');
  }

  /**
   * Load the stored archive for a root post and hand back both deliverables. Kept
   * separate from the download so tests (and the menu) can inspect it without a Blob.
   */
  async function loadReplyArchiveForPost(rootStatusId, publicReplyCountReference = 0) {
    const stored = await getReplyArchiveStore().load(rootStatusId);
    // The network layer may hold replies from THIS page load that no probe has run over
    // yet; fold them in so the download is never staler than what the browser has seen.
    const liveNetworkRecords = getCapturedSearchTimelineReplies(rootStatusId).map((record) => ({
      ...record,
      provenance: 'network-confirmed',
    }));
    const records = mergeReplyArchiveRecords(stored.records, liveNetworkRecords);
    const gapReport = buildReplyGapReport({
      rootStatusId,
      expectedDisplayedReplies: publicReplyCountReference,
      domRecords: new Map(),
      networkRecords: liveNetworkRecords,
      history: readReplyProbeHistory(),
      surface: 'relevant',
    });
    return buildReplyArchive({
      rootStatusId,
      rootPost: { handle: handleFromSourceUrl(location.href) || '', url: location.href },
      records,
      gapReport,
      updatedAt: stored.updatedAt,
      backend: stored.backend,
      storageError: stored.storageError,
    });
  }

  async function downloadReplyArchive(tweetEl) {
    const rootStatusId = tweetStatusId(tweetEl) || currentStatusId();
    if (!rootStatusId) {
      showToast('Open the original X post before downloading its reply archive.', { error: true });
      return false;
    }
    let archive;
    try {
      archive = await loadReplyArchiveForPost(rootStatusId, displayedReplyCount(tweetEl));
    } catch (error) {
      showToast(`Reply archive could not be read: ${error.message}`, { error: true, sticky: true });
      return false;
    }
    if (!archive.replyCount) {
      showToast(
        'No replies are archived for this post yet. Run “Capture replies (experimental)” first.',
        { error: true, sticky: true }
      );
      return false;
    }
    const base = `sourcecapsule-replies-${archive.rootStatusId}`;
    downloadBlob(
      `${base}.md`,
      new Blob([renderReplyArchiveMarkdown(archive)], { type: 'text/markdown;charset=utf-8' })
    );
    downloadBlob(
      `${base}.csv`,
      new Blob([replyArchiveCsv(archive)], { type: 'text/csv;charset=utf-8' })
    );
    showToast(
      `Reply archive: ${archive.withTextCount} of ${archive.replyCount} replies have text; ` +
        `${archive.mediaLinkCount} media links; ${archive.truncatedCount} still truncated by X. ` +
        `Markdown + CSV downloaded.${archive.storageError ? ` Storage warning: ${archive.storageError}` : ''}`,
      { sticky: true, error: Boolean(archive.storageError) }
    );
    return true;
  }

  function replyProbeMaxMs(surface) {
    if (surface === 'relevant') return 90000;
    if (surface === 'top') return 120000;
    return 240000;
  }

  function runPendingReplyProbe(pending) {
    setTimeout(() => {
      runReplyProbe(pending, { maxMs: replyProbeMaxMs(pending.surface) }).catch((error) => {
        writeReplyProbeResult({
          contractVersion: 2,
          rootStatusId: pending.rootStatusId,
          surface: pending.surface || 'latest',
          expectedDisplayedReplies: pending.expectedDisplayedReplies || 0,
          uniquePostsCaptured: 0,
          finishedAt: new Date().toISOString(),
          stopReason: 'error',
          error: String((error && error.message) || error || 'unknown error'),
          records: [],
          networkRecords: [],
        });
        showToast(`Reply probe failed: ${error.message}`, { error: true, sticky: true });
      });
    }, 1200);
  }

  const REPLY_PROBE_SURFACES = ['latest', 'top', 'relevant'];

  function replyProbeSurfaceLabel(surface) {
    if (surface === 'top') return 'Top';
    if (surface === 'relevant') return 'Relevant';
    return 'Latest';
  }

  /**
   * Hand control to the next surface in the pass.
   *
   * "relevant" is probed in place on the post page while the other two are X search
   * pages, so advancing is a navigation in every case - which is why the queue has to
   * live in sessionStorage rather than in a closure. Returns false when the pass is
   * over, so the caller can report the final result instead of chaining.
   */
  function nextReplyProbePass(pending) {
    const queue = Array.isArray(pending && pending.queue) ? pending.queue.filter(Boolean) : [];
    if (!queue.length) return null;
    const [surface, ...rest] = queue;
    if (!REPLY_PROBE_SURFACES.includes(surface)) return null;
    return {
      ...pending,
      surface,
      queue: rest,
      passIndex: Number(pending.passIndex || 1) + 1,
    };
  }

  function advanceReplyProbe(pending) {
    const next = nextReplyProbePass(pending);
    if (!next) return false;
    const surface = next.surface;
    const url =
      surface === 'relevant'
        ? next.returnUrl || location.href
        : replyProbeSearchUrl(next.rootStatusId, surface);
    if (!url) return false;
    try {
      sessionStorage.setItem(REPLY_PROBE_PENDING_KEY, JSON.stringify(next));
    } catch {
      // Cannot carry the queue across the navigation; stop cleanly rather than
      // silently restarting the surface we just finished.
      return false;
    }
    showToast(
      `Reply capture ${next.passIndex}/${next.passTotal}: opening X ${replyProbeSurfaceLabel(surface)}...`,
      { sticky: true }
    );
    location.href = url;
    return true;
  }

  function startReplyProbe(tweetEl, surface = 'all') {
    const rootStatusId = tweetStatusId(tweetEl) || currentStatusId();
    // A single menu item asks for the most complete capture, which means every surface.
    // An explicit single surface is still honoured - the extension popup and the tests
    // drive one at a time.
    const requested = surface === 'all' ? REPLY_PROBE_SURFACES.slice() : [surface];
    const surfaces = requested.filter((name) => REPLY_PROBE_SURFACES.includes(name));
    const [first, ...queue] = surfaces.length ? surfaces : ['latest'];
    const url = first === 'relevant' ? location.href : replyProbeSearchUrl(rootStatusId, first);
    if (!url) {
      showToast('Reply probe could not determine the root post id.', { error: true, sticky: true });
      return;
    }
    const pending = {
      rootStatusId,
      surface: first,
      queue,
      passIndex: 1,
      passTotal: queue.length + 1,
      expectedDisplayedReplies: displayedReplyCount(tweetEl),
      returnUrl: location.href,
      requestedAt: new Date().toISOString(),
    };
    try {
      sessionStorage.setItem(REPLY_PROBE_PENDING_KEY, JSON.stringify(pending));
    } catch (error) {
      showToast(`Reply probe could not start: ${error.message}`, { error: true, sticky: true });
      return;
    }
    const progress = pending.passTotal > 1 ? `${pending.passIndex}/${pending.passTotal}: ` : '';
    if (first === 'relevant') {
      showToast(`Reply capture ${progress}probing X Relevant conversation in place...`, {
        sticky: true,
      });
      runPendingReplyProbe(pending);
    } else {
      showToast(`Reply capture ${progress}opening X ${replyProbeSurfaceLabel(first)} search...`, {
        sticky: true,
      });
      location.href = url;
    }
  }

  async function runReplyProbe(pending, options = {}) {
    // Large conversations can take several minutes because the probe intentionally lets X's
    // own UI pace pagination. Four minutes is still bounded, but avoids reporting a false
    // coverage ceiling when a ~1,000-reply search is simply one or two pages from exhaustion.
    const surface = pending.surface || replyProbeSurfaceFromUrl(location.href);
    const maxMs = Number(options.maxMs) || replyProbeMaxMs(surface);
    const idleMs = Number(options.idleMs) || 12000;
    const tickMs = Number(options.tickMs) || 450;
    // How long to keep waiting when the page has rendered no REPLIES yet.
    const emptyGraceMs = Math.min(Number(options.emptyGraceMs) || 45000, maxMs);
    const records = new Map();
    const scroller = document.scrollingElement || document.documentElement;
    const startedAt = Date.now();
    let lastNewAt = startedAt;
    let lastHeight = 0;
    let scrolls = 0;
    let stopReason = 'timeout';
    let maxVisibleTweets = 0;
    let maxVisibleReplies = 0;
    let challenge = '';
    // How long to wait for a hidden tab. Separate from maxMs: waiting is not capturing.
    const hiddenWaitMaxMs = Number(options.hiddenWaitMaxMs) || 600000;
    let hiddenMs = 0;
    let hiddenWaitMs = 0;
    let hiddenWarned = false;
    // Measured on the clock: a background tab's timers fire far later than asked.
    let clockAt = startedAt;
    let clockState = '';
    const tickClock = (nextState) => {
      const now = Date.now();
      if (clockState) hiddenMs += now - clockAt;
      if (clockState === 'waiting') hiddenWaitMs += now - clockAt;
      clockAt = now;
      clockState = nextState;
    };

    if (!scroller) {
      stopReason = 'no-scroller';
    } else {
      try {
        history.scrollRestoration = 'manual';
      } catch {
        // Older userscript hosts may not expose scrollRestoration.
      }
      // X can apply its own SPA scroll restoration several times after first paint. Pin
      // the search at the top until it remains there for six consecutive observations;
      // otherwise fail explicitly instead of silently probing only the old tail segment.
      let stableTopChecks = 0;
      const topResetDeadline = Date.now() + (Number(options.topResetMs) || 8000);
      while (Date.now() < topResetDeadline && stableTopChecks < 6) {
        scroller.scrollTo(0, 0);
        await sleep(250);
        stableTopChecks = scroller.scrollTop <= 10 ? stableTopChecks + 1 : 0;
      }
      if (scroller.scrollTop > 10 || stableTopChecks < 6) {
        stopReason = 'scroll-reset-failed';
      }
      if (stopReason === 'scroll-reset-failed') {
        showToast('Reply probe stopped: X kept restoring the prior search position.', {
          error: true,
          sticky: true,
        });
      } else {
        while (Date.now() - startedAt - hiddenWaitMs < maxMs) {
          const added = captureVisibleReplyProbeTweets(records, pending.rootStatusId, { surface });
          if (added) lastNewAt = Date.now();
          // Count only where the pass reads. X streams replies into a hidden block outside
          // the main column and reveals them on an animation frame, which a background tab
          // never runs: those replies are in the document but not rendered yet.
          const visibleTweets = topLevelTweetEls(
            pick(document, CONFIG.selectors.primaryColumn, { quiet: true }) || document
          );
          maxVisibleTweets = Math.max(maxVisibleTweets, visibleTweets.length);
          maxVisibleReplies = Math.max(
            maxVisibleReplies,
            visibleTweets.filter(
              (tweetEl) => String(tweetStatusId(tweetEl) || '') !== String(pending.rootStatusId)
            ).length
          );
          // A hidden tab can starve the DOM pass: X sometimes renders no replies at all
          // into a background tab, and a probe that scrolls an empty page reports a
          // coverage ceiling that is really a window-focus artifact.
          //
          // The trigger is that starvation, NOT hiddenness by itself. Measured live:
          // this tab reports visibilityState "hidden" while X happily renders replies
          // into it, so pausing on the flag alone stalls a run that is working. Pause
          // only while hidden AND nothing has rendered; keep hiddenMs either way so a
          // thin result can still be explained afterwards.
          // "hidden" is tested explicitly rather than `document.hidden`, which is also
          // true while prerendering.
          const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
          const waiting = hidden && maxVisibleReplies === 0;
          tickClock(waiting ? 'waiting' : hidden ? 'hidden' : '');
          if (waiting) {
            if (hiddenWaitMs >= hiddenWaitMaxMs) {
              stopReason = 'hidden-tab';
              break;
            }
            if (!hiddenWarned) {
              hiddenWarned = true;
              showToast(
                'Reply capture stalled: this tab is hidden and X has rendered no replies. ' +
                  'Bring the tab to the front to continue.',
                { error: true, sticky: true }
              );
            }
            await sleep(Math.max(500, tickMs));
            // Settle the clock before the time limit is checked again.
            tickClock('waiting');
            lastNewAt = Date.now();
            continue;
          }
          const pageText = String((document.body && document.body.innerText) || '');
          challenge = [
            'Rate limit exceeded',
            'Something went wrong. Try reloading.',
            'Log in to X',
          ].find((message) => pageText.includes(message));
          if (challenge) {
            stopReason = 'x-challenge';
            break;
          }
          if (surface === 'relevant' && replyProbeConversationBoundaryVisible()) {
            stopReason = 'conversation-boundary';
            break;
          }

          const elapsed = Math.round((Date.now() - startedAt) / 1000);
          showToast(`Reply probe: ${records.size} unique posts · ${elapsed}s · scroll ${scrolls}`, {
            sticky: true,
          });

          const height = scroller.scrollHeight;
          const viewport = window.innerHeight || 800;
          const nearBottom =
            scroller.scrollTop + viewport >= height - Math.max(300, viewport * 0.4);
          if (nearBottom && height === lastHeight && Date.now() - lastNewAt >= idleMs) {
            // Observed live: X had not rendered a single reply yet when the idle
            // window elapsed, so a healthy 1,000-reply conversation was reported as
            // "no-results" after 12s. An idle page that has never shown a REPLY has
            // not finished loading - keep waiting for the grace window before
            // concluding the conversation is empty.
            if (
              replyProbeStillWarmingUp(
                maxVisibleReplies,
                Date.now() - startedAt - hiddenWaitMs,
                emptyGraceMs
              )
            ) {
              await sleep(Math.max(500, tickMs));
              continue;
            }
            stopReason = records.size ? 'pagination-idle' : 'no-results';
            break;
          }
          lastHeight = height;
          scroller.scrollTo(
            0,
            Math.min(scroller.scrollTop + Math.max(500, viewport * 0.85), height)
          );
          scrolls += 1;
          await sleep(nearBottom ? Math.max(900, tickMs) : tickMs);
        }
        tickClock('');
        captureVisibleReplyProbeTweets(records, pending.rootStatusId, { surface });
      }
    }

    const networkRecords = getCapturedSearchTimelineReplies(pending.rootStatusId);
    const gapReport = buildReplyGapReport({
      rootStatusId: pending.rootStatusId,
      expectedDisplayedReplies: pending.expectedDisplayedReplies,
      domRecords: records,
      networkRecords,
      history: readReplyProbeHistory(),
      surface,
    });
    const result = {
      contractVersion: 2,
      rootStatusId: String(pending.rootStatusId),
      surface,
      expectedDisplayedReplies: Number(pending.expectedDisplayedReplies) || 0,
      uniquePostsCaptured: records.size,
      startedAt: new Date(startedAt).toISOString(),
      finishedAt: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      stopReason,
      challenge: challenge || '',
      scrolls,
      maxVisibleTweets,
      maxVisibleReplies,
      hiddenMs,
      hiddenWaitMs,
      sourceUrl: location.href,
      returnUrl: pending.returnUrl || '',
      records: Array.from(records.values()),
      networkRecords,
      gapReport,
      unionCompletePosts: gapReport.completeDomRecords,
    };
    // The archive is the deliverable: persist the reply CONTENT from both layers,
    // merged into whatever previous surfaces already stored. This is deliberately
    // separate from writeReplyProbeResult (an audit trail that keeps IDs only).
    // The root post itself arrives in the GraphQL payload with its own conversation
    // id; it is the thing being replied to, not a reply, so it must not be archived.
    const archiveInput = [
      ...Array.from(records.values()).map((record) => ({
        ...record,
        conversationId: String(pending.rootStatusId),
        provenance: record.provenance || 'dom-observed',
        discoveredSurfaces: [surface],
      })),
      ...networkRecords.map((record) => ({
        ...record,
        provenance: 'network-confirmed',
        discoveredSurfaces: [surface],
      })),
    ].filter((record) => String(record.id) !== String(pending.rootStatusId));
    const archiveWriter = createReplyProbeArchiveWriter(
      getReplyArchiveStore(),
      pending.rootStatusId
    );
    let saved = await archiveWriter.save(archiveInput);
    // Every id the audit knows but the archive has no body for gets seeded here, so the
    // recovery round below can fetch it. Without this the archive only ever held what
    // THIS run happened to see, while the audit remembered a thousand ids from earlier
    // runs - measured live as 79 bodies against 1,094 known ids.
    if (options.recoverGaps !== false) {
      const seeds = replyArchiveGapSeeds(gapReport, pending.rootStatusId, saved.records, surface);
      if (seeds.length) {
        saved = await archiveWriter.save(seeds);
        result.gapsSeeded = seeds.length;
      }
    }
    // Save FIRST, then attempt recovery: if syndication is blocked or the tab is closed
    // mid-round, everything the scroll pass collected is already durable.
    if (options.recoverGaps !== false && saved.records.some((record) => !record.text)) {
      try {
        const recovery = await enrichReplyArchiveViaSyndication(saved.records, undefined, {
          onProgress: ({ attempted, total, recovered }) => {
            // Every 10th completion: often enough to prove liveness, rare enough not
            // to thrash the DOM on a thousand-reply recovery.
            if (attempted % 10 && attempted !== total) return;
            showToast(`Recovering reply bodies: ${attempted}/${total} · ${recovered} recovered`, {
              sticky: true,
            });
          },
        });
        result.gapsRecovered = recovery.recovered;
        result.gapsUnavailable = recovery.unavailable;
        result.gapsRefused = recovery.refused;
        result.gapRecoverySummary = replyRecoverySummary(recovery);
        result.gapRecoveryErrors = recovery.errors;
        result.gapsSkippedOverLimit = recovery.skippedOverLimit;
        if (recovery.recovered || recovery.unavailable) {
          saved = await archiveWriter.save(recovery.records);
        }
      } catch (error) {
        result.gapRecoveryError = String((error && error.message) || error);
        result.gapRecoverySummary = `Recovery of missing replies failed: ${result.gapRecoveryError}.`;
      }
    }
    result.archivedReplies = saved.replyCount;
    result.archiveBackend = saved.backend;
    result.archiveBytes = saved.approxBytes;
    // All of this pass's write errors, not just the last save's: an earlier failed write
    // must not disappear because a later one succeeded.
    const archiveErrors = Array.from(new Set(archiveWriter.errors));
    result.archiveStorageError = saved.ok ? '' : archiveErrors.join('; ') || saved.storageError;
    // The last write succeeded, so it carried everything held in memory; the earlier
    // failure is reported as a warning rather than as lost data.
    result.archiveStorageWarning = saved.ok ? archiveErrors.join('; ') : '';
    if (!saved.ok) {
      // Storage is the one step here that can fail invisibly and lose everything the
      // run just collected, so it gets its own loud, sticky message.
      showToast(
        `Reply archive could NOT be saved (${saved.backend}): ${result.archiveStorageError}`,
        {
          error: true,
          sticky: true,
        }
      );
    }
    // Persist the audit trail only AFTER the archive outcome is known - writing it
    // earlier stored a result whose archive fields were all undefined, which made the
    // saved diagnostics useless for telling a failed write from a skipped one.
    writeReplyProbeResult(result);
    let reportDownloaded = false;
    if (options.downloadGapReport === true) {
      try {
        reportDownloaded = downloadReplyGapReport(result);
      } catch (error) {
        result.downloadError = String((error && error.message) || error || 'download failed');
      }
    }
    // Chain BEFORE clearing the pending key: advanceReplyProbe overwrites it with the
    // next surface, and clearing afterwards would delete the queue it just wrote.
    // The archive for this surface is already saved above, so a pass interrupted here
    // (closed tab, navigation) keeps everything captured so far.
    if (options.chainSurfaces !== false && advanceReplyProbe(pending)) {
      log('reply probe surface finished, advancing', {
        surface,
        captured: records.size,
        remaining: pending.queue,
      });
      return result;
    }
    try {
      sessionStorage.removeItem(REPLY_PROBE_PENDING_KEY);
    } catch {
      // A completed result is already persisted; a stale pending key is harmless.
    }
    const publicCount = result.expectedDisplayedReplies
      ? ` X public reply-count reference: ${result.expectedDisplayedReplies} (not a completeness denominator).`
      : '';
    const gapSummary = ` Union inventory: ${gapReport.domObservedUnion} DOM-observed; ${gapReport.knownConversationIds} conversation IDs known. Network-only gaps: ${gapReport.knownGaps.length}. Best effort: deleted, private, and never-delivered replies remain unknowable.`;
    const downloadSummary = reportDownloaded
      ? ' CSV downloaded.'
      : ' Use “Download reply archive” on the original post when finished.';
    const recoverySummary = result.gapRecoverySummary ? ` ${result.gapRecoverySummary}` : '';
    const archiveSummary = result.archiveStorageError
      ? ` ARCHIVE NOT SAVED: ${result.archiveStorageError}.`
      : ` Archive now holds ${result.archivedReplies} replies with content (${result.archiveBackend}).${recoverySummary}${result.archiveStorageWarning ? ` WARNING: an earlier archive write failed (${result.archiveStorageWarning}); the final write saved everything held.` : ''}`;
    // A run that spent most of its time hidden did not measure this conversation's
    // coverage - it measured the tab being in the background. Say which one happened.
    const hiddenSummary =
      hiddenMs > 0 && !records.size
        ? ` WARNING: this tab was hidden for ${Math.round(hiddenMs / 1000)}s and the DOM pass captured nothing; that is a window-focus artifact, not a coverage ceiling. Re-run with the tab in front.`
        : hiddenWaitMs > 0
          ? ` Note: the capture waited ${Math.round(hiddenWaitMs / 1000)}s for this tab to come to the front.`
          : hiddenMs > 0
            ? ` Note: this tab was hidden for ${Math.round(hiddenMs / 1000)}s of the run, but replies still rendered.`
            : '';
    // Name the whole pass, not just its last leg: after a three-surface run the final
    // toast is the only report the reader sees, and "on relevant" alone would read as
    // if the other two never happened.
    const passSummary =
      Number(pending.passTotal || 1) > 1
        ? `${records.size} DOM-observed on ${surface} (surface ${pending.passIndex || 1} of ${pending.passTotal}; the archive total below spans all of them)`
        : `${records.size} DOM-observed on ${surface}`;
    showToast(
      `Reply probe finished: ${passSummary}. Stop: ${stopReason}.${publicCount}${gapSummary}${archiveSummary}${downloadSummary}${hiddenSummary}${
        result.storageError
          ? ` Result history NOT saved locally: ${result.storageError}.`
          : ' Result saved locally.'
      }`,
      {
        error:
          Boolean(result.storageError || result.archiveStorageWarning) ||
          (hiddenMs > 0 && !records.size) ||
          !['pagination-idle', 'conversation-boundary'].includes(stopReason),
        sticky: true,
      }
    );
    log('reply probe result', result);
    return result;
  }

  function maybeResumeReplyProbe() {
    const pending = readReplyProbePending();
    if (!pending) return;
    // "relevant" is probed on the post page itself, not on an X search page. When a
    // multi-surface pass advances to it, the browser lands back on the post, where the
    // conversation_id query below can never match - so it needs its own resume gate.
    if (pending.surface === 'relevant') {
      if (String(currentStatusId() || '') !== String(pending.rootStatusId)) return;
      runPendingReplyProbe(pending);
      return;
    }
    const query = new URLSearchParams(location.search).get('q') || '';
    if (query !== `conversation_id:${pending.rootStatusId}`) return;
    const live = new URLSearchParams(location.search).get('f') === 'live';
    if ((pending.surface === 'top' && live) || (pending.surface !== 'top' && !live)) return;
    runPendingReplyProbe(pending);
  }

  function hasOwnTweetText(tweetEl) {
    const quoteEls = findQuotedTweetEls(tweetEl);
    const textEls = pickAllMatchesIncludingRoot(tweetEl, CONFIG.selectors.tweetText);
    return textEls.some((textEl) => {
      if (quoteEls.some((quoteEl) => quoteEl.contains(textEl))) return false;
      return (
        String(textEl.textContent || '')
          .replace(/\s+/g, ' ')
          .trim().length > 0
      );
    });
  }

  function timelineArticlePreviewReason(tweetEl, { includeThread = false } = {}) {
    if (!tweetEl || detectPageType()) return '';
    if (includeThread) return 'Full-thread capture needs the opened post page.';
    if (
      pick(tweetEl, CONFIG.selectors.articleRoot, { quiet: true }) ||
      pick(tweetEl, CONFIG.selectors.articleTextRoot, { quiet: true }) ||
      pick(tweetEl, CONFIG.selectors.articleTitle, { quiet: true })
    ) {
      return 'This timeline card is an Article preview, not the full Article body.';
    }
    const articleLink = Array.from(tweetEl.querySelectorAll('a[href]')).some((a) =>
      /\/(?:i\/)?article\//.test(a.getAttribute('href') || '')
    );
    if (articleLink) return 'This timeline card links to an Article preview.';
    if (!hasOwnTweetText(tweetEl)) {
      return 'This timeline card does not expose the post text or Article body.';
    }
    return '';
  }

  function showOpenPostFirstNotice(tweetEl, reason) {
    const url = safeUrl(canonicalUrl(tweetEl, tweetStatusId(tweetEl)));
    const message = `${reason} Open the post first, then use SourceCapsule there so the export can capture the full article/thread content.`;
    showToast(message, { error: true, sticky: true });
    if (url && window.confirm(`${message}\n\nOpen the post now?`)) {
      location.href = url;
    }
  }

  function postControlCaptureMode(tweetEl, column) {
    const statusId = tweetStatusId(tweetEl);
    const isFocusedPost = !!statusId && statusId === currentStatusId();
    const isThread = isFocusedPost && buildTweetSequence(column || document, tweetEl).length > 1;
    const openFirstReason = timelineArticlePreviewReason(tweetEl, { includeThread: isThread });
    // Escape hatch: even when auto-detection returns isThread=false, ANY focused-post
    // page must expose "Save full thread" in the menu. X's virtualization or a false-
    // positive thread-boundary heading can hide follow-up posts at button-render time
    // (`buildTweetSequence` reads the DOM once, at that instant), so the user is left
    // with no way to force a thread capture even when they know it's one. Choosing
    // "Save full thread" flips runExport into full-column scroll mode which loads
    // every same-author reply BEFORE building the model - so this is safe even when
    // the current DOM shows only the focused post.
    const menuItems = isFocusedPost ? THREAD_EXPORT_TYPES : POST_EXPORT_TYPES;
    // The default click creates the AI readable link. The label stays constant so the
    // button does not shift under the cursor as X lazily fills the conversation; the
    // title carries the scope (whole thread vs this post alone).
    const triggerI18nKey = openFirstReason ? 'openPostFirst' : 'createAiLink';
    // The default click on a FOCUSED post always takes full-thread scope, whatever
    // auto-detection currently sees. X renders a status page with the root post alone
    // and fills the conversation in later, so `isThread` is false for the first seconds
    // after load - and a click in that window used to publish the root post by itself,
    // which is precisely the "one link per post, stitch them yourself" problem. Thread
    // scope costs a full-column scroll and yields the same single post when there is no
    // thread, so it is the safe default. `isThread` still drives the tooltip, and
    // continuation posts stay post-only.
    return {
      isThread,
      includeThread: isFocusedPost,
      requiresOpenPost: !!openFirstReason,
      openFirstReason,
      label: pt(triggerI18nKey),
      i18nKey: triggerI18nKey,
      title: openFirstReason
        ? 'Open this post before exporting so SourceCapsule can capture the full article/thread content'
        : isFocusedPost
          ? 'Create one AI readable link covering this post and the rest of its thread'
          : 'Create an AI readable link for this post',
      menuItems,
    };
  }

  // Only one export menu is open at a time; this closes the previous one.
  let closeOpenExportMenu = null;
  let exportMenuSequence = 0;

  /**
   * Build a self-contained Export control: a trigger button that toggles a small menu
   * of the three export types. `onPick(key, trigger)` runs the export. Used both for the
   * floating page-level control and for each per-post button.
   */
  // Remembered position of the floating control (so a user's drag survives reloads / SPA nav).
  const FLOAT_POS_KEY = 'sourcecapsule:floating-pos';
  function saveFloatingPos(pos) {
    try {
      if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top))
        localStorage.setItem(FLOAT_POS_KEY, JSON.stringify(pos));
    } catch {
      // Storage may be unavailable; position simply won't persist.
    }
  }
  function loadFloatingPos() {
    try {
      const v = JSON.parse(localStorage.getItem(FLOAT_POS_KEY));
      if (v && Number.isFinite(v.left) && Number.isFinite(v.top)) return v;
    } catch {
      // Ignore malformed/unavailable storage.
    }
    return null;
  }
  function applyFloatingPos(wrap) {
    const pos = loadFloatingPos();
    if (!pos) return;
    const left = Math.min(Math.max(0, pos.left), Math.max(0, window.innerWidth - wrap.offsetWidth));
    const top = Math.min(Math.max(0, pos.top), Math.max(0, window.innerHeight - wrap.offsetHeight));
    wrap.style.left = `${left}px`;
    wrap.style.top = `${top}px`;
    wrap.style.right = 'auto';
    wrap.style.bottom = 'auto';
  }

  function createExportControl({
    triggerLabel,
    triggerI18nKey,
    triggerTitle,
    className,
    onPick,
    onQuick,
    menuItems = EXPORT_TYPES,
    draggable = false,
  }) {
    const wrap = document.createElement('div');
    wrap.className = className;
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'xa-ctl-trigger';
    trigger.textContent = triggerI18nKey ? pt(triggerI18nKey) : triggerLabel;
    if (triggerI18nKey) trigger.dataset.i18nKey = triggerI18nKey;
    trigger.title = triggerTitle;
    const options = document.createElement('button');
    options.type = 'button';
    options.className = 'xa-ctl-options';
    options.textContent = '\u22ef';
    options.title = 'More SourceCapsule actions';
    options.setAttribute('aria-label', 'More SourceCapsule actions');
    options.setAttribute('aria-haspopup', 'menu');
    options.setAttribute('aria-expanded', 'false');
    const menu = document.createElement('div');
    menu.className = 'xa-ctl-menu';
    menu.id = `sourcecapsule-menu-${++exportMenuSequence}`;
    menu.setAttribute('role', 'menu');
    options.setAttribute('aria-controls', menu.id);
    menu.hidden = true;
    // Set true at the end of a drag so the click that follows a drag doesn't open the menu.
    let suppressNextClick = false;

    const closeMenu = () => {
      menu.hidden = true;
      options.setAttribute('aria-expanded', 'false');
      menu.style.left = '';
      menu.style.top = '';
      if (closeOpenExportMenu === closeMenu) closeOpenExportMenu = null;
      document.removeEventListener('click', onDocClick, true);
      window.removeEventListener('resize', closeMenu, true);
      window.removeEventListener('scroll', closeMenu, true);
    };
    const onDocClick = (e) => {
      if (!wrap.contains(e.target) && !menu.contains(e.target)) closeMenu();
    };
    const focusableItems = () => Array.from(menu.querySelectorAll('.xa-ctl-item'));
    const onMenuKeyDown = (event) => {
      const items = focusableItems();
      if (!items.length) return;
      const current = Math.max(0, items.indexOf(document.activeElement));
      let next = null;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu();
        options.focus();
        return;
      }
      if (event.key === 'ArrowDown') next = items[(current + 1) % items.length];
      else if (event.key === 'ArrowUp') next = items[(current - 1 + items.length) % items.length];
      else if (event.key === 'Home') next = items[0];
      else if (event.key === 'End') next = items[items.length - 1];
      if (next) {
        event.preventDefault();
        next.focus();
      }
    };
    const placeMenu = () => {
      const anchor = options.getBoundingClientRect();
      const width = Math.min(280, Math.max(220, window.innerWidth - 24));
      menu.style.width = `${width}px`;
      const preferredLeft = anchor.right - width;
      const left = Math.min(
        Math.max(12, preferredLeft),
        Math.max(12, window.innerWidth - width - 12)
      );
      const below = anchor.bottom + 8;
      const estimatedHeight = menu.offsetHeight || 220;
      const top =
        below + estimatedHeight <= window.innerHeight - 12
          ? below
          : Math.max(12, anchor.top - estimatedHeight - 8);
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    };
    const openMenu = () => {
      if (closeOpenExportMenu) closeOpenExportMenu();
      menu.hidden = false;
      options.setAttribute('aria-expanded', 'true');
      placeMenu();
      closeOpenExportMenu = closeMenu;
      document.addEventListener('click', onDocClick, true);
      window.addEventListener('resize', closeMenu, true);
      window.addEventListener('scroll', closeMenu, true);
      const first = focusableItems()[0];
      if (first) first.focus();
    };

    menu.addEventListener('keydown', onMenuKeyDown);

    menuItems.forEach((entry) => {
      if (entry.divider) {
        const sep = document.createElement('div');
        sep.className = 'xa-ctl-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        return;
      }
      const { key, i18nKey, label } = entry;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'xa-ctl-item';
      item.setAttribute('role', 'menuitem');
      item.textContent = i18nKey ? pt(i18nKey) : label;
      if (i18nKey) item.dataset.i18nKey = i18nKey;
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        onPick(key, trigger);
      });
      menu.appendChild(item);
    });

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      if (typeof onQuick === 'function') {
        closeMenu();
        onQuick(trigger);
      } else if (menu.hidden) openMenu();
      else closeMenu();
    });
    options.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (menu.hidden) openMenu();
      else closeMenu();
    });

    // Drag-to-move (floating control only). A pointer move beyond a small threshold becomes a
    // drag that repositions the control and persists the spot; anything smaller stays a click.
    if (draggable) {
      const THRESHOLD = 4;
      let startX = 0;
      let startY = 0;
      let baseLeft = 0;
      let baseTop = 0;
      let moved = false;
      const onMove = (e) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < THRESHOLD) return;
        moved = true;
        const left = Math.min(
          Math.max(0, baseLeft + dx),
          Math.max(0, window.innerWidth - wrap.offsetWidth)
        );
        const top = Math.min(
          Math.max(0, baseTop + dy),
          Math.max(0, window.innerHeight - wrap.offsetHeight)
        );
        wrap.style.left = `${left}px`;
        wrap.style.top = `${top}px`;
        wrap.style.right = 'auto';
        wrap.style.bottom = 'auto';
      };
      const onUp = () => {
        document.removeEventListener('pointermove', onMove, true);
        document.removeEventListener('pointerup', onUp, true);
        if (moved) {
          suppressNextClick = true;
          saveFloatingPos({
            left: parseInt(wrap.style.left, 10),
            top: parseInt(wrap.style.top, 10),
          });
        }
      };
      trigger.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const rect = wrap.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        baseLeft = rect.left;
        baseTop = rect.top;
        moved = false;
        document.addEventListener('pointermove', onMove, true);
        document.addEventListener('pointerup', onUp, true);
      });
    }

    // Keep every click inside the control from bubbling to X (e.g. a per-post control sits
    // inside the post, whose own click handler would otherwise navigate to the tweet).
    wrap.addEventListener('click', (e) => e.stopPropagation());

    wrap.appendChild(trigger);
    wrap.appendChild(options);
    document.body.appendChild(menu);
    return { wrap, trigger, options };
  }

  function libraryReadme(mediaFileCount = 1) {
    const usage = mediaFileCount
      ? [
          '- Attach the .llm.md file together with the image files in the media/ folder.',
          '- The .llm.md is the readable text plus a metadata inventory; the media/ files are the',
          '  actual images and video poster frames it references.',
        ]
      : [
          '- Attach the .llm.md file. This post has no saved images or video poster frames,',
          '  so there is no media/ folder; the .llm.md lists the original source URLs.',
        ];
    return [
      `${APP} export bundle`,
      '',
      'How to use with an AI assistant / agent:',
      ...usage,
      '',
      'Full videos are NOT included (an LLM cannot watch video). Each video provides a poster',
      'still frame plus its original source link. The full self-contained .html (when present in',
      'this folder) embeds the complete media, including playable video, for offline viewing.',
      '',
      `Generated by ${APP} v${VERSION}.`,
      '',
    ].join('\n');
  }

  // Write one file (relative name may include subfolders like "media/x.jpg") into a dir handle.
  async function writeFileInDir(dir, relName, data) {
    const parts = relName.split('/');
    const fileName = parts.pop();
    let target = dir;
    for (const part of parts) target = await target.getDirectoryHandle(part, { create: true });
    const fileHandle = await target.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(data instanceof Uint8Array ? data : String(data));
    await writable.close();
  }

  async function readTextFileInDir(dir, name) {
    try {
      const handle = await dir.getFileHandle(name);
      return await (await handle.getFile()).text();
    } catch {
      return '';
    }
  }

  let libraryIndexWriteQueue = Promise.resolve();
  function updateLibraryIndex(root, entry) {
    libraryIndexWriteQueue = libraryIndexWriteQueue
      .catch(() => {})
      .then(async () => {
        const filename = '_sourcecapsule-index.md';
        const current = await readTextFileInDir(root, filename);
        await writeFileInDir(root, filename, updateLibraryIndexText(current, entry));
      });
    return libraryIndexWriteQueue;
  }

  async function writeEntriesToDir(rootDir, segments, entries) {
    let dir = rootDir;
    for (const seg of segments) dir = await dir.getDirectoryHandle(seg, { create: true });
    for (const entry of entries) await writeFileInDir(dir, entry.name, entry.bytes || entry.text);
  }

  /**
   * "Save to library": write this export into a per-post folder under the user's chosen root
   * (File System Access API). `root` is the directory handle resolved by the caller while the user
   * gesture was still live (null on browsers without the API -> single .zip fallback). The raw
   * video bytes are never included - images + poster stills only - so the bundle stays small.
   */
  function buildLibraryEntries(model, debugJson, prefs, paths, share = null) {
    prepareArchiveModel(model);
    const { files, pathById } = collectBundleMediaFiles(model);
    const markdown = renderLlmMarkdown(model, debugJson, {
      mediaFiles: pathById,
      ...(share ? { share } : {}),
    });
    const entries = [
      { name: `${paths.postName}.llm.md`, text: markdown },
      { name: 'README.txt', text: libraryReadme(files.length) },
      ...files.map((f) => ({ name: f.name, bytes: f.bytes })),
    ];
    if (share && share.viewUrl) {
      entries.push({ name: 'AI_LINK.txt', text: aiLinkReceiptText(share, model) });
    }
    if (prefs.contents === 'full') {
      entries.unshift({
        name: `${paths.postName}.html`,
        text: assembleHtml(model, debugJson, share ? { share } : {}),
      });
    }
    return { entries, markdown };
  }

  function downloadLibraryZip(paths, entries, indexEntry) {
    const zipName = [paths.dateFolder, paths.postName].filter(Boolean).join('_') || paths.postName;
    const zipEntries = entries.map((e) => ({
      name: e.name,
      bytes: e.bytes || new TextEncoder().encode(e.text),
    }));
    zipEntries.push({
      name: '_sourcecapsule-entry.md',
      bytes: new TextEncoder().encode(`${renderLibraryIndexItem(indexEntry)}\n`),
    });
    downloadBlob(`${zipName}.zip`, new Blob([buildZip(zipEntries)], { type: 'application/zip' }));
    return `${zipName}.zip`;
  }

  async function saveToLibrary(model, debugJson, root, options = {}) {
    const prefs = getPrefs();
    prepareArchiveModel(model);
    // A re-save after a share passes the original paths: recomputing them could land in a
    // different folder (past midnight, or after a layout change) and leave the first
    // folder without the link.
    const paths = options.paths || bundlePaths(model, prefs, localDateStamp());
    const stats = archiveStats(model);
    const indexEntry = libraryIndexEntry(model, paths, stats);
    const share = options.share || null;
    const { entries, markdown } = buildLibraryEntries(model, debugJson, prefs, paths, share);

    if (root) {
      await writeEntriesToDir(root, paths.segments, entries);
      await updateLibraryIndex(root, indexEntry);
      return {
        location: [root.name, ...paths.segments].join('/'),
        markdown,
        videosPreservedOffline: prefs.contents === 'full' ? stats.videosPreservedOffline : 0,
        root,
        segments: paths.segments,
        postName: paths.postName,
        paths,
        prefs,
      };
    }
    // No handle => the browser lacks the File System Access API (the caller already handled a
    // user-cancelled picker). Fall back to a single .zip. Files sit at the ZIP ROOT (no inner
    // folder): extracting "<name>.zip" already creates a "<name>/" folder, so an internal prefix
    // would double-nest (<name>/<name>/...). The dated name keeps zips sortable and unique.
    const location = options.deferZipDownload
      ? [paths.dateFolder, paths.postName].filter(Boolean).join('_') || paths.postName
      : downloadLibraryZip(paths, entries, indexEntry);
    return {
      location: options.deferZipDownload ? `${location}.zip` : location,
      markdown,
      videosPreservedOffline: prefs.contents === 'full' ? stats.videosPreservedOffline : 0,
      postName: paths.postName,
      paths,
      entries,
      indexEntry,
      prefs,
      zipDeferred: options.deferZipDownload === true,
    };
  }

  // Re-save a library folder with the share link, in the folder the first save used. The
  // capsule already exists when this runs, so a failure is returned as `libraryError`, never
  // thrown: a throw would read as "link failed" and a retry would publish a second capsule.
  async function resaveLibraryAfterShare(model, debugJson, savedTarget, created) {
    if (!savedTarget || !savedTarget.root || !savedTarget.segments) return { libraryError: '' };
    try {
      await saveToLibrary(model, debugJson, savedTarget.root, {
        share: shareMetadataFromCreated(created),
        paths: savedTarget.paths,
      });
      return { libraryError: '' };
    } catch (error) {
      errlog(error);
      return { libraryError: String((error && error.message) || error || 'library save failed') };
    }
  }

  /**
   * Build and download the requested artifact(s) for the page (or a specific post).
   * @param exportType 'library' | 'library-share' | 'share' | 'copy' | 'html' | 'md' | 'both'
   * @param targetTweetEl when set, export exactly that post (per-post button); else the page.
   * @param trigger the clicked button, for busy-state feedback.
   */
  // Raised when strict mode still sees blockers after every recovery layer ran and no
  // human is present to answer the modal. Automation must fail loudly here rather than
  // ship a capture with dead ends in it.
  class NeedsOwnerError extends Error {
    constructor(assessment) {
      super('Strict capture could not recover missing evidence.');
      this.name = 'NeedsOwnerError';
      this.code = 'needs_owner';
      this.assessment = assessment;
    }
  }

  // Bounds for the pre-scroll conversation wait. The ceiling is what a post with no
  // replies at all costs; the settle window is how long the count must hold still once
  // more than the root post is mounted, so a partially-painted conversation is not
  // mistaken for the whole one. Measured on a painting page, a post that HAS replies
  // clears this in well under a second, so the ceiling is only ever paid in full by a
  // reply-less post - and it buys the case that matters: a click landing in the second
  // between the export button mounting and X's TweetDetail response, which otherwise
  // publishes a one-post "thread".
  const CONVERSATION_WAIT_MS = 6000;
  const CONVERSATION_SETTLE_MS = 800;
  const CONVERSATION_POLL_MS = 200;

  /**
   * Wait until the status page's conversation is on the page. Returns the top-level tweet
   * count it settled on (1 means the root post really is alone). Never throws: a miss here
   * costs a scroll pass that finds nothing, not a failed export.
   */
  // Last conversation wait, kept so an unattended capture can report the stage it failed
  // at instead of leaving the owner to infer it from a short capsule.
  const conversationWaitDiagnostics = {
    ran: false,
    startedWith: 0,
    settled: 0,
    sameAuthor: null,
    elapsedMs: 0,
    timedOut: false,
  };

  // An unattended capture calls this first: Articles never run the wait, and counters left
  // by an earlier capture must not read as this capture's diagnostics.
  function resetConversationWaitDiagnostics() {
    Object.assign(conversationWaitDiagnostics, {
      ran: false,
      startedWith: 0,
      settled: 0,
      sameAuthor: null,
      elapsedMs: 0,
      timedOut: false,
    });
  }

  // How many posts by the root author follow it with nobody else in between: the run
  // buildTweetSequence reads as the thread. The author answering commenters further down
  // is not part of it, and counting those warned about a thread that was never there (#106).
  function sameAuthorRunFromRoot(entries, rootId, rootHandle) {
    const norm = (h) =>
      String(h || '')
        .replace(/^@/, '')
        .toLowerCase();
    const want = norm(rootHandle);
    const start = Math.max(
      0,
      entries.findIndex((entry) => entry.id && entry.id === rootId)
    );
    let run = 0;
    for (const entry of entries.slice(start)) {
      if (norm(entry.handle) !== want) break;
      run += 1;
    }
    return run;
  }

  async function waitForConversation(column) {
    if (!column) return 0;
    const started = Date.now();
    const deadline = started + CONVERSATION_WAIT_MS;
    let count = topLevelTweetEls(column).length;
    const startedWith = count;
    let lastChange = Date.now();
    let timedOut = true;
    while (Date.now() < deadline) {
      await sleep(CONVERSATION_POLL_MS);
      const next = topLevelTweetEls(column).length;
      if (next !== count) {
        count = next;
        lastChange = Date.now();
        continue;
      }
      if (count > 1 && Date.now() - lastChange >= CONVERSATION_SETTLE_MS) {
        timedOut = false;
        break;
      }
    }
    // Replies from other accounts are top-level too, so `settled` alone cannot say whether
    // a thread was on the page. null when the page URL names no author.
    const norm = (h) =>
      String(h || '')
        .replace(/^@/, '')
        .toLowerCase();
    const rootHandle = norm(
      handleFromSourceUrl(typeof location !== 'undefined' ? location.href : '')
    );
    const sameAuthor = rootHandle
      ? sameAuthorRunFromRoot(
          topLevelTweetEls(column)
            .sort(compareDocumentOrder)
            .map((el) => ({ id: tweetStatusId(el), handle: extractAuthor(el).handle })),
          currentStatusId(),
          rootHandle
        )
      : null;
    Object.assign(conversationWaitDiagnostics, {
      ran: true,
      startedWith,
      settled: count,
      sameAuthor,
      elapsedMs: Date.now() - started,
      timedOut,
    });
    log('conversation wait settled on', count, 'top-level post(s)');
    return count;
  }

  // One export at a time. Every export calls resetMediaState(), which clears the shared
  // harvested media and the syndication cache; a second export starting mid-run would pull
  // those out from under the first and ship it with holes.
  let exportInFlight = false;

  // The focused status's own tweet, holding the Article reader. X can mount this tweet
  // before the reader, so a per-post control may already sit on it.
  function isFocusedArticleTweet(tweetEl) {
    if (!tweetEl || tweetStatusId(tweetEl) !== currentStatusId()) return false;
    return !!(
      pick(tweetEl, CONFIG.selectors.articleTextRoot, { quiet: true }) ||
      pick(tweetEl, CONFIG.selectors.articleRoot, { quiet: true })
    );
  }

  // An export aimed at the focused Article tweet is an Article export. The post path
  // reads tweetText only, so it built a "thread" of the article's images plus the
  // author's own replies, with none of the article text (#41).
  function resolveExportTarget(targetTweetEl, includeThread) {
    if (isFocusedArticleTweet(targetTweetEl)) {
      return { type: 'article', targetTweetEl: null, includeThread: false };
    }
    return { type: targetTweetEl ? 'post' : detectPageType(), targetTweetEl, includeThread };
  }

  async function runExport(
    exportType,
    {
      targetTweetEl: requestedTweetEl = null,
      trigger = null,
      includeThread: requestedThread = true,
      automation = false,
      expiryDays = 0,
    } = {}
  ) {
    const { type, targetTweetEl, includeThread } = resolveExportTarget(
      requestedTweetEl,
      requestedThread
    );
    if (!type) return;
    const openFirstReason = timelineArticlePreviewReason(targetTweetEl, { includeThread });
    if (openFirstReason) {
      showOpenPostFirstNotice(targetTweetEl, openFirstReason);
      return;
    }
    if (exportInFlight) {
      if (automation) {
        const busy = new Error('Another SourceCapsule export is still running in this tab.');
        busy.code = 'busy';
        throw busy;
      }
      showToast('Another export is still running. Wait for it to finish, then try again.', {
        error: true,
      });
      return;
    }
    exportInFlight = true;
    const restoreLabel = trigger ? trigger.textContent : '';
    const setBusy = (busy) => {
      if (!trigger) return;
      trigger.disabled = busy;
      trigger.textContent = busy ? pt('exporting') : restoreLabel;
      const options =
        trigger.parentElement && trigger.parentElement.querySelector('.xa-ctl-options');
      if (options) options.disabled = busy;
    };
    setBusy(true);
    try {
      let metadata = {};
      // Automation has no modal to pick an expiry in, so the caller supplies it. Only a
      // value the UI itself offers is accepted; anything else falls back to the default.
      if (expiryDays && CONFIG.share.expiryDays.includes(expiryDays)) {
        metadata.expiryDays = expiryDays;
      }
      const needsShare = exportType === 'share' || exportType === 'library-share';
      const needsLibrary = exportType === 'library-share' || exportType.startsWith('library');
      if (exportTypeNeedsCaptureOptions(exportType)) {
        metadata = await promptCaptureOptions({
          share: needsShare,
          saveLocal: exportType === 'library-share',
        });
        if (!metadata) return;
      }
      const outputType = exportType === 'library-note' ? 'library' : exportType;
      // Resolve the export folder FIRST, while we still hold the click's transient user
      // activation - showDirectoryPicker / requestPermission require it, and the media loading
      // below can easily outlast the ~5s activation window. Reused (already-granted) handles
      // resolve without a prompt. null + FSA available means the user cancelled -> abort early
      // (before the expensive media work); null + no FSA means we'll zip later.
      let libraryRoot = null;
      if (needsLibrary) {
        libraryRoot = await getRootDir();
        if (!libraryRoot && folderPickerAvailable()) {
          showToast(lastFolderPickerError || 'Export folder not set; export cancelled', {
            error: true,
          });
          return;
        }
      }
      resetMediaState();
      if (type === 'post' && includeThread) {
        // X paints a status page with the root post ALONE and fetches the rest of the
        // conversation a beat later. In that window the column is barely taller than the
        // viewport, so forceLoadMedia has nothing to scroll, returns at once, and the
        // model is built from the root post by itself - publishing a "thread" link that
        // holds one post. Wait for the conversation to actually arrive first.
        showToast('Waiting for the conversation to load...', { sticky: true });
        await waitForConversation(pick(document, CONFIG.selectors.primaryColumn, { quiet: true }));
      }
      if (CONFIG.forceLoad) {
        showToast('Loading media...', { sticky: true });
        if (targetTweetEl && !includeThread) {
          // Per-post export: the clicked post is already on screen. Load its media IN PLACE
          // rather than scrolling the whole page - a full scroll can unmount the target under
          // X's virtualization, leaving us reading a stale/detached node.
          await loadMediaInPlace(targetTweetEl);
        } else {
          const container =
            type === 'article'
              ? pick(document, CONFIG.selectors.articleRoot, { quiet: true })
              : pick(document, CONFIG.selectors.primaryColumn, { quiet: true });
          await forceLoadMedia(
            container,
            (pct) => showToast(`Loading thread and media... ${pct}%`, { sticky: true }),
            { fromTop: type === 'article' || (type === 'post' && includeThread) }
          );
        }
      }
      showToast('Reading page...', { sticky: true });
      const model =
        type === 'article'
          ? buildModelForArticle()
          : buildModelForPost(targetTweetEl, { includeThread });
      applyCaptureMetadata(model, metadata);
      const debugJson = model._debug ? JSON.stringify(model._debug, null, 2) : '';
      delete model._debug;
      log('model', model);

      if (CONFIG.useSyndication) {
        // Cheapest first: try passively-captured GraphQL refs before any network call.
        // Most missing quote permalinks resolve here without a syndication round-trip.
        const patchedFromCapture = recoverMissingQuoteSourcesFromCapture(model);
        if (patchedFromCapture) {
          log('recovered', patchedFromCapture, 'quote permalink(s) from captured GraphQL refs');
        }
        await recoverMissingQuoteSourcesViaSyndication(model, (done, total) =>
          showToast(
            total ? `Resolving embedded post sources... ${done}/${total}` : 'Reading page...',
            { sticky: true }
          )
        );
        await enrichQuotesViaSyndication(model, (done, total) =>
          showToast(total ? `Fetching embedded tweets... ${done}/${total}` : 'Reading page...', {
            sticky: true,
          })
        );
        if (model.thread) {
          await enrichThreadViaSyndication(model, (done, total) =>
            showToast(total ? `Verifying thread media... ${done}/${total}` : 'Reading page...', {
              sticky: true,
            })
          );
        } else {
          // Single-post exports get the same authoritative media/link check the
          // thread pass gives each post - a lazily-lost image otherwise leaves
          // no block at all, invisible even to the strict gate.
          await enrichFocusedPostViaSyndication(model, () =>
            showToast('Verifying post media...', { sticky: true })
          );
        }
        if (getPrefs().replyContext) {
          // Runs BEFORE inlineMedia so the parent card's avatar/media inline
          // like any other block. Root payload comes from the per-export cache.
          await enrichReplyContextViaSyndication(model, () =>
            showToast('Fetching reply context...', { sticky: true })
          );
        }
        // After every quote is rebuilt and before inlineMedia, so deeper levels'
        // media is inlined like any other block.
        await followQuoteChainsViaSyndication(model, (done, total) =>
          showToast(total ? `Following quote chains... ${done}/${total}` : 'Reading page...', {
            sticky: true,
          })
        );
        log('model after syndication', model);
      }

      enrichVideoCandidates(model);
      await inlineMedia(model, (done, total) => {
        showToast(total ? `Embedding media... ${done}/${total}` : 'Building file...', {
          sticky: true,
        });
      });
      await rescueMissingMedia(model, (done, total) => {
        showToast(
          total ? `Recovering media downloads... ${done}/${total}` : 'Checking media downloads...',
          {
            sticky: true,
          }
        );
      });

      // Strict export gate: after ALL recovery layers ran, if the finished model still
      // has dead-end quotes or failed media the reader would see, block and confirm.
      // The user can toggle strict mode off from the manager menu; when off, the gate
      // is skipped and the export ships regardless (the pre-strict-mode behavior).
      const runtimePrefs = getPrefs();
      if (runtimePrefs.strictExport) {
        let assessment = assessExportCompleteness(model);
        if (assessment.verdict !== 'clean') {
          // Most blockers are transient - retry each through the layer that owns
          // it before bothering the user. The modal is the LAST resort.
          showToast(`Retrying ${assessment.blockers.length} incomplete item(s)...`, {
            sticky: true,
          });
          assessment = await repairExportBlockers(model, assessment, (done, total) =>
            showToast(
              total
                ? `Retrying failed downloads... ${done}/${total}`
                : 'Retrying incomplete items...',
              { sticky: true }
            )
          );
          if (assessment.verdict === 'clean') {
            log('strict-mode auto-repair resolved all blockers');
          }
        }
        if (assessment.verdict !== 'clean' && automation) {
          // No human is watching an unattended run, so the confirm modal would hang
          // forever. Strict mode stays strict: report what is missing and stop.
          log('automation blocked by strict-mode gate', assessment.counts);
          throw new NeedsOwnerError(assessment);
        }
        if (assessment.verdict !== 'clean') {
          hideToast();
          const proceed = await confirmShipDespiteIncomplete({
            model,
            assessment,
            debugJson,
            // Manual retry from the modal: run the same repair round again. The
            // user has usually waited a bit by now, so rate limits have cleared.
            onRetry: async (report) => {
              assessment = await repairExportBlockers(model, assessment, report);
              return assessment;
            },
          });
          if (!proceed) {
            log('export cancelled by strict-mode gate', assessment.counts);
            showToast('Export cancelled. Turn off strict mode from the menu to ship anyway.', {
              error: true,
            });
            return;
          }
          log('user chose to ship despite strict-mode gate', assessment.counts);
        }
      }

      showToast('Assembling files...', { sticky: true });
      const publishAndCopyShare = async (expiryDays = metadata.expiryDays, savedTarget = null) => {
        const created = await createShareLink(
          model,
          debugJson,
          expiryDays || CONFIG.share.defaultExpiryDays,
          (message, done, total) =>
            showToast(total ? `[${Math.min(done + 1, total)}/${total}] ${message}` : message, {
              sticky: true,
            })
        );
        const remembered = rememberShareLink(created, model);
        const { libraryError } = await resaveLibraryAfterShare(
          model,
          debugJson,
          savedTarget,
          created
        );
        if (libraryError) {
          warn('AI readable link created but the library copy was not updated:', libraryError);
        }
        let copied = false;
        // Automation never touches the clipboard: it would clobber whatever the owner
        // has copied, and the caller receives the URLs in its JSON reply anyway.
        if (!automation) {
          try {
            await copyText(created.viewUrl);
            copied = true;
          } catch (copyError) {
            warn(
              'AI readable link created but automatic clipboard copy failed:',
              copyError.message
            );
          }
          showShareResult(created, { copied });
        }
        showToast(
          `AI readable link ready; expires ${readableUtcTime(created.expiresAt)}${copied ? ' (copied)' : ''}` +
            (remembered.storageError
              ? ` WARNING: browser storage is full, so this link was not added to your link list and cannot be deleted from it (${remembered.storageError}).`
              : '') +
            (libraryError
              ? ` WARNING: the link exists, but your library folder could not be updated with it (${libraryError}).`
              : ''),
          remembered.storageError || libraryError ? { sticky: true, error: true } : undefined
        );
        created.libraryError = libraryError;
        return created;
      };
      const shareFromReceipt = async (savedTarget = null) => {
        const shareMetadata = await promptCaptureOptions({
          share: true,
          saveLocal: true,
          initial: { note: model.userNote, tags: model.tags },
        });
        if (!shareMetadata) {
          setReceiptActionStatus('AI readable link cancelled. Your local save is unchanged.');
          return;
        }
        applyCaptureMetadata(model, shareMetadata);
        const created = await publishAndCopyShare(shareMetadata.expiryDays, savedTarget);
        if (created && created.libraryError) {
          setReceiptActionStatus(
            `AI readable link created, but the library copy was not updated: ${created.libraryError}`,
            { error: true }
          );
        }
      };
      if (outputType === 'library-share') {
        const saved = await saveToLibrary(model, debugJson, libraryRoot, {
          deferZipDownload: !libraryRoot,
        });
        showCaptureReceipt({
          model,
          debugJson,
          savedLocation: saved.location,
          videosPreservedOffline: saved.videosPreservedOffline,
          onShare: () => shareFromReceipt(saved),
        });
        try {
          const created = await publishAndCopyShare(undefined, saved);
          if (saved.zipDeferred) {
            const share = shareMetadataFromCreated(created);
            const withLink = await saveToLibrary(model, debugJson, null, {
              share,
              deferZipDownload: true,
            });
            const zipLocation = downloadLibraryZip(
              withLink.paths,
              withLink.entries,
              withLink.indexEntry
            );
            saved.location = zipLocation;
          }
        } catch (shareError) {
          errlog(shareError);
          if (saved.zipDeferred) {
            const zipLocation = downloadLibraryZip(saved.paths, saved.entries, saved.indexEntry);
            saved.location = zipLocation;
          }
          setReceiptActionStatus(
            `Local save is safe. AI readable link failed: ${shareError.message}`,
            {
              error: true,
            }
          );
        }
        return;
      }
      if (outputType === 'library') {
        const saved = await saveToLibrary(model, debugJson, libraryRoot);
        showCaptureReceipt({
          model,
          debugJson,
          savedLocation: saved.location,
          videosPreservedOffline: saved.videosPreservedOffline,
          onShare: () => shareFromReceipt(saved),
        });
        return;
      }
      if (outputType === 'copy') {
        const markdown = renderLlmMarkdown(model, debugJson);
        await copyText(markdown);
        showToast(
          `Copied ${model.thread ? `full thread (${model.thread.capturedPosts} posts)` : type} as Markdown`
        );
        return;
      }
      if (outputType === 'share') {
        const created = await publishAndCopyShare();
        return { created, model };
      }
      const basename = `${slugify(model.title)}.${nowStamp()}`;
      const htmlFilename = `${basename}.html`;
      const saved = [];
      if (outputType === 'both') {
        const html = assembleHtml(model, debugJson);
        const zipFilename = `${basename}.zip`;
        const markdownFilename = `${basename}.llm.md`;
        const markdown = renderLlmMarkdown(model, debugJson, {
          companionHtmlFilename: htmlFilename,
          companionArchiveFilename: zipFilename,
        });
        downloadBlob(
          zipFilename,
          new Blob(
            [
              buildZip([
                { name: htmlFilename, bytes: new TextEncoder().encode(html) },
                { name: markdownFilename, bytes: new TextEncoder().encode(markdown) },
              ]),
            ],
            { type: 'application/zip' }
          )
        );
        saved.push(zipFilename);
        log(
          'zip',
          zipFilename,
          `(${htmlFilename} + ${markdownFilename})`,
          humanBytes(html.length + markdown.length)
        );
      } else {
        if (outputType === 'html') {
          const html = assembleHtml(model, debugJson);
          downloadHtml(htmlFilename, html);
          saved.push(htmlFilename);
          log('html', htmlFilename, humanBytes(html.length));
        }
        if (outputType === 'md') {
          // A Markdown-only export has no companion on disk, so it must not claim one.
          const markdown = renderLlmMarkdown(model, debugJson);
          const markdownFilename = `${basename}.llm.md`;
          downloadBlob(
            markdownFilename,
            new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
          );
          saved.push(markdownFilename);
          log('markdown', markdownFilename, humanBytes(markdown.length));
        }
      }
      showCaptureReceipt({
        model,
        debugJson,
        savedLocation: saved.join(' and '),
        videosPreservedOffline:
          outputType === 'html' || outputType === 'both'
            ? archiveStats(model).videosPreservedOffline
            : 0,
        onShare: shareFromReceipt,
      });
    } catch (e) {
      errlog(e);
      // An unattended run has no toast to read and nobody to read it. Its caller turns
      // errors into a machine-readable result, so the error has to reach it. Swallowing
      // it here is what made a strict-mode refusal report `no_capsule` with no blockers
      // instead of `needs_owner` with the assessment - the CLI's whole reason to exist.
      if (automation) throw e;
      showToast(`Export failed: ${e.message}`, { error: true });
    } finally {
      exportInFlight = false;
      setBusy(false);
    }
  }

  function ensureFloatingControl(type) {
    const existing = document.getElementById(CONFIG.buttonId);
    if (existing) {
      // The label no longer depends on page type - every control's default action is
      // "Create AI link" - but a language change still has to reach a live control, and
      // the label must not be stomped mid-export. Export re-checks the page type at click
      // time, so article vs thread scope is correct regardless of what was rendered here.
      const trig = existing.querySelector('.xa-ctl-trigger');
      const i18nKey = 'createAiLink';
      const label = pt(i18nKey);
      if (trig && !trig.disabled && trig.textContent !== label) {
        trig.textContent = label;
        trig.dataset.i18nKey = i18nKey;
      }
      return;
    }
    ensureStyle();
    const { wrap } = createExportControl({
      triggerI18nKey: 'createAiLink',
      triggerTitle: `Create one AI readable link for this ${type === 'article' ? 'article' : 'full thread'} (drag to move)`,
      className: 'xa-ctl xa-ctl-floating',
      menuItems: EXPORT_TYPES,
      onQuick: (trigger) => runExport('share', { trigger, includeThread: true }),
      onPick: (exportType, trigger) =>
        runExport(exportType, {
          trigger,
          includeThread: true,
        }),
      draggable: true,
    });
    wrap.id = CONFIG.buttonId;
    document.body.appendChild(wrap);
    applyFloatingPos(wrap); // restore the user's chosen spot (after append so dims are known)
    log('floating control injected for', type, 'page');
  }

  // Attach an Export control to each top-level post so the user picks exactly which post
  // to export. Idempotent: skips posts that already carry a control (survives X's
  // virtualization re-renders via the coarse MutationObserver in init()).
  function ensurePerPostControls() {
    if (!CONFIG.perPostButtons) return;
    const column = pick(document, CONFIG.selectors.primaryColumn, { quiet: true });
    const viewers = mediaViewerPanels().filter((panel) => !column || !column.contains(panel));
    if (!column && !viewers.length) return;
    ensureStyle();
    const roots = [
      ...(column
        ? [{ root: column, captureMode: (el) => postControlCaptureMode(el, column) }]
        : []),
      ...viewers.map((panel) => ({
        root: panel,
        captureMode: (el) => viewerCaptureMode(el, panel),
      })),
    ];
    roots.forEach(({ root, captureMode }) =>
      topLevelTweetEls(root).forEach((tweetEl) => {
        if (!tweetStatusId(tweetEl)) return; // only real posts (skip compose box / ads)
        const mode = captureMode(tweetEl);
        const existing = tweetEl.querySelector(`.${CONFIG.postControlClass}`);
        if (existing && existing.getAttribute('data-sourcecapsule-menu-mode') === 'article') return;
        if (existing) {
          // Cache key reflects WHICH menu array is actually rendered, not just isThread.
          // A focused post now gets THREAD_EXPORT_TYPES even when auto-detection says
          // isThread=false (escape-hatch fix); a cache key based on isThread alone would
          // leave stale POST_EXPORT_TYPES menus in place after code updates.
          const menuMode = mode.menuItems === THREAD_EXPORT_TYPES ? 'thread' : 'post';
          if (existing.getAttribute('data-sourcecapsule-menu-mode') !== menuMode) {
            existing.remove();
          } else {
            // A continuation may render after the root control. Keep the label honest as X lazily
            // fills the conversation; the click handler below also re-checks at click time.
            const trigger = existing.querySelector('.xa-ctl-trigger');
            if (trigger && !trigger.disabled) {
              trigger.textContent = mode.label;
              if (mode.i18nKey) trigger.dataset.i18nKey = mode.i18nKey;
              trigger.title = mode.title;
            }
            // An overlay-placed control was injected before the header caret mounted and
            // is covering the post's own text. Re-place it now that the caret exists.
            if (!existing.classList.contains('xa-ctl-inline')) placePostControl(existing, tweetEl);
            return;
          }
        }
        const { wrap } = createExportControl({
          triggerLabel: mode.label,
          triggerI18nKey: mode.i18nKey,
          triggerTitle: mode.title,
          className: `xa-ctl ${CONFIG.postControlClass}`,
          menuItems: mode.menuItems,
          onQuick: (trigger) => {
            // Re-read the mode at click time: X may have filled in the rest of the
            // conversation since the button was rendered, so a post that looked
            // single-post then is a thread now, and one link should cover all of it.
            const currentMode = captureMode(tweetEl);
            return runExport('share', {
              targetTweetEl: tweetEl,
              trigger,
              includeThread: currentMode.includeThread,
            });
          },
          onPick: (exportType, trigger) => {
            // 'reply-probe' now means "the most complete capture", i.e. every surface.
            // The per-surface keys are kept as entry points for the extension popup and
            // for anyone diagnosing one surface in isolation; they are just not menu items.
            if (exportType === 'reply-probe') return startReplyProbe(tweetEl, 'all');
            if (exportType === 'reply-probe-latest') return startReplyProbe(tweetEl, 'latest');
            if (exportType === 'reply-probe-top') return startReplyProbe(tweetEl, 'top');
            if (exportType === 'reply-probe-relevant') return startReplyProbe(tweetEl, 'relevant');
            if (exportType === 'reply-archive-download') return downloadReplyArchive(tweetEl);
            const request = postExportRequest(exportType);
            return runExport(request.exportType, {
              targetTweetEl: tweetEl,
              trigger,
              includeThread: request.includeThread,
            });
          },
        });
        wrap.setAttribute(CONFIG.postControlFlag, '1');
        if (mode.compact) wrap.classList.add('xa-ctl-compact');
        wrap.setAttribute(
          'data-sourcecapsule-menu-mode',
          mode.menuItems === THREAD_EXPORT_TYPES ? 'thread' : 'post'
        );
        placePostControl(wrap, tweetEl);
      })
    );
  }

  // X's photo and video viewer shows the post and its replies in a [role="dialog"] side
  // panel outside the primary column, so a scan of the column alone never reached them.
  // Our own modals are dialogs too, but they never hold a post.
  function mediaViewerPanels() {
    if (typeof document === 'undefined') return [];
    return Array.from(document.querySelectorAll('[role="dialog"]')).filter((panel) =>
      pick(panel, CONFIG.selectors.tweet, { quiet: true })
    );
  }

  // Thread scope scrolls the primary column, and behind a viewer opened from a timeline that
  // column is the timeline, not the conversation. A post in the viewer is captured alone; the
  // thread and reply items need the post's own page.
  function viewerCaptureMode(tweetEl, panel) {
    const mode = postControlCaptureMode(tweetEl, panel);
    return {
      ...mode,
      isThread: false,
      includeThread: false,
      menuItems: POST_EXPORT_TYPES,
      compact: true,
      ...(mode.requiresOpenPost
        ? {}
        : {
            label: pt('aiLinkShort'),
            i18nKey: 'aiLinkShort',
            title: 'Create an AI readable link for this post',
          }),
    };
  }

  /**
   * Put one post control in the header, right before X's "..." menu, so it sits beside
   * Subscribe/More and flows with them. Falls back to an absolute overlay when the caret
   * has not mounted yet - which is exactly what happens on a focused post, whose header
   * caret renders after the article does. The overlay then sits ON TOP of the post text,
   * so `ensurePerPostControls` calls this again on every pass: as soon as the caret
   * appears, the control moves out of the reader's way. Returns true if it ended up
   * inline.
   */
  /** X's "..." header menu of this post, never one inside a quoted post's nested article. */
  function postCaret(tweetEl) {
    if (!tweetEl) return null;
    for (const sel of CONFIG.selectors.caret) {
      const hit = Array.from(tweetEl.querySelectorAll(sel)).find((el) => {
        const owner = el.closest('article');
        return !owner || owner === tweetEl || !tweetEl.contains(owner);
      });
      if (hit) return hit;
    }
    return null;
  }

  function placePostControl(wrap, tweetEl) {
    const caret = postCaret(tweetEl);
    if (caret && caret.parentElement) {
      wrap.classList.add('xa-ctl-inline');
      caret.parentElement.insertBefore(wrap, caret);
      return true;
    }
    wrap.classList.remove('xa-ctl-inline');
    if (getComputedStyle(tweetEl).position === 'static') tweetEl.style.position = 'relative';
    tweetEl.appendChild(wrap);
    return false;
  }

  // Inline "Export article" control in the article's header, beside X's "..." menu - the
  // article-page counterpart of the per-post buttons, for consistent in-context export.
  // Exports the whole article (no targetTweetEl). Degrades gracefully to the floating control
  // if the header caret can't be found.
  function ensureArticleHeaderControl() {
    if (!CONFIG.perPostButtons) return;
    const column = pick(document, CONFIG.selectors.primaryColumn, { quiet: true });
    if (!column) return;
    const reader =
      pick(document, CONFIG.selectors.articleTextRoot, { quiet: true }) ||
      pick(document, CONFIG.selectors.articleRoot, { quiet: true });
    const articleTweetEl = reader && closestAny(reader, CONFIG.selectors.tweet);
    const host = articleTweetEl || column;
    const existing = host.querySelector(`.${CONFIG.postControlClass}`);
    if (existing && existing.getAttribute('data-sourcecapsule-menu-mode') === 'article') return;
    // A post control on the article tweet was injected before X mounted the reader. Its
    // menu offers post and thread exports, so swap it for the article control (#41).
    if (existing && !articleTweetEl) return;
    const caret = postCaret(host); // topmost = article header
    if (!caret || !caret.parentElement) return;
    if (existing) existing.remove();
    const { wrap } = createExportControl({
      triggerI18nKey: 'createAiLink',
      triggerTitle: `Create an AI readable link for this article`,
      className: `xa-ctl ${CONFIG.postControlClass}`,
      onQuick: (trigger) => runExport('share', { trigger }),
      onPick: (exportType, trigger) => runExport(exportType, { trigger }),
    });
    wrap.classList.add('xa-ctl-inline');
    wrap.setAttribute(CONFIG.postControlFlag, '1');
    wrap.setAttribute('data-sourcecapsule-menu-mode', 'article');
    caret.parentElement.insertBefore(wrap, caret);
  }

  function ensureButton() {
    const type = detectPageType();
    const existing = document.getElementById(CONFIG.buttonId);
    if (!type) {
      if (existing) existing.remove();
      ensurePerPostControls();
      return;
    }
    ensureStyle();
    // The floating control is opt-in (default off); inline buttons are the primary entry point.
    if (getPrefs().floatingButton) ensureFloatingControl(type);
    else if (existing) existing.remove();
    if (type === 'post') ensurePerPostControls();
    else if (type === 'article') ensureArticleHeaderControl();
  }

  // ===========================================================================
  // Lifecycle - re-evaluate across SPA navigations
  // ===========================================================================

  let networkCaptureBridgeInstalled = false;

  function networkCapturePatterns() {
    return {
      // Keep this aligned with both MAIN-world bridge implementations. Quote
      // refs are useful even when the post contains no video or long-form text;
      // filtering those ordinary GraphQL responses out here defeats the
      // capturedQuotedRefs recovery layer entirely. `conversation_id_str` is
      // likewise mandatory: an ordinary page of text-only replies matches none
      // of the media/note/quote terms, so without it the reply archive would
      // silently never see the SearchTimeline/TweetDetail bodies it is built on.
      body: /video_info|variants|video\.twimg\.com|amplify_video|ext_tw_video|tweet_video|note_tweet|quoted_status|conversation_id_str|full_text/i,
      url: /\/graphql\/|\/i\/api\/|TweetDetail|TweetResult|Article|UserTweets|HomeTimeline|SearchTimeline/i,
      contentType: /json|javascript|text/i,
    };
  }

  function installUnsafeWindowNetworkCapture(target) {
    if (!target || target.__SourceCapsuleNetworkCaptureDirectInstalled) return false;
    const patterns = networkCapturePatterns();
    const shouldRead = (url, contentType) =>
      patterns.contentType.test(contentType || '') || patterns.url.test(url || '');
    // Rate cap, not a lifetime cap (see extension-src/page-bridge.js); keep identical.
    const RATE_WINDOW_MS = 10000;
    const MAX_PER_WINDOW = 100;
    let windowStart = 0;
    let inWindow = 0;
    let dropped = 0;
    const admit = () => {
      const now = Date.now();
      if (now - windowStart >= RATE_WINDOW_MS) {
        windowStart = now;
        inWindow = 0;
      }
      if (inWindow >= MAX_PER_WINDOW) {
        dropped += 1;
        return false;
      }
      inWindow += 1;
      return true;
    };
    const emit = (url, body, transport) => {
      try {
        if (!body) return;
        const text = String(body);
        if (!patterns.body.test(text) && !/SearchTimeline|TweetDetail/i.test(url || '')) return;
        if (!admit()) return;
        handleNetworkCapturePayload({
          source: `${APP}:network-capture`,
          contractVersion: 1,
          type: 'response',
          url: String(url || ''),
          transport: `${transport}:unsafeWindow`,
          dropped,
          truncated: text.length > CONFIG.video.networkCaptureMaxChars,
          body: text.slice(0, CONFIG.video.networkCaptureMaxChars),
        });
      } catch (e) {
        recordNetworkCaptureError(e);
      }
    };

    let installedAny = false;
    const originalFetch = target.fetch;
    if (typeof originalFetch === 'function') {
      target.fetch = function (...args) {
        const responsePromise = originalFetch.apply(this, args);
        try {
          responsePromise
            .then((response) => {
              try {
                const url =
                  (response && response.url) ||
                  (typeof args[0] === 'string' ? args[0] : args[0] && args[0].url) ||
                  '';
                const contentType =
                  response && response.headers && response.headers.get
                    ? response.headers.get('content-type') || ''
                    : '';
                if (!shouldRead(url, contentType) || !response || !response.clone) return;
                response
                  .clone()
                  .text()
                  .then((body) => emit(url, body, 'fetch'))
                  .catch((e) => recordNetworkCaptureError(e));
              } catch (e) {
                recordNetworkCaptureError(e);
              }
            })
            .catch((e) => recordNetworkCaptureError(e));
        } catch (e) {
          recordNetworkCaptureError(e);
        }
        return responsePromise;
      };
      installedAny = true;
    }

    const proto = target.XMLHttpRequest && target.XMLHttpRequest.prototype;
    if (proto && proto.open && proto.send) {
      const originalOpen = proto.open;
      const originalSend = proto.send;
      proto.open = function (method, url, ...rest) {
        try {
          this.__SourceCapsuleUrl = url;
        } catch (e) {
          recordNetworkCaptureError(e);
        }
        return originalOpen.call(this, method, url, ...rest);
      };
      proto.send = function (...args) {
        try {
          this.addEventListener(
            'loadend',
            () => {
              try {
                const url = this.__SourceCapsuleUrl || this.responseURL || '';
                const contentType =
                  typeof this.getResponseHeader === 'function'
                    ? this.getResponseHeader('content-type') || ''
                    : '';
                if (!shouldRead(url, contentType)) return;
                let body = '';
                if (!this.responseType || this.responseType === 'text') {
                  body = this.responseText || '';
                } else if (this.responseType === 'json' && this.response) {
                  body = JSON.stringify(this.response);
                }
                emit(url, body, 'xhr');
              } catch (e) {
                recordNetworkCaptureError(e);
              }
            },
            { once: true }
          );
        } catch (e) {
          recordNetworkCaptureError(e);
        }
        return originalSend.apply(this, args);
      };
      installedAny = true;
    }

    if (installedAny) {
      try {
        target.__SourceCapsuleNetworkCaptureDirectInstalled = true;
      } catch (e) {
        recordNetworkCaptureError(e);
      }
      networkCaptureDiagnostics.installed = true;
      networkCaptureDiagnostics.directInstalled = true;
      networkCaptureDiagnostics.mode = 'unsafeWindow';
    }
    return installedAny;
  }

  function networkCaptureBridgeSource(maxBodyChars) {
    return `(${function (limit) {
      const SOURCE = 'SourceCapsule:network-capture';
      if (window.__SourceCapsuleNetworkCaptureInstalled) return;
      window.__SourceCapsuleNetworkCaptureInstalled = true;
      // Rate cap, not a lifetime cap (see extension-src/page-bridge.js); keep identical.
      const RATE_WINDOW_MS = 10000;
      const MAX_PER_WINDOW = 100;
      let windowStart = 0;
      let inWindow = 0;
      let dropped = 0;
      const admit = () => {
        const now = Date.now();
        if (now - windowStart >= RATE_WINDOW_MS) {
          windowStart = now;
          inWindow = 0;
        }
        if (inWindow >= MAX_PER_WINDOW) {
          dropped += 1;
          return false;
        }
        inWindow += 1;
        return true;
      };
      const bodyPattern = new RegExp(
        'video_info|variants|video\\.twimg\\.com|amplify_video|ext_tw_video|tweet_video|note_tweet|quoted_status|conversation_id_str|full_text',
        'i'
      );
      const urlPattern = new RegExp(
        '/graphql/|/i/api/|TweetDetail|TweetResult|Article|UserTweets|HomeTimeline|SearchTimeline',
        'i'
      );
      const interestingBody = (text) => bodyPattern.test(text || '');
      const interestingUrl = (url) => urlPattern.test(url || '');
      const shouldRead = (url, contentType) =>
        /json|javascript|text/i.test(contentType || '') || interestingUrl(url);
      const emit = (url, body, transport) => {
        try {
          if (!body) return;
          const text = String(body);
          if (!interestingBody(text) && !/SearchTimeline|TweetDetail/i.test(url || '')) return;
          if (!admit()) return;
          window.postMessage(
            {
              source: SOURCE,
              contractVersion: 1,
              type: 'response',
              url: String(url || ''),
              transport,
              dropped,
              truncated: text.length > limit,
              body: text.slice(0, limit),
            },
            window.location.origin
          );
        } catch {
          // Keep X untouched if capture fails.
        }
      };

      const originalFetch = window.fetch;
      if (typeof originalFetch === 'function') {
        window.fetch = function (...args) {
          const responsePromise = originalFetch.apply(this, args);
          try {
            responsePromise
              .then((response) => {
                try {
                  const url =
                    (response && response.url) ||
                    (typeof args[0] === 'string' ? args[0] : args[0] && args[0].url) ||
                    '';
                  const contentType =
                    response && response.headers && response.headers.get
                      ? response.headers.get('content-type') || ''
                      : '';
                  if (!shouldRead(url, contentType) || !response || !response.clone) return;
                  response
                    .clone()
                    .text()
                    .then((body) => emit(url, body, 'fetch'))
                    .catch(() => {});
                } catch {
                  // Ignore capture errors.
                }
              })
              .catch(() => {});
          } catch {
            // Ignore capture errors.
          }
          return responsePromise;
        };
      }

      const proto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
      if (proto && proto.open && proto.send) {
        const originalOpen = proto.open;
        const originalSend = proto.send;
        proto.open = function (method, url, ...rest) {
          try {
            this.__SourceCapsuleUrl = url;
          } catch {
            // Ignore capture errors.
          }
          return originalOpen.call(this, method, url, ...rest);
        };
        proto.send = function (...args) {
          try {
            this.addEventListener(
              'loadend',
              () => {
                try {
                  const url = this.__SourceCapsuleUrl || this.responseURL || '';
                  const contentType =
                    typeof this.getResponseHeader === 'function'
                      ? this.getResponseHeader('content-type') || ''
                      : '';
                  if (!shouldRead(url, contentType)) return;
                  let body = '';
                  if (!this.responseType || this.responseType === 'text') {
                    body = this.responseText || '';
                  } else if (this.responseType === 'json' && this.response) {
                    body = JSON.stringify(this.response);
                  }
                  emit(url, body, 'xhr');
                } catch {
                  // Ignore capture errors.
                }
              },
              { once: true }
            );
          } catch {
            // Ignore capture errors.
          }
          return originalSend.apply(this, args);
        };
      }
      try {
        window.postMessage(
          {
            source: SOURCE,
            contractVersion: 1,
            type: 'installed',
            transport: 'injected',
          },
          window.location.origin
        );
      } catch {
        // Keep X untouched if capture fails.
      }
    }})(${JSON.stringify(maxBodyChars)});`;
  }

  function injectPageScript(source) {
    const script = document.createElement('script');
    script.textContent = source;
    const parent = document.documentElement || document.head || document.body;
    if (!parent) return false;
    parent.appendChild(script);
    script.remove();
    return true;
  }

  /**
   * X's Nov 2026 client (#110) streams a direct load's GraphQL responses inside the HTML
   * document as `$R[n].next({kind:1,requestId,key:"...",value:"<JSON>"})` scripts that
   * remove themselves once they run. No fetch carries them, so none of the network tees
   * can see them. Returns `{ name, body }` for each `value` in one script's source, where
   * `name` is the GraphQL operation the data root implies (the key holds only an id).
   */
  function ssrPayloadsFromScriptText(text) {
    const source = String(text || '');
    const out = [];
    const marker = ',value:"';
    let at = source.indexOf(marker);
    while (at >= 0) {
      const start = at + marker.length;
      let end = start;
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      let body = '';
      try {
        // A JS string literal. JSON accepts it once \x escapes become \u (seroval writes
        // `<` as \x3C) and an escaped ' loses its backslash.
        // Matching each escape whole, left to right, keeps `\\x` (an escaped backslash
        // before an x) intact.
        body = JSON.parse(
          `"${source
            .slice(start, end)
            .replace(/\\(x([0-9a-fA-F]{2})|[\s\S])/g, (escape, rest, hex) =>
              hex ? `\\u00${hex}` : rest === "'" ? "'" : escape
            )}"`
        );
      } catch {
        body = '';
      }
      if (body && (body[0] === '{' || body[0] === '[')) {
        const name = /"threaded_conversation_with_injections_v2"/.test(body)
          ? 'TweetDetail'
          : /"tweet_result_by_rest_id"|"tweetResult"/.test(body)
            ? 'TweetResultByRestId'
            : 'query';
        out.push({ name, body });
      }
      at = source.indexOf(marker, end);
    }
    return out;
  }

  // What the SSR stream delivered, keyed to the path it was delivered for.
  const ssrStreamCapture = { path: '', payloads: [], seen: new Set() };

  function feedSsrStreamPayload(name, body) {
    const max = CONFIG.video.networkCaptureMaxChars;
    const payload = {
      source: `${APP}:network-capture`,
      contractVersion: 1,
      type: 'response',
      url: `ssr:${name}`,
      transport: 'ssr-stream',
      truncated: body.length > max,
      body: body.slice(0, max),
    };
    handleNetworkCapturePayload(payload);
    return payload;
  }

  function replaySsrStreamPayloads() {
    if (typeof location === 'undefined' || ssrStreamCapture.path !== location.pathname) return;
    ssrStreamCapture.payloads.forEach((p) => handleNetworkCapturePayload(p));
  }

  function captureSsrScript(node) {
    if (!node || node.nodeName !== 'SCRIPT' || node.src) return;
    const text = node.textContent || '';
    if (text.indexOf(',value:"') < 0 || !networkCapturePatterns().body.test(text)) return;
    ssrPayloadsFromScriptText(text).forEach(({ name, body }) => {
      if (!networkCapturePatterns().body.test(body)) return;
      if (ssrStreamCapture.path !== location.pathname) {
        ssrStreamCapture.path = location.pathname;
        ssrStreamCapture.payloads = [];
        ssrStreamCapture.seen = new Set();
      }
      // A script is read when it is inserted and again when it removes itself.
      const key = `${name}:${body.length}:${body.slice(0, 120)}:${body.slice(-120)}`;
      if (ssrStreamCapture.seen.has(key)) return;
      ssrStreamCapture.seen.add(key);
      const payload = feedSsrStreamPayload(name, body);
      networkCaptureDiagnostics.ssrPayloads += 1;
      if (ssrStreamCapture.payloads.length < 20) ssrStreamCapture.payloads.push(payload);
    });
  }

  /**
   * Watch the document for X's streamed data scripts. The DOM is shared across worlds,
   * so this works from the isolated world too, and a script that removed itself still
   * holds its text in the mutation record. The stream ends with the document, so the
   * observer stops a few seconds after `load`.
   */
  function installSsrStreamCapture() {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return;
    try {
      Array.from(document.scripts || []).forEach(captureSsrScript);
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          // A large script can be inserted before the parser has finished its text, so
          // the insert-time read fails to parse. Each data script removes itself once it
          // has run, complete by then, so read it again on removal (#113).
          for (const node of [...record.addedNodes, ...record.removedNodes]) {
            try {
              captureSsrScript(node);
            } catch (e) {
              recordNetworkCaptureError(e);
            }
          }
        }
      });
      observer.observe(document, { childList: true, subtree: true });
      const stop = () => setTimeout(() => observer.disconnect(), 5000);
      if (document.readyState === 'complete') stop();
      else window.addEventListener('load', stop, { once: true });
    } catch (e) {
      recordNetworkCaptureError(e);
    }
  }

  function installNetworkCaptureBridge() {
    if (
      networkCaptureBridgeInstalled ||
      typeof window === 'undefined' ||
      typeof document === 'undefined'
    ) {
      return;
    }
    networkCaptureBridgeInstalled = true;
    window.addEventListener('message', onNetworkCaptureMessage);
    if (globalThis.__SOURCECAPSULE_EXTENSION__ === true) {
      networkCaptureDiagnostics.installed = true;
      networkCaptureDiagnostics.mode = 'extension-main-pending';
      window.postMessage(
        { source: `${APP}:network-capture`, contractVersion: 1, type: 'ping' },
        location.origin
      );
      return;
    }
    networkCaptureDiagnostics.unsafeWindowAvailable =
      typeof unsafeWindow !== 'undefined' && !!unsafeWindow;
    if (networkCaptureDiagnostics.unsafeWindowAvailable) {
      try {
        installUnsafeWindowNetworkCapture(unsafeWindow);
      } catch (e) {
        recordNetworkCaptureError(e);
      }
    }
    if (networkCaptureDiagnostics.directInstalled) return;
    networkCaptureDiagnostics.mode = 'injected-pending';
    const install = () => {
      if (!injectPageScript(networkCaptureBridgeSource(CONFIG.video.networkCaptureMaxChars))) {
        setTimeout(install, 0);
      }
    };
    install();
  }

  function hookHistory() {
    const fire = () => {
      clearCapturedNetworkVideoCandidates();
      window.dispatchEvent(new Event('sourcecapsule:navigate'));
    };
    for (const m of ['pushState', 'replaceState']) {
      const orig = history[m];
      history[m] = function (...args) {
        const r = orig.apply(this, args);
        fire();
        return r;
      };
    }
    window.addEventListener('popstate', fire);
    // In the MV3 build this script runs in the isolated world, where X's own pushState calls
    // never reach the patch above. extension-src/page-bridge.js (MAIN world) patches history
    // and posts this message instead.
    window.addEventListener('message', (event) => {
      if (
        event.source === window &&
        (!event.origin || event.origin === window.location.origin) &&
        event.data &&
        event.data.source === 'SourceCapsule:navigation' &&
        event.data.type === 'navigate'
      )
        fire();
    });
  }

  let scheduled = false;
  function scheduleEnsure() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      ensureButton();
    }, 400); // small debounce: let X finish rendering the new view
  }

  function init() {
    hookHistory();
    window.addEventListener('sourcecapsule:navigate', scheduleEnsure);
    // X mutates the DOM heavily; a coarse observer keeps the button in sync.
    const obs = new MutationObserver(() => scheduleEnsure());
    obs.observe(document.body, { childList: true, subtree: true });
    registerSettingsMenu();
    registerExtensionController();
    ensureButton();
    maybeResumeReplyProbe();
    log(`${APP} v${VERSION} ready`);
  }

  // Browser bootstrap (guarded so the pure engine can be required from Node).
  if (typeof document !== 'undefined') {
    if (window.top !== window.self) {
      // In a frame there is no UI. Only the frame loadPostInFrame opened does anything.
      if (window.name === POST_FRAME_NAME) {
        relayPostFrame = true;
        installNetworkCaptureBridge();
        installSsrStreamCapture();
      }
    } else {
      loadMissingPost = loadPostInFrame;
      installNetworkCaptureBridge();
      installSsrStreamCapture();
      const doInit = () => initPageLanguage().then(init).catch(init);
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', doInit);
      } else {
        doInit();
      }
    }
  }

  // Node-only: expose the stable, DOM-free engine for the smoke test (test/smoke.mjs).
  // `module` does not exist in the userscript sandbox, so this is a no-op there.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      loadPostInFrame,
      readRenderedCard,
      absorbPostFramePayload,
      resetPostFrames,
      setMissingPostLoader: (loader) => {
        loadMissingPost = loader;
      },
      ssrPayloadsFromScriptText,
      captureSsrScript,
      snowflakeIsoTime,
      postCaret,
      assembleHtml,
      renderLlmMarkdown,
      renderBlock,
      slugify,
      // Library/bundle engine (pure pieces; browser-only delivery is not unit-tested).
      buildZip,
      crc32,
      base64ToBytes,
      dataUriToBytes,
      mimeToExt,
      bundlePaths,
      collectBundleMediaFiles,
      buildLibraryEntries,
      collectMediaRescueTasks,
      rescueMissingMedia,
      recoverableMediaFailures,
      normalizeTags,
      applyCaptureMetadata,
      libraryIndexEntry,
      renderLibraryIndexItem,
      updateLibraryIndexText,
      getShareLinks,
      setShareLinks,
      rememberShareLink,
      forgetShareLink,
      deleteSharedCapsule,
      shareLinkExpired,
      aiLinkReceiptText,
      shareMetadataFromCreated,
      showRecentShareLinks,
      renderArchiveManifestJson,
      createShareLink,
      EXPORT_TYPES,
      POST_EXPORT_TYPES,
      THREAD_EXPORT_TYPES,
      exportTypeNeedsCaptureOptions,
      postExportRequest,
      replyProbeSearchUrl,
      displayedReplyCount,
      replyProbeTweetRecord,
      captureVisibleReplyProbeTweets,
      replyProbeConversationBoundaryVisible,
      replyProbeStillWarmingUp,
      nextReplyProbePass,
      REPLY_PROBE_SURFACES,
      replyArchiveGapSeeds,
      searchTimelineReplyRecordsFromCapturedBody,
      getCapturedSearchTimelineReplies,
      buildReplyGapReport,
      replyGapReportCsv,
      buildStoredReplyAudit,
      mergeReplyArchiveRecords,
      mergeReplyMediaLinks,
      mergeReplyProvenance,
      createReplyArchiveStore,
      buildReplyArchive,
      replyArchiveTree,
      renderReplyArchiveMarkdown,
      replyArchiveCsv,
      replyMediaLinksFromLegacy,
      indexedDbReplyArchiveBackend,
      openSharedIdb,
      loadReplyArchiveForPost,
      enrichReplyArchiveViaSyndication,
      replyRecoverySummary,
      downloadReplyArchive,
      getReplyArchiveStore,
      readReplyProbeHistory,
      writeReplyProbeResult,
      runReplyProbe,
      createReplyProbeArchiveWriter,
      postControlCaptureMode,
      resolveExportTarget,
      authorFromNameBlock,
      copyText,
      waitForConversation,
      conversationWaitDiagnostics,
      resetConversationWaitDiagnostics,
      timelineArticlePreviewReason,
      showShareResult,
      showCaptureReceipt,
      promptCaptureOptions,
      saveToLibrary,
      libraryReadme,
      resaveLibraryAfterShare,
      archiveStats,
      sameAuthorRunFromRoot,
      threadCutShortInfo,
      // Strict-mode ship-blocker: assessment, diagnostic bundle, auto-repair
      // round, and the confirm modal (DOM-bound; exercised via jsdom).
      assessExportCompleteness,
      buildDiagnosticBundle,
      confirmShipDespiteIncomplete,
      extensionControllerMessage,
      runExport,
      folderPickerAvailable,
      pickDirectoryViaExtensionBridge,
      handleFromSourceUrl,
      singlePostCaptureWarning,
      escapeHtml,
      safeUrl,
      highResImageUrl,
      imageFetchCandidates,
      gmFetchBytes,
      validateMp4Download,
      validateImageDownload,
      videoCandidatesFromStructuredData,
      videoCandidatesFromCapturedBody,
      videoCandidateMatchesBlock,
      unambiguousVideoFallbackCandidate,
      handleNetworkCapturePayload,
      validateNetworkCapturePayload,
      networkCapturePatterns,
      networkCaptureSignature,
      networkCaptureBridgeSource,
      installUnsafeWindowNetworkCapture,
      networkCaptureDiagnostics,
      ensureButton,
      // Long-form (note) full-text recovery from passively captured GraphQL payloads.
      noteTweetsFromCapturedBody,
      noteTweetParagraphBlocks,
      recoverQuoteNoteText,
      getCapturedNoteTweet,
      // Passive quoted-post ref capture (from the same GraphQL payloads) - used to
      // reconstruct a permalink when the DOM+syndication both drop the reference.
      quotedRefsFromCapturedBody,
      getCapturedQuotedRef,
      humanBytes,
      VERSION,
      // Extraction layer (exported for the jsdom DOM test).
      buildModelForPost,
      buildModelForArticle,
      articleListType,
      inlineHtmlFromTweetText,
      detectPageType,
      extractAuthor,
      hasThreadBoundaryBefore,
      statusIdIsAfter,
      // Media harvest (exported to test the virtualization workaround).
      resetMediaState,
      harvestMediaNow,
      dedupeQuoteCards,
      mediaOwnerStatusId,
      // Syndication transforms (pure; network call is not unit-tested).
      syndicationToken,
      syndicationToQuoteBlock,
      syndicationMediaBlocks,
      syndicationLinkBlocks,
      mergeQuoteAfterSyndication,
      syndicationRelationCandidates,
      recoverMissingQuoteSourcesViaSyndication,
      recoverMissingQuoteSourcesFromCapture,
      mediaKeyFromUrl,
      enrichThreadViaSyndication,
      enrichFocusedPostViaSyndication,
      enrichQuotesViaSyndication,
      enrichReplyContextViaSyndication,
      followQuoteChainsViaSyndication,
      repairExportBlockers,
      runWithConcurrency,
      inlineMedia,
      extractLinkCard,
      extractPollBlock,
      quoteSourceUrlFromElement,
      buildTweetBlocks,
    };
  }
})();
