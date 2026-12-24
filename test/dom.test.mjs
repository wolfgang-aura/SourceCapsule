/**
 * DOM extraction test (jsdom).
 *
 * Simulates a real X status page and runs the FULL pipeline
 * (detectPageType -> buildModelForPost -> assembleHtml) to verify the tweet text
 * actually lands in the exported body. This is the layer the smoke test can't
 * reach. The fixture mirrors X's known structure (data-testid hooks, nested
 * <span> text); update it here if X's markup changes.
 *
 * Run with: npm run test:dom   (or npm test, which runs both)
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));

// IMPORTANT: require BEFORE any global.document exists so the userscript's
// browser bootstrap (init()) stays dormant. The exported functions resolve the
// `document`/`Node`/`location` globals at call time, which we set up below.
const engine = require(join(here, '..', 'sourcecapsule.user.js'));

const TWEET_TEXT = '来美股主要做三个股票 mstr，sbet，crcl. 对我们这些炒币的可能就够了.';
const STATUS_URL = 'https://x.com/Vegahao/status/1790000000000000000';

// A representative single-post page. Text is split across nested spans like X does.
// The first article is context above the focused post; live X often renders this
// on reply/status pages, so extraction must match location.pathname's status id.
const PAGE = `<!doctype html><html><body>
  <div data-testid="primaryColumn">
    <article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/xiaomustock"><span>Context Author</span></a><a href="/xiaomustock"><span>@xiaomustock</span></a></div>
      <div data-testid="tweetText" lang="zh"><span>Wrong context tweet should not export.</span></div>
      <a href="/xiaomustock/status/1111111111111111111"><time datetime="2026-06-25T11:00:00Z">Jun 25</time></a>
    </article>
    <article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/Vegahao"><span>Vega Hao</span></a><a href="/Vegahao"><span>@Vegahao</span></a></div>
      <div data-testid="Tweet-User-Avatar"><img src="https://pbs.twimg.com/profile_images/1/abc_normal.jpg"></div>
      <div data-testid="tweetText" lang="zh"><span><span>来美股主要做三个股票 </span><span>mstr，sbet，crcl. 对我们这些炒币的可能就够了.</span></span></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Xyz123?format=jpg&name=small" alt=""></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Xyz124?format=jpg&name=small" alt=""></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Xyz125?format=jpg&name=small" alt=""></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Xyz126?format=jpg&name=small" alt=""></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Xyz127?format=jpg&name=small" alt=""></div>
      <div role="link" tabindex="0">
        <div data-testid="User-Name"><a href="/quoted"><span>Quoted Author</span></a><a href="/quoted"><span>@quoted</span></a></div>
        <div data-testid="tweetText" lang="en"><span>Quoted text should export.</span></div>
        <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/QuoteImage?format=jpg&name=small" alt=""></div>
        <div data-testid="videoPlayer"><video poster="https://pbs.twimg.com/media/QuoteVideoPoster?format=jpg&name=small"></video></div>
        <a href="/quoted/status/4444444444444444444"><time datetime="2026-06-25T12:00:30Z">Jun 25</time></a>
      </div>
      <div role="link" tabindex="0">
        <div data-testid="User-Name"><a href="/quoted2"><span>Second Quote</span></a><a href="/quoted2"><span>@quoted2</span></a></div>
        <div data-testid="tweetText" lang="en"><span>Second quoted video should export.</span></div>
        <div data-testid="videoPlayer"><video poster="https://pbs.twimg.com/media/Quote2VideoPoster?format=jpg&name=small"></video></div>
        <a href="/quoted2/status/5555555555555555555"><time datetime="2026-06-25T12:00:40Z">Jun 25</time></a>
      </div>
      <article data-testid="tweet" role="article">
        <div data-testid="User-Name"><a href="/other"><span>Nested Other</span></a><a href="/other"><span>@other</span></a></div>
        <div data-testid="tweetText" lang="en"><span>Nested unrelated text should not export.</span></div>
        <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/NestedBad?format=jpg&name=small" alt=""></div>
        <a href="/other/status/2222222222222222222"><time datetime="2026-06-25T12:01:00Z">Jun 25</time></a>
      </article>
      <a href="/Vegahao/status/1790000000000000000"><time datetime="2026-06-25T12:00:00Z">Jun 25</time></a>
    </article>
    <article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/Vegahao"><span>Vega Hao</span></a><a href="/Vegahao"><span>@Vegahao</span></a></div>
      <div data-testid="tweetText" lang="en"><span>Thread continuation should export.</span></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Thread1?format=jpg&name=small" alt=""></div>
      <a href="/Vegahao/status/1790000000000000001"><time datetime="2026-06-25T12:02:00Z">Jun 25</time></a>
    </article>
    <div data-testid="cellInnerDiv"><h2 role="heading">Discover more</h2></div>
    <article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/Vegahao"><span>Vega Hao</span></a><a href="/Vegahao"><span>@Vegahao</span></a></div>
      <div data-testid="tweetText" lang="en"><span>Same-author recommendation must not export.</span></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/RecommendedBad?format=jpg&name=small" alt=""></div>
      <a href="/Vegahao/status/1790000000000000002"><time datetime="2026-06-25T12:02:30Z">Jun 25</time></a>
    </article>
    <article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/other"><span>Reply Author</span></a><a href="/other"><span>@other</span></a></div>
      <div data-testid="tweetText" lang="en"><span>Unrelated reply should not export.</span></div>
      <a href="/other/status/3333333333333333333"><time datetime="2026-06-25T12:03:00Z">Jun 25</time></a>
    </article>
  </div>
</body></html>`;

const dom = new JSDOM(PAGE, { url: STATUS_URL });
// Wire the globals the extraction layer reads.
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.location = dom.window.location;
global.localStorage = dom.window.localStorage;
global.getComputedStyle = dom.window.getComputedStyle;
// Node only exposes a global `navigator` from v21 on, and CI runs 20, so the engine's
// clipboard path threw ReferenceError there while passing locally. Always install
// jsdom's, via defineProperty because newer Node defines the global as a getter.
Object.defineProperty(global, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
  writable: true,
});

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ✗ ${name}\n    ${e.message}`);
  }
}

console.log('SourceCapsule DOM extraction test\n');

check('detectPageType() recognizes a status page as a post', () => {
  assert.equal(engine.detectPageType(), 'post');
});

check(
  'extension controller reads/writes the existing preference model and rejects malformed input',
  () => {
    const state = engine.extensionControllerMessage({
      type: 'sourcecapsule:controller',
      version: 1,
      action: 'get-state',
    });
    assert.equal(state.ok, true);
    assert.equal(state.prefs.layout, 'date');
    const changed = engine.extensionControllerMessage({
      type: 'sourcecapsule:controller',
      version: 1,
      action: 'set-preference',
      value: { key: 'layout', value: 'flat' },
    });
    assert.equal(changed.ok, true);
    assert.equal(
      engine.extensionControllerMessage({
        type: 'sourcecapsule:controller',
        version: 1,
        action: 'get-state',
      }).prefs.layout,
      'flat'
    );
    assert.equal(engine.extensionControllerMessage({ type: 'wrong' }).ok, false);
  }
);

check('extension folder command renders a direct in-page picker fallback', () => {
  const result = engine.extensionControllerMessage({
    type: 'sourcecapsule:controller',
    version: 1,
    action: 'pick-folder',
  });
  assert.equal(result.ok, true);
  assert.equal(result.requiresPageAction, true);
  const prompt = document.querySelector('.xa-folder-picker-prompt');
  assert.ok(prompt);
  assert.match(prompt.textContent, /requires a click on this page/i);
  prompt.querySelector('.xa-modal-cancel').click();
});

await checkAsync('extension folder bridge returns a validated directory handle', async () => {
  globalThis.__SOURCECAPSULE_EXTENSION__ = true;
  const fakeHandle = { kind: 'directory', name: 'SourceCapsule Test' };
  window.addEventListener(
    'sourcecapsule:pick-directory',
    (event) => {
      window.dispatchEvent(
        new dom.window.MessageEvent('message', {
          source: window,
          origin: location.origin,
          data: {
            source: 'SourceCapsule:folder-picker',
            contractVersion: 1,
            type: 'result',
            requestId: event.detail.requestId,
            ok: true,
            handle: fakeHandle,
          },
        })
      );
    },
    { once: true }
  );
  assert.equal(engine.folderPickerAvailable(), true);
  assert.equal(await engine.pickDirectoryViaExtensionBridge({ timeoutMs: 100 }), fakeHandle);
  delete globalThis.__SOURCECAPSULE_EXTENSION__;
});

check('extension controller opens the recent AI links list', () => {
  engine.setShareLinks([{ id: 'one', title: 'One', viewUrl: 'http://127.0.0.1:8787/c/one' }]);
  const result = engine.extensionControllerMessage({
    type: 'sourcecapsule:controller',
    version: 1,
    action: 'show-share-links',
  });
  assert.deepEqual(result, { ok: true, count: 1 });
  const modal = document.querySelector('.xa-recent-links-modal');
  assert.ok(modal, 'the popup action must open the list an extension user deletes links from');
  modal.querySelector('.xa-modal-cancel').click();
  engine.setShareLinks([]);
});

check('extension capability handshake selects ZIP fallback when the picker is unavailable', () => {
  globalThis.__SOURCECAPSULE_EXTENSION__ = true;
  engine.handleNetworkCapturePayload({
    source: 'SourceCapsule:network-capture',
    contractVersion: 1,
    type: 'installed',
    transport: 'extension-main',
    folderPickerAvailable: false,
  });
  const state = engine.extensionControllerMessage({
    type: 'sourcecapsule:controller',
    version: 1,
    action: 'get-state',
  });
  assert.equal(state.folderPickerSupported, false);
  assert.equal(state.libraryDelivery, 'zip');
  assert.equal(engine.folderPickerAvailable(), false);
  delete globalThis.__SOURCECAPSULE_EXTENSION__;
});

check('share success remains visible when automatic clipboard copy is blocked', () => {
  const viewUrl = 'http://127.0.0.1:8787/c/1234567890abcdef';
  engine.showShareResult({ viewUrl }, { copied: false });
  const result = document.querySelector('.xa-share-result');
  assert.ok(result, 'share result dialog should be visible');
  assert.equal(result.querySelector('#xa-share-url').value, viewUrl);
  assert.match(result.querySelector('.xa-share-status').textContent, /could not copy/i);
  assert.equal(result.querySelector('.xa-modal-open').href, viewUrl);
  result.querySelector('.xa-modal-cancel').click();
  assert.equal(document.querySelector('.xa-share-result'), null);
});

check('the share link list never drops a live record and reports a failed write', () => {
  const day = 86400000;
  const live = (id) => ({ id, expiresAt: new Date(Date.now() + day).toISOString() });
  const dead = (id) => ({ id, expiresAt: new Date(Date.now() - day).toISOString() });
  const records = [
    ...Array.from({ length: 51 }, (_, i) => live(`live${i}`)),
    dead('expired-a'),
    dead('expired-b'),
  ];
  const outcome = engine.setShareLinks(records);
  const kept = engine.getShareLinks().map((item) => item.id);
  assert.equal(outcome.ok, true);
  assert.equal(kept.filter((id) => id.startsWith('live')).length, 51, 'every live record kept');
  assert.ok(!kept.includes('expired-a') && !kept.includes('expired-b'), 'expired go first');
  const priorStorage = global.localStorage;
  global.localStorage = {
    getItem: () => '[]',
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  try {
    const failed = engine.setShareLinks([live('x')]);
    assert.equal(failed.ok, false);
    assert.match(failed.error, /Quota/);
    const record = engine.rememberShareLink({ id: 'y', viewUrl: 'u', uploadToken: 't' }, {});
    assert.match(record.storageError, /Quota/);
  } finally {
    global.localStorage = priorStorage;
    engine.setShareLinks([]);
  }
});

await checkAsync(
  'recent AI readable links modal folds expired links away with remove-only actions',
  async () => {
    const active = {
      id: 'active',
      title: 'Active capture',
      viewUrl: 'http://127.0.0.1:8787/c/active',
      markdownUrl: 'http://127.0.0.1:8787/c/active.md',
      sourceUrl: STATUS_URL,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    };
    const expired = {
      id: 'expired',
      title: 'Expired capture',
      viewUrl: 'http://127.0.0.1:8787/c/expired',
      sourceUrl: STATUS_URL,
      expiresAt: new Date(Date.now() - 86400000).toISOString(),
    };
    engine.setShareLinks([expired, active]);
    window.confirm = () => {
      throw new Error('Delete link must not raise a native dialog');
    };
    engine.showRecentShareLinks();
    const modal = document.querySelector('.xa-recent-links-modal');
    assert.ok(modal, 'recent links modal should be visible');
    const section = modal.querySelector('details.xa-recent-expired');
    assert.ok(section && !section.open, 'expired links start folded while active links exist');
    assert.match(section.querySelector('summary').textContent, /Expired \(1\)/);
    const expiredRow = section.querySelector('.xa-recent-link.expired');
    assert.match(expiredRow.textContent, /Expired 1 day ago/);
    assert.equal(expiredRow.querySelector('.danger'), null, 'no server delete on an expired row');
    assert.equal(expiredRow.querySelector('a').href, STATUS_URL, 'expired row links the post');

    const activeRow = modal.querySelector('.xa-recent-link:not(.expired)');
    assert.equal(activeRow.previousElementSibling, null, 'active links come first');
    const del = activeRow.querySelector('.danger');
    del.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(engine.getShareLinks().length, 2, 'one click only arms the delete');
    assert.match(del.textContent, /confirm delete/i);
    del.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(
      engine.getShareLinks().map((item) => item.id),
      ['expired']
    );

    const reopened = modal.querySelector('details.xa-recent-expired');
    assert.ok(reopened.open, 'with no active links left, the expired list is shown');
    reopened.querySelector('.xa-recent-link .xa-recent-remove').click();
    assert.deepEqual(engine.getShareLinks(), [], 'Remove forgets the expired link in one click');
    modal.querySelector('.xa-modal-cancel').click();
  }
);

check('AI readable link receipt records expiry, URLs, and missing media warnings', () => {
  const receipt = engine.aiLinkReceiptText(
    {
      id: 'abc',
      viewUrl: 'https://sourcecapsule-share.example/c/abc',
      markdownUrl: 'https://sourcecapsule-share.example/c/abc.md',
      createdAt: '2026-07-09T00:00:00.000Z',
      expiresAt: '2026-07-16T00:00:00.000Z',
    },
    {
      title: 'Receipt test',
      sourceUrl: STATUS_URL,
      blocks: [{ kind: 'image', url: 'https://pbs.twimg.com/media/missing.jpg', failed: true }],
    }
  );
  assert.match(receipt, /AI readable link: https:\/\/sourcecapsule-share\.example\/c\/abc/);
  assert.match(receipt, /Markdown link: https:\/\/sourcecapsule-share\.example\/c\/abc\.md/);
  assert.match(receipt, /Missing media: 1/);
  assert.match(receipt, /Re-export from X/);
});

check('AI_LINK.txt states the shared capsule verdict, not the local one', () => {
  const sharedModel = {
    title: 'Shared',
    sourceUrl: STATUS_URL,
    blocks: [{ kind: 'paragraph', html: 'Main' }, { kind: 'truncation-notice' }],
  };
  const created = { viewUrl: 'https://sourcecapsule-share.example/c/abc', expiresAt: '' };
  Object.defineProperty(created, 'sharedModel', { value: sharedModel, enumerable: false });
  const receipt = engine.aiLinkReceiptText(engine.shareMetadataFromCreated(created), {
    title: 'Local',
    sourceUrl: STATUS_URL,
    blocks: [{ kind: 'paragraph', html: 'Main' }],
  });
  assert.match(receipt, /Shared capsule status: INCOMPLETE\. Possibly truncated: 1 main post/);
});

// #97: every surface that reports on a capture must agree with the Status line.
const reportModel = (blocks, extra = {}) => ({
  type: 'post',
  title: 'Report',
  author: { name: 'R', handle: '@r' },
  sourceUrl: 'https://x.com/r/status/2111000000000000005',
  exportedAt: '2026-10-19T00:00:00Z',
  blocks,
  ...extra,
});
const mdSection = (md, heading) => {
  const start = md.indexOf(`## ${heading}`);
  const end = md.indexOf('\n## ', start + 3);
  return md.slice(start, end < 0 ? undefined : end);
};

// #120: ChatGPT read a share page as text and answered "Captured" (the summary row
// "Main text / Captured") when asked for the post. These read the page the same way.
const pageText = (html) => {
  const { document: page } = new JSDOM(html).window;
  page.querySelectorAll('script, style').forEach((el) => el.remove());
  return page.body.textContent.replace(/\s+/g, ' ').trim();
};
const pageDescription = (html) =>
  new JSDOM(html).window.document.querySelector('meta[name="description"]')?.content;
const uncheckedNote = { kind: 'reply-context-note', reason: 'unchecked', error: 'HTTP 403' };

check('a page read as plain text labels the post and puts it before the capture report', () => {
  const html = engine.assembleHtml(
    reportModel([uncheckedNote, { kind: 'paragraph', html: 'How did you <b>make</b> it work?' }])
  );
  const text = pageText(html);
  assert.match(text, /Post content by @r: How did you make it work\?/);
  assert.doesNotMatch(html, />Captured</, 'no bare value that reads as the post text');
  const post = text.indexOf('How did you make it work?');
  assert.ok(post < text.indexOf('Could not check whether'), 'the note follows the post');
  assert.ok(post < text.indexOf('Capture summary'), 'the summary follows the post');
  assert.equal(pageDescription(html), 'How did you make it work?');
});

check('the content label sits between reply context and the exported post', () => {
  const html = engine.assembleHtml(
    reportModel([
      uncheckedNote,
      {
        kind: 'quote',
        replyContext: true,
        replyDepth: 1,
        author: { name: 'P', handle: '@p' },
        sourceUrl: 'https://x.com/p/status/2111000000000000004',
        blocks: [{ kind: 'paragraph', html: 'The parent post' }],
      },
      { kind: 'paragraph', html: 'The reply itself' },
    ])
  );
  const text = pageText(html);
  assert.match(text, /The parent post.*Post content by @r: The reply itself/);
  assert.equal(pageDescription(html), 'The reply itself', 'the parent is not the content');
});

check('threads and Articles get their own content label', () => {
  const marker = (index) => ({ kind: 'thread-marker', index, total: 2 });
  const thread = engine.assembleHtml(
    reportModel(
      [
        marker(1),
        { kind: 'paragraph', html: 'First' },
        marker(2),
        { kind: 'paragraph', html: 'Second' },
      ],
      { thread: { total: 2 } }
    )
  );
  assert.match(pageText(thread), /Thread content by @r: Post 1 of 2.*First.*Post 2 of 2.*Second/);
  const article = engine.assembleHtml(
    reportModel([{ kind: 'paragraph', html: 'x'.repeat(400) }], { type: 'article' })
  );
  assert.match(pageText(article), /Article content by @r: x/);
  assert.equal(pageDescription(article), `${'x'.repeat(297)}...`);
});

check('the Markdown keeps capture notes out of the post section', () => {
  const md = engine.renderLlmMarkdown(
    reportModel([uncheckedNote, { kind: 'paragraph', html: 'The real text' }])
  );
  assert.match(md, /## Main Post\n\nThe real text\n/);
  assert.match(mdSection(md, 'Capture Summary'), /Could not check whether/);
  assert.match(md, /- Main text: included below, under "## Main Post"/);
});

check('a truncated main post is listed where the Status line sends the reader', () => {
  const model = reportModel([
    { kind: 'paragraph', html: 'Long preview' },
    { kind: 'truncation-notice', sourceUrl: 'https://x.com/r/status/2111000000000000005' },
  ]);
  const md = engine.renderLlmMarkdown(model);
  assert.match(md, /Status: INCOMPLETE/);
  const missing = mdSection(md, 'Missing / Incomplete Content');
  assert.doesNotMatch(missing, /- None/);
  assert.match(missing, /2111000000000000005/);
  const manifest = JSON.parse(engine.renderArchiveManifestJson(model, ''));
  assert.equal(manifest.completeness.status, 'incomplete');
  assert.ok(
    manifest.warnings.some((w) => /long-form/i.test(w)),
    'the manifest warns too'
  );
});

// #101: a thread the scroll stopped in the middle of must not read "Post 2 of 2", COMPLETE.
const T1 = '2111000000000000005';
const T2 = '2111000000000000006';
const cutThread = () =>
  reportModel(
    [
      { kind: 'thread-marker', index: 1, total: 2, totalAtLeast: true, statusId: T1 },
      { kind: 'paragraph', html: 'First' },
      { kind: 'thread-marker', index: 2, total: 2, totalAtLeast: true, statusId: T2 },
      { kind: 'paragraph', html: 'Second' },
    ],
    {
      thread: {
        capturedPosts: 2,
        sourcePostIds: [T1, T2],
        completeness: 'best-effort',
        cutShort: { reason: 'time', lastPostId: T2 },
      },
    }
  );

check('a thread cut short by the scroll limit reads INCOMPLETE and says where', () => {
  const md = engine.renderLlmMarkdown(cutThread());
  assert.match(md, /Status: INCOMPLETE/);
  assert.match(md, /Thread cut short/);
  assert.match(mdSection(md, 'Missing / Incomplete Content'), new RegExp(T2));
  assert.match(md, /Post 2 of at least 2/);
  assert.doesNotMatch(md, /Post 2 of 2\b/);
  assert.match(engine.assembleHtml(cutThread()), /Post 2 of at least 2/);
  const manifest = JSON.parse(engine.renderArchiveManifestJson(cutThread(), ''));
  assert.equal(manifest.completeness.status, 'incomplete');
});

check('only a scroll that stopped mid-thread counts as cut short', () => {
  const stop = { reason: 'time' };
  // The thread ran to the last post the scroll saw: it may go on.
  assert.deepEqual(engine.threadCutShortInfo(stop, ['1', '2'], ['0', '1', '2']), {
    reason: 'time',
    lastPostId: '2',
  });
  // A reply from someone else follows the thread: it ended.
  assert.equal(engine.threadCutShortInfo(stop, ['1', '2'], ['1', '2', '3']), null);
  // The scroll reached the bottom: nothing was left unseen.
  assert.equal(engine.threadCutShortInfo(null, ['1', '2'], ['1', '2']), null);
  // A single post is not a thread.
  assert.equal(engine.threadCutShortInfo(stop, ['1'], ['1']), null);
});

check('text in a reply-context card does not count as the reply main text', () => {
  const model = reportModel([
    {
      kind: 'quote',
      replyContext: true,
      replyDepth: 1,
      author: { name: 'P', handle: '@p' },
      sourceUrl: 'https://x.com/p/status/2111000000000000004',
      blocks: [{ kind: 'paragraph', html: 'The parent post' }],
    },
  ]);
  const md = engine.renderLlmMarkdown(model);
  assert.match(md, /Status: INCOMPLETE\. Not captured: the main text/);
  assert.match(md, /- Main text: not detected/);
});

check('reply-context cards are conversation context, not embedded or gone quoted posts', () => {
  const model = reportModel([
    {
      kind: 'quote-tombstone',
      replyContext: true,
      replyDepth: 1,
      notice: 'This Post was deleted.',
      sourceUrl: 'https://x.com/p/status/2111000000000000004',
    },
    { kind: 'paragraph', html: 'A reply' },
  ]);
  const stats = engine.archiveStats(model);
  assert.equal(stats.quoteTombstones, 0, 'a gone parent is not a gone quoted post');
  assert.equal(stats.replyContextTombstones, 1);
  const model2 = reportModel([
    {
      kind: 'quote',
      replyContext: true,
      replyDepth: 1,
      author: { name: 'P', handle: '@p' },
      sourceUrl: 'https://x.com/p/status/2111000000000000004',
      blocks: [{ kind: 'paragraph', html: 'Parent' }],
    },
    { kind: 'paragraph', html: 'A reply' },
  ]);
  const md = engine.renderLlmMarkdown(model2);
  assert.match(md, /- Embedded posts: 0 total/);
  assert.match(md, /- Conversation context posts: 1/);
  assert.equal(engine.archiveStats(model2).quoteCards, 0);
});

// Seen live on 1913214683064197567 (two GIFs kept as poster + link): each message was
// printed under Warnings and again under Notes.
check('a poster-only video is noted once, not also warned about', () => {
  const model = reportModel([
    { kind: 'paragraph', html: 'Text' },
    {
      kind: 'video',
      _xaMediaId: 'video-001',
      posterUrl: 'https://pbs.twimg.com/tweet_video_thumb/Go0amycbQAAkrZ0.jpg',
      posterDataUri: 'data:image/jpeg;base64,AAAA',
      sourceUrl: 'https://x.com/r/status/2111000000000000005',
      mode: 'poster-only',
    },
  ]);
  const md = engine.renderLlmMarkdown(model);
  const summary = mdSection(md, 'Capture Summary');
  assert.equal(summary.split('Video video-001 was detected').length - 1, 1);
  assert.match(summary, /- Warnings:\n {2}- None/);
});

check('a missing avatar is a note, not a warning, on a COMPLETE capture', () => {
  const model = reportModel([{ kind: 'paragraph', html: 'Text' }]);
  model.author.avatarUrl = 'https://pbs.twimg.com/profile_images/1/a.jpg';
  model.author.avatarFailed = true;
  const md = engine.renderLlmMarkdown(model);
  assert.match(md, /Status: COMPLETE/);
  assert.match(md, /- Warnings:\n {2}- None/);
  assert.match(mdSection(md, 'Capture Summary'), /- Notes:\n {2}- Main author avatar/);
});

await checkAsync('media byte fetch retries transient userscript request failures', async () => {
  let calls = 0;
  global.GM_xmlhttpRequest = (options) => {
    calls++;
    if (calls === 1) {
      options.onerror({ message: 'temporary network failure' });
      return;
    }
    options.onload({
      status: 200,
      response: new Uint8Array([1, 2, 3, 4]).buffer,
      responseHeaders: 'content-type: image/jpeg\r\n',
    });
  };
  const fetched = await engine.gmFetchBytes('https://pbs.twimg.com/media/retry?format=jpg');
  assert.equal(calls, 2);
  assert.equal(fetched.mime, 'image/jpeg');
  assert.deepEqual(Array.from(fetched.bytes), [1, 2, 3, 4]);
  delete global.GM_xmlhttpRequest;
});

check('recoverable media failures stay visible in the honesty report', () => {
  const reportedModel = {
    title: 'Reported media',
    sourceUrl: STATUS_URL,
    author: { name: 'Media Test', handle: '@media' },
    blocks: [
      {
        kind: 'paragraph',
        html: 'A post with an image.',
      },
      {
        kind: 'image',
        _xaMediaId: 'image-001',
        url: 'https://pbs.twimg.com/media/missing?format=jpg&name=orig',
        sourceUrl: STATUS_URL,
        failed: true,
      },
    ],
  };
  const stats = engine.archiveStats(reportedModel);
  const failures = engine.recoverableMediaFailures(stats);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].type, 'image');
  assert.equal(stats.missingMedia, 1);
  assert.match(stats.warnings.join('\n'), /unavailable at export time/);
});

check('known non-downloadable media is honest but not treated as patchable', () => {
  const hlsModel = {
    title: 'HLS only',
    sourceUrl: STATUS_URL,
    author: { name: 'Media Test', handle: '@media' },
    blocks: [
      { kind: 'paragraph', html: 'A post with HLS-only video.' },
      {
        kind: 'video',
        _xaMediaId: 'video-001',
        hlsUrl: 'https://video.twimg.com/ext_tw_video/hls.m3u8',
        sourceUrl: STATUS_URL,
        unsupported: true,
        videoFailureReason: 'hls_only',
      },
    ],
  };
  const stats = engine.archiveStats(hlsModel);
  assert.equal(stats.incompleteMedia, 1);
  assert.equal(engine.recoverableMediaFailures(stats).length, 0);
});

check('inlineHtmlFromTweetText captures nested-span text', () => {
  const el = dom.window.document.querySelectorAll('div[data-testid="tweetText"]')[1];
  const html = engine.inlineHtmlFromTweetText(el);
  assert.ok(html.includes('来美股主要做三个股票'), `got: ${JSON.stringify(html)}`);
  assert.ok(html.includes('对我们这些炒币的可能就够了'), `got: ${JSON.stringify(html)}`);
});

check('quote detection survives X removing tabindex from the clickable card', () => {
  const host = document.createElement('article');
  host.setAttribute('data-testid', 'tweet');
  host.innerHTML = `
    <div data-testid="tweetText" lang="en">Outer post</div>
    <div role="link">
      <div data-testid="User-Name"><span>Quoted</span><span>@quoted</span></div>
      <div data-testid="tweetText" lang="en">Quote without tabindex</div>
      <a href="/quoted/status/700"><time datetime="2026-07-10T00:00:00Z">Jul 10</time></a>
    </div>
    <a href="/outer/status/701"><time datetime="2026-07-10T00:01:00Z">Jul 10</time></a>`;
  const blocks = engine.buildTweetBlocks(host).blocks;
  const quote = blocks.find((block) => block.kind === 'quote');
  assert.ok(quote);
  assert.equal(quote.sourceUrl, 'https://x.com/quoted/status/700');
  assert.match(quote.blocks[0].html, /without tabindex/);
});

check('articleListType: "unordered" class is bullets, not numbers (no substring trap)', () => {
  const d = dom.window.document;
  const make = (attr, val) => {
    const el = d.createElement('div');
    el.setAttribute(attr, val);
    el.textContent = 'a list item';
    return el;
  };
  // The bug: /ordered/ matched the "ordered" inside "unordered", so bullets became numbers.
  assert.equal(
    engine.articleListType(make('class', 'public-DraftStyleDefault-unorderedListItem')),
    'unordered'
  );
  assert.equal(engine.articleListType(make('aria-label', 'Bulleted list')), 'unordered');
  assert.equal(engine.articleListType(make('data-list-type', 'ordered')), 'ordered');
  assert.equal(engine.articleListType(make('aria-label', 'Numbered list')), 'ordered');
});

check('thread boundary detection preserves a real continuation and stops at Discover more', () => {
  const column = document.querySelector('[data-testid="primaryColumn"]');
  const posts = Array.from(column.querySelectorAll(':scope > article[data-testid="tweet"]'));
  assert.equal(engine.hasThreadBoundaryBefore(posts[2], column), false);
  assert.equal(engine.hasThreadBoundaryBefore(posts[3], column), true);
  assert.equal(engine.statusIdIsAfter('1790000000000000001', '1790000000000000000'), true);
  assert.equal(engine.statusIdIsAfter('1790000000000000000', '1790000000000000001'), false);
});

const model = engine.buildModelForPost();

function allBlocks(blocks) {
  return blocks.flatMap((block) =>
    block.kind === 'quote' ? [block, ...allBlocks(block.blocks || [])] : [block]
  );
}

check('buildModelForPost yields a paragraph block with the tweet text', () => {
  const para = model.blocks.find((b) => b.kind === 'paragraph');
  assert.ok(para, `no paragraph block; blocks=${JSON.stringify(model.blocks.map((b) => b.kind))}`);
  assert.ok(para.html.includes('来美股主要做三个股票'), `paragraph html: ${para.html}`);
  assert.ok(!para.html.includes('Wrong context tweet'), `selected the context tweet: ${para.html}`);
});

check('the display name never absorbs the @handle X glues onto it', () => {
  const block = document.createElement('div');
  // X does not always emit a newline between the two, and jsdom has no innerText at all,
  // so the block reads back as one run: this is what produced "Mark Zuckerberg@finkd".
  block.textContent = 'Mark Zuckerberg@finkd';
  assert.deepEqual(engine.authorFromNameBlock(block), {
    name: 'Mark Zuckerberg',
    handle: '@finkd',
  });

  const separated = document.createElement('div');
  separated.textContent = 'Mark Zuckerberg\n@finkd\n\u00b7\n2h';
  assert.deepEqual(engine.authorFromNameBlock(separated), {
    name: 'Mark Zuckerberg',
    handle: '@finkd',
  });

  const trailingSeparator = document.createElement('div');
  trailingSeparator.textContent = 'Mark Zuckerberg \u00b7 @finkd';
  assert.equal(engine.authorFromNameBlock(trailingSeparator).name, 'Mark Zuckerberg');

  assert.deepEqual(engine.authorFromNameBlock(null), { name: '', handle: '' });
});

check('buildModelForPost captures same-author thread continuations only', () => {
  const paragraphs = allBlocks(model.blocks)
    .filter((b) => b.kind === 'paragraph')
    .map((b) => b.html);
  assert.ok(paragraphs.some((html) => html.includes('Thread continuation should export.')));
  assert.ok(paragraphs.some((html) => html.includes('Quoted text should export.')));
  assert.ok(paragraphs.some((html) => html.includes('Second quoted video should export.')));
  assert.ok(!paragraphs.some((html) => html.includes('Unrelated reply should not export.')));
  assert.ok(!paragraphs.some((html) => html.includes('Nested unrelated text should not export.')));
  assert.ok(
    !paragraphs.some((html) => html.includes('Same-author recommendation must not export.'))
  );
});

check('full-thread mode is explicit for a clicked post and adds post boundaries', () => {
  const focused = Array.from(document.querySelectorAll('article[data-testid="tweet"]')).find(
    (tweet) => tweet.textContent.includes('mstr')
  );
  const single = engine.buildModelForPost(focused);
  assert.equal(single.thread, undefined);
  const fullThread = engine.buildModelForPost(focused, { includeThread: true });
  assert.equal(fullThread.thread.capturedPosts, 2);
  assert.deepEqual(fullThread.thread.sourcePostIds, ['1790000000000000000', '1790000000000000001']);
  assert.equal(model.thread.capturedPosts, 2);
  assert.equal(model.blocks.filter((block) => block.kind === 'thread-marker').length, 2);
});

check(
  'focused thread root is labelled as a thread while continuation controls stay post-only',
  () => {
    const column = document.querySelector('[data-testid="primaryColumn"]');
    const posts = Array.from(column.querySelectorAll(':scope > article[data-testid="tweet"]'));
    const focused = posts.find((tweet) => tweet.textContent.includes('mstr'));
    const continuation = posts.find((tweet) =>
      tweet.textContent.includes('Thread continuation should export.')
    );
    const focusedMode = engine.postControlCaptureMode(focused, column);
    assert.equal(focusedMode.isThread, true);
    assert.equal(focusedMode.includeThread, true);
    // The default click creates the AI readable link on every control, thread or not.
    assert.equal(focusedMode.i18nKey, 'createAiLink');
    // Manual checklist T02: every focused post keeps a way to FORCE full-thread scope,
    // for both outputs, at the top of the drop-down - assert order, not just presence.
    assert.equal(focusedMode.menuItems[0].key, 'share-thread');
    assert.equal(focusedMode.menuItems[1].key, 'library-thread');
    // The three per-surface capture items collapsed into one that runs all of them.
    const focusedKeys = focusedMode.menuItems.filter((item) => !item.divider).map((i) => i.key);
    assert.ok(!focusedKeys.some((key) => /^reply-probe-/.test(key)), 'no per-surface menu items');
    const probe = focusedMode.menuItems.find((item) => item.key === 'reply-probe');
    assert.equal(probe.i18nKey, 'captureReplies');
    const archive = focusedMode.menuItems.find((item) => item.key === 'reply-archive-download');
    assert.equal(archive.i18nKey, 'downloadReplyArchive');
    // Capture and download stay adjacent and last: they are one workflow.
    assert.deepEqual(focusedKeys.slice(-2), ['reply-probe', 'reply-archive-download']);
    const continuationMode = engine.postControlCaptureMode(continuation, column);
    assert.equal(continuationMode.isThread, false);
    assert.equal(continuationMode.includeThread, false);
    assert.equal(continuationMode.i18nKey, 'createAiLink');
    assert.ok(!continuationMode.menuItems.some((item) => item.key === 'library-thread'));
    assert.ok(!continuationMode.menuItems.some((item) => item.key === 'share-thread'));
  }
);

check('reply probe collects unique timestamped search results and excludes ads/root post', () => {
  const probeDom = new JSDOM(
    `<!doctype html><html><body>
      <article data-testid="tweet">
        <div data-testid="tweetText">Root post</div>
        <a href="/root/status/2000000000000000000"><time datetime="2026-08-09T00:00:00Z">Aug 9</time></a>
        <button aria-label="1,013 Replies. Reply"></button>
      </article>
      <article data-testid="tweet">
        <div data-testid="tweetText">First reply</div>
        <a href="/first/status/2000000000000000001"><time datetime="2026-08-10T00:00:00Z">Aug 10</time></a>
      </article>
      <article data-testid="tweet">
        <div data-testid="tweetText">Duplicate virtualized reply</div>
        <a href="/first/status/2000000000000000001"><time datetime="2026-08-10T00:00:00Z">Aug 10</time></a>
      </article>
      <article data-testid="tweet">
        <div data-testid="tweetText">Promoted post without a timestamp</div>
        <a href="/advertiser/status/2999999999999999999/analytics">Ad analytics</a>
      </article>
    </body></html>`,
    { url: 'https://x.com/search?q=conversation_id%3A2000000000000000000&f=live' }
  );
  const priorWindow = global.window;
  global.window = probeDom.window;
  global.document = probeDom.window.document;
  global.Node = probeDom.window.Node;
  global.location = probeDom.window.location;
  global.localStorage = probeDom.window.localStorage;
  try {
    const records = new Map();
    const added = engine.captureVisibleReplyProbeTweets(records, '2000000000000000000');
    assert.equal(added, 1);
    assert.deepEqual(Array.from(records.keys()), ['2000000000000000001']);
    assert.equal(records.get('2000000000000000001').handle, 'first');
    assert.equal(records.get('2000000000000000001').text, 'First reply');
    assert.equal(
      engine.displayedReplyCount(document.querySelector('article[data-testid="tweet"]')),
      1013
    );
    assert.equal(
      engine.replyProbeSearchUrl('2000000000000000000'),
      'https://x.com/search?q=conversation_id%3A2000000000000000000&src=typed_query&f=live'
    );
    assert.equal(
      engine.replyProbeSearchUrl('2000000000000000000', 'top'),
      'https://x.com/search?q=conversation_id%3A2000000000000000000&src=typed_query'
    );
  } finally {
    global.window = priorWindow;
    global.document = priorWindow.document;
    global.Node = priorWindow.Node;
    global.location = priorWindow.location;
    global.localStorage = priorWindow.localStorage;
  }
});

check('Relevant reply probe stops before X recommendation sections', () => {
  const relevantDom = new JSDOM(
    `<!doctype html><html><body><div data-testid="primaryColumn">
      <article data-testid="tweet"><div data-testid="tweetText">Root</div><a href="/root/status/2000000000000000000"><time>Aug 9</time></a></article>
      <article data-testid="tweet"><div data-testid="tweetText">Conversation reply</div><a href="/reply/status/2000000000000000001"><time>Aug 9</time></a></article>
      <div><h2 role="heading">Discover more</h2></div>
      <article data-testid="tweet"><div data-testid="tweetText">Unrelated recommendation</div><a href="/other/status/2999999999999999999"><time>Aug 9</time></a></article>
    </div></body></html>`,
    { url: 'https://x.com/root/status/2000000000000000000' }
  );
  const priorWindow = global.window;
  global.window = relevantDom.window;
  global.document = relevantDom.window.document;
  global.Node = relevantDom.window.Node;
  global.location = relevantDom.window.location;
  try {
    const records = new Map();
    engine.captureVisibleReplyProbeTweets(records, '2000000000000000000', {
      surface: 'relevant',
      column: document.querySelector('[data-testid="primaryColumn"]'),
    });
    assert.deepEqual(Array.from(records.keys()), ['2000000000000000001']);
    assert.equal(engine.replyProbeConversationBoundaryVisible(), true);
  } finally {
    global.window = priorWindow;
    global.document = priorWindow.document;
    global.Node = priorWindow.Node;
    global.location = priorWindow.location;
  }
});

check('reply probe inventories SearchTimeline ids and reports only confirmed DOM gaps', () => {
  const rootStatusId = '2000000000000000000';
  const timelineBody = JSON.stringify({
    data: {
      search_by_raw_query: {
        search_timeline: {
          timeline: {
            instructions: [
              {
                entries: [
                  {
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '2000000000000000001',
                            core: {
                              user_results: { result: { legacy: { screen_name: 'captured' } } },
                            },
                            legacy: {
                              conversation_id_str: rootStatusId,
                              full_text: 'Already captured from the DOM',
                            },
                          },
                        },
                      },
                    },
                  },
                  {
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'TweetWithVisibilityResults',
                            tweet: {
                              __typename: 'Tweet',
                              rest_id: '2000000000000000002',
                              core: {
                                user_results: {
                                  result: { legacy: { screen_name: 'network_only' } },
                                },
                              },
                              legacy: {
                                conversation_id_str: rootStatusId,
                                full_text: 'Delivered by X but missed by the DOM collector',
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                  {
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '2999999999999999999',
                            legacy: {
                              conversation_id_str: '2999999999999999999',
                              full_text: 'Promoted or unrelated result',
                            },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    },
  });
  const inventory = engine.searchTimelineReplyRecordsFromCapturedBody(timelineBody);
  assert.deepEqual(
    inventory.map((record) => record.id),
    ['2000000000000000001', '2000000000000000002', '2999999999999999999']
  );
  const domRecords = new Map([
    [
      '2000000000000000001',
      { id: '2000000000000000001', handle: 'captured', text: 'Complete DOM record' },
    ],
  ]);
  const report = engine.buildReplyGapReport({
    rootStatusId,
    expectedDisplayedReplies: 3,
    domRecords,
    networkRecords: inventory,
  });
  assert.equal(report.knownReplyIds, 2);
  assert.equal(report.knownGaps.length, 1);
  assert.equal(report.knownGaps[0].id, '2000000000000000002');
  assert.equal(report.knownGaps[0].handle, 'network_only');
  assert.match(report.knownGaps[0].url, /network_only\/status\/2000000000000000002$/);
  assert.equal(report.unidentifiedResidual, null);
  const csv = engine.replyGapReportCsv(report);
  assert.match(csv, /known-gap,2000000000000000002/);
  assert.match(csv, /Delivered by X but missed by the DOM collector/);
  assert.doesNotMatch(csv, /2999999999999999999/);
});

check('reply probe cumulatively preserves each surface without duplicating full text', () => {
  const storageDom = new JSDOM('<!doctype html><body></body>', { url: 'https://x.com/' });
  const priorLocalStorage = global.localStorage;
  global.localStorage = storageDom.window.localStorage;
  try {
    engine.writeReplyProbeResult({
      contractVersion: 2,
      rootStatusId: '2000000000000000000',
      surface: 'latest',
      expectedDisplayedReplies: 10,
      uniquePostsCaptured: 1,
      startedAt: '2026-08-17T00:00:00.000Z',
      finishedAt: '2026-08-17T00:01:00.000Z',
      elapsedMs: 60_000,
      stopReason: 'pagination-idle',
      sourceUrl: 'https://x.com/search?f=live',
      records: [
        {
          id: '2000000000000000001',
          handle: 'latest',
          url: 'https://x.com/latest/status/2000000000000000001',
          text: 'Full reply text must not be duplicated into history',
          provenance: 'dom-observed',
          discoveredSurface: 'latest',
        },
      ],
      networkRecords: [],
      gapReport: { knownReplyIds: 1, knownGaps: [] },
    });
    for (let index = 0; index < 6; index += 1) {
      engine.writeReplyProbeResult({
        contractVersion: 2,
        rootStatusId: '2000000000000000000',
        surface: 'top',
        expectedDisplayedReplies: 10,
        uniquePostsCaptured: index,
        startedAt: `2026-08-17T00:00:0${index}.000Z`,
        finishedAt: `2026-08-17T00:01:0${index}.000Z`,
        elapsedMs: 60_000,
        stopReason: 'timeout',
        sourceUrl: 'https://x.com/search',
        records: [
          {
            id: `200000000000000000${index}`,
            handle: 'tester',
            url: `https://x.com/tester/status/200000000000000000${index}`,
            text: 'Full reply text must not be duplicated into history',
            provenance: 'dom-observed',
            discoveredSurface: 'top',
          },
        ],
        networkRecords: [],
        gapReport: {
          knownReplyIds: index,
          knownGaps: [],
        },
      });
    }
    const history = engine.readReplyProbeHistory();
    assert.equal(history.length, 2);
    const latest = history.find((entry) => entry.surface === 'latest');
    const top = history.find((entry) => entry.surface === 'top');
    assert.deepEqual(
      latest.records.map((record) => record.id),
      ['2000000000000000001']
    );
    assert.equal(top.records.length, 6);
    assert.equal(top.runCount, 6);
    assert.equal(top.records[0].text, undefined);
    assert.equal(top.records[0].provenance, 'dom-observed');
  } finally {
    global.localStorage = priorLocalStorage;
  }
});

check('reply gap report unions complete ids across Latest, Top, and Relevant histories', () => {
  const rootStatusId = '2000000000000000000';
  const currentRecords = new Map([
    ['2000000000000000002', { id: '2000000000000000002', handle: 'overlap' }],
    ['2000000000000000003', { id: '2000000000000000003', handle: 'top_only' }],
  ]);
  const history = [
    {
      rootStatusId,
      surface: 'latest',
      records: [
        { id: '2000000000000000001', handle: 'latest_only' },
        { id: '2000000000000000002', handle: 'overlap' },
      ],
      networkRecords: [],
    },
    {
      rootStatusId,
      surface: 'relevant',
      records: [{ id: '2000000000000000001', handle: 'latest_only' }],
      networkRecords: [{ id: '2000000000000000004', handle: 'network_only' }],
    },
  ];
  const report = engine.buildReplyGapReport({
    rootStatusId,
    expectedDisplayedReplies: 5,
    domRecords: currentRecords,
    networkRecords: [],
    history,
    surface: 'top',
  });
  assert.equal(report.completeDomRecords, 3);
  assert.equal(report.knownReplyIds, 4);
  assert.deepEqual(report.surfaces, ['latest', 'relevant', 'top']);
  assert.deepEqual(
    report.knownGaps.map((record) => record.id),
    ['2000000000000000004']
  );
  assert.equal(report.unidentifiedResidual, null);
});

check('reply audit labels provenance and treats X reply count as reference only', () => {
  const rootStatusId = '2000000000000000000';
  const report = engine.buildReplyGapReport({
    rootStatusId,
    expectedDisplayedReplies: 1,
    surface: 'relevant',
    domRecords: new Map([
      [
        '2000000000000000001',
        {
          id: '2000000000000000001',
          handle: 'both',
          discoveredSurface: 'relevant',
        },
      ],
      [
        '2000000000000000002',
        {
          id: '2000000000000000002',
          handle: 'dom_only',
          discoveredSurface: 'relevant',
        },
      ],
    ]),
    networkRecords: [
      {
        id: '2000000000000000001',
        handle: 'both',
        conversationId: rootStatusId,
        discoveredSurface: 'relevant',
      },
      {
        id: '2000000000000000003',
        handle: 'network_only',
        conversationId: rootStatusId,
        discoveredSurface: 'relevant',
      },
    ],
  });
  assert.equal(report.publicReplyCountReference, 1);
  assert.equal(report.publicReplyCountComparable, false);
  assert.equal(report.unidentifiedResidual, null);
  assert.deepEqual(
    report.inventory.map(({ id, provenance }) => [id, provenance]),
    [
      ['2000000000000000001', 'network-confirmed+dom'],
      ['2000000000000000002', 'dom-only'],
      ['2000000000000000003', 'network-confirmed'],
    ]
  );
  const csv = engine.replyGapReportCsv(report);
  assert.match(csv, /x_public_reply_count_reference=1; not_completeness_denominator=true/);
  assert.match(csv, /best_effort=true; cannot_detect=deleted\+private\+never-delivered/);
  assert.match(csv, /captured,2000000000000000002[^\r\n]+dom-only/);
  assert.match(csv, /known-gap,2000000000000000003[^\r\n]+network-confirmed/);
  assert.doesNotMatch(csv, /unidentified_residual/);
});

check('stored reply audit rebuilds one cumulative report for explicit download', () => {
  const rootStatusId = '2000000000000000000';
  const result = engine.buildStoredReplyAudit(
    rootStatusId,
    12,
    [
      {
        id: '2000000000000000009',
        conversationId: rootStatusId,
        text: 'Network-only reply',
      },
    ],
    [
      {
        rootStatusId,
        surface: 'latest',
        records: [{ id: '2000000000000000001', discoveredSurface: 'latest' }],
        networkRecords: [],
      },
    ]
  );
  assert.equal(result.gapReport.publicReplyCountReference, 12);
  assert.equal(result.gapReport.domObservedUnion, 1);
  assert.equal(result.gapReport.knownConversationIds, 2);
  assert.deepEqual(
    result.gapReport.knownGaps.map((record) => record.id),
    ['2000000000000000009']
  );
});

check(
  'focused post with only one visible tweet still offers Save full thread as an escape hatch',
  () => {
    // Regression: on a real thread page, X's virtualization can render only the focused
    // post at button-render time (follow-ups scroll into view later). Auto-detection
    // then says isThread=false, but the user KNOWS it's a thread. The menu must still
    // expose "Save full thread" so the user can force the correct capture; runExport
    // with includeThread:true scrolls the whole column before building the model.
    const soloDom = new JSDOM(
      `<!doctype html><html><body><div data-testid="primaryColumn">
        <article data-testid="tweet" role="article">
          <div data-testid="User-Name"><a href="/solo"><span>Solo</span></a><a href="/solo"><span>@solo</span></a></div>
          <div data-testid="tweetText"><span>First post; the thread continuation hasn't loaded yet.</span></div>
          <a href="/solo/status/2000000000000000000"><time datetime="2026-07-09T01:00:00Z">1h</time></a>
          <button data-testid="caret" type="button">...</button>
        </article>
      </div></body></html>`,
      { url: 'https://x.com/solo/status/2000000000000000000' }
    );
    const priorWindow = global.window;
    global.window = soloDom.window;
    global.document = soloDom.window.document;
    global.Node = soloDom.window.Node;
    global.location = soloDom.window.location;
    global.localStorage = soloDom.window.localStorage;
    global.getComputedStyle = soloDom.window.getComputedStyle;
    try {
      const column = document.querySelector('[data-testid="primaryColumn"]');
      const focused = column.querySelector('article[data-testid="tweet"]');
      const mode = engine.postControlCaptureMode(focused, column);
      // Auto-detection correctly reports a single post at THIS instant...
      assert.equal(mode.isThread, false);
      // ...but the DEFAULT click still takes thread scope. X fills a status page's
      // conversation in after the root post, so a click in that window would otherwise
      // publish the root post alone - one link per post, exactly what the default
      // action exists to avoid.
      assert.equal(mode.includeThread, true);
      assert.equal(mode.label, 'Create AI link');
      assert.match(mode.title, /the rest of its thread/);
      // ...but the menu still exposes both escape hatches, at the top, so T02's
      // "the drop-down leads with the forced full-thread items" holds.
      assert.deepEqual(
        mode.menuItems.slice(0, 2).map((item) => item.key),
        ['share-thread', 'library-thread'],
        'focused post must always offer forced full-thread capture first'
      );
    } finally {
      // Restore the shared thread fixture for later checks.
      global.window = priorWindow;
      global.document = priorWindow.document;
      global.Node = priorWindow.Node;
      global.location = priorWindow.location;
      global.localStorage = priorWindow.localStorage;
      global.getComputedStyle = priorWindow.getComputedStyle;
    }
  }
);

check('home timeline gets visible per-post save controls without opening a post', () => {
  const homeDom = new JSDOM(
    `<!doctype html><html><body><div data-testid="primaryColumn">
      <article data-testid="tweet" role="article">
        <div data-testid="User-Name"><a href="/roundtable"><span>Roundtable</span></a><a href="/roundtable"><span>@roundtable</span></a></div>
        <div data-testid="tweetText"><span>Timeline post one.</span></div>
        <a href="/roundtable/status/101"><time datetime="2026-07-09T01:00:00Z">1h</time></a>
        <button data-testid="caret" type="button">...</button>
      </article>
      <article data-testid="tweet" role="article">
        <div data-testid="User-Name"><a href="/second"><span>Second</span></a><a href="/second"><span>@second</span></a></div>
        <div data-testid="tweetText"><span>Timeline post two.</span></div>
        <a href="/second/status/102"><time datetime="2026-07-09T02:00:00Z">2h</time></a>
        <button data-testid="caret" type="button">...</button>
      </article>
      <article data-testid="tweet" role="article">
        <div data-testid="User-Name"><a href="/writer"><span>Writer</span></a><a href="/writer"><span>@writer</span></a></div>
        <a href="/writer/status/103"><time datetime="2026-07-09T03:00:00Z">3h</time></a>
        <a href="/i/article/103"><span>Long article preview</span></a>
        <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/ArticleOnly?format=jpg&name=small" alt="Article cover"></div>
        <button data-testid="caret" type="button">...</button>
      </article>
    </div></body></html>`,
    { url: 'https://x.com/home' }
  );
  global.window = homeDom.window;
  global.document = homeDom.window.document;
  global.Node = homeDom.window.Node;
  global.location = homeDom.window.location;
  global.localStorage = homeDom.window.localStorage;
  global.getComputedStyle = homeDom.window.getComputedStyle;
  global.window.confirm = () => false;

  assert.equal(engine.detectPageType(), null);
  engine.ensureButton();
  assert.equal(document.querySelector('#sourcecapsule-btn'), null);
  const controls = Array.from(document.querySelectorAll('.sourcecapsule-post-ctl'));
  assert.equal(controls.length, 3);
  assert.ok(controls.every((control) => control.classList.contains('xa-ctl-inline')));
  assert.deepEqual(
    controls.map((control) => control.querySelector('.xa-ctl-trigger').textContent),
    ['Create AI link', 'Create AI link', 'Open post first']
  );
  const menus = Array.from(document.querySelectorAll('.xa-ctl-menu'));
  assert.equal(menus.length, 3);
  const menuLabels = Array.from(menus[0].querySelectorAll('.xa-ctl-item')).map((item) =>
    item.textContent.trim()
  );
  assert.ok(!menuLabels.includes('Save full thread'));
  assert.ok(!menuLabels.includes('Create AI link (full thread)'));
  assert.ok(menuLabels.includes('Save to library'));
  assert.ok(menuLabels.includes('Save with note / tags'));
  assert.equal(engine.exportTypeNeedsCaptureOptions('share'), false);
  assert.equal(engine.exportTypeNeedsCaptureOptions('library-note'), true);
  assert.equal(engine.exportTypeNeedsCaptureOptions('library-share'), true);
  const optionsButton = controls[0].querySelector('.xa-ctl-options');
  assert.equal(optionsButton.getAttribute('aria-haspopup'), 'menu');
  assert.equal(menus[0].getAttribute('role'), 'menu');
  assert.ok(
    Array.from(menus[0].querySelectorAll('.xa-ctl-item')).every(
      (item) => item.getAttribute('role') === 'menuitem'
    )
  );
  optionsButton.click();
  assert.equal(menus[0].hidden, false);
  assert.equal(optionsButton.getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement, menus[0].querySelector('.xa-ctl-item'));
  assert.match(menus[0].style.left, /px$/);
  assert.match(menus[0].style.top, /px$/);
  menus[0].dispatchEvent(new homeDom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(menus[0].hidden, true);
  assert.equal(optionsButton.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement, optionsButton);
  const riskyTweet = document.querySelectorAll('article[data-testid="tweet"]')[2];
  assert.match(engine.timelineArticlePreviewReason(riskyTweet), /Article preview/);
  controls[2].querySelector('.xa-ctl-trigger').click();
  const toast = document.getElementById('sourcecapsule-toast');
  assert.match(toast.textContent, /Open the post first/);
  assert.equal(toast.getAttribute('role'), 'status');
  assert.equal(toast.getAttribute('aria-live'), 'polite');
});

check('buildModelForPost uses the focused post permalink as sourceUrl', () => {
  assert.equal(model.sourceUrl, STATUS_URL);
  assert.equal(model.publishedAt, '2026-06-25T12:00:00.000Z');
});

check('buildModelForPost keeps its own permalink when it quotes the focused post', () => {
  const column = document.querySelector('[data-testid="primaryColumn"]');
  const reply = document.createElement('article');
  reply.setAttribute('data-testid', 'tweet');
  reply.setAttribute('role', 'article');
  reply.innerHTML = `
    <div data-testid="User-Name"><a href="/replier"><span>Replier</span></a><a href="/replier"><span>@replier</span></a></div>
    <div data-testid="tweetText" lang="en"><span>My reply quoting the focused post.</span></div>
    <div role="link" tabindex="0">
      <div data-testid="User-Name"><a href="/Vegahao"><span>Vega Hao</span></a><a href="/Vegahao"><span>@Vegahao</span></a></div>
      <div data-testid="tweetText" lang="en"><span>Quoted focused text.</span></div>
      <a href="/Vegahao/status/1790000000000000000"><time datetime="2026-06-25T12:00:00Z">Jun 25</time></a>
    </div>
    <a href="/replier/status/1790000000000009999"><time datetime="2026-06-26T08:00:00Z">Jun 26</time></a>`;
  column.appendChild(reply);
  try {
    const replyModel = engine.buildModelForPost(reply);
    assert.equal(replyModel.sourceUrl, 'https://x.com/replier/status/1790000000000009999');
    assert.equal(replyModel.publishedAt, '2026-06-26T08:00:00.000Z');
  } finally {
    reply.remove();
  }
});

check('buildModelForPost also captures the image', () => {
  const images = allBlocks(model.blocks).filter((b) => b.kind === 'image');
  const videos = allBlocks(model.blocks).filter((b) => b.kind === 'video');
  const img = images[0];
  assert.ok(img, 'expected an image block');
  assert.ok(img.url.includes('name=orig'), `image not upgraded: ${img.url}`);
  assert.equal(
    images.length,
    7,
    'expected all focused + thread + quote images, with nested bleed excluded'
  );
  assert.equal(videos.length, 2, 'expected all quote video fallbacks to be captured');
  assert.ok(!images.some((image) => image.url.includes('NestedBad')));
  assert.ok(!images.some((image) => image.url.includes('RecommendedBad')));
});

check('assembleHtml puts the tweet text in the <article> body', () => {
  // Inline the would-be data URIs trivially so assembly has something to render.
  model.blocks.filter((b) => b.kind === 'image').forEach((b) => (b.dataUri = 'data:,'));
  if (model.author) model.author.avatarDataUri = 'data:,';
  const html = engine.assembleHtml(model);
  const bodyMatch = html.match(/<article class="xa-body">([\s\S]*?)<\/article>/);
  assert.ok(bodyMatch, 'no body found');
  assert.ok(
    bodyMatch[1].includes('来美股主要做三个股票'),
    'TWEET TEXT MISSING FROM BODY — this is the reported bug'
  );
});

const ARTICLE_STATUS_URL = 'https://x.com/Vegahao/status/2069733529785905289';
const ARTICLE_PAGE = `<!doctype html><html><body>
  <div data-testid="primaryColumn">
    <article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/Vegahao"><span>Vega Hao</span></a><a href="/Vegahao"><span>@Vegahao</span></a></div>
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title"><span>我扒了川沐 1828 条推文：他为什么死盯海力士、MRVL 和 NOK？</span></div>
        <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/ArticleHero?format=jpg&name=small" alt="Article hero"></div>
        <div data-testid="longformRichTextComponent">
          <div data-block="true">
            <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/StandaloneArticleImage?format=jpg&name=small" alt="Standalone article chart"></div>
          </div>
          <div data-block="true" lang="en">
            <div data-testid="User-Name"><a href="/xiaomustock"><span>Trumoo</span></a><a href="/xiaomustock"><span>@xiaomustock</span></a></div>
            <a href="/xiaomustock/status/1944620438728101976"><time datetime="2025-07-14T12:00:00Z">Jul 14, 2025</time></a>
            <span>Inline quote text must stay in a quote.</span>
            <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/OuterQuoteImage?format=jpg&name=small" alt="Outer quote image"></div>
            <a href="/xiaomustock/status/1944620438728101976/photo/2">
              <img src="https://pbs.twimg.com/media/OuterLooseImage?format=jpg&name=small" alt="Outer loose image">
            </a>
            <div role="link" tabindex="0">
              <div data-testid="User-Name"><a href="/nested"><span>Nested Quote</span></a><a href="/nested"><span>@nested</span></a></div>
              <div data-testid="tweetText" lang="en"><span>Nested quote text must stay nested.</span></div>
              <a href="/nested/status/6666666666666666666"><time datetime="2025-07-14T12:01:00Z">Jul 14</time></a>
            </div>
            <span>Show more</span>
            <a href="/xiaomustock/status/1944620438728101976/photo/1"></a>
            <div role="group" aria-label="36 replies, 51 reposts, 235 likes, 717K views">
              <span>36</span><span>51</span><span>235</span><a href="/xiaomustock/status/1944620438728101976/analytics">717K</a>
            </div>
          </div>
          <div data-block="true"><span data-text="true">很多人看川沐，只记住了三个字：</span></div>
          <div data-block="true"><span data-text="true">海力士。</span></div>
          <div data-block="true"><span data-text="true">第一章：Codex 桌面端到底是什么</span></div>
          <div data-block="true"><span data-text="true">一、川沐的主线是怎么迁移的？</span></div>
          <div data-block="true"><span data-text="true">在输入框里写一个具体的需求:</span></div>
          <blockquote data-block="true" style="border-left: 4px solid rgb(239, 243, 244)">
            <span data-text="true">帮我做一个个人介绍页面。要求:
- 顶部有一个大标题
- 下面有一段自我介绍
- 做成一个单独的 HTML 文件</span>
          </blockquote>
          <div data-block="true"><span data-text="true">7.1 Pairing connection</span></div>
          <div data-block="true" data-list="ordered"><strong>Open Codex desktop</strong></div>
          <div data-block="true" data-list="ordered"><span>Find <em>Set up Codex mobile</em></span></div>
          <div data-block="true" data-list="ordered"><a href="https://example.com">Scan the QR code</a></div>
          <div data-block="true"><span>Use <strong>bold</strong> and <em>italic</em> safely.</span></div>
          <div data-block="true"><span data-text="true">———</span></div>
          <div data-block="true"><div role="separator" style="border-top: 1px solid rgb(239, 243, 244);"></div></div>
          <div data-block="true"><span data-text="true">第三章： 调速度、管额度</span></div>
          <div data-block="true"><strong>&#x600e;&#x4e48;&#x9009;</strong></div>
          <div data-block="true"><span data-text="true">## 基础行为</span></div>
          <div data-block="true"><span data-text="true">- Default to Chinese replies
- Keep answers concise
- Confirm irreversible operations first</span></div>
          <div data-block="true"><span data-text="true">model = "gpt-5.5"</span></div>
        </div>
        <div role="link" tabindex="0">
          <div data-testid="User-Name"><a href="/xiaomustock"><span>川沐｜Trumoo</span></a><a href="/xiaomustock"><span>@xiaomustock</span></a></div>
          <div data-testid="tweetText" lang="zh"><span>来美股主要做三个股票 mstr，sbet，crcl.</span></div>
          <a href="/xiaomustock/status/2016007035872280963"><time datetime="2026-01-27T12:00:00Z">Jan 27</time></a>
        </div>
      </div>
      <a href="/Vegahao/status/2069733529785905289"><time datetime="2026-06-25T12:00:00Z">Jun 25</time></a>
    </article>
  </div>
</body></html>`;

const articleDom = new JSDOM(ARTICLE_PAGE, { url: ARTICLE_STATUS_URL });
global.window = articleDom.window;
global.document = articleDom.window.document;
global.Node = articleDom.window.Node;
global.location = articleDom.window.location;

check('detectPageType() treats status pages with an Article reader as articles', () => {
  assert.equal(engine.detectPageType(), 'article');
});

const articleModel = engine.buildModelForArticle();

check('buildModelForArticle captures longform article text as body paragraphs', () => {
  assert.equal(articleModel.type, 'article');
  assert.equal(articleModel.publishedAt, '2026-06-25T12:00:00.000Z');
  assert.ok(articleModel.heading.includes('我扒了川沐 1828 条推文'));
  const paragraphs = articleModel.blocks.filter((b) => b.kind === 'paragraph').map((b) => b.html);
  assert.ok(paragraphs.some((html) => html.includes('很多人看川沐')));
  assert.ok(paragraphs.some((html) => html.includes('海力士')));
  assert.ok(!paragraphs[0].includes('来美股主要做三个股票'), 'embedded tweet became article body');
  assert.ok(
    !paragraphs.some((html) => html.includes('Inline quote text must stay in a quote')),
    'tweet-like article block became article body'
  );
  assert.ok(
    !paragraphs.some((html) => html.includes('Standalone article chart')),
    'media-only article block became text'
  );
});

check('buildModelForArticle preserves rich article headings, lists, and inline formatting', () => {
  const heading = articleModel.blocks.find(
    (b) => b.kind === 'heading' && b.text === '7.1 Pairing connection'
  );
  assert.ok(heading, 'numeric section heading was not preserved');
  assert.equal(heading.level, 3);
  const list = articleModel.blocks.find((b) => b.kind === 'list' && b.ordered);
  assert.ok(list, 'ordered list was not preserved');
  assert.deepEqual(list.items, [
    '<strong>Open Codex desktop</strong>',
    'Find <em>Set up Codex mobile</em>',
    '<a href="https://example.com/">Scan the QR code</a>',
  ]);
  const richParagraph = articleModel.blocks.find(
    (b) => b.kind === 'paragraph' && b.html.includes('<strong>bold</strong>')
  );
  assert.ok(richParagraph, 'inline bold was not preserved');
  assert.ok(richParagraph.html.includes('<em>italic</em>'), 'inline italic was not preserved');
  assert.ok(
    articleModel.blocks.filter((b) => b.kind === 'divider').length >= 2,
    'text and visual dividers were not preserved'
  );
  assert.ok(
    articleModel.blocks.some((b) => b.kind === 'heading' && b.text === '第三章： 调速度、管额度'),
    'Chinese chapter heading was not preserved'
  );
  assert.ok(
    articleModel.blocks.some(
      (b) => b.kind === 'heading' && b.text === '第一章：Codex 桌面端到底是什么'
    ),
    'Chinese first-chapter heading was not preserved'
  );
  assert.ok(
    articleModel.blocks.some(
      (b) => b.kind === 'heading' && b.text === '一、川沐的主线是怎么迁移的？'
    ),
    'Chinese enumerated heading was not preserved'
  );
  assert.ok(
    articleModel.blocks.some(
      (b) => b.kind === 'heading' && b.text === '在输入框里写一个具体的需求:'
    ),
    'short Chinese colon heading was not preserved'
  );
  assert.ok(
    articleModel.blocks.some((b) => b.kind === 'heading' && b.text === '\u600e\u4e48\u9009'),
    'short Chinese question heading was not preserved'
  );
  assert.ok(
    articleModel.blocks.some((b) => b.kind === 'heading' && b.text === '基础行为'),
    'markdown-style heading was not preserved'
  );
  const blockquote = articleModel.blocks.find((b) => b.kind === 'blockquote');
  assert.ok(blockquote, 'blockquote/callout was not preserved');
  assert.ok(
    blockquote.blocks.some(
      (b) => b.kind === 'paragraph' && b.html.includes('帮我做一个个人介绍页面')
    )
  );
  assert.ok(
    blockquote.blocks.some((b) => b.kind === 'list' && b.items.includes('顶部有一个大标题')),
    'blockquote list was not preserved'
  );
  const unordered = articleModel.blocks.find(
    (b) => b.kind === 'list' && !b.ordered && b.items.includes('Keep answers concise')
  );
  assert.ok(unordered, 'dash list was not preserved');
  assert.ok(
    articleModel.blocks.some((b) => b.kind === 'code' && b.text === 'model = "gpt-5.5"'),
    'config-like code line was not preserved'
  );
});

check('buildModelForArticle captures article media and embedded quote separately', () => {
  const images = articleModel.blocks.filter((b) => b.kind === 'image');
  const quotes = articleModel.blocks.filter((b) => b.kind === 'quote');
  assert.equal(images.length, 2);
  assert.ok(images.some((image) => image.url.includes('StandaloneArticleImage')));
  assert.equal(quotes.length, 2);
  assert.ok(
    quotes.some((quote) =>
      quote.blocks.some((b) => b.kind === 'paragraph' && b.html.includes('mstr'))
    )
  );
  const inlineQuote = quotes.find((quote) =>
    quote.blocks.some((b) => b.kind === 'paragraph' && b.html.includes('Inline quote text'))
  );
  assert.ok(inlineQuote, 'tweet-like article block was not exported as a quote');
  const inlineQuoteText = inlineQuote.blocks
    .filter((b) => b.kind === 'paragraph')
    .map((b) => b.html)
    .join(' ');
  assert.ok(!inlineQuoteText.includes('Show more'));
  assert.ok(!inlineQuoteText.includes('717K'));
  assert.ok(!inlineQuoteText.includes('Jul 14'));
  assert.ok(
    inlineQuote.blocks.some((b) => b.kind === 'image' && b.url.includes('OuterQuoteImage'))
  );
  assert.ok(
    inlineQuote.blocks.some((b) => b.kind === 'image' && b.url.includes('OuterLooseImage'))
  );
  const nestedQuote = inlineQuote.blocks.find((b) => b.kind === 'quote');
  assert.ok(nestedQuote, 'nested quote inside the outer quote was lost');
  assert.ok(
    nestedQuote.blocks.some(
      (b) => b.kind === 'paragraph' && b.html.includes('Nested quote text must stay nested')
    )
  );
});

// Regression: the article author must be the post author (from the canonical page
// URL), NOT an embedded/quoted tweet's author. X renders the author header outside
// the read-view body, so the first in-body User-Name belongs to a quote (@xiaomustock
// here) - taking that one misattributed the whole archive. The URL handle (@Vegahao)
// is authoritative.
check('buildModelForArticle attributes the article to the post author, not a quote', () => {
  // Handle comes from the canonical URL, so it is exact and authoritative.
  assert.equal(articleModel.author.handle, '@Vegahao');
  assert.notEqual(articleModel.author.handle, '@xiaomustock');
  // Display name comes from the matching DOM block (jsdom lacks innerText newlines,
  // so assert containment, not equality). It must be the author, not the quote.
  assert.ok(articleModel.author.name.includes('Vega Hao'), 'author display name lost');
  assert.ok(!articleModel.author.name.includes('Trumoo'), 'pulled a quote author as the name');
});

check('article-body image harvest survives virtualization without leaking quote media', () => {
  engine.resetMediaState();
  engine.harvestMediaNow();
  articleDom.window.document.querySelector('img[src*="StandaloneArticleImage"]').remove();
  const rebuilt = engine.buildModelForArticle();
  const bodyImages = rebuilt.blocks.filter((block) => block.kind === 'image');
  assert.ok(
    bodyImages.some((image) => image.url.includes('StandaloneArticleImage')),
    'harvested Article image was lost after X removed its DOM node'
  );
  assert.ok(
    !bodyImages.some((image) => image.url.includes('OuterQuoteImage')),
    'quoted-post media leaked into the Article body harvest'
  );
});

// Regression for #41. X no longer wraps an Article in `twitterArticleReadView`: the
// reader root is `twitterArticleRichTextView`, and the title and cover sit beside it in
// the article tweet. X can also mount that tweet before the reader, which put a per-post
// control on it; clicking that exported a "thread" of the article's images plus the
// author's own replies, with no article text at all.
const CURRENT_ARTICLE_URL = 'https://x.com/writer/status/2070000000000000001';
const currentArticleDom = new JSDOM(
  `<!doctype html><html><body><div data-testid="primaryColumn">
    <article data-testid="tweet" role="article" id="article-tweet">
      <div data-testid="User-Name"><a href="/writer"><span>Writer</span></a><a href="/writer"><span>@writer</span></a></div>
      <a href="/writer/status/2070000000000000001"><time datetime="2026-10-01T12:00:00Z">Oct 1</time></a>
      <button data-testid="caret" type="button">...</button>
      <div data-testid="twitter-article-title"><span>The Sunk Cost Cage</span></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/SunkCostCover?format=jpg&name=small" alt="Cover"></div>
      <div data-testid="twitterArticleRichTextView">
        <div data-testid="longformRichTextComponent">
          <div data-block="true"><h1><span data-text="true">Intro to Crypto</span></h1></div>
          <div data-block="true"><span data-text="true">The body paragraph must reach the capsule.</span></div>
          <div data-block="true"><div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/SunkCostChart?format=jpg&name=small" alt="Chart"></div></div>
        </div>
      </div>
    </article>
    <article data-testid="tweet" role="article" id="self-reply">
      <div data-testid="User-Name"><a href="/writer"><span>Writer</span></a><a href="/writer"><span>@writer</span></a></div>
      <div data-testid="tweetText"><span>Self reply must not join the article.</span></div>
      <a href="/writer/status/2070000000000000002"><time datetime="2026-10-01T12:05:00Z">Oct 1</time></a>
      <button data-testid="caret" type="button">...</button>
    </article>
  </div></body></html>`,
  { url: CURRENT_ARTICLE_URL }
);
global.window = currentArticleDom.window;
global.document = currentArticleDom.window.document;
global.Node = currentArticleDom.window.Node;
global.location = currentArticleDom.window.location;
global.localStorage = currentArticleDom.window.localStorage;
global.getComputedStyle = currentArticleDom.window.getComputedStyle;
global.window.confirm = () => false;
const currentArticleTweet = document.getElementById('article-tweet');
const currentSelfReply = document.getElementById('self-reply');

check('an article tweet that mounted before its reader gets the article control', () => {
  const reader = document.querySelector('[data-testid="twitterArticleRichTextView"]');
  reader.remove();
  assert.equal(engine.detectPageType(), 'post');
  engine.ensureButton();
  assert.ok(currentArticleTweet.querySelector('.sourcecapsule-post-ctl'), 'race setup failed');
  currentArticleTweet.appendChild(reader);
  assert.equal(engine.detectPageType(), 'article');
  engine.ensureButton();
  const controls = currentArticleTweet.querySelectorAll('.sourcecapsule-post-ctl');
  assert.equal(controls.length, 1);
  assert.equal(controls[0].getAttribute('data-sourcecapsule-menu-mode'), 'article');
});

check('an export aimed at the focused article tweet runs as the article', () => {
  assert.deepEqual(engine.resolveExportTarget(currentArticleTweet, true), {
    type: 'article',
    targetTweetEl: null,
    includeThread: false,
  });
  const reply = engine.resolveExportTarget(currentSelfReply, true);
  assert.equal(reply.type, 'post');
  assert.equal(reply.targetTweetEl, currentSelfReply);
});

check('buildModelForArticle reads the title and cover beside the reader root', () => {
  const model = engine.buildModelForArticle();
  assert.equal(model.heading, 'The Sunk Cost Cage');
  const images = model.blocks.filter((b) => b.kind === 'image');
  assert.ok(
    images[0] && images[0].url.includes('SunkCostCover'),
    'cover image missing or not first'
  );
  assert.ok(images.some((image) => image.url.includes('SunkCostChart')));
  const text = JSON.stringify(model.blocks);
  assert.ok(text.includes('The body paragraph must reach the capsule.'));
  assert.ok(!text.includes('Self reply must not join the article.'));
});

// ---------------------------------------------------------------------------
// Media harvest survives virtualization (the v0.2.5 fix). X recycles off-screen
// media out of the DOM, so we snapshot it during the scroll. Simulate that here:
// harvest while the image is present, remove the node, then assert extraction
// still places the image in the model.
// ---------------------------------------------------------------------------
const HARVEST_URL = 'https://x.com/lazyuser/status/3070000000000000000';
const HARVEST_PAGE = `<!doctype html><html><body>
  <div data-testid="primaryColumn">
    <article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/lazyuser"><span>Lazy User</span></a><a href="/lazyuser"><span>@lazyuser</span></a></div>
      <div data-testid="tweetText" lang="en"><span>A tweet whose image lazy-loads.</span></div>
      <div data-testid="tweetPhoto"><img id="lazyimg" src="https://pbs.twimg.com/media/LazyChart?format=jpg&name=small" alt="chart"></div>
      <img id="looseimg" src="https://pbs.twimg.com/media/LooseInfographic?format=jpg&name=small" alt="article infographic">
      <a href="/lazyuser/status/3070000000000000000"><time datetime="2026-06-26T00:00:00Z">Jun 26</time></a>
    </article>
  </div>
</body></html>`;

const hdom = new JSDOM(HARVEST_PAGE, { url: HARVEST_URL });
global.window = hdom.window;
global.document = hdom.window.document;
global.Node = hdom.window.Node;
global.location = hdom.window.location;

const flatImages = (m) =>
  m.blocks
    .flatMap((b) => (b.kind === 'quote' ? [b, ...b.blocks] : [b]))
    .filter((b) => b.kind === 'image');

check('harvested media survives virtualization (node removed after harvest)', () => {
  engine.resetMediaState();
  engine.harvestMediaNow(); // snapshot images while present
  hdom.window.document.getElementById('lazyimg').remove(); // X virtualizes them away
  hdom.window.document.getElementById('looseimg').remove();
  const m = engine.buildModelForPost();
  const urls = flatImages(m).map((b) => b.url);
  assert.ok(
    urls.some((u) => u.includes('LazyChart')),
    'harvested tweetPhoto image was lost after its DOM node was removed'
  );
  // A media image NOT inside a tweetPhoto is an article/body image, not the
  // tweet's own media — it must NOT be attributed to (stuffed into) the tweet.
  assert.ok(
    !urls.some((u) => u.includes('LooseInfographic')),
    'a non-tweetPhoto image was wrongly attributed to the tweet'
  );
});

check('control: without harvest, a removed image is genuinely absent', () => {
  engine.resetMediaState(); // clear the harvest
  const m = engine.buildModelForPost();
  assert.ok(
    !flatImages(m).some((b) => b.url.includes('LazyChart')),
    'image present without harvest — the previous test would be meaningless'
  );
});

// ---------------------------------------------------------------------------
// dedupeQuoteCards: X renders the same embedded tweet in multiple DOM spots, so
// the same quote is detected twice with its images split across the copies, and
// some quote images also leak into the article body. The model-level cleanup
// merges duplicate quote cards (by status id) and drops body images that are
// already shown inside a quote.
// ---------------------------------------------------------------------------
check('dedupeQuoteCards merges split quote cards and removes body dupes', () => {
  const blocks = [
    {
      kind: 'quote',
      sourceUrl: 'https://x.com/a/status/1',
      blocks: [{ kind: 'image', url: 'IMG_A' }],
    },
    { kind: 'paragraph', html: 'between' },
    {
      kind: 'quote',
      sourceUrl: 'https://x.com/a/status/1',
      blocks: [{ kind: 'image', url: 'IMG_B' }],
    },
    { kind: 'image', url: 'IMG_A' }, // body image that duplicates a quote image
    { kind: 'image', url: 'IMG_C' }, // genuine article-body image
  ];
  const out = engine.dedupeQuoteCards(blocks);
  const quotes = out.filter((b) => b.kind === 'quote');
  assert.equal(quotes.length, 1, 'duplicate quote cards should collapse to one');
  const qImgs = quotes[0].blocks
    .filter((b) => b.kind === 'image')
    .map((b) => b.url)
    .sort();
  assert.deepEqual(qImgs, ['IMG_A', 'IMG_B'], 'merged card keeps images from both copies');
  const bodyImgs = out.filter((b) => b.kind === 'image').map((b) => b.url);
  assert.deepEqual(bodyImgs, ['IMG_C'], 'body dup removed, genuine body image kept');
});

check('dedupeQuoteCards preserves the same tweet when embedded in separate sections', () => {
  const blocks = [
    {
      kind: 'quote',
      sourceUrl: 'https://x.com/a/status/1',
      blocks: [{ kind: 'paragraph', html: 'first intentional embed' }],
    },
    { kind: 'paragraph', html: 'section break 1' },
    { kind: 'paragraph', html: 'section break 2' },
    { kind: 'paragraph', html: 'section break 3' },
    { kind: 'paragraph', html: 'section break 4' },
    { kind: 'paragraph', html: 'section break 5' },
    { kind: 'paragraph', html: 'section break 6' },
    {
      kind: 'quote',
      sourceUrl: 'https://x.com/a/status/1',
      blocks: [{ kind: 'paragraph', html: 'second intentional embed' }],
    },
  ];
  const out = engine.dedupeQuoteCards(blocks);
  const quotes = out.filter((b) => b.kind === 'quote');
  assert.equal(quotes.length, 2, 'repeated embeds in separate sections should stay in place');
  assert.ok(quotes[0].blocks[0].html.includes('first intentional embed'));
  assert.ok(quotes[1].blocks[0].html.includes('second intentional embed'));
});

// ---------------------------------------------------------------------------
// mediaOwnerStatusId: an Article's main wrapper is an article[data-testid="tweet"]
// whose first status link is the FIRST embedded tweet's id. Article infographics
// must NOT be attributed to it (they belong in the body); only genuine embedded
// tweets (in simpleTweet) and the primary post get their images.
// ---------------------------------------------------------------------------
const OWNER_URL = 'https://x.com/vegahao/status/2069000000000000000';
const OWNER_PAGE = `<!doctype html><html><body>
  <div data-testid="primaryColumn">
    <article data-testid="tweet" role="article">
      <div data-testid="tweetPhoto"><img id="info" src="https://pbs.twimg.com/media/Infographic?format=jpg&name=small"></div>
      <section data-block="true"><div data-testid="simpleTweet"><article data-testid="tweet" role="article">
        <div data-testid="tweetPhoto"><img id="emb" src="https://pbs.twimg.com/media/EmbChart?format=jpg&name=small"></div>
        <a href="/x/status/1944000000000000000"><time datetime="2025-07-14T00:00:00Z">Jul 14</time></a>
      </article></div></section>
    </article>
  </div>
</body></html>`;
const odom = new JSDOM(OWNER_PAGE, { url: OWNER_URL });
global.window = odom.window;
global.document = odom.window.document;
global.Node = odom.window.Node;
global.location = odom.window.location;

check('mediaOwnerStatusId: article-wrapper image is not attributed; embedded image is', () => {
  const info = odom.window.document.getElementById('info');
  const emb = odom.window.document.getElementById('emb');
  assert.equal(
    engine.mediaOwnerStatusId(info),
    '',
    'article infographic must not be tagged to a tweet'
  );
  assert.equal(
    engine.mediaOwnerStatusId(emb),
    '1944000000000000000',
    'embedded-tweet image must be tagged to its own tweet'
  );
});

// ---------------------------------------------------------------------------
// Syndication transforms: each embedded tweet is fetched by id from X's public
// endpoint, giving authoritative text + media (no DOM guessing). These tests
// cover the pure transform from a syndication payload to a quote model block.
// ---------------------------------------------------------------------------
const SAMPLE_SYNDICATION = {
  __typename: 'Tweet',
  id_str: '2059281082315342211',
  created_at: '2026-06-25T06:00:00.000Z',
  text: '左脚存储右脚光 https://t.co/pic see https://t.co/link',
  user: {
    name: '川沐｜Trumoo',
    screen_name: 'xiaomustock',
    profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/x_normal.jpg',
  },
  entities: {
    media: [{ url: 'https://t.co/pic' }],
    urls: [
      {
        url: 'https://t.co/link',
        expanded_url: 'https://example.com/page',
        display_url: 'example.com/page',
      },
    ],
  },
  mediaDetails: [
    {
      type: 'photo',
      media_url_https: 'https://pbs.twimg.com/media/Chart?format=jpg&name=small',
      ext_alt_text: 'chart',
    },
    {
      type: 'video',
      media_url_https: 'https://pbs.twimg.com/media/Poster.jpg',
      original_info: { width: 1168, height: 720 },
      video_info: {
        duration_millis: 884791.667,
        variants: [
          { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/x.m3u8' },
          {
            content_type: 'video/mp4',
            bitrate: 2176000,
            url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/1168x720/hi.mp4',
          },
          {
            content_type: 'video/mp4',
            bitrate: 832000,
            url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/438x270/lo.mp4',
          },
        ],
      },
    },
  ],
  quoted_tweet: {
    __typename: 'Tweet',
    id_str: '999',
    created_at: '2026-06-25T06:05:00.000Z',
    text: 'nested quote text',
    user: {
      name: 'Nested',
      screen_name: 'nested',
      profile_image_url_https: 'https://pbs.twimg.com/profile_images/2/y_normal.jpg',
    },
    entities: {},
    mediaDetails: [],
  },
};

check('syndicationToQuoteBlock builds an authoritative quote (text, media, nested)', () => {
  const q = engine.syndicationToQuoteBlock(SAMPLE_SYNDICATION);
  assert.equal(q.kind, 'quote');
  assert.equal(q.author.name, '川沐｜Trumoo');
  assert.equal(q.author.handle, '@xiaomustock');
  assert.ok(q.author.avatarUrl.includes('_400x400'), 'avatar upgraded');
  assert.equal(q.sourceUrl, 'https://x.com/xiaomustock/status/2059281082315342211');
  assert.equal(q.publishedAt, '2026-06-25T06:00:00.000Z');

  const para = q.blocks.find((b) => b.kind === 'paragraph');
  assert.ok(para.html.includes('左脚存储右脚光'));
  assert.ok(!para.html.includes('t.co/pic'), 'media t.co link stripped');
  assert.ok(
    para.html.includes('<a href="https://example.com/page">example.com/page</a>'),
    'url linkified to expanded form'
  );

  const img = q.blocks.find((b) => b.kind === 'image');
  assert.ok(img.url.includes('Chart') && img.url.includes('name=orig'), `image: ${img && img.url}`);

  const card = q.blocks.find((b) => b.kind === 'link-card');
  assert.equal(card.url, 'https://example.com/page');
  assert.equal(card.shortUrl, 'https://t.co/link');
  assert.equal(card.domain, 'example.com');

  const vid = q.blocks.find((b) => b.kind === 'video');
  assert.equal(
    vid.mp4Url,
    'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/1168x720/hi.mp4',
    'picks highest-bitrate mp4 before falling back'
  );
  assert.equal(vid.width, 1168);
  assert.equal(vid.height, 720);
  assert.equal(vid.duration, 884.791667);
  assert.ok(vid.posterUrl.includes('Poster'));
  assert.equal(vid.videoCandidates[0].bitrate, 2176000);

  const nested = q.blocks.find((b) => b.kind === 'quote');
  assert.ok(nested, 'quoted_tweet becomes a nested quote');
  assert.equal(nested.author.handle, '@nested');
  assert.equal(nested.publishedAt, '2026-06-25T06:05:00.000Z');
  assert.ok(
    nested.blocks.some((b) => b.kind === 'paragraph' && b.html.includes('nested quote text'))
  );
});

check(
  'syndication quote upgrade preserves DOM-only polls and rich card metadata recursively',
  () => {
    const existing = {
      kind: 'quote',
      blocks: [
        { kind: 'paragraph', html: 'stale text' },
        {
          kind: 'link-card',
          url: 'https://t.co/link',
          title: 'Rich title from X card',
          imageUrl: 'https://pbs.twimg.com/card_img/preview.jpg',
        },
        { kind: 'poll', choices: [{ label: 'Yes' }, { label: 'No' }] },
        {
          kind: 'quote',
          sourceUrl: 'https://x.com/nested/status/999',
          blocks: [{ kind: 'poll', choices: [{ label: 'Nested choice' }] }],
        },
      ],
    };
    const fresh = engine.mergeQuoteAfterSyndication(
      existing,
      engine.syndicationToQuoteBlock(SAMPLE_SYNDICATION)
    );
    const card = fresh.blocks.find((block) => block.kind === 'link-card');
    assert.equal(card.url, 'https://example.com/page', 'expanded URL remains authoritative');
    assert.equal(card.title, 'Rich title from X card');
    assert.equal(card.imageUrl, 'https://pbs.twimg.com/card_img/preview.jpg');
    assert.ok(
      fresh.blocks.some((block) => block.kind === 'poll'),
      'outer poll preserved'
    );
    const nested = fresh.blocks.find((block) => block.kind === 'quote');
    assert.ok(
      nested.blocks.some((block) => block.kind === 'poll'),
      'nested poll preserved'
    );
  }
);

check('syndication tweet text is not double-escaped (X pre-encodes & < >)', () => {
  const q = engine.syndicationToQuoteBlock({
    __typename: 'Tweet',
    id_str: '42',
    created_at: '2026-06-25T06:00:00.000Z',
    // X syndication returns text with &, <, > already HTML-encoded.
    text: 'objectively &amp; fairly, 1 &lt; 2 &gt; 0',
    user: {
      name: 'News',
      screen_name: 'news',
      profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/x_normal.jpg',
    },
    entities: {},
    mediaDetails: [],
  });
  const para = q.blocks.find((b) => b.kind === 'paragraph');
  // & < > must be single-encoded (so they render as & < >), never double-encoded.
  assert.ok(para.html.includes('objectively &amp; fairly'), `got: ${para.html}`);
  assert.ok(para.html.includes('1 &lt; 2 &gt; 0'), `got: ${para.html}`);
  assert.ok(!para.html.includes('&amp;amp;'), 'must not double-encode &');
  assert.ok(!para.html.includes('&amp;lt;'), 'must not double-encode <');
});

check('syndicationToQuoteBlock marks long-form (note_tweet) posts as truncated', () => {
  const base = {
    __typename: 'Tweet',
    id_str: '7',
    created_at: '2026-06-25T06:00:00.000Z',
    text: 'preview text only',
    user: {
      name: 'A',
      screen_name: 'a',
      profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/x_normal.jpg',
    },
    entities: {},
    mediaDetails: [],
  };
  // A normal tweet is not truncated; a tweet carrying a note_tweet reference is.
  assert.equal(engine.syndicationToQuoteBlock(base).truncated, false);
  assert.equal(
    engine.syndicationToQuoteBlock({ ...base, note_tweet: { id: 'NoteTweetResults:1' } }).truncated,
    true
  );
});

check('syndicationToken is a non-empty token without zero-runs or dots', () => {
  const tok = engine.syndicationToken('1944620438728101976');
  assert.equal(typeof tok, 'string');
  assert.ok(tok.length > 0);
  assert.ok(!/[.]/.test(tok) && !/00/.test(tok), `token shape: ${tok}`);
});

async function checkAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ✗ ${name}\n    ${e.message}`);
  }
}

check('mediaKeyFromUrl canonicalizes DOM and syndication URL shapes to one key', () => {
  const domShape = engine.mediaKeyFromUrl(
    'https://pbs.twimg.com/media/GxAbC123_x?format=jpg&name=small'
  );
  const synShape = engine.mediaKeyFromUrl('https://pbs.twimg.com/media/GxAbC123_x.jpg');
  assert.equal(domShape, 'media:GxAbC123_x');
  assert.equal(domShape, synShape);
  assert.equal(
    engine.mediaKeyFromUrl('https://pbs.twimg.com/ext_tw_video_thumb/123456/pu/img/x.jpg'),
    'video:123456'
  );
  assert.equal(engine.mediaKeyFromUrl('https://pbs.twimg.com/profile_images/1/a.jpg'), '');
});

// #100: real GIF URLs (from 2110683893837799707) carry an alphanumeric key, not digits.
check('a GIF poster and its MP4 share one media key', () => {
  const poster = engine.mediaKeyFromUrl(
    'https://pbs.twimg.com/tweet_video_thumb/HUqnzksX0AAofGB.jpg'
  );
  assert.equal(poster, 'gif:HUqnzksX0AAofGB');
  assert.equal(
    engine.mediaKeyFromUrl('https://video.twimg.com/tweet_video/HUqnzksX0AAofGB.mp4'),
    poster
  );
});

await checkAsync('a GIF that never mounted is recovered from syndication, once', async () => {
  const gif = {
    type: 'animated_gif',
    media_url_https: 'https://pbs.twimg.com/tweet_video_thumb/HUqnzksX0AAofGB.jpg',
    original_info: { width: 480, height: 270 },
    video_info: {
      variants: [
        {
          bitrate: 0,
          content_type: 'video/mp4',
          url: 'https://video.twimg.com/tweet_video/HUqnzksX0AAofGB.mp4',
        },
      ],
    },
  };
  const payload = {
    __typename: 'Tweet',
    id_str: '2110683893837799707',
    text: 'me when',
    user: { name: 'G', screen_name: 'g' },
    mediaDetails: [gif],
  };
  const post = (blocks) => ({
    type: 'post',
    sourceUrl: 'https://x.com/g/status/2110683893837799707',
    blocks: [{ kind: 'paragraph', html: 'me when' }, ...blocks],
  });
  const lost = post([]);
  await engine.enrichFocusedPostViaSyndication(
    lost,
    null,
    async () => payload,
    () => null
  );
  assert.equal(lost.blocks.filter((b) => b.kind === 'video').length, 1, 'the lost GIF is back');
  const mounted = post([
    {
      kind: 'video',
      posterUrl: 'https://pbs.twimg.com/tweet_video_thumb/HUqnzksX0AAofGB.jpg',
      mp4Url: 'https://video.twimg.com/tweet_video/HUqnzksX0AAofGB.mp4',
    },
  ]);
  await engine.enrichFocusedPostViaSyndication(
    mounted,
    null,
    async () => payload,
    () => null
  );
  assert.equal(mounted.blocks.filter((b) => b.kind === 'video').length, 1, 'no twin');
});

await checkAsync(
  'thread media enrichment recovers lazy-load losses into the right post, no dupes',
  async () => {
    const model = {
      type: 'post',
      blocks: [
        {
          kind: 'thread-marker',
          statusId: '111',
          sourceUrl: 'https://x.com/a/status/111',
          index: 1,
          total: 2,
        },
        { kind: 'paragraph', html: 'first post, its image was lost to lazy loading' },
        {
          kind: 'thread-marker',
          statusId: '222',
          sourceUrl: 'https://x.com/a/status/222',
          index: 2,
          total: 2,
        },
        { kind: 'paragraph', html: 'second post, image already captured from the DOM' },
        {
          kind: 'image',
          url: 'https://pbs.twimg.com/media/KEEP22?format=jpg&name=small',
          alt: '',
        },
      ],
      thread: { capturedPosts: 2, sourcePostIds: ['111', '222'], completeness: 'best-effort' },
    };
    const syndication = {
      111: {
        __typename: 'Tweet',
        text: 'first',
        mediaDetails: [
          { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/LOST11.jpg' },
        ],
      },
      222: {
        __typename: 'Tweet',
        text: 'second',
        // Same asset the DOM already captured, in syndication's URL shape: must NOT duplicate.
        mediaDetails: [
          { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/KEEP22.jpg' },
        ],
      },
    };
    await engine.enrichThreadViaSyndication(model, null, async (id) => {
      if (!syndication[id]) throw new Error('unexpected fetch ' + id);
      return syndication[id];
    });
    const images = model.blocks.filter((b) => b.kind === 'image');
    assert.equal(images.length, 2, 'one recovered + one kept, no duplicates');
    const marker2 = model.blocks.findIndex(
      (b) => b.kind === 'thread-marker' && b.statusId === '222'
    );
    const recovered = model.blocks.findIndex((b) => b.kind === 'image' && /LOST11/.test(b.url));
    assert.ok(recovered !== -1, 'missing image was recovered from syndication');
    assert.ok(recovered < marker2, 'recovered image belongs to post 1, before the post 2 marker');
    assert.equal(model.thread.mediaRecovered, 1);
  }
);

await checkAsync('thread media enrichment survives per-post syndication failures', async () => {
  const model = {
    type: 'post',
    blocks: [
      { kind: 'thread-marker', statusId: '111', sourceUrl: 'https://x.com/a/status/111' },
      { kind: 'paragraph', html: 'one' },
      { kind: 'thread-marker', statusId: '222', sourceUrl: 'https://x.com/a/status/222' },
      { kind: 'paragraph', html: 'two' },
    ],
    thread: { capturedPosts: 2, sourcePostIds: ['111', '222'], completeness: 'best-effort' },
  };
  await engine.enrichThreadViaSyndication(model, null, async (id) => {
    if (id === '111') throw new Error('syndication: HTTP 404');
    return {
      __typename: 'Tweet',
      text: 'two',
      mediaDetails: [
        {
          type: 'video',
          media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/999/pu/img/p.jpg',
          video_info: {
            duration_millis: 5000,
            variants: [
              { content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/v.mp4' },
            ],
          },
        },
      ],
    };
  });
  const videos = model.blocks.filter((b) => b.kind === 'video');
  assert.equal(videos.length, 1, 'post 2 video recovered despite post 1 failure');
  assert.equal(videos[0].mp4Url, 'https://video.twimg.com/v.mp4');
  assert.equal(model.thread.mediaRecovered, 1);
});

check('extractLinkCard captures the card URL + title, skips cards inside quotes', () => {
  const d = dom.window.document;
  const make = (href) => {
    const wrap = d.createElement('div');
    wrap.innerHTML = `<div data-testid="card.wrapper"><a href="${href}"><span>explain-diff skill</span><span>From gist.github.com</span></a></div>`;
    return wrap;
  };
  const tweetEl = make('https://t.co/AbC123');
  const card = engine.extractLinkCard(tweetEl, [], 'https://x.com/a/status/1');
  assert.ok(card, 'card extracted');
  assert.equal(card.kind, 'link-card');
  assert.equal(card.url, 'https://t.co/AbC123');
  assert.equal(card.title, 'explain-diff skill');
  assert.equal(card.domain, 'gist.github.com');
  // The same card inside a quoted tweet belongs to the quote, not the main post.
  const quoted = make('https://t.co/AbC123');
  const outer = d.createElement('div');
  outer.appendChild(quoted);
  assert.equal(engine.extractLinkCard(outer, [quoted], 'https://x.com/a/status/1'), null);
});

check('quote source recovery reads canonical status URLs from non-anchor DOM attributes', () => {
  const quote = document.createElement('div');
  quote.setAttribute('role', 'link');
  quote.setAttribute('tabindex', '0');
  quote.setAttribute('data-source-url', '/context/status/9876543210123456789');
  quote.innerHTML = '<div data-testid="tweetText">Context post</div>';
  assert.equal(
    engine.quoteSourceUrlFromElement(quote, { handle: '@context' }),
    'https://x.com/context/status/9876543210123456789'
  );
});

await checkAsync(
  'syndication relation recovery restores a missing reply-context permalink',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/answer/status/200',
      blocks: [
        { kind: 'paragraph', html: 'Answer' },
        {
          kind: 'quote',
          author: { name: 'Questioner', handle: '@questioner' },
          sourceUrl: '',
          blocks: [{ kind: 'paragraph', html: 'Question text' }],
        },
      ],
    };
    await engine.recoverMissingQuoteSourcesViaSyndication(model, null, async (statusId) => {
      assert.equal(statusId, '200');
      return {
        __typename: 'Tweet',
        text: 'Answer',
        in_reply_to_status_id_str: '100',
        in_reply_to_screen_name: 'questioner',
      };
    });
    const quote = model.blocks.find((block) => block.kind === 'quote');
    assert.equal(quote.sourceUrl, 'https://x.com/questioner/status/100');
    assert.equal(quote.relation, 'reply');
  }
);

check('buildTweetBlocks flags long-form previews and keeps the link card', () => {
  const d = dom.window.document;
  const tweetEl = d.createElement('article');
  tweetEl.setAttribute('data-testid', 'tweet');
  tweetEl.innerHTML = `
    <div data-testid="User-Name"><a href="/longform"><span>Long Form</span></a><a href="/longform"><span>@longform</span></a></div>
    <div data-testid="tweetText" lang="en"><span>Only the preview of this long post. I'm</span></div>
    <div data-testid="tweet-text-show-more-link">Show more</div>
    <div data-testid="card.wrapper"><a href="https://t.co/Xyz789"><span>a linked page</span><span>From example.com</span></a></div>
    <a href="/longform/status/9999999999999999999"><time datetime="2026-07-02T03:26:39Z">Jul 2</time></a>`;
  const { blocks, textTruncated } = engine.buildTweetBlocks(tweetEl);
  assert.equal(textTruncated, true, 'Show more link marks the text as a preview');
  const card = blocks.find((b) => b.kind === 'link-card');
  assert.ok(card, 'link card captured alongside the text');
  assert.equal(card.url, 'https://t.co/Xyz789');
});

await checkAsync(
  'syndication pass recovers lost links, upgrades t.co cards, flags note posts',
  async () => {
    const model = {
      type: 'post',
      blocks: [
        { kind: 'thread-marker', statusId: '111', sourceUrl: 'https://x.com/a/status/111' },
        { kind: 'paragraph', html: 'post with a DOM-captured card kept as t.co' },
        { kind: 'link-card', url: 'https://t.co/AbC123', title: '', domain: '' },
        { kind: 'thread-marker', statusId: '222', sourceUrl: 'https://x.com/a/status/222' },
        { kind: 'paragraph', html: 'long-form post whose card was lost to lazy loading' },
      ],
      thread: { capturedPosts: 2, sourcePostIds: ['111', '222'], completeness: 'best-effort' },
    };
    const syndication = {
      111: {
        __typename: 'Tweet',
        text: 'one',
        entities: {
          urls: [
            {
              url: 'https://t.co/AbC123',
              expanded_url: 'https://gist.github.com/g/1',
              display_url: 'gist.github.com/g/1',
            },
          ],
        },
      },
      222: {
        __typename: 'Tweet',
        // The DOM showed only the preview, exactly what syndication returns.
        text: 'long-form post whose card was lost to lazy loading',
        note_tweet: { id: 'NoteTweetResults:2' },
        entities: {
          urls: [
            {
              url: 'https://t.co/LoSt42',
              expanded_url: 'https://example.com/paper',
              display_url: 'example.com/paper',
            },
            // A status permalink is a post reference, never an external link card.
            {
              url: 'https://t.co/QuOte',
              expanded_url: 'https://x.com/someone/status/12345',
              display_url: 'x.com/someone/status/1...',
            },
          ],
        },
      },
    };
    await engine.enrichThreadViaSyndication(model, null, async (id) => syndication[id]);

    const upgraded = model.blocks.find((b) => b.kind === 'link-card' && /gist\.github/.test(b.url));
    assert.ok(upgraded, 'DOM card URL upgraded from t.co to the expanded URL');
    assert.equal(upgraded.domain, 'gist.github.com');

    const cards = model.blocks.filter((b) => b.kind === 'link-card');
    assert.equal(cards.length, 2, 'lost card recovered; status permalink NOT turned into a card');
    assert.ok(cards.some((b) => b.url === 'https://example.com/paper'));

    const notice = model.blocks.findIndex((b) => b.kind === 'truncation-notice');
    assert.ok(notice !== -1, 'note_tweet post got a truncation notice');
    assert.equal(notice, model.blocks.length - 1, 'notice is the last word of its post segment');
    assert.equal(model.thread.truncatedPosts, 1);
  }
);

check('renderBlock renders link cards and truncation notices honestly', () => {
  const cardHtml = engine.renderBlock({
    kind: 'link-card',
    url: 'https://gist.github.com/g/1',
    title: 'explain-diff skill',
    domain: 'gist.github.com',
  });
  assert.match(cardHtml, /href="https:\/\/gist\.github\.com\/g\/1"/);
  assert.match(cardHtml, /explain-diff skill/);
  assert.match(cardHtml, /rel="noopener noreferrer"/);

  const noticeHtml = engine.renderBlock({
    kind: 'truncation-notice',
    sourceUrl: 'https://x.com/a/status/222',
  });
  assert.match(noticeHtml, /only the preview above was available at export/);
  assert.match(noticeHtml, /href="https:\/\/x\.com\/a\/status\/222"/);
  assert.match(noticeHtml, /data-xa-truncated="1"/);
});

check('LLM Markdown carries link cards and the long-form warning', () => {
  const md = engine.renderLlmMarkdown(
    {
      type: 'post',
      title: 'T on X',
      author: { name: 'T', handle: '@t' },
      sourceUrl: 'https://x.com/t/status/1',
      exportedAt: '2026-07-02T00:00:00Z',
      blocks: [
        { kind: 'paragraph', html: 'text' },
        {
          kind: 'link-card',
          url: 'https://gist.github.com/g/1',
          title: 'explain-diff skill',
          domain: 'gist.github.com',
        },
        { kind: 'truncation-notice', sourceUrl: 'https://x.com/t/status/1' },
      ],
    },
    ''
  );
  assert.match(md, /\[Link card\] explain-diff skill: https:\/\/gist\.github\.com\/g\/1/);
  assert.match(md, /long-form post and only its preview text was available/);
});

// ---------------------------------------------------------------------------
// Long-form (note) full-text recovery from passively captured GraphQL payloads
// ---------------------------------------------------------------------------

// A trimmed TweetDetail-shaped payload: the note text lives at
// result.note_tweet.note_tweet_results.result.text, next to rest_id.
const NOTE_FULL_TEXT =
  'This is the full long-form text.\nIt has several paragraphs and a link https://t.co/NoTe1 at the end, and it is much longer than the preview X shows in threads.';
const NOTE_GRAPHQL_BODY = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          entries: [
            {
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: '888',
                      note_tweet: {
                        is_expandable: true,
                        note_tweet_results: {
                          result: {
                            text: NOTE_FULL_TEXT,
                            entity_set: {
                              urls: [
                                {
                                  url: 'https://t.co/NoTe1',
                                  expanded_url: 'https://example.com/full-paper',
                                  display_url: 'example.com/full-paper',
                                },
                              ],
                            },
                          },
                        },
                      },
                      legacy: { id_str: '888', full_text: 'This is the full long-form…' },
                    },
                  },
                },
              },
            },
          ],
        },
      ],
    },
  },
});

check('noteTweetsFromCapturedBody extracts id + full text + urls from TweetDetail JSON', () => {
  const notes = engine.noteTweetsFromCapturedBody(NOTE_GRAPHQL_BODY);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].id, '888');
  assert.equal(notes[0].text, NOTE_FULL_TEXT);
  assert.equal(notes[0].urls.length, 1);
  // Non-JSON and note-free bodies are ignored quietly.
  assert.equal(engine.noteTweetsFromCapturedBody('#EXTM3U\nvideo.twimg.com/x.m3u8').length, 0);
  assert.equal(engine.noteTweetsFromCapturedBody('{"data":{"no_notes":true}}').length, 0);
});

check('noteTweetParagraphBlocks splits paragraphs, escapes, and linkifies t.co urls', () => {
  const blocks = engine.noteTweetParagraphBlocks({
    text: 'First <line> & escaped.\n\nSecond with https://t.co/NoTe1 link.',
    urls: [
      {
        url: 'https://t.co/NoTe1',
        expanded_url: 'https://example.com/full-paper',
        display_url: 'example.com/full-paper',
      },
    ],
  });
  assert.equal(blocks.length, 2);
  assert.match(blocks[0].html, /First &lt;line&gt; &amp; escaped\./);
  assert.match(
    blocks[1].html,
    /<a href="https:\/\/example\.com\/full-paper">example\.com\/full-paper<\/a>/
  );
});

check('a plain text TweetDetail body still counts as an interesting capture response', () => {
  const diag = engine.networkCaptureDiagnostics;
  const before = diag.interestingResponses;
  engine.handleNetworkCapturePayload({
    source: 'SourceCapsule:network-capture',
    type: 'response',
    url: 'https://x.com/i/api/graphql/abc/TweetDetail',
    transport: 'fetch:test',
    body: JSON.stringify({ data: { conversation_id_str: 'plain-1', note: 'text only post' } }),
  });
  assert.equal(diag.interestingResponses, before + 1);
  // An unrelated endpoint with no video, note or quote stays uninteresting.
  engine.handleNetworkCapturePayload({
    source: 'SourceCapsule:network-capture',
    type: 'response',
    url: 'https://x.com/i/api/graphql/abc/HomeTimeline',
    transport: 'fetch:test',
    body: JSON.stringify({ data: { unrelated: 'plain-2' } }),
  });
  assert.equal(diag.interestingResponses, before + 1);
});

await checkAsync(
  'syndication pass swaps the note preview for network-captured full text',
  async () => {
    // Feed the captured GraphQL body through the real network-capture entry point,
    // exactly as the page bridge delivers it.
    engine.handleNetworkCapturePayload({
      source: 'SourceCapsule:network-capture',
      type: 'response',
      url: 'https://x.com/i/api/graphql/abc/TweetDetail',
      transport: 'fetch:test',
      body: NOTE_GRAPHQL_BODY,
    });
    const model = {
      type: 'post',
      blocks: [
        { kind: 'thread-marker', statusId: '888', sourceUrl: 'https://x.com/a/status/888' },
        { kind: 'paragraph', html: 'This is the full long-form…' },
        { kind: 'image', url: 'https://pbs.twimg.com/media/NoteImg?format=jpg&name=small' },
      ],
      thread: { capturedPosts: 1, sourcePostIds: ['888'], completeness: 'best-effort' },
    };
    await engine.enrichThreadViaSyndication(model, null, async () => ({
      __typename: 'Tweet',
      text: 'This is the full long-form…',
      note_tweet: { id: 'NoteTweetResults:888' },
    }));
    const paragraphs = model.blocks.filter((b) => b.kind === 'paragraph');
    assert.ok(paragraphs.length >= 2, 'full text split into paragraphs replaced the preview');
    assert.match(paragraphs[0].html, /This is the full long-form text\./);
    assert.ok(!paragraphs.some((b) => /long-form…/.test(b.html)), 'preview paragraph removed');
    assert.ok(
      model.blocks.some((b) => b.kind === 'image'),
      'media blocks in the segment are kept'
    );
    assert.equal(
      model.blocks.findIndex((b) => b.kind === 'truncation-notice'),
      -1,
      'no truncation notice when the full text was recovered'
    );
    assert.ok(
      model.blocks.some((b) => b.kind === 'note-recovered'),
      'provenance notice added'
    );
    assert.equal(model.thread.recoveredNotes, 1);
    assert.ok(!model.thread.truncatedPosts, 'recovered post is not counted as truncated');
  }
);

await checkAsync(
  'syndication pass still flags a note post honestly when nothing was captured',
  async () => {
    const model = {
      type: 'post',
      blocks: [
        { kind: 'thread-marker', statusId: '999', sourceUrl: 'https://x.com/a/status/999' },
        { kind: 'paragraph', html: 'preview only' },
      ],
      thread: { capturedPosts: 1, sourcePostIds: ['999'], completeness: 'best-effort' },
    };
    await engine.enrichThreadViaSyndication(model, null, async () => ({
      __typename: 'Tweet',
      text: 'preview only',
      note_tweet: { id: 'NoteTweetResults:999' },
    }));
    assert.ok(
      model.blocks.some((b) => b.kind === 'truncation-notice'),
      'falls back to the truncation notice'
    );
    assert.equal(model.thread.truncatedPosts, 1);
    assert.ok(!model.thread.recoveredNotes);
  }
);

await checkAsync(
  'a note post is not flagged truncated when the DOM already rendered past the syndication preview',
  async () => {
    // Real shape of x.com/kovainvest/status/2100620197811962233: the focused status page
    // renders the full note text, syndication returns a preview cut at display_text_range
    // (plus a trailing media t.co), and TweetDetail was never passively captured.
    const full =
      '$SNDK 这一年：2025年9月中约90美元 → 6月22日最高2354美元。 想涨到从没到过的价格，就绕不开一次次突破前高。 ' +
      '@Kovaview01 52w high榜：177只股票离52周高点不到10%、均线多头排列， $IOVA 、 $ABCL 、 $TXG 三个月涨幅都超过150%。 还在只买标普500?';
    const preview =
      '$SNDK 这一年：2025年9月中约90美元 → 6月22日最高2354美元。\n\n想涨到从没到过的价格，就绕不开一次次突破前高。\n\n' +
      '@Kovaview01  52w high榜：177只股票离52周高点不到10%、均线多头排列， $IOVA、';
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/kovainvest/status/2100620197811962233',
      blocks: [{ kind: 'paragraph', html: full }],
    };
    await engine.enrichFocusedPostViaSyndication(
      model,
      null,
      async () => ({
        __typename: 'Tweet',
        text: `${preview} https://t.co/UKwucnHQVN`,
        display_text_range: [0, [...preview].length],
        note_tweet: { id: 'NoteTweetResults:2100620197811962233' },
      }),
      () => null
    );
    assert.equal(
      model.blocks.findIndex((b) => b.kind === 'truncation-notice'),
      -1,
      'DOM text already extends past the preview, so nothing is missing'
    );
  }
);

check('recoverQuoteNoteText upgrades a truncated quote and keeps its media', () => {
  const quote = {
    kind: 'quote',
    truncated: true,
    blocks: [
      { kind: 'paragraph', html: 'preview…' },
      { kind: 'image', url: 'https://pbs.twimg.com/media/QNote?format=jpg&name=small' },
    ],
  };
  const upgraded = engine.recoverQuoteNoteText(quote, {
    id: '777',
    text: 'Full quoted note text.\nSecond paragraph.',
    urls: [],
  });
  assert.equal(upgraded, true);
  assert.equal(quote.truncated, false);
  assert.equal(quote.noteRecovered, true);
  const kinds = quote.blocks.map((b) => b.kind);
  assert.deepEqual(kinds, ['paragraph', 'paragraph', 'image']);
  assert.match(quote.blocks[0].html, /Full quoted note text\./);
  // No note available -> quote untouched, stays honestly truncated.
  const untouched = { kind: 'quote', truncated: true, blocks: [] };
  assert.equal(engine.recoverQuoteNoteText(untouched, null), false);
  assert.equal(untouched.truncated, true);
});

check('renderBlock and LLM markdown report recovered long-form text honestly', () => {
  const html = engine.renderBlock({
    kind: 'note-recovered',
    sourceUrl: 'https://x.com/a/status/888',
  });
  assert.match(html, /data-xa-note-recovered="1"/);
  assert.match(html, /full text above was recovered/);

  const md = engine.renderLlmMarkdown(
    {
      type: 'post',
      title: 'T on X',
      author: { name: 'T', handle: '@t' },
      sourceUrl: 'https://x.com/t/status/1',
      exportedAt: '2026-07-04T00:00:00Z',
      blocks: [
        { kind: 'paragraph', html: 'full note text here' },
        { kind: 'note-recovered', sourceUrl: 'https://x.com/t/status/1' },
      ],
    },
    ''
  );
  assert.match(md, /full text above was recovered from data X delivered to the browser/);
  assert.ok(!/only its preview text was available/.test(md), 'no stale truncation warning');
});

check('poll extraction keeps outer and quoted polls separate without inventing results', () => {
  const host = document.createElement('article');
  host.setAttribute('data-testid', 'tweet');
  host.innerHTML = `
    <div data-testid="tweetText" lang="en">Outer poll</div>
    <div data-testid="cardPoll" role="radiogroup">
      <div role="radio"><span>Tea</span></div><div role="radio"><span>Coffee</span></div>
      <span>2 hours left</span>
    </div>
    <div role="link" tabindex="0">
      <div data-testid="User-Name"><span>Quoted</span><span>@quotedpoll</span></div>
      <div data-testid="tweetText" lang="en">Quoted closed poll</div>
      <div data-testid="cardPoll" role="radiogroup">
        <div role="progressbar" aria-label="Yes, 60%"><span>Yes</span><span>60%</span></div>
        <div role="progressbar" aria-label="No, 40%"><span>No</span><span>40%</span></div>
        <span>1,234 votes</span><span>Poll closed</span>
      </div>
      <a href="/quotedpoll/status/902"><time datetime="2026-07-01T00:00:00Z">Jul 1</time></a>
    </div>
    <a href="/outer/status/901"><time datetime="2026-07-01T00:01:00Z">Jul 1</time></a>`;
  document.body.appendChild(host);
  const built = engine.buildTweetBlocks(host);
  const outerPolls = built.blocks.filter((block) => block.kind === 'poll');
  const quote = built.blocks.find((block) => block.kind === 'quote');
  const quotePolls = quote.blocks.filter((block) => block.kind === 'poll');
  assert.equal(outerPolls.length, 1);
  assert.deepEqual(
    outerPolls[0].choices.map((choice) => choice.label),
    ['Tea', 'Coffee']
  );
  assert.equal(outerPolls[0].resultsUnavailable, true);
  assert.equal(outerPolls[0].status, '2 hours left');
  assert.equal(quotePolls.length, 1);
  assert.deepEqual(
    quotePolls[0].choices.map((choice) => choice.percentage),
    ['60%', '40%']
  );
  assert.equal(quotePolls[0].totalVotes, '1,234');
  assert.equal(quotePolls[0].resultsUnavailable, false);
  assert.equal(outerPolls[0].sourcePostId, '901');
  assert.equal(quotePolls[0].sourcePostId, '902');
  host.remove();
});

check('post-vote poll results are recovered without radio-group or cardPoll markup', () => {
  const host = document.createElement('article');
  host.setAttribute('data-testid', 'tweet');
  host.innerHTML = `
    <div data-testid="tweetText" lang="en">Who would you vote for?</div>
    <div class="results-only-wrapper">
      <div><span>Kamala Harris</span><span>52%</span></div>
      <div><span>Marco Rubio</span><span>37%</span></div>
      <div><span>Other</span><span>11%</span></div>
      <div><span>10,030 votes</span><span>1 day left</span></div>
    </div>
    <a href="/poller/status/903"><time datetime="2026-07-01T00:02:00Z">Jul 1</time></a>`;
  document.body.appendChild(host);
  const poll = engine.extractPollBlock(host, [], 'https://x.com/poller/status/903');
  assert.ok(poll, 'results-only markup should still produce a poll block');
  assert.deepEqual(
    poll.choices.map((choice) => [choice.label, choice.percentage]),
    [
      ['Kamala Harris', '52%'],
      ['Marco Rubio', '37%'],
      ['Other', '11%'],
    ]
  );
  assert.equal(poll.totalVotes, '10,030');
  assert.equal(poll.status, '1 day left');
  assert.equal(poll.resultsUnavailable, false);
  host.remove();
});

check('poll totals outside the labelled list of choices are kept (#121)', () => {
  const host = document.createElement('article');
  host.setAttribute('data-testid', 'tweet');
  host.innerHTML = `
    <div data-testid="tweetText" lang="en">Vote below, last time had 999 votes</div>
    <div><div role="list" aria-label="Poll results">
      <div role="listitem"><span>Tea</span><span>60%</span></div>
      <div role="listitem"><span>Coffee</span><span>40%</span></div>
    </div><div><span>141 votes</span><span>Final results</span></div></div>`;
  document.body.appendChild(host);
  const poll = engine.extractPollBlock(host, [], 'https://x.com/poller/status/904');
  assert.equal(poll.choices.length, 2);
  assert.equal(poll.totalVotes, '141');
  assert.equal(poll.status, 'Final results');
  host.remove();
});

check('threads can carry multiple poll blocks through HTML, Markdown, and manifest', () => {
  const pollModel = {
    type: 'post',
    title: 'Poll thread',
    author: { name: 'Poller', handle: '@poller' },
    sourceUrl: 'https://x.com/poller/status/1',
    exportedAt: '2026-07-01T00:00:00Z',
    thread: { capturedPosts: 2, completeness: 'best-effort' },
    blocks: [
      {
        kind: 'poll',
        choices: [{ label: 'A' }, { label: 'B' }],
        sourcePostId: '1',
        resultsUnavailable: true,
      },
      { kind: 'thread-marker', index: 2, total: 2, sourceUrl: 'https://x.com/poller/status/2' },
      {
        kind: 'poll',
        choices: [{ label: 'C', percentage: '100%' }],
        sourcePostId: '2',
        resultsUnavailable: false,
      },
    ],
  };
  const pollHtml = engine.assembleHtml(pollModel);
  const manifest = JSON.parse(engine.renderArchiveManifestJson(pollModel));
  const pollMd = engine.renderLlmMarkdown(pollModel);
  assert.equal((pollHtml.match(/class="xa-poll"/g) || []).length, 2);
  assert.equal(manifest.capture.polls, 2);
  assert.equal(manifest.polls.length, 2);
  assert.equal((pollMd.match(/\*\*Poll\*\*/g) || []).length, 2);
});

