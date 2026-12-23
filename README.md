# Chess Analyser

Review your Chess.com and Lichess games with Stockfish 19, running in your own browser.

- Load games by username, or import PGN files
- Move ratings, accuracy, evaluation graph and best lines
- Try your own moves, retry mistakes, or play a position out against Stockfish
- Reviews are stored in your browser

## Run it locally

Needs [Node.js](https://nodejs.org) 18 or newer.

    npm install
    npm start

Then open http://localhost:4173. On Windows you can double-click `start.bat` instead.

## Hosting

`render.yaml` sets up a static site on Render. Any static host works if it sends these headers, which Stockfish needs to use more than one CPU thread:

    Cross-Origin-Opener-Policy: same-origin
    Cross-Origin-Embedder-Policy: require-corp

## Credits

- [Stockfish](https://github.com/official-stockfish/Stockfish), built for browsers by [stockfish.js](https://github.com/nmrugg/stockfish.js) (GPLv3)
- [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause), [Lichess openings](https://github.com/lichess-org/chess-openings) (CC0)
- Pieces by Colin M.L. Burnett (GPLv2+), [Lucide](https://lucide.dev) icons (ISC), [Inter](https://rsms.me/inter/) (OFL)

Accuracy and winning chances use the formulas Lichess publishes. Licensed under GPLv3.
