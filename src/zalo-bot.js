// Gửi tin nhắn qua Zalo Bot API (giao thức kiểu Telegram).
// Endpoint: https://bot-api.zapps.me/bot<TOKEN>/sendMessage
// Body JSON: { chat_id, text }

const ZALO_BOT_API_BASE = 'https://bot-api.zapps.me';

/**
 * Gửi tin nhắn văn bản tới một chat_id qua Zalo Bot.
 * @param {string} token  Bot token (lấy từ Zalo Bot, dạng "id:secret")
 * @param {string} chatId chat_id của người/nhóm nhận
 * @param {string} text   Nội dung tin nhắn
 * @returns {Promise<object>} Phản hồi JSON từ Zalo ({ ok, result, ... })
 */
export async function sendZaloMessage(token, chatId, text) {
  const url = `${ZALO_BOT_API_BASE}/bot${token}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });

  let data;
  try {
    data = await res.json();
  } catch {
    data = { ok: false, raw: await res.text().catch(() => '') };
  }

  if (!res.ok || data.ok === false) {
    throw new Error(`Zalo Bot API lỗi (HTTP ${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}
