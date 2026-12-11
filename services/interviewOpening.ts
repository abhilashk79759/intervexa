export const INTERVIEW_READINESS_QUESTION = 'Are you ready to begin?';
export const INTERVIEW_OPENING = `Hello, welcome to your interview at Intervexa. I'm your AI interviewer. I'll ask about your role, experience level, and selected skills. Please answer clearly and take a moment to think whenever you need it. ${INTERVIEW_READINESS_QUESTION}`;

export type InterviewOpeningPhase = 'introduction' | 'readiness' | 'confirmed' | 'questions';

export function normalizeInterviewSpeech(text: string) {
  return text.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function confirmsInterviewReadiness(text: string) {
  const normalized = normalizeInterviewSpeech(text).replace(/\b(?:please|thank you|thanks)$/, '').trim();
  return /^(?:(?:yes|yeah|yep|yup|sure|okay|ok|absolutely|definitely)(?: (?:i|i am|im|im ready|i am ready|ready|lets begin|lets start|go ahead))?|(?:im |i am )?ready(?: to (?:begin|start))?|lets (?:begin|start|go|do it)|(?:we can|you can) (?:begin|start)|(?:please )?go ahead)$/.test(normalized);
}

export function isInterviewReadinessPrompt(text: string) {
  return /\b(?:are you ready to (?:begin|start)|confirm (?:when|that) (?:youre|you are) ready|let me know when (?:youre|you are) ready)\b/.test(normalizeInterviewSpeech(text));
}

export function isInterviewOpening(text: string) {
  const normalized = normalizeInterviewSpeech(text);
  return normalized.includes('welcome to your interview') && normalized.includes('your ai interviewer');
}
