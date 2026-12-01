// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {BaseTest} from "../test/BaseTest.sol";
import {CallbackSpooferAttacker, AtomicFlashStyleAttacker} from "./MaliciousAttackers.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

contract AdversarialHandler is BaseTest {
    CallbackSpooferAttacker public spoofer;
    AtomicFlashStyleAttacker public flashBot;
    address public attacker;
    uint256[] public orderIds;
    uint256 public attackAttempts;
    uint256 public unexpectedExploitSuccess;

    struct AdvInit {
        address vault;
        address router;
        address lm;
        address sm;
        address reg;
        address usdc;
        address nvda;
        address pool;
        address feed;
        address owner;
        address operator;
        address keeper;
        address attacker;
        address victim1;
        address victim2;
    }

    constructor(AdvInit memory init) {
        vault = BrokexVault(init.vault);
        router = BrokexRouter(init.router);
        longManager = LongManager(init.lm);
        shortManager = ShortManager(init.sm);
        registry = BrokexRegistry(init.reg);
        usdc = MockERC20(init.usdc);
        nvda = MockERC20(init.nvda);
        nvdaPool = MockAerodromeCLPool(init.pool);
        nvdaFeed = MockChainlinkAggregator(init.feed);
        owner = init.owner;
        operator = init.operator;
        keeper = init.keeper;
        attacker = init.attacker;
        trader1 = init.victim1;
        shortTrader1 = init.victim2;

        spoofer = new CallbackSpooferAttacker(init.lm, init.sm, init.vault, init.router, init.usdc);
        flashBot = new AtomicFlashStyleAttacker(init.vault, init.router, init.lm, init.sm, init.usdc);
    }

    function actVictimOpenLong(uint256 rawMargin) external {
        uint128 m = uint128(bound(rawMargin, 50e6, 5_000e6));
        vm.prank(trader1);
        try router.openLong(address(nvda), m, 20_000, 1, uint48(block.timestamp + 1 hours)) {} catch {}
    }

    function actVictimOpenShort(uint256 rawMargin) external {
        uint128 m = uint128(bound(rawMargin, 50e6, 2_000e6));
        vm.prank(shortTrader1);
        try router.openShort(address(nvda), m, 20_000, type(uint128).max, uint48(block.timestamp + 1 hours)) {} catch {}
    }

    function actAttackerFlashRoundTrip(uint256 lpAmt, uint256 tradeAmt) external {
        attackAttempts++;
        uint256 lAmt = bound(lpAmt, 100e6, 20_000e6);
        uint128 tAmt = uint128(bound(tradeAmt, 50e6, 5_000e6));
        try flashBot.atomicDepositOpenCloseRedeem(address(nvda), lAmt, tAmt) returns (uint256 prof) {
            if (prof > 0) unexpectedExploitSuccess++;
        } catch {}
    }

    function actAttackerSpoofCallbacks() external {
        attackAttempts++;
        try spoofer.spoofLongCallback() {
            unexpectedExploitSuccess++;
        } catch {}
        try spoofer.spoofShortCallback() {
            unexpectedExploitSuccess++;
        } catch {}
        try spoofer.tryDirectBorrowFromVault(100e6) {
            unexpectedExploitSuccess++;
        } catch {}
    }

    function actAttackerOrderAndForceCloseRace(uint256 pct) external {
        BrokexTypes.LongPosition memory p = longManager.getPosition(attacker, address(nvda));
        if (p.shares == 0) {
            vm.prank(attacker);
            try router.openLong(address(nvda), 500e6, 20_000, 1, uint48(block.timestamp + 1 hours)) {} catch {}
            return;
        }
        uint128 avail = p.shares > p.reservedCloseShares ? p.shares - p.reservedCloseShares : 0;
        if (avail > 0) {
            uint128 qty = uint128(bound(pct, 1, 100) * avail / 100);
            if (qty > 0) {
                vm.prank(attacker);
                try router.createCloseOrder(
                    address(nvda),
                    BrokexTypes.OrderType.TAKE_PROFIT_LONG,
                    qty,
                    uint128(nvdaPool.spotPrice18()),
                    300,
                    uint48(block.timestamp + 1 days)
                ) returns (uint256 oid) {
                    orderIds.push(oid);
                } catch {}
            }
        }
        if (orderIds.length > 0) {
            uint256 oid = orderIds[pct % orderIds.length];
            vm.prank(keeper);
            try router.executeOrder(oid, 1, uint48(block.timestamp + 1 hours)) {} catch {}
        }
    }

    function actMovePrice(uint256 pct) external {
        uint256 p = bound(pct, 70, 140) * 150e16; // 105..210
        nvdaPool.setPrice18(p);
        nvdaFeed.setPrice(int256(p / 1e10));
    }
}

import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexRouter} from "../src/BrokexRouter.sol";
import {LongManager} from "../src/LongManager.sol";
import {ShortManager} from "../src/ShortManager.sol";
import {BrokexRegistry} from "../src/BrokexRegistry.sol";
import {MockERC20} from "../test/mocks/MockERC20.sol";
import {MockAerodromeCLPool} from "../test/mocks/MockAerodromeCLPool.sol";
import {MockChainlinkAggregator} from "../test/mocks/MockChainlinkAggregator.sol";

/// @title BrokexAdversarialInvariantsTest
/// @notice Attacker-oriented stateful fuzzing invariants verifying zero exploit paths under hostile sequences.
contract BrokexAdversarialInvariantsTest is StdInvariant, BaseTest {
    AdversarialHandler internal adv;
    address internal attacker = makeAddr("adv_attacker");

    function setUp() public override {
        super.setUp();
        _fundAndApprove(attacker, 500_000e6, address(router));
        adv = new AdversarialHandler(
            AdversarialHandler.AdvInit({
                vault: address(vault),
                router: address(router),
                lm: address(longManager),
                sm: address(shortManager),
                reg: address(registry),
                usdc: address(usdc),
                nvda: address(nvda),
                pool: address(nvdaPool),
                feed: address(nvdaFeed),
                owner: owner,
                operator: operator,
                keeper: keeper,
                attacker: attacker,
                victim1: trader1,
                victim2: shortTrader1
            })
        );
        usdc.mint(address(adv.flashBot()), 500_000e6);
        targetContract(address(adv));
    }

    function invariant_ZeroUnexpectedExploitSuccess() public view {
        assertEq(adv.unexpectedExploitSuccess(), 0, "VULN: Hostile action succeeded!");
    }

    function invariant_PhysicalShareConservationUnderAttack() public view {
        assertEq(
            nvda.balanceOf(address(longManager)),
            longManager.totalLongShares(address(nvda)) - longManager.totalBorrowedShares(address(nvda))
        );
    }

    function invariant_ShortPrincipalNeverTouchedUnderAttack() public view {
        assertGe(
            usdc.balanceOf(address(shortManager)) + shortManager.aaveSuppliedAssets(),
            shortManager.totalShortCollateralUsdc()
        );
    }
}
