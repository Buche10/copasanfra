import { describe, it, expect } from 'vitest';
import { ArrangePlan } from '@/lib/scheduling/arrangeCalendar';
import { canApplyArrangePlan } from './AdminArrangeCalendar';

function makePlan(overrides: Partial<ArrangePlan> = {}): ArrangePlan {
  return {
    matches: [],
    baseMatches: [],
    startDate: '2026-12-12',
    categoriesToCreate: [],
    createdCategories: [],
    removedStaleMatches: 0,
    retimedMatches: 1,
    clearedMatches: 0,
    overCapacityDates: [],
    warnings: [],
    conflicts: [],
    ...overrides,
  };
}

describe('canApplyArrangePlan', () => {
  it('habilita Aplicar cuando hay cambios y no hay choques ni sobrecupo', () => {
    expect(canApplyArrangePlan(makePlan(), true, false)).toBe(true);
  });

  it('deshabilita Aplicar cuando plan.conflicts no esta vacio', () => {
    const plan = makePlan({
      conflicts: ['2026-12-19 09:05 Cancha 2: dos partidos en la misma cancha'],
    });
    expect(canApplyArrangePlan(plan, true, false)).toBe(false);
  });

  it('deshabilita Aplicar cuando hay sobrecupo, sin cambios o aplicando', () => {
    expect(canApplyArrangePlan(makePlan({ overCapacityDates: [{ date: '2026-12-19', matches: 19, capacity: 18 }] }), true, false)).toBe(false);
    expect(canApplyArrangePlan(makePlan({ retimedMatches: 0 }), true, false)).toBe(false);
    expect(canApplyArrangePlan(makePlan(), true, true)).toBe(false);
    expect(canApplyArrangePlan(null, true, false)).toBe(false);
  });
});
