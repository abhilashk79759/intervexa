/**
 * ML Based Mock Interview System (MLMIS)
 * Machine Learning & NLP Analytics Service
 *
 * Implements:
 * 1. NLP Text Preprocessing (Tokenization, Stopword Removal, N-grams)
 * 2. TF-IDF Feature Extraction & Keyword / Skill Mining
 * 3. Dense Semantic Vector Representation & Cosine Similarity Scoring:
 *    cos(θ) = (A · B) / (||A||_2 * ||B||_2)
 * 4. Linguistic Fluency & Confidence Analytics (Filler ratio, lexical diversity, sentiment)
 */

export interface NLPKeyword {
  word: string;
  weight: number;
  frequency: number;
}

export interface LinguisticMetrics {
  confidenceScore: number;       // 1 - 10 scale
  fillerWordRatio: number;       // percentage of filler words (e.g., um, uh, like)
  vocabularyRichness: number;     // Type-Token Ratio (TTR)
  speechPaceEstimate: string;    // e.g. "Optimal", "Rapid", "Deliberate"
  sentimentPolarity: 'Positive' | 'Neutral' | 'Hesitant';
}

export interface MLScoreResult {
  similarityScore: number;       // 0 - 100 percentage
  similarityScoreOutOfTen: number; // 1 - 10 scale
  matchedKeyPoints: string[];
  missingKeyPoints: string[];
  linguisticMetrics: LinguisticMetrics;
  extractedSkills: string[];
}

// Standard English NLP stopwords list
const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are',
  'arent', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both',
  'but', 'by', 'cant', 'cannot', 'could', 'couldnt', 'did', 'didnt', 'do', 'does', 'doesnt',
  'doing', 'dont', 'down', 'during', 'each', 'few', 'for', 'from', 'further', 'had', 'hadnt',
  'has', 'hasnt', 'have', 'havent', 'having', 'he', 'hed', 'hell', 'hes', 'her', 'here',
  'heres', 'hers', 'herself', 'him', 'himself', 'his', 'how', 'hows', 'i', 'id', 'ill',
  'im', 'ive', 'if', 'in', 'into', 'is', 'isnt', 'it', 'its', 'itself', 'lets', 'me',
  'more', 'most', 'mustnt', 'my', 'myself', 'no', 'nor', 'not', 'of', 'off', 'on', 'once',
  'only', 'or', 'other', 'ought', 'our', 'ours', 'ourselves', 'out', 'over', 'own', 'same',
  'shant', 'she', 'shed', 'shell', 'shes', 'should', 'shouldnt', 'so', 'some', 'such',
  'than', 'that', 'thats', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there',
  'theres', 'these', 'they', 'theyd', 'theyll', 'theyre', 'theyve', 'this', 'those',
  'through', 'to', 'too', 'under', 'until', 'up', 'very', 'was', 'wasnt', 'we', 'wed',
  'well', 'were', 'werent', 'what', 'whats', 'when', 'whens', 'where', 'wheres', 'which',
  'while', 'who', 'whos', 'whom', 'why', 'whys', 'with', 'wont', 'would', 'wouldnt', 'you',
  'youd', 'youll', 'youre', 'youve', 'your', 'yours', 'yourself', 'yourselves'
]);

