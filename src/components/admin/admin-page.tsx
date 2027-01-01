"use client";

// Admin console shell (legacy admin.html + createSectionNav): grouped
// section dropdowns (one open at a time), hash + saved-section sync,
// and one panel per section. The server page has already verified the
// admin role before this renders the console; a non-admin only ever
// sees the blocked card below — never the panels, never signed out.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { GoogleSignInButton } from "@/components/auth/google-signin-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ROUTES } from "@/lib/config/routes";
import {
  ADMIN_SECTION_GROUPS,
  ADMIN_STORAGE_KEYS,
  type AdminSectionId,
  resolveAdminSection,
} from "@/lib/data/admin";
import { signOut } from "@/lib/data/profile";
import { cn } from "@/lib/utils";
import { CurriculumPanel, DatesPanel } from "./panels-academics";
import { BusPanel, LaundryPanel, LostFoundPanel, MessPanel } from "./panels-campus";
import { ClubNotesPanel } from "./panels-clubs";
import { OverviewPanel, TrafficPanel } from "./panels-dashboard";
import { AccessLogsPanel, RolesPanel, UsersPanel } from "./panels-people";
import { GamesPanel, JamControlsPanel, JamRoomsPanel, JamStatsPanel } from "./panels-social";
import {
  CustomisationPanel,
  FeaturesPanel,
  HealthPanel,
  IdentityPanel,
  OrderPanel,
  ProfileRulesPanel,
  PushPanel,
  VisibilityPanel,
} from "./panels-website";

export type AdminGate =
  | { status: "admin"; adminId: string; identityLabel: string }
  | { status: "signed-out" }
  | { status: "not-admin" }
  | { status: "unconfigured" };

function BlockedCard({ gate }: { gate: Exclude<AdminGate, { status: "admin" }> }) {
  const message =
    gate.status === "not-admin"
      ? "This account is not authorized for the admin dashboard. You are still signed in to the website."
      : gate.status === "unconfigured"
        ? "Sign-in is not configured on this deployment yet. Try again later."
        : "";
  return (
    <div className="wrap py-10">
      <Card className="mx-auto w-full max-w-[var(--dimension-modal-lg)] p-6 compact:p-8">
        <p className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
          Admin console
        </p>
        <h1 className="mt-1 text-[length:var(--card-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] text-cobalt-text">
          Control center
        </h1>
        <p className="mt-2 text-sm text-cobalt-muted">
          Continue with Google using an account that has the <code>admin</code> role to manage site content,
          user profiles, visibility, and live services.
        </p>
        {message ? (
          <p
            role="alert"
            className="mt-4 rounded-2xl border border-danger-border bg-danger-bg px-4 py-3 text-sm font-bold text-cobalt-error"
          >
            {message}
          </p>
        ) : null}
        <div className="mt-5">
          <GoogleSignInButton next={ROUTES.admin} />
        </div>
        {gate.status === "not-admin" ? (
          <p className="mt-2 text-sm">
            <Link href={ROUTES.home} className="font-bold text-cobalt-cta underline">
              View live site ↗
            </Link>
          </p>
        ) : null}
      </Card>
    </div>
  );
}

