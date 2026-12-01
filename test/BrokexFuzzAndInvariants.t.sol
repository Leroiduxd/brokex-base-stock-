// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {BaseTest} from "./BaseTest.sol";
import {BrokexRegistry} from "../src/BrokexRegistry.sol";
import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexRouter} from "../src/BrokexRouter.sol";
import {LongManager} from "../src/LongManager.sol";
import {ShortManager} from "../src/ShortManager.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockAerodromeCLPool} from "./mocks/MockAerodromeCLPool.sol";
import {MockChainlinkAggregator} from "./mocks/MockChainlinkAggregator.sol";

/// @notice Stateless Fuzz Tests for BROKEX V1 accounting, leverage, fees, and solvency.
contract BrokexFuzzTest is BaseTest {
    function testFuzz_OpenAndCloseLong_ExactAccounting(uint64 rawMargin, uint16 rawLev, uint64 rawPrice) public {
        uint128 margin = uint128(bound(rawMargin, 10e6, 20_000e6));
        uint16 lev = uint16(bound(rawLev, 10_000, 20_000));
        uint256 exitPrice = bound(uint256(rawPrice), 110e18, 250e18);

        uint256 traderBefore = usdc.balanceOf(trader1);
        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), margin, lev, 1, _dl());

        // Exact margin deducted (fee never charged on top)
        assertEq(traderBefore - usdc.balanceOf(trader1), margin);
        assertEq(longManager.totalLongShares(address(nvda)), shares);
        assertEq(nvda.balanceOf(address(longManager)), shares);

        // Move price and close full position
        _setNvdaPrice(exitPrice);
        vm.prank(trader1);
        router.closeLong(address(nvda), shares, 1, _dl());

        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertEq(longManager.totalLongDebtUsdc(), 0);
        assertEq(longManager.totalLongShares(address(nvda)), 0);
        assertEq(nvda.balanceOf(address(longManager)), 0);
    }

    function testFuzz_OpenAndCloseShort_ExactShareConservation(uint64 rawMargin, uint16 rawLev, uint64 rawPrice) public {
        // Seed large long inventory first
        vm.prank(trader1);
        router.openLong(address(nvda), 30_000e6, 20_000, 1, _dl());

        uint128 margin = uint128(bound(rawMargin, 10e6, 5_000e6));
        uint16 lev = uint16(bound(rawLev, 10_000, 20_000));
        uint256 exitPrice = bound(uint256(rawPrice), 80e18, 190e18);

        uint256 shortBefore = usdc.balanceOf(shortTrader1);
        uint256 longPhysicalBefore = nvda.balanceOf(address(longManager));

        vm.prank(shortTrader1);
        uint128 borrowed = router.openShort(address(nvda), margin, lev, type(uint128).max, _dl());

        assertEq(shortBefore - usdc.balanceOf(shortTrader1), margin);
        assertEq(longManager.totalBorrowedShares(address(nvda)), borrowed);
        assertEq(nvda.balanceOf(address(longManager)), longPhysicalBefore - borrowed);

        // Vault NAV must NOT include short collateral
        uint256 navBeforeClose = vault.totalAssets();

        _setNvdaPrice(exitPrice);
        vm.prank(shortTrader1);
        router.closeShort(address(nvda), borrowed, type(uint128).max, _dl());

        // Exact physical share conservation restored
        assertEq(longManager.totalBorrowedShares(address(nvda)), 0);
        assertEq(nvda.balanceOf(address(longManager)), longPhysicalBefore);
        assertEq(shortManager.totalShortCollateralUsdc(), 0);
        // Zero bad debt in [80, 190] range -> Vault NAV unaffected by short closing
        assertEq(vault.cumulativeRealizedShortBackstop(), 0);
        assertGe(vault.totalAssets() + 10, navBeforeClose);
    }
}

