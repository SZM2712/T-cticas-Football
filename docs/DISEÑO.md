# Tactical Football — Documento de diseño técnico

> Versión 0.1 · Plan inicial previo a escribir código.
> Fuente: el documento de visión original (secciones 1–14). Aquí se convierte en arquitectura, modelo de datos, algoritmos y plan de fases.
> Decisiones de producto: §9. Alcance del mundo v1: §8.

---

## 1. Visión en una frase

Un mánager de fútbol donde los números importan pero las personas importan más: cada decisión (una suplencia, una frase en prensa, un fichaje con más salario que el líder) deja una huella que el mundo recuerda y a la que reacciona según la personalidad de cada actor.

Pilares que guían todas las decisiones técnicas:

1. **Memoria** — los actores recuerdan (memoria episódica con decaimiento por rasgos).
2. **Coherencia** — lo que dices se registra (declaraciones, `Commitment`s) y se contrasta con lo que haces.
3. **Incertidumbre honesta** — el potencial es un proceso estocástico, no un número escondido.
4. **Explicabilidad** — todo número importante tiene un desglose "¿por qué?".
5. **Determinismo** — reproducible con semilla para depurar y balancear.

---

## 2. Arquitectura

### 2.1 Capas

```
┌────────────────────────── apps/web (React + Vite, PWA) ──────────────────────────┐
│  pantallas · paneles · mapa del vestuario · bandeja · i18n · accesibilidad       │
│        │ Command (intención del usuario)          ▲ View (proyección solo lectura)│
└────────┼──────────────────────────────────────────┼──────────────────────────────┘
         ▼               postMessage (Comlink)       │
┌──────────────────────── Web Worker: GameHost ─────────────────────────────────────┐
│  packages/core  (TS puro, determinista)                                           │
│   commands → validate → systems(tick) → WorldEvent[] → reducer → World            │
│   views/  (selectores puros que construyen las proyecciones con "¿por qué?")      │
│   ports/  DialogueProvider · Clock · (nada de IO directo)                          │
└──────────────────────────────────┬────────────────────────────────────────────────┘
                                   ▼
          apps/web/persistence (Dexie)  ·  tools/sim (Node)  ·  tools/assets (Node)
```

- **World** es un objeto plano serializable. Nunca se muta desde fuera del reductor.
- **Systems** son funciones puras `(world, rng, ctx) => WorldEvent[]`. Se ejecutan en orden fijo dentro de un `tick` diario.
- **Reducer** aplica eventos al mundo. Los eventos también alimentan memoria episódica, narrativas y la bandeja de entrada → un solo camino para "consecuencias".
- **Event log**: los `WorldEvent` relevantes se conservan (con poda por antigüedad e importancia) para depuración, narrativas y prensa ("te recuerdo que en marzo dijiste…").

### 2.2 Nivel de detalle (LOD) — clave para el rendimiento

Simular el grafo social y la memoria completa de 3.000+ jugadores cada día no cabe en 200 ms en móvil. Por eso:

| LOD | A quién | Qué se simula |
|---|---|---|
| **Completo** | Club del usuario (+ rivales directos en semanas de partido) | Grafo social diario, memoria episódica completa, dinámicas de ego, conversaciones |
| **Medio** | Clubes de la misma liga | Moral/felicidad agregadas, grafo semanal simplificado, eventos de ego solo de alto impacto (que salen en prensa) |
| **Ligero** | Resto del mundo | Desarrollo mensual, moral escalar, partidos con motor rápido (modelo estadístico calibrado contra el motor completo) |

Un club sube de LOD cuando el usuario interactúa con él (ofertas, ojeo intenso, partido). Promover de ligero a completo **regenera de forma determinista** el detalle faltante a partir de los agregados (con su propio stream de RNG).

### 2.3 Estructura de carpetas

```
/
├── CLAUDE.md
├── docs/
│   ├── DISEÑO.md            (este archivo)
│   ├── CHANGELOG.md         (resumen al cerrar cada fase)
│   └── balance/             (informes de simulación exportados)
├── packages/
│   ├── core/
│   │   └── src/
│   │       ├── rng/          xoshiro128**, splitmix32, streams nombrados, distribuciones
│   │       ├── types/        tipos del dominio (ver §3)
│   │       ├── config/       diales de balance (constantes documentadas)
│   │       ├── time/         GameDay, calendario, temporadas, ventanas de fichajes
│   │       ├── world/        World, ids, reducer, eventos, serialización, hash
│   │       ├── gen/          generación de mundo (naciones, ligas, clubes, jugadores, staff)
│   │       ├── competition/  fixtures (Berger), tablas, ascensos, copas
│   │       ├── match/        motor de partido (Fase 2)
│   │       ├── development/  techo latente, crecimiento, entrenamiento, ojeo (Fase 3)
│   │       ├── psyche/       perfil, estado emocional, memoria episódica (Fase 4)
│   │       ├── social/       grafo, camarillas, jerarquía, dinámicas de ego (Fase 4)
│   │       ├── commitments/  promesas rastreables (Fase 4)
│   │       ├── media/        narrativas, periodistas, prensa, árbitros (Fase 5)
│   │       ├── economy/      finanzas, mercado, IA de clubes, directiva, afición (Fase 6)
│   │       ├── manager/      carrera del mánager (Fase 6–7)
│   │       ├── dialogue/     DialogueIntent, plantillas, gramática procedural (Fase 5/8)
│   │       ├── views/        proyecciones para UI con desgloses "¿por qué?"
│   │       ├── commands/     comandos del usuario y validación
│   │       └── engine/       GameHost: tick diario, orden de sistemas, LOD
│   ├── data/                 listas de nombres, ciudades, idiomas, plantillas de texto (ficticio)
│   └── ui-kit/               (Fase 7) componentes accesibles y tokens de diseño
├── apps/
│   └── web/                  React + Vite + PWA + Dexie + Worker
└── tools/
    ├── sim/                  CLI de simulación masiva y tests de balance
    ├── gen/                  CLI de generación de mundo (Fase 1)
    └── assets/               prompts de imagen, caché, retratos SVG de respaldo (Fase 8)
```

### 2.4 RNG

- `xoshiro128**` (estado 128 bits, rápido en JS con enteros de 32 bits) sembrado con `splitmix32`.
- **Streams por subsistema derivados por nombre**: `root.fork("gen/players")`, `root.fork("match/" + matchId)`, `root.fork("dev/" + season + "/" + month)`.
  La derivación hashea `(seedRaíz, ruta)` → añadir tiradas en un subsistema no desplaza las de otro, y un partido concreto se puede repetir aislado.
- Distribuciones en `rng/dist.ts`: uniforme, normal (Box-Muller con caché), truncada, beta, log-normal, poisson, elección ponderada, barajado Fisher-Yates, **normal multivariante (Cholesky)** para rasgos correlacionados.
- El estado de cada stream persistente se guarda en el save para reanudar exactamente.

### 2.5 Persistencia y guardados

- Save = `{ saveVersion, worldHash, world (comprimido), rngStates, eventLog }` en IndexedDB (Dexie).
- Serialización con MessagePack + compresión (fflate) → los rasgos ocultos no son legibles en texto plano (no es seguridad, es evitar la lectura trivial que pide §13).
- Migraciones `v(n) → v(n+1)` encadenadas, cada una con test que carga un save fixture de la versión anterior.
- Autoguardado rotativo (3 ranuras) + guardado manual.

---

## 3. Modelo de datos (tipos principales)

> Borrador para la Fase 1. Se refinará, pero la forma general es vinculante: datos planos, IDs como strings con tipo nominal, nada de referencias de objeto.

```ts
// ── Identificadores nominales ─────────────────────────────────────────────
type Brand<T, B extends string> = T & { readonly __brand: B };
export type PlayerId = Brand<string, "PlayerId">;
export type ClubId = Brand<string, "ClubId">;
export type StaffId = Brand<string, "StaffId">;
export type MatchId = Brand<string, "MatchId">;
export type MemoryId = Brand<string, "MemoryId">;
export type CommitmentId = Brand<string, "CommitmentId">;
export type NarrativeId = Brand<string, "NarrativeId">;
export type JournalistId = Brand<string, "JournalistId">;
export type ActorRef =
  | { kind: "player"; id: PlayerId }
  | { kind: "staff"; id: StaffId }
  | { kind: "manager" }
  | { kind: "club"; id: ClubId }
  | { kind: "journalist"; id: JournalistId }
  | { kind: "agent"; id: string }
  | { kind: "fans"; clubId: ClubId; segment: FanSegment };

export type GameDay = Brand<number, "GameDay">; // días desde el inicio del mundo
export type Unit = number;   // 0..1
export type Signed = number; // -1..1
export type Attr = number;   // 1..20 float

// ── Jugador ───────────────────────────────────────────────────────────────
export interface Player {
  id: PlayerId;
  identity: {
    firstName: string; lastName: string; knownAs?: string;
    birthDay: GameDay; nationality: NationId; secondNationality?: NationId;
    languages: { lang: LanguageId; fluency: Unit }[];
    hometown: CityId;
    appearance: AppearanceCanon;          // descripción canónica (retratos, §10)
    foot: { left: Attr; right: Attr };
    heightCm: number; weightKg: number;
  };
  positions: Partial<Record<Position, Unit>>;  // familiaridad por posición
  attributes: {
    technical: Record<TechnicalAttr, Attr>;
    mental: Record<MentalAttr, Attr>;
    physical: Record<PhysicalAttr, Attr>;
    goalkeeping: Record<GoalkeepingAttr, Attr>;
  };
  hidden: HiddenAttributes;               // nunca se muestran como número
  psych: PsychProfile;                    // cambia lento (meses/años)
  state: EmotionalState;                  // cambia rápido (días)
  development: DevelopmentState;          // techo latente y maduración (§4)
  contract: Contract | null;
  clubId: ClubId | null;
  agentId: string | null;
  condition: { fitness: Unit; sharpness: Unit; injury: Injury | null; injuryHistory: InjuryRecord[] };
  personalLife: PersonalLife;
  careerHistory: CareerSpell[];
  memoryIds: MemoryId[];                  // índice a su memoria episódica
}

export interface HiddenAttributes {
  consistency: Attr; bigMatches: Attr; injuryProneness: Attr; versatility: Attr;
  sportsmanship: Attr; adaptability: Attr; pressure: Attr; professionalism: Attr;
  ambition: Attr; loyalty: Attr; temperament: Attr; controversy: Attr;
}
// Nota: varios ocultos se DERIVAN de PsychProfile en la generación (correlación fuerte)
// y luego divergen poco a poco por experiencia. Ver §3.1.

// ── Perfil psicológico (0..1, generado con correlaciones) ─────────────────
export interface PsychProfile {
  ego: Unit;
  recognitionNeed: Unit;
  insecurity: Unit;
  competitiveness: Unit;
  loyalty: Unit;
  ambition: Unit;
  professionalism: Unit;
  temperament: Unit;        // alto = volátil
  sociability: Unit;
  influence: Unit;
  growthMindset: Unit;
  offPitchLife: Unit;       // riesgo de polémicas/distracciones/redes
  // derivados (no persistidos, calculados en views/psyche):
  // archetype: Archetype — etiqueta legible, nunca determina comportamiento
}

// ── Estado emocional dinámico ─────────────────────────────────────────────
export interface EmotionalState {
  morale: Signed;
  confidence: { attack: Signed; defence: Signed; passing: Signed; general: Signed };
  happiness: Signed;                // felicidad en el club
  mentalFatigue: Unit;
  statusGap: Signed;                // percibido − merecido (negativo = agraviado)
  perceivedStatus: SquadStatus;     // cómo cree que lo tratas
  expectedStatus: SquadStatus;      // cómo cree que debería tratarse
  tensions: Record<string, Unit>;   // acumuladores por dinámica de ego (§5.4)
  lastUpdated: GameDay;
}

// ── Memoria episódica ─────────────────────────────────────────────────────
export interface Memory {
  id: MemoryId;
  owner: ActorRef;                  // quién recuerda
  about: ActorRef[];                // de quién/qué trata
  kind: MemoryKind;                 // "publicPraise" | "publicCriticism" | "benched" | "subbedOff" |
                                    // "promiseKept" | "promiseBroken" | "salaryInsult" | "captaincyRemoved" |
                                    // "goalDedicated" | "trainingFight" | "witnessedBrokenPromise" | ...
  day: GameDay;
  valence: Signed;                  // positiva/negativa para el dueño
  intensity: Unit;                  // intensidad inicial
  publicness: "private" | "squad" | "public";
  halfLifeDays: number;             // calculado al crear con los rasgos del dueño
  sourceEventId: string;            // trazabilidad hacia el WorldEvent
  tags: string[];                   // para que prensa/narrativas lo encuentren
}
// salience(t) = intensity * 0.5^((t - day)/halfLifeDays)
// halfLife = base(kind) * f(ego, recognitionNeed, temperament, loyalty) * publicnessMult
// Ej.: humillación pública + ego 0.9 → semivida de años; elogio privado + ego bajo → semanas.
// Poda: memorias con salience < 0.02 se compactan en un "rastro" agregado por (owner, about, kind).

// ── Relación (arista del grafo social) ────────────────────────────────────
export interface Relationship {
  a: ActorRef; b: ActorRef;         // no dirigida entre jugadores; dirigida jugador→mánager
  affinity: Signed;                 // me cae bien
  respect: Unit;                    // valoro su nivel/profesionalidad
  rivalry: Unit;                    // compito con él (puede ser sana)
  envy: Unit;                       // resentimiento por estatus/salario
  trust: Signed;                    // solo jugador→mánager: ¿cumple su palabra?
  sinceDay: GameDay;
  lastInteractionDay: GameDay;
  keyMemoryIds: MemoryId[];         // las 5 memorias que más pesan en esta relación
}
// valencia mostrada = affinity*0.5 + respect*0.25 − envy*0.35 − max(0, rivalry − respect)*0.2 (clamp −1..1)

// ── Promesa rastreable (nombre `Commitment` porque `Promise` es global en JS) ─
export interface Commitment {
  id: CommitmentId;
  madeBy: { kind: "manager" } | { kind: "club"; id: ClubId };
  madeTo: ActorRef[];               // a quién se le prometió
  witnesses: "private" | "squad" | "public";  // quién se entera si se rompe
  origin: { kind: "press" | "conversation" | "contract" | "transferPitch"; refId: string; quote: string };
  type: CommitmentType;             // "playingTime" | "mentor" | "noSale" | "signPlayer" | "role" |
                                    // "captaincy" | "newContract" | "youthChances" | "trophyTarget" | ...
  params: Record<string, string | number>;    // p. ej. { minStartsPct: 0.5, mentorId, menteeId }
  deadline: GameDay;
  metric: CommitmentMetric;         // cómo se mide (consulta pura sobre el World)
  progress: Unit;                   // recalculado cada tick relevante
  status: "active" | "atRisk" | "kept" | "broken" | "renegotiated" | "void";
  createdDay: GameDay;
  linkedActions: string[];          // acciones habilitadas (p. ej. "assignMentor:pl_1:pl_2")
}

// ── Club ─────────────────────────────────────────────────────────────────
export interface Club {
  id: ClubId;
  name: string; shortName: string; founded: number;
  cityId: CityId; nationId: NationId; leagueId: LeagueId;
  colors: { primary: string; secondary: string; accent?: string };
  crest: CrestSpec;                 // parámetros para escudo SVG/IA
  reputation: { local: Unit; national: Unit; continental: Unit };
  identity: ClubIdentity;           // filosofía: cantera, estilo, "club vendedor", etc.
  culture: { languages: LanguageId[]; climate: Climate; cityAppeal: Unit };
  stadium: Stadium; facilities: { training: Unit; youth: Unit; medical: Unit };
  finances: Finances;
  board: BoardMember[];
  fanBase: Record<FanSegment, { size: number; mood: Signed; values: FanValues }>;
  squad: PlayerId[]; staff: StaffId[];
  youthIntakeDay: GameDay;
  lod: "full" | "medium" | "light";
}

// ── Partido ──────────────────────────────────────────────────────────────
export interface Match {
  id: MatchId;
  competitionId: CompetitionId; round: number; day: GameDay;
  home: ClubId; away: ClubId; venue: StadiumId;
  refereeId: StaffId;
  status: "scheduled" | "played" | "postponed";
  lineups?: { home: Lineup; away: Lineup };
  tactics?: { home: TacticSnapshot; away: TacticSnapshot };
  result?: { home: number; away: number; et?: [number, number]; pens?: [number, number] };
  events?: MatchEvent[];           // goles, tarjetas, cambios, lesiones, VAR, polémicas, gestos
  ratings?: Record<PlayerId, number>;
  controversies?: Controversy[];    // decisiones arbitrales discutibles (con evidencia del motor)
  seedPath: string;                // ruta del stream RNG → partido reproducible
}

// ── Narrativa (tablero vivo para prensa y redes) ──────────────────────────
export interface Narrative {
  id: NarrativeId;
  kind: NarrativeKind;              // "winningStreak" | "crisis" | "rumour" | "feud" | "exPlayerReturn" |
                                    // "record" | "refereeingRow" | "brokenPromise" | "redemption" | ...
  subjects: ActorRef[];
  heat: Unit;                       // relevancia actual (sube con eventos, decae con el tiempo)
  stance: Record<JournalistId, Signed>;  // cómo la cuenta cada medio
  facts: string[];                  // ids de WorldEvent que la sostienen
  openedDay: GameDay; lastFedDay: GameDay;
  questionsAsked: { day: GameDay; templateId: string; journalistId: JournalistId }[]; // anti-repetición
  resolution?: { day: GameDay; outcome: string };
}

// ── Mundo ────────────────────────────────────────────────────────────────
export interface World {
  meta: { saveVersion: number; seed: string; today: GameDay; season: number; createdWith: string };
  nations: Record<NationId, Nation>;
  leagues: Record<LeagueId, League>;
  competitions: Record<CompetitionId, Competition>;
  clubs: Record<ClubId, Club>;
  players: Record<PlayerId, Player>;
  staff: Record<StaffId, Staff>;
  matches: Record<MatchId, Match>;
  calendar: CalendarEntry[];        // ordenado por día
  relationships: RelationshipStore; // índice por par canónico "idA|idB"
  memories: Record<MemoryId, Memory>;
  commitments: Record<CommitmentId, Commitment>;
  narratives: Record<NarrativeId, Narrative>;
  manager: Manager;
  inbox: InboxItem[];
  idCounters: Record<string, number>;
}
```

