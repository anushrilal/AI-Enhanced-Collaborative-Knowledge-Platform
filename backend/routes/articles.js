const express  = require('express');
const { pool } = require('../db');
const { auth } = require('../middleware/auth');
const router   = express.Router();

async function syncCategories(conn, articleId, categoryNames) {
  await conn.query('DELETE FROM article_categories WHERE article_id = ?', [articleId]);
  for (const name of (categoryNames || [])) {
    if (!name.trim()) continue;
    await conn.query('INSERT INTO categories (category_name) VALUES (?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)', [name.trim()]);
    const [[{ id }]] = await conn.query('SELECT LAST_INSERT_ID() AS id');
    await conn.query('INSERT IGNORE INTO article_categories (article_id, category_id) VALUES (?, ?)', [articleId, id]);
  }
}

async function getArticleFull(id) {
  const [[article]] = await pool.query(`
    SELECT a.id, a.title, a.content, a.created_date, a.updated_at,
           u.id AS author_id, u.username AS author, u.role AS author_role
    FROM articles a JOIN users u ON u.id = a.created_by WHERE a.id = ?`, [id]);
  if (!article) return null;
  const [cats] = await pool.query(`
    SELECT c.category_name FROM categories c
    JOIN article_categories ac ON ac.category_id = c.id WHERE ac.article_id = ?`, [id]);
  article.categories = cats.map(c => c.category_name);
  const [[{ cnt }]] = await pool.query('SELECT COUNT(*) AS cnt FROM edits WHERE article_id = ?', [id]);
  article.edit_count = cnt;
  return article;
}

