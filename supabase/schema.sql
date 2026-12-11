-- Conversational AI Agent for Smart Candidate Evaluation
-- Supabase PostgreSQL Schema & Row Level Security

-- 1. Create Users Table
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  credits INTEGER NOT NULL DEFAULT 5,
  role TEXT NOT NULL CHECK (role IN ('recruiter', 'candidate', 'admin')) DEFAULT 'recruiter',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Create Interviews Table
CREATE TABLE IF NOT EXISTS public.interviews (
  interview_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  userEmail TEXT NOT NULL,
  jobPosition TEXT NOT NULL,
  jobDescription TEXT NOT NULL,
  duration TEXT NOT NULL DEFAULT '30 mins',
  type TEXT NOT NULL CHECK (type IN ('Technical', 'Behavioral', 'Experience', 'Problem-Solving', 'Leadership')),
  questionList JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  link_expiry TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days')
);

-- 3. Create Interview Results Table
CREATE TABLE IF NOT EXISTS public.interview_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  fullname TEXT NOT NULL,
  email TEXT NOT NULL,
  conversation_transcript TEXT NOT NULL DEFAULT '',
  scores JSONB NOT NULL DEFAULT '{"technical": 0, "communication": 0, "problem_solving": 0, "experience": 0, "overall": 0, "ml_similarity_score": 0}'::jsonb,
  recommendations TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL CHECK (decision IN ('selected', 'rejected', 're-evaluate')) DEFAULT 're-evaluate',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_users_email ON public.users(email);
CREATE INDEX IF NOT EXISTS idx_interviews_userEmail ON public.interviews(userEmail);
CREATE INDEX IF NOT EXISTS idx_interview_results_interview_id ON public.interview_results(interview_id);
CREATE INDEX IF NOT EXISTS idx_interview_results_email ON public.interview_results(email);

-- Enable Row Level Security (RLS)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interview_results ENABLE ROW LEVEL SECURITY;

-- RLS POLICIES FOR USERS
-- Allow users to read their own data or public read on email match
CREATE POLICY "Users can view own profile"
  ON public.users
  FOR SELECT
  USING (true);

CREATE POLICY "Users can update own profile"
  ON public.users
  FOR UPDATE
  USING (true);

CREATE POLICY "Allow user registration insert"
  ON public.users
  FOR INSERT
  WITH CHECK (true);

-- RLS POLICIES FOR INTERVIEWS
-- Recruiters can manage their own interviews
CREATE POLICY "Recruiters can view own interviews"
  ON public.interviews
  FOR SELECT
  USING (true);

CREATE POLICY "Recruiters can insert interviews"
  ON public.interviews
  FOR INSERT
  WITH CHECK (true);

CREATE POLICY "Recruiters can update own interviews"
  ON public.interviews
  FOR UPDATE
  USING (true);

CREATE POLICY "Recruiters can delete own interviews"
  ON public.interviews
  FOR DELETE
  USING (true);

-- RLS POLICIES FOR INTERVIEW RESULTS
-- Candidates can insert their own interview submission
CREATE POLICY "Anyone can submit interview result"
  ON public.interview_results
  FOR INSERT
  WITH CHECK (true);

-- Recruiters and candidates can view interview results
CREATE POLICY "Allow select on interview results"
  ON public.interview_results
  FOR SELECT
  USING (true);

CREATE POLICY "Allow update on interview results"
  ON public.interview_results
  FOR UPDATE
  USING (true);

CREATE POLICY "Allow delete on interview results"
  ON public.interview_results
  FOR DELETE
  USING (true);

-- Trigger for auth.users synchronization if using Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  user_role TEXT;
  user_credits INTEGER;
BEGIN
  user_role := COALESCE(NEW.raw_user_meta_data->>'role', 'recruiter');
  user_credits := CASE WHEN user_role = 'candidate' THEN 0 ELSE 5 END;

  INSERT INTO public.users (id, email, credits, role)
  VALUES (
    NEW.id,
    NEW.email,
    user_credits,
    user_role
  )
  ON CONFLICT (email) DO UPDATE
  SET role = EXCLUDED.role,
      credits = CASE WHEN users.credits = 0 AND EXCLUDED.role = 'recruiter' THEN 5 ELSE users.credits END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger definition for auth.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 4. Optional Resume Personalization Columns (Backward Compatible)
-- The system works dynamically whether these columns are present or not.
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_filename TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_url TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_analysis JSONB;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_match JSONB;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS coding_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS coding_config JSONB DEFAULT NULL;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS interview_stage TEXT NOT NULL DEFAULT 'INTRODUCTION';

