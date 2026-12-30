import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { calcTrades } from "./calc-trades.js";
import { createAsset, loadStrategy } from "./config.js";

function createLogger() {
    return {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        exception: vi.fn(),
    };
}

/** @type {string[]} */
const tempDirs = [];

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) rmSync(dir, { recursive: true, force: true });
    }
});

/**
 * @param {unknown} data
 * @returns {string}
 */
function writeStrategy(data) {
    const dir = mkdtempSync(join(tmpdir(), "allocation-strategy-"));
    tempDirs.push(dir);
    const path = join(dir, "strategy.json");
    writeFileSync(path, JSON.stringify(data), "utf8");
    return path;
}

const MULTI_STEP_STRATEGY = {
    steps: [
        {
            step: 1,
            assets: [
                { symbol: "JEPQ", type: "Equity", target: 3 },
                { symbol: "VOO", type: "Equity", target: 2 },
            ],
        },
        {
            step: 2,
            assets: [{ symbol: "ARKK", type: "Equity", target: 4 }],
        },
    ],
};

/**
 * @param {unknown} strategy
 * @param {Record<string, number>} prices
 */
function loadPricedStrategy(strategy, prices) {
    const assets = loadStrategy(writeStrategy(strategy));
    for (const asset of assets) {
        asset.currentPrice = prices[asset.symbol];
    }
    return assets;
}

