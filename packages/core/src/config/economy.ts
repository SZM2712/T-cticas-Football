// Diales de economía, mercado, directiva, entrenadores y negocio (Fase 6). Los calibra la
// simulación de 20 temporadas (`npm run sim:market`, docs/balance/fase6.md).

// ── Finanzas ────────────────────────────────────────────────────────────────

/**
 * Gastos de funcionamiento (personal no deportivo, estadio, viajes…). Una parte es fija: depende de
 * la "estructura de costes" del club (sus ingresos de temporadas anteriores, que se ajusta despacio)
 * y no baja de golpe si caen los ingresos —así un descenso duele—; la otra va con los ingresos del
 * año. Con los salarios generados (≈ 10–30 % de los ingresos) el margen medio queda pequeño.
 */
export const OPEX_FIXED = 0.52;
export const OPEX_VARIABLE = 0.24;
/** Cuánto se acerca la estructura de costes a los ingresos cada temporada (recortar cuesta). */
export const COST_BASE_ADJUST = 0.3;
/**
 * Perfil de gasto de cada club del juego (por su identidad, estable): cuánto presupuesto de fichajes
 * se da (×), cuánta masa salarial tolera por encima del fair play (+ fracción de ingresos) y su peso.
 * Los temerarios son los candidatos a crisis; los prudentes acumulan caja.
 */
export const SPENDING_PROFILES = {
  prudent: { budget: 0.7, wage: -0.1, weight: 0.25 },
  normal: { budget: 1, wage: 0, weight: 0.55 },
  reckless: { budget: 2.4, wage: 0.3, weight: 0.2 },
} as const;
/** También es crisis estar casi en el tope de deuda (fracción del tope). */
export const CRISIS_DEBT = 0.95;
/** Masa salarial "normal" (fracción de ingresos) para medir el exceso al diagnosticar una crisis. */
export const NORMAL_WAGE_SHARE = 0.2;
/** Jugadores (los mejor pagados) que la IA pone a la venta con las cuentas tensas y una masa salarial por encima de lo normal, antes de llegar a la crisis. */
export const TIGHT_SALES = 1;
/** Los ingresos del mes se mueven con el ánimo medio de la afición (±). */
export const INCOME_MOOD = 0.12;
/** Cambio de ingresos al cerrar la temporada: por ascenso, por descenso y por puesto frente a lo esperado. */
export const REVENUE_PROMOTION = 0.45;
export const REVENUE_RELEGATION = -0.3;
export const REVENUE_PER_POSITION = 0.012;
/** Deriva de los ingresos hacia su nivel natural (reputación) cada temporada. */
export const REVENUE_REVERSION = 0.15;
/** Presupuesto de fichajes al empezar la temporada: fracción del saldo positivo + de los ingresos. */
export const BUDGET_FROM_BALANCE = 0.35;
export const BUDGET_FROM_REVENUE = 0.08;
/** Fair play financiero: masa salarial máxima (fracción de ingresos) y deuda máxima. */
export const FFP_WAGE_SHARE = 0.55;
export const FFP_DEBT_SHARE = 0.4;
/** Interés anual de la deuda bancaria y colchón de caja (fracción de ingresos) antes de amortizarla. */
export const DEBT_RATE = 0.06;
export const CASH_RESERVE = 0.08;
/** Fracción del exceso de caja que se dedica cada mes a devolver deuda. */
export const REPAY_SHARE = 0.4;
/** Inyección de capital en crisis: probabilidad mensual (× reputación) y tamaño (× ingresos). */
export const CAPITAL_INJECTION_P = 0.08;
export const CAPITAL_INJECTION = 0.15;
/** Descuento de una venta forzada sobre el precio pedido. */
export const FORCED_SALE = -0.35;

// ── Contratos ───────────────────────────────────────────────────────────────

