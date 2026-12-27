document.querySelectorAll(".nav-page-title").forEach((el)=>el.remove());
// Central cool animations (v744). Motion customisation + reduced-motion gate everything.
(() => {
  const root = document.documentElement;
  // Instant theme: no wipe/fade on light/dark switch
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.(".theme-toggle")) return;
    root.classList.add("theme-instant");
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-instant")));
  }, true);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motion = () => root.dataset.motion || "full";
  const cssNum = (name, fallback) => parseFloat(getComputedStyle(root).getPropertyValue(name)) || fallback;
  // Skeleton failsafe: a container that never fills (hung request,
  // error path, empty state) must not shimmer forever. After the
  // central --skeleton-max-ms, drop the skeleton / busy state so the
  // real placeholder or empty text shows. Hidden containers are
  // re-armed when unhidden; dynamically added ones are watched too.
  (() => {
    const maxMs = cssNum("--skeleton-max-ms", 9000);
    if (!maxMs) return;
    const armed = new WeakSet();
    const arm = (el) => {
      if (!el || armed.has(el)) return;
      armed.add(el);
      setTimeout(() => {
        armed.delete(el);
        if (!el.isConnected || el.closest("[hidden]")) return;
        if (el.hasAttribute("data-skeleton") && !el.childElementCount && !el.textContent.trim()) el.removeAttribute("data-skeleton");
        if (el.getAttribute("aria-busy") === "true" && el.tagName !== "BUTTON") el.setAttribute("aria-busy", "false");
      }, maxMs);
    };
    const scan = (root) => {
      if (root.nodeType !== 1) return;
      if (root.matches?.("[data-skeleton],[aria-busy='true']")) arm(root);
      root.querySelectorAll?.("[data-skeleton],[aria-busy='true']").forEach(arm);
    };
    scan(document.body);
    new MutationObserver((ms) => ms.forEach((mu) => {
      mu.addedNodes.forEach(scan);
      if (mu.type === "attributes" && mu.target.getAttribute?.("hidden") === null) scan(mu.target);
    })).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  })();

  if (reduced || motion() === "off") return;
  const fine = matchMedia("(hover:hover) and (pointer:fine)").matches;

  // Section switch: fade to blur out, unblur in on next section.
  // Cross-document view-transition handles Chrome; this covers Safari/iOS.
  (() => {
    const KEY = "dayboard-section-transition";
    const parts = () => document.querySelectorAll("main, footer");
    try { sessionStorage.removeItem(KEY); } catch {}
    // Enter unblur is tied to the loader lifting in material.css
    // (html.dayboard-ready), so it never restarts/flashes after the
    // loading screen is already gone.
    let leaving = false;
    document.addEventListener("click", (e) => {
      if (leaving || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest?.("a[href]"); if (!a) return;
      if (a.target && a.target !== "_self") return;
      if (a.hasAttribute("download") || a.dataset.noTransition !== undefined) return;
      let url; try { url = new URL(a.href, location.href); } catch { return; }
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return; // hash/same page
      const dur = cssNum("--motion-base", 200); if (!dur) return;
      e.preventDefault(); leaving = true;
      try { sessionStorage.setItem(KEY, "1"); } catch {}
      // Loader over the blur right away: no blank frame before the
      // next page's own loader paints.
      if (!document.querySelector(".section-loader")) {
        const loader = document.createElement("div");
        loader.className = "dayboard-loader section-loader";
        loader.setAttribute("role", "status");
        loader.setAttribute("aria-label", "Loading");
        const word = document.createElement("span");
        word.className = "dayboard-loader-word";
        word.setAttribute("aria-hidden", "true");
        const loaderName = "TheDayBoard";
        word.style.setProperty("--loader-letter-count", loaderName.length);
        loaderName.split("").forEach((letter,index) => {
          const span = document.createElement("span");
          span.textContent = letter; span.style.setProperty("--loader-letter-index", index);
          word.append(span);
        });
        loader.append(word);
        document.body.append(loader);
      }
      parts().forEach((el) => el.classList.add("section-leaving"));
      setTimeout(() => { location.href = url.href; }, dur);
    });
    // Back/forward cache restore must not stay blurred
    addEventListener("pageshow", (e) => { if (e.persisted) { leaving = false; parts().forEach((el) => el.classList.remove("section-leaving")); document.querySelectorAll(".section-loader").forEach((el) => el.remove()); } });
  })();

  // Tab switches: sem / branch / subparts and similar tab groups get
  // the same fade-to-blur language on their panel.
  (() => {
    const TAB = ".academic-view-tab,.filter-tab,.semester-tab,.mess-meal-tab,.club-filter,.users-filter-tab,[role='tab']";
    let wasActive = false;
    document.addEventListener("click", (e) => {
      const tab = e.target.closest?.(TAB);
      wasActive = Boolean(tab && (tab.classList.contains("is-active") || tab.classList.contains("active") || tab.getAttribute("aria-selected") === "true"));
    }, true);
    document.addEventListener("click", (e) => {
      const tab = e.target.closest?.(TAB);
      if (!tab || wasActive) return;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        let panel = null;
        const controls = tab.getAttribute("aria-controls");
        if (controls) panel = document.getElementById(controls);
        if (!panel && tab.classList.contains("academic-view-tab"))
          panel = document.querySelector(".academic-view-panel:not([hidden])");
        if (!panel && (tab.classList.contains("filter-tab") || tab.classList.contains("semester-tab")))
          panel = document.querySelector(".course-panel");
        if (!panel) {
          const scope = tab.closest("section,article,main") || document;
          panel = scope.querySelector("[role='tabpanel']:not([hidden]),.tab-panel:not([hidden]),.academic-view-panel:not([hidden])");
        }
        if (!panel) return;
        panel.classList.remove("tab-panel-enter");
        void panel.offsetWidth;
        panel.classList.add("tab-panel-enter");
        panel.addEventListener("animationend", () => panel.classList.remove("tab-panel-enter"), { once: true });
      }));
    });
  })();

  // Text reveal: first h1 words slide up (text nodes only, keeps spans)
  const h1 = document.querySelector("main h1:not(.visually-hidden):not(:has([data-user-name]))");
  if (h1 && !h1.querySelector(".anim-word")) {
    let i = 0;
    [...h1.childNodes].forEach((node) => {
      if (node.nodeType !== 3 || !node.textContent.trim()) return;
      const frag = document.createDocumentFragment();
      node.textContent.split(/(\s+)/).forEach((part) => {
        if (!part.trim()) { frag.append(part); return; }
        const w = document.createElement("span"); w.className = "anim-word";
        const inner = document.createElement("span"); inner.textContent = part;
        inner.style.setProperty("--anim-i", i++); w.append(inner); frag.append(w);
      });
      node.replaceWith(frag);
    });
  }

  // Scroll reveal + count-up
  const countUp = (el) => {
    const m = el.textContent.trim().match(/^([\d,]+)(.*)$/); if (!m) return;
    const target = parseInt(m[1].replace(/,/g, ""), 10); if (!target || target > 100000) return;
    const dur = cssNum("--anim-count-ms", 900); if (!dur) return;
    const t0 = performance.now();
    const step = (t) => { const p = Math.min(1, (t - t0) / dur);
      el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3))).toLocaleString("en-IN") + m[2];
      if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  const targets = document.querySelectorAll("main section, main .dashboard-card, main .service-card, main .club-card, main .card, main .panel, main .tile");
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.add("anim-in"); io.unobserve(e.target);
    e.target.querySelectorAll?.("strong").forEach(countUp);
  }), { threshold: 0, rootMargin: "0px 0px -6% 0px" });
  targets.forEach((el) => { if (el.getBoundingClientRect().top > innerHeight * 0.92) { el.classList.add("anim-reveal"); io.observe(el); } });
  setTimeout(() => document.querySelectorAll(".anim-reveal:not(.anim-in)").forEach((el) => el.classList.add("anim-in")), cssNum("--skeleton-max-ms", 9000));

  // Card tilt + magnetic primary buttons (desktop, rAF-throttled)
  if (fine) {
    document.querySelectorAll("button[type='submit'],.primary-button,.btn-primary").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect(), k = cssNum("--anim-magnetic", 4);
        el.style.transform = `translate(${(e.clientX - r.left - r.width / 2) / r.width * k}px, ${(e.clientY - r.top - r.height / 2) / r.height * k}px)`;
      }, { passive: true });
      el.addEventListener("pointerleave", () => { el.style.transform = ""; });
    });
  }

  // Hold-to-confirm destructive buttons (keyboard bypasses), submit progress, liquid heart
  const holdMs = cssNum("--anim-hold-ms", 650);
  document.addEventListener("pointerdown", (e) => {
    const b = e.target.closest?.("button"); if (!b) return;
    if (/delete|remove/i.test(b.textContent || "") || b.classList.contains("danger")) {
      b.classList.add("anim-hold", "anim-holding"); b.dataset.animHoldAt = String(Date.now());
      setTimeout(() => b.classList.remove("anim-holding"), holdMs + 50);
    }
    if (/❤|♥|heart/i.test(b.textContent || "") || b.getAttribute("aria-label")?.match(/heart|like/i)) {
      b.classList.add("anim-heart", "anim-heart-pop"); setTimeout(() => b.classList.remove("anim-heart-pop"), 450);
    }
  }, { passive: true });
  document.addEventListener("contextmenu", (e) => {
    const b = e.target.closest?.("button");
    if (b && (/delete|remove/i.test(b.textContent || "") || b.classList.contains("danger"))) e.preventDefault();
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("button.anim-hold"); if (!b || e.detail === 0) return;
    if (Date.now() - Number(b.dataset.animHoldAt || 0) < holdMs) { e.preventDefault(); e.stopImmediatePropagation(); b.classList.remove("anim-holding"); }
  }, true);
  document.addEventListener("submit", (e) => {
    const b = e.target.querySelector?.("button[type='submit'],button:not([type])"); if (!b) return;
    b.classList.add("anim-submitting"); b.setAttribute("aria-busy", "true");
    setTimeout(() => { b.classList.remove("anim-submitting"); b.removeAttribute("aria-busy"); }, cssNum("--btn-submit-ms", 600));
  }, true);

  // High-craft v759
  document.querySelectorAll("main strong").forEach((el,i)=>{if(/^\d/.test(el.textContent.trim())){el.classList.add("craft-num");el.style.setProperty("--craft-i",i%8)}});
  document.addEventListener("click",e=>{
    const b=e.target.closest?.("button,a");if(!b)return;
    const label=(b.textContent||b.getAttribute("aria-label")||"").trim();
    if(/publish|post|send|submit|save/i.test(label)){const r=b.getBoundingClientRect();for(let i=0;i<14;i++){const c=document.createElement("i");c.className="craft-confetti";c.style.left=r.left+r.width/2+"px";c.style.top=r.top+"px";c.style.background=i%2?"var(--brand-blue)":"var(--brand-sky)";c.style.setProperty("--craft-dx",(Math.random()*220-110)+"px");c.style.setProperty("--craft-dy",(Math.random()*-160-40)+"px");document.body.append(c);setTimeout(()=>c.remove(),1200)}}
    if(/play|pause/i.test(label))b.classList.add("craft-icon-swap");
    if(/like|heart/i.test(label)){const r=b.getBoundingClientRect();for(let i=0;i<6;i++){const c=document.createElement("span");c.className="craft-particle";c.textContent="\u2665";c.style.left=r.left+r.width/2+"px";c.style.top=r.top+"px";c.style.setProperty("--craft-dx",(Math.random()*60-30)+"px");document.body.append(c);setTimeout(()=>c.remove(),700)}}
  },{passive:true});
  document.addEventListener("input",e=>{if(e.target.matches?.('input[type="search"]')){e.target.classList.add("craft-searching");clearTimeout(e.target._craftT);e.target._craftT=setTimeout(()=>e.target.classList.remove("craft-searching"),700)}},{passive:true});
  document.addEventListener("invalid",e=>{e.target.classList?.add("craft-shake");setTimeout(()=>e.target.classList?.remove("craft-shake"),400)},true);
  document.querySelectorAll('input[type="search"],input[type="text"]').forEach(inp=>inp.addEventListener("keydown",e=>{if(e.key==="Escape"&&inp.value){inp.classList.add("craft-dissolve","craft-dissolving");setTimeout(()=>{inp.value="";inp.classList.remove("craft-dissolving");inp.dispatchEvent(new Event("input",{bubbles:true}))},180)}}));
})();

