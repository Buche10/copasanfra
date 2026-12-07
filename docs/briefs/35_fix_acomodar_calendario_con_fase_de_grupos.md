# Brief 35: Acomodar calendario respeta la fase de grupos y los equipos retirados

## Contexto

Stack: Next.js 16 (export estático) + Supabase, TypeScript, Vitest. Antes de tocar código lee `AGENTS.md` (esta versión de Next.js trae cambios) y estos archivos:

- `src/lib/scheduling/arrangeCalendar.ts`: `planCalendarArrangement`, `clearUnplayableFutureMatches` (~línea 218), `processFutureDates` (~línea 437).
- `src/lib/scheduling/arrangeCalendar.test.ts`: sobre todo los bloques de equipo retirado (~línea 660) y `planCalendarArrangement - fase de grupos` (~línea 714).
- `src/components/AdminArrangeCalendar.tsx`: la tarjeta "Acomodar calendario" (Revisar cambios / Aplicar).
- `src/lib/scheduling/matchday.ts`: solo de consulta (`scheduleMatchday`, `MAX_OWNER_FREE_SLOTS`). No se modifica.
- Briefs 29, 30 y 31: cómo se creó la fase de grupos de +40.

Los partidos de la fase de grupos de +40 tienen `playoffStage === 'GRUPOS'`. La fase de grupos se programó con turnos fijos. El commit 33843fc hizo que "Acomodar calendario" los ignore: `clearUnplayableFutureMatches` y `isPlayable` (dentro de `processFutureDates`) los excluyen.

El 7 de diciembre de 2026 se marcaron como retirados Chamucos, Club IDUS (Abierta) y Sporting Legal (+40), y luego se pulsó "Acomodar calendario". Salieron dos fallos.

### Fallo 1: los partidos de grupos se pisan con los reacomodados

`processFutureDates` reparte los partidos de Abierta y +50 de la fecha entre todos los turnos y canchas. Los partidos de grupos de esa misma fecha no los ve: no reserva su turno y su cancha, ni los cuenta para la regla de dueño o de jugadores compartidos.

Lo que pasó el 19 de diciembre de 2026:

| Hora | Cancha | Partido |
|---|---|---|
| 09:05 | Cancha 2 | Abogadasos vs Lawyers (Abierta) |
| 09:05 | Cancha 2 | Fuerza Legal vs Alianza Legal (+40, grupos) |
| 09:05 | Cancha 1 | Fuerza Legal vs Lex Pro FC (Abierta) |

Los dos primeros partidos quedaron a la misma hora en la misma cancha. Además, Fuerza Legal juega a la misma hora en Abierta y en +40. Las dos son reglas duras de la programación: una cancha tiene un partido por turno, y un mismo dueño nunca juega dos partidos a la vez.

### Fallo 2: los partidos de grupos contra un retirado siguen con hora

Como `clearUnplayableFutureMatches` excluye los partidos de grupos, los de Sporting Legal siguen en el calendario con hora y cancha:

- Sporting Legal vs Lawyers (+40): 12 de diciembre, 14:30.
- Vodka Jr. vs Sporting Legal: 19 de diciembre, 13:25.
- AKD (+40) vs Sporting Legal: 2 de enero, 11:15.

En las demás fases, un partido pendiente contra un equipo retirado se queda sin hora ni cancha. Se conserva para dar los puntos por W.O., que es lo que ya hacen `findWalkoverRests` y `FixtureView`.

## Objetivo

1. "Acomodar calendario" nunca deja dos partidos en el mismo turno y la misma cancha, ni a un dueño en dos partidos a la vez. Esto vale también para las fechas con partidos de grupos.
2. Los partidos de grupos pendientes contra un equipo retirado pierden hora y cancha, igual que los de las demás fases.
3. Si el plan trae un choque de turno y cancha, o a un dueño en dos partidos a la vez, "Aplicar" no se puede pulsar.

## Requerimientos

