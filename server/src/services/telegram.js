// Thin wrapper over the Telegram Bot API: https://core.telegram.org/bots/api
import { config } from '../config.js';

async function call(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description || res.status}`);
  return data.result;
}

const chat = () => config.telegram.chatId;

export const telegram = {
  webhookUrl: () => `${config.appUrl}/api/delivery/telegram/webhook`,

  setWebhook: () =>
    call('setWebhook', {
      url: telegram.webhookUrl(),
      secret_token: config.telegram.webhookSecret,
      allowed_updates: ['message', 'chat_join_request', 'callback_query'],
    }),

  sendMessage: (chatId, text, button) =>
    call('sendMessage', {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(button ? { reply_markup: { inline_keyboard: [[{ text: button.text, url: button.url }]] } } : {}),
    }),

  /** A post in the signals channel; replyTo threads follow-ups (TP hit, closed) under the original. */
  post: (text, replyTo) =>
    call('sendMessage', {
      chat_id: chat(),
      text,
      disable_web_page_preview: true,
      ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    }),

  /** rows: [[{ text, callback_data } | { text, url }]] */
  sendButtons: (chatId, text, rows) =>
    call('sendMessage', { chat_id: chatId, text, disable_web_page_preview: true, reply_markup: { inline_keyboard: rows } }),

  editMessage: (chatId, messageId, text) =>
    call('editMessageText', { chat_id: chatId, message_id: messageId, text, reply_markup: { inline_keyboard: [] } }),

  answerCallback: (callbackQueryId, text) => call('answerCallbackQuery', { callback_query_id: callbackQueryId, text }),

  // A personal link that creates a join request; the bot approves it only for the linked subscriber,
  // so forwarding the link to a friend gets them nowhere.
  createJoinLink: (name) => call('createChatInviteLink', { chat_id: chat(), name: name.slice(0, 32), creates_join_request: true }),

  approve: (userId) => call('approveChatJoinRequest', { chat_id: chat(), user_id: Number(userId) }),
  decline: (userId) => call('declineChatJoinRequest', { chat_id: chat(), user_id: Number(userId) }),

  // Remove without a permanent ban, so they can rejoin after renewing.
  async remove(userId) {
    await call('banChatMember', { chat_id: chat(), user_id: Number(userId), revoke_messages: false });
    await call('unbanChatMember', { chat_id: chat(), user_id: Number(userId), only_if_banned: true });
  },
};
