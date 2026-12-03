import pool from '@/lib/db';
import { NextResponse } from 'next/server';
import { verifyAdminAuth } from '@/lib/auth';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key'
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
      status VARCHAR(30) NOT NULL DEFAULT 'Pending',
      admin_reply TEXT NULL,
      replied_at TIMESTAMP NULL,
      hardware_fingerprint VARCHAR(64) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  tableInitialized = true;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

// GET: Admin sees ALL complaints; regular desktop users ONLY see their own (filtered by hardware fingerprint)
export async function GET(request) {
  try {
    await ensureComplaintsTable();
    const isAdmin = verifyAdminAuth(request) === null;

    if (isAdmin) {
      const [rows] = await pool.query(
        `SELECT id, author_name, category, content, status, admin_reply, replied_at, hardware_fingerprint, created_at
         FROM complaints
         ORDER BY created_at DESC
         LIMIT 500`
      );
      return NextResponse.json({ success: true, data: rows }, { headers: CORS_HEADERS });
    }

    const { searchParams } = new URL(request.url);
    const fingerprint = (searchParams.get('fingerprint') || '').trim();
    if (!fingerprint) {
      return NextResponse.json({ success: true, data: [] }, { headers: CORS_HEADERS });
    }

    const [rows] = await pool.query(
      `SELECT id, author_name, category, content, status, admin_reply, replied_at, created_at
       FROM complaints
       WHERE hardware_fingerprint = ?
       ORDER BY created_at DESC
       LIMIT 100`,
      [fingerprint]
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

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function notifyTelegramComplaint({ id, authorName, category, content, fingerprint }) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) return;

  const categoryEmoji =
    category === 'Bug' ? '🐛' :
    category === 'Suggestion' ? '💡' :
    category === 'Complaint' ? '😡' : '💬';

  const msg = [
    `📢 <b>ChatOwl 新投诉 / 反馈通知</b>`,
    ``,
    `🆔 <b>编号:</b> #${id}`,
    `👤 <b>用户:</b> ${escapeHtml(authorName)}`,
    `🏷️ <b>分类:</b> ${categoryEmoji} ${escapeHtml(category)}`,
    fingerprint ? `💻 <b>设备:</b> <code>${escapeHtml(fingerprint.slice(0, 12))}</code>` : null,
    ``,
    `📝 <b>内容:</b>`,
    escapeHtml(content),
    ``,
    `🔗 <a href="https://www.htechcode.xyz/complaints">前往后台查看并回复</a>`
  ].filter(Boolean).join('\n');

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: msg,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      })
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error('[TELEGRAM] Failed to send notification:', res.status, errBody);
    }
  } catch (err) {
    console.error('[TELEGRAM] Network error sending notification:', err.message);
  }
}

// POST: Submit a private complaint/feedback (stored with sender's hardware_fingerprint)
export async function POST(request) {
  try {
    await ensureComplaintsTable();
    const body = await request.json();
    const rawContent = typeof body.content === 'string' ? body.content.trim() : '';
    const rawAuthor = typeof body.author_name === 'string' ? body.author_name.trim() : '';
    const rawCategory = typeof body.category === 'string' ? body.category.trim() : 'Complaint';
    const rawFingerprint = typeof body.hardware_fingerprint === 'string' ? body.hardware_fingerprint.trim().slice(0, 64) : null;

    if (!rawContent) {
      return NextResponse.json(
        { success: false, error: 'Feedback content cannot be empty.' },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (rawContent.length > 2000) {
      return NextResponse.json(
        { success: false, error: 'Content is too long (max 2000 characters).' },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const authorName = (rawAuthor || 'Anonymous').slice(0, 100);
    const allowedCategories = ['Complaint', 'Bug', 'Suggestion', 'Other'];
    const category = allowedCategories.includes(rawCategory) ? rawCategory : 'Complaint';

    const [result] = await pool.query(
      `INSERT INTO complaints (author_name, category, content, status, hardware_fingerprint)
       VALUES (?, ?, ?, 'Pending', ?)`,
      [authorName, category, rawContent, rawFingerprint]
    );

    const [insertedRows] = await pool.query(
      `SELECT id, author_name, category, content, status, admin_reply, replied_at, created_at
       FROM complaints WHERE id = ?`,
      [result.insertId]
    );

    // Send Telegram notification (non-blocking error handling, awaited so serverless function doesn't exit early)
    await notifyTelegramComplaint({
      id: result.insertId,
      authorName,
      category,
      content: rawContent,
      fingerprint: rawFingerprint
    });

    return NextResponse.json(
      { success: true, data: insertedRows[0] || null },
      { status: 201, headers: CORS_HEADERS }
    );
  } catch (error) {
    console.error('Failed to submit complaint:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to submit feedback' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

// PATCH (Admin only): Update status and/or write official reply
export async function PATCH(request) {
  const authError = verifyAdminAuth(request);
  if (authError) return authError;

  try {
    await ensureComplaintsTable();
    const body = await request.json();
    const { id, status, admin_reply } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'Missing complaint id' }, { status: 400, headers: CORS_HEADERS });
    }

    const allowedStatuses = ['Pending', 'In Progress', 'Resolved'];
    const nextStatus = allowedStatuses.includes(status) ? status : 'Pending';
    const replyText = typeof admin_reply === 'string' && admin_reply.trim() ? admin_reply.trim() : null;

    await pool.query(
      `UPDATE complaints
       SET status = ?, admin_reply = ?, replied_at = ?
       WHERE id = ?`,
      [nextStatus, replyText, replyText ? new Date() : null, id]
    );

    const [updatedRows] = await pool.query(
      `SELECT id, author_name, category, content, status, admin_reply, replied_at, hardware_fingerprint, created_at
       FROM complaints WHERE id = ?`,
      [id]
    );

    return NextResponse.json({ success: true, data: updatedRows[0] || null }, { headers: CORS_HEADERS });
  } catch (error) {
    console.error('Failed to update complaint:', error);
    return NextResponse.json({ success: false, error: 'Failed to update complaint' }, { status: 500, headers: CORS_HEADERS });
  }
}

// DELETE (Admin only): Remove spam or resolved complaint
export async function DELETE(request) {
  const authError = verifyAdminAuth(request);
  if (authError) return authError;

  try {
    await ensureComplaintsTable();
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ success: false, error: 'Missing complaint id' }, { status: 400, headers: CORS_HEADERS });
    }
    await pool.query('DELETE FROM complaints WHERE id = ?', [id]);
    return NextResponse.json({ success: true }, { headers: CORS_HEADERS });
  } catch (error) {
    console.error('Failed to delete complaint:', error);
    return NextResponse.json({ success: false, error: 'Failed to delete complaint' }, { status: 500, headers: CORS_HEADERS });
  }
}
