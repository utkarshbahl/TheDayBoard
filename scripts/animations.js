// Central cool animations (v744). Motion customisation + reduced-motion gate everything.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motion = () => root.dataset.motion || "full";
  if (reduced || motion() === "off") return;
  const fine = matchMedia("(hover:hover) and (pointer:fine)").matches;
  const cssNum = (name, fallback) => parseFloat(getComputedStyle(root).getPropertyValue(name)) || fallback;

  // Scroll progress
  const bar = document.createElement("div"); bar.className = "anim-progress"; bar.setAttribute("aria-hidden", "true");
  document.body.append(bar);
  let ticking = false;
  const onScroll = () => { if (ticking) return; ticking = true; requestAnimationFrame(() => {
    const max = document.documentElement.scrollHeight - innerHeight;
    root.style.setProperty("--anim-scroll", max > 0 ? String(Math.min(1, scrollY / max)) : "0"); ticking = false; }); };
  addEventListener("scroll", onScroll, { passive: true }); onScroll();


  // Text reveal: first h1 words slide up (text nodes only, keeps spans)
  const h1 = document.querySelector("main h1");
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
  }), { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
  targets.forEach((el) => { if (el.getBoundingClientRect().top > innerHeight * 0.92) { el.classList.add("anim-reveal"); io.observe(el); } });

  // Card tilt + magnetic primary buttons/logo (desktop, rAF-throttled)
  if (fine) {
    const tiltMax = () => cssNum("--anim-tilt", 5);
    document.querySelectorAll(".dashboard-card,.service-card,.club-card,.card,.tile").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        el.classList.add("anim-tilt");
        el.style.setProperty("--tilt-x", (-y * tiltMax()) + "deg");
        el.style.setProperty("--tilt-y", (x * tiltMax()) + "deg");
      }, { passive: true });
      el.addEventListener("pointerleave", () => { el.classList.remove("anim-tilt"); el.style.removeProperty("--tilt-x"); el.style.removeProperty("--tilt-y"); });
    });
    document.querySelectorAll(".brand-mark, button[type='submit'],.primary-button,.btn-primary").forEach((el) => {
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
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("button.anim-hold"); if (!b || e.detail === 0) return;
    if (Date.now() - Number(b.dataset.animHoldAt || 0) < holdMs) { e.preventDefault(); e.stopImmediatePropagation(); b.classList.remove("anim-holding"); }
  }, true);
  document.addEventListener("submit", (e) => {
    const b = e.target.querySelector?.("button[type='submit'],button:not([type])"); if (!b) return;
    b.classList.add("anim-submitting"); b.setAttribute("aria-busy", "true");
    setTimeout(() => { b.classList.remove("anim-submitting"); b.removeAttribute("aria-busy"); }, 1600);
  }, true);
})();
