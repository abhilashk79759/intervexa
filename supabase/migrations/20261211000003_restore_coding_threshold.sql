BEGIN;

ALTER TABLE public.candidate_coding_attempts
  DROP CONSTRAINT IF EXISTS candidate_coding_attempts_strict_threshold;

UPDATE public.candidate_coding_attempts
SET status = 'passed', revision = revision + 1, updated_at = now()
WHERE status = 'failed' AND score >= 70;

ALTER TABLE public.candidate_coding_attempts
  ADD CONSTRAINT candidate_coding_attempts_round_threshold CHECK (
    (status = 'passed' AND score IS NOT NULL AND score >= 70)
    OR (status = 'failed' AND score IS NOT NULL AND score < 70)
    OR (status IN ('pending', 'evaluating') AND score IS NULL)
  );

COMMIT;
