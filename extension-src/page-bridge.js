(function () {
  'use strict';

  const SOURCE = 'SourceCapsule:network-capture';
  const FOLDER_SOURCE = 'SourceCapsule:folder-picker';
  const FOLDER_REQUEST_EVENT = 'sourcecapsule:pick-directory';
  const MAX_BODY_CHARS = 6_000_000;
  // Rate cap, not a lifetime cap: X is a long-lived SPA, and a cap that never resets
  // silenced the bridge for the rest of the session. Responses over the cap are
  // counted and reported on the next message. Keep identical to the other two tees
  // (installUnsafeWindowNetworkCapture, networkCaptureBridgeSource).
  const RATE_WINDOW_MS = 10000;
  const MAX_PER_WINDOW = 100;
  // In frames, only the one the userscript opens for a missing post (POST_FRAME_NAME).
  if (window.top !== window.self && window.name !== 'sourcecapsule-post-frame') return;
  if (window.__SourceCapsuleExtensionBridgeInstalled) return;
  window.__SourceCapsuleExtensionBridgeInstalled = true;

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
  // Must stay aligned with networkCapturePatterns() in sourcecapsule.user.js.
  // `conversation_id_str` is required for the reply archive: a page of plain
  // text replies matches none of the media/note/quote terms.
  const bodyPattern =
    /video_info|variants|video\.twimg\.com|amplify_video|ext_tw_video|tweet_video|note_tweet|quoted_status|conversation_id_str|full_text/i;
  const urlPattern =
    /\/graphql\/|\/i\/api\/|TweetDetail|TweetResult|Article|UserTweets|HomeTimeline|SearchTimeline/i;
  const shouldRead = (url, contentType) =>
    /json|javascript|text/i.test(contentType || '') || urlPattern.test(url || '');
  const emit = (url, body, transport) => {
    try {
      if (!body) return;
      const text = String(body);
      if (!bodyPattern.test(text) && !/SearchTimeline|TweetDetail/i.test(url || '')) return;
      if (!admit()) return;
      window.postMessage(
        {
          source: SOURCE,
          contractVersion: 1,
          type: 'response',
          url: String(url || '').slice(0, 4096),
          transport: `extension-main:${transport}`,
          dropped,
          truncated: text.length > MAX_BODY_CHARS,
          body: text.slice(0, MAX_BODY_CHARS),
        },
        window.location.origin
      );
    } catch {
      // Passive capture must never interfere with X.
    }
  };
  const announce = () =>
    window.postMessage(
      {
        source: SOURCE,
        contractVersion: 1,
        type: 'installed',
        transport: 'extension-main',
        folderPickerAvailable: typeof window.showDirectoryPicker === 'function',
      },
      window.location.origin
    );
  window.addEventListener('message', (event) => {
    if (
      event.source === window &&
      (!event.origin || event.origin === window.location.origin) &&
      event.data &&
      event.data.source === SOURCE &&
      event.data.type === 'ping'
    )
      announce();
  });

  let folderPickerPending = false;
  const postFolderResult = (requestId, result) => {
    window.postMessage(
      {
        source: FOLDER_SOURCE,
        contractVersion: 1,
        type: 'result',
        requestId,
        ...result,
      },
      window.location.origin
    );
  };
  window.addEventListener(FOLDER_REQUEST_EVENT, async (event) => {
    const detail = event && event.detail;
    const requestId = detail && String(detail.requestId || '');
    if (
      folderPickerPending ||
      !detail ||
      detail.source !== FOLDER_SOURCE ||
      detail.contractVersion !== 1 ||
      !/^[A-Za-z0-9_-]{8,100}$/.test(requestId)
    )
      return;
    if (typeof window.showDirectoryPicker !== 'function') {
      postFolderResult(requestId, {
        ok: false,
        errorName: 'NotSupportedError',
        error: 'This browser does not expose the folder picker on X pages.',
      });
      return;
    }
    folderPickerPending = true;
    try {
      const handle = await window.showDirectoryPicker({
        id: 'sourcecapsule',
        mode: 'readwrite',
      });
      postFolderResult(requestId, { ok: true, handle });
    } catch (error) {
      postFolderResult(requestId, {
        ok: false,
        errorName: String((error && error.name) || 'Error').slice(0, 80),
        error: String((error && error.message) || 'Folder selection failed.').slice(0, 500),
      });
    } finally {
      folderPickerPending = false;
    }
  });

  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function (...args) {
      const responsePromise = originalFetch.apply(this, args);
      responsePromise
        .then((response) => {
          try {
            const url =
              response.url ||
              (typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '');
            const contentType =
              response.headers && response.headers.get
                ? response.headers.get('content-type') || ''
                : '';
            if (!response.clone || !shouldRead(url, contentType)) return;
            response
              .clone()
              .text()
              .then((body) => emit(url, body, 'fetch'))
              .catch(() => {});
          } catch {
            // Ignore observation failures.
          }
        })
        .catch(() => {});
      return responsePromise;
    };
  }

  const proto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (proto && proto.open && proto.send) {
    const originalOpen = proto.open;
    const originalSend = proto.send;
    proto.open = function (method, url, ...rest) {
      this.__SourceCapsuleUrl = String(url || '');
      return originalOpen.call(this, method, url, ...rest);
    };
    proto.send = function (...args) {
      this.addEventListener(
        'loadend',
        () => {
          try {
            const url = this.__SourceCapsuleUrl || this.responseURL || '';
            const contentType = this.getResponseHeader
              ? this.getResponseHeader('content-type') || ''
              : '';
            if (!shouldRead(url, contentType)) return;
            const body =
              !this.responseType || this.responseType === 'text'
                ? this.responseText || ''
                : this.responseType === 'json' && this.response
                  ? JSON.stringify(this.response)
                  : '';
            emit(url, body, 'xhr');
          } catch {
            // Ignore observation failures.
          }
        },
        { once: true }
      );
      return originalSend.apply(this, args);
    };
  }

  // The userscript runs in the isolated world under the extension, where X's own
  // history.pushState/replaceState calls never reach its patch. Tell it about in-app
  // navigation from here (MAIN world) so per-page capture state is reset.
  const history = window.history;
  if (history) {
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      if (typeof original !== 'function') continue;
      history[method] = function (...args) {
        const result = original.apply(this, args);
        try {
          window.postMessage(
            { source: 'SourceCapsule:navigation', contractVersion: 1, type: 'navigate' },
            window.location.origin
          );
        } catch {
          // Observation must never interfere with X's router.
        }
        return result;
      };
    }
  }

  announce();
})();
