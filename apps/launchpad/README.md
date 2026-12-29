# Hilbr Launch

Anybody makes a token with one signature, and everybody can buy and sell it from that moment. Two contracts and one HTML file: no server, no library.
Not audited, for test networks. A token made here is worth what the next one pays for it, and most such tokens end at nothing.

| | |
|---|---|
| `contracts/examples/launch` | The token. It follows QTS-1, and it is its own market. |
| `contracts/examples/launchpad` | The list of them, with their names, words and pictures. It holds no coins and has no owner. |
| `index.html` | The app. It can lie on any web server, or be opened as a file. |

## The rules

- 1,000,000,000 of each, never more. **All of them lie in the market at the start.** Whoever made the token gets none, and buys like everybody else.
- **Nobody can take the market's coins out**, because there is no method for it: no owner, no switch, no later step in which the coins are moved.
- The price is coins times tokens, as at `exchange`, counted as if 30,000 coins were there already. So all of it is "worth" 30,000 coins at the first purchase.
- 1 % of each trade is the fee. Half is for the maker, half stays in the market for all who hold the token. Nobody else gets a part.
- A purchase in the first minute pays up to 50 % more, less each second. That stays in the market. It takes the gain from programs that buy it all at once.

What it does not stop: one person buying with many addresses, the first buyers selling to the later ones, and tokens with a copied name (the app marks those that
came later). The numbers are at the top of `contracts/examples/launch/src/lib.rs`; other numbers are another code, which wallets and the app have to be told.

## Try it (a network of protocol 6)

    qchain deploy --from alice --wasm contracts/build/launchpad.wasm --name pad      # prints the address of the list
    python3 -m http.server 8000 --directory apps/launchpad

and open `http://127.0.0.1:8000/#node=http://127.0.0.1:8080&pad=<address>`.

## How it keeps honest

- **The code of each token is compared** with the one the app knows (`CODES` in `index.html`), and that nobody can replace it. The list itself takes any
  contract, since a contract cannot see another one's code. Whatever is something else is counted, not shown.
- **What a token is called is checked by the launchpad**, when the token is made, and cannot be changed later. It is not in the token's own code, because each trade
  pays for every byte of that. So a token is only shown by the launchpad it is on. Tokens of v0.40.0 keep their texts themselves, and the app still reads them there.
- **The app cannot bring code of its own.** It asks the wallet with `<node>/wallet#launch-<launchpad>-<symbol and name>-<words>-<picture>` (the last three as
  hex), and the wallet puts the contract on the chain that it has in its own list. Trades are asked for as in `apps/board/README.md`; the wallet shows them in whole tokens.
- Pictures are stored on the chain, at most 4,096 bytes; the app makes them small. They come out as PNG, JPEG or WebP and nothing else.

`src/launch_tests.rs` compares 700 random steps with a second way of counting. `tests/launchpad_ui.py` uses the pages, also dishonestly. `tests/launchpad_load.mjs` lets
thousands trade one token at the same moment and works out each trade again. Results: `docs/BENCHMARKS.md`.