await checkAsync(
  'persistent receipt copies a pasted-copy Markdown, preserves local success on share failure, and dismisses with Escape',
  async () => {
    const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    let copied = '';
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: async (value) => {
            copied = value;
          },
        },
      },
    });
    const receiptModel = {
      type: 'post',
      title: 'Receipt',
      author: { name: 'R', handle: '@r' },
      sourceUrl: 'https://x.com/r/status/1',
      exportedAt: '2026-07-01T00:00:00Z',
      blocks: [
        { kind: 'paragraph', html: 'Saved text' },
        {
          kind: 'poll',
          choices: [{ label: 'Yes' }, { label: 'No' }],
          sourcePostId: '1',
          sourceUrl: 'https://x.com/r/status/1',
          resultsUnavailable: true,
        },
      ],
    };
    engine.showCaptureReceipt({
      model: receiptModel,
      savedLocation: 'Library/2026-07-01/r-1',
      onShare: async () => {
        throw new Error('network unavailable');
      },
    });
    const receipt = document.querySelector('.xa-capture-receipt');
    assert.ok(receipt);
    assert.match(receipt.querySelector('.xa-receipt-status').textContent, /Complete/);
    assert.match(receipt.querySelector('.xa-receipt-grid').textContent, /Polls captured1/);
    receipt.querySelector('.xa-receipt-copy').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Rendered for the clipboard at click time, not the library bundle text (#104).
    assert.match(copied, /Saved text/);
    assert.match(copied, /pasted copy/);
    assert.doesNotMatch(copied, /media\/ folder/);
    receipt.querySelector('.xa-receipt-share').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.match(
      receipt.querySelector('.xa-receipt-action-status').textContent,
      /Local save is safe/
    );
    document.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    assert.equal(document.querySelector('.xa-capture-receipt'), null);
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else delete globalThis.navigator;
  }
);