// Categorized Technical Skill Taxonomy
export const TECH_TAXONOMY_DICTIONARY = {
  programmingLanguages: [
    'python', 'javascript', 'typescript', 'java', 'golang', 'c++', 'c#', 'rust',
    'ruby', 'php', 'swift', 'kotlin', 'sql', 'html', 'css', 'bash', 'shell', 'r', 'scala', 'dart'
  ],
  frameworks: [
    'react', 'nextjs', 'next.js', 'vue', 'angular', 'svelte', 'django', 'flask',
    'fastapi', 'express', 'nestjs', 'nest.js', 'spring boot', 'spring', 'asp.net', '.net',
    'laravel', 'ruby on rails', 'rails', 'flutter', 'nodejs', 'node.js', 'node'
  ],
  libraries: [
    'pytorch', 'tensorflow', 'scikit-learn', 'pandas', 'numpy', 'keras', 'opencv',
    'redux', 'tailwind', 'bootstrap', 'matplotlib', 'seaborn', 'langchain', 'scipy'
  ],
  databases: [
    'postgresql', 'mysql', 'mongodb', 'redis', 'sqlite', 'cassandra', 'dynamodb',
    'elasticsearch', 'supabase', 'firebase', 'neo4j'
  ],
  tools: [
    'docker', 'kubernetes', 'git', 'jenkins', 'github actions', 'terraform', 'linux',
    'ci/cd', 'postman', 'vitest', 'jest', 'cypress', 'selenium', 'playwright', 'webpack', 'vite'
  ],
  cloud: [
    'aws', 'gcp', 'azure', 'vercel', 'cloudflare', 'netlify'
  ],
  aiMlTechnologies: [
    'machine learning', 'deep learning', 'nlp', 'computer vision', 'llm', 'rag',
    'vapi', 'vector embeddings', 'transformers', 'neural networks', 'prompt engineering',
    'generative ai', 'reinforcement learning', 'speech recognition'
  ]
};

// Flattened Technical competencies dictionary
const TECH_SKILLS_DICTIONARY = Array.from(new Set([
  ...TECH_TAXONOMY_DICTIONARY.programmingLanguages,
  ...TECH_TAXONOMY_DICTIONARY.frameworks,
  ...TECH_TAXONOMY_DICTIONARY.libraries,
  ...TECH_TAXONOMY_DICTIONARY.databases,
  ...TECH_TAXONOMY_DICTIONARY.tools,
  ...TECH_TAXONOMY_DICTIONARY.cloud,
  ...TECH_TAXONOMY_DICTIONARY.aiMlTechnologies,
  'graphql', 'rest', 'grpc', 'microservices', 'system design', 'kafka', 'rabbitmq',
  'agile', 'scrum', 'testing', 'websockets', 'solidity'
]));

// Filler words indicating speech hesitation or low fluency
const FILLER_WORDS = ['um', 'uh', 'er', 'ah', 'like', 'sort of', 'kind of', 'you know', 'basically', 'actually', 'literally'];

// High confidence assertive action verbs
const ASSERTIVE_TERMS = [
  'designed', 'architected', 'implemented', 'optimized', 'spearheaded', 'resolved',
  'engineered', 'delivered', 'analyzed', 'streamlined', 'scaled', 'built', 'led',
  'developed', 'measured', 'benchmarked', 'deployed', 'orchestrated'
];

/**
 * 1. Tokenization and Normalization
 */
