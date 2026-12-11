import { DEFAULT_INTERVIEW_DURATION } from '../types/interviewDuration';
import { QuestionItem } from '@/types/database';
import { extractKeywordsTFIDF, extractTechnicalSkills, extractJobContext, isDuplicateQuestion } from './mlService';
import { validateAndFormatQuestion, cleanSpokenQuestion } from './questionQualityService';
import axios from 'axios';

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';

export interface CandidateProfile {
  personal: {
    name: string | null;
    email: string | null;
    phone?: string | null;
    location: string | null;
  };
  summary?: string | null;
  skills?: string[];
  technologies?: string[];
  education: Array<{
    degree: string | null;
    branch: string | null;
    institution: string | null;
    graduationYear: string | null;
    relevantCoursework?: string[];
  }>;
  technicalSkills: {
    programmingLanguages: string[];
    frameworks: string[];
    libraries: string[];
    databases: string[];
    cloudTechnologies: string[];
    devopsTools: string[];
    aiMlTechnologies: string[];
    developmentTools: string[];
    otherTechnicalSkills: string[];
  };
  experience: Array<{
    company: string | null;
    jobTitle: string | null;
    employmentPeriod: string | null;
    responsibilities: string[];
    technologiesUsed: string[];
    achievements: string[];
    isInternship?: boolean;
  }>;
  internships?: Array<{
    company: string | null;
    role: string | null;
    duration: string | null;
    responsibilities: string[];
    technologies: string[];
  }>;
  projects: Array<{
    projectName: string | null;
    projectDescription: string | null;
    role: string | null;
    technologiesUsed: string[];
    methodsOrAlgorithms: string[];
    responsibilities?: string[];
    resultsOrAchievements: string[];
  }>;
  certifications: Array<{
    certificationName: string | null;
    issuingOrganization: string | null;
    year: string | null;
  }>;
  achievements: string[];
  publications?: string[];
}

export interface JobResumeMatch {
  matchedSkills: string[];
  missingOrUndemonstratedSkills: string[];
  relevantExperience: string[];
  relevantProjects: string[];
  areasToVerify: string[];
  matchSummary: string;
}

/**
 * Clean and normalize extracted text from PDF or DOCX
 */
export function cleanExtractedText(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[ \u00A0\u2000-\u200B]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extract plain text from PDF or DOCX file buffer.
 * Reuses stable, lightweight pdf-parse and mammoth packages.
 */
export async function extractTextFromBuffer(
  buffer: Buffer,
  mimeTypeOrFilename: string,
  filename?: string
): Promise<string> {
  if (!buffer || buffer.length === 0) {
    throw new Error('The uploaded document is empty (0 bytes).');
  }

  const resolvedFilename = filename || mimeTypeOrFilename || '';
  const resolvedMime = filename ? mimeTypeOrFilename : '';
  const lowerName = resolvedFilename.toLowerCase();
  const isPdf =
    resolvedMime === 'application/pdf' ||
    lowerName.endsWith('.pdf');
  const isDocx =
    resolvedMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    resolvedMime === 'application/msword' ||
    lowerName.endsWith('.docx') ||
    lowerName.endsWith('.doc');

  if (!isPdf && !isDocx) {
    throw new Error('Unsupported file format. Please upload a PDF (.pdf) or Word document (.docx).');
  }

  let rawText = '';

  if (isPdf) {
    try {
      const pdfModule = require('pdf-parse');
      if (typeof pdfModule.PDFParse === 'function') {
        const parser = new pdfModule.PDFParse({ data: buffer });
        const result = await parser.getText();
        rawText = result.text || '';
        if (typeof parser.destroy === 'function') {
          await parser.destroy();
        }
      } else if (typeof pdfModule === 'function') {
        const result = await pdfModule(buffer);
        rawText = result.text || '';
      } else {
        throw new Error('Failed to initialize PDF parser.');
      }
    } catch (err: any) {
      console.error('PDF extraction failed:', err);
      throw new Error(`Could not extract text from PDF: ${err.message || 'File may be corrupted or encrypted.'}`);
    }
  } else if (isDocx) {
    try {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ buffer });
      rawText = result.value || '';
    } catch (err: any) {
      console.error('DOCX extraction failed:', err);
      throw new Error(`Could not extract text from DOCX: ${err.message || 'File may be corrupted or unreadable.'}`);
    }
  }

  const cleaned = cleanExtractedText(rawText);

  if (!cleaned || cleaned.length < 30) {
    throw new Error(
      'The uploaded document contains insufficient or unreadable text. Please ensure the file is not scanned, empty, or password-protected.'
    );
  }

  return cleaned;
}

/**
 * Splits resume text into semantic sections based on standard headings
 */
function splitResumeSections(text: string): Record<string, string> {
  const sectionKeywords = [
    { key: 'summary', regex: /^(?:summary|professional summary|executive summary|career summary|profile|about me|objective)[:\s]*$/i },
    { key: 'skills', regex: /^(?:technical skills|skills & tools|skills & competencies|technical competencies|technical proficiency|skills|technologies|core competencies|key skills|proficiencies)[:\s]*$/i },
    { key: 'experience', regex: /^(?:work experience|professional experience|employment history|work history|experience|internship experience|internships)[:\s]*$/i },
    { key: 'projects', regex: /^(?:projects|key projects|notable projects|academic projects|personal projects|technical projects)[:\s]*$/i },
    { key: 'education', regex: /^(?:education|academic background|academics|qualifications|academic credentials)[:\s]*$/i },
    { key: 'certifications', regex: /^(?:certifications|certificates|licenses & certifications|licenses and certifications|credentials|professional certifications)[:\s]*$/i },
    { key: 'achievements', regex: /^(?:achievements|awards|honors|publications|extracurricular activities|recognition)[:\s]*$/i },
  ];

  const lines = text.split('\n');
  let currentKey = 'header';
  const sectionLines: Record<string, string[]> = { header: [] };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    let matchedKey: string | null = null;
    if (trimmed.length < 55) {
      for (const kw of sectionKeywords) {
        if (kw.regex.test(trimmed)) {
          matchedKey = kw.key;
          break;
        }
      }
    }

    if (matchedKey) {
      currentKey = matchedKey;
      if (!sectionLines[currentKey]) sectionLines[currentKey] = [];
    } else {
      if (!sectionLines[currentKey]) sectionLines[currentKey] = [];
      sectionLines[currentKey].push(trimmed);
    }
  }

  const result: Record<string, string> = {};
  for (const [k, arr] of Object.entries(sectionLines)) {
    result[k] = arr.join('\n');
  }

  return result;
}

/**
 * Categorizes a collection of technical skills into domain taxonomy
 */
