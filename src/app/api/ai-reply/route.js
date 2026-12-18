import pool from '@/lib/db';
import { NextResponse } from 'next/server';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

let usageTableReady = false;

async function ensureUsageTable() {
  if (usageTableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_reply_usage (
      id INT AUTO_INCREMENT PRIMARY KEY,
      license_key VARCHAR(128) NULL,
      hardware_fingerprint VARCHAR(64) NOT NULL,
      provider VARCHAR(32) NOT NULL,
      model VARCHAR(64) NOT NULL,
      prompt_chars INT NOT NULL DEFAULT 0,
      reply_chars INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_fp_created (hardware_fingerprint, created_at),
      INDEX idx_lk_created (license_key, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  usageTableReady = true;
}

function getProviderConfig() {
  const explicit = (process.env.AI_PROVIDER || '').toLowerCase().trim();
  const provider = explicit || (
    process.env.GEMINI_API_KEY ? 'gemini' :
    process.env.DEEPSEEK_API_KEY ? 'deepseek' :
    process.env.OPENAI_API_KEY ? 'openai' : 'gemini'
  );
  const dailyLimit = parseInt(process.env.AI_DAILY_LIMIT || '500', 10) || 500;
  if (provider === 'deepseek') {
    return {
      provider: 'deepseek',
      apiKey: process.env.DEEPSEEK_API_KEY || '',
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
      dailyLimit
    };
  }
  if (provider === 'openai') {
    return {
      provider: 'openai',
      apiKey: process.env.OPENAI_API_KEY || '',
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      dailyLimit
    };
  }
  return {
    provider: 'gemini',
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    dailyLimit
  };
}

async function verifyActiveLicense(hardwareFingerprint, licenseKey) {
  if (!hardwareFingerprint) return null;
  if (licenseKey) {
    const [rows] = await pool.query(
      'SELECT * FROM licenses WHERE license_key = ? AND hardware_fingerprint = ? AND expires_at > NOW() LIMIT 1',
      [licenseKey, hardwareFingerprint]
    );
    if (rows.length > 0) return rows[0];
  }
  const [rows] = await pool.query(
    'SELECT * FROM licenses WHERE hardware_fingerprint = ? AND expires_at > NOW() ORDER BY expires_at DESC LIMIT 1',
    [hardwareFingerprint]
  );
  return rows.length > 0 ? rows[0] : null;
}

async function getUsedToday(hardwareFingerprint, licenseKey) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS cnt FROM ai_reply_usage
     WHERE created_at >= CURDATE()
       AND (hardware_fingerprint = ? OR (? IS NOT NULL AND license_key = ?))`,
    [hardwareFingerprint, licenseKey || null, licenseKey || '']
  );
  return Number(rows[0]?.cnt || 0);
}

async function callGemini(apiKey, model, systemPrompt, history, userMessage) {
  const contents = [];
  for (const h of history) {
    if (!h?.content) continue;
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.content).slice(0, 1000) }]
    });
  }
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 300
      }
    }),
    signal: AbortSignal.timeout(20000)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  }
  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
  if (!text) throw new Error('Gemini returned empty reply');
  return text;
}

async function callOpenAICompat(endpoint, apiKey, model, systemPrompt, history, userMessage) {
  const messages = [{ role: 'system', content: systemPrompt }];
  for (const h of history) {
    if (!h?.content) continue;
    messages.push({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: String(h.content).slice(0, 1000)
    });
  }
  messages.push({ role: 'user', content: userMessage });

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.4,
      max_tokens: 300
    }),
    signal: AbortSignal.timeout(20000)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `LLM HTTP ${res.status}`);
  }
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('LLM returned empty reply');
  return text;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const fingerprint = searchParams.get('fingerprint') || '';
    const licenseKey = searchParams.get('license_key') || '';
    const cfg = getProviderConfig();

    await ensureUsageTable();
    const license = fingerprint ? await verifyActiveLicense(fingerprint, licenseKey) : null;
    const usedToday = license ? await getUsedToday(fingerprint, license.license_key) : 0;

    return NextResponse.json({
      success: true,
      configured: Boolean(cfg.apiKey),
      licensed: Boolean(license),
      provider: cfg.provider,
      model: cfg.model,
      used_today: usedToday,
      daily_limit: cfg.dailyLimit
    }, { headers: CORS_HEADERS });
  } catch (error) {
    console.error('[AI-REPLY] GET error:', error);
    return NextResponse.json({ success: false, error: 'Failed to check AI status' }, { status: 500, headers: CORS_HEADERS });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const hardwareFingerprint = String(body.hardware_fingerprint || '').trim();
    const licenseKey = String(body.license_key || '').trim();
    const userMessage = String(body.message || '').trim().slice(0, 1500);
    const customPrompt = String(body.system_prompt || '').trim().slice(0, 4000);
    const history = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const contactContext = body.contact_context && typeof body.contact_context === 'object' ? body.contact_context : null;

    if (!hardwareFingerprint || !userMessage) {
      return NextResponse.json({ success: false, error: 'Missing required parameters' }, { status: 400, headers: CORS_HEADERS });
    }

    const cfg = getProviderConfig();
    if (!cfg.apiKey) {
      return NextResponse.json({
        success: false,
        error: `AI 服务尚未配置（请在服务器环境变量设置 ${cfg.provider.toUpperCase()}_API_KEY）`
      }, { status: 503, headers: CORS_HEADERS });
    }

    await ensureUsageTable();
    const license = await verifyActiveLicense(hardwareFingerprint, licenseKey);
    if (!license) {
      return NextResponse.json({
        success: false,
        error: '需要有效的 ChatOwl 授权许可证才能使用 AI 自动回复'
      }, { status: 403, headers: CORS_HEADERS });
    }

    const usedToday = await getUsedToday(hardwareFingerprint, license.license_key);
    if (usedToday >= cfg.dailyLimit) {
      return NextResponse.json({
        success: false,
        error: `今日 AI 回复额度已达上限（${cfg.dailyLimit} 条/天）`,
        used_today: usedToday,
        daily_limit: cfg.dailyLimit
      }, { status: 429, headers: CORS_HEADERS });
    }

    // Build safe system prompt
    let systemPrompt = customPrompt || 'You are a polite, professional customer service assistant for a licensed lending company in Malaysia. Reply concisely in the same language the customer uses (Chinese, English, or Bahasa Melayu).';
    systemPrompt += '\n\nSTRICT RULES:\n- Keep replies short (1-3 sentences), polite, and natural for WhatsApp.\n- Never threaten, insult, harass, or use aggressive language.\n- Never invent payment amounts, due dates, bank accounts, or promise interest waivers/extensions.\n- If the message is clearly spam, a random promotional link, Telegram/crypto/channel invite, or unrelated blast ad, reply ONLY with the single word: SKIP\n- Reply ONLY with the exact message text to send to the customer (no quotes, no labels).';

    if (contactContext && Object.keys(contactContext).length > 0) {
      const ctxLines = Object.entries(contactContext)
        .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
        .slice(0, 12)
        .map(([k, v]) => `- ${k}: ${String(v).slice(0, 200)}`);
      if (ctxLines.length > 0) {
        systemPrompt += '\n\nKNOWN CUSTOMER RECORD (use only if directly relevant):\n' + ctxLines.join('\n');
      }
    }

    let replyText = '';
    if (cfg.provider === 'gemini') {
      replyText = await callGemini(cfg.apiKey, cfg.model, systemPrompt, history, userMessage);
    } else if (cfg.provider === 'deepseek') {
      replyText = await callOpenAICompat('https://api.deepseek.com/chat/completions', cfg.apiKey, cfg.model, systemPrompt, history, userMessage);
    } else {
      replyText = await callOpenAICompat('https://api.openai.com/v1/chat/completions', cfg.apiKey, cfg.model, systemPrompt, history, userMessage);
    }

    // Record usage
    await pool.query(
      `INSERT INTO ai_reply_usage (license_key, hardware_fingerprint, provider, model, prompt_chars, reply_chars)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [license.license_key, hardwareFingerprint, cfg.provider, cfg.model, systemPrompt.length + userMessage.length, replyText.length]
    );

    return NextResponse.json({
      success: true,
      reply: replyText,
      provider: cfg.provider,
      model: cfg.model,
      used_today: usedToday + 1,
      daily_limit: cfg.dailyLimit
    }, { headers: CORS_HEADERS });
  } catch (error) {
    console.error('[AI-REPLY] POST error:', error);
    return NextResponse.json({
      success: false,
      error: error?.message || 'AI reply failed'
    }, { status: 500, headers: CORS_HEADERS });
  }
}
