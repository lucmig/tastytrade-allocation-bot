<p align="left">
  <a href="https://tastytrade.com/">
    <img style="display: block;-webkit-user-select: none;margin: auto;background-color: hsl(0, 0%, 90%);transition: background-color 300ms;"
      src="https://images.contentstack.io/v3/assets/blt7dc2e3d4a7071563/blt59980ff796b3e36a/690ba1ce72ff6e5da3bd4b02/seo-tasty_(1).png"
      alt="tastytrade"
      width="280"
      align="left"
    />
  </a>
</p>
<p>&nbsp;</p>

<br clear="left" />

# Allocation bot

[![GHCR](https://img.shields.io/badge/ghcr.io-tastytrade--allocation--bot-blue)](https://github.com/lucmig/tastytrade-allocation-bot/pkgs/container/tastytrade-allocation-bot)

This bot buys shares in a [tastytrade](https://tastytrade.com/) account according to a written plan. It is meant for accumulation: cash arrives from deposits or dividends, and the bot spends that cash on the next shares the plan still needs.

It only buys. It does not sell, trim, or move money between positions. If a holding is already large enough, the bot leaves it alone.

A strategy file is a list of steps. Each step names a few symbols and the number of shares that step wants. The bot fills step 1 first, then step 2, and so on. A later step starts only after every earlier step has reached its share counts.

Some symbols can appear again in a later step. Those later targets are extra shares. If step 1 asks for 100 JEPQ and a later step asks for 50 more JEPQ, the account needs 150 JEPQ before that later step is complete.

The public sample is [`strategy.example.json`](strategy.example.json). A private plan stays outside the repo and is passed with `--strategy`.

When cash is only enough for part of a step, the bot buys one share at a time and rotates through the names in that step that are still short. The next cycle continues from the new share counts. When every step is full, a cycle places no orders, even if cash is sitting in the account.

## What one cycle does

1. Signs in to tastytrade with the OAuth credentials in the environment.
2. Stops if the US equity market is closed, unless paper trading is on.
3. Reads settled cash, buying power, and current positions.
4. Sets aside `RESERVED_CASH` if that amount is configured. Only cash above the reserve is available to buy. The default reserve is `0`, so all spendable cash can be used.
5. Looks up a recent price for each symbol in the plan.
6. Works out the buys that fill the earliest unfinished step, then any later steps the leftover cash can start.
7. Sends market buy orders for those shares. Paper trading dry-runs the same orders and does not change the account.

Spendable cash is the lesser of equity buying power and settled cash. Unsettled deposits and unsettled dividends wait until they settle. The installed service checks about once an hour.

## What the bot leaves untouched

- Shares already held above a step’s target stay as they are.
- Cash inside `RESERVED_CASH` stays in the account for a later withdrawal. After a withdrawal, new dividends can build that cash back up to the reserve before buying resumes.
- A symbol the broker will not open, such as a closing-only restriction, is logged as a failed order. Later buys in the same cycle still go out.

## Setup

```bash
npm install
cp .env.example .env
# edit .env with OAuth credentials
npm run build
```

Paper trading is on by default. Set `ALLOCATION_PAPER_TRADE=false` only when you want live orders.

## Run

```bash
npm start
# or from source
node src/index.js --strategy strategy.example.json
node src/index.js --forever true --interval 1
```

A one-shot run does a single cycle. `--forever` runs once immediately, then again every interval hours.

## Docker

A public image is published to [GitHub Container Registry](https://github.com/lucmig/tastytrade-allocation-bot/pkgs/container/tastytrade-allocation-bot) on every push to `main`. Hosting is free for a public GitHub repo. Tags follow `package.json` (`0.1.0`, `0.1`) plus `latest`.

```bash
docker pull ghcr.io/lucmig/tastytrade-allocation-bot:0.1.0
docker pull ghcr.io/lucmig/tastytrade-allocation-bot:latest
```

That is the image to run on a home server or anywhere else. Credentials and a private plan stay on the host; they are not in the image.

To build locally instead:

```bash
docker build -t tastytrade-allocation-bot .
```

### Environment file

Create a `.env` next to the repo, or copy the sample and fill in the blanks:

```bash
cp .env.example .env
```

Live paper-trading sample:

```bash
# Live account
TASTY_CLIENT_SECRET=your_live_client_secret
TASTY_REFRESH_TOKEN=your_live_refresh_token
TASTY_ACCOUNT_NUMBER=your_live_account_number

ALLOCATION_SANDBOX=false
ALLOCATION_PAPER_TRADE=true
RESERVED_CASH=0
ALLOCATION_LOG_FILE=/app/logs/allocation.log
```

Live orders use the same file with paper trading turned off:

```bash
ALLOCATION_SANDBOX=false
ALLOCATION_PAPER_TRADE=false
```

Sandbox sample:

```bash
TASTY_CLIENT_SECRET_SANDBOX=your_sandbox_client_secret
TASTY_REFRESH_TOKEN_SANDBOX=your_sandbox_refresh_token
TASTY_ACCOUNT_NUMBER_SANDBOX=your_sandbox_account_number

ALLOCATION_SANDBOX=true
ALLOCATION_PAPER_TRADE=true
RESERVED_CASH=0
ALLOCATION_LOG_FILE=/app/logs/allocation.log
```

The bot needs the client secret, refresh token, and account number for the environment you select. `ALLOCATION_PAPER_TRADE` defaults to `true` if it is missing, so live buys happen only when it is set to `false`. Keep `.env` on the host and pass it with `--env-file`. Do not copy it into the image.

### Usage

One paper-trading cycle against the sample strategy:

```bash
docker run --rm --env-file .env \
  ghcr.io/lucmig/tastytrade-allocation-bot:latest --forever false
```

Keep the container running and check once an hour:

```bash
docker run -d --name allocation-bot --restart unless-stopped --env-file .env \
  -v "$PWD/logs:/app/logs" \
  ghcr.io/lucmig/tastytrade-allocation-bot:latest
```

Or use the compose file in this repo:

```bash
docker compose up -d
```

Follow the logs, then stop the container:

```bash
docker logs -f allocation-bot
docker stop allocation-bot
```

Run a private plan by mounting the file and pointing `STRATEGY` at the path inside the container:

```bash
docker run -d --name allocation-bot --restart unless-stopped --env-file .env \
  -e STRATEGY=/strategy/strategy.json \
  -v "$PWD/strategies/strategy.json:/strategy/strategy.json:ro" \
  -v "$PWD/logs:/app/logs" \
  ghcr.io/lucmig/tastytrade-allocation-bot:latest
```

Change the interval, or run a single live cycle, by adding CLI flags after the image name:

```bash
docker run --rm --env-file .env \
  ghcr.io/lucmig/tastytrade-allocation-bot:latest --forever true --interval 2

docker run --rm --env-file .env \
  -e STRATEGY=/strategy/strategy.json \
  -v "$PWD/strategies/strategy.json:/strategy/strategy.json:ro" \
  ghcr.io/lucmig/tastytrade-allocation-bot:latest --forever false
```

The image already starts with `--forever --interval 1`. Extra flags after the image name replace those defaults.

The first published package on GHCR is private until you open **Packages → tastytrade-allocation-bot → Package settings → Change visibility → Public**. Do that once after the first successful Actions run.

## CLI

| Option | Description |
|--------|-------------|
| `-s, --strategy <path>` | Strategy JSON file. Default is `strategy.example.json`. |
| `-f, --forever [enabled]` | Keep running on a schedule (`true` / `false`, or the flag alone). |
| `-i, --interval <hours>` | Hours between cycles when `--forever` is on. Default is `1`. |

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `ALLOCATION_SANDBOX` | `false` | Use the sandbox API and sandbox credentials. |
| `ALLOCATION_PAPER_TRADE` | `true` | Dry-run orders. Set to `false` for live buys. |
| `RESERVED_CASH` | `0` | Cash left on the account. The bot spends only settled cash above this amount. |
| `ALLOCATION_LOG_FILE` | `allocation.log` | Log file path. |
| `STRATEGY` | `strategy.example.json` | Strategy file path. The Docker image defaults to `/app/strategy.example.json`. |
| `TASTY_CLIENT_SECRET` | | Live OAuth client secret. Required unless sandbox mode is on. |
| `TASTY_REFRESH_TOKEN` | | Live OAuth refresh token. Required unless sandbox mode is on. |
| `TASTY_ACCOUNT_NUMBER` | | Live account number. Required unless sandbox mode is on. |
| `TASTY_CLIENT_SECRET_SANDBOX` | | Sandbox OAuth client secret. |
| `TASTY_REFRESH_TOKEN_SANDBOX` | | Sandbox OAuth refresh token. |
| `TASTY_ACCOUNT_NUMBER_SANDBOX` | | Sandbox account number. |

Sandbox credentials use the `_SANDBOX` suffix. `ALLOCATION_STEP` is still read from the environment, and the live cycle fills every step in the strategy file.

The installed service reads credentials from `~/.config/bot-allocation/.env` and writes `~/logs/allocation.log`.

## Strategy

A strategy file is a `steps` array. Each step has a number and a list of assets. Each asset needs `symbol`, `type`, and `target`. `target` is a share count, not a dollar amount or a percent.

```json
{
  "steps": [
    {
      "step": 1,
      "assets": [
        { "symbol": "JEPQ", "type": "Equity", "target": 7000 }
      ]
    },
    {
      "step": 2,
      "assets": [
        { "symbol": "VOO", "type": "Equity", "target": 500 },
        { "symbol": "SGOV", "type": "Equity", "target": 500 }
      ]
    },
    {
      "step": 3,
      "assets": [
        { "symbol": "JEPQ", "type": "Equity", "target": 2000 },
        { "symbol": "ARKK", "type": "Equity", "target": 2000 }
      ]
    }
  ]
}
```

See [`strategy.example.json`](strategy.example.json) for that sample. Keep any personal plan in a local file that is not committed.

## Docs

- [`docs/overview.md`](docs/overview.md) — what each file contains and what the code in it does

## License

MIT
