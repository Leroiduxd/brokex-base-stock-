// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BrokexRegistry} from "../src/BrokexRegistry.sol";
import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexRouter} from "../src/BrokexRouter.sol";
import {LongManager} from "../src/LongManager.sol";
import {ShortManager} from "../src/ShortManager.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

import {MockERC20} from "./mocks/MockERC20.sol";
import {MockAerodromeCLPool} from "./mocks/MockAerodromeCLPool.sol";
import {MockChainlinkAggregator} from "./mocks/MockChainlinkAggregator.sol";
import {MockAaveV4Hub, MockAaveV4Spoke} from "./mocks/MockAaveV4.sol";

abstract contract BaseTest is Test {
    address internal owner = makeAddr("owner");
    address internal operator = makeAddr("operator");
    address internal treasury = makeAddr("treasury");
    address internal keeper = makeAddr("keeper");
    address internal lp1 = makeAddr("lp1");
    address internal lp2 = makeAddr("lp2");
    address internal trader1 = makeAddr("trader1");
    address internal trader2 = makeAddr("trader2");
    address internal shortTrader1 = makeAddr("shortTrader1");
    address internal shortTrader2 = makeAddr("shortTrader2");

    MockERC20 internal usdc;
    MockERC20 internal nvda;
    MockAerodromeCLPool internal nvdaPool;
    MockChainlinkAggregator internal nvdaFeed;
    MockAaveV4Hub internal aaveHub;
    MockAaveV4Spoke internal aaveSpoke;

    BrokexRegistry internal registry;
    BrokexVault internal vault;
    BrokexRouter internal router;
    LongManager internal longManager;
    ShortManager internal shortManager;

    uint256 internal constant INITIAL_NVDA_PRICE_18 = 150e18;
    int256 internal constant INITIAL_NVDA_CL = 150e8;

    function setUp() public virtual {
        vm.warp(1_796_000_000);

        usdc = new MockERC20("USD Coin", "USDC", 6);
        nvda = new MockERC20("NVIDIA Tokenized", "NVDAc", 8);
        nvdaPool = new MockAerodromeCLPool(address(usdc), address(nvda), INITIAL_NVDA_PRICE_18);
        nvdaFeed = new MockChainlinkAggregator(8, INITIAL_NVDA_CL);

        // Seed deep mock DEX liquidity
        usdc.mint(address(nvdaPool), 50_000_000e6);
        nvda.mint(address(nvdaPool), 500_000e8);

        // Mock Aave V4 Hub & Spoke
        aaveHub = new MockAaveV4Hub(address(usdc));
        aaveSpoke = new MockAaveV4Spoke(address(usdc), address(aaveHub));

        // Deploy the 5 core contracts
        vm.startPrank(owner);
        registry = new BrokexRegistry(address(usdc), owner, treasury, operator);
        vault = new BrokexVault(address(registry));
        router = new BrokexRouter(address(registry));
        longManager = new LongManager(address(registry));
        shortManager = new ShortManager(address(registry));

        registry.setCoreContracts(address(router), address(vault), address(longManager), address(shortManager));

        registry.setFeeConfig(
            BrokexTypes.FeeConfig({
                longOpenFeeBps: 10, // 0.10%
                longCloseFeeBps: 10, // 0.10%
                longOpenBrokexShareBps: 5000, // 50% BROKEX / 50% LP
                longCloseBrokexShareBps: 5000, // 50% BROKEX / 50% LP
                shortOpenFeeBps: 10, // 0.10% (100% BROKEX)
                shortCloseFeeBps: 10 // 0.10% (100% BROKEX)
            })
        );

        registry.setLongRateConfig(
            BrokexTypes.LongRateConfig({
                minAprBps: 200, // 2%
                optimalAprBps: 800, // 8%
                maxAprBps: 4000, // 40%
                optimalUtilizationBps: 8000 // 80%
            })
        );

        registry.setAaveAddresses(address(aaveSpoke), 7);
        registry.setVaultAaveConfig(
            BrokexTypes.AaveCompartmentConfig({
                enabled: false,
                localReserveBps: 2000, // 20% local reserve
                maxUtilStopDepositBps: 8500, // stop deposits at 85% Aave util
                criticalUtilWithdrawBps: 9200, // preventive withdraw at 92%
                minDepositUsdc: 100e6
            })
        );
        registry.setShortAaveConfig(
            BrokexTypes.AaveCompartmentConfig({
                enabled: false,
                localReserveBps: 2000,
                maxUtilStopDepositBps: 8500,
                criticalUtilWithdrawBps: 9200,
                minDepositUsdc: 100e6
            })
        );

        registry.registerAsset(
            address(nvda),
            BrokexTypes.AssetConfig({
                pool: address(nvdaPool),
                chainlinkFeed: address(nvdaFeed),
                chainlinkMaxAge: 86400, // 24h
                twapWindowSeconds: 300, // 5 min
                maxDeviationBps: 200, // 2%
                minLeverageBps: 10_000, // 1.0x
                maxLongLeverageBps: 20_000, // 2.0x
                maxShortLeverageBps: 20_000, // 2.0x
                longMaxLtvBps: 6000, // 60% max open LTV
                longLiqLtvBps: 8500, // 85% liquidation LTV
                shortLiqMarginBps: 1500, // 15% maintenance margin
                shortAprBps: 1000, // 10% fixed short APR
                maxShortBorrowBps: 5000, // 50% short cap
                provisionHaircutBps: 500, // 5% haircut
                maxLiquidationSlippageBps: 500, // 5% max public liquidation/recall slippage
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

        // Fund LPs and Traders; Traders ONLY approve Router!
        _fundAndApprove(lp1, 500_000e6, address(vault));
        _fundAndApprove(lp2, 500_000e6, address(vault));
        _fundAndApprove(trader1, 200_000e6, address(router));
        _fundAndApprove(trader2, 200_000e6, address(router));
        _fundAndApprove(shortTrader1, 200_000e6, address(router));
        _fundAndApprove(shortTrader2, 200_000e6, address(router));

        // Initial LP deposit into BrokexVault
        vm.prank(lp1);
        vault.deposit(100_000e6, lp1);
    }

    function _fundAndApprove(address user, uint256 amount, address spender) internal {
        usdc.mint(user, amount);
        vm.prank(user);
        usdc.approve(spender, type(uint256).max);
    }

    function _setNvdaPrice(uint256 price18) internal {
        nvdaPool.setPrice18(price18);
        nvdaFeed.setPrice(int256(price18 / 1e10));
    }

    function _dl() internal view returns (uint48) {
        return uint48(block.timestamp + 1 hours);
    }
}