### 3.1 Generación correlacionada de rasgos

Los 12 rasgos psicológicos se generan con una **normal multivariante** (matriz de correlación en `config/psych.ts`, descompuesta por Cholesky) y se pasan a 0..1 con la CDF normal (cópula gaussiana). Correlaciones de partida (a calibrar):

| | ego | recon. | inseg. | compet. | lealtad | ambición | prof. | temper. | sociab. | influ. | crecim. | extradep. |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ego | 1 | .55 | −.10 | .40 | −.30 | .45 | −.05 | .30 | .00 | .20 | −.15 | .35 |
| profesionalismo | | | −.15 | .20 | .15 | .10 | 1 | −.30 | .00 | .15 | .50 | −.45 |
| sociabilidad | | | −.20 | | .15 | | | −.10 | 1 | .45 | | .25 |

Además se modulan por edad (jóvenes: más inseguridad, menos influencia) y por **arquetipo semilla** opcional (el 15 % de jugadores se genera "con intención" para garantizar Divas, Hijos del club, Veteranos mentores… en cada liga y que el vestuario tenga historias desde el día 1).

El **arquetipo mostrado** se calcula por distancia a prototipos en el espacio de rasgos (el más cercano, con "matices" si hay un segundo cercano). Es descriptivo; ningún sistema lee el arquetipo.

---

## 4. Techo latente y desarrollo

### 4.1 Modelo

Separamos tres cosas que en FM están fusionadas:

1. **Capacidad actual** `CA` — derivada de los atributos (media ponderada por posición natural, escala 1–20). No se guarda: se calcula.
2. **Techo latente real** `L(t)` — proceso estocástico oculto por jugador: `L(t) ~ deriva(entorno) + ruido(edad)`. **No existe un PA fijo**: el futuro de `L` depende de decisiones aún no tomadas y de tiradas aún no realizadas, así que ni leyendo el save se conoce el techo final.
3. **Estimaciones** — cada ojeador/entrenador mantiene su propia creencia `(μ̂, σ̂)` sobre `L`, que actualiza con observaciones ruidosas. Eso es lo que ve el usuario.

```ts
export interface DevelopmentState {
  latentCeiling: number;          // L(t), escala CA (1..20), oculto
  volatility: number;             // σ del proceso, decrece con la edad
  maturation: "early" | "standard" | "late";  // oculto; se intuye por historial
  maturationShift: number;        // años de desplazamiento de la curva (−2..+3)
  physicalPeakAge: number;        // ~N(27, 1.5)
  shape: AttributeShape;          // en qué atributos tiende a crecer (talento natural)
  recentFactors: DevFactor[];     // para el informe "¿por qué creció/estancó?"
  history: { day: GameDay; ca: number; L: number }[];  // muestreo mensual para gráficas (L solo para debug)
}
```

### 4.2 Pseudocódigo (tick mensual, en el stream `dev/<season>/<month>`)

```
para cada jugador p (LOD ligero: igual, pero agregado; es barato):
  edad ← edad(p, hoy)
  env  ← entornoDeDesarrollo(p)            # 0..1 por factor, con desglose
         = { minutos:     minutosCompetitivosPonderados(p, últimos 90 días, nivelLiga vs CA),
             entrenamiento: calidadEntrenadores(club, foco) * instalaciones.training,
             individual:  ajusteEntrenamientoIndividual(p),
             mentor:      efectoMentor(p),          # §4.4, puede ser negativo
             encaje:      encajeGlobal(p),           # §5.5
             estabilidad: 1 − estrésPersonal(p),
             lesión:      penalizaciónLesiónGrave(p) }
  ventana ← (16 ≤ edad ≤ 21) ? config.criticalWindowMult (≈1.8) : 1

  # 1) El techo latente se mueve (sube o baja)
  deriva ← config.ceilingDrift * ventana * (Σ w_i * (env_i − 0.5)) * (0.5 + p.psych.growthMindset)
  ruido  ← normal(0, volatility(edad))       # σ grande a los 16, casi 0 a los 26+
  L ← clamp(L + deriva + ruido + shocks(p), CA, config.maxL)
      # shocks: rotura de ligamento → L −= 0.5..1.5 y −aceleración permanente
      # L nunca baja de la CA actual (un techo por debajo de lo ya alcanzado no tiene sentido)

  # 2) Crecimiento de la capacidad actual
  brecha    ← max(0, L − CA)
  velocidad ← curvaEdad(edad − maturationShift) * (brecha / (brecha + config.gapHalf))
              * (0.3 + 0.7 * env.minutos) * (0.6 + 0.4 * env.entrenamiento)
              * (0.7 + 0.6 * p.psych.professionalism) * encajeMult
  puntos    ← velocidad * config.monthlyGrowthScale * lognormal(0, 0.25)   # meses buenos y malos

  # 3) Reparto de puntos entre atributos
  para cada atributo a:
    peso[a] ← shape[a] * focoEntrenamiento[a] * curvaTipo(tipo(a), edad) * margen(a)
              # curvaTipo: físicos maduran antes (pico 24–28); técnicos estables a media carrera;
              #            mentales crecen hasta 30+.  margen(a) = espacio hasta 20 (rendimientos decrecientes)
  repartir(puntos, peso)  # con un mínimo de dispersión para evitar picos irreales

  # 4) Declive
  si edad > physicalPeakAge: físicos −= declive(edad − peak) * (1.2 − profesionalismo) * propensiónLesión
  si edad > 31: técnicos −= declive suave; mentales casi estables
  si meses sin minutos ≥ 6 y edad ≥ 22: −afilado y −confianza (no atributos salvo prolongado)

  # 5) Registrar factores dominantes → informe del entrenador
  p.development.recentFactors ← top3(contribuciones con signo)
```

Valores iniciales en generación: `L₀ = CA₀ + |normal(μ_gap(edad, reputaciónCantera), σ)|`, con `volatility₀ ≈ 1.5` a los 16 → `0.1` a los 26.

### 4.3 Anti-inflación de talento

- La **oferta de talento** entra por las canteras: cada club genera su promoción anual con una distribución de `L₀` determinada por instalaciones juveniles y reputación, **normalizada a nivel mundial** para que el número esperado de jugadores con `L₀ ≥ 16` por año sea constante (`config.eliteInflowPerYear`).
- Test de balance (Fase 3): en 20 temporadas, el percentil 99, 95 y 50 de CA de todo el mundo deben quedar dentro de ±8 % del año 1, y el nº de jugadores con CA ≥ 16 dentro de ±12 % (decisión del usuario en la revisión: es un recuento de ~50 jugadores y ±8 % quedaba por debajo de su ruido natural).
- La deriva del techo es de media cero en un entorno "promedio" (env = 0.5); solo entornos por encima/debajo de la media lo desplazan.

### 4.3.1 Encaje, prodigios y florecimiento tardío (decisión del usuario en la revisión de la Fase 4)

"Debería ser más realista: depende de cómo entrenan y de si la táctica y el mánager les funcionan; incluso un veterano puede mejorar con la táctica y el mánager adecuados."

- **El encaje entra en el desarrollo.** El encaje del jugador en su club (§5.5) suma al entorno que mueve el techo y multiplica el ritmo de crecimiento, siempre **respecto a la media del mundo** (no infla el talento). En el desarrollo pesan sobre todo la táctica (jugar en su sitio) y el mánager (que confíe en él): `config/development.ts → DEV_FIT_WEIGHTS`. El informe «¿por qué?» lo explica («Encaja en la táctica y con el técnico» / «No encaja…»).
- **Prodigios: el techo es una promesa, no un destino.** Un buen entorno la sostiene, pero no la agranda. Uno malo (pocos minutos reales, mal encaje, poca profesionalidad) la erosiona `PRODIGY_DRIFT_MULT` veces más deprisa que a un canterano normal, hasta los 23 años. Para un prodigio cuentan sus minutos reales: el suelo de minutos de filial no le basta. Antes, 23 de 25 llegaban a la élite; ahora depende de dónde caigan y de cómo se les trate.
- **Florecimiento tardío.** Entre los 22 y los 32 años, un jugador que aún no es de élite, juega casi siempre y encaja claramente mejor que la media (sobre todo por la táctica y la confianza del mánager) puede subir su techo, solo hacia arriba y como mucho `LATE_BLOOM_HEADROOM` sobre su nivel. También crece aunque la edad ya no ayude. Los cracks no florecen más: así la élite no se infla.

### 4.4 Mentoría

`efectoMentor(p) = compatibilidad(m, p) * (rasgosMentor − rasgosAprendiz)` por rasgo transferible (profesionalismo, compostura, determinación/competitividad, temperamento).
`compatibilidad` = idioma común + misma línea de posición + afinidad del grafo − choque de egos (ambos ego > 0.7 → negativa). Los rasgos del aprendiz se desplazan hasta un 10–15 % por temporada; **los malos hábitos también se transfieren**. Una mentoría con compatibilidad negativa genera memoria negativa y tensión.

### 4.5 Ojeadores con incertidumbre

Cada ojeador `s` tiene `judgingPotential`, `judgingAbility`, `bias` (p. ej. sobrevalora físicos o su propia nacionalidad) y `knowledge[nación]`.
Cada observación: `obs = L + bias_s(p) + normal(0, σ_obs)` con `σ_obs` decreciente con su juicio, su conocimiento de la región y los minutos vistos. La creencia se actualiza como un filtro de Kalman 1D (con deriva de proceso, porque `L` se mueve):

```
σ̂² ← σ̂² + volatility²(edad) * Δt          # la incertidumbre crece si no observas
K   ← σ̂² / (σ̂² + σ_obs²)
μ̂  ← μ̂ + K (obs − μ̂);   σ̂² ← (1 − K) σ̂²
```

Informe: estrellas = mapear `μ̂ ± 1.28σ̂` (80 %) a 0.5–5 ★; confianza = baja/media/alta según `σ̂`. Dos ojeadores con sesgos distintos discrepan de forma natural y explicable ("Ruiz lo ve más alto: valora mucho su físico").

---

## 5. Grafo social y dinámicas de ego

### 5.1 Grafo

- Nodos: jugadores del club + mánager (+ staff clave más adelante).
- Aristas jugador–jugador: `Relationship` (§3). Arista jugador→mánager: incluye `trust`, que es la "reputación de palabra".
- **Inicialización** al formar plantilla o al llegar un jugador: baseline por idioma común (+0.15), misma nacionalidad (+0.10), edad cercana (+0.05), compañeros previos (memoria compartida), rivalidad base por posición compartida (`competitiveness` de ambos).

### 5.2 Actualización semanal (LOD completo; diaria solo para eventos)

```
para cada par (i, j) en la plantilla:
  # deriva estructural
  Δaffinity  = k1*idiomaComún + k2*sociabilidad_i*sociabilidad_j + k3*tiempoJuntos
               + k4*interaccionesEnCampo(asistencias mutuas, paredes)  − k5*incidentes
  Δrivalry   = k6*solapamientoRol(i,j)*competitiveness_i*competitiveness_j
  Δenvy_i→j  = k7*ego_i*max(0, salario_j/salario_i − 1)*max(0, rendimiento_i − rendimiento_j)
               + k8*ego_i*max(0, estatus_j − estatus_i)
  Δrespect   = k9*(rendimiento_j − media) + k10*professionalism_j
  # decaimiento hacia la línea base
  rel ← rel + Δ − λ*(rel − baseline)
# los eventos (pelea en entrenamiento, gol dedicado, filtración) aplican impulsos inmediatos + crean Memory
```

- **Camarillas**: algoritmo de Louvain sobre aristas con valencia > 0.15 (pesos = valencia), con orden de nodos fijo y desempates por id → determinista. Se nombran por su rasgo dominante ("el grupo lusófono", "los veteranos", "los canteranos") a partir de atributos compartidos.
- **Jerarquía**: `influenciaReal = 0.35*psych.influence + 0.25*PageRank(aristas de respeto) + 0.15*antigüedad + 0.15*estatus en plantilla + 0.10*reputación`.
  Niveles por umbrales y percentiles: líderes (≤3), influyentes, núcleo, periferia, marginados (valencia media < −0.2 o sin aristas positivas).
- **Contagio emocional**: cada semana `moral_i += α * Σ_j influencia_j * afinidad_ij * (moral_j − moral_i)`, normalizado. Un líder descontento arrastra a su camarilla; uno feliz amortigua.

### 5.3 Motor genérico de dinámicas de ego

Cada dinámica es un módulo con la misma forma, para que añadir las otras 8+ de la §5.2 del documento de visión sea rutinario:

```ts
interface EgoDynamic {
  id: string;
  detect(world: World, clubId: ClubId): Trigger[];            // ¿quién está afectado y cuánto? (puro)
  accumulate(trigger: Trigger, actor: Player): number;          // Δ tensión diaria (por rasgos y contexto)
  ladder: EscalationStep[];                                     // umbrales de tensión → acción
  chooseChannel(actor: Player, rel: Relationship, rng: Rng): Channel;  // privado/agente/prensa/redes/campo
  resolutions: Resolution[];                                    // qué la desactiva (y qué deja en memoria)
}
```

**Escalera común** (los umbrales por dinámica viven en config):

| Tensión | Acción posible | Canal elegido por rasgos |
|---|---|---|
| 0.25 | Señales sutiles (lenguaje corporal, entrenamientos algo peores) — la UI lo muestra como "parece molesto" | — |
| 0.45 | Pide hablar contigo / lo comenta con su camarilla | sociabilidad alta → camarilla; ego alto → contigo |
| 0.65 | Su agente llama / declaración ambigua / indirecta en redes | `offPitchLife`, `controversy`, agente |
| 0.80 | Queja pública, filtración, rendimiento cae (−consistencia efectiva) | `temperament`, relación con mánager |
| 0.95 | Petición de traspaso / huelga de brazos caídos | `loyalty` baja, `ambition` alta |

