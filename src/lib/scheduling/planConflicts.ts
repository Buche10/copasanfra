import { Match, Team } from '@/types';

export interface CourtCollision {
  date: string;
  time: string;
  stadium: string;
  matchIds: string[];
}

export interface OwnerSimultaneous {
  date: string;
  time: string;
  club: string;
  matchIds: string[];
}

export function findCourtCollisions(
  matches: Match[],
  fromDate: string
): CourtCollision[] {
  const bySlot = new Map<string, CourtCollision>();

  for (const m of matches) {
    if (m.status !== 'SCHEDULED' || m.date < fromDate || !m.time || !m.stadium) {
      continue;
    }
    const key = `${m.date}|${m.time}|${m.stadium}`;
    const existing = bySlot.get(key);
    if (existing) {
      existing.matchIds.push(m.id);
    } else {
      bySlot.set(key, {
        date: m.date,
        time: m.time,
        stadium: m.stadium,
        matchIds: [m.id],
      });
    }
  }

  return [...bySlot.values()].filter((c) => c.matchIds.length >= 2);
}

export function findOwnerSimultaneous(
  matches: Match[],
  teams: Team[],
  fromDate: string
): OwnerSimultaneous[] {
  const clubOf = new Map(teams.map((t) => [t.id, t.clubId || t.id]));
  const byOwnerTime = new Map<string, OwnerSimultaneous>();

  const record = (date: string, time: string, club: string, matchId: string) => {
    if (!club) return;
    const key = `${date}|${time}|${club}`;
    const existing = byOwnerTime.get(key);
    if (existing) {
      if (!existing.matchIds.includes(matchId)) existing.matchIds.push(matchId);
    } else {
      byOwnerTime.set(key, { date, time, club, matchIds: [matchId] });
    }
  };

  for (const m of matches) {
    if (m.status !== 'SCHEDULED' || m.date < fromDate || !m.time) {
      continue;
    }
    const homeClub = m.homeTeamId ? clubOf.get(m.homeTeamId) ?? m.homeTeamId : '';
    const awayClub = m.awayTeamId ? clubOf.get(m.awayTeamId) ?? m.awayTeamId : '';
    record(m.date, m.time, homeClub, m.id);
    record(m.date, m.time, awayClub, m.id);
  }

  return [...byOwnerTime.values()].filter((o) => o.matchIds.length >= 2);
}

export function formatPlanConflicts(
  matches: Match[],
  teams: Team[],
  fromDate: string
): string[] {
  const courtMsgs = findCourtCollisions(matches, fromDate).map((c) => {
    const countText =
      c.matchIds.length === 2
        ? 'dos partidos en la misma cancha'
        : `${c.matchIds.length} partidos en la misma cancha`;
    return `${c.date} ${c.time} ${c.stadium}: ${countText}`;
  });
  const ownerMsgs = findOwnerSimultaneous(matches, teams, fromDate).map((o) => {
    const countText =
      o.matchIds.length === 2
        ? 'juega dos partidos a la vez'
        : `juega ${o.matchIds.length} partidos a la vez`;
    return `${o.date} ${o.time}: el dueño ${o.club} ${countText}`;
  });
  return [...courtMsgs, ...ownerMsgs];
}
