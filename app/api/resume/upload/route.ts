import { NextRequest, NextResponse } from 'next/server';
import { authServer } from '../../../../services/authServer';
import {
  extractTextFromBuffer,
  analyzeResumeText,
  matchJobAndResume,
} from '../../../../services/resumeService';
import { isSupabaseConfigured, getServiceSupabase } from '../../../../services/supabaseClient';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

const UploadFieldsSchema = z.object({
  jobPosition: z.string().optional().default(''),
  jobDescription: z.string().optional().default(''),
  interview_id: z.string().uuid('Invalid interview UUID format').optional(),
});

export async function POST(request: NextRequest) {
  try {
    // 1. Require authenticated recruiter or admin before accepting or storing files
    const authRes = await authServer.requireRecruiterAuth(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const rawJobPosition = formData.get('jobPosition');
    const rawJobDescription = formData.get('jobDescription');
    const rawInterviewId = formData.get('interview_id');

    const fieldsValidation = UploadFieldsSchema.safeParse({
      jobPosition: typeof rawJobPosition === 'string' ? rawJobPosition : '',
      jobDescription: typeof rawJobDescription === 'string' ? rawJobDescription : '',
      interview_id:
        typeof rawInterviewId === 'string' && rawInterviewId.trim()
          ? rawInterviewId.trim()
          : undefined,
    });

    if (!fieldsValidation.success) {
      const msg = fieldsValidation.error.issues?.[0]?.message || 'Invalid resume upload parameters.';
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const { jobPosition, jobDescription, interview_id } = fieldsValidation.data;

    if (interview_id) {
      const ownership = await authServer.requireRecruiterInterviewOwnership(request, interview_id);
      if (!ownership.ok) {
        return ownership.response;
      }
    }

    if (!file) {
      return NextResponse.json(
        { error: 'No resume file provided. Please select a PDF or DOCX file.' },
        { status: 400 }
      );
    }

    // 2. Validate file size
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: 'File size exceeds maximum limit of 10MB. Please upload a smaller file.' },
        { status: 413 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        { error: 'The uploaded file is empty (0 bytes). Please upload a valid resume.' },
        { status: 400 }
      );
    }

    // 3. Validate file type
    const filename = file.name || 'resume.pdf';
    const lowerName = filename.toLowerCase();
    const isPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';
    const isDocx =
      lowerName.endsWith('.docx') ||
      lowerName.endsWith('.doc') ||
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.type === 'application/msword';

    if (!isPdf && !isDocx) {
      return NextResponse.json(
        { error: 'Unsupported file format. Only PDF (.pdf) and Word (.docx) documents are supported.' },
        { status: 400 }
      );
    }

    // 4. Read file buffer
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // 5. Extract plain text
    let extractedText = '';
    try {
      extractedText = await extractTextFromBuffer(buffer, file.type, filename);
    } catch (extractErr: any) {
      console.error('Resume text extraction failed:', extractErr);
      return NextResponse.json(
        {
          error:
            extractErr.message ||
            'Could not extract readable text from this file. The document may be corrupted, image-only/scanned, or password protected.',
        },
        { status: 422 }
      );
    }

    // 6. Intelligent Resume Analysis
    let candidateProfile;
    try {
      candidateProfile = await analyzeResumeText(extractedText);
    } catch (analysisErr: any) {
      console.error('Resume analysis failed:', analysisErr);
      return NextResponse.json(
        { error: 'Failed to analyze resume structure. Please try again.' },
        { status: 500 }
      );
    }

    // 7. Job Description + Resume Intelligence Match
    const jobResumeMatch = matchJobAndResume({
      jobPosition: jobPosition || 'Target Position',
      jobDescription: jobDescription || 'Standard requirements',
      candidateProfile,
    });

    // 8. Secure Storage Handling (scoped to verified recruiter ID; service_role only)
    const safeOwnerId = authRes.profile.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeBaseName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `resumes/${safeOwnerId}/${Date.now()}-${safeBaseName}`;

    let storageSaved = false;
    if (isSupabaseConfigured()) {
      try {
        const client = getServiceSupabase();
        if (client) {
          const { error: uploadError } = await client.storage
            .from('resumes')
            .upload(storagePath, buffer, {
              contentType:
                file.type ||
                (isPdf
                  ? 'application/pdf'
                  : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
              upsert: true,
            });

          if (!uploadError) {
            storageSaved = true;
          } else {
            console.warn('Supabase storage upload notice:', uploadError.message);
          }
        }
      } catch (storageErr) {
        console.warn('Supabase storage exception (will use safe local fallback):', storageErr);
      }
    }

    // Safe local server fallback storage if Supabase bucket is not yet provisioned
    if (!storageSaved) {
      try {
        const localDir = path.join(process.cwd(), 'storage', 'resumes', safeOwnerId);
        if (!fs.existsSync(localDir)) {
          fs.mkdirSync(localDir, { recursive: true });
        }
        const localFilePath = path.join(localDir, `${Date.now()}-${safeBaseName}`);
        fs.writeFileSync(localFilePath, buffer);
        storageSaved = true;
      } catch (localErr) {
        console.warn('Local storage write notice:', localErr);
      }
    }

    return NextResponse.json({
      success: true,
      filename,
      fileSize: file.size,
      storagePath,
      candidateProfile,
      jobResumeMatch,
      extractedTextLength: extractedText.length,
    });
  } catch (err: any) {
    console.error('Error in /api/resume/upload:', err);
    return NextResponse.json(
      { error: err.message || 'An unexpected error occurred during resume processing.' },
      { status: 500 }
    );
  }
}
