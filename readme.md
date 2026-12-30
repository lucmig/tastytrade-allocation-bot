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
| `TASTY_CLIENT_SECRET` | | Live OAuth client secret. |
| `TASTY_REFRESH_TOKEN` | | Live OAuth refresh token. |
| `TASTY_ACCOUNT_NUMBER` | | Live account number. |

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
        { "symbol": "JEPQ", "type": "Equity", "target": 7000 },
        { "symbol": "VOO", "type": "Equity", "target": 1000 }
      ]
    },
    {
      "step": 2,
      "assets": [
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
