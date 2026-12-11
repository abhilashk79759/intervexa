'use client';

import DashboardLoading from '@/components/dashboard/DashboardLoading';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { 
  BrainCircuit, 
  Binary, 
  Activity, 
  Cpu, 
  ArrowLeft, 
  Play, 
  CheckCircle2, 
  FileText, 
  Sparkles,
  BookOpen
} from 'lucide-react';
import { 
  extractKeywordsTFIDF, 
  calculateCosineSimilarity, 
  vectorizeText, 
  tokenizeText, 
  evaluateCandidateWithML 
} from '@/services/mlService';
import { APP_FULL_NAME } from '@/config/appConfig';

export default function ModelOverviewPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  // Interactive ML Demo Sandbox states
  const [sampleExpected, setSampleExpected] = useState(
    'Server Components, data streaming, responsive UI optimization, and state management'
  );
  const [sampleAnswer, setSampleAnswer] = useState(
    'I build Next.js applications using Server Components to stream data efficiently. I also optimize responsive CSS and handle client-side state.'
  );
  const [mlOutput, setMlOutput] = useState<any | null>(null);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [user, isLoading, router]);

  if (isLoading || !user) {
    return <DashboardLoading label="Loading the model overview…" />;
  }

  const runLiveMLEvaluation = () => {
    const res = evaluateCandidateWithML({
      expectedKeyPoints: sampleExpected.split(',').map((s) => s.trim()),
      candidateTranscript: sampleAnswer,
    });
    setMlOutput(res);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      {/* Back Button */}
      <Link
        href="/"
        className="inline-flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 mb-6 transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Return to Home</span>
      </Link>

      {/* Header */}
      <div className="text-center max-w-3xl mx-auto mb-12">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-xs font-semibold text-indigo-700 dark:bg-indigo-950/70 dark:border-indigo-800 dark:text-indigo-300 mb-4">
          <BrainCircuit className="h-3.5 w-3.5 text-indigo-600" />
          <span>Machine Learning Domain Project Documentation</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">
          {APP_FULL_NAME}
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Comprehensive breakdown of the NLP algorithms, mathematical vector models, and semantic scoring pipelines powering our conversational interview evaluator.
        </p>
      </div>

      {/* Architecture Modules Grid */}
      <div className="space-y-10">
        {/* Module 1: Architecture Pipeline */}
        <section className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="h-10 w-10 rounded-xl bg-indigo-100 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400 flex items-center justify-center font-bold">
              1
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Multi-Stage Machine Learning Pipeline
              </h2>
              <p className="text-xs text-slate-500">From audio waveform to mathematical evaluation scorecard</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mt-6">
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
              <span className="text-[10px] uppercase font-bold text-indigo-600 block mb-1">Phase A</span>
              <h4 className="text-xs font-bold text-slate-900 dark:text-white mb-1">Acoustic & Speech-to-Text</h4>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                VAPI AI acoustic modeling & deepgram transcription captures candidate audio stream with real-time token synchronization.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
              <span className="text-[10px] uppercase font-bold text-indigo-600 block mb-1">Phase B</span>
              <h4 className="text-xs font-bold text-slate-900 dark:text-white mb-1">NLP Text Preprocessing</h4>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Tokenization, regex normalization, stopword filtering, and n-gram extraction on candidate responses.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
              <span className="text-[10px] uppercase font-bold text-indigo-600 block mb-1">Phase C</span>
              <h4 className="text-xs font-bold text-slate-900 dark:text-white mb-1">Vector Embedding & Cosine</h4>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Sparse & dense vector projections of expected criteria vs candidate transcript evaluated via Cosine Vector Similarity.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
              <span className="text-[10px] uppercase font-bold text-indigo-600 block mb-1">Phase D</span>
              <h4 className="text-xs font-bold text-slate-900 dark:text-white mb-1">Hybrid Qualitative Rubric</h4>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Embedding scores feed into OpenRouter LLM for structured qualitative synthesis across 5 competency dimensions.
              </p>
            </div>
          </div>
        </section>

        {/* Module 2: Mathematical Formulations */}
        <section className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400 flex items-center justify-center font-bold">
              2
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Mathematical Formulations & Scoring Models
              </h2>
              <p className="text-xs text-slate-500">Implemented mathematical functions executed in our ML engine</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Formula 1: Cosine Similarity */}
            <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  Cosine Vector Similarity Model
                </h4>
                <Binary className="h-4 w-4 text-indigo-600" />
              </div>
              <p className="text-xs text-slate-500 mb-3">
                Calculates the directional angular alignment between the expected response embedding vector u and candidate response vector v:
              </p>
              <div className="p-3 rounded-xl bg-slate-900 text-indigo-300 font-mono text-xs text-center overflow-x-auto">
                {'cos(θ) = (u · v) / (||u||₂ · ||v||₂) = ∑(uᵢ · vᵢ) / [√(∑uᵢ²) · √(∑vᵢ²)]'}
              </div>
              <p className="mt-3 text-[11px] text-slate-500">
                Ranges from 0.0 (orthogonal/no semantic overlap) to 1.0 (identical semantic vector alignment).
              </p>
            </div>

            {/* Formula 2: TF-IDF Feature Extraction */}
            <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  TF-IDF Keyword Weighting
                </h4>
                <Cpu className="h-4 w-4 text-blue-600" />
              </div>
              <p className="text-xs text-slate-500 mb-3">
                Mines salient domain keywords from the job description to prioritize critical technical checkpoints:
              </p>
              <div className="p-3 rounded-xl bg-slate-900 text-indigo-300 font-mono text-xs text-center overflow-x-auto">
                {'TF(t, d) = f(t, d) / ∑ f(t\', d),   IDF(t, D) = ln(1 + N / DF(t)) + 1'}
              </div>
              <p className="mt-3 text-[11px] text-slate-500">
                Balances high-frequency topical terminology while dampening generic lexical noise.
              </p>
            </div>
          </div>
        </section>

        {/* Module 3: Interactive Live ML Sandbox */}
        <section className="p-6 sm:p-8 rounded-3xl bg-indigo-50/50 dark:bg-slate-900 border border-indigo-200/80 dark:border-slate-800 shadow-md space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold">
                <Play className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Interactive Live ML Lab Sandbox
                </h2>
                <p className="text-xs text-slate-500">
                  Test the mathematical vector cosine calculator and linguistic fluency evaluator live in your browser
                </p>
              </div>
            </div>

            <button
              onClick={runLiveMLEvaluation}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md transition-all flex items-center gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Compute ML Scores</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1.5">
                Expected Answer Key Points (Target Vector)
              </label>
              <textarea
                rows={3}
                value={sampleExpected}
                onChange={(e) => setSampleExpected(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1.5">
                Candidate Spoken Response (Evaluation Vector)
              </label>
              <textarea
                rows={3}
                value={sampleAnswer}
                onChange={(e) => setSampleAnswer(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Results Output */}
          {mlOutput && (
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-800 border border-indigo-200 dark:border-slate-700 space-y-4 animate-in fade-in duration-200">
              <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                Mathematical Evaluation Output
              </h3>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] text-slate-400 font-bold block uppercase">ML Similarity</span>
                  <span className="text-xl font-extrabold text-indigo-600 dark:text-indigo-400">
                    {mlOutput.similarityScore}%
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] text-slate-400 font-bold block uppercase">Normalized (1-10)</span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-white">
                    {mlOutput.similarityScoreOutOfTen}/10
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] text-slate-400 font-bold block uppercase">Linguistic Confidence</span>
                  <span className="text-xl font-extrabold text-emerald-600">
                    {mlOutput.linguisticMetrics?.confidenceScore}/10
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] text-slate-400 font-bold block uppercase">Filler Word Ratio</span>
                  <span className="text-xl font-extrabold text-amber-600">
                    {mlOutput.linguisticMetrics?.fillerWordRatio}%
                  </span>
                </div>
              </div>

              {mlOutput.matchedKeyPoints.length > 0 && (
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-bold text-slate-500">Semantically Matched Checkpoints: </span>
                  {mlOutput.matchedKeyPoints.join(', ')}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
