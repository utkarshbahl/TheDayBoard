import { supabase } from "./supabase.js";

const storagePrefix = "dayboard-onboarding-complete-v1";
const steps = [
  {
    title: "Welcome to TheDayBoard",
    text: "This quick tour introduces the campus tools and helps you set up the profile used for your greeting, navbar badge, and study features.",
  },
  {
    title: "Find your way around",
    text: "The navigation bar links to Laundry, Mess, Bus, Academics, the Campus Map, Placements, Clubs, Opinions, Eateries, and Study. Use the campus menu on smaller screens.",
    target: ".nav",
  },
  {
    title: "Your live campus dashboard",
    text: "On the home page, the Live Pulse cards show current laundry tokens, today's mess menu, and the next bus. Select a card for its full page.",
    target: "#profileBackLink",
  },
  {
    title: "More campus tools",
    text: "The home page also links to curriculum resources, campus locations, clubs, student opinions, placement updates, eateries, a study room, and personal countdowns.",
    target: ".campus-menu",
  },
  {
    title: "Choose your profile photo",
    text: "Choose a DayBoard badge, use your Google photo when available, or keep the initials avatar. If photo uploads are enabled, you can also upload and crop an image.",
    target: "#avatarDropzone",
  },
  {
    title: "Set your display name",
    text: "Your display name appears in your home greeting and profile card. The live preview updates as you type.",
    target: '.profile-section[aria-labelledby="identitySectionTitle"]',
  },
  {
    title: "Choose a unique username",
    text: "Your @username identifies you in Study and profile search. Enter 3–24 lowercase letters, numbers, or single dots, underscores, and hyphens.",
    target: '.profile-section[aria-labelledby="identitySectionTitle"]',
  },
  {
    title: "Review and save",
    text: "Choose whether other signed-in students can find your profile using its exact username, then save. You can edit these details any time from your navbar profile.",
    target: ".profile-privacy-check",
  },
];

const seenUsers = new Set();
const checkingUsers = new Set();
let activeTour = null;

function createTour(session) {
  const scrim = document.createElement("div");
  scrim.className = "onboarding-scrim";
  scrim.hidden = true;
  scrim.setAttribute("aria-hidden", "true");

  const card = document.createElement("section");
  card.className = "onboarding-card";
  card.hidden = true;
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-labelledby", "onboardingTitle");
  card.setAttribute("aria-describedby", "onboardingCopy");
  card.innerHTML = `
    <p class="onboarding-kicker">YOUR FIRST DAYBOARD TOUR</p>
    <h2 id="onboardingTitle" tabindex="-1"></h2>
    <p id="onboardingCopy" class="onboarding-copy"></p>
    <div class="onboarding-progress" role="progressbar" aria-label="Tutorial progress" aria-valuemin="1" aria-valuemax="${steps.length}">
      <span></span>
    </div>
    <div class="onboarding-actions">
      <button type="button" class="onboarding-skip">Skip tour</button>
      <div>
        <button type="button" class="onboarding-previous">Back</button>
        <button type="button" class="onboarding-next"></button>
      </div>
    </div>`;
  document.body.append(scrim, card);

  const title = card.querySelector("#onboardingTitle");
  const copy = card.querySelector("#onboardingCopy");
  const progress = card.querySelector(".onboarding-progress");
  const progressFill = progress.querySelector("span");
  const previous = card.querySelector(".onboarding-previous");
  const next = card.querySelector(".onboarding-next");
  const skip = card.querySelector(".onboarding-skip");
  const originalFocus = document.activeElement;
  let stepIndex = 0;
  let highlighted = null;
  let highlightedPosition = "";
  let highlightContainer = null;
  let highlightContainerPosition = "";

  const clearHighlight = () => {
    if (!highlighted) return;
    highlighted.classList.remove("onboarding-highlight");
    highlighted.style.position = highlightedPosition;
    if (highlightContainer) {
      highlightContainer.classList.remove("onboarding-highlight-container");
      highlightContainer.style.position = highlightContainerPosition;
    }
    highlighted = null;
    highlightedPosition = "";
    highlightContainer = null;
    highlightContainerPosition = "";
  };

  const markComplete = () => {
    seenUsers.add(session.user.id);
    try {
      localStorage.setItem(`${storagePrefix}:${session.user.id}`, "true");
    } catch (error) {
      console.warn("The onboarding completion preference could not be saved.", error);
    }
  };

  const close = (startSetup = false) => {
    clearHighlight();
    scrim.remove();
    card.remove();
    activeTour = null;
    markComplete();
    if (startSetup) {
      document.querySelector("#displayNameInput")?.focus();
    } else if (originalFocus instanceof HTMLElement && originalFocus.isConnected) {
      originalFocus.focus();
    }
  };

  const renderStep = () => {
    clearHighlight();
    const step = steps[stepIndex];
    title.textContent = step.title;
    copy.textContent = step.text;
    previous.disabled = stepIndex === 0;
    previous.hidden = stepIndex === 0;
    next.textContent = stepIndex === steps.length - 1 ? "Start profile setup" : "Next";
    progress.setAttribute("aria-valuenow", String(stepIndex + 1));
    progressFill.style.width = `${((stepIndex + 1) / steps.length) * 100}%`;
    highlighted = step.target ? document.querySelector(step.target) : null;
    if (highlighted) {
      highlightedPosition = highlighted.style.position;
      if (getComputedStyle(highlighted).position === "static") highlighted.style.position = "relative";
      highlighted.classList.add("onboarding-highlight");
      highlightContainer = highlighted.closest(".nav, .profile-form-card");
      if (highlightContainer && highlightContainer !== highlighted) {
        highlightContainerPosition = highlightContainer.style.position;
        if (getComputedStyle(highlightContainer).position === "static") highlightContainer.style.position = "relative";
        highlightContainer.classList.add("onboarding-highlight-container");
      }
      highlighted.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    title.focus?.();
  };

  next.addEventListener("click", () => {
    if (stepIndex === steps.length - 1) {
      close(true);
      return;
    }
    stepIndex += 1;
    renderStep();
  });
  previous.addEventListener("click", () => {
    if (stepIndex > 0) {
      stepIndex -= 1;
      renderStep();
    }
  });
  skip.addEventListener("click", () => close());
  card.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...card.querySelectorAll("button:not([hidden]):not(:disabled)")];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  scrim.hidden = false;
  card.hidden = false;
  activeTour = { userId: session.user.id };
  renderStep();
  skip.focus();
}

export async function maybeStartOnboardingTutorial(session) {
  if (!session?.user?.id || seenUsers.has(session.user.id) || checkingUsers.has(session.user.id) || activeTour?.userId === session.user.id) return;

  const storageKey = `${storagePrefix}:${session.user.id}`;
  try {
    if (localStorage.getItem(storageKey) === "true") {
      seenUsers.add(session.user.id);
      return;
    }
  } catch (error) {
    console.warn("The onboarding completion preference could not be read.", error);
  }

  checkingUsers.add(session.user.id);
  let data;
  let error;
  try {
    ({ data, error } = await supabase
      .from("site_settings")
      .select("value")
      .eq("key", "onboarding_tutorial_enabled")
      .maybeSingle());
  } catch (requestError) {
    checkingUsers.delete(session.user.id);
    console.error("The onboarding tutorial setting could not be loaded.", requestError);
    return;
  }
  checkingUsers.delete(session.user.id);
  if (error) {
    console.error("The onboarding tutorial setting could not be loaded.", error);
    return;
  }
  if (data?.value === "false") {
    seenUsers.add(session.user.id);
    return;
  }

  if (!document.querySelector(".onboarding-card")) createTour(session);
}