Cada paso crea `Memory` (para el jugador, testigos y, si es público, narrativa de prensa) y un `InboxItem` accionable. Cada resolución la registra también.

### 5.4 Las tres primeras dinámicas (Fase 4)

**1) Celos salariales** — es también el escenario de aceptación de la Fase 4.
- *Detecta*: jugador `i` con `ego > 0.55` y compañero `j` que gana ≥ 15 % más, con `rendimiento_i ≥ rendimiento_j` (media 10 partidos) o `estatus_i ≥ estatus_j`. Se activa sobre todo al llegar un fichaje o al renovar a otro.
- *Acumula*: `Δ = ego * (ratioSalarial − 1) * (0.5 + recognitionNeed) * (1 − 0.5*lealtad)` por día, mayor si `i` es líder (siente que "le toca").
- *Resoluciones*: renovación con subida (exige ≥ 90 % del salario de `j`), conversación de "rol y planes" exitosa (baja tensión, crea `Commitment` de renovación con plazo), venta de `j`, el tiempo (decaimiento lento si `i` rinde peor que `j`).
- *Efecto colateral*: `envy_i→j` sube → afinidad entre ambos cae → posible tensión en camarillas.

**2) Estatus prometido vs. real**
- *Detecta*: `expectedStatus` (fijado al fichar/renovar o por promesa) > `perceivedStatus` (calculado por titularidades, minutos, capitanía, lanzamientos asignados en los últimos N partidos).
- *Acumula*: proporcional a la brecha, `ego`, `insecurity` (inseguridad la hace más rápida pero también más fácil de calmar), y **se multiplica si hay un `Commitment` activo de minutos** que va "en riesgo".
- *Integración con promesas*: si el `Commitment` vence incumplido → evento `promiseBroken` → memoria fuerte para el afectado y `witnessedBrokenPromise` para los testigos (según `witnesses`) → baja `trust` del vestuario hacia el mánager.
- *Resoluciones*: darle minutos, pactar un nuevo rol (renegociar el `Commitment` cuesta algo de `trust` pero menos que romperlo), cesión, venta.

**3) Dos gallos en el mismo corral**
- *Detecta*: par `(i, j)` con ambos `ego > 0.65` y solapamiento de **rol simbólico**: misma posición/rol ofensivo, lanzador de faltas/penaltis, referente (máximo goleador), brazalete.
- *Acumula* (tensión del **par**, no del individuo): `ego_i*ego_j * solapamiento * (1 − afinidad_ij)`, aumentada por eventos: uno quita un balón parado al otro, la prensa compara a ambos (narrativa `feud`), uno se queja de la asistencia que no recibió.
- *Resoluciones*: **roles pactados** (asignar explícitamente penaltis a uno y faltas al otro → crea `Commitment` doble), separar en campo con táctica, dar la capitanía a uno (riesgo: el otro), vender a uno. Si estalla: discusión en entrenamiento/partido (evento visible), división de la plantilla según camarillas (cada miembro elige bando por afinidad).

Escenarios guionizados de test (Fase 4): para cada dinámica, ≥ 3 escenarios con semillas fijas y rangos esperados (p. ej. "fichar a estrella con salario 1.5× el del líder ego 0.85 → en ≤ 30 días: tensión ≥ 0.45 en ≥ 80 % de 200 semillas; con lealtad 0.9 del líder: ≤ 40 %").

### 5.5 Encaje (resumen; se implementa en Fase 4)

`encaje = 0.35 táctico + 0.25 cultural + 0.25 social + 0.15 con el mánager`, cada uno con desglose explicable. Modifica rendimiento (±5 % efectivo en partido), velocidad de desarrollo y felicidad.

---

## 6. Otros sistemas (resumen para planificar; diseño detallado al llegar a su fase)

- **Motor de partido (Fase 2)**: simulación por eventos sobre una rejilla de zonas (6×5) con cadenas de posesión; cada acción (pase, conducción, regate, centro, tiro, presión, entrada) se resuelve con atributos de los implicados, táctica, fatiga, moral/confianza y encaje. Sustituciones, tarjetas, lesiones, VAR y **controversias registradas con evidencia** (para quejas arbitrales). Un modelo rápido estadístico calibrado contra el completo para partidos LOD ligero.
- **Medios (Fase 5)**: preguntas generadas desde `Narrative`s activas ordenadas por `heat`; plantillas con precondiciones; registro `questionsAsked` impide repetir plantilla+sujeto en la temporada salvo que la narrativa reciba hechos nuevos. Respuestas = intención + tono → evaluadas contra perfiles de los aludidos, declaraciones previas (contradicción → narrativa `hypocrisy`) y generan `Commitment`s cuando procede.
- **Mundo (Fase 6)**: economía, mercado con IA de clubes por necesidades (huecos de plantilla, presupuesto, filosofía), directiva, afición segmentada, redes.
- **Diálogo**: `DialogueIntent` (estructura con hablante, intención, tono, hechos referenciados) → `TemplateProvider` (gramática procedural con variación y memoria anti-repetición) o `LlmProvider` (reescritura; si falla o tarda > N ms, cae a plantilla).

---

## 7. Roadmap y criterios de aceptación

| Fase | Contenido | Criterios de aceptación (verificables) |
|---|---|---|
| **1. Núcleo** | Monorepo, RNG, tipos, tiempo/calendario, datos de ~100 naciones, i18n, generación de mundo, motor de formatos de competición (ligas, copas, continentales, selecciones), serialización, CLI `gen` | Mismo seed → mismo hash; seeds distintos → mundos distintos; calendario de 4 temporadas sin choques; generación < 5 s; distribuciones en rango (§10) |
| **2. Motor de partido** | Motor por eventos, tácticas básicas, cambios, tarjetas, lesiones, modelo rápido, CLI `sim` | 20 temporadas: goles/partido 2,5–2,9; local 42–47 %; empates 24–28 %; rojas 0,1–0,2; goleadores con cola larga; partido reproducible por `seedPath`; motor rápido dentro de ±3 % del completo en esas métricas |
| **3. Desarrollo** | Techo latente, crecimiento, entrenamiento, mentoría (atributos), ojeadores | 20 temporadas sin inflación (±8 % en P50/P95/P99; ±12 % en nº de élite); dos ojeadores discrepan en ≥ 30 % de jóvenes; informe "por qué" presente en todo cambio de CA ≥ 0.3 |
| **4. Vestuario y ego** | Grafo, camarillas, jerarquía, estado emocional, memoria episódica, 3 dinámicas, `Commitment`s, encaje, conversaciones. Preparación multijugador (§11.3): autor en cada `Command`, varios mánagers humanos, sal de turno en la semilla | Escenarios guionizados dentro de rango en ≥ 200 semillas; cada promesa de prensa/conversación crea `Commitment` con acción enlazada; avance de día < 200 ms (perfil móvil simulado con CPU ×4 throttling) |
| **5. Medios, redes y disciplina** | Narrativas, periodistas, prensa contextual, redes sociales ficticias, decisiones arbitrales dudosas con evidencia, colectivo arbitral, comité de disciplina con expedientes, alegaciones y recursos, delegación con directrices (§11.4) | 0 preguntas repetidas en una temporada sin hecho nuevo (test automático en 20 temporadas); el asistente nunca viola una directriz; toda sanción tiene expediente con hechos enlazados; ninguna publicación expone números ocultos |
| **6A. Mundo: economía, mercado y carrera** | Modelo financiero (caja, deuda, intereses, amortización, liquidez y riesgo), mercado con representantes, competencia por jugadores y adaptación, contratos con todas las cláusulas, directivas con identidad, reputaciones separadas, carrera del técnico (contrato, despido, paro, candidaturas, renuncias y ofertas), centro de decisiones y delegación básicos (§11.8) | Sin traspasos absurdos (precio vs. valor, encaje con necesidad, presupuesto) en 20–30 temporadas; fair play respetado por la IA; ningún club de la IA insolvente sin pasar antes por ventas forzadas y ajuste; indicadores económicos, de mercado y sociales estables (§11.8) |
| **6B. Negocio e infraestructura** | Negocio del club (§11.7) e instalaciones como infraestructura con capacidad, calidad, mantenimiento, personal, utilización y dependencias; propietarios e inversores | Cada instalación tiene efectos, costes y dependencias propios; ninguna inversión con retorno garantizado; 20 temporadas sin que la infraestructura rompa el balance |
| **7. UI completa** | Todas las pantallas, mapa del vestuario, paneles, centro de decisiones completo, accesibilidad | Tests visuales Playwright sin solapamientos en 360/768/1440 px; axe sin violaciones AA; navegación completa por teclado |
| **8. Pulido y balance** (adelantado) | Balance final del núcleo, tutoriales, logros, editor de BD, reproducción de escenarios | 3 temporadas jugadas sin bugs bloqueantes; simulación coherente en 30 temporadas |
| **9. Director deportivo y presidente** | Modos jugables de los otros cargos (§11.2), matriz de autoridad completa | Cada cargo tiene su propio ciclo de decisiones y sus formas de acceso y salida |
| **10. Multijugador asíncrono** | Servidor autoritativo, salas de 2–10 humanos, órdenes por partido, avance por días (§11.3) | Un partido simulado nunca cambia; resultados reproducibles desde el registro; nadie bloquea a otro |
| **11. Imágenes e IA** | Prompts de imagen, caché, retratos SVG, `LlmProvider` | Todo jugador tiene cara; juego 100 % offline sin proveedor |

> Propuesta: adelantar a la Fase 2 una **UI mínima de depuración** (lista de jugadores, tabla, resultados) para poder ver el mundo desde el principio. No sustituye a la Fase 7.

---

## 8. Alcance del mundo v1

### 8.1 Naciones, ligas y clubes
- **Países e idiomas reales**; **clubes, jugadores, entrenadores, árbitros y periodistas ficticios**.
- **Ligas jugables (5 naciones × 2 divisiones = 198 clubes)**, con tamaños reales:

| Nación | 1.ª división | 2.ª división | Copa nacional |
|---|---|---|---|
| Inglaterra | 20 | 24 | sí |
| España | 20 | 22 | sí |
| Italia | 20 | 20 | sí |
| Alemania | 18 | 18 | sí |
| Francia | 18 | 18 | sí |

- **Resto del mundo (~100 naciones) como "reserva en sombra"**: cada nación no jugable tiene unos pocos clubes "en sombra" (con reputación, finanzas y plantilla, pero sin calendario propio; LOD ligero). Sirven para tres cosas: convocatorias de las selecciones, mercado de fichajes y clubes de otras ligas en las competiciones continentales. Una nación en sombra puede pasar a jugable en futuras versiones sin cambiar el modelo.
- **Nombres de club genéricos al estilo de FM sin licencias**: ciudades reales + patrones culturales ("Atlético {ciudad}", "{ciudad} United", "Sportverein {ciudad} 1904", "AS {ciudad}") + **lista de bloqueo** de nombres reales de clubes, que se comprueba en los tests. Escudos y uniformes procedurales.
- **Nombres de competiciones genéricos** ("Primera División de Inglaterra", "Copa de Campeones de Europa", "Campeonato Mundial de Selecciones"), traducibles y editables. Nada de marcas registradas.
- Mundo esperado: ≈ 200 clubes jugables + ≈ 300 en sombra, ≈ 12.000 jugadores. El LOD (§2.2) hace viable este tamaño.

### 8.2 Competiciones
| Tipo | Competiciones (nombres ficticios) | Formato |
|---|---|---|
| Ligas | 10 ligas, con ascensos y descensos entre las dos divisiones (incluidos *playoffs* donde existan en la realidad) | Liga a doble vuelta (Berger) |
| Copas nacionales | 5 | Eliminatorias, a partido único o con ida y vuelta según la ronda |
| Continentales de clubes (Europa) | 1.ª, 2.ª y 3.ª competición europea | Fase de liga de 36 equipos con sorteo por bombos (8 partidos), *playoff* y eliminatorias |
| Mundial de selecciones | Cada 4 años, 48 selecciones | 12 grupos de 4 + dieciseisavos |
| Torneos continentales de selecciones | Europa (24), América del Sur (16), África (24), Asia (24), Norte/Centroamérica (16) | Grupos + eliminatorias |
| Ligas de Naciones | Europa (Ligas A–D, con ascensos y descensos y *final four*) y Norte/Centroamérica | Grupos a doble vuelta + finales |
| Clasificatorias | Mundial y torneos continentales, por confederación | Grupos a doble vuelta (+ repesca) |
| Amistosos | En las ventanas internacionales que queden libres | — |

- El **ciclo internacional de 4 años** vive en configuración: qué competición ocupa cada ventana FIFA (septiembre, octubre, noviembre, marzo, junio) y cada verano.
- Las clasificaciones se resuelven con resultados reales. Si aún no hay resultados (la temporada 1 de la Fase 1), se usa un **ranking de selecciones tipo Elo**, inicializado desde la fuerza de cada nación.
- Las competiciones continentales de clubes de otras confederaciones quedan fuera de la v1. Se pueden añadir con el mismo motor de formatos.

### 8.3 Motor de partido y visor 2D (decisión para la Fase 2)
Simulación **por zonas** (rejilla 6×5, cadenas de posesión). El motor emite además **fotogramas clave posicionales**: posición de cada jugador derivada de la forma táctica, la zona del balón y el rol en la acción. El **visor 2D** de la UI los interpola. Así el visor no decide nada: dibuja lo que el motor ya resolvió, y el mismo `seedPath` reproduce el mismo partido animado.

### 8.4 Idiomas
- Código en inglés; comentarios y documentación en español.
- **UI en español (por defecto), inglés, francés, alemán y chino simplificado** desde el principio. Paquete `packages/i18n` con catálogos ICU MessageFormat y prueba de que no falta ninguna clave en ningún idioma.
- Nombres de países localizados con `Intl.DisplayNames`, más excepciones propias (Inglaterra, Escocia, Gales e Irlanda del Norte no son países ISO).
- El núcleo nunca guarda texto traducido: guarda claves y códigos.
- Los nombres de personas no se traducen. En chino se muestran en su forma original, con transliteración opcional en una fase posterior.

### 8.5 Plataformas
PWA (navegador y móvil) y **aplicación de escritorio con Tauri** (Fase 7). El núcleo no cambia: Tauri solo empaqueta la misma web y puede guardar en disco además de en IndexedDB.

---

## 9. Decisiones tomadas

| # | Tema | Decisión |
|---|---|---|
| 1 | Naciones y datos reales | Mundo ficticio **por defecto** (listas de bloqueo). **Paquete opcional `real`**: clubes reales (2025/26) con su fuerza, ~1.800 jugadores reales (primera división de las 5 ligas + internacionales de otras ligas) y selecciones reales; importable/exportable en CSV. Para publicar el juego con jugadores reales haría falta licencia (FIFPro); para uso personal no |
| 2 | Tamaño | 5 grandes ligas + sus segundas, Mundial, Ligas de Naciones, torneos continentales y clasificatorias (§8) |
| 3 | UI | React + Vite |
| 4 | Partido | Simulación por zonas + visor 2D con jugadores, alimentado por fotogramas del motor (§8.3) |
| 5 | Idiomas | Código en inglés, documentación en español; UI en es/en/fr/de/zh |
| 6 | Plataformas | PWA + escritorio (Tauri) |
| 7 | Nombre | **Tactical Football** |
| 8 | Ocultos en el guardado | MessagePack + compresión + **suma de integridad**. No se cifra: la clave viviría en el cliente y sería teatro. La protección real del misterio es de diseño: el techo latente es un proceso estocástico (§4), así que leer el guardado no revela el futuro. Un guardado editado se marca como "modificado" (sin logros) en lugar de rechazarse |
| 9 | Entrega | **Un PR por fase**, revisado antes de empezar la siguiente |

