/**
 * Vitest coverage for greedy buy-planning (`planBuys`).
 *
 * The planner walks assets in order, adding one share at a time while
 * `(units + buyUnits) / newTotalUnits <= targetWeight` and cash > price.
 * Each planned share also increments `newTotalUnits`. When the running
 * total is 0, weight is treated as 0 so every sleeve is funded round-robin
 * until cash runs out or a sleeve moves above its target weight.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { planBuys } from "./calc-trades.js";
import { createAsset } from "./config.js";

/** @returns {import('./logger.js').Logger} */
function createLogger() {
    return {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        exception: vi.fn(),
    };
}

/**
 * @param {Array<{ symbol: string, target: number, units?: number, currentPrice: number, targetWeight: number }>} specs
 */
function assetsFrom(specs) {
    return specs.map((s) =>
        createAsset({
            symbol: s.symbol,
            target: s.target,
            units: s.units ?? 0,
            currentPrice: s.currentPrice,
            targetWeight: s.targetWeight,
        }),
    );
}

/**
 * @param {import('./config.js').Asset[]} assets
 * @returns {number}
 */
function totalUnitsOf(assets) {
    return assets.reduce((sum, a) => sum + a.units, 0);
}

/**
 * @param {import('./config.js').Asset[]} assets
 * @returns {Record<string, number>}
 */
function buyMap(assets) {
    return Object.fromEntries(assets.map((a) => [a.symbol, a.buyUnits]));
}

/**
 * @param {import('./config.js').Asset[]} assets
 * @returns {number}
 */
function totalSpend(assets) {
    return assets.reduce((sum, a) => sum + a.buyUnits * a.currentPrice, 0);
}

