"use client";

// People group: Users (list/search/filters/export + Manage modal),
// Roles (assign by Gmail), Access Logs (paged, searchable, export).
// Rows stay visible while refreshing; lists are never capped —
// access logs page with Load more against the total.
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VirtualList } from "@/components/ui/virtual-list";
import { UI_CONSTANTS } from "@/lib/config/site";
import {
  type AccessLogEntry,
  ADMIN_LIMITS,
  type AdminRole,
  type AdminUser,
  adminIdentityName,
  downloadCsv,
  effectiveRole,
  fetchAccessLogsPage,
  fetchAdminUsers,
  setUserRole,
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
  const [editing, setEditing] = useState<AdminUser | null>(null);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (users.data ?? []).filter((user) => {
      const matches =
        `${user.display_name} ${user.username ? `@${user.username}` : ""} ${user.email} ${user.branch} ${user.batch_year ?? ""}`
          .toLowerCase()
          .includes(needle);
      if (!matches) return false;
      if (filter === "with-handle") return Boolean(user.username);
      if (filter === "missing-handle") return !user.username;
      if (filter === "disabled") return !user.is_active;
      return true;
    });
  }, [users.data, search, filter]);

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
            onClick={() => {
              if (!users.data?.length) return;
              downloadCsv(
                "thedayboard-users.csv",
                ["Display Name", "Username", "Email", "Has Photo", "Status", "Signed Up"],
                users.data.map((user) => [
                  adminIdentityName(user),
                  user.username ? `@${user.username}` : "",
                  user.email,
                  user.avatar_url ? "Yes" : "No",
                  user.is_active ? "Active" : "Disabled",
                  user.created_at ? new Date(user.created_at).toISOString() : "",
                ]),
              );
            }}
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
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search by display name, @username, or email"
              label="Search users"
            />
            {filtered.length === 0 ? (
              <p className="text-sm text-cobalt-muted">No matching users.</p>
            ) : (
              <VirtualList
                items={filtered}
                estimateSize={76}
                getKey={(user) => user.id}
                ariaLabel="Users"
                className="max-h-[min(70dvh,45rem)]"
                renderItem={(user) => {
                  const role = effectiveRole(user, currentAdminId);
                  return (
                    <div className="pb-2">
                      <div className="flex items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2.5 shadow-depth-inner">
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
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search all logs by name, @username, Gmail, or page path (e.g. /laundry)"
          label="Search all access logs"
        />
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
          <div className="grid gap-2">
            {keyed(rows, (entry) => `${entry.session_id}-${entry.created_at}`).map(({ key, row: entry }) => (
              <div
                key={key}
                className="flex items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2.5 shadow-depth-inner"
              >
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
            ))}
          </div>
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
