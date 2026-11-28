# Revisión de partidas

Analizador de partidas de chess.com tipo *game review*, 100 % en el navegador: https://troprog.github.io/chess-analyzer/

**Revisión de una partida**
- Stockfish 17.1 (WASM) evalúa cada posición y clasifica cada jugada: brillante, gran jugada, mejor, excelente, buena, teoría, imprecisión, error, oportunidad perdida, error grave.
- Curva de evaluación, barra de evaluación, mejor jugada con flecha, precisión por jugador y relato automático (momentos clave, fases, reloj, consejo).
- Explorador: toca o arrastra piezas para probar otras jugadas; el motor califica tu alternativa y muestra en una tabla las 4 mejores líneas de cada posición. Suma la evaluación en la nube y la tablebase de Lichess cuando están disponibles.
- Descarga de las jugadas en CSV o Excel.

**Historial**
- Descarga todo tu historial de la API pública de chess.com (o importa PGN) y lo guarda en el navegador.
- Filtros por ritmo, color y período; agrupación por año, mes o semana.
- Rating, resultados, rendimiento, precisión (chess.com y Stockfish), aperturas (tabla y gráficos), cómo ganas y pierdes, rival, día y hora.
- Análisis masivo con Stockfish: reparto de jugadas, precisión por fase, tipos de error, efecto del reloj y tus errores más caros para repasar.
- Exporta a Excel (3 hojas) y CSV.

**Análisis en la nube (GitHub Actions)**
- `.github/workflows/analizar.yml` corre cada noche (y a mano desde Actions → «Analizar partidas» → Run workflow): baja las partidas nuevas de chess.com, las analiza con Stockfish nativo usando la misma lógica del sitio (`tools/analyze.mjs` + `core.js`) y guarda los resultados en la rama `datos`.
- `.github/workflows/pages.yml` publica el sitio junto con `data/` (la rama `datos`) en GitHub Pages.
- El sitio lee `data/<usuario>/index.json`, `sums-AAAA-MM.json` (resúmenes para el historial) y `ev-AAAA-MM.json` (evaluaciones para la revisión).

Sitio estático sin servidor ni claves. El motor va en `sf.js` + `sf-wasm-1..3.bin` (se reensambla en el navegador), con unpkg como respaldo.

Créditos: [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3), [chess.js](https://github.com/jhlywa/chess.js) (BSD-2), piezas cburnett (CC BY-SA 3.0), aperturas [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0), evaluación en la nube y tablebase de [Lichess](https://lichess.org).
