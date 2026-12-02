# Brief 32: La diferencia de goles pasa a ser el primer criterio de desempate

## Contexto
Copa Abogados es una app Next.js (App Router, TypeScript, Supabase, tests con Vitest). Esta versión de Next.js tiene cambios de API: lee `AGENTS.md` antes de tocar código. Este repo es de un cliente con marca propia: no aplica el manual de Ualdo.

La tabla de posiciones se calcula en `src/lib/store.ts`, función `calculateStandings` (aprox. líneas 469-615). Hoy el orden de desempate es:

1. Puntos
2. Enfrentamiento directo (mini-liga solo entre los equipos empatados: puntos H2H, luego DG H2H, luego GF H2H)
3. Diferencia de goles (DG)
4. Goles a favor (GF)
5. Fair Play (ascendente: menos puntos de tarjetas va arriba; amarilla = 1, roja = 3)

El cliente pidió que la diferencia de goles sea el primer criterio de desempate y que el enfrentamiento directo pase después de los goles a favor. Orden nuevo, para todas las tablas de todas las categorías, desde ya (también para las fases regulares ya terminadas):

1. Puntos
2. Diferencia de goles
3. Goles a favor
4. Enfrentamiento directo (mini-liga entre los equipos que siguen empatados en puntos, DG y GF: puntos H2H, luego DG H2H, luego GF H2H)
5. Fair Play (ascendente)

`calculateStandings` también alimenta:
- `src/lib/playoffs.ts` → `recomputePlayoffs` (siembra de los cuadros; los partidos de play off ya FINISHED no cambian).
- `src/lib/groupStage.ts` → `buildGroups` (puesto regular y bonificación de los grupos de +40 Varones) y `calculateGroupStandings`.

La tabla de cada grupo de +40 tiene su propio desempate (puntos con bonificación y luego puesto de la fase regular, sin DG ni H2H), definido en `docs/briefs/29_fase_de_grupos_40.md`. Ese criterio NO cambia. Lo único que puede cambiar en grupos es el puesto regular y la bonificación si la tabla regular de +40 se reordena con el nuevo criterio; el cliente aceptó ese efecto.

La leyenda visible está en `src/components/StandingsTable.tsx` (aprox. línea 179).

## Objetivo
`calculateStandings` ordena por Puntos, DG, GF, Enfrentamiento directo y Fair Play, en ese orden; la leyenda de la tabla lo muestra; hay tests que fijan cada criterio.

## Requerimientos
1. `src/lib/store.ts`, `calculateStandings`:
   - Ordena primero por puntos (desc), luego DG (desc), luego GF (desc), sobre una copia (no mutes el arreglo que recibes ni los objetos de entrada).
   - Recorre el arreglo y forma bloques de equipos consecutivos con los mismos puntos, DG y GF. Solo para bloques de 2 o más equipos, calcula la mini-liga con `computeHeadToHead` (la función actual sirve tal cual) y ordena el bloque por puntos H2H, DG H2H, GF H2H y, si persiste, Fair Play ascendente.
   - Elimina `overallCompare` si ya no tiene uso, o déjala reducida a lo que realmente use. Nada de código muerto.
   - Actualiza el comentario de las líneas 546-548 con el orden nuevo.
   - Extrae la comparación a funciones pequeñas si hace falta para mantener cada función por debajo de 50 líneas.
2. `src/components/StandingsTable.tsx`: la leyenda pasa a `Criterios: Puntos → Diferencia Goles → Goles Favor → Enfrentamiento Directo → Fair Play`.
3. No toques `calculateGroupStandings` ni su desempate por puesto regular.
4. No cambies la firma ni el tipo de retorno de `calculateStandings`.

## Restricciones técnicas
- CERO EMOJIS, sin excepción: ni en interfaz, textos, código, comentarios, logs, consola, commits, docs, tests, datos semilla o nombres de archivo. Iconos solo en SVG (en este repo, `lucide-react`).
- Sigue las convenciones existentes del repo (comentarios en español, nombres en inglés en el código, estilo de `store.ts`).
- Inmutabilidad: no mutes `teams`, `matches` ni los standings de entrada; ordena copias.
- Diseño: SOLID, DRY, KISS, funciones <50 líneas, archivos <800 líneas, sin anidación >4 niveles.
- Rendimiento: la mini-liga solo se calcula para bloques empatados en puntos, DG y GF.
- Sin dependencias nuevas. No toques archivos fuera de los indicados (más el test nuevo).

## Tests
Crea `src/lib/standings.test.ts` (Vitest), con equipos y partidos FINISHED construidos a mano, que cubra:
1. Dos equipos con los mismos puntos: va arriba el de mejor DG aunque haya perdido el enfrentamiento directo. (Este es el caso que antes daba el resultado contrario.)
2. Mismos puntos y DG: va arriba el de más GF aunque haya perdido el enfrentamiento directo.
3. Mismos puntos, DG y GF: decide el enfrentamiento directo (puntos H2H).
4. Triple empate en puntos, DG y GF: mini-liga entre los tres (puntos H2H y luego DG H2H).
5. Empate total incluido el H2H (por ejemplo empataron entre sí): decide Fair Play, va arriba el que tiene menos puntos de tarjetas.
6. Un equipo con más puntos sigue arriba aunque tenga peor DG.
7. La función no muta `teams` ni `matches` (compara `JSON.stringify` antes y después).

Los tests existentes (`groupStage.test.ts`, `playoffs.test.ts` y el resto) deben seguir pasando sin cambiar sus expectativas. Si alguno falla, revisa si el test dependía del orden viejo y explícalo en el resumen final antes de tocarlo.

Comandos:
```
npm test
npm run test:coverage
```
Cobertura >=80% del código nuevo o modificado en `store.ts`.

## Verificación final
En este orden, todos en verde:
```
npm run lint
npm test
npm run build
```
Luego, con `npm run dev` y los datos reales, abre la tabla de cada categoría y anota en el resumen final qué posiciones cambiaron respecto de producción (equipo, puesto antes, puesto después). En +40 Varones indica además si cambió el 1.o o el 2.o de la fase regular, porque eso mueve la bonificación de los grupos.

## Criterios de aceptación
- [ ] El orden es Puntos, DG, GF, Enfrentamiento directo, Fair Play en todas las categorías.
- [ ] El enfrentamiento directo solo se usa entre equipos empatados en puntos, DG y GF.
- [ ] El desempate de las tablas de grupos de +40 (puntos con bonificación y puesto regular) no cambió.
- [ ] La leyenda de `StandingsTable.tsx` muestra el orden nuevo.
- [ ] El comentario de `store.ts` describe el orden nuevo; no queda código muerto.
- [ ] `src/lib/standings.test.ts` cubre los 7 casos y pasa.
- [ ] Todos los tests pasan; lint y build sin errores.
- [ ] El resumen final lista los cambios de posición con datos reales.
- [ ] Cero emojis en el diff.
