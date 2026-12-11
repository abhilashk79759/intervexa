import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const RegisterSchema = z.object({
  email: z.string().email('Valid email is required').optional(),
  role: z.string().optional(),
  credits: z.number().optional(),
  id: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    // 1. Verify account creation and caller identity directly through Supabase Auth
    const authUser = await authServer.verifySupabaseAuthUser(request);
    if (!authUser || !authUser.email) {
      return NextResponse.json(
        { error: 'Authentication required. Valid Supabase Auth session is required to register a profile.' },
        { status: 401 }
      );
    }

    const rawBody = await request.json().catch(() => ({}));
    const validation = RegisterSchema.safeParse(rawBody || {});
    if (!validation.success) {
      return NextResponse.json({ error: 'Invalid registration payload.' }, { status: 400 });
    }

    const body = validation.data;

    // 2. Reject any attempt to supply privileged roles, credits, or mismatched identity
    if (body.credits !== undefined) {
      return NextResponse.json(
        { error: 'Forbidden: Credit balance cannot be specified by the client.' },
        { status: 403 }
      );
    }

    if (body.role !== undefined && body.role.trim().toLowerCase() !== 'candidate') {
      return NextResponse.json(
        { error: 'Forbidden: Public registration cannot assign admin or recruiter roles.' },
        { status: 403 }
      );
    }

    if (body.id && body.id.trim() !== authUser.id) {
      return NextResponse.json(
        { error: 'Forbidden: Supplied user ID does not match authenticated user.' },
        { status: 403 }
      );
    }

    if (body.email && body.email.trim().toLowerCase() !== authUser.email.toLowerCase()) {
      return NextResponse.json(
        { error: 'Forbidden: Supplied email does not match authenticated user.' },
        { status: 403 }
      );
    }

    const cleanEmail = authUser.email.trim().toLowerCase();

    // 3. Return existing profile read-only without mutating role or credits
    const existing = await dbService.findExistingUserReadOnly({
      id: authUser.id,
      email: cleanEmail,
    });

    if (existing) {
      return NextResponse.json({
        success: true,
        user: {
          id: existing.id,
          email: existing.email,
          role: existing.role,
          credits: existing.credits,
          created_at: existing.created_at,
        },
      });
    }

    // 4. Public registration creates only candidate profiles with 0 credits
    const created = await dbService.createUser({
      id: authUser.id,
      email: cleanEmail,
      role: 'candidate',
      credits: 0,
    });

    return NextResponse.json({
      success: true,
      user: {
        id: created.id,
        email: created.email,
        role: created.role,
        credits: created.credits,
        created_at: created.created_at,
      },
    });
  } catch (error: any) {
    console.error('Error registering user:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
