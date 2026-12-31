"use client";

// Social group: Jam Rooms (live list + close), Jam Controls (handy
// bar / Surround / queue switches), Jam Stats, Games Stats
// (per-game leaderboards, streak/best toggles + stats, playing now).
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ADMIN_LIMITS,
  ADMIN_TOGGLES,
  type AdminRecord,
  adminIdentityName,
  closeJamRoom,
  downloadCsv,
  fetchGamesAdmin,
  fetchJamAdmin,
  GAMES_META,
  gameBestLabel,
  gameLeaderboard,
  JAM_TOGGLES,
  num,
  statValue,
  subscribeJamAdmin,
} from "@/lib/data/admin";
import {
  ChipRow,
  Collapsible,
  IdentityHeadline,
  keyed,
  last7DayTrend,
  Panel,
  QueryState,
  RefreshButton,
  SearchInput,
  StatGrid,
  StatusMessage,
  SubHeading,
  ToggleCard,
  ToggleGrid,
  TrendBars,
  useAdminQuery,
} from "./ui";

function useJamData(active: boolean) {
  const query = useAdminQuery(["jam"], fetchJamAdmin);
  const activeRef = useRef(active);
  activeRef.current = active;
  // Realtime: reload when rooms or membership change (legacy).
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional first-load / debounced-search effect
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    void subscribeJamAdmin(() => {
      if (!activeRef.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void query.refetch(), ADMIN_LIMITS.jamReloadMs);
    }).then((off) => {
      if (cancelled) off();
      else unsubscribe = off;
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    };
    // Subscribe once; refetch identity is stable enough via closure.
  }, []);
  return query;
}

