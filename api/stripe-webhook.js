const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

// Stripe's signature check needs the exact bytes it sent, so read the raw
// request stream instead of using Vercel's parsed req.body.
function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function formatAddress(a) {
  if (!a) return 'Not provided';
  return [a.line1, a.line2, a.city, a.state, a.postal_code, a.country]
    .filter(Boolean)
    .join(', ');
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  let event;
  try {
    const rawBody = await readRawBody(req);
    event = stripe.webhooks.constructEvent(
      rawBody,
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    return res.status(400).json({ error: `Webhook signature check failed: ${err.message}` });
  }

  // Only completed checkouts trigger an order email; acknowledge anything else
  if (event.type !== 'checkout.session.completed') {
    return res.status(200).json({ received: true });
  }

  const session = event.data.object;
  const customer = session.customer_details || {};
  // Newer Stripe API versions move shipping under collected_information
  const shipping = session.shipping_details
    || (session.collected_information && session.collected_information.shipping_details)
    || {};

  const order = (session.metadata && session.metadata.order) || 'Not recorded';

  try {
    const response = await fetch(`https://formspree.io/f/${process.env.FORMSPREE_ORDER_FORM_ID}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        _subject: `New shop order – ${order}`,
        order,
        total: `£${((session.amount_total || 0) / 100).toFixed(2)}`,
        customer_name: customer.name || 'Not provided',
        email: customer.email || 'Not provided',
        phone: customer.phone || 'Not provided',
        ship_to: shipping.name || customer.name || 'Not provided',
        shipping_address: formatAddress(shipping.address),
        stripe_payment: session.payment_intent || session.id,
      }),
    });
    if (!response.ok) throw new Error(`Formspree returned ${response.status}`);
  } catch (err) {
    // A non-2xx reply makes Stripe retry the webhook later, so the email isn't lost
    return res.status(500).json({ error: err.message });
  }

  return res.status(200).json({ received: true });
};