describe("calcTrades", () => {
    it("returns only the buys after applying positions and cash", () => {
        const assets = [
            createAsset({ symbol: "A", target: 50, currentPrice: 10 }),
            createAsset({ symbol: "B", target: 50, currentPrice: 10 }),
        ];
        const positions = [{ symbol: "B", quantity: 10 }];

        const trades = calcTrades({
            assets,
            positions,
            availableCash: 25,
            logger: createLogger(),
        });

        expect(assets[1].units).toBe(10);
        expect(trades.map((trade) => trade.symbol)).toEqual(["A"]);
        expect(trades[0].buyUnits).toBeGreaterThan(0);
        expect(assets[1].buyUnits).toBe(0);
    });

    it("completes step 1 and partially fills step 2", () => {
        const prices = { JEPQ: 10, VOO: 10, ARKK: 10 };
        const assets = loadPricedStrategy(MULTI_STEP_STRATEGY, prices);
        // Step 1 costs 50. The remaining cash buys 2 of the 4 ARKK shares.
        const availableCash = 80;

        const trades = calcTrades({
            assets,
            positions: [],
            availableCash,
            logger: createLogger(),
        });

        const bySymbol = Object.fromEntries(assets.map((asset) => [asset.symbol, asset]));
        expect(bySymbol.JEPQ.units + bySymbol.JEPQ.buyUnits).toBe(3);
        expect(bySymbol.VOO.units + bySymbol.VOO.buyUnits).toBe(2);
        expect(bySymbol.ARKK.units + bySymbol.ARKK.buyUnits).toBe(2);
        expect(bySymbol.ARKK.buyUnits).toBeLessThan(bySymbol.ARKK.target);

        expect(trades.map((trade) => trade.symbol)).toEqual(["JEPQ", "VOO", "ARKK"]);
        const spent = trades.reduce(
            (sum, trade) => sum + trade.buyUnits * trade.currentPrice,
            0,
        );
        expect(spent).toBe(70);
    });

    it("finishes step 2 and more than half-fills additive step 3", () => {
        const strategy = {
            steps: [
                {
                    step: 1,
                    assets: [
                        { symbol: "AAA", type: "Equity", target: 10 },
                        { symbol: "BBB", type: "Equity", target: 10 },
                        { symbol: "CCC", type: "Equity", target: 10 },
                    ],
                },
                {
                    step: 2,
                    assets: [
                        { symbol: "DDD", type: "Equity", target: 8 },
                        { symbol: "EEE", type: "Equity", target: 8 },
                        { symbol: "FFF", type: "Equity", target: 8 },
                    ],
                },
                {
                    step: 3,
                    assets: [
                        { symbol: "AAA", type: "Equity", target: 20 },
                        { symbol: "BBB", type: "Equity", target: 6 },
                        { symbol: "GGG", type: "Equity", target: 10 },
                    ],
                },
            ],
        };
        const prices = { AAA: 10, BBB: 10, CCC: 10, DDD: 10, EEE: 10, FFF: 10, GGG: 10 };
        const assets = loadPricedStrategy(strategy, prices);
        // Step 1 is already held. Step 2 still needs 18 shares ($180).
        // The leftover $200 buys 19 of the 36 shares step 3 still requires.
        const positions = [
            { symbol: "AAA", quantity: 10 },
            { symbol: "BBB", quantity: 10 },
            { symbol: "CCC", quantity: 10 },
            { symbol: "DDD", quantity: 4 },
            { symbol: "EEE", quantity: 2 },
            { symbol: "FFF", quantity: 0 },
        ];
        const availableCash = 380;

        calcTrades({
            assets,
            positions,
            availableCash,
            logger: createLogger(),
        });

        const step = (n, symbol) =>
            assets.find((asset) => asset.step === n && asset.symbol === symbol);

        expect(step(1, "AAA").buyUnits).toBe(0);
        expect(step(1, "BBB").buyUnits).toBe(0);
        expect(step(1, "CCC").buyUnits).toBe(0);

        expect(step(2, "DDD").units + step(2, "DDD").buyUnits).toBe(8);
        expect(step(2, "EEE").units + step(2, "EEE").buyUnits).toBe(8);
        expect(step(2, "FFF").units + step(2, "FFF").buyUnits).toBe(8);

        // Step 3 targets are extra units. AAA already holds the 10 from step 1,
        // and completing step 3 still requires 20 more AAA.
        const step3Bought =
            step(3, "AAA").buyUnits + step(3, "BBB").buyUnits + step(3, "GGG").buyUnits;
        const step3Needed = 20 + 6 + 10;
        expect(step3Bought).toBeGreaterThan(step3Needed / 2);
        expect(step3Bought).toBeLessThan(step3Needed);
        expect(step(3, "AAA").units + step(3, "AAA").buyUnits).toBeLessThan(10 + 20);
        expect(step(3, "AAA").buyUnits).toBeGreaterThan(0);
    });

    it("counts a repeated symbol once and buys the later step's extra units", () => {
        const strategy = {
            steps: [
                {
                    step: 1,
                    assets: [{ symbol: "JEPQ", type: "Equity", target: 2 }],
                },
                {
                    step: 7,
                    assets: [{ symbol: "JEPQ", type: "Equity", target: 3 }],
                },
            ],
        };
        const assets = loadPricedStrategy(strategy, { JEPQ: 10 });
        const logger = createLogger();

        const trades = calcTrades({
            assets,
            positions: [{ symbol: "JEPQ", quantity: 2 }],
            availableCash: 25,
            logger,
        });

        expect(assets[0].totalUnits).toBe(2);
        expect(assets[1].totalUnits).toBe(2);
        expect(assets[0].buyUnits).toBe(0);
        expect(assets[1].buyUnits).toBe(2);
        expect(assets[0].units + assets[0].buyUnits + assets[1].buyUnits).toBe(4);
        expect(trades.map((trade) => trade.step)).toEqual([7]);
        expect(logger.info).not.toHaveBeenCalledWith("No BUY order");
    });

    it("does not buy a symbol whose price is missing", () => {
        const assets = loadPricedStrategy(MULTI_STEP_STRATEGY, { JEPQ: 10, VOO: 0, ARKK: 10 });
        const logger = createLogger();

        calcTrades({
            assets,
            positions: [],
            availableCash: 100,
            logger,
        });

        const bySymbol = Object.fromEntries(assets.map((asset) => [asset.symbol, asset]));
        expect(bySymbol.JEPQ.buyUnits).toBe(3);
        expect(bySymbol.VOO.buyUnits).toBe(0);
        expect(bySymbol.ARKK.buyUnits).toBe(0);
        expect(logger.info).toHaveBeenCalledWith("No usable price to buy VOO");
    });
});
