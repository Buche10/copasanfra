import { Match, Team, Player, Category, CANCHAS, MATCH_TIME_SLOTS } from '@/types';
import { scheduleMatchday, UnscheduledMatch, MAX_OWNER_FREE_SLOTS } from './matchday';
import { buildSharedPlayerPairs } from './sharedPlayers';
import { getTimeSlotIndex } from './timeSlots';
import { buildSlotHistory, addToHistory, SlotHistory } from './fairness';
import { generateRandomFixture, isDoubleRoundRobin } from '../fixtureGenerator';
import { recomputePlayoffs } from '../playoffs';
import { findCategoriesToComplete, completeCategoryMatches } from './completeCategory';
import { formatPlanConflicts } from './planConflicts';

export interface ArrangeInput {
  matches: Match[];
  teams: Team[];
  players: Player[];
  activeCategories: Category[];
  today: string;
  rng?: () => number;
}

export interface ArrangePlan {
  matches: Match[];
  baseMatches: Match[];
  startDate: string;
  categoriesToCreate: Category[];
  createdCategories: { category: Category; rounds: number; firstDate: string; matches: number; reason: string }[];
  removedStaleMatches: number;
  retimedMatches: number;
  clearedMatches: number;
  overCapacityDates: { date: string; matches: number; capacity: number }[];
  warnings: string[];
  conflicts: string[];
}

/**
 * Calcula el proximo sabado a partir de una fecha local (YYYY-MM-DD).
 * Si today es sabado y aun no tiene partidos jugados ni en juego, devuelve today.
 * En cualquier otro caso, devuelve el primer sabado estrictamente posterior.
 */
export function nextSaturday(today: string, matches?: Match[]): string {
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const dayOfWeek = date.getDay();

  if (dayOfWeek === 6) {
    const hasPlayedToday = matches?.some(
      (match) =>
        match.date === today &&
        (match.status === 'FINISHED' || match.status === 'IN_PROGRESS')
    );
    if (!hasPlayedToday) {
      return today;
    }
  }

  const daysToAdd = ((6 - dayOfWeek + 7) % 7) || 7;
  const target = new Date(y, m - 1, d + daysToAdd);
  const ty = target.getFullYear();
  const tm = String(target.getMonth() + 1).padStart(2, '0');
  const td = String(target.getDate()).padStart(2, '0');
  return `${ty}-${tm}-${td}`;
}

function describeTeamMismatch(catTeams: Team[], regularMatches: Match[]): string | null {
  const teamIds = new Set(catTeams.map((t) => t.id));
  const hasForeignTeam = regularMatches.some(
    (m) => !teamIds.has(m.homeTeamId) || !teamIds.has(m.awayTeamId)
  );
  if (hasForeignTeam) return 'tiene partidos de equipos que ya no están en la categoría';

  const teamsInMatches = new Set(regularMatches.flatMap((m) => [m.homeTeamId, m.awayTeamId]));
  const missing = catTeams.filter((t) => !teamsInMatches.has(t.id));
  if (missing.length > 0) return `hay equipos sin partidos (${missing.map((t) => t.name).join(', ')})`;
  return null;
}

// Estructura esperada de un todos contra todos: con n par, n-1 jornadas; con n
// impar, n jornadas (un equipo descansa). En ambos casos floor(n/2) partidos por
// jornada. Doble vuelta duplica las jornadas.
function describeRoundStructureMismatch(cat: Category, n: number, regularMatches: Match[]): string | null {
  const roundsPerLeg = n % 2 === 0 ? n - 1 : n;
  const expectedRounds = isDoubleRoundRobin(cat) ? roundsPerLeg * 2 : roundsPerLeg;
  const perRound = Math.floor(n / 2);
  const expected = `con ${n} equipos deben ser ${expectedRounds} jornadas de ${perRound} partido${perRound === 1 ? '' : 's'}`;

  const byRound = new Map<number, Match[]>();
  regularMatches.forEach((m) => byRound.set(m.round, [...(byRound.get(m.round) ?? []), m]));

  const badRounds = [...byRound.values()].filter((ms) => ms.length !== perRound).length;
  if (byRound.size !== expectedRounds || badRounds > 0) {
    return `el calendario tiene ${byRound.size} jornadas (${badRounds} con un número de partidos incorrecto), pero ${expected}`;
  }

  const repeatsTeam = [...byRound.values()].some((ms) => {
    const ids = ms.flatMap((m) => [m.homeTeamId, m.awayTeamId]);
    return new Set(ids).size !== ids.length;
  });
  if (repeatsTeam) return 'hay equipos que juegan dos veces en la misma jornada';
  return null;
}

