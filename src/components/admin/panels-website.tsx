"use client";

// Website group: Page Access, Feature Toggles, Customisation
// defaults, Navigation Order, Site Identity, Profile Rules, Push
// Notifications, System Health (retention + health checks + recent
// errors). Identity/Profile/Push share one settings form and one
// Save, exactly like the legacy shared actions row.
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  ADMIN_LIMITS,
  ADMIN_STORAGE_KEYS,
  type ClientErrorsPage,
  CUSTOMISATION_GROUPS,
  DEFAULT_CUSTOMISATION,
  DEFAULT_WALLPAPER_THEME,
  FEATURE_PANELS,
  fetchClientErrors,
  fetchNavOrder,
  fetchPushSubscribers,
  fetchRetention,
  fetchSigninStats,
  fetchSiteCustomisation,
  fetchSiteSettingsForm,
  fetchVisibility,
  ORDERABLE_SECTIONS,
  RETENTION,
  resetPushSubscriptions,
  runHealthChecks,
  runRetentionCleanup,
  SIGNIN_STAT_CARDS,
  type SiteCustomisationState,
  type SiteSettingsForm,
  saveNavOrder,
  saveRetention,
  saveSiteCustomisation,
  saveSiteSettingsForm,
  sendPushEvent,
  setAllSectionsPublic,
  setSectionVisibility,
  setThemeEnabled,
  VISIBILITY_SECTIONS,
  WALLPAPER_THEMES,
} from "@/lib/data/admin";
import { QUERY_KEYS } from "@/lib/data/central-keys";
import { clientErrorKindLabel, clientErrorLabel } from "@/lib/data/client-errors";
import { applyCustomisation, applyWallpaperTheme } from "@/lib/data/customisation";
import { formatLocalDateTime } from "@/lib/data/date-format";
import { applySiteIdentity } from "@/lib/data/site-identity";
import { usePrefs } from "@/lib/store/prefs";
import { cn } from "@/lib/utils";
import {
  Avatar,
  Field,
  keyed,
  Panel,
  QueryState,
  RefreshButton,
  StatGrid,
  StatusMessage,
  SubHeading,
  selectClassName,
  statCardsFrom,
  ToggleCard,
  useAdminQuery,
} from "./ui";

// --- Page Access -------------------------------------------------------

