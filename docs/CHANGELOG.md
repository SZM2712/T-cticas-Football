# Cambios por fase

## Contratos: renovación negociada y moneda de cada liga (rama `claude/contratos`)

Puntos 5 y 9 del diagnóstico. Antes el jugador aceptaba cualquier aumento y las cláusulas de la
renovación salían siempre vacías.

### Qué cambia
- **Renovación negociada** (`economy/renewal.ts`): el club escribe un borrador con salario, años,
  papel, prima por firma, bonus deportivos y cláusula de rescisión. El representante lo lee con el
  jugador. Si alcanza, firma. Si no, lo devuelve con notas en el margen (salario mínimo, años, papel,
  cláusula, otro club que pregunta) y una contrapropuesta que se puede aceptar tal cual.
  - Lo que pide sale de su salario esperado: avaricia del representante, lealtad, ánimo, pedir el
    traspaso y clubes interesados. Los bonus cuentan según lo que espera cobrar.
  - La paciencia del representante depende de su estilo y su avaricia. Una oferta ridícula gasta
    doble y se recuerda (`lowballed`). Al agotarse, se levanta de la mesa: no vuelve a sentarse
    en 90 días, el jugador lo recuerda (`salaryInsult`) y baja su ánimo.
  - Es determinista: no hay azar.
  - La postura del jugador ante un borrador se ve en palabras ("firmaría", "lo piensa", "lo
    rechaza"), nunca como número.
- **Bonus deportivos, sin pagas extra**: por gol, por asistencia, por partido jugado, por partido
  con la selección, por liga ganada, por copa ganada, y por llegar a N goles o N partidos. Se
  liquidan al cerrar la temporada.
- **Contrato escrito en la UI**: la ficha del jugador tiene la hoja del contrato (club, jugador,
  posición, representante, duración, papel, salario, prima, cláusula y bonus). Muestra la postura
  en vivo, las notas del representante en rojo y los botones para enviar y para aceptar la
  contrapropuesta.
- **Moneda de cada liga**:
  - Cada nación tiene su moneda (`@tf/data` NATION_CURRENCY): Inglaterra en libras, España,
    Italia, Alemania y Francia en euros; México en MXN, Estados Unidos en USD y Guatemala en GTQ
    cuando tengan liga.
  - El núcleo sigue guardando euros como unidad de cuenta. La UI muestra los importes en la moneda
    de la liga de tu club, al cambio de referencia (`config/currency.ts`).
  - El selector de club muestra cada liga en su moneda.
  - Nada en quetzales por defecto.
- Comandos: `renewContract` ahora acepta el borrador completo y abre la negociación (los campos
  que faltan salen del contrato actual). Nuevo comando `acceptRenewalCounter`.
- Nuevo hecho: `manager.renewalBroken`.
- Las renovaciones que hace el asistente cuando se le delegan siguen siendo directas, como antes.

### Formato de guardado
- `SAVE_VERSION` 11: `economy.renewals` (vacío al generar), con migración v10 → v11 y su test.
- El hash del mundo de referencia cambia solo por ese campo y la versión. Sin ellos da el de
  antes, 6dc3f1a105591e1b.

### Balance
- `npm run sim:renewals -- --seed=123` (`docs/balance/renovaciones.md`):
  - con el salario de hoy firma un 12 %;
  - con +15 %, un 72 %;
  - con +30 %, un 93 %;
  - la contrapropuesta pide una mediana de +6 %.

### Para después
- **Tipo de cambio que se mueve**: un cambio diario entre monedas, traspasos entre ligas al cambio
  del día y una gráfica del cambio. Encaja mejor como fase propia de economía. Necesita estado
  nuevo (la serie del cambio), decidir en qué moneda se firma cada traspaso y tocar presupuestos y
  balance. Este PR deja la base: moneda por liga y conversión en un solo sitio.

## Arreglos rápidos (rama `claude/arreglos-rapidos`)

Arreglos salidos de las pruebas en partida (diagnóstico de 9 hallazgos, versión corta).

- **Ofertas que se perdían.** Las ofertas de la IA por jugadores del club humano duraban 3 días y
  el avance de varios días se las saltaba. Ahora duran `AI_OFFER_REPLY_DAYS` (5) y **el avance se
  detiene** cuando aparece una decisión que interrumpe (oferta recibida, contraoferta, oferta de
  trabajo, ultimátum de la directiva, alegaciones), salvo que esté delegada. La barra superior dice
  por qué se paró y lleva a la pestaña correcta. Los avisos de mercado del buzón llevan a Mercado.
  Cambio de comportamiento: las ofertas viven 2 días más (afecta a partidas con club humano; el
  hash del mundo de referencia no cambia).
- **Faltas en el visor.** Las faltas ya salen en el registro del partido, con quién la comete y
  sobre quién. Ojo: el motor no graba un fotograma en la falta, así que aparece en el siguiente.
- **Goles que se notan.** Al marcar, el visor muestra un cartel y se pausa 2,5 s; tarjetas, faltas,
  palos y lesiones se anuncian sobre el campo.
- **Jugadas polémicas.** El informe del partido lista las polémicas arbitrales con minuto, tipo,
  jugador, claridad, equipo perjudicado y lo que dicen las imágenes (`matchControversiesView`).

## Fase 6C.1 — Hechos con causalidad (rama `claude/fase-6c1-hechos-causalidad`)

Primera fase de la Arquitectura v2.1: todo lo que pasa en el mundo queda como un hecho con su causa,
su posición en el día y su dueño. El mundo que se juega no cambia: la huella de 420 días de la
semilla 123 con órdenes del jugador da el mismo estado que antes, salvo los renombres previstos.

### Qué cambia
- **Hechos con causalidad** (`events/`): cada hecho lleva ID `ev_`, día, fase, posición `seq`
  (un contador por día compartido con órdenes, solicitudes y resoluciones), tipo registrado con su
  versión, sistema que lo emite, actores, causa (regla, calendario, solicitud u otro hecho),
  antecedentes, alcances y nivel de retención. 67 tipos registrados con un solo dueño cada uno.
- **Validador de causalidad** (`validateCausality`): causas que existen y van antes, sin ciclos,
  densidad de `seq`, estados de solicitudes y entregas diferidas pendientes.
- **Libro de solicitudes** (`world.ledger`, capa 1 de idempotencia): cada orden queda como
  `cmd_` → `rq_` → `rr_`, y los hechos que provoca la citan como causa.
- **Planificador por oleadas** (`events/waves.ts`): cada fase del día se drena hasta su barrera,
  con orden canónico, referencias locales, entregas diferidas guardadas en `world.causal` y un tope
  de oleadas (`WAVE_CAP_PER_PHASE`). El registro de suscripciones está vacío hasta la migración A5.
- **Bandeja de la sesión** (`submitCommand`, capas 2 y 3, fuera del hash): una orden repetida con el
  mismo token devuelve el resultado anterior sin aplicarse otra vez; el mismo token con otra orden
  se rechaza (`error.tokenConflict`). La web manda un token por orden y lo reutiliza si la misma orden
  sigue en vuelo.
- **Partido en directo (R4)**: el día se suspende al acabar la fase de partidos y `finishLive` aplica
  el resultado ahí mismo, antes del vestuario, la prensa y la economía de ese día. Mientras tanto no se
  aceptan órdenes (`error.liveMatchPending`); antes se apuntaban a ese día.
- **Manifiestos de sistemas** (`events/manifests.ts`): cada parte del estado tiene un solo dueño;
  lecturas y escrituras observadas declaradas, y las escrituras heredadas en estado ajeno (37) quedan
  como deuda con su motivo para la migración A5. Una sonda de accesos (`events/accessProbe.ts`), solo
  para tests y simulación, lo comprueba.
- **`core/hash`**: SHA-256 puro sobre JSON canónico; `detExp` con pesos enteros.
- Renombres: la renovación de un jugador hecha por el técnico es `manager.playerRenewed`; el desglose
  de `club.crisis` va en `parts`; los actores de los recuerdos usan el tipo `person`.
- `SAVE_VERSION` 9 → 10, con migración: IDs `ev_` en orden, días monótonos, `seq` desde 0,
  referencias de prensa, comité y recuerdos reescritas, reloj causal y libro vacío.
- Inventario R1, R2, R4 y R6 en `docs/arquitectura/inventario-6c1.md`.

### Tests nuevos
- `causality.test.ts`, `waves.test.ts`, `idempotency.test.ts`: causas, orden, ciclos, oleadas,
  entregas diferidas, tokens repetidos y en conflicto, guardar y cargar con la bandeja.
- `migrations.test.ts`: la v9 → v10 no pierde hechos y sus referencias siguen apuntando a lo mismo.
- `architecture.test.ts` (V-REG y V-PROV): todo tipo emitido está registrado, toda clave `error.*`
  tiene texto, las reglas citadas existen y no quedan marcas provisionales de fases cerradas.
- `manifests.test.ts` (V-MAN): un dueño por parte del estado, sin lecturas ni escrituras sin
  declarar, y el grafo de reacciones sin ciclos no declarados.

### Simulación
- `npm run sim:causality -- --seasons=20 --seed=123`: 20 temporadas con un técnico humano que manda
  órdenes repetidas, juega un directo por temporada, guarda y carga, y busca trabajo si lo echan.
  Resultado en `docs/balance/fase6c1.md`.

### Huella del mundo de referencia
`95dcb6f7ec544ffc` → `6dc3f1a105591e1b`, solo por los campos nuevos (`causal`, `ledger`, vacíos al
generar) y `SAVE_VERSION` 10. El mundo generado no cambia.

### Pendiente de aprobación
- AP-7: los 30 días que la bandeja recuerda un token (`INBOX_DEDUP_DAYS`).
- La web todavía no guarda partidas: la regla "no guardar con un directo a medias" se engancha al
  guardado cuando llegue.

## Corrección — Las órdenes abren el día (rama `claude/comandos-inicio-dia`)

Decisión de Stefan sobre AP-1: las órdenes del jugador se aplican al inicio del día y afectan a ese mismo día.

### Qué cambia
- `world.meta.today` es siempre el **día abierto**, el que está por jugarse. Antes era el último día ya simulado.
- **Orden del día**: primero las órdenes del jugador (`applyCommand` entre avances, apuntadas con la fecha de ese día); después `advanceDay` simula el día (partidos incluidos, con la alineación que acabas de fijar) y abre el siguiente.
- **Partido en directo**: su día sigue abierto hasta que `finishLive` lo cierra; las órdenes que des mientras tanto son de ese día.
- **Mundo nuevo**: el día de creación queda cerrado y `newGame` abre el primer día jugable. Se simulan exactamente los mismos días que antes.
- La interfaz muestra como "hoy" el día que está por jugarse: el día de partido aparece como hoy.
- **Una sola regla de plazos**: el plazo de algo que te toca decidir es el último día en que puedes actuar; al simular ese día, si sigue pendiente, se resuelve solo. Aplicada a:
  - ruedas de prensa: se contestan en las órdenes del día siguiente al partido (`PRESS_ANSWER_DAYS`); si no, contesta el asistente al simular ese día. Mismo momento que antes;
  - alegaciones y recursos: 5 y 7 días para actuar (`ALLEGATION_DAYS`, `APPEAL_DAYS`). Antes daban un día de más por la convención vieja;
  - negociaciones: tu oferta, tu contrato o tu contraoferta se contestan al simular el mismo día (`HUMAN_MOVE_REPLY_DAYS` = 0), es decir, con el siguiente avance, como antes.
- `SAVE_VERSION` 8 → 9, con migración (`today + 1`: los guardados de antes eran siempre entre días) y su test.
- Tests nuevos (`packages/core/test/dayOrder.test.ts`): la alineación fijada el día del partido es la que juega y la orden lleva la fecha de ese día; el día de un directo sigue abierto hasta cerrarlo; un mundo nuevo empieza con su primer día abierto.
- Huella del mundo de referencia (`seed=123`): `20b5103447092b56` → `95dcb6f7ec544ffc`, solo porque el mundo generado lleva `saveVersion` 9. Con la versión 8 da la huella anterior: el mundo es idéntico.
- Tests de delegación con ofertas preparadas a mano: ahora llegan con la fecha del día ya simulado. El test de candidatura en paro dependía del azar del sorteo (reputación 0,7 contra técnicos de la bolsa de hasta 0,74) y fallaba al cambiar la fecha del sorteo; ahora el técnico tiene 0,8.
- Bucles de tests y de `tools/sim` ajustados a la nueva convención: "avanzar hasta el día del partido" en vez de "hasta la víspera".

## Fase 6A — Economía, mercado y carrera (rama `claude/fase-6-mundo`)

### Qué hay
- **Club** (pestaña nueva): caja, ingresos, presupuesto de fichajes, masa salarial y margen, deuda, plazos pendientes y movimientos del mes. Si hay crisis económica, dice **por qué**. La directiva (identidad, ánimo, objetivo y ultimátum), el clima del club, la afición por sectores y el prestigio salen en palabras, nunca como números.
- **Mercado** (pestaña nueva):
  - búsqueda por posición, edad, nivel, precio, solo libres o solo en venta, con lo que pide cada club y el salario que pediría el jugador;
  - lista corta;
  - **tus negociaciones**: ofertas con traspaso, pagos aplazados, porcentaje de futura venta o cesión; aceptar o mejorar la contraoferta y ofrecer contrato (salario, años y papel prometido);
  - responder a las ofertas que llegan por tus jugadores: aceptar, rechazar o contraofertar;
  - delegar en el asistente las ofertas recibidas y las renovaciones;
  - los últimos traspasos del mundo.
- **Carrera** (pestaña nueva):
  - **centro de decisiones** con lo pendiente ordenado por urgencia, el plazo y lo que pasa si no haces nada;
  - tu contrato, tu prestigio, ofertas de trabajo, banquillos libres y candidaturas (que pueden filtrarse), dimisión, trayectoria y correo personal.
- **Mercado de los clubes del juego**: representantes con memoria, pujas entre clubes, cláusulas (rescisión, descenso, recompra, futura venta), cesiones con opción u obligación de compra y adaptación del fichaje.
- **Finanzas reales**: ingresos según resultados y afición, gastos fijos que tardan en ajustarse, deuda con intereses, amortización y pagos atrasados.
- **Crisis económicas con causa**: salarios, caída de ingresos, fichajes, deuda, afición o margen estrecho. Cada club tiene un perfil de gasto (prudente, normal o temerario), y los temerarios arriesgan mucho más.
- **Crisis del club que no son de dinero**: los malos resultados, la afición enfadada (que protesta) y las estrellas descontentas también hunden al club. En crisis, el vestuario y la directiva lo notan, y en los clubes del juego las estrellas piden salir.
- **Directivas con identidad** (de negocio, deportiva, de cantera, ambiciosa, prudente o institucional), con objetivos, avisos y un **ultimátum de 8 jornadas** (nunca menos de 7). El despido lleva al paro, y desde ahí a candidaturas y ofertas; también puedes empezar la carrera en el paro.
- **Población limitada (estilo regen), uno sale y uno entra**: cada baja, a cualquier edad, trae un solo canterano. Los huecos que no cubre la cantera los llena el mercado de verano con traspasos y libres. La bolsa de libres se recorta al cerrar la ventana, no el día que acaban los contratos. Antes, los menores de 21 se duplicaban en 3 temporadas; ahora el mundo mantiene su número de jugadores. No se acumulan superestrellas.
- **Los retirados salen del guardado**: quien se retira no vuelve a jugar y se borra al cierre siguiente. Los históricos (premiados, máximos goleadores, grandes nombres) quedan como exjugadores, con su trayectoria y su carácter, para que puedan volver como técnicos, directivos o presidentes. Antes el guardado crecía unos 6 MB por temporada.
- **Bota de Oro solo con primeras divisiones**, como la real. Antes contaba las segundas, donde un club recién descendido con su nivel de primera llegaba a 73 goles.
- **Las ligas nunca cambian de tamaño.** Un aplazamiento ya no puede sacar un partido más allá del 30 de junio, y si un playoff de ascenso queda sin ganador sube el siguiente de la tabla. Antes LaLiga podía quedarse con 19 clubes y el calendario reventaba en la temporada 2044/45.
- **Expectativas según la plantilla actual.** Directiva y afición esperan un puesto según la fuerza actual de la plantilla, no según la calidad con la que se generó el club; así las crisis por resultados no crecen solas con los años.
- **Blindaje de revelaciones.** Antes de abrir el mercado, la IA renueva a quien ha crecido tanto que su cláusula vale menos que él: sube la cláusula y el sueldo, y a los jóvenes les alarga el contrato, siempre que pueda pagarlo (con las cuentas tensas o sin margen salarial, se arriesga a perderlo). Antes se llegó a pagar una cláusula de 4,7 M€ por un jugador valorado en 31 M€.
- **A la estrella se la marca.** En el motor rápido, lo que destaca un jugador sobre su once deja de dar más remates a partir de 2 niveles (`QUICK_SCORE_STAR_MAX_GAP`), y el peso baja de 0,45 a 0,42. Además, nadie se lleva más del 40 % de las ocasiones de su equipo en un partido (`QUICK_SCORE_MAX_SHARE`; el récord real, Messi en 2011-12). Las diferencias se abrían con los años y la Bota de Oro subía sola, hasta 53 goles (máximo real: 50).
- **Vender antes de la crisis.** Con las cuentas tensas y una masa salarial por encima de lo normal, la IA pone a la venta a su jugador mejor pagado (`TIGHT_SALES`) antes de caer en crisis.
- **Renovar cuesta dinero.** Con las cuentas tensas, la IA solo renueva a sus jugadores clave, y sin subida; tampoco sube sueldos que no caben en su margen salarial. Antes las renovaciones subían el gasto en sueldos cada año sin mirar la caja, y las crisis por salarios crecían.
- **Élite estable desde el primer año**: el objetivo de cracks es el 0,55 % de la población del mundo (el del mundo inicial con superequipos). Antes era el 0,31 % de los jugadores con club, y la élite se recortaba a la mitad en la primera temporada.
- **Aplazamientos**: si un club de segunda juega en Europa y su partido no cabe, la liga aplaza el partido que estorba.
- **Prensa de fichajes**: los fichajes caros y la venta de una estrella de tu club abren su narrativa, con sus preguntas y artículos.
- **Análisis según el tamaño del club**:
  - tableros de equipo, jugadores, partido, economía, ventas y administración;
  - el departamento se mejora con dinero y tiempo;
  - no hay candados: al subir de nivel o al llegar a un club más grande se marcan las novedades.
- **Comparador de jugadores**:
  - radar de hasta 4 jugadores, de cualquier puesto, con plantillas de ataque, pase, defensa, físico y portero;
  - tabla con percentiles.
  - Solo se compara a jugadores propios u ojeados. La calidad de los datos depende del ojeador y del tiempo que lleve siguiéndolo (alta, media o poco fiable), y la lista corta recibe informes cada mes.
- **Estadísticas reales por jugador**: pases y acierto, pases clave, regates, entradas, intercepciones, tiros, xG, centros, duelos aéreos, paradas, porterías a cero… y físico: distancia recorrida, alta intensidad, sprints, velocidad máxima y caída en la segunda parte.
- **Premios** (pestaña nueva):
  - mejor jugador del mundo, mejor portero, Bota de Oro con sus coeficientes, mejor gol y mejor entrenador;
  - nominados al cerrar la temporada y gala a finales de octubre;
  - votan periodistas de cada país, y el mejor gol, la afición;
  - el ganador gana reputación, moral y un recuerdo; quien con mucho ego se queda sin premio lo nota.
- 778 textos nuevos en los 5 idiomas.

### Técnico
- `world.economy` con SAVE_VERSION 7 y migración v6 → v7.
- `world.formerPlayers` con SAVE_VERSION 8 y migración v7 → v8, que ya borra a los retirados del guardado antiguo (`purgeRetired`).
- El hash del mundo de referencia cambia por los bloques vacíos de la economía (`population`, `climate`, `analytics`), por `media.awards` y por la forma de la calidad de las ligas (`LEAGUE_QUALITY_SHAPE`, superequipos); cada cambio está explicado en `world.test.ts` con el hash que daría sin él.
- Detalle de juego por jugador (`PlayerDetail`) en el motor completo (contado) y en el rápido (estimado y calibrado), con streams de RNG propios (`physical`, `detail`, `goalKind`, `penalty`).
- Motor rápido: `QUICK.k` 0,45 (alineado con el motor completo por brecha de nivel), Poisson bivariante (`QUICK.shared`), estrella del once (`QUICK_SCORE_STAR`) y penaltis al lanzador.
- **Goleadores, superequipos y fenómenos calibrados con datos reales**. Fuentes: las 5 grandes ligas de 2010-11 a 2025-26 y la Bota de Oro desde 2000.
  - Hay superequipos: el campeón hace unos 86 puntos y el mejor ataque unos 86 goles (real: 88–90 y 88; antes, 73 y 69).
  - El máximo goleador de cada liga marca una mediana de 28,5 goles (real: 28).
  - Aparecen fenómenos con temporadas de 40 o más goles, raros como en la realidad: los cracks de superequipos o las estrellas muy por encima de su equipo.
  - Los penaltis (10 % de los goles) los marca el lanzador designado.
  - Los empates, las victorias locales y los goles por partido siguen dentro de los objetivos.
- Vistas `analyticsView`, `compareView`, `playerSearch` y `awardsView`.
- Vistas de solo lectura `clubEconomyView`, `marketView`, `careerView` y `decisionsView`, con un test que comprueba que no cambian el mundo.
- Reproducción de escenarios (`runScenario`) y simulación de balance `npm run sim:economy` (con `--scenario=archivo.json`). Informe en `docs/balance/fase6.md`.

### Balance (`docs/balance/fase6.md`)
20 temporadas, semilla 123, motor rápido, con un técnico humano que busca trabajo. Se cumplen los 17 criterios:
- Mercado: ningún traspaso absurdo; el precio pagado es 1,24–1,32 veces el valor (mediana).
- Crisis económicas: 51 en 20 años y como mucho 5 clubes a la vez. Ningún club pasa del tope de deuda.
- Crisis de club (resultados, afición, estrellas) todas las temporadas, sin pasar del 15 % de los clubes.
- Población estable (16 186 ± 10 jugadores). La élite va de 88 a 102 (inicio 90). La bolsa de agentes libres se estabiliza en torno a 2 400.
- Las vacantes de banquillo tardan 15 días en cubrirse (media). Hay gala con los 5 premios cada temporada.
- Ligas grandes, por 38 partidos: el campeón hace 89 puntos (mediana) y el mejor ataque 89 goles. El máximo goleador marca 27,5 (mediana) y la Bota de Oro va de 28 a 48 goles. Hay temporadas de 40+ goles en el 4 % de los casos (real: 7,5 %). Empates de liga: 24,8 %.
- Desarrollo (`npm run sim -- --dev`): P50, P95 y P99 dentro del ±8 % (desviación máxima 5,9 %) y la élite dentro del ±12 % (6,7 %). Sin choques de calendario y sin ligas que cambien de tamaño en las 20 temporadas.

## Fase 5 — Medios, redes y disciplina (rama `claude/fase-5-medios`)

### Qué hay
- **Prensa** (pestaña nueva):
  - **Ruedas de prensa** la víspera y después de cada partido. Las preguntas salen de lo que pasa en el club y nunca repiten tema y protagonista en la temporada sin un hecho nuevo.
  - Eliges respuesta y tono. Lo que dices tiene consecuencias: recuerdos de los aludidos, promesas públicas, tensión con los árbitros, expedientes, la relación con cada periodista y contradicciones que acaban en titulares.
  - **Lo que se cuenta del club**: las historias vivas (rachas, crisis, malestar, peticiones de salida, polémicas…) y lo calientes que están.
  - **Directrices del asistente**: si no respondes a tiempo, o se lo pides, responde él, sin saltárselas nunca.
- **Redes** (pestaña nueva):
  - el ánimo de cada sector de la afición y tus últimos resultados;
  - lo que publican periodistas, aficionados, jugadores y el colectivo arbitral, con su alcance;
  - tus propias publicaciones (una al día), que cuentan como declaración pública.
- **Disciplina** (pestaña nueva):
  - expedientes con sus hechos enlazados, alegaciones, sanción y recurso;
  - partidos sin banquillo (no puedes hacer cambios en directo) y cierre parcial del estadio;
  - tu relación con cada árbitro.
- **Polémicas arbitrales** con evidencia (claridad y veredicto de las imágenes), calculadas después del partido: nunca cambian el resultado.
- **Periodo de gracia del técnico** (ajuste de la Fase 4 pedido por el usuario): al llegar, el vestuario te da margen. Las quejas tardan en aparecer: la primera queja pública pasa de los días 23–36 a los 59–87, y la primera petición de salida, de los días 31–59 a los 68–110.
- El **buzón** avisa de ruedas de prensa, expedientes, resoluciones y comunicados arbitrales, y lleva a la pestaña correspondiente.
- 281 textos nuevos en los 5 idiomas.

### Técnico
- `world.media` con SAVE_VERSION 6 y migración v5 → v6 (los periodistas del país se crean si ya había un humano al mando).
- El hash del mundo de referencia cambia solo por la versión y el bloque `media` vacío. Con saveVersion 5 y sin `media` da el anterior.
- Simulación de aceptación `npm run sim:media` (20 temporadas) e informe en `docs/balance/fase5.md`.


## Fase 4 — Vestuario y ego (rama `claude/fase-4-vestuario`)

### Qué hay
- **Elegir el once titular sobre el campo** (Táctica → Alineación titular):
  - Se pulsa un puesto del dibujo y luego un jugador de la lista; si ya jugaba, se intercambian.
  - La lista se ordena por **estrellas en ese puesto**: 3 estrellas es rendir como el once titular medio, y cada estrella más o menos equivale a 1,5 niveles. Las estrellas usan el mismo cálculo que el motor (nivel en el puesto menos el desencaje).
  - Cada jugador muestra los **puestos que domina**: natural, lo domina, se defiende o no convence. Muchos son polivalentes, mejor en unos puestos que en otros.
  - Hay botón para volver al once sugerido o dejar que lo elija el cuerpo técnico.
  - Si el elegido está lesionado o sancionado el día del partido, el cuerpo técnico lo sustituye.
- **Desarrollo más realista** (DISEÑO §4.3.1): el encaje (sobre todo la táctica y el mánager) acelera o frena el crecimiento. Los prodigios ya no triunfan casi siempre: sin minutos reales o con mal encaje, su techo se erosiona. Los adultos que no son de élite pueden **florecer tarde** si la táctica y el técnico les van bien.
- **Datos reales con nombres oficiales**: Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, sus segundas divisiones y copas, y las competiciones UEFA (`packages/data/src/real/competitions.ts`). El mundo ficticio sigue con nombres genéricos.
- **Reunión con la plantilla** (Vestuario): la primera es tu **presentación**. Anuncias estilo, objetivo y forma de llevar el grupo, y cada jugador te dice si está de acuerdo, con dudas o en contra, y por qué (el estilo, el objetivo, tu forma de gestionar, la confianza o su líder). El líder más influyente habla por el grupo. Deja confianza, moral y recuerdos. Se puede repetir cada 4 semanas.
- **Pedirle que apoye tu táctica** (nuevo tema de conversación): si acepta, cumple mejor tus instrucciones durante 3 meses, y si es líder arrastra a su grupo.
- **Negociar minutos**: el jugador dice cuántas titularidades pide. Si te quedas corto, contraoferta y puedes aceptarla. Si te quedas muy corto, se ofende y lo recuerda.
- Formato del estado: SAVE_VERSION 5 (reuniones y apoyo a la táctica) con migración v4 → v5. El hash de referencia cambia solo por la versión (con saveVersion 4 da el anterior).
- **«Nueva partida» pasa a Ajustes** (⚙): idioma y «Reiniciar carrera» (semilla y datos reales), con confirmación.
- **Tomar el mando de un club** (mánager humano). Varios humanos pueden dirigir clubes distintos en el mismo mundo, y cada uno solo actúa sobre el suyo.
- **Grafo social del vestuario**: afinidad, respeto, rivalidad y envidia entre compañeros, que cambian cada semana.
- **Jerarquía** (líderes, influyentes, núcleo, periferia, marginados) y **camarillas** con nombre (los de casa, los veteranos, los de habla portuguesa…).
- **Moral contagiosa**, felicidad, estatus esperado frente al percibido y confianza en el mánager.
- **Memoria episódica**: cada jugador recuerda lo que le haces, y lo malo dura más en quien tiene ego.
- **Tres dinámicas de ego** con escalera común. Primero parece molesto, luego quiere hablar, después mueve a su agente o lanza indirectas en redes, se queja en público y, al final, pide salir:
  - celos salariales;
  - estatus prometido frente a real;
  - dos gallos en el mismo corral.
- **Promesas rastreables**: toda promesa en una conversación queda registrada con su plazo y la acción que la cumple. Romperla tiene consecuencias, también en los testigos.
- **Conversaciones**: elogiar, exigir, explicar su papel, prometer minutos, papel o renovación, y pactar roles entre gallos. **El jugador decide** cómo se lo toma.
- **Decisiones**: capitán, lanzadores y renovación.
- **Encaje** (táctico, cultural, social y contigo): ±5 % de rendimiento en partido.
- **Buzón** con todo lo que pasa en el vestuario.
- **Preparación multijugador**: autor en cada comando, varios mánagers y sal de turno en la semilla de los partidos.
- **Rendimiento**:
  - el desarrollo mensual se reparte por días;
  - caché de nivel por jugador;
  - con humanos en la partida, el motor completo solo en sus partidos y en las selecciones con jugadores suyos.
  - El avance de día pasa de 215 ms a 55 ms en el percentil 90 (Node) y las 20 temporadas de simulación, de 283 s a 188 s.
- **Estado v4** con migración.
- **Niños prodigio (wonderkids)** (petición del usuario): cada temporada sale un canterano de 16–17 años con un nivel muy alto para su edad y techo de estrella (el mundo inicial trae 5). El cupo de élite no les recorta el techo, aunque no todos triunfan.
- **Salario y valor de mercado visibles** (petición del usuario): en la plantilla y en la ficha se ven el salario semanal, el fin de contrato y un valor de mercado estimado. El valor sale solo de datos visibles (nivel, edad, reputación y años de contrato); el mercado completo llega en la Fase 6. Al renovar, el campo parte del salario actual.
- **Ficha del jugador** (peticiones del usuario):
  - se abre al pulsar cualquier nombre (plantilla, vestuario, buzón, goleadores, camarillas, chismes) en una ventana encima de la pestaña, que se cierra con Esc;
  - gráfica de habilidades por grupo (técnica, mental, física; los porteros, las de portería).
- **Elegir club al empezar** (petición del usuario):
  - al abrir el juego o empezar una partida se abre el selector de club: liga, prestigio, nivel, estadio y presupuesto;
  - en el mismo selector se elige **mundo real (clubes y jugadores 2026/27) o ficticio**, y el juego recuerda la elección. Por la regla 7, el núcleo sigue siendo ficticio por defecto;
  - en la cabecera siempre está «Tu club», con acceso directo.
- **Vestuario más visible**: líderes, camarillas y **chismes** (piques, quejas, indirectas en redes, quién sale de noche, quién pasa de tus instrucciones, promesas rotas, prodigios de la cantera…).
- **Salario aceptado**: quien acaba de firmar no se queja de su salario durante un año, salvo que después llegue o renueve un compañero que cobre más.
- **Élite dentro de ±12 %** (criterio del usuario):
  - la «generación que viene» se dimensiona con las salidas previstas por la edad de los cracks;
  - si faltan cracks, los jóvenes que llegarían antes reciben techo de élite;
  - fuera de ±6 %, un ajuste de cierre sobre unos pocos jugadores en el límite (eventos `player.agingToll` y `player.breakthrough`);
  - la experiencia ya no lleva a nadie por encima de su techo.
  - Resultado: 49–54 frente a 52 en 20 temporadas (antes, ±29 %).

### Balance (`docs/balance/fase4.md`)
- Los 8 escenarios guionizados están dentro de rango en 200 semillas cada uno.
- Un vestuario desatendido 4 meses da señales y alguna queja, pero ninguna petición de salida.
- Avance de día en el navegador: p50 14 ms y p90 51 ms sin limitar la CPU. Con ×4 se estima ≈ 56 ms y ≈ 204 ms (la limitación de Chromium no llega al Worker, así que se estima multiplicando).
- Partidos sin cambios. Desarrollo: P50, P95 y P99 en rango, y la élite ya cumple el ±12 % (desviación máxima 5,8 %).
- El hash del mundo de referencia cambia por los campos nuevos del estado v4 y por los niños prodigio del mundo inicial.

## Fase 3 — Desarrollo (rama `claude/fase-3-desarrollo`)

### Qué hay
- **Desarrollo mensual de todos los jugadores**:
  - techo latente que se mueve, sobre todo en la etapa formativa;
  - crecimiento hacia el techo según la edad, la maduración, los minutos, el entrenamiento y la actitud;
  - reparto por atributos según el talento natural y el foco;
  - declive físico y técnico con la edad, y experiencia;
  - secuelas de lesiones largas.
- **Informe «¿por qué?»** de cada jugador: los factores del mes en texto (por ejemplo «le faltan minutos», «duerme poco: su vida nocturna pasa factura»).
- **Plan individual con el staff** (idea del usuario):
  - foco e intensidad del entrenamiento, dieta del nutricionista, rutina del preparador físico, rutina de sueño y mentor;
  - **el jugador decide cada mes si lo cumple**: lo cumple, a medias o no, según su profesionalidad, su vida fuera del campo, su ego, la autoridad del técnico y la calidad del staff;
  - los efectos dependen de lo que de verdad hace: crecimiento, atributos, peso, recuperación y riesgo de lesión;
  - nuevo staff por club: nutricionista y preparador físico.
- **Mentoría**: el joven toma hábitos del veterano, buenos y malos; si chocan los egos, queda registrado.
- **Ojeadores con incertidumbre**: creencias propias con sesgo, horquilla de potencial en estrellas y confianza que crece al observar más.
- **Relevo generacional**: retiradas, cantera que cubre huecos y jugadores libres. Hay cupo de talento de élite para que el mundo no se infle en 20 temporadas.
- **Retiradas anticipadas** (idea del usuario): un jugador puede plantearse dejarlo por una lesión grave, por motivos personales o por la edad. El técnico puede hablar con él una vez (club, papel importante, apoyo o aceptar) y **él decide**.
- **UI**: ficha de jugador al pulsar en la plantilla, con:
  - evolución en gráfica y por temporadas;
  - «¿por qué?»;
  - editor del plan y lo que cumplió el último mes;
  - staff;
  - informes de ojeadores;
  - aviso de retirada con las opciones para convencerle.
- **Estado v3** con migración.
- `npm run sim -- --dev`: talento mundial por temporada y criterio de no inflación.

### Balance (`docs/balance/fase3.md`)
- 20 temporadas: P50 −6,3 %, P95 +1,8 %, P99 +0,5 % ✅.
- Élite (CA ≥ 16): no se infla (53 → 54), pero oscila entre 44 y 64 (±23 %): ❌ con el ±8 % original. Es un recuento de unos 55 jugadores; hay propuesta de criterio en el informe.
- Partidos: siguen en rango tras el desarrollo (8 temporadas: 2,55 goles, 42,9 % local, 24,8 % empates, 0,16 rojas).
- El hash del mundo de referencia cambia por el staff nuevo, la brecha inicial techo–CA, el cupo de élite al generar y los campos de desarrollo del estado v3.

## Fase 2 — Motor de partido (rama `claude/fase-2-motor-partido`)

### Qué hay
- **Motor de partido por zonas** (`core/match/engine.ts`):
  - Cadenas de posesión y duelos logísticos contra el defensor más cercano según la forma táctica rival.
  - Tiros con xG por tipo de ocasión.
  - Faltas (también tácticas), tarjetas con árbitros de rigor distinto, lesiones, cansancio minuto a minuto, cambios de la IA y gestión del marcador.
  - Prórroga y penaltis teniendo en cuenta la ida.
  - Fotogramas clave para el visor 2D que no consumen RNG: verlo o no, el partido es el mismo.
- **Tácticas** (`types/tactics.ts`):
  - Seis sistemas y diales de mentalidad, presión, ritmo, amplitud y juego directo.
  - **Balón parado** completo: córners (primer palo, segundo palo, en corto, al borde del área y cuántos suben), faltas (tirar, centrar o en corto), saques de banda (cortos o largos al área), saque inicial al empezar y tras el descanso (elaborar o en largo) y lanzadores designados de penaltis, faltas, córners y saques largos.
  - **Instrucciones individuales** (13): el jugador decide en cada partido si las cumple según su profesionalidad, su ego, el choque con su forma de ser y la autoridad del técnico. Ignorarlas queda registrado en el mundo (`player.ignoredInstruction`) para la Fase 4.
- **Partido en directo**:
  - Se puede pausar en cualquier momento; en el descanso y antes de la prórroga se pausa solo.
  - En la pausa se hacen cambios, se cambia el sistema o la mentalidad, la presión y el ritmo, y se dan o quitan instrucciones; cada jugador vuelve a decidir si hace caso.
  - La IA rival reacciona a los cambios claros de mentalidad.
  - Es determinista: lo ya jugado nunca cambia, no se puede volver atrás y las intervenciones quedan guardadas en el partido.
- **Comandos** `setTactics` y `clearTactics`, validados (jugadores de la plantilla, rangos y rutinas válidas). La UI nunca toca el estado.
- **Consecuencias**:
  - Goleadores, asistentes y tarjetas en cada resultado.
  - Estadísticas por competición que pasan a la trayectoria al cerrar la temporada, más el máximo goleador en el historial.
  - Forma física que se recupera por días.
  - Lesiones con fecha de alta.
  - Sanciones por competición: roja directa 2 partidos, doble amarilla 1, cada 5 amarillas 1.
  - Internacionalidades.
  - Eventos de roja, lesión larga e instrucción ignorada.
- **Modelo rápido** recalibrado contra el motor completo; es el motor del LOD ligero (partidos entre clubes en sombra).
- **Estado v2** (`SAVE_VERSION = 2`) con migración v1→v2 y test.
- **`npm run sim`** (`tools/sim`): métricas de balance frente a los criterios de la fase y comparación motor completo frente a rápido sobre los mismos emparejamientos.
- **UI de depuración** (`apps/web`, `npm run dev`):
  - React + Vite y el juego en un Web Worker.
  - Pestañas: clasificación, resultados, plantilla (forma, lesiones, sanciones y estadísticas), goleadores, táctica completa y partido en directo con visor 2D, registro de eventos, estadísticas e instrucciones cumplidas o ignoradas.
  - En los 5 idiomas. Los datos reales se cargan solo si se piden.
- `npm run gen -- --seasons=N` muestra también los máximos goleadores y acepta `--engine=auto|full|quick`.

### Balance (criterios de DISEÑO §7)
20 temporadas, semilla 123, motor completo (`docs/balance/fase2.md`), en partidos de liga:

| Criterio | Objetivo | Resultado |
|---|---|---|
| Goles por partido | 2,5–2,9 | 2,64 ✅ |
| Victorias locales | 42–47 % | 43,4 % ✅ |
| Empates | 24–28 % | 24,7 % ✅ |
| Rojas por partido | 0,1–0,2 | 0,19 ✅ |
| Modelo rápido frente al completo | ±3 % | goles +0,6 %, locales +0,9 pp ✅ |
| Partido reproducible por `seedPath` | sí | test ✅ |
| Cola larga de goleadores | sí | P50 2 · P90 10 · P99 24 · récord 50 ✅ |

### Decisiones y desviaciones
- **Motor completo para todos los partidos con clubes jugables o selecciones** (`auto`). Los partidos entre clubes en sombra usan el modelo rápido. Una temporada mundial completa tarda ~20–25 s (~2,5 ms por partido), menos de 100 ms por día de juego.
- **Determinismo en navegador** (pendiente de la Fase 1): verificado a mano con Playwright. El mismo mundo tras 60 días tiene el mismo hash en Chromium (Web Worker) que en Node. Firefox y Safari no se han probado; si difieren, se añadiría un módulo de matemática determinista.
- **Test de temporadas**: usa el modelo rápido para no tardar minutos en CI (prueba calendario y competiciones, no el motor). El motor completo tiene su propio test (`match.test.ts`) y la CI ejecuta una temporada de `sim`.
- **Hash del mundo de referencia actualizado** por el formato v2 (campos nuevos; la generación no cambia).
- **Ideas registradas** (DISEÑO §11.3 y §11.4):
  - Multijugador asíncrono para 2–10 humanos con servidor propio, avance por días que solo espera a quien juega y anti-repetición con sal secreta por día. Pasa a ser la **Fase 8**.
  - Redes sociales ficticias, polémica arbitral con evidencia y comité de disciplina, dentro de la **Fase 5**.
  - El roadmap se renumera: 9 Assets e IA, 10 Pulido, 11 Director deportivo y presidente.
- **Pendiente para fases posteriores**:
  - Elegir el once a mano desde la UI: el plan ya lo admite, falta el control visual (Fase 7).
    - Conectar las instrucciones ignoradas con relaciones y tensiones de ego (Fase 4).
  - Controversias arbitrales con evidencia (Fase 5).

## Fase 1 — Núcleo (rama `claude/fase-1-nucleo`)

### Qué hay
- **Monorepo** con npm workspaces (`packages/core`, `packages/data`, `packages/i18n`, `tools/gen`), TypeScript estricto, Vitest, ESLint (con regla que prohíbe `Math.random`/`Date` en el núcleo) y CI de GitHub Actions.
- **RNG determinista**: `xoshiro128**` + `splitmix32`, *streams* derivados por ruta (`fork("match/mt_0001")`) que no dependen del consumo del padre; distribuciones (normal, beta, Poisson, ponderada, normal multivariante por Cholesky).
- **Tiempo** sin `Date`: `GameDay` con aritmética de calendario civil entera.
- **Datos**: 125 naciones reales en 6 confederaciones (55 europeas), 42 culturas de nombres con datos de apariencia, ~300 ciudades reales de las 5 naciones jugables, patrones de nombres de club por idioma, listas de bloqueo de clubes reales y futbolistas famosos.
- **Generación del mundo** (~1,6 s): 198 clubes en 10 ligas jugables con tamaños reales + ~380 clubes "en sombra" (tercer nivel de las naciones jugables y clubes de las naciones no jugables), ~15.900 jugadores, ~2.200 miembros de staff, 125 selecciones con convocatoria y Elo.
  - Jugadores: atributos coherentes con posición, edad y altura; perfil psicológico de 12 rasgos con correlaciones (cópula gaussiana) y 15 % sembrado hacia arquetipos; atributos ocultos derivados; techo latente inicial; doble nacionalidad para jugadores de origen inmigrante; apariencia canónica para retratos.
- **Competiciones** (motor de formatos genérico): ligas, copas con exentos y cabezas de serie que entran tarde, playoffs de ascenso, promociones contra la 1.ª división o contra el nivel en sombra, 3 competiciones europeas con fase de liga de 36 (sorteo suizo, 4 en casa / 4 fuera, sin cruces del mismo país), Ligas de Naciones (Europa A–D y Norte/Centroamérica) con ascensos y finales, clasificatorias por confederación, Mundial de 48, Eurocopa, Copa de las Américas, Copa Oro, Copa de África, Copa de Asia y amistosos en ventanas libres.
- **Calendario**: ventanas FIFA, semanas continentales, parones invernales y asignación de día concreto por partido con descanso mínimo de 3 días (recolocación recursiva de partidos vecinos). 0 choques en 4 temporadas.
- **Motor de días**: avanza día a día, convoca selecciones, programa amistosos, resuelve partidos, sortea rondas, cierra temporadas (ascensos/descensos, historial) y crea la siguiente.
- **i18n**: catálogo es/en/fr/de/zh para posiciones, atributos, arquetipos, confederaciones, competiciones y fases; nombres de países con `Intl.DisplayNames`.
- **Vistas** de jugador y club para la UI que nunca exponen ocultos, perfil psicológico ni techo latente.

### Paquete opcional de clubes reales
- `dataPack: "real"` (CLI: `--real`): las 10 ligas con sus clubes reales de 2025/26 (más tercera división como nivel en sombra) y los grandes de 17 ligas europeas no jugables, con colores, estadios de primera y una fuerza aproximada editable (`packages/data/src/real/clubs.ts`).
- **Jugadores reales**: ~1.800 jugadores (plantillas 2025/26 de los 98 clubes de primera división y los internacionales que juegan en Portugal, Países Bajos, Bélgica, Escocia, Turquía, Arabia Saudí, MLS, Brasil, Argentina y México). Las selecciones convocan a sus estrellas reales. Los huecos de plantilla se completan con suplentes ficticios.
- Los niveles son estimaciones del juego y la personalidad se genera al azar sin arquetipos extremos sembrados.
- **CSV**: `--export-players=jugadores.csv` exporta el pack; `--players=jugadores.csv` carga uno editado (con validación de club, nación, posición y nivel).
- `--top=20` (clubes más fuertes) y `--squad="Real Madrid"` / `--squad=ES` (plantilla o convocatoria).
- Hash del mundo de referencia actualizado: se añadieron 6 naciones africanas (Gambia, Guinea-Bisáu, Zimbabue, Mozambique, Togo, Guinea Ecuatorial) necesarias para nacionalidades reales.

### Datos actuales (2026/27)
- `npm run import:football-data` descarga las plantillas actuales de football-data.org (clave en `FOOTBALL_DATA_API_KEY`) y genera `packages/data/current/` (players.csv, leagues.json, report.md, raw.json). Conserva niveles conocidos, reconoce nombres escritos de otra forma, corrige fechas erróneas de la fuente y marca como estimados a los nuevos.
- `tools/import/src/reviewed.ts`: niveles revisados a mano que se aplican en cada importación.
- Segundas divisiones de ES/IT/DE/FR verificadas por búsqueda web (no están en el plan gratuito de la API).
- `npm run gen -- --current` usa estos datos.

### Ideas registradas para fases futuras
- Cláusulas de contrato (recompra por años, pagos a plazos, etc.) y roles jugables de director deportivo y presidente: `DISEÑO.md` §11.

### Provisional (se sustituye en la Fase 2)
- Los partidos se resuelven con un **modelo rápido de Poisson** por calidad del once (`match/quick.ts`), solo para que las competiciones avancen y poder probar calendario, clasificatorias y ascensos durante varias temporadas. No está calibrado contra los rangos de la §11.

### Desviaciones respecto al plan
- Test de sensibilidad con 6 semillas en vez de 50 (cada mundo tarda ~1,6 s).
- Test de determinismo en navegador: aplazado a la Fase 2, cuando exista `apps/web`. Riesgo conocido: `Math.exp/log/cos` no están garantizados bit a bit entre motores JS; si el test falla, se añadirá un módulo de matemática determinista.
- La siembra (`talent shape`) de atributos no se guarda: se deriva del stream `shape/<id>`, lo que ahorra ~45 números por jugador en el guardado.

### Números del mundo de referencia
Ver [`balance/fase1.md`](balance/fase1.md).
