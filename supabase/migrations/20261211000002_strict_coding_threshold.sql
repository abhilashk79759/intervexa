BEGIN;

ALTER TABLE public.candidate_coding_attempts
  DROP CONSTRAINT IF EXISTS candidate_coding_attempts_check;

UPDATE public.candidate_coding_attempts
SET status = 'failed', revision = revision + 1, updated_at = now()
WHERE status = 'passed' AND score <= 85;

ALTER TABLE public.candidate_coding_attempts
  ADD CONSTRAINT candidate_coding_attempts_strict_threshold CHECK (
    (status = 'passed' AND score IS NOT NULL AND score > 85)
    OR (status = 'failed' AND score IS NOT NULL AND score <= 85)
    OR (status IN ('pending', 'evaluating') AND score IS NULL)
  );

COMMIT;