/** Escala salarial de un club: salario semanal base = WAGE_BASE · e^((nivel − 8)·WAGE_PER_LEVEL) · (ingresos/100)^WAGE_REVENUE_EXP. */
export const WAGE_BASE = 900;
export const WAGE_PER_LEVEL = 0.5;
export const WAGE_REVENUE_EXP = 0.6;
export const WAGE_MIN = 250;
/** Renovación de la IA: probabilidad según lo útil que sea (titular, joven con margen) y subida. */
export const RENEW_P = { core: 0.9, useful: 0.6, fringe: 0.2 };
export const RENEW_RAISE = 0.08;
/** Agentes libres sin club: a partir de esta edad se retiran al acabar la temporada. */
export const FREE_AGENT_RETIRE_AGE = 31;
/** Tope de agentes libres por club de liga: lo que sobra (los peores y mayores) deja el fútbol profesional. */
export const FREE_AGENT_CAP_PER_CLUB = 1.5;
/** Agente libre una temporada entera sin club (y con esta edad): deja el fútbol profesional. */
export const FREE_AGENT_FADE_AGE = 24;
export const FREE_AGENT_FADE_DAYS = 300;
/** Días antes del fin de contrato en que se avisa al humano. */
export const EXPIRY_WARN_DAYS = [180, 30];

// ── Mercado ─────────────────────────────────────────────────────────────────

/** Ventanas: verano (1 jul – 31 ago) e invierno (1 – 31 ene) como [mes, día] de inicio y fin. */
export const WINDOWS: readonly { from: [number, number]; to: [number, number] }[] = [
  { from: [7, 1], to: [8, 31] },
  { from: [1, 1], to: [1, 31] },
];
/** Cada club de la IA mira el mercado cada tantos días durante la ventana. */
export const AI_MARKET_EVERY = 6;
/** Fichajes máximos de un club de la IA por ventana (verano, invierno). */
export const AI_SIGNINGS_MAX = [3, 1];
/** Mejora mínima (nivel en el puesto) para que un fichaje tenga sentido. */
export const AI_MIN_UPGRADE = 0.4;
/** Edad máxima que ficha la IA (salvo cedidos y libres). */
export const AI_MAX_AGE = 31;
/** Precio que pide el vendedor: valor × (base + clave + años + rico + humano + pujas), nunca por debajo de floor. */
export const ASKING = { floor: 0.6, base: 1.2, key: 0.35, perYear: 0.04, richBuyer: 0.2, humanBuyer: 0.1, perRival: 0.12, listed: -0.3 };
/** Lo que está dispuesto a pagar un comprador de la IA (máximo sobre el valor). */
export const AI_MAX_PRICE = 1.7;
/** Detector de traspasos absurdos: precio / valor permitido. */
export const SANE_PRICE = [0.35, 3.5] as const;
/** Salario que pide un jugador: sobre su escala en el club nuevo y sobre lo que cobra. */
export const WAGE_DEMAND = { overScale: 1.05, overCurrent: 1.1, ambitionDiscount: 0.15 };
/** Margen con el que acepta lo que le ofrecen (fracción de lo que pide). */
export const WAGE_ACCEPT = 0.95;
/** Cesiones: edad máxima y parte del salario que paga el club que lo recibe. */
export const LOAN_MAX_AGE = 23;
export const LOAN_WAGE_SHARE = 0.6;
/** Cláusulas que pone la IA en los contratos nuevos. */
export const AI_RELEASE_MULT = [2.5, 4] as const;
/**
 * Blindaje de la IA: renueva a quien tiene la cláusula por debajo de `below` × su valor (la nueva
 * vuelve a AI_RELEASE_MULT × valor). Hasta `extendUpToAge` años alarga el contrato a `years` temporadas.
 */
export const CLAUSE_SHIELD = { below: 1.2, extendUpToAge: 28, years: 3 } as const;
export const AI_SELL_ON = 0.15;
/** Representantes: cuántos hay, su comisión (fracción del traspaso, según su avaricia) y lo que suben el salario. */
export const AGENTS_POOL = 160;
export const AGENT_COMMISSION = [0.03, 0.1] as const;
export const AGENT_WAGE = 0.15;
/** Memoria del representante: cómo cambia su relación con un club y cuánto pesa en lo que aconseja. */
export const AGENT_MEMORY = { deal: 0.08, lowball: -0.06, brokenPromise: -0.2, rejected: -0.03 };
export const AGENT_SWAY = 0.12;
/** Pujas: días que cuenta un interés y cuánto sube el precio por cada club rival. */
export const INTEREST_DAYS = 12;
/** Principio de ventana: los buenos jugadores ambiciosos esperan a un club más grande. */
export const WAIT_FOR_BIGGER = { days: 21, gap: 0.08 };
/** Adaptación: días hasta adaptarse (base, × falta de adaptabilidad, + si no habla el idioma, + si es de otro país). */
export const SETTLE_DAYS = { base: 45, adaptability: 120, language: 90, country: 45 };
/** Rendimiento de un recién llegado: encaje −SETTLE_FIT × (1 − adaptación). */
export const SETTLE_FIT = 0.6;
/** Tope de plantilla con el que la IA vende o libera (además de SQUAD_MAX del desarrollo). */
export const SQUAD_TARGET = 30;