function describeCalendarMismatch(cat: Category, catTeams: Team[], catMatches: Match[]): string | null {
  if (catMatches.length === 0) return null;
  const regularMatches = catMatches.filter((m) => !m.isPlayoff);

  const teamProblem = describeTeamMismatch(catTeams, regularMatches);
  if (teamProblem) return teamProblem;

  const n = catTeams.length;
  const expectedMatches = isDoubleRoundRobin(cat) ? n * (n - 1) : (n * (n - 1)) / 2;
  if (regularMatches.length !== expectedMatches) {
    return `tiene ${regularMatches.length} partidos de fase regular y con ${n} equipos deben ser ${expectedMatches}`;
  }

  return describeRoundStructureMismatch(cat, n, regularMatches);
}

// Para una categoría ya empezada solo importa que estén todos los cruces y nadie
// juegue dos veces en una jornada: al completarla con un equipo nuevo las
// jornadas que quedan pueden tener menos partidos, y eso es correcto.
function describeStartedCategoryMismatch(cat: Category, catTeams: Team[], catMatches: Match[]): string | null {
  const regularMatches = catMatches.filter((m) => !m.isPlayoff);
  const teamProblem = describeTeamMismatch(catTeams, regularMatches);
  if (teamProblem) return teamProblem;

  const n = catTeams.length;
  const expectedMatches = isDoubleRoundRobin(cat) ? n * (n - 1) : (n * (n - 1)) / 2;
  if (regularMatches.length !== expectedMatches) {
    return `tiene ${regularMatches.length} partidos de fase regular y con ${n} equipos deben ser ${expectedMatches}`;
  }

  const byRound = new Map<number, string[]>();
  regularMatches.forEach((m) => byRound.set(m.round, [...(byRound.get(m.round) ?? []), m.homeTeamId, m.awayTeamId]));
  const repeats = [...byRound.values()].some((ids) => new Set(ids).size !== ids.length);
  return repeats ? 'hay equipos que juegan dos veces en la misma jornada' : null;
}

export function findCategoriesToCreate(
  activeCategories: Category[],
  teams: Team[],
  matches: Match[],
  nextSat: string
): { category: Category; reason: string }[] {
  const result: { category: Category; reason: string }[] = [];

  for (const cat of activeCategories) {
    const catTeams = teams.filter((t) => t.category === cat);
    if (catTeams.length < 2) continue;

    const catMatches = matches.filter((m) => m.category === cat);
    const hasPlayed = catMatches.some(
      (m) => m.status === 'FINISHED' || m.status === 'IN_PROGRESS'
    );
    const mismatch = describeCalendarMismatch(cat, catTeams, catMatches);

    if (hasPlayed) continue;

    if (catMatches.length === 0) {
      result.push({ category: cat, reason: `sin partidos; se genera desde el ${nextSat}` });
      continue;
    }

    if (catMatches.some((m) => m.date < nextSat)) {
      result.push({ category: cat, reason: `partidos sin jugar en fechas pasadas; se regenera desde el ${nextSat}` });
      continue;
    }

    if (mismatch) {
      result.push({ category: cat, reason: `${mismatch}; se regenera desde el ${nextSat}` });
      continue;
    }
  }

  return result;
}

interface GenerateCategoryResult {
  matches: Match[];
  rounds: number;
  firstDate: string;
}

