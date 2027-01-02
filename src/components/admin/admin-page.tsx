"use client";

// Admin console shell: one native browser dropdown (optgroups)
// for sections, hash + saved-section sync,
// and one panel per section. The server page has already verified the
// admin role before this renders the console; a non-admin only ever
// sees the blocked card below — never the panels, never signed out.
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { GoogleSignInButton } from "@/components/auth/google-signin-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/select";
import { ROUTES } from "@/lib/config/routes";
import {
  ADMIN_SECTION_GROUPS,
  ADMIN_STORAGE_KEYS,
  type AdminSectionId,
  resolveAdminSection,
} from "@/lib/data/admin";
import { signOut } from "@/lib/data/profile";
// Panels load per section, not all with the console shell
// (2027-01-02 first-load trim): one section is ever on screen.
const panelLoading = () => (
  <div aria-hidden className="glass min-h-[var(--dimension-panel-sm)] rounded-[var(--radius)]" />
);
const CurriculumPanel = dynamic(() => import("./panels-academics").then((m) => m.CurriculumPanel), { ssr: false, loading: panelLoading });
const DatesPanel = dynamic(() => import("./panels-academics").then((m) => m.DatesPanel), { ssr: false, loading: panelLoading });
const BusPanel = dynamic(() => import("./panels-campus").then((m) => m.BusPanel), { ssr: false, loading: panelLoading });
const LaundryPanel = dynamic(() => import("./panels-campus").then((m) => m.LaundryPanel), { ssr: false, loading: panelLoading });
const LostFoundPanel = dynamic(() => import("./panels-campus").then((m) => m.LostFoundPanel), { ssr: false, loading: panelLoading });
const MessPanel = dynamic(() => import("./panels-campus").then((m) => m.MessPanel), { ssr: false, loading: panelLoading });
const ClubNotesPanel = dynamic(() => import("./panels-clubs").then((m) => m.ClubNotesPanel), { ssr: false, loading: panelLoading });
const OverviewPanel = dynamic(() => import("./panels-dashboard").then((m) => m.OverviewPanel), { ssr: false, loading: panelLoading });
const TrafficPanel = dynamic(() => import("./panels-dashboard").then((m) => m.TrafficPanel), { ssr: false, loading: panelLoading });
const AccessLogsPanel = dynamic(() => import("./panels-people").then((m) => m.AccessLogsPanel), { ssr: false, loading: panelLoading });
const ReportsPanel = dynamic(() => import("./panels-people").then((m) => m.ReportsPanel), { ssr: false, loading: panelLoading });
const RolesPanel = dynamic(() => import("./panels-people").then((m) => m.RolesPanel), { ssr: false, loading: panelLoading });
const UsersPanel = dynamic(() => import("./panels-people").then((m) => m.UsersPanel), { ssr: false, loading: panelLoading });
const GamesPanel = dynamic(() => import("./panels-social").then((m) => m.GamesPanel), { ssr: false, loading: panelLoading });
const JamControlsPanel = dynamic(() => import("./panels-social").then((m) => m.JamControlsPanel), { ssr: false, loading: panelLoading });
const JamRoomsPanel = dynamic(() => import("./panels-social").then((m) => m.JamRoomsPanel), { ssr: false, loading: panelLoading });
const JamStatsPanel = dynamic(() => import("./panels-social").then((m) => m.JamStatsPanel), { ssr: false, loading: panelLoading });
const CustomisationPanel = dynamic(() => import("./panels-website").then((m) => m.CustomisationPanel), { ssr: false, loading: panelLoading });
const FeaturesPanel = dynamic(() => import("./panels-website").then((m) => m.FeaturesPanel), { ssr: false, loading: panelLoading });
const HealthPanel = dynamic(() => import("./panels-website").then((m) => m.HealthPanel), { ssr: false, loading: panelLoading });
const IdentityPanel = dynamic(() => import("./panels-website").then((m) => m.IdentityPanel), { ssr: false, loading: panelLoading });
const OrderPanel = dynamic(() => import("./panels-website").then((m) => m.OrderPanel), { ssr: false, loading: panelLoading });
const ProfileRulesPanel = dynamic(() => import("./panels-website").then((m) => m.ProfileRulesPanel), { ssr: false, loading: panelLoading });
const PushPanel = dynamic(() => import("./panels-website").then((m) => m.PushPanel), { ssr: false, loading: panelLoading });
const VisibilityPanel = dynamic(() => import("./panels-website").then((m) => m.VisibilityPanel), { ssr: false, loading: panelLoading });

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
  const [signingOut, setSigningOut] = useState(false);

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

  if (gate.status !== "admin") return <BlockedCard gate={gate} />;

  const setSection = (next: AdminSectionId) => {
    setSectionState(next);
    setVisited((previous) => new Set(previous).add(next));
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
      case "reports":
        return <ReportsPanel />;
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

      <nav aria-label="Admin sections" className="glass mb-5 rounded-[var(--radius)] p-3">
        {/* Desktop: one native dropdown per group, not one giant
            select. Mobile keeps the compact single picker. */}
        <div className="grid grid-cols-3 gap-2 max900:grid-cols-2 max700:hidden">
          {ADMIN_SECTION_GROUPS.map((group) => {
            const active = group.sections.some((item) => item.id === section);
            return (
              <label key={group.label} className="grid min-w-0 gap-1">
                <span className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
                  {group.label}
                </span>
                <NativeSelect
                  aria-label={`${group.label} sections`}
                  value={active ? section : ""}
                  onValueChange={(value) => {
                    if (value) setSection(value as AdminSectionId);
                  }}
                >
                  <option value="" disabled>
                    {group.label}
                  </option>
                  {group.sections.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            );
          })}
        </div>
        <div className="hidden max700:block">
          <label className="sr-only" htmlFor="admin-section-picker">
            Admin section
          </label>
          <NativeSelect
            id="admin-section-picker"
            value={section}
            onValueChange={(value) => setSection(value as AdminSectionId)}
          >
            {ADMIN_SECTION_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.sections.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </NativeSelect>
        </div>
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
