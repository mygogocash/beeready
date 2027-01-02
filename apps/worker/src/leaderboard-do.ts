/**
 * WeeklyLeaderboard: one SQLite-backed Durable Object per league week, named by the ISO week ID
 * ("2026-W50", see weekIdOf in @beeready/shared). It keeps a table of user ID, board name and the
 * week's ranked XP, sorted by an index, so the top 50 and one user's rank are index reads.
 *
 * XP arrives as deltas from each user's UserProgress object, one per accepted attempt, keyed by
 * the user and the attempt ID: a delta that is sent again (a retry, or the alarm after a lost
 * reply) is ignored. The ranked XP itself (first mock attempt only, daily cap) is decided in
 * UserProgress.
 *
 * Names carry a version (UserProgress counts each change): a delta or rename that was sent before
 * a newer name never puts the older name back, whatever order they arrive in.
 *
 * Settlement: RANKING_SETTLE_MS after the week ends, the board takes no more XP and no more
 * removals, so the standings the API calls final do not change afterwards.
 *
 * Privacy: user IDs stay inside this object. standings() returns names, XP, ranks and a `me` flag.
 *
 * Retention: a week's data is deleted 5 weeks after it ends (only the current and previous weeks
 * are ever read).
 */
import { RANKING_SETTLE_MS, RANKING_TOP, type RankingRow, nicknameFor, weekRange } from '@beeready/shared';
import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env';

/** One accepted attempt's ranked XP, or a guest's XP moved to their new account. */
export interface XpDelta {
  /** Attempt ID (or "merge:<guest user ID>:<week>:<move>"): with userId, the idempotency key. */
  id: string;
  userId: string;
  /** The name shown on the board (display name or generated nickname). */
  name: string;
  /** The name's version (see UserProgress): an older name never replaces a newer one. */
  nameVer?: number;
  xp: number;
  /** When the server accepted the attempt (ms). Ties on XP go to whoever reached it first. */
  at: number;
}

/**
 * A guest's week moving to their account (id "merge:<guest>:<week>:<move>", xp may be 0): the
 * guest's row leaves and the account gets the XP in one step, so the week never shows the XP under
 * both or under neither.
 */
export interface XpTransfer extends XpDelta {
  fromUserId: string;
}

/** The WeeklyLeaderboard namespace from ctx.exports (Worker or Durable Object context). */
export function leaderboards(exports: unknown): DurableObjectNamespace<WeeklyLeaderboard> {
  return (exports as { WeeklyLeaderboard: DurableObjectNamespace<WeeklyLeaderboard> }).WeeklyLeaderboard;
}

export interface Standings {
  /** Learners with XP this week. */
  players: number;
  top: RankingRow[];
  /** The asking user's place, or null with no XP this week. */
  me: { rank: number; xp: number; name: string } | null;
}

