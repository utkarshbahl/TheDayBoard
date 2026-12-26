// Central cool animations (v744). Motion customisation + reduced-motion gate everything.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motion = () => root.dataset.motion || "full";
  if (reduced || motion() === "off") return;
  const fine = matchMedia("(hover:hover) and (pointer:fine)").matches;
  const cssNum = (name, fallback) => parseFloat(getComputedStyle(root).getPropertyValue(name)) || fallback;

  // Crazy 3D theme switch: capture toggle, circular view-transition wipe from button
  let themeBusy = false;
  document.addEventListener("click", (e) => {
    const toggle = e.target.closest?.(".theme-toggle"); if (!toggle || themeBusy) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const next = root.dataset.theme === "dusk" ? "light" : "dusk";
    const r = toggle.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    root.style.setProperty("--theme-x", x + "px"); root.style.setProperty("--theme-y", y + "px");
    const ms = cssNum("--theme-switch-ms", 800);
    const apply = () => {
      root.dataset.theme = next;
      try { localStorage.setItem("lnmiit-theme", next); } catch {}
      document.querySelectorAll(".theme-toggle").forEach((t) => {
        t.setAttribute("aria-pressed", String(next === "dusk"));
        const l = t.querySelector("[data-theme-toggle-label]"); if (l) l.textContent = next === "dusk" ? "Dark" : "Light";
      });
    };
    document.querySelectorAll("main .dashboard-card,main .service-card,main .club-card,main .card,main .panel,main .tile")
      .forEach((el, i) => el.style.setProperty("--theme-i", Math.min(i, 12)));
    const sun = document.createElement("div"); sun.className = "theme-switch-sun"; sun.setAttribute("aria-hidden", "true");
    document.body.append(sun); root.classList.add("theme-switching"); themeBusy = true;
    const done = () => { sun.remove(); root.classList.remove("theme-switching"); themeBusy = false; };
    if (document.startViewTransition) {
      const vt = document.startViewTransition(apply);
      vt.ready.then(() => {
        const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
          { duration: ms, easing: "cubic-bezier(.22,1,.36,1)", pseudoElement: "::view-transition-new(root)" });
      }).catch(() => {});
      vt.updateCallbackDone.catch(() => apply());
      vt.finished.catch(() => {}).finally(() => setTimeout(done, ms * .45));
    } else { apply(); setTimeout(done, ms); }
  }, true);





  // Text reveal: first h1 words slide up (text nodes only, keeps spans)
  const h1 = document.querySelector("main h1:not(.visually-hidden)");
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

  // Fluid typing greeting (home subtitle only, no clutter) + depth-field parallax
  const sub = document.querySelector(".home-subtitle");
  const typeMs = cssNum("--fluid-type-ms", 55);
  if (sub && typeMs > 0 && !sub.dataset.fluidDone) {
    sub.dataset.fluidDone = "1";
    const full = sub.textContent; sub.textContent = ""; sub.classList.add("fluid-typing");
    sub.setAttribute("aria-label", full);
    let n = 0;
    const tick = () => { sub.textContent = full.slice(0, ++n);
      if (n < full.length) setTimeout(tick, typeMs); else setTimeout(() => sub.classList.remove("fluid-typing"), 1600); };
    setTimeout(tick, 250);
  }
  const dash = document.querySelector(".campus-dashboard");
  if (dash && fine) {
    let raf = 0;
    dash.addEventListener("pointermove", (e) => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0;
        const r = dash.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        dash.querySelectorAll(".dashboard-card").forEach((c, i) => {
          const d = (i + 1) / 3;
          c.style.setProperty("--depth-x", (x * d).toFixed(3));
          c.style.setProperty("--depth-y", (y * d).toFixed(3));
        });
      });
    }, { passive: true });
    dash.addEventListener("pointerleave", () =>
      dash.querySelectorAll(".dashboard-card").forEach((c) => { c.style.removeProperty("--depth-x"); c.style.removeProperty("--depth-y"); }));
  }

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
