module.exports = function config(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    return res.status(503).json({ error: 'Supabase connection is not configured.' });
  }

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ url, publishableKey });
};
