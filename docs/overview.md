# Overview

The allocation bot buys shares toward the unit targets in a strategy file. Each run reads that file, checks the account, and spends settled cash on the earliest unfinished step. It places market buy-to-open orders. It does not sell.

A cycle loads every step. Step 1 is filled first, then step 2, and so on. A symbol that appears again in a later step is additive: that step's target is extra shares on top of the shares earlier steps already required. Inside a step the planner buys one share at a time, round-robin, while cash can cover the ask. `RESERVED_CASH` is left on the account; only settled cash above that reserve is spent. The default reserve is `0`.

Live trading skips the cycle when the NYSE equity session is closed. Paper trading (`ALLOCATION_PAPER_TRADE`, default on) dry-runs the orders instead.

## Source

`src/index.js` is the CLI. Commander reads `--strategy`, `--forever`, and `--interval`. Default strategy is `strategy.example.json`. A one-shot run calls `runBot` once. `--forever` runs once immediately, then reloads settings and runs again every interval hours. A cycle still in progress skips the next interval. SIGINT and SIGTERM stop the scheduler.

`src/bot.js` is one allocation cycle. It checks credentials, connects, reads the NYSE session, account, balances, and positions, then quotes each symbol in the strategy. Spendable cash is the lesser of equity buying power and settled cash, minus `RESERVED_CASH`. It calls `calcTrades` with that cash, the positions, and every strategy asset, then sends the returned trades to `executeBuys`.

`src/calc-trades.js` applies the positions and returns only the assets whose `buyUnits` is greater than zero. One step is rebalanced by `planBuys`. Several steps are filled in order, and a later step is bought only after every earlier step has reached its target units.

`src/config.js` loads settings and the strategy. It validates instrument types, builds asset records, creates the tastytrade client (production or sandbox, OAuth scopes `read` and `trade`), and reads live or sandbox credentials from the environment. `pick` and `unwrap` normalize API payloads that may use kebab-case or camelCase.

`src/market.js` asks tastytrade whether the equity session is open, fetches a quote (ask, then mark, last, or mid), and provides `sleep` so quote requests stay under the rate limit.

`src/orders.js` builds a Day market buy-to-open payload with kebab-case keys, submits it as a dry-run or a live order, and logs size, cost, remaining buying power, and the new weight. `formatApiError` turns tastytrade/axios errors into a single log line.

`src/logger.js` writes timestamped lines to stdout or stderr and appends the same lines to a file. The path comes from an explicit argument, then `ALLOCATION_LOG_FILE`, then `allocation.log` in the working directory. Missing parent directories are created.

## Tests

`src/config.test.js` covers instrument-type validation, strategy loading, and reserved cash.

`src/calc-trades.test.js` covers multi-step fills, including additive units for a repeated symbol.

`src/plan-buys.test.js` covers the single-step weight planner in `calc-trades.js`.

`src/orders.test.js` covers the market-buy payload and API error formatting.

`vitest.config.js` re-exports `vite.config.js`, which also holds the Vitest include path.

## Strategy and environment

`strategy.example.json` is a short three-step sample of the strategy shape: a `steps` array, each step holding `assets` with `symbol`, `type`, and `target`. Personal strategy files stay local and are not part of the repo.

`.env.example` lists the live and sandbox OAuth fields plus `ALLOCATION_SANDBOX`, `ALLOCATION_PAPER_TRADE`, `RESERVED_CASH`, and optional `ALLOCATION_LOG_FILE`. The runtime loads credentials with `dotenv`. The daemon reads them from `~/.config/bot-allocation/.env`.

## Build and package

`package.json` names the package, the `allocation` bin, and the scripts: `dev` runs `src/index.js`, `build` runs Vite, `test` runs Vitest.

`package-lock.json` pins the dependency tree.

`vite.config.js` builds `src/` into `dist/` as ES modules for Node 20, leaves runtime dependencies external, adds a shebang to `dist/index.js`, and writes source maps. `dist/` is the build output the installed copy runs.

## Daemon

`daemons/install.sh` builds this repo, copies `dist/` and `strategies/` into `~/bin/bot-allocation`, installs production dependencies there, and writes the wrapper `~/bin/bot-allocation/bin/bot-allocation`. On first install it copies `.env` to `~/.config/bot-allocation/` and an existing project log to `~/logs/allocation.log`. It does not enable or start the unit.

`daemons/bot-allocation.service` is the user systemd unit. It runs the installed wrapper with `--forever` against a local strategy file, loads `~/.config/bot-allocation/.env`, and writes `~/logs/allocation.log`. The live unit is `~/.config/systemd/user/bot-allocation.service`.

## Other files

`Dockerfile` builds a Node 24 image that installs production dependencies, copies the Vite `dist/` output, and starts the bot with `--forever`. `.dockerignore` keeps credentials, logs, and personal strategy files out of the build context.

`.github/workflows/docker.yml` builds that image on GitHub Actions and publishes it to `ghcr.io/lucmig/tastytrade-allocation-bot` as `latest` and as the version in `package.json` (currently `0.1.0`). `compose.yaml` pulls the same public image and mounts a local `.env` and log directory.

`readme.md` covers setup, CLI flags, environment variables, Docker, and a pointer to the strategy shape.

`.gitignore` keeps logs, `node_modules`, and other generated files out of git. `.env` is a local credentials file and is not part of the source tree documentation.
