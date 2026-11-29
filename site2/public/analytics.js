(() => {
  const measurementId = 'G-GYGDMCDLGL';
  const clarityId = 'zl5tompdii';
  const preferenceKey = 'dealmate.analytics.v1';
  const panel = document.querySelector('#analytics-consent');
  const settings = document.querySelector('#analytics-settings');
  const allow = document.querySelector('#analytics-allow');
  const deny = document.querySelector('#analytics-deny');
  const production = location.origin === 'https://thedealmate.com';
  let measuring = false;
  let choice;
  try { choice = localStorage.getItem(preferenceKey); } catch { /* Ask again on the next visit. */ }

  function loadScript(url) {
    const script = document.createElement('script');
    script.async = true;
    script.src = url;
    document.head.append(script);
  }

  function startMeasurement() {
    if (measuring || !production) return;
    measuring = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', {
      analytics_storage: 'granted', ad_storage: 'denied',
      ad_user_data: 'denied', ad_personalization: 'denied'
    });
    window.gtag('js', new Date());
    const page = new URL(location.href);
    const reportUrl = new URL(page.pathname, page.origin);
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) {
      const value = page.searchParams.get(key);
      if (value && /^[a-z0-9_-]{1,80}$/i.test(value)) reportUrl.searchParams.set(key, value);
    }
    window.gtag('config', measurementId, {
      page_location: reportUrl.href,
      page_referrer: document.referrer ? new URL(document.referrer).origin : '',
      allow_google_signals: false,
      allow_ad_personalization_signals: false
    });
    loadScript('https://www.googletagmanager.com/gtag/js?id=' + measurementId);

    window.clarity = window.clarity || function () {
      (window.clarity.q = window.clarity.q || []).push(arguments);
    };
    window.clarity('consentv2', { analytics_Storage: 'granted', ad_Storage: 'denied' });
    loadScript('https://www.clarity.ms/tag/' + clarityId);
  }

  function showPanel(open) {
    panel.hidden = !open;
    settings.setAttribute('aria-expanded', String(open));
  }

  function applyChoice(next) {
    choice = next;
    showPanel(choice !== 'granted' && choice !== 'denied');
    if (choice === 'granted') {
      startMeasurement();
    } else if (measuring) {
      window['ga-disable-' + measurementId] = true;
      window.gtag('consent', 'update', { analytics_storage: 'denied' });
      window.clarity('consentv2', { analytics_Storage: 'denied', ad_Storage: 'denied' });
      // A fresh document unloads both vendors and observes the new preference.
      location.reload();
    }
  }

  function saveChoice(next) {
    try { localStorage.setItem(preferenceKey, next); } catch {
      try { localStorage.removeItem(preferenceKey); } catch { /* Storage unavailable. */ }
    }
    applyChoice(next);
    if (document.activeElement === allow || document.activeElement === deny) settings.focus({ preventScroll: true });
  }

  settings.hidden = false;
  settings.addEventListener('click', () => {
    showPanel(panel.hidden);
    if (!panel.hidden) (choice === 'denied' ? deny : allow).focus({ preventScroll: true });
  });
  allow.addEventListener('click', () => saveChoice('granted'));
  deny.addEventListener('click', () => saveChoice('denied'));
  window.addEventListener('storage', event => {
    if (event.key === preferenceKey || event.key === null) applyChoice(event.newValue);
  });
  applyChoice(choice);
})();