export function VisibilityPanel() {
  const [confirm, confirmDialog] = useConfirm();
  const visibility = useAdminQuery(["visibility"], fetchVisibility);
  const [message, setMessage] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const toggleSection = async (key: string, isPublic: boolean) => {
    setBusyKey(key);
    setMessage("");
    try {
      await setSectionVisibility(key, !isPublic);
      await visibility.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save that visibility change.");
    } finally {
      setBusyKey(null);
    }
  };

  const toggleTheme = async (enabled: boolean) => {
    setBusyKey("theme");
    setMessage("");
    try {
      await setThemeEnabled(!enabled);
      if (enabled) {
        // Disabling Light/Dark locks the site to light (legacy).
        document.documentElement.dataset.theme = "light";
        try {
          localStorage.setItem(ADMIN_STORAGE_KEYS.theme, "light");
        } catch {
          // Best-effort, as legacy.
        }
      }
      setMessage(enabled ? "Light/Dark mode is disabled." : "Light/Dark mode is enabled.");
      await visibility.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save theme setting.");
    } finally {
      setBusyKey(null);
    }
  };

  const setAll = async (isPublic: boolean) => {
    if (
      !isPublic &&
      !(await confirm(
        "Hide every public section from visitors? You can restore them here with Make all sections public.",
      ))
    ) {
      return;
    }
    setBusyKey("all");
    setMessage("");
    try {
      await setAllSectionsPublic(isPublic);
      await visibility.refetch();
      setMessage(
        isPublic
          ? "All campus sections are now public."
          : "All public sections are paused. Admin access remains available.",
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update sections.");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Panel
      kicker="Website"
      title="Page access"
      blurb="Public access and sign-in requirement per section, plus Light/Dark availability."
      actions={
        <>
          <Button
            type="button"
            variant="danger"
            size="compact"
            disabled={busyKey !== null}
            onClick={() => void setAll(false)}
          >
            Pause all public sections
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={busyKey !== null}
            onClick={() => void setAll(true)}
          >
            Make all sections public
          </Button>
        </>
      }
    >
      <QueryState query={visibility} loadingLabel="Loading page access...">
        {(data) => (
          <div className="grid gap-2">
            {VISIBILITY_SECTIONS.map((section) => {
              // Auth row defaults Required (false) when missing; sections
              // default Public. Matches middleware fail-closed rule.
              const isPublic =
                section.key === "auth" ? data.byKey[section.key] === true : data.byKey[section.key] !== false;
              const label =
                section.key === "auth"
                  ? isPublic
                    ? "Optional"
                    : "Required"
                  : isPublic
                    ? "Public"
                    : "Hidden";
              return (
                <div
                  key={section.key}
                  className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-2.5 shadow-depth-inner"
                >
                  <strong className="min-w-0 truncate text-sm font-extrabold text-cobalt-text">
                    {section.title}
                  </strong>
                  <Button
                    type="button"
                    size="compact"
                    variant={isPublic ? "primary" : "secondary"}
                    className="h-9 shrink-0 px-3.5 text-xs"
                    aria-pressed={isPublic}
                    disabled={busyKey !== null}
                    onClick={() => void toggleSection(section.key, isPublic)}
                  >
                    {label}
                  </Button>
                </div>
              );
            })}
            <div className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-2.5 shadow-depth-inner">
              <strong className="text-sm font-extrabold text-cobalt-text">Light/Dark mode</strong>
              <Button
                type="button"
                size="compact"
                variant={data.themeEnabled ? "primary" : "secondary"}
                className="h-9 shrink-0 px-3.5 text-xs"
                aria-pressed={data.themeEnabled}
                aria-label="Change Light/Dark mode availability"
                disabled={busyKey !== null}
                onClick={() => void toggleTheme(data.themeEnabled)}
              >
                {data.themeEnabled ? "Enabled" : "Disabled"}
              </Button>
            </div>
            <StatusMessage text={message} />
          </div>
        )}
      </QueryState>
      {confirmDialog}
    </Panel>
  );
}

// --- Feature toggles ---------------------------------------------------

export function FeaturesPanel() {
  return (
    <Panel kicker="Website" title="Feature toggles" blurb="Turn whole features on or off for everyone.">
      <div className="grid gap-6">
        {FEATURE_PANELS.map((panel) => (
          <section key={panel.id}>
            <h3 className="text-base font-extrabold tracking-tight text-cobalt-text">{panel.label}</h3>
            <p className="mb-3 text-sm text-cobalt-muted">{panel.blurb}</p>
            <div className="grid gap-4 wide:grid-cols-2">
              {panel.toggles.map((def) => (
                <ToggleCard key={def.key} def={def} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </Panel>
  );
}

// --- Customisation defaults ---------------------------------------------

export function CustomisationPanel() {
  const query = useAdminQuery(["customisation"], fetchSiteCustomisation);
  const [draft, setDraft] = useState<SiteCustomisationState | null>(null);
  const [message, setMessage] = useState("");
  const setDepth = usePrefs((state) => state.setDepth);
  const state = draft ?? query.data ?? null;

  // Legacy applyCustomisation: mirror the choice onto <html> data
  // attributes (and the depth pref the migrated shell reads).
  const applyPreview = (next: SiteCustomisationState) => {
    applyCustomisation(next.customisation);
    applyWallpaperTheme(next.wallpaperTheme);
    setDepth(next.customisation.depth !== "off");
  };

  // Preview before publishing: choosing only previews on this
  // device; nothing reaches everyone until Publish is pressed, and
  // Discard restores the published look.
  const [publishing, setPublishing] = useState(false);
  const published = query.data ?? null;
  const hasUnpublished =
    draft !== null && published !== null && JSON.stringify(draft) !== JSON.stringify(published);

  const choose = (next: SiteCustomisationState) => {
    setDraft(next);
    applyPreview(next);
    setMessage("Previewing on this device only — publish to apply it for everyone.");
  };

  const publish = async () => {
    if (!draft) return;
    setPublishing(true);
    try {
      await saveSiteCustomisation(draft);
      setMessage("Published. Everyone picks this up on next load.");
      await query.refetch();
      setDraft(null);
    } catch (error) {
      setMessage(
        `Could not publish: ${error instanceof Error ? error.message : "unknown error"} Your preview is still only on this device.`,
      );
    } finally {
      setPublishing(false);
    }
  };

  const discardPreview = () => {
    if (published) applyPreview(published);
    setDraft(null);
    setMessage("Preview discarded. The published look is unchanged.");
  };

  let currentSection = "";
  return (
    <Panel
      kicker="Website look"
      title="Customisation"
      blurb="Default look for the entire website. Choices preview on this device first; Publish applies them to everyone, in light and dark mode."
    >
      <QueryState query={query} loadingLabel="Loading customisation defaults...">
        {() =>
          state ? (
            <div className="grid gap-5">
              <div
                aria-hidden
                className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner"
              >
                <span className="size-3 rounded-full bg-cobalt-cta" />
                <span className="text-lg font-extrabold text-cobalt-text">Aa</span>
                <span className="rounded-full bg-cobalt-badge px-3 py-1 text-xs font-bold text-cobalt-badge-ink">
                  Sender bubble
                </span>
                <span className="text-sm font-bold text-cobalt-cta underline">Accent link</span>
              </div>

              <div>
                <strong className="block text-sm font-extrabold text-cobalt-text">Wallpaper theme</strong>
                <small className="text-xs text-cobalt-muted">
                  For everyone. Normal users cannot pick their own.
                </small>
                <fieldset
                  className="m-0 mt-2 flex flex-wrap gap-2 border-0 p-0"
                  aria-label="Default wallpaper theme"
                >
                  {WALLPAPER_THEMES.map((theme) => (
                    <Button
                      key={theme.id}
                      type="button"
                      size="compact"
                      variant={state.wallpaperTheme === theme.id ? "primary" : "secondary"}
                      aria-pressed={state.wallpaperTheme === theme.id}
                      onClick={() => choose({ ...state, wallpaperTheme: theme.id })}
                    >
                      {theme.label}
                    </Button>
                  ))}
                </fieldset>
              </div>

              {CUSTOMISATION_GROUPS.map((group) => {
                const heading = group.section !== currentSection ? group.section : null;
                currentSection = group.section;
                return (
                  <div key={group.id} className="grid gap-2">
                    {heading ? (
                      <h3 className="mt-2 text-base font-extrabold tracking-tight text-cobalt-text">
                        {heading}
                      </h3>
                    ) : null}
                    <div>
                      <strong className="block text-sm font-extrabold text-cobalt-text">{group.label}</strong>
                      <small className="text-xs text-cobalt-muted">{group.hint}</small>
                    </div>
                    <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0" aria-label={group.label}>
                      {group.options.map((option) => (
                        <Button
                          key={option.id}
                          type="button"
                          size="compact"
                          variant={state.customisation[group.id] === option.id ? "primary" : "secondary"}
                          aria-pressed={state.customisation[group.id] === option.id}
                          onClick={() =>
                            void choose({
                              ...state,
                              customisation: { ...state.customisation, [group.id]: option.id },
                            })
                          }
                        >
                          {option.label}
                        </Button>
                      ))}
                    </fieldset>
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full compact:w-auto"
                  onClick={() =>
                    choose({
                      wallpaperTheme: DEFAULT_WALLPAPER_THEME,
                      customisation: { ...DEFAULT_CUSTOMISATION },
                    })
                  }
                >
                  Reset to defaults
                </Button>
                {hasUnpublished ? (
                  <>
                    <Button
                      type="button"
                      className="w-full compact:w-auto"
                      disabled={publishing}
                      aria-busy={publishing || undefined}
                      onClick={() => void publish()}
                    >
                      {publishing ? "Publishing…" : "Publish for everyone"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full compact:w-auto"
                      disabled={publishing}
                      onClick={discardPreview}
                    >
                      Discard preview
                    </Button>
                  </>
                ) : null}
                <StatusMessage text={message} />
              </div>
            </div>
          ) : null
        }
      </QueryState>
    </Panel>
  );
}

// --- Navigation order ----------------------------------------------------

export function OrderPanel() {
  const query = useAdminQuery(["nav-order"], fetchNavOrder);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const dragPathRef = useRef<string | null>(null);
  const order = draft ?? query.data ?? [];
  const labelOf = (path: string) => ORDERABLE_SECTIONS.find((s) => s.path === path)?.label ?? path;

  const move = (index: number, direction: -1 | 1) => {
    const next = [...order];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setDraft(next);
  };

  const save = async () => {
    setSaving(true);
    setMessage("");
    try {
      await saveNavOrder(order);
      setMessage("Order saved. Reload public pages to apply.");
      await query.refetch();
      setDraft(null);
    } catch (error) {
      setMessage(`Order could not be saved: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel
      kicker="Navigation & home grid"
      title="Section order"
      blurb="Drag rows or use the arrow buttons to set the order across desktop navigation, the vertical navigation, mobile navigation, and the home page."
    >
      <QueryState query={query} loadingLabel="Loading section order...">
        {() => (
          <div className="grid gap-4">
            <div className="grid gap-2">
              {order.map((path, index) => (
                // biome-ignore lint/a11y/noStaticElementInteractions: drag is a convenience; the arrow buttons do the same for keyboard
                <div
                  key={path}
                  draggable
                  onDragStart={() => {
                    dragPathRef.current = path;
                  }}
                  onDragEnd={() => {
                    dragPathRef.current = null;
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    const dragging = dragPathRef.current;
                    if (!dragging || dragging === path) return;
                    const next = [...order];
                    const from = next.indexOf(dragging);
                    next.splice(from, 1);
                    next.splice(index, 0, dragging);
                    setDraft(next);
                  }}
                  className="flex items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-2.5 shadow-depth-inner"
                >
                  <span aria-hidden className="text-cobalt-muted">
                    ☷
                  </span>
                  <strong className="min-w-0 flex-1 truncate text-sm font-extrabold text-cobalt-text">
                    {labelOf(path)}
                  </strong>
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      className="h-10 px-3"
                      aria-label={`Move ${labelOf(path)} up`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      ↑
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      className="h-10 px-3"
                      aria-label={`Move ${labelOf(path)} down`}
                      disabled={index === order.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      ↓
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                disabled={saving}
                aria-busy={saving || undefined}
                className="w-full compact:w-auto"
                onClick={() => void save()}
              >
                Save section order
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="w-full compact:w-auto"
                onClick={() => {
                  setDraft(ORDERABLE_SECTIONS.map((s) => s.path));
                  setMessage("Default order loaded. Click Save section order to apply.");
                }}
              >
                Reset default order
              </Button>
              <StatusMessage text={message} />
            </div>
          </div>
        )}
      </QueryState>
    </Panel>
  );
}

// --- Shared settings form (Identity / Profile Rules / Push) --------------

function useSettingsForm() {
  // One shared form across Identity / Profile Rules / Push, loaded
  // once (legacy dataset.loaded): the draft lives in the query cache
  // so edits survive switching sections, and staleTime Infinity
  // stops a remount refetch from clobbering them. Save refetches.
  const queryClient = useQueryClient();
  const query = useAdminQuery(QUERY_KEYS.adminSiteSettingsForm.slice(1), fetchSiteSettingsForm, {
    staleTime: Number.POSITIVE_INFINITY,
  });
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const form = query.data ?? null;

  const update = (patch: Partial<SiteSettingsForm>) => {
    if (form) {
      queryClient.setQueryData<SiteSettingsForm>(QUERY_KEYS.adminSiteSettingsForm, { ...form, ...patch });
    }
  };

  const save = async () => {
    if (!form) return;
    if (!form.siteName.trim()) {
      setMessage("Site name is required.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      await saveSiteSettingsForm(form);
      // Site name/credit apply live on this device immediately;
      // everyone else picks them up on next load (site-identity).
      applySiteIdentity({ name: form.siteName.trim(), credit: form.siteCredit.trim() });
      setMessage("Settings saved.");
      await query.refetch();
    } catch (error) {
      setMessage(`Settings could not be saved: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setSaving(false);
    }
  };

  const saveRow = (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        disabled={saving || !form}
        aria-busy={saving || undefined}
        className="w-full compact:w-auto"
        onClick={() => void save()}
      >
        Save settings
      </Button>
      <StatusMessage text={message} />
    </div>
  );

  return { query, form, update, saveRow };
}

function SettingsToggle({
  title,
  detail,
  checked,
  onChange,
}: {
  title: string;
  detail: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
      <div className="min-w-0">
        <strong className="block text-sm font-extrabold text-cobalt-text">{title}</strong>
        <small className="text-xs text-cobalt-muted">{detail}</small>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={title} />
    </div>
  );
}

export function IdentityPanel() {
  const { query, form, update, saveRow } = useSettingsForm();
  const signinStats = useAdminQuery(["signin-stats"], fetchSigninStats);
  return (
    <Panel kicker="Website" title="Site identity" blurb="Site name, credit and default theme.">
      <QueryState query={query} loadingLabel="Loading settings...">
        {() =>
          form ? (
            <div className="grid gap-4">
              <div className="grid gap-3 compact:grid-cols-2">
                <Field label="Site name">
                  <Input
                    value={form.siteName}
                    maxLength={ADMIN_LIMITS.fieldMax.name}
                    required
                    onChange={(event) => update({ siteName: event.target.value })}
                  />
                </Field>
                <Field label="Credit or subtitle">
                  <Input
                    value={form.siteCredit}
                    maxLength={ADMIN_LIMITS.fieldMax.title}
                    onChange={(event) => update({ siteCredit: event.target.value })}
                  />
                </Field>
                <Field label="Default theme for new visitors">
                  <select
                    className={selectClassName}
                    value={form.defaultTheme}
                    onChange={(event) => update({ defaultTheme: event.target.value })}
                  >
                    <option value="light">Light (Warm Paper)</option>
                    <option value="dusk">Dark (Dusk)</option>
                  </select>
                </Field>
              </div>
              <SettingsToggle
                title="Google One Tap"
                detail="On-page Google sign-in on the sign-in page. Continue with Google redirect stays as fallback."
                checked={form.googleOneTapEnabled}
                onChange={(next) => update({ googleOneTapEnabled: next })}
              />
              {signinStats.data ? (
                <div>
                  <SubHeading>Sign-in stats (lifetime)</SubHeading>
                  <StatGrid cards={statCardsFrom(signinStats.data, SIGNIN_STAT_CARDS)} />
                </div>
              ) : null}
              {saveRow}
            </div>
          ) : null
        }
      </QueryState>
    </Panel>
  );
}

export function ProfileRulesPanel() {
  const { query, form, update, saveRow } = useSettingsForm();
  return (
    <Panel kicker="Website" title="Profile rules" blurb="How students create and customise their profile.">
      <QueryState query={query} loadingLabel="Loading settings...">
        {() =>
          form ? (
            <div className="grid gap-4">
              <SettingsToggle
                title="Complete-profile popup"
                detail="Shows the non-cancellable batch/branch popup after sign-in until both are saved."
                checked={form.profileSetupRequired}
                onChange={(next) => update({ profileSetupRequired: next })}
              />
              <SettingsToggle
                title="Custom profile photo uploads"
                detail="When off, users can still use their Google photo or initials."
                checked={form.avatarUploadsEnabled}
                onChange={(next) => update({ avatarUploadsEnabled: next })}
              />
              {saveRow}
            </div>
          ) : null
        }
      </QueryState>
    </Panel>
  );
}

export function PushPanel() {
  const [confirm, confirmDialog] = useConfirm();
  const { query, form, update, saveRow } = useSettingsForm();
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("/");
  const [broadcastMessage, setBroadcastMessage] = useState("");
  const [broadcastStatus, setBroadcastStatus] = useState("");
  const [sending, setSending] = useState(false);
  const [subscribers, setSubscribers] = useState<Awaited<ReturnType<typeof fetchPushSubscribers>> | null>(
    null,
  );
  const [subscribersStatus, setSubscribersStatus] = useState("Load the list to see opted-in people.");
  const [subscribersLoading, setSubscribersLoading] = useState(false);
  const [resetting, setResetting] = useState(false);

  const sendBroadcast = async () => {
    setSending(true);
    setBroadcastStatus("Sending...");
    const result = await sendPushEvent({
      action: "broadcast",
      title: title.trim(),
      message: broadcastMessage.trim(),
      url: url.trim() || "/",
    });
    setSending(false);
    if (!result) setBroadcastStatus("Could not send the update. Check the server configuration.");
    else if (result.disabled) setBroadcastStatus("Push notifications are turned off globally.");
    else if (result.error) setBroadcastStatus(String(result.error));
    else {
      const sent = Number(result.sent ?? 0);
      setBroadcastStatus(`Sent to ${sent} subscribed device${sent === 1 ? "" : "s"}.`);
    }
  };

  const refreshSubscribers = async () => {
    setSubscribersLoading(true);
    try {
      const result = await fetchPushSubscribers();
      setSubscribers(result);
      setSubscribersStatus(
        `${result.people.length} people on ${result.totalDevices} device${result.totalDevices === 1 ? "" : "s"}${
          result.stats
            ? ` · ${result.stats.linkedDevices} linked · ${result.stats.anonymousDevices} anonymous · ${result.stats.laundryWatchers} laundry watcher${result.stats.laundryWatchers === 1 ? "" : "s"}`
            : ""
        }.`,
      );
    } catch (error) {
      setSubscribersStatus(error instanceof Error ? error.message : "Could not load push subscriptions.");
    } finally {
      setSubscribersLoading(false);
    }
  };

  const resetSubscribers = async () => {
    if (!(await confirm("Remove every saved push subscription? All devices will need to opt in again.")))
      return;
    setResetting(true);
    setSubscribersStatus("Removing subscriptions…");
    try {
      const removed = await resetPushSubscriptions();
      setSubscribersStatus(`Removed ${removed} push subscription${removed === 1 ? "" : "s"}.`);
      await refreshSubscribers();
    } catch (error) {
      setSubscribersStatus(error instanceof Error ? error.message : "Could not reset push subscriptions.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <Panel
      kicker="Website"
      title="Push notifications"
      blurb="Web push switch, broadcast, and opted-in devices. Each person must opt in on their device."
    >
      <QueryState query={query} loadingLabel="Loading settings...">
        {() =>
          form ? (
            <div className="grid gap-5">
              <SettingsToggle
                title="Enable push notifications for everyone"
                detail="Turning this off stops new notifications across all devices. Existing subscriptions remain saved."
                checked={form.pushNotificationsEnabled}
                onChange={(next) => update({ pushNotificationsEnabled: next })}
              />
              {saveRow}

              <div className="grid gap-3 compact:grid-cols-2">
                <Field label="Send an update to subscribed devices">
                  <Input
                    value={title}
                    maxLength={ADMIN_LIMITS.fieldMax.name}
                    placeholder="Update from TheDayBoard"
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </Field>
                <Field label="Open this page">
                  <Input
                    value={url}
                    maxLength={ADMIN_LIMITS.fieldMax.link}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                </Field>
                <Field label="Notification message" className="compact:col-span-2">
                  <Input
                    value={broadcastMessage}
                    maxLength={ADMIN_LIMITS.fieldMax.notice}
                    placeholder="Write a short update"
                    onChange={(event) => setBroadcastMessage(event.target.value)}
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={sending}
                  aria-busy={sending || undefined}
                  className="w-full compact:w-auto"
                  onClick={() => void sendBroadcast()}
                >
                  Send push update
                </Button>
                <StatusMessage text={broadcastStatus} />
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={subscribersLoading}
                  aria-busy={subscribersLoading || undefined}
                  className="w-full compact:w-auto"
                  onClick={() => void refreshSubscribers()}
                >
                  Refresh opted-in people
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={resetting}
                  aria-busy={resetting || undefined}
                  className="w-full compact:w-auto"
                  onClick={() => void resetSubscribers()}
                >
                  Reset all push subscriptions
                </Button>
              </div>
              <div>
                <div className="mb-2 flex items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-extrabold text-cobalt-text">Opted-in devices</h4>
                    <p className="text-sm text-cobalt-muted" role="status">
                      {subscribersStatus}
                    </p>
                  </div>
                  <Badge>{subscribers ? subscribers.people.length : "—"}</Badge>
                </div>
                {subscribers === null ? (
                  <p className="text-sm text-cobalt-muted">Select refresh to load the list.</p>
                ) : subscribers.people.length === 0 ? (
                  <p className="text-sm text-cobalt-muted">No active push subscriptions.</p>
                ) : (
                  <div className="grid gap-2">
                    {keyed(subscribers.people, (person) => person.email || person.name).map(
                      ({ key, row: person }) => (
                        <div
                          key={key}
                          className={cn(
                            "flex items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2.5 shadow-depth-inner",
                            !person.userId && "opacity-75",
                          )}
                        >
                          <Avatar
                            avatarUrl=""
                            displayName={person.name}
                            username={person.username}
                            email={person.email}
                          />
                          <div className="min-w-0 flex-1">
                            <strong className="block truncate text-sm font-extrabold text-cobalt-text">
                              {person.name}
                            </strong>
                            {person.username ? (
                              <small className="block truncate text-xs text-cobalt-muted">
                                @{person.username}
                              </small>
                            ) : null}
                            {person.email ? (
                              <small className="block truncate text-xs text-cobalt-muted">
                                {person.email}
                              </small>
                            ) : null}
                          </div>
                          <div className="shrink-0 text-right">
                            <strong className="block text-sm font-extrabold text-cobalt-text">
                              {person.devices}
                            </strong>
                            <small className="text-xs text-cobalt-muted">
                              {person.devices === 1 ? "device" : "devices"}
                            </small>
                          </div>
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : null
        }
      </QueryState>
      {confirmDialog}
    </Panel>
  );
}

// --- System health -------------------------------------------------------

export function HealthPanel() {
  const retention = useAdminQuery(["retention"], fetchRetention);
  const [enabledDraft, setEnabledDraft] = useState<boolean | null>(null);
  const [daysDraft, setDaysDraft] = useState<string | null>(null);
  const [retentionStatus, setRetentionStatus] = useState("");
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [health, setHealth] = useState<Awaited<ReturnType<typeof runHealthChecks>> | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);
  const [cacheMessage, setCacheMessage] = useState("");
  const [errors, setErrors] = useState<ClientErrorsPage | null>(null);
  const [errorsLoading, setErrorsLoading] = useState(false);

  const loadErrors = async (reset: boolean) => {
    setErrorsLoading(true);
    try {
      const offset = reset ? 0 : (errors?.rows.length ?? 0);
      const page = await fetchClientErrors(offset);
      setErrors((previous) =>
        reset || !previous ? page : { ...page, rows: [...previous.rows, ...page.rows] },
      );
    } catch {
      if (reset) setErrors({ today: 0, week: 0, total: 0, rows: [] });
    } finally {
      setErrorsLoading(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional first-load / debounced-search effect
  useEffect(() => {
    void loadErrors(true);
    // Recent errors load with the section (legacy health loader).
  }, []);

  const saveRetentionSettings = async () => {
    const days = Number(daysDraft ?? retention.data?.days ?? RETENTION.defaultDays);
    if (!Number.isInteger(days) || days < RETENTION.minDays || days > RETENTION.maxDays) {
      setRetentionStatus("Enter a whole number of days within the allowed range.");
      return;
    }
    setRetentionBusy(true);
    try {
      await saveRetention(enabledDraft ?? retention.data?.enabled ?? true, days);
      setRetentionStatus("Retention settings saved.");
      setEnabledDraft(null);
      setDaysDraft(null);
      await retention.refetch();
    } catch (error) {
      setRetentionStatus(
        `Setting could not be saved: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    } finally {
      setRetentionBusy(false);
    }
  };

  const runCleanup = async () => {
    setRetentionBusy(true);
    setRetentionStatus("Cleaning old operational detail…");
    try {
      const cleaned = await runRetentionCleanup();
      setRetentionStatus(`Rows cleaned last run: ${cleaned}.`);
      await retention.refetch();
    } catch (error) {
      setRetentionStatus(
        `Cleanup could not run: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    } finally {
      setRetentionBusy(false);
    }
  };

  const runChecks = async () => {
    setHealthBusy(true);
    try {
      setHealth(await runHealthChecks());
    } finally {
      setHealthBusy(false);
    }
  };

  const triggerLabel = (trigger: string) =>
    trigger === "manual" ? "Manual" : trigger === "skipped" ? "Skipped (automatic cleanup off)" : "Scheduled";

  let body: ReactNode = null;
  if (retention.data) {
    const data = retention.data;
    body = (
      <div className="grid gap-4">
        <div className="grid gap-3 wide:grid-cols-2">
          <SettingsToggle
            title="Automatic monthly cleanup"
            detail="Runs on the 1st of every month. Manual cleanup below works even when automatic cleanup is off."
            checked={enabledDraft ?? data.enabled}
            onChange={setEnabledDraft}
          />
          <Field
            label="Keep operational detail for (days)"
            hint="Access/page-view logs, expired Jam data, stale presence/push rows older than this are removed. Aggregate lifetime totals stay forever."
          >
            <Input
              type="number"
              min={RETENTION.minDays}
              max={RETENTION.maxDays}
              step={1}
              value={daysDraft ?? String(data.days)}
              onChange={(event) => setDaysDraft(event.target.value)}
            />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={retentionBusy}
            className="w-full compact:w-auto"
            onClick={() => void saveRetentionSettings()}
          >
            Save retention settings
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={retentionBusy}
            aria-busy={retentionBusy || undefined}
            className="w-full compact:w-auto"
            onClick={() => void runCleanup()}
          >
            Run cleanup now
          </Button>
        </div>
        <StatusMessage text={retentionStatus} />
        <StatGrid
          cards={[
            [
              "Last cleanup",
              data.lastRun?.finished_at
                ? `${formatLocalDateTime(new Date(data.lastRun.finished_at))} · ${triggerLabel(data.lastRun.trigger)}`
                : "Never run yet",
            ],
            ["Rows cleaned last run", data.lastRun?.rows_cleaned ?? 0],
            ["Rows cleaned lifetime", data.totalRowsCleaned],
            ["Schedule", data.schedule],
            ["Retention period", `${data.days} days`],
          ]}
        />
        <div>
          <SubHeading>Cleaned last run</SubHeading>
          <StatGrid cards={statCardsFrom(data.lastRun?.details ?? {}, RETENTION.categories)} />
        </div>
        <div>
          <SubHeading>Lifetime totals (never deleted)</SubHeading>
          <StatGrid cards={statCardsFrom(data.lifetime, RETENTION.lifetimeStats)} />
        </div>
      </div>
    );
  }

  return (
    <Panel
      kicker="Website"
      title="System health"
      blurb="Database, RPC and storage diagnostics, plus local cache clearing."
      actions={<RefreshButton fetching={retention.isFetching} onRefresh={() => void retention.refetch()} />}
    >
      <div className="grid gap-6">
        <section>
          <p className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
            Retention
          </p>
          <h3 className="mt-1 text-lg font-extrabold tracking-tight text-cobalt-text">
            Retention cleanup & lifetime totals
          </h3>
          <p className="mb-4 text-sm text-cobalt-muted">
            Old operational detail is cleaned monthly. Lifetime totals are kept forever in aggregate counters,
            so Admin totals never drop when detail rows are removed. Accounts and profiles are never deleted
            by this cleanup.
          </p>
          <QueryState query={retention} loadingLabel="Loading retention stats...">
            {() => body}
          </QueryState>
        </section>

        <section>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={healthBusy}
              aria-busy={healthBusy || undefined}
              className="w-full compact:w-auto"
              onClick={() => void runChecks()}
            >
              Run health check
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="w-full compact:w-auto"
              onClick={() => {
                for (const key of ADMIN_STORAGE_KEYS.caches) {
                  try {
                    localStorage.removeItem(key);
                  } catch {
                    // Best-effort, as legacy.
                  }
                }
                setCacheMessage("Cleared local DayBoard browser caches.");
              }}
            >
              Clear local caches
            </Button>
          </div>
          {cacheMessage ? (
            <div className="mt-2">
              <StatusMessage text={cacheMessage} />
            </div>
          ) : null}
          {healthBusy && !health ? (
            <p className="mt-3 text-sm text-cobalt-muted">Checking database...</p>
          ) : null}
          {health ? (
            <div className="mt-3 grid gap-2 compact:grid-cols-2">
              {health.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-2.5 shadow-depth-inner"
                >
                  <span className="text-sm font-bold text-cobalt-text">{item.label}</span>
                  <Badge variant={item.ok ? "default" : "danger"}>{item.ok ? "OK" : "Missing"}</Badge>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <section>
          <p className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
            Monitoring
          </p>
          <h3 className="mt-1 text-lg font-extrabold tracking-tight text-cobalt-text">Recent errors</h3>
          <p className="mb-4 text-sm text-cobalt-muted">
            Uncaught errors reported by open pages. Message, page and time only — no user content is
            collected.
          </p>
          {errors === null ? (
            <p className="text-sm text-cobalt-muted">Loading recent errors...</p>
          ) : (
            <div className="grid gap-3">
              <StatGrid
                cards={[
                  ["Errors today", errors.today],
                  ["Errors (7 days)", errors.week],
                  ["Errors (all time)", errors.total],
                ]}
              />
              {errors.rows.length === 0 ? (
                <p className="text-sm text-cobalt-muted">No errors reported.</p>
              ) : (
                <div className="grid gap-2">
                  {keyed(errors.rows, (row) => `${row.created_at}-${row.message}`).map(({ key, row }) => (
                    <div
                      key={key}
                      className="flex items-start justify-between gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-2.5 shadow-depth-inner"
                    >
                      <span className="min-w-0 text-sm text-cobalt-text">
                        <span className="break-words">
                          {row.page_path} · {clientErrorLabel(row.message)}
                          {row.count > 1 ? ` · ×${row.count}` : ""}
                        </span>
                        <small className="block text-xs text-cobalt-muted">
                          {row.created_at ? `Last seen ${formatLocalDateTime(new Date(row.created_at))}` : ""}
                        </small>
                      </span>
                      <Badge variant="alert" className="shrink-0">
                        {clientErrorKindLabel(row.kind)}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
              {errors.rows.length < errors.total ? (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={errorsLoading}
                    aria-busy={errorsLoading || undefined}
                    className="w-full compact:w-auto"
                    onClick={() => void loadErrors(false)}
                  >
                    Load more errors
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </Panel>
  );
}