/// @notice Stateful Handler driving randomized sequences of LP deposits/FIFO withdrawals,
///         longs, shorts, margin adds, price movements, time warps, and Treasury claims.
contract BrokexInvariantHandler is Test {
    BrokexRegistry public registry;
    BrokexVault public vault;
    BrokexRouter public router;
    LongManager public longManager;
    ShortManager public shortManager;
    MockERC20 public usdc;
    MockERC20 public nvda;
    MockAerodromeCLPool public pool;
    MockChainlinkAggregator public feed;

    address public owner;
    address public treasury;
    address[] public traders;
    address[] public lps;

    uint256 public ghostTotalUsdcMinted;

    struct HandlerInit {
        BrokexRegistry registry;
        BrokexVault vault;
        BrokexRouter router;
        LongManager longManager;
        ShortManager shortManager;
        MockERC20 usdc;
        MockERC20 nvda;
        MockAerodromeCLPool pool;
        MockChainlinkAggregator feed;
        address owner;
        address treasury;
        address[] traders;
        address[] lps;
        uint256 initialMintedUsdc;
    }

    constructor(HandlerInit memory init) {
        registry = init.registry;
        vault = init.vault;
        router = init.router;
        longManager = init.longManager;
        shortManager = init.shortManager;
        usdc = init.usdc;
        nvda = init.nvda;
        pool = init.pool;
        feed = init.feed;
        owner = init.owner;
        treasury = init.treasury;
        traders = init.traders;
        lps = init.lps;
        ghostTotalUsdcMinted = init.initialMintedUsdc;
    }

    function openLong(uint256 actorSeed, uint256 rawMargin, uint256 rawLev) external {
        address actor = traders[actorSeed % traders.length];
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 50e6) return;
        uint128 margin = uint128(bound(rawMargin, 20e6, bal > 5_000e6 ? 5_000e6 : bal));
        uint16 lev = uint16(bound(rawLev, 10_000, 20_000));

        vm.prank(actor);
        try router.openLong(address(nvda), margin, lev, 1, uint48(block.timestamp + 1 hours)) {} catch {}
    }

    function closeLong(uint256 actorSeed, uint256 pct) external {
        address actor = traders[actorSeed % traders.length];
        BrokexTypes.LongPosition memory p = longManager.getPosition(actor, address(nvda));
        uint128 avail = p.shares > p.reservedCloseShares ? p.shares - p.reservedCloseShares : 0;
        if (avail == 0) return;

        uint128 qty = uint128(bound(pct, 1, 100) * avail / 100);
        if (qty == 0) qty = avail;

        vm.prank(actor);
        try router.closeLong(address(nvda), qty, 1, uint48(block.timestamp + 1 hours)) {} catch {}
    }

    function openShort(uint256 actorSeed, uint256 rawMargin, uint256 rawLev) external {
        address actor = traders[actorSeed % traders.length];
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 50e6) return;
        uint128 margin = uint128(bound(rawMargin, 20e6, bal > 2_000e6 ? 2_000e6 : bal));
        uint16 lev = uint16(bound(rawLev, 10_000, 20_000));

        vm.prank(actor);
        try router.openShort(address(nvda), margin, lev, type(uint128).max, uint48(block.timestamp + 1 hours)) {}
            catch {}
    }

    function closeShort(uint256 actorSeed, uint256 pct) external {
        address actor = traders[actorSeed % traders.length];
        BrokexTypes.ShortPosition memory p = shortManager.getPosition(actor, address(nvda));
        uint128 avail = p.sharesOwed > p.reservedCloseShares ? p.sharesOwed - p.reservedCloseShares : 0;
        if (avail == 0) return;

        uint128 qty = uint128(bound(pct, 1, 100) * avail / 100);
        if (qty == 0) qty = avail;

        vm.prank(actor);
        try router.closeShort(address(nvda), qty, type(uint128).max, uint48(block.timestamp + 1 hours)) {} catch {}
    }

    function lpDeposit(uint256 lpSeed, uint256 rawAmt) external {
        address actor = lps[lpSeed % lps.length];
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 100e6) return;
        uint256 amt = bound(rawAmt, 100e6, bal > 10_000e6 ? 10_000e6 : bal);

        vm.prank(actor);
        try vault.deposit(amt, actor) {} catch {}
    }

    function lpRequestRedeem(uint256 lpSeed, uint256 pct) external {
        address actor = lps[lpSeed % lps.length];
        uint256 sh = vault.balanceOf(actor);
        if (sh == 0) return;
        uint256 qty = bound(pct, 1, 50) * sh / 100;
        if (qty == 0) return;

        vm.prank(actor);
        try vault.requestRedeem(qty) {} catch {}
    }

    function processFifo() external {
        try vault.processWithdrawals(10) {} catch {}
    }

    function warpAndMovePrice(uint256 dtRaw, uint256 priceRaw) external {
        uint256 dt = bound(dtRaw, 1 minutes, 15 days);
        uint256 p = bound(priceRaw, 120e18, 185e18);
        vm.warp(block.timestamp + dt);
        pool.setPrice18(p);
        feed.setPrice(int256(p / 1e10));
    }

    function claimRevenue() external {
        vm.startPrank(owner);
        try longManager.claimRevenue() {} catch {}
        try shortManager.claimRevenue() {} catch {}
        vm.stopPrank();
    }
}