1. **Limpiar los partidos de grupos contra retirados** (`src/lib/scheduling/arrangeCalendar.ts`, `clearUnplayableFutureMatches`).
   - Un partido `GRUPOS` con `status === 'SCHEDULED'`, `date >= nextSat` y un equipo retirado pierde hora y cancha (`time: ''`, `stadium: ''`) y suma a `clearedCount`.
   - Un partido `GRUPOS` de una categoría que no está activa sigue sin tocarse, como hoy. No cambies esa parte.

2. **Congelar las fechas con partidos de grupos** (`processFutureDates`).
   - Una fecha es "con grupos" si tiene al menos un partido `GRUPOS` que se puede jugar: `SCHEDULED`, con hora, y sin equipos retirados.
   - En esas fechas no se reacomoda nada. Todos los partidos conservan su hora y su cancha. La limpieza del punto 1 sí se aplica, porque ocurre antes.
   - La fecha no cuenta en `scheduledDates` ni en `retimedMatches`.
   - Si en esa fecha queda un partido jugable sin hora (activo, no retirado, `time === ''`), agrega este aviso: `${date}: no se reacomodó porque tiene partidos de fase de grupos; hay N partido(s) sin hora que debes programar a mano`.
   - Si no queda ninguno, agrega este otro: `${date}: se mantiene como está porque tiene partidos de fase de grupos`.
   - Pon esta lógica en una función pura nueva, `hasPlayableGroupMatches(dayMatches, withdrawn)`, de menos de 50 líneas. No metas más anidación en `processFutureDates`.
   - No modifiques `scheduleMatchday` ni nada dentro de `matchday.ts`, `exactFill.ts`, `compact.ts` o `score.ts`.

3. **Validar el plan completo**. Crea `src/lib/scheduling/planConflicts.ts` con:
   - `findCourtCollisions(matches: Match[], fromDate: string)`: devuelve `{ date, time, stadium, matchIds }[]` para cada turno y cancha con dos o más partidos `SCHEDULED`. Considera solo partidos con fecha `>= fromDate` que tengan hora y cancha.
   - `findOwnerSimultaneous(matches: Match[], teams: Team[], fromDate: string)`: devuelve `{ date, time, club, matchIds }[]` cuando el mismo dueño tiene dos partidos en el mismo turno. Usa `clubId` si el equipo lo tiene; si no, el `id` del equipo, como hace `prepareSchedulingContext`.
   - Las dos son funciones puras, inmutables y sin dependencias nuevas.

4. **Agregar los choques al plan** (`ArrangePlan` en `arrangeCalendar.ts`).
   - Agrega un campo `conflicts: string[]`, calculado sobre `finalMatches` desde `nextSat` con las dos funciones del punto 3.
   - Ejemplos de texto: `2026-12-19 09:05 Cancha 2: dos partidos en la misma cancha` y `2026-12-19 09:05: el dueño club-x juega dos partidos a la vez`.

5. **Bloquear "Aplicar" en la interfaz** (`src/components/AdminArrangeCalendar.tsx`).
   - Si `plan.conflicts.length > 0`, muestra un bloque rojo "Choques en el calendario (N)" con la lista, siguiendo el mismo estilo que `CapacityAlert`.
   - Deshabilita "Aplicar" y pon en su `title` "Corrige los choques antes de aplicar".
   - Usa los textos tal cual, sin `dangerouslySetInnerHTML`.

6. **Ajustar el test que ya existe**. "ignora partidos GRUPOS, no los mueve…" debe seguir pasando sin cambios. Si hace falta, solo amplíalo; no le quites aserciones.

## Restricciones técnicas