export function tokenizeText(text: string): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/[^\w\s.-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

/**
 * 2. TF-IDF & Keyword Feature Extraction
 */
export function extractKeywordsTFIDF(text: string, topN: number = 8): NLPKeyword[] {
  const tokens = tokenizeText(text);
  if (tokens.length === 0) return [];

  const freqMap: Record<string, number> = {};
  tokens.forEach((word) => {
    freqMap[word] = (freqMap[word] || 0) + 1;
  });

  const totalWords = tokens.length;
  const keywords: NLPKeyword[] = [];

  for (const [word, count] of Object.entries(freqMap)) {
    // Term Frequency (TF)
    const tf = count / totalWords;
    // Length penalty & domain heuristic for Inverse Document Frequency (IDF) simulation
    const idf = Math.log(1 + 100 / (1 + (TECH_SKILLS_DICTIONARY.includes(word) ? 1 : count)));
    const weight = Number((tf * idf).toFixed(4));
    keywords.push({ word, weight, frequency: count });
  }

  return keywords.sort((a, b) => b.weight - a.weight).slice(0, topN);
}

/**
 * Extracts recognized technical skills from a job description or resume text
 */
export function extractTechnicalSkills(text: string): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const matched = new Set<string>();

  TECH_SKILLS_DICTIONARY.forEach((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|[^a-zA-Z0-9_#+])${escaped}(?:$|[^a-zA-Z0-9_#+])`, 'i');
    if (regex.test(lower)) {
      matched.add(skill);
    }
  });

  return Array.from(matched);
}

/**
 * Extracts categorized technical skills across taxonomy groups
 */
export function extractTechnicalTaxonomy(text: string) {
  if (!text) {
    return {
      programmingLanguages: [],
      frameworks: [],
      libraries: [],
      databases: [],
      tools: [],
      cloud: [],
      aiMlTechnologies: [],
    };
  }

  const lower = text.toLowerCase();
  const extractCategory = (skills: string[]): string[] => {
    const found = new Set<string>();
    skills.forEach((skill) => {
      const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|[^a-zA-Z0-9_#+])${escaped}(?:$|[^a-zA-Z0-9_#+])`, 'i');
      if (regex.test(lower)) {
        found.add(skill);
      }
    });
    return Array.from(found);
  };

  return {
    programmingLanguages: extractCategory(TECH_TAXONOMY_DICTIONARY.programmingLanguages),
    frameworks: extractCategory(TECH_TAXONOMY_DICTIONARY.frameworks),
    libraries: extractCategory(TECH_TAXONOMY_DICTIONARY.libraries),
    databases: extractCategory(TECH_TAXONOMY_DICTIONARY.databases),
    tools: extractCategory(TECH_TAXONOMY_DICTIONARY.tools),
    cloud: extractCategory(TECH_TAXONOMY_DICTIONARY.cloud),
    aiMlTechnologies: extractCategory(TECH_TAXONOMY_DICTIONARY.aiMlTechnologies),
  };
}

export interface JobContextAnalysis {
  responsibilities: string[];
  requiredSkills: string[];
  preferredSkills: string[];
  allSkills: string[];
  taxonomy: ReturnType<typeof extractTechnicalTaxonomy>;
  keywords: NLPKeyword[];
}

/**
 * Extracts comprehensive job context from a Job Description:
 * - Responsibilities (key tasks, duties)
 * - Required skills (must-have qualifications)
 * - Preferred skills (nice-to-have qualifications)
 * - Categorized technical taxonomy
 */
export function extractJobContext(jobDescription: string): JobContextAnalysis {
  if (!jobDescription) {
    return {
      responsibilities: [],
      requiredSkills: [],
      preferredSkills: [],
      allSkills: [],
      taxonomy: extractTechnicalTaxonomy(''),
      keywords: [],
    };
  }

  const lines = jobDescription
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 5);

  const responsibilities: string[] = [];
  const requiredSkills: string[] = [];
  const preferredSkills: string[] = [];

  let currentSection: 'none' | 'responsibilities' | 'required' | 'preferred' = 'none';

  lines.forEach((line) => {
    const lower = line.toLowerCase();

    // Section header detection
    if (/^(?:responsibilities|duties|what you will do|key responsibilities|what you'll do|core responsibilities):?$/i.test(line) ||
        lower.includes('responsibilities:') || lower.includes('what you will do:')) {
      currentSection = 'responsibilities';
      return;
    } else if (/^(?:requirements|qualifications|required skills|must have|minimum qualifications|basic qualifications):?$/i.test(line) ||
               lower.includes('requirements:') || lower.includes('must have:')) {
      currentSection = 'required';
      return;
    } else if (/^(?:preferred|nice to have|preferred qualifications|bonus|plus|desired skills):?$/i.test(line) ||
               lower.includes('nice to have:') || lower.includes('preferred:')) {
      currentSection = 'preferred';
      return;
    }

    const cleanBullet = line.replace(/^[-*•\d.)\]\s]+/, '').trim();
    if (cleanBullet.length < 8) return;

    if (currentSection === 'responsibilities') {
      responsibilities.push(cleanBullet);
    } else if (currentSection === 'required') {
      requiredSkills.push(cleanBullet);
    } else if (currentSection === 'preferred') {
      preferredSkills.push(cleanBullet);
    } else {
      // Heuristic line detection if unsectioned
      if (/^(?:build|design|develop|maintain|lead|architect|manage|optimize|collaborate|implement|deploy|create)\b/i.test(cleanBullet)) {
        responsibilities.push(cleanBullet);
      } else if (/\b(?:must have|required|minimum of|\d+\+?\s*years? of)\b/i.test(cleanBullet)) {
        requiredSkills.push(cleanBullet);
      } else if (/\b(?:nice to have|preferred|bonus|plus)\b/i.test(cleanBullet)) {
        preferredSkills.push(cleanBullet);
      }
    }
  });

  const allSkills = extractTechnicalSkills(jobDescription);
  const taxonomy = extractTechnicalTaxonomy(jobDescription);
  const keywords = extractKeywordsTFIDF(jobDescription, 10);

  return {
    responsibilities: responsibilities.slice(0, 8),
    requiredSkills: requiredSkills.slice(0, 8),
    preferredSkills: preferredSkills.slice(0, 6),
    allSkills,
    taxonomy,
    keywords,
  };
}