/* Nav patterns v764 (functional even when Motion off; animation via tokens) */
(() => {
  const root = document.documentElement;
  const num = (n, f) => parseFloat(getComputedStyle(root).getPropertyValue(n)) || f;
  let ticking = false;
  const onScroll = () => { if (ticking) return; ticking = true;
    requestAnimationFrame(() => { root.classList.toggle("nav-scrolled", scrollY > num("--nav-shrink-at", 80)); ticking = false; }); };
  addEventListener("scroll", onScroll, { passive: true }); onScroll();
  // Scroll progress bar: fills as the page scrolls (rAF, transform only).
  const progress = document.createElement("div");
  progress.className = "scroll-progress"; progress.setAttribute("aria-hidden", "true");
  document.body.append(progress);
  let pTicking = false;
  const paintProgress = () => { pTicking = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    progress.hidden = max <= 0;
    progress.style.transform = `scaleX(${max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0})`; };
  const queueProgress = () => { if (!pTicking) { pTicking = true; requestAnimationFrame(paintProgress); } };
  addEventListener("scroll", queueProgress, { passive: true });
  addEventListener("resize", queueProgress, { passive: true }); paintProgress();
  // Back to top: appears after scrolling, smooth unless Motion off/reduced.
  const toTop = document.createElement("button");
  toTop.type = "button"; toTop.className = "back-to-top"; toTop.setAttribute("aria-label", "Back to top");
  toTop.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15l7-7 7 7"/></svg>';
  document.body.append(toTop);
  let tTicking = false;
  const paintToTop = () => { tTicking = false;
    toTop.classList.toggle("is-visible", scrollY > num("--to-top-show-at", 600)); };
  const queueToTop = () => { if (!tTicking) { tTicking = true; requestAnimationFrame(paintToTop); } };
  addEventListener("scroll", queueToTop, { passive: true }); paintToTop();
  toTop.addEventListener("click", () => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches || root.dataset.motion === "off";
    scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
  });
  // List stagger: existing + dynamically added rows rise in once.
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches && root.dataset.motion !== "off") {
    const maxI = num("--fx-stagger-max", 12);
    const mark = (el, i) => { if (!el || el.dataset.fxDone) return; el.dataset.fxDone = "1";
      el.style.setProperty("--fx-i", Math.min(i, maxI)); el.classList.add("fx-list-in");
      const done = () => el.classList.remove("fx-list-in");
      el.addEventListener("animationend", done, { once: true });
      setTimeout(done, num("--fx-list-step", 45) * maxI + num("--motion-page", 320) + num("--fx-list-step", 45)); };
    const lists = document.querySelectorAll(".conversation-list,.message-list,.lf-listings,.placement-list,.club-grid,.games-grid,main ul,main ol");
    const io2 = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return; io2.unobserve(e.target);
      [...e.target.children].forEach((c, i) => mark(c, i));
    }), { threshold: 0 });
    lists.forEach((list) => { io2.observe(list);
      new MutationObserver((ms) => ms.forEach((mu) => mu.addedNodes.forEach((n, i) => {
        if (n.nodeType === 1) mark(n, i); }))).observe(list, { childList: true }); });
  }

  const menu = document.querySelector(".campus-menu");
  menu?.addEventListener("toggle", () => root.classList.toggle("nav-drawer-open", menu.open));


  // Hold a tab for shortcuts (Open / Copy link); normal tap unchanged.
  let holdTimer = null, held = false, pop = null;
  const closePop = () => { pop?.remove(); pop = null; };
  document.addEventListener("pointerdown", (e) => {
    const a = e.target.closest?.(".dayboard-quick-nav a,.nav-links a"); if (!a) return;
    held = false;
    holdTimer = setTimeout(() => {
      held = true; closePop();
      pop = document.createElement("div"); pop.className = "nav-shortcut-pop"; pop.setAttribute("role", "menu");
      const open = document.createElement("a"); open.href = a.href; open.textContent = "Open";
      const copy = document.createElement("button"); copy.type = "button"; copy.textContent = "Copy link";
      copy.addEventListener("click", () => { navigator.clipboard?.writeText(a.href); copy.textContent = "Copied"; setTimeout(closePop, 700); });
      pop.append(open, copy); document.body.append(pop);
      const r = a.getBoundingClientRect();
      pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left)) + "px";
      pop.style.top = (r.top > innerHeight / 2 ? r.top - pop.offsetHeight - 10 : r.bottom + 10) + "px";
    }, num("--nav-hold-ms", 520));
  }, { passive: true });
  ["pointerup", "pointercancel", "pointermove"].forEach(ev =>
    document.addEventListener(ev, () => clearTimeout(holdTimer), { passive: true }));
  document.addEventListener("click", (e) => {
    if (held && e.target.closest?.(".dayboard-quick-nav a,.nav-links a")) { e.preventDefault(); held = false; return; }
    if (pop && !e.target.closest?.(".nav-shortcut-pop")) closePop();
  }, true);

  // Swipe between dock tabs (mobile, mid-screen) + swipe-back from left edge anywhere.
  let sx = 0, sy = 0, tracking = false;
  const blocked = (el) => el?.closest?.("input,textarea,select,[contenteditable],.nav-links,.dayboard-quick-nav,table,.jam-bar,.call-overlay,[data-no-swipe]");
  document.addEventListener("touchstart", (e) => {
    if (innerWidth > 900 || e.touches.length !== 1 || blocked(e.target)) { tracking = false; return; }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; tracking = true;
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!tracking) return; tracking = false;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) < num("--nav-swipe-threshold", 72) || Math.abs(dy) > Math.abs(dx) * .6) return;
    if (dx > 0 && sx < num("--nav-back-edge", 36)) { history.back(); return; }
    const links = [...document.querySelectorAll(".dayboard-quick-nav a[href]")];
    const i = links.findIndex(a => a.getAttribute("aria-current") === "page");
    if (i < 0) return;
    const next = links[i + (dx < 0 ? 1 : -1)];
    if (next) location.href = next.href;
  }, { passive: true });
})();

