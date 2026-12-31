"use client";

// Dashboard group: Overview pulse + Traffic (legacy adminOverviewSection
// / adminTrafficSection). Pulse cards jump to their section; counts,
// online-now and batch/branch tallies sit under them. Refresh keeps
// the numbers on screen (refresh in place), auto-refreshing every
// 30s while the section is open, like legacy.
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ADMIN_COUNT_CARDS,
  ADMIN_LIMITS,
  type AdminSectionId,
  BRANCHES,
  downloadCsv,
  fetchPulseSummary,
  fetchTrafficAnalytics,
  PAGE_TITLE_BY_PATH,
} from "@/lib/data/admin";
import {
  ChipRow,
  Collapsible,
  Panel,
  QueryState,
  RefreshButton,
  StatGrid,
  StatusMessage,
  SubHeading,
  useAdminQuery,
} from "./ui";

export function OverviewPanel({
  onJump,
  active,
}: {
  onJump: (section: AdminSectionId) => void;
  active: boolean;
}) {
  // Auto-refresh only while the section is open (legacy timer rule).
  const pulse = useAdminQuery(["pulse"], fetchPulseSummary, {
    refetchInterval: active ? ADMIN_LIMITS.overviewRefreshMs : false,
  });
  const traffic = useAdminQuery(["traffic"], fetchTrafficAnalytics, {
    refetchInterval: active ? ADMIN_LIMITS.overviewRefreshMs : false,
  });

  return (
    <Panel
      kicker="DayBoard control center"
      title="Overview"
      blurb="Live site pulse. Tap a card to jump to its controls."
      actions={
        <>
          <RefreshButton
            fetching={pulse.isFetching || traffic.isFetching}
            onRefresh={() => {
              void pulse.refetch();
              void traffic.refetch();
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!traffic.data}
            onClick={() => {
              if (!traffic.data) return;
              downloadCsv(
                "thedayboard-traffic.csv",
                ["Page", "Views (last 7 days)"],
                Object.entries(PAGE_TITLE_BY_PATH).map(([path, name]) => [
                  name,
                  traffic.data.breakdown[path] ?? 0,
                ]),
              );
            }}
          >
            Export CSV
          </Button>
        </>
      }
    >
      <QueryState query={pulse} loadingLabel="Loading live pulse…">
        {(data) => {
          const withUsername = data.users.filter((u) => u.username).length;
          const tally = (pick: (u: (typeof data.users)[number]) => string | number | null) => {
            const map = new Map<string, number>();
            for (const user of data.users) {
              const key = pick(user);
              if (key) map.set(String(key), (map.get(String(key)) ?? 0) + 1);
            }
            return map;
          };
          const byBatch = [...tally((u) => u.batch_year).entries()]
            .sort((a, b) => Number(b[0]) - Number(a[0]))
            .map(([year, count]) => [`${year} batch`, count] as const);
          const branchTally = tally((u) => u.branch);
          const byBranch = BRANCHES.filter((b) => branchTally.has(b)).map(
            (b) => [b, branchTally.get(b) ?? 0] as const,
          );
          const cards: { kicker: string; value: string; meta: string; section: AdminSectionId }[] = [
            {
              kicker: "Laundry token",
              value: data.laundryToken === null ? "—" : `#${String(data.laundryToken).padStart(3, "0")}`,
              meta: data.laundryUpdatedAt
                ? `Updated ${new Date(data.laundryUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                : "Tap to update",
              section: "laundry",
            },
            {
              kicker: "Users & profiles",
              value: String(data.users.length),
              meta: `${withUsername} with @username`,
              section: "users",
            },
            {
              kicker: "Access gate",
              value: data.authGateRequired ? "Required" : "Optional",
              meta: data.hiddenSections
                ? `${data.hiddenSections} hidden section${data.hiddenSections === 1 ? "" : "s"}`
                : "All sections public",
              section: "visibility",
            },
            {
              kicker: "Site identity",
              value: data.themeEnabled ? "Light & Dusk enabled" : "Light mode locked",
              meta: "Site identity & theme",
              section: "identity",
            },
          ];
          return (
            <div className="grid gap-5">
              <fieldset
                className="m-0 grid grid-cols-2 gap-3 border-0 p-0 lg:grid-cols-4"
                aria-label="Live site pulse"
              >
                {cards.map((card) => (
                  <button
                    key={card.kicker}
                    type="button"
                    onClick={() => onJump(card.section)}
                    className="rounded-[calc(var(--radius)*0.7)] border border-border bg-cobalt-inner px-4 py-4 text-left shadow-depth-inner transition-colors outline-none hover:bg-cobalt-inner-hover focus-visible:outline-2 focus-visible:outline-cobalt-cta"
                  >
                    <span className="text-[0.6875rem] font-extrabold tracking-[0.12em] text-cobalt-muted uppercase">
                      {card.kicker}
                    </span>
                    <strong
                      className="mt-1 block truncate text-xl font-extrabold text-cobalt-text"
                      title={card.value}
                    >
                      {card.value}
                    </strong>
                    <small className="text-xs text-cobalt-muted">{card.meta}</small>
                  </button>
                ))}
              </fieldset>

              <StatGrid
                cards={ADMIN_COUNT_CARDS.map(
                  ([key, label]) => [label, String(data.counts[key] ?? 0)] as const,
                )}
              />
              {byBatch.length || byBranch.length ? <StatGrid cards={[...byBatch, ...byBranch]} /> : null}

              <div>
                <SubHeading>Online now ({data.online.length})</SubHeading>
                <ChipRow
                  chips={data.online.map((person) =>
                    person.username ? `@${person.username}` : person.display_name || "Student",
                  )}
                  empty="Nobody online right now."
                />
              </div>
            </div>
          );
        }}
      </QueryState>
    </Panel>
  );
}

export function TrafficPanel({ active }: { active: boolean }) {
  const traffic = useAdminQuery(["traffic"], fetchTrafficAnalytics, {
    refetchInterval: active ? ADMIN_LIMITS.overviewRefreshMs : false,
  });
  const [updatedAt, setUpdatedAt] = useState("");

  return (
    <Panel
      kicker="Site visits"
      title="Traffic"
      blurb="Visit counts and page views. Each open visit is counted once; no student identities are collected."
      actions={
        <>
          <RefreshButton
            fetching={traffic.isFetching}
            onRefresh={() => {
              void traffic.refetch().then(() =>
                setUpdatedAt(
                  new Date().toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  }),
                ),
              );
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!traffic.data}
            onClick={() => {
              if (!traffic.data) return;
              downloadCsv(
                "thedayboard-traffic.csv",
                ["Page", "Views (last 7 days)"],
                Object.entries(PAGE_TITLE_BY_PATH).map(([path, name]) => [
                  name,
                  traffic.data.breakdown[path] ?? 0,
                ]),
              );
            }}
          >
            Export CSV
          </Button>
        </>
      }
    >
      <StatusMessage
        text={
          traffic.isFetching && traffic.data
            ? "Updating visit analytics…"
            : updatedAt
              ? `Updated ${updatedAt}. Totals are unique visits and lifetime page views are preserved forever; the page list shows last-7-days views.`
              : ""
        }
      />
      <QueryState query={traffic} loadingLabel="Loading visit analytics…">
        {(data) => {
          const maxViews = Math.max(
            1,
            ...Object.keys(PAGE_TITLE_BY_PATH).map((path) => data.breakdown[path] ?? 0),
          );
          return (
            <div className="grid gap-4">
              <Collapsible summary="Visit stats" defaultOpen>
                <StatGrid
                  cards={[
                    ["Today visits", data.today],
                    ["Visits - last 7 days", data.week],
                    ["All-time visits", data.all],
                    ["Lifetime page views", data.lifetimePageViews],
                  ]}
                />
              </Collapsible>
              <Collapsible summary="Page views in the last 7 days">
                <div className="grid gap-2">
                  {Object.entries(PAGE_TITLE_BY_PATH).map(([path, name]) => {
                    const views = data.breakdown[path] ?? 0;
                    const pct = Math.round((views / maxViews) * 100);
                    return (
                      <div
                        key={path}
                        className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-center gap-3"
                      >
                        <span className="truncate text-sm font-bold text-cobalt-text">{name}</span>
                        <div className="h-2.5 overflow-hidden rounded-full bg-cobalt-card shadow-depth-inner">
                          <div className="h-full rounded-full bg-cobalt-cta" style={{ width: `${pct}%` }} />
                        </div>
                        <Badge variant="secondary">{views} views</Badge>
                      </div>
                    );
                  })}
                </div>
              </Collapsible>
            </div>
          );
        }}
      </QueryState>
    </Panel>
  );
}