---

## 10. Plan detallado de la Fase 1

### Tareas
1. **Andamiaje**
   - npm workspaces, `tsconfig.base.json` estricto, ESLint (con una regla que prohíbe `Math.random` y `Date` en `packages/core`), Prettier, Vitest con cobertura y scripts raíz (`test`, `typecheck`, `lint`, `gen`).
   - CI en GitHub Actions: typecheck, lint, tests y test de determinismo.
2. **RNG** (`core/rng`)
   - `splitmix32`, `xoshiro128**` y `fork(path)` derivado por hash de la ruta; serialización y restauración del estado.
   - Distribuciones (§2.4), incluida la normal multivariante por Cholesky.
   - Tests: independencia de *streams*, reproducibilidad y propiedades estadísticas básicas.
3. **Tipos del dominio** (`core/types`) según §3. Los campos de fases futuras quedan como opcionales o *stubs* mínimos.
4. **Tiempo** (`core/time`)
   - `GameDay` ↔ fecha civil con aritmética entera (sin `Date`), días de la semana, temporadas que empiezan el 1 de julio.
   - Ventanas FIFA, ventanas de fichajes, parón invernal (Alemania) y verano internacional.
5. **Datos** (`packages/data`)
   - ~100 naciones: código, confederación, idiomas, cultura de nombres, fuerza futbolística, tamaño de la cantera y clima.
   - Nombres y apellidos por cultura, ciudades reales de las 5 naciones jugables y patrones de nombre de club por cultura.
   - Lista de bloqueo de nombres reales de clubes.
6. **i18n** (`packages/i18n`): catálogos es/en/fr/de/zh para posiciones, atributos, arquetipos, competiciones y naciones con excepciones.
7. **Generación del mundo** (`core/gen`)
   - Naciones → ligas → clubes jugables y en sombra (reputación de cola larga, colores, identidad, finanzas, instalaciones, estadio) → plantillas (25–30 por club, según necesidades posicionales) → staff (entrenadores, ojeadores, árbitros).
   - Cada jugador: posición → plantilla de atributos por rol con ruido y `shape`; edad según la división; `PsychProfile` correlacionado (§3.1); ocultos derivados; `DevelopmentState` inicial; idiomas; contrato; apariencia canónica.
   - Arquetipos semilla garantizados.
   - Selecciones nacionales: convocatoria inicial de los mejores elegibles y ranking Elo inicial.
8. **Competiciones** (`core/competition`)
   - Motor de formatos genérico: liga (Berger), grupos, eliminatorias (partido único o ida y vuelta), fase de liga con sorteo por bombos y restricciones, y Liga de Naciones (divisiones con ascenso y descenso).
   - Tablas con desempates; reglas de ascenso y descenso y de clasificación; rondas cuyos emparejamientos dependen de resultados ("pendiente de sorteo").
   - Planificador que coloca cada jornada en el calendario sin choques: ningún equipo juega dos veces con menos de 2 días de descanso y las ligas respetan las ventanas FIFA.
9. **Mundo y serialización** (`core/world`): IDs deterministas, `World`, `WorldEvent` base con reductor, serialización estable y **hash** del mundo.
10. **Motor de ticks mínimo** (`core/engine`)
    - Avance de días: procesa el calendario. En la Fase 1 los partidos quedan "pendientes de motor".
    - Cumpleaños y fin de temporada: ascensos, renovación de temporada y nuevo calendario, con un ciclo internacional que avanza.
    - Permite avanzar 4+ temporadas vacías.
11. **Vistas mínimas** (`core/views`): arquetipo legible, edad, CA derivada y resumen de club.
12. **CLI** (`tools/gen`): `npm run gen -- --seed=123 [--out=world.json] [--stats] [--seasons=4]`.
13. **Tests de aceptación**
    - Determinismo: mismo seed → mismo hash, con *snapshot* del hash de `seed=123`.
    - Sensibilidad: 6 seeds → 6 hashes distintos (cada mundo tarda ~1,6 s).
    - Distribuciones: edades, arquetipos y correlaciones de rasgos (±0,05 de la matriz objetivo).
    - Calendario: doble vuelta completa, sin choques y con descanso mínimo; las ventanas FIFA quedan libres de partidos de liga.
    - Ningún club con nombre de la lista de bloqueo; i18n sin claves faltantes.
    - Rendimiento: generar el mundo de referencia en < 5 s en escritorio (medido: ~1,6 s).
    - Determinismo en navegador: se comprueba en la Fase 2, al existir `apps/web`.
14. **Cierre**: `docs/CHANGELOG.md` e informe de estadísticas en `docs/balance/fase1.md`.


---

## 10b. Fase 2 — motor de partido (implementado)

### Motor por zonas (`core/match/engine.ts`)
- **Entrada**: `MatchInput` es una instantánea completa: once, banquillo, habilidades combinadas (1–20), forma física, ocultos relevantes, táctica, rigor del árbitro e importancia. Con la misma entrada y el mismo `seedPath` (`match/<id>`), el partido es idéntico.
- **Cadenas de posesión**: el poseedor elige entre pase de seguridad, pase hacia delante, balón largo, pase al hueco, regate, centro o tiro. Pesa la zona (campo continuo 0..1, rejilla 6×5 a efectos de diales), su puesto, sus atributos, la táctica y sus instrucciones.
- **Duelos logísticos** contra el defensor más cercano según la forma táctica del rival. Modificadores: calidad × forma del día × condición × encaje en el puesto × moral, campo, inferioridad numérica, presión alta, último tercio y mentalidad.
- **Tiros con xG** por tipo de ocasión (área, área cercana, banda, lejano, cabezazo, mano a mano, penalti, falta directa, cabezazo de córner, rechace) y calidad de rematador y portero. Pueden ir bloqueados, parados (córner o rechace), fuera o al palo.
- **Faltas y tarjetas**: el árbitro tiene rigor propio. Hay faltas tácticas para cortar contras, el amonestado se cuida y hay amarillas por protestas según el temperamento.
- **Lesiones** por minuto (propensión × cansancio) y por faltas.
- **Cansancio** minuto a minuto. Cambios de la IA en 3 ventanas (cansados, amonestados en riesgo, atacante si pierde, defensa si gana por la mínima al final).
- **Gestión del marcador**: quien gana se repliega y quien pierde arriesga, más cuanto más tarde.
- **Prórroga y penaltis** en partidos decisivos, teniendo en cuenta la ida.
- **Fotogramas para el visor 2D**: posición de los 22 puestos y del balón en cada acción, derivada de la forma táctica. Se calculan sin tocar el RNG, así que pedirlos no cambia el partido.
- **LOD**: modo `auto` usa el motor completo salvo entre dos clubes en sombra, que usan el modelo rápido (`quick.ts`) calibrado contra el completo.
- **Rendimiento**: ~2,5 ms por partido (~25 s por temporada mundial completa en escritorio, < 100 ms por día de juego).

### Tácticas (`types/tactics.ts`, `match/tactics.ts`)
- **Sistema y estilo**:
  - Formaciones: 4-4-2, 4-3-3, 4-2-3-1, 3-5-2, 5-3-2 y 4-1-4-1.
  - Mentalidad, presión, ritmo, amplitud y juego directo.
  - La IA tiene un estilo estable por club (hash del id) y ajusta la mentalidad según el rival y el campo.
- **Balón parado**:

| Situación | Opciones | Efecto en el motor |
|---|---|---|
| Córner | primer palo, segundo palo, en corto, al borde del área | Probabilidad y calidad del remate; en corto se conserva el balón; al borde busca al mejor tirador lejano |
| Suben al córner | pocos, los centrales, todos | Más remate a cambio de más contras rivales tras el despeje |
| Falta en zona de disparo | tirar, centrar, en corto | Probabilidad de tiro directo, centro o conservar |
| Saque de banda | corto o largo | El largo en campo rival es un centro al área del lanzador |
| Saque inicial (inicio y descanso) | elaborar o balón largo | Primera acción de la jugada |
| Lanzadores | penaltis (orden), faltas, córners y saques largos | Si el designado no está en el campo, tira el mejor disponible |

- **Instrucciones individuales**: tirar más/menos, regatear más/menos, centrar más, pase corto/largo, incorporarse, quedarse atrás, presionar más/menos, entrar fuerte, no ir al suelo. Cada una modifica pesos de acción, posición, cansancio o faltas.
- **Aceptación (ego y carácter)**:
  - Antes de cada partido, cada jugador decide si cumple cada instrucción.
  - La probabilidad sube con su profesionalidad y con la autoridad del técnico sobre él (reputación relativa y mano con la gente). Baja con su ego y con el choque entre la orden y su forma de ser: un goleador con ego no quiere tirar menos; un jugador temperamental no sabe no ir al suelo.
  - Ignorar una instrucción deja un `WorldEvent` `player.ignoredInstruction`. En la Fase 4 alimentará la relación técnico–jugador y las dinámicas de ego.
  - La UI solo muestra si la cumplió, nunca la probabilidad (regla 6).
- **Plan del usuario**: `World.tactics[teamId]` (`TacticsPlan`) se fija con el comando `setTactics` validado; lo que no fija lo decide la IA. Admite once propio por puestos.

### Partido en directo (`startMatch`, `simulateWithInterventions`, `liveIntervene`)
- **Unidades de simulación**: el motor avanza por unidades (un saque inicial, una acción, un final de parte, la tanda de penaltis). Entre dos unidades se puede pausar.
- **Intervenciones** (`Intervention`): cada una tiene la unidad (`step`), el equipo y el cambio.
  - Cambio de jugador: en el descanso no gasta ventana; varios cambios en la misma pausa cuentan como una sola ventana.
  - Sistema: los jugadores en el campo se recolocan en los puestos nuevos.
  - Mentalidad, presión, ritmo, amplitud, juego directo y balón parado.
  - Instrucciones individuales: cada orden nueva se decide en ese momento según la disposición del jugador y queda registrada con su minuto.
- **Determinismo**:
  - Con la misma entrada, semilla e intervenciones, el partido es idéntico. Lo jugado antes de una intervención no cambia, porque el azar se consume en el mismo orden.
  - Por eso el directo se resuelve volviendo a simular el partido desde el principio con las intervenciones acumuladas (~3 ms).
  - Nunca se puede intervenir antes de la última intervención (`error.pastStep`).
- **IA**:
  - Cuando el humano toma el mando táctico, su equipo deja de tener gestión automática del marcador; el asistente sigue haciendo los cambios por cansancio o lesión.
  - La IA rival responde a cambios claros de mentalidad: se protege si el otro se lanza y da un paso adelante si el otro se encierra.
- **Mundo**: `advanceDay(game, { live: matchId })` reserva el partido. `finishLive` lo cierra, guarda las intervenciones en `Match.interventions` para repetirlo o auditarlo, y hace avanzar la competición. Si se avanza otro día con un directo abierto, se cierra solo con lo que tenga.
- **UI**: «Ver en directo» abre el partido sin poder adelantar. Pausa manual y automática en el descanso y antes de la prórroga. Panel de cambios, sistema y estilo, e instrucciones. Al final, «Terminar partido».

### Consecuencias en el mundo (`match/apply.ts`)
- Resultado con goleadores, asistentes, tarjetas, estadísticas y mejor jugador.
- Estadísticas por competición (`World.stats`): al cerrar temporada pasan a la trayectoria del jugador (`Player.career`) y al máximo goleador del historial.
- Forma física con recuperación perezosa por días (`fitness` + `fitnessDay`).
- Lesiones con fecha de alta.
- Sanciones por competición: roja directa 2 partidos, doble amarilla 1, cada 5 amarillas 1.
- Internacionalidades y goles con la selección.
- Eventos `match.redCard`, `player.injured` (≥ 21 días) y `player.ignoredInstruction`.

### Estado v2
`SAVE_VERSION = 2`, con migración v1→v2 (`world/migrations.ts`) y su test.

### UI de depuración (`apps/web`)
- React + Vite. El juego vive en un Web Worker y la UI solo envía `Command`s y pide vistas (`core/views/game.ts`).
- Pestañas: clasificación, resultados, plantilla, goleadores, táctica y partido en directo con visor 2D (canvas que interpola los fotogramas), registro de eventos, estadísticas e instrucciones cumplidas o ignoradas.
- El paquete de datos reales se carga solo si se marca (import dinámico).

## 10c. Fase 3 — desarrollo (implementado)

### Desarrollo mensual (`core/development/tick.ts`)
- **Tick mensual** el día 1 de cada mes, con un stream por jugador (`dev/<año>/<mes>/<id>`).
- **Techo latente**:
  - Deriva según el entorno: minutos, calidad de entrenamiento (instalaciones y técnicos), plan cumplido y mentor. Se mide **respecto a la media mundial del mes** y pesa casi solo en la etapa formativa (16–21 años).
  - Ruido según la volatilidad de la edad.
  - Sin suelo en la CA: un techo por debajo de la CA es un jugador que ya tocó su máximo. Con suelo, el ruido tendría efecto trinquete.
- **Crecimiento** de la CA hacia el techo: curva de edad desplazada por la maduración, margen techo − CA, minutos (los jóvenes tienen un mínimo «de filial»), entrenamiento, profesionalidad, intensidad del plan y suerte del mes.
- **Reparto por atributos**: talento natural (`shape`), foco del plan, edad (lo físico madura antes, lo mental después) y margen hasta 20. Siempre se reparte de forma que la CA crezca exactamente lo calculado.
- **Declive**: el físico cae pasado su pico (lo frenan la profesionalidad y el plan); la técnica cae desde los 31; la experiencia suma en los mentales entre 22 y 32 años.
- **Lesión larga** (60 días o más): secuelas en el techo y en la explosividad, atenuadas por la calidad médica.
- **Informe «¿por qué?»**: los cuatro factores con más peso cada mes (edad, minutos, entrenamiento, actitud, partes del plan, mentor, declive, lesión). La UI solo muestra su sentido.

### Plan individual con staff (`development/plan.ts`)
- **Contenido del plan** (`World.plans`):
  - foco de entrenamiento (10 opciones) e intensidad (suave, normal, alta);
  - dieta del nutricionista (estándar, masa muscular, perder peso, recuperación);
  - rutina del preparador físico (fuerza, velocidad, resistencia, movilidad);
  - sueño (libre o rutina supervisada);
  - mentor.
- **Adherencia mensual** por parte (la cumple, a medias o no):
  - suman su profesionalidad, su mentalidad de crecimiento, la autoridad del técnico y la calidad del staff;
  - resta su vida fuera del campo, sobre todo en sueño y dieta;
  - resta el ego cuando el plan es exigente.
  - Ignorar el plan deja el evento `player.planIgnored`.
- **Efectos del plan**, según lo cumplido y la calidad del staff: crecimiento, foco, atributos concretos, peso, recuperación entre partidos, riesgo de lesión (la intensidad alta con rutina extra sobrecarga) y freno del declive.
- **Mentoría**: el aprendiz acerca su profesionalidad, temperamento, competitividad y mentalidad de crecimiento a las del mentor, también los malos hábitos. Si ambos tienen mucho ego, chocan (`player.mentorClash`).
- **Staff nuevo** por club jugable: nutricionista y preparador físico.

### Ojeadores (`development/scouting.ts`)
- **Creencia por ojeador y jugador**: filtro de Kalman 1D sobre el techo, con deriva de proceso y un sesgo propio (físico o técnico, y su nacionalidad).
- **Observaciones**: cada mes ven su plantilla de cerca y unos cuantos jugadores de su liga.
- **Informe**: estrellas del nivel actual, horquilla de potencial al 80 % y confianza. Dos ojeadores discrepan de forma explicable.