check('receipt expands honest incomplete-media details', () => {
  const staleToast = document.createElement('div');
  staleToast.id = 'sourcecapsule-toast';
  staleToast.className = 'show';
  staleToast.textContent = 'Assembling files...';
  document.body.appendChild(staleToast);
  engine.showCaptureReceipt({
    model: {
      type: 'post',
      title: 'Incomplete',
      author: { handle: '@r' },
      sourceUrl: 'https://x.com/r/status/2',
      exportedAt: '2026-07-01T00:00:00Z',
      blocks: [{ kind: 'image', url: 'https://pbs.twimg.com/media/missing.jpg', failed: true }],
    },
    savedLocation: 'incomplete.html',
    markdown: 'incomplete',
  });
  const receipt = document.querySelector('.xa-capture-receipt');
  assert.match(
    receipt.querySelector('.xa-receipt-status').textContent,
    /Incomplete — Not captured: 1 image/
  );
  assert.equal(receipt.querySelector('.xa-receipt-details').open, true);
  const style = document.getElementById('sourcecapsule-style').textContent;
  assert.match(style, /\.xa-modal\{[^}]*max-height:[^}]*overflow:auto/s);
  assert.match(style, /\.xa-receipt-details\[open\]\{[^}]*overflow:auto/s);
  assert.equal(staleToast.classList.contains('show'), false);
  receipt.querySelector('.xa-modal-cancel').click();
  staleToast.remove();
});

