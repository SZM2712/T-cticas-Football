# Inventario de la Fase 6C.1 — hechos, bucle diario, directo y guardados

Resultado de las inspecciones R1, R2, R4 y R6 de la Arquitectura v2.1 tal como quedaron en el
código de la 6C.1. El registro de tipos (`packages/core/src/events/registry.ts`) y los manifiestos
(`packages/core/src/events/manifests.ts`) son la fuente; este documento los explica.

## R1 — Tipos de hechos y quién los emite

67 tipos registrados, cada uno con un solo sistema dueño, su fase habitual y su nivel de retención.
Todo `emit` comprueba el registro (V-REG) y un test recorre el código buscando tipos sin registrar.

| Sistema | Tipos | Tipo (fase, retención) |
|---|---:|---|
| core | 2 | `action.rejected` (commands, ephemeral), `manager.acted` (commands, ephemeral) |
| competition | 1 | `competitionFinished` (matches, historic) |
| match | 3 | `match.redCard` (matches, season), `player.injured` (matches, season), `player.ignoredInstruction` (matches, ephemeral) |
| development | 8 | `player.retired` (season, historic), `player.prodigy` (season, historic), `player.agingToll` (season, season), `player.breakthrough` (season, season), `player.consideringRetirement` (development, season), `player.retirementDecision` (development, season), `player.mentorClash` (development, ephemeral), `player.planIgnored` (development, ephemeral) |
| social | 9 | `manager.tookCharge` (commands, historic), `manager.presentation` (commands, season), `manager.teamMeeting` (commands, season), `player.egoStep` (social, ephemeral), `manager.talk` (commands, season), `manager.promiseBroken` (social, season), `manager.captain` (commands, season), `manager.persuadedRetirement` (commands, season), `manager.delegation` (commands, ephemeral) |
| media | 9 | `media.caseOpened` (media, season), `media.caseResolved` (media, season), `media.appeal` (commands, season), `media.refereeReport` (matches, season), `media.controversy` (matches, season), `media.hypocrisy` (commands, season), `awards.nominees` (season, season), `awards.gala` (season, historic), `award.won` (season, historic) |
| economy | 35 | `club.crisis`, `club.capitalInjection`, `club.analyticsOrdered`, `club.analyticsReady`, `manager.sacked`, `manager.resigned`, `manager.expired`, `manager.poached`, `board.vacancy`, `board.aiSacked`, `board.hired`, `manager.jobOffer`, `manager.applied`, `board.applicationLeaked`, `manager.declinedJob`, `manager.renewed`, `manager.playerRenewed`, `manager.startedUnemployed`, `market.loanReturn`, `market.freeAgent`, `market.renewal`, `club.climateCrisis`, `club.climateCalm`, `fans.protest`, `player.transferRequest`, `market.interest`, `assistant.offer`, `assistant.renewed`, `market.transfer`, `board.ultimatum`, `board.warning`, `board.sacked`, `board.projectFailed`, `board.project`, `manager.projectPitch` |

Cambios de nombre y de forma al registrar (la migración v10 los aplica a los guardados):

- `manager.renewed` servía para dos cosas. La renovación de un jugador hecha por el técnico se
  llama ahora `manager.playerRenewed`; `manager.renewed` queda para la del propio técnico.
- `club.crisis` llevaba el desglose mezclado con el resto de campos; ahora va en `parts`.
- `player.retired` lo emite siempre desarrollo (`announceRetirement`), también cuando la retirada
  la decide un contrato que vence en economía.
- Una orden aceptada que no emitía nada deja `manager.acted`; un rechazo, `action.rejected`.

**Lectores con cursor.** Las narrativas y las publicaciones leen la bitácora con un cursor
(`media.cursor`) en lugar de suscribirse. Siguen así: pasarlas a suscripciones es la migración A5
(6D.5 en adelante). El registro de suscripciones (`events/subscriptions.ts`) está vacío, pero el
planificador por oleadas ya corre en cada fase, así que el primer suscriptor funciona sin tocar el bucle.

**Causas.** Un hecho de un paso heredado tiene como causa la regla que ejecuta ese paso (14
`RuleKey`, en `events/types.ts`); un partido, su entrada de calendario `fixture:<partido>`; una
orden, su solicitud `rq_`. La causa fina (un hecho que causa otro) llega con los suscriptores.

## R2 — Orden del bucle diario

El orden de fases sigue el del código anterior, para no cambiar el comportamiento. La huella de
420 días de la semilla 123 con órdenes del jugador da el mismo mundo antes y después de la 6C.1,
salvo los renombres previstos (actores e IDs de hechos).

