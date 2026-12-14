const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const PRICE_IDS = {
  'grand mum.':   'price_1Ta007AxtHy9SyCU1X9WES1y',
  'that mum.':    'price_1Ta008AxtHy9SyCULkUyGqf8',
  'pro mum.':     'price_1Ta009AxtHy9SyCUmPm4zDzc',
  'boy mum.':     'price_1Ta00AAxtHy9SyCU1GKlIeZ',
  'girl mum.':    'price_1Ta00AAxtHy9SyCUpm049vBn',
  'Greater Test': 'price_1Ta007AxtHy9SyCUhMl3HpWR',
};

const SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL'];

const FREE_SHIPPING_THRESHOLD = 7000; // £70.00, in pence
const STANDARD_SHIPPING = 399;        // £3.99, in pence

// Products subtotal from Stripe's own prices, so the browser can't fake it
async function getSubtotal(items) {
  const amounts = await Promise.all(
    items.map(async item => {
      const price = await stripe.prices.retrieve(PRICE_IDS[item.name]);
      return price.unit_amount * item.qty;
    })
  );
  return amounts.reduce((sum, a) => sum + a, 0);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { items } = req.body;

    const validItems = items.filter(item => PRICE_IDS[item.name]);

    if (validItems.length === 0) {
      return res.status(400).json({ error: 'No valid items in cart' });
    }
    if (validItems.some(item => !SIZES.includes(item.size))) {
      return res.status(400).json({ error: 'Please choose a size for every item' });
    }

    const line_items = validItems.map(item => ({ price: PRICE_IDS[item.name], quantity: item.qty }));

    // e.g. "grand mum. – Size L ×1, that mum. – Size M ×2"
    // Stored on the payment so the size shows in the Stripe dashboard and app.
    // Stripe caps metadata values at 500 characters.
    const orderSummary = validItems
      .map(item => `${item.name} – Size ${item.size} ×${item.qty}`)
      .join(', ')
      .slice(0, 500);

    // Free delivery for test-only baskets and for orders of £70 or more
    const isTestOnly = validItems.every(item => item.name === 'Greater Test');
    const freeShipping = isTestOnly || (await getSubtotal(validItems)) >= FREE_SHIPPING_THRESHOLD;

    const origin = req.headers.origin || 'https://greaterthanapparel.co.uk';

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items,
      metadata: { order: orderSummary },
      payment_intent_data: {
        description: orderSummary,
        metadata: { order: orderSummary },
      },
      success_url: `${origin}?checkout=success`,
      cancel_url:  `${origin}?checkout=cancelled`,
      shipping_address_collection: { allowed_countries: ['GB'] },
      shipping_options: [
        {
          shipping_rate_data: {
            type: 'fixed_amount',
            fixed_amount: { amount: freeShipping ? 0 : STANDARD_SHIPPING, currency: 'gbp' },
            display_name: freeShipping
              ? 'Free Delivery (2–4 working days)'
              : 'Standard Delivery (2–4 working days)',
          },
        },
      ],
    });

    return res.status(200).json({ url: session.url });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
