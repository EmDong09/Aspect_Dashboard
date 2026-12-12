/* POST /api/plan: turns a storyboard into a shot-by-shot plan that names which
   dashboard skill builds each shot and which skills are missing.

   Only signed-in dashboard members can call it: the caller's Supabase session is
   checked first, and the skill catalog is read with that same session. The Claude
   API key stays on the server (ANTHROPIC_API_KEY). Without a key the endpoint
   answers 503 "planner_not_configured" and the page offers the manual route. */
const Anthropic = require('@anthropic-ai/sdk');
const { betaJSONSchemaOutputFormat } = require('@anthropic-ai/sdk/helpers/beta/json-schema');
const { PLAN_SCHEMA, SYSTEM_PROMPT, userPrompt, normalizePlan } = require('../js/plan-shape.js');

const MODEL = 'claude-opus-5-5';
const MAX_TEXT = 60000; // characters of pasted storyboard
const MAX_FILE_B64 = 4 * 1024 * 1024; // ~3 MB file; Vercel caps request bodies at 4.5 MB
const FILE_TYPES = { 'application/pdf': 'document', 'image/png': 'image', 'image/jpeg': 'image' };

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

async function supabaseGet(path, token) {
  const base = process.env.SUPABASE_URL.replace(/\/$/, '');
  const response = await fetch(`${base}/${path}`, {
    headers: { apikey: process.env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` }
  });
  if (response.status === 401 || response.status === 403) throw new HttpError(401, 'signed_out', 'Your sign-in expired. Sign in again.');
  if (!response.ok) throw new HttpError(502, 'supabase_error', 'Could not reach the dashboard database.');
  return response.json();
}

// Who is calling, and which skills can the plan use? Both come from Supabase under the
// caller's own session, so row-level security decides what they may read.
async function memberAndSkills(token) {
  const user = await supabaseGet('auth/v1/user', token);
  if (!user || !user.id) throw new HttpError(401, 'signed_out', 'Your sign-in expired. Sign in again.');
  const member = await supabaseGet(`rest/v1/dashboard_members?select=user_id&user_id=eq.${encodeURIComponent(user.id)}`, token);
  if (!Array.isArray(member) || !member.length) throw new HttpError(403, 'not_a_member', 'Your account is not on the dashboard member list.');
  const rows = await supabaseGet('rest/v1/skills?select=name,description,skill_type&deleted_at=is.null&order=name.asc', token);
  return rows.map(r => ({ name: r.name, description: r.description || '', type: r.skill_type || 'Technique' }));
}

function readBody(body) {
  const input = body && typeof body === 'object' ? body : {};
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 200) : '';
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (text.length > MAX_TEXT) throw new HttpError(413, 'too_long', 'The storyboard text is too long to plan in one go. Split it into parts.');
  let file = null;
  if (input.file && typeof input.file === 'object') {
    const { type, data } = input.file;
    if (!FILE_TYPES[type]) throw new HttpError(415, 'bad_file', 'Attach a PDF, PNG or JPG, or paste the storyboard as text.');
    if (typeof data !== 'string' || !data || data.length > MAX_FILE_B64 || /[^A-Za-z0-9+/=]/.test(data)) {
      throw new HttpError(413, 'bad_file', 'The attached file is empty, damaged or larger than 3 MB.');
    }
    file = { kind: FILE_TYPES[type], type, data };
  }
  if (!text && !file) throw new HttpError(400, 'empty', 'Paste the storyboard or attach a file first.');
  return { title, text, file };
}

async function planStoryboard({ title, text, file }, skills) {
  const client = new Anthropic();
  const content = [];
  if (file) content.push({ type: file.kind, source: { type: 'base64', media_type: file.type, data: file.data } });
  content.push({ type: 'text', text: userPrompt(title, text, skills, Boolean(file)) });

  const message = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content }],
    output_config: { effort: 'medium', format: betaJSONSchemaOutputFormat(PLAN_SCHEMA) },
    // If a safety classifier declines the request, the API retries it on another model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default'
  });

  if (message.stop_reason === 'refusal') throw new HttpError(422, 'declined', 'The planner declined this storyboard. Reword it or plan it with your own agent.');
  if (message.stop_reason === 'max_tokens') throw new HttpError(422, 'too_long', 'The storyboard is too long to plan in one go. Split it into parts.');
  if (!message.parsed_output) throw new HttpError(502, 'bad_plan', 'The planner did not return a usable plan. Try again.');
  return {
    plan: normalizePlan(message.parsed_output, skills),
    model: message.model,
    tokens: (message.usage.input_tokens || 0) + (message.usage.output_tokens || 0)
  };
}

module.exports = async function plan(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_PUBLISHABLE_KEY) {
      throw new HttpError(503, 'not_configured', 'Supabase connection is not configured.');
    }
    const token = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!token) throw new HttpError(401, 'signed_out', 'Sign in to plan a storyboard.');
    const input = readBody(req.body);
    const skills = await memberAndSkills(token[1]);
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
      throw new HttpError(503, 'planner_not_configured', 'The planner has no API key on this deployment.');
    }
    return res.status(200).json(await planStoryboard(input, skills));
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, code: error.code });
    // A key the API rejects: the page falls back to planning with your own agent.
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      return res.status(503).json({ error: 'The planner has no working API key on this deployment.', code: 'planner_not_configured' });
    }
    if (error instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'The planner is busy. Try again in a minute.', code: 'busy' });
    if (error instanceof Anthropic.BadRequestError) return res.status(422).json({ error: 'The planner could not read this storyboard. Try pasting it as text.', code: 'unreadable' });
    if (error instanceof Anthropic.APIError) return res.status(502).json({ error: 'The planner is unavailable right now. Try again shortly.', code: 'planner_down' });
    return res.status(500).json({ error: 'Something went wrong while planning.', code: 'server_error' });
  }
};

module.exports.readBody = readBody;
module.exports.HttpError = HttpError;
