# Brief 31: Equipos de +40 que descansan en la programación de la fecha

## Contexto
Stack: Next.js (versión con cambios; lee `AGENTS.md`), React, TypeScript, Tailwind, Vitest. Datos desde Supabase vía `src/lib/store.ts`.

+40 Varones juega una fase de grupos (brief 29): grupo A y grupo B de 5 equipos, todos contra todos a una vuelta. En cada fecha juegan 2 partidos por grupo y **descansa un equipo por grupo**. Los partidos de grupos tienen `isPlayoff: true`, `playoffStage: 'GRUPOS'` y `groupName: 'A' | 'B'`.

Estado actual:
- `src/components/FixtureView.tsx` (líneas ~350-385) ya calcula y muestra "Grupo X descansa: <equipo>" en cada jornada de la fase de grupos. Ese cálculo está escrito en línea dentro del componente.
- `src/components/CalendarExport.tsx` genera la "Programación Oficial de la Fecha" (modo `FECHA`, la imagen que se descarga y se manda por WhatsApp). Hoy solo muestra el aviso "Descansan (W.O.)" (equipos cuyo rival se retiró, `findWalkoverRests` en `src/lib/walkover.ts`). **No dice qué equipos de +40 descansan en la fecha.** Eso es lo único que falta.
- `src/lib/groupStage.ts` exporta `getGroupMemberIds(cat, matches, groupName)`.

El cliente pidió expresamente no cambiar nada más: el resto de la programación queda igual.

## Objetivo
En el "Informe de la fecha" de `CalendarExport`, cuando esa fecha tenga partidos de fase de grupos, aparece un aviso con el equipo que descansa en cada grupo (p. ej. "+40 Varones - Grupo A descansa: <equipo>"). También sale en la imagen descargada. Nada más cambia.

## Requerimientos
1. En `src/lib/groupStage.ts` agrega una función pura exportada:
   ```ts
   export interface GroupRest { category: Category; group: 'A' | 'B'; teamId: string; }
   export function findGroupRests(dayMatches: Match[], allMatches: Match[]): GroupRest[]
   ```
   - Toma los partidos con `playoffStage === 'GRUPOS'` de `dayMatches`, agrupados por `category` y `groupName`.
   - Por cada (categoría, grupo) presente ese día: miembros = `getGroupMemberIds(cat, allMatches, group)`; los que no juegan ningún partido del grupo ese día descansan.
   - Si en ese día una categoría no tiene partidos de un grupo, ese grupo no se lista (no inventes descansos para días sin grupos).
   - Orden de salida: por categoría y luego grupo A antes que B. Sin mutar las entradas.
2. En `src/components/FixtureView.tsx` reemplaza el cálculo en línea de `restingByGroup` por `findGroupRests(rMatches, matches)` (mapeando `teamId` a `Team` con `teamMap`). Misma salida visual que hoy; es solo para no duplicar la lógica.
3. En `src/components/CalendarExport.tsx`, modo `FECHA`:
   - Calcula `dayGroupRests = findGroupRests(matches.filter(m => m.date === activeDate), matches)` con `useMemo`. Usa `matches` (ya sin categorías suspendidas) como `allMatches`.
   - Crea un componente pequeño `GroupRestNotes` junto a `WalkoverNotes`, con el mismo estilo de caja ámbar. Título: `Descansan esta fecha`. Una línea por grupo: `{category} - Grupo {group} descansa: {nombre completo del equipo}` (usa `teamName`).
   - Muéstralo en el `<tfoot>` de la tabla, encima del aviso W.O. El `<tfoot>` debe renderizarse si hay descansos de grupo o de W.O. (hoy solo si hay W.O.).
   - No toques el modo `CATEGORIA`, la tabla de partidos, el encabezado, el pie ni la descarga.
4. Si un equipo de grupo además está retirado, se lista igual como "descansa" en el grupo solo si no tiene partido ese día; no cambies `findWalkoverRests`.

## Restricciones técnicas
- CERO EMOJIS, sin excepción: ni en interfaz, textos, código, comentarios, logs, consola, commits, docs, tests, datos semilla o nombres de archivo. Iconos solo en SVG (lucide-react, como el resto del archivo).
- Este repo es de un cliente con marca propia (no Ualdo): respeta los colores y estilos ya usados en `CalendarExport.tsx`.
- Sigue las convenciones existentes del repo (nombres, comentarios en español, Tailwind).
- Diseño: funciones <50 líneas, sin anidación >4 niveles, inmutabilidad, sin lógica duplicada.
- Sin dependencias nuevas.
- No toques archivos fuera de: `src/lib/groupStage.ts`, `src/lib/groupStage.test.ts`, `src/components/FixtureView.tsx`, `src/components/CalendarExport.tsx`.

## Tests
En `src/lib/groupStage.test.ts`, bloque `describe('findGroupRests')`:
- Día con 2 partidos del grupo A y 2 del grupo B (5 equipos por grupo): devuelve exactamente un equipo por grupo, el correcto, A antes que B.
- Día sin partidos de grupos (solo fase regular u otras categorías): devuelve `[]`.
- Día con partidos solo del grupo A: devuelve solo el descanso del grupo A.
- Un partido ya `FINISHED` cuenta como "juega" (no lo marca como descansando).
- No muta los arreglos de entrada.

Comando: `npm test`

## Verificación final
```
npm test
npm run lint
npm run build
```
Luego `npm run dev`, abre "Descargar / Imprimir programación", modo "Informe de la fecha", elige una fecha de la fase de grupos de +40 (p. ej. 2026-12-05): debe verse "Descansan esta fecha" con un equipo por grupo, y salir en la imagen descargada. En una fecha sin grupos no aparece el aviso. El Fixture de +40 sigue mostrando "Grupo X descansa" igual que antes.

## Criterios de aceptación
- [ ] `findGroupRests` exportada en `src/lib/groupStage.ts` con sus tests.
- [ ] La programación de la fecha muestra el equipo que descansa en cada grupo de +40.
- [ ] El aviso sale en la imagen descargada.
- [ ] Fechas sin partidos de grupos: sin cambios.
- [ ] Modo "Calendario por categoría", tabla de partidos y aviso W.O.: sin cambios.
- [ ] `FixtureView` usa `findGroupRests` y se ve igual que antes.
- [ ] Sin emojis en el diff.
- [ ] `npm test`, `npm run lint` y `npm run build` en verde.
