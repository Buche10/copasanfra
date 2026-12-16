'use client';

import React from 'react';
import { TeamStanding, Team } from '@/types';
import { TeamShield } from './TeamShield';
import { HelpCircle, ChevronRight } from 'lucide-react';

interface StandingsTableProps {
  standings: TeamStanding[];
  teams: Team[];
  onSelectTeam: (team: Team) => void;
  title?: string;
}

export const StandingsTable: React.FC<StandingsTableProps> = ({
  standings,
  teams,
  onSelectTeam,
  title = 'Tabla General de Posiciones',
}) => {
  const teamMap = new Map(teams.map((t) => [t.id, t]));
  const currentCat = teams.find((t) => t.id === standings[0]?.teamId)?.category || '';
  // Abierta/+40 clasifican 8 (a cuartos); +50/Damas solo los 2 primeros (a la final).
  const isTopTwo = currentCat === 'Damas' || currentCat === '+50 Varones';
  const playoffCutoff = isTopTwo ? 2 : 8;
  // Los retirados vienen al final y no ocupan puesto: la línea de corte se
  // cuenta solo con los equipos activos.
  const activeCount = standings.filter((st) => !st.withdrawn).length;
  const hasWithdrawn = activeCount < standings.length;
  const cutoffIndex = Math.min(playoffCutoff, activeCount) - 1;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 p-6 rounded-3xl text-white shadow-xl relative overflow-hidden">
        <div className="space-y-1 relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#00A859]/20 text-[#00A859] border border-[#00A859]/30 text-xs font-bold uppercase tracking-wider">
            <span>Campeonato Oficial</span> • <span>Tungurahua</span>
          </div>
          <h2 className="text-2xl font-black tracking-tight">{title}</h2>
          <p className="text-slate-300 text-sm">
            {isTopTwo ? (
              <>Los <span className="text-[#00A859] font-bold">2 primeros</span> disputan la Gran Final.</>
            ) : (
              <>Los primeros <span className="text-[#00A859] font-bold">8 equipos</span> clasifican a los Play Offs (Cuartos de Final).</>
            )}
          </p>
        </div>

        <div className="flex items-center gap-3 relative z-10">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300 bg-emerald-500/20 border border-emerald-500/30 px-3.5 py-2 rounded-2xl backdrop-blur-sm shadow-sm">
            <span className="w-2.5 h-2.5 rounded-full bg-[#00A859] animate-pulse"></span>
            <span>{isTopTwo ? 'Final: 1º vs 2º' : 'Clasifican Puestos 1 al 8'}</span>
          </div>
        </div>
      </div>

      {/* Standings Table Card */}
      <div className="glass-card rounded-3xl overflow-hidden shadow-lg border border-slate-200">
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full text-left border-collapse sm:min-w-[640px]">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-xs font-extrabold text-slate-600 uppercase tracking-wider">
                <th className="py-4 px-2 sm:px-4 text-center w-12 sm:w-14">Pos</th>
                <th className="py-4 px-2 sm:px-4">Equipo</th>
                <th className="py-4 px-2 sm:px-3 text-center" title="Partidos Jugados">PJ</th>
                <th className="py-4 px-3 text-center hidden sm:table-cell" title="Partidos Ganados">PG</th>
                <th className="py-4 px-3 text-center hidden sm:table-cell" title="Partidos Empatados">PE</th>
                <th className="py-4 px-3 text-center hidden sm:table-cell" title="Partidos Perdidos">PP</th>
                <th className="py-4 px-3 text-center hidden sm:table-cell" title="Goles a Favor">GF</th>
                <th className="py-4 px-3 text-center hidden sm:table-cell" title="Goles en Contra">GC</th>
                <th className="py-4 px-2 sm:px-3 text-center font-bold" title="Diferencia de Goles">DG</th>
                <th className="py-4 px-2 sm:px-4 text-center font-black text-slate-900 bg-slate-200/50">PTS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {standings.map((st, index) => {
                const pos = index + 1;
                const team = teamMap.get(st.teamId);
                const isWithdrawn = !!st.withdrawn;
                const isPlayoffZone = !isWithdrawn && index < playoffCutoff;

                return (
                  <React.Fragment key={st.teamId}>
                    <tr
                      onClick={() => team && onSelectTeam(team)}
                      className={`hover:bg-slate-100/70 transition-colors cursor-pointer group ${
                        isPlayoffZone ? 'bg-emerald-500/5 font-semibold' : ''
                      } ${isWithdrawn ? 'opacity-60' : ''}`}
                    >
                      {/* Position */}
                      <td className="py-4 px-4 text-center font-bold">
                        <div className="flex items-center justify-center">
                          {isWithdrawn ? (
                            <span
                              className="px-1.5 py-0.5 rounded-lg bg-slate-200 text-slate-600 text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wide"
                              title="Equipo retirado del torneo: no ocupa puesto de clasificación"
                            >
                              Retirado
                            </span>
                          ) : (
                          <span
                            className={`w-7 h-7 rounded-xl flex items-center justify-center font-extrabold text-xs shadow-sm ${
                              pos === 1
                                ? 'bg-[#00A859] text-white ring-2 ring-[#00A859]/30'
                                : isPlayoffZone
                                ? 'bg-emerald-100 text-[#00A859] border border-emerald-300'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {pos}
                          </span>
                          )}
                        </div>
                      </td>

                      {/* Team Info */}
                      <td className="py-4 px-4 font-bold text-slate-800">
                        <div className="flex items-center space-x-3">
                          <TeamShield 
                            logoKey={st.logo} 
                            name={st.teamName} 
                            shortName={st.shortName}
                            primaryColor={st.primaryColor}
                            size="md"
                          />
                          <div>
                            <div className="font-extrabold text-slate-900 leading-tight flex items-center gap-1 group-hover:text-[#00A859] transition-colors">
                              {st.teamName} <ChevronRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                            </div>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className="text-xs font-normal text-slate-500">
                                {st.shortName}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Stats */}
                      <td className="py-4 px-2 sm:px-3 text-center font-semibold text-slate-700">{st.pj}</td>
                      <td className="py-4 px-3 text-center font-semibold text-emerald-700 hidden sm:table-cell">{st.pg}</td>
                      <td className="py-4 px-3 text-center font-semibold text-amber-700 hidden sm:table-cell">{st.pe}</td>
                      <td className="py-4 px-3 text-center font-semibold text-rose-700 hidden sm:table-cell">{st.pp}</td>
                      <td className="py-4 px-3 text-center text-slate-600 hidden sm:table-cell">{st.gf}</td>
                      <td className="py-4 px-3 text-center text-slate-600 hidden sm:table-cell">{st.gc}</td>

                      {/* Goal Diff */}
                      <td className="py-4 px-2 sm:px-3 text-center font-bold">
                        <span className={`px-2 py-0.5 rounded-lg text-xs font-extrabold ${
                          st.dg > 0 
                            ? 'bg-emerald-100 text-[#00A859]' 
                            : st.dg < 0 
                            ? 'bg-rose-100 text-[#DC2626]' 
                            : 'bg-slate-100 text-slate-600'
                        }`}>
                          {st.dg > 0 ? `+${st.dg}` : st.dg}
                        </span>
                      </td>

                      {/* Points */}
                      <td className="py-4 px-4 text-center font-black text-base text-[#00A859] bg-slate-100/50">
                        {st.pts}
                      </td>
                    </tr>

                    {/* Línea de corte de clasificación */}
                    {index === cutoffIndex && index < standings.length - 1 && (
                      <tr className="bg-emerald-500/10 border-y-2 border-emerald-500/50 text-xs font-black text-[#00A859]">
                        <td colSpan={10} className="py-2.5 px-4 text-center tracking-wider uppercase bg-emerald-50/80">
                          {isTopTwo
                            ? '🏆 Clasifican a la Gran Final'
                            : '🟢 Límite de Clasificación a Play Offs (Puestos 1 al 8)'}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footnote Criteria */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#00A859]"></span>
            <span className="font-bold text-slate-700">
              {isTopTwo ? 'Puestos 1 y 2: Clasifican a la Gran Final' : 'Puestos 1 al 8: Clasifican a Play Offs'}
            </span>
          </div>
          {hasWithdrawn && (
            <div className="flex items-center gap-2">
              <span className="px-1.5 py-0.5 rounded-md bg-slate-200 text-slate-600 text-[10px] font-extrabold uppercase">Retirado</span>
              <span>Equipo que dejó el torneo: no ocupa puesto de clasificación.</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-slate-400" />
            <span>Criterios: Puntos → Diferencia Goles → Goles Favor → Enfrentamiento Directo → Fair Play</span>
          </div>
        </div>
      </div>
    </div>
  );
};
