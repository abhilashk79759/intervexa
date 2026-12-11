CREATE TABLE IF NOT EXISTS public.candidate_coding_attempts (
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  candidate_name TEXT NOT NULL CHECK (char_length(candidate_name) BETWEEN 1 AND 150),
  questions JSONB NOT NULL,
  solutions JSONB NOT NULL DEFAULT '{}'::jsonb,
  results JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','evaluating','passed','failed')),
  score NUMERIC(5,2) CHECK (score BETWEEN 0 AND 100),
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (interview_id, candidate_id),
  CHECK ((status = 'passed' AND score IS NOT NULL AND score >= 70)
      OR (status = 'failed' AND score IS NOT NULL AND score < 70)
      OR (status IN ('pending','evaluating') AND score IS NULL))
);

ALTER TABLE public.candidate_coding_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.candidate_coding_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.candidate_coding_attempts TO service_role;
