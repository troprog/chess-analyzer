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

**Rivales**
- Carga otro usuario de chess.com y lo compara contigo: perfiles y ratings actuales, tabla comparativa (puntos, rendimiento, precisión por fase, errores por partida, cómo gana y pierde cada uno), curva de rating de los dos y aperturas de cada uno con blancas y con negras.
- Cara a cara: busca todas las partidas entre los dos (en los datos de ambos), con marcador, racha, puntos por ritmo y color, precisión de cada uno en las partidas analizadas y la lista para abrir cada partida en la Revisión.
- Usa lo guardado en el sitio y baja de chess.com solo lo que falta; todo queda en el navegador, igual que el Historial.

**Jugadores guardados en el sitio (`jugadores.json`)**
- `principal`: tu usuario; Stockfish analiza todo su historial.
- `rivales`: lista de usuarios (por ejemplo `["rival1", "rival2"]`, o `{"usuario": "rival1", "meses": 12}` para cambiar su ventana). Se guardan todas sus partidas y Stockfish analiza solo los últimos `meses_rivales` meses (24 por defecto; 0 = todo).
- `max_rivales`: tope de rivales que se procesan (10 por defecto), para no llenar las horas de Actions ni el tamaño del sitio.
- Al cambiar el archivo en `main`, el análisis en la nube corre solo; después sigue cada noche.
- Botón «Guardar rival» (pestaña Rivales, cuando el rival no está guardado): abre un issue en GitHub titulado `Guardar rival: usuario`. Al enviarlo, `.github/workflows/guardar-rival.yml` (con `tools/guardar-rival.mjs`) revisa que el usuario exista en chess.com y que quede cupo, lo agrega a `rivales`, lanza el análisis y cierra el issue con la respuesta. Solo atiende issues abiertos por el dueño del repositorio.

**Análisis en la nube (GitHub Actions)**
- `.github/workflows/analizar.yml` corre cada noche (y a mano desde Actions → «Analizar partidas» → Run workflow, y al cambiar `jugadores.json`): para cada jugador baja las partidas nuevas de chess.com, las analiza con Stockfish nativo usando la misma lógica del sitio (`tools/analyze.mjs` + `core.js`) y guarda los resultados en la rama `datos`. El principal va primero en cada lote: si una noche no alcanza el tiempo, lo que queda pendiente es de los rivales y sigue la noche siguiente.
- `.github/workflows/pages.yml` publica el sitio junto con `data/` (la rama `datos`) en GitHub Pages.
- Cada jugador queda ordenado en su carpeta `data/<usuario>/`: `index.json`, `games-AAAA-MM.json` (lista de partidas del mes), `sums-AAAA-MM.json` (resúmenes para el historial), `ev-AAAA-MM.json` (evaluaciones para la revisión), `profile.json` y `stats.json` (perfil y ratings de chess.com). `data/index.json` lista los jugadores guardados.

Sitio estático sin servidor ni claves. El motor va en `sf.js` + `sf-wasm-1..3.bin` (se reensambla en el navegador), con unpkg como respaldo.

Créditos: [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3), [chess.js](https://github.com/jhlywa/chess.js) (BSD-2), piezas cburnett (CC BY-SA 3.0), aperturas [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0), evaluación en la nube y tablebase de [Lichess](https://lichess.org).