function generateNewCategoryMatches(
  cat: Category,
  catTeams: Team[],
  players: Player[],
  nextSat: string,
  existingIds: Set<string>,
  rng?: () => number
): GenerateCategoryResult {
  const raw = generateRandomFixture(catTeams, undefined, players, { rng, startDate: nextSat });
  let rounds = 0;
  let firstDate = nextSat;

  const matches = raw.map((m, idx) => {
    rounds = Math.max(rounds, m.round);
    if (!firstDate || m.date < firstDate) firstDate = m.date;

    let id = m.id;
    if (existingIds.has(id)) {
      const slug = cat.toLowerCase().replace(/[^a-z0-9]/g, '');
      id = `m-${slug}-${idx + 100}-${Date.now().toString(36)}`;
    }
    existingIds.add(id);
    return { ...m, id };
  });

  return { matches, rounds, firstDate };
}

// Equipos retirados del torneo: sus partidos se quedan (el rival recibe los
// puntos por W.O. al pagar la programación) pero no ocupan hora ni cancha.
export function findWithdrawnTeamIds(teams: Team[]): Set<string> {
  return new Set(teams.filter((t) => t.withdrawn).map((t) => t.id));
}

export function isWithdrawnMatch(m: Match, withdrawn: ReadonlySet<string>): boolean {
  return withdrawn.has(m.homeTeamId) || withdrawn.has(m.awayTeamId);
}

function clearUnplayableFutureMatches(
  matches: Match[],
  activeSet: Set<Category>,
  withdrawn: ReadonlySet<string>,
  nextSat: string
): { matches: Match[]; clearedCount: number } {
  let clearedCount = 0;
  const result = matches.map((m) => {
    const unplayable =
      (m.playoffStage !== 'GRUPOS' && !activeSet.has(m.category)) || isWithdrawnMatch(m, withdrawn);
    if (unplayable && m.date >= nextSat && m.status === 'SCHEDULED') {
      if (m.time !== '' || m.stadium !== '') {
        clearedCount += 1;
        return { ...m, time: '', stadium: '' };
      }
    }
    return m;
  });
  return { matches: result, clearedCount };
}

interface ScheduleDayResult {
  dayMatches: Match[];
  retimed: number;
  newHistory: SlotHistory;
}

function scheduleActiveDayMatches(
  activeMs: Match[],
  clubOf: Map<string, string>,
  sharedPairs: ReadonlySet<string>,
  history: SlotHistory,
  rng?: () => number
): ScheduleDayResult {
  const unsched: UnscheduledMatch[] = activeMs.map((m) => ({
    category: m.category,
    round: m.round,
    homeTeamId: m.homeTeamId,
    awayTeamId: m.awayTeamId,
    isPlayoff: m.isPlayoff,
    playoffStage: m.playoffStage,
    bracketSlot: m.bracketSlot,
  }));

  const placements = scheduleMatchday(
    unsched,
    clubOf,
    MATCH_TIME_SLOTS.length,
    CANCHAS.length,
    { history, sharedPairs, rng }
  );

  const slotOf = new Map<UnscheduledMatch, { time: string; stadium: string }>();
  const infos: { homeTeamId: string; awayTeamId: string; slotIndex: number }[] = [];

  placements.forEach((p) => {
    slotOf.set(p.match, { time: MATCH_TIME_SLOTS[p.slotIndex], stadium: CANCHAS[p.canchaIndex] });
    infos.push({ homeTeamId: p.match.homeTeamId, awayTeamId: p.match.awayTeamId, slotIndex: p.slotIndex });
  });

  let retimed = 0;
  const dayMatches = activeMs.map((m, i) => {
    const pos = slotOf.get(unsched[i]);
    if (!pos) return m;
    if (m.time !== pos.time || m.stadium !== pos.stadium) retimed += 1;
    return { ...m, time: pos.time, stadium: pos.stadium };
  });

  const newHistory = addToHistory(history, infos, MATCH_TIME_SLOTS.length);
  return { dayMatches, retimed, newHistory };
}

