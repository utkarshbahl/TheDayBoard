"use client";

// People group: Users (list/search/filters/export + Manage modal),
// Roles (assign by Gmail), Access Logs (paged, searchable, export).
// Rows stay visible while refreshing; lists are never capped —
// access logs page with Load more against the total.
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { type DataColumn, dataColumnHelper, useDataTable } from "@/components/ui/data-table";
import { Input } from "@/components/ui/input";
import { VirtualList } from "@/components/ui/virtual-list";
import { UI_CONSTANTS } from "@/lib/config/site";
import {
  type AccessLogEntry,
  ADMIN_LIMITS,
  type AdminRole,
  type AdminUser,
  type AdminUserSort,
  adminIdentityName,
  type ContentReport,
  type ContentReportSort,
  type ContentReportStatus,
  downloadCsv,
  effectiveRole,
  fetchAccessLogsPage,
  fetchAdminUsers,
  fetchContentReports,
  filterContentReports,
  setContentReportsStatus,
  setUserRole,
  sortAdminUsers,
  sortContentReports,
  updateUserProfile,
} from "@/lib/data/admin";
import { formatEnInDayMonthTime, formatLocalDate } from "@/lib/data/date-format";
import { cn } from "@/lib/utils";
import {
  Avatar,
  IdentityHeadline,
  keyed,
  Panel,
  QueryState,
  RefreshButton,
  SearchInput,
  StatGrid,
  StatusMessage,
  selectClassName,
  useAdminQuery,
} from "./ui";
import { UserModal } from "./user-modal";

type UserFilter = "all" | "with-handle" | "missing-handle" | "disabled";
const USER_FILTERS: { id: UserFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "with-handle", label: "With @username" },
  { id: "missing-handle", label: "No @username" },
  { id: "disabled", label: "Disabled" },
];

