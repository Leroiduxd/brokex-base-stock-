// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IChainlinkAggregator} from "../interfaces/IChainlinkAggregator.sol";
import {AerodromeLib} from "./AerodromeLib.sol";
import {BrokexTypes} from "./BrokexTypes.sol";

/// @title OracleLib
/// @notice Implements the 4 independent per-asset Chainlink / Aerodrome TWAP protection modes:
///         A) CL ON  / TWAP ON  : TWAP mandatory for risk; cross-checked against fresh Chainlink (stale CL ignored)
///         B) CL ON  / TWAP OFF : Fresh Chainlink used; if stale (> chainlinkMaxAge), ignored -> Aerodrome spot
///         C) CL OFF / TWAP ON  : TWAP mandatory for risk; reverts if TWAP unavailable
///         D) CL OFF / TWAP OFF : Both ignored; Aerodrome spot used for all operations including liquidations
library OracleLib {
    /// @notice Reads Chainlink if enabled. Never returns valid=true for answer <= 0, updatedAt == 0, or stale rounds.
    function tryGetChainlinkPrice18(BrokexTypes.AssetConfig memory cfg)
        internal
        view
        returns (bool valid, bool stale, uint256 price18)
    {
        if (!cfg.chainlinkEnabled || cfg.chainlinkFeed == address(0)) {
            return (false, false, 0);
        }

        try IChainlinkAggregator(cfg.chainlinkFeed).latestRoundData() returns (
            uint80 roundId, int256 answer, uint256, uint256 updatedAt, uint80 answeredInRound
        ) {
            // Invalid answer or uninitialized timestamp is NEVER considered a valid price
            if (answer <= 0 || updatedAt == 0 || answeredInRound < roundId || updatedAt > block.timestamp) {
                return (false, false, 0);
            }
            // Stale Chainlink is ALWAYS ignored, never blocking
            if (block.timestamp - updatedAt > cfg.chainlinkMaxAge) {
                return (false, true, 0);
            }

            uint256 raw = uint256(answer);
            if (cfg.feedDecimals <= 18) {
                price18 = raw * (10 ** (18 - cfg.feedDecimals));
            } else {
                price18 = raw / (10 ** (cfg.feedDecimals - 18));
            }
            return (price18 > 0, false, price18);
        } catch {
            return (false, false, 0);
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

    /// @notice Checks swap execution price against Chainlink when Chainlink is enabled, valid, and fresh.
    ///         No systematic TWAP on ordinary Market swaps (per spec section 8).
    ///         Stale Chainlink (> chainlinkMaxAge) is always ignored and never blocks swaps.
    function verifySwapExecution(BrokexTypes.AssetConfig memory cfg, uint256 execPrice18) internal view {
        if (execPrice18 == 0) revert BrokexTypes.SlippageExceeded();
        if (!cfg.chainlinkEnabled) return;

        (bool valid,, uint256 clPrice18) = tryGetChainlinkPrice18(cfg);
        if (valid) {
            verifyDeviation(execPrice18, clPrice18, cfg.maxDeviationBps);
        }
    }

    /// @notice Returns the authoritative risk price (1e18 USD per 1.0 stock) for liquidations, SL/TP, and provisions.
    ///         Strictly follows the 4 configured modes (A/B/C/D).
    function getRiskPrice18(BrokexTypes.AssetConfig memory cfg) internal view returns (uint256 price18) {
        if (cfg.twapEnabled) {
            // Modes A (CL ON / TWAP ON) and C (CL OFF / TWAP ON): TWAP is mandatory
            (bool twapOk, uint256 twapPrice18) = AerodromeLib.tryGetTwapPrice18(
                cfg.pool, cfg.twapWindowSeconds, cfg.usdcIsToken0, cfg.assetDecimals
            );
            if (!twapOk) revert BrokexTypes.TwapUnavailable();

            if (cfg.chainlinkEnabled) {
                // Mode A: cross-check TWAP against Chainlink when Chainlink is valid and fresh
                (bool clValid,, uint256 clPrice18) = tryGetChainlinkPrice18(cfg);
                if (clValid) {
                    verifyDeviation(twapPrice18, clPrice18, cfg.maxDeviationBps);
                }
            }
            return twapPrice18;
        }

        if (cfg.chainlinkEnabled) {
            // Mode B (CL ON / TWAP OFF): use Chainlink when valid & fresh; if stale/invalid, fall back to spot
            (bool clValid,, uint256 clPrice18) = tryGetChainlinkPrice18(cfg);
            if (clValid) {
                return clPrice18;
            }
        }

        // Mode D (CL OFF / TWAP OFF) or Mode B fallback when Chainlink is stale/ignored: Aerodrome spot
        return AerodromeLib.getSpotPrice18(cfg.pool, cfg.usdcIsToken0, cfg.assetDecimals);
    }

    /// @notice Non-reverting variant used exclusively for conservative Vault NAV provision reads
    ///         so an unavailable TWAP on an inactive pool never bricks LP deposits/views.
    function tryGetRiskPrice18(BrokexTypes.AssetConfig memory cfg) internal view returns (bool ok, uint256 price18) {
        if (cfg.twapEnabled) {
            (bool twapOk, uint256 twapPrice18) = AerodromeLib.tryGetTwapPrice18(
                cfg.pool, cfg.twapWindowSeconds, cfg.usdcIsToken0, cfg.assetDecimals
            );
            if (twapOk) return (true, twapPrice18);
        }
        if (cfg.chainlinkEnabled) {
            (bool clValid,, uint256 clPrice18) = tryGetChainlinkPrice18(cfg);
            if (clValid) return (true, clPrice18);
        }
        uint256 spot = AerodromeLib.getSpotPrice18(cfg.pool, cfg.usdcIsToken0, cfg.assetDecimals);
        return (spot > 0, spot);
    }
}
