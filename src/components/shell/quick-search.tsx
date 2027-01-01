"use client";

// Quick search (Ctrl/Cmd+K + top-bar button): jump to any section.
// Entries come from the central SEARCH_PAGES registry, filtered by
// Admin section visibility (nav-config) exactly like the nav bar
// and home grid; Admin / Staff Desk only appear for accounts whose
// session role allows them. Full keyboard support: arrows move,
// Enter opens, Esc closes (Radix dialog).
import { Search, Shield } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ROUTES } from "@/lib/config/routes";
import { SEARCH_PAGES } from "@/lib/config/site";
import { isSectionVisible, useNavConfig } from "@/lib/data/nav-config";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

export interface SearchEntry {
  title: string;
  subtitle: string;
  href: string;
  kind: string;
  icon: (typeof SEARCH_PAGES)[number]["icon"];
}

/**
 * Entries the signed-in user may jump to: public sections the Admin
 * has not hidden, plus Admin (admin role) and Staff Desk
 * (admin / laundry_staff) — never offered to everyone else.
 */
export function visibleSearchEntries(
  visibility: Record<string, boolean>,
  role: string | null,
): SearchEntry[] {
  const entries: SearchEntry[] = SEARCH_PAGES.filter((page) => isSectionVisible(visibility, page.key)).map(
    (page) => ({
      title: page.title,
      subtitle: page.subtitle,
      href: page.href,
      kind: page.kind,
      icon: page.icon,
    }),
  );
  if (role === "admin") {
    entries.push({
      title: "Admin console",
      subtitle: "Manage site content, sections and users.",
      href: ROUTES.admin,
      kind: "Admin",
      icon: Shield,
    });
  }
  if (role === "admin" || role === "laundry_staff") {
    entries.push({
      title: "Staff Desk",
      subtitle: "Laundry staff counter.",
      href: ROUTES.staff,
      kind: "Admin",
      icon: Shield,
    });
  }
  return entries;
}

/** Ranked filter: title prefix, then title match, then subtitle/kind. */
export function filterSearchEntries(entries: readonly SearchEntry[], query: string): SearchEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...entries];
  const scored: { entry: SearchEntry; score: number; index: number }[] = [];
  entries.forEach((entry, index) => {
    const title = entry.title.toLowerCase();
    let score = -1;
    if (title.startsWith(needle)) score = 0;
    else if (title.includes(needle)) score = 1;
    else if (entry.kind.toLowerCase().includes(needle)) score = 2;
    else if (entry.subtitle.toLowerCase().includes(needle)) score = 3;
    if (score >= 0) scored.push({ entry, score, index });
  });
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map((row) => row.entry);
}

function useSessionRole(): string | null {
  const [role, setRole] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = await getSupabaseBrowserClient();
        const { data } = await supabase.auth.getSession();
        const sessionRole = data.session?.user?.app_metadata?.role;
        if (!cancelled) setRole(typeof sessionRole === "string" ? sessionRole : null);
      } catch {
        /* no session / config: public entries only */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return role;
}

export function QuickSearch({
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
} = {}) {
  // Bare renders (unit tests without an app-router context) must not
  // crash the top bar; navigation falls back to a full page load.
  let router: ReturnType<typeof useRouter> | null = null;
  try {
    // biome-ignore lint/correctness/useHookAtTopLevel: unconditional call; try/catch only guards bare renders without router context
    router = useRouter();
  } catch {
    router = null;
  }
  const { visibility } = useNavConfig();
  const role = useSessionRole();
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = React.useCallback(
    (value: boolean | ((prev: boolean) => boolean)) => {
      const next = typeof value === "function" ? value(open) : value;
      if (controlledOpen === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange, open],
  );
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const entries = React.useMemo(() => visibleSearchEntries(visibility, role), [visibility, role]);
  const results = React.useMemo(() => filterSearchEntries(entries, query), [entries, query]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  React.useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      // Radix focuses the dialog; move focus into the search field.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const go = (entry: SearchEntry) => {
    setOpen(false);
    if (router) router.push(entry.href);
    else window.location.assign(entry.href);
  };

  const onInputKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((value) => Math.min(value + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter") {
      const entry = results[active];
      if (entry) {
        event.preventDefault();
        go(entry);
      }
    }
  };

  return (
    <>
      {hideTrigger ? null : (
      <TooltipProvider delayDuration={200} skipDelayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Search"
              aria-keyshortcuts="Control+K Meta+K"
              onClick={() => setOpen(true)}
              className="grid size-[var(--dimension-control)] shrink-0 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] text-cobalt-text shadow-depth-control transition-[border-color,transform] duration-[var(--motion-fast)] hover:-translate-y-px hover:border-cobalt-cta hover:text-cobalt-cta motion-reduce:transform-none"
            >
              <Search aria-hidden className="size-[var(--dimension-icon-sm)]" strokeWidth={1.8} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Search (Ctrl+K)</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[var(--dimension-modal-lg)]" aria-describedby={undefined}>
          <DialogTitle className="sr-only">Quick search</DialogTitle>
          <DialogDescription className="sr-only">
            Search pages and jump straight to one. Use the arrow keys and Enter.
          </DialogDescription>
          <label className="flex min-h-[var(--control-height)] items-center gap-3 rounded-full border border-border bg-[image:var(--glass-fill)] px-5 shadow-depth-inner focus-within:border-cobalt-cta">
            <Search aria-hidden className="size-[var(--dimension-icon-sm)] shrink-0 text-cobalt-muted" />
            <span className="sr-only">Search pages</span>
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onInputKeyDown}
              placeholder="Search pages…"
              autoComplete="off"
              aria-controls="quick-search-results"
              className="min-w-0 flex-1 bg-transparent text-[length:var(--type-body)] font-semibold outline-none placeholder:text-cobalt-muted"
            />
            <kbd
              aria-hidden
              className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[length:var(--type-caption)] font-extrabold text-cobalt-muted max700:hidden"
            >
              Ctrl K
            </kbd>
          </label>

          {results.length ? (
            <nav
              id="quick-search-results"
              aria-label="Search results"
              className="flex max-h-[50dvh] flex-col gap-1 overflow-y-auto overscroll-contain"
            >
              {results.map((entry, index) => {
                const Icon = entry.icon;
                return (
                  <div key={entry.href}>
                    <button
                      type="button"
                      aria-current={index === active || undefined}
                      onMouseEnter={() => setActive(index)}
                      onFocus={() => setActive(index)}
                      onClick={() => go(entry)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-[var(--radius-inner)] border px-4 py-2.5 text-left transition-colors duration-[var(--motion-fast)]",
                        index === active
                          ? "border-cobalt-cta bg-[image:var(--glass-fill)]"
                          : "border-transparent hover:border-border",
                      )}
                    >
                      <span
                        aria-hidden
                        className="grid size-[var(--dimension-avatar)] shrink-0 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] text-cobalt-cta"
                      >
                        <Icon className="size-[var(--dimension-icon-md)]" strokeWidth={1.8} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[length:var(--type-small)] font-extrabold">
                          {entry.title}
                        </span>
                        <span className="block truncate text-[length:var(--type-meta)] text-cobalt-muted">
                          {entry.subtitle}
                        </span>
                      </span>
                      <span className="shrink-0 text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
                        {entry.kind}
                      </span>
                    </button>
                  </div>
                );
              })}
            </nav>
          ) : (
            <EmptyState
              icon={Search}
              title="No matches"
              description={`Nothing matches “${query.trim()}”. Try a page name like Mess, Bus or Jam.`}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
