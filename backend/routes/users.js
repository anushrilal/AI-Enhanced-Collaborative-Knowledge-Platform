const express  = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const router   = express.Router();

router.get('/', auth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query('SELECT id, username, email, role, date_joined FROM users ORDER BY date_joined DESC');
  res.json({ users: rows });
});

router.get('/:id/profile', async (req, res) => {
  const [[user]] = await pool.query('SELECT id, username, role, date_joined FROM users WHERE id=?', [req.params.id]);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const [articles] = await pool.query('SELECT id, title, created_date FROM articles WHERE created_by=? ORDER BY created_date DESC', [req.params.id]);
  const [[{ edit_count }]] = await pool.query('SELECT COUNT(*) AS edit_count FROM edits WHERE edited_by=?', [req.params.id]);
  res.json({ user, articles, edit_count });
});

module.exports = router;