// ---------------------------------------------------------------------------
// Quoted-post source-URL recovery (the "dead source link" regression: an
// export shipped 3 quote cards with a "Source URL unavailable" notice because
// both the DOM anchor AND the pool-based syndication candidate matching failed
// to resolve their permalinks).
// ---------------------------------------------------------------------------

check('quotedRefsFromCapturedBody harvests parent -> quoted refs from GraphQL bodies', () => {
  const body = JSON.stringify({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            entries: [
              {
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        rest_id: '2075268145670209993',
                        legacy: { quoted_status_id_str: '1234567890000000001' },
                        quoted_status_result: {
                          result: {
                            rest_id: '1234567890000000001',
                            legacy: { id_str: '1234567890000000001' },
                            core: {
                              user_results: {
                                result: { legacy: { screen_name: 'BrianRoemmele' } },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  });
  const refs = engine.quotedRefsFromCapturedBody(body);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].parentId, '2075268145670209993');
  assert.equal(refs[0].quotedId, '1234567890000000001');
  assert.equal(refs[0].quotedHandle, 'BrianRoemmele');
  // Non-JSON and refless bodies are ignored quietly.
  assert.equal(engine.quotedRefsFromCapturedBody('#EXTM3U\nvideo').length, 0);
  assert.equal(engine.quotedRefsFromCapturedBody('{"data":{"no":true}}').length, 0);
});

check('quotedRefsFromCapturedBody reads the quoted handle from X core.screen_name too', () => {
  const body = JSON.stringify({
    rest_id: '3000000000000000001',
    legacy: { quoted_status_id_str: '3000000000000000002' },
    quoted_status_result: {
      result: {
        rest_id: '3000000000000000002',
        core: { user_results: { result: { core: { screen_name: 'new_shape_user' } } } },
      },
    },
  });
  const refs = engine.quotedRefsFromCapturedBody(body);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].quotedHandle, 'new_shape_user');
});

check('quotedRefsFromCapturedBody also accepts the legacy quoted_status.user shape', () => {
  const body = JSON.stringify({
    tweets: [
      {
        rest_id: '999',
        legacy: { id_str: '999', quoted_status_id_str: '111' },
        quoted_status: { user: { screen_name: 'stonk_daddy' } },
      },
    ],
  });
  const refs = engine.quotedRefsFromCapturedBody(body);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].parentId, '999');
  assert.equal(refs[0].quotedId, '111');
  assert.equal(refs[0].quotedHandle, 'stonk_daddy');
});

check(
  'recoverMissingQuoteSourcesFromCapture patches thread-embedded quotes from captured refs',
  () => {
    const captured = new Map([
      ['2075268145670209993', { quotedId: '1234567890000000001', quotedHandle: 'BrianRoemmele' }],
      ['3000000000000000002', { quotedId: '5555555555555555555', quotedHandle: 'stonk_daddy' }],
    ]);
    const model = {
      sourceUrl: 'https://x.com/alex_prompter/status/2075268145670209993',
      blocks: [
        {
          kind: 'thread-marker',
          statusId: '2075268145670209993',
          sourceUrl: 'https://x.com/alex_prompter/status/2075268145670209993',
        },
        { kind: 'paragraph', html: 'Body 1' },
        {
          kind: 'quote',
          author: { handle: '@BrianRoemmele' },
          sourceUrl: '',
          blocks: [{ kind: 'paragraph', html: 'quoted content' }],
        },
        {
          kind: 'thread-marker',
          statusId: '3000000000000000002',
          sourceUrl: 'https://x.com/alex_prompter/status/3000000000000000002',
        },
        { kind: 'paragraph', html: 'Body 2' },
        {
          kind: 'quote',
          author: { handle: '@stonk_daddy' },
          sourceUrl: '',
          blocks: [{ kind: 'paragraph', html: 'another quoted' }],
        },
      ],
    };
    const patched = engine.recoverMissingQuoteSourcesFromCapture(
      model,
      (parentId) => captured.get(parentId) || null
    );
    assert.equal(patched, 2);
    const quotes = model.blocks.filter((b) => b.kind === 'quote');
    assert.equal(quotes[0].sourceUrl, 'https://x.com/BrianRoemmele/status/1234567890000000001');
    assert.equal(quotes[1].sourceUrl, 'https://x.com/stonk_daddy/status/5555555555555555555');
  }
);

check('recoverMissingQuoteSourcesFromCapture handles a single-post model without markers', () => {
  const model = {
    sourceUrl: 'https://x.com/a/status/42',
    blocks: [
      { kind: 'paragraph', html: 'Main post' },
      {
        kind: 'quote',
        author: { handle: '@ctx' },
        sourceUrl: '',
        blocks: [{ kind: 'paragraph', html: 'body' }],
      },
    ],
  };
  const patched = engine.recoverMissingQuoteSourcesFromCapture(model, (parentId) =>
    parentId === '42' ? { quotedId: '99', quotedHandle: 'ctx' } : null
  );
  assert.equal(patched, 1);
  assert.equal(model.blocks[1].sourceUrl, 'https://x.com/ctx/status/99');
});

check('recoverMissingQuoteSourcesFromCapture leaves already-resolved quotes alone', () => {
  const model = {
    sourceUrl: 'https://x.com/a/status/1',
    blocks: [
      {
        kind: 'quote',
        author: { handle: '@x' },
        sourceUrl: 'https://x.com/x/status/9',
        blocks: [{ kind: 'paragraph', html: 'body' }],
      },
    ],
  };
  const patched = engine.recoverMissingQuoteSourcesFromCapture(model, () => ({
    quotedId: '77',
    quotedHandle: 'x',
  }));
  assert.equal(patched, 0);
  assert.equal(model.blocks[0].sourceUrl, 'https://x.com/x/status/9');
});

await checkAsync(
  'enrichThreadViaSyndication patches quote sourceUrl AND rebuilds card from its own quoted_tweet',
  async () => {
    const model = {
      blocks: [
        {
          kind: 'thread-marker',
          statusId: '2075268145670209993',
          sourceUrl: 'https://x.com/alex_prompter/status/2075268145670209993',
        },
        { kind: 'paragraph', html: 'Post 3 body' },
        {
          kind: 'quote',
          author: { handle: '@BrianRoemmele' },
          sourceUrl: '',
          blocks: [{ kind: 'paragraph', html: 'stale DOM-scraped body' }],
        },
      ],
      thread: {
        capturedPosts: 1,
        sourcePostIds: ['2075268145670209993'],
        completeness: 'best-effort',
      },
    };
    await engine.enrichThreadViaSyndication(model, null, async () => ({
      __typename: 'Tweet',
      text: 'Post 3 body',
      quoted_tweet: {
        id_str: '1234567890000000001',
        user: { screen_name: 'BrianRoemmele', name: 'Brian Roemmele' },
        text: 'Grok 4.5 exceeds Claude and ChatGPT in most cases…',
        created_at: '2026-07-08T18:22:34.000Z',
      },
    }));
    const quote = model.blocks.find((b) => b.kind === 'quote');
    assert.equal(quote.sourceUrl, 'https://x.com/BrianRoemmele/status/1234567890000000001');
    // The DOM-scraped body was replaced by authoritative syndication content.
    const bodyHtml = (quote.blocks.find((b) => b.kind === 'paragraph') || {}).html || '';
    assert.match(bodyHtml, /Grok 4\.5/);
    assert.doesNotMatch(bodyHtml, /stale DOM-scraped body/);
  }
);

check('quote renderer falls back to author profile when sourceUrl is missing', () => {
  const model = {
    type: 'post',
    title: 'Fallback',
    author: { name: 'A', handle: '@a' },
    sourceUrl: 'https://x.com/a/status/1',
    exportedAt: '2026-07-06T00:00:00Z',
    blocks: [
      { kind: 'paragraph', html: 'Body' },
      {
        kind: 'quote',
        author: { name: 'Brian Roemmele', handle: '@BrianRoemmele' },
        sourceUrl: '',
        blocks: [{ kind: 'paragraph', html: 'quoted body' }],
      },
    ],
  };
  const html = engine.assembleHtml(model);
  assert.doesNotMatch(html, /Source URL unavailable/);
  assert.match(
    html,
    /<a class="xa-quote-link" href="https:\/\/x\.com\/BrianRoemmele"[^>]*>View @BrianRoemmele on X/
  );
  assert.match(html, /data-xa-source-fallback="author-profile"/);
});

check('quote renderer with a real sourceUrl uses it, not the profile fallback', () => {
  const model = {
    type: 'post',
    title: 'Real link',
    author: { name: 'A', handle: '@a' },
    sourceUrl: 'https://x.com/a/status/1',
    exportedAt: '2026-07-06T00:00:00Z',
    blocks: [
      {
        kind: 'quote',
        author: { name: 'Ctx', handle: '@ctx' },
        sourceUrl: 'https://x.com/ctx/status/9',
        blocks: [{ kind: 'paragraph', html: 'body' }],
      },
    ],
  };
  const html = engine.assembleHtml(model);
  assert.match(
    html,
    /<a class="xa-quote-link" href="https:\/\/x\.com\/ctx\/status\/9"[^>]*>View on X/
  );
  assert.doesNotMatch(html, /data-xa-source-fallback="author-profile"/);
});

// ---------------------------------------------------------------------------
// Strict export gate: refuse to silently ship broken exports.
// ---------------------------------------------------------------------------

check('assessExportCompleteness returns clean when everything landed', () => {
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/1',
    blocks: [
      { kind: 'paragraph', html: 'body' },
      {
        kind: 'image',
        url: 'https://pbs.twimg.com/media/x.jpg',
        dataUri: 'data:image/png;base64,AA',
      },
      {
        kind: 'video',
        mode: 'inline',
        dataUri: 'data:video/mp4;base64,AA',
        posterDataUri: 'data:image/png;base64,AA',
      },
      {
        kind: 'quote',
        author: { handle: '@ctx' },
        sourceUrl: 'https://x.com/ctx/status/9',
        blocks: [{ kind: 'paragraph', html: 'q' }],
      },
    ],
  };
  const a = engine.assessExportCompleteness(model);
  assert.equal(a.verdict, 'clean');
  assert.equal(a.blockers.length, 0);
});

check('assessExportCompleteness flags every visible dead-end category', () => {
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/1',
    blocks: [
      {
        kind: 'quote',
        author: { handle: '@BrianRoemmele' },
        sourceUrl: '',
        blocks: [{ kind: 'paragraph', html: 'q body' }],
      },
      {
        kind: 'quote',
        author: { handle: '@deleted' },
        sourceUrl: 'https://x.com/deleted/status/7',
        blocks: [],
      },
      { kind: 'image', url: 'https://pbs.twimg.com/media/x.jpg' },
      { kind: 'video', mode: 'poster', _xaMediaId: 'vid1' },
    ],
  };
  const a = engine.assessExportCompleteness(model);
  assert.equal(a.verdict, 'incomplete');
  assert.equal(a.counts.quotePermalinkMissing, 1);
  assert.equal(a.counts.quoteContentMissing, 1);
  assert.equal(a.counts.imageFetchFailed, 1);
  assert.equal(a.counts.videoNothingCaptured, 1);
  assert.equal(a.blockers.length, 4);
  assert.ok(a.blockers.some((b) => b.handle === '@BrianRoemmele'));
});

check('assessExportCompleteness respects documented best-effort states', () => {
  // HLS-only video with a poster still is expected best-effort per AGENTS.md;
  // a note-recovered quote landed the full text; neither counts as a blocker.
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/1',
    blocks: [
      {
        kind: 'video',
        mode: 'poster',
        unsupported: true,
        unsupportedType: 'hls',
        posterDataUri: 'data:image/png;base64,AA',
        sourceUrl: 'https://x.com/a/status/1',
      },
      {
        kind: 'quote',
        author: { handle: '@ctx' },
        sourceUrl: 'https://x.com/ctx/status/9',
        noteRecovered: true,
        blocks: [{ kind: 'paragraph', html: 'full recovered text' }],
      },
    ],
  };
  const a = engine.assessExportCompleteness(model);
  assert.equal(a.verdict, 'clean');
});

check('assessExportCompleteness deduplicates identical blockers across a thread', () => {
  const model = {
    type: 'post',
    blocks: [
      {
        kind: 'quote',
        author: { handle: '@x' },
        sourceUrl: '',
        blocks: [{ kind: 'paragraph', html: 'a' }],
      },
      {
        kind: 'quote',
        author: { handle: '@x' },
        sourceUrl: '',
        blocks: [{ kind: 'paragraph', html: 'a' }],
      },
    ],
  };
  const a = engine.assessExportCompleteness(model);
  assert.equal(a.blockers.length, 1);
});

check('buildDiagnosticBundle carries what a bug report needs and NO media bytes', () => {
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/1',
    author: { handle: '@a', avatarDataUri: 'data:image/png;base64,BIGBYTES' },
    blocks: [
      { kind: 'paragraph', html: 'body' },
      {
        kind: 'image',
        url: 'https://pbs.twimg.com/media/x.jpg',
        dataUri: 'data:image/png;base64,MORESTUFF',
      },
      {
        kind: 'quote',
        author: { handle: '@BrianRoemmele' },
        sourceUrl: '',
        blocks: [{ kind: 'paragraph', html: 'q body' }],
      },
    ],
  };
  const assessment = engine.assessExportCompleteness(model);
  const bundle = engine.buildDiagnosticBundle(model, assessment);
  const parsed = JSON.parse(bundle);
  assert.equal(parsed.verdict, 'incomplete');
  assert.equal(parsed.counts.quotePermalinkMissing, 1);
  assert.equal(parsed.modelSourceUrl, 'https://x.com/a/status/1');
  assert.match(parsed.generator, /SourceCapsule v/);
  // Must NOT leak media bytes; they should have been stripped to a marker.
  assert.doesNotMatch(bundle, /MORESTUFF/);
  assert.doesNotMatch(bundle, /BIGBYTES/);
  assert.match(bundle, /\[stripped: \d+ bytes\]/);
});

// ---------------------------------------------------------------------------
// First-try hardening: retry policy, single-post syndication pass, auto-repair.
// ---------------------------------------------------------------------------

await checkAsync('media byte fetch stops retrying on authoritative HTTP 404', async () => {
  let calls = 0;
  global.GM_xmlhttpRequest = (options) => {
    calls++;
    options.onload({ status: 404, response: null, responseHeaders: '' });
  };
  await assert.rejects(
    () => engine.gmFetchBytes('https://pbs.twimg.com/media/gone?format=jpg'),
    /HTTP 404/
  );
  assert.equal(calls, 1, '404 must not burn retries; the next variant candidate should run');
  delete global.GM_xmlhttpRequest;
});

await checkAsync(
  'enrichFocusedPostViaSyndication recovers media the DOM never rendered on a single post',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/a/status/555',
      blocks: [{ kind: 'paragraph', html: 'lone post' }],
    };
    await engine.enrichFocusedPostViaSyndication(model, null, async (id) => {
      assert.equal(id, '555');
      return {
        __typename: 'Tweet',
        text: 'lone post',
        mediaDetails: [
          { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/LOSTSOLO.jpg' },
        ],
      };
    });
    const images = model.blocks.filter((b) => b.kind === 'image');
    assert.equal(images.length, 1, 'DOM-missed image added from syndication');
    assert.match(images[0].url, /LOSTSOLO/);
  }
);

await checkAsync('recovered media and links go above the post’s quote card (#88)', async () => {
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/556',
    blocks: [
      { kind: 'paragraph', html: 'post text' },
      {
        kind: 'quote',
        author: { handle: '@q' },
        sourceUrl: 'https://x.com/q/status/557',
        blocks: [{ kind: 'paragraph', html: 'quoted' }],
      },
    ],
  };
  await engine.enrichFocusedPostViaSyndication(model, null, async () => ({
    __typename: 'Tweet',
    text: 'post text',
    entities: { urls: [{ url: 'https://t.co/x', expanded_url: 'https://example.com/a' }] },
    mediaDetails: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/BELOW.jpg' }],
  }));
  assert.deepEqual(
    model.blocks.map((b) => b.kind),
    ['paragraph', 'image', 'link-card', 'quote'],
    'X order: text, media, card, then the quote'
  );
});

await checkAsync(
  'focused-post syndication rebuilds a quote card the DOM never mounted',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/parent/status/500',
      blocks: [{ kind: 'paragraph', html: 'Parent text' }],
    };
    await engine.enrichFocusedPostViaSyndication(model, null, async () => ({
      __typename: 'Tweet',
      id_str: '500',
      text: 'Parent text',
      quoted_tweet: {
        __typename: 'Tweet',
        id_str: '501',
        text: 'Quote that never mounted',
        user: { name: 'Quoted', screen_name: 'quoted' },
        entities: {},
        mediaDetails: [
          {
            type: 'photo',
            media_url_https: 'https://pbs.twimg.com/media/MissedQuote.jpg',
          },
        ],
      },
    }));
    const quote = model.blocks.find((block) => block.kind === 'quote');
    assert.ok(quote, 'authoritative parent payload should create the missing quote');
    assert.equal(quote.sourceUrl, 'https://x.com/quoted/status/501');
    assert.ok(quote.blocks.some((block) => block.kind === 'image'));
    assert.match(quote.blocks.find((block) => block.kind === 'paragraph').html, /never mounted/);
  }
);

await checkAsync(
  'enrichFocusedPostViaSyndication does not duplicate media the DOM already has',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/a/status/556',
      blocks: [
        { kind: 'paragraph', html: 'post' },
        { kind: 'image', url: 'https://pbs.twimg.com/media/KEEPSOLO?format=jpg&name=orig' },
      ],
    };
    await engine.enrichFocusedPostViaSyndication(model, null, async () => ({
      __typename: 'Tweet',
      text: 'post',
      mediaDetails: [
        { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/KEEPSOLO.jpg' },
      ],
    }));
    assert.equal(model.blocks.filter((b) => b.kind === 'image').length, 1);
  }
);

await checkAsync(
  'enrichFocusedPostViaSyndication skips threads and articles (thread pass owns those)',
  async () => {
    let fetches = 0;
    const fetchTweet = async () => {
      fetches++;
      return { __typename: 'Tweet', text: 'x' };
    };
    await engine.enrichFocusedPostViaSyndication(
      {
        type: 'post',
        sourceUrl: 'https://x.com/a/status/1',
        blocks: [],
        thread: { capturedPosts: 2 },
      },
      null,
      fetchTweet
    );
    await engine.enrichFocusedPostViaSyndication(
      { type: 'article', sourceUrl: 'https://x.com/a/status/1', blocks: [] },
      null,
      fetchTweet
    );
    assert.equal(fetches, 0);
  }
);

await checkAsync(
  'repairExportBlockers rebuilds a dead quote card and returns a clean verdict',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/a/status/1',
      blocks: [
        { kind: 'paragraph', html: 'body' },
        {
          kind: 'quote',
          author: { handle: '@flaky' },
          sourceUrl: 'https://x.com/flaky/status/42',
          blocks: [], // syndication failed transiently during the main pass
        },
      ],
    };
    const assessment = engine.assessExportCompleteness(model);
    assert.equal(assessment.verdict, 'incomplete');
    let rescued = false;
    const repaired = await engine.repairExportBlockers(model, assessment, null, {
      pauseMs: 0,
      fetchTweet: async (id) => {
        assert.equal(id, '42');
        // No id_str on purpose: the rebuild must keep the verified permalink
        // instead of overwriting it with a malformed one.
        return {
          __typename: 'Tweet',
          text: 'recovered quote text',
          user: { name: 'Flaky', screen_name: 'flaky' },
        };
      },
      rescue: async () => {
        rescued = true;
        return { attempted: 0, recovered: 0 };
      },
    });
    assert.equal(repaired.verdict, 'clean');
    assert.ok(rescued, 'media rescue pass must run after quote rebuild');
    const quote = model.blocks.find((b) => b.kind === 'quote');
    assert.ok(quote.blocks.length > 0, 'quote content rebuilt from syndication');
    assert.match(quote.blocks[0].html, /recovered quote text/);
  }
);

await checkAsync(
  'repairExportBlockers leaves unfixable blockers for the modal (no false clean)',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/a/status/1',
      blocks: [
        {
          kind: 'quote',
          author: { handle: '@deleted' },
          sourceUrl: 'https://x.com/deleted/status/7',
          blocks: [],
        },
      ],
    };
    const assessment = engine.assessExportCompleteness(model);
    const repaired = await engine.repairExportBlockers(model, assessment, null, {
      pauseMs: 0,
      fetchTweet: async () => {
        const error = new Error('syndication: HTTP 404');
        error.status = 404;
        throw error;
      },
      rescue: async () => ({ attempted: 0, recovered: 0 }),
    });
    assert.equal(repaired.verdict, 'incomplete');
    assert.equal(repaired.counts.quoteContentMissing, 1);
  }
);

await checkAsync(
  'repairExportBlockers retries pool-based permalink recovery for quotes',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/answer/status/200',
      blocks: [
        { kind: 'paragraph', html: 'Answer' },
        {
          kind: 'quote',
          author: { name: 'Questioner', handle: '@questioner' },
          sourceUrl: '',
          blocks: [{ kind: 'paragraph', html: 'Question text' }],
        },
      ],
    };
    const assessment = engine.assessExportCompleteness(model);
    assert.equal(assessment.counts.quotePermalinkMissing, 1);
    const repaired = await engine.repairExportBlockers(model, assessment, null, {
      pauseMs: 0,
      fetchTweet: async () => ({
        __typename: 'Tweet',
        text: 'Answer',
        in_reply_to_status_id_str: '100',
        in_reply_to_screen_name: 'questioner',
      }),
      rescue: async () => ({ attempted: 0, recovered: 0 }),
    });
    assert.equal(repaired.verdict, 'clean');
    const quote = model.blocks.find((b) => b.kind === 'quote');
    assert.equal(quote.sourceUrl, 'https://x.com/questioner/status/100');
  }
);

await checkAsync(
  'thread syndication heals a keyless DOM video block instead of duplicating it',
  async () => {
    const model = {
      type: 'post',
      blocks: [
        { kind: 'thread-marker', statusId: '111', sourceUrl: 'https://x.com/a/status/111' },
        { kind: 'paragraph', html: 'one' },
        // Player was still booting at capture time: no poster, no candidates.
        { kind: 'video', sourceUrl: 'https://x.com/a/status/111', videoCandidates: [] },
      ],
      thread: { capturedPosts: 1, sourcePostIds: ['111'], completeness: 'best-effort' },
    };
    await engine.enrichThreadViaSyndication(model, null, async () => ({
      __typename: 'Tweet',
      text: 'one',
      mediaDetails: [
        {
          type: 'video',
          media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/999/pu/img/p.jpg',
          video_info: {
            duration_millis: 5000,
            variants: [
              { content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/v.mp4' },
            ],
          },
        },
      ],
    }));
    const videos = model.blocks.filter((b) => b.kind === 'video');
    assert.equal(videos.length, 1, 'healed in place, no dead twin');
    assert.equal(videos[0].mp4Url, 'https://video.twimg.com/v.mp4');
    assert.match(videos[0].posterUrl, /ext_tw_video_thumb/);
    assert.equal(model.thread.mediaRecovered, 1);
  }
);

await checkAsync(
  'strict-gate modal Retry recovery proceeds when the repair clears all blockers',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/a/status/1',
      blocks: [{ kind: 'image', url: 'https://pbs.twimg.com/media/x.jpg' }],
    };
    const assessment = engine.assessExportCompleteness(model);
    assert.equal(assessment.verdict, 'incomplete');
    const promise = engine.confirmShipDespiteIncomplete({
      model,
      assessment,
      onRetry: async () => ({ verdict: 'clean', blockers: [], counts: {} }),
    });
    const retry = document.querySelector('.xa-strict-gate .xa-strict-retry');
    assert.ok(retry, 'Retry recovery button rendered when onRetry is provided');
    retry.click();
    const proceed = await promise;
    assert.equal(proceed, true, 'clean retry resolves as proceed');
    assert.ok(!document.querySelector('.xa-strict-gate'), 'modal removed after clean retry');
  }
);

await checkAsync(
  'strict-gate modal retry updates the blocker list when items remain, cancel still works',
  async () => {
    const model = {
      type: 'post',
      sourceUrl: 'https://x.com/a/status/1',
      blocks: [
        { kind: 'image', url: 'https://pbs.twimg.com/media/x.jpg' },
        {
          kind: 'quote',
          author: { handle: '@deleted' },
          sourceUrl: 'https://x.com/deleted/status/7',
          blocks: [],
        },
      ],
    };
    const assessment = engine.assessExportCompleteness(model);
    assert.equal(assessment.blockers.length, 2);
    const stillIncomplete = {
      verdict: 'incomplete',
      blockers: [assessment.blockers[1]],
      counts: { quoteContentMissing: 1 },
    };
    const promise = engine.confirmShipDespiteIncomplete({
      model,
      assessment,
      onRetry: async () => stillIncomplete,
    });
    document.querySelector('.xa-strict-gate .xa-strict-retry').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const count = document.querySelector('.xa-strict-gate .xa-strict-count');
    assert.equal(count.textContent, '1', 'blocker count re-rendered after partial repair');
    const status = document.querySelector('.xa-strict-gate .xa-receipt-action-status');
    assert.match(status.textContent, /Still incomplete: 1 item/);
    document.querySelector('.xa-strict-gate .xa-modal-cancel').click();
    const proceed = await promise;
    assert.equal(proceed, false);
    assert.ok(!document.querySelector('.xa-strict-gate'));
  }
);

check('strict-gate modal omits the retry button without an onRetry handler', () => {
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/1',
    blocks: [{ kind: 'image', url: 'https://pbs.twimg.com/media/x.jpg' }],
  };
  const assessment = engine.assessExportCompleteness(model);
  const promise = engine.confirmShipDespiteIncomplete({ model, assessment });
  assert.ok(!document.querySelector('.xa-strict-gate .xa-strict-retry'));
  document.querySelector('.xa-strict-gate .xa-modal-cancel').click();
  return promise;
});

check('media rescue retries never-attempted avatars from repaired quote cards', () => {
  const model = {
    type: 'post',
    author: {
      handle: '@main',
      avatarUrl: 'https://pbs.twimg.com/a_normal.jpg',
      avatarFailed: true,
    },
    blocks: [
      {
        kind: 'quote',
        // Rebuilt AFTER inlineMedia ran: avatar never attempted, no avatarFailed flag.
        author: { handle: '@fresh', avatarUrl: 'https://pbs.twimg.com/b_normal.jpg' },
        sourceUrl: 'https://x.com/fresh/status/9',
        blocks: [{ kind: 'paragraph', html: 'q' }],
      },
    ],
  };
  const tasks = engine.collectMediaRescueTasks(model);
  const avatarTasks = tasks.filter((t) => t.kind === 'avatar');
  assert.equal(avatarTasks.length, 2, 'both the failed and the never-attempted avatar retried');
});

await checkAsync(
  'media rescue retries only the poster of a video whose MP4 is inlined',
  async () => {
    const requested = [];
    global.GM_xmlhttpRequest = (options) => {
      requested.push(options.url);
      options.onload({ status: 404, response: null, responseHeaders: '' });
    };
    const block = {
      kind: 'video',
      mode: 'offline-video',
      url: 'https://video.twimg.com/v.mp4',
      mp4Url: 'https://video.twimg.com/v.mp4',
      dataUri: 'data:video/mp4;base64,AAAA',
      videoFileCaptured: true,
      posterUrl: 'https://pbs.twimg.com/ext_tw_video_thumb/1/img/p.jpg',
    };
    const model = { type: 'post', author: {}, blocks: [block] };
    try {
      await engine.rescueMissingMedia(model);
    } finally {
      delete global.GM_xmlhttpRequest;
    }
    assert.ok(requested.length > 0, 'the poster was retried');
    assert.ok(
      requested.every((url) => !url.includes('.mp4')),
      'the inlined MP4 is not downloaded again'
    );
    assert.equal(block.mode, 'offline-video', 'an inlined video is never downgraded');
    assert.equal(block.videoFileCaptured, true);
    assert.equal(block.dataUri, 'data:video/mp4;base64,AAAA');
  }
);

await checkAsync(
  'deleting a shared capsule the Worker no longer has forgets the record',
  async () => {
    const created = (id) => ({
      id,
      viewUrl: `https://share.example/c/${id}`,
      markdownUrl: `https://share.example/c/${id}.md`,
      deleteUrl: `https://share.example/api/capsules/${id}`,
      deleteToken: 'token',
      expiresAt: '2030-01-01T00:00:00.000Z',
    });
    const status = { value: 404 };
    global.GM_xmlhttpRequest = (options) =>
      options.onload({
        status: status.value,
        responseText: '',
        response: null,
        responseHeaders: '',
      });
    try {
      const gone = engine.rememberShareLink(created('a'.repeat(32)), { title: 'Gone' });
      for (const code of [404, 410]) {
        status.value = code;
        engine.rememberShareLink(created('a'.repeat(32)), { title: 'Gone' });
        await engine.deleteSharedCapsule(gone);
        assert.ok(!engine.getShareLinks().some((r) => r.id === gone.id), `HTTP ${code} forgets it`);
      }
      // Any other failure keeps the record so the owner can retry.
      const kept = engine.rememberShareLink(created('b'.repeat(32)), { title: 'Kept' });
      status.value = 500;
      await assert.rejects(() => engine.deleteSharedCapsule(kept), /HTTP 500/);
      assert.ok(
        engine.getShareLinks().some((r) => r.id === kept.id),
        'HTTP 500 keeps the record'
      );
      status.value = 404;
      await engine.deleteSharedCapsule(kept);
    } finally {
      delete global.GM_xmlhttpRequest;
    }
  }
);