function categorizeSkills(detectedSkills: string[]): CandidateProfile['technicalSkills'] {
  const progLangs = new Set([
    'javascript', 'typescript', 'python', 'java', 'golang', 'go', 'c++', 'c#', 'rust',
    'ruby', 'php', 'swift', 'kotlin', 'dart', 'sql', 'html', 'css', 'r', 'scala',
    'bash', 'shell', 'powershell', 'solidity'
  ]);
  const fws = new Set([
    'react', 'next.js', 'nextjs', 'angular', 'vue', 'svelte', 'node.js', 'express',
    'django', 'flask', 'fastapi', 'spring', 'spring boot', 'nest.js', 'laravel',
    'ruby on rails', 'rails', 'tailwind', 'bootstrap', 'material-ui', 'fastify'
  ]);
  const dbs = new Set([
    'postgresql', 'mongodb', 'mysql', 'redis', 'elasticsearch', 'supabase', 'dynamodb',
    'sqlite', 'cassandra', 'firebase', 'firestore', 'oracle', 'neo4j', 'mariadb'
  ]);
  const cloudDevops = new Set([
    'aws', 'azure', 'gcp', 'docker', 'kubernetes', 'terraform', 'ci/cd', 'github actions',
    'gitlab ci', 'jenkins', 'linux', 'ansible', 'helm', 'nginx', 'apache', 'cloudflare'
  ]);
  const aiMl = new Set([
    'machine learning', 'deep learning', 'nlp', 'pytorch', 'tensorflow', 'scikit-learn',
    'pandas', 'numpy', 'llm', 'computer vision', 'rag', 'langchain', 'opencv', 'keras',
    'scipy', 'matplotlib', 'seaborn', 'llamaindex', 'transformers', 'huggingface'
  ]);
  const devTools = new Set([
    'git', 'graphql', 'rest', 'grpc', 'microservices', 'system design', 'websockets',
    'jest', 'vitest', 'cypress', 'playwright', 'selenium', 'testing', 'postman',
    'kafka', 'rabbitmq', 'agile', 'scrum', 'redux'
  ]);

  const programmingLanguages: string[] = [];
  const frameworks: string[] = [];
  const libraries: string[] = [];
  const databases: string[] = [];
  const cloudTechnologies: string[] = [];
  const devopsTools: string[] = [];
  const aiMlTechnologies: string[] = [];
  const developmentTools: string[] = [];
  const otherTechnicalSkills: string[] = [];

  const seen = new Set<string>();

  detectedSkills.forEach((rawSkill) => {
    const s = rawSkill.toLowerCase().trim();
    if (!s || seen.has(s)) return;
    seen.add(s);

    if (progLangs.has(s)) {
      programmingLanguages.push(rawSkill);
    } else if (fws.has(s)) {
      frameworks.push(rawSkill);
    } else if (dbs.has(s)) {
      databases.push(rawSkill);
    } else if (cloudDevops.has(s)) {
      if (['docker', 'kubernetes', 'terraform', 'ci/cd', 'github actions', 'jenkins', 'ansible', 'helm'].includes(s)) {
        devopsTools.push(rawSkill);
      }
      cloudTechnologies.push(rawSkill);
    } else if (aiMl.has(s)) {
      if (['pandas', 'numpy', 'scikit-learn', 'scipy', 'matplotlib', 'seaborn', 'opencv', 'keras'].includes(s)) {
        libraries.push(rawSkill);
      }
      aiMlTechnologies.push(rawSkill);
    } else if (devTools.has(s)) {
      if (['jest', 'vitest', 'cypress', 'playwright', 'selenium', 'redux'].includes(s)) {
        libraries.push(rawSkill);
      }
      developmentTools.push(rawSkill);
    } else {
      otherTechnicalSkills.push(rawSkill);
    }
  });

  return {
    programmingLanguages,
    frameworks,
    libraries,
    databases,
    cloudTechnologies,
    devopsTools,
    aiMlTechnologies,
    developmentTools,
    otherTechnicalSkills,
  };
}

/**
 * Rule-based heuristic extractor for candidate profile (zero hallucinations)
 */
