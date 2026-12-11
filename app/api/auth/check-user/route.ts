import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const CheckUserSchema = z.object({
  email: z.string().email('Valid email is required').optional(),
});

export async function GET(request: NextRequest) {
  try {
    const authRes = await authServer.requireAuthenticatedUser(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const { searchParams } = new URL(request.url);
    const emailParam = searchParams.get('email') || undefined;

    const validation = CheckUserSchema.safeParse({ email: emailParam });
    if (!validation.success) {
      return NextResponse.json({ error: 'Valid email parameter is required' }, { status: 400 });
    }

    const requestedEmail = validation.data.email?.trim().toLowerCase();
    const verifiedEmail = authRes.profile.email.trim().toLowerCase();

    if (requestedEmail && requestedEmail !== verifiedEmail && authRes.profile.role !== 'admin') {
      return NextResponse.json(
        { error: 'Forbidden: Cannot query another user account.' },
        { status: 403 }
      );
    }

    const targetEmail = requestedEmail || verifiedEmail;
    const user = await dbService.findExistingUserReadOnly({
      id: targetEmail === verifiedEmail ? authRes.profile.id : undefined,
      email: targetEmail,
    });

    return NextResponse.json({
      exists: Boolean(user),
      user: user
        ? {
            id: user.id,
            email: user.email,
            role: user.role,
            credits: user.credits,
            created_at: user.created_at,
          }
        : null,
    });
  } catch (error: any) {
    console.error('Error checking user:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
