require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool, initSchema } = require('./db');

async function seed() {
  console.log('Setting up schema...');
  await initSchema();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const users = [
      { username: 'diya',    email: 'diya@wikigraph.dev',    password: 'password123', role: 'admin'  },
      { username: 'anushri', email: 'anushri@wikigraph.dev', password: 'password123', role: 'editor' },
      { username: 'jasleen', email: 'jasleen@wikigraph.dev', password: 'password123', role: 'user'   },
    ];

    const userIds = [];
    for (const u of users) {
      const hash = await bcrypt.hash(u.password, 12);
      try {
        const [r] = await conn.query('INSERT INTO users (username,email,password,role) VALUES (?,?,?,?)', [u.username, u.email, hash, u.role]);
        userIds.push(r.insertId);
        console.log(`Created user: ${u.username}`);
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') {
          const [[ex]] = await conn.query('SELECT id FROM users WHERE email=?', [u.email]);
          userIds.push(ex.id);
          console.log(`User exists: ${u.username}`);
        } else throw e;
      }
    }

    const articles = [
      { title: 'Artificial Intelligence', content: `Artificial Intelligence (AI) is the simulation of human intelligence by computer systems. These include learning, reasoning, and self-correction.\n\nAI is categorised as narrow AI (specific tasks) or general AI (any intellectual task). Machine learning enables systems to learn from data without explicit programming. Deep learning uses multi-layered neural networks.\n\nApplications include natural language processing, computer vision, medical diagnosis, and recommendation systems.`, categories: ['Technology','Computer Science','Machine Learning'], by: 0 },
      { title: 'Database Management Systems', content: `A Database Management System (DBMS) is software for creating and managing databases. It serves as an interface between the database and end users.\n\nRelational DBMSs store data in tables. SQL is the standard query language. Key concepts: primary keys, foreign keys, normalisation, ACID transactions.\n\nAdvanced features include stored procedures, triggers, views, and full-text search — enabling performance optimisation at the data layer.`, categories: ['Computer Science','Education','Software Engineering'], by: 1 },
      { title: 'Operating Systems', content: `An Operating System manages computer hardware and software resources. It acts as an intermediary between programs and hardware.\n\nCore components: kernel, process scheduler, memory manager, file system, and device drivers.\n\nMajor families: Unix/Linux, Windows, macOS. Key concepts: process management, virtual memory, paging, deadlock prevention.`, categories: ['Computer Science','Systems Programming'], by: 0 },
      { title: 'Computer Networks', content: `A computer network is computers sharing resources via communication protocols over digital interconnections.\n\nThe OSI model defines 7 layers: Physical, Data Link, Network, Transport, Session, Presentation, Application. TCP/IP is the foundation of the internet.\n\nKey concepts: IP addressing, routing protocols, DNS, HTTP/HTTPS, and network security (TLS, firewalls).`, categories: ['Technology','Computer Science'], by: 1 },
      { title: 'Web Development', content: `Web development encompasses building websites and web applications. It ranges from static pages to complex social platforms.\n\nFrontend: HTML (structure), CSS (style), JavaScript (behaviour). Frameworks: React, Vue, Angular.\n\nBackend: server-side logic, databases, APIs. Stacks include Node.js/Express, Django, Spring Boot. REST and GraphQL are standard API patterns.`, categories: ['Technology','Software Engineering','Education'], by: 0 },
    ];

    const articleIds = [];
    for (const a of articles) {
      const [r] = await conn.query('CALL InsertArticle(?,?,?)', [a.title, a.content, userIds[a.by]]);
      const aid = r[0][0].article_id;
      articleIds.push(aid);
      for (const cat of a.categories) {
        await conn.query('INSERT INTO categories (category_name) VALUES (?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)', [cat]);
        const [[{ id }]] = await conn.query('SELECT LAST_INSERT_ID() AS id');
        await conn.query('INSERT IGNORE INTO article_categories (article_id,category_id) VALUES (?,?)', [aid, id]);
      }
      console.log(`Created article: ${a.title}`);
    }

    // Seed edits
    const editData = [
      { ai: 0, ei: 1, pt: 'AI Basics', pc: 'Old AI content...' },
      { ai: 1, ei: 0, pt: 'DBMS Concepts', pc: 'Old DBMS content...' },
      { ai: 2, ei: 1, pt: 'OS Fundamentals', pc: 'Old OS content...' },
    ];
    for (const e of editData) {
      await conn.query('INSERT INTO edits (article_id,edited_by,previous_title,previous_content,edit_summary) VALUES (?,?,?,?,?)',
        [articleIds[e.ai], userIds[e.ei], e.pt, e.pc, 'Initial revision']);
    }

    // Seed relationships
    const rels = [[0,1],[0,2],[1,2],[1,3],[2,3],[3,4],[0,4]];
    for (const [fi, ti] of rels) {
      await conn.query('INSERT IGNORE INTO article_relationships (from_article,to_article,relation_type) VALUES (?,?,?)',
        [articleIds[fi], articleIds[ti], 'related']);
    }

    await conn.commit();
    console.log('\n✅ Seed complete! Login with:');
    console.log('  diya@wikigraph.dev    / password123  (admin)');
    console.log('  anushri@wikigraph.dev / password123  (editor)');
    console.log('  jasleen@wikigraph.dev / password123  (user)');
  } catch (err) {
    await conn.rollback();
    console.error('Seed failed:', err.message);
    process.exit(1);
  } finally {
    conn.release();
    process.exit(0);
  }
}

seed();