/* Button patterns v764: existing buttons only */
(() => {
  const root = document.documentElement;
  const num = (n, f) => parseFloat(getComputedStyle(root).getPropertyValue(n)) || f;
  const label = (b) => (b.textContent || b.getAttribute("aria-label") || "").trim();

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("button,a"); if (!b) return;
    const text = label(b);
    if (/like|heart|❤|♥/i.test(text)) {
      b.classList.remove("btn-pop"); void b.offsetWidth; b.classList.add("btn-pop");
      navigator.vibrate?.(num("--btn-buzz-ms", 12));
    }
    if (/copy|share/i.test(text) && !/copied/i.test(text)) {
      const orig = b.innerHTML;
      b.classList.add("btn-copy-flip", "btn-copy-flipping");
      setTimeout(() => { b.textContent = "Copied"; b.classList.remove("btn-copy-flipping");
        setTimeout(() => { b.innerHTML = orig; }, 1400); }, 160);
    }
    // Card grows into next screen
    const card = b.closest?.(".dashboard-card,.service-card,.club-card");
    const href = b.href || card?.querySelector("a[href]")?.href;
    const delay = num("--btn-card-delay", 180);
    if (card && href && delay && !e.metaKey && !e.ctrlKey && b.tagName === "A") {
      e.preventDefault(); card.classList.add("btn-card-growing");
      setTimeout(() => { location.href = href; }, delay);
    }
  }, { passive: false });

  // Wrong code shake
  document.addEventListener("invalid", (e) => {
    if (e.target.matches?.("input")) { e.target.classList.add("btn-code-wrong");
      setTimeout(() => e.target.classList.remove("btn-code-wrong"), 450); }
  }, true);

  // Disabled explains what's missing
  document.addEventListener("pointerdown", (e) => {
    const form = e.target.closest?.("form"); if (!form) return;
    const b = form.querySelector("button:disabled[type='submit'],button:disabled:not([type])");
    if (!b || !e.target.closest?.("button:disabled")) return;
    const missing = [...form.querySelectorAll("[required]")].find(f => !String(f.value || "").trim());
    document.querySelector(".btn-missing-tip")?.remove();
    const tip = document.createElement("div"); tip.className = "btn-missing-tip"; tip.setAttribute("role", "status");
    tip.textContent = missing ? `Add ${missing.getAttribute("aria-label") || missing.placeholder || missing.name || "the missing field"} first` : "Complete the form first";
    document.body.append(tip);
    const r = b.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left)) + "px";
    tip.style.top = Math.max(8, r.top - tip.offsetHeight - 10) + "px";
    setTimeout(() => tip.remove(), 2200);
  }, { passive: true });

  // Hold slider fill (range fill follows value)
  const fill = (r) => { const p = (r.value - r.min) / ((r.max - r.min) || 1) * 100;
    r.style.setProperty("--range-fill", p + "%"); };
  document.querySelectorAll('input[type="range"]').forEach(fill);
  document.addEventListener("input", (e) => { if (e.target.matches?.('input[type="range"]')) fill(e.target); }, { passive: true });

  // Slide to confirm destructive + hold plus for shortcuts
  let startX = null, slideBtn = null, plusTimer = null;
  document.addEventListener("pointerdown", (e) => {
    const b = e.target.closest?.("button"); if (!b) return;
    if (/delete|remove/i.test(label(b))) { startX = e.clientX; slideBtn = b; b.classList.add("btn-slide-confirm"); }
    if (/^\+$|add/i.test(label(b))) {
      plusTimer = setTimeout(() => {
        document.querySelector(".nav-shortcut-pop")?.remove();
        const pop = document.createElement("div"); pop.className = "nav-shortcut-pop";
        [["Home", "/"], ["Messages", "/people"], ["Jam", "/listen"]].forEach(([t, href]) => {
          const a = document.createElement("a"); a.textContent = t; a.href = href;
          pop.append(a);
        });
        document.body.append(pop);
        const r = b.getBoundingClientRect();
        pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left)) + "px";
        pop.style.top = Math.max(8, r.top - pop.offsetHeight - 10) + "px";
        setTimeout(() => pop.remove(), 4000);
      }, num("--nav-hold-ms", 520));
    }
  }, { passive: true });
  document.addEventListener("pointermove", (e) => {
    if (slideBtn && startX !== null) {
      const dx = Math.max(0, e.clientX - startX);
      slideBtn.style.transform = `translateX(${Math.min(dx, num("--btn-slide-threshold", 64))}px)`;
      if (dx >= num("--btn-slide-threshold", 64)) { const b = slideBtn; slideBtn = null; startX = null;
        b.style.transform = ""; b.dataset.animHoldAt = "0"; b.click(); }
    }
  }, { passive: true });
  ["pointerup", "pointercancel"].forEach(ev => document.addEventListener(ev, () => {
    clearTimeout(plusTimer);
    if (slideBtn) slideBtn.style.transform = "";
    slideBtn = null; startX = null;
  }, { passive: true }));
})();

