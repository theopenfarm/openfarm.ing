/**
 * What the iPhone, iPad and Mac apps send to the holding's server, for Apple's
 * privacy manifest. Nothing is used for tracking.
 */
const forTheApp = { linked: true, tracking: false, purposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'] }

export const NATIVE_COLLECTED_DATA = [
  // Signing in sends the email address.
  { type: 'NSPrivacyCollectedDataTypeEmailAddress', ...forTheApp },
  // Every request carries a token that belongs to one account.
  { type: 'NSPrivacyCollectedDataTypeUserID', ...forTheApp },
  // What the farmer types or decides: where a lone worker will be, the gate on a
  // responder pass, decisions on detections, flights and herd moves.
  { type: 'NSPrivacyCollectedDataTypeOtherUserContent', ...forTheApp },
]