// GET /articles
router.get('/', async (req, res) => {
  const { search, category, page = 1, limit = 20 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);
  try {
    let rows;
    if (search && search.trim()) {
      [rows] = await pool.query(`
        SELECT a.id, a.title, a.created_date, u.username AS author, u.id AS author_id,
               SUBSTRING(a.content,1,220) AS excerpt,
               (SELECT COUNT(*) FROM edits WHERE article_id=a.id) AS edit_count,
               GROUP_CONCAT(c.category_name SEPARATOR ',') AS categories,
               MATCH(a.title,a.content) AGAINST (? IN NATURAL LANGUAGE MODE) AS relevance
        FROM articles a JOIN users u ON u.id=a.created_by
        LEFT JOIN article_categories ac ON ac.article_id=a.id
        LEFT JOIN categories c ON c.id=ac.category_id
        WHERE MATCH(a.title,a.content) AGAINST (? IN NATURAL LANGUAGE MODE)
        GROUP BY a.id ORDER BY relevance DESC LIMIT ? OFFSET ?`,
        [search, search, parseInt(limit), offset]);
    } else if (category) {
      [rows] = await pool.query(`
        SELECT a.id, a.title, a.created_date, u.username AS author, u.id AS author_id,
               SUBSTRING(a.content,1,220) AS excerpt,
               (SELECT COUNT(*) FROM edits WHERE article_id=a.id) AS edit_count,
               GROUP_CONCAT(c2.category_name SEPARATOR ',') AS categories
        FROM articles a JOIN users u ON u.id=a.created_by
        JOIN article_categories ac ON ac.article_id=a.id
        JOIN categories c ON c.id=ac.category_id AND c.category_name=?
        LEFT JOIN article_categories ac2 ON ac2.article_id=a.id
        LEFT JOIN categories c2 ON c2.id=ac2.category_id
        GROUP BY a.id ORDER BY a.created_date DESC LIMIT ? OFFSET ?`,
        [category, parseInt(limit), offset]);
    } else {
      [rows] = await pool.query(`
        SELECT a.id, a.title, a.created_date, u.username AS author, u.id AS author_id,
               SUBSTRING(a.content,1,220) AS excerpt,
               (SELECT COUNT(*) FROM edits WHERE article_id=a.id) AS edit_count,
               GROUP_CONCAT(c.category_name SEPARATOR ',') AS categories
        FROM articles a JOIN users u ON u.id=a.created_by
        LEFT JOIN article_categories ac ON ac.article_id=a.id
        LEFT JOIN categories c ON c.id=ac.category_id
        GROUP BY a.id ORDER BY a.updated_at DESC LIMIT ? OFFSET ?`,
        [parseInt(limit), offset]);
    }
    const articles = rows.map(r => ({ ...r, categories: r.categories ? r.categories.split(',') : [] }));
    const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM articles');
    res.json({ articles, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch articles' });
  }
});

// GET /articles/stats/dashboard  (must be before /:id)
router.get('/stats/dashboard', async (req, res) => {
  try {
    const [[counts]] = await pool.query(`SELECT
      (SELECT COUNT(*) FROM articles) AS total_articles,
      (SELECT COUNT(*) FROM edits) AS total_edits,
      (SELECT COUNT(*) FROM users) AS total_users,
      (SELECT COUNT(*) FROM categories) AS total_categories`);
    const [topContributors] = await pool.query(`
      SELECT u.id, u.username, u.role,
             COUNT(DISTINCT a.id) AS articles_created,
             COUNT(DISTINCT e.id) AS edits_made,
             (COUNT(DISTINCT a.id)+COUNT(DISTINCT e.id)) AS total_contributions
      FROM users u
      LEFT JOIN articles a ON a.created_by=u.id
      LEFT JOIN edits e ON e.edited_by=u.id
      GROUP BY u.id ORDER BY total_contributions DESC LIMIT 10`);
    const [mostEdited] = await pool.query(`
      SELECT a.id, a.title, COUNT(e.id) AS edit_count
      FROM articles a JOIN edits e ON e.article_id=a.id
      GROUP BY a.id ORDER BY edit_count DESC LIMIT 5`);
    const [categoryDist] = await pool.query(`
      SELECT c.category_name, COUNT(ac.article_id) AS article_count
      FROM categories c LEFT JOIN article_categories ac ON ac.category_id=c.id
      GROUP BY c.id ORDER BY article_count DESC`);
    res.json({ counts, topContributors, mostEdited, categoryDist });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

// GET /articles/:id
router.get('/:id', async (req, res) => {
  const article = await getArticleFull(parseInt(req.params.id));
  if (!article) return res.status(404).json({ error: 'Article not found' });
  res.json({ article });
});

// POST /articles
router.post('/', auth, async (req, res) => {
  const { title, content, categories } = req.body;
  if (!title?.trim() || !content?.trim()) return res.status(400).json({ error: 'title and content required' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [sp] = await conn.query('CALL InsertArticle(?, ?, ?)', [title.trim(), content.trim(), req.user.id]);
    const articleId = sp[0][0].article_id;
    await syncCategories(conn, articleId, categories || []);
    await conn.commit();
    res.status(201).json({ article: await getArticleFull(articleId) });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ error: 'Failed to create article' });
  } finally { conn.release(); }
});

// PUT /articles/:id
router.put('/:id', auth, async (req, res) => {
  const articleId = parseInt(req.params.id);
  const { title, content, categories, edit_summary } = req.body;
  if (!title?.trim() || !content?.trim()) return res.status(400).json({ error: 'title and content required' });
  const conn = await pool.getConnection();
  try {
    const [[existing]] = await conn.query('SELECT created_by FROM articles WHERE id=?', [articleId]);
    if (!existing) return res.status(404).json({ error: 'Article not found' });
    if (req.user.role !== 'admin' && existing.created_by !== req.user.id)
      return res.status(403).json({ error: 'You can only edit your own articles' });
    await conn.beginTransaction();
    await conn.query('CALL UpdateArticle(?,?,?,?,?)', [articleId, title.trim(), content.trim(), req.user.id, edit_summary || null]);
    await syncCategories(conn, articleId, categories || []);
    await conn.commit();
    res.json({ article: await getArticleFull(articleId) });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Failed to update article' });
  } finally { conn.release(); }
});

// DELETE /articles/:id
router.delete('/:id', auth, async (req, res) => {
  const [[existing]] = await pool.query('SELECT created_by FROM articles WHERE id=?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Article not found' });
  if (req.user.role !== 'admin' && existing.created_by !== req.user.id)
    return res.status(403).json({ error: 'You can only delete your own articles' });
  await pool.query('DELETE FROM articles WHERE id=?', [req.params.id]);
  res.json({ message: 'Deleted' });
});

// GET /articles/:id/edits
router.get('/:id/edits', async (req, res) => {
  const [rows] = await pool.query(`
    SELECT e.id, e.edit_date, e.previous_title, e.previous_content, e.edit_summary,
           u.username AS editor, u.id AS editor_id
    FROM edits e JOIN users u ON u.id=e.edited_by
    WHERE e.article_id=? ORDER BY e.edit_date DESC`, [req.params.id]);
  res.json({ edits: rows });
});

// POST /articles/:id/rollback
router.post('/:id/rollback', auth, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const [[edit]] = await conn.query('SELECT previous_title, previous_content FROM edits WHERE id=? AND article_id=?', [req.body.edit_id, req.params.id]);
    if (!edit) return res.status(404).json({ error: 'Edit not found' });
    await conn.beginTransaction();
    await conn.query('CALL UpdateArticle(?,?,?,?,?)', [req.params.id, edit.previous_title, edit.previous_content, req.user.id, `Rolled back to edit #${req.body.edit_id}`]);
    await conn.commit();
    res.json({ article: await getArticleFull(parseInt(req.params.id)) });
  } catch { await conn.rollback(); res.status(500).json({ error: 'Rollback failed' }); }
  finally { conn.release(); }
});

// GET /articles/:id/relationships
router.get('/:id/relationships', async (req, res) => {
  const [rows] = await pool.query(`
    SELECT ar.relation_type, a.id, a.title, u.username AS author
    FROM article_relationships ar JOIN articles a ON a.id=ar.to_article JOIN users u ON u.id=a.created_by
    WHERE ar.from_article=?
    UNION
    SELECT ar.relation_type, a.id, a.title, u.username AS author
    FROM article_relationships ar JOIN articles a ON a.id=ar.from_article JOIN users u ON u.id=a.created_by
    WHERE ar.to_article=?`, [req.params.id, req.params.id]);
  res.json({ relationships: rows });
});

module.exports = router;
