// IP-based language hint: the Pages middleware injects
// <meta name="cf-country" content="XX">; geoLang() maps it to a site language.
// Returns null when no country is known (local dev / non-Cloudflare) so the
// caller can fall back to navigator.language.
(function () {
  'use strict';
  const GEO_LANG = {
    CN: 'zh-CN', SG: 'zh-CN', MY: 'zh-CN',
    TW: 'zh-TW', HK: 'zh-TW', MO: 'zh-TW',
    JP: 'ja', KR: 'ko',
    DE: 'de', AT: 'de', CH: 'de', LI: 'de', LU: 'de',
    FR: 'fr', BE: 'fr', MC: 'fr',
    ES: 'es', MX: 'es', AR: 'es', BO: 'es', CL: 'es', CO: 'es', CR: 'es',
    CU: 'es', DO: 'es', EC: 'es', GT: 'es', GQ: 'es', HN: 'es', NI: 'es',
    PA: 'es', PE: 'es', PR: 'es', PY: 'es', SV: 'es', UY: 'es', VE: 'es',
  };
  window.geoLang = function () {
    const m = document.querySelector('meta[name="cf-country"]');
    const cc = m ? (m.content || '').toUpperCase() : '';
    if (!cc) return null;
    return GEO_LANG[cc] || 'en';
  };
})();
