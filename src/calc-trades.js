/**
 * Turn cash, positions, and the strategy into the buys to execute.
 */

import { pick } from "./config.js";

/**
 * @typedef {import('./config.js').Asset} Trade
 */

/**
 * Build the list of buys for one cycle.
 *
 * `assets` must already have `currentPrice` set. Positions supply the held
 * units. One step is rebalanced by weight. Several steps are filled in order:
 * a later step is bought only after every earlier step has reached its target
 * units. A symbol that appears again in a later step is additive: that step's
 * target is extra units on top of the units earlier steps already required.
 * The return value is only the assets whose `buyUnits` is greater than zero.
 *
 * @param {{
 *   assets: import('./config.js').Asset[],
 *   positions: object[],
 *   availableCash: number,
 *   logger: import('./logger.js').Logger,
 * }} input
 * @returns {Trade[]}
 */
export function calcTrades({ assets, positions, availableCash, logger }) {
    const targetUnits = assets.reduce((acc, asset) => acc + asset.target, 0);

    for (const asset of assets) {
        asset.targetWeight = targetUnits ? asset.target / targetUnits : 0;

        const position = positions.find((item) => pick(item, "symbol") === asset.symbol);
        asset.units = position ? Number(pick(position, "quantity") ?? 0) : 0;
    }

    const totalUnits = uniqueHeldUnits(assets);
    for (const asset of assets) {
        asset.totalUnits = totalUnits;
    }

    const steps = [...new Set(assets.map((asset) => asset.step))].sort((a, b) => a - b);
    if (steps.length > 1) {
        fillSteps(assets, steps, availableCash, logger);
        applyFillWeights(assets);
    } else {
        planBuys(assets, totalUnits, availableCash, logger);
    }

    const trades = [];
    const boughtSymbols = new Set();
    for (const asset of assets) {
        if (asset.buyUnits > 0) {
            trades.push(asset);
            boughtSymbols.add(asset.symbol);
        }
    }

    const logged = new Set();
    for (const asset of assets) {
        if (boughtSymbols.has(asset.symbol) || logged.has(asset.symbol)) continue;
        logged.add(asset.symbol);
        logger.info(asset.symbol);
        logger.info("-".repeat(50));
        logger.info("No BUY order");
        logger.info("-".repeat(50));
    }
    return trades;
}

/**
 * Buy each step up to its target units before spending cash on the next step.
 *
 * @param {import('./config.js').Asset[]} assets
 * @param {number[]} steps
 * @param {number} availableCash
 * @param {import('./logger.js').Logger} logger
 */
function fillSteps(assets, steps, availableCash, logger) {
    let cash = availableCash;

    for (const step of steps) {
        const stepAssets = assets.filter((asset) => asset.step === step);
        let filled = false;

        while (!filled) {
            let madeProgress = false;
            filled = true;

            for (const asset of stepAssets) {
                const held = heldUnits(assets, asset.symbol);
                const required = cumulativeTarget(assets, asset.symbol, step);
                if (held >= required) continue;
                filled = false;

                if (!(asset.currentPrice > 0)) {
                    if (asset.buyUnits === 0) {
                        logger.info(`No usable price to buy ${asset.symbol}`);
                    }
                } else if (cash > asset.currentPrice) {
                    asset.buyUnits += 1;
                    cash -= Number(asset.currentPrice);
                    madeProgress = true;
                } else if (asset.buyUnits === 0) {
                    logger.info(`Not enough cash to buy ${asset.symbol}`);
                }
            }

            if (filled) break;
            if (!madeProgress) return;
        }
    }
}

/**
 * Held units counted once per symbol. A later step may repeat the same symbol.
 *
 * @param {import('./config.js').Asset[]} assets
 * @returns {number}
 */
function uniqueHeldUnits(assets) {
    const seen = new Set();
    let total = 0;
    for (const asset of assets) {
        if (seen.has(asset.symbol)) continue;
        seen.add(asset.symbol);
        total += asset.units;
    }
    return total;
}

/**
 * Record each symbol's weight after the planned step fills.
 *
 * @param {import('./config.js').Asset[]} assets
 */
function applyFillWeights(assets) {
    const plannedTotal = uniqueHeldUnits(assets) + assets.reduce((sum, asset) => sum + asset.buyUnits, 0);
    for (const asset of assets) {
        asset.currentWeight = plannedTotal > 0 ? heldUnits(assets, asset.symbol) / plannedTotal : 0;
    }
}

/**
 * Units already held plus units already planned for this symbol.
 *
 * @param {import('./config.js').Asset[]} assets
 * @param {string} symbol
 */
function heldUnits(assets, symbol) {
    const rows = assets.filter((asset) => asset.symbol === symbol);
    const units = rows[0]?.units ?? 0;
    const planned = rows.reduce((sum, asset) => sum + asset.buyUnits, 0);
    return units + planned;
}

/**
 * Units required for a symbol through `step`, including every earlier step.
 *
 * @param {import('./config.js').Asset[]} assets
 * @param {string} symbol
 * @param {number} step
 */
function cumulativeTarget(assets, symbol, step) {
    return assets
        .filter((asset) => asset.symbol === symbol && asset.step <= step)
        .reduce((sum, asset) => sum + asset.target, 0);
}

/**
 * Greedily allocate settled cash to underweight sleeves one unit at a time.
 *
 * @param {import('./config.js').Asset[]} stepAssets
 * @param {number} totalUnits
 * @param {number} availableCash
 * @param {import('./logger.js').Logger} logger
 */
export function planBuys(stepAssets, totalUnits, availableCash, logger) {
    let outOfFunds = false;
    let cash = availableCash;
    let newTotalUnits = totalUnits;

    while (!outOfFunds) {
        let madeProgress = false;
        for (const asset of stepAssets) {
            const weight = newTotalUnits > 0 ? (asset.units + asset.buyUnits) / newTotalUnits : 0;
            asset.currentWeight = weight;

            if (weight <= asset.targetWeight && cash > asset.currentPrice) {
                asset.buyUnits += 1;
                cash -= Number(asset.currentPrice);
                newTotalUnits += 1;
                madeProgress = true;
            } else if (weight <= asset.targetWeight && cash <= asset.currentPrice) {
                if (asset.buyUnits === 0) {
                    logger.info(`Not enough cash to buy ${asset.symbol}`);
                }
                outOfFunds = true;
            }
        }

        if (!madeProgress) break;
    }
}