export function JamRoomsPanel({ active }: { active: boolean }) {
  const jam = useJamData(active);
  const [message, setMessage] = useState("");
  const [closing, setClosing] = useState<string | null>(null);

  const close = async (code: string) => {
    if (!window.confirm(`Close Jam room ${code} for everyone in it?`)) return;
    setClosing(code);
    setMessage("");
    try {
      await closeJamRoom(code);
      await jam.refetch();
    } catch (error) {
      setMessage(`Could not close the room: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setClosing(null);
    }
  };

  return (
    <Panel
      kicker="Jam"
      title="Jam rooms"
      blurb="Every active room and everyone in it, live. Close a room to end it for all listeners. Jam visibility is in Page Access."
      actions={<RefreshButton fetching={jam.isFetching} onRefresh={() => void jam.refetch()} />}
    >
      {message ? <StatusMessage tone="error" text={message} /> : null}
      <QueryState query={jam} loadingLabel="Loading Jam rooms...">
        {(data) =>
          data.rooms.length === 0 ? (
            <p className="text-sm text-cobalt-muted">No active Jam rooms right now.</p>
          ) : (
            <div className="grid gap-2">
              {data.rooms.map((room) => (
                <div
                  key={room.code}
                  className="flex flex-wrap items-start gap-3 rounded-[calc(var(--radius)*0.7)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <strong className="text-sm font-extrabold text-cobalt-text">Room {room.code}</strong>
                      <Badge variant="secondary">Host: {room.host_name}</Badge>
                      <Badge variant="secondary">
                        {room.is_playing ? "Playing" : "Paused"}
                        {room.provider ? " · YouTube" : ""}
                      </Badge>
                      <Badge variant="secondary">Private</Badge>
                    </div>
                    <small className="mt-1 block text-xs text-cobalt-muted">
                      {room.track_url ? room.track_title || room.track_url : "Nothing playing yet"}
                      {" · "}
                      {room.queued_tracks} queued · {room.messages} messages · started{" "}
                      {room.created_at
                        ? new Date(room.created_at).toLocaleString("en-IN", {
                            day: "numeric",
                            month: "short",
                            hour: "numeric",
                            minute: "2-digit",
                          })
                        : "—"}
                    </small>
                    <div className="mt-2">
                      <ChipRow
                        chips={[
                          `${room.member_count} in room`,
                          ...room.members.map((member) => `${member.name}${member.is_host ? " · host" : ""}`),
                        ]}
                      />
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    className="h-8 shrink-0 px-3.5 text-xs"
                    disabled={closing === room.code}
                    aria-busy={closing === room.code || undefined}
                    onClick={() => void close(room.code)}
                  >
                    Close room
                  </Button>
                </div>
              ))}
            </div>
          )
        }
      </QueryState>
    </Panel>
  );
}

export function JamControlsPanel() {
  return (
    <Panel kicker="Jam" title="Jam controls" blurb="Handy bar and Surround switches for Jam.">
      <ToggleGrid defs={JAM_TOGGLES} />
    </Panel>
  );
}

function jamStatCards(stats: AdminRecord, extra: Record<string, AdminRecord>): (readonly [string, string])[] {
  const from = (source: AdminRecord, pairs: readonly (readonly [string, string])[]) =>
    pairs.map(([key, label]) => [label, statValue(source, key)] as const);
  return [
    ...from(stats, [
      ["active_rooms", "Active rooms"],
      ["total_rooms", "Rooms created"],
      ["rooms_today", "Rooms today"],
      ["listeners_now", "Listeners now"],
      ["listeners_peak", "Peak listeners"],
      ["total_joins", "Total joins"],
      ["tracks_queued", "Tracks queued"],
      ["tracks_played", "Tracks played"],
      ["queued_now", "Queued now"],
      ["chat_messages", "Chat messages"],
      ["skip_votes", "Skip votes"],
      ["host_transfers", "Host transfers"],
    ]),
    ...from(extra.multi ?? {}, [
      ["uses", "Surround uses"],
      ["youtubeUses", "Surround YouTube"],
      ["fileUses", "Surround file"],
      ["tabUses", "Surround tab audio"],
      ["outputsTotal", "Surround outputs"],
    ]),
    ...from(extra.queueVote ?? {}, [
      ["queueVotesTotal", "Queue song votes"],
      ["queueVotesToday", "Queue votes today"],
      ["queueVotesNow", "Queue votes now"],
      ["roomsWithQueueVotesNow", "Rooms with queue votes"],
    ]),
    ...from(extra.queueAgain ?? {}, [
      ["queueAgainTotal", "Queued again"],
      ["queueAgainToday", "Queued again today"],
    ]),
    ...from(extra.replay ?? {}, [
      ["replayTotal", "Played again"],
      ["replayToday", "Played again today"],
    ]),
    ...from(extra.sleepTimer ?? {}, [
      ["sleepTimerTotal", "Sleep timers set"],
      ["sleepTimerToday", "Sleep timers today"],
      ["sleepTimerActiveNow", "Sleep timers active now"],
    ]),
    ...from(extra.playNext ?? {}, [
      ["playNextTotal", "Play next set"],
      ["playNextToday", "Play next today"],
      ["playNextNow", "Play next set now"],
      ["roomsWithPlayNextNow", "Rooms with Play next"],
    ]),
  ];
}

export function JamStatsPanel({ active }: { active: boolean }) {
  const jam = useJamData(active);
  return (
    <Panel
      kicker="Jam"
      title="Jam stats"
      blurb="Rooms, listeners, tracks and chat activity."
      actions={<RefreshButton fetching={jam.isFetching} onRefresh={() => void jam.refetch()} />}
    >
      <QueryState query={jam} loadingLabel="Loading Jam stats...">
        {(data) => {
          const topTracks = Array.isArray(data.stats.top_tracks) ? data.stats.top_tracks : [];
          const topHosts = Array.isArray(data.stats.top_hosts) ? data.stats.top_hosts : [];
          const trend = Array.isArray(data.stats.trend_7d) ? data.stats.trend_7d : [];
          return (
            <div className="grid gap-4">
              <Collapsible summary="Summary" defaultOpen>
                <StatGrid cards={jamStatCards(data.stats, data.extraStats)} />
                <div>
                  <SubHeading>Top tracks</SubHeading>
                  <ChipRow
                    chips={topTracks.map((row) => {
                      const track = row as AdminRecord;
                      return `YouTube · ${String(track.track_title || track.track_url || "")} · ${num(track.plays)}×`;
                    })}
                    empty="No tracks yet."
                  />
                </div>
                <div>
                  <SubHeading>Top hosts</SubHeading>
                  <ChipRow
                    chips={topHosts.map((row) => {
                      const host = row as AdminRecord;
                      return `${String(host.host_name || "")} · ${num(host.rooms)} rooms`;
                    })}
                    empty="No rooms yet."
                  />
                </div>
                <div>
                  <SubHeading>Rooms created, last 7 days</SubHeading>
                  <TrendBars
                    days={last7DayTrend(
                      trend.map((row) => {
                        const entry = row as AdminRecord;
                        return { day: String(entry.day || ""), count: num(entry.rooms) };
                      }),
                    )}
                  />
                </div>
              </Collapsible>
            </div>
          );
        }}
      </QueryState>
    </Panel>
  );
}

export function GamesPanel() {
  const games = useAdminQuery(["games"], fetchGamesAdmin);
  const [search, setSearch] = useState("");

  const sections = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return Object.entries(GAMES_META).flatMap(([gameId, meta]) => {
      const board = gameLeaderboard(games.data?.players ?? [], gameId);
      const gameMatches = !needle || meta.name.toLowerCase().includes(needle);
      const rows = board.filter(
        (entry) =>
          gameMatches ||
          `${entry.display_name} ${entry.username ? `@${entry.username}` : ""}`
            .toLowerCase()
            .includes(needle),
      );
      if (needle && !rows.length) return [];
      return [{ gameId, meta, board, rows }];
    });
  }, [games.data, search]);

  return (
    <Panel
      kicker="Games corner usage"
      title="Games stats"
      blurb="Game-wise leaderboards for all nine games — plays, best score and last played per player, ranked inside each game. Recorded when a signed-in user finishes a game."
      actions={
        <>
          <RefreshButton
            fetching={games.isFetching}
            label="Refresh stats"
            onRefresh={() => void games.refetch()}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!games.data?.players.length}
            onClick={() => {
              if (!games.data) return;
              downloadCsv(
                "thedayboard-games-stats.csv",
                ["Game", "Rank", "Display Name", "Username", "Plays", "Best", "Unit", "Wins", "Last Played"],
                Object.entries(GAMES_META).flatMap(([gameId, meta]) =>
                  gameLeaderboard(games.data.players, gameId).map((entry, index) => {
                    const stat = entry.games[gameId];
                    return [
                      meta.name,
                      index + 1,
                      adminIdentityName(entry),
                      entry.username,
                      stat.plays,
                      stat.best ?? "",
                      meta.unit,
                      stat.wins,
                      stat.lastPlayed ? new Date(stat.lastPlayed).toISOString() : "",
                    ];
                  }),
                ),
              );
            }}
          >
            Export CSV
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        <ToggleGrid defs={[ADMIN_TOGGLES.gamesStreaks, ADMIN_TOGGLES.gamesBests]} />
        <QueryState query={games} loadingLabel="Loading games stats...">
          {(data) => {
            const perGame = (data.lifetime.perGame ?? {}) as AdminRecord;
            const summaryCards: (readonly [string, string])[] = [
              ["Total plays", statValue(data.lifetime, "total")],
              ["Plays today", statValue(data.lifetime, "today")],
              ["Plays (7 days)", statValue(data.lifetime, "week")],
              ["Players", statValue(data.lifetime, "players")],
              ...Object.entries(GAMES_META).flatMap(([gameId, meta]) => {
                const board = gameLeaderboard(data.players, gameId);
                const leader = board[0];
                return [
                  [
                    `${meta.name} plays`,
                    String(perGame[gameId] ?? board.reduce((sum, e) => sum + e.games[gameId].plays, 0)),
                  ],
                  [
                    `Best ${meta.name}`,
                    leader
                      ? `${gameBestLabel(gameId, leader.games[gameId])} · ${leader.username ? `@${leader.username}` : "Player"}`
                      : "—",
                  ],
                ] as (readonly [string, string])[];
              }),
            ];
            const trend = Array.isArray(data.lifetime.trend7d) ? data.lifetime.trend7d : [];
            return (
              <div className="grid gap-5">
                <Collapsible summary="Summary" defaultOpen>
                  <StatGrid cards={summaryCards} />
                  <div>
                    <SubHeading>Plays, last 7 days</SubHeading>
                    <TrendBars
                      days={last7DayTrend(
                        trend.map((row) => {
                          const entry = row as AdminRecord;
                          return { day: String(entry.day || ""), count: num(entry.count) };
                        }),
                      )}
                    />
                  </div>
                </Collapsible>

                <div>
                  <SubHeading>Playing now ({data.presence.length})</SubHeading>
                  <ChipRow
                    chips={data.presence.map(
                      (person) =>
                        `${person.display_name} · ${GAMES_META[person.game]?.name || "choosing a game"}`,
                    )}
                    empty="Nobody in Games right now."
                  />
                </div>

                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Filter by game, name or @username"
                  label="Filter games stats"
                />
                {sections.length === 0 ? (
                  <p className="text-sm text-cobalt-muted">No games match that filter.</p>
                ) : (
                  sections.map(({ gameId, meta, board, rows }) => (
                    <div key={gameId}>
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-extrabold tracking-tight text-cobalt-text">
                          {meta.name}
                        </h3>
                        <Badge variant="secondary">
                          {board.reduce((sum, e) => sum + e.games[gameId].plays, 0)} plays
                        </Badge>
                        <Badge variant="secondary">{board.length} players</Badge>
                      </div>
                      {rows.length === 0 ? (
                        <p className="text-sm text-cobalt-muted">No plays yet.</p>
                      ) : (
                        <div className="grid gap-2">
                          {keyed(rows, (entry) => `${gameId}-${entry.username}`).map(
                            ({ key, row: entry }, index) => {
                              const stat = entry.games[gameId];
                              return (
                                <div
                                  key={key}
                                  className="flex items-center gap-3 rounded-[calc(var(--radius)*0.7)] border border-border bg-cobalt-inner px-3 py-2.5 shadow-depth-inner"
                                >
                                  <span className="w-8 shrink-0 text-center text-sm font-extrabold text-cobalt-muted">
                                    {index + 1}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <IdentityHeadline
                                      displayName={entry.display_name}
                                      username={entry.username}
                                    />
                                    <small className="block text-xs text-cobalt-muted">
                                      {stat.plays} plays · best {gameBestLabel(gameId, stat)}
                                      {stat.wins ? ` · ${stat.wins} wins` : ""}
                                    </small>
                                  </div>
                                  <time className="shrink-0 text-xs text-cobalt-muted">
                                    {stat.lastPlayed ? new Date(stat.lastPlayed).toLocaleDateString() : ""}
                                  </time>
                                </div>
                              );
                            },
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            );
          }}
        </QueryState>
      </div>
    </Panel>
  );
}

// ToggleCard is re-exported for panels that render a single switch.
export { ToggleCard };
