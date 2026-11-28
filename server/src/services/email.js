import nodemailer from 'nodemailer';
import { config } from '../config.js';

// In tests, emails land here instead of being sent.
export const outbox = [];

const transporter = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    })
  : null;

if (!transporter && config.isProd) {
  console.warn('[email] SMTP_HOST is not set: emails (verification codes) will only be printed to the server log.');
}

export async function sendEmail({ to, subject, text }) {
  if (config.isTest) {
    outbox.push({ to, subject, text });
    return;
  }
  if (!transporter) {
    console.log(`\n[email] To: ${to}\n[email] Subject: ${subject}\n${text}\n`);
    return;
  }
  await transporter.sendMail({ from: config.emailFrom, to, subject, text });
}

export const templates = {
  verifyCode: (to, code) => ({
    to,
    subject: `${code} is your AI Scanner verification code`,
    text: `Your AI Scanner verification code is ${code}.\n\nIt expires in 15 minutes. If you didn't try to sign in, you can ignore this email.`,
  }),
  resetLink: (to, url) => ({
    to,
    subject: 'Reset your AI Scanner password',
    text: `Someone asked to reset the password for this account.\n\nReset it here (link expires in 1 hour):\n${url}\n\nIf this wasn't you, ignore this email. Your password won't change.`,
  }),
  deviceSwitched: (to, label) => ({
    to,
    subject: 'Your AI Scanner subscription moved to a new device',
    text: `Your subscription is now active on: ${label}.\nYour previous device has been signed out.\n\nIf this wasn't you, reset your password right away.`,
  }),
};