- CERO EMOJIS, sin excepción: ni en interfaz, textos, código, comentarios, logs, consola, commits, docs, tests, datos semilla o nombres de archivo. Iconos solo en SVG (lucide-react, como el resto del repo).
- Marca: este repo es de un cliente (Copa Abogados / Copa Sanfra), así que no se aplica la marca Ualdo. Usa los colores y componentes que ya tiene el repo.
- Sigue las convenciones del repo: funciones puras en `src/lib/scheduling`, tests junto al archivo (`*.test.ts`), textos en español.
- Inmutabilidad: nunca mutes `Match` ni los arreglos de entrada; usa spread y `map`.
- Funciones de menos de 50 líneas, archivos de menos de 800 líneas (`arrangeCalendar.ts` tiene 646; si te acercas al límite, saca la lógica nueva a `planConflicts.ts`), y nada de anidación de más de 4 niveles.
- Manejo de errores explícito. Con datos incompletos (sin hora o sin cancha) las funciones nuevas ignoran el partido; no lanzan errores.
- No añadas dependencias.
- No toques el guardado ni la persistencia (`store.ts`, `page.tsx`): eso lo cubre el brief 34.
- No toques archivos fuera de los indicados.

## Tests

Agrega a `src/lib/scheduling/arrangeCalendar.test.ts` un bloque `describe('planCalendarArrangement - grupos y retirados')` con estos casos:

1. Un partido `GRUPOS` futuro contra un equipo retirado queda con `time: ''` y `stadium: ''`, y `clearedCount` lo cuenta.
2. Un partido `GRUPOS` contra un retirado que ya está `FINISHED` (W.O. registrado) no cambia.
3. Una fecha con un partido `GRUPOS` jugable a las 09:05 en la Cancha 2 y dos partidos de Abierta conserva las horas y canchas originales de todos. Ese caso reproduce el 19 de diciembre de 2026, y debe salir el aviso "se mantiene como está".
4. Una fecha con grupos y un partido de Abierta jugable sin hora da el aviso de "N partido(s) sin hora".
5. Una fecha sin partidos de grupos se sigue reacomodando: `retimedMatches > 0` con un caso armado para que cambie.
6. `plan.conflicts` está vacío en los casos anteriores.

Crea `src/lib/scheduling/planConflicts.test.ts`:

- `findCourtCollisions`:
  - detecta dos partidos en el mismo turno y cancha;
  - ignora partidos sin hora;
  - ignora fechas anteriores a `fromDate`;
  - ignora partidos `FINISHED`.
- `findOwnerSimultaneous`:
  - detecta dos equipos del mismo `clubId` a la misma hora en canchas distintas;
  - no avisa si son turnos distintos;
  - sin `clubId`, usa el `id` del equipo.

Agrega un test de componente para `AdminArrangeCalendar`, con Testing Library si ya está en el repo; si no, un test de la función que decide si "Aplicar" está habilitado. Comprueba que con `conflicts` no vacío el botón queda deshabilitado y se ven los choques.

Cobertura de 80 % o más en el código nuevo:

```bash
npx vitest run src/lib/scheduling --coverage
```

## Verificación final

En este orden, todo en verde:

```bash
npm run test
npm run lint
npx tsc --noEmit
npm run build
```

## Criterios de aceptación

- [ ] Un partido de grupos pendiente contra un equipo retirado queda sin hora ni cancha al acomodar.
- [ ] Una fecha con partidos de grupos jugables no se reacomoda: todos conservan hora y cancha, y aparece el aviso correspondiente.
- [ ] El caso del 19 de diciembre de 2026 (test 3) no produce choques.
- [ ] `findCourtCollisions` y `findOwnerSimultaneous` existen, son puras y tienen tests.
- [ ] Con choques en el plan, "Aplicar" queda deshabilitado y se ven los choques en rojo.
- [ ] Las fechas sin grupos se siguen reacomodando como antes (los tests existentes de `arrangeCalendar` pasan sin cambios).
- [ ] No se modificó `matchday.ts`, `exactFill.ts`, `compact.ts`, `score.ts`, `store.ts` ni `page.tsx`.
- [ ] Cero emojis en el diff.
- [ ] Tests, lint, `tsc` y build en verde.