function findWarnings(teams: Team[], matches: Match[], activeSet: Set<Category>): string[] {
  const playing = new Set<string>();
  matches.forEach((m) => {
    if (m.homeTeamId) playing.add(m.homeTeamId);
    if (m.awayTeamId) playing.add(m.awayTeamId);
  });

  const warnings: string[] = [];
  teams.forEach((t) => {
    if (activeSet.has(t.category) && !playing.has(t.id)) {
      warnings.push(`El equipo "${t.name}" (${t.category}) no tiene ningún partido programado.`);
    }
  });

  activeSet.forEach((cat) => {
    const catTeams = teams.filter((t) => t.category === cat);
    if (catTeams.length < 2) return;
    const catMatches = matches.filter((m) => m.category === cat);
    const hasPlayed = catMatches.some((m) => m.status === 'FINISHED' || m.status === 'IN_PROGRESS');
    const mismatch = hasPlayed ? describeStartedCategoryMismatch(cat, catTeams, catMatches) : null;
    if (mismatch) {
      warnings.push(`${cat}: ${mismatch}, pero ya tiene partidos jugados; revísalo a mano`);
    }
  });

  return warnings;
}

export interface OwnerGapViolation {
  date: string;
  club: string;
  fromTime: string;
  toTime: string;
  freeSlots: number;
}

export function findOwnerGapViolations(
  matches: Match[],
  teams: Team[],
  maxFree = MAX_OWNER_FREE_SLOTS
): OwnerGapViolation[] {
  const clubOf = new Map<string, string>();
  teams.forEach((t) => clubOf.set(t.id, t.clubId || t.id));

  const byDate = new Map<string, Match[]>();
  for (const m of matches) {
    if (!m.date || !m.time) continue;
    const arr = byDate.get(m.date) ?? [];
    arr.push(m);
    byDate.set(m.date, arr);
  }

  const violations: OwnerGapViolation[] = [];

  for (const [date, dayMatches] of byDate.entries()) {
    const clubMatches = new Map<string, Match[]>();
    for (const m of dayMatches) {
      const c1 = clubOf.get(m.homeTeamId) ?? m.homeTeamId;
      const c2 = clubOf.get(m.awayTeamId) ?? m.awayTeamId;
      const uniqueClubs = new Set([c1, c2]);
      for (const club of uniqueClubs) {
        const list = clubMatches.get(club) ?? [];
        list.push(m);
        clubMatches.set(club, list);
      }
    }

    for (const [club, ms] of clubMatches.entries()) {
      if (ms.length <= 1) continue;
      const withSlot = ms
        .map((m) => ({ match: m, slotIndex: getTimeSlotIndex(m.time) }))
        .filter((item) => item.slotIndex !== -1)
        .sort((a, b) => a.slotIndex - b.slotIndex);

      for (let i = 1; i < withSlot.length; i++) {
        const prev = withSlot[i - 1];
        const curr = withSlot[i];
        const freeSlots = curr.slotIndex - prev.slotIndex - 1;
        if (freeSlots > maxFree) {
          violations.push({
            date,
            club,
            fromTime: prev.match.time,
            toTime: curr.match.time,
            freeSlots,
          });
        }
      }
    }
  }

  return violations;
}

export interface UnfilledCourtDay {
  date: string;
  usedSlots: number;
  minSlots: number;
  emptyCells: number;
  lastSlot: number;
}

function slotCountsByDate(matches: Match[]): Map<string, number[]> {
  const byDate = new Map<string, number[]>();
  for (const m of matches) {
    const slot = getTimeSlotIndex(m.time);
    if (!m.date || slot === -1) continue;
    const prev = byDate.get(m.date) ?? [];
    byDate.set(m.date, [...prev, slot]);
  }
  return byDate;
}

/**
 * Detecta fechas que usan mas turnos de los necesarios o dejan canchas vacias
 * antes del ultimo turno usado. Ignora partidos sin hora.
 */
