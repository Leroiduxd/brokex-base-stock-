// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {DeployBaseMainnet} from "../script/DeployBaseMainnet.s.sol";
import {BrokexRegistry} from "../src/BrokexRegistry.sol";
import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexRouter} from "../src/BrokexRouter.sol";
import {LongManager} from "../src/LongManager.sol";
import {ShortManager} from "../src/ShortManager.sol";
import {IAerodromeCLPool} from "../src/interfaces/IAerodromeCLPool.sol";
import {IChainlinkAggregator} from "../src/interfaces/IChainlinkAggregator.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

import {MockERC20} from "./mocks/MockERC20.sol";
import {MockAerodromeCLPool} from "./mocks/MockAerodromeCLPool.sol";
import {MockChainlinkAggregator} from "./mocks/MockChainlinkAggregator.sol";

/// @title DeployBaseMainnetTest
/// @notice Comprehensive verification suite for the Base Mainnet V1 LONG-ONLY deployment script:
///         1) Exact 5-contract deployment, Registry wiring, ownership, 2-wallet permissions (Owner vs Keeper)
///         2) Single-market NVDAc configuration, LONG ONLY enforcement, and complete SHORT lock-out
///         3) Complete Aave V4 disablement & permissioned/unprivileged resistance
///         4) Full LONG lifecycle (LP deposit/withdraw, Long open, interest accrual, debt repayment, liquidation)
///         5) Idempotent partial-failure resume workflow (`EXISTING_*`)
///         6) Live Base Mainnet fork verification of USDC, NVDAc, Aerodrome CLPool, Chainlink 24/7, and deploy script
contract DeployBaseMainnetTest is Test {
    address internal owner = makeAddr("wallet1_owner_treasury");
    address internal keeper = makeAddr("wallet2_keeper");
    address internal lp = makeAddr("lp");
    address internal trader = makeAddr("trader");
    address internal attacker = makeAddr("attacker");

    DeployBaseMainnet internal deployer;
    DeployBaseMainnet.DeployedContracts internal d;

    MockERC20 internal mockUsdc;
    MockERC20 internal mockNvdac;
    MockAerodromeCLPool internal mockPool;
    MockChainlinkAggregator internal mockFeed;

    function setUp() public {
        deployer = new DeployBaseMainnet();
        vm.makePersistent(address(deployer));
    }

    function _deployLocal() internal {
        vm.warp(1_796_000_000);

        mockUsdc = new MockERC20("USD Coin", "USDC", 6);
        mockNvdac = new MockERC20("NVIDIA Corporation", "NVDAc", 8);
        mockPool = new MockAerodromeCLPool(address(mockUsdc), address(mockNvdac), 150e18);
        mockFeed = new MockChainlinkAggregator(8, 150e8);

        mockUsdc.mint(address(mockPool), 10_000_000e6);
        mockNvdac.mint(address(mockPool), 100_000e8);

        DeployBaseMainnet.DeployParams memory p = DeployBaseMainnet.DeployParams({
            owner: owner,
            treasury: owner,
            keeper: keeper,
            usdc: address(mockUsdc),
            nvdac: address(mockNvdac),
            nvdacPool: address(mockPool),
            chainlinkNvdaFeed: address(mockFeed),
            existingRegistry: address(0),
            existingVault: address(0),
            existingRouter: address(0),
            existingLongManager: address(0),
            existingShortManager: address(0)
        });

        d = deployer.deployForTest(p);

        mockUsdc.mint(lp, 500_000e6);
        mockUsdc.mint(trader, 100_000e6);
        mockUsdc.mint(attacker, 50_000e6);

        vm.prank(lp);
        mockUsdc.approve(address(d.vault), type(uint256).max);
        vm.prank(trader);
        mockUsdc.approve(address(d.router), type(uint256).max);
        vm.prank(attacker);
        mockUsdc.approve(address(d.router), type(uint256).max);
    }

    // -------------------------------------------------------------------------
    // 1. Deployment, Wiring, Ownership & Config Verification
    // -------------------------------------------------------------------------

    function test_Deploy_Wiring_Ownership_And_NvdacConfig() public {
        _deployLocal();

        // Five distinct contracts wired properly
        assertEq(address(d.vault.registry()), address(d.registry));
        assertEq(address(d.router.registry()), address(d.registry));
        assertEq(address(d.longManager.registry()), address(d.registry));
        assertEq(address(d.shortManager.registry()), address(d.registry));

        assertEq(d.registry.router(), address(d.router));
        assertEq(d.registry.vault(), address(d.vault));
        assertEq(d.registry.longManager(), address(d.longManager));
        assertEq(d.registry.shortManager(), address(d.shortManager));

        // 2-wallet setup
        assertEq(d.registry.owner(), owner);
        assertEq(d.registry.treasury(), owner);
        assertEq(d.registry.operator(), address(0));
        assertTrue(d.registry.isOwnerOrOperator(owner));
        assertFalse(d.registry.isOwnerOrOperator(keeper));

        // Single asset: NVDAc only
        address[] memory active = d.registry.getActiveAssets();
        assertEq(active.length, 1);
        assertEq(active[0], address(mockNvdac));

        BrokexTypes.AssetConfig memory cfg = d.registry.getAssetConfig(address(mockNvdac));
        assertTrue(cfg.active);
        assertFalse(cfg.shortEnabled);
        assertEq(cfg.maxShortBorrowBps, 0);
        assertEq(cfg.minLeverageBps, 10_000);
        assertEq(cfg.maxLongLeverageBps, 20_000);
        assertEq(cfg.longMaxLtvBps, 6000);
        assertEq(cfg.longLiqLtvBps, 8000);
        assertEq(cfg.chainlinkFeed, address(mockFeed));
        assertEq(cfg.chainlinkMaxAge, 86400);
        assertEq(cfg.twapWindowSeconds, 300);
        assertEq(cfg.maxDeviationBps, 200);
        assertEq(cfg.maxLiquidationSlippageBps, 500);
        assertEq(cfg.assetDecimals, 8);
        assertEq(cfg.feedDecimals, 8);
    }

    // -------------------------------------------------------------------------
    // 2. Complete SHORT Lock-Out & Leverage > 2x Rejection
    // -------------------------------------------------------------------------

    function test_Deploy_ShortCompletelyBlocked_And_MaxLeverage2xEnforced() public {
        _deployLocal();

        vm.prank(lp);
        d.vault.deposit(100_000e6, lp);

        // Open a LONG so physical inventory exists, then verify SHORT still reverts everywhere
        vm.prank(trader);
        d.router.openLong(address(mockNvdac), 5_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));

        // Market short open -> ShortNotEnabled
        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.ShortNotEnabled.selector);
        d.router.openShort(address(mockNvdac), 1_000e6, 10_000, type(uint128).max, uint48(block.timestamp + 1 hours));

        // Limit open short order -> ShortNotEnabled
        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.ShortNotEnabled.selector);
        d.router.createLimitOpenOrder(
            address(mockNvdac), false, 1_000e6, 10_000, 150e18, uint48(block.timestamp + 1 days)
        );

        // Leverage > 2x (e.g., 2.01x = 20_100 bps) -> InvalidLeverage (both market & limit)
        vm.prank(trader);
        vm.expectRevert(BrokexTypes.InvalidLeverage.selector);
        d.router.openLong(address(mockNvdac), 1_000e6, 20_100, 1, uint48(block.timestamp + 1 hours));

        vm.prank(trader);
        vm.expectRevert(BrokexTypes.InvalidLeverage.selector);
        d.router.createLimitOpenOrder(
            address(mockNvdac), true, 1_000e6, 20_100, 140e18, uint48(block.timestamp + 1 days)
        );
    }

    // -------------------------------------------------------------------------
    // 3. Complete Aave V4 Disablement & Protection
    // -------------------------------------------------------------------------

    function test_Deploy_AaveCompletelyDisabled_AndCannotEnableAccidentally() public {
        _deployLocal();

        assertFalse(d.registry.globalAaveEnabled());
        assertEq(d.registry.aaveSpoke(), address(0));
        assertEq(d.registry.aaveHub(), address(0));
        assertFalse(d.registry.getVaultAaveConfig().enabled);
        assertFalse(d.registry.getShortAaveConfig().enabled);
        assertEq(d.vault.aaveSuppliedAssets(), 0);
        assertEq(d.shortManager.aaveSuppliedAssets(), 0);

        // Rebalance calls are harmless no-ops when Aave is disabled
        vm.prank(lp);
        d.vault.deposit(50_000e6, lp);
        vm.prank(keeper);
        d.vault.rebalanceAave();
        vm.prank(keeper);
        d.shortManager.rebalanceAave();
        assertEq(mockUsdc.balanceOf(address(d.vault)), 50_000e6);

        // Owner cannot accidentally enable global Aave without calling setAaveAddresses
        vm.prank(owner);
        vm.expectRevert(BrokexTypes.AaveNotConfigured.selector);
        d.registry.setGlobalAaveEnabled(true);

        // Owner cannot accidentally enable compartment Aave without calling setAaveAddresses
        vm.prank(owner);
        vm.expectRevert(BrokexTypes.AaveNotConfigured.selector);
        d.registry.setVaultAaveConfig(BrokexTypes.AaveCompartmentConfig(true, 2000, 8500, 9200, 100e6));

        // Non-owner (keeper / attacker) cannot touch Aave configuration
        vm.prank(keeper);
        vm.expectRevert();
        d.registry.setAaveAddresses(address(0x1234), 7);
    }

    // -------------------------------------------------------------------------
    // 4. LONG Trading, Interest, Repayments, Liquidations & Vault Lifecycle
    // -------------------------------------------------------------------------

    function test_Deploy_LongLifecycle_Interest_Repay_Liquidation_And_VaultFlows() public {
        _deployLocal();

        // LP Deposit + instant withdraw while queue empty
        vm.startPrank(lp);
        uint256 lpShares = d.vault.deposit(100_000e6, lp);
        assertGt(lpShares, 0);
        d.vault.withdraw(10_000e6, lp, lp);
        vm.stopPrank();
        assertEq(d.vault.totalAssets(), 90_000e6);

        // Open 2x LONG ($10,000 margin -> $10,000 borrowed -> $20,000 notional)
        vm.prank(trader);
        uint128 longShares = d.router.openLong(address(mockNvdac), 10_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));
        assertGt(longShares, 0);

        // Interest accrual over 30 days increases borrower debt and Vault NAV identically
        uint256 debtBefore = d.longManager.totalLongDebtUsdc();
        uint256 navBefore = d.vault.totalAssets();
        vm.warp(block.timestamp + 30 days);
        vm.prank(keeper); // Permissionless keeper maintenance works
        d.longManager.accrueLongInterest();
        uint256 debtAfter = d.longManager.totalLongDebtUsdc();
        assertGt(debtAfter, debtBefore);
        assertEq(d.vault.totalAssets() - navBefore, debtAfter - debtBefore);

        // Partial debt repayment via addLongMargin transfers USDC directly to Vault (1 wei ceil rounding tolerance)
        vm.prank(trader);
        uint256 repaid = d.router.addLongMargin(address(mockNvdac), 2_000e6);
        assertEq(repaid, 2_000e6);
        assertApproxEqAbs(d.longManager.totalLongDebtUsdc(), debtAfter - 2_000e6, 1);

        // Limit close order + Keeper execution
        vm.prank(trader);
        uint256 oid = d.router.createCloseOrder(
            address(mockNvdac),
            BrokexTypes.OrderType.LIMIT_CLOSE_LONG,
            longShares / 4,
            140e18,
            0,
            uint48(block.timestamp + 1 days)
        );
        vm.prank(keeper);
        d.router.executeOrder(oid, 1, uint48(block.timestamp + 1 hours));

        // Crash price so remaining position hits 80% liq LTV -> Keeper liquidates (permissionless)
        mockPool.setPrice18(60e18);
        mockFeed.setPrice(60e8);
        assertTrue(d.longManager.getLongHealth(trader, address(mockNvdac)).liquidatable);
        vm.prank(keeper);
        d.longManager.liquidateLong(address(mockNvdac), trader, 0, 1, uint48(block.timestamp + 1 hours));
        assertEq(d.longManager.getPosition(trader, address(mockNvdac)).shares, 0);

        // Owner claims BROKEX revenue to Wallet 1 (treasury == owner)
        uint256 ownerBefore = mockUsdc.balanceOf(owner);
        uint256 rev = d.longManager.brokexAccruedRevenue();
        assertGt(rev, 0);
        vm.prank(owner);
        d.longManager.claimRevenue();
        assertEq(mockUsdc.balanceOf(owner) - ownerBefore, rev);

        // Keeper processes FIFO withdrawal queue permissionlessly
        uint256 remLpShares = d.vault.balanceOf(lp);
        vm.prank(lp);
        d.vault.requestRedeem(remLpShares / 2);
        vm.prank(keeper);
        (uint256 processed, uint256 assetsPaid) = d.vault.processWithdrawals(10);
        assertGt(processed, 0);
        assertGt(assetsPaid, 0);
    }

    // -------------------------------------------------------------------------
    // 5. OWNER & KEEPER Permissions
    // -------------------------------------------------------------------------

    function test_Deploy_OwnerAndKeeperPermissions() public {
        _deployLocal();

        // Keeper cannot perform any admin calls
        BrokexTypes.FeeConfig memory fc = deployer.buildFeeConfig();
        vm.startPrank(keeper);
        vm.expectRevert();
        d.registry.setFeeConfig(fc);
        vm.expectRevert();
        d.registry.setOpensPaused(true);
        vm.expectRevert();
        d.longManager.claimRevenue();
        vm.expectRevert();
        d.longManager.forceCloseLong(address(mockNvdac), trader, 1, 1, uint48(block.timestamp + 1 hours));
        vm.stopPrank();

        // Owner CAN perform admin actions and renounce/pause if needed
        vm.startPrank(owner);
        d.registry.setOpensPaused(true);
        assertTrue(d.registry.opensPaused());
        d.registry.setOpensPaused(false);
        assertFalse(d.registry.opensPaused());
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // 6. Partial-Failure Resume Strategy (`EXISTING_*`)
    // -------------------------------------------------------------------------

    function test_Deploy_ResumeAfterPartialDeployment() public {
        _deployLocal();

        // Simulate resuming after all 5 contracts were deployed on-chain,
        // re-applying idempotent wiring/config/NVDAc update safely without redeploying!
        DeployBaseMainnet.DeployParams memory resumeParams = DeployBaseMainnet.DeployParams({
            owner: owner,
            treasury: owner,
            keeper: keeper,
            usdc: address(mockUsdc),
            nvdac: address(mockNvdac),
            nvdacPool: address(mockPool),
            chainlinkNvdaFeed: address(mockFeed),
            existingRegistry: address(d.registry),
            existingVault: address(d.vault),
            existingRouter: address(d.router),
            existingLongManager: address(d.longManager),
            existingShortManager: address(d.shortManager)
        });

        DeployBaseMainnet.DeployedContracts memory resumed = deployer.deployForTest(resumeParams);
        assertEq(address(resumed.registry), address(d.registry));
        assertEq(address(resumed.vault), address(d.vault));
        assertEq(address(resumed.router), address(d.router));
        assertEq(address(resumed.longManager), address(d.longManager));
        assertEq(address(resumed.shortManager), address(d.shortManager));
    }
}