/* Transitions v772: odometer, decode, drag lift, avatar fan, toast stack,
   swipe actions, checkmark draw, carousel depth, delete collapse */
(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const off = () => reduced || root.dataset.motion === "off";
  const num = (n, f) => parseFloat(getComputedStyle(root).getPropertyValue(n)) || f;
  window.DayboardTransitions = { check(el){ if(!el||el.querySelector(".tr-check"))return;
    const s=document.createElement("span");s.className="tr-check";s.setAttribute("aria-hidden","true");
    s.innerHTML='<svg viewBox="0 0 24 24"><path d="M4 12.5 9.5 18 20 6"/></svg>';el.classList.remove("anim-submitting");el.removeAttribute("aria-busy");el.append(s);
    setTimeout(()=>s.remove(), num("--tr-check-ms",600)+num("--tr-check-hold-ms",1200));} };
  if (off()) return;
  // Odometer numbers
  document.querySelectorAll("main strong").forEach(el=>{
    const t=el.textContent.trim(); if(!/^[\d,]+$/.test(t)||el.querySelector(".tr-odo"))return;
    el.innerHTML='<span class="tr-odo">'+[...t].map((c,i)=>`<span class="tr-odo-digit" style="--tr-i:${i}">${c}</span>`).join("")+"</span>";
  });
  // Text decode headline (h1, once, preserves final text)
  const h1=document.querySelector("main h1:not(.visually-hidden):not(:has([data-user-name]))");
  if(h1 && !h1.dataset.trDecoded){ h1.dataset.trDecoded="1";
    const final=h1.textContent, glyphs="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#*+";
    const dur=num("--tr-decode-ms",700), t0=performance.now();
    const step=(t)=>{const p=Math.min(1,(t-t0)/dur), keep=Math.floor(final.length*p);
      h1.textContent=final.slice(0,keep)+[...final.slice(keep)].map(c=>c===" "?" ":glyphs[Math.random()*glyphs.length|0]).join("");
      if(p<1)requestAnimationFrame(step); else h1.textContent=final;};
    requestAnimationFrame(step);
  }
  // Drag lift (Jam queue / draggable)
  document.addEventListener("dragstart",e=>e.target.closest?.('[draggable="true"]')?.classList.add("tr-dragging"),{passive:true});
  document.addEventListener("dragend",()=>document.querySelectorAll(".tr-dragging").forEach(el=>el.classList.remove("tr-dragging")),{passive:true});
  // Avatar fan-out: tag overlapping avatar groups
  document.querySelectorAll("[class*='avatar']").forEach(el=>{
    if(el.children.length>1 && [...el.children].every(c=>c.querySelector?.("img")||c.tagName==="IMG")) el.classList.add("avatar-stack");
  });
  // Toast stack exit
  new MutationObserver(ms=>ms.forEach(m=>m.addedNodes.forEach(n=>{
    if(n.nodeType===1 && n.matches?.(".dayboard-message-toast,.toast"))
      setTimeout(()=>n.classList.add("tr-toast-out"), num("--tr-odo-ms",900)*3);
  }))).observe(document.body,{childList:true,subtree:true});
  // Swipe actions on message/conversation rows
  let sx=0,row=null;
  document.addEventListener("touchstart",e=>{row=e.target.closest?.("[data-conversation-id],.conversation-row,.message-row");sx=e.touches[0]?.clientX||0;if(row)row.classList.add("tr-swipe")},{passive:true});
  document.addEventListener("touchend",e=>{if(!row)return;const dx=(e.changedTouches[0]?.clientX||0)-sx;
    row.classList.toggle("tr-swipe-open",dx<-num("--tr-swipe-threshold",56));row=null},{passive:true});
  // Checkmark on success buttons + delete collapse
  document.addEventListener("click",e=>{
    const b=e.target.closest?.("button"); if(!b)return;
    if(/save|submit|send|post|publish/i.test(b.textContent||""))
      setTimeout(()=>window.DayboardTransitions.check(b), num("--tr-check-ms",600));
    if(/delete|remove/i.test(b.textContent||"")){
      const item=b.closest("li,.card,.panel,.tile,.message-row,[data-conversation-id]");
      if(item){item.classList.add("tr-collapse");item.style.height=item.offsetHeight+"px";
        requestAnimationFrame(()=>item.classList.add("tr-collapsing"));}
    }
  },{passive:true});
})();

