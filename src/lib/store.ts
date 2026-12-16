import {
  Team, Player, PlayerPosition, Match, User, TeamStanding,
  PlayerScorer, Category, GoalkeeperStat, ArbitrajePayment,
  CardFinePayment, AppSettings
} from '@/types';
import { INITIAL_TEAMS, INITIAL_PLAYERS, INITIAL_MATCHES, INITIAL_USERS } from './mockData';
import { supabase, TABLES, RECEIPTS_BUCKET, isSupabaseConfigured } from './supabase';
import { getCurrentSessionEmail } from './auth';
import { replaceUsers, validateUsersContainAdmin } from './usersSync';
import { isRlsRegistrationError, RegistrationClosedError } from './registration';
import { normalizeAppSettings } from './settings';
import { ReinforcementStatus } from './reinforcement';

// ----------------------------------------------------
// DATA ACCESS (Supabase)
// ----------------------------------------------------
// Each row is { id, data (jsonb) }, so the app's TypeScript shapes are
// preserved verbatim. Reads/writes are async.

interface Row<T> {
  id: string;
  data: T;
}

function assertConfigured(): void {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y ' +
        'NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.local (local) y en Netlify (producción).'
    );
  }
}

async function selectAll<T>(table: string): Promise<T[]> {
  assertConfigured();
  const { data, error } = await supabase.from(table).select('id, data');
  if (error) throw new Error(`Error al leer "${table}": ${error.message}`);
  return (data ?? []).map((r) => (r as Row<T>).data);
}

async function upsertRows<T extends { id: string }>(table: string, items: T[]): Promise<void> {
  assertConfigured();
  if (items.length === 0) return;
  const rows = items.map((item) => ({ id: item.id, data: item, updated_at: new Date().toISOString() }));
  const { error } = await supabase.from(table).upsert(rows);
  if (error) throw new Error(`Error al guardar en "${table}": ${error.message}`);
}

// Plain INSERT (no ON CONFLICT). Needed for the public registration: under RLS
// an anon upsert would also require an UPDATE policy, which anon must not have.
// For brand-new rows (unique id) a plain insert is the correct operation.
async function insertRows<T extends { id: string }>(table: string, items: T[]): Promise<void> {
  assertConfigured();
  if (items.length === 0) return;
  const rows = items.map((item) => ({ id: item.id, data: item, updated_at: new Date().toISOString() }));
  const { error } = await supabase.from(table).insert(rows);
  if (error) throw new Error(`Error al guardar en "${table}": ${error.message}`);
}

async function deleteAllRows(table: string): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from(table).delete().neq('id', '');
  if (error) throw new Error(`Error al limpiar "${table}": ${error.message}`);
}

// ---- Reads ----
export async function getTeams(): Promise<Team[]> {
  return selectAll<Team>(TABLES.TEAMS);
}

// Public read: players WITHOUT sensitive fields (cedula, verificationDoc).
export async function getPlayers(): Promise<Player[]> {
  return selectAll<Player>(TABLES.PLAYERS_PUBLIC);
}

// Authenticated read: player records WITH cédula but WITHOUT the (heavy)
// verificationDoc image — that would make reading the whole roster slow and
// cause statement timeouts on mobile. The doc is fetched on demand.
export async function getPlayersFull(): Promise<Player[]> {
  return selectAll<Player>(TABLES.PLAYERS_ADMIN);
}

// Lee el documento de respaldo de UN jugador (bajo demanda, al pulsar "Ver
// Respaldo"), desde la tabla aparte. Requiere sesión autenticada.
export async function getPlayerVerificationDoc(id: string): Promise<string | undefined> {
  assertConfigured();
  const { data, error } = await supabase.from(TABLES.PLAYER_DOCS).select('data').eq('id', id).maybeSingle();
  if (error) throw new Error(`Error al leer el respaldo: ${error.message}`);
  return (data as { data: { verificationDoc?: string } } | null)?.data?.verificationDoc;
}

