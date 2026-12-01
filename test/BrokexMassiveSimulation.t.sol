// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SimEngine} from "./sim/SimEngine.sol";

/// @title BrokexMassiveSimulationTest
/// @notice Massive randomized financial simulation across 8 initial capital tiers (50 to 50,000 USDC),
///         62 independent sequences/seeds, 3 tokenized assets, up to 100 LPs, and extreme stress scenarios.
contract BrokexMassiveSimulationTest is SimEngine {
    struct CampaignCfg {
        string tag;
        uint256 initCap;
        uint256 numLps;
        uint256 numTraders;
        bool aaveEnabled;
        uint256 seed;
        uint256 numOps;
        bool highVol;
        bool tiny;
        bool emitSeries;
    }

    function _runCampaign(
        string memory tag,
        uint256 initCap,
        uint256 numLps,
        uint256 numTraders,
        bool aaveEnabled,
        uint256 seed,
        uint256 numOps,
        bool highVol,
        bool tiny,
        bool emitSeries
    ) internal {
        CampaignCfg memory c =
            CampaignCfg(tag, initCap, numLps, numTraders, aaveEnabled, seed, numOps, highVol, tiny, emitSeries);
        _initProtocol(c.initCap, c.numLps, c.numTraders, c.aaveEnabled);
        _runSequence(c.seed, c.numOps, c.highVol, c.tiny, c.emitSeries, c.tag);
        _logCampaignSummary(c.tag, c.initCap, c.seed);

        assertEq(stats.invariantViolations, 0, "Invariant violation detected");
        assertEq(stats.partialRevertMutations, 0, "Partial state mutation after revert");
        assertEq(stats.maxNavGap, 0, "NAV mismatch vs independent model");
    }

    // =========================================================================
    // Campaign 1: 50 USDC (7 seeds)
    // =========================================================================
    function test_Cap50_S1() public { _runCampaign("CAP_50", 50e6, 5, 6, true, 1001, 3000, false, true, true); }
    function test_Cap50_S2() public { _runCampaign("CAP_50", 50e6, 5, 6, true, 1002, 3000, false, true, false); }
    function test_Cap50_S3() public { _runCampaign("CAP_50", 50e6, 5, 6, true, 1003, 3000, false, true, false); }
    function test_Cap50_S4() public { _runCampaign("CAP_50", 50e6, 5, 6, true, 1004, 3000, false, true, false); }
    function test_Cap50_S5() public { _runCampaign("CAP_50", 50e6, 5, 6, true, 1005, 3000, false, true, false); }
    function test_Cap50_S6() public { _runCampaign("CAP_50", 50e6, 5, 6, true, 1006, 3000, false, true, false); }
    function test_Cap50_S7() public { _runCampaign("CAP_50", 50e6, 5, 6, true, 1007, 3000, false, true, false); }

    // =========================================================================
    // Campaign 2: 100 USDC (7 seeds)
    // =========================================================================
    function test_Cap100_S1() public { _runCampaign("CAP_100", 100e6, 6, 6, true, 2001, 3000, false, true, true); }
    function test_Cap100_S2() public { _runCampaign("CAP_100", 100e6, 6, 6, true, 2002, 3000, false, true, false); }
    function test_Cap100_S3() public { _runCampaign("CAP_100", 100e6, 6, 6, true, 2003, 3000, false, true, false); }
    function test_Cap100_S4() public { _runCampaign("CAP_100", 100e6, 6, 6, true, 2004, 3000, false, true, false); }
    function test_Cap100_S5() public { _runCampaign("CAP_100", 100e6, 6, 6, true, 2005, 3000, false, true, false); }
    function test_Cap100_S6() public { _runCampaign("CAP_100", 100e6, 6, 6, true, 2006, 3000, false, true, false); }
    function test_Cap100_S7() public { _runCampaign("CAP_100", 100e6, 6, 6, true, 2007, 3000, false, true, false); }

    // =========================================================================
    // Campaign 3: 200 USDC (7 seeds)
    // =========================================================================
    function test_Cap200_S1() public { _runCampaign("CAP_200", 200e6, 6, 6, true, 3001, 3000, false, false, true); }
    function test_Cap200_S2() public { _runCampaign("CAP_200", 200e6, 6, 6, true, 3002, 3000, false, false, false); }
    function test_Cap200_S3() public { _runCampaign("CAP_200", 200e6, 6, 6, true, 3003, 3000, false, false, false); }
    function test_Cap200_S4() public { _runCampaign("CAP_200", 200e6, 6, 6, true, 3004, 3000, false, false, false); }
    function test_Cap200_S5() public { _runCampaign("CAP_200", 200e6, 6, 6, true, 3005, 3000, false, false, false); }
    function test_Cap200_S6() public { _runCampaign("CAP_200", 200e6, 6, 6, true, 3006, 3000, false, false, false); }
    function test_Cap200_S7() public { _runCampaign("CAP_200", 200e6, 6, 6, true, 3007, 3000, false, false, false); }

    // =========================================================================
    // Campaign 4: 500 USDC (7 seeds)
    // =========================================================================
    function test_Cap500_S1() public { _runCampaign("CAP_500", 500e6, 8, 8, true, 4001, 3000, false, false, true); }
    function test_Cap500_S2() public { _runCampaign("CAP_500", 500e6, 8, 8, true, 4002, 3000, false, false, false); }
    function test_Cap500_S3() public { _runCampaign("CAP_500", 500e6, 8, 8, true, 4003, 3000, false, false, false); }
    function test_Cap500_S4() public { _runCampaign("CAP_500", 500e6, 8, 8, true, 4004, 3000, false, false, false); }
    function test_Cap500_S5() public { _runCampaign("CAP_500", 500e6, 8, 8, true, 4005, 3000, false, false, false); }
    function test_Cap500_S6() public { _runCampaign("CAP_500", 500e6, 8, 8, true, 4006, 3000, false, false, false); }
    function test_Cap500_S7() public { _runCampaign("CAP_500", 500e6, 8, 8, true, 4007, 3000, false, false, false); }

    // =========================================================================
    // Campaign 5: 1,000 USDC (7 seeds)
    // =========================================================================
    function test_Cap1000_S1() public { _runCampaign("CAP_1000", 1_000e6, 10, 8, true, 5001, 3000, false, false, true); }
    function test_Cap1000_S2() public { _runCampaign("CAP_1000", 1_000e6, 10, 8, true, 5002, 3000, false, false, false); }
    function test_Cap1000_S3() public { _runCampaign("CAP_1000", 1_000e6, 10, 8, true, 5003, 3000, false, false, false); }
    function test_Cap1000_S4() public { _runCampaign("CAP_1000", 1_000e6, 10, 8, true, 5004, 3000, false, false, false); }
    function test_Cap1000_S5() public { _runCampaign("CAP_1000", 1_000e6, 10, 8, true, 5005, 3000, false, false, false); }
    function test_Cap1000_S6() public { _runCampaign("CAP_1000", 1_000e6, 10, 8, true, 5006, 3000, false, false, false); }
    function test_Cap1000_S7() public { _runCampaign("CAP_1000", 1_000e6, 10, 8, true, 5007, 3000, false, false, false); }

    // =========================================================================
    // Campaign 6: 5,000 USDC (7 seeds)
    // =========================================================================
    function test_Cap5000_S1() public { _runCampaign("CAP_5000", 5_000e6, 10, 8, true, 6001, 3000, false, false, true); }
    function test_Cap5000_S2() public { _runCampaign("CAP_5000", 5_000e6, 10, 8, true, 6002, 3000, false, false, false); }
    function test_Cap5000_S3() public { _runCampaign("CAP_5000", 5_000e6, 10, 8, true, 6003, 3000, false, false, false); }
    function test_Cap5000_S4() public { _runCampaign("CAP_5000", 5_000e6, 10, 8, true, 6004, 3000, false, false, false); }
    function test_Cap5000_S5() public { _runCampaign("CAP_5000", 5_000e6, 10, 8, true, 6005, 3000, false, false, false); }
    function test_Cap5000_S6() public { _runCampaign("CAP_5000", 5_000e6, 10, 8, true, 6006, 3000, false, false, false); }
    function test_Cap5000_S7() public { _runCampaign("CAP_5000", 5_000e6, 10, 8, true, 6007, 3000, false, false, false); }

    // =========================================================================
    // Campaign 7: 10,000 USDC (7 seeds)
    // =========================================================================
    function test_Cap10000_S1() public { _runCampaign("CAP_10000", 10_000e6, 10, 8, true, 7001, 3000, false, false, true); }
    function test_Cap10000_S2() public { _runCampaign("CAP_10000", 10_000e6, 10, 8, true, 7002, 3000, false, false, false); }
    function test_Cap10000_S3() public { _runCampaign("CAP_10000", 10_000e6, 10, 8, true, 7003, 3000, false, false, false); }
    function test_Cap10000_S4() public { _runCampaign("CAP_10000", 10_000e6, 10, 8, true, 7004, 3000, false, false, false); }
    function test_Cap10000_S5() public { _runCampaign("CAP_10000", 10_000e6, 10, 8, true, 7005, 3000, false, false, false); }
    function test_Cap10000_S6() public { _runCampaign("CAP_10000", 10_000e6, 10, 8, true, 7006, 3000, false, false, false); }
    function test_Cap10000_S7() public { _runCampaign("CAP_10000", 10_000e6, 10, 8, true, 7007, 3000, false, false, false); }

    // =========================================================================
    // Campaign 8: 50,000 USDC (7 seeds)
    // =========================================================================
    function test_Cap50000_S1() public { _runCampaign("CAP_50000", 50_000e6, 10, 10, true, 8001, 3000, false, false, true); }
    function test_Cap50000_S2() public { _runCampaign("CAP_50000", 50_000e6, 10, 10, true, 8002, 3000, false, false, false); }
    function test_Cap50000_S3() public { _runCampaign("CAP_50000", 50_000e6, 10, 10, true, 8003, 3000, false, false, false); }
    function test_Cap50000_S4() public { _runCampaign("CAP_50000", 50_000e6, 10, 10, true, 8004, 3000, false, false, false); }
    function test_Cap50000_S5() public { _runCampaign("CAP_50000", 50_000e6, 10, 10, true, 8005, 3000, false, false, false); }
    function test_Cap50000_S6() public { _runCampaign("CAP_50000", 50_000e6, 10, 10, true, 8006, 3000, false, false, false); }
    function test_Cap50000_S7() public { _runCampaign("CAP_50000", 50_000e6, 10, 10, true, 8007, 3000, false, false, false); }

    // =========================================================================
    // Extreme Scenarios (Single LP, 100 LPs, High Vol, Tiny Rounding, Large, Aave)
    // =========================================================================
    function test_Extreme_01_SingleLpOnly_50USDC() public {
        _runCampaign("EXT_SINGLE_LP_50", 50e6, 1, 6, true, 9001, 3000, false, true, true);
    }

    function test_Extreme_02_HundredLps_FifoContention() public {
        _runCampaign("EXT_100_LPS", 1_000e6, 100, 8, true, 9002, 2500, false, false, true);
    }

    function test_Extreme_03_HighVolatility_LiquidationsAndRecalls() public {
        _runCampaign("EXT_HIGH_VOL", 500e6, 8, 8, true, 9003, 3000, true, false, true);
    }

    function test_Extreme_04_TinyAmounts_RoundingStress() public {
        _runCampaign("EXT_TINY_ROUNDING", 50e6, 5, 6, false, 9004, 3000, true, true, true);
    }

    function test_Extreme_05_LargeAmounts_AprAndFeeChurn() public {
        _runCampaign("EXT_LARGE_CHURN", 50_000e6, 10, 10, true, 9005, 3000, false, false, true);
    }

    function test_Extreme_06_AaveDisabledAndReenabledMidFlight() public {
        _initProtocol(2_000e6, 8, 8, true);
        _runSequence(9006, 1500, false, false, false, "EXT_AAVE_MID");
        vm.prank(owner);
        registry.setGlobalAaveEnabled(false);
        _runSequence(9007, 1500, false, false, true, "EXT_AAVE_MID");
        _logCampaignSummary("EXT_AAVE_MID", 2_000e6, 9006);

        assertEq(stats.invariantViolations, 0, "Invariant violation detected");
        assertEq(stats.partialRevertMutations, 0, "Partial state mutation after revert");
        assertEq(stats.maxNavGap, 0, "NAV mismatch vs independent model");
    }
}
