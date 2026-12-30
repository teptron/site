# Teptron site

The website of Teptron, a pool on TRON. Visitors rent Energy from the pool, or
hold its token, TEP.

This repository holds the pages and their tests. They are plain HTML, CSS and
ES modules, with no dependencies and no build step: `public/` is served as it is.
The server is not here. Related repositories:

- [teptron/contract](https://github.com/teptron/contract): the smart contracts
- [teptron/node](https://github.com/teptron/node): the TRON node

## Contents

| Path | What it is |
| --- | --- |
| `public/` | the site: `index.html`, `styles.css`, the modules, the icons |
| `public/llms.txt`, `llms-full.txt`, `openapi.json` | the API for programs and AI agents, made of `public/wiki` by `node tools/api-files.mjs`; the server puts the address of the site in place of `https://pool.example` |
| `test/` | the tests, for Node's own test runner |
| `art/` | the picture the icons are made from, and the script that makes them (needs Pillow) |

`app.mjs` holds the state of the page and handles what the visitor does.
`views.mjs` turns the state into one text of HTML, and `morph.mjs` changes on the
screen only what differs from it.

| Modules | What they do |
| --- | --- |
| `api`, `events` | requests to the server; waiting for what changed |
| `parts`, `watch`, `sync` | which part of the page is read again, and when |
| `wallet`, `network`, `sign-in-network` | TronLink, and the check that it is on the site's network |
| `sessions`, `session-flow`, `account-switch` | signing in and out, several accounts in one browser |
| `signing`, `review`, `action-auth`, `signed-actions`, `wallet-actions` | the texts to sign, the review before a signature, what became of what was signed |
| `renewal` | making a running rental longer: its form, its price, what became of it |
| `forms`, `format`, `data`, `tep-value`, `feedback` | input, exact amounts, checks of the server's answers, messages |
| `own-orders`, `operations`, `lists`, `held-rows`, `pages`, `notifications` | orders and the history of operations |
| `wiki`, `wiki/*`, `pool-words` | the Wiki page: questions and answers, the API, the contract; words said in several places |
| `faucet*` | the Test TRX page, only on a private test network |
| `operator*` | the Admin page, only for a session the server calls an administrator's |

## The server

The pages send requests only to the address they were opened at:

- `GET /api/config`: the network, the pool and the token that every POST carries
- `GET /api/session`: whether a session is still open
- `POST /api/rpc`: every read and every action
- `POST /api/events`: held by the server until something changes
- `/node/wallet/getblockbynum`: the first block of the site's own node, read only on
  a private test network when the wallet's network cannot be checked

The session is kept in a cookie that the pages do not read.

## Signatures

The wallet is TronLink. The pages ask it for the address and for signatures; they
never ask for a key, and nothing here handles one.

- **Texts**: a sign-in, an Energy order, the renewal of a rental, a withdrawal from the
  payment balance, the cancelling of an order. The page makes the text of a sign-in itself. The others are
  prepared by the server; the page builds the text again from its fields and refuses
  to pass on one that differs.
- **Transactions**: deposits, minting and redeeming TEP, delegating Energy, claiming
  rewards. The server prepares the transaction, the page shows the terms, the wallet
  signs, and the server sends it. The page refuses a signed transaction whose ID or
  bytes differ from the prepared one. It does not decode the prepared transaction, so
  check in the wallet what you sign.

## Tests

Node 22 or later; nothing to install.

    npm test

## Looking at the pages

Any static server will do:

    python3 -m http.server 8000 --bind 127.0.0.1 --directory public

Without the Teptron server the pages open but have no data: they read nearly
everything by `POST /api/rpc`. The tests run the whole page against made-up answers
(`test/page-fixture.mjs`).

## License

[MIT](LICENSE)