/* Micro-interactions v805: missing applicable reel items on existing surfaces */
(() => {
  const root=document.documentElement;
  const off=()=>matchMedia("(prefers-reduced-motion: reduce)").matches||root.dataset.motion==="off";
  const num=(n,f)=>parseFloat(getComputedStyle(root).getPropertyValue(n))||f;
  // 04 Real-time input feedback: validity as you type, not on submit
  document.addEventListener("input",e=>{
    const f=e.target; if(!f.matches?.("input,textarea")||f.type==="search")return;
    const v=String(f.value||"").trim();
    if(!v){f.classList.remove("micro-valid","micro-invalid");return}
    const ok=f.checkValidity?f.checkValidity():true;
    f.classList.toggle("micro-valid",ok); f.classList.toggle("micro-invalid",!ok);
  },{passive:true});
  if(off())return;
  // 05 Elastic overscroll on existing scrollable lists
  let sc=null,sy=0;
  document.addEventListener("touchstart",e=>{
    sc=e.target.closest?.(".message-list,.conversation-list,.jam-queue,.listen-lyrics-lines,[class*='-list']");
    if(sc&&(sc.scrollHeight<=sc.clientHeight))sc=null;
    sy=e.touches[0]?.clientY||0;
  },{passive:true});
  document.addEventListener("touchmove",e=>{
    if(!sc)return; const dy=(e.touches[0]?.clientY||0)-sy;
    const atTop=sc.scrollTop<=0&&dy>0, atEnd=sc.scrollTop+sc.clientHeight>=sc.scrollHeight-1&&dy<0;
    if(atTop||atEnd){const k=num("--micro-overscroll-k",.35),max=num("--micro-overscroll-max",28);
      sc.classList.add("micro-overscroll");
      sc.style.transform=`translateY(${Math.max(-max,Math.min(max,dy*k))}px)`;}
  },{passive:true});
  ["touchend","touchcancel"].forEach(ev=>document.addEventListener(ev,()=>{
    if(sc){sc.style.transform="";const el=sc;setTimeout(()=>el.classList.remove("micro-overscroll"),num("--micro-ms",220));}
    sc=null;
  },{passive:true}));
  // 06 Swipe reveal follows the finger (conversation/message rows)
  let row=null,sx=0;
  document.addEventListener("touchstart",e=>{
    row=e.target.closest?.("[data-conversation-id],.conversation-row,.message-row");
    sx=e.touches[0]?.clientX||0; row?.classList.add("micro-swipe-row");
  },{passive:true});
  document.addEventListener("touchmove",e=>{
    if(!row)return; const dx=(e.touches[0]?.clientX||0)-sx;
    if(dx<0)row.style.transform=`translateX(${Math.max(-num("--micro-swipe-max",72),dx)}px)`;
  },{passive:true});
  ["touchend","touchcancel"].forEach(ev=>document.addEventListener(ev,()=>{
    if(row)row.style.transform=""; row=null;
  },{passive:true}));
  // 08 Selection-aware floating toolbar (Copy, anchored to selection)
  let bar=null;
  const hideBar=()=>{bar?.remove();bar=null};
  document.addEventListener("selectionchange",()=>{
    const sel=getSelection(), text=String(sel||"").trim();
    if(!text||!sel.rangeCount){hideBar();return}
    const node=sel.anchorNode, el=node?.nodeType===1?node:node?.parentElement;
    if(!el?.closest?.("main")||el.closest("input,textarea")){hideBar();return}
    const r=sel.getRangeAt(0).getBoundingClientRect();
    if(!bar){bar=document.createElement("div");bar.className="micro-selection-toolbar";bar.setAttribute("role","toolbar");
      const b=document.createElement("button");b.type="button";b.textContent="Copy";
      b.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(String(getSelection()||""));b.textContent="Copied";setTimeout(hideBar,700)}catch{hideBar()}});
      bar.append(b);document.body.append(bar);}
    bar.style.left=Math.max(8,Math.min(innerWidth-bar.offsetWidth-8,r.left+r.width/2-bar.offsetWidth/2))+"px";
    bar.style.top=Math.max(8,r.top-bar.offsetHeight-num("--micro-toolbar-gap",10))+"px";
  });
  document.addEventListener("scroll",hideBar,{passive:true,capture:true});
  // 09 Particle burst on completed actions (settle/claim/done/complete)
  document.addEventListener("click",e=>{
    const b=e.target.closest?.("button"); if(!b)return;
    if(!/settle|claim|complete|done|found|resolved/i.test(b.textContent||""))return;
    const r=b.getBoundingClientRect();
    for(let i=0;i<10;i++){const p=document.createElement("i");p.className="micro-particle";
      p.style.left=r.left+r.width/2+"px";p.style.top=r.top+r.height/2+"px";
      p.style.background=i%2?"var(--brand-blue)":"var(--brand-sky)";
      p.style.setProperty("--micro-dx",(Math.random()*120-60)+"px");
      p.style.setProperty("--micro-dy",(Math.random()*-90-10)+"px");
      document.body.append(p);setTimeout(()=>p.remove(),num("--micro-particle-ms",360)+50);}
  },{passive:true});
  // 03+11 Skeleton fade-out / empty-state rise when they appear
  new MutationObserver(ms=>ms.forEach(m=>{
    m.addedNodes.forEach(n=>{if(n.nodeType!==1)return;
      if(n.matches?.(".empty-state,[class*='empty']"))n.classList.add("micro-empty-rise");
      n.querySelectorAll?.(".empty-state").forEach(el=>el.classList.add("micro-empty-rise"));});
    m.removedNodes.forEach(n=>{if(n.nodeType===1&&n.matches?.(".skeleton,.loading-skeleton,[class*='skeleton']"))
      m.target.classList?.add("micro-content-in");});
  })).observe(document.body,{childList:true,subtree:true});
})();