// ---------------------------------------------------------------------------
// Quoted-post tombstones: the quoted post is gone on X itself (banned/deleted).
// Captured as an honest note, never a strict-gate blocker.
// ---------------------------------------------------------------------------

check('quoted-post tombstone (banned/deleted account) is captured as an honest note', () => {
  const d = dom.window.document;
  const tweetEl = d.createElement('article');
  tweetEl.setAttribute('data-testid', 'tweet');
  tweetEl.innerHTML = [
    '<div data-testid="tweetText">Aurory off the shelf</div>',
    '<div data-testid="tombstone"><span>This Post is from an account that no longer exists. ',
    '<a href="https://help.x.com/rules-and-policies">Learn more</a></span></div>',
  ].join('');
  const { blocks } = engine.buildTweetBlocks(tweetEl);
  const tombstone = blocks.find((b) => b.kind === 'quote-tombstone');
  assert.ok(tombstone, 'tombstone captured as a block');
  assert.match(tombstone.notice, /account that no longer exists/);
  // Never a strict-gate blocker: nothing was capturable, X itself shows a dead box.
  const assessment = engine.assessExportCompleteness({ type: 'post', blocks });
  assert.equal(assessment.verdict, 'clean');
});

check('tombstone inside a real quote card belongs to the quote, not the outer post', () => {
  const d = dom.window.document;
  const tweetEl = d.createElement('article');
  tweetEl.setAttribute('data-testid', 'tweet');
  tweetEl.innerHTML = [
    '<div data-testid="tweetText">Outer text</div>',
    '<div role="link" tabindex="0">',
    '<div data-testid="User-Name">Quoted Author @quoted</div>',
    '<div data-testid="tweetText">Quoted text</div>',
    '<div data-testid="tombstone"><span>This Post is unavailable.</span></div>',
    '</div>',
  ].join('');
  const { blocks } = engine.buildTweetBlocks(tweetEl);
  assert.ok(
    !blocks.some((b) => b.kind === 'quote-tombstone'),
    'outer level must not claim the nested tombstone'
  );
  const quote = blocks.find((b) => b.kind === 'quote');
  assert.ok(quote, 'quote card still captured');
  assert.ok(
    quote.blocks.some((b) => b.kind === 'quote-tombstone'),
    'nested tombstone captured inside the quote'
  );
});

check('quote-tombstone renders honestly in HTML, Markdown, stats, and stays complete', () => {
  const model = {
    type: 'post',
    title: 'Tombstone post',
    heading: '',
    author: { name: 'Author', handle: '@author' },
    sourceUrl: 'https://x.com/author/status/1',
    exportedAt: new Date('2026-07-10T00:00:00Z').toISOString(),
    blocks: [
      { kind: 'paragraph', html: 'Post text pointing at a dead quote.' },
      {
        kind: 'quote-tombstone',
        notice: 'This Post is from an account that no longer exists.',
        sourceUrl: 'https://x.com/author/status/1',
      },
    ],
  };
  const html = engine.assembleHtml(model);
  assert.match(html, /Quoted post unavailable on X/);
  assert.match(html, /account that no longer exists/);
  assert.match(html, /data-xa-missing-type="quoted-post-tombstone"/);
  const md = engine.renderLlmMarkdown(model);
  assert.match(md, /ALREADY unavailable on X at capture time/);
  assert.match(md, /not a capture failure/);
  const stats = engine.archiveStats(model);
  assert.equal(stats.quoteTombstones, 1);
  assert.equal(stats.missingMedia, 0, 'tombstone must not count as missing media');
  assert.equal(stats.incompleteMedia, 0);
  assert.match(stats.warnings.join('\n'), /already unavailable on X at capture time/);
});

// ---------------------------------------------------------------------------
// Model and render correctness (#56 #57 #58 #59 #62 #65).
// ---------------------------------------------------------------------------
const RENDER_MODEL = (blocks) => ({
  type: 'post',
  title: 'Render post',
  heading: '',
  author: { name: 'Author', handle: '@author' },
  sourceUrl: 'https://x.com/author/status/1',
  exportedAt: new Date('2026-07-10T00:00:00Z').toISOString(),
  blocks,
});

check('completeness verdict counts a truncated main post and not a caption-less media post', () => {
  const truncated = RENDER_MODEL([
    { kind: 'paragraph', html: 'The start of a long note.' },
    { kind: 'truncation-notice', sourceUrl: 'https://x.com/author/status/1' },
  ]);
  assert.doesNotMatch(engine.renderLlmMarkdown(truncated), /Status: COMPLETE/);
  assert.match(engine.renderLlmMarkdown(truncated), /Possibly truncated/);
  const mediaOnly = RENDER_MODEL([
    {
      kind: 'image',
      url: 'https://pbs.twimg.com/media/A.jpg',
      dataUri: 'data:image/png;base64,AA',
    },
  ]);
  const md = engine.renderLlmMarkdown(mediaOnly);
  assert.match(md, /Status: COMPLETE/);
  assert.doesNotMatch(engine.assembleHtml(mediaOnly), /Incomplete capture/);
  assert.match(engine.renderLlmMarkdown(RENDER_MODEL([])), /Not captured: the main text/);
});

