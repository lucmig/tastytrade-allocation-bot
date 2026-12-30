/**
 * Core allocation bot: spend settled cash on the strategy steps in order.
 */

import { calcTrades } from "./calc-trades.js";
import { createClient, pick, tradableCash } from "./config.js";
import { getMarketDataAsk, isMarketOpen, sleep } from "./market.js";
import { buy } from "./orders.js";

/**
 * Run one allocation cycle against tastytrade.
 *
 * @param {import('./config.js').Settings} settings
 * @param {import('./logger.js').Logger} logger
 * @returns {Promise<void>}
 */
export async function runBot(settings, logger) {
    const dryRun = settings.dryRun;

    try {
        const { clientSecret, refreshToken, accountNumber } = settings.credentials();
        if (!clientSecret || !refreshToken) {
            logger.error("Missing credentials!");
            return;
        }
        if (!accountNumber) {
            logger.error("Missing account number!");
            return;
        }

        logger.info(`=====  ${new Date().toISOString()}  =====`);
        const client = createClient(settings);

        // Force token generation so we fail fast on bad credentials.
        try {
            await client.httpClient.generateAccessToken();
        }
        catch (err) {
            var reason = `${err.response?.data?.error_code}: ${err.response?.data?.error_description}`
            logger.exception(reason, err)
            return
        }
        logger.info("Successfully connected to tastytrade!");

        if (!(await isMarketOpen(client, logger)) && settings.paperTrade !== true) {
            logger.warn("Market is closed. Exiting bot cycle.\n");
            return;
        }

        const account = await client.accountsAndCustomersService.getFullCustomerAccountResource(
            accountNumber,
        );
        const balances = await client.balancesAndPositionsService.getAccountBalanceValues(
            accountNumber,
        );
        const positionsRaw =
            await client.balancesAndPositionsService.getPositionsList(accountNumber);
        const positions = Array.isArray(positionsRaw)
            ? positionsRaw
            : Array.isArray(positionsRaw?.items)
                ? positionsRaw.items
                : [];

        const accountType =
            pick(account, "account-type-name", "accountTypeName", "account-type", "accountType") ??
            "N/A";
        const nlv = Number(
            pick(balances, "net-liquidating-value", "netLiquidatingValue") ?? 0,
        );
        const cash = pick(balances, "cash-balance", "cashBalance", "cash");
        const buyingPower = pick(balances, "equity-buying-power", "equityBuyingPower");
        const settledCash = pick(balances, "cash-settle-balance", "cashSettleBalance");
        const availableCash =
            buyingPower == null || settledCash == null
                ? null
                : Math.min(Number(buyingPower), Number(settledCash));

        logger.info(`Account               : ${accountNumber}`);
        logger.info(`Account Type          : ${accountType}`);
        logger.info(`Net Liquidating Value : $${nlv.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

        if (cash != null) {
            logger.info(
                `Cash Balance          : $${Number(cash).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            );
        } else {
            logger.info("Cash Balance          : N/A");
        }
        if (availableCash != null) {
            logger.info(
                `Cash Settled          : $${Number(availableCash).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            );
        } else {
            logger.info("Cash Settled          : N/A");
        }
        logger.info(
            `Cash Reserved         : $${Number(settings.reservedCash).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        );
        logger.info("=".repeat(50));

        if (availableCash == null) {
            logger.error("Unable to read settled cash. Aborting cycle.");
            return;
        }

        const cashForBuys = tradableCash(availableCash, settings.reservedCash);
        logger.info(
            `Cash For Buys         : $${cashForBuys.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        );
        if (cashForBuys <= 0) {
            logger.info("Settled cash is within the reserve. No buys this cycle.");
            return;
        }

        const assets = settings.assets;
        if (assets.length === 0) {
            logger.warn("No assets configured in the strategy");
            return;
        }

        const quoted = new Map();
        for (const asset of assets) {
            const key = `${asset.type}:${asset.symbol}`;
            if (!quoted.has(key)) {
                try {
                    const ask = await getMarketDataAsk(client, asset.symbol, asset.type);
                    // Reserve a little above the ask so a market fill can land
                    // slightly higher without spending past settled cash.
                    quoted.set(key, ask * 1.01);
                } catch (err) {
                    logger.error(`Quote failed for ${asset.symbol}: ${err.message}`);
                    quoted.set(key, 0);
                }
                await sleep(500); // avoid rate limits
            }
            asset.currentPrice = quoted.get(key);
        }

        const trades = calcTrades({
            assets,
            positions,
            availableCash: cashForBuys,
            logger,
        });
        await executeBuys(client, accountNumber, trades, dryRun, logger);
    } catch (err) {
        logger.exception("Bot cycle failed", err);
    } finally {
        // logger.info("-".repeat(50));
        // logger.info("\n");
    }
}

/**
 * @param {import('@tastytrade/api').default} client
 * @param {string} accountNumber
 * @param {import('./calc-trades.js').Trade[]} trades
 * @param {boolean} dryRun
 * @param {import('./logger.js').Logger} logger
 */
async function executeBuys(client, accountNumber, trades, dryRun, logger) {
    for (const asset of mergeTrades(trades)) {
        logger.info(asset.symbol);
        logger.info("-".repeat(50));
        logger.info(`Current Weight        : ${(asset.currentWeight * 100).toFixed(2)}%`);
        logger.info(`Current Position      : ${asset.units}`);
        logger.info(`Target Position       : ${asset.target}`);
        logger.info(`Current Price         : $${Number(asset.currentPrice).toFixed(2)}`);
        logger.info(`Target Weight         : ${(asset.targetWeight * 100).toFixed(2)}%`);
        logger.info(`Buy Units             : ${asset.buyUnits}`);
        logger.info("=".repeat(50));
        try {
            await buy(client, accountNumber, asset, { dryRun, logger });
        } catch (err) {
            logger.error(`Continuing with later buys after ${asset.symbol} failed`);
        }
    }
}

/**
 * Combine buys for the same symbol so a later additive step becomes one order.
 *
 * @param {import('./calc-trades.js').Trade[]} trades
 * @returns {import('./calc-trades.js').Trade[]}
 */
function mergeTrades(trades) {
    /** @type {Map<string, import('./calc-trades.js').Trade>} */
    const bySymbol = new Map();
    for (const trade of trades) {
        const existing = bySymbol.get(trade.symbol);
        if (!existing) {
            bySymbol.set(trade.symbol, { ...trade });
            continue;
        }
        existing.buyUnits += trade.buyUnits;
        existing.target += trade.target;
    }
    return [...bySymbol.values()];
}
