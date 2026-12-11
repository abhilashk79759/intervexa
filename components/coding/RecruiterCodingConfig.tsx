'use client';

import React, { useState } from 'react';
import {
  Code2,
  Sparkles,
  Plus,
  Trash2,
  Clock,
  Sliders,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import { toast } from 'sonner';
import { getClientAuthHeaders } from '@/services/authClient';
import {
  CODING_LANGUAGE_LABELS,
  CODING_TOPICS,
  CodingDifficulty,
  CodingLanguage,
  CodingQuestion,
  CodingRoundConfig,
  CodingTestCase,
  DEFAULT_CODING_EVALUATION_CRITERIA,
  DEFAULT_FINAL_EVALUATION_WEIGHTS,
} from '@/types/coding';

interface RecruiterCodingConfigProps {
  config: CodingRoundConfig;
  onChange: (next: CodingRoundConfig) => void;
  jobPosition: string;
  jobDescription: string;
}

export default function RecruiterCodingConfig({
  config,
  onChange,
  jobPosition,
  jobDescription,
}: RecruiterCodingConfigProps) {
  const [isGeneratingCoding, setIsGeneratingCoding] = useState(false);

  const toggleLanguage = (lang: CodingLanguage) => {
    const exists = config.languages.includes(lang);
    const next = exists
      ? config.languages.filter((l) => l !== lang)
      : [...config.languages, lang];
    if (next.length === 0) {
      toast.error('At least one programming language must be selected.');
      return;
    }
    onChange({ ...config, languages: next });
  };

  const toggleTopic = (topic: string) => {
    const exists = config.topics.includes(topic);
    const next = exists
      ? config.topics.filter((t) => t !== topic)
      : [...config.topics, topic];
    if (next.length === 0) {
      toast.error('Select at least one coding topic.');
      return;
    }
    onChange({ ...config, topics: next });
  };

  const handleAddCustomTestCase = () => {
    const existing = config.customTestCases || [];
    const nextCase: CodingTestCase = {
      id: `custom-${Date.now()}`,
      input: '',
      expected_output: '',
      is_hidden: true,
    };
    onChange({ ...config, customTestCases: [...existing, nextCase] });
  };

  const handleUpdateCustomTestCase = (idx: number, patch: Partial<CodingTestCase>) => {
    const next = [...(config.customTestCases || [])];
    next[idx] = { ...next[idx], ...patch };
    onChange({ ...config, customTestCases: next });
  };

  const handleRemoveCustomTestCase = (idx: number) => {
    const next = (config.customTestCases || []).filter((_, i) => i !== idx);
    onChange({ ...config, customTestCases: next });
  };

  const handleGeneratePreview = async () => {
    if (!jobPosition.trim() || jobDescription.trim().length < 15) {
      toast.error('Please enter Job Position and Job Description above first.');
      return;
    }
    setIsGeneratingCoding(true);
    try {
      const authHeaders = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/coding/generate', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          jobPosition: jobPosition.trim(),
          jobDescription: jobDescription.trim(),
          difficulty: config.difficulty,
          topics: config.topics,
          languages: config.languages,
          questionCount: config.questionCount,
          customTestCases: config.customTestCases || [],
        }),
      });
      const data = await res.json();
      if (res.ok && data.questions) {
        onChange({ ...config, questions: data.questions });
        toast.success(
          `Generated ${data.questions.length} coding problem(s) (${data.provider}).`
        );
      } else {
        toast.error(data.error || 'Failed to generate coding problems.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Error generating coding questions.');
    } finally {
      setIsGeneratingCoding(false);
    }
  };

  const weights = config.finalWeights || DEFAULT_FINAL_EVALUATION_WEIGHTS;
  const criteria = config.evaluationCriteria || DEFAULT_CODING_EVALUATION_CRITERIA;

  return (
    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-5">
      {/* Enable/Disable Header */}
      <div className="flex items-center justify-between p-4 rounded-2xl border border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/40 dark:bg-indigo-950/20">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-xl bg-indigo-600 text-white shrink-0">
            <Code2 className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              AI-Powered Coding Interview Round
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enable a live HackerRank/LeetCode coding challenge integrated with the AI voice follow-up pipeline.
            </p>
          </div>
        </div>

        <label className="relative inline-flex items-center cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => onChange({ ...config, enabled: e.target.checked })}
            className="sr-only peer"
          />
          <div className="w-11 h-6 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600" />
          <span className="ml-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            {config.enabled ? 'Enabled' : 'Disabled'}
          </span>
        </label>
      </div>

      {config.enabled && (
        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-5 animate-in fade-in duration-200">
          {/* Row 1: Difficulty, Question Count, Duration */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
                Difficulty Level
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['Easy', 'Medium', 'Hard'] as CodingDifficulty[]).map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => onChange({ ...config, difficulty: diff })}
                    className={`py-2 rounded-lg text-xs font-bold border transition-all ${
                      config.difficulty === diff
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {diff}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
                Number of Questions
              </label>
              <select
                value={config.questionCount}
                onChange={(e) =>
                  onChange({ ...config, questionCount: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 px-3 text-xs font-semibold text-slate-900 dark:text-white"
              >
                <option value={1}>1 Coding Problem</option>
                <option value={2}>2 Coding Problems</option>
                <option value={3}>3 Coding Problems</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5 flex items-center gap-1">
                <Clock className="h-3 w-3" /> Coding Duration
              </label>
              <select
                value={config.durationMinutes}
                onChange={(e) =>
                  onChange({ ...config, durationMinutes: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 px-3 text-xs font-semibold text-slate-900 dark:text-white"
              >
                <option value={15}>15 Minutes</option>
                <option value={30}>30 Minutes</option>
                <option value={45}>45 Minutes</option>
                <option value={60}>60 Minutes</option>
                <option value={90}>90 Minutes</option>
              </select>
            </div>
          </div>

          {/* Row 1b: Automatic DSA Trigger Timing */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
                DSA Round Trigger Point
              </label>
              <select
                value={config.triggerMode || 'after_technical'}
                onChange={(e) =>
                  onChange({ ...config, triggerMode: e.target.value as any })
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 px-3 text-xs font-semibold text-slate-900 dark:text-white"
              >
                <option value="after_technical">After All Technical Voice Questions</option>
                <option value="after_n_questions">After Configured Number of Technical Questions</option>
                <option value="after_general">Immediately After General Introduction</option>
              </select>
            </div>

            {config.triggerMode === 'after_n_questions' && (
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
                  Trigger After N Technical Questions
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={config.triggerAfterQuestions || 2}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      triggerAfterQuestions: Math.max(1, Number(e.target.value) || 2),
                    })
                  }
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 px-3 text-xs font-semibold text-slate-900 dark:text-white"
                />
              </div>
            )}
          </div>

          {/* Row 2: Programming Languages */}
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
              Allowed Programming Languages
            </label>
            <div className="flex flex-wrap gap-2">
              {(['python', 'java', 'cpp'] as CodingLanguage[]).map((lang) => {
                const selected = config.languages.includes(lang);
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => toggleLanguage(lang)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                      selected
                        ? 'bg-indigo-50 border-indigo-500 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {selected && <CheckCircle2 className="h-3.5 w-3.5" />}
                    <span>{CODING_LANGUAGE_LABELS[lang]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 3: Topics */}
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
              DSA & Algorithm Topics
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CODING_TOPICS.map((topic) => {
                const selected = config.topics.includes(topic);
                return (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => toggleTopic(topic)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                      selected
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 4: Evaluation Criteria & Weights */}
          <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5 text-indigo-600" />
                Evaluation Criteria & Final Report Weights
              </span>
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={criteria.showFeedbackToCandidate}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      evaluationCriteria: {
                        ...criteria,
                        showFeedbackToCandidate: e.target.checked,
                      },
                    })
                  }
                  className="rounded border-slate-300 text-indigo-600"
                />
                Show AI code feedback to candidate immediately
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
              <div>
                <span className="text-slate-500 block">Correctness (%)</span>
                <input
                  type="number"
                  min={10}
                  max={90}
                  value={criteria.correctnessWeight}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      evaluationCriteria: { ...criteria, correctnessWeight: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 font-mono"
                />
              </div>
              <div>
                <span className="text-slate-500 block">Voice Weight (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weights.voiceWeight}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      finalWeights: { ...weights, voiceWeight: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 font-mono"
                />
              </div>
              <div>
                <span className="text-slate-500 block">Coding Weight (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weights.codingWeight}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      finalWeights: { ...weights, codingWeight: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 font-mono"
                />
              </div>
              <div>
                <span className="text-slate-500 block">ML RF Weight (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weights.mlRandomForestWeight}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      finalWeights: { ...weights, mlRandomForestWeight: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Row 5: Custom Hidden Test Cases */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1">
                <Lock className="h-3 w-3" /> Additional Recruiter Test Cases (Optional)
              </span>
              <button
                type="button"
                onClick={handleAddCustomTestCase}
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> Add Test Case
              </button>
            </div>
            {(config.customTestCases || []).map((tc, idx) => (
              <div
                key={tc.id || idx}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 items-center"
              >
                <input
                  type="text"
                  placeholder="Stdin input..."
                  value={tc.input}
                  onChange={(e) => handleUpdateCustomTestCase(idx, { input: e.target.value })}
                  className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono"
                />
                <input
                  type="text"
                  placeholder="Expected stdout..."
                  value={tc.expected_output}
                  onChange={(e) =>
                    handleUpdateCustomTestCase(idx, { expected_output: e.target.value })
                  }
                  className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono"
                />
                <div className="sm:col-span-2 flex items-center justify-end gap-2">
                  <label className="text-[10px] text-slate-500 flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={tc.is_hidden !== false}
                      onChange={(e) =>
                        handleUpdateCustomTestCase(idx, { is_hidden: e.target.checked })
                      }
                    />
                    Hidden
                  </label>
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomTestCase(idx)}
                    className="p-1 text-slate-400 hover:text-red-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Row 6: Generate & Preview AI Coding Questions */}
          <div className="space-y-3">
            <button
              type="button"
              onClick={handleGeneratePreview}
              disabled={isGeneratingCoding}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-indigo-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {isGeneratingCoding
                  ? 'Generating AI Coding Challenges...'
                  : config.questions?.length
                  ? 'Regenerate AI Coding Questions'
                  : 'Preview AI Coding Questions'}
              </span>
            </button>

            {config.questions && config.questions.length > 0 && (
              <div className="space-y-2.5">
                {config.questions.map((cq: CodingQuestion, qIdx: number) => (
                  <div
                    key={cq.id || qIdx}
                    className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        Coding Problem #{qIdx + 1}: {cq.title}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">
                          {cq.topic}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">
                          {cq.sample_cases?.length || 0} sample + {cq.hidden_test_cases?.length || 0} hidden tests
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {cq.description}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
