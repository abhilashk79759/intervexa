'use client';

import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { supabase, isSupabaseConfigured } from '@/services/supabaseClient';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Cpu,
  Sparkles,
  ArrowRight,
  Trash2,
  Plus,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  AlertCircle,
  FileUp,
  FileCheck,
  RefreshCw,
  Check,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { toast } from 'sonner';
import { QuestionItem, InterviewType } from '@/types/database';
import { CandidateProfile, JobResumeMatch } from '@/services/resumeService';
import { getClientAuthHeaders } from '@/services/authClient';
import Link from 'next/link';
import DashboardShell from '@/components/ui/DashboardShell';
import JobRoleSelect from '@/components/dashboard/JobRoleSelect';
import { DEFAULT_INTERVIEW_DURATION, INTERVIEW_DURATION_MINUTES } from '@/types/interviewDuration';

export default function CreateInterviewPage() {
  return <React.Suspense fallback={null}><InterviewStudio /></React.Suspense>;
}

function InterviewStudio() {
  const { user, isLoading: isAuthLoading, updateUserCredits } = useAuth();
  const router = useRouter();

  React.useEffect(() => {
    if (!isAuthLoading) {
      if (!user) {
        router.replace('/login');
      } else if (user.role !== 'recruiter' && user.role !== 'admin') {
        router.replace('/candidate');
      }
    }
  }, [user, isAuthLoading, router]);

  // Core studio form states
  const [jobPosition, setJobPosition] = useState('');
  const type: InterviewType = 'Technical';
  const [difficultyLevel, setDifficultyLevel] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');
  const [duration, setDuration] = useState(DEFAULT_INTERVIEW_DURATION);
  const [experienceLevel, setExperienceLevel] = useState('Entry level');
  const [skillsTopics, setSkillsTopics] = useState<string[]>([
    'Machine Learning',
    'Data Structures',
    'Python',
    'AI Fundamentals',
  ]);
  const [newTopicInput, setNewTopicInput] = useState('');
  const [showTopicInput, setShowTopicInput] = useState(false);
  const [jobDescription, setJobDescription] = useState(
    'Technical interview covering Machine Learning, Data Structures, Python, AI Fundamentals, system design, and practical problem-solving.'
  );
  const isResumeMode = useSearchParams().get('mode') === 'resume';

  // AI Generation states
  const [isGenerating, setIsGenerating] = useState(false);
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [isGenerated, setIsGenerated] = useState(false);
  const [nlpAnalysis, setNlpAnalysis] = useState<any | null>(null);

  // Submission states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdInterviewData, setCreatedInterviewData] = useState<{
    interviewId: string;
    link: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Optional Resume states
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [resumeFilename, setResumeFilename] = useState<string | null>(null);
  const [resumeStoragePath, setResumeStoragePath] = useState<string | null>(null);
  const [isUploadingResume, setIsUploadingResume] = useState(false);
  const [resumeAnalysis, setResumeAnalysis] = useState<CandidateProfile | null>(null);
  const [jobResumeMatch, setJobResumeMatch] = useState<JobResumeMatch | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const generatingQuestions = React.useRef(false);
  const creatingInterview = React.useRef(false);

  const syncDescriptionFromTopics = (nextTopics: string[], title = jobPosition, diff = difficultyLevel) => {
    const cleanTopics = nextTopics.filter(Boolean);
    if (cleanTopics.length === 0) return;
    const roleName = title.trim() || 'this technical role';
    setJobDescription(
      `${diff}-level ${type} interview for ${roleName}. Key skills and evaluation topics include: ${cleanTopics.join(', ')}. Assess conceptual depth, practical project experience, and problem-solving clarity.`
    );
  };

  const handleAddTopic = () => {
    const clean = newTopicInput.trim();
    if (!clean) {
      setShowTopicInput(false);
      return;
    }
    if (!skillsTopics.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      const updated = [...skillsTopics, clean];
      setSkillsTopics(updated);
      syncDescriptionFromTopics(updated);
    }
    setNewTopicInput('');
    setShowTopicInput(false);
  };

  const handleRemoveTopic = (topicToRemove: string) => {
    const updated = skillsTopics.filter((t) => t !== topicToRemove);
    setSkillsTopics(updated);
    if (updated.length > 0) {
      syncDescriptionFromTopics(updated);
    }
  };

  const handleDifficultyChange = (diff: 'Easy' | 'Medium' | 'Hard') => {
    setDifficultyLevel(diff);
    if (skillsTopics.length > 0) {
      syncDescriptionFromTopics(skillsTopics, jobPosition, diff);
    }
  };

  const handleResumeSelect = async (file?: File) => {
    if (!file || isUploadingResume) return;
    setResumeAnalysis(null);
    setJobResumeMatch(null);
    setResumeStoragePath(null);

    const lowerName = file.name.toLowerCase();
    const isPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';
    const isDocx =
      lowerName.endsWith('.docx') ||
      lowerName.endsWith('.doc') ||
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.type === 'application/msword';

    if (!isPdf && !isDocx) {
      const err = 'Unsupported file format. Please upload a PDF (.pdf) or Word document (.docx).';
      setResumeError(err);
      toast.error(err);
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      const err = 'File size exceeds maximum 10MB limit.';
      setResumeError(err);
      toast.error(err);
      return;
    }

    if (file.size === 0) {
      const err = 'Uploaded file is empty (0 bytes).';
      setResumeError(err);
      toast.error(err);
      return;
    }

    setResumeFile(file);
    setResumeFilename(file.name);
    setResumeError(null);
    setIsUploadingResume(true);

    try {
      const formData = new FormData();
      formData.append('file', file);
      if (jobPosition) formData.append('jobPosition', jobPosition);
      if (jobDescription) formData.append('jobDescription', jobDescription);

      const res = await fetch('/api/resume/upload', {
        method: 'POST',
        headers: await getClientAuthHeaders(),
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setResumeAnalysis(data.candidateProfile);
        setJobResumeMatch(data.jobResumeMatch);
        setResumeStoragePath(data.storagePath);
        toast.success(`Resume analyzed: ${data.candidateProfile?.personal?.name || file.name}`);
      } else {
        const errorMsg = data.error || 'Failed to extract text from resume.';
        setResumeError(errorMsg);
        toast.error(errorMsg);
      }
    } catch (err: any) {
      const errorMsg = err.message || 'Error uploading resume.';
      setResumeError(errorMsg);
      toast.error(errorMsg);
    } finally {
      setIsUploadingResume(false);
    }
  };

  const handleRemoveResume = () => {
    setResumeFile(null);
    setResumeFilename(null);
    setResumeStoragePath(null);
    setResumeAnalysis(null);
    setJobResumeMatch(null);
    setResumeError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    toast.info('Resume removed.');
  };

  const handleGenerateQuestions = async () => {
    if (generatingQuestions.current) return;
    const cleanTitle = jobPosition.trim();
    if (!cleanTitle) {
      toast.error('Please enter an interview title.');
      return;
    }

    const effectiveDescription =
      jobDescription.trim().length >= 20
        ? `${jobDescription.trim()}${skillsTopics.length > 0 ? `\nFocus Topics (${difficultyLevel}): ${skillsTopics.join(', ')}` : ''}`
        : `${difficultyLevel}-level ${type} interview for ${cleanTitle} covering ${skillsTopics.join(', ') || cleanTitle}.`;

    if (isResumeMode && !resumeAnalysis) {
      toast.error('Upload a resume and wait for analysis before generating the interview.');
      return;
    }

    generatingQuestions.current = true;
    setIsGenerating(true);
    try {
      const res = await fetch('/api/ai-model', {
        method: 'POST',
        headers: await getClientAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          jobPosition: cleanTitle,
          jobDescription: `${difficultyLevel} level for ${experienceLevel} candidates. ${effectiveDescription}`,
          duration,
          type,
          candidateProfile: resumeAnalysis,
          jobResumeMatch: jobResumeMatch,
        }),
      });

      const data = await res.json();
      if (res.ok && data.questions) {
        setQuestions(data.questions);
        setNlpAnalysis(data.nlpAnalysis || null);
        setIsGenerated(true);
        if (data.isPersonalized) {
          toast.success(`Generated ${data.questions.length} resume-personalized questions!`);
        } else {
          toast.success(`Generated ${data.questions.length} interview questions!`);
        }
      } else {
        toast.error(data.error || 'Failed to generate questions');
      }
    } catch (err: any) {
      toast.error(err.message || 'Error communicating with AI model');
    } finally {
      generatingQuestions.current = false;
      setIsGenerating(false);
    }
  };

  const handleUpdateQuestion = (index: number, newText: string) => {
    setQuestions((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], question: newText };
      return copy;
    });
  };

  const handleRemoveQuestion = (index: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
    toast.info('Question removed');
  };

  const handleAddQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        question: 'Enter your custom interview question here...',
        category: type,
        expectedKeyPoints: ['Demonstrates domain knowledge', 'Provides concrete examples'],
      },
    ]);
  };

  const handleConfirmAndCreate = async () => {
    if (creatingInterview.current) return;

    if (!user || !user.email) {
      toast.error('Your session has expired. Please log in again.');
      router.push('/login');
      return;
    }

    if (user.credits < 1) {
      toast.error('Insufficient credits. 1 credit required to create an interview.');
      router.push('/recruiter/billing');
      return;
    }

    if (questions.length === 0) {
      toast.error('Please include at least one interview question.');
      return;
    }

    const cleanTitle = jobPosition.trim();
    if (!cleanTitle || cleanTitle.length < 2) {
      toast.error('Interview title must be at least 2 characters.');
      return;
    }

    const finalDesc =
      jobDescription.trim().length >= 10
        ? jobDescription.trim()
        : `${difficultyLevel} ${type} interview for ${cleanTitle} covering ${skillsTopics.join(', ')}`;

    creatingInterview.current = true;
    setIsSubmitting(true);
    try {
      let authToken = '';
      if (isSupabaseConfigured() && supabase) {
        try {
          const { data } = await supabase.auth.getSession();
          if (data?.session?.access_token) {
            authToken = data.session.access_token;
          }
        } catch {}
      }

      const idempotencyKey = `create_iv_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const res = await fetch('/api/interview/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          userId: user.id || null,
          userEmail: user.email,
          jobPosition: cleanTitle,
          jobDescription: `${difficultyLevel} interview. ${finalDesc}`,
          experienceLevel,
          duration,
          type,
          questionList: questions.map(question => ({ ...question, difficulty: difficultyLevel })),
          resumeFilename: resumeFilename || null,
          resumeUrl: resumeStoragePath || null,
          resumeAnalysis: resumeAnalysis || null,
          resumeMatch: jobResumeMatch || null,
          idempotencyKey,
        }),
      });

      const data = await res.json();
      if (res.status === 401) {
        toast.error(data.error || 'Your session has expired. Please log in again.');
        router.push('/login');
        return;
      }

      if (res.status === 402) {
        toast.error(data.error || 'Insufficient credits. 1 credit required to create an interview.');
        router.push('/recruiter/billing');
        return;
      }

      if (res.ok && data.success) {
        if (typeof data.remainingCredits === 'number') {
          updateUserCredits(data.remainingCredits);
        }
        const interviewLink = new URL(data.interviewLink, window.location.origin);
        setCreatedInterviewData({
          interviewId: data.interview.interview_id,
          link: interviewLink.toString(),
        });
        toast.success('Interview created and 1 credit deducted!');
      } else {
        toast.error(data.error || 'Failed to create interview');
      }
    } catch (err: any) {
      toast.error(err.message || 'Error creating interview');
    } finally {
      creatingInterview.current = false;
      setIsSubmitting(false);
    }
  };

  const handleCopyLink = async () => {
    if (!createdInterviewData?.link) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(createdInterviewData.link);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
      toast.success('Interview link copied to clipboard!');
    } catch {
      toast.error('Failed to copy link.');
    }
  };

  if (isAuthLoading || !user || (user.role !== 'recruiter' && user.role !== 'admin')) {
    return <DashboardLoading label="Loading Interview Studio…" />;
  }

  const fileSizeMb = resumeFile ? (resumeFile.size / (1024 * 1024)).toFixed(1) : null;

  return (
    <DashboardShell
      title={isResumeMode ? "Resume Interview" : "Interview Studio"}
      subtitle={isResumeMode ? "Upload a resume to create a personalized interview." : "Configure and create an interview."}
    >
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(15rem,1fr)]">
      <div className="glass-panel rounded-2xl p-6 sm:p-8 space-y-5">
        <h2 className="text-sm font-bold">Create Interview</h2>
        <JobRoleSelect value={jobPosition} onChange={(role) => {
          setJobPosition(role);
          syncDescriptionFromTopics(skillsTopics, role);
        }} />

        {/* 3-Column Selector Row: Interview Type | Interview Level | Duration */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="experience-level-select" className="mb-1.5 block text-xs font-semibold">Experience Level</label>
            <select id="experience-level-select" value={experienceLevel}
              onChange={event => setExperienceLevel(event.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm">
              {['Entry level', 'Mid-level', 'Senior', 'Lead'].map(level => <option key={level}>{level}</option>)}
            </select>
          </div>

          <div>
            <label
              htmlFor="difficulty-level-select"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              Interview Level
            </label>
            <select
              id="difficulty-level-select"
              value={difficultyLevel}
              onChange={(e) => handleDifficultyChange(e.target.value as 'Easy' | 'Medium' | 'Hard')}
              className="w-full rounded-xl border border-violet-500/30 bg-[#0b091c]/90 px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/25"
            >
              <option value="Easy">Easy</option>
              <option value="Medium">Medium</option>
              <option value="Hard">Hard</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="duration-select"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              Interview Time
            </label>
            <select
              id="duration-select"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="w-full rounded-xl border border-violet-500/30 bg-[#0b091c]/90 px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/25"
            >
              {INTERVIEW_DURATION_MINUTES.map(minutes => (
                <option key={minutes} value={`${minutes} mins`}>{minutes} Minutes</option>
              ))}
            </select>
          </div>
        </div>

        {/* Skills / Topics */}
        <div>
          <span className="block text-xs font-semibold text-slate-300 mb-2">
            Skills / Topics
          </span>
          <div className="rounded-xl border border-violet-500/25 bg-[#0b091c]/80 p-3 flex flex-wrap items-center gap-2">
            {skillsTopics.map((topic) => (
              <span
                key={topic}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600/80 to-indigo-600/80 border border-violet-400/40 px-2.5 py-1 text-xs font-semibold text-white"
              >
                <span>{topic}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveTopic(topic)}
                  aria-label={`Remove ${topic}`}
                  className="text-violet-200 hover:text-white cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}

            {showTopicInput ? (
              <div className="inline-flex items-center gap-1.5">
                <input
                  type="text"
                  value={newTopicInput}
                  onChange={(e) => setNewTopicInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTopic();
                    }
                  }}
                  placeholder="Topic name..."
                  autoFocus
                  className="h-7 w-36 rounded-lg border border-violet-400/40 bg-[#141033] px-2.5 text-xs text-white placeholder:text-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddTopic}
                  className="h-7 px-2.5 rounded-lg bg-violet-600 text-xs font-semibold text-white cursor-pointer"
                >
                  Add
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowTopicInput(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-400/30 bg-white/5 px-2.5 py-1 text-xs font-semibold text-violet-200 hover:bg-violet-500/20 transition-colors cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>Add Topic</span>
              </button>
            )}
          </div>
        </div>

        {/* Resume (Optional) */}
        {isResumeMode && <div onDragOver={event => event.preventDefault()} onDrop={event => {
          event.preventDefault();
          void handleResumeSelect(event.dataTransfer.files[0]);
        }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-300">
              Upload Your Resume
            </span>
            {resumeFilename && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                <Check className="h-3 w-3" /> Resume Personalized
              </span>
            )}
          </div>

          <input
            type="file"
            ref={fileInputRef}
            onChange={event => void handleResumeSelect(event.target.files?.[0])}
            accept=".pdf,.docx,.doc,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"
            className="hidden"
          />

          {!resumeFile && !resumeFilename ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`w-full rounded-xl border-2 border-dashed p-4 text-left flex items-center justify-between gap-4 transition-all cursor-pointer ${
                isResumeMode
                  ? 'border-cyan-400/60 bg-cyan-500/10'
                  : 'border-violet-500/30 bg-[#0b091c]/70 hover:border-violet-400/60 hover:bg-violet-500/10'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 border border-violet-400/30 text-violet-300">
                  <FileUp className="h-5 w-5" />
                </div>
                <div>
                  <span className="block text-xs sm:text-sm font-semibold text-white">
                    Upload Candidate Resume (.pdf or .docx)
                  </span>
                  <span className="block text-[11px] text-slate-400">
                    Drag and drop a PDF or DOCX, or choose a file
                  </span>
                </div>
              </div>
              <span className="rounded-lg border border-violet-400/30 bg-white/5 px-3 py-1.5 text-xs font-semibold text-violet-200 shrink-0">
                Browse
              </span>
            </button>
          ) : isUploadingResume ? (
            <div className="rounded-xl border border-violet-400/35 bg-violet-500/10 p-4 flex items-center gap-3">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-violet-400 border-t-transparent" />
              <span className="text-xs font-medium text-violet-200">
                Analyzing resume & extracting skills...
              </span>
            </div>
          ) : (
            <div className="rounded-xl border border-violet-500/35 bg-[#0b091c]/90 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-300">
                    <FileCheck className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs sm:text-sm font-semibold text-white">
                      {resumeFilename}{' '}
                      {fileSizeMb && (
                        <span className="text-slate-400 font-normal">({fileSizeMb} MB)</span>
                      )}
                    </p>
                    {resumeAnalysis?.personal?.name && (
                      <p className="text-[11px] text-slate-400">
                        Candidate: {resumeAnalysis.personal.name}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Replace resume"
                    className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveResume}
                    title="Remove resume"
                    className="p-1.5 rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {jobResumeMatch?.matchedSkills && jobResumeMatch.matchedSkills.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/10">
                  {jobResumeMatch.matchedSkills.slice(0, 8).map((skill, idx) => (
                    <span
                      key={idx}
                      className="rounded-md bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[11px] text-emerald-200"
                    >
                      ✓ {skill}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {resumeError && (
            <div className="mt-2 p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 flex items-center gap-2 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{resumeError}</span>
            </div>
          )}
        </div>}

        {/* Primary Action Row */}
        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={handleGenerateQuestions}
            disabled={isGenerating || isUploadingResume || !jobPosition.trim() || (isResumeMode && !resumeAnalysis)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl btn-violet-glow px-7 py-3 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
          >
            {isGenerating ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                <span>Generating Interview...</span>
              </>
            ) : (
              <>
                <span>{isResumeMode ? 'Generate Interview' : 'Prepare Interview'}</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </div>
      </div>

        <aside className="glass-panel rounded-2xl p-5">
          <h2 className="mb-3 text-sm font-bold">Interview Stages</h2>
          <ol className="list-inside list-decimal space-y-2 text-xs">
            <li><strong>Coding Round</strong> · Role-based assessment with a qualifying score of at least 70%</li>
            <li><strong>AI Voice Interview</strong> · Opens after the candidate passes</li>
          </ol>
          {isResumeMode && (
            <section className="mt-5 rounded-xl bg-emerald-50 p-4 text-xs">
              <h3 className="font-bold text-emerald-900">How It Works</h3>
              <ol className="mt-2 list-inside list-decimal space-y-2 text-slate-700">
                <li>Upload a PDF or DOCX resume.</li>
                <li>Review the extracted skills and projects.</li>
                <li>Generate and confirm the interview.</li>
              </ol>
            </section>
          )}
        </aside>
      </div>

      {/* Step 2: Review & Confirm Generated Questions */}
      {isGenerated && (
        <div className="glass-panel rounded-2xl p-6 sm:p-8 space-y-5">
          {nlpAnalysis && (
            <div className="rounded-xl border border-violet-500/25 bg-white/[0.03] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
                  <Cpu className="h-3.5 w-3.5" />
                  NLP Skill Extraction ({nlpAnalysis.totalTokensAnalyzed} tokens)
                </span>
              </div>
              {nlpAnalysis.extractedSkills?.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {nlpAnalysis.extractedSkills.map((sk: string, idx: number) => (
                    <span
                      key={idx}
                      className="rounded-md bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[11px] font-medium text-emerald-200 capitalize"
                    >
                      ✓ {sk}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">
                Generated Questions ({questions.length})
              </h2>
              <p className="text-xs text-slate-400">
                Edit, remove, or add questions before confirming your session.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddQuestion}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/30 bg-white/5 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/20 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Question</span>
            </button>
          </div>

          <div className="space-y-3">
            {questions.map((q, idx) => (
              <div
                key={q.id || idx}
                className="rounded-xl border border-violet-500/20 bg-[#0b091c]/80 p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-violet-300">
                      Question {idx + 1} • {q.category || type}
                    </span>
                    {resumeAnalysis && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-purple-500/20 border border-purple-400/35 px-2 py-0.5 text-[10px] font-semibold text-purple-200">
                        <Sparkles className="h-2.5 w-2.5" /> Personalized
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveQuestion(idx)}
                    aria-label="Remove question"
                    className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <textarea
                  rows={2}
                  value={q.question}
                  onChange={(e) => handleUpdateQuestion(idx, e.target.value)}
                  className="w-full rounded-lg border border-violet-500/25 bg-[#120f2b] p-2.5 text-xs text-white focus:border-violet-400 focus:outline-none"
                />
              </div>
            ))}
          </div>

          <div className="pt-4 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <span className="text-xs text-slate-300">
              Confirming uses <strong className="text-violet-300">1 credit</strong> and creates your interview session link.
            </span>

            <button
              type="button"
              onClick={handleConfirmAndCreate}
              disabled={isSubmitting || questions.length === 0}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 px-6 py-3 text-sm font-semibold text-white shadow-lg hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  <span>Creating Interview...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Confirm & Launch Interview</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Created Link Modal */}
      {createdInterviewData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="glass-panel w-full max-w-lg rounded-2xl p-6 sm:p-8 space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
              <CheckCircle2 className="h-8 w-8" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-xl font-bold text-white">Interview Ready</h3>
              <p className="text-xs text-slate-300">
                1 credit deducted. Start the mock interview now or share the link below.
              </p>
            </div>

            <div className="p-3 rounded-xl bg-[#0b091c] border border-violet-500/30 flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-slate-200 truncate select-all">
                {createdInterviewData.link}
              </span>
              <button
                type="button"
                onClick={handleCopyLink}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg btn-violet-glow text-white text-xs font-semibold shrink-0 cursor-pointer"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Link
                href={createdInterviewData.link}
                className="flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl btn-violet-glow text-xs font-semibold text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Start Interview</span>
              </Link>

              <button
                type="button"
                onClick={() => router.push('/recruiter')}
                className="py-2.5 px-4 rounded-xl border border-violet-400/30 bg-white/5 text-white text-xs font-semibold hover:bg-white/10 cursor-pointer"
              >
                Return to Overview
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
