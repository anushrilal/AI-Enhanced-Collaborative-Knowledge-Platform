const express  = require('express');
const { pool } = require('../db');
const router   = express.Router();

router.get('/', async (req, res) => {
  const [rows] = await pool.query(`
    SELECT c.id, c.category_name, COUNT(ac.article_id) AS article_count
    FROM categories c LEFT JOIN article_categories ac ON ac.category_id=c.id
    GROUP BY c.id ORDER BY article_count DESC, c.category_name ASC`);
  res.json({ categories: rows });
});

router.get('/:name/articles', async (req, res) => {
  const [rows] = await pool.query(`
    SELECT a.id, a.title, a.created_date, u.username AS author, SUBSTRING(a.content,1,200) AS excerpt
    FROM articles a JOIN users u ON u.id=a.created_by
    JOIN article_categories ac ON ac.article_id=a.id
    JOIN categories c ON c.id=ac.category_id AND c.category_name=?
    ORDER BY a.created_date DESC`, [req.params.name]);
  res.json({ articles: rows });
});

module.exports = router;