export function findUnfilledCourtDays(matches: Match[], fieldsPerSlot: number): UnfilledCourtDay[] {
  const result: UnfilledCourtDay[] = [];
  for (const [date, slots] of slotCountsByDate(matches).entries()) {
    const perSlot = new Map<number, number>();
    slots.forEach((s) => perSlot.set(s, (perSlot.get(s) ?? 0) + 1));
    const lastSlot = Math.max(...slots);
    const minSlots = Math.ceil(slots.length / fieldsPerSlot);
    let emptyCells = 0;
    for (let s = 0; s < lastSlot; s++) {
      emptyCells += Math.max(0, fieldsPerSlot - (perSlot.get(s) ?? 0));
    }
    const usedSlots = perSlot.size;
    if (usedSlots > minSlots || emptyCells > 0) {
      result.push({ date, usedSlots, minSlots, emptyCells, lastSlot });
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

function describeUnfilledCourtDay(d: UnfilledCourtDay): string {
  const expectedLast = MATCH_TIME_SLOTS[d.minSlots - 1] ?? MATCH_TIME_SLOTS[MATCH_TIME_SLOTS.length - 1];
  const actualLast = MATCH_TIME_SLOTS[d.lastSlot] ?? MATCH_TIME_SLOTS[MATCH_TIME_SLOTS.length - 1];
  const empty = d.emptyCells === 1 ? '1 cancha vacía' : `${d.emptyCells} canchas vacías`;
  return (
    `${d.date}: se usaron ${d.usedSlots} turnos (mínimo ${d.minSlots}) con ${empty}; ` +
    `el último partido empieza a las ${actualLast} en vez de las ${expectedLast}`
  );
}

export function hasPlayableGroupMatches(
  dayMatches: Match[],
  withdrawn: ReadonlySet<string>
): boolean {
  return dayMatches.some(
    (m) =>
      m.playoffStage === 'GRUPOS' &&
      m.status === 'SCHEDULED' &&
      m.time !== '' &&
      !isWithdrawnMatch(m, withdrawn)
  );
}

function describeGroupDateNotice(
  date: string,
  dayMatches: Match[],
  activeSet: Set<Category>,
  withdrawn: ReadonlySet<string>
): string {
  const missingTime = dayMatches.filter(
    (m) =>
      m.status === 'SCHEDULED' &&
      activeSet.has(m.category) &&
      !isWithdrawnMatch(m, withdrawn) &&
      m.time === ''
  ).length;
  if (missingTime > 0) {
    return `${date}: no se reacomodó porque tiene partidos de fase de grupos; hay ${missingTime} partido(s) sin hora que debes programar a mano`;
  }
  return `${date}: se mantiene como está porque tiene partidos de fase de grupos`;
}

function processFutureDates(
  allDates: string[],
  byDate: Map<string, Match[]>,
  nextSat: string,
  activeSet: Set<Category>,
  withdrawn: ReadonlySet<string>,
  clubOf: Map<string, string>,
  sharedPairs: ReadonlySet<string>,
  initialHistory: SlotHistory,
  rng?: () => number
) {
  let history = initialHistory;
  let retimedMatches = 0;
  const overCapacityDates: { date: string; matches: number; capacity: number }[] = [];
  const maxCapacity = MATCH_TIME_SLOTS.length * CANCHAS.length;
  const processedMatches: Match[] = [];
  const scheduledDates: string[] = [];
  const groupWarnings: string[] = [];

  for (const date of allDates) {
    const dayMatches = byDate.get(date) ?? [];
    // Un W.O. ya registrado contra un equipo retirado no congela la fecha.
    const isUntouched =
      date < nextSat || dayMatches.some((m) => m.status !== 'SCHEDULED' && !isWithdrawnMatch(m, withdrawn));

    if (isUntouched) {
      dayMatches.forEach((m) => processedMatches.push(m));
      continue;
    }

    if (hasPlayableGroupMatches(dayMatches, withdrawn)) {
      dayMatches.forEach((m) => processedMatches.push(m));
      groupWarnings.push(describeGroupDateNotice(date, dayMatches, activeSet, withdrawn));
      continue;
    }

    const isPlayable = (m: Match) =>
      m.playoffStage !== 'GRUPOS' && activeSet.has(m.category) && !isWithdrawnMatch(m, withdrawn);
    const activeMs = dayMatches.filter(isPlayable);
    const inactiveMs = dayMatches.filter((m) => !isPlayable(m));

    if (activeMs.length > maxCapacity) {
      overCapacityDates.push({ date, matches: activeMs.length, capacity: maxCapacity });
      dayMatches.forEach((m) => processedMatches.push(m));
      continue;
    }

    if (activeMs.length === 0) {
      dayMatches.forEach((m) => processedMatches.push(m));
      continue;
    }

    const res = scheduleActiveDayMatches(activeMs, clubOf, sharedPairs, history, rng);
    retimedMatches += res.retimed;
    history = res.newHistory;
    scheduledDates.push(date);
    res.dayMatches.forEach((m) => processedMatches.push(m));
    inactiveMs.forEach((m) => processedMatches.push(m));
  }

  return { processedMatches, retimedMatches, overCapacityDates, scheduledDates, groupWarnings };
}

function replaceCreatedCategories(
  toCreate: { category: Category; reason: string }[],
  inputMatches: Match[],
  teams: Team[],
  players: Player[],
  nextSat: string,
  rng?: () => number
) {
  const staleToRemove = new Set(toCreate.map((c) => c.category));
  const removedStaleMatches = inputMatches.filter((m) => staleToRemove.has(m.category)).length;
  let currentMatches = inputMatches.filter((m) => !staleToRemove.has(m.category));

  const existingIds = new Set(currentMatches.map((m) => m.id));
  const createdCategories: ArrangePlan['createdCategories'] = [];

  for (const { category: cat, reason } of toCreate) {
    const catTeams = teams.filter((t) => t.category === cat);
    const gen = generateNewCategoryMatches(cat, catTeams, players, nextSat, existingIds, rng);
    createdCategories.push({
      category: cat,
      rounds: gen.rounds,
      firstDate: gen.firstDate,
      matches: gen.matches.length,
      reason,
    });
    currentMatches = [...currentMatches, ...gen.matches];
  }

  return { currentMatches, createdCategories, removedStaleMatches };
}

// Categorías que ya empezaron y a las que les faltan cruces (p. ej. un equipo
// inscrito a mitad de temporada): se completan sin tocar lo jugado.
function completeStartedCategories(
  activeCategories: Category[],
  inputMatches: Match[],
  teams: Team[],
  nextSat: string
) {
  let currentMatches = inputMatches;
  const completedCategories: ArrangePlan['createdCategories'] = [];
  const existingIds = new Set(inputMatches.map((m) => m.id));

  for (const c of findCategoriesToComplete(activeCategories, teams, inputMatches, nextSat)) {
    const cat = c.category;
    const catTeams = teams.filter((t) => t.category === cat);
    const catMatches = currentMatches.filter((m) => m.category === cat);
    const res = completeCategoryMatches(cat, catTeams, catMatches, nextSat, existingIds);
    currentMatches = [...currentMatches.filter((m) => m.category !== cat), ...res.matches];

    const why: string[] = [];
    if (c.newTeams.length > 0) why.push(`equipo nuevo: ${c.newTeams.map((t) => t.name).join(', ')}`);
    else if (c.missingMatches > 0) why.push('faltaban cruces');
    if (c.postponedRounds.length > 0) {
      why.push(`no se jugó la jornada ${c.postponedRounds.join(', ')}`);
    }
    if (c.falseLiveMatches > 0) {
      why.push(`${c.falseLiveMatches} partidos de fechas futuras estaban "en vivo" sin goles; vuelven a Por Jugar`);
    }
    const added = c.missingMatches > 0 ? `se agregan ${c.missingMatches} partidos y ` : '';
    completedCategories.push({
      category: cat,
      rounds: res.rounds,
      firstDate: res.firstDate,
      matches: res.matches.filter((m) => !m.isPlayoff && m.status === 'SCHEDULED' && m.date >= nextSat).length,
      reason: `ya empezó (${why.join('; ')}); ${added}se reprograman los pendientes desde el ${nextSat} sin tocar lo jugado`,
    });
  }

  return { currentMatches, completedCategories };
}

function prepareSchedulingContext(teams: Team[], players: Player[], matches: Match[], nextSat: string) {
  const clubOf = new Map<string, string>();
  teams.forEach((t) => clubOf.set(t.id, t.clubId || t.id));
  const sharedPairs = buildSharedPlayerPairs(players);
  const history = buildSlotHistory(matches.filter((m) => m.date < nextSat), MATCH_TIME_SLOTS.length);

  const byDate = new Map<string, Match[]>();
  matches.forEach((m) => {
    const arr = byDate.get(m.date) ?? [];
    arr.push(m);
    byDate.set(m.date, arr);
  });

  return { clubOf, sharedPairs, history, byDate };
}

/**
 * Planifica el acomodo general del calendario segun las categorias activas.
 */
export function planCalendarArrangement(input: ArrangeInput): ArrangePlan {
  const activeSet = new Set(input.activeCategories);
  const nextSat = nextSaturday(input.today, input.matches);
  const toCreate = findCategoriesToCreate(input.activeCategories, input.teams, input.matches, nextSat);

  const init = replaceCreatedCategories(toCreate, input.matches, input.teams, input.players, nextSat, input.rng);
  const completed = completeStartedCategories(input.activeCategories, init.currentMatches, input.teams, nextSat);
  const createdCategories = [...init.createdCategories, ...completed.completedCategories];
  const withdrawn = findWithdrawnTeamIds(input.teams);
  const clearedRes = clearUnplayableFutureMatches(completed.currentMatches, activeSet, withdrawn, nextSat);
  const matchesToSchedule = clearedRes.matches;

  const { clubOf, sharedPairs, history, byDate } = prepareSchedulingContext(
    input.teams,
    input.players,
    matchesToSchedule,
    nextSat
  );

  const futureRes = processFutureDates(
    [...byDate.keys()].sort(),
    byDate,
    nextSat,
    activeSet,
    withdrawn,
    clubOf,
    sharedPairs,
    history,
    input.rng
  );

  const finalMatches = recomputePlayoffs(futureRes.processedMatches, input.teams);
  const warnings = [...findWarnings(input.teams, finalMatches, activeSet), ...futureRes.groupWarnings];
  const conflicts = formatPlanConflicts(finalMatches, input.teams, nextSat);

  const ownerViolations = findOwnerGapViolations(
    finalMatches.filter((m) => m.date >= nextSat && m.status === 'SCHEDULED'),
    input.teams,
    MAX_OWNER_FREE_SLOTS
  );
  ownerViolations.forEach((v) => {
    warnings.push(
      `${v.date}: el dueño ${v.club} tiene ${v.freeSlots} turnos libres entre ${v.fromTime} y ${v.toTime} (no se pudo dejar en máximo ${MAX_OWNER_FREE_SLOTS})`
    );
  });
  const scheduledDates = new Set(futureRes.scheduledDates);
  const scheduledMatches = finalMatches.filter(
    (m) => scheduledDates.has(m.date) && activeSet.has(m.category) && !isWithdrawnMatch(m, withdrawn)
  );
  findUnfilledCourtDays(scheduledMatches, CANCHAS.length).forEach((d) => {
    warnings.push(describeUnfilledCourtDay(d));
  });

  return {
    matches: finalMatches,
    baseMatches: input.matches,
    startDate: nextSat,
    categoriesToCreate: createdCategories.map((c) => c.category),
    createdCategories,
    removedStaleMatches: init.removedStaleMatches,
    retimedMatches: futureRes.retimedMatches,
    clearedMatches: clearedRes.clearedCount,
    overCapacityDates: futureRes.overCapacityDates,
    warnings,
    conflicts,
  };
}
