import { describe, it, expect } from 'vitest';
import { Category, Match, MatchEvent, Team } from '@/types';
import { calculateStandings } from './store';

const CATEGORY: Category = 'Abierta Varones';

function makeTeam(id: string, name = id): Team {
  return {
    id,
    name,
    shortName: name.slice(0, 6),
    category: CATEGORY,
    logo: 'shield',
    primaryColor: '#00A859',
    secondaryColor: '#0f172a',
    delegate: 'Delegado',
    phone: '0999999999',
  };
}

function makeMatch(
  id: string,
  homeTeamId: string,
  awayTeamId: string,
  homeScore: number,
  awayScore: number,
  events: MatchEvent[] = []
): Match {
  return {
    id,
    category: CATEGORY,
    round: 1,
    date: '2026-10-03',
    time: '08:00',
    stadium: 'Cancha 1',
    homeTeamId,
    awayTeamId,
    homeScore,
    awayScore,
    status: 'FINISHED',
    homeLineup: [],
    awayLineup: [],
    events,
    refereeSigned: true,
  };
}

function idsInOrder(teams: Team[], matches: Match[]): string[] {
  return calculateStandings(teams, matches, CATEGORY).map((st) => st.teamId);
}

describe('calculateStandings: orden de desempate', () => {
  it('con los mismos puntos va arriba el de mejor diferencia de goles aunque haya perdido el enfrentamiento directo', () => {
    const teams = [makeTeam('a'), makeTeam('b'), makeTeam('c')];
    const matches = [
      makeMatch('m1', 'a', 'b', 0, 1),
      makeMatch('m2', 'c', 'a', 0, 5),
      makeMatch('m3', 'c', 'b', 3, 0),
    ];

    expect(idsInOrder(teams, matches)).toEqual(['a', 'c', 'b']);
  });

  it('con los mismos puntos y diferencia de goles va arriba el de mas goles a favor aunque haya perdido el enfrentamiento directo', () => {
    const teams = [makeTeam('a'), makeTeam('b'), makeTeam('c'), makeTeam('d')];
    const matches = [
      makeMatch('m1', 'a', 'b', 0, 1),
      makeMatch('m2', 'a', 'c', 2, 1),
      makeMatch('m3', 'd', 'b', 1, 0),
    ];
    const order = idsInOrder(teams, matches);

    expect(order.indexOf('a')).toBeLessThan(order.indexOf('b'));
    expect(order[0]).toBe('d');
  });

  it('con los mismos puntos, diferencia de goles y goles a favor decide el enfrentamiento directo', () => {
    const teams = [makeTeam('a'), makeTeam('b'), makeTeam('c'), makeTeam('d')];
    const matches = [
      makeMatch('m1', 'b', 'a', 0, 1),
      makeMatch('m2', 'c', 'a', 1, 0),
      makeMatch('m3', 'b', 'd', 1, 0),
    ];

    expect(idsInOrder(teams, matches)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('con tres equipos empatados en puntos, diferencia de goles y goles a favor ordena por los puntos de la mini-liga', () => {
    const teams = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => makeTeam(id));
    const matches = [
      makeMatch('m1', 'a', 'b', 1, 0),
      makeMatch('m2', 'a', 'c', 0, 0),
      makeMatch('m3', 'b', 'c', 1, 0),
      makeMatch('m4', 'd', 'a', 2, 1),
      makeMatch('m5', 'b', 'e', 1, 1),
      makeMatch('m6', 'c', 'f', 2, 1),
    ];
    const order = idsInOrder(teams, matches);

    expect(order.slice(0, 3)).toEqual(['a', 'b', 'c']);
  });

  it('con tres equipos empatados en la mini-liga ordena por la diferencia de goles del enfrentamiento directo', () => {
    const teams = ['a', 'b', 'c', 'x', 'y', 'z', 'w', 'u', 'v'].map((id) => makeTeam(id));
    const matches = [
      makeMatch('m1', 'a', 'b', 3, 1),
      makeMatch('m2', 'b', 'c', 2, 1),
      makeMatch('m3', 'c', 'a', 1, 0),
      makeMatch('m4', 'a', 'x', 1, 0),
      makeMatch('m5', 'y', 'a', 2, 2),
      makeMatch('m6', 'b', 'z', 3, 0),
      makeMatch('m7', 'b', 'w', 0, 0),
      makeMatch('m8', 'c', 'u', 2, 0),
      makeMatch('m9', 'c', 'v', 2, 2),
    ];
    const order = idsInOrder(teams, matches);

    expect(order.slice(0, 3)).toEqual(['a', 'c', 'b']);
  });

  it('si persiste el empate incluido el enfrentamiento directo decide Fair Play: menos tarjetas va arriba', () => {
    const teams = [makeTeam('a'), makeTeam('b'), makeTeam('c')];
    const yellowForA: MatchEvent = {
      id: 'ev1',
      matchId: 'm1',
      minute: 20,
      type: 'YELLOW_CARD',
      teamId: 'a',
      playerId: 'p-a',
    };
    const redForC: MatchEvent = {
      id: 'ev2',
      matchId: 'm3',
      minute: 30,
      type: 'RED_CARD',
      teamId: 'c',
      playerId: 'p-c',
    };
    const matches = [
      makeMatch('m1', 'a', 'b', 1, 1, [yellowForA]),
      makeMatch('m2', 'a', 'c', 2, 0),
      makeMatch('m3', 'b', 'c', 2, 0, [redForC]),
    ];

    expect(idsInOrder(teams, matches)).toEqual(['b', 'a', 'c']);
  });

  it('un equipo con mas puntos sigue arriba aunque tenga peor diferencia de goles', () => {
    const teams = ['a', 'b', 'c', 'd', 'e'].map((id) => makeTeam(id));
    const matches = [
      makeMatch('m1', 'a', 'c', 1, 0),
      makeMatch('m2', 'a', 'd', 1, 0),
      makeMatch('m3', 'b', 'e', 10, 0),
    ];
    const order = idsInOrder(teams, matches);

    expect(order.indexOf('a')).toBeLessThan(order.indexOf('b'));
    expect(order[0]).toBe('a');
  });

  it('no muta los equipos ni los partidos recibidos', () => {
    const teams = [makeTeam('a'), makeTeam('b'), makeTeam('c')];
    const matches = [
      makeMatch('m1', 'b', 'a', 1, 0),
      makeMatch('m2', 'a', 'c', 5, 0),
      makeMatch('m3', 'c', 'b', 3, 0),
    ];
    const snapshot = JSON.stringify({ teams, matches });

    calculateStandings(teams, matches, CATEGORY);

    expect(JSON.stringify({ teams, matches })).toBe(snapshot);
  });
});

describe('calculateStandings: equipos retirados', () => {
  it('un retirado va al final aunque tenga mas puntos, y queda marcado', () => {
    const teams = [{ ...makeTeam('a'), withdrawn: true }, makeTeam('b'), makeTeam('c')];
    const matches = [
      makeMatch('m1', 'a', 'b', 3, 0),
      makeMatch('m2', 'a', 'c', 3, 0),
      makeMatch('m3', 'b', 'c', 1, 0),
    ];
    const standings = calculateStandings(teams, matches, CATEGORY);

    expect(standings.map((st) => st.teamId)).toEqual(['b', 'c', 'a']);
    expect(standings.map((st) => !!st.withdrawn)).toEqual([false, false, true]);
    // Sus puntos se siguen mostrando tal cual
    expect(standings[2].pts).toBe(6);
  });

  it('los activos conservan su orden de desempate y los retirados se ordenan entre ellos', () => {
    const teams = [
      { ...makeTeam('a'), withdrawn: true },
      { ...makeTeam('b'), withdrawn: true },
      makeTeam('c'),
      makeTeam('d'),
    ];
    const matches = [
      makeMatch('m1', 'b', 'a', 2, 0),
      makeMatch('m2', 'd', 'c', 1, 0),
    ];

    expect(idsInOrder(teams, matches)).toEqual(['d', 'c', 'b', 'a']);
  });
});
