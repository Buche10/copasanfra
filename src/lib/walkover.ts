import { Match, Team, Category } from '@/types';

// Partido contra un equipo retirado del torneo: no se juega. El rival descansa y,
// para que se le den los puntos (W.O.), debe acreditar el valor de la programación.
export interface WalkoverRest {
  matchId: string;
  category: Category;
  restingTeamName: string;
  withdrawnTeamName: string;
  // El equipo sí juega otro partido esa misma fecha, así que no descansa.
  playsAnotherMatch: boolean;
}

export function walkoverRestNotice(w: WalkoverRest): string {
  const first = w.playsAnotherMatch
    ? `${w.restingTeamName} (${w.category}) sí juega esta fecha, pero su partido contra ${w.withdrawnTeamName} ` +
      'no se juega porque ese rival se retiró del torneo. '
    : `${w.restingTeamName} (${w.category}) descansa: su rival ${w.withdrawnTeamName} se retiró del torneo. `;
  return first + 'Para que se le asignen los puntos debe acreditar el valor de la programación.';
}

/**
 * Equipos que descansan por jugar contra un equipo retirado. Solo partidos
 * pendientes: si el W.O. ya se registró, los puntos ya están asignados.
 * `matches` son los partidos de una misma fecha: si el equipo tiene además un
 * partido real entre ellos, se marca `playsAnotherMatch` (no descansa).
 */
export function findWalkoverRests(matches: Match[], teams: Team[]): WalkoverRest[] {
  const byId = new Map(teams.map((t) => [t.id, t]));
  const playing = new Set<string>();
  for (const m of matches) {
    if (m.status === 'SUSPENDED') continue;
    if (byId.get(m.homeTeamId)?.withdrawn || byId.get(m.awayTeamId)?.withdrawn) continue;
    playing.add(m.homeTeamId);
    playing.add(m.awayTeamId);
  }
  return matches.flatMap((m) => {
    if (m.status !== 'SCHEDULED') return [];
    const home = byId.get(m.homeTeamId);
    const away = byId.get(m.awayTeamId);
    if (!home || !away || home.withdrawn === away.withdrawn) return [];
    const [resting, withdrawn] = home.withdrawn ? [away, home] : [home, away];
    return [
      {
        matchId: m.id,
        category: m.category,
        restingTeamName: resting.name,
        withdrawnTeamName: withdrawn.name,
        playsAnotherMatch: playing.has(resting.id),
      },
    ];
  });
}
