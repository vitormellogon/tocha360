import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { config } from './config.js';

export const mailSimulated = !config.smtp.host;

const transport = mailSimulated
  ? nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' })
  : nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });

// Sem SMTP configurado, o email é gravado em data/outbox/*.eml em vez de ser enviado.
export async function sendMail(message) {
  const info = await transport.sendMail({
    from: config.mailFrom,
    replyTo: config.mailReplyTo || undefined,
    ...message,
  });
  if (mailSimulated) {
    const dir = path.join(config.dataDir, 'outbox');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}.eml`);
    fs.writeFileSync(file, info.message);
    console.log(`[email simulado] para ${message.to} → ${file}`);
  }
  return { messageId: info.messageId, simulated: mailSimulated };
}
