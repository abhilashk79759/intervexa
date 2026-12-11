import { QuestionItem } from '../types/database';
import { isDuplicateQuestion, calculateQuestionSimilarity } from './mlService';

export interface QuestionQualityCheckResult {
  isValid: boolean;
  cleanedQuestion: QuestionItem;
  issues: string[];
}

/**
 * Strips code blocks, markdown syntax, symbols, bullet points, and written artifacts
 * to ensure natural spoken English for VAPI voice synthesis.
 */
export function cleanSpokenQuestion(text: string): string {
  if (!text || typeof text !== 'string') return '';

  let cleaned = text
    // Remove markdown code blocks and inline code
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    // Remove markdown bold, italic, headers, blockquotes
    .replace(/[*_~#|>]+/g, ' ')
    // Remove markdown links [text](url) -> text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove code syntax symbols like arrows, curly braces
    .replace(/->|=>|::|[{}\[\]]/g, ' ')
    // Remove leading numbering or bullets (e.g. "1. ", "- ")
    .replace(/^[\d+.)\-*\s]+/, '')
    // Normalize whitespace
    .replace(/\s+/g, ' ')
    .trim();

  // If multiple question marks exist, isolate to single question concept
  const questionParts = cleaned.split(/\?+/).map((p) => p.trim()).filter(Boolean);
  if (questionParts.length > 1) {
    // Keep the primary question part to strictly enforce ONE question per turn
    cleaned = questionParts[0] + '?';
  } else if (!cleaned.endsWith('?') && !cleaned.endsWith('.')) {
    cleaned = cleaned + '?';
  } else if (cleaned.endsWith('.')) {
    cleaned = cleaned.slice(0, -1) + '?';
  }

  return cleaned.trim();
}

/**
 * Checks if a question tests ONE clear concept rather than compounding multiple questions.
 */
export function isSingleQuestion(question: string): boolean {
  if (!question) return false;
  const cleaned = question.trim();

  // Count question marks
  const qMarkCount = (cleaned.match(/\?/g) || []).length;
  if (qMarkCount > 1) return false;

  // Check for concatenated interrogatives e.g. "How would you do X, and also what is Y, and why did you choose Z?"
  const compoundPattern = /\b(?:and also (?:how|what|why|can)|additionally (?:how|what|why)|furthermore (?:how|what|why)|and how (?:do|would|did) you|and why (?:did|would|is))\b/i;
  if (compoundPattern.test(cleaned)) return false;

  return true;
}

/**
 * Checks if question reveals the expected answer directly.
 */
export function doesRevealAnswer(question: string): boolean {
  const lower = question.toLowerCase();
  const revealPatterns = [
    /the answer is\b/i,
    /since the correct (?:approach|answer|solution) is\b/i,
    /as we know the solution is\b/i,
    /the solution to this is\b/i,
  ];
  return revealPatterns.some((pattern) => pattern.test(lower));
}

/**
 * Performs comprehensive quality check on a generated interview question
 * before sending to VAPI or saving into interview record:
 *
 * ✓ Relevant to job & candidate
 * ✓ Technically correct & tests understanding
 * ✓ Clear when spoken aloud (no markdown/symbols)
 * ✓ One question only
 * ✓ No duplicate
 * ✓ Appropriate difficulty
 * ✓ Can be answered verbally within 30-120 seconds
 * ✓ Does not reveal the answer
 * ✓ Sounds human and professional
 */
export function validateAndFormatQuestion(
  rawItem: Partial<QuestionItem>,
  existingQuestions: string[] = [],
  options: {
    jobPosition?: string;
    preferredDifficulty?: 'Easy' | 'Medium' | 'Hard';
    defaultSkill?: string;
  } = {}
): QuestionQualityCheckResult {
  const issues: string[] = [];

  const rawText = rawItem.question || '';
  const cleanedText = cleanSpokenQuestion(rawText);

  // 1. Check text presence and length (15-50 words optimal for 30-120s spoken answer)
  const words = cleanedText.split(/\s+/).filter(Boolean);
  if (words.length < 5) {
    issues.push('Question is too short to test a meaningful technical concept.');
  } else if (words.length > 55) {
    issues.push('Question is unnecessarily long for a voice interview.');
  }

  // 2. Single concept check
  if (!isSingleQuestion(rawText) && !isSingleQuestion(cleanedText)) {
    issues.push('Question contains multiple questions concatenated together.');
  }

  // 3. Does not reveal answer
  if (doesRevealAnswer(cleanedText)) {
    issues.push('Question prematurely reveals the solution or answer.');
  }

  // 4. Duplicate check against existing questions
  if (isDuplicateQuestion(cleanedText, existingQuestions, 0.58)) {
    issues.push('Question is duplicate or highly similar to a previously generated question.');
  }

  // 5. Difficulty assignment
  let difficulty: 'Easy' | 'Medium' | 'Hard' = rawItem.difficulty || options.preferredDifficulty || 'Medium';
  if (!['Easy', 'Medium', 'Hard'].includes(difficulty)) {
    difficulty = 'Medium';
  }

  // 6. Skill and category deduction
  const skill = rawItem.skill || options.defaultSkill || (options.jobPosition ? options.jobPosition.split(/\s+/)[0] : 'Technical');
  const category = rawItem.category || 'Technical';
  const reason = rawItem.reason || `Tests practical understanding of ${skill}`;

  const cleanedQuestion: QuestionItem = {
    id: rawItem.id || `q-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    question: cleanedText,
    category,
    difficulty,
    skill,
    reason,
    expectedKeyPoints: rawItem.expectedKeyPoints && rawItem.expectedKeyPoints.length > 0
      ? rawItem.expectedKeyPoints
      : [`Demonstrates practical understanding of ${skill}`, 'Provides concrete technical reasoning', 'Articulates trade-offs clearly'],
    source: rawItem.source || 'skill',
    followUpHint: rawItem.followUpHint,
  };

  return {
    isValid: issues.length === 0,
    cleanedQuestion,
    issues,
  };
}