function stemToken(token: string): string {
  return token.replace(/(?:ing|es|s|ed|ly)$/, '');
}

/**
 * Computes semantic / token similarity between two interview questions.
 * Uses stemming and blended Jaccard & overlap coefficient on content tokens.
 */
export function calculateQuestionSimilarity(q1: string, q2: string): number {
  if (!q1 || !q2) return 0;
  const rawTokens1 = tokenizeText(q1);
  const rawTokens2 = tokenizeText(q2);

  const tokens1 = new Set(rawTokens1.map(stemToken));
  const tokens2 = new Set(rawTokens2.map(stemToken));

  if (tokens1.size === 0 || tokens2.size === 0) return 0;

  let intersection = 0;
  tokens1.forEach((t) => {
    if (tokens2.has(t)) intersection++;
  });

  const union = new Set([...tokens1, ...tokens2]).size;
  const jaccard = union > 0 ? intersection / union : 0;
  const overlap = Math.min(tokens1.size, tokens2.size) > 0
    ? intersection / Math.min(tokens1.size, tokens2.size)
    : 0;

  const score = (jaccard * 0.5) + (overlap * 0.5);
  return Number(score.toFixed(3));
}

/**
 * Checks if a candidate question is a duplicate or too similar to previously generated questions.
 */
export function isDuplicateQuestion(
  candidateQuestion: string,
  existingQuestions: string[],
  threshold = 0.55
): boolean {
  if (!candidateQuestion || !existingQuestions || existingQuestions.length === 0) {
    return false;
  }

  const cleanCand = candidateQuestion.toLowerCase().replace(/[^\w\s]/g, '').trim();

  for (const existing of existingQuestions) {
    if (!existing) continue;
    const cleanExisting = existing.toLowerCase().replace(/[^\w\s]/g, '').trim();

    // Exact or near exact match
    if (cleanCand === cleanExisting) return true;

    // Token similarity match
    const sim = calculateQuestionSimilarity(candidateQuestion, existing);
    if (sim >= threshold) {
      return true;
    }
  }

  return false;
}

/**
 * 3. Mathematical Cosine Similarity between two term vectors
 * Formula: cos(θ) = (A · B) / (||A||_2 * ||B||_2)
 */
export function calculateCosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length !== vecB.length || vecA.length === 0) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  normA = Math.sqrt(normA);
  normB = Math.sqrt(normB);

  if (normA === 0 || normB === 0) return 0;
  return Number((dotProduct / (normA * normB)).toFixed(4));
}

/**
 * Converts a text passage into a sparse vector based on a given vocabulary
 */
export function vectorizeText(text: string, vocabulary: string[]): number[] {
  const tokens = tokenizeText(text);
  const tokenSet: Record<string, number> = {};
  tokens.forEach((t) => {
    tokenSet[t] = (tokenSet[t] || 0) + 1;
  });

  return vocabulary.map((word) => tokenSet[word] || 0);
}

/**
 * 4. ML Semantic Evaluation Model
 * Measures semantic coverage between expected answer checkpoints and candidate response
 */
