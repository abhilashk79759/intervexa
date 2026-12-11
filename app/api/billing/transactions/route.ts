import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const QuerySchema = z.object({
  email: z.string().email('Valid recruiter email is required').optional(),
});

export async function GET(request: NextRequest) {
  try {
    const authRes = await authServer.requireRecruiterAuth(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const { searchParams } = new URL(request.url);
    const emailParam = searchParams.get('email');

    if (emailParam !== null) {
      const validation = QuerySchema.safeParse({ email: emailParam });
      if (!validation.success) {
        const msg = validation.error.issues?.[0]?.message || 'Invalid email parameter';
        return NextResponse.json({ error: msg }, { status: 400 });
      }
      if (validation.data.email && validation.data.email.trim().toLowerCase() !== authRes.profile.email.toLowerCase()) {
        return NextResponse.json(
          { error: 'Forbidden: Cannot view billing transactions for another account.' },
          { status: 403 }
        );
      }
    }

    const cleanEmail = authRes.profile.email.trim().toLowerCase();
    const user = (await dbService.findExistingUserReadOnly({ email: cleanEmail })) || authRes.profile;
    if (!user) {
      return NextResponse.json({ error: 'Recruiter profile not found' }, { status: 404 });
    }

    const transactions = await dbService.getCreditTransactions(cleanEmail);

    return NextResponse.json({
      success: true,
      balance: user.credits,
      transactions,
    });
  } catch (err: any) {
    console.error('Error in /api/billing/transactions:', err);
    return NextResponse.json(
      { error: err.message || 'Internal error fetching billing transactions' },
      { status: 500 }
    );
  }
}