| Fase | Pasos (regla o calendario) |
|---|---|
| `commands` | Las órdenes del jugador, cada una un paso con su solicitud. La ventana se cierra al avanzar |
| `season` | `season.rollover` (1 de julio), `media.awards` |
| `development` | `development.daily`; el día 1 de cada mes `development.scouting`, `development.retirementReview`, `social.memoryPrune` |
| `schedule` | `schedule.internationalWindow` (lunes de ventana FIFA), `schedule.tournamentCallUps` |
| `matches` | Un paso por partido, causa `fixture:<partido>` |
| `social` | `social.daily` |
| `media` | `media.daily` |
| `economy` | `economy.daily` |
| `market`, `information`, `decisions`, `resolution`, `close` | Sin pasos todavía: se drenan y se cierran |

Al terminar cada fase el planificador la drena hasta su barrera. Después de `close` se abre el día
siguiente (`meta.today + 1`).

Diferencia con el documento de arquitectura (§ orden fijo de fases): allí el orden es `commands` →
`schedule` → `matches` → `development` → `economy` → `market` → `social` → `media` → …, y no hay
fase `season`. El código real hace la temporada y el desarrollo antes del calendario y los partidos,
y la economía al final. Reordenarlo cambia el mundo (por ejemplo, el desarrollo de un día vería los
partidos de ese día), así que la 6C.1 inventaría el orden real y lo fija con el hash de referencia.
Pasar al orden del documento es un cambio de balance aparte, con su propio hash.

## R4 — Partido en directo

Decisión: un partido en directo suspende el día al terminar la fase `matches`. `finishLive` aplica
el resultado en esa misma fase (causa `fixture:<partido>`) y sigue con `social`, `media`,
`economy` y el cierre. Antes el resto del día corría sin el resultado del directo y el partido se
aplicaba después, con riesgo de procesarse dos veces.

Cambio de comportamiento: lo que pasa en el día de un partido en directo (vestuario, prensa,
economía) ya ve su resultado ese mismo día.

Mientras el día está suspendido no se acepta ninguna orden (`error.liveMatchPending`): la ventana
de órdenes ya pasó. Las intervenciones del directo (`liveIntervene`) no son órdenes de la ventana:
cambian la entrada del partido, que el motor vuelve a simular entera al cerrarlo. Siguen fuera del
libro de solicitudes hasta la 6C.2.

## R6 — Guardados de prueba

No hay guardados binarios en el repositorio. Las pruebas de migración (V-MIG-1) fabrican un
guardado de cada versión desde un mundo actual (`legacy()` da el formato v9 y de ahí se quitan
campos hacia atrás hasta v1) y migran hasta la versión actual. La de v9 → v10 comprueba que no se
pierde ningún hecho, que los IDs y las referencias de prensa, comité y recuerdos apuntan a lo mismo
(V-MIG-2), y que el mundo migrado pasa la integridad y se sigue jugando (V-MIG-3).

Puntos de guardado: al cerrar un día o después de una orden, nunca con un partido en directo a
medias. La web todavía no guarda (llega en la Fase 7); cuando lo haga, la bandeja de sesión va en la
misma transacción que el mundo y fuera de su hash.

## Manifiestos (V-MAN)

Cada parte del estado tiene un solo dueño. Lo observado con la sonda de accesos (400 días con
órdenes del jugador y dos temporadas completas de `sim:causality --manifests`) está declarado; las escrituras en estado ajeno del código heredado quedan como
`legacyWrites`, con su motivo, y son la lista de trabajo de la migración A5:

| Sistema | Es dueño de | Escrituras heredadas en estado ajeno |
|---|---|---:|
| core | `meta`, `events`, `causal`, `ledger`, `idCounters` | 0 |
| competition | `competitions`, `matches`, `hosts`, `history`, `leagues`, `nationalTeams`, `nations` | 12 (casi todas del cierre de temporada) |
| match | `stats`, `tactics` | 10 (todo lo que deja un partido) |
| development | `players`, `plans`, `scouting`, `formerPlayers`, `staff` | 1 |
| social | `managers`, `relationships`, `trust`, `memories`, `commitments`, `inbox`, `dressing`, `salts` | 5 |
| media | `media` | 4 |
| economy | `economy`, `clubs` | 5 |

## Pendiente de aprobación

- AP-5: los diales de la selección de decisiones (`config/decision.ts`). En la 6C.1 solo existen
  como biblioteca.
- AP-7: los 30 días que la bandeja recuerda un token resuelto (`config/causality.ts`).
