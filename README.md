# Revisión de partidas

Analizador de partidas de chess.com tipo *game review*, 100 % en el navegador.

- Trae tus partidas desde la API pública de chess.com (todo el historial, mes a mes).
- Stockfish 17.1 (WASM) evalúa cada posición y clasifica cada jugada: brillante, gran jugada, mejor, excelente, buena, teoría, imprecisión, error, oportunidad perdida, error grave.
- Gráfico de evaluación por partida, barra de evaluación, mejor jugada sugerida y precisión por jugador.
- También acepta PGN pegado o un archivo .pgn con muchas partidas.

Sitio estático: no necesita servidor ni claves. Se publica con GitHub Pages (Settings → Pages → Deploy from a branch → `main` / root). El motor Stockfish se carga desde jsDelivr (`stockfish@17.1.0`); si existe una carpeta `engine/` con `sf.js` y `sf.wasm`, usa esos archivos primero.

Créditos: [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3), [chess.js](https://github.com/jhlywa/chess.js) (BSD-2), piezas cburnett (CC BY-SA 3.0), aperturas [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0).