// ── Directiva ───────────────────────────────────────────────────────────────

/** Revisión de la directiva cada tantos días. */
export const BOARD_REVIEW_DAYS = 14;
/** Peso de cada factor en la confianza (por revisión). */
export const BOARD_WEIGHTS = { position: 0.06, form: 0.04, finances: 0.03, fans: 0.02, discipline: 0.02 };
/** Umbrales: advertencia, ultimátum (y la confianza se recupera hacia 0 con buenos resultados). */
export const BOARD_WARNING = -0.35;
export const BOARD_ULTIMATUM = -0.6;
/** Ultimátum: puntos por partido exigidos y jornadas de liga que cubre. */
export const ULTIMATUM_PPG = 1.5;
export const ULTIMATUM_MATCHES = 8;
/** Jornadas de liga por delante que hacen falta para dar un ultimátum (si no, se decide al final). */
export const ULTIMATUM_MIN_MATCHES = 7;
/** Periodo de gracia de la directiva con un técnico nuevo (días sin juicio de resultados). */
export const BOARD_GRACE_DAYS = 60;
/** Proyecto: temporadas de confianza y presupuesto extra (fracción de ingresos) según el respaldo. */
export const PROJECT_HORIZON = { full: 3, partial: 2, none: 0 };
export const PROJECT_BOOST = { full: 0.12, partial: 0.05, none: 0 };
/** Directivas de la IA: despiden si la posición es mucho peor que la esperada a mitad de temporada. */
export const AI_SACK_GAP = 0.35;
export const AI_SACK_P = 0.25;

// ── Entrenadores ────────────────────────────────────────────────────────────

/** Días que una vacante queda abierta antes de decidir. */
export const VACANCY_DAYS = 14;
/** La reputación de un técnico en paro baja cada mes. */
export const UNEMPLOYED_REP_DECAY = 0.01;
/** Reputación que gana o pierde el técnico: objetivo, título, despido, dimisión y fichaje por otro club. */
export const REP_OBJECTIVE = { met: 0.04, missed: -0.03, title: 0.06, sacked: -0.06, resigned: -0.02, poached: 0.02 };
/** Reputación con la que empieza un técnico que arranca en paro (sin historial). */
export const START_REP = 0.3;
/** Salario anual del técnico: fracción de los ingresos del club × (0.6 + reputación). */
export const COACH_WAGE_SHARE = 0.012;
/** Años del primer contrato y de cada renovación. */
export const COACH_YEARS = 2;
/** Indemnización por despido: fracción de lo que le queda por cobrar. */
export const COMPENSATION_SHARE = 0.5;
/** La directiva renueva al técnico al acabar el contrato si su confianza supera esto. */
export const RENEW_CONFIDENCE = -0.1;
/**
 * Días que tarda la otra parte en contestar a una orden del humano en una negociación (oferta,
 * contrato o contraoferta): 0 = al simular el mismo día en que la dio.
 */
export const HUMAN_MOVE_REPLY_DAYS = 0;
/**
 * Días que tiene un club humano para contestar a la oferta de la IA por uno de sus jugadores
 * (último día en que puede actuar; si no contesta, se rechaza sola). Antes eran 3 fijos en el
 * código: avanzar una semana los saltaba sin verla.
 */
