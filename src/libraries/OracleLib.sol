// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IChainlinkAggregator} from "../interfaces/IChainlinkAggregator.sol";
import {AerodromeLib} from "./AerodromeLib.sol";
import {BrokexTypes} from "./BrokexTypes.sol";

/// @title OracleLib
/// @notice Unified Mode A oracle architecture:
///         - Aerodrome TWAP is ALWAYS the authoritative risk price (long/short health, LTV, liquidations, SL/TP).
///           If Aerodrome TWAP is unavailable, risk-price reads revert with TwapUnavailable (never substituting Chainlink or spot).
///         - Chainlink (when `chainlinkFeed != address(0)`) acts exclusively as an independent price consistency check.
///           If Chainlink is stale (> chainlinkMaxAge), invalid, or unavailable, it is ignored and never becomes the risk price
///           or blocks liquidations.
library OracleLib {
    /// @notice Reads Chainlink if a feed is configured. Never returns valid=true for answer <= 0, updatedAt == 0, or stale rounds.
    function tryGetChainlinkPrice18(BrokexTypes.AssetConfig memory cfg)
        internal
        view
        returns (bool valid, uint256 price18)
    {
        if (cfg.chainlinkFeed == address(0)) {
            return (false, 0);
        }

        try IChainlinkAggregator(cfg.chainlinkFeed).latestRoundData() returns (
            uint80 roundId, int256 answer, uint256, uint256 updatedAt, uint80 answeredInRound
        ) {
            // Invalid answer or uninitialized timestamp is NEVER considered a valid price
            if (answer <= 0 || updatedAt == 0 || answeredInRound < roundId || updatedAt > block.timestamp) {
                return (false, 0);
            }
            // Stale Chainlink is ALWAYS ignored, never blocking
            if (block.timestamp - updatedAt > cfg.chainlinkMaxAge) {
                return (false, 0);
            }

            uint256 raw = uint256(answer);
            if (cfg.feedDecimals <= 18) {
                price18 = raw * (10 ** (18 - cfg.feedDecimals));
            } else {
                price18 = raw / (10 ** (cfg.feedDecimals - 18));
            }
            return (price18 > 0, price18);
        } catch {
            return (false, 0);
        }
    }

    /// @notice Verifies |priceA - priceB| / priceB <= maxDeviationBps.
    function verifyDeviation(uint256 priceA, uint256 priceB, uint16 maxDeviationBps) internal pure {
        if (priceA == 0 || priceB == 0) revert BrokexTypes.OracleDeviationTooHigh();
        uint256 diff = priceA > priceB ? priceA - priceB : priceB - priceA;
        if (Math.mulDiv(diff, BrokexTypes.BPS, priceB) > maxDeviationBps) {
            revert BrokexTypes.OracleDeviationTooHigh();
        }
    }

    /// @notice Checks swap execution price against Chainlink when a Chainlink feed is configured, valid, and fresh.
    ///         Stale or invalid Chainlink (> chainlinkMaxAge) is always ignored and never blocks swaps.
    function verifySwapExecution(BrokexTypes.AssetConfig memory cfg, uint256 execPrice18) internal view {
        if (execPrice18 == 0) revert BrokexTypes.SlippageExceeded();
        (bool valid, uint256 clPrice18) = tryGetChainlinkPrice18(cfg);
        if (valid) {
            verifyDeviation(execPrice18, clPrice18, cfg.maxDeviationBps);
        }
    }

    /// @notice Returns the authoritative Aerodrome TWAP risk price (1e18 USD per 1.0 stock) for health, liquidations, and SL/TP.
    ///         Cross-checks against Chainlink when a feed is configured, valid, and fresh. Never substitutes Chainlink or spot.
    function getRiskPrice18(BrokexTypes.AssetConfig memory cfg) internal view returns (uint256 price18) {
        (bool twapOk, uint256 twapPrice18) = AerodromeLib.tryGetTwapPrice18(
            cfg.pool, cfg.twapWindowSeconds, cfg.usdcIsToken0, cfg.assetDecimals
        );
        if (!twapOk) revert BrokexTypes.TwapUnavailable();

        (bool clValid, uint256 clPrice18) = tryGetChainlinkPrice18(cfg);
        if (clValid) {
            verifyDeviation(twapPrice18, clPrice18, cfg.maxDeviationBps);
        }
        return twapPrice18;
    }
}
