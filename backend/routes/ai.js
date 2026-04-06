const express   = require('express');
const Anthropic  = require('@anthropic-ai/sdk');
const rateLimit  = require('express-rate-limit');
const { auth }   = require('../middleware/auth');
const router     = express.Router();

let _client = null;
function getClient() {
  if (!_client) {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY not set');
    _client = new Anthropic.default({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return _client;
}

const limiter = rateLimit({ windowMs: 15*60*1000, max: 20, message: { error: 'Too many AI requests, slow down.' } });
router.use(auth, limiter);

async function ask(system, user) {
  const msg = await getClient().messages.create({
    model: 'claude-sonnet-4-20250514', max_tokens: 600,
    system, messages: [{ role: 'user', content: user }]
  });
  return msg.content[0].text;
}

router.post('/summarize', async (req, res) => {
  const { title, content } = req.body;
  if (!title || !content) return res.status(400).json({ error: 'title and content required' });
  try {
    const summary = await ask('You are a concise encyclopedic summarizer. Return only the summary, no preamble.',
      `Summarize in 2-3 sentences:\n\nTitle: ${title}\n\n${content.slice(0,3000)}`);
    res.json({ summary: summary.trim() });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/tags', async (req, res) => {
  const { title, content } = req.body;
  if (!title || !content) return res.status(400).json({ error: 'title and content required' });
  try {
    const text = await ask('Return ONLY a valid JSON array of 5 tag strings. No markdown, no explanation.',
      `Suggest 5 tags for:\nTitle: ${title}\nContent: ${content.slice(0,800)}`);
    let tags;
    try { tags = JSON.parse(text.replace(/```json|```/g,'').trim()); }
    catch { tags = ['Knowledge','Research','Education','Technology','Science']; }
    res.json({ tags });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/intro', async (req, res) => {
  const { title, content } = req.body;
  if (!title) return res.status(400).json({ error: 'title required' });
  try {
    const intro = await ask('You are a Wikipedia editor. Return only the intro paragraph, encyclopedic and engaging, no preamble.',
      `Write a 2-sentence introduction for an article titled "${title}". Context: ${(content||'').slice(0,500)}`);
    res.json({ intro: intro.trim() });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
