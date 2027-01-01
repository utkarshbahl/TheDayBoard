"use client";

// Campus group: Laundry control, Mess menu & timings, Bus timings,
// Lost & Found review. Mess/Bus forms keep the legacy dirty guard:
// reopening reloads the saved form only when it has no unsaved edits,
// so a refresh can never clobber typing.
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import {
  ADMIN_TOGGLES,
  type BusSchedule,
  busScheduleToText,
  deleteLostFoundItem,
  fetchBusScheduleSetting,
  fetchLaundryAdmin,
  fetchLostFoundAdminItems,
  fetchMessMenuSetting,
  type MessMenu,
  parseBusScheduleText,
  reviewLostFoundItem,
  saveBusScheduleSetting,
  saveLaundryToken,
  saveMessMenuSetting,
} from "@/lib/data/admin";
import { CAMPUS_STOP, CITY_STOPS } from "@/lib/data/bus";
import { formatLocalDateTime } from "@/lib/data/date-format";
import { DEFAULT_BUS_SCHEDULE, DEFAULT_MESS_MENU, MESS_DAYS } from "@/lib/data/defaults";
import { cn } from "@/lib/utils";
import {
  Collapsible,
  Field,
  Panel,
  QueryState,
  RefreshButton,
  StatusMessage,
  ToggleCard,
  ToggleGrid,
  textareaClassName,
  useAdminQuery,
} from "./ui";

