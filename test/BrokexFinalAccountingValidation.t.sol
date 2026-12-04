// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SimEngine} from "./sim/SimEngine.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @title BrokexFinalAccountingValidationTest
/// @notice Targeted quantitative validation suite investigating:
///         1. Interest accrual path dependency (fixed APR & dynamic utilization curve, 6 schedules over exact 365 days)
///            plus permissionless external accrual griefing impact.
///         2. Aave V4 rounding drift over 100,000 consecutive deposit/withdraw/rebalance/yield operations.
///         3. ERC-4626 small-capital (50-100 USDC & tiny deposits) adversarial security suite.
contract BrokexFinalAccountingValidationTest is SimEngine {
    uint256 internal constant ONE_YEAR = 365 days; // 31,536,000 seconds

    // =========================================================================
    // 1. INTEREST ACCRUAL PATH DEPENDENCY (FIXED APR & DYNAMIC UTILIZATION)
    // =========================================================================

    function _setupInterestFixture(bool fixedApr, uint16 fixedBps, uint256 vaultCap, uint128 longMargin) internal {
        _initProtocol(vaultCap, 2, 2, false);
        if (fixedApr) {
            vm.prank(owner);
            registry.setLongRateConfig(
                BrokexTypes.LongRateConfig({
                    minAprBps: fixedBps,
                    optimalAprBps: fixedBps,
                    maxAprBps: fixedBps,
                    optimalUtilizationBps: 8000
                })
            );
        }
        address asset = address(assets[0].token);
        // 2x long -> borrows exactly `longMargin` USDC from the Vault
        vm.prank(traders[0]);
        router.openLong(asset, longMargin, 20_000, 1, uint48(block.timestamp + 1 hours));
    }

    function _runUniformSchedule(uint256 steps) internal returns (uint256 finalIndex, uint256 finalDebt, uint256 finalApr) {
        uint256 dt = ONE_YEAR / steps;
        uint256 rem = ONE_YEAR - (dt * steps);
        uint256 startTs = longManager.lastIndexUpdate();
        uint256 curTs = startTs;
        for (uint256 i = 0; i < steps; ++i) {
            uint256 stepDt = (i == steps - 1) ? (dt + rem) : dt;
            curTs += stepDt;
            vm.warp(curTs);
            longManager.accrueLongInterest();
        }
        assertEq(longManager.lastIndexUpdate() - startTs, ONE_YEAR, "lastIndexUpdate must advance exact 365 days");
        finalIndex = longManager.longDebtIndex();
        finalDebt = longManager.totalLongDebtUsdc();
        finalApr = longManager.currentLongAprBps();
    }

    function _runIrregular100kSchedule() internal returns (uint256 finalIndex, uint256 finalDebt, uint256 finalApr) {
        // 100,000 irregular steps summing to exact 31,536,000s (avg 315.36s, pattern 50..580s)
        uint256 steps = 100_000;
        uint256 startTs = longManager.lastIndexUpdate();
        uint256 elapsed = 0;
        for (uint256 i = 0; i < steps; ++i) {
            uint256 remainingSteps = steps - i;
            uint256 remainingTime = ONE_YEAR - elapsed;
            uint256 stepDt;
            if (remainingSteps == 1) {
                stepDt = remainingTime;
            } else {
                uint256 pattern = 50 + ((i * 7919) % 531);
                uint256 maxAllowed = remainingTime - (remainingSteps - 1);
                stepDt = pattern > maxAllowed ? maxAllowed : pattern;
                if (stepDt == 0) stepDt = 1;
            }
            elapsed += stepDt;
            vm.warp(startTs + elapsed);
            longManager.accrueLongInterest();
        }
        assertEq(elapsed, ONE_YEAR, "irregular elapsed must equal 365 days");
        assertEq(longManager.lastIndexUpdate() - startTs, ONE_YEAR, "lastIndexUpdate must advance exact 365 days");
        finalIndex = longManager.longDebtIndex();
        finalDebt = longManager.totalLongDebtUsdc();
        finalApr = longManager.currentLongAprBps();
    }

    function _runRandomizedSchedule(uint256 seed, uint256 steps)
        internal
        returns (uint256 finalIndex, uint256 finalDebt, uint256 finalApr)
    {
        uint256 startTs = longManager.lastIndexUpdate();
        uint256 elapsed = 0;
        uint256 rng = seed;
        for (uint256 i = 0; i < steps; ++i) {
            uint256 remainingSteps = steps - i;
            uint256 remainingTime = ONE_YEAR - elapsed;
            uint256 stepDt;
            if (remainingSteps == 1) {
                stepDt = remainingTime;
            } else {
                rng = uint256(keccak256(abi.encodePacked(rng, i)));
                uint256 avg = remainingTime / remainingSteps;
                uint256 maxSpan = avg * 2;
                if (maxSpan == 0) maxSpan = 1;
                stepDt = 1 + (rng % maxSpan);
                uint256 maxAllowed = remainingTime - (remainingSteps - 1);
                if (stepDt > maxAllowed) stepDt = maxAllowed;
            }
            elapsed += stepDt;
            vm.warp(startTs + elapsed);
            longManager.accrueLongInterest();
        }
        assertEq(elapsed, ONE_YEAR, "randomized elapsed must equal 365 days");
        assertEq(longManager.lastIndexUpdate() - startTs, ONE_YEAR, "lastIndexUpdate must advance exact 365 days");
        finalIndex = longManager.longDebtIndex();
        finalDebt = longManager.totalLongDebtUsdc();
        finalApr = longManager.currentLongAprBps();
    }

    function test_InterestPathDependency_FixedApr_800bps() public {
        uint256 vaultCap = 200_000e6;
        uint128 longMargin = 100_000e6; // 100,000 USDC borrowed

        _setupInterestFixture(true, 800, vaultCap, longMargin);
        (uint256 idx1, uint256 d1, uint256 a1) = _runUniformSchedule(1);
        console2.log("INT_FIXED|1_single_365d|idx=", idx1, "debt=", d1);
        assertEq(a1, 800);

        _setupInterestFixture(true, 800, vaultCap, longMargin);
        (uint256 idx365, uint256 d365,) = _runUniformSchedule(365);
        console2.log("INT_FIXED|365_daily|idx=", idx365, "debt=", d365);

        _setupInterestFixture(true, 800, vaultCap, longMargin);
        (uint256 idx8760, uint256 d8760,) = _runUniformSchedule(8_760);
        console2.log("INT_FIXED|8760_hourly|idx=", idx8760, "debt=", d8760);

        _setupInterestFixture(true, 800, vaultCap, longMargin);
        (uint256 idx5m, uint256 d5m,) = _runUniformSchedule(105_120);
        console2.log("INT_FIXED|105120_5min|idx=", idx5m, "debt=", d5m);

        _setupInterestFixture(true, 800, vaultCap, longMargin);
        (uint256 idxIrr, uint256 dIrr,) = _runIrregular100kSchedule();
        console2.log("INT_FIXED|100000_irregular|idx=", idxIrr, "debt=", dIrr);

        _setupInterestFixture(true, 800, vaultCap, longMargin);
        (uint256 idxRnd, uint256 dRnd,) = _runRandomizedSchedule(20261204, 10_000);
        console2.log("INT_FIXED|10000_random|idx=", idxRnd, "debt=", dRnd);

        // Monotonic discrete compounding: 1 < 365 < 8760 < 105120 <= exp(0.08)
        assertEq(idx1, 1_080_000_000_000_000_000_000_000_000, "single 365d must be exact linear 1.08");
        assertGt(idx365, idx1);
        assertGt(idx8760, idx365);
        assertGt(idx5m, idx8760);
        // Continuous limit e^0.08 = 1.083287067674958654...
        assertLt(idx5m, 1_083_287_067_674_958_655_000_000_000, "discrete compounding never exceeds e^r");
        assertLt(idxIrr, 1_083_287_067_674_958_655_000_000_000);
        assertLt(idxRnd, 1_083_287_067_674_958_655_000_000_000);
    }

    function test_InterestPathDependency_DynamicUtilCurve() public {
        // Production default rate curve: min=200, opt=800, max=4000, optUtil=8000
        // Initial capital 200,000 USDC, borrowed 100,000 USDC -> initial util = 50% -> initial APR = 575 bps
        uint256 vaultCap = 200_000e6;
        uint128 longMargin = 100_000e6;

        _setupInterestFixture(false, 0, vaultCap, longMargin);
        uint256 initApr = longManager.currentLongAprBps();
        console2.log("INT_DYN|initAprBps=", initApr);
        (uint256 idx1, uint256 d1, uint256 a1) = _runUniformSchedule(1);
        console2.log("INT_DYN|1_single_365d|idx=", idx1, "debt=", d1);
        console2.log("INT_DYN|1_single_365d|finalApr=", a1);

        _setupInterestFixture(false, 0, vaultCap, longMargin);
        (uint256 idx365, uint256 d365, uint256 a365) = _runUniformSchedule(365);
        console2.log("INT_DYN|365_daily|idx=", idx365, "debt=", d365);
        console2.log("INT_DYN|365_daily|finalApr=", a365);

        _setupInterestFixture(false, 0, vaultCap, longMargin);
        (uint256 idx8760, uint256 d8760, uint256 a8760) = _runUniformSchedule(8_760);
        console2.log("INT_DYN|8760_hourly|idx=", idx8760, "debt=", d8760);
        console2.log("INT_DYN|8760_hourly|finalApr=", a8760);

        _setupInterestFixture(false, 0, vaultCap, longMargin);
        (uint256 idx5m, uint256 d5m, uint256 a5m) = _runUniformSchedule(105_120);
        console2.log("INT_DYN|105120_5min|idx=", idx5m, "debt=", d5m);
        console2.log("INT_DYN|105120_5min|finalApr=", a5m);

        _setupInterestFixture(false, 0, vaultCap, longMargin);
        (uint256 idxIrr, uint256 dIrr, uint256 aIrr) = _runIrregular100kSchedule();
        console2.log("INT_DYN|100000_irregular|idx=", idxIrr, "debt=", dIrr);
        console2.log("INT_DYN|100000_irregular|finalApr=", aIrr);

        _setupInterestFixture(false, 0, vaultCap, longMargin);
        (uint256 idxRnd, uint256 dRnd, uint256 aRnd) = _runRandomizedSchedule(20261204, 10_000);
        console2.log("INT_DYN|10000_random|idx=", idxRnd, "debt=", dRnd);
        console2.log("INT_DYN|10000_random|finalApr=", aRnd);

        assertGt(idx365, idx1);
        assertGt(idx8760, idx365);
    }

    function test_InterestPermissionlessAccrualGriefing() public {
        // Measure exact economic transfer when an external unprivileged caller triggers accrueLongInterest()
        // every hour vs zero external calls over 365 days on a $100,000 borrowed position.
        address randomExternalCaller = makeAddr("external_griefer");

        // Baseline: no external accrual calls for 365 days
        _setupInterestFixture(false, 0, 200_000e6, 100_000e6);
        uint256 revBeforeA = longManager.brokexAccruedRevenue();
        uint256 navBeforeA = vault.totalAssets();
        vm.warp(block.timestamp + ONE_YEAR);
        uint256 debtNoCall = longManager.totalLongDebtUsdc();
        uint256 navNoCall = vault.totalAssets();
        uint256 revAfterA = longManager.brokexAccruedRevenue();

        // Griefed: external caller calls accrueLongInterest() every hour for 365 days
        _setupInterestFixture(false, 0, 200_000e6, 100_000e6);
        uint256 revBeforeB = longManager.brokexAccruedRevenue();
        uint256 navBeforeB = vault.totalAssets();
        uint256 curTs = block.timestamp;
        for (uint256 i = 0; i < 8_760; ++i) {
            curTs += 1 hours;
            vm.warp(curTs);
            vm.prank(randomExternalCaller);
            longManager.accrueLongInterest();
        }
        uint256 debtWithCall = longManager.totalLongDebtUsdc();
        uint256 navWithCall = vault.totalAssets();
        uint256 revAfterB = longManager.brokexAccruedRevenue();

        uint256 extraBorrowerCost = debtWithCall - debtNoCall;
        uint256 extraVaultNav = navWithCall - navNoCall;
        uint256 revDeltaA = revAfterA - revBeforeA;
        uint256 revDeltaB = revAfterB - revBeforeB;

        console2.log("GRIEF|debtNoCall=", debtNoCall, "debtWithCall=", debtWithCall);
        console2.log("GRIEF|extraBorrowerCostUsdc=", extraBorrowerCost, "extraVaultNavUsdc=", extraVaultNav);
        console2.log("GRIEF|revDeltaA=", revDeltaA, "revDeltaB=", revDeltaB);

        assertEq(navBeforeA, navBeforeB);
        assertEq(extraBorrowerCost, extraVaultNav, "100% of extra interest goes to Vault/LP NAV");
        assertEq(revDeltaA, 0, "Protocol fee revenue receives 0% of long interest");
        assertEq(revDeltaB, 0, "Protocol fee revenue unaffected by accrual frequency");
        assertGt(extraBorrowerCost, 0, "Frequent accrual strictly increases borrower interest");
    }

    // =========================================================================
    // 2. AAVE ROUNDING DRIFT OVER 100,000 ADDITIONAL OPERATIONS
    // =========================================================================

    function test_AaveRoundingDrift_100kOps() public {
        _initProtocol(500_000e6, 3, 4, true);

        // Open baseline long + short so both Vault and ShortManager actively share MockAaveV4Hub
        address asset = address(assets[0].token);
        vm.prank(traders[0]);
        router.openLong(asset, 80_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));
        vm.prank(traders[1]);
        router.openShort(asset, 30_000e6, 20_000, type(uint128).max, uint48(block.timestamp + 1 hours));

        // Initial rebalance into Aave
        vault.rebalanceAave();
        shortManager.rebalanceAave();

        uint256 rng = 0xAA7E100000;
        uint256 maxSmGap = 0;
        uint256 smGap1WeiCount = 0;
        uint256 smGapGt1WeiCount = 0;
        uint256 maxHubDust = 0;
        uint256 totalYield = 0;
        uint256 opRebalShort = 0;
        uint256 opRebalVault = 0;
        uint256 opYield = 0;
        uint256 opAddMargin = 0;
        uint256 opLpMove = 0;

        // Execute 100,000 consecutive Aave-touching operations
        for (uint256 i = 0; i < 100_000; ++i) {
            rng = uint256(keccak256(abi.encodePacked(rng, i)));
            uint256 mode = rng % 10;

            if (mode < 3) {
                // Inject odd-wei Aave yield (1..997 wei) to force non-integer share/asset ratios
                uint256 y = 1 + (rng % 997);
                usdc.mint(address(aaveHub), y);
                aaveHub.simulateYield(y);
                totalYield += y;
                opYield++;
            } else if (mode < 7) {
                // Alternate between adding short margin (triggers Aave supply) and partial short close / revenue claim (triggers Aave withdraw)
                if (mode < 5) {
                    uint128 oddAmt = uint128(15e6 + (rng % 997));
                    if (usdc.balanceOf(traders[1]) < oddAmt) {
                        usdc.mint(traders[1], 1_000_000e6);
                    }
                    vm.prank(traders[1]);
                    router.addShortMargin(asset, oddAmt);
                    opAddMargin++;
                } else {
                    // Toggle ShortManager localReserveBps between 2000 and 5000 to force real Aave withdrawals & re-supplies
                    uint16 newRes = (i % 2 == 0) ? 5000 : 2000;
                    vm.prank(owner);
                    registry.setShortAaveConfig(
                        BrokexTypes.AaveCompartmentConfig({
                            enabled: true,
                            localReserveBps: newRes,
                            maxUtilStopDepositBps: 8500,
                            criticalUtilWithdrawBps: 9200,
                            minDepositUsdc: 10e6
                        })
                    );
                    if (shortManager.claimableBrokexRevenue() > 0) {
                        vm.prank(owner);
                        shortManager.claimRevenue();
                    }
                }
                shortManager.rebalanceAave();
                opRebalShort++;
            } else if (mode < 8) {
                // ShortManager rebalance alone
                shortManager.rebalanceAave();
                opRebalShort++;
            } else {
                // Vault LP deposit or withdraw + Vault rebalanceAave
                uint256 lpAmt = 20e6 + (rng % 997);
                if (mode == 8) {
                    if (usdc.balanceOf(lps[1]) < lpAmt) {
                        usdc.mint(lps[1], 1_000_000e6);
                    }
                    vm.prank(lps[1]);
                    vault.deposit(lpAmt, lps[1]);
                } else {
                    uint256 maxW = vault.maxWithdraw(lps[1]);
                    if (maxW >= lpAmt) {
                        vm.prank(lps[1]);
                        vault.withdraw(lpAmt, lps[1], lps[1]);
                    }
                }
                opLpMove++;
                vault.rebalanceAave();
                opRebalVault++;
            }

            // Check ShortManager physical+Aave vs accounted liabilities
            uint256 smTotal = usdc.balanceOf(address(shortManager)) + shortManager.aaveSuppliedAssets();
            uint256 smExpected = shortManager.totalShortCollateralUsdc() + shortManager.claimableBrokexRevenue();
            uint256 smGap = smTotal > smExpected ? smTotal - smExpected : smExpected - smTotal;
            if (smGap > maxSmGap) maxSmGap = smGap;
            if (smGap == 1) smGap1WeiCount++;
            else if (smGap > 1) smGapGt1WeiCount++;

            // Check unallocated rounding dust inside MockAaveV4Hub
            uint256 hubBal = usdc.balanceOf(address(aaveHub));
            uint256 sumAaveClaims = vault.aaveSuppliedAssets() + shortManager.aaveSuppliedAssets();
            assertGe(hubBal, sumAaveClaims, "Hub must never be undercollateralized vs user claims");
            uint256 hubDust = hubBal - sumAaveClaims;
            if (hubDust > maxHubDust) maxHubDust = hubDust;
        }

        uint256 finalHubBal = usdc.balanceOf(address(aaveHub));
        uint256 finalVaultAave = vault.aaveSuppliedAssets();
        uint256 finalShortAave = shortManager.aaveSuppliedAssets();
        uint256 finalHubDust = finalHubBal - (finalVaultAave + finalShortAave);

        uint256 finalSmTotal = usdc.balanceOf(address(shortManager)) + finalShortAave;
        uint256 finalSmExpected = shortManager.totalShortCollateralUsdc() + shortManager.claimableBrokexRevenue();
        uint256 finalSmGap = finalSmTotal > finalSmExpected ? finalSmTotal - finalSmExpected : finalSmExpected - finalSmTotal;

        console2.log("AAVE100K|ops=100000|yieldOps=", opYield, "rebalShort=", opRebalShort);
        console2.log("AAVE100K|rebalVault=", opRebalVault, "addMargin=", opAddMargin);
        console2.log("AAVE100K|lpMoves=", opLpMove, "totalYieldUsdc=", totalYield);
        console2.log("AAVE100K|maxSmGap=", maxSmGap, "smGap1WeiCount=", smGap1WeiCount);
        console2.log("AAVE100K|smGapGt1WeiCount=", smGapGt1WeiCount, "finalSmGap=", finalSmGap);
        console2.log("AAVE100K|maxHubDust=", maxHubDust, "finalHubDust=", finalHubDust);
        console2.log("AAVE100K|finalHubBal=", finalHubBal, "sumClaims=", finalVaultAave + finalShortAave);

        // Empirical verification: Hub unallocated dust stays <= 2 wei (non-cumulative across 100k ops);
        // ShortManager zero-buffer claimRevenue() + rebalanceAave() round-trips temporarily experience up to a few wei
        // of share-rounding deficit (redistributed pro-rata to Vault's Aave shares) until next yield tick refills it.
        assertLe(maxSmGap, 10, "ShortManager Aave rounding gap must remain tiny (<= 10 wei even under extreme zero-buffer toggling)");
        assertEq(finalSmGap, 0, "ShortManager gap returns to 0 once yield resumes");
        assertLe(maxHubDust, 2, "Hub unallocated dust across 2 depositors must remain <= 2 wei (non-cumulative)");
    }

    // =========================================================================
    // 3. ERC-4626 SMALL-CAPITAL ADVERSARIAL SUITE (50-100 USDC & TINY DEPOSITS)
    // =========================================================================

    function _deployFreshEmptyVault() internal {
        _initProtocol(100e6, 6, 2, false);
        // Redeem initial LP deposit completely so we can test true empty-vault / first-depositor attacks
        uint256 sh = vault.balanceOf(lps[0]);
        vm.prank(lps[0]);
        vault.redeem(sh, lps[0], lps[0]);
        assertEq(vault.totalSupply(), 0);
        assertEq(vault.totalAssets(), 0);
    }

    function test_ERC4626_FirstDepositorAndInflationAttack() public {
        uint256[3] memory donations = [uint256(50e6), uint256(100e6), uint256(100_000e6)];
        uint256[2] memory victimDeposits = [uint256(50e6), uint256(100e6)];

        for (uint256 d = 0; d < donations.length; ++d) {
            for (uint256 v = 0; v < victimDeposits.length; ++v) {
                _deployFreshEmptyVault();
                address attacker = lps[1];
                address victim = lps[2];
                uint256 attackerStart = usdc.balanceOf(attacker);
                uint256 victimStart = usdc.balanceOf(victim);

                // Step 1: Attacker deposits 1 wei to be first depositor
                vm.startPrank(attacker);
                vault.deposit(1, attacker);
                // Step 2: Attacker donates directly to Vault to try to inflate share price
                usdc.transfer(address(vault), donations[d]);
                vm.stopPrank();

                // Step 3: Victim deposits 50 or 100 USDC
                vm.prank(victim);
                uint256 victimShares = vault.deposit(victimDeposits[v], victim);

                // Step 4: Both redeem everything
                uint256 atkSh = vault.balanceOf(attacker);
                vm.prank(attacker);
                vault.redeem(atkSh, attacker, attacker);
                vm.prank(victim);
                vault.redeem(victimShares, victim, victim);

                uint256 attackerEnd = usdc.balanceOf(attacker);
                uint256 victimEnd = usdc.balanceOf(victim);
                int256 attackerPnl = int256(attackerEnd) - int256(attackerStart);
                int256 victimPnl = int256(victimEnd) - int256(victimStart);

                console2.log("ERC4626_INFL|don=", donations[d], "vicDep=", victimDeposits[v]);
                console2.log(
                    string.concat(
                        "ERC4626_INFL|atkEndMinusStart=",
                        vm.toString(attackerPnl),
                        "|vicEndMinusStart=",
                        vm.toString(victimPnl)
                    )
                );

                // Attacker MUST strictly lose money (cannot extract value from victim)
                assertLt(attackerEnd, attackerStart, "Inflation attacker must lose donated capital");
                // Economic security bound of OZ ERC4626 _decimalsOffset() = 3 (1000 virtual shares):
                // Attacker's irreversible loss is always >= 999x victim's loss (griefing is strictly unprofitable).
                uint256 attackerLoss = attackerStart - attackerEnd;
                uint256 victimLoss = victimStart > victimEnd ? victimStart - victimEnd : 0;
                assertGt(attackerLoss, victimLoss * 500, "Attacker loss must exceed 500x victim loss");
            }
        }
    }

    function test_ERC4626_DirectDonationToSmallVault() public {
        uint256[4] memory donations = [uint256(1), uint256(1e6), uint256(50e6), uint256(10_000e6)];
        for (uint256 i = 0; i < donations.length; ++i) {
            _initProtocol(50e6, 4, 2, false);
            address honestLp = lps[0];
            address donor = lps[1];
            uint256 donorStart = usdc.balanceOf(donor);
            uint256 honestBefore = vault.previewRedeem(vault.balanceOf(honestLp));

            vm.prank(donor);
            usdc.transfer(address(vault), donations[i]);

            uint256 honestAfter = vault.previewRedeem(vault.balanceOf(honestLp));
            assertGe(honestAfter, honestBefore, "Direct donation must never reduce existing LP value");

            // Donor deposits and immediately redeems to check if donation can be recaptured
            vm.startPrank(donor);
            uint256 sh = vault.deposit(50e6, donor);
            vault.redeem(sh, donor, donor);
            vm.stopPrank();

            assertLe(usdc.balanceOf(donor), donorStart - donations[i], "Donor cannot recapture donated USDC");
            _verifyAllInvariants();
            assertEq(stats.invariantViolations, 0);
        }
    }

    function test_ERC4626_TinyInitialDepositsAndQuantization() public {
        uint256[4] memory initialCaps = [uint256(1), uint256(10_000), uint256(50e6), uint256(100e6)]; // 1 wei, 0.01, 50, 100 USDC
        for (uint256 i = 0; i < initialCaps.length; ++i) {
            _deployFreshEmptyVault();
            address lp1 = lps[1];
            address lp2 = lps[2];
            uint256 lp1Start = usdc.balanceOf(lp1);
            uint256 lp2Start = usdc.balanceOf(lp2);

            vm.prank(lp1);
            uint256 sh1 = vault.deposit(initialCaps[i], lp1);
            uint256 p1 = _lpPriceWad();

            vm.prank(lp2);
            uint256 sh2 = vault.deposit(50e6, lp2);
            uint256 p2 = _lpPriceWad();

            uint256 drift = p2 > p1 ? p2 - p1 : p1 - p2;
            console2.log("ERC4626_TINY|initCap=", initialCaps[i], "p1=", p1);
            console2.log("ERC4626_TINY|p2=", p2, "driftWad=", drift);

            // Both exit
            vm.prank(lp1);
            vault.redeem(sh1, lp1, lp1);
            vm.prank(lp2);
            vault.redeem(sh2, lp2, lp2);

            // Neither LP can extract more than deposited
            assertLe(usdc.balanceOf(lp1), lp1Start, "LP1 cannot extract profit");
            assertLe(usdc.balanceOf(lp2), lp2Start, "LP2 cannot extract profit");
            // Quantization of _lpPriceWad() = convertToAssets(1e9) * 1e12 -> 1 wei USDC = 1e12 WAD
            assertLe(drift, 1e12, "LP price quantization drift <= 1 wei USDC (1e12 WAD)");
        }
    }

    function test_ERC4626_RepeatedRoundingBoundaryCycles() public {
        uint256[2] memory caps = [uint256(50e6), uint256(100e6)];
        uint256[7] memory primeAmts = [uint256(1), 3, 7, 13, 999, 1_000_003, 9_999_999];

        for (uint256 c = 0; c < caps.length; ++c) {
            _initProtocol(caps[c], 4, 2, false);
            address attacker = lps[1];
            address victim = lps[0];
            uint256 attackerStart = usdc.balanceOf(attacker);
            uint256 victimShares = vault.balanceOf(victim);
            uint256 victimAssetsBefore = vault.previewRedeem(victimShares);

            vm.startPrank(attacker);
            for (uint256 i = 0; i < 500; ++i) {
                uint256 amt = primeAmts[i % primeAmts.length];
                uint256 sh = vault.deposit(amt, attacker);
                if (sh > 0) {
                    if (i % 2 == 0) {
                        vault.redeem(sh, attacker, attacker);
                    } else {
                        uint256 out = vault.previewRedeem(sh);
                        if (out > 0) vault.withdraw(out, attacker, attacker);
                    }
                }
            }
            // Redeem any residual shares
            uint256 rem = vault.balanceOf(attacker);
            if (rem > 0) vault.redeem(rem, attacker, attacker);
            vm.stopPrank();

            uint256 attackerEnd = usdc.balanceOf(attacker);
            uint256 victimAssetsAfter = vault.previewRedeem(victimShares);
            console2.log("ERC4626_CYCLES|cap=", caps[c], "atkLossWei=", attackerStart - attackerEnd);
            console2.log("ERC4626_CYCLES|vicBefore=", victimAssetsBefore, "vicAfter=", victimAssetsAfter);

            assertLe(attackerEnd, attackerStart, "Attacker cannot profit from 500 rounding-boundary cycles");
            assertGe(victimAssetsAfter, victimAssetsBefore, "Honest LP never loses value from rounding cycles");
            _verifyAllInvariants();
            assertEq(stats.invariantViolations, 0);
        }
    }

    function test_ERC4626_CoordinatedMultiAccountAttack() public {
        uint256[2] memory caps = [uint256(50e6), uint256(100e6)];
        for (uint256 c = 0; c < caps.length; ++c) {
            _initProtocol(caps[c], 6, 2, false);
            address victim = lps[0];
            uint256 victimShares = vault.balanceOf(victim);
            uint256 victimAssetsBefore = vault.previewRedeem(victimShares);

            uint256 sumAttackersStart = 0;
            for (uint256 a = 1; a <= 5; ++a) {
                sumAttackersStart += usdc.balanceOf(lps[a]);
            }

            uint256 rng = 0xC004D + c;
            for (uint256 step = 0; step < 200; ++step) {
                rng = uint256(keccak256(abi.encodePacked(rng, step)));
                address atk = lps[1 + (rng % 5)];
                uint256 action = rng % 5;

                if (action == 0) {
                    // Deposit odd amount
                    uint256 amt = 1 + (rng % 25e6);
                    vm.prank(atk);
                    vault.deposit(amt, atk);
                } else if (action == 1) {
                    // Mint odd shares
                    uint256 sh = 1 + (rng % 10e9);
                    vm.prank(atk);
                    try vault.mint(sh, atk) {} catch {}
                } else if (action == 2) {
                    // Partial or full instant redeem
                    uint256 balSh = vault.balanceOf(atk);
                    if (balSh > 0) {
                        uint256 qty = 1 + (rng % balSh);
                        vm.prank(atk);
                        try vault.redeem(qty, atk, atk) {} catch {}
                    }
                } else if (action == 3) {
                    // FIFO request + immediate process
                    uint256 balSh = vault.balanceOf(atk);
                    if (balSh > 0) {
                        uint256 qty = 1 + (rng % balSh);
                        vm.prank(atk);
                        vault.requestRedeem(qty);
                        vault.processWithdrawals(10);
                    }
                } else {
                    // Small donation attempt (1..1000 wei)
                    uint256 don = 1 + (rng % 1000);
                    vm.prank(atk);
                    usdc.transfer(address(vault), don);
                }
            }

            // Drain any remaining FIFO queue and exit all 5 attackers
            vault.processWithdrawals(50);
            for (uint256 a = 1; a <= 5; ++a) {
                uint256 sh = vault.balanceOf(lps[a]);
                if (sh > 0) {
                    vm.prank(lps[a]);
                    vault.redeem(sh, lps[a], lps[a]);
                }
            }

            uint256 sumAttackersEnd = 0;
            for (uint256 a = 1; a <= 5; ++a) {
                sumAttackersEnd += usdc.balanceOf(lps[a]);
            }
            uint256 victimAssetsAfter = vault.previewRedeem(victimShares);

            console2.log("ERC4626_COOP|cap=", caps[c], "atkGroupLossWei=", sumAttackersStart - sumAttackersEnd);
            console2.log("ERC4626_COOP|vicBefore=", victimAssetsBefore, "vicAfter=", victimAssetsAfter);

            assertLe(sumAttackersEnd, sumAttackersStart, "Coordinated 5-account group cannot extract net profit");
            assertGe(victimAssetsAfter, victimAssetsBefore, "Victim LP value strictly preserved");
            _verifyAllInvariants();
            assertEq(stats.invariantViolations, 0);
        }
    }
}