describe("planBuys", () => {
    /** @type {ReturnType<typeof createLogger>} */
    let logger;

    beforeEach(() => {
        logger = createLogger();
    });

    describe("single asset", () => {
        it("buys nothing when cash is zero", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 100, units: 0, currentPrice: 10, targetWeight: 1 },
            ]);

            planBuys(assets, totalUnitsOf(assets), 0, logger);

            expect(buyMap(assets)).toEqual({ A: 0 });
            expect(totalSpend(assets)).toBe(0);
        });

        it("buys nothing when cash is exactly the price (strict > required)", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 100, units: 0, currentPrice: 25, targetWeight: 1 },
            ]);

            planBuys(assets, totalUnitsOf(assets), 25, logger);

            expect(buyMap(assets)).toEqual({ A: 0 });
            expect(logger.info).toHaveBeenCalledWith("Not enough cash to buy A");
        });

        it("buys nothing when cash is below the price", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 100, units: 0, currentPrice: 50, targetWeight: 1 },
            ]);

            planBuys(assets, totalUnitsOf(assets), 10, logger);

            expect(buyMap(assets)).toEqual({ A: 0 });
        });

        it("with empty portfolio (totalUnits=0) spends until cash is exhausted", () => {
            // weight stays 0 forever when totalUnits is 0, so buys continue while cash > price
            const assets = assetsFrom([
                { symbol: "A", target: 100, units: 0, currentPrice: 10, targetWeight: 1 },
            ]);
            const cash = 45;

            planBuys(assets, 0, cash, logger);

            // 4 shares * $10 = $40; remaining $5 cannot buy another share
            expect(buyMap(assets)).toEqual({ A: 4 });
            expect(totalSpend(assets)).toBe(40);
            expect(totalSpend(assets)).toBeLessThanOrEqual(cash);
        });

        it("with holdings, buys only until target weight is reached", () => {
            // Start: 2 of 10 shares, target 50%. Each buy grows the book:
            // 8/16 = 0.5 still buys, then 9/17 > 0.5 stops. That is 7 buys.
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 2, currentPrice: 10, targetWeight: 0.5 },
            ]);
            const totalUnits = 10;

            planBuys(assets, totalUnits, 10_000, logger);

            expect(buyMap(assets)).toEqual({ A: 7 });
            expect((2 + 6) / (totalUnits + 6)).toBeLessThanOrEqual(0.5);
            expect((2 + assets[0].buyUnits) / (totalUnits + assets[0].buyUnits)).toBeGreaterThan(0.5);
        });

        it("buys one more share when already at target weight", () => {
            // 5/10 = 0.5, and the planner buys while weight <= target.
            // One share later the book is 6/11, which is over 50%.
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 5, currentPrice: 10, targetWeight: 0.5 },
            ]);
            const totalUnits = 10;

            planBuys(assets, totalUnits, 10_000, logger);

            expect(buyMap(assets)).toEqual({ A: 1 });
            expect((5 + assets[0].buyUnits) / (totalUnits + assets[0].buyUnits)).toBeGreaterThan(0.5);
        });

        it("does not buy when overweight", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 8, currentPrice: 10, targetWeight: 0.5 },
            ]);

            planBuys(assets, 10, 10_000, logger);

            expect(buyMap(assets)).toEqual({ A: 0 });
        });
    });

    describe("two assets", () => {
        it("funds only the underweight sleeve when the other is at target", () => {
            // totalUnits=10; A units=0 target 50%; B units=10 target 50%
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 0, currentPrice: 10, targetWeight: 0.5 },
                { symbol: "B", target: 50, units: 10, currentPrice: 10, targetWeight: 0.5 },
            ]);
            const totalUnits = totalUnitsOf(assets);

            planBuys(assets, totalUnits, 25, logger);

            // need buyUnits so buyUnits/10 >= 0.5 → 5 shares, but cash 25 only buys 2
            expect(assets[0].buyUnits).toBeGreaterThanOrEqual(1);
            expect(assets[0].buyUnits).toBe(2);
            expect(assets[1].buyUnits).toBe(0);
            expect(totalSpend(assets)).toBeLessThanOrEqual(25);
        });

        it("splits cash round-robin across two empty underweight sleeves", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 0, currentPrice: 10, targetWeight: 0.5 },
                { symbol: "B", target: 50, units: 0, currentPrice: 10, targetWeight: 0.5 },
            ]);
            // totalUnits=0 → weight always 0 → spend while cash > price (strict)
            // cash 50 → buys while cash is 50,40,30,20 then stops at 10 (10 > 10 is false)
            const cash = 50;

            planBuys(assets, 0, cash, logger);

            // A,B,A,B → 4 shares * $10 = $40; leftover equals one share price
            expect(assets[0].buyUnits + assets[1].buyUnits).toBe(4);
            expect(buyMap(assets)).toEqual({ A: 2, B: 2 });
            expect(totalSpend(assets)).toBe(40);
            expect(cash - totalSpend(assets)).toBeLessThanOrEqual(10);
        });

        it("prefers the first affordable underweight asset when cash is tight", () => {
            const assets = assetsFrom([
                { symbol: "CHEAP", target: 50, units: 0, currentPrice: 5, targetWeight: 0.5 },
                { symbol: "PRICEY", target: 50, units: 0, currentPrice: 40, targetWeight: 0.5 },
            ]);
            const cash = 20;

            planBuys(assets, 0, cash, logger);

            expect(assets[0].buyUnits).toBeGreaterThanOrEqual(1);
            expect(totalSpend(assets)).toBeLessThanOrEqual(cash);
            expect(
                assets[0].buyUnits * 5 + assets[1].buyUnits * 40,
            ).toBeLessThanOrEqual(cash);
        });

        it("stops without buying either when both prices exceed cash", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 0, currentPrice: 100, targetWeight: 0.5 },
                { symbol: "B", target: 50, units: 0, currentPrice: 100, targetWeight: 0.5 },
            ]);

            planBuys(assets, 0, 50, logger);

            expect(buyMap(assets)).toEqual({ A: 0, B: 0 });
        });

        it("with holdings, funds the underweight sleeve and then the diluted sleeve", () => {
            // Complete book of 100: A 30 / B 70, both targeting 50%.
            // A stays underweight until B is diluted to 50%. Then both buy.
            // cash 50 buys while cash > 1, so 49 shares, leftover 1.
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 30, currentPrice: 1, targetWeight: 0.5 },
                { symbol: "B", target: 50, units: 70, currentPrice: 1, targetWeight: 0.5 },
            ]);
            const totalUnits = 100;
            const cash = 50;

            planBuys(assets, totalUnits, cash, logger);

            expect(buyMap(assets)).toEqual({ A: 44, B: 5 });
            expect(totalSpend(assets)).toBeLessThanOrEqual(cash);
            const endTotal = totalUnits + assets[0].buyUnits + assets[1].buyUnits;
            expect((30 + assets[0].buyUnits) / endTotal).toBeCloseTo(0.5, 2);
            expect((70 + assets[1].buyUnits) / endTotal).toBeCloseTo(0.5, 2);
        });
    });

    describe("three assets", () => {
        it("allocates round-robin with empty portfolio and modest cash", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 40, units: 0, currentPrice: 10, targetWeight: 0.4 },
                { symbol: "B", target: 30, units: 0, currentPrice: 10, targetWeight: 0.3 },
                { symbol: "C", target: 30, units: 0, currentPrice: 10, targetWeight: 0.3 },
            ]);
            // cash 70, price 10: buy while cash > 10 → 6 shares, leftover 10
            const cash = 70;

            planBuys(assets, 0, cash, logger);

            // Order: A B C A B C
            expect(buyMap(assets)).toEqual({ A: 2, B: 2, C: 2 });
            expect(totalSpend(assets)).toBe(60);
        });

        it("skips an overweight sleeve and funds sleeves at or under target", () => {
            // Complete book of 100: A 50% vs target 40% (overweight),
            // B 20% vs 30%, C 30% vs 30%. cash 20 buys 19 shares.
            const assets = assetsFrom([
                { symbol: "A", target: 40, units: 50, currentPrice: 1, targetWeight: 0.4 },
                { symbol: "B", target: 30, units: 20, currentPrice: 1, targetWeight: 0.3 },
                { symbol: "C", target: 30, units: 30, currentPrice: 1, targetWeight: 0.3 },
            ]);
            const totalUnits = 100;
            const cash = 20;

            planBuys(assets, totalUnits, cash, logger);

            expect(buyMap(assets)).toEqual({ A: 0, B: 13, C: 6 });
            expect(totalSpend(assets)).toBeLessThanOrEqual(cash);
        });

        it("with limited cash only partially funds the first underweight sleeves", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 40, units: 0, currentPrice: 20, targetWeight: 0.4 },
                { symbol: "B", target: 30, units: 0, currentPrice: 20, targetWeight: 0.3 },
                { symbol: "C", target: 30, units: 0, currentPrice: 20, targetWeight: 0.3 },
            ]);
            const cash = 50; // only two shares

            planBuys(assets, 0, cash, logger);

            expect(
                assets[0].buyUnits + assets[1].buyUnits + assets[2].buyUnits,
            ).toBe(2);
            expect(buyMap(assets)).toEqual({ A: 1, B: 1, C: 0 });
            expect(totalSpend(assets)).toBe(40);
        });

        it("handles mixed prices without overspending", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 0, currentPrice: 7, targetWeight: 0.5 },
                { symbol: "B", target: 30, units: 0, currentPrice: 13, targetWeight: 0.3 },
                { symbol: "C", target: 20, units: 0, currentPrice: 3, targetWeight: 0.2 },
            ]);
            const cash = 100;

            planBuys(assets, 0, cash, logger);

            expect(totalSpend(assets)).toBeLessThanOrEqual(cash);
            expect(totalSpend(assets)).toBeGreaterThan(0);

            // A sleeve that is already over its target is skipped even if
            // leftover cash could buy it. Leftover cash must not cover any
            // sleeve that is still at or under its target.
            const endTotal = assets.reduce((sum, a) => sum + a.buyUnits, 0);
            const leftover = cash - totalSpend(assets);
            for (const asset of assets) {
                const weight = (asset.units + asset.buyUnits) / endTotal;
                if (weight <= asset.targetWeight) {
                    expect(leftover).toBeLessThanOrEqual(asset.currentPrice);
                }
            }
        });
    });

    describe("many assets", () => {
        it("scales to five equal sleeves with empty book", () => {
            const assets = assetsFrom(
                ["A", "B", "C", "D", "E"].map((symbol) => ({
                    symbol,
                    target: 20,
                    units: 0,
                    currentPrice: 10,
                    targetWeight: 0.2,
                })),
            );
            // cash 100, price 10: buy while cash > 10 → 9 shares (leftover 10)
            // Round 1: all five; round 2: A B C D then E sees cash=10 and stops
            const cash = 100;

            planBuys(assets, 0, cash, logger);

            expect(buyMap(assets)).toEqual({ A: 2, B: 2, C: 2, D: 2, E: 1 });
            expect(totalSpend(assets)).toBe(90);
        });

        it("funds a subset of underweight sleeves among five holdings", () => {
            // totalUnits=100; equal 20% targets
            // holdings: 25, 25, 20, 15, 15. S0 and S1 are overweight.
            // S2 is at target, so it still buys. cash 6 buys 5 shares.
            const holdings = [25, 25, 20, 15, 15];
            const assets = assetsFrom(
                holdings.map((units, i) => ({
                    symbol: `S${i}`,
                    target: 20,
                    units,
                    currentPrice: 1,
                    targetWeight: 0.2,
                })),
            );
            const totalUnits = 100;
            const cash = 6;

            planBuys(assets, totalUnits, cash, logger);

            expect(buyMap(assets)).toEqual({
                S0: 0,
                S1: 0,
                S2: 1,
                S3: 2,
                S4: 2,
            });
            expect(totalSpend(assets)).toBeLessThanOrEqual(cash);
        });

        it("with tiny cash relative to many assets buys at most one of the first affordable", () => {
            const assets = assetsFrom(
                Array.from({ length: 8 }, (_, i) => ({
                    symbol: `S${i}`,
                    target: 1,
                    units: 0,
                    currentPrice: 15,
                    targetWeight: 1 / 8,
                })),
            );
            const cash = 20; // only one share

            planBuys(assets, 0, cash, logger);

            const buys = assets.map((a) => a.buyUnits);
            expect(buys.reduce((a, b) => a + b, 0)).toBe(1);
            expect(buys[0]).toBe(1);
            expect(buys.slice(1).every((b) => b === 0)).toBe(true);
        });
    });

    describe("cash edge cases", () => {
        it("handles fractional leftover cash", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 100, units: 0, currentPrice: 10.5, targetWeight: 1 },
            ]);
            const cash = 32; // 3 * 10.5 = 31.5

            planBuys(assets, 0, cash, logger);

            expect(assets[0].buyUnits).toBe(3);
            expect(totalSpend(assets)).toBeCloseTo(31.5);
            expect(cash - totalSpend(assets)).toBeLessThanOrEqual(10.5);
        });

        it("never spends more than available cash across multi-asset rounds", () => {
            const scenarios = [
                {
                    cash: 1,
                    assets: assetsFrom([
                        { symbol: "A", target: 50, units: 0, currentPrice: 10, targetWeight: 0.5 },
                        { symbol: "B", target: 50, units: 0, currentPrice: 10, targetWeight: 0.5 },
                    ]),
                },
                {
                    cash: 33,
                    assets: assetsFrom([
                        { symbol: "A", target: 40, units: 0, currentPrice: 7, targetWeight: 0.4 },
                        { symbol: "B", target: 30, units: 0, currentPrice: 11, targetWeight: 0.3 },
                        { symbol: "C", target: 30, units: 0, currentPrice: 5, targetWeight: 0.3 },
                    ]),
                },
                {
                    cash: 999,
                    assets: assetsFrom(
                        Array.from({ length: 6 }, (_, i) => ({
                            symbol: `X${i}`,
                            target: 10,
                            units: 0,
                            currentPrice: 12 + i,
                            targetWeight: 1 / 6,
                        })),
                    ),
                },
            ];

            for (const { cash, assets } of scenarios) {
                planBuys(assets, 0, cash, createLogger());
                expect(totalSpend(assets)).toBeLessThanOrEqual(cash);
            }
        });

        it("leaves buyUnits at zero for all assets when list is empty", () => {
            const assets = [];
            planBuys(assets, 0, 1000, logger);
            expect(assets).toEqual([]);
        });
    });

    describe("weight progress with holdings", () => {
        it("updates currentWeight on each asset during planning", () => {
            const assets = assetsFrom([
                { symbol: "A", target: 50, units: 0, currentPrice: 1, targetWeight: 0.5 },
                { symbol: "B", target: 50, units: 10, currentPrice: 1, targetWeight: 0.5 },
            ]);
            const totalUnits = 10;
            // cash 5 buys 4 shares of A. B stays overweight at 10/14.
            const cash = 5;

            planBuys(assets, totalUnits, cash, logger);

            const endTotal = totalUnits + assets[0].buyUnits + assets[1].buyUnits;
            expect(buyMap(assets)).toEqual({ A: 4, B: 0 });
            expect(assets[0].currentWeight).toBeCloseTo((0 + assets[0].buyUnits) / endTotal);
            expect(assets[1].currentWeight).toBeCloseTo((10 + assets[1].buyUnits) / endTotal);
        });
    });
});