export async function getMatches(): Promise<Match[]> {
  return selectAll<Match>(TABLES.MATCHES);
}

export type CedulaCheck = 'OK' | 'SAME_TEAM' | 'SAME_CATEGORY';

// Verifica si una cédula puede inscribirse en un equipo. Un jugador puede
// repetir en otra categoría. Devuelve solo un código (no expone datos). Se usa
// en la inscripción pública.
export async function checkCedula(cedula: string, teamId: string): Promise<CedulaCheck> {
  assertConfigured();
  const value = cedula.trim();
  if (!value || !teamId) return 'OK';
  const { data, error } = await supabase.rpc('cedula_check', { p_cedula: value, p_team_id: teamId });
  if (error) throw new Error(`No se pudo verificar la cédula: ${error.message}`);
  return (data as CedulaCheck) ?? 'OK';
}

export async function getUsers(): Promise<User[]> {
  return selectAll<User>(TABLES.USERS);
}

// ---- Ajustes globales ----
export { DEFAULT_SETTINGS, normalizeAppSettings } from './settings';

export async function getSettings(): Promise<AppSettings> {
  assertConfigured();
  const { data, error } = await supabase.from(TABLES.SETTINGS).select('data').eq('id', 'app').maybeSingle();
  if (error) throw new Error(`Error al leer los ajustes: ${error.message}`);
  return normalizeAppSettings(data);
}

export interface ReinforcementResult {
  status: ReinforcementStatus;
  player?: Player;
}

export async function registerReinforcement(input: {
  pin: string;
  cedula: string;
  teamId: string;
  dorsal: number;
  position?: PlayerPosition;
}): Promise<ReinforcementResult> {
  assertConfigured();
  try {
    const { data, error } = await supabase.rpc('register_reinforcement', {
      p_pin: input.pin,
      p_cedula: input.cedula,
      p_team_id: input.teamId,
      p_dorsal: input.dorsal,
      p_position: input.position || null,
    });
    if (error) throw new Error(error.message);
    return (data as ReinforcementResult) ?? { status: 'INVALID' };
  } catch (err) {
    if (err instanceof Error && (err.message.includes('Supabase no está configurado') || err.message.startsWith('Error al leer'))) {
      throw err;
    }
    throw new Error('No se pudo habilitar el refuerzo. Inténtalo más tarde.');
  }
}

export async function adminSetTeamPin(teamId: string): Promise<string> {
  assertConfigured();
  try {
    const { data, error } = await supabase.rpc('admin_set_team_pin', { p_team_id: teamId });
    if (error) throw new Error(error.message);
    return data as string;
  } catch {
    throw new Error('No se pudo generar el código del equipo. Inténtalo más tarde.');
  }
}

export async function adminListTeamPins(): Promise<{ teamId: string; updatedAt: string; locked: boolean; failures24h: number }[]> {
  assertConfigured();
  try {
    const { data, error } = await supabase.rpc('admin_list_team_pins');
    if (error) throw new Error(error.message);
    return (data ?? []).map((r: { team_id: string; updated_at: string; locked: boolean; failures_24h: number }) => ({
      teamId: r.team_id,
      updatedAt: r.updated_at,
      locked: Boolean(r.locked),
      failures24h: Number(r.failures_24h || 0),
    }));
  } catch {
    throw new Error('No se pudo cargar la lista de códigos. Inténtalo más tarde.');
  }
}

