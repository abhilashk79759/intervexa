import { NextRequest, NextResponse } from 'next/server';
import { authServer } from '../../../../services/authServer';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const ProfileQuerySchema = z.object({
  email: z.string().email('Valid email is required').optional(),
  id: z.string().optional(),
  userId: z.string().optional(),
});

export async function GET(request: NextRequest) {
  try {
    // Require verified Supabase Auth identity; never auto-create profiles or grant credits
    const authRes = await authServer.requireAuthenticatedUser(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const { searchParams } = new URL(request.url);
    const emailParam = searchParams.get('email') || undefined;
    const idParam = searchParams.get('id') || searchParams.get('userId') || undefined;

    const validation = ProfileQuerySchema.safeParse({
      email: emailParam,
      id: idParam,
      userId: idParam,
    });

    if (!validation.success) {
      return NextResponse.json({ error: 'Valid email parameter is required' }, { status: 400 });
    }

    if (
      validation.data.email &&
      validation.data.email.trim().toLowerCase() !== authRes.profile.email.trim().toLowerCase()
    ) {
      return NextResponse.json(
        { error: 'Forbidden: Cannot access another user profile.' },
        { status: 403 }
      );
    }

    const requestedId = (validation.data.id || validation.data.userId || '').trim();
    if (requestedId && requestedId !== authRes.profile.id && requestedId !== authRes.authUser.id) {
      return NextResponse.json(
        { error: 'Forbidden: User ID mismatch.' },
        { status: 403 }
      );
    }

    return NextResponse.json({
      user: {
        id: authRes.profile.id,
        email: authRes.profile.email,
        role: authRes.profile.role,
        credits: authRes.profile.credits,
        created_at: authRes.profile.created_at,
      },
    });
  } catch (error: any) {
    console.error('Error fetching user profile:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