### Relevo generacional (`development/season.ts`)
- **Retiradas**: al cierre de temporada, por edad (pesan no tener club o haberse quedado atrás).
- **Cantera**: los canteranos (18–20 años) cubren los huecos por puesto, más uno extra por club jugable.
- **Plantilla larga**: los más flojos ya formados quedan libres.
- **Anti-inflación (§4.3)**, ajustada en la Fase 4 para cumplir ±12 % en el nº de élite:
  - cupo mundial de canteranos con techo de élite por promoción;
  - **«generación que viene»** (jóvenes por debajo de la élite con techo de élite). Se dimensiona para que dentro de unos años haya `ELITE_TARGET_SHARE` de cracks: objetivo − élite actual + salidas previstas por edad de los cracks (`ELITE_EXIT_BY_AGE`), corrigiendo el 70 % de la diferencia cada temporada. Anticiparse a las olas de edad evita el retraso de 3–5 años de la cantera, que hacía oscilar la élite ±30 %;
  - si sobran, se recorta el techo de los de techo más bajo; si faltan, reciben techo de élite los jóvenes (≤ 28 años) que por nivel y edad llegarían antes;
  - **ajuste de cierre**: solo fuera de ±6 % del objetivo, y solo sobre unos pocos jugadores a menos de 0,8 del umbral. Si sobran, a los veteranos de élite (≥ 27) les pasa factura la edad (`player.agingToll`); si faltan, un joven a las puertas tiene una temporada de explosión (`player.breakthrough`). Son eventos que la prensa podrá contar en la Fase 5;
  - la experiencia ya no lleva a nadie por encima de su techo.
- **Niños prodigio (wonderkids)** (petición del usuario):
  - cada temporada sale un canterano de 16–17 años con nivel 12,5–14,5 y un techo de 15,5–19,5 (no todos triunfan), más probable en las mejores canteras (evento `player.prodigy`);
  - el mundo inicial trae 5;
  - el cupo de élite no les recorta el techo (marca oculta `development.prodigy`);
  - los ojeadores los ven con su incertidumbre habitual.

### Retiradas anticipadas (`development/retirement.ts`)
- **Cuándo se lo plantea un jugador**: una lesión de 4 meses o más (a partir de los 27 años, más probable si reincide), motivos personales (raro; pesan su inseguridad y su vida fuera del campo) o la edad sin minutos (33 años o más).
- **Qué puede hacer el técnico**: hablar con él **una vez** (`persuadeRetirement`) con un enfoque:
  - lo que significa para el club (funciona con los leales);
  - un papel importante (con los ambiciosos y competitivos);
  - apoyo médico y personal (con lesiones y problemas personales);
  - aceptar su decisión.
- **Él decide**, según su carácter, el motivo, el enfoque y la autoridad del técnico. Si se retira, se va al final de la temporada; por motivos personales, al momento.
- Todo queda registrado en eventos.

### Estado v3
`SAVE_VERSION = 3`, con migración v2→v3 y su test.

## 10d. Fase 4 — vestuario y ego (implementado)

### Mánagers humanos y estado v4
- **Mánagers**:
  - `World.managers`: uno por humano.
  - Un humano toma el mando de un club con el comando `takeCharge`; entonces nace su vestuario (`World.dressing`).
  - Cada `Command` admite autor (`by`). Con varios humanos, cada uno solo actúa sobre su club (error `notYourPlayer`/`notYourTeam`).
- **Sal de turno** (`World.salts`, §11.3): entra en la ruta del stream de cada partido (`matchSeedPath`). Vacía en un jugador: no cambia nada.
- **Estado v4**: relaciones, confianza, recuerdos, promesas, buzón y vestuario. Todo vacío al generar; migración v3→v4 con test.

### Grafo social (`social/graph.ts`, §5.1–5.2)
- **Relación de partida**: idioma común, compatriota, edad cercana, química al azar y rivalidad por compartir línea.
- **Deriva semanal**:
  - afinidad hacia su base, más idioma y sociabilidad;
  - rivalidad;
  - envidia por salario frente a rendimiento, y por titularidad;
  - respeto por rendimiento y profesionalidad.
- **Impulsos**: goles con asistencia entre compañeros.
- **Jerarquía**: influencia real = rasgo, PageRank del respeto, antigüedad, participación y reputación. Hasta 3 líderes, influyentes, núcleo y periferia; marginados por valencia.
- **Camarillas**: Louvain determinista sobre las aristas por encima del percentil 88 del propio vestuario. Se nombran por lo que comparten: idioma, nación, veteranos, jóvenes, canteranos, los de casa o grupo mixto.
- **Estatus**:
  - esperado: el papel que le daría la IA al tomar el mando (un escalón más con mucho ego y un contrato que le promete más);
  - percibido: su participación en los últimos 8 partidos oficiales;
  - un veterano que no juega se siente reserva, no promesa.
- **Felicidad y moral**: confianza en el mánager, agravio de estatus, cómo le ven sus compañeros, recuerdos sobre el mánager y tensión. Contagio de moral de los influyentes a quienes les aprecian.

### Memoria episódica (`social/store.ts`)
- **Semivida** según el tipo de recuerdo, los rasgos del dueño (lo negativo dura más con ego, necesidad de reconocimiento y temperamento volátil) y lo público que fue.
- **Poda**: mensual, y como máximo 40 recuerdos vivos por jugador.
- **Recuerdos que se crean**:
  - quedarse fuera esperando ser titular, o un cambio pronto;
  - promesas hechas, cumplidas, rotas o renegociadas;
  - capitanía dada o quitada, y papeles dados o quitados;
  - charlas buenas y malas, y escalones de ego.

### Dinámicas de ego (`social/ego.ts`, §5.3–5.4)
- **Motor genérico**: detectar → acumular → escalera común (0,25 / 0,45 / 0,65 / 0,8 / 0,95).
- **Canal según rasgos**: en privado, la camarilla, el agente, las redes o en público.
- **Escalones**:
  - cada uno deja aviso en el buzón y evento;
  - desde el segundo, también recuerdo;
  - en el cuarto: queja pública, baja de moral y, entre gallos, bronca con el vestuario tomando partido;
  - el quinto es la petición de salida (`transferRequest`, para el mercado de la Fase 6).
- **Habituación** (`HABITUATION`): con el disparador activo, dT = Δ − H·T. Un agravio que persiste se estabiliza en Δ/H; solo los caracteres extremos o los líderes llegan a los últimos escalones.
- **Celos salariales**:
  - solo de quien juega con regularidad;
  - la lealtad amortigua (1 − 0,8·lealtad) y la necesidad de reconocimiento pesa 0,7 + 0,6·rec (calibrado con los escenarios);
  - la diferencia salarial cuenta como mucho +60 %;
  - se desactiva al renovar al 90 % del mejor pagado, o con una charla de rol que acaba en promesa de renovación.
- **Estatus**: brecha esperado–percibido. Más rápida con inseguridad y con una promesa de minutos en riesgo; no cuenta mientras está lesionado.
- **Dos gallos**:
  - mismo puesto ofensivo exacto y los dos juegan;
  - o uno tira los penaltis o las faltas y el otro también sabría;
  - o uno es capitán y el otro, líder.
  - Los roles pactados (`agreeRoles`) los separan.

### Promesas (`social/commitments.ts`)
- **Origen**: toda promesa de una conversación crea un `Commitment` con su acción enlazada (minutos, papel, capitanía, renovación, mentor).
- **Seguimiento semanal**: medición; aviso de riesgo; las de acción puntual se cumplen al hacerla y las de minutos se juzgan al vencer.
- **Romperla**: recuerdo fuerte y −0,35 de confianza. Si había testigos, ellos también lo recuerdan y confían menos.
- **Renegociarla**: cuesta menos que romperla.

### Conversaciones y decisiones
- **Conversación** (`talk`, una por semana con cada jugador): elogiar, exigir, explicar su papel, prometer minutos, papel o renovación, o pactar roles entre dos gallos.
- **Quién decide**: el jugador, según la autoridad del mánager (reputación relativa y confianza), su ego y su inseguridad. La UI solo muestra si parece receptivo.
- **Decisiones**: capitán, lanzador de penaltis o faltas (también fija el plan táctico) y renovación.
- **Añadido en la revisión** (petición del usuario: «presentarme al equipo, decirles mi plan, escuchar si están de acuerdo; pedirles que me apoyen con la táctica y mediar los minutos»):
  - **Reunión con la plantilla** (`teamMeeting`; la primera es la presentación; después, como mucho una cada 28 días). El mánager anuncia:
    - un estilo (posesión, contragolpe, presión, directo, defensivo);
    - un objetivo (liga, Europa, mitad alta, salvarse, cantera);
    - una forma de llevar el grupo (disciplina, libertad, meritocracia, jerarquía).

    Cada jugador reacciona de acuerdo, con dudas o en contra según:
    - si el estilo le va a sus habilidades;
    - si el objetivo está a la altura del club (el ambicioso quiere apuntar alto; nadie se cree uno desmesurado);
    - su carácter frente a la forma de gestionar;
    - la confianza y la autoridad.

    Los líderes arrastran a su camarilla y el más influyente habla por el grupo. Deja confianza, moral y un recuerdo (`teamMeeting`). La UI explica qué pesó más en cada uno, sin números.
  - **Pedir apoyo a la táctica** (tema `askSupport`): lo concede más quien juega en su sitio, juega a menudo y salió convencido de la reunión. Si dice que sí, durante 90 días cumple mejor las instrucciones (+ autoridad) y queda el recuerdo `backsTactic`. Si es líder, sus compañeros de grupo confían algo más en el mánager.
  - **Negociar minutos**: el jugador pide una cuota de titularidades según el estatus que cree merecer y su ego (la UI la muestra: es lo que dice él, no un rasgo oculto).
    - Si la oferta llega, hay promesa.
    - Si se queda algo corta, contraoferta con el punto medio (no gasta la conversación de la semana).
    - Si es muy corta, se siente menospreciado: pierde confianza y queda el recuerdo `lowballed`.
  - Estado: `DressingRoom.meetings` y `DressingRoom.buyIn` (SAVE_VERSION 5, migración v4 → v5).

### Encaje (`social/fit.ts`, §5.5)
- **Componentes**: táctico (familiaridad con el dibujo), cultural (idioma, compatriota, adaptabilidad), social (cómo le ven) y con el mánager (confianza).
- **Efecto**: ±5 % de rendimiento en partido y más felicidad. Solo en clubes con vestuario: el resto del mundo no cambia.

### Rendimiento (§2.2)
- El desarrollo mensual se reparte por días del mes (`devDayOf`).
- La caché de capacidad se invalida por jugador.
- Con humanos en la partida, el motor completo se reserva a sus partidos y a las selecciones con jugadores suyos.
- Medidas en `docs/balance/fase4.md`.

### UI de depuración
- **Vestuario**: tomar el mando, camarillas, jerarquía, ánimo, confianza, encaje, papel, preocupaciones y promesas.
- **Buzón**.
- **Ficha del jugador**: relaciones, recuerdos, encaje, conversación y decisiones.

### Ajuste tras la Fase 5: periodo de gracia del técnico
Decisión del usuario: «suavizar un poco» las quejas tempranas. Al tomar el mando, las tensiones de ego crecen a un 25 % de su ritmo, y vuelven al 100 % de forma lineal en 90 días (`HONEYMOON_DAYS`, `HONEYMOON_FLOOR`).
- Medido en 6 clubes sin hacer nada durante 120 días:
  - la primera queja pública pasa de los días 23–36 a los 59–87;
  - la primera petición de salida, de los días 31–59 a los 68–110.
- Los escenarios de las dinámicas se miden con un técnico ya asentado, y hay un test del periodo de gracia.

## 10e. Fase 5 — medios, redes y disciplina (implementado)

Todo vive en `world.media` (SAVE_VERSION 6, migración v5 → v6) y solo hay actividad alrededor de clubes dirigidos por humanos: sin humanos no cuesta nada. Diales en `config/media.ts`; código en `packages/core/src/media/`.

### Narrativas (`media/narratives.ts`)
- Historias vivas por club: nuevo técnico, rachas de victorias y de derrotas, sequía goleadora, goleador en racha, promesa rota, malestar público, petición de salida, lesión de un titular, prodigio, explosión, rumor de retirada, polémica arbitral, vestuario dividido, contradicciones del técnico, expediente y capitanía.
- Cada narrativa enlaza los hechos que la sostienen (eventos del mundo, partidos, declaraciones). El calor sube con cada hecho nuevo y se enfría con una semivida de 9 días; por debajo de un umbral se cierra. Las rachas y las sequías se cierran al romperse.
- Se alimentan leyendo los eventos nuevos del mundo con un cursor (los eventos nunca se borran) y, tras cada partido, con la forma del club y los goles de sus titulares.

### Periodistas y ruedas de prensa (`media/journalists.ts`, `media/press.ts`)
- Ocho periodistas ficticios por nación, creados al tomar el mando de un club de ella (el mundo de referencia no cambia). Tienen medio (diario, radio, televisión, foro), ciudad, club afín, gusto por el escándalo, rigor, agresividad, alcance y relación con cada mánager.
- Rueda de prensa la víspera y después de cada partido oficial:
  - una pregunta del partido;
  - hasta dos de las narrativas más calientes.

  Una pregunta sobre el mismo tema y sujeto no se repite en la temporada salvo que la narrativa tenga un hecho nuevo desde la última vez. El periodista agresivo, o con mala relación, pregunta de forma incisiva.
- La respuesta es intención + tono y tiene consecuencias:
  - elogiar o criticar en público deja recuerdos en el aludido;
  - prometer minutos crea una promesa pública con su acción enlazada;
  - criticar al árbitro sube la tensión con él y, con firmeza o dureza, abre expediente;
  - aceptar la decisión la baja;
  - esquivar o el tono duro empeoran la relación con el periodista;
  - lo dicho sale publicado.
- **Contradicciones**: cada declaración se guarda como postura sobre un tema. Decir lo contrario sobre lo mismo en menos de 90 días abre la narrativa de hipocresía.
- **Delegación con directrices**: si no respondes en plazo, o si lo pides, responde tu asistente. Lo hace con la intención más prudente que permiten tus directrices (criticar árbitros, criticar jugadores, hacer promesas) y con tu tono. Nunca las viola: hay test y simulación de 20 temporadas.

### Redes (`media/posts.ts`)
- Plataformas genéricas: mensajes cortos, fotos, prensa, radio y TV, y foro.
- Quién publica:
  - periodistas: un artículo al día sobre la narrativa más caliente, con un tono que depende de la noticia, de la afinidad del medio y de su relación contigo;
  - la afición por segmentos tras cada partido (su ánimo cambia; los ultras viven más el resultado y el arbitraje);
  - los jugadores cuyo ego llega a las redes o a la prensa;
  - el colectivo arbitral, con un comunicado si la tensión se dispara;
  - tú: una publicación al día, que cuenta como declaración pública.
- El alcance es cualitativo (poco eco, se comenta, viral) y depende del autor, del calor del tema, del tono y de si un árbitro ya les perjudicó antes.

### Árbitros, polémicas y disciplina (`media/referees.ts`, `media/discipline.ts`)
- Cada partido del motor completo guarda su árbitro (el mismo que ya se elegía).
- Las decisiones discutibles (penalti pitado o no pitado, roja, gol en posible fuera de juego) se deciden **después** del partido con su propio stream de azar, a partir de lo que pasó. Tienen claridad y veredicto de las imágenes, y **no cambian el resultado**.
- El colectivo arbitral recuerda las críticas: la tensión con cada árbitro solo endurece sus actas (expedientes por conducta violenta tras una roja directa, o por protestas). Nunca cambia lo que pita.
- **Comité de disciplina**: acta → expediente con hechos enlazados → alegaciones en 5 días (aceptar rebaja; disculparse rebaja y calma al árbitro; recurrir puede archivarlo si las imágenes te dan la razón) → sanción → recurso en 7 días (anular, rebajar a la mitad o confirmar).
- Sanciones:
  - multas, descontadas del saldo del club;
  - partidos sin banquillo: en directo no puedes hacer cambios, los hace tu segundo;
  - partidos de sanción para jugadores;
  - cierre parcial del estadio, que cuesta ingresos y ánimo de la afición.

  Sin hechos no hay expediente.

