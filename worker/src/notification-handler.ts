import 'reflect-metadata';
import { PrismaService } from '../../backend/src/common/database/prisma.service';
import { EmailSender } from '../../backend/src/common/mail/email-sender';
import { AccessPolicyService } from '../../backend/src/modules/access/access-policy.service';
import { NotificationFanoutService, OutboxEnvelope } from '../../backend/src/modules/notifications/notification-fanout.service';
import { NotificationsService } from '../../backend/src/modules/notifications/notifications.service';

// Instantiate only the existing services needed by fanout. No API bootstrap,
// outbox poller, reminder timer, controller, or user-auth configuration.
export function createNotificationHandler() {
  const prisma = new PrismaService({ log: [] });
  const notifications = new NotificationsService(prisma, new AccessPolicyService(prisma));
  const email = EmailSender.fromEnv(process.env);
  const fanout = new NotificationFanoutService(notifications, email);
  return {
    prisma,
    handle(event: OutboxEnvelope): Promise<number> {
      // Without SMTP the email would be acknowledged and lost: fail instead, so
      // Pub/Sub retries it (and dead-letters it if SMTP stays missing).
      if (event.type === 'EMAIL_REQUESTED' && !email.configured) {
        return Promise.reject(new Error('SMTP_HOST is not set: cannot send EMAIL_REQUESTED.'));
      }
      return prisma.$transaction((tx) => fanout.handle(event, tx), {
        maxWait: 5_000,
        timeout: 15_000,
      });
    },
    async health(): Promise<void> {
      await prisma.$queryRaw`SELECT 1`;
    },
    async close(): Promise<void> {
      await prisma.$disconnect();
    },
  };
}
