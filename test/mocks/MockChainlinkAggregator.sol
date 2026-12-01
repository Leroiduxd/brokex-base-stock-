// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IChainlinkAggregator} from "../../src/interfaces/IChainlinkAggregator.sol";

contract MockChainlinkAggregator is IChainlinkAggregator {
    uint8 public immutable override decimals;
    uint80 public roundId = 1;
    int256 public answer;
    uint256 public startedAt;
    uint256 public updatedAt;
    uint80 public answeredInRound = 1;

    constructor(uint8 decimals_, int256 initialAnswer_) {
        decimals = decimals_;
        answer = initialAnswer_;
        startedAt = block.timestamp;
        updatedAt = block.timestamp;
    }

    function setPrice(int256 newAnswer) external {
        roundId++;
        answer = newAnswer;
        startedAt = block.timestamp;
        updatedAt = block.timestamp;
        answeredInRound = roundId;
    }

    function setRawRound(uint80 rId, int256 ans, uint256 updAt, uint80 ansInRound) external {
        roundId = rId;
        answer = ans;
        startedAt = updAt;
        updatedAt = updAt;
        answeredInRound = ansInRound;
    }

    function latestRoundData() external view override returns (uint80, int256, uint256, uint256, uint80) {
        return (roundId, answer, startedAt, updatedAt, answeredInRound);
    }
}