export function extractProfileHeuristically(text: string): CandidateProfile {
  const sections = splitResumeSections(text);

  // 1. Email
  const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const email = emailMatch ? emailMatch[0].toLowerCase() : null;

  // 2. Phone
  const phoneMatch = text.match(/(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
  const phone = phoneMatch ? phoneMatch[0].trim() : null;

  // 3. Name: inspect header lines before email or headers
  const headerLines = (sections.header || text)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let name: string | null = null;
  for (let i = 0; i < Math.min(headerLines.length, 6); i++) {
    let line = headerLines[i];
    if (line.includes('|')) line = line.split('|')[0].trim();
    if (line.includes('•')) line = line.split('•')[0].trim();
    if (line.includes('—')) line = line.split('—')[0].trim();

    if (
      !line.includes('@') &&
      !line.includes('http') &&
      !/resume|curriculum|vitae|phone|mobile|email|contact|summary|skills|education/i.test(line) &&
      line.length >= 3 &&
      line.length <= 40 &&
      /^[a-zA-Z\s.-]+$/.test(line)
    ) {
      name = line;
      break;
    }
  }

  // 4. Location
  let location: string | null = null;
  const locMatch = text.match(/(?:[A-Z][a-zA-Z\s]+,\s*(?:[A-Z]{2}|[A-Z][a-zA-Z]+))(?:\s*\|\s*|\n|$)/);
  if (locMatch) {
    location = locMatch[0].replace(/[|\n]/g, '').trim();
  }

  // 5. Summary
  const summary = sections.summary ? sections.summary.trim() : null;

  // 6. Skills extraction (both from skills section and general text taxonomy)
  const skillsText = sections.skills ? `${sections.skills}\n${text}` : text;
  const detectedSkills = extractTechnicalSkills(skillsText);

  // Parse direct skill lines from skills section
  if (sections.skills) {
    const rawSkillLines = sections.skills.split('\n');
    rawSkillLines.forEach((line) => {
      const cleanLine = line.replace(/^[a-zA-Z\s&/]+:\s*/, '');
      const parts = cleanLine.split(/[,|•;]+/).map((p) => p.trim());
      parts.forEach((p) => {
        if (p.length > 1 && p.length < 30 && !/^(?:languages|frameworks|tools|databases|cloud|skills):?$/i.test(p)) {
          const lowerP = p.toLowerCase();
          if (!detectedSkills.some((s) => s.toLowerCase() === lowerP)) {
            // Keep if it looks like a valid technical skill or tool
            if (/[a-zA-Z0-9+#.-]+/.test(p)) {
              detectedSkills.push(p);
            }
          }
        }
      });
    });
  }

  const technicalSkills = categorizeSkills(detectedSkills);
  const flattenedSkills = Array.from(new Set(detectedSkills));

  // 7. Projects extraction
  const projects: CandidateProfile['projects'] = [];
  const projectSource = sections.projects || '';
  if (projectSource) {
    const projectBlocks = projectSource.split(/\n(?=[A-Z0-9][a-zA-Z0-9\s-]{2,50}(?:\n|\s*[-–—|:]))/);
    projectBlocks.forEach((block) => {
      const bLines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (bLines.length === 0) return;

      const titleLine = bLines[0].replace(/^[-•*]\s*/, '').replace(/[:|].*$/, '').trim();
      if (titleLine.length < 3 || /^(?:projects|key projects|notable projects)$/i.test(titleLine)) return;

      const bullets = bLines.slice(1);
      const projectDesc = bullets.join(' ');
      const pTechs = extractTechnicalSkills(block);

      const results = bullets.filter((b) =>
        /\d+%|\d+\s*(?:rps|req|users|events|ms|s|gb|tb|concurrent)|reduced|optimized|scaled|increased/i.test(b)
      );

      projects.push({
        projectName: titleLine.length > 60 ? titleLine.substring(0, 60) + '...' : titleLine,
        projectDescription: projectDesc || titleLine,
        role: null,
        technologiesUsed: pTechs,
        methodsOrAlgorithms: [],
        responsibilities: bullets,
        resultsOrAchievements: results,
      });
    });
  }

  // Fallback project extraction if sections.projects wasn't recognized
  if (projects.length === 0) {
    const projectRegex = /(?:^|\n)\s*(?:projects|notable projects|key projects)\s*:?\s*\n([\s\S]*?)(?=(?:\n\s*(?:work experience|professional experience|employment history|education|technical skills|skills|certifications|achievements)\s*:?|\s*$))/i;
    const projectMatch = text.match(projectRegex);
    if (projectMatch && projectMatch[1]) {
      const pLines = projectMatch[1].split('\n').map((l) => l.trim()).filter((l) => l.length > 5);
      const sample = pLines.slice(0, 3);
      sample.forEach((p) => {
        if (!/^(?:projects|key projects):?$/i.test(p)) {
          projects.push({
            projectName: p.length > 50 ? p.substring(0, 50) + '...' : p,
            projectDescription: p,
            role: null,
            technologiesUsed: extractTechnicalSkills(p),
            methodsOrAlgorithms: [],
            responsibilities: [p],
            resultsOrAchievements: [],
          });
        }
      });
    }
  }

  // 8. Work Experience & Internships extraction
  const experience: CandidateProfile['experience'] = [];
  const internships: NonNullable<CandidateProfile['internships']> = [];
  const expSource = sections.experience || '';

  if (expSource) {
    const expBlocks = expSource.split(/\n(?=[A-Z][a-zA-Z0-9\s.,|—–-]{3,60}(?:\||—|–|-|\d{4}))/);
    expBlocks.forEach((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) return;

      const header = lines[0];
      const parts = header.split(/[|—–]+/).map((p) => p.trim());
      const role = parts[0] || null;
      const company = parts[1] || null;
      const period = parts[2] || (header.match(/(?:(?:19|20)\d{2}\s*[-–—]\s*(?:present|(?:19|20)\d{2}))/i)?.[0] || null);

      const bullets = lines.slice(1);
      const isIntern = /intern(?:ship)?/i.test(header) || /intern(?:ship)?/i.test(role || '');
      const expTechs = extractTechnicalSkills(block);

      const expItem = {
        company: company || (role && role.length < 35 ? role : 'Company'),
        jobTitle: company ? role : null,
        employmentPeriod: period,
        responsibilities: bullets.length > 0 ? bullets : [header],
        technologiesUsed: expTechs,
        achievements: bullets.filter((b) => /\d+%|reduced|scaled|increased|launched|deployed/i.test(b)),
        isInternship: isIntern,
      };

      experience.push(expItem);
      if (isIntern) {
        internships.push({
          company: expItem.company,
          role: expItem.jobTitle,
          duration: expItem.employmentPeriod,
          responsibilities: expItem.responsibilities,
          technologies: expItem.technologiesUsed,
        });
      }
    });
  }

  // Fallback experience extraction
  if (experience.length === 0) {
    const expRegex = /(?:^|\n)\s*(?:work experience|professional experience|employment history|work history|experience)\s*:?\s*\n([\s\S]*?)(?=(?:\n\s*(?:projects|notable projects|key projects|education|technical skills|skills|certifications|achievements)\s*:?|\s*$))/i;
    const expMatch = text.match(expRegex);
    if (expMatch && expMatch[1]) {
      const eLines = expMatch[1].split('\n').map((l) => l.trim()).filter((l) => l.length > 8);
      eLines.slice(0, 3).forEach((e) => {
        const parts = e.split('|').map((p) => p.trim());
        const isIntern = /intern(?:ship)?/i.test(e);
        experience.push({
          company: parts[1] || parts[0].substring(0, 40),
          jobTitle: parts[1] ? parts[0] : null,
          employmentPeriod: parts[2] || null,
          responsibilities: [e],
          technologiesUsed: extractTechnicalSkills(e),
          achievements: [],
          isInternship: isIntern,
        });
      });
    }
  }

  // 9. Certifications extraction (strictly zero hallucinations: only if present)
  const certifications: CandidateProfile['certifications'] = [];
  const certSource = sections.certifications || '';
  if (certSource) {
    const certLines = certSource.split('\n').map((l) => l.trim()).filter((l) => l.length > 3);
    certLines.forEach((line) => {
      if (/^(?:certifications|certificates|licenses):?$/i.test(line)) return;
      const cleanLine = line.replace(/^[-•*]\s*/, '').trim();
      const yearMatch = cleanLine.match(/\b(20\d{2}|19\d{2})\b/);
      const year = yearMatch ? yearMatch[0] : null;

      let org: string | null = null;
      if (/aws|amazon/i.test(cleanLine)) org = 'Amazon Web Services';
      else if (/google cloud|gcp/i.test(cleanLine)) org = 'Google Cloud';
      else if (/azure|microsoft/i.test(cleanLine)) org = 'Microsoft';
      else if (/deeplearning\.ai|coursera/i.test(cleanLine)) org = 'DeepLearning.AI / Coursera';
      else if (/cncf|linux foundation/i.test(cleanLine)) org = 'CNCF';

      certifications.push({
        certificationName: cleanLine,
        issuingOrganization: org,
        year,
      });
    });
  }

  // Also check for explicit certification lines in overall text if section was not distinctly separated
  if (certifications.length === 0) {
    const certRegex = /(?:aws certified|machine learning specialization|deep learning specialization|certified kubernetes administrator|cka|azure fundamentals|google cloud certified)[a-zA-Z0-9\s:–—-]*/gi;
    const certMatches = text.match(certRegex);
    if (certMatches) {
      certMatches.forEach((m) => {
        const trimmed = m.trim();
        if (trimmed.length > 5 && !certifications.some((c) => c.certificationName?.toLowerCase() === trimmed.toLowerCase())) {
          certifications.push({
            certificationName: trimmed,
            issuingOrganization: null,
            year: null,
          });
        }
      });
    }
  }

  // 10. Education extraction
  const education: CandidateProfile['education'] = [];
  const eduSource = sections.education || text;
  const eduRegex = /(?:bachelor|master|b\.tech|m\.tech|b\.e|m\.e|b\.s|m\.s|phd|diploma)[\w\s.,-]{0,75}/gi;
  const eduMatches = eduSource.match(eduRegex);
  if (eduMatches) {
    eduMatches.slice(0, 2).forEach((deg) => {
      const yearMatch = deg.match(/\b(20\d{2}|19\d{2})\b/);
      education.push({
        degree: deg.trim(),
        branch: null,
        institution: null,
        graduationYear: yearMatch ? yearMatch[0] : null,
      });
    });
  }

  // 11. Achievements & Publications
  const achievements: string[] = [];
  if (sections.achievements) {
    const achLines = sections.achievements.split('\n').map((l) => l.trim()).filter((l) => l.length > 5);
    achLines.forEach((l) => {
      if (!/^(?:achievements|awards|honors|publications):?$/i.test(l)) {
        achievements.push(l.replace(/^[-•*]\s*/, ''));
      }
    });
  }

  return {
    personal: {
      name,
      email,
      phone,
      location,
    },
    summary,
    skills: flattenedSkills,
    technologies: flattenedSkills,
    education,
    technicalSkills,
    experience,
    internships: internships.length > 0 ? internships : undefined,
    projects,
    certifications,
    achievements,
    publications: [],
  };
}

/**
 * Analyze extracted resume text and produce a structured CandidateProfile.
 * Uses OpenRouter LLM when available for comprehensive extraction,
 * falling back to deterministic heuristic extraction if unconfigured or error occurs.
 */
export async function analyzeResumeText(resumeText: string): Promise<CandidateProfile> {
  if (OPENROUTER_API_KEY && !OPENROUTER_API_KEY.includes('your-openrouter')) {
    try {
      const prompt = `You are a strict, objective Resume Information Extraction Engine for "IntelliInterview".
Extract ONLY information explicitly stated in the candidate's resume below.
CRITICAL CONSTRAINT: NEVER invent, hallucinate, or assume any skill, experience, degree, company, or project that is NOT present in the text. If any field is not found, return null or an empty array.

Resume Text:
"""
${resumeText.substring(0, 8000)}
"""

Respond with valid JSON ONLY matching this schema (do NOT include markdown code blocks \`\`\`json):
{
  "personal": {
    "name": "Full name or null",
    "email": "Email or null",
    "phone": "Phone or null",
    "location": "City/State/Country or null"
  },
  "summary": "Summary text or null",
  "skills": ["Skill 1", "Skill 2"],
  "technologies": ["Tech 1", "Tech 2"],
  "education": [
    {
      "degree": "Degree name or null",
      "branch": "Major/Specialization or null",
      "institution": "University/College or null",
      "graduationYear": "Year or null",
      "relevantCoursework": []
    }
  ],
  "technicalSkills": {
    "programmingLanguages": [],
    "frameworks": [],
    "libraries": [],
    "databases": [],
    "cloudTechnologies": [],
    "devopsTools": [],
    "aiMlTechnologies": [],
    "developmentTools": [],
    "otherTechnicalSkills": []
  },
  "experience": [
    {
      "company": "Company Name or null",
      "jobTitle": "Job Title or null",
      "employmentPeriod": "Dates or null",
      "responsibilities": ["Responsibility 1"],
      "technologiesUsed": ["Tech 1"],
      "achievements": [],
      "isInternship": false
    }
  ],
  "projects": [
    {
      "projectName": "Project Title or null",
      "projectDescription": "Concise summary or null",
      "role": "Role or null",
      "technologiesUsed": ["Tech 1"],
      "methodsOrAlgorithms": [],
      "responsibilities": ["Responsibility 1"],
      "resultsOrAchievements": []
    }
  ],
  "certifications": [
    {
      "certificationName": "Cert Name or null",
      "issuingOrganization": "Org or null",
      "year": "Year or null"
    }
  ],
  "achievements": []
}`;

      const response = await axios.post(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          model: OPENROUTER_MODEL,
          messages: [
            {
              role: 'system',
              content: 'You extract structured resume data strictly without hallucination. Output valid JSON only.',
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          temperature: 0.1,
        },
        {
          headers: {
            Authorization: `Bearer ${OPENROUTER_API_KEY}`,
            'HTTP-Referer': 'https://intelliinterview.local',
            'X-Title': 'IntelliInterview',
            'Content-Type': 'application/json',
          },
          timeout: 25000,
        }
      );

      const content = response.data?.choices?.[0]?.message?.content;
      if (content) {
        const cleaned = content.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (parsed && parsed.technicalSkills) {
          return parsed as CandidateProfile;
        }
      }
    } catch (err) {
      console.warn('OpenRouter resume analysis failed, using deterministic ML heuristic extraction:', err);
    }
  }

  // Fallback heuristic extraction
  return extractProfileHeuristically(resumeText);
}

/**
 * Compare Job Description with Candidate Profile to produce matching insights
 */
export function matchJobAndResume(
  paramsOrCandidateProfile:
    | {
        jobPosition: string;
        jobDescription: string;
        candidateProfile: CandidateProfile;
      }
    | CandidateProfile,
  jobDescriptionOrPosition?: string,
  jobDescriptionParam?: string
): JobResumeMatch {
  let jobPosition = '';
  let jobDescription = '';
  let candidateProfile: CandidateProfile;

  if (paramsOrCandidateProfile && 'technicalSkills' in paramsOrCandidateProfile) {
    candidateProfile = paramsOrCandidateProfile;
    jobPosition = jobDescriptionParam ? (jobDescriptionOrPosition || '') : '';
    jobDescription = jobDescriptionParam || jobDescriptionOrPosition || '';
  } else if (paramsOrCandidateProfile && 'candidateProfile' in paramsOrCandidateProfile) {
    jobPosition = paramsOrCandidateProfile.jobPosition || '';
    jobDescription = paramsOrCandidateProfile.jobDescription || '';
    candidateProfile = paramsOrCandidateProfile.candidateProfile;
  } else {
    throw new Error('Invalid arguments provided to matchJobAndResume');
  }

  // Extract skills demanded by job
  const jobSkills = extractTechnicalSkills(`${jobPosition} ${jobDescription}`);

  // Flatten candidate skills
  const candidateSkillsSet = new Set<string>();
  const ts = candidateProfile.technicalSkills;
  const anyTs = ts as any;
  const allCandidateSkills = [
    ...(candidateProfile.skills || []),
    ...(ts?.programmingLanguages || anyTs?.languages || []),
    ...(ts?.frameworks || []),
    ...(ts?.libraries || []),
    ...(ts?.databases || []),
    ...(ts?.cloudTechnologies || anyTs?.cloudDevOps || []),
    ...(ts?.devopsTools || []),
    ...(ts?.aiMlTechnologies || anyTs?.machineLearning || []),
    ...(ts?.developmentTools || anyTs?.testing || []),
    ...(ts?.otherTechnicalSkills || anyTs?.other || []),
  ];

  allCandidateSkills.forEach((s) => candidateSkillsSet.add(s.toLowerCase().trim()));

  // Include project technologies
  (candidateProfile.projects || []).forEach((p) => {
    (p.technologiesUsed || (p as any).technologies || []).forEach((t: string) =>
      candidateSkillsSet.add(t.toLowerCase().trim())
    );
  });

  // Calculate matched and missing/undemonstrated skills
  const matchedSkills: string[] = [];
  const missingOrUndemonstratedSkills: string[] = [];

  jobSkills.forEach((reqSkill) => {
    const normalizedReq = reqSkill.toLowerCase().trim();
    let found = false;
    for (const candSkill of candidateSkillsSet) {
      if (candSkill.includes(normalizedReq) || normalizedReq.includes(candSkill)) {
        found = true;
        break;
      }
    }

    if (found) {
      if (!matchedSkills.includes(reqSkill)) matchedSkills.push(reqSkill);
    } else {
      if (!missingOrUndemonstratedSkills.includes(reqSkill)) {
        missingOrUndemonstratedSkills.push(reqSkill);
      }
    }
  });

  // Relevant projects
  const relevantProjects: string[] = [];
  (candidateProfile.projects || []).forEach((p) => {
    if (p.projectName) {
      const pTechs = (p.technologiesUsed || []).map((t) => t.toLowerCase());
      const hasMatch = jobSkills.some((s) => pTechs.includes(s.toLowerCase()));
      if (hasMatch || relevantProjects.length < 2) {
        relevantProjects.push(p.projectName);
      }
    }
  });

  // Relevant experiences
  const relevantExperience: string[] = [];
  (candidateProfile.experience || []).forEach((e) => {
    if (e.jobTitle || e.company) {
      relevantExperience.push(`${e.jobTitle || 'Role'} at ${e.company || 'Company'}`);
    }
  });

  // Areas to verify
  const areasToVerify: string[] = [];
  if (missingOrUndemonstratedSkills.length > 0) {
    areasToVerify.push(`Experience with ${missingOrUndemonstratedSkills.slice(0, 3).join(', ')} (not demonstrated in resume)`);
  }
  if (matchedSkills.length > 0) {
    areasToVerify.push(`Depth of practical implementation in ${matchedSkills.slice(0, 2).join(' and ')}`);
  }
  if (relevantProjects.length > 0) {
    areasToVerify.push(`Specific architectural role and metric outcomes in project "${relevantProjects[0]}"`);
  }

  const matchPercent = jobSkills.length > 0
    ? Math.round((matchedSkills.length / jobSkills.length) * 100)
    : 100;

  const matchSummary = `${matchedSkills.length} of ${jobSkills.length} key required technical skills detected (${matchPercent}% match). ${missingOrUndemonstratedSkills.length} requirement(s) need verification.`;

  return {
    matchedSkills,
    missingOrUndemonstratedSkills,
    relevantExperience,
    relevantProjects,
    areasToVerify,
    matchSummary,
  };
}

/**
 * Generates personalized interview questions by fusing Job Requirements + Resume Evidence.
 * Follows strict Zero-Hallucination rules, progressive difficulty (Easy 20%, Medium 50%, Hard 30%),
 * adaptive follow-up hints, and respects the target question count.
 */
export async function generatePersonalizedInterviewQuestions(params: {
  jobPosition: string;
  jobDescription: string;
  duration?: string;
  type?: string;
  questionCount?: number;
  candidateProfile: CandidateProfile;
  jobResumeMatch: JobResumeMatch;
}): Promise<QuestionItem[]> {
  const { jobPosition, jobDescription, duration = DEFAULT_INTERVIEW_DURATION, type = 'Technical', candidateProfile, jobResumeMatch } = params;

  // Determine target question count based on explicit parameter or duration
  let targetCount = params.questionCount;
  if (!targetCount || targetCount <= 0) {
    const durLower = duration.toLowerCase();
    if (durLower.includes('10 min')) targetCount = 5;
    else if (durLower.includes('15 min')) targetCount = 5;
    else if (durLower.includes('20 min')) targetCount = 6;
    else if (durLower.includes('30 min')) targetCount = 8;
    else if (durLower.includes('45 min')) targetCount = 10;
    else targetCount = 5;
  }

  if (OPENROUTER_API_KEY && !OPENROUTER_API_KEY.includes('your-openrouter')) {
    try {
      const prompt = `You are the AI Question Generation Engine in "IntelliInterview".
Your task is to generate exactly ${targetCount} highly personalized, professional interview questions for a real-time voice interview screening.

CRITICAL CONSTRAINTS (ZERO-HALLUCINATIONS & VOICE INTERVIEW RULES):
- You must NEVER invent projects, companies, skills, technologies, certifications, or work experience that are not present in the candidate's profile below.
- Strictly personalize questions using ONLY information actually present in the resume.
- Balanced Interview Progression:
  1. Introduction / Candidate background (Easy)
  2. Resume-based questions on work experience or education (Easy/Medium)
  3. Technical fundamentals (Easy)
  4. Technical intermediate questions (Medium)
  5. Project-based questions (Medium - using projects actually mentioned in the resume)
  6. Advanced technical questions (Hard)
  7. Scenario / problem-solving questions (Medium/Hard)
  8. Behavioral / collaboration questions (Medium)
  9. Final wrap-up question (Easy)
- Difficulty must progress naturally from Easy to Medium to Hard.
- Ask ONE clear concept per question. Do NOT compound multiple questions in one question.
- Avoid duplicate or similar questions.
- Test practical understanding rather than memorization (prefer "How would you...", "Why would you choose...", "What would happen if...", "How would you debug...", "What trade-offs would you consider?").
- Use natural spoken English suitable for a VAPI voice interviewer (no markdown, no code blocks, no bullet lists, no asterisks).
- Questions must be answerable verbally within 30 to 120 seconds.

Target Job: ${jobPosition}
Interview Focus Type: ${type}
Target Question Count: ${targetCount}
Job Description:
${jobDescription}

Candidate Profile:
- Candidate Name: ${candidateProfile.personal?.name || 'Candidate'}
- Matched Skills: ${jobResumeMatch.matchedSkills.join(', ') || 'General engineering'}
- Missing / Undemonstrated Skills: ${jobResumeMatch.missingOrUndemonstratedSkills.join(', ') || 'None'}
- Projects: ${candidateProfile.projects?.map((p) => `"${p.projectName || 'Project'}": ${p.projectDescription || ''} (Tech: ${p.technologiesUsed?.join(', ') || 'None'})`).join('; ') || 'None listed'}
- Experience: ${candidateProfile.experience?.map((e) => `${e.jobTitle || 'Role'} at ${e.company || 'Company'} (${e.isInternship ? 'Internship' : 'Full-time'}) - Responsibilities: ${e.responsibilities?.join('; ') || 'N/A'}`).join('; ') || 'None listed'}
- Certifications: ${candidateProfile.certifications?.map((c) => `${c.certificationName || 'Cert'} (${c.issuingOrganization || 'N/A'})`).join('; ') || 'None listed'}

Return strictly valid JSON only without markdown formatting. Array schema:
[
  {
    "question": "Can you explain how you would handle overfitting in a machine learning model?",
    "category": "Technical",
    "difficulty": "Easy | Medium | Hard",
    "skill": "Machine Learning",
    "reason": "Tests practical understanding of model generalization",
    "expectedKeyPoints": ["Regularization techniques", "Cross-validation", "Data augmentation"],
    "followUpHint": "Contextual adaptive follow-up hint"
  }
]`;

      const response = await axios.post(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          model: OPENROUTER_MODEL,
          messages: [
            {
              role: 'system',
              content: 'You generate personalized interview questions based on job description and resume evidence. Output valid JSON array only.',
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          temperature: 0.5,
        },
        {
          headers: {
            Authorization: `Bearer ${OPENROUTER_API_KEY}`,
            'HTTP-Referer': 'https://intelliinterview.local',
            'X-Title': 'IntelliInterview',
            'Content-Type': 'application/json',
          },
          timeout: 25000,
        }
      );

      const content = response.data?.choices?.[0]?.message?.content;
      if (content) {
        const cleaned = content.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const validatedList: QuestionItem[] = [];
          const existingTexts: string[] = [];

          for (const item of parsed) {
            const check = validateAndFormatQuestion(
              {
                question: item.question,
                category: item.category || 'Personalized Technical',
                difficulty: item.difficulty,
                skill: item.skill,
                reason: item.reason,
                expectedKeyPoints: item.expectedKeyPoints,
                followUpHint: item.followUpHint,
              },
              existingTexts,
              { jobPosition }
            );

            if (check.cleanedQuestion) {
              validatedList.push(check.cleanedQuestion);
              existingTexts.push(check.cleanedQuestion.question);
            }
            if (validatedList.length >= targetCount) break;
          }

          if (validatedList.length > 0) {
            // Sort by progressive difficulty: Easy -> Medium -> Hard
            const diffWeight: Record<string, number> = { Easy: 1, Medium: 2, Hard: 3 };
            validatedList.sort((a, b) => (diffWeight[a.difficulty || 'Medium'] || 2) - (diffWeight[b.difficulty || 'Medium'] || 2));

            return validatedList.map((item, idx) => ({
              ...item,
              id: `q-${idx + 1}`,
            }));
          }
        }
      }
    } catch (err) {
      console.warn('OpenRouter personalized question generation failed, falling back to algorithmic synthesis:', err);
    }
  }

  // Deterministic Algorithmic Question Synthesis Engine (Guaranteed Zero-Hallucination & Balanced Flow)
  const questionPool: QuestionItem[] = [];

  const projects = candidateProfile.projects || [];
  const experienceList = candidateProfile.experience || [];
  const certs = candidateProfile.certifications || [];
  const matchedSkills = jobResumeMatch.matchedSkills || [];
  const missingSkills = jobResumeMatch.missingOrUndemonstratedSkills || [];

  const primarySkill = matchedSkills[0] || (candidateProfile.skills && candidateProfile.skills[0]) || 'software engineering';
  const secondarySkill = matchedSkills[1] || (candidateProfile.skills && candidateProfile.skills[1]) || 'system design';

  // 1. CANDIDATE BACKGROUND & MOTIVATION (Easy)
  questionPool.push({
    question: `Could you walk me through your technical background and what motivated you to apply for this ${jobPosition} role?`,
    category: 'Candidate Background',
    difficulty: 'Easy',
    skill: 'Communication & Background',
    reason: 'Assesses candidate background, career trajectory, and role alignment',
    source: 'experience',
    expectedKeyPoints: [
      'Concise summary of technical education and journey',
      `Demonstrated interest in the ${jobPosition} position`,
      'Effective verbal communication',
    ],
    followUpHint: 'Ask about their favorite technical area or technology mentioned in their introduction.',
  });

  // 2. PROJECT-BASED QUESTIONS (High Priority - Grounded in Actual Resume Projects)
  if (projects.length > 0) {
    const firstProject = projects[0];
    const pTechs = (firstProject.technologiesUsed && firstProject.technologiesUsed.length > 0)
      ? firstProject.technologiesUsed.slice(0, 3).join(' and ')
      : primarySkill;

    // Project Q1: Architectural overview & contribution (Easy)
    questionPool.push({
      question: `In your project "${firstProject.projectName}", you worked with ${pTechs}. Could you walk me through the high-level architecture of this system and highlight your specific technical contributions?`,
      category: 'Project-based Deep Dive',
      difficulty: 'Easy',
      skill: pTechs,
      reason: `Evaluates architecture ownership and candidate contribution in project "${firstProject.projectName}"`,
      source: 'project',
      expectedKeyPoints: [
        `System architecture and role of ${pTechs}`,
        'Clear ownership and individual contribution',
        'Rationale behind core technical decisions',
      ],
      followUpHint: `If the candidate explains the high-level flow, ask: "Why did you choose ${pTechs} over alternative architectures or libraries for this project?"`,
    });

    // Project Q2: Technical challenges, debugging, and performance (Medium)
    const metricHighlight = firstProject.resultsOrAchievements?.[0];
    if (metricHighlight) {
      questionPool.push({
        question: `For "${firstProject.projectName}", your resume mentions ${metricHighlight}. What was the most significant technical bottleneck or debugging challenge you ran into, and how did you diagnose and resolve it?`,
        category: 'Project Problem-Solving',
        difficulty: 'Medium',
        skill: 'Debugging & Troubleshooting',
        reason: 'Tests practical problem-solving and systematic root cause analysis',
        source: 'project',
        expectedKeyPoints: [
          'Root cause analysis and profiling',
          'Systematic debugging methodology',
          `Measurable performance outcome (${metricHighlight})`,
        ],
        followUpHint: 'If the candidate outlines their debugging process, ask: "How did you verify that your fix did not introduce performance regressions under concurrent load?"',
      });
    } else {
      questionPool.push({
        question: `While developing "${firstProject.projectName}", what was the most complex technical hurdle or debugging challenge you encountered with ${pTechs}, and what was your step-by-step resolution?`,
        category: 'Project Problem-Solving',
        difficulty: 'Medium',
        skill: pTechs,
        reason: 'Assesses practical debugging and resilience in real project development',
        source: 'project',
        expectedKeyPoints: [
          'Problem isolation and root cause analysis',
          `Handling edge cases in ${pTechs}`,
          'Verification and testing strategy',
        ],
        followUpHint: 'If the candidate describes the bug, ask: "What architectural safeguard or test coverage did you put in place to prevent similar issues in the future?"',
      });
    }

    // Project Q3: Scaling / Concurrency / Trade-offs (Hard)
    if (projects.length > 1) {
      const secondProject = projects[1];
      const p2Techs = (secondProject.technologiesUsed && secondProject.technologiesUsed.length > 0)
        ? secondProject.technologiesUsed.slice(0, 2).join(' and ')
        : 'the stack';

      questionPool.push({
        question: `Looking at another project on your resume, "${secondProject.projectName}" utilizing ${p2Techs}: If this system experienced a 10x surge in concurrent traffic, which component would bottleneck first, and how would you redesign the caching or data layer to handle the load?`,
        category: 'System Architecture & Scaling',
        difficulty: 'Hard',
        skill: 'Distributed Systems & Scaling',
        reason: `Tests scaling instincts and concurrency design on "${secondProject.projectName}"`,
        source: 'project',
        expectedKeyPoints: [
          'Concurrency bottleneck analysis',
          'Caching, sharding, or asynchronous queue strategies',
          'Data consistency trade-offs',
        ],
        followUpHint: 'If the candidate suggests an asynchronous queue or cache, ask: "How would you handle cache invalidation or dead letter message processing in that scenario?"',
      });
    } else {
      questionPool.push({
        question: `If "${firstProject.projectName}" were deployed to production handling 10x its current user volume, what database or concurrency bottlenecks would you anticipate, and how would you re-architect it for high availability?`,
        category: 'System Architecture & Scaling',
        difficulty: 'Hard',
        skill: 'High Availability & Scaling',
        reason: 'Evaluates architectural scaling knowledge and performance bottleneck diagnosis',
        source: 'project',
        expectedKeyPoints: [
          'Scalability planning and bottleneck identification',
          'Horizontal scaling vs read-replica patterns',
          'System resilience and failover mechanisms',
        ],
        followUpHint: 'If the candidate mentions scaling the database, ask: "How would you maintain transactional consistency during distributed failover?"',
      });
    }
  }

  // 3. EXPERIENCE & INTERNSHIP QUESTIONS (Documented Responsibilities)
  if (experienceList.length > 0) {
    const primaryExp = experienceList[0];
    const roleTitle = primaryExp.jobTitle || 'engineer';
    const comp = primaryExp.company || 'your past organization';
    const resp = (primaryExp.responsibilities && primaryExp.responsibilities[0]) || '';
    const expTech = (primaryExp.technologiesUsed && primaryExp.technologiesUsed[0]) || primarySkill;

    if (primaryExp.isInternship) {
      questionPool.push({
        question: `During your internship at ${comp} as ${roleTitle}, you gained hands-on experience ${resp ? `working on "${resp.substring(0, 80)}"` : `with ${expTech}`}. Could you describe one specific feature or module you developed and how you handled error handling and testing?`,
        category: 'Internship Experience',
        difficulty: 'Medium',
        skill: expTech,
        reason: `Evaluates production contributions and code rigor during internship at ${comp}`,
        source: 'experience',
        expectedKeyPoints: [
          'Clean modular design and code structure',
          'Input validation and defensive error handling',
          'Team collaboration and code review feedback',
        ],
        followUpHint: 'If the candidate describes their implementation, ask: "What was the most valuable technical lesson you learned from senior engineers on that team?"',
      });
    } else {
      questionPool.push({
        question: `At ${comp} where you served as ${roleTitle}, your work included ${resp ? `"${resp.substring(0, 80)}"` : `production systems with ${expTech}`}. Could you share an example of a technical trade-off or architectural decision you made in that role to ensure reliability?`,
        category: 'Work Experience',
        difficulty: 'Medium',
        skill: expTech,
        reason: `Probes engineering trade-offs and decision making during role at ${comp}`,
        source: 'experience',
        expectedKeyPoints: [
          'Evaluation of technical trade-offs',
          'Impact on system stability and maintenance',
          'Collaboration with team and stakeholders',
        ],
        followUpHint: 'If the candidate discusses a trade-off, ask: "Looking back, is there anything you would architect differently with the context you have today?"',
      });
    }
  }

  // 4. CERTIFICATION-BASED QUESTIONS (Only if candidate explicitly holds certifications)
  if (certs.length > 0) {
    const cert = certs[0];
    const certName = cert.certificationName || 'your technical certification';
    const org = cert.issuingOrganization ? ` from ${cert.issuingOrganization}` : '';

    questionPool.push({
      question: `You earned the "${certName}" credential${org}. How have you applied the core principles or methodologies learned from that program to real-world engineering problems in your projects?`,
      category: 'Certification Verification',
      difficulty: 'Medium',
      skill: certName,
      reason: `Verifies practical application of certification ${certName} in real-world scenarios`,
      source: 'certification',
      expectedKeyPoints: [
        `Practical understanding of concepts in ${certName}`,
        'Translation of theoretical best practices into running code',
        'Objective evaluation of real-world constraints',
      ],
      followUpHint: 'If the candidate explains a theoretical technique, ask: "Can you walk me through a specific scenario where system constraints required you to adapt that textbook approach?"',
    });
  }

  // 5. TECHNICAL FUNDAMENTALS (Easy)
  questionPool.push({
    question: `In your work with ${primarySkill}, what foundational principles or best practices do you always adhere to when structuring a new module or service?`,
    category: `Technical Fundamentals: ${primarySkill}`,
    difficulty: 'Easy',
    skill: primarySkill,
    reason: `Evaluates core conceptual grounding and code hygiene in ${primarySkill}`,
    source: 'skill',
    expectedKeyPoints: [
      `Modular organization and idiom adherence in ${primarySkill}`,
      'Separation of concerns',
      'Defensive error handling and typing',
    ],
    followUpHint: 'Ask how they structure automated tests for that pattern.',
  });

  // 6. TECHNICAL INTERMEDIATE: Practical implementation & trade-offs (Medium)
  if (/python/i.test(primarySkill)) {
    questionPool.push({
      question: `Your resume emphasizes practical experience with Python. In production backends or data pipelines, how do you handle concurrency, memory management, and performance bottlenecks when processing large workloads?`,
      category: `Technical Skills: Python`,
      difficulty: 'Medium',
      skill: 'Python Concurrency & Memory',
      reason: 'Tests practical understanding of Python runtime characteristics and scale',
      source: 'skill',
      expectedKeyPoints: [
        'Concurrency models (asyncio, multiprocessing, or threading)',
        'Memory efficiency (generators, iterator patterns)',
        'Profiling tools and algorithmic efficiency',
      ],
      followUpHint: 'If the candidate discusses asyncio or threading, ask: "In what specific scenarios would you choose multiprocessing over asynchronous I/O?"',
    });
  } else if (/react|next/i.test(primarySkill)) {
    questionPool.push({
      question: `With your documented experience in ${primarySkill}, how do you structure state management and optimize rendering performance to prevent unnecessary re-renders in data-intensive user interfaces?`,
      category: `Technical Skills: ${primarySkill}`,
      difficulty: 'Medium',
      skill: `${primarySkill} State Architecture`,
      reason: 'Probes state management patterns and rendering lifecycle optimization',
      source: 'skill',
      expectedKeyPoints: [
        'State colocation and context/store architecture',
        'Memoization trade-offs and render lifecycles',
        'Clean separation of server and client components',
      ],
      followUpHint: 'If the candidate mentions memoization hooks, ask: "What hidden runtime overhead or debugging challenges can occur when overusing memoization?"',
    });
  } else if (/postgres|sql|mongo|redis/i.test(primarySkill)) {
    questionPool.push({
      question: `Having worked with ${primarySkill}, what strategies do you employ for indexing, connection pooling, and query optimization when handling heavy concurrent read and write operations?`,
      category: `Technical Skills: ${primarySkill}`,
      difficulty: 'Medium',
      skill: `${primarySkill} Database Optimization`,
      reason: 'Evaluates practical indexing strategy, query execution plans, and connection pool sizing',
      source: 'skill',
      expectedKeyPoints: [
        'Index strategy (B-tree, composite, or partial indexes)',
        'Query plan analysis (EXPLAIN/ANALYZE)',
        'Transaction isolation levels and locking contention',
      ],
      followUpHint: 'If the candidate mentions adding indexes, ask: "How do you balance read acceleration against write latency degradation when adding secondary indexes?"',
    });
  } else {
    questionPool.push({
      question: `Based on your hands-on background in ${primarySkill}, how do you ensure code maintainability, robust error handling, and testability when building modular production components?`,
      category: `Technical Skills: ${primarySkill}`,
      difficulty: 'Medium',
      skill: primarySkill,
      reason: `Assesses modular architecture, defensive programming, and test coverage in ${primarySkill}`,
      source: 'skill',
      expectedKeyPoints: [
        `Core idioms and patterns in ${primarySkill}`,
        'Automated testing and defensive programming',
        'Modular decoupling and interface design',
      ],
      followUpHint: 'If the candidate describes their pattern, ask: "What trade-offs did you observe when applying that design pattern in practice?"',
    });
  }

  // 7. ADVANCED TECHNICAL (Hard)
  if (secondarySkill && secondarySkill !== primarySkill) {
    questionPool.push({
      question: `In addition to ${primarySkill}, your resume highlights ${secondarySkill}. Can you walk me through how you integrated ${secondarySkill} into a previous architecture to optimize performance or simplify system complexity?`,
      category: `Technical Skills: ${secondarySkill}`,
      difficulty: 'Hard',
      skill: secondarySkill,
      reason: `Evaluates inter-system integration and complex boundary handling between ${primarySkill} and ${secondarySkill}`,
      source: 'skill',
      expectedKeyPoints: [
        `Practical architectural role of ${secondarySkill}`,
        'Inter-service communication or data flow',
        'Handling failure modes and edge cases',
      ],
      followUpHint: `If the candidate describes integration, ask: "What was the most difficult edge case you encountered between ${primarySkill} and ${secondarySkill}?"`,
    });
  }

  // 8. SCENARIO / PROBLEM-SOLVING QUESTION (Medium/Hard)
  questionPool.push({
    question: `How would you systematically debug a production issue where an API endpoint suddenly spikes from 50 milliseconds to 5 seconds under moderate user traffic?`,
    category: 'Scenario & Problem-Solving',
    difficulty: 'Hard',
    skill: 'Production Troubleshooting',
    reason: 'Evaluates triage methodology, observability, APM profiling, and root-cause isolation under pressure',
    source: 'job_alignment',
    expectedKeyPoints: [
      'Observability and APM metrics inspection (p95/p99 latency, CPU, memory, DB locks)',
      'Isolating network vs database query vs compute bottlenecks',
      'Mitigation steps and post-mortem regression testing',
    ],
    followUpHint: 'Ask how they would establish automated alerts to detect this before users notice.',
  });

  // 9. BEHAVIORAL / ENGINEERING COLLABORATION (Medium)
  questionPool.push({
    question: `Can you share an experience where you had to push back on a technical requirement or compromise on technical debt to meet a hard production launch deadline?`,
    category: 'Behavioral & Collaboration',
    difficulty: 'Medium',
    skill: 'Engineering Trade-offs & Communication',
    reason: 'Assesses pragmatic judgment, stakeholder alignment, and technical debt stewardship',
    source: 'experience',
    expectedKeyPoints: [
      'Objective rationale for trade-off decisions',
      'Clear communication with product and team members',
      'Plan to monitor and pay down technical debt post-launch',
    ],
    followUpHint: 'Ask what safeguards they implemented to ensure the technical debt was actually addressed.',
  });

  // 10. JOB ALIGNMENT & TRANSFERABLE SKILLS
  if (missingSkills.length > 0) {
    const missingSkill = missingSkills[0];
    questionPool.push({
      question: `For this ${jobPosition} role, our infrastructure heavily relies on ${missingSkill}. Drawing from your proven foundation in ${primarySkill}, what transferable architectural principles or design patterns would you leverage when ramping up to production speed with ${missingSkill}?`,
      category: 'Job Alignment & Transferable Skills',
      difficulty: 'Medium',
      skill: missingSkill,
      reason: `Probes learning agility and transferable systems knowledge for required skill ${missingSkill}`,
      source: 'job_alignment',
      expectedKeyPoints: [
        'Transferable systems paradigms',
        'Systematic approach to learning new technologies quickly',
        'Pragmatic engineering mindset',
      ],
      followUpHint: `If the candidate outlines transferable concepts, ask: "What diagnostic tools or learning resources would you rely on during your first few weeks to verify your code quality in ${missingSkill}?"`,
    });
  } else {
    questionPool.push({
      question: `In this ${jobPosition} position, scalability and resilience are critical. Drawing from your background in ${primarySkill}, how would you architect a resilient service boundary that gracefully tolerates third-party outages or network partitions?`,
      category: 'System Resilience & Design',
      difficulty: 'Hard',
      skill: 'System Resilience',
      reason: 'Tests resilience patterns including circuit breakers, graceful degradation, and idempotency',
      source: 'job_alignment',
      expectedKeyPoints: [
        'Circuit breaker and bulkhead patterns',
        'Graceful degradation and fallback responses',
        'Idempotency and retry jitter strategies',
      ],
      followUpHint: 'If the candidate discusses retries, ask: "How do you protect downstream databases from thundering herd issues when a recovered service comes back online?"',
    });
  }

  // 11. FINAL QUESTION (Easy)
  questionPool.push({
    question: `Looking ahead in your engineering career, what technical domain or architectural challenge are you most excited to tackle in this ${jobPosition} role?`,
    category: 'Career Vision',
    difficulty: 'Easy',
    skill: 'Continuous Learning',
    reason: 'Evaluates ambition, alignment with role, and forward-looking curiosity',
    source: 'experience',
    expectedKeyPoints: [
      'Clear technical ambition and alignment with company domain',
      'Passion for engineering excellence',
      'Articulate verbal vision',
    ],
    followUpHint: 'Conclude with natural conversational acknowledgment.',
  });

  // Filter and validate questions through Question Quality Check to guarantee:
  // - single question only
  // - no duplicates
  // - clean spoken format
  // - progressive difficulty
  const validatedPool: QuestionItem[] = [];
  const trackedQuestions: string[] = [];

  for (const rawQ of questionPool) {
    const check = validateAndFormatQuestion(rawQ, trackedQuestions, { jobPosition });
    if (check.cleanedQuestion) {
      validatedPool.push(check.cleanedQuestion);
      trackedQuestions.push(check.cleanedQuestion.question);
    }
  }

  // Select questions following progressive difficulty:
  // Target: ~20% Easy, ~50% Medium, ~30% Hard
  const easyQuestions = validatedPool.filter((q) => q.difficulty === 'Easy');
  const mediumQuestions = validatedPool.filter((q) => q.difficulty === 'Medium');
  const hardQuestions = validatedPool.filter((q) => q.difficulty === 'Hard');

  const targetEasyCount = Math.max(1, Math.round(targetCount * 0.2));
  const targetHardCount = Math.max(1, Math.round(targetCount * 0.3));
  const targetMediumCount = Math.max(1, targetCount - targetEasyCount - targetHardCount);

  const selectedEasy = easyQuestions.slice(0, targetEasyCount);
  const selectedMedium = mediumQuestions.slice(0, targetMediumCount);
  const selectedHard = hardQuestions.slice(0, targetHardCount);

  let finalQuestions = [...selectedEasy, ...selectedMedium, ...selectedHard];

  // Fill up if needed
  if (finalQuestions.length < targetCount) {
    const selectedTexts = new Set(finalQuestions.map((q) => q.question));
    for (const q of validatedPool) {
      if (!selectedTexts.has(q.question)) {
        finalQuestions.push(q);
        selectedTexts.add(q.question);
        if (finalQuestions.length >= targetCount) break;
      }
    }
  }

  // Progressive difficulty sorting: Easy -> Medium -> Hard
  const difficultyWeight: Record<string, number> = { Easy: 1, Medium: 2, Hard: 3 };
  finalQuestions.sort((a, b) => (difficultyWeight[a.difficulty || 'Medium'] || 2) - (difficultyWeight[b.difficulty || 'Medium'] || 2));

  // Cap to targetCount and assign sequential IDs
  return finalQuestions.slice(0, targetCount).map((q, idx) => ({
    ...q,
    id: `q-${idx + 1}`,
  }));
}
