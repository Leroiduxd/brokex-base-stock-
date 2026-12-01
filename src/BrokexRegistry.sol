// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IAaveV4Spoke} from "./interfaces/IAaveV4.sol";
import {IAerodromeCLPool} from "./interfaces/IAerodromeCLPool.sol";
import {IChainlinkAggregator} from "./interfaces/IChainlinkAggregator.sol";
import {ILongManager} from "./interfaces/ILongManager.sol";
import {OracleLib} from "./libraries/OracleLib.sol";
import {BrokexTypes} from "./libraries/BrokexTypes.sol";

interface IAaveDisableCallback {
    function withdrawFromAaveOnDisable() external returns (uint256);
}

/// @title BrokexRegistry
/// @notice Central configuration registry for BROKEX V1. Holds zero user or LP funds.
contract BrokexRegistry is Ownable2Step {
    address public immutable usdc;

    address public router;
    address public vault;
    address public longManager;
    address public shortManager;

    address public treasury;
    address public operator;

    address public aaveSpoke;
    address public aaveHub;
    uint256 public aaveUsdcReserveId;
    uint256 public aaveUsdcAssetId;
    bool public globalAaveEnabled;
    bool public opensPaused;

    BrokexTypes.FeeConfig private _feeConfig;
    BrokexTypes.LongRateConfig private _longRateConfig;
    BrokexTypes.AaveCompartmentConfig private _vaultAaveConfig;
    BrokexTypes.AaveCompartmentConfig private _shortAaveConfig;

    address[] private _activeAssets;
    mapping(address => bool) public isAssetRegistered;
    mapping(address => BrokexTypes.AssetConfig) private _assets;

    // --- Events ---
    event MarketUpdated(address indexed asset, address indexed pool, bool active, bool shortEnabled);
    event FeeUpdated(
        uint16 longOpenFeeBps,
        uint16 longCloseFeeBps,
        uint16 longOpenBrokexShareBps,
        uint16 longCloseBrokexShareBps,
        uint16 shortOpenFeeBps,
        uint16 shortCloseFeeBps
    );
    event ParameterUpdated(bytes32 indexed param, uint256 value);
    event AddressUpdated(bytes32 indexed role, address indexed newAddress);

    constructor(address usdc_, address initialOwner_, address treasury_, address operator_) Ownable(initialOwner_) {
        if (usdc_ == address(0) || treasury_ == address(0)) revert BrokexTypes.ZeroAddress();
        usdc = usdc_;
        treasury = treasury_;
        operator = operator_;
    }

    // -------------------------------------------------------------------------
    // Core Wiring & Roles
    // -------------------------------------------------------------------------

    function setCoreContracts(address router_, address vault_, address longManager_, address shortManager_)
        external
        onlyOwner
    {
        if (
            router_ == address(0) || vault_ == address(0) || longManager_ == address(0)
                || shortManager_ == address(0)
        ) {
            revert BrokexTypes.ZeroAddress();
        }
        router = router_;
        vault = vault_;
        longManager = longManager_;
        shortManager = shortManager_;

        emit AddressUpdated("ROUTER", router_);
        emit AddressUpdated("VAULT", vault_);
        emit AddressUpdated("LONG_MANAGER", longManager_);
        emit AddressUpdated("SHORT_MANAGER", shortManager_);
    }

    function setTreasury(address treasury_) external onlyOwner {
        if (treasury_ == address(0)) revert BrokexTypes.ZeroAddress();
        treasury = treasury_;
        emit AddressUpdated("TREASURY", treasury_);
    }

    function setOperator(address operator_) external onlyOwner {
        operator = operator_;
        emit AddressUpdated("OPERATOR", operator_);
    }

    function setOpensPaused(bool paused) external onlyOwner {
        opensPaused = paused;
        emit ParameterUpdated("OPENS_PAUSED", paused ? 1 : 0);
    }

    // -------------------------------------------------------------------------
    // Asset Markets & Independent Oracle Configuration
    // -------------------------------------------------------------------------

    function registerAsset(address asset, BrokexTypes.AssetConfig calldata cfg) external onlyOwner {
        if (asset == address(0) || asset == usdc) revert BrokexTypes.ZeroAddress();
        if (isAssetRegistered[asset]) revert BrokexTypes.AssetAlreadyRegistered();
        if (_activeAssets.length >= BrokexTypes.MAX_ASSETS) revert BrokexTypes.MaxAssetsReached();

        BrokexTypes.AssetConfig memory validated = _validateAndEnrichAsset(asset, cfg);
        isAssetRegistered[asset] = true;
        _activeAssets.push(asset);
        _assets[asset] = validated;

        emit MarketUpdated(asset, validated.pool, validated.active, validated.shortEnabled);
    }

    function updateAssetConfig(address asset, BrokexTypes.AssetConfig calldata cfg) external onlyOwner {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        BrokexTypes.AssetConfig memory validated = _validateAndEnrichAsset(asset, cfg);
        _assets[asset] = validated;

        emit MarketUpdated(asset, validated.pool, validated.active, validated.shortEnabled);
    }

    function setAssetStatus(address asset, bool active, bool shortEnabled) external onlyOwner {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        BrokexTypes.AssetConfig storage cfg = _assets[asset];
        cfg.active = active;
        cfg.shortEnabled = shortEnabled;

        emit MarketUpdated(asset, cfg.pool, active, shortEnabled);
    }

    /// @notice Independently configures Chainlink and TWAP protections for a registered asset.
    function setAssetOracleConfig(
        address asset,
        address chainlinkFeed,
        bool chainlinkEnabled,
        bool twapEnabled,
        uint32 chainlinkMaxAge,
        uint16 maxDeviationBps,
        uint32 twapWindowSeconds
    ) external onlyOwner {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        BrokexTypes.AssetConfig storage cfg = _assets[asset];

        if (chainlinkEnabled) {
            if (chainlinkFeed == address(0)) revert BrokexTypes.ZeroAddress();
            if (chainlinkMaxAge < 60 || chainlinkMaxAge > 7 days) revert BrokexTypes.InvalidParameter();
        }
        if (twapEnabled) {
            if (twapWindowSeconds < 60 || twapWindowSeconds > 3600) revert BrokexTypes.InvalidParameter();
        }
        if (maxDeviationBps < 10 || maxDeviationBps > 5000) revert BrokexTypes.InvalidParameter();

        cfg.chainlinkFeed = chainlinkFeed;
        cfg.chainlinkEnabled = chainlinkEnabled;
        cfg.twapEnabled = twapEnabled;
        cfg.chainlinkMaxAge = chainlinkMaxAge;
        cfg.maxDeviationBps = maxDeviationBps;
        cfg.twapWindowSeconds = twapWindowSeconds;
        cfg.feedDecimals = chainlinkFeed == address(0) ? 0 : IChainlinkAggregator(chainlinkFeed).decimals();

        emit ParameterUpdated("ASSET_ORACLE_UPDATED", uint256(uint160(asset)));
    }

    function setAssetShortApr(address asset, uint16 shortAprBps) external onlyOwner {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        if (shortAprBps > 10_000) revert BrokexTypes.InvalidParameter();
        _assets[asset].shortAprBps = shortAprBps;
        emit ParameterUpdated("SHORT_APR_BPS", shortAprBps);
    }

    function setAssetMaxLiquidationSlippage(address asset, uint16 maxLiquidationSlippageBps) external onlyOwner {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        if (maxLiquidationSlippageBps < 10 || maxLiquidationSlippageBps > 5000) revert BrokexTypes.InvalidParameter();
        _assets[asset].maxLiquidationSlippageBps = maxLiquidationSlippageBps;
        emit ParameterUpdated("MAX_LIQ_SLIPPAGE_BPS", maxLiquidationSlippageBps);
    }

    function setAssetRiskParams(
        address asset,
        uint16 minLeverageBps,
        uint16 maxLongLeverageBps,
        uint16 maxShortLeverageBps,
        uint16 longMaxLtvBps,
        uint16 longLiqLtvBps,
        uint16 shortLiqMarginBps,
        uint16 maxShortBorrowBps,
        uint16 provisionHaircutBps
    ) external onlyOwner {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        _validateRiskBounds(
            minLeverageBps,
            maxLongLeverageBps,
            maxShortLeverageBps,
            longMaxLtvBps,
            longLiqLtvBps,
            shortLiqMarginBps,
            maxShortBorrowBps,
            provisionHaircutBps
        );
        BrokexTypes.AssetConfig storage cfg = _assets[asset];
        cfg.minLeverageBps = minLeverageBps;
        cfg.maxLongLeverageBps = maxLongLeverageBps;
        cfg.maxShortLeverageBps = maxShortLeverageBps;
        cfg.longMaxLtvBps = longMaxLtvBps;
        cfg.longLiqLtvBps = longLiqLtvBps;
        cfg.shortLiqMarginBps = shortLiqMarginBps;
        cfg.maxShortBorrowBps = maxShortBorrowBps;
        cfg.provisionHaircutBps = provisionHaircutBps;

        emit ParameterUpdated("ASSET_RISK_UPDATED", uint256(uint160(asset)));
    }

    // -------------------------------------------------------------------------
    // Fees & Interest Rate Configuration
    // -------------------------------------------------------------------------

    function setFeeConfig(BrokexTypes.FeeConfig calldata cfg) external onlyOwner {
        if (
            cfg.longOpenFeeBps > 500 || cfg.longCloseFeeBps > 500 || cfg.shortOpenFeeBps > 500
                || cfg.shortCloseFeeBps > 500 || cfg.longOpenBrokexShareBps > BrokexTypes.BPS
                || cfg.longCloseBrokexShareBps > BrokexTypes.BPS
        ) {
            revert BrokexTypes.InvalidParameter();
        }
        _feeConfig = cfg;
        emit FeeUpdated(
            cfg.longOpenFeeBps,
            cfg.longCloseFeeBps,
            cfg.longOpenBrokexShareBps,
            cfg.longCloseBrokexShareBps,
            cfg.shortOpenFeeBps,
            cfg.shortCloseFeeBps
        );
    }

    function setLongRateConfig(BrokexTypes.LongRateConfig calldata cfg) external onlyOwner {
        if (
            cfg.minAprBps > cfg.optimalAprBps || cfg.optimalAprBps > cfg.maxAprBps || cfg.maxAprBps > 20_000
                || cfg.optimalUtilizationBps < 1000 || cfg.optimalUtilizationBps > 9500
        ) {
            revert BrokexTypes.InvalidParameter();
        }

        // Checkpoint all accrued long interest under the previous rate curve atomically before updating parameters
        if (longManager != address(0)) {
            ILongManager(longManager).accrueLongInterest();
        }

        _longRateConfig = cfg;
        emit ParameterUpdated("LONG_RATE_OPTIMAL_APR", cfg.optimalAprBps);
    }

    // -------------------------------------------------------------------------
    // Aave V4 Configuration (Global + Independent Vault & Short Compartments)
    // -------------------------------------------------------------------------

    function setAaveAddresses(address spoke_, uint256 usdcReserveId_) external onlyOwner {
        if (spoke_ == address(0)) revert BrokexTypes.ZeroAddress();
        IAaveV4Spoke.Reserve memory res = IAaveV4Spoke(spoke_).getReserve(usdcReserveId_);
        if (res.underlying != usdc || res.hub == address(0)) revert BrokexTypes.InvalidParameter();

        aaveSpoke = spoke_;
        aaveHub = res.hub;
        aaveUsdcReserveId = usdcReserveId_;
        aaveUsdcAssetId = res.assetId;

        emit AddressUpdated("AAVE_SPOKE", spoke_);
        emit AddressUpdated("AAVE_HUB", res.hub);
        emit ParameterUpdated("AAVE_USDC_RESERVE_ID", usdcReserveId_);
    }

    function setGlobalAaveEnabled(bool enabled) external onlyOwner {
        if (enabled && aaveSpoke == address(0)) revert BrokexTypes.AaveNotConfigured();
        globalAaveEnabled = enabled;
        emit ParameterUpdated("GLOBAL_AAVE_ENABLED", enabled ? 1 : 0);

        if (!enabled) {
            _tryWithdrawCompartment(vault);
            _tryWithdrawCompartment(shortManager);
        }
    }

    function setVaultAaveConfig(BrokexTypes.AaveCompartmentConfig calldata cfg) external onlyOwner {
        _validateAaveConfig(cfg);
        _vaultAaveConfig = cfg;
        emit ParameterUpdated("VAULT_AAVE_ENABLED", cfg.enabled ? 1 : 0);

        if (!cfg.enabled) {
            _tryWithdrawCompartment(vault);
        }
    }

    function setShortAaveConfig(BrokexTypes.AaveCompartmentConfig calldata cfg) external onlyOwner {
        _validateAaveConfig(cfg);
        _shortAaveConfig = cfg;
        emit ParameterUpdated("SHORT_AAVE_ENABLED", cfg.enabled ? 1 : 0);

        if (!cfg.enabled) {
            _tryWithdrawCompartment(shortManager);
        }
    }

    // -------------------------------------------------------------------------
    // Views
    // -------------------------------------------------------------------------

    function isOwnerOrOperator(address account) external view returns (bool) {
        return account == owner() || (operator != address(0) && account == operator);
    }

    function getAssetConfig(address asset) external view returns (BrokexTypes.AssetConfig memory) {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        return _assets[asset];
    }

    function getActiveAssets() external view returns (address[] memory) {
        return _activeAssets;
    }

    function getFeeConfig() external view returns (BrokexTypes.FeeConfig memory) {
        return _feeConfig;
    }

    function getLongRateConfig() external view returns (BrokexTypes.LongRateConfig memory) {
        return _longRateConfig;
    }

    function getVaultAaveConfig() external view returns (BrokexTypes.AaveCompartmentConfig memory) {
        return _vaultAaveConfig;
    }

    function getShortAaveConfig() external view returns (BrokexTypes.AaveCompartmentConfig memory) {
        return _shortAaveConfig;
    }

    function getRiskPrice18(address asset) external view returns (uint256) {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        return OracleLib.getRiskPrice18(_assets[asset]);
    }

    function tryGetRiskPrice18(address asset) external view returns (bool ok, uint256 price18) {
        if (!isAssetRegistered[asset]) return (false, 0);
        return OracleLib.tryGetRiskPrice18(_assets[asset]);
    }

    function verifySwapExecution(address asset, uint256 execPrice18) external view {
        if (!isAssetRegistered[asset]) revert BrokexTypes.AssetNotRegistered();
        OracleLib.verifySwapExecution(_assets[asset], execPrice18);
    }

    // -------------------------------------------------------------------------
    // Internal Validation
    // -------------------------------------------------------------------------

    function _validateAndEnrichAsset(address asset, BrokexTypes.AssetConfig calldata cfg)
        internal
        view
        returns (BrokexTypes.AssetConfig memory out)
    {
        if (cfg.pool == address(0)) revert BrokexTypes.ZeroAddress();
        address t0 = IAerodromeCLPool(cfg.pool).token0();
        address t1 = IAerodromeCLPool(cfg.pool).token1();
        bool usdcIs0;
        if (t0 == usdc && t1 == asset) {
            usdcIs0 = true;
        } else if (t0 == asset && t1 == usdc) {
            usdcIs0 = false;
        } else {
            revert BrokexTypes.InvalidParameter();
        }

        if (cfg.chainlinkEnabled) {
            if (cfg.chainlinkFeed == address(0)) revert BrokexTypes.ZeroAddress();
            if (cfg.chainlinkMaxAge < 60 || cfg.chainlinkMaxAge > 7 days) revert BrokexTypes.InvalidParameter();
        }
        if (cfg.twapEnabled) {
            if (cfg.twapWindowSeconds < 60 || cfg.twapWindowSeconds > 3600) revert BrokexTypes.InvalidParameter();
        }
        if (cfg.maxDeviationBps < 10 || cfg.maxDeviationBps > 5000) revert BrokexTypes.InvalidParameter();
        if (cfg.maxLiquidationSlippageBps < 10 || cfg.maxLiquidationSlippageBps > 5000) {
            revert BrokexTypes.InvalidParameter();
        }
        if (cfg.shortAprBps > 10_000) revert BrokexTypes.InvalidParameter();

        _validateRiskBounds(
            cfg.minLeverageBps,
            cfg.maxLongLeverageBps,
            cfg.maxShortLeverageBps,
            cfg.longMaxLtvBps,
            cfg.longLiqLtvBps,
            cfg.shortLiqMarginBps,
            cfg.maxShortBorrowBps,
            cfg.provisionHaircutBps
        );

        out = cfg;
        out.usdcIsToken0 = usdcIs0;
        out.assetDecimals = IERC20Metadata(asset).decimals();
        out.feedDecimals = cfg.chainlinkFeed == address(0) ? 0 : IChainlinkAggregator(cfg.chainlinkFeed).decimals();
    }

    function _validateRiskBounds(
        uint16 minLev,
        uint16 maxLongLev,
        uint16 maxShortLev,
        uint16 longMaxLtv,
        uint16 longLiqLtv,
        uint16 shortLiqMargin,
        uint16 maxShortBorrow,
        uint16 provisionHaircut
    ) internal pure {
        if (
            minLev < BrokexTypes.BPS || maxLongLev < minLev || maxLongLev > 50_000 || maxShortLev < minLev
                || maxShortLev > 50_000 || longMaxLtv == 0 || longMaxLtv >= longLiqLtv || longLiqLtv > 9500
                || shortLiqMargin < 500 || shortLiqMargin > 5000 || maxShortBorrow > 9000 || provisionHaircut > 3000
        ) {
            revert BrokexTypes.InvalidParameter();
        }
    }

    function _validateAaveConfig(BrokexTypes.AaveCompartmentConfig calldata cfg) internal view {
        if (cfg.enabled && aaveSpoke == address(0)) revert BrokexTypes.AaveNotConfigured();
        if (
            cfg.localReserveBps > BrokexTypes.BPS || cfg.maxUtilStopDepositBps == 0
                || cfg.maxUtilStopDepositBps >= cfg.criticalUtilWithdrawBps || cfg.criticalUtilWithdrawBps > 9900
        ) {
            revert BrokexTypes.InvalidParameter();
        }
    }

    function _tryWithdrawCompartment(address target) internal {
        if (target == address(0)) return;
        try IAaveDisableCallback(target).withdrawFromAaveOnDisable() {} catch {}
    }
}