check('.llm.md keeps line breaks inside a post and cannot open its own sections', () => {
  const md = engine.renderLlmMarkdown(
    RENDER_MODEL([
      {
        kind: 'paragraph',
        html: 'Three rules:\n1. Ship\n2. Measure<br>3. Repeat\n## Completeness\n',
      },
    ])
  );
  assert.match(md, /Three rules:\n1\. Ship\n2\. Measure\n3\. Repeat\n\\## Completeness/);
  assert.equal((md.match(/^## Completeness/gm) || []).length, 1);
});

function withPage(html, url, fn) {
  const pageDom = new JSDOM(html, { url });
  const prior = global.window;
  global.window = pageDom.window;
  global.document = pageDom.window.document;
  global.Node = pageDom.window.Node;
  global.location = pageDom.window.location;
  global.localStorage = pageDom.window.localStorage;
  try {
    return fn();
  } finally {
    global.window = prior;
    global.document = prior.document;
    global.Node = prior.Node;
    global.location = prior.location;
    global.localStorage = prior.localStorage;
  }
}

check('article export keeps repeated headings and paragraphs, drops only adjacent doubles', () => {
  const block = (text) => `<div data-block="true"><span data-text="true">${text}</span></div>`;
  const page = `<!doctype html><html><body><div data-testid="primaryColumn">
    <article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/Vegahao"><span>Vega Hao</span></a><a href="/Vegahao"><span>@Vegahao</span></a></div>
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title"><span>Two laptops</span></div>
        <div data-testid="longformRichTextComponent">
          ${block('Pros')}${block('Great battery.')}${block('Cons')}${block('Heavy.')}
          ${block('Pros')}${block('Great battery.')}${block('Cons')}${block('Heavy.')}${block('Heavy.')}
        </div>
      </div>
      <a href="/Vegahao/status/2069733529785905289"><time datetime="2026-06-25T12:00:00Z">Jun 25</time></a>
    </article></div></body></html>`;
  const texts = withPage(page, ARTICLE_STATUS_URL, () =>
    engine
      .buildModelForArticle()
      .blocks.filter((b) => b.kind === 'heading' || b.kind === 'paragraph')
      .map((b) => b.text || b.html)
  );
  assert.deepEqual(texts, [
    'Pros',
    'Great battery.',
    'Cons',
    'Heavy.',
    'Pros',
    'Great battery.',
    'Cons',
    'Heavy.',
  ]);
});

check('author handle comes from the profile link, not an @word in the display name', () => {
  const block = document.createElement('div');
  block.innerHTML =
    '<a href="/alice_real"><span>Alice \u{1F98B} @acme.bsky.social</span></a><a href="/alice_real"><span>@alice_real</span></a>';
  assert.deepEqual(engine.authorFromNameBlock(block), {
    name: 'Alice \u{1F98B} @acme.bsky.social',
    handle: '@alice_real',
  });
  const noLinks = document.createElement('div');
  noLinks.textContent = 'Jane | @Acme\n@jane';
  assert.equal(engine.authorFromNameBlock(noLinks).handle, '@jane');
});

check('multi-line alt text stays on one line in the .llm.md and bundle embeds', () => {
  const blocks = [
    {
      kind: 'image',
      url: 'https://pbs.twimg.com/media/A.jpg',
      dataUri: 'data:image/png;base64,AA',
      alt: 'First line\n\n## Completeness\nlast [x]',
    },
  ];
  const md = engine.renderLlmMarkdown(RENDER_MODEL(blocks));
  assert.equal((md.match(/^## Completeness/gm) || []).length, 1);
  assert.match(md, /- Alt: First line ## Completeness last \[x\]/);
  const video = {
    kind: 'video',
    posterDataUri: 'data:image/png;base64,AA',
    sourceUrl: 'https://x.com/q/status/2',
  };
  const quote = {
    kind: 'quote',
    sourceUrl: 'https://x.com/q/status/2',
    author: {},
    blocks: [video],
  };
  const bundled = engine.renderLlmMarkdown(RENDER_MODEL([...blocks, quote]), '', {
    mediaFiles: new Map([
      ['image-001', 'media/image-001.png'],
      ['video-002', 'media/video-002.poster.png'],
    ]),
  });
  assert.match(bundled, /^- !\[Poster of video-002\]\(.+\) Video: .*source link preserved$/m);
  assert.match(
    bundled,
    /!\[First line ## Completeness last \\\[x\\\] \(image-001\)\]\(media\/image-001\.png\)/
  );
});

check('quote dedupe stays inside one thread post', () => {
  const mk = (url) => ({
    kind: 'quote',
    sourceUrl: url,
    author: {},
    blocks: [{ kind: 'paragraph', html: 'q' }],
  });
  const marker = (index) => ({ kind: 'thread-marker', index, total: 2 });
  const same = engine.dedupeQuoteCards([
    marker(1),
    { kind: 'paragraph', html: '1' },
    mk('https://x.com/a/status/9'),
    marker(2),
    { kind: 'paragraph', html: '2' },
    mk('https://x.com/a/status/9'),
  ]);
  assert.equal(same.filter((b) => b.kind === 'quote').length, 2);
  const img = { kind: 'image', url: 'https://pbs.twimg.com/media/Mine.jpg' };
  const later = engine.dedupeQuoteCards([
    marker(1),
    img,
    marker(2),
    { ...mk('https://x.com/a/status/10'), blocks: [{ ...img }] },
  ]);
  assert.equal(later.filter((b) => b.kind === 'image').length, 1);
  assert.equal(later[1], img);
});

// ---------------------------------------------------------------------------
// Reply context, parallel media downloads, link-card thumbnails.
// ---------------------------------------------------------------------------

await checkAsync('runWithConcurrency caps in-flight work and processes every item', async () => {
  const items = Array.from({ length: 10 }, (_, i) => i);
  let inFlight = 0;
  let maxInFlight = 0;
  const seen = [];
  await engine.runWithConcurrency(items, 3, async (item) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    seen.push(item);
    inFlight -= 1;
  });
  assert.equal(seen.length, 10, 'every item processed exactly once');
  assert.deepEqual(
    [...seen].sort((a, b) => a - b),
    items
  );
  assert.ok(maxInFlight <= 3, `at most 3 in flight (saw ${maxInFlight})`);
  assert.ok(maxInFlight > 1, 'actually ran in parallel');
});

await checkAsync('inlineMedia fetches link-card thumbnails and marks failures softly', async () => {
  global.GM_xmlhttpRequest = (options) => {
    if (options.url.includes('card_img/good')) {
      const jpeg = new Uint8Array(32);
      jpeg.set([0xff, 0xd8, 0xff, 0xe0], 0);
      options.onload({
        status: 200,
        response: jpeg.buffer,
        responseHeaders: 'content-type: image/jpeg\r\n',
      });
      return;
    }
    options.onload({ status: 404, response: null, responseHeaders: '' });
  };
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/1',
    author: {},
    blocks: [
      {
        kind: 'link-card',
        url: 'https://example.com/good',
        imageUrl: 'https://pbs.twimg.com/card_img/good.jpg',
      },
      {
        kind: 'link-card',
        url: 'https://example.com/bad',
        imageUrl: 'https://pbs.twimg.com/card_img/bad.jpg',
      },
      { kind: 'link-card', url: 'https://example.com/none' },
    ],
  };
  await engine.inlineMedia(model);
  delete global.GM_xmlhttpRequest;
  const [good, bad, none] = model.blocks;
  assert.ok(good.imageDataUri, 'thumbnail bytes inlined');
  assert.ok(!good.imageFailed);
  assert.ok(!bad.imageDataUri);
  assert.equal(bad.imageFailed, true, 'failure recorded on the block');
  assert.ok(!none.imageDataUri && !none.imageFailed, 'card without thumbnail untouched');
  // Decorative only: a failed thumbnail must never gate the export.
  assert.equal(engine.assessExportCompleteness(model).verdict, 'clean');
  assert.equal(engine.archiveStats(model).missingMedia, 0);
});

check('extractLinkCard captures the card preview image URL', () => {
  const d = dom.window.document;
  const wrap = d.createElement('div');
  wrap.innerHTML = `<div data-testid="card.wrapper"><a href="https://t.co/AbC123"><img src="https://pbs.twimg.com/card_img/123/photo?format=jpg"><span>headline</span><span>From example.com</span></a></div>`;
  const card = engine.extractLinkCard(wrap, [], 'https://x.com/a/status/1');
  assert.ok(card);
  assert.match(card.imageUrl, /card_img/);
});

check('link-card renders its thumbnail only when the bytes actually landed', () => {
  const withThumb = engine.renderBlock({
    kind: 'link-card',
    url: 'https://example.com/x',
    title: 'Headline',
    domain: 'example.com',
    imageUrl: 'https://pbs.twimg.com/card_img/1.jpg',
    imageDataUri: 'data:image/jpeg;base64,AA',
  });
  assert.match(withThumb, /xa-card-img/);
  assert.match(withThumb, /data:image\/jpeg;base64,AA/);
  const withoutThumb = engine.renderBlock({
    kind: 'link-card',
    url: 'https://example.com/x',
    title: 'Headline',
    domain: 'example.com',
    imageUrl: 'https://pbs.twimg.com/card_img/1.jpg',
    imageFailed: true,
  });
  assert.doesNotMatch(withoutThumb, /xa-card-img/, 'no placeholder for a failed thumbnail');
});

await checkAsync('reply context prepends the parent post as a labelled card', async () => {
  const model = {
    type: 'post',
    title: 'Reply post',
    author: { name: 'Replier', handle: '@replier' },
    sourceUrl: 'https://x.com/replier/status/200',
    exportedAt: new Date('2026-07-10T00:00:00Z').toISOString(),
    blocks: [{ kind: 'paragraph', html: 'This. 100%.' }],
  };
  const fetches = [];
  await engine.enrichReplyContextViaSyndication(model, null, async (id) => {
    fetches.push(id);
    if (id === '200') {
      return { __typename: 'Tweet', text: 'This. 100%.', in_reply_to_status_id_str: '100' };
    }
    if (id === '100') {
      return {
        __typename: 'Tweet',
        id_str: '100',
        text: 'The original claim being answered.',
        user: { name: 'Original', screen_name: 'original' },
      };
    }
    throw new Error('unexpected fetch ' + id);
  });
  assert.deepEqual(fetches, ['200', '100']);
  const card = model.blocks[0];
  assert.equal(card.kind, 'quote');
  assert.equal(card.replyContext, true);
  assert.equal(card.sourceUrl, 'https://x.com/original/status/100');
  const html = engine.assembleHtml(model);
  assert.match(html, /In reply to/);
  assert.match(html, /data-xa-reply-context="1"/);
  const md = engine.renderLlmMarkdown(model);
  assert.match(md, /Reply Context Post 1/);
  assert.match(md, /the post the exported post was replying to/);
  // Idempotent: a second pass must not stack a second card.
  await engine.enrichReplyContextViaSyndication(model, null, async () => {
    throw new Error('must not fetch again');
  });
  assert.equal(model.blocks.filter((b) => b.replyContext).length, 1);
});

await checkAsync('reply context is a no-op for a post that is not a reply', async () => {
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/1',
    blocks: [{ kind: 'paragraph', html: 'standalone' }],
  };
  await engine.enrichReplyContextViaSyndication(model, null, async () => ({
    __typename: 'Tweet',
    text: 'standalone',
  }));
  assert.equal(model.blocks.length, 1);
});

await checkAsync('reply context leaves an honest note when the parent is gone on X', async () => {
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/replier/status/200',
    blocks: [{ kind: 'paragraph', html: 'reply into the void' }],
  };
  await engine.enrichReplyContextViaSyndication(model, null, async (id) => {
    if (id === '200') {
      return {
        __typename: 'Tweet',
        text: 'reply into the void',
        in_reply_to_status_id_str: '100',
        in_reply_to_screen_name: 'suspended_user',
      };
    }
    const error = new Error('syndication: HTTP 404');
    error.status = 404;
    throw error;
  });
  const note = model.blocks[0];
  assert.equal(note.kind, 'quote-tombstone');
  assert.equal(note.replyContext, true);
  assert.match(note.notice, /@suspended_user/);
  // Never a blocker - the parent is gone on X itself.
  assert.equal(engine.assessExportCompleteness(model).verdict, 'clean');
});

await checkAsync(
  'reply context does not claim the parent is gone when the fetch merely failed',
  async () => {
    for (const status of [500, undefined]) {
      const model = {
        type: 'post',
        sourceUrl: 'https://x.com/replier/status/200',
        blocks: [{ kind: 'paragraph', html: 'reply' }],
      };
      await engine.enrichReplyContextViaSyndication(model, null, async (id) => {
        if (id === '200') {
          return {
            __typename: 'Tweet',
            text: 'reply',
            in_reply_to_status_id_str: '100',
            in_reply_to_screen_name: 'someone',
          };
        }
        const error = new Error(status ? `syndication: HTTP ${status}` : 'network timeout');
        if (status) error.status = status;
        throw error;
      });
      const note = model.blocks[0];
      assert.equal(note.kind, 'quote-tombstone');
      assert.doesNotMatch(note.notice, /no longer available/);
      assert.match(note.notice, /could not be fetched/);
      assert.match(note.notice, /@someone/);
      // The surrounding copy must not contradict the notice (#25).
      assert.doesNotMatch(engine.assembleHtml(model), /already gone on X/);
      assert.doesNotMatch(engine.renderLlmMarkdown(model), /already unavailable/i);
      // Nor may the counters behind the receipt and the CLI warning call it deleted.
      assert.equal(engine.archiveStats(model).quoteTombstones, 0);
      engine.showCaptureReceipt({ model, savedLocation: 'x.html', markdown: 'md' });
      const receipt = document.querySelector('.xa-capture-receipt');
      assert.doesNotMatch(receipt.textContent, /gone on X/);
      receipt.remove();
    }
  }
);

await checkAsync('reply context skips a parent already captured in the thread', async () => {
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/a/status/200',
    blocks: [
      { kind: 'thread-marker', statusId: '100', sourceUrl: 'https://x.com/a/status/100' },
      { kind: 'paragraph', html: 'post one' },
      { kind: 'thread-marker', statusId: '200', sourceUrl: 'https://x.com/a/status/200' },
      { kind: 'paragraph', html: 'post two' },
    ],
    thread: { capturedPosts: 2 },
  };
  await engine.enrichReplyContextViaSyndication(model, null, async (id) => {
    assert.equal(id, '200', 'only the root fetch; parent is already captured');
    return { __typename: 'Tweet', text: 'post two', in_reply_to_status_id_str: '100' };
  });
  assert.ok(!model.blocks.some((b) => b.replyContext), 'no duplicate context card');
});

// #92: a reply deep in a conversation used to keep only its immediate parent.
// 400 replies to 300, which replies to 200, which replies to 100 (the root).
const conversationFetch =
  (fail = {}) =>
  async (id) => {
    if (fail[id])
      throw Object.assign(new Error(`syndication: HTTP ${fail[id]}`), { status: fail[id] });
    const parent = { 400: '300', 300: '200', 200: '100' }[id];
    return {
      __typename: 'Tweet',
      id_str: id,
      text: `post ${id}`,
      user: { name: `U${id}`, screen_name: `u${id}` },
      ...(parent
        ? { in_reply_to_status_id_str: parent, in_reply_to_screen_name: `u${parent}` }
        : {}),
    };
  };
const deepReply = () => ({
  type: 'post',
  author: { name: 'U400', handle: '@u400' },
  sourceUrl: 'https://x.com/u400/status/400',
  exportedAt: '2026-10-19T00:00:00Z',
  blocks: [{ kind: 'paragraph', html: 'post 400' }],
});

await checkAsync('reply context walks the whole conversation above, oldest first', async () => {
  const model = deepReply();
  await engine.enrichReplyContextViaSyndication(model, null, conversationFetch());
  const cards = model.blocks.filter((b) => b.replyContext);
  assert.deepEqual(
    cards.map((b) => b.sourceUrl),
    [
      'https://x.com/u100/status/100',
      'https://x.com/u200/status/200',
      'https://x.com/u300/status/300',
    ]
  );
  assert.equal(model.blocks[3].kind, 'paragraph', 'the exported post follows its ancestors');
  const html = engine.assembleHtml(model);
  assert.equal((html.match(/Earlier in the conversation/g) || []).length, 2);
  assert.equal((html.match(/In reply to/g) || []).length, 1, 'only the direct parent');
  const md = engine.renderLlmMarkdown(model);
  ['Reply Context Post 1', 'Reply Context Post 2', 'Reply Context Post 3'].forEach((label) =>
    assert.ok(md.includes(label), label)
  );
  assert.match(md, /Status: COMPLETE/);
});

await checkAsync(
  'reply context stops at the cap with a link onward, not a capture gap',
  async () => {
    const model = deepReply();
    await engine.enrichReplyContextViaSyndication(model, null, conversationFetch(), {
      maxDepth: 2,
    });
    assert.equal(model.blocks[0].kind, 'reply-context-note');
    assert.deepEqual(
      model.blocks.filter((b) => b.replyContext && b.kind === 'quote').map((b) => b.sourceUrl),
      ['https://x.com/u200/status/200', 'https://x.com/u300/status/300']
    );
    const html = engine.assembleHtml(model);
    assert.match(html, /x\.com\/i\/status\/100/, 'the note links to the next post up');
    const md = engine.renderLlmMarkdown(model);
    assert.match(md, /Earlier conversation/);
    assert.match(md, /Status: COMPLETE/, 'context the post does not contain is not a gap');
  }
);

await checkAsync('a failed fetch mid-conversation ends the walk honestly', async () => {
  const model = deepReply();
  await engine.enrichReplyContextViaSyndication(model, null, conversationFetch({ 200: 500 }));
  assert.equal(model.blocks[0].kind, 'quote-tombstone');
  assert.match(model.blocks[0].notice, /could not be fetched/);
  assert.match(model.blocks[0].notice, /@u200/);
  assert.equal(model.blocks[1].sourceUrl, 'https://x.com/u300/status/300');
});

// #98: the walk used to stop without a trace in both of these.
await checkAsync('a failed root fetch says the conversation was not checked', async () => {
  const model = deepReply();
  await engine.enrichReplyContextViaSyndication(model, null, conversationFetch({ 400: 503 }));
  assert.equal(model.blocks[0].kind, 'reply-context-note');
  const md = engine.renderLlmMarkdown(model);
  assert.match(md, /could not check whether this post replies to another/i);
  assert.match(md, /Status: COMPLETE/, 'an unanswered check is a note, not a gap');
});

await checkAsync(
  'an ancestor shown from the slim inline copy says its media may be missing',
  async () => {
    const model = deepReply();
    const base = conversationFetch({ 300: 500 });
    await engine.enrichReplyContextViaSyndication(model, null, async (id) => {
      const data = await base(id);
      // The reply's own payload carries a slim copy of its parent, without media.
      if (id === '400') {
        data.parent = {
          id_str: '300',
          text: 'post 300',
          user: { name: 'U300', screen_name: 'u300' },
          in_reply_to_status_id_str: '200',
          in_reply_to_screen_name: 'u200',
        };
      }
      return data;
    });
    const cards = model.blocks.filter((b) => b.kind === 'quote' && b.replyContext);
    assert.deepEqual(
      cards.map((b) => b.sourceUrl),
      [
        'https://x.com/u100/status/100',
        'https://x.com/u200/status/200',
        'https://x.com/u300/status/300',
      ],
      'the walk continues past the slim copy'
    );
    const card300 = cards[2];
    const note = (card300.blocks || []).find((b) => b.kind === 'reply-context-note');
    assert.ok(note, 'the card built from the slim copy carries a note');
    assert.match(engine.renderLlmMarkdown(model), /without its media/i);
  }
);

// #99: a post whose syndication cross-check failed used to leave no trace, though that
// check is what recovers media and quotes that never mounted in the DOM.
await checkAsync('a failed syndication cross-check is a note in the capture', async () => {
  const fail = (status) => async () => {
    throw Object.assign(new Error(`syndication: HTTP ${status}`), { status });
  };
  const focused = deepReply();
  await engine.enrichFocusedPostViaSyndication(focused, null, fail(429), () => null);
  let md = engine.renderLlmMarkdown(focused);
  assert.match(md, /Status: COMPLETE/, 'unverified is not the same as missing');
  assert.match(
    mdSection(md, 'Capture Summary'),
    /post 400.*X did not answer \(syndication: HTTP 429\)/i
  );

  const thread = {
    ...deepReply(),
    blocks: [
      { kind: 'thread-marker', statusId: '300', sourceUrl: 'https://x.com/u400/status/300' },
      { kind: 'paragraph', html: 'post 300' },
      { kind: 'thread-marker', statusId: '400', sourceUrl: 'https://x.com/u400/status/400' },
      { kind: 'paragraph', html: 'post 400' },
    ],
    thread: { capturedPosts: 2 },
  };
  await engine.enrichThreadViaSyndication(
    thread,
    null,
    async (id) => (id === '300' ? fail(404)() : conversationFetch()(id)),
    () => null
  );
  md = engine.renderLlmMarkdown(thread);
  assert.match(mdSection(md, 'Capture Summary'), /post 300.*not available/i);
  assert.doesNotMatch(mdSection(md, 'Capture Summary'), /post 400 could not/i);
});

await checkAsync('a quote whose own cross-check failed says so', async () => {
  const previous = global.GM_xmlhttpRequest;
  global.GM_xmlhttpRequest = (options) =>
    options.onload({ status: 404, responseText: '', response: '', responseHeaders: '' });
  try {
    const model = {
      ...deepReply(),
      blocks: [
        { kind: 'paragraph', html: 'post 400' },
        {
          kind: 'quote',
          author: { name: 'Q', handle: '@q' },
          sourceUrl: 'https://x.com/q/status/2111000000000000777',
          blocks: [{ kind: 'paragraph', html: 'Quoted text from the page.' }],
        },
      ],
    };
    await engine.enrichQuotesViaSyndication(model, null);
    assert.match(
      mdSection(engine.renderLlmMarkdown(model), 'Capture Summary'),
      /post 2111000000000000777 is not available/i
    );
  } finally {
    global.GM_xmlhttpRequest = previous;
  }
});

await checkAsync('reply context sits right above the exported post inside a thread', async () => {
  // The thread holds 200 and the exported post 400; 300 sits between them in the
  // conversation, so its card belongs after post 200 and before 400.
  const model = {
    type: 'post',
    sourceUrl: 'https://x.com/u400/status/400',
    blocks: [
      { kind: 'thread-marker', statusId: '200', sourceUrl: 'https://x.com/u200/status/200' },
      { kind: 'paragraph', html: 'post 200' },
      { kind: 'thread-marker', statusId: '400', sourceUrl: 'https://x.com/u400/status/400' },
      { kind: 'paragraph', html: 'post 400' },
    ],
    thread: { capturedPosts: 2 },
  };
  await engine.enrichReplyContextViaSyndication(model, null, conversationFetch());
  assert.deepEqual(
    model.blocks.map((b) => b.statusId || (b.replyContext && b.sourceUrl) || b.html),
    ['200', 'post 200', 'https://x.com/u300/status/300', '400', 'post 400'],
    'the 300 card must come after post 200, which it replies to'
  );
});

check('extension controller accepts the replyContext preference', () => {
  const changed = engine.extensionControllerMessage({
    type: 'sourcecapsule:controller',
    version: 1,
    action: 'set-preference',
    value: { key: 'replyContext', value: false },
  });
  assert.equal(changed.ok, true);
  assert.equal(changed.prefs.replyContext, false);
  engine.extensionControllerMessage({
    type: 'sourcecapsule:controller',
    version: 1,
    action: 'set-preference',
    value: { key: 'replyContext', value: true },
  });
});

// ---------------------------------------------------------------------------
// Reply ARCHIVE (not the inventory auditor).
//
// The deliverable is the replies themselves: full text, author, timestamp,
// hierarchy, and media LINKS (never downloaded bytes — a 1,000-reply thread
// would be gigabytes). These checks exist because an earlier iteration
// persisted only reply IDs and silently discarded the text; every assertion
// below is about content SURVIVING storage, re-runs, and cross-surface merges.
// ---------------------------------------------------------------------------

check('DOM reply record carries text, author, timestamp, and media links', () => {
  const replyDom = new JSDOM(
    `<!doctype html><html><body>
      <article data-testid="tweet">
        <div data-testid="User-Name"><a href="/replier"><span>Reply Person</span></a><a href="/replier"><span>@replier</span></a></div>
        <div data-testid="tweetText">Reply body that must survive.</div>
        <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/AAA?format=jpg&name=small"></div>
        <div data-testid="videoPlayer"><video poster="https://pbs.twimg.com/ext_tw_video_thumb/BBB/img/CCC.jpg"></video></div>
        <a href="/replier/status/2000000000000000042"><time datetime="2026-08-11T09:30:00.000Z">Aug 11</time></a>
      </article>
    </body></html>`,
    { url: 'https://x.com/search?q=conversation_id%3A2000000000000000000&f=live' }
  );
  const priorWindow = global.window;
  global.window = replyDom.window;
  global.document = replyDom.window.document;
  global.Node = replyDom.window.Node;
  global.location = replyDom.window.location;
  try {
    const record = engine.replyProbeTweetRecord(
      replyDom.window.document.querySelector('article[data-testid="tweet"]')
    );
    assert.equal(record.id, '2000000000000000042');
    assert.equal(record.handle, 'replier');
    assert.equal(record.displayName, 'Reply Person');
    assert.equal(record.text, 'Reply body that must survive.');
    assert.equal(record.createdAt, '2026-08-11T09:30:00.000Z');
    // Media is captured as LINKS ONLY, at full resolution where X exposes it.
    const kinds = record.mediaLinks.map((media) => media.type).sort();
    assert.deepEqual(kinds, ['image', 'video-poster']);
    assert.match(
      record.mediaLinks.find((media) => media.type === 'image').url,
      /name=(orig|large)/
    );
  } finally {
    global.window = priorWindow;
    global.document = priorWindow.document;
    global.Node = priorWindow.Node;
    global.location = priorWindow.location;
  }
});

check('captured GraphQL replies carry full text, parent id, and media links', () => {
  const rootStatusId = '2000000000000000000';
  const body = JSON.stringify({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            entries: [
              {
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '2000000000000000101',
                        core: {
                          user_results: {
                            result: {
                              legacy: { screen_name: 'deepreplier', name: 'Deep Replier' },
                            },
                          },
                        },
                        note_tweet: {
                          note_tweet_results: {
                            result: {
                              text: 'A very long reply that X only delivers in note form.',
                            },
                          },
                        },
                        legacy: {
                          conversation_id_str: rootStatusId,
                          created_at: 'Tue Aug 11 09:30:00 +0000 2026',
                          in_reply_to_status_id_str: '2000000000000000042',
                          full_text: 'A very long reply that X only deliver…',
                          extended_entities: {
                            media: [
                              {
                                type: 'photo',
                                media_url_https: 'https://pbs.twimg.com/media/DDD.jpg',
                                expanded_url:
                                  'https://x.com/deepreplier/status/2000000000000000101/photo/1',
                              },
                              {
                                type: 'video',
                                media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/EEE.jpg',
                                video_info: {
                                  variants: [
                                    {
                                      bitrate: 832000,
                                      content_type: 'video/mp4',
                                      url: 'https://video.twimg.com/low.mp4',
                                    },
                                    {
                                      bitrate: 2176000,
                                      content_type: 'video/mp4',
                                      url: 'https://video.twimg.com/high.mp4',
                                    },
                                  ],
                                },
                              },
                            ],
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  });
  const [record] = engine
    .searchTimelineReplyRecordsFromCapturedBody(body)
    .filter((entry) => entry.id === '2000000000000000101');
  assert.ok(record, 'expected the reply to be harvested from the GraphQL body');
  assert.equal(record.conversationId, rootStatusId);
  assert.equal(record.parentId, '2000000000000000042');
  assert.equal(record.displayName, 'Deep Replier');
  assert.equal(record.createdAt, '2026-08-11T09:30:00.000Z');
  // note_tweet is the authoritative full text; the truncated legacy preview must lose.
  assert.equal(record.text, 'A very long reply that X only delivers in note form.');
  assert.equal(record.truncated, false);
  const video = record.mediaLinks.find((media) => media.type === 'video');
  assert.equal(video.url, 'https://video.twimg.com/high.mp4', 'highest bitrate variant wins');
  assert.equal(video.poster, 'https://pbs.twimg.com/ext_tw_video_thumb/EEE.jpg');
  assert.ok(record.mediaLinks.some((media) => media.type === 'image'));
});

check('archive merge never loses reply text across surfaces or repeated runs', () => {
  const withText = {
    id: '2000000000000000101',
    handle: 'replier',
    displayName: 'Reply Person',
    text: 'The only copy of this sentence.',
    createdAt: '2026-08-11T09:30:00.000Z',
    parentId: '2000000000000000000',
    mediaLinks: [{ type: 'image', url: 'https://pbs.twimg.com/media/AAA?format=jpg&name=orig' }],
    provenance: 'dom-observed',
    discoveredSurfaces: ['latest'],
  };
  // A later surface re-sights the same reply but X renders it collapsed/empty.
  const withoutText = {
    id: '2000000000000000101',
    handle: 'replier',
    text: '',
    mediaLinks: [],
    provenance: 'network-confirmed',
    discoveredSurfaces: ['top'],
  };
  const merged = engine.mergeReplyArchiveRecords([withText], [withoutText]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].text, 'The only copy of this sentence.', 'text must not be blanked');
  assert.equal(merged[0].createdAt, '2026-08-11T09:30:00.000Z');
  assert.equal(merged[0].parentId, '2000000000000000000');
  assert.equal(merged[0].mediaLinks.length, 1, 'media links must not be blanked');
  assert.deepEqual(merged[0].discoveredSurfaces, ['latest', 'top']);
  assert.equal(merged[0].provenance, 'network-confirmed+dom');

  // Idempotence: replaying the identical merge must not duplicate or degrade.
  const replayed = engine.mergeReplyArchiveRecords(merged, [withoutText, withText]);
  assert.equal(replayed.length, 1);
  assert.equal(replayed[0].text, 'The only copy of this sentence.');
  assert.equal(replayed[0].mediaLinks.length, 1);

  // A longer text for the same id wins (truncated preview -> full note text).
  const fuller = engine.mergeReplyArchiveRecords(merged, [
    { id: '2000000000000000101', text: 'The only copy of this sentence. Now with the rest of it.' },
  ]);
  assert.match(fuller[0].text, /Now with the rest of it\.$/);
});

await checkAsync(
  'reply archive store round-trips full content and reports write failures',
  async () => {
    const memory = new Map();
    const store = engine.createReplyArchiveStore({
      async get(key) {
        return memory.get(key) || null;
      },
      async set(key, value) {
        memory.set(key, value);
      },
      name: 'memory',
    });
    const rootStatusId = '2000000000000000000';
    await store.save(rootStatusId, [
      {
        id: '2000000000000000101',
        handle: 'replier',
        text: 'Round-tripped reply text.',
        mediaLinks: [
          { type: 'image', url: 'https://pbs.twimg.com/media/AAA?format=jpg&name=orig' },
        ],
        discoveredSurfaces: ['latest'],
      },
    ]);
    await store.save(rootStatusId, [
      {
        id: '2000000000000000102',
        handle: 'other',
        text: 'Second run reply.',
        discoveredSurfaces: ['top'],
      },
    ]);
    const loaded = await store.load(rootStatusId);
    assert.equal(loaded.records.length, 2, 'a second run must merge, not replace');
    const first = loaded.records.find((record) => record.id === '2000000000000000101');
    assert.equal(first.text, 'Round-tripped reply text.');
    assert.equal(first.mediaLinks.length, 1);
    assert.equal(loaded.storageError, '');

    // Silent-failure guard: a failing backend must surface, not swallow.
    const broken = engine.createReplyArchiveStore({
      async get() {
        return null;
      },
      async set() {
        throw new Error('QuotaExceededError');
      },
      name: 'broken',
    });
    const saved = await broken.save(rootStatusId, [{ id: '2000000000000000103', text: 'x' }]);
    assert.equal(saved.ok, false);
    assert.match(saved.storageError, /QuotaExceeded/);
  }
);

await checkAsync(
  'a failed archive write is carried into the next save of the same pass, and reported',
  async () => {
    const memory = new Map();
    let writes = 0;
    const store = engine.createReplyArchiveStore({
      async get(key) {
        return memory.get(key) || null;
      },
      async set(key, value) {
        writes += 1;
        if (writes === 1) throw new Error('QuotaExceededError');
        memory.set(key, value);
      },
      name: 'flaky',
    });
    const rootStatusId = '2000000000000000000';
    const writer = engine.createReplyProbeArchiveWriter(store, rootStatusId);
    const first = await writer.save([{ id: '2000000000000000201', text: 'Captured pass one.' }]);
    assert.equal(first.ok, false);
    const second = await writer.save([{ id: '2000000000000000202', text: 'Seeded later.' }]);
    assert.equal(second.ok, true);
    const stored = await store.load(rootStatusId);
    assert.deepEqual(stored.records.map((record) => record.id).sort(), [
      '2000000000000000201',
      '2000000000000000202',
    ]);
    assert.equal(stored.records[0].text.length > 0, true);
    assert.match(writer.errors.join(';'), /QuotaExceeded/, 'the earlier failure is not lost');
  }
);

await checkAsync(
  'reply archive save never overwrites a stored archive it failed to read',
  async () => {
    const memory = new Map();
    let failReads = false;
    const store = engine.createReplyArchiveStore({
      async get(key) {
        if (failReads) throw new Error('transient read failure');
        return memory.get(key) || null;
      },
      async set(key, value) {
        memory.set(key, value);
      },
      name: 'flaky',
    });
    const root = '2000000000000000000';
    await store.save(root, [{ id: '2000000000000000101', text: 'Earlier archived reply.' }]);
    failReads = true;
    const saved = await store.save(root, [{ id: '2000000000000000102', text: 'New pass.' }]);
    assert.equal(saved.ok, false);
    assert.match(saved.storageError, /transient read failure/);
    failReads = false;
    const loaded = await store.load(root);
    assert.equal(loaded.records.length, 1, 'the stored archive must be untouched');
    assert.equal(loaded.records[0].id, '2000000000000000101');
  }
);

check('reply archive exports the actual replies, threaded, with media links', () => {
  const archive = engine.buildReplyArchive({
    rootStatusId: '2000000000000000000',
    rootPost: { handle: 'author', url: 'https://x.com/author/status/2000000000000000000' },
    records: [
      {
        id: '2000000000000000101',
        handle: 'replier',
        displayName: 'Reply Person',
        url: 'https://x.com/replier/status/2000000000000000101',
        text: 'Top level reply text.',
        createdAt: '2026-08-11T09:30:00.000Z',
        parentId: '2000000000000000000',
        mediaLinks: [
          { type: 'image', url: 'https://pbs.twimg.com/media/AAA?format=jpg&name=orig' },
        ],
        discoveredSurfaces: ['latest'],
        provenance: 'dom-observed',
      },
      {
        id: '2000000000000000102',
        handle: 'nested',
        url: 'https://x.com/nested/status/2000000000000000102',
        text: 'Nested answer, comma, "quoted".',
        createdAt: '2026-08-11T10:00:00.000Z',
        parentId: '2000000000000000101',
        mediaLinks: [],
        discoveredSurfaces: ['top'],
        provenance: 'network-confirmed',
      },
    ],
    gapReport: {
      knownGaps: [],
      knownConversationIds: 2,
      domObservedUnion: 2,
      surfaces: ['latest', 'top'],
    },
  });
  assert.equal(archive.replyCount, 2);

  const markdown = engine.renderReplyArchiveMarkdown(archive);
  assert.match(markdown, /Top level reply text\./);
  assert.match(markdown, /Nested answer/);
  assert.match(markdown, /pbs\.twimg\.com\/media\/AAA/);
  assert.match(markdown, /@replier/);
  assert.match(markdown, /2026-08-11/);
  // Hierarchy: the nested reply must render indented beneath its parent.
  assert.ok(
    markdown.indexOf('Top level reply text.') < markdown.indexOf('Nested answer'),
    'parent must precede child'
  );
  assert.match(markdown, /^\s+.*Nested answer/m, 'child reply must be indented');
  // The audit stays, demoted to a receipt.
  assert.match(markdown, /best effort/i);

  const csv = engine.replyArchiveCsv(archive);
  assert.match(csv, /reply_id/);
  assert.match(csv, /parent_id/);
  assert.match(csv, /media_links/);
  // Full text, not a 500-char preview column.
  assert.match(csv, /"Nested answer, comma, ""quoted""\."/);
});

check('reply archive CSV neutralises cells a spreadsheet would run as formulas', () => {
  const record = (id, text) => ({
    id,
    handle: 'replier',
    url: `https://x.com/replier/status/${id}`,
    text,
    parentId: '2000000000000000000',
    mediaLinks: [],
    discoveredSurfaces: ['latest'],
    provenance: 'dom-observed',
  });
  const archive = engine.buildReplyArchive({
    rootStatusId: '2000000000000000000',
    rootPost: { handle: 'author', url: 'https://x.com/author/status/2000000000000000000' },
    records: [
      record('2000000000000000301', '=HYPERLINK("http://example.test","x")'),
      record('2000000000000000302', '+1+1'),
      record('2000000000000000303', '-2+3'),
      record('2000000000000000304', '@SUM(A1)'),
      record('2000000000000000305', '\tTabbed'),
      record('2000000000000000306', 'Plain = text is untouched'),
    ],
    gapReport: { knownGaps: [], knownConversationIds: 6, domObservedUnion: 6, surfaces: [] },
  });
  const csv = engine.replyArchiveCsv(archive);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://example.test"",""x"")"`), 'formula is quoted text');
  assert.ok(csv.includes(",'+1+1,"));
  assert.ok(csv.includes(",'-2+3,"));
  assert.ok(csv.includes(",'@SUM(A1),"));
  assert.ok(csv.includes(",'\tTabbed,"));
  assert.ok(csv.includes(',Plain = text is untouched,'));
});

await checkAsync(
  'two probe runs on different surfaces accumulate reply text instead of replacing it',
  async () => {
    const rootStatusId = '2000000000000000000';
    const pageFor = (articles) =>
      `<!doctype html><html><body><div data-testid="primaryColumn">${articles}</div></body></html>`;
    const article = (id, handle, text) => `
      <article data-testid="tweet">
        <div data-testid="User-Name"><a href="/${handle}"><span>${handle} name</span></a><a href="/${handle}"><span>@${handle}</span></a></div>
        <div data-testid="tweetText">${text}</div>
        <a href="/${handle}/status/${id}"><time datetime="2026-08-11T09:0${id.slice(-1)}:00.000Z">Aug 11</time></a>
      </article>`;

    // "Latest" shows replies A and B.
    const latestDom = new JSDOM(
      pageFor(
        article('2000000000000000001', 'alpha', 'Reply ALPHA only ever appears on Latest.') +
          article('2000000000000000002', 'bravo', 'Reply BRAVO appears on both surfaces.')
      ),
      { url: `https://x.com/search?q=conversation_id%3A${rootStatusId}&f=live` }
    );
    // "Top" shows B (again) and C, and has dropped A entirely — the regression case.
    const topDom = new JSDOM(
      pageFor(
        article('2000000000000000002', 'bravo', 'Reply BRAVO appears on both surfaces.') +
          article('2000000000000000003', 'charlie', 'Reply CHARLIE only ever appears on Top.')
      ),
      { url: `https://x.com/search?q=conversation_id%3A${rootStatusId}` }
    );

    const priorWindow = global.window;
    const priorHistory = global.history;
    // Both runs must share ONE storage origin, or the test would prove nothing.
    const sharedStorage = latestDom.window.localStorage;
    sharedStorage.clear();

    const runOn = async (dom, surface) => {
      global.window = dom.window;
      global.document = dom.window.document;
      global.Node = dom.window.Node;
      global.location = dom.window.location;
      global.localStorage = sharedStorage;
      global.history = dom.window.history;
      // jsdom does not implement scrolling; the probe only needs it to be callable.
      const scroller = dom.window.document.documentElement;
      scroller.scrollTo = () => {};
      Object.defineProperty(scroller, 'scrollHeight', { value: 1000, configurable: true });
      Object.defineProperty(scroller, 'scrollTop', { value: 0, configurable: true });
      return engine.runReplyProbe(
        { rootStatusId, surface, expectedDisplayedReplies: 3, returnUrl: dom.window.location.href },
        { maxMs: 2500, idleMs: 0, tickMs: 5 }
      );
    };

    try {
      const latestResult = await runOn(latestDom, 'latest');
      assert.equal(latestResult.archiveStorageError, '', 'archive write must not fail silently');
      assert.equal(latestResult.archivedReplies, 2);

      const topResult = await runOn(topDom, 'top');
      assert.equal(topResult.archiveStorageError, '');
      assert.equal(topResult.archivedReplies, 3, 'Top must ADD to the archive, not replace it');

      const stored = await engine.getReplyArchiveStore().load(rootStatusId);
      const byId = new Map(stored.records.map((record) => [record.id, record]));
      assert.equal(byId.size, 3);
      // The whole point: a reply that vanished from the second surface keeps its text.
      assert.match(byId.get('2000000000000000001').text, /Reply ALPHA/);
      assert.match(byId.get('2000000000000000003').text, /Reply CHARLIE/);
      assert.deepEqual(byId.get('2000000000000000002').discoveredSurfaces, ['latest', 'top']);

      const archive = engine.buildReplyArchive({
        rootStatusId,
        records: stored.records,
        gapReport: null,
      });
      const markdown = engine.renderReplyArchiveMarkdown(archive);
      assert.match(markdown, /Reply ALPHA/);
      assert.match(markdown, /Reply BRAVO/);
      assert.match(markdown, /Reply CHARLIE/);
      assert.match(engine.replyArchiveCsv(archive), /Reply CHARLIE/);
    } finally {
      global.window = priorWindow;
      global.document = priorWindow.document;
      global.Node = priorWindow.Node;
      global.location = priorWindow.location;
      global.localStorage = priorWindow.localStorage;
      global.history = priorHistory;
    }
  }
);

await checkAsync('syndication recovers replies X confirmed but never rendered', async () => {
  const records = [
    // Known from the GraphQL payload, but X never rendered it: no text yet.
    {
      id: '2000000000000000001',
      text: '',
      discoveredSurfaces: ['top'],
      provenance: 'network-confirmed',
    },
    // Already complete — must NOT trigger a fetch.
    { id: '2000000000000000002', text: 'Already captured.', discoveredSurfaces: ['latest'] },
    // Deleted or protected: 404 is authoritative and must be recorded honestly.
    { id: '2000000000000000003', text: '', discoveredSurfaces: ['top'] },
  ];
  const calls = [];
  const outcome = await engine.enrichReplyArchiveViaSyndication(records, async (id) => {
    calls.push(id);
    if (id === '2000000000000000003') {
      const error = new Error('syndication: HTTP 404');
      error.status = 404;
      throw error;
    }
    return {
      id_str: id,
      text: 'Recovered from syndication.',
      created_at: '2026-08-11T09:30:00.000Z',
      user: { screen_name: 'ghost', name: 'Ghost Replier' },
      in_reply_to_status_id_str: '2000000000000000000',
      mediaDetails: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/FFF.jpg' }],
    };
  });
  assert.deepEqual(calls.sort(), ['2000000000000000001', '2000000000000000003']);
  const byId = new Map(outcome.records.map((record) => [record.id, record]));
  assert.equal(byId.get('2000000000000000001').text, 'Recovered from syndication.');
  assert.equal(byId.get('2000000000000000001').handle, 'ghost');
  assert.equal(byId.get('2000000000000000001').displayName, 'Ghost Replier');
  assert.equal(byId.get('2000000000000000001').createdAt, '2026-08-11T09:30:00.000Z');
  assert.equal(byId.get('2000000000000000001').parentId, '2000000000000000000');
  assert.equal(byId.get('2000000000000000001').mediaLinks.length, 1);
  assert.equal(byId.get('2000000000000000001').provenance, 'network-confirmed+syndication');
  assert.equal(byId.get('2000000000000000002').text, 'Already captured.');
  assert.equal(byId.get('2000000000000000003').unavailable, true);
  assert.match(byId.get('2000000000000000003').unavailableReason, /404/);
  assert.equal(outcome.recovered, 1);
  assert.equal(outcome.unavailable, 1);
  assert.equal(outcome.attempted, 2);
});

await checkAsync(
  'syndication reply recovery flags note previews, keeps line breaks, and records tombstones',
  async () => {
    const records = [
      { id: '2000000000000000011', text: '', discoveredSurfaces: ['top'] },
      { id: '2000000000000000012', text: '', discoveredSurfaces: ['top'] },
    ];
    const outcome = await engine.enrichReplyArchiveViaSyndication(records, async (id) =>
      id === '2000000000000000011'
        ? {
            id_str: id,
            text: 'First line\n\nSecond line',
            note_tweet: { id: 'note' },
            user: { screen_name: 'ghost' },
          }
        : {
            __typename: 'TweetTombstone',
            tombstone: { text: { text: 'This post is unavailable' } },
          }
    );
    const byId = new Map(outcome.records.map((record) => [record.id, record]));
    assert.equal(byId.get('2000000000000000011').truncated, true);
    assert.equal(byId.get('2000000000000000011').text, 'First line\n\nSecond line');
    assert.equal(byId.get('2000000000000000012').unavailable, true);
    assert.match(byId.get('2000000000000000012').unavailableReason, /Tombstone/);
    assert.equal(outcome.unavailable, 1);
    assert.equal(outcome.recovered, 1);
  }
);

// Regression (#129): X answers the by-id lookup with 403 since December 2026.
await checkAsync(
  'reply recovery uses posts X already sent and stops asking once refused',
  async () => {
    const id = (n) => `21000000000000005${String(n).padStart(2, '0')}`;
    const tweet = (n, extra) => ({
      __typename: 'Tweet',
      __isTweetResult: 'Tweet',
      rest_id: id(n),
      core: { user_results: { result: { core: { screen_name: 'replier', name: 'Replier' } } } },
      details: { full_text: 'Preview of the reply', created_at_ms: 1798000000000 },
      reply_to_results: { rest_id: id(99) },
      ...extra,
    });
    const long = 'The whole long reply, not the preview.';
    engine.handleNetworkCapturePayload({
      source: 'SourceCapsule:network-capture',
      type: 'response',
      transport: 'fetch:test',
      url: 'https://api.x.com/graphql/x/TweetDetail',
      body: JSON.stringify({
        data: [
          tweet(20),
          tweet(21, { note_tweet: { note_tweet_results: { result: { text: long } } } }),
        ],
      }),
    });
    const records = Array.from({ length: 22 }, (_, n) => ({ id: id(n), text: '' }));
    const calls = [];
    const outcome = await engine.enrichReplyArchiveViaSyndication(
      records,
      async (asked) => {
        calls.push(asked);
        throw Object.assign(new Error('syndication: HTTP 403'), { status: 403 });
      },
      { concurrency: 1 }
    );
    const byId = new Map(outcome.records.map((record) => [record.id, record]));
    assert.equal(byId.get(id(20)).text, 'Preview of the reply');
    assert.equal(byId.get(id(20)).parentId, id(99));
    assert.equal(byId.get(id(20)).provenance, 'network-confirmed');
    assert.equal(byId.get(id(21)).text, long);
    assert.equal(byId.get(id(21)).truncated, false);
    assert.equal(calls.length, 3, 'three refusals in a row end the asking');
    assert.equal(outcome.recovered, 2);
    assert.equal(outcome.unavailable, 0, 'a refusal never means the reply is gone');
    assert.equal(outcome.refused, 20);
    assert.equal(outcome.errors.length, 1, 'one line for the refusal, not one per reply');
    assert.match(engine.replyRecoverySummary(outcome), /20 replies have no text/);
    assert.match(engine.replyRecoverySummary(outcome), /Recovered 2 /);
  }
);

// Regression: found on live X, invisible to every fixture test above.
//
// The `sourcecapsule` IndexedDB is SHARED — the library root folder handle already
// lives in it under `handles`, created at version 1. The first implementation opened
// at a hard-coded version 1, so on any existing install onupgradeneeded never fired,
// the `reply-archive` store was never created, and every single archive write failed
// with NotFoundError. jsdom has no IndexedDB, so the suite silently exercised the
// localStorage fallback instead. Hence this hand-rolled fake.
function fakeIndexedDbFactory(initialStores = ['handles'], initialVersion = 1) {
  const state = {
    version: initialVersion,
    stores: new Map(initialStores.map((n) => [n, new Map()])),
  };
  const makeDb = () => ({
    get version() {
      return state.version;
    },
    objectStoreNames: {
      contains: (name) => state.stores.has(name),
    },
    createObjectStore(name) {
      if (!state.stores.has(name)) state.stores.set(name, new Map());
    },
    close() {},
    transaction(names) {
      const list = Array.isArray(names) ? names : [names];
      list.forEach((name) => {
        if (!state.stores.has(name)) {
          const error = new Error(`One of the specified object stores was not found.`);
          error.name = 'NotFoundError';
          throw error;
        }
      });
      const tx = { error: null, oncomplete: null, onabort: null, onerror: null };
      tx.objectStore = (name) => {
        const map = state.stores.get(name);
        return {
          get(key) {
            const request = { result: map.get(key) };
            queueMicrotask(() => tx.oncomplete && tx.oncomplete());
            return request;
          },
          put(value, key) {
            map.set(key, value);
            const request = { result: key };
            queueMicrotask(() => tx.oncomplete && tx.oncomplete());
            return request;
          },
        };
      };
      return tx;
    },
  });
  return {
    state,
    open(_name, version) {
      const request = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null };
      queueMicrotask(() => {
        if (version && version < state.version) {
          // Real IndexedDB refuses to open below the stored version.
          const error = new Error('The requested version is less than the existing version.');
          error.name = 'VersionError';
          request.error = error;
          if (request.onerror) request.onerror();
          return;
        }
        if (version && version > state.version) {
          state.version = version;
          request.result = makeDb();
          if (request.onupgradeneeded) request.onupgradeneeded();
        } else {
          request.result = makeDb();
        }
        if (request.onsuccess) request.onsuccess();
      });
      return request;
    },
  };
}

await checkAsync(
  'archive IndexedDB store is created alongside the existing handles store',
  async () => {
    const factory = fakeIndexedDbFactory(['handles'], 1);
    const backend = engine.indexedDbReplyArchiveBackend(factory);
    assert.ok(backend, 'backend must be built from the injected factory');
    const store = engine.createReplyArchiveStore(backend);
    const saved = await store.save('2000000000000000000', [
      { id: '2000000000000000101', handle: 'replier', text: 'Survives a shared database.' },
    ]);
    assert.equal(saved.storageError, '', 'writing must not fail on an existing v1 database');
    assert.equal(saved.ok, true);
    assert.equal(saved.backend, 'indexeddb');
    // The pre-existing library-root store must survive the version bump.
    assert.equal(factory.state.stores.has('handles'), true);
    assert.equal(factory.state.stores.has('reply-archive'), true);
    assert.equal(factory.state.version, 2, 'store creation requires a version bump');

    const loaded = await store.load('2000000000000000000');
    assert.equal(loaded.storageError, '');
    assert.equal(loaded.records.length, 1);
    assert.equal(loaded.records[0].text, 'Survives a shared database.');

    // Once the store exists, no further version bump should happen.
    await store.save('2000000000000000000', [{ id: '2000000000000000102', text: 'Second write.' }]);
    assert.equal(factory.state.version, 2);
    assert.equal((await store.load('2000000000000000000')).records.length, 2);
  }
);

await checkAsync(
  'library handle store and reply archive share one IndexedDB opener, in either order',
  async () => {
    // Reply archive first bumps v1 -> v2; the library opener must still open afterwards.
    const factory = fakeIndexedDbFactory(['handles'], 1);
    const store = engine.createReplyArchiveStore(engine.indexedDbReplyArchiveBackend(factory));
    await store.save('2000000000000000000', [{ id: '2000000000000000101', text: 'x' }]);
    assert.equal(factory.state.version, 2);
    const db = await engine.openSharedIdb(factory);
    assert.equal(db.objectStoreNames.contains('handles'), true);
    assert.equal(factory.state.version, 2, 'opening must not downgrade or re-bump');

    // A fresh install gets both stores in a single upgrade.
    const fresh = fakeIndexedDbFactory([], 0);
    await engine.openSharedIdb(fresh);
    assert.equal(fresh.state.stores.has('handles'), true);
    assert.equal(fresh.state.stores.has('reply-archive'), true);

    // An install already past v2 with only `handles` upgrades once and keeps working.
    const old = fakeIndexedDbFactory(['handles'], 5);
    await engine.openSharedIdb(old);
    assert.equal(old.state.version, 6);
    assert.equal(old.state.stores.has('reply-archive'), true);
    await engine.openSharedIdb(old);
    assert.equal(old.state.version, 6);
  }
);

// Three more defects found only by running against live X on 2026-08-17.
check('reply author is read from the current X user shape (core.screen_name)', () => {
  const rootStatusId = '2000000000000000000';
  // Live capture returned an EMPTY handle for all 37 replies: X now carries
  // screen_name/name on `user_results.result.core`, not on the user's `legacy`.
  const modernShape = JSON.stringify({
    rest_id: '2000000000000000201',
    core: {
      user_results: {
        result: { core: { screen_name: 'modern_user', name: 'Modern User' }, legacy: {} },
      },
    },
    legacy: { conversation_id_str: rootStatusId, full_text: 'Reply from the new user shape.' },
  });
  const [modern] = engine.searchTimelineReplyRecordsFromCapturedBody(modernShape);
  assert.equal(modern.handle, 'modern_user');
  assert.equal(modern.displayName, 'Modern User');
  assert.equal(modern.url, 'https://x.com/modern_user/status/2000000000000000201');

  // The older shape must keep working — X has not removed it everywhere.
  const legacyShape = JSON.stringify({
    rest_id: '2000000000000000202',
    core: {
      user_results: { result: { legacy: { screen_name: 'legacy_user', name: 'Legacy User' } } },
    },
    legacy: { conversation_id_str: rootStatusId, full_text: 'Reply from the old user shape.' },
  });
  const [old] = engine.searchTimelineReplyRecordsFromCapturedBody(legacyShape);
  assert.equal(old.handle, 'legacy_user');
  assert.equal(old.displayName, 'Legacy User');
});

check('the root post is never archived as a reply to itself', () => {
  const rootStatusId = '2000000000000000000';
  const archive = engine.buildReplyArchive({
    rootStatusId,
    records: [
      // The root arrives in the GraphQL payload carrying its own conversation id.
      { id: rootStatusId, handle: 'author', text: 'The original post body.' },
      { id: '2000000000000000101', handle: 'replier', text: 'An actual reply.' },
    ],
  });
  assert.equal(archive.replyCount, 1);
  assert.equal(archive.records[0].id, '2000000000000000101');
  assert.ok(!engine.renderReplyArchiveMarkdown(archive).includes('The original post body.'));
});

await checkAsync('a slow-rendering conversation is not reported as no-results', async () => {
  const rootStatusId = '2000000000000000000';
  // Live failure: X had rendered nothing when the 12s idle window elapsed, so a
  // healthy ~1,000-reply conversation stopped as "no-results" after 12 seconds.
  const dom = new JSDOM(
    `<!doctype html><html><body><div data-testid="primaryColumn"></div></body></html>`,
    {
      url: `https://x.com/search?q=conversation_id%3A${rootStatusId}&f=live`,
    }
  );
  const priorWindow = global.window;
  const priorHistory = global.history;
  global.window = dom.window;
  global.document = dom.window.document;
  global.Node = dom.window.Node;
  global.location = dom.window.location;
  global.localStorage = dom.window.localStorage;
  global.history = dom.window.history;
  dom.window.document.documentElement.scrollTo = () => {};
  try {
    // Replies appear only after the idle window would have fired.
    setTimeout(() => {
      dom.window.document.querySelector('[data-testid="primaryColumn"]').innerHTML = `
        <article data-testid="tweet">
          <div data-testid="User-Name"><a href="/late"><span>Late</span></a><a href="/late"><span>@late</span></a></div>
          <div data-testid="tweetText">A reply that rendered late.</div>
          <a href="/late/status/2000000000000000501"><time datetime="2026-08-11T09:00:00.000Z">Aug 11</time></a>
        </article>`;
    }, 900);
    const result = await engine.runReplyProbe(
      { rootStatusId, surface: 'latest', expectedDisplayedReplies: 1 },
      { maxMs: 6000, idleMs: 0, tickMs: 40, emptyGraceMs: 4000, recoverGaps: false }
    );
    assert.notEqual(result.stopReason, 'no-results', 'must wait out the empty grace window');
    assert.equal(result.uniquePostsCaptured, 1);
    // The saved audit trail must record the archive outcome, not undefined.
    const savedResult = JSON.parse(
      dom.window.localStorage.getItem('sourcecapsule:reply-probe:last')
    );
    assert.equal(typeof savedResult.archivedReplies, 'number');
    assert.equal(savedResult.archiveStorageError, '');
  } finally {
    global.window = priorWindow;
    global.document = priorWindow.document;
    global.Node = priorWindow.Node;
    global.location = priorWindow.location;
    global.localStorage = priorWindow.localStorage;
    global.history = priorHistory;
  }
});

// Found running the Relevant surface against live X on 2026-08-17: the probe stopped
// after 13s with `no-results` on a ~1,000-reply conversation because the grace window
// only waited when the page had rendered NO tweet at all. On a focused post the root
// post always renders, so `maxVisibleTweets` is 1 from the first tick and the grace
// window could never apply to the one surface that needs it most.
await checkAsync('the root post alone does not count as replies having rendered', async () => {
  const rootStatusId = '2000000000000000000';
  const dom = new JSDOM(
    `<!doctype html><html><body><div data-testid="primaryColumn">
      <article data-testid="tweet">
        <div data-testid="User-Name"><a href="/author"><span>Author</span></a><a href="/author"><span>@author</span></a></div>
        <div data-testid="tweetText">The original post everyone is replying to.</div>
        <a href="/author/status/${rootStatusId}"><time datetime="2026-08-09T04:11:00.000Z">Aug 9</time></a>
      </article>
    </div></body></html>`,
    { url: `https://x.com/author/status/${rootStatusId}` }
  );
  const priorWindow = global.window;
  const priorHistory = global.history;
  global.window = dom.window;
  global.document = dom.window.document;
  global.Node = dom.window.Node;
  global.location = dom.window.location;
  global.localStorage = dom.window.localStorage;
  global.history = dom.window.history;
  dom.window.document.documentElement.scrollTo = () => {};
  try {
    // X renders the replies only after the idle window would have fired.
    setTimeout(() => {
      dom.window.document.querySelector('[data-testid="primaryColumn"]').insertAdjacentHTML(
        'beforeend',
        `<article data-testid="tweet">
          <div data-testid="User-Name"><a href="/late"><span>Late</span></a><a href="/late"><span>@late</span></a></div>
          <div data-testid="tweetText">A reply that rendered late.</div>
          <a href="/late/status/2000000000000000601"><time datetime="2026-08-09T05:00:00.000Z">Aug 9</time></a>
        </article>`
      );
    }, 900);
    // The live failure is the grace-window DECISION, taken while only the root post
    // has rendered. jsdom never settles scrollHeight, so the probe loop cannot reach
    // that branch here - assert the decision directly, then that the probe still
    // reports how many REPLIES it ever saw, which is what the decision reads.
    assert.equal(
      engine.replyProbeStillWarmingUp(0, 13000, 45000),
      true,
      'only the root post rendered: the probe must keep waiting, not stop at no-results'
    );
    assert.equal(
      engine.replyProbeStillWarmingUp(1, 13000, 45000),
      false,
      'once a reply has rendered, an idle page really is exhausted'
    );
    assert.equal(
      engine.replyProbeStillWarmingUp(0, 46000, 45000),
      false,
      'the grace window is bounded'
    );

    const result = await engine.runReplyProbe(
      { rootStatusId, surface: 'relevant', expectedDisplayedReplies: 1 },
      { maxMs: 2000, idleMs: 12000, tickMs: 40, emptyGraceMs: 1000, recoverGaps: false }
    );
    assert.equal(result.uniquePostsCaptured, 1, 'the late reply is captured, the root is not');
    assert.equal(result.maxVisibleTweets, 2, 'root + reply were both on screen');
    assert.equal(result.maxVisibleReplies, 1, 'but only one of them is a reply');
  } finally {
    global.window = priorWindow;
    global.document = priorWindow.document;
    global.Node = priorWindow.Node;
    global.location = priorWindow.location;
    global.localStorage = priorWindow.localStorage;
    global.history = priorHistory;
  }
});

// Measured live on 2026-12-24: X streams the replies into a hidden block outside the main
// column and reveals them on an animation frame, which a background tab never runs. The
// probe counted them as rendered, skipped its wait, and ended with nothing captured.
await checkAsync(
  'replies X has not revealed in a background tab keep the probe waiting (#130)',
  async () => {
    const rootStatusId = '2000000000000000000';
    const post = (handle, id, text) => `<article>
      <div data-testid="User-Name"><a href="/${handle}"><span>${handle}</span></a><a href="/${handle}"><span>@${handle}</span></a></div>
      <div lang="en">${text}</div>
      <a href="/${handle}/status/${id}">Aug 9</a>
    </article>`;
    const dom = new JSDOM(
      `<!doctype html><html><body><main>${post('author', rootStatusId, 'Root')}</main>
      <div hidden id="S:1">${post('streamed', '2000000000000000611', 'Streamed reply')}</div>
    </body></html>`,
      { url: `https://x.com/author/status/${rootStatusId}` }
    );
    const priorWindow = global.window;
    const priorHistory = global.history;
    const doc = dom.window.document;
    let visibility = 'hidden';
    Object.defineProperty(doc, 'visibilityState', { get: () => visibility });
    global.window = dom.window;
    global.document = doc;
    global.Node = dom.window.Node;
    global.location = dom.window.location;
    global.localStorage = dom.window.localStorage;
    global.history = dom.window.history;
    doc.documentElement.scrollTo = () => {};
    const reveal = setTimeout(() => {
      visibility = 'visible';
      doc.querySelector('main').append(...doc.getElementById('S:1').children);
    }, 6000);
    try {
      const result = await engine.runReplyProbe(
        { rootStatusId, surface: 'relevant', expectedDisplayedReplies: 1 },
        // The tab stays hidden for longer than the whole time limit.
        { maxMs: 5000, idleMs: 300, tickMs: 40, recoverGaps: false }
      );
      assert.equal(result.uniquePostsCaptured, 1);
      assert.equal(result.stopReason, 'pagination-idle');
      assert.ok(result.hiddenWaitMs > 3000, 'the wait is measured on the clock');
      assert.ok(result.hiddenMs >= result.hiddenWaitMs);
      assert.match(doc.body.textContent, /waited \d+s for this tab/);
    } finally {
      clearTimeout(reveal);
      global.window = priorWindow;
      global.document = priorWindow.document;
      global.Node = priorWindow.Node;
      global.location = priorWindow.location;
      global.localStorage = priorWindow.localStorage;
      global.history = priorHistory;
    }
  }
);

// Both found by reading the Markdown/CSV actually downloaded from the live archive
// on 2026-08-17 (72 real replies to 2086304269943419276).
check('reply text is stored decoded, not HTML-encoded', () => {
  const rootStatusId = '2000000000000000000';
  // Verbatim shape of a real reply that rendered as "Space company -&gt; Drones".
  const body = JSON.stringify({
    rest_id: '2000000000000000301',
    core: {
      user_results: { result: { core: { screen_name: 'matt', name: 'Matthew' } } },
    },
    legacy: {
      conversation_id_str: rootStatusId,
      full_text: 'Space company -&gt; Drones &amp; microgravity &lt;pharma&gt;',
    },
  });
  const [record] = engine.searchTimelineReplyRecordsFromCapturedBody(body);
  assert.equal(record.text, 'Space company -> Drones & microgravity <pharma>');
});

await checkAsync(
  'every known reply id without a body is recovered, not just the gaps',
  async () => {
    // Measured live 2026-08-17: the audit held 1,094 ids (1,087 of them DOM-observed,
    // with handle and permalink) while the archive held 79 bodies, because those ids
    // were seen in runs whose archive write never happened. Seeding only the 7
    // "network-only" gaps left ~1,000 recoverable replies untouched.
    const rootStatusId = '2000000000000000000';
    const gapReport = {
      inventory: [
        // Seen in the DOM by an earlier run: id and handle known, body never stored.
        {
          id: '2000000000000000801',
          handle: 'seen_earlier',
          url: 'https://x.com/seen_earlier/status/2000000000000000801',
          captureStatus: 'captured',
        },
        { id: '2000000000000000802', handle: 'also_seen', captureStatus: 'captured' },
        { id: '2000000000000000803', captureStatus: 'network-only' },
        // Already has a body, and the root itself: neither needs recovery.
        { id: '2000000000000000101', captureStatus: 'captured' },
        { id: rootStatusId, captureStatus: 'captured' },
      ],
      knownGaps: [{ id: '2000000000000000803', captureStatus: 'network-only' }],
    };
    const existing = [{ id: '2000000000000000101', text: 'Already captured.' }];
    const seeds = engine.replyArchiveGapSeeds(gapReport, rootStatusId, existing, 'top');
    assert.deepEqual(
      seeds.map((seed) => seed.id),
      ['2000000000000000801', '2000000000000000802', '2000000000000000803'],
      'DOM-observed ids without a body must be seeded too, not only network-only gaps'
    );
    assert.equal(seeds[0].handle, 'seen_earlier', 'what the audit knows is carried over');
    assert.equal(seeds[0].url, 'https://x.com/seen_earlier/status/2000000000000000801');
    assert.equal(seeds[1].url, 'https://x.com/i/web/status/2000000000000000802');
    assert.equal(engine.replyArchiveGapSeeds({}, rootStatusId, [], 'top').length, 0);

    // ...and recovery then fetches exactly those seeds, reporting progress as it goes.
    const progress = [];
    const recovery = await engine.enrichReplyArchiveViaSyndication(
      [...existing, ...seeds],
      async (id) => ({
        text: `Body for ${id}`,
        user: { screen_name: 'recovered', name: 'Recovered' },
        created_at: 'Sun Aug 09 04:11:50 +0000 2026',
      }),
      { concurrency: 2, onProgress: (update) => progress.push(update) }
    );
    assert.equal(recovery.attempted, 3);
    assert.equal(recovery.recovered, 3);
    assert.equal(recovery.skippedOverLimit, 0);
    assert.equal(progress.length, 3, 'each completion reports, so a long round never looks hung');
    assert.equal(progress[progress.length - 1].attempted, 3);
    assert.equal(recovery.records.length, 4);
    assert.ok(recovery.records.every((record) => String(record.text || '').trim()));
  }
);

await checkAsync(
  'a hidden tab is reported, never mistaken for an exhausted conversation',
  async () => {
    // Live 2026-08-17: a 752-reply conversation rendered exactly one article (the root)
    // for an entire run because the Brave window sat behind a save dialog. X does not
    // render replies into a hidden tab, so the probe scrolled an empty page and reported
    // zero DOM coverage as if the conversation were exhausted.
    const rootStatusId = '2000000000000000000';
    const dom = new JSDOM(
      `<!doctype html><html><body><div data-testid="primaryColumn"></div></body></html>`,
      { url: `https://x.com/author/status/${rootStatusId}` }
    );
    Object.defineProperty(dom.window.document, 'hidden', { value: true, configurable: true });
    Object.defineProperty(dom.window.document, 'visibilityState', {
      value: 'hidden',
      configurable: true,
    });
    const priorWindow = global.window;
    const priorHistory = global.history;
    global.window = dom.window;
    global.document = dom.window.document;
    global.Node = dom.window.Node;
    global.location = dom.window.location;
    global.localStorage = dom.window.localStorage;
    global.history = dom.window.history;
    dom.window.document.documentElement.scrollTo = () => {};
    try {
      const result = await engine.runReplyProbe(
        { rootStatusId, surface: 'relevant', expectedDisplayedReplies: 752 },
        {
          maxMs: 4000,
          topResetMs: 2000,
          hiddenWaitMaxMs: 1500,
          idleMs: 0,
          tickMs: 50,
          emptyGraceMs: 0,
          recoverGaps: false,
        }
      );
      assert.ok(result.hiddenMs > 0, 'time spent hidden must be recorded');
      assert.equal(
        result.stopReason,
        'hidden-tab',
        'a hidden tab that rendered nothing must never be reported as an empty conversation'
      );

      // ...but hiddenness ALONE must not stall a run that is working. Live, this tab
      // reports "hidden" while X renders replies into it, so pausing on the flag alone
      // blocked capture that was succeeding.
      dom.window.document.querySelector('[data-testid="primaryColumn"]').innerHTML = `
        <article data-testid="tweet">
          <div data-testid="User-Name"><a href="/r"><span>R</span></a><a href="/r"><span>@r</span></a></div>
          <div data-testid="tweetText">A reply rendered into a hidden tab.</div>
          <a href="/r/status/2000000000000001001"><time datetime="2026-08-09T05:00:00.000Z">Aug 9</time></a>
        </article>`;
      const working = await engine.runReplyProbe(
        { rootStatusId, surface: 'relevant', expectedDisplayedReplies: 752 },
        {
          maxMs: 4000,
          topResetMs: 2000,
          idleMs: 12000,
          tickMs: 50,
          emptyGraceMs: 0,
          recoverGaps: false,
        }
      );
      assert.equal(working.uniquePostsCaptured, 1, 'a hidden tab that renders must still capture');
      assert.ok(working.hiddenMs > 0, 'hidden time is still recorded as a diagnostic');
    } finally {
      global.window = priorWindow;
      global.document = priorWindow.document;
      global.Node = priorWindow.Node;
      global.location = priorWindow.location;
      global.localStorage = priorWindow.localStorage;
      global.history = priorHistory;
    }
  }
);

check('the receipt never lists a reply whose body is in the same file', () => {
  // Live 2026-08-17: recovery filled all 7 "known but uncaptured" replies, yet the
  // downloaded Markdown still listed those 7 as uncaptured - the gap report is built
  // before the recovery round.
  const rootStatusId = '2000000000000000000';
  const archive = engine.buildReplyArchive({
    rootStatusId,
    records: [
      { id: '2000000000000000901', handle: 'a', text: 'Recovered after the gap report.' },
      { id: '2000000000000000902', handle: 'b', text: '' },
    ],
    gapReport: {
      knownConversationIds: 2,
      knownGaps: [
        { id: '2000000000000000901', reason: 'missing-text' },
        { id: '2000000000000000902', reason: 'missing-text' },
      ],
    },
  });
  const markdown = engine.renderReplyArchiveMarkdown(archive);
  assert.ok(markdown.includes('Known but uncaptured (network-only) replies: 1'));
  assert.ok(markdown.includes('### Known but uncaptured replies (1)'));
  assert.ok(markdown.includes('- 2000000000000000902'));
  assert.ok(
    !markdown.includes('- 2000000000000000901 ·'),
    'a reply whose text is in this file must not be listed as uncaptured'
  );
});

check('archives captured before the decode fix still export as plain text', () => {
  // The merge invariant never overwrites stored text, so records captured before the
  // capture-side decode keep X's encoding forever unless export decodes as well.
  const archive = engine.buildReplyArchive({
    rootStatusId: '2000000000000000000',
    records: [
      { id: '2000000000000000101', handle: 'old', text: 'Space company -&gt; Drones &amp; more' },
    ],
  });
  assert.ok(engine.renderReplyArchiveMarkdown(archive).includes('Space company -> Drones & more'));
  assert.ok(engine.replyArchiveCsv(archive).includes('Space company -> Drones & more'));
});

check('the archive title carries exactly one @', () => {
  // handleFromSourceUrl returns "@name"; the DOM/record path stores a bare "name".
  ['@aleabitoreddit', 'aleabitoreddit'].forEach((handle) => {
    const markdown = engine.renderReplyArchiveMarkdown(
      engine.buildReplyArchive({
        rootStatusId: '2000000000000000000',
        rootPost: { handle, url: 'https://x.com/aleabitoreddit/status/2000000000000000000' },
        records: [{ id: '2000000000000000101', handle: 'replier', text: 'A reply.' }],
      })
    );
    assert.ok(
      markdown.startsWith('# Replies to @aleabitoreddit '),
      `expected a single @ for input ${handle}, got: ${markdown.split('\n')[0]}`
    );
  });
});

check('the same image recorded in both of X pbs URL forms is one media link', () => {
  // Found in a live 635-reply archive: 311 pbs image URLs covering only 162 distinct
  // images. X serves an image with and without a file extension before the query
  // ("/media/<id>?format=jpg" and "/media/<id>.jpg?format=jpg"), the DOM and GraphQL
  // layers each prefer a different form, and the dedupe key was the raw URL - so every
  // image seen by both layers was recorded, counted, and rendered twice.
  const bare = 'https://pbs.twimg.com/media/HP2MntkWkAA3Owv?format=jpg&name=orig';
  const dotted = 'https://pbs.twimg.com/media/HP2MntkWkAA3Owv.jpg?format=jpg&name=orig';
  const merged = engine.mergeReplyMediaLinks(
    [{ type: 'image', url: bare }],
    [{ type: 'image', url: dotted }]
  );
  assert.equal(merged.length, 1, `expected one image, got ${merged.length}`);

  // Distinct images must still survive, and a different media type at the same id is
  // its own link - collapsing everything would be the opposite bug.
  assert.equal(
    engine.mergeReplyMediaLinks(
      [{ type: 'image', url: bare }],
      [{ type: 'image', url: 'https://pbs.twimg.com/media/DIFFERENTid00?format=jpg&name=orig' }]
    ).length,
    2
  );
});

check('a larger rendition replaces the thumbnail it duplicates', () => {
  // Same image, two sizes: the archive should keep the full-size link, whichever
  // order the layers happened to record them in.
  const small = 'https://pbs.twimg.com/media/HP2MntkWkAA3Owv?format=jpg&name=small';
  const orig = 'https://pbs.twimg.com/media/HP2MntkWkAA3Owv.jpg?format=jpg&name=orig';
  [
    [small, orig],
    [orig, small],
  ].forEach(([first, second]) => {
    const merged = engine.mergeReplyMediaLinks(
      [{ type: 'image', url: first }],
      [{ type: 'image', url: second }]
    );
    assert.equal(merged.length, 1);
    assert.ok(
      merged[0].url.includes('name=orig'),
      `expected the orig rendition to win, got ${merged[0].url}`
    );
  });
});

check('the media count in the receipt matches the media the file actually lists', () => {
  // The live archive's receipt claimed 372 media links while its own body listed 366.
  // A receipt that disagrees with the file it heads is the archive lying about itself,
  // so pin the two together.
  const archive = engine.buildReplyArchive({
    rootStatusId: '2000000000000000000',
    records: [
      {
        id: '2000000000000000103',
        handle: 'c',
        text: 'A poster still, whose type carries a hyphen.',
        mediaLinks: [
          { type: 'video-poster', url: 'https://pbs.twimg.com/amplify_video_thumb/9/img/z.jpg' },
        ],
      },
      {
        id: '2000000000000000101',
        handle: 'a',
        text: 'One image, recorded by both layers.',
        mediaLinks: [
          { type: 'image', url: 'https://pbs.twimg.com/media/HP2MntkWkAA3Owv?format=jpg' },
          { type: 'image', url: 'https://pbs.twimg.com/media/HP2MntkWkAA3Owv.jpg?format=jpg' },
        ],
      },
      {
        id: '2000000000000000102',
        handle: 'b',
        text: 'A video.',
        mediaLinks: [
          {
            type: 'video',
            url: 'https://video.twimg.com/amplify_video/1/vid/avc1/854x480/x.mp4?tag=29',
            poster: 'https://pbs.twimg.com/amplify_video_thumb/1/img/y.jpg',
          },
        ],
      },
    ],
  });
  const rendered = engine
    .renderReplyArchiveMarkdown(archive)
    .split('\n')
    // Media types are not all plain words - "video-poster" carries a hyphen, which is
    // exactly the blind spot that made a hand-audit of the live file miscount it.
    .filter((line) => /^\s*- [^:]+: https?:/.test(line)).length;
  assert.equal(
    rendered,
    archive.mediaLinkCount,
    `receipt says ${archive.mediaLinkCount} media links, body lists ${rendered}`
  );
  assert.equal(archive.mediaLinkCount, 3);
});

check('the post menu offers seven items, and no item the engine cannot serve', () => {
  // A ten-item drop-down buried the common actions. This pins the short menu so a
  // future addition is a deliberate decision rather than a drift back to ten.
  const keys = engine.THREAD_EXPORT_TYPES.filter((item) => !item.divider).map((item) => item.key);
  assert.deepEqual(keys, [
    'share-thread',
    'library-thread',
    'library',
    'library-note',
    'copy',
    'reply-probe',
    'reply-archive-download',
  ]);
  // 'share' is the trigger button's own action, so it must not also be a menu item.
  const allMenuKeys = [
    ...engine.EXPORT_TYPES,
    ...engine.POST_EXPORT_TYPES,
    ...engine.THREAD_EXPORT_TYPES,
  ]
    .filter((item) => !item.divider)
    .map((item) => item.key);
  assert.ok(!allMenuKeys.includes('share'), 'plain share is the default click, not a menu item');
  // Removed from the menu only - runExport must still honour the keys, because the
  // extension popup and saved automation drive them directly.
  const menus = [engine.EXPORT_TYPES, engine.POST_EXPORT_TYPES, engine.THREAD_EXPORT_TYPES];
  menus.forEach((menu) => {
    const menuKeys = menu.filter((item) => !item.divider).map((item) => item.key);
    ['library-share', 'both', 'html', 'md'].forEach((gone) => {
      assert.ok(!menuKeys.includes(gone), `${gone} should not be a menu item`);
    });
    assert.ok(
      menuKeys.every((key) => typeof key === 'string' && key),
      'every menu item needs a key'
    );
  });
});

check('one capture pass walks every surface, then stops', () => {
  // The queue has to survive a navigation per surface, so it lives in the pending
  // record. Walk it the way the run loop does and assert it terminates.
  let pending = {
    rootStatusId: '2000000000000000000',
    surface: 'latest',
    queue: ['top', 'relevant'],
    passIndex: 1,
    passTotal: 3,
  };
  const walked = [pending.surface];
  for (let i = 0; i < 10; i++) {
    const next = engine.nextReplyProbePass(pending);
    if (!next) break;
    walked.push(next.surface);
    pending = next;
  }
  assert.deepEqual(walked, engine.REPLY_PROBE_SURFACES);
  assert.equal(pending.passIndex, 3);
  // Terminates: the last surface must not chain again, or the pass would loop forever.
  assert.equal(engine.nextReplyProbePass(pending), null);
});

check('a capture pass never advances to a surface it does not understand', () => {
  assert.equal(engine.nextReplyProbePass({ queue: [] }), null);
  assert.equal(engine.nextReplyProbePass({}), null);
  assert.equal(engine.nextReplyProbePass({ queue: ['nonsense'] }), null);
  // A single-surface run (popup, diagnostics) carries no queue and must not chain.
  assert.equal(engine.nextReplyProbePass({ surface: 'top', queue: undefined }), null);
});

// Async regression: a clipboard write that never settles must not hang the export.
// Chromium leaves navigator.clipboard.writeText() pending forever when the browser
// window is not OS-focused. Unbounded, that stranded the whole share flow AFTER the
// capsule was published - button stuck on "Exporting...", sticky toast lying about a
// link that already existed. copyText must give up and fall through instead.
{
  const name = 'a clipboard write that never settles falls through instead of hanging';
  const savedClipboard = global.navigator.clipboard;
  const savedExec = global.document.execCommand;
  const setClipboard = (value) =>
    Object.defineProperty(global.navigator, 'clipboard', { value, configurable: true });
  try {
    setClipboard({ writeText: () => new Promise(() => {}) });
    global.document.execCommand = () => false;
    const started = Date.now();
    let threw = null;
    try {
      await engine.copyText('https://example.invalid/c/abc');
    } catch (e) {
      threw = e;
    }
    const elapsed = Date.now() - started;
    assert.ok(threw, 'copyText must reject once both paths fail, never hang');
    assert.match(threw.message, /Clipboard access was denied/);
    assert.ok(elapsed < 5000, `copyText took ${elapsed}ms; the bound never fired`);
    // The happy path still resolves immediately, not after the timeout.
    let wrote = '';
    setClipboard({
      writeText: (t) => {
        wrote = t;
        return Promise.resolve();
      },
    });
    await engine.copyText('ok');
    assert.equal(wrote, 'ok');
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ✗ ${name}
    ${e.message}`);
  } finally {
    setClipboard(savedClipboard);
    global.document.execCommand = savedExec;
  }
}

// Async regression: a thread export clicked the instant the button appears must wait for
// X to deliver the conversation. X paints a status page with the root post alone, so the
// scroll pass has nothing to scroll and returns at once - and the "full thread" link then
// contains exactly one post. That is the bug the default action exists to prevent.
{
  const name = 'thread export waits for X to deliver the conversation before scrolling';
  try {
    const waitDom = new JSDOM(
      `<html><body><div data-testid="primaryColumn">
         <article data-testid="tweet"><div data-testid="User-Name">Mark @finkd</div></article>
       </div></body></html>`,
      { url: 'https://x.com/finkd/status/2097402101332590646' }
    );
    const column = waitDom.window.document.querySelector('[data-testid="primaryColumn"]');
    const savedDocument = global.document;
    const savedNode = global.Node;
    const savedLocation = global.location;
    global.document = waitDom.window.document;
    global.Node = waitDom.window.Node;
    global.location = waitDom.window.location;
    try {
      // The conversation lands a beat after the click, exactly as X does it.
      setTimeout(() => {
        // Two replies from other accounts and one follow-up by the root author (#50).
        for (const handle of ['someone', 'FINKD', 'other']) {
          const el = waitDom.window.document.createElement('article');
          el.setAttribute('data-testid', 'tweet');
          el.innerHTML = `<div data-testid="User-Name">Name @${handle}</div>`;
          column.appendChild(el);
        }
      }, 400);
      const settled = await engine.waitForConversation(column);
      assert.ok(settled > 1, `waited out the conversation but still saw ${settled} post(s)`);
      assert.equal(settled, 4);
      // The diagnostics are what an unattended capture reports when this stage is the one
      // that failed, so they have to describe the run, not just the outcome.
      assert.equal(engine.conversationWaitDiagnostics.ran, true);
      assert.equal(engine.conversationWaitDiagnostics.startedWith, 1);
      assert.equal(engine.conversationWaitDiagnostics.settled, 4);
      assert.equal(engine.conversationWaitDiagnostics.timedOut, false);
      // root, @someone, then the author answering: a run of 1, not a thread (#106).
      assert.equal(engine.conversationWaitDiagnostics.sameAuthor, 1);
      // A genuinely single post must still return, not hang.
      const soloColumn = waitDom.window.document.createElement('div');
      const solo = waitDom.window.document.createElement('article');
      solo.setAttribute('data-testid', 'tweet');
      soloColumn.appendChild(solo);
      const started = Date.now();
      assert.equal(await engine.waitForConversation(soloColumn), 1);
      assert.ok(Date.now() - started < 15000, 'the wait must be bounded');
      // A lone post rides the ceiling out. That is the same signature as a conversation
      // the browser refused to paint, which is why the capture reports the count too.
      assert.equal(engine.conversationWaitDiagnostics.timedOut, true);
      assert.equal(engine.conversationWaitDiagnostics.settled, 1);
      assert.equal(await engine.waitForConversation(null), 0);
    } finally {
      global.document = savedDocument;
      global.Node = savedNode;
      global.location = savedLocation;
    }
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ✗ ${name}
    ${e.message}`);
  }
}

await checkAsync(
  'createShareLink leaves the live model alone, so local saves keep their media',
  async () => {
    const PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const model = {
      type: 'post',
      title: 'Share keeps model',
      heading: 'Share keeps model',
      sourceUrl: STATUS_URL,
      author: { name: 'Vega Hao', handle: '@Vegahao' },
      blocks: [
        { kind: 'paragraph', html: 'Hello' },
        { kind: 'image', url: 'https://pbs.twimg.com/media/Keep1.jpg', dataUri: PNG },
        {
          kind: 'video',
          url: 'https://video.twimg.com/v.mp4',
          mode: 'video-inline',
          dataUri: 'data:video/mp4;base64,AAAA',
          videoFileCaptured: true,
          posterDataUri: PNG,
        },
      ],
    };
    const puts = [];
    global.GM_xmlhttpRequest = (options) => {
      if (options.method === 'POST' && options.url.endsWith('/api/capsules')) {
        options.onload({
          status: 200,
          responseText: JSON.stringify({
            uploadUrl: 'https://share.test/api/capsules/abc/files',
            uploadToken: 't',
            finalizeUrl: 'https://share.test/api/capsules/abc/finalize',
            viewUrl: 'https://share.test/c/abc',
          }),
        });
        return;
      }
      if (options.method === 'PUT') puts.push(options.url);
      options.onload({ status: 200, responseText: '' });
    };
    try {
      await engine.createShareLink(model, '', 7);
    } finally {
      delete global.GM_xmlhttpRequest;
    }
    assert.ok(
      puts.some((url) => url.includes('/media/')),
      'media was uploaded'
    );
    assert.match(model.blocks[1].dataUri, /^data:image\/png/, 'image bytes stay on the live model');
    assert.equal(model.blocks[2].dataUri, 'data:video/mp4;base64,AAAA');
    assert.equal(model.blocks[2].videoFileCaptured, true);
    assert.match(model.blocks[2].posterDataUri, /^data:image\/png/);
    const bundle = engine.collectBundleMediaFiles(model);
    assert.equal(bundle.files.length, 2, 'a later local save still finds the media');
  }
);

await checkAsync(
  'a video whose poster failed is incomplete in the shared copy the gate reports on',
  async () => {
    const model = {
      type: 'post',
      title: 'Video no poster',
      heading: 'Video no poster',
      sourceUrl: STATUS_URL,
      author: { name: 'Vega Hao', handle: '@Vegahao' },
      blocks: [
        {
          kind: 'video',
          url: 'https://video.twimg.com/v.mp4',
          mode: 'video-inline',
          dataUri: 'data:video/mp4;base64,AAAA',
          videoFileCaptured: true,
          posterDataUri: '',
        },
      ],
    };
    global.GM_xmlhttpRequest = (options) => {
      const body =
        options.method === 'POST' && options.url.endsWith('/api/capsules')
          ? JSON.stringify({
              uploadUrl: 'https://share.test/api/capsules/abc/files',
              uploadToken: 't',
              finalizeUrl: 'https://share.test/api/capsules/abc/finalize',
              viewUrl: 'https://share.test/c/abc',
            })
          : '';
      options.onload({ status: 200, responseText: body });
    };
    let created;
    try {
      created = await engine.createShareLink(model, '', 7);
    } finally {
      delete global.GM_xmlhttpRequest;
    }
    assert.equal(engine.assessExportCompleteness(model).verdict, 'clean', 'local copy is clean');
    assert.equal(
      engine.assessExportCompleteness(created.sharedModel).verdict,
      'incomplete',
      'the uploaded copy has no video and no poster'
    );
    assert.ok(!JSON.stringify(created).includes('sharedModel'), 'never serialized with the link');
  }
);

await checkAsync(
  'share leaves out media whose file type the Worker rejects instead of aborting (#80)',
  async () => {
    // The Worker accepts only jpe?g|png|gif|webp|avif under media/. A BMP used to become
    // media/<id>.bin, that PUT answered 400, and the share aborted after three uploads.
    const BMP =
      'data:image/bmp;base64,' +
      Buffer.alloc(16, 0).fill(Buffer.from('BM'), 0, 2).toString('base64');
    const AVIF =
      'data:image/avif;base64,' +
      Buffer.concat([
        Buffer.from([0, 0, 0, 28]),
        Buffer.from('ftypavif'),
        Buffer.alloc(8),
      ]).toString('base64');
    const model = {
      type: 'post',
      title: 'Share skips bin',
      heading: 'Share skips bin',
      sourceUrl: STATUS_URL,
      author: { name: 'Vega Hao', handle: '@Vegahao' },
      blocks: [
        { kind: 'paragraph', html: 'Hello' },
        { kind: 'image', url: 'https://pbs.twimg.com/media/Bmp1.jpg', dataUri: BMP },
        { kind: 'image', url: 'https://pbs.twimg.com/media/Avif1.jpg', dataUri: AVIF },
      ],
    };
    const puts = [];
    global.GM_xmlhttpRequest = (options) => {
      if (options.method === 'POST' && options.url.endsWith('/api/capsules')) {
        options.onload({
          status: 200,
          responseText: JSON.stringify({
            uploadUrl: 'https://share.test/api/capsules/abc/files',
            uploadToken: 't',
            finalizeUrl: 'https://share.test/api/capsules/abc/finalize',
            viewUrl: 'https://share.test/c/abc',
          }),
        });
        return;
      }
      if (options.method === 'PUT') {
        const name = decodeURIComponent(options.url.split('/files/')[1]);
        puts.push(name);
        if (name.startsWith('media/') && !/[.](?:jpe?g|png|gif|webp|avif)$/i.test(name)) {
          options.onload({
            status: 400,
            responseText: JSON.stringify({ error: 'Invalid file path.' }),
          });
          return;
        }
      }
      options.onload({ status: 200, responseText: '' });
    };
    let created;
    try {
      created = await engine.createShareLink(model, '', 7);
    } finally {
      delete global.GM_xmlhttpRequest;
    }
    assert.equal(engine.mimeToExt('image/avif'), 'avif');
    const media = puts.filter((name) => name.startsWith('media/'));
    assert.equal(media.length, 1, 'only the accepted image was uploaded');
    assert.match(media[0], /^media[/]image-[0-9]+[.]avif$/, 'AVIF uploads under its own extension');
    assert.equal(created.mediaFilesUploaded, 1);
    assert.equal(created.mediaFilesSkipped, 1);
    assert.equal(
      engine.assessExportCompleteness(created.sharedModel).verdict,
      'incomplete',
      'the shared copy reports the left-out image as missing'
    );
    assert.match(model.blocks[1].dataUri, /^data:image[/]bmp/, 'the live model keeps its bytes');
  }
);

await checkAsync(
  'receipt share keeps the saved note and tags, re-saves into the original folder, and survives a library error',
  async () => {
    // The prompt opens prefilled, so submitting only an expiry cannot wipe the metadata.
    const pending = engine.promptCaptureOptions({
      share: true,
      saveLocal: true,
      initial: { note: 'Compare with pricing research', tags: ['fintech', 'malaysia'] },
    });
    assert.equal(document.querySelector('#xa-note').value, 'Compare with pricing research');
    assert.equal(document.querySelector('#xa-tags').value, 'fintech, malaysia');
    document
      .querySelector('.xa-modal')
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    const submitted = await pending;
    assert.equal(submitted.note, 'Compare with pricing research');
    assert.deepEqual(submitted.tags, ['fintech', 'malaysia']);

    const files = new Map();
    const state = { fail: false };
    const makeDir = (prefix) => ({
      name: 'root',
      async getDirectoryHandle(name) {
        if (state.fail) throw new Error('write permission denied');
        return makeDir(`${prefix}${name}/`);
      },
      async getFileHandle(name, { create } = {}) {
        const key = `${prefix}${name}`;
        if (!create && !files.has(key)) throw new Error('NotFoundError');
        return {
          async createWritable() {
            return {
              async write(data) {
                files.set(key, typeof data === 'string' ? data : '[bytes]');
              },
              async close() {},
            };
          },
          async getFile() {
            return { text: async () => files.get(key) || '' };
          },
        };
      },
    });
    const model = {
      type: 'post',
      title: 'Resave',
      heading: 'Resave',
      sourceUrl: STATUS_URL,
      author: { name: 'Vega Hao', handle: '@Vegahao' },
      blocks: [{ kind: 'paragraph', html: 'Hello' }],
    };
    engine.applyCaptureMetadata(model, submitted);
    const root = makeDir('');
    const saved = await engine.saveToLibrary(model, '', root);
    const originalDir = saved.segments.join('/');
    // A layout change between the save and the share must not move the re-save.
    localStorage.setItem('sourcecapsule.prefs', JSON.stringify({ layout: 'flat' }));
    try {
      const created = { viewUrl: 'https://share.test/c/abc', expiresAt: '2030-01-01T00:00:00Z' };
      const outcome = await engine.resaveLibraryAfterShare(model, '', saved, created);
      assert.equal(outcome.libraryError, '');
      const md = files.get(`${originalDir}/${saved.postName}.llm.md`);
      assert.match(md, /https:\/\/share\.test\/c\/abc/, 'the original folder got the link');
      assert.match(md, /Compare with pricing research/, 'the note survives the re-save');
      assert.ok(
        [...files.keys()].every((key) => key.startsWith(originalDir) || !key.includes('/')),
        'no second folder was written'
      );
      // A failing re-save is reported, not thrown: the link already exists.
      state.fail = true;
      const failed = await engine.resaveLibraryAfterShare(model, '', saved, created);
      assert.match(failed.libraryError, /write permission denied/);
    } finally {
      localStorage.removeItem('sourcecapsule.prefs');
    }
  }
);

await checkAsync('share uploads never carry the page debug diagnostics', async () => {
  const model = {
    type: 'post',
    title: 'No debug upload',
    heading: 'No debug upload',
    sourceUrl: STATUS_URL,
    author: { name: 'Vega Hao', handle: '@Vegahao' },
    blocks: [{ kind: 'paragraph', html: 'Hello' }],
  };
  const debugJson = JSON.stringify({
    pageUrl: 'https://x.com/home?SECRET_PAGE_URL',
    tweets: [{ textPreview: 'SECRET_OTHER_USER_REPLY', html: '<div>SECRET_OUTER_HTML</div>' }],
  });
  const bodies = [];
  global.GM_xmlhttpRequest = (options) => {
    if (options.method === 'POST' && options.url.endsWith('/api/capsules')) {
      options.onload({
        status: 200,
        responseText: JSON.stringify({
          uploadUrl: 'https://share.test/api/capsules/abc/files',
          uploadToken: 't',
          finalizeUrl: 'https://share.test/api/capsules/abc/finalize',
          viewUrl: 'https://share.test/c/abc',
        }),
      });
      return;
    }
    if (options.method === 'PUT' && typeof options.data === 'string') bodies.push(options.data);
    options.onload({ status: 200, responseText: '' });
  };
  try {
    await engine.createShareLink(model, debugJson, 7);
  } finally {
    delete global.GM_xmlhttpRequest;
  }
  assert.ok(bodies.length >= 3, 'content.html, content.md and manifest.json were uploaded');
  bodies.forEach((body) => assert.ok(!body.includes('SECRET_'), 'no page debug in uploads'));
  // The explicit "Copy diagnostic" bundle is a separate path and keeps working.
  const bundle = engine.buildDiagnosticBundle(model, {
    verdict: 'clean',
    blockers: [],
    counts: {},
  });
  assert.match(bundle, /"generator"/, 'diagnostic bundle still builds');
});

check('a single post with replies from others does not warn about a dropped thread', () => {
  const warn = engine.singlePostCaptureWarning;
  // jack/status/20: 25 top-level posts on the page, all replies by other accounts (#50).
  assert.equal(warn(1, { settled: 25, sameAuthor: 1 }), '');
  assert.match(warn(1, { settled: 9, sameAuthor: 4 }), /4 post\(s\) by the same author/);
  assert.match(warn(1, { settled: 1, elapsedMs: 6000, timedOut: true }), /never mounted/);
  // No author in the URL: keep the old, cruder signal rather than going quiet.
  assert.match(warn(1, { settled: 5, sameAuthor: null }), /5 top-level post\(s\)/);
  assert.equal(warn(8, { settled: 25, sameAuthor: 8 }), '');
});

check('an author answering commenters is not a thread the capture dropped (#106)', () => {
  const run = engine.sameAuthorRunFromRoot;
  // hibtc37/status/2111240021563056451, live: root, a reply, the author's answer, ...
  const page = [
    { id: '1', handle: '@hibtc37' },
    { id: '2', handle: '@ZY724' },
    { id: '3', handle: '@hibtc37' },
    { id: '4', handle: '@Xinbtc20' },
    { id: '5', handle: '@hibtc37' },
  ];
  assert.equal(run(page, '1', 'hibtc37'), 1);
  assert.equal(engine.singlePostCaptureWarning(1, { settled: 5, sameAuthor: 1 }), '');
  // A real thread: the run from the root is what counts.
  const thread = [
    { id: '1', handle: '@a' },
    { id: '2', handle: '@a' },
    { id: '3', handle: '@a' },
    { id: '4', handle: '@b' },
    { id: '5', handle: '@a' },
  ];
  assert.equal(run(thread, '1', 'a'), 3);
  // The root sits below its parent on a reply's page: count from the root, not the top.
  assert.equal(run([{ id: '0', handle: '@p' }, ...thread], '1', 'A'), 3);
});

check('a capture that never waited on a conversation (Article) gets no scope warning', () => {
  // Articles skip waitForConversation, so its diagnostics are the untouched defaults (#64).
  assert.equal(
    engine.singlePostCaptureWarning(1, { ran: false, settled: 0, elapsedMs: 0, sameAuthor: null }),
    ''
  );
  engine.conversationWaitDiagnostics.ran = true;
  engine.conversationWaitDiagnostics.settled = 7;
  engine.resetConversationWaitDiagnostics();
  assert.equal(engine.conversationWaitDiagnostics.ran, false);
  assert.equal(engine.conversationWaitDiagnostics.settled, 0);
});

check('export manifests never carry the request URLs of the browsing session', () => {
  engine.handleNetworkCapturePayload({
    source: 'SourceCapsule:network-capture',
    type: 'response',
    url: 'https://x.com/i/api/graphql/abc/SearchTimeline?variables=SECRET_SEARCH_TERMS',
    transport: 'fetch:test',
    truncated: true,
    body: JSON.stringify({ data: { conversation_id_str: 'session-url-1' } }),
  });
  assert.ok(engine.networkCaptureDiagnostics.lastUrls.length > 0, 'the session URL was recorded');
  const model = {
    type: 'post',
    title: 'Session URLs',
    heading: 'Session URLs',
    sourceUrl: STATUS_URL,
    author: { name: 'Vega Hao', handle: '@Vegahao' },
    blocks: [{ kind: 'paragraph', html: 'Hello' }],
  };
  const manifest = engine.renderArchiveManifestJson(model);
  assert.ok(!manifest.includes('SECRET_SEARCH_TERMS'), 'manifest.json has no session URL');
  assert.equal(JSON.parse(manifest).diagnostics.networkCapture.truncatedResponses > 0, true);
  assert.ok(!engine.assembleHtml(model).includes('SECRET_SEARCH_TERMS'), 'HTML has no session URL');
  assert.ok(!engine.renderLlmMarkdown(model).includes('SECRET_SEARCH_TERMS'), 'Markdown neither');
});

const replySighting = (id, root, legacy, extra = {}) => ({
  rest_id: id,
  core: { user_results: { result: { core: { screen_name: 'replier', name: 'Replier' } } } },
  legacy: { conversation_id_str: root, ...legacy },
  ...extra,
});
const replyPhoto = {
  extended_entities: {
    media: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/ReplyPic.jpg' }],
  },
};

check('a later truncated sighting never clobbers captured full reply text', () => {
  const root = '2100000000000000000';
  const id = '2100000000000000001';
  const send = (url, node) =>
    engine.handleNetworkCapturePayload({
      source: 'SourceCapsule:network-capture',
      type: 'response',
      url,
      transport: 'fetch:test',
      body: JSON.stringify(node),
    });
  const full = 'A long reply delivered in full note form. '.repeat(4).trim();
  send(
    'https://x.com/i/api/graphql/a/TweetDetail',
    replySighting(
      id,
      root,
      { full_text: 'A long reply delivered…', in_reply_to_status_id_str: root, ...replyPhoto },
      { note_tweet: { note_tweet_results: { result: { text: full } } } }
    )
  );
  send(
    'https://x.com/i/api/graphql/b/SearchTimeline',
    replySighting(id, root, { full_text: 'A long reply delivered…' })
  );
  const [record] = engine.getCapturedSearchTimelineReplies(root);
  assert.equal(record.text, full);
  assert.equal(record.truncated, false);
  assert.equal(record.parentId, root);
  assert.equal(record.mediaLinks.length, 1);
});

check('a longer sighting keeps the handle, time, parent and media an earlier one carried', () => {
  const root = '2100000000000000100';
  const id = '2100000000000000101';
  const records = engine.searchTimelineReplyRecordsFromCapturedBody(
    JSON.stringify([
      replySighting(id, root, {
        full_text: 'short',
        created_at: 'Sun Aug 09 04:11:50 +0000 2026',
        in_reply_to_status_id_str: root,
        ...replyPhoto,
      }),
      {
        rest_id: id,
        legacy: { conversation_id_str: root, full_text: 'short and then a much longer text' },
      },
    ])
  );
  assert.equal(records.length, 1);
  const [record] = records;
  assert.equal(record.text, 'short and then a much longer text');
  assert.equal(record.handle, 'replier');
  assert.equal(record.url, `https://x.com/replier/status/${id}`);
  assert.equal(record.createdAt, '2026-08-09T04:11:50.000Z');
  assert.equal(record.parentId, root);
  assert.equal(record.mediaLinks.length, 1);
});

check('poll label fallback strips a trailing percentage', () => {
  const host = document.createElement('article');
  host.setAttribute('data-testid', 'tweet');
  host.innerHTML = `
    <div data-testid="tweetText" lang="en">Closed poll</div>
    <div data-testid="cardPoll" role="radiogroup">
      <div role="progressbar" aria-label="Yes, 60%"><span>60%</span></div>
      <div role="progressbar" aria-label="No, 40%"><span>40%</span></div>
      <span>Poll closed</span>
    </div>
    <a href="/poller/status/904"><time datetime="2026-07-01T00:03:00Z">Jul 1</time></a>`;
  document.body.appendChild(host);
  const poll = engine.buildTweetBlocks(host).blocks.find((block) => block.kind === 'poll');
  host.remove();
  assert.deepEqual(
    poll.choices.map((choice) => choice.label),
    ['Yes', 'No']
  );
});

check('library zip entries carry the export date', () => {
  const zip = engine.buildZip(
    [{ name: 'a.txt', bytes: new TextEncoder().encode('hi') }],
    new Date(2026, 9, 7, 13, 45, 30)
  );
  const view = new DataView(zip.buffer);
  const time = view.getUint16(10, true);
  const date = view.getUint16(12, true);
  assert.deepEqual([(date >> 9) + 1980, (date >> 5) & 0xf, date & 0x1f], [2026, 10, 7]);
  assert.deepEqual([time >> 11, (time >> 5) & 0x3f, (time & 0x1f) * 2], [13, 45, 30]);
});

check('two permalink-less quotes from one author are two blockers', () => {
  const quote = (text) => ({
    kind: 'quote',
    author: { name: 'Same', handle: '@same' },
    blocks: [{ kind: 'paragraph', html: text }],
  });
  const assessment = engine.assessExportCompleteness({
    type: 'post',
    sourceUrl: STATUS_URL,
    blocks: [quote('first quoted post'), quote('second quoted post')],
  });
  assert.equal(assessment.counts.quotePermalinkMissing, 2);
});

await checkAsync('a share error carries the Worker message', async () => {
  global.GM_xmlhttpRequest = (options) =>
    options.onload({
      status: 429,
      responseText: JSON.stringify({
        error: 'Too many new share links from this address. Try again in a minute.',
      }),
    });
  try {
    await assert.rejects(
      engine.createShareLink(
        {
          type: 'post',
          title: 'Rate',
          heading: 'Rate',
          sourceUrl: STATUS_URL,
          author: { name: 'Vega Hao', handle: '@Vegahao' },
          blocks: [{ kind: 'paragraph', html: 'Hello' }],
        },
        '',
        7
      ),
      /HTTP 429\. Too many new share links/
    );
  } finally {
    delete global.GM_xmlhttpRequest;
  }
});

// X's Nov 2026 client (#110): Tailwind + Base UI, almost no data-testid, no <time>, a quote
// card that holds its own <article>, "Show more" inside the text div. Trimmed from live markup.
const NEW_CLIENT_URL = 'https://x.com/TheFlowHorse/status/2125321091702804583';
const newClientPost = (id, text, extra = '') => `
  <article class="flex flex-col gap-1">
    <div data-post-avatar="true"><div data-anchor-to-hovered-child="">
      <a href="/TheFlowHorse"><img alt="@TheFlowHorse" src="https://pbs.twimg.com/profile_images/206/ijl_normal.jpg"></a>
      <a href="/TheFlowHorse"><div dir="auto">Ryan Rossi | Horse</div></a>
      <a href="/TheFlowHorse"><span>@TheFlowHorse</span></a>
      <a href="/TheFlowHorse/status/${id}">4:10 AM · Nov 25, 2026</a>
    </div></div>
    <button data-slot="xds-menu-trigger" aria-label="More" type="button"></button>
    <div dir="auto" lang="en"><span>${text}</span></div>
    ${extra}
    <div aria-label="20 replies, 6 reposts" role="group">
      <div data-engagement-action="retweet"><button data-slot="xds-menu-trigger" aria-label="6 reposts. Repost"></button></div>
    </div>
  </article>`;
const NEW_CLIENT_PAGE = `<!doctype html><html><body><main>
  ${newClientPost(
    '2125321091702804583',
    'I suggest all of you take your trading data.',
    `<a aria-label="Image" data-engagement-action="media" href="/TheFlowHorse/status/2125321091702804583/photo/1">
       <img alt="Image" height="251" width="805" src="https://pbs.twimg.com/media/HX6nrXzWgAAsZSo?format=png&name=small"></a>
     <div><video poster="https://pbs.twimg.com/amplify_video_thumb/2110590908056195072/img/plHC.jpg" src="blob:https://x.com/1"></video></div>
     <div aria-labelledby="q" role="link" data-href="/XFreeze/status/2125303227256320111" data-slot="embedded-tweet-frame" tabindex="0">
       <a aria-hidden="true" href="/XFreeze/status/2125303227256320111" tabindex="-1"></a>
       <article><div data-anchor-to-hovered-child="">
         <a href="/XFreeze"><img alt="@XFreeze" src="https://pbs.twimg.com/profile_images/187/2_H_normal.jpg"></a>
         <a href="/XFreeze"><div dir="auto">X Freeze</div></a><a href="/XFreeze"><span>@XFreeze</span></a>
         <a href="/XFreeze/status/2125303227256320111">9h</a>
       </div>
       <button data-slot="xds-menu-trigger" aria-label="More"></button>
       <div dir="auto" lang="en"><span>Starlink is rapidly expanding</span><button lang="en" type="button">Show more</button></div>
       </article>
     </div>`
  )}
  ${newClientPost('2125321100000000000', 'Second post of the thread.')}
</main></body></html>`;

check('the Nov 2026 client markup exports text, author, media, quote and thread (#110)', () => {
  withPage(NEW_CLIENT_PAGE, NEW_CLIENT_URL, () => {
    const focused = document.querySelector('main > article');
    const model = engine.buildModelForPost(focused, { includeThread: true });
    assert.equal(model.author.handle, '@TheFlowHorse');
    assert.equal(model.author.name, 'Ryan Rossi | Horse');
    assert.equal(model.thread.capturedPosts, 2);
    const blocks = allBlocks(model.blocks);
    const text = blocks.filter((b) => b.kind === 'paragraph').map((b) => b.html);
    assert.ok(text.some((html) => html.includes('take your trading data')));
    assert.ok(text.some((html) => html.includes('Second post of the thread.')));
    assert.ok(!text.some((html) => html.includes('Show more')), 'Show more is UI, not text');
    assert.ok(blocks.some((b) => b.kind === 'image' && b.url.includes('HX6nrXzWgAAsZSo')));
    assert.ok(
      blocks.some((b) => b.kind === 'video'),
      'bare <video> is a player'
    );
    const quote = model.blocks.find((b) => b.kind === 'quote');
    assert.ok(quote, `no quote block; kinds=${model.blocks.map((b) => b.kind)}`);
    assert.equal(quote.sourceUrl, 'https://x.com/XFreeze/status/2125303227256320111');
    assert.equal(quote.author.handle, '@XFreeze');
    assert.match(model.publishedAt, /^2026-11-24T20:10:/);
  });
});

check('the inline control goes beside the post header menu, not a quote or repost menu', () => {
  withPage(NEW_CLIENT_PAGE, NEW_CLIENT_URL, () => {
    const focused = document.querySelector('main > article');
    const caret = engine.postCaret(focused);
    assert.equal(caret.getAttribute('aria-label'), 'More');
    assert.equal(caret.closest('article'), focused);
  });
});

check('X streamed SSR scripts decode into GraphQL bodies (#110)', () => {
  const inner = JSON.stringify({
    data: { threaded_conversation_with_injections_v2: { instructions: [] }, x: "<b>it's" },
  });
  // seroval writes `<` as \x3C; an escaped backslash before an x must survive.
  const literal = JSON.stringify(inner).slice(1, -1).replace(/</g, '\\x3C').replace(/'/g, "\\'");
  const script =
    `($R=$R[50].next($R[52]={kind:1,requestId:3,key:"K0iX{\\"a\\":1}",value:"${literal}"}))` +
    `;$R[50].next({kind:1,requestId:4,key:"k",value:"{\\"data\\":{\\"tweet_result_by_rest_id\\":{\\"p\\":\\"a\\\\\\\\x41\\"}}}"})`;
  const out = engine.ssrPayloadsFromScriptText(script);
  assert.deepEqual(
    out.map((p) => p.name),
    ['TweetDetail', 'TweetResultByRestId']
  );
  assert.equal(JSON.parse(out[0].body).data.x, "<b>it's");
  assert.equal(JSON.parse(out[1].body).data.tweet_result_by_rest_id.p, 'a\\x41');
  assert.deepEqual(engine.ssrPayloadsFromScriptText('console.log(1)'), []);
  assert.equal(engine.snowflakeIsoTime('2125367106443301142'), '2026-11-24T23:13:00.244Z');
  assert.equal(engine.snowflakeIsoTime('12345'), '');
});

check('captured bodies in the Nov 2026 shape still yield quote refs and reply records', () => {
  const user = (name) => ({ result: { core: { name, screen_name: name } } });
  const body = JSON.stringify({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            entries: [
              {
                entry_id: 'tweet-2125401284081561971',
                content: {
                  content: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '2125401284081561971',
                        core: { user_results: user('TheFlowHorse') },
                        details: {
                          full_text: 'Ty sir, &amp; thanks',
                          created_at_ms: '1795583409000',
                        },
                        legacy: {
                          conversation_id_str: '2125321091702804583',
                          lang: 'en',
                          quoted_status_permalink: {},
                        },
                        reply_to_results: { rest_id: '2125360166262444049' },
                        media_entities2: [
                          {
                            type: 'photo',
                            id_str: '9',
                            media_url_https: 'https://pbs.twimg.com/media/AbC.jpg',
                          },
                        ],
                        quoted_tweet_results: {
                          result: {
                            rest_id: '2125303227256320111',
                            core: { user_results: user('XFreeze') },
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  });
  assert.deepEqual(engine.quotedRefsFromCapturedBody(body), [
    { parentId: '2125401284081561971', quotedId: '2125303227256320111', quotedHandle: 'XFreeze' },
  ]);
  const reply = engine
    .searchTimelineReplyRecordsFromCapturedBody(body)
    .find((r) => r.id === '2125401284081561971');
  assert.equal(reply.text, 'Ty sir, & thanks');
  assert.equal(reply.handle, 'TheFlowHorse');
  assert.equal(reply.parentId, '2125360166262444049');
  assert.equal(reply.createdAt, new Date(1795583409000).toISOString());
  assert.equal(reply.mediaLinks[0].type, 'image');
});

const NEW_ARTICLE_URL = 'https://x.com/Vegahao/status/2069733529785905289';
const NEW_ARTICLE_PAGE = `<!doctype html><html><body><main>
  <article>
    <div data-anchor-to-hovered-child="">
      <a href="/Vegahao"><img alt="@Vegahao" src="https://pbs.twimg.com/profile_images/1/a_normal.jpg"></a>
      <a href="/Vegahao"><div dir="auto">Vega Hao</div></a><a href="/Vegahao"><span>@Vegahao</span></a>
    </div>
    <button data-slot="xds-menu-trigger" aria-label="More" type="button"></button>
    <a data-article-part="cover" href="/Vegahao/article/2069733529785905289/media/1">
      <img src="https://pbs.twimg.com/media/COVERimg.jpg" width="1500" height="600"></a>
    <h1 data-article-part="title">Why he watches three tickers</h1>
    <div data-article-part="byline">5 min read</div>
    <div data-article-part="body"><div class="x-article-body">
      <div data-article-body-html="" class="contents">
        <p>Opening paragraph with <b><strong>bold words</strong></b> and a
          <a href="/someone/status/1999999999999999999">link to a post</a>.</p>
        <h3><span>First section</span></h3>
        <ul><li value="1"><span>Alpha point</span></li><li value="2"><span>Beta point</span></li></ul>
        <figure><div class="grid"><a href="/Vegahao/article/2069733529785905289/media/2">
          <img src="https://pbs.twimg.com/media/BODYimg.jpg" width="2400" height="1844"></a></div></figure>
      </div>
      <div class="my-6"><div role="link" data-slot="embedded-tweet-frame" data-href="/xiaomustock/status/1940000000000000000">
        <a aria-hidden="true" href="/xiaomustock/status/1940000000000000000" tabindex="-1"></a>
        <article><div data-anchor-to-hovered-child="">
          <a href="/xiaomustock"><div dir="auto">Trumoo</div></a><a href="/xiaomustock"><span>@xiaomustock</span></a>
          <a href="/xiaomustock/status/1940000000000000000">Jul 1, 2025</a></div>
          <button data-slot="xds-menu-trigger" aria-label="More"></button>
          <div dir="auto" lang="zh"><span>Embedded post text</span></div>
        </article></div></div>
      <div data-article-body-html="" class="contents">
        <p>Closing paragraph after the embed.</p>
      </div>
      <div class="my-6"><div role="link" data-slot="embedded-tweet-frame" data-href="/xiaomustock/status/1950000000000000000">
        <a aria-hidden="true" href="/xiaomustock/status/1950000000000000000" tabindex="-1"></a></div></div>
    </div></div>
  </article>
</main></body></html>`;

check(
  'the Nov 2026 Article reader exports every body chunk, list, image and embed in order',
  () => {
    withPage(NEW_ARTICLE_PAGE, NEW_ARTICLE_URL, () => {
      assert.equal(engine.detectPageType(), 'article');
      const model = engine.buildModelForArticle();
      assert.equal(model.title, 'Why he watches three tickers');
      assert.equal(model.author.handle, '@Vegahao');
      const kinds = model.blocks.map((b) => b.kind);
      const at = (pred) => model.blocks.findIndex(pred);
      const opening = at((b) => b.kind === 'paragraph' && b.html.includes('Opening paragraph'));
      const heading = at((b) => b.kind === 'heading' && b.text === 'First section');
      const list = at((b) => b.kind === 'list' && b.items.length === 2 && !b.ordered);
      const image = at((b) => b.kind === 'image' && b.url.includes('BODYimg'));
      const quote = at((b) => b.kind === 'quote');
      const closing = at((b) => b.kind === 'paragraph' && b.html.includes('Closing paragraph'));
      assert.ok(opening >= 0, `no opening paragraph; kinds=${kinds}`);
      assert.ok(model.blocks[opening].html.includes('<strong>bold words</strong>'));
      assert.ok(model.blocks[opening].html.includes('link to a post'), 'a post link stays text');
      assert.ok(heading > opening && list > heading, `order; kinds=${kinds}`);
      assert.ok(image > list && quote > image && closing > quote, `order; kinds=${kinds}`);
      const shell = model.blocks.findIndex(
        (b) => b.kind === 'quote' && b.sourceUrl.endsWith('/status/1950000000000000000')
      );
      assert.ok(shell > closing, `an un-hydrated embed frame is still a quote; kinds=${kinds}`);
      assert.equal(
        model.blocks[quote].sourceUrl,
        'https://x.com/xiaomustock/status/1940000000000000000'
      );
      assert.ok(
        !kinds.includes('paragraph') ||
          !model.blocks.some((b) => b.kind === 'paragraph' && b.html.includes('Embedded post text'))
      );
    });
  }
);

check('a new-client link card keeps its URL, domain, title and image (#113)', () => {
  const card = `<a href="https://t.co/urg2CftdUp" rel="noopener noreferrer" target="_blank">
      <div><div><img src="https://pbs.twimg.com/card_img/1/abc?format=jpg&name=small"></div></div>
      <div><div>claude.ai</div><div>The Last Boring Slide</div>
      <div>A talk on the intelligence explosion that opens as a dull default slide, then edits itself.</div></div></a>`;
  const page = `<!doctype html><html><body><main>${newClientPost('2125321091702804583', 'Have a go.', card)}</main></body></html>`;
  withPage(page, NEW_CLIENT_URL, () => {
    const model = engine.buildModelForPost(document.querySelector('main > article'));
    const block = allBlocks(model.blocks).find((b) => b.kind === 'link-card');
    assert.ok(block, `no link card; kinds=${model.blocks.map((b) => b.kind)}`);
    assert.equal(block.url, 'https://t.co/urg2CftdUp');
    assert.equal(block.domain, 'claude.ai');
    assert.equal(block.title, 'The Last Boring Slide');
    assert.match(block.imageUrl, /card_img/);
  });
});

check(
  'a data script read half-written at insert is read again, once, when it removes itself (#113)',
  () => {
    withPage(
      '<!doctype html><html><body></body></html>',
      'https://x.com/a/status/2125701190872915996',
      () => {
        const body = JSON.stringify({
          data: {
            threaded_conversation_with_injections_v2: {
              instructions: [
                {
                  rest_id: '2125701190872915996',
                  note_tweet: {
                    note_tweet_results: { result: { text: 'The whole long-form text.' } },
                  },
                },
              ],
            },
          },
        });
        const full = `$R[1].next({kind:1,requestId:2,key:"k",value:${JSON.stringify(body)}})`;
        const script = document.createElement('script');
        script.textContent = full.slice(0, full.length - 40);
        engine.captureSsrScript(script);
        assert.equal(engine.getCapturedNoteTweet('2125701190872915996'), null);
        script.textContent = full;
        engine.captureSsrScript(script);
        engine.captureSsrScript(script);
        assert.equal(
          engine.getCapturedNoteTweet('2125701190872915996').text,
          'The whole long-form text.'
        );
      }
    );
  }
);

check('a library bundle with no media never points at a media/ folder (#115)', () => {
  const blocks = [{ kind: 'paragraph', html: 'Text only.' }];
  const md = engine.renderLlmMarkdown(RENDER_MODEL(blocks), '', { mediaFiles: new Map() });
  assert.doesNotMatch(md, /included as separate files in the media\//);
  assert.match(md, /there is no media\/ folder/);
  assert.doesNotMatch(engine.libraryReadme(0), /files in the media\/ folder/);
  assert.match(engine.libraryReadme(2), /files in the media\/ folder/);
});

check('source links taken from block HTML are plain URLs, not escaped ones (#116)', () => {
  const blocks = [
    {
      kind: 'paragraph',
      html: '<a href="https://x.com/search?q=%24NVDA&amp;src=cashtag_click">$NVDA</a>',
    },
  ];
  const md = engine.renderLlmMarkdown(RENDER_MODEL(blocks));
  assert.match(md, /https:\/\/x\.com\/search\?q=%24NVDA&src=cashtag_click$/m);
  assert.doesNotMatch(md, /&amp;/);
});

check('posts in the photo viewer side panel get single-post controls', () => {
  const keys = ['window', 'document', 'Node', 'location', 'localStorage', 'getComputedStyle'];
  const prior = Object.fromEntries(keys.map((k) => [k, global[k]]));
  const post = (handle, id, text) => `<article data-testid="tweet" role="article">
      <div data-testid="User-Name"><a href="/${handle}"><span>${handle}</span></a><a href="/${handle}"><span>@${handle}</span></a></div>
      <div data-testid="tweetText"><span>${text}</span></div>
      <a href="/${handle}/status/${id}"><time datetime="2026-11-30T01:00:00Z">1h</time></a>
      <button data-testid="caret" type="button">...</button>
    </article>`;
  const viewerDom = new JSDOM(
    `<!doctype html><html><body>
      <div data-testid="primaryColumn">${post('timeline', '300', 'A timeline post behind the viewer.')}</div>
      <div role="dialog" aria-modal="true"><div data-slot="viewer-panel">
        ${post('author', '201', 'The post whose photo is open.')}
        ${post('replier', '202', 'A reply in the viewer panel.')}
      </div></div>
    </body></html>`,
    { url: 'https://x.com/author/status/201/photo/1' }
  );
  try {
    global.window = viewerDom.window;
    global.document = viewerDom.window.document;
    global.Node = viewerDom.window.Node;
    global.location = viewerDom.window.location;
    global.localStorage = viewerDom.window.localStorage;
    global.getComputedStyle = viewerDom.window.getComputedStyle;
    engine.ensureButton();
    const panel = document.querySelector('[role="dialog"]');
    const viewerControls = panel.querySelectorAll('.sourcecapsule-post-ctl');
    assert.equal(viewerControls.length, 2);
    assert.equal(document.querySelectorAll('.sourcecapsule-post-ctl').length, 3);
    const focusedMenu = viewerControls[0].getAttribute('data-sourcecapsule-menu-mode');
    assert.equal(focusedMenu, 'post');
    assert.ok(viewerControls[0].classList.contains('xa-ctl-compact'));
    assert.equal(viewerControls[0].querySelector('.xa-ctl-trigger').textContent, 'AI link');
    const columnControl = document.querySelector(
      '[data-testid="primaryColumn"] .sourcecapsule-post-ctl'
    );
    assert.ok(!columnControl.classList.contains('xa-ctl-compact'));
    engine.ensureButton();
    assert.equal(panel.querySelectorAll('.sourcecapsule-post-ctl').length, 2);
  } finally {
    keys.forEach((k) => {
      global[k] = prior[k];
    });
  }
});

// --- Reply context from the page's own data when X refuses the by-id lookup (#121) ---
// Shapes follow TweetDetail as X served it in December 2026; every name and id is invented.
const capturedUser = (name, handle) => ({
  user_results: {
    result: {
      avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/' + handle + '_normal.jpg' },
      core: { name, screen_name: handle },
    },
  },
});
const capturedTweet = (id, handle, text, extra = {}) => ({
  __isTweetResult: 'Tweet',
  __typename: 'Tweet',
  rest_id: id,
  core: capturedUser('Name ' + handle, handle),
  details: { created_at_ms: 1792193820000, full_text: text },
  legacy: { entities: {}, lang: 'en' },
  media_entities2: [],
  url_entities: [],
  ...extra,
});
const capturedReplyTo = (id, handle) => ({
  reply_to_results: { rest_id: id, result: { __typename: 'Tweet', legacy: {} } },
  reply_to_user_results: { result: { core: { screen_name: handle } } },
});
const deliverTweetDetail = (tweets, url = 'https://api.x.com/graphql/q/TweetDetail') =>
  engine.handleNetworkCapturePayload({
    source: 'SourceCapsule:network-capture',
    contractVersion: 1,
    type: 'response',
    transport: 'test',
    url,
    body: JSON.stringify({
      data: {
        threaded_conversation_with_injections_v2: {
          instructions: [
            {
              entries: tweets.map((result) => ({
                content: { itemContent: { tweet_results: { rest_id: result.rest_id, result } } },
              })),
            },
          ],
        },
      },
    }),
  });
const refusedLookup = async () => {
  const error = new Error('syndication: HTTP 403');
  error.status = 403;
  throw error;
};
const replyModel = (id) => ({
  type: 'post',
  title: 'Reply',
  author: { name: 'Replier', handle: '@replier' },
  sourceUrl: 'https://x.com/replier/status/' + id,
  exportedAt: '2026-12-24T00:00:00.000Z',
  blocks: [{ kind: 'paragraph', html: 'My answer.' }],
});

await checkAsync('a refused lookup rebuilds the parent from the page data (#121)', async () => {
  const fullNote = 'Long quoted text that keeps going well past the preview.';
  const quoted = capturedTweet(
    '9100001',
    'quoted_one',
    'Long quoted text https://t.co/quotemedia',
    {
      note_tweet: {
        note_tweet_results: { result: { text: fullNote, entity_set: { urls: [] } } },
      },
      media_entities2: [
        {
          type: 'video',
          media_url_https: 'https://pbs.twimg.com/amplify_video_thumb/77/img/a.jpg',
          original_info: { width: 1280, height: 720 },
          video_info: {
            duration_millis: 5000,
            variants: [
              {
                bitrate: 832000,
                content_type: 'video/mp4',
                url: 'https://video.twimg.com/amplify_video/77/vid/avc1/640x360/a.mp4',
              },
            ],
          },
        },
      ],
    }
  );
  const parent = capturedTweet(
    '9100002',
    'parent_one',
    'Profit &amp; loss, see https://t.co/article https://t.co/parentpic',
    {
      quoted_tweet_results: { rest_id: '9100001', result: quoted },
      media_entities2: [
        {
          type: 'photo',
          media_url_https: 'https://pbs.twimg.com/media/PARENTPIC.jpg',
          original_info: { width: 800, height: 600 },
        },
      ],
      url_entities: [
        {
          url: 'https://t.co/article',
          expanded_url: 'https://example.com/article',
          display_url: 'example.com/article',
        },
      ],
    }
  );
  deliverTweetDetail([
    parent,
    capturedTweet(
      '9100003',
      'replier',
      '@parent_one My answer.',
      capturedReplyTo('9100002', 'parent_one')
    ),
  ]);
  const model = replyModel('9100003');
  await engine.enrichFocusedPostViaSyndication(model, null, refusedLookup);
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  await engine.followQuoteChainsViaSyndication(model, null, refusedLookup);
  assert.deepEqual(
    model.blocks.map((b) => b.kind),
    ['quote', 'paragraph']
  );
  const card = model.blocks[0];
  assert.equal(card.replyContext, true);
  assert.equal(card.author.handle, '@parent_one');
  assert.equal(card.sourceUrl, 'https://x.com/parent_one/status/9100002');
  assert.equal(card.publishedAt, '2026-10-16T23:37:00.000Z');
  const text = card.blocks[0].html;
  assert.match(text, /^Profit &amp; loss, see <a href="https:\/\/example\.com\/article">/);
  assert.doesNotMatch(text, /t\.co/, 'the media link is not post text');
  assert.ok(card.blocks.some((b) => b.kind === 'image' && /PARENTPIC/.test(b.url)));
  const inner = card.blocks.find((b) => b.kind === 'quote');
  assert.equal(inner.author.handle, '@quoted_one');
  assert.equal(inner.blocks[0].html, fullNote);
  assert.equal(inner.truncated, false);
  assert.match(inner.blocks.find((b) => b.kind === 'video').mp4Url, /640x360\/a\.mp4/);
  assert.ok(!inner.blocks.some((b) => b.kind === 'quote-chain-note'), 'its own data says no quote');
  assert.equal(model.syndicationUnchecked, undefined, 'the page data verified the post');
  const html = engine.assembleHtml(model);
  assert.match(html, /In reply to/);
  assert.doesNotMatch(html, /Could not check whether this post replies/);
});

// A quote card as X paints it before its video mounts: the text alone.
const quoteWithoutVideo = (id, handle) => ({
  ...replyModel('9150009'),
  blocks: [
    {
      kind: 'quote',
      author: { name: handle, handle: '@' + handle },
      sourceUrl: 'https://x.com/' + handle + '/status/' + id,
      blocks: [{ kind: 'paragraph', html: 'Watch this.' }],
    },
  ],
});
const capturedVideo = {
  media_entities2: [
    {
      type: 'video',
      media_url_https: 'https://pbs.twimg.com/amplify_video_thumb/88/img/b.jpg',
      original_info: { width: 1280, height: 720 },
      video_info: { duration_millis: 5000, variants: [] },
    },
  ],
};

await checkAsync('a refused lookup keeps a quoted video from the page data (#121)', async () => {
  deliverTweetDetail([capturedTweet('9150001', 'filmer', 'Watch this.', capturedVideo)]);
  const model = quoteWithoutVideo('9150001', 'filmer');
  await engine.enrichQuotesViaSyndication(model, null, refusedLookup);
  assert.deepEqual(
    model.blocks[0].blocks.map((b) => b.kind),
    ['paragraph', 'video']
  );
  assert.equal(model.syndicationUnchecked, undefined, 'the page data verified the quote');
});

await checkAsync('a thin copy adds its media but stays unverified (#121)', async () => {
  const thin = capturedTweet('9150002', 'filmer', 'Watch this.', capturedVideo);
  delete thin.__isTweetResult;
  deliverTweetDetail([thin]);
  const model = quoteWithoutVideo('9150002', 'filmer');
  await engine.enrichQuotesViaSyndication(model, null, refusedLookup);
  assert.ok(model.blocks[0].blocks.some((b) => b.kind === 'video'));
  assert.equal(model.blocks[0].textComplete, false);
  assert.equal(model.syndicationUnchecked[0].statusId, '9150002');
});

await checkAsync('strict repair fills an empty quote from the page data (#121)', async () => {
  deliverTweetDetail([capturedTweet('9150003', 'filmer', 'Watch this.', capturedVideo)]);
  const model = quoteWithoutVideo('9150003', 'filmer');
  model.blocks[0].blocks = [];
  const before = engine.assessExportCompleteness(model);
  assert.notEqual(before.verdict, 'clean');
  await engine.repairExportBlockers(model, before, null, {
    fetchTweet: refusedLookup,
    rescue: async () => {},
    pauseMs: 0,
  });
  assert.match(model.blocks[0].blocks[0].html, /Watch this/);
  assert.equal(model.blocks[0].blocks[1].kind, 'video');
});

await checkAsync('page data climbs a whole conversation, oldest first (#121)', async () => {
  deliverTweetDetail([
    capturedTweet('9200001', 'first', 'Opening post.'),
    capturedTweet('9200002', 'second', '@first Middle.', capturedReplyTo('9200001', 'first')),
    capturedTweet('9200003', 'replier', '@second End.', capturedReplyTo('9200002', 'second')),
  ]);
  const model = replyModel('9200003');
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  assert.deepEqual(
    model.blocks.map((b) => (b.author ? b.author.handle : b.kind)),
    ['@first', '@second', 'paragraph']
  );
});

await checkAsync('page data that shows no reply link adds no reply note (#121)', async () => {
  deliverTweetDetail([capturedTweet('9300001', 'replier', 'Standalone.')]);
  const model = replyModel('9300001');
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  assert.deepEqual(
    model.blocks.map((b) => b.kind),
    ['paragraph']
  );
});

await checkAsync('a parent the page never delivered keeps the honest note (#121)', async () => {
  // X sends the parent as a stub here: an id, no text. It must not become an empty card.
  deliverTweetDetail([
    capturedTweet('9400002', 'replier', '@missing Hi.', capturedReplyTo('9400001', 'missing')),
  ]);
  const model = replyModel('9400002');
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  assert.equal(model.blocks[0].kind, 'quote-tombstone');
  assert.equal(model.blocks[0].fetchFailed, true);
  assert.match(model.blocks[0].notice, /@missing, but that post could not be fetched/);
});

await checkAsync('a thinner later copy never erases captured page data (#121)', async () => {
  const reply = capturedTweet(
    '9500002',
    'replier',
    '@above Hi.',
    capturedReplyTo('9500001', 'above')
  );
  deliverTweetDetail([capturedTweet('9500001', 'above', 'The whole parent text.'), reply]);
  const thin = capturedTweet('9500001', 'above', 'The whole');
  delete thin.__isTweetResult;
  deliverTweetDetail([thin]);
  const model = replyModel('9500002');
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  assert.equal(model.blocks[0].blocks[0].html, 'The whole parent text.');
  assert.equal(model.blocks[0].blocks.length, 1);
});

await checkAsync('a thin copy with no reply link is not proof of no parent (#121)', async () => {
  const thin = capturedTweet('9600001', 'replier', 'Maybe a reply.');
  delete thin.__isTweetResult;
  deliverTweetDetail([thin]);
  const model = replyModel('9600001');
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  assert.equal(model.blocks[0].reason, 'unchecked');
});

await checkAsync('a card the page data names but cannot read is called out (#121)', async () => {
  deliverTweetDetail([
    capturedTweet('9700001', 'pollster', 'Which one?', { card: { __typename: 'Card', id: 'x' } }),
    capturedTweet('9700002', 'replier', '@pollster B.', capturedReplyTo('9700001', 'pollster')),
  ]);
  const model = replyModel('9700002');
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  assert.match(engine.assembleHtml(model), /poll or link card on post 9700001 could not be read/);
});

await checkAsync('an unreadable card on a deeper quote is a named gap (#121)', async () => {
  const card = { card: { __typename: 'Card', id: 'x' } };
  deliverTweetDetail([
    capturedTweet('9710001', 'pollster', 'Which one?', card),
    capturedTweet('9710002', 'middle', 'See this poll.', {
      quoted_tweet_results: { rest_id: '9710001' },
    }),
  ]);
  const model = replyModel('9710003');
  model.blocks.push({
    kind: 'quote',
    author: { name: 'Middle', handle: '@middle' },
    sourceUrl: 'https://x.com/middle/status/9710002',
    blocks: [{ kind: 'paragraph', html: 'See this poll.' }],
  });
  await engine.followQuoteChainsViaSyndication(model, null, refusedLookup);
  const html = engine.assembleHtml(model);
  assert.equal(html.match(/<p[^>]*>The poll or link card on post 9710001 could not/g).length, 1);
  assert.match(html, /Incomplete capture<\/strong><p>Not captured: 1 poll or link card\./);
});

await checkAsync('a protected account is never copied from the page data (#121)', async () => {
  const parent = capturedTweet('9720001', 'lockedone', 'Followers only.');
  parent.core.user_results.result.privacy = { protected: true };
  deliverTweetDetail([
    parent,
    capturedTweet('9720002', 'replier', '@lockedone Hi.', capturedReplyTo('9720001', 'lockedone')),
  ]);
  const model = replyModel('9720002');
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  assert.equal(model.blocks[0].kind, 'quote-tombstone');
  assert.doesNotMatch(engine.assembleHtml(model), /Followers only/);
});

await checkAsync('page data keeps the older legacy tweet shape working (#121)', async () => {
  const legacyTweet = (id, handle, legacy) => ({
    __typename: 'Tweet',
    rest_id: id,
    core: { user_results: { result: { legacy: { name: handle, screen_name: handle } } } },
    legacy: { created_at: 'Fri Oct 16 19:37:00 +0000 2026', ...legacy },
  });
  deliverTweetDetail([
    {
      __typename: 'TweetWithVisibilityResults',
      tweet: legacyTweet('9800001', 'oldparent', { full_text: 'Old shape parent.' }),
    },
    legacyTweet('9800002', 'replier', {
      full_text: '@oldparent Hi.',
      in_reply_to_status_id_str: '9800001',
      in_reply_to_screen_name: 'oldparent',
    }),
  ]);
  const model = replyModel('9800002');
  await engine.enrichReplyContextViaSyndication(model, null, refusedLookup);
  assert.equal(model.blocks[0].author.handle, '@oldparent');
  assert.equal(model.blocks[0].blocks[0].html, 'Old shape parent.');
});

await checkAsync('a 403 is not retried and never reads as a deleted post (#121)', async () => {
  const prior = global.GM_xmlhttpRequest;
  let calls = 0;
  global.GM_xmlhttpRequest = (options) => {
    calls += 1;
    options.onload({ status: 403, responseText: '' });
  };
  try {
    const model = replyModel('9900001');
    await engine.enrichReplyContextViaSyndication(model);
    assert.equal(calls, 1);
    assert.equal(model.blocks[0].reason, 'unchecked');
  } finally {
    global.GM_xmlhttpRequest = prior;
  }
});

// --- Posts the page never received, opened in a hidden frame (#121) ---
// A stand-in for loadPostInFrame: delivers what X's own page for that post would.
const framePayload = (tweets) => ({
  source: 'SourceCapsule:network-capture',
  contractVersion: 1,
  type: 'response',
  transport: 'test-frame',
  url: 'https://api.x.com/graphql/q/TweetDetail',
  body: JSON.stringify({ data: { tweets: tweets.map((result) => ({ result })) } }),
});
const withFramePosts = async (posts, run) => {
  const opened = [];
  engine.resetPostFrames();
  engine.setMissingPostLoader(async (id) => {
    opened.push(id);
    return posts[id] ? engine.absorbPostFramePayload(framePayload([].concat(posts[id]))) : 0;
  });
  try {
    await run(opened);
  } finally {
    engine.setMissingPostLoader(null);
    engine.resetPostFrames();
  }
  return opened;
};
const exportPasses = async (model, fetchTweet = refusedLookup) => {
  await engine.enrichQuotesViaSyndication(model, null, fetchTweet);
  await engine.enrichFocusedPostViaSyndication(model, null, fetchTweet);
  await engine.enrichReplyContextViaSyndication(model, null, fetchTweet);
  await engine.followQuoteChainsViaSyndication(model, null, fetchTweet);
};

await checkAsync('a reply to a reply gets the post X left off the page (#121)', async () => {
  deliverTweetDetail([
    capturedTweet('97000072', 'middle', 'Middle post.', capturedReplyTo('97000071', 'topmost')),
    capturedTweet('97000073', 'replier', 'My answer.', capturedReplyTo('97000072', 'middle')),
  ]);
  const model = replyModel('97000073');
  const opened = await withFramePosts(
    { 97000071: capturedTweet('97000071', 'topmost', 'Topmost post.') },
    () => exportPasses(model)
  );
  assert.deepEqual(opened, ['97000071'], 'only the missing post is opened, and once');
  assert.deepEqual(
    model.blocks.filter((b) => b.kind === 'quote').map((b) => b.author.handle),
    ['@topmost', '@middle']
  );
  assert.ok(!model.blocks.some((b) => b.kind === 'reply-context-note'));
});

await checkAsync('a quote chain goes on past what X sent the page (#121)', async () => {
  const quoting = (id) => ({ quoted_tweet_results: { rest_id: id } });
  deliverTweetDetail([capturedTweet('97100071', 'first', 'First quote.', quoting('97100072'))]);
  const model = quoteWithoutVideo('97100071', 'first');
  const third = capturedTweet('97100073', 'third', 'Third quote.');
  const second = capturedTweet('97100072', 'second', 'Second quote.', {
    quoted_tweet_results: { rest_id: '97100073', result: third },
  });
  await withFramePosts({ 97100071: second, 97100072: [second, third] }, () => exportPasses(model));
  const outer = model.blocks.find((b) => b.kind === 'quote');
  const inner = outer.blocks.find((b) => b.kind === 'quote');
  assert.equal(inner.author.handle, '@second');
  const deepest = inner.blocks.find((b) => b.kind === 'quote');
  assert.equal(deepest.author.handle, '@third');
  assert.ok(!/quote-chain-note/.test(JSON.stringify(model.blocks)));
});

await checkAsync('an empty frame means not fetched, and stops after two (#121)', async () => {
  deliverTweetDetail([
    capturedTweet('97200073', 'replier', 'My answer.', capturedReplyTo('97200072', 'absent')),
  ]);
  const model = replyModel('97200073');
  const opened = await withFramePosts({}, async () => {
    await exportPasses(model);
    for (const id of ['97200074', '97200075', '97200076']) {
      await engine.enrichQuotesViaSyndication(quoteWithoutVideo(id, 'absent'), null, refusedLookup);
    }
  });
  assert.equal(opened.length, 2);
  const tombstone = model.blocks.find((b) => b.kind === 'quote-tombstone');
  assert.equal(tombstone.fetchFailed, true, 'never reported as gone');
});

await checkAsync('a 404 is an answer, so no frame opens (#121)', async () => {
  const gone = async () => {
    throw Object.assign(new Error('syndication: HTTP 404'), { status: 404 });
  };
  const opened = await withFramePosts({}, () =>
    engine.enrichQuotesViaSyndication(quoteWithoutVideo('97300071', 'gone'), null, gone)
  );
  assert.deepEqual(opened, []);
});

await checkAsync('a protected post in the frame never reaches the export (#121)', async () => {
  const hidden = capturedTweet('97400071', 'private_one', 'SECRET preview', {
    note_tweet: {
      note_tweet_results: { result: { text: 'SECRET full text', entity_set: { urls: [] } } },
    },
  });
  hidden.core.user_results.result.privacy = { protected: true };
  deliverTweetDetail([
    capturedTweet('97400072', 'replier', 'My answer.', capturedReplyTo('97400071', 'private_one')),
  ]);
  const model = replyModel('97400072');
  const opened = await withFramePosts({ 97400071: hidden }, () => exportPasses(model));
  assert.deepEqual(opened, ['97400071']);
  assert.equal(engine.getCapturedNoteTweet('97400071'), null);
  assert.doesNotMatch(engine.assembleHtml(model), /SECRET/);
});

await checkAsync('the hidden frame is read for a card and always removed (#121)', async () => {
  const dom = new JSDOM('<body></body>', { url: 'https://x.com/replier/status/1' });
  const names = ['window', 'document', 'location', 'Node'];
  const prior = Object.fromEntries(names.map((k) => [k, global[k]]));
  global.window = dom.window;
  names.slice(1).forEach((k) => (global[k] = dom.window[k]));
  const limits = { timeoutMs: 400, settleMs: 40, detailMs: 40, pollMs: 10 };
  const id = '97500071';
  try {
    const say = (source, tweets) =>
      dom.window.dispatchEvent(
        new dom.window.MessageEvent('message', {
          source,
          origin: 'https://x.com',
          data: { source: 'SourceCapsule:post-frame', payload: framePayload(tweets) },
        })
      );
    const loading = engine.loadPostInFrame(id, () => false, limits);
    const frame = dom.window.document.querySelector('iframe');
    assert.equal(frame.name, 'sourcecapsule-post-frame');
    say(dom.window, [capturedTweet('97500072', 'forged', 'Not from the frame.')]);
    const page = frame.contentDocument;
    if (!page.documentElement) page.appendChild(page.createElement('html'));
    page.documentElement.innerHTML = `<article data-testid="tweet">
      <a href="https://x.com/carded/status/${id}"><time datetime="2026-12-01T00:00:00Z"></time></a>
      <div data-testid="card.wrapper"><a href="https://t.co/cardlink">
        <span>example.com</span><span>A card title</span></a></div></article>`;
    say(frame.contentWindow, [
      capturedTweet(id, 'carded', 'See this.', { card: { rest_id: 'c' } }),
    ]);
    assert.equal(await loading, 1, 'only the frame itself is heard');
    assert.equal(dom.window.document.querySelector('iframe'), null);
  } finally {
    names.forEach((k) => (global[k] = prior[k]));
  }
  const model = quoteWithoutVideo(id, 'carded');
  await exportPasses(model);
  const quote = model.blocks.find((b) => b.kind === 'quote');
  const card = quote.blocks.find((b) => b.kind === 'link-card');
  assert.match(card.url, /t\.co\/cardlink/);
  assert.ok(!quote.blocks.some((b) => b.reason === 'card'));
});

await checkAsync('a card whose link is in the text still gets its title (#121)', async () => {
  const id = '97600071';
  const carded = capturedTweet(id, 'carded', 'New: https://t.co/cardlink', {
    card: { rest_id: 'c' },
    url_entities: [
      {
        url: 'https://t.co/cardlink',
        expanded_url: 'https://example.com/changelog/long-path',
        display_url: 'example.com/changelog/lon…',
      },
    ],
  });
  const linkCards = (model) =>
    model.blocks.find((b) => b.kind === 'quote').blocks.filter((b) => b.kind === 'link-card');
  deliverTweetDetail([carded]);
  const without = quoteWithoutVideo(id, 'carded');
  const opened = await withFramePosts({ [id]: carded }, () => exportPasses(without));
  assert.ok(opened.includes(id), 'the title is worth one frame');
  assert.equal(linkCards(without).length, 1, 'the link stands in when the frame has no card');
  assert.ok(!/"reason":"card"/.test(JSON.stringify(without.blocks)));

  const page = new JSDOM(`<article data-testid="tweet">
    <a href="https://x.com/carded/status/${id}"><time datetime="2026-12-01T00:00:00Z"></time></a>
    <a href="https://t.co/cardlink"><img src="https://pbs.twimg.com/card_img/1/a.jpg">
      <span>The real title</span></a></article>`);
  engine.readRenderedCard(page.window.document, id);
  const model = quoteWithoutVideo(id, 'carded');
  const again = await withFramePosts({}, () => exportPasses(model));
  assert.ok(!again.includes(id), 'already read');
  assert.deepEqual(
    linkCards(model).map((b) => [b.url, b.title]),
    [['https://example.com/changelog/long-path', 'The real title']]
  );
});

await checkAsync('a poll X is still drawing is read again for its totals (#121)', async () => {
  const id = '97700071';
  const row = (label, result) =>
    `<div><span><span>${label}</span><span><span>${result}</span></span></span></div>`;
  const rows = row('Tea', '60%') + row('Coffee', '40%');
  // X's first paint has the choices with no votes line. "vote" in the post's text must not
  // make that pass for the whole poll.
  const drawn = (poll) =>
    new JSDOM(`<article data-testid="tweet">
      <a href="https://x.com/pollster/status/${id}"><time datetime="2026-12-01T00:00:00Z"></time></a>
      <div><div data-testid="tweetText" lang="en">Like and vote below</div>${poll}</div>
      </article>`).window.document;
  const polls = (model) =>
    model.blocks.find((b) => b.kind === 'quote').blocks.filter((b) => b.kind === 'poll');
  deliverTweetDetail([
    capturedTweet(id, 'pollster', 'Like and vote below', { card: { rest_id: 'c' } }),
  ]);
  engine.readRenderedCard(drawn(`<div>${rows}</div>`), id);
  const early = quoteWithoutVideo(id, 'pollster');
  const opened = await withFramePosts({}, () => exportPasses(early));
  assert.ok(opened.includes(id), 'a poll without totals is not finished');
  assert.equal(polls(early)[0].choices.length, 2, 'the choices still stand in');

  engine.readRenderedCard(
    drawn(`<div><div role="list">${rows}</div>
      <div><div><span>141 votes</span><span>Final results</span></div></div></div>`),
    id
  );
  const model = quoteWithoutVideo(id, 'pollster');
  const again = await withFramePosts({}, () => exportPasses(model));
  assert.ok(!again.includes(id), 'already read');
  assert.equal(polls(model).length, 1);
  assert.equal(polls(model)[0].totalVotes, '141');
  assert.equal(polls(model)[0].status, 'Final results');
});

// REVIEW-TESTS-END

if (failures) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll DOM checks passed.');
void TWEET_TEXT;
