import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const PurchaseSchema = z.object({
  email: z.string().email('Valid email is required').optional(),
  credits: z.number().int().positive().max(100, 'Maximum 100 credits per demo top-up'),
  packageId: z.string().optional(),
  price: z.number().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const authRes = await authServer.requireRecruiterAuth(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    // Check ALLOW_DEMO_TOPUP flag
    const isDemoTopupAllowed = process.env.ALLOW_DEMO_TOPUP === 'true';
    if (!isDemoTopupAllowed) {
      return NextResponse.json(
        {
          error: 'Demo top-up is disabled in this environment. In production, credits must be purchased via a certified payment gateway.',
          code: 'DEMO_TOPUP_DISABLED',
        },
        { status: 403 }
      );
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const validation = PurchaseSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.issues?.[0]?.message || 'Validation error';
      return NextResponse.json({ error: msg, details: validation.error.format() }, { status: 400 });
    }

    const { email, credits } = validation.data;
    if (email && email.trim().toLowerCase() !== authRes.profile.email.toLowerCase()) {
      return NextResponse.json(
        { error: 'Forbidden: Cannot purchase credits for another account.' },
        { status: 403 }
      );
    }

    const user =
      (await dbService.findExistingUserReadOnly({ id: authRes.profile.id, email: authRes.profile.email })) ||
      authRes.profile;
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // TODO: In production with Stripe/Razorpay/LemonSqueezy, a real payment provider webhook
    // would verify webhook signatures, extract the paid credit amount, and call dbService.transactCreditAtomic.
    // See docs/payments.md for full webhook specifications.
    const idempotencyKey = `demo_topup_${user.id}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const tx = await dbService.transactCreditAtomic({
      userId: user.id,
      amount: credits,
      reason: 'top_up',
      idempotencyKey,
    });

    if (!tx.success) {
      return NextResponse.json({ error: tx.error || 'Failed to apply demo top-up' }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      newCredits: tx.new_balance,
      transactionId: tx.transaction_id,
      message: `Successfully credited ${credits} interviews to your account.`,
    });
  } catch (error: any) {
    console.error('Error in /api/billing/purchase:', error);
    return NextResponse.json({ error: error.message || 'Billing error' }, { status: 500 });
  }
}
