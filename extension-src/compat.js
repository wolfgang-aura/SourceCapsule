(function () {
  'use strict';

  globalThis.__SOURCECAPSULE_EXTENSION__ = true;

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToBuffer(value) {
    const binary = atob(value || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function friendlyExtensionError(message) {
    if (/extension context invalidated/i.test(String(message || ''))) {
      return 'SourceCapsule was reloaded. Refresh this X page and try again.';
    }
    return message || 'Extension request failed.';
  }

  async function directHttpRequest(details, fetchImpl = fetch) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), details.timeout || 30000);
    try {
      const response = await fetchImpl(details.url, {
        method: details.method || 'GET',
        headers: details.headers || {},
        body: details.data == null ? undefined : details.data,
        credentials: 'omit',
        referrer: details.referrer,
        referrerPolicy: details.referrerPolicy,
        signal: controller.signal,
      });
      const buffer = await response.arrayBuffer();
      const responseHeaders = Array.from(response.headers.entries())
        .map(([name, value]) => `${name}: ${value}`)
        .join('\r\n');
      // Same contract as the proxy path: a binary reply carries no responseText. This
      // fallback is what large videos take, so a decoded copy would double their memory.
      if (details.responseType === 'arraybuffer') {
        return { status: response.status, response: buffer, responseHeaders };
      }
      const text = new TextDecoder().decode(buffer);
      return { status: response.status, response: text, responseText: text, responseHeaders };
    } finally {
      clearTimeout(timer);
    }
  }

  globalThis.GM_registerMenuCommand = () => null;
  globalThis.GM_unregisterMenuCommand = () => {};
  globalThis.GM_xmlhttpRequest = (details) => {
    const data = details.data;
    let bodyText = null;
    let bodyBase64 = null;
    if (typeof data === 'string') bodyText = data;
    else if (data instanceof ArrayBuffer) bodyBase64 = bytesToBase64(new Uint8Array(data));
    else if (ArrayBuffer.isView(data)) {
      bodyBase64 = bytesToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    }
    const request = {
      type: 'sourcecapsule:http',
      request: {
        method: details.method || 'GET',
        url: details.url,
        headers: details.headers || {},
        bodyText,
        bodyBase64,
        responseType: details.responseType === 'arraybuffer' ? 'arraybuffer' : 'text',
        timeout: details.timeout || 30000,
        referrer: details.referrer,
        referrerPolicy: details.referrerPolicy,
      },
    };
    const fail = (rawMessage) => {
      const message = friendlyExtensionError(rawMessage);
      if (/timeout/i.test(message)) details.ontimeout && details.ontimeout();
      else details.onerror && details.onerror({ error: message, message });
    };
    // The background answers every request through sendResponse, including refusals
    // (unapproved host) and fetch failures or timeouts. A direct request is only for a
    // messaging channel that could not carry the request at all, and then only for
    // methods that are safe to repeat: re-sending a POST/PUT/DELETE could apply it twice.
    const canRepeat = /^(GET|HEAD)$/i.test(details.method || 'GET');
    const fallback = (rawMessage) => {
      if (!canRepeat) {
        fail(rawMessage);
        return;
      }
      directHttpRequest(details)
        .then((result) => details.onload && details.onload(result))
        .catch((error) =>
          fail(`${friendlyExtensionError(rawMessage)}; direct fallback failed: ${error.message}`)
        );
    };
    try {
      chrome.runtime.sendMessage(request, (result) => {
        if (chrome.runtime.lastError) {
          // No receiver, context invalidated, port closed: the channel itself failed.
          fallback(chrome.runtime.lastError.message);
          return;
        }
        if (!result || !result.ok) {
          // The background answered (refusal, timeout, fetch error) or said nothing.
          // Either way the request must not be replayed around it.
          fail((result && result.error) || 'SourceCapsule background returned no result.');
          return;
        }
        const response =
          details.responseType === 'arraybuffer'
            ? base64ToBuffer(result.bodyBase64)
            : result.responseText;
        details.onload &&
          details.onload({
            status: result.status,
            response,
            // Absent for binary replies; callers that ask for an arraybuffer read `response`.
            responseText: result.responseText,
            responseHeaders: result.responseHeaders,
          });
      });
    } catch (error) {
      fallback(error.message);
    }
  };

  // Wake the service worker whenever an X page loads. The worker's startup is what
  // (re)opens the native messaging port for local automation, and an idle worker has no
  // other reason to start: the CLI cannot reach it, because the host it would talk to is
  // only spawned by the worker itself. The message needs no handler; starting is the point.
  try {
    // The hidden post frame is part of a page that already said hello.
    const framed = typeof window !== 'undefined' && window.top !== window.self;
    if (!framed && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'sourcecapsule:hello' }, () => {
        void chrome.runtime.lastError; // no listener answers this; ignore the noise
      });
    }
  } catch {
    /* waking the worker is best effort */
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { directHttpRequest, friendlyExtensionError };
  }
})();
