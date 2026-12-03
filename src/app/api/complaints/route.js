import pool from '@/lib/db';
import { NextResponse } from 'next/server';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

let tableInitialized = false;

async function ensureComplaintsTable() {
  if (tableInitialized) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS complaints (
      id INT AUTO_INCREMENT PRIMARY KEY,
      author_name VARCHAR(100) NOT NULL DEFAULT 'Anonymous',
      category VARCHAR(50) NOT NULL DEFAULT 'Complaint',
      content TEXT NOT NULL,
      hardware_fingerprint VARCHAR(64) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  tableInitialized = true;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

// Public: fetch all complaints so everyone can see them
export async function GET() {
  try {
    await ensureComplaintsTable();
    const [rows] = await pool.query(
      `SELECT id, author_name, category, content, created_at
       FROM complaints
       ORDER BY created_at DESC
       LIMIT 200`
    );
    return NextResponse.json({ success: true, data: rows }, { headers: CORS_HEADERS });
  } catch (error) {
    console.error('Failed to fetch complaints:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to load complaints' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

// Public: submit a new complaint
export async function POST(request) {
  try {
    await ensureComplaintsTable();
    const body = await request.json();
    const rawContent = typeof body.content === 'string' ? body.content.trim() : '';
    const rawAuthor = typeof body.author_name === 'string' ? body.author_name.trim() : '';
    const rawCategory = typeof body.category === 'string' ? body.category.trim() : 'Complaint';
    const rawFingerprint = typeof body.hardware_fingerprint === 'string' ? body.hardware_fingerprint.slice(0, 64) : null;

    if (!rawContent) {
      return NextResponse.json(
        { success: false, error: 'Complaint content cannot be empty.' },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (rawContent.length > 2000) {
      return NextResponse.json(
        { success: false, error: 'Complaint content is too long (max 2000 characters).' },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const authorName = (rawAuthor || 'Anonymous').slice(0, 100);
    const allowedCategories = ['Complaint', 'Bug', 'Suggestion', 'Other'];
    const category = allowedCategories.includes(rawCategory) ? rawCategory : 'Complaint';

    const [result] = await pool.query(
      `INSERT INTO complaints (author_name, category, content, hardware_fingerprint)
       VALUES (?, ?, ?, ?)`,
      [authorName, category, rawContent, rawFingerprint]
    );

    const [insertedRows] = await pool.query(
      `SELECT id, author_name, category, content, created_at FROM complaints WHERE id = ?`,
      [result.insertId]
    );

    return NextResponse.json(
      { success: true, data: insertedRows[0] || null },
      { status: 201, headers: CORS_HEADERS }
    );
  } catch (error) {
    console.error('Failed to submit complaint:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to submit complaint' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