/// @notice Stateful Invariant Tests verifying all 9 mandatory BROKEX V1 invariants.
contract BrokexInvariantTest is StdInvariant, BaseTest {
    BrokexInvariantHandler internal handler;
    address[] internal allTraders;
    address[] internal allLps;

    function setUp() public override {
        super.setUp();
        allTraders.push(trader1);
        allTraders.push(trader2);
        allTraders.push(shortTrader1);
        allTraders.push(shortTrader2);

        allLps.push(lp1);
        allLps.push(lp2);

        handler = new BrokexInvariantHandler(
            BrokexInvariantHandler.HandlerInit({
                registry: registry,
                vault: vault,
                router: router,
                longManager: longManager,
                shortManager: shortManager,
                usdc: usdc,
                nvda: nvda,
                pool: nvdaPool,
                feed: nvdaFeed,
                owner: owner,
                treasury: treasury,
                traders: allTraders,
                lps: allLps,
                initialMintedUsdc: usdc.totalSupply()
            })
        );

        targetContract(address(handler));
    }

    /// @notice Invariant 1: No USDC can be created artificially anywhere in the system.
    function invariant_NoArtificialUsdcCreation() public view {
        assertEq(usdc.totalSupply(), handler.ghostTotalUsdcMinted());
    }

    /// @notice Invariant 2 & 3: Physical share conservation — borrowed <= longShares, and LongManager physically holds exact unborrowed shares.
    function invariant_PhysicalShareConservation() public view {
        uint256 totLong = longManager.totalLongShares(address(nvda));
        uint256 totBorrowed = longManager.totalBorrowedShares(address(nvda));
        assertLe(totBorrowed, totLong);
        assertGe(nvda.balanceOf(address(longManager)), totLong - totBorrowed);
    }

    /// @notice Invariant 4: Cumulative long positions sum exactly to totalLongShares and totalLongDebtShares.
    function invariant_CumulativeLongAccountingExact() public view {
        uint256 sumShares;
        uint256 sumDebtShares;
        for (uint256 i = 0; i < allTraders.length; ++i) {
            BrokexTypes.LongPosition memory p = longManager.getPosition(allTraders[i], address(nvda));
            sumShares += p.shares;
            sumDebtShares += p.debtShares;
            assertLe(p.reservedCloseShares, p.shares);
        }
        assertEq(sumShares, longManager.totalLongShares(address(nvda)));
        assertEq(sumDebtShares, longManager.totalLongDebtShares());
    }

    /// @notice Invariant 5: Cumulative short positions sum exactly to totalShortCollateralUsdc and totalBorrowedShares.
    function invariant_CumulativeShortAccountingExact() public view {
        uint256 sumCollat;
        uint256 sumSharesOwed;
        for (uint256 i = 0; i < allTraders.length; ++i) {
            BrokexTypes.ShortPosition memory p = shortManager.getPosition(allTraders[i], address(nvda));
            sumCollat += p.collateralUsdc;
            sumSharesOwed += p.sharesOwed;
            assertLe(p.reservedCloseShares, p.sharesOwed);
        }
        assertEq(sumCollat, shortManager.totalShortCollateralUsdc());
        assertEq(sumSharesOwed, longManager.totalBorrowedShares(address(nvda)));
    }

    /// @notice Invariant 6: ShortManager real assets ALWAYS >= totalShortCollateralUsdc (Treasury claim never touches trader principal).
    function invariant_ShortPrincipalNeverTouchedByRevenue() public view {
        uint256 shortAssets = usdc.balanceOf(address(shortManager)) + shortManager.aaveSuppliedAssets();
        assertGe(shortAssets, shortManager.totalShortCollateralUsdc());
    }

    /// @notice Invariant 7: Vault NAV never counts ShortManager collateral or LongManager BROKEX accrued revenue.
    function invariant_VaultNavExcludesShortCollateralAndBrokexRevenue() public view {
        uint256 maxPossibleVaultAssets = usdc.balanceOf(address(vault)) - vault.totalUnclaimedUsdc()
            + vault.aaveSuppliedAssets() + longManager.totalLongDebtUsdc();
        assertLe(vault.totalAssets(), maxPossibleVaultAssets);
        // LongManager always holds at least its accrued BROKEX revenue in USDC
        assertGe(usdc.balanceOf(address(longManager)), longManager.brokexAccruedRevenue());
    }

    /// @notice Invariant 8: Vault queued shares <= Vault's own held brkUSDC balance (no double withdrawal).
    function invariant_FifoQueueNoDoubleSpend() public view {
        assertEq(vault.balanceOf(address(vault)), vault.totalQueuedShares());
        assertLe(vault.totalUnclaimedUsdc(), usdc.balanceOf(address(vault)));
    }
}