### Criterios de aceptación
`npm run sim:media -- --seasons=20` (docs/balance/fase5.md) y `packages/core/test/media.test.ts` comprueban:
- 0 preguntas repetidas sin hecho nuevo;
- 0 respuestas del asistente que violen una directriz;
- toda sanción con hechos que se pueden enseñar;
- ninguna publicación con parámetros que no sean nombres o recuentos visibles.

## 11. Ideas incorporadas (pendientes de su fase)

### 11.1 Contratos avanzados (Fase 6 — economía y mercado)
Todo contrato y traspaso es un objeto con cláusulas que el motor ejecuta y recuerda (igual que los `Commitment`):

| Cláusula | Qué hace el motor |
|---|---|
| **Recompra por años** (*buy-back*) | Precio distinto por temporada (p. ej. 20 M el 1.er año, 25 M el 2.º, expira el 3.º). El club vendedor puede ejecutarla en cualquier ventana; el comprador no puede negarse |
| **Pagos a plazos** | Calendario de pagos con fechas e importes; afecta a la caja de ambos clubes. Impago → deuda, sanción federativa, conflicto con la directiva |
| Porcentaje de futura venta | Se liquida automáticamente en el siguiente traspaso |
| Cláusula de rescisión | General o solo para clubes extranjeros / de liga superior |
| Bonus por objetivos | Partidos, goles, títulos, clasificación europea, internacionalidad |
| Cesión con opción u obligación de compra | Obligación condicionada (p. ej. si juega el 50 % de los partidos o si el club se salva) |
| Subidas salariales anuales y por ascenso, rebaja por descenso | Se aplican al cambiar de temporada |
| Cláusula de salida en descenso | El jugador puede marcharse por un precio fijo si su club baja |

Las cláusulas también alimentan el ego (§5): un jugador sabe cuánto vale su cláusula comparada con la del compañero.

- **Valor frente a precio** (petición del usuario, Fase 4):
  - el valor estimado (`marketValue`, visible desde la Fase 4) es solo una referencia;
  - lo que pide el club vendedor y lo que acaba pagando el comprador va casi siempre por encima: necesidad, rivalidad entre compradores, años de contrato, «impuesto» a los clubes ricos y a los compradores humanos;
  - la negociación partirá del valor, pero el precio de cierre lo deciden las partes.
- **Salario aceptado**: quien firma o renueva acepta su salario. No se queja de él en un año, salvo que después llegue o renueve un compañero que cobre más (implementado en la Fase 4, `SALARY_CONTENT_DAYS`).

### 11.2 Roles jugables: entrenador, director deportivo y presidente
Los cargos del club son puestos que ocupa **un actor** (el jugador humano o una IA con personalidad y memoria):

| Rol | Foco de su semana | Decide |
|---|---|---|
| **Entrenador** (actual) | Entrenamiento, alineaciones, vestuario, prensa | Táctica, minutos, conversaciones, peticiones de fichajes |
| **Director deportivo** | Mercado, ojeadores, renovaciones, cantera, relación con el entrenador | Fichajes y ventas dentro del presupuesto, cláusulas, contratar/despedir al entrenador (si el presidente le da poder) |
| **Presidente** | Finanzas, patrocinios, estadio, socios y afición, directiva | Presupuestos, nombrar director deportivo y entrenador, inversiones, deuda, venta del club |

- **Procesos de acceso**:
  - Entrenador → ofertas de director deportivo según reputación y conocimiento del club.
  - En clubes de socios (modelo Real Madrid o Barcelona), el presidente se elige: campaña, avales, promesas electorales (que se convierten en `Commitment`s), votación de los socios por segmentos (§8).
  - En clubes de propietario, el presidente llega por compra o nombramiento.
  - Se puede perder el cargo: moción de censura, elecciones, despido o venta del club.
- **El resto de cargos los ocupa la IA** y reacciona según su personalidad y memoria. Un presidente impaciente despide al entrenador; si tú eres el presidente y despides a un entrenador querido, el vestuario y la afición lo recuerdan.
- **Arquitectura (decisión temprana para no rehacer)**: cada `Command` del usuario se valida contra los **permisos del cargo** que ocupa en su club (matriz de autoridad). Pertenece a la Fase 4 (comandos) y la Fase 6 (directiva). Los modos de director deportivo y presidente jugables completos llegan como **Fase 11** tras el juego base. *(Orden confirmado por el usuario al empezar la Fase 2.)*

### 11.3 Multijugador asíncrono (Fase 8; preparación en la Fase 4)
Decisiones del usuario: **2–10 humanos** por partida, **servidor propio** (en la nube o en un mini PC) y avance **hasta el próximo partido de cualquier humano**, sin que un partido posterior bloquee a uno anterior.

- **Un mundo, un servidor autoritativo.**
  - El servidor ejecuta el mismo `packages/core` y guarda un **registro de comandos de solo añadir** más instantáneas periódicas del mundo.
  - Los clientes (PWA o Tauri) piden vistas y envían comandos; nunca tienen la copia oficial.
  - Cada humano dirige un club. Cada `Command` lleva su autor y se valida contra su cargo (§11.2).