export const AI_OFFER_REPLY_DAYS = 5;
/** Días para responder a una oferta de trabajo. */
export const JOB_OFFER_DAYS = 7;
/** Una directiva no contrata a quien está muy por debajo de su reputación (margen tolerado). */
export const HIRE_REP_GAP = 0.15;
/** Tantear a un técnico con club: probabilidad por vacante si encaja (y es mejor que lo disponible). */
export const POACH_P = 0.35;
/** Si su directiva se entera de que busca otro club, la confianza baja esto. */
export const APPLY_CONFIDENCE_HIT = 0.12;
/** Probabilidad de que la directiva se entere de una candidatura. */
export const APPLY_LEAK_P = 0.5;
/** Técnicos de la IA: días mínimos en el cargo antes de poder ser despedidos. */
export const AI_SACK_MIN_DAYS = 120;
/** Técnicos de la IA: probabilidad de despido tras un descenso. */
export const AI_SACK_RELEGATED = 0.5;
/** Bolsa de técnicos en paro: si baja de esto, aparecen técnicos nuevos. */
export const COACH_POOL_MIN = 12;

/** Asistente: acepta ofertas de al menos este múltiplo del valor por un jugador que no es de los 3 mejores. */
export const ASSISTANT_SELL_MULT = 1.3;
/** Asistente: renueva a los que están entre los 18 mejores, con hasta esta edad, cuando quedan estos días. */
export const ASSISTANT_RENEW = { rank: 18, maxAge: 31, days: 120, raise: 1.1, years: [3, 2] as const };

// ── Renovaciones negociadas (contrato escrito con el representante) ─────────

/**
 * Lo que necesita un jugador para firmar, sobre el salario que pide (wageDemand): la lealtad y el
 * buen ánimo rebajan; el mal ánimo, pedir el traspaso y cada club interesado (hasta `rivalsMax`) suben.
 */
export const RENEWAL_NEED = { loyalty: 0.1, happy: 0.05, unhappy: 0.1, transferRequest: 0.25, rival: 0.05, rivalsMax: 3 };
/** Cómo valora el borrador: la prima por firma se reparte en los años; los bonus cuentan a este peso de lo esperado. */
export const RENEWAL_VALUE = { signingBonus: 1, bonusTrust: 0.6 };
/** Duración preferida: los jóvenes ambiciosos la quieren corta; desde `veteranAge`, larga (hasta `maxAge`). Cada año fuera, este castigo. */
export const RENEWAL_YEARS = { youngAge: 23, veteranAge: 30, maxAge: 35, penalty: 0.04 };
/** Cláusula: el ambicioso (ambición > `ambition`) la quiere por debajo de `mult` × su valor; si no, este castigo. */
export const RENEWAL_CLAUSE = { ambition: 0.6, mult: 3, penalty: 0.05 };
/** Postura: firma desde `signs` de lo que necesita; lo piensa desde `thinking`; por debajo de `lowball` es una ofensa. */
export const RENEWAL_STANCE = { signs: 1, thinking: 0.85, lowball: 0.7 };
/** Paciencia del representante (borradores): base, +1 cooperativo, −1 agresivo, −1 muy avaricioso (> greedy). Una ofensa gasta uno más. */
export const RENEWAL_PATIENCE = { base: 3, greedy: 0.75 };
/** Negociación rota: días hasta volver a sentarse y golpe de ánimo. Las abiertas sin borrador nuevo caducan a los `idleDays`. */
export const RENEWAL_BROKEN = { days: 90, morale: 0.06, idleDays: 45 };
/** Bonus que se pueden escribir en un contrato. */
export const RENEWAL_MAX_BONUSES = 8;
/** Lo que espera un jugador de una temporada para valorar los bonus: partidos por papel, goles y asistencias por partido por línea, convocatorias si es internacional. */
export const BONUS_EXPECT = {
  apps: { keyPlayer: 34, firstTeam: 28, rotation: 18, backup: 8, prospect: 4 },
  goalsPerApp: { GK: 0, DEF: 0.04, MID: 0.12, FWD: 0.4 },
  assistsPerApp: { GK: 0, DEF: 0.04, MID: 0.12, FWD: 0.15 },
  caps: 6,
  /** Probabilidad de ganar la liga y la copa: el favorito (1.º en reputación), los 3 primeros y el resto. */
  title: [0.35, 0.12, 0.02],
  cup: [0.2, 0.1, 0.04],
  /** Probabilidad de llegar a un umbral: holgado (lo esperado lo supera), justo (≥ 80 %) o lejos. */
  reach: [0.75, 0.35, 0.05],
} as const;

// ── Clima del club (crisis deportiva, social y económica) ───────────────────

