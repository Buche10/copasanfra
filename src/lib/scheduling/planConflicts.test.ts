import { describe, it, expect } from 'vitest';
import { Match, Team } from '@/types';
import {
  findCourtCollisions,
  findOwnerSimultaneous,
  formatPlanConflicts,
} from './planConflicts';

function makeTeam(id: string, clubId?: string): Team {
  return {
    id,
    name: id,
    shortName: id,
    category: 'Abierta Varones',
    logo: 'shield',
    primaryColor: '#00A859',
    secondaryColor: '#0f172a',
    delegate: 'Delegado',
    phone: '0999999999',
    clubId,
  };
}

function makeMatch(
  id: string,
  date: string,
  time: string,
  stadium: string,
  homeTeamId: string,
  awayTeamId: string,
  status: Match['status'] = 'SCHEDULED'
): Match {
  return {
    id,
    category: 'Abierta Varones',
    round: 1,
    date,
    time,
    stadium,
    homeTeamId,
    awayTeamId,
    homeScore: 0,
    awayScore: 0,
    status,
    homeLineup: [],
    awayLineup: [],
    events: [],
  };
}

describe('planConflicts', () => {
  describe('findCourtCollisions', () => {
    it('detecta dos partidos en el mismo turno y cancha', () => {
      const matches = [
        makeMatch('m1', '2026-12-19', '09:05', 'Cancha 2', 't1', 't2'),
        makeMatch('m2', '2026-12-19', '09:05', 'Cancha 2', 't3', 't4'),
      ];
      expect(findCourtCollisions(matches, '2026-12-12')).toEqual([
        { date: '2026-12-19', time: '09:05', stadium: 'Cancha 2', matchIds: ['m1', 'm2'] },
      ]);
    });

    it('ignora partidos sin hora', () => {
      const matches = [
        makeMatch('m1', '2026-12-19', '', 'Cancha 2', 't1', 't2'),
        makeMatch('m2', '2026-12-19', '', 'Cancha 2', 't3', 't4'),
      ];
      expect(findCourtCollisions(matches, '2026-12-12')).toEqual([]);
    });

    it('ignora fechas anteriores a fromDate', () => {
      const matches = [
        makeMatch('m1', '2026-12-05', '09:05', 'Cancha 1', 't1', 't2'),
        makeMatch('m2', '2026-12-05', '09:05', 'Cancha 1', 't3', 't4'),
      ];
      expect(findCourtCollisions(matches, '2026-12-12')).toEqual([]);
    });

    it('ignora partidos FINISHED', () => {
      const matches = [
        makeMatch('m1', '2026-12-19', '09:05', 'Cancha 1', 't1', 't2', 'FINISHED'),
        makeMatch('m2', '2026-12-19', '09:05', 'Cancha 1', 't3', 't4', 'FINISHED'),
      ];
      expect(findCourtCollisions(matches, '2026-12-12')).toEqual([]);
    });
  });

  describe('findOwnerSimultaneous', () => {
    it('detecta dos equipos del mismo clubId a la misma hora en canchas distintas', () => {
      const teams = [
        makeTeam('t1', 'club-legal'),
        makeTeam('t2', 'club-a'),
        makeTeam('t3', 'club-legal'),
        makeTeam('t4', 'club-b'),
      ];
      const matches = [
        makeMatch('m1', '2026-12-19', '09:05', 'Cancha 1', 't1', 't2'),
        makeMatch('m2', '2026-12-19', '09:05', 'Cancha 2', 't3', 't4'),
      ];
      expect(findOwnerSimultaneous(matches, teams, '2026-12-12')).toEqual([
        { date: '2026-12-19', time: '09:05', club: 'club-legal', matchIds: ['m1', 'm2'] },
      ]);
    });

    it('no avisa si son turnos distintos', () => {
      const teams = [makeTeam('t1', 'club-legal'), makeTeam('t3', 'club-legal')];
      const matches = [
        makeMatch('m1', '2026-12-19', '09:05', 'Cancha 1', 't1', 't2'),
        makeMatch('m2', '2026-12-19', '10:10', 'Cancha 1', 't3', 't4'),
      ];
      expect(findOwnerSimultaneous(matches, teams, '2026-12-12')).toEqual([]);
    });

    it('sin clubId usa el id del equipo', () => {
      const teams = [makeTeam('eq-1'), makeTeam('eq-2'), makeTeam('eq-3')];
      const matches = [
        makeMatch('m1', '2026-12-19', '09:05', 'Cancha 1', 'eq-1', 'eq-2'),
        makeMatch('m2', '2026-12-19', '09:05', 'Cancha 2', 'eq-1', 'eq-3'),
      ];
      expect(findOwnerSimultaneous(matches, teams, '2026-12-12')).toEqual([
        { date: '2026-12-19', time: '09:05', club: 'eq-1', matchIds: ['m1', 'm2'] },
      ]);
    });
  });

  it('formatPlanConflicts genera mensajes legibles', () => {
    const teams = [makeTeam('t1', 'club-x'), makeTeam('t3', 'club-x')];
    const matches = [
      makeMatch('m1', '2026-12-19', '09:05', 'Cancha 2', 't1', 't2'),
      makeMatch('m2', '2026-12-19', '09:05', 'Cancha 2', 't3', 't4'),
    ];
    expect(formatPlanConflicts(matches, teams, '2026-12-12')).toEqual([
      '2026-12-19 09:05 Cancha 2: dos partidos en la misma cancha',
      '2026-12-19 09:05: el dueño club-x juega dos partidos a la vez',
    ]);
  });
});