/** A delta is at most a week of capped XP (7 x 500); anything larger is a bug, not a score. */
const MAX_DELTA_XP = 10_000;
/** The name version of a settled guest row: higher than any rename can reach, so none applies. */
const NAME_LOCKED = Number.MAX_SAFE_INTEGER;
const RETAIN_AFTER_END_MS = 35 * 86_400_000;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS entries (
     user_id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ver INTEGER NOT NULL DEFAULT 0,
     xp INTEGER NOT NULL, reached_at INTEGER NOT NULL)`,
  // The board order: XP, then who reached it first, then the user ID (a stable tiebreak).
  `CREATE INDEX IF NOT EXISTS entries_order ON entries (xp DESC, reached_at, user_id)`,
  // Attempt IDs are chosen by each user's app: two users may use the same one.
  `CREATE TABLE IF NOT EXISTS applied (
     user_id TEXT NOT NULL, id TEXT NOT NULL, xp INTEGER NOT NULL, PRIMARY KEY (user_id, id))`,
  // Users taken off the board for good (later deltas for them are ignored). For a guest whose XP
  // moved, moved_to is the account it went to: no other account can take it as well.
  `CREATE TABLE IF NOT EXISTS removed (user_id TEXT PRIMARY KEY, moved_to TEXT)`,
  // The newest name sent by rename(), also for a user with no XP yet: a first delta sent earlier
  // with an older name takes this one.
  `CREATE TABLE IF NOT EXISTS names (user_id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ver INTEGER NOT NULL)`,
];

const HISTOGRAM_MAX_XP = 3500;
const TOP_CACHE_SIZE = 50;

type EntryRow = { user_id: string; name: string; name_ver?: number; xp: number; reached_at: number };

type PendingCacheOp =
  | { kind: 'upsert'; entry: { user_id: string; name: string; name_ver: number; xp: number; reached_at: number }; prevXp: number | null }
  | { kind: 'remove'; userId: string; prevXp: number | null }
  | { kind: 'rename'; userId: string; name: string; nameVer: number };

function compareEntries(a: EntryRow, b: EntryRow): number {
  if (a.xp !== b.xp) return b.xp - a.xp;
  if (a.reached_at !== b.reached_at) return a.reached_at - b.reached_at;
  return a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0;
}

export class WeeklyLeaderboard extends DurableObject<Env> {
  private schemaReady = false;
  private boundWeekCache: string | null = null;
  private playersCache: number | null = null;
  private top50Cache: EntryRow[] | null = null;
  private histogram: Uint32Array | null = null;
  private overflowCount = 0;
  private settledAtMs: number | null = null;

  private isSettled(week: string, nowMs: number): boolean {
    if (this.settledAtMs === null) this.settledAtMs = weekRange(week).end + RANKING_SETTLE_MS;
    return nowMs >= this.settledAtMs;
  }

  private get sql(): SqlStorage {
    if (!this.schemaReady) {
      const sql = this.ctx.storage.sql;
      for (const stmt of SCHEMA) sql.exec(stmt);
      sql.exec(`INSERT INTO meta (key, value) VALUES ('players', '0') ON CONFLICT (key) DO NOTHING`);
      this.schemaReady = true;
    }
    return this.ctx.storage.sql;
  }

  /**
   * Adds one delta. `applied` is false when the delta was already applied, the user was removed,
   * or the week has settled (`closed`: the XP stays off this board for good).
   */
  addXp(week: string, delta: XpDelta, nowMs: number = Date.now()): { applied: boolean; closed?: true } {
    this.bindWeek(week);
    if (!Number.isInteger(delta.xp) || delta.xp <= 0 || delta.xp > MAX_DELTA_XP) throw new Error('invalid xp delta');
    if (this.isSettled(week, nowMs)) return { applied: false, closed: true };
    const ops: PendingCacheOp[] = [];
    const applied = this.ctx.storage.transactionSync(() => {
      if (this.isRemoved(delta.userId) || !this.markApplied(delta)) return false;
      this.credit(delta, ops);
      return true;
    });
    if (applied) this.applyCacheOps(ops);
    return { applied };
  }

  /**
   * A guest's week moves to their account (XpTransfer): the guest's row leaves (for good: later
   * deltas for the guest are ignored) and the account gets the XP, in one transaction and once per
   * ID. A guest goes to one account only: once it has moved, a transfer to another account is
   * refused (`taken`). A settled week keeps its standings: the guest's row stays, but under the
   * guest's generated nickname for good, so a name the person chose is not left behind under an
   * identity they no longer use.
   */
  transfer(week: string, t: XpTransfer, nowMs: number = Date.now()): { applied: boolean; closed?: true; taken?: true } {
    this.bindWeek(week);
    if (!Number.isInteger(t.xp) || t.xp < 0 || t.xp > MAX_DELTA_XP) throw new Error('invalid xp transfer');
    if (this.isSettled(week, nowMs)) {
      const ops: PendingCacheOp[] = [];
      this.ctx.storage.transactionSync(() => this.lockNickname(t.fromUserId, ops));
      this.applyCacheOps(ops);
      return { applied: false, closed: true };
    }
    const ops: PendingCacheOp[] = [];
    const res = this.ctx.storage.transactionSync(() => {
      const movedTo = this.sql
        .exec<{ moved_to: string | null }>(`SELECT moved_to FROM removed WHERE user_id = ?`, t.fromUserId)
        .toArray()[0]?.moved_to;
      if (movedTo && movedTo !== t.userId) return { applied: false, taken: true as const };
      if (!this.markApplied(t)) return { applied: false };
      this.remove(t.fromUserId, t.userId, ops);
      if (t.xp > 0 && !this.isRemoved(t.userId)) this.credit(t, ops);
      return { applied: true };
    });
    if (res.applied) this.applyCacheOps(ops);
    return res;
  }

  /**
   * A new display name, shown at once (when the row has no newer name), and kept for a first
   * delta that may still be on its way with an older one. Settled weeks are renamed too: the name
   * is the user's to change.
   */
  rename(week: string, userId: string, name: string, nameVer: number = 0): void {
    this.bindWeek(week);
    let updated = false;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO names (user_id, name, name_ver) VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET name = excluded.name, name_ver = excluded.name_ver
         WHERE excluded.name_ver >= names.name_ver`,
        userId,
        name,
        nameVer,
      );
      const cursor = this.sql.exec(`UPDATE entries SET name = ?, name_ver = ? WHERE user_id = ? AND name_ver <= ?`, name, nameVer, userId, nameVer);
      cursor.toArray();
      updated = cursor.rowsWritten > 0;
    });
    if (updated) this.applyCacheOps([{ kind: 'rename', userId, name, nameVer }]);
  }

  /**
   * Takes a user off this week's board for good. A settled week is left as it is. (Moves of a
   * guest's XP use transfer(), which does both steps at once.)
   */
  removeUser(week: string, userId: string, nowMs: number = Date.now()): void {
    this.bindWeek(week);
    if (this.isSettled(week, nowMs)) return;
    const ops: PendingCacheOp[] = [];
    this.ctx.storage.transactionSync(() => this.remove(userId, null, ops));
    this.applyCacheOps(ops);
  }

  /**
   * A deleted account: an open week drops its row for good (as removeUser); a settled week keeps
   * its standings, with the row under the generated nickname for good, so a name the person chose
   * does not outlive their account.
   */
  eraseUser(week: string, userId: string, nowMs: number = Date.now()): void {
    this.bindWeek(week);
    const ops: PendingCacheOp[] = [];
    this.ctx.storage.transactionSync(() => {
      if (this.isSettled(week, nowMs)) {
        this.lockNickname(userId, ops);
      } else {
        this.remove(userId, null, ops);
      }
    });
    this.applyCacheOps(ops);
  }

  // ---- inside a transaction --------------------------------------------------------------------

  /** The user's row keeps its XP under the generated nickname, which no rename replaces. */
  private lockNickname(userId: string, ops?: PendingCacheOp[]) {
    const nickname = nicknameFor(userId);
    const cursor = this.sql.exec(`UPDATE entries SET name = ?, name_ver = ? WHERE user_id = ?`, nickname, NAME_LOCKED, userId);
    cursor.toArray();
    this.sql.exec(`DELETE FROM names WHERE user_id = ?`, userId);
    if (cursor.rowsWritten > 0) ops?.push({ kind: 'rename', userId, name: nickname, nameVer: NAME_LOCKED });
  }

  private isRemoved(userId: string): boolean {
    return this.sql.exec(`SELECT 1 FROM removed WHERE user_id = ?`, userId).toArray().length > 0;
  }

  /** Records the delta's ID for its user; false when it was applied before. */
  private markApplied(d: XpDelta): boolean {
    const insert = this.sql.exec(
      `INSERT INTO applied (user_id, id, xp) VALUES (?, ?, ?) ON CONFLICT (user_id, id) DO NOTHING`,
      d.userId,
      d.id,
      d.xp,
    );
    insert.toArray();
    return insert.rowsWritten > 0;
  }

  /** Adds the XP to the user's row, with the newest name known (the delta's or a rename's). */
  private credit(d: XpDelta, ops?: PendingCacheOp[]) {
    let name = d.name;
    let nameVer = d.nameVer ?? 0;
    const known = this.sql.exec<{ name: string; name_ver: number }>(`SELECT name, name_ver FROM names WHERE user_id = ?`, d.userId).toArray()[0];
    if (known && known.name_ver > nameVer) ({ name, name_ver: nameVer } = known);
    const prev = this.sql
      .exec<{ xp: number; name: string; name_ver: number; reached_at: number }>(
        `SELECT xp, name, name_ver, reached_at FROM entries WHERE user_id = ?`,
        d.userId,
      )
      .toArray()[0];
    const row = this.sql
      .exec<{ user_id: string; name: string; name_ver: number; xp: number; reached_at: number }>(
        `INSERT INTO entries (user_id, name, name_ver, xp, reached_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET xp = xp + excluded.xp,
           name = CASE WHEN excluded.name_ver >= name_ver THEN excluded.name ELSE name END,
           name_ver = max(name_ver, excluded.name_ver),
           reached_at = max(reached_at, excluded.reached_at)
         RETURNING user_id, name, name_ver, xp, reached_at`,
        d.userId,
        name,
        nameVer,
        d.xp,
        d.at,
      )
      .one();
    if (!prev) this.sql.exec(`UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'players'`);
    ops?.push({ kind: 'upsert', entry: row, prevXp: prev ? prev.xp : null });
  }

  /**
   * Deletes the user's row and name, and ignores their deltas from now on. `movedTo` (a guest's
   * transfer) claims the guest for that account, also when it was removed before without one.
   */
  private remove(userId: string, movedTo: string | null = null, ops?: PendingCacheOp[]) {
    const prev = this.sql.exec<{ xp: number }>(`SELECT xp FROM entries WHERE user_id = ?`, userId).toArray()[0];
    const cursor = this.sql.exec(`DELETE FROM entries WHERE user_id = ?`, userId);
    cursor.toArray();
    if (cursor.rowsWritten > 0) this.sql.exec(`UPDATE meta SET value = CAST(value AS INTEGER) - 1 WHERE key = 'players'`);
    this.sql.exec(`DELETE FROM names WHERE user_id = ?`, userId);
    this.sql.exec(
      `INSERT INTO removed (user_id, moved_to) VALUES (?, ?)
       ON CONFLICT (user_id) DO UPDATE SET moved_to = coalesce(removed.moved_to, excluded.moved_to)`,
      userId,
      movedTo,
    );
    if (cursor.rowsWritten > 0) ops?.push({ kind: 'remove', userId, prevXp: prev?.xp ?? null });
  }

  // ---- in-memory caches ------------------------------------------------------------------------

  private applyCacheOps(ops: PendingCacheOp[]): void {
    for (const op of ops) {
      if (op.kind === 'upsert') {
        if (this.playersCache !== null && op.prevXp === null) this.playersCache += 1;
        if (this.histogram !== null) {
          if (op.prevXp !== null && op.prevXp > 0) {
            if (op.prevXp <= HISTOGRAM_MAX_XP) this.histogram[op.prevXp] = Math.max(0, this.histogram[op.prevXp]! - 1);
            else this.overflowCount = Math.max(0, this.overflowCount - 1);
          }
          if (op.entry.xp > 0) {
            if (op.entry.xp <= HISTOGRAM_MAX_XP) this.histogram[op.entry.xp]! += 1;
            else this.overflowCount += 1;
          }
        }
        if (this.top50Cache !== null && op.entry.xp > 0) {
          const existingIdx = this.top50Cache.findIndex((r) => r.user_id === op.entry.user_id);
          if (existingIdx !== -1) this.top50Cache.splice(existingIdx, 1);
          if (this.top50Cache.length < TOP_CACHE_SIZE || compareEntries(op.entry, this.top50Cache[this.top50Cache.length - 1]!) < 0) {
            let insertAt = this.top50Cache.length;
            while (insertAt > 0 && compareEntries(op.entry, this.top50Cache[insertAt - 1]!) < 0) insertAt--;
            this.top50Cache.splice(insertAt, 0, op.entry);
            if (this.top50Cache.length > TOP_CACHE_SIZE) this.top50Cache.pop();
          }
        }
      } else if (op.kind === 'remove') {
        if (this.playersCache !== null) this.playersCache = Math.max(0, this.playersCache - 1);
        if (this.histogram !== null && op.prevXp !== null && op.prevXp > 0) {
          if (op.prevXp <= HISTOGRAM_MAX_XP) this.histogram[op.prevXp] = Math.max(0, this.histogram[op.prevXp]! - 1);
          else this.overflowCount = Math.max(0, this.overflowCount - 1);
        }
        if (this.top50Cache !== null && this.top50Cache.some((r) => r.user_id === op.userId)) {
          // Lazily reload so rank #51 fills the vacancy cleanly.
          this.top50Cache = null;
        }
      } else if (op.kind === 'rename') {
        if (this.top50Cache !== null) {
          const hit = this.top50Cache.find((r) => r.user_id === op.userId);
          if (hit) {
            hit.name = op.name;
            hit.name_ver = op.nameVer;
          }
        }
      }
    }
  }

  private getPlayers(): number {
    if (this.playersCache === null) {
      this.playersCache = Number(
        this.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'players'`).toArray()[0]?.value ?? 0,
      );
    }
    return this.playersCache;
  }

  private getTop(limit: number): EntryRow[] {
    const capped = Math.max(1, Math.min(limit, 200));
    if (capped <= TOP_CACHE_SIZE) {
      if (this.top50Cache === null) {
        this.top50Cache = this.sql
          .exec<EntryRow>(
            `SELECT user_id, name, name_ver, xp, reached_at FROM entries WHERE xp > 0
             ORDER BY xp DESC, reached_at, user_id LIMIT ?`,
            TOP_CACHE_SIZE,
          )
          .toArray();
      }
      return this.top50Cache.slice(0, capped);
    }
    return this.sql
      .exec<EntryRow>(
        `SELECT user_id, name, name_ver, xp, reached_at FROM entries WHERE xp > 0
         ORDER BY xp DESC, reached_at, user_id LIMIT ?`,
        capped,
      )
      .toArray();
  }

  private ensureHistogram(): Uint32Array {
    if (this.histogram !== null) return this.histogram;
    const hist = new Uint32Array(HISTOGRAM_MAX_XP + 1);
    let overflow = 0;
    for (const r of this.sql
      .exec<{ xp: number; n: number }>(`SELECT xp, COUNT(*) AS n FROM entries WHERE xp > 0 GROUP BY xp`)
      .toArray()) {
      if (r.xp <= HISTOGRAM_MAX_XP) hist[r.xp] = r.n;
      else overflow += r.n;
    }
    this.histogram = hist;
    this.overflowCount = overflow;
    return hist;
  }

  /** The top `limit` and the asking user's own place. No user ID leaves this object. */
  standings(week: string, userId: string, limit: number = RANKING_TOP): Standings {
    this.bindWeek(week);
    const players = this.getPlayers();
    const rows = this.getTop(limit);
    const top: RankingRow[] = rows.map((r, i) => ({ rank: i + 1, name: r.name, xp: r.xp, me: r.user_id === userId }));
    const inTop = top.find((r) => r.me);
    let me: Standings['me'] = null;
    if (inTop) {
      me = { rank: inTop.rank, xp: inTop.xp, name: inTop.name };
    } else {
      const mine = this.sql
        .exec<EntryRow>(`SELECT user_id, name, xp, reached_at FROM entries WHERE user_id = ? AND xp > 0`, userId)
        .toArray()[0];
      if (mine) {
        let ahead: number;
        if (mine.xp <= HISTOGRAM_MAX_XP) {
          const hist = this.ensureHistogram();
          ahead = this.overflowCount;
          for (let x = mine.xp + 1; x <= HISTOGRAM_MAX_XP; x++) ahead += hist[x]!;
          if (hist[mine.xp]! > 1) {
            ahead += this.sql
              .exec<{ n: number }>(
                `SELECT COUNT(*) AS n FROM entries WHERE xp = ?1 AND (reached_at < ?2 OR (reached_at = ?2 AND user_id < ?3))`,
                mine.xp,
                mine.reached_at,
                mine.user_id,
              )
              .one().n;
          }
        } else {
          // Scores beyond the 14 KB histogram bound fall back cleanly to the indexed range count.
          ahead = this.sql
            .exec<{ n: number }>(
              `SELECT (SELECT COUNT(*) FROM entries WHERE xp > ?1)
                    + (SELECT COUNT(*) FROM entries WHERE xp = ?1 AND (reached_at < ?2 OR (reached_at = ?2 AND user_id < ?3))) AS n`,
              mine.xp,
              mine.reached_at,
              mine.user_id,
            )
            .one().n;
        }
        me = { rank: ahead + 1, xp: mine.xp, name: mine.name };
      }
    }
    return { players, top, me };
  }

  private alarmEnsured = false;

  /** Retention: the week ended more than 5 weeks ago. */
  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
    this.schemaReady = false;
    this.alarmEnsured = false;
    this.boundWeekCache = null;
    this.playersCache = null;
    this.top50Cache = null;
    this.histogram = null;
    this.overflowCount = 0;
    this.settledAtMs = null;
  }

  /**
   * Each object holds one week; a call for another week is a routing bug. The first call stores
   * the week and schedules the retention alarm, and later calls re-ensure it if missing so a
   * transient setAlarm failure never leaks storage forever.
   */
  private bindWeek(week: string) {
    if (this.boundWeekCache !== null) {
      if (this.boundWeekCache !== week) throw new Error(`leaderboard for ${this.boundWeekCache} called for ${week}`);
      if (!this.alarmEnsured) {
        const { end } = weekRange(week);
        this.scheduleAlarm(week, end + RETAIN_AFTER_END_MS, true);
      }
      return;
    }
    const row = this.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'week'`).toArray()[0];
    if (!row) {
      const { end } = weekRange(week); // throws on a malformed ID
      this.sql.exec(`INSERT INTO meta (key, value) VALUES ('week', ?)`, week);
      this.boundWeekCache = week;
      this.scheduleAlarm(week, end + RETAIN_AFTER_END_MS, false);
    } else if (row.value !== week) {
      throw new Error(`leaderboard for ${row.value} called for ${week}`);
    } else {
      this.boundWeekCache = week;
      if (!this.alarmEnsured) {
        const { end } = weekRange(week);
        this.scheduleAlarm(week, end + RETAIN_AFTER_END_MS, true);
      }
    }
  }

  private scheduleAlarm(week: string, targetMs: number, checkExisting: boolean) {
    this.alarmEnsured = true;
    const op = (checkExisting ? this.ctx.storage.getAlarm().then((existing) => (existing === null ? this.ctx.storage.setAlarm(targetMs) : undefined)) : this.ctx.storage.setAlarm(targetMs)).catch(
      (e) => {
        this.alarmEnsured = false;
        console.warn(JSON.stringify({ event: 'leaderboard_alarm_failed', week, error: String(e) }));
      },
    );
    if (typeof this.ctx.waitUntil === 'function') this.ctx.waitUntil(op);
  }
}