export function UsersPanel({ currentAdminId }: { currentAdminId: string | null }) {
  const users = useAdminQuery(["users"], fetchAdminUsers);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<UserFilter>("all");
  const [sort, setSort] = useState<AdminUserSort>("name");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMessage, setBulkMessage] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [undoBulk, setUndoBulk] = useState<{ user: AdminUser; wasActive: boolean }[] | null>(null);
  const [editing, setEditing] = useState<AdminUser | null>(null);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return sortAdminUsers(
      (users.data ?? []).filter((user) => {
        const matches =
          `${user.display_name} ${user.username ? `@${user.username}` : ""} ${user.email} ${user.branch} ${user.batch_year ?? ""}`
            .toLowerCase()
            .includes(needle);
        if (!matches) return false;
        if (filter === "with-handle") return Boolean(user.username);
        if (filter === "missing-handle") return !user.username;
        if (filter === "disabled") return !user.is_active;
        return true;
      }),
      sort,
    );
  }, [users.data, search, filter, sort]);

  // Central headless table model (same as Coding/Academics); the
  // virtualised row rendering below stays this panel's markup.
  const userColumns = useMemo<DataColumn<AdminUser>[]>(() => {
    const helper = dataColumnHelper<AdminUser>();
    return helper.columns([
      helper.accessor((user) => adminIdentityName(user), { id: "name", header: "Display Name" }),
      helper.accessor((user) => user.username, { id: "username", header: "Username" }),
      helper.accessor((user) => user.email, { id: "email", header: "Email" }),
      helper.accessor((user) => user.is_active, { id: "status", header: "Status" }),
      helper.accessor((user) => user.created_at, { id: "signedUp", header: "Signed Up" }),
    ]);
  }, []);
  const userTable = useDataTable({ data: filtered, columns: userColumns });
  const tableRows = userTable.getRowModel().rows.map((row) => row.original);
  const selectedUsers = (users.data ?? []).filter((user) => selected.has(user.id));

  const toggleSelected = (id: string, checked: boolean) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const exportUsers = (rows: AdminUser[], filename: string) => {
    if (!rows.length) return;
    downloadCsv(
      filename,
      ["Display Name", "Username", "Email", "Has Photo", "Status", "Signed Up"],
      rows.map((user) => [
        adminIdentityName(user),
        user.username ? `@${user.username}` : "",
        user.email,
        user.avatar_url ? "Yes" : "No",
        user.is_active ? "Active" : "Disabled",
        user.created_at ? new Date(user.created_at).toISOString() : "",
      ]),
    );
  };

  // Bulk enable/disable with undo. The signed-in admin is never
  // bulk-disabled (lockout guard); failures are reported per count,
  // never as a blanket success.
  const bulkSetActive = async (isActive: boolean, targets: AdminUser[]) => {
    const safe = targets.filter((user) => isActive || user.id !== currentAdminId);
    if (!safe.length) {
      setBulkMessage("Nothing to change — you cannot bulk-disable your own account.");
      return;
    }
    setBulkBusy(true);
    const changed: { user: AdminUser; wasActive: boolean }[] = [];
    let failed = 0;
    for (const user of safe) {
      if (user.is_active === isActive) continue;
      try {
        await updateUserProfile({
          userId: user.id,
          displayName: user.display_name || null,
          username: user.username || null,
          isActive,
        });
        changed.push({ user, wasActive: user.is_active });
      } catch {
        failed++;
      }
    }
    setBulkBusy(false);
    setUndoBulk(changed.length ? changed : null);
    setBulkMessage(
      `${isActive ? "Enabled" : "Disabled"} ${changed.length} account${changed.length === 1 ? "" : "s"}` +
        (failed ? `; ${failed} could not be updated.` : "."),
    );
    await users.refetch();
  };

  const undoBulkChange = async () => {
    if (!undoBulk) return;
    setBulkBusy(true);
    let failed = 0;
    for (const { user, wasActive } of undoBulk) {
      try {
        await updateUserProfile({
          userId: user.id,
          displayName: user.display_name || null,
          username: user.username || null,
          isActive: wasActive,
        });
      } catch {
        failed++;
      }
    }
    setBulkBusy(false);
    setUndoBulk(null);
    setBulkMessage(failed ? `Undo finished; ${failed} could not be restored.` : "Undone.");
    await users.refetch();
  };

  return (
    <Panel
      kicker="People"
      title="Users"
      blurb="Registered accounts, @usernames, photos and account status."
      actions={
        <>
          <RefreshButton fetching={users.isFetching} onRefresh={() => void users.refetch()} />
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={!users.data?.length}
            onClick={() => exportUsers(users.data ?? [], "thedayboard-users.csv")}
          >
            Export CSV
          </Button>
        </>
      }
    >
      <QueryState query={users} loadingLabel="Loading users...">
        {(data) => (
          <div className="grid gap-4">
            <StatGrid
              cards={[
                ["Total users", data.length],
                ["With @username", data.filter((u) => u.username).length],
                ["Custom photo", data.filter((u) => u.avatar_url).length],
                ["Disabled", data.filter((u) => !u.is_active).length],
              ]}
            />
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter users">
              {USER_FILTERS.map((tab) => (
                <Button
                  key={tab.id}
                  type="button"
                  size="compact"
                  variant={filter === tab.id ? "primary" : "secondary"}
                  role="tab"
                  aria-selected={filter === tab.id}
                  onClick={() => setFilter(tab.id)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Search by display name, @username, or email"
                  label="Search users"
                />
              </div>
              <select
                className={selectClassName}
                value={sort}
                onChange={(event) => setSort(event.target.value as AdminUserSort)}
                aria-label="Sort users"
              >
                <option value="name">Sort: name</option>
                <option value="username">Sort: @username</option>
                <option value="newest">Sort: newest first</option>
                <option value="oldest">Sort: oldest first</option>
              </select>
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={() =>
                  setSelected(
                    selected.size === filtered.length && filtered.length
                      ? new Set()
                      : new Set(filtered.map((user) => user.id)),
                  )
                }
              >
                {selected.size === filtered.length && filtered.length
                  ? "Clear selection"
                  : "Select all shown"}
              </Button>
            </div>
            {selectedUsers.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold">{selectedUsers.length} selected</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="compact"
                  onClick={() => exportUsers(selectedUsers, "thedayboard-users-selected.csv")}
                >
                  Export selected CSV
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="compact"
                  disabled={bulkBusy}
                  onClick={() => void bulkSetActive(true, selectedUsers)}
                >
                  Enable selected
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="compact"
                  disabled={bulkBusy}
                  onClick={() => void bulkSetActive(false, selectedUsers)}
                >
                  Disable selected
                </Button>
              </div>
            ) : null}
            {bulkMessage ? (
              <div className="flex flex-wrap items-center gap-2">
                <StatusMessage text={bulkMessage} />
                {undoBulk ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    disabled={bulkBusy}
                    onClick={() => void undoBulkChange()}
                  >
                    Undo
                  </Button>
                ) : null}
              </div>
            ) : null}
            {filtered.length === 0 ? (
              <p className="text-sm text-cobalt-muted">No matching users.</p>
            ) : (
              <VirtualList
                items={tableRows}
                estimateSize={76}
                getKey={(user) => user.id}
                ariaLabel="Users"
                className="max-h-[min(70dvh,45rem)]"
                renderItem={(user) => {
                  const role = effectiveRole(user, currentAdminId);
                  return (
                    <div className="pb-2">
                      <div className="flex items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2.5 shadow-depth-inner">
                        <Checkbox
                          checked={selected.has(user.id)}
                          onCheckedChange={(checked) => toggleSelected(user.id, checked === true)}
                          aria-label={`Select ${adminIdentityName(user)}`}
                        />
                        <Avatar
                          avatarUrl={user.avatar_url}
                          displayName={user.display_name}
                          username={user.username}
                          email={user.email}
                        />
                        <div className="min-w-0 flex-1">
                          <IdentityHeadline
                            displayName={user.display_name}
                            username={user.username}
                            branch={user.branch}
                            batchYear={user.batch_year}
                          >
                            {role !== "user" ? <Badge>{role === "admin" ? "ADMIN" : "STAFF"}</Badge> : null}
                            <Badge variant={user.is_active ? "secondary" : "danger"}>
                              {user.is_active ? "Active" : "Disabled"}
                            </Badge>
                          </IdentityHeadline>
                          <small className="block truncate text-xs text-cobalt-muted">
                            {user.email || "No email"}
                          </small>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <time className="hidden text-xs text-cobalt-muted compact:block">
                            {user.created_at ? formatLocalDate(new Date(user.created_at)) : ""}
                          </time>
                          {/* Compact row action: small pill, right side. */}
                          <Button
                            type="button"
                            variant="secondary"
                            size="compact"
                            className="h-10 px-3.5 text-xs"
                            onClick={() => setEditing(user)}
                          >
                            Manage
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                }}
              />
            )}
          </div>
        )}
      </QueryState>
      <UserModal
        user={editing}
        currentAdminId={currentAdminId}
        onClose={() => setEditing(null)}
        onChanged={() => void users.refetch()}
      />
    </Panel>
  );
}

export function RolesPanel() {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AdminRole>("admin");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const apply = async () => {
    const target = email.trim();
    if (!target) return;
    setSaving(true);
    setMessage("Updating role...");
    try {
      await setUserRole(target, role);
      setEmail("");
      setMessage(`Updated ${target} to ${role}. They will have this role on their next refresh/sign-in.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update role.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel
      kicker="People"
      title="Roles"
      blurb="Promote or demote registered accounts. Changes apply on their next sign-in or token refresh."
    >
      <form
        className="grid gap-3 compact:grid-cols-[var(--grid-admin-main)]"
        onSubmit={(event) => {
          event.preventDefault();
          void apply();
        }}
      >
        <Input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="student@gmail.com"
          required
          aria-label="User email address"
        />
        <select
          className={selectClassName}
          value={role}
          onChange={(event) => setRole(event.target.value as AdminRole)}
          aria-label="Role to assign"
        >
          <option value="admin">Admin</option>
          <option value="laundry_staff">Laundry Staff</option>
          <option value="user">Standard User</option>
        </select>
        <Button
          type="submit"
          disabled={saving}
          aria-busy={saving || undefined}
          className="w-full compact:w-auto"
        >
          Apply role
        </Button>
      </form>
      <div className="mt-3">
        <StatusMessage text={message} />
      </div>
    </Panel>
  );
}

export function AccessLogsPanel() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<AccessLogEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [logSort, setLogSort] = useState<"newest" | "oldest">("newest");
  const requestRef = useRef(0);

  const load = async (append: boolean, searchQuery: string) => {
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const offset = append ? (rows?.length ?? 0) : 0;
      const page = await fetchAccessLogsPage(offset, ADMIN_LIMITS.accessLogPageSize, searchQuery);
      if (request !== requestRef.current) return;
      setRows((previous) => (append && previous ? [...previous, ...page.rows] : page.rows));
      setTotal(page.total);
      setError("");
    } catch (loadError) {
      if (request !== requestRef.current) return;
      // Refresh in place: keep the rows already on screen.
      if (!append && rows === null) setRows([]);
      setError(loadError instanceof Error ? loadError.message : "Access logs could not be loaded.");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional first-load / debounced-search effect
  useEffect(() => {
    void load(false, "");
    // First load only; search/refresh drive later loads.
  }, []);

  const searchMountedRef = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: debounced search effect; load identity is stable via refs
  useEffect(() => {
    if (!searchMountedRef.current) {
      searchMountedRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      setQuery(search.trim());
      void load(false, search.trim());
    }, UI_CONSTANTS.searchDebounceMs);
    return () => clearTimeout(timer);
  }, [search]);

  const exportAll = async () => {
    setExporting(true);
    try {
      const all: AccessLogEntry[] = [];
      let expected = Number.POSITIVE_INFINITY;
      while (all.length < expected) {
        const page = await fetchAccessLogsPage(all.length, ADMIN_LIMITS.accessLogExportBatchSize, query);
        if (!page.rows.length) break;
        expected = page.total;
        all.push(...page.rows);
      }
      if (!all.length) return;
      downloadCsv(
        "thedayboard-access-logs.csv",
        ["Timestamp", "Display Name", "Username", "Email", "Page Path", "Session ID"],
        all.map((entry) => [
          entry.created_at ? new Date(entry.created_at).toISOString() : "",
          entry.display_name,
          entry.username ? `@${entry.username}` : "",
          entry.email,
          entry.page_path,
          entry.session_id,
        ]),
      );
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Access logs could not be exported.");
    } finally {
      setExporting(false);
    }
  };

  // Server pages newest-first; sorting reorders the loaded rows
  // (labelled as such) without pretending the whole log re-sorted.
  const sortedRows = useMemo(() => {
    if (!rows) return rows;
    const ordered = [...rows].sort(
      (a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0),
    );
    return logSort === "newest" ? ordered : ordered.reverse();
  }, [rows, logSort]);

  return (
    <Panel
      kicker="Account activity & auto-sign-in"
      title="Access logs"
      blurb="Every time a signed-in user opens or fetches the website (including auto-signin sessions), the account, page, and timestamp are recorded here."
      actions={
        <>
          <RefreshButton fetching={loading} label="Refresh logs" onRefresh={() => void load(false, query)} />
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={exporting}
            aria-busy={exporting || undefined}
            onClick={() => void exportAll()}
          >
            {exporting ? "Preparing export..." : "Export CSV"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search all logs by name, @username, Gmail, or page path (e.g. /laundry)"
              label="Search all access logs"
            />
          </div>
          <select
            className={selectClassName}
            value={logSort}
            onChange={(event) => setLogSort(event.target.value as "newest" | "oldest")}
            aria-label="Sort loaded access logs"
          >
            <option value="newest">Loaded rows: newest first</option>
            <option value="oldest">Loaded rows: oldest first</option>
          </select>
        </div>
        <p className="min-h-[var(--dimension-icon-lg)] text-sm text-cobalt-muted" aria-live="polite">
          {total
            ? `Showing ${(rows?.length ?? 0).toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} access logs${query ? " matching your search" : ""}.`
            : ""}
        </p>
        {error ? <StatusMessage tone="error" text={error} /> : null}
        {rows === null ? (
          <p className="text-sm text-cobalt-muted">Loading access logs...</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-cobalt-muted">No matching access logs yet.</p>
        ) : (
          <VirtualList
            items={keyed(sortedRows ?? [], (entry) => `${entry.session_id}-${entry.created_at}`)}
            estimateSize={76}
            getKey={(entry) => entry.key}
            ariaLabel="Access logs"
            className="max-h-[min(70dvh,45rem)]"
            renderItem={({ row: entry }) => (
              <div className="pb-2">
                <div className="flex items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2.5 shadow-depth-inner">
                  <Avatar
                    avatarUrl={entry.avatar_url}
                    displayName={entry.display_name}
                    username={entry.username}
                    email={entry.email}
                  />
                  <div className="min-w-0 flex-1">
                    <IdentityHeadline displayName={entry.display_name} username={entry.username} />
                    <small className="block truncate text-xs text-cobalt-muted">
                      {entry.email || "No email"}
                    </small>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <Badge variant="secondary">{entry.page_path}</Badge>
                    <time className="text-xs text-cobalt-muted">
                      {entry.created_at ? formatEnInDayMonthTime(new Date(entry.created_at)) : ""}
                    </time>
                  </div>
                </div>
              </div>
            )}
          />
        )}
        {rows !== null && rows.length < total ? (
          <div>
            <Button
              type="button"
              variant="secondary"
              disabled={loading}
              aria-busy={loading || undefined}
              className={cn("w-full compact:w-auto")}
              onClick={() => void load(true, query)}
            >
              {loading ? "Loading..." : "Load more"}
            </Button>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

// --- Content reports (moderation queue) ------------------------------
// Searchable, sortable, virtualised, CSV export, bulk resolve /
// dismiss with undo. Permission is enforced server-side: the admin
// page gate plus content_reports RLS (admin-only read/update).
export function ReportsPanel() {
  const reports = useAdminQuery(["content-reports"], fetchContentReports);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ContentReportStatus | "all">("open");
  const [sort, setSort] = useState<ContentReportSort>("newest");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ id: string; was: ContentReportStatus }[] | null>(null);

  const visible = useMemo(
    () => sortContentReports(filterContentReports(reports.data ?? [], search, status), sort),
    [reports.data, search, status, sort],
  );
  const reportColumns = useMemo<DataColumn<ContentReport>[]>(() => {
    const helper = dataColumnHelper<ContentReport>();
    return helper.columns([
      helper.accessor((report) => report.target_label, { id: "target", header: "Content" }),
      helper.accessor((report) => report.reason, { id: "reason", header: "Reason" }),
      helper.accessor((report) => report.status, { id: "status", header: "Status" }),
      helper.accessor((report) => report.created_at, { id: "reported", header: "Reported" }),
    ]);
  }, []);
  const reportTable = useDataTable({ data: visible, columns: reportColumns });
  const tableRows = reportTable.getRowModel().rows.map((row) => row.original);

  const applyStatus = async (next: ContentReportStatus, targets: ContentReport[]) => {
    const changing = targets.filter((report) => report.status !== next);
    if (!changing.length) {
      setMessage("Nothing to change for the selected reports.");
      return;
    }
    setBusy(true);
    try {
      const updated = await setContentReportsStatus(
        changing.map((report) => report.id),
        next,
      );
      const updatedSet = new Set(updated);
      setUndo(
        changing
          .filter((report) => updatedSet.has(report.id))
          .map((report) => ({ id: report.id, was: report.status })),
      );
      setMessage(
        `${next === "open" ? "Reopened" : next === "resolved" ? "Resolved" : "Dismissed"} ${updated.length} report${updated.length === 1 ? "" : "s"}.`,
      );
      setSelected(new Set());
      await reports.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Reports could not be updated.");
    } finally {
      setBusy(false);
    }
  };

  const undoChange = async () => {
    if (!undo) return;
    setBusy(true);
    try {
      for (const statusValue of ["open", "resolved", "dismissed"] as const) {
        const ids = undo.filter((entry) => entry.was === statusValue).map((entry) => entry.id);
        if (ids.length) await setContentReportsStatus(ids, statusValue);
      }
      setUndo(null);
      setMessage("Undone.");
      await reports.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Undo could not finish.");
    } finally {
      setBusy(false);
    }
  };

  const selectedReports = visible.filter((report) => selected.has(report.id));

  return (
    <Panel
      kicker="Moderation"
      title="Content reports"
      blurb="Spam and abuse reports from Lost & Found, Jam chat, and club announcements. Resolve after acting, dismiss if nothing is wrong — bulk changes can be undone."
      actions={
        <>
          <RefreshButton fetching={reports.isFetching} onRefresh={() => void reports.refetch()} />
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={!visible.length}
            onClick={() =>
              downloadCsv(
                "thedayboard-content-reports.csv",
                ["Reported", "Kind", "Content", "Reason", "Detail", "Status"],
                visible.map((report) => [
                  report.created_at ? new Date(report.created_at).toISOString() : "",
                  report.target_kind,
                  report.target_label,
                  report.reason,
                  report.detail,
                  report.status,
                ]),
              )
            }
          >
            Export CSV
          </Button>
        </>
      }
    >
      <QueryState query={reports} loadingLabel="Loading content reports...">
        {(data) => (
          <div className="grid gap-4">
            <StatGrid
              cards={[
                ["Open", data.filter((report) => report.status === "open").length],
                ["Resolved", data.filter((report) => report.status === "resolved").length],
                ["Dismissed", data.filter((report) => report.status === "dismissed").length],
                ["Total", data.length],
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Search reports by content, reason, or detail"
                  label="Search content reports"
                />
              </div>
              <select
                className={selectClassName}
                value={status}
                onChange={(event) => setStatus(event.target.value as ContentReportStatus | "all")}
                aria-label="Filter reports by status"
              >
                <option value="open">Open</option>
                <option value="resolved">Resolved</option>
                <option value="dismissed">Dismissed</option>
                <option value="all">All statuses</option>
              </select>
              <select
                className={selectClassName}
                value={sort}
                onChange={(event) => setSort(event.target.value as ContentReportSort)}
                aria-label="Sort content reports"
              >
                <option value="newest">Sort: newest first</option>
                <option value="oldest">Sort: oldest first</option>
                <option value="reason">Sort: reason</option>
                <option value="status">Sort: status</option>
              </select>
            </div>
            {selectedReports.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold">{selectedReports.length} selected</span>
                <Button
                  type="button"
                  size="compact"
                  disabled={busy}
                  onClick={() => void applyStatus("resolved", selectedReports)}
                >
                  Resolve selected
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="compact"
                  disabled={busy}
                  onClick={() => void applyStatus("dismissed", selectedReports)}
                >
                  Dismiss selected
                </Button>
                <Button type="button" variant="ghost" size="compact" onClick={() => setSelected(new Set())}>
                  Clear selection
                </Button>
              </div>
            ) : null}
            {message ? (
              <div className="flex flex-wrap items-center gap-2">
                <StatusMessage text={message} />
                {undo ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    disabled={busy}
                    onClick={() => void undoChange()}
                  >
                    Undo
                  </Button>
                ) : null}
              </div>
            ) : null}
            {tableRows.length === 0 ? (
              <p className="text-sm text-cobalt-muted">
                {data.length
                  ? "No reports match this search and status."
                  : "No content reports yet. When someone reports spam or abuse, it lands here."}
              </p>
            ) : (
              <VirtualList
                items={tableRows}
                estimateSize={92}
                getKey={(report) => report.id}
                ariaLabel="Content reports"
                className="max-h-[min(70dvh,45rem)]"
                renderItem={(report) => (
                  <div className="pb-2">
                    <div className="flex items-start gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2.5 shadow-depth-inner">
                      <Checkbox
                        checked={selected.has(report.id)}
                        onCheckedChange={(checked) =>
                          setSelected((previous) => {
                            const next = new Set(previous);
                            if (checked === true) next.add(report.id);
                            else next.delete(report.id);
                            return next;
                          })
                        }
                        aria-label={`Select report about ${report.target_label}`}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-extrabold">{report.target_label}</p>
                        <small className="block text-xs font-medium text-cobalt-muted">
                          {report.target_kind} · {report.reason}
                          {report.detail ? ` · “${report.detail}”` : ""}
                        </small>
                        <small className="block text-xs text-cobalt-muted">
                          {report.created_at ? formatEnInDayMonthTime(new Date(report.created_at)) : ""}
                        </small>
                      </div>
                      <Badge variant={report.status === "open" ? "danger" : "secondary"}>
                        {report.status}
                      </Badge>
                      <div className="flex shrink-0 flex-col gap-1.5">
                        {report.status !== "resolved" ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="compact"
                            className="h-10 px-3.5 text-xs"
                            disabled={busy}
                            onClick={() => void applyStatus("resolved", [report])}
                          >
                            Resolve
                          </Button>
                        ) : null}
                        {report.status !== "dismissed" ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="compact"
                            className="h-10 px-3.5 text-xs"
                            disabled={busy}
                            onClick={() => void applyStatus("dismissed", [report])}
                          >
                            Dismiss
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                )}
              />
            )}
          </div>
        )}
      </QueryState>
    </Panel>
  );
}
