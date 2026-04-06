const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host:     process.env.DB_HOST,
  port:     parseInt(process.env.DB_PORT || '3306'),
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined,
});

async function initSchema() {
  const conn = await pool.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');

    await conn.query(`
      CREATE TABLE IF NOT EXISTS users (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        username    VARCHAR(50)  NOT NULL UNIQUE,
        email       VARCHAR(100) NOT NULL UNIQUE,
        password    VARCHAR(255) NOT NULL,
        role        ENUM('admin','editor','user') NOT NULL DEFAULT 'user',
        date_joined DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS categories (
        id            INT AUTO_INCREMENT PRIMARY KEY,
        category_name VARCHAR(100) NOT NULL UNIQUE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS articles (
        id           INT AUTO_INCREMENT PRIMARY KEY,
        title        VARCHAR(200) NOT NULL,
        content      LONGTEXT     NOT NULL,
        created_by   INT          NOT NULL,
        created_date DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_article_user FOREIGN KEY (created_by) REFERENCES users(id),
        FULLTEXT INDEX ft_articles (title, content)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS article_categories (
        article_id  INT NOT NULL,
        category_id INT NOT NULL,
        PRIMARY KEY (article_id, category_id),
        CONSTRAINT fk_ac_article  FOREIGN KEY (article_id)  REFERENCES articles(id)   ON DELETE CASCADE,
        CONSTRAINT fk_ac_category FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS edits (
        id               INT AUTO_INCREMENT PRIMARY KEY,
        article_id       INT          NOT NULL,
        edited_by        INT          NOT NULL,
        edit_date        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
        previous_title   VARCHAR(200) NOT NULL,
        previous_content LONGTEXT     NOT NULL,
        edit_summary     VARCHAR(255),
        CONSTRAINT fk_edit_article FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE CASCADE,
        CONSTRAINT fk_edit_user    FOREIGN KEY (edited_by)  REFERENCES users(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS article_relationships (
        id           INT AUTO_INCREMENT PRIMARY KEY,
        from_article INT NOT NULL,
        to_article   INT NOT NULL,
        relation_type VARCHAR(50) NOT NULL DEFAULT 'related',
        UNIQUE KEY uq_relation (from_article, to_article),
        CONSTRAINT fk_rel_from FOREIGN KEY (from_article) REFERENCES articles(id) ON DELETE CASCADE,
        CONSTRAINT fk_rel_to   FOREIGN KEY (to_article)   REFERENCES articles(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    // Stored Procedures
    await conn.query('DROP PROCEDURE IF EXISTS InsertArticle');
    await conn.query(`
      CREATE PROCEDURE InsertArticle(IN p_title VARCHAR(200), IN p_content LONGTEXT, IN p_created_by INT)
      BEGIN
        INSERT INTO articles (title, content, created_by) VALUES (p_title, p_content, p_created_by);
        SELECT LAST_INSERT_ID() AS article_id;
      END
    `);

    await conn.query('DROP PROCEDURE IF EXISTS UpdateArticle');
    await conn.query(`
      CREATE PROCEDURE UpdateArticle(IN p_article_id INT, IN p_new_title VARCHAR(200), IN p_new_content LONGTEXT, IN p_edited_by INT, IN p_edit_summary VARCHAR(255))
      BEGIN
        DECLARE v_old_title VARCHAR(200);
        DECLARE v_old_content LONGTEXT;
        SELECT title, content INTO v_old_title, v_old_content FROM articles WHERE id = p_article_id FOR UPDATE;
        INSERT INTO edits (article_id, edited_by, previous_title, previous_content, edit_summary)
        VALUES (p_article_id, p_edited_by, v_old_title, v_old_content, p_edit_summary);
        UPDATE articles SET title = p_new_title, content = p_new_content, updated_at = NOW() WHERE id = p_article_id;
        SELECT ROW_COUNT() AS rows_affected;
      END
    `);

    console.log('[DB] Schema ready');
  } finally {
    conn.release();
  }
}

module.exports = { pool, initSchema };
