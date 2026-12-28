# The Hilbr Board

A notice board on the chain, and the first app outside Hilbr's own pages. Anybody writes on it; coins given to a post go to its writer at once.
It is small on purpose: a contract, one HTML file, no server, no library. Not audited, for test networks.

- `src/lib.rs`, `about.txt`: the contract, made from `contracts/template`. `./build.sh` writes `board.wasm`. It asks for the time, so it needs a
  chain of protocol 6.
- `index.html`: the app. It can lie on any web server, or be opened as a file. It talks to one Hilbr node.

## Try it

    qchain deploy --from alice --wasm apps/board/board.wasm --name board      # prints the contract's address
    python3 -m http.server 8000 --directory apps/board

and open `http://127.0.0.1:8000/#node=http://127.0.0.1:8080&board=<address>`.

## How an app uses the chain

**Reading** is a question to any node, free and without a wallet: `POST /api/view` with `{contract, method, input}`; `input` and the answer are hex.

**Changing something** is asked of the reader's wallet with a link:

    <node>/wallet#call-<contract>-<method>-<input as hex>-<coins>

The wallet opens, shows the contract, the values by name if the contract describes itself (`contracts/ABOUT.md`), the coins and the fee, and says that
another page asked for it. Only its owner can sign. The app never sees a key, and is not told the owner's address. It learns what happened by looking at
the chain, as this one does. Open the link in a window with a name (`window.open(url, 'hilbr-wallet')`): the wallet then stays unlocked for the next one.

For whoever writes a wallet instead: until the first transaction of an address is in a block, each one has to bring the public key with it.

## What it was built to find out

`tests/board_ui.py` uses it like people, and like pages that mean harm; `tests/board_load.mjs` lets thousands of calls come at the same moment and compares
every coin and every post. The results are in `docs/BENCHMARKS.md`, the bug they found in `docs/AUDIT_PREP.md`, F80.