- **Órdenes por partido.**
  - Cada humano entrega sus órdenes para su próximo partido cuando quiera: once, táctica, balón parado, instrucciones y planes condicionales («si a los 70' perdemos…»).
  - Las órdenes se pueden editar hasta que se simula el día de ese partido.
  - Lo que no fija lo completa su asistente con sus directrices (Fase 5). Si un lesionado del viernes estaba en el once del domingo, lo cubre el asistente según el plan.
- **Avance por días con espera selectiva.**
  - El servidor avanza día a día. Para simular el día D solo espera a los humanos que **juegan el día D**.
  - Quien juega el domingo puede dejar listo su partido antes que quien juega el viernes, y el viernes no espera por él.
  - Los días sin partidos humanos se simulan solos hasta el siguiente.
  - Los comandos que no son de partido (fichajes, charlas, prensa) se aplican en el día del mundo en que se envían, y los conflictos (dos ofertas por el mismo jugador) se resuelven en el tick diario con orden determinista.
- **Plazos y avisos.**
  - Cada partido humano tiene un plazo configurable por la sala (p. ej. 24–48 h desde que pasa a ser el siguiente). Al vencer, juega el asistente con las directrices guardadas.
  - Notificaciones por web push, correo o bot de Telegram/Discord: «Stefan ya dejó listo su partido del domingo», «Faltáis tú y Ana para el viernes», «Ya se jugó la jornada».
- **Anti-repetición («no salvarse el pellejo»).**
  - Cada partido se simula **una vez** en el servidor y su resultado es definitivo. Ver el partido es reproducir los fotogramas ya calculados.
  - **El azar se fija después del cierre.** La semilla de cada día es `hash(semilla del mundo, sal del día, id del partido)`. La sal es un secreto que el servidor genera al cerrar el día y publica después. Sin ella nadie puede simular en casa su partido con distintas tácticas antes de decidir (ataque de oráculo). En un jugador, la sal está vacía y nada cambia.
  - Las órdenes cerradas quedan selladas con hora y forman parte del registro.
  - **Auditoría**: con la semilla, las sales publicadas y el registro de comandos, cualquiera puede reproducir el mundo y comprobar que nadie hizo trampa.
  - Variante para un jugador: **modo a hierro**. Autoguardado al cerrar las órdenes; recargar no cambia el resultado.
- **Despliegue.**
  - Una imagen Docker con servidor Node + SQLite (Postgres opcional).
  - Corre igual en la nube o en un mini PC de casa, expuesto con un túnel (Cloudflare Tunnel o Tailscale).
  - Copias de seguridad del registro.
- **Preparación en la Fase 4** (barato ahora, caro después):
  - autor en cada `Command`;
  - `World.managers` (varios humanos, cada uno con su club y cargo);
  - la sal de turno en la derivación de semillas de partido (vacía por defecto, sin cambiar el hash de un jugador).

### 11.5 Proyecto deportivo: convencer con un plan (Fase 6)
Petición del usuario: «convencer jugadores para que se queden, o ficharlos, con proyectos: un plan y una estrategia claros, con apoyo de la directiva».

- **El proyecto del club** es un dato del mundo, no un texto:
  - el plan que el mánager presenta (estilo, objetivo, apuesta por los jóvenes, el papel que tendría el jugador);
  - el respaldo real de la directiva (presupuesto comprometido, inversión en instalaciones, plazo de confianza en el técnico).
- **Retener**: a un jugador que quiere salir se le puede presentar el proyecto. Lo valora según:
  - su ambición frente al nivel del club;
  - si el papel prometido es creíble (minutos, estatus);
  - si la directiva respalda el plan;
  - lo cumplido antes (memoria: promesas cumplidas o rotas, reuniones).

  Si acepta, se queda con un `Commitment` del papel y de los objetivos del proyecto; si no se cumplen, lo recuerda.
- **Fichar**: en la negociación de un fichaje, el proyecto pesa junto al dinero. Un jugador ambicioso puede preferir un club con un plan claro y respaldado a uno que paga más.
- **Directiva**: aprueba (o no) el proyecto y su presupuesto. Su apoyo es limitado y se gasta: si el proyecto fracasa, pierde confianza en el técnico.
- Encaja con lo que ya existe: la reunión con la plantilla (estilo, objetivo, forma de gestionar), las promesas con acción enlazada, la memoria y la prensa (el proyecto anunciado es una declaración pública que se puede contradecir).

### 11.6 Despido, desempleo y candidaturas (Fase 6)
Decisión del usuario al empezar la Fase 6: la directiva puede despedirte, pero con avisos antes (advertencia y ultimátum con un objetivo concreto). Si te despiden, **no eliges otro club: quedas desempleado y tienes que postular**.

Regla del ultimátum (decisión del usuario): cubre siempre las **próximas 8 jornadas de liga** y exige 1,5 puntos por partido. Nunca se da con menos de 7 jornadas por delante. Si la confianza se hunde al final de la temporada, solo hay advertencia, y la directiva decide al cerrar la temporada: si se ha fallado el objetivo y no queda crédito, despide.

- **Vacantes**: las directivas de la IA también despiden a sus entrenadores cuando su confianza cae (resultados frente al objetivo y racha). Cada vacante queda abierta unas semanas.
- **Candidaturas**: el humano desempleado postula a las vacantes. El club elige entre los candidatos (el humano y entrenadores de la IA libres o de clubes menores) según:
  - la reputación del técnico frente a la del club;
  - el historial (títulos, objetivos cumplidos, despidos recientes);
  - el encaje con lo que busca la directiva (su ambición y paciencia).

  Un club grande no contrata a quien acaban de despedir de uno pequeño.
- **Mientras esté en paro**, el mundo sigue avanzando y la reputación baja despacio. El historial del técnico (clubes, temporadas, objetivos, títulos, despidos) es visible y pesa en las candidaturas.
- Al empezar una partida se sigue eligiendo club (selector inicial); el modo «empezar en paro» queda para la carrera del mánager.

### 11.7 Negocio del club: productos, tiendas, equipaciones y patrocinio (Fase 6)
Petición del usuario (con un vídeo de referencia de otro juego): «no solo tazas sino otras cosas… y tener una estrategia». Todo genérico y ficticio (regla 7): ni marcas ni diseños reales.

- **Productos**: camiseta de juego, bufanda, gorra, chaqueta, balón, póster, taza, línea infantil y ediciones especiales. Cada línea tiene una gama (económica, estándar o premium) que cambia el margen y el público al que llega. Lo que se vende depende de los aficionados por segmentos y de su ánimo, de los resultados, de las estrellas de la plantilla y de lo que se comenta del club.
- **Tiendas**: tienda oficial en el estadio y tiendas en otras ciudades de la nación o en el extranjero. Abrir y mantener cuesta, y venden según los aficionados de esa zona (los internacionales pesan fuera).
- **Equipación de cada temporada**: estilo (clásico, atrevido, retro) y si gusta a la afición. Vende más el primer mes y si el equipo gana; un cambio que no gusta enfada a los ultras.
- **Patrocinio**: espacios en el frontal, la manga, el pantalón y el estadio. Patrocinadores ficticios ofrecen importe y años según la reputación del club y su visibilidad (Europa, títulos). Se negocia; renovar después de una gran temporada vale más.
- **Estrategia comercial**: volumen (precios bajos, mucha gente) o exclusividad (premium, menos gente), y crecer en la nación o fuera. La estrategia y el resultado entran en los ingresos y en la confianza de la directiva.
- **Quién decide**: el técnico propone la estrategia y la directiva la aprueba, como el proyecto deportivo. El modo presidente completo (Fase 11) tendrá el control total.

### 11.8 Revisión estratégica del usuario (diciembre de 2026)
El usuario aportó un documento de revisión («Tactical Football — Revisión estratégica y recomendaciones de desarrollo»). Su tesis es reforzar la simulación antes de ampliar el alcance: que los sistemas interactúen y generen historias, que la memoria cambie el comportamiento futuro, y menos carga administrativa. Decisiones adoptadas:

**Respuestas a las decisiones abiertas**
- Negocio y obras: **modelo híbrido**. El entrenador propone y prioriza, la directiva aprueba, el director deportivo participa en las inversiones deportivas y el presidente conserva la autoridad institucional. Hasta la Fase 9, los cargos que no juega el humano los ocupa la IA.
- La Fase 6 se divide en **6A** (economía, mercado, contratos, directiva y carrera) y **6B** (negocio e infraestructura).
- Dureza de la directiva **contextual**: el ultimátum de 8 jornadas es una referencia. La paciencia depende del club, sus objetivos, su reputación y su situación.
- **Empezar en paro** como modalidad de carrera: postular desde el inicio, empezar en categorías inferiores y construir reputación desde cero.
- Los 180 M de presupuesto son una referencia, no un valor fijo: sale de ingresos, liquidez, deuda, salarios, política de inversión y competiciones.

**Nuevo orden de fases**: 7 Interfaz · 8 Pulido y balance · 9 Director deportivo y presidente · 10 Multijugador · 11 Imágenes e IA. El diseño de roles, autoridad y multijugador se adelanta: la matriz de autoridad (§11.2) y las órdenes simultáneas (§11.3) se respetan desde la 6A.

**Fase 6A: lo que añade la revisión**
- **Finanzas con sostenibilidad**:
  - caja separada de resultados (operativo, inversión, deuda, intereses y liquidez);
  - **amortización** del traspaso a lo largo del contrato (coste contable = amortización + salario + bonus + comisiones);
  - **riesgo**: tensión de caja, pagos atrasados, renegociación de deuda, ventas forzadas, restricciones e inyecciones de capital. Rentabilidad no es liquidez.
- **Descenso y ascenso** con efecto real: menos ingresos de TV y comerciales, más presión por vender y renovaciones más difíciles; el ascenso, al revés.
- **Representantes** con personalidad, intereses, memoria y relación con clubes, y su comisión en cada operación.
- **Mercado**:
  - **competencia real**: varios clubes interesados, ofertas que se retiran y jugadores que esperan una competición superior;
  - **adaptación**: encaje táctico, idioma, cultura, compañeros, presión mediática y expectativas salariales.
- **Directivas con identidad**: empresarial, deportiva, formadora, ambiciosa, conservadora o institucional. La identidad cambia los objetivos, el presupuesto, la paciencia, las inversiones, las renovaciones, las ventas y la elección de técnico. También despide por choque de filosofía, no solo por resultados.
- **Reputaciones separadas**: del entrenador, del club (historia, prestigio, infraestructura), deportiva (nivel actual) e institucional (finanzas y relaciones). Cuentan en fichajes, negociaciones, patrocinio y prensa.
- **Carrera del técnico**:
  - reputación nacional e internacional, estilo reconocido e historial de desarrollo y vestuarios;
  - **contrato** con duración, salario, bonus, cláusula de salida, indemnización y condiciones del proyecto;
  - **renuncia** por diferencias, falta de recursos o incumplimiento del proyecto;
  - **ofertas de otros clubes** y negociación para quedarse.
- **Centro de decisiones** (básico en la 6A, completo en la 7): bandeja priorizada con urgencia, contexto, plazo, consecuencias y acción.
- **Delegación**: negociaciones, búsqueda de jugadores, ojeadores, cantera e informes, con instrucciones, límites y prioridades del usuario; el asistente ejecuta, deja traza y luego informa (extiende el asistente de la Fase 5).

**Fase 6B**:
- instalaciones por categorías (comercial, deportiva, médica y científica, formación) con niveles 0–3;
- cada una con capacidad, calidad, mantenimiento, personal, utilización, estado y **dependencias** (gimnasio con equipo médico, cantera con entrenadores y campos, estadio que hay que llenar, museo con historia), y horizontes de retorno corto, medio y largo;
- infraestructura insuficiente cuando el club crece más que sus instalaciones;
- **propietarios** (individual, grupo, socios, fondo, institucional), con adquisiciones y conflictos con la directiva.

**Transversal (especificación para todas las fases)**: separar **evento** (lo que pasó), **conocimiento** (quién lo sabe) y **memoria** (cómo lo interpreta cada uno). Cada evento lleva entidades, causa, consecuencias, importancia, quién lo sabe, quién lo recuerda y su vigencia. Así nadie sabe las cosas por arte de magia y hay versiones contradictorias de un mismo suceso. Se aplica desde la 6A al mercado y la directiva, y se migra el resto de forma progresiva.

**Validación**:
- cuatro niveles: unitarios, de integración, de simulación y de comportamiento emergente (absurdos, exploits, desequilibrios);
- indicadores deportivos, económicos, de mercado y sociales en la simulación de 20–30 temporadas;
- herramienta de **reproducción de escenarios** (semilla, temporada y secuencia de decisiones).

### 11.9 Crisis económicas y población limitada (decisiones del usuario, Fase 6A)

**Tiene que haber crisis, y hay que saber por qué.**
- Una parte de los gastos de funcionamiento es **fija**: depende de la estructura de costes del club, que se ajusta despacio (un 30 % por temporada) hacia sus ingresos. Si los ingresos caen de golpe (descenso, afición descontenta), los costes siguen ahí y el club pierde dinero.
- Cada club del juego tiene un **perfil de gasto** estable: prudente (25 %), normal (55 %) o temerario (20 %). El temerario tiene mucho más presupuesto de fichajes (×2,4) y tolera bastante más masa salarial (+30 puntos), así que es el perfil que más crisis provoca (decisión del usuario: «que sea temerario»).
- Un club está en **crisis** si no puede pagar (atrasos) o si está casi en el tope de deuda. Entonces llegan ventas forzadas, el mercado congelado y, a veces, una inyección de capital.
- **Diagnóstico**: al entrar en crisis se calcula cuánto del agujero explica cada causa (salarios por encima de lo normal, ingresos caídos con los costes de antes, fichajes netos del último año, intereses, afición o margen estrecho). Se guarda la principal y se emite el evento `club.crisis`, con la causa y el perfil, para la prensa y para `npm run sim:economy`.

**Población limitada (estilo regen), que obliga a fichar y evita la saturación de superestrellas.**
- El mundo mantiene la población de jugadores en activo con la que empieza (`economy.population`, fijada el primer día).
- **Uno sale, uno entra.** Cada baja, a cualquier edad (retirada por edad, por lesión o por motivos personales, o un libre que deja el fútbol profesional), trae exactamente un canterano nuevo (regen) en el relevo de verano. Se cuenta como la diferencia entre `economy.population` y los jugadores en activo, así que no hace falta llevar la cuenta de cada salida.
- Los canteranos van a los huecos de las plantillas, en orden aleatorio reproducible (el club del humano siempre sube a los suyos). Si sobran relevos, van a los clubes con mejor cantera. Los prodigios cuentan dentro del relevo.
- Los huecos que no cubre la cantera los llena el **mercado de verano**: traspasos y agentes libres. Al cerrar la ventana (31 de agosto), los que quedan se tapan con el libre del puesto que mejor encaja con el nivel del club (`FREE_FILL_LEVEL`). Solo una plantilla por debajo del mínimo para competir (`SQUAD_EMERGENCY_MIN`) sube un canterano sin baja que lo compense, y el relevo del año siguiente lo descuenta.
- La bolsa de agentes libres tiene un tope de 1,5 por club de liga y se recorta **al cerrar la ventana**, cuando el mercado ya ha podido fichar a los que quedaron libres el 30 de junio. Lo que sobra (primero los mayores y peores) deja el fútbol profesional. Lo mismo le pasa a quien pasa una temporada entera sin club con 24 años o más. Antes se recortaba al cerrar la temporada y los libres de 24–29 años dejaban el fútbol el mismo día que acababan contrato; cada uno traía un canterano, y los menores de 21 se duplicaban en 3 temporadas.
- Si un partido nuevo de fecha fija (Europa) no cabe en el calendario de un club de segunda con jornadas entre semana, la liga aplaza el partido que estorba al día libre más cercano para los dos equipos (hasta `POSTPONE_MAX_DAYS`).
- Con el cupo de élite por promoción, el número de cracks se mantiene estable.
- **Los retirados salen del guardado.** Quien se retira no vuelve a jugar nunca. Al cerrar cada temporada se borran los retirados del año anterior (los de ese mismo cierre esperan uno más, porque la prensa y los premios aún hablan de ellos). Con ellos se limpia lo que solo sirve a jugadores en activo: ojeo, planes, lista de venta, bolsa de libres, interés del mercado y convocatorias.
  - Los **históricos** quedan como exjugadores en `world.formerPlayers`: premiados o nominados, máximos goleadores de una competición y quien se retira con prestigio ≥ `LEGEND_MIN_REPUTATION` (0,6). Guardan el nombre, la nacionalidad, la posición, la trayectoria, las internacionalidades y el carácter, para la historia y para que puedan volver como técnicos, directivos o presidentes (Fases 6B y 9).
  - Los retirados que aún aparecen en el estado vivo de un club humano (vestuario, relaciones, memorias, promesas, correo, táctica, prensa, negociaciones, lista corta) o en premios sin gala esperan a un cierre posterior. Son pocos.
  - Los registros que se conservan (traspasos, partidos, historia) muestran el nombre del exjugador o un guion si ya no está (`playerName`).
  - Así, en el guardado hay como mucho una temporada de retirados: antes crecía unos 6 MB por temporada.

**Crisis del club que no son de dinero: resultados, afición y estrellas.**
- Cada semana se mide la presión de cuatro frentes, de 0 a 1:
  - **resultados**: puestos por debajo de lo esperado y derrotas recientes;
  - **afición**: su ánimo, que cae con los malos resultados y al compararse con lo esperado, y vuelve poco a poco a lo normal;
  - **estrellas**: cuántas de las 5 mejores están descontentas (pidieron salir, moral muy baja o están a la venta);
  - **dinero**: tensión de caja o crisis económica.
- **Niveles**: calma, tensión o crisis. Hay crisis si la presión total es alta, o si un frente es grave y otro serio. Para salir, la presión tiene que bajar con margen, para que no oscile.
- **Consecuencias**:
  - La afición muy enfadada **protesta** (como mucho cada 6 semanas): pitadas, pancartas, ultras más calientes, prensa y correo.
  - En tu club en crisis: baja la moral de la plantilla, a las estrellas ambiciosas les pica quedarse y la directiva pierde confianza cada semana.
  - En un club del juego en crisis, una estrella ambiciosa puede pedir salir (y queda a la venta), y su directiva despide antes.
- Todo deja huella: eventos `club.climateCrisis`, `club.climateCalm` y `fans.protest`, narrativas de prensa con preguntas propias, correo y una decisión en el centro de decisiones.
- **Balance** (`npm run sim:economy`): unas 11 crisis de club por temporada (menos del 15 % de los clubes de liga) y entre 4 y 14 protestas.

### 11.10 Análisis, comparador y premios (peticiones del usuario, Fase 6A)

**Departamento de análisis según el tamaño del club** (`economy/analytics.ts`).
- Cuatro niveles: básico, estándar, avanzado y élite. El nivel inicial depende del tamaño del club, y se puede **mejorar** pagando de la caja y esperando a que esté listo:
  - estándar: 0,6 M€ y 21 días;
  - avanzado: 2,5 M€ y 42 días;
  - élite: 8 M€ y 70 días.
  - La mejora deja una entrada en el buzón.
- Tableros: equipo, jugadores, comparador, partido, economía, ventas y administración. Cada nivel añade profundidad.
- **No hay candados** (decisión del usuario): lo que el club no tiene simplemente no aparece. Al subir de nivel o al llegar a un club más grande, se marcan las novedades con un aviso y un punto en cada tablero nuevo.

**Detalle de juego y físico por jugador** (`match/stats.ts`).
- Cada línea de partido guarda:
  - pases y acertados, pases clave, regates, entradas, intercepciones;
  - tiros, a puerta y xG;
  - centros, duelos aéreos, faltas, despejes, bloqueos;
  - paradas y goles encajados.
- Los datos físicos son: distancia, carrera a alta intensidad (más de 17 km/h), sprints (más de 24 km/h), velocidad máxima y la caída de la segunda parte.
- El motor completo cuenta cada acción. El físico sale de un stream propio (`physical`), según el puesto, el físico del jugador y la presión y el ritmo del equipo.
- El motor rápido estima lo mismo (stream `detail`) con tasas calibradas contra el motor completo, con un margen de alrededor del 10 % por línea y por 90 minutos.
- Valores de referencia por 90 minutos: unos 10–11,5 km para un jugador de campo y 5,7 km para un portero.

**Comparador** (`views/compare.ts`).
- Radar estilo informe de scouting, con hasta 2, 3 o 4 jugadores según el nivel de análisis, y de cualquier puesto.
- Plantillas: general, ataque, pase, defensa, físico y portero.
- Los ejes van del percentil 5 al 95 de los jugadores con al menos 450 minutos. En las métricas donde menos es mejor, el eje se invierte.
- **Solo se compara a quien conoces**:
  - los de tu plantilla, con datos exactos;
  - los de fuera, solo si alguno de tus ojeadores los ha visto.
- La **calidad de la información** depende del mejor ojeador del club y de cuántas veces lo ha visto: el error baja con su capacidad de juicio y con la raíz del número de informes. Se muestra como alta, media o poco fiable, nunca como número. Los goles y las asistencias son públicos.
- El error es determinista (un hash de la creencia guardada), así que la vista no consume RNG ni cambia el mundo.
- Los jugadores de la **lista corta** reciben informes cada mes (`SCOUT_SHORTLIST_PER_MONTH`), así que seguir a alguien mejora lo que sabes de él.

**Premios anuales** (`media/awards.ts`, `media.awards`).
- **Calendario**: al cerrar la temporada se anuncian los nominados y la gala es a finales de octubre (`AWARDS_GALA_DELAY_DAYS`). Las competiciones de selecciones y los títulos continentales del verano suman.
- **Mejor jugador, mejor portero y mejor entrenador**: vota un periodista por nación (6-4-3-2-1 puntos), con ruido y algo de patriotismo. El mérito combina la temporada, los títulos y la valoración.
- **Mejor entrenador**: solo primera división. Pesa lo que el equipo superó lo esperado (`economy.expected`) más los títulos.
- **Bota de Oro**: goles de liga × coeficiente:
  - ×2 en las 5 ligas de primera más fuertes;
  - ×1,5 de la 6.ª a la 22.ª;
  - ×1 en el resto, incluidas las segundas divisiones.
  - Si hay empate, se comparte.
- **Mejor gol**: diez finalistas, elegidos por el tipo de gol (falta, desde lejos, de cabeza, jugada), la importancia del partido y una tirada de espectacularidad; vota la afición (porcentajes).
- **Consecuencias**:
  - el ganador gana reputación, moral y el recuerdo `awardWon`;
  - se emite el evento `award.won` y llega correo de nominación, premio o premio al técnico;
  - un finalista del podio con ego alto que no gana se siente desairado: recuerdo `awardSnub` y aviso.
- **Goleadores, superequipos y fenómenos, calibrados con datos reales** (petición del usuario: «investiga lo más apegado a la realidad, no te lo inventes»).
  - **Referencia** (fuentes oficiales y RSSSF):
    - en las 5 grandes ligas de 2010-11 a 2025-26 (80 temporadas), el máximo goleador marcó una mediana de 28 goles (P10 21, P75 31, P90 36), y solo 6 de 80 llegaron a 40 (Messi, Cristiano, Suárez, Lewandowski);
    - la Bota de Oro se ganó con una mediana de 36 en 2010-26 y de 31 en 2000-09;
    - los campeones hacen ~88–90 puntos por 38 partidos y el mejor ataque ~88 goles. Los récords individuales llegan con superequipos: Messi 50 con el Barça de 115 goles, Cristiano 48 con el Madrid de 118, Lewandowski 41 con el Bayern de 99.
  - **Superequipos** (`LEAGUE_QUALITY_SHAPE`): la calidad de los clubes de una liga sigue `(1 − x)^5`. Los 1–3 grandes se separan y la zona media queda pareja. Antes (exponente 1,6) el campeón hacía ~73 puntos y el mejor ataque ~69 goles.
  - **Brecha de nivel** (`QUICK.k` 0,27 → 0,45): con el mismo emparejamiento, el rápido aplanaba los partidos frente al motor completo. Ahora la diferencia de goles por brecha coincide con la del completo con un margen de 0,1–0,4 goles.
  - **Empates** (`QUICK.shared` 0,1, Poisson bivariante de Karlis y Ntzoufras): un componente común sube los empates sin cambiar los goles esperados. Con superequipos y goles independientes, los empates caían por debajo del 24 %.
  - **La estrella del once** (`QUICK_SCORE_STAR`): el peso para marcar crece con lo que el jugador destaca sobre la media de su once. Así salen los **fenómenos** sin marcar a nadie a mano: el crack de un superequipo, o la estrella de un equipo modesto (como Kane en el Tottenham o Immobile en la Lazio).
  - **Penaltis** (`QUICK_PENALTY_GOAL_SHARE` 0,1): los marca el lanzador designado, o el mejor del once. Real: 7,9 % de los goles en la Premier 2023-24 y 13,5 % en LaLiga 2019-21.
  - **Resultado** (4 mundos × 3 temporadas):
    - máximo goleador con mediana 28,5 (P10 23, P75 32, P90 35, máx. 42), y 40+ en el 3,3 %;
    - campeón con 86 puntos y mejor ataque con 86 goles;
    - empates entre el 23,9 % y el 26,5 %, local entre el 42 % y el 45 %, y 2,7 goles por partido.
  - `npm run sim:economy` lo mide durante 20 temporadas con criterios en `docs/balance/fase6.md`.
- Cada gol de jugada del motor rápido tiene un tipo según los atributos del goleador (cabeza, desde lejos, falta, jugada).

### 11.11 Plan detallado de la Fase 6B: infraestructura y propietarios
El negocio del club (§11.7: productos, tiendas, equipación y patrocinio) ya llegó en la 6A. A la 6B le quedan la **infraestructura** y los **propietarios**. Hoy un club tiene solo tres números de 0 a 1 (`facilities.training`, `youth`, `medical`) y una inversión genérica del proyecto deportivo.

**Decisiones del usuario (10 de diciembre de 2026)**
- **Retorno: en el papel toda inversión se paga; en la ejecución puede fallar.** Solo se aprueba una obra si la proyección recupera su coste. La realidad puede torcerla: sobrecostes, retrasos, menos público o ventas de lo previsto, un descenso o una crisis.
- **Instalaciones deportivas** (centro médico, cantera, gimnasio): se justifican por su retorno deportivo, como un fichaje. Cuentan menos lesiones, canteranos que juegan o se venden y jugadores que mejoran más.
- **Control del técnico**: solo prioridades. Dice qué le importa más (cantera, médico, estadio…) y el club decide qué construir y cuándo.
- **Lo que se ve**: depende del cargo. Al técnico le llega cuando ya afecta al equipo («el centro médico está anticuado y hay más lesiones»). El propietario o el presidente ven siempre la ficha completa: estado, personal, uso y mantenimiento.
- **Estadio**: se puede ampliar por fases (con menos aforo durante las obras), construir uno nuevo (obra de años; la afición puede quererlo o echar de menos el viejo, y lo recuerda) o compartir o alquilar otro mientras tanto. **No** se vende el nombre del estadio.
- **Financiación**: caja, deuda (la de la 6A), el propietario o la ciudad. En algunos países el estadio es municipal: la ciudad ayuda o lo alquila, con condiciones.
- **Propietarios según el país**: reglas de propiedad inspiradas en las reales pero genéricas. En unas naciones mandan los socios (con una regla tipo 50+1); en otras hay dueños privados, fondos y capital extranjero.
- **Redes de clubes**: un grupo puede tener varios clubes, en varios países, y mover jóvenes entre ellos. Dos clubes del mismo dueño no pueden jugar la misma competición europea.
- **Peso de los propietarios**: presentes, con consecuencias. Un cambio de dueño cambia directiva, presupuesto y objetivos, y los dueños hablan en la prensa. Si compran tu club, fijan objetivos nuevos y te dan margen; si no cumples, pueden traer a su técnico, siempre con aviso antes.
- **Afición con memoria**: quiere al dueño que invierte y gana. Protesta contra el que carga deuda, sube entradas o vende estrellas, lo recuerda durante años y eso pesa en el clima del club.
- **Leyendas**: un exjugador histórico (`formerPlayers`) puede volver ya en la 6B como presidente (elecciones en clubes de socios) y como técnico de otros clubes. Su carácter de jugador marca cómo dirige.
  - **Ventaja por su nombre**: en los clubes donde fue ídolo (y, menos, en los de su país) entra antes en las listas de candidatos y la afición lo recibe bien.
  - **Pero se le juzga como jugador**: la directiva lo contrata por lo que fue, no por lo que sabe entrenar. Hay exjugadores que son grandes técnicos, pero el mejor jugador no tiene por qué ser el mejor entrenador.
  - Su capacidad real como técnico es un rasgo oculto que sale de lo que sí se lleva al banquillo: lectura del juego (visión, decisiones, posicionamiento), liderazgo, profesionalidad y carácter, más su propio azar. Su nivel de jugador apenas cuenta. Un mediocampista listo y capitán tiene más papeletas que un delantero genial e individualista.
  - Si no da la talla, la paciencia inicial se acaba y sale pronto. Si la da, se queda años.
- **Precio de entradas y abonos**: lo decide el dueño o el presidente, nunca el técnico. Subirlo da dinero y enfada a la afición, sobre todo a los ultras y a los socios; la afición lo recuerda.
- **Compras de clubes**: es un proceso, no un anuncio. Primero hay rumores; luego, negociación y aprobación de la liga o de los socios. La prensa lo sigue durante semanas y puede fracasar. Mientras tanto, el club está en el aire: fichajes congelados y directiva nerviosa.
- **Quiebra y refundación**: si un dueño hunde al club y la deuda es imposible, el club puede desaparecer y refundarse desde abajo, con un nombre parecido y su historia. Su plaza en la liga la ocupa otro club (como un descenso administrativo). La afición y la prensa lo recuerdan décadas. Pasa muy poco.
  - Los jugadores quedan libres y el mercado se los reparte. El club nuevo empieza abajo con canteranos y veteranos.
  - Hereda los títulos, la historia y la afición, que vuelve poco a poco.
- **Socios y presidentes**:
  - hay elecciones cada pocos años;
  - si la afición está muy enfadada durante mucho tiempo, los socios pueden forzar una moción de censura; si prospera, cambian el presidente y su directiva, y con ellos los objetivos del técnico;
  - **promesas de campaña**: un candidato puede prometer una estrella, un estadio o cambiar de técnico (también al humano). Si gana, intenta cumplir; si no cumple, la afición lo recuerda, como las promesas del técnico (`Commitment`).
- **Las instalaciones atraen**: al elegir club, jugadores y técnicos las tienen en cuenta como un factor más. Pesan sobre todo para los veteranos y para quien viene de un club grande; el dinero, el papel y el proyecto siguen mandando.
- **Qué quiere cada dueño** (uno o una mezcla):
  - *ganar a toda costa*: gasta mucho, es impaciente y cambia rápido de técnico;
  - *competir por los títulos*: quiere estar arriba de forma sostenida, con proyecto y sin hipotecar el club;
  - *negocio y beneficio*: compra barato, vende caro y cuida las cuentas (los fondos suelen ser así);
  - *prestigio o imagen*: el club como escaparate de un país, una empresa o una persona (fichajes con nombre, estadio espectacular);
  - *comunidad e identidad*: socios o dueños locales; cantera, precios populares y estabilidad.
- **La ciudad como socia del estadio**, con sus condiciones:
  - alquiler y uso compartido (con otro club o con conciertos);
  - una parte de las entradas a precio popular;
  - política: unas elecciones municipales pueden cambiar o retirar el acuerdo;
  - licencias y plazos: la ciudad da los permisos y puede retrasar un estadio nuevo o pedir cambios.
- **Estadio fuera de su sitio**: un estadio nuevo puede estar en otro barrio o en otra ciudad. La reacción de la afición depende de lo lejos y de adónde: un estadio mejor y bien comunicado en la misma ciudad puede alegrarla; irse lejos o a otra ciudad la enfada y pesa durante años. Puede ganar aficionados en la zona nueva y perder los del barrio de siempre.

**1. Instalaciones (estado v9)**
- `world.infra[clubId]`: una ficha por instalación, con:
  - **nivel** 0–3 (0 = no existe);
  - **calidad** 0–1;
  - **estado** 0–1, que baja sin mantenimiento;
  - **personal**: el que necesita y el que paga el club;
  - **capacidad y utilización**: cuánto da de sí y cuánto se usa.
- Cuatro categorías:
  - **comercial**: estadio (aforo y confort), palcos VIP, tienda del estadio, museo;
  - **deportiva**: campos de entrenamiento, gimnasio, centro de análisis;
  - **médica y científica**: centro médico, recuperación, ciencia del deporte;
  - **formación**: campos de cantera, residencia, escuela.
- Los tres números de hoy pasan a ser **derivados** de las instalaciones (función pura, no campo guardado), así que desarrollo, lesiones y cantera siguen funcionando igual.
- Migración v8 → v9: reparte cada número de hoy en niveles y calidades equivalentes. Test: los valores derivados quedan a ±0,05 de los de antes.

**2. Dependencias**
- Ejemplos:
  - gimnasio → centro médico ≥ 1;
  - residencia → campos de cantera ≥ 1 y entrenadores de cantera;
  - palcos VIP → aforo suficiente;
  - museo → historia (títulos o exjugadores históricos);
  - centro de análisis → departamento de análisis (6A).
- Una dependencia sin cubrir **no bloquea**: baja el rendimiento de la instalación (dial en `config/infra.ts`). La UI lo dice en palabras («el gimnasio rinde a medias sin un buen centro médico»).

**3. Obras**
- Un proyecto tiene coste, duración en meses, molestias (el estadio en obras pierde aforo) y financiación: caja, deuda o propietario.
- Flujo híbrido (§11.8): el técnico propone y prioriza, la directiva aprueba según su identidad y sus cuentas, se construye y se inaugura.
- El técnico humano solo fija prioridades; el club decide qué construye y cuándo. La IA decide igual: según la identidad de su directiva, sus finanzas y sus huecos.
- Solo se aprueba una obra cuya proyección recupera el coste: en dinero (aforo, tienda, palcos) o en rendimiento deportivo (lesiones evitadas, valor de los canteranos, desarrollo), que la directiva valora como un fichaje.
- La ejecución puede fallar, con azar de su propio stream: retrasos, sobrecostes y una demanda real distinta de la proyectada. Cada desvío queda registrado con su causa.
- Estadio: ampliación por fases, estadio nuevo (en el mismo sitio, en otro barrio o en otra ciudad, con estadio compartido o alquilado mientras dura la obra) o estadio municipal, con la ciudad como socia. Mudarse mueve aficionados: se ganan en la zona nueva y se pierden en la de siempre.

**4. Retornos: se pagan salvo que todo vaya mal**
- Horizontes:
  - **corto** (meses): tienda y palcos;
  - **medio** (años): aforo y gimnasio;
  - **largo** (5 o más años): cantera y residencia.
- El retorno depende del uso real y el mantenimiento se paga siempre. En el papel toda obra se paga en su horizonte; en la ejecución puede fallar por sobrecostes, retrasos, menos demanda de la prevista, un descenso o una crisis. Un estadio grande que no se llena solo da gastos.
- Se guarda la proyección con la que se aprobó. Al terminar el horizonte se compara con lo real y queda la causa del desvío, para la prensa, la directiva y la memoria del club («el estadio nuevo costó un 30 % más y no se llena desde el descenso»).

**5. Infraestructura insuficiente**
- Cuando el club crece (reputación, categoría, Europa) más que sus instalaciones:
  - el aforo pone techo a la taquilla;
  - los fichajes de nivel dudan («instalaciones por debajo de su nivel»);
  - la directiva presiona.
- Un club que baja con un estadio enorme carga con su mantenimiento.

**6. Propietarios**
- `world.owners`: tipos individual, grupo, socios, fondo e institucional.
- Reglas de propiedad por país: socios con regla tipo 50+1, dueños privados, fondos, capital extranjero permitido o no.
- Rasgos: riqueza, paciencia, ambición, horizonte y relación con la directiva. Solo se muestran en palabras (regla 6).
- **Redes de clubes**: un dueño con varios clubes mueve jóvenes entre ellos. Dos clubes del mismo dueño no coinciden en una competición europea (si ambos se clasifican, el peor clasificado cede su plaza).
- Efectos:
  - las **inyecciones de capital** salen del propietario (hoy son azar genérico);
  - un fondo puede comprar con deuda y cargársela al club;
  - hay **compras** de clubes en apuros o infravalorados;
  - hay **conflictos** con la directiva cuando sus objetivos chocan, y pueden acabar en cambio de directiva;
  - en un club de socios, **elecciones** periódicas.
- **Si compran tu club**: objetivos nuevos con margen para demostrar. Si no cumples, el dueño puede traer a su técnico, siempre avisando antes. Los dueños hablan en la prensa.
- **Afición**: quiere al dueño que invierte y gana, y protesta contra el que endeuda, sube entradas o vende estrellas. Lo recuerda años y pesa en el clima del club.
- **Precio de entradas y abonos**: lo fija el dueño o el presidente; con un humano en ese cargo (Fase 9) lo decide él.
- **Leyendas**: un exjugador histórico (`formerPlayers`, 6A) puede presentarse a presidente en un club de socios y volver como técnico de otro club. Su carácter de jugador marca cómo dirige.

**7. Memoria y consecuencias (regla 5)**
- Obras, inauguraciones, retrasos, compras y conflictos dejan:
  - eventos;
  - narrativas para la prensa;
  - recuerdos en la afición (cambiar el nombre del estadio, subir precios) y en la directiva.

**8. UI**
- En **Club**, una sección de instalaciones: tus prioridades, las obras en curso y lo que afecta al equipo, en palabras. La ficha completa (estado, personal, uso, mantenimiento) es del propietario o del presidente; el técnico la ve cuando algo ya afecta al equipo.
- Un panel del propietario: quién es, qué quiere, cómo se lleva con la directiva.
- Textos en los 5 idiomas.

**9. Criterios de aceptación (simulación de 20 temporadas)**
- Cada instalación tiene efectos, costes y dependencias propios (tests unitarios por instalación).
- 0 obras aprobadas con una proyección que no recupera su coste.
- Al menos el 85 % de las obras terminadas recuperan su coste (en dinero o en retorno deportivo) dentro de 1,5 veces su horizonte. Cada una que no lo recupera tiene su causa registrada: sobrecoste, retraso, menos demanda de la prevista, descenso o crisis.
- Sin saturación: como mucho el 25 % de los clubes con una instalación al nivel máximo al cabo de 20 temporadas.
- Entre 1 y 6 compras de clubes por temporada en el mundo. Ningún club recibe del propietario más del doble de sus ingresos en 5 años.
- Las compras siguen su proceso (rumor, negociación, aprobación) y alguna fracasa. Las quiebras con refundación son excepcionales: como mucho 2 en 20 temporadas en el mundo, y ninguna liga cambia de tamaño.
- Ninguna competición europea con dos clubes del mismo dueño. Las reglas de propiedad de cada país se cumplen siempre.
- Leyendas en el banquillo: hay leyendas que triunfan y otras que fracasan; las que no dan la talla salen antes que la media de técnicos. Su capacidad como técnico apenas depende de su nivel como jugador (correlación por debajo de 0,2) y sí de su lectura del juego, liderazgo y profesionalidad.
- Siguen en verde los 17 criterios de la 6A (`sim:economy`) y los de desarrollo (`sim --dev`).
- Determinismo: el hash del mundo de referencia cambia (instalaciones y propietarios generados) y se explica en `world.test.ts`.

**10. Orden de trabajo**
1. Tipos, configuración, generación y migración v9 con los valores derivados.
2. Dependencias, mantenimiento y personal.
3. Obras y flujo de propuesta, para el humano y para la IA.
4. Retornos y efectos: taquilla, lesiones, desarrollo, cantera y atracción de fichajes.
5. Propietarios: reglas por país, inyecciones, compras, redes de clubes, conflictos, elecciones y leyendas como presidentes o técnicos.
6. UI, textos en los 5 idiomas, prensa.
7. Simulación de 20 temporadas, balance, documentación y PR.

### 11.4 Redes sociales, polémica y disciplina (Fase 5)
- **Plataformas ficticias** con nombres genéricos (sin marcas): una red de mensajes cortos, una de fotos, periódicos deportivos, tertulias de radio y TV y foros de aficionados. Con un paquete real se pueden renombrar.
- **Quién publica**, siempre según su perfil y su memoria:
  - jugadores: el suplente con ego publica un indirecto, el polémico da «me gusta» a una crítica contra su técnico o a un rival que lo pretende;
  - aficionados por segmentos, con tendencias y etiquetas;
  - periodistas con línea editorial, fuentes y memoria;
  - técnicos y directivos rivales;
  - **el propio usuario**: lo que publica es una declaración, con compromisos, contradicciones y narrativas (§6).
- **Origen de la polémica**:
  - El motor de partido registra **decisiones dudosas con evidencia**: penalti no pitado, roja al límite, fuera de juego ajustado. Cada una lleva su grado de claridad, y la opinión de cada actor depende de la evidencia y de sus colores. Se puede adelantar al motor en cuanto convenga, porque no cambia resultados.
  - La viralidad depende del jugo del tema, de quién lo dice, de la rivalidad y de la memoria (un árbitro que ya «te perjudicó» antes).
- **Árbitros y comités**:
  - El colectivo arbitral recuerda las críticas: comunicados, tensión con el árbitro aludido y actas más duras. **Nunca arbitraje sesgado a propósito**: el árbitro no pita en tu contra por venganza.
  - El **comité de disciplina** sigue un proceso: acta → expediente → alegaciones del usuario → sanción → recurso. Sanciones posibles: multas, partidos sin banquillo, sanciones a jugadores por publicaciones y cierre parcial del estadio.
  - Toda sanción enlaza los hechos que la causaron.
- **Consecuencias por cargo**:
  - Entrenador: autoridad en el vestuario (afecta a la aceptación de instrucciones), confianza de la directiva y relación con prensa y árbitros.
  - Director deportivo: juicio público de fichajes, filtraciones y presión de representantes.
  - Presidente: ánimo de los socios, patrocinadores, mociones de censura y elecciones.
  - Jugadores: moral, valor de mercado y relaciones.
- **Reglas que se mantienen**:
  - El motor decide quién publica, sobre qué, con qué tono y cuánto se difunde; las plantillas o el LLM opcional solo redactan (regla 4).
  - Todo deja huella (regla 5).
  - Nunca números ocultos en pantalla: «la afición está dividida», no un porcentaje (regla 6).

