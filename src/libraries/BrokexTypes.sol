// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

library BrokexTypes {
    uint256 internal constant BPS = 10_000;
    uint256 internal constant WAD = 1e18;
    uint256 internal constant RAY = 1e27;
    uint256 internal constant SECONDS_PER_YEAR = 365 days;
    uint256 internal constant USDC_DECIMALS = 6;
    uint256 internal constant MAX_ASSETS = 32;

    enum OrderType {
        LIMIT_OPEN_LONG,
        LIMIT_OPEN_SHORT,
        LIMIT_CLOSE_LONG,
        LIMIT_CLOSE_SHORT,
        STOP_LOSS_LONG,
        TAKE_PROFIT_LONG,
        STOP_LOSS_SHORT,
        TAKE_PROFIT_SHORT
    }

    struct AssetConfig {
        address pool;
        address chainlinkFeed;
        uint32 chainlinkMaxAge;
        uint32 twapWindowSeconds;
        uint16 maxDeviationBps;
        uint16 minLeverageBps;
        uint16 maxLongLeverageBps;
        uint16 maxShortLeverageBps;
        uint16 longMaxLtvBps;
        uint16 longLiqLtvBps;
        uint16 shortLiqMarginBps;
        uint16 shortAprBps;
        uint16 maxShortBorrowBps;
        uint16 provisionHaircutBps;
        uint16 maxLiquidationSlippageBps;
        uint8 assetDecimals;
        uint8 feedDecimals;
        bool usdcIsToken0;
        bool active;
        bool shortEnabled;
        bool chainlinkEnabled;
        bool twapEnabled;
    }

    struct FeeConfig {
        uint16 longOpenFeeBps;
        uint16 longCloseFeeBps;
        uint16 longOpenBrokexShareBps;
        uint16 longCloseBrokexShareBps;
        uint16 shortOpenFeeBps;
        uint16 shortCloseFeeBps;
    }

    struct LongRateConfig {
        uint16 minAprBps;
        uint16 optimalAprBps;
        uint16 maxAprBps;
        uint16 optimalUtilizationBps;
    }

    struct AaveCompartmentConfig {
        bool enabled;
        uint16 localReserveBps;
        uint16 maxUtilStopDepositBps;
        uint16 criticalUtilWithdrawBps;
        uint128 minDepositUsdc;
    }

    struct LongPosition {
        uint128 shares;
        uint128 debtShares;
        uint128 reservedCloseShares;
        uint128 lastProvisionUsdc;
        uint64 positionEpoch;
    }

    struct PendingLongClose {
        uint128 shares;
        uint128 minUsdcOut;
        uint48 deadline;
    }

    struct ShortPosition {
        uint128 sharesOwed;
        uint128 collateralUsdc;
        uint128 debtNotionalUsdc;
        uint128 accruedInterestUsdc;
        uint128 reservedCloseShares;
        uint128 lastProvisionUsdc;
        uint64 positionEpoch;
        uint48 lastAccrualTime;
        uint16 aprBps;
    }

    struct Order {
        address trader;
        address asset;
        OrderType orderType;
        uint16 leverageBps;
        uint16 maxSlippageBps;
        uint48 expiry;
        uint64 positionEpoch;
        uint128 amount;
        uint128 triggerPrice18;
        bool active;
    }

    struct LongHealth {
        uint256 price18;
        uint256 positionValueUsdc;
        uint256 totalDebtUsdc;
        uint256 ltvBps;
        uint256 maintenanceMarginBps;
        uint256 healthFactorWad;
        uint256 liquidationPrice18;
        bool liquidatable;
    }

    struct ShortHealth {
        uint256 price18;
        uint256 buybackValueUsdc;
        uint256 collateralUsdc;
        uint256 accruedInterestUsdc;
        uint256 remainingEquityUsdc;
        uint256 marginRatioBps;
        uint256 healthFactorWad;
        uint256 liquidationPrice18;
        bool liquidatable;
    }

    // --- Common Custom Errors ---
    error ZeroAddress();
    error ZeroAmount();
    error Unauthorized();
    error InvalidParameter();
    error AssetNotRegistered();
    error AssetAlreadyRegistered();
    error AssetNotActive();
    error ShortNotEnabled();
    error OpensPaused();
    error MaxAssetsReached();
    error DeadlineExpired();
    error SlippageExceeded();
    error InvalidLeverage();
    error MarginTooSmallForFee();
    error LtvExceedsMax();
    error InsufficientPosition();
    error InsufficientFreeShares();
    error InsufficientVaultLiquidity();
    error ShortCapExceeded();
    error NotLiquidatable();
    error NoRecallNeeded();
    error PendingCloseExists();
    error NoPendingClose();
    error PendingCloseNotExpired();
    error InvalidCallback();
    error TwapUnavailable();
    error InvalidChainlinkPrice();
    error OracleDeviationTooHigh();
    error OrderNotActive();
    error OrderExpired();
    error OrderNotExpired();
    error OrderConditionNotMet();
    error OrderStaleEpoch();
    error QueueNotEmpty();
    error NothingToClaim();
    error AaveNotConfigured();
    error BackstopInsufficient();
}
