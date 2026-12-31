# Home speed (2026-12-31)

Lighthouse not available in this VM (no Chrome/Lighthouse binary), so no
before/after score is claimed. Run: npx lighthouse https://www.thedayboard.me/
--preset=perf --form-factor=mobile --only-categories=performance

Home payload (uncompressed): home.css 20.2KB, offline-prompt.css 1.8KB,
site-shell.js 25.8KB, home-dashboard.js 19.5KB, home-search.js 3.2KB,
nav.js 24.0KB, offline-prompt.js 4.9KB, config.js 67.4KB (shared, cached).
Change: modulepreload config.js so it downloads in parallel with CSS instead
of after dashboard/nav parse. Modules are deferred by default; offline-prompt
already defer. Minification not added: no build step by design and Vercel
serves gzip/brotli; splitting config.js is a larger refactor to do with
Lighthouse numbers first. Android APK base64 removed entirely (separate
commit), shrinking api/ payload.