export function LaundryPanel() {
  const laundry = useAdminQuery(["laundry"], fetchLaundryAdmin);
  const [tokenInput, setTokenInput] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const shownToken =
    tokenInput ??
    (laundry.data?.readyToken === null || laundry.data === undefined ? "" : String(laundry.data.readyToken));

  const save = async () => {
    const nextToken = Number(shownToken);
    if (!Number.isInteger(nextToken) || nextToken < 0) {
      setMessage("Enter a valid non-negative integer token.");
      return;
    }
    setSaving(true);
    setMessage("Saving...");
    try {
      await saveLaundryToken(nextToken);
      setMessage("Laundry token saved.");
      setTokenInput(null);
      await laundry.refetch();
    } catch (error) {
      setMessage(`Could not update token: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setSaving(false);
    }
  };

  const adjust = (delta: number) => {
    setTokenInput(String(Math.max(0, (Number(shownToken) || 0) + delta)));
  };

  return (
    <Panel
      kicker="Live service counter"
      title="Laundry control"
      blurb="Inspect and update the live laundry ready token, and compare with the public board."
      actions={<RefreshButton fetching={laundry.isFetching} onRefresh={() => void laundry.refetch()} />}
    >
      <div className="grid gap-5">
        <ToggleGrid defs={[ADMIN_TOGGLES.laundryShare, ADMIN_TOGGLES.laundryNotify]} />
        <QueryState query={laundry} loadingLabel="Loading laundry token...">
          {(data) => (
            <div className="grid gap-4 medium:grid-cols-2">
              <div className="rounded-[var(--radius)] border border-border bg-cobalt-inner px-5 py-4 shadow-depth-inner">
                <span className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
                  Ready token
                </span>
                <strong className="mt-1 block text-4xl font-extrabold tracking-tight text-cobalt-text">
                  {data.readyToken === null ? "—" : String(data.readyToken).padStart(3, "0")}
                </strong>
                <small className="block text-xs text-cobalt-muted">
                  {data.updatedAt ? `Updated ${formatLocalDateTime(new Date(data.updatedAt))}` : "Loading..."}
                </small>
                <small className="mt-1 block text-xs text-cobalt-muted">{data.publicBoard}</small>
              </div>
              <form
                className="grid content-start gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save();
                }}
              >
                <div>
                  <span className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
                    Quick adjust
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[-5, -1, 1, 5].map((delta) => (
                      <Button
                        key={delta}
                        type="button"
                        variant="secondary"
                        size="compact"
                        onClick={() => adjust(delta)}
                      >
                        {delta > 0 ? `+${delta}` : delta}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      onClick={() => setTokenInput("0")}
                    >
                      Reset 0
                    </Button>
                  </div>
                </div>
                <Field label="Ready token number">
                  <Input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={shownToken}
                    onChange={(event) => setTokenInput(event.target.value)}
                  />
                </Field>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="submit"
                    disabled={saving}
                    aria-busy={saving || undefined}
                    className="w-full compact:w-auto"
                  >
                    Update laundry board
                  </Button>
                  <StatusMessage text={message} />
                </div>
              </form>
            </div>
          )}
        </QueryState>
      </div>
    </Panel>
  );
}

const FORM_KEPT = "You have unsaved edits here, so the saved version was not reloaded over them.";
const FORM_REFRESHED = "Saved version reloaded.";

export function MessPanel() {
  const [menu, setMenu] = useState<MessMenu | null>(null);
  const [filter, setFilter] = useState("all");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const cleanSnapshotRef = useRef<string | null>(null);
  const loadedRef = useRef(false);

  const load = async () => {
    if (loadedRef.current && menu && cleanSnapshotRef.current !== JSON.stringify(menu)) {
      setMessage(FORM_KEPT);
      return;
    }
    setMessage("Loading current mess menu...");
    try {
      const saved = await fetchMessMenuSetting();
      const next = saved ?? structuredClone(DEFAULT_MESS_MENU);
      setMenu(next);
      cleanSnapshotRef.current = JSON.stringify(next);
      const reloading = loadedRef.current;
      loadedRef.current = true;
      setMessage(
        reloading && saved
          ? FORM_REFRESHED
          : saved
            ? "Saved menu loaded."
            : "Current menu loaded. Save your changes to publish them.",
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Mess settings could not be loaded.");
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: load on first open; Refresh re-runs with the dirty guard
  useEffect(() => {
    void load();
  }, []);

  const update = (next: MessMenu) => setMenu(next);

  const save = async () => {
    if (!menu) return;
    const trimmed: MessMenu = {
      meals: menu.meals.map((meal) => ({
        name: meal.name,
        shared: meal.shared.trim(),
        dailyItems: meal.dailyItems.map((item) => item.trim()),
      })),
      timings: menu.timings,
    };
    setSaving(true);
    setMessage("Saving mess menu...");
    try {
      await saveMessMenuSetting(trimmed);
      setMenu(trimmed);
      cleanSnapshotRef.current = JSON.stringify(trimmed);
      setMessage("Mess menu and times saved.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? `Mess menu could not be saved: ${error.message}`
          : "Mess menu could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel
      kicker="Mess management"
      title="Mess menu & timings"
      blurb="Update meal times, shared items, and the 7-day menu. Filter by meal below or reset to the built-in default menu."
      actions={<RefreshButton onRefresh={() => void load()} />}
    >
      <div className="grid gap-5">
        <ToggleCard def={ADMIN_TOGGLES.messShare} />
        {menu ? (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter mess meals">
              {["all", ...menu.meals.map((meal) => meal.name)].map((name) => (
                <Button
                  key={name}
                  type="button"
                  size="compact"
                  variant={filter === name ? "primary" : "secondary"}
                  role="tab"
                  aria-selected={filter === name}
                  onClick={() => setFilter(name)}
                >
                  {name === "all" ? "All meals" : name}
                </Button>
              ))}
            </div>
            {menu.meals.map((meal, mealIndex) =>
              filter === "all" || filter === meal.name ? (
                <Collapsible
                  key={meal.name}
                  summary={`${meal.name} editor`}
                  defaultOpen={filter === meal.name}
                >
                  <div>
                    <h4 className="mb-2 text-sm font-extrabold text-cobalt-text">Meal times</h4>
                    <div className="grid gap-3 compact:grid-cols-2 wide:grid-cols-4">
                      {(["weekday", "weekend"] as const).flatMap((period) =>
                        (["start", "end"] as const).map((boundary) => {
                          const timing = menu.timings[period][mealIndex];
                          return (
                            <Field
                              key={`${period}-${boundary}`}
                              label={`${period === "weekday" ? "Weekday" : "Weekend"} ${boundary}`}
                            >
                              <Input
                                type="time"
                                required
                                value={timing[boundary]}
                                onChange={(event) => {
                                  const next = structuredClone(menu);
                                  next.timings[period][mealIndex][boundary] = event.target.value;
                                  update(next);
                                }}
                              />
                            </Field>
                          );
                        }),
                      )}
                    </div>
                  </div>
                  <Field label="Shared / daily staple items">
                    <textarea
                      className={textareaClassName}
                      rows={2}
                      value={meal.shared}
                      onChange={(event) => {
                        const next = structuredClone(menu);
                        next.meals[mealIndex].shared = event.target.value;
                        update(next);
                      }}
                    />
                  </Field>
                  <div>
                    <h4 className="mb-2 text-sm font-extrabold text-cobalt-text">Daily menu</h4>
                    <div className="grid gap-3 compact:grid-cols-2">
                      {meal.dailyItems.map((item, dayIndex) => (
                        <Field key={MESS_DAYS[dayIndex]} label={`${MESS_DAYS[dayIndex]} menu items`}>
                          <textarea
                            className={textareaClassName}
                            rows={2}
                            value={item}
                            onChange={(event) => {
                              const next = structuredClone(menu);
                              next.meals[mealIndex].dailyItems[dayIndex] = event.target.value;
                              update(next);
                            }}
                          />
                        </Field>
                      ))}
                    </div>
                  </div>
                </Collapsible>
              ) : null,
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="submit"
                disabled={saving}
                aria-busy={saving || undefined}
                className="w-full compact:w-auto"
              >
                Save mess menu and times
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="w-full compact:w-auto"
                onClick={() => {
                  setMenu(structuredClone(DEFAULT_MESS_MENU));
                  setMessage("Loaded built-in menu defaults. Click Save to publish.");
                }}
              >
                Load built-in default menu
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-sm text-cobalt-muted">Choose Mess to load the current menu.</p>
        )}
        <StatusMessage text={message} />
      </div>
    </Panel>
  );
}

export function BusPanel() {
  const [weekdayText, setWeekdayText] = useState<string | null>(null);
  const [weekendText, setWeekendText] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const cleanSnapshotRef = useRef<string | null>(null);
  const loadedRef = useRef(false);

  const snapshot = () => `${weekdayText ?? ""}${weekendText ?? ""}`;

  const load = async () => {
    if (loadedRef.current && cleanSnapshotRef.current !== snapshot()) {
      setMessage(FORM_KEPT);
      return;
    }
    setMessage("Loading current bus schedule...");
    try {
      const saved = await fetchBusScheduleSetting();
      const schedule = saved ?? structuredClone(DEFAULT_BUS_SCHEDULE);
      const weekday = busScheduleToText(schedule.weekday);
      const weekend = busScheduleToText(schedule.weekend);
      setWeekdayText(weekday);
      setWeekendText(weekend);
      cleanSnapshotRef.current = `${weekday}${weekend}`;
      const reloading = loadedRef.current;
      loadedRef.current = true;
      setMessage(
        reloading && saved
          ? FORM_REFRESHED
          : saved
            ? "Saved schedule loaded."
            : "Built-in schedule loaded. Save your changes to publish them.",
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Bus settings could not be loaded.");
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional first-load / debounced-search effect
  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    let schedule: BusSchedule;
    try {
      schedule = {
        weekday: parseBusScheduleText(weekdayText ?? "", [1, 2, 3, 4, 5]),
        weekend: parseBusScheduleText(weekendText ?? "", [0, 6]),
      };
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Check the schedule format and try again.");
      return;
    }
    setSaving(true);
    setMessage("Saving bus timings...");
    try {
      await saveBusScheduleSetting(schedule);
      cleanSnapshotRef.current = snapshot();
      setMessage("Bus timings saved.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? `Bus timings could not be saved: ${error.message}.`
          : "Bus timings could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel
      kicker="Bus management"
      title="Bus timings"
      blurb={`One departure per line: 06:00 ${CAMPUS_STOP} > ${CITY_STOPS[0]}. Weekday lines run Monday to Friday and weekend lines Saturday to Sunday unless you add days, e.g. 07:00 ${CAMPUS_STOP} > ${CITY_STOPS[1]} (Mon).`}
      actions={<RefreshButton onRefresh={() => void load()} />}
    >
      <div className="grid gap-5">
        <ToggleGrid defs={[ADMIN_TOGGLES.busShare, ADMIN_TOGGLES.busLeaveBy]} />
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Collapsible summary="Bus departures editor" defaultOpen>
            <div className="grid gap-4 wide:grid-cols-2">
              <Field label="Weekday departures" hint="Mon–Fri">
                <textarea
                  className={cn(textareaClassName, "font-mono")}
                  rows={18}
                  spellCheck={false}
                  placeholder={`06:00 ${CAMPUS_STOP} > ${CITY_STOPS[0]}`}
                  value={weekdayText ?? ""}
                  onChange={(event) => setWeekdayText(event.target.value)}
                />
              </Field>
              <Field label="Weekend departures" hint="Sat–Sun">
                <textarea
                  className={cn(textareaClassName, "font-mono")}
                  rows={18}
                  spellCheck={false}
                  placeholder={`07:00 ${CAMPUS_STOP} > ${CITY_STOPS[1]}`}
                  value={weekendText ?? ""}
                  onChange={(event) => setWeekendText(event.target.value)}
                />
              </Field>
            </div>
          </Collapsible>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              disabled={saving}
              aria-busy={saving || undefined}
              className="w-full compact:w-auto"
            >
              Save bus timings
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="w-full compact:w-auto"
              onClick={() => {
                setWeekdayText(busScheduleToText(DEFAULT_BUS_SCHEDULE.weekday));
                setWeekendText(busScheduleToText(DEFAULT_BUS_SCHEDULE.weekend));
                setMessage("Loaded built-in schedule defaults. Click Save to publish.");
              }}
            >
              Load built-in default schedule
            </Button>
          </div>
        </form>
        <StatusMessage text={message} />
      </div>
    </Panel>
  );
}

export function LostFoundPanel() {
  const [confirm, confirmDialog] = useConfirm();
  const items = useAdminQuery(["lost-found"], fetchLostFoundAdminItems);
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const act = async (id: string, action: "approved" | "rejected" | "delete") => {
    if (
      action === "delete" &&
      !(await confirm(
        "Delete this Lost & Found post permanently? Use this once the item has been found and returned.",
      ))
    ) {
      return;
    }
    setBusyId(id);
    setMessage("");
    try {
      if (action === "delete") {
        await deleteLostFoundItem(id);
        setMessage("Post deleted.");
      } else {
        await reviewLostFoundItem(id, action);
        setMessage(`Post ${action}.`);
      }
      await items.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update the post.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Panel
      kicker="Campus community"
      title="Lost & Found review"
      blurb="Approve posts to publish them, reject posts that should not appear, or delete a post once the item is found and returned."
      actions={<RefreshButton fetching={items.isFetching} onRefresh={() => void items.refetch()} />}
    >
      <div className="grid gap-5">
        <ToggleGrid
          defs={[
            ADMIN_TOGGLES.lostFoundSubmissions,
            ADMIN_TOGGLES.lostFoundShare,
            ADMIN_TOGGLES.lostFoundWatch,
          ]}
        />
        {message ? <StatusMessage text={message} /> : null}
        <QueryState query={items} loadingLabel="Loading posts…">
          {(data) =>
            data.length === 0 ? (
              <p className="text-sm text-cobalt-muted">No submissions yet.</p>
            ) : (
              <div className="grid gap-2">
                {data.map((item) => (
                  <article
                    key={item.id}
                    className="flex flex-wrap gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner"
                  >
                    {item.photo_url ? (
                      // Listing photos are user/storage supplied.
                      // biome-ignore lint/performance/noImgElement: user/storage listing photo
                      <img
                        src={item.photo_url}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="size-16 shrink-0 rounded-2xl border border-border object-cover"
                      />
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="secondary">{item.item_type.toUpperCase()}</Badge>
                        <Badge
                          variant={
                            item.status === "approved"
                              ? "default"
                              : item.status === "rejected"
                                ? "danger"
                                : "alert"
                          }
                        >
                          {item.status.toUpperCase()}
                        </Badge>
                        <time className="text-xs text-cobalt-muted">
                          {item.created_at ? formatLocalDateTime(new Date(item.created_at)) : ""}
                        </time>
                      </div>
                      <h3 className="mt-1 text-sm font-extrabold text-cobalt-text">{item.title}</h3>
                      <p className="text-sm text-cobalt-muted">{item.description}</p>
                      <p className="text-sm text-cobalt-muted">
                        <strong className="text-cobalt-text">Contact:</strong> {item.contact}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-start gap-2">
                      {item.status === "pending" ? (
                        <>
                          <Button
                            type="button"
                            size="compact"
                            className="h-10 px-3.5 text-xs"
                            disabled={busyId === item.id}
                            onClick={() => void act(item.id, "approved")}
                          >
                            Approve
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            size="compact"
                            className="h-10 px-3.5 text-xs"
                            disabled={busyId === item.id}
                            onClick={() => void act(item.id, "rejected")}
                          >
                            Reject
                          </Button>
                        </>
                      ) : null}
                      <Button
                        type="button"
                        variant="danger"
                        size="compact"
                        className="h-10 px-3.5 text-xs"
                        disabled={busyId === item.id}
                        onClick={() => void act(item.id, "delete")}
                      >
                        {item.status === "approved" ? "Delete (found & returned)" : "Delete"}
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )
          }
        </QueryState>
      </div>
      {confirmDialog}
    </Panel>
  );
}
