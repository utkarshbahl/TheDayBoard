import { supabase } from "./supabase.js";
import { TABLES } from "./config.js";

const storagePrefix = "dayboard-onboarding-last-shown-v2";
const reminderInterval = 7 * 24 * 60 * 60 * 1000;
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
    target: { website: "#campusDashboard", profile: "#profileBackLink" },
  },
  {
    title: "More campus tools",
    text: "The home page also links to curriculum resources, campus locations, clubs, student opinions, placement updates, eateries, and other campus tools.",
    target: { website: ".service-grid", profile: ".campus-menu" },
  },
  {
    title: "Choose your profile photo",
    text: "Choose a DayBoard badge, use your Google photo when available, or keep the initials avatar. If photo uploads are enabled, you can also upload and crop an image.",
    target: '.profile-section[aria-labelledby="photoSectionTitle"]',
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

const checkingUsers = new Set();
let activeTour = null;
const websiteSteps = steps.slice(0, 4);
const profileSteps = steps.slice(4);

function createTour(session, mode, onFinish) {
  const tourSteps = mode === "website" ? websiteSteps : mode === "profile" ? profileSteps : steps;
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
    <div class="onboarding-progress" role="progressbar" aria-label="Tutorial progress" aria-valuemin="1" aria-valuemax="${tourSteps.length}">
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

  const markReminderTime = () => {
    try {
      localStorage.setItem(`${storagePrefix}:${session.user.id}`, String(Date.now()));
    } catch (error) {
      console.warn("The onboarding reminder preference could not be saved.", error);
    }
  };

  const close = (startSetup = false) => {
    clearHighlight();
    scrim.remove();
    card.remove();
    activeTour = null;
    markReminderTime();
    if (startSetup && onFinish) {
      onFinish();
    } else if (startSetup) {
      document.querySelector("#displayNameInput")?.focus();
    } else if (originalFocus instanceof HTMLElement && originalFocus.isConnected) {
      originalFocus.focus();
    }
  };

  const renderStep = () => {
    clearHighlight();
    const step = tourSteps[stepIndex];
    title.textContent = step.title;
    copy.textContent = step.text;
    previous.disabled = stepIndex === 0;
    previous.hidden = stepIndex === 0;
    next.textContent = stepIndex === tourSteps.length - 1
      ? mode === "website" ? "Continue to profile setup" : "Start profile setup"
      : "Next";
    progress.setAttribute("aria-valuenow", String(stepIndex + 1));
    progressFill.style.width = `${((stepIndex + 1) / tourSteps.length) * 100}%`;
    const target = typeof step.target === "string"
      ? step.target
      : step.target?.[mode === "website" ? "website" : "profile"];
    highlighted = target ? document.querySelector(target) : null;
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
    if (stepIndex === tourSteps.length - 1) {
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
  markReminderTime();
  renderStep();
  skip.focus();
}

export async function getOnboardingTutorialEnabled() {
  try {
    const { data, error } = await supabase
      .from(TABLES.siteSettings)
      .select("value")
      .eq("key", "onboarding_tutorial_enabled")
      .maybeSingle();
    if (error) {
      console.error("The onboarding tutorial setting could not be loaded.", error);
      return false;
    }
    return data?.value !== "false";
  } catch (requestError) {
    console.error("The onboarding tutorial setting could not be loaded.", requestError);
    return false;
  }
}

export async function maybeStartOnboardingTutorial(
  session,
  { mode = "full", force = false, onFinish = null } = {},
) {
  const userId = session?.user?.id;
  if (!userId || checkingUsers.has(userId) || activeTour) return false;

  checkingUsers.add(userId);
  try {
    if (!(await getOnboardingTutorialEnabled())) return false;
    if (!force) {
      let lastShown = 0;
      try {
        lastShown = Number(localStorage.getItem(`${storagePrefix}:${userId}`)) || 0;
      } catch (error) {
        console.warn("The onboarding reminder preference could not be read.", error);
      }
      if (Date.now() - lastShown < reminderInterval) return false;
    }
    if (document.querySelector(".onboarding-card")) return false;
    createTour(session, mode, onFinish);
    return true;
  } finally {
    checkingUsers.delete(userId);
  }
}

function getSafeReturnPath(value) {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "";
}

async function initializeHomeOnboardingTutorial() {
  const params = new URLSearchParams(window.location.search);
  const force = params.get("onboarding") === "1";
  const returnPath = getSafeReturnPath(params.get("return"));
  if (force) {
    params.delete("onboarding");
    const query = params.toString();
    history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }

  let sessionResult;
  try {
    sessionResult = await supabase.auth.getSession();
  } catch (error) {
    console.error("Authentication state could not be loaded for onboarding.", error);
    return;
  }
  if (sessionResult.error) {
    console.error("Authentication state could not be loaded for onboarding.", sessionResult.error);
    return;
  }
  const session = sessionResult.data?.session;
  if (!session) return;

  let profileResult;
  try {
    profileResult = await supabase
      .from("user_profiles")
      .select("username")
      .eq("id", session.user.id)
      .maybeSingle();
  } catch (error) {
    console.error("Profile setup state could not be loaded for onboarding.", error);
    return;
  }
  if (profileResult.error) {
    console.error("Profile setup state could not be loaded for onboarding.", profileResult.error);
    return;
  }
  if (profileResult.data?.username) return;

  await maybeStartOnboardingTutorial(session, {
    mode: "website",
    force,
    onFinish: () => {
      const profileUrl = new URL("profile.html", window.location.href);
      profileUrl.searchParams.set("setup", "1");
      profileUrl.searchParams.set("onboarding", "profile");
      if (returnPath && returnPath !== "/" && !/^\/profile(?:\.html)?$/i.test(returnPath)) {
        profileUrl.searchParams.set("return", returnPath);
      }
      window.location.assign(profileUrl.href);
    },
  });
}

if (document.querySelector("#campusDashboard")) {
  void initializeHomeOnboardingTutorial();
}