export async function adminClientIpSource(): Promise<'cloudflare' | 'forwarded' | 'desconocida'> {
  assertConfigured();
  try {
    const { data, error } = await supabase.rpc('admin_client_ip_source');
    if (error) throw new Error(error.message);
    const val = (data as string) || 'desconocida';
    if (val === 'cloudflare' || val === 'forwarded' || val === 'desconocida') {
      return val;
    }
    return 'desconocida';
  } catch {
    throw new Error('No se pudo verificar la protección por conexión.');
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  assertConfigured();
  const { error } = await supabase
    .from(TABLES.SETTINGS)
    .upsert({ id: 'app', data: settings, updated_at: new Date().toISOString() });
  if (error) throw new Error(`Error al guardar los ajustes: ${error.message}`);
}

// ---- Writes ----
export async function upsertTeam(team: Team): Promise<void> {
  return upsertRows(TABLES.TEAMS, [team]);
}

// Eliminar un equipo de la base.
export async function deleteTeam(id: string): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from(TABLES.TEAMS).delete().eq('id', id);
  if (error) throw new Error(`Error al eliminar el equipo: ${error.message}`);
}

// El documento de respaldo NO se guarda en la fila del jugador (para no hacer
// pesada la nómina). Se quita antes de escribir; vive en `player_docs`.
function stripDocFields(player: Player): Player {
  const clean = { ...player };
  delete clean.verificationDoc;
  delete clean.hasDoc;
  return clean;
}

export async function upsertPlayer(player: Player): Promise<void> {
  return upsertRows(TABLES.PLAYERS, [stripDocFields(player)]);
}

// Crear un jugador NUEVO (inscripción pública o alta desde Admin). Usa insert
// (no upsert) para que la inscripción anónima funcione bajo RLS. El respaldo,
// si viene, se guarda aparte en `player_docs`.
export async function insertPlayer(player: Player): Promise<void> {
  try {
    await insertRows(TABLES.PLAYERS, [stripDocFields(player)]);
  } catch (err) {
    if (isRlsRegistrationError(err)) {
      throw new RegistrationClosedError();
    }
    throw err;
  }
  if (player.verificationDoc) {
    const { error } = await supabase
      .from(TABLES.PLAYER_DOCS)
      .insert({ id: player.id, data: { verificationDoc: player.verificationDoc }, updated_at: new Date().toISOString() });
    if (error) {
      // Un jugador NO puede quedar inscrito sin su respaldo: deshacer el alta.
      await supabase.from(TABLES.PLAYERS).delete().eq('id', player.id);
      throw new Error(`No se pudo guardar el respaldo. Intenta de nuevo. (${error.message})`);
    }
  }
}

// Eliminar el documento de respaldo de un jugador (p. ej. al aprobarlo).
export async function deletePlayerDoc(id: string): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from(TABLES.PLAYER_DOCS).delete().eq('id', id);
  if (error) throw new Error(`Error al eliminar el respaldo: ${error.message}`);
}

// Eliminar un jugador de la base (p. ej. al rechazar una inscripción). También
// borra su respaldo para no dejar filas huérfanas en player_docs.
export async function deletePlayer(id: string): Promise<void> {
  assertConfigured();
  await supabase.from(TABLES.PLAYER_DOCS).delete().eq('id', id);
  const { error } = await supabase.from(TABLES.PLAYERS).delete().eq('id', id);
  if (error) throw new Error(`Error al eliminar el jugador: ${error.message}`);
}

export async function upsertMatch(match: Match): Promise<void> {
  return upsertRows(TABLES.MATCHES, [match]);
}

// ---- Arbitraje (pagos por equipo/fecha) ----
export async function getPayments(): Promise<ArbitrajePayment[]> {
  return selectAll<ArbitrajePayment>(TABLES.PAYMENTS);
}

// Registro público: el delegado sube el respaldo, se crea el pago en PENDING.
// Usa insert (no upsert) para funcionar bajo RLS anónimo, igual que la
// inscripción de jugadores. Cada envío es una fila nueva (id único).
export async function insertPayment(payment: ArbitrajePayment): Promise<void> {
  return insertRows(TABLES.PAYMENTS, [payment]);
}

// Revisión del Admin (aprobar/rechazar). Requiere sesión autenticada.
export async function upsertPayment(payment: ArbitrajePayment): Promise<void> {
  return upsertRows(TABLES.PAYMENTS, [payment]);
}