export function AdminPage({ gate }: { gate: AdminGate }) {
  const router = useRouter();
  const [section, setSectionState] = useState<AdminSectionId>("traffic");
  // Visited panels stay mounted (hidden), like the legacy DOM: form
  // edits, search text and loaded rows survive section switches.
  const [visited, setVisited] = useState<ReadonlySet<AdminSectionId>>(new Set(["traffic"]));
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const navRef = useRef<HTMLElement>(null);

  // Saved section: hash first, then the legacy localStorage key.
  useEffect(() => {
    try {
      const stored = window.location.hash.slice(1) || localStorage.getItem(ADMIN_STORAGE_KEYS.adminSection);
      if (stored) {
        const resolved = resolveAdminSection(stored);
        setSectionState(resolved);
        setVisited((previous) => new Set(previous).add(resolved));
      }
    } catch {
      // Section preference is best-effort (legacy logs and continues).
    }
  }, []);

  // Close the group dropdown on outside click (legacy behaviour).
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) setOpenGroup(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenGroup(null);
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  if (gate.status !== "admin") return <BlockedCard gate={gate} />;

  const setSection = (next: AdminSectionId) => {
    setSectionState(next);
    setVisited((previous) => new Set(previous).add(next));
    setOpenGroup(null);
    try {
      localStorage.setItem(ADMIN_STORAGE_KEYS.adminSection, next);
    } catch {
      // Best-effort.
    }
    if (window.location.hash !== `#${next}`) {
      window.history.replaceState(null, "", `#${next}`);
    }
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      router.push(ROUTES.signin);
      router.refresh();
    } catch {
      setSigningOut(false);
    }
  };

  const renderPanel = (id: AdminSectionId) => {
    switch (id) {
      case "traffic":
        return <OverviewPanel onJump={setSection} active={section === "traffic"} />;
      case "traffic-stats":
        return <TrafficPanel active={section === "traffic-stats"} />;
      case "users":
        return <UsersPanel currentAdminId={gate.adminId} />;
      case "roles":
        return <RolesPanel />;
      case "logs":
        return <AccessLogsPanel />;
      case "jam":
        return <JamRoomsPanel active={section === "jam"} />;
      case "jam-controls":
        return <JamControlsPanel />;
      case "jam-stats":
        return <JamStatsPanel active={section === "jam-stats"} />;
      case "games":
        return <GamesPanel />;
      case "laundry":
        return <LaundryPanel />;
      case "mess":
        return <MessPanel />;
      case "bus":
        return <BusPanel />;
      case "lost-found":
        return <LostFoundPanel />;
      case "clubs":
        return <ClubNotesPanel />;
      case "curriculum":
        return <CurriculumPanel />;
      case "dates":
        return <DatesPanel />;
      case "visibility":
        return <VisibilityPanel />;
      case "features":
        return <FeaturesPanel />;
      case "customisation":
        return <CustomisationPanel />;
      case "order":
        return <OrderPanel />;
      case "identity":
        return <IdentityPanel />;
      case "profile-rules":
        return <ProfileRulesPanel />;
      case "push":
        return <PushPanel />;
      case "health":
        return <HealthPanel />;
    }
  };

  return (
    <div className="wrap page-shell">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
            DayBoard control center
          </p>
          <h1 className="mt-1 text-[length:var(--card-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] text-cobalt-text">
            Admin console
          </h1>
          <p className="mt-1 text-sm text-cobalt-muted">{gate.identityLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="ghost" size="compact">
            <Link href={ROUTES.home}>View live site ↗</Link>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={signingOut}
            aria-busy={signingOut || undefined}
            onClick={() => void handleSignOut()}
          >
            Sign out
          </Button>
        </div>
      </header>

      <nav
        ref={navRef}
        aria-label="Admin sections"
        className="glass backdrop-filter-[var(--glass-blur)] relative z-[var(--z-nav)] mb-5 flex flex-wrap gap-2 rounded-[var(--radius)] p-3"
      >
        {ADMIN_SECTION_GROUPS.map((group, groupIndex) => {
          const groupActive = group.sections.some((item) => item.id === section);
          const open = openGroup === group.label;
          return (
            <div key={group.label} className="relative">
              <Button
                type="button"
                variant="secondary"
                className={groupActive ? "h-11 border-cobalt-badge text-cobalt-cta" : "h-11"}
                aria-expanded={open}
                aria-haspopup="true"
                onClick={() => setOpenGroup(open ? null : group.label)}
              >
                {group.label}
                <span aria-hidden>{open ? "▴" : "▾"}</span>
              </Button>
              {open ? (
                <div
                  className={cn(
                    "absolute rounded-[var(--radius)] border border-border bg-[var(--nav-glass-fill)] shadow-depth-nav backdrop-filter-[var(--glass-blur)] top-[calc(100%+var(--space-sm))] grid min-w-[var(--dimension-panel-sm)] gap-1 p-2",
                    // Last groups align right so the menu never leaves the screen.
                    groupIndex >= ADMIN_SECTION_GROUPS.length - 2 ? "right-0" : "left-0",
                  )}
                >
                  {group.sections.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={item.id === section ? "page" : undefined}
                      onClick={() => setSection(item.id)}
                      className={cn(
                        "rounded-full px-4 py-2 text-left text-sm font-bold whitespace-nowrap text-cobalt-text transition-colors outline-none hover:bg-cobalt-inner-hover focus-visible:outline-2 focus-visible:outline-cobalt-cta",
                        item.id === section && "bg-cobalt-badge text-cobalt-badge-ink hover:bg-cobalt-badge",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </nav>

      {ADMIN_SECTION_GROUPS.flatMap((group) => group.sections)
        .filter((item) => visited.has(item.id))
        .map((item) => (
          <div key={item.id} hidden={item.id !== section}>
            {renderPanel(item.id)}
          </div>
        ))}
    </div>
  );
}
