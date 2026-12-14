# Integridad causal de la Fase 6C.1

Generado con `npm run sim:causality -- --seasons=20 --seed=123 --out=docs/balance/fase6c1.md`. Semilla 123, 20 temporadas, motor rápido.
Un técnico humano da órdenes por la bandeja de sesión (con un doble envío a propósito), juega un partido en directo por temporada, guarda y carga a mitad de temporada y, si lo echan, busca trabajo. Al cerrar cada temporada se valida todo el registro.

| T | Hechos | Causa development.retirementReview | Causa economy.daily | Causa media.awards | Causa request | Causa schedule | Causa season.rollover | Causa social.daily | Comandos (acum.) | Rechazados (acum.) | seq máx. en un día | Directo | Carga | Incumplimientos | s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|
| 2026 | 3212 | 1001 | 625 | 0 | 32 | 46 | 1442 | 66 | 32 | 0 | 1583 | 0-5 (órdenes bloqueadas) | ✔ | 0 | 35 |
| 2027 | 4500 | 1018 | 1382 | 6 | 30 | 40 | 2012 | 12 | 62 | 0 | 2160 | 3-0 (órdenes bloqueadas) | ✔ | 0 | 38 |
| 2028 | 5610 | 1094 | 1851 | 6 | 30 | 47 | 2563 | 19 | 92 | 0 | 2711 | 0-2 (órdenes bloqueadas) | ✔ | 0 | 37 |
| 2029 | 6941 | 1245 | 2304 | 6 | 30 | 44 | 3298 | 14 | 122 | 0 | 3462 | 3-0 (órdenes bloqueadas) | ✔ | 0 | 42 |
| 2030 | 8170 | 1391 | 2911 | 6 | 33 | 45 | 3734 | 50 | 155 | 0 | 3872 | 2-0 (órdenes bloqueadas) | ✔ | 0 | 47 |
| 2031 | 8281 | 1408 | 3204 | 7 | 30 | 40 | 3523 | 69 | 185 | 0 | 3681 | 2-2 (órdenes bloqueadas) | ✔ | 0 | 46 |
| 2032 | 8128 | 1514 | 3013 | 7 | 30 | 46 | 3507 | 11 | 215 | 0 | 3662 | 0-1 (órdenes bloqueadas) | ✔ | 0 | 50 |
| 2033 | 7926 | 1544 | 2830 | 6 | 30 | 44 | 3449 | 23 | 245 | 0 | 3609 | 2-1 (órdenes bloqueadas) | ✔ | 0 | 49 |
| 2034 | 7780 | 1477 | 2759 | 6 | 30 | 45 | 3435 | 28 | 275 | 0 | 3588 | 1-5 (órdenes bloqueadas) | ✔ | 0 | 54 |
| 2035 | 7498 | 1262 | 2804 | 7 | 30 | 40 | 3318 | 37 | 305 | 0 | 3475 | 1-0 (órdenes bloqueadas) | ✔ | 0 | 65 |
| 2036 | 7310 | 1122 | 2848 | 6 | 30 | 46 | 3226 | 32 | 335 | 0 | 3378 | 1-1 (órdenes bloqueadas) | ✔ | 0 | 66 |
| 2037 | 6922 | 905 | 2779 | 6 | 30 | 44 | 3116 | 42 | 365 | 0 | 3242 | 3-1 (órdenes bloqueadas) | ✔ | 0 | 79 |
| 2038 | 6551 | 676 | 2890 | 7 | 30 | 45 | 2863 | 40 | 395 | 0 | 2995 | 3-2 (órdenes bloqueadas) | ✔ | 0 | 63 |
| 2039 | 6525 | 633 | 2916 | 6 | 30 | 40 | 2870 | 30 | 425 | 0 | 2988 | 2-3 (órdenes bloqueadas) | ✔ | 0 | 69 |
| 2040 | 6610 | 626 | 3020 | 6 | 30 | 46 | 2856 | 26 | 455 | 0 | 2989 | 0-1 (órdenes bloqueadas) | ✔ | 0 | 64 |
| 2041 | 6904 | 815 | 2985 | 6 | 30 | 44 | 2987 | 37 | 485 | 0 | 3127 | 2-1 (órdenes bloqueadas) | ✔ | 0 | 62 |
| 2042 | 6919 | 759 | 2997 | 7 | 30 | 46 | 3045 | 35 | 515 | 0 | 3173 | 2-2 (órdenes bloqueadas) | ✔ | 0 | 68 |
| 2043 | 7024 | 857 | 3050 | 6 | 30 | 40 | 3000 | 41 | 545 | 0 | 3139 | 2-0 (órdenes bloqueadas) | ✔ | 0 | 67 |
| 2044 | 7111 | 897 | 2918 | 6 | 35 | 46 | 3169 | 40 | 580 | 0 | 3309 | 2-1 (órdenes bloqueadas) | ✔ | 0 | 72 |
| 2045 | 7501 | 1118 | 3089 | 6 | 30 | 44 | 3162 | 52 | 610 | 0 | 3304 | 2-1 (órdenes bloqueadas) | ✔ | 0 | 83 |

Tiempo total 1155 s. Hash final `8181bd05d417951d`.

## Criterios

- ✔ V-CO-1 / V-CG-1: ningún incumplimiento CG/CO al cerrar cada temporada: 0 incumplimientos
- ✔ Cada temporada tuvo su partido en directo y las órdenes se bloquearon mientras tanto: 0-5 (órdenes bloqueadas) · 3-0 (órdenes bloqueadas) · 0-2 (órdenes bloqueadas) · 3-0 (órdenes bloqueadas) · 2-0 (órdenes bloqueadas) · 2-2 (órdenes bloqueadas) · 0-1 (órdenes bloqueadas) · 2-1 (órdenes bloqueadas) · 1-5 (órdenes bloqueadas) · 1-0 (órdenes bloqueadas) · 1-1 (órdenes bloqueadas) · 3-1 (órdenes bloqueadas) · 3-2 (órdenes bloqueadas) · 2-3 (órdenes bloqueadas) · 0-1 (órdenes bloqueadas) · 2-1 (órdenes bloqueadas) · 2-2 (órdenes bloqueadas) · 2-0 (órdenes bloqueadas) · 2-1 (órdenes bloqueadas) · 2-1 (órdenes bloqueadas)
- ✔ Guardar y cargar no cambia el mundo (hash idéntico): 20/20
- ✔ Los dobles envíos devolvieron la respuesta guardada sin aplicar nada: 338 repetidos, 0 conflictos
- ✔ Sin entregas diferidas olvidadas (no hay suscriptores en la 6C.1): 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0

## Manifiestos con la sonda (V-MAN)

`npm run sim:causality -- --seasons=2 --seed=123 --manifests`: la misma partida con el mundo envuelto
en la sonda de accesos durante dos temporadas completas (premios, retiradas, directo, asistente).

- ✔ 0 accesos al estado fuera de los manifiestos.
- ✔ Mismos criterios de causalidad, directo, guardado e idempotencia que arriba.
- Hash final `8499760f99b63079`, el mismo sin y con el cambio que mete la preparación del directo en
  su paso del calendario: el mundo no cambia.