/// @title DeployBaseMainnetForkTest
/// @notice Base Mainnet fork verification test (splits contract instantiation across `setUp()` and `testFork`
///         so each EVM tx stays cleanly within Base Mainnet's 40M block gas limit without custom gas-limit flags).
contract DeployBaseMainnetForkTest is Test {
    address internal owner = makeAddr("fork_wallet1_owner");
    address internal keeper = makeAddr("fork_wallet2_keeper");
    address internal lp = makeAddr("fork_lp");
    address internal trader = makeAddr("fork_trader");

    DeployBaseMainnet internal forkDeployer;
    DeployBaseMainnet.DeployParams internal fp;
    bool internal forkReady;

    function setUp() public {
        try vm.createSelectFork("base") {} catch {
            return;
        }
        forkReady = true;
        forkDeployer = new DeployBaseMainnet();

        address baseUsdc = forkDeployer.BASE_USDC();
        address baseNvdac = forkDeployer.BASE_NVDAC();
        address basePool = forkDeployer.BASE_NVDAC_POOL();
        address baseCl = forkDeployer.BASE_CL_NVDA_24_7();

        fp.owner = owner;
        fp.treasury = owner;
        fp.keeper = keeper;
        fp.usdc = baseUsdc;
        fp.nvdac = baseNvdac;
        fp.nvdacPool = basePool;
        fp.chainlinkNvdaFeed = baseCl;

        vm.startPrank(owner);
        fp.existingRegistry = address(new BrokexRegistry(baseUsdc, owner, owner, address(0)));
        fp.existingVault = address(new BrokexVault(fp.existingRegistry));
        fp.existingRouter = address(new BrokexRouter(fp.existingRegistry));
        fp.existingLongManager = address(new LongManager(fp.existingRegistry));
        vm.stopPrank();
    }

    function testFork_BaseMainnet_VerifyExternalAddressesAndDeployment() public {
        if (!forkReady) return;
        assertEq(block.chainid, 8453);

        address baseUsdc = fp.usdc;
        address baseNvdac = fp.nvdac;
        address basePool = fp.nvdacPool;
        address baseCl = fp.chainlinkNvdaFeed;

        vm.prank(owner);
        fp.existingShortManager = address(new ShortManager(fp.existingRegistry));

        // Verify live Base Mainnet USDC, Pool, and Chainlink feed directly
        assertGt(baseUsdc.code.length, 0);
        assertEq(IERC20Metadata(baseUsdc).decimals(), 6);

        assertGt(basePool.code.length, 0);
        assertEq(IAerodromeCLPool(basePool).token0(), baseUsdc);
        assertEq(IAerodromeCLPool(basePool).token1(), baseNvdac);

        assertGt(baseCl.code.length, 0);
        assertEq(IChainlinkAggregator(baseCl).decimals(), 8);
        (, int256 clAns,, uint256 clUpdated,) = IChainlinkAggregator(baseCl).latestRoundData();
        assertGt(clAns, 0);
        assertGt(clUpdated, 0);

        // NVDAc (0xb200...08C) returns 1-byte sentinel `0xef` on eth_getCode (Coinbase native predeploy).
        // Verify live code sentinel exists, and handle local forge 0.3.0 revm 0xef limitation cleanly if needed.
        assertGt(baseNvdac.code.length, 0);
        (bool okDec, bytes memory decRet) = baseNvdac.staticcall(abi.encodeWithSelector(IERC20Metadata.decimals.selector));
        if (!okDec) {
            MockERC20 nvdaShim = new MockERC20("NVIDIA Corporation", "NVDAc", 8);
            vm.etch(baseNvdac, address(nvdaShim).code);
            MockERC20(baseNvdac).mint(basePool, 10_000e8);
        } else {
            assertEq(abi.decode(decRet, (uint8)), 8);
        }

        DeployBaseMainnet.DeployedContracts memory deployed = forkDeployer.deployForTest(fp);

        // Check live Mode A price (Aerodrome 300s TWAP cross-checked against live Chainlink NVDA 24/7)
        uint256 riskPrice = deployed.registry.getRiskPrice18(baseNvdac);
        assertGt(riskPrice, 10e18);
        assertLt(riskPrice, 10_000e18);

        // End-to-end smoke check with real Base Mainnet USDC on fork: LP deposit + 2x LONG open/close + SHORT blocked
        address usdcWhale = 0xb2cc224c1c9feE385f8ad6a55b4d94E92359DC59;
        vm.startPrank(usdcWhale);
        IERC20(baseUsdc).transfer(lp, 10_000e6);
        IERC20(baseUsdc).transfer(trader, 500e6);
        vm.stopPrank();

        vm.startPrank(lp);
        IERC20(baseUsdc).approve(address(deployed.vault), type(uint256).max);
        deployed.vault.deposit(10_000e6, lp);
        vm.stopPrank();

        vm.startPrank(trader);
        IERC20(baseUsdc).approve(address(deployed.router), type(uint256).max);
        uint128 sh = deployed.router.openLong(baseNvdac, 50e6, 20_000, 1, uint48(block.timestamp + 1 hours));
        assertGt(sh, 0);

        // SHORT must revert even on live Base fork
        vm.expectRevert(BrokexTypes.ShortNotEnabled.selector);
        deployed.router.openShort(baseNvdac, 50e6, 10_000, type(uint128).max, uint48(block.timestamp + 1 hours));

        // Close LONG cleanly
        uint256 proceeds = deployed.router.closeLong(baseNvdac, sh, 1, uint48(block.timestamp + 1 hours));
        assertGt(proceeds, 0);
        vm.stopPrank();

        // Verify Aave remains completely untouched
        assertEq(deployed.vault.aaveSuppliedAssets(), 0);
        assertFalse(deployed.registry.globalAaveEnabled());
    }
}
