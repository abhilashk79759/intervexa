import axios from 'axios';
import {
  CodingEvaluation,
  CodingSubmission,
  CombinedFinalReport,
  DEFAULT_FINAL_EVALUATION_WEIGHTS,
  FinalEvaluationWeights,
} from '../types/coding';
import { EvaluationScores } from '../types/database';
import { evaluateCandidateWithML } from './mlService';

export interface RandomForestPrediction {
  predicted_score: number;
  confidence_interval: [number, number];
  model_version: string;
  source: 'ml_microservice' | 'local_nlp_fallback';
}

/**
 * Calls the Python Random Forest FastAPI microservice (ml-service /predict) when configured/reachable,
 * and gracefully falls back to the local TF-IDF cosine similarity & linguistic ML engine.
 */
export async function computeRandomForestEvaluation(params: {
  transcript: string;
  expectedKeyPoints: string[];
  jobDescription?: string;
}): Promise<{
  mlScore: ReturnType<typeof evaluateCandidateWithML>;
  prediction: RandomForestPrediction;
}> {
  const mlScore = evaluateCandidateWithML({
    expectedKeyPoints: params.expectedKeyPoints,
    candidateTranscript: params.transcript,
    jobDescription: params.jobDescription,
  });

  const mlServiceUrl =
    process.env.ML_SERVICE_URL ||
    (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:8000');

  if (mlServiceUrl) {
    try {
      const checkpointCoverage =
        params.expectedKeyPoints.length > 0
          ? mlScore.matchedKeyPoints.length / params.expectedKeyPoints.length
          : 0.5;
      const speechPaceNumeric =
        mlScore.linguisticMetrics.speechPaceEstimate === 'Optimal'
          ? 8.5
          : mlScore.linguisticMetrics.speechPaceEstimate === 'Deliberate'
          ? 6.5
          : 4.5;

      const res = await axios.post(
        `${mlServiceUrl.replace(/\/+$/, '')}/predict`,
        {
          cosine_similarity: Math.max(0, Math.min(1, mlScore.similarityScore / 100)),
          checkpoint_coverage: Math.max(0, Math.min(1, checkpointCoverage)),
          filler_word_ratio: Math.max(0, Math.min(50, mlScore.linguisticMetrics.fillerWordRatio)),
          vocabulary_richness: Math.max(0, Math.min(100, mlScore.linguisticMetrics.vocabularyRichness)),
          speech_pace: speechPaceNumeric,
        },
        { timeout: 2500 }
      );

      if (res.data && typeof res.data.predicted_score === 'number') {
        return {
          mlScore,
          prediction: {
            predicted_score: Number(res.data.predicted_score),
            confidence_interval: Array.isArray(res.data.confidence_interval) && res.data.confidence_interval.length === 2
              ? [Number(res.data.confidence_interval[0]), Number(res.data.confidence_interval[1])]
              : [Math.max(1, res.data.predicted_score - 0.8), Math.min(10, res.data.predicted_score + 0.8)],
            model_version: String(res.data.model_version || 'random_forest_v1'),
            source: 'ml_microservice',
          },
        };
      }
    } catch {
      // Microservice unreachable; fall back transparently to local NLP model
    }
  }

  return {
    mlScore,
    prediction: {
      predicted_score: mlScore.similarityScoreOutOfTen,
      confidence_interval: [
        Math.max(1, Number((mlScore.similarityScoreOutOfTen - 0.75).toFixed(2))),
        Math.min(10, Number((mlScore.similarityScoreOutOfTen + 0.75).toFixed(2))),
      ],
      model_version: 'nlp_cosine_fallback',
      source: 'local_nlp_fallback',
    },
  };
}

function normalizeWeights(weights?: Partial<FinalEvaluationWeights>): FinalEvaluationWeights {
  const raw = {
    voiceWeight: Number(weights?.voiceWeight ?? DEFAULT_FINAL_EVALUATION_WEIGHTS.voiceWeight),
    technicalWeight: Number(weights?.technicalWeight ?? DEFAULT_FINAL_EVALUATION_WEIGHTS.technicalWeight),
    codingWeight: Number(weights?.codingWeight ?? DEFAULT_FINAL_EVALUATION_WEIGHTS.codingWeight),
    mlRandomForestWeight: Number(weights?.mlRandomForestWeight ?? DEFAULT_FINAL_EVALUATION_WEIGHTS.mlRandomForestWeight),
  };
  const total = raw.voiceWeight + raw.technicalWeight + raw.codingWeight + raw.mlRandomForestWeight;
  if (total <= 0) return DEFAULT_FINAL_EVALUATION_WEIGHTS;
  return {
    voiceWeight: Math.round((raw.voiceWeight / total) * 100),
    technicalWeight: Math.round((raw.technicalWeight / total) * 100),
    codingWeight: Math.round((raw.codingWeight / total) * 100),
    mlRandomForestWeight: Math.max(
      0,
      100 -
        Math.round((raw.voiceWeight / total) * 100) -
        Math.round((raw.technicalWeight / total) * 100) -
        Math.round((raw.codingWeight / total) * 100)
    ),
  };
}

export function buildCombinedFinalReport(params: {
  voiceScores: EvaluationScores;
  submissions: CodingSubmission[];
  evaluations: CodingEvaluation[];
  randomForestPrediction?: RandomForestPrediction;
  weights?: Partial<FinalEvaluationWeights>;
  codingEnabled: boolean;
}): CombinedFinalReport {
  const {
    voiceScores,
    submissions,
    evaluations,
    randomForestPrediction,
    codingEnabled,
  } = params;

  // Latest submission per question so re-runs don't double-count
  const latestSubByQuestion = new Map<string, CodingSubmission>();
  for (const sub of submissions) {
    const prev = latestSubByQuestion.get(sub.question_id);
    if (!prev || new Date(sub.submitted_at).getTime() >= new Date(prev.submitted_at).getTime()) {
      latestSubByQuestion.set(sub.question_id, sub);
    }
  }
  const latestSubs = Array.from(latestSubByQuestion.values());

  const totalTests = latestSubs.reduce((acc, s) => acc + (s.total_test_cases || 0), 0);
  const passedTests = latestSubs.reduce((acc, s) => acc + (s.passed_test_cases || 0), 0);
  const codingAccuracyPercent = totalTests > 0 ? Math.round((passedTests / totalTests) * 100) : 0;

  const avgTimeMs =
    latestSubs.length > 0
      ? Math.round(latestSubs.reduce((acc, s) => acc + (s.execution_time || 0), 0) / latestSubs.length)
      : 0;
  const avgMemoryKb =
    latestSubs.length > 0
      ? Math.round(latestSubs.reduce((acc, s) => acc + (s.memory_used || 0), 0) / latestSubs.length)
      : 0;

  // Map latest evaluation per submission
  const latestEvalMap = new Map<string, CodingEvaluation>();
  for (const ev of evaluations) {
    latestEvalMap.set(ev.submission_id, ev);
  }
  const activeEvals = latestSubs
    .map((s) => latestEvalMap.get(s.id))
    .filter(Boolean) as CodingEvaluation[];

  const avgCodingEval100 =
    activeEvals.length > 0
      ? Math.round(activeEvals.reduce((acc, e) => acc + e.score, 0) / activeEvals.length)
      : codingAccuracyPercent;
  const codingScoreOutOfTen = Number((avgCodingEval100 / 10).toFixed(1));

  // If coding was not enabled for this interview, redistribute coding weight proportionally
  const effectiveRawWeights: Partial<FinalEvaluationWeights> = codingEnabled
    ? params.weights || DEFAULT_FINAL_EVALUATION_WEIGHTS
    : {
        voiceWeight: params.weights?.voiceWeight ?? 35,
        technicalWeight: params.weights?.technicalWeight ?? 45,
        codingWeight: 0,
        mlRandomForestWeight: params.weights?.mlRandomForestWeight ?? 20,
      };

  const weightsUsed = normalizeWeights(effectiveRawWeights);

  const finiteScore = (value: unknown) => {
    const score = Number(value);
    return Number.isFinite(score) ? Math.max(0, Math.min(10, score)) : 0;
  };
  const voiceComm10 = finiteScore(voiceScores.communication);
  const tech10 = finiteScore(voiceScores.technical);
  const rf10 =
    randomForestPrediction?.predicted_score ??
    (Number.isFinite(Number(voiceScores.ml_similarity_score))
      ? Number((Number(voiceScores.ml_similarity_score) / 10).toFixed(1))
      : finiteScore(voiceScores.overall));

  const weighted10 =
    (voiceComm10 * weightsUsed.voiceWeight +
      tech10 * weightsUsed.technicalWeight +
      (codingEnabled ? codingScoreOutOfTen * weightsUsed.codingWeight : 0) +
      rf10 * weightsUsed.mlRandomForestWeight) /
    100;

  const overallWeightedScore = Math.max(0, Math.min(10, Number(weighted10.toFixed(1))));
  const overallWeightedPercent = Math.round(overallWeightedScore * 10);

  const strengths = Array.from(new Set(activeEvals.flatMap((e) => e.strengths || []))).slice(0, 5);
  const weaknesses = Array.from(new Set(activeEvals.flatMap((e) => e.weaknesses || []))).slice(0, 5);

  const algorithmSummary =
    activeEvals.length > 0
      ? activeEvals
          .map((e) => `${e.algorithm_identified} (${e.time_complexity} time, ${e.space_complexity} space)`)
          .join('; ')
      : codingEnabled
      ? 'No coding solution was submitted.'
      : 'Coding round not enabled for this interview.';

  const codeQualitySummary =
    activeEvals.length > 0
      ? activeEvals.map((e) => e.code_quality_feedback).filter(Boolean).join(' ')
      : 'Not applicable.';

  const evidenceSummary: string[] = [
    `[Measured] Voice & Technical Rubric: Technical ${tech10}/10, Communication ${voiceComm10}/10, Problem-Solving ${finiteScore(voiceScores.problem_solving)}/10.`,
    `[Measured] ML NLP Cosine Similarity: ${voiceScores.ml_similarity_score || 0}%${
      randomForestPrediction
        ? `; Random Forest Score: ${randomForestPrediction.predicted_score}/10 (${randomForestPrediction.source})`
        : ''
    }.`,
  ];

  if (codingEnabled) {
    evidenceSummary.push(
      `[Measured] Sandbox Code Execution: ${passedTests}/${totalTests} test cases passed (${codingAccuracyPercent}%), avg ${avgTimeMs} ms, peak ${avgMemoryKb} KB.`
    );
    if (activeEvals.length > 0) {
      evidenceSummary.push(`[AI Assessment] Algorithms & Complexity: ${algorithmSummary}.`);
    }
  }

  let hiringRecommendation = 'Borderline — Recruiter review recommended.';
  if (overallWeightedScore >= 7.5 && (!codingEnabled || codingAccuracyPercent >= 70)) {
    hiringRecommendation = 'Strong Hire / Advance — Consistently strong across voice, technical, and measured coding benchmarks.';
  } else if (overallWeightedScore >= 6.0) {
    hiringRecommendation = 'Consider / Re-Evaluate — Demonstrates solid fundamentals with targeted areas to probe.';
  } else {
    hiringRecommendation = 'Do Not Advance — Did not meet minimum threshold across measured evaluation dimensions.';
  }

  return {
    measuredMetrics: {
      codingPassedTestCases: passedTests,
      codingTotalTestCases: totalTests,
      codingAccuracyPercent,
      codingScoreOutOfTen,
      averageExecutionTimeMs: avgTimeMs,
      averageMemoryKb: avgMemoryKb,
      mlCosineSimilarityPercent: voiceScores.ml_similarity_score || 0,
      randomForestPredictedScore: randomForestPrediction?.predicted_score,
      randomForestConfidenceInterval: randomForestPrediction?.confidence_interval,
    },
    aiAssessments: {
      communicationSkillsScore: voiceComm10,
      technicalKnowledgeScore: tech10,
      problemSolvingScore: finiteScore(voiceScores.problem_solving),
      algorithmKnowledgeSummary: algorithmSummary,
      codeQualitySummary,
      strengths,
      weaknesses,
      hiringRecommendation,
      evidenceSummary,
    },
    weightsUsed,
    overallWeightedScore,
    overallWeightedPercent,
  };
}
