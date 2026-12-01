/**
 * MOCK-ONLY DEMO VISUAL LOCK
 *
 * SECURITY NOTICE:
 * This PIN check is strictly a visual demonstration lock for Demo Mode.
 * It is NOT production authentication and must NEVER be used as a security boundary.
 * Production admin authorization relies exclusively on wallet identity and on-chain
 * Ownable2Step Owner / Operator roles enforced in BrokexRegistry.sol.
 */
const DEMO_ONLY_PIN = '1234';

export function verifyDemoAdminPin(input: string): boolean {
  return input.trim() === DEMO_ONLY_PIN;
}
