# Production Payment Gateway & Webhook Integration Architecture

## 1. Overview
In Phase A2, the platform utilizes an immutable, append-only PostgreSQL ledger (`credit_transactions`) backed by the atomic database procedure `transact_credit_atomic(p_user_id, p_amount, p_reason, p_idempotency_key, p_interview_id)`.

For testing and staging, demo top-ups operate through this procedure when `ALLOW_DEMO_TOPUP=true`. In production, all credit additions must originate exclusively from verified payment provider webhooks (e.g., Stripe, LemonSqueezy, or Razorpay).

---

## 2. Webhook Architecture Flow

```
[Candidate/Recruiter] 
         │ 
         ▼ (Selects Pack & Completes Checkout on Hosted Checkout Page)
[Payment Gateway (Stripe/LemonSqueezy)]
         │ 
         ▼ (HTTPS POST signed webhook event, e.g., 'checkout.session.completed')
[Antigravity Backend: /api/webhook/stripe]
         │
         ├── 1. Verify Cryptographic Signature (stripe.webhooks.constructEvent)
         ├── 2. Extract metadata: recruiter_user_id, credit_amount, session_id
         ├── 3. Build unique idempotency key: `stripe_evt_${event.id}`
         ▼
[Database Service: dbService.transactCreditAtomic]
         │
         ▼ (Executes RPC with service-role security)
[Postgres RPC: transact_credit_atomic]
         │
         ├── Lock user row (FOR UPDATE)
         ├── Idempotency check: if `stripe_evt_${event.id}` exists -> return success
         ├── Insert into public.credit_transactions (reason: 'top_up', amount: +N)
         └── Increment public.users.credits += N
```

---

## 3. Stripe Production Webhook Implementation Blueprint

### Endpoint: `app/api/webhook/stripe/route.ts`

```typescript
import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { dbService } from '@/services/dbService';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2023-10-16',
});

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET!;

export async function POST(req: NextRequest) {
  const payload = await req.text();
  const sig = req.headers.get('stripe-signature')!;

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(payload, sig, webhookSecret);
  } catch (err: any) {
    console.error('[Stripe Webhook Signature Verification Failed]:', err.message);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  // Handle successful checkout session
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    const userId = session.metadata?.user_id;
    const creditAmount = parseInt(session.metadata?.credit_amount || '0', 10);

    if (!userId || creditAmount <= 0) {
      console.error('[Stripe Webhook Error] Missing user_id or credit_amount in metadata', session.id);
      return NextResponse.json({ error: 'Invalid session metadata' }, { status: 400 });
    }

    // Call the atomic ledger function with event ID as idempotency key
    const result = await dbService.transactCreditAtomic({
      userId,
      amount: creditAmount,
      reason: 'top_up',
      idempotencyKey: `stripe_evt_${event.id}`,
    });

    if (!result.success) {
      console.error('[Stripe Webhook Ledger Transaction Failed]:', result.error);
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    console.log(`[Stripe Webhook Success] Credited ${creditAmount} to user ${userId}. New balance: ${result.new_balance}`);
  }

  return NextResponse.json({ received: true });
}
```

---

## 4. Security & Compliance Mandates
1. **Zero Card Storage**: The application never touches or stores credit card numbers, CVVs, or bank credentials. All payment capture occurs on Stripe Hosted Checkout.
2. **Signature Verification**: Every webhook request must verify the gateway's cryptographic signature against the secret key.
3. **Strict Idempotency**: Stripe retries failed webhooks automatically over 72 hours. By passing `stripe_evt_${event.id}` as `idempotency_key`, `transact_credit_atomic` guarantees a customer is never credited twice for the same payment.
4. **Append-Only Auditing**: Every transaction is recorded permanently in `credit_transactions` with timestamps and balance tracking.
