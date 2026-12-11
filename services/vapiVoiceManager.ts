/**
 * Vapi Voice Manager Module
 * Re-exports the unified singleton and helper functions from vapiService.
 */

export {
  vapiVoiceManager,
  VapiVoiceManager,
  DEFAULT_VAPI_PUBLIC_KEY,
  DEFAULT_VAPI_ASSISTANT_ID,
  getVapiPublicKey,
  getVapiAssistantId,
  isVapiConfigured,
  buildInterviewKeyterms,
  formatEnglishTranscript,
  normalizeErrorMessage,
  createInterviewTranscriber,
  sanitizeDeepgramKeywords,
  type StartCallParams,
  type KeytermExtractionParams,
} from './vapiService';

import { vapiVoiceManager } from './vapiService';
export default vapiVoiceManager;
