const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

// Simple .env parser
function loadEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    content.split('\n').forEach(line => {
      const parts = line.split('=');
      if (parts.length >= 2) {
        const key = parts[0].trim();
        let value = parts.slice(1).join('=').trim();
        if (value.startsWith('"') && value.endsWith('"')) {
          value = value.slice(1, -1);
        }
        process.env[key] = value;
      }
    });
  }
}

async function run() {
  loadEnv();
  
  const host = process.env.DB_HOST;
  const port = Number(process.env.DB_PORT || 3306);
  const useSsl =
    process.env.DB_SSL === 'true' ||
    (host && host.endsWith('.tidbcloud.com')) ||
    port === 4000;

  const pool = mysql.createPool({
    host,
    port,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ...(useSsl ? { ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true } } : {}),
  });

  console.log('Connecting to database...');
  try {
    const [result] = await pool.query('UPDATE licenses SET max_accounts = 10 WHERE max_accounts < 10 OR max_accounts IS NULL');
    console.log(`Successfully updated licenses! Rows affected: ${result.affectedRows}`);
  } catch (error) {
    console.error('Error updating database:', error);
  } finally {
    await pool.end();
  }
}

run();