/**
 * Presión de cada frente (0..1): resultados (puestos por debajo de lo esperado, en fracción de la
 * liga, que dan presión máxima, y derrotas recientes), afición (ánimo que da presión máxima),
 * estrellas (de las 5 mejores, cuántas descontentas dan presión máxima) y dinero (tensión o crisis).
 */
export const CLIMATE_PRESSURE = { resultsGap: 0.35, recentLosses: 4, fansMood: -0.5, starsUnhappy: 2, moneyTight: 0.2 };
/** Umbrales: tensión y crisis por presión total; o un frente grave (≥ severe) con otro serio (≥ serious). */
export const CLIMATE_LEVELS = { tense: 0.9, crisis: 1.8, severe: 0.9, serious: 0.65 };
/** Para salir de una crisis la presión total tiene que bajar de esto (margen para que no oscile). */
export const CLIMATE_EXIT = 1.1;
/** Una estrella está descontenta si pidió salir o su moral está por debajo de esto. */
export const STAR_UNHAPPY_MORALE = -0.3;
/** Las estrellas: las N mejores de la plantilla. */
export const STAR_COUNT = 5;
/** La afición vuelve poco a poco a su ánimo normal (fracción por semana). */
export const FAN_REVERT = 0.12;
/** La afición compara con lo esperado: ánimo por semana por cada fracción de liga por debajo (o por encima) de lo esperado. */
export const FAN_EXPECTATION = 0.06;
/** Ánimo de la afición por resultado en los clubes del juego (como FAN_MOOD de los humanos, sin redes). */
export const AI_FAN_RESULT = { win: 0.04, draw: -0.005, loss: -0.05 };
/** Afición que protesta (pitadas, pancartas): presión de afición desde la que lo hace y cada cuántos días como mucho. */
export const PROTEST = { pressure: 0.6, everyDays: 42, ultrasMood: -0.03 };
/** En crisis, cada semana: moral de la plantilla, tensión de las estrellas ambiciosas y confianza de la directiva. */
export const CRISIS_EFFECTS = { morale: -0.02, starTension: 0.05, board: -0.015 };
/** Clubes del juego: probabilidad semanal de que una estrella ambiciosa pida salir en plena crisis. */
export const AI_STAR_REQUEST_P = 0.06;
/** Clubes del juego en crisis: su directiva despide con este multiplicador. */
export const CRISIS_SACK_MULT = 1.8;

// ── Identidad de la directiva ───────────────────────────────────────────────

/**
 * Cómo pesa cada identidad los factores de la confianza (multiplicador de BOARD_WEIGHTS), cuánto
 * desplaza el objetivo (puestos; negativo = exige más), su paciencia extra y si mira a los jóvenes.
 */
export const BOARD_IDENTITY = {
  business: { weights: { position: 0.8, form: 0.8, finances: 2, fans: 0.8, discipline: 1 }, target: 0, patience: 0, youth: 0 },
  sporting: { weights: { position: 1.4, form: 1.2, finances: 0.6, fans: 1, discipline: 0.8 }, target: 0, patience: -0.05, youth: 0 },
  youth: { weights: { position: 0.8, form: 0.8, finances: 1, fans: 1, discipline: 1 }, target: 1, patience: 0.1, youth: 0.05 },
  ambitious: { weights: { position: 1.3, form: 1.3, finances: 0.7, fans: 1, discipline: 0.8 }, target: -1, patience: -0.1, youth: 0 },
  conservative: { weights: { position: 0.8, form: 0.7, finances: 1.6, fans: 0.8, discipline: 1.2 }, target: 1, patience: 0.15, youth: 0 },
  institutional: { weights: { position: 0.9, form: 0.9, finances: 1, fans: 1.6, discipline: 2.2 }, target: 0, patience: 0.05, youth: 0 },
} as const;
/** Minutos de los menores de 21 que una directiva de cantera considera "apostar por los jóvenes". */
export const YOUTH_MINUTES_SHARE = 0.15;
/** Contexto: confianza extra si el técnico cumplió el año pasado o ganó un título; menos en crisis. */
export const BOARD_CONTEXT = { metLastSeason: 0.1, title: 0.2, crisis: -0.1 };

// ── Reputaciones del club ───────────────────────────────────────────────────

