// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {BrokexRegistry} from "../src/BrokexRegistry.sol";
import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexRouter} from "../src/BrokexRouter.sol";
import {LongManager} from "../src/LongManager.sol";
import {ShortManager} from "../src/ShortManager.sol";
import {IAerodromeCLPool} from "../src/interfaces/IAerodromeCLPool.sol";
import {IChainlinkAggregator} from "../src/interfaces/IChainlinkAggregator.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @dev Local Foundry revm simulation shim ONLY for Base Mainnet native predeploy `0xef` (NVDAc).
///      Never deployed or broadcast on-chain.
contract NvdacPredeployRevmShim {
    function name() external pure returns (string memory) {
        return "NVIDIA Corporation";
    }

    function symbol() external pure returns (string memory) {
        return "NVDAc";
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }
}

/// @title DeployBaseMainnet
/// @notice Production Foundry deployment script for BROKEX V1 on Base Mainnet (Chain ID 8453).
///         Deploys the 5-contract architecture in a minimal initial configuration:
///         - Single market: NVDAc (LONG ONLY, max 2x leverage, 60% max open LTV, 80% liq LTV)
///         - SHORT trading completely disabled (`shortEnabled = false`, `maxShortBorrowBps = 0`)
///         - Aave V4 completely disabled (`globalAaveEnabled = false`, `aaveSpoke = address(0)`)
///         - Two-wallet ops: Wallet 1 = Deployer/Owner/Treasury (operator = address(0)), Wallet 2 = Keeper (external)
///         - Idempotent resume support via EXISTING_* env vars in case of mid-deployment RPC/nonce interruption.
contract DeployBaseMainnet is Script {
    uint256 public constant BASE_CHAIN_ID = 8453;

    // Canonical Base Mainnet external addresses
    address public constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address public constant BASE_NVDAC = 0xb20000000000000000000078ee7ce2fE4908108C;
    address public constant BASE_NVDAC_POOL = 0x853F5f1B92b16714Fe6CDA67CAad0856B83C7ab9;
    address public constant BASE_CL_NVDA_24_7 = 0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944;

    struct DeployParams {
        address owner;
        address treasury;
        address keeper;
        address usdc;
        address nvdac;
        address nvdacPool;
        address chainlinkNvdaFeed;
        address existingRegistry;
        address existingVault;
        address existingRouter;
        address existingLongManager;
        address existingShortManager;
    }

    struct DeployedContracts {
        BrokexRegistry registry;
        BrokexVault vault;
        BrokexRouter router;
        LongManager longManager;
        ShortManager shortManager;
    }

    error WrongChainId(uint256 actual, uint256 expected);
    error SignerOwnerMismatch(address signer, address expectedOwner);
    error InvalidExternalContract(address target, string reason);
    error ResumeMismatch(string contractName, address existingAddr);
    error VerificationFailed(string check);

    /// @notice Main CLI entrypoint (`forge script script/DeployBaseMainnet.s.sol --rpc-url ...`).
    function run() external returns (DeployedContracts memory deployed) {
        uint256 deployerPrivateKey = vm.envUint("PRIVATE_KEY");
        address signer = vm.addr(deployerPrivateKey);

        DeployParams memory p = DeployParams({
            owner: vm.envAddress("OWNER_ADDRESS"),
            treasury: vm.envAddress("TREASURY_ADDRESS"),
            keeper: vm.envAddress("KEEPER_ADDRESS"),
            usdc: BASE_USDC,
            nvdac: BASE_NVDAC,
            nvdacPool: BASE_NVDAC_POOL,
            chainlinkNvdaFeed: BASE_CL_NVDA_24_7,
            existingRegistry: vm.envOr("EXISTING_REGISTRY", address(0)),
            existingVault: vm.envOr("EXISTING_VAULT", address(0)),
            existingRouter: vm.envOr("EXISTING_ROUTER", address(0)),
            existingLongManager: vm.envOr("EXISTING_LONG_MANAGER", address(0)),
            existingShortManager: vm.envOr("EXISTING_SHORT_MANAGER", address(0))
        });

        if (block.chainid != BASE_CHAIN_ID) revert WrongChainId(block.chainid, BASE_CHAIN_ID);
        if (signer != p.owner) revert SignerOwnerMismatch(signer, p.owner);

        _installLocalPredeployShimIfNeeded(p.nvdac);
        _preflightValidate(p);

        vm.startBroadcast(deployerPrivateKey);
        deployed = _deployAndConfigure(p, true);
        vm.stopBroadcast();

        _postDeployVerify(p, deployed, true);
        _printSummary(p, deployed);
    }

    /// @notice Two-step alternative (Step 1): deploys all 5 contracts, wires Registry, sets Fee/Rate/Aave=OFF,
    ///         WITHOUT calling registerAsset(NVDAc) so Foundry's full on-chain replay simulation succeeds cleanly.
    function runCoreOnly() external returns (DeployedContracts memory deployed) {
        uint256 deployerPrivateKey = vm.envUint("PRIVATE_KEY");
        address signer = vm.addr(deployerPrivateKey);

        DeployParams memory p = _loadEnvParams();
        if (block.chainid != BASE_CHAIN_ID) revert WrongChainId(block.chainid, BASE_CHAIN_ID);
        if (signer != p.owner) revert SignerOwnerMismatch(signer, p.owner);

        // Validate non-0xef targets directly on fork
        if (p.usdc.code.length == 0 || IERC20Metadata(p.usdc).decimals() != 6) {
            revert InvalidExternalContract(p.usdc, "USDC invalid");
        }
        if (p.nvdac.code.length == 0) revert InvalidExternalContract(p.nvdac, "NVDAc has no bytecode");

        vm.startBroadcast(deployerPrivateKey);
        deployed = _deployAndConfigure(p, false);
        vm.stopBroadcast();

        _postDeployVerify(p, deployed, false);
        _printSummary(p, deployed);
    }

    /// @notice Two-step alternative (Step 2): registers NVDAc on an already-deployed Registry (`EXISTING_*` env vars).
    ///         Note: Base Mainnet NVDAc (`0xb200...08C`) uses a 0xef native predeploy sentinel, so when broadcasting
    ///         Step 2 via Foundry 0.3.0 pass `--skip-simulation` after verifying `cast call $NVDAC "decimals()(uint8)"` == 8.
    function runRegisterNvdacOnly() external returns (DeployedContracts memory deployed) {
        uint256 deployerPrivateKey = vm.envUint("PRIVATE_KEY");
        address signer = vm.addr(deployerPrivateKey);

        DeployParams memory p = _loadEnvParams();
        if (block.chainid != BASE_CHAIN_ID) revert WrongChainId(block.chainid, BASE_CHAIN_ID);
        if (signer != p.owner) revert SignerOwnerMismatch(signer, p.owner);
        if (
            p.existingRegistry == address(0) || p.existingVault == address(0) || p.existingRouter == address(0)
                || p.existingLongManager == address(0) || p.existingShortManager == address(0)
        ) {
            revert ResumeMismatch("Missing EXISTING_* env vars", address(0));
        }

        _installLocalPredeployShimIfNeeded(p.nvdac);
        _preflightValidate(p);

        vm.startBroadcast(deployerPrivateKey);
        deployed = _deployAndConfigure(p, true);
        vm.stopBroadcast();

        _postDeployVerify(p, deployed, true);
        _printSummary(p, deployed);
    }

    /// @notice Reusable deployment entrypoint for local and Base-fork test harnesses (without env/chainId/broadcast).
    function deployForTest(DeployParams memory p) external returns (DeployedContracts memory deployed) {
        _preflightValidate(p);
        vm.startPrank(p.owner);
        deployed = _deployAndConfigure(p, true);
        vm.stopPrank();
        _postDeployVerify(p, deployed, true);
    }

    function _loadEnvParams() internal view returns (DeployParams memory p) {
        p = DeployParams({
            owner: vm.envAddress("OWNER_ADDRESS"),
            treasury: vm.envAddress("TREASURY_ADDRESS"),
            keeper: vm.envAddress("KEEPER_ADDRESS"),
            usdc: BASE_USDC,
            nvdac: BASE_NVDAC,
            nvdacPool: BASE_NVDAC_POOL,
            chainlinkNvdaFeed: BASE_CL_NVDA_24_7,
            existingRegistry: vm.envOr("EXISTING_REGISTRY", address(0)),
            existingVault: vm.envOr("EXISTING_VAULT", address(0)),
            existingRouter: vm.envOr("EXISTING_ROUTER", address(0)),
            existingLongManager: vm.envOr("EXISTING_LONG_MANAGER", address(0)),
            existingShortManager: vm.envOr("EXISTING_SHORT_MANAGER", address(0))
        });
    }

    /// @dev Base Mainnet `NVDAc` (`0xb200...08C`) returns a 1-byte `0xef` sentinel on `eth_getCode` while executing
    ///      natively on Base RPC nodes. Local `revm` (Foundry 0.3.0) cannot run `0xef`; when detected in local
    ///      simulation, etch an 8-decimal metadata shim strictly in local revm memory (never broadcast on-chain).
    function _installLocalPredeployShimIfNeeded(address nvdac) internal {
        if (nvdac.code.length == 1 && nvdac.code[0] == 0xef) {
            (bool okDec,) = nvdac.staticcall(abi.encodeWithSelector(IERC20Metadata.decimals.selector));
            if (!okDec) {
                console2.log(
                    "[INFO] Detected Base 0xef predeploy sentinel on NVDAc; installing local revm metadata shim (not broadcast)."
                );
                vm.etch(nvdac, address(new NvdacPredeployRevmShim()).code);
            }
        }
    }

    /// @notice Returns the authoritative NVDAc market config for Base Mainnet V1 (LONG ONLY, Mode A, max 2x).
    function buildNvdacConfig(address pool, address chainlinkFeed)
        public
        pure
        returns (BrokexTypes.AssetConfig memory)
    {
        return BrokexTypes.AssetConfig({
            pool: pool,
            chainlinkFeed: chainlinkFeed,
            chainlinkMaxAge: 86400, // 24h
            twapWindowSeconds: 300, // 5 min Aerodrome TWAP
            maxDeviationBps: 200, // 2.00% max deviation vs Chainlink
            minLeverageBps: 10_000, // 1.0x min leverage
            maxLongLeverageBps: 20_000, // 2.0x max LONG leverage
            maxShortLeverageBps: 10_000, // minimal valid bound required by Registry (shortEnabled = false)
            longMaxLtvBps: 6000, // 60% max LTV at open
            longLiqLtvBps: 8000, // 80% liquidation LTV
            shortLiqMarginBps: 1500, // minimal valid bound required by Registry (shortEnabled = false)
            shortAprBps: 0, // disabled / 0%
            maxShortBorrowBps: 0, // 0% borrow cap (extra defense-in-depth while SHORT is off)
            maxLiquidationSlippageBps: 500, // 5.00% max public liquidation slippage (within [10, 5000])
            assetDecimals: 8, // overwritten on-chain by NVDAc.decimals()
            feedDecimals: 8, // overwritten on-chain by Chainlink.decimals()
            usdcIsToken0: true, // overwritten on-chain from pool.token0()/token1()
            active: true,
            shortEnabled: false
        });
    }

    function buildFeeConfig() public pure returns (BrokexTypes.FeeConfig memory) {
        return BrokexTypes.FeeConfig({
            longOpenFeeBps: 10, // 0.10%
            longCloseFeeBps: 10, // 0.10%
            longOpenBrokexShareBps: 5000, // 50% BROKEX / 50% LP
            longCloseBrokexShareBps: 5000, // 50% BROKEX / 50% LP
            shortOpenFeeBps: 10, // 0.10%
            shortCloseFeeBps: 10 // 0.10%
        });
    }

    function buildLongRateConfig() public pure returns (BrokexTypes.LongRateConfig memory) {
        return BrokexTypes.LongRateConfig({
            minAprBps: 200, // 2.00%
            optimalAprBps: 800, // 8.00%
            maxAprBps: 4000, // 40.00%
            optimalUtilizationBps: 8000 // 80.00%
        });
    }

    function buildDisabledAaveConfig() public pure returns (BrokexTypes.AaveCompartmentConfig memory) {
        return BrokexTypes.AaveCompartmentConfig({
            enabled: false,
            localReserveBps: 10_000, // 100% kept locally
            maxUtilStopDepositBps: 8500, // valid bound (required < criticalUtilWithdrawBps)
            criticalUtilWithdrawBps: 9200, // valid bound (required <= 9900)
            minDepositUsdc: 0
        });
    }

    // -------------------------------------------------------------------------
    // Internal Preflight, Deployment & Post-Deploy Verification
    // -------------------------------------------------------------------------

    function _preflightValidate(DeployParams memory p) internal view {
        if (p.owner == address(0)) revert InvalidExternalContract(p.owner, "OWNER_ADDRESS is zero");
        if (p.treasury == address(0)) revert InvalidExternalContract(p.treasury, "TREASURY_ADDRESS is zero");
        if (p.keeper == address(0)) revert InvalidExternalContract(p.keeper, "KEEPER_ADDRESS is zero");

        if (p.usdc.code.length == 0) revert InvalidExternalContract(p.usdc, "USDC has no bytecode");
        if (p.nvdac.code.length == 0) revert InvalidExternalContract(p.nvdac, "NVDAc has no bytecode");
        if (p.nvdacPool.code.length == 0) revert InvalidExternalContract(p.nvdacPool, "Pool has no bytecode");
        if (p.chainlinkNvdaFeed.code.length == 0) {
            revert InvalidExternalContract(p.chainlinkNvdaFeed, "Chainlink feed has no bytecode");
        }

        if (IERC20Metadata(p.usdc).decimals() != 6) {
            revert InvalidExternalContract(p.usdc, "USDC decimals != 6");
        }
        if (IERC20Metadata(p.nvdac).decimals() != 8) {
            revert InvalidExternalContract(p.nvdac, "NVDAc decimals != 8");
        }

        address t0 = IAerodromeCLPool(p.nvdacPool).token0();
        address t1 = IAerodromeCLPool(p.nvdacPool).token1();
        bool matchesPair = (t0 == p.usdc && t1 == p.nvdac) || (t0 == p.nvdac && t1 == p.usdc);
        if (!matchesPair) revert InvalidExternalContract(p.nvdacPool, "Aerodrome pool pair mismatch");

        if (IChainlinkAggregator(p.chainlinkNvdaFeed).decimals() != 8) {
            revert InvalidExternalContract(p.chainlinkNvdaFeed, "Chainlink decimals != 8");
        }
    }

    function _deployAndConfigure(DeployParams memory p, bool registerNvdac)
        internal
        returns (DeployedContracts memory d)
    {
        // 1. Deploy BrokexRegistry (or validate & resume existing)
        if (p.existingRegistry == address(0)) {
            d.registry = new BrokexRegistry(p.usdc, p.owner, p.treasury, address(0));
        } else {
            if (p.existingRegistry.code.length == 0) revert ResumeMismatch("BrokexRegistry", p.existingRegistry);
            d.registry = BrokexRegistry(p.existingRegistry);
            if (d.registry.usdc() != p.usdc || d.registry.owner() != p.owner || d.registry.operator() != address(0)) {
                revert ResumeMismatch("BrokexRegistry", p.existingRegistry);
            }
        }

        // 2. Deploy BrokexVault (or validate & resume existing)
        if (p.existingVault == address(0)) {
            d.vault = new BrokexVault(address(d.registry));
        } else {
            if (p.existingVault.code.length == 0) revert ResumeMismatch("BrokexVault", p.existingVault);
            d.vault = BrokexVault(p.existingVault);
            if (address(d.vault.registry()) != address(d.registry)) {
                revert ResumeMismatch("BrokexVault", p.existingVault);
            }
        }

        // 3. Deploy BrokexRouter (or validate & resume existing)
        if (p.existingRouter == address(0)) {
            d.router = new BrokexRouter(address(d.registry));
        } else {
            if (p.existingRouter.code.length == 0) revert ResumeMismatch("BrokexRouter", p.existingRouter);
            d.router = BrokexRouter(p.existingRouter);
            if (address(d.router.registry()) != address(d.registry)) {
                revert ResumeMismatch("BrokexRouter", p.existingRouter);
            }
        }

        // 4. Deploy LongManager (or validate & resume existing)
        if (p.existingLongManager == address(0)) {
            d.longManager = new LongManager(address(d.registry));
        } else {
            if (p.existingLongManager.code.length == 0) {
                revert ResumeMismatch("LongManager", p.existingLongManager);
            }
            d.longManager = LongManager(p.existingLongManager);
            if (address(d.longManager.registry()) != address(d.registry)) {
                revert ResumeMismatch("LongManager", p.existingLongManager);
            }
        }

        // 5. Deploy ShortManager (or validate & resume existing; required by 5-contract wiring, SHORT disabled)
        if (p.existingShortManager == address(0)) {
            d.shortManager = new ShortManager(address(d.registry));
        } else {
            if (p.existingShortManager.code.length == 0) {
                revert ResumeMismatch("ShortManager", p.existingShortManager);
            }
            d.shortManager = ShortManager(p.existingShortManager);
            if (address(d.shortManager.registry()) != address(d.registry)) {
                revert ResumeMismatch("ShortManager", p.existingShortManager);
            }
        }

        // 6. Wire core contracts into Registry (idempotent check on resume)
        if (
            d.registry.router() == address(0) && d.registry.vault() == address(0)
                && d.registry.longManager() == address(0) && d.registry.shortManager() == address(0)
        ) {
            d.registry.setCoreContracts(
                address(d.router), address(d.vault), address(d.longManager), address(d.shortManager)
            );
        } else if (
            d.registry.router() != address(d.router) || d.registry.vault() != address(d.vault)
                || d.registry.longManager() != address(d.longManager)
                || d.registry.shortManager() != address(d.shortManager)
        ) {
            revert ResumeMismatch("CoreWiring", address(d.registry));
        }

        // 7. Configure FeeConfig and LongRateConfig
        d.registry.setFeeConfig(buildFeeConfig());
        d.registry.setLongRateConfig(buildLongRateConfig());

        // 8. Explicitly initialize Aave V4 as DISABLED (never call setAaveAddresses)
        BrokexTypes.AaveCompartmentConfig memory noAave = buildDisabledAaveConfig();
        d.registry.setGlobalAaveEnabled(false);
        d.registry.setVaultAaveConfig(noAave);
        d.registry.setShortAaveConfig(noAave);

        // 9. Register NVDAc ONLY (LONG ONLY, max 2x leverage)
        if (registerNvdac) {
            BrokexTypes.AssetConfig memory nvdacCfg = buildNvdacConfig(p.nvdacPool, p.chainlinkNvdaFeed);
            if (!d.registry.isAssetRegistered(p.nvdac)) {
                d.registry.registerAsset(p.nvdac, nvdacCfg);
            } else {
                d.registry.updateAssetConfig(p.nvdac, nvdacCfg);
            }
        }
    }

    function _postDeployVerify(DeployParams memory p, DeployedContracts memory d, bool verifyNvdac) internal view {
        // Core addresses & ownership
        if (d.registry.usdc() != p.usdc) revert VerificationFailed("registry.usdc");
        if (d.registry.owner() != p.owner) revert VerificationFailed("registry.owner");
        if (d.registry.treasury() != p.treasury) revert VerificationFailed("registry.treasury");
        if (d.registry.operator() != address(0)) revert VerificationFailed("registry.operator != 0");
        if (p.keeper != p.owner && d.registry.isOwnerOrOperator(p.keeper)) {
            revert VerificationFailed("keeper must have zero admin rights");
        }
        if (d.registry.router() != address(d.router)) revert VerificationFailed("wiring.router");
        if (d.registry.vault() != address(d.vault)) revert VerificationFailed("wiring.vault");
        if (d.registry.longManager() != address(d.longManager)) revert VerificationFailed("wiring.longManager");
        if (d.registry.shortManager() != address(d.shortManager)) revert VerificationFailed("wiring.shortManager");
        if (d.registry.opensPaused()) revert VerificationFailed("opensPaused");

        // Explicit Aave V4 disabled checks
        if (d.registry.globalAaveEnabled()) revert VerificationFailed("globalAaveEnabled");
        if (d.registry.aaveSpoke() != address(0)) revert VerificationFailed("aaveSpoke != 0");
        if (d.registry.aaveHub() != address(0)) revert VerificationFailed("aaveHub != 0");
        if (d.registry.getVaultAaveConfig().enabled) revert VerificationFailed("vaultAave.enabled");
        if (d.registry.getShortAaveConfig().enabled) revert VerificationFailed("shortAave.enabled");

        // Vault checks
        if (d.vault.asset() != p.usdc) revert VerificationFailed("vault.asset");
        if (d.vault.decimals() != 9) revert VerificationFailed("vault.decimals");
        if (d.vault.aaveSuppliedAssets() != 0) revert VerificationFailed("vault.aaveSuppliedAssets");

        // NVDAc ONLY + LONG ONLY checks
        if (!verifyNvdac) return;
        address[] memory active = d.registry.getActiveAssets();
        if (active.length != 1 || active[0] != p.nvdac) revert VerificationFailed("activeAssets != [NVDAc]");
        BrokexTypes.AssetConfig memory cfg = d.registry.getAssetConfig(p.nvdac);
        if (!cfg.active) revert VerificationFailed("NVDAc not active");
        if (cfg.shortEnabled) revert VerificationFailed("NVDAc shortEnabled must be false");
        if (cfg.maxShortBorrowBps != 0) revert VerificationFailed("NVDAc maxShortBorrowBps != 0");
        if (cfg.minLeverageBps != 10_000 || cfg.maxLongLeverageBps != 20_000) {
            revert VerificationFailed("NVDAc leverage bounds");
        }
        if (cfg.longMaxLtvBps != 6000 || cfg.longLiqLtvBps != 8000) {
            revert VerificationFailed("NVDAc LTV bounds");
        }
        if (cfg.chainlinkFeed != p.chainlinkNvdaFeed || cfg.chainlinkMaxAge != 86400) {
            revert VerificationFailed("NVDAc Chainlink config");
        }
        if (cfg.twapWindowSeconds != 300 || cfg.maxDeviationBps != 200) {
            revert VerificationFailed("NVDAc TWAP/deviation config");
        }
        if (cfg.maxLiquidationSlippageBps != 500) revert VerificationFailed("NVDAc maxLiquidationSlippageBps");
        if (cfg.assetDecimals != 8 || cfg.feedDecimals != 8) revert VerificationFailed("NVDAc decimals");

        // Fee & Long rate verification
        BrokexTypes.FeeConfig memory fc = d.registry.getFeeConfig();
        if (
            fc.longOpenFeeBps != 10 || fc.longCloseFeeBps != 10 || fc.longOpenBrokexShareBps != 5000
                || fc.longCloseBrokexShareBps != 5000 || fc.shortOpenFeeBps != 10 || fc.shortCloseFeeBps != 10
        ) {
            revert VerificationFailed("FeeConfig");
        }
        BrokexTypes.LongRateConfig memory rc = d.registry.getLongRateConfig();
        if (
            rc.minAprBps != 200 || rc.optimalAprBps != 800 || rc.maxAprBps != 4000
                || rc.optimalUtilizationBps != 8000
        ) {
            revert VerificationFailed("LongRateConfig");
        }

        // Verify live Mode A risk price (Aerodrome TWAP cross-checked by Chainlink 24/7)
        uint256 riskPrice = d.registry.getRiskPrice18(p.nvdac);
        if (riskPrice == 0) revert VerificationFailed("riskPrice == 0");
    }

    function _printSummary(DeployParams memory p, DeployedContracts memory d) internal view {
        console2.log("==============================================================");
        console2.log("BROKEX V1 BASE MAINNET DEPLOYMENT (V1 LONG ONLY - NVDAC)");
        console2.log("==============================================================");
        console2.log("Chain ID            :", block.chainid);
        console2.log("USDC                :", p.usdc);
        console2.log("NVDAc               :", p.nvdac);
        console2.log("Aerodrome Pool      :", p.nvdacPool);
        console2.log("Chainlink NVDA 24/7 :", p.chainlinkNvdaFeed);
        console2.log("--------------------------------------------------------------");
        console2.log("Owner (Wallet 1)    :", p.owner);
        console2.log("Treasury (Wallet 1) :", p.treasury);
        console2.log("Operator            :", address(0));
        console2.log("Keeper (Wallet 2)   :", p.keeper);
        console2.log("--------------------------------------------------------------");
        console2.log("BrokexRegistry      :", address(d.registry));
        console2.log("BrokexVault         :", address(d.vault));
        console2.log("BrokexRouter        :", address(d.router));
        console2.log("LongManager         :", address(d.longManager));
        console2.log("ShortManager        :", address(d.shortManager));
        console2.log("--------------------------------------------------------------");
        console2.log("Short Trading       : DISABLED (shortEnabled=false, borrowCap=0)");
        console2.log("Aave V4             : DISABLED (global=false, spoke=0x0)");
        if (d.registry.isAssetRegistered(p.nvdac)) {
            console2.log("NVDAc Risk Price 18 :", d.registry.getRiskPrice18(p.nvdac));
        } else {
            console2.log("NVDAc Registration  : PENDING (runCoreOnly mode)");
        }
        console2.log("==============================================================");
    }
}
