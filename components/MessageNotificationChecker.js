import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';

const CACHE_KEY = '@message_badge_counts';
const CHECK_COOLDOWN_MS = 60 * 1000;
const CHECK_TIMEOUT_MS = 20 * 1000;

export function getSupportedMessageProvider(id, platform) {
  const bId = platform?.blueprintId;
  if (bId === 'instagram' || id === 'instagram' || platform?.url?.includes('instagram.com')) {
    return 'instagram';
  }
  if (bId === 'linkedin' || id === 'linkedin' || platform?.url?.includes('linkedin.com')) {
    return 'linkedin';
  }
  return null;
}

export async function loadCachedMessageCounts() {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const getInstagramBeforeLoadJS = () => `
(function() {
  if (window.__useIntentIgSnifferInstalled) return true;
  window.__useIntentIgSnifferInstalled = true;
  window.__useIntentIgSniffedCount = null;

  function extractCountFromPayload(obj, depth) {
    if (!obj || typeof obj !== 'object' || depth > 6) return null;
    if (obj.inbox && typeof obj.inbox.unseen_count === 'number') {
      return obj.inbox.unseen_count;
    }
    if (typeof obj.direct_badge_count === 'number') {
      return obj.direct_badge_count;
    }
    if (typeof obj.badge_count === 'number' && !('activity_counts' in obj)) {
      return obj.badge_count;
    }
    if (obj.xdt_api__v1__direct_v2__inbox && typeof obj.xdt_api__v1__direct_v2__inbox.inbox?.unseen_count === 'number') {
      return obj.xdt_api__v1__direct_v2__inbox.inbox.unseen_count;
    }
    if (obj.viewer && typeof obj.viewer.unread_direct_count === 'number') {
      return obj.viewer.unread_direct_count;
    }
    for (const key of Object.keys(obj)) {
      if (key === 'inbox' || key === 'data' || key.toLowerCase().includes('direct') || key.toLowerCase().includes('badge')) {
        const found = extractCountFromPayload(obj[key], depth + 1);
        if (found !== null) return found;
      }
    }
    return null;
  }

  function inspectResponse(url, text) {
    try {
      if (!url || !text) return;
      const u = String(url);
      if (!/(direct|inbox|badge|graphql)/i.test(u)) return;
      if (!/(unseen_count|badge_count|direct_v2|unread_direct)/i.test(text)) return;
      const parsed = JSON.parse(text);
      const count = extractCountFromPayload(parsed, 0);
      if (typeof count === 'number' && count >= 0) {
        if (window.__useIntentIgSniffedCount === null || count > window.__useIntentIgSniffedCount) {
          window.__useIntentIgSniffedCount = count;
        }
      }
    } catch (e) {}
  }

  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(input, init) {
      const url = typeof input === 'string' ? input : input?.url;
      return origFetch.apply(this, arguments).then(function(res) {
        try {
          if (res && res.ok && url && /(direct|inbox|badge|graphql)/i.test(String(url))) {
            res.clone().text().then(function(txt) { inspectResponse(url, txt); }).catch(function() {});
          }
        } catch (e) {}
        return res;
      });
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url) {
    this.__useIntentUrl = url;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    this.addEventListener('load', function() {
      try {
        if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
          inspectResponse(this.__useIntentUrl, this.responseText);
        }
      } catch (e) {}
    });
    return origSend.apply(this, arguments);
  };

  return true;
})();
`;

const getInstagramCheckJS = () => `
(function() {
  if (window.__useIntentMsgCheckStarted) return true;
  window.__useIntentMsgCheckStarted = true;

  let done = false;
  function sendResult(count, source) {
    if (done) return;
    done = true;
    const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    window.ReactNativeWebView.postMessage(
      JSON.stringify({ type: 'MESSAGE_COUNT', count: safeCount, source: source || 'unknown' })
    );
  }

  function muteAndHideMedia() {
    try {
      if (!document.getElementById('useintent-mute-style')) {
        const s = document.createElement('style');
        s.id = 'useintent-mute-style';
        s.textContent = 'video, audio { display: none !important; }';
        (document.head || document.documentElement).appendChild(s);
      }
      document.querySelectorAll('video, audio').forEach(m => {
        m.muted = true;
        m.pause();
      });
    } catch (e) {}
  }
  muteAndHideMedia();

  if (/\\/accounts\\/login|\\/challenge|\\/consent/i.test(window.location.pathname)) {
    sendResult(0, 'login_redirect');
    return true;
  }

  function getCookie(name) {
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : '';
  }

  function extractNumberFromLabel(label) {
    if (!label) return null;
    const m =
      label.match(/(\\d+)\\s*(?:unread|new|non lu|nouve|message|notif|chat)/i) ||
      label.match(/(?:direct|messag|messenger)[^\\d]*(\\d+)/i);
    return m ? parseInt(m[1], 10) : null;
  }

  function readFromDOM() {
    try {
      const candidates = new Set();

      document.querySelectorAll('a[href*="/direct/"]').forEach(el => {
        candidates.add(el);
        if (el.parentElement) candidates.add(el.parentElement);
      });

      document.querySelectorAll(
        'svg[aria-label*="Direct" i], svg[aria-label*="Messag" i], svg[aria-label*="Messenger" i], [aria-label*="Direct" i], [aria-label*="Messenger" i]'
      ).forEach(el => {
        const aria = (el.getAttribute('aria-label') || '').toLowerCase();
        if (aria.includes('notification') && !aria.includes('direct') && !aria.includes('messag') && !aria.includes('messenger')) {
          return;
        }
        const anchor = el.closest('a') || el.closest('div[role="button"]') || el.parentElement;
        if (anchor) {
          candidates.add(anchor);
          if (anchor.parentElement && anchor.parentElement.querySelectorAll('a, svg').length <= 2) {
            candidates.add(anchor.parentElement);
          }
        }
      });

      if (candidates.size === 0) return { navFound: false, count: null };

      for (const el of candidates) {
        const directLabel = el.getAttribute && el.getAttribute('aria-label');
        const fromSelf = extractNumberFromLabel(directLabel);
        if (fromSelf !== null) {
          return { navFound: true, count: fromSelf };
        }

        const labeledChildren = el.querySelectorAll('[aria-label]');
        for (const child of labeledChildren) {
          const fromChild = extractNumberFromLabel(child.getAttribute('aria-label'));
          if (fromChild !== null) {
            return { navFound: true, count: fromChild };
          }
        }

        const leafNodes = el.querySelectorAll('span, div');
        for (const node of leafNodes) {
          if (node.children.length === 0) {
            const txt = (node.textContent || '').trim();
            if (/^\\d{1,3}\\+?$/.test(txt)) {
              return { navFound: true, count: parseInt(txt, 10) };
            }
          }
        }
      }

      return { navFound: true, count: 0 };
    } catch (e) {}
    return { navFound: false, count: null };
  }

  async function fetchFromAPI() {
    const csrf = getCookie('csrftoken');
    const appIds = ['936619743392459', '1217981644879628'];

    for (const appId of appIds) {
      const headers = {
        'x-ig-app-id': appId,
        'x-requested-with': 'XMLHttpRequest',
        'accept': '*/*'
      };
      if (csrf) headers['x-csrftoken'] = csrf;

      try {
        const inboxRes = await fetch(
          '/api/v1/direct_v2/inbox/?visual_message_return_type=unseen&thread_message_limit=1&persistentBadging=true&limit=20',
          { credentials: 'include', headers }
        );
        if (inboxRes.ok) {
          const data = await inboxRes.json();
          if (typeof data?.inbox?.unseen_count === 'number') {
            return data.inbox.unseen_count;
          }
          if (Array.isArray(data?.inbox?.threads)) {
            return data.inbox.threads.filter(t => t && t.read_state === 1).length;
          }
        }
      } catch (e) {}
    }

    return null;
  }

  (async function run() {
    let apiCount = await fetchFromAPI();
    if (apiCount !== null && apiCount > 0) {
      sendResult(apiCount, 'api');
      return;
    }

    let attempts = 0;
    let navSeenTicks = 0;
    const timer = setInterval(() => {
      muteAndHideMedia();
      attempts++;

      if (/\\/accounts\\/login|\\/challenge|\\/consent/i.test(window.location.pathname)) {
        clearInterval(timer);
        sendResult(0, 'login_redirect');
        return;
      }

      if (typeof window.__useIntentIgSniffedCount === 'number' && window.__useIntentIgSniffedCount > 0) {
        clearInterval(timer);
        sendResult(window.__useIntentIgSniffedCount, 'sniff');
        return;
      }

      const dom = readFromDOM();
      if (dom.count !== null && dom.count > 0) {
        clearInterval(timer);
        sendResult(dom.count, 'dom');
        return;
      }

      if (dom.navFound) {
        navSeenTicks++;
        if (navSeenTicks >= 6) {
          clearInterval(timer);
          const finalCount =
            typeof window.__useIntentIgSniffedCount === 'number'
              ? window.__useIntentIgSniffedCount
              : apiCount ?? 0;
          sendResult(finalCount, 'dom_zero');
          return;
        }
      }

      if (attempts >= 24) {
        clearInterval(timer);
        const finalCount =
          typeof window.__useIntentIgSniffedCount === 'number'
            ? window.__useIntentIgSniffedCount
            : apiCount ?? 0;
        sendResult(finalCount, 'timeout_fallback');
      }
    }, 500);
  })();

  return true;
})();
`;

const getLinkedInCheckJS = () => `
(function() {
  if (window.__useIntentMsgCheckStarted) return true;
  window.__useIntentMsgCheckStarted = true;

  let done = false;
  function sendResult(count, source) {
    if (done) return;
    done = true;
    const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    window.ReactNativeWebView.postMessage(
      JSON.stringify({ type: 'MESSAGE_COUNT', count: safeCount, source: source || 'unknown' })
    );
  }

  if (/\\/login|\\/uas\\/login|\\/authwall|\\/checkpoint/i.test(window.location.pathname)) {
    sendResult(0, 'login_redirect');
    return true;
  }

  function getCookie(name) {
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]).replace(/^"|"$/g, '') : '';
  }

  function readFromDOM() {
    try {
      const msgLinks = document.querySelectorAll(
        'a[href*="/messaging"], [data-test-global-nav-link="messaging"], a[data-tracking-control-name*="messaging"]'
      );
      if (msgLinks.length === 0) return null;

      for (const el of msgLinks) {
        const container = el.closest('li') || el;
        const badge = container.querySelector(
          '.notification-badge__count, .nav-item__badge-count, [class*="notification-badge"] [aria-hidden="true"], [class*="badge-count"]'
        );
        if (badge) {
          const txt = (badge.textContent || '').trim();
          if (/^\\d+\\+?$/.test(txt)) {
            return parseInt(txt, 10);
          }
        }

        const aria = el.getAttribute('aria-label') || '';
        const ariaMatch = aria.match(/(\\d+)\\s*(?:new|unread|nouve|non lu|notif|messag)/i);
        if (ariaMatch) {
          return parseInt(ariaMatch[1], 10);
        }

        const hiddenNodes = container.querySelectorAll('.visually-hidden, .sr-only, span');
        for (const n of hiddenNodes) {
          if (n.children.length === 0) {
            const t = (n.textContent || '').trim();
            if (/^\\d+\\+?$/.test(t)) {
              return parseInt(t, 10);
            }
            const m = t.match(/(\\d+)\\s*(?:new|unread|nouve|non lu|notif|messag)/i);
            if (m) {
              return parseInt(m[1], 10);
            }
          }
        }
      }
      return 0;
    } catch (e) {}
    return null;
  }

  async function fetchFromAPI() {
    try {
      const csrf = getCookie('JSESSIONID');
      if (!csrf) return null;

      const headers = {
        'csrf-token': csrf,
        'x-restli-protocol-version': '2.0.0',
        'accept': 'application/vnd.linkedin.normalized+json+2.1, application/json'
      };

      const res = await fetch('/voyager/api/voyagerCommunicationsTabBadges', {
        credentials: 'include',
        headers
      });
      if (res.ok) {
        const data = await res.json();
        const elements = data?.elements || data?.included || data?.data?.elements || [];
        if (Array.isArray(elements)) {
          const msgBadge = elements.find(
            item =>
              item &&
              (item.tab === 'MESSAGING' ||
                item.tabType === 'MESSAGING' ||
                String(item.entityUrn || '').includes('MESSAGING'))
          );
          if (msgBadge && typeof msgBadge.count === 'number') {
            return msgBadge.count;
          }
        }
      }
    } catch (e) {}
    return null;
  }

  (async function run() {
    const apiCount = await fetchFromAPI();
    if (apiCount !== null && apiCount > 0) {
      sendResult(apiCount, 'api');
      return;
    }

    let attempts = 0;
    let navSeenCount = 0;
    const timer = setInterval(() => {
      attempts++;
      if (/\\/login|\\/uas\\/login|\\/authwall|\\/checkpoint/i.test(window.location.pathname)) {
        clearInterval(timer);
        sendResult(0, 'login_redirect');
        return;
      }
      const domCount = readFromDOM();
      if (domCount !== null && domCount > 0) {
        clearInterval(timer);
        sendResult(domCount, 'dom');
        return;
      }
      if (domCount === 0) {
        navSeenCount++;
        if (navSeenCount >= 5) {
          clearInterval(timer);
          sendResult(apiCount ?? 0, 'dom_zero');
          return;
        }
      }
      if (attempts >= 20) {
        clearInterval(timer);
        sendResult(apiCount ?? 0, 'timeout_fallback');
      }
    }, 500);
  })();

  return true;
})();
`;

const PROVIDER_CONFIG = {
  instagram: {
    url: 'https://www.instagram.com/',
    getBeforeLoadJS: getInstagramBeforeLoadJS,
    getJS: getInstagramCheckJS,
  },
  linkedin: {
    url: 'https://www.linkedin.com/jobs/',
    getBeforeLoadJS: null,
    getJS: getLinkedInCheckJS,
  },
};

export default function MessageNotificationChecker({
  platforms,
  checkTrigger,
  forceCheckId,
  onCountUpdate,
}) {
  const [activeChecks, setActiveChecks] = useState([]);
  const lastCheckedRef = useRef({});
  const timeoutsRef = useRef({});
  const countsRef = useRef({});

  const finishCheck = (id) => {
    if (timeoutsRef.current[id]) {
      clearTimeout(timeoutsRef.current[id]);
      delete timeoutsRef.current[id];
    }
    setActiveChecks((prev) => prev.filter((item) => item.id !== id));
  };

  useEffect(() => {
    loadCachedMessageCounts().then((cached) => {
      countsRef.current = cached;
    });
    const timeouts = timeoutsRef.current;
    return () => {
      Object.values(timeouts).forEach(clearTimeout);
    };
  }, []);

  useEffect(() => {
    if (!platforms || checkTrigger === 0) return;

    const now = Date.now();
    const toStart = [];

    Object.entries(platforms).forEach(([id, platform]) => {
      const provider = getSupportedMessageProvider(id, platform);
      if (!provider || platform.showMessageBadge === false) return;

      const lastChecked = lastCheckedRef.current[id] || 0;
      const isForced = forceCheckId === id;
      if (!isForced && now - lastChecked < CHECK_COOLDOWN_MS) return;

      lastCheckedRef.current[id] = now;
      toStart.push({
        id,
        provider,
        url: PROVIDER_CONFIG[provider].url,
        key: `${id}-${now}`,
      });
    });

    if (toStart.length === 0) return;

    setActiveChecks((prev) => {
      const incomingIds = new Set(toStart.map((item) => item.id));
      const kept = prev.filter((item) => !incomingIds.has(item.id));
      return [...kept, ...toStart];
    });

    toStart.forEach((item) => {
      if (timeoutsRef.current[item.id]) {
        clearTimeout(timeoutsRef.current[item.id]);
      }
      timeoutsRef.current[item.id] = setTimeout(() => {
        if (__DEV__) {
          console.log(`[MessageBadge] ${item.provider} timed out`);
        }
        finishCheck(item.id);
      }, CHECK_TIMEOUT_MS);
    });
  }, [platforms, checkTrigger, forceCheckId]);

  const handleMessage = (check, event) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'MESSAGE_COUNT' && typeof data.count === 'number') {
        if (__DEV__) {
          console.log(`[MessageBadge] ${check.provider}: ${data.count} (via ${data.source})`);
        }
        const nextCounts = { ...countsRef.current, [check.id]: data.count };
        countsRef.current = nextCounts;
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify(nextCounts)).catch(() => {});
        if (onCountUpdate) {
          onCountUpdate(check.id, data.count);
        }
        finishCheck(check.id);
      }
    } catch {
      // Ignore unrelated WebView messages
    }
  };

  if (activeChecks.length === 0) return null;

  return (
    <View style={styles.hiddenContainer} pointerEvents="none">
      {activeChecks.map((check) => {
        const config = PROVIDER_CONFIG[check.provider];
        return (
          <WebView
            key={check.key}
            source={{ uri: check.url }}
            injectedJavaScriptBeforeContentLoaded={
              config.getBeforeLoadJS ? config.getBeforeLoadJS() : undefined
            }
            injectedJavaScript={config.getJS()}
            onMessage={(event) => handleMessage(check, event)}
            onError={() => finishCheck(check.id)}
            sharedCookiesEnabled={true}
            thirdPartyCookiesEnabled={true}
            domStorageEnabled={true}
            javaScriptEnabled={true}
            allowsInlineMediaPlayback={true}
            mediaPlaybackRequiresUserAction={true}
            style={styles.hiddenWebView}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  hiddenContainer: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 1,
    height: 1,
    opacity: 0.01,
    overflow: 'hidden',
  },
  hiddenWebView: {
    width: 390,
    height: 844,
  },
});