/** Cuánto se acerca la reputación general a la mezcla deportiva/institucional cada temporada. */
export const CLUB_REP_DRIFT = 0.15;
/** Peso de la reputación deportiva en la general (el resto, la institucional). */
export const CLUB_REP_SPORTING = 0.7;
/** Reputación deportiva: por puesto por encima/debajo del esperado, por título y por ascenso/descenso. */
export const SPORTING_REP = { perPlace: 0.008, title: 0.03, promoted: 0.03, relegated: -0.05 };
/** Reputación institucional: por crisis, impagos, sanciones y técnicos despedidos en la temporada. */
export const INSTITUTIONAL_REP = { crisis: -0.04, arrears: -0.03, sanction: -0.01, sackings: -0.015, stable: 0.01 };

// ── Negocio ─────────────────────────────────────────────────────────────────

/** Gasto medio por aficionado y año en productos (€) por segmento. */
export const SPEND_PER_FAN = { ultras: 60, members: 35, casual: 6, international: 1.5 };
/** Peso de cada producto en las ventas y su margen base. */
export const PRODUCTS: Record<string, { share: number; margin: number }> = {
  shirt: { share: 0.34, margin: 0.45 }, scarf: { share: 0.1, margin: 0.6 }, cap: { share: 0.07, margin: 0.55 },
  jacket: { share: 0.1, margin: 0.4 }, ball: { share: 0.06, margin: 0.35 }, poster: { share: 0.04, margin: 0.7 },
  mug: { share: 0.05, margin: 0.65 }, kids: { share: 0.14, margin: 0.45 }, special: { share: 0.1, margin: 0.55 },
};
/** Gama: unidades (× demanda) y margen (×). */
export const TIERS = { budget: { volume: 1.35, margin: 0.6 }, standard: { volume: 1, margin: 1 }, premium: { volume: 0.65, margin: 1.7 } };
/** Estrategia: volumen o exclusividad (multiplica la demanda y el margen de todo). */
export const STRATEGY = { volume: { volume: 1.2, margin: 0.85 }, balanced: { volume: 1, margin: 1 }, premium: { volume: 0.8, margin: 1.25 } };
/** Tiendas: coste de apertura y mensual (fracción de ingresos) y ventas extra que atraen. */
export const STORE_OPEN_COST = 0.004;
export const STORE_MONTHLY_COST = 0.0006;
export const STORE_BOOST = { domestic: 0.06, abroad: 0.1 };
/** Equipación: efecto de la acogida en las ventas de camisetas. */
export const KIT_RECEPTION = { loved: 1.35, ok: 1, disliked: 0.7 };
/** Patrocinio: euros por temporada por espacio (fracción de ingresos) según la reputación. */
export const SPONSOR_SLOT_SHARE = { front: 0.06, sleeve: 0.015, shorts: 0.008, stadium: 0.03 };

// ── Departamento de análisis (según el tamaño del club) ─────────────────────

/**
 * Ingresos anuales (M€) desde los que el club tiene cada nivel de análisis: básico (sus últimos
 * resultados), estándar (temporada, puesto, comparación con la liga y plantilla), avanzado
 * (ocasiones, tiros, posesión y salarios) y élite (dinero por mes y el próximo rival).
 */
export const ANALYTICS_TIERS = { basic: 0, standard: 25, advanced: 80, elite: 180 } as const;
/** Partidos que ve un club con análisis básico. */
export const ANALYTICS_FORM_MATCHES = 5;
/** Mejorar el departamento: coste (M€, de la caja) y días hasta tenerlo listo, por nivel al que se sube. */
export const ANALYTICS_UPGRADE = {
  standard: { cost: 0.6, days: 21 },
  advanced: { cost: 2.5, days: 42 },
  elite: { cost: 8, days: 70 },
} as const;
/** Jugadores que se pueden comparar a la vez según el nivel del departamento de análisis. */
export const COMPARE_MAX = { basic: 2, standard: 3, advanced: 4, elite: 4 } as const;
/** Minutos mínimos en la temporada para entrar en la referencia de las escalas del comparador. */
export const COMPARE_MIN_MINUTES = 450;
/** Percentiles que marcan el centro y el borde de cada eje del radar (estilo informe de scouting). */
export const COMPARE_RANGE = { lo: 0.05, hi: 0.95 } as const;
/** Resultados del buscador de jugadores del comparador. */
export const COMPARE_SEARCH_LIMIT = 12;