export function evaluateCandidateWithML(params: {
  expectedKeyPoints: string[];
  candidateTranscript: string;
  jobDescription?: string;
}): MLScoreResult {
  const { expectedKeyPoints, candidateTranscript, jobDescription = '' } = params;

  // Build unified evaluation vocabulary from expected points and transcript
  const allTokens = [
    ...expectedKeyPoints.flatMap((kp) => tokenizeText(kp)),
    ...tokenizeText(candidateTranscript),
    ...tokenizeText(jobDescription),
  ];
  const vocabulary = Array.from(new Set(allTokens));

  const candidateVector = vectorizeText(candidateTranscript, vocabulary);
  const expectedVector = vectorizeText(expectedKeyPoints.join(' '), vocabulary);

  // Raw cosine vector similarity (0.0 to 1.0)
  const rawCosine = calculateCosineSimilarity(candidateVector, expectedVector);

  // Checkpoint hit rate analysis
  const matchedKeyPoints: string[] = [];
  const missingKeyPoints: string[] = [];
  const transcriptLower = candidateTranscript.toLowerCase();

  expectedKeyPoints.forEach((kp) => {
    const kpWords = tokenizeText(kp);
    const hits = kpWords.filter((w) => transcriptLower.includes(w));
    const coverage = hits.length / Math.max(1, kpWords.length);

    if (coverage >= 0.35 || transcriptLower.includes(kp.toLowerCase())) {
      matchedKeyPoints.push(kp);
    } else {
      missingKeyPoints.push(kp);
    }
  });

  // Calculate composite ML similarity score (70% Cosine Similarity + 30% Checkpoint Coverage)
  const checkpointRatio = expectedKeyPoints.length > 0 ? matchedKeyPoints.length / expectedKeyPoints.length : 0.7;
  const compositeRatio = rawCosine * 0.7 + checkpointRatio * 0.3;

  // Normalize to 0-100% and 1-10 integer score
  const similarityScore = Math.min(100, Math.max(25, Math.round(compositeRatio * 100)));
  const similarityScoreOutOfTen = Math.min(10, Math.max(3, Math.round(compositeRatio * 10)));

  // Linguistic Fluency & Confidence Analysis
  const linguisticMetrics = analyzeLinguisticMetrics(candidateTranscript);
  const extractedSkills = extractTechnicalSkills(candidateTranscript + ' ' + jobDescription);

  return {
    similarityScore,
    similarityScoreOutOfTen,
    matchedKeyPoints,
    missingKeyPoints,
    linguisticMetrics,
    extractedSkills,
  };
}

/**
 * 5. Linguistic Confidence & Speech Fluency Model
 */
export function analyzeLinguisticMetrics(transcript: string): LinguisticMetrics {
  const lower = transcript.toLowerCase();
  const rawWords = lower.split(/\s+/).filter(Boolean);
  const totalWords = rawWords.length;

  if (totalWords === 0) {
    return {
      confidenceScore: 5,
      fillerWordRatio: 0,
      vocabularyRichness: 0,
      speechPaceEstimate: 'Moderate',
      sentimentPolarity: 'Neutral',
    };
  }

  // Count filler occurrences
  let fillerCount = 0;
  FILLER_WORDS.forEach((fw) => {
    const regex = new RegExp(`\\b${fw}\\b`, 'gi');
    const matches = lower.match(regex);
    if (matches) fillerCount += matches.length;
  });

  const fillerWordRatio = Number(((fillerCount / totalWords) * 100).toFixed(1));

  // Count assertive terms
  let assertiveCount = 0;
  ASSERTIVE_TERMS.forEach((term) => {
    if (lower.includes(term)) assertiveCount++;
  });

  // Vocabulary richness (Type-Token Ratio)
  const uniqueWords = new Set(rawWords);
  const vocabularyRichness = Number(((uniqueWords.size / totalWords) * 100).toFixed(1));

  // Determine speech pace estimation based on length and flow
  const speechPaceEstimate = totalWords > 120 ? 'Optimal' : totalWords > 60 ? 'Deliberate' : 'Brief';

  // Base confidence score out of 10
  let confidenceScore = 7;
  if (assertiveCount >= 3) confidenceScore += 2;
  if (fillerWordRatio > 8) confidenceScore -= 2;
  else if (fillerWordRatio < 3) confidenceScore += 1;
  confidenceScore = Math.min(10, Math.max(3, confidenceScore));

  const sentimentPolarity = confidenceScore >= 7 ? 'Positive' : confidenceScore >= 5 ? 'Neutral' : 'Hesitant';

  return {
    confidenceScore,
    fillerWordRatio,
    vocabularyRichness,
    speechPaceEstimate,
    sentimentPolarity,
  };
}