export async function deletePayment(id: string): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from(TABLES.PAYMENTS).delete().eq('id', id);
  if (error) throw new Error(`Error al eliminar el pago: ${error.message}`);
}

// ---- Multas por tarjetas (pagos y abonos) ----
export async function getFinePayments(): Promise<CardFinePayment[]> {
  return selectAll<CardFinePayment>(TABLES.FINE_PAYMENTS);
}

export async function upsertFinePayment(payment: CardFinePayment): Promise<void> {
  return upsertRows(TABLES.FINE_PAYMENTS, [payment]);
}

export async function deleteFinePayment(id: string): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from(TABLES.FINE_PAYMENTS).delete().eq('id', id);
  if (error) throw new Error(`Error al eliminar el pago de multa: ${error.message}`);
}

// Sube el respaldo (imagen/PDF) al bucket público y devuelve su URL pública.
// El archivo NO se guarda en la base: en la fila `payments` solo va la URL.
export async function uploadReceipt(file: File, teamId: string, round: number): Promise<string> {
  assertConfigured();
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `${teamId}/r${round}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from(RECEIPTS_BUCKET)
    .upload(path, file, { cacheControl: '3600', upsert: false, contentType: file.type || undefined });
  if (error) throw new Error(`Error al subir el respaldo: ${error.message}`);
  const { data } = supabase.storage.from(RECEIPTS_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

// Replaces the entire fixture (used when regenerating the schedule).
export async function replaceMatches(matches: Match[]): Promise<void> {
  await deleteAllRows(TABLES.MATCHES);
  await upsertRows(TABLES.MATCHES, matches);
}

/**
 * Aplica cambios al calendario por diferencias: primero upsert en lotes de 200,
 * y solo si fue exitoso, borra los IDs eliminados en lotes de 200.
 * Nunca vacia la tabla ni llama a deleteAllRows.
 */
export async function applyMatchChanges(changes: {
  upserts: Match[];
  deleteIds: string[];
}): Promise<void> {
  assertConfigured();
  const BATCH_SIZE = 200;

  for (let i = 0; i < changes.upserts.length; i += BATCH_SIZE) {
    const chunk = changes.upserts.slice(i, i + BATCH_SIZE);
    await upsertRows(TABLES.MATCHES, chunk);
  }

  for (let i = 0; i < changes.deleteIds.length; i += BATCH_SIZE) {
    const chunk = changes.deleteIds.slice(i, i + BATCH_SIZE);
    if (chunk.length === 0) continue;
    const { error } = await supabase.from(TABLES.MATCHES).delete().in('id', chunk);
    if (error) throw new Error(`Error al eliminar partidos: ${error.message}`);
  }
}

async function replaceUsersInStore(users: User[], currentEmail: string | null): Promise<void> {
  await replaceUsers(users, currentEmail, {
    upsert: (u) => upsertRows(TABLES.USERS, u),
    listIds: async () => {
      const allUsers = await getUsers();
      return allUsers.map((u) => u.id);
    },
    deleteIds: async (ids) => {
      if (ids.length === 0) return;
      assertConfigured();
      const { error } = await supabase.from(TABLES.USERS).delete().in('id', ids);
      if (error) throw new Error(`Error al eliminar usuarios sobrantes: ${error.message}`);
    },
  });
}

// Loads the demo dataset. Admin-only action (requires an authenticated
// session because writes are restricted by RLS).
export async function resetAllDataToDefault(): Promise<void> {
  const currentEmail = await getCurrentSessionEmail();
  validateUsersContainAdmin(INITIAL_USERS, currentEmail);

  await deleteAllRows(TABLES.TEAMS);
  await deleteAllRows(TABLES.PLAYERS);
  await deleteAllRows(TABLES.MATCHES);
  await deleteAllRows(TABLES.PAYMENTS);
  await deleteAllRows(TABLES.FINE_PAYMENTS);

  await upsertRows(TABLES.TEAMS, INITIAL_TEAMS);
  await upsertRows(TABLES.PLAYERS, INITIAL_PLAYERS);
  await upsertRows(TABLES.MATCHES, INITIAL_MATCHES);
  await replaceUsersInStore(INITIAL_USERS, currentEmail);
}

// ----------------------------------------------------
// BACKUP / RESTORE (Export & Import full dataset as JSON)
// ----------------------------------------------------

const BACKUP_VERSION = 5;

export interface BackupData {
  version: number;
  exportedAt: string;
  teams: Team[];
  players: Player[];
  matches: Match[];
  users: User[];
}

export async function exportAllData(): Promise<BackupData> {
  const [teams, players, matches, users] = await Promise.all([
    getTeams(),
    getPlayersFull(),
    getMatches(),
    getUsers(),
  ]);
  return {
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    teams,
    players,
    matches,
    users,
  };
}

/**
 * Restore a full dataset from a parsed JSON object, replacing current data.
 * Returns an error message on invalid input, or null on success.
 */
export async function importAllData(raw: unknown): Promise<string | null> {
  if (typeof raw !== 'object' || raw === null) {
    return 'El archivo no tiene un formato válido.';
  }

  const data = raw as Partial<BackupData>;

  if (!Array.isArray(data.teams) || !Array.isArray(data.players) || !Array.isArray(data.matches)) {
    return 'Faltan datos obligatorios (equipos, jugadores o partidos).';
  }

  const currentEmail = await getCurrentSessionEmail();
  if (Array.isArray(data.users)) {
    try {
      validateUsersContainAdmin(data.users, currentEmail);
    } catch (err) {
      return err instanceof Error ? err.message : 'Error al validar usuarios de respaldo.';
    }
  }

  await deleteAllRows(TABLES.TEAMS);
  await deleteAllRows(TABLES.PLAYERS);
  await deleteAllRows(TABLES.MATCHES);
  await upsertRows(TABLES.TEAMS, data.teams);
  await upsertRows(TABLES.PLAYERS, data.players);
  await upsertRows(TABLES.MATCHES, data.matches);

  if (Array.isArray(data.users)) {
    try {
      await replaceUsersInStore(data.users, currentEmail);
    } catch (err) {
      return err instanceof Error ? err.message : 'Error al actualizar usuarios.';
    }
  }

  return null;
}

// ----------------------------------------------------
// STATISTICAL CALCULATIONS
// ----------------------------------------------------

type HeadToHeadStats = Record<string, { pts: number; dg: number; gf: number }>;

function createStanding(team: Team): TeamStanding {
  return {
    teamId: team.id, teamName: team.name, shortName: team.shortName,
    logo: team.logo, primaryColor: team.primaryColor,
    pj: 0, pg: 0, pe: 0, pp: 0,
    gf: 0, gc: 0, dg: 0,
    yellowCards: 0, redCards: 0, fairPlayPoints: 0, pts: 0,
    ...(team.withdrawn ? { withdrawn: true } : {}),
  };
}

function applyMatchToStandings(standingsMap: Record<string, TeamStanding>, match: Match): void {
  if (match.status === 'FINISHED') {
    const home = standingsMap[match.homeTeamId];
    const away = standingsMap[match.awayTeamId];
    if (home && away) {
      home.pj += 1;
      away.pj += 1;
      home.gf += match.homeScore;
      home.gc += match.awayScore;
      away.gf += match.awayScore;
      away.gc += match.homeScore;
      if (match.homeScore > match.awayScore) {
        home.pg += 1;
        home.pts += 3;
        away.pp += 1;
      } else if (match.awayScore > match.homeScore) {
        away.pg += 1;
        away.pts += 3;
        home.pp += 1;
      } else {
        home.pe += 1;
        home.pts += 1;
        away.pe += 1;
        away.pts += 1;
      }
    }
  }

  // Count cards across finished and live matches
  if (match.status === 'FINISHED' || match.status === 'IN_PROGRESS') {
    match.events.forEach((ev) => {
      const team = standingsMap[ev.teamId];
      if (team) {
        if (ev.type === 'YELLOW_CARD') team.yellowCards += 1;
        if (ev.type === 'RED_CARD') team.redCards += 1;
      }
    });
  }
}

function buildStandings(teams: Team[], matches: Match[]): TeamStanding[] {
  const standingsMap: Record<string, TeamStanding> = {};
  teams.forEach((team) => {
    standingsMap[team.id] = createStanding(team);
  });
  matches.forEach((match) => applyMatchToStandings(standingsMap, match));
  const standings = Object.values(standingsMap);
  standings.forEach((st) => {
    st.dg = st.gf - st.gc;
    st.fairPlayPoints = st.yellowCards * 1 + st.redCards * 3;
  });
  return standings;
}

function computeHeadToHead(matches: Match[], groupIds: Set<string>): HeadToHeadStats {
  const h2h: HeadToHeadStats = {};
  groupIds.forEach((id) => { h2h[id] = { pts: 0, dg: 0, gf: 0 }; });
  matches.forEach((m) => {
    if (m.status !== 'FINISHED') return;
    if (!groupIds.has(m.homeTeamId) || !groupIds.has(m.awayTeamId)) return;
    h2h[m.homeTeamId].gf += m.homeScore;
    h2h[m.homeTeamId].dg += m.homeScore - m.awayScore;
    h2h[m.awayTeamId].gf += m.awayScore;
    h2h[m.awayTeamId].dg += m.awayScore - m.homeScore;
    if (m.homeScore > m.awayScore) {
      h2h[m.homeTeamId].pts += 3;
    } else if (m.awayScore > m.homeScore) {
      h2h[m.awayTeamId].pts += 3;
    } else {
      h2h[m.homeTeamId].pts += 1;
      h2h[m.awayTeamId].pts += 1;
    }
  });
  return h2h;
}

function compareOverall(a: TeamStanding, b: TeamStanding): number {
  if (b.pts !== a.pts) return b.pts - a.pts;
  if (b.dg !== a.dg) return b.dg - a.dg;
  return b.gf - a.gf;
}

function isSameOverallBlock(a: TeamStanding, b: TeamStanding): boolean {
  return a.pts === b.pts && a.dg === b.dg && a.gf === b.gf;
}

function sortTiedBlock(block: TeamStanding[], matches: Match[]): void {
  const groupIds = new Set(block.map((st) => st.teamId));
  const h2h = computeHeadToHead(matches, groupIds);
  block.sort((a, b) => {
    const ha = h2h[a.teamId];
    const hb = h2h[b.teamId];
    if (hb.pts !== ha.pts) return hb.pts - ha.pts;
    if (hb.dg !== ha.dg) return hb.dg - ha.dg;
    if (hb.gf !== ha.gf) return hb.gf - ha.gf;
    return a.fairPlayPoints - b.fairPlayPoints;
  });
}

function applyTiebreakers(standings: TeamStanding[], matches: Match[]): TeamStanding[] {
  const sorted = [...standings].sort(compareOverall);
  const result: TeamStanding[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i + 1;
    while (j < sorted.length && isSameOverallBlock(sorted[i], sorted[j])) j += 1;
    const block = sorted.slice(i, j);
    if (block.length > 1) sortTiedBlock(block, matches);
    result.push(...block);
    i = j;
  }
  return result;
}

export function calculateStandings(teams: Team[], matches: Match[], category?: Category | 'ALL'): TeamStanding[] {
  const filteredTeams = !category || category === 'ALL' ? teams : teams.filter(t => t.category === category);
  const filteredMatches = !category || category === 'ALL' ? matches : matches.filter(m => m.category === category);

  const standings = buildStandings(filteredTeams, filteredMatches);

  // Tiebreaker order: Puntos -> Diferencia de goles -> Goles a favor
  // -> Enfrentamiento directo (mini-liga entre los equipos que siguen
  // empatados en puntos, DG y GF) -> Fair Play ascendente.
  // Los equipos retirados van al final: sus puntos se siguen contando, pero no
  // ocupan puesto ni plaza de clasificación.
  const active = standings.filter((st) => !st.withdrawn);
  const withdrawn = standings.filter((st) => st.withdrawn);
  return [
    ...applyTiebreakers(active, filteredMatches),
    ...applyTiebreakers(withdrawn, filteredMatches),
  ];
}

export function calculateScorers(players: Player[], teams: Team[], matches: Match[], category?: Category | 'ALL'): PlayerScorer[] {
  const filteredTeams = !category || category === 'ALL' ? teams : teams.filter(t => t.category === category);
  const teamIds = new Set(filteredTeams.map(t => t.id));
  const filteredPlayers = !category || category === 'ALL' ? players : players.filter(p => teamIds.has(p.teamId));
  const filteredMatches = !category || category === 'ALL' ? matches : matches.filter(m => m.category === category);

  const teamMap = new Map(filteredTeams.map((t) => [t.id, t]));
  const playerMap = new Map(filteredPlayers.map((p) => [p.id, p]));

  const scorerStats: Record<string, { goals: number; penalties: number; matchesSet: Set<string> }> = {};

  filteredMatches.forEach((m) => {
    if (m.status === 'FINISHED' || m.status === 'IN_PROGRESS') {
      m.events.forEach((ev) => {
        if (ev.type === 'GOAL' && ev.goalType !== 'OWN_GOAL') {
          if (!scorerStats[ev.playerId]) {
            scorerStats[ev.playerId] = { goals: 0, penalties: 0, matchesSet: new Set() };
          }
          scorerStats[ev.playerId].goals += 1;
          if (ev.goalType === 'PENALTY') {
            scorerStats[ev.playerId].penalties += 1;
          }
          scorerStats[ev.playerId].matchesSet.add(m.id);
        }
      });

      // Track lineups for matches played
      [...m.homeLineup, ...m.awayLineup].forEach((lp) => {
        if (!scorerStats[lp.playerId]) {
          scorerStats[lp.playerId] = { goals: 0, penalties: 0, matchesSet: new Set() };
        }
        scorerStats[lp.playerId].matchesSet.add(m.id);
      });
    }
  });

  const scorersList: PlayerScorer[] = [];

  Object.entries(scorerStats).forEach(([playerId, stat]) => {
    if (stat.goals > 0) {
      const player = playerMap.get(playerId);
      if (player) {
        const team = teamMap.get(player.teamId);
        scorersList.push({
          playerId: player.id,
          playerName: player.name,
          playerPhoto: player.photo,
          dorsal: player.dorsal,
          position: player.position,
          teamId: player.teamId,
          teamName: team?.name || 'Equipo',
          teamLogo: team?.logo || '',
          goals: stat.goals,
          penalties: stat.penalties,
          matchesPlayed: stat.matchesSet.size,
        });
      }
    }
  });

  return scorersList.sort((a, b) => {
    if (b.goals !== a.goals) return b.goals - a.goals;
    if (a.penalties !== b.penalties) return a.penalties - b.penalties;
    return a.matchesPlayed - b.matchesPlayed;
  });
}

export { calculateSanctions } from './sanctions';


export function calculateGoalkeepers(
  players: Player[],
  teams: Team[],
  matches: Match[],
  category?: Category | 'ALL'
): GoalkeeperStat[] {
  const filteredTeams = !category || category === 'ALL' ? teams : teams.filter((t) => t.category === category);
  const teamIds = new Set(filteredTeams.map((t) => t.id));
  const filteredMatches = !category || category === 'ALL' ? matches : matches.filter((m) => m.category === category);
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const teamMap = new Map(teams.map((t) => [t.id, t]));

  // Map key: player.id OR team-gk-{team.id}
  const gkStatsMap: Record<
    string,
    {
      playerId?: string;
      teamId: string;
      goalsConceded: number;
      matchesPlayed: number;
      cleanSheets: number;
    }
  > = {};

  // Initialize entries for teams
  filteredTeams.forEach((team) => {
    const mainGk = players.find((p) => p.teamId === team.id && p.position === 'POR');
    const key = mainGk ? mainGk.id : `team-gk-${team.id}`;
    gkStatsMap[key] = {
      playerId: mainGk?.id,
      teamId: team.id,
      goalsConceded: 0,
      matchesPlayed: 0,
      cleanSheets: 0,
    };
  });

  filteredMatches.forEach((m) => {
    if (m.status === 'FINISHED') {
      // Home Goalkeeper
      const homeGkId = m.homeGoalkeeperId 
        || m.homeLineup.find((l) => l.isGoalkeeper)?.playerId
        || players.find((p) => p.teamId === m.homeTeamId && p.position === 'POR')?.id;

      const homeKey = homeGkId || `team-gk-${m.homeTeamId}`;

      if (!gkStatsMap[homeKey]) {
        gkStatsMap[homeKey] = {
          playerId: homeGkId,
          teamId: m.homeTeamId,
          goalsConceded: 0,
          matchesPlayed: 0,
          cleanSheets: 0,
        };
      }
      gkStatsMap[homeKey].matchesPlayed += 1;
      gkStatsMap[homeKey].goalsConceded += m.awayScore;
      if (m.awayScore === 0) gkStatsMap[homeKey].cleanSheets += 1;

      // Away Goalkeeper
      const awayGkId = m.awayGoalkeeperId 
        || m.awayLineup.find((l) => l.isGoalkeeper)?.playerId
        || players.find((p) => p.teamId === m.awayTeamId && p.position === 'POR')?.id;

      const awayKey = awayGkId || `team-gk-${m.awayTeamId}`;

      if (!gkStatsMap[awayKey]) {
        gkStatsMap[awayKey] = {
          playerId: awayGkId,
          teamId: m.awayTeamId,
          goalsConceded: 0,
          matchesPlayed: 0,
          cleanSheets: 0,
        };
      }
      gkStatsMap[awayKey].matchesPlayed += 1;
      gkStatsMap[awayKey].goalsConceded += m.homeScore;
      if (m.homeScore === 0) gkStatsMap[awayKey].cleanSheets += 1;
    }
  });

  const goalkeeperList: GoalkeeperStat[] = [];

  Object.values(gkStatsMap).forEach((stat) => {
    const team = teamMap.get(stat.teamId);
    if (!team) return;
    if (!teamIds.has(team.id)) return;

    const player = stat.playerId ? playerMap.get(stat.playerId) : undefined;
    const ratio = stat.matchesPlayed > 0 ? stat.goalsConceded / stat.matchesPlayed : 0;

    goalkeeperList.push({
      playerId: player?.id,
      playerName: player ? player.name : `Arquero de ${team.shortName}`,
      playerPhoto: player?.photo,
      dorsal: player?.dorsal || 1,
      teamId: team.id,
      teamName: team.name,
      teamLogo: team.logo,
      primaryColor: team.primaryColor,
      category: team.category,
      goalsConceded: stat.goalsConceded,
      matchesPlayed: stat.matchesPlayed,
      cleanSheets: stat.cleanSheets,
      ratio: Number(ratio.toFixed(2)),
    });
  });

  return goalkeeperList.sort((a, b) => {
    if (a.matchesPlayed === 0 && b.matchesPlayed === 0) return a.teamName.localeCompare(b.teamName);
    if (a.matchesPlayed === 0) return 1;
    if (b.matchesPlayed === 0) return -1;

    if (a.ratio !== b.ratio) return a.ratio - b.ratio;
    if (b.cleanSheets !== a.cleanSheets) return b.cleanSheets - a.cleanSheets;
    return a.goalsConceded - b.goalsConceded;
  });
}
