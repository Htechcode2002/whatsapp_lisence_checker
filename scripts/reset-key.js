const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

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

  try {
    console.log('Resetting client_id for test license key to NULL...');
    await pool.query('UPDATE licenses SET client_id = NULL WHERE license_key = "2HKM-4AGB-AHHS-F4KW"');
    console.log('Successfully reset license key client_id!');
  } catch (error) {
    console.error('Error resetting database:', error);
  } finally {
    await pool.end();
  }
}

run();
