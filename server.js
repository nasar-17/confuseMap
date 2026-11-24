const express = require('express');
const mysql = require('mysql2/promise');
const app = express();
const pool = mysql.createPool({ host: process.env.DB_HOST || 'db', port: Number(process.env.DB_PORT || 3306), database: process.env.DB_NAME || 'confusemap', user: process.env.DB_USER || 'confusemap', password: process.env.DB_PASSWORD, connectionLimit: 10 });
app.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'ok', database: 'connected' }); }
  catch { res.status(503).json({ status: 'unavailable' }); }
});
app.get('/', (req, res) => res.send('ConfuseMap ? fondasi P14'));
app.listen(Number(process.env.PORT || 3000), '0.0.0.0');
