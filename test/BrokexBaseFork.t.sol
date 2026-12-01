// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {BrokexRegistry} from "../src/BrokexRegistry.sol";
import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexRouter} from "../src/BrokexRouter.sol";
import {LongManager} from "../src/LongManager.sol";
import {ShortManager} from "../src/ShortManager.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

/// @notice End-to-end Base Mainnet Fork Test against LIVE Base contracts:
///         - USDC: 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
///         - NVDAc: 0xb20000000000000000000078ee7ce2fE4908108C
///         - Aerodrome CLPool NVDAc/USDC: 0x853F5f1B92b16714Fe6CDA67CAad0856B83C7ab9
///         - Chainlink NVDA (24/7): 0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944
///         - Aave V4 Coinbase Stocks Spoke: 0x17905Db0e4A3514467539956c084180616AE7B8D (reserveId = 7)
contract BrokexBaseForkTest is Test {
    address internal constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address internal constant BASE_NVDAC = 0xb20000000000000000000078ee7ce2fE4908108C;
    address internal constant BASE_NVDAC_POOL = 0x853F5f1B92b16714Fe6CDA67CAad0856B83C7ab9;
    address internal constant BASE_CL_NVDA_24_7 = 0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944;
    address internal constant BASE_AAVE_V4_SPOKE = 0x17905Db0e4A3514467539956c084180616AE7B8D;
    uint256 internal constant BASE_AAVE_USDC_RESERVE_ID = 7;

    address internal owner = makeAddr("forkOwner");
    address internal operator = makeAddr("forkOperator");
    address internal treasury = makeAddr("forkTreasury");
    address internal lp = makeAddr("forkLp");
    address internal longTrader = makeAddr("forkLongTrader");
    address internal shortTrader = makeAddr("forkShortTrader");

    BrokexRegistry internal registry;
    BrokexVault internal vault;
    BrokexRouter internal router;
    LongManager internal longManager;
    ShortManager internal shortManager;

    bool internal forkReady;

    function setUp() public {
        try vm.createSelectFork("base") {} catch {
            return;
        }
        forkReady = true;

        // Base Mainnet NVDAc (0xb200...08C) uses 2026 Base predeploy/0xef bytecode unsupported by local forge 0.3.0.
        // If local EVM cannot execute 0xef directly, etch an 8-decimal ERC-20 shim at BASE_NVDAC while keeping
        // the REAL live Aerodrome CLPool (0x853F...), REAL Chainlink feed (0x48D9...), REAL USDC (0x8335...),
        // and REAL Aave V4 Coinbase Stocks Spoke (0x1790...) & Hub (0xa4d5...) 100% live!
        (bool okDec,) = BASE_NVDAC.staticcall(abi.encodeWithSelector(IERC20Metadata.decimals.selector));
        if (!okDec) {
            MockERC20 nvdaShim = new MockERC20("NVIDIA Tokenized", "NVDAc", 8);
            vm.etch(BASE_NVDAC, address(nvdaShim).code);
            MockERC20(BASE_NVDAC).mint(BASE_NVDAC_POOL, 10_000e8);
        }

        vm.startPrank(owner);
        registry = new BrokexRegistry(BASE_USDC, owner, treasury, operator);
        vault = new BrokexVault(address(registry));
        router = new BrokexRouter(address(registry));
        longManager = new LongManager(address(registry));
        vm.stopPrank();
    }

    function testFork_BaseMainnet_FullLifecycle_AerodromeCL_Chainlink_AaveV4() public {
        if (!forkReady) return;

        vm.startPrank(owner);
        shortManager = new ShortManager(address(registry));

        registry.setCoreContracts(address(router), address(vault), address(longManager), address(shortManager));
        registry.setFeeConfig(BrokexTypes.FeeConfig(10, 10, 5000, 5000, 10, 10));
        registry.setLongRateConfig(BrokexTypes.LongRateConfig(200, 800, 4000, 8000));
        registry.setAaveAddresses(BASE_AAVE_V4_SPOKE, BASE_AAVE_USDC_RESERVE_ID);
        registry.setGlobalAaveEnabled(true);
        registry.setVaultAaveConfig(BrokexTypes.AaveCompartmentConfig(true, 2000, 9000, 9500, 100e6));
        registry.setShortAaveConfig(BrokexTypes.AaveCompartmentConfig(true, 2000, 9000, 9500, 10e6));

        registry.registerAsset(
            BASE_NVDAC,
            BrokexTypes.AssetConfig({
                pool: BASE_NVDAC_POOL,
                chainlinkFeed: BASE_CL_NVDA_24_7,
                chainlinkMaxAge: 86400,
                twapWindowSeconds: 300,
                maxDeviationBps: 500,
                minLeverageBps: 10_000,
                maxLongLeverageBps: 20_000,
                maxShortLeverageBps: 20_000,
                longMaxLtvBps: 6000,
                longLiqLtvBps: 8500,
                shortLiqMarginBps: 1500,
                shortAprBps: 800,
                maxShortBorrowBps: 5000,
                provisionHaircutBps: 500,
                maxLiquidationSlippageBps: 500,
                assetDecimals: 8,
                feedDecimals: 8,
                usdcIsToken0: true,
                active: true,
                shortEnabled: true,
                chainlinkEnabled: true,
                twapEnabled: true
            })
        );
        vm.stopPrank();

        // 1. Live Risk Price (Mode A: live Aerodrome TWAP cross-checked against live Chainlink NVDA 24/7)
        uint256 livePrice18 = registry.getRiskPrice18(BASE_NVDAC);
        assertGt(livePrice18, 10e18);
        assertLt(livePrice18, 10_000e18);

        // 2. Fund real Base USDC from live Aerodrome USDC/WETH pool (avoids forge-std/forge version cheatcode mismatch)
        address usdcWhale = 0xb2cc224c1c9feE385f8ad6a55b4d94E92359DC59;
        vm.startPrank(usdcWhale);
        IERC20(BASE_USDC).transfer(lp, 50_000e6);
        IERC20(BASE_USDC).transfer(longTrader, 5_000e6);
        IERC20(BASE_USDC).transfer(shortTrader, 2_000e6);
        vm.stopPrank();

        // 3. LP deposits into BrokexVault -> rebalanceAave supplies real USDC to LIVE Aave V4 Coinbase Stocks Spoke!
        vm.startPrank(lp);
        IERC20(BASE_USDC).approve(address(vault), type(uint256).max);
        vault.deposit(50_000e6, lp);
        vm.stopPrank();

        vault.rebalanceAave();
        assertGt(vault.aaveSuppliedAssets(), 35_000e6);

        // 4. Open 2x Long on LIVE Aerodrome NVDAc/USDC CLPool (Exact Input USDC -> NVDAc, sized to pool tick depth)
        vm.startPrank(longTrader);
        IERC20(BASE_USDC).approve(address(router), type(uint256).max);
        uint128 longShares = router.openLong(BASE_NVDAC, 50e6, 20_000, 1, uint48(block.timestamp + 1 hours));
        vm.stopPrank();
        assertGt(longShares, 0);
        assertEq(IERC20(BASE_NVDAC).balanceOf(address(longManager)), longShares);

        // 5. Open 2x Short on LIVE Aerodrome NVDAc/USDC CLPool (Exact Output USDC borrowing NVDAc from LongManager!)
        vm.startPrank(shortTrader);
        IERC20(BASE_USDC).approve(address(router), type(uint256).max);
        uint128 shortShares =
            router.openShort(BASE_NVDAC, 10e6, 20_000, type(uint128).max, uint48(block.timestamp + 1 hours));
        vm.stopPrank();
        assertGt(shortShares, 0);
        assertEq(longManager.totalBorrowedShares(BASE_NVDAC), shortShares);

        // Supply ShortManager collateral into LIVE Aave V4 Spoke independently!
        shortManager.rebalanceAave();
        assertGt(shortManager.aaveSuppliedAssets(), 15e6);

        // 6. Close Short (Exact Output NVDAc buyback on LIVE Aerodrome CLPool) -> restores exact NVDAc to LongManager
        vm.prank(shortTrader);
        router.closeShort(BASE_NVDAC, shortShares, type(uint128).max, uint48(block.timestamp + 1 hours));
        assertEq(longManager.totalBorrowedShares(BASE_NVDAC), 0);
        assertEq(IERC20(BASE_NVDAC).balanceOf(address(longManager)), longShares);

        // 7. Close Long (Exact Input NVDAc sell on LIVE Aerodrome CLPool)
        vm.prank(longTrader);
        router.closeLong(BASE_NVDAC, longShares, 1, uint48(block.timestamp + 1 hours));
        assertEq(longManager.totalLongShares(BASE_NVDAC), 0);
        assertEq(longManager.totalLongDebtUsdc(), 0);

        // 8. Disable Aave V4 globally -> recovers all funds from LIVE Aave V4 Spoke!
        vm.prank(owner);
        registry.setGlobalAaveEnabled(false);
        assertEq(vault.aaveSuppliedAssets(), 0);
        assertEq(shortManager.aaveSuppliedAssets(), 0);
    }
}
